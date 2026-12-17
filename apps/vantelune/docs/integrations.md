# Integrations — PREPARE ONLY

Vantelune is local-only. No live connection changes have been made, no
deployment has happened, no credentials exist anywhere in this project.
This document records what exists today, what approval is needed, and the
exact next step for each of the three initial integrations. Nothing here
is a connection — each one needs Jayson's explicit approval before any
live step is taken.

## 1. GitHub

**What exists today (2026-12-08):**
- GitHub OAuth authorization succeeded for Vantelune.
- GitHub App installation and repository access are NOT yet verified.
- Vantelune Core is local-only and is not a git repo (`git status` exits 128);
  there is nothing to push, and no remote has been set.
- The Harness² evaluation repo was evaluated locally (read-only
  evaluation, safe demo only); it is not part of this repo.

**What approval is needed:**
- Jayson selects repositories via the GitHub App installation link
  (which repos Vantelune may access).
- Separate approval before any push, remote creation, or repo creation.
- No auto-init / auto-push / set-remote without that approval.

**Exact next step:** Jayson opens the installation link and selects the
repositories (Vantelune Core / Vantelune). After that, verify read access with
a read-only `git ls-remote` / repo listing, record the result, and stop
— no push until approved.

**Vantelune use (planned):** source of truth for code, versioned
releases of the OS, evidence-linked commits (commit hash on completed
tasks is currently null — it stays null until a repo exists).

**Prepare-only verification checklist (no live step — do these only after Jayson's approval, in order, and record each result):**
1. Confirm the GitHub App installation link and the repositories Jayson selected; record repo names and the installation id.
2. Verify read access with a read-only `git ls-remote <repo-url>` (or the repo listing in the GitHub UI); record exit code and output. No clone with write intent, no push.
3. Verify the authenticated identity matches the Vantelune OAuth authorisation (account/org only — no token is stored or printed).
4. Confirm Vantelune Core / Vantelune are still not git repos locally (`git status` exits 128) and no remote has been set — record the result.
5. If any step fails, stop, record the exact error, and escalate to Jayson — do not retry with broader permissions.
6. After verification, update this section: status PROPOSED → CONFIGURED only when steps 1–4 are recorded; CONNECTED / TESTED / VERIFIED only after a real integration test the Founder approved.

**Status: PROPOSED (prepare-only).** Nothing above is a live connection.

## 2. Cloudflare

**What exists today (2026-12-08):**
- `wrangler` and `@cloudflare/workers-types` are installed in
  Vantelune Core's `node_modules` (local toolchain only).
- Vantelune Core has a `wrangler.toml` and D1 migration `0001_init.sql`,
  both local-only; no remote D1 database exists.
- Nothing has been deployed. No Cloudflare account credentials are
  stored in this project.

**What approval is needed:**
- Explicit approval per action: creating a remote D1 database, deploying
  a Worker, binding any secret, or spending anything.
- D1 persistence is specifically NOT approved (Master Directive v1.2);
  the file-based store in `data/state.json` is the durable store until
  the Founder approves D1.

**Exact next step:** When Jayson approves, create the remote D1 database
with `wrangler d1 create` (one command, recorded), apply migration
`0001_init.sql` against it, and verify with a read-only query — then
stop and report. Deployment of the OS itself is a separate approval.

**Vantelune use (planned):** hosted Worker + remote D1 as the durable
store replacing `data/state.json`; same engine, same audit chain.

## 3. Google Workspace

**What exists today (2026-12-08):**
- Google Docs, Google Sheets, and Google Drive connectors are connected
  and ready to use (Vantelune connectors).
- Gmail connector is connected and ready to use.
- Google Calendar connector is connected and ready to use.
- No Vantelune data has been written to any Google service yet.

**What approval is needed:**
- Approval before the OS writes anything to a Doc/Sheet/Drive file, or
  sends any email from a Google account. Reading is covered by the
  existing connections; writing/sending is a separate step each time.
- Email alert delivery (alert policy, approved in principle) still
  needs a verified transport: no alert email has been sent or verified.

**Exact next step:** When Jayson approves the first write, create one
Google Sheet as the OS reporting mirror (milestones, test runs, task
counts — read from the live API, never typed by hand), record its URL
in the audit log, and verify the numbers match the API exactly.

**Vantelune use (planned):** reporting mirror (Sheets), Founder
evidence reports (Docs), alert delivery transport (Gmail) once verified.

## What is deliberately NOT here

- Slack / Teams: no connector, no approval — not built.
- Stripe: needs separate approval; no charging, no keys, no test mode
  wiring in this project.
- Telegram: no bot, no token, no webhook in this project.
- Any production credential: none exist, none are stored, none are
  referenced in code, logs, or docs.
