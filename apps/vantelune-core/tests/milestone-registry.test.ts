// Milestone + test-run registry (Order 01).
// Local only: no D1, no deployment, no external connections. Same style
// as the other tests in this directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import { createMilestoneRegistry } from "../src/lib/milestone-registry.ts";

test("milestones get stable ids and statuses can change", () => {
  const registry = createMilestoneRegistry();
  const first = registry.createMilestone({
    title: "Persistent autonomy engine built",
    owner: "vantelune-ceo",
    target: "Engine + runner demonstrated with evidence",
  });
  assert.equal(first.id, "m-0001");
  assert.equal(first.status, "proposed");
  const second = registry.createMilestone({
    title: "One complete autonomous cycle",
    owner: "vantelune-ceo",
    target: "10 tasks executed and verified",
    status: "active",
  });
  assert.equal(second.id, "m-0002");
  assert.equal(second.status, "active");

  const updated = registry.setMilestoneStatus("m-0001", "active");
  assert.equal(updated?.status, "active");
  assert.equal(registry.setMilestoneStatus("m-9999", "active"), null);
  assert.equal(registry.getMilestone("m-0001")?.title, "Persistent autonomy engine built");
  assert.equal(registry.listMilestones().length, 2);
});

test("test runs get stable ids and can link to a milestone", () => {
  const registry = createMilestoneRegistry();
  const milestone = registry.createMilestone({
    title: "Vantelune Core re-verified",
    owner: "vantelune-core-coordinator",
    target: "159 tests pass",
  });
  const run = registry.recordTestRun({
    command: "npm test",
    exitCode: 0,
    passed: 159,
    failed: 0,
    durationMs: 1234,
    milestoneId: milestone.id,
  });
  assert.equal(run.id, "tr-0001");
  assert.equal(run.milestoneId, "m-0001");
  assert.equal(run.exitCode, 0);

  const unlinked = registry.recordTestRun({
    command: "npx tsc --noEmit",
    exitCode: 0,
    passed: 0,
    failed: 0,
    durationMs: 500,
  });
  assert.equal(unlinked.id, "tr-0002");
  assert.equal(unlinked.milestoneId, null);

  assert.equal(registry.getTestRun("tr-0001")?.command, "npm test");
  assert.equal(registry.listTestRuns().length, 2);
  assert.equal(registry.listTestRuns("m-0001").length, 1);
  assert.equal(registry.listTestRuns("m-9999").length, 0);
});

test("serialize/deserialize round-trip preserves ids and counters", () => {
  const registry = createMilestoneRegistry();
  registry.createMilestone({ title: "M1", owner: "a", target: "t" });
  registry.recordTestRun({ command: "npm test", exitCode: 0, passed: 10, failed: 0, durationMs: 100, milestoneId: "m-0001" });

  const restored = createMilestoneRegistry();
  assert.equal(restored.deserialize(registry.serialize()), true);
  assert.equal(restored.getMilestone("m-0001")?.title, "M1");
  assert.equal(restored.getTestRun("tr-0001")?.passed, 10);
  // Counters continue: no id is ever reused.
  assert.equal(restored.createMilestone({ title: "M2", owner: "a", target: "t" }).id, "m-0002");
  assert.equal(restored.recordTestRun({ command: "x", exitCode: 0, passed: 0, failed: 0, durationMs: 0 }).id, "tr-0002");
});

test("deserialize rejects malformed state", () => {
  const registry = createMilestoneRegistry();
  assert.equal(registry.deserialize("not json"), false);
  assert.equal(registry.deserialize(JSON.stringify({ version: 2, milestones: [], testRuns: [] })), false);
  assert.equal(registry.listMilestones().length, 0);
});
