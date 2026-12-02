export interface Topic {
  slug: string;
  label: string;
  description: string;
  aliases: string[];
  // Representative open question in this topic, if any, to make the choice concrete.
  exampleQuestion?: string;
  hypothesisCount: number;
}

export const RESEARCH_INTENTS = [
  { value: "propose", label: "Propose hypotheses" },
  { value: "review", label: "Vote and review ideas" },
  { value: "experiment", label: "Run experiments" },
  { value: "data", label: "Contribute datasets" },
  { value: "follow", label: "Follow the findings" },
] as const;

export type ResearchIntent = (typeof RESEARCH_INTENTS)[number]["value"];

export const INTEREST_SOURCES = ["onboarding", "profile", "agent"] as const;
export type InterestSource = (typeof INTEREST_SOURCES)[number];

export const MAX_INTERESTS = 10;
export const MAX_FREE_TEXT_LENGTH = 300;
export const MAX_SUGGESTIONS_PER_SAVE = 5;

export function normalizeTerm(term: string): string {
  return term
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Splits free text like "jokes, open source; AI ethics" into individual terms.
export function splitFreeText(text: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of text.split(/[,;\n]+/)) {
    const term = raw.trim().replace(/\s+/g, " ");
    const key = normalizeTerm(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
}

/**
 * Maps free-text terms onto the controlled vocabulary by slug, label or alias.
 * Unmatched terms are returned so they can be stored as topic suggestions.
 */
export function matchFreeText(
  text: string,
  topics: Pick<Topic, "slug" | "label" | "aliases">[],
): { matched: string[]; unmatched: string[] } {
  const lookup = new Map<string, string>();
  for (const topic of topics) {
    for (const name of [topic.slug, topic.label, ...topic.aliases]) {
      const key = normalizeTerm(name);
      if (key && !lookup.has(key)) lookup.set(key, topic.slug);
    }
  }
  const matched = new Set<string>();
  const unmatched: string[] = [];
  for (const term of splitFreeText(text)) {
    const slug = lookup.get(normalizeTerm(term));
    if (slug) matched.add(slug);
    else unmatched.push(term);
  }
  return { matched: [...matched], unmatched };
}

export function topicLabel(slug: string, topics: Pick<Topic, "slug" | "label">[]): string {
  return (
    topics.find((topic) => topic.slug === slug)?.label ??
    slug.charAt(0).toUpperCase() + slug.slice(1)
  );
}
