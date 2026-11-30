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

test("a compaction summary, a sidechain or a transcript-only entry is never the human's go", () => {
  const lines = [
    { type: "user", timestamp: "2026-11-30T10:02:00.000Z", isCompactSummary: true, message: { content: "This session is being continued... the user said merge 12" } },
    { type: "user", timestamp: "2026-11-30T10:02:00.000Z", isSidechain: true, message: { content: "merge 12" } },
    { type: "user", timestamp: "2026-11-30T10:02:00.000Z", isVisibleInTranscriptOnly: true, message: { content: "merge 12" } },
  ].map((l) => JSON.stringify(l)).join("\n");
  assert.deepEqual(parseTranscript(lines), []);
});

import { effectivePushAt } from "../src/gate.ts";

test("the gate dates a head by when the router first saw it, not by its commit time", () => {
  const now = new Date("2026-11-30T10:20:00.000Z");
  assert.equal(effectivePushAt("2026-11-30T10:00:00.000Z", { head: "abc", headSeenAt: "2026-11-30T10:10:00.000Z" }, "abc", now), "2026-11-30T10:10:00.000Z");
  assert.equal(effectivePushAt("2026-11-30T10:15:00.000Z", { head: "abc", headSeenAt: "2026-11-30T10:10:00.000Z" }, "abc", now), "2026-11-30T10:15:00.000Z");
  assert.equal(effectivePushAt("2026-11-30T10:00:00.000Z", { head: "old", headSeenAt: "2026-11-30T10:10:00.000Z" }, "abc", now), now.toISOString(), "an unseen head is dated now");
  assert.equal(effectivePushAt("2026-11-30T10:00:00.000Z", undefined, "abc", now), now.toISOString());
});

import { assertHumanApproval } from "../src/commands/pr.ts";

test("captain approve needs a person at a terminal who retypes the PR number", () => {
  assert.throws(() => assertHumanApproval(false, "12", 12), /terminal/);
  assert.throws(() => assertHumanApproval(true, "13", 12));
  assert.doesNotThrow(() => assertHumanApproval(true, " 12 ", 12));
});
