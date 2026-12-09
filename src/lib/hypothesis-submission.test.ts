import { describe, expect, it } from "vitest";
import { validateHypothesisSubmission, validateQuickHypothesis } from "./hypothesis-submission";
import { validateHypothesis } from "./validation";

const valid = {
  statement: "A valid hypothesis",
  rationale: "A valid rationale",
  problemStatement: "An existing question",
  domains: ["persuasion"],
  isProposingNew: false,
};

describe("hypothesis submission validation", () => {
  it("preserves valid existing and proposed problem statement inputs", () => {
    expect(validateHypothesisSubmission(valid)).toEqual({});
    expect(validateHypothesisSubmission({ ...valid, isProposingNew: true })).toEqual({});
  });

  it("reports empty/whitespace fields and missing selection before a request", () => {
    expect(
      validateHypothesisSubmission({
        statement: " ",
        rationale: "",
        problemStatement: "\n",
        domains: [],
        isProposingNew: false,
      }),
    ).toEqual({
      statement: "Please provide your hypothesis",
      rationale: "Please provide your rationale",
      problemStatement: "Please select or propose a problem statement",
      domains: "Please select a problem statement first",
    });
  });

  it("preserves trimmed minimum lengths without rewriting the payload", () => {
    expect(validateHypothesisSubmission({ ...valid, statement: " 123456789 " })).toEqual({
      statement: "Hypothesis must be at least 10 characters",
    });
    expect(validateHypothesisSubmission({ ...valid, rationale: " 123456789 " })).toEqual({
      rationale: "Rationale must be at least 10 characters",
    });
    expect(
      validateHypothesisSubmission({
        ...valid,
        statement: " 1234567890 ",
        rationale: " 1234567890 ",
      }),
    ).toEqual({});
  });

  it("requires a domain for proposed questions", () => {
    expect(validateHypothesisSubmission({ ...valid, isProposingNew: true, domains: [] })).toEqual({
      domains: "Please select a domain for your new problem statement",
    });
  });
});

describe("quick fast-track submissions", () => {
  const quick = { statement: "A valid hypothesis", rationale: "", problemStatement: "A question" };

  it("needs only a hypothesis and a question", () => {
    expect(validateQuickHypothesis(quick)).toEqual({});
    expect(validateQuickHypothesis({ ...quick, statement: "", problemStatement: " " })).toEqual({
      statement: "Write your hypothesis in a sentence or two",
      problemStatement: "Choose the question it answers",
    });
    expect(validateQuickHypothesis({ ...quick, rationale: "short" })).toEqual({
      rationale: "Add a little more, or leave the reason blank",
    });
  });

  it("lets the server accept an empty rationale only for quick human submissions", () => {
    const body = {
      statement: "A valid hypothesis",
      rationale: "",
      problemStatement: "An existing question",
      domains: ["persuasion"],
    };
    expect(validateHypothesis(body).ok).toBe(false);
    const accepted = validateHypothesis({ ...body, quick: true });
    expect(accepted.ok && accepted.data.rationale).toBe("");
    expect(validateHypothesis({ ...body, quick: true, rationale: "short" }).ok).toBe(false);
    expect(validateHypothesis({ ...body, quick: true, problemStatementId: "ps-1" }, true).ok).toBe(
      false,
    );
  });
});
