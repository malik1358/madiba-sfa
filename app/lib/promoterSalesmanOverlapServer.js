import { formatSupabaseError } from "./dailySalesmanResumeServer.js";
import {
  PROMOTER_SALESMAN_OVERLAP_ENTRY_TYPES,
  findPromoterSalesmanOverlaps,
  isPromoterSideRole,
  isSalesmanSideRole,
} from "./promoterSalesmanOverlap.js";
import { ksaDayBounds } from "./workdayActivity.js";

function isMissingTableError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || message.includes("could not find the table")
    || (message.includes("relation") && message.includes("does not exist"));
}

async function fetchPagedRows(admin, table, select, applyFilters) {
  const pageSize = 1000;
  const rows = [];
  let from = 0;

  while (true) {
    let query = admin.from(table).select(select).range(from, from + pageSize - 1);
    query = applyFilters(query);
    const { data, error } = await query;
    if (error) {
      if (isMissingTableError(error)) return [];
      throw new Error(formatSupabaseError(error));
    }
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function loadPromoterSalesmanOverlapProfiles(admin) {
  const { data, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,is_active");
  if (error) throw new Error(formatSupabaseError(error));
  return (data || []).filter((profile) => {
    if (profile?.is_active === false) return false;
    return isPromoterSideRole(profile?.role) || isSalesmanSideRole(profile?.role);
  });
}

export async function loadPromoterSalesmanOverlapEvents(admin, {
  date,
  profiles,
} = {}) {
  const reportDate = String(date || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error("Overlap report date must be YYYY-MM-DD (KSA).");
  }

  const people = Array.isArray(profiles) && profiles.length
    ? profiles
    : await loadPromoterSalesmanOverlapProfiles(admin);
  const byId = new Map(people.map((profile) => [String(profile.id), profile]));
  const userIds = [...byId.keys()].filter(Boolean);
  if (!userIds.length) return [];

  const { startIso, endIso } = ksaDayBounds(reportDate);
  const logs = await fetchPagedRows(
    admin,
    "daily_activity_logs",
    "id,user_id,entry_type,note,created_at",
    (query) => query
      .in("user_id", userIds)
      .in("entry_type", PROMOTER_SALESMAN_OVERLAP_ENTRY_TYPES)
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("created_at", { ascending: true }),
  );

  return logs.map((log) => {
    const profile = byId.get(String(log.user_id)) || {};
    return {
      userId: log.user_id,
      entryType: log.entry_type,
      note: log.note,
      createdAt: log.created_at,
      role: profile.role,
      salesmanCode: profile.salesman_code,
      salesmanName: profile.salesman_name,
    };
  });
}

export async function loadPromoterSalesmanOverlapReport(admin, { date } = {}) {
  const events = await loadPromoterSalesmanOverlapEvents(admin, { date });
  const rows = findPromoterSalesmanOverlaps(events);
  return {
    date,
    rows,
    lineCount: rows.length,
  };
}
