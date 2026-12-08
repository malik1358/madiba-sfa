"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { getSupabaseClient } from "../../lib/supabase";
import { invalidateSalesScopeCache } from "../../lib/mobileDataCache";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import ExportableTable from "../../components/ExportableTable";
import {
  PRICING_REGIONS,
  normalizePricingRegions,
  pricingRegionLabel,
  samePricingRegions,
} from "../../lib/regionalPricing";

function PricingRegionChecks({ value, onChange }) {
  const selected = normalizePricingRegions(value);

  function toggle(region) {
    const has = selected.includes(region);
    if (has && selected.length === 1) return;
    onChange(has ? selected.filter((entry) => entry !== region) : [...selected, region]);
  }

  return (
    <div style={{ display: "grid", gap: "6px" }}>
      {PRICING_REGIONS.map((region) => (
        <label key={region} style={{ display: "inline-flex", alignItems: "center", gap: "6px", whiteSpace: "nowrap" }}>
          <input
            type="checkbox"
            checked={selected.includes(region)}
            onChange={() => toggle(region)}
          />
          <span>{pricingRegionLabel(region)}</span>
        </label>
      ))}
    </div>
  );
}

const TEXT = {
  title: { en: "Salesman Hierarchy", ar: "هيكل مندوبي المبيعات" },
  subtitle: { en: "Assign salesmen under a head salesman, set each person's report email, and daily visit mail also goes to every head above them. Set pricing region and default testing passwords.", ar: "تعيين المندوبين تحت رئيس مندوبين وتحديد بريد التقرير لكل شخص، وتذهب تقارير الزيارة أيضاً لكل الرؤساء فوقه. حدد منطقة التسعير وكلمات المرور الافتراضية." },
  management: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading salesman hierarchy...", ar: "جاري تحميل هيكل المندوبين..." },
  statusActive: { en: "Active", ar: "نشط" },
  statusInactive: { en: "Inactive", ar: "غير نشط" },
  deactivate: { en: "Deactivate", ar: "إيقاف" },
  activate: { en: "Activate", ar: "تفعيل" },
  activeUsers: { en: "Active users", ar: "المستخدمون النشطون" },
  inactiveUsers: { en: "Inactive users", ar: "المستخدمون غير النشطين" },
  inactiveHint: {
    en: "Inactive users are hidden from User Activity but remain in the hierarchy for reference.",
    ar: "المستخدمون غير النشطين لا يظهرون في نشاط المستخدمين لكنهم يبقون في الهيكل للرجوع إليهم.",
  },
  activityReminders: { en: "Activity reminders", ar: "تذكيرات النشاط" },
  remindersOn: { en: "On", ar: "تشغيل" },
  remindersOff: { en: "Off", ar: "إيقاف" },
  activityRemindersHint: {
    en: "Uncheck for managers who do not log their own visits or collections. Background GPS still runs so you can see their location. They will not get inactivity or late-login reminders.",
    ar: "ألغِ التحديد للمديرين الذين لا يسجلون زياراتهم أو تحصيلاتهم بأنفسهم. يستمر تتبع الموقع في الخلفية لمعرفة موقعهم. لن تصلهم تذكيرات عدم النشاط أو تأخر تسجيل الدخول.",
  },
  stockTake: { en: "Stock Take", ar: "جرد المخزون" },
  stockTakeOn: { en: "On", ar: "تشغيل" },
  stockTakeOff: { en: "Off", ar: "إيقاف" },
  stockTakeHint: {
    en: "Tick to let this user open Stock Take and the scan report. Admins always have access even if this is off.",
    ar: "حدد للسماح لهذا المستخدم بفتح الجرد وتقرير المسح. المديرون العامون يصلون دائماً حتى لو كان هذا متوقفاً.",
  },
  homeLocation: { en: "Home location", ar: "موقع المنزل" },
  homeLatitude: { en: "Latitude", ar: "خط العرض" },
  homeLongitude: { en: "Longitude", ar: "خط الطول" },
  homeLocationHint: {
    en: "Password sign-in at home is allowed for desk work and does not count as field Login. Morning Attendance and Logout punches stay blocked within 500 m. Do not save the MADIBA store as home — Login would stay blocked at the office. Existing customer GPS pins within 25 m are cleared when a home is saved; field users are warned that new GPS at home/store is for the report only and is not saved on the customer.",
    ar: "يُسمح بتسجيل الدخول بكلمة المرور من المنزل للعمل المكتبي ولا يُحتسب دخول ميدان. يبقى حضور الصباح والانصراف محظورين ضمن 500 متر. تُحذف مواقع العملاء الحالية ضمن 25 متراً عند حفظ المنزل؛ ويُنبَّه المندوب بأن GPS عند المنزل/المتجر للتقرير فقط ولن يُحفظ كموقع للعميل.",
  },
  saveAll: { en: "Save all", ar: "حفظ الكل" },
  savingAll: { en: "Saving all...", ar: "جاري حفظ الكل..." },
  noChanges: { en: "No changes to save.", ar: "لا توجد تغييرات للحفظ." },
  savedAll: { en: "Saved {count} users.", ar: "تم حفظ {count} مستخدمين." },
  savedOne: { en: "Saved 1 user.", ar: "تم حفظ مستخدم واحد." },
};

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeCredentialToken(value) {
  return normalizeCode(value)
    .replace(/[^A-Z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .replace(/\.{2,}/g, ".");
}

function headOptionLabel(option) {
  const name = option.salesman_name || option.salesman_code || "";
  const code = option.salesman_code ? ` (${option.salesman_code})` : "";
  const status = option.is_active === false ? " — Inactive" : "";
  return `${name}${code}${status}`;
}

function displayLoginName(value) {
  const text = String(value || "").trim().toLowerCase();
  return text.includes("@") ? text.split("@")[0] : text;
}

function isRandomPassword(value) {
  return /^\d{6}$/.test(String(value || "").trim());
}

function isInvoiceMakerRole(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return normalized === "invoice-maker" || normalized === "invoice_maker";
}

function autoCodeHintForRole(role) {
  const normalized = String(role || "").trim().toLowerCase().replace(/_/g, "-");
  if (normalized === "invoice-maker") return "IV###";
  if (normalized === "product-promoter") return "PP###";
  if (normalized === "report-user") return "RU###";
  if (normalized === "admin") return "AD###";
  if (normalized === "manager") return "MG###";
  if (normalized === "collector") return "CL###";
  return "SM###";
}

const ROLE_OPTIONS = [
  { value: "salesman", label: "Salesman" },
  { value: "manager", label: "Manager" },
  { value: "admin", label: "Admin" },
  { value: "report-user", label: "Report User" },
  { value: "invoice-maker", label: "Invoice Maker" },
  { value: "product-promoter", label: "Product Promoter" },
  { value: "collector", label: "Collector" },
];

function normalizeRoleValue(role) {
  const normalized = String(role || "").trim().toLowerCase().replace(/_/g, "-");
  return ROLE_OPTIONS.some((option) => option.value === normalized) ? normalized : "salesman";
}

export default function SalesmanHierarchyPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState("");
  const [resettingId, setResettingId] = useState("");
  const [togglingActiveId, setTogglingActiveId] = useState("");
  const [bulkResetting, setBulkResetting] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  usePopupMessages({ message, error });
  const [salesmen, setSalesmen] = useState([]);
  const [headOptions, setHeadOptions] = useState([]);
  const [headSelections, setHeadSelections] = useState({});
  const [roleSelections, setRoleSelections] = useState({});
  const [reportEmailSelections, setReportEmailSelections] = useState({});
  const [activityReminderSelections, setActivityReminderSelections] = useState({});
  const [stockTakeAccessSelections, setStockTakeAccessSelections] = useState({});
  const [homeLocationSelections, setHomeLocationSelections] = useState({});
  const [newSalesman, setNewSalesman] = useState({
    salesmanName: "",
    salesmanCode: "",
    email: "",
    reportEmail: "",
    role: "salesman",
    headSalesmanCode: "",
    pricingRegions: ["riyadh"],
  });
  const [regionSelections, setRegionSelections] = useState({});

  async function loadHierarchy(showLoader = false) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }

    if (showLoader) {
      setLoading(true);
    }

    setError("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Please login again.");
      }

      const response = await fetch("/api/admin/salesmen-hierarchy", {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to load salesman hierarchy.");
      }

      setSalesmen(data.salesmen || []);
      setHeadOptions(data.headOptions || []);
      setHeadSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, salesman.head_salesman_code || ""]))
      );
      setRoleSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, normalizeRoleValue(salesman.role)]))
      );
      setRegionSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [
          salesman.id,
          normalizePricingRegions(salesman.pricing_regions || salesman.pricing_region),
        ]))
      );
      setReportEmailSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, salesman.report_email || ""]))
      );
      setActivityReminderSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, salesman.activity_reminders_enabled !== false]))
      );
      setStockTakeAccessSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, salesman.stock_take_access === true]))
      );
      setHomeLocationSelections(
        Object.fromEntries((data.salesmen || []).map((salesman) => [salesman.id, {
          latitude: salesman.home_latitude == null ? "" : String(salesman.home_latitude),
          longitude: salesman.home_longitude == null ? "" : String(salesman.home_longitude),
        }]))
      );
    } catch (err) {
      setError(err.message || "Unable to load salesman hierarchy.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHierarchy(true);
  }, []);

  const summary = useMemo(() => {
    const assigned = salesmen.filter((salesman) => Boolean(salesman.head_salesman_code)).length;
    const heads = new Set(salesmen.map((salesman) => salesman.head_salesman_code).filter(Boolean));
    const active = salesmen.filter((salesman) => salesman.is_active !== false).length;

    return {
      total: salesmen.length,
      active,
      inactive: salesmen.length - active,
      assigned,
      heads: heads.size,
    };
  }, [salesmen]);

  async function postAction(payload) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return false;
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      setError("Please login again.");
      return false;
    }

    const response = await fetch("/api/admin/salesmen-hierarchy", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      throw new Error(data.error || "Unable to complete request.");
    }

    return data;
  }

  function pendingSalesmanChanges(salesman) {
    const nextRole = normalizeRoleValue(roleSelections[salesman.id]);
    const nextHead = String(headSelections[salesman.id] || "");
    const nextRegions = normalizePricingRegions(regionSelections[salesman.id] || salesman.pricing_regions || salesman.pricing_region);
    const nextReportEmail = String(reportEmailSelections[salesman.id] || "").trim();
    const nextActivityReminders = activityReminderSelections[salesman.id] !== false;
    const nextStockTakeAccess = stockTakeAccessSelections[salesman.id] === true;
    const nextHomeLocation = homeLocationSelections[salesman.id] || { latitude: "", longitude: "" };
    const currentHomeLatitude = salesman.home_latitude == null ? "" : String(salesman.home_latitude);
    const currentHomeLongitude = salesman.home_longitude == null ? "" : String(salesman.home_longitude);

    return {
      nextRole,
      nextHead,
      nextRegions,
      nextReportEmail,
      nextActivityReminders,
      nextStockTakeAccess,
      nextHomeLocation,
      roleChanged: nextRole !== normalizeRoleValue(salesman.role),
      headChanged: nextHead !== String(salesman.head_salesman_code || ""),
      regionChanged: !samePricingRegions(nextRegions, salesman.pricing_regions || salesman.pricing_region),
      reportEmailChanged: nextReportEmail !== String(salesman.report_email || "").trim(),
      remindersChanged: nextActivityReminders !== (salesman.activity_reminders_enabled !== false),
      stockTakeChanged: nextStockTakeAccess !== (salesman.stock_take_access === true),
      homeLocationChanged: nextHomeLocation.latitude.trim() !== currentHomeLatitude
        || nextHomeLocation.longitude.trim() !== currentHomeLongitude,
    };
  }

  function isSalesmanDirty(salesman) {
    const pending = pendingSalesmanChanges(salesman);
    return pending.roleChanged
      || pending.headChanged
      || pending.regionChanged
      || pending.reportEmailChanged
      || pending.remindersChanged
      || pending.stockTakeChanged
      || pending.homeLocationChanged;
  }

  async function persistSalesmanChanges(salesman) {
    const pending = pendingSalesmanChanges(salesman);
    const messages = [];

    if (pending.roleChanged) {
      const roleResult = await postAction({
        mode: "update-role",
        salesmanId: salesman.id,
        role: pending.nextRole,
      });
      messages.push(roleResult.message || "Role updated.");
    }

    if (pending.headChanged || pending.regionChanged) {
      const result = await postAction({
        mode: "assign-head",
        salesmanId: salesman.id,
        headSalesmanCode: pending.nextHead,
        pricingRegions: pending.nextRegions,
      });
      messages.push(result.message || "Head salesman saved.");
    }

    if (pending.reportEmailChanged) {
      const emailResult = await postAction({
        mode: "set-report-email",
        salesmanId: salesman.id,
        reportEmail: pending.nextReportEmail,
      });
      messages.push(emailResult.message || "Report email saved.");
    }

    if (pending.remindersChanged) {
      const reminderResult = await postAction({
        mode: "set-activity-reminders",
        salesmanId: salesman.id,
        activityRemindersEnabled: pending.nextActivityReminders,
      });
      messages.push(reminderResult.message || "Activity reminders updated.");
    }

    if (pending.stockTakeChanged) {
      const stockTakeResult = await postAction({
        mode: "set-stock-take-access",
        salesmanId: salesman.id,
        stockTakeAccess: pending.nextStockTakeAccess,
      });
      messages.push(stockTakeResult.message || "Stock take access updated.");
    }

    if (pending.homeLocationChanged) {
      const homeResult = await postAction({
        mode: "set-home-location",
        salesmanId: salesman.id,
        latitude: pending.nextHomeLocation.latitude,
        longitude: pending.nextHomeLocation.longitude,
      });
      messages.push(homeResult.message || "Home location saved.");
    }

    return messages;
  }

  async function refreshAfterSave() {
    const supabase = getSupabaseClient();
    const { data: { session } } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
    if (session?.user?.id) {
      await invalidateSalesScopeCache(session.user.id);
    }
    await loadHierarchy(false);
  }

  async function saveHeadAssignment(salesman) {
    setSavingId(salesman.id);
    setError("");
    setMessage("");

    try {
      if (!isSalesmanDirty(salesman)) {
        setMessage(t("noChanges"));
        return;
      }
      const messages = await persistSalesmanChanges(salesman);
      setMessage(messages.join(" ") || t("savedOne"));
      await refreshAfterSave();
    } catch (err) {
      setError(err.message || "Unable to save assignment.");
    } finally {
      setSavingId("");
    }
  }

  async function saveAllAssignments() {
    const dirty = salesmen.filter((salesman) => isSalesmanDirty(salesman));
    if (!dirty.length) {
      setError("");
      setMessage(t("noChanges"));
      return;
    }

    setSavingAll(true);
    setError("");
    setMessage("");

    try {
      for (const salesman of dirty) {
        await persistSalesmanChanges(salesman);
      }
      setMessage(
        dirty.length === 1
          ? t("savedOne")
          : t("savedAll").replace("{count}", String(dirty.length)),
      );
      await refreshAfterSave();
    } catch (err) {
      setError(err.message || "Unable to save assignments.");
      await loadHierarchy(false);
    } finally {
      setSavingAll(false);
    }
  }

  async function resetPassword(salesman) {
    setResettingId(salesman.id);
    setError("");
    setMessage("");

    try {
      const result = await postAction({
        mode: "reset-password",
        salesmanId: salesman.id,
      });

      setMessage(`${result.message || "Password reset."} New password: ${result.password || "-"}`);
    } catch (err) {
      setError(err.message || "Unable to reset password.");
    } finally {
      setResettingId("");
    }
  }

  async function createSalesman(event) {
    event.preventDefault();
    setCreating(true);
    setError("");
    setMessage("");

    try {
      const result = await postAction({
        mode: "create-salesman",
        salesmanName: newSalesman.salesmanName,
        salesmanCode: normalizeCode(newSalesman.salesmanCode),
        email: String(newSalesman.email || "").trim().toLowerCase(),
        reportEmail: String(newSalesman.reportEmail || "").trim().toLowerCase(),
        role: String(newSalesman.role || "salesman"),
        headSalesmanCode: normalizeCode(newSalesman.headSalesmanCode || ""),
        pricingRegions: newSalesman.pricingRegions || ["riyadh"],
      });

      const created = result.created || {};
      const createdRole = String(created.role || "salesman").replace("_", " ");
      setMessage(
        `${result.message || "User created."} Role: ${createdRole.toUpperCase()} | Username: ${created.login_name || displayLoginName(created.email) || "-"} | Password: ${created.password || "-"}`
      );
      setNewSalesman({ salesmanName: "", salesmanCode: "", email: "", reportEmail: "", role: "salesman", headSalesmanCode: "", pricingRegions: ["riyadh"] });
      await loadHierarchy(false);
    } catch (err) {
      setError(err.message || "Unable to create salesman.");
    } finally {
      setCreating(false);
    }
  }

  async function toggleActiveStatus(salesman) {
    setTogglingActiveId(salesman.id);
    setError("");
    setMessage("");

    try {
      const result = await postAction({
        mode: "set-active",
        salesmanId: salesman.id,
        isActive: salesman.is_active === false,
      });
      setMessage(result.message || "User status updated.");
      await loadHierarchy(false);
    } catch (err) {
      setError(err.message || "Unable to update user status.");
    } finally {
      setTogglingActiveId("");
    }
  }

  async function resetAllPasswords() {
    setBulkResetting(true);
    setError("");
    setMessage("");

    try {
      const result = await postAction({ mode: "reset-all-passwords" });
      setMessage(result.message || "Default passwords reset for all salesmen.");
    } catch (err) {
      setError(err.message || "Unable to reset all passwords.");
    } finally {
      setBulkResetting(false);
    }
  }

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Salesman hierarchy unavailable"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to manage salesman hierarchy and default credentials."
      />
    );
  }

  if (loading) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <div className="moduleLoading">{t("loading")}</div>
        </div>
      </main>
    );
  }

  return (
    <MorningAttendanceGate>
    <main className="modulePage" dir={dir}>
      <div className="moduleShell">
        <div className="moduleHeader">
          <div>
            <p className="moduleEyebrow">MADIBA SFA</p>
            <h1>{t("title")}</h1>
            <p className="moduleSubtitle">{t("subtitle")}</p>
          </div>
          <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><Link href="/management" className="moduleBackLink">{t("management")}</Link></div>
        </div>

        <div className="moduleMetricGrid">
          <section className="moduleMetricCard"><span>Total salesmen</span><strong>{summary.total}</strong></section>
          <section className="moduleMetricCard"><span>{t("activeUsers")}</span><strong>{summary.active}</strong></section>
          <section className="moduleMetricCard"><span>{t("inactiveUsers")}</span><strong>{summary.inactive}</strong></section>
          <section className="moduleMetricCard"><span>Assigned under head</span><strong>{summary.assigned}</strong></section>
          <section className="moduleMetricCard"><span>Head salesmen in use</span><strong>{summary.heads}</strong></section>
        </div>

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>Create User</h2>
            <span>Creates login and profile in one step</span>
          </div>

          <form className="moduleFormGrid" onSubmit={createSalesman}>
            <label>
              Salesman Name
              <input
                className="moduleInput"
                required
                value={newSalesman.salesmanName}
                onChange={(event) => setNewSalesman((current) => ({ ...current, salesmanName: event.target.value }))}
                placeholder="Ali Khan"
              />
            </label>

            <label>
              Salesman Code
              <input
                className="moduleInput"
                value={autoCodeHintForRole(newSalesman.role)}
                disabled
                readOnly
                placeholder="Auto generated"
              />
            </label>

            <label>
              Username/Login
              <input
                className="moduleInput"
                required
                type="text"
                value={newSalesman.email}
                onChange={(event) => setNewSalesman((current) => ({ ...current, email: event.target.value }))}
                placeholder="ahmed.nabil"
              />
            </label>

            <label>
              Report email
              <input
                className="moduleInput"
                type="email"
                value={newSalesman.reportEmail || ""}
                onChange={(event) => setNewSalesman((current) => ({ ...current, reportEmail: event.target.value }))}
                placeholder="ahmed@company.com"
              />
            </label>

            <label>
              User Role
              <select
                className="moduleInput"
                value={newSalesman.role}
                onChange={(event) => setNewSalesman((current) => ({ ...current, role: event.target.value }))}
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={`new-${option.value}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Pricing Regions
              <PricingRegionChecks
                value={newSalesman.pricingRegions}
                onChange={(pricingRegions) => setNewSalesman((current) => ({ ...current, pricingRegions }))}
              />
            </label>

            <label>
              Assign Head Salesman
              <select
                className="moduleInput"
                value={newSalesman.headSalesmanCode}
                disabled={isInvoiceMakerRole(newSalesman.role)}
                onChange={(event) => setNewSalesman((current) => ({ ...current, headSalesmanCode: event.target.value }))}
              >
                <option value="">No head</option>
                {headOptions.map((option) => (
                  <option key={`new-${option.id}`} value={option.salesman_code || ""}>
                    {headOptionLabel(option)}
                  </option>
                ))}
              </select>
            </label>

            <div className="moduleFieldFull">
              <button className="modulePrimaryButton" type="submit" disabled={creating}>
                {creating ? "Creating..." : "Create User"}
              </button>
            </div>
          </form>
        </section>

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>Hierarchy Assignment</h2>
            <div className="moduleActionRow">
              <button type="button" className="modulePrimaryButton" onClick={saveAllAssignments} disabled={savingAll || Boolean(savingId) || bulkResetting}>
                {savingAll ? t("savingAll") : t("saveAll")}
              </button>
              <button type="button" className="moduleInlineButton" onClick={resetAllPasswords} disabled={bulkResetting || savingAll}>
                {bulkResetting ? "Resetting..." : "Reset All Passwords"}
              </button>
            </div>
          </div>
          <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("inactiveHint")}</div>
          <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("activityRemindersHint")}</div>
          <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("stockTakeHint")}</div>
          <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("homeLocationHint")}</div>

          <ExportableTable filename="salesman-hierarchy" sheetName="Hierarchy" className="moduleTableWrap">
            <table className="moduleTable">
              <thead>
                <tr>
                  <th>Salesman</th>
                  <th>Status</th>
                  <th>Role</th>
                  <th>Region</th>
                  <th>Username</th>
                  <th title="This person's inbox. Heads above them also receive the daily visit report.">Report email</th>
                  <th title={t("activityRemindersHint")}>{t("activityReminders")}</th>
                  <th title={t("stockTakeHint")}>{t("stockTake")}</th>
                  <th title={t("homeLocationHint")}>{t("homeLocation")}</th>
                  <th>Current Head</th>
                  <th>Assign Head</th>
                  <th>Default Password</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {salesmen.map((salesman) => {
                  const currentHead = headOptions.find((option) => option.salesman_code === salesman.head_salesman_code);
                  const loginName = salesman.login_name || displayLoginName(salesman.email);
                  const password = isRandomPassword(salesman.default_password) ? salesman.default_password : "Pending reset";

                  return (
                    <tr key={salesman.id} style={salesman.is_active === false ? { opacity: 0.72 } : undefined}>
                      <td>
                        <strong>{salesman.salesman_name || salesman.salesman_code || salesman.id}</strong>
                        <div className="moduleCode">{salesman.salesman_code || salesman.id}</div>
                      </td>
                      <td>
                        <span className={salesman.is_active === false ? "moduleHint" : undefined}>
                          {salesman.is_active === false ? t("statusInactive") : t("statusActive")}
                        </span>
                      </td>
                      <td>
                        <select
                          className="moduleInput"
                          value={roleSelections[salesman.id] || normalizeRoleValue(salesman.role)}
                          onChange={(event) => setRoleSelections((current) => ({ ...current, [salesman.id]: event.target.value }))}
                        >
                          {ROLE_OPTIONS.map((option) => (
                            <option key={`${salesman.id}-${option.value}`} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <PricingRegionChecks
                          value={regionSelections[salesman.id] || salesman.pricing_regions || salesman.pricing_region}
                          onChange={(pricingRegions) => setRegionSelections((current) => ({ ...current, [salesman.id]: pricingRegions }))}
                        />
                      </td>
                      <td>{loginName || "No username"}</td>
                      <td>
                        <input
                          className="moduleInput"
                          type="email"
                          value={reportEmailSelections[salesman.id] ?? salesman.report_email ?? ""}
                          onChange={(event) => setReportEmailSelections((current) => ({
                            ...current,
                            [salesman.id]: event.target.value,
                          }))}
                          placeholder="name@company.com"
                        />
                      </td>
                      <td>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                          <input
                            type="checkbox"
                            checked={activityReminderSelections[salesman.id] !== false}
                            onChange={(event) => setActivityReminderSelections((current) => ({
                              ...current,
                              [salesman.id]: event.target.checked,
                            }))}
                          />
                          <span>{activityReminderSelections[salesman.id] !== false ? t("remindersOn") : t("remindersOff")}</span>
                        </label>
                      </td>
                      <td>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                          <input
                            type="checkbox"
                            checked={stockTakeAccessSelections[salesman.id] === true}
                            onChange={(event) => setStockTakeAccessSelections((current) => ({
                              ...current,
                              [salesman.id]: event.target.checked,
                            }))}
                          />
                          <span>{stockTakeAccessSelections[salesman.id] === true ? t("stockTakeOn") : t("stockTakeOff")}</span>
                        </label>
                      </td>
                      <td>
                        <div style={{ display: "grid", gridTemplateColumns: "minmax(92px, 1fr) minmax(92px, 1fr)", gap: "4px", minWidth: "200px" }}>
                          <input
                            className="moduleInput"
                            type="number"
                            step="any"
                            value={homeLocationSelections[salesman.id]?.latitude ?? ""}
                            aria-label={`${t("homeLatitude")} ${salesman.salesman_name}`}
                            placeholder={t("homeLatitude")}
                            onChange={(event) => setHomeLocationSelections((current) => ({
                              ...current,
                              [salesman.id]: {
                                ...(current[salesman.id] || { latitude: "", longitude: "" }),
                                latitude: event.target.value,
                              },
                            }))}
                          />
                          <input
                            className="moduleInput"
                            type="number"
                            step="any"
                            value={homeLocationSelections[salesman.id]?.longitude ?? ""}
                            aria-label={`${t("homeLongitude")} ${salesman.salesman_name}`}
                            placeholder={t("homeLongitude")}
                            onChange={(event) => setHomeLocationSelections((current) => ({
                              ...current,
                              [salesman.id]: {
                                ...(current[salesman.id] || { latitude: "", longitude: "" }),
                                longitude: event.target.value,
                              },
                            }))}
                          />
                        </div>
                      </td>
                      <td>{currentHead ? headOptionLabel(currentHead) : "-"}</td>
                      <td>
                        <select
                          className="moduleInput"
                          value={headSelections[salesman.id] || ""}
                          disabled={isInvoiceMakerRole(salesman.role)}
                          onChange={(event) => setHeadSelections((current) => ({ ...current, [salesman.id]: event.target.value }))}
                        >
                          <option value="">No head</option>
                          {headOptions
                            .filter((option) => option.id !== salesman.id)
                            .map((option) => (
                              <option key={`${salesman.id}-${option.id}`} value={option.salesman_code || ""}>
                                {headOptionLabel(option)}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td>{password}</td>
                      <td>
                        <div className="moduleActionRow">
                          <button
                            type="button"
                            className="moduleInlineButton"
                            onClick={() => saveHeadAssignment(salesman)}
                            disabled={savingAll || savingId === salesman.id}
                          >
                            {savingId === salesman.id ? "Saving..." : "Save"}
                          </button>
                          <button
                            type="button"
                            className="moduleInlineButton"
                            onClick={() => resetPassword(salesman)}
                            disabled={savingAll || resettingId === salesman.id}
                          >
                            {resettingId === salesman.id ? "Resetting..." : "Reset Password"}
                          </button>
                          <button
                            type="button"
                            className="moduleInlineButton"
                            onClick={() => toggleActiveStatus(salesman)}
                            disabled={savingAll || togglingActiveId === salesman.id}
                          >
                            {togglingActiveId === salesman.id
                              ? "Saving..."
                              : (salesman.is_active === false ? t("activate") : t("deactivate"))}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {salesmen.length === 0 && (
                  <tr>
                    <td colSpan={13}>No users found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </ExportableTable>
        </section>

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>Testing Notes</h2>
          </div>
          <div className="moduleHint">
            Login uses the username shown in the table. Passwords are now random 6-digit numbers and are shown in the table after creation or reset.
          </div>
        </section>
      </div>
    </main>
    </MorningAttendanceGate>
  );
}