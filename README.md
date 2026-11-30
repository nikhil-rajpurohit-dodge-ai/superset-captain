# Superset Captain

A Capy-style Captain and crew for [Paradev](https://paradev.sh) (the `superset` CLI). You talk to one long-lived Claude session, the Captain. It splits big work into pieces, starts worker agents (Claude by default, Codex for review) in their own Paradev workspaces on your Mac or your own VM, watches their PRs and CI, and brings you only what needs you. Captains can message each other.

It is a Claude skill (`skills/superset-captain/SKILL.md`) plus a small `captain` CLI that does what needs to be deterministic: the crew registry, a router daemon, the event inbox, PR routing, and the merge gate.

## Getting Started

**1. Have these on the machine.**
- The Paradev desktop app and its CLI, signed in: `superset auth login` (check with `superset auth whoami`).
- Node `>=24.22.1 <25`.
- Claude Code, signed in (`claude`, then `/login`). The Captain and implementers are Claude.
- Optional: Codex, signed in (`codex login`). Reviewers are Codex by default.
- `gh`, signed in as the GitHub account the workers should commit and open PRs as (`gh auth login`). It must have write access to the repo.

**2. Install.**

```bash
git clone https://github.com/nikhil008-git/superset-captain ~/superset-captain
cd ~/superset-captain && node bin/captain.ts install
```

This links the skill into `${CLAUDE_CONFIG_DIR:-~/.claude}/skills/` and `captain` into `~/.local/bin/` (put that on your `PATH`).

**3. Allow your hosts.** Nothing runs on a host you have not added.

```bash
superset hosts list                      # find your machine's host id
captain hosts add mac <host id>
captain hosts                            # shows each allowed host and whether it is online
```

To keep someone else's host on a shared machine off limits, add its id to `"blocked"` in `~/.superset-captain/config.json`.

**4. Make sure the repo is a Paradev project on that host.**

```bash
superset projects list --local           # already there? use its name below
superset projects create --local --name my-app --import ~/code/my-app
```

**5. Start a Captain.**

```bash
cd ~/code/my-app
captain new platform
```

Inside the repo folder, `new` finds the GitHub repo from `git remote`, the Paradev project by folder or name, the GitHub account from your active `gh` login, and uses the `mac` host. It prints what it picked. Pass any of `--host`, `--project`, `--repo` or `--github` to override, for example `--github <other login>` or `--host vm`.

A `Captain: platform` workspace appears in the sidebar under a `captain-platform` folder, with Claude already running the skill. Talk to it in plain words. Its workers appear in the same folder.

**Adding a second machine (a VM).** Repeat steps 1 and 2 on it. Then:
1. On your laptop, run `captain hosts add vm <its host id>` and copy `~/.superset-captain/config.json` to the VM.
2. Set the repo up there with `superset projects setup <project id> --host <vm host id> --parent-dir /home/<you>/projects`. Give it an absolute path, because `~` is not expanded.
3. Start a Captain with `--host vm`, or start workers with `--host vm`.

Every machine that runs a Captain or its workers needs Claude, `gh`, and the project there.

## From Any Claude Chat

`captain install` also adds a `captains` skill. In any Claude chat, say what you want and Claude runs the command:

| You say | Claude runs |
|---|---|
| "start a captain for this repo" | `captain new <name>` (suggests a name if you give none) |
| "… on the VM" / "… with my personal account" | adds `--host vm` / `--github <login>` |
| "how are my captains doing?" | `captain peers`, then `captain read` for each one |
| "what's harness doing?" | `captain read harness` |
| "pause harness" / "wake harness up" | `captain archive harness` / `captain unarchive harness` |
| "harness is stuck" | `captain up harness` |
| "delete quick" | asks you first, then `captain delete quick` |
| "add my VM" | `captain hosts add vm <host id>` |

It never merges, approves, starts workers, or types into a Captain. Those stay with the Captain and with you.

## Talking To The Captain

| You type to the Captain | It does |
|---|---|
| a task, or several | Asks one round of questions, shows a plan table, waits for `go` |
| `go` | Starts the workers |
| `status` | Digest and crew table |
| `merge 12` | Merges PR 12 if checks passed, the review is clean and there is no conflict, pinned to the reviewed commit |
| `pause <worker>` / `peek <worker>` | Interrupts a worker / opens it in a tab |
| `timer 30m <note>` | Wakes itself later |
| "from now on …" | Saves the rule to its ledger |
| `handoff` | Writes its state to the ledger so you can clear context |

## CLI

```
captain new <name> [--host --project --repo --github]   # inside a repo, the flags are found for you
captain up | status | promote | demote | archive | unarchive | delete <name>
captain crew start <name> --brief <file|text> --branch <b> [--host --agent --model --effort]
captain crew start <name> --role reviewer --pr <n> --brief "<what to check>"
captain crew start <name> --from-queue <id>     # when a slot frees up
captain crew list|add|release|move|archive <name> …
captain send <name> --to <worker|captain:peer> [--mode steer|queue|interrupt] "<text>"
captain peers | read <peer>
captain wait <name>              # the Captain's waker; exits on the next event
captain daemon <name>            # the router; started by `new`/`up`
captain gh <name> -- <gh args>   # gh as the Captain's GitHub account
captain approve <name> <pr>      # you approve the PR's current head
captain pr merge <name> <pr> [--dry-run]
captain timer <name> --in 10m|2h|3d --note "<text>" | --list
captain hosts | hosts add <alias> <host id> | install
```

## How It Works

- **Ledger** per Captain in `~/.superset-captain/captains/<name>/`: `AGENTS.md` (rules for the Captain), `CREW.md` (rules for workers, pasted into every brief), `NOTES.md`, `DECISIONS.md`, `DIGEST.md`, `crew.json`, `inbox.jsonl`.
- **Router daemon** (one terminal in the Captain's workspace) polls `superset snapshot` every 15 s and each PR every 75 s. It reads each worker's final `CAPTAIN-REPORT` block, nudges a worker that ends a turn without one, sends CI failures, review comments and conflicts to the worker that owns the PR, and writes events for the Captain to the inbox.
- **Waker**: the Captain ends each turn with `captain wait <name>` running in the background. It exits on the next event, which wakes the Captain.
- **Router extras**:
  - at most 5 workers run at once, and the rest queue;
  - CI failures, review comments and conflicts go to the worker that owns the PR;
  - bots, and people without write access to the repo, are ignored;
  - a worker that stops without a report is nudged once, then flagged;
  - a worker that looks busy for 2 hours without a report is flagged;
  - a Captain whose turn died (laptop sleep, API error) is woken again;
  - desktop pings go out only for things that need you.
- **Reviews**: each PR gets a separate reviewer worker (Codex by default). It checks out the exact PR commit, never pushes, and posts its findings on the PR.
- **Trust prompts**: Claude's and Codex's "trust this folder?" prompts are answered only for the Captain's own worktrees.
- **Sidebar**: every workspace is tagged `captain-<name>`, which Paradev shows as a folder. The router puts the tag back if Paradev drops it.
- **GitHub identity**: workers commit, push and open PRs as the Captain's `--github` account (git name, email and credential helper are set in that worker's worktree only, so your own checkout keeps its identity; the login is checked before the agent starts).

## Tested End To End

On a private TypeScript repo, from the Mac: one ask produced a plan and waited for `go`; two Claude workers opened PRs as the configured GitHub account; CI results and review comments reached the worker that owns each PR; two Codex reviewers reviewed the exact PR heads; the Captain asked "Merge?"; `captain pr merge` refused without a go and merged after `merge 3`, pinned to the reviewed head; two Captains exchanged messages; archive and unarchive kept every worktree. The router re-wakes a Captain whose turn died (for example when the laptop slept) and flags a worker that looks busy for two hours without a report.

On the VM: a Captain ran there with a second GitHub account; a Codex worker on the VM opened a PR as that account and its report reached the VM router; `captain peers` on either machine listed the Captains on both; a message from the VM Captain reached the Mac Captain.

## Known Limits

- **Merge gate**: `captain pr merge` needs `merge N` typed in the Captain's chat after the current head was pushed, or `captain approve <name> N`. Text sent into the Captain's terminal with `superset terminals send` looks the same as typing in Claude's transcript. Router and peer messages carry prefixes the gate rejects, and `captain send` refuses the Captain's own terminal, but a raw `superset terminals send` from another agent could still pass as you. `captain approve` needs a person at an interactive terminal who retypes the PR number, and the skill forbids the Captain from running it; an agent with a shell could still forge either path, so treat the gate as a guard against mistakes, not against a hostile agent.
- **No cross-host files**: a Captain on one host never reads files on another. Reports come from `superset agents read`; `captain read <peer>` runs on the peer's host.
- **Paradev cloud workspaces** are not used; only your own hosts.
- A turn shorter than one poll is caught by its new report, but a worker that ends such a turn without a report is only nudged on the next turn end.
- Every host that runs a Captain or crew needs Claude signed in there (a Captain on a host where Claude says "Not logged in" cannot think until you run `/login` in its terminal), the Captain's GitHub account signed in to `gh` there, and the project set up in Paradev on that host.
- Repos where workers ran before the per-worktree identity fix may still have the Captain's `user.name`, `user.email` and credential helper in `.git/config`. Remove them with `git config --unset-all …` if your own commits should use another identity.
- Codex workers: the reviewer preset bypasses approvals; the Claude preset runs with `--dangerously-skip-permissions`. Give workers repositories you are fine with them changing.
