// Registers tests/loader.mjs for the test run (see loader.mjs).
// Loaded via `node --test --import ./tests/register.mjs`.
import { register } from "node:module";

register("./loader.mjs", import.meta.url);
