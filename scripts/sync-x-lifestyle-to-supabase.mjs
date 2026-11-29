import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSocialPostRows,
  buildEngagementSnapshotRows
} from "./sync-x-to-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_INPUT = "data/output/conversations-aspire_lifestyle-365d.jsonl";
const DEFAULT_SNAPSHOTS = "data/output/engagement-snapshots.jsonl";
const EXPECTED_PROJECT_REF = "sfdggtcyzqmksgilzyea";
const EXPECTED_ORGANIZATION_ID = "a16128cf-ec00-41b6-a3cb-d6c1600ea356";
const DOMAIN_ID = "aspire_lifestyle";
const BATCH_SIZE = 100;

function normalizeHandle(value) {
  return String(value || "").replace(/^@/, "").trim().toLowerCase();
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const contents = fs.readFileSync(filePath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

function loadEnv() {
  parseEnvFile(path.join(root, ".env.local"));
  parseEnvFile(path.join(root, ".env.development.local"));
  parseEnvFile(path.join(root, ".env"));
}

function readJsonl(filePath, required = true) {
  if (!fs.existsSync(filePath)) {
    if (!required) return [];
    throw new Error("Input file not found: " + filePath);
  }
  const rows = [];
  const errors = [];
  for (const [index, line] of fs.readFileSync(filePath, "utf8").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      errors.push("Line " + (index + 1) + ": " + error.message);
    }
  }
  if (errors.length) {
    throw new Error("Malformed JSONL in " + filePath + ":\n" + errors.slice(0, 10).join("\n"));
  }
  return rows;
}

function parseArgs(argv) {
  const result = { input: DEFAULT_INPUT, snapshots: DEFAULT_SNAPSHOTS, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--dry-run") result.dryRun = true;
    else if (token === "--input") result.input = argv[++index];
    else if (token === "--snapshots") result.snapshots = argv[++index];
    else if (token === "--no-snapshots") result.snapshots = null;
    else if (token === "--help" || token === "-h") result.help = true;
    else throw new Error("Unknown argument: " + token);
  }
  return result;
}

async function apiRequest(baseUrl, apiKey, resource, options = {}) {
  const url = new URL("/rest/v1/" + resource, baseUrl);
  for (const [key, value] of Object.entries(options.params || {})) {
    url.searchParams.set(key, String(value));
  }
  const headers = {
    apikey: apiKey,
    Authorization: "Bearer " + apiKey,
    Accept: "application/json"
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.prefer) headers.Prefer = options.prefer;

  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: options.method || "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(120000)
      });
      const responseText = await response.text();
      if (!response.ok) {
        const error = new Error(
          "Supabase " + response.status + " for " + resource + ": " + responseText.slice(0, 1200)
        );
        error.status = response.status;
        if (![429, 500, 502, 503, 504].includes(response.status)) throw error;
        lastError = error;
      } else {
        if (!responseText) return null;
        try { return JSON.parse(responseText); } catch { return responseText; }
      }
    } catch (error) {
      if (error.status && ![429, 500, 502, 503, 504].includes(error.status)) throw error;
      lastError = error;
    }
    const delay = Math.min(15000, 1000 * (2 ** attempt));
    console.warn("Retry " + (attempt + 1) + "/5 for " + resource + " after " + lastError.message);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw lastError || new Error("Supabase request failed: " + resource);
}

async function upsertBatches(baseUrl, apiKey, table, rows, conflict, onProgress) {
  let written = 0;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    await apiRequest(baseUrl, apiKey, table, {
      method: "POST",
      params: { on_conflict: conflict },
      body: batch,
      prefer: "resolution=merge-duplicates,return=minimal"
    });
    written += batch.length;
    if (onProgress) onProgress(written, rows.length);
  }
  return written;
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/sync-x-lifestyle-to-supabase.mjs " +
      "[--input <jsonl>] [--snapshots <jsonl>] [--no-snapshots] [--dry-run]"
    );
    return;
  }

  const baseUrl = String(process.env.SUPABASE_LIFESTYLE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_LIFESTYLE_SERVICE_ROLE_KEY;
  const expectedRef = process.env.SUPABASE_LIFESTYLE_EXPECTED_PROJECT_REF || EXPECTED_PROJECT_REF;
  const organizationId = process.env.SUPABASE_LIFESTYLE_ORGANIZATION_ID || EXPECTED_ORGANIZATION_ID;

  if (!baseUrl || !apiKey) {
    throw new Error(
      "Set SUPABASE_LIFESTYLE_URL and SUPABASE_LIFESTYLE_SERVICE_ROLE_KEY in .env.local. " +
      "The Lifestyle service-role key is required only for this server-side importer."
    );
  }
  const host = new URL(baseUrl).hostname;
  if (!host.startsWith(expectedRef + ".")) {
    throw new Error("Refusing to sync to " + host + ". Expected Lifestyle project ref " + expectedRef + ".");
  }
  if (organizationId !== EXPECTED_ORGANIZATION_ID) {
    throw new Error("Refusing to sync outside the Aspire organization " + EXPECTED_ORGANIZATION_ID + ".");
  }

  const inputPath = path.resolve(root, args.input);
  const snapshotPath = args.snapshots ? path.resolve(root, args.snapshots) : null;
  const config = JSON.parse(fs.readFileSync(path.join(root, "config/competitors.json"), "utf8"));
  const lifestyleCompetitors = config.competitors.filter((item) =>
    item.enabled && String(item.domainId || "").toLowerCase() === DOMAIN_ID
  );
  const enabledHandles = new Set(lifestyleCompetitors.map((item) => normalizeHandle(item.username)));
  if (!enabledHandles.size) throw new Error("No enabled Aspire Lifestyle X accounts are configured.");

  const sourceRecords = readJsonl(inputPath);
  const snapshotRecords = snapshotPath ? readJsonl(snapshotPath, false) : [];
  const [profileRows, competitorRows] = await Promise.all([
    apiRequest(baseUrl, apiKey, "social_profiles", {
      params: {
        select: "handle,competitor_id,organization_id,verification_status,is_enabled",
        organization_id: "eq." + organizationId,
        platform: "eq.x"
      }
    }),
    apiRequest(baseUrl, apiKey, "competitors", {
      params: {
        select: "id,slug,organization_id",
        organization_id: "eq." + organizationId
      }
    })
  ]);

  const competitorIdBySlug = new Map((competitorRows || []).map((row) => [row.slug, row.id]));
  const profilesByHandle = new Map(
    (profileRows || [])
      .filter((profile) => profile.is_enabled === true)
      .map((profile) => [normalizeHandle(profile.handle), profile])
  );

  const profileMappingErrors = [];
  for (const competitor of lifestyleCompetitors) {
    const handle = normalizeHandle(competitor.username);
    const profile = profilesByHandle.get(handle);
    const expectedCompetitorId = competitorIdBySlug.get(competitor.supabaseCompetitorSlug);
    if (!competitor.supabaseCompetitorSlug || !expectedCompetitorId) {
      profileMappingErrors.push(handle + " has no valid Supabase competitor slug mapping.");
    } else if (profile && profile.competitor_id !== expectedCompetitorId) {
      profileMappingErrors.push(
        handle + " maps to competitor " + profile.competitor_id +
        " but config expects " + expectedCompetitorId + "."
      );
    }
  }
  if (profileMappingErrors.length) {
    throw new Error("Lifestyle registry mapping validation failed:\n" + profileMappingErrors.join("\n"));
  }

  const prepared = buildSocialPostRows(sourceRecords, {
    organizationId,
    profilesByHandle,
    enabledTicHandles: enabledHandles,
    collectionRunId: null,
    sourceFile: path.relative(root, inputPath).split(path.sep).join("/")
  });
  if (prepared.unmatchedProfiles.length) {
    throw new Error(
      "No enabled social_profiles registry match for handles: " +
      prepared.unmatchedProfiles.join(", ") + ". No posts were written."
    );
  }
  if (!prepared.rows.length) {
    throw new Error("No Aspire Lifestyle X posts found in the input file. No database writes performed.");
  }

  for (const row of prepared.rows) {
    row.metadata = row.metadata || {};
    row.metadata.x_scrap = {
      ...(row.metadata.x_scrap || {}),
      domainId: DOMAIN_ID
    };
  }

  const postKeys = new Set(
    prepared.rows.map((row) => normalizeHandle(row.tracked_handle) + ":" + row.external_id)
  );
  const snapshots = buildEngagementSnapshotRows(snapshotRecords, {
    organizationId,
    profilesByHandle,
    enabledTicHandles: enabledHandles,
    postKeys,
    collectionRunId: null
  });

  const handles = [...new Set(prepared.rows.map((row) => row.tracked_handle))].sort();
  console.log("Target project: " + expectedRef + " / Aspire organization: " + organizationId);
  console.log("Aspire Lifestyle X posts/replies to upsert: " + prepared.rows.length);
  console.log("Tracked handles: " + handles.join(", "));
  console.log("Engagement snapshots to upsert: " + snapshots.rows.length);
  console.log("Unmatched snapshot profiles: " + snapshots.unmatchedProfiles);
  console.log("Deduplicated source rows: " + prepared.duplicateRowsMerged);

  if (args.dryRun) {
    console.log("Dry run: no Supabase rows were written.");
    return;
  }

  const manifestPath = path.join(root, "data/output/window-manifest-aspire_lifestyle-365d.json");
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : null;
  const runConfig = {
    sourceSystem: "X_scrap",
    domainId: DOMAIN_ID,
    inputFile: path.relative(root, inputPath).split(path.sep).join("/"),
    snapshotsFile: snapshotPath ? path.relative(root, snapshotPath).split(path.sep).join("/") : null,
    sourceWindow: manifest?.window || null,
    sourceCounts: manifest?.activeDataset || manifest?.counts || null,
    trackedHandles: handles,
    notes: [
      "Raw X source records are preserved without AI rewriting.",
      "External authors remain authors; they are not automatically labelled customers.",
      "Visible engagement counts are timestamped observations, not verified lifetime totals.",
      "Only the Aspire organization and its competitor registry are eligible for this sync."
    ]
  };

  const runRows = await apiRequest(baseUrl, apiKey, "social_collection_runs", {
    method: "POST",
    body: [{
      organization_id: organizationId,
      platform: "x",
      mode: "mixed",
      status: "running",
      requested_limit: prepared.rows.length,
      posts_fetched: prepared.rows.length,
      posts_upserted: 0,
      profiles_checked: handles.length,
      estimated_cost_usd: 0,
      actual_cost_usd: 0,
      query_text: "X_scrap Aspire Lifestyle raw conversation archive import",
      config: runConfig
    }],
    prefer: "return=representation"
  });
  const runId = runRows?.[0]?.id;
  if (!runId) throw new Error("Lifestyle Supabase did not return the collection run ID.");

  try {
    const postRows = prepared.rows.map((row) => ({ ...row, collection_run_id: runId }));
    const postCount = await upsertBatches(
      baseUrl,
      apiKey,
      "social_posts",
      postRows,
      "organization_id,competitor_id,platform,external_id",
      (done, total) => console.log("Lifestyle X posts upserted: " + done + "/" + total)
    );

    const snapshotRows = snapshots.rows.map((row) => ({ ...row, collection_run_id: runId }));
    const snapshotCount = await upsertBatches(
      baseUrl,
      apiKey,
      "social_post_engagement_snapshots",
      snapshotRows,
      "organization_id,competitor_id,platform,external_id,snapshot_at",
      (done, total) => console.log("Lifestyle engagement snapshots upserted: " + done + "/" + total)
    );

    const finalConfig = {
      ...runConfig,
      syncResult: {
        sourceRows: sourceRecords.length,
        postsPrepared: prepared.rows.length,
        postsUpserted: postCount,
        engagementSnapshotsPrepared: snapshots.rows.length,
        engagementSnapshotsUpserted: snapshotCount,
        unmatchedSnapshotProfiles: snapshots.unmatchedProfiles,
        filteredSnapshotRows: snapshots.filteredOut,
        duplicateRowsMerged: prepared.duplicateRowsMerged
      }
    };
    await apiRequest(baseUrl, apiKey, "social_collection_runs", {
      method: "PATCH",
      params: { id: "eq." + runId, organization_id: "eq." + organizationId },
      body: {
        status: "succeeded",
        posts_upserted: postCount,
        completed_at: new Date().toISOString(),
        config: finalConfig
      },
      prefer: "return=minimal"
    });

    console.log(JSON.stringify({
      status: "succeeded",
      collectionRunId: runId,
      postsUpserted: postCount,
      engagementSnapshotsUpserted: snapshotCount,
      trackedHandles: handles,
      outputTarget: "lifestyle_rivalmap / Aspire / public.social_posts",
      rawContentPreserved: true
    }, null, 2));
  } catch (error) {
    await apiRequest(baseUrl, apiKey, "social_collection_runs", {
      method: "PATCH",
      params: { id: "eq." + runId, organization_id: "eq." + organizationId },
      body: {
        status: "failed",
        error_message: String(error.message || error).slice(0, 2000),
        completed_at: new Date().toISOString()
      },
      prefer: "return=minimal"
    }).catch((updateError) => console.error("Could not mark failed Lifestyle run: " + updateError.message));
    throw error;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error("Lifestyle X to Supabase sync failed: " + error.message);
    process.exitCode = 1;
  });
}
