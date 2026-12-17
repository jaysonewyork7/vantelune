// Consequential-action guard — Founder-reserved gate.
//
// Payments, customer broadcasts and deployments are BLOCKED by default in
// code. An action executes only when ALL of these hold:
//   1. a non-empty idempotency key is supplied, and
//   2. that key has never been executed before (duplicate-action
//      protection — the same key twice executes once), and
//   3. an explicit Founder approval record exists for that kind
//      (recorded in data/state.json `approvals`).
//
// No approval record exists in the shipped state, and no HTTP endpoint
// creates one: Founder approval is out-of-band (Jayson approves a
// specific action, and the approval is recorded with its scope before
// the action is attempted). A blocked attempt does NOT consume the
// idempotency key — nothing executed, so a later approved attempt with
// the same key may still run. A duplicate of an already-executed action
// is refused without re-executing, whether or not approval still stands.
//
// Pure: no fs, no fetch, no secrets. The store owns persistence of the
// approvals list and the executed-actions map; this module only decides.

export type ConsequentialKind = "payment" | "customer_broadcast" | "deployment";

export const CONSEQUENTIAL_KINDS: readonly ConsequentialKind[] = [
  "payment",
  "customer_broadcast",
  "deployment",
];

export function isConsequentialKind(value: unknown): value is ConsequentialKind {
  return (
    typeof value === "string" &&
    (CONSEQUENTIAL_KINDS as readonly string[]).includes(value)
  );
}

/** One explicit Founder approval for a consequential kind. */
export interface ApprovalRecord {
  kind: ConsequentialKind;
  approvedBy: string;
  approvedAt: string;
  /** What exactly was approved (action, scope, limits). */
  scope: string;
}

/** One consequential action that actually executed. */
export interface ExecutedAction {
  kind: ConsequentialKind;
  idempotencyKey: string;
  detail: string;
  executedAt: string;
}

export type GuardRefusalReason =
  | "founder_approval_required"
  | "duplicate_idempotency_key"
  | "missing_idempotency_key";

export interface GuardAttempt {
  executed: boolean;
  /** True when the key was already executed and nothing ran again. */
  duplicate: boolean;
  /** True when the action was refused (no approval, or no key). */
  blocked: boolean;
  reason: GuardRefusalReason | null;
  message: string;
}

export interface GuardInput {
  kind: ConsequentialKind;
  idempotencyKey: string;
  detail: string;
  approvals: readonly ApprovalRecord[];
  executedActions: Readonly<Record<string, ExecutedAction>>;
}

export interface GuardOutcome {
  attempt: GuardAttempt;
  /**
   * The executed record to persist when attempt.executed is true;
   * null otherwise (blocked and duplicate attempts persist nothing).
   */
  executedRecord: ExecutedAction | null;
}

/**
 * Decide a consequential action. Never executes anything itself: it
 * returns the decision and, on approval, the record the caller must
 * persist before treating the action as executed.
 */
export function attemptConsequentialAction(
  input: GuardInput,
  now: Date = new Date(),
): GuardOutcome {
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  if (key.length === 0) {
    return {
      attempt: {
        executed: false,
        duplicate: false,
        blocked: true,
        reason: "missing_idempotency_key",
        message:
          "Refused: a consequential action requires a non-empty idempotency key.",
      },
      executedRecord: null,
    };
  }
  const already = input.executedActions[key];
  if (already) {
    return {
      attempt: {
        executed: false,
        duplicate: true,
        blocked: true,
        reason: "duplicate_idempotency_key",
        message: `Refused: idempotency key "${key}" already executed a ${already.kind} action at ${already.executedAt}; it will not run again.`,
      },
      executedRecord: null,
    };
  }
  const approval = input.approvals.find((record) => record.kind === input.kind);
  if (!approval) {
    return {
      attempt: {
        executed: false,
        duplicate: false,
        blocked: true,
        reason: "founder_approval_required",
        message:
          `Refused: ${input.kind} is a Founder-reserved consequential action and no ` +
          `explicit Founder approval record exists for it. No payment was charged, ` +
          `no broadcast was sent, no deployment was made.`,
      },
      executedRecord: null,
    };
  }
  return {
    attempt: {
      executed: true,
      duplicate: false,
      blocked: false,
      reason: null,
      message: `Executed under Founder approval (${approval.approvedBy}, ${approval.approvedAt}, scope: ${approval.scope}).`,
    },
    executedRecord: {
      kind: input.kind,
      idempotencyKey: key,
      detail: input.detail,
      executedAt: now.toISOString(),
    },
  };
}
