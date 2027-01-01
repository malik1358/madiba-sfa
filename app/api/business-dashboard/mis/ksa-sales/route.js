import { createClient } from "@supabase/supabase-js";
import { isManagementRole } from "../../../../lib/moduleAccess.js";
import { loadMisKsaSalesReport } from "../../../../lib/misKsaSalesServer.js";
import { getKsaDateString } from "../../../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 300;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function requireMisAccess(request) {
  if (!supabaseUrl || !serviceKey) {
    const error = new Error("Supabase is not configured");
    error.status = 500;
    throw error;
  }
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
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || !isManagementRole(profile.role)) {
    const denied = new Error("MIS is available to admin and manager only.");
    denied.status = 403;
    throw denied;
  }
  return { admin };
}

export async function GET(request) {
  try {
    const { admin } = await requireMisAccess(request);
    const url = new URL(request.url);
    const report = await loadMisKsaSalesReport(admin, {
      period: url.searchParams.get("period") || "last-7",
      from: url.searchParams.get("from") || "",
      to: url.searchParams.get("to") || "",
      division: url.searchParams.get("division") || "",
      today: getKsaDateString(),
    });
    return Response.json({ success: true, report });
  } catch (error) {
    const status = error?.status || 500;
    return Response.json({ success: false, error: error?.message || "Unable to load KSA sales." }, { status });
  }
}
