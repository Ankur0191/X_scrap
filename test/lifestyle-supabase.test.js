import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveThreadPipelineFiles } from "../src/intelligence/thread-pipeline.js";
import { buildSocialPostRows } from "../scripts/sync-x-to-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(fs.readFileSync(path.join(root, "config/competitors.json"), "utf8"));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("Aspire Lifestyle X registry is separate from TIC and maps every enabled profile", () => {
  const lifestyle = config.competitors.filter((item) => item.domainId === "aspire_lifestyle" && item.enabled);
  assert.deepEqual(
    lifestyle.map((item) => item.username).sort(),
    ["AmericanExpress", "Mastercard", "Visa", "tenlifestyle"].sort()
  );
  for (const account of lifestyle) {
    assert.ok(account.profileUrl.startsWith("https://x.com/"));
    assert.ok(account.supabaseCompetitorSlug);
  }
  const disabledCandidates = config.competitors.filter((item) =>
    item.domainId === "aspire_lifestyle" && !item.enabled
  );
  assert.deepEqual(
    disabledCandidates.map((item) => item.username).sort(),
    ["Collinson", "OneConcierge", "Q_LDN", "siennacharles", "sincura"].sort()
  );
  assert.ok(config.competitors.some((item) => item.domainId === "tic" && item.username === "SGS_SA"));
});

test("Aspire Lifestyle scripts use their own domain-filtered archive", () => {
  const files = resolveThreadPipelineFiles({ domainId: "aspire_lifestyle", windowDays: 365 });
  assert.equal(files.posts, "posts-aspire_lifestyle-365d.jsonl");
  assert.equal(files.queue, "thread-queue-aspire_lifestyle-365d.jsonl");
  assert.equal(files.conversation, "conversations-aspire_lifestyle-365d.jsonl");
  assert.equal(files.windowManifest, "window-manifest-aspire_lifestyle-365d.json");
  for (const name of [
    "collect:lifestyle",
    "backfill:lifestyle:year",
    "build:lifestyle:window",
    "build:thread-queue:lifestyle",
    "collect:threads:lifestyle",
    "build:conversations:lifestyle",
    "sync:supabase:lifestyle"
  ]) {
    assert.ok(packageJson.scripts[name], "missing package script " + name);
  }
});

test("shared post builder preserves the requested domain in X metadata", () => {
  const built = buildSocialPostRows([{
    trackedCompetitor: "americanexpress",
    id: "1867000000000000000",
    authorUsername: "AmericanExpress",
    text: "A sample public post",
    createdAt: "2026-11-28T10:00:00.000Z",
    url: "https://x.com/AmericanExpress/status/1867000000000000000",
    metrics: { likes: 12 }
  }], {
    organizationId: "a16128cf-ec00-41b6-a3cb-d6c1600ea356",
    profilesByHandle: new Map([
      ["americanexpress", {
        competitor_id: "d0e6075c-8fbc-4ae3-ae72-6e1bd7a18a5b"
      }]
    ]),
    enabledHandles: new Set(["americanexpress"]),
    collectionRunId: null,
    sourceFile: "data/output/conversations-aspire_lifestyle-365d.jsonl",
    domainId: "aspire_lifestyle"
  });

  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0].organization_id, "a16128cf-ec00-41b6-a3cb-d6c1600ea356");
  assert.equal(built.rows[0].competitor_id, "d0e6075c-8fbc-4ae3-ae72-6e1bd7a18a5b");
  assert.equal(built.rows[0].metadata.x_scrap.domainId, "aspire_lifestyle");
  assert.equal(built.rows[0].tracked_handle, "americanexpress");
});

test("legacy TIC option remains supported by the shared post builder", () => {
  const built = buildSocialPostRows([{
    trackedCompetitor: "sgs_sa",
    id: "1867000000000000001",
    authorUsername: "SGS_SA",
    text: "Sample TIC post",
    createdAt: "2026-11-28T10:00:00.000Z"
  }], {
    organizationId: "00000000-0000-0000-0000-000000000001",
    profilesByHandle: new Map([
      ["sgs_sa", { competitor_id: "00000000-0000-0000-0000-000000000002" }]
    ]),
    enabledTicHandles: new Set(["sgs_sa"]),
    collectionRunId: null,
    sourceFile: "data/output/conversations-tic-184d.jsonl"
  });

  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0].metadata.x_scrap.domainId, "tic");
});
