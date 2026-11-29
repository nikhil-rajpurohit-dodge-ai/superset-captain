import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLedger } from "../src/ledger.ts";
import type { Captain, Worker } from "../src/types.ts";

export function freshCaptain(name = "demo"): Captain {
  process.env.SUPERSET_CAPTAIN_HOME = mkdtempSync(join(tmpdir(), "captain-test-"));
  const captain: Captain = {
    name, host: "mac", hostId: "host-mac", workspaceId: "ws-captain", terminalId: "t-captain",
    daemonTerminalId: null, project: "cli-harness", githubAccount: "nikhil008-git",
    repo: "nikhil008-git/cli-harness", mergeMethod: "squash", archived: false,
  };
  initLedger(name, captain);
  return captain;
}

export function worker(overrides: Partial<Worker> = {}): Worker {
  return {
    id: "w1", role: "implementer", host: "mac", hostId: "host-mac", workspaceId: "ws-1", terminalId: "t-1",
    branch: "feature/x", pr: null, status: "working", needsYou: false, waitingOn: null,
    lastActiveAt: "2026-11-30T10:00:00.000Z", lastReport: null, nudgedAt: null, archived: false,
    ...overrides,
  };
}
