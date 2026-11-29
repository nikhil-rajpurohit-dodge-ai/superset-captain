import { existsSync, renameSync, writeFileSync } from "node:fs";
import { parse, pollUntil, positional, required, shellQuote } from "../args.ts";
import { resolveHost } from "../config.ts";
import { ledgerDir, ledgerPath, readCaptain, readCrew, writeCaptain } from "../ledger.ts";
import { deliver, formatFromCaptain } from "../send.ts";
import * as superset from "../superset.ts";
import { captainTag, captainWorkspaceName, INIT_OK, runOnHost } from "./new.ts";
import { daemonPid, upCommand } from "./up.ts";

async function stopDaemon(name: string): Promise<void> {
  if (daemonPid(name) === null) return;
  writeFileSync(ledgerPath(name, ".stop"), "");
  await pollUntil(async () => (daemonPid(name) === null ? true : null), { timeoutMs: 40_000, intervalMs: 1000 });
}

async function setTags(hostId: string, workspaceId: string, change: (tags: string[]) => string[]): Promise<void> {
  const workspace = (await superset.workspacesList(hostId)).find((w) => w.id === workspaceId);
  await superset.workspacesUpdate(hostId, workspaceId, { tags: change(workspace?.tags ?? []) });
}

// An existing workspace with a running Claude session becomes a Captain and keeps its history.
async function promote(name: string, values: Record<string, string | boolean | undefined>): Promise<void> {
  required(values, "workspace", "host", "project", "repo", "github");
  const { alias, hostId } = resolveHost(String(values.host));
  const workspaceId = String(values.workspace);
  const terminal = (await superset.snapshot(hostId)).find((w) => w.id === workspaceId)?.terminals.find((t) => t.agent?.id === "claude");
  if (!terminal) throw new Error(`no Claude session running in workspace ${workspaceId}`);
  await superset.workspacesUpdate(hostId, workspaceId, { name: captainWorkspaceName(name) });
  await setTags(hostId, workspaceId, (tags) => [...tags.filter((t) => t !== captainTag(name)), captainTag(name)]);
  const init = [
    "captain", "init", name, "--host", alias, "--workspace", workspaceId, "--project", String(values.project),
    "--repo", String(values.repo), "--github", String(values.github),
  ].map(shellQuote).join(" ");
  await runOnHost(hostId, workspaceId, init, new RegExp(`^${INIT_OK}\\s*$`, "m"));
  const daemon = await superset.terminalsCreate({ hostId, workspaceId, command: `captain daemon ${shellQuote(name)}` });
  const set = ["captain", "init", name, "--set", `terminalId=${terminal.id}`, "--set", `daemonTerminalId=${daemon.terminalId}`].map(shellQuote).join(" ");
  await runOnHost(hostId, workspaceId, set, new RegExp(`^${INIT_OK}\\s*$`, "m"));
  await superset.terminalsSend({
    hostId,
    workspaceId,
    terminalId: terminal.id,
    text: `You are now Captain ${name}. Use the superset-captain skill: read \`captain status ${name}\`, then arm \`captain wait ${name}\` in the background.`,
  });
  console.log(`promoted workspace ${workspaceId} to Captain ${name}`);
}

export async function lifecycleCommand(verb: string, argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    workspace: { type: "string" }, host: { type: "string" }, project: { type: "string" },
    repo: { type: "string" }, github: { type: "string" },
  });
  const name = positional(positionals, 0, "captain");
  if (verb === "promote") return promote(name, values);

  const captain = readCaptain(name);
  const crew = readCrew(name).filter((w) => !w.archived);
  if (verb === "demote") {
    await stopDaemon(name);
    await superset.workspacesUpdate(captain.hostId, captain.workspaceId, { name });
    await setTags(captain.hostId, captain.workspaceId, (tags) => tags.filter((t) => t !== captainTag(name)));
    console.log(`Captain ${name} is a plain session again; its ledger stays in ${ledgerDir(name)}`);
    return;
  }
  if (verb === "archive") {
    await stopDaemon(name);
    const snapshots = new Map<string, superset.SnapshotWorkspace[]>();
    for (const worker of crew) {
      if (!snapshots.has(worker.hostId)) snapshots.set(worker.hostId, await superset.snapshot(worker.hostId).catch(() => []));
      const state = snapshots.get(worker.hostId)!.find((w) => w.id === worker.workspaceId)?.terminals.find((t) => t.id === worker.terminalId)?.agent?.state;
      if (state === "working") await superset.terminalsSend({ ...worker, keys: "esc" }).catch(() => {});
    }
    writeCaptain({ ...captain, archived: true });
    console.log(`Captain ${name} archived: daemon stopped, crew paused, every workspace and worktree kept`);
    return;
  }
  if (verb === "unarchive") {
    writeCaptain({ ...captain, archived: false });
    await upCommand([name]);
    const deps = { agentsWait: superset.agentsWait, terminalsSend: superset.terminalsSend };
    for (const worker of crew) {
      await deliver(worker, formatFromCaptain(name, "Resuming. Continue from your last report."), "queue", deps, 10).catch(() => "pending");
    }
    console.log(`Captain ${name} unarchived; ${crew.length} worker(s) told to resume`);
    return;
  }
  if (verb === "delete") {
    if (!captain.archived) throw new Error(`archive Captain ${name} first`);
    for (const worker of crew) await setTags(worker.hostId, worker.workspaceId, (tags) => tags.filter((t) => t !== captainTag(name))).catch(() => {});
    await superset.workspacesArchive(captain.hostId, captain.workspaceId);
    const kept = `${ledgerDir(name)}.deleted-${new Date().toISOString().slice(0, 10)}`;
    if (!existsSync(kept)) renameSync(ledgerDir(name), kept);
    console.log(`Captain ${name} deleted; crew released, ledger kept at ${kept}`);
    return;
  }
  throw new Error(`unknown lifecycle verb ${verb}`);
}
