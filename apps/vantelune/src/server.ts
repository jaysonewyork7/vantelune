// Vantelune — local HTTP server.
//
// Node http server, binds 127.0.0.1 only, ephemeral port by default
// (PORT env or 0). Serves the command-centre UI from public/ and a JSON
// API backed by the persistent store (src/store.ts). Local only: no
// deployment, no external connections, no credentials, no paid services.
//
// API:
//   GET  /api/health            — product, foundation provenance, live summary
//   GET  /api/agents            — 18 agents + mission status + live status
//   GET  /api/tasks             — engine tasks (with event-derived status)
//   POST /api/tasks             — register a task (engine; duplicates 409, unknown owner 400)
//   POST /api/tasks/claim       — claim next due task {workerId}
//   POST /api/tasks/:id/complete — complete with evidence {evidence}
//   POST /api/tasks/:id/fail    — fail with evidence {error}
//   GET  /api/cycles            — engine cycles
//   POST /api/cycles/start      — start next cycle when due {autoStarted?}
//   GET  /api/objectives        — CEO Intelligence objectives
//   POST /api/objectives        — record an objective {statement, department?}
//   GET  /api/priorities        — objectives + ranked open tasks with reasons
//   GET  /api/plans             — Planning Engine plans
//   POST /api/plans             — build a plan from a command {command}
//   POST /api/command           — Founder Command {command} → proposed task
//   GET  /api/command/tasks     — proposed Founder tasks
//   POST /api/consequential     — guarded consequential attempt {kind, idempotencyKey, detail}
//   GET  /api/audit             — OS audit chain + engine log, both verified
//   GET  /api/milestones        — milestones + test runs
//   GET  /api/events            — Mission Control event feed (?taskId=)
//
// Run: npm start (PORT env optional). Started by tests on an ephemeral
// port via startServer().

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createStore, FOUNDATION, type VanteluneStore } from "./store.js";
import { isConsequentialKind } from "./guard.js";
import type { Evidence } from "../../vantelune-core/src/lib/evidence.js";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_ROOT = resolve(process.env.VANTELUNE_WORKSPACE_ROOT ?? join(PROJECT_ROOT, "..", ".."));

// Evidence truth check (server layer): claimed files must exist inside the
// workspace; a supplied commitHash must at least be a full SHA. Passing this
// makes evidence CLAIMED, never VERIFIED — Critic attestation is separate.
function verifyEvidenceTruth(evidence: Evidence): string[] {
  const problems: string[] = [];
  for (const file of evidence.filesChanged ?? []) {
    if (typeof file !== "string" || file.trim().length === 0) continue;
    const abs = resolve(WORKSPACE_ROOT, file);
    const rel = relative(WORKSPACE_ROOT, abs);
    if (rel.startsWith(".." + sep) || rel === "..") {
      problems.push(`filesChanged escapes workspace: ${file}`);
    } else if (!existsSync(abs)) {
      problems.push(`filesChanged not found in workspace: ${file}`);
    }
  }
  if (evidence.commitHash != null && !/^[0-9a-f]{40}$/i.test(evidence.commitHash)) {
    problems.push("commitHash is not a full 40-char SHA");
  }
  return problems;
}
const PUBLIC_DIR = join(PROJECT_ROOT, "public");
const DEFAULT_DATA_DIR = join(PROJECT_ROOT, "data");

const MAX_BODY_BYTES = 256 * 1024;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(payload);
}

function sendText(res: ServerResponse, status: number, text: string, contentType = "text/plain; charset=utf-8"): void {
  res.writeHead(status, { "content-type": contentType });
  res.end(text);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new Error("request body too large");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  if (text.trim().length === 0) return {};
  return JSON.parse(text) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface StartedServer {
  store: VanteluneStore;
  port: number;
  url: string;
  close(): Promise<void>;
}

export function createRequestHandler(store: VanteluneStore) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      const method = req.method ?? "GET";

      // ---- Static UI ----
      if (method === "GET" && (path === "/" || path === "/index.html" || path === "/app.js" || path === "/styles.css")) {
        const file = path === "/" ? "index.html" : path.slice(1);
        const filePath = join(PUBLIC_DIR, file);
        if (!existsSync(filePath)) {
          sendText(res, 404, "not found");
          return;
        }
        const ext = file.slice(file.lastIndexOf("."));
        const content = await readFile(filePath, "utf-8");
        sendText(res, 200, content, MIME[ext] ?? "text/plain; charset=utf-8");
        return;
      }

      // ---- Health ----
      if (method === "GET" && path === "/api/health") {
        sendJson(res, 200, {
          ok: true,
          product: "vantelune",
          version: "0.1.0",
          localOnly: true,
          foundation: FOUNDATION,
          summary: store.getEngineSummary(),
        });
        return;
      }

      // ---- Agents ----
      if (method === "GET" && path === "/api/agents") {
        const agents = store.getAgents().map((agent) => ({
          ...agent,
          live: store.getAgentLiveStatus(agent.id),
        }));
        sendJson(res, 200, { agents });
        return;
      }

      // ---- Tasks ----
      if (method === "GET" && path === "/api/tasks") {
        sendJson(res, 200, { tasks: store.getTasks() });
        return;
      }

      if (method === "POST" && path === "/api/tasks") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || typeof body.title !== "string" || body.title.trim().length === 0) {
          sendJson(res, 400, { error: "title (non-empty string) is required" });
          return;
        }
        if (typeof body.owner !== "string" || body.owner.trim().length === 0) {
          sendJson(res, 400, { error: "owner (agent slug) is required" });
          return;
        }
        const id =
          typeof body.id === "string" && body.id.trim().length > 0
            ? body.id.trim()
            : `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const result = store.registerTask({
          id,
          title: body.title.trim(),
          businessValue: typeof body.businessValue === "string" ? body.businessValue : body.title.trim(),
          priority: typeof body.priority === "number" ? body.priority : 3,
          owner: body.owner.trim(),
          idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
          dependencies: Array.isArray(body.dependencies) ? body.dependencies.filter((d): d is string => typeof d === "string") : undefined,
          maxAttempts: typeof body.maxAttempts === "number" ? body.maxAttempts : undefined,
        });
        if (!result.registered) {
          if (result.reason === "unknown_owner") {
            sendJson(res, 400, {
              error: `unknown owner: '${body.owner.trim()}' is not a registered agent slug`,
              task: null,
            });
            return;
          }
          sendJson(res, 409, { error: `duplicate task: ${result.reason}`, task: result.task });
          return;
        }
        sendJson(res, 201, { task: result.task });
        return;
      }

      if (method === "POST" && path === "/api/tasks/claim") {
        const body = await readJsonBody(req);
        const workerId = isRecord(body) && typeof body.workerId === "string" && body.workerId.trim().length > 0
          ? body.workerId.trim()
          : "vantelune";
        const task = store.claimNext(workerId);
        if (!task) {
          sendJson(res, 200, { task: null, message: "No due task available to claim." });
          return;
        }
        sendJson(res, 200, { task });
        return;
      }

      const taskAction = path.match(/^\/api\/tasks\/([^/]+)\/(complete|fail)$/);
      if (method === "POST" && taskAction) {
        const taskId = decodeURIComponent(taskAction[1] as string);
        const action = taskAction[2] as string;
        const body = await readJsonBody(req);
        if (action === "complete") {
          if (!isRecord(body) || !isRecord(body.evidence)) {
            sendJson(res, 400, { error: "evidence object is required to complete a task" });
            return;
          }
          const truthProblems = verifyEvidenceTruth(body.evidence as unknown as Evidence);
          if (truthProblems.length > 0) {
            sendJson(res, 400, { error: "invalid_evidence", missing: truthProblems, task: null });
            return;
          }
          const result = store.completeTask(taskId, body.evidence as unknown as Evidence);
          if (!result.completed) {
            sendJson(res, 400, { error: `cannot complete: ${result.reason}`, missing: result.missing ?? [], task: result.task });
            return;
          }
          sendJson(res, 200, { task: result.task, evidenceStatus: "CLAIMED" });
          return;
        }
        if (!isRecord(body) || typeof body.error !== "string" || body.error.trim().length === 0) {
          sendJson(res, 400, { error: "error (non-empty string) is required to fail a task" });
          return;
        }
        const result = store.failTask(taskId, body.error.trim());
        if (!result.failed) {
          sendJson(res, 400, { error: `cannot fail: ${result.reason}`, task: result.task });
          return;
        }
        sendJson(res, 200, { task: result.task, outcome: result.outcome });
        return;
      }

      // ---- Cycles ----
      if (method === "GET" && path === "/api/cycles") {
        sendJson(res, 200, { cycles: store.getCycles(), current: store.getCycle() });
        return;
      }

      if (method === "POST" && path === "/api/cycles/start") {
        const body = await readJsonBody(req);
        const autoStarted = isRecord(body) && body.autoStarted === true;
        const cycle = store.startCycle(autoStarted);
        if (!cycle) {
          sendJson(res, 200, {
            cycle: null,
            message: "No cycle started: previous cycle is not complete, or not yet due.",
          });
          return;
        }
        sendJson(res, 201, { cycle });
        return;
      }

      // ---- Objectives & priorities (CEO Intelligence) ----
      if (method === "GET" && path === "/api/objectives") {
        sendJson(res, 200, { objectives: store.getObjectives() });
        return;
      }

      if (method === "POST" && path === "/api/objectives") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || typeof body.statement !== "string" || body.statement.trim().length === 0) {
          sendJson(res, 400, { error: "statement (non-empty string) is required" });
          return;
        }
        const objective = store.createObjective(
          body.statement,
          typeof body.department === "string" ? body.department : null,
        );
        sendJson(res, 201, { objective });
        return;
      }

      if (method === "GET" && path === "/api/priorities") {
        sendJson(res, 200, store.getPriorities());
        return;
      }

      // ---- Plans (Planning Engine) ----
      if (method === "GET" && path === "/api/plans") {
        sendJson(res, 200, { plans: store.getPlans() });
        return;
      }

      if (method === "POST" && path === "/api/plans") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || typeof body.command !== "string") {
          sendJson(res, 400, { error: "command (string) is required" });
          return;
        }
        const plan = store.createPlan(body.command);
        if ("kind" in plan) {
          sendJson(res, 200, { kind: "clarification", question: plan.question });
          return;
        }
        sendJson(res, 201, { plan });
        return;
      }

      // ---- Founder Command ----
      if (method === "POST" && path === "/api/command") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || typeof body.command !== "string") {
          sendJson(res, 400, { error: "command (string) is required" });
          return;
        }
        const result = store.handleCommand(body.command);
        if (result.kind === "clarification") {
          sendJson(res, 200, { kind: "clarification", question: result.question });
          return;
        }
        sendJson(res, 201, { kind: "task", parsed: result.parsed, task: result.task });
        return;
      }

      if (method === "GET" && path === "/api/command/tasks") {
        sendJson(res, 200, { tasks: store.getFounderTasks() });
        return;
      }

      // ---- Consequential guard ----
      if (method === "POST" && path === "/api/consequential") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !isConsequentialKind(body.kind)) {
          sendJson(res, 400, { error: "kind must be one of: payment, customer_broadcast, deployment" });
          return;
        }
        const attempt = store.attemptConsequential(
          body.kind,
          typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
          typeof body.detail === "string" ? body.detail : "",
        );
        sendJson(res, attempt.executed ? 200 : 403, { attempt });
        return;
      }

      // ---- Audit ----
      if (method === "GET" && path === "/api/audit") {
        const osVerification = store.verifyAudit();
        const engineVerification = store.verifyEngineLog();
        sendJson(res, 200, {
          os: { valid: osVerification.valid, brokenIndex: osVerification.brokenIndex, reason: osVerification.reason, entries: store.getAudit() },
          engine: { valid: engineVerification.valid, brokenIndex: engineVerification.brokenIndex, reason: engineVerification.reason },
        });
        return;
      }

      // ---- Milestones / test runs ----
      if (method === "GET" && path === "/api/milestones") {
        sendJson(res, 200, { milestones: store.getMilestones(), testRuns: store.getTestRuns() });
        return;
      }

      // ---- Mission Control events ----
      if (method === "GET" && path === "/api/events") {
        const taskId = url.searchParams.get("taskId");
        sendJson(res, 200, {
          events: taskId ? store.getEventsForTask(taskId) : store.getEvents(),
        });
        return;
      }

      sendJson(res, 404, { error: `unknown route: ${method} ${path}` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, 500, { error: message });
    }
  };
}

export function startServer(dataDir: string = DEFAULT_DATA_DIR, port: number = 0): Promise<StartedServer> {
  const store = createStore(dataDir);
  const handler = createRequestHandler(store);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  return new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address !== null ? address.port : port;
      resolvePromise({
        store,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
        close() {
          return new Promise<void>((resolveClose) => {
            server.close(() => resolveClose());
          });
        },
      });
    });
  });
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const port = process.env.PORT ? Number(process.env.PORT) : 0;
  const dataDir = process.env.VANTELUNE_DATA_DIR ?? DEFAULT_DATA_DIR;
  startServer(dataDir, Number.isFinite(port) ? port : 0)
    .then((started) => {
      console.log(`Vantelune listening on ${started.url} (local only, 127.0.0.1)`);
      console.log(`Data: ${started.store.statePath}`);
      console.log(
        `Foundation: Vantelune Core ${FOUNDATION.testsPassed} tests (recorded snapshot — re-verify) / ${FOUNDATION.tasksCompleted} tasks / ${FOUNDATION.cyclesCompleted} cycles, $${FOUNDATION.costUsd} (as of ${FOUNDATION.asOf}, source: ${FOUNDATION.source}${FOUNDATION.stale ? ", STALE" : ""}). Vantelune Core history, not Vantelune accomplishments.`,
      );
    })
    .catch((error: unknown) => {
      console.error("Failed to start Vantelune:", error);
      process.exit(1);
    });
}
