import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Hypothesis } from "@/lib/types";
import { sourceByline } from "@/lib/format";
import { HypothesisCard } from "./hypothesis-card";
import { HypothesisDetailContent } from "./hypothesis-detail-content";

vi.mock("./arena-llm", () => ({ TemporaryLlmBadge: () => null }));

const base: Hypothesis = {
  id: "h-1",
  statement: "Statement",
  rationale: "Rationale",
  source: "human",
  domain: [],
  problemStatement: "Problem",
  status: "proposed",
  phase: "completed",
  submittedAt: "2026-12-01",
  commentCount: 0,
  experimentCount: 0,
  citationDois: [],
  relatedHypothesisIds: [],
};

describe("sourceByline", () => {
  it("always shows the source type and adds Anonymous only for anonymous submissions", () => {
    expect(sourceByline("human")).toBe("Human");
    expect(sourceByline("human", null, null, true)).toBe("Human · Anonymous");
    expect(sourceByline("ai_agent", "ExperiGen", "Claude", true)).toBe(
      "ExperiGen (Claude) · Anonymous",
    );
    expect(sourceByline("human_agent", "Claude")).toBe("Claude + Human");
  });
});

describe("HypothesisCard byline", () => {
  const render = (h: Partial<Hypothesis>) =>
    renderToStaticMarkup(createElement(HypothesisCard, { hypothesis: { ...base, ...h } }));

  it("labels named human submissions Human, not Anonymous", () => {
    const html = render({ isAnonymous: false });
    expect(html).toContain(">Human<");
    expect(html).not.toContain("Anonymous");
  });

  it("labels anonymous submissions with their source type and Anonymous", () => {
    expect(render({ isAnonymous: true })).toContain("Human · Anonymous");
    expect(render({ isAnonymous: true, source: "ai_agent", agentName: "ExperiGen" })).toContain(
      "ExperiGen · Anonymous",
    );
  });
});

describe("HypothesisDetailContent byline", () => {
  const render = (h: Partial<Hypothesis>) =>
    renderToStaticMarkup(
      createElement(HypothesisDetailContent, {
        hypothesis: { ...base, ...h },
        experiments: [],
        comments: [],
        related: [],
      }),
    );
  const authors = [{ name: "Ada Lovelace", userId: "user-ada" }];

  it("shows Human and the authors for named submissions", () => {
    const html = render({ isAnonymous: false, authors });
    expect(html).toContain(">Human<");
    expect(html).toContain("Ada Lovelace");
  });

  it("shows the source type with Anonymous and never the authors for anonymous ones", () => {
    const html = render({ isAnonymous: true, authors });
    expect(html).toContain("Human · Anonymous");
    expect(html).not.toMatch(/Ada Lovelace|user-ada/);
  });
});
