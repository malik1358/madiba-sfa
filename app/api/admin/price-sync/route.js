import { NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRole } from "../../../lib/moduleAccess.js";
import { hashOfflineDataContent, publishOfflineDataUpdate } from "../../../lib/offlineDataBroadcast.js";
import { recordItemPriceHistory } from "../../../lib/itemPriceHistory.js";
import { isBuildingMaterialItem, parseCsvToRows, parsePricePayload } from "../../../lib/pricePayload.js";
import { PRICE_SHEET_GID, PRICE_SHEET_ID, PRICE_SOURCE_URL } from "../../../lib/priceApiConfig.js";
import {
  collectSourcePricedCodes,
  keepPositivePublishedPrices,
  keepPositiveRegionPriceMaps,
  retainOnlySourcePricedCodes,
  retainOnlySourceRegionPriceMaps,
  scrubClonedRetailRegionPriceMaps,
} from "../../../lib/priceSyncPublish.js";
import { withRegionFallbacks } from "../../../lib/regionalPricing.js";

export const runtime = "nodejs";
export const maxDuration = 120;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const cronSecret = process.env.CRON_SECRET;

const CODE_CHUNK_SIZE = 200;

function normalizeSecret(value) {
  return String(value || "").trim();
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeText(value) {
  return String(value || "").trim();
}

function isPlaceholderValue(value) {
  const text = normalizeText(value).toUpperCase();
  if (!text) return true;
  if (/^REAL_(?:ITEM_NAME|CATEGORY)_FOR_[A-Z0-9/._-]+$/.test(text)) return true;
  return [
    "PUT_REAL_ITEM_NAME_HERE",
    "PUT_REAL_CATEGORY_HERE",
    "TO_MAP",
    "TBD",
    "TODO",
  ].includes(text);
}

function hasMeaningfulItemName(value, itemCode = "") {
  const text = normalizeText(value);
  if (!text) return false;
  if (isPlaceholderValue(text)) return false;
  if (/do\s*not\s*use+/i.test(text)) return false;
  if (/^[A-Z][A-Z0-9/.-]{3,20}$/i.test(text)) return false;
  if (normalizeCode(text) === normalizeCode(itemCode)) return false;
  return true;
}

function hasMeaningfulCategory(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (isPlaceholderValue(text)) return false;
  return !["UNCLASSIFIED", "N/A", "NA", "-"].includes(text.toUpperCase());
}

function chunkCodes(codes, size = CODE_CHUNK_SIZE) {
  const chunks = [];
  for (let i = 0; i < codes.length; i += size) {
    chunks.push(codes.slice(i, i + size));
  }
  return chunks;
}

async function loadItemMetadata(admin, codes) {
  const metadataByCode = new Map();
  if (!Array.isArray(codes) || codes.length === 0) return metadataByCode;

  const codeChunks = chunkCodes(codes);

  for (const chunk of codeChunks) {
    const { data, error } = await admin
      .from("items_master")
      .select("item_code,item_name,category")
      .in("item_code", chunk);

    if (error) {
      throw new Error(`items_master lookup failed: ${error.message}`);
    }

    (data || []).forEach((row) => {
      const code = normalizeCode(row.item_code);
      if (!code) return;

      const current = metadataByCode.get(code) || { item_name: "", category: "" };
      const nextName = normalizeText(row.item_name);
      const nextCategory = normalizeText(row.category);

      if (!hasMeaningfulItemName(current.item_name, code) && hasMeaningfulItemName(nextName, code)) {
        current.item_name = nextName;
      }

      if (!hasMeaningfulCategory(current.category) && hasMeaningfulCategory(nextCategory)) {
        current.category = nextCategory;
      }

      metadataByCode.set(code, current);
    });
  }

  for (const chunk of codeChunks) {
    const { data, error } = await admin
      .from("active_sales")
      .select("item_code,item_name,category,transaction_date")
      .in("item_code", chunk)
      .order("transaction_date", { ascending: false })
      .limit(2000);

    if (error) {
      throw new Error(`sales_raw lookup failed: ${error.message}`);
    }

    (data || []).forEach((row) => {
      const code = normalizeCode(row.item_code);
      if (!code) return;

      const current = metadataByCode.get(code) || { item_name: "", category: "" };
      const nextName = normalizeText(row.item_name);
      const nextCategory = normalizeText(row.category);

      if (!hasMeaningfulItemName(current.item_name, code) && hasMeaningfulItemName(nextName, code)) {
        current.item_name = nextName;
      }

      if (!hasMeaningfulCategory(current.category) && hasMeaningfulCategory(nextCategory)) {
        current.category = nextCategory;
      }

      metadataByCode.set(code, current);
    });
  }

  return metadataByCode;
}

function buildEnrichedSheetItems(parsed, metadataByCode) {
  const byCode = new Map();

  (Array.isArray(parsed.sheetItems) ? parsed.sheetItems : []).forEach((item) => {
    const code = normalizeCode(item?.item_code);
    if (!code) return;

    if (isBuildingMaterialItem(item)) return;

    byCode.set(code, {
      item_code: code,
      item_name: normalizeText(item.item_name) || code,
      category: normalizeText(item.category) || "Unclassified",
      source: "PRICE_SHEET",
    });
  });

  Object.keys(parsed.priceMap || {}).forEach((rawCode) => {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const existing = byCode.get(code) || {
      item_code: code,
      item_name: code,
      category: "Unclassified",
      source: "PRICE_MAP_ONLY",
    };

    const meta = metadataByCode.get(code) || {};
    const nextName = hasMeaningfulItemName(existing.item_name, code)
      ? normalizeText(existing.item_name)
      : (hasMeaningfulItemName(meta.item_name, code) ? normalizeText(meta.item_name) : code);

    const nextCategory = hasMeaningfulCategory(existing.category)
      ? normalizeText(existing.category)
      : (hasMeaningfulCategory(meta.category) ? normalizeText(meta.category) : "Unclassified");

    if (isBuildingMaterialItem({ item_code: code, item_name: nextName, category: nextCategory })) {
      byCode.delete(code);
      return;
    }

    byCode.set(code, {
      item_code: code,
      item_name: nextName,
      category: nextCategory,
      source: hasMeaningfulItemName(meta.item_name, code) || hasMeaningfulCategory(meta.category)
        ? "ENRICHED_CACHE"
        : existing.source,
    });
  });

  return Array.from(byCode.values());
}

function isCronAuthorized(request) {
  const expectedSecret = normalizeSecret(cronSecret);
  if (!expectedSecret) return false;

  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ")
    ? normalizeSecret(authHeader.slice(7))
    : "";
  const headerSecret = normalizeSecret(request.headers.get("x-cron-secret"));

  return bearer === expectedSecret || headerSecret === expectedSecret;
}

async function authorizePriceSync(request) {
  if (isCronAuthorized(request)) {
    return { ok: true, via: "cron" };
  }

  if (!supabaseUrl || !serviceKey) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Server configuration is incomplete." },
        { status: 500 },
      ),
    };
  }

  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }),
    };
  }

  const token = authHeader.slice(7);
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) {
    return {
      ok: false,
      response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }),
    };
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role")
    .eq("id", user.id)
    .single();

  if (profileError || !profile || !isAdminRole(profile.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Only admin can run price sync." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, via: "admin", user, profile };
}

function extractSourcePayload(body) {
  if (!body || typeof body !== "object") return null;
  if (body.payload && typeof body.payload === "object") return body.payload;
  if (body.priceMap && typeof body.priceMap === "object") return body;
  return null;
}

function extractCostingSheetCsv(body) {
  if (!body || typeof body !== "object") return "";
  const raw = body.costingSheetCsv ?? body.costing_sheet_csv ?? body.sheetCsv ?? "";
  return typeof raw === "string" ? raw : "";
}

async function readRequestBody(request) {
  const contentType = String(request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) return null;

  const text = await request.text();
  if (!text.trim()) return null;

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Request body must be valid JSON when provided.");
  }
}

async function fetchCostingSheetPayload() {
  const sheetId = String(PRICE_SHEET_ID || "").trim();
  const sheetGid = String(PRICE_SHEET_GID || "").trim();
  if (!sheetId) return null;

  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${sheetGid || "0"}`;
  const response = await fetch(exportUrl, { cache: "no-store", redirect: "follow" });
  if (!response.ok) throw new Error(`Costing sheet request failed (${response.status}).`);

  const text = await response.text();
  if (!text || /<!DOCTYPE html|<html/i.test(text.slice(0, 200))) throw new Error("Costing sheet returned no CSV data.");

  const rows = parseCsvToRows(text);
  return rows.length > 1 ? rows : null;
}

function mergeParsedCatalog(base, extra) {
  if (!extra) return base;

  return {
    ...base,
    priceMap: { ...(base.priceMap || {}), ...(extra.priceMap || {}) },
    regionPriceMaps: {
      riyadh: { ...(base.regionPriceMaps?.riyadh || {}), ...(extra.regionPriceMaps?.riyadh || {}) },
      dammam: { ...(base.regionPriceMaps?.dammam || {}), ...(extra.regionPriceMaps?.dammam || {}) },
      jeddah: { ...(base.regionPriceMaps?.jeddah || {}), ...(extra.regionPriceMaps?.jeddah || {}) },
    },
    retailRegionPriceMaps: {
      riyadh: { ...(base.retailRegionPriceMaps?.riyadh || {}), ...(extra.retailRegionPriceMaps?.riyadh || {}) },
      dammam: { ...(base.retailRegionPriceMaps?.dammam || {}), ...(extra.retailRegionPriceMaps?.dammam || {}) },
      jeddah: { ...(base.retailRegionPriceMaps?.jeddah || {}), ...(extra.retailRegionPriceMaps?.jeddah || {}) },
    },
    cashDiscountMap: { ...(base.cashDiscountMap || {}), ...(extra.cashDiscountMap || {}) },
    valueDiscountMap: { ...(base.valueDiscountMap || {}), ...(extra.valueDiscountMap || {}) },
    cbmPerCtnMap: { ...(base.cbmPerCtnMap || {}), ...(extra.cbmPerCtnMap || {}) },
    sheetItems: [
      ...(Array.isArray(extra.sheetItems) ? extra.sheetItems : []),
      ...(Array.isArray(base.sheetItems) ? base.sheetItems : []),
    ],
  };
}

async function runSync(sourcePayload = null, { costingSheetCsv = "" } = {}) {
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Server configuration is incomplete.");
  }

  let payload = sourcePayload;
  const syncWarnings = [];

  if (!payload) {
    const response = await fetch(PRICE_SOURCE_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Price source failed with ${response.status}`);
    }

    const sourceContentType = String(response.headers.get("content-type") || "").toLowerCase();
    const sourceText = await response.text();

    try {
      payload = JSON.parse(sourceText);
    } catch {
      const snippet = sourceText.slice(0, 180).replace(/\s+/g, " ").trim();
      throw new Error(
        `Price source returned non-JSON content (content-type: ${sourceContentType || "unknown"}). ` +
        `First bytes: ${snippet || "(empty response)"}`
      );
    }
  }

  let parsed = parsePricePayload(payload || {});
  const sourcePricedCodes = collectSourcePricedCodes(payload || {});
  let costingSheetEnrichment = "skipped";

  // Always try costing-sheet CSV enrichment so Jeddah retail (column CL) can
  // overwrite a stale Apps Script feed that still reads wholesale CJ as retail.
  try {
    let sheetRows = null;
    const uploadedCsv = String(costingSheetCsv || "").trim();
    if (uploadedCsv) {
      sheetRows = parseCsvToRows(uploadedCsv);
      if (!(sheetRows.length > 1)) {
        throw new Error("Uploaded costing sheet CSV had no data rows.");
      }
      costingSheetEnrichment = "uploaded_csv";
    } else {
      sheetRows = await fetchCostingSheetPayload();
      if (sheetRows) costingSheetEnrichment = "fetched_csv";
    }

    if (sheetRows) {
      const enriched = parsePricePayload(sheetRows);
      parsed = mergeParsedCatalog(parsed, enriched);
      collectSourcePricedCodes({
        priceMap: enriched.priceMap,
        regionPriceMaps: enriched.regionPriceMaps,
        retailRegionPriceMaps: enriched.retailRegionPriceMaps,
      }).forEach((code) => sourcePricedCodes.add(code));
    }
  } catch (error) {
    costingSheetEnrichment = "failed";
    console.error("Costing sheet enrichment failed:", error.message);
    syncWarnings.push(`Costing sheet enrichment failed: ${error.message}`);
  }

  if (!parsed.priceMap || Object.keys(parsed.priceMap).length === 0) {
    throw new Error("Price source returned no prices.");
  }

  const scrubbed = scrubClonedRetailRegionPriceMaps(
    parsed.retailRegionPriceMaps,
    parsed.regionPriceMaps,
  );
  parsed.retailRegionPriceMaps = scrubbed.retailRegionPriceMaps;
  scrubbed.warnings.forEach((warning) => syncWarnings.push(warning));

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Publish only Google Sheet / costing-workbook rates. Never invent prices from
  // active_sales history, previous cache, or PRICE_CODE_ALIASES for codes the
  // source payload did not price (e.g. stock-out A003946 must not inherit A006297).
  parsed.priceMap = retainOnlySourcePricedCodes(
    keepPositivePublishedPrices(parsed.priceMap),
    sourcePricedCodes,
  );
  parsed.regionPriceMaps = retainOnlySourceRegionPriceMaps(
    keepPositiveRegionPriceMaps(parsed.regionPriceMaps),
    sourcePricedCodes,
  );
  parsed.retailRegionPriceMaps = retainOnlySourceRegionPriceMaps(
    keepPositiveRegionPriceMaps(parsed.retailRegionPriceMaps),
    sourcePricedCodes,
  );

  const codes = Object.keys(parsed.priceMap || {}).map((value) => normalizeCode(value)).filter(Boolean);
  const metadataByCode = await loadItemMetadata(admin, codes);

  Object.keys(parsed.priceMap || {}).forEach((rawCode) => {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const metadata = metadataByCode.get(code) || {};
    if (isBuildingMaterialItem({
      item_code: code,
      item_name: metadata.item_name,
      category: metadata.category,
    })) {
      delete parsed.priceMap[rawCode];
    }
  });

  parsed.priceMap = retainOnlySourcePricedCodes(
    keepPositivePublishedPrices(parsed.priceMap),
    sourcePricedCodes,
  );
  parsed.regionPriceMaps = retainOnlySourceRegionPriceMaps(
    keepPositiveRegionPriceMaps(parsed.regionPriceMaps),
    sourcePricedCodes,
  );
  parsed.retailRegionPriceMaps = retainOnlySourceRegionPriceMaps(
    keepPositiveRegionPriceMaps(parsed.retailRegionPriceMaps),
    sourcePricedCodes,
  );

  const enrichedSheetItems = buildEnrichedSheetItems(parsed, metadataByCode);

  const nowIso = new Date().toISOString();
  const priceCount = Object.keys(parsed.priceMap).length;

  const regionPriceMaps = withRegionFallbacks(parsed.regionPriceMaps, parsed.priceMap);

  const snapshotRow = {
    source_url: PRICE_SOURCE_URL,
    payload,
    price_map: parsed.priceMap,
    price_count: priceCount,
    created_at: nowIso,
  };

  let { error: snapshotError } = await admin.from("price_catalog_snapshots").insert(snapshotRow);

  // Older databases may not have price_map on snapshots yet.
  if (snapshotError && /price_map/i.test(String(snapshotError.message || ""))) {
    delete snapshotRow.price_map;
    ({ error: snapshotError } = await admin.from("price_catalog_snapshots").insert(snapshotRow));
  }

  if (snapshotError) {
    throw new Error(`Snapshot write failed: ${snapshotError.message}`);
  }

  const { error: cacheError } = await admin.from("price_catalog_cache").upsert(
    {
      cache_key: "default",
      price_map: parsed.priceMap,
      sheet_items: enrichedSheetItems,
      source_synced_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: "cache_key" }
  );

  if (cacheError) {
    throw new Error(`Cache write failed: ${cacheError.message}`);
  }

  const { error: rulesError } = await admin.from("price_catalog_cache").upsert(
    {
      cache_key: "pricing_rules",
      price_map: {
        regionPriceMaps,
        retailRegionPriceMaps: parsed.retailRegionPriceMaps || {},
        cashDiscountMap: parsed.cashDiscountMap || {},
        valueDiscountMap: parsed.valueDiscountMap || {},
        cbmPerCtnMap: parsed.cbmPerCtnMap || {},
      },
      sheet_items: [],
      source_synced_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: "cache_key" }
  );

  if (rulesError) {
    throw new Error(`Pricing rules cache write failed: ${rulesError.message}`);
  }

  let historyInserted = 0;
  try {
    const historyResult = await recordItemPriceHistory(admin, {
      regionPriceMaps,
      recordedAt: nowIso,
      source: "price_sync",
    });
    historyInserted = Number(historyResult?.inserted || 0);
  } catch (historyError) {
    console.error("Item price history write failed:", historyError);
  }

  return {
    ok: true,
    syncedAt: nowIso,
    priceCount,
    sheetItemCount: enrichedSheetItems.length,
    cashDiscountCount: Object.keys(parsed.cashDiscountMap || {}).length,
    valueDiscountCount: Object.keys(parsed.valueDiscountMap || {}).length,
    cbmPerCtnCount: Object.keys(parsed.cbmPerCtnMap || {}).length,
    historyInserted,
    sourceUrlUsed: PRICE_SOURCE_URL,
    sourceGeneratedAt: normalizeText(payload?.generatedAt) || null,
    sourceMode: sourcePayload ? "provided_payload" : "fetched_from_source",
    costingSheetEnrichment,
    scrubbedRetailRegions: scrubbed.scrubbedRegions,
    warnings: syncWarnings,
    contentHash: hashOfflineDataContent({
      priceMap: parsed.priceMap,
      regionPriceMaps,
      retailRegionPriceMaps: parsed.retailRegionPriceMaps || {},
      cashDiscountMap: parsed.cashDiscountMap || {},
      valueDiscountMap: parsed.valueDiscountMap || {},
      cbmPerCtnMap: parsed.cbmPerCtnMap || {},
    }),
  };
}

export async function POST(request) {
  try {
    const access = await authorizePriceSync(request);
    if (!access.ok) {
      return access.response;
    }

    const body = await readRequestBody(request);
    const result = await runSync(extractSourcePayload(body), {
      costingSheetCsv: extractCostingSheetCsv(body),
    });
    after(async () => {
      try {
        if (!supabaseUrl || !serviceKey) return;
        const admin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await publishOfflineDataUpdate(admin, {
          trigger: "price-sync",
          kinds: ["prices", "schemes"],
          contentHash: result.contentHash,
        });
      } catch (publishError) {
        console.error("Offline data publish after price sync failed:", publishError);
      }
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error.message || "Price sync failed." },
      { status: 500 }
    );
  }
}

export async function GET(request) {
  return POST(request);
}
