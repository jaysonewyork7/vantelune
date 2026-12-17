// Vantelune — persistent store.
//
// Wires the REAL Vantelune Core autonomy engine, milestone registry, audit
// chain, evidence checker, founder-command parser and mission-control
// status derivation into one durable local store. State lives in a single
// JSON file (default data/state.json) and is written atomically
// (tmp file + rename) on every mutation, so a restart restores the exact
// engine state — tasks, cycles, log, milestones, test runs, events,
// audit chain, founder tasks, approvals and executed actions.
//
// The store owns the Mission Control event log (persisted here, with
// original timestamps) and derives task status from those events with
// deriveStatusFromEvents — never from self-reported status.
//
// F10 note (Vantelune Core, low, pre-existing): VERIFY passed the same
// evidence after an attach emitted a second evidence_recorded. This OS
// layer never calls founder-command advanceTaskStage/VERIFY at all —
// completion goes through the engine's completeTask, which validates
// evidence once, and the store emits each Mission Control event
// (evidence_recorded, checks_passed, task_completed) exactly once per
// completion. Already-attached evidence is never passed into a VERIFY
// call, because no VERIFY call exists here.
//
// No deployment, no spending, no external connections, no credentials.
// Consequential actions go through the guard in guard.ts and are
// BLOCKED by default (no approval record exists).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createAutonomyEngine,
  type AutonomyEngine,
  type CompleteTaskResult,
  type EngineCycle,
  type EngineTask,
  type FailTaskResult,
  type RegisterTaskInput,
} from "../../vantelune-core/src/lib/autonomy-engine.js";
import {
  GENESIS_PREV_HASH,
  hashAuditEntry,
  verifyAuditChain,
  type AuditChainCore,
  type ChainedAuditEntry,
  type ChainVerification,
} from "../../vantelune-core/src/lib/audit-chain.js";
import {
  summarizeEvidence,
  type Evidence,
} from "../../vantelune-core/src/lib/evidence.js";
import {
  createTask,
  parseCommand,
  type FounderTask,
  type HandleCommandResult,
  type ParsedCommand,
} from "../../vantelune-core/src/lib/founder-command.js";
import {
  createMilestoneRegistry,
  type Milestone,
  type MilestoneRegistry,
  type RecordTestRunInput,
  type TestRun,
} from "../../vantelune-core/src/lib/milestone-registry.js";
import {
  deriveDirectiveStatusFromEvents,
  type DirectiveStatus,
  type SystemEvent,
  type SystemEventType,
} from "../../vantelune-core/src/lib/mission-control.js";
import { agentsWithPermissions, resolveOwnerSlug, type AgentMission } from "./agents.js";
import {
  attemptConsequentialAction,
  type ApprovalRecord,
  type ConsequentialKind,
  type ExecutedAction,
  type GuardAttempt,
} from "./guard.js";
import {
  prioritizeTasks,
  type Objective,
  type RankedTask,
} from "./priorities.js";
import { buildPlan, type Plan } from "./planning.js";
import { loadFoundation, type Foundation } from "./foundation.js";

/**
 * Vantelune Core foundation provenance, read live from Vantelune Core's state
 * file at startup (F4 fix — no longer a hardcoded snapshot). Task /
 * cycle / cost counts come from the Vantelune Core autonomy engine state.
 * state.json; test counts are the last verified recorded values,
 * always labelled "snapshot — re-verify" with an asOf date. Falls back
 * to the recorded snapshot with stale: true if the file cannot be
 * read — never throws at startup, never fabricates numbers. These are
 * VANTELUNE_CORE's numbers — NOT Vantelune accomplishments: Vantelune
 * starts at 0 tasks / 0 cycles.
 */
export const FOUNDATION: Foundation = loadFoundation();

export interface OsStateFile {
  version: 1;
  agents: AgentMission[];
  engine: unknown;
  registry: unknown;
  events: SystemEvent[];
  eventCounter: number;
  audit: ChainedAuditEntry[];
  founderTasks: FounderTask[];
  founderTaskCounter: number;
  approvals: ApprovalRecord[];
  executedActions: Record<string, ExecutedAction>;
  /** CEO Intelligence objectives (part 01). */
  objectives: Objective[];
  objectiveCounter: number;
  /** Planning Engine plans (part 02). */
  plans: Plan[];
  planCounter: number;
}

export interface AgentLiveStatus {
  agentId: string;
  status: "WORKING" | "IDLE" | "FAILED" | "VERIFIED";
  detail: string;
  tasks: {
    total: number;
    pending: number;
    claimed: number;
    running: number;
    completed: number;
    deadLettered: number;
  };
  /**
   * Independent performance evaluation, computed from real engine task
   * records only. verifiedCompleted counts engine completions (each
   * required valid evidence). successRate is null until the agent has
   * any assigned task. Initially 0 for every agent, honestly.
   */
  performance: {
    assigned: number;
    completed: number;
    verifiedCompleted: number;
    failed: number;
    deadLettered: number;
    successRate: number | null;
  };
}

export interface EngineTaskWithStatus extends EngineTask {
  directiveStatus: DirectiveStatus;
}

export interface OsSummary {
  tasks: { total: number; pending: number; claimed: number; running: number; completed: number; failed: number; deadLettered: number };
  cycles: number;
  currentCycleId: string | null;
  currentCycleCompletedAt: string | null;
  totalCostUsd: number;
  logEntries: number;
  events: number;
  auditEntries: number;
  auditValid: boolean;
  founderTasks: number;
  agents: { total: number; executing: number; blocked: number };
  milestones: { total: number; active: number; proposed: number; achieved: number };
  testRuns: number;
  objectives: number;
  plans: { total: number; active: number; proposed: number };
}

function copyAgent(agent: AgentMission): AgentMission {
  return { ...agent };
}

function freshStateFile(): OsStateFile {
  return {
    version: 1,
    agents: agentsWithPermissions(),
    engine: JSON.parse(
      createAutonomyEngine().serialize(),
    ) as unknown,
    registry: JSON.parse(createMilestoneRegistry().serialize()) as unknown,
    events: [],
    eventCounter: 0,
    audit: [],
    founderTasks: [],
    founderTaskCounter: 0,
    approvals: [],
    executedActions: {},
    objectives: [],
    objectiveCounter: 0,
    plans: [],
    planCounter: 0,
  };
}

function seedMilestones(registry: MilestoneRegistry): void {
  registry.createMilestone({
    title: "Vantelune working locally",
    owner: "Vantelune CEO",
    target:
      "Working local OS: persistent task engine, 18-agent orchestration, audit chain, Founder Command centre, tests green.",
    status: "active",
  });
  registry.createMilestone({
    title: "First complete autonomous operating cycle (10 tasks)",
    owner: "Vantelune CEO",
    target:
      "10 meaningful tasks identified, delegated, executed with evidence and independently verified; next cycle starts automatically.",
    status: "proposed",
  });
  registry.createMilestone({
    title: "First deployed commercial product",
    owner: "Vantelune CEO",
    target:
      "One deployed product, 10 paying business customers, independently verified revenue (requires Founder approval per action).",
    status: "proposed",
  });
}

/**
 * Result of an OS-level task registration. Extends the engine's result
 * with the owner-validation outcome (D1 fix): an unknown owner is
 * rejected with reason "unknown_owner" and task null — no task is
 * created, no cycle is started. An owner submitted as a known alias
 * (e.g. "independent-critic") registers under its resolved registered
 * slug, with submittedOwner/resolvedOwner recording the mapping.
 */
export interface OsRegisterTaskResult {
  registered: boolean;
  /** The registered task, or null when registration was rejected. */
  task: EngineTask | null;
  /** Present when registered is false. */
  reason?: "duplicate_id" | "duplicate_idempotency_key" | "unknown_owner";
  /** Owner string as submitted, when it was rejected or resolved via alias. */
  submittedOwner?: string;
  /** Registered slug the owner resolved to, when an alias was used. */
  resolvedOwner?: string;
}

export interface VanteluneStore {
  dataDir: string;
  statePath: string;
  getAgents(): AgentMission[];
  getAgentLiveStatus(agentId: string): AgentLiveStatus | null;
  getTasks(): EngineTaskWithStatus[];
  getTask(taskId: string): EngineTaskWithStatus | null;
  registerTask(input: RegisterTaskInput, now?: Date): OsRegisterTaskResult;
  claimNext(workerId: string, now?: Date): EngineTask | null;
  completeTask(taskId: string, evidence: Evidence, now?: Date): CompleteTaskResult;
  failTask(taskId: string, error: string, now?: Date): FailTaskResult;
  startCycle(autoStarted: boolean, now?: Date): EngineCycle | null;
  getCycles(): EngineCycle[];
  getCycle(cycleId?: string): EngineCycle | null;
  getEngineSummary(): OsSummary;
  getEvents(): SystemEvent[];
  getEventsForTask(taskId: string): SystemEvent[];
  getAudit(): ChainedAuditEntry[];
  verifyAudit(): ChainVerification;
  verifyEngineLog(): ChainVerification;
  handleCommand(text: unknown): HandleCommandResult;
  getFounderTasks(): FounderTask[];
  attemptConsequential(
    kind: ConsequentialKind,
    idempotencyKey: string,
    detail: string,
  ): GuardAttempt;
  getApprovals(): ApprovalRecord[];
  getExecutedActions(): Record<string, ExecutedAction>;
  getMilestones(): Milestone[];
  getTestRuns(): TestRun[];
  recordTestRun(input: RecordTestRunInput): TestRun;
  createObjective(statement: string, department?: string | null): Objective;
  getObjectives(): Objective[];
  getPriorities(): { objectives: Objective[]; ranked: RankedTask[] };
  createPlan(commandText: string, now?: Date): Plan | { kind: "clarification"; question: string };
  getPlans(): Plan[];
  save(): void;
}

export function createStore(dataDir: string): VanteluneStore {
  mkdirSync(dataDir, { recursive: true });
  const statePath = join(dataDir, "state.json");

  const engine: AutonomyEngine = createAutonomyEngine({ cycleIntervalMs: 0 });
  const registry: MilestoneRegistry = createMilestoneRegistry();
  let state: OsStateFile;

  if (existsSync(statePath)) {
    const parsed = JSON.parse(readFileSync(statePath, "utf-8")) as OsStateFile;
    if (parsed.version !== 1 || !Array.isArray(parsed.agents) || !Array.isArray(parsed.events)) {
      throw new Error(`corrupt Vantelune state file: ${statePath}`);
    }
    if (!engine.deserialize(JSON.stringify(parsed.engine))) {
      throw new Error(`corrupt autonomy engine state in ${statePath}`);
    }
    if (!registry.deserialize(JSON.stringify(parsed.registry))) {
      throw new Error(`corrupt milestone registry state in ${statePath}`);
    }
    // Backfill fields added after the seed was written: agents gain
    // their least-privilege permissions; objectives/plans default empty.
    state = parsed;
    state.agents = agentsWithPermissions().map((seedAgent) => {
      const stored = parsed.agents.find((a) => a.id === seedAgent.id);
      if (!stored) return { ...seedAgent };
      return {
        ...stored,
        permissions:
          stored.permissions && stored.permissions.length > 0
            ? [...stored.permissions]
            : [...(seedAgent.permissions ?? [])],
      };
    });
    state.objectives = Array.isArray(parsed.objectives) ? parsed.objectives : [];
    state.objectiveCounter = typeof parsed.objectiveCounter === "number" ? parsed.objectiveCounter : state.objectives.length;
    state.plans = Array.isArray(parsed.plans) ? parsed.plans : [];
    state.planCounter = typeof parsed.planCounter === "number" ? parsed.planCounter : state.plans.length;
  } else {
    state = freshStateFile();
    seedMilestones(registry);
    state.registry = JSON.parse(registry.serialize()) as unknown;
  }

  let events: SystemEvent[] = state.events.map((event) => ({ ...event }));
  let eventCounter = state.eventCounter;
  let lastEventTimestamp = events.length > 0 ? (events[events.length - 1] as SystemEvent).timestamp : "";
  let audit: ChainedAuditEntry[] = state.audit.map((entry) => ({
    ...entry,
    departments: [...entry.departments],
  }));
  let founderTasks: FounderTask[] = state.founderTasks.map((task) => ({
    ...task,
    departments: [...task.departments],
    acceptanceCriteria: [...task.acceptanceCriteria],
    workflow: task.workflow.map((w) => ({ ...w })),
    evidence_references: [...task.evidence_references],
  }));
  let founderTaskCounter = state.founderTaskCounter;
  let objectives: Objective[] = state.objectives.map((objective) => ({ ...objective }));
  let objectiveCounter = state.objectiveCounter;
  let plans: Plan[] = state.plans.map((plan) => ({
    ...plan,
    steps: plan.steps.map((step) => ({ ...step })),
  }));
  let planCounter = state.planCounter;

  function persist(): void {
    state.engine = JSON.parse(engine.serialize()) as unknown;
    state.registry = JSON.parse(registry.serialize()) as unknown;
    state.events = events.map((event) => ({ ...event }));
    state.eventCounter = eventCounter;
    state.audit = audit.map((entry) => ({ ...entry, departments: [...entry.departments] }));
    state.founderTasks = founderTasks.map((task) => ({
      ...task,
      departments: [...task.departments],
      acceptanceCriteria: [...task.acceptanceCriteria],
      workflow: task.workflow.map((w) => ({ ...w })),
      evidence_references: [...task.evidence_references],
    }));
    state.founderTaskCounter = founderTaskCounter;
    state.objectives = objectives.map((objective) => ({ ...objective }));
    state.objectiveCounter = objectiveCounter;
    state.plans = plans.map((plan) => ({
      ...plan,
      steps: plan.steps.map((step) => ({ ...step })),
    }));
    state.planCounter = planCounter;
    const tmpPath = `${statePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", "utf-8");
    renameSync(tmpPath, statePath);
  }

  function appendEvent(taskId: string | null, type: SystemEventType, detail: string): SystemEvent {
    eventCounter += 1;
    let timestamp = new Date().toISOString();
    if (timestamp < lastEventTimestamp) timestamp = lastEventTimestamp;
    lastEventTimestamp = timestamp;
    const event: SystemEvent = {
      id: `ev-${String(eventCounter).padStart(4, "0")}`,
      timestamp,
      taskId,
      type,
      detail,
    };
    events.push(event);
    return { ...event };
  }

  function appendAudit(
    action: string,
    options: {
      taskId?: string | null;
      owner?: string | null;
      evidenceSummary?: string | null;
      command?: string;
      eventType?: SystemEventType | null;
      eventId?: string | null;
    } = {},
  ): ChainedAuditEntry {
    const prevHash = audit.length === 0 ? GENESIS_PREV_HASH : (audit[audit.length - 1] as ChainedAuditEntry).entryHash;
    const core: AuditChainCore = {
      timestamp: new Date().toISOString(),
      actor: "vantelune",
      command: options.command ?? `os:${action}`,
      category: null,
      departments: [],
      owner: options.owner ?? null,
      taskId: options.taskId ?? null,
      action,
      stage: null,
      evidenceSummary: options.evidenceSummary ?? null,
      eventType: options.eventType ?? null,
      eventId: options.eventId ?? null,
    };
    const entry: ChainedAuditEntry = {
      ...core,
      prevHash,
      entryHash: hashAuditEntry(prevHash, core),
    };
    audit.push(entry);
    return { ...entry, departments: [...entry.departments] };
  }

  /** Start the next cycle automatically when the previous one completed and work remains. */
  function maybeAutoStartCycle(now: Date): EngineCycle | null {
    const current = engine.getCycle();
    if (!current || current.completedAt === null) return null;
    const hasWork = engine
      .getTasks()
      .some((task) => task.status === "pending" || task.status === "claimed" || task.status === "running");
    if (!hasWork) return null;
    const cycle = engine.startNextCycle(now, true);
    if (cycle) {
      appendAudit("cycle_started", {
        evidenceSummary: `cycle ${cycle.id} autoStarted=true tasks=${cycle.taskIds.length}`,
        command: "engine:auto-next-cycle",
      });
    }
    return cycle;
  }

  function withStatus(task: EngineTask): EngineTaskWithStatus {
    return {
      ...task,
      directiveStatus: deriveDirectiveStatusFromEvents(events, task.id),
    };
  }

  return {
    dataDir,
    statePath,

    getAgents() {
      return state.agents.map(copyAgent);
    },

    getAgentLiveStatus(agentId) {
      const agent = state.agents.find((a) => a.id === agentId || a.slug === agentId);
      if (!agent) return null;
      const owned = engine.getTasks().filter((task) => task.owner === agent.slug);
      const counts = {
        total: owned.length,
        pending: owned.filter((t) => t.status === "pending").length,
        claimed: owned.filter((t) => t.status === "claimed").length,
        running: owned.filter((t) => t.status === "running").length,
        completed: owned.filter((t) => t.status === "completed").length,
        deadLettered: owned.filter((t) => t.status === "dead_lettered").length,
      };
      let status: AgentLiveStatus["status"];
      let detail: string;
      if (counts.claimed + counts.running > 0) {
        status = "WORKING";
        detail = `${counts.claimed + counts.running} task(s) in progress, ${counts.completed} completed, ${counts.pending} queued.`;
      } else if (counts.deadLettered > 0) {
        status = "FAILED";
        detail = `${counts.deadLettered} task(s) dead-lettered (bounded retries exhausted) — needs attention. ${counts.completed} completed, ${counts.pending} queued.`;
      } else if (counts.pending > 0) {
        status = "IDLE";
        detail = `${counts.pending} task(s) queued, none in progress. ${counts.completed} completed.`;
      } else if (counts.completed > 0) {
        status = "VERIFIED";
        detail = `${counts.completed} task(s) completed with verified evidence, none outstanding.`;
      } else {
        status = "IDLE";
        detail = "No tasks assigned yet in Vantelune.";
      }
      // Independent performance evaluation from real task records only.
      // Engine completions are evidence-gated, so completed ==
      // verifiedCompleted. Failed counts dead-lettered tasks (bounded
      // retries exhausted). No side-chat claim is counted here.
      const performance = {
        assigned: counts.total,
        completed: counts.completed,
        verifiedCompleted: counts.completed,
        failed: counts.deadLettered,
        deadLettered: counts.deadLettered,
        successRate: counts.total > 0 ? counts.completed / counts.total : null,
      };
      return { agentId: agent.id, status, detail, tasks: counts, performance };
    },

    getTasks() {
      return engine.getTasks().map(withStatus);
    },

    getTask(taskId) {
      const task = engine.getTask(taskId);
      return task ? withStatus(task) : null;
    },

    registerTask(input, now = new Date()): OsRegisterTaskResult {
      // D1 owner validation: the owner must resolve to a registered
      // agent slug (or a known alias of one). Unknown owners are
      // rejected before the engine sees the input — no task is created,
      // no event is emitted, no cycle is started. The rejection is
      // recorded in the audit chain (same pattern as rejected
      // completions/failures) so a refused registration is evidence,
      // not a silent drop.
      const resolved = resolveOwnerSlug(input.owner);
      if (resolved === null) {
        appendAudit("task_register_rejected", {
          owner: input.owner,
          evidenceSummary: `unknown owner '${input.owner}' — not a registered agent slug; task ${input.id} not created`,
          command: "api:register-task",
        });
        persist();
        return { registered: false, task: null, reason: "unknown_owner", submittedOwner: input.owner };
      }
      const aliased = resolved !== input.owner;
      const result = engine.registerTask({ ...input, owner: resolved }, now);
      if (result.registered) {
        const ownerNote = aliased ? ` (owner '${input.owner}' resolved to '${resolved}')` : "";
        appendEvent(result.task.id, "task_created", `Task ${result.task.id} registered: ${result.task.title}${ownerNote}`);
        appendAudit("task_registered", {
          taskId: result.task.id,
          owner: result.task.owner,
          evidenceSummary: `${result.task.title}${ownerNote}`,
          command: "api:register-task",
        });
        // First cycle: start it on the first registration (human-initiated,
        // so autoStarted=false). Later cycles start automatically via
        // maybeAutoStartCycle when a cycle completes with work remaining.
        if (engine.getCycles().length === 0) {
          const cycle = engine.startNextCycle(now, false);
          if (cycle) {
            appendAudit("cycle_started", {
              evidenceSummary: `cycle ${cycle.id} autoStarted=false tasks=${cycle.taskIds.length}`,
              command: "engine:first-cycle",
            });
          }
        }
        persist();
        return aliased ? { ...result, submittedOwner: input.owner, resolvedOwner: resolved } : result;
      }
      return result;
    },

    claimNext(workerId, now = new Date()) {
      const task = engine.claimNext(workerId, now);
      if (task) {
        appendEvent(task.id, "task_assigned", `Task ${task.id} claimed by ${workerId}`);
        appendAudit("task_claimed", {
          taskId: task.id,
          owner: task.owner,
          evidenceSummary: `claimed by ${workerId}`,
          command: "api:claim-task",
        });
        persist();
      }
      return task;
    },

    completeTask(taskId, evidence, now = new Date()) {
      const result = engine.completeTask(taskId, evidence, now);
      if (!result.completed) {
        appendAudit("task_complete_rejected", {
          taskId,
          owner: result.task?.owner ?? null,
          evidenceSummary: result.reason
            ? `${result.reason}${result.missing ? `: ${result.missing.join("; ")}` : ""}`
            : "rejected",
          command: "api:complete-task",
        });
        persist();
        return result;
      }
      const task = result.task as EngineTask;
      const summary = summarizeEvidence(evidence);
      // Each Mission Control event is a distinct fact, emitted exactly
      // once per completion — never a re-emit of already-attached
      // evidence (F10 avoidance: no VERIFY call exists in this layer).
      appendEvent(taskId, "evidence_recorded", `Evidence attached to ${taskId}: ${summary}`);
      appendEvent(taskId, "checks_passed", `Verification checks passed for ${taskId}`);
      appendEvent(taskId, "task_completed", `Task ${taskId} completed with evidence`);
      appendAudit("task_completed", {
        taskId,
        owner: task.owner,
        evidenceSummary: summary,
        command: "api:complete-task",
      });
      maybeAutoStartCycle(now);
      persist();
      return result;
    },

    failTask(taskId, error, now = new Date()) {
      const result = engine.failTask(taskId, error, now);
      if (!result.failed) {
        appendAudit("task_fail_rejected", {
          taskId,
          owner: result.task?.owner ?? null,
          evidenceSummary: result.reason ?? "rejected",
          command: "api:fail-task",
        });
        persist();
        return result;
      }
      const task = result.task as EngineTask;
      appendEvent(taskId, "task_failed", `Task ${taskId} failed: ${error} (attempt ${task.attempts}/${task.maxAttempts})`);
      appendAudit(result.outcome === "dead_lettered" ? "task_dead_lettered" : "task_failed", {
        taskId,
        owner: task.owner,
        evidenceSummary: `attempt ${task.attempts}/${task.maxAttempts}: ${error}`,
        command: "api:fail-task",
      });
      maybeAutoStartCycle(now);
      persist();
      return result;
    },

    startCycle(autoStarted, now = new Date()) {
      const cycle = engine.startNextCycle(now, autoStarted);
      if (cycle) {
        appendAudit("cycle_started", {
          evidenceSummary: `cycle ${cycle.id} autoStarted=${autoStarted} tasks=${cycle.taskIds.length}`,
          command: "api:start-cycle",
        });
        persist();
      }
      return cycle;
    },

    getCycles() {
      return engine.getCycles();
    },

    getCycle(cycleId) {
      return engine.getCycle(cycleId);
    },

    getEngineSummary(): OsSummary {
      const engineState = engine.getState();
      const current = engine.getCycle();
      const milestones = registry.listMilestones();
      return {
        tasks: {
          total: engineState.tasks.total,
          pending: engineState.tasks.pending,
          claimed: engineState.tasks.claimed,
          running: engineState.tasks.running,
          completed: engineState.tasks.completed,
          failed: engineState.tasks.failed,
          deadLettered: engineState.tasks.dead_lettered,
        },
        cycles: engineState.cycles,
        currentCycleId: engineState.currentCycleId,
        currentCycleCompletedAt: current ? current.completedAt : null,
        totalCostUsd: engineState.totalCostUsd,
        logEntries: engineState.logEntries,
        events: events.length,
        auditEntries: audit.length,
        auditValid: verifyAuditChain(audit).valid,
        founderTasks: founderTasks.length,
        agents: {
          total: state.agents.length,
          executing: state.agents.filter((a) => a.missionStatus === "executing").length,
          blocked: state.agents.filter((a) => a.missionStatus === "blocked").length,
        },
        milestones: {
          total: milestones.length,
          active: milestones.filter((m) => m.status === "active").length,
          proposed: milestones.filter((m) => m.status === "proposed").length,
          achieved: milestones.filter((m) => m.status === "achieved").length,
        },
        testRuns: registry.listTestRuns().length,
        objectives: objectives.length,
        plans: {
          total: plans.length,
          active: plans.filter((p) => p.status === "active").length,
          proposed: plans.filter((p) => p.status === "proposed").length,
        },
      };
    },

    getEvents() {
      return events.map((event) => ({ ...event }));
    },

    getEventsForTask(taskId) {
      return events.filter((event) => event.taskId === taskId).map((event) => ({ ...event }));
    },

    getAudit() {
      return audit.map((entry) => ({ ...entry, departments: [...entry.departments] }));
    },

    verifyAudit() {
      return verifyAuditChain(audit);
    },

    verifyEngineLog() {
      return verifyAuditChain(engine.getLog());
    },

    handleCommand(text) {
      const result = parseCommand(text);
      appendAudit("command_parsed", {
        evidenceSummary:
          result.kind === "parsed"
            ? `${result.category} → ${result.owner}`
            : result.question,
        command: "api:founder-command",
      });
      if (result.kind === "clarification") {
        persist();
        return result;
      }
      founderTaskCounter += 1;
      const task = createTask(result as ParsedCommand, founderTaskCounter);
      founderTasks.push(task);
      appendEvent(task.id, "task_created", `Proposed task ${task.id} created from Founder command: ${task.title}`);
      appendAudit("task_created", {
        taskId: task.id,
        owner: task.owner,
        evidenceSummary: `${task.category} — ${task.title} (proposed only; Founder approval required${task.approvalGate ? "" : " where gated"})`,
        command: "api:founder-command",
      });
      persist();
      return { kind: "task", parsed: result as ParsedCommand, task };
    },

    getFounderTasks() {
      return founderTasks.map((task) => ({
        ...task,
        departments: [...task.departments],
        acceptanceCriteria: [...task.acceptanceCriteria],
        workflow: task.workflow.map((w) => ({ ...w })),
        evidence_references: [...task.evidence_references],
      }));
    },

    attemptConsequential(kind, idempotencyKey, detail) {
      const outcome = attemptConsequentialAction({
        kind,
        idempotencyKey,
        detail,
        approvals: state.approvals,
        executedActions: state.executedActions,
      });
      if (outcome.executedRecord) {
        state.executedActions[outcome.executedRecord.idempotencyKey] = outcome.executedRecord;
      }
      appendAudit(
        outcome.attempt.executed
          ? "consequential_executed"
          : outcome.attempt.duplicate
            ? "consequential_duplicate_refused"
            : "consequential_blocked",
        {
          evidenceSummary: `${kind} key=${idempotencyKey}: ${outcome.attempt.message}`,
          command: "api:consequential",
        },
      );
      persist();
      return outcome.attempt;
    },

    getApprovals() {
      return state.approvals.map((record) => ({ ...record }));
    },

    getExecutedActions() {
      return { ...state.executedActions };
    },

    getMilestones() {
      return registry.listMilestones();
    },

    getTestRuns() {
      return registry.listTestRuns();
    },

    recordTestRun(input) {
      const run = registry.recordTestRun(input);
      appendAudit("test_run_recorded", {
        evidenceSummary: `${input.command} exit=${input.exitCode} pass=${input.passed} fail=${input.failed} ${input.durationMs}ms`,
        command: "script:record-test-run",
      });
      persist();
      return run;
    },

    // --- CEO Intelligence (part 01): objectives in, prioritised list out. ---
    createObjective(statement, department = null) {
      objectiveCounter += 1;
      const objective: Objective = {
        id: `obj-${String(objectiveCounter).padStart(4, "0")}`,
        statement: statement.trim(),
        department: department?.trim() ? department.trim() : null,
        createdAt: new Date().toISOString(),
      };
      objectives.push(objective);
      appendAudit("objective_recorded", {
        evidenceSummary: `${objective.id}: ${objective.statement}`,
        command: "api:create-objective",
      });
      persist();
      return { ...objective };
    },

    getObjectives() {
      return objectives.map((objective) => ({ ...objective }));
    },

    getPriorities() {
      const all = engine.getTasks();
      // Dependency completion comes from the real engine task records:
      // only tasks the engine itself marks completed count as done.
      const completed = new Set(
        all.filter((task) => task.status === "completed").map((task) => task.id),
      );
      const open = all.filter(
        (task) => task.status === "pending" || task.status === "claimed" || task.status === "running",
      );
      const ownerDepartment = (ownerSlug: string): string | null => {
        const agent = state.agents.find((a) => a.slug === ownerSlug);
        return agent ? agent.department : null;
      };
      return {
        objectives: objectives.map((objective) => ({ ...objective })),
        ranked: prioritizeTasks(open, objectives, ownerDepartment, completed),
      };
    },

    // --- Planning Engine (part 02): command in, finite gated steps out. ---
    createPlan(commandText, now = new Date()) {
      const parsed = parseCommand(commandText);
      if (parsed.kind === "clarification") {
        appendAudit("command_parsed", {
          evidenceSummary: parsed.question,
          command: "api:create-plan",
        });
        persist();
        return { kind: "clarification", question: parsed.question };
      }
      planCounter += 1;
      const plan = buildPlan(parsed, planCounter);
      if (plan.approvalRequired) {
        // Gated plan: proposed only. Steps are NOT registered as engine
        // tasks until the Founder approves — the plan is the gate.
        plans.push(plan);
        appendAudit("plan_proposed", {
          evidenceSummary: `${plan.id} (${plan.category}) proposed — Founder approval required; ${plan.steps.length} steps, none registered`,
          command: "api:create-plan",
        });
        persist();
        return { ...plan, steps: plan.steps.map((step) => ({ ...step })) };
      }
      // Non-gated plan: register each step as an engine task, chained
      // step-to-step by dependency. First registration may start cycle-0001.
      // D1 owner validation: every step owner must resolve to a registered
      // agent slug. If any step cannot resolve, the whole plan is refused
      // before anything is registered — a half-registered plan would leave
      // orphaned steps under a nonexistent owner. All current templates
      // use registered slugs, so this is a guard for future templates.
      const resolvedOwners = plan.steps.map((step) => resolveOwnerSlug(step.owner));
      const badStepIndex = resolvedOwners.findIndex((owner) => owner === null);
      if (badStepIndex !== -1) {
        const badStep = plan.steps[badStepIndex] as (typeof plan.steps)[number];
        appendAudit("plan_register_rejected", {
          evidenceSummary: `${plan.id} (${plan.category}) refused — step ${badStep.stepId} owner '${badStep.owner}' is not a registered agent slug; no steps registered`,
          command: "api:create-plan",
        });
        persist();
        return {
          kind: "clarification",
          question: `Plan ${plan.id} cannot be created: step "${badStep.title}" is owned by '${badStep.owner}', which is not a registered agent. Which registered agent should own it?`,
        };
      }
      plan.status = "active";
      let previousTaskId: string | null = null;
      for (let index = 0; index < plan.steps.length; index++) {
        const step = plan.steps[index] as (typeof plan.steps)[number];
        // Guarded above: every step owner resolved to a registered slug.
        const resolvedOwner = resolvedOwners[index] as string;
        const ownerNote = resolvedOwner !== step.owner ? ` (owner '${step.owner}' resolved to '${resolvedOwner}')` : "";
        const result = engine.registerTask(
          {
            id: step.stepId,
            title: step.title,
            businessValue: `Plan ${plan.id}: ${step.verificationCriteria}`,
            priority: index + 1,
            owner: resolvedOwner,
            idempotencyKey: `idem-${step.stepId}`,
            dependencies: previousTaskId ? [previousTaskId] : [],
          },
          now,
        );
        if (result.registered) {
          step.taskId = result.task.id;
          previousTaskId = result.task.id;
          appendEvent(result.task.id, "task_created", `Plan step ${step.stepId} registered: ${step.title}${ownerNote}`);
          appendAudit("task_registered", {
            taskId: result.task.id,
            owner: result.task.owner,
            evidenceSummary: `plan ${plan.id} step ${index + 1}/${plan.steps.length}: ${step.title}${ownerNote}`,
            command: "api:create-plan",
          });
          if (engine.getCycles().length === 0) {
            const cycle = engine.startNextCycle(now, false);
            if (cycle) {
              appendAudit("cycle_started", {
                evidenceSummary: `cycle ${cycle.id} autoStarted=false tasks=${cycle.taskIds.length}`,
                command: "engine:first-cycle",
              });
            }
          }
        }
      }
      plans.push(plan);
      appendAudit("plan_created", {
        evidenceSummary: `${plan.id} (${plan.category}) active — ${plan.steps.length} steps registered as engine tasks`,
        command: "api:create-plan",
      });
      persist();
      return { ...plan, steps: plan.steps.map((step) => ({ ...step })) };
    },

    getPlans() {
      return plans.map((plan) => ({
        ...plan,
        steps: plan.steps.map((step) => ({ ...step })),
      }));
    },

    save() {
      persist();
    },
  };
}
