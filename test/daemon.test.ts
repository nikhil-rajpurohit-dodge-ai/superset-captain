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
