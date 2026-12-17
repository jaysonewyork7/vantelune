// Founder Command — smallest working slice: parse, route, propose, audit.
// Pure module + in-memory store only: no provider, no D1, no network.
// Same style as the other tests in this directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMAND_CATEGORIES,
  createFounderCommandStore,
  founderCommand,
  parseCommand,
  type FounderTask,
  type ParsedCommand,
} from "../src/lib/founder-command.ts";

function mustParse(text: string): ParsedCommand {
  const result = parseCommand(text);
  assert.equal(result.kind, "parsed", `expected a parsed command, got clarification: ${JSON.stringify(result)}`);
  return result as ParsedCommand;
}

/** One example per category — the 9 categories in COMMAND_CATEGORIES. */
const CATEGORY_EXAMPLES: Array<{ command: string; category: (typeof COMMAND_CATEGORIES)[number] }> = [
  { command: "CEO, build a new AI SaaS product", category: "BUILD" },
  { command: "Research the best serverless provider options and compare them", category: "RESEARCH" },
  { command: "Draft a growth plan for Vantelune Core's first 1,000 users", category: "GROW" },
  { command: "Schedule a review of all blocked tasks for tomorrow", category: "OPERATE" },
  { command: "Analyze the Vantelune Core codebase for the biggest risks", category: "ANALYZE" },
  { command: "Improve the command parser based on this week's ambiguous commands", category: "IMPROVE" },
  { command: "Critic, audit the latest development", category: "AUDIT" },
  { command: "Give me a status report on Vantelune Core", category: "REPORT" },
  { command: "Pause the dashboard work until the provider decision is made", category: "CONTROL" },
];

test("all 9 categories parse from an example command each", () => {
  assert.equal(COMMAND_CATEGORIES.length, 9);
  for (const { command, category } of CATEGORY_EXAMPLES) {
    const parsed = mustParse(command);
    assert.equal(parsed.category, category, `command: ${command}`);
    assert.equal(parsed.confidence, "high", `explicit keyword should give high confidence: ${command}`);
    assert.ok(parsed.departments.length > 0, `departments identified: ${command}`);
    assert.ok(typeof parsed.owner === "string" && parsed.owner.length > 0, `owner named: ${command}`);
  }
});

test("explicit keywords give high confidence; weak hints give low confidence", () => {
  assert.equal(mustParse("Build the 2D office view").confidence, "high");
  // "launch" alone is only a weak GROW hint — still classified, but flagged low.
  const weak = mustParse("Prepare the launch");
  assert.equal(weak.category, "GROW");
  assert.equal(weak.confidence, "low");
});

test("department identification: product, audit, and launch commands", () => {
  const build = mustParse("CEO, build a new AI SaaS product");
  assert.ok(build.departments.includes("Product and Innovation"), JSON.stringify(build.departments));
  assert.ok(build.departments.includes("Software Engineering"), JSON.stringify(build.departments));

  const audit = mustParse("Critic, audit the latest development");
  assert.ok(audit.departments.includes("Security and Governance"), JSON.stringify(audit.departments));

  const launch = mustParse("All departments, prepare for product launch");
  assert.equal(launch.departments.length, 9, "all departments named -> every department");
  assert.ok(launch.departments.includes("Marketing and Growth"));
  assert.ok(launch.departments.includes("Executive"));
});

test("owner mapping: one named owner per category, never null", () => {
  const expected: Record<string, string> = {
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
  for (const { command, category } of CATEGORY_EXAMPLES) {
    const parsed = mustParse(command);
    assert.equal(parsed.owner, expected[category], `owner for ${category}`);
  }
});

test("createTask builds a proposed task with a named gate for BUILD/CONTROL/GROW", () => {
  const store = createFounderCommandStore();
  const task = store.createTask(mustParse("CEO, build a new AI SaaS product"));
  assert.match(task.id, /^fc-\d{4}$/);
  assert.equal(task.category, "BUILD");
  assert.equal(task.status, "proposed");
  assert.equal(task.approvalGate, true);
  assert.equal(task.approvalGateName, "founder");
  assert.equal(task.owner, "Vantelune Core Coordinator");
  assert.equal(task.commandRef, "CEO, build a new AI SaaS product");
  assert.ok(task.title.length > 0 && task.title.startsWith("Build"));
  assert.ok(task.acceptanceCriteria.length > 0);
  assert.ok(task.acceptanceCriteria.some((c) => c.includes("CEO, build a new AI SaaS product")));
  assert.ok(!Number.isNaN(Date.parse(task.createdAt)));

  // Non-consequential categories are not gated.
  const report = store.createTask(mustParse("Give me a status report on Vantelune Core"));
  assert.equal(report.approvalGate, false);
  assert.equal(report.approvalGateName, "none");
  assert.equal(report.status, "proposed");

  // Task ids are sequential and never reused within a store.
  assert.notEqual(task.id, report.id);
  assert.equal(task.id, "fc-0001");
  assert.equal(report.id, "fc-0002");
});

test("CONTROL pause/cancel produces a proposed task with a gate and mutates nothing", () => {
  const store = createFounderCommandStore();
  const existing = store.createTask(mustParse("Build the 2D office view for the dashboard"));
  const before = store.getTasks().map((t) => ({ ...t }));

  const pause = store.createTask(mustParse("Pause the dashboard work"));
  assert.equal(pause.category, "CONTROL");
  assert.equal(pause.status, "proposed");
  assert.equal(pause.approvalGate, true);
  assert.equal(pause.approvalGateName, "founder");

  const cancel = store.createTask(mustParse("Cancel the 3D office task"));
  assert.equal(cancel.category, "CONTROL");
  assert.equal(cancel.status, "proposed");
  assert.equal(cancel.approvalGate, true);

  // The pre-existing task is untouched: same id, same status, same fields.
  const after = store.getTasks();
  assert.equal(after.length, 3);
  assert.deepEqual(
    after.filter((t) => t.id === existing.id),
    before.filter((t) => t.id === existing.id),
  );
  // No task anywhere in the store is executed or approved.
  for (const t of after) {
    assert.equal(t.status, "proposed");
  }
});

test("no task is ever created with status executed or approved", () => {
  const store = createFounderCommandStore();
  const tasks: FounderTask[] = CATEGORY_EXAMPLES.map(({ command }) => store.createTask(mustParse(command)));
  assert.equal(tasks.length, 9);
  for (const t of tasks) {
    assert.equal(t.status, "proposed");
    assert.notEqual((t as unknown as Record<string, unknown>).status, "executed");
    assert.notEqual((t as unknown as Record<string, unknown>).status, "approved");
  }
});

test("ambiguous and empty input returns one clarification question, not a task", () => {
  for (const input of ["", "   ", "hello", "something", "vantelune-core"]) {
    const result = parseCommand(input);
    assert.equal(result.kind, "clarification", `input: ${JSON.stringify(input)}`);
    assert.equal(result.category, null);
    assert.equal(result.owner, null);
    assert.equal(result.departments.length, 0);
    if (result.kind === "clarification") {
      assert.equal(typeof result.question, "string");
      assert.ok(result.question.length > 0);
      assert.ok(result.question.trim().endsWith("?"), "exactly one question, ending in ?");
    }
  }

  // A clarification creates no task, even through the store.
  const store = createFounderCommandStore();
  const handled = store.handleCommand("hello there");
  assert.equal(handled.kind, "clarification");
  assert.equal(store.getTasks().length, 0);
});

test("audit log appends in order and serializes to JSONL", () => {
  const store = createFounderCommandStore();
  store.handleCommand("CEO, build a new AI SaaS product");
  store.handleCommand("hello there");
  store.handleCommand("Critic, audit the latest development");

  const log = store.getAuditLog();
  // handleCommand logs a parse entry + a task/clarification entry per command.
  assert.equal(log.length, 6);
  assert.deepEqual(
    log.map((e) => e.action),
    ["parsed", "task_created", "parsed", "clarification_requested", "parsed", "task_created"],
  );
  for (const entry of log) {
    assert.equal(entry.actor, "founder");
    assert.ok(!Number.isNaN(Date.parse(entry.timestamp)));
  }
  assert.equal(log[0]?.category, "BUILD");
  assert.equal(log[0]?.owner, "Vantelune Core Coordinator");
  assert.equal(log[0]?.taskId, null, "parse entries carry no task id");
  assert.equal(log[1]?.taskId, "fc-0001");
  assert.equal(log[3]?.category, null);
  assert.equal(log[5]?.category, "AUDIT");
  assert.equal(log[5]?.taskId, "fc-0002");

  // Timestamps are non-decreasing (append-only, in order).
  const times = log.map((e) => Date.parse(e.timestamp));
  for (let i = 1; i < times.length; i++) {
    assert.ok((times[i] as number) >= (times[i - 1] as number));
  }

  // JSONL: one JSON object per line, round-trippable, same order.
  const jsonl = store.serializeAuditLog();
  const lines = jsonl.trim().split("\n");
  assert.equal(lines.length, 6);
  const reparsed = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.deepEqual(
    reparsed.map((e) => e.action),
    ["parsed", "task_created", "parsed", "clarification_requested", "parsed", "task_created"],
  );
  assert.equal(reparsed[1]?.taskId, "fc-0001");
});

test("audit log is append-only: reads return copies, entries are never edited", () => {
  const store = createFounderCommandStore();
  store.handleCommand("Build the 2D office view");
  const firstRead = store.getAuditLog();
  firstRead.pop();
  (firstRead[0] as Record<string, unknown>).category = "GROW";
  assert.equal(store.getAuditLog().length, 2, "mutating a read must not change the log");
  assert.equal(store.getAuditLog()[0]?.category, "BUILD");
});

test("default singleton store is usable (route backing) and starts empty per process", () => {
  // The route uses this singleton; here we only check its shape, not its
  // contents, because other tests in this process may have used it.
  assert.equal(typeof founderCommand.parseCommand, "function");
  assert.equal(typeof founderCommand.createTask, "function");
  assert.equal(typeof founderCommand.getAuditLog, "function");
  assert.equal(typeof founderCommand.serializeAuditLog, "function");
});

// ---------------------------------------------------------------------------
// POST /api/founder-command route (real Worker entry point, MockD1).
// The route shares the process-wide singleton store, so these tests assert
// shapes and relative growth, never absolute task ids or log lengths.
// ---------------------------------------------------------------------------

import worker from "../src/index.ts";
import { MockD1 } from "./helpers.ts";

let routeIpCounter = 0;
async function postFounderCommand(
  command: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  routeIpCounter += 1;
  const res = await worker.fetch(
    new Request("https://test.invalid/api/founder-command", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": `203.0.113.${200 + routeIpCounter}`,
      },
      body: JSON.stringify({ command }),
    }),
    { DB: new MockD1(), DEMO_MODE: "true" } as never,
    {} as ExecutionContext,
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

test("POST /api/founder-command proposes a task for a BUILD command", async () => {
  const before = founderCommand.getAuditLog().length;
  const { status, body } = await postFounderCommand("CEO, build a new AI SaaS product");
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  const task = body.task as Record<string, unknown>;
  assert.match(String(task.id), /^fc-\d{4}$/);
  assert.equal(task.status, "proposed");
  assert.equal(task.category, "BUILD");
  assert.equal(task.owner, "Vantelune Core Coordinator");
  assert.equal(task.approvalGate, true);
  assert.equal((body.parsed as Record<string, unknown>).confidence, "high");
  assert.ok(founderCommand.getAuditLog().length > before, "route call is audited");
});

test("POST /api/founder-command returns a clarification, not a task, for gibberish", async () => {
  const tasksBefore = founderCommand.getTasks().length;
  const { status, body } = await postFounderCommand("hello there");
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(typeof body.clarification, "string");
  assert.ok(String(body.clarification).endsWith("?"));
  assert.equal(body.task, undefined);
  assert.equal(founderCommand.getTasks().length, tasksBefore, "no task created");
});

test("POST /api/founder-command rejects a missing or empty command with 400", async () => {
  for (const command of ["", "   ", 42, null]) {
    const { status, body } = await postFounderCommand(command);
    assert.equal(status, 400, `command: ${JSON.stringify(command)}`);
    assert.equal(body.error, "invalid_request");
  }
});

// ---------------------------------------------------------------------------
// Universal Directive enforcement: THINK → PLAN → EXECUTE → VERIFY →
// IMPROVE → REPORT workflow, evidence-gated VERIFY, Mission Control
// system events. (Directive §§6–8: enforced by code, not by prompt.)
// ---------------------------------------------------------------------------

const VALID_EVIDENCE = {
  filesChanged: ["src/lib/evidence.ts", "tests/evidence.test.ts"],
  buildResults: [{ command: "npm test", exitCode: 0, outputSummary: "88 pass, 0 fail" }],
  executionLogs: ["npm test: 88 pass, 0 fail, exit 0"],
  verificationInstructions: ["Run npm test in apps/vantelune-core"],
};

const INVALID_EVIDENCE = {
  filesChanged: [],
  buildResults: [{ command: "npm test", exitCode: 1 }],
  executionLogs: [],
  verificationInstructions: [],
};

function newBuildTask() {
  const store = createFounderCommandStore();
  const task = store.createTask(mustParse("CEO, build a new AI SaaS product"));
  return { store, task };
}

test("new task starts at THINK with no evidence and status proposed", () => {
  const { task } = newBuildTask();
  assert.equal(task.status, "proposed");
  assert.equal(task.evidence, null);
  assert.equal(task.workflow.length, 1);
  assert.equal(task.workflow[0]?.stage, "THINK");
  assert.ok(!Number.isNaN(Date.parse(task.workflow[0]?.timestamp ?? "")));
});

test("workflow stages must advance in order; skipping fails", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, false);
  assert.equal(store.advanceTaskStage(task.id, "VERIFY").ok, false);
  assert.equal(store.advanceTaskStage(task.id, "REPORT").ok, false);
  assert.equal(store.advanceTaskStage(task.id, "THINK").ok, false);
  assert.equal(store.getTask(task.id)?.workflow.length, 1, "failed advances record nothing");
  const plan = store.advanceTaskStage(task.id, "PLAN", { note: "Simplest effective plan." });
  assert.equal(plan.ok, true);
  assert.equal(plan.task.workflow.map((w) => w.stage).join(","), "THINK,PLAN");
});

test("VERIFY without evidence fails and the task stays proposed", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  const verify = store.advanceTaskStage(task.id, "VERIFY");
  assert.equal(verify.ok, false);
  assert.match(verify.error, /VERIFY requires valid evidence/);
  assert.equal(store.getTask(task.id)?.status, "proposed");
  assert.equal(store.getTask(task.id)?.workflow.length, 3, "failed VERIFY records no stage");
  // Zero side effects: a rejected VERIFY emits no evidence_recorded event
  // and stores no evidence; the rejection itself is audited (D23/F10
  // extension — the no-evidence gate must stay airtight after the fix).
  assert.equal(store.getTask(task.id)?.evidence, null);
  assert.ok(!store.getMissionControlEvents().some((e) => e.type === "evidence_recorded"), "rejected VERIFY emits no evidence_recorded");
  assert.ok(store.getAuditLog().some((e) => e.action === "verify_rejected" && e.stage === "VERIFY"), "rejection itself is audited");
});

test("VERIFY with invalid evidence fails and attaches nothing (Critic finding fix)", () => {
  const { store, task } = newBuildTask();
  store.advanceTaskStage(task.id, "PLAN");
  store.advanceTaskStage(task.id, "EXECUTE");
  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: INVALID_EVIDENCE });
  assert.equal(verify.ok, false);
  assert.match(verify.error, /no files changed listed/);
  // Nothing is attached and no evidence_recorded event is emitted for
  // evidence that failed validation; the rejection itself is audited.
  assert.equal(store.getTask(task.id)?.evidence, null);
  assert.equal(store.getTask(task.id)?.status, "proposed");
  assert.ok(!store.getMissionControlEvents().some((e) => e.type === "evidence_recorded"));
  assert.ok(store.getAuditLog().some((e) => e.action === "verify_rejected" && e.stage === "VERIFY"));
  // The task can still complete afterwards with valid evidence.
  assert.equal(store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE }).ok, true);
});

test("full workflow with valid evidence reaches verified_complete", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  assert.equal(verify.ok, true);
  assert.equal(verify.task.status, "verified_complete");
  assert.equal(store.advanceTaskStage(task.id, "IMPROVE", { note: "Removed an unnecessary step." }).ok, true);
  const report = store.advanceTaskStage(task.id, "REPORT", { note: "Evidence reported to Founder." });
  assert.equal(report.ok, true);
  assert.equal(report.task.status, "verified_complete");
  assert.deepEqual(
    report.task.workflow.map((w) => w.stage),
    ["THINK", "PLAN", "EXECUTE", "VERIFY", "IMPROVE", "REPORT"],
  );
  const times = report.task.workflow.map((w) => Date.parse(w.timestamp));
  for (let i = 1; i < times.length; i++) {
    assert.ok((times[i] as number) >= (times[i - 1] as number), "stage timestamps are non-decreasing");
  }
  assert.equal(store.advanceTaskStage(task.id, "REPORT").ok, false, "no stage after REPORT");
});

test("attachEvidence stores evidence without verifying the task", () => {
  const { store, task } = newBuildTask();
  const attached = store.attachEvidence(task.id, VALID_EVIDENCE);
  assert.equal(attached.ok, true);
  assert.notEqual(attached.task.evidence, null);
  assert.equal(attached.task.status, "proposed", "attaching is not verifying");
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "VERIFY").ok, true, "previously attached valid evidence satisfies VERIFY");
});

test("D15: attachEvidence rejects invalid evidence with no side effects", () => {
  const { store, task } = newBuildTask();
  const versionBefore = store.getTask(task.id)?.version;
  const eventsBefore = store.getMissionControlEvents().length;
  const attached = store.attachEvidence(task.id, INVALID_EVIDENCE);
  assert.equal(attached.ok, false);
  assert.match(attached.error, /attach requires valid evidence/);
  // Nothing stored, nothing emitted, nothing audited for the failed attach.
  const after = store.getTask(task.id);
  assert.equal(after?.evidence, null, "evidence stays null after a failed attach");
  assert.deepEqual(after?.evidence_references, []);
  assert.equal(after?.version, versionBefore, "no stored mutation on a failed attach");
  assert.equal(store.getMissionControlEvents().length, eventsBefore, "no event emitted for invalid evidence");
  assert.ok(!store.getMissionControlEvents().some((e) => e.type === "evidence_recorded"));
  assert.ok(!store.getAuditLog().some((e) => e.action === "evidence_attached"));
});

test("D15: attachEvidence with valid evidence emits evidence_recorded and audits the attach", () => {
  const { store, task } = newBuildTask();
  const attached = store.attachEvidence(task.id, VALID_EVIDENCE);
  assert.equal(attached.ok, true);
  assert.notEqual(attached.task.evidence, null);
  assert.ok(
    store.getMissionControlEvents().some((e) => e.type === "evidence_recorded" && e.taskId === task.id),
    "valid attach emits evidence_recorded",
  );
  assert.ok(store.getAuditLog().some((e) => e.action === "evidence_attached" && e.taskId === task.id));
});

test("D15: VERIFY after a failed attach still behaves correctly", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.attachEvidence(task.id, INVALID_EVIDENCE).ok, false);
  assert.equal(store.getTask(task.id)?.evidence, null);
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  // VERIFY with no attached evidence and no evidence passed in still rejects.
  const rejected = store.advanceTaskStage(task.id, "VERIFY");
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /VERIFY requires valid evidence/);
  assert.equal(store.getTask(task.id)?.status, "proposed");
  // A later valid attach satisfies VERIFY, and exactly one evidence_recorded
  // event exists from the valid attach (the failed attach emitted none).
  assert.equal(store.attachEvidence(task.id, VALID_EVIDENCE).ok, true);
  assert.equal(store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length, 1);
  assert.equal(store.advanceTaskStage(task.id, "VERIFY").ok, true);
  assert.equal(store.getTask(task.id)?.status, "verified_complete");
});

test("F1: VERIFY with already-attached evidence emits no second evidence_recorded", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.attachEvidence(task.id, VALID_EVIDENCE).ok, true);
  assert.equal(
    store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "attach emits exactly one evidence_recorded",
  );
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  // VERIFY with no new evidence: the already-attached evidence satisfies
  // the gate, but must not produce a second evidence_recorded event for
  // the same evidence (Critic finding F1, Hour 6, 2026-12-08).
  const verify = store.advanceTaskStage(task.id, "VERIFY");
  assert.equal(verify.ok, true);
  assert.equal(verify.task.status, "verified_complete");
  // NOTE (found while fixing F1): the Mission Control derived status for
  // this flow is WORKING, not VERIFIED COMPLETE — the PLAN/EXECUTE stage
  // events reset the checks+evidence pair, so the attach-time
  // evidence_recorded no longer counts in the derivation, and the second
  // emit that used to re-establish it is now suppressed. The task's own
  // status is verified_complete; the derived-status gap is a follow-up for
  // mission-control.ts, which is outside this fix's scope. It is not
  // asserted here so it is not locked in as intended behaviour.
  assert.equal(
    store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "exactly one evidence_recorded total after VERIFY with already-attached evidence",
  );
});

test("F10/D23: VERIFY passing the SAME evidence as already attached emits no second evidence_recorded", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.attachEvidence(task.id, VALID_EVIDENCE).ok, true);
  assert.equal(
    store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "attach emits exactly one evidence_recorded",
  );
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  // VERIFY with the same evidence that is already attached: the gate is
  // satisfied, but re-attaching it used to emit a second evidence_recorded
  // for the same evidence (Critic finding F10, Hour 10, 2026-12-08;
  // draft D23: skip the attach call when evidence is already attached).
  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  assert.equal(verify.ok, true);
  assert.equal(verify.task.status, "verified_complete");
  assert.equal(
    store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "exactly one evidence_recorded total after VERIFY with the same evidence",
  );
  // The attached evidence is the one verified — no second attach was recorded.
  assert.equal(store.getAuditLog().filter((e) => e.action === "evidence_attached").length, 1);
});

test("F10/D23: VERIFY with evidence and nothing attached still records exactly one evidence_recorded", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  // Standard attach-first flow (no prior attach): VERIFY must still attach
  // the passed evidence and emit exactly one evidence_recorded — the D23
  // skip must only fire when evidence is already attached.
  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  assert.equal(verify.ok, true);
  assert.equal(verify.task.status, "verified_complete");
  assert.equal(
    store.getMissionControlEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "exactly one evidence_recorded total for the standard VERIFY-with-evidence flow",
  );
  assert.equal(store.getAuditLog().filter((e) => e.action === "evidence_attached").length, 1);
});

test("advancing an unknown task fails", () => {
  const { store } = newBuildTask();
  assert.equal(store.advanceTaskStage("fc-9999", "PLAN").ok, false);
  assert.equal(store.attachEvidence("fc-9999", VALID_EVIDENCE).ok, false);
  assert.equal(store.getTask("fc-9999"), null);
});

test("every command/task transition emits a Mission Control system event", () => {
  const { store, task } = newBuildTask();
  const created = store.getMissionControlEvents();
  assert.equal(created.length, 1);
  assert.equal(created[0]?.type, "task_created");
  assert.equal(created[0]?.taskId, task.id);
  // F2: a task that has only just been created is IDLE (pending) —
  // creation alone is not work. (Was WORKING before the F2 fix.)
  assert.equal(store.getTaskStatus(task.id), "IDLE");
  store.advanceTaskStage(task.id, "PLAN");
  store.advanceTaskStage(task.id, "EXECUTE");
  assert.equal(store.getTaskStatus(task.id), "WORKING");
  store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  assert.equal(store.getTaskStatus(task.id), "VERIFIED COMPLETE");
  const events = store.getMissionControlEvents();
  assert.ok(events.some((e) => e.type === "checks_passed"));
  assert.ok(events.some((e) => e.type === "evidence_recorded"));
  const times = events.map((e) => Date.parse(e.timestamp));
  for (let i = 1; i < times.length; i++) {
    assert.ok((times[i] as number) >= (times[i - 1] as number));
  }
  // Event reads are copies: mutating them must not change the log.
  const read = store.getMissionControlEvents();
  read.pop();
  assert.equal(store.getMissionControlEvents().length, events.length);
});

test("audit log records stage advances and verification with evidence summary", () => {
  const { store, task } = newBuildTask();
  store.advanceTaskStage(task.id, "PLAN");
  store.advanceTaskStage(task.id, "EXECUTE");
  store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  const log = store.getAuditLog();
  assert.ok(log.some((e) => e.action === "stage_advanced" && e.stage === "PLAN"));
  const verified = log.find((e) => e.action === "task_verified_complete");
  assert.ok(verified, "VERIFY is audited as task_verified_complete");
  assert.equal(verified?.taskId, task.id);
  assert.ok((verified?.evidenceSummary ?? "").includes("2 file(s) changed"));
  assert.ok(log.some((e) => e.action === "evidence_attached"));
});

test("getTasks returns copies: mutating workflow does not change the store", () => {
  const { store, task } = newBuildTask();
  const read = store.getTasks();
  read[0]?.workflow.pop();
  assert.equal(store.getTask(task.id)?.workflow.length, 1);
});

// ---------------------------------------------------------------------------
// Directive §4 central task record + §14 tamper-evident audit chain
// (Priority 2). Unavailable values are null, never fabricated.
// ---------------------------------------------------------------------------

import { GENESIS_PREV_HASH, verifyAuditChain } from "../src/lib/audit-chain.ts";

test("new task carries the Directive §4 central record fields", () => {
  const { task } = newBuildTask();
  assert.equal(task.task_id, task.id);
  assert.equal(task.task_id, "fc-0001");
  assert.equal(task.agent_id, "vantelune-core-coordinator");
  assert.equal(task.department_id, "executive", "primary = first department in canonical order (CEO matches Executive)");
  assert.equal(task.milestone_id, null, "no milestone system exists yet");
  assert.equal(task.owner, "Vantelune Core Coordinator");
  assert.equal(task.status, "proposed");
  assert.equal(task.created_at, task.createdAt);
  assert.equal(task.started_at, null, "not started until EXECUTE");
  assert.equal(task.completed_at, null, "not complete until VERIFY");
  assert.equal(task.repository, null, "local only, not a git repo");
  assert.equal(task.commit_sha, null, "no git repo, so no commit exists — never fabricated");
  assert.equal(task.test_run_id, null, "no test-run registry exists yet");
  assert.equal(task.verification_status, "pending");
  assert.equal(task.blocker, null);
  assert.equal(task.approval_required, true, "BUILD is gated, same as approvalGate");
  assert.equal(task.approvalGate, true);
  assert.deepEqual(task.evidence_references, []);
  assert.equal(task.idempotency_key, "idem-fc-0001");
  assert.equal(task.version, 1);
});

test("§4 record: agent/department slugs and approval flag follow the parsed command", () => {
  const store = createFounderCommandStore();
  const audit = store.createTask(mustParse("Critic, audit the latest development"));
  assert.equal(audit.agent_id, "board-member-chair-governance");
  assert.equal(audit.department_id, "software-engineering", "first department in canonical order; Security and Governance is also listed");
  assert.ok(audit.departments.includes("Security and Governance"));
  assert.equal(audit.approval_required, false, "AUDIT is not gated");
  const report = store.createTask(mustParse("Give me a status report on Vantelune Core"));
  assert.equal(report.agent_id, "vantelune-core-meeting-notes");
  assert.equal(report.approval_required, false);
  assert.equal(report.idempotency_key, "idem-fc-0002");
  assert.notEqual(audit.idempotency_key, report.idempotency_key);
});

test("§4 lifecycle: EXECUTE sets started_at; VERIFY sets completed_at, verification and references", () => {
  const { store, task } = newBuildTask();
  assert.equal(store.advanceTaskStage(task.id, "PLAN").ok, true);
  assert.equal(store.getTask(task.id)?.version, 2, "each stored mutation bumps the version");
  assert.equal(store.getTask(task.id)?.started_at, null);
  assert.equal(store.advanceTaskStage(task.id, "EXECUTE").ok, true);
  const started = store.getTask(task.id);
  assert.ok(started?.started_at !== null);
  assert.ok(!Number.isNaN(Date.parse(started?.started_at as string)));
  assert.equal(started?.completed_at, null);
  assert.equal(started?.verification_status, "pending");

  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE });
  assert.equal(verify.ok, true);
  const done = store.getTask(task.id);
  assert.equal(done?.status, "verified_complete");
  assert.equal(done?.verification_status, "verified");
  assert.equal(done?.blocker, null);
  assert.ok(done?.completed_at !== null);
  assert.deepEqual(done?.evidence_references, ["src/lib/evidence.ts", "tests/evidence.test.ts"]);
  assert.ok((done?.version as number) > 3, "version advanced with each stage");
  assert.equal(store.getTaskDirectiveStatus(task.id), "VERIFIED");
});

test("§4 lifecycle: a rejected VERIFY records verification_status rejected and the blocker", () => {
  const { store, task } = newBuildTask();
  store.advanceTaskStage(task.id, "PLAN");
  store.advanceTaskStage(task.id, "EXECUTE");
  const versionBefore = store.getTask(task.id)?.version;
  const verify = store.advanceTaskStage(task.id, "VERIFY", { evidence: INVALID_EVIDENCE });
  assert.equal(verify.ok, false);
  const rejected = store.getTask(task.id);
  assert.equal(rejected?.verification_status, "rejected");
  assert.ok((rejected?.blocker ?? "").includes("VERIFY requires valid evidence"));
  assert.equal(rejected?.completed_at, null, "a rejected task is not complete");
  assert.equal(rejected?.status, "proposed");
  assert.equal(rejected?.version, (versionBefore as number) + 1);
  // A later valid VERIFY clears the blocker and verifies.
  assert.equal(store.advanceTaskStage(task.id, "VERIFY", { evidence: VALID_EVIDENCE }).ok, true);
  const done = store.getTask(task.id);
  assert.equal(done?.verification_status, "verified");
  assert.equal(done?.blocker, null);
});

test("attachEvidence fills evidence_references and bumps the version without verifying", () => {
  const { store, task } = newBuildTask();
  const attached = store.attachEvidence(task.id, VALID_EVIDENCE);
  assert.equal(attached.ok, true);
  assert.deepEqual(attached.task.evidence_references, ["src/lib/evidence.ts", "tests/evidence.test.ts"]);
  assert.equal(attached.task.version, 2);
  assert.equal(attached.task.verification_status, "pending");
});

test("audit log entries are hash-chained and verify clean", () => {
  const store = createFounderCommandStore();
  store.handleCommand("CEO, build a new AI SaaS product");
  store.handleCommand("Critic, audit the latest development");
  const log = store.getAuditLog();
  assert.ok(log.length > 0);
  assert.equal(log[0]?.prevHash, GENESIS_PREV_HASH);
  for (let i = 1; i < log.length; i++) {
    assert.equal(log[i]?.prevHash, log[i - 1]?.entryHash, `entry ${i} links to entry ${i - 1}`);
  }
  for (const entry of log) {
    assert.match(entry.prevHash, /^[0-9a-f]{64}$/);
    assert.match(entry.entryHash, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(store.verifyAuditChain(), { valid: true, brokenIndex: null, reason: null });
  assert.ok(store.serializeAuditLog().includes("entryHash"));
});

test("audit chain detects tampering with a copied log", () => {
  const store = createFounderCommandStore();
  store.handleCommand("CEO, build a new AI SaaS product");
  const log = store.getAuditLog();
  assert.equal(log.length, 2);
  const tampered = log.map((e) => ({ ...e, departments: [...e.departments] }));
  (tampered[1] as Record<string, unknown>).action = "parsed";
  const result = verifyAuditChain(tampered);
  assert.equal(result.valid, false);
  assert.equal(result.brokenIndex, 1);
  assert.equal(result.reason, "hash_mismatch");
  // The store's own log is untouched by mutating the copy.
  assert.deepEqual(store.verifyAuditChain(), { valid: true, brokenIndex: null, reason: null });
  assert.equal(store.getAuditLog()[1]?.action, "task_created");
});
