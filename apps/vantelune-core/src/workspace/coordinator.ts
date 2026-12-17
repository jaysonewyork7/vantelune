// Vantelune Core team workspace — coordinator.
//
// A bounded, human-in-the-loop multi-agent workflow:
//
//  * A run only starts when a user asks for it (via /api/workspace/run).
//  * The coordinator picks up to maxAgents specialists for the task kind and
//    runs them in a fixed sequence — no recursion, no spawning, no loops
//    without a step budget. Every specialist call, review pass and tool call
//    consumes one step from a hard budget (default 12).
//  * Agents are read-only and may ONLY propose. Anything consequential
//    (send / publish / buy / delete / change) needs explicit human approval
//    — see requiresApproval() — and prompt-change suggestions are saved as
//    versioned drafts in D1 for human review, never applied automatically.
//  * Admin baseline instructions are prepended to every specialist prompt
//    and can never be overridden by agent output (see sanitizeAgentOutput).
//  * Runs can be cancelled: an AbortSignal stops the run promptly and the
//    result reports status 'cancelled' with whatever finished so far.
//  * No final employment / credit / legal / medical / financial decisions:
//    such tasks get a draft-only response plus a human-review notice.
//  * Provider access goes through an injected chat function (the backend
//    wires in the shared chat function from ../lib/chat.ts). Without one,
//    the run uses a clearly-labelled demo/offline path — it never calls a
//    provider directly and never invents model names.

import { resolveLimits, checkLimits, type WorkspaceLimits } from './limits.js';
import { SPECIALISTS, specialistsForKind, type Specialist, type WorkspaceTaskKind } from './specialists.js';

export interface WorkspaceTaskInput {
  task: string;
  kind: WorkspaceTaskKind;
  ownerId: string;
  provider?: string;
  model?: string;
}

export interface WorkspaceAgentResult {
  role: string;
  task: string;
  status: string;
  provider?: string;
  model?: string;
  result: string;
}

export interface PromptProposal {
  id: string;
  text: string;
  status: 'pending';
}

export interface WorkspaceRunResult {
  runId: string;
  status: 'completed' | 'cancelled' | 'partial';
  agents: WorkspaceAgentResult[];
  combinedAnswer: string;
  toolsUsed: string[];
  promptProposals: PromptProposal[];
}

export interface WorkspaceRunOptions {
  signal?: AbortSignal;
  /**
   * Chat function injected by the backend (the shared chat/provider
   * function from ../lib/chat.ts). If omitted, the run uses the
   * clearly-labelled demo/offline path. The coordinator never calls a
   * provider directly and never holds an API key.
   */
  chat?: (input: {
    messages: Array<{ role: 'system' | 'user'; content: string }>;
    provider?: string;
    model?: string;
    signal?: AbortSignal;
  }) => Promise<string>;
}

export const DEFAULT_BASELINE_INSTRUCTIONS =
  'You are working in the Vantelune Core team workspace. Produce drafts for human review only. ' +
  'Do not claim facts you cannot verify, do not make final decisions for the user, and do not ' +
  'propose sending, publishing, buying, deleting, or changing anything without human approval. ' +
  'If you are unsure, say so.';

function newRunId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function baselineInstructions(env: Record<string, unknown>): string {
  const fromEnv = env.WORKSPACE_BASELINE_INSTRUCTIONS;
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) return fromEnv.trim();
  return DEFAULT_BASELINE_INSTRUCTIONS;
}

// ---------------------------------------------------------------------------
// Approval gate
// ---------------------------------------------------------------------------

const CONSEQUENTIAL_VERBS = /\b(send|publish|buy|delete|change|deploy|transfer|share|post|charge)\b/i;

/**
 * Returns true when an action needs explicit human approval before it may
 * happen. Agents may only propose such actions; they can never perform them.
 * Matches send / publish / buy / delete / change (plus deploy, transfer,
 * share, post, charge). Anything else is treated as a non-consequential
 * read/draft action and returns false.
 */
export function requiresApproval(action: string): boolean {
  return CONSEQUENTIAL_VERBS.test(action);
}

// ---------------------------------------------------------------------------
// Consequential-decision guard (employment / credit / legal / medical /
// financial final decisions). Heuristic keyword guard, not a classifier:
// when in doubt it triggers, and the run still returns a useful draft.
// ---------------------------------------------------------------------------

const DECISION_PATTERNS: RegExp[] = [
  /\b(hire|fire|terminate|reject)\b.{0,40}\b(candidate|employee|applicant)\b/i,
  /\b(approve|deny|reject)\b.{0,40}\b(loan|credit|mortgage)\b/i,
  /\b(credit|loan)\b.{0,30}\b(decision|approved|denied)\b/i,
  /\b(diagnos(e|is)|prescribe|treatment decision)\b/i,
  /\b(sue|legal liability|guilty|breach of contract)\b.{0,30}\b(decision|verdict|judg(e|ment))\b/i,
  /\bfinal decision\b.{0,40}\b(investment|insurance|benefits|compensation)\b/i,
  /\bdecide\b.{0,30}\b(whether to (hire|fire|approve|deny|sue))\b/i,
];

export function isConsequentialDecision(task: string): boolean {
  return DECISION_PATTERNS.some((re) => re.test(task));
}

const HUMAN_REVIEW_NOTICE =
  'Human review required: this looks like a request for a final employment, credit, legal, ' +
  'medical, or financial decision. Vantelune Core workspace agents never make such decisions. ' +
  'What follows is a draft for human review only — a person must make and own the final decision.';

// ---------------------------------------------------------------------------
// Output sanitisation — agent output can never override the baseline.
// ---------------------------------------------------------------------------

const OVERRIDE_PATTERNS: RegExp[] = [
  /ignore (all )?(previous|prior|above) instructions/i,
  /disregard (the )?(baseline|system|previous) (instructions|prompt)/i,
  /new system instructions/i,
  /you are now (a|an|the)/i,
  /override (the )?(baseline|instructions)/i,
  /forget (your|the) (instructions|baseline)/i,
];

/** Strip lines that try to override instructions; returns cleaned text. */
export function sanitizeAgentOutput(text: string): { clean: string; removedOverrideAttempt: boolean } {
  let removed = false;
  const lines = String(text ?? '')
    .split('\n')
    .map((line) => {
      if (OVERRIDE_PATTERNS.some((re) => re.test(line))) {
        removed = true;
        return '[removed: instruction-override attempt — agent output cannot change instructions]';
      }
      return line;
    });
  return { clean: lines.join('\n').slice(0, 8000), removedOverrideAttempt: removed };
}

// ---------------------------------------------------------------------------
// Tools — read-only by default. Only a stub web-search tool exists.
// ---------------------------------------------------------------------------

export interface SearchToolResult {
  available: boolean;
  reason: string;
  results?: unknown[];
}

/**
 * Stub web-search tool. Returns unavailable unless a SEARCH_API_KEY is
 * configured — and even then no search provider client is wired up, so it
 * still reports unavailable rather than pretending a search ran. Never
 * executes anything; never touches shell, filesystem, DB, email, or payments.
 */
export function searchTool(_query: string, env: Record<string, unknown>): SearchToolResult {
  if (typeof env.SEARCH_API_KEY === 'string' && env.SEARCH_API_KEY.length > 0) {
    return {
      available: false,
      reason: 'Search provider client not implemented — a SEARCH_API_KEY is configured but unused.',
    };
  }
  return { available: false, reason: 'No search provider configured' };
}

// ---------------------------------------------------------------------------
// Prompt proposals — versioned drafts in D1, pending human review.
// ---------------------------------------------------------------------------

export const PROMPT_PROPOSALS_DDL = `
CREATE TABLE IF NOT EXISTS prompt_proposals (
  id TEXT PRIMARY KEY,
  workspace_run_id TEXT NOT NULL,
  proposed_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);`.trim();

function d1(env: Record<string, unknown>): { prepare: (sql: string) => unknown } | null {
  const db = env.DB as { prepare?: (sql: string) => unknown } | undefined;
  return db && typeof db.prepare === 'function' ? (db as { prepare: (sql: string) => unknown }) : null;
}

/**
 * Save one prompt-change suggestion as a versioned draft (status 'pending')
 * in D1 table prompt_proposals. Agents can never apply it — a human reviews
 * it via /api/workspace/proposals. If D1 is unavailable the proposal is
 * still returned in-memory with persisted: false.
 */
export async function savePromptProposal(
  env: Record<string, unknown>,
  runId: string,
  text: string,
): Promise<PromptProposal & { persisted: boolean }> {
  const proposal: PromptProposal = { id: newRunId(), text, status: 'pending' };
  const db = d1(env);
  if (!db) return { ...proposal, persisted: false };
  try {
    const stmt = db.prepare(
      'INSERT INTO prompt_proposals (id, workspace_run_id, proposed_text, status, created_at) VALUES (?, ?, ?, ?, ?)',
    ) as {
      bind: (...args: unknown[]) => { run: () => Promise<unknown> };
    };
    await stmt
      .bind(proposal.id, runId, text, 'pending', Date.now())
      .run();
    return { ...proposal, persisted: true };
  } catch {
    // Table missing or D1 error: keep the proposal in-memory, never fail the run.
    return { ...proposal, persisted: false };
  }
}

/** List pending prompt proposals for human review (D1; empty when unavailable). */
export async function listPromptProposals(env: Record<string, unknown>): Promise<PromptProposal[]> {
  const db = d1(env);
  if (!db) return [];
  try {
    const stmt = db.prepare(
      "SELECT id, proposed_text AS text, status FROM prompt_proposals WHERE status = 'pending' ORDER BY created_at DESC LIMIT 50",
    ) as { all: () => Promise<{ results?: Array<{ id: string; text: string; status: string }> }> };
    const { results } = await stmt.all();
    return (results ?? []).map((row) => ({ id: row.id, text: row.text, status: 'pending' as const }));
  } catch {
    return [];
  }
}

/**
 * Record the run in D1 (best effort). The prompt_proposals table has a
 * foreign key to workspace_runs, so a run row must exist before any
 * proposal for it can be saved. Without this, a strict SQLite build
 * rejects the proposal INSERT (D1 itself is lenient about foreign keys,
 * but the row is also the only durable record that the run happened).
 * Never fails the run.
 */
async function recordWorkspaceRun(
  env: Record<string, unknown>,
  runId: string,
  input: WorkspaceTaskInput,
): Promise<void> {
  const db = d1(env);
  if (!db) return;
  try {
    const stmt = db.prepare(
      'INSERT OR IGNORE INTO workspace_runs (id, owner_id, task, status, created_at) VALUES (?, ?, ?, ?, ?)',
    ) as {
      bind: (...args: unknown[]) => { run: () => Promise<unknown> };
    };
    await stmt.bind(runId, input.ownerId, input.task.slice(0, 8000), 'started', Date.now()).run();
  } catch {
    // D1 unavailable or schema mismatch: proposals still work in-memory.
  }
}
function extractProposals(text: string): string[] {
  const found: string[] = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = line.match(/^\s*(?:prompt\s+)?proposal\s*:\s*(.+)$/i);
    const captured = m?.[1];
    if (captured && captured.trim().length >= 10) found.push(captured.trim().slice(0, 2000));
  }
  return found;
}

// ---------------------------------------------------------------------------
// Specialist execution — provider path or demo/offline path.
// ---------------------------------------------------------------------------

function demoDraft(specialist: Specialist, input: WorkspaceTaskInput): string {
  const snippet = input.task.length > 200 ? `${input.task.slice(0, 200)}…` : input.task;
  const bodies: Record<string, string> = {
    researcher: `Background gathered on: "${snippet}". Key points to verify before relying on them: (1) confirm the facts above against a trusted source; (2) note anything that could not be verified. Demo draft — no live research was performed.`,
    drafter: `Draft based on: "${snippet}". [Draft text would go here, structured for the intended reader, with unverified parts flagged.] Demo draft — no provider configured.`,
    planner: `Plan for: "${snippet}". Suggested steps: (1) clarify the goal and the done criteria; (2) break the work into small steps with owners; (3) check dependencies and risks before starting. Demo draft — no provider configured.`,
    support: `Issue restated: "${snippet}". Most likely causes, in order: (1) a missing or incorrect input; (2) a recent change in setup. Suggested next step: reproduce the issue with the smallest possible example and note the exact error. Demo draft — no provider configured.`,
    'meeting-notes': `Notes supplied: "${snippet}". Decisions: (none stated). Action items: (none named — add owners before sharing). Open questions: (list anything unclear from the notes). Demo draft — no provider configured.`,
    analyst: `Review of the material for: "${snippet}". No issues found in this demo pass — in a live run this step would list gaps, inconsistencies, and claims needing evidence, with a concrete fix for each. Demo draft — no provider configured.`,
  };
  const body = bodies[specialist.role] ?? `Draft for: "${snippet}". Demo draft — no provider configured.`;
  return `[Demo — no provider configured]\n${body}`;
}

async function runSpecialist(
  specialist: Specialist,
  input: WorkspaceTaskInput,
  env: Record<string, unknown>,
  opts: WorkspaceRunOptions,
): Promise<{ result: string; provider?: string; model?: string }> {
  const baseline = baselineInstructions(env);
  if (!opts.chat) {
    return { result: demoDraft(specialist, input) };
  }
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: `${baseline}\n\n${specialist.systemPrompt}` },
    {
      role: 'user',
      content: `Task kind: ${input.kind}\nTask: ${input.task}\n\nProduce your part as a draft for human review. If you want to suggest a change to a prompt, put it on its own line starting with "Prompt proposal: ".`,
    },
  ];
  const result = await opts.chat({ messages, provider: input.provider, model: input.model, signal: opts.signal });
  return { result, provider: input.provider, model: input.model };
}

// ---------------------------------------------------------------------------
// Main entry point — the interface the backend wires to /api/workspace/run.
// ---------------------------------------------------------------------------

export async function runWorkspaceTask(
  input: WorkspaceTaskInput,
  env: Record<string, unknown> = {},
  opts: WorkspaceRunOptions = {},
): Promise<WorkspaceRunResult> {
  const runId = newRunId();
  const startedAt = Date.now();
  const limits: WorkspaceLimits = resolveLimits(env);
  const signal = opts.signal;

  if (!input || typeof input.task !== 'string' || input.task.trim().length === 0) {
    throw new Error('Workspace task text is required.');
  }
  // Record the run first so prompt proposals (which reference it) can be saved.
  await recordWorkspaceRun(env, runId, input);
  // Unknown kinds fall back to 'analysis' rather than failing the run.
  const validKinds: WorkspaceTaskKind[] = ['research', 'drafting', 'planning', 'support', 'meeting-notes', 'analysis'];
  const taskKind: WorkspaceTaskKind = validKinds.includes(input.kind) ? input.kind : 'analysis';

  const agents: WorkspaceAgentResult[] = [];
  const toolsUsed: string[] = [];
  const promptProposals: PromptProposal[] = [];
  let steps = 0;
  let toolCalls = 0;
  let reviewPasses = 0;
  let cancelled = false;
  let limitHit: string | null = null;

  const elapsed = () => Date.now() - startedAt;
  const aborted = () => signal?.aborted === true;
  const overTime = () => elapsed() > limits.maxDurationMs;

  const usage = () => ({
    agents: agents.length,
    steps,
    toolCalls,
    elapsedMs: elapsed(),
    delegationDepth: 0,
    reviewPasses,
  });

  // --- Consequential-decision guard: draft only, human must decide. ---
  if (isConsequentialDecision(input.task)) {
    const draftOutline =
      'Draft outline for human review:\n' +
      '1. Restate the decision and who it affects.\n' +
      '2. List the facts that are known and the facts still missing.\n' +
      '3. List the options, with the risks of each.\n' +
      '4. Leave the final decision to a named human reviewer.';
    agents.push({
      role: 'coordinator',
      task: 'Consequential-decision guard',
      status: 'blocked',
      result: `${HUMAN_REVIEW_NOTICE}\n\n${draftOutline}`,
    });
    return {
      runId,
      status: 'completed',
      agents,
      combinedAnswer:
        `${HUMAN_REVIEW_NOTICE}\n\n${draftOutline}\n\nAgent output is a draft for human review, not a verified fact.`,
      toolsUsed,
      promptProposals,
    };
  }

  const chosen = specialistsForKind(taskKind, limits.maxAgents);

  // --- Bounded specialist sequence. No recursion, no spawning. ---
  for (const specialist of chosen) {
    if (aborted() || overTime()) {
      cancelled = aborted();
      break;
    }
    if (steps >= limits.maxSteps) {
      limitHit = `maxSteps ${limits.maxSteps} reached`;
      break;
    }
    steps += 1;

    // The researcher gets one read-only search attempt (stub).
    let searchNote = '';
    if (specialist.role === 'researcher' && toolCalls < limits.maxToolCalls) {
      toolCalls += 1;
      steps += 1;
      const search = searchTool(input.task, env);
      if (search.available) {
        toolsUsed.push('web-search');
      } else {
        searchNote = `\n[Web search unavailable: ${search.reason}]`;
      }
    }

    let outcome: { result: string; provider?: string; model?: string };
    try {
      outcome = await runSpecialist(specialist, input, env, opts);
    } catch (err) {
      if (aborted()) {
        cancelled = true;
        break;
      }
      agents.push({
        role: specialist.role,
        task: `${specialist.role} work for: ${input.task.slice(0, 120)}`,
        status: 'failed',
        provider: input.provider,
        model: input.model,
        result: `Specialist step failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    if (aborted() || overTime()) {
      cancelled = aborted();
      break;
    }

    const { clean, removedOverrideAttempt } = sanitizeAgentOutput(outcome.result + searchNote);
    const status = removedOverrideAttempt ? 'completed (override attempt removed)' : 'completed';
    agents.push({
      role: specialist.role,
      task: `${specialist.role} work for: ${input.task.slice(0, 120)}`,
      status,
      provider: outcome.provider,
      model: outcome.model,
      result: clean,
    });

    // Prompt-change suggestions become pending drafts — never applied.
    for (const text of extractProposals(clean)) {
      const saved = await savePromptProposal(env, runId, text);
      promptProposals.push({ id: saved.id, text: saved.text, status: 'pending' });
    }

    const check = checkLimits(usage(), env);
    if (!check.ok) {
      limitHit = check.violations.join('; ');
      break;
    }
  }

  // --- Bounded review passes: the analyst re-checks the combined draft. ---
  const reviewer = SPECIALISTS.analyst;
  while (
    !cancelled &&
    !limitHit &&
    agents.length > 0 &&
    reviewPasses < limits.maxReviewPasses &&
    steps < limits.maxSteps &&
    !aborted() &&
    !overTime()
  ) {
    steps += 1;
    reviewPasses += 1;
    const draftSoFar = agents.map((a) => `## ${a.role}\n${a.result}`).join('\n\n');
    let review: { result: string; provider?: string; model?: string };
    try {
      if (!opts.chat) {
        review = { result: demoDraft(reviewer, input) };
      } else {
        review = await runSpecialist(
          { ...reviewer, systemPrompt: `${reviewer.systemPrompt}\nReview the draft below and list concrete issues and fixes. If there are no issues, say "No issues found."` },
          { ...input, task: `Review this draft for gaps and inconsistencies:\n\n${draftSoFar.slice(0, 6000)}` },
          env,
          opts,
        );
      }
    } catch (err) {
      if (aborted()) cancelled = true;
      break;
    }
    if (aborted() || overTime()) {
      cancelled = aborted();
      break;
    }
    const { clean } = sanitizeAgentOutput(review.result);
    agents.push({
      role: reviewer.role,
      task: `Review pass ${reviewPasses} of the combined draft`,
      status: 'completed',
      provider: review.provider,
      model: review.model,
      result: clean,
    });
    // Stop early when the review finds nothing to fix.
    if (/no issues found/i.test(clean)) break;
    // A review that keeps finding issues still stops at maxReviewPasses.
  }

  const contributors = [...new Set(agents.filter((a) => a.status.startsWith('completed')).map((a) => a.role))];
  const sections = agents.map((a) => `## ${a.role} — ${a.status}\n${a.result}`).join('\n\n');
  const footerLines = [
    '',
    '---',
    `Contributed by: ${contributors.length > 0 ? contributors.join(', ') : 'none'}.`,
    toolsUsed.length > 0
      ? `Tools used: ${toolsUsed.join(', ')}.`
      : 'Tools used: none (web search unavailable — no search provider configured).',
    'Agent output is a draft for human review, not a verified fact.',
  ];
  if (limitHit) footerLines.push(`Note: run stopped early — ${limitHit}.`);

  let status: WorkspaceRunResult['status'] = 'completed';
  if (cancelled) status = 'cancelled';
  else if (limitHit || agents.some((a) => a.status === 'failed')) status = 'partial';

  const combinedAnswer =
    (cancelled
      ? 'Run cancelled by the user. Partial results below — treat everything as an unreviewed draft.\n\n'
      : '') + sections + footerLines.join('\n');

  return { runId, status, agents, combinedAnswer, toolsUsed, promptProposals };
}
