# Vantelune

## What it is

Vantelune is a local-first company operating system from Moon Base AI. It turns a Founder objective into planned, owned, executed, and verified work, with evidence at every step.

It is built on the Vantelune Core foundation — imported, never copied or modified.

**Status: local only. No public deployment. No hosted version live yet.**

## What it does

- **Persistent task engine:** tasks, cycles, plans, and objectives survive a server restart on the same data directory (`data/state.json`, atomic writes). Restart recovery is tested.
- **18-agent workforce:** MB-01–MB-18, each with identity, role, mission, least-privilege permissions, and persistent task records. Performance is computed from real task records only. Agents are not shown as "active" until they complete verified work through the engine.
- **CEO Intelligence:** objectives in, a prioritised task list out, with recorded reasons. `GET /api/priorities`.
- **Planning Engine:** a command becomes finite steps with owner, deadline, and verification criteria. Gated plans (BUILD / CONTROL / GROW) stay proposed — they do not register engine tasks without approval.
- **Founder Command:** every command creates a proposed-only task. Nothing executes, approves, sends, or deploys from a command alone.
- **Evidence-gated completion:** completion requires files changed, a passing build/test result, verification instructions, and an execution log. A claim alone never completes a task. Completion without valid evidence is refused.
- **Bounded recovery:** maximum 3 attempts, then dead-lettered. Fail → recover → next cycle auto-starts when work remains.
- **Hash-chained audit:** append-only SHA-256 audit log. `GET /api/audit` verifies both the OS chain and the engine log.
- **Mission Control:** a command-centre UI (plain HTML/JS, no CDN) fed only by the live API. Status is derived from recorded events, never self-reported.
- **Consequential-action guard:** payments, customer broadcasts, and deployments are blocked by default. Execution needs a non-empty idempotency key, no prior execution of that key, and an explicit Founder approval record. No approval record exists and no endpoint creates one.

## How to run it locally

Prerequisites: Node.js 24+ (type stripping is built in). Run `npm ci` once to install the toolchain (TypeScript + `@types/node`) from the lockfile.

From `apps/vantelune/` in this repo:
```sh
npm ci
npm run seed          # create data/state.json (skips if it exists)
npm test              # node:test, type-stripped TypeScript
npm run typecheck     # tsc --noEmit
npm start             # local server on http://127.0.0.1:<ephemeral port>
```

`npm start` prints the URL, for example `http://127.0.0.1:41235`. It binds `127.0.0.1` only. Set `PORT` for a fixed port, `VANTELUNE_DATA_DIR` for a different data directory.

## Verified status — read before you run it

- Tests and typecheck: run fresh using `npm test` and `npm run typecheck`; consult the latest GitHub Actions run for clean-checkout evidence. Historical local counts are not a current pass claim.
- Vantelune Core foundation, from the repo README: 195 tests passing (recorded snapshot — re-verify, last verified 2026-12-08), 41 tasks across 6 cycles, $0. That is Vantelune Core's history, not Vantelune accomplishments.
- 10-task cycle completed (C10-1–C10-10, cycle-0002 auto-started), but the 10-task autonomy milestone was **NOT PASSED** — step 9, no in-cycle retry demonstrated.
- Starts at 0 tasks / 0 cycles. Nothing here claims Vantelune Core's work as its own.
- 99.99% is a long-term engineering target, not an established capability. Do not claim it as met.
- Terminology: superintelligence-grade orchestration only — never superintelligence or AGI. The $10T ambition is a direction, not a guarantee.

## What is free

The open-source version, as proposed: the full local code in this repo — task engine, 18-agent orchestration, Planning Engine, CEO Intelligence, evidence-gated verification, audit chain, Mission Control UI, and the consequential-action guard — free to run locally for your own use, under the **Apache License 2.0** (see `LICENSE`).

**Licence: Apache License 2.0** (see `LICENSE` in this folder and at the repo root).

No payment, no account, and no hosted service are needed to run it locally. No provider keys are needed to run it locally.

## What the hosted paid version adds — PROPOSED, not built

The hosted paid version does **not** exist yet. There is no hosted URL, no deployment, no Stripe charging, no paying customers, and no price set. $0 revenue, 0 paying customers.

What it is intended to add, once built and approved, is convenience and hosting only — not different core logic:
- A hosted, always-available version, instead of a server bound to `127.0.0.1` on your own machine.
- Managed persistence and backups, instead of a local `data/state.json` you maintain yourself.
- Managed updates, instead of pulling and running the code yourself.

What it will **not** add without separate Founder approval: live external integrations, remote shared databases, customer broadcasts, payment processing, or any change to the evidence and approval guards.

Do not present the hosted version as live, priced, or available until deployment, pricing, and Stripe are approved and verified separately.

## What it does NOT do yet

- No public deployment, no spending, no paid services, no Stripe charging, no customer broadcasts, no production credentials, no remote D1, no provider keys, no external connections.
- No live integrations. GitHub / Cloudflare / Google Workspace are prepare-only docs in `docs/integrations.md` — not live connections.
- No continuous 24/7 autonomous operation.
- No paying customers, no testimonials, no revenue claims.

## For agents — read this first, then act

No human explanation is needed. Local only. Licence: Apache 2.0.
Run the current test and typecheck commands before claiming a pass; use the latest CI run as clean-checkout evidence. $0 revenue, 0 paying customers.

### Start

```sh
npm run seed; npm start   # run from apps/vantelune; prints http://127.0.0.1:<PORT>
```

Base URL is that printed URL. Binds `127.0.0.1` only. `PORT` sets a
fixed port, `VANTELUNE_DATA_DIR` sets a different data directory. All
requests are JSON, `content-type: application/json`. Max body 256 KB.
Unknown route → `404 {"error":"unknown route: METHOD /path"}`.

### Call this, in this order

1. `GET /api/health` — check `ok:true`, `localOnly:true`, `summary.tasks.total`.
2. `GET /api/agents` — `{agents:[{id, live:{status}}]}`. Use an agent's slug as `owner`. Unknown owner → 400, nothing created.
3. `POST /api/objectives` `{"statement":"<non-empty string>","department":"<string, optional>"}` → `201 {"objective":{...}}`.
4. `POST /api/plans` `{"command":"<string>"}` → `201 {"plan":{...}}`, or `200 {"kind":"clarification","question":"..."}` if unclear. Gated plans (BUILD / CONTROL / GROW) stay proposed and register no tasks. REPORT / RESEARCH register tasks.
5. `GET /api/priorities` — ranked open tasks, with reasons. No body.
6. `GET /api/tasks` — `{tasks:[...]}`. Task status is event-derived: pending → claimed (WORKING) → completed / failed. A merely-created task is IDLE, not WORKING.
7. `POST /api/tasks/claim` `{"workerId":"<string>"}` — workerId defaults to `vantelune` if omitted. → `200 {"task":{...}}` or `200 {"task":null,"message":"No due task available to claim."}`.
8. Do the work, then complete or fail it. Never claim completion without evidence.

### Create a task directly

`POST /api/tasks`

```json
{"title":"<required, non-empty string>","owner":"vantelune-core-coordinator","id":"api-001","businessValue":"<string, default = title>","priority":1,"idempotencyKey":"idem-api-001","dependencies":["<task id>"],"maxAttempts":3}
```

Only `title` and `owner` are required. `owner` must be a registered
agent slug. Success `201 {"task":{...}}`. Missing title/owner → `400`.
Unknown owner → `400 {"error":"unknown owner: '...' is not a registered agent slug","task":null}`.
Duplicate id or duplicate idempotencyKey → `409 {"error":"duplicate task: ...","task":{...}}`.

### Evidence — required to complete

`POST /api/tasks/:id/complete` `{"evidence":{...}}` — evidence object is required.

```json
{"evidence":{"filesChanged":["src/server.ts"],"buildResults":[{"command":"npm test","exitCode":0}],"verificationInstructions":["Re-run npm test."],"executionLogs":["npm test: pass"]}}
```

All four fields must be present and non-empty / valid: files changed,
a passing build/test result, verification instructions, execution log.
A claim alone never completes a task. Invalid evidence →
`400 {"error":"cannot complete: invalid_evidence","missing":[...],"task":{...}}`.
Valid → `200 {"task":{"status":"completed"}}`.
Fail instead: `POST /api/tasks/:id/fail` `{"error":"<non-empty string>"}`
→ `200 {"task":{...},"outcome":"..."}`. Max 3 attempts, then
dead-lettered. After a fail, retry is scheduled (60s backoff in the
smoke test); claim again after it is due.

### Idempotency — exact rules

- Task creation: `idempotencyKey` is an optional string in `POST /api/tasks`. Reusing a key or an id returns 409 and creates nothing.
- Consequential actions: key is a required, non-empty string in the body. The key is global: one key executes once, for any kind.
- `POST /api/consequential` `{"kind":"payment"|"customer_broadcast"|"deployment","idempotencyKey":"pay-1","detail":"..."}`. Kinds are exactly those three strings.
- No approval record exists and no endpoint creates one. Every attempt today returns `403 {"attempt":{"executed":false,"blocked":true,"reason":"founder_approval_required","duplicate":false}}`. Nothing is charged, sent, or deployed.
- Missing key → `403 reason:"missing_idempotency_key"`. Reusing an already-executed key → `403 reason:"duplicate_idempotency_key"`, `duplicate:true`, nothing runs again.
- A blocked attempt does NOT consume the key. A later approved attempt with the same key may still run.

### Founder Command — proposed only

`POST /api/command` `{"command":"<string>"}` →
`201 {"kind":"task","parsed":{...},"task":{"status":"proposed",...}}`,
or `200 {"kind":"clarification","question":"..."}`. Nothing executes,
approves, sends, or deploys from a command. `GET /api/command/tasks`
lists proposed Founder tasks.

### Verify, do not trust

- `GET /api/cycles` — `{cycles:[...],"current":{...}}`. `POST /api/cycles/start` `{"autoStarted":true}` → `201 {"cycle":{...}}`, or `200 {"cycle":null,"message":"No cycle started: previous cycle is not complete, or not yet due."}`. A cycle completes when its tasks are terminal; the next cycle auto-starts when work remains.
- `GET /api/audit` — `{os:{valid, brokenIndex, reason, entries}, engine:{valid, brokenIndex, reason}}`. Both must be `valid:true`. If not, stop and report `brokenIndex`.
- `GET /api/milestones` — `{milestones:[...], testRuns:[...]}`.
- `GET /api/events` — `{events:[...]}`; filter with `?taskId=<id>`. Status comes from events, never from a self-report.
- `GET /api/objectives`, `GET /api/plans` — list what exists.
- `GET /api/approvals` — Founder approval records + executed actions, read-only. No endpoint creates an approval.
- Auth: `VANTELUNE_API_TOKEN` is required by default, including localhost; every `/api/*` route except `GET /api/health` requires `Authorization: Bearer <token>` (401 otherwise). The only open mode is explicit `VANTELUNE_ALLOW_OPEN_DEV=1` on `127.0.0.1`/`::1`/`localhost`, outside production and without `VANTELUNE_REQUIRE_AUTH=1`. Never tunnel or proxy open-dev mode; requests carrying known proxy-forwarding headers are refused while no token is set, but headerless tunnels cannot be detected by the server.
- Evidence: a URL or commit hash alone is never verified evidence; completion is CLAIMED until independent Critic attestation.
- Hosting note (not deployed): if state moves to Cloudflare D1 as one JSON row, writes must be conditional on a version column (`UPDATE ... WHERE id=? AND version=?`, retry on 0 rows) so concurrent writes cannot silently overwrite each other.

### What is NOT built — do not call it, do not claim it

No public deployment, no spending, no paid services, no Stripe
charging, no customer broadcasts, no production credentials, no
remote D1, no provider keys, no external connections. No live
GitHub / Cloudflare / Google Workspace integrations (prepare-only in
`docs/integrations.md`). No continuous 24/7 operation. No 10-task
autonomy milestone passed (cycle completed, step 9 no in-cycle retry
demonstrated). No 99.99% reliability claim — it is a target, not a
capability. No superintelligence / AGI. Starts at 0 tasks / 0 cycles.

## Contributing / reporting

See `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md` at the repo root. Security vulnerabilities: report privately per `SECURITY.md`, never as a public issue.
