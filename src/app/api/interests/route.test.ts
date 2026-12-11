import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/d1";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { getDB } from "@/db";
import * as schema from "@/db/schema";
import { GET, PUT } from "./route";
import { GET as forYou } from "../hypotheses/for-you/route";

vi.mock("@/db", () => ({ getDB: vi.fn() }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: vi.fn((_key: string, _ttl: number, loader: () => Promise<unknown>) => loader()),
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { write: {} },
}));
const auth = vi.hoisted(() => ({ viewer: null as { id: string } | null }));
vi.mock("@/lib/auth", () => ({
  getSession: async () => auth.viewer,
  requireSession: (viewer: unknown) =>
    viewer ? undefined : Response.json({ error: "Unauthorized" }, { status: 401 }),
}));

type SQLiteValue = string | number | bigint | null | Uint8Array;
interface SQLiteConnection {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    all(...params: SQLiteValue[]): Record<string, SQLiteValue>[];
    run(...params: SQLiteValue[]): unknown;
  };
}

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => SQLiteConnection;
};

let sqlite: SQLiteConnection;
let db: ReturnType<typeof getDB>;

class PreparedStatement {
  constructor(
    private readonly sql: string,
    private readonly params: SQLiteValue[] = [],
  ) {}
  bind(...params: SQLiteValue[]) {
    return new PreparedStatement(this.sql, params);
  }
  execute() {
    if (!/^\s*(select|with)/i.test(this.sql)) {
      sqlite.prepare(this.sql).run(...this.params);
      return { results: [], success: true, meta: {} };
    }
    return { results: sqlite.prepare(this.sql).all(...this.params), success: true, meta: {} };
  }
  async all() {
    return this.execute();
  }
  async run() {
    return this.execute();
  }
  async raw() {
    return this.execute().results.map((row) => Object.values(row));
  }
}

const NOW = Math.floor(Date.now() / 1000);

function insert(query: { toSQL(): { sql: string; params: unknown[] } }) {
  const { sql, params } = query.toSQL();
  sqlite.prepare(sql).run(...(params as SQLiteValue[]));
}

function seedHypothesis(id: string, domains: string[], ageDays: number) {
  insert(
    db.insert(schema.hypotheses).values({
      id,
      statement: `Statement ${id}`,
      rationale: "Reason",
      source: "human",
      domains,
      problemStatement: "Question",
      status: "proposed",
      phase: "live",
      submittedAt: NOW - ageDays * 86_400,
      citationDois: [],
      relatedHypothesisIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    }),
  );
}

function put(body: unknown) {
  return PUT(
    new Request("https://example.test/api/interests", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  auth.viewer = null;
  sqlite = new DatabaseSync(":memory:");
  for (const table of [
    schema.users,
    schema.topics,
    schema.userInterests,
    schema.topicSuggestions,
    schema.hypotheses,
    schema.problemStatements,
    schema.stars,
    schema.comments,
    schema.experiments,
    schema.arenaMatchups,
    schema.arenaVotes,
  ]) {
    const config = getTableConfig(table);
    sqlite.exec(
      `CREATE TABLE "${config.name}" (${config.columns
        .map((column) => `"${column.name}" ${column.getSQLType()}`)
        .join(", ")})`,
    );
  }
  const client = {
    prepare: (sql: string) => new PreparedStatement(sql),
    batch: async (statements: PreparedStatement[]) => statements.map((s) => s.execute()),
  };
  db = drizzle(client as unknown as D1Database, { schema });
  vi.mocked(getDB).mockReturnValue(db);

  insert(db.insert(schema.users).values({ id: "u1", name: "Ada", createdAt: 0, updatedAt: 0 }));
  insert(
    db.insert(schema.topics).values([
      {
        slug: "humor",
        label: "Humor",
        description: "Jokes",
        aliases: ["comedy"],
        sortOrder: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        slug: "policy",
        label: "Policy",
        description: "Civic",
        aliases: [],
        sortOrder: 1,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        slug: "retired",
        label: "Retired",
        description: "Gone",
        aliases: [],
        status: "retired",
        createdAt: 0,
        updatedAt: 0,
      },
    ]),
  );
});

afterEach(() => sqlite.close());

describe("interests API", () => {
  it("requires a session", async () => {
    expect((await GET(new Request("https://example.test/api/interests"))).status).toBe(401);
    expect((await put({ topics: ["humor"] })).status).toBe(401);
  });

  it("rejects agent bearer tokens on writes", async () => {
    auth.viewer = { id: "u1" };
    const response = await PUT(
      new Request("https://example.test/api/interests", {
        method: "PUT",
        headers: { Authorization: "Bearer oe_test", "Content-Type": "application/json" },
        body: JSON.stringify({ topics: ["humor"], intents: [], source: "profile" }),
      }),
    );
    expect(response.status).toBe(403);
  });

  it("rejects topics outside the active vocabulary", async () => {
    auth.viewer = { id: "u1" };
    const response = await put({ topics: ["retired"] });
    expect(response.status).toBe(400);
  });

  it("replaces interests, maps free text, and queues unmatched suggestions", async () => {
    auth.viewer = { id: "u1" };
    await put({ topics: ["policy"], source: "onboarding" });

    const response = await put({
      topics: [],
      intents: ["review", "data"],
      freeText: "comedy, AI ethics",
      source: "profile",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = (await response.json()) as {
      data: { topics: { slug: string; source: string }[]; intents: string[] };
      matchedFromText: string[];
      suggested: string[];
    };
    expect(body.data.topics).toEqual([
      expect.objectContaining({ slug: "humor", source: "profile" }),
    ]);
    expect(body.data.intents).toEqual(["review", "data"]);
    expect(body.matchedFromText).toEqual(["humor"]);
    expect(body.suggested).toEqual(["AI ethics"]);
    expect(sqlite.prepare("SELECT normalized FROM topic_suggestions").all()).toEqual([
      { normalized: "ai ethics" },
    ]);
  });
});

describe("for-you feed", () => {
  it("is private and boosts the viewer's topics with reasons", async () => {
    seedHypothesis("fresh-policy", ["policy"], 0);
    seedHypothesis("older-humor", ["humor"], 10);
    auth.viewer = { id: "u1" };
    await put({ topics: ["humor"] });

    const response = await forYou(new Request("https://example.test/api/hypotheses/for-you"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = (await response.json()) as {
      data: { id: string; reasons: { slug: string; via: string }[] }[];
      total: number;
      personalized: boolean;
    };
    expect(body.personalized).toBe(true);
    expect(body.total).toBe(2);
    expect(body.data.map((h) => h.id)).toEqual(["older-humor", "fresh-policy"]);
    expect(body.data[0].reasons).toEqual([{ slug: "humor", via: "interest" }]);
  });

  it("reports an unpersonalized feed for a user with no signal", async () => {
    seedHypothesis("h1", ["policy"], 0);
    auth.viewer = { id: "u1" };
    const response = await forYou(new Request("https://example.test/api/hypotheses/for-you"));
    const body = (await response.json()) as { personalized: boolean; data: unknown[] };
    expect(body.personalized).toBe(false);
    expect(body.data).toHaveLength(1);
  });

  it("requires a session", async () => {
    const response = await forYou(new Request("https://example.test/api/hypotheses/for-you"));
    expect(response.status).toBe(401);
  });
});
