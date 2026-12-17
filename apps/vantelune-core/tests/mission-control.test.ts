// Mission Control — append-only system event log, event-derived status.
// Pure module + in-memory store only: no provider, no D1, no network.
// Same style as the other tests in this directory (node:test + assert/strict).

import test from "node:test";
import assert from "node:assert/strict";
import {
  createMissionControlLog,
  deriveStatusFromEvents,
  type SystemEvent,
} from "../src/lib/mission-control.ts";

const TASK = "task-alpha";
const OTHER = "task-beta";

function logWith(...types: Array<SystemEvent["type"]>) {
  const log = createMissionControlLog();
  for (const type of types) log.appendEvent(TASK, type, `detail: ${type}`);
  return log;
}

test("IDLE with no events", () => {
  const log = createMissionControlLog();
  assert.equal(log.deriveStatus(TASK), "IDLE");
  assert.equal(deriveStatusFromEvents([], TASK), "IDLE");
  assert.deepEqual(log.getEvents(), []);
});

test("WORKING after execution_started and after execution_activity", () => {
  assert.equal(logWith("execution_started").deriveStatus(TASK), "WORKING");
  assert.equal(logWith("execution_started", "execution_activity").deriveStatus(TASK), "WORKING");
  // NOTE (F2 fix, 2026-12-08): task_created alone is NOT WORKING — a
  // task that has only just been created is IDLE (pending). The F2
  // regression test below pins this; this test keeps only the real
  // activity events that mean work has started.
  assert.equal(logWith("execution_started", "stage_completed").deriveStatus(TASK), "WORKING");
});

test("FAILED after task_failed", () => {
  const log = logWith("execution_started", "task_failed");
  assert.equal(log.deriveStatus(TASK), "FAILED");
  assert.equal(log.deriveDirectiveStatus(TASK), "FAILED");
});

test("BLOCKED after task_timed_out", () => {
  const log = logWith("execution_started", "task_timed_out");
  assert.equal(log.deriveStatus(TASK), "BLOCKED");
});

test("BLOCKED after dependency_unresolved", () => {
  const log = logWith("execution_started", "dependency_unresolved");
  assert.equal(log.deriveStatus(TASK), "BLOCKED");
});

test("VERIFIED COMPLETE only after both checks_passed and evidence_recorded (checks first)", () => {
  const log = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("VERIFIED COMPLETE only after both checks_passed and evidence_recorded (evidence first)", () => {
  const log = logWith("execution_started", "evidence_recorded", "checks_passed");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("checks alone stays WORKING", () => {
  const log = logWith("execution_started", "checks_passed");
  assert.equal(log.deriveStatus(TASK), "WORKING");
});

test("evidence alone stays WORKING", () => {
  const log = logWith("execution_started", "evidence_recorded");
  assert.equal(log.deriveStatus(TASK), "WORKING");
});

test("bare task_completed without checks+evidence does NOT complete", () => {
  // After activity: stays WORKING, not VERIFIED COMPLETE.
  const afterActivity = logWith("execution_started", "task_completed");
  assert.equal(afterActivity.deriveStatus(TASK), "WORKING");
  // After a failure: stays FAILED.
  const afterFailure = logWith("execution_started", "task_failed", "task_completed");
  assert.equal(afterFailure.deriveStatus(TASK), "FAILED");
  // With checks+evidence before it: completes.
  const verified = logWith("execution_started", "checks_passed", "evidence_recorded", "task_completed");
  assert.equal(verified.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("failure after completion returns to FAILED", () => {
  const log = logWith(
    "execution_started",
    "checks_passed",
    "evidence_recorded",
    "task_completed",
    "task_failed",
  );
  assert.equal(log.deriveStatus(TASK), "FAILED");
});

test("task_failed then new activity recovers to WORKING and re-verification works", () => {
  const log = logWith("execution_started", "task_failed");
  assert.equal(log.deriveStatus(TASK), "FAILED");
  // A bare completion claim never overrides the failure.
  log.appendEvent(TASK, "task_completed", "claimed done anyway");
  assert.equal(log.deriveStatus(TASK), "FAILED");
  // New activity recovers to WORKING and resets the checks+evidence pair.
  log.appendEvent(TASK, "execution_activity", "retrying after failure");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  log.appendEvent(TASK, "checks_passed", "re-checked");
  assert.equal(log.deriveStatus(TASK), "WORKING", "checks alone do not re-verify");
  log.appendEvent(TASK, "evidence_recorded", "re-recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFIED");
});

test("new activity after verification returns to WORKING until re-verified", () => {
  const log = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  log.appendEvent(TASK, "execution_activity", "more work");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  log.appendEvent(TASK, "checks_passed", "re-checked");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  log.appendEvent(TASK, "evidence_recorded", "re-recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
});

// F8 (Critic finding, Hour 8, 2026-12-08): the Founder Command flow
// attach → PLAN → EXECUTE → VERIFY → IMPROVE → REPORT emits exactly
// this event sequence — task_created, evidence_recorded (attach-time),
// stage_completed (PLAN), execution_started (EXECUTE), checks_passed
// (VERIFY), stage_completed (IMPROVE), task_completed (REPORT) — with
// exactly ONE evidence_recorded (F1: VERIFY must not re-emit it). The
// old derivation reset the checks+evidence pair on every
// stage_completed / execution_started, so the attach-time evidence was
// discarded before VERIFY and the task derived WORKING throughout even
// though its own status was verified_complete. Stage progression in the
// same pass must not discard the pair, and IMPROVE/REPORT after VERIFY
// must not demote the task.
test("F8: attach → PLAN → EXECUTE → VERIFY → IMPROVE → REPORT stays VERIFIED after VERIFY", () => {
  const log = createMissionControlLog();
  log.appendEvent(TASK, "task_created", "task created");
  // F2: creation alone is not work — still IDLE (pending) here.
  assert.equal(log.deriveStatus(TASK), "IDLE");
  log.appendEvent(TASK, "evidence_recorded", "evidence attached");
  // F2: evidence alone does not verify — and no work has started yet,
  // so still IDLE, not WORKING.
  assert.equal(log.deriveStatus(TASK), "IDLE", "evidence alone does not verify");
  log.appendEvent(TASK, "stage_completed", "Stage PLAN completed");
  assert.equal(log.deriveStatus(TASK), "WORKING", "PLAN must not discard the attach-time evidence");
  log.appendEvent(TASK, "execution_started", "Execution started");
  assert.equal(log.deriveStatus(TASK), "WORKING", "EXECUTE must not discard the attach-time evidence");
  log.appendEvent(TASK, "checks_passed", "Verification checks passed");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFIED");
  log.appendEvent(TASK, "stage_completed", "Stage IMPROVE completed");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE", "IMPROVE after VERIFY stays verified");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFIED");
  log.appendEvent(TASK, "task_completed", "Task reported complete with evidence");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFIED");
  // The one-evidence-one-event invariant (F1): exactly one
  // evidence_recorded in the whole flow.
  assert.equal(
    log.getEvents().filter((e) => e.type === "evidence_recorded").length,
    1,
    "exactly one evidence_recorded in the full flow",
  );
  assert.equal(
    log.getEvents().filter((e) => e.type === "checks_passed").length,
    1,
    "exactly one checks_passed in the full flow",
  );
});

// F8 companion: the reset still happens when it should — a NEW execution
// round (or re-creation / reassignment) after verification is new
// unverified work, so it returns to WORKING until re-verified. This pins
// the conditional side of the fix: activity resets the pair only once a
// verification has completed.
test("F8: new execution_started / task_created after verification resets to WORKING until re-verified", () => {
  const verified = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(verified.deriveStatus(TASK), "VERIFIED COMPLETE");
  verified.appendEvent(TASK, "execution_started", "new execution round");
  assert.equal(verified.deriveStatus(TASK), "WORKING", "new execution after verification is unverified work");
  verified.appendEvent(TASK, "checks_passed", "re-checked");
  assert.equal(verified.deriveStatus(TASK), "WORKING", "checks alone do not re-verify");
  verified.appendEvent(TASK, "evidence_recorded", "re-recorded");
  assert.equal(verified.deriveStatus(TASK), "VERIFIED COMPLETE");

  const recreated = logWith("execution_started", "checks_passed", "evidence_recorded");
  recreated.appendEvent(TASK, "task_created", "task re-created");
  assert.equal(recreated.deriveStatus(TASK), "WORKING");
  recreated.appendEvent(TASK, "checks_passed", "re-checked");
  recreated.appendEvent(TASK, "evidence_recorded", "re-recorded");
  assert.equal(recreated.deriveStatus(TASK), "VERIFIED COMPLETE");
});

// F2 (Critic finding, 2026-12-08): creation alone is not work. A task
// that has only been created is IDLE (pending), not WORKING. A real
// claim / assignment is WORKING, and a re-creation after verification
// is still a new unverified round (F8 preserved), as is recovery from
// a failure on re-creation.
test("F2: task_created alone stays IDLE; task_created then task_assigned is WORKING; task_created after verification is WORKING", () => {
  assert.equal(logWith("task_created").deriveStatus(TASK), "IDLE");
  assert.equal(logWith("task_created", "task_assigned").deriveStatus(TASK), "WORKING");
  assert.equal(logWith("task_created", "execution_started").deriveStatus(TASK), "WORKING");

  const verified = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(verified.deriveStatus(TASK), "VERIFIED COMPLETE");
  verified.appendEvent(TASK, "task_created", "task re-created after verification");
  assert.equal(
    verified.deriveStatus(TASK),
    "WORKING",
    "F8 preserved: re-creation after verification is new unverified work",
  );

  const failed = logWith("execution_started", "task_failed");
  assert.equal(failed.deriveStatus(TASK), "FAILED");
  failed.appendEvent(TASK, "task_created", "task re-created after failure");
  assert.equal(failed.deriveStatus(TASK), "WORKING", "re-creation recovers from FAILED");
});

test("assignment_cleared returns to IDLE", () => {
  const log = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  log.appendEvent(TASK, "assignment_cleared", "assignment cleared");
  assert.equal(log.deriveStatus(TASK), "IDLE");
});

test("other-task events do not leak into this task's status", () => {
  const log = createMissionControlLog();
  log.appendEvent(OTHER, "execution_started", "other task working");
  log.appendEvent(OTHER, "checks_passed", "other task checked");
  log.appendEvent(OTHER, "evidence_recorded", "other task evidenced");
  assert.equal(log.deriveStatus(OTHER), "VERIFIED COMPLETE");
  assert.equal(log.deriveStatus(TASK), "IDLE");
  // A failure on the other task must not block this task.
  log.appendEvent(OTHER, "task_failed", "other task failed");
  assert.equal(log.deriveStatus(OTHER), "FAILED");
  assert.equal(log.deriveStatus(TASK), "IDLE");
  // Null-taskId events belong to no task.
  log.appendEvent(null, "task_failed", "system-wide note");
  assert.equal(log.deriveStatus(TASK), "IDLE");
  assert.equal(log.deriveStatus(OTHER), "FAILED");
});

test("append-only reads return copies; no delete/edit/clear method exists", () => {
  const log = createMissionControlLog();
  log.appendEvent(TASK, "execution_started", "original detail");
  const events = log.getEvents();
  assert.equal(events.length, 1);
  events[0].detail = "tampered";
  events.push({ id: "ev-9999", timestamp: "2000-01-01T00:00:00.000Z", taskId: TASK, type: "task_failed", detail: "injected" });
  assert.equal(log.getEvents().length, 1);
  assert.equal(log.getEvents()[0].detail, "original detail");

  const forTask = log.getEventsForTask(TASK);
  forTask[0].detail = "tampered again";
  assert.equal(log.getEventsForTask(TASK)[0].detail, "original detail");

  assert.equal("deleteEvent" in log, false);
  assert.equal("editEvent" in log, false);
  assert.equal("clear" in log, false);
});

test("ids are sequential ev-0001 etc. and timestamps are non-decreasing ISO strings", () => {
  const log = createMissionControlLog();
  const a = log.appendEvent(TASK, "task_created", "first");
  const b = log.appendEvent(TASK, "execution_started", "second");
  const c = log.appendEvent(TASK, "execution_activity", "third");
  assert.equal(a.id, "ev-0001");
  assert.equal(b.id, "ev-0002");
  assert.equal(c.id, "ev-0003");
  for (const event of [a, b, c]) {
    assert.match(event.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(!Number.isNaN(Date.parse(event.timestamp)));
  }
  assert.ok(a.timestamp <= b.timestamp);
  assert.ok(b.timestamp <= c.timestamp);
});

test("serialize round-trips as JSONL with trailing newline only when non-empty", () => {
  const empty = createMissionControlLog();
  assert.equal(empty.serialize(), "");

  const log = createMissionControlLog();
  log.appendEvent(TASK, "task_created", "created");
  log.appendEvent(TASK, "execution_started", "started");
  log.appendEvent(null, "evidence_recorded", "system note");
  const serialized = log.serialize();
  assert.ok(serialized.endsWith("\n"));
  assert.equal(serialized.endsWith("\n\n"), false);
  const lines = serialized.trimEnd().split("\n");
  assert.equal(lines.length, 3);
  const parsed = lines.map((line) => JSON.parse(line) as SystemEvent);
  assert.deepEqual(parsed, log.getEvents());
  assert.equal(parsed[0].id, "ev-0001");
  assert.equal(parsed[2].taskId, null);
});

test("deriveStatusFromEvents is a pure function of the given events", () => {
  const events: SystemEvent[] = [
    { id: "ev-0001", timestamp: "2026-12-08T00:00:00.000Z", taskId: TASK, type: "execution_started", detail: "started" },
    { id: "ev-0002", timestamp: "2026-12-08T00:01:00.000Z", taskId: TASK, type: "checks_passed", detail: "checked" },
    { id: "ev-0003", timestamp: "2026-12-08T00:02:00.000Z", taskId: TASK, type: "evidence_recorded", detail: "evidenced" },
  ];
  assert.equal(deriveStatusFromEvents(events, TASK), "VERIFIED COMPLETE");
  assert.equal(deriveStatusFromEvents(events.slice(0, 2), TASK), "WORKING");
  assert.equal(deriveStatusFromEvents(events, OTHER), "IDLE");
});

// ---------------------------------------------------------------------------
// Directive §4 / §14 status set (Priority 2): WORKING, IDLE, BLOCKED,
// FAILED, VERIFYING, VERIFIED, OFFLINE, UNASSIGNED. "VERIFIED COMPLETE"
// is kept as the legacy spelling of VERIFIED.
// ---------------------------------------------------------------------------

import {
  DIRECTIVE_STATUSES,
  deriveDirectiveStatusFromEvents,
  isVerifiedStatus,
  toDirectiveStatus,
} from "../src/lib/mission-control.ts";

test("DIRECTIVE_STATUSES lists exactly the eight directive statuses", () => {
  assert.deepEqual([...DIRECTIVE_STATUSES].sort(), [
    "BLOCKED",
    "FAILED",
    "IDLE",
    "OFFLINE",
    "UNASSIGNED",
    "VERIFIED",
    "VERIFYING",
    "WORKING",
  ]);
});

test("toDirectiveStatus maps VERIFIED COMPLETE to VERIFIED and leaves the rest unchanged", () => {
  assert.equal(toDirectiveStatus("VERIFIED COMPLETE"), "VERIFIED");
  for (const status of DIRECTIVE_STATUSES) {
    assert.equal(toDirectiveStatus(status), status);
  }
  assert.equal(isVerifiedStatus("VERIFIED COMPLETE"), true);
  assert.equal(isVerifiedStatus("VERIFIED"), true);
  assert.equal(isVerifiedStatus("WORKING"), false);
});

test("legacy deriveStatus still returns VERIFIED COMPLETE; directive form returns VERIFIED", () => {
  const log = logWith("execution_started", "checks_passed", "evidence_recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFIED");
  assert.equal(
    deriveDirectiveStatusFromEvents(log.getEvents(), TASK),
    "VERIFIED",
  );
});

test("verification_started moves to VERIFYING; checks+evidence then verify", () => {
  const log = logWith("execution_started", "verification_started");
  assert.equal(log.deriveStatus(TASK), "VERIFYING");
  assert.equal(log.deriveDirectiveStatus(TASK), "VERIFYING");
  log.appendEvent(TASK, "checks_passed", "checked");
  assert.equal(log.deriveStatus(TASK), "VERIFYING", "checks alone do not finish a verification");
  log.appendEvent(TASK, "evidence_recorded", "evidenced");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("verification_completed without the checks+evidence pair returns to WORKING", () => {
  const log = logWith("execution_started", "verification_started", "checks_passed", "verification_completed");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  const verified = logWith(
    "execution_started",
    "verification_started",
    "checks_passed",
    "evidence_recorded",
    "verification_completed",
  );
  assert.equal(verified.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("verification_failed moves to FAILED; a bare completion never overrides it", () => {
  const log = logWith("execution_started", "verification_started", "verification_failed");
  assert.equal(log.deriveStatus(TASK), "FAILED");
  assert.equal(log.deriveDirectiveStatus(TASK), "FAILED");
  log.appendEvent(TASK, "task_completed", "claimed done anyway");
  assert.equal(log.deriveStatus(TASK), "FAILED");
  // New activity recovers to WORKING, and re-verification works.
  log.appendEvent(TASK, "execution_activity", "retrying");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  log.appendEvent(TASK, "checks_passed", "re-checked");
  log.appendEvent(TASK, "evidence_recorded", "re-recorded");
  assert.equal(log.deriveStatus(TASK), "VERIFIED COMPLETE");
});

test("agent_offline moves to OFFLINE; agent_online and activity resume WORKING", () => {
  const log = logWith("execution_started", "agent_offline");
  assert.equal(log.deriveStatus(TASK), "OFFLINE");
  log.appendEvent(TASK, "agent_online", "back online");
  assert.equal(log.deriveStatus(TASK), "WORKING");

  const offlineAgain = logWith("execution_started", "agent_offline");
  offlineAgain.appendEvent(TASK, "execution_activity", "resumed while flagged offline");
  assert.equal(offlineAgain.deriveStatus(TASK), "WORKING");

  // agent_online when not offline leaves the status unchanged.
  const working = logWith("execution_started");
  working.appendEvent(TASK, "agent_online", "spurious online event");
  assert.equal(working.deriveStatus(TASK), "WORKING");
});

test("task_unassigned moves to UNASSIGNED; task_assigned resumes WORKING", () => {
  const log = logWith("execution_started", "task_unassigned");
  assert.equal(log.deriveStatus(TASK), "UNASSIGNED");
  log.appendEvent(TASK, "task_assigned", "reassigned");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  // A bare completion while unassigned neither completes nor resumes.
  const unassigned = logWith("execution_started", "task_unassigned");
  unassigned.appendEvent(TASK, "task_completed", "claimed done while unassigned");
  assert.equal(unassigned.deriveStatus(TASK), "UNASSIGNED");
});

test("new statuses do not leak across tasks", () => {
  const log = createMissionControlLog();
  log.appendEvent(TASK, "execution_started", "working");
  log.appendEvent(OTHER, "agent_offline", "other agent offline");
  assert.equal(log.deriveStatus(TASK), "WORKING");
  assert.equal(log.deriveStatus(OTHER), "OFFLINE");
  log.appendEvent(OTHER, "verification_failed", "other verification failed");
  assert.equal(log.deriveDirectiveStatus(OTHER), "FAILED");
  assert.equal(log.deriveStatus(TASK), "WORKING");
});
