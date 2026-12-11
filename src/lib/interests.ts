import type { getDB } from "@/db";
import {
  comments,
  hypotheses,
  problemStatements,
  stars,
  topicSuggestions,
  topics,
  userInterests,
  users,
} from "@/db/schema";
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { cachedQuery } from "@/lib/edge-cache";
import { implicitWeights, type ActivityEvent, type InterestProfile } from "@/lib/personalization";
import {
  INTEREST_SOURCES,
  MAX_FREE_TEXT_LENGTH,
  MAX_INTERESTS,
  MAX_SUGGESTIONS_PER_SAVE,
  RESEARCH_INTENTS,
  matchFreeText,
  normalizeTerm,
  type InterestSource,
  type ResearchIntent,
  type Topic,
} from "@/lib/topics";

type DB = ReturnType<typeof getDB>;

const DAY_SECONDS = 86_400;
// Activity older than this barely moves the decayed weights; skip it.
const ACTIVITY_WINDOW_DAYS = 365;
const ACTIVITY_ROWS_PER_KIND = 200;

/** Active vocabulary with a concrete example question and catalog size per topic. */
export async function loadActiveTopics(db: DB): Promise<Topic[]> {
  const [topicRows, psRows] = await db.batch([
    db
      .select({
        slug: topics.slug,
        label: topics.label,
        description: topics.description,
        aliases: topics.aliases,
      })
      .from(topics)
      .where(eq(topics.status, "active"))
      .orderBy(asc(topics.sortOrder), asc(topics.slug)),
    db
      .select({
        domain: problemStatements.domain,
        question: problemStatements.question,
        hypothesisCount: problemStatements.hypothesisCount,
      })
      .from(problemStatements)
      .orderBy(desc(problemStatements.hypothesisCount), asc(problemStatements.question)),
  ]);

  const stats = new Map<string, { exampleQuestion: string; hypothesisCount: number }>();
  for (const ps of psRows) {
    const entry = stats.get(ps.domain);
    if (entry) entry.hypothesisCount += ps.hypothesisCount;
    // Rows arrive busiest-first, so the first one seen is the example.
    else
      stats.set(ps.domain, { exampleQuestion: ps.question, hypothesisCount: ps.hypothesisCount });
  }

  return topicRows.map((topic) => ({
    ...topic,
    aliases: topic.aliases ?? [],
    exampleQuestion: stats.get(topic.slug)?.exampleQuestion,
    hypothesisCount: stats.get(topic.slug)?.hypothesisCount ?? 0,
  }));
}

export const ACTIVE_TOPICS_CACHE_KEY = "topics:active:v1";

/** Edge-cached active vocabulary (1-hour TTL). */
export async function loadCachedActiveTopics(db: DB): Promise<Topic[]> {
  return cachedQuery(ACTIVE_TOPICS_CACHE_KEY, 3600, () => loadActiveTopics(db));
}

export interface UserInterestState {
  topics: { slug: string; label: string; source: string; weight: number }[];
  intents: ResearchIntent[];
}

export async function loadUserInterests(db: DB, userId: string): Promise<UserInterestState> {
  const [rows, [user]] = await db.batch([
    db
      .select({
        slug: userInterests.topicSlug,
        label: topics.label,
        source: userInterests.source,
        weight: userInterests.weight,
      })
      .from(userInterests)
      .innerJoin(topics, eq(userInterests.topicSlug, topics.slug))
      .where(and(eq(userInterests.userId, userId), eq(topics.status, "active")))
      .orderBy(asc(topics.sortOrder), asc(topics.slug)),
    db
      .select({ researchIntents: users.researchIntents })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1),
  ]);
  const known = new Set<string>(RESEARCH_INTENTS.map((intent) => intent.value));
  return {
    topics: rows,
    intents: (user?.researchIntents ?? []).filter((v): v is ResearchIntent => known.has(v)),
  };
}

/** Explicit picks plus implicit weights decayed from the user's recent activity. */
export async function loadInterestProfile(
  db: DB,
  userId: string,
  now: number,
): Promise<InterestProfile> {
  const since = now - ACTIVITY_WINDOW_DAYS * DAY_SECONDS;
  const [explicitRows, submitted, starred, commented] = await db.batch([
    db
      .select({ slug: userInterests.topicSlug, weight: userInterests.weight })
      .from(userInterests)
      .innerJoin(topics, eq(userInterests.topicSlug, topics.slug))
      .where(and(eq(userInterests.userId, userId), eq(topics.status, "active"))),
    db
      .select({ domains: hypotheses.domains, at: hypotheses.submittedAt })
      .from(hypotheses)
      .where(and(eq(hypotheses.submittedBy, userId), gt(hypotheses.submittedAt, since)))
      .orderBy(desc(hypotheses.submittedAt))
      .limit(ACTIVITY_ROWS_PER_KIND),
    db
      .select({ domains: hypotheses.domains, at: stars.createdAt })
      .from(stars)
      .innerJoin(hypotheses, eq(stars.hypothesisId, hypotheses.id))
      .where(and(eq(stars.userId, userId), gt(stars.createdAt, since)))
      .orderBy(desc(stars.createdAt))
      .limit(ACTIVITY_ROWS_PER_KIND),
    db
      .select({ domains: hypotheses.domains, at: sql<number>`max(${comments.createdAt})` })
      .from(comments)
      .innerJoin(hypotheses, eq(comments.hypothesisId, hypotheses.id))
      .where(and(eq(comments.userId, userId), gt(comments.createdAt, since)))
      // One event per discussed hypothesis, so a long thread is not over-weighted.
      .groupBy(comments.hypothesisId)
      .orderBy(desc(sql`max(${comments.createdAt})`))
      .limit(ACTIVITY_ROWS_PER_KIND),
  ]);

  const events: ActivityEvent[] = [
    ...submitted.map((r) => ({ kind: "submission" as const, domains: r.domains, at: r.at })),
    ...starred.map((r) => ({ kind: "star" as const, domains: r.domains, at: r.at })),
    ...commented.map((r) => ({ kind: "comment" as const, domains: r.domains, at: r.at })),
  ];
  return {
    explicit: new Map(explicitRows.map((r) => [r.slug, Math.min(1, Math.max(0, r.weight))])),
    implicit: implicitWeights(events, now),
  };
}

export interface InterestInput {
  topics: string[];
  intents: ResearchIntent[];
  freeText: string;
  source: InterestSource;
}

type FieldError = { field: string; message: string };

export function validateInterestInput(
  body: unknown,
): { ok: true; data: InterestInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const topicList = input.topics ?? [];
  if (!Array.isArray(topicList) || !topicList.every((t) => typeof t === "string")) {
    errors.push({ field: "topics", message: "topics must be a list of topic slugs." });
  } else if (new Set(topicList).size > MAX_INTERESTS) {
    errors.push({ field: "topics", message: `Pick at most ${MAX_INTERESTS} topics.` });
  }

  const intentList = input.intents ?? [];
  const known = new Set<string>(RESEARCH_INTENTS.map((intent) => intent.value));
  if (
    !Array.isArray(intentList) ||
    !intentList.every((v) => typeof v === "string" && known.has(v))
  ) {
    errors.push({ field: "intents", message: "intents contains an unknown value." });
  }

  const freeText = input.freeText ?? "";
  if (typeof freeText !== "string") {
    errors.push({ field: "freeText", message: "freeText must be a string." });
  } else if (freeText.length > MAX_FREE_TEXT_LENGTH) {
    errors.push({
      field: "freeText",
      message: `Keep free text under ${MAX_FREE_TEXT_LENGTH} characters.`,
    });
  }

  const source = input.source ?? "profile";
  if (typeof source !== "string" || !(INTEREST_SOURCES as readonly string[]).includes(source)) {
    errors.push({ field: "source", message: "source is not recognised." });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      topics: [...new Set(topicList as string[])],
      intents: [...new Set(intentList as ResearchIntent[])],
      freeText: (freeText as string).trim(),
      source: source as InterestSource,
    },
  };
}

export type SaveInterestsResult =
  | { ok: true; topics: string[]; matchedFromText: string[]; suggested: string[] }
  | { ok: false; errors: FieldError[] };

/**
 * Replaces the user's explicit interests. The user is the authority, so this
 * also drops rows an agent added earlier. Free text that maps onto the
 * vocabulary becomes an interest; the rest is queued as a topic suggestion.
 */
export async function saveUserInterests(
  db: DB,
  userId: string,
  input: InterestInput,
  now: number,
): Promise<SaveInterestsResult> {
  const active = await db
    .select({ slug: topics.slug, label: topics.label, aliases: topics.aliases })
    .from(topics)
    .where(eq(topics.status, "active"));
  const activeSlugs = new Set(active.map((t) => t.slug));

  const unknown = input.topics.filter((slug) => !activeSlugs.has(slug));
  if (unknown.length > 0) {
    return {
      ok: false,
      errors: [{ field: "topics", message: `Unknown topics: ${unknown.join(", ")}` }],
    };
  }

  const { matched, unmatched } = matchFreeText(
    input.freeText,
    active.map((t) => ({ ...t, aliases: t.aliases ?? [] })),
  );
  const matchedFromText = matched.filter((slug) => !input.topics.includes(slug));
  const finalTopics = [...input.topics, ...matchedFromText].slice(0, MAX_INTERESTS);
  const suggested = unmatched
    .filter((term) => term.length <= 80)
    .slice(0, MAX_SUGGESTIONS_PER_SAVE);

  // Keep the original createdAt for topics the user already had.
  const existing = await db
    .select({ slug: userInterests.topicSlug, createdAt: userInterests.createdAt })
    .from(userInterests)
    .where(eq(userInterests.userId, userId));
  const createdAtBySlug = new Map(existing.map((r) => [r.slug, r.createdAt]));

  const writes = [
    db.delete(userInterests).where(eq(userInterests.userId, userId)),
    db
      .update(users)
      .set({ researchIntents: input.intents, updatedAt: now })
      .where(eq(users.id, userId)),
  ] as const;
  const inserts = [];
  if (finalTopics.length > 0) {
    inserts.push(
      db.insert(userInterests).values(
        finalTopics.map((slug) => ({
          userId,
          topicSlug: slug,
          weight: 1,
          source: input.source,
          createdAt: createdAtBySlug.get(slug) ?? now,
          updatedAt: now,
        })),
      ),
    );
  }
  if (suggested.length > 0) {
    inserts.push(
      db
        .insert(topicSuggestions)
        .values(
          suggested.map((text) => ({
            id: crypto.randomUUID(),
            userId,
            text,
            normalized: normalizeTerm(text),
            source: input.source,
            createdAt: now,
          })),
        )
        .onConflictDoNothing(),
    );
  }
  await db.batch([...writes, ...inserts]);

  return { ok: true, topics: finalTopics, matchedFromText, suggested };
}
