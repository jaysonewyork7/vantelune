// Vantelune Core team workspace — hard limits.
//
// Every workspace run is bounded: a fixed maximum number of agents, steps,
// tool calls, wall-clock duration, delegation depth and review passes.
// Admins may *lower* these via environment overrides (WORKSPACE_MAX_AGENTS
// etc.); overrides can never raise a limit above its hard cap, so a
// misconfigured env var cannot turn a bounded run into an unbounded one.

export interface WorkspaceLimits {
  maxAgents: number;
  maxSteps: number;
  maxToolCalls: number;
  maxDurationMs: number;
  maxDelegationDepth: number;
  maxReviewPasses: number;
}

/** Hard caps. These are the safety ceiling and are never exceeded. */
export const WORKSPACE_LIMITS: WorkspaceLimits = {
  maxAgents: 4,
  maxSteps: 12,
  maxToolCalls: 8,
  maxDurationMs: 120000,
  maxDelegationDepth: 1,
  maxReviewPasses: 2,
};

/** Env var name for each limit key. */
const ENV_OVERRIDES: Record<keyof WorkspaceLimits, string> = {
  maxAgents: 'WORKSPACE_MAX_AGENTS',
  maxSteps: 'WORKSPACE_MAX_STEPS',
  maxToolCalls: 'WORKSPACE_MAX_TOOL_CALLS',
  maxDurationMs: 'WORKSPACE_MAX_DURATION_MS',
  maxDelegationDepth: 'WORKSPACE_MAX_DELEGATION_DEPTH',
  maxReviewPasses: 'WORKSPACE_MAX_REVIEW_PASSES',
};

/**
 * Resolve the effective limits for a run. Env overrides are honoured only
 * when they parse to a positive integer, and are clamped to the hard cap in
 * WORKSPACE_LIMITS. Invalid or missing values fall back to the default.
 */
export function resolveLimits(env: Record<string, unknown> = {}): WorkspaceLimits {
  const out = { ...WORKSPACE_LIMITS };
  for (const key of Object.keys(WORKSPACE_LIMITS) as Array<keyof WorkspaceLimits>) {
    const raw = env[ENV_OVERRIDES[key]];
    if (raw === undefined || raw === null || raw === '') continue;
    const parsed = Number.parseInt(String(raw), 10);
    if (!Number.isFinite(parsed) || parsed < 1) continue;
    out[key] = Math.min(parsed, WORKSPACE_LIMITS[key]);
  }
  return out;
}

/** Counters a run accumulates; compared against the resolved limits. */
export interface WorkspaceUsage {
  agents: number;
  steps: number;
  toolCalls: number;
  elapsedMs: number;
  delegationDepth: number;
  reviewPasses: number;
}

export interface LimitCheck {
  ok: boolean;
  /** Human-readable descriptions of every limit that would be exceeded. */
  violations: string[];
}

/**
 * Check current usage against the resolved limits.
 * Returns { ok: true } when the run may continue, otherwise lists every
 * violated limit. Pure function — no side effects, safe to call per step.
 */
export function checkLimits(
  usage: Partial<WorkspaceUsage>,
  env: Record<string, unknown> = {},
): LimitCheck {
  const limits = resolveLimits(env);
  const u: WorkspaceUsage = {
    agents: usage.agents ?? 0,
    steps: usage.steps ?? 0,
    toolCalls: usage.toolCalls ?? 0,
    elapsedMs: usage.elapsedMs ?? 0,
    delegationDepth: usage.delegationDepth ?? 0,
    reviewPasses: usage.reviewPasses ?? 0,
  };
  const violations: string[] = [];
  if (u.agents > limits.maxAgents) {
    violations.push(`agents ${u.agents} exceeds maxAgents ${limits.maxAgents}`);
  }
  if (u.steps > limits.maxSteps) {
    violations.push(`steps ${u.steps} exceeds maxSteps ${limits.maxSteps}`);
  }
  if (u.toolCalls > limits.maxToolCalls) {
    violations.push(`toolCalls ${u.toolCalls} exceeds maxToolCalls ${limits.maxToolCalls}`);
  }
  if (u.elapsedMs > limits.maxDurationMs) {
    violations.push(`elapsedMs ${u.elapsedMs} exceeds maxDurationMs ${limits.maxDurationMs}`);
  }
  if (u.delegationDepth > limits.maxDelegationDepth) {
    violations.push(
      `delegationDepth ${u.delegationDepth} exceeds maxDelegationDepth ${limits.maxDelegationDepth}`,
    );
  }
  if (u.reviewPasses > limits.maxReviewPasses) {
    violations.push(`reviewPasses ${u.reviewPasses} exceeds maxReviewPasses ${limits.maxReviewPasses}`);
  }
  return { ok: violations.length === 0, violations };
}

/** Throwing variant for call sites that want to stop a run immediately. */
export function assertLimits(usage: Partial<WorkspaceUsage>, env: Record<string, unknown> = {}): void {
  const check = checkLimits(usage, env);
  if (!check.ok) {
    throw new Error(`Workspace limit exceeded: ${check.violations.join('; ')}`);
  }
}
