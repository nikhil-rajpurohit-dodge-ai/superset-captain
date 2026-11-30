import { parse, pollUntil, positional, required, shellQuote } from "../args.ts";
import { resolveHost } from "../config.ts";
import { initLedger, readCaptain, writeCaptain } from "../ledger.ts";
import * as superset from "../superset.ts";
import type { Captain } from "../types.ts";
import { confirmOwnTrustPrompt } from "./crew.ts";

export const INIT_OK = "CAPTAIN-INIT-OK";
const INIT_OK_LINE = /^CAPTAIN-INIT-OK\s*$/m;

export function captainTag(name: string): string {
  return `captain-${name}`;
}

// Plain words, not a bare slash command: a slash command for a skill that is not loaded yet is dropped.
export function captainPrompt(name: string): string {
  return `Use the superset-captain skill to resume Captain ${name}: read its ledger with \`captain status ${name}\`, then arm \`captain wait ${name}\` in the background and wait for the human.`;
}

export function captainWorkspaceName(name: string): string {
  return `Captain: ${name}`;
}

// Runs on the captain's own host: writes the ledger there.
export async function initCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    host: { type: "string" },
    workspace: { type: "string" },
    project: { type: "string" },
    repo: { type: "string" },
    github: { type: "string" },
    merge: { type: "string" },
    set: { type: "string", multiple: true },
  });
  const name = positional(positionals, 0, "name");
  if (values.set && values.set.length > 0) {
    const captain = readCaptain(name);
    for (const pair of values.set) {
      const [key, ...rest] = pair.split("=");
      (captain as Record<string, unknown>)[key] = rest.join("=");
    }
    writeCaptain(captain);
    console.log(INIT_OK);
    return;
  }
  required(values, "host", "workspace", "project", "repo", "github");
  const { alias, hostId } = resolveHost(values.host!);
  const captain: Captain = {
    name,
    host: alias,
    hostId,
    workspaceId: values.workspace!,
    terminalId: "",
    daemonTerminalId: null,
    project: values.project!,
    githubAccount: values.github!,
    repo: values.repo!,
    mergeMethod: (values.merge as Captain["mergeMethod"]) ?? "squash",
    archived: false,
  };
  initLedger(name, captain);
  console.log(INIT_OK);
}

// Runs a shell command in a throwaway terminal on any host and returns the first match of
// `marker` in its output. Scripts print markers split in two ("CAPTAIN-X""Y") so the echoed
// command line itself never matches.
export async function runOnHost(
  hostId: string,
  workspaceId: string,
  command: string,
  marker: RegExp,
): Promise<RegExpMatchArray> {
  const { terminalId } = await superset.terminalsCreate({ hostId, workspaceId, command });
  const match = await pollUntil(
    async () => {
      const { text } = await superset.terminalsRead({ hostId, workspaceId, terminalId, maxLines: 400 });
      return text.match(marker);
    },
    { timeoutMs: 90_000, intervalMs: 1500 },
  );
  await superset.terminalsClose({ hostId, workspaceId, terminalId }).catch(() => {});
  if (match === null) throw new Error(`command on host ${hostId} did not finish: ${command.slice(0, 120)}`);
  return match;
}

export async function projectIdByName(hostId: string, projectName: string): Promise<string> {
  const project = (await superset.projectsList(hostId)).find((p) => p.name === projectName);
  if (!project) throw new Error(`project ${projectName} is not set up on host ${hostId} (superset projects setup)`);
  return project.id;
}

export async function newCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    host: { type: "string" },
    project: { type: "string" },
    repo: { type: "string" },
    github: { type: "string" },
    merge: { type: "string" },
  });
  const name = positional(positionals, 0, "name");
  required(values, "host", "project", "repo", "github");
  const { alias, hostId } = resolveHost(values.host!);
  const projectId = await projectIdByName(hostId, values.project!);

  const { workspaceId } = await superset.workspacesCreate({
    hostId,
    projectId,
    name: captainWorkspaceName(name),
    branch: `captain/${name}`,
    tags: [captainTag(name)],
  });
  console.log(`workspace ${workspaceId} on ${alias}`);

  const init = [
    "captain", "init", name, "--host", alias, "--workspace", workspaceId, "--project", values.project!,
    "--repo", values.repo!, "--github", values.github!, "--merge", values.merge ?? "squash",
  ].map(shellQuote).join(" ");
  await runOnHost(hostId, workspaceId, init, INIT_OK_LINE);

  const { sessionId } = await superset.agentsCreate({
    hostId,
    workspaceId,
    agent: "claude",
    prompt: captainPrompt(name),
  });
  await confirmOwnTrustPrompt(hostId, workspaceId, sessionId);
  const daemon = await superset.terminalsCreate({ hostId, workspaceId, command: `captain daemon ${shellQuote(name)}` });
  const set = ["captain", "init", name, "--set", `terminalId=${sessionId}`, "--set", `daemonTerminalId=${daemon.terminalId}`]
    .map(shellQuote)
    .join(" ");
  await runOnHost(hostId, workspaceId, set, INIT_OK_LINE);
  console.log(`Captain ${name} is up on ${alias}: terminal ${sessionId}, daemon ${daemon.terminalId}`);
}
