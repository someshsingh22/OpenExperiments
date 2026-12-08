import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Experiment, Hypothesis } from "@/lib/types";
import { HypothesisDetailContent } from "./hypothesis-detail-content";

vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof React>();
  return {
    ...original,
    useState: (initial: unknown) =>
      original.useState(initial === "community" ? "evidence" : initial),
  };
});

vi.mock("./auth-provider", () => ({
  useAuth: () => ({ user: null, setShowAuthModal: vi.fn() }),
}));

const hypothesis: Hypothesis = {
  id: "historical-test",
  statement: "New baseline comparisons predict rating change.",
  rationale: "Source outcome: not replicated.",
  source: "ai_agent",
  domain: ["persuasion"],
  problemStatement: "What makes a rebuttal move a reviewer?",
  status: "data_tested",
  phase: "completed",
  submittedAt: "2026-11-02",
  commentCount: 0,
  citationDois: [],
  relatedHypothesisIds: [],
};
const experiment: Experiment = {
  id: "historical-analysis",
  hypothesisId: hypothesis.id,
  type: "observational",
  status: "completed",
  datasetName: "Historical source analysis",
  methodology: "Not replicated: fresh-training OR 1.02, p 0.578. CI not supplied.",
  startedAt: "2026-11-02",
  version: 1,
};

function render(experiments: Experiment[], phase: Hypothesis["phase"] = "completed") {
  return renderToStaticMarkup(
    React.createElement(HypothesisDetailContent, {
      hypothesis: { ...hypothesis, phase },
      experiments,
      comments: [],
      related: [],
    }),
  );
}

describe("historical evidence without fabricated structured results", () => {
  it("shows a completed source analysis rather than claiming it has not been tested", () => {
    const html = render([experiment]);
    expect(html).toContain("Source-reported analysis");
    expect(html).toContain("fresh-training OR 1.02");
    expect(html).toContain("CI not supplied");
    expect(html).toContain('href="/experiments/historical-analysis"');
    expect(html).not.toContain("Not yet tested against observational data.");
    expect(html).not.toContain("95% CI");
  });

  it("still links to the completed study when methodology is unavailable", () => {
    const html = render([{ ...experiment, methodology: undefined }]);
    expect(html).toContain("Source-reported analysis");
    expect(html).toContain('href="/experiments/historical-analysis"');
    expect(html).not.toContain("Not yet tested against observational data.");
  });

  it("keeps the untested empty state when no completed analysis exists", () => {
    expect(render([{ ...experiment, status: "running" }])).toContain(
      "Not yet tested against observational data.",
    );
    expect(render([])).toContain("Not yet tested against observational data.");
  });

  it("preserves the structured results display when complete source statistics exist", () => {
    const html = render([
      {
        ...experiment,
        results: { pValue: 0.3, effectSize: 1.02, confidenceInterval: [0.9, 1.1] },
      },
    ]);
    expect(html).toContain("95% CI");
    expect(html).toContain("1.02");
    expect(html).not.toContain("a full structured result is not available");
  });

  it("does not reveal source analysis while evaluation is live", () => {
    const html = render([experiment], "live");
    expect(html).not.toContain("Source-reported analysis");
    expect(html).not.toContain("fresh-training OR 1.02");
  });
});
