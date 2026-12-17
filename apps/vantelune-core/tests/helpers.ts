// Shared test helpers for Vantelune Core.
//
// MOCKS (labelled): MockD1 is a minimal in-memory stand-in for the
// Cloudflare D1Database binding, backed by Node's built-in node:sqlite
// (no network, no extra dependency). It applies the REAL migration SQL
// from migrations/0001_init.sql, so the schema under test is the shipped
// one. It implements only the D1 surface the app uses: prepare/bind/
// first/all/run/batch. It is NOT Cloudflare D1: no replication, no
// D1-specific error codes, no row-count billing.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

export function loadMigrationSql(): string {
  return readFileSync(join(ROOT, "migrations", "0001_init.sql"), "utf8");
}

type Row = Record<string, unknown>;

class MockStatement {
  readonly #db: DatabaseSync;
  readonly #sql: string;
  #params: unknown[] = [];

  constructor(db: DatabaseSync, sql: string) {
    this.#db = db;
    this.#sql = sql;
  }

  bind(...params: unknown[]): this {
    this.#params = params;
    return this;
  }

  first<T = Row>(): T | null {
    const row = this.#db.prepare(this.#sql).get(...this.#params) as Row | undefined;
    return (row ?? null) as T | null;
  }

  all<T = Row>(): { results: T[] } {
    const results = this.#db.prepare(this.#sql).all(...this.#params) as T[];
    return { results };
  }

  run(): { meta: { changes: number } } {
    const info = this.#db.prepare(this.#sql).run(...this.#params);
    return { meta: { changes: info.changes } };
  }
}

/** Minimal D1Database stand-in backed by an in-memory SQLite database. */
export class MockD1 {
  readonly #db: DatabaseSync;

  constructor() {
    this.#db = new DatabaseSync(":memory:");
    this.#db.exec(loadMigrationSql());
  }

  prepare(sql: string): MockStatement {
    return new MockStatement(this.#db, sql);
  }

  batch(statements: MockStatement[]): Array<{ meta: { changes: number } }> {
    return statements.map((s) => s.run());
  }

  /** Direct access to the underlying SQLite db (for test assertions). */
  raw(): DatabaseSync {
    return this.#db;
  }

  close(): void {
    this.#db.close();
  }
}

/** Build a minimal Worker Env for tests. */
export function mockEnv(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { DB: new MockD1(), DEMO_MODE: "false", ...overrides };
}

/** A Response-like stub for mocked fetch calls. */
export function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * Install a mock global fetch that routes by URL predicate.
 * Returns a restore function plus a list of every call seen.
 */
export function installFetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { calls: Array<{ url: string; init?: RequestInit }>; restore: () => void } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  };
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
