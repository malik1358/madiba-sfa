/**
 * Direct Google Sheet price feed for MADIBA SFA.
 * Reads Saudi Costing Sheet → Final Costing with Jeddah retail from column CL.
 *
 * Bound Cursor App Secrets:
 * - GOOGLE_APPS_SCRIPT_TOKEN: OAuth access/refresh token or service-account JSON
 * - GOOGLE_APPS_SCRIPT_URL: unused for content (legacy Apps Script URL); kept bound
 *
 * Local preview without secrets returns sample JSON labelled sample:true.
 */
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHEET_ID = process.env.PRICE_SHEET_ID || "15DFVFiwKkv3rNdHZkxYzOpGdfFgpc7AkyQGUq6QIzJc";
const SHEET_TAB = process.env.PRICE_SHEET_TAB || "Final Costing";
const PORT = Number(process.env.PORT || 8787);
const FEED_VERSION = "2026-12-15-jeddah-retail-cl";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_FEED_PATH = process.env.LIVE_FEED_JSON
  || path.join(__dirname, "live-feed.json");

function letterIndex(letter) {
  const name = String(letter || "").toUpperCase();
  let index = 0;
  for (let i = 0; i < name.length; i += 1) index = (index * 26) + (name.charCodeAt(i) - 64);
  return index - 1;
}

function toNumber(value) {
  const parsed = Number(String(value || "").replace(/,/g, "").replace(/[^\d.-]/g, ""));
  return parsed > 0 ? parsed : 0;
}

function normalizeHeader(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9>]+/g, " ").trim();
}

function compactCategory(value) {
  return String(value || "").toLowerCase().replace(/[^a-z]/g, "");
}

function isPaperStationeryName(value) {
  return /photocopy|copy\s*paper|\bgsm\b|\breams?\b|(?:\ba4\b.{0,24}\bpaper\b)|(?:\bpaper\b.{0,24}\ba4\b)|\btissues?\b|\btoilet\s*papers?\b|\bkitchen\s*towels?\b|\bnapkins?\b|\bjumbo\s*(?:tissue|roll|papers?)\b|\bpaper\s*jumbo\b/i.test(String(value || ""));
}

function isBuildingMaterialName(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  if (isPaperStationeryName(text)) return false;
  const compact = text.toLowerCase().replace(/[^a-z]/g, "");
  if (compact.includes("buildingmaterial") || compact.includes("buidingmaterial")) return true;
  if (/(?:^|[^a-z0-9])(?:mdf|hdf|osb|hmr|lvl|grade[\s-]*e2|plywood|chipboard|particle\s*boards?|gypsum|plasterboards?|ventilation|ladders?|melamine|blockboards?|sandwich\s*panels?|rebar|concrete|steel\s*mesh|steel\s*bars?|angle\s*irons?|cement\s*boards?|tie\s*rods?|welding\s*rods?|wing\s*nuts?|hessian|jute|curing|mesh)(?:[^a-z0-9]|$)/i.test(text)) return true;
  if (/\bcement\b/i.test(text)) return true;
  if (/\b1220\s*mm\b/i.test(text) && /\b2440\s*mm\b/i.test(text)) return true;
  return false;
}

function isBuildingMaterialItem(itemCode, itemName, category) {
  if (isPaperStationeryName(itemName)) return false;
  const compact = compactCategory(category);
  return compact === "buildingmaterial"
    || compact === "buildingmaterials"
    || compact === "buidingmaterial"
    || compact === "buidingmaterials"
    || compact === "missingcategory"
    || isBuildingMaterialName(itemName);
}

function findHeaderRow(values) {
  const limit = Math.min(8, values.length);
  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const cells = (values[rowIndex] || []).map(normalizeHeader);
    if (cells.some((cell) => cell.includes("product code") || cell.includes("item code"))) {
      return rowIndex;
    }
  }
  return 0;
}

function findLabeledColumn(values, needles, fallbackLetter) {
  const limit = Math.min(8, values.length);
  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = values[rowIndex] || [];
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const cell = normalizeHeader(row[columnIndex]);
      if (!cell || cell.includes("prev")) continue;
      if (needles.some((needle) => cell.includes(needle))) return columnIndex;
    }
  }
  return letterIndex(fallbackLetter);
}

function findSalesValueColumn(values, amount, fallbackLetter) {
  const target = String(amount);
  const limit = Math.min(8, values.length);
  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = values[rowIndex] || [];
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const cell = normalizeHeader(row[columnIndex]);
      if (!cell.includes("sales value")) continue;
      const match = cell.match(/(\d[\d ]*)/);
      if (match && match[1].replace(/ /g, "") === target) return columnIndex;
    }
  }
  return letterIndex(fallbackLetter);
}

function buildFeedFromRows(values) {
  const headerRowIndex = findHeaderRow(values);
  const col = {
    code: letterIndex("B"),
    name: letterIndex("C"),
    category: findLabeledColumn(values, ["product category"], "CP"),
    riyadh: letterIndex("CB"),
    dammam: letterIndex("CF"),
    jeddah: letterIndex("CJ"),
    retailRiyadh: letterIndex("CD"),
    retailDammam: letterIndex("CH"),
    retailJeddah: letterIndex("CL"),
    value2000: findSalesValueColumn(values, 2000, "CM"),
    value5000: findSalesValueColumn(values, 5000, "CN"),
    value10000: findSalesValueColumn(values, 10000, "CO"),
    cashDiscount: findLabeledColumn(values, ["cash discount", "cash disc"], "CP"),
    cbmPerCtn: findLabeledColumn(values, ["cbm ctn", "cbm per ctn"], "F"),
  };

  const priceMap = {};
  const regionPriceMaps = { riyadh: {}, dammam: {}, jeddah: {} };
  const retailRegionPriceMaps = { riyadh: {}, dammam: {}, jeddah: {} };
  const cashDiscountMap = {};
  const valueDiscountMap = {};
  const cbmPerCtnMap = {};
  const sheetItems = [];

  for (let rowIndex = headerRowIndex + 1; rowIndex < values.length; rowIndex += 1) {
    const row = values[rowIndex] || [];
    const itemCode = String(row[col.code] || "").trim().toUpperCase();
    if (!itemCode) continue;
    if (!/^[A-Z][A-Z0-9/.-]{3,20}$/.test(itemCode)) continue;
    const itemName = String(row[col.name] || itemCode).trim();
    const category = String(row[col.category] || "").trim();
    if (isBuildingMaterialItem(itemCode, itemName, category)) continue;

    const riyadh = toNumber(row[col.riyadh]);
    const dammam = toNumber(row[col.dammam]);
    const jeddah = toNumber(row[col.jeddah]);
    const retailRiyadh = toNumber(row[col.retailRiyadh]);
    const retailDammam = toNumber(row[col.retailDammam]);
    const retailJeddah = toNumber(row[col.retailJeddah]);
    const cbmPerCtn = toNumber(row[col.cbmPerCtn]);
    const cashDiscount = String(row[col.cashDiscount] || "").trim();
    const valueSlabs = {};
    const value2000 = String(row[col.value2000] || "").trim();
    const value5000 = String(row[col.value5000] || "").trim();
    const value10000 = String(row[col.value10000] || "").trim();
    if (value2000 && !value2000.includes("#")) valueSlabs["2000"] = value2000;
    if (value5000 && !value5000.includes("#")) valueSlabs["5000"] = value5000;
    if (value10000 && !value10000.includes("#")) valueSlabs["10000"] = value10000;

    if (riyadh > 0) {
      priceMap[itemCode] = riyadh;
      regionPriceMaps.riyadh[itemCode] = riyadh;
    }
    if (dammam > 0) regionPriceMaps.dammam[itemCode] = dammam;
    if (jeddah > 0) regionPriceMaps.jeddah[itemCode] = jeddah;
    if (retailRiyadh > 0) retailRegionPriceMaps.riyadh[itemCode] = retailRiyadh;
    if (retailDammam > 0) retailRegionPriceMaps.dammam[itemCode] = retailDammam;
    if (retailJeddah > 0) retailRegionPriceMaps.jeddah[itemCode] = retailJeddah;
    if (cbmPerCtn > 0) cbmPerCtnMap[itemCode] = cbmPerCtn;
    if (cashDiscount && !cashDiscount.includes("#")) cashDiscountMap[itemCode] = cashDiscount;
    if (Object.keys(valueSlabs).length) valueDiscountMap[itemCode] = valueSlabs;
    sheetItems.push({ item_code: itemCode, item_name: itemName, category, source: "GOOGLE_SHEET" });
  }

  return {
    success: true,
    feedVersion: FEED_VERSION,
    source: "google-sheets-direct",
    generatedAt: new Date().toISOString(),
    columnLetters: {
      riyadhWholesale: "CB",
      riyadhRetail: "CD",
      dammamWholesale: "CF",
      dammamRetail: "CH",
      jeddahWholesale: "CJ",
      jeddahRetail: "CL",
    },
    priceMap,
    regionPriceMaps,
    retailRegionPriceMaps,
    cashDiscountMap,
    valueDiscountMap,
    cbmPerCtnMap,
    sheetItems,
    itemCount: sheetItems.length,
  };
}

function sampleFeed() {
  return {
    success: true,
    sample: true,
    feedVersion: FEED_VERSION,
    source: "sample-local-preview",
    generatedAt: new Date().toISOString(),
    columnLetters: {
      riyadhWholesale: "CB",
      riyadhRetail: "CD",
      dammamWholesale: "CF",
      dammamRetail: "CH",
      jeddahWholesale: "CJ",
      jeddahRetail: "CL",
    },
    note: "Sample only — bind GOOGLE_APPS_SCRIPT_TOKEN for live Final Costing (Jeddah retail = CL).",
    priceMap: { A004035: 127 },
    regionPriceMaps: {
      riyadh: { A004035: 127 },
      dammam: { A004035: 130 },
      jeddah: { A004035: 135.89 },
    },
    retailRegionPriceMaps: {
      riyadh: { A004035: 159 },
      dammam: { A004035: 163 },
      jeddah: { A004035: 170 },
    },
    cashDiscountMap: {},
    valueDiscountMap: {},
    cbmPerCtnMap: {},
    sheetItems: [{
      item_code: "A004035",
      item_name: "Sample item (local preview)",
      category: "Sample",
      source: "SAMPLE",
    }],
    itemCount: 1,
  };
}

function parseToken(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    try {
      return JSON.parse(text);
    } catch {
      return { access_token: text };
    }
  }
  return { access_token: text };
}

async function getAccessToken(tokenConfig) {
  if (!tokenConfig) return "";

  if (tokenConfig.type === "service_account" && tokenConfig.private_key && tokenConfig.client_email) {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const claim = Buffer.from(JSON.stringify({
      iss: tokenConfig.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })).toString("base64url");
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(`${header}.${claim}`);
    signer.end();
    const signature = signer.sign(tokenConfig.private_key, "base64url");
    const assertion = `${header}.${claim}.${signature}`;
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    });
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) throw new Error(`Service-account token exchange failed (${response.status})`);
    const json = await response.json();
    return String(json.access_token || "");
  }

  if (tokenConfig.refresh_token && tokenConfig.client_id && tokenConfig.client_secret) {
    const body = new URLSearchParams({
      client_id: tokenConfig.client_id,
      client_secret: tokenConfig.client_secret,
      refresh_token: tokenConfig.refresh_token,
      grant_type: "refresh_token",
    });
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) throw new Error(`OAuth refresh failed (${response.status})`);
    const json = await response.json();
    return String(json.access_token || "");
  }

  return String(tokenConfig.access_token || tokenConfig.token || "");
}

async function fetchSheetValues(accessToken) {
  const range = encodeURIComponent(SHEET_TAB);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${range}?majorDimension=ROWS`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Sheets API ${response.status}: ${text.slice(0, 300)}`);
  }
  const json = await response.json();
  return Array.isArray(json.values) ? json.values : [];
}

function loadLocalFeedFile() {
  try {
    if (!fs.existsSync(LOCAL_FEED_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(LOCAL_FEED_PATH, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return {
      ...parsed,
      success: true,
      feedVersion: parsed.feedVersion || FEED_VERSION,
      source: parsed.source || "local-live-feed-json",
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function buildLiveFeed() {
  const tokenConfig = parseToken(process.env.GOOGLE_APPS_SCRIPT_TOKEN);
  if (tokenConfig) {
    const accessToken = await getAccessToken(tokenConfig);
    if (!accessToken) throw new Error("Could not resolve a Google access token from GOOGLE_APPS_SCRIPT_TOKEN.");
    const rows = await fetchSheetValues(accessToken);
    if (rows.length < 2) throw new Error("Final Costing returned no rows.");
    return buildFeedFromRows(rows);
  }

  const local = loadLocalFeedFile();
  if (local) return local;
  return sampleFeed();
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: "GET only" }));
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (url.pathname !== "/" && url.pathname !== "/feed" && url.pathname !== "/exec") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: "Not found" }));
      return;
    }

    const feed = await buildLiveFeed();
    const body = JSON.stringify(feed);
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    if (req.method !== "HEAD") res.end(body);
    else res.end();
  } catch (error) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      success: false,
      error: error.message || "Price feed failed",
      feedVersion: FEED_VERSION,
      generatedAt: new Date().toISOString(),
    }));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`madiba-price-feed listening on http://0.0.0.0:${PORT}`);
});
