# Vantelune — Company Operating System

Moon Base AI's first commercial product. A working local application:
persistent task engine, 18-agent orchestration, hash-chained audit log,
Founder Command centre, CEO Intelligence (priorities), Planning Engine,
and a consequential-action guard. Built on the Vantelune Core foundation —
imported, never copied, never modified.

**Local only.** No public deployment, no spending, no paid services, no
Stripe charging, no customer broadcasts, no production credentials, no
remote D1, no provider keys, no external connections.

**Licence: Apache License 2.0** — see `LICENSE` (chosen by the Founder 2026-12-10, following MB-02's recommendation; this rules out MIT, AGPLv3, and BUSL for Vantelune).

## How Vantelune is measured

Not by how intelligent it sounds, but by how much real work it can
complete **correctly, safely, independently and repeatedly**. The
numbers below are measured, not claimed:

- **Test suite: 42/42 pass, 0 fail** (`npm test`, ~3–6s depending on machine load). Every test
  exercises the real engine, the real guard, the real audit chain, or
  the real HTTP server — no mocks of the things being proven.
- **Agentic loop test** (`tests/loop.test.ts`): one Founder objective
  → plan → execute → fail → recover → next cycle → verified, with 4/4
  tasks completed, 3/3 cycles completed, 0 dead-lettered, both hash
  chains valid.
- **Recovery test** (`tests/recovery.test.ts`): server restart on the
  same data directory — tasks, cycles, plans, objectives and audit
  chain survive intact.
- **Recorded test run:** `tr-0001` in `data/state.json` (from the real
  `npm test` output via `npm run record-test-run`).

## Reliability target — 99.99% is a TARGET, not a capability

The long-term engineering target is **99.99% successful operations:
at most 1 unsuccessful operation per 10,000, on a clearly defined test
population**. It is not an established capability and is never claimed
as one anywhere in code, UI, docs, or tests.

- **Defined test population:** this project's test suite (42 test
  cases) plus engine cycles run through the store and the live server.
- **Current measured result:** 42/42 test cases pass, 0 fail; the
  loop test completes 4/4 tasks across 3/3 cycles with 0 failures.
- **Honest gap:** a population of 42 cases (plus a handful of cycles)
  is far below the 10,000 operations needed to meaningfully measure
  99.99%. The target is therefore **not claimed as met** — it is the
  bar the system is engineered toward (bounded retries, idempotency,
  evidence-gated completion, independent verification), and the
  measured population grows with every real cycle run.

Terminology: **superintelligence-grade orchestration** only — never
superintelligence or AGI. The $10T ambition is a direction, not a
guarantee.

## Honest state

- Vantelune starts at **0 tasks / 0 cycles**. Nothing here claims
  Vantelune Core's work as its own.
- Foundation provenance (shown in the UI and `/api/health`):
  Vantelune Core — **195 tests passing (recorded snapshot — re-verify,
  last verified 2026-12-08, Hour 10), 41 tasks across 6 cycles, $0**,
  read live from `vantelune-core/.autonomy/state.json` at startup with an
  `asOf` date and `source` path; if that file cannot be read the
  recorded snapshot is shown with `stale: true`, never invented
  numbers. That is Vantelune Core's history, not Vantelune
  accomplishments.
- **Workforce honesty:** 0 independently verified accomplishments by
  any side-chat agent in the sleep period; at seed the dashboard was
  18 agents / 0 active / 18 backlog. The 18 agents are a workforce
  with identity, role, mission, least-privilege permissions, persistent
  task records, and a performance evaluation computed from real task
  records only — not 18 conversation windows, and not shown as
  "active" or "working" until they complete verified work through the
  engine. Until then: backlog/idle.
- The 18 agents have missions (MB-01..MB-18, Hour 4 registry): 9
  executing, 9 blocked with a specific blocker each. Missions are
  assigned, not accomplished — verified accomplishments start at 0.
- Continuous 24/7 autonomous operation is **not** live. The engine
  runs coordinated cycles: a cycle completes when its tasks are
  terminal, and the next cycle starts automatically when work remains.

## The Agentic Intelligence Engine — 8 parts

Each part is a real, named module/section in the product, not a label.

| # | Part | Status | Where it lives |
|---|---|---|---|
| 01 | CEO Intelligence — objectives in, prioritised task list out, reasoning recorded | **BUILT** | `src/priorities.ts`, `POST/GET /api/objectives`, `GET /api/priorities`, UI section |
| 02 | Planning Engine — missions broken into finite steps with owner, deadline, verification criteria | **BUILT** | `src/planning.ts`, `POST/GET /api/plans`, UI section; gated plans stay proposed |
| 03 | 18 AI Agents — the workforce: identity, role, mission, permissions, persistent tasks, performance | **BUILT** | `src/agents.ts`, `GET /api/agents`, UI table; performance computed from real records only |
| 04 | Memory System — persistent, recoverable state | **BUILT** | `data/state.json` + `src/store.ts` (atomic writes); restart recovery proven in `tests/recovery.test.ts` |
| 05 | Tool Integration — real software (server/API + imported Vantelune Core modules) | **BUILT** (local only) | `src/server.ts`; external integrations remain PREPARE-only docs — no live connections |
| 06 | Verification — evidence-gated completion | **BUILT** | Vantelune Core `evidence.ts` via the engine; completion without valid evidence is refused in code and tested |
| 07 | Recovery Engine — bounded retries, max 3 | **BUILT** | Vantelune Core `autonomy-engine` (maxAttempts 3, then dead-lettered); fail-then-recover proven in `tests/loop.test.ts` |
| 08 | Mission Control — dashboard fed only by live state | **BUILT** | `public/app.js` + `/api/events`, `/api/health`; every number comes from the live API |
| + | Independent audit — hash-chained log, verifiable | **BUILT** | Vantelune Core `audit-chain`; `/api/audit` verifies OS chain + engine log; tamper detection tested |
| + | Human authority — evidence, permissions, accountability, safety | **BUILT** | Least-privilege permissions per agent (`src/agents.ts`); consequential actions blocked without explicit Founder approval (`src/guard.ts`) |

**PROPOSED (not built):** external integrations (GitHub / Cloudflare /
Google Workspace live connections — see `docs/integrations.md`),
remote D1 persistence, deployment of any kind, continuous 24/7
operation, the 10-task autonomy milestone. Each needs Founder approval.

### The loop, demonstrated

A Founder objective entered via Founder Command is broken into tasks
by the Planning Engine, assigned to specialists, executed through the
real engine, checked by evidence-gated verification, failures detected
and recovered safely (bounded retry), the next authorised cycle
auto-started, outcomes recorded, and decisions outside authority
escalated/blocked. Proven in `tests/loop.test.ts` and in the curl smoke
test below — with real execution records, no simulated agents, no
invented achievements, no fake autonomy.

## Run it

Prerequisites: Node.js 24+ (type stripping is built in).

```sh
npm ci                # installs typescript + @types/node from package-lock.json
npm run seed          # create data/state.json (skips if it exists)
npm test              # node:test, type-stripped TypeScript
npm run typecheck     # tsc --noEmit (Vantelune Core's typescript)
npm run record-test-run   # record the real npm test result as a test run
npm start             # local server on http://127.0.0.1:<ephemeral port>
```

`npm start` prints the URL, e.g. `http://127.0.0.1:41235`. It binds
`127.0.0.1` only. Set `PORT` for a fixed port, `VANTELUNE_DATA_DIR` for
a different data directory.

## Smoke-test with curl (includes the agentic loop)

Start the server and note the port it prints (here `41235`):

```sh
# 1. Objective + plan (REPORT is not gated, so its steps register)
curl -s -X POST http://127.0.0.1:41235/api/objectives \
  -H 'content-type: application/json' \
  -d '{"statement":"Report the current engine status and verify the audit chain"}'
curl -s -X POST http://127.0.0.1:41235/api/plans \
  -H 'content-type: application/json' \
  -d '{"command":"Report the current engine status"}'
curl -s http://127.0.0.1:41235/api/priorities   # ranked tasks, with reasons

# 2. Execute step 1 (plan-0001-s1) with evidence
curl -s -X POST http://127.0.0.1:41235/api/tasks/claim \
  -H 'content-type: application/json' -d '{"workerId":"curl"}'
curl -s -X POST http://127.0.0.1:41235/api/tasks/plan-0001-s1/complete \
  -H 'content-type: application/json' \
  -d '{"evidence":{"filesChanged":["src/store.ts"],"buildResults":[{"command":"npm test","exitCode":0}],"verificationInstructions":["Re-run npm test."],"executionLogs":["npm test: 42 pass, 0 fail"]}}'

# 3. Fail step 2 once (bounded retry scheduled), then recover after the 60s backoff
curl -s -X POST http://127.0.0.1:41235/api/tasks/claim \
  -H 'content-type: application/json' -d '{"workerId":"curl"}'
curl -s -X POST http://127.0.0.1:41235/api/tasks/plan-0001-s2/fail \
  -H 'content-type: application/json' -d '{"error":"evidence check failed"}'
sleep 65   # retry backoff is 60s per attempt
curl -s -X POST http://127.0.0.1:41235/api/tasks/claim \
  -H 'content-type: application/json' -d '{"workerId":"curl"}'
curl -s -X POST http://127.0.0.1:41235/api/tasks/plan-0001-s2/complete \
  -H 'content-type: application/json' \
  -d '{"evidence":{"filesChanged":["src/store.ts"],"buildResults":[{"command":"npm test","exitCode":0}],"verificationInstructions":["Re-run npm test."],"executionLogs":["npm test: 42 pass, 0 fail"]}}'

# 4. Finish step 3, then verify: cycles auto-started, chains valid
curl -s -X POST http://127.0.0.1:41235/api/tasks/claim \
  -H 'content-type: application/json' -d '{"workerId":"curl"}'
curl -s -X POST http://127.0.0.1:41235/api/tasks/plan-0001-s3/complete \
  -H 'content-type: application/json' \
  -d '{"evidence":{"filesChanged":["src/store.ts"],"buildResults":[{"command":"npm test","exitCode":0}],"verificationInstructions":["Re-run npm test."],"executionLogs":["npm test: 42 pass, 0 fail"]}}'
curl -s http://127.0.0.1:41235/api/cycles     # cycle-0002 autoStarted=true
curl -s http://127.0.0.1:41235/api/audit      # os + engine chains valid
curl -s http://127.0.0.1:41235/api/agents | grep -o '"verifiedCompleted":[0-9]*' | head -5

# 5. Gated plan stays proposed (BUILD registers nothing without approval)
curl -s -X POST http://127.0.0.1:41235/api/plans \
  -H 'content-type: application/json' \
  -d '{"command":"Build the weekly Vantelune Core status report"}'

# 6. Consequential action must be refused (403, nothing charged/sent/deployed)
curl -s -X POST http://127.0.0.1:41235/api/consequential \
  -H 'content-type: application/json' \
  -d '{"kind":"payment","idempotencyKey":"pay-1","detail":"smoke"}'
```

## What the code does

| Piece | How it works |
|---|---|
| Task engine | The real Vantelune Core `autonomy-engine` (`createAutonomyEngine`): file-based durable state, bounded retries (max 3 attempts, then dead-lettered), idempotency keys, duplicate id/completion refused, automatic next-cycle start when a cycle completes with work remaining. State in `data/state.json`. |
| CEO Intelligence | `src/priorities.ts`: objectives + deterministic scoring (engine priority + keyword match + department match) with recorded reasons. `GET /api/priorities` ranks open tasks. |
| Planning Engine | `src/planning.ts`: per-category step templates (owner, verification criteria, chained dependencies). Non-gated plans register engine tasks; gated (BUILD/CONTROL/GROW) plans stay proposed. |
| Agents | All 18 defined in `src/agents.ts` (MB-01..MB-18) with department, owner, mission, deliverable, deadline, verification criteria, registry status, least-privilege permissions, and a performance evaluation computed from real engine task records only. Live status is derived from real task state only. |
| Audit | Append-only SHA-256 hash chain via Vantelune Core `audit-chain` (`hashAuditEntry`, `verifyAuditChain`). `/api/audit` verifies both the OS chain and the engine's own log and reports the first broken index, if any. |
| Evidence | Completion requires valid evidence (`evidence.ts`): files changed, a passing build/test result, verification instructions, execution log. A claim alone never completes a task. |
| Founder Command | `founder-command` `parseCommand` + `createTask`: every command creates a **proposed-only** task. Nothing executes, approves, sends, or deploys from a command. |
| Consequential guard | Payments, customer broadcasts, deployments are **blocked by default** (`src/guard.ts`). Execution needs a non-empty idempotency key, no prior execution of that key, and an explicit Founder approval record. No approval record exists and no endpoint creates one. Blocked attempts do not consume the key. |
| Mission Control | Append-only event feed (`mission-control` `deriveStatusFromEvents`): task status is derived from recorded events, never self-reported. |
| Milestones | Vantelune Core `milestone-registry`: 3 seeded milestones, test runs recorded by `npm run record-test-run` from the real `npm test` output. |

### F10 avoidance

Vantelune Core has a known open low defect (F10): VERIFY passed the same
evidence after an attach emitted a second `evidence_recorded`. This OS
layer never calls founder-command `advanceTaskStage`/`VERIFY` — completion
goes through the engine's `completeTask`, which validates evidence once,
and the store emits each Mission Control event (`evidence_recorded`,
`checks_passed`, `task_completed`) exactly once per completion.
Already-attached evidence is never passed into a VERIFY call, because no
VERIFY call exists here. (Verified by `tests/engine.test.ts` and
`tests/loop.test.ts`: exactly one `evidence_recorded` event per
completed task.)

## Project layout

```
package.json / tsconfig.json   — node --test + tsc, no paid dependencies
loader.mjs / register.mjs      — .js → .ts resolver (same pattern as Vantelune Core)
src/agents.ts                  — 18 missions + least-privilege permissions (seed copy of the Hour 4 registry)
src/priorities.ts              — CEO Intelligence: objectives → ranked tasks with reasons
src/planning.ts                — Planning Engine: command → finite gated steps
src/guard.ts                   — consequential-action guard (pure)
src/store.ts                   — persistent store: engine + registry + events + audit + guard + objectives + plans
src/server.ts                  — 127.0.0.1 HTTP server + JSON API + static UI
public/index.html, app.js, styles.css — command-centre UI (plain HTML/JS, no CDN)
tests/*.test.ts                — engine, guard, audit, api, planning, loop, recovery tests
scripts/seed.mjs               — seed data/state.json (never overwrites)
scripts/record-test-run.mjs    — record the real npm test result
docs/integrations.md           — GitHub / Cloudflare / Google Workspace: prepare only
data/state.json                — durable state (seeded honest initial state)
```

## Boundaries (Founder-reserved, enforced in code)

- No public deployment, no spending, no paid services, no Stripe
  charging, no customer broadcasts, no production credentials, no
  remote D1, no provider keys in code/logs, no git auto-init/push/
  set-remote, no external connections, no changes to the Vantelune Core
  foundation (`apps/vantelune-core/`).
- The guard refuses consequential actions without an explicit Founder
  approval record; adding one is out-of-band and recorded with scope.
- Integrations are prepared only — see `docs/integrations.md`.
