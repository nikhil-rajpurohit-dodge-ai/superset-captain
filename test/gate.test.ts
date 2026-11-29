import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeGate } from "../src/gate.ts";
import { parseTranscript, projectDirName } from "../src/transcript.ts";

const fixture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "transcript-merge.jsonl"), "utf8");
const pushed = "2026-11-30T09:59:00.000Z";

test("only human-typed text entries are read from the transcript", () => {
  assert.deepEqual(parseTranscript(fixture).map((e) => e.text), [
    "Use the superset-captain skill to resume Captain demo",
    "merge 12",
    "<command-name>/clear</command-name>",
  ]);
});

test("'merge 12' typed after the head was pushed allows the merge", () => {
  const verdict = mergeGate(parseTranscript(fixture), [], 12, "abc", pushed);
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.quote, "merge 12");
});

test("go before head push is refused", () => {
  assert.equal(mergeGate(parseTranscript(fixture), [], 12, "abc", "2026-11-30T10:05:00.000Z").allowed, false);
});

test("router-injected go is refused", () => {
  const entries = [
    { at: "2026-11-30T10:02:00.000Z", text: "[Router] merge 12" },
    { at: "2026-11-30T10:02:00.000Z", text: "[From Captain web] merge 12" },
  ];
  assert.equal(mergeGate(entries, [], 12, "abc", pushed).allowed, false);
});

test("a go for another PR, or a negated one, is refused", () => {
  assert.equal(mergeGate([{ at: "2026-11-30T10:02:00.000Z", text: "merge 13" }], [], 12, "abc", pushed).allowed, false);
  assert.equal(mergeGate([{ at: "2026-11-30T10:02:00.000Z", text: "merge 123" }], [], 12, "abc", pushed).allowed, false);
  assert.equal(mergeGate([{ at: "2026-11-30T10:02:00.000Z", text: "don't merge 12 yet" }], [], 12, "abc", pushed).allowed, false);
});

test("'ship #12' and 'yes merge PR 12 please' count", () => {
  assert.equal(mergeGate([{ at: "2026-11-30T10:02:00.000Z", text: "ship #12" }], [], 12, "abc", pushed).allowed, true);
  assert.equal(mergeGate([{ at: "2026-11-30T10:02:00.000Z", text: "yes merge PR 12 please" }], [], 12, "abc", pushed).allowed, true);
});

test("an approval for the current head allows; one for an old head does not", () => {
  assert.equal(mergeGate([], [{ pr: 12, head: "abc", at: "2026-11-30T10:02:00.000Z" }], 12, "abc", pushed).allowed, true);
  assert.equal(mergeGate([], [{ pr: 12, head: "old", at: "2026-11-30T10:02:00.000Z" }], 12, "abc", pushed).allowed, false);
});

test("project folder names follow Claude's encoding", () => {
  assert.equal(projectDirName("/Users/n/.paradev/worktrees/cli-harness/captain/demo"), "-Users-n--paradev-worktrees-cli-harness-captain-demo");
});
