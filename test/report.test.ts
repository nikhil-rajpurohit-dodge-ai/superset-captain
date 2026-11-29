import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseReport } from "../src/report.ts";

const fixture = (name: string) =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", name), "utf8");

test("parses every field of the last report block", () => {
  assert.deepEqual(parseReport(fixture("agents-read-final.txt")), {
    worker: "health-endpoint",
    state: "final",
    summary: "Added GET /health with a test; PR open",
    pr: 12,
    head: "3f2a9c1d0b8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a",
    checks: "npm test → 14 passed",
    needs: "none",
    lesson: "api tests need PORT unset",
  });
});

test("returns null when the last assistant turn has no report", () => {
  assert.equal(parseReport(fixture("agents-read-none.txt")), null);
});

test("the report in the last assistant turn wins", () => {
  const text = [
    "Assistant: first pass",
    "CAPTAIN-REPORT", "worker: w", "state: working", "summary: old", "pr: none", "head: none",
    "checks: none", "needs: none", "lesson: none", "",
    "User: [Router] check failed",
    "",
    "Assistant: fixed it",
    "CAPTAIN-REPORT", "worker: w", "state: final", "summary: new", "pr: #7", "head: abc",
    "checks: ok", "needs: none", "lesson: none", "",
  ].join("\n");
  const report = parseReport(text);
  assert.equal(report?.summary, "new");
  assert.equal(report?.pr, 7);
});

test("ignores report template inside user messages", () => {
  const text = [
    "User: You are worker w. End every turn with:",
    "CAPTAIN-REPORT", "worker: w", "state: working | final | needs_you | blocked", "summary: <one line>", "",
    "Assistant: Starting on the task now.",
  ].join("\n");
  assert.equal(parseReport(text), null);
});

test("an unknown state is not a report", () => {
  const text = ["Assistant: done", "CAPTAIN-REPORT", "worker: w", "state: finished", "summary: x", ""].join("\n");
  assert.equal(parseReport(text), null);
});
