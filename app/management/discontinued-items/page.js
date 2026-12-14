"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { fetchJsonWithTimeout, resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";
import ItemCodeSearchField from "./ItemCodeSearchField";

const FILTER_KEYS = ["itemCode", "itemName", "reason", "discontinuedAt"];

const TEXT = {
  title: { en: "Discontinued Items", ar: "الأصناف المتوقفة" },
  subtitle: {
    en: "Master list of products that are no longer continued. They stay out of Repeat Order (Local) and its daily email until restored here.",
    ar: "سجل الأصناف التي لم تعد مستمرة. تُستبعد من طلب التكرار المحلي وبريده اليومي حتى تُعاد هنا.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  repeatOrder: { en: "Repeat Order (Local)", ar: "طلب تكرار (محلي)" },
  loading: { en: "Loading master...", ar: "جاري تحميل السجل..." },
  add: { en: "Discontinue", ar: "إيقاف" },
  adding: { en: "Saving...", ar: "جاري الحفظ..." },
  restore: { en: "Restore", ar: "استعادة" },
  refresh: { en: "Refresh", ar: "تحديث" },
  syncSheet: { en: "Sync from item master sheet", ar: "مزامنة من ورقة الأصناف" },
  syncing: { en: "Syncing sheet...", ar: "جاري المزامنة..." },
  synced: {
    en: "Synced Discontinue=Yes from the import item master sheet into this master.",
    ar: "تمت مزامنة الأصناف المتوقفة من ورقة الأصناف إلى هذا السجل.",
  },
  code: { en: "Item code", ar: "رمز الصنف" },
  item: { en: "Item", ar: "الصنف" },
  reason: { en: "Reason", ar: "السبب" },
  when: { en: "Discontinued at", ar: "تاريخ الإيقاف" },
  actions: { en: "Actions", ar: "إجراءات" },
  total: { en: "Total", ar: "الإجمالي" },
  all: { en: "All", ar: "الكل" },
  search: { en: "Search item code or name", ar: "ابحث بكود أو اسم الصنف" },
  searching: { en: "Searching...", ar: "جاري البحث..." },
  noMatches: { en: "No matching items", ar: "لا توجد أصناف مطابقة" },
  reasonPlaceholder: { en: "Optional reason", ar: "سبب اختياري" },
  empty: {
    en: "No discontinued items yet. Search a code above or discontinue from Repeat Order.",
    ar: "لا أصناف متوقفة بعد. ابحث عن كود أعلاه أو أوقف من طلب التكرار.",
  },
  saved: {
    en: "Item marked discontinued. Repeat Order will skip it.",
    ar: "تم إيقاف الصنف. سيُستبعد من طلب التكرار.",
  },
  restored: {
    en: "Item restored to the active catalogue for Repeat Order.",
    ar: "تمت استعادة الصنف لطلب التكرار.",
  },
  needCode: { en: "Choose an item code first.", ar: "اختر رمز الصنف أولاً." },
  already: { en: "That item is already discontinued.", ar: "هذا الصنف متوقف مسبقاً." },
};

function formatWhen(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("en-SA", {
      timeZone: "Asia/Riyadh",
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return String(value);
  }
}

function cellValue(row, key) {
  if (key === "itemCode") return row.itemCode || "";
  if (key === "itemName") return row.itemName || "";
  if (key === "reason") return row.reason || "";
  if (key === "discontinuedAt") return formatWhen(row.discontinuedAt);
  return "";
}

export default function DiscontinuedItemsPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState({ itemCode: "", itemName: "", reason: "" });
  const [searchKey, setSearchKey] = useState(0);

  usePopupMessages({ message, error });

  async function loadMaster() {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const session = await resolveAuthSession(supabase);
      if (!session?.access_token) throw new Error("Please login again.");
      const { response, payload } = await fetchJsonWithTimeout(
        "/api/admin/discontinued-items",
        { headers: { Authorization: `Bearer ${session.access_token}` } },
        30000,
      );
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load discontinued items.");
      }
      setItems(Array.isArray(payload.items) ? payload.items : []);
    } catch (err) {
      setError(err.message || "Unable to load discontinued items.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMaster();
  }, []);

  async function discontinueItem() {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const code = String(draft.itemCode || "").trim().toUpperCase();
    if (!code) {
      setError(t("needCode"));
      return;
    }
    if (items.some((row) => row.itemCode === code)) {
      setError(t("already"));
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const session = await resolveAuthSession(supabase);
      if (!session?.access_token) throw new Error("Please login again.");
      const { response, payload } = await fetchJsonWithTimeout(
        "/api/admin/discontinued-items",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            itemCode: code,
            itemName: draft.itemName || "",
            reason: draft.reason || "",
          }),
        },
        30000,
      );
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to discontinue item.");
      }
      setItems(Array.isArray(payload.items) ? payload.items : []);
      setDraft({ itemCode: "", itemName: "", reason: "" });
      setSearchKey((value) => value + 1);
      setMessage(t("saved"));
    } catch (err) {
      setError(err.message || "Unable to discontinue item.");
    } finally {
      setSaving(false);
    }
  }

  async function syncFromSheet() {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setSyncing(true);
    setError("");
    setMessage("");
    try {
      const session = await resolveAuthSession(supabase);
      if (!session?.access_token) throw new Error("Please login again.");
      const { response, payload } = await fetchJsonWithTimeout(
        "/api/admin/discontinued-items/sync",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: "{}",
        },
        120000,
      );
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to sync from the item master sheet.");
      }
      setItems(Array.isArray(payload.items) ? payload.items : []);
      const summary = payload.summary || {};
      setMessage(
        `${t("synced")} (${summary.sheetYesCount || 0} from sheet · ${summary.totalCount || 0} total).`,
      );
    } catch (err) {
      setError(err.message || "Unable to sync from the item master sheet.");
    } finally {
      setSyncing(false);
    }
  }

  async function restoreItem(itemCode) {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const session = await resolveAuthSession(supabase);
      if (!session?.access_token) throw new Error("Please login again.");
      const { response, payload } = await fetchJsonWithTimeout(
        `/api/admin/discontinued-items?itemCode=${encodeURIComponent(itemCode)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ itemCode }),
        },
        30000,
      );
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to restore item.");
      }
      setItems(Array.isArray(payload.items) ? payload.items : []);
      setMessage(t("restored"));
    } catch (err) {
      setError(err.message || "Unable to restore item.");
    } finally {
      setSaving(false);
    }
  }

  const filterValueOf = useMemo(() => (row, key) => cellValue(row, key), []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(
    items,
    FILTER_KEYS,
    filterValueOf,
  );

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Discontinued items unavailable"
        message="Supabase credentials are required for this master."
      />
    );
  }

  return (
    <MorningAttendanceGate requireMorningAttendance={false}>
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <div className="moduleHeader">
            <div>
              <p className="moduleEyebrow">MADIBA SFA</p>
              <h1>{t("title")}</h1>
              <p className="moduleSubtitle">{t("subtitle")}</p>
            </div>
            <div className="moduleHeaderMeta">
              <AppLanguageSwitch language={language} setLanguage={setLanguage} />
              <Link href="/management/local-repeat-order" className="moduleBackLink">{t("repeatOrder")}</Link>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{t("title")}</h2>
              <span>{visibleRows.length}</span>
              <button type="button" className="moduleInlineButton" onClick={loadMaster}>
                {t("refresh")}
              </button>
              <button
                type="button"
                className="moduleInlineButton"
                disabled={syncing || saving}
                onClick={syncFromSheet}
              >
                {syncing ? t("syncing") : t("syncSheet")}
              </button>
            </div>

            <div className="moduleFormGrid" style={{ display: "grid", gap: 12, marginBottom: 16 }}>
              <label className="moduleField">
                <span>{t("code")}</span>
                <ItemCodeSearchField
                  key={searchKey}
                  value={draft.itemCode}
                  itemName={draft.itemName}
                  onSelect={(item) => setDraft((current) => ({
                    ...current,
                    itemCode: item.itemCode || "",
                    itemName: item.itemName || "",
                  }))}
                  placeholder={t("search")}
                  searchingLabel={t("searching")}
                  noMatchesLabel={t("noMatches")}
                />
              </label>
              <label className="moduleField">
                <span>{t("reason")}</span>
                <input
                  className="moduleInput"
                  type="text"
                  value={draft.reason}
                  placeholder={t("reasonPlaceholder")}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    reason: event.target.value,
                  }))}
                />
              </label>
              <div>
                <button
                  type="button"
                  className="moduleInlineButton"
                  disabled={saving}
                  onClick={discontinueItem}
                >
                  {saving ? t("adding") : t("add")}
                </button>
              </div>
            </div>

            {error ? <p className="moduleHint">{error}</p> : null}
            {message ? <p className="moduleHint">{message}</p> : null}
            {loading ? (
              <div className="moduleLoading">{t("loading")}</div>
            ) : items.length === 0 ? (
              <div className="moduleHint">{t("empty")}</div>
            ) : (
              <ExportableTable
                filename="discontinued-items"
                sheetName="Discontinued"
                className="moduleTableWrap moduleBiTableWrap"
              >
                <table className="moduleTable moduleBiTable">
                  <thead>
                    <tr>
                      <BiExcelHead label={t("code")} filterKey="itemCode" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("item")} filterKey="itemName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("reason")} filterKey="reason" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("when")} filterKey="discontinuedAt" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <th>{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.itemCode}>
                        <td>{row.itemCode}</td>
                        <td>{row.itemName}</td>
                        <td>{row.reason || "—"}</td>
                        <td>{formatWhen(row.discontinuedAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="moduleInlineButton"
                            disabled={saving}
                            onClick={() => restoreItem(row.itemCode)}
                          >
                            {t("restore")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>{t("total")}</td>
                      <td>{visibleRows.length}</td>
                      <td />
                      <td />
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </ExportableTable>
            )}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
