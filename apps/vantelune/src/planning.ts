// Planning Engine (Agentic Intelligence Engine, part 02).
//
// Breaks a parsed Founder command into finite, gated steps: each step
// has a title, an owner (agent slug), verification criteria, and a
// dependency on the previous step. Pure: no fs, no fetch, no secrets,
// no execution.
//
// The store turns a plan into engine tasks (see store.createPlan):
// non-gated categories register their steps as engine tasks with
// dependencies chained step-to-step; gated categories (BUILD, CONTROL,
// GROW) stay PROPOSED — their steps are never registered until the
// Founder approves the proposed task, because the plan itself is the
// approval gate. This module never approves anything.

import {
  deriveTitle,
  type ParsedCommand,
} from "../../vantelune-core/src/lib/founder-command.js";

export type PlanStatus = "proposed" | "active";

export interface PlanStepTemplate {
  title: string;
  owner: string;
  ownerName: string;
  verificationCriteria: string;
}

export interface PlanStep extends PlanStepTemplate {
  stepId: string;
  dependsOn: string | null;
  /** Engine task id once registered; null while the plan is proposed. */
  taskId: string | null;
}

export interface Plan {
  id: string;
  command: string;
  category: string;
  approvalRequired: boolean;
  status: PlanStatus;
  steps: PlanStep[];
  createdAt: string;
}

export const GATED_PLAN_CATEGORIES: readonly string[] = ["BUILD", "CONTROL", "GROW"];

function stepsFor(category: string, title: string): PlanStepTemplate[] {
  switch (category) {
    case "BUILD":
      return [
        { title: `Research and scope: ${title}`, owner: "vantelune-core-researcher", ownerName: "Vantelune Core Researcher", verificationCriteria: "Scope note lists verified facts and separates guesses; no unverified claim." },
        { title: `Implement: ${title}`, owner: "vantelune-core-coordinator", ownerName: "Vantelune Core Coordinator", verificationCriteria: "Code change exists in the tree; npm test passes." },
        { title: `Test and verify: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Independent re-run of the test suite passes; risks noted with file/line citations." },
        { title: `Report: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Decisions and open questions listed; every claim tied to evidence." },
      ];
    case "RESEARCH":
      return [
        { title: `Gather sources: ${title}`, owner: "vantelune-core-researcher", ownerName: "Vantelune Core Researcher", verificationCriteria: "Sources listed; verified facts separated from guesses." },
        { title: `Analyse findings: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Analysis cites files/lines; risks flagged." },
        { title: `Report findings: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Summary lists decisions and open questions." },
      ];
    case "REPORT":
      return [
        { title: `Collect evidence: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Evidence listed with test counts and file paths." },
        { title: `Draft report: ${title}`, owner: "vantelune-core-drafter", ownerName: "Vantelune Core Drafter", verificationCriteria: "Every factual claim checked against evidence." },
        { title: `Verify claims: ${title}`, owner: "vantelune-core-researcher", ownerName: "Vantelune Core Researcher", verificationCriteria: "Coordinator check: claims match actual test runs." },
      ];
    case "ANALYZE":
      return [
        { title: `Collect data: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Data sources listed with file/line citations." },
        { title: `Analyse: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Findings tied to specific files or lines." },
        { title: `Report: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Decisions and open questions listed." },
      ];
    case "IMPROVE":
      return [
        { title: `Diagnose: ${title}`, owner: "vantelune-ceo", ownerName: "Vantelune CEO", verificationCriteria: "Problem stated with evidence; root cause identified." },
        { title: `Propose change: ${title}`, owner: "vantelune-ceo", ownerName: "Vantelune CEO", verificationCriteria: "Change described with a measurable test." },
        { title: `Verify improvement: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Test re-run passes; improvement measured." },
      ];
    case "AUDIT":
      return [
        { title: `Collect evidence: ${title}`, owner: "board-chair-governance", ownerName: "Board Member — Chair & Governance", verificationCriteria: "Evidence listed with file/line citations." },
        { title: `Audit and find: ${title}`, owner: "board-chair-governance", ownerName: "Board Member — Chair & Governance", verificationCriteria: "Result reports PASS/FAIL with findings tied to files/lines." },
        { title: `Report: ${title}`, owner: "board-chair-governance", ownerName: "Board Member — Chair & Governance", verificationCriteria: "Review names each gated item with its exact approval needed." },
      ];
    case "OPERATE":
      return [
        { title: `Plan: ${title}`, owner: "vantelune-core-coordinator", ownerName: "Vantelune Core Coordinator", verificationCriteria: "Steps have owner, gate, and verification criterion." },
        { title: `Coordinate: ${title}`, owner: "vantelune-core-coordinator", ownerName: "Vantelune Core Coordinator", verificationCriteria: "Assignments recorded; blockers listed." },
        { title: `Report: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Decisions and open questions listed." },
      ];
    case "GROW":
      return [
        { title: `Research market: ${title}`, owner: "board-growth-market-cap", ownerName: "Board Member — Growth & Market Cap", verificationCriteria: "Claims challenged against evidence." },
        { title: `Draft growth plan: ${title}`, owner: "board-growth-market-cap", ownerName: "Board Member — Growth & Market Cap", verificationCriteria: "Plan names measurable targets." },
        { title: `Verify claims: ${title}`, owner: "vantelune-core-analyst", ownerName: "Vantelune Core Analyst", verificationCriteria: "Each claim checked against evidence." },
      ];
    case "CONTROL":
      return [
        { title: `Assess impact: ${title}`, owner: "vantelune-ceo", ownerName: "Vantelune CEO", verificationCriteria: "Impact stated; nothing changed until Founder approves." },
        { title: `Propose change: ${title}`, owner: "vantelune-ceo", ownerName: "Vantelune CEO", verificationCriteria: "Change described; approval gate named." },
        { title: `Verify: ${title}`, owner: "board-chair-governance", ownerName: "Board Member — Chair & Governance", verificationCriteria: "Review names the exact approval needed." },
      ];
    default:
      return [
        { title: `Execute: ${title}`, owner: "vantelune-core-coordinator", ownerName: "Vantelune Core Coordinator", verificationCriteria: "Deliverable exists and is checked against evidence." },
        { title: `Report: ${title}`, owner: "vantelune-core-meeting-notes", ownerName: "Vantelune Core Meeting Notes", verificationCriteria: "Decisions and open questions listed." },
      ];
  }
}

/** Build a plan from a parsed command. Steps are chained: each depends on the previous. */
export function buildPlan(parsed: ParsedCommand, planNumber: number): Plan {
  const title = deriveTitle(parsed.command);
  const templates = stepsFor(parsed.category, title);
  const id = `plan-${String(planNumber).padStart(4, "0")}`;
  const steps: PlanStep[] = templates.map((template, index) => ({
    ...template,
    stepId: `${id}-s${index + 1}`,
    dependsOn: index === 0 ? null : `${id}-s${index}`,
    taskId: null,
  }));
  return {
    id,
    command: parsed.command,
    category: parsed.category,
    approvalRequired: GATED_PLAN_CATEGORIES.includes(parsed.category),
    status: "proposed",
    steps,
    createdAt: new Date().toISOString(),
  };
}
