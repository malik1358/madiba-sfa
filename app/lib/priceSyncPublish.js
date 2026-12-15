/**
 * Price sync may only publish rates that came from the Google Sheet / Apps Script
 * feed (or the costing-sheet CSV enrichment of that same workbook). Historical
 * active_sales rates must never fill gaps for codes missing from the sheet.
 */

function toPositiveNumber(value) {
  const cleaned = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[^\d.-]/g, "")
    .trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Keep only finite positive prices. Drops zeros and blanks so catalogue cards
 * cannot appear for unpublished codes.
 */
export function keepPositivePublishedPrices(priceMap) {
  const next = {};
  Object.entries(priceMap || {}).forEach(([rawCode, rate]) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;
    const positive = toPositiveNumber(rate);
    if (positive > 0) next[code] = positive;
  });
  return next;
}

/**
 * Keep only finite positive rates in each regional map. Does not invent codes;
 * callers must feed maps that already came from the sheet/Apps Script payload.
 */
export function keepPositiveRegionPriceMaps(regionPriceMaps) {
  const source = regionPriceMaps && typeof regionPriceMaps === "object" ? regionPriceMaps : {};
  const next = {};

  Object.entries(source).forEach(([region, map]) => {
    const regionKey = String(region || "").trim().toLowerCase();
    if (!regionKey) return;
    next[regionKey] = keepPositivePublishedPrices(map);
  });

  return next;
}

function addPositiveCodesFromMap(target, priceMap) {
  Object.entries(priceMap || {}).forEach(([rawCode, rate]) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;
    if (toPositiveNumber(rate) > 0) target.add(code);
  });
}

/**
 * Codes that the raw Apps Script / sheet payload actually priced (positive only).
 * Used as a hard allow-list so aliases or stale parsers cannot publish extra SKUs.
 */
export function collectSourcePricedCodes(payload) {
  const codes = new Set();
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return codes;

  addPositiveCodesFromMap(codes, payload.priceMap || payload.prices);
  const regionMaps = payload.regionPriceMaps || payload.priceMaps || payload.pricesByRegion || {};
  Object.values(regionMaps).forEach((map) => addPositiveCodesFromMap(codes, map));
  const retailMaps = payload.retailRegionPriceMaps || {};
  Object.values(retailMaps).forEach((map) => addPositiveCodesFromMap(codes, map));
  return codes;
}

export function retainOnlySourcePricedCodes(priceMap, allowedCodes) {
  if (!(allowedCodes instanceof Set) || allowedCodes.size === 0) {
    return keepPositivePublishedPrices(priceMap);
  }
  const next = {};
  Object.entries(keepPositivePublishedPrices(priceMap)).forEach(([code, rate]) => {
    if (allowedCodes.has(code)) next[code] = rate;
  });
  return next;
}

export function retainOnlySourceRegionPriceMaps(regionPriceMaps, allowedCodes) {
  const source = regionPriceMaps && typeof regionPriceMaps === "object" ? regionPriceMaps : {};
  const next = {};
  Object.entries(source).forEach(([region, map]) => {
    const regionKey = String(region || "").trim().toLowerCase();
    if (!regionKey) return;
    next[regionKey] = retainOnlySourcePricedCodes(map, allowedCodes);
  });
  return next;
}

/**
 * True when a city's retail map is effectively a copy of its wholesale map
 * (stale Apps Script reading wholesale column for retail).
 */
export function retailMapClonedFromWholesale(retailMap, wholesaleMap, { minCompared = 20, minSameRatio = 0.95 } = {}) {
  const retail = retailMap && typeof retailMap === "object" ? retailMap : {};
  const wholesale = wholesaleMap && typeof wholesaleMap === "object" ? wholesaleMap : {};
  let compared = 0;
  let same = 0;

  Object.keys(wholesale).forEach((rawCode) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;
    const wholesaleRate = toPositiveNumber(wholesale[rawCode] ?? wholesale[code]);
    const retailRate = toPositiveNumber(retail[rawCode] ?? retail[code]);
    if (!(wholesaleRate > 0) || !(retailRate > 0)) return;
    compared += 1;
    if (wholesaleRate === retailRate) same += 1;
  });

  if (compared < minCompared) return false;
  return (same / compared) >= minSameRatio;
}

/**
 * Drop retail city maps that are clones of wholesale when at least one other city
 * has real distinct retail. Prevents publishing wholesale-as-retail (forbidden).
 * Returns { retailRegionPriceMaps, scrubbedRegions, warnings }.
 */
export function scrubClonedRetailRegionPriceMaps(retailRegionPriceMaps, regionPriceMaps) {
  const retailSource = retailRegionPriceMaps && typeof retailRegionPriceMaps === "object"
    ? retailRegionPriceMaps
    : {};
  const wholesaleSource = regionPriceMaps && typeof regionPriceMaps === "object"
    ? regionPriceMaps
    : {};
  const next = { ...retailSource };
  const scrubbedRegions = [];
  const warnings = [];

  const regions = [...new Set([
    ...Object.keys(retailSource),
    ...Object.keys(wholesaleSource),
  ])].map((region) => String(region || "").trim().toLowerCase()).filter(Boolean);

  const distinctRetailCities = regions.filter((region) => (
    !retailMapClonedFromWholesale(retailSource[region], wholesaleSource[region])
    && Object.keys(keepPositivePublishedPrices(retailSource[region] || {})).length > 0
  ));

  if (!distinctRetailCities.length) {
    return { retailRegionPriceMaps: next, scrubbedRegions, warnings };
  }

  regions.forEach((region) => {
    if (!retailMapClonedFromWholesale(retailSource[region], wholesaleSource[region])) return;
    next[region] = {};
    scrubbedRegions.push(region);
    warnings.push(
      `${region} retail matched wholesale on nearly every item (stale feed column). Cleared until costing-sheet retail is published (Jeddah = column CL). Set GOOGLE_APPS_SCRIPT_TOKEN for Sheets API fetch, or republish Apps Script / direct price-feed with feedVersion 2026-12-15-jeddah-retail-cl.`,
    );
  });

  return { retailRegionPriceMaps: next, scrubbedRegions, warnings };
}
