export function validateHypothesisSubmission(input: {
  statement: string;
  rationale: string;
  problemStatement: string;
  domains: string[];
  isProposingNew: boolean;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.statement.trim()) errors.statement = "Please provide your hypothesis";
  else if (input.statement.trim().length < 10)
    errors.statement = "Hypothesis must be at least 10 characters";
  if (!input.rationale.trim()) errors.rationale = "Please provide your rationale";
  else if (input.rationale.trim().length < 10)
    errors.rationale = "Rationale must be at least 10 characters";
  if (!input.problemStatement.trim())
    errors.problemStatement = "Please select or propose a problem statement";
  if (input.domains.length === 0) {
    errors.domains = input.isProposingNew
      ? "Please select a domain for your new problem statement"
      : "Please select a problem statement first";
  }
  return errors;
}

/** Fast-track form: only the hypothesis and an existing question are required. */
export function validateQuickHypothesis(input: {
  statement: string;
  rationale: string;
  problemStatement: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const statement = input.statement.trim();
  if (!statement) errors.statement = "Write your hypothesis in a sentence or two";
  else if (statement.length < 10) errors.statement = "Hypothesis must be at least 10 characters";
  else if (statement.length > 2000) errors.statement = "Hypothesis must be at most 2000 characters";
  const rationale = input.rationale.trim();
  if (rationale && rationale.length < 10)
    errors.rationale = "Add a little more, or leave the reason blank";
  if (!input.problemStatement.trim()) errors.problemStatement = "Choose the question it answers";
  return errors;
}
