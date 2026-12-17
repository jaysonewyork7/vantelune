// CEO Intelligence — priorities module (Agentic Intelligence Engine, part 01).
//
// Objectives in, prioritised task list out. Pure: no fs, no fetch, no
// secrets. Scoring is deterministic and the reasoning is recorded with
// every ranking, so a prioritisation can be checked instead of taken on
// trust.
//
// Score = base priority weight + objective alignment:
//   - base: (10 - priority) * 10 — engine priority 1 scores 90, 9 scores 10.
//   - +25 when the task owner's department matches an objective's
//     department.
//   - +15 per shared keyword (words longer than 3 letters) between an
//     objective's statement and the task's title/business value.
// Ties break by engine priority, then by creation time.
//
// Dependency demotion (F1 fix, Critic finding, 2026-12-08): a task
// whose dependencies are not all completed ranks BELOW every
// dependency-ready task, whatever its score — the score orders tasks
// only within each group. A blocked task is annotated with the
// incomplete dependencies that hold it back, so the demotion is
// checkable instead of silent. claimNext in the engine is already
// dependency-aware; this keeps the displayed ranking honest with it.
//
// This module sets priorities only. It never executes, approves, sends,
// or deploys anything.

export interface Objective {
  id: string;
  statement: string;
  department: string | null;
  createdAt: string;
}

export interface RankableTask {
  id: string;
  title: string;
  businessValue: string;
  priority: number;
  owner: string;
  status: string;
  createdAt: string;
  /** Task ids that must be completed before this task can start. */
  dependencies?: string[];
}

export interface RankedTask {
  taskId: string;
  title: string;
  owner: string;
  engineStatus: string;
  score: number;
  reasons: string[];
  /**
   * Incomplete dependencies holding this task below dependency-ready
   * tasks (F1). Empty when the task is dependency-ready. A dependency
   * id that is neither completed nor present in the ranked set counts
   * as incomplete — it has not been proven done.
   */
  blockedByDependencies: string[];
}

function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 3),
  );
}

export function scoreTask(
  task: RankableTask,
  objectives: readonly Objective[],
  ownerDepartment: (ownerSlug: string) => string | null,
): { score: number; reasons: string[] } {
  const reasons: string[] = [`engine priority ${task.priority} (base ${(10 - task.priority) * 10})`];
  let score = (10 - task.priority) * 10;
  const taskWords = keywords(`${task.title} ${task.businessValue}`);
  for (const objective of objectives) {
    const objectiveWords = keywords(objective.statement);
    const shared = [...objectiveWords].filter((word) => taskWords.has(word));
    if (shared.length > 0) {
      score += 15 * shared.length;
      reasons.push(
        `matches objective ${objective.id} on keyword(s): ${shared.join(", ")} (+${15 * shared.length})`,
      );
    }
    if (objective.department) {
      const department = ownerDepartment(task.owner);
      if (department && department === objective.department) {
        score += 25;
        reasons.push(`owner department "${department}" matches objective ${objective.id} (+25)`);
      }
    }
  }
  return { score, reasons };
}

/**
 * Rank the given tasks (normally pending/claimed/running) against the
 * objectives. `completedTaskIds` is the set of task ids known completed
 * (from the real engine task records); a task whose dependencies are
 * not all in that set is demoted below all dependency-ready tasks and
 * annotated with the incomplete dependencies. Score order is kept
 * within each group.
 */
export function prioritizeTasks(
  tasks: readonly RankableTask[],
  objectives: readonly Objective[],
  ownerDepartment: (ownerSlug: string) => string | null,
  completedTaskIds: ReadonlySet<string> = new Set(),
): RankedTask[] {
  const ranked: Array<RankedTask & { priority: number; createdAt: string }> = tasks.map((task) => {
    const { score, reasons } = scoreTask(task, objectives, ownerDepartment);
    const blockedByDependencies = [
      ...new Set((task.dependencies ?? []).filter((dep) => !completedTaskIds.has(dep))),
    ];
    if (blockedByDependencies.length > 0) {
      reasons.push(
        `blocked by incomplete dependencies: ${blockedByDependencies.join(", ")} (ranked below dependency-ready tasks)`,
      );
    }
    return {
      taskId: task.id,
      title: task.title,
      owner: task.owner,
      engineStatus: task.status,
      score,
      reasons,
      blockedByDependencies,
      priority: task.priority,
      createdAt: task.createdAt,
    };
  });
  ranked.sort((a, b) => {
    // Dependency-ready tasks first; blocked tasks after them.
    const aBlocked = a.blockedByDependencies.length > 0 ? 1 : 0;
    const bBlocked = b.blockedByDependencies.length > 0 ? 1 : 0;
    if (aBlocked !== bBlocked) return aBlocked - bBlocked;
    if (b.score !== a.score) return b.score - a.score;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  });
  return ranked.map(({ priority: _priority, createdAt: _createdAt, ...entry }) => entry);
}
