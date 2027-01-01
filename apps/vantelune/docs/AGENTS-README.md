# Vantelune — AGENTS README

Read this file, then act. No human explanation is needed. Local only. Licence: Apache 2.0.

**Evidence rule:** test counts and verification status are time-bound. Run the commands below and use the latest CI run; do not repeat historical counts as current proof. This file describes the API contract, not evidence that a deployment or live integration exists.

## First verified mission — fast path

From a clean checkout, install dependencies once. For subsequent runs, start the app and verify the health/agent endpoints before creating work:

```sh
cd apps/vantelune
npm ci
npm run seed
npm start
# In another terminal, use the exact URL printed by npm start:
curl -fsS http://127.0.0.1:<PORT>/api/health
curl -fsS http://127.0.0.1:<PORT>/api/agents
```

Create one small task with a registered agent owner, execute it, and submit all four evidence fields (filesChanged, buildResults, verificationInstructions, executionLogs). Re-run the relevant test and typecheck commands before calling it verified. A task is not verified merely because an agent says it is done.

## Start
```sh
cd apps/vantelune   # from the repo root
npm run seed; npm start   # prints http://127.0.0.1:<PORT>
```
Base URL is that printed URL. Binds `127.0.0.1` only. `PORT` sets a fixed port, `VANTELUNE_DATA_DIR` sets a different data directory. All requests are JSON, `content-type: application/json`. Max body 256 KB. Unknown route → `404 {"error":"unknown route: METHOD /path"}`.

## Call this, in this order
1. `GET /api/health` — check `ok:true`, `localOnly:true`, `summary.tasks.total`.
2. `GET /api/agents` — `{agents:[{id, live:{status}}]}`. Use an agent's slug as `owner`. Unknown owner → 400, nothing created.
3. `POST /api/objectives` `{"statement":"<non-empty string>","department":"<string, optional>"}` → `201 {"objective":{...}}`.
4. `POST /api/plans` `{"command":"<string>"}` → `201 {"plan":{...}}`, or `200 {"kind":"clarification","question":"..."}` if unclear. Gated plans (BUILD / CONTROL / GROW) stay proposed and register no tasks. REPORT / RESEARCH register tasks.
5. `GET /api/priorities` — ranked open tasks, with reasons. No body.
6. `GET /api/tasks` — `{tasks:[...]}`. Task status is event-derived: pending → claimed (WORKING) → completed / failed. A merely-created task is IDLE, not WORKING.
7. `POST /api/tasks/claim` `{"workerId":"<string>"}` — workerId defaults to `vantelune` if omitted. → `200 {"task":{...}}` or `200 {"task":null,"message":"No due task available to claim."}`.
8. Do the work, then complete or fail it. Never claim completion without evidence.

## Create a task directly
`POST /api/tasks`
```json
{"title":"<required, non-empty string>","owner":"vantelune-core-coordinator","id":"api-001","businessValue":"<string, default = title>","priority":1,"idempotencyKey":"idem-api-001","dependencies":["<task id>"],"maxAttempts":3}
```
Only `title` and `owner` are required. `owner` must be a registered agent slug. Success `201 {"task":{...}}`. Missing title/owner → `400`. Unknown owner → `400 {"error":"unknown owner: '...' is not a registered agent slug","task":null}`. Duplicate id or duplicate idempotencyKey → `409 {"error":"duplicate task: ...","task":{...}}`.

## Evidence — required to complete
`POST /api/tasks/:id/complete` `{"evidence":{...}}` — evidence object is required.
```json
{"evidence":{"filesChanged":["src/server.ts"],"buildResults":[{"command":"npm test","exitCode":0}],"verificationInstructions":["Re-run npm test."],"executionLogs":["npm test: pass"]}}
```
All four fields must be present and non-empty / valid: files changed, a passing build/test result, verification instructions, execution log. A claim alone never completes a task. Invalid evidence → `400 {"error":"cannot complete: invalid_evidence","missing":[...],"task":{...}}`. Valid → `200 {"task":{"status":"completed"}}`.
Fail instead: `POST /api/tasks/:id/fail` `{"error":"<non-empty string>"}` → `200 {"task":{...},"outcome":"..."}`. Max 3 attempts, then dead-lettered. After a fail, retry is scheduled (60s backoff in the smoke test); claim again after it is due.

## Idempotency — exact rules
- Task creation: `idempotencyKey` is an optional string in `POST /api/tasks`. Reusing a key or an id returns 409 and creates nothing.
- Consequential actions: key is a required, non-empty string in the body. The key is global: one key executes once, for any kind.
- `POST /api/consequential` `{"kind":"payment"|"customer_broadcast"|"deployment","idempotencyKey":"pay-1","detail":"..."}`. Kinds are exactly those three strings.
- No approval record exists and no endpoint creates one. Every attempt today returns `403 {"attempt":{"executed":false,"blocked":true,"reason":"founder_approval_required","duplicate":false}}`. Nothing is charged, sent, or deployed.
- Missing key → `403 reason:"missing_idempotency_key"`. Reusing an already-executed key → `403 reason:"duplicate_idempotency_key"`, `duplicate:true`, nothing runs again.
- A blocked attempt does NOT consume the key. A later approved attempt with the same key may still run.

## Founder Command — proposed only
`POST /api/command` `{"command":"<string>"}` → `201 {"kind":"task","parsed":{...},"task":{"status":"proposed",...}}`, or `200 {"kind":"clarification","question":"..."}`. Nothing executes, approves, sends, or deploys from a command. `GET /api/command/tasks` lists proposed Founder tasks.

## Verify, do not trust
- `GET /api/cycles` — `{cycles:[...],"current":{...}}`. `POST /api/cycles/start` `{"autoStarted":true}` → `201 {"cycle":{...}}`, or `200 {"cycle":null,"message":"No cycle started: previous cycle is not complete, or not yet due."}`. A cycle completes when its tasks are terminal; the next cycle auto-starts when work remains.
- `GET /api/audit` — `{os:{valid, brokenIndex, reason, entries}, engine:{valid, brokenIndex, reason}}`. Both must be `valid:true`. If not, stop and report `brokenIndex`.
- `GET /api/milestones` — `{milestones:[...], testRuns:[...]}`.
- `GET /api/events` — `{events:[...]}`; filter with `?taskId=<id>`. Status comes from events, never from a self-report.
- `GET /api/objectives`, `GET /api/plans` — list what exists.

## What is NOT built — do not call it, do not claim it
No public deployment, no spending, no paid services, no Stripe charging, no customer broadcasts, no production credentials, no remote D1, no provider keys, no external connections. No live GitHub / Cloudflare / Google Workspace integrations (prepare-only in `docs/integrations.md`). No continuous 24/7 operation. No 10-task autonomy milestone passed (cycle completed, step 9 no in-cycle retry demonstrated). No 99.99% reliability claim — it is a target, not a capability. No superintelligence / AGI. Starts at 0 tasks / 0 cycles.

## Related business specification

The DND Basketball SG planning specification, parent journey, safeguarding boundaries, data model, approval matrix and bounded CTO flow are documented in [`dnd/DND-MASTER-SPECIFICATION.md`](dnd/DND-MASTER-SPECIFICATION.md). It is a planning document, not evidence of a live DND service.

---
Draft by Vantelune Core Drafter, MB-03. Sources: `src/server.ts` (exact routes, payloads, status codes), `src/guard.ts` (exact guard rules), `tests/api.test.ts` (exact evidence and error shapes), `README.md` (project status, Apache 2.0, NOT-built list). No endpoint, field, or rule invented beyond those sources.
