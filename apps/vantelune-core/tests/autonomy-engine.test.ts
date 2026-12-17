// Autonomy engine — persistent operating engine (Order 01).
// Local only: no D1, no deployment, no external connections. Same style
// as the other tests in this directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import { createAutonomyEngine } from "../src/lib/autonomy-engine.ts";
import { verifyAuditChain } from "../src/lib/audit-chain.ts";
import type { Evidence } from "../src/lib/evidence.ts";

function validEvidence(files: string[] = ["src/lib/autonomy-engine.ts"]): Evidence {
  return {
    filesChanged: files,
    buildResults: [{ command: "npm test", exitCode: 0, outputSummary: "all pass" }],
    verificationInstructions: ["run npm test and confirm 0 failures"],
    executionLogs: ["cycle-0001: task completed"],
  };
}

function registerDemo(engine: ReturnType<typeof createAutonomyEngine>) {
  engine.registerTask({
    id: "task-1",
    title: "First task",
    businessValue: "Proves the engine executes real work.",
    priority: 1,
    owner: "vantelune-ceo",
  });
  engine.registerTask({
    id: "task-2",
    title: "Second task",
    businessValue: "Depends on task-1.",
    priority: 2,
    owner: "vantelune-core-researcher",
    dependencies: ["task-1"],
  });
}

test("persistence round-trip: completed tasks stay completed and are never re-claimed, pending tasks preserved", () => {
  const engine = createAutonomyEngine();
  registerDemo(engine);
  const cycle = engine.startNextCycle(new Date("2026-12-08T08:54:00Z"), false);
  assert.equal(cycle?.id, "cycle-0001");

  const claimed = engine.claimNext("runner-1");
  assert.equal(claimed?.id, "task-1");
  assert.equal(engine.completeTask("task-1", validEvidence()).completed, true);

  const serialized = engine.serialize();
  const restored = createAutonomyEngine();
  assert.equal(restored.deserialize(serialized), true);

  assert.equal(restored.getTask("task-1")?.status, "completed");
  assert.equal(restored.getTask("task-2")?.status, "pending");
  // task-2's dependency is now complete, so it is claimable — but task-1
  // must never be claimed or executed again.
  const next = restored.claimNext("runner-2");
  assert.equal(next?.id, "task-2");
  assert.equal(restored.claimNext("runner-2"), null, "completed task-1 is never re-claimed");
  assert.equal(restored.getCycle()?.id, "cycle-0001");
  assert.equal(restored.getState().tasks.completed, 1);
  assert.equal(restored.getState().tasks.claimed, 1, "task-2 is now claimed by runner-2");
  assert.equal(restored.getState().tasks.pending, 0);
});

test("duplicate task id and duplicate idempotency key are rejected", () => {
  const engine = createAutonomyEngine();
  const first = engine.registerTask({
    id: "task-1",
    title: "First",
    businessValue: "value",
    priority: 1,
    owner: "vantelune-ceo",
  });
  assert.equal(first.registered, true);

  const dupId = engine.registerTask({
    id: "task-1",
    title: "Different title",
    businessValue: "value",
    priority: 1,
    owner: "vantelune-ceo",
  });
  assert.equal(dupId.registered, false);
  assert.equal(dupId.reason, "duplicate_id");
  assert.equal(dupId.task.title, "First", "original task is unchanged");

  const dupKey = engine.registerTask({
    id: "task-2",
    title: "Second",
    businessValue: "value",
    priority: 2,
    owner: "vantelune-ceo",
    idempotencyKey: "idem-task-1",
  });
  assert.equal(dupKey.registered, false);
  assert.equal(dupKey.reason, "duplicate_idempotency_key");
  assert.equal(engine.getTasks().length, 1);
});

test("bounded retries: 3 failures dead-letter the task; a 4th fail/claim is refused", () => {
  const engine = createAutonomyEngine();
  engine.registerTask({
    id: "flaky",
    title: "Flaky task",
    businessValue: "value",
    priority: 1,
    owner: "vantelune-ceo",
    maxAttempts: 3,
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    const claimed = engine.claimNext("runner-1", new Date(`2026-12-08T08:5${attempt}:00Z`));
    assert.equal(claimed?.id, "flaky", `attempt ${attempt} claimable`);
    const result = engine.failTask("flaky", `boom ${attempt}`, new Date(`2026-12-08T08:5${attempt}:00Z`));
    assert.equal(result.failed, true);
    assert.equal(result.outcome, "pending", "bounded retry scheduled");
    assert.equal(result.task?.attempts, attempt);
    // Not yet due (60s backoff per attempt): not claimable before nextAttemptAt.
    assert.equal(engine.claimNext("runner-1", new Date(`2026-12-08T08:5${attempt}:00Z`)), null);
  }

  const claimed = engine.claimNext("runner-1", new Date("2026-12-08T09:00:00Z"));
  assert.equal(claimed?.id, "flaky", "due again after backoff");
  const third = engine.failTask("flaky", "boom 3", new Date("2026-12-08T09:00:00Z"));
  assert.equal(third.failed, true);
  assert.equal(third.outcome, "dead_lettered");
  assert.equal(third.task?.status, "dead_lettered");

  // 4th fail refused: already terminal.
  const fourth = engine.failTask("flaky", "boom 4", new Date("2026-12-08T09:01:00Z"));
  assert.equal(fourth.failed, false);
  assert.equal(fourth.reason, "already_terminal");
  // Never claimable again, even far in the future.
  assert.equal(engine.claimNext("runner-1", new Date("2027-01-01T00:00:00Z")), null);
});

test("F2: a task that fails once then completes on retry shows no stale lastError", () => {
  const engine = createAutonomyEngine();
  engine.registerTask({
    id: "flaky",
    title: "Flaky task",
    businessValue: "value",
    priority: 1,
    owner: "vantelune-ceo",
    maxAttempts: 3,
  });
  const claimed = engine.claimNext("runner-1", new Date("2026-12-08T08:54:00Z"));
  assert.equal(claimed?.id, "flaky");
  const failed = engine.failTask("flaky", "boom 1", new Date("2026-12-08T08:54:00Z"));
  assert.equal(failed.failed, true);
  assert.equal(failed.outcome, "pending", "bounded retry scheduled");
  assert.equal(engine.getTask("flaky")?.lastError, "boom 1");
  // Due again after the 60 s backoff (60_000 ms x 1 attempt).
  const retry = engine.claimNext("runner-1", new Date("2026-12-08T08:55:01Z"));
  assert.equal(retry?.id, "flaky");
  const done = engine.completeTask("flaky", validEvidence(), new Date("2026-12-08T08:55:02Z"));
  assert.equal(done.completed, true);
  assert.equal(done.task?.status, "completed");
  // The stale first failure must not survive a successful completion
  // (Critic finding F2, Hour 6, 2026-12-08).
  assert.equal(done.task?.lastError, null);
  assert.equal(engine.getTask("flaky")?.lastError, null);
});

test("F9: registerTask threads the run's --now into createdAt/updatedAt and the task_registered log entry", () => {
  const engine = createAutonomyEngine();
  const fixedNow = new Date("2026-12-08T14:54:00Z");
  const result = engine.registerTask(
    {
      id: "task-1",
      title: "First task",
      businessValue: "Proves the engine executes real work.",
      priority: 1,
      owner: "vantelune-ceo",
    },
    fixedNow,
  );
  assert.equal(result.registered, true);
  // The run's clock, not wall-clock time: a --now run must not mix
  // wall-clock registration timestamps into the log (Critic finding
  // F9, Hour 10, 2026-12-08).
  assert.equal(result.task.createdAt, "2026-12-08T14:54:00.000Z");
  assert.equal(result.task.updatedAt, "2026-12-08T14:54:00.000Z");
  const log = engine.getLog();
  assert.equal(log.length, 1);
  assert.equal(log[0]?.action, "task_registered");
  assert.equal(log[0]?.timestamp, "2026-12-08T14:54:00.000Z");

  // Omitting `now` still works: wall-clock time is used as before.
  const wallClock = engine.registerTask({
    id: "task-2",
    title: "Second task",
    businessValue: "Depends on task-1.",
    priority: 2,
    owner: "vantelune-core-researcher",
    dependencies: ["task-1"],
  });
  assert.equal(wallClock.registered, true);
  assert.ok(!Number.isNaN(Date.parse(wallClock.task.createdAt)));
  assert.match(wallClock.task.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

// F3 gap closure (Critic finding, Hour 6, 2026-12-08): completeTask
// already accepted a `now` and the runner already threaded --now into
// it, but no test pinned the threading. This pins it: completedAt and
// the task_completed log entry use the passed clock.
test("F3: completeTask threads the passed now into completedAt and the task_completed log entry", () => {
  const engine = createAutonomyEngine();
  engine.registerTask(
    { id: "task-1", title: "Task", businessValue: "value", priority: 1, owner: "vantelune-ceo" },
    new Date("2026-12-08T14:54:00Z"),
  );
  engine.claimNext("runner-1", new Date("2026-12-08T14:54:01Z"));
  const done = engine.completeTask("task-1", validEvidence(), new Date("2026-12-08T14:54:02Z"));
  assert.equal(done.completed, true);
  assert.equal(done.task?.completedAt, "2026-12-08T14:54:02.000Z");
  assert.equal(done.task?.updatedAt, "2026-12-08T14:54:02.000Z");
  const completedEntry = engine.getLog().find((entry) => entry.action === "task_completed");
  assert.ok(completedEntry, "task_completed is logged");
  assert.equal(completedEntry?.timestamp, "2026-12-08T14:54:02.000Z");
});

test("dependency ordering: a task is not claimable until its dependency completes", () => {
  const engine = createAutonomyEngine();
  registerDemo(engine);
  // task-2 has higher priority number (lower priority) but task-1 must go first anyway.
  const first = engine.claimNext("runner-1");
  assert.equal(first?.id, "task-1", "dependent task is not claimable first");
  assert.equal(engine.completeTask("task-1", validEvidence()).completed, true);
  assert.equal(engine.claimNext("runner-1")?.id, "task-2");
});

test("next cycle starts only when the previous cycle is complete AND due", () => {
  const engine = createAutonomyEngine({ cycleIntervalMs: 60_000 });
  registerDemo(engine);
  const first = engine.startNextCycle(new Date("2026-12-08T08:54:00Z"), false);
  assert.equal(first?.id, "cycle-0001");

  // Previous cycle still running (task-1 pending): no next cycle.
  assert.equal(engine.startNextCycle(new Date("2026-12-08T09:00:00Z"), true), null);

  const claimed = engine.claimNext("runner-1");
  assert.equal(engine.completeTask(claimed?.id ?? "", validEvidence(), new Date("2026-12-08T08:54:10Z")).completed, true);
  const claimed2 = engine.claimNext("runner-1");
  assert.equal(engine.completeTask(claimed2?.id ?? "", validEvidence(), new Date("2026-12-08T08:54:20Z")).completed, true);
  const cycle1 = engine.getCycle("cycle-0001");
  assert.ok(cycle1?.completedAt !== null, "cycle completes when all its tasks are terminal");

  // Complete but not yet due (60s interval from 08:54:20Z completion): no next cycle.
  assert.equal(engine.startNextCycle(new Date("2026-12-08T08:54:30Z"), true), null);
  // Due: next cycle starts, autoStarted recorded.
  const second = engine.startNextCycle(new Date("2026-12-08T08:55:30Z"), true);
  assert.equal(second?.id, "cycle-0002");
  assert.equal(second?.autoStarted, true);
  assert.deepEqual(second?.taskIds, [], "completed tasks are not re-run in the next cycle");
});

test("completion without valid evidence is rejected; duplicate completion is rejected", () => {
  const engine = createAutonomyEngine();
  engine.registerTask({
    id: "task-1",
    title: "Task",
    businessValue: "value",
    priority: 1,
    owner: "vantelune-ceo",
  });
  engine.claimNext("runner-1");

  const noEvidence = engine.completeTask("task-1", {
    filesChanged: [],
    buildResults: [],
    verificationInstructions: [],
  });
  assert.equal(noEvidence.completed, false);
  assert.equal(noEvidence.reason, "invalid_evidence");
  assert.ok((noEvidence.missing ?? []).length > 0);
  assert.equal(engine.getTask("task-1")?.status, "claimed", "still claimed, not completed");

  const failedBuild: Evidence = {
    filesChanged: ["a.ts"],
    buildResults: [{ command: "npm test", exitCode: 1 }],
    verificationInstructions: ["run npm test"],
    executionLogs: ["log"],
  };
  assert.equal(engine.completeTask("task-1", failedBuild).reason, "invalid_evidence");

  assert.equal(engine.completeTask("task-1", validEvidence()).completed, true);
  // Duplicate completion: rejected, idempotency protected.
  const dup = engine.completeTask("task-1", validEvidence());
  assert.equal(dup.completed, false);
  assert.equal(dup.reason, "already_completed");
});

test("cost tracking accumulates per task and in total", () => {
  const engine = createAutonomyEngine();
  engine.registerTask({ id: "t1", title: "T1", businessValue: "v", priority: 1, owner: "a" });
  engine.registerTask({ id: "t2", title: "T2", businessValue: "v", priority: 2, owner: "b" });
  assert.equal(engine.recordCost("t1", 0.5), true);
  assert.equal(engine.recordCost("t1", 0.25), true);
  assert.equal(engine.recordCost("t2", 1.0), true);
  assert.equal(engine.recordCost("missing", 1.0), false);
  assert.equal(engine.getTask("t1")?.costUsd, 0.75);
  assert.equal(engine.totalCostUsd(), 1.75);
  assert.equal(engine.getState().totalCostUsd, 1.75);
});

test("execution log is an append-only hash chain that verifies", () => {
  const engine = createAutonomyEngine();
  registerDemo(engine);
  engine.startNextCycle(new Date("2026-12-08T08:54:00Z"), false);
  engine.claimNext("runner-1");
  engine.completeTask("task-1", validEvidence());
  const log = engine.getLog();
  assert.ok(log.length >= 4);
  const verification = verifyAuditChain(log);
  assert.deepEqual(verification, { valid: true, brokenIndex: null, reason: null });
  // Tampering breaks the chain.
  const tampered = log.map((entry) => ({ ...entry }));
  (tampered[0] as { action: string }).action = "forged";
  assert.equal(verifyAuditChain(tampered).valid, false);
  // Log survives a serialize/deserialize round-trip.
  const restored = createAutonomyEngine();
  assert.equal(restored.deserialize(engine.serialize()), true);
  assert.equal(verifyAuditChain(restored.getLog()).valid, true);
  assert.equal(restored.getLog().length, log.length);
});

test("deserialize rejects malformed state", () => {
  const engine = createAutonomyEngine();
  assert.equal(engine.deserialize("not json"), false);
  assert.equal(engine.deserialize(JSON.stringify({ version: 2, tasks: [], cycles: [], log: [] })), false);
  assert.equal(engine.getTasks().length, 0, "bad input leaves the engine untouched");
});
