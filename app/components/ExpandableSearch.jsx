"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useAppLanguage } from "../lib/appLanguage";
import { uiMotionLabel } from "../lib/uiMotion";

export default function ExpandableSearch({
  value,
  onChange,
  placeholder,
  language: languageProp,
  className = "",
  inputClassName = "moduleInput",
  type = "search",
  id,
  ...rest
}) {
  const { language: contextLanguage } = useAppLanguage();
  const language = languageProp || contextLanguage || "en";
  const generatedId = useId();
  const inputId = id || generatedId;
  const inputRef = useRef(null);
  const [mobile, setMobile] = useState(false);
  const [open, setOpen] = useState(Boolean(String(value || "").trim()));

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(max-width: 700px)");
    const sync = () => setMobile(Boolean(media.matches));
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    if (String(value || "").trim()) setOpen(true);
  }, [value]);

  const expanded = !mobile || open;
  const searchLabel = uiMotionLabel(language, "search");
  const closeLabel = uiMotionLabel(language, "closeSearch");

  return (
    <div
      className={`expandableSearch ${className}`.trim()}
      data-expanded={expanded ? "true" : "false"}
      data-mobile={mobile ? "true" : "false"}
    >
      {mobile ? (
        <button
          type="button"
          className="expandableSearchToggle"
          aria-expanded={expanded}
          aria-controls={inputId}
          aria-label={expanded ? closeLabel : searchLabel}
          onClick={() => {
            setOpen((current) => {
              const next = !current;
              if (next) {
                window.setTimeout(() => inputRef.current?.focus(), 40);
              }
              return next;
            });
          }}
        >
          <span aria-hidden="true">{expanded ? "×" : "⌕"}</span>
        </button>
      ) : null}
      <input
        {...rest}
        ref={inputRef}
        id={inputId}
        className={inputClassName}
        type={type}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder || searchLabel}
        onChange={onChange}
        onBlur={() => {
          if (mobile && !String(value || "").trim()) setOpen(false);
        }}
      />
    </div>
  );
}
