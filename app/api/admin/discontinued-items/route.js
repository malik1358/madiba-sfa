import { NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCollectionOnlyAccess } from "../../../lib/moduleAccess.js";
import {
  normalizeDiscontinuedItemCode,
} from "../../../lib/discontinuedItems.js";
import {
  addDiscontinuedItem,
  deleteDiscontinuedItem,
  loadDiscontinuedItemsMaster,
  saveDiscontinuedItemsMaster,
} from "../../../lib/discontinuedItemsServer.js";
import { rebuildPreparedManagementReports } from "../../../lib/preparedManagementReportsServer.js";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function requireManager(admin, request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { error: NextResponse.json({ success: false, error: "Please login again." }, { status: 401 }) };
  }

  const token = authHeader.slice(7);
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) {
    return { error: NextResponse.json({ success: false, error: "Please login again." }, { status: 401 }) };
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code")
    .eq("id", user.id)
    .single();

  const role = String(profile?.role || "").toLowerCase().replace(/_/g, "-");
  const allowed = ["admin", "report-user", "manager", "invoice-maker"].includes(role);
  if (
    profileError
    || !profile
    || !allowed
    || isCollectionOnlyAccess({ role, salesmanCode: profile.salesman_code })
  ) {
    return {
      error: NextResponse.json(
        {
          success: false,
          error: "Only admin, manager, or invoice maker can maintain discontinued items.",
        },
        { status: 403 },
      ),
    };
  }

  return { user, profile, role };
}

function json(payload, status = 200) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const access = await requireManager(admin, request);
    if (access.error) return access.error;

    const payload = await loadDiscontinuedItemsMaster(admin);
    return json({
      success: true,
      items: payload.master.items,
      master: payload.master,
      configured: payload.configured,
      updatedAt: payload.updatedAt,
    });
  } catch (error) {
    return json(
      { success: false, error: error.message || "Unable to load discontinued items." },
      400,
    );
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const access = await requireManager(admin, request);
    if (access.error) return access.error;

    const body = await request.json().catch(() => ({}));
    const itemCode = normalizeDiscontinuedItemCode(body.itemCode || body.item_code || body.code);
    if (!itemCode) {
      return json({ success: false, error: "Item code is required." }, 400);
    }

    const saved = await addDiscontinuedItem(admin, {
      itemCode,
      itemName: body.itemName || body.item_name || "",
      reason: body.reason || "",
      discontinuedBy: access.profile?.id || access.user?.id || "",
    });

    after(async () => {
      try {
        await rebuildPreparedManagementReports(admin, { trigger: "discontinued", timeBudgetMs: 90000 });
      } catch (preparedError) {
        console.error("Prepared management reports after discontinue failed:", preparedError);
      }
    });

    return json({
      success: true,
      items: saved.master.items,
      master: saved.master,
      configured: true,
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    return json(
      { success: false, error: error.message || "Unable to discontinue item." },
      400,
    );
  }
}

export async function PUT(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const access = await requireManager(admin, request);
    if (access.error) return access.error;

    const body = await request.json().catch(() => ({}));
    const items = Array.isArray(body.items)
      ? body.items
      : Array.isArray(body.master?.items)
        ? body.master.items
        : [];
    const saved = await saveDiscontinuedItemsMaster(admin, { items });
    after(async () => {
      try {
        await rebuildPreparedManagementReports(admin, { trigger: "discontinued", timeBudgetMs: 90000 });
      } catch (preparedError) {
        console.error("Prepared management reports after discontinued save failed:", preparedError);
      }
    });
    return json({
      success: true,
      items: saved.master.items,
      master: saved.master,
      configured: true,
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    return json(
      { success: false, error: error.message || "Unable to save discontinued items." },
      400,
    );
  }
}

export async function DELETE(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const access = await requireManager(admin, request);
    if (access.error) return access.error;

    const requestUrl = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const itemCode = normalizeDiscontinuedItemCode(
      body.itemCode
      || body.item_code
      || requestUrl.searchParams.get("itemCode")
      || requestUrl.searchParams.get("code"),
    );
    if (!itemCode) {
      return json({ success: false, error: "Item code is required." }, 400);
    }

    const saved = await deleteDiscontinuedItem(admin, itemCode);
    after(async () => {
      try {
        await rebuildPreparedManagementReports(admin, { trigger: "discontinued", timeBudgetMs: 90000 });
      } catch (preparedError) {
        console.error("Prepared management reports after discontinue restore failed:", preparedError);
      }
    });
    return json({
      success: true,
      items: saved.master.items,
      master: saved.master,
      configured: true,
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    return json(
      { success: false, error: error.message || "Unable to restore discontinued item." },
      400,
    );
  }
}
