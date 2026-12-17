# Vantelune Core Workspace (optional team-workspace module)

Bounded, human-in-the-loop specialist agents. A user starts a task; up to 4
specialists draft in a fixed sequence; a human reviews everything. Agents
never decide, never act, and never change instructions, code, permissions,
tools, or deployment.

## Files

| File | Purpose |
| --- | --- |
| `src/workspace/coordinator.ts` | Run orchestration, approval gate, guards, proposals, search stub |
| `src/workspace/specialists.ts` | The 6 specialist roles + task-kind mapping |
| `src/workspace/limits.ts` | Hard limits + env overrides + `checkLimits()` |
| `public/workspace.html` | Standalone workspace page (vanilla, accessible) |
| `public/workspace.js` | Calls `/api/workspace/run` and `/api/workspace/proposals`; AbortController stop |

## Interface (what the backend wires up)

```ts
import { runWorkspaceTask, requiresApproval, listPromptProposals } from './workspace/coordinator';

// POST /api/workspace/run
const result = await runWorkspaceTask(
  { task, kind, ownerId, provider?, model? },
  env,
  { signal, chat }, // `chat` = shared chat function from ../lib/chat.ts (optional)
);

// GET /api/workspace/proposals
const pending = await listPromptProposals(env);
```

`runWorkspaceTask` returns:

```ts
{
  runId: string,
  status: 'completed' | 'cancelled' | 'partial',
  agents: Array<{ role, task, status, provider?, model?, result }>,
  combinedAnswer: string,   // attributed, with tools note + draft disclaimer
  toolsUsed: string[],       // only tools that actually ran
  promptProposals: Array<{ id, text, status: 'pending' }>
}
```

### Provider wiring (pending on the backend agent)

`src/lib/chat.ts` does **not exist yet** in this repo, so the coordinator
currently runs its clearly-labelled **demo/offline path**: every specialist
result is prefixed `[Demo — no provider configured]`. No provider is ever
called directly and no model names are invented.

To go live, the backend agent passes the shared chat function in as
`opts.chat` when calling `runWorkspaceTask`:

```ts
import { chat } from '../lib/chat'; // whatever its real export is
await runWorkspaceTask(input, env, {
  signal,
  chat: ({ messages, provider, model, signal }) => chat({ messages, provider, model, signal }),
});
```

The injected function receives `{ messages: [{ role: 'system' | 'user', content }] }`
(the system message is baseline instructions + the specialist's prompt
fragment) and must return the model's text. The coordinator deliberately
does **not** `import '../lib/chat.ts'` itself: a static import of a file that
does not exist yet would break the build, and the coordinator must never
hold provider credentials.

### Endpoints the backend must add (in `src/index.ts`, not owned here)

- `POST /api/workspace/run` — parse `{ task, kind, ownerId, provider?, model? }`,
  call `runWorkspaceTask(input, env, { signal: request.signal, chat })`, return JSON.
  Must forward the request's abort signal so a client-side Stop cancels server-side.
- `GET /api/workspace/proposals` — return `{ proposals: await listPromptProposals(env) }`.
- Serve `public/workspace.html` at `/workspace` (and `workspace.js` as a static asset).

### D1 table the backend must create (migration, not owned here)

```sql
CREATE TABLE IF NOT EXISTS prompt_proposals (
  id TEXT PRIMARY KEY,
  workspace_run_id TEXT NOT NULL,
  proposed_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
```

D1 binding: the coordinator reads `env.DB` (a D1 database with a `.prepare()`).
If the table/binding is missing, proposals are still returned in-memory with
`persisted: false` and the run is not failed. A human review/approve flow for
proposals is a backend/UI concern — agents never apply proposals themselves.

## Limits enforced (`limits.ts`)

Defaults (`WORKSPACE_LIMITS`): `maxAgents 4, maxSteps 12, maxToolCalls 8,
maxDurationMs 120000, maxDelegationDepth 1, maxReviewPasses 2`.

- Admin env overrides (`WORKSPACE_MAX_AGENTS`, `WORKSPACE_MAX_STEPS`,
  `WORKSPACE_MAX_TOOL_CALLS`, `WORKSPACE_MAX_DURATION_MS`,
  `WORKSPACE_MAX_DELEGATION_DEPTH`, `WORKSPACE_MAX_REVIEW_PASSES`) may only
  **lower** a limit — values are clamped to the hard cap.
- `checkLimits(usage, env)` returns `{ ok, violations[] }`; the coordinator
  checks it after every step and stops the run early (`status: 'partial'`)
  when a limit is hit.
- No unbounded loops, no recursive spawning, no self-cloning,
  no self-modification, no autonomous deployment, no account creation,
  no permission changes, no tool expansion. Delegation depth is 1: the
  coordinator calls specialists; specialists call nothing.

## Specialists (`specialists.ts`)

| Role | Used for |
| --- | --- |
| `researcher` | research, analysis — gathers background, marks unverified claims |
| `drafter` | drafting, support, meeting-notes — turns material into a clear draft |
| `planner` | planning — ordered steps, owners, dependencies, risks |
| `support` | support — restates the issue, likely causes, next troubleshooting step |
| `meeting-notes` | meeting-notes — decisions, action items, open questions only |
| `analyst` | analysis, research, planning — review pass: gaps, inconsistencies, fixes |

Each role has an original system-prompt fragment. The analyst also performs
the bounded review passes (max 2) over the combined draft; a review pass
that finds no issues ends the review early.

## Safety rules implemented

- **Human starts, human stops.** Runs start only from a user request.
  `workspace.js` has a visible Stop button (AbortController); the
  coordinator checks the `AbortSignal` before/after every step and on the
  wall-clock deadline, and reports `status: 'cancelled'` with partial results.
- **Approval gate.** `requiresApproval(action)` returns `true` for
  send / publish / buy / delete / change (plus deploy, transfer, share, post,
  charge). Agents may only propose such actions; the UI and coordinator never
  execute them.
- **Proposals, not changes.** Agent lines starting with `Prompt proposal:`
  are extracted and saved via `savePromptProposal()` as versioned drafts in
  `prompt_proposals` with `status: 'pending'`. Nothing is applied automatically.
- **Baseline cannot be overridden.** Admin baseline instructions come from
  `env.WORKSPACE_BASELINE_INSTRUCTIONS` (or a built-in default) and are
  prepended to every specialist prompt. `sanitizeAgentOutput()` strips lines
  matching instruction-override patterns (`ignore previous instructions`,
  `disregard the baseline`, `new system instructions`, …) and flags the agent
  result when it does.
- **Consequential-decision guard.** `isConsequentialDecision()` detects
  task text suggesting a final employment / credit / legal / medical /
  financial decision. Such runs return a draft outline plus a human-review
  notice only — no specialist execution, no decision. `workspace.js` also
  surfaces the notice in the UI.
- **Tools are read-only by default.** The only tool is a stub web search:
  `searchTool()` returns `{ available: false, reason: 'No search provider configured' }`
  unless `SEARCH_API_KEY` is set — and even then it reports unavailable
  (no provider client is wired up) rather than pretending a search ran.
  No shell, filesystem, DB write, email, payment, or account access.
  No model-generated code is ever executed.
- **Attribution + disclaimer.** Every run result names which agents
  contributed and which tools ran (usually none). The UI and the combined
  answer both carry: “Agent output is a draft for human review, not a
  verified fact.” Multiple agents are never presented as a guarantee of
  correctness.
- **No secrets.** The module holds no API keys and never calls a provider
  directly; credentials stay with the shared chat function / backend.

## Env vars

| Var | Purpose |
| --- | --- |
| `WORKSPACE_BASELINE_INSTRUCTIONS` | Admin baseline prepended to every specialist prompt |
| `WORKSPACE_MAX_AGENTS` / `_STEPS` / `_TOOL_CALLS` / `_DURATION_MS` / `_DELEGATION_DEPTH` / `_REVIEW_PASSES` | Lower the hard limits |
| `SEARCH_API_KEY` | Presence noted by the search stub; no client is wired up, so search stays unavailable |
| `DB` | D1 binding for `prompt_proposals` |
