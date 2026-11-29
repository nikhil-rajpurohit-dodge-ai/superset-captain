import { readFileSync, existsSync } from "node:fs";
import { parse, positional } from "../args.ts";
import { ledgerPath, readCaptain, readCrew } from "../ledger.ts";
import type { Worker } from "../types.ts";
import { daemonPid } from "./up.ts";

export function crewTable(crew: Worker[]): string {
  const live = crew.filter((w) => !w.archived);
  if (live.length === 0) return "No crew.";
  const rows = live.map((w) => {
    const flag = w.needsYou ? "NEEDS YOU" : "";
    const status = w.status === "waiting" && w.waitingOn ? `waiting on ${w.waitingOn}` : w.status;
    const pr = w.pr ? `#${w.pr}` : "-";
    return `| ${w.id} | ${w.role} | ${w.host} | ${status} | ${pr} | ${flag} | ${w.lastReport?.summary ?? ""} |`;
  });
  return ["| Worker | Role | Host | Status | PR | | Last report |", "|---|---|---|---|---|---|---|", ...rows].join("\n");
}

export async function statusCommand(argv: string[]): Promise<void> {
  const { positionals } = parse(argv, { print: { type: "boolean" } });
  const name = positional(positionals, 0, "name");
  const captain = readCaptain(name);
  const digestPath = ledgerPath(name, "DIGEST.md");
  const digest = existsSync(digestPath) ? readFileSync(digestPath, "utf8").trim() : "# Digest";
  const daemon = daemonPid(name) ? "running" : "stopped";
  console.log(`Captain ${name} on ${captain.host}${captain.archived ? " (archived)" : ""}, daemon ${daemon}\n`);
  console.log(digest + "\n");
  console.log(crewTable(readCrew(name)));
}
