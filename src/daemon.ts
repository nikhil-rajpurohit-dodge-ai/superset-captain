import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { appendEvent } from "./inbox.ts";
import { ledgerPath, readCrew, readJson, updateCrew } from "./ledger.ts";
import { parseReport } from "./report.ts";
import { diffWorkers, type ObservedState } from "./states.ts";
import type { SnapshotWorkspace } from "./superset.ts";
import type { Worker } from "./types.ts";
import { canStart, CONCURRENCY_CAP } from "./commands/crew.ts";

export const NUDGE = "[Router] End your turn with the CAPTAIN-REPORT block from your brief.";

export type DaemonDeps = {
  name: string;
  now(): Date;
  log(line: string): void;
  superset: {
    snapshot(hostId: string): Promise<SnapshotWorkspace[]>;
    agentsRead(input: { hostId: string; workspaceId: string; terminalId: string }): Promise<{ text: string }>;
    terminalsSend(input: { hostId: string; workspaceId: string; terminalId: string; text?: string; keys?: string }): Promise<void>;
  };
  notify?(title: string, body: string): Promise<void>;
  deliverQueued?(target: { hostId: string; workspaceId: string; terminalId: string }, text: string): Promise<void>;
  extraSteps?: ((deps: DaemonDeps) => Promise<void>)[];
};

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function acquireLock(name: string): boolean {
  const lock = ledgerPath(name, "daemon.lock");
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8").trim());
    if (Number.isInteger(pid) && pid > 0 && pidAlive(pid)) return false;
  }
  writeFileSync(lock, String(process.pid));
  return true;
}

export function releaseLock(name: string): void {
  const lock = ledgerPath(name, "daemon.lock");
  if (existsSync(lock) && readFileSync(lock, "utf8").trim() === String(process.pid)) rmSync(lock);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const WAITER_FRESH_MS = 30_000;
const POKE_EVERY_MS = 10 * 60_000;

// A Captain turn that dies (laptop sleep, API error) leaves no waker armed; events then sit unread.
export function shouldWakeCaptain(input: {
  pendingBytes: number;
  waiterSeenAt: string | null;
  captainState: string | undefined;
  lastPokeAt: string | null;
  now: Date;
}): boolean {
  const now = input.now.getTime();
  if (input.pendingBytes <= 0 || input.captainState !== "idle") return false;
  if (input.waiterSeenAt && now - Date.parse(input.waiterSeenAt) < WAITER_FRESH_MS) return false;
  return !input.lastPokeAt || now - Date.parse(input.lastPokeAt) >= POKE_EVERY_MS;
}

// Desktop pings are only for things that need the human; everything else waits for the Captain.
export function shouldNotify(event: { kind: string; body: string }): boolean {
  if (event.kind === "worker.report") return event.body.includes("(needs_you)");
  return ["worker.blocked", "worker.stuck", "worker.dead", "pr.ready"].includes(event.kind);
}

export function recordEvent(deps: DaemonDeps, event: Parameters<typeof appendEvent>[1]): void {
  if (!appendEvent(deps.name, event)) return;
  deps.log(`event ${event.kind} ${event.ref}`);
  if (shouldNotify(event)) {
    deps.notify?.(`Captain ${deps.name}: needs you`, event.body.slice(0, 200)).catch((error: unknown) => deps.log(`notify failed: ${String(error)}`));
  }
}

// A message we just typed starts a turn; record it so a fast turn's end is judged correctly.
export function markWorking(name: string, workerId: string): void {
  updateCrew(name, (crew) => crew.map((w) => (w.id === workerId ? { ...w, status: "working" as const, lastActiveAt: new Date().toISOString() } : w)));
}

// Paradev can drop a workspace's tags; the tag is both the sidebar folder and how peers find a Captain.
export function missingTagFixes(workspaces: { id: string; tags: string[] }[], ownedIds: string[], tag: string) {
  return workspaces
    .filter((w) => ownedIds.includes(w.id) && !w.tags.includes(tag))
    .map((w) => ({ workspaceId: w.id, tags: [...w.tags, tag] }));
}

export type QueuedStart = { id: string; input: Record<string, unknown> };

// One event per queued task, for the task at the head of the queue, once a slot is free.
export function queueSlotEvent(queue: QueuedStart[], crew: Worker[], name = "<name>") {
  const next = queue[0];
  if (!next || !canStart(crew, CONCURRENCY_CAP)) return null;
  return {
    kind: "crew.slot_free",
    ref: "queue",
    head: next.id,
    to: "captain",
    body: `A slot is free: start queued task ${next.id} with \`captain crew start ${name} --from-queue ${next.id}\` (${queue.length} queued)`,
  };
}

export async function tick(deps: DaemonDeps): Promise<void> {
  const { name, superset, log } = deps;
  const crew = readCrew(name);
  const active = crew.filter((w) => !w.archived);
  const observed: Record<string, ObservedState> = {};
  for (const hostId of new Set(active.map((w) => w.hostId))) {
    let workspaces: SnapshotWorkspace[];
    try {
      workspaces = await superset.snapshot(hostId);
    } catch (error) {
      log(`snapshot ${hostId} failed: ${message(error)}`);
      continue;
    }
    // An empty or malformed snapshot says nothing about our workers; only a real listing without them does.
    if (workspaces.length === 0) continue;
    for (const worker of active.filter((w) => w.hostId === hostId)) {
      const terminal = workspaces.find((w) => w.id === worker.workspaceId)?.terminals.find((t) => t.id === worker.terminalId);
      observed[worker.terminalId] = !terminal || !terminal.agent ? "gone" : terminal.agent.state;
    }
  }

  const reports: Record<string, ReturnType<typeof parseReport>> = {};
  for (const worker of active) {
    // Every idle worker is read, not only ones seen working: a turn can start and end between polls.
    if (observed[worker.terminalId] !== "idle") continue;
    try {
      reports[worker.id] = parseReport((await superset.agentsRead(worker)).text);
    } catch (error) {
      log(`agents read ${worker.id} failed: ${message(error)}`);
      observed[worker.terminalId] = "unknown";
    }
  }

  const diff = diffWorkers(crew, observed, reports, deps.now());
  // The crew may have changed during the network calls above: apply our updates by id to the current file.
  const updates = new Map(diff.updates.map((w) => [w.id, w]));
  updateCrew(name, (current) => current.map((w) => (w.archived || !updates.has(w.id) ? w : updates.get(w.id)!)));
  for (const event of diff.events) recordEvent(deps, event);
  for (const id of diff.nudges) {
    const worker = diff.updates.find((w) => w.id === id)!;
    try {
      if (deps.deliverQueued) await deps.deliverQueued(worker, NUDGE);
      else await superset.terminalsSend({ ...worker, text: NUDGE });
      markWorking(name, id);
      log(`nudged ${id}`);
    } catch (error) {
      log(`nudge ${id} failed: ${message(error)}`);
    }
  }

  const slot = queueSlotEvent(readJson<QueuedStart[]>(ledgerPath(name, "queue.json"), []), readCrew(name), name);
  if (slot) appendEvent(name, slot);
  for (const step of deps.extraSteps ?? []) {
    try {
      await step(deps);
    } catch (error) {
      log(`step failed: ${message(error)}`);
    }
  }
}
