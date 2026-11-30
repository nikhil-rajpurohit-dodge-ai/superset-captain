# Superset Captain

A Capy-style Captain and crew for [Paradev](https://paradev.sh) (the `superset` CLI). You talk to one long-lived Claude session, the Captain. It splits big work into pieces, starts worker agents (Claude by default, Codex for review) in their own Paradev workspaces on your Mac or your own VM, watches their PRs and CI, and brings you only what needs you. Captains can message each other.

It is a Claude skill (`skills/superset-captain/SKILL.md`) plus a small `captain` CLI that does what needs to be deterministic: the crew registry, a router daemon, the event inbox, PR routing, and the merge gate.

## Install

Needs Node `>=24.22.1 <25`, `gh`, and the `superset` CLI (2.0.12 or newer) signed in.

```bash
git clone https://github.com/nikhil008-git/superset-captain ~/superset-captain
cd ~/superset-captain && node bin/captain.ts install
```

`install` links the skill into `${CLAUDE_CONFIG_DIR:-~/.claude}/skills/` and `captain` into `~/.local/bin/`. Do the same on every host that will run a Captain or its crew.

Hosts are set in `~/.superset-captain/config.json` (`captain hosts` lists them). Only the hosts listed there are ever used.

## Use

```bash
captain new platform --host vm --project cli-harness --repo owner/repo --github <your-gh-login>
```

A `Captain: platform` workspace appears in the sidebar under a `captain-platform` folder, with Claude already running the skill. Talk to it in plain words. Its crew appears in the same folder.

| You type to the Captain | It does |
|---|---|
| a task, or several | Asks one round of questions, shows a plan table, waits for `go` |
| `go` | Starts the workers |
| `status` | Digest and crew table |
| `merge 12` | Merges PR 12 if checks pass, with no conflict, pinned to the current head |
| `pause <worker>` / `peek <worker>` | Interrupts a worker / opens it in a tab |
| `timer 30m <note>` | Wakes itself later |
| "from now on …" | Saves the rule to its ledger |
| `handoff` | Writes its state to the ledger so you can clear context |

## CLI

```
captain new | up | status | promote | demote | archive | unarchive | delete <name>
captain crew start|list|add|release|move|archive <name> …
captain send <name> --to <worker|captain:peer> [--mode steer|queue|interrupt] "<text>"
captain peers | read <peer>
captain wait <name>              # the Captain's waker; exits on the next event
captain daemon <name>            # the router; started by `new`/`up`
captain gh <name> -- <gh args>   # gh as the Captain's GitHub account
captain approve <name> <pr>      # you approve the PR's current head
captain pr merge <name> <pr> [--dry-run]
captain timer <name> --in 10m|2h|3d --note "<text>" | --list
captain hosts | install
```

## How It Works

- **Ledger** per Captain in `~/.superset-captain/captains/<name>/`: `AGENTS.md` (rules for the Captain), `CREW.md` (rules for workers, pasted into every brief), `NOTES.md`, `DECISIONS.md`, `DIGEST.md`, `crew.json`, `inbox.jsonl`.
- **Router daemon** (one terminal in the Captain's workspace) polls `superset snapshot` every 15 s and each PR every 75 s. It reads each worker's final `CAPTAIN-REPORT` block, nudges a worker that ends a turn without one, sends CI failures, review comments and conflicts to the worker that owns the PR, and writes events for the Captain to the inbox.
- **Waker**: the Captain ends each turn with `captain wait <name>` running in the background. It exits on the next event, which wakes the Captain.
- **Sidebar**: every workspace is tagged `captain-<name>`, which Paradev shows as a folder.
- **GitHub identity**: workers commit, push and open PRs as the Captain's `--github` account (git config, credential helper and `GH_TOKEN` set per worktree; the login is checked before the agent starts).

## Tested End To End

On a private TypeScript repo, from the Mac: one ask produced a plan and waited for `go`; two Claude workers opened PRs as the configured GitHub account; CI results and review comments reached the worker that owns each PR; two Codex reviewers reviewed the exact PR heads; the Captain asked "Merge?"; `captain pr merge` refused without a go and merged after `merge 3`, pinned to the reviewed head; two Captains exchanged messages; archive and unarchive kept every worktree. The router re-wakes a Captain whose turn died (for example when the laptop slept) and flags a worker that looks busy for two hours without a report.

## Known Limits

- **Merge gate**: `captain pr merge` needs `merge N` typed in the Captain's chat after the current head was pushed, or `captain approve <name> N`. Text sent into the Captain's terminal with `superset terminals send` looks the same as typing in Claude's transcript. Router and peer messages carry prefixes the gate rejects, and `captain send` refuses the Captain's own terminal, but a raw `superset terminals send` from another agent could still pass as you. `captain approve` needs a person at an interactive terminal who retypes the PR number, and the skill forbids the Captain from running it; an agent with a shell could still forge either path, so treat the gate as a guard against mistakes, not against a hostile agent.
- **No cross-host files**: a Captain on one host never reads files on another. Reports come from `superset agents read`; `captain read <peer>` runs on the peer's host.
- **Paradev cloud workspaces** are not used; only your own hosts.
- A turn shorter than one poll is caught by its new report, but a worker that ends such a turn without a report is only nudged on the next turn end.
- Every host that runs a Captain or crew needs the Captain's GitHub account signed in to `gh` there, and the project set up in Paradev on that host.
- Codex workers: the reviewer preset bypasses approvals; the Claude preset runs with `--dangerously-skip-permissions`. Give workers repositories you are fine with them changing.
