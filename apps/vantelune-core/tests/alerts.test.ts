// Alert system tests — safe local implementation only.
// No delivery is live; these tests assert that nothing here can claim
// an alert was sent or delivered, and that alerts derive only from real
// events or dead-letter entries (never from a timer or invented activity).

import test from "node:test";
import assert from "node:assert/strict";
import {
  ALERT_CADENCE,
  CRITICAL_ESCALATION_DEADLINE_MS,
  ESCALATION_CHAIN,
  createAlertStore,
  type AlertSourceEvent,
  type DeadLetterSource,
} from "../src/lib/alerts.ts";

function event(overrides: Partial<AlertSourceEvent> = {}): AlertSourceEvent {
  return {
    id: "ev-0001",
    timestamp: "2026-12-08T04:55:00.000Z",
    taskId: "task-1",
    type: "task_failed",
    detail: "worker crashed",
    ...overrides,
  };
}

test("empty event log produces zero alerts — no fake alerts", () => {
  const store = createAlertStore();
  assert.deepEqual(store.deriveFromEvents([]), []);
  assert.equal(store.summarize().total, 0);
});

test("event types with no alert mapping raise no alert", () => {
  const store = createAlertStore();
  const created = store.deriveFromEvents([
    event({ id: "ev-0001", type: "execution_started" }),
    event({ id: "ev-0002", type: "checks_passed" }),
    event({ id: "ev-0003", type: "stage_completed" }),
  ]);
  assert.equal(created.length, 0);
});

test("failure events raise critical alerts, offline raises warning, completion raises routine", () => {
  const store = createAlertStore();
  const created = store.deriveFromEvents([
    event({ id: "ev-0001", type: "task_failed" }),
    event({ id: "ev-0002", type: "task_timed_out" }),
    event({ id: "ev-0003", type: "verification_failed" }),
    event({ id: "ev-0004", type: "agent_offline" }),
    event({ id: "ev-0005", type: "dependency_unresolved" }),
    event({ id: "ev-0006", type: "task_completed" }),
    event({ id: "ev-0007", type: "agent_online" }),
  ]);
  assert.equal(created.length, 7);
  assert.deepEqual(
    created.map((a) => a.severity),
    ["critical", "critical", "critical", "warning", "warning", "routine", "routine"],
  );
  const summary = store.summarize();
  assert.deepEqual(summary.bySeverity, { critical: 3, warning: 2, routine: 2 });
});

test("one alert per event: re-deriving the same events creates no duplicates", () => {
  const store = createAlertStore();
  const events = [event({ id: "ev-0001" }), event({ id: "ev-0002", type: "agent_offline" })];
  assert.equal(store.deriveFromEvents(events).length, 2);
  assert.equal(store.deriveFromEvents(events).length, 0);
  assert.equal(store.summarize().total, 2);
});

test("alert cites its source event and task", () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event({ id: "ev-0042", taskId: "task-9" })]);
  assert.equal(alert.sourceId, "ev-0042");
  assert.equal(alert.taskId, "task-9");
  assert.equal(alert.status, "open");
  assert.equal(alert.owner, null);
});

test("cadence is recorded as policy: critical immediate, warning next 15-min boundary, routine next midnight UTC", () => {
  assert.equal(ALERT_CADENCE.critical, "immediate");
  assert.equal(ALERT_CADENCE.warning, "batched every 15 minutes");
  assert.equal(ALERT_CADENCE.routine, "daily summary");
  const store = createAlertStore();
  const [critical, warning, routine] = store.deriveFromEvents([
    event({ id: "ev-0001", type: "task_failed", timestamp: "2026-12-08T04:55:00.000Z" }),
    event({ id: "ev-0002", type: "agent_offline", timestamp: "2026-12-08T04:55:00.000Z" }),
    event({ id: "ev-0003", type: "task_completed", timestamp: "2026-12-08T04:55:00.000Z" }),
  ]);
  assert.equal(critical.dueAt, "2026-12-08T04:55:00.000Z");
  // 04:55 is inside the 04:45–05:00 batch, so the next boundary is 05:00.
  assert.equal(warning.dueAt, "2026-12-08T05:00:00.000Z");
  assert.equal(routine.dueAt, "2026-12-09T00:00:00.000Z");
});

test("acknowledgement records an owner; only open alerts can be acknowledged", () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  assert.equal(store.acknowledge(alert.id, ""), false);
  assert.equal(store.acknowledge(alert.id, "Team Lead"), true);
  const after = store.getAlert(alert.id)!;
  assert.equal(after.status, "acknowledged");
  assert.equal(after.owner, "Team Lead");
  assert.equal(after.acknowledgedBy, "Team Lead");
  assert.ok(after.acknowledgedAt !== null);
  assert.equal(store.acknowledge(alert.id, "Operations"), false);
  assert.equal(store.resolve(alert.id), true);
  assert.equal(store.getAlert(alert.id)!.status, "resolved");
  assert.equal(store.resolve(alert.id), false);
});

test("dead-letter entries raise critical alerts, deduped by task id", () => {
  const store = createAlertStore();
  const entry: DeadLetterSource = {
    taskId: "task-7",
    reason: "failed",
    attempts: 3,
    lastError: "boom",
    failedAt: "2026-12-08T04:55:00.000Z",
  };
  const created = store.deriveFromDeadLetter([entry]);
  assert.equal(created.length, 1);
  assert.equal(created[0].severity, "critical");
  assert.equal(created[0].sourceId, "dead-letter:task-7");
  assert.equal(store.deriveFromDeadLetter([entry]).length, 0);
  assert.equal(store.deriveFromDeadLetter([]).length, 0);
});

test("unacknowledged critical alerts escalate to the Founder only after the deadline", () => {
  const store = createAlertStore();
  const createdAt = Date.parse("2026-12-08T04:00:00.000Z");
  const [critical] = store.deriveFromEvents([
    event({ id: "ev-0001", timestamp: "2026-12-08T04:00:00.000Z" }),
  ]);
  // Before the deadline: no escalation.
  assert.equal(store.escalateOverdueCritical(createdAt + CRITICAL_ESCALATION_DEADLINE_MS).length, 0);
  // After the deadline: escalated to the Founder.
  const escalated = store.escalateOverdueCritical(createdAt + CRITICAL_ESCALATION_DEADLINE_MS + 1);
  assert.equal(escalated.length, 1);
  assert.equal(escalated[0].id, critical.id);
  assert.equal(escalated[0].status, "escalated");
  assert.equal(escalated[0].owner, "Founder");
  assert.equal(escalated[0].escalationLevel, ESCALATION_CHAIN.length);
  assert.equal(ESCALATION_CHAIN[ESCALATION_CHAIN.length - 1], "Founder");
  assert.ok(escalated[0].escalatedAt !== null);
  // Acknowledged criticals and non-critical alerts never escalate.
  const store2 = createAlertStore();
  const [ack] = store2.deriveFromEvents([
    event({ id: "ev-0001", timestamp: "2026-12-08T04:00:00.000Z" }),
  ]);
  store2.deriveFromEvents([
    event({ id: "ev-0002", type: "agent_offline", timestamp: "2026-12-08T04:00:00.000Z" }),
  ]);
  assert.equal(store2.acknowledge(ack.id, "Team Lead"), true);
  assert.equal(store2.escalateOverdueCritical(createdAt + 24 * 60 * 60 * 1000).length, 0);
});

test("delivery is never claimed as sent or delivered", () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  // All channels start pending; no channel is live.
  assert.deepEqual(
    alert.delivery.map((d) => d.status),
    ["pending", "pending", "pending"],
  );
  // Even after noting an attempt, the status is only attempted_unverified.
  assert.equal(store.noteDeliveryAttempt(alert.id, "email"), true);
  const after = store.getAlert(alert.id)!;
  assert.equal(after.delivery.find((d) => d.channel === "email")!.status, "attempted_unverified");
  assert.ok(!after.delivery.some((d) => (d.status as string) === "sent" || (d.status as string) === "delivered"));
  assert.equal(store.summarize().allDeliveryUnverified, true);
  assert.equal(store.noteDeliveryAttempt("alert-9999", "email"), false);
});

test("summary counts stay honest on an empty store", () => {
  const store = createAlertStore();
  assert.deepEqual(store.summarize(), {
    total: 0,
    open: 0,
    acknowledged: 0,
    escalated: 0,
    resolved: 0,
    bySeverity: { critical: 0, warning: 0, routine: 0 },
    allDeliveryUnverified: true,
  });
});
