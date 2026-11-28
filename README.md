# Release Ready — Codegeist 2026

**Category:** Apps for Software Teams (first place: $15,000)
**Bonus target (stretch):** Best apps with Teamwork Graph integration ($1,500)

## What it is

A Jira Forge app that answers one question before every release: **can we ship this version?**

1. **Release Readiness Score (project page)** — pick a Jira version, get a 0–100
   score computed from live Jira data: % done, open blockers, unassigned work,
   overdue issues. Every lost point names the exact issues behind it.
2. **Fix-these-first list** — the blockers, unassigned and overdue issues
   dragging the score down, so the team can fix the score instead of debating it.
3. **Issue context panel** — on any Jira issue: what is blocking it, who owns it,
   is it overdue, which release it belongs to, and how many pull requests link to it.

No Forge LLM calls (keeps it free), no external APIs — only the Jira REST API
via `@forge/api` (`requestJira`).

## Status

**v1 implemented and tested locally (28 Nov 2026)** — all three core features
are real code against the live Jira API (no hardcoded demo): readiness score,
fix-these-first list, issue context panel. **Not yet deployed or installed
anywhere** — that needs Umer's Atlassian account + free developer site + `forge
login` (see `../BUILD-PLAN.md`, Milestone 0/1).

## Local checks (no Atlassian login needed)

```bash
npm install
npm test                          # 15 unit tests, all passing (node --test)
node --check src/index.js src/scoring.js src/resolvers/index.js
npx --yes esbuild src/frontend/index.jsx --bundle --format=esm --jsx=automatic \
  --external:react --external:@forge/react --external:@forge/bridge \
  --outfile=/tmp/release-ready-frontend-ext.js
```

`forge lint` / `forge build` / `forge deploy` / `forge install` need `forge login`
first (Umer's step). Forge commands on this VM need `XDG_CONFIG_HOME=/tmp/forge-cfg`.

## Files

- `manifest.yml` — modules: `jira:issuePanel` + `jira:projectPage`, scope `read:jira-work`
- `src/index.js` — resolver wiring
- `src/scoring.js` — pure scoring logic (unit-testable, no Forge imports)
- `src/resolvers/index.js` — `getReadiness`, `getIssueContext`, `getVersions`
- `src/frontend/index.jsx` — UI Kit UI for both modules
- `tests/scoring.test.js` — 15 unit tests for the scoring logic (`npm test`)
