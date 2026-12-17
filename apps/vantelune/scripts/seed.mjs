// Seed the Vantelune data file with honest initial state.
//
// Creates data/state.json (default) if it is missing: the 18 agent
// missions, 3 milestones, 0 tasks, 0 cycles, empty audit chain, empty
// events, no approvals, no executed actions. If the file already exists
// it is left untouched — seeding never overwrites real state.
//
// Run: npm run seed  (or: node --import ./register.mjs scripts/seed.mjs)

import { existsSync } from "node:fs";
import { join } from "node:path";
import { createStore } from "../src/store.js";

const dataDir = process.env.VANTELUNE_DATA_DIR ?? join(process.cwd(), "data");
const statePath = join(dataDir, "state.json");

if (existsSync(statePath)) {
  console.log(`State file already exists, leaving it untouched: ${statePath}`);
} else {
  const store = createStore(dataDir);
  store.save();
  const summary = store.getEngineSummary();
  console.log(`Seeded honest initial state: ${statePath}`);
  console.log(`  agents: ${summary.agents.total} (${summary.agents.executing} executing / ${summary.agents.blocked} blocked)`);
  console.log(`  tasks: ${summary.tasks.total} (0 completed), cycles: ${summary.cycles}`);
  console.log(`  milestones: ${summary.milestones.total}, test runs: ${summary.testRuns}`);
  console.log("  Vantelune Core foundation (195 tests / 41 tasks / 6 cycles) is provenance only — not Vantelune accomplishments.");
}
