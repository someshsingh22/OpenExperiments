"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { getInterests, saveInterests } from "@/lib/api";
import { MAX_FREE_TEXT_LENGTH, MAX_INTERESTS, RESEARCH_INTENTS } from "@/lib/topics";
import { useTopics } from "@/lib/use-topics";

export interface InterestSaveResult {
  matchedFromText: string[];
  suggested: string[];
}

interface InterestFormProps {
  source: "onboarding" | "profile";
  submitLabel: string;
  onSaved: (result: InterestSaveResult) => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function InterestForm({
  source,
  submitLabel,
  onSaved,
  secondaryLabel,
  onSecondary,
}: InterestFormProps) {
  const { topics, loading: topicsLoading } = useTopics();
  const [selected, setSelected] = useState<string[]>([]);
  const [intents, setIntents] = useState<string[]>([]);
  const [freeText, setFreeText] = useState("");
  const [loadingCurrent, setLoadingCurrent] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getInterests()
      .then((res) => {
        if (!active) return;
        setSelected(res.data.topics.map((t) => t.slug));
        setIntents(res.data.intents);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCurrent(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await saveInterests({ topics: selected, intents, freeText, source });
      setSelected(res.data.topics.map((t) => t.slug));
      setFreeText("");
      onSaved({ matchedFromText: res.matchedFromText, suggested: res.suggested });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your interests.");
    } finally {
      setSaving(false);
    }
  };

  if (topicsLoading || loadingCurrent) {
    return (
      <div role="status" className="flex justify-center py-10">
        <span className="sr-only">Loading topics</span>
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600" />
      </div>
    );
  }

  const atLimit = selected.length >= MAX_INTERESTS;

  return (
    <div className="space-y-7">
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">Topics</legend>
        <p className="mb-3 text-xs text-stone-600">
          Pick any that catch your eye. Explore puts these first and still shows the rest.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {topics.map((topic) => {
            const on = selected.includes(topic.slug);
            return (
              <button
                key={topic.slug}
                type="button"
                aria-pressed={on}
                disabled={!on && atLimit}
                onClick={() => setSelected((prev) => toggle(prev, topic.slug))}
                className={`flex flex-col items-start rounded-lg px-3.5 py-3 text-left transition-colors disabled:opacity-50 ${
                  on
                    ? "bg-stone-900 text-white"
                    : "bg-white text-stone-800 ring-1 ring-stone-300 hover:ring-stone-400"
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {on && <Check className="h-3.5 w-3.5" />}
                  {topic.label}
                </span>
                <span className={`mt-0.5 text-xs ${on ? "text-stone-300" : "text-stone-600"}`}>
                  {topic.description}
                </span>
                {topic.exampleQuestion && (
                  <span
                    className={`mt-1.5 line-clamp-2 text-xs italic ${
                      on ? "text-stone-300" : "text-stone-500"
                    }`}
                  >
                    e.g. {topic.exampleQuestion}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">
          What would you like to do here?
        </legend>
        <p className="mb-3 text-xs text-stone-600">Optional. Choose as many as apply.</p>
        <div className="flex flex-wrap gap-2">
          {RESEARCH_INTENTS.map((intent) => {
            const on = intents.includes(intent.value);
            return (
              <button
                key={intent.value}
                type="button"
                aria-pressed={on}
                onClick={() => setIntents((prev) => toggle(prev, intent.value))}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  on
                    ? "bg-stone-900 text-white"
                    : "bg-white text-stone-600 ring-1 ring-stone-300 hover:text-stone-900 hover:ring-stone-400"
                }`}
              >
                {intent.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div>
        <label
          htmlFor={`interest-free-text-${source}`}
          className="mb-1 block text-sm font-semibold text-stone-700"
        >
          Anything else?
        </label>
        <p className="mb-2 text-xs text-stone-600">
          Comma-separated. We map what we can to the topics above and use the rest to decide which
          topics to add next.
        </p>
        <input
          id={`interest-free-text-${source}`}
          type="text"
          value={freeText}
          maxLength={MAX_FREE_TEXT_LENGTH}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="e.g. misinformation, open source, AI safety"
          className="w-full rounded-md border border-stone-200 px-3 py-2.5 text-sm text-stone-800 placeholder-stone-500 transition-colors focus:border-stone-600 focus:ring-1 focus:ring-stone-600 focus:outline-none"
        />
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 rounded-md border border-stone-900 bg-stone-900 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-800 disabled:opacity-50"
        >
          {saving ? "Saving..." : submitLabel}
          {!saving && <ArrowRight className="h-3.5 w-3.5" />}
        </button>
        {secondaryLabel && onSecondary && (
          <button
            type="button"
            onClick={onSecondary}
            disabled={saving}
            className="text-sm text-stone-600 hover:text-stone-900"
          >
            {secondaryLabel}
          </button>
        )}
      </div>
    </div>
  );
}
