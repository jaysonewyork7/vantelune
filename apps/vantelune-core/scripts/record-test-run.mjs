#!/usr/bin/env node
// Record a milestone (if new) and a test run in the milestone registry,
// persisted as JSON. Used by the coordinator after a real test run — the
// numbers recorded here must come from an actual run, never invented.
//
// Usage:
//   node scripts/record-test-run.mjs --registry <path> \
//     --milestone-title "..." --milestone-owner <slug> --milestone-target "..." \
//     --command "npm test" --exit-code 0 --passed 186 --failed 0 --duration-ms 6521
//
// If the registry file exists it is loaded; a milestone with the same title
// is reused, not duplicated. Prints the milestone id and test-run id.

import { register } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

register("../tests/loader.mjs", import.meta.url);
const { createMilestoneRegistry } = await import("../src/lib/milestone-registry.ts");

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

const args = parseArgs(process.argv.slice(2));
const required = ["registry", "milestone-title", "milestone-owner", "milestone-target", "command", "exit-code", "passed", "failed", "duration-ms"];
for (const key of required) {
  if (args[key] === undefined) {
    console.error(`usage: missing --${key}`);
    process.exit(2);
  }
}

const registryPath = resolve(args.registry);
mkdirSync(dirname(registryPath), { recursive: true });
const registry = createMilestoneRegistry();
if (existsSync(registryPath)) {
  if (!registry.deserialize(readFileSync(registryPath, "utf8"))) {
    console.error(`error: registry file is not valid: ${registryPath}`);
    process.exit(2);
  }
  console.log(`registry: restored from ${registryPath}`);
} else {
  console.log(`registry: fresh (no file at ${registryPath})`);
}

let milestone = registry.listMilestones().find((m) => m.title === args["milestone-title"]) ?? null;
if (!milestone) {
  milestone = registry.createMilestone({
    title: args["milestone-title"],
    owner: args["milestone-owner"],
    target: args["milestone-target"],
    status: "active",
  });
  console.log(`milestone: created ${milestone.id} "${milestone.title}"`);
} else {
  console.log(`milestone: reused ${milestone.id} "${milestone.title}"`);
}

const run = registry.recordTestRun({
  command: args.command,
  exitCode: Number(args["exit-code"]),
  passed: Number(args.passed),
  failed: Number(args.failed),
  durationMs: Number(args["duration-ms"]),
  milestoneId: milestone.id,
});
console.log(`test run: recorded ${run.id} (command: ${run.command}, exit ${run.exitCode}, ${run.passed} passed, ${run.failed} failed, ${run.durationMs}ms)`);

writeFileSync(registryPath, registry.serialize());
console.log(`registry: saved to ${registryPath}`);
