// Vantelune — Vantelune Core foundation provenance (F4 fix).
//
// The foundation numbers used to be a hardcoded snapshot in store.ts
// (195 tests / 41 tasks / 6 cycles — verified true in the 10-task cycle (C10-2), but
// guaranteed to go stale). Now the task / cycle / cost counts are read
// live from Vantelune Core's own state file at startup, and stamped with
// when they were read and where they came from, so the UI can never
// present them as fixed facts.
//
// There is NO test-count artifact in the Vantelune Core state file, so the
// test counts stay the last verified recorded values — but they are
// ALWAYS accompanied by the asOf date and a "snapshot — re-verify"
// label, never presented as a fresh measurement.
//
// Failure behaviour: a missing or unparseable state file never throws
// at startup and never fabricates numbers — the recorded snapshot is
// returned with stale: true. The Vantelune Core root is overridable for
// tests (parameter, or VANTELUNE_CORE_ROOT env); it defaults to
// the real ../../vantelune-core relative to this file.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface Foundation {
  product: "Vantelune Core";
  testsPassed: number;
  testsFailed: number;
  tasksCompleted: number;
  cyclesCompleted: number;
  costUsd: number;
  note: string;
  /** ISO timestamp of the read (or of the fallback snapshot read). */
  asOf: string;
  /** Absolute path of the state file read, or "recorded snapshot" on fallback. */
  source: string;
  /** True when the live state file could not be read and the recorded snapshot is used. */
  stale: boolean;
}

/**
 * Last verified recorded values (Vantelune Core, 10-task cycle C10-2, 2026-12-08).
 * Test counts have no live artifact, so they always come from here and
 * are labelled as a snapshot — re-verify. Task / cycle / cost counts
 * come from here only when the live state file cannot be read.
 */
export const RECORDED_FOUNDATION_SNAPSHOT = {
  testsPassed: 195,
  testsFailed: 0,
  tasksCompleted: 41,
  cyclesCompleted: 6,
  costUsd: 0,
  /** When the recorded values were last verified. */
  lastVerified: "2026-12-08 (10-task cycle, C10-2)",
} as const;

const TESTS_SNAPSHOT_LABEL =
  "Test counts are a recorded snapshot — re-verify (last verified 2026-12-08, 10-task cycle C10-2; re-run the Vantelune Core test suite to confirm).";

export function defaultVanteluneCoreRoot(): string {
  const fromEnv = process.env.VANTELUNE_CORE_ROOT;
  if (fromEnv && fromEnv.trim().length > 0) return resolve(fromEnv.trim());
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "vantelune-core");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function snapshotFoundation(asOf: string): Foundation {
  return {
    product: "Vantelune Core",
    testsPassed: RECORDED_FOUNDATION_SNAPSHOT.testsPassed,
    testsFailed: RECORDED_FOUNDATION_SNAPSHOT.testsFailed,
    tasksCompleted: RECORDED_FOUNDATION_SNAPSHOT.tasksCompleted,
    cyclesCompleted: RECORDED_FOUNDATION_SNAPSHOT.cyclesCompleted,
    costUsd: RECORDED_FOUNDATION_SNAPSHOT.costUsd,
    note:
      "Vantelune Core foundation history — not Vantelune accomplishments. Vantelune starts at 0 tasks / 0 cycles. " +
      "The Vantelune Core state file could not be read, so ALL counts are the recorded snapshot (stale) — re-verify. " +
      TESTS_SNAPSHOT_LABEL,
    asOf,
    source: "recorded snapshot",
    stale: true,
  };
}

/**
 * Read Vantelune Core's live state file and return the foundation numbers.
 * Never throws: any read/parse problem falls back to the recorded
 * snapshot with stale: true.
 */
export function loadFoundation(vanteluneCoreRoot: string = defaultVanteluneCoreRoot()): Foundation {
  const asOf = new Date().toISOString();
  const statePath = join(vanteluneCoreRoot, ".autonomy", "state.json");
  try {
    if (!existsSync(statePath)) return snapshotFoundation(asOf);
    const parsed: unknown = JSON.parse(readFileSync(statePath, "utf-8"));
    if (!isRecord(parsed)) return snapshotFoundation(asOf);
    if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.cycles)) {
      return snapshotFoundation(asOf);
    }
    const tasksCompleted = parsed.tasks.filter(
      (task) => isRecord(task) && task.status === "completed",
    ).length;
    const cyclesCompleted = parsed.cycles.filter(
      (cycle) => isRecord(cycle) && typeof cycle.completedAt === "string" && cycle.completedAt.length > 0,
    ).length;
    const costUsd =
      typeof parsed.totalCostUsd === "number" && Number.isFinite(parsed.totalCostUsd)
        ? parsed.totalCostUsd
        : 0;
    return {
      product: "Vantelune Core",
      testsPassed: RECORDED_FOUNDATION_SNAPSHOT.testsPassed,
      testsFailed: RECORDED_FOUNDATION_SNAPSHOT.testsFailed,
      tasksCompleted,
      cyclesCompleted,
      costUsd,
      note:
        "Vantelune Core foundation history — not Vantelune accomplishments. Vantelune starts at 0 tasks / 0 cycles. " +
        "Task / cycle / cost counts are read live from the Vantelune Core state file at startup. " +
        TESTS_SNAPSHOT_LABEL,
      asOf,
      source: statePath,
      stale: false,
    };
  } catch {
    return snapshotFoundation(asOf);
  }
}
