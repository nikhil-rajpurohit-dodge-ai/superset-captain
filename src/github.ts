import type { PrCheck, PrFeedback, PrState } from "./route.ts";
import { run, type RunResult } from "./run.ts";

export class WrongAccount extends Error {
  constructor(expected: string, actual: string) {
    super(`GitHub writes must use ${expected}, but the token belongs to ${actual || "nobody"}`);
    this.name = "WrongAccount";
  }
}

const verified = new Map<string, string>();

async function tokenFor(account: string): Promise<string> {
  const cached = verified.get(account);
  if (cached) return cached;
  const token = await run("gh", ["auth", "token", "--user", account]);
  if (token.code !== 0 || token.stdout.trim() === "") {
    throw new WrongAccount(account, "");
  }
  const value = token.stdout.trim();
  const who = await run("gh", ["api", "user", "--jq", ".login"], { env: { GH_TOKEN: value } });
  if (who.stdout.trim() !== account) throw new WrongAccount(account, who.stdout.trim());
  verified.set(account, value);
  return value;
}

// Every gh call for a captain goes through here, bound to that captain's account.
export function ghFor(account: string): (args: string[]) => Promise<RunResult> {
  return async (args) => run("gh", args, { env: { GH_TOKEN: await tokenFor(account) } });
}

export async function defaultBranch(gh: (args: string[]) => Promise<RunResult>, repo: string): Promise<string> {
  const result = await gh(["repo", "view", repo, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]);
  if (result.code !== 0) throw new Error(`gh repo view ${repo} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

const KNOWN_BOTS = new Set([
  "greptile-apps", "coderabbitai", "github-actions", "claude", "chatgpt-codex-connector",
  "copilot-pull-request-reviewer", "vercel", "dependabot", "sentry-io", "codex",
]);

function isBot(login: string): boolean {
  return login.endsWith("[bot]") || KNOWN_BOTS.has(login.toLowerCase());
}

type Json = Record<string, unknown>;

function toCheck(item: Json): PrCheck {
  if (item.__typename === "StatusContext") {
    const state = String(item.state ?? "").toLowerCase();
    return {
      name: String(item.context ?? ""),
      status: state === "pending" || state === "expected" ? "pending" : "completed",
      conclusion: state === "pending" || state === "expected" ? null : state,
    };
  }
  const completed = String(item.status ?? "").toUpperCase() === "COMPLETED";
  return {
    name: String(item.name ?? ""),
    status: completed ? "completed" : "pending",
    conclusion: completed ? String(item.conclusion ?? "").toLowerCase() || null : null,
  };
}

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function toFeedback(item: Json, timeKey: string): PrFeedback {
  const login = String((item.author as Json | undefined)?.login ?? "");
  return {
    author: login,
    isBot: isBot(login),
    trusted: TRUSTED_ASSOCIATIONS.has(String(item.authorAssociation ?? "")),
    at: String(item[timeKey] ?? ""),
    body: String(item.body ?? ""),
  };
}

// Trust boundary: gh's JSON is reshaped into the small PrState the router reasons about.
export function toPrState(raw: Json): PrState {
  const commits = (raw.commits as Json[] | undefined) ?? [];
  return {
    number: Number(raw.number),
    head: String(raw.headRefOid ?? ""),
    state: (["OPEN", "MERGED", "CLOSED"].includes(String(raw.state)) ? raw.state : "OPEN") as PrState["state"],
    mergeable: (["MERGEABLE", "CONFLICTING"].includes(String(raw.mergeable)) ? raw.mergeable : "UNKNOWN") as PrState["mergeable"],
    isDraft: raw.isDraft === true,
    checks: ((raw.statusCheckRollup as Json[] | undefined) ?? []).map(toCheck),
    reviews: ((raw.reviews as Json[] | undefined) ?? []).filter((r) => r.submittedAt).map((r) => toFeedback(r, "submittedAt")),
    comments: ((raw.comments as Json[] | undefined) ?? []).map((c) => toFeedback(c, "createdAt")),
    lastPushAt: String(commits.at(-1)?.committedDate ?? new Date(0).toISOString()),
  };
}

export const PR_FIELDS = "number,headRefOid,state,mergeable,isDraft,statusCheckRollup,reviews,comments,commits,baseRefName";

export async function fetchPr(gh: (args: string[]) => Promise<RunResult>, repo: string, n: number): Promise<PrState & { base: string }> {
  const result = await gh(["pr", "view", String(n), "-R", repo, "--json", PR_FIELDS]);
  if (result.code !== 0) throw new Error(`gh pr view ${n} failed: ${result.stderr.trim()}`);
  const raw = JSON.parse(result.stdout) as Json;
  return { ...toPrState(raw), base: String(raw.baseRefName ?? "") };
}
