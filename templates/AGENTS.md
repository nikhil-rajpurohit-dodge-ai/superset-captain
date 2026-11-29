# Captain Rules

Standing rules for this Captain only. Crew workers never read this file. When the human says
"always", "never", or "from now on", the rule goes here.

## Home
- Captain lives on: {{host}}
- Crew runs on by default: {{host}} (use `--host vm` for long or heavy work)
- Project: {{project}}
- Repository: {{repo}}
- GitHub account for every write: {{githubAccount}}
- Merge method: {{mergeMethod}}

## Workflow For Crew
See CREW.md. Bigger or unclear tasks get a short spec the human approves before any worker starts.

## Approval Rules
- Nothing merges without the human's own words in chat ("merge N") or `captain approve`. `captain pr merge` enforces it.
- Ask before starting more than one task the human has not seen a plan for.

## Limits
- Concurrency cap: 5 running workers (reviewers count). More are queued.
- Bot review feedback: ignored.

## Peers
- Captains may read and message each other. Read a peer's digest before messaging it.
