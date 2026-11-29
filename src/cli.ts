import { hostsCommand } from "./commands/hosts.ts";
import { crewCommand } from "./commands/crew.ts";
import { daemonCommand } from "./commands/daemon.ts";
import { ghCommand } from "./commands/gh.ts";
import { approveCommand, prCommand } from "./commands/pr.ts";
import { lifecycleCommand } from "./commands/lifecycle.ts";
import { timerCommand } from "./commands/timer.ts";
import { installCommand } from "./commands/install.ts";
import { peersCommand, readPeerCommand, sendCommand } from "./commands/peers.ts";
import { waitCommand } from "./commands/wait.ts";
import { initCommand, newCommand } from "./commands/new.ts";
import { statusCommand } from "./commands/status.ts";
import { upCommand } from "./commands/up.ts";

type Command = (argv: string[]) => Promise<void>;

const commands: Record<string, Command> = {
  hosts: hostsCommand,
  init: initCommand,
  new: newCommand,
  up: upCommand,
  status: statusCommand,
  crew: crewCommand,
  daemon: daemonCommand,
  wait: waitCommand,
  send: sendCommand,
  peers: () => peersCommand(),
  read: readPeerCommand,
  gh: ghCommand,
  approve: approveCommand,
  pr: prCommand,
  timer: timerCommand,
  install: () => installCommand(),
  promote: (argv) => lifecycleCommand("promote", argv),
  demote: (argv) => lifecycleCommand("demote", argv),
  archive: (argv) => lifecycleCommand("archive", argv),
  unarchive: (argv) => lifecycleCommand("unarchive", argv),
  delete: (argv) => lifecycleCommand("delete", argv),
};

const USAGE = `captain <command> [options]

Commands:
  install                       Link the skill into Claude and captain onto PATH
  hosts [add <alias> <host id>] List or allow the hosts captains and crew may use
  new <name> --host --project --repo --github [--merge squash]
                                Create a Captain in its own sidebar folder
  init <name> ...               (runs on the captain's host) write its ledger
  up <name>                     Restart the Captain's agent and daemon if they are gone
  status <name>                 Digest and crew table
  crew start <name> --brief <file|text> --branch <type/slug> [--host] [--agent] [--model] [--effort]
  crew start <name> --role reviewer --pr <n> --brief <file|text>
  crew list|add|release|move|archive <name> ...
  daemon <name>                 Router: watches crew, PRs and timers; writes the inbox
  wait <name> [--timeout-min 50]
                                Block until inbox events arrive (run in the background)
  send <name> --to <worker|captain:<peer>> [--mode steer|queue|interrupt] <text>
  peers                         Captains on the allowed hosts
  read <peer>                   Another Captain's digest and crew (works across hosts)
  gh <name> -- <gh args>        gh bound to the captain's GitHub account
  approve <name> <pr>           (you) approve the PR's current head for merge
  pr merge <name> <pr> [--dry-run]
                                Merge only with your typed go or approval, pinned to the head
  timer <name> --in <10m|2h|3d> --note <text> | --list
  promote <name> --workspace <id> --host --project --repo --github
                                Turn a running Claude workspace into a Captain (keeps history)
  demote|archive|unarchive|delete <name>
`;

export async function main(argv: string[]): Promise<void> {
  const [name, ...rest] = argv;
  if (!name || name === "help" || name === "--help" || name === "-h") {
    process.stdout.write(USAGE);
    return;
  }
  const command = commands[name];
  if (!command) {
    process.stderr.write(`unknown command: ${name}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  try {
    await command(rest);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
