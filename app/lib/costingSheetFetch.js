/**
 * Authenticated fetch of Saudi Costing Sheet → Final Costing rows.
 * Prefer Google Sheets API when GOOGLE_APPS_SCRIPT_TOKEN (or GOOGLE_SHEETS_ACCESS_TOKEN)
 * is set. Public CSV export is tried only as a last resort (private sheets return 401).
 */
import { PRICE_SHEET_GID, PRICE_SHEET_ID } from "./priceApiConfig.js";
import { parseCsvToRows } from "./pricePayload.js";

const DEFAULT_TAB = "Final Costing";

function parseTokenConfig(raw) {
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

async function resolveAccessToken(tokenConfig) {
  if (!tokenConfig) return "";

  if (tokenConfig.type === "service_account" && tokenConfig.private_key && tokenConfig.client_email) {
    // Minimal JWT for Sheets readonly — avoid pulling googleapis into the Next bundle.
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const claim = Buffer.from(JSON.stringify({
      iss: tokenConfig.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })).toString("base64url");
    const crypto = await import("node:crypto");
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
    if (!response.ok) {
      throw new Error(`Service-account token exchange failed (${response.status}).`);
    }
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
    if (!response.ok) {
      throw new Error(`OAuth refresh failed (${response.status}).`);
    }
    const json = await response.json();
    return String(json.access_token || "");
  }

  return String(tokenConfig.access_token || tokenConfig.token || "");
}

async function fetchViaSheetsApi(sheetId, accessToken, tabName = DEFAULT_TAB) {
  const range = encodeURIComponent(tabName);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?majorDimension=ROWS`;
  const response = await fetch(url, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Sheets API ${response.status}: ${text.slice(0, 240)}`);
  }
  const json = await response.json();
  const values = Array.isArray(json.values) ? json.values : [];
  return values.length > 1 ? values : null;
}

async function fetchViaPublicCsv(sheetId, sheetGid) {
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${sheetGid || "0"}`;
  const response = await fetch(exportUrl, { cache: "no-store", redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Costing sheet CSV export failed (${response.status}).`);
  }

  const text = await response.text();
  if (!text || /<!DOCTYPE html|<html/i.test(text.slice(0, 200))) {
    throw new Error("Costing sheet returned no CSV data (workbook is private).");
  }

  const rows = parseCsvToRows(text);
  return rows.length > 1 ? rows : null;
}

/**
 * @returns {Promise<string[][]|null>}
 */
export async function fetchCostingSheetPayload() {
  const sheetId = String(PRICE_SHEET_ID || process.env.PRICE_SHEET_ID || "").trim();
  const sheetGid = String(PRICE_SHEET_GID || process.env.PRICE_SHEET_GID || "").trim();
  if (!sheetId) return null;

  const tokenRaw = process.env.GOOGLE_APPS_SCRIPT_TOKEN
    || process.env.GOOGLE_SHEETS_ACCESS_TOKEN
    || process.env.GOOGLE_SHEETS_TOKEN
    || "";
  const tokenConfig = parseTokenConfig(tokenRaw);

  if (tokenConfig) {
    const accessToken = await resolveAccessToken(tokenConfig);
    if (!accessToken) {
      throw new Error("Google Sheets token resolved empty.");
    }
    return fetchViaSheetsApi(sheetId, accessToken, process.env.PRICE_SHEET_TAB || DEFAULT_TAB);
  }

  // Private costing workbook: unauthenticated export returns 401.
  return fetchViaPublicCsv(sheetId, sheetGid);
}
