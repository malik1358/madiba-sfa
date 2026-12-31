"use client";

import { useAppLanguage } from "../lib/appLanguage";
import {
  progressButtonLabel,
  resolveProgressButtonState,
} from "../lib/uiMotion";

export default function ProgressSubmitButton({
  pending = false,
  success = false,
  queued = false,
  disabled = false,
  idleLabel,
  pendingLabel,
  successLabel,
  queuedLabel,
  language: languageProp,
  className = "",
  type = "button",
  onClick,
  children,
  ...rest
}) {
  const { language: contextLanguage } = useAppLanguage();
  const language = languageProp || contextLanguage || "en";
  const state = resolveProgressButtonState({ pending, success, queued });
  const label = progressButtonLabel({
    state,
    language,
    idleLabel: idleLabel || children,
    pendingLabel,
    successLabel,
    queuedLabel,
  });
  const busy = state === "pending";

  return (
    <button
      {...rest}
      type={type}
      className={`progressSubmitButton ${className}`.trim()}
      data-state={state}
      disabled={disabled || busy}
      aria-busy={busy ? "true" : "false"}
      aria-live="polite"
      onClick={busy ? undefined : onClick}
    >
      {busy ? <span className="progressSubmitSpinner" aria-hidden="true" /> : null}
      <span className="progressSubmitLabel">{label}</span>
    </button>
  );
}
