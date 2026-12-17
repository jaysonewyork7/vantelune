// Vantelune — CEO Intelligence (priorities) + Planning Engine tests.
//
// Objectives in → prioritised list out (with recorded reasons); command
// in → finite gated steps out. Gated plans stay proposed and register
// nothing until the Founder approves.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";
import { buildPlan } from "../src/planning.js";
import { parseCommand } from "../../vantelune-core/src/lib/founder-command.js";

function tempStore() {
  return createStore(mkdtempSync(join(tmpdir(), "vantelune-plan-")));
}

test("planning engine: REPORT command becomes 3 chained steps", () => {
  // Note: "verify the audit chain" contains "audit", which the
  // founder-command classifier ranks above REPORT — so the REPORT
  // command here deliberately says "status" only.
  const parsed = parseCommand("Report the current engine status");
  assert.equal(parsed.kind, "parsed");
  if (parsed.kind !== "parsed") return;
  const plan = buildPlan(parsed, 1);
  assert.equal(plan.id, "plan-0001");
  assert.equal(plan.category, "REPORT");
  assert.equal(plan.approvalRequired, false);
  assert.equal(plan.steps.length, 3);
  assert.equal(plan.steps[0]?.dependsOn, null);
  assert.equal(plan.steps[1]?.dependsOn, "plan-0001-s1");
  assert.equal(plan.steps[2]?.dependsOn, "plan-0001-s2");
  assert.equal(plan.steps[0]?.owner, "vantelune-core-meeting-notes");
  assert.equal(plan.steps[1]?.owner, "vantelune-core-drafter");
  assert.equal(plan.steps[2]?.owner, "vantelune-core-researcher");
  for (const step of plan.steps) {
    assert.ok(step.verificationCriteria.length > 0);
    assert.equal(step.taskId, null);
  }
});

test("planning engine: BUILD is gated, RESEARCH is not", () => {
  const build = parseCommand("Build the weekly report");
  assert.equal(build.kind, "parsed");
  if (build.kind !== "parsed") return;
  assert.equal(buildPlan(build, 1).approvalRequired, true);
  assert.equal(buildPlan(build, 1).steps.length, 4);

  const research = parseCommand("Research the Vantelune Core test suite");
  assert.equal(research.kind, "parsed");
  if (research.kind !== "parsed") return;
  assert.equal(buildPlan(research, 2).approvalRequired, false);
  assert.equal(buildPlan(research, 2).steps.length, 3);
});

test("store.createPlan: non-gated plan registers chained engine tasks", () => {
  const store = tempStore();
  const plan = store.createPlan("Report the current engine status");
  assert.ok(!("kind" in plan));
  if ("kind" in plan) return;
  assert.equal(plan.status, "active");
  assert.equal(plan.steps.length, 3);
  const tasks = store.getTasks();
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks[0]?.dependencies, []);
  assert.deepEqual(tasks[1]?.dependencies, [tasks[0]?.id]);
  assert.deepEqual(tasks[2]?.dependencies, [tasks[1]?.id]);
  assert.equal(tasks[0]?.owner, "vantelune-core-meeting-notes");
  assert.equal(store.getPlans().length, 1);
  // Cycle-0001 started on the first step registration.
  assert.equal(store.getCycles().length, 1);
});

test("store.createPlan: gated BUILD plan stays proposed and registers nothing", () => {
  const store = tempStore();
  const plan = store.createPlan("Build the weekly Vantelune Core status report");
  assert.ok(!("kind" in plan));
  if ("kind" in plan) return;
  assert.equal(plan.status, "proposed");
  assert.equal(plan.approvalRequired, true);
  assert.equal(plan.steps.every((step) => step.taskId === null), true);
  assert.equal(store.getTasks().length, 0);
  assert.equal(store.getCycles().length, 0);
  assert.equal(store.getPlans().length, 1);
});

test("store.createPlan: unclear command returns one clarification question", () => {
  const store = tempStore();
  const result = store.createPlan("hello there");
  assert.equal((result as { kind: string }).kind, "clarification");
  assert.equal(store.getPlans().length, 0);
  assert.equal(store.getTasks().length, 0);
});

test("priorities (F1): a higher-scored task blocked by an incomplete dependency ranks below ready tasks, and ranks by score once the dependency completes", () => {
  const store = tempStore();
  // Score math (objective "Verify the audit chain", department
  // "Executive (Security & Governance)", both governance tasks match):
  //   s2: priority 3 → 70 base + 25 department + 45 (3 shared keywords) = 140
  //   s3: priority 1 → 90 base + 25 department + 30 (2 shared keywords) = 145
  //   s1: priority 5 → 50 base, no keyword/department match = 50
  // Score order alone would put s3 first — but s3 depends on s2, so
  // while s2 is incomplete s2 must rank above s3, with the annotation.
  store.registerTask({
    id: "s2",
    title: "Verify the audit chain status",
    businessValue: "Audit chain review.",
    priority: 3,
    owner: "board-chair-governance",
  });
  store.registerTask({
    id: "s3",
    title: "Verify the audit report",
    businessValue: "Report findings.",
    priority: 1,
    owner: "board-chair-governance",
    dependencies: ["s2"],
  });
  store.registerTask({
    id: "s1",
    title: "File the weekly update",
    businessValue: "Weekly update.",
    priority: 5,
    owner: "vantelune-core-drafter",
  });
  store.createObjective("Verify the audit chain", "Executive (Security & Governance)");

  let ranked = store.getPriorities().ranked;
  const byId = (id: string) => ranked.find((r) => r.taskId === id);
  assert.equal(byId("s2")?.score, 140);
  assert.equal(byId("s3")?.score, 145);
  assert.equal(byId("s1")?.score, 50);
  assert.deepEqual(
    ranked.map((r) => r.taskId),
    ["s2", "s1", "s3"],
    "s3 scores highest but is demoted below every dependency-ready task",
  );
  assert.deepEqual(byId("s3")?.blockedByDependencies, ["s2"]);
  assert.match((byId("s3")?.reasons ?? []).join(" "), /blocked by incomplete dependencies: s2/);
  assert.deepEqual(byId("s2")?.blockedByDependencies, []);

  // Complete s2 (claimNext is dependency-aware and picks s2 first);
  // s3 is then dependency-ready and ranks by score again.
  const claimed = store.claimNext("worker-1");
  assert.equal(claimed?.id, "s2");
  const done = store.completeTask("s2", {
    filesChanged: ["src/store.ts"],
    buildResults: [{ command: "npm test", exitCode: 0 }],
    verificationInstructions: ["Re-run npm test."],
    executionLogs: ["npm test: pass"],
  });
  assert.equal(done.completed, true);

  ranked = store.getPriorities().ranked;
  assert.deepEqual(
    ranked.map((r) => r.taskId),
    ["s3", "s1"],
    "with s2 completed, s3 ranks by score again (145 first)",
  );
  assert.equal(ranked[0]?.score, 145);
  assert.deepEqual(ranked[0]?.blockedByDependencies, []);
});

test("priorities: objective keyword + department matches raise rank, with reasons", () => {
  const store = tempStore();
  store.registerTask({
    id: "t-audit",
    title: "Verify the audit chain",
    businessValue: "Prove the audit log is intact.",
    priority: 3,
    owner: "board-chair-governance",
  });
  store.registerTask({
    id: "t-other",
    title: "Write a draft update",
    businessValue: "Draft update.",
    priority: 1,
    owner: "vantelune-core-drafter",
  });
  // Without objectives, engine priority 1 wins.
  let ranked = store.getPriorities().ranked;
  assert.equal(ranked[0]?.taskId, "t-other");

  // Objective about the audit chain, for the governance department:
  // keyword matches + department match lift the audit task above it.
  store.createObjective("Verify the audit chain and report integrity", "Executive (Security & Governance)");
  ranked = store.getPriorities().ranked;
  assert.equal(ranked[0]?.taskId, "t-audit");
  assert.ok(ranked[0]?.score !== undefined && ranked[0].score > (ranked[1]?.score ?? 0));
  assert.match((ranked[0]?.reasons ?? []).join(" "), /audit/);
  assert.match((ranked[0]?.reasons ?? []).join(" "), /obj-0001/);
  assert.equal(store.getObjectives().length, 1);
});
