"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppLanguage } from "../lib/appLanguage";
import {
  HOLD_CONFIRM_MS,
  clampHoldProgress,
  holdFillOrigin,
  prefersReducedMotion,
  uiMotionLabel,
} from "../lib/uiMotion";

export default function HoldToConfirmButton({
  onConfirm,
  disabled = false,
  className = "",
  children,
  holdMs = HOLD_CONFIRM_MS,
  language: languageProp,
  type = "button",
  ...rest
}) {
  const { language: contextLanguage, dir } = useAppLanguage();
  const language = languageProp || contextLanguage || "en";
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const frameRef = useRef(0);
  const startedAtRef = useRef(0);
  const holdingRef = useRef(false);
  const confirmedRef = useRef(false);
  const armTimerRef = useRef(0);

  useEffect(() => {
    setReducedMotion(prefersReducedMotion());
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(Boolean(media.matches));
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);

  const stopHold = useCallback((reset = true) => {
    holdingRef.current = false;
    setHolding(false);
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    if (reset && !confirmedRef.current) setProgress(0);
  }, []);

  const finishHold = useCallback(() => {
    if (confirmedRef.current || disabled) return;
    confirmedRef.current = true;
    stopHold(false);
    setProgress(1);
    Promise.resolve(onConfirm?.()).finally(() => {
      window.setTimeout(() => {
        confirmedRef.current = false;
        setProgress(0);
        setArmed(false);
      }, 280);
    });
  }, [disabled, onConfirm, stopHold]);

  const tick = useCallback(() => {
    if (!holdingRef.current) return;
    const next = clampHoldProgress(performance.now() - startedAtRef.current, holdMs);
    setProgress(next);
    if (next >= 1) {
      finishHold();
      return;
    }
    frameRef.current = requestAnimationFrame(tick);
  }, [finishHold, holdMs]);

  const startHold = useCallback(() => {
    if (disabled || confirmedRef.current) return;
    if (reducedMotion) {
      if (armed) {
        finishHold();
        return;
      }
      setArmed(true);
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = window.setTimeout(() => setArmed(false), 4000);
      return;
    }
    holdingRef.current = true;
    setHolding(true);
    startedAtRef.current = performance.now();
    frameRef.current = requestAnimationFrame(tick);
  }, [armed, disabled, finishHold, reducedMotion, tick]);

  useEffect(() => () => {
    stopHold(false);
    window.clearTimeout(armTimerRef.current);
  }, [stopHold]);

  const holdLabel = uiMotionLabel(language, "holdToConfirm");
  const keyboardLabel = uiMotionLabel(language, "keyboardConfirm");
  const origin = holdFillOrigin(dir);

  return (
    <button
      {...rest}
      type={type}
      className={`holdConfirmButton ${className}`.trim()}
      disabled={disabled}
      data-holding={holding ? "true" : "false"}
      data-armed={armed ? "true" : "false"}
      data-fill-origin={origin}
      aria-label={`${typeof children === "string" ? children : ""} ${holdLabel}`.trim()}
      title={reducedMotion ? keyboardLabel : holdLabel}
      onPointerDown={(event) => {
        if (event.button != null && event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        startHold();
      }}
      onPointerUp={() => stopHold(true)}
      onPointerCancel={() => stopHold(true)}
      onPointerLeave={() => {
        if (holdingRef.current) stopHold(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (event.repeat) return;
        startHold();
      }}
      onKeyUp={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (!reducedMotion) stopHold(true);
      }}
      onClick={(event) => {
        event.preventDefault();
      }}
    >
      <span
        className="holdConfirmFill"
        style={{ transform: `scaleX(${progress})` }}
        aria-hidden="true"
      />
      <span className="holdConfirmLabel">
        {children}
        <small className="holdConfirmHint">
          {armed ? keyboardLabel : holdLabel}
        </small>
      </span>
    </button>
  );
}
