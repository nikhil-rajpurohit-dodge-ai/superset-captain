import { existsSync, rmSync } from "node:fs";
import { parse, positional } from "../args.ts";
import { acquireLock, markWorking, missingTagFixes, recordEvent, releaseLock, shouldWakeCaptain, tick, type DaemonDeps } from "../daemon.ts";
import { pendingBytes } from "../inbox.ts";
import { fireDueTimers } from "../timers.ts";
import { ledgerPath, readCaptain, readCrew, readJson, updateJson, writeJsonAtomic } from "../ledger.ts";
import { deliver, type Target } from "../send.ts";
import { fetchPr, ghFor } from "../github.ts";
import { routePr, type PrState } from "../route.ts";

import * as superset from "../superset.ts";

export const STATE_POLL_MS = 15_000;
export const PR_POLL_MS = 75_000;

type PendingSend = { target: Target; body: string; at: string };

const shortQueue = {
  agentsWait: (input: Target & { until: "idle"; timeoutS: number }) => superset.agentsWait({ ...input, timeoutS: 5 }),
  terminalsSend: (input: Target & { text?: string; keys?: string }) => superset.terminalsSend(input),
};

// Queued messages whose target was busy: retried every tick, typed only once it is idle.
async function flushPendingSends(deps: DaemonDeps): Promise<void> {
  const path = ledgerPath(deps.name, "pending-sends.json");
  const pending = readJson<PendingSend[]>(path, []);
  if (pending.length === 0) return;
  const delivered = new Set<string>();
  for (const item of pending) {
    if ((await deliver(item.target, item.body, "queue", shortQueue)) === "pending") continue;
    delivered.add(`${item.at}|${item.target.terminalId}|${item.body}`);
    deps.log(`delivered queued message to ${item.target.terminalId}`);
  }
  // `captain send` may have parked a new message meanwhile: remove only what was delivered.
  if (delivered.size > 0) updateJson<PendingSend[]>(path, [], (current) => current.filter((item) => !delivered.has(`${item.at}|${item.target.terminalId}|${item.body}`)));
}

let lastPrPoll = 0;

// Every ~75 s: fetch each owned PR with the captain's account and route what changed.
async function pollPrs(deps: DaemonDeps): Promise<void> {
  if (Date.now() - lastPrPoll < PR_POLL_MS) return;
  lastPrPoll = Date.now();
  const captain = readCaptain(deps.name);
  const owners = readCrew(deps.name).filter((w) => !w.archived && w.role === "implementer" && w.pr !== null);
  if (owners.length === 0) return;
  const gh = ghFor(captain.githubAccount);
  const statePath = ledgerPath(deps.name, "pr-state.json");
  const routedPath = ledgerPath(deps.name, "routed-keys.json");
  const previous = readJson<Record<string, PrState>>(statePath, {});
  const routedKeys = new Set(readJson<string[]>(routedPath, []));
  for (const owner of owners) {
    let next: PrState;
    try {
      next = await fetchPr(gh, captain.repo, owner.pr!);
    } catch (error) {
      deps.log(`pr #${owner.pr} poll failed: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const before = previous[String(owner.pr)];
    next = { ...next, headSeenAt: before?.head === next.head ? (before.headSeenAt ?? deps.now().toISOString()) : deps.now().toISOString() };
    for (const item of routePr(before ?? null, next, owner, deps.now(), { ignoreBots: true })) {
      if (routedKeys.has(item.key)) continue;
      routedKeys.add(item.key);
      if (item.to === "owner") {
        await deps.deliverQueued?.(owner, item.text);
        markWorking(deps.name, owner.id);
      }
      else recordEvent(deps, { kind: item.kind, ref: `pr-${owner.pr}`, head: item.key, to: "captain", body: item.text });
      deps.log(`routed ${item.kind} for #${owner.pr} to ${item.to}`);
    }
    previous[String(owner.pr)] = next;
  }
  writeJsonAtomic(statePath, previous);
  writeJsonAtomic(routedPath, [...routedKeys].slice(-5000));
}

const TAG_CHECK_MS = 5 * 60_000;
let lastTagCheck = 0;

async function keepTags(deps: DaemonDeps): Promise<void> {
  if (Date.now() - lastTagCheck < TAG_CHECK_MS) return;
  lastTagCheck = Date.now();
  const captain = readCaptain(deps.name);
  const owned = [{ hostId: captain.hostId, workspaceId: captain.workspaceId }, ...readCrew(deps.name).filter((w) => !w.archived)];
  for (const hostId of new Set(owned.map((o) => o.hostId))) {
    const ids = owned.filter((o) => o.hostId === hostId).map((o) => o.workspaceId);
    for (const fix of missingTagFixes(await superset.workspacesList(hostId), ids, `captain-${deps.name}`)) {
      await superset.workspacesUpdate(hostId, fix.workspaceId, { tags: fix.tags });
      deps.log(`restored tag captain-${deps.name} on workspace ${fix.workspaceId}`);
    }
  }
}

async function wakeCaptainIfUnarmed(deps: DaemonDeps): Promise<void> {
  const pending = pendingBytes(deps.name);
  if (pending <= 0) return;
  const captain = readCaptain(deps.name);
  const pokePath = ledgerPath(deps.name, "poke.json");
  const captainState = (await superset.snapshot(captain.hostId))
    .find((w) => w.id === captain.workspaceId)?.terminals.find((t) => t.id === captain.terminalId)?.agent?.state;
  const input = {
    pendingBytes: pending,
    waiterSeenAt: readJson<string | null>(ledgerPath(deps.name, "waiter.json"), null),
    captainState,
    lastPokeAt: readJson<string | null>(pokePath, null),
    now: deps.now(),
  };
  if (!shouldWakeCaptain(input)) return;
  await superset.terminalsSend({
    hostId: captain.hostId,
    workspaceId: captain.workspaceId,
    terminalId: captain.terminalId,
    text: `[Router] Events are waiting and no waker is armed. Run \`captain wait ${deps.name}\` in the background now.`,
  });
  writeJsonAtomic(pokePath, deps.now().toISOString());
  deps.log("poked the Captain: events waiting, no waker");
}

export function daemonDeps(name: string): DaemonDeps {
  return {
    name,
    now: () => new Date(),
    log: (line) => console.log(`${new Date().toISOString()} ${line}`),
    superset,
    deliverQueued: async (target, text) => {
      if ((await deliver(target, text, "queue", shortQueue)) === "pending") {
        const path = ledgerPath(name, "pending-sends.json");
        writeJsonAtomic(path, [...readJson<PendingSend[]>(path, []), { target, body: text, at: new Date().toISOString() }]);
      }
    },
    notify: (title, body) => superset.notify(title, body),
    extraSteps: [flushPendingSends, pollPrs, wakeCaptainIfUnarmed, keepTags, async (deps) => void fireDueTimers(deps.name, deps.now())],
  };
}

export async function daemonCommand(argv: string[]): Promise<void> {
  const { positionals } = parse(argv, {});
  const name = positional(positionals, 0, "name");
  readCaptain(name);
  if (!acquireLock(name)) {
    console.error(`daemon already running for Captain ${name}`);
    process.exitCode = 1;
    return;
  }
  const stopFile = ledgerPath(name, ".stop");
  if (existsSync(stopFile)) rmSync(stopFile);
  const stop = () => {
    releaseLock(name);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const deps = daemonDeps(name);
  deps.log(`router daemon for Captain ${name} started (pid ${process.pid})`);
  while (!existsSync(stopFile)) {
    try {
      await tick(deps);
    } catch (error) {
      deps.log(`tick failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, STATE_POLL_MS));
  }
  rmSync(stopFile);
  releaseLock(name);
  deps.log("stopped");
}
