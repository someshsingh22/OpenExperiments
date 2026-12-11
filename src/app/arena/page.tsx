export const runtime = "edge";
export const dynamic = "force-dynamic";

import { headers } from "next/headers";
import { getDB } from "@/db";
import { arenaVoter } from "@/lib/arena-pairing";
import { loadArenaDomains, loadArenaRankings, loadMatchupForVoter } from "@/lib/arena-matchup";
import { ArenaClient } from "@/components/arena-client";

const VOTER_HEADERS = ["cookie", "cf-connecting-ip", "x-forwarded-for"] as const;

async function buildVoterRequest(): Promise<Request> {
  const incoming = await headers();
  const forwarded = new Headers();
  for (const name of VOTER_HEADERS) {
    const value = incoming.get(name);
    if (value) forwarded.set(name, value);
  }
  return new Request("https://openexperiments.internal/arena", { headers: forwarded });
}

export default async function ArenaPage() {
  try {
    const db = getDB();
    const request = await buildVoterRequest();
    const [matchupResult, rankingsResult, domainsResult] = await Promise.allSettled([
      loadMatchupForVoter(db, arenaVoter(request)),
      loadArenaRankings(db),
      loadArenaDomains(db),
    ]);

    if (matchupResult.status === "rejected") {
      console.error("[arena/page] matchup SSR failed", matchupResult.reason);
    }
    if (rankingsResult.status === "rejected") {
      console.error("[arena/page] rankings SSR failed", rankingsResult.reason);
    }
    if (domainsResult.status === "rejected") {
      console.error("[arena/page] domains SSR failed", domainsResult.reason);
    }

    return (
      <ArenaClient
        initialMatchup={matchupResult.status === "fulfilled" ? matchupResult.value : null}
        initialRankings={rankingsResult.status === "fulfilled" ? rankingsResult.value : undefined}
        initialDomains={domainsResult.status === "fulfilled" ? domainsResult.value : undefined}
        hydratedFromServer={matchupResult.status === "fulfilled"}
      />
    );
  } catch (err) {
    console.error("[arena/page] SSR preload failed", err);
    return <ArenaClient />;
  }
}
