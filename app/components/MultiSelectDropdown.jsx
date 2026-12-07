"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  filterMultiSelectOptions,
  isMultiSelectActive,
  multiSelectButtonLabel,
  normalizeMultiSelectOptions,
  normalizeMultiSelectValues,
  toggleMultiSelectValue,
  toggleVisibleMultiSelectValues,
} from "../lib/multiSelect";

const COPY = {
  en: { all: "All", selected: "selected", search: "Type to search", selectAll: "Select all", clear: "Clear", none: "No matches" },
  ar: { all: "الكل", selected: "محدد", search: "اكتب للبحث", selectAll: "تحديد الكل", clear: "مسح", none: "لا توجد نتائج" },
};

/**
 * Checkbox dropdown used for every list/report filter. `selected` is an array of
 * option values; an empty array means "All".
 */
export default function MultiSelectDropdown({
  options = [],
  selected = [],
  onChange,
  label = "",
  allLabel,
  language = "en",
  disabled = false,
  className = "",
  searchThreshold = 8,
}) {
  const copy = COPY[language] || COPY.en;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef(null);
  const searchRef = useRef(null);
  const normalizedOptions = useMemo(() => normalizeMultiSelectOptions(options), [options]);
  const chosen = useMemo(() => normalizeMultiSelectValues(selected), [selected]);
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);
  const visible = useMemo(() => filterMultiSelectOptions(normalizedOptions, query), [normalizedOptions, query]);
  const visibleValues = visible.map((option) => option.value);
  const allVisibleSelected = visible.length > 0 && visibleValues.every((value) => chosenSet.has(value));
  const showSearch = normalizedOptions.length > searchThreshold;
  const active = isMultiSelectActive(chosen);

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
        setQuery("");
      }
    }
    function onKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  const buttonLabel = multiSelectButtonLabel(chosen, normalizedOptions, {
    allLabel: allLabel || copy.all,
    selectedSuffix: copy.selected,
  });

  return (
    <div className={`moduleMultiPick${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`moduleInput moduleMultiPickButton${active ? " isActive" : ""}`}
        aria-label={label ? `${label}: ${buttonLabel}` : buttonLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setOpen((current) => !current);
          setQuery("");
        }}
      >
        <span>{buttonLabel}</span>
      </button>
      {open ? (
        <div
          className="moduleExcelColumnFilterPanel moduleMultiPickPanel"
          role="listbox"
          aria-multiselectable="true"
          aria-label={label}
          onClick={(event) => {
            // Pages often wrap the dropdown in a <label>; stop blank-area clicks from re-toggling the button.
            if (!event.target.closest("label, input, button")) event.preventDefault();
          }}
        >
          {showSearch ? (
            <input
              ref={searchRef}
              className="moduleInput moduleExcelColumnFilterSearch"
              type="search"
              value={query}
              placeholder={copy.search}
              aria-label={label ? `${copy.search} ${label}` : copy.search}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          <div className="moduleMultiPickActions">
            <label className="moduleExcelColumnFilterOption isSelectAll">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={() => onChange(toggleVisibleMultiSelectValues(chosen, visibleValues))}
              />
              <span>{copy.selectAll}</span>
            </label>
            {active ? (
              <button type="button" className="moduleInlineButton" onClick={() => onChange([])}>
                {copy.clear}
              </button>
            ) : null}
          </div>
          <div className="moduleExcelColumnFilterList">
            {visible.map((option) => (
              <label key={option.value} className="moduleExcelColumnFilterOption">
                <input
                  type="checkbox"
                  checked={chosenSet.has(option.value)}
                  onChange={() => onChange(toggleMultiSelectValue(chosen, option.value))}
                />
                <span>{option.label}</span>
              </label>
            ))}
            {visible.length === 0 ? <div className="moduleExcelColumnFilterEmpty">{copy.none}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
