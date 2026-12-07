import { createClient } from "@supabase/supabase-js";
import { canViewManagementReports, isManagementRole } from "../../lib/moduleAccess.js";
import { buildDailyVisitReport } from "../../lib/dailyVisitReportServer.js";
import {
  filterVisitReportAvailableUsers,
  resolveSubordinateUserIds,
  resolveVisitReportAudience,
} from "../../lib/salesHierarchy.js";
import { getKsaDateString } from "../../lib/workdayActivity.js";
import { parseMultiSelectParam } from "../../lib/multiSelect.js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const maxDuration = 60;

async function getAuthUser(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("No authorization header provided");
  }

  const token = authHeader.slice(7);
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Unable to verify user session");
  return user;
}

async function getProfile(admin, userId) {
  const { data, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,email")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("No profile found for this user");
  return data;
}

function canViewAllUsers(profile) {
  const role = String(profile?.role || "").toLowerCase();
  return canViewManagementReports(role) || role === "collector";
}

function canSendVisitReportEmail(profile) {
  const role = String(profile?.role || "").toLowerCase();
  return isManagementRole(role);
}

function parseReportDate(value) {
  const date = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Invalid report date. Use YYYY-MM-DD.");
  }
  return date;
}

async function loadSubordinateIds(admin, profile, viewAll) {
  if (viewAll) return new Set();

  const [profilesRes, usersRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id,salesman_code,salesman_name,role")
      .order("salesman_name"),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  return resolveSubordinateUserIds(
    usersRes.data?.users || [],
    profile,
    profilesRes.data || [],
  );
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete" },
        { status: 500 },
      );
    }

    const user = await getAuthUser(request);
    const url = new URL(request.url);
    const date = parseReportDate(url.searchParams.get("date") || getKsaDateString());
    const userId = parseMultiSelectParam(url.searchParams.getAll("userId"));

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await getProfile(admin, user.id);
    const viewAll = canViewAllUsers(profile);
    const subordinateIds = await loadSubordinateIds(admin, profile, viewAll);
    const audience = resolveVisitReportAudience({
      actorUserId: user.id,
      requestedUserId: userId,
      viewAll,
      subordinateIds,
    });

    if (!audience.allowed) {
      throw new Error("You do not have access to other users' visit reports.");
    }

    const report = await buildDailyVisitReport(admin, {
      date,
      userIdFilter: audience.userIdFilter,
    });

    return Response.json({
      success: true,
      canSendVisitReportEmail: canSendVisitReportEmail(profile),
      canSendPotentialSalesTargetsTrial: String(profile?.role || "").toLowerCase() === "admin",
      ...report,
      availableUsers: filterVisitReportAvailableUsers(
        report.availableUsers,
        audience.allowedUserIds,
      ),
    });
  } catch (error) {
    console.error("Error building daily visit report:", error);
    return Response.json(
      { success: false, error: error.message || "Unable to load daily visit report" },
      { status: 400 },
    );
  }
}
