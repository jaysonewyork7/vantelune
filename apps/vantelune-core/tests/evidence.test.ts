// Completion-evidence checker tests.
// Pure module: node:test + assert/strict, same style as founder-command.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import {
  isVerifiedComplete,
  summarizeEvidence,
  validateCompletionEvidence,
  type CompletionRecord,
  type Evidence,
} from "../src/lib/evidence.ts";

function validEvidence(): Evidence {
  return {
    filesChanged: ["src/lib/evidence.ts", "tests/evidence.test.ts"],
    buildResults: [
      { command: "npm test", exitCode: 0, outputSummary: "all pass" },
      { command: "npx tsc --noEmit", exitCode: 0 },
    ],
    executionLogs: ["npm test: 12 pass, 0 fail"],
    verificationInstructions: ["run npm test in apps/vantelune-core"],
    commitHash: "abc123",
  };
}

function validRecord(): CompletionRecord {
  return { taskId: "task-1", title: "Evidence module", evidence: validEvidence() };
}

test("valid record passes", () => {
  const result = validateCompletionEvidence(validRecord());
  assert.equal(result.valid, true);
  assert.deepEqual(result.missing, []);
  assert.equal(isVerifiedComplete(validRecord()), true);
});

test("null evidence fails with 'no evidence attached'", () => {
  const result = validateCompletionEvidence({ taskId: "task-2", evidence: null });
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no evidence attached"), JSON.stringify(result.missing));
  assert.equal(isVerifiedComplete({ taskId: "task-2", evidence: null }), false);
});

test("empty files changed fails", () => {
  const record = validRecord();
  record.evidence!.filesChanged = [];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no files changed listed"));
});

test("whitespace-only file names count as empty", () => {
  const record = validRecord();
  record.evidence!.filesChanged = ["   ", ""];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no files changed listed"));
});

test("failing exit code fails with the command named", () => {
  const record = validRecord();
  record.evidence!.buildResults = [{ command: "npm test", exitCode: 1 }];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(
    result.missing.some((m) => m === "build/test failed: npm test exited 1"),
    JSON.stringify(result.missing),
  );
});

test("empty build results fails", () => {
  const record = validRecord();
  record.evidence!.buildResults = [];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no build/test results recorded"));
});

test("empty verification instructions fails", () => {
  const record = validRecord();
  record.evidence!.verificationInstructions = ["  "];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no verification instructions"));
});

test("missing execution log fails", () => {
  const record = validRecord();
  delete record.evidence!.executionLogs;
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no execution log recorded"));
});

test("empty execution log fails", () => {
  const record = validRecord();
  record.evidence!.executionLogs = [];
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no execution log recorded"));
});

test("claim-only record (evidence null, claim present) fails", () => {
  const record: CompletionRecord = {
    taskId: "task-3",
    title: "Done, trust me",
    evidence: null,
    claim: "Task completed successfully, all tests pass",
  };
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no evidence attached"));
  assert.equal(isVerifiedComplete(record), false);
});

test("isVerifiedComplete agrees with validateCompletionEvidence", () => {
  assert.equal(isVerifiedComplete(validRecord()), validateCompletionEvidence(validRecord()).valid);
  const bad = validRecord();
  bad.evidence!.verificationInstructions = [];
  assert.equal(isVerifiedComplete(bad), validateCompletionEvidence(bad).valid);
  assert.equal(isVerifiedComplete(bad), false);
});

test("summarizeEvidence produces a deterministic one-line summary", () => {
  const summary = summarizeEvidence(validEvidence());
  assert.equal(summary, "2 files, 2 checks passed, verify: run npm test in apps/vantelune-core");
  assert.ok(!summary.includes("\n"));
  // Deterministic: same input gives the same output.
  assert.equal(summarizeEvidence(validEvidence()), summary);
});

test("multiple failures are all reported", () => {
  const record: CompletionRecord = {
    taskId: "task-4",
    evidence: {
      filesChanged: [],
      buildResults: [{ command: "npm test", exitCode: 2 }],
      verificationInstructions: [],
    },
  };
  const result = validateCompletionEvidence(record);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes("no files changed listed"));
  assert.ok(result.missing.includes("build/test failed: npm test exited 2"));
  assert.ok(result.missing.includes("no verification instructions"));
  assert.ok(result.missing.includes("no execution log recorded"));
  assert.equal(result.missing.length, 4);
});
