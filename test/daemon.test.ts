import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { acquireLock, tick } from "../src/daemon.ts";
import { ledgerPath, writeCrew } from "../src/ledger.ts";
import { SupersetError } from "../src/superset.ts";
import { freshCaptain, worker } from "./helpers.ts";

beforeEach(() => freshCaptain());

test("daemon tick survives a failing superset call", async () => {
  writeCrew("demo", [worker()]);
  const logs: string[] = [];
  await tick({
    name: "demo",
    now: () => new Date(),
    log: (line) => logs.push(line),
    superset: {
      snapshot: async () => { throw new SupersetError(["snapshot"], "Session expired"); },
      agentsRead: async () => ({ text: "" }),
      terminalsSend: async () => {},
    },
  });
  assert.ok(logs.some((line) => line.includes("Session expired")));
});

test("second daemon refuses while lock holder alive", () => {
  writeFileSync(ledgerPath("demo", "daemon.lock"), String(process.pid));
  assert.equal(acquireLock("demo"), false);
});

test("a stale lock from a dead process is taken over", () => {
  writeFileSync(ledgerPath("demo", "daemon.lock"), "999999");
  assert.equal(acquireLock("demo"), true);
});

import { shouldNotify } from "../src/daemon.ts";

test("only events that need Nikhil ring the desktop", () => {
  const e = (kind: string, body = "") => ({ kind, ref: "w1", head: null, to: "captain", body });
  assert.equal(shouldNotify(e("worker.report", "w1 (needs_you): pick A or B")), true);
  assert.equal(shouldNotify(e("worker.report", "w1 (final): done")), false);
  assert.equal(shouldNotify(e("worker.blocked")), true);
  assert.equal(shouldNotify(e("worker.stuck")), true);
  assert.equal(shouldNotify(e("pr.ready")), true);
  assert.equal(shouldNotify(e("timer.due")), false);
});

import { shouldWakeCaptain } from "../src/daemon.ts";

test("the router pokes the Captain only when events wait, no waker runs, and the Captain is idle", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");
  const base = { pendingBytes: 120, waiterSeenAt: "2026-11-30T09:58:00.000Z", captainState: "idle", lastPokeAt: null, now };
  assert.equal(shouldWakeCaptain(base), true);
  assert.equal(shouldWakeCaptain({ ...base, pendingBytes: 0 }), false, "nothing waiting");
  assert.equal(shouldWakeCaptain({ ...base, waiterSeenAt: "2026-11-30T09:59:50.000Z" }), false, "a waker is polling");
  assert.equal(shouldWakeCaptain({ ...base, captainState: "working" }), false, "the Captain is mid-turn");
  assert.equal(shouldWakeCaptain({ ...base, lastPokeAt: "2026-11-30T09:57:00.000Z" }), false, "poked recently");
  assert.equal(shouldWakeCaptain({ ...base, lastPokeAt: "2026-11-30T09:40:00.000Z" }), true, "poked long ago");
});

import { readCrew } from "../src/ledger.ts";

test("a worker added while a tick is in flight is not lost", async () => {
  writeCrew("demo", [worker()]);
  await tick({
    name: "demo", now: () => new Date(), log: () => {},
    superset: {
      snapshot: async () => {
        writeCrew("demo", [...readCrew("demo"), worker({ id: "w2", terminalId: "t-2" })]);
        return [{ id: "ws-1", name: "crew: w1", project: "p", branch: "b", terminals: [{ id: "t-1", agent: { id: "claude", state: "working", raw: "working" } }] }];
      },
      agentsRead: async () => ({ text: "" }),
      terminalsSend: async () => {},
    },
  });
  assert.deepEqual(readCrew("demo").map((w) => w.id).sort(), ["w1", "w2"]);
});

test("an empty snapshot is not taken as every worker dying", async () => {
  writeCrew("demo", [worker({ status: "working" })]);
  await tick({
    name: "demo", now: () => new Date(), log: () => {},
    superset: { snapshot: async () => [], agentsRead: async () => ({ text: "" }), terminalsSend: async () => {} },
  });
  assert.equal(readCrew("demo")[0].status, "working");
});

import { queueSlotEvent } from "../src/daemon.ts";

test("a free slot names the queued task at the head of the queue, once per task", () => {
  const queue = [{ id: "q-a", input: { brief: "a" } }, { id: "q-b", input: { brief: "b" } }];
  assert.equal(queueSlotEvent(queue, [])?.head, "q-a");
  assert.match(queueSlotEvent(queue, [])!.body, /--from-queue q-a/);
  assert.equal(queueSlotEvent([], []), null);
});

import { missingTagFixes } from "../src/daemon.ts";

test("workspaces that lost the captain's folder tag are re-tagged, keeping their other tags", () => {
  const workspaces = [
    { id: "ws-captain", tags: [] as string[] },
    { id: "ws-1", tags: ["captain-demo"] },
    { id: "ws-2", tags: ["mine"] },
    { id: "ws-other", tags: [] as string[] },
  ];
  assert.deepEqual(missingTagFixes(workspaces, ["ws-captain", "ws-1", "ws-2"], "captain-demo"), [
    { workspaceId: "ws-captain", tags: ["captain-demo"] },
    { workspaceId: "ws-2", tags: ["mine", "captain-demo"] },
  ]);
});
