# Security Policy

**Contact:** vulnerability reports go to jaysonewyork@muse.ai.

Vantelune is a local-first company operating system from Moon Base AI,
licensed under the Apache License 2.0 (see `LICENSE`). It binds to
`127.0.0.1` only, has no public deployment, no hosted version, no paid
services, and no live external connections.

## Supported versions

Only the latest release and the latest commit on the project's main
branch are supported. The current release is v0.1.0 (2026-12-17).
There are no long-term support branches. If you are
running an older checkout, update to the latest commit and re-check
whether the issue still reproduces before reporting it.

## How to report a vulnerability

**Do not open a public issue, pull request, or discussion for a
security vulnerability.** Report it privately so it can be fixed
before it is disclosed.

- Email: **jaysonewyork@muse.ai**
- Subject: `[SECURITY] Vantelune — <short description>`

Include, as far as you can:

- A description of the vulnerability and what an attacker could do
  with it (what is exposed, and what is not).
- Steps to reproduce, starting from a clean checkout
  (`npm run seed`, `npm test`, `npm start`).
- The commit you tested against.
- The impact you believe it has, and any suggested fix.

What happens next (draft process, to be confirmed on adoption):

- The report is read privately by a project maintainer. There is no
  public tracker for security reports.
- The maintainer will confirm receipt and, once the issue is
  understood, agree a fix and a disclosure timing with you before
  anything is published.
- Do not disclose the vulnerability publicly until a fix is available
  and the maintainer has agreed the disclosure timing with you.

## What is in scope

- The Vantelune code in `apps/vantelune/` and the Vantelune Core foundation
  it imports (`apps/vantelune-core/`).
- The local HTTP server and JSON API (`src/server.ts`), the task
  engine, the audit chain, the evidence gate, and the
  consequential-action guard (`src/guard.ts`) — in particular, any way
  to bypass the guard, execute a consequential action without a Founder
  approval record, read another user's data, or tamper with the audit
  chain undetected.

## What is out of scope

- The hosted paid version: it does **not exist**. There is no hosted
  URL, deployment, or Stripe integration to test. Do not report the
  absence of a hosted service as a vulnerability.
- Third-party code staged in this repository for evaluation (for
  example the staged apps under `apps/` that are not Vantelune or
  Vantelune Core). Report issues in those projects to their own maintainers.
- Social engineering, physical access, or a vulnerability in the
  reporter's own machine or network.
- Denial of service against a server the reporter is running locally
  for themselves.

## No bug bounty

There is no bug bounty programme and no paid reward for reports. $0
revenue, 0 paying customers — nothing is promised and nothing is
implied. Reports are welcome and will be taken seriously; credit will
be given in the fix commit if the reporter wants it.

## Known limitations (not vulnerabilities)

These are documented in `README.md` and are not security reports:

- No sign-in or cross-device accounts; guest mode only.
- Telegram multi-turn context is in-memory only and can be lost.
- Rate limiting is per-isolate in-memory, not shared.
- Continuous 24/7 autonomous operation is not live.
- 99.99% reliability is a long-term target, not a measured capability.
