function customerCount(payload) {
  return Array.isArray(payload?.customers) ? payload.customers.length : -1;
}

function inactiveRows(payload) {
  return Array.isArray(payload?.inactiveCustomers) ? payload.inactiveCustomers : [];
}

async function defaultFetchCustomers(accessToken, scope, attempt) {
  const { fetchVisibleCustomersCached } = await import("./mobileDataCache.js");
  return fetchVisibleCustomersCached(accessToken, scope, attempt);
}

/**
 * Load My Day customers with progressive fallbacks.
 * Never treat a missing/empty payload as success while a richer attempt can still run —
 * an empty refresh previously wiped the on-device My Day snapshot.
 */
export async function loadMyDayVisibleCustomers(accessToken, scope, options = {}) {
  const preferred = Array.isArray(options.preferredCustomers)
    ? options.preferredCustomers
    : [];
  const preferredInactive = Array.isArray(options.preferredInactiveCustomers)
    ? options.preferredInactiveCustomers
    : [];
  const fetchCustomers = typeof options.fetchCustomers === "function"
    ? options.fetchCustomers
    : defaultFetchCustomers;
  const reportingTeamOnly = Boolean(options.reportingTeamOnly);
  const attempts = [
    {
      enriched: true,
      includeLatestNearVisit: true,
      includeVisitSchedule: true,
      reportingTeamOnly,
      forceRefresh: true,
    },
    {
      enriched: true,
      includeVisitSchedule: true,
      reportingTeamOnly,
      forceRefresh: true,
    },
    {
      enriched: true,
      reportingTeamOnly,
      forceRefresh: true,
    },
    {
      enriched: true,
      includeVisitSchedule: true,
      reportingTeamOnly,
      forceRefresh: false,
    },
    {
      enriched: true,
      reportingTeamOnly,
      forceRefresh: false,
    },
  ];

  let lastError = null;
  let lastEmptyPayload = null;
  for (const attempt of attempts) {
    try {
      const result = await fetchCustomers(accessToken, scope, attempt);
      const payload = result?.data;
      const count = customerCount(payload);
      if (count > 0) {
        return {
          customers: payload.customers || [],
          inactiveCustomers: inactiveRows(payload),
          fromCache: Boolean(result?.fromCache),
          attempt,
        };
      }
      if (count === 0) {
        lastEmptyPayload = {
          customers: [],
          inactiveCustomers: inactiveRows(payload),
          fromCache: Boolean(result?.fromCache),
          attempt,
        };
        lastError = new Error("Visible customers returned empty.");
        continue;
      }
      lastError = new Error("Visible customers payload missing.");
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || "Unable to load customers."));
    }
  }

  if (preferred.length > 0) {
    return {
      customers: preferred,
      inactiveCustomers: preferredInactive,
      fromCache: true,
      attempt: { fallback: "preferred-snapshot" },
      warning: lastError?.message || "Kept saved customers after refresh returned empty.",
    };
  }

  if (lastEmptyPayload) {
    return lastEmptyPayload;
  }

  throw lastError || new Error("Unable to load visible customers.");
}
