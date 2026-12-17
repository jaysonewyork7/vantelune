// Vantelune — Agentic Intelligence Engine loop, end to end.
//
// One Founder objective, through the whole loop, with real execution
// records and controlled time:
//   objective → Planning Engine breaks it into steps → CEO Intelligence
//   prioritises → specialists claim steps → evidence-gated verification
//   → a failure is detected and recovered safely (bounded retry) → the
//   next authorised cycle auto-starts → outcomes recorded, audit chain
//   valid. No simulated agents, no invented achievements.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";
import type { Evidence } from "../../vantelune-core/src/lib/evidence.js";

const evidence: Evidence = {
  filesChanged: ["src/store.ts"],
  buildResults: [{ command: "npm test", exitCode: 0 }],
  verificationInstructions: ["Re-run npm test and check the audit log."],
  executionLogs: ["npm test: pass"],
};

test("agentic loop: objective → plan → execute → fail → recover → next cycle → verified", () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-loop-")));
  const base = new Date("2026-12-08T16:00:00.000Z");

  // 1. Founder objective in (CEO Intelligence).
  const objective = store.createObjective(
    "Report the current engine status and verify the audit chain",
  );
  assert.equal(objective.id, "obj-0001");

  // 2. Planning Engine breaks it into finite gated steps. The plan
  //    command is REPORT ("Report the current engine status"); the
  //    audit-chain wording lives in the objective, not the command,
  //    because the classifier ranks "audit" above REPORT.
  const plan = store.createPlan("Report the current engine status", base);
  assert.ok(!("kind" in plan));
  if ("kind" in plan) return;
  assert.equal(plan.status, "active");
  assert.equal(plan.steps.length, 3);
  const [step1, step2, step3] = plan.steps.map((step) => step.stepId);
  assert.ok(step1 && step2 && step3);

  // 3. CEO Intelligence prioritises: step 1 first (priority 1 + keyword matches).
  const ranked = store.getPriorities().ranked;
  assert.equal(ranked[0]?.taskId, step1);
  assert.match((ranked[0]?.reasons ?? []).join(" "), /obj-0001/);

  // 4. Execute step 1 with evidence-gated verification.
  let claimed = store.claimNext("worker-1", base);
  assert.equal(claimed?.id, step1);
  let done = store.completeTask(step1 as string, evidence, base);
  assert.equal(done.completed, true);
  assert.equal(store.getTask(step1 as string)?.directiveStatus, "VERIFIED");

  // 5. Completing step 1 completed cycle-0001 (its only task) → the next
  //    authorised cycle auto-started with the remaining plan steps.
  let cycles = store.getCycles();
  assert.equal(cycles.length, 2);
  assert.equal(cycles[0]?.completedAt !== null, true);
  assert.equal(cycles[1]?.id, "cycle-0002");
  assert.equal(cycles[1]?.autoStarted, true);
  assert.deepEqual(cycles[1]?.taskIds, [step2, step3]);

  // 6. Step 2 fails once: failure detected, bounded retry scheduled.
  claimed = store.claimNext("worker-1", base);
  assert.equal(claimed?.id, step2);
  let failed = store.failTask(step2 as string, "evidence check failed", base);
  assert.equal(failed.failed, true);
  assert.equal(failed.outcome, "pending");
  assert.equal(failed.task?.attempts, 1);
  assert.ok(failed.task?.nextAttemptAt !== null);

  // Too early to retry: the backoff has not elapsed, nothing is claimable.
  assert.equal(store.claimNext("worker-1", new Date(base.getTime() + 30_000)), null);

  // 7. Recovery: after the backoff, step 2 is claimed again and completes
  //    with evidence — the failure did not lose the work or loop forever.
  const retryAt = new Date(base.getTime() + 61_000);
  claimed = store.claimNext("worker-1", retryAt);
  assert.equal(claimed?.id, step2);
  done = store.completeTask(step2 as string, evidence, retryAt);
  assert.equal(done.completed, true);

  // 8. A follow-up task registered after cycle-0002 started is picked up
  //    by the next automatic cycle when cycle-0002 completes.
  store.registerTask(
    {
      id: "follow-up-1",
      title: "File the loop outcome in the execution log",
      businessValue: "Record the loop result.",
      priority: 5,
      owner: "vantelune-ceo",
    },
    retryAt,
  );
  claimed = store.claimNext("worker-1", retryAt);
  assert.equal(claimed?.id, step3);
  done = store.completeTask(step3 as string, evidence, retryAt);
  assert.equal(done.completed, true);

  cycles = store.getCycles();
  assert.equal(cycles.length, 3);
  assert.equal(cycles[1]?.completedAt !== null, true);
  assert.equal(cycles[2]?.id, "cycle-0003");
  assert.equal(cycles[2]?.autoStarted, true);
  assert.deepEqual(cycles[2]?.taskIds, ["follow-up-1"]);

  claimed = store.claimNext("worker-1", retryAt);
  assert.equal(claimed?.id, "follow-up-1");
  done = store.completeTask("follow-up-1", evidence, retryAt);
  assert.equal(done.completed, true);
  assert.equal(store.getCycles()[2]?.completedAt !== null, true);

  // 9. Outcomes recorded: 4 tasks completed, 3 cycles, 0 failed.
  const summary = store.getEngineSummary();
  assert.equal(summary.tasks.total, 4);
  assert.equal(summary.tasks.completed, 4);
  assert.equal(summary.tasks.deadLettered, 0);
  assert.equal(summary.cycles, 3);
  assert.equal(summary.totalCostUsd, 0);

  // 10. Independent verification: both hash chains valid; each completed
  //     task emitted exactly one evidence_recorded event (F10 avoidance).
  assert.equal(store.verifyAudit().valid, true);
  assert.equal(store.verifyEngineLog().valid, true);
  for (const taskId of [step1, step2, step3, "follow-up-1"]) {
    const evidenceEvents = store
      .getEventsForTask(taskId as string)
      .filter((event) => event.type === "evidence_recorded");
    assert.equal(evidenceEvents.length, 1);
  }

  // 11. Independent performance evaluation, from real task records only.
  assert.equal(store.getAgentLiveStatus("MB-06")?.performance.verifiedCompleted, 1);
  assert.equal(store.getAgentLiveStatus("MB-03")?.performance.verifiedCompleted, 1);
  assert.equal(store.getAgentLiveStatus("MB-02")?.performance.verifiedCompleted, 1);
  assert.equal(store.getAgentLiveStatus("MB-16")?.performance.verifiedCompleted, 1);
  assert.equal(store.getAgentLiveStatus("MB-06")?.performance.successRate, 1);
  // Agents with no assigned tasks stay honestly at 0, success rate n/a.
  assert.equal(store.getAgentLiveStatus("MB-09")?.performance.assigned, 0);
  assert.equal(store.getAgentLiveStatus("MB-09")?.performance.successRate, null);
});
