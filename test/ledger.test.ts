import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLedger, ledgerDir, readCrew, writeCrew, readCaptain } from "../src/ledger.ts";
import type { Captain, Worker } from "../src/types.ts";

const captain: Captain = {
  name: "demo",
  host: "mac",
  hostId: "host-mac-1",
  workspaceId: "ws-1",
  terminalId: "",
  daemonTerminalId: null,
  project: "cli-harness",
  githubAccount: "nikhil008-git",
  repo: "nikhil008-git/cli-harness",
  mergeMethod: "squash",
  archived: false,
};

beforeEach(() => {
  process.env.SUPERSET_CAPTAIN_HOME = mkdtempSync(join(tmpdir(), "captain-ledger-"));
});

test("initLedger creates every Captain Drive file in a private directory", () => {
  initLedger("demo", captain);
  const dir = ledgerDir("demo");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const files = readdirSync(dir);
  for (const name of ["AGENTS.md", "CREW.md", "NOTES.md", "DECISIONS.md", "DIGEST.md", "roster.md", "captain.json"]) {
    assert.ok(files.includes(name), `missing ${name}`);
  }
  for (const folder of ["skills", "reports", "renders", "handoffs"]) assert.ok(files.includes(folder), `missing ${folder}/`);
  assert.equal(readCaptain("demo").githubAccount, "nikhil008-git");
});

test("initLedger run again keeps what the Captain already wrote", () => {
  initLedger("demo", captain);
  const notes = join(ledgerDir("demo"), "NOTES.md");
  writeFileSync(notes, "my plan\n");
  initLedger("demo", captain);
  assert.equal(readFileSync(notes, "utf8"), "my plan\n");
});

test("crew registry round-trips and starts empty", () => {
  initLedger("demo", captain);
  assert.deepEqual(readCrew("demo"), []);
  const worker: Worker = {
    id: "w1", role: "implementer", host: "mac", hostId: captain.hostId, workspaceId: "ws-2", terminalId: "t-2",
    branch: "feature/x", pr: null, status: "working", needsYou: false, waitingOn: null,
    lastActiveAt: "2026-11-30T00:00:00.000Z", lastReport: null, nudgedAt: null, archived: false,
  };
  writeCrew("demo", [worker]);
  assert.deepEqual(readCrew("demo"), [worker]);
});
