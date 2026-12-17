# Contributing to Vantelune

Vantelune is a local-first company operating system from Moon Base AI,
licensed under the Apache License 2.0 (see `LICENSE`). It turns a Founder
objective into planned, owned, executed, and verified work, with evidence
at every step. It is built on the Vantelune Core foundation — imported, never
copied or modified.

## What this project is — and is not

- **Local only.** No public deployment, no hosted version, no paid
  services, no Stripe charging, no customer broadcasts, no production
  credentials, no remote D1, no provider keys, no external connections.
- **No continuous 24/7 autonomous operation.** The engine runs
  coordinated cycles; the 10-task autonomy milestone is **not passed**.
- There are no paying customers, no testimonials, and no revenue claims.
  Do not add any.

## Before you contribute

1. Read `apps/vantelune/README.md` (especially the verified-status and
   what-it-does-not-do sections).
2. Open an issue describing the change you propose, and wait for a
   maintainer response before doing large work. Small fixes (typos,
   broken links, stale numbers) may go straight to a pull request.
3. There is no contributor licence agreement (CLA) and no signed-off-by
   requirement at present. By submitting a contribution you agree it is
   licensed under the Apache License 2.0, like the rest of the project.

## Running the project locally

Prerequisites: Node.js 24+ (type stripping is built in). The only
toolchain is TypeScript + `@types/node`, symlinked read-only from
Vantelune Core's `node_modules`. If those symlinks are missing, recreate
them as described in `README.md` ("Run it").

From `apps/vantelune/`:

```sh
npm run seed          # create data/state.json (skips if it exists)
npm test              # node:test — currently 42 tests, 0 fail expected
npm run typecheck     # tsc --noEmit — must be clean
npm start             # local server on http://127.0.0.1:<ephemeral port>
```

`npm start` binds `127.0.0.1` only. Set `PORT` for a fixed port,
`VANTELUNE_DATA_DIR` for a different data directory.

## Evidence required for every change

This project does not accept claims without evidence. Every pull request
must include:

- **Files changed** — the actual diff, kept as small as the change allows.
- **A passing test result** — the real `npm test` output (currently
  42 pass, 0 fail) and `npm run typecheck` clean. New behaviour needs a
  new or updated test that exercises the real engine, guard, audit chain,
  or HTTP server — not a mock of the thing being proven.
- **Verification instructions** — the exact commands a reviewer runs to
  re-check the change (e.g. `npm test`, `npm run typecheck`, `npm start`
  and the curl smoke test in `README.md`).
- **An execution log** — what you actually ran and what it returned.

A pull request that only describes a change, or that claims a result
without showing it, will not be merged. Do not update test counts in
`README.md` from memory — re-run `npm test` first, then write the
number you measured.

## What you must NOT do

- **No consequential actions.** Payments, customer broadcasts, and
  deployments are blocked by default (`src/guard.ts`) and need an
  explicit Founder approval record. No pull request may add, weaken,
  or bypass that guard, and no endpoint that creates an approval
  record may be added.
- **No secrets.** Never commit API keys, tokens, passwords, `.env`
  files, `.pem` / `.key` files, or credentials of any kind. Provider
  configuration is server-side only; see `apps/vantelune-core/.env.example`
  for the placeholder format.
- **No deployment, spending, or paid services.** Do not add a deploy
  step, a paid dependency, or a call to a paid service.
- **No live integrations.** GitHub / Cloudflare / Google Workspace are
  prepare-only docs (`docs/integrations.md`). Do not turn them into live
  connections in a pull request.
- **No invented claims.** Do not add customers, testimonials, revenue,
  users, stars, or capability claims (including "superintelligence",
  AGI, or 99.99% reliability as a current capability — 99.99% is a
  long-term target, not a measured result). Do not claim Vantelune Core's
  work as Vantelune accomplishments.
- **Do not modify Vantelune Core.** Vantelune imports the Vantelune Core
  foundation; it never copies or modifies it. Changes to Vantelune Core
  belong in `apps/vantelune-core/`, in a separate pull request.

## Pull request checklist

- [ ] `npm test` passes (42 pass, 0 fail, or the new count if tests were added — re-run, don't guess)
- [ ] `npm run typecheck` is clean
- [ ] New/changed behaviour has a test
- [ ] `README.md` numbers updated only from a fresh test run
- [ ] No secrets, no deployment, no paid services, no live integrations
- [ ] The consequential-action guard is untouched or strengthened, never weakened

## Code of Conduct

All contributors follow the project's Code of Conduct
(`CODE_OF_CONDUCT.md`).

## Licence

Contributions are licensed under the Apache License 2.0, the same as
the project (see `LICENSE`).
