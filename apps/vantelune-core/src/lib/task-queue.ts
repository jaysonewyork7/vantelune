// Task queue — durable task execution infrastructure, local only.
//
// In-memory only: no D1, no deployment, no production queue, no external
// connections. This is the execution bookkeeping (enqueue, claim, retry,
// timeout, dead-letter, idempotency, worker heartbeats) that the Directive
// §14 monitoring requirements call for, implemented as pure local code so
// the semantics can be tested before any durable backing store exists.
// A future D1-backed queue must preserve these exact semantics; until
// Jayson approves D1 persistence, everything here is lost on restart and
// this module must never be described as durable storage.
//
// Idempotency: enqueueing a task_id that already exists — pending,
// claimed, completed, or dead-lettered — returns the existing entry and
// never re-queues or re-executes it. A duplicate is not an error, it is a
// no-op that reports the original.
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.

export type QueuedTaskStatus = "pending" | "claimed" | "completed" | "dead_letter";

export interface QueuedTask {
  taskId: string;
  /** Idempotency key: identical for every enqueue of the same task_id. */
  idempotencyKey: string;
  /** Caller-supplied payload (opaque to the queue; copied on read). */
  payload: unknown;
  status: QueuedTaskStatus;
  attempts: number;
  maxAttempts: number;
  /** Per-task claim timeout in milliseconds. */
  timeoutMs: number;
  enqueuedAt: string;
  claimedAt: string | null;
  claimedBy: string | null;
  completedAt: string | null;
  lastError: string | null;
}

export interface DeadLetterEntry {
  taskId: string;
  idempotencyKey: string;
  /** "failed" once retries were exhausted, "timeout" for a timed-out claim. */
  reason: "failed" | "timeout";
  attempts: number;
  lastError: string | null;
  failedAt: string;
}

export interface EnqueueResult {
  /** False when the task_id already existed (duplicate — not re-queued). */
  queued: boolean;
  task: QueuedTask;
}

export interface QueueSizes {
  pending: number;
  claimed: number;
  completed: number;
  deadLetter: number;
  total: number;
}

export interface TaskQueueOptions {
  /** Default retry limit per task (default 3: 1 try + 2 retries). */
  defaultMaxAttempts?: number;
  /** Default claim timeout in milliseconds (default 30_000). */
  defaultTimeoutMs?: number;
}

export interface TaskQueue {
  enqueue(taskId: string, payload: unknown, options?: { maxAttempts?: number; timeoutMs?: number }): EnqueueResult;
  /** Oldest pending task, claimed by workerId (records a heartbeat). */
  claimNext(workerId: string): QueuedTask | null;
  complete(taskId: string, workerId: string): boolean;
  fail(taskId: string, workerId: string, error: string): boolean;
  /** Move timed-out claims back to pending, or to dead-letter when retries are exhausted. */
  reapTimedOut(nowMs?: number): QueuedTask[];
  getTask(taskId: string): QueuedTask | null;
  getPending(): QueuedTask[];
  getDeadLetter(): DeadLetterEntry[];
  sizes(): QueueSizes;
  recordHeartbeat(workerId: string): void;
  getHeartbeat(workerId: string): string | null;
  /** True when the worker has heartbeated within maxAgeMs (default 60_000). */
  isWorkerAlive(workerId: string, maxAgeMs?: number): boolean;
}

interface StoredTask extends QueuedTask {
  /** Claim deadline as epoch ms (internal; stripped from returned copies). */
  claimedAtMs: number | null;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_HEARTBEAT_MAX_AGE_MS = 60_000;

function copyTask(task: StoredTask): QueuedTask {
  const { claimedAtMs: _claimedAtMs, ...rest } = task;
  void _claimedAtMs;
  return { ...rest };
}

export function createTaskQueue(options: TaskQueueOptions = {}): TaskQueue {
  const defaultMaxAttempts = options.defaultMaxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const tasks = new Map<string, StoredTask>();
  const deadLetter: DeadLetterEntry[] = [];
  const heartbeats = new Map<string, number>();

  function toDeadLetter(task: StoredTask, reason: DeadLetterEntry["reason"]): void {
    task.status = "dead_letter";
    task.claimedAt = null;
    task.claimedBy = null;
    task.claimedAtMs = null;
    deadLetter.push({
      taskId: task.taskId,
      idempotencyKey: task.idempotencyKey,
      reason,
      attempts: task.attempts,
      lastError: task.lastError,
      failedAt: new Date().toISOString(),
    });
  }

  return {
    enqueue(taskId, payload, enqueueOptions) {
      const existing = tasks.get(taskId);
      if (existing) {
        // Idempotency: a duplicate task_id is never executed twice.
        return { queued: false, task: copyTask(existing) };
      }
      const task: StoredTask = {
        taskId,
        idempotencyKey: `idem-${taskId}`,
        payload,
        status: "pending",
        attempts: 0,
        maxAttempts: enqueueOptions?.maxAttempts ?? defaultMaxAttempts,
        timeoutMs: enqueueOptions?.timeoutMs ?? defaultTimeoutMs,
        enqueuedAt: new Date().toISOString(),
        claimedAt: null,
        claimedBy: null,
        completedAt: null,
        lastError: null,
        claimedAtMs: null,
      };
      tasks.set(taskId, task);
      return { queued: true, task: copyTask(task) };
    },

    claimNext(workerId) {
      // FIFO: oldest pending task first (insertion order of the Map).
      for (const task of tasks.values()) {
        if (task.status !== "pending") continue;
        task.status = "claimed";
        task.claimedBy = workerId;
        task.claimedAt = new Date().toISOString();
        task.claimedAtMs = Date.now();
        heartbeats.set(workerId, Date.now());
        return copyTask(task);
      }
      return null;
    },

    complete(taskId, workerId) {
      const task = tasks.get(taskId);
      if (!task || task.status !== "claimed" || task.claimedBy !== workerId) return false;
      task.status = "completed";
      task.completedAt = new Date().toISOString();
      task.claimedAt = null;
      task.claimedBy = null;
      task.claimedAtMs = null;
      return true;
    },

    fail(taskId, workerId, error) {
      const task = tasks.get(taskId);
      if (!task || task.status !== "claimed" || task.claimedBy !== workerId) return false;
      task.attempts += 1;
      task.lastError = error;
      if (task.attempts >= task.maxAttempts) {
        toDeadLetter(task, "failed");
      } else {
        task.status = "pending";
        task.claimedAt = null;
        task.claimedBy = null;
        task.claimedAtMs = null;
      }
      return true;
    },

    reapTimedOut(nowMs = Date.now()) {
      const reaped: QueuedTask[] = [];
      for (const task of tasks.values()) {
        if (task.status !== "claimed" || task.claimedAtMs === null) continue;
        if (nowMs - task.claimedAtMs <= task.timeoutMs) continue;
        task.attempts += 1;
        task.lastError = task.lastError ?? `claim timed out after ${task.timeoutMs}ms`;
        if (task.attempts >= task.maxAttempts) {
          toDeadLetter(task, "timeout");
        } else {
          task.status = "pending";
          task.claimedAt = null;
          task.claimedBy = null;
          task.claimedAtMs = null;
        }
        reaped.push(copyTask(task));
      }
      return reaped;
    },

    getTask(taskId) {
      const task = tasks.get(taskId);
      return task ? copyTask(task) : null;
    },

    getPending() {
      return [...tasks.values()].filter((t) => t.status === "pending").map(copyTask);
    },

    getDeadLetter() {
      return deadLetter.map((entry) => ({ ...entry }));
    },

    sizes() {
      let pending = 0;
      let claimed = 0;
      let completed = 0;
      for (const task of tasks.values()) {
        if (task.status === "pending") pending += 1;
        else if (task.status === "claimed") claimed += 1;
        else if (task.status === "completed") completed += 1;
      }
      return { pending, claimed, completed, deadLetter: deadLetter.length, total: tasks.size };
    },

    recordHeartbeat(workerId) {
      heartbeats.set(workerId, Date.now());
    },

    getHeartbeat(workerId) {
      const at = heartbeats.get(workerId);
      return at === undefined ? null : new Date(at).toISOString();
    },

    isWorkerAlive(workerId, maxAgeMs = DEFAULT_HEARTBEAT_MAX_AGE_MS) {
      const at = heartbeats.get(workerId);
      if (at === undefined) return false;
      return Date.now() - at <= maxAgeMs;
    },
  };
}
