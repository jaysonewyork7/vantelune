// Vantelune — Memory System recovery test.
//
// The store is persistent and recoverable: restart the server on the
// same data directory and prove the state (tasks, cycles, plans,
// objectives, audit chain) survives intact. This is the recovery path
// for the Memory System (Agentic Intelligence Engine, part 04).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type StartedServer } from "../src/server.js";

// Tests run loopback-only open-dev explicitly; production/default requires token.
process.env.VANTELUNE_ALLOW_OPEN_DEV = "1";
delete process.env.VANTELUNE_API_TOKEN;

const dir = mkdtempSync(join(tmpdir(), "vantelune-recovery-"));
let first: StartedServer | null = null;
let second: StartedServer | null = null;

after(async () => {
  if (first) await first.close();
  if (second) await second.close();
});

async function post(server: StartedServer, path: string, body: unknown) {
  const res = await fetch(`${server.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function get(server: StartedServer, path: string) {
  const res = await fetch(`${server.url}${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("restart recovery: state + audit chain survive a server restart", async () => {
  first = await startServer(dir, 0);

  // Do real work before the restart.
  const registered = await post(first, "/api/tasks", {
    id: "rec-1",
    title: "Recovery probe task",
    businessValue: "Prove state survives a restart.",
    priority: 1,
    owner: "vantelune-core-coordinator",
    idempotencyKey: "idem-rec-1",
  });
  assert.equal(registered.status, 201);
  await post(first, "/api/tasks/claim", { workerId: "recovery-test" });
  const completed = await post(first, "/api/tasks/rec-1/complete", {
    evidence: {
      filesChanged: ["apps/vantelune/src/store.ts"],
      buildResults: [{ command: "npm test", exitCode: 0 }],
      verificationInstructions: ["Re-run npm test."],
      executionLogs: ["npm test: pass"],
    },
  });
  assert.equal(completed.status, 200);
  const objective = await post(first, "/api/objectives", {
    statement: "Prove recovery after restart",
  });
  assert.equal(objective.status, 201);
  const plan = await post(first, "/api/plans", {
    command: "Report the current engine status",
  });
  assert.equal(plan.status, 201);

  const before = await get(first, "/api/health");
  const beforeSummary = before.body.summary as { tasks: { total: number; completed: number } };
  assert.equal(beforeSummary.tasks.completed, 1);

  // Restart: new server process, same data directory.
  await first.close();
  first = null;
  second = await startServer(dir, 0);

  const health = await get(second, "/api/health");
  assert.equal(health.status, 200);
  const summary = health.body.summary as {
    tasks: { total: number; completed: number };
    cycles: number;
    auditValid: boolean;
    auditEntries: number;
    objectives: number;
    plans: { total: number };
  };
  assert.equal(summary.tasks.total, 4);
  assert.equal(summary.tasks.completed, 1);
  assert.equal(summary.cycles, 1);
  assert.equal(summary.auditValid, true);
  assert.ok(summary.auditEntries > 0);
  assert.equal(summary.objectives, 1);
  assert.equal(summary.plans.total, 1);

  const tasks = await get(second, "/api/tasks");
  const found = (tasks.body.tasks as Array<Record<string, unknown>>).find((t) => t.id === "rec-1");
  assert.equal(found?.status, "completed");
  assert.equal(found?.directiveStatus, "VERIFIED");

  const audit = await get(second, "/api/audit");
  const os = audit.body.os as Record<string, unknown>;
  assert.equal(os.valid, true);

  const objectives = await get(second, "/api/objectives");
  assert.equal((objectives.body.objectives as unknown[]).length, 1);
  const plans = await get(second, "/api/plans");
  assert.equal((plans.body.plans as unknown[]).length, 1);
});
