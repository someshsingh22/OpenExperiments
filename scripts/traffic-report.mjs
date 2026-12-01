const dimensions = {
  actors: "blob5 AS actor, blob6 AS evidence, blob12 AS validation",
  providers: "blob7 AS provider, blob8 AS purpose, blob5 AS actor",
  sources: "blob9 AS source, blob10 AS attribution_basis, blob5 AS actor",
  routes: "blob3 AS route, blob2 AS request_kind",
  responses: "blob3 AS route, blob13 AS response_status, blob14 AS latency_bucket",
};
const groups = {
  actors: "actor, evidence, validation",
  providers: "provider, purpose, actor",
  sources: "source, attribution_basis, actor",
  routes: "route, request_kind",
  responses: "route, response_status, latency_bucket",
};

const args = process.argv.slice(2);
const sqlOnly = args.includes("--sql");
const positional = args.filter((arg) => arg !== "--sql");
const [report = "actors", days = "7"] = positional;
if (
  !Object.hasOwn(dimensions, report) ||
  !/^\d+$/.test(days) ||
  Number(days) < 1 ||
  Number(days) > 90 ||
  positional.length > 2
) {
  console.error(
    "Usage: node scripts/traffic-report.mjs [actors|providers|sources|routes|responses] [1..90 days] [--sql]",
  );
  process.exit(1);
}
const filter =
  {
    responses: "AND blob2 = 'api'",
    routes: "",
  }[report] ?? "AND blob2 = 'document_request'";
// Every request is written; _sample_interval is only above 1 if Cloudflare samples at storage.
const sql = `SELECT ${dimensions[report]},
  SUM(_sample_interval) AS requests,
  MAX(_sample_interval) AS max_sample_interval
FROM openexperiments_traffic
WHERE timestamp >= NOW() - INTERVAL '${Number(days)}' DAY
  AND blob1 = '1' ${filter}
GROUP BY ${groups[report]}
ORDER BY requests DESC
LIMIT 100`;

if (sqlOnly) {
  console.log(sql);
} else {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_ANALYTICS_READ_TOKEN;
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token) {
    console.error(
      "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_READ_TOKEN (Account Analytics Read).",
    );
    process.exit(1);
  }
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
        body: sql,
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!response.ok) {
      console.error(
        `Analytics query failed (HTTP ${response.status}); check credentials, dataset activation, and quotas.`,
      );
      process.exitCode = 1;
    } else {
      const { data } = await response.json();
      console.table(data);
    }
  } catch {
    console.error("Analytics query failed (network, timeout, or invalid response).");
    process.exitCode = 1;
  }
}
