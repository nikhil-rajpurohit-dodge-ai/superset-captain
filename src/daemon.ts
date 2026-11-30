import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { appendEvent } from "./inbox.ts";
import { ledgerPath, readCrew, readJson, writeCrew } from "./ledger.ts";
import { parseReport } from "./report.ts";
import { diffWorkers, type ObservedState } from "./states.ts";
import type { SnapshotWorkspace } from "./superset.ts";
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
  writeCrew(name, readCrew(name).map((w) => (w.id === workerId ? { ...w, status: "working" as const, lastActiveAt: new Date().toISOString() } : w)));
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
  writeCrew(name, diff.updates);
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

  const queue = readJson<unknown[]>(ledgerPath(name, "queue.json"), []);
  if (queue.length > 0 && canStart(diff.updates, CONCURRENCY_CAP)) {
    appendEvent(name, {
      kind: "crew.slot_free",
      ref: "queue",
      head: String(diff.updates.filter((w) => w.status === "working").length),
      to: "captain",
      body: `${queue.length} queued task(s) can start now (queue.json)`,
    });
  }
  for (const step of deps.extraSteps ?? []) {
    try {
      await step(deps);
    } catch (error) {
      log(`step failed: ${message(error)}`);
    }
  }
}
