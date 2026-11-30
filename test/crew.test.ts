import { test } from "node:test";
import assert from "node:assert/strict";
import { isProtectedBranch, canStart } from "../src/commands/crew.ts";
import type { Worker } from "../src/types.ts";

test("protected branches are refused", () => {
  for (const branch of ["main", "master", "develop", "development", "release/1.2", "trunk"]) {
    assert.equal(isProtectedBranch(branch, "trunk"), true, branch);
  }
  assert.equal(isProtectedBranch("feature/health", "main"), false);
});

const worker = (status: Worker["status"], archived = false): Worker => ({
  id: Math.random().toString(36).slice(2), role: "implementer", host: "mac", hostId: "h", workspaceId: "w",
  terminalId: "t", branch: "feature/x", pr: null, status, needsYou: false, waitingOn: null,
  lastActiveAt: "2026-11-30T00:00:00.000Z", lastReport: null, nudgedAt: null, archived,
});

test("the concurrency cap counts running workers only", () => {
  const five = [worker("working"), worker("working"), worker("waiting"), worker("working"), worker("waiting")];
  assert.equal(canStart(five, 5), false);
  assert.equal(canStart([...five.slice(0, 4), worker("working", true)], 5), true);
  assert.equal(canStart([...five.slice(0, 4), worker("idle")], 5), true);
});

import { trustPromptKeys } from "../src/commands/crew.ts";

const trustScreen = (path: string) =>
  [" Accessing workspace:", "", ` ${path}`, "", " Quick safety check: Is this a project you created or one you trust?",
   " ❯ No, exit", "   Yes, I trust this folder"].join("\n");

test("the trust prompt is confirmed only for the worktree the captain just created", () => {
  const ours = "/Users/n/.paradev/worktrees/cli-harness/chore/captain-hello";
  assert.equal(trustPromptKeys(trustScreen(ours), ours), "down,enter");
  assert.equal(trustPromptKeys(trustScreen("/Users/n/Downloads/random"), ours), null);
  assert.equal(trustPromptKeys("Claude is working…", ours), null);
});

import { reviewCheckoutScript, REVIEW_AT } from "../src/commands/crew.ts";

test("a reviewer checks out the PR head itself, through the captain's credentials, not Paradev's --pr", () => {
  const script = reviewCheckoutScript(12);
  assert.match(script, /git fetch -q origin pull\/12\/head/);
  assert.match(script, /git checkout -q --detach FETCH_HEAD/);
  assert.ok(!REVIEW_AT.test(script), "the echoed command line must not match its own marker");
  assert.equal("CAPTAIN-REVIEW-AT 66d00da1".match(REVIEW_AT)?.[1], "66d00da1");
});

const codexTrustScreen = (path: string) =>
  ["  Folder access", `  ${path}`, "  Note: You’re in a subdirectory of a Git project. Trusting will apply to the repository root:",
   "  /Users/n/projects/cli-harness", "  Trust this folder? Codex can read, edit, and run files here, subject to your permission settings.",
   "› 1. Trust and continue", "  2. Quit", "  enter continue · esc quit"].join("\n");

test("Codex's own trust prompt is confirmed too, and only for our worktree", () => {
  const ours = "/Users/n/.paradev/worktrees/cli-harness/review/pr-3-review-3";
  assert.equal(trustPromptKeys(codexTrustScreen(ours), ours), "enter");
  assert.equal(trustPromptKeys(codexTrustScreen("/Users/n/Downloads/random"), ours), null);
});

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identityScript } from "../src/commands/crew.ts";

test("worker identity stays in the worker's worktree and never changes the human's checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "captain-identity-"));
  const bin = join(root, "bin");
  execFileSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "gh"), `#!/bin/sh
case "$*" in
  "auth token --user bot-account") echo tok123 ;;
  *".name // .login"*) echo "Bot Person" ;;
  *"--jq .id"*) echo 42 ;;
  *"--jq .login"*) echo bot-account ;;
esac
`);
  chmodSync(join(bin, "gh"), 0o755);
  const main = join(root, "repo");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", main]);
  git(main, "config", "user.name", "Human");
  git(main, "commit", "-q", "--allow-empty", "-m", "init");
  const worktree = join(root, "worker");
  git(main, "worktree", "add", "-q", "-b", "feature/x", worktree);

  const out = execFileSync("sh", ["-c", identityScript("bot-account")], { cwd: worktree, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.match(out, /CAPTAIN-IDENTITY bot-account/);
  assert.equal(git(worktree, "config", "user.name"), "Bot Person");
  assert.equal(git(main, "config", "user.name"), "Human");
  const mainHelper = spawnSync("git", ["config", "--local", "--get-all", "credential.https://github.com.helper"], { cwd: main, encoding: "utf8" });
  assert.equal(mainHelper.stdout.trim(), "", "the human's checkout keeps its own credentials");
});
