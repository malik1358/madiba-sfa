/**
 * One-off production read: gaps between consecutive invoice PDF uploads
 * for Jenil and Shreyans over the last N days.
 *
 * Env: BACKUP_SUPABASE_URL + BACKUP_SUPABASE_SERVICE_ROLE_KEY
 * Optional: DAYS (default 4), AS_OF (ISO timestamp)
 */
import { createClient } from "@supabase/supabase-js";

const META_PAGE = 1000;
const TARGET_NAMES = ["jenil", "shreyans", "shreyansh"];
const DAYS = Math.max(1, Number(process.env.DAYS || 4) || 4);

function parseMeta(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function avg(nums) {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function ksaStamp(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function matchesTargetName(name) {
  const n = String(name || "").trim().toLowerCase();
  return TARGET_NAMES.some((t) => n.includes(t));
}

async function loadAllMeta(admin) {
  const rows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .like("setting_key", "order_invoice_meta:%")
      .order("setting_key", { ascending: true })
      .range(offset, offset + META_PAGE - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < META_PAGE) break;
    offset += META_PAGE;
  }
  return rows;
}

function summarizeGaps(uploads) {
  const gaps = [];
  for (let i = 1; i < uploads.length; i += 1) {
    const prev = uploads[i - 1];
    const curr = uploads[i];
    const gapMs = curr.uploadedMs - prev.uploadedMs;
    gaps.push({
      fromOrder: prev.orderNumber || prev.orderId,
      toOrder: curr.orderNumber || curr.orderId,
      fromAt: prev.uploadedAt,
      toAt: curr.uploadedAt,
      gapMs,
      gapLabel: formatDuration(gapMs),
    });
  }
  const gapMsList = gaps.map((g) => g.gapMs);
  return {
    uploadCount: uploads.length,
    gapCount: gaps.length,
    avgGapMs: avg(gapMsList),
    medianGapMs: median(gapMsList),
    minGapMs: gapMsList.length ? Math.min(...gapMsList) : null,
    maxGapMs: gapMsList.length ? Math.max(...gapMsList) : null,
    gaps,
    uploads,
  };
}

async function main() {
  const supabaseUrl = String(process.env.BACKUP_SUPABASE_URL || "").replace(/\/$/, "");
  const serviceKey = String(process.env.BACKUP_SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing BACKUP_SUPABASE_URL or BACKUP_SUPABASE_SERVICE_ROLE_KEY");
  }

  const asOf = process.env.AS_OF ? new Date(process.env.AS_OF) : new Date();
  if (!Number.isFinite(asOf.getTime())) throw new Error("Invalid AS_OF");
  const since = new Date(asOf.getTime() - DAYS * 24 * 60 * 60 * 1000);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: profiles, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,is_active")
    .order("salesman_name", { ascending: true });
  if (profileError) throw profileError;

  const targets = (profiles || []).filter((p) => matchesTargetName(p.salesman_name));
  if (!targets.length) {
    console.log(JSON.stringify({
      ok: false,
      error: "No profiles matched Jenil/Shreyans",
      sampleNames: (profiles || []).slice(0, 30).map((p) => p.salesman_name),
    }, null, 2));
    process.exit(1);
  }

  const targetById = new Map(targets.map((p) => [String(p.id), p]));
  const metaRows = await loadAllMeta(admin);
  const uploads = [];

  for (const row of metaRows) {
    const meta = parseMeta(row.setting_value);
    if (!meta) continue;
    const uploadedAt = String(meta.invoiceUploadedAt || "").trim();
    const uploadedBy = String(meta.invoiceUploadedBy || "").trim();
    if (!uploadedAt || !uploadedBy || !targetById.has(uploadedBy)) continue;
    const uploadedMs = Date.parse(uploadedAt);
    if (!Number.isFinite(uploadedMs)) continue;
    if (uploadedMs < since.getTime() || uploadedMs > asOf.getTime()) continue;
    const orderId = String(meta.orderId || String(row.setting_key || "").replace(/^order_invoice_meta:/, "")).trim();
    uploads.push({
      orderId,
      uploadedAt,
      uploadedMs,
      uploadedBy,
      person: targetById.get(uploadedBy)?.salesman_name || uploadedBy,
      salesmanCode: targetById.get(uploadedBy)?.salesman_code || "",
      filePath: String(meta.invoiceFilePath || "").trim(),
    });
  }

  uploads.sort((a, b) => a.uploadedMs - b.uploadedMs);

  const orderIds = [...new Set(uploads.map((u) => u.orderId).filter(Boolean))];
  const orderMap = new Map();
  for (let i = 0; i < orderIds.length; i += 200) {
    const chunk = orderIds.slice(i, i + 200);
    const { data, error } = await admin
      .from("sales_orders")
      .select("id,order_number,customer_code,customer_name,salesman_code,salesman_name")
      .in("id", chunk);
    if (error) throw error;
    (data || []).forEach((o) => orderMap.set(String(o.id), o));
  }

  for (const upload of uploads) {
    const order = orderMap.get(upload.orderId);
    upload.orderNumber = order?.order_number || "";
    upload.customerCode = order?.customer_code || "";
    upload.customerName = order?.customer_name || "";
    upload.orderSalesman = order?.salesman_name || order?.salesman_code || "";
  }

  const byPerson = new Map();
  for (const upload of uploads) {
    const key = upload.person;
    if (!byPerson.has(key)) byPerson.set(key, []);
    byPerson.get(key).push(upload);
  }

  const people = [];
  for (const [person, list] of [...byPerson.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const summary = summarizeGaps(list);
    people.push({
      person,
      salesmanCode: list[0]?.salesmanCode || "",
      uploadCount: summary.uploadCount,
      gapCount: summary.gapCount,
      avgGap: formatDuration(summary.avgGapMs),
      medianGap: formatDuration(summary.medianGapMs),
      minGap: formatDuration(summary.minGapMs),
      maxGap: formatDuration(summary.maxGapMs),
      avgGapMs: summary.avgGapMs,
      medianGapMs: summary.medianGapMs,
      minGapMs: summary.minGapMs,
      maxGapMs: summary.maxGapMs,
      timeline: list.map((u, idx) => ({
        n: idx + 1,
        atKsa: ksaStamp(u.uploadedAt),
        order: u.orderNumber || u.orderId,
        customer: [u.customerCode, u.customerName].filter(Boolean).join(" "),
        gapFromPrevious: idx === 0 ? "-" : formatDuration(u.uploadedMs - list[idx - 1].uploadedMs),
      })),
      gaps: summary.gaps.map((g) => ({
        from: g.fromOrder,
        to: g.toOrder,
        fromKsa: ksaStamp(g.fromAt),
        toKsa: ksaStamp(g.toAt),
        gap: g.gapLabel,
        gapMs: g.gapMs,
      })),
    });
  }

  const result = {
    ok: true,
    window: {
      days: DAYS,
      sinceIso: since.toISOString(),
      asOfIso: asOf.toISOString(),
      sinceKsa: ksaStamp(since.toISOString()),
      asOfKsa: ksaStamp(asOf.toISOString()),
    },
    matchedProfiles: targets.map((p) => ({
      id: p.id,
      name: p.salesman_name,
      code: p.salesman_code,
      role: p.role,
      active: p.is_active,
    })),
    totalUploads: uploads.length,
    people,
  };

  console.log(JSON.stringify(result, null, 2));

  const lines = [];
  lines.push(`# Invoice upload gaps (last ${DAYS} days)`);
  lines.push("");
  lines.push(`Window (KSA): ${result.window.sinceKsa} → ${result.window.asOfKsa}`);
  lines.push("");
  for (const person of people) {
    lines.push(`## ${person.person} (${person.salesmanCode || "no code"})`);
    lines.push(`- Uploads: **${person.uploadCount}**`);
    lines.push(`- Gaps between uploads: **${person.gapCount}**`);
    lines.push(`- Average gap: **${person.avgGap}**`);
    lines.push(`- Median gap: **${person.medianGap}**`);
    lines.push(`- Fastest / slowest gap: **${person.minGap}** / **${person.maxGap}**`);
    lines.push("");
    lines.push("| # | Uploaded (KSA) | Gap from previous | Order | Customer |");
    lines.push("|---:|---|---|---|---|");
    for (const row of person.timeline) {
      lines.push(`| ${row.n} | ${row.atKsa} | ${row.gapFromPrevious} | ${row.order} | ${row.customer} |`);
    }
    lines.push("");
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs");
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  }
}

main().catch((error) => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
