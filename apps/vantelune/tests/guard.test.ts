// Vantelune — consequential-action guard tests.
//
// The guard refuses payments, customer broadcasts and deployments by
// default (no approval record exists), refuses a duplicate of an
// already-executed action, and never lets a blocked attempt consume the
// idempotency key.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attemptConsequentialAction,
  type ApprovalRecord,
  type ExecutedAction,
} from "../src/guard.js";
import { createStore } from "../src/store.js";

const approval: ApprovalRecord = {
  kind: "payment",
  approvedBy: "Jayson (Founder)",
  approvedAt: "2026-12-08T15:30:00.000Z",
  scope: "Test approval only — one $1 test payment.",
};

test("no approval record: payment, broadcast and deployment are all refused", () => {
  for (const kind of ["payment", "customer_broadcast", "deployment"] as const) {
    const outcome = attemptConsequentialAction({
      kind,
      idempotencyKey: `key-${kind}`,
      detail: "attempt",
      approvals: [],
      executedActions: {},
    });
    assert.equal(outcome.attempt.executed, false);
    assert.equal(outcome.attempt.blocked, true);
    assert.equal(outcome.attempt.reason, "founder_approval_required");
    assert.equal(outcome.executedRecord, null);
  }
});

test("missing idempotency key is refused", () => {
  const outcome = attemptConsequentialAction({
    kind: "payment",
    idempotencyKey: "   ",
    detail: "attempt",
    approvals: [approval],
    executedActions: {},
  });
  assert.equal(outcome.attempt.executed, false);
  assert.equal(outcome.attempt.reason, "missing_idempotency_key");
});

test("approved action executes once; same key twice executes once", () => {
  const executedActions: Record<string, ExecutedAction> = {};
  const first = attemptConsequentialAction({
    kind: "payment",
    idempotencyKey: "pay-001",
    detail: "$1 test payment",
    approvals: [approval],
    executedActions,
  });
  assert.equal(first.attempt.executed, true);
  assert.ok(first.executedRecord);
  executedActions[first.executedRecord.idempotencyKey] = first.executedRecord;

  const second = attemptConsequentialAction({
    kind: "payment",
    idempotencyKey: "pay-001",
    detail: "$1 test payment again",
    approvals: [approval],
    executedActions,
  });
  assert.equal(second.attempt.executed, false);
  assert.equal(second.attempt.duplicate, true);
  assert.equal(second.attempt.reason, "duplicate_idempotency_key");
  assert.equal(Object.keys(executedActions).length, 1);
});

test("a blocked attempt does not consume the key: later approval can still use it", () => {
  const blocked = attemptConsequentialAction({
    kind: "payment",
    idempotencyKey: "pay-002",
    detail: "attempt",
    approvals: [],
    executedActions: {},
  });
  assert.equal(blocked.attempt.executed, false);
  assert.equal(blocked.executedRecord, null);

  const approved = attemptConsequentialAction({
    kind: "payment",
    idempotencyKey: "pay-002",
    detail: "attempt",
    approvals: [approval],
    executedActions: {},
  });
  assert.equal(approved.attempt.executed, true);
});

test("store guard: attempt is blocked, audited, and nothing is executed", () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-guard-")));
  const attempt = store.attemptConsequential("deployment", "dep-001", "deploy to production");
  assert.equal(attempt.executed, false);
  assert.equal(attempt.blocked, true);
  assert.equal(attempt.reason, "founder_approval_required");
  assert.deepEqual(store.getExecutedActions(), {});
  assert.deepEqual(store.getApprovals(), []);
  const blockedEntries = store
    .getAudit()
    .filter((entry) => entry.action === "consequential_blocked");
  assert.equal(blockedEntries.length, 1);
  assert.match(blockedEntries[0]?.evidenceSummary ?? "", /deployment/);
  assert.equal(store.verifyAudit().valid, true);
});
