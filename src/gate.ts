import type { TranscriptEntry } from "./transcript.ts";

// A commit's own date can be older than its push. Date a head by when the router first saw it,
// and treat a head the router has not seen yet as pushed just now.
export function effectivePushAt(
  lastPushAt: string,
  seen: { head: string; headSeenAt?: string } | undefined,
  head: string,
  now: Date,
): string {
  if (!seen || seen.head !== head || !seen.headSeenAt) return now.toISOString();
  return Date.parse(seen.headSeenAt) > Date.parse(lastPushAt) ? seen.headSeenAt : lastPushAt;
}

export type Approval = { pr: number; head: string; at: string };
export type GateVerdict = { allowed: boolean; reason: string; quote: string | null };

const INJECTED = /^\s*(\[From |\[Router\]|<)/;
const NEGATED = /\b(don'?t|do not|never|not|no)\b[^\n]*\b(merge|ship)\b/i;

function namesMerge(text: string, pr: number): boolean {
  return new RegExp(`\\b(merge|ship)\\b[^\\n]*?(?<!\\d)${pr}(?!\\d)`, "i").test(text);
}

// The Captain can write DECISIONS.md, so the gate never trusts it. A merge needs words
// the human typed after the current head was pushed, or their own `captain approve` for this head.
export function mergeGate(
  entries: TranscriptEntry[],
  approvals: Approval[],
  pr: number,
  head: string,
  lastPushAt: string,
): GateVerdict {
  if (approvals.some((a) => a.pr === pr && a.head === head)) {
    return { allowed: true, reason: `captain approve recorded for #${pr} at ${head.slice(0, 7)}`, quote: null };
  }
  const pushed = Date.parse(lastPushAt);
  const go = entries.findLast(
    (e) => Date.parse(e.at) > pushed && !INJECTED.test(e.text) && !NEGATED.test(e.text) && namesMerge(e.text, pr),
  );
  if (go) return { allowed: true, reason: `you typed it at ${go.at}`, quote: go.text.trim() };
  return {
    allowed: false,
    reason: `no "merge ${pr}" typed by you after the push of ${head.slice(0, 7)} (${lastPushAt}), and no captain approve for this head`,
    quote: null,
  };
}
