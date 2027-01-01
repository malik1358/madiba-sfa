import { normalizeOrderSchemes } from "./orderSchemes.js";

function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatSnapshotMoney(value) {
  return toNumber(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function outstandingFromMyDayRow(row = {}) {
  return (
    toNumber(row.outstanding_0_30)
    + toNumber(row.outstanding_30_60)
    + toNumber(row.outstanding_61_90)
    + toNumber(row.outstanding_above_90)
  );
}

export function overdueLabelFromMyDayRow(row = {}, language = "en") {
  const ar = language === "ar";
  if (toNumber(row.outstanding_above_90) > 0) return ar ? "أكثر من 90 يوماً" : ">90 days";
  if (toNumber(row.outstanding_61_90) > 0) return ar ? "61-90 يوماً" : "61-90 days";
  if (toNumber(row.outstanding_30_60) > 0) return ar ? "31-60 يوماً" : "31-60 days";
  if (toNumber(row.outstanding_0_30) > 0) return ar ? "0-30 يوماً" : "0-30 days";
  return ar ? "لا يوجد" : "None";
}

export function lastOrderFromTransactions(transactions = []) {
  let latestDate = "";
  let latestVoucher = "";

  for (const row of Array.isArray(transactions) ? transactions : []) {
    const date = String(row?.transaction_date || "").slice(0, 10);
    if (!date) continue;
    if (!latestDate || date > latestDate) {
      latestDate = date;
      latestVoucher = String(row?.voucher_number || "").trim();
    }
  }

  if (!latestDate) {
    return { date: "", amount: 0, voucher: "" };
  }

  const amount = (Array.isArray(transactions) ? transactions : []).reduce((sum, row) => {
    const date = String(row?.transaction_date || "").slice(0, 10);
    if (date !== latestDate) return sum;
    return sum + toNumber(row?.sales_amount);
  }, 0);

  return { date: latestDate, amount, voucher: latestVoucher };
}

export function lastInvoiceDateFromCollectionRow(row = {}) {
  const dates = (Array.isArray(row.invoices) ? row.invoices : [])
    .map((invoice) => String(invoice?.invoice_date || "").slice(0, 10))
    .filter(Boolean)
    .sort();
  return dates[dates.length - 1] || "";
}

export function activeSchemeLabels(schemes = []) {
  return normalizeOrderSchemes(schemes)
    .filter((scheme) => scheme.active)
    .map((scheme) => scheme.name || scheme.rewardItemCode)
    .filter(Boolean);
}

export function formatLastOrderValue({ amount = 0, date = "", language = "en" } = {}) {
  const ar = language === "ar";
  const money = toNumber(amount) > 0 ? formatSnapshotMoney(amount) : "";
  const day = String(date || "").slice(0, 10);
  if (money && day) return `${money} · ${day}`;
  if (money) return money;
  if (day) return day;
  return ar ? "لا يوجد" : "None";
}

export function formatSchemeValue(schemes = [], language = "en") {
  const labels = activeSchemeLabels(schemes);
  if (labels.length === 0) return language === "ar" ? "لا يوجد" : "None";
  if (labels.length === 1) return labels[0];
  return language === "ar" ? `${labels.length} عروض` : `${labels.length} schemes`;
}
