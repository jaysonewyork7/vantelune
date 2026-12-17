// Task queue — in-memory task queue: enqueue, claim, retry, timeout,
// dead-letter, idempotency, worker heartbeats. Local only: no D1, no
// deployment, no production queue. Same style as the other tests in this
// directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import { createTaskQueue } from "../src/lib/task-queue.ts";

test("enqueue creates a pending task; claimNext is FIFO and claims by worker", () => {
  const queue = createTaskQueue();
  const first = queue.enqueue("fc-0001", { command: "build" });
  assert.equal(first.queued, true);
  assert.equal(first.task.status, "pending");
  assert.equal(first.task.attempts, 0);
  assert.equal(first.task.maxAttempts, 3);
  assert.equal(first.task.idempotencyKey, "idem-fc-0001");
  assert.equal(first.task.claimedAt, null);
  assert.equal(first.task.completedAt, null);

  queue.enqueue("fc-0002", { command: "audit" });
  assert.deepEqual(queue.sizes(), { pending: 2, claimed: 0, completed: 0, deadLetter: 0, total: 2 });

  const claimed = queue.claimNext("worker-1");
  assert.equal(claimed?.taskId, "fc-0001", "oldest pending first");
  assert.equal(claimed?.status, "claimed");
  assert.equal(claimed?.claimedBy, "worker-1");
  assert.ok(claimed?.claimedAt !== null);
  assert.deepEqual(queue.sizes(), { pending: 1, claimed: 1, completed: 0, deadLetter: 0, total: 2 });

  assert.equal(queue.claimNext("worker-2")?.taskId, "fc-0002");
  assert.equal(queue.claimNext("worker-1"), null, "nothing pending left");
});

test("duplicate task_id is never re-queued or re-executed (idempotency)", () => {
  const queue = createTaskQueue();
  const first = queue.enqueue("fc-0001", { command: "build" });
  assert.equal(first.queued, true);

  const duplicate = queue.enqueue("fc-0001", { command: "build again, differently" });
  assert.equal(duplicate.queued, false);
  assert.equal(duplicate.task.taskId, "fc-0001");
  assert.equal(duplicate.task.status, "pending");
  assert.deepEqual(queue.getPending().map((t) => t.taskId), ["fc-0001"]);
  assert.equal(queue.sizes().total, 1);

  // Still a duplicate after the task completes: it is not executed twice.
  const claimed = queue.claimNext("worker-1");
  assert.equal(claimed?.taskId, "fc-0001");
  assert.equal(queue.complete("fc-0001", "worker-1"), true);
  const afterComplete = queue.enqueue("fc-0001", { command: "build" });
  assert.equal(afterComplete.queued, false);
  assert.equal(afterComplete.task.status, "completed");
  assert.equal(queue.sizes().total, 1);
});

test("complete only works for the worker that claimed the task", () => {
  const queue = createTaskQueue();
  queue.enqueue("fc-0001", {});
  assert.equal(queue.complete("fc-0001", "worker-1"), false, "cannot complete an unclaimed task");
  queue.claimNext("worker-1");
  assert.equal(queue.complete("fc-0001", "worker-2"), false, "another worker cannot complete it");
  assert.equal(queue.complete("fc-0001", "worker-1"), true);
  assert.equal(queue.getTask("fc-0001")?.status, "completed");
  assert.ok(queue.getTask("fc-0001")?.completedAt !== null);
  assert.equal(queue.complete("fc-0001", "worker-1"), false, "already completed");
  assert.equal(queue.complete("fc-9999", "worker-1"), false, "unknown task");
});

test("fail returns the task to pending until retries run out, then dead-letters it", () => {
  const queue = createTaskQueue({ defaultMaxAttempts: 3 });
  queue.enqueue("fc-0001", {});
  assert.equal(queue.claimNext("worker-1")?.taskId, "fc-0001");
  assert.equal(queue.fail("fc-0001", "worker-1", "boom 1"), true);
  assert.equal(queue.getTask("fc-0001")?.status, "pending");
  assert.equal(queue.getTask("fc-0001")?.attempts, 1);
  assert.equal(queue.getTask("fc-0001")?.lastError, "boom 1");
  assert.equal(queue.getDeadLetter().length, 0);

  queue.claimNext("worker-1");
  assert.equal(queue.fail("fc-0001", "worker-1", "boom 2"), true);
  assert.equal(queue.getTask("fc-0001")?.attempts, 2);
  assert.equal(queue.getTask("fc-0001")?.status, "pending");

  queue.claimNext("worker-1");
  assert.equal(queue.fail("fc-0001", "worker-1", "boom 3"), true);
  assert.equal(queue.getTask("fc-0001")?.status, "dead_letter");
  assert.equal(queue.getTask("fc-0001")?.attempts, 3);
  const dead = queue.getDeadLetter();
  assert.equal(dead.length, 1);
  assert.equal(dead[0]?.taskId, "fc-0001");
  assert.equal(dead[0]?.reason, "failed");
  assert.equal(dead[0]?.attempts, 3);
  assert.equal(dead[0]?.lastError, "boom 3");
  assert.deepEqual(queue.sizes(), { pending: 0, claimed: 0, completed: 0, deadLetter: 1, total: 1 });

  // A dead-lettered task cannot be failed or completed again.
  assert.equal(queue.fail("fc-0001", "worker-1", "boom 4"), false);
  assert.equal(queue.complete("fc-0001", "worker-1"), false);
  // And re-enqueueing it does not resurrect it.
  assert.equal(queue.enqueue("fc-0001", {}).queued, false);
});

test("fail by the wrong worker does nothing", () => {
  const queue = createTaskQueue();
  queue.enqueue("fc-0001", {});
  queue.claimNext("worker-1");
  assert.equal(queue.fail("fc-0001", "worker-2", "not mine"), false);
  assert.equal(queue.getTask("fc-0001")?.status, "claimed");
  assert.equal(queue.getTask("fc-0001")?.attempts, 0);
});

test("reapTimedOut returns timed-out claims to pending, then dead-letters them", () => {
  const queue = createTaskQueue({ defaultMaxAttempts: 2, defaultTimeoutMs: 100 });
  queue.enqueue("fc-0001", {});
  queue.claimNext("worker-1");

  // Within the timeout nothing is reaped.
  assert.deepEqual(queue.reapTimedOut(Date.now() + 50), []);
  assert.equal(queue.getTask("fc-0001")?.status, "claimed");

  // Past the timeout the claim is reaped back to pending (attempt 1 of 2).
  const reaped = queue.reapTimedOut(Date.now() + 10_000);
  assert.equal(reaped.length, 1);
  assert.equal(reaped[0]?.taskId, "fc-0001");
  assert.equal(reaped[0]?.status, "pending");
  assert.equal(queue.getTask("fc-0001")?.attempts, 1);

  // A second timeout exhausts retries: dead-letter with reason "timeout".
  queue.claimNext("worker-1");
  const reapedAgain = queue.reapTimedOut(Date.now() + 10_000);
  assert.equal(reapedAgain.length, 1);
  assert.equal(reapedAgain[0]?.status, "dead_letter");
  assert.equal(queue.getDeadLetter()[0]?.reason, "timeout");
  assert.equal(queue.getDeadLetter()[0]?.attempts, 2);
});

test("per-task maxAttempts and timeoutMs override the defaults", () => {
  const queue = createTaskQueue({ defaultMaxAttempts: 3, defaultTimeoutMs: 30_000 });
  const oneShot = queue.enqueue("fc-0001", {}, { maxAttempts: 1, timeoutMs: 5 });
  assert.equal(oneShot.task.maxAttempts, 1);
  assert.equal(oneShot.task.timeoutMs, 5);
  queue.claimNext("worker-1");
  queue.fail("fc-0001", "worker-1", "only chance");
  assert.equal(queue.getTask("fc-0001")?.status, "dead_letter", "one attempt means one failure dead-letters");
});

test("worker heartbeats: record, read, alive check; claiming heartbeats too", () => {
  const queue = createTaskQueue();
  assert.equal(queue.getHeartbeat("worker-1"), null);
  assert.equal(queue.isWorkerAlive("worker-1"), false, "never heartbeated");

  queue.recordHeartbeat("worker-1");
  assert.ok(queue.getHeartbeat("worker-1") !== null);
  assert.ok(!Number.isNaN(Date.parse(queue.getHeartbeat("worker-1") as string)));
  assert.equal(queue.isWorkerAlive("worker-1"), true);
  assert.equal(queue.isWorkerAlive("worker-1", 60_000), true);
  assert.equal(queue.isWorkerAlive("worker-2"), false);

  // Claiming a task records a heartbeat for that worker.
  queue.enqueue("fc-0001", {});
  queue.claimNext("worker-9");
  assert.equal(queue.isWorkerAlive("worker-9"), true);
});

test("reads return copies: mutating them does not change the queue", () => {
  const queue = createTaskQueue();
  queue.enqueue("fc-0001", { nested: { a: 1 } });
  const read = queue.getTask("fc-0001");
  assert.ok(read !== null);
  (read as { status: string }).status = "completed";
  assert.equal(queue.getTask("fc-0001")?.status, "pending");

  const pending = queue.getPending();
  pending.pop();
  assert.equal(queue.getPending().length, 1);

  const dead = queue.getDeadLetter();
  dead.push({ taskId: "fc-9999", idempotencyKey: "idem-fc-9999", reason: "failed", attempts: 9, lastError: null, failedAt: "" });
  assert.equal(queue.getDeadLetter().length, 0);
});
