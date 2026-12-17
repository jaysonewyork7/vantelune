// Vantelune — Vantelune Core foundation provenance tests (F4 fix).
//
// Task / cycle / cost counts are read live from Vantelune Core's state
// file at startup; test counts stay the last verified recorded values,
// always labelled "snapshot — re-verify" with an asOf date. A missing
// or unparseable state file falls back to the recorded snapshot with
// stale: true — never throws, never fabricates numbers.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadFoundation, defaultVanteluneCoreRoot } from "../src/foundation.js";

function fixtureRoot(state: unknown): string {
  const root = mkdtempSync(join(tmpdir(), "vantelune-foundation-"));
  mkdirSync(join(root, ".autonomy"), { recursive: true });
  writeFileSync(
    join(root, ".autonomy", "state.json"),
    typeof state === "string" ? state : JSON.stringify(state),
    "utf-8",
  );
  return root;
}

test("foundation: fixture Vantelune Core root returns its live counts", () => {
  const root = fixtureRoot({
    version: 1,
    tasks: [
      { id: "t1", status: "completed" },
      { id: "t2", status: "completed" },
      { id: "t3", status: "completed" },
      { id: "t4", status: "pending" },
      { id: "t5", status: "failed" },
    ],
    cycles: [
      { id: "cycle-0001", completedAt: "2026-12-08T01:00:00.000Z" },
      { id: "cycle-0002", completedAt: "2026-12-08T02:00:00.000Z" },
      { id: "cycle-0003", completedAt: null },
    ],
    totalCostUsd: 12.5,
  });
  const foundation = loadFoundation(root);
  assert.equal(foundation.product, "Vantelune Core");
  assert.equal(foundation.tasksCompleted, 3);
  assert.equal(foundation.cyclesCompleted, 2);
  assert.equal(foundation.costUsd, 12.5);
  // Test counts have no live artifact: still the recorded values,
  // always with the snapshot label and an asOf date.
  assert.equal(foundation.testsPassed, 195);
  assert.equal(foundation.testsFailed, 0);
  assert.match(foundation.note, /snapshot — re-verify/);
  assert.equal(foundation.stale, false);
  assert.equal(foundation.source, join(root, ".autonomy", "state.json"));
  assert.ok(!Number.isNaN(Date.parse(foundation.asOf)));
});

test("foundation: missing state file returns the recorded snapshot with stale=true", () => {
  const root = mkdtempSync(join(tmpdir(), "vantelune-foundation-missing-"));
  const foundation = loadFoundation(root);
  assert.equal(foundation.tasksCompleted, 41);
  assert.equal(foundation.cyclesCompleted, 6);
  assert.equal(foundation.costUsd, 0);
  assert.equal(foundation.testsPassed, 195);
  assert.equal(foundation.stale, true);
  assert.equal(foundation.source, "recorded snapshot");
  assert.ok(!Number.isNaN(Date.parse(foundation.asOf)));
  assert.match(foundation.note, /stale/);
});

test("foundation: unparseable state file returns the recorded snapshot with stale=true", () => {
  const root = fixtureRoot("{ not json");
  const foundation = loadFoundation(root);
  assert.equal(foundation.tasksCompleted, 41);
  assert.equal(foundation.cyclesCompleted, 6);
  assert.equal(foundation.stale, true);
  assert.equal(foundation.source, "recorded snapshot");
});

test("foundation: VANTELUNE_CORE_ROOT env overrides the default root", () => {
  const root = fixtureRoot({
    tasks: [{ id: "t1", status: "completed" }],
    cycles: [{ id: "cycle-0001", completedAt: "2026-12-08T01:00:00.000Z" }],
    totalCostUsd: 0,
  });
  const previous = process.env.VANTELUNE_CORE_ROOT;
  process.env.VANTELUNE_CORE_ROOT = root;
  try {
    const foundation = loadFoundation();
    assert.equal(foundation.tasksCompleted, 1);
    assert.equal(foundation.cyclesCompleted, 1);
    assert.equal(foundation.stale, false);
  } finally {
    if (previous === undefined) delete process.env.VANTELUNE_CORE_ROOT;
    else process.env.VANTELUNE_CORE_ROOT = previous;
  }
});

test("foundation: default root returns the recorded counts with honest provenance", () => {
  // The default Vantelune Core root is the sibling ../vantelune-core tree. In a
  // developer workspace its .autonomy/state.json exists and the counts are
  // read live (stale: false); in a fresh checkout there is no runtime state
  // file and the recorded snapshot is returned (stale: true). Either way
  // the counts are the recorded values and the provenance must say which.
  // (Fixed 2026-12-09: this test previously asserted stale: false
  // unconditionally, so it failed on every fresh checkout — including
  // GitHub CI — where no .autonomy/state.json exists.)
  assert.match(defaultVanteluneCoreRoot(), /vantelune-core$/);
  const foundation = loadFoundation();
  assert.equal(foundation.testsPassed, 195);
  assert.equal(foundation.testsFailed, 0);
  assert.equal(foundation.tasksCompleted, 41);
  assert.equal(foundation.cyclesCompleted, 6);
  assert.equal(foundation.costUsd, 0);
  const liveState = join(defaultVanteluneCoreRoot(), ".autonomy", "state.json");
  if (existsSync(liveState)) {
    assert.equal(foundation.stale, false);
    assert.match(foundation.source, /vantelune-core\/\.autonomy\/state\.json$/);
  } else {
    assert.equal(foundation.stale, true);
    assert.equal(foundation.source, "recorded snapshot");
    assert.match(foundation.note, /stale/);
  }
  assert.ok(!Number.isNaN(Date.parse(foundation.asOf)));
});
