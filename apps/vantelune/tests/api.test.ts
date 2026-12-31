// Vantelune — API smoke test.
//
// Starts the real server on an ephemeral port (127.0.0.1) with an
// isolated temp data dir, then exercises every endpoint and asserts real
// responses. This is the same shape as the manual curl smoke test in the
// README.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type StartedServer } from "../src/server.js";
import { defaultVanteluneCoreRoot } from "../src/foundation.js";

// Tests run loopback-only open-dev explicitly; production/default requires token.
process.env.VANTELUNE_ALLOW_OPEN_DEV = "1";
delete process.env.VANTELUNE_API_TOKEN;

let started: StartedServer | null = null;

async function boot(): Promise<StartedServer> {
  if (!started) {
    started = await startServer(mkdtempSync(join(tmpdir(), "vantelune-api-")), 0);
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

test("health: live summary, 0 tasks, foundation labelled as Vantelune Core's", async () => {
  const { status, body } = await req("/api/health");
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.product, "vantelune");
  assert.equal(body.localOnly, true);
  const foundation = body.foundation as Record<string, unknown>;
  assert.equal(foundation.product, "Vantelune Core");
  assert.equal(foundation.testsPassed, 195);
  assert.equal(foundation.testsFailed, 0);
  assert.equal(foundation.tasksCompleted, 41);
  assert.equal(foundation.cyclesCompleted, 6);
  // F4: live-read provenance is visible — asOf date, source path, and a
  // stale flag that is honest about whether the live state file existed.
  // In a developer workspace the file exists (stale: false); in a fresh
  // checkout (e.g. GitHub CI) it does not and the recorded snapshot is
  // returned (stale: true). Either way the counts are the recorded values.
  const liveState = join(defaultVanteluneCoreRoot(), ".autonomy", "state.json");
  if (existsSync(liveState)) {
    assert.equal(foundation.stale, false);
    assert.match(String(foundation.source), /vantelune-core\/\.autonomy\/state\.json$/);
  } else {
    assert.equal(foundation.stale, true);
    assert.equal(foundation.source, "recorded snapshot");
    assert.match(String(foundation.note), /stale/);
  }
  assert.ok(!Number.isNaN(Date.parse(String(foundation.asOf))));
  assert.match(String(foundation.note), /snapshot — re-verify/);
  const summary = body.summary as { tasks: { total: number; completed: number }; cycles: number };
  assert.equal(summary.tasks.total, 0);
  assert.equal(summary.tasks.completed, 0);
  assert.equal(summary.cycles, 0);
});

test("agents: all 18 with missions, registry status and live status", async () => {
  const { status, body } = await req("/api/agents");
  assert.equal(status, 200);
  const agents = body.agents as Array<Record<string, unknown>>;
  assert.equal(agents.length, 18);
  const ceo = agents.find((a) => a.id === "MB-16");
  assert.equal(ceo?.name, "Vantelune CEO");
  assert.equal(ceo?.department, "Executive");
  assert.equal(ceo?.missionStatus, "executing");
  const researcher = agents.find((a) => a.id === "MB-02");
  assert.equal(researcher?.missionStatus, "blocked");
  assert.match(String(researcher?.blocker ?? ""), /v1.3/);
  for (const agent of agents) {
    const live = agent.live as Record<string, unknown>;
    assert.equal(live.status, "IDLE");
  }
});

test("tasks: register, duplicate 409, claim, invalid evidence 400, complete, verify", async () => {
  const registered = await req("/api/tasks", {
    method: "POST",
    body: {
      id: "api-001",
      title: "API smoke task",
      businessValue: "Prove the API works.",
      priority: 1,
      owner: "vantelune-core-coordinator",
      idempotencyKey: "idem-api-001",
    },
  });
  assert.equal(registered.status, 201);
  const task = registered.body.task as Record<string, unknown>;
  assert.equal(task.id, "api-001");
  assert.equal(task.status, "pending");

  const duplicate = await req("/api/tasks", {
    method: "POST",
    body: {
      id: "api-001",
      title: "Duplicate",
      businessValue: "Duplicate.",
      priority: 1,
      owner: "vantelune-core-coordinator",
    },
  });
  assert.equal(duplicate.status, 409);

  const claimed = await req("/api/tasks/claim", { method: "POST", body: { workerId: "api-test" } });
  assert.equal(claimed.status, 200);
  assert.equal((claimed.body.task as Record<string, unknown>).id, "api-001");

  const invalid = await req("/api/tasks/api-001/complete", {
    method: "POST",
    body: { evidence: { filesChanged: [], buildResults: [], verificationInstructions: [] } },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, "cannot complete: invalid_evidence");
  assert.ok(Array.isArray(invalid.body.missing));

  const completed = await req("/api/tasks/api-001/complete", {
    method: "POST",
    body: {
      evidence: {
        filesChanged: ["apps/vantelune/src/server.ts"],
        buildResults: [{ command: "npm test", exitCode: 0 }],
        verificationInstructions: ["Re-run npm test."],
        executionLogs: ["npm test: pass"],
      },
    },
  });
  assert.equal(completed.status, 200);
  assert.equal((completed.body.task as Record<string, unknown>).status, "completed");

  const listed = await req("/api/tasks");
  const found = (listed.body.tasks as Array<Record<string, unknown>>).find((t) => t.id === "api-001");
  assert.equal(found?.directiveStatus, "VERIFIED");
});

test("founder command: parsed command proposes a task; unclear command asks one question", async () => {
  const built = await req("/api/command", {
    method: "POST",
    body: { command: "Build the weekly Vantelune Core status report" },
  });
  assert.equal(built.status, 201);
  assert.equal(built.body.kind, "task");
  const task = built.body.task as Record<string, unknown>;
  assert.equal(task.status, "proposed");
  assert.equal(task.category, "BUILD");
  assert.equal(task.owner, "Vantelune Core Coordinator");
  assert.equal(task.approvalGate, true);

  const unclear = await req("/api/command", {
    method: "POST",
    body: { command: "hello there" },
  });
  assert.equal(unclear.status, 200);
  assert.equal(unclear.body.kind, "clarification");
  assert.match(String(unclear.body.question ?? ""), /build, research, grow/);

  const listed = await req("/api/command/tasks");
  assert.equal((listed.body.tasks as unknown[]).length, 1);
});

test("consequential guard: payment attempt is refused with 403", async () => {
  const { status, body } = await req("/api/consequential", {
    method: "POST",
    body: { kind: "payment", idempotencyKey: "pay-smoke-1", detail: "smoke test payment" },
  });
  assert.equal(status, 403);
  const attempt = body.attempt as Record<string, unknown>;
  assert.equal(attempt.executed, false);
  assert.equal(attempt.reason, "founder_approval_required");
});

test("audit, cycles, milestones, events, and the UI all answer", async () => {
  const audit = await req("/api/audit");
  assert.equal(audit.status, 200);
  const os = audit.body.os as Record<string, unknown>;
  const engine = audit.body.engine as Record<string, unknown>;
  assert.equal(os.valid, true);
  assert.equal(engine.valid, true);
  assert.ok((os.entries as unknown[]).length > 0);

  const cycles = await req("/api/cycles");
  assert.equal(cycles.status, 200);
  assert.equal((cycles.body.cycles as unknown[]).length, 1);
  assert.equal((cycles.body.current as Record<string, unknown>).id, "cycle-0001");

  const milestones = await req("/api/milestones");
  assert.equal(milestones.status, 200);
  assert.equal((milestones.body.milestones as unknown[]).length, 3);
  assert.equal((milestones.body.testRuns as unknown[]).length, 0);

  const events = await req("/api/events");
  assert.equal(events.status, 200);
  assert.ok((events.body.events as unknown[]).length > 0);

  const server = await boot();
  const page = await fetch(`${server.url}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Vantelune — Command Centre/);
  assert.match(html, /Founder Command/);
  const appJs = await fetch(`${server.url}/app.js`);
  assert.equal(appJs.status, 200);
});
