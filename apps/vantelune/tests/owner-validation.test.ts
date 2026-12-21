// Vantelune — owner-validation regression tests (D1 fix).
//
// The 10-task cycle showed the defect: C10-10 registered under owner
// "independent-critic", which is not a registered agent slug, and the
// engine accepted it. These tests pin the fix: unknown owners are
// rejected (store + API 400) with nothing created; the Critic alias
// resolves to a registered slug; all 18 registry slugs still register;
// every task the plan path registers has a registered owner.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";
import { AGENTS, resolveOwnerSlug } from "../src/agents.js";
import { startServer, type StartedServer } from "../src/server.js";

// Tests run loopback-only open-dev explicitly; production/default requires token.
process.env.VANTELUNE_ALLOW_OPEN_DEV = "1";
delete process.env.VANTELUNE_API_TOKEN;

function tempStore() {
  return createStore(mkdtempSync(join(tmpdir(), "vantelune-owner-")));
}

let started: StartedServer | null = null;

async function boot(): Promise<StartedServer> {
  if (!started) {
    started = await startServer(mkdtempSync(join(tmpdir(), "vantelune-owner-api-")), 0);
  }
  return started;
}

after(async () => {
  if (started) await started.close();
});

async function req(path: string, options?: { method?: string; body?: unknown }) {
  const server = await boot();
  const res = await fetch(`${server.url}${path}`, {
    method: options?.method ?? "GET",
    headers: { "content-type": "application/json" },
    body: options?.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

test("store: unknown owner is rejected — no task, no cycle, rejection audited", () => {
  const store = tempStore();
  const rejected = store.registerTask({
    id: "ghost-001",
    title: "Task for a nonexistent owner",
    businessValue: "Must not exist.",
    priority: 1,
    owner: "ghost-agent",
    idempotencyKey: "idem-ghost-001",
  });
  assert.equal(rejected.registered, false);
  assert.equal(rejected.reason, "unknown_owner");
  assert.equal(rejected.task, null);
  assert.equal(rejected.submittedOwner, "ghost-agent");
  // Nothing was created: no task, and the rejection did not start cycle-0001.
  assert.equal(store.getTasks().length, 0);
  assert.equal(store.getTask("ghost-001"), null);
  assert.equal(store.getCycles().length, 0);
  // The refusal is evidence, not a silent drop: it is in the audit chain.
  assert.ok(store.getAudit().some((entry) => entry.action === "task_register_rejected"));
  // The store is not poisoned: a registered owner still succeeds after.
  const ok = store.registerTask({
    id: "real-001",
    title: "Task for a real owner",
    businessValue: "Must exist.",
    priority: 1,
    owner: "vantelune-core-coordinator",
    idempotencyKey: "idem-real-001",
  });
  assert.equal(ok.registered, true);
  assert.equal(store.getTasks().length, 1);
  assert.equal(store.getCycles().length, 1);
});

test("store: 'independent-critic' alias registers under board-chair-governance", () => {
  const store = tempStore();
  const result = store.registerTask({
    id: "critic-001",
    title: "Independent Critic verification end-to-end",
    businessValue: "Verify the cycle with evidence.",
    priority: 1,
    owner: "independent-critic",
    idempotencyKey: "idem-critic-001",
  });
  assert.equal(result.registered, true);
  // The stored owner is always a registered slug — the alias is never stored.
  assert.equal(result.task?.owner, "board-chair-governance");
  assert.equal(result.submittedOwner, "independent-critic");
  assert.equal(result.resolvedOwner, "board-chair-governance");
  assert.ok(store.getTasks().every((task) => task.owner !== "independent-critic"));
  // The Critic task counts toward the governance agent it is exercised by.
  const live = store.getAgentLiveStatus("board-chair-governance");
  assert.equal(live?.tasks.total, 1);
});

test("store: all 18 registered slugs register without manual correction", () => {
  const store = tempStore();
  assert.equal(AGENTS.length, 18);
  for (const agent of AGENTS) {
    const result = store.registerTask({
      id: `mb-${agent.id}`,
      title: `First task for ${agent.name}`,
      businessValue: "Registry slug must register.",
      priority: 3,
      owner: agent.slug,
      idempotencyKey: `idem-mb-${agent.id}`,
    });
    assert.equal(result.registered, true, `slug ${agent.slug} must register`);
    assert.equal(result.task?.owner, agent.slug);
  }
  assert.equal(store.getTasks().length, 18);
  const owners = new Set(store.getTasks().map((task) => task.owner));
  assert.equal(owners.size, 18);
});

test("store: plan path registers steps only under registered owners", () => {
  const store = tempStore();
  const commands = [
    "Research the audit chain",
    "Report the current engine status",
    "Analyze the test failures",
    "Improve the dashboard refresh",
    "Operate the nightly check",
  ];
  let registeredSteps = 0;
  for (const command of commands) {
    const plan = store.createPlan(command);
    assert.ok(!("kind" in plan), `command "${command}" must build a plan, not a clarification`);
    if (plan.status !== "active") continue; // gated plans register nothing by design
    for (const step of plan.steps) {
      assert.notEqual(step.taskId, null, `step ${step.stepId} must be registered`);
      const task = store.getTask(step.taskId as string);
      assert.ok(task, `step ${step.stepId} must have an engine task`);
      assert.notEqual(resolveOwnerSlug(task.owner), null, `step owner ${task.owner} must resolve`);
      registeredSteps += 1;
    }
  }
  assert.ok(registeredSteps > 0, "at least one plan must register steps");
});

test("api: POST /api/tasks with unknown owner returns 400 and creates nothing", async () => {
  const rejected = await req("/api/tasks", {
    method: "POST",
    body: {
      id: "api-ghost-001",
      title: "Task for a nonexistent owner",
      businessValue: "Must not exist.",
      priority: 1,
      owner: "ghost-agent",
    },
  });
  assert.equal(rejected.status, 400);
  assert.match(String(rejected.body.error), /unknown owner: 'ghost-agent'/);
  assert.match(String(rejected.body.error), /not a registered agent slug/);
  assert.equal(rejected.body.task, null);

  const listed = await req("/api/tasks");
  const tasks = listed.body.tasks as Array<Record<string, unknown>>;
  assert.equal(tasks.find((t) => t.id === "api-ghost-001"), undefined);

  // The rejected id was never consumed: a registered owner can use it.
  const ok = await req("/api/tasks", {
    method: "POST",
    body: {
      id: "api-ghost-001",
      title: "Task for a real owner",
      businessValue: "Must exist.",
      priority: 1,
      owner: "vantelune-core-coordinator",
    },
  });
  assert.equal(ok.status, 201);
});

test("api: POST /api/tasks with 'independent-critic' returns 201 under board-chair-governance", async () => {
  const result = await req("/api/tasks", {
    method: "POST",
    body: {
      id: "api-critic-001",
      title: "Independent Critic verification end-to-end",
      businessValue: "Verify the cycle with evidence.",
      priority: 1,
      owner: "independent-critic",
    },
  });
  assert.equal(result.status, 201);
  const task = result.body.task as Record<string, unknown>;
  assert.equal(task.owner, "board-chair-governance");
});
