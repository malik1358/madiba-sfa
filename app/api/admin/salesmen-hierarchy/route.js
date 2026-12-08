import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomInt } from "crypto";
import { pricingRegionMetadata, pricingRegionsFromMetadata } from "../../../lib/regionalPricing.js";
import { isMissingSchemaColumn } from "../../../lib/performanceKpis.js";
import { normalizeDeliverableEmail } from "../../../lib/mailer.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOCAL_LOGIN_DOMAIN = "@madiba-sfa.local";
const ASSIGNABLE_ROLES = [
  "salesman",
  "manager",
  "admin", "report-user", "report_user",
  "invoice-maker",
  "product-promoter",
  "collector",
];

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function hasMeaningfulCode(value) {
  return Boolean(normalizeCode(value));
}

function normalizeCredentialToken(value) {
  return normalizeCode(value)
    .replace(/[^A-Z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .replace(/\.{2,}/g, ".");
}

function normalizeLoginName(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";

  const localPart = text.includes("@") ? text.split("@")[0] : text;
  return localPart
    .replace(/[^a-z0-9._-]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .replace(/\.{2,}/g, ".");
}

function randomSixDigitPassword() {
  return String(randomInt(100000, 1000000));
}

function normalizeName(value, fallback = "") {
  const text = String(value || "").trim();
  return text || fallback;
}

function buildEmailFromLoginName(loginName, suffix = 0) {
  const safeLocal = normalizeLoginName(loginName) || `salesman${Date.now()}`;
  const localPart = suffix > 0 ? `${safeLocal}${suffix}` : safeLocal;
  return `${localPart}${LOCAL_LOGIN_DOMAIN}`;
}

function displayLoginName(email) {
  const localPart = String(email || "").trim().toLowerCase().split("@")[0];
  return normalizeLoginName(localPart) || localPart;
}

function getStoredPassword(metadata) {
  const password = String(metadata?.generated_password || "").trim();
  return /^\d{6}$/.test(password) ? password : "";
}

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (role === "invoice-maker" || role === "invoice_maker") return "invoice-maker";
  if (role === "product-promoter" || role === "product_promoter") return "product-promoter";
  if (role === "report-user" || role === "report_user") return "report-user";
  if (["salesman", "manager", "admin", "report-user", "report_user"].includes(role)) return role;
  return "salesman";
}

function isInvoiceMakerRole(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return normalized === "invoice-maker" || normalized === "invoice_maker";
}

function isProductPromoterRole(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return normalized === "product-promoter" || normalized === "product_promoter";
}

function codePrefixForRole(role) {
  const normalized = normalizeRole(role);
  if (isInvoiceMakerRole(normalized)) return "IV";
  if (isProductPromoterRole(normalized)) return "PP";
  if (normalized === "collector") return "CL";
  if (normalized === "manager") return "MG";
  if (normalized === "admin") return "AD";
  if (normalized === "report-user") return "RU";
  return "SM";
}

function generateAutoSalesmanCode(existingCodes, role) {
  const prefix = codePrefixForRole(role);
  const usedCodes = new Set((existingCodes || []).map((code) => normalizeCode(code)).filter(Boolean));
  let maxSequence = 0;

  usedCodes.forEach((code) => {
    if (!code.startsWith(prefix)) return;
    const suffix = Number.parseInt(code.slice(prefix.length), 10);
    if (Number.isFinite(suffix)) {
      maxSequence = Math.max(maxSequence, suffix);
    }
  });

  let nextSequence = maxSequence + 1;
  let candidate = `${prefix}${String(nextSequence).padStart(3, "0")}`;
  while (usedCodes.has(candidate)) {
    nextSequence += 1;
    candidate = `${prefix}${String(nextSequence).padStart(3, "0")}`;
  }

  return candidate;
}

async function syncGeneratedSalesmanCodes(admin) {
  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id,salesman_code,role")
    .in("role", ["salesman", "manager", "admin", "report-user", "report_user", "invoice-maker", "invoice_maker", "product-promoter", "product_promoter", "collector"])
    .order("created_at", { ascending: true });

  if (error) throw error;

  const existingCodes = (profiles || []).map((profile) => profile.salesman_code);

  for (const profile of profiles || []) {
    if (hasMeaningfulCode(profile.salesman_code)) {
      continue;
    }

    const generatedCode = generateAutoSalesmanCode(existingCodes, profile.role);
    const { error: updateError } = await admin
      .from("profiles")
      .update({ salesman_code: generatedCode })
      .eq("id", profile.id);

    if (updateError) throw updateError;
    existingCodes.push(generatedCode);
  }
}

async function getUserMetadata(admin, userId) {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error) throw error;
  return data?.user?.user_metadata || {};
}

async function mergeUserMetadata(admin, userId, patch = {}) {
  const current = await getUserMetadata(admin, userId);
  const { error } = await admin.auth.admin.updateUserById(userId, {
    user_metadata: {
      ...current,
      ...patch,
    },
  });
  if (error) throw error;
}

async function setGeneratedPassword(admin, userId, metadata = {}) {
  const password = randomSixDigitPassword();
  const current = await getUserMetadata(admin, userId).catch(() => ({}));
  const { error } = await admin.auth.admin.updateUserById(userId, {
    password,
    user_metadata: {
      ...current,
      ...metadata,
      generated_password: password,
      generated_password_mode: "random6",
    },
  });

  if (error) throw error;
  return password;
}

async function autoCreateExistingSalesmen(admin) {
  const salesmanMap = new Map();
  const pageSize = 1000;

  for (let page = 0; page < 100; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data: rows, error: rowsError } = await admin
      .from("active_sales")
      .select("salesman_code,salesman_name")
      .not("salesman_code", "is", null)
      .range(from, to);

    if (rowsError) {
      throw new Error(rowsError.message || "Unable to read existing salesmen from sales data.");
    }

    const list = rows || [];
    list.forEach((row) => {
      const code = normalizeCode(row.salesman_code);
      if (!code) return;

      const name = normalizeName(row.salesman_name, code);
      if (!salesmanMap.has(code)) {
        salesmanMap.set(code, { code, name });
        return;
      }

      const existing = salesmanMap.get(code);
      if (!existing.name || existing.name === code) {
        salesmanMap.set(code, { code, name });
      }
    });

    if (list.length < pageSize) break;
  }

  const salesmenFromData = Array.from(salesmanMap.values());
  if (salesmenFromData.length === 0) {
    return { created: 0, skipped: 0, failed: 0, details: [], message: "No salesman data found in sales_raw." };
  }

  const codes = salesmenFromData.map((item) => item.code);
  const existingProfiles = [];

  for (let index = 0; index < codes.length; index += 200) {
    const batch = codes.slice(index, index + 200);
    const { data: rows, error: profilesError } = await admin
      .from("profiles")
      .select("salesman_code")
      .in("salesman_code", batch);

    if (profilesError) throw profilesError;
    existingProfiles.push(...(rows || []));
  }

  const existingCodeSet = new Set(existingProfiles.map((row) => normalizeCode(row.salesman_code)).filter(Boolean));

  const usersRes = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (usersRes.error) throw usersRes.error;

  const usedEmails = new Set((usersRes.data?.users || []).map((user) => String(user.email || "").toLowerCase()).filter(Boolean));

  let created = 0;
  let skipped = 0;
  let failed = 0;
  const details = [];

  for (const salesman of salesmenFromData) {
    if (existingCodeSet.has(salesman.code)) {
      skipped += 1;
      continue;
    }

    let createdUser = null;
    let createdEmail = "";
    const password = randomSixDigitPassword();

    for (let suffix = 0; suffix < 20; suffix += 1) {
      const candidateEmail = buildEmailFromLoginName(salesman.code, suffix);
      if (usedEmails.has(candidateEmail)) continue;

      const { data: userData, error: createUserError } = await admin.auth.admin.createUser({
        email: candidateEmail,
        password,
        email_confirm: true,
        user_metadata: {
          head_salesman_code: null,
          head_salesman_name: null,
          generated_password: password,
          generated_password_mode: "random6",
        },
      });

      if (!createUserError && userData?.user?.id) {
        createdUser = userData.user;
        createdEmail = candidateEmail;
        usedEmails.add(candidateEmail);
        break;
      }
    }

    if (!createdUser?.id) {
      failed += 1;
      details.push({ salesman_code: salesman.code, status: "failed", error: "Unable to create auth user" });
      continue;
    }

    const { error: profileInsertError } = await admin.from("profiles").upsert({
      id: createdUser.id,
      role: "salesman",
      salesman_code: salesman.code,
      salesman_name: salesman.name,
    });

    if (profileInsertError) {
      await admin.auth.admin.deleteUser(createdUser.id);
      failed += 1;
      details.push({ salesman_code: salesman.code, status: "failed", error: profileInsertError.message || "Unable to create profile" });
      continue;
    }

    created += 1;
    details.push({
      salesman_code: salesman.code,
      salesman_name: salesman.name,
      email: createdEmail,
      login_name: displayLoginName(createdEmail),
      password,
      status: "created",
    });
  }

  return {
    created,
    skipped,
    failed,
    details,
    message: `Auto-create completed. Created: ${created}, skipped existing: ${skipped}, failed: ${failed}.`,
  };
}

async function requireManagementAccess(admin, request) {
  const authHeader = request.headers.get("authorization");

  if (!authHeader?.startsWith("Bearer ")) {
    return { error: NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 }) };
  }

  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: userError } = await admin.auth.getUser(token);

  if (userError || !user) {
    return { error: NextResponse.json({ success: false, error: "Invalid login session" }, { status: 401 }) };
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profileError || !profile || !["admin", "report-user", "report_user", "manager", "invoice-maker", "invoice_maker"].includes(String(profile.role || "").toLowerCase())) {
    return { error: NextResponse.json({ success: false, error: "Only management can access salesman hierarchy." }, { status: 403 }) };
  }

  return { user };
}

async function loadSalesmen(admin) {
  const roleFilter = ["salesman", "manager", "admin", "report-user", "report_user", "invoice-maker", "invoice_maker", "product-promoter", "product_promoter", "collector"];
  let profilesRes = await admin
    .from("profiles")
    .select("id,salesman_code,salesman_name,role,is_active,report_email,activity_reminders_enabled,stock_take_access,home_latitude,home_longitude")
    .in("role", roleFilter)
    .order("salesman_name");

  if (profilesRes.error && isMissingSchemaColumn(profilesRes.error)) {
    profilesRes = await admin
      .from("profiles")
      .select("id,salesman_code,salesman_name,role,is_active,report_email,activity_reminders_enabled,stock_take_access")
      .in("role", roleFilter)
      .order("salesman_name");
  }

  if (profilesRes.error && isMissingSchemaColumn(profilesRes.error)) {
    profilesRes = await admin
      .from("profiles")
      .select("id,salesman_code,salesman_name,role,is_active,report_email")
      .in("role", roleFilter)
      .order("salesman_name");
  }

  if (profilesRes.error && isMissingSchemaColumn(profilesRes.error)) {
    profilesRes = await admin
      .from("profiles")
      .select("id,salesman_code,salesman_name,role,is_active")
      .in("role", roleFilter)
      .order("salesman_name");
  }

  const usersRes = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });

  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  const authUsers = usersRes.data?.users || [];
  const authMap = new Map(authUsers.map((user) => [user.id, user]));

  return (profilesRes.data || []).map((profile) => {
    const authUser = authMap.get(profile.id);
    const metadata = authUser?.user_metadata || authUser?.app_metadata || {};

    return {
      id: profile.id,
      salesman_code: profile.salesman_code || "",
      salesman_name: profile.salesman_name || "",
      role: profile.role || "",
      is_active: profile.is_active !== false,
      activity_reminders_enabled: profile.activity_reminders_enabled !== false,
      stock_take_access: profile.stock_take_access === true,
      home_latitude: profile.home_latitude != null && Number.isFinite(Number(profile.home_latitude))
        ? Number(profile.home_latitude)
        : null,
      home_longitude: profile.home_longitude != null && Number.isFinite(Number(profile.home_longitude))
        ? Number(profile.home_longitude)
        : null,
      email: authUser?.email || "",
      report_email: String(profile.report_email || "").trim(),
      login_name: displayLoginName(authUser?.email || ""),
      head_salesman_code: metadata.head_salesman_code || "",
      head_salesman_name: metadata.head_salesman_name || "",
      pricing_region: pricingRegionsFromMetadata(metadata)[0],
      pricing_regions: pricingRegionsFromMetadata(metadata),
      default_password: getStoredPassword(metadata),
    };
  });
}

async function syncGeneratedSalesmanPasswords(admin) {
  const [profilesRes, usersRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id,salesman_code,role")
      .in("role", ["salesman", "invoice-maker", "invoice_maker", "product-promoter", "product_promoter", "collector"]),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  const authMap = new Map((usersRes.data?.users || []).map((user) => [user.id, user]));

  for (const profile of profilesRes.data || []) {
    const authUser = authMap.get(profile.id);
    const metadata = authUser?.user_metadata || authUser?.app_metadata || {};
    if (getStoredPassword(metadata)) {
      continue;
    }

    const password = await setGeneratedPassword(admin, profile.id, metadata);

    if (!password) {
      throw new Error(`Unable to generate password for ${profile.salesman_code || profile.id}.`);
    }
  }
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const access = await requireManagementAccess(admin, request);
    if (access.error) return access.error;

    const autoCreateSummary = await autoCreateExistingSalesmen(admin);
    await syncGeneratedSalesmanPasswords(admin);
    await syncGeneratedSalesmanCodes(admin);

    const salesmen = await loadSalesmen(admin);

    return NextResponse.json({
      success: true,
      salesmen,
      autoCreateSummary,
      headOptions: salesmen
        .filter((salesman) => !isInvoiceMakerRole(salesman.role))
        .map((salesman) => ({
          id: salesman.id,
          salesman_code: salesman.salesman_code,
          salesman_name: salesman.salesman_name,
          is_active: salesman.is_active !== false,
        })),
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to load salesman hierarchy." }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const access = await requireManagementAccess(admin, request);
    if (access.error) return access.error;

    const body = await request.json();
    const mode = String(body?.mode || "").trim();

    if (mode === "auto-create-existing-salesmen") {
      const summary = await autoCreateExistingSalesmen(admin);
      return NextResponse.json({ success: true, ...summary });
    }

    if (mode === "create-salesman") {
      const inputLogin = String(body?.email || body?.loginName || "").trim().toLowerCase();
      const requestedRole = String(body?.role || "salesman").trim().toLowerCase();
      const isCollectionOnly = requestedRole === "collector";
      const selectedRole = isCollectionOnly ? "salesman" : normalizeRole(requestedRole);
      const salesmanName = String(body?.salesmanName || "").trim();
      const headSalesmanCode = normalizeCode(body?.headSalesmanCode || "");
      const loginName = normalizeLoginName(inputLogin);
      const email = inputLogin.includes("@") ? inputLogin : buildEmailFromLoginName(loginName);

      if (!loginName || !salesmanName) {
        return NextResponse.json({ success: false, error: "Username and salesman name are required." }, { status: 400 });
      }

      if (isProductPromoterRole(selectedRole) && !headSalesmanCode) {
        return NextResponse.json({ success: false, error: "Product promoter must be assigned under a head salesman." }, { status: 400 });
      }

      const { data: existingProfiles, error: existingProfilesError } = await admin
        .from("profiles")
        .select("salesman_code")
        .in("role", ["salesman", "manager", "admin", "report-user", "report_user", "invoice-maker", "invoice_maker", "product-promoter", "product_promoter", "collector"]);

      if (existingProfilesError) throw existingProfilesError;
      const salesmanCode = generateAutoSalesmanCode(
        (existingProfiles || []).map((profile) => profile.salesman_code),
        isCollectionOnly ? "collector" : selectedRole
      );

      let headSalesmanName = "";
      if (headSalesmanCode && !isInvoiceMakerRole(selectedRole)) {
        const { data: headSalesman, error: headError } = await admin
          .from("profiles")
          .select("salesman_name,salesman_code")
          .eq("salesman_code", headSalesmanCode)
          .maybeSingle();

        if (headError) throw headError;
        if (!headSalesman) {
          return NextResponse.json({ success: false, error: "Head salesman not found." }, { status: 404 });
        }

        headSalesmanName = headSalesman.salesman_name || "";
      }

      const password = randomSixDigitPassword();
      const { data: createdUser, error: createUserError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          collection_only: isCollectionOnly,
          head_salesman_code: isInvoiceMakerRole(selectedRole) ? null : (headSalesmanCode || null),
          head_salesman_name: isInvoiceMakerRole(selectedRole) ? null : (headSalesmanName || null),
          ...pricingRegionMetadata(body?.pricingRegions || body?.pricingRegion),
          generated_password: password,
          generated_password_mode: "random6",
        },
      });

      if (createUserError) {
        return NextResponse.json({ success: false, error: createUserError.message || "Unable to create salesman login." }, { status: 409 });
      }

      const userId = createdUser?.user?.id;
      if (!userId) {
        return NextResponse.json({ success: false, error: "Created user id is missing." }, { status: 500 });
      }

      const reportEmail = normalizeDeliverableEmail(body?.reportEmail);
      const { error: profileInsertError } = await admin.from("profiles").upsert({
        id: userId,
        role: selectedRole,
        salesman_code: salesmanCode,
        salesman_name: salesmanName,
        ...(reportEmail ? { report_email: reportEmail } : {}),
      });

      if (profileInsertError) {
        await admin.auth.admin.deleteUser(userId);
        throw profileInsertError;
      }

      return NextResponse.json({
        success: true,
        message: `${isCollectionOnly ? "Collector" : isInvoiceMakerRole(selectedRole) ? "Invoice maker" : selectedRole === "product-promoter" ? "Product promoter" : selectedRole === "report-user" ? "Report user" : selectedRole === "admin" ? "Admin" : selectedRole === "manager" ? "Manager" : "Salesman"} ${salesmanName} created successfully.`,
        created: {
          id: userId,
          email,
          login_name: loginName,
          salesman_code: salesmanCode,
          salesman_name: salesmanName,
          role: isCollectionOnly ? "collector" : selectedRole,
          password,
        },
      });
    }

    if (mode === "assign-head") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const headSalesmanCode = normalizeCode(body?.headSalesmanCode || "");

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      const { data: salesmen, error: salesmenError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();

      if (salesmenError) throw salesmenError;

      let headSalesmanName = "";
      if (headSalesmanCode) {
        const { data: headSalesman, error: headError } = await admin
          .from("profiles")
          .select("salesman_name,salesman_code")
          .eq("salesman_code", headSalesmanCode)
          .maybeSingle();

        if (headError) throw headError;
        if (!headSalesman) {
          return NextResponse.json({ success: false, error: "Head salesman not found." }, { status: 404 });
        }

        headSalesmanName = headSalesman.salesman_name || "";
      }

      const regionMeta = pricingRegionMetadata(body?.pricingRegions || body?.pricingRegion);
      await mergeUserMetadata(admin, salesmen.id, {
        head_salesman_code: headSalesmanCode || null,
        head_salesman_name: headSalesmanName || null,
        ...regionMeta,
      });

      return NextResponse.json({
        success: true,
        message: `Saved ${salesmen.salesman_name || salesmen.salesman_code || salesmanId}: head ${headSalesmanCode || "none"}, region ${regionMeta.pricing_regions.join(" + ")}.`,
      });
    }

    if (mode === "set-active") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const isActive = body?.isActive !== false;

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name,is_active")
        .eq("id", salesmanId)
        .single();

      if (targetError) throw targetError;

      const { error: updateError } = await admin
        .from("profiles")
        .update({ is_active: isActive })
        .eq("id", salesmanId);

      if (updateError) throw updateError;

      return NextResponse.json({
        success: true,
        message: isActive
          ? `${target.salesman_name || target.salesman_code || salesmanId} is active again and will appear in User Activity.`
          : `${target.salesman_name || target.salesman_code || salesmanId} is inactive and hidden from User Activity.`,
      });
    }

    if (mode === "set-report-email") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const reportEmail = normalizeDeliverableEmail(body?.reportEmail);

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      if (String(body?.reportEmail || "").trim() && !reportEmail) {
        return NextResponse.json({ success: false, error: "Enter a real email address, not a login username." }, { status: 400 });
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();

      if (targetError) throw targetError;

      const { error: updateError } = await admin
        .from("profiles")
        .update({ report_email: reportEmail || null })
        .eq("id", salesmanId);

      if (updateError) {
        if (isMissingSchemaColumn(updateError)) {
          return NextResponse.json({
            success: false,
            error: "Run sql/setup_profile_report_email.sql in Supabase to store report emails.",
          }, { status: 400 });
        }
        throw updateError;
      }

      return NextResponse.json({
        success: true,
        message: reportEmail
          ? `Daily visit reports for ${target.salesman_name || target.salesman_code || salesmanId} will go to ${reportEmail}, plus every head above them.`
          : `Cleared the report email for ${target.salesman_name || target.salesman_code || salesmanId}.`,
        reportEmail,
      });
    }

    if (mode === "set-activity-reminders") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const activityRemindersEnabled = body?.activityRemindersEnabled !== false;

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();

      if (targetError) throw targetError;

      const { error: updateError } = await admin
        .from("profiles")
        .update({ activity_reminders_enabled: activityRemindersEnabled })
        .eq("id", salesmanId);

      if (updateError) {
        if (isMissingSchemaColumn(updateError)) {
          return NextResponse.json({
            success: false,
            error: "Run sql/setup_profile_activity_reminders.sql in Supabase to store the activity reminder setting.",
          }, { status: 400 });
        }
        throw updateError;
      }

      return NextResponse.json({
        success: true,
        message: activityRemindersEnabled
          ? `Activity reminders are on for ${target.salesman_name || target.salesman_code || salesmanId}.`
          : `Activity reminders are off for ${target.salesman_name || target.salesman_code || salesmanId}. They will not get inactivity or late-login reminders. Background GPS still runs.`,
        activityRemindersEnabled,
      });
    }

    if (mode === "set-stock-take-access") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const stockTakeAccess = body?.stockTakeAccess === true;

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();

      if (targetError) throw targetError;

      const { error: updateError } = await admin
        .from("profiles")
        .update({ stock_take_access: stockTakeAccess })
        .eq("id", salesmanId);

      if (updateError) {
        if (isMissingSchemaColumn(updateError)) {
          return NextResponse.json({
            success: false,
            error: "Run sql/setup_stock_take.sql in Supabase to store stock take access.",
          }, { status: 400 });
        }
        throw updateError;
      }

      return NextResponse.json({
        success: true,
        message: stockTakeAccess
          ? `Stock Take access is on for ${target.salesman_name || target.salesman_code || salesmanId}.`
          : `Stock Take access is off for ${target.salesman_name || target.salesman_code || salesmanId}.`,
        stockTakeAccess,
      });
    }

    if (mode === "set-home-location") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const latitudeRaw = body?.latitude;
      const longitudeRaw = body?.longitude;
      const clearing = (latitudeRaw === "" || latitudeRaw == null)
        && (longitudeRaw === "" || longitudeRaw == null);
      const latitudeProvided = latitudeRaw != null && String(latitudeRaw).trim() !== "";
      const longitudeProvided = longitudeRaw != null && String(longitudeRaw).trim() !== "";
      const latitude = clearing ? null : Number(latitudeRaw);
      const longitude = clearing ? null : Number(longitudeRaw);

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }
      if (!clearing && (!latitudeProvided || !longitudeProvided
        || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)) {
        return NextResponse.json({ success: false, error: "Enter a valid latitude and longitude, or clear both fields." }, { status: 400 });
      }

      if (!clearing) {
        try {
          const { assertNotMadibaStoreHomeLocation } = await import("../../../lib/madibaStoreLocation.js");
          assertNotMadibaStoreHomeLocation({ latitude, longitude });
        } catch (storeHomeError) {
          return NextResponse.json({
            success: false,
            error: storeHomeError?.message || "Home location cannot be the MADIBA store.",
          }, { status: 400 });
        }
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();
      if (targetError) throw targetError;

      const { error: updateError } = await admin
        .from("profiles")
        .update({ home_latitude: latitude, home_longitude: longitude })
        .eq("id", salesmanId);
      if (updateError) {
        if (isMissingSchemaColumn(updateError)) {
          return NextResponse.json({
            success: false,
            error: "Apply supabase/migrations/20260929120000_salesman_home_locations.sql before saving home locations.",
          }, { status: 400 });
        }
        throw updateError;
      }

      let cleanup = { removed: 0, customerCodes: [] };
      if (!clearing) {
        const { clearCustomerPinsAtHomeLocation } = await import("../../../lib/homeLocationServer.js");
        cleanup = await clearCustomerPinsAtHomeLocation(admin, {
          latitude,
          longitude,
          actor: {
            id: access.user.id,
            email: access.user.email,
            role: "management",
          },
        });
      }

      return NextResponse.json({
        success: true,
        message: `${target.salesman_name || target.salesman_code || salesmanId} home location saved. Cleared ${cleanup.removed} customer pin(s) within 25 m.`,
        homeLocation: clearing ? null : { latitude, longitude },
        removedCustomerPins: cleanup.removed,
      });
    }

    if (mode === "update-role") {
      const salesmanId = String(body?.salesmanId || "").trim();
      const requestedRole = String(body?.role || "").trim().toLowerCase();

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      if (!ASSIGNABLE_ROLES.includes(requestedRole)) {
        return NextResponse.json({ success: false, error: "Unsupported role." }, { status: 400 });
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name,role")
        .eq("id", salesmanId)
        .single();

      if (targetError) throw targetError;

      const { error: roleUpdateError } = await admin
        .from("profiles")
        .update({ role: requestedRole })
        .eq("id", salesmanId);

      if (roleUpdateError) throw roleUpdateError;

      await mergeUserMetadata(admin, salesmanId, {
        collection_only: requestedRole === "collector",
      });

      return NextResponse.json({
        success: true,
        message: `${target.salesman_name || target.salesman_code || salesmanId} is now ${requestedRole}.`,
      });
    }

    if (mode === "reset-password") {
      const salesmanId = String(body?.salesmanId || "").trim();

      if (!salesmanId) {
        return NextResponse.json({ success: false, error: "Missing salesman id." }, { status: 400 });
      }

      const { data: salesmen, error: salesmenError } = await admin
        .from("profiles")
        .select("id,salesman_code,salesman_name")
        .eq("id", salesmanId)
        .single();

      if (salesmenError) throw salesmenError;

      const currentSalesmen = await loadSalesmen(admin);
      const currentSalesman = currentSalesmen.find((item) => item.id === salesmen.id);

      const password = await setGeneratedPassword(admin, salesmen.id, {
        head_salesman_code: currentSalesman?.head_salesman_code || null,
        head_salesman_name: currentSalesman?.head_salesman_name || null,
        ...pricingRegionMetadata(currentSalesman?.pricing_regions || currentSalesman?.pricing_region),
      });

      return NextResponse.json({
        success: true,
        message: `Password reset for ${salesmen.salesman_name || salesmen.salesman_code || salesmanId}.`,
        password,
      });
    }

    if (mode === "reset-all-passwords") {
      const salesmen = await loadSalesmen(admin);

      const results = [];
      for (const salesman of salesmen) {
        try {
          const password = await setGeneratedPassword(admin, salesman.id, {
            head_salesman_code: salesman.head_salesman_code || null,
            head_salesman_name: salesman.head_salesman_name || null,
            ...pricingRegionMetadata(salesman.pricing_regions || salesman.pricing_region),
          });

          results.push({ salesmanId: salesman.id, success: true, password });
        } catch (error) {
          results.push({ salesmanId: salesman.id, success: false, error: error.message });
        }
      }

      return NextResponse.json({
        success: true,
        message: "Default passwords reset for all salesmen.",
        results,
      });
    }

    return NextResponse.json({ success: false, error: "Unsupported action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to update salesman hierarchy." }, { status: 500 });
  }
}