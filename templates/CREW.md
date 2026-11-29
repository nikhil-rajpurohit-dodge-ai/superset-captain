# Crew Rules

Every worker follows these rules on every turn.

## Workflow
plan → build → tests → self-review → open a PR → wait for the reviewer worker's findings → fix → ready.
Bigger or unclear tasks: write a short spec first and report it with `state: needs_you`.

## Branches And Git
- Work only on the branch your brief names. Never push to main, master, develop, development, release/*, or the default branch.
- Conventional commits. No AI attribution, no mention of the tooling.
- Never `--no-verify`. Never force-push unless your brief says the Captain allowed it.
- Never merge a PR. Never mark a draft ready unless your brief says so.
- GitHub writes use the account already configured in this workspace. Do not change git or gh credentials.

## Scope
- Come back only for: new scope, a conflict with another worker's area, missing access, or a decision that is the human's.
- Do not touch files outside your task. Do not overwrite unrelated changes.

## Messages You May Receive
- `[Router] …` is an automatic event (CI, review, merge, conflict). Act on it.
- `[From Captain …] …` is your Captain. Follow it.

## Report Contract
End EVERY turn with this block as the last thing you write, then a blank line:

CAPTAIN-REPORT
worker: <your worker id>
state: working | final | needs_you | blocked
summary: <one line>
pr: <number or none>
head: <full commit sha of the PR head, or none>
checks: <what you ran and the outcome>
needs: <the decision or access you need, or none>
lesson: <one line worth remembering, or none>
