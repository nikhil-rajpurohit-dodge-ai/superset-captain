import { appendFileSync } from "node:fs";
import { parse, positional, shellQuote } from "../args.ts";
import { allowedHosts } from "../config.ts";
import { ledgerPath, readCaptain, readCrew, readJson, updateJson, writeJsonAtomic } from "../ledger.ts";
import { checkNotSelf, deliver, formatFromCaptain, formatPeerMessage, type DeliveryMode, type Target } from "../send.ts";
import * as superset from "../superset.ts";
import type { HostAlias } from "../types.ts";
import { captainTag, runOnHost } from "./new.ts";

export type PeerCaptain = { name: string; host: HostAlias; hostId: string; workspaceId: string };

const CAPTAIN_NAME = /^Captain: (.+)$/;

export function findCaptains(workspacesByHost: Record<HostAlias, superset.Workspace[]>): (PeerCaptain & { hostId: string })[] {
  const peers: PeerCaptain[] = [];
  for (const [host, workspaces] of Object.entries(workspacesByHost)) {
    for (const workspace of workspaces) {
      const match = CAPTAIN_NAME.exec(workspace.name);
      if (match && workspace.tags.includes(captainTag(match[1]))) {
        peers.push({ name: match[1], host, hostId: "", workspaceId: workspace.id });
      }
    }
  }
  return peers;
}

export async function discoverCaptains(): Promise<PeerCaptain[]> {
  const byHost: Record<HostAlias, superset.Workspace[]> = {};
  const ids: Record<HostAlias, string> = {};
  for (const { alias, hostId } of allowedHosts()) {
    ids[alias] = hostId;
    byHost[alias] = await superset.workspacesList(hostId).catch(() => []);
  }
  return findCaptains(byHost).map((peer) => ({ ...peer, hostId: ids[peer.host] }));
}

async function captainTerminal(peer: PeerCaptain): Promise<Target> {
  const workspace = (await superset.snapshot(peer.hostId)).find((w) => w.id === peer.workspaceId);
  const terminal = workspace?.terminals.find((t) => t.agent?.id === "claude") ?? workspace?.terminals.find((t) => t.agent);
  if (!terminal) throw new Error(`Captain ${peer.name} has no running agent terminal`);
  return { hostId: peer.hostId, workspaceId: peer.workspaceId, terminalId: terminal.id };
}

const deliveryDeps = {
  agentsWait: (input: Target & { until: "idle"; timeoutS: number }) => superset.agentsWait(input),
  terminalsSend: (input: Target & { text?: string; keys?: string }) => superset.terminalsSend(input),
};

export async function sendCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, { to: { type: "string" }, mode: { type: "string" } });
  const name = positional(positionals, 0, "captain");
  const text = positionals.slice(1).join(" ");
  if (!values.to || text === "") throw new Error("usage: captain send <captain> --to <worker|captain:<peer>> [--mode steer|queue|interrupt] <text>");
  const captain = readCaptain(name);
  let target: Target;
  let mode: DeliveryMode;
  let body: string;
  if (values.to.startsWith("captain:")) {
    const peerName = values.to.slice("captain:".length);
    const peer = (await discoverCaptains()).find((p) => p.name === peerName);
    if (!peer) throw new Error(`no Captain named ${peerName} on the allowed hosts`);
    target = await captainTerminal(peer);
    mode = (values.mode as DeliveryMode) ?? "steer";
    body = formatPeerMessage(name, peerName, text);
    appendFileSync(ledgerPath(name, "NOTES.md"), `- ${new Date().toISOString()} to ${peerName}: ${text}\n`);
  } else {
    const worker = readCrew(name).find((w) => w.id === values.to);
    if (!worker) throw new Error(`no worker ${values.to}`);
    target = worker;
    mode = (values.mode as DeliveryMode) ?? "queue";
    body = formatFromCaptain(name, text);
  }
  checkNotSelf(captain, target.terminalId);
  // Each typed line is submitted on its own; one line keeps a message from landing as several entries.
  body = body.replace(/\s*[\r\n]+\s*/g, " ");
  const result = await deliver(target, body, mode, deliveryDeps);
  if (result === "pending") {
    updateJson<unknown[]>(ledgerPath(name, "pending-sends.json"), [], (pending) => [...pending, { target, body, at: new Date().toISOString() }]);
    console.log("target still busy; queued, the daemon delivers it when the turn ends");
    return;
  }
  console.log(`sent (${mode})`);
}

export async function peersCommand(): Promise<void> {
  const peers = await discoverCaptains();
  if (peers.length === 0) {
    console.log("No captains found.");
    return;
  }
  for (const peer of peers) {
    const terminal = await captainTerminal(peer).catch(() => null);
    const state = terminal
      ? (await superset.snapshot(peer.hostId)).find((w) => w.id === peer.workspaceId)?.terminals.find((t) => t.id === terminal.terminalId)?.agent?.raw
      : "no agent";
    console.log(`${peer.name.padEnd(16)} ${peer.host.padEnd(6)} ${state ?? "unknown"}`);
  }
}

export async function readPeerCommand(argv: string[]): Promise<void> {
  const { positionals } = parse(argv, {});
  const peerName = positional(positionals, 0, "peer");
  const peer = (await discoverCaptains()).find((p) => p.name === peerName);
  if (!peer) throw new Error(`no Captain named ${peerName} on the allowed hosts`);
  const command = `captain status ${shellQuote(peerName)} --print; echo "CAPTAIN-READ-""END"`;
  const match = await runOnHost(peer.hostId, peer.workspaceId, command, /([\s\S]*?)^CAPTAIN-READ-END\s*$/m);
  const text = match[1];
  const start = text.indexOf(`Captain ${peerName} on`);
  console.log((start >= 0 ? text.slice(start) : text).trim());
}
