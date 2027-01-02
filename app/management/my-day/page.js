"use client";

import { isAdminRole } from "../../lib/moduleAccess.js";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "../../lib/supabase";
import { fetchSalesScope } from "../../lib/salesScope";
import { applyCustomerSalesmanScopeFilter } from "../../lib/customerSalesmanAssignment";
import {
  hydrateFoundationFromCache,
  invalidateVisibleCustomersCache,
  readMyDaySnapshot,
  writeMyDaySnapshot,
} from "../../lib/mobileDataCache";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExpandableSearch from "../../components/ExpandableSearch";
import HoldToConfirmButton from "../../components/HoldToConfirmButton";
import SkeletonHandoff, { TableSkeleton } from "../../components/SkeletonHandoff";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import GenerateOrderLinkButton from "../../components/GenerateOrderLinkButton";
import ExportableTable from "../../components/ExportableTable";
import VisitSnapshotCard from "../../components/VisitSnapshotCard";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { detectTable } from "../../lib/schemaGuards";
import { looksLikeCustomerCodeSearch } from "../../lib/customerMasterQuery";
import { isProspectCustomerCode } from "../../lib/customerCode";
import { loadOpenProspectCustomers } from "../../lib/openProspectCustomers";
import { markLocalProspectRejected } from "../../lib/offlineProspects";
import {
  parseOfflineProspectIdFromCustomerCode,
  parseProspectIdFromCustomerCode,
} from "../../lib/prospects";
import {
  applyLatestVisitFromLogRow,
  applySchedulesToVisitStatusRows,
  MY_DAY_ATTENDANCE_ENTRY_TYPES,
  MY_DAY_VISIT_REPORT_LIMIT,
  seedScheduleMapsFromLatestReports,
  visitReportsSinceIso,
} from "../../lib/myDayPlannerLoad";
import { fetchMyDayVisitSchedules } from "../../lib/myDayVisitSchedulesClient";
import { loadMyDayVisibleCustomers } from "../../lib/myDayVisibleCustomers";
import { isVisitStatusCustomer, removeDuplicateNameCodeCustomers } from "./customerEligibility";
import { daysSinceKsaDate } from "../../lib/latestCustomerVisits.js";
import { buildProspectScheduleRows, filterAndRankVisitCustomers, mergePlannedVisitRows, splitVisitCustomersByOutstanding, visitScheduleSalesmanKey } from "./visitPriority";
import { resolveVisitLastInvoiceDate, customerHasOutstandingBalance, customerOutstandingBreakdown, CUSTOMER_INACTIVE_WITH_OUTSTANDING_ERROR } from "../../lib/outstanding";
import { loadPricePayload } from "../../lib/pricePayload";
import { PRICE_CACHE_KEY } from "../../lib/priceApiConfig";
import {
  formatLastOrderValue,
  formatSchemeValue,
  formatSnapshotMoney,
  outstandingFromMyDayRow,
  overdueLabelFromMyDayRow,
} from "../../lib/visitSnapshot";
import {
  CUSTOMER_LOCATION_UPDATE_REPORT_ONLY,
  CUSTOMER_LOCATION_UPDATE_SKIP,
  CUSTOMER_LOCATION_UPDATE_UPDATE,
  maybePromptCustomerLocationUpdate,
} from "../../lib/customerLocation";
import {
  CUSTOMER_MOBILE_REQUIRED_ERROR,
  customerHasMobile,
  normalizeKsaMobile,
  updateCustomerMobile,
} from "../../lib/customerContact";
import { buildFieldVisitWhatsappSummary } from "../../lib/fieldVisitWhatsapp";
import {
  loadCustomerAvgDaysToPay,
  prefetchCustomerAvgDaysForVisit,
  resolveAvgDaysForWhatsapp,
  resolveLocalAvgDaysToPay,
} from "../../lib/avgDaysWhatsapp";
import { loadVisitDistanceMetrics } from "../../lib/visitDistanceWhatsapp";
import {
  buildCurrentDayActivityEntry,
  loadDayActivityTillMessage,
  DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
} from "../../lib/dayActivityWhatsapp";
import {
  buildCurrentWorkingHoursEntry,
  loadWorkingHoursTillMessage,
  WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
} from "../../lib/workingHoursWhatsapp";
import { slimVisitStockChecks } from "../../lib/visitReportSave";
import {
  buildGpsActivityNote,
  formatCollectionUserDisplayName,
  formatCollectorDisplayName,
  captureOptionalGpsLocation,
  requireGpsLocation,
  resolveGpsCapturePlatform,
} from "../../lib/geo";
import {
  insertMorningAttendanceOnce,
  isMorningAttendanceRequiredForRole,
  notifyMorningAttendanceComplete,
  notifyWorkdayTimesUpdated,
  readGateReadyState,
  todayAttendanceBounds,
} from "../../lib/morningAttendance";
import {
  isAtHomeDeskLocation,
  isDeskModeCacheFresh,
  isDeskModeSignInGraceActive,
  readDeskModeState,
} from "../../lib/deskMode";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { useUnsavedEntryGuard } from "../../hooks/useUnsavedEntryGuard";
import { useAppPopup } from "../../components/AppPopupProvider";
import { postJsonResilient, sendJsonResilient } from "../../lib/offlineApi";
import { queueTransactionAlert } from "../../lib/transactionAlertClient";
import { requestLoginFirstCustomerHintCheck } from "../../lib/loginFirstCustomerHint";
import { copyTextToClipboard } from "../../lib/whatsappShare";
import NearestCustomerSuggestions from "../../components/NearestCustomerSuggestions";
import { useNearestCustomerSuggestions } from "../../hooks/useNearestCustomerSuggestions";
import { buildNearestCustomerActions } from "../../lib/dashboardNearestCustomers";
import { getScheduleTodayKey, groupScheduleRowsByDisplayDate, PAST_SCHEDULE_GROUP_KEY } from "../../lib/scheduleDateWindow";
import {
  activeScheduledVisitDate,
  getTodayDateKey,
  nextVisitDateInputValue,
  validateNextVisitDate,
} from "../../lib/nextVisitDate";
import { formatKsaDateOnly, formatKsaDateTime, formatKsaTime, getKsaDateString } from "../../lib/workdayActivity";

const PAGE_TEXT = {
  title: { en: "My Day", ar: "يومي" },
  subtitle: { en: "Daily planning and visit execution", ar: "تخطيط اليوم وتنفيذ الزيارات" },
  dashboard: { en: "← Dashboard", ar: "← الرئيسية" },
  loading: { en: "Loading daily planner...", ar: "جاري تحميل خطة اليوم..." },
  cacheRefreshing: { en: "Showing saved data. Refreshing in background...", ar: "عرض البيانات المحفوظة. جاري التحديث في الخلفية..." },
  morningAttendanceRequired: {
    en: "Tap Morning Attendance above before starting visits, orders, or other work today.",
    ar: "اضغط حضور الصباح أعلاه قبل بدء الزيارات أو الطلبات أو أي عمل آخر اليوم.",
  },
  morningAttendancePopupTitle: { en: "Start with morning attendance", ar: "ابدأ بحضور الصباح" },
  morningAttendancePopupMessage: {
    en: "Morning attendance is required every day. Tap Morning Attendance on this page to unlock the rest of My Day.",
    ar: "حضور الصباح مطلوب كل يوم. اضغط حضور الصباح في هذه الصفحة لفتح باقي يومي.",
  },
  workdayLocked: { en: "Complete morning attendance to unlock today's work.", ar: "أكمل حضور الصباح لفتح عمل اليوم." },
  morningAttendanceDone: { en: "Morning attendance recorded for today.", ar: "تم تسجيل حضور الصباح اليوم." },
  deskModeHint: {
    en: "You are signed in for desk work at home. This is not field Login. Morning Attendance and Logout stay blocked within 500 m of home — punch Login after you leave for the field.",
    ar: "أنت مسجّل للعمل من المنزل. هذا ليس دخول الميدان. حضور الصباح وتسجيل الخروج محظوران ضمن 500 م من المنزل — سجّل الحضور بعد مغادرة المنزل للعمل الميداني.",
  },
  homeAttendanceBlocked: {
    en: "Login or logout cannot be recorded within 500 m of your saved home location. Keep working from home, then punch when you leave.",
    ar: "لا يمكن تسجيل الدخول أو الخروج ضمن 500 م من موقع المنزل المحفوظ. تابع العمل من المنزل، ثم سجّل عند المغادرة.",
  },
  attendance: { en: "Attendance", ar: "الحضور" },
  morningAttendance: { en: "Morning Attendance", ar: "حضور الصباح" },
  lunchBreakOut: { en: "Lunch Break Out", ar: "خروج استراحة الغداء" },
  lunchBreakIn: { en: "Lunch Break In", ar: "العودة من استراحة الغداء" },
  lunchBreakOutDone: { en: "Lunch out recorded for today.", ar: "تم تسجيل خروج الغداء اليوم." },
  lunchBreakInDone: { en: "Lunch in recorded for today.", ar: "تم تسجيل العودة من الغداء اليوم." },
  endOfDay: { en: "End of Day", ar: "نهاية اليوم" },
  saveNote: { en: "Save Note", ar: "حفظ الملاحظة" },
  addPlannerNote: { en: "Add planner note", ar: "أضف ملاحظة لليوم" },
  noLogs: { en: "No activity logs for today.", ar: "لا توجد سجلات نشاط اليوم." },
  routeSummary: { en: "Route Summary", ar: "ملخص المسار" },
  visitSchedule: { en: "Visit Schedule", ar: "جدول الزيارات" },
  plannedVisitsCount: { en: "scheduled visits", ar: "زيارات مجدولة" },
  scheduleWindowHint: {
    en: "Showing one Past dates group, today, and tomorrow only. Later dates are hidden.",
    ar: "يُعرض مجموعة التواريخ السابقة واليوم وغدًا فقط. التواريخ الأبعد مخفية.",
  },
  createOrder: { en: "Create Order", ar: "إنشاء طلب" },
  sendCatalogueLink: { en: "Send catalogue link", ar: "إرسال رابط الكتالوج" },
  noPlannedVisits: { en: "No planned visits for past dates, today, or tomorrow.", ar: "لا توجد زيارات مجدولة للأيام السابقة أو اليوم أو غدًا." },
  pastScheduledVisits: { en: "Past dates", ar: "التواريخ السابقة" },
  calendarDate: { en: "Date", ar: "التاريخ" },
  calendarTime: { en: "Time", ar: "الوقت" },
  visitWhen: { en: "Visit when", ar: "موعد الزيارة" },
  scheduledBy: { en: "Scheduled by", ar: "جدولها" },
  scheduledOn: { en: "Scheduled on", ar: "تاريخ الجدولة" },
  unscheduledVisits: { en: "Unscheduled visits", ar: "زيارات بدون موعد" },
  noRoutes: { en: "No routes", ar: "لا توجد مسارات" },
  customersCount: { en: "customers", ar: "عميل" },
  visitStatus: { en: "Visit Status", ar: "حالة الزيارات" },
  outstandingUnder90: { en: "Outstanding Under 90 Days", ar: "المبالغ المستحقة لأقل من 90 يوماً" },
  outstandingAbove90: { en: "Outstanding Above 90 Days", ar: "المبالغ المستحقة لأكثر من 90 يوماً" },
  visitedWithoutInvoice: { en: "Visited Without Invoice", ar: "تمت الزيارة بدون فاتورة" },
  noOutstanding: { en: "No Outstanding", ar: "لا يوجد رصيد مستحق" },
  openProspects: { en: "Prospects (no first order yet)", ar: "عملاء محتملون (بدون أول طلب بعد)" },
  inactiveCustomers: { en: "Inactive Customers", ar: "عملاء غير نشطين" },
  outstanding0To30: { en: "0-30 Days", ar: "0-30 يوماً" },
  outstanding30To60: { en: "31-60 Days", ar: "31-60 يوماً" },
  outstanding61To90: { en: "61-90 Days", ar: "61-90 يوماً" },
  outstandingAbove90Column: { en: ">90 Days", ar: ">90 يوماً" },
  totalOutstanding: { en: "Total Outstanding", ar: "إجمالي المستحقات" },
  searchCustomer: { en: "Search name, code, phone, or area", ar: "ابحث بالاسم أو الرمز أو الجوال أو المنطقة" },
  searchSalesman: { en: "Salesman Filter", ar: "فلتر رجل البيع" },
  allSalesmen: { en: "All salesmen", ar: "كل رجال البيع" },
  unassignedSalesman: { en: "Unassigned", ar: "غير محدد" },
  recentValue: { en: "Recent 6M Value", ar: "قيمة آخر 6 أشهر" },
  averageMonthlyPurchase: { en: "Avg Monthly Purchase", ar: "متوسط المشتريات الشهرية" },
  highestMonthlySales: { en: "Highest Monthly Sales", ar: "أعلى مبيعات شهرية" },
  customer: { en: "Customer", ar: "العميل" },
  customerCode: { en: "Customer Code", ar: "رمز العميل" },
  cityArea: { en: "City / Area", ar: "المدينة / المنطقة" },
  daysSinceLastInvoice: { en: "Days From Last Invoice", ar: "الأيام منذ آخر فاتورة" },
  daysSinceLastVisit: { en: "Days From Last Visit", ar: "الأيام منذ آخر زيارة" },
  status: { en: "Status", ar: "الحالة" },
  actions: { en: "Actions", ar: "الإجراءات" },
  openAudit: { en: "Customer Details", ar: "تفاصيل العميل" },
  markInactive: { en: "Mark Inactive", ar: "تعطيل العميل" },
  markingInactive: { en: "Marking...", ar: "جاري التعطيل..." },
  inactiveBlockedOutstanding: {
    en: "Cannot mark this customer inactive because an outstanding balance remains.",
    ar: "لا يمكن تعطيل هذا العميل لوجود رصيد مستحق عليه.",
  },
  markActive: { en: "Mark Active", ar: "إعادة التفعيل" },
  markingActive: { en: "Activating...", ar: "جاري التفعيل..." },
  forecloseLead: { en: "Foreclose Lead", ar: "إغلاق العميل المحتمل" },
  foreclosingLead: { en: "Foreclosing...", ar: "جاري الإغلاق..." },
  forecloseLeadConfirm: {
    en: "Foreclose this lead? It will be removed from My Day and open prospect lists.",
    ar: "إغلاق هذا العميل المحتمل؟ سيتم إزالته من يومي وقوائم العملاء المحتملين.",
  },
  leadForeclosed: {
    en: "Lead foreclosed and removed from visit status.",
    ar: "تم إغلاق العميل المحتمل وإزالته من حالة الزيارات.",
  },
  inactiveSaved: { en: "Customer marked inactive and removed from visit status.", ar: "تم تعطيل العميل وإزالته من حالة الزيارات." },
  activeSaved: { en: "Customer activated and removed from inactive list.", ar: "تم تفعيل العميل وإزالته من قائمة غير النشطين." },
  inactiveSince: { en: "Inactive Since", ar: "غير نشط منذ" },
  noCustomers: { en: "No customers available for route status.", ar: "لا يوجد عملاء متاحون لحالة المسار." },
  visitWithoutOrder: { en: "Visit Without Order", ar: "زيارة بدون طلب" },
  nearestNewOrder: { en: "New order", ar: "طلب جديد" },
  nearestCollection: { en: "Collection", ar: "تحصيل" },
  visitWithoutOrderSubtitle: {
    en: "Record customer visits and follow-ups without creating an order",
    ar: "تسجيل زيارات العملاء والمتابعات بدون إنشاء طلب",
  },
  closeReport: { en: "Close", ar: "إغلاق" },
  visitReport: { en: "Visit Report", ar: "تقرير الزيارة" },
  visitOutcome: { en: "Visit Outcome", ar: "نتيجة الزيارة" },
  nextVisit: { en: "Next Visit Schedule", ar: "موعد الزيارة القادمة" },
  nextVisitRequired: { en: "Next visit date is required.", ar: "تاريخ الزيارة القادمة مطلوب." },
  nextVisitPast: { en: "Next visit date cannot be in the past.", ar: "لا يمكن أن يكون تاريخ الزيارة القادمة في الماضي." },
  visitNotes: { en: "Visit Notes", ar: "ملاحظات الزيارة" },
  startDictation: { en: "Start Dictation", ar: "بدء الإملاء" },
  stopDictation: { en: "Stop Dictation", ar: "إيقاف الإملاء" },
  stockCheck: { en: "Stock Check", ar: "فحص المخزون" },
  itemName: { en: "Item name", ar: "اسم الصنف" },
  available: { en: "Available", ar: "متوفر" },
  notAvailable: { en: "Not Available", ar: "غير متوفر" },
  boughtItems: { en: "Bought Items", ar: "الأصناف المشتراة" },
  loadingItems: { en: "Loading bought items...", ar: "جاري تحميل الأصناف المشتراة..." },
  noBoughtItems: { en: "No bought items found for this customer.", ar: "لا توجد أصناف مشتراة لهذا العميل." },
  saveVisitReport: { en: "Save Visit Report", ar: "حفظ تقرير الزيارة" },
  customerMobile: { en: "Customer mobile", ar: "جوال العميل" },
  customerMobileRequired: {
    en: "Enter a KSA mobile (05xxxxxxxx) for this customer before saving the visit.",
    ar: "أدخل رقم جوال سعودي (05xxxxxxxx) لهذا العميل قبل حفظ الزيارة.",
  },
  saving: { en: "Saving...", ar: "جاري الحفظ..." },
  yes: { en: "Yes", ar: "نعم" },
  no: { en: "No", ar: "لا" },
  locationUpdateTitle: { en: "Update customer location?", ar: "تحديث موقع العميل؟" },
  locationReportOnlyTitle: { en: "GPS for report only", ar: "GPS للتقرير فقط" },
  locationReportOnlyOk: { en: "OK", ar: "حسناً" },
  visitSaved: { en: "Visit saved. Share the summary on WhatsApp.", ar: "تم حفظ الزيارة. شارك الملخص على واتساب." },
  comeBackLater: { en: "Asked to come back later", ar: "طلب العودة لاحقاً" },
  purchaseManagerUnavailable: { en: "Purchase manager not available", ar: "مدير المشتريات غير موجود" },
  stocksAvailable: { en: "Stocks available", ar: "المخزون متوفر" },
  orderTaken: { en: "Order taken", ar: "تم أخذ الطلب" },
  planned: { en: "Planned", ar: "مخطط" },
  visited: { en: "Visited", ar: "تمت الزيارة" },
  overdue: { en: "Overdue", ar: "متأخر" },
  visitsToday: { en: "Today's customer visits", ar: "زيارات العملاء اليوم" },
  followUps: { en: "Follow-ups", ar: "المتابعات" },
  pendingOrders: { en: "Pending orders", ar: "الطلبات المعلقة" },
  overdueVisits: { en: "Overdue visits", ar: "الزيارات المتأخرة" },
  newCustomers: { en: "New customers assigned", ar: "العملاء الجدد" },
  completedVisits: { en: "Completed visits", ar: "الزيارات المكتملة" },
  workingHours: { en: "Working Hours", ar: "ساعات العمل" },
  checkInToLunchOut: { en: "Check-in to Lunch Out", ar: "من تسجيل الحضور إلى خروج الاستراحة" },
  lunchInToEndOfDay: { en: "Lunch In to End of Day", ar: "من العودة من الاستراحة إلى نهاية اليوم" },
  totalWorkedHours: { en: "Total Worked Hours", ar: "إجمالي ساعات العمل" },
  waitingAttendanceLogs: { en: "Waiting for attendance logs to complete working hours.", ar: "بانتظار اكتمال سجلات الحضور لحساب ساعات العمل." },
};

function daysBetween(date) {
  if (!date) return 0;
  const normalized = typeof date === "string" && date.includes("T") ? date : `${date}T00:00:00`;
  const target = new Date(normalized);
  if (Number.isNaN(target.getTime())) return 0;
  const now = new Date();
  const diff = now.getTime() - target.getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

function daysBetweenNullable(date) {
  if (!date) return null;
  const normalized = typeof date === "string" && date.includes("T") ? date : `${date}T00:00:00`;
  const target = new Date(normalized);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const diff = now.getTime() - target.getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

function visitLastInvoiceDate(row) {
  return resolveVisitLastInvoiceDate(row) || row?.latest_transaction_date || row?.last_invoice_date || null;
}

function withVisitLastInvoice(row) {
  const lastInvoiceDate = visitLastInvoiceDate(row);
  return {
    ...row,
    last_invoice_date: lastInvoiceDate,
    days_since_last_invoice: daysBetweenNullable(lastInvoiceDate),
    status: row.status === "Visited"
      ? "Visited"
      : daysBetween(lastInvoiceDate) > 21
        ? "Overdue"
        : "Planned",
  };
}

function getSortTimestamp(date) {
  if (!date) return 0;
  const normalized = typeof date === "string" && date.includes("T") ? date : `${date}T00:00:00`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return 0;
  return parsed.getTime();
}

function formatDurationFromMs(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "-";
  const totalMinutes = Math.floor(durationMs / (1000 * 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function toDateInputValue(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function getLogPreview(row) {
  if (!row?.note) return "";

  try {
    const parsed = JSON.parse(row.note);
    if (row.entry_type === "NOTE") {
      return String(parsed?.note || "").trim();
    }
    return "";
  } catch {
    return row.entry_type === "NOTE" ? String(row.note || "").trim() : "";
  }
}

async function loadVisibleCustomers(accessToken, scope, options = {}) {
  const result = await loadMyDayVisibleCustomers(accessToken, scope, options);
  return {
    customers: result.customers || [],
    inactiveCustomers: result.inactiveCustomers || [],
  };
}

function getStickyOffsetPx() {
  if (typeof window === "undefined") return 150;
  const parsed = Number.parseFloat(
    getComputedStyle(document.body).getPropertyValue("--sticky-table-top"),
  );
  return Number.isFinite(parsed) ? parsed : 150;
}

function scrollVisitReportIntoView() {
  if (typeof window === "undefined") return false;
  const el = document.getElementById("visit-report-panel");
  if (!el) return false;
  const top = window.scrollY + el.getBoundingClientRect().top - getStickyOffsetPx() - 8;
  window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
  return true;
}

function findVisitRowByCode(rows, code) {
  const upper = String(code || "").trim().toUpperCase();
  if (!upper) return null;
  return (rows || []).find(
    (entry) => String(entry?.customer_code || "").trim().toUpperCase() === upper,
  ) || null;
}

function visitRowFromCustomerRecord(customer, extras = {}) {
  const code = String(customer?.customer_code || "").trim();
  if (!code) return null;

  return withVisitLastInvoice({
    customer_code: code,
    customer_name: customer.customer_name || "",
    city: customer.city || "",
    area: customer.area || "",
    salesman_code: String(customer.current_salesman_code || customer.salesman_code || "").trim().toUpperCase(),
    salesman_name: customer.salesman_name || String(customer.current_salesman_code || customer.salesman_code || "").trim().toUpperCase(),
    last_invoice_date: customer.latest_transaction_date || customer.last_invoice_date || null,
    latest_transaction_date: customer.latest_transaction_date || null,
    last_visit_date: customer.last_visit_date || null,
    next_visit_at: activeScheduledVisitDate(customer.next_visit_at, customer.last_visit_date) || null,
    recent_sales_value: Number(customer.recent_sales_value || 0),
    average_monthly_purchase: Number(customer.average_monthly_purchase || 0),
    highest_monthly_sales: Number(customer.highest_monthly_sales || 0),
    outstanding_0_30: Number(customer.outstanding_0_30 || 0),
    outstanding_30_60: Number(customer.outstanding_30_60 || 0),
    outstanding_61_90: Number(customer.outstanding_61_90 || 0),
    outstanding_above_90: Number(customer.outstanding_above_90 || 0),
    avg_days_to_pay: customer.avg_days_to_pay ?? customer.avgDaysToPay ?? null,
    avg_days_to_pay_6m: customer.avg_days_to_pay_6m ?? customer.avgDaysToPay6m ?? null,
    latitude: customer.latitude,
    longitude: customer.longitude,
    status: extras.status || customer.status || "Planned",
    is_active: customer.is_active,
    is_prospect: Boolean(customer.is_prospect || extras.is_prospect),
  });
}

function visitRowFromSearchParams(code) {
  if (typeof window === "undefined") {
    return code ? { customer_code: code } : null;
  }
  const params = new URLSearchParams(window.location.search);
  const paramCode = String(params.get("customer_code") || "").trim();
  if (!paramCode || paramCode.toUpperCase() !== String(code || "").trim().toUpperCase()) {
    return code ? { customer_code: code } : null;
  }
  return {
    customer_code: paramCode,
    customer_name: String(params.get("customer_name") || "").trim(),
    salesman_code: String(params.get("salesman_code") || "").trim(),
  };
}

export default function MyDayPage({ mode = "default" } = {}) {
  const visitOnlyMode = mode === "visits";
  const { language, dir, setLanguage } = useAppLanguage();
  const { access } = useModuleAccess();
  const { showPopup } = useAppPopup();
  const t = translate(language, PAGE_TEXT);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [warnings, setWarnings] = useState([]);
  const [logsEnabled, setLogsEnabled] = useState(true);
  const [prospectsEnabled, setProspectsEnabled] = useState(true);
  const [profile, setProfile] = useState(null);
  const [summary, setSummary] = useState({
    visitsToday: 0,
    followUps: 0,
    pendingOrders: 0,
    overdueVisits: 0,
    newCustomersAssigned: 0,
    completedVisits: 0,
  });
  const [routeRows, setRouteRows] = useState([]);
  const [visitStatusRows, setVisitStatusRows] = useState([]);
  const [inactiveCustomers, setInactiveCustomers] = useState([]);
  const [prospectScheduleRows, setProspectScheduleRows] = useState([]);
  const [todayLogs, setTodayLogs] = useState([]);
  const [note, setNote] = useState("");
  const [attendanceBusy, setAttendanceBusy] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");
  const [attendanceLogsReady, setAttendanceLogsReady] = useState(false);
  const [gateAttendanceComplete, setGateAttendanceComplete] = useState(false);
  const [deepLinkCustomerCode, setDeepLinkCustomerCode] = useState("");
  const [accessScope, setAccessScope] = useState(null);
  const [activeVisitCustomerCode, setActiveVisitCustomerCode] = useState("");
  const [visitSaving, setVisitSaving] = useState(false);
  const [visitItemsLoading, setVisitItemsLoading] = useState(false);
  const [inactiveCustomerCode, setInactiveCustomerCode] = useState("");
  const [foreclosingLeadCode, setForeclosingLeadCode] = useState("");
  const [visitStatusSearch, setVisitStatusSearch] = useState("");
  const [selectedVisitStatusSalesmen, setSelectedVisitStatusSalesmen] = useState([]);
  const [selectedVisitScheduleSalesmen, setSelectedVisitScheduleSalesmen] = useState([]);
  const [dictationSupported, setDictationSupported] = useState(false);
  const [dictationActive, setDictationActive] = useState(false);
  const speechRecognitionRef = useRef(null);
  const avgDaysPrefetchByCodeRef = useRef(new Map());
  const avgDaysResolvedByCodeRef = useRef(new Map());
  const [visitForm, setVisitForm] = useState({
    outcome: "COME_BACK_LATER",
    nextVisitAt: "",
    note: "",
    customerMobile: "",
    stockChecks: [],
  });
  const [visitSchemes, setVisitSchemes] = useState([]);
  useUnsavedEntryGuard(Boolean(activeVisitCustomerCode));

  useEffect(() => {
    let cancelled = false;
    loadPricePayload("/api/pricing/cache", PRICE_CACHE_KEY)
      .then((parsed) => {
        if (!cancelled) setVisitSchemes(parsed.schemes || []);
      })
      .catch(() => {
        if (!cancelled) setVisitSchemes([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const today = new Date().toISOString().slice(0, 10);

  usePopupMessages({ message, error, warnings });

  const attendanceRequired = isMorningAttendanceRequiredForRole(access.role);
  const hasOwnAttendanceLog = (entryType) => todayLogs.some((row) => (
    row.entry_type === entryType
    && (!currentUserId || !row.user_id || row.user_id === currentUserId)
  ));
  const morningAttendanceComplete = hasOwnAttendanceLog("MORNING_ATTENDANCE") || gateAttendanceComplete;
  const lunchOutComplete = hasOwnAttendanceLog("LUNCH_BREAK_OUT");
  const lunchInComplete = hasOwnAttendanceLog("LUNCH_BREAK_IN");
  // Gate cache unlocks Visit Without Order deep-links before todayLogs finishes loading.
  const workdayUnlocked = !attendanceRequired || morningAttendanceComplete;

  const morningPopupShownRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setDeepLinkCustomerCode(String(new URLSearchParams(window.location.search).get("customer_code") || "").trim());
  }, [visitOnlyMode]);

  useEffect(() => {
    if (!visitOnlyMode || loading) return undefined;
    if (deepLinkCustomerCode) return undefined;

    const timer = window.setTimeout(() => {
      document.getElementById("visit-schedule")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);

    return () => window.clearTimeout(timer);
  }, [visitOnlyMode, loading, deepLinkCustomerCode]);

  useEffect(() => {
    if (!attendanceLogsReady || workdayUnlocked || !attendanceRequired || morningPopupShownRef.current || visitOnlyMode) return;
    morningPopupShownRef.current = true;
    showPopup({
      title: t("morningAttendancePopupTitle"),
      message: t("morningAttendancePopupMessage"),
      variant: "warning",
    });
  }, [attendanceLogsReady, attendanceRequired, showPopup, workdayUnlocked, language]);

  useEffect(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setDictationSupported(Boolean(Recognition));
    return () => speechRecognitionRef.current?.stop?.();
  }, []);

  function readCapturedAt(log) {
    if (!log?.note) return 0;

    try {
      const parsed = JSON.parse(log.note);
      const capturedAt = parsed?.captured_at || log.created_at;
      const time = new Date(capturedAt).getTime();
      return Number.isFinite(time) ? time : 0;
    } catch {
      return 0;
    }
  }

  function isGpsLog(entryType) {
    return ["MORNING_ATTENDANCE", "LUNCH_BREAK_OUT", "LUNCH_BREAK_IN", "END_OF_DAY", "NOTE"].includes(entryType);
  }

  function buildUniqueStockChecks(rows) {
    const uniqueItems = [];
    const seen = new Set();

    (rows || []).forEach((row) => {
      const key = String(row?.item_code || row?.itemCode || row?.item_name || row?.itemName || "").trim().toUpperCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      uniqueItems.push({
        itemCode: row?.item_code || row?.itemCode || "",
        itemName: row?.item_name || row?.itemName || row?.item_code || row?.itemCode || key,
        status: "",
      });
    });

    return uniqueItems;
  }

  async function waitForMobileSnapshotHydration(userId, maxMs = 3000) {
    const foundation = await hydrateFoundationFromCache(userId);
    if (Array.isArray(foundation?.customers) && foundation.customers.length > 0) {
      return true;
    }

    if (typeof window === "undefined") return false;

    return new Promise((resolve) => {
      let settled = false;

      const finish = async () => {
        if (settled) return;
        settled = true;
        window.removeEventListener("madiba-mobile-snapshot-hydrated", onHydrated);
        clearTimeout(timer);
        const hydrated = await hydrateFoundationFromCache(userId);
        resolve(Array.isArray(hydrated?.customers) && hydrated.customers.length > 0);
      };

      const onHydrated = () => {
        finish();
      };

      const timer = window.setTimeout(() => {
        finish();
      }, maxMs);

      window.addEventListener("madiba-mobile-snapshot-hydrated", onHydrated);
    });
  }

  useEffect(() => {
    async function load() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");
      setWarnings([]);

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session?.user) {
          throw new Error("Please login again.");
        }

        setCurrentUserId(session.user.id);
        setGateAttendanceComplete(Boolean(readGateReadyState(session.user.id)?.attendanceComplete));

        const cachedSnapshot = await readMyDaySnapshot(session.user.id, today);
        let cachedVisitRows = [];
        let cachedInactiveRows = [];
        let cachedRouteRows = [];
        if (cachedSnapshot) {
          setSummary(cachedSnapshot.summary || summary);
          cachedRouteRows = Array.isArray(cachedSnapshot.routeRows) ? cachedSnapshot.routeRows : [];
          setRouteRows(cachedRouteRows);
          cachedVisitRows = (cachedSnapshot.visitStatusRows || []).map(withVisitLastInvoice);
          cachedInactiveRows = Array.isArray(cachedSnapshot.inactiveCustomers)
            ? cachedSnapshot.inactiveCustomers
            : [];
          setVisitStatusRows(cachedVisitRows);
          setInactiveCustomers(cachedInactiveRows);
          setProspectScheduleRows(cachedSnapshot.prospectScheduleRows || []);
          setLoading(false);
          setRefreshing(true);
          // Fast path: attach Planned Visits schedules even when the heavy
          // customers refresh is still running or later times out.
          if (cachedVisitRows.length > 0) {
            void fetchMyDayVisitSchedules(
              session.access_token,
              cachedVisitRows.map((row) => row.customer_code),
            )
              .then((schedules) => {
                if (!schedules.length) return;
                setVisitStatusRows(
                  applySchedulesToVisitStatusRows(cachedVisitRows, schedules).map(withVisitLastInvoice),
                );
              })
              .catch(() => {});
          }
        } else {
          await waitForMobileSnapshotHydration(session.user.id);
        }

        const [scope, profileRes, logsCheck, prospectsCheck] = await Promise.all([
          fetchSalesScope(),
          supabase
            .from("profiles")
            .select("id,salesman_code,salesman_name,role,home_latitude,home_longitude")
            .eq("id", session.user.id)
            .single(),
          detectTable(supabase, "daily_activity_logs"),
          detectTable(supabase, "prospects"),
        ]);

        setAccessScope(scope);

        const { data: profileData, error: profileError } = profileRes;
        if (profileError) throw profileError;
        setProfile(profileData);

        setLogsEnabled(logsCheck.available);
        setProspectsEnabled(prospectsCheck.available);

        const nextWarnings = [];
        if (!logsCheck.available) {
          nextWarnings.push("Daily activity logs table is unavailable. Check-in/check-out and notes are disabled. Visit reports are saved using backup storage.");
        }
        if (!prospectsCheck.available) {
          nextWarnings.push(`${prospectsCheck.reason}. New customers assigned metric is unavailable.`);
        }
        setWarnings(nextWarnings);

        let todaySalesQuery = supabase
          .from("active_sales")
          .select("customer_code,sales_amount")
          .eq("transaction_date", today);

        let pendingOrdersQuery = supabase
          .from("sales_orders")
          .select("id,status,created_by,salesman_code")
          .eq("status", "DRAFT");

        let submittedOrdersQuery = supabase
          .from("sales_orders")
          .select("id,status,created_by,salesman_code")
          .eq("status", "SUBMITTED")
          .gte("submitted_at", `${today}T00:00:00`)
          .lte("submitted_at", `${today}T23:59:59`);

        let todayOrdersQuery = supabase
          .from("sales_orders")
          .select("customer_code,created_by,salesman_code,created_at,submitted_at")
          .or(
            `and(created_at.gte.${today}T00:00:00,created_at.lte.${today}T23:59:59),and(submitted_at.gte.${today}T00:00:00,submitted_at.lte.${today}T23:59:59)`
          );

        let routeQuery = supabase
          .from("customers")
          .select("customer_code,customer_name,city,area,latest_transaction_date,is_active")
          .order("city")
          .limit(20);

        if (scope.hasAllAccess) {
          // no-op
        } else {
          todaySalesQuery = todaySalesQuery.in("salesman_code", scope.visibleSalesmanCodes);
          routeQuery = applyCustomerSalesmanScopeFilter(
            routeQuery,
            scope.customerVisibleSalesmanCodes || scope.visibleSalesmanCodes,
          );
          todayOrdersQuery = todayOrdersQuery.in("salesman_code", scope.visibleSalesmanCodes);
          pendingOrdersQuery = pendingOrdersQuery.in("salesman_code", scope.visibleSalesmanCodes);
          submittedOrdersQuery = submittedOrdersQuery.in("salesman_code", scope.visibleSalesmanCodes);
        }

        const [
          todaySalesRes,
          pendingOrdersRes,
          submittedTodayRes,
          todayOrdersRes,
          visibilityResult,
          routeRes,
          openProspectCustomers,
          visitSchedules,
        ] = await Promise.all([
          todaySalesQuery,
          pendingOrdersQuery,
          submittedOrdersQuery,
          todayOrdersQuery,
          loadMyDayVisibleCustomers(session.access_token, scope, {
            reportingTeamOnly: visitOnlyMode,
            preferredCustomers: cachedVisitRows.length > 0
              ? cachedVisitRows
              : undefined,
            preferredInactiveCustomers: cachedInactiveRows.length > 0
              ? cachedInactiveRows
              : undefined,
          }),
          routeQuery,
          loadOpenProspectCustomers(session.access_token).catch(() => []),
          fetchMyDayVisitSchedules(session.access_token, []).catch(() => []),
        ]);

        if (todaySalesRes.error) throw todaySalesRes.error;
        if (pendingOrdersRes.error) throw pendingOrdersRes.error;
        if (submittedTodayRes.error) throw submittedTodayRes.error;
        if (todayOrdersRes.error) throw todayOrdersRes.error;
        if (routeRes.error) throw routeRes.error;

        if (visibilityResult?.warning) {
          nextWarnings.push(
            "Kept saved customers after a refresh returned empty. Pull to refresh again when the network is stable.",
          );
          setWarnings(nextWarnings);
        }

        const customerRows = Array.isArray(visibilityResult?.customers)
          ? visibilityResult.customers
          : [];
        const inactiveCustomerRows = Array.isArray(visibilityResult?.inactiveCustomers)
          ? visibilityResult.inactiveCustomers
          : [];
        const scopedCustomerRows = customerRows;

        const visibleSalesmanCodes = [...new Set(
          [...scopedCustomerRows, ...inactiveCustomerRows, ...(openProspectCustomers || [])]
            .map((row) => String(row.current_salesman_code || row.salesman_code || "").trim().toUpperCase())
            .filter(Boolean)
        )];

        const salesmanNameByCode = new Map();
        const { startIso, endIso } = todayAttendanceBounds();
        const logUserIds = [...new Set([session.user.id, ...(scope.visibleUserIds || [])].filter(Boolean))];

        let salesmanProfilesQuery = visibleSalesmanCodes.length > 0
          ? supabase.from("profiles").select("salesman_code,salesman_name").in("salesman_code", visibleSalesmanCodes)
          : Promise.resolve({ data: [], error: null });

        let newProspectsQuery = Promise.resolve({ data: [], error: null });
        let scheduledProspectsQuery = Promise.resolve({ data: [], error: null });
        if (prospectsCheck.available) {
          newProspectsQuery = supabase
            .from("prospects")
            .select("id")
            .gte("created_at", `${today}T00:00:00`);
          scheduledProspectsQuery = supabase
            .from("prospects")
            .select("id,company_name,city,area,follow_up_date,salesman_code")
            .eq("status", "FOLLOW_UP")
            .not("follow_up_date", "is", null);
          if (!scope.hasAllAccess) {
            newProspectsQuery = newProspectsQuery.in("salesman_code", scope.visibleSalesmanCodes);
            scheduledProspectsQuery = scheduledProspectsQuery.in("salesman_code", scope.visibleSalesmanCodes);
          }
        }

        let logsQuery = Promise.resolve({ data: [], error: null });
        let visitReportsQuery = Promise.resolve({ data: [], error: null });
        if (logsCheck.available) {
          logsQuery = supabase
            .from("daily_activity_logs")
            .select("id,user_id,entry_type,note,created_at")
            .in("entry_type", MY_DAY_ATTENDANCE_ENTRY_TYPES)
            .gte("created_at", startIso)
            .lte("created_at", endIso);
          visitReportsQuery = supabase
            .from("daily_activity_logs")
            .select("user_id,note,created_at")
            .eq("entry_type", "VISIT_REPORT")
            .gte("created_at", visitReportsSinceIso())
            .order("created_at", { ascending: false })
            .limit(MY_DAY_VISIT_REPORT_LIMIT);
          if (!scope.hasAllAccess) {
            // Always include the signed-in user (same as attendance logs). Scope
            // visibleUserIds alone can be empty/stale on a cached sales-scope.
            logsQuery = logsQuery.in("user_id", logUserIds);
            visitReportsQuery = visitReportsQuery.in("user_id", logUserIds);
          }
        }

        const [
          salesmanProfilesRes,
          newProspectsRes,
          scheduledProspectsRes,
          logsRes,
          visitReportsRes,
        ] = await Promise.all([
          salesmanProfilesQuery,
          newProspectsQuery,
          scheduledProspectsQuery,
          logsQuery,
          visitReportsQuery,
        ]);

        if (!salesmanProfilesRes.error) {
          (salesmanProfilesRes.data || []).forEach((profileRow) => {
            const code = String(profileRow.salesman_code || "").trim().toUpperCase();
            const name = String(profileRow.salesman_name || "").trim();
            if (code) salesmanNameByCode.set(code, name);
          });
        }

        let loadedProspectScheduleRows = [];
        let newProspectsCount = 0;
        if (prospectsCheck.available) {
          if (!newProspectsRes.error) {
            newProspectsCount = (newProspectsRes.data || []).length;
          }
          if (!scheduledProspectsRes.error) {
            loadedProspectScheduleRows = buildProspectScheduleRows(scheduledProspectsRes.data).map((row) => {
              const salesmanCode = String(row.salesman_code || "").trim().toUpperCase();
              return {
                ...row,
                salesman_name: salesmanNameByCode.get(salesmanCode) || salesmanCode,
                // Do not invent Scheduled by from the assigned salesman — that
                // collides with visit-status rows that know the real scheduler.
                scheduled_by_name: "",
                scheduled_at: null,
              };
            });
            setProspectScheduleRows(loadedProspectScheduleRows);
          }
        } else {
          setProspectScheduleRows([]);
        }

        if (!logsRes.error) {
          setTodayLogs((logsRes.data || []).filter((row) => isGpsLog(row.entry_type)));
        } else {
          setTodayLogs([]);
        }
        setAttendanceLogsReady(true);

        const visibleTodayOrders = (todayOrdersRes.data || []).filter((row) => {
          if (scope.hasAllAccess) return true;
          return (
            scope.visibleUserIds.includes(row.created_by) ||
            scope.visibleSalesmanCodes.includes(String(row.salesman_code || "").trim().toUpperCase())
          );
        });

        const todayOrderCustomers = new Set(
          visibleTodayOrders
            .map((row) => String(row.customer_code || "").trim().toUpperCase())
            .filter(Boolean)
        );

        const todayCustomers = new Set(
          (todaySalesRes.data || [])
            .map((row) => String(row.customer_code || "").trim().toUpperCase())
            .filter(Boolean)
        );
        todayOrderCustomers.forEach((customerCode) => todayCustomers.add(customerCode));
        const productiveCustomers = new Set(
          (todaySalesRes.data || [])
            .filter((row) => Number(row.sales_amount || 0) > 0)
            .map((row) => String(row.customer_code || "").trim().toUpperCase())
            .filter(Boolean)
        );

        const latestVisitByCustomer = new Map();
        const nextVisitByCustomer = new Map();
        const scheduleMetaByCustomer = new Map();

        // Service-role schedules from /api/my-day/visit-schedules (and optional
        // fields on visible customers). Browser RLS blocks salesmen from reading
        // system_settings directly, and the heavy customers refresh can time out.
        seedScheduleMapsFromLatestReports(
          latestVisitByCustomer,
          nextVisitByCustomer,
          scheduleMetaByCustomer,
          [
            ...(visitSchedules || []),
            ...scopedCustomerRows,
            ...(openProspectCustomers || []),
          ],
          getSortTimestamp,
        );

        if (logsCheck.available) {
          if (visitReportsRes.error) {
            nextWarnings.push("Visit activity logs could not be refreshed. Showing saved next-visit schedules.");
            setWarnings(nextWarnings);
          } else {
            (visitReportsRes.data || []).forEach((row) => {
              applyLatestVisitFromLogRow(
                latestVisitByCustomer,
                nextVisitByCustomer,
                row,
                getSortTimestamp,
                scheduleMetaByCustomer,
              );
            });
          }
        }

        const schedulerNameByUserId = new Map();
        const schedulerUserIds = [...new Set(
          [...scheduleMetaByCustomer.values()]
            .map((meta) => String(meta?.scheduled_by_user_id || "").trim())
            .filter(Boolean),
        )];
        if (schedulerUserIds.length > 0) {
          const { data: schedulerProfiles, error: schedulerProfilesError } = await supabase
            .from("profiles")
            .select("id,role,salesman_code,salesman_name,email")
            .in("id", schedulerUserIds);
          if (!schedulerProfilesError) {
            (schedulerProfiles || []).forEach((profileRow) => {
              const id = String(profileRow.id || "").trim();
              if (!id) return;
              schedulerNameByUserId.set(id, formatCollectionUserDisplayName(profileRow));
            });
          }
        }

        latestVisitByCustomer.forEach((visitAt, customerCode) => {
          const ts = Date.parse(visitAt);
          if (!Number.isFinite(ts)) return;
          if (getKsaDateString(new Date(ts)) === getTodayDateKey()) {
            todayCustomers.add(customerCode);
          }
        });

        const overdueRows = scopedCustomerRows.filter((row) => daysBetween(visitLastInvoiceDate(row)) > 21);
        const followUpRows = scopedCustomerRows.filter((row) => daysBetween(visitLastInvoiceDate(row)) > 10);

        const visiblePendingOrders = (pendingOrdersRes.data || []).filter((row) => {
          if (scope.hasAllAccess) return true;
          return scope.visibleUserIds.includes(row.created_by) || scope.visibleSalesmanCodes.includes(String(row.salesman_code || "").trim().toUpperCase());
        });

        const visibleSubmittedOrders = (submittedTodayRes.data || []).filter((row) => {
          if (scope.hasAllAccess) return true;
          return scope.visibleUserIds.includes(row.created_by) || scope.visibleSalesmanCodes.includes(String(row.salesman_code || "").trim().toUpperCase());
        });

        function mapVisitStatusRow(row) {
          const customerCode = String(row.customer_code || "").trim().toUpperCase();
          const salesmanCode = String(row.current_salesman_code || row.salesman_code || "").trim().toUpperCase();
          const scheduleMeta = scheduleMetaByCustomer.get(customerCode) || null;
          const scheduledByUserId = String(scheduleMeta?.scheduled_by_user_id || "").trim();
          return withVisitLastInvoice({
            customer_code: row.customer_code,
            customer_name: row.customer_name,
            city: row.city,
            area: row.area,
            salesman_code: salesmanCode,
            salesman_name: salesmanNameByCode.get(salesmanCode) || salesmanCode,
            last_invoice_date: row.latest_transaction_date || null,
            latest_transaction_date: row.latest_transaction_date || null,
            mobile: row.mobile || "",
            last_visit_date: row.latest_near_visit_date || null,
            days_since_last_visit: daysSinceKsaDate(row.latest_near_visit_date),
            next_visit_at: activeScheduledVisitDate(
              nextVisitByCustomer.get(customerCode),
              latestVisitByCustomer.get(customerCode),
            ) || null,
            scheduled_by_user_id: scheduledByUserId || null,
            scheduled_by_name: scheduledByUserId
              ? (schedulerNameByUserId.get(scheduledByUserId) || scheduledByUserId)
              : "",
            scheduled_at: scheduleMeta?.scheduled_at || null,
            recent_sales_value: Number(row.recent_sales_value || 0),
            average_monthly_purchase: Number(row.average_monthly_purchase || 0),
            highest_monthly_sales: Number(row.highest_monthly_sales || 0),
            outstanding_0_30: Number(row.outstanding_0_30 || 0),
            outstanding_30_60: Number(row.outstanding_30_60 || 0),
            outstanding_61_90: Number(row.outstanding_61_90 || 0),
            outstanding_above_90: Number(row.outstanding_above_90 || 0),
            avg_days_to_pay: row.avg_days_to_pay ?? row.avgDaysToPay ?? null,
            avg_days_to_pay_6m: row.avg_days_to_pay_6m ?? row.avgDaysToPay6m ?? null,
            latitude: row.latitude,
            longitude: row.longitude,
            status: todayCustomers.has(customerCode) ? "Visited" : "Planned",
            is_prospect: Boolean(row.is_prospect),
          });
        }

        const customerVisitRows = removeDuplicateNameCodeCustomers(
          scopedCustomerRows.filter(isVisitStatusCustomer),
        ).map(mapVisitStatusRow);
        const seenVisitCodes = new Set(
          customerVisitRows.map((row) => String(row.customer_code || "").trim().toUpperCase()).filter(Boolean)
        );
        const prospectVisitRows = (openProspectCustomers || [])
          .filter((row) => {
            const code = String(row.customer_code || "").trim().toUpperCase();
            return code && !seenVisitCodes.has(code);
          })
          .map(mapVisitStatusRow);
        let nextVisitStatusRows = [...prospectVisitRows, ...customerVisitRows];
        // Never overwrite a known book with an empty refresh (field wipe).
        if (nextVisitStatusRows.length === 0 && cachedVisitRows.length > 0) {
          nextVisitStatusRows = cachedVisitRows;
          if (!visibilityResult?.warning) {
            nextWarnings.push(
              "Kept saved customers after a refresh returned empty. Pull to refresh again when the network is stable.",
            );
            setWarnings(nextWarnings);
          }
        }

        const nextInactiveCustomers = inactiveCustomerRows.length > 0
          ? inactiveCustomerRows.map((row) => {
            const lastInvoiceDate = visitLastInvoiceDate(row);
            return {
              customer_code: row.customer_code,
              customer_name: row.customer_name,
              city: row.city,
              area: row.area,
              salesman_code: String(row.current_salesman_code || row.salesman_code || "").trim().toUpperCase(),
              salesman_name: salesmanNameByCode.get(String(row.current_salesman_code || row.salesman_code || "").trim().toUpperCase()) || String(row.current_salesman_code || row.salesman_code || "").trim().toUpperCase(),
              last_invoice_date: lastInvoiceDate,
              days_since_last_invoice: daysBetweenNullable(lastInvoiceDate),
              inactive_marked_at: row.inactive_marked_at || null,
            };
          })
          : (cachedInactiveRows.length > 0 ? cachedInactiveRows : []);

        const freshRouteRows = (routeRes.data || []).filter(isVisitStatusCustomer);
        const nextRouteRows = freshRouteRows.length > 0
          ? freshRouteRows
          : (cachedRouteRows.length > 0
            ? cachedRouteRows
            : nextVisitStatusRows.slice(0, 20).map((row) => ({
              customer_code: row.customer_code,
              customer_name: row.customer_name,
              city: row.city,
              area: row.area,
              latest_transaction_date: row.latest_transaction_date || row.last_invoice_date || null,
              is_active: row.is_active !== false,
            })));

        setVisitStatusRows(nextVisitStatusRows);
        setInactiveCustomers(nextInactiveCustomers);
        setRouteRows(nextRouteRows);

        const nextSummary = {
          visitsToday: todayCustomers.size,
          followUps: followUpRows.length,
          pendingOrders: visiblePendingOrders.length,
          overdueVisits: overdueRows.length,
          newCustomersAssigned: newProspectsCount,
          completedVisits: productiveCustomers.size,
        };
        // If we kept a non-empty book from cache, also keep prior summary totals
        // that depend on that book instead of writing zeros over them.
        const summaryToStore = nextVisitStatusRows.length > 0
          && customerVisitRows.length === 0
          && cachedSnapshot?.summary
          ? {
            ...cachedSnapshot.summary,
            pendingOrders: visiblePendingOrders.length,
            newCustomersAssigned: newProspectsCount,
          }
          : nextSummary;
        setSummary(summaryToStore);

        void writeMyDaySnapshot(session.user.id, today, {
          summary: summaryToStore,
          routeRows: nextRouteRows,
          visitStatusRows: nextVisitStatusRows,
          inactiveCustomers: nextInactiveCustomers,
          prospectScheduleRows: loadedProspectScheduleRows,
        });
      } catch (err) {
        setError(err.message || "Unable to load My Day planner.");
      } finally {
        setAttendanceLogsReady(true);
        setRefreshing(false);
        setLoading(false);
      }
    }

    load();
  }, [today]);

  async function captureLocation() {
    try {
      return await requireGpsLocation({ role: access.role });
    } catch (error) {
      const message = String(error?.message || "");
      if (message.includes("GPS is required") || message.includes("UNSUPPORTED")) {
        throw new Error("Unable to read GPS location.");
      }
      throw error instanceof Error ? error : new Error("Unable to read GPS location.");
    }
  }

  async function promptCustomerGpsIfFar(customer, location, accessToken) {
    if (!location || !accessToken || !customer?.customer_code) return false;
    let askedUser = false;
    try {
      const choice = await maybePromptCustomerLocationUpdate({
        customerCode: customer.customer_code,
        customerName: customer.customer_name,
        entryLocation: location,
        accessToken,
        language,
        customer,
        skipReverseGeocode: true,
        promptChoice: async (promptDetails) => {
          askedUser = true;
          if (promptDetails?.reportOnlyBlocked) {
            await showPopup({
              title: t("locationReportOnlyTitle"),
              message: promptDetails.message,
              variant: "warning",
              choices: [{ id: "ok", label: t("locationReportOnlyOk") }],
            });
            return CUSTOMER_LOCATION_UPDATE_REPORT_ONLY;
          }
          const choice = await showPopup({
            title: t("locationUpdateTitle"),
            message: promptDetails.message,
            variant: "warning",
            choices: [
              { id: "yes", label: t("yes") },
              { id: "no", label: t("no") },
            ],
          });
          return choice === "yes" ? CUSTOMER_LOCATION_UPDATE_UPDATE : CUSTOMER_LOCATION_UPDATE_SKIP;
        },
      });
      return askedUser && choice === CUSTOMER_LOCATION_UPDATE_UPDATE;
    } catch (locationError) {
      console.warn("Customer location update skipped", locationError);
      return false;
    }
  }

  function presentVisitWhatsappSummary(summary, { saved = true, errorMessage = "" } = {}) {
    const text = String(summary || "").trim();
    if (!text) return;
    void copyTextToClipboard(text);
    showPopup({
      message: errorMessage || t("visitSaved"),
      variant: saved ? "success" : "error",
      whatsappText: text,
      autoShareWhatsapp: true,
    });
  }

  async function addLog(entryType) {
    if (!logsEnabled) {
      setError("Daily activity logs are disabled until the daily_activity_logs table is available.");
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        throw new Error("Please login again.");
      }

      const location = await captureLocation();
      if (
        (entryType === "MORNING_ATTENDANCE" || entryType === "END_OF_DAY")
        && isAtHomeDeskLocation(location, {
          latitude: profile?.home_latitude,
          longitude: profile?.home_longitude,
        })
      ) {
        throw new Error(t("homeAttendanceBlocked"));
      }
      const platform = await resolveGpsCapturePlatform();

      const payload = {
        user_id: session.user.id,
        entry_type: entryType,
        note: buildGpsActivityNote(entryType, location, {
          note: entryType === "NOTE" ? note || null : null,
          platform,
        }),
      };

      let insertedFresh = true;
      if (entryType === "MORNING_ATTENDANCE") {
        const result = await insertMorningAttendanceOnce(supabase, session.user.id, payload.note);
        insertedFresh = !result.alreadyExists;
      } else {
        const { error: insertError } = await supabase.from("daily_activity_logs").insert(payload);
        if (insertError) throw insertError;
      }

      if (insertedFresh) {
        queueTransactionAlert(session.access_token, {
          transactionType: entryType,
          referenceKey: `activity:${session.user.id}:${entryType}:${payload.note}`,
        });

        const optimisticRow = {
          id: `local-${Date.now()}`,
          user_id: session.user.id,
          entry_type: entryType,
          note: payload.note,
          created_at: new Date().toISOString(),
        };
        setTodayLogs((current) => [optimisticRow, ...current]);
      }
      setCurrentUserId(session.user.id);

      setMessage(entryType === "NOTE"
        ? (location ? "Note saved with GPS." : "Note saved.")
        : (insertedFresh
          ? (location ? `${entryType} logged with GPS.` : `${entryType} logged.`)
          : "Morning attendance is already logged for today."));

      if (entryType === "MORNING_ATTENDANCE") {
        notifyMorningAttendanceComplete();
      } else if (["LUNCH_BREAK_OUT", "LUNCH_BREAK_IN", "END_OF_DAY"].includes(entryType)) {
        notifyWorkdayTimesUpdated();
      }
      if (entryType === "NOTE") setNote("");

      const { startIso, endIso } = todayAttendanceBounds();
      const { data: logs, error: logsError } = await supabase
        .from("daily_activity_logs")
        .select("id,user_id,entry_type,note,created_at")
        .eq("user_id", session.user.id)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false });

      if (logsError) throw logsError;
      const rows = (logs || []).filter((row) => isGpsLog(row.entry_type));
      if (rows.length) {
        setTodayLogs((current) => {
          const others = current.filter((row) => row.user_id && row.user_id !== session.user.id);
          return [...rows, ...others];
        });
      }
    } catch (err) {
      setError(err.message || "Unable to save activity log.");
    }
  }

  async function handleAttendanceAction(entryType) {
    if (entryType === "MORNING_ATTENDANCE" && morningAttendanceComplete) return;
    if (entryType === "LUNCH_BREAK_OUT" && lunchOutComplete) return;
    if (entryType === "LUNCH_BREAK_IN" && (lunchInComplete || !lunchOutComplete)) return;

    setAttendanceBusy(entryType);
    setError("");
    setMessage("");

    try {
      await addLog(entryType);
    } catch (err) {
      setError(err.message || "Unable to save attendance action.");
    } finally {
      setAttendanceBusy("");
    }
  }

  async function openVisitReport(customer, { forceOpen = false } = {}) {
    const nextCode = !forceOpen && activeVisitCustomerCode === customer.customer_code ? "" : customer.customer_code;
    setActiveVisitCustomerCode(nextCode);

    if (!nextCode) {
      setVisitItemsLoading(false);
      setVisitForm({
        outcome: "COME_BACK_LATER",
        nextVisitAt: "",
        note: "",
        customerMobile: "",
        stockChecks: [],
      });
      return;
    }

    setVisitItemsLoading(true);
    setVisitForm({
      outcome: "COME_BACK_LATER",
      nextVisitAt: nextVisitDateInputValue(customer?.next_visit_at),
      note: "",
      customerMobile: customer?.mobile || "",
      stockChecks: [],
    });

    // Warm avg days while the salesman fills the form so WhatsApp can use a
    // local value at save time without blocking the offline-first save path.
    void (async () => {
      const codeKey = String(customer?.customer_code || "").trim().toUpperCase();
      if (!codeKey || resolveLocalAvgDaysToPay(customer)) return;
      try {
        const supabaseClient = getSupabaseClient();
        if (!supabaseClient) return;
        const {
          data: { session },
        } = await supabaseClient.auth.getSession();
        if (!session?.access_token) return;
        const existingPromise = avgDaysPrefetchByCodeRef.current.get(codeKey);
        const promise = existingPromise || prefetchCustomerAvgDaysForVisit({
          accessToken: session.access_token,
          customerCode: customer.customer_code,
          customerName: customer.customer_name || "",
          scope: accessScope,
        });
        if (!existingPromise) {
          avgDaysPrefetchByCodeRef.current.set(codeKey, promise);
        }
        try {
          const avgDays = await promise;
          if (!avgDays) return;
          avgDaysResolvedByCodeRef.current.set(codeKey, avgDays);
          setVisitStatusRows((current) => current.map((row) => {
            if (String(row.customer_code || "").trim().toUpperCase() !== codeKey) return row;
            return {
              ...row,
              avg_days_to_pay: avgDays.avgDaysToPay ?? row.avg_days_to_pay ?? null,
              avg_days_to_pay_6m: avgDays.avgDaysToPay6m ?? row.avg_days_to_pay_6m ?? null,
            };
          }));
        } finally {
          if (avgDaysPrefetchByCodeRef.current.get(codeKey) === promise) {
            avgDaysPrefetchByCodeRef.current.delete(codeKey);
          }
        }
      } catch {
        // Avg days is optional for the visit save itself.
      }
    })();

    try {
      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error("Supabase is not configured.");
      }

      let itemsQuery = supabase
        .from("active_sales")
        .select("item_code,item_name,transaction_date,salesman_code")
        .eq("customer_code", customer.customer_code)
        .order("transaction_date", { ascending: false })
        .limit(400);

      if (!accessScope?.hasAllAccess) {
        itemsQuery = itemsQuery.in("salesman_code", accessScope?.visibleSalesmanCodes || []);
      }

      const { data, error: itemsError } = await itemsQuery;
      if (itemsError) throw itemsError;

      let uniqueItems = buildUniqueStockChecks(data || []);

      if (uniqueItems.length === 0) {
        let ordersQuery = supabase
          .from("sales_orders")
          .select("id,salesman_code,created_at")
          .eq("customer_code", customer.customer_code)
          .order("created_at", { ascending: false })
          .limit(100);

        if (!accessScope?.hasAllAccess) {
          ordersQuery = ordersQuery.in("salesman_code", accessScope?.visibleSalesmanCodes || []);
        }

        const { data: orderRows, error: ordersError } = await ordersQuery;
        if (ordersError) throw ordersError;

        const orderIds = (orderRows || []).map((row) => row.id).filter(Boolean);
        if (orderIds.length > 0) {
          const { data: orderItemRows, error: orderItemsError } = await supabase
            .from("sales_order_items")
            .select("order_id,item_code,item_name,created_at")
            .in("order_id", orderIds)
            .order("created_at", { ascending: false });

          if (orderItemsError) throw orderItemsError;
          uniqueItems = buildUniqueStockChecks(orderItemRows || []);
        }
      }

      setVisitForm((current) => ({
        ...current,
        stockChecks: uniqueItems.slice(0, 80),
      }));
    } catch (err) {
      setError(err.message || "Unable to load bought items for this customer.");
    } finally {
      setVisitItemsLoading(false);
    }
  }

  function setStockStatus(itemKey, status) {
    setVisitForm((current) => ({
      ...current,
      stockChecks: current.stockChecks.map((item) => {
        const key = String(item.itemCode || item.itemName).trim().toUpperCase();
        if (key !== itemKey) return item;
        return {
          ...item,
          status,
        };
      }),
    }));
  }

  async function saveVisitReport(customer) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    if (!String(visitForm.nextVisitAt || "").trim()) {
      setError(t("nextVisitRequired"));
      return;
    }
    try {
      validateNextVisitDate(visitForm.nextVisitAt, { required: true });
    } catch (validationError) {
      setError(String(validationError?.message || "").includes("past") ? t("nextVisitPast") : t("nextVisitRequired"));
      return;
    }

    const enteredMobile = visitForm.customerMobile || customer?.mobile || "";
    const requiresMobile = !isProspectCustomerCode(customer?.customer_code) && !customer?.is_prospect;
    if (requiresMobile && !customerHasMobile({ mobile: enteredMobile })) {
      setError(t("customerMobileRequired"));
      return;
    }

    setVisitSaving(true);
    setError("");
    setMessage("");

    let summaryText = "";
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        throw new Error("Please login again.");
      }

      if (requiresMobile && !customerHasMobile(customer) && session.access_token) {
        await updateCustomerMobile(session.access_token, customer.customer_code, normalizeKsaMobile(enteredMobile));
        customer.mobile = normalizeKsaMobile(enteredMobile);
      }

      const location = await captureOptionalGpsLocation({ role: access.role });
      const gpsLocationUpdateAccepted = await promptCustomerGpsIfFar(customer, location, session.access_token);
      const capturedAt = new Date().toISOString();
      // Prefer local customer data and skip the activity timeline so visit saves
      // stay as fast as offline-first collection entry on flaky mobile data.
      // Working hours still attempt a short timeline fetch so WhatsApp shows the
      // same near-stop total as Daily Visit Report, up to this visit.
      const customerCodeKey = String(customer.customer_code || "").trim().toUpperCase();
      const currentHoursEntry = buildCurrentWorkingHoursEntry({
        transactionType: "VISIT_REPORT",
        savedAt: capturedAt,
        location,
        customer,
        customerCode: customer.customer_code,
        customerGpsUpdateAccepted: gpsLocationUpdateAccepted,
      });
      const currentDayActivityEntry = buildCurrentDayActivityEntry({
        transactionType: "VISIT_REPORT",
        savedAt: capturedAt,
        customer,
        customerCode: customer.customer_code,
      });
      const [visitDistance, workingHours, dayActivity, avgDaysToPay] = await Promise.all([
        loadVisitDistanceMetrics({
          supabase,
          userId: session.user.id,
          location,
          customer,
          savedAt: capturedAt,
          skipTimeline: true,
        }),
        loadWorkingHoursTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
          currentEntry: currentHoursEntry,
        }),
        loadDayActivityTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
          currentEntry: currentDayActivityEntry,
        }),
        resolveAvgDaysForWhatsapp({
          local: customer,
          cached: customerCodeKey ? avgDaysResolvedByCodeRef.current.get(customerCodeKey) : null,
          pending: customerCodeKey ? avgDaysPrefetchByCodeRef.current.get(customerCodeKey) : null,
          timeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
          load: session.access_token && customerCodeKey
            ? () => loadCustomerAvgDaysToPay({
              accessToken: session.access_token,
              customerCode: customer.customer_code,
              customerName: customer.customer_name || "",
              scope: accessScope,
            })
            : null,
        }),
      ]);
      if (avgDaysToPay && customerCodeKey) {
        avgDaysResolvedByCodeRef.current.set(customerCodeKey, avgDaysToPay);
        setVisitStatusRows((current) => current.map((row) => {
          if (String(row.customer_code || "").trim().toUpperCase() !== customerCodeKey) return row;
          return {
            ...row,
            avg_days_to_pay: avgDaysToPay.avgDaysToPay ?? row.avg_days_to_pay ?? null,
            avg_days_to_pay_6m: avgDaysToPay.avgDaysToPay6m ?? row.avg_days_to_pay_6m ?? null,
          };
        }));
      }
      summaryText = buildFieldVisitWhatsappSummary({
        customer,
        visitForm: { ...visitForm, visitAt: capturedAt },
        salesmanName: formatCollectorDisplayName(profile || {}),
        salesmanCode: profile?.salesman_code || "",
        visitDistance,
        workingHours,
        dayActivity,
        avgDaysToPay,
        // Previous near visit (before this save). Customer row is updated after.
        lastVisitAt: customer.last_visit_date || null,
      });
      void copyTextToClipboard(summaryText);
      const platform = await resolveGpsCapturePlatform();
      const stockChecks = slimVisitStockChecks(visitForm.stockChecks);

      const saveResult = await postJsonResilient({
        url: "/api/visit-reports",
        timeoutMs: 20000,
        queueFirst: true,
        jsonBody: {
          customerCode: customer.customer_code,
          customerName: customer.customer_name,
          outcome: visitForm.outcome,
          nextVisitAt: visitForm.nextVisitAt || null,
          note: visitForm.note || null,
          stockChecks,
          capturedAt,
          location,
          platform,
          customerGpsUpdateAccepted: gpsLocationUpdateAccepted,
        },
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        metadata: {
          type: "visit_report",
          customerCode: customer.customer_code,
        },
      });

      if (!saveResult.success) {
        const apiError = String(saveResult?.error || saveResult?.message || "");
        if (apiError.toLowerCase().includes("past")) {
          throw new Error(t("nextVisitPast"));
        }
        throw new Error(apiError || "Unable to save visit report.");
      }

      queueTransactionAlert(session.access_token, {
        transactionType: "VISIT_REPORT",
        referenceKey: `visit:${customer.customer_code}:${capturedAt}`,
        customerCode: customer.customer_code,
        customerName: customer.customer_name,
        outcome: visitForm.outcome,
      });

      requestLoginFirstCustomerHintCheck();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("madiba-stale-order-block-refresh"));
      }

      setVisitStatusRows((current) =>
        current.map((row) => {
          if (row.customer_code !== customer.customer_code) return row;
          return {
            ...row,
            mobile: customer.mobile || row.mobile || "",
            last_visit_date: capturedAt,
            days_since_last_visit: 0,
            status: "Visited",
            next_visit_at: activeScheduledVisitDate(visitForm.nextVisitAt, capturedAt) || null,
            scheduled_by_user_id: session.user.id,
            scheduled_by_name: formatCollectionUserDisplayName(profile || {}) || formatCollectorDisplayName(profile || {}),
            scheduled_at: capturedAt,
          };
        })
      );
      setActiveVisitCustomerCode("");
      setVisitForm({
        outcome: "COME_BACK_LATER",
        nextVisitAt: "",
        note: "",
        customerMobile: "",
        stockChecks: [],
      });

      presentVisitWhatsappSummary(summaryText, { saved: true });
    } catch (err) {
      const message = String(err?.message || "Unable to save visit report.");
      const errorMessage = message === CUSTOMER_MOBILE_REQUIRED_ERROR || message.toLowerCase().includes("05xxxxxxxx")
        ? t("customerMobileRequired")
        : (message.toLowerCase().includes("past") ? t("nextVisitPast") : message);
      if (summaryText) {
        presentVisitWhatsappSummary(summaryText, { saved: false, errorMessage });
      } else {
        setError(errorMessage);
      }
    } finally {
      setVisitSaving(false);
    }
  }

  async function markCustomerInactive(customer) {
    const code = String(customer?.customer_code || "").trim();
    if (!code) return;

    function inactiveOutstandingReason() {
      const { total, buckets } = customerOutstandingBreakdown(customer);
      const currency = new Intl.NumberFormat(language === "ar" ? "ar-SA" : "en-SA", {
        style: "currency",
        currency: "SAR",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const bucketLabels = {
        "0-30": t("outstanding0To30"),
        "31-60": t("outstanding30To60"),
        "61-90": t("outstanding61To90"),
        ">90": t("outstandingAbove90Column"),
      };
      const details = [];

      if (total > 0) {
        details.push(`${t("totalOutstanding")}: ${currency.format(total)}`);
      }
      if (buckets.length > 0) {
        details.push(buckets
          .map((bucket) => `${bucketLabels[bucket.key] || bucket.key}: ${currency.format(bucket.amount)}`)
          .join(", "));
      }

      return [t("inactiveBlockedOutstanding"), ...details].join(" ");
    }

    if (customerHasOutstandingBalance(customer)) {
      setError(inactiveOutstandingReason());
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    setInactiveCustomerCode(code);
    setError("");
    setMessage("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Please login again.");
      }

      const location = await captureLocation();
      await promptCustomerGpsIfFar(customer, location, session.access_token);
      const platform = await resolveGpsCapturePlatform();

      const saveResult = await sendJsonResilient({
        url: "/api/visit-reports",
        method: "PATCH",
        queueFirst: true,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        jsonBody: { customerCode: code, isActive: false, location, platform },
        metadata: {
          type: "customer_inactive",
          customerCode: code,
        },
      });
      if (!saveResult.success) {
        const apiError = String(saveResult?.error || saveResult?.message || "");
        throw new Error(
          apiError === CUSTOMER_INACTIVE_WITH_OUTSTANDING_ERROR
            ? inactiveOutstandingReason()
            : (apiError || "Unable to mark customer inactive."),
        );
      }

      setVisitStatusRows((current) => current.filter((row) => row.customer_code !== code));
      setRouteRows((current) => current.filter((row) => row.customer_code !== code));
      setInactiveCustomers((current) => [
        {
          customer_code: customer.customer_code,
          customer_name: customer.customer_name,
          city: customer.city,
          area: customer.area,
          salesman_code: customer.salesman_code,
          salesman_name: customer.salesman_name,
          last_invoice_date: customer.last_invoice_date || null,
          days_since_last_invoice: customer.days_since_last_invoice,
          inactive_marked_at: new Date().toISOString(),
        },
        ...current.filter((row) => row.customer_code !== code),
      ]);
      if (activeVisitCustomerCode === code) {
        setActiveVisitCustomerCode("");
      }
      setMessage(t("inactiveSaved"));
    } catch (err) {
      setError(err.message || "Unable to mark customer inactive.");
    } finally {
      setInactiveCustomerCode("");
    }
  }

  async function forecloseLead(customer) {
    const code = String(customer?.customer_code || "").trim();
    if (!code || !(customer?.is_prospect || isProspectCustomerCode(code))) return;

    if (typeof window !== "undefined" && !window.confirm(t("forecloseLeadConfirm"))) {
      return;
    }

    const prospectId = parseProspectIdFromCustomerCode(code);
    const offlineId = String(customer?.offline_id || parseOfflineProspectIdFromCustomerCode(code) || "").trim();
    if (!prospectId && !offlineId) {
      setError("Unable to identify this prospect.");
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    setForeclosingLeadCode(code);
    setError("");
    setMessage("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Please login again.");
      }

      const saveResult = await sendJsonResilient({
        url: "/api/prospects",
        method: "PATCH",
        queueFirst: true,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        jsonBody: {
          action: "foreclose",
          id: prospectId || undefined,
          offline_id: offlineId || undefined,
          remarks: `Foreclosed from My Day on ${new Date().toISOString().slice(0, 10)}`,
        },
        metadata: {
          type: "prospect_foreclose",
          customerCode: code,
          offlineId: offlineId || "",
        },
      });
      if (!saveResult.success) {
        throw new Error(saveResult.message || "Unable to foreclose this lead.");
      }

      await markLocalProspectRejected({
        id: saveResult.payload?.data?.id || prospectId || undefined,
        offline_id: offlineId || undefined,
      }).catch(() => null);

      const codeUpper = code.toUpperCase();
      setVisitStatusRows((current) => current.filter((row) => String(row.customer_code || "").trim().toUpperCase() !== codeUpper));
      setRouteRows((current) => current.filter((row) => String(row.customer_code || "").trim().toUpperCase() !== codeUpper));
      setProspectScheduleRows((current) => current.filter((row) => String(row.customer_code || "").trim().toUpperCase() !== codeUpper));
      if (activeVisitCustomerCode === code) {
        setActiveVisitCustomerCode("");
      }
      setMessage(t("leadForeclosed"));
    } catch (err) {
      setError(err.message || "Unable to foreclose this lead.");
    } finally {
      setForeclosingLeadCode("");
    }
  }

  async function markCustomerActive(customer) {
    const code = String(customer?.customer_code || "").trim();
    if (!code) return;
    const normalizedCode = code.toUpperCase();

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    setInactiveCustomerCode(code);
    setError("");
    setMessage("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Please login again.");
      }

      const location = await captureLocation();
      await promptCustomerGpsIfFar(customer, location, session.access_token);
      const platform = await resolveGpsCapturePlatform();

      const saveResult = await sendJsonResilient({
        url: "/api/visit-reports",
        method: "PATCH",
        queueFirst: true,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        jsonBody: { customerCode: code, isActive: true, location, platform },
        metadata: {
          type: "customer_active",
          customerCode: code,
        },
      });
      if (!saveResult.success) {
        throw new Error(saveResult.message || "Unable to mark customer active.");
      }

      if (accessScope) {
        await invalidateVisibleCustomersCache(accessScope);
      }

      const visibilityPayload = await loadVisibleCustomers(session.access_token, accessScope || await fetchSalesScope());
      const activatedRow = (visibilityPayload.customers || []).find(
        (entry) => String(entry.customer_code || "").trim().toUpperCase() === normalizedCode
      );

      if (activatedRow) {
        const nextVisitStatusRow = withVisitLastInvoice({
          customer_code: activatedRow.customer_code,
          customer_name: activatedRow.customer_name,
          city: activatedRow.city,
          area: activatedRow.area,
          salesman_code: String(activatedRow.current_salesman_code || "").trim().toUpperCase(),
          salesman_name: String(customer.salesman_name || activatedRow.current_salesman_code || "").trim().toUpperCase(),
          last_invoice_date: activatedRow.latest_transaction_date || null,
          latest_transaction_date: activatedRow.latest_transaction_date || null,
          last_visit_date: null,
          days_since_last_visit: null,
          next_visit_at: null,
          recent_sales_value: Number(activatedRow.recent_sales_value || 0),
          outstanding_0_30: Number(activatedRow.outstanding_0_30 || 0),
          outstanding_30_60: Number(activatedRow.outstanding_30_60 || 0),
          outstanding_61_90: Number(activatedRow.outstanding_61_90 || 0),
          outstanding_above_90: Number(activatedRow.outstanding_above_90 || 0),
          latitude: activatedRow.latitude,
          longitude: activatedRow.longitude,
          status: "Planned",
        });

        setVisitStatusRows((current) => {
          const filtered = current.filter(
            (row) => String(row.customer_code || "").trim().toUpperCase() !== normalizedCode
          );
          return [...filtered, nextVisitStatusRow];
        });

        setRouteRows((current) => {
          const nextRouteRow = {
            customer_code: activatedRow.customer_code,
            customer_name: activatedRow.customer_name,
            city: activatedRow.city,
            area: activatedRow.area,
            latest_transaction_date: activatedRow.latest_transaction_date || null,
            is_active: true,
          };
          const filtered = current.filter(
            (row) => String(row.customer_code || "").trim().toUpperCase() !== normalizedCode
          );
          return [...filtered, nextRouteRow];
        });
      }

      setInactiveCustomers((current) => current.filter((row) => row.customer_code !== code));
      setMessage(t("activeSaved"));
    } catch (err) {
      setError(err.message || "Unable to mark customer active.");
    } finally {
      setInactiveCustomerCode("");
    }
  }

  function toggleVisitNoteDictation() {
    if (dictationActive) {
      speechRecognitionRef.current?.stop?.();
      return;
    }

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = language === "ar" ? "ar-SA" : "en-US";
    recognition.interimResults = false;
    recognition.continuous = true;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .slice(event.resultIndex)
        .map((result) => result[0]?.transcript || "")
        .join(" ")
        .trim();
      if (!transcript) return;
      setVisitForm((current) => ({
        ...current,
        note: [current.note.trim(), transcript].filter(Boolean).join(" "),
      }));
    };
    recognition.onend = () => setDictationActive(false);
    recognition.onerror = (event) => {
      setDictationActive(false);
      if (event?.error !== "aborted") {
        setError("Voice dictation could not start. Check microphone permission and try again.");
      }
    };
    speechRecognitionRef.current = recognition;
    recognition.start();
    setDictationActive(true);
  }

  const routeSummary = useMemo(() => {
    const map = new Map();
    routeRows.forEach((row) => {
      const key = row.city || "Unknown";
      map.set(key, (map.get(key) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [routeRows]);

  const attendanceHours = useMemo(() => {
    const ownLogs = (todayLogs || []).filter((row) => {
      if (!profile?.id) return true;
      return !row?.user_id || row.user_id === profile.id;
    });

    const attendanceRows = ownLogs
      .filter((row) => ["MORNING_ATTENDANCE", "LUNCH_BREAK_OUT", "LUNCH_BREAK_IN", "END_OF_DAY"].includes(row.entry_type))
      .map((row) => ({ ...row, captured_ts: readCapturedAt(row) }))
      .filter((row) => row.captured_ts > 0)
      .sort((a, b) => a.captured_ts - b.captured_ts);

    let morningTs = 0;
    let lunchOutTs = 0;
    let lunchInTs = 0;
    let endTs = 0;

    attendanceRows.forEach((row) => {
      if (row.entry_type === "MORNING_ATTENDANCE" && !morningTs) {
        morningTs = row.captured_ts;
        return;
      }
      if (row.entry_type === "LUNCH_BREAK_OUT" && morningTs && !lunchOutTs && row.captured_ts >= morningTs) {
        lunchOutTs = row.captured_ts;
        return;
      }
      if (row.entry_type === "LUNCH_BREAK_IN" && lunchOutTs && !lunchInTs && row.captured_ts >= lunchOutTs) {
        lunchInTs = row.captured_ts;
        return;
      }
      if (row.entry_type === "END_OF_DAY" && lunchInTs && !endTs && row.captured_ts >= lunchInTs) {
        endTs = row.captured_ts;
      }
    });

    const firstHalfMs = morningTs && lunchOutTs ? lunchOutTs - morningTs : 0;
    const secondHalfMs = lunchInTs && endTs ? endTs - lunchInTs : 0;

    return {
      firstHalfLabel: formatDurationFromMs(firstHalfMs),
      secondHalfLabel: formatDurationFromMs(secondHalfMs),
      totalLabel: formatDurationFromMs(firstHalfMs + secondHalfMs),
      hasCompleteLog: Boolean(firstHalfMs > 0 || secondHalfMs > 0),
    };
  }, [todayLogs, profile?.id]);

  const visitStatusSalesmanOptions = useMemo(
    () => {
      const teamNames = new Set(
        (accessScope?.reportingTeamMembers || [])
          .map((member) => String(member?.salesman_name || member?.salesman_code || "").trim())
          .filter(Boolean),
      );
      const limitToTeam = Boolean(accessScope) && !accessScope?.hasAllAccess;
      return [...new Set(
        visitStatusRows
          .map((row) => String(row.salesman_name || "").trim() || "__UNASSIGNED__")
          .filter((name) => name && (!limitToTeam || teamNames.has(name) || name === "__UNASSIGNED__"))
      )].sort((a, b) => a.localeCompare(b));
    },
    [accessScope, visitStatusRows]
  );

  function toggleVisitStatusSalesman(salesmanName) {
    setSelectedVisitStatusSalesmen((current) => {
      if (current.includes(salesmanName)) {
        return current.filter((entry) => entry !== salesmanName);
      }
      return [...current, salesmanName];
    });
  }

  const {
    suggestions: nearestCustomerSuggestions,
    loading: nearestCustomersLoading,
    locationUnavailable: nearestCustomersUnavailable,
    refresh: refreshNearestCustomers,
  } = useNearestCustomerSuggestions(visitStatusRows, {
    enabled: visitOnlyMode && workdayUnlocked,
  });

  const searchableVisitStatusRows = useMemo(() => {
    if (!String(visitStatusSearch || "").trim()) return visitStatusRows;

    const seen = new Set(visitStatusRows.map((row) => String(row.customer_code || "").trim().toUpperCase()));
    const inactiveMatches = (inactiveCustomers || [])
      .filter((row) => {
        const code = String(row.customer_code || "").trim().toUpperCase();
        return code && !seen.has(code);
      })
      .map((row) => visitRowFromCustomerRecord(row));

    return [...visitStatusRows, ...inactiveMatches.filter(Boolean)];
  }, [visitStatusRows, inactiveCustomers, visitStatusSearch]);

  const rankedVisitStatusRows = useMemo(() => {
    const customerFiltered = filterAndRankVisitCustomers(searchableVisitStatusRows, visitStatusSearch, {
      nearestCodes: nearestCustomerSuggestions.map((row) => row.customer_code),
    });
    if (selectedVisitStatusSalesmen.length === 0) return customerFiltered;

    return customerFiltered.filter((row) =>
      selectedVisitStatusSalesmen.includes(String(row.salesman_name || "").trim() || "__UNASSIGNED__")
    );
  }, [searchableVisitStatusRows, visitStatusSearch, selectedVisitStatusSalesmen, nearestCustomerSuggestions]);

  useEffect(() => {
    if (!looksLikeCustomerCodeSearch(visitStatusSearch)) return undefined;
    if (filterAndRankVisitCustomers(searchableVisitStatusRows, visitStatusSearch).length > 0) return undefined;

    const query = String(visitStatusSearch || "").trim();
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || cancelled) return;

      try {
        const response = await fetch(`/api/customers/lookup?code=${encodeURIComponent(query)}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.success || !payload.customer || cancelled) return;

        const nextRow = visitRowFromCustomerRecord(payload.customer);
        if (!nextRow) return;

        setVisitStatusRows((current) => {
          const exists = filterAndRankVisitCustomers(current, query).length > 0
            || current.some((row) => String(row.customer_code || "").trim().toUpperCase() === String(nextRow.customer_code || "").trim().toUpperCase());
          return exists ? current : [...current, nextRow];
        });
      } catch {
        // Keep the empty local search result if lookup is unavailable.
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [visitStatusSearch, searchableVisitStatusRows]);

  const groupedVisitStatusRows = useMemo(() => {
    const prospects = rankedVisitStatusRows.filter((row) => (
      row.is_prospect || /^PROSPECT-/i.test(String(row.customer_code || ""))
    ));
    const rest = rankedVisitStatusRows.filter((row) => (
      !row.is_prospect && !/^PROSPECT-/i.test(String(row.customer_code || ""))
    ));
    return {
      prospects,
      ...splitVisitCustomersByOutstanding(rest),
    };
  }, [rankedVisitStatusRows]);

  function openNearestCustomer(customer) {
    const code = String(customer?.customer_code || "").trim();
    const row = findVisitRowByCode(visitStatusRows, code) || customer;
    setSelectedVisitStatusSalesmen([]);
    setVisitStatusSearch(code || String(customer?.customer_name || "").trim());
    openVisitReport(row, { forceOpen: true });
  }

  const prefilledVisitOpenedRef = useRef(false);

  useEffect(() => {
    // Deep links from Home nearest-customers (Visit without order) and attendance
    // redirects onto My Day both carry customer_code.
    if (loading || !workdayUnlocked || prefilledVisitOpenedRef.current) return;
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const code = String(params.get("customer_code") || "").trim();
    if (!code) return;

    const row = findVisitRowByCode(visitStatusRows, code);
    prefilledVisitOpenedRef.current = true;
    openNearestCustomer(row || visitRowFromSearchParams(code));
  }, [visitOnlyMode, loading, workdayUnlocked, visitStatusRows]);

  const filteredInactiveCustomers = useMemo(() => {
    const query = String(visitStatusSearch || "").trim().toLowerCase();

    return (inactiveCustomers || []).filter((row) => {
      if (selectedVisitStatusSalesmen.length > 0) {
        const salesmanName = String(row.salesman_name || "").trim() || "__UNASSIGNED__";
        if (!selectedVisitStatusSalesmen.includes(salesmanName)) return false;
      }

      if (!query) return true;
      return [row?.customer_code, row?.customer_name]
        .some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [inactiveCustomers, visitStatusSearch, selectedVisitStatusSalesmen]);

  const plannedVisitRows = useMemo(
    () =>
      mergePlannedVisitRows(
        visitStatusRows,
        prospectScheduleRows,
        // next_visit_at is already cleared when a later visit fulfills it.
        // Do not re-filter against near-visit-by-anyone (last_visit_date), which
        // can hide a still-active personal schedule from Visit Schedule.
        (row) => Boolean(String(row?.next_visit_at || row?.schedule_date || "").trim()),
      ).sort((a, b) => {
        const bySchedule = getSortTimestamp(a.next_visit_at) - getSortTimestamp(b.next_visit_at);
        if (bySchedule !== 0) return bySchedule;
        return String(a.customer_name || a.customer_code || "").localeCompare(String(b.customer_name || b.customer_code || ""));
      }),
    [visitStatusRows, prospectScheduleRows]
  );

  const visitScheduleSalesmanOptions = useMemo(
    () => {
      const teamNames = new Set(
        (accessScope?.reportingTeamMembers || [])
          .map((member) => String(member?.salesman_name || member?.salesman_code || "").trim())
          .filter(Boolean),
      );
      const limitToTeam = Boolean(accessScope) && !accessScope?.hasAllAccess;
      return [...new Set(
        plannedVisitRows
          .map((row) => visitScheduleSalesmanKey(row))
          .filter((name) => name && (!limitToTeam || teamNames.has(name)))
      )].sort((a, b) => a.localeCompare(b));
    },
    [accessScope, plannedVisitRows]
  );

  function toggleVisitScheduleSalesman(salesmanName) {
    setSelectedVisitScheduleSalesmen((current) => {
      if (current.includes(salesmanName)) {
        return current.filter((entry) => entry !== salesmanName);
      }
      return [...current, salesmanName];
    });
  }

  const filteredPlannedVisitRows = useMemo(() => {
    if (selectedVisitScheduleSalesmen.length === 0) return plannedVisitRows;

    return plannedVisitRows.filter((row) =>
      selectedVisitScheduleSalesmen.includes(visitScheduleSalesmanKey(row))
    );
  }, [plannedVisitRows, selectedVisitScheduleSalesmen]);

  const visitCalendar = useMemo(() => {
    const todayKey = getScheduleTodayKey();
    const unscheduled = [];
    const datedRows = [];

    filteredPlannedVisitRows.forEach((row) => {
      const time = getSortTimestamp(row.next_visit_at);
      if (!time) {
        unscheduled.push(row);
        return;
      }
      datedRows.push(row);
    });

    const days = groupScheduleRowsByDisplayDate(
      datedRows,
      (row) => row.schedule_date || row.next_visit_at,
      todayKey,
    ).map((group) => ({
      dateKey: group.dateKey,
      label: group.dateKey === PAST_SCHEDULE_GROUP_KEY
        ? t("pastScheduledVisits")
        : new Date(`${group.dateKey}T00:00:00`).toLocaleDateString("en-GB", {
          weekday: "short",
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
      rows: group.rows.sort((a, b) => getSortTimestamp(a.next_visit_at) - getSortTimestamp(b.next_visit_at)),
    }));

    return { days, unscheduled };
  }, [filteredPlannedVisitRows, language]);

  const activeVisitRow = useMemo(() => {
    const code = String(activeVisitCustomerCode || "").trim();
    if (!code) return null;
    return findVisitRowByCode(visitStatusRows, code)
      || findVisitRowByCode(prospectScheduleRows, code)
      || visitRowFromSearchParams(code);
  }, [activeVisitCustomerCode, visitStatusRows, prospectScheduleRows]);

  useEffect(() => {
    if ((!visitOnlyMode && !deepLinkCustomerCode) || !activeVisitCustomerCode) return undefined;
    if (typeof window === "undefined") return undefined;

    let cancelled = false;
    const delays = [0, 80, 250, 600, 1200];
    const timers = delays.map((delay) => window.setTimeout(() => {
      if (!cancelled) scrollVisitReportIntoView();
    }, delay));

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [visitOnlyMode, deepLinkCustomerCode, activeVisitCustomerCode]);

  const isAdministrator = isAdminRole(profile?.role);

  function renderVisitReportForm(row, { showClose = false } = {}) {
    if (!row) return null;
    return (
      <div id="visit-report-panel" className="moduleVisitPanel" data-entry-form="open">
        <VisitSnapshotCard
          customerName={row.customer_name || ""}
          customerCode={row.customer_code || ""}
          outstandingLabel={formatSnapshotMoney(outstandingFromMyDayRow(row))}
          overdueLabel={overdueLabelFromMyDayRow(row, language)}
          lastOrderLabel={formatLastOrderValue({
            date: row.last_invoice_date || row.latest_transaction_date || "",
            language,
          })}
          schemeLabel={formatSchemeValue(visitSchemes, language)}
          language={language}
        />
        <div className="moduleSectionHeader">
          <h2>{t("visitReport")}</h2>
          <div className="moduleInlineStack">
            <span>{row.customer_name || row.customer_code}</span>
            {showClose ? (
              <button type="button" className="moduleInlineButton" onClick={() => openVisitReport(row)}>
                {t("closeReport")}
              </button>
            ) : null}
          </div>
        </div>
        <div className="moduleFormGrid">
          <label>
            {t("visitOutcome")}
            <select className="moduleInput" value={visitForm.outcome} onChange={(event) => setVisitForm((current) => ({ ...current, outcome: event.target.value }))}>
              <option value="COME_BACK_LATER">{t("comeBackLater")}</option>
              <option value="PURCHASE_MANAGER_NOT_AVAILABLE">{t("purchaseManagerUnavailable")}</option>
              <option value="STOCKS_AVAILABLE">{t("stocksAvailable")}</option>
              <option value="ORDER_TAKEN">{t("orderTaken")}</option>
            </select>
          </label>
          <label>
            {t("nextVisit")} *
            <input
              className="moduleInput"
              type="date"
              required
              min={getTodayDateKey()}
              value={visitForm.nextVisitAt}
              onChange={(event) => {
                const value = event.target.value;
                try {
                  if (value) validateNextVisitDate(value);
                  setError("");
                  setVisitForm((current) => ({ ...current, nextVisitAt: value }));
                } catch (validationError) {
                  setVisitForm((current) => ({ ...current, nextVisitAt: "" }));
                  setError(String(validationError?.message || "").includes("past") ? t("nextVisitPast") : t("nextVisitRequired"));
                }
              }}
            />
          </label>
          {!customerHasMobile(row) && !row.is_prospect && !isProspectCustomerCode(row.customer_code) ? (
            <label>
              {t("customerMobile")} *
              <input
                className="moduleInput"
                type="tel"
                inputMode="numeric"
                placeholder="05xxxxxxxx"
                value={visitForm.customerMobile}
                onChange={(event) => setVisitForm((current) => ({ ...current, customerMobile: event.target.value }))}
              />
            </label>
          ) : null}
          <label className="moduleFieldFull">
            {t("visitNotes")}
            <textarea className="moduleTextArea" rows={3} value={visitForm.note} onChange={(event) => setVisitForm((current) => ({ ...current, note: event.target.value }))} />
            {dictationSupported && (
              <button type="button" className="moduleInlineButton" aria-pressed={dictationActive} onClick={toggleVisitNoteDictation}>
                {dictationActive ? t("stopDictation") : t("startDictation")}
              </button>
            )}
          </label>
          <div className="moduleFieldFull">
            <div className="moduleSectionHeader">
              <h2>{t("boughtItems")}</h2>
            </div>
            {visitItemsLoading && <div className="moduleLoading">{t("loadingItems")}</div>}
            {!visitItemsLoading && visitForm.stockChecks.length > 0 && (
              <ul className="moduleList">
                {visitForm.stockChecks.map((stockCheck, index) => (
                  <li key={`${stockCheck.itemName}-${index}`}>
                    <div className="moduleStockRow">
                      <strong>{stockCheck.itemName}</strong>
                      <button type="button" className={`moduleChipButton ${stockCheck.status === "AVAILABLE" ? "active" : ""}`} onClick={() => setStockStatus(String(stockCheck.itemCode || stockCheck.itemName).trim().toUpperCase(), "AVAILABLE")}>{t("available")}</button>
                      <button type="button" className={`moduleChipButton ${stockCheck.status === "NOT_AVAILABLE" ? "active" : ""}`} onClick={() => setStockStatus(String(stockCheck.itemCode || stockCheck.itemName).trim().toUpperCase(), "NOT_AVAILABLE")}>{t("notAvailable")}</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {!visitItemsLoading && visitForm.stockChecks.length === 0 && <div className="moduleHint">{t("noBoughtItems")}</div>}
          </div>
          <div className="moduleFieldFull">
            <button type="button" className="modulePrimaryButton" onClick={() => saveVisitReport(row)} disabled={visitSaving}>
              {visitSaving ? t("saving") : t("saveVisitReport")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="My Day unavailable"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to load daily planner data."
      />
    );
  }

  if (loading) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <SkeletonHandoff loading skeleton={<TableSkeleton rows={8} columns={5} />} label={t("loading")}>
            <div className="moduleLoading">{t("loading")}</div>
          </SkeletonHandoff>
        </div>
      </main>
    );
  }

  return (
    <MorningAttendanceGate requireMorningAttendance={false}>
    <main className="modulePage" dir={dir}>
      <div className="moduleShell">
        <div className="moduleHeader">
          <div>
            <p className="moduleEyebrow">MADIBA SFA</p>
            <h1>{visitOnlyMode ? t("visitWithoutOrder") : t("title")}</h1>
            <p className="moduleSubtitle">{visitOnlyMode ? t("visitWithoutOrderSubtitle") : t("subtitle")}</p>
          </div>
          <div className="moduleHeaderMeta">
            <AppLanguageSwitch language={language} setLanguage={setLanguage} />
            <Link href="/" className="moduleBackLink">{t("dashboard")}</Link>
          </div>
        </div>

        {refreshing && <div className="moduleHint">{t("cacheRefreshing")}</div>}

        {visitOnlyMode && !workdayUnlocked ? (
          <div className="moduleHint">
            {t("workdayLocked")} {" "}
            <Link href="/management/my-day" className="moduleInlineButton">{t("title")}</Link>
          </div>
        ) : null}

        {!visitOnlyMode ? (
        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{t("attendance")}</h2>
            <span>{profile?.salesman_name || profile?.salesman_code || ""}</span>
          </div>
          {!morningAttendanceComplete && (() => {
            const desk = currentUserId ? readDeskModeState(currentUserId) : null;
            if (!isDeskModeCacheFresh(desk) && !isDeskModeSignInGraceActive(desk)) return null;
            return <div className="moduleHint">{t("deskModeHint")}</div>;
          })()}
          <div className="moduleActionRow">
            {morningAttendanceComplete ? (
              <div className="moduleHint" style={{ margin: 0 }}>{t("morningAttendanceDone")}</div>
            ) : (
              <button type="button" className="modulePrimaryButton" onClick={() => handleAttendanceAction("MORNING_ATTENDANCE")} disabled={!logsEnabled || Boolean(attendanceBusy)}>
                {attendanceBusy === "MORNING_ATTENDANCE" ? t("saving") : t("morningAttendance")}
              </button>
            )}
            <button
              type="button"
              className="modulePrimaryButton"
              onClick={() => handleAttendanceAction("LUNCH_BREAK_OUT")}
              disabled={!workdayUnlocked || !logsEnabled || Boolean(attendanceBusy) || lunchOutComplete}
            >
              {attendanceBusy === "LUNCH_BREAK_OUT" ? t("saving") : lunchOutComplete ? t("lunchBreakOutDone") : t("lunchBreakOut")}
            </button>
            <button
              type="button"
              className="modulePrimaryButton"
              onClick={() => handleAttendanceAction("LUNCH_BREAK_IN")}
              disabled={!workdayUnlocked || !logsEnabled || Boolean(attendanceBusy) || !lunchOutComplete || lunchInComplete}
            >
              {attendanceBusy === "LUNCH_BREAK_IN" ? t("saving") : lunchInComplete ? t("lunchBreakInDone") : t("lunchBreakIn")}
            </button>
            <HoldToConfirmButton
              className="modulePrimaryButton"
              onConfirm={() => handleAttendanceAction("END_OF_DAY")}
              disabled={!workdayUnlocked || !logsEnabled || Boolean(attendanceBusy)}
              language={language}
            >
              {attendanceBusy === "END_OF_DAY" ? t("saving") : t("endOfDay")}
            </HoldToConfirmButton>
          </div>
          {workdayUnlocked ? (
            <>
          <div className="moduleMetricGrid" style={{ marginBottom: "10px" }}>
            <section className="moduleMetricCard"><span>{t("checkInToLunchOut")}</span><strong>{attendanceHours.firstHalfLabel}</strong></section>
            <section className="moduleMetricCard"><span>{t("lunchInToEndOfDay")}</span><strong>{attendanceHours.secondHalfLabel}</strong></section>
            <section className="moduleMetricCard"><span>{t("totalWorkedHours")}</span><strong>{attendanceHours.totalLabel}</strong></section>
          </div>
          {!attendanceHours.hasCompleteLog && <div className="moduleHint">{t("waitingAttendanceLogs")}</div>}
          <div className="moduleFilterRow">
            <input
              className="moduleInput"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("addPlannerNote")}
              disabled={!logsEnabled}
            />
            <button type="button" className="moduleInlineButton" onClick={() => handleAttendanceAction("NOTE")} disabled={!workdayUnlocked || !logsEnabled || Boolean(attendanceBusy)}>{t("saveNote")}</button>
          </div>
            </>
          ) : null}
          {isAdministrator && workdayUnlocked && (
            <ul className="moduleList">
              {todayLogs.map((row) => (
                <li key={row.id}>
                  <strong>{row.entry_type}</strong>
                  <span>{row.created_at ? formatKsaTime(row.created_at) : ""}</span>
                  {getLogPreview(row) ? <p>{getLogPreview(row)}</p> : null}
                </li>
              ))}
              {todayLogs.length === 0 && <li>{t("noLogs")}</li>}
            </ul>
          )}
        </section>
        ) : null}

        {workdayUnlocked ? (
        <>
        {(visitOnlyMode || deepLinkCustomerCode) && activeVisitRow ? (
          <section className="moduleSection">
            {renderVisitReportForm(activeVisitRow, { showClose: true })}
          </section>
        ) : null}
        <div className="moduleMetricGrid">
          <section className="moduleMetricCard"><span>{t("visitsToday")}</span><strong>{summary.visitsToday}</strong></section>
          <section className="moduleMetricCard"><span>{t("followUps")}</span><strong>{summary.followUps}</strong></section>
          <section className="moduleMetricCard"><span>{t("pendingOrders")}</span><strong>{summary.pendingOrders}</strong></section>
          <section className="moduleMetricCard"><span>{t("overdueVisits")}</span><strong>{summary.overdueVisits}</strong></section>
          <section className="moduleMetricCard"><span>{t("newCustomers")}</span><strong>{summary.newCustomersAssigned}</strong></section>
          <section className="moduleMetricCard"><span>{t("completedVisits")}</span><strong>{summary.completedVisits}</strong></section>
        </div>

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{t("routeSummary")}</h2>
          </div>
          <div className="moduleHealthGrid">
            {routeSummary.map(([city, count]) => (
              <div key={city}><span>{city}</span><strong>{count} {t("customersCount")}</strong></div>
            ))}
            {routeSummary.length === 0 && <div><span>{t("noRoutes")}</span><strong>0 {t("customersCount")}</strong></div>}
          </div>
        </section>

        <section id="visit-schedule" className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{t("visitSchedule")}</h2>
            <span>{visitCalendar.days.reduce((count, day) => count + day.rows.length, 0)} {t("plannedVisitsCount")}</span>
          </div>
          <div className="moduleHint">{t("scheduleWindowHint")}</div>
          <details style={{ marginBottom: "10px" }}>
            <summary className="moduleInlineButton" style={{ width: "fit-content", cursor: "pointer" }}>
              {selectedVisitScheduleSalesmen.length === 0
                ? `${t("searchSalesman")}: ${t("allSalesmen")}`
                : `${t("searchSalesman")}: ${selectedVisitScheduleSalesmen.length}`}
            </summary>
            <div className="moduleList" style={{ marginTop: "8px" }}>
              <label style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={selectedVisitScheduleSalesmen.length === 0}
                  onChange={() => setSelectedVisitScheduleSalesmen([])}
                />
                <span>{t("allSalesmen")}</span>
              </label>
              {visitScheduleSalesmanOptions.map((salesmanName) => (
                <label key={salesmanName} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={selectedVisitScheduleSalesmen.includes(salesmanName)}
                    onChange={() => toggleVisitScheduleSalesman(salesmanName)}
                  />
                  <span>{salesmanName === "__UNASSIGNED__" ? t("unassignedSalesman") : salesmanName}</span>
                </label>
              ))}
            </div>
          </details>
          {visitOnlyMode ? (
            <NearestCustomerSuggestions
              suggestions={nearestCustomerSuggestions}
              loading={nearestCustomersLoading}
              locationUnavailable={nearestCustomersUnavailable}
              onRefresh={refreshNearestCustomers}
              actions={(customer) =>
                buildNearestCustomerActions(
                  customer,
                  access,
                  {
                    visit: t("visitWithoutOrder"),
                    order: t("nearestNewOrder"),
                    collection: t("nearestCollection"),
                  },
                  { visit: openNearestCustomer },
                )
              }
            />
          ) : null}
          {visitCalendar.days.map((day) => (
            <details key={day.dateKey} className="moduleScheduleDay">
              <summary className="moduleScheduleDaySummary">
                <h2>{day.label}</h2>
                <span>{day.rows.length} {t("plannedVisitsCount")}</span>
              </summary>
              <ExportableTable filename={`my-day-planned-${day.dateKey}`} sheetName="Planned Visits" className="moduleTableWrap moduleScheduleTableWrap">
                <table className="moduleTable moduleScheduleTable">
                  <thead>
                    <tr>
                      <th>{t("visitWhen")}</th>
                      <th>{t("calendarTime")}</th>
                      <th>{t("scheduledBy")}</th>
                      <th>{t("scheduledOn")}</th>
                      <th>{t("customer")}</th>
                      <th>{t("cityArea")}</th>
                      <th>{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {day.rows.map((row, rowIndex) => {
                      const scheduledByLabel = visitScheduleSalesmanKey(row);
                      return (
                      <tr key={`planned-${day.dateKey}-${row.customer_code}-${scheduledByLabel}-${rowIndex}`} id={`visit-customer-${row.customer_code}`}>
                        <td data-label={t("visitWhen")}>{formatKsaDateOnly(row.schedule_date || row.next_visit_at)}</td>
                        <td data-label={t("calendarTime")}>{row.is_prospect || !/T\d{2}:\d{2}/.test(String(row.next_visit_at || "")) ? "-" : formatKsaTime(row.next_visit_at)}</td>
                        <td data-label={t("scheduledBy")}>{scheduledByLabel === "__UNASSIGNED__" ? "-" : scheduledByLabel}</td>
                        <td data-label={t("scheduledOn")}>{row.scheduled_at ? formatKsaDateTime(row.scheduled_at) : "-"}</td>
                        <td data-label={t("customer")} className="moduleScheduleCellPrimary">{row.customer_name || row.customer_code}</td>
                        <td data-label={t("cityArea")}>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                        <td data-label={t("actions")} className="moduleScheduleCellActions">
                          <div className="moduleInlineStack moduleActionStack">
                            {row.is_prospect ? (
                              <>
                                <Link
                                  href={`/management/product-catalogue?customer_code=${encodeURIComponent(row.customer_code)}&customer_name=${encodeURIComponent(row.customer_name)}&salesman_code=${encodeURIComponent(row.salesman_code)}&source=prospect`}
                                  className="moduleInlineButton moduleActionButton"
                                >
                                  {t("createOrder")}
                                </Link>
                                <GenerateOrderLinkButton
                                  customerCode={row.customer_code}
                                  customerName={row.customer_name || ""}
                                  language={language}
                                  labelKey="sendCatalogue"
                                />
                                <button
                                  type="button"
                                  className="moduleInlineButton moduleActionButton"
                                  onClick={() => forecloseLead(row)}
                                  disabled={foreclosingLeadCode === row.customer_code}
                                >
                                  {foreclosingLeadCode === row.customer_code ? t("foreclosingLead") : t("forecloseLead")}
                                </button>
                              </>
                            ) : (
                              <>
                                <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => openVisitReport(row)}>
                                  {activeVisitCustomerCode === row.customer_code ? t("closeReport") : t("visitWithoutOrder")}
                                </button>
                                <Link
                                  href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`}
                                  className="moduleInlineButton moduleActionButton"
                                >
                                  {t("openAudit")}
                                </Link>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ExportableTable>
            </details>
          ))}

          {visitCalendar.days.length === 0 && visitCalendar.unscheduled.length === 0 && (
            <div className="moduleHint">{t("noPlannedVisits")}</div>
          )}

          {visitCalendar.unscheduled.length > 0 && (
            <details className="moduleScheduleDay">
              <summary className="moduleScheduleDaySummary">
                <h2>{t("unscheduledVisits")}</h2>
                <span>{visitCalendar.unscheduled.length}</span>
              </summary>
              <ExportableTable filename="my-day-unscheduled" sheetName="Unscheduled" className="moduleTableWrap moduleScheduleTableWrap">
                <table className="moduleTable moduleScheduleTable">
                  <thead>
                    <tr>
                      <th>{t("customer")}</th>
                      <th>{t("cityArea")}</th>
                      <th>{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visitCalendar.unscheduled.map((row) => (
                      <tr key={`unscheduled-${row.customer_code}`} id={`visit-customer-${row.customer_code}`}>
                        <td data-label={t("customer")} className="moduleScheduleCellPrimary">{row.customer_name || row.customer_code}</td>
                        <td data-label={t("cityArea")}>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                        <td data-label={t("actions")} className="moduleScheduleCellActions">
                          <div className="moduleInlineStack moduleActionStack">
                            <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => openVisitReport(row)}>
                              {activeVisitCustomerCode === row.customer_code ? t("closeReport") : t("visitWithoutOrder")}
                            </button>
                            <Link
                              href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`}
                              className="moduleInlineButton moduleActionButton"
                            >
                              {t("openAudit")}
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ExportableTable>
            </details>
          )}
        </section>

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{t("visitStatus")}</h2>
            <span>{rankedVisitStatusRows.length} {t("customersCount")}</span>
          </div>
          <ExpandableSearch
            className="moduleInput"
            inputClassName="moduleInput"
            style={{ marginBottom: "10px" }}
            type="search"
            value={visitStatusSearch}
            onChange={(event) => setVisitStatusSearch(event.target.value)}
            placeholder={t("searchCustomer")}
            language={language}
          />
          <details style={{ marginBottom: "10px" }}>
            <summary className="moduleInlineButton" style={{ width: "fit-content", cursor: "pointer" }}>
              {selectedVisitStatusSalesmen.length === 0
                ? `${t("searchSalesman")}: ${t("allSalesmen")}`
                : `${t("searchSalesman")}: ${selectedVisitStatusSalesmen.length}`}
            </summary>
            <div className="moduleList" style={{ marginTop: "8px" }}>
              <label style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={selectedVisitStatusSalesmen.length === 0}
                  onChange={() => setSelectedVisitStatusSalesmen([])}
                />
                <span>{t("allSalesmen")}</span>
              </label>
              {visitStatusSalesmanOptions.map((salesmanName) => (
                <label key={salesmanName} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={selectedVisitStatusSalesmen.includes(salesmanName)}
                    onChange={() => toggleVisitStatusSalesman(salesmanName)}
                  />
                  <span>{salesmanName === "__UNASSIGNED__" ? t("unassignedSalesman") : salesmanName}</span>
                </label>
              ))}
            </div>
          </details>
          {[
            { key: "prospects", title: t("openProspects"), rows: groupedVisitStatusRows.prospects },
            { key: "without-invoice", title: t("visitedWithoutInvoice"), rows: groupedVisitStatusRows.withoutInvoice },
            { key: "under-90", title: t("outstandingUnder90"), rows: groupedVisitStatusRows.under90 },
            { key: "above-90", title: t("outstandingAbove90"), rows: groupedVisitStatusRows.above90 },
            { key: "no-outstanding", title: t("noOutstanding"), rows: groupedVisitStatusRows.noOutstanding },
          ].filter((group) => group.rows.length > 0).map((group) => (
          <div key={group.key} style={{ marginTop: "14px" }}>
            <div className="moduleSectionHeader">
              <h2>{group.title}</h2>
              <span>{group.rows.length} {t("customersCount")}</span>
            </div>
            <ExportableTable filename={`my-day-${group.key}`} sheetName={group.title} className="moduleTableWrap moduleVisitStatusTableWrap">
            <table className="moduleTable moduleVisitStatusTable">
              <thead>
                <tr>
                  <th>{t("customer")}</th>
                  <th>{t("customerCode")}</th>
                  <th>{t("cityArea")}</th>
                  <th>{t("daysSinceLastInvoice")}</th>
                  <th>{t("daysSinceLastVisit")}</th>
                  <th>{t("recentValue")}</th>
                  <th>{t("averageMonthlyPurchase")}</th>
                  <th>{t("highestMonthlySales")}</th>
                  <th>{t("outstanding0To30")}</th>
                  <th>{t("outstanding30To60")}</th>
                  <th>{t("outstanding61To90")}</th>
                  <th>{t("outstandingAbove90Column")}</th>
                  <th>{t("totalOutstanding")}</th>
                  <th>{t("status")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <Fragment key={row.customer_code}>
                  <tr id={`visit-customer-${row.customer_code}`}>
                    <td data-label={t("customer")} className="moduleScheduleCellPrimary">
                      <div className="moduleInlineStack moduleCustomerActionStack">
                        <span>{row.customer_name || row.customer_code}{row.is_prospect ? " (Prospect)" : ""}</span>
                        <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => openVisitReport(row)}>
                          {activeVisitCustomerCode === row.customer_code ? t("closeReport") : t("visitWithoutOrder")}
                        </button>
                      </div>
                    </td>
                    <td data-label={t("customerCode")}>{row.customer_code || "-"}</td>
                    <td data-label={t("cityArea")}>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                    <td data-label={t("daysSinceLastInvoice")}>{row.days_since_last_invoice == null ? "-" : row.days_since_last_invoice}</td>
                    <td data-label={t("daysSinceLastVisit")}>{row.days_since_last_visit == null ? "-" : row.days_since_last_visit}</td>
                    <td data-label={t("recentValue")}>{Number(row.recent_sales_value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("averageMonthlyPurchase")}>{Number(row.average_monthly_purchase || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("highestMonthlySales")}>{Number(row.highest_monthly_sales || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("outstanding0To30")}>{Number(row.outstanding_0_30 || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("outstanding30To60")}>{Number(row.outstanding_30_60 || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("outstanding61To90")}>{Number(row.outstanding_61_90 || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("outstandingAbove90Column")}>{Number(row.outstanding_above_90 || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("totalOutstanding")}>{Number((Number(row.outstanding_0_30 || 0) + Number(row.outstanding_30_60 || 0) + Number(row.outstanding_61_90 || 0) + Number(row.outstanding_above_90 || 0))).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    <td data-label={t("status")}>{row.status === "Visited" ? t("visited") : row.status === "Overdue" ? t("overdue") : t("planned")}</td>
                    <td data-label={t("actions")} className="moduleScheduleCellActions">
                      <div className="moduleInlineStack moduleActionStack">
                        <Link
                          href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`}
                          className="moduleInlineButton moduleActionButton"
                        >
                          {t("openAudit")}
                        </Link>
                        {row.is_prospect ? (
                        <>
                        <GenerateOrderLinkButton
                          customerCode={row.customer_code}
                          customerName={row.customer_name || ""}
                          language={language}
                          labelKey="sendCatalogue"
                        />
                        <button
                          type="button"
                          className="moduleInlineButton moduleActionButton"
                          onClick={() => forecloseLead(row)}
                          disabled={foreclosingLeadCode === row.customer_code}
                        >
                          {foreclosingLeadCode === row.customer_code ? t("foreclosingLead") : t("forecloseLead")}
                        </button>
                        </>
                        ) : (
                        <button
                          type="button"
                          className="moduleInlineButton moduleActionButton"
                          onClick={() => markCustomerInactive(row)}
                          disabled={
                            inactiveCustomerCode === row.customer_code
                            || customerHasOutstandingBalance(row)
                          }
                          title={
                            customerHasOutstandingBalance(row)
                              ? t("inactiveBlockedOutstanding")
                              : undefined
                          }
                        >
                          {inactiveCustomerCode === row.customer_code ? t("markingInactive") : t("markInactive")}
                        </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {!visitOnlyMode && !deepLinkCustomerCode && activeVisitCustomerCode === row.customer_code && (
                    <tr>
                      <td colSpan={14}>
                        {renderVisitReportForm(row)}
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            </ExportableTable>
          </div>
          ))}

          {filteredInactiveCustomers.length > 0 ? (
          <div style={{ marginTop: "14px" }}>
            <div className="moduleSectionHeader">
              <h2>{t("inactiveCustomers")}</h2>
              <span>{filteredInactiveCustomers.length} {t("customersCount")}</span>
            </div>
            <ExportableTable filename="my-day-inactive-customers" sheetName="Inactive Customers" className="moduleTableWrap">
            <table className="moduleTable">
              <thead>
                <tr>
                  <th>{t("customer")}</th>
                  <th>{t("cityArea")}</th>
                  <th>{t("daysSinceLastInvoice")}</th>
                  <th>{t("inactiveSince")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredInactiveCustomers.map((row) => (
                  <tr key={`inactive-${row.customer_code}`}>
                    <td>{row.customer_name || row.customer_code}</td>
                    <td>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                    <td>{row.days_since_last_invoice == null ? "-" : row.days_since_last_invoice}</td>
                    <td>{formatKsaDateTime(row.inactive_marked_at)}</td>
                    <td>
                      <div className="moduleInlineStack moduleActionStack">
                        <Link
                          href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`}
                          className="moduleInlineButton moduleActionButton"
                        >
                          {t("openAudit")}
                        </Link>
                        <button
                          type="button"
                          className="moduleInlineButton moduleActionButton"
                          onClick={() => markCustomerActive(row)}
                          disabled={inactiveCustomerCode === row.customer_code}
                        >
                          {inactiveCustomerCode === row.customer_code ? t("markingActive") : t("markActive")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </ExportableTable>
          </div>
          ) : null}
        </section>
        </>
        ) : (
          <section className="moduleSection">
            <div className="moduleHint">{t("workdayLocked")}</div>
          </section>
        )}
      </div>
    </main>
    </MorningAttendanceGate>
  );
}
