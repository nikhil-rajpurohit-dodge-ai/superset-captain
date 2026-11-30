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
