import { existsSync, readFileSync } from "node:fs";
import { parse, positional, shellQuote } from "../args.ts";
import { ledgerPath, readCaptain, writeCaptain } from "../ledger.ts";
import * as superset from "../superset.ts";
import { confirmOwnTrustPrompt } from "./crew.ts";
import { captainPrompt } from "./new.ts";

export function daemonPid(name: string): number | null {
  const lock = ledgerPath(name, "daemon.lock");
  if (!existsSync(lock)) return null;
  const pid = Number(readFileSync(lock, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

// Idempotent: restarts the Captain's agent and its daemon only when they are gone.
export async function upCommand(argv: string[]): Promise<void> {
  const { positionals } = parse(argv, {});
  const name = positional(positionals, 0, "name");
  const captain = readCaptain(name);
  const { hostId, workspaceId } = captain;
  const live = await superset.terminalsList(hostId, workspaceId);
  const alive = (id: string | null) => id !== null && id !== "" && live.some((t) => t.terminalId === id && !t.exited);

  if (!alive(captain.terminalId)) {
    const { sessionId } = await superset.agentsCreate({
      hostId,
      workspaceId,
      agent: "claude",
      prompt: captainPrompt(name),
    });
    await confirmOwnTrustPrompt(hostId, workspaceId, sessionId);
    captain.terminalId = sessionId;
    console.log(`restarted Captain ${name} in terminal ${sessionId}`);
  }
  if (daemonPid(name) === null) {
    const { terminalId } = await superset.terminalsCreate({ hostId, workspaceId, command: `captain daemon ${shellQuote(name)}` });
    captain.daemonTerminalId = terminalId;
    console.log(`started daemon in terminal ${terminalId}`);
  }
  writeCaptain(captain);
  console.log(`Captain ${name} is up`);
}
