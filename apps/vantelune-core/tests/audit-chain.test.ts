// Audit chain — tamper-evident hash chain for the append-only audit log.
// Pure module only: no provider, no D1, no network.
// Same style as the other tests in this directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  GENESIS_PREV_HASH,
  auditEntryCore,
  hashAuditEntry,
  sha256Hex,
  verifyAuditChain,
  type AuditChainCore,
  type ChainedAuditEntry,
} from "../src/lib/audit-chain.ts";

function core(overrides: Partial<AuditChainCore> = {}): AuditChainCore {
  return {
    timestamp: "2026-12-08T04:00:00.000Z",
    actor: "founder",
    command: "CEO, build a new AI SaaS product",
    category: "BUILD",
    departments: ["Software Engineering", "Product and Innovation"],
    owner: "Vantelune Core Coordinator",
    taskId: "fc-0001",
    action: "task_created",
    stage: "THINK",
    evidenceSummary: null,
    eventType: "task_created",
    eventId: "ev-0001",
    ...overrides,
  };
}

/** Build a valid chain of n entries from cores. */
function chain(cores: AuditChainCore[]): ChainedAuditEntry[] {
  const entries: ChainedAuditEntry[] = [];
  let prevHash = GENESIS_PREV_HASH;
  for (const c of cores) {
    const entryHash = hashAuditEntry(prevHash, c);
    entries.push({ ...c, departments: [...c.departments], prevHash, entryHash });
    prevHash = entryHash;
  }
  return entries;
}

test("sha256Hex matches Node crypto on standard vectors, including multi-block input", () => {
  const cases = [
    "",
    "abc",
    "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    "The quick brown fox jumps over the lazy dog",
    "x".repeat(1000),
    "Vantelune — Vantelune Core — Founder Command",
  ];
  for (const input of cases) {
    const expected = createHash("sha256").update(input).digest("hex");
    assert.equal(sha256Hex(input), expected, `input: ${JSON.stringify(input.slice(0, 40))}`);
  }
  assert.match(sha256Hex("abc"), /^[0-9a-f]{64}$/);
  assert.equal(GENESIS_PREV_HASH, "0".repeat(64));
});

test("hashAuditEntry is deterministic and sensitive to prev hash and every core field", () => {
  const base = hashAuditEntry(GENESIS_PREV_HASH, core());
  assert.equal(hashAuditEntry(GENESIS_PREV_HASH, core()), base);
  assert.notEqual(hashAuditEntry("f".repeat(64), core()), base, "prev hash matters");
  assert.notEqual(hashAuditEntry(GENESIS_PREV_HASH, core({ command: "different" })), base, "command matters");
  assert.notEqual(hashAuditEntry(GENESIS_PREV_HASH, core({ action: "parsed" })), base, "action matters");
  assert.notEqual(hashAuditEntry(GENESIS_PREV_HASH, core({ taskId: "fc-0002" })), base, "task id matters");
  assert.notEqual(hashAuditEntry(GENESIS_PREV_HASH, core({ stage: "PLAN" })), base, "stage matters");
  assert.notEqual(
    hashAuditEntry(GENESIS_PREV_HASH, core({ departments: ["Executive"] })),
    base,
    "departments matter",
  );
});

test("verifyAuditChain accepts an empty chain and a valid multi-entry chain", () => {
  assert.deepEqual(verifyAuditChain([]), { valid: true, brokenIndex: null, reason: null });
  const entries = chain([core(), core({ action: "stage_advanced", stage: "PLAN" }), core({ action: "parsed", taskId: null })]);
  assert.deepEqual(verifyAuditChain(entries), { valid: true, brokenIndex: null, reason: null });
  assert.equal(entries[0]?.prevHash, GENESIS_PREV_HASH);
  assert.equal(entries[1]?.prevHash, entries[0]?.entryHash);
  assert.equal(entries[2]?.prevHash, entries[1]?.entryHash);
});

test("verifyAuditChain detects an edited entry field at the right index", () => {
  const entries = chain([core(), core({ action: "stage_advanced" }), core({ action: "parsed" })]);
  const tampered = entries.map((e) => ({ ...e, departments: [...e.departments] }));
  (tampered[1] as ChainedAuditEntry).command = "CEO, build something else entirely";
  const result = verifyAuditChain(tampered);
  assert.equal(result.valid, false);
  assert.equal(result.brokenIndex, 1);
  assert.equal(result.reason, "hash_mismatch");
});

test("verifyAuditChain detects a forged entry hash and a broken prev-hash link", () => {
  const entries = chain([core(), core({ action: "stage_advanced" })]);
  const forged = entries.map((e) => ({ ...e, departments: [...e.departments] }));
  (forged[0] as ChainedAuditEntry).entryHash = "a".repeat(64);
  assert.deepEqual(verifyAuditChain(forged), { valid: false, brokenIndex: 0, reason: "hash_mismatch" });

  const relinked = entries.map((e) => ({ ...e, departments: [...e.departments] }));
  (relinked[1] as ChainedAuditEntry).prevHash = "b".repeat(64);
  assert.deepEqual(verifyAuditChain(relinked), { valid: false, brokenIndex: 1, reason: "prev_hash_mismatch" });
});

test("verifyAuditChain detects a deleted middle entry (the next link breaks)", () => {
  const entries = chain([core(), core({ action: "stage_advanced" }), core({ action: "parsed" })]);
  const shortened = [entries[0] as ChainedAuditEntry, entries[2] as ChainedAuditEntry];
  const result = verifyAuditChain(shortened);
  assert.equal(result.valid, false);
  assert.equal(result.brokenIndex, 1);
  assert.equal(result.reason, "prev_hash_mismatch");
});

test("auditEntryCore extracts the hashed fields in fixed order", () => {
  const entry: ChainedAuditEntry = { ...core(), prevHash: GENESIS_PREV_HASH, entryHash: "x".repeat(64) };
  const extracted = auditEntryCore(entry);
  assert.deepEqual(Object.keys(extracted), [
    "timestamp",
    "actor",
    "command",
    "category",
    "departments",
    "owner",
    "taskId",
    "action",
    "stage",
    "evidenceSummary",
    "eventType",
    "eventId",
  ]);
  assert.equal("prevHash" in extracted, false);
  assert.equal("entryHash" in extracted, false);
  assert.equal(hashAuditEntry(GENESIS_PREV_HASH, extracted), hashAuditEntry(GENESIS_PREV_HASH, core()));
});
