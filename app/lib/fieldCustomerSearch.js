import { normalizeKsaMobile } from "./customerContact.js";

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

function text(value) {
  return String(value || "").trim().toLowerCase();
}

export function customerMatchesFieldSearch(row, search) {
  const query = String(search || "").trim();
  if (!query) return true;

  const lower = query.toLowerCase();
  const fields = [
    row?.customer_code,
    row?.customer_name,
    row?.city,
    row?.area,
    row?.mobile,
  ];
  if (fields.some((value) => text(value).includes(lower))) return true;

  const queryDigits = digitsOnly(query);
  if (queryDigits.length >= 4) {
    const mobileDigits = digitsOnly(normalizeKsaMobile(row?.mobile) || row?.mobile);
    if (mobileDigits && (mobileDigits.includes(queryDigits) || queryDigits.includes(mobileDigits))) {
      return true;
    }
  }

  return false;
}

function recentStamp(row) {
  return String(
    row?.latest_transaction_date
    || row?.last_invoice_date
    || row?.last_visit_date
    || "",
  );
}

export function rankFieldSearchRows(rows, { nearestCodes = [] } = {}) {
  const nearest = new Set(
    (nearestCodes || []).map((code) => String(code || "").trim().toUpperCase()).filter(Boolean),
  );

  return [...(rows || [])].sort((left, right) => {
    const leftNear = nearest.has(String(left?.customer_code || "").trim().toUpperCase()) ? 1 : 0;
    const rightNear = nearest.has(String(right?.customer_code || "").trim().toUpperCase()) ? 1 : 0;
    if (leftNear !== rightNear) return rightNear - leftNear;

    const leftDistance = Number(left?.distanceKm);
    const rightDistance = Number(right?.distanceKm);
    if (Number.isFinite(leftDistance) && Number.isFinite(rightDistance) && leftDistance !== rightDistance) {
      return leftDistance - rightDistance;
    }

    const recentDelta = recentStamp(right).localeCompare(recentStamp(left));
    if (recentDelta) return recentDelta;

    return String(left?.customer_name || left?.customer_code || "")
      .localeCompare(String(right?.customer_name || right?.customer_code || ""));
  });
}
