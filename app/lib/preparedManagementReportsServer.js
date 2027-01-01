import { loadActiveCustomersReport } from "./activeCustomersServer.js";
import { buildOutstandingAnnualRebateReport } from "./annualRebateSchemeServer.js";
import { loadExpectedCollectionReport, clearExpectedCollectionReportCache } from "./expectedCollectionReportServer.js";
import { loadExpectedStockedSalesReport } from "./expectedStockedSalesServer.js";
import { loadInterCityStockTransferReport } from "./interCityStockTransferServer.js";
import { loadItemsSoldAtLossReport } from "./itemsSoldAtLossServer.js";
import { loadLedgerInvoicesReport } from "./ledgerInvoicesReportServer.js";
import { loadLocalRepeatOrderReport } from "./localRepeatOrderServer.js";
import {
  PREPARED_REPORT_DIRTY_KEY,
  PREPARED_REPORT_IDS,
  PREPARED_REPORT_MAX_CHARS,
  deserializePreparedManagementReport,
  filterAnnualRebatePreparedReport,
  filterItemsSoldAtLossPreparedReport,
  filterLocalRepeatPreparedReport,
  ledgerInvoicesPreparedRange,
  preparedPayloadMatchesRequest,
  preparedReportAsOfDate,
  preparedReportNeedsRebuild,
  preparedReportSettingKey,
  reportsForPreparedTrigger,
  serializePreparedManagementReport,
} from "./preparedManagementReports.js";
import { loadReturnsAboveSalesReport } from "./returnsAboveSalesServer.js";
import { getKsaDateString } from "./workdayActivity.js";

const ANNUAL_REBATE_SCHEME_YEAR = 2026;

async function readSettingJson(admin, key) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();
  if (error) throw error;
  const raw = data?.setting_value;
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

async function writeSettingJson(admin, key, value) {
  const encoded = JSON.stringify(value);
  if (encoded.length > PREPARED_REPORT_MAX_CHARS) {
    throw new Error(`Prepared report ${key} is too large to store.`);
  }
  const { error } = await admin.from("system_settings").upsert({
    setting_key: key,
    setting_value: encoded,
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

export async function readPreparedManagementReport(admin, reportId) {
  const raw = await readSettingJson(admin, preparedReportSettingKey(reportId));
  return deserializePreparedManagementReport(raw);
}

export async function readPreparedReportDirty(admin) {
  const raw = await readSettingJson(admin, PREPARED_REPORT_DIRTY_KEY);
  const ids = Array.isArray(raw?.reportIds) ? raw.reportIds : [];
  return {
    reportIds: ids.filter((id) => PREPARED_REPORT_IDS.includes(id)),
    trigger: String(raw?.trigger || ""),
    markedAt: String(raw?.markedAt || ""),
  };
}

export async function markPreparedReportsDirty(admin, trigger = "all") {
  const nextIds = reportsForPreparedTrigger(trigger);
  const current = await readPreparedReportDirty(admin).catch(() => ({ reportIds: [] }));
  const reportIds = [...new Set([...(current.reportIds || []), ...nextIds])];
  await writeSettingJson(admin, PREPARED_REPORT_DIRTY_KEY, {
    reportIds,
    trigger: String(trigger || "all"),
    markedAt: new Date().toISOString(),
  });
  return reportIds;
}

async function clearPreparedReportsDirty(admin, rebuiltIds = []) {
  const current = await readPreparedReportDirty(admin).catch(() => ({ reportIds: [] }));
  const remaining = (current.reportIds || []).filter((id) => !rebuiltIds.includes(id));
  await writeSettingJson(admin, PREPARED_REPORT_DIRTY_KEY, {
    reportIds: remaining,
    trigger: remaining.length ? current.trigger : "",
    markedAt: remaining.length ? current.markedAt : "",
  });
  return remaining;
}

async function buildPreparedReportPayload(admin, reportId, { now = new Date() } = {}) {
  const today = getKsaDateString(now);
  if (reportId === "expectedCollection") {
    clearExpectedCollectionReportCache();
    return loadExpectedCollectionReport(admin, { todayIso: today });
  }
  if (reportId === "expectedStockedSales") {
    return loadExpectedStockedSalesReport(admin, { now });
  }
  if (reportId === "activeCustomers") {
    return loadActiveCustomersReport(admin, { asOfDate: today });
  }
  if (reportId === "returnsAboveSales") {
    return loadReturnsAboveSalesReport(admin);
  }
  if (reportId === "interCityStockTransfer") {
    return loadInterCityStockTransferReport(admin, { now });
  }
  if (reportId === "localRepeatOrder") {
    return loadLocalRepeatOrderReport(admin, { now, includeOk: true });
  }
  if (reportId === "annualRebate") {
    return buildOutstandingAnnualRebateReport(admin, {
      year: ANNUAL_REBATE_SCHEME_YEAR,
      onlyWithRebate: false,
    });
  }
  if (reportId === "ledgerInvoices") {
    const range = ledgerInvoicesPreparedRange(today);
    return loadLedgerInvoicesReport(admin, {
      from: range.from,
      to: range.to,
      todayIso: today,
    });
  }
  if (reportId === "itemsSoldAtLoss") {
    return loadItemsSoldAtLossReport(admin, { dateFrom: "", dateTo: "" });
  }
  throw new Error(`Unknown prepared report ${reportId}.`);
}

export async function rebuildPreparedManagementReport(admin, reportId, {
  trigger = "manual",
  now = new Date(),
} = {}) {
  const payload = await buildPreparedReportPayload(admin, reportId, { now });
  const stored = serializePreparedManagementReport({
    reportId,
    payload,
    asOfDate: preparedReportAsOfDate(now),
    trigger,
  });
  await writeSettingJson(admin, preparedReportSettingKey(reportId), stored);
  return stored;
}

export async function rebuildPreparedManagementReports(admin, {
  trigger = "all",
  reportIds = null,
  now = new Date(),
  timeBudgetMs = 240000,
  force = false,
} = {}) {
  const started = Date.now();
  const today = preparedReportAsOfDate(now);
  const uploadTrigger = ["sales", "outstanding", "receipts", "eod", "discontinued", "legal", "all"].includes(String(trigger || ""));
  if (uploadTrigger) {
    await markPreparedReportsDirty(admin, trigger);
  }
  const dirty = await readPreparedReportDirty(admin);
  const wanted = Array.isArray(reportIds) && reportIds.length
    ? reportIds.filter((id) => PREPARED_REPORT_IDS.includes(id))
    : reportsForPreparedTrigger(trigger);
  const rebuilt = [];
  const skipped = [];
  const failed = [];
  const remaining = [];

  for (const reportId of wanted) {
    if (Date.now() - started > timeBudgetMs) {
      remaining.push(reportId);
      continue;
    }
    try {
      const stored = await readPreparedManagementReport(admin, reportId);
      if (!force && !preparedReportNeedsRebuild(stored, {
        reportId,
        today,
        dirtyIds: dirty.reportIds,
      })) {
        skipped.push(reportId);
        continue;
      }
      await rebuildPreparedManagementReport(admin, reportId, { trigger, now });
      rebuilt.push(reportId);
    } catch (error) {
      failed.push({ reportId, error: String(error?.message || error) });
      remaining.push(reportId);
    }
  }

  const leftover = await clearPreparedReportsDirty(admin, rebuilt.concat(skipped));
  return {
    trigger,
    asOfDate: today,
    rebuilt,
    skipped,
    failed,
    remaining: [...new Set([...remaining, ...leftover])],
    elapsedMs: Date.now() - started,
  };
}

function presentPreparedPayload(reportId, payload, request = {}) {
  if (reportId === "annualRebate") {
    return filterAnnualRebatePreparedReport(payload, {
      onlyWithRebate: Boolean(request.onlyWithRebate),
    });
  }
  if (reportId === "localRepeatOrder") {
    return filterLocalRepeatPreparedReport(payload, {
      includeOk: Boolean(request.includeOk),
    });
  }
  if (reportId === "itemsSoldAtLoss") {
    return filterItemsSoldAtLossPreparedReport(payload, {
      dateFrom: request.dateFrom || "",
      dateTo: request.dateTo || "",
    });
  }
  return payload;
}

async function livePayloadForRequest(admin, reportId, request = {}) {
  if (reportId === "expectedCollection") {
    return loadExpectedCollectionReport(admin, {
      month: request.month || "",
      todayIso: request.todayIso || "",
    });
  }
  if (reportId === "annualRebate") {
    return buildOutstandingAnnualRebateReport(admin, {
      year: Number(request.year || ANNUAL_REBATE_SCHEME_YEAR),
      onlyWithRebate: Boolean(request.onlyWithRebate),
    });
  }
  if (reportId === "ledgerInvoices") {
    return loadLedgerInvoicesReport(admin, {
      from: request.from || "",
      to: request.to || "",
      todayIso: request.todayIso || getKsaDateString(),
    });
  }
  if (reportId === "localRepeatOrder") {
    return loadLocalRepeatOrderReport(admin, { includeOk: Boolean(request.includeOk) });
  }
  if (reportId === "itemsSoldAtLoss") {
    return loadItemsSoldAtLossReport(admin, {
      dateFrom: request.dateFrom || "",
      dateTo: request.dateTo || "",
    });
  }
  return buildPreparedReportPayload(admin, reportId);
}

/**
 * Serve a stored upload-bound report. Live compute runs only when the snapshot
 * is missing or the request asks for a slice that was not prepared.
 */
function requestUsesPreparedSlice(reportId, request = {}) {
  if (reportId === "annualRebate") {
    return !String(request.customerCode || "").trim()
      && Number(request.year || ANNUAL_REBATE_SCHEME_YEAR) === ANNUAL_REBATE_SCHEME_YEAR;
  }
  if (reportId === "ledgerInvoices") {
    const today = String(request.todayIso || getKsaDateString()).slice(0, 10);
    const defaults = ledgerInvoicesPreparedRange(today);
    const from = String(request.from || defaults.from).slice(0, 10);
    const to = String(request.to || defaults.to).slice(0, 10);
    return from === defaults.from && to === defaults.to;
  }
  if (reportId === "expectedCollection") {
    return !String(request.month || "").trim();
  }
  return true;
}

export async function servePreparedManagementReport(admin, reportId, request = {}) {
  const stored = await readPreparedManagementReport(admin, reportId).catch(() => null);
  if (stored?.payload && preparedPayloadMatchesRequest(reportId, stored.payload, request)) {
    return {
      ...presentPreparedPayload(reportId, stored.payload, request),
      servedFromPrepared: true,
      preparedAt: stored.preparedAt,
      preparedAsOfDate: stored.asOfDate,
    };
  }

  if (!requestUsesPreparedSlice(reportId, request)) {
    const payload = await livePayloadForRequest(admin, reportId, request);
    return { ...payload, servedFromPrepared: false };
  }

  const storedNow = await rebuildPreparedManagementReport(admin, reportId, { trigger: "open-miss" });
  return {
    ...presentPreparedPayload(reportId, storedNow.payload, request),
    servedFromPrepared: false,
    preparedAt: storedNow.preparedAt,
    preparedAsOfDate: storedNow.asOfDate,
  };
}
