---
name: vantelune
description: Run a local Vantelune instance to plan agent work with owners, evidence-gated completion, independent verification, and a consequential-action guard. Use when an agent team needs tasks that cannot be marked done without proof.
---

# Vantelune

Vantelune is a local-first company operating system for AI agents, built on Vantelune Core. Missions with owners. Evidence before done. Independent verification.
Repo: https://github.com/jaysonewyork7/vantelune (Apache 2.0, self-hosted, Node.js 24+; run instructions in apps/vantelune/README.md).

## Ground rules an agent must keep
- Local/self-hosted only. There is no hosted Vantelune service, account, or price. Do not invent one.
- A task is never complete on a claim alone. Completion requires evidence: files changed, a passing build/test result, verification instructions, and an execution log. Claimed evidence is not verified evidence.
- The executor never approves their own work. A named independent Critic checks the evidence.
- Payments, customer broadcasts, and deployments are consequential actions, blocked by default. They need an idempotency key and an explicit human Founder approval record; no endpoint creates that approval.
- Proposed, planned, built, tested, verified, deployed, and operational are different states. Never blur them.
- No users, revenue, or testimonials are claimed for Vantelune until measured.

## What success looks like
One real mission, owned by one agent, completed with evidence a Critic can re-run — not a dashboard animation, not a self-reported status.
