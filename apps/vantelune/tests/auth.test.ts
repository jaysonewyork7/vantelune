// Auth hardening tests (2026-12-22): production refuses start without
// token; unauthenticated API requests get 401 when token is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertAuthConfig, createRequestHandler } from "../src/server.js";
import { createStore } from "../src/store.js";

test("production mode refuses start without VANTELUNE_API_TOKEN", () => {
  assert.throws(() => assertAuthConfig({ VANTELUNE_REQUIRE_AUTH: "1" }), /refusing to start/);
  assert.throws(() => assertAuthConfig({ NODE_ENV: "production" }), /refusing to start/);
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_REQUIRE_AUTH: "1", VANTELUNE_API_TOKEN: "x" }));
  assert.doesNotThrow(() => assertAuthConfig({}));
  // Internet-facing bind refuses without token even if flags forgotten
  assert.throws(() => assertAuthConfig({}, "0.0.0.0"), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_HOST: "0.0.0.0" }), /refusing to start/);
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_API_TOKEN: "x" }, "0.0.0.0"));
  assert.doesNotThrow(() => assertAuthConfig({}, "127.0.0.1"));
});

test("unauthenticated /api/tasks gets 401, health stays public", async () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-auth-")));
  const handler = createRequestHandler(store, "test-token");
  const run = async (path: string, auth?: string) => {
    let status = 0; let body = "";
    const req: any = { url: path, method: "GET", headers: auth ? { authorization: auth } : {} };
    const res: any = { writeHead(s: number) { status = s; }, end(b: string) { body = b ?? ""; } };
    await handler(req, res);
    return { status, body };
  };
  assert.equal((await run("/api/tasks")).status, 401);
  assert.equal((await run("/api/tasks", "Bearer wrong")).status, 401);
  assert.equal((await run("/api/tasks", "Bearer test-token")).status, 200);
  assert.equal((await run("/api/health")).status, 200);
  assert.equal((await run("/api/approvals")).status, 401);
});
