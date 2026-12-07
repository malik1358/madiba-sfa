export const UNSAVED_ENTRY_EVENT = "madiba-unsaved-entry";

const claims = new Set();
let claimSeq = 0;

function emitUnsavedEntryChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(UNSAVED_ENTRY_EVENT, { detail: { count: claims.size } }));
}

export function claimUnsavedEntry() {
  const key = `unsaved-${++claimSeq}`;
  claims.add(key);
  emitUnsavedEntryChange();
  return () => {
    if (!claims.delete(key)) return;
    emitUnsavedEntryChange();
  };
}

export function claimedUnsavedEntryCount() {
  return claims.size;
}

export function resetUnsavedEntryClaimsForTests() {
  claims.clear();
  claimSeq = 0;
}

export function isEditableControl(element) {
  if (!element) return false;
  const tag = String(element.tagName || "").toUpperCase();
  if (tag === "INPUT") {
    const type = String(element.type || "text").toLowerCase();
    if (["button", "submit", "reset", "hidden", "image"].includes(type)) return false;
    return true;
  }
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (element.isContentEditable) return true;
  return false;
}

export function fieldIsDirty(field) {
  if (!field) return false;
  const type = String(field.type || "").toLowerCase();
  if (["hidden", "submit", "button", "reset", "image"].includes(type)) return false;
  if (type === "checkbox" || type === "radio") {
    return Boolean(field.checked) !== Boolean(field.defaultChecked);
  }
  if (type === "file") {
    return Boolean(field.files && field.files.length > 0);
  }
  return String(field.value || "") !== String(field.defaultValue || "");
}

export function isHtmlFormDirty(form) {
  if (!form) return false;
  if (String(form.getAttribute?.("data-allow-build-reload") || "") === "true") return false;
  const fields = form.querySelectorAll?.("input, textarea, select") || [];
  for (const field of fields) {
    if (fieldIsDirty(field)) return true;
  }
  return false;
}

export const ENTRY_CONTAINER_SELECTOR = [
  "form",
  '[role="dialog"]',
  ".moduleModal",
  ".moduleFormGrid",
  "[data-entry-form]",
].join(", ");

export const NON_ENTRY_CONTAINER_SELECTOR = [
  '[data-allow-build-reload="true"]',
  ".moduleBiFilterGrid",
  ".moduleExcelColumnFilter",
].join(", ");

export function isEntryFormControl(element) {
  if (!isEditableControl(element)) return false;
  if (typeof element.closest !== "function") return false;
  if (element.closest(NON_ENTRY_CONTAINER_SELECTOR)) return false;
  return Boolean(element.closest(ENTRY_CONTAINER_SELECTOR));
}

function controlSnapshot(element) {
  const type = String(element?.type || "").toLowerCase();
  if (type === "checkbox" || type === "radio") return element.checked ? "1" : "0";
  if (type === "file") return element.files && element.files.length > 0 ? "file" : "";
  return String(element?.value ?? "");
}

function defaultSnapshot(element) {
  const type = String(element?.type || "").toLowerCase();
  if (type === "checkbox" || type === "radio") return element.defaultChecked ? "1" : "0";
  if (type === "file") return "";
  return String(element?.defaultValue ?? "");
}

/**
 * Remembers entry-form controls the user actually typed into (React controlled
 * inputs never look dirty via defaultValue) so a build reload waits until the
 * form is saved, reset, or closed.
 */
export function createEntryEditTracker() {
  const baselines = new WeakMap();
  const edited = new Set();

  return {
    noteFocus(element) {
      if (!isEntryFormControl(element) || baselines.has(element)) return;
      baselines.set(element, controlSnapshot(element));
    },
    noteEdit(element) {
      if (!isEntryFormControl(element)) return;
      if (!baselines.has(element)) baselines.set(element, defaultSnapshot(element));
      edited.add(element);
    },
    clearWithin(container) {
      for (const element of [...edited]) {
        if (!container || container === element || container.contains?.(element)) {
          edited.delete(element);
          baselines.delete(element);
        }
      }
    },
    hasPendingEdits() {
      for (const element of [...edited]) {
        if (element.isConnected === false) {
          edited.delete(element);
          baselines.delete(element);
          continue;
        }
        if (controlSnapshot(element) !== baselines.get(element)) return true;
      }
      return false;
    },
  };
}

export function hasOpenUnsavedEntry(root, editTracker = null) {
  if (claims.size > 0) return true;
  if (editTracker?.hasPendingEdits()) return true;
  if (!root) return false;
  if (root.querySelector?.('[data-entry-form="open"]')) return true;
  if (isEditableControl(root.activeElement)) return true;
  const forms = root.querySelectorAll?.("form") || [];
  for (const form of forms) {
    if (isHtmlFormDirty(form)) return true;
  }
  return false;
}
