import { Brain, Cpu } from "lucide-react";
import { agentLabel } from "@/lib/format";

interface RevealedHypothesis {
  source?: string;
  agentName?: string | null;
  arenaElo?: number | null;
  winRate?: number | null;
}

function sourceLabel(h: RevealedHypothesis) {
  return !h.source || h.source === "human" ? "Human" : agentLabel(h.source, h.agentName);
}
const sourceIsAI = (h: RevealedHypothesis) => !!h.source && h.source !== "human";

/** Shown on each card after voting: who wrote it and its own win rate, not the pair's split. */
export function ArenaReveal({ hypothesis: h }: { hypothesis: RevealedHypothesis }) {
  const ai = sourceIsAI(h);
  const Icon = ai ? Cpu : Brain;
  return (
    <p className="ml-auto flex min-w-0 items-center gap-1.5 text-xs">
      <Icon
        aria-hidden="true"
        className={`h-3.5 w-3.5 shrink-0 ${ai ? "text-indigo-700" : "text-stone-600"}`}
      />
      <span className={`truncate font-medium ${ai ? "text-indigo-700" : "text-stone-700"}`}>
        By {sourceLabel(h)}
      </span>
      <span aria-hidden="true" className="text-stone-400">
        ·
      </span>
      <span className="type-data shrink-0 text-stone-600">
        {h.arenaElo == null ? "No votes yet" : `${h.winRate ?? 0}% wins`}
      </span>
    </p>
  );
}
