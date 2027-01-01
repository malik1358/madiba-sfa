/** Shared timings and labels for field-sales micro-interactions. */

export const HOLD_CONFIRM_MS = 900;
export const MOTION_FAST_MS = 180;
export const MOTION_HANDOFF_MS = 240;

export const UI_MOTION_TEXT = {
  holdToConfirm: { en: "Hold to confirm", ar: "اضغط مطولاً للتأكيد" },
  holdHint: { en: "Keep holding until the bar fills", ar: "استمر بالضغط حتى يمتلئ الشريط" },
  keyboardConfirm: { en: "Press Enter again to confirm", ar: "اضغط Enter مرة أخرى للتأكيد" },
  pleaseWait: { en: "Please wait…", ar: "يرجى الانتظار…" },
  orderPlaced: { en: "Order placed ✓", ar: "تم تقديم الطلب ✓" },
  savedWillSync: { en: "Saved, will sync", ar: "تم الحفظ، ستتم المزامنة" },
  collectionSaved: { en: "Collection saved ✓", ar: "تم حفظ التحصيل ✓" },
  visitSaved: { en: "Visit saved ✓", ar: "تم حفظ الزيارة ✓" },
  draftDeleted: { en: "Draft deleted ✓", ar: "تم حذف المسودة ✓" },
  dayEnded: { en: "Day ended ✓", ar: "انتهى اليوم ✓" },
  search: { en: "Search", ar: "بحث" },
  closeSearch: { en: "Close search", ar: "إغلاق البحث" },
};

export function uiMotionLabel(language, key) {
  const entry = UI_MOTION_TEXT[key];
  if (!entry) return "";
  return language === "ar" ? entry.ar : entry.en;
}

export function prefersReducedMotion(media = typeof window !== "undefined" ? window.matchMedia : null) {
  if (typeof media !== "function") return false;
  try {
    return Boolean(media("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

export function holdFillOrigin(dir) {
  return dir === "rtl" ? "right" : "left";
}

export function clampHoldProgress(elapsedMs, holdMs = HOLD_CONFIRM_MS) {
  const duration = Number(holdMs) > 0 ? Number(holdMs) : HOLD_CONFIRM_MS;
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  return Math.min(1, elapsed / duration);
}

export function resolveProgressButtonState({
  pending = false,
  success = false,
  queued = false,
} = {}) {
  if (pending) return "pending";
  if (queued) return "queued";
  if (success) return "success";
  return "idle";
}

export function progressButtonLabel({
  state,
  language = "en",
  idleLabel,
  pendingLabel,
  successLabel,
  queuedLabel,
} = {}) {
  if (state === "pending") return pendingLabel || uiMotionLabel(language, "pleaseWait");
  if (state === "queued") return queuedLabel || uiMotionLabel(language, "savedWillSync");
  if (state === "success") return successLabel || uiMotionLabel(language, "orderPlaced");
  return idleLabel || "";
}
