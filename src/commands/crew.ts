import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, positional, required, shellQuote } from "../args.ts";
import { resolveHost } from "../config.ts";
import { defaultBranch, ghFor } from "../github.ts";
import { ledgerPath, readCaptain, readCrew, readJson, updateCrew, updateJson } from "../ledger.ts";
import type { QueuedStart } from "../daemon.ts";
import * as superset from "../superset.ts";
import type { Captain, Worker } from "../types.ts";
import { captainTag, projectIdByName, runOnHost } from "./new.ts";
import { crewTable } from "./status.ts";

const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates");
export const CONCURRENCY_CAP = 5;
const PROTECTED = [/^main$/, /^master$/, /^develop$/, /^development$/, /^release\//];

export const REVIEW_AT = /^CAPTAIN-REVIEW-AT (\S+)\s*$/m;

// Paradev's --pr resolves the PR with the host's default gh account, which may not see the repo.
// The reviewer's worktree fetches the PR head itself, through the captain's credential helper.
export function reviewCheckoutScript(pr: number): string {
  return `git fetch -q origin pull/${pr}/head && git checkout -q --detach FETCH_HEAD && echo "CAPTAIN-REVIEW""-AT $(git rev-parse HEAD)"`;
}

export function isProtectedBranch(branch: string, defaultBranchName: string): boolean {
  return branch === defaultBranchName || PROTECTED.some((pattern) => pattern.test(branch));
}

export function canStart(crew: Worker[], cap: number): boolean {
  return crew.filter((w) => !w.archived && (w.status === "working" || w.status === "waiting")).length < cap;
}

export function crewWorkspaceName(workerId: string): string {
  return `crew: ${workerId}`;
}

function render(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");
}

// Binds the worktree to the captain's GitHub account and prints the login it ends up with.
export function identityScript(account: string): string {
  const a = shellQuote(account);
  const helper = shellQuote(`!f(){ echo username=x-access-token; echo password=$(gh auth token --user ${account}); }; f`);
  return [
    `T=$(gh auth token --user ${a} 2>/dev/null)`,
    `if [ -z "$T" ]; then echo "CAPTAIN-IDEN""TITY none"; else`,
    `N=$(GH_TOKEN=$T gh api user --jq '.name // .login'); I=$(GH_TOKEN=$T gh api user --jq .id)`,
    // Per-worktree config: the human's own checkout of an existing repo keeps its identity.
    `git config extensions.worktreeConfig true`,
    `git config --worktree user.name "$N"; git config --worktree user.email "$I+${account}@users.noreply.github.com"`,
    `git config --worktree --unset-all credential.https://github.com.helper 2>/dev/null; git config --worktree --add credential.https://github.com.helper ""; git config --worktree --add credential.https://github.com.helper ${helper}`,
    `mkdir -p .claude; printf '{"env":{"GH_TOKEN":"%s"}}\\n' "$T" > .claude/settings.local.json`,
    `X=$(git rev-parse --git-path info/exclude); mkdir -p "$(dirname "$X")"; grep -qx '.claude/settings.local.json' "$X" 2>/dev/null || echo '.claude/settings.local.json' >> "$X"`,
    `echo "CAPTAIN-IDEN""TITY $(GH_TOKEN=$T gh api user --jq .login)"; fi`,
  ].join("\n");
}

// Claude asks to trust every new folder. Confirm it only when the screen names the exact
// worktree this captain just created; anything else stays for a human.
// Claude and Codex each ask to trust a new folder. Answer only when the screen names our own worktree.
export function trustPromptKeys(screen: string, worktreePath: string): string | null {
  if (!screen.includes(worktreePath)) return null;
  if (screen.includes("Yes, I trust this folder")) return "down,enter";
  if (screen.includes("Trust this folder? Codex") && screen.includes("1. Trust and continue")) return "enter";
  return null;
}

export async function confirmOwnTrustPrompt(hostId: string, workspaceId: string, terminalId: string): Promise<void> {
  const worktreePath = (await superset.workspacesList(hostId)).find((w) => w.id === workspaceId)?.worktreePath;
  if (!worktreePath) return;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const { text } = await superset.terminalsRead({ hostId, workspaceId, terminalId, maxLines: 60 });
    const keys = trustPromptKeys(text, worktreePath);
    if (keys) {
      await superset.terminalsSend({ hostId, workspaceId, terminalId, keys });
      return;
    }
    if (/CAPTAIN-REPORT|esc to interrupt|^Assistant:/m.test(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

function uniqueId(crew: Worker[], wanted: string): string {
  const base = wanted.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "worker";
  let id = base;
  for (let n = 2; crew.some((w) => w.id === id); n++) id = `${base}-${n}`;
  return id;
}

export async function startWorker(
  captain: Captain,
  input: {
    brief: string;
    branch?: string;
    host?: string;
    role: Worker["role"];
    pr?: number;
    agent?: string;
    model?: string;
    effort?: string;
    id?: string;
  },
  queuedId?: string,
): Promise<Worker | "queued"> {
  const crew = readCrew(captain.name);
  const queuePath = ledgerPath(captain.name, "queue.json");
  if (!canStart(crew, CONCURRENCY_CAP)) {
    // A task started from the queue stays in its place; a new one joins the end.
    if (!queuedId) updateJson<QueuedStart[]>(queuePath, [], (q) => [...q, { id: `q-${randomUUID().slice(0, 8)}`, input }]);
    return "queued";
  }
  const gh = ghFor(captain.githubAccount);
  if (input.role === "implementer") {
    if (!input.branch) throw new Error("an implementer needs --branch");
    if (isProtectedBranch(input.branch, await defaultBranch(gh, captain.repo))) {
      throw new Error(`refusing protected branch ${input.branch}`);
    }
  } else if (input.pr === undefined) {
    throw new Error("a reviewer needs --pr");
  }
  const { alias, hostId } = resolveHost(input.host ?? captain.host);
  const id = uniqueId(crew, input.id ?? (input.role === "reviewer" ? `review-${input.pr}` : input.branch!.split("/").pop()!));
  const projectId = await projectIdByName(hostId, captain.project);
  const { workspaceId } = await superset.workspacesCreate({
    hostId,
    projectId,
    name: crewWorkspaceName(id),
    branch: input.role === "implementer" ? input.branch : `review/pr-${input.pr}-${id}`,
    tags: [captainTag(captain.name)],
  });

  const identity = await runOnHost(hostId, workspaceId, identityScript(captain.githubAccount), /^CAPTAIN-IDENTITY (\S+)\s*$/m);
  if (identity[1] !== captain.githubAccount) {
    await superset.workspacesArchive(hostId, workspaceId).catch(() => {});
    throw new Error(`worker ${id} would push as ${identity[1]}, not ${captain.githubAccount}; sign ${captain.githubAccount} in to gh on ${alias}`);
  }

  if (input.role === "reviewer") {
    const checkedOut = await runOnHost(hostId, workspaceId, reviewCheckoutScript(input.pr!), REVIEW_AT);
    console.error(`reviewer ${id} is at PR #${input.pr} head ${checkedOut[1].slice(0, 7)}`);
  }

  const crewRules = readFileSync(ledgerPath(captain.name, "CREW.md"), "utf8");
  const template = readFileSync(join(TEMPLATE_DIR, input.role === "reviewer" ? "reviewer-brief.md" : "brief.md"), "utf8");
  const prompt = render(template, {
    workerId: id,
    captain: captain.name,
    repo: captain.repo,
    branch: input.branch ?? "",
    pr: String(input.pr ?? ""),
    brief: input.brief,
    crew: crewRules,
    gh: `GH_TOKEN=$(gh auth token --user ${captain.githubAccount}) gh`,
  });
  const { sessionId } = await superset.agentsCreate({
    hostId,
    workspaceId,
    agent: input.agent ?? (input.role === "reviewer" ? "codex" : "claude"),
    prompt,
    model: input.model,
    effort: input.effort,
  });
  await confirmOwnTrustPrompt(hostId, workspaceId, sessionId);
  const worker: Worker = {
    id,
    role: input.role,
    host: alias,
    hostId,
    workspaceId,
    terminalId: sessionId,
    branch: input.branch ?? `pr-${input.pr}`,
    pr: input.pr ?? null,
    status: "working",
    needsYou: false,
    waitingOn: null,
    lastActiveAt: new Date().toISOString(),
    lastReport: null,
    nudgedAt: null,
    archived: false,
  };
  updateCrew(captain.name, (current) => [...current, worker]);
  if (queuedId) updateJson<QueuedStart[]>(queuePath, [], (q) => q.filter((entry) => entry.id !== queuedId));
  return worker;
}

function findWorker(crew: Worker[], id: string): Worker {
  const worker = crew.find((w) => w.id === id);
  if (!worker) throw new Error(`no worker ${id}`);
  return worker;
}

async function retag(hostId: string, workspaceId: string, remove: string | null, add: string | null): Promise<void> {
  const workspace = (await superset.workspacesList(hostId)).find((w) => w.id === workspaceId);
  const tags = (workspace?.tags ?? []).filter((tag) => tag !== remove);
  if (add && !tags.includes(add)) tags.push(add);
  await superset.workspacesUpdate(hostId, workspaceId, { tags });
}

export async function crewCommand(argv: string[]): Promise<void> {
  const [verb, ...rest] = argv;
  const { values, positionals } = parse(rest, {
    brief: { type: "string" },
    branch: { type: "string" },
    host: { type: "string" },
    role: { type: "string" },
    pr: { type: "string" },
    agent: { type: "string" },
    model: { type: "string" },
    effort: { type: "string" },
    id: { type: "string" },
    "from-queue": { type: "string" },
    workspace: { type: "string" },
    terminal: { type: "string" },
    to: { type: "string" },
  });
  const name = positional(positionals, 0, "captain");
  const captain = readCaptain(name);

  if (verb === "start" && values["from-queue"]) {
    const queuedId = values["from-queue"];
    const entry = readJson<QueuedStart[]>(ledgerPath(name, "queue.json"), []).find((q) => q.id === queuedId);
    if (!entry) throw new Error(`no queued task ${queuedId}`);
    const result = await startWorker(captain, entry.input as Parameters<typeof startWorker>[1], queuedId);
    console.log(result === "queued" ? `still queued: ${CONCURRENCY_CAP} workers already running` : `started ${result.id} on ${result.host} (terminal ${result.terminalId})`);
    return;
  }
  if (verb === "start") {
    required(values, "brief");
    const briefPath = values.brief!;
    const brief = existsSync(briefPath) ? readFileSync(briefPath, "utf8") : briefPath;
    const result = await startWorker(captain, {
      brief,
      branch: values.branch,
      host: values.host,
      role: values.role === "reviewer" ? "reviewer" : "implementer",
      pr: values.pr ? Number(values.pr) : undefined,
      agent: values.agent,
      model: values.model,
      effort: values.effort,
      id: values.id,
    });
    console.log(result === "queued" ? `queued: ${CONCURRENCY_CAP} workers already running` : `started ${result.id} on ${result.host} (terminal ${result.terminalId})`);
    return;
  }
  if (verb === "list") {
    console.log(crewTable(readCrew(name)));
    return;
  }
  if (verb === "add") {
    required(values, "workspace", "host");
    const { alias, hostId } = resolveHost(values.host!);
    const crew = readCrew(name);
    const terminalId =
      values.terminal ??
      (await superset.snapshot(hostId)).find((w) => w.id === values.workspace)?.terminals.find((t) => t.agent)?.id;
    if (!terminalId) throw new Error(`no agent terminal in workspace ${values.workspace}; pass --terminal`);
    await retag(hostId, values.workspace!, null, captainTag(name));
    const worker: Worker = {
      id: uniqueId(crew, values.id ?? values.workspace!.slice(0, 8)), role: "implementer", host: alias, hostId,
      workspaceId: values.workspace!, terminalId, branch: "", pr: values.pr ? Number(values.pr) : null,
      status: "idle", needsYou: false, waitingOn: null, lastActiveAt: new Date().toISOString(), lastReport: null,
      nudgedAt: null, archived: false,
    };
    updateCrew(name, (current) => [...current, worker]);
    console.log(`added ${worker.id} to Captain ${name}'s crew`);
    return;
  }
  const id = positional(positionals, 1, "worker");
  const crew = readCrew(name);
  const worker = findWorker(crew, id);
  if (verb === "release") {
    await retag(worker.hostId, worker.workspaceId, captainTag(name), null);
    updateCrew(name, (current) => current.filter((w) => w.id !== id));
    console.log(`released ${id}`);
    return;
  }
  if (verb === "move") {
    required(values, "to");
    const target = readCaptain(values.to!);
    await retag(worker.hostId, worker.workspaceId, captainTag(name), captainTag(target.name));
    updateCrew(name, (current) => current.filter((w) => w.id !== id));
    updateCrew(target.name, (current) => [...current, { ...worker, id: uniqueId(current, worker.id) }]);
    console.log(`moved ${id} to Captain ${target.name}`);
    return;
  }
  if (verb === "archive") {
    await superset.workspacesArchive(worker.hostId, worker.workspaceId);
    updateCrew(name, (current) => current.map((w) => (w.id === id ? { ...w, archived: true } : w)));
    console.log(`archived ${id} (workspace removed, branch kept)`);
    return;
  }
  throw new Error(`unknown crew verb: ${verb ?? ""} (start, list, add, release, move, archive)`);
}
