export const PRICING_REGIONS = ["riyadh", "dammam", "jeddah"];
export const DEFAULT_PRICING_REGION = "riyadh";
export const DEFAULT_PAYMENT_TYPE = "credit";
export const VALUE_DISCOUNT_THRESHOLD_SAR = 5000;
export const VALUE_DISCOUNT_SLABS = [2000, 5000, 10000];
export const VAT_RATE = 0.15;

/** Catalog gloves are sold without VAT. Building-material safety gloves are not. */
export function isVatExemptProduct({
  category = "",
  item_name = "",
  item_code = "",
  vatExempt,
} = {}) {
  if (vatExempt === true) return true;
  if (vatExempt === false) return false;
  const categoryText = String(category || "").trim().toUpperCase();
  if (categoryText.includes("BUILDING MATERIAL")) return false;
  const haystack = `${category} ${item_name} ${item_code}`.toUpperCase();
  // Catalog names say "Gloves"; dirty sales uploads sometimes truncate to "VINYL" only
  // (e.g. A003949_MADIBA VINYL Do Not Use) while Tally still posts them excl VAT.
  return haystack.includes("GLOVE")
    || haystack.includes("VINYL")
    || haystack.includes("قفاز");
}

export function vatRateForProduct(product = {}) {
  return isVatExemptProduct(product) ? 0 : VAT_RATE;
}

export function amountInclVatFromExcl(amountExclVat, vatRate = VAT_RATE) {
  const excl = Number(amountExclVat || 0);
  const rate = Number(vatRate);
  if (!Number.isFinite(excl) || excl <= 0) return 0;
  if (!Number.isFinite(rate) || rate <= 0) return excl;
  return excl * (1 + rate);
}

export function vatAmountFromExcl(amountExclVat, vatRate = VAT_RATE) {
  const excl = Number(amountExclVat || 0);
  const rate = Number(vatRate);
  if (!Number.isFinite(excl) || excl <= 0 || !Number.isFinite(rate) || rate <= 0) return 0;
  return excl * rate;
}

/** Label for order UI / PDF / WhatsApp. Uses 0% for gloves-only, 15% for taxable-only, else plain "VAT". */
export function formatOrderVatLabel(totalsOrRate = {}, { language = "en" } = {}) {
  const isAr = language === "ar";
  let rate = null;
  if (typeof totalsOrRate === "number") {
    rate = Number(totalsOrRate);
  } else if (totalsOrRate && typeof totalsOrRate === "object") {
    if (Number.isFinite(Number(totalsOrRate.vatRate))) {
      rate = Number(totalsOrRate.vatRate);
    } else {
      const excl = Number(totalsOrRate.amountExclVat || 0);
      const vat = Number(totalsOrRate.vatAmount || 0);
      if (excl > 0 && Number.isFinite(vat)) rate = vat / excl;
      else if (excl <= 0 && Number.isFinite(vat) && vat === 0) rate = 0;
    }
  }
  if (!Number.isFinite(rate)) rate = VAT_RATE;
  if (Math.abs(rate) < 0.0005) return isAr ? "ضريبة 0%" : "VAT 0%";
  if (Math.abs(rate - VAT_RATE) < 0.0005) return isAr ? "ضريبة 15%" : "VAT 15%";
  return isAr ? "ضريبة" : "VAT";
}

export const REGION_PRICE_COLUMNS = {
  riyadh: "CB",
  dammam: "CF",
  jeddah: "CJ",
};

export const RETAIL_PRICE_COLUMNS = {
  riyadh: "CD",
  dammam: "CH",
  // Same +2 offset as Riyadh (CB→CD) and Dammam (CF→CH): Jeddah wholesale CJ → retail CL.
  jeddah: "CL",
};

export function normalizePricingType(value) {
  return value === "retail" ? "retail" : "wholesale";
}

export function orderPriceMapFor(catalog, region, pricingType = "wholesale") {
  if (normalizePricingType(pricingType) === "retail") {
    return catalog?.retailRegionPriceMaps?.[normalizePricingRegion(region)] || {};
  }
  return regionPriceMapFor(catalog?.regionPriceMaps, region, catalog?.priceMap);
}

export const SCHEME_COLUMNS = {
  // Letter fallbacks only — live sync prefers "Sales Value > N" / "Cash discount" headers.
  // CL is Jeddah retail, so the 2,000 slab fallback starts at CM.
  valueDiscount2000: "CM",
  valueDiscount5000: "CN",
  valueDiscount10000: "CO",
  cashDiscount: "CP",
};

export function normalizePricingRegion(value) {
  const text = String(value || "").trim().toLowerCase();
  if (text === "dammam") return "dammam";
  if (text === "jeddah") return "jeddah";
  return DEFAULT_PRICING_REGION;
}

export function pricingRegionLabel(value) {
  const region = normalizePricingRegion(value);
  if (region === "dammam") return "Dammam";
  if (region === "jeddah") return "Jeddah";
  return "Riyadh";
}

function knownPricingRegion(value) {
  const text = String(value || "").trim().toLowerCase();
  return PRICING_REGIONS.includes(text) ? text : "";
}

export function normalizePricingRegions(value, fallback = DEFAULT_PRICING_REGION) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,|]/)
      : [];
  const regions = [];
  raw.forEach((entry) => {
    const region = knownPricingRegion(entry);
    if (region && !regions.includes(region)) regions.push(region);
  });
  if (regions.length) return regions;
  return [normalizePricingRegion(fallback)];
}

export function pricingRegionsFromMetadata(metadata = {}) {
  const primary = knownPricingRegion(metadata.pricing_region) || DEFAULT_PRICING_REGION;
  const extras = normalizePricingRegions(metadata.pricing_regions, primary).filter((region) => region !== primary);
  return [primary, ...extras];
}

export function pricingRegionMetadata(value) {
  const regions = normalizePricingRegions(value);
  return {
    pricing_region: regions[0],
    pricing_regions: regions,
  };
}

export function samePricingRegions(left, right) {
  const a = normalizePricingRegions(left);
  const b = normalizePricingRegions(right);
  return a.length === b.length && a.every((region, index) => region === b[index]);
}

export function allowedOrderPricingRegions({
  currentUserRegions,
  currentUserRegion,
} = {}) {
  return normalizePricingRegions(currentUserRegions?.length ? currentUserRegions : currentUserRegion);
}

export function normalizePaymentType(value) {
  const text = String(value || "").trim().toLowerCase();
  return text === "cash" ? "cash" : DEFAULT_PAYMENT_TYPE;
}

function toFiniteNumber(value) {
  const cleaned = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[^\d.-]/g, "")
    .trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatDiscountPercent(rate) {
  const value = Number(rate || 0);
  if (!(value > 0)) return "—";
  return `${Number((value * 100).toFixed(2))}%`;
}

export function formatAppliedDiscount(rate, applied) {
  const label = formatDiscountPercent(rate);
  if (label === "—") return "—";
  return applied ? `${label} applied` : label;
}

export function formatMoneyAmount(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDiscountDetail(rate, applied, amount) {
  const label = formatDiscountPercent(rate);
  if (label === "—" || !applied) return "—";
  return `${label} applied · ${formatMoneyAmount(amount)}`;
}

export function formatPdfDiscountDetail(rate, applied, amount) {
  const label = formatDiscountPercent(rate);
  if (label === "—" || !applied) return "—";
  return `${label}\n${formatMoneyAmount(amount)}`;
}

export function lookupDiscountRate(discountMap, itemCode) {
  const code = String(itemCode || "").trim().toUpperCase();
  if (!code) return 0;
  return parseDiscountRate(discountMap?.[code] ?? discountMap?.[itemCode] ?? 0);
}

export function normalizeValueDiscountSlabs(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const slabs = {};
    VALUE_DISCOUNT_SLABS.forEach((threshold) => {
      const rate = parseDiscountRate(value[threshold] ?? value[String(threshold)] ?? 0);
      if (rate > 0) slabs[String(threshold)] = rate;
    });
    return slabs;
  }
  const legacyRate = parseDiscountRate(value);
  return legacyRate > 0 ? { [String(VALUE_DISCOUNT_THRESHOLD_SAR)]: legacyRate } : {};
}

export function lookupValueDiscountSlabs(discountMap, itemCode) {
  const code = String(itemCode || "").trim().toUpperCase();
  if (!code) return {};
  const direct = discountMap?.[code] ?? discountMap?.[itemCode];
  if (direct != null && direct !== "" && direct !== 0) return normalizeValueDiscountSlabs(direct);
  const match = Object.entries(discountMap || {}).find(([key]) => String(key || "").trim().toUpperCase() === code);
  return normalizeValueDiscountSlabs(match ? match[1] : 0);
}

export function valueDiscountRateForLine(value, lineValue, legacyThreshold = VALUE_DISCOUNT_THRESHOLD_SAR) {
  const amount = Number(lineValue || 0);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const slabs = normalizeValueDiscountSlabs(value);
    let rate = 0;
    VALUE_DISCOUNT_SLABS.forEach((threshold) => {
      const slabRate = slabs[String(threshold)] || 0;
      if (amount >= threshold && slabRate > 0) rate = slabRate;
    });
    return rate;
  }
  const legacyRate = parseDiscountRate(value);
  const threshold = Number(legacyThreshold);
  if (!(legacyRate > 0) || !Number.isFinite(threshold)) return 0;
  return amount >= threshold ? legacyRate : 0;
}

export function previewValueDiscountRate(value) {
  const slabs = normalizeValueDiscountSlabs(value);
  for (const threshold of VALUE_DISCOUNT_SLABS) {
    const rate = slabs[String(threshold)] || 0;
    if (rate > 0) return rate;
  }
  return 0;
}

export function lookupQuantity(quantities, itemCode) {
  const code = String(itemCode || "").trim().toUpperCase();
  if (!code) return 0;
  if (quantities?.[code] != null) return Number(quantities[code] || 0);
  const match = Object.entries(quantities || {}).find(([key]) => String(key || "").trim().toUpperCase() === code);
  return match ? Number(match[1] || 0) : 0;
}

export function parseDiscountRate(value) {
  const text = String(value ?? "").trim();
  if (!text || /#/.test(text)) return 0;

  const parsed = toFiniteNumber(text);
  if (!(parsed > 0)) return 0;

  if (text.includes("%") || parsed > 1) {
    return Math.min(parsed / 100, 1);
  }

  return Math.min(parsed, 1);
}

export function getPricedOrderLine({
  wholesaleRate = 0,
  quantity = 0,
  paymentType = DEFAULT_PAYMENT_TYPE,
  cashDiscountRate = 0,
  valueDiscountRate = 0,
  valueThreshold = VALUE_DISCOUNT_THRESHOLD_SAR,
  schemeUnitDiscount = 0,
  schemeDiscountedQty = 0,
  excludeCashDiscount = false,
  item_code = "",
  item_name = "",
  category = "",
  vatExempt,
  vatRate,
} = {}) {
  const qty = Number(quantity || 0);
  const wholesale = Number(wholesaleRate || 0);
  const cashRate = parseDiscountRate(cashDiscountRate);
  const applied = { cash: false, value: false, scheme: false };

  const safeQty = Number.isFinite(qty) ? Math.max(qty, 0) : 0;
  const wholesaleLineValue = safeQty * wholesale;
  const valueRate = valueDiscountRateForLine(valueDiscountRate, wholesaleLineValue, valueThreshold);
  const valueDiscountApplied = valueRate > 0;
  if (valueDiscountApplied) {
    applied.value = true;
  }
  const schemeQty = Math.min(Math.max(Number(schemeDiscountedQty || 0), 0), safeQty);
  const schemeRate = Math.max(Number(schemeUnitDiscount || 0), 0);
  const schemeDiscountAmount = schemeQty * schemeRate;
  const schemeBlocksCash = excludeCashDiscount === true && schemeDiscountAmount > 0;

  if (normalizePaymentType(paymentType) === "cash" && cashRate > 0 && !schemeBlocksCash) {
    applied.cash = true;
  }

  const valueDiscountAmount = applied.value ? wholesaleLineValue * valueRate : 0;
  const cashDiscountAmount = applied.cash ? wholesaleLineValue * cashRate : 0;
  const lineValue = Math.max(0, wholesaleLineValue - valueDiscountAmount - cashDiscountAmount - schemeDiscountAmount);
  let rate = safeQty > 0 ? lineValue / safeQty : wholesale;
  if (schemeDiscountAmount > 0) {
    applied.scheme = true;
  }
  const resolvedVatRate = Number.isFinite(Number(vatRate)) && Number(vatRate) >= 0
    ? Number(vatRate)
    : vatRateForProduct({ category, item_name, item_code, vatExempt });
  const vatAmount = vatAmountFromExcl(lineValue, resolvedVatRate);

  return {
    wholesaleRate: wholesale,
    rate,
    quantity: safeQty,
    valueDiscountRate: valueRate,
    wholesaleLineValue,
    valueDiscountAmount,
    cashDiscountAmount,
    schemeDiscountAmount,
    lineValue,
    vatRate: resolvedVatRate,
    vatAmount,
    lineTotalInclVat: lineValue + vatAmount,
    applied,
  };
}

export function summarizePricedLines(lines = []) {
  const empty = {
    wholesaleTotal: 0,
    cashDiscountTotal: 0,
    valueDiscountTotal: 0,
    schemeDiscountTotal: 0,
    amountExclVat: 0,
    vatAmount: 0,
    amountInclVat: 0,
  };

  return (Array.isArray(lines) ? lines : []).reduce((totals, line) => {
    const wholesaleTotal = totals.wholesaleTotal + Number(line.wholesaleLineValue || 0);
    const cashDiscountTotal = totals.cashDiscountTotal + Number(line.cashDiscountAmount || 0);
    const valueDiscountTotal = totals.valueDiscountTotal + Number(line.valueDiscountAmount || 0);
    const schemeDiscountTotal = totals.schemeDiscountTotal + Number(line.schemeDiscountAmount || 0);
    const lineExcl = Number(line.lineValue || line.lineTotal || 0);
    const amountExclVat = totals.amountExclVat + lineExcl;
    const lineVat = Number.isFinite(Number(line.vatAmount))
      ? Number(line.vatAmount)
      : vatAmountFromExcl(lineExcl, vatRateForProduct(line));
    const vatAmount = totals.vatAmount + lineVat;
    return {
      wholesaleTotal,
      cashDiscountTotal,
      valueDiscountTotal,
      schemeDiscountTotal,
      amountExclVat,
      vatAmount,
      amountInclVat: amountExclVat + vatAmount,
    };
  }, empty);
}

export function buildEffectivePriceList({
  wholesaleMap = {},
  cashDiscountMap = {},
  valueDiscountMap = {},
  paymentType = DEFAULT_PAYMENT_TYPE,
  quantities = {},
  schemeApplications = {},
} = {}) {
  const next = {};

  Object.entries(wholesaleMap || {}).forEach(([rawCode, wholesaleRate]) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;

    const scheme = schemeApplications?.[code] || schemeApplications?.[rawCode] || {};
    const valueSlabs = {
      ...lookupValueDiscountSlabs(valueDiscountMap, rawCode),
      ...lookupValueDiscountSlabs(valueDiscountMap, code),
    };
    const priced = getPricedOrderLine({
      wholesaleRate,
      quantity: lookupQuantity(quantities, code) || lookupQuantity(quantities, rawCode),
      paymentType,
      cashDiscountRate: lookupDiscountRate(cashDiscountMap, code) || lookupDiscountRate(cashDiscountMap, rawCode),
      valueDiscountRate: valueSlabs,
      schemeUnitDiscount: Number(scheme.unitDiscount || 0),
      schemeDiscountedQty: Number(scheme.discountedQty || 0),
      excludeCashDiscount: scheme.excludeCashDiscount === true,
    });

    next[code] = priced.rate;
  });

  return next;
}

export function resolveOrderPricingRegion({
  selectedRegion,
  currentUserRegion,
  currentUserRegions,
  customerSalesmanCode,
  pricingRegionBySalesmanCode = {},
} = {}) {
  const preferred = allowedOrderPricingRegions({
    currentUserRegions,
    currentUserRegion,
  });
  // Honour an explicit city pick (e.g. catalogue salesman changing from their linked city).
  const selected = knownPricingRegion(selectedRegion);
  if (selected) return selected;

  const salesmanCode = String(customerSalesmanCode || "").trim().toUpperCase();
  const salesmanRegion = salesmanCode
    ? pricingRegionBySalesmanCode[salesmanCode]
    : "";

  const fallback = normalizePricingRegion(currentUserRegion || salesmanRegion);
  if (preferred.includes(fallback)) return fallback;
  return preferred[0] || DEFAULT_PRICING_REGION;
}

export function emptyRegionPriceMaps() {
  return {
    riyadh: {},
    dammam: {},
    jeddah: {},
  };
}

export function withRegionFallbacks(regionPriceMaps = {}, fallbackMap = {}) {
  const riyadh = { ...(regionPriceMaps.riyadh || fallbackMap || {}) };
  const next = {
    riyadh,
    dammam: { ...riyadh, ...(regionPriceMaps.dammam || {}) },
    jeddah: { ...riyadh, ...(regionPriceMaps.jeddah || {}) },
  };

  PRICING_REGIONS.forEach((region) => {
    Object.entries(fallbackMap || {}).forEach(([code, rate]) => {
      if (!(toFiniteNumber(next[region][code]) > 0) && toFiniteNumber(rate) > 0) {
        next[region][code] = rate;
      }
    });
  });

  return next;
}

export function regionPriceMapFor(regionPriceMaps, region, fallbackMap = {}) {
  const maps = withRegionFallbacks(regionPriceMaps, fallbackMap);
  return maps[normalizePricingRegion(region)] || maps.riyadh || fallbackMap || {};
}
