import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/d1";
import type { getDB } from "@/db";
import * as schema from "@/db/schema";

type SQLiteValue = string | number | bigint | null | Uint8Array;
interface SQLiteConnection {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    all(...params: SQLiteValue[]): Record<string, SQLiteValue>[];
  };
}

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => SQLiteConnection;
};

const MIGRATIONS = new URL("../drizzle/migrations/", import.meta.url);

/**
 * In-memory SQLite behind a minimal D1 client, built from the real
 * migrations so primary keys, unique indexes and foreign keys match
 * production. Like D1, rows come back keyed by column name and a batch is
 * one transaction.
 */
export function createTestD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const statement of readFileSync(new URL(file, MIGRATIONS), "utf8").split(
      "--> statement-breakpoint",
    )) {
      if (statement.trim()) sqlite.exec(statement);
    }
  }

  const queries: string[] = [];
  const roundTrips: number[] = [];

  class Statement {
    constructor(
      readonly sql: string,
      readonly params: SQLiteValue[] = [],
    ) {}
    bind(...params: SQLiteValue[]) {
      return new Statement(this.sql, params);
    }
    execute() {
      queries.push(this.sql);
      return { results: sqlite.prepare(this.sql).all(...this.params), success: true, meta: {} };
    }
    async all() {
      roundTrips.push(1);
      return this.execute();
    }
    async run() {
      return this.all();
    }
    async raw() {
      return (await this.all()).results.map((row) => Object.values(row));
    }
    async first() {
      return (await this.all()).results[0] ?? null;
    }
  }

  const client = {
    prepare: (sql: string) => new Statement(sql),
    async batch(statements: Statement[]) {
      roundTrips.push(statements.length);
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };

  const db = drizzle(client as unknown as D1Database, { schema }) as ReturnType<typeof getDB>;
  return {
    db,
    sqlite,
    queries,
    /** One entry per D1 round trip (the number of statements it carried). */
    roundTrips,
    rows: (sql: string) => sqlite.prepare(sql).all(),
    close: () => sqlite.close(),
  };
}

export type TestD1 = ReturnType<typeof createTestD1>;

export function seedHypothesis(
  d1: TestD1,
  id: string,
  overrides: Partial<typeof schema.hypotheses.$inferInsert> = {},
) {
  const query = d1.db
    .insert(schema.hypotheses)
    .values({
      id,
      statement: `Statement ${id}`,
      rationale: "Reason",
      source: "human",
      domains: ["persuasion"],
      problemStatement: "Question one",
      status: "proposed",
      phase: "live",
      submittedAt: 1_000,
      citationDois: [],
      relatedHypothesisIds: [],
      createdAt: 1_000,
      updatedAt: 1_000,
      ...overrides,
    })
    .toSQL();
  d1.sqlite.prepare(query.sql).all(...(query.params as SQLiteValue[]));
}
