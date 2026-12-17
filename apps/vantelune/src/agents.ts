// Vantelune — Agent missions registry (MB-01..MB-18).
//
// The 18-agent mission roster (MB-01..MB-18).
// (Order 02, Founder Execution Mandate FINAL, 2026-12-08, Hour 4 wave).
// This file is the seed copy: the live registry lives in data/state.json
// (loaded by the store); this copy is what a fresh store is seeded from.
// Mission status here is the registry's recorded status — "executing" or
// "blocked" with a specific blocker — NOT an accomplishment. Missions are
// assigned, not accomplished: verified accomplishments in this registry
// are 0 until a task is completed with valid evidence and verified.
//
// Status change to active is NOT an accomplishment. Only verifiable
// deliverables count. Workforce expansion is STOPPED until these 18
// operate effectively (Founder policy, 2026-12-08 ~07:52 +08).

export type MissionStatus = "executing" | "blocked";

export interface AgentMission {
  id: string;
  name: string;
  /** Owner slug, same rule as founder-command slugify(). */
  slug: string;
  department: string;
  owner: string;
  mission: string;
  deliverable: string;
  deadline: string;
  verificationCriteria: string;
  missionStatus: MissionStatus;
  /** Specific blocker when missionStatus is "blocked", else null. */
  blocker: string | null;
  /**
   * Least-privilege access grants for this agent, from the missions
   * registry's tools/permissions lines. These are grants only — what
   * the agent may do. Everything else (deployment, spending, keys,
   * external connections, evaluator changes) is not granted to any
   * agent. Filled in by agentsWithPermissions(); the AGENTS literals
   * below carry the missions, this map carries the permissions.
   */
  permissions?: string[];
}

export const AGENTS: AgentMission[] = [
  {
    id: "MB-01",
    name: "Vantelune Core Coordinator",
    slug: "vantelune-core-coordinator",
    department: "Engineering (Vantelune Core product)",
    owner: "Vantelune Core Coordinator",
    mission:
      "Keep Vantelune Core re-verified every wave and keep the Vantelune Core plan, dashboard and task board current with real evidence only.",
    deliverable:
      "Per-wave re-verification evidence (npm test count, tsc result, smoke test) recorded in the execution log; no drift vs the 370-line serverless plan.",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Independent Critic re-runs the same suite on the same tree; coordinator checks line counts directly.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-02",
    name: "Vantelune Core Researcher",
    slug: "vantelune-core-researcher",
    department: "Research & Development",
    owner: "Vantelune Core Researcher",
    mission:
      "Separate verified Vantelune Core facts from guesses in every wave's evidence; flag any unverified claim in the execution log.",
    deliverable:
      "Per-wave source check of the execution log's test/count claims (chat reply collected by coordinator).",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Coordinator compares the reply's claims against the actual test runs.",
    missionStatus: "blocked",
    blocker:
      "Part V of v1.2 still omits MB-02/MB-03 (v1.3 decision pending with Jayson); research task itself is authorized and proceeds in chat.",
  },
  {
    id: "MB-03",
    name: "Vantelune Core Drafter",
    slug: "vantelune-core-drafter",
    department: "Product Development",
    owner: "Vantelune Core Drafter",
    mission:
      "Draft Vantelune Core updates for Jayson's review, accurate to verified evidence only.",
    deliverable:
      "One draft update per wave when there is verified new evidence (chat reply collected by coordinator).",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Coordinator checks every factual claim in the draft against test evidence.",
    missionStatus: "blocked",
    blocker:
      "Part V of v1.2 still omits MB-02/MB-03 (v1.3 decision pending with Jayson); drafting task itself is authorized and proceeds in chat.",
  },
  {
    id: "MB-04",
    name: "Vantelune Core Planner",
    slug: "vantelune-core-planner",
    department: "Product Development",
    owner: "Vantelune Core Planner",
    mission:
      "Turn Vantelune Core goals into finite, gated steps with an approval gate on each consequential step.",
    deliverable:
      "Gated step plan for the next authorized Vantelune Core milestone (chat reply collected by coordinator).",
    deadline: "Hour 6 wave (~10:54 +08).",
    verificationCriteria:
      "Coordinator checks each step has an owner, a gate, and a verification criterion.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-05",
    name: "Vantelune Core Support",
    slug: "vantelune-core-support",
    department: "Operations (Customer Experience)",
    owner: "Vantelune Core Support",
    mission:
      "Draft support replies for Vantelune Core issues for Jayson's review, grounded in the actual code and test evidence.",
    deliverable:
      "One drafted support reply per real issue, with the code/tests checked by reading/grep (chat reply collected by coordinator).",
    deadline: "On issue; next check Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Coordinator verifies the cited code/tests exist; a chat-only claim is NOT verified.",
    missionStatus: "blocked",
    blocker:
      "Hour 1/2 claim (provider_not_configured ticket summary) remains chat-only, NOT independently verified. No new issue assigned this wave.",
  },
  {
    id: "MB-06",
    name: "Vantelune Core Meeting Notes",
    slug: "vantelune-core-meeting-notes",
    department: "Operations",
    owner: "Vantelune Core Meeting Notes",
    mission:
      "Summarise Vantelune Core decisions and open questions from each wave in a form Jayson can act on.",
    deliverable:
      "Per-wave decisions/open-questions summary (chat reply collected by coordinator).",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Coordinator checks each listed decision against the mandate/log.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-07",
    name: "Vantelune Core Analyst",
    slug: "vantelune-core-analyst",
    department: "Research & Development",
    owner: "Vantelune Core Analyst",
    mission:
      "Read-only analysis of Vantelune Core files and risks; flag risks with file/line evidence.",
    deliverable:
      "Per-wave risk note with file/line citations (chat reply collected by coordinator).",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria: "Coordinator verifies each cited file/line exists.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-08",
    name: "Goal Orchestrator",
    slug: "goal-orchestrator",
    department: "AI Agent Management (personal life-goals track)",
    owner: "Goal Orchestrator",
    mission:
      "Turn Jayson's personal goals into safe, specific, testable plans across the life specialists — personal track only, separate from the CEO/Board company track.",
    deliverable:
      "One orchestrated goal plan per committed personal goal (chat reply + plan recorded by coordinator).",
    deadline: "When Jayson commits a goal; next check Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Plan exists, is specific and testable, and Jayson approved it.",
    missionStatus: "blocked",
    blocker:
      "No committed personal goal assigned yet (recorded in v1.2 distribution audit). Unblocker: Jayson commits one personal goal.",
  },
  {
    id: "MB-09",
    name: "Health & Wellbeing",
    slug: "health-wellbeing",
    department: "Life-Goal System (personal track)",
    owner: "Health & Wellbeing",
    mission:
      "Sleep, movement and stress plans in small steps that fit a busy CTO schedule.",
    deliverable:
      "One small-step plan per assigned goal (chat reply collected by coordinator).",
    deadline: "When a goal is assigned; next check Hour 6 (~10:54 +08).",
    verificationCriteria: "Plan is specific, small-step, and Jayson-approved.",
    missionStatus: "blocked",
    blocker:
      "No personal goal assigned yet. Unblocker: MB-08 orchestration after Jayson commits a goal.",
  },
  {
    id: "MB-10",
    name: "Relationships",
    slug: "relationships-specialist",
    department: "Life-Goal System (personal track)",
    owner: "Relationships",
    mission:
      "Communication plans inside the all-AI team and with people outside it.",
    deliverable:
      "One communication plan per assigned goal (chat reply collected by coordinator).",
    deadline: "When a goal is assigned; next check Hour 6 (~10:54 +08).",
    verificationCriteria: "Plan is specific and Jayson-approved.",
    missionStatus: "blocked",
    blocker:
      "No personal goal assigned yet. Unblocker: MB-08 orchestration after Jayson commits a goal.",
  },
  {
    id: "MB-11",
    name: "Finance",
    slug: "finance",
    department: "Finance & Administration",
    owner: "Finance",
    mission:
      "Budgeting, saving and runway as financial literacy only — no financial advice, no transactions.",
    deliverable:
      "Runway sheet once inputs exist (chat reply + sheet recorded by coordinator).",
    deadline: "When inputs are provided; next check Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Sheet arithmetic independently re-checked by coordinator.",
    missionStatus: "blocked",
    blocker:
      "Still needs Jayson's cash on hand and monthly burn to produce the runway sheet (recorded in v1.2 distribution audit). Unblocker: Jayson provides the two figures.",
  },
  {
    id: "MB-12",
    name: "Career",
    slug: "career",
    department: "Life-Goal System (personal track)",
    owner: "Career",
    mission:
      "Jayson's trajectory, skills and positioning as a CTO leading a large company.",
    deliverable:
      "1-page career assessment (chat reply collected by coordinator).",
    deadline: "Hour 6 wave (~10:54 +08).",
    verificationCriteria:
      "Assessment exists in the chat reply and is collected into the record.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-13",
    name: "Interests",
    slug: "interests",
    department: "Life-Goal System (personal track)",
    owner: "Interests",
    mission:
      "Meaning, fun and creative projects so building does not swallow everything else.",
    deliverable:
      "One interests plan per assigned goal (chat reply collected by coordinator).",
    deadline: "When a goal is assigned; next check Hour 6 (~10:54 +08).",
    verificationCriteria: "Plan is specific and Jayson-approved.",
    missionStatus: "blocked",
    blocker:
      "No personal goal assigned yet. Unblocker: MB-08 orchestration after Jayson commits a goal.",
  },
  {
    id: "MB-14",
    name: "Productivity",
    slug: "productivity",
    department: "Life-Goal System (personal track)",
    owner: "Productivity",
    mission:
      "Systems, focus and energy so the plan actually sticks.",
    deliverable:
      "One productivity plan per assigned goal (chat reply collected by coordinator).",
    deadline: "When a goal is assigned; next check Hour 6 (~10:54 +08).",
    verificationCriteria: "Plan is specific and Jayson-approved.",
    missionStatus: "blocked",
    blocker:
      "No personal goal assigned yet. Unblocker: MB-08 orchestration after Jayson commits a goal.",
  },
  {
    id: "MB-15",
    name: "Something Else / Custom Specialist",
    slug: "something-else",
    department: "AI Agent Management",
    owner: "Something Else",
    mission:
      "Triage goals outside the 6 life domains; spawn a Custom Specialist only with Jayson's approval.",
    deliverable:
      "Triage-log entry per request.",
    deadline: "On request; next check Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Triage-log entry exists in the file (coordinator checks the file directly).",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-16",
    name: "Vantelune CEO",
    slug: "vantelune-ceo",
    department: "Executive",
    owner: "Vantelune CEO",
    mission:
      "Lead Moon Base AI execution under the Founder Execution Mandate FINAL: BUILD the persistent engine, ACTIVATE all 18 agents, PROVE one complete operating cycle — with evidence only.",
    deliverable:
      "Milestone registry, reporting accountability, department-level execution (this wave: milestone registry + test-run registry built in Vantelune Core, Hour 4 report in the three-section format).",
    deadline: "Hour 4 wave (this wave); wake-up report ~14:54 +08.",
    verificationCriteria:
      "Independent Critic verification of the engine and the 10-task cycle; coordinator checks milestone/test-run IDs are real, not null.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-17",
    name: "Board Member — Chair & Governance",
    slug: "board-chair-governance",
    department: "Executive (Security & Governance)",
    owner: "Board Chair & Governance",
    mission:
      "Hold the line on governance, risk and approvals; review every consequential proposal before it reaches Jayson.",
    deliverable:
      "Governance review of the Hour 4 wave's approval requests (chat reply collected by coordinator).",
    deadline: "Hour 6 wave (~10:54 +08); wake-up decisions list ~14:54 +08.",
    verificationCriteria:
      "Review exists and names each gated item with its exact approval needed.",
    missionStatus: "executing",
    blocker: null,
  },
  {
    id: "MB-18",
    name: "Board Member — Growth & Market Cap",
    slug: "board-growth-market-cap",
    department: "Executive (Marketing & Growth)",
    owner: "Board Growth & Market Cap",
    mission:
      "Own growth strategy and challenge claims — hold the $10T direction to honest evidence (ambition, not a guarantee).",
    deliverable:
      "Growth challenge note per wave: which claims in the execution log lack evidence (chat reply collected by coordinator).",
    deadline: "Every wave; next Hour 6 (~10:54 +08).",
    verificationCriteria:
      "Coordinator checks each challenged claim against the evidence.",
    missionStatus: "executing",
    blocker: null,
  },
];

export function agentBySlug(slug: string): AgentMission | null {
  return AGENTS.find((agent) => agent.slug === slug) ?? null;
}

export function agentById(id: string): AgentMission | null {
  return AGENTS.find((agent) => agent.id === id) ?? null;
}

/**
 * Owner aliases: role names that are not agent slugs but name a real
 * verification role. "independent-critic" is the Independent Critic
 * function (Directive V2.0 Part IV role 18 — the role that verified the
 * 10-task cycle as C10-10). It is exercised by the Board Chair &
 * Governance (MB-17), which holds governance, risk and approvals and
 * reviews every verification before it reaches the Founder. Mapping it
 * to MB-17 — not to MB-16 (Vantelune CEO) — keeps the Critic independent
 * of the executive it verifies. An alias resolves at registration, so
 * every stored task owner is a registered agent slug; the alias itself
 * is never stored as an owner.
 */
export const OWNER_ALIASES: Readonly<Record<string, string>> = {
  "independent-critic": "board-chair-governance",
};

/**
 * Resolve an owner string to a registered agent slug: a registry slug
 * resolves to itself, a known alias resolves to its agent, anything
 * else resolves to null. Registration rejects null (unknown owner).
 */
export function resolveOwnerSlug(owner: string): string | null {
  if (agentBySlug(owner)) return owner;
  const aliased = OWNER_ALIASES[owner];
  if (aliased && agentBySlug(aliased)) return aliased;
  return null;
}

// Least-privilege permissions per agent, transcribed from the missions
// registry's tools/permissions lines (Order 02). Grants only: no agent
// holds deployment, spending, key, external-connection, or evaluator
// permissions. "coordinate:…" is coordination, not execution on
// another agent's behalf.
export const AGENT_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  "MB-01": ["read:vantelune-core-tree", "run:tests-local", "run:typecheck-local", "run:smoke-local"],
  "MB-02": ["read:vantelune-core-tree", "read:execution-log"],
  "MB-03": ["read:execution-log", "read:vantelune-core-tree"],
  "MB-04": ["read:plan", "read:execution-log", "read:mandates"],
  "MB-05": ["read:vantelune-core-tree"],
  "MB-06": ["read:execution-log", "read:mandates"],
  "MB-07": ["read:vantelune-core-tree", "read:agent-files"],
  "MB-08": ["coordinate:mb-09-mb-15"],
  "MB-09": ["read:goal-context"],
  "MB-10": ["read:goal-context"],
  "MB-11": ["read:goal-context"],
  "MB-12": ["read:goal-context"],
  "MB-13": ["read:goal-context"],
  "MB-14": ["read:goal-context"],
  "MB-15": ["write:triage-log"],
  "MB-16": ["coordinate:all-agents"],
  "MB-17": ["read:mandate", "read:execution-log", "read:drafts"],
  "MB-18": ["read:execution-log", "read:mandates"],
};

export function permissionsForAgent(id: string): string[] {
  return [...(AGENT_PERMISSIONS[id] ?? [])];
}

/** The 18 missions with their least-privilege permissions attached. */
export function agentsWithPermissions(): AgentMission[] {
  return AGENTS.map((agent) => ({ ...agent, permissions: permissionsForAgent(agent.id) }));
}
