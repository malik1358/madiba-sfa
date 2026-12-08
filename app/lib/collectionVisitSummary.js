import { formatAvgDaysToPayWhatsappLines, resolveLocalAvgDaysToPay } from "./avgDaysWhatsapp.js";
import {
  appendWorkingHoursAndDayActivityLines,
  formatDayActivityWhatsappLines,
} from "./dayActivityWhatsapp.js";
import { formatKsaDateOnly, formatKsaDateTime } from "./workdayActivity.js";
import {
  formatVisitDistanceWhatsappLines,
  formatVisitGpsWhatsappLines,
} from "./visitDistanceWhatsapp.js";
import { normalizeWhatsappSummaryText } from "./whatsappText.js";
import { formatWorkingHoursWhatsappLines } from "./workingHoursWhatsapp.js";

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDateOnly(value) {
  return formatKsaDateOnly(value, "");
}

const OUTCOME_LABELS = {
  FUNDS_RECEIVED: "Funds received",
  ASKED_COME_LATER: "Asked to come later",
  RESPONSIBLE_NOT_AVAILABLE: "Responsible not available",
  WRONG_CREDIT_DAYS: "Wrong credit days",
  NO_DUE_AS_PER_CUSTOMER: "No due according to customer",
  TRANSFER_TO_LEGAL: "Transfer to legal",
  PAID: "Paid",
  PARTIAL: "Partial",
  NOT_PAID: "Not Paid",
  PROMISED: "Promised To Pay",
};

const RECEIPT_MODE_LABELS = {
  CASH: "Cash",
  CHEQUE: "Cheque",
  BANK_TRANSFER: "Bank Transfer",
  ATM_MACHINE: "ATM Machine",
};

export const COLLECTION_VISIT_SUMMARY_LABELS = {
  summaryCustomer: "Customer",
  summaryCode: "Code",
  summaryQueuePriority: "Queue priority",
  summaryProbability: "Payment probability",
  summarySalesman: "Salesman",
  summaryVisitDateTime: "Visit date/time",
  workingHours: "Time on field",
  summaryOutcome: "Outcome",
  summaryAmountReceived: "Amount received",
  summaryReceiptMode: "Receipt mode",
  summaryNextVisit: "Next visit",
  summaryVisitNumber: "Visit number today",
  summaryLastVisitDate: "Last visit date",
  summaryLastVisitOutcome: "Last visit outcome",
  summaryLastVisitAmountReceived: "Last visit amount received",
  summaryLastVisitRemarkArabic: "Last visit remark (Arabic)",
  summaryLastVisitRemarkEnglish: "Last visit remark (English)",
  summaryOutstanding: "Outstanding",
  remarkArabic: "Remark (Arabic)",
  remarkEnglish: "Remark (English)",
  bucket30: "0-30",
  bucket31to60: "31-60",
  bucket61to90: "61-90",
  bucket91to120: "91-120",
  bucket120plus: ">120",
  avgDaysToPay: "Avg days to pay",
  avgDaysToPay6mLabel: "6-month avg",
  summaryNotSpecified: "not specified",
  gps: "GPS",
  distanceFromCustomer: "Distance from customer",
  distanceFromPrevious: "Distance from previous",
  estWaiting: "Est. waiting",
};

export function formatCollectionLastVisitWhatsappLines(
  lastVisit,
  {
    labels = COLLECTION_VISIT_SUMMARY_LABELS,
    formatOutcome = (outcome) => formatCollectionOutcomeLabel(outcome),
  } = {},
) {
  if (!lastVisit) return [];

  const date = formatKsaDateTime(lastVisit.saved_at);
  const outcomeRaw = String(lastVisit.visit_outcome || lastVisit.payment_status || "").trim();
  const arabicRemark = String(lastVisit.remark_arabic || "").trim();
  const englishRemark = String(lastVisit.remark_english || "").trim();
  const amount = Number(lastVisit.amount_received || 0);

  if (!date && !outcomeRaw && !arabicRemark && !englishRemark && amount <= 0) {
    return [];
  }

  const lines = [
    `${labels.summaryLastVisitDate}: ${date || labels.summaryNotSpecified}.`,
  ];

  if (outcomeRaw) {
    lines.push(`${labels.summaryLastVisitOutcome}: ${formatOutcome(outcomeRaw) || labels.summaryNotSpecified}.`);
  }
  if (amount > 0) {
    lines.push(`${labels.summaryLastVisitAmountReceived}: ${formatMoney(amount)}.`);
  }
  if (arabicRemark) {
    lines.push(`${labels.summaryLastVisitRemarkArabic}: ${arabicRemark}.`);
  }
  if (englishRemark) {
    lines.push(`${labels.summaryLastVisitRemarkEnglish}: ${englishRemark}.`);
  }

  return lines;
}

export function formatCollectionOutcomeLabel(outcome, labels = OUTCOME_LABELS) {
  const key = String(outcome || "").trim().toUpperCase();
  return labels[key] || String(outcome || "-");
}

export function formatCollectionReceiptModeLabel(mode, labels = RECEIPT_MODE_LABELS) {
  const key = String(mode || "").trim().toUpperCase();
  return labels[key] || String(mode || "");
}

export function isPriorityCollectionVisit({
  queuePriority = 0,
  probabilityLabel = "",
} = {}) {
  const label = String(probabilityLabel || "").trim().toLowerCase();
  const priority = Number(queuePriority || 0);

  if (label === "high") {
    return { isPriority: true, reason: "high_probability" };
  }
  if (label === "medium") {
    return { isPriority: true, reason: "medium_probability" };
  }
  if (priority > 0 && priority <= 10) {
    return { isPriority: true, reason: "top_queue_position" };
  }
  if (label === "low" || label === "n/a" || !label) {
    return { isPriority: false, reason: label ? "low_probability" : "not_recorded" };
  }
  return { isPriority: false, reason: "below_priority_threshold" };
}

export function buildCollectionVisitSummary(row, form, options = {}, labels = COLLECTION_VISIT_SUMMARY_LABELS) {
  const amount = Number(form.amountReceived || 0);
  const nextVisit = formatDateOnly(form.nextVisitAt);
  const visitNumberForDay = Number(options.visitNumberForDay || 0);
  const queuePriority = Number(options.queuePriority || 0);
  const probabilityLabel = String(options.probabilityLabel || row.probability_label || "").trim();
  const outcomeText = formatCollectionOutcomeLabel(form.visitOutcome, OUTCOME_LABELS);
  const visitDateTime = formatKsaDateTime(options.visitAt || new Date().toISOString());
  const arabicRemark = String(form.remarkArabic || "").trim();
  const englishRemark = String(options.translatedRemark || form.remarkEnglish || "").trim();
  const lines = [
    `${labels.summaryCustomer}: ${row.customer_name || row.customer_code}`,
    `${labels.summaryCode}: ${row.customer_code || "-"}`,
    `${labels.summarySalesman}: ${row.salesman_name || row.salesman_code || "-"}`,
    `${labels.summaryVisitDateTime}: ${visitDateTime}`,
    `${labels.summaryOutcome}: ${outcomeText || labels.summaryNotSpecified}`,
  ];

  if (queuePriority > 0) {
    lines.splice(1, 0, `${labels.summaryQueuePriority}: ${queuePriority}.`);
  }
  if (probabilityLabel && probabilityLabel !== "N/A") {
    lines.splice(queuePriority > 0 ? 2 : 1, 0, `${labels.summaryProbability}: ${probabilityLabel}.`);
  }

  if (amount > 0) lines.push(`${labels.summaryAmountReceived}: ${formatMoney(amount)}.`);
  if (form.receiptMode) {
    lines.push(`${labels.summaryReceiptMode}: ${formatCollectionReceiptModeLabel(form.receiptMode)}.`);
  }
  if (arabicRemark) lines.push(`${labels.remarkArabic}: ${arabicRemark}.`);
  if (englishRemark) lines.push(`${labels.remarkEnglish}: ${englishRemark}.`);
  lines.push(`${labels.summaryNextVisit}: ${nextVisit || labels.summaryNotSpecified}.`);
  if (visitNumberForDay > 0) {
    lines.push(`${labels.summaryVisitNumber}: ${visitNumberForDay}.`);
  }
  lines.push(`${labels.summaryOutstanding}:`);
  lines.push(`${labels.bucket30}: ${formatMoney(row.outstanding_0_30)}`);
  lines.push(`${labels.bucket31to60}: ${formatMoney(row.outstanding_30_60)}`);
  lines.push(`${labels.bucket61to90}: ${formatMoney(row.outstanding_61_90)}`);
  lines.push(`${labels.bucket91to120}: ${formatMoney(row.outstanding_91_120)}`);
  lines.push(`${labels.bucket120plus}: ${formatMoney(row.outstanding_above_120)}`);
  lines.push(...formatAvgDaysToPayWhatsappLines(
    options.avgDaysToPay ?? resolveLocalAvgDaysToPay(row),
    {
      avgDaysToPay: labels.avgDaysToPay,
      avgDaysToPay6mLabel: labels.avgDaysToPay6mLabel,
    },
  ));
  lines.push(...formatVisitDistanceWhatsappLines(options.visitDistance, {
    distanceFromCustomer: labels.distanceFromCustomer,
    distanceFromPrevious: labels.distanceFromPrevious,
    estWaiting: labels.estWaiting,
  }));
  const lastVisitLines = formatCollectionLastVisitWhatsappLines(options.lastVisit, {
    labels,
    formatOutcome: (outcome) => formatCollectionOutcomeLabel(outcome, OUTCOME_LABELS),
  });
  if (lastVisitLines.length > 0) {
    lines.push("", ...lastVisitLines);
  }
  // Time on field sits above the day totals block near the end of the share.
  appendWorkingHoursAndDayActivityLines(
    lines,
    formatWorkingHoursWhatsappLines(options.workingHours, {
      workingHours: labels.workingHours,
    }),
    formatDayActivityWhatsappLines(options.dayActivity),
  );
  // GPS Maps URL must be last: Android WhatsApp can collapse the share into one
  // line and any mid-body pin then swallows every following field.
  lines.push(...formatVisitGpsWhatsappLines(options.visitDistance, {
    gps: labels.gps,
  }));
  return normalizeWhatsappSummaryText(lines.join("\n"));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function patchCollectionVisitSummaryVisitNumber(
  summary,
  visitNumberForDay,
  labels = COLLECTION_VISIT_SUMMARY_LABELS,
) {
  const visitNumber = Number(visitNumberForDay || 0);
  const text = normalizeWhatsappSummaryText(summary);
  if (!text || visitNumber <= 0) return text;

  const labelVariants = [
    labels.summaryVisitNumber,
    "Visit number today",
    "رقم الزيارة لليوم",
  ].filter(Boolean);

  for (const label of labelVariants) {
    const pattern = new RegExp(`^(${escapeRegExp(label)}:\\s*)\\d+(\\.?\\s*)$`, "m");
    if (pattern.test(text)) {
      return text.replace(pattern, `$1${visitNumber}$2`);
    }
  }

  const outstandingLabel = labels.summaryOutstanding;
  const insertLine = `${labels.summaryVisitNumber}: ${visitNumber}.`;
  if (text.includes(`${outstandingLabel}:`)) {
    return text.replace(`${outstandingLabel}:`, `${insertLine}\n${outstandingLabel}:`);
  }

  return `${text}\n${insertLine}`;
}

export function isArabicLocalizedCollectionSummary(summary) {
  return /^(العميل|أولوية الزيارة|احتمالية التحصيل|ملاحظة بالعربية|النتيجة|المديونية):/m.test(
    String(summary || ""),
  );
}

export function patchCollectionVisitSummaryVisitDistance(
  summary,
  metrics = {},
  labels = COLLECTION_VISIT_SUMMARY_LABELS,
) {
  let text = normalizeWhatsappSummaryText(summary);
  if (!text) return text;

  const distanceLines = formatVisitDistanceWhatsappLines(metrics, {
    distanceFromCustomer: labels.distanceFromCustomer,
    distanceFromPrevious: labels.distanceFromPrevious,
    estWaiting: labels.estWaiting,
  });
  const gpsLines = formatVisitGpsWhatsappLines(metrics, { gps: labels.gps });
  const distanceBlock = distanceLines.join("\n").replace(/^\n/, "");
  const gpsBlock = gpsLines.join("\n").replace(/^\n/, "");
  if (!distanceBlock) return text;

  // Replace English or legacy Arabic GPS/distance/waiting blocks so server
  // patches do not append a second English block under an Arabic summary.
  const distanceLabelSets = [
    {
      gps: labels.gps,
      distanceFromCustomer: labels.distanceFromCustomer,
      distanceFromPrevious: labels.distanceFromPrevious,
      estWaiting: labels.estWaiting,
    },
    {
      gps: "GPS",
      distanceFromCustomer: "Distance from customer",
      distanceFromPrevious: "Distance from previous",
      estWaiting: "Est. waiting",
    },
    {
      gps: "GPS",
      distanceFromCustomer: "المسافة من العميل",
      distanceFromPrevious: "المسافة من السابق",
      estWaiting: "وقت الانتظار التقديري",
    },
  ];

  let replacedDistance = false;
  for (const set of distanceLabelSets) {
    // Prefer legacy GPS-first / GPS-inline matches so older pins are consumed;
    // then match distance-only blocks used when GPS sits at the message end.
    const distanceBlockPatterns = [
      new RegExp(
        `(?:\\n|^)${escapeRegExp(set.gps)}:\\s*[^\\n]*\\n${escapeRegExp(set.distanceFromCustomer)}:\\s*[^\\n]*\\n${escapeRegExp(set.distanceFromPrevious)}:\\s*[^\\n]*\\n${escapeRegExp(set.estWaiting)}:\\s*[^\\n]*`,
        "m",
      ),
      new RegExp(
        `(?:\\n|^)${escapeRegExp(set.distanceFromCustomer)}:\\s*[^\\n]*\\n${escapeRegExp(set.distanceFromPrevious)}:\\s*[^\\n]*\\n${escapeRegExp(set.estWaiting)}:\\s*[^\\n]*(?:\\n${escapeRegExp(set.gps)}:\\s*[^\\n]*)?`,
        "m",
      ),
      new RegExp(
        `(?:\\n|^)${escapeRegExp(set.distanceFromCustomer)}:\\s*[^\\n]*\\n${escapeRegExp(set.distanceFromPrevious)}:\\s*[^\\n]*\\n${escapeRegExp(set.estWaiting)}:\\s*[^\\n]*`,
        "m",
      ),
    ];
    for (const distanceBlockPattern of distanceBlockPatterns) {
      if (distanceBlockPattern.test(text)) {
        text = text.replace(distanceBlockPattern, `\n${distanceBlock}`);
        replacedDistance = true;
        break;
      }
    }
    if (replacedDistance) break;
  }

  if (!replacedDistance) {
    const lastVisitAnchors = [
      labels.summaryLastVisitDate,
      "Last visit date",
      "تاريخ آخر زيارة",
    ].filter(Boolean);
    let inserted = false;
    for (const lastVisitAnchor of lastVisitAnchors) {
      const lastVisitPattern = new RegExp(`\\n${escapeRegExp(lastVisitAnchor)}:`);
      if (lastVisitPattern.test(text)) {
        text = text.replace(lastVisitPattern, `\n\n${distanceBlock}\n\n${lastVisitAnchor}:`);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      text = `${text.trimEnd()}\n\n${distanceBlock}`;
    }
  }

  // Drop any leftover GPS lines, then pin the Maps URL at the absolute end.
  for (const set of distanceLabelSets) {
    const gpsLinePattern = new RegExp(`(?:\\n|^)${escapeRegExp(set.gps)}:\\s*[^\\n]*`, "gm");
    text = text.replace(gpsLinePattern, "");
  }
  text = text.replace(/\n{3,}/g, "\n\n").trimEnd();
  if (gpsBlock) {
    text = `${text}\n\n${gpsBlock}`;
  }
  return text;
}

export function patchCollectionVisitSummaryEnglishRemark(
  summary,
  englishRemark,
  labels = COLLECTION_VISIT_SUMMARY_LABELS,
) {
  const text = normalizeWhatsappSummaryText(summary);
  const english = String(englishRemark || "").trim().replace(/\.+$/, "");
  if (!text || !english) return text;

  const labelVariants = [
    labels.remarkEnglish,
    "Remark (English)",
    "الملاحظة بالانجليزية",
  ].filter(Boolean);

  const replacementLine = `${labels.remarkEnglish}: ${english}.`;

  for (const label of labelVariants) {
    const pattern = new RegExp(`^${escapeRegExp(label)}:\\s*.+$`, "m");
    if (pattern.test(text)) {
      return text.replace(pattern, replacementLine);
    }
  }

  const arabicLabelVariants = [
    labels.remarkArabic,
    "Remark (Arabic)",
    "ملاحظة بالعربية",
  ].filter(Boolean);

  for (const label of arabicLabelVariants) {
    const pattern = new RegExp(`^(${escapeRegExp(label)}:\\s*.+)$`, "m");
    if (pattern.test(text)) {
      return text.replace(pattern, `$1\n${replacementLine}`);
    }
  }

  return text;
}

export function buildStoredCollectionVisitSummary(row, visit, options = {}, labels = COLLECTION_VISIT_SUMMARY_LABELS) {
  if (!visit) return "";

  // Salesman is the customer book / outstanding salesman on the queue row —
  // never the collector who saved the visit (scheduled_by_name).
  const reportRow = {
    ...row,
    salesman_name: row.salesman_name,
    salesman_code: row.salesman_code,
  };

  return buildCollectionVisitSummary(reportRow, {
    visitOutcome: visit.visit_outcome || visit.payment_status || "",
    amountReceived: visit.amount_received ? String(visit.amount_received) : "",
    receiptMode: visit.receipt_mode || "",
    nextVisitAt: visit.next_visit_at || "",
    remarkArabic: visit.remark_arabic || "",
    remarkEnglish: visit.remark_english || "",
  }, {
    ...options,
    translatedRemark: visit.remark_english || "",
    visitAt: visit.saved_at || options.visitAt || "",
    queuePriority: visit.queue_priority ?? options.queuePriority ?? 0,
    probabilityLabel: visit.probability_label ?? options.probabilityLabel ?? "",
    visitNumberForDay: visit.visit_number_for_day ?? options.visitNumberForDay ?? 0,
  }, labels);
}
