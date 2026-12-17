// Persistent autonomous operating engine — Order 01 (Founder Execution
// Mandate FINAL, 2026-12-08).
//
// Pure and dependency-free: no fs, no fetch, no secrets, no timers, no
// background loops. The engine is driven by explicit calls from the Node
// runner (scripts/run-autonomy-cycle.mjs), which owns persistence: the
// runner serializes this engine's state to JSON on disk and restores it
// with deserialize(), so state survives restarts. D1 persistence is NOT
// approved; this file-based round-trip is the durable store until the
// Founder approves D1.
//
// What this adds over the existing in-memory pieces (task-queue.ts is
// NOT durable; mission-control.ts is event-derived status only;
// audit-chain.ts is the hash chain used here for the execution log;
// founder-command.ts tasks are proposed-only; alerts.ts is local-only):
// durable task state + recovery, dependency-aware claiming, bounded
// retries with dead-lettering, evidence-gated completion, duplicate-action
// protection (duplicate id / idempotency key / duplicate completion all
// rejected), cost tracking, and automatic next-cycle start gated on the
// previous cycle being complete AND due.
//
// A completion claim without valid evidence is rejected — see
// validateCompletionEvidence in ./evidence.js. A task that exhausts its
// bounded retries is dead_lettered and is never retried again, so the
// engine cannot loop forever or repeat a consequential action.
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.

import { validateCompletionEvidence, type Evidence } from "./evidence.js";
import {
  GENESIS_PREV_HASH,
  hashAuditEntry,
  type AuditChainCore,
  type ChainedAuditEntry,
} from "./audit-chain.js";

export type EngineTaskStatus =
  | "pending"
  | "claimed"
  | "running"
  | "completed"
  | "failed"
  | "dead_lettered";

export interface EngineTask {
  id: string;
  title: string;
  businessValue: string;
  /** 1 is highest priority. */
  priority: number;
  /** Agent slug that owns this task, e.g. "vantelune-core-researcher". */
  owner: string;
  status: EngineTaskStatus;
  attempts: number;
  /** Bounded retries: 1 try + (maxAttempts - 1) retries. Default 3. */
  maxAttempts: number;
  idempotencyKey: string;
  /** Task ids that must be completed before this task is claimable. */
  dependencies: string[];
  evidence: Evidence | null;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
  /** Earliest ISO time the next attempt may be claimed; null when not retrying. */
  nextAttemptAt: string | null;
  lastError: string | null;
  completedAt: string | null;
  claimedBy: string | null;
}

export interface EngineCycle {
  id: string;
  startedAt: string;
  completedAt: string | null;
  taskIds: string[];
  nextCycleDueAt: string;
  /** True only when a fresh process started the cycle without human initiation. */
  autoStarted: boolean;
}

export interface RegisterTaskInput {
  id: string;
  title: string;
  businessValue: string;
  priority: number;
  owner: string;
  idempotencyKey?: string;
  dependencies?: string[];
  maxAttempts?: number;
}

export interface RegisterTaskResult {
  registered: boolean;
  task: EngineTask;
  /** Present when registered is false. */
  reason?: "duplicate_id" | "duplicate_idempotency_key";
}

export interface CompleteTaskResult {
  completed: boolean;
  task: EngineTask | null;
  /** Present when completed is false. */
  reason?: "not_found" | "not_claimed" | "already_completed" | "invalid_evidence";
  missing?: string[];
}

export interface FailTaskResult {
  failed: boolean;
  task: EngineTask | null;
  /** Present when failed is false. */
  reason?: "not_found" | "not_claimed" | "already_terminal";
  /** "pending" when a bounded retry is scheduled, "dead_lettered" when retries are exhausted. */
  outcome?: "pending" | "dead_lettered";
}

export interface EngineStateSummary {
  tasks: Record<EngineTaskStatus, number> & { total: number };
  cycles: number;
  currentCycleId: string | null;
  totalCostUsd: number;
  logEntries: number;
}

export interface AutonomyEngine {
  /**
   * Register a task. `now` is the run's clock (the runner's --now):
   * createdAt/updatedAt and the task_registered log entry are stamped
   * with it, so a run with --now does not mix wall-clock registration
   * timestamps into an otherwise --now-stamped log (F9, Hour 10,
   * 2026-12-08). Defaults to wall-clock time when omitted.
   */
  registerTask(input: RegisterTaskInput, now?: Date): RegisterTaskResult;
  /** Highest-priority due task whose dependencies are all completed. */
  claimNext(workerId: string, now?: Date): EngineTask | null;
  completeTask(taskId: string, evidence: Evidence, now?: Date): CompleteTaskResult;
  failTask(taskId: string, error: string, now?: Date): FailTaskResult;
  recordCost(taskId: string, costUsd: number): boolean;
  totalCostUsd(): number;
  getTask(taskId: string): EngineTask | null;
  getTasks(): EngineTask[];
  getCycle(cycleId?: string): EngineCycle | null;
  getCycles(): EngineCycle[];
  getLog(): ChainedAuditEntry[];
  getState(): EngineStateSummary;
  /**
   * Start the next cycle. Returns null unless the previous cycle is
   * complete AND now >= its nextCycleDueAt. The first cycle (no previous
   * cycle) may start immediately. autoStarted must be true only when a
   * fresh process started the cycle without human initiation.
   */
  startNextCycle(now?: Date, autoStarted?: boolean): EngineCycle | null;
  serialize(): string;
  deserialize(serialized: string): boolean;
}

interface StoredTask extends EngineTask {}

interface SerializedState {
  version: 1;
  tasks: StoredTask[];
  cycles: EngineCycle[];
  log: ChainedAuditEntry[];
  cycleCounter: number;
  totalCostUsd: number;
}

const DEFAULT_MAX_ATTEMPTS = 3;
/** Backoff between bounded retries: 60s per attempt already used. */
const RETRY_BACKOFF_MS = 60_000;

function copyTask(task: StoredTask): EngineTask {
  return {
    ...task,
    dependencies: [...task.dependencies],
    evidence: task.evidence ? { ...task.evidence, filesChanged: [...task.evidence.filesChanged], buildResults: task.evidence.buildResults.map((r) => ({ ...r })), verificationInstructions: [...task.evidence.verificationInstructions], executionLogs: task.evidence.executionLogs ? [...task.evidence.executionLogs] : undefined } : null,
  };
}

function copyCycle(cycle: EngineCycle): EngineCycle {
  return { ...cycle, taskIds: [...cycle.taskIds] };
}

export function createAutonomyEngine(options: { cycleIntervalMs?: number } = {}): AutonomyEngine {
  const cycleIntervalMs = options.cycleIntervalMs ?? 0;
  let tasks = new Map<string, StoredTask>();
  let cycles: EngineCycle[] = [];
  let log: ChainedAuditEntry[] = [];
  let cycleCounter = 0;
  let totalCost = 0;

  function appendLog(action: string, taskId: string | null, owner: string | null, evidenceSummary: string | null, now: Date): void {
    const prevHash = log.length === 0 ? GENESIS_PREV_HASH : (log[log.length - 1] as ChainedAuditEntry).entryHash;
    const core: AuditChainCore = {
      timestamp: now.toISOString(),
      actor: "autonomy-engine",
      command: "autonomy-cycle",
      category: "autonomy",
      departments: [],
      owner,
      taskId,
      action,
      stage: null,
      evidenceSummary,
      eventType: null,
      eventId: null,
    };
    const entryHash = hashAuditEntry(prevHash, core);
    log.push({ ...core, prevHash, entryHash });
  }

  function maybeCompleteCycle(now: Date): void {
    const current = cycles[cycles.length - 1];
    if (!current || current.completedAt !== null) return;
    const allTerminal = current.taskIds.every((id) => {
      const task = tasks.get(id);
      return task !== undefined && (task.status === "completed" || task.status === "dead_lettered");
    });
    if (allTerminal) {
      current.completedAt = now.toISOString();
      current.nextCycleDueAt = new Date(now.getTime() + cycleIntervalMs).toISOString();
      appendLog("cycle_completed", null, null, `cycle ${current.id} complete`, now);
    }
  }

  return {
    registerTask(input, now = new Date()) {
      const existing = tasks.get(input.id);
      if (existing) {
        return { registered: false, task: copyTask(existing), reason: "duplicate_id" };
      }
      const idempotencyKey = input.idempotencyKey ?? `idem-${input.id}`;
      for (const task of tasks.values()) {
        if (task.idempotencyKey === idempotencyKey) {
          return { registered: false, task: copyTask(task), reason: "duplicate_idempotency_key" };
        }
      }
      const task: StoredTask = {
        id: input.id,
        title: input.title,
        businessValue: input.businessValue,
        priority: input.priority,
        owner: input.owner,
        status: "pending",
        attempts: 0,
        maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
        idempotencyKey,
        dependencies: [...(input.dependencies ?? [])],
        evidence: null,
        costUsd: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        nextAttemptAt: null,
        lastError: null,
        completedAt: null,
        claimedBy: null,
      };
      tasks.set(task.id, task);
      appendLog("task_registered", task.id, task.owner, task.title, now);
      return { registered: true, task: copyTask(task) };
    },

    claimNext(workerId, now = new Date()) {
      const nowIso = now.toISOString();
      const candidates = [...tasks.values()]
        .filter((task) => task.status === "pending")
        .filter((task) => task.nextAttemptAt === null || task.nextAttemptAt <= nowIso)
        .filter((task) =>
          task.dependencies.every((depId) => tasks.get(depId)?.status === "completed"),
        )
        .sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
      const next = candidates[0];
      if (!next) return null;
      next.status = "claimed";
      next.claimedBy = workerId;
      next.updatedAt = nowIso;
      appendLog("task_claimed", next.id, next.owner, `claimed by ${workerId}`, now);
      return copyTask(next);
    },

    completeTask(taskId, evidence, now = new Date()) {
      const task = tasks.get(taskId);
      if (!task) {
        return { completed: false, task: null, reason: "not_found" };
      }
      if (task.status === "completed") {
        // Duplicate-action protection: an already-completed task is never
        // completed (or re-executed) again.
        return { completed: false, task: copyTask(task), reason: "already_completed" };
      }
      if (task.status !== "claimed" && task.status !== "running") {
        return { completed: false, task: copyTask(task), reason: "not_claimed" };
      }
      const check = validateCompletionEvidence({ taskId, evidence });
      if (!check.valid) {
        return { completed: false, task: copyTask(task), reason: "invalid_evidence", missing: check.missing };
      }
      task.status = "completed";
      task.evidence = {
        ...evidence,
        filesChanged: [...evidence.filesChanged],
        buildResults: evidence.buildResults.map((r) => ({ ...r })),
        verificationInstructions: [...evidence.verificationInstructions],
        executionLogs: evidence.executionLogs ? [...evidence.executionLogs] : undefined,
      };
      task.completedAt = now.toISOString();
      task.updatedAt = now.toISOString();
      task.claimedBy = null;
      task.nextAttemptAt = null;
      // F2 fix (Critic finding, Hour 6, 2026-12-08): clear the stale failure
      // — a task that failed once then succeeded on retry must not keep
      // showing the first failure as its lastError.
      task.lastError = null;
      appendLog("task_completed", task.id, task.owner, `evidence: ${evidence.filesChanged.length} files`, now);
      maybeCompleteCycle(now);
      return { completed: true, task: copyTask(task) };
    },

    failTask(taskId, error, now = new Date()) {
      const task = tasks.get(taskId);
      if (!task) {
        return { failed: false, task: null, reason: "not_found" };
      }
      if (task.status === "completed" || task.status === "dead_lettered") {
        return { failed: false, task: copyTask(task), reason: "already_terminal" };
      }
      if (task.status !== "claimed" && task.status !== "running") {
        return { failed: false, task: copyTask(task), reason: "not_claimed" };
      }
      task.attempts += 1;
      task.lastError = error;
      task.claimedBy = null;
      task.updatedAt = now.toISOString();
      if (task.attempts >= task.maxAttempts) {
        // Bounded retries exhausted: dead-lettered, never retried again.
        task.status = "dead_lettered";
        task.nextAttemptAt = null;
        appendLog("task_dead_lettered", task.id, task.owner, `attempts=${task.attempts}: ${error}`, now);
        maybeCompleteCycle(now);
        return { failed: true, task: copyTask(task), outcome: "dead_lettered" };
      }
      task.status = "pending";
      task.nextAttemptAt = new Date(now.getTime() + RETRY_BACKOFF_MS * task.attempts).toISOString();
      appendLog("task_failed_retry_scheduled", task.id, task.owner, `attempt ${task.attempts}/${task.maxAttempts}: ${error}`, now);
      return { failed: true, task: copyTask(task), outcome: "pending" };
    },

    recordCost(taskId, costUsd) {
      const task = tasks.get(taskId);
      if (!task) return false;
      task.costUsd += costUsd;
      totalCost += costUsd;
      return true;
    },

    totalCostUsd() {
      return totalCost;
    },

    getTask(taskId) {
      const task = tasks.get(taskId);
      return task ? copyTask(task) : null;
    },

    getTasks() {
      return [...tasks.values()].map(copyTask);
    },

    getCycle(cycleId) {
      if (cycleId) {
        const found = cycles.find((c) => c.id === cycleId);
        return found ? copyCycle(found) : null;
      }
      const current = cycles[cycles.length - 1];
      return current ? copyCycle(current) : null;
    },

    getCycles() {
      return cycles.map(copyCycle);
    },

    getLog() {
      return log.map((entry) => ({ ...entry, departments: [...entry.departments] }));
    },

    getState() {
      const counts: Record<EngineTaskStatus, number> = {
        pending: 0,
        claimed: 0,
        running: 0,
        completed: 0,
        failed: 0,
        dead_lettered: 0,
      };
      for (const task of tasks.values()) counts[task.status] += 1;
      const current = cycles[cycles.length - 1];
      return {
        tasks: { ...counts, total: tasks.size },
        cycles: cycles.length,
        currentCycleId: current ? current.id : null,
        totalCostUsd: totalCost,
        logEntries: log.length,
      };
    },

    startNextCycle(now = new Date(), autoStarted = false) {
      const previous = cycles[cycles.length - 1];
      if (previous) {
        if (previous.completedAt === null) return null;
        if (now.toISOString() < previous.nextCycleDueAt) return null;
      }
      cycleCounter += 1;
      const id = `cycle-${String(cycleCounter).padStart(4, "0")}`;
      const pendingIds = [...tasks.values()]
        .filter((task) => task.status === "pending" || task.status === "claimed" || task.status === "running")
        .map((task) => task.id);
      const cycle: EngineCycle = {
        id,
        startedAt: now.toISOString(),
        completedAt: null,
        taskIds: pendingIds,
        nextCycleDueAt: new Date(now.getTime() + cycleIntervalMs).toISOString(),
        autoStarted,
      };
      cycles.push(cycle);
      appendLog("cycle_started", null, null, `cycle ${id} autoStarted=${autoStarted} tasks=${pendingIds.length}`, now);
      if (pendingIds.length === 0) {
        // An empty cycle has nothing to execute: it completes at once so
        // the next cycle can be due, without re-running anything.
        cycle.completedAt = now.toISOString();
        appendLog("cycle_completed", null, null, `cycle ${id} complete (no tasks)`, now);
      }
      return copyCycle(cycle);
    },

    serialize() {
      const state: SerializedState = {
        version: 1,
        tasks: [...tasks.values()].map(copyTask),
        cycles: cycles.map(copyCycle),
        log: log.map((entry) => ({ ...entry, departments: [...entry.departments] })),
        cycleCounter,
        totalCostUsd: totalCost,
      };
      return JSON.stringify(state, null, 2);
    },

    deserialize(serialized) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(serialized) as unknown;
      } catch {
        return false;
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        (parsed as SerializedState).version !== 1 ||
        !Array.isArray((parsed as SerializedState).tasks) ||
        !Array.isArray((parsed as SerializedState).cycles) ||
        !Array.isArray((parsed as SerializedState).log)
      ) {
        return false;
      }
      const state = parsed as SerializedState;
      const restoredTasks = new Map<string, StoredTask>();
      for (const task of state.tasks) {
        if (typeof task.id !== "string") return false;
        restoredTasks.set(task.id, copyTask(task));
      }
      tasks = restoredTasks;
      cycles = state.cycles.map(copyCycle);
      log = state.log.map((entry) => ({ ...entry, departments: [...entry.departments] }));
      cycleCounter = state.cycleCounter;
      totalCost = state.totalCostUsd;
      return true;
    },
  };
}
