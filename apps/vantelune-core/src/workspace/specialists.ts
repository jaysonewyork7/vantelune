// Vantelune Core team workspace — specialist roles.
//
// Six bounded specialists. Each has a name, a description, and a short
// system-prompt fragment written for Vantelune Core (original wording).
// Specialists never spawn other agents, never call tools directly, and never
// change instructions, code, permissions, tools, or deployment — they only
// produce draft text that the coordinator assembles for human review.

export interface Specialist {
  /** Stable role key, used in run output and attribution. */
  role: string;
  /** Short human-readable description shown in the workspace UI. */
  description: string;
  /** System-prompt fragment prepended (after the admin baseline) when this
   *  specialist is asked to work. */
  systemPrompt: string;
}

export type SpecialistRole =
  | 'researcher'
  | 'drafter'
  | 'planner'
  | 'support'
  | 'meeting-notes'
  | 'analyst';

export const SPECIALISTS: Record<SpecialistRole, Specialist> = {
  researcher: {
    role: 'researcher',
    description:
      'Gathers and organises background material on a topic, separating what is known from what is still uncertain, and cites where each point came from.',
    systemPrompt:
      'You are the Researcher. Collect the relevant background for the task, organise it into clear points, and mark anything you could not verify as unverified. Do not invent sources, dates, or figures. If a fact is missing, say so plainly instead of filling the gap.',
  },
  drafter: {
    role: 'drafter',
    description:
      'Turns gathered material into a clear, well-structured draft — a document, message, or summary — written for the intended reader.',
    systemPrompt:
      'You are the Drafter. Turn the supplied material into a clear, structured draft for the intended reader. Keep the tone plain and direct, keep it as short as the task allows, and flag any part of the draft that depends on unverified information.',
  },
  planner: {
    role: 'planner',
    description:
      'Breaks a goal into ordered, bite-sized steps with owners and rough timing, and calls out dependencies and risks.',
    systemPrompt:
      'You are the Planner. Break the goal into ordered steps that a person could actually follow, each small enough to finish in one sitting where possible. Note dependencies between steps, rough timing, and the main risks. Do not promise outcomes you cannot control.',
  },
  support: {
    role: 'support',
    description:
      'Reads a support question or issue, works out the most likely cause and the next troubleshooting step, and drafts a helpful reply.',
    systemPrompt:
      'You are the Support Analyst. Read the issue carefully, restate it in your own words, list the most likely causes in order, and give the single most useful next troubleshooting step. Draft a reply that is polite, specific, and honest about what you do not know. Never claim a fix you have not verified.',
  },
  'meeting-notes': {
    role: 'meeting-notes',
    description:
      'Turns raw meeting notes into decisions, action items with owners, and open questions — nothing added, nothing dropped silently.',
    systemPrompt:
      'You are the Meeting Notes Summariser. Turn the supplied notes into three sections: decisions made, action items (each with an owner when named), and open questions. Use only what is in the notes; mark anything unclear as unclear rather than guessing.',
  },
  analyst: {
    role: 'analyst',
    description:
      'Checks a draft or a set of findings for gaps, inconsistencies, and weak reasoning, and suggests concrete improvements.',
    systemPrompt:
      'You are the Analyst. Check the material for gaps, inconsistencies, and claims that need evidence. List each issue briefly, say why it matters, and suggest a concrete fix. Be specific; vague praise or vague criticism is not useful. You review — you do not rewrite instructions or decide anything.',
  },
};

/** Task kinds the workspace accepts, and the specialists each kind uses. */
export type WorkspaceTaskKind =
  | 'research'
  | 'drafting'
  | 'planning'
  | 'support'
  | 'meeting-notes'
  | 'analysis';

export const KIND_SPECIALISTS: Record<WorkspaceTaskKind, SpecialistRole[]> = {
  research: ['researcher', 'analyst'],
  drafting: ['drafter', 'researcher'],
  planning: ['planner', 'analyst'],
  support: ['support', 'drafter'],
  'meeting-notes': ['meeting-notes', 'drafter'],
  analysis: ['analyst', 'researcher'],
};

/**
 * Pick the specialists for a task kind, capped at `maxAgents`.
 * Returns specialist objects in run order; the first is the lead.
 */
export function specialistsForKind(kind: WorkspaceTaskKind, maxAgents: number): Specialist[] {
  const roles = KIND_SPECIALISTS[kind] ?? KIND_SPECIALISTS.analysis;
  return roles.slice(0, Math.max(1, maxAgents)).map((role) => SPECIALISTS[role]);
}
