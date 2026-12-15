/**
 * Order PDF / Tally / queue "order date" must follow the save/submit moment,
 * not when a draft was first opened or started.
 *
 * SUBMITTED → submitted_at, then updated_at, then created_at
 * DRAFT (and other) → updated_at (last draft save), then created_at
 */
export function resolveOrderSavedAtIso(order = {}, { fallbackIso = "" } = {}) {
  const status = String(order?.status || "").trim().toUpperCase();
  const submitted = String(order?.submitted_at || "").trim();
  const updated = String(order?.updated_at || "").trim();
  const created = String(order?.created_at || "").trim();
  const fallback = String(fallbackIso || "").trim();

  if (status === "SUBMITTED" || submitted) {
    return submitted || updated || created || fallback || new Date().toISOString();
  }

  return updated || created || submitted || fallback || new Date().toISOString();
}
