// Record the real `npm test` run into the OS milestone registry.
//
// Runs `npm test` in this project, parses the node:test summary
// ("ℹ pass N", "ℹ fail N", "ℹ duration_ms N") from its output, and
// records it as a test run (command, exit code, pass/fail counts,
// duration) against milestone m-0001 ("Vantelune working locally").
// A failing run is recorded as a failing run — never as a pass.
//
// Run AFTER `npm test`, BEFORE starting the server (the server holds
// state in memory; restart it after recording so it serves the new run):
//   npm test && npm run record-test-run

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createStore } from "../src/store.js";

const projectRoot = process.cwd();
const dataDir = process.env.VANTELUNE_DATA_DIR ?? join(projectRoot, "data");

const result = spawnSync("npm", ["test"], {
  cwd: projectRoot,
  encoding: "utf-8",
  shell: false,
});
const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
const passed = Number((output.match(/(?:ℹ|#) pass (\d+)/) ?? [])[1] ?? NaN);
const failed = Number((output.match(/(?:ℹ|#) fail (\d+)/) ?? [])[1] ?? NaN);
const durationMs = Number((output.match(/(?:ℹ|#) duration_ms ([\d.]+)/) ?? [])[1] ?? NaN);

if (!Number.isFinite(passed) || !Number.isFinite(failed)) {
  console.error("Could not parse node:test summary from npm test output. Output was:");
  console.error(output.slice(-2000));
  process.exit(1);
}

const store = createStore(dataDir);
const run = store.recordTestRun({
  command: "npm test",
  exitCode: result.status ?? 1,
  passed,
  failed,
  durationMs: Number.isFinite(durationMs) ? Math.round(durationMs) : 0,
  milestoneId: "m-0001",
});
console.log(
  `Recorded test run ${run.id}: npm test exit=${run.exitCode} pass=${run.passed} fail=${run.failed} ${run.durationMs}ms`,
);
