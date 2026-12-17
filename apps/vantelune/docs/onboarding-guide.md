# Vantelune — User Onboarding Guide

## What this is
Vantelune is Moon Base AI's first commercial product, built locally. It is a company operating system: a persistent task engine, 18-agent orchestration, a hash-chained audit log, a Founder Command centre, CEO Intelligence (priorities), a Planning Engine, and a consequential-action guard. It is built on the Vantelune Core foundation — imported, never copied or modified.

Local only. No public deployment.

## How to start it

Prerequisites, from the repo README:
- Node.js 24+ (type stripping is built in).
- Run `npm ci` once to install the toolchain (TypeScript + `@types/node`) from the lockfile.

From `apps/vantelune/` in this repo:
```sh
npm run seed          # create data/state.json (skips if it exists)
npm test              # node:test, type-stripped TypeScript
npm run typecheck     # tsc --noEmit
npm start             # local server on http://127.0.0.1:<ephemeral port>
```

`npm start` prints the URL, for example `http://127.0.0.1:41235`. It binds `127.0.0.1` only. Set `PORT` for a fixed port, `VANTELUNE_DATA_DIR` for a different data directory.

Open that URL in a browser for the command-centre UI (plain HTML/JS in `public/`, no CDN). The UI reads live numbers from the JSON API only.

## What it does

- Records a Founder objective, then ranks open work. `POST /api/objectives`, `GET /api/priorities` — CEO Intelligence returns ranked tasks with recorded reasons.
- Turns a command into a finite plan. `POST /api/plans` — Planning Engine creates steps with owner, deadline, and verification criteria. Gated plans (BUILD / CONTROL / GROW) stay proposed; they do not register engine tasks without approval.
- Runs tasks through a real engine. Claim, complete with evidence, or fail a task via `POST /api/tasks/claim`, `POST /api/tasks/:id/complete`, `POST /api/tasks/:id/fail`. Completion requires valid evidence: files changed, a passing build/test result, verification instructions, and an execution log. A claim alone never completes a task. Completion without valid evidence is refused (400 in the verified smoke test).
- Recovers from failure safely. Bounded retries, maximum 3 attempts, then dead-lettered. The loop test proves fail → recover → next cycle auto-started.
- Keeps a persistent, recoverable record. State is in `data/state.json` with atomic writes. Restart recovery is proven in `tests/recovery.test.ts` — tasks, cycles, plans, objectives, and the audit chain survive a restart on the same data directory.
- Shows 18 agents with identity, role, mission, least-privilege permissions, and persistent task records. `GET /api/agents`. Performance is computed from real task records only. Agents are not shown as "active" or "working" until they complete verified work through the engine. At seed, the dashboard was 18 agents / 0 active / 18 backlog.
- Guards consequential actions. Payments, customer broadcasts, and deployments are blocked by default (`src/guard.ts`). Execution needs a non-empty idempotency key, no prior execution of that key, and an explicit Founder approval record. No approval record exists and no endpoint creates one. A blocked attempt returns 403 and does not consume the key.
- Verifies with a hash chain. Append-only SHA-256 audit log. `GET /api/audit` verifies both the OS chain and the engine log and reports the first broken index, if any.
- Shows Mission Control status from events only. Task status is derived from recorded events, never self-reported.

## What it does NOT do yet

- No public deployment, no spending, no paid services, no Stripe charging, no customer broadcasts, no production credentials, no remote D1, no provider keys, no external connections.
- No live integrations. GitHub / Cloudflare / Google Workspace are prepare-only docs in `docs/integrations.md` — not live connections.
- No paying customers. $0 revenue, 0 paying customers. Do not claim customers or testimonials.
- No continuous 24/7 autonomous operation. The engine runs coordinated cycles; a cycle completes when its tasks are terminal, and the next cycle starts automatically when work remains.
- No 10-task autonomy milestone passed. A 10-task cycle was completed (C10-1–C10-10, cycle-0002 auto-started), but the milestone was NOT PASSED — step 9, no in-cycle retry demonstrated.
- No 99.99% reliability claim. 99.99% is a long-term engineering target, not an established capability. Do not claim it as met.
- No superintelligence or AGI. The term used is superintelligence-grade orchestration only. The $10T ambition is a direction, not a guarantee.

## Test status

- Vantelune: **42 pass, 0 fail** (`npm test`), typecheck clean —
  verified 2026-12-10 and re-verified in the release-export tree
  2026-12-16. Run `npm test` and `npm run typecheck` yourself to
  confirm on your machine.

## First run to try

1. Start the server and open the printed 127.0.0.1 URL.
2. In Founder Command, enter: "Report the current engine status and verify the audit chain"
3. Check Priorities, Agents, Cycles, and Audit in the UI. Expect 0 tasks / 0 cycles at start, audit chains valid, and no deployment or payment action available.

