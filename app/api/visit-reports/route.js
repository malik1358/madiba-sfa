import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { customerVisibilityScope, ensureCustomerVisibleToScope } from "../../lib/customerAccess.js";
import { shouldRequireTransactionGps } from "../../lib/moduleAccess.js";
import { buildGpsActivityNote, normalizeGpsCapturePlatform } from "../../lib/geo.js";
import {
  CUSTOMER_INACTIVE_WITH_OUTSTANDING_ERROR,
  OUTSTANDING_DATASET_KEY,
  customerHasOutstandingBalance,
  findOutstandingForCustomer,
} from "../../lib/outstanding.js";
import { queueTransactionBossAlerts } from "../../lib/transactionBossAlerts.js";
import { resolveMinNextVisitDateKey, validateNextVisitDate } from "../../lib/nextVisitDate.js";
import { slimVisitStockChecks } from "../../lib/visitReportSave.js";
import { promoteEntryGpsToCustomerIfMissing } from "../../lib/customerGpsHistory.js";
import { isProspectCustomerCode } from "../../lib/customerCode.js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function latestSettingKey(customerCode) {
  return `visit_report_latest:${normalizeCode(customerCode)}`;
}

function historySettingKey(customerCode) {
  return `visit_report_history:${normalizeCode(customerCode)}:${Date.now()}`;
}

function inactiveMetaKey(customerCode) {
  return `customer_inactive_meta:${normalizeCode(customerCode)}`;
}

async function resolveScope(admin, token) {
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    throw new Error("Invalid login session");
  }

  const payload = await resolveSalesScopeForUserId(admin, user.id);
  return customerVisibilityScope({
    userId: user.id,
    role: payload.role,
    hasAllAccess: payload.hasAllAccess,
    visibleSalesmanCodes: payload.visibleSalesmanCodes || [],
    visibleMembers: payload.visibleMembers || [],
    customerVisibleSalesmanCodes: payload.customerVisibleSalesmanCodes,
    customerVisibleMembers: payload.customerVisibleMembers,
    sharedCustomerCodes: payload.sharedCustomerCodes || [],
  });
}

async function ensureCustomerVisible(admin, customerCode, scope) {
  return ensureCustomerVisibleToScope(admin, customerCode, scope);
}

function getBearerToken(request) {
  const authHeader = request.headers.get("authorization");
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : "";
}

export async function PATCH(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const body = await request.json();
    const customerCode = normalizeCode(body?.customerCode);
    if (!customerCode) {
      return NextResponse.json({ success: false, error: "Customer code is required." }, { status: 400 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const scope = await resolveScope(admin, token);

    const location = body?.location || {};
    const latitude = Number(location.latitude ?? body?.latitude);
    const longitude = Number(location.longitude ?? body?.longitude);
    if (shouldRequireTransactionGps(scope.role) && (!Number.isFinite(latitude) || !Number.isFinite(longitude))) {
      return NextResponse.json(
        { success: false, error: "GPS is required. Allow location access in the browser and try again." },
        { status: 400 },
      );
    }

    const visibleCustomer = await ensureCustomerVisible(admin, customerCode, scope);
    const storedCustomerCode = normalizeCode(visibleCustomer.customer_code || customerCode);
    const markingInactive = body?.isActive === false;

    if (markingInactive) {
      const { data: outstandingSetting, error: outstandingError } = await admin
        .from("system_settings")
        .select("setting_value")
        .eq("setting_key", OUTSTANDING_DATASET_KEY)
        .maybeSingle();

      if (outstandingError) throw outstandingError;

      let outstandingDataset = null;
      try {
        outstandingDataset = JSON.parse(outstandingSetting?.setting_value || "null");
      } catch {
        outstandingDataset = null;
      }

      const outstanding = findOutstandingForCustomer(
        outstandingDataset,
        storedCustomerCode,
        visibleCustomer.customer_name,
      );

      if (customerHasOutstandingBalance(outstanding)) {
        return NextResponse.json(
          { success: false, error: CUSTOMER_INACTIVE_WITH_OUTSTANDING_ERROR },
          { status: 400 },
        );
      }
    }

    const { data: updatedCustomer, error: updateError } = await admin
      .from("customers")
      .update({ is_active: body?.isActive !== false })
      .eq("customer_code", visibleCustomer.customer_code)
      .select("customer_code,is_active")
      .maybeSingle();

    if (updateError) throw updateError;
    if (!updatedCustomer) throw new Error("Customer status was not updated.");

    if (updatedCustomer.is_active === false) {
      const inactiveMetaValue = {
        customer_code: storedCustomerCode,
        marked_at: new Date().toISOString(),
        marked_by_user_id: scope.userId,
      };

      const { error: inactiveMetaError } = await admin
        .from("system_settings")
        .upsert(
          {
            setting_key: inactiveMetaKey(storedCustomerCode),
            setting_value: JSON.stringify(inactiveMetaValue),
          },
          { onConflict: "setting_key" }
        );

      if (inactiveMetaError) throw inactiveMetaError;
    } else {
      const { error: clearMetaError } = await admin
        .from("system_settings")
        .delete()
        .eq("setting_key", inactiveMetaKey(storedCustomerCode));

      if (clearMetaError) throw clearMetaError;
    }

    const activityNote = buildGpsActivityNote(
      updatedCustomer.is_active === false ? "CUSTOMER_INACTIVE" : "CUSTOMER_ACTIVE",
      Number.isFinite(latitude) && Number.isFinite(longitude)
        ? {
          latitude,
          longitude,
          accuracy: Number(location.accuracy) || null,
        }
        : null,
      {
        customer_code: storedCustomerCode,
        platform: normalizeGpsCapturePlatform(body?.platform),
      },
    );

    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      const { error: gpsLogError } = await admin.from("daily_activity_logs").insert({
        user_id: scope.userId,
        entry_type: "GPS_PING",
        note: activityNote,
      });

      if (gpsLogError) {
        const message = String(gpsLogError.message || "").toLowerCase();
        if (!message.includes("does not exist") && gpsLogError.code !== "42P01") {
          throw gpsLogError;
        }
      }

      if (!isProspectCustomerCode(storedCustomerCode)) {
        await promoteEntryGpsToCustomerIfMissing(admin, {
          customerCode: storedCustomerCode,
          latitude,
          longitude,
          actor: {
            id: scope.userId,
            role: scope.role,
          },
          customerRow: visibleCustomer,
        });
      }
    }

    return NextResponse.json({ success: true, customer: updatedCustomer });
  } catch (error) {
    const message = error.message || "Unable to update customer status.";
    const status = /access|session|customer not found|not authenticated/i.test(message) ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const body = await request.json();
    const customerCode = normalizeCode(body?.customerCode);
    if (!customerCode) {
      return NextResponse.json({ success: false, error: "Customer code is required." }, { status: 400 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const scope = await resolveScope(admin, token);

    const visitLocation = body?.location || {};
    const visitLatitude = Number(visitLocation.latitude ?? body?.latitude);
    const visitLongitude = Number(visitLocation.longitude ?? body?.longitude);
    const hasVisitGps = Number.isFinite(visitLatitude) && Number.isFinite(visitLongitude);
    const storedLocation = hasVisitGps
      ? {
        latitude: visitLatitude,
        longitude: visitLongitude,
        accuracy: Number(visitLocation.accuracy) || null,
      }
      : null;

    const visibleCustomer = await ensureCustomerVisible(admin, customerCode, scope);
    const storedCustomerCode = normalizeCode(visibleCustomer.customer_code || customerCode);

    const nextVisitAt = validateNextVisitDate(body?.nextVisitAt, {
      required: true,
      todayKey: resolveMinNextVisitDateKey(body?.capturedAt),
    });

    const stockChecks = slimVisitStockChecks(body?.stockChecks);
    const value = {
      customer_code: storedCustomerCode,
      customer_name: String(body?.customerName || "").trim(),
      outcome: String(body?.outcome || "").trim(),
      next_visit_at: nextVisitAt,
      note: body?.note ? String(body.note) : null,
      stock_checks: stockChecks,
      captured_at: body?.capturedAt ? String(body.capturedAt) : new Date().toISOString(),
      location: storedLocation,
      saved_by_user_id: scope.userId,
      saved_at: new Date().toISOString(),
      source: "system_settings_fallback",
    };

    const activityNote = buildGpsActivityNote("VISIT_REPORT", storedLocation,
    {
      customer_code: storedCustomerCode,
      customer_name: value.customer_name,
      outcome: value.outcome,
      next_visit_at: nextVisitAt,
      note: value.note,
      stock_checks: stockChecks,
      captured_at: value.captured_at,
      customer_gps_update_accepted: body?.customerGpsUpdateAccepted === true,
      platform: normalizeGpsCapturePlatform(body?.platform),
    });

    const { error: visitLogError } = await admin.from("daily_activity_logs").insert({
      user_id: scope.userId,
      entry_type: "VISIT_REPORT",
      note: activityNote,
    });

    if (visitLogError) {
      const message = String(visitLogError.message || "").toLowerCase();
      if (!message.includes("does not exist") && visitLogError.code !== "42P01") {
        throw visitLogError;
      }
    }

    if (
      Number.isFinite(visitLatitude)
      && Number.isFinite(visitLongitude)
      && !isProspectCustomerCode(storedCustomerCode)
    ) {
      await promoteEntryGpsToCustomerIfMissing(admin, {
        customerCode: storedCustomerCode,
        latitude: visitLatitude,
        longitude: visitLongitude,
        actor: {
          id: scope.userId,
          role: scope.role,
        },
        customerRow: visibleCustomer,
      });
    }

    const { error: upsertLatestError } = await admin
      .from("system_settings")
      .upsert(
        {
          setting_key: latestSettingKey(storedCustomerCode),
          setting_value: JSON.stringify(value),
        },
        { onConflict: "setting_key" }
      );

    if (upsertLatestError) throw upsertLatestError;

    const { error: insertHistoryError } = await admin
      .from("system_settings")
      .insert({
        setting_key: historySettingKey(storedCustomerCode),
        setting_value: JSON.stringify(value),
      });

    if (insertHistoryError) {
      // Keep success path resilient even if history insert fails.
      console.error("visit report history insert failed", insertHistoryError);
    }

    queueTransactionBossAlerts(admin, {
      actorUserId: scope.userId,
      transactionType: "VISIT_REPORT",
      referenceKey: `visit:${storedCustomerCode}:${value.captured_at}`,
      details: {
        customerCode: storedCustomerCode,
        customerName: value.customer_name,
        outcome: value.outcome,
      },
    });

    return NextResponse.json({ success: true, customerCode: storedCustomerCode, value, logged: !visitLogError });
  } catch (error) {
    const message = error.message || "Unable to save visit report.";
    const status = /access|session|customer not found/i.test(message)
      ? 403
      : /next visit date/i.test(message)
        ? 400
        : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
