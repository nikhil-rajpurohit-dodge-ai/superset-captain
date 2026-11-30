import type { Worker } from "./types.ts";

export type PrCheck = { name: string; status: "completed" | "pending"; conclusion: string | null };
export type PrFeedback = { author: string; isBot: boolean; trusted: boolean; at: string; body: string };
export type PrState = {
  number: number;
  head: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  isDraft: boolean;
  checks: PrCheck[];
  reviews: PrFeedback[];
  comments: PrFeedback[];
  lastPushAt: string;
  headSeenAt?: string;
};
export type Routed = { to: "owner" | "captain"; kind: string; text: string; key: string };

const FAILED = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure", "error"]);
const RECENT_MS = 3 * 24 * 60 * 60 * 1000;
const NO_CHECKS_AFTER_MS = 30 * 60 * 1000;

const failed = (c: PrCheck) => c.status === "completed" && c.conclusion !== null && FAILED.has(c.conclusion);
const allPassed = (s: PrState) => s.checks.length > 0 && s.checks.every((c) => c.status === "completed" && !failed(c));
const short = (sha: string) => sha.slice(0, 7);

// Pure: given the last and the current PR state, decide which events go to the worker that
// owns the PR and which go to the Captain. Capy's rules: failures at once, passes once all
// finish, bots ignored by default, merges and conflicts only for recently active owners.
export function routePr(
  prev: PrState | null,
  next: PrState,
  owner: Worker,
  now: Date,
  opts: { ignoreBots: boolean },
): Routed[] {
  const routed: Routed[] = [];
  const n = next.number;
  const sameHead = prev !== null && prev.head === next.head;
  const ownerRecent = now.getTime() - Date.parse(owner.lastActiveAt) <= RECENT_MS;

  for (const check of next.checks.filter(failed)) {
    const before = sameHead ? prev!.checks.find((c) => c.name === check.name) : undefined;
    if (before && failed(before)) continue;
    routed.push({
      to: "owner",
      kind: "pr.check_failed",
      key: `pr.check_failed|${n}|${next.head}|${check.name}`,
      text: `[Router] PR #${n}: check ${check.name} failed (${check.conclusion}) on ${short(next.head)}. Read the logs (gh run view --log-failed), fix, push, and report.`,
    });
  }

  if (next.state === "OPEN" && allPassed(next) && !(sameHead && allPassed(prev!))) {
    routed.push({
      to: "owner",
      kind: "pr.checks_passed",
      key: `pr.checks_passed|${n}|${next.head}`,
      text: `[Router] PR #${n}: all ${next.checks.length} checks passed on ${short(next.head)}.`,
    });
    if (next.mergeable !== "CONFLICTING") {
      routed.push({
        to: "captain",
        kind: "pr.ready",
        key: `pr.ready|${n}|${next.head}`,
        text: `PR #${n} (${owner.id}): checks green on ${short(next.head)}, no conflict${next.isDraft ? ", still a draft" : ""}.`,
      });
    }
  }

  const pushedAt = Math.max(Date.parse(next.lastPushAt), next.headSeenAt ? Date.parse(next.headSeenAt) : 0);
  if (next.state === "OPEN" && next.checks.length === 0 && now.getTime() - pushedAt >= NO_CHECKS_AFTER_MS) {
    const text = `PR #${n}: no checks reported in 30 minutes since the push of ${short(next.head)}.`;
    routed.push({ to: "owner", kind: "pr.nochecks", key: `pr.nochecks|${n}|${next.head}|owner`, text: `[Router] ${text}` });
    routed.push({ to: "captain", kind: "pr.nochecks", key: `pr.nochecks|${n}|${next.head}`, text });
  }

  if (prev !== null) {
    const seen = new Set([...prev.reviews, ...prev.comments].map((f) => `${f.author}|${f.at}`));
    const fresh = [...next.reviews, ...next.comments].filter(
      // Workers run unattended with write access: only people with write access (or bots, when asked) steer them.
      (f) => !seen.has(`${f.author}|${f.at}`) && (f.isBot ? !opts.ignoreBots : f.trusted),
    );
    if (fresh.length > 0) {
      const latest = fresh.map((f) => f.at).sort().at(-1)!;
      routed.push({
        to: "owner",
        kind: "pr.feedback",
        key: `pr.feedback|${n}|${latest}`,
        text: `[Router] PR #${n}: ${fresh.length} new review comment(s) from ${[...new Set(fresh.map((f) => f.author))].join(", ")}. Read them (gh pr view ${n} --comments), address each, push, and report.`,
      });
    }
  }

  if (next.mergeable === "CONFLICTING" && prev?.mergeable !== "CONFLICTING" && ownerRecent) {
    routed.push({
      to: "owner",
      kind: "pr.conflict",
      key: `pr.conflict|${n}|${next.head}`,
      text: `[Router] PR #${n} now conflicts with its base. Rebase or merge the base in, resolve, push, and report.`,
    });
  }

  if (next.state === "MERGED" && prev?.state !== "MERGED") {
    routed.push({ to: "captain", kind: "pr.merged", key: `pr.merged|${n}`, text: `PR #${n} (${owner.id}) was merged.` });
    if (ownerRecent) {
      routed.push({ to: "owner", kind: "pr.merged", key: `pr.merged|${n}|owner`, text: `[Router] PR #${n} was merged. Stop work on it and end your turn with a final report.` });
    }
  }
  return routed;
}
