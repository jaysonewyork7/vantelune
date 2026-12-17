// Mission Control — append-only system event log with event-derived status.
//
// Pure and dependency-free: no imports from other Vantelune Core modules, no
// fetch, no secrets, no filesystem, no D1. Status is derived ONLY from the
// recorded system events — never from self-reported status — so a bare
// completion claim cannot pass and a failure always shows as FAILED until
// new activity or verified evidence follows it. Jayson (Founder) is the final
// authority; this log records what happened, it approves nothing.
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.
//
// Directive §4 / §14 status set (Final Founder Directive): WORKING, IDLE,
// BLOCKED, FAILED, VERIFYING, VERIFIED, OFFLINE, UNASSIGNED. The earlier
// "VERIFIED COMPLETE" value is kept as a legacy alias for backwards
// compatibility and maps to VERIFIED via toDirectiveStatus() — see below.

/** The eight statuses of the Final Founder Directive. */
export type DirectiveStatus =
  | "WORKING"
  | "IDLE"
  | "BLOCKED"
  | "FAILED"
  | "VERIFYING"
  | "VERIFIED"
  | "OFFLINE"
  | "UNASSIGNED";

export const DIRECTIVE_STATUSES: readonly DirectiveStatus[] = [
  "WORKING",
  "IDLE",
  "BLOCKED",
  "FAILED",
  "VERIFYING",
  "VERIFIED",
  "OFFLINE",
  "UNASSIGNED",
];

/**
 * Agent status as derived from events. Includes the legacy
 * "VERIFIED COMPLETE" value (identical in meaning to VERIFIED); new code
 * should use toDirectiveStatus() / deriveDirectiveStatus() for the
 * canonical directive form.
 */
export type AgentStatus = DirectiveStatus | "VERIFIED COMPLETE";

/** Map a derived status to its canonical directive form. */
export function toDirectiveStatus(status: AgentStatus): DirectiveStatus {
  return status === "VERIFIED COMPLETE" ? "VERIFIED" : status;
}

/** True when the status counts as verified (either spelling). */
export function isVerifiedStatus(status: AgentStatus): boolean {
  return status === "VERIFIED" || status === "VERIFIED COMPLETE";
}

export type SystemEventType =
  | "task_created"
  | "execution_started"
  | "execution_activity"
  | "stage_completed"
  | "task_failed"
  | "task_timed_out"
  | "dependency_unresolved"
  | "checks_passed"
  | "evidence_recorded"
  | "task_completed"
  | "assignment_cleared"
  // Directive §14 additions (Priority 2): failure, verification
  // start/end, offline/online, (un)assignment. Each maps to one of the
  // eight directive statuses in deriveStatusFromEvents below.
  | "verification_started"
  | "verification_completed"
  | "verification_failed"
  | "agent_offline"
  | "agent_online"
  | "task_unassigned"
  | "task_assigned";

export interface SystemEvent {
  id: string;
  timestamp: string;
  taskId: string | null;
  type: SystemEventType;
  detail: string;
}

export interface MissionControlLog {
  appendEvent(taskId: string | null, type: SystemEventType, detail: string): SystemEvent;
  getEvents(): SystemEvent[];
  getEventsForTask(taskId: string): SystemEvent[];
  deriveStatus(taskId: string): AgentStatus;
  /** Canonical directive status for a task (VERIFIED COMPLETE → VERIFIED). */
  deriveDirectiveStatus(taskId: string): DirectiveStatus;
  serialize(): string;
}

/**
 * Derive a task's status from its events only, scanned in append order.
 *
 * - Start IDLE.
 * - task_created => IDLE when the task has only just been created (F2,
 *   Critic finding, 2026-12-08): creation alone is not work, so a
 *   merely-pending task is IDLE, not WORKING. From any other status
 *   the previous behaviour is kept: a re-creation after verification
 *   is a new unverified round (F8 preserved — resets the
 *   checks+evidence pair and returns to WORKING), and re-creation
 *   recovers from FAILED / BLOCKED / OFFLINE / UNASSIGNED.
 * - execution_started / execution_activity / task_assigned => WORKING.
 *   A completed verification is invalidated by new activity: when the
 *   status is VERIFIED COMPLETE, these events reset the checks+evidence
 *   pair (a new execution round is new unverified work). Before any
 *   verification has completed, they do NOT reset the pair — activity
 *   in the same pass is progress toward verification, not new work
 *   after it. Resetting unconditionally discarded attach-time
 *   evidence_recorded on every stage_completed / execution_started and
 *   left a verified task derived as WORKING (F8, Hour 8, 2026-12-08).
 *   Recovery from BLOCKED, FAILED, OFFLINE and UNASSIGNED alike:
 *   new activity means work has resumed.
 * - stage_completed => WORKING when not already verified; it NEVER resets
 *   the checks+evidence pair and NEVER demotes a verified task. Stage
 *   progression is within one workflow pass (PLAN → EXECUTE → VERIFY →
 *   IMPROVE → REPORT): IMPROVE and REPORT complete after VERIFY in the
 *   same pass, so demoting on them would keep a verified task WORKING
 *   forever (F8). A genuinely new round of work starts with
 *   execution_started / task_created, which do reset once verified.
 * - task_failed => FAILED (and reset the pair). task_timed_out /
 *   dependency_unresolved => BLOCKED (and reset the pair). A task failure
 *   is a failure, not a block: FAILED is the task's own status, distinct
 *   from a timeout or an unresolved dependency (BLOCKED).
 * - verification_started => VERIFYING (fresh verification attempt; resets
 *   the pair). verification_completed => VERIFIED COMPLETE only if the
 *   checks+evidence pair is complete, otherwise back to WORKING (the
 *   verification ended without proof). verification_failed => FAILED
 *   (and reset the pair).
 * - checks_passed / evidence_recorded: VERIFIED COMPLETE only once BOTH
 *   have occurred since the last failure/activity, with neither a failure
 *   nor new activity after the second of the pair. Either one alone
 *   leaves the status unchanged (WORKING, or VERIFYING if a verification
 *   is in progress).
 * - task_completed => VERIFIED COMPLETE only if checks+evidence were both
 *   recorded before it; otherwise it stays FAILED after a failure, BLOCKED
 *   after a timeout/dependency block, or WORKING after activity with no
 *   checks/evidence (a bare completion claim never passes). A bare
 *   completion while VERIFYING stays VERIFYING; while FAILED it stays FAILED.
 * - assignment_cleared => IDLE (and reset the pair).
 * - task_unassigned => UNASSIGNED (and reset the pair).
 * - agent_offline => OFFLINE (pair preserved: going offline does not
 *   discard verification already recorded; resuming activity resets it
 *   as usual). agent_online => WORKING, but only when currently OFFLINE;
 *   otherwise it leaves the status unchanged.
 * - Events for other tasks (or with a null taskId) never affect this task.
 *
 * The returned "VERIFIED COMPLETE" is the legacy spelling of the
 * directive's VERIFIED; use toDirectiveStatus() for the canonical form.
 */
export function deriveStatusFromEvents(events: SystemEvent[], taskId: string): AgentStatus {
  let status: AgentStatus = "IDLE";
  let checksPassed = false;
  let evidenceRecorded = false;

  for (const event of events) {
    if (event.taskId !== taskId) continue;

    switch (event.type) {
      case "task_created":
        // F2 fix (Critic finding, 2026-12-08): creation alone is not
        // work. When the task has only just been created (current
        // status IDLE — no work has started), leave it IDLE (pending,
        // not working). From any other status keep the existing
        // behaviour: a re-creation after verification is a new
        // unverified round (F8 preserved — reset the pair, WORKING),
        // and re-creation recovers from FAILED / BLOCKED / OFFLINE /
        // UNASSIGNED (work has resumed).
        if (status === "VERIFIED COMPLETE") {
          checksPassed = false;
          evidenceRecorded = false;
          status = "WORKING";
        } else if (status !== "IDLE") {
          status = "WORKING";
        }
        break;

      case "execution_started":
      case "execution_activity":
      case "task_assigned":
        // F8 fix (Critic finding, Hour 8, 2026-12-08): reset the
        // checks+evidence pair only when a verification has already
        // completed (status VERIFIED COMPLETE) — new activity after
        // verification is new unverified work. Before verification
        // completes, activity in the same pass must not discard the
        // pair: the attach-time evidence_recorded would otherwise be
        // dropped by the PLAN/EXECUTE events that follow it, and the
        // VERIFY stage's checks_passed would then have no partner.
        if (status === "VERIFIED COMPLETE") {
          checksPassed = false;
          evidenceRecorded = false;
        }
        status = "WORKING";
        break;

      case "stage_completed":
        // F8 fix: stage progression never resets the pair and never
        // demotes a verified task — IMPROVE and REPORT complete after
        // VERIFY in the same workflow pass. A non-verified task still
        // moves to WORKING (recovery from FAILED / BLOCKED / OFFLINE /
        // UNASSIGNED: work has resumed).
        if (status !== "VERIFIED COMPLETE") {
          status = "WORKING";
        }
        break;

      case "task_failed":
        status = "FAILED";
        checksPassed = false;
        evidenceRecorded = false;
        break;

      case "task_timed_out":
      case "dependency_unresolved":
        status = "BLOCKED";
        checksPassed = false;
        evidenceRecorded = false;
        break;

      case "verification_started":
        status = "VERIFYING";
        checksPassed = false;
        evidenceRecorded = false;
        break;

      case "verification_completed":
        if (checksPassed && evidenceRecorded) {
          status = "VERIFIED COMPLETE";
        } else if (status === "VERIFYING") {
          status = "WORKING";
        }
        break;

      case "verification_failed":
        status = "FAILED";
        checksPassed = false;
        evidenceRecorded = false;
        break;

      case "agent_offline":
        status = "OFFLINE";
        break;

      case "agent_online":
        if (status === "OFFLINE") status = "WORKING";
        break;

      case "task_unassigned":
        status = "UNASSIGNED";
        checksPassed = false;
        evidenceRecorded = false;
        break;

      case "checks_passed":
        checksPassed = true;
        if (evidenceRecorded) status = "VERIFIED COMPLETE";
        break;

      case "evidence_recorded":
        evidenceRecorded = true;
        if (checksPassed) status = "VERIFIED COMPLETE";
        break;

      case "task_completed":
        if (checksPassed && evidenceRecorded) {
          status = "VERIFIED COMPLETE";
        } else if (status === "BLOCKED" || status === "FAILED" || status === "VERIFYING") {
          // A bare completion claim never overrides a failure, a failed
          // verification, or an in-progress verification.
        } else if (status === "OFFLINE" || status === "UNASSIGNED") {
          // A completion claim from an offline or unassigned task is not
          // activity: the status does not change, and it does not complete.
        } else {
          // A bare completion claim (after activity, or with no prior
          // events at all) does not complete: it stays WORKING.
          status = "WORKING";
        }
        break;

      case "assignment_cleared":
        status = "IDLE";
        checksPassed = false;
        evidenceRecorded = false;
        break;
    }
  }

  return status;
}

/** Canonical directive status for a task, derived from events only. */
export function deriveDirectiveStatusFromEvents(events: SystemEvent[], taskId: string): DirectiveStatus {
  return toDirectiveStatus(deriveStatusFromEvents(events, taskId));
}

export function createMissionControlLog(): MissionControlLog {
  const events: SystemEvent[] = [];
  let counter = 0;
  let lastTimestamp = "";

  function appendEvent(taskId: string | null, type: SystemEventType, detail: string): SystemEvent {
    counter += 1;
    // ISO timestamps, non-decreasing in append order: clamp to the previous
    // timestamp if the clock has not advanced (same millisecond / skew).
    let timestamp = new Date().toISOString();
    if (timestamp < lastTimestamp) timestamp = lastTimestamp;
    lastTimestamp = timestamp;
    const event: SystemEvent = {
      id: `ev-${String(counter).padStart(4, "0")}`,
      timestamp,
      taskId,
      type,
      detail,
    };
    events.push(event);
    return { ...event };
  }

  function getEvents(): SystemEvent[] {
    return events.map((event) => ({ ...event }));
  }

  function getEventsForTask(taskId: string): SystemEvent[] {
    return events.filter((event) => event.taskId === taskId).map((event) => ({ ...event }));
  }

  function deriveStatus(taskId: string): AgentStatus {
    return deriveStatusFromEvents(events, taskId);
  }

  function deriveDirectiveStatus(taskId: string): DirectiveStatus {
    return deriveDirectiveStatusFromEvents(events, taskId);
  }

  function serialize(): string {
    if (events.length === 0) return "";
    return events.map((event) => JSON.stringify(event)).join("\n") + "\n";
  }

  return { appendEvent, getEvents, getEventsForTask, deriveStatus, deriveDirectiveStatus, serialize };
}
