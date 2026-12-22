import { createClient } from "@supabase/supabase-js";
import { canViewManagementReports, normalizeAccessRole } from "../../lib/moduleAccess.js";
import {
  filterIncentiveSalesmanOptions,
  mergeIncentivePeopleOptions,
  parseIncentiveMonth,
  resolveIncentiveViewerScope,
  restrictIncentiveReportToCodes,
} from "../../lib/salesmanIncentive.js";
import { normalizeReportSalesmanCode } from "../../lib/salesmanReportIdentity.js";
import {
  buildSalesmanIncentiveReportFromDb,
  listIncentiveCollectorProfiles,
  listIncentiveSalesmen,
} from "../../lib/salesmanIncentiveServer.js";
import { getKsaDateString } from "../../lib/workdayActivity.js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";

export const runtime = "nodejs";
export const maxDuration = 300;

const ALL_SALESMEN_PARAM = "__all__";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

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
    .select("id,role,salesman_code,salesman_name")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("No profile found for this user");
  return data;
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
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await getProfile(admin, user.id);
    const url = new URL(request.url);
    const month = parseIncentiveMonth(url.searchParams.get("month"), getKsaDateString());
    const requestedSalesmen = url.searchParams.getAll("salesman")
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    const wantsAll = requestedSalesmen.includes(ALL_SALESMEN_PARAM);
    const optionsOnly = url.searchParams.get("optionsOnly") === "1";

    // Management roles keep company-wide access. Team heads see only themselves
    // and reporting-chain subordinates — not peers, shared books, or bosses.
    let scope;
    try {
      const role = normalizeAccessRole(profile?.role);
      const salesScope = canViewManagementReports(role)
        ? null
        : await resolveSalesScopeForUserId(admin, user.id);
      scope = resolveIncentiveViewerScope({
        profile,
        salesScope,
        requestedCodes: wantsAll ? [] : requestedSalesmen,
      });
    } catch (scopeError) {
      return Response.json({ success: false, error: scopeError.message }, { status: 403 });
    }

    // Viewers who can pick a salesman only get the dropdown until they choose
    // one (or "All"), so opening the screen never calculates the whole company.
    const skipReport = optionsOnly && scope.canSelectSalesman;

    const [report, salesmen, collectors] = await Promise.all([
      skipReport
        ? Promise.resolve({ month, reportSkipped: true })
        : buildSalesmanIncentiveReportFromDb(admin, {
          month,
          salesmanCodes: scope.salesmanCodes,
          includeCollectors: scope.hasAllAccess,
        }),
      scope.canSelectSalesman
        ? listIncentiveSalesmen(admin, { month }).then((options) => {
          if (scope.hasAllAccess) return options;
          const filtered = filterIncentiveSalesmanOptions(options, scope.allowedCodes);
          if (filtered.length) return filtered;
          return (salesScope?.reportingTeamMembers || [])
            .filter((member) => scope.allowedCodes.includes(normalizeReportSalesmanCode(member?.salesman_code)))
            .map((member) => ({
              salesman_code: normalizeReportSalesmanCode(member.salesman_code),
              salesman_name: member.salesman_name || member.salesman_code,
            }));
        })
        : Promise.resolve([]),
      scope.hasAllAccess && scope.canSelectSalesman
        ? listIncentiveCollectorProfiles(admin)
        : Promise.resolve([]),
    ]);

    const scopedReport = scope.hasAllAccess || skipReport
      ? report
      : restrictIncentiveReportToCodes(report, scope.allowedCodes);

    const collectorCodes = new Set((collectors || []).map((row) => row.salesman_code));
    const showCollectors = !skipReport && scope.hasAllAccess && (
      wantsAll || scope.salesmanCodes.some((code) => collectorCodes.has(normalizeReportSalesmanCode(code)))
    );

    return Response.json({
      success: true,
      ...scopedReport,
      salesmanOptions: mergeIncentivePeopleOptions(salesmen, collectors),
      canViewAll: scope.canSelectSalesman,
      hasCompanyWideAccess: scope.hasAllAccess,
      showCollectors,
    });
  } catch (error) {
    console.error("Salesman incentive report error:", error);
    return Response.json(
      { success: false, error: error.message || "Unable to load the incentive report." },
      { status: 500 },
    );
  }
}
