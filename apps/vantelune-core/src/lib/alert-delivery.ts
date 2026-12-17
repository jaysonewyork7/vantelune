// Alert delivery — actual delivery functions over an injected transport.
//
// This module delivers alerts on a channel ONLY when the injected
// transport returns a receipt. Delivery is never claimed on attempt alone:
// a transport failure leaves the attempt as attempted_unverified, and a
// successful send is recorded as "delivered" only through the alert
// store's markDelivered(), with the transport's receipt id.
//
// Idempotency: delivering the same alert on the same channel a second
// time does NOT call the transport again — the recorded receipt is
// returned with duplicate: true. The same alert is never sent twice on
// the same channel.
//
// Pure except for the injected transport: no fetch, no secrets, no
// filesystem, no D1, no timers. This module has no built-in transport and
// no channel is live by itself — the caller supplies the real transport
// (e.g. the coordinator supplies the real dashboard receipt from the live
// dashboard and the real email receipt from the mail send). Do NOT claim
// email or dashboard delivery is live from this module alone; a delivery
// counts only where a transport returned a receipt.
//
// Critical alerts go on email AND dashboard (deliverCriticalAlert); the
// alert counts as delivered only for the channels that returned receipts.

import type { Alert, AlertChannel, AlertStore } from "./alerts.js";

/** What a transport must return to prove a delivery happened. */
export interface DeliveryReceipt {
  receiptId: string;
  deliveredAt: string;
}

/**
 * A delivery transport for one channel. Implementations send the alert
 * and return a receipt, or throw/reject with an Error on failure. The
 * transport owns the real send (mail, dashboard, …); this module only
 * records the outcome.
 */
export interface DeliveryTransport {
  send(alert: Alert, channel: AlertChannel): DeliveryReceipt | Promise<DeliveryReceipt>;
}

export interface DeliveryResult {
  ok: boolean;
  channel: AlertChannel;
  /** Transport receipt id when delivered; null otherwise. */
  receiptId: string | null;
  /** Error message when the transport failed; null otherwise. */
  error: string | null;
  /** True when this channel was already delivered and the transport was not called again. */
  duplicate: boolean;
}

export interface CriticalDeliveryResult {
  email: DeliveryResult;
  dashboard: DeliveryResult;
  /** True only when BOTH channels returned receipts. */
  delivered: boolean;
}

function failure(channel: AlertChannel, error: string): DeliveryResult {
  return { ok: false, channel, receiptId: null, error, duplicate: false };
}

/**
 * Deliver one alert on one channel.
 *
 * - Unknown alert id: { ok: false } — the transport is not called.
 * - Channel already delivered with a receipt: { ok: true, duplicate: true }
 *   with the recorded receipt — the transport is NOT called again.
 * - Transport success: markDelivered() records the receipt, { ok: true }.
 * - Transport failure: noteDeliveryAttempt() records the attempt as
 *   attempted_unverified, { ok: false } with the error — never delivered.
 * - Transport success without a receipt id: treated as a failure; the
 *   delivery is not claimed.
 */
export async function deliverAlert(
  store: AlertStore,
  alertId: string,
  channel: AlertChannel,
  transport: DeliveryTransport,
): Promise<DeliveryResult> {
  const alert = store.getAlert(alertId);
  if (!alert) return failure(channel, `unknown alert: ${alertId}`);
  const attempt = alert.delivery.find((d) => d.channel === channel);
  if (!attempt) return failure(channel, `unknown channel: ${channel}`);
  if (attempt.status === "delivered") {
    return {
      ok: true,
      channel,
      receiptId: attempt.receiptId,
      error: null,
      duplicate: true,
    };
  }

  let receipt: DeliveryReceipt;
  try {
    receipt = await transport.send(alert, channel);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.noteDeliveryAttempt(alertId, channel);
    return failure(channel, message);
  }
  if (!receipt || typeof receipt.receiptId !== "string" || receipt.receiptId === "") {
    store.noteDeliveryAttempt(alertId, channel);
    return failure(channel, "transport returned no receiptId");
  }
  const recorded = store.markDelivered(alertId, channel, receipt.receiptId);
  if (!recorded) {
    return failure(channel, "could not record delivery");
  }
  return { ok: true, channel, receiptId: receipt.receiptId, error: null, duplicate: false };
}

/**
 * Deliver a critical alert on email AND dashboard (both channels, per the
 * approved alert policy: critical = immediate on email + live dashboard).
 * Returns per-channel results; the alert counts as delivered only for
 * channels with receipts (delivered is true only when both succeeded).
 * A failure on one channel does not block the other.
 */
export async function deliverCriticalAlert(
  store: AlertStore,
  alertId: string,
  transports: { email: DeliveryTransport; dashboard: DeliveryTransport },
): Promise<CriticalDeliveryResult> {
  const email = await deliverAlert(store, alertId, "email", transports.email);
  const dashboard = await deliverAlert(store, alertId, "dashboard", transports.dashboard);
  return { email, dashboard, delivered: email.ok && dashboard.ok };
}
