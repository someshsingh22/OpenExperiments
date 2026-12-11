import { getRequestContext } from "@cloudflare/next-on-pages";
import { and, eq, gt, isNotNull, lte, or, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { arenaMatchups, hypotheses, rateLimits } from "@/db/schema";
import { invalidateCached } from "@/lib/edge-cache";
import { exploreDataKey } from "@/lib/feed-blend";

type DB = ReturnType<typeof getDB>;

/** Rating of an unrated hypothesis, and of the prior's reference opponent. */
export const BASE_RATING = 1000;
/** Elo-style scale: a 400-point gap means 10:1 odds of winning. */
const SCALE = 400 / Math.LN10;
/**
 * Every hypothesis gets this many virtual wins and losses against a
 * BASE_RATING reference. It keeps the fit finite for unbeaten or
 * disconnected hypotheses and shrinks ratings backed by few votes.
 */
const PRIOR_GAMES = 1;

/** rate_limits row used as the refit throttle and dirty marker. */
export const REFIT_KEY = "arena:refit";
/** Minimum seconds between full refits; votes in between are batched. */
export const REFIT_INTERVAL_SECONDS = 30;

const WRITE_CHUNK = 50;

export interface PairResult {
  a: string;
  b: string;
  winsA: number;
  winsB: number;
  ties: number;
}

/** Probability that a hypothesis rated `rating` beats one rated `opponent`. */
export function winProbability(rating: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - rating) / 400));
}

/**
 * Bradley–Terry maximum a posteriori fit using Hunter's (2004) MM algorithm.
 * Ties count as half a win for each side. Runs in O(iterations × pairs) over
 * typed arrays; warm-starting from the previous ratings keeps the iteration
 * count small. Returns unrounded ratings on the Elo scale.
 */
export function fitBradleyTerry(
  results: PairResult[],
  initial: ReadonlyMap<string, number> = new Map(),
  { tolerance = 1e-4, maxIterations = 1000 } = {},
): Map<string, number> {
  const index = new Map<string, number>();
  const ids: string[] = [];
  const indexOf = (id: string) => {
    let i = index.get(id);
    if (i === undefined) {
      i = ids.length;
      index.set(id, i);
      ids.push(id);
    }
    return i;
  };

  const edges = results.filter((r) => r.a !== r.b && r.winsA + r.winsB + r.ties > 0);
  const from = new Int32Array(edges.length);
  const to = new Int32Array(edges.length);
  const games = new Float64Array(edges.length);
  for (let e = 0; e < edges.length; e++) {
    from[e] = indexOf(edges[e].a);
    to[e] = indexOf(edges[e].b);
    games[e] = edges[e].winsA + edges[e].winsB + edges[e].ties;
  }

  const n = ids.length;
  const wins = new Float64Array(n).fill(PRIOR_GAMES);
  for (let e = 0; e < edges.length; e++) {
    wins[from[e]] += edges[e].winsA + edges[e].ties / 2;
    wins[to[e]] += edges[e].winsB + edges[e].ties / 2;
  }

  let strength = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    strength[i] = Math.exp(((initial.get(ids[i]) ?? BASE_RATING) - BASE_RATING) / SCALE);
  }

  const logTolerance = tolerance / SCALE;
  const denominator = new Float64Array(n);
  let next = new Float64Array(n);
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    for (let i = 0; i < n; i++) denominator[i] = (2 * PRIOR_GAMES) / (strength[i] + 1);
    for (let e = 0; e < edges.length; e++) {
      const share = games[e] / (strength[from[e]] + strength[to[e]]);
      denominator[from[e]] += share;
      denominator[to[e]] += share;
    }
    let maxChange = 0;
    for (let i = 0; i < n; i++) {
      next[i] = wins[i] / denominator[i];
      maxChange = Math.max(maxChange, Math.abs(Math.log(next[i] / strength[i])));
    }
    [strength, next] = [next, strength];
    if (maxChange < logTolerance) break;
  }

  return new Map(ids.map((id, i) => [id, BASE_RATING + SCALE * Math.log(strength[i])]));
}

interface ArenaStats {
  arenaElo: number | null;
  arenaWins: number | null;
  arenaTotal: number | null;
  winRate: number | null;
}

/**
 * Refits every rating from the aggregated pair counters and writes back only
 * the hypotheses whose stored values changed. Two reads in one round trip,
 * then chunked batched updates. Returns the IDs that changed.
 */
export async function refreshArenaRatings(db: DB): Promise<string[]> {
  const [pairs, rated] = await db.batch([
    db
      .select({
        a: arenaMatchups.hypothesisAId,
        b: arenaMatchups.hypothesisBId,
        winsA: arenaMatchups.votesA,
        winsB: arenaMatchups.votesB,
        ties: arenaMatchups.votesTie,
      })
      .from(arenaMatchups)
      .where(gt(arenaMatchups.totalVotes, 0)),
    db
      .select({
        id: hypotheses.id,
        arenaElo: hypotheses.arenaElo,
        arenaWins: hypotheses.arenaWins,
        arenaTotal: hypotheses.arenaTotal,
        winRate: hypotheses.winRate,
      })
      .from(hypotheses)
      .where(or(isNotNull(hypotheses.arenaElo), gt(hypotheses.arenaTotal, 0))),
  ]);

  const current = new Map<string, ArenaStats>(rated.map((row) => [row.id, row]));
  const initial = new Map<string, number>();
  for (const row of rated) if (row.arenaElo !== null) initial.set(row.id, row.arenaElo);

  const ratings = fitBradleyTerry(pairs, initial);

  const tally = new Map<string, { wins: number; ties: number; total: number }>();
  const add = (id: string, wins: number, ties: number, total: number) => {
    const t = tally.get(id) ?? { wins: 0, ties: 0, total: 0 };
    t.wins += wins;
    t.ties += ties;
    t.total += total;
    tally.set(id, t);
  };
  for (const p of pairs) {
    const total = p.winsA + p.winsB + p.ties;
    if (total === 0) continue;
    add(p.a, p.winsA, p.ties, total);
    add(p.b, p.winsB, p.ties, total);
  }

  const updates: { id: string; next: ArenaStats }[] = [];
  for (const [id, rating] of ratings) {
    const t = tally.get(id)!;
    const next: ArenaStats = {
      arenaElo: Math.round(rating),
      arenaWins: t.wins,
      arenaTotal: t.total,
      winRate: Math.round(((t.wins + 0.5 * t.ties) / t.total) * 100),
    };
    const prev = current.get(id);
    if (
      !prev ||
      prev.arenaElo !== next.arenaElo ||
      prev.arenaWins !== next.arenaWins ||
      prev.arenaTotal !== next.arenaTotal ||
      prev.winRate !== next.winRate
    ) {
      updates.push({ id, next });
    }
  }

  for (let i = 0; i < updates.length; i += WRITE_CHUNK) {
    const [first, ...rest] = updates
      .slice(i, i + WRITE_CHUNK)
      .map(({ id, next }) => db.update(hypotheses).set(next).where(eq(hypotheses.id, id)));
    await db.batch([first, ...rest]);
  }

  return updates.map((u) => u.id);
}

/**
 * Upsert for the vote batch: claims the refit when one is due, otherwise
 * counts the vote as pending. Claimed iff the returned row is
 * `{ windowStart: now, count: 0 }` (see `claimedRefit`).
 */
export function recordVoteForRefit(db: DB, now: number) {
  const due = sql`${rateLimits.windowStart} <= ${now - REFIT_INTERVAL_SECONDS}`;
  return db
    .insert(rateLimits)
    .values({ key: REFIT_KEY, windowStart: now, count: 0 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        windowStart: sql`CASE WHEN ${due} THEN ${now} ELSE ${rateLimits.windowStart} END`,
        count: sql`CASE WHEN ${due} THEN 0 ELSE ${rateLimits.count} + 1 END`,
      },
    })
    .returning({ windowStart: rateLimits.windowStart, count: rateLimits.count });
}

export function claimedRefit(
  row: { windowStart: number; count: number } | undefined,
  now: number,
): boolean {
  return row?.windowStart === now && row.count === 0;
}

/** True when pending votes are waiting and the throttle window has passed. */
export function refitDue(
  marker: { windowStart: number; count: number } | undefined,
  now: number,
): boolean {
  // A missing marker (never refit, or swept by the rate-limit cleanup) is due.
  return !marker || (marker.count > 0 && marker.windowStart <= now - REFIT_INTERVAL_SECONDS);
}

/** Atomically claims a due refit; only one concurrent caller wins. */
export async function claimRefitIfDue(db: DB, now: number): Promise<boolean> {
  const rows = await db
    .insert(rateLimits)
    .values({ key: REFIT_KEY, windowStart: now, count: 0 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: { windowStart: now, count: 0 },
      setWhere: and(
        gt(rateLimits.count, 0),
        lte(rateLimits.windowStart, now - REFIT_INTERVAL_SECONDS),
      ),
    })
    .returning({ key: rateLimits.key });
  return rows.length > 0;
}

/** Runs a claimed refit, restoring the dirty marker if it fails. */
export async function runClaimedRefit(db: DB): Promise<void> {
  try {
    const changed = await refreshArenaRatings(db);
    if (changed.length > 0) {
      await Promise.all([
        invalidateCached("home:data"),
        invalidateCached(exploreDataKey()),
        invalidateCached("arena:rankings:v1"),
        ...changed.map((id) => invalidateCached(`hypothesis:${id}`)),
      ]);
    }
  } catch (error) {
    console.error("Arena rating refit failed", error);
    await db
      .update(rateLimits)
      .set({ count: sql`${rateLimits.count} + 1` })
      .where(eq(rateLimits.key, REFIT_KEY))
      .catch(() => {});
  }
}

/** Keeps `task` alive after the response is sent; awaits it outside Pages. */
export async function inBackground(task: () => Promise<void>): Promise<void> {
  let ctx: { waitUntil(promise: Promise<unknown>): void } | undefined;
  try {
    ctx = getRequestContext().ctx;
  } catch {
    ctx = undefined;
  }
  if (ctx) ctx.waitUntil(task());
  else await task();
}
