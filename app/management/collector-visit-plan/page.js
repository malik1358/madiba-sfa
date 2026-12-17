"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";

const TEXT = {
  title: { en: "Collector Visit Plan", ar: "خطة زيارات المحصل" },
  subtitle: {
    en: "Today’s Riyadh stops, and the other mornings of this working week.",
    ar: "زيارات الرياض لهذا اليوم، وباقي أيام العمل في هذا الأسبوع.",
  },
  hint: {
    en: "Same list as the 10 PM email. The 13 are customers whose balance above 90 days is SAR 1,000 or more. A smaller above-90 balance is still visited, but it does not count. Nearby zones fill those 13. If the morning still has fewer than 13 visits, customers whose oldest open invoice is more than 60 days past due are added. A bill that is only in the 61-90 aging file, but not yet 60 days past due, stays off. Someone visited or collected in the last 7 days stays off the list. Opening this page does not send the email.",
    ar: "نفس قائمة بريد العاشرة مساءً. الـ 13 هم من رصيدهم فوق 90 يوماً يبلغ 1000 ريال أو أكثر. الرصيد الأصغر فوق 90 يوماً يُزار ولا يُحسب. تُستكمل هذه الـ 13 من مناطق قريبة. إذا بقي الصباح أقل من 13 زيارة يُضاف من أقدم فاتورة مفتوحة تجاوزت 60 يوماً بعد الاستحقاق. من فاتورته في شريحة 61–90 ولم يتجاوز استحقاقها 60 يوماً يبقى خارج القائمة. من تمت زيارته أو تحصيله خلال آخر 7 أيام يبقى خارج القائمة. فتح هذه الصفحة لا يرسل البريد.",
  },
  week: { en: "This week", ar: "هذا الأسبوع" },
  stops: { en: "To visit", ar: "للزيارة" },
  invoices: { en: "Open invoices", ar: "الفواتير المفتوحة" },
  date: { en: "Date", ar: "التاريخ" },
  area: { en: "Area", ar: "المنطقة" },
  zone: { en: "Zone", ar: "المنطقة الجغرافية" },
  above90: { en: "Above 90", ar: "فوق 90" },
  toVisit: { en: "To visit", ar: "للزيارة" },
  code: { en: "Code", ar: "الرمز" },
  customer: { en: "Customer", ar: "العميل" },
  salesman: { en: "Salesman", ar: "المندوب" },
  lastVisit: { en: "Last visit", ar: "آخر زيارة" },
  lastCollection: { en: "Last collection", ar: "آخر تحصيل" },
  outstanding: { en: "Outstanding", ar: "المستحق" },
  reason: { en: "Why", ar: "السبب" },
  invoice: { en: "Invoice", ar: "الفاتورة" },
  invoiceDate: { en: "Invoice date", ar: "تاريخ الفاتورة" },
  days: { en: "Days", ar: "الأيام" },
  amount: { en: "Amount", ar: "المبلغ" },
  map: { en: "Map", ar: "الخريطة" },
  far: { en: "Far pin", ar: "موقع بعيد" },
  added: { en: "Above 90 from another area", ar: "فوق 90 من منطقة أخرى" },
  addedOver60: { en: "Above 60, morning was short", ar: "فوق 60 لأن الزيارات أقل من 13" },
  priority: { en: "Above 90", ar: "فوق 90 يوماً" },
  total: { en: "Total", ar: "الإجمالي" },
  notConsidered: { en: "Not considered", ar: "غير مدرج" },
  notConsideredAbove60: { en: "Above 60", ar: "فوق 60" },
  notConsideredAbove90: { en: "Above 90", ar: "فوق 90" },
  notConsideredHint: {
    en: "Riyadh customers above 60 or above 90 days who are not on any morning this week. Someone added because a morning was short of 13 is not counted here.",
    ar: "عملاء الرياض فوق 60 أو فوق 90 يوماً غير الموجودين في أي صباح هذا الأسبوع. من أُضيف لأن الصباح كان أقل من 13 لا يُحسب هنا.",
  },
  refresh: { en: "Refresh", ar: "تحديث" },
  loading: { en: "Loading the plan…", ar: "جاري تحميل الخطة…" },
  empty: { en: "No stops for this morning.", ar: "لا زيارات لهذا الصباح." },
  signIn: { en: "Please sign in again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  accessDenied: { en: "You do not have access to the collector visit plan.", ar: "ليست لديك صلاحية خطة زيارات المحصل." },
  back: { en: "Management", ar: "الإدارة" },
  collections: { en: "Payment Collections", ar: "التحصيلات" },
  asOf: { en: "Outstanding file", ar: "ملف المستحقات" },
  shown: { en: "shown", ar: "معروض" },
};

const WEEK_KEYS = ["date", "area", "zone", "above90", "toVisit"];
const STOP_KEYS = ["code", "customer", "area", "salesman", "lastVisit", "lastCollection", "outstanding", "above90", "reason"];
const INVOICE_KEYS = ["code", "customer", "invoice", "invoiceDate", "days", "amount"];

function formatAmount(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDay(value, language) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA" : "en-GB", {
    timeZone: "Asia/Riyadh",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

function mapHref(stop) {
  if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) return "";
  return `https://maps.google.com/?q=${stop.lat},${stop.lng}`;
}

export default function CollectorVisitPlanPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const { loading: accessLoading, signedIn } = useModuleAccess();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState(null);
  const [selectedDate, setSelectedDate] = useState("");

  const loadPlan = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) throw new Error("SIGN_IN");
      const response = await fetch("/api/collector-visit-plan", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("SIGN_IN");
      if (response.status === 403) throw new Error("DENIED");
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load the plan.");
      }
      setPlan(payload);
      setSelectedDate(payload.visitDate || payload.week?.[0]?.date || "");
    } catch (err) {
      setPlan(null);
      setError(err.message || "Unable to load the plan.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (accessLoading) return;
    // Depend on signedIn only — not the whole `access` object. Auth token refresh
    // rebuilds module access and was re-fetching the plan in a loop (page keeps flashing).
    if (signedIn) {
      void loadPlan();
      return;
    }
    if (signedIn === false) {
      setLoading(false);
      setError("SIGN_IN");
    }
  }, [accessLoading, loadPlan, signedIn]);

  const week = plan?.week || [];
  const selected = week.find((day) => day.date === selectedDate) || week[0] || null;
  const stops = selected?.stops || [];

  const weekRows = useMemo(() => week.map((day) => ({
    ...day,
    dateLabel: formatDay(day.date, language),
    above90: day.assigned,
    toVisit: day.due,
  })), [week, language]);

  const stopRows = useMemo(() => stops.map((stop) => ({
    ...stop,
    customer: stop.name,
    outstanding: stop.total,
    reason: stop.addedReason === "over60" ? "over60" : (stop.added ? "added" : "above90"),
    reasonLabel: stop.addedReason === "over60" ? t("addedOver60") : (stop.added ? t("added") : t("priority")),
    lastVisitLabel: stop.lastVisit || "—",
    lastCollectionLabel: stop.lastCollection || "—",
  })), [stops, t]);

  const weekValue = useCallback((row, key) => {
    if (key === "date") return row.dateLabel || row.date;
    if (key === "above90" || key === "toVisit" || key === "zone") return String(row[key] ?? "");
    return String(row[key] || "");
  }, []);
  const stopValue = useCallback((row, key) => {
    if (key === "outstanding" || key === "above90") return formatAmount(row[key]);
    if (key === "reason") return row.reasonLabel;
    if (key === "lastVisit") return row.lastVisitLabel;
    if (key === "lastCollection") return row.lastCollectionLabel;
    return String(row[key] || "");
  }, []);

  const weekFilters = useBiExcelFilters(weekRows, WEEK_KEYS, weekValue);
  const stopFilters = useBiExcelFilters(stopRows, STOP_KEYS, stopValue);

  const invoiceRows = useMemo(() => stopFilters.visibleRows.flatMap((stop) => (
    (stop.invoices || []).map((invoice) => ({
      code: stop.code,
      customer: stop.name,
      invoice: invoice.refNo,
      invoiceDate: invoice.invoiceDate,
      days: invoice.overdueDays,
      amount: invoice.pending,
    }))
  )), [stopFilters.visibleRows]);
  const invoiceValue = useCallback((row, key) => {
    if (key === "amount" || key === "days") return String(row[key] ?? "");
    return String(row[key] || "");
  }, []);
  const invoiceFilters = useBiExcelFilters(invoiceRows, INVOICE_KEYS, invoiceValue);

  const weekTotals = useMemo(() => weekFilters.visibleRows.reduce((totals, row) => ({
    count: totals.count + 1,
    above90: totals.above90 + Number(row.above90 || row.assigned || 0),
    toVisit: totals.toVisit + Number(row.toVisit || row.due || 0),
  }), { count: 0, above90: 0, toVisit: 0 }), [weekFilters.visibleRows]);
  const stopTotals = useMemo(() => stopFilters.visibleRows.reduce((totals, row) => ({
    count: totals.count + 1,
    outstanding: totals.outstanding + Number(row.total || 0),
    above90: totals.above90 + Number(row.over90 || 0),
  }), { count: 0, outstanding: 0, above90: 0 }), [stopFilters.visibleRows]);
  const invoiceTotal = useMemo(
    () => invoiceFilters.visibleRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [invoiceFilters.visibleRows],
  );

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Collector visit plan unavailable"
        message="Supabase credentials are required for this plan."
      />
    );
  }

  const denied = error === "DENIED";
  const signedOut = error === "SIGN_IN";
  const showPlan = !loading && !denied && !signedOut && plan;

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
              <Link href="/management/payment-collections" className="moduleBackLink">{t("collections")}</Link>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          {denied || signedOut ? (
            <p className="moduleHint">{signedOut ? t("signIn") : t("accessDenied")}</p>
          ) : (
            <section className="moduleSection">
              <div className="moduleSectionHeader">
                <h2>{selected ? formatDay(selected.date, language) : t("title")}</h2>
                <span>
                  {selected?.area || ""}
                  {plan?.outstandingAsOf ? ` · ${t("asOf")} ${plan.outstandingAsOf}` : ""}
                </span>
              </div>
              <div className="moduleHint" style={{ marginBottom: "12px" }}>{t("hint")}</div>
              <div className="moduleFilterRow" style={{ marginBottom: "12px" }}>
                <button type="button" className="moduleInlineButton" onClick={() => void loadPlan()} disabled={loading}>
                  {t("refresh")}
                </button>
              </div>
              {loading ? <div className="moduleLoading">{t("loading")}</div> : null}
              {error && !denied && !signedOut ? <div className="moduleHint">{error}</div> : null}

              {showPlan && weekRows.length > 0 ? (
                <>
                  <ExportableTable filename="collector-visit-plan-week" sheetName="Week" className="moduleTableWrap">
                    <table className="moduleTable moduleBiTable">
                      <thead>
                        <tr>
                          <BiExcelHead label={t("date")} filterKey="date" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("area")} filterKey="area" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("zone")} filterKey="zone" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("above90")} filterKey="above90" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("toVisit")} filterKey="toVisit" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} className="moduleBiTotalCol" />
                        </tr>
                      </thead>
                      <tbody>
                        {weekFilters.visibleRows.map((day) => (
                          <tr
                            key={day.date}
                            onClick={() => setSelectedDate(day.date)}
                            style={{ cursor: "pointer" }}
                          >
                            <td data-label={t("date")} className={day.date === selected?.date ? "moduleBiMonthCell--current" : ""}>
                              {day.dateLabel}
                            </td>
                            <td data-label={t("area")}>{day.area || "—"}</td>
                            <td data-label={t("zone")}>{day.zone ?? "—"}</td>
                            <td data-label={t("above90")} className="moduleBiTotalCol">{day.assigned}</td>
                            <td data-label={t("toVisit")} className="moduleBiTotalCol">{day.due}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="modulePendingOrdersTotalRow">
                          <td colSpan={3}><strong>{t("total")} · {weekTotals.count}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{weekTotals.above90}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{weekTotals.toVisit}</strong></td>
                        </tr>
                        <tr className="modulePendingOrdersTotalRow">
                          <td data-label={t("notConsidered")}><strong>{t("notConsidered")}</strong></td>
                          <td data-label={t("notConsideredAbove60")}>
                            {t("notConsideredAbove60")}: {Number(plan?.notConsideredAbove60 || 0)}
                          </td>
                          <td data-label={t("notConsideredAbove90")}>
                            {t("notConsideredAbove90")}: {Number(plan?.notConsideredAbove90 || 0)}
                          </td>
                          <td className="moduleBiTotalCol"><strong>{Number(plan?.notConsideredAbove90 || 0)}</strong></td>
                          <td className="moduleBiTotalCol">—</td>
                        </tr>
                      </tfoot>
                    </table>
                  </ExportableTable>
                  <p className="moduleHint" style={{ marginTop: "8px" }}>{t("notConsideredHint")}</p>
                </>
              ) : null}

              {showPlan ? (
                <>
                  <div className="moduleSectionHeader" style={{ marginTop: "18px" }}>
                    <h2>{t("stops")}</h2>
                    <span>{stopFilters.visibleRows.length} {t("shown")} / {stops.length}</span>
                  </div>
                  {stops.length === 0 ? <div className="moduleHint">{t("empty")}</div> : (
                    <ExportableTable filename="collector-visit-plan" sheetName="Stops" className="moduleTableWrap">
                      <table className="moduleTable moduleBiTable">
                        <thead>
                          <tr>
                            <BiExcelHead label={t("code")} filterKey="code" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("customer")} filterKey="customer" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("area")} filterKey="area" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("salesman")} filterKey="salesman" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("lastVisit")} filterKey="lastVisit" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("lastCollection")} filterKey="lastCollection" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("outstanding")} filterKey="outstanding" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} className="moduleBiTotalCol" />
                            <BiExcelHead label={t("above90")} filterKey="above90" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} className="moduleBiTotalCol" />
                            <BiExcelHead label={t("reason")} filterKey="reason" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                          </tr>
                        </thead>
                        <tbody>
                          {stopFilters.visibleRows.map((stop) => {
                            const href = mapHref(stop);
                            return (
                              <tr key={stop.code}>
                                <td data-label={t("code")}>
                                  {href ? <a href={href} target="_blank" rel="noreferrer">{stop.code}</a> : stop.code}
                                  {stop.far ? ` · ${t("far")}` : ""}
                                </td>
                                <td data-label={t("customer")}>{stop.name || "—"}</td>
                                <td data-label={t("area")}>{stop.area || stop.city || "—"}</td>
                                <td data-label={t("salesman")}>{stop.salesman || "—"}</td>
                                <td data-label={t("lastVisit")}>{stop.lastVisitLabel}</td>
                                <td data-label={t("lastCollection")}>{stop.lastCollectionLabel}</td>
                                <td data-label={t("outstanding")} className="moduleBiTotalCol">{formatAmount(stop.total)}</td>
                                <td data-label={t("above90")} className="moduleBiTotalCol">{formatAmount(stop.over90)}</td>
                                <td data-label={t("reason")} className={stop.added ? "moduleBiMonthCell--current" : ""}>{stop.reasonLabel}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="modulePendingOrdersTotalRow">
                            <td colSpan={6}><strong>{t("total")} · {stopTotals.count}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(stopTotals.outstanding)}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(stopTotals.above90)}</strong></td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </ExportableTable>
                  )}

                  <div className="moduleSectionHeader" style={{ marginTop: "18px" }}>
                    <h2>{t("invoices")}</h2>
                    <span>{invoiceFilters.visibleRows.length}</span>
                  </div>
                  {invoiceRows.length > 0 ? (
                    <ExportableTable filename="collector-visit-plan-invoices" sheetName="Invoices" className="moduleTableWrap">
                      <table className="moduleTable moduleBiTable">
                        <thead>
                          <tr>
                            <BiExcelHead label={t("code")} filterKey="code" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("customer")} filterKey="customer" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("invoice")} filterKey="invoice" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("invoiceDate")} filterKey="invoiceDate" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("days")} filterKey="days" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("amount")} filterKey="amount" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} className="moduleBiTotalCol" />
                          </tr>
                        </thead>
                        <tbody>
                          {invoiceFilters.visibleRows.map((row) => (
                            <tr key={`${row.code}-${row.invoice}`}>
                              <td data-label={t("code")}>{row.code}</td>
                              <td data-label={t("customer")}>{row.customer || "—"}</td>
                              <td data-label={t("invoice")}>{row.invoice || "—"}</td>
                              <td data-label={t("invoiceDate")}>{row.invoiceDate || "—"}</td>
                              <td data-label={t("days")}>{row.days}</td>
                              <td data-label={t("amount")} className="moduleBiTotalCol">{formatAmount(row.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="modulePendingOrdersTotalRow">
                            <td colSpan={5}><strong>{t("total")}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(invoiceTotal)}</strong></td>
                          </tr>
                        </tfoot>
                      </table>
                    </ExportableTable>
                  ) : null}
                </>
              ) : null}
            </section>
          )}
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
