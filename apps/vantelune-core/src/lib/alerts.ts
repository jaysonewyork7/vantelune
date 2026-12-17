// Alert system — safe local implementation only.
//
// Derives alerts ONLY from recorded system events (the Mission Control
// event log) and from the task queue's dead-letter entries. It creates
// nothing on a timer and invents no activity: an empty event log produces
// zero alerts, and every alert cites the source event (or dead-letter
// entry) that caused it.
//
// Delivery is claimed ONLY when an injected transport returns a receipt.
// This module still has no built-in transport and no channel is live by
// itself: email, dashboard, and mobile channels start pending, and a
// delivery is recorded as "delivered" only through markDelivered(), which
// is called by src/lib/alert-delivery.ts after a transport returns a
// receipt (see that module). A bare attempt is recorded only as
// attempted_unverified. Nothing in this file may be used to claim an alert
// was sent or received on attempt alone. Teams/Slack has no connector and
// no approval and is not built here.
//
// Severity and cadence follow the alert policy approved in principle
// (Master Directive v1.2, Hour 1):
//   critical — immediate (email + live dashboard + mobile once deployed/tested)
//   warning  — batched every 15 minutes
//   routine  — daily summary
// The cadence is recorded as policy data (dueAt per alert); no timer in
// this module fires anything. Escalation chain: Agent -> Team Lead ->
// Department Head -> Operations -> Founder. An unacknowledged critical
// alert escalates to the Founder after the recorded deadline.
//
// Pure and dependency-free: no imports from other Vantelune Core modules, no
// fetch, no secrets, no filesystem, no D1, no timers. In-memory only —
// alerts are lost on restart until a durable store is approved.
//
// Superintelligence-grade orchestration language only — never a claim of
// superintelligence or AGI.

export type AlertSeverity = "critical" | "warning" | "routine";

export type AlertStatus = "open" | "acknowledged" | "escalated" | "resolved";

/** Delivery channels named by the approved policy. None is live. */
export type AlertChannel = "email" | "dashboard" | "mobile";

/**
 * A delivery attempt starts pending, becomes attempted_unverified on a
 * bare attempt, and becomes "delivered" only when an injected transport
 * returns a receipt and markDelivered() records it. There is no "sent"
 * status: delivery is claimed only on a transport receipt.
 */
export type DeliveryAttemptStatus = "pending" | "attempted_unverified" | "delivered";

export interface DeliveryAttempt {
  channel: AlertChannel;
  status: DeliveryAttemptStatus;
  attemptedAt: string | null;
  /** Transport receipt id; null until the delivery is verified delivered. */
  receiptId: string | null;
}

/** One alert, derived from exactly one source event or dead-letter entry. */
export interface Alert {
  id: string;
  severity: AlertSeverity;
  /** Source event id from the Mission Control log, or `dead-letter:<taskId>`. */
  sourceId: string;
  taskId: string | null;
  title: string;
  detail: string;
  createdAt: string;
  /**
   * When this alert becomes due for its channel under the recorded
   * cadence: critical = immediately (createdAt), warning = next 15-minute
   * batch boundary, routine = next daily summary boundary (00:00 UTC).
   * This is policy data only — nothing fires at dueAt.
   */
  dueAt: string;
  status: AlertStatus;
  /** Owner who acknowledged the alert, or the escalation owner. Null while unowned. */
  owner: string | null;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  escalatedAt: string | null;
  /** Escalation level reached, 0 = not escalated. 5 = Founder. */
  escalationLevel: number;
  /** Delivery attempts per channel; all start pending, none is live. */
  delivery: DeliveryAttempt[];
}

/** The escalation chain from the approved alert policy. */
export const ESCALATION_CHAIN: readonly string[] = [
  "Agent",
  "Team Lead",
  "Department Head",
  "Operations",
  "Founder",
];

/** Unacknowledged critical alerts escalate to the Founder after this long. */
export const CRITICAL_ESCALATION_DEADLINE_MS = 30 * 60 * 1000; // 30 minutes

/** Warning alerts are batched on this cadence (policy, not a timer). */
export const WARNING_BATCH_MS = 15 * 60 * 1000; // 15 minutes

/** Routine alerts are summarised on this cadence (policy, not a timer). */
export const ROUTINE_SUMMARY_MS = 24 * 60 * 60 * 1000; // daily

/** Cadence label per severity, as recorded in the approved policy. */
export const ALERT_CADENCE: Record<AlertSeverity, string> = {
  critical: "immediate",
  warning: "batched every 15 minutes",
  routine: "daily summary",
};

/**
 * Which Mission Control event types raise an alert, and at what severity.
 * Event types not listed here raise no alert — silence is the default,
 * so a quiet system is reported as quiet, never as healthy-by-invention.
 *
 * - critical: task_failed, task_timed_out, verification_failed
 *   (a failure that needs a human now)
 * - warning: dependency_unresolved, agent_offline, task_unassigned
 *   (degraded or blocked, but the work itself has not failed)
 * - routine: task_completed, verification_completed, agent_online
 *   (normal progress, for the daily summary only)
 */
export const EVENT_SEVERITY: Record<string, AlertSeverity> = {
  task_failed: "critical",
  task_timed_out: "critical",
  verification_failed: "critical",
  dependency_unresolved: "warning",
  agent_offline: "warning",
  task_unassigned: "warning",
  task_completed: "routine",
  verification_completed: "routine",
  agent_online: "routine",
};

export interface AlertSourceEvent {
  id: string;
  timestamp: string;
  taskId: string | null;
  type: string;
  detail: string;
}

export interface DeadLetterSource {
  taskId: string;
  reason: "failed" | "timeout";
  attempts: number;
  lastError: string | null;
  failedAt: string;
}

export interface AlertStore {
  /** Derive alerts from events; one alert per alert-raising event, deduped by event id. */
  deriveFromEvents(events: AlertSourceEvent[]): Alert[];
  /** Derive critical alerts from dead-letter entries; deduped by task id. */
  deriveFromDeadLetter(entries: DeadLetterSource[]): Alert[];
  getAlerts(): Alert[];
  getAlert(id: string): Alert | null;
  getOpenAlerts(): Alert[];
  getAlertsBySeverity(severity: AlertSeverity): Alert[];
  /** Acknowledge an open alert, recording its owner. Returns false unless the alert is open. */
  acknowledge(id: string, owner: string): boolean;
  /** Resolve an acknowledged or escalated alert. Returns false unless it was acknowledged or escalated. */
  resolve(id: string): boolean;
  /**
   * Escalate every open critical alert older than the deadline to the
   * Founder (escalation level 5). `nowMs` defaults to Date.now() so tests
   * can pass a fixed clock. Returns the escalated alerts.
   */
  escalateOverdueCritical(nowMs?: number): Alert[];
  /** Record that a delivery attempt was made on a channel — as attempted, never as delivered. */
  noteDeliveryAttempt(id: string, channel: AlertChannel): boolean;
  /**
   * Record a verified delivery on a channel, with the transport receipt
   * id. Returns false unless the alert exists and the channel exists.
   * This is the ONLY way an attempt becomes "delivered", and it is
   * called only by alert-delivery.ts after a transport returns a receipt.
   */
  markDelivered(id: string, channel: AlertChannel, receiptId: string): boolean;
  summarize(): AlertSummary;
}

export interface AlertSummary {
  total: number;
  open: number;
  acknowledged: number;
  escalated: number;
  resolved: number;
  bySeverity: Record<AlertSeverity, number>;
  /** True only when every recorded delivery attempt is pending/unverified — i.e. nothing live has been claimed. */
  allDeliveryUnverified: boolean;
}

function computeDueAt(severity: AlertSeverity, createdAtMs: number): string {
  if (severity === "critical") return new Date(createdAtMs).toISOString();
  if (severity === "warning") {
    const nextBoundary = Math.ceil((createdAtMs + 1) / WARNING_BATCH_MS) * WARNING_BATCH_MS;
    return new Date(nextBoundary).toISOString();
  }
  // routine: next 00:00 UTC boundary.
  const nextDay = new Date(createdAtMs);
  nextDay.setUTCHours(0, 0, 0, 0);
  if (nextDay.getTime() <= createdAtMs) nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay.toISOString();
}

function titleForEvent(type: string, taskId: string | null): string {
  const task = taskId ? ` (task ${taskId})` : "";
  switch (type) {
    case "task_failed":
      return `Task failed${task}`;
    case "task_timed_out":
      return `Task timed out${task}`;
    case "verification_failed":
      return `Verification failed${task}`;
    case "dependency_unresolved":
      return `Dependency unresolved${task}`;
    case "agent_offline":
      return `Agent offline${task}`;
    case "task_unassigned":
      return `Task unassigned${task}`;
    case "task_completed":
      return `Task completed${task}`;
    case "verification_completed":
      return `Verification completed${task}`;
    case "agent_online":
      return `Agent online${task}`;
    default:
      return `Event ${type}${task}`;
  }
}

function copyAlert(alert: Alert): Alert {
  return { ...alert, delivery: alert.delivery.map((d) => ({ ...d })) };
}

export function createAlertStore(): AlertStore {
  const alerts: Alert[] = [];
  const seenSourceIds = new Set<string>();
  let counter = 0;

  function makeAlert(
    severity: AlertSeverity,
    sourceId: string,
    taskId: string | null,
    title: string,
    detail: string,
    createdAtMs: number,
  ): Alert {
    counter += 1;
    return {
      id: `alert-${String(counter).padStart(4, "0")}`,
      severity,
      sourceId,
      taskId,
      title,
      detail,
      createdAt: new Date(createdAtMs).toISOString(),
      dueAt: computeDueAt(severity, createdAtMs),
      status: "open",
      owner: null,
      acknowledgedBy: null,
      acknowledgedAt: null,
      escalatedAt: null,
      escalationLevel: 0,
      // All channels start pending. No channel is live; no attempt has
      // been made. Delivery is claimed only when an injected transport
      // returns a receipt and markDelivered() records it (see
      // alert-delivery.ts); receiptId stays null until then.
      delivery: (["email", "dashboard", "mobile"] as AlertChannel[]).map((channel) => ({
        channel,
        status: "pending" as DeliveryAttemptStatus,
        attemptedAt: null,
        receiptId: null,
      })),
    };
  }

  function find(id: string): Alert | undefined {
    return alerts.find((alert) => alert.id === id);
  }

  return {
    deriveFromEvents(events) {
      const created: Alert[] = [];
      for (const event of events) {
        const severity = EVENT_SEVERITY[event.type];
        if (severity === undefined) continue; // No alert for this event type.
        if (seenSourceIds.has(event.id)) continue; // Dedupe: one alert per event.
        seenSourceIds.add(event.id);
        const createdAtMs = Date.parse(event.timestamp);
        const alert = makeAlert(
          severity,
          event.id,
          event.taskId,
          titleForEvent(event.type, event.taskId),
          event.detail,
          Number.isNaN(createdAtMs) ? Date.now() : createdAtMs,
        );
        alerts.push(alert);
        created.push(copyAlert(alert));
      }
      return created;
    },

    deriveFromDeadLetter(entries) {
      const created: Alert[] = [];
      for (const entry of entries) {
        const sourceId = `dead-letter:${entry.taskId}`;
        if (seenSourceIds.has(sourceId)) continue;
        seenSourceIds.add(sourceId);
        const failedAtMs = Date.parse(entry.failedAt);
        const detail =
          `Task ${entry.taskId} reached the dead letter queue (${entry.reason}) ` +
          `after ${entry.attempts} attempt(s).` +
          (entry.lastError ? ` Last error: ${entry.lastError}` : "");
        const alert = makeAlert(
          "critical",
          sourceId,
          entry.taskId,
          `Task dead-lettered (${entry.reason})`,
          detail,
          Number.isNaN(failedAtMs) ? Date.now() : failedAtMs,
        );
        alerts.push(alert);
        created.push(copyAlert(alert));
      }
      return created;
    },

    getAlerts() {
      return alerts.map(copyAlert);
    },

    getAlert(id) {
      const alert = find(id);
      return alert ? copyAlert(alert) : null;
    },

    getOpenAlerts() {
      return alerts.filter((alert) => alert.status === "open").map(copyAlert);
    },

    getAlertsBySeverity(severity) {
      return alerts.filter((alert) => alert.severity === severity).map(copyAlert);
    },

    acknowledge(id, owner) {
      const alert = find(id);
      if (!alert || alert.status !== "open") return false;
      if (owner.trim() === "") return false;
      alert.status = "acknowledged";
      alert.owner = owner;
      alert.acknowledgedBy = owner;
      alert.acknowledgedAt = new Date().toISOString();
      return true;
    },

    resolve(id) {
      const alert = find(id);
      if (!alert || (alert.status !== "acknowledged" && alert.status !== "escalated")) return false;
      alert.status = "resolved";
      return true;
    },

    escalateOverdueCritical(nowMs = Date.now()) {
      const escalated: Alert[] = [];
      for (const alert of alerts) {
        if (alert.status !== "open") continue;
        if (alert.severity !== "critical") continue;
        if (nowMs - Date.parse(alert.createdAt) <= CRITICAL_ESCALATION_DEADLINE_MS) continue;
        alert.status = "escalated";
        alert.escalationLevel = ESCALATION_CHAIN.length; // 5 = Founder
        alert.owner = "Founder";
        alert.escalatedAt = new Date(nowMs).toISOString();
        escalated.push(copyAlert(alert));
      }
      return escalated;
    },

    noteDeliveryAttempt(id, channel) {
      const alert = find(id);
      if (!alert) return false;
      const attempt = alert.delivery.find((d) => d.channel === channel);
      if (!attempt) return false;
      // Recorded as attempted and unverified — never as sent/delivered.
      attempt.status = "attempted_unverified";
      attempt.attemptedAt = new Date().toISOString();
      return true;
    },

    markDelivered(id, channel, receiptId) {
      const alert = find(id);
      if (!alert) return false;
      const attempt = alert.delivery.find((d) => d.channel === channel);
      if (!attempt) return false;
      // The only path to "delivered": a transport receipt recorded here.
      attempt.status = "delivered";
      attempt.receiptId = receiptId;
      attempt.attemptedAt = new Date().toISOString();
      return true;
    },

    summarize() {
      const bySeverity: Record<AlertSeverity, number> = {
        critical: 0,
        warning: 0,
        routine: 0,
      };
      let open = 0;
      let acknowledged = 0;
      let escalated = 0;
      let resolved = 0;
      let allDeliveryUnverified = true;
      for (const alert of alerts) {
        bySeverity[alert.severity] += 1;
        if (alert.status === "open") open += 1;
        else if (alert.status === "acknowledged") acknowledged += 1;
        else if (alert.status === "escalated") escalated += 1;
        else if (alert.status === "resolved") resolved += 1;
        for (const attempt of alert.delivery) {
          if (attempt.status !== "pending" && attempt.status !== "attempted_unverified") {
            allDeliveryUnverified = false;
          }
        }
      }
      return {
        total: alerts.length,
        open,
        acknowledged,
        escalated,
        resolved,
        bySeverity,
        allDeliveryUnverified,
      };
    },
  };
}
