// ESM loader for tests only (not shipped, not part of the Worker bundle).
//
// Node's built-in TypeScript type-stripping resolves explicit ".ts"
// specifiers, but the source uses the standard ESM ".js" specifiers
// (required by the Workers/esbuild toolchain: "./foo.js" -> "./foo.ts"
// at build time). This loader maps a relative "./foo.js" specifier to
// "./foo.ts" on disk when that file exists, so tests can import the real
// src/*.ts modules under plain Node. All other specifiers pass through.

import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export async function resolve(specifier, context, nextResolve) {
  if (
    typeof specifier === "string" &&
    specifier.endsWith(".js") &&
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL
  ) {
    try {
      const url = new URL(specifier, context.parentURL);
      const tsPath = fileURLToPath(url).replace(/\.js$/, ".ts");
      if (existsSync(tsPath)) {
        return { url: pathToFileURL(tsPath).href, shortCircuit: true };
      }
    } catch {
      // Fall through to the default resolver.
    }
  }
  return nextResolve(specifier, context);
}
