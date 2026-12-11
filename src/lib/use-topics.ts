"use client";

import { useEffect, useState } from "react";
import { getTopics } from "@/lib/api";
import type { Topic } from "@/lib/topics";

// The vocabulary changes rarely; share one request across every component.
let topicsPromise: Promise<Topic[]> | null = null;

function loadTopics(): Promise<Topic[]> {
  topicsPromise ??= getTopics()
    .then((res) => res.data)
    .catch((err: unknown) => {
      topicsPromise = null;
      throw err;
    });
  return topicsPromise;
}

export function useTopics(initialTopics?: Topic[]): { topics: Topic[]; loading: boolean } {
  const hasInitial = initialTopics !== undefined;
  if (hasInitial && !topicsPromise) {
    topicsPromise = Promise.resolve(initialTopics);
  }
  const [topics, setTopics] = useState<Topic[]>(initialTopics ?? []);
  const [loading, setLoading] = useState(!hasInitial);

  useEffect(() => {
    if (hasInitial) return;
    let active = true;
    loadTopics()
      .then((data) => {
        if (active) setTopics(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hasInitial]);

  return { topics, loading };
}
