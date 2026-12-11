export const runtime = "edge";
export const dynamic = "force-dynamic";

import { headers } from "next/headers";
import { getDB } from "@/db";
import { arenaVoter } from "@/lib/arena-pairing";
import { loadArenaDomains, loadArenaRankings, loadMatchupForVoter } from "@/lib/arena-matchup";
import { ArenaClient } from "@/components/arena-client";

export default async function ArenaPage() {
  const db = getDB();
  const reqHeaders = await headers();
  const request = new Request("https://openexperiments.internal/arena", { headers: reqHeaders });
  const [initialMatchup, initialRankings, initialDomains] = await Promise.all([
    loadMatchupForVoter(db, arenaVoter(request)),
    loadArenaRankings(db),
    loadArenaDomains(db),
  ]);

  return (
    <ArenaClient
      initialMatchup={initialMatchup}
      initialRankings={initialRankings}
      initialDomains={initialDomains}
      hydratedFromServer
    />
  );
}
