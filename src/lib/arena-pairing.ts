import { and, eq, or, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { hypotheses } from "@/db/schema";
import { BASE_RATING, winProbability } from "@/lib/arena-ranking";

type DB = ReturnType<typeof getDB>;

export interface ArenaFilters {
  domains?: string[];
}

/** Candidate hypothesis for pairing. `group` indexes its question and domain. */
export interface PoolEntry {
  id: string;
  group: number;
  rating: number | null;
  battles: number;
}

/** Display fields cached alongside the pool so serving a matchup needs no second hypotheses query. */
export interface ArenaHypothesisCard {
  id: string;
  statement: string;
  domain: string[];
  problemStatement: string;
  arenaElo: number | null;
  winRate: number | null;
  arenaTotal: number | null;
  source: string;
  agentName: string | null;
}

export interface ArenaPoolData {
  entries: PoolEntry[];
  hypotheses: Record<string, ArenaHypothesisCard>;
}

/** Share of opponents drawn uniformly so no pair is starved of votes. */
const EXPLORATION = 0.1;

/**
 * Live hypotheses that share a question and domain with at least one other,
 * together with their card display fields so serving a matchup avoids a
 * second query against `hypotheses`.
 */
export async function loadArenaPoolData(
  db: DB,
  filters: ArenaFilters = {},
): Promise<ArenaPoolData> {
  const conditions = [eq(hypotheses.phase, "live")];
  if (filters.domains?.length) {
    conditions.push(
      or(
        ...filters.domains.map(
          (domain) =>
            sql`exists (select 1 from json_each(${hypotheses.domains}) where value = ${domain})`,
        ),
      )!,
    );
  }
  const rows = await db
    .select({
      id: hypotheses.id,
      statement: hypotheses.statement,
      domains: hypotheses.domains,
      problemStatement: hypotheses.problemStatement,
      rating: hypotheses.arenaElo,
      winRate: hypotheses.winRate,
      battles: hypotheses.arenaTotal,
      source: hypotheses.source,
      agentName: hypotheses.agentName,
    })
    .from(hypotheses)
    .where(and(...conditions));

  const groups = new Map<string, number>();
  const sizes: number[] = [];
  const selected = new Set(filters.domains);
  const byId = new Map<string, ArenaHypothesisCard>();
  const pool = rows.flatMap((row) => {
    byId.set(row.id, {
      id: row.id,
      statement: row.statement,
      domain: row.domains,
      problemStatement: row.problemStatement,
      arenaElo: row.rating,
      winRate: row.winRate,
      arenaTotal: row.battles,
      source: row.source,
      agentName: row.agentName,
    });
    return [...new Set(row.domains)]
      .filter((domain) => selected.size === 0 || selected.has(domain))
      .map((domain) => {
        const key = JSON.stringify([row.problemStatement, domain]);
        let group = groups.get(key);
        if (group === undefined) {
          group = sizes.length;
          groups.set(key, group);
          sizes.push(0);
        }
        sizes[group]++;
        return { id: row.id, group, rating: row.rating, battles: row.battles ?? 0 };
      });
  });
  const entries = pool.filter((entry) => sizes[entry.group] > 1);
  const details: Record<string, ArenaHypothesisCard> = {};
  for (const entry of entries) {
    if (!(entry.id in details)) {
      const card = byId.get(entry.id);
      if (card) details[entry.id] = card;
    }
  }
  return { entries, hypotheses: details };
}

export async function loadArenaPool(db: DB, filters: ArenaFilters = {}): Promise<PoolEntry[]> {
  return (await loadArenaPoolData(db, filters)).entries;
}

/** Uncertainty proxy: a rating's variance shrinks roughly as 1 / battles. */
const uncertainty = (entry: PoolEntry) => 1 / (1 + entry.battles);

function weightedPick<T>(items: T[], weight: (item: T) => number, random: () => number): T {
  let total = 0;
  for (const item of items) total += weight(item);
  let target = random() * total;
  for (const item of items) {
    target -= weight(item);
    if (target < 0) return item;
  }
  return items[items.length - 1];
}

/**
 * Draws up to `count` distinct pairs, most informative first, each oriented
 * at random so neither side gets a position advantage. Anchors favour
 * hypotheses with few votes; opponents favour close ratings (p(1-p) is the
 * Fisher information of one comparison) weighted by the pair's combined
 * uncertainty, as in Chatbot Arena's active sampling.
 */
export function samplePairs(
  pool: PoolEntry[],
  count: number,
  random: () => number = Math.random,
): [PoolEntry, PoolEntry][] {
  const byGroup = new Map<number, PoolEntry[]>();
  for (const entry of pool) {
    const members = byGroup.get(entry.group);
    if (members) members.push(entry);
    else byGroup.set(entry.group, [entry]);
  }
  const eligible = pool.filter((entry) => (byGroup.get(entry.group)?.length ?? 0) > 1);
  if (eligible.length === 0) return [];

  const pairs: [PoolEntry, PoolEntry][] = [];
  const seen = new Set<string>();
  for (let attempt = 0; attempt < count * 4 && pairs.length < count; attempt++) {
    const anchor = weightedPick(eligible, (e) => Math.sqrt(uncertainty(e)), random);
    const rivals = byGroup.get(anchor.group)!.filter((e) => e.id !== anchor.id);
    const anchorRating = anchor.rating ?? BASE_RATING;
    const opponent =
      random() < EXPLORATION
        ? rivals[Math.floor(random() * rivals.length)]
        : weightedPick(
            rivals,
            (e) => {
              const p = winProbability(anchorRating, e.rating ?? BASE_RATING);
              return p * (1 - p) * (uncertainty(anchor) + uncertainty(e));
            },
            random,
          );
    const key =
      anchor.id < opponent.id ? `${anchor.id}\n${opponent.id}` : `${opponent.id}\n${anchor.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(random() < 0.5 ? [anchor, opponent] : [opponent, anchor]);
  }
  return pairs;
}

const NEW_PAIR_PREFIX = "pair:";
const REVERSED_SUFFIX = "#r";

/**
 * ID for a pair with no matchup row yet. The row is created by the first
 * vote, so serving a pair costs no writes. Canonical (sorted) so concurrent
 * first votes land on the same row. encodeURIComponent never emits ":" or
 * "#", which keeps parsing unambiguous.
 */
export function newPairId(x: string, y: string): string {
  const [a, b] = x < y ? [x, y] : [y, x];
  return `${NEW_PAIR_PREFIX}${encodeURIComponent(a)}:${encodeURIComponent(b)}`;
}

export function parseNewPairId(id: string): [string, string] | null {
  if (!id.startsWith(NEW_PAIR_PREFIX)) return null;
  const parts = id.slice(NEW_PAIR_PREFIX.length).split(":");
  if (parts.length !== 2) return null;
  try {
    const [a, b] = parts.map(decodeURIComponent);
    return a && b && a < b && newPairId(a, b) === id ? [a, b] : null;
  } catch {
    return null;
  }
}

/** Matchup IDs sent to clients carry whether A/B are shown swapped. */
export function presentMatchupId(baseId: string, reversed: boolean): string {
  return reversed ? `${baseId}${REVERSED_SUFFIX}` : baseId;
}

export function parsePresentedMatchupId(id: string): { baseId: string; reversed: boolean } {
  return id.endsWith(REVERSED_SUFFIX)
    ? { baseId: id.slice(0, -REVERSED_SUFFIX.length), reversed: true }
    : { baseId: id, reversed: false };
}

/** One voter per account, or per hashed IP when signed out. */
export async function arenaVoter(
  request: Request,
): Promise<{ userId: string; ipHash: null } | { userId: null; ipHash: string }> {
  const { getSession } = await import("@/lib/auth");
  const user = await getSession(request, { allowEvent: true });
  if (user) return { userId: user.id, ipHash: null };

  const ip =
    request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ip + "-openexperiments-salt"),
  );
  const ipHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return { userId: null, ipHash };
}
