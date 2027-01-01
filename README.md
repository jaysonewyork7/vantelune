# Vantelune + Vantelune Core

Open-source release tree from **Moon Base AI**: Vantelune, a local-first
company operating system, built on the Vantelune Core foundation.

## First mission in under a minute

Node.js 24+. From the repo root:

```bash
cd apps/vantelune
npm ci && npm test        # 43 pass / 0 fail
npm start                 # local server on 127.0.0.1 (see apps/vantelune/README.md for port/env)
```

Then create one task with an owner (for example
`vantelune-core-coordinator`), try completing it without evidence — it
refuses — and complete it with real evidence: files changed, a passing
test result, verification instructions, and an execution log. Claimed
evidence is not verified evidence; an independent Critic checks it.
`apps/vantelune-core/` is the foundation layer; you do not need it for
your first mission.

## What is in this repo

- **`apps/vantelune/`** — Vantelune. Turns a Founder objective into
  planned, owned, executed, and verified work, with evidence at every
  step: persistent task engine, 18-agent orchestration (MB-01–MB-18),
  Planning Engine, CEO Intelligence, Founder Command, evidence-gated
  completion, hash-chained audit log, Mission Control UI, and a
  consequential-action guard that blocks payments, customer broadcasts,
  and deployments by default. Start with `apps/vantelune/README.md`;
  agents should read `apps/vantelune/docs/AGENTS-README.md`.
- **`apps/vantelune-core/`** — Vantelune Core, the foundation Vantelune is
  built on: a Cloudflare Workers + D1 backend with website chat,
  Telegram webhook, team workspace, and the autonomy engine. See
  `apps/vantelune-core/README.md`.

## Honest status

- **Local only.** No public deployment, no hosted version, no paid
  services, no Stripe charging, no customer broadcasts, no production
  credentials, no remote D1, no provider keys, no live external
  connections.
- **No paying customers, no revenue, no testimonials.** $0 revenue,
  0 paying customers.
- **No continuous 24/7 autonomous operation.** The engine runs
  coordinated cycles; the 10-task autonomy milestone is **not passed**
  (step 9: no in-cycle retry demonstrated).
- Tests and typechecks: run fresh in each app folder and inspect the latest GitHub Actions run. Historical test counts are snapshots, not a live status indicator. Commands: `npm ci && npm test && npm run typecheck` (Node.js 24+).
- 99.99% reliability is a long-term engineering target, not an
  established capability. The term used is superintelligence-grade
  orchestration — never superintelligence or AGI.

## Licence

Apache License 2.0 for the whole tree — see `LICENSE` at the root and
in each app folder.

## DND Basketball SG specification

The planning specification for DND Basketball SG — including U8/U10 programmes, parent journey, safeguarding and privacy boundaries, commercial workflows, human approval gates, and bounded autonomous CTO execution — is in [`apps/vantelune/docs/dnd/DND-MASTER-SPECIFICATION.md`](apps/vantelune/docs/dnd/DND-MASTER-SPECIFICATION.md). It does not claim a live DND service or integration.

## Contributing and security

See `CONTRIBUTING.md` and `CODE_OF_CONDUCT.md`. Security
vulnerabilities: report privately per `SECURITY.md`, never as a public
issue.
