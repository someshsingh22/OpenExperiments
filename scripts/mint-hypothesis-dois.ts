/**
 * Mints Zenodo DOIs for hypotheses from a trusted machine, using the same
 * snapshot and mint state machine as POST /api/hypotheses/[id]/doi.
 *
 *   ZENODO_TOKEN=... ZENODO_API_URL=https://sandbox.zenodo.org/api \
 *     npx tsx scripts/mint-hypothesis-dois.ts --local --as <user-id> [--ids a,b] [--limit n] [--dry-run]
 *
 *   ZENODO_TOKEN=... ZENODO_API_URL=https://zenodo.org/api ZENODO_COMMUNITY=... \
 *     npx tsx scripts/mint-hypothesis-dois.ts --remote --confirm [--ids a,b]
 *
 * --local also reads ZENODO_TOKEN from the gitignored .zenodo-sandbox.env.
 * --local uses the wrangler local D1 and only the Zenodo sandbox; --remote uses
 * production D1 and only production Zenodo, so sandbox DOIs never reach prod.
 * Without --ids it targets hypotheses that list authors and have no published DOI.
 * --as defaults to the first ADMIN_USER_IDS entry (recorded as requested_by).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { getPlatformProxy } from "wrangler";
import type { getDB } from "@/db";
import * as schema from "@/db/schema";
import { hypotheses, hypothesisDois, users } from "@/db/schema";
import { processHypothesisDoi } from "@/lib/doi-mint";
import { buildZenodoMetadata } from "@/lib/doi-snapshot";
import {
  buildSnapshotForHypothesis,
  doiAdminIds,
  requestHypothesisDoi,
} from "@/lib/hypothesis-doi";
import { createZenodoClient, zenodoConfigFromEnv } from "@/lib/zenodo";

type DB = ReturnType<typeof getDB>;

const SANDBOX = "https://sandbox.zenodo.org/api";
const PRODUCTION = "https://zenodo.org/api";

const { values: args } = parseArgs({
  options: {
    local: { type: "boolean", default: false },
    remote: { type: "boolean", default: false },
    ids: { type: "string" },
    limit: { type: "string" },
    as: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    confirm: { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

async function openDb(remote: boolean) {
  if (!remote) return getPlatformProxy<{ DB: D1Database }>({ persist: true });
  // Reuse wrangler.toml's binding, marked remote, in a throwaway config.
  const toml = readFileSync("wrangler.toml", "utf8");
  const databaseId = toml.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
  const databaseName = toml.match(/database_name\s*=\s*"([^"]+)"/)?.[1];
  if (!databaseId || !databaseName) fail("could not read the D1 binding from wrangler.toml");
  const dir = mkdtempSync(join(tmpdir(), "mint-dois-"));
  const configPath = join(dir, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "openexperiments-mint",
      compatibility_date: "2025-12-01",
      d1_databases: [
        { binding: "DB", database_name: databaseName, database_id: databaseId, remote: true },
      ],
    }),
  );
  try {
    return await getPlatformProxy<{ DB: D1Database }>({
      configPath,
      envFiles: [],
      remoteBindings: true,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  if (args.local === args.remote) fail("pass exactly one of --local or --remote");
  const remote = args.remote;
  // Gitignored token file for the sandbox, so tokens never pass through the shell history.
  if (!remote && existsSync(".zenodo-sandbox.env")) {
    process.loadEnvFile(".zenodo-sandbox.env");
    process.env.ZENODO_API_URL ??= SANDBOX;
  }
  const dryRun = args["dry-run"];

  const config = zenodoConfigFromEnv(process.env as Partial<CloudflareEnv>);
  const apiUrl = process.env.ZENODO_API_URL?.trim().replace(/\/+$/, "");
  if (!dryRun) {
    if (!config) fail("ZENODO_TOKEN is not set");
    if (!apiUrl) fail(`set ZENODO_API_URL explicitly (${SANDBOX} or ${PRODUCTION})`);
    if (remote && apiUrl !== PRODUCTION) fail(`--remote only mints on ${PRODUCTION}`);
    if (!remote && apiUrl !== SANDBOX) fail(`--local only mints on ${SANDBOX}`);
    if (remote && !args.confirm) fail("production DOIs are permanent; re-run with --confirm");
  }

  const proxy = await openDb(remote);
  try {
    const db = drizzle(proxy.env.DB, { schema }) as unknown as DB;

    const requestedBy =
      args.as ?? [...doiAdminIds({ ADMIN_USER_IDS: process.env.ADMIN_USER_IDS })][0];
    if (!dryRun) {
      if (!requestedBy) fail("pass --as <user-id> or set ADMIN_USER_IDS");
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, requestedBy))
        .limit(1);
      if (!user) fail(`user ${requestedBy} does not exist in this database`);
    }

    const ids = args.ids
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const published = db
      .select({ id: hypothesisDois.hypothesisId })
      .from(hypothesisDois)
      .where(eq(hypothesisDois.status, "published"));
    let targets = await db
      .select()
      .from(hypotheses)
      .where(
        ids?.length
          ? inArray(hypotheses.id, ids)
          : and(ne(hypotheses.authors, sql`'[]'`), sql`${hypotheses.id} not in ${published}`),
      )
      .orderBy(hypotheses.id);
    if (ids?.length) {
      const missing = ids.filter((id) => !targets.some((h) => h.id === id));
      if (missing.length) fail(`unknown hypotheses: ${missing.join(", ")}`);
    }
    if (args.limit) targets = targets.slice(0, Number(args.limit));

    console.log(
      `${targets.length} hypotheses · ${remote ? "REMOTE D1" : "local D1"} · ${
        dryRun ? "dry run" : apiUrl
      }`,
    );

    let failures = 0;
    for (const h of targets) {
      if (dryRun) {
        const snapshot = await buildSnapshotForHypothesis(db, h, 1, new Date());
        const meta = buildZenodoMetadata(snapshot, { community: config?.community ?? null });
        console.log(
          JSON.stringify({ id: h.id, creators: meta.creators, notes: meta.notes }, null, 2),
        );
        continue;
      }

      const result = await requestHypothesisDoi(db, h, requestedBy!);
      if (result.kind === "unchanged") {
        console.log(`= ${h.id}  unchanged since v${result.version}`);
        continue;
      }
      if (result.kind !== "queued") {
        console.log(`~ ${h.id}  ${result.kind.replace("_", " ")}, skipped`);
        continue;
      }
      await processHypothesisDoi(db, createZenodoClient(config!), config!.community, result.row.id);
      const [row] = await db
        .select()
        .from(hypothesisDois)
        .where(eq(hypothesisDois.id, result.row.id));
      if (row?.status === "published") {
        console.log(`✓ ${h.id}  v${row.version}  ${row.doi}  (concept ${row.conceptDoi})`);
      } else {
        failures++;
        console.log(`✗ ${h.id}  ${row?.status}: ${row?.lastError}`);
      }
    }
    if (failures) {
      console.error(`${failures} failed; re-run to retry them.`);
      process.exitCode = 1;
    }
  } finally {
    await proxy.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
