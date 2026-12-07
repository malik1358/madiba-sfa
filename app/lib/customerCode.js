import { customerAccountCodesMatch, extractLeadingCustomerCodeAndName, normalizeCode } from "./outstanding.js";

export function parsePartyName(partyRaw) {
  const text = String(partyRaw || "").trim();
  if (!text) {
    return { customer_code: "", customer_name: "" };
  }

  const separatorMatch = text.match(/[ _-]+/);
  if (separatorMatch && Number.isInteger(separatorMatch.index) && separatorMatch.index > 0) {
    const codePart = text.slice(0, separatorMatch.index);
    const namePart = text.slice(separatorMatch.index + separatorMatch[0].length).trim();
    const hasDigits = /\d/.test(codePart);
    const isCodeLike = /^[A-Za-z0-9]+$/.test(codePart);
    if (hasDigits && isCodeLike && namePart) {
      return {
        customer_code: normalizeCode(codePart),
        customer_name: namePart,
      };
    }
  }

  const leading = extractLeadingCustomerCodeAndName(text);
  if (leading.customer_code) {
    return {
      customer_code: normalizeCode(leading.customer_code),
      customer_name: leading.customer_name || text,
    };
  }

  return { customer_code: "", customer_name: text };
}

export function canonicalCustomerCode(value) {
  const raw = normalizeCode(value);
  if (!raw) return "";

  const numericPrefix = raw.match(/^(\d{3,6}[A-Z]?)[-\s_]/);
  if (numericPrefix) return numericPrefix[1];

  const parsed = parsePartyName(raw);
  if (parsed.customer_code) return parsed.customer_code;

  const extracted = normalizeCode(extractLeadingCustomerCodeAndName(raw).customer_code);
  if (extracted) return extracted;
  const firstWord = raw.split(/\s+/)[0] || raw;
  return firstWord.includes("-") ? raw : firstWord;
}

export function resolveExistingCollectionCustomerCode(candidates, targetCode) {
  const normalizedTarget = canonicalCustomerCode(targetCode);
  if (!normalizedTarget) return "";

  const matchingCandidates = (candidates || [])
    .map((candidate) => {
      const raw = String(candidate || "").trim();
      return {
        raw,
        canonical: canonicalCustomerCode(raw),
      };
    })
    .filter((candidate) => candidate.raw && customerAccountCodesMatch(candidate.raw, normalizedTarget));

  if (matchingCandidates.length === 0) return "";

  return matchingCandidates.reduce((bestMatch, candidate) => {
    if (
      !bestMatch
      || candidate.canonical.length > bestMatch.canonical.length
      || (
        candidate.canonical.length === bestMatch.canonical.length
        && candidate.canonical.localeCompare(bestMatch.canonical) < 0
      )
    ) {
      return candidate;
    }
    return bestMatch;
  }, null)?.raw || "";
}

export async function ensureCollectionCustomerRecord(admin, customerCode, customerName) {
  const code = canonicalCustomerCode(customerCode);
  if (!code) throw new Error("Customer code is required");

  const { data: existing, error: lookupError } = await admin
    .from("customers")
    .select("customer_code")
    .ilike("customer_code", code)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (existing?.customer_code) return String(existing.customer_code).trim() || code;

  const { data: fuzzyMatches, error: fuzzyLookupError } = await admin
    .from("customers")
    .select("customer_code")
    .ilike("customer_code", `${code}%`)
    .limit(25);

  if (fuzzyLookupError) throw fuzzyLookupError;

  const existingCode = resolveExistingCollectionCustomerCode(
    (fuzzyMatches || []).map((row) => row?.customer_code),
    code,
  );
  if (existingCode) return existingCode;

  const name = String(customerName || code).trim() || code;
  const { error: insertError } = await admin
    .from("customers")
    .insert({
      customer_code: code,
      customer_name: name,
      is_active: true,
    });

  if (insertError) {
    const duplicate = String(insertError.message || "").toLowerCase().includes("duplicate");
    if (duplicate) return code;
    throw insertError;
  }

  return code;
}

export function normalizeCustomerNameKey(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Drop name-as-code ghost rows (code == name, has spaces) when a real coded row with that name is present. */
export function removeDuplicateNameCodeCustomers(customers = []) {
  const rows = Array.isArray(customers) ? customers : [];
  const codedNameKeys = new Set();

  rows.forEach((customer) => {
    const code = String(customer?.customer_code || "").trim();
    const codeKey = normalizeCustomerNameKey(code);
    const nameKey = normalizeCustomerNameKey(customer?.customer_name);
    if (code && !/\s/.test(code) && codeKey && nameKey && codeKey !== nameKey) {
      codedNameKeys.add(nameKey);
    }
  });

  return rows.filter((customer) => {
    const code = String(customer?.customer_code || "").trim();
    const codeKey = normalizeCustomerNameKey(code);
    const nameKey = normalizeCustomerNameKey(customer?.customer_name);
    const isNameAsCode = /\s/.test(code) && codeKey && codeKey === nameKey;
    return !isNameAsCode || !codedNameKeys.has(nameKey);
  });
}

export function isProspectCustomerCode(value) {
  return /^PROSPECT-\d+$/i.test(String(value || "").trim());
}

export function firstWordLooksLikeCustomerCode(word) {
  return /\d/.test(String(word || ""));
}

export function splitPartyByLeadingCode(partyRaw) {
  const text = String(partyRaw || "").trim();
  if (!text) {
    return { customer_code: "", customer_name: "" };
  }

  // Treat 1409_RAWA'I / 1409-BRANCH as code 1409 (same account).
  const embedded = text.match(/^(\d{3,6}[A-Za-z]?)[_\-]+(.+)$/i);
  if (embedded) {
    return {
      customer_code: normalizeCode(embedded[1]),
      customer_name: String(embedded[2] || "").trim(),
    };
  }

  const [firstWord, ...restWords] = text.split(/\s+/);
  if (firstWordLooksLikeCustomerCode(firstWord)) {
    return {
      customer_code: normalizeCode(canonicalCustomerCode(firstWord) || firstWord),
      customer_name: restWords.join(" ").trim(),
    };
  }

  return { customer_code: "", customer_name: text };
}

export function buildCustomerPartyRaw(row) {
  const code = String(row?.customer_code || "").trim();
  const name = String(row?.customer_name || "").trim();

  if (!code && !name) return "";
  if (!code) return name;
  if (!name) return code;
  if (code === name) return code;
  if (name.startsWith(`${code} `) || name.startsWith(`${code}_`) || name.startsWith(`${code}-`)) {
    return name;
  }
  if (code.includes(" ")) return code;
  return `${code} ${name}`.trim();
}

export function resolveCustomerMasterExportFields(row) {
  const partyRaw = buildCustomerPartyRaw(row);
  const parsed = splitPartyByLeadingCode(partyRaw);
  const rawCode = String(row?.customer_code || "").trim();
  const rawName = String(row?.customer_name || "").trim();

  const customer_code =
    canonicalCustomerCode(parsed.customer_code) ||
    canonicalCustomerCode(rawCode) ||
    parsed.customer_code ||
    "";

  let customer_name = "";
  if (rawName) {
    const nameParsed = splitPartyByLeadingCode(rawName);
    const nameCode = canonicalCustomerCode(nameParsed.customer_code || rawName);
    const rawCodeLooksLikeName = /\s/.test(rawCode)
      && !/^\d{3,6}[A-Za-z]?[\s_-]/.test(rawCode);
    const rawNameKey = normalizeCustomerNameKey(rawName);
    const rawCodeKey = normalizeCustomerNameKey(rawCode);
    if (rawCodeLooksLikeName && rawNameKey && rawCodeKey.startsWith(rawNameKey)) {
      customer_name = rawCode;
    } else if (nameCode && customer_code && nameCode === customer_code) {
      customer_name = nameParsed.customer_name || "";
    } else if (!nameCode || nameCode !== customer_code) {
      customer_name = rawName;
    }
  }
  if (!customer_name) {
    customer_name = parsed.customer_name || (customer_code ? "" : partyRaw);
  }

  return {
    partyName: customer_code ? `${customer_code} ${customer_name}`.trim() : (customer_name || partyRaw),
    customer_code,
    customer_name,
  };
}
