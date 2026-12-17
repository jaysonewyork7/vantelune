// Registers loader.mjs for the run (server and tests alike).
// Loaded via `node --import ./register.mjs`.
import { register } from "node:module";

register("./loader.mjs", import.meta.url);
