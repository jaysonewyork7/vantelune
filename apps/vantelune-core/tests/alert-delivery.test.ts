// Alert delivery tests — delivery is claimed ONLY on a transport receipt.
//
// Stub transports stand in for the real email/dashboard transports (the
// coordinator supplies the real dashboard receipt from the live dashboard
// and the real email receipt from the mail send). Nothing here claims a
// live channel: these tests prove the receipt-gated, idempotent behaviour
// of deliverAlert / deliverCriticalAlert against stub transports.

import test from "node:test";
import assert from "node:assert/strict";
import { createAlertStore, type Alert, type AlertChannel, type AlertSourceEvent } from "../src/lib/alerts.ts";
import {
  deliverAlert,
  deliverCriticalAlert,
  type DeliveryTransport,
} from "../src/lib/alert-delivery.ts";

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

function criticalAlert(): Alert {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  return alert;
}

interface Stub {
  calls: () => number;
  sent: Array<{ alert: Alert; channel: AlertChannel }>;
  transport: DeliveryTransport;
}

function stubTransport(opts: { receiptId?: string; fail?: string } = {}): Stub {
  let calls = 0;
  const sent: Array<{ alert: Alert; channel: AlertChannel }> = [];
  return {
    calls: () => calls,
    sent,
    transport: {
      async send(alert: Alert, channel: AlertChannel) {
        calls += 1;
        sent.push({ alert, channel });
        if (opts.fail) throw new Error(opts.fail);
        return {
          receiptId: opts.receiptId ?? `rcpt-${channel}-1`,
          deliveredAt: new Date().toISOString(),
        };
      },
    },
  };
}

test("stub transport success → delivered + receiptId recorded + attemptedAt set", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const stub = stubTransport({ receiptId: "rcpt-email-123" });

  const result = await deliverAlert(store, alert.id, "email", stub.transport);
  assert.deepEqual(result, {
    ok: true,
    channel: "email",
    receiptId: "rcpt-email-123",
    error: null,
    duplicate: false,
  });
  assert.equal(stub.calls(), 1);

  const after = store.getAlert(alert.id)!;
  const attempt = after.delivery.find((d) => d.channel === "email")!;
  assert.equal(attempt.status, "delivered");
  assert.equal(attempt.receiptId, "rcpt-email-123");
  assert.ok(attempt.attemptedAt !== null);
  // Other channels untouched.
  assert.equal(after.delivery.find((d) => d.channel === "dashboard")!.status, "pending");
  assert.equal(after.delivery.find((d) => d.channel === "dashboard")!.receiptId, null);
});

test("transport throws → ok:false, delivery stays attempted_unverified, no delivered claim", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const stub = stubTransport({ fail: "mail server down" });

  const result = await deliverAlert(store, alert.id, "email", stub.transport);
  assert.equal(result.ok, false);
  assert.equal(result.receiptId, null);
  assert.equal(result.error, "mail server down");
  assert.equal(result.duplicate, false);
  assert.equal(stub.calls(), 1);

  const after = store.getAlert(alert.id)!;
  const attempt = after.delivery.find((d) => d.channel === "email")!;
  assert.equal(attempt.status, "attempted_unverified");
  assert.equal(attempt.receiptId, null);
  assert.ok(attempt.attemptedAt !== null);
  assert.ok(!after.delivery.some((d) => d.status === "delivered"));
  // Nothing verified delivered, so the summary still reports all unverified.
  assert.equal(store.summarize().allDeliveryUnverified, true);
});

test("second deliver of the same alert+channel does NOT call the transport again", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const stub = stubTransport({ receiptId: "rcpt-email-1" });

  const first = await deliverAlert(store, alert.id, "email", stub.transport);
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(stub.calls(), 1);

  const second = await deliverAlert(store, alert.id, "email", stub.transport);
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.receiptId, "rcpt-email-1");
  assert.equal(stub.calls(), 1); // transport not called again

  // A different channel on the same alert is a fresh delivery, not a duplicate.
  const dashboard = await deliverAlert(store, alert.id, "dashboard", stub.transport);
  assert.equal(dashboard.ok, true);
  assert.equal(dashboard.duplicate, false);
  assert.equal(stub.calls(), 2);
});

test("unknown alert id → ok:false and the transport is not called", async () => {
  const store = createAlertStore();
  const stub = stubTransport();
  const result = await deliverAlert(store, "alert-9999", "email", stub.transport);
  assert.equal(result.ok, false);
  assert.equal(result.receiptId, null);
  assert.ok(result.error !== null);
  assert.equal(stub.calls(), 0);
});

test("deliverCriticalAlert delivers email+dashboard and reports per-channel results", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const email = stubTransport({ receiptId: "rcpt-email-1" });
  const dashboard = stubTransport({ fail: "dashboard unavailable" });

  const result = await deliverCriticalAlert(store, alert.id, {
    email: email.transport,
    dashboard: dashboard.transport,
  });
  assert.equal(result.email.ok, true);
  assert.equal(result.email.receiptId, "rcpt-email-1");
  assert.equal(result.dashboard.ok, false);
  assert.equal(result.dashboard.error, "dashboard unavailable");
  assert.equal(result.dashboard.receiptId, null);
  // Only the channel with a receipt counts as delivered.
  assert.equal(result.delivered, false);

  const after = store.getAlert(alert.id)!;
  assert.equal(after.delivery.find((d) => d.channel === "email")!.status, "delivered");
  assert.equal(after.delivery.find((d) => d.channel === "dashboard")!.status, "attempted_unverified");

  // Retry the failed channel only: it now succeeds, and the email channel
  // is a duplicate (not re-sent).
  const retry = await deliverCriticalAlert(store, alert.id, {
    email: email.transport,
    dashboard: stubTransport({ receiptId: "rcpt-dashboard-1" }).transport,
  });
  assert.equal(retry.email.duplicate, true);
  assert.equal(retry.dashboard.ok, true);
  assert.equal(retry.dashboard.receiptId, "rcpt-dashboard-1");
  assert.equal(retry.delivered, true);
  assert.equal(email.calls(), 1); // email transport still called only once
});

test("deliverCriticalAlert with both channels succeeding counts as delivered", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const result = await deliverCriticalAlert(store, alert.id, {
    email: stubTransport({ receiptId: "rcpt-email-1" }).transport,
    dashboard: stubTransport({ receiptId: "rcpt-dashboard-1" }).transport,
  });
  assert.equal(result.delivered, true);
  assert.equal(result.email.ok, true);
  assert.equal(result.dashboard.ok, true);
  const after = store.getAlert(alert.id)!;
  assert.equal(after.delivery.find((d) => d.channel === "email")!.status, "delivered");
  assert.equal(after.delivery.find((d) => d.channel === "dashboard")!.status, "delivered");
});

test("summarize().allDeliveryUnverified becomes false when ANY attempt is delivered", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  assert.equal(store.summarize().allDeliveryUnverified, true);
  await deliverAlert(store, alert.id, "email", stubTransport().transport);
  assert.equal(store.summarize().allDeliveryUnverified, false);
});

test("markDelivered returns false for unknown alert or unknown channel", () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  assert.equal(store.markDelivered("alert-9999", "email", "rcpt-1"), false);
  assert.equal(
    store.markDelivered(alert.id, "carrier-pigeon" as AlertChannel, "rcpt-1"),
    false,
  );
  assert.equal(store.markDelivered(alert.id, "email", "rcpt-1"), true);
  assert.equal(store.getAlert(alert.id)!.delivery.find((d) => d.channel === "email")!.status, "delivered");
});

test("transport returning no receiptId does not claim delivery", async () => {
  const store = createAlertStore();
  const [alert] = store.deriveFromEvents([event()]);
  const noReceipt: DeliveryTransport = {
    async send() {
      return { receiptId: "", deliveredAt: new Date().toISOString() };
    },
  };
  const result = await deliverAlert(store, alert.id, "email", noReceipt);
  assert.equal(result.ok, false);
  assert.equal(result.error, "transport returned no receiptId");
  const after = store.getAlert(alert.id)!;
  assert.equal(after.delivery.find((d) => d.channel === "email")!.status, "attempted_unverified");
  assert.ok(!after.delivery.some((d) => d.status === "delivered"));
});

test("criticalAlert helper: alert under test is critical", () => {
  assert.equal(criticalAlert().severity, "critical");
});
