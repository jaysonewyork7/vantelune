#!/usr/bin/env node
// Autonomy cycle runner — drives the persistent autonomy engine
// (src/lib/autonomy-engine.ts) as a real process.
//
// Usage:
//   node scripts/run-autonomy-cycle.mjs --state <path> --tasks <path> [--now <iso>]
//
//   --state  JSON file holding the serialized engine state (created on
//            first run; loaded and re-saved on every run, so state
//            survives restarts — this is the durable store; D1 is NOT
//            approved and is not used here).
//   --tasks  JSON file: array of task defs. Each def:
//              { id, title, businessValue, priority, owner,
//                dependencies?, maxAttempts?, evidenceFiles?: [paths],
//                handler: { kind: "shell", command: "..." }
//                       | { kind: "record", evidenceFiles: [paths] } }
//   --now    ISO timestamp to run as (default: real now). Lets a later
//            run prove the next cycle started automatically when due.
//
// Behaviour per run (safe to run twice as separate processes):
//   1. Load state if it exists, else start a fresh engine.
//   2. Register tasks from the tasks file (duplicates rejected — a task
//      is never registered or executed twice).
//   3. Auto-start the next cycle when the previous cycle is complete AND
//      due (autoStarted=true: a fresh process started it with no human
//      initiation). If the previous cycle is still incomplete, keep
//      executing it instead. If it is complete but not yet due, exit
//      without executing anything.
//   4. Execute due tasks for real: shell handlers run via spawnSync with
//      the exit code captured; record handlers verify each evidence file
//      exists on disk and is non-empty before marking complete. A task is
//      NEVER marked complete without valid evidence (the engine rejects
//      the completion). Failures go through the engine's bounded retries
//      (max 3 attempts, then dead-lettered — never retried again).
//   5. Persist state JSON + append one JSONL line to <state>.cycles.log.
//   6. Print a short summary.
//
// Cost: $0 — local execution only, no external connections, no spending,
// no deployment, no D1, no Telegram, no evaluator changes.

import { register } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Map the engine's "./foo.js" specifiers to "./foo.ts" on disk (same
// loader the test suite uses). Must run before the engine is imported.
register("../tests/loader.mjs", import.meta.url);
const { createAutonomyEngine } = await import("../src/lib/autonomy-engine.ts");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--") && i + 1 < argv.length) {
      args[arg.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`error: cannot read ${label} ${path}: ${error.message}`);
    process.exit(2);
  }
}

const args = parseArgs(process.argv.slice(2));
if (!args.state || !args.tasks) {
  console.error("usage: node scripts/run-autonomy-cycle.mjs --state <path> --tasks <path> [--now <iso>]");
  process.exit(2);
}

const statePath = resolve(args.state);
const tasksPath = resolve(args.tasks);
const logPath = `${statePath}.cycles.log`;
const now = args.now ? new Date(args.now) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`error: --now is not a valid ISO timestamp: ${args.now}`);
  process.exit(2);
}

mkdirSync(dirname(statePath), { recursive: true });

const engine = createAutonomyEngine();
let restored = false;
if (existsSync(statePath)) {
  restored = engine.deserialize(readFileSync(statePath, "utf8"));
  if (!restored) {
    console.error(`error: state file is not valid engine state: ${statePath}`);
    process.exit(2);
  }
}
console.log(restored ? `state: restored from ${statePath}` : `state: fresh engine (no state file at ${statePath})`);

const taskDefs = readJson(tasksPath, "tasks file");
if (!Array.isArray(taskDefs)) {
  console.error(`error: tasks file must contain a JSON array: ${tasksPath}`);
  process.exit(2);
}

let registered = 0;
let duplicates = 0;
for (const def of taskDefs) {
  // F9 fix (Critic finding, Hour 10, 2026-12-08): thread the run's --now
  // through to registerTask so task_registered is stamped with the run's
  // clock, like completeTask/failTask already are (F3) — otherwise a
  // --now run mixes wall-clock registration timestamps into the log.
  const result = engine.registerTask(
    {
      id: def.id,
      title: def.title,
      businessValue: def.businessValue,
      priority: def.priority,
      owner: def.owner,
      dependencies: def.dependencies ?? [],
      maxAttempts: def.maxAttempts,
    },
    now,
  );
  if (result.registered) registered += 1;
  else duplicates += 1;
}
console.log(`tasks: ${registered} registered, ${duplicates} duplicates rejected (never re-executed)`);

// Auto-start the next cycle when due. autoStarted=true: this fresh
// process started it without human initiation.
let cycle = engine.startNextCycle(now, true);
if (cycle) {
  console.log(`cycle_started: ${cycle.id} autoStarted=${cycle.autoStarted} tasks=${cycle.taskIds.length}`);
} else {
  const current = engine.getCycle();
  if (current && current.completedAt === null) {
    cycle = current;
    console.log(`cycle: continuing incomplete ${cycle.id} (previous cycle not yet complete)`);
  } else {
    const dueAt = current ? current.nextCycleDueAt : "n/a";
    console.log(`cycle: no new cycle — previous cycle complete but next cycle not due until ${dueAt}`);
    writeFileSync(statePath, engine.serialize());
    console.log(`state: saved to ${statePath}`);
    process.exit(0);
  }
}

let completed = 0;
let failed = 0;
let deadLettered = 0;
const executed = [];

// Claim and execute due tasks until none remain claimable in this run.
// A failed task's nextAttemptAt is in the future (bounded-retry backoff),
// so it is not re-claimed inside the same run.
for (;;) {
  const task = engine.claimNext("autonomy-runner", now);
  if (!task) break;
  const def = taskDefs.find((d) => d.id === task.id);
  const handler = def?.handler;
  const evidenceFiles = handler?.kind === "record"
    ? handler.evidenceFiles ?? []
    : def?.evidenceFiles ?? [];
  const executionLogs = [`${cycle.id}: ${task.id} executed by autonomy-runner at ${now.toISOString()}`];
  let buildResults = [];
  let error = null;

  if (!handler) {
    error = "no handler defined for task";
  } else if (handler.kind === "shell") {
    const started = Date.now();
    const result = spawnSync(handler.command, {
      shell: true,
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 300_000,
    });
    const durationMs = Date.now() - started;
    const exitCode = result.status === null ? 1 : result.status;
    const output = `${(result.stdout ?? "").slice(-500)}${(result.stderr ?? "").slice(-500)}`;
    buildResults = [{ command: handler.command, exitCode, outputSummary: `exit ${exitCode} in ${durationMs}ms: ${output}`.slice(0, 1000) }];
    executionLogs.push(`shell: ${handler.command} -> exit ${exitCode} (${durationMs}ms)`);
    if (exitCode !== 0) error = `shell command exited ${exitCode}: ${handler.command}`;
    engine.recordCost(task.id, 0);
  } else if (handler.kind === "record") {
    buildResults = [{ command: "evidence-file-check", exitCode: 0, outputSummary: "all evidence files exist and are non-empty" }];
    for (const file of evidenceFiles) {
      try {
        const stat = statSync(resolve(file));
        if (stat.size === 0) error = `evidence file is empty: ${file}`;
      } catch {
        error = `evidence file missing: ${file}`;
        break;
      }
    }
    executionLogs.push(`record: checked ${evidenceFiles.length} evidence files`);
  } else {
    error = `unknown handler kind: ${handler.kind}`;
  }

  if (error) {
    const fail = engine.failTask(task.id, error, now);
    failed += 1;
    if (fail.outcome === "dead_lettered") deadLettered += 1;
    executed.push(`${task.id}: FAILED (${fail.outcome ?? "?"}) — ${error}`);
    console.log(`task ${task.id}: FAILED (${fail.outcome}) — ${error}`);
    continue;
  }

  const evidence = {
    filesChanged: evidenceFiles,
    buildResults,
    verificationInstructions: [`re-run ${cycle.id} for ${task.id} and confirm it is not re-executed`],
    executionLogs,
  };
  // F3 fix (Critic finding, Hour 6, 2026-12-08): thread the run's --now
  // through to completeTask so completion log entries use the run's clock
  // instead of wall-clock time (non-monotonic log timestamps otherwise).
  const done = engine.completeTask(task.id, evidence, now);
  if (done.completed) {
    completed += 1;
    executed.push(`${task.id}: completed`);
    console.log(`task ${task.id}: completed`);
  } else {
    // Engine rejected the completion (e.g. invalid evidence): never mark
    // complete without evidence — record as a failure instead.
    const fail = engine.failTask(task.id, `completion rejected: ${done.reason} ${(done.missing ?? []).join("; ")}`, now);
    failed += 1;
    if (fail.outcome === "dead_lettered") deadLettered += 1;
    executed.push(`${task.id}: FAILED (completion rejected: ${done.reason})`);
    console.log(`task ${task.id}: completion rejected (${done.reason}) — recorded as failure`);
  }
}

writeFileSync(statePath, engine.serialize());
const finalCycle = engine.getCycle(cycle.id);
const logLine = {
  runAt: now.toISOString(),
  cycleId: cycle.id,
  autoStarted: cycle.autoStarted,
  completed,
  failed,
  deadLettered,
  executed,
  cycleCompletedAt: finalCycle?.completedAt ?? null,
  nextCycleDueAt: finalCycle?.nextCycleDueAt ?? null,
  totalCostUsd: engine.totalCostUsd(),
};
appendFileSync(logPath, `${JSON.stringify(logLine)}\n`);
console.log(`log: appended cycle record to ${logPath}`);
console.log(`state: saved to ${statePath}`);

console.log("--- summary ---");
console.log(`cycle: ${cycle.id} (autoStarted=${cycle.autoStarted})`);
console.log(`completed: ${completed}, failed: ${failed}, dead-lettered: ${deadLettered}`);
console.log(`cycle completed at: ${finalCycle?.completedAt ?? "not yet complete"}`);
console.log(`next cycle due at: ${finalCycle?.nextCycleDueAt ?? "n/a"}`);
console.log(`total cost: $${engine.totalCostUsd().toFixed(2)}`);
