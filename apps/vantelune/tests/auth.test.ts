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
  assert.throws(() => assertAuthConfig({}), /refusing to start/);
  assert.throws(() => assertAuthConfig({}, "127.0.0.1"), /refusing to start/);
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1" }, "127.0.0.1"));
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1" }, "::1"));
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1" }, "localhost"));
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1", NODE_ENV: "production" }), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1", VANTELUNE_REQUIRE_AUTH: "1" }), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1" }, "0.0.0.0"), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1", VANTELUNE_HOST: "192.168.1.10" }), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1", NODE_ENV: "Production" }), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_ALLOW_OPEN_DEV: "1", VANTELUNE_REQUIRE_AUTH: " 1" }), /refusing to start/);
  // Internet-facing bind refuses without token even if flags forgotten
  assert.throws(() => assertAuthConfig({}, "0.0.0.0"), /refusing to start/);
  assert.throws(() => assertAuthConfig({ VANTELUNE_HOST: "0.0.0.0" }), /refusing to start/);
  assert.doesNotThrow(() => assertAuthConfig({ VANTELUNE_API_TOKEN: "x" }, "0.0.0.0"));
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

test("open-dev mode refuses proxy-forwarded API requests", async () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-proxy-")));
  const handler = createRequestHandler(store, "");
  let status = 0;
  const req: any = { url: "/api/tasks", method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } };
  const res: any = { writeHead(s: number) { status = s; }, end() {} };
  await handler(req, res);
  assert.equal(status, 403);
});
