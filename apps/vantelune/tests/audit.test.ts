// Vantelune — audit chain tests.
//
// The OS audit chain and the engine's own log are both SHA-256
// hash-chained (Vantelune Core audit-chain). Verification must pass on a
// genuine chain and must report the first broken index on tampering.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";
import { createAutonomyEngine } from "../../vantelune-core/src/lib/autonomy-engine.js";
import { verifyAuditChain } from "../../vantelune-core/src/lib/audit-chain.js";
import type { Evidence } from "../../vantelune-core/src/lib/evidence.js";

const validEvidence: Evidence = {
  filesChanged: ["src/store.ts"],
  buildResults: [{ command: "npm test", exitCode: 0 }],
  verificationInstructions: ["Re-run npm test."],
  executionLogs: ["npm test: 1 pass, 0 fail"],
};

test("empty chain verifies; OS chain stays valid as entries are appended", () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-audit-")));
  assert.equal(store.getAudit().length, 0);
  assert.deepEqual(store.verifyAudit(), { valid: true, brokenIndex: null, reason: null });

  store.registerTask({
    id: "t-audit",
    title: "Audited task",
    businessValue: "Audit.",
    priority: 1,
    owner: "vantelune-ceo",
  });
  store.claimNext("worker-1");
  store.completeTask("t-audit", validEvidence);
  store.attemptConsequential("payment", "pay-1", "test");

  const audit = store.getAudit();
  assert.ok(audit.length >= 5);
  assert.equal(store.verifyAudit().valid, true);
  assert.equal(store.verifyEngineLog().valid, true);
  // Chain links: each entry's prevHash is the previous entry's hash.
  for (let i = 1; i < audit.length; i++) {
    assert.equal(audit[i]?.prevHash, audit[i - 1]?.entryHash);
  }
});

test("tampering with an OS audit entry breaks verification at that index", () => {
  const store = createStore(mkdtempSync(join(tmpdir(), "vantelune-audit-")));
  store.registerTask({
    id: "t-tamper",
    title: "Tamper target",
    businessValue: "Tamper.",
    priority: 1,
    owner: "vantelune-ceo",
  });
  store.claimNext("worker-1");
  store.completeTask("t-tamper", validEvidence);

  const genuine = store.getAudit();
  assert.equal(verifyAuditChain(genuine).valid, true);

  // Edit one entry's action after the fact.
  const edited = genuine.map((entry) => ({ ...entry }));
  edited[1] = { ...edited[1], action: "task_completed" } as (typeof edited)[number];
  const editedCheck = verifyAuditChain(edited);
  assert.equal(editedCheck.valid, false);
  assert.equal(editedCheck.brokenIndex, 1);
  assert.equal(editedCheck.reason, "hash_mismatch");

  // Delete an entry: the next entry's prevHash no longer links.
  const deleted = genuine.filter((_, index) => index !== 1);
  const deletedCheck = verifyAuditChain(deleted);
  assert.equal(deletedCheck.valid, false);
  assert.equal(deletedCheck.brokenIndex, 1);
  assert.equal(deletedCheck.reason, "prev_hash_mismatch");

  // Reorder entries: the chain breaks at the first moved entry.
  const reordered = [genuine[1], genuine[0], ...genuine.slice(2)] as typeof genuine;
  const reorderedCheck = verifyAuditChain(reordered);
  assert.equal(reorderedCheck.valid, false);
  assert.equal(reorderedCheck.brokenIndex, 0);

  // The store's own chain is untouched by tampering with copies.
  assert.equal(store.verifyAudit().valid, true);
});

test("engine log chain verifies, and tampering with it is detected", () => {
  const engine = createAutonomyEngine();
  engine.registerTask({
    id: "t-eng",
    title: "Engine task",
    businessValue: "Engine.",
    priority: 1,
    owner: "vantelune-ceo",
  });
  engine.claimNext("worker-1");
  engine.completeTask("t-eng", validEvidence);
  const log = engine.getLog();
  assert.ok(log.length >= 3);
  assert.equal(verifyAuditChain(log).valid, true);

  const tampered = log.map((entry) => ({ ...entry }));
  tampered[0] = { ...tampered[0], evidenceSummary: "forged" } as (typeof tampered)[number];
  const check = verifyAuditChain(tampered);
  assert.equal(check.valid, false);
  assert.equal(check.brokenIndex, 0);
  assert.equal(check.reason, "hash_mismatch");
});
