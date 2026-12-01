import type { HypothesisConstructs as Constructs } from "@/lib/types";

const GROUPS = [
  ["independent", "Independent variables"],
  ["dependent", "Dependent variables"],
  ["moderators", "Moderators"],
  ["mediators", "Mediators"],
  ["controls", "Controls"],
] as const;

export function HypothesisConstructs({ constructs }: { constructs: Constructs }) {
  const { prediction, unitOfAnalysis, falsification } = constructs;
  return (
    <section className="mb-8 rounded-lg border border-stone-200 p-5 text-sm text-stone-700">
      <h2 className="mb-3 text-xs font-medium tracking-wider text-stone-600 uppercase">
        Constructs
      </h2>
      <dl className="space-y-3">
        {GROUPS.map(([key, label]) =>
          constructs[key]?.length ? (
            <div key={key}>
              <dt className="font-medium text-stone-900">{label}</dt>
              {constructs[key].map((c) => (
                <dd key={c.name} className="mt-1 ml-3">
                  <span className="font-medium">{c.name}</span>: {c.definition}
                  <span className="block text-xs text-stone-500">
                    Measured as {c.operationalization} ({c.extraction})
                  </span>
                </dd>
              ))}
            </div>
          ) : null,
        )}
        <div>
          <dt className="font-medium text-stone-900">Prediction</dt>
          <dd className="ml-3">
            {prediction.direction}
            {prediction.expectedEffect && ` — ${prediction.expectedEffect}`}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-stone-900">Unit of analysis</dt>
          <dd className="ml-3">{unitOfAnalysis}</dd>
        </div>
        <div>
          <dt className="font-medium text-stone-900">Falsified if</dt>
          <dd className="ml-3">{falsification}</dd>
        </div>
      </dl>
    </section>
  );
}
