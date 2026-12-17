// Founder Command — smallest working slice (local only).
//
// Parses a Founder command string into a category, departments and a single
// named owner, and builds a task record that is ALWAYS status 'proposed'.
// This module never executes, sends, publishes, buys, deploys, or approves
// anything: every task waits for Jayson (Founder, final authority) to
// approve it. Superintelligence-grade orchestration language only — never
// a claim of superintelligence or AGI. The $10T ambition is a long-term
// valuation direction, not a guarantee; "99.9% AI-built" is an aspiration,
// not a measured result.
//
// Pure apart from two local, dependency-free modules (evidence + mission
// control): no provider calls, no fetch, no secrets, no filesystem, no D1.
// The audit log is an append-only IN-MEMORY list owned by a store created
// with createFounderCommandStore(). Enforcement of the Vantelune Universal
// Leadership & Execution Directive is by code, not by prompt alone:
// every task carries the THINK → PLAN → EXECUTE → VERIFY → IMPROVE →
// REPORT workflow, VERIFY requires valid evidence (see evidence.ts), and
// every command/task transition emits a system event to the Mission
// Control log (see mission-control.ts) so status is derived from events,
// never from self-reported status alone.

import { validateCompletionEvidence, type Evidence } from "./evidence.js";
import {
  GENESIS_PREV_HASH,
  hashAuditEntry,
  verifyAuditChain,
  type ChainVerification,
} from "./audit-chain.js";
import {
  createMissionControlLog,
  type AgentStatus,
  type DirectiveStatus,
  type MissionControlLog,
  type SystemEvent,
  type SystemEventType,
} from "./mission-control.js";
//   NEXT STEP (requires a migration + Jayson's approval, NOT done here):
//   persist the audit log and tasks durably in D1 instead of memory.
//
// Founder Command spec implementation.
// The 18 roles this module may assign as owner are the existing staff:
// Vantelune Core Coordinator, Researcher, Drafter, Planner, Support,
// Meeting Notes, Analyst; Goal Orchestrator, Health & Wellbeing,
// Relationships, Finance, Career, Interests, Productivity; Something Else
// (dynamic route only — never assigned as an owner); Vantelune CEO,
// Board Member — Chair & Governance, Board Member — Growth & Market Cap.

export const COMMAND_CATEGORIES = [
  "BUILD",
  "RESEARCH",
  "GROW",
  "OPERATE",
  "ANALYZE",
  "IMPROVE",
  "AUDIT",
  "REPORT",
  "CONTROL",
] as const;

export type CommandCategory = (typeof COMMAND_CATEGORIES)[number];

export const DEPARTMENTS = [
  "Executive",
  "Software Engineering",
  "AI Research and Intelligence",
  "Product and Innovation",
  "Marketing and Growth",
  "Sales and Business Development",
  "Customer Experience",
  "Finance and Operations",
  "Security and Governance",
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export type Confidence = "high" | "low";

/** A successfully parsed command. `owner` is always a named role, never null. */
export interface ParsedCommand {
  kind: "parsed";
  command: string;
  category: CommandCategory;
  /** 'high' when an explicit category keyword matched, 'low' for a weak hint. */
  confidence: Confidence;
  departments: Department[];
  owner: string;
}

/** Returned instead of a guess when no category can be identified. */
export interface ClarificationRequest {
  kind: "clarification";
  command: string;
  category: null;
  confidence: "low";
  departments: [];
  owner: null;
  /** Exactly one question. */
  question: string;
}

export type ParseResult = ParsedCommand | ClarificationRequest;

/** Universal execution cycle (Directive §6), in order. THINK is recorded at task creation. */
export const WORKFLOW_STAGES = ["THINK", "PLAN", "EXECUTE", "VERIFY", "IMPROVE", "REPORT"] as const;

export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export interface WorkflowStageRecord {
  stage: WorkflowStage;
  timestamp: string;
  note?: string;
}

export type TaskStatus = "proposed" | "verified_complete";

/** Verification state of a task, separate from its workflow status. */
export type VerificationStatus = "pending" | "verified" | "rejected";

/** Lowercase hyphen slug (e.g. "Vantelune Core Coordinator" -> "vantelune-core-coordinator"). */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface FounderTask {
  id: string;
  title: string;
  category: CommandCategory;
  departments: Department[];
  owner: string;
  /**
   * 'proposed' at creation. Becomes 'verified_complete' only when the task
   * advances through VERIFY with valid evidence attached (see
   * advanceTaskStage) — a claim alone never completes a task. This module
   * never creates an executed/approved task and never approves anything.
   */
  status: TaskStatus;
  /** True for consequential categories (BUILD / CONTROL / GROW). */
  approvalGate: boolean;
  /** 'founder' when approvalGate is true, 'none' otherwise. */
  approvalGateName: "founder" | "none";
  acceptanceCriteria: string[];
  createdAt: string;
  /** The verbatim Founder command that created the task. */
  commandRef: string;
  /** THINK → PLAN → EXECUTE → VERIFY → IMPROVE → REPORT, with timestamps. Starts with THINK. */
  workflow: WorkflowStageRecord[];
  /** Completion evidence, or null until attached. VERIFY requires valid evidence. */
  evidence: Evidence | null;

  // --- Central task record, Directive §4 (Priority 2). Fields that are
  // genuinely unavailable are null, never fabricated: repository and
  // commit_sha are null because Vantelune Core is local-only and not a git
  // repo (git status exits 128); milestone_id and test_run_id are null
  // because no milestone system or test-run registry exists yet. ---
  /** Same as `id` (Directive §4 field name). */
  task_id: string;
  /** Slug of the owning role (e.g. "vantelune-core-coordinator"). */
  agent_id: string;
  /** Slug of the primary (first) department. */
  department_id: string;
  /** Null: no milestone system exists yet. */
  milestone_id: string | null;
  /** Set when the task advances to EXECUTE; null until then. */
  started_at: string | null;
  /** Set when the task is verified complete; null until then. */
  completed_at: string | null;
  /** Null: local only, not a git repo — never fabricated. */
  repository: string | null;
  /** Null: no git repo, so no commit exists — never fabricated. */
  commit_sha: string | null;
  /** Null: no test-run registry exists yet. */
  test_run_id: string | null;
  /** "pending" at creation, "verified" on VERIFY success, "rejected" on a failed VERIFY. */
  verification_status: VerificationStatus;
  /** Human-readable blocker, or null when nothing blocks the task. */
  blocker: string | null;
  /** Same as `approvalGate` (Directive §4 field name). */
  approval_required: boolean;
  /** File paths from attached evidence; empty until evidence is attached. */
  evidence_references: string[];
  /** Idempotency key: unique per task, stable across reads. */
  idempotency_key: string;
  /** Record version: starts at 1, +1 on every stored mutation. */
  version: number;
  /** Same as `createdAt` (Directive §4 field name). */
  created_at: string;
}

export type AuditAction =
  | "parsed"
  | "task_created"
  | "clarification_requested"
  | "stage_advanced"
  | "evidence_attached"
  | "task_verified_complete"
  | "verify_rejected";

export interface AuditEntry {
  timestamp: string;
  actor: "founder";
  command: string;
  category: CommandCategory | null;
  departments: Department[];
  owner: string | null;
  taskId: string | null;
  action: AuditAction;
  /** Workflow stage this entry relates to, if any. */
  stage: WorkflowStage | null;
  /** Short evidence summary (file/check counts), if evidence was attached. */
  evidenceSummary: string | null;
  /** Mission Control system event emitted alongside this entry, if any. */
  eventType: SystemEventType | null;
  eventId: string | null;
  /** Tamper-evident chain (Directive §14): hash of the previous entry. */
  prevHash: string;
  /** Tamper-evident chain: SHA-256 of prevHash + this entry's core fields. */
  entryHash: string;
}

// ---------------------------------------------------------------------------
// Classification rules (documented here and in code — keyword/intent rules,
// first match wins within each tier; strong keywords beat weak ones).
//
// Priority order (a command can contain several verbs; the order below is
// the tie-break, e.g. "audit the latest development" is AUDIT, not BUILD,
// and "set up Stripe" is GROW, not BUILD):
//   1. CONTROL — pause / resume / cancel / reprioritize / stop / hold / freeze
//   2. AUDIT   — audit
//   3. GROW    — stripe / payments / revenue / monetization / pricing / growth
//   4. BUILD   — build / create / make / develop / implement
//   5. RESEARCH— research / investigate / verify / compare / look into / find out
//   6. ANALYZE — analyze / analyse
//   7. IMPROVE — improve / refine / optimize
//   8. REPORT  — report / summary / status (as a requested report)
//   9. OPERATE — schedule / coordinate / track / reassign / prepare for / manage
// Weak (low-confidence) hints, checked only if no strong keyword matched,
// in the same order: launch / go-to-market (GROW), status / history (REPORT),
// risks / bottleneck (ANALYZE), "better" (IMPROVE), check (AUDIT).
// If neither tier matches, the result is a clarification request — the
// module never invents a consequential action from an unrecognized command.
// ---------------------------------------------------------------------------

interface CategoryRule {
  category: CommandCategory;
  strong: RegExp[];
  weak: RegExp[];
}

const wb = (pattern: string): RegExp => new RegExp(`\\b${pattern}\\b`, "i");

const CATEGORY_RULES: CategoryRule[] = [
  {
    category: "CONTROL",
    strong: [
      wb("pause"), wb("paused"), wb("pausing"),
      wb("resume"), wb("resuming"),
      wb("cancel"), wb("cancelling"), wb("canceling"),
      wb("reprioritise"), wb("reprioritize"), wb("reprioritised"), wb("reprioritized"),
      wb("stop"), wb("stopping"),
      wb("hold"), wb("freeze"), wb("freezing"),
    ],
    weak: [],
  },
  {
    category: "AUDIT",
    strong: [wb("audit"), wb("auditing"), wb("audited")],
    weak: [wb("check")],
  },
  {
    category: "GROW",
    strong: [
      wb("stripe"), wb("payments?"), wb("revenue"), wb("monetis(e|ation)"),
      wb("pricing"), wb("growth"), wb("go-to-market"), wb("monetize"), wb("monetise"),
    ],
    weak: [wb("launch"), wb("users")],
  },
  {
    category: "BUILD",
    strong: [
      wb("build"), wb("building"),
      wb("create"), wb("creating"),
      wb("make"), wb("making"),
      wb("develop"), wb("developing"),
      wb("implement"), wb("implementing"),
    ],
    weak: [],
  },
  {
    category: "RESEARCH",
    strong: [
      wb("research"), wb("researching"),
      wb("investigate"), wb("investigating"),
      wb("verify"), wb("verifying"),
      wb("compare"), wb("comparing"),
      /look into/i, /find out/i, wb("competitive"),
    ],
    weak: [],
  },
  {
    category: "ANALYZE",
    strong: [wb("analyz(e|ing|ed)"), wb("analys(e|ing|ed)")],
    weak: [wb("risks?"), wb("bottleneck")],
  },
  {
    category: "IMPROVE",
    strong: [
      wb("improve"), wb("improving"), wb("improvement"),
      wb("refine"), wb("refining"),
      wb("optimiz(e|ing)"), wb("optimis(e|ing)"),
    ],
    weak: [wb("better")],
  },
  {
    category: "REPORT",
    strong: [
      wb("report"), wb("reporting"),
      wb("summary"), wb("summarise"), wb("summarize"),
      /give me a status/i, /show me/i,
    ],
    weak: [wb("status"), wb("history")],
  },
  {
    category: "OPERATE",
    strong: [
      wb("schedule"), wb("scheduling"),
      wb("coordinate"), wb("coordinating"),
      wb("track"), wb("tracking"),
      wb("reassign"), wb("reassigning"),
      /prepare for/i,
      wb("manage"), wb("managing"),
      wb("operate"), wb("operating"),
      wb("organize"), wb("organise"), wb("organizing"), wb("organising"),
    ],
    weak: [],
  },
];

// ---------------------------------------------------------------------------
// Department identification.
// Keyword -> department. "all departments" (or "all teams") maps to every
// department. "vantelune-core" / "product" map to Product and Innovation +
// Software Engineering; "audit" maps to Security and Governance.
// When no keyword matches, the category default below is used so a parsed
// command always has at least one department.
// ---------------------------------------------------------------------------

const DEPARTMENT_KEYWORDS: Array<{ department: Department; patterns: RegExp[] }> = [
  {
    department: "Executive",
    patterns: [wb("ceo"), wb("board"), wb("company"), wb("founder"), wb("executive"), /all departments/i, /all teams/i],
  },
  {
    department: "Software Engineering",
    patterns: [
      wb("engineer(ing)?"), wb("code"), wb("coding"), wb("codebase"), wb("dashboard"), wb("feature"),
      wb("frontend"), wb("backend"), wb("software"), wb("tests?"), wb("test suite"),
      wb("build"), wb("develop(ment|ing)?"),
    ],
  },
  {
    department: "AI Research and Intelligence",
    patterns: [wb("research"), wb("competitor"), wb("intelligence"), wb("competitive")],
  },
  {
    department: "Product and Innovation",
    patterns: [wb("product"), wb("vantelune-core"), wb("innovation"), wb("saas")],
  },
  {
    department: "Marketing and Growth",
    patterns: [wb("marketing"), wb("growth"), wb("launch"), wb("brand"), wb("go-to-market")],
  },
  {
    department: "Sales and Business Development",
    patterns: [wb("sales"), wb("business development"), wb("partnership"), wb("revenue")],
  },
  {
    department: "Customer Experience",
    patterns: [wb("customer"), wb("support"), wb("user experience"), wb("ux")],
  },
  {
    department: "Finance and Operations",
    patterns: [
      wb("finance"), wb("financial"), wb("budget"), wb("spend(ing)?"), wb("cost"),
      wb("pricing"), wb("payments?"), wb("stripe"), wb("operations"), wb("operational"),
    ],
  },
  {
    department: "Security and Governance",
    patterns: [wb("audit"), wb("security"), wb("compliance"), wb("governance"), wb("drift"), wb("policy"), wb("permission")],
  },
];

/** Fallback departments when no department keyword matched, per category. */
const CATEGORY_DEFAULT_DEPARTMENTS: Record<CommandCategory, Department[]> = {
  BUILD: ["Software Engineering", "Product and Innovation"],
  RESEARCH: ["AI Research and Intelligence"],
  GROW: ["Marketing and Growth"],
  OPERATE: ["Executive"],
  ANALYZE: ["Software Engineering"],
  IMPROVE: ["Executive"],
  AUDIT: ["Security and Governance"],
  REPORT: ["Executive"],
  CONTROL: ["Executive"],
};

// ---------------------------------------------------------------------------
// Owner routing: one identifiable owner per task, from the existing 18 roles.
// Primary key is the category; two department overrides exist for the
// read-only categories where the department owns the subject matter.
// CONTROL always routes to Vantelune CEO with a Founder approval gate (the gate
// is on the task record; Vantelune CEO cannot approve it — only Jayson can).
// ---------------------------------------------------------------------------

const CATEGORY_OWNERS: Record<CommandCategory, string> = {
  BUILD: "Vantelune Core Coordinator",
  RESEARCH: "Vantelune Core Researcher",
  GROW: "Board Member — Growth & Market Cap",
  OPERATE: "Vantelune Core Coordinator",
  ANALYZE: "Vantelune Core Analyst",
  IMPROVE: "Vantelune CEO",
  AUDIT: "Board Member — Chair & Governance",
  REPORT: "Vantelune Core Meeting Notes",
  CONTROL: "Vantelune CEO",
};

function resolveOwner(category: CommandCategory, departments: Department[]): string {
  if (departments.includes("Customer Experience") && category === "OPERATE") {
    return "Vantelune Core Support";
  }
  if (departments.includes("Finance and Operations") && (category === "REPORT" || category === "ANALYZE")) {
    return "Finance";
  }
  return CATEGORY_OWNERS[category];
}

/** Consequential categories require explicit Founder approval before any work. */
const GATED_CATEGORIES: ReadonlySet<CommandCategory> = new Set(["BUILD", "CONTROL", "GROW"]);

export const MAX_COMMAND_CHARS = 8000;

function normalize(text: unknown): string {
  return typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
}

function identifyDepartments(text: string): Department[] {
  if (/all departments/i.test(text) || /all teams/i.test(text)) {
    return [...DEPARTMENTS];
  }
  const found: Department[] = [];
  for (const { department, patterns } of DEPARTMENT_KEYWORDS) {
    if (patterns.some((p) => p.test(text)) && !found.includes(department)) {
      found.push(department);
    }
  }
  // Keep canonical department order, not keyword-discovery order.
  return DEPARTMENTS.filter((d) => found.includes(d));
}

function classify(text: string): { category: CommandCategory; confidence: Confidence } | null {
  for (const tier of ["strong", "weak"] as const) {
    for (const rule of CATEGORY_RULES) {
      if (rule[tier].some((p) => p.test(text))) {
        return { category: rule.category, confidence: tier === "strong" ? "high" : "low" };
      }
    }
  }
  return null;
}

function clarificationQuestion(command: string): string {
  if (command.length === 0) {
    return (
      "What would you like me to do — build, research, grow, operate, analyze, " +
      "improve, audit, report, or control something?"
    );
  }
  const shown = command.length > 120 ? `${command.slice(0, 117)}...` : command;
  return (
    `I could not identify a clear action in "${shown}" — did you want me to build, research, grow, ` +
    `operate, analyze, improve, audit, report, or control something?`
  );
}

/**
 * Parse a Founder command string. Pure: no logging, no side effects.
 * Returns a parsed command (exactly one category, departments, one named
 * owner) or a single-question clarification request — never a guess.
 */
export function parseCommand(text: unknown): ParseResult {
  const command = normalize(text);
  const found = command.length > 0 ? classify(command) : null;
  if (!found) {
    return {
      kind: "clarification",
      command,
      category: null,
      confidence: "low",
      departments: [],
      owner: null,
      question: clarificationQuestion(command),
    };
  }
  const departments = identifyDepartments(command);
  const effective = departments.length > 0 ? departments : CATEGORY_DEFAULT_DEPARTMENTS[found.category];
  return {
    kind: "parsed",
    command,
    category: found.category,
    confidence: found.confidence,
    departments: effective,
    owner: resolveOwner(found.category, effective),
  };
}

/** Short imperative title derived from the command (address stripped). */
export function deriveTitle(command: string): string {
  const stripped = command
    .replace(/^(ceo|critic|founder|all departments|all teams|team|everyone)[,:]\s*/i, "")
    .replace(/\s+$/, "")
    .replace(/[.]+$/, "");
  const titled = stripped.charAt(0).toUpperCase() + stripped.slice(1);
  return titled.length > 100 ? `${titled.slice(0, 97)}...` : titled;
}

function deriveAcceptanceCriteria(parsed: ParsedCommand): string[] {
  const criteria = [
    `Deliverable matches the command: "${parsed.command}"`,
    `Owner ${parsed.owner} confirms completion with evidence (test output, file path, or draft).`,
  ];
  if (parsed.category === "CONTROL") {
    criteria.push("Nothing is paused, resumed, reprioritized, or cancelled until the Founder approves this task.");
  }
  if (parsed.category === "AUDIT") {
    criteria.push("Audit result reports PASS/FAIL with findings tied to specific files or lines.");
  }
  return criteria;
}

/**
 * Build a task record from a parsed command. Pure apart from the id counter
 * supplied by the caller. The task is always status 'proposed' and is never
 * executed, approved, sent, published, bought, or deployed by this module.
 */
export function createTask(parsed: ParsedCommand, taskNumber: number): FounderTask {
  const gated = GATED_CATEGORIES.has(parsed.category);
  const createdAt = new Date().toISOString();
  const id = `fc-${String(taskNumber).padStart(4, "0")}`;
  return {
    id,
    title: deriveTitle(parsed.command),
    category: parsed.category,
    departments: [...parsed.departments],
    owner: parsed.owner,
    status: "proposed",
    approvalGate: gated,
    approvalGateName: gated ? "founder" : "none",
    acceptanceCriteria: deriveAcceptanceCriteria(parsed),
    createdAt,
    commandRef: parsed.command,
    workflow: [{ stage: "THINK", timestamp: createdAt, note: "Task proposed from Founder command." }],
    evidence: null,
    // Directive §4 central task record. Unavailable values are null,
    // never fabricated (see the field comments on FounderTask).
    task_id: id,
    agent_id: slugify(parsed.owner),
    department_id: slugify(parsed.departments[0] as Department),
    milestone_id: null,
    started_at: null,
    completed_at: null,
    repository: null,
    commit_sha: null,
    test_run_id: null,
    verification_status: "pending",
    blocker: null,
    approval_required: gated,
    evidence_references: [],
    idempotency_key: `idem-${id}`,
    version: 1,
    created_at: createdAt,
  };
}

/** Deep-copy evidence so callers cannot mutate a task's stored evidence. */
function copyEvidence(evidence: Evidence | null): Evidence | null {
  if (!evidence) return null;
  return {
    ...evidence,
    filesChanged: [...evidence.filesChanged],
    buildResults: evidence.buildResults.map((r) => ({ ...r })),
    executionLogs: evidence.executionLogs ? [...evidence.executionLogs] : undefined,
    verificationInstructions: [...evidence.verificationInstructions],
  };
}

function copyTask(task: FounderTask): FounderTask {
  return {
    ...task,
    departments: [...task.departments],
    acceptanceCriteria: [...task.acceptanceCriteria],
    workflow: task.workflow.map((w) => ({ ...w })),
    evidence: copyEvidence(task.evidence),
    evidence_references: [...task.evidence_references],
  };
}

function evidenceSummary(evidence: Evidence): string {
  const passed = evidence.buildResults.filter((r) => r.exitCode === 0).length;
  return `${evidence.filesChanged.length} file(s) changed, ${passed}/${evidence.buildResults.length} build/test check(s) passed`;
}

// ---------------------------------------------------------------------------
// Store: owns the task counter, the created tasks, and the append-only
// in-memory audit log, now tamper-evident via a SHA-256 hash chain (see
// audit-chain.ts; verify with store.verifyAuditChain()). Every parse and every task creation appends an
// entry; entries are never edited or deleted (corrections would be new
// entries). Tasks carry the Directive §4 central record fields (task_id,
// agent_id, department_id, milestone_id, owner, status, created_at,
// started_at, completed_at, repository, commit_sha, test_run_id,
// verification_status, blocker, approval_required, evidence_references)
// plus an idempotency key and a version; unavailable values are null,
// never fabricated.
// ---------------------------------------------------------------------------

export type StageAdvanceResult =
  | { ok: true; task: FounderTask }
  | { ok: false; error: string };

export interface FounderCommandStore {
  parseCommand(text: unknown): ParseResult;
  createTask(parsed: ParsedCommand): FounderTask;
  /** Parse + (when parsed) create a proposed task, logging both steps. */
  handleCommand(text: unknown): HandleCommandResult;
  getTasks(): FounderTask[];
  getTask(taskId: string): FounderTask | null;
  /**
   * Advance a task to the next workflow stage, in order. VERIFY requires
   * valid evidence (passed in, or already attached); without it the stage
   * is not recorded and an error is returned. Reaching VERIFY with valid
   * evidence marks the task 'verified_complete'. Returns the updated task
   * on success, or { ok: false, error } — never a silent completion.
   */
  advanceTaskStage(
    taskId: string,
    stage: WorkflowStage,
    options?: { note?: string; evidence?: Evidence },
  ): StageAdvanceResult;
  /** Attach evidence to a task (attaching is not verifying). Invalid
   * evidence is rejected before anything is stored or emitted. */
  attachEvidence(taskId: string, evidence: Evidence): StageAdvanceResult;
  getAuditLog(): AuditEntry[];
  serializeAuditLog(): string;
  /** Verify the tamper-evident audit hash chain (Directive §14). */
  verifyAuditChain(): ChainVerification;
  /** Mission Control system events emitted by this store (append-only log). */
  getMissionControlEvents(): SystemEvent[];
  /** Event-derived status for a task (never self-reported). */
  getTaskStatus(taskId: string): AgentStatus;
  /** Canonical directive status for a task (VERIFIED COMPLETE → VERIFIED). */
  getTaskDirectiveStatus(taskId: string): DirectiveStatus;
}

/** handleCommand outcome: either a clarification or a parsed command + proposed task. */
export type HandleCommandResult =
  | ClarificationRequest
  | { kind: "task"; parsed: ParsedCommand; task: FounderTask };

export function createFounderCommandStore(): FounderCommandStore {
  let taskCounter = 0;
  const tasks: FounderTask[] = [];
  const log: AuditEntry[] = [];
  const missionControl: MissionControlLog = createMissionControlLog();

  function append(
    action: AuditAction,
    result: ParseResult,
    taskId: string | null,
    extras?: { stage?: WorkflowStage | null; evidenceSummary?: string | null; eventType?: SystemEventType | null; eventId?: string | null },
  ): void {
    // Tamper-evident chain (Directive §14): each entry links to the
    // previous entry's hash. The hash covers every non-hash field, so any
    // later edit to any field breaks verification (see verifyAuditChain).
    // The fields are built once with their narrow types, hashed, then
    // stored with the chain links attached.
    const fields = {
      timestamp: new Date().toISOString(),
      actor: "founder" as const,
      command: result.command,
      category: result.category,
      departments: [...result.departments],
      owner: result.owner,
      taskId,
      action,
      stage: extras?.stage ?? null,
      evidenceSummary: extras?.evidenceSummary ?? null,
      eventType: extras?.eventType ?? null,
      eventId: extras?.eventId ?? null,
    };
    const prevHash = log.length > 0 ? (log[log.length - 1] as AuditEntry).entryHash : GENESIS_PREV_HASH;
    log.push({ ...fields, prevHash, entryHash: hashAuditEntry(prevHash, fields) });
  }

  /** Emit a Mission Control system event and return it (for audit linkage). */
  function emit(taskId: string | null, type: SystemEventType, detail: string): SystemEvent {
    return missionControl.appendEvent(taskId, type, detail);
  }

  function parse(text: unknown): ParseResult {
    const result = parseCommand(text);
    append("parsed", result, null);
    return result;
  }

  function create(parsed: ParsedCommand): FounderTask {
    taskCounter += 1;
    const task = createTask(parsed, taskCounter);
    tasks.push(task);
    const event = emit(task.id, "task_created", `Task ${task.id} created: ${task.title}`);
    append("task_created", parsed, task.id, { stage: "THINK", eventType: event.type, eventId: event.id });
    return copyTask(task);
  }

  function findTask(taskId: string): FounderTask | undefined {
    return tasks.find((t) => t.id === taskId);
  }

  function attach(taskId: string, evidence: Evidence): StageAdvanceResult {
    const task = findTask(taskId);
    if (!task) return { ok: false, error: `task not found: ${taskId}` };
    // D15 fix (Critic finding, 2026-12-08): validate BEFORE storing or
    // emitting anything. Invalid evidence is rejected with no side effects:
    // no evidence_recorded event, no evidence_attached audit entry, and the
    // task's evidence stays null. advance() VERIFY pre-validates before
    // calling attach(), so this second check never double-emits.
    const check = validateCompletionEvidence({
      taskId: task.id,
      title: task.title,
      evidence,
    });
    if (!check.valid) {
      return { ok: false, error: `attach requires valid evidence: ${check.missing.join("; ")}` };
    }
    task.evidence = copyEvidence(evidence);
    task.evidence_references = [...evidence.filesChanged];
    task.version += 1;
    const summary = evidenceSummary(evidence);
    const event = emit(task.id, "evidence_recorded", `Evidence attached to ${task.id}: ${summary}`);
    const parsedLike: ParseResult = {
      kind: "parsed",
      command: task.commandRef,
      category: task.category,
      confidence: "high",
      departments: [...task.departments],
      owner: task.owner,
    };
    append("evidence_attached", parsedLike, task.id, { evidenceSummary: summary, eventType: event.type, eventId: event.id });
    return { ok: true, task: copyTask(task) };
  }

  function advance(
    taskId: string,
    stage: WorkflowStage,
    options?: { note?: string; evidence?: Evidence },
  ): StageAdvanceResult {
    const task = findTask(taskId);
    if (!task) return { ok: false, error: `task not found: ${taskId}` };
    const last = task.workflow[task.workflow.length - 1];
    const lastIndex = last ? WORKFLOW_STAGES.indexOf(last.stage) : -1;
    const nextIndex = WORKFLOW_STAGES.indexOf(stage);
    if (nextIndex !== lastIndex + 1) {
      const expected = WORKFLOW_STAGES[lastIndex + 1] ?? "none";
      return {
        ok: false,
        error: `stage out of order: expected ${expected} after ${last?.stage ?? "none"}, got ${stage}`,
      };
    }
    // VERIFY is the gate: valid evidence is required, or the stage is not recorded.
    // Validate BEFORE attaching or emitting anything (Critic finding, 2026-12-08):
    // a rejected VERIFY must not leave an evidence_recorded event behind, and
    // the rejection itself must be audited (Directive §10: record failures).
    if (stage === "VERIFY") {
      const candidate = options?.evidence ?? task.evidence;
      const check = validateCompletionEvidence({
        taskId: task.id,
        title: task.title,
        evidence: candidate,
      });
      if (!check.valid) {
        const parsedLike: ParseResult = {
          kind: "parsed",
          command: task.commandRef,
          category: task.category,
          confidence: "high",
          departments: [...task.departments],
          owner: task.owner,
        };
        task.verification_status = "rejected";
        task.blocker = `VERIFY requires valid evidence: ${check.missing.join("; ")}`;
        task.version += 1;
        append("verify_rejected", parsedLike, task.id, { stage: "VERIFY" });
        return { ok: false, error: `VERIFY requires valid evidence: ${check.missing.join("; ")}` };
      }
      // Valid: attach (emits evidence_recorded) only if new evidence was passed in
      // AND none is already attached. F1 fix (Critic finding, Hour 6, 2026-12-08): the evidence being
      // verified is already attached at this point, so it already produced
      // its evidence_recorded event — either by attach() just above, or by
      // an earlier attachEvidence() call (attach() is the only setter of
      // task.evidence and always emits when it stores evidence). Emitting
      // again here double-counted the same evidence in the event log.
      // Suppress the second emit when the evidence was already attached
      // (hadEvidence); only emit if this VERIFY is somehow the first time
      // the evidence is recorded. Mission Control's idempotent-flag
      // treatment of evidence_recorded is unchanged.
      // D23 fix (F10, Critic finding, Hour 10, 2026-12-08): the F1 guard
      // suppressed only the fallback emit, not the attach() call itself —
      // VERIFY with the same evidence after an attach re-attached it and
      // emitted a second evidence_recorded. Skip attach() when evidence
      // is already attached; the attached evidence was validated above
      // (candidate = options.evidence ?? task.evidence) and is reused.
      const hadEvidence = task.evidence !== null;
      let evidenceRecorded = false;
      if (options?.evidence && !hadEvidence) {
        attach(taskId, options.evidence);
        evidenceRecorded = true;
      }
      emit(task.id, "checks_passed", `Verification checks passed for ${task.id}`);
      if (!evidenceRecorded && !hadEvidence) {
        emit(task.id, "evidence_recorded", `Evidence verified for ${task.id}: ${evidenceSummary(task.evidence as Evidence)}`);
      }
      task.status = "verified_complete";
      task.completed_at = new Date().toISOString();
      task.verification_status = "verified";
      task.blocker = null;
      task.evidence_references = [...((task.evidence as Evidence | null)?.filesChanged ?? [])];
    } else if (stage === "EXECUTE") {
      if (!task.started_at) task.started_at = new Date().toISOString();
      emit(task.id, "execution_started", `Execution started for ${task.id}`);
    } else if (stage === "REPORT") {
      emit(task.id, "task_completed", `Task ${task.id} reported complete with evidence`);
    } else {
      emit(task.id, "stage_completed", `Stage ${stage} completed for ${task.id}`);
    }
    task.version += 1;
    task.workflow.push({ stage, timestamp: new Date().toISOString(), note: options?.note });
    const parsedLike: ParseResult = {
      kind: "parsed",
      command: task.commandRef,
      category: task.category,
      confidence: "high",
      departments: [...task.departments],
      owner: task.owner,
    };
    const action: AuditAction = stage === "VERIFY" ? "task_verified_complete" : "stage_advanced";
    append(action, parsedLike, task.id, {
      stage,
      evidenceSummary: task.evidence ? evidenceSummary(task.evidence) : null,
    });
    return { ok: true, task: copyTask(task) };
  }

  return {
    parseCommand: parse,
    createTask: create,
    handleCommand(text: unknown) {
      const result = parse(text);
      if (result.kind === "clarification") {
        append("clarification_requested", result, null);
        return result;
      }
      const task = create(result);
      return { kind: "task", parsed: result, task };
    },
    getTasks(): FounderTask[] {
      return tasks.map((t) => copyTask(t));
    },
    getTask(taskId: string): FounderTask | null {
      const task = findTask(taskId);
      return task ? copyTask(task) : null;
    },
    advanceTaskStage: advance,
    attachEvidence: attach,
    getAuditLog(): AuditEntry[] {
      return log.map((e) => ({ ...e, departments: [...e.departments] }));
    },
    serializeAuditLog(): string {
      return log.map((entry) => JSON.stringify(entry)).join("\n") + (log.length > 0 ? "\n" : "");
    },
    verifyAuditChain(): ChainVerification {
      return verifyAuditChain(log);
    },
    getMissionControlEvents(): SystemEvent[] {
      return missionControl.getEvents();
    },
    getTaskStatus(taskId: string): AgentStatus {
      return missionControl.deriveStatus(taskId);
    },
    getTaskDirectiveStatus(taskId: string): DirectiveStatus {
      return missionControl.deriveDirectiveStatus(taskId);
    },
  };
}

/** Default singleton store used by the POST /api/founder-command route. */
export const founderCommand = createFounderCommandStore();
