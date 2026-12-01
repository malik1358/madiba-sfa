export function normalizeImportedItemName(value) {
  const lines = String(value || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let name = lines[0] || "";
  if (!name) return null;

  name = name
    .replace(/\b(?:(?:[A-Za-z]\s*)?(?:repeat(?:ed)?|repet(?:e|i)?d)|(?:[A-Za-z]\s*)new)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return name || null;
}

/**
 * Split Tally-style "CODE_NAME" (and CODE-NAME / CODE NAME) labels.
 * Codes may include slash variants such as A005215/1.
 */
export function parseCodePrefixedItemLabel(value) {
  const text = String(value || "").replace(/^`/, "").trim();
  if (!text) {
    return { itemCode: "", itemName: "", split: false };
  }

  const match = text.match(/^([A-Za-z0-9][A-Za-z0-9./]*)[_\-\s]+(.+)$/);
  if (match) {
    return {
      itemCode: match[1].trim().toUpperCase(),
      itemName: match[2].trim(),
      split: true,
    };
  }

  return {
    itemCode: text.toUpperCase(),
    itemName: text,
    split: false,
  };
}

/**
 * Collapse Tally CODE_NAME values stored as item_code (e.g. A005215/1_NAME)
 * down to the short code + display name so New Order / catalogue merges do not
 * show the same SKU twice (stock on the long key, price on the short key).
 */
export function canonicalizeCatalogItemRow(item = {}) {
  const rawCode = String(item?.item_code || "").replace(/^`/, "").trim();
  const rawName = String(item?.item_name || "").trim();
  if (!rawCode) {
    return {
      ...item,
      item_code: "",
      item_name: rawName,
      canonicalizedFromCodeName: false,
    };
  }

  const parsed = parseCodePrefixedItemLabel(rawCode);
  if (!parsed.split) {
    return {
      ...item,
      item_code: parsed.itemCode,
      item_name: rawName || parsed.itemName,
      canonicalizedFromCodeName: false,
    };
  }

  const nameLooksLikeCodeOrLabel = !rawName
    || rawName.toUpperCase() === rawCode.toUpperCase()
    || rawName.toUpperCase() === parsed.itemCode;

  return {
    ...item,
    item_code: parsed.itemCode,
    item_name: nameLooksLikeCodeOrLabel ? parsed.itemName : rawName,
    canonicalizedFromCodeName: true,
  };
}
