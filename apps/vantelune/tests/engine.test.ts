// Vantelune — engine wiring tests.
//
// Exercises the REAL Vantelune Core autonomy engine through the OS store:
// register/complete/fail, bounded retries (max 3), duplicate/idempotency
// protection, evidence-gated completion, automatic next-cycle start, and
// persistence across restarts. No mocks of the engine.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";
import type { Evidence } from "../../vantelune-core/src/lib/evidence.js";

function tempStore() {
  return createStore(mkdtempSync(join(tmpdir(), "vantelune-engine-")));
}

const validEvidence: Evidence = {
  filesChanged: ["src/store.ts"],
  buildResults: [{ command: "npm test", exitCode: 0 }],
  verificationInstructions: ["Re-run npm test and check the audit log."],
  executionLogs: ["npm test: 1 pass, 0 fail"],
};

test("fresh store seeds honestly: 18 agents, 0 tasks, 0 cycles", () => {
  const store = tempStore();
  const summary = store.getEngineSummary();
  assert.equal(summary.agents.total, 18);
  assert.equal(summary.agents.executing, 9);
  assert.equal(summary.agents.blocked, 9);
  assert.equal(summary.tasks.total, 0);
  assert.equal(summary.tasks.completed, 0);
  assert.equal(summary.cycles, 0);
  assert.equal(summary.totalCostUsd, 0);
  assert.equal(store.getMilestones().length, 3);
  assert.equal(store.getTestRuns().length, 0);
});

test("register → claim → complete with valid evidence, via the real engine", () => {
  const store = tempStore();
  const registered = store.registerTask({
    id: "t-001",
    title: "Write the first OS task",
    businessValue: "Prove the engine wiring works.",
    priority: 1,
    owner: "vantelune-core-coordinator",
    idempotencyKey: "idem-t-001",
  });
  assert.equal(registered.registered, true);
  assert.equal(registered.task?.status, "pending");
  // First registration auto-starts cycle-0001 (human-initiated, autoStarted=false).
  assert.equal(store.getCycles().length, 1);
  assert.equal(store.getCycles()[0]?.id, "cycle-0001");
  assert.equal(store.getCycles()[0]?.autoStarted, false);

  const claimed = store.claimNext("worker-1");
  assert.equal(claimed?.id, "t-001");
  assert.equal(claimed?.status, "claimed");

  // Invalid evidence is rejected: completion is evidence-gated.
  const bad = store.completeTask("t-001", {
    filesChanged: [],
    buildResults: [],
    verificationInstructions: [],
  });
  assert.equal(bad.completed, false);
  assert.equal(bad.reason, "invalid_evidence");
  assert.ok((bad.missing ?? []).length > 0);

  const done = store.completeTask("t-001", validEvidence);
  assert.equal(done.completed, true);
  assert.equal(done.task?.status, "completed");
  assert.deepEqual(done.task?.evidence?.filesChanged, ["src/store.ts"]);

  // Event-derived status: evidence + checks + completion → VERIFIED.
  const task = store.getTask("t-001");
  assert.equal(task?.directiveStatus, "VERIFIED");

  // F10 avoidance: exactly ONE evidence_recorded event for this task —
  // the completion path never re-emits already-attached evidence.
  const evidenceEvents = store
    .getEventsForTask("t-001")
    .filter((event) => event.type === "evidence_recorded");
  assert.equal(evidenceEvents.length, 1);

  // Duplicate completion is refused (duplicate-action protection).
  const again = store.completeTask("t-001", validEvidence);
  assert.equal(again.completed, false);
  assert.equal(again.reason, "already_completed");
});

test("event-derived status (F2): a merely-created task is IDLE, not WORKING; claiming it moves it to WORKING", () => {
  const store = tempStore();
  const registered = store.registerTask({
    id: "t-f2",
    title: "Pending task",
    businessValue: "Prove creation alone is not work.",
    priority: 1,
    owner: "vantelune-core-coordinator",
    idempotencyKey: "idem-t-f2",
  });
  assert.equal(registered.registered, true);
  assert.equal(registered.task?.status, "pending");
  // F2: only a task_created event exists — creation alone is not work,
  // so the event-derived status must stay IDLE, not WORKING. The fix
  // lives in the imported Vantelune Core mission-control
  // (deriveStatusFromEvents: task_created from IDLE stays IDLE); this
  // test pins the behaviour at the Vantelune store layer so a
  // regression in the import or in withStatus() is caught here.
  assert.deepEqual(
    store.getEventsForTask("t-f2").map((event) => event.type),
    ["task_created"],
  );
  assert.equal(store.getTask("t-f2")?.directiveStatus, "IDLE");
  // Claiming emits task_assigned, which is real activity → WORKING.
  const claimed = store.claimNext("worker-1");
  assert.equal(claimed?.id, "t-f2");
  assert.equal(store.getTask("t-f2")?.directiveStatus, "WORKING");
});

test("duplicate id and duplicate idempotency key are both refused", () => {
  const store = tempStore();
  const first = store.registerTask({
    id: "t-dup",
    title: "First",
    businessValue: "First.",
    priority: 1,
    owner: "vantelune-ceo",
    idempotencyKey: "idem-shared",
  });
  assert.equal(first.registered, true);

  const sameId = store.registerTask({
    id: "t-dup",
    title: "Second",
    businessValue: "Second.",
    priority: 2,
    owner: "vantelune-ceo",
    idempotencyKey: "idem-other",
  });
  assert.equal(sameId.registered, false);
  assert.equal(sameId.reason, "duplicate_id");

  const sameKey = store.registerTask({
    id: "t-other",
    title: "Third",
    businessValue: "Third.",
    priority: 2,
    owner: "vantelune-ceo",
    idempotencyKey: "idem-shared",
  });
  assert.equal(sameKey.registered, false);
  assert.equal(sameKey.reason, "duplicate_idempotency_key");
  assert.equal(store.getEngineSummary().tasks.total, 1);
});

test("bounded retries: 3 attempts then dead-lettered, never retried again", () => {
  const store = tempStore();
  const base = new Date("2026-12-08T15:30:00.000Z");
  store.registerTask(
    {
      id: "t-retry",
      title: "Flaky task",
      businessValue: "Prove bounded retries.",
      priority: 1,
      owner: "vantelune-core-coordinator",
    },
    base,
  );

  // Attempt 1 fails → pending with a retry scheduled (60s backoff).
  let claimed = store.claimNext("worker-1", base);
  assert.equal(claimed?.id, "t-retry");
  let failed = store.failTask("t-retry", "boom 1", base);
  assert.equal(failed.failed, true);
  assert.equal(failed.outcome, "pending");
  assert.equal(failed.task?.attempts, 1);
  assert.equal(failed.task?.status, "pending");
  assert.ok(failed.task?.nextAttemptAt !== null);

  // Too early to retry: not claimable before the backoff elapses.
  assert.equal(store.claimNext("worker-1", new Date(base.getTime() + 30_000)), null);

  // Attempt 2 fails → pending again (120s backoff after attempt 2).
  claimed = store.claimNext("worker-1", new Date(base.getTime() + 61_000));
  assert.equal(claimed?.id, "t-retry");
  failed = store.failTask("t-retry", "boom 2", new Date(base.getTime() + 61_000));
  assert.equal(failed.outcome, "pending");
  assert.equal(failed.task?.attempts, 2);

  // Attempt 3 fails → dead-lettered. Retries are bounded at maxAttempts=3.
  claimed = store.claimNext("worker-1", new Date(base.getTime() + 61_000 + 121_000));
  assert.equal(claimed?.id, "t-retry");
  failed = store.failTask("t-retry", "boom 3", new Date(base.getTime() + 61_000 + 121_000));
  assert.equal(failed.failed, true);
  assert.equal(failed.outcome, "dead_lettered");
  assert.equal(failed.task?.status, "dead_lettered");

  // Dead-lettered tasks are never retried again, however much time passes.
  assert.equal(store.claimNext("worker-1", new Date(base.getTime() + 10_000_000)), null);
  const summary = store.getEngineSummary();
  assert.equal(summary.tasks.deadLettered, 1);
  assert.equal(summary.tasks.completed, 0);
});

test("next cycle starts automatically when a cycle completes with work remaining", () => {
  const store = tempStore();
  const base = new Date("2026-12-08T15:30:00.000Z");
  store.registerTask(
    { id: "t-a", title: "A", businessValue: "A.", priority: 1, owner: "vantelune-ceo" },
    base,
  );
  // Registered after cycle-0001 started, so it is not in cycle-0001.
  store.registerTask(
    { id: "t-b", title: "B", businessValue: "B.", priority: 2, owner: "vantelune-ceo" },
    base,
  );
  assert.deepEqual(store.getCycle("cycle-0001")?.taskIds, ["t-a"]);

  store.claimNext("worker-1", base);
  store.completeTask("t-a", validEvidence, base);

  // cycle-0001 completed on A's completion; cycle-0002 auto-started with B.
  const cycles = store.getCycles();
  assert.equal(cycles.length, 2);
  assert.equal(cycles[0]?.completedAt !== null, true);
  assert.equal(cycles[1]?.id, "cycle-0002");
  assert.equal(cycles[1]?.autoStarted, true);
  assert.deepEqual(cycles[1]?.taskIds, ["t-b"]);
});

test("state persists across restarts: tasks, cycles, events, audit chain", () => {
  const dir = mkdtempSync(join(tmpdir(), "vantelune-persist-"));
  const first = createStore(dir);
  first.registerTask({
    id: "t-persist",
    title: "Persistent task",
    businessValue: "Survive a restart.",
    priority: 1,
    owner: "vantelune-core-coordinator",
  });
  first.claimNext("worker-1");
  first.completeTask("t-persist", validEvidence);
  const auditCount = first.getAudit().length;
  assert.ok(auditCount > 0);

  const second = createStore(dir);
  const task = second.getTask("t-persist");
  assert.equal(task?.status, "completed");
  assert.equal(task?.directiveStatus, "VERIFIED");
  assert.equal(second.getCycles().length, 1);
  assert.equal(second.getAudit().length, auditCount);
  assert.equal(second.verifyAudit().valid, true);
  assert.equal(second.getEngineSummary().tasks.completed, 1);
});

test("agent live status comes from real task state only", () => {
  const store = tempStore();
  const idle = store.getAgentLiveStatus("MB-01");
  assert.equal(idle?.status, "IDLE");
  assert.match(idle?.detail ?? "", /No tasks assigned yet/);

  store.registerTask({
    id: "t-live",
    title: "Live task",
    businessValue: "Live.",
    priority: 1,
    owner: "vantelune-core-coordinator",
  });
  assert.equal(store.getAgentLiveStatus("MB-01")?.status, "IDLE");
  store.claimNext("worker-1");
  assert.equal(store.getAgentLiveStatus("MB-01")?.status, "WORKING");
  store.completeTask("t-live", validEvidence);
  const verified = store.getAgentLiveStatus("MB-01");
  assert.equal(verified?.status, "VERIFIED");
  assert.equal(verified?.tasks.completed, 1);
  assert.equal(store.getAgentLiveStatus("MB-99"), null);
});
