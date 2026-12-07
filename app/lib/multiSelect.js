/**
 * Shared multi-select filter rules. An empty selection always means "All".
 * Sentinel values such as "ALL" / "all" / "" are dropped so legacy single-value
 * defaults can be passed in unchanged.
 */

const ALL_SENTINELS = new Set(["", "all", "__all__"]);

function valueKey(value) {
  return String(value ?? "").trim();
}

export function normalizeMultiSelectOptions(options) {
  const seen = new Set();
  const result = [];
  for (const option of Array.isArray(options) ? options : []) {
    const value = option && typeof option === "object" ? option.value : option;
    const key = valueKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = option && typeof option === "object" && option.label != null
      ? String(option.label)
      : key;
    result.push({ value: key, label });
  }
  return result;
}

export function normalizeMultiSelectValues(values) {
  const list = Array.isArray(values) ? values : values == null ? [] : [values];
  const seen = new Set();
  const result = [];
  for (const value of list) {
    const key = valueKey(value);
    if (ALL_SENTINELS.has(key.toLowerCase()) || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

export function isMultiSelectActive(values) {
  return normalizeMultiSelectValues(values).length > 0;
}

/** True when `value` passes the filter. Empty selection matches everything. */
export function multiSelectMatches(values, value, { caseInsensitive = false } = {}) {
  const selected = normalizeMultiSelectValues(values);
  if (!selected.length) return true;
  const key = valueKey(value);
  if (!caseInsensitive) return selected.includes(key);
  const needle = key.toUpperCase();
  return selected.some((item) => item.toUpperCase() === needle);
}

export function toggleMultiSelectValue(values, value) {
  const selected = normalizeMultiSelectValues(values);
  const key = valueKey(value);
  if (!key) return selected;
  return selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key];
}

/** Toggle every visible option: select them all, or clear them all when already selected. */
export function toggleVisibleMultiSelectValues(values, visibleValues) {
  const selected = normalizeMultiSelectValues(values);
  const visible = normalizeMultiSelectValues(visibleValues);
  if (!visible.length) return selected;
  const allSelected = visible.every((item) => selected.includes(item));
  if (allSelected) return selected.filter((item) => !visible.includes(item));
  return [...selected, ...visible.filter((item) => !selected.includes(item))];
}

export function filterMultiSelectOptions(options, query) {
  const list = normalizeMultiSelectOptions(options);
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return list;
  return list.filter((option) => (
    option.label.toLowerCase().includes(needle) || option.value.toLowerCase().includes(needle)
  ));
}

export function multiSelectButtonLabel(values, options, { allLabel = "All", selectedSuffix = "selected" } = {}) {
  const selected = normalizeMultiSelectValues(values);
  if (!selected.length) return allLabel;
  if (selected.length === 1) {
    const match = normalizeMultiSelectOptions(options).find((option) => option.value === selected[0]);
    return match ? match.label : selected[0];
  }
  return `${selected.length} ${selectedSuffix}`;
}

/** Comma-separated query string value for API calls ("" when nothing is selected). */
export function serializeMultiSelectParam(values) {
  return normalizeMultiSelectValues(values).join(",");
}

/** Parse a query param written by `serializeMultiSelectParam` (also accepts a single legacy value). */
export function parseMultiSelectParam(raw) {
  if (Array.isArray(raw)) return normalizeMultiSelectValues(raw.flatMap((item) => String(item ?? "").split(",")));
  return normalizeMultiSelectValues(String(raw ?? "").split(","));
}
