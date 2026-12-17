// Milestone + test-run registry — Order 01 (Founder Execution Mandate
// FINAL, 2026-12-08).
//
// Pure and dependency-free: no fs, no fetch, no secrets, no timers. This
// is what lets milestone_id and test_run_id stop being null in Vantelune CEO
// reporting: every milestone and every test run gets a stable id, and the
// registry serializes to JSON so the Node runner can persist it alongside
// the autonomy engine state.
//
// Statuses are PROPOSED / APPROVED / BUILT / CONFIGURED / IMPLEMENTED /
// TESTED / VERIFIED / DEPLOYED for milestones; test runs record the exact
// command, exit code, pass/fail counts and duration so a claim can be
// checked against evidence instead of taken on trust.
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.

export type MilestoneStatus =
  | "proposed"
  | "active"
  | "achieved";

export interface Milestone {
  id: string;
  title: string;
  owner: string;
  target: string;
  status: MilestoneStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TestRun {
  id: string;
  command: string;
  exitCode: number;
  passed: number;
  failed: number;
  durationMs: number;
  timestamp: string;
  milestoneId: string | null;
}

export interface CreateMilestoneInput {
  title: string;
  owner: string;
  target: string;
  status?: MilestoneStatus;
}

export interface RecordTestRunInput {
  command: string;
  exitCode: number;
  passed: number;
  failed: number;
  durationMs: number;
  milestoneId?: string | null;
}

export interface MilestoneRegistry {
  createMilestone(input: CreateMilestoneInput): Milestone;
  setMilestoneStatus(milestoneId: string, status: MilestoneStatus): Milestone | null;
  recordTestRun(input: RecordTestRunInput): TestRun;
  getMilestone(milestoneId: string): Milestone | null;
  getTestRun(testRunId: string): TestRun | null;
  listMilestones(): Milestone[];
  listTestRuns(milestoneId?: string): TestRun[];
  serialize(): string;
  deserialize(serialized: string): boolean;
}

interface SerializedRegistry {
  version: 1;
  milestones: Milestone[];
  testRuns: TestRun[];
  milestoneCounter: number;
  testRunCounter: number;
}

export function createMilestoneRegistry(): MilestoneRegistry {
  let milestones = new Map<string, Milestone>();
  let testRuns = new Map<string, TestRun>();
  let milestoneCounter = 0;
  let testRunCounter = 0;

  return {
    createMilestone(input) {
      milestoneCounter += 1;
      const now = new Date().toISOString();
      const milestone: Milestone = {
        id: `m-${String(milestoneCounter).padStart(4, "0")}`,
        title: input.title,
        owner: input.owner,
        target: input.target,
        status: input.status ?? "proposed",
        createdAt: now,
        updatedAt: now,
      };
      milestones.set(milestone.id, milestone);
      return { ...milestone };
    },

    setMilestoneStatus(milestoneId, status) {
      const milestone = milestones.get(milestoneId);
      if (!milestone) return null;
      milestone.status = status;
      milestone.updatedAt = new Date().toISOString();
      return { ...milestone };
    },

    recordTestRun(input) {
      testRunCounter += 1;
      const run: TestRun = {
        id: `tr-${String(testRunCounter).padStart(4, "0")}`,
        command: input.command,
        exitCode: input.exitCode,
        passed: input.passed,
        failed: input.failed,
        durationMs: input.durationMs,
        timestamp: new Date().toISOString(),
        milestoneId: input.milestoneId ?? null,
      };
      testRuns.set(run.id, run);
      return { ...run };
    },

    getMilestone(milestoneId) {
      const milestone = milestones.get(milestoneId);
      return milestone ? { ...milestone } : null;
    },

    getTestRun(testRunId) {
      const run = testRuns.get(testRunId);
      return run ? { ...run } : null;
    },

    listMilestones() {
      return [...milestones.values()].map((m) => ({ ...m }));
    },

    listTestRuns(milestoneId) {
      return [...testRuns.values()]
        .filter((run) => milestoneId === undefined || run.milestoneId === milestoneId)
        .map((run) => ({ ...run }));
    },

    serialize() {
      const state: SerializedRegistry = {
        version: 1,
        milestones: [...milestones.values()].map((m) => ({ ...m })),
        testRuns: [...testRuns.values()].map((r) => ({ ...r })),
        milestoneCounter,
        testRunCounter,
      };
      return JSON.stringify(state, null, 2);
    },

    deserialize(serialized) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(serialized) as unknown;
      } catch {
        return false;
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        (parsed as SerializedRegistry).version !== 1 ||
        !Array.isArray((parsed as SerializedRegistry).milestones) ||
        !Array.isArray((parsed as SerializedRegistry).testRuns)
      ) {
        return false;
      }
      const state = parsed as SerializedRegistry;
      const restoredMilestones = new Map<string, Milestone>();
      for (const m of state.milestones) {
        if (typeof m.id !== "string") return false;
        restoredMilestones.set(m.id, { ...m });
      }
      const restoredRuns = new Map<string, TestRun>();
      for (const r of state.testRuns) {
        if (typeof r.id !== "string") return false;
        restoredRuns.set(r.id, { ...r });
      }
      milestones = restoredMilestones;
      testRuns = restoredRuns;
      milestoneCounter = state.milestoneCounter;
      testRunCounter = state.testRunCounter;
      return true;
    },
  };
}
