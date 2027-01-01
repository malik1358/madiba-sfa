"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ExportableTable from "../../components/ExportableTable";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";
import { resolveAuthSession } from "../../lib/authSession";
import { excelFilterCellText } from "../../lib/biExcelFilters";
import { getSupabaseClient } from "../../lib/supabase";

const ROLLOUT_FILTER_KEYS = [
  "salesman",
  "code",
  "staleCount",
  "overdue",
  "due",
  "rollout",
  "status",
];

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function statusLabel(row, isAr) {
  if (row.currentlyBlocked) return isAr ? "محظور (مسودة فقط)" : "Blocked (Draft only)";
  if (row.enrolled && row.bypassActiveToday) return isAr ? "مستثنى اليوم" : "Bypassed today";
  if (row.enrolled) return isAr ? "مفعّل (لا يوجد متأخرين)" : "Active (0 stale)";
  return isAr ? "غير مفعّل" : "Not enabled";
}

function rolloutLabel(row, isAr) {
  return row.enrolled ? (isAr ? "مفعّل" : "ON") : (isAr ? "متوقف" : "OFF");
}

export default function StaleOrderBlockRolloutPanel({ language = "en" }) {
  const isAr = language === "ar";
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [policy, setPolicy] = useState(null);
  const [salesmen, setSalesmen] = useState([]);
  const [date, setDate] = useState("");
  const [hidden, setHidden] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) {
        setHidden(true);
        return;
      }
      const response = await fetch("/api/salesman-stale-order-block?admin=1", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (response.status === 403 || response.status === 401) {
        setHidden(true);
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load rollout settings.");
      }
      setHidden(false);
      setCanManage(Boolean(payload.canManage));
      setPolicy(payload.policy || null);
      setSalesmen(Array.isArray(payload.salesmen) ? payload.salesmen : []);
      setDate(payload.date || "");
    } catch (err) {
      setError(err.message || "Unable to load rollout settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const mutatePolicy = useCallback(async (body, key) => {
    setBusyKey(key);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) throw new Error("Please login again.");
      const response = await fetch("/api/salesman-stale-order-block", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to save setting.");
      }
      setPolicy(payload.policy || null);
      setSalesmen(Array.isArray(payload.salesmen) ? payload.salesmen : []);
      setDate(payload.date || "");
    } catch (err) {
      setError(err.message || "Unable to save setting.");
    } finally {
      setBusyKey("");
    }
  }, []);

  const valueOf = useCallback((row, key) => {
    if (key === "salesman") return excelFilterCellText(row.salesmanName);
    if (key === "code") return excelFilterCellText(row.salesmanCode);
    if (key === "staleCount") return String(row.staleCount ?? 0);
    if (key === "overdue") return formatMoney(row.staleOverdueAmount);
    if (key === "due") return formatMoney(row.staleDueAmount);
    if (key === "rollout") return rolloutLabel(row, isAr);
    if (key === "status") return statusLabel(row, isAr);
    return "-";
  }, [isAr]);

  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(
    salesmen,
    ROLLOUT_FILTER_KEYS,
    valueOf,
  );

  const totals = useMemo(() => visibleRows.reduce((acc, row) => ({
    salesmen: acc.salesmen + 1,
    enrolled: acc.enrolled + (row.enrolled ? 1 : 0),
    blocked: acc.blocked + (row.currentlyBlocked ? 1 : 0),
    staleCount: acc.staleCount + Number(row.staleCount || 0),
    overdue: acc.overdue + Number(row.staleOverdueAmount || 0),
    due: acc.due + Number(row.staleDueAmount || 0),
  }), { salesmen: 0, enrolled: 0, blocked: 0, staleCount: 0, overdue: 0, due: 0 }), [visibleRows]);

  if (hidden) return null;

  return (
    <section className="moduleSection" style={{ marginBottom: "18px" }}>
      <div className="moduleSectionHeader">
        <h2>
          {isAr
            ? "حظر إرسال الطلبات للعملاء المتأخرين (تطبيق تدريجي لكل مندوب)"
            : "Draft-Only Order Block — Stage-Wise Salesman Rollout"}
        </h2>
        <span>
          {totals.enrolled} {isAr ? "مفعّل" : "enabled"} · {totals.blocked} {isAr ? "محظور الآن" : "currently blocked"}
          {date ? ` · ${date}` : ""}
        </span>
      </div>

      <div className="moduleHint" style={{ marginBottom: "12px" }}>
        {isAr
          ? "عند تفعيل الحظر لمندوب، يمكنه حفظ الطلبات كمسودة فقط ولا يمكنه إرسال الطلب النهائي حتى يزور جميع عملائه المتأخرين (زيارة GPS قريبة ≤ 500 م عبر التحصيلات أو زيارة بدون طلب). زر الاستثناء يسمح له بإرسال الطلبات اليوم فقط ويعود الحظر تلقائياً غداً."
          : "When enabled for a salesman, they can only Save Draft and cannot Submit Orders until all their stale overdue customers receive a near GPS visit (≤ 500 m via Payment Collections or Visit Without Order). Same-day bypass unlocks Submit for today (KSA) only and automatically re-locks tomorrow."}
      </div>

      <div className="moduleFilterRow" style={{ marginBottom: "12px", alignItems: "center" }}>
        <button
          type="button"
          className="moduleInlineButton"
          onClick={() => void loadOverview()}
          disabled={loading || Boolean(busyKey)}
        >
          {isAr ? "تحديث" : "Refresh"}
        </button>
        {canManage && policy ? (
          <button
            type="button"
            className="moduleInlineButton"
            disabled={loading || Boolean(busyKey)}
            onClick={() => void mutatePolicy(
              { action: "set_all", enabledForAll: !policy.enabledForAll },
              "all",
            )}
            style={{
              background: policy.enabledForAll ? "#b91c1c" : "var(--sfa-table-header)",
              color: "#ffffff",
              borderColor: policy.enabledForAll ? "#991b1b" : "var(--sfa-shell)",
            }}
          >
            {busyKey === "all"
              ? (isAr ? "جارٍ الحفظ..." : "Saving...")
              : policy.enabledForAll
                ? (isAr ? "إيقاف التفعيل الشامل (الرجوع لمندوب بمندوب)" : "Turn OFF All-Salesmen Mode")
                : (isAr ? "تفعيل لجميع المندوبين" : "Enable for All Salesmen")}
          </button>
        ) : null}
      </div>

      {error ? <div className="moduleHint" style={{ color: "#b91c1c" }}>{error}</div> : null}
      {loading ? <div className="moduleLoading">{isAr ? "جارٍ التحميل..." : "Loading rollout controls..."}</div> : null}

      {!loading && salesmen.length > 0 ? (
        <ExportableTable
          filename="stale-order-block-rollout"
          sheetName="Rollout"
          className="moduleTableWrap"
        >
          <table className="moduleTable moduleBiTable">
            <thead>
              <tr>
                <BiExcelHead label={isAr ? "المندوب" : "Salesman"} filterKey="salesman" options={options} filters={filters} onChange={setFilter} />
                <BiExcelHead label={isAr ? "الكود" : "Code"} filterKey="code" options={options} filters={filters} onChange={setFilter} />
                <BiExcelHead label={isAr ? "عملاء متأخرون" : "Stale Cust."} filterKey="staleCount" options={options} filters={filters} onChange={setFilter} className="moduleBiTotalCol" />
                <BiExcelHead label={isAr ? "المتأخر" : "Stale Overdue"} filterKey="overdue" options={options} filters={filters} onChange={setFilter} className="moduleBiTotalCol" />
                <BiExcelHead label={isAr ? "إجمالي المستحق" : "Stale Due"} filterKey="due" options={options} filters={filters} onChange={setFilter} className="moduleBiTotalCol" />
                <BiExcelHead label={isAr ? "الحظر" : "Rollout"} filterKey="rollout" options={options} filters={filters} onChange={setFilter} />
                <BiExcelHead label={isAr ? "الحالة الحالية" : "Live Status"} filterKey="status" options={options} filters={filters} onChange={setFilter} />
                {canManage ? <th>{isAr ? "إجراءات المدير" : "Admin Actions"}</th> : null}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const statusClass = row.currentlyBlocked
                  ? "moduleBiMonthCell--down"
                  : row.enrolled && row.bypassActiveToday
                    ? "moduleBiMonthCell--current"
                    : row.enrolled
                      ? "moduleBiMonthCell--up"
                      : "";
                const toggleKey = `toggle:${row.userId}`;
                const bypassKey = `bypass:${row.userId}`;
                return (
                  <tr key={row.userId}>
                    <td data-label={isAr ? "المندوب" : "Salesman"}>{row.salesmanName}</td>
                    <td data-label={isAr ? "الكود" : "Code"}>{row.salesmanCode}</td>
                    <td data-label={isAr ? "عملاء متأخرون" : "Stale Cust."} className={`moduleBiTotalCol ${row.staleCount > 0 ? "moduleBiMonthCell--down" : "moduleBiMonthCell--up"}`}>
                      {row.staleCount}
                    </td>
                    <td data-label={isAr ? "المتأخر" : "Stale Overdue"} className="moduleBiTotalCol">
                      {formatMoney(row.staleOverdueAmount)}
                    </td>
                    <td data-label={isAr ? "إجمالي المستحق" : "Stale Due"} className="moduleBiTotalCol">
                      {formatMoney(row.staleDueAmount)}
                    </td>
                    <td data-label={isAr ? "الحظر" : "Rollout"} className={row.enrolled ? "moduleBiMonthCell--current" : ""}>
                      <strong>{rolloutLabel(row, isAr)}</strong>
                    </td>
                    <td data-label={isAr ? "الحالة الحالية" : "Live Status"} className={statusClass}>
                      {statusLabel(row, isAr)}
                    </td>
                    {canManage ? (
                      <td data-label={isAr ? "إجراءات المدير" : "Admin Actions"}>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="moduleInlineButton"
                            disabled={Boolean(busyKey) || Boolean(policy?.enabledForAll)}
                            onClick={() => void mutatePolicy({
                              action: "set_salesman",
                              userId: row.userId,
                              salesmanCode: row.salesmanCode,
                              enabled: !row.enrolledIndividually,
                            }, toggleKey)}
                            style={{
                              background: row.enrolledIndividually ? "#b91c1c" : "var(--sfa-success)",
                              color: "#ffffff",
                              borderColor: "transparent",
                              opacity: policy?.enabledForAll ? 0.55 : 1,
                            }}
                          >
                            {busyKey === toggleKey
                              ? "..."
                              : row.enrolledIndividually
                                ? (isAr ? "إيقاف" : "Turn OFF")
                                : (isAr ? "تفعيل" : "Turn ON")}
                          </button>
                          {row.enrolled ? (
                            <button
                              type="button"
                              className="moduleInlineButton"
                              disabled={Boolean(busyKey)}
                              onClick={() => void mutatePolicy({
                                action: "set_same_day_bypass",
                                userId: row.userId,
                                bypass: !row.bypassActiveToday,
                              }, bypassKey)}
                            >
                              {busyKey === bypassKey
                                ? "..."
                                : row.bypassActiveToday
                                  ? (isAr ? "إلغاء الاستثناء" : "Revoke today bypass")
                                  : (isAr ? "استثناء لليوم" : "Bypass today")}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}><strong>{isAr ? "الإجمالي" : "Total"} ({totals.salesmen})</strong></td>
                <td className="moduleBiTotalCol"><strong>{totals.staleCount}</strong></td>
                <td className="moduleBiTotalCol"><strong>{formatMoney(totals.overdue)}</strong></td>
                <td className="moduleBiTotalCol"><strong>{formatMoney(totals.due)}</strong></td>
                <td colSpan={canManage ? 3 : 2}>
                  <strong>
                    {totals.enrolled} {isAr ? "مفعّل" : "enabled"} · {totals.blocked} {isAr ? "محظور" : "blocked"}
                  </strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </ExportableTable>
      ) : null}
    </section>
  );
}
