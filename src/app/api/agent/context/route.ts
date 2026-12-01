export const runtime = "edge";

import { getDB } from "@/db";
import { datasetProblemStatements, datasets, problemStatements } from "@/db/schema";
import { agentRead } from "@/lib/agent";
import { SITE_CONFIG } from "@/lib/constants";
import { cachedQuery } from "@/lib/edge-cache";
import { withTraffic } from "@/lib/analytics/with-traffic";

async function loadContext() {
  const db = getDB();
  const [statements, sets, links] = await db.batch([
    db
      .select({
        id: problemStatements.id,
        question: problemStatements.question,
        domain: problemStatements.domain,
        hypothesisCount: problemStatements.hypothesisCount,
      })
      .from(problemStatements),
    db
      .select({
        id: datasets.id,
        name: datasets.name,
        domain: datasets.domain,
        unitOfAnalysis: datasets.unitOfAnalysis,
        columns: datasets.dataColumnNames,
        license: datasets.license,
        huggingfaceUrl: datasets.huggingfaceUrl,
      })
      .from(datasets),
    db.select().from(datasetProblemStatements),
  ]);
  return {
    data: {
      problemStatements: statements.map((ps) => ({
        ...ps,
        datasetIds: links.filter((l) => l.problemStatementId === ps.id).map((l) => l.datasetId),
        url: `${SITE_CONFIG.url}/explore?ps=${ps.id}`,
      })),
      datasets: sets.map((d) => ({
        ...d,
        columns: d.columns ?? [],
        url: `${SITE_CONFIG.url}/data/${d.id}`,
      })),
    },
  };
}

export const GET = withTraffic((request: Request) =>
  agentRead(request, () => cachedQuery("agent:context", 300, loadContext)),
);
