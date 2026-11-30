import { appendFileSync } from "node:fs";
import { parse, positional } from "../args.ts";
import { createInterface } from "node:readline/promises";
import { effectivePushAt, mergeGate, type Approval } from "../gate.ts";
import type { PrState } from "../route.ts";
import { defaultBranch, fetchPr, ghFor } from "../github.ts";
import { ledgerPath, readCaptain, readJson, writeJsonAtomic } from "../ledger.ts";
import * as superset from "../superset.ts";
import { captainTranscript } from "../transcript.ts";

// The Captain has a shell too; a TTY and a retyped PR number keep approval in human hands.
export function assertHumanApproval(isTty: boolean, typed: string, pr: number): void {
  if (!isTty) throw new Error("captain approve must be run by you in an interactive terminal");
  if (typed.trim() !== String(pr)) throw new Error(`approval cancelled: you typed "${typed.trim()}", not ${pr}`);
}

export async function approveCommand(argv: string[]): Promise<void> {
  const { positionals } = parse(argv, {});
  const name = positional(positionals, 0, "captain");
  const pr = Number(positional(positionals, 1, "pr"));
  const captain = readCaptain(name);
  if (!process.stdin.isTTY) assertHumanApproval(false, "", pr);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await prompt.question(`Type the PR number to approve #${pr} for merge: `);
  prompt.close();
  assertHumanApproval(true, typed, pr);
  const state = await fetchPr(ghFor(captain.githubAccount), captain.repo, pr);
  const path = ledgerPath(name, "approvals.json");
  writeJsonAtomic(path, [...readJson<Approval[]>(path, []), { pr, head: state.head, at: new Date().toISOString() }]);
  console.log(`approved #${pr} at ${state.head.slice(0, 7)}; a new push needs a new approval`);
}

export async function prCommand(argv: string[]): Promise<void> {
  const [verb, ...rest] = argv;
  if (verb !== "merge") throw new Error("usage: captain pr merge <captain> <pr> [--dry-run]");
  const { values, positionals } = parse(rest, { "dry-run": { type: "boolean" } });
  const name = positional(positionals, 0, "captain");
  const pr = Number(positional(positionals, 1, "pr"));
  const captain = readCaptain(name);
  const gh = ghFor(captain.githubAccount);
  const state = await fetchPr(gh, captain.repo, pr);

  const problems: string[] = [];
  if (state.state !== "OPEN") problems.push(`state is ${state.state}`);
  if (state.mergeable !== "MERGEABLE") problems.push(`mergeable is ${state.mergeable}`);
  if (state.checks.some((c) => c.status !== "completed")) problems.push("checks still running");
  if (state.checks.some((c) => c.status === "completed" && !["success", "neutral", "skipped"].includes(c.conclusion ?? ""))) {
    problems.push("a check failed");
  }
  const base = await defaultBranch(gh, captain.repo);
  if (state.base !== base) problems.push(`base is ${state.base}, expected ${base}`);
  if (problems.length > 0) throw new Error(`#${pr} is not ready: ${problems.join("; ")}`);

  const worktree = (await superset.workspacesList(captain.hostId)).find((w) => w.id === captain.workspaceId)?.worktreePath;
  if (!worktree) throw new Error("cannot find the Captain's worktree to read its transcript");
  const verdict = mergeGate(
    captainTranscript(worktree),
    readJson<Approval[]>(ledgerPath(name, "approvals.json"), []),
    pr,
    state.head,
    effectivePushAt(state.lastPushAt, readJson<Record<string, PrState>>(ledgerPath(name, "pr-state.json"), {})[String(pr)], state.head, new Date()),
  );
  if (!verdict.allowed) throw new Error(`refused: ${verdict.reason}`);
  if (values["dry-run"]) {
    console.log(`would merge #${pr} at ${state.head.slice(0, 7)} (${captain.mergeMethod}); ${verdict.reason}`);
    return;
  }

  if (state.isDraft) {
    const ready = await gh(["pr", "ready", String(pr), "-R", captain.repo]);
    if (ready.code !== 0) throw new Error(`gh pr ready failed: ${ready.stderr.trim()}`);
  }
  const merged = await gh(["pr", "merge", String(pr), "-R", captain.repo, `--${captain.mergeMethod}`, "--match-head-commit", state.head]);
  if (merged.code !== 0) throw new Error(`gh pr merge failed: ${merged.stderr.trim()}`);
  const said = verdict.quote ? `"${verdict.quote.replace(/\s+/g, " ")}"` : "captain approve";
  appendFileSync(ledgerPath(name, "DECISIONS.md"), `- ${new Date().toISOString()} merge #${pr} at ${state.head}: ${said}\n`);
  console.log(`merged #${pr} at ${state.head.slice(0, 7)} (${captain.mergeMethod}); ${verdict.reason}`);
}
