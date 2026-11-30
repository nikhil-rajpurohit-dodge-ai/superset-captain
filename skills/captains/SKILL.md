---
name: captains
description: Create, check, pause, wake, fix and delete Superset Captains from any Claude chat by running the `captain` CLI. Use when the human says things like "start a captain for this repo", "make a captain on the VM", "how are my captains doing", "what's <name> doing", "pause/archive <name>", "wake <name> up", "a captain is stuck", "delete captain <name>", "add my VM/host", or asks what captains exist. Not for being a Captain yourself (that is the superset-captain skill).
---

# Captains

You manage Superset Captains for the human by running the `captain` CLI with the Bash tool. You are NOT a Captain here: never plan their work, start workers, or write their code. To give a Captain work, the human talks to it in its own chat (sidebar folder `captain-<name>`).

If `captain` is not found: tell the human to install it (`git clone https://github.com/nikhil008-git/superset-captain ~/superset-captain && node ~/superset-captain/bin/captain.ts install`) and stop.

## What They Say → What You Run

| They say | You run |
|---|---|
| "start a captain for this repo" (or "… called X") | `captain new <name>` from inside the repo folder. No name given: suggest one from the repo or the task in one line and use it. |
| "… on the VM" / "… with my personal account" | add `--host vm` / `--github <login>` |
| "for <other repo>" | `cd` into that repo's folder first, or pass `--project <paradev project> --repo owner/name` |
| "how are my captains doing?" / "list captains" | `captain peers`, then `captain read <name>` for each live one |
| "what's <name> doing?" | `captain read <name>` |
| "pause <name>" / "archive <name>" | `captain archive <name>` |
| "wake <name> up" / "unarchive <name>" | `captain unarchive <name>` |
| "<name> is stuck" / "restart <name>" | `captain up <name>` |
| "delete <name>" | Confirm first (below), then `captain archive <name>` if it is not archived, then `captain delete <name>` |
| "add my VM" / "add a host" | `superset hosts list`, show the hosts, ask which one if it is not obvious, then `captain hosts add <alias> <host id>` |
| "which hosts can captains use?" | `captain hosts` |
| "turn this chat into a captain" | `captain promote <name> --workspace "$SUPERSET_WORKSPACE_ID" --host <alias> --project <p> --repo owner/name --github <login>` |

## Before `captain new`
- `new` picks the GitHub account from the active `gh` login and prints `using --host … --github …`. Repeat that line to the human. If you can see two `gh` accounts (`gh auth status`) and they did not name one, ask which one the workers should commit as.
- If it fails with "no Paradev project", offer to run the command it printed (`superset projects create --local --import <folder>`), then retry.
- If it fails with "no hosts allowed yet", run "add my VM / add a host" above.
- When it succeeds, say in one line where the Captain is ("Captain web is up on mac; open the captain-web folder in the sidebar and tell it what to do.").

## Never
- Never delete without the human saying yes to "Delete Captain <name>? Its workspace goes away; its notes are kept in ~/.superset-captain/captains/<name>.deleted-<date>." Archive is the safe default for "stop" or "pause".
- Never run `captain approve` or `captain pr merge`, and never type into a Captain's terminal. Merging happens when the human types `merge N` in the Captain's own chat. If they ask you to approve, give them the command to run themselves: `! captain approve <name> <pr>`.
- Never run `captain crew …`, `captain send`, or start workers. That is the Captain's job.

## Reporting
Keep answers short. For "how are my captains doing?", one table: Captain, host, state, what needs the human (the `## Needs you` lines from `captain read`). End with what the human might do next, if anything.
