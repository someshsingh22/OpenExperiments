"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Sparkles } from "lucide-react";
import { getInterests } from "@/lib/api";
import { RESEARCH_INTENTS } from "@/lib/topics";
import type { UserInterests } from "@/lib/types";
import { InterestForm, type InterestSaveResult } from "@/components/interest-picker";

// Owner-only: interests are private and only shape this user's Explore feed.
export function ProfileInterests() {
  const [interests, setInterests] = useState<UserInterests | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(() => {
    getInterests()
      .then((res) => setInterests(res.data))
      .catch(() => setInterests({ topics: [], intents: [] }));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (window.location.hash === "#interests") setEditing(true);
  }, []);

  const handleSaved = ({ suggested }: InterestSaveResult) => {
    setEditing(false);
    setNote(
      suggested.length > 0
        ? `We noted ${suggested.map((term) => `\u201c${term}\u201d`).join(", ")} as topics to consider adding.`
        : "",
    );
    load();
  };

  const intentLabels = (interests?.intents ?? []).flatMap((value) => {
    const intent = RESEARCH_INTENTS.find((item) => item.value === value);
    return intent ? [intent.label] : [];
  });

  return (
    <section id="interests" className="mb-8 scroll-mt-20">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-wider text-stone-600 uppercase">
          <Sparkles className="mr-1 inline h-3.5 w-3.5" />
          Your interests
        </h2>
        {!editing && interests && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900"
          >
            <Pencil className="h-3 w-3" />
            Edit
          </button>
        )}
      </div>

      {editing ? (
        <div className="rounded-lg border border-stone-200 bg-white p-4 sm:p-5">
          <InterestForm
            source="profile"
            submitLabel="Save interests"
            onSaved={handleSaved}
            secondaryLabel="Cancel"
            onSecondary={() => setEditing(false)}
          />
        </div>
      ) : !interests ? (
        <div className="h-10 animate-pulse rounded-md bg-stone-100" />
      ) : interests.topics.length === 0 && intentLabels.length === 0 ? (
        <p className="text-sm text-stone-600">
          No topics yet.{" "}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="font-semibold text-stone-900 hover:underline"
          >
            Pick a few
          </button>{" "}
          to personalize Explore.
        </p>
      ) : (
        <div className="space-y-2">
          {interests.topics.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {interests.topics.map((topic) => (
                <span
                  key={topic.slug}
                  className="rounded-md bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  {topic.label}
                </span>
              ))}
            </div>
          )}
          {intentLabels.length > 0 && (
            <p className="text-xs text-stone-600">Here to: {intentLabels.join(" · ")}</p>
          )}
          <p className="text-xs text-stone-500">Only you can see this.</p>
        </div>
      )}
      {note && <p className="mt-3 text-xs text-stone-600">{note}</p>}
    </section>
  );
}
