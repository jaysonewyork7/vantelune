// README drift test — fails if the agent section of README.md drifts
// from the routes declared in src/server.ts.
// Spec: docs/AGENTS-README-MERGE-PATCH-DRAFT.md section 3 (MB-03),
// approved by the Founder 2026-12-16, option (a): drift test in suite.
// Known limitation (MB-01 Critic note): server routes are extracted from
// the src/server.ts header comment, not from route registrations. This
// catches README drift, which is its purpose; if the header comment
// itself drifts from the code, this test would pass wrongly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const readme = readFileSync(join(appRoot, "README.md"), "utf8");
const server = readFileSync(join(appRoot, "src", "server.ts"), "utf8");

function serverRoutes(text: string): Set<string> {
  const routes = new Set<string>();
  for (const m of text.matchAll(/^\/\/\s+(GET|POST)\s+(\/api\/\S+)/gm)) {
    routes.add(`${m[1]} ${m[2]}`);
  }
  return routes;
}

function agentSection(text: string): string {
  const start = text.indexOf("## For agents");
  assert.notEqual(start, -1, "README.md has no '## For agents' section");
  const rest = text.slice(start + "## For agents".length);
  const next = rest.search(/\n## /);
  return next === -1 ? rest : rest.slice(0, next);
}

function readmeRoutes(section: string): Set<string> {
  const routes = new Set<string>();
  for (const m of section.matchAll(/\b(GET|POST)\s+(\/api\/[^\s`]+)/g)) {
    routes.add(`${m[1]} ${(m[2] ?? "").replace(/[.,)]+$/, "")}`);
  }
  return routes;
}

test("README agent section lists exactly the server routes", () => {
  const expected = serverRoutes(server);
  const actual = readmeRoutes(agentSection(readme));
  const missing = [...expected].filter((r) => !actual.has(r)).sort();
  const extra = [...actual].filter((r) => !expected.has(r)).sort();
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    [
      `route drift (server declares ${expected.size} routes):`,
      ...missing.map((r) => `missing from README agent section: ${r}`),
      ...extra.map((r) => `in README agent section but not on server: ${r}`),
    ].join("\n"),
  );
  const section = agentSection(readme);
  const literals = [
    '"title"',
    '"owner"',
    '"idempotencyKey"',
    '"filesChanged"',
    '"buildResults"',
    '"verificationInstructions"',
    '"executionLogs"',
    '"payment"',
    '"customer_broadcast"',
    '"deployment"',
    "founder_approval_required",
    "missing_idempotency_key",
    "duplicate_idempotency_key",
    "invalid_evidence",
    "409",
    "403",
  ];
  for (const literal of literals) {
    assert.ok(
      section.includes(literal),
      `README agent section is missing literal: ${literal}`,
    );
  }
});
