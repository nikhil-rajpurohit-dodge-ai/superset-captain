import { run } from "./run.ts";

export class SupersetError extends Error {
  args: string[];
  stderr: string;
  constructor(args: string[], stderr: string) {
    super(`superset ${args.join(" ")} failed: ${stderr.trim().split("\n").slice(-3).join(" | ")}`);
    this.name = "SupersetError";
    this.args = args;
    this.stderr = stderr;
  }
}

export type AgentState = "working" | "idle" | "blocked" | "unknown";

export type SnapshotTerminal = { id: string; agent: { id: string; state: AgentState; raw: string } | null };
export type SnapshotWorkspace = {
  id: string;
  name: string;
  project: string;
  branch: string;
  terminals: SnapshotTerminal[];
};
export type Workspace = {
  id: string;
  name: string;
  branch: string;
  tags: string[];
  worktreePath: string | null;
  projectName: string | null;
};
export type Project = { id: string; name: string; repoPath: string };
export type Host = { id: string; name: string; online: boolean };

const BIN = process.env.SUPERSET_BIN ?? "superset";

async function call(args: string[], timeoutMs?: number): Promise<unknown> {
  const full = [...args, "--json"];
  const result = await run(BIN, full, { timeoutMs });
  if (result.code !== 0) throw new SupersetError(full, result.stderr || result.stdout);
  const text = result.stdout.trim();
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new SupersetError(full, `unparseable output: ${text.slice(0, 200)}`);
  }
}

// Paradev stores tags as one string; several tags arrive comma-separated.
export function parseTags(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw !== "string" || raw.trim() === "") return [];
  return raw.split(",").map((tag) => tag.trim()).filter(Boolean);
}

function asArray(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && Array.isArray((value as Record<string, unknown>)[key])) {
    return (value as Record<string, unknown[]>)[key];
  }
  return [];
}

function pickId(value: unknown, keys: string[]): string {
  const record = (value ?? {}) as Record<string, unknown>;
  for (const key of keys) if (typeof record[key] === "string") return record[key] as string;
  throw new SupersetError([], `no id in response: ${JSON.stringify(value).slice(0, 200)}`);
}

export async function hostsList(): Promise<Host[]> {
  const raw = asArray(await call(["hosts", "list"]), "hosts") as Record<string, unknown>[];
  return raw.map((h) => ({
    id: String(h.id),
    name: String(h.name ?? ""),
    online: h.online === true || h.online === "yes",
  }));
}

export async function snapshot(hostId: string): Promise<SnapshotWorkspace[]> {
  const raw = asArray(await call(["snapshot", "--host", hostId]), "workspaces") as Record<string, unknown>[];
  return raw.map((w) => ({
    id: String(w.id),
    name: String(w.name ?? ""),
    project: String(w.project ?? ""),
    branch: String(w.branch ?? ""),
    terminals: (asArray(w.terminals, "terminals") as Record<string, unknown>[]).map((t) => {
      const agent = t.agent as { id?: string; state?: string } | null | undefined;
      return {
        id: String(t.id),
        agent: agent
          ? { id: String(agent.id ?? ""), state: normalizeState(agent.state), raw: String(agent.state ?? "") }
          : null,
      };
    }),
  }));
}

function normalizeState(state: unknown): AgentState {
  return state === "working" || state === "idle" || state === "blocked" ? state : "unknown";
}

export async function workspacesList(hostId: string): Promise<Workspace[]> {
  const raw = asArray(await call(["workspaces", "list", "--host", hostId]), "workspaces") as Record<
    string,
    unknown
  >[];
  return raw.map((w) => ({
    id: String(w.id),
    name: String(w.name ?? ""),
    branch: String(w.branch ?? ""),
    tags: parseTags(w.tags),
    worktreePath: typeof w.worktreePath === "string" ? w.worktreePath : null,
    projectName: typeof w.projectName === "string" ? w.projectName : null,
  }));
}

export async function workspacesCreate(input: {
  hostId: string;
  projectId: string;
  name: string;
  branch?: string;
  pr?: number;
  baseBranch?: string;
  tags: string[];
}): Promise<{ workspaceId: string }> {
  const args = ["workspaces", "create", "--host", input.hostId, "--project", input.projectId, "--name", input.name];
  if (input.branch) args.push("--branch", input.branch, "--skip-branch-prefix");
  if (input.pr !== undefined) args.push("--pr", String(input.pr));
  if (input.baseBranch) args.push("--base-branch", input.baseBranch);
  for (const tag of input.tags) args.push("--tag", tag);
  const raw = await call(args, 300_000);
  const record = raw as Record<string, unknown>;
  const workspace = (record?.workspace as Record<string, unknown> | undefined) ?? record;
  return { workspaceId: pickId(workspace, ["id", "workspaceId"]) };
}

export async function workspacesUpdate(
  hostId: string,
  id: string,
  change: { tags?: string[]; name?: string },
): Promise<void> {
  const args = ["workspaces", "update", id, "--host", hostId];
  if (change.name) args.push("--name", change.name);
  if (change.tags) {
    if (change.tags.length === 0) args.push("--clear-tags");
    for (const tag of change.tags) args.push("--tag", tag);
  }
  await call(args);
}

// On a host this removes the worktree folder (uncommitted work is lost); the branch stays.
export async function workspacesArchive(hostId: string, id: string): Promise<void> {
  await call(["workspaces", "archive", id, "--host", hostId]);
}

export async function projectsList(hostId: string): Promise<Project[]> {
  const raw = asArray(await call(["projects", "list", "--host", hostId]), "projects") as Record<string, unknown>[];
  return raw.map((p) => ({ id: String(p.id), name: String(p.name ?? ""), repoPath: String(p.repoPath ?? p.path ?? "") }));
}

export async function agentsCreate(input: {
  hostId: string;
  workspaceId: string;
  agent: string;
  prompt: string;
  model?: string;
  effort?: string;
}): Promise<{ sessionId: string }> {
  const args = [
    "agents", "create", "--host", input.hostId, "--workspace", input.workspaceId,
    "--agent", input.agent, "--prompt", input.prompt,
  ];
  if (input.model) args.push("--model", input.model);
  if (input.effort) args.push("--effort", input.effort);
  const raw = await call(args, 180_000);
  return { sessionId: pickId(raw, ["sessionId", "terminalId", "id"]) };
}

export async function agentsWait(input: {
  hostId: string;
  workspaceId: string;
  terminalId: string;
  until: "settled" | "idle" | "blocked" | "working";
  timeoutS: number;
}): Promise<{ state: string } | null> {
  const args = [
    "agents", "wait", "--host", input.hostId, "--workspace", input.workspaceId,
    "--terminal", input.terminalId, "--until", input.until, "--timeout", String(input.timeoutS),
  ];
  const result = await run(BIN, [...args, "--json"], { timeoutMs: (input.timeoutS + 30) * 1000 });
  if (result.code !== 0) return null;
  try {
    return JSON.parse(result.stdout) as { state: string };
  } catch {
    return null;
  }
}

export async function agentsRead(input: { hostId: string; workspaceId: string; terminalId: string }): Promise<{ text: string }> {
  const raw = (await call([
    "agents", "read", "--host", input.hostId, "--workspace", input.workspaceId, "--terminal", input.terminalId,
  ])) as Record<string, unknown> | null;
  return { text: typeof raw?.text === "string" ? raw.text : "" };
}

export async function terminalsCreate(input: { hostId: string; workspaceId: string; command?: string }): Promise<{ terminalId: string }> {
  const args = ["terminals", "create", "--host", input.hostId, "--workspace", input.workspaceId];
  if (input.command) args.push("--command", input.command);
  const raw = await call(args);
  const record = raw as Record<string, unknown>;
  const terminal = (record?.terminal as Record<string, unknown> | undefined) ?? record;
  return { terminalId: pickId(terminal, ["terminalId", "sessionId", "id"]) };
}

export async function terminalsList(hostId: string, workspaceId: string): Promise<{ terminalId: string; exited: boolean }[]> {
  const raw = asArray(await call(["terminals", "list", "--host", hostId, "--workspace", workspaceId]), "sessions") as Record<
    string,
    unknown
  >[];
  return raw.map((t) => ({ terminalId: String(t.terminalId ?? t.id), exited: t.exited === true }));
}

export async function terminalsRead(input: {
  hostId: string;
  workspaceId: string;
  terminalId: string;
  maxLines?: number;
}): Promise<{ text: string }> {
  const args = ["terminals", "read", "--host", input.hostId, "--workspace", input.workspaceId, "--terminal", input.terminalId];
  if (input.maxLines) args.push("--max-lines", String(input.maxLines));
  const raw = (await call(args)) as Record<string, unknown> | null;
  return { text: typeof raw?.text === "string" ? raw.text : "" };
}

export async function terminalsSend(input: {
  hostId: string;
  workspaceId: string;
  terminalId: string;
  text?: string;
  keys?: string;
}): Promise<void> {
  const args = ["terminals", "send", "--host", input.hostId, "--workspace", input.workspaceId, "--terminal", input.terminalId];
  if (input.text !== undefined) args.push("--text", input.text);
  if (input.keys !== undefined) args.push("--keys", input.keys);
  await call(args);
}

export async function terminalsClose(input: { hostId: string; workspaceId: string; terminalId: string }): Promise<void> {
  await call(["terminals", "close", "--host", input.hostId, "--workspace", input.workspaceId, "--terminal", input.terminalId]);
}

export async function notify(title: string, body: string): Promise<void> {
  await call(["notifications", "show", title, "--body", body, "--sound"]);
}
