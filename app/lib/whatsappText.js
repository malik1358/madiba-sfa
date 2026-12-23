/**
 * WhatsApp click-to-chat URLs only treat %0A as a line break. Android often
 * turns summary text into CRLF (%0D%0A); WhatsApp then drops the breaks and the
 * message becomes one line. A Google Maps GPS link can then swallow everything
 * after it (shown as Distance%20from%20customer… in the chat). Strip CR here,
 * keep the Maps GPS line at the absolute end of the share, and avoid & in Maps URLs.
 *
 * Some Android WhatsApp captions also percent-encode the riyal sign (﷼ →
 * %EF%B7%BC) and drop every line break, so Customer / Queue priority / Code
 * run together. Decode those sequences and restore a line break before each
 * known summary label when the share arrives as one smashed line.
 */

const WHATSAPP_SUMMARY_LABELS = [
  "Last visit remark (English)",
  "Last visit remark (Arabic)",
  "Last visit amount received",
  "Distance from previous",
  "Distance from customer",
  "Payment probability",
  "Visit number today",
  "Visits without order",
  "Last visit outcome",
  "Amount without VAT",
  "Amount after VAT",
  "Visits with order",
  "Remark (English)",
  "Remark (Arabic)",
  "Visit date/time",
  "Amount received",
  "Queue priority",
  "Scheme discount",
  "Value discount",
  "Cash discount",
  "Pricing type",
  "Avg days to pay",
  "Time on field",
  "Working hours",
  "Receipt mode",
  "Est. waiting",
  "6-month avg",
  "Last visit date",
  "PDF attached",
  "Valid until",
  "Quotation #",
  "Outstanding",
  "Next visit",
  "Salesman",
  "Customer",
  "Outcome",
  "Payment",
  "Region",
  "Status",
  "Order #",
  "Items",
  "Total qty",
  "Notes",
  "Total",
  "Code",
  "GPS",
  "0-30",
  "31-60",
  "61-90",
  "91-120",
  ">120",
  ">90",
  "Collections",
  "أولوية الزيارة",
  "احتمالية التحصيل",
  "تاريخ ووقت الزيارة",
  "المسافة من العميل",
  "المسافة من السابق",
  "وقت الانتظار التقديري",
  "تاريخ آخر زيارة",
  "ملاحظة بالعربية",
  "الملاحظة بالانجليزية",
  "الوقت في الميدان",
  "متوسط أيام الدفع",
  "متوسط 6 أشهر",
  "رقم الطلب",
  "رقم العرض",
  "صالح حتى",
  "رجل البيع",
  "نوع التسعير",
  "عدد الأصناف",
  "إجمالي الكمية",
  "المبلغ بدون ضريبة",
  "المبلغ بعد الضريبة",
  "خصم نقدي",
  "خصم القيمة",
  "خصم العرض",
  "ملف PDF مرفق",
  "المديونية",
  "النتيجة",
  "العميل",
  "الرمز",
  "الحالة",
  "الدفع",
  "المنطقة",
].sort((left, right) => right.length - left.length);

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const LABEL_AT_START = new RegExp(
  `^(?:${WHATSAPP_SUMMARY_LABELS.map(escapeRegExp).join("|")})\\s*:`,
  "i",
);

function decodePercentEncodedWhatsappText(text) {
  const value = String(text || "");
  if (!/%[0-9A-Fa-f]{2}/.test(value)) return value;

  return value.replace(/%[0-9A-Fa-f]{2}(?:%[0-9A-Fa-f]{2})*/g, (chunk) => {
    try {
      return decodeURIComponent(chunk);
    } catch {
      return chunk;
    }
  });
}

function countSummaryLabels(text) {
  let hits = 0;
  const value = String(text || "");
  for (const label of WHATSAPP_SUMMARY_LABELS) {
    const pattern = new RegExp(`${escapeRegExp(label)}\\s*:`, "i");
    if (pattern.test(value)) hits += 1;
  }
  return hits;
}

export function repairSmashedWhatsappSummary(text) {
  const value = String(text || "");
  if (!value || value.includes("\n")) return value;
  if (countSummaryLabels(value) < 3) return value;

  let repaired = "";
  let index = 0;
  while (index < value.length) {
    const slice = value.slice(index);
    const match = slice.match(LABEL_AT_START);
    if (match) {
      if (repaired && !repaired.endsWith("\n")) repaired += "\n";
      repaired += match[0];
      index += match[0].length;
      continue;
    }
    repaired += value[index];
    index += 1;
  }
  return repaired;
}

export function normalizeWhatsappSummaryText(text) {
  const decoded = decodePercentEncodedWhatsappText(text);
  const lfOnly = String(decoded || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  return repairSmashedWhatsappSummary(lfOnly);
}
