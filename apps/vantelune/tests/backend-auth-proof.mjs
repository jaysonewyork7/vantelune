// Proof script: FAKE test token only, never a production secret.
// Vantelune v0.4 backend proof: bearer auth + mission lifecycle + guard.
// Starts muse-ai server on ephemeral port with a throwaway token + temp data.
// Token here is a local test fixture only, never a production secret.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOKEN = "FAKE-TEST-TOKEN-NOT-A-SECRET";
const results = [];
const check = (name, cond, detail = "") => { results.push([name, !!cond, detail]); };
async function expectRefusal(name, extraEnv) {
  const env = { ...process.env, PORT: "0", VANTELUNE_DATA_DIR: mkdtempSync(join(tmpdir(), "vantelune-refuse-")), ...extraEnv };
  delete env.VANTELUNE_API_TOKEN; delete env.VANTELUNE_ALLOW_OPEN_DEV; delete env.NODE_ENV; delete env.VANTELUNE_REQUIRE_AUTH; delete env.VANTELUNE_HOST;
  Object.assign(env, extraEnv);
  const c = spawn("node", ["--import", "./register.mjs", "src/server.ts"], { cwd: join(process.cwd(), "apps/vantelune"), env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; c.stdout.on("data", d => out += d); c.stderr.on("data", d => out += d);
  const code = await Promise.race([new Promise(r => c.once("exit", r)), new Promise(r => setTimeout(() => { c.kill(); r("timeout"); }, 8000))]);
  check(name, code !== 0 && code !== "timeout" && /refusing to start/.test(out), `exit=${code}`);
}
await expectRefusal("no token no open flag refuses start", {});
await expectRefusal("open flag production refuses", { VANTELUNE_ALLOW_OPEN_DEV: "1", NODE_ENV: "production" });
await expectRefusal("open flag require-auth refuses", { VANTELUNE_ALLOW_OPEN_DEV: "1", VANTELUNE_REQUIRE_AUTH: "1" });
await expectRefusal("open flag non-loopback refuses", { VANTELUNE_ALLOW_OPEN_DEV: "1", VANTELUNE_HOST: "0.0.0.0" });
const appDir = join(process.cwd(), "apps/vantelune"); // run from repo root
const dataDir = mkdtempSync(join(tmpdir(), "vantelune-v04-"));
const child = spawn("node", ["--import", "./register.mjs", "src/server.ts"], {
  cwd: appDir,
  env: { ...process.env, PORT: "0", VANTELUNE_DATA_DIR: dataDir, VANTELUNE_API_TOKEN: TOKEN, VANTELUNE_ALLOW_OPEN_DEV: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
const base = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("server start timeout: " + out)), 15000);
  child.stdout.on("data", (d) => {
    out += d;
    const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if (m) { clearTimeout(t); resolve(`http://127.0.0.1:${m[1]}`); }
  });
  child.stderr.on("data", (d) => { out += d; });
});
async function req(method, path, { token, body } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
try {
  let r = await req("GET", "/api/health");
  check("health public 200 + authRequired", r.status === 200 && r.json.authRequired === true, `status=${r.status}`);
  r = await req("GET", "/api/tasks");
  check("unauth tasks 401", r.status === 401, `status=${r.status}`);
  r = await req("GET", "/api/tasks", { token: "wrong" });
  check("wrong token 401", r.status === 401, `status=${r.status}`);
  r = await req("GET", "/api/agents", { token: TOKEN });
  check("auth agents 200 x18", r.status === 200 && r.json.agents?.length === 18, `status=${r.status} n=${r.json.agents?.length}`);
  r = await req("POST", "/api/command", { token: TOKEN, body: { command: "Research the market and report evidence" } });
  check("command proposal created", [200, 201].includes(r.status) && (r.json.kind === "task" || r.json.kind === "clarification"), `status=${r.status} kind=${r.json.kind}`);
  r = await req("POST", "/api/tasks", { token: TOKEN, body: { id: "v04-proof-1", title: "v0.4 proof mission", owner: "vantelune-core-coordinator", idempotencyKey: "v04-proof-1" } });
  check("mission create 201", r.status === 201, `status=${r.status}`);
  r = await req("POST", "/api/tasks", { token: TOKEN, body: { id: "v04-proof-1", title: "dup", owner: "vantelune-core-coordinator", idempotencyKey: "v04-proof-1" } });
  check("duplicate mission 409 idempotency", r.status === 409, `status=${r.status}`);
  r = await req("POST", "/api/tasks/claim", { token: TOKEN, body: { workerId: "vantelune-core-coordinator" } });
  check("claim returns task or null", r.status === 200, `status=${r.status} task=${r.json.task?.id ?? "null"}`);
  r = await req("POST", "/api/tasks/v04-proof-1/complete", { token: TOKEN, body: { evidence: { filesChanged: ["nonexistent-file-xyz.md"] } } });
  check("fake evidence refused 400", r.status === 400, `status=${r.status}`);
  r = await req("GET", "/api/approvals", { token: TOKEN });
  check("approvals read-only 200", r.status === 200 && Array.isArray(r.json.approvals), `status=${r.status} n=${r.json.approvals?.length}`);
  r = await req("POST", "/api/consequential", { token: TOKEN, body: { kind: "payment", idempotencyKey: "v04-pay-1", detail: "proof" } });
  check("consequential blocked 403 no approval", r.status === 403 && r.json.attempt?.executed === false, `status=${r.status}`);
  r = await req("GET", "/api/audit", { token: TOKEN });
  check("audit chain valid", r.status === 200 && r.json.os?.valid === true, `status=${r.status} valid=${r.json.os?.valid}`);
} finally {
  child.kill();
}
let pass = 0;
for (const [name, ok, detail] of results) { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); if (ok) pass++; }
console.log(`RESULT ${pass}/${results.length}`);
process.exit(pass === results.length ? 0 : 1);
