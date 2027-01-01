"use client";

import { isManagementRole } from "../../lib/moduleAccess.js";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExpandableSearch from "../../components/ExpandableSearch";
import HoldToConfirmButton from "../../components/HoldToConfirmButton";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import AccessibleHeaderLink from "../../components/AccessibleHeaderLink";
import NearestCustomerSuggestions from "../../components/NearestCustomerSuggestions";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import ExportableTable from "../../components/ExportableTable";
import VisitSnapshotCard from "../../components/VisitSnapshotCard";
import MultiSelectDropdown from "../../components/MultiSelectDropdown";
import { useNearestCustomerSuggestions } from "../../hooks/useNearestCustomerSuggestions";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveInvoiceAgingDays, resolveOverdueDaysFromDueDate } from "../../lib/outstanding";
import { loadPricePayload } from "../../lib/pricePayload";
import { PRICE_CACHE_KEY } from "../../lib/priceApiConfig";
import {
  formatLastOrderValue,
  formatSchemeValue,
  formatSnapshotMoney,
  lastInvoiceDateFromCollectionRow,
} from "../../lib/visitSnapshot";
import { useAppPopup } from "../../components/AppPopupProvider";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import {
  applyCustomerLocationUpdateFromPrompt,
  captureGpsLocationWithFallbackConfirm,
  CUSTOMER_LOCATION_UPDATE_CANCEL,
  CUSTOMER_LOCATION_UPDATE_REPORT_ONLY,
  CUSTOMER_LOCATION_UPDATE_SKIP,
  CUSTOMER_LOCATION_UPDATE_UPDATE,
  customerWithUpdatedLocation,
  evaluateCustomerLocationUpdatePrompt,
} from "../../lib/customerLocation";
import { promptCustomerMobileUpdateIfMissing } from "../../lib/customerContact";
import { postFormDataResilient, processOfflineQueue, sendJsonResilient } from "../../lib/offlineApi";
import { GPS_REQUIRED_ERROR } from "../../lib/geo.js";
import { shouldRequireGpsAccessGate } from "../../lib/moduleAccess";
import {
  buildOptimisticLatestCollection,
  incrementLocalCollectionVisitCount,
  patchCollectionQueuesWithOptimisticVisit,
  resolveCollectionVisitNumberForDay,
} from "../../lib/collectionOffline";
import {
  isCollectionVisitQueueItem,
  listOfflineQueue,
  requeueFailedOfflineItems,
} from "../../lib/offlineSyncQueue";
import {
  fetchCollectionQueuesCached,
  collectionQueuesHaveRows,
  fetchSalesScopeCached,
  invalidateCollectionQueuesForUser,
  readCollectionQueuesForUser,
  waitForHydratedCollectionQueues,
  writeCollectionQueuesForUser,
} from "../../lib/mobileDataCache";
import { getDataRefreshStatus } from "../../lib/dataRefreshStatus";
import { resolveAuthSession } from "../../lib/authSession";
import { requestLoginFirstCustomerHintCheck } from "../../lib/loginFirstCustomerHint";
import {
  applyFundsReceivedDefaults,
  assertCollectionVisitRemark,
  buildCollectionSalesmanOptions,
  collectionVisitRequiresRemark,
  collectionVisitShowsFollowUp,
  defaultCollectionNextVisitDate,
  getCollectionSalesmanLabel,
  isCashOnlyQueueCustomer,
  isCashQueueCustomer,
  isScheduledRevisitQueueCustomer,
  canViewerSeeScheduledRevisit,
  formatLatestCollectionVisitRemark,
  resolveCollectionVisitCopyFiles,
  resolveQueueReceivableAmount,
  scheduledRevisitDate,
  sortCashQueueCustomers,
} from "../../lib/paymentCollections";
import {
  matchesCollectionCustomerQuery,
  mergeLegalMatchesIntoDueRows,
  shouldAutoLookupCollectionCustomer,
} from "../../lib/collectionQueueSearch";
import { prepareReceiptUploadFile, prepareUploadFile } from "../../lib/compressUploadFile";
import { createClientSubmissionId } from "../../lib/collectionSubmission";
import { openAttachment } from "../../lib/openAttachment";
import { isNativeMobilePlatform, shareTextAndFilesOnWhatsapp, shareTextOnWhatsapp, toWhatsappShareFile } from "../../lib/whatsappShare";
import {
  loadCustomerAvgDaysToPay,
  prefetchCustomerAvgDaysForVisit,
  resolveAvgDaysForWhatsapp,
  resolveLocalAvgDaysToPay,
} from "../../lib/avgDaysWhatsapp";
import { loadVisitDistanceMetrics } from "../../lib/visitDistanceWhatsapp";
import { buildCollectionVisitSummary } from "../../lib/collectionVisitSummary";
import {
  buildCurrentDayActivityEntry,
  loadDayActivityTillMessage,
  DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
} from "../../lib/dayActivityWhatsapp";
import {
  buildCurrentWorkingHoursEntry,
  loadTodayWorkingHoursEntries,
  loadWorkingHoursTillMessage,
  WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
} from "../../lib/workingHoursWhatsapp";
import { getSupabaseClient } from "../../lib/supabase";

import { buildDueCollectionQueueExport } from "../../lib/collectionQueueExport";
import { buildVisibleDueQueuePriorityMap } from "../../lib/collectionVisitPriority";
import { formatKsaDateOnly, formatKsaDateTime, getKsaDateString, ksaDayBounds } from "../../lib/workdayActivity";
import { getScheduleTodayKey, isScheduleDateInWindow } from "../../lib/scheduleDateWindow";
import {
  getTodayDateKey,
  validateNextVisitDate,
} from "../../lib/nextVisitDate";
import { useUnsavedEntryGuard } from "../../hooks/useUnsavedEntryGuard";

const TEXT = {
  title: { en: "Payment Collections", ar: "التحصيلات" },
  subtitle: { en: "Due-customer collection queue and visit tracking", ar: "قائمة التحصيل للعملاء المستحقين وتتبع الزيارات" },
  dashboard: { en: "← Management", ar: "← الإدارة" },
  home: { en: "← Dashboard", ar: "← الرئيسية" },
  loading: { en: "Loading collection queue...", ar: "جاري تحميل قائمة التحصيل..." },
  dueQueue: { en: "Due Collection Queue", ar: "قائمة التحصيل المستحق" },
  legalQueue: { en: "Legal Queue", ar: "قائمة القسم القانوني" },
  customerCode: { en: "Code", ar: "الكود" },
  priorityNumber: { en: "Priority #", ar: "رقم الأولوية" },
  customer: { en: "Customer", ar: "العميل" },
  customerFilter: { en: "Filter customer", ar: "تصفية العميل" },
  salesmanFilter: { en: "Filter salesman", ar: "تصفية المندوب" },
  salesman: { en: "Salesman", ar: "المندوب" },
  cityArea: { en: "City / Area", ar: "المدينة / المنطقة" },
  amount: { en: "Total Receivable Amount", ar: "إجمالي المبلغ المستحق" },
  cashBucket: { en: "Cash", ar: "نقدي" },
  receivedLast10Days: { en: "Received (Last 10 Days)", ar: "المحصل (آخر 10 أيام)" },
  avgPayingDays: { en: "Avg Paying Days", ar: "متوسط أيام الدفع" },
  lastReceiptDate: { en: "Last Receipt Date", ar: "تاريخ آخر إيصال" },
  bucket30: { en: "0-30", ar: "0-30" },
  bucket31to60: { en: "31-60", ar: "31-60" },
  bucket61to90: { en: "61-90", ar: "61-90" },
  bucket91to120: { en: "91-120", ar: "91-120" },
  bucket120plus: { en: ">120", ar: ">120" },
  bucketSummary: { en: "Outstanding", ar: "المديونية" },
  overdue: { en: "Max Overdue", ar: "أقصى تأخير" },
  invoices: { en: "Due Invoices", ar: "الفواتير المستحقة" },
  probability: { en: "Payment Probability", ar: "احتمالية التحصيل" },
  lastUpdate: { en: "Last Update", ar: "آخر تحديث" },
  lastOutcome: { en: "Last Outcome", ar: "آخر نتيجة" },
  lastVisitRemark: { en: "Last Visit Remark", ar: "ملاحظة آخر زيارة" },
  actions: { en: "Actions", ar: "الإجراءات" },
  open: { en: "Open", ar: "فتح" },
  close: { en: "Close", ar: "إغلاق" },
  noDue: { en: "No due customers available for collection.", ar: "لا يوجد عملاء مستحقون للتحصيل حالياً." },
  noFilterMatch: {
    en: "No customers match this filter. Clear the customer name/code box to see the full queue.",
    ar: "لا يوجد عملاء مطابقون لهذا التصفية. امسح مربع اسم/كود العميل لعرض القائمة كاملة.",
  },
  advanceLookupHint: {
    en: "Not in the Tally outstanding file. Open the customer to load Machine Open receivables or an advance upload.",
    ar: "غير موجود في ملف المستحقات. افتح العميل لتحميل مستحقات التسوية أو رفع دفعة مقدمة.",
  },
  openAdvanceCustomer: { en: "Open customer / receivables", ar: "فتح العميل / المستحقات" },
  lookingUpAdvance: { en: "Looking up customer…", ar: "جاري البحث عن العميل…" },
  advanceLookupFailed: {
    en: "Could not open that customer for collection.",
    ar: "تعذر فتح هذا العميل للتحصيل.",
  },
  advanceNameNotFound: {
    en: "No customer matches that name.",
    ar: "لا يوجد عميل مطابق لهذا الاسم.",
  },
  advanceNameAmbiguous: {
    en: "Several customers match that name. Type the customer code.",
    ar: "أكثر من عميل يطابق هذا الاسم. اكتب كود العميل.",
  },
  advanceBadge: { en: "Advance / no outstanding", ar: "دفعة مقدمة / بدون مستحقات" },
  machineOpenBadge: { en: "Receivable from settlement (not in Tally OS)", ar: "مستحق من التسوية (غير موجود في ملف المستحقات)" },
  clearCustomerFilter: { en: "Clear customer filter", ar: "مسح تصفية العميل" },
  legalSearchMatch: { en: "Legal", ar: "قانوني" },
  notDueQueue: { en: "Not Yet Due Invoices", ar: "فواتير غير مستحقة بعد" },
  notDueHint: {
    en: "These customers still have pending invoices that are not overdue yet. They stay in this list so a collector can take payment early if the customer is ready.",
    ar: "هؤلاء العملاء لديهم فواتير معلقة غير متأخرة بعد. يبقون في هذه القائمة حتى يتمكن المحصل من قبض المبلغ مبكراً إذا كان العميل جاهزاً.",
  },
  notYetDueBadge: { en: "Not yet due — collect if needed", ar: "غير مستحق بعد — يمكن التحصيل عند الحاجة" },
  scheduledRevisitsTitle: { en: "Scheduled Revisits", ar: "زيارات التحصيل المجدولة" },
  scheduledRevisitsHint: {
    en: "Customers with a collection revisit date saved from the last visit, including overdue dates not yet visited. Only past, today, and tomorrow are listed. Tap a date to open it.",
    ar: "عملاء لديهم موعد زيارة تحصيل من آخر زيارة، بما في ذلك المواعيد المتأخرة التي لم تُزار بعد. يتم عرض الماضي واليوم وغدًا فقط. اضغط على التاريخ لفتحه.",
  },
  scheduledRevisitsMobileHint: {
    en: "Tap a date to show or hide customers for that day.",
    ar: "اضغط على التاريخ لإظهار أو إخفاء عملاء ذلك اليوم.",
  },
  scheduledRevisitDate: { en: "Revisit Date", ar: "موعد الزيارة" },
  scheduledBy: { en: "Scheduled By", ar: "مجدول بواسطة" },
  scheduledByFilter: { en: "Filter scheduled by", ar: "تصفية من قام بالجدولة" },
  scheduledByFilterHint: { en: "Tap to select one or more people who saved the revisit date", ar: "اضغط لاختيار شخص واحد أو أكثر ممن حفظ موعد الزيارة" },
  allSchedulers: { en: "No scheduler names loaded yet", ar: "لا توجد أسماء مسجلة بعد" },
  clearScheduledByFilter: { en: "Clear scheduler filter", ar: "مسح تصفية الجدولة" },
  selectAllSchedulers: { en: "Select all", ar: "تحديد الكل" },
  noScheduledRevisitsForFilter: { en: "No scheduled revisits match the selected scheduler filter.", ar: "لا توجد زيارات مجدولة مطابقة لتصفية الجدولة." },
  lastVisitDate: { en: "Last Visit", ar: "آخر زيارة" },
  visitRemark: { en: "Visit Remark", ar: "ملاحظة الزيارة" },
  noVisitRemark: { en: "No remark saved", ar: "لا توجد ملاحظة محفوظة" },
  noScheduledRevisits: { en: "No collection revisits scheduled.", ar: "لا توجد زيارات تحصيل مجدولة." },
  overdueRevisit: { en: "Overdue", ar: "متأخر" },
  cashQueueTitle: { en: "Cash Due Queue", ar: "قائمة التحصيل النقدي" },
  cashQueueHint: {
    en: "Customers with cash invoices where Ref. No. contains C (for example RC/, DC/, CNFD/). Collect these before credit follow-ups.",
    ar: "عملاء لديهم فواتير نقدية حيث رقم المرجع يحتوي على C (مثل RC/ أو DC/ أو CNFD/). حصل هذه قبل متابعة الائتمان.",
  },
  creditQueueTitle: { en: "Credit Collection", ar: "تحصيل الائتمان" },
  creditQueueHint: {
    en: "Overdue credit customers appear first. Not-yet-due customers stay at the bottom of this same list so collectors can still collect if the customer pays early.",
    ar: "عملاء الائتمان المتأخرون يظهرون أولاً. العملاء غير المستحقين بعد يبقون في أسفل نفس القائمة حتى يتمكن المحصل من القبض إذا دفع العميل مبكراً.",
  },
  noCashQueue: { en: "No cash-due customers in the outstanding file.", ar: "لا يوجد عملاء بفواتير نقدية مستحقة في ملف المديونية." },
  cashDueAmount: { en: "Cash Due", ar: "المبلغ النقدي المستحق" },
  notDueAmount: { en: "Pending Amount", ar: "المبلغ المعلق" },
  notDueInvoices: { en: "Pending Invoices", ar: "الفواتير المعلقة" },
  noNotDue: { en: "No not-yet-due invoices in the outstanding file.", ar: "لا توجد فواتير غير مستحقة في ملف المديونية." },
  noLegal: { en: "No customers transferred to legal department.", ar: "لا يوجد عملاء محولون إلى القسم القانوني." },
  visitForm: { en: "Collection Visit", ar: "زيارة تحصيل" },
  visitOutcome: { en: "Visit Outcome", ar: "نتيجة الزيارة" },
  selectOutcome: { en: "Select outcome", ar: "اختر النتيجة" },
  selectReceiptMode: { en: "Select mode", ar: "اختر الطريقة" },
  fundsReceived: { en: "Funds received", ar: "تم استلام مبلغ" },
  askedComeLater: { en: "Asked to come later", ar: "طلب الحضور لاحقاً" },
  responsibleAbsent: { en: "Responsible not available", ar: "المسؤول غير متاح" },
  wrongCreditDays: { en: "Wrong credit days", ar: "أيام ائتمان خاطئة" },
  noDueAsPerCustomer: { en: "No due according to customer", ar: "لا توجد استحقاقات حسب العميل" },
  outcomeTransferLegal: { en: "Transfer to legal", ar: "تحويل إلى القانوني" },
  amountReceived: { en: "Amount Received", ar: "المبلغ المستلم" },
  amountPrefillHint: {
    en: "Filled from the open balance. Change it if the customer paid a different amount.",
    ar: "معبأ من الرصيد المفتوح. غيّره إذا دفع العميل مبلغاً مختلفاً.",
  },
  paidFollowUpHidden: {
    en: "Full overdue received. Next visit and remark stay hidden.",
    ar: "تم استلام كامل المتأخر. الزيارة القادمة والملاحظة مخفيتان.",
  },
  partialFollowUpNeeded: {
    en: "Partial payment. Next visit and one remark are still required.",
    ar: "دفع جزئي. الزيارة القادمة وملاحظة واحدة ما زالتا مطلوبتين.",
  },
  nextVisitIn3: { en: "In 3 days", ar: "بعد 3 أيام" },
  nextVisitIn7: { en: "In 7 days", ar: "بعد 7 أيام" },
  nextVisitIn14: { en: "In 14 days", ar: "بعد 14 يوماً" },
  remark: { en: "Remark", ar: "ملاحظة" },
  remarkHint: {
    en: "Arabic or English. The other language is filled on save.",
    ar: "بالعربية أو الإنجليزية. تُملأ اللغة الأخرى عند الحفظ.",
  },
  takeReceiptPhoto: { en: "Take receipt photo", ar: "التقاط صورة الإيصال" },
  addAnotherPhoto: { en: "Add another photo", ar: "إضافة صورة أخرى" },
  tallyPosted: { en: "Posted", ar: "مرحّل" },
  tallyPending: { en: "Pending", ar: "معلّق" },
  modeOfReceipt: { en: "Mode of Receipt", ar: "طريقة الاستلام" },
  nextVisit: { en: "Next Visit", ar: "الزيارة القادمة" },
  remarkArabic: { en: "Remark (Arabic)", ar: "ملاحظة بالعربية" },
  remarkEnglish: { en: "Remark (English)", ar: "الملاحظة بالانجليزية" },
  dictation: { en: "Dictate", ar: "إملاء" },
  summary: { en: "Visit Summary for WhatsApp", ar: "ملخص الزيارة للواتساب" },
  summaryAfterSave: {
    en: "Save the visit first. The WhatsApp summary appears here only after a successful save.",
    ar: "احفظ الزيارة أولاً. يظهر ملخص الواتساب هنا فقط بعد الحفظ بنجاح.",
  },
  copySummary: { en: "Copy Summary", ar: "نسخ الملخص" },
  shareWhatsapp: { en: "Share on WhatsApp", ar: "مشاركة على واتساب" },
  whatsappShareHint: {
    en: "Visit saved. Share this summary on WhatsApp now — works offline too.",
    ar: "تم حفظ الزيارة. شارك هذا الملخص على واتساب الآن — يعمل بدون اتصال أيضاً.",
  },
  whatsappShareAttachmentsHint: {
    en: "Visit saved. Share the receipt/payment photo, then send this summary on WhatsApp so the lines stay readable.",
    ar: "تم حفظ الزيارة. شارك صورة الإيصال/الدفع ثم أرسل هذا الملخص على واتساب حتى تبقى الأسطر واضحة.",
  },
  copied: { en: "Copied", ar: "تم النسخ" },
  paymentCopy: { en: "Payment Copy (optional)", ar: "صورة الدفع (اختياري)" },
  receiptCopy: { en: "Receipt Copy (required for funds received)", ar: "صورة الإيصال (إلزامية عند استلام مبلغ)" },
  receiptCopyHint: {
    en: "Attach the receipt here. If you only have one photo, use this field.",
    ar: "أرفق الإيصال هنا. إذا كان لديك صورة واحدة فقط، استخدم هذا الحقل.",
  },
  capturePhoto: { en: "Take Photo", ar: "التقاط صورة" },
  chooseFile: { en: "Choose File / PDF", ar: "اختيار ملف / PDF" },
  clearAttachment: { en: "Clear", ar: "مسح" },
  attachmentSelected: { en: "Selected", ar: "تم الاختيار" },
  saveVisit: { en: "Save Collection Visit", ar: "حفظ زيارة التحصيل" },
  locationUpdateTitle: { en: "Update customer location?", ar: "تحديث موقع العميل؟" },
  locationReportOnlyTitle: { en: "GPS for report only", ar: "GPS للتقرير فقط" },
  locationUpdateAndSave: { en: "Update location and save", ar: "تحديث الموقع والحفظ" },
  locationSaveWithoutUpdate: { en: "Save without updating location", ar: "حفظ دون تحديث الموقع" },
  locationReportOnlyOk: { en: "OK, continue", ar: "حسناً، متابعة" },
  cancel: { en: "Cancel", ar: "إلغاء" },
  transferLegal: { en: "Transfer To Legal", ar: "تحويل إلى القانوني" },
  removeLegal: { en: "Remove From Legal", ar: "إزالة من القانوني" },
  removingLegal: { en: "Removing...", ar: "جاري الإزالة..." },
  confirmRemoveLegal: {
    en: "Remove this customer from the legal queue? They will go back to the due queue.",
    ar: "إزالة هذا العميل من قائمة القانوني؟ سيعود إلى قائمة المستحق.",
  },
  legalNote: { en: "Legal Transfer Note", ar: "ملاحظة التحويل القانوني" },
  paid: { en: "Paid", ar: "مدفوع" },
  partial: { en: "Partial", ar: "جزئي" },
  notPaid: { en: "Not Paid", ar: "غير مدفوع" },
  promised: { en: "Promised To Pay", ar: "وعد بالدفع" },
  cash: { en: "Cash", ar: "نقداً" },
  cheque: { en: "Cheque", ar: "شيك" },
  bankTransfer: { en: "Bank Transfer", ar: "تحويل بنكي" },
  atmMachine: { en: "ATM Machine", ar: "جهاز صراف" },
  latestVisit: { en: "Latest Collection Update", ar: "آخر تحديث تحصيل" },
  lastThreeVisits: { en: "Last 3 Visits", ar: "آخر 3 زيارات" },
  noLatestVisit: { en: "No collection update saved yet.", ar: "لا يوجد تحديث تحصيل محفوظ بعد." },
  customerDetails: { en: "Customer Details", ar: "تفاصيل العميل" },
  viewVisitReport: { en: "View Report", ar: "عرض التقرير" },
  visitReportTitle: { en: "Collection Visit Report", ar: "تقرير زيارة التحصيل" },
  visitReportNumber: { en: "Visit", ar: "زيارة" },
  visitReportSeparator: { en: "---", ar: "---" },
  saving: { en: "Saving...", ar: "جاري الحفظ..." },
  translating: { en: "Translating...", ar: "جاري الترجمة..." },
  msgLoginAgain: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  msgSelectOutcome: { en: "Please select visit outcome.", ar: "يرجى اختيار نتيجة الزيارة." },
  msgAmountRequired: { en: "Amount received is required for funds received outcome.", ar: "المبلغ المستلم مطلوب عند اختيار تم استلام مبلغ." },
  msgModeRequired: { en: "Mode of receipt is required for funds received outcome.", ar: "طريقة الاستلام مطلوبة عند اختيار تم استلام مبلغ." },
  msgReceiptRequired: { en: "Receipt copy is compulsory when funds are received.", ar: "صورة الإيصال إلزامية عند استلام مبلغ." },
  msgNextVisitRequired: { en: "Next visit date is required when full overdue is not received.", ar: "تاريخ الزيارة القادمة مطلوب عند عدم استلام كامل المبلغ المستحق." },
  msgRemarkRequired: { en: "Remark is required when full overdue is not received.", ar: "الملاحظة مطلوبة عند عدم استلام كامل المبلغ المستحق." },
  msgNextVisitPast: { en: "Next visit date cannot be in the past.", ar: "لا يمكن أن يكون تاريخ الزيارة القادمة في الماضي." },
  msgSaveFailed: { en: "Unable to save collection visit.", ar: "تعذر حفظ زيارة التحصيل." },
  msgRequestTimeout: {
    en: "Request timed out. Please check your connection and try again.",
    ar: "انتهت مهلة الطلب. يرجى التحقق من الاتصال والمحاولة مرة أخرى.",
  },
  msgStorageUnavailable: {
    en: "File storage is not configured for payment collection uploads. Please contact your administrator.",
    ar: "تخزين الملفات غير مُعد لرفع مستندات التحصيل. يرجى التواصل مع المسؤول.",
  },
  msgUploadTooLarge: {
    en: "The uploaded file is too large. Retake the photo or choose a smaller file.",
    ar: "الملف المرفوع كبير جداً. أعد التقاط الصورة أو اختر ملفاً أصغر.",
  },
  msgUnsupportedPhoto: {
    en: "This photo format is not supported. Retake the photo or choose JPG/PNG/PDF.",
    ar: "صيغة الصورة غير مدعومة. أعد التقاط الصورة أو اختر JPG/PNG/PDF.",
  },
  msgCustomerMissing: {
    en: "Customer record is missing in the master list. Ask admin to add this customer in Customer Master.",
    ar: "سجل العميل غير موجود في القائمة الرئيسية. اطلب من المسؤول إضافة العميل في Customer Master.",
  },
  msgVisitSaved: { en: "Visit saved successfully.", ar: "تم حفظ الزيارة بنجاح." },
  msgSavedOffline: {
    en: "Saved on this device. Share the WhatsApp summary below — sync will finish when connection improves.",
    ar: "تم الحفظ على الجهاز. شارك ملخص الواتساب أدناه — ستكتمل المزامنة عند تحسن الاتصال.",
  },
  offlineQueueBanner: {
    en: "Working offline from saved queue. Visits save on this device and sync automatically when connection improves.",
    ar: "العمل دون اتصال من القائمة المحفوظة. تُحفظ الزيارات على الجهاز وتُزامَن تلقائياً عند تحسن الاتصال.",
  },
  offlineQueueMissing: {
    en: "No saved collection queue on this device. Open Collections once while online, then try again offline.",
    ar: "لا توجد قائمة تحصيل محفوظة على هذا الجهاز. افتح التحصيل مرة واحدة الاتصال متصل، ثم أعد المحاولة دون اتصال.",
  },
  staleQueueBanner: {
    en: "Showing saved collection queue while the server reconnects.",
    ar: "عرض قائمة التحصيل المحفوظة أثناء إعادة الاتصال بالخادم.",
  },
  pendingSyncBanner: {
    en: "visits waiting to sync (Funds Received keeps retrying until the server has the money)",
    ar: "زيارات بانتظار المزامنة (استلام المبلغ يستمر بالمحاولة حتى يصل للخادم)",
  },
  pendingSyncBadge: { en: "Pending sync", ar: "بانتظار المزامنة" },
  cacheRefreshing: {
    en: "Showing saved queue. Refreshing in background...",
    ar: "عرض القائمة المحفوظة. جاري التحديث في الخلفية...",
  },
  msgQueueLoadTimeout: {
    en: "Queue load timed out. Showing saved data if available.",
    ar: "انتهت مهلة تحميل القائمة. يتم عرض البيانات المحفوظة إن وُجدت.",
  },
  msgGpsRequired: { en: "GPS is required. Allow location access in the browser before saving.", ar: "GPS مطلوب. اسمح بالموقع في المتصفح قبل الحفظ." },
  msgWhatsappNotSent: { en: "WhatsApp not sent", ar: "لم يتم إرسال واتساب" },
  msgSpeechUnsupported: { en: "Speech dictation is not supported in this browser.", ar: "الإملاء الصوتي غير مدعوم في هذا المتصفح." },
  msgSupabaseMissing: { en: "Supabase is not configured.", ar: "Supabase غير مُعد." },
  msgLegalRemoved: { en: "removed from legal queue.", ar: "تمت إزالته من قائمة القانوني." },
  msgLegalTransferred: { en: "transferred to legal queue.", ar: "تم تحويله إلى قائمة القانوني." },
  msgLegalUpdateFailed: { en: "Unable to update legal transfer status.", ar: "تعذر تحديث حالة التحويل للقانوني." },
  msgCopyFailed: { en: "Could not copy WhatsApp message automatically.", ar: "تعذر نسخ رسالة واتساب تلقائياً." },
  msgWhatsappShareFailed: { en: "Could not open WhatsApp. Use Copy Summary and paste manually.", ar: "تعذر فتح واتساب. استخدم نسخ الملخص واللصق يدوياً." },
  msgWhatsappReceiptFallback: {
    en: "WhatsApp opened with the summary. Attach the photos/files manually if they were not included.",
    ar: "تم فتح واتساب مع الملخص. أرفق الصور/الملفات يدوياً إذا لم تُضمَّن.",
  },
  msgWhatsappSummaryFollowUp: {
    en: "Receipt shared. WhatsApp did not open the visit summary. Paste the copied summary so the lines stay readable.",
    ar: "تمت مشاركة الإيصال. لم يفتح واتساب ملخص الزيارة. الصق الملخص المنسوخ حتى تبقى الأسطر واضحة.",
  },
  salesmanFilterHint: { en: "Tap to select one or more salesmen", ar: "اضغط لاختيار مندوب واحد أو أكثر" },
  allSalesmen: { en: "All salesmen", ar: "كل المندوبين" },
  clearSalesmanFilter: { en: "Clear selection", ar: "مسح التحديد" },
  selectAllSalesmen: { en: "Select all", ar: "تحديد الكل" },
  probHigh: { en: "High", ar: "مرتفع" },
  probMedium: { en: "Medium", ar: "متوسط" },
  probLow: { en: "Low", ar: "منخفض" },
  probNA: { en: "N/A", ar: "غير متاح" },
  summaryCustomer: { en: "Customer", ar: "العميل" },
  summaryCode: { en: "Code", ar: "الكود" },
  summaryQueuePriority: { en: "Queue priority", ar: "أولوية الزيارة" },
  summaryProbability: { en: "Payment probability", ar: "احتمالية التحصيل" },
  summarySalesman: { en: "Salesman", ar: "المندوب" },
  summaryVisitDateTime: { en: "Visit date/time", ar: "تاريخ ووقت الزيارة" },
  summaryWorkingHours: { en: "Working hours", ar: "ساعات العمل" },
  summaryOutcome: { en: "Outcome", ar: "النتيجة" },
  summaryAmountReceived: { en: "Amount received", ar: "المبلغ المستلم" },
  summaryReceiptMode: { en: "Receipt mode", ar: "طريقة الاستلام" },
  summaryNextVisit: { en: "Next visit", ar: "الزيارة القادمة" },
  summaryVisitNumber: { en: "Visit number today", ar: "رقم الزيارة لليوم" },
  summaryLastVisitDate: { en: "Last visit date", ar: "تاريخ آخر زيارة" },
  summaryLastVisitOutcome: { en: "Last visit outcome", ar: "نتيجة آخر زيارة" },
  summaryLastVisitAmountReceived: { en: "Last visit amount received", ar: "المبلغ المستلم في آخر زيارة" },
  summaryLastVisitRemarkArabic: { en: "Last visit remark (Arabic)", ar: "ملاحظة آخر زيارة (عربي)" },
  summaryLastVisitRemarkEnglish: { en: "Last visit remark (English)", ar: "ملاحظة آخر زيارة (انجليزي)" },
  summaryAvgDaysToPay: { en: "Avg days to pay", ar: "متوسط أيام الدفع" },
  summaryAvgDaysToPay6m: { en: "6-month avg", ar: "متوسط 6 أشهر" },
  summaryGps: { en: "GPS", ar: "GPS" },
  summaryDistanceFromCustomer: { en: "Distance from customer", ar: "المسافة من العميل" },
  summaryDistanceFromPrevious: { en: "Distance from previous", ar: "المسافة من السابق" },
  summaryEstWaiting: { en: "Est. waiting", ar: "وقت الانتظار التقديري" },
  summaryOutstanding: { en: "Outstanding", ar: "المديونية" },
  summaryNotSpecified: { en: "not specified", ar: "غير محدد" },

  viewPaymentCopy: { en: "Payment Copy", ar: "صورة الدفع" },
  viewReceiptCopy: { en: "Receipt Copy", ar: "صورة الإيصال" },
  customerFilterPlaceholder: { en: "Filter name, code, phone, or area", ar: "تصفية الاسم أو الرمز أو الجوال أو المنطقة" },
  clearColumnFilters: { en: "Clear", ar: "مسح" },
  numericFilterHint: { en: "Use >1000 or >=500", ar: "استخدم >1000 أو >=500" },
  filterCode: { en: "Filter code", ar: "تصفية الكود" },
  filterCustomer: { en: "Filter customer", ar: "تصفية العميل" },
  filterSalesman: { en: "Filter salesman", ar: "تصفية المندوب" },
  filterCityArea: { en: "Filter city/area", ar: "تصفية المدينة/المنطقة" },
  filterAmount: { en: "Filter amount", ar: "تصفية المبلغ" },
  filterNumeric: { en: "Filter", ar: "تصفية" },
  filterOverdue: { en: "Filter overdue", ar: "تصفية التأخير" },
  filterInvoices: { en: "Filter invoices", ar: "تصفية الفواتير" },
  filterProbability: { en: "Filter probability", ar: "تصفية الاحتمالية" },
  filterOutcome: { en: "Filter outcome", ar: "تصفية النتيجة" },
  filterLastVisitRemark: { en: "Filter remark", ar: "تصفية الملاحظة" },
  filterLastUpdateFrom: { en: "From", ar: "من" },
  filterLastUpdateTo: { en: "To", ar: "إلى" },
  filterLastReceiptDate: { en: "Filter receipt date", ar: "تصفية تاريخ الإيصال" },
  sortByColumn: { en: "Sort by this column", ar: "ترتيب حسب هذا العمود" },
  invDate: { en: "Date", ar: "التاريخ" },
  invRef: { en: "Ref", ar: "المرجع" },
  invPending: { en: "Pending", ar: "المعلق" },
  invDue: { en: "Due", ar: "الاستحقاق" },
  invOverdue: { en: "Overdue", ar: "التأخير" },
  defaultLegalNote: { en: "Transferred during visit report", ar: "تم التحويل أثناء تقرير الزيارة" },
  downloadDueQueue: { en: "Download Excel", ar: "تنزيل Excel" },
  downloadingDueQueue: { en: "Downloading...", ar: "جاري التنزيل..." },
  downloadDueQueueHint: {
    en: "Downloads the full due collection queue with a Pending Invoices sheet for Excel comparison.",
    ar: "تنزيل قائمة التحصيل المستحق كاملة مع ورقة Pending Invoices للمقارنة مع Excel.",
  },
  msgDownloadFailed: { en: "Unable to download due collection queue.", ar: "تعذر تنزيل قائمة التحصيل المستحق." },
};

const OUTCOME_KEYS = {
  FUNDS_RECEIVED: "fundsReceived",
  ASKED_COME_LATER: "askedComeLater",
  RESPONSIBLE_NOT_AVAILABLE: "responsibleAbsent",
  WRONG_CREDIT_DAYS: "wrongCreditDays",
  NO_DUE_AS_PER_CUSTOMER: "noDueAsPerCustomer",
  TRANSFER_TO_LEGAL: "outcomeTransferLegal",
  PAID: "paid",
  PARTIAL: "partial",
  NOT_PAID: "notPaid",
  PROMISED: "promised",
};

const PROBABILITY_FILTER_OPTIONS = [
  { value: "high", textKey: "probHigh" },
  { value: "medium", textKey: "probMedium" },
  { value: "low", textKey: "probLow" },
  { value: "na", textKey: "probNA" },
];

const EMPTY_CREDIT_COLUMN_FILTERS = {
  code: "",
  customer: "",
  salesman: [],
  cityArea: "",
  dueAmount: "",
  cash: "",
  receivedLast10Days: "",
  avgPayingDays: "",
  lastReceiptDate: "",
  bucket30: "",
  bucket31to60: "",
  bucket61to90: "",
  bucket91to120: "",
  bucket120plus: "",
  maxOverdue: "",
  dueInvoices: "",
  probability: [],
  lastOutcome: [],
  lastVisitRemark: "",
  lastUpdateFrom: "",
  lastUpdateTo: "",
};

const CREDIT_SORT_NUMERIC_KEYS = new Set([
  "dueAmount",
  "cash",
  "receivedLast10Days",
  "avgPayingDays",
  "bucket30",
  "bucket31to60",
  "bucket61to90",
  "bucket91to120",
  "bucket120plus",
  "maxOverdue",
  "dueInvoices",
  "probability",
  "lastUpdate",
]);

const PROBABILITY_SORT_RANK = {
  high: 3,
  medium: 2,
  low: 1,
  na: 0,
};

const RECEIPT_MODE_KEYS = {
  CASH: "cash",
  CHEQUE: "cheque",
  BANK_TRANSFER: "bankTransfer",
  ATM_MACHINE: "atmMachine",
};

function formatOutcomeLabel(outcome, t) {
  const key = OUTCOME_KEYS[String(outcome || "").trim().toUpperCase()];
  return key ? t(key) : String(outcome || "-");
}

function formatReceiptModeLabel(mode, t) {
  const key = RECEIPT_MODE_KEYS[String(mode || "").trim().toUpperCase()];
  return key ? t(key) : String(mode || "");
}

function formatProbabilityLabel(label, t) {
  const normalized = String(label || "").trim().toLowerCase();
  if (normalized === "high") return t("probHigh");
  if (normalized === "medium") return t("probMedium");
  if (normalized === "low") return t("probLow");
  if (!normalized || normalized === "n/a") return t("probNA");
  return String(label || t("probNA"));
}

function formatCustomerCodeWithPriority(customerCode, priority) {
  const code = String(customerCode || "-").trim() || "-";
  if (!priority || priority <= 0) return code;
  return `${priority} · ${code}`;
}

function buildVisitSummary(row, form, translatedRemark, _t, options = {}) {
  // WhatsApp collection shares stay English even when the salesman UI is Arabic,
  // matching field-visit WhatsApp so managers always see Remark (English).
  return buildCollectionVisitSummary(
    {
      customer_name: row.customer_name,
      customer_code: row.customer_code,
      salesman_name: getSalesmanLabel(row) || row.salesman_name,
      salesman_code: row.salesman_code,
      outstanding_0_30: row.outstanding_0_30,
      outstanding_30_60: row.outstanding_30_60,
      outstanding_61_90: row.outstanding_61_90,
      outstanding_91_120: row.outstanding_91_120,
      outstanding_above_120: row.outstanding_above_120,
      probability_label: row.probability_label,
    },
    {
      visitOutcome: form.visitOutcome,
      amountReceived: form.amountReceived,
      receiptMode: form.receiptMode,
      nextVisitAt: form.nextVisitAt,
      remarkArabic: form.remarkArabic,
      remarkEnglish: form.remarkEnglish,
    },
    {
      ...options,
      translatedRemark: translatedRemark || form.remarkEnglish || "",
      probabilityLabel: String(options.probabilityLabel || row.probability_label || "").trim(),
    },
  );
}

function buildStoredVisitReport(row, englishRemark, t, visit = null, options = {}) {
  const selectedVisit = visit || row?.latest_collection;
  if (!selectedVisit) return "";

  // Salesman is the customer book / outstanding salesman on the queue row —
  // never the collector who saved the visit (scheduled_by_name).
  const reportRow = {
    ...row,
    salesman_name: row.salesman_name,
    salesman_code: row.salesman_code,
  };

  return buildVisitSummary(reportRow, {
    visitOutcome: selectedVisit.visit_outcome || selectedVisit.payment_status || "",
    amountReceived: selectedVisit.amount_received ? String(selectedVisit.amount_received) : "",
    receiptMode: selectedVisit.receipt_mode || "",
    nextVisitAt: toDateInputValue(selectedVisit.next_visit_at),
    remarkArabic: selectedVisit.remark_arabic || "",
    remarkEnglish: englishRemark || selectedVisit.remark_english || "",
  }, englishRemark || selectedVisit.remark_english || "", t, {
    lastVisit: options.lastVisit || null,
    visitNumberForDay: selectedVisit.visit_number_for_day || 0,
    queuePriority: selectedVisit.queue_priority || 0,
  });
}

async function buildVisitReportText(row, t) {
  const visits = Array.isArray(row?.collection_history) && row.collection_history.length > 0
    ? row.collection_history.slice(0, 3)
    : (row?.latest_collection ? [row.latest_collection] : []);

  if (visits.length === 0) return "";

  const reportParts = [];

  for (let index = 0; index < visits.length; index += 1) {
    const visit = visits[index];
    const englishRemark = await resolveEnglishRemark(visit.remark_arabic, visit.remark_english);
    const previousVisit = visits[index + 1] || null;
    const report = buildStoredVisitReport(row, englishRemark, t, visit, {
      lastVisit: previousVisit,
    });
    if (!report) continue;

    if (index > 0) {
      reportParts.push("", t("visitReportSeparator"), "");
    }

    if (visits.length > 1) {
      const visitDate = formatDateOnly(visit?.saved_at);
      const visitHeading = visitDate
        ? `${t("visitReportNumber")} ${index + 1} - ${visitDate}`
        : `${t("visitReportNumber")} ${index + 1}`;
      reportParts.push(visitHeading, report);
    } else {
      reportParts.push(report);
    }
  }

  return reportParts.join("\n");
}

async function countCollectionPendingSync() {
  const [pending, failed] = await Promise.all([
    listOfflineQueue("pending"),
    listOfflineQueue("failed"),
  ]);
  return [...pending, ...failed].filter(isCollectionVisitQueueItem).length;
}

async function requeueFailedCollectionVisits() {
  return requeueFailedOfflineItems(isCollectionVisitQueueItem);
}

const COLLECTION_TRANSLATE_TIMEOUT_MS = 2500;

async function resolveEnglishRemarkForSave(arabicRemark, englishRemark) {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const english = String(englishRemark || "").trim();
    const arabic = String(arabicRemark || "").trim();
    if (english && english !== arabic) return english;
    return arabic;
  }
  return resolveEnglishRemark(arabicRemark, englishRemark, COLLECTION_TRANSLATE_TIMEOUT_MS);
}

async function resolveEnglishRemark(arabicRemark, englishRemark, timeoutMs = 8000) {
  const arabic = String(arabicRemark || "").trim();
  const english = String(englishRemark || "").trim();
  if (!arabic) return english;

  // Always translate from Arabic so a stale English remark from an earlier
  // visit note cannot override the current Arabic text.
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: arabic, from: "ar", to: "en" }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload.success && payload.translatedText) {
      return String(payload.translatedText).trim();
    }
  } catch {
    // Fall back to stored remark below.
  }

  return (english && english !== arabic) ? english : arabic;
}

async function fetchTodayCollectionVisitCount(supabase, userId) {
  const reportDate = getKsaDateString();
  const { startIso, endIso } = ksaDayBounds(reportDate);
  const { count, error } = await supabase
    .from("collection_visits")
    .select("id", { count: "exact", head: true })
    .eq("created_by", userId)
    .gte("saved_at", startIso)
    .lte("saved_at", endIso);

  if (error) throw error;
  return Number(count || 0);
}

function formatLastUpdateText(row, t) {
  const savedAt = row?.latest_collection?.saved_at ? formatKsaDateTime(row.latest_collection.saved_at) : "-";
  const amount = Number(row?.latest_collection?.amount_received || 0);
  const amountText = amount > 0 ? formatMoney(amount) : "0";
  return `${savedAt} | ${t("amountReceived")}: ${amountText}`;
}

function formatVisitHistoryItem(visit, t) {
  const savedAt = visit?.saved_at ? formatDateOnly(visit.saved_at) : "-";
  const outcome = formatOutcomeLabel(visit?.visit_outcome || visit?.payment_status, t);
  const amount = Number(visit?.amount_received || 0);
  return `${savedAt} | ${outcome} | ${t("amountReceived")}: ${formatMoney(amount)}`;
}

function resolveVisitTallyPostingStatus(visit) {
  const status = String(visit?.tally_posting_status || "").trim().toLowerCase();
  if (status === "posted" || status === "pending") return status;
  if (visit?.pending_sync) {
    const amount = Number(visit?.amount_received || 0);
    const outcome = String(visit?.visit_outcome || "").trim();
    if (amount > 0 && (outcome === "FUNDS_RECEIVED" || !outcome)) return "pending";
  }
  return "";
}

function renderVisitTallyPostingBadge(visit, t) {
  const status = resolveVisitTallyPostingStatus(visit);
  if (!status) return null;
  const isPosted = status === "posted";
  return (
    <span
      className={isPosted ? "collectionVisitPostedBadge" : "collectionVisitPendingBadge"}
      title={isPosted ? t("tallyPosted") : t("tallyPending")}
    >
      {isPosted ? t("tallyPosted") : t("tallyPending")}
    </span>
  );
}

function renderVisitHistoryLine(visit, t) {
  return (
    <>
      {formatVisitHistoryItem(visit, t)}
      {renderVisitTallyPostingBadge(visit, t)}
    </>
  );
}

function normalizeSalesmanKey(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function getSalesmanLabel(row) {
  return getCollectionSalesmanLabel(row);
}

function buildSalesmanOptions(rows) {
  return buildCollectionSalesmanOptions(rows);
}

function rowMatchesSalesmanSelection(row, selectedKeys) {
  if (!selectedKeys.size) return true;
  return selectedKeys.has(normalizeSalesmanKey(getSalesmanLabel(row)));
}

function useMobileLayout(breakpointPx = 700) {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const media = window.matchMedia(`(max-width: ${breakpointPx}px)`);
    const update = () => setIsMobile(media.matches);
    update();

    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }

    if (typeof media.addListener === "function") {
      media.addListener(update);
      return () => media.removeListener(update);
    }

    return undefined;
  }, [breakpointPx]);

  return isMobile;
}

function filterQueueRows(rows, customerFilter, selectedSalesmen) {
  const selectedSalesmanSet = new Set(selectedSalesmen);
  return (rows || []).filter((row) => (
    matchesCollectionCustomerQuery(row, customerFilter)
    && rowMatchesSalesmanSelection(row, selectedSalesmanSet)
  ));
}

function includesTextFilter(value, filter) {
  const query = String(filter || "").trim().toLowerCase();
  if (!query) return true;
  return String(value ?? "").toLowerCase().includes(query);
}

function matchesNumericFilter(value, filter) {
  const query = String(filter || "").trim();
  if (!query) return true;

  const numericValue = Number(value || 0);
  const gteMatch = query.match(/^>=?\s*(-?\d+(?:\.\d+)?)$/);
  if (gteMatch) {
    const threshold = Number(gteMatch[1]);
    return query.startsWith(">=") ? numericValue >= threshold : numericValue > threshold;
  }

  const lteMatch = query.match(/^<=?\s*(-?\d+(?:\.\d+)?)$/);
  if (lteMatch) {
    const threshold = Number(lteMatch[1]);
    return query.startsWith("<=") ? numericValue <= threshold : numericValue < threshold;
  }

  const normalizedQuery = query.replace(/,/g, "");
  const asNumber = Number(normalizedQuery);
  if (!Number.isNaN(asNumber) && normalizedQuery === String(asNumber)) {
    return numericValue === asNumber;
  }

  const formatted = Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return formatted.toLowerCase().includes(query.toLowerCase())
    || String(numericValue).includes(normalizedQuery);
}

function matchesMultiSelectFilter(selectedValues, actualValue) {
  if (!Array.isArray(selectedValues) || selectedValues.length === 0) return true;
  return selectedValues.includes(String(actualValue || "").trim());
}

function resolveLastVisitDateKey(row) {
  const savedAt = row?.latest_collection?.saved_at;
  if (!savedAt) return "";
  const parsed = new Date(savedAt);
  if (Number.isNaN(parsed.getTime())) return "";
  return getKsaDateString(parsed);
}

function matchesDateRangeFilter(dateKey, from, to) {
  const fromKey = String(from || "").trim();
  const toKey = String(to || "").trim();
  if (!fromKey && !toKey) return true;
  if (!dateKey) return false;
  if (fromKey && dateKey < fromKey) return false;
  if (toKey && dateKey > toKey) return false;
  return true;
}

function isEmptySortValue(value) {
  return value == null || value === "";
}

function compareCreditSortValues(left, right, sortKey) {
  const leftEmpty = isEmptySortValue(left);
  const rightEmpty = isEmptySortValue(right);
  if (leftEmpty && rightEmpty) return 0;
  if (leftEmpty) return 1;
  if (rightEmpty) return -1;

  if (CREDIT_SORT_NUMERIC_KEYS.has(sortKey)) {
    return Number(left) - Number(right);
  }

  return String(left).localeCompare(String(right), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function resolveCreditSortValue(row, sortKey, t) {
  switch (sortKey) {
    case "code":
      return String(row?.customer_code || "");
    case "customer":
      return String(row?.customer_name || row?.customer_code || "");
    case "salesman":
      return getSalesmanLabel(row) || "";
    case "cityArea":
      return `${row?.city || "-"} / ${row?.area || "-"}`;
    case "dueAmount":
      return resolveRowDueAmount(row);
    case "cash":
      return Number(row?.outstanding_cash || 0);
    case "receivedLast10Days":
      return Number(row?.received_last_10_days || 0);
    case "avgPayingDays":
      return row?.avg_days_to_pay == null || row?.avg_days_to_pay === ""
        ? null
        : Number(row.avg_days_to_pay);
    case "lastReceiptDate":
      return String(row?.last_receipt_date || "").trim();
    case "bucket30":
      return Number(row?.outstanding_0_30 || 0);
    case "bucket31to60":
      return Number(row?.outstanding_30_60 || 0);
    case "bucket61to90":
      return Number(row?.outstanding_61_90 || 0);
    case "bucket91to120":
      return Number(row?.outstanding_91_120 || 0);
    case "bucket120plus":
      return Number(row?.outstanding_above_120 || 0);
    case "maxOverdue":
      return Number(row?.max_overdue_days || 0);
    case "dueInvoices":
      return resolveRowDueInvoiceCount(row);
    case "probability":
      return PROBABILITY_SORT_RANK[resolveRowProbabilityKey(row)] ?? 0;
    case "lastOutcome":
      return formatOutcomeLabel(row?.latest_collection?.visit_outcome || row?.latest_collection?.payment_status, t);
    case "lastVisitRemark":
      return formatLatestCollectionVisitRemark(row?.latest_collection) || "";
    case "lastUpdate": {
      const savedAt = row?.latest_collection?.saved_at;
      if (!savedAt) return null;
      const ts = Date.parse(savedAt);
      return Number.isNaN(ts) ? null : ts;
    }
    default:
      return "";
  }
}

function sortCreditRows(rows, creditSort, t) {
  const sortKey = String(creditSort?.key || "").trim();
  if (!sortKey) return rows;
  const direction = creditSort?.dir === "desc" ? -1 : 1;
  return [...rows].sort((left, right) => (
    compareCreditSortValues(
      resolveCreditSortValue(left, sortKey, t),
      resolveCreditSortValue(right, sortKey, t),
      sortKey,
    ) * direction
  ));
}

function resolveRowDueAmount(row) {
  return resolveQueueReceivableAmount(row);
}

function resolveRowDueInvoiceCount(row) {
  const isNotDue = row?.queue_kind === "not_due";
  return Number(isNotDue ? row?.not_due_invoice_count : row?.due_invoice_count) || 0;
}

function resolveRowProbabilityKey(row) {
  if (row?.queue_kind === "not_due") return "na";
  const normalized = String(row?.probability_label || "").trim().toLowerCase();
  if (normalized === "high" || normalized === "medium" || normalized === "low") return normalized;
  return "na";
}

function resolveRowOutcomeKey(row) {
  return String(row?.latest_collection?.visit_outcome || row?.latest_collection?.payment_status || "").trim().toUpperCase();
}

function rowMatchesCreditColumnFilters(row, filters) {
  if (!includesTextFilter(row?.customer_code, filters.code)) return false;
  if (!includesTextFilter(row?.customer_name || row?.customer_code, filters.customer)) return false;
  if (!matchesMultiSelectFilter(filters.salesman, normalizeSalesmanKey(getSalesmanLabel(row)))) return false;
  if (!includesTextFilter(`${row?.city || "-"} / ${row?.area || "-"}`, filters.cityArea)) return false;
  if (!matchesNumericFilter(resolveRowDueAmount(row), filters.dueAmount)) return false;
  if (!matchesNumericFilter(row?.outstanding_cash, filters.cash)) return false;
  if (!matchesNumericFilter(row?.received_last_10_days, filters.receivedLast10Days)) return false;
  if (!matchesNumericFilter(row?.avg_days_to_pay, filters.avgPayingDays)) return false;
  if (!includesTextFilter(row?.last_receipt_date, filters.lastReceiptDate)) return false;
  if (!matchesNumericFilter(row?.outstanding_0_30, filters.bucket30)) return false;
  if (!matchesNumericFilter(row?.outstanding_30_60, filters.bucket31to60)) return false;
  if (!matchesNumericFilter(row?.outstanding_61_90, filters.bucket61to90)) return false;
  if (!matchesNumericFilter(row?.outstanding_91_120, filters.bucket91to120)) return false;
  if (!matchesNumericFilter(row?.outstanding_above_120, filters.bucket120plus)) return false;
  if (!matchesNumericFilter(row?.max_overdue_days, filters.maxOverdue)) return false;
  if (!matchesNumericFilter(resolveRowDueInvoiceCount(row), filters.dueInvoices)) return false;
  if (!matchesMultiSelectFilter(filters.probability, resolveRowProbabilityKey(row))) return false;
  if (!matchesMultiSelectFilter(filters.lastOutcome, resolveRowOutcomeKey(row))) return false;
  if (!includesTextFilter(formatLatestCollectionVisitRemark(row?.latest_collection), filters.lastVisitRemark)) return false;
  if (!matchesDateRangeFilter(resolveLastVisitDateKey(row), filters.lastUpdateFrom, filters.lastUpdateTo)) return false;
  return true;
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function toDateInputValue(value) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) return String(value).trim();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function formatDateOnly(value) {
  return formatKsaDateOnly(value, "");
}

function formatLastVisitDate(row) {
  const savedAt = row?.latest_collection?.saved_at;
  if (!savedAt) return "-";
  return formatDateOnly(savedAt) || formatKsaDateOnly(savedAt);
}

function getScheduledByLabel(row) {
  const name = String(row?.latest_collection?.scheduled_by_name || "").trim();
  if (name) return name;
  const id = String(row?.latest_collection?.scheduled_by_id || row?.latest_collection?.created_by || "").trim();
  return id || "-";
}

function getScheduledByKey(row) {
  return String(row?.latest_collection?.scheduled_by_id || row?.latest_collection?.created_by || "").trim();
}

function buildSchedulerViewerContext(schedulerScope) {
  if (!schedulerScope) return null;
  return {
    userId: schedulerScope.userId,
    canSeeAllSchedulers: schedulerScope.canSeeAllSchedulers,
    visibleSchedulerUserIds: schedulerScope.visibleSchedulerUserIds,
  };
}

function VisitRemarkCell({ row, t }) {
  const visit = row?.latest_collection;
  const arabic = String(visit?.remark_arabic || "").trim();
  const storedEnglish = String(visit?.remark_english || "").trim();
  const [english, setEnglish] = useState(() => (
    storedEnglish && storedEnglish !== arabic ? storedEnglish : ""
  ));

  useEffect(() => {
    let cancelled = false;

    async function loadEnglishRemark() {
      if (!arabic) {
        if (!cancelled) setEnglish(storedEnglish);
        return;
      }

      const resolved = await resolveEnglishRemark(arabic, storedEnglish);
      if (cancelled) return;

      setEnglish(resolved && resolved !== arabic ? resolved : "");
    }

    loadEnglishRemark();

    return () => {
      cancelled = true;
    };
  }, [arabic, storedEnglish, visit?.saved_at]);

  const primaryText = arabic || storedEnglish;
  if (!primaryText && !english) {
    return t("noVisitRemark");
  }

  return (
    <>
      <div>{primaryText}</div>
      {english ? <div className="moduleCode">{english}</div> : null}
    </>
  );
}

function LastVisitRemarkText({ row, t }) {
  const visit = row?.latest_collection;
  const arabic = String(visit?.remark_arabic || "").trim();
  const english = String(visit?.remark_english || "").trim();
  if (!arabic && !english) return t("noVisitRemark");
  return (
    <>
      <div>{arabic || english}</div>
      {arabic && english && english !== arabic ? <div className="moduleCode">{english}</div> : null}
    </>
  );
}

function determinePaymentStatus(visitOutcome, amountReceived, totalDueAmount) {
  if (visitOutcome === "FUNDS_RECEIVED") {
    return Number(amountReceived || 0) >= Number(totalDueAmount || 0) ? "PAID" : "PARTIAL";
  }
  if (visitOutcome === "ASKED_COME_LATER") return "PROMISED";
  return "NOT_PAID";
}

async function copyTextToClipboard(text) {
  const value = String(text || "").trim();
  if (!value || typeof document === "undefined") return false;

  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

const QUEUE_NETWORK_TIMEOUT_MS = 45000;

function queueHasRows(queues) {
  return collectionQueuesHaveRows(queues);
}

function buildInitialForm() {
  return {
    visitOutcome: "",
    amountReceived: "",
    receiptMode: "",
    nextVisitAt: "",
    remarkArabic: "",
    remarkEnglish: "",
    legalNote: "",
    paymentCopy: null,
    receiptCopy: null,
  };
}

function collectionFormIsDirty(form, row) {
  if (!row || !form) return false;
  const initial = buildInitialForm();
  const keys = ["visitOutcome", "amountReceived", "receiptMode", "nextVisitAt", "remarkArabic", "remarkEnglish", "legalNote"];
  if (keys.some((key) => String(form[key] || "") !== String(initial[key] || ""))) return true;
  return Boolean(form.paymentCopy || form.receiptCopy);
}

export default function PaymentCollectionsView({ view = "due" }) {
  const { language, dir, setLanguage } = useAppLanguage();
  const { access } = useModuleAccess();
  const t = translate(language, TEXT);
  const canViewVisitReports = isManagementRole(access.role);
  const [loading, setLoading] = useState(true);
  const [refreshingQueue, setRefreshingQueue] = useState(false);
  const [queueFromCache, setQueueFromCache] = useState(false);
  const [queueOffline, setQueueOffline] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [error, setError] = useState("");
  const [dueCustomers, setDueCustomers] = useState([]);
  const [notDueCustomers, setNotDueCustomers] = useState([]);
  const [legalCustomers, setLegalCustomers] = useState([]);
  const [form, setForm] = useState(buildInitialForm());
  const [showPaymentCopy, setShowPaymentCopy] = useState(false);
  const [savingCustomerCode, setSavingCustomerCode] = useState("");
  const [collectionSavePhase, setCollectionSavePhase] = useState("idle");
  const [legalBusyCode, setLegalBusyCode] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [selectedSalesmen, setSelectedSalesmen] = useState([]);
  const [selectedSchedulers, setSelectedSchedulers] = useState([]);
  const [schedulerScope, setSchedulerScope] = useState(null);
  const [activeRowKey, setActiveRowKey] = useState("");
  const [collectionSchemes, setCollectionSchemes] = useState([]);
  const [summaryForWhatsApp, setSummaryForWhatsApp] = useState("");
  const [whatsappShareFiles, setWhatsappShareFiles] = useState([]);
  const [copyStatus, setCopyStatus] = useState("");
  const [isTranslating, setIsTranslating] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [visitReportRow, setVisitReportRow] = useState(null);
  const [visitReportText, setVisitReportText] = useState("");
  const [visitReportLoading, setVisitReportLoading] = useState(false);
  const [locationPrompt, setLocationPrompt] = useState(null);
  const [todayVisitCount, setTodayVisitCount] = useState(0);
  const [expandedRevisitDates, setExpandedRevisitDates] = useState(() => new Set());
  const [creditColumnFilters, setCreditColumnFilters] = useState(EMPTY_CREDIT_COLUMN_FILTERS);
  const [creditSort, setCreditSort] = useState({ key: "", dir: "asc" });
  const [exportingDueQueue, setExportingDueQueue] = useState(false);
  const [advanceLookupBusy, setAdvanceLookupBusy] = useState(false);
  const isMobileLayout = useMobileLayout();
  const locationPromptResolverRef = useRef(null);
  const recognitionRef = useRef(null);
  const loadSeqRef = useRef(0);
  const queueRefreshWatchdogRef = useRef(0);
  const queuesRef = useRef({ dueCustomers: [], notDueCustomers: [], legalCustomers: [] });
  const pendingSyncCountRef = useRef(0);
  const activeRowKeyRef = useRef("");
  const errorRef = useRef("");
  const queueOfflineRef = useRef(false);
  const urlCustomerFilterAppliedRef = useRef(false);
  const prefilledCollectionOpenedRef = useRef(false);
  const advanceLookupAttemptedRef = useRef("");
  const workingHoursEntriesRef = useRef([]);
  const avgDaysPrefetchByCodeRef = useRef(new Map());
  const avgDaysResolvedByCodeRef = useRef(new Map());
  const { showPopup } = useAppPopup();

  usePopupMessages({ error });

  useEffect(() => {
    queuesRef.current = { dueCustomers, notDueCustomers, legalCustomers };
  }, [dueCustomers, legalCustomers, notDueCustomers]);

  useEffect(() => {
    pendingSyncCountRef.current = pendingSyncCount;
  }, [pendingSyncCount]);

  useEffect(() => {
    let cancelled = false;
    loadPricePayload("/api/pricing/cache", PRICE_CACHE_KEY)
      .then((parsed) => {
        if (!cancelled) setCollectionSchemes(parsed.schemes || []);
      })
      .catch(() => {
        if (!cancelled) setCollectionSchemes([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    activeRowKeyRef.current = activeRowKey;
  }, [activeRowKey]);

  function rememberCollectionAvgDays(codeKey, avgDays) {
    if (!codeKey || !avgDays) return;
    avgDaysResolvedByCodeRef.current.set(codeKey, avgDays);
    const apply = (current) => (current || []).map((row) => {
      if (String(row?.customer_code || "").trim().toUpperCase() !== codeKey) return row;
      return {
        ...row,
        avg_days_to_pay: avgDays.avgDaysToPay ?? row.avg_days_to_pay ?? null,
        avg_days_to_pay_6m: avgDays.avgDaysToPay6m ?? row.avg_days_to_pay_6m ?? null,
      };
    });
    setDueCustomers(apply);
    setNotDueCustomers(apply);
    setLegalCustomers(apply);
  }

  useEffect(() => {
    if (!activeRowKey) return undefined;
    const row = [
      ...(queuesRef.current.dueCustomers || []),
      ...(queuesRef.current.notDueCustomers || []),
      ...(queuesRef.current.legalCustomers || []),
    ].find((item) => rowKey(item) === activeRowKey);
    const codeKey = String(row?.customer_code || "").trim().toUpperCase();
    if (!codeKey || resolveLocalAvgDaysToPay(row) || avgDaysResolvedByCodeRef.current.has(codeKey)) {
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        const client = getSupabaseClient();
        if (!client) return;
        const session = await resolveAuthSession(client, 8000);
        if (!session?.access_token || cancelled) return;
        const existingPromise = avgDaysPrefetchByCodeRef.current.get(codeKey);
        const promise = existingPromise || prefetchCustomerAvgDaysForVisit({
          accessToken: session.access_token,
          customerCode: row.customer_code,
          customerName: row.customer_name || "",
        });
        if (!existingPromise) avgDaysPrefetchByCodeRef.current.set(codeKey, promise);
        try {
          const avgDays = await promise;
          if (!avgDays || cancelled) return;
          rememberCollectionAvgDays(codeKey, avgDays);
        } finally {
          if (avgDaysPrefetchByCodeRef.current.get(codeKey) === promise) {
            avgDaysPrefetchByCodeRef.current.delete(codeKey);
          }
        }
      } catch {
        // Avg days stays optional until save resolves it.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeRowKey]);

  useEffect(() => {
    errorRef.current = error;
  }, [error]);

  useEffect(() => {
    queueOfflineRef.current = queueOffline;
  }, [queueOffline]);

  const refreshTodayVisitCount = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.user?.id) return;
      const [count, hoursEntries] = await Promise.all([
        fetchTodayCollectionVisitCount(supabase, session.user.id),
        loadTodayWorkingHoursEntries(supabase, session.user.id).catch(() => []),
      ]);
      setTodayVisitCount(count);
      if (Array.isArray(hoursEntries)) {
        workingHoursEntriesRef.current = hoursEntries;
      }
    } catch {
      // Ignore count lookup failures for WhatsApp preview.
    }
  }, []);

  const localizeApiMessage = (message) => {
    const text = String(message || "").trim();
    if (!text) return "";
    if (text.includes("Please login again")) return t("msgLoginAgain");
    if (text.includes("Please select visit outcome")) return t("msgSelectOutcome");
    if (text.includes("Amount received is required")) return t("msgAmountRequired");
    if (text.includes("Mode of receipt is required")) return t("msgModeRequired");
    if (text.includes("Receipt copy is compulsory")) return t("msgReceiptRequired");
    if (text.includes("Next visit date is required") || text.includes("Next visit is required")) return t("msgNextVisitRequired");
    if (text.includes("Remark is required when full overdue is not received")) return t("msgRemarkRequired");
    if (text.includes("Next visit date cannot be in the past")) return t("msgNextVisitPast");
    if (text.includes("GPS is required") || text === GPS_REQUIRED_ERROR) return t("msgGpsRequired");
    if (text.includes("Unable to save collection visit")) return t("msgSaveFailed");
    if (text.includes("timed out") || text.toLowerCase().includes("abort")) return t("msgRequestTimeout");
    if (text.includes("Reading the attached file") || text.includes("Reading this photo") || text.includes("Compressing this photo")) {
      return t("msgRequestTimeout");
    }
    if (text.toLowerCase().includes("bucket not found") || text.includes("File storage is not configured")) {
      return t("msgStorageUnavailable");
    }
    if (text.includes("too large") || text.includes("Payload Too Large")) return t("msgUploadTooLarge");
    if (text.includes("photo format is not supported") || text.includes("Unable to read this photo")) {
      return t("msgUnsupportedPhoto");
    }
    if (text.includes("Customer record is missing")) return t("msgCustomerMissing");
    if (text.includes("No customer matches that name")) return t("advanceNameNotFound");
    if (text.includes("Several customers match that name")) return t("advanceNameAmbiguous");
    if (text.includes("Unable to update legal transfer status")) return t("msgLegalUpdateFailed");
    return text;
  };

  const rowKey = (row) => String(row?.queue_key || row?.customer_code || row?.customer_name || "").trim();

  function toggleSalesman(optionKey) {
    setSelectedSalesmen((current) => (
      current.includes(optionKey)
        ? current.filter((value) => value !== optionKey)
        : [...current, optionKey]
    ));
  }

  function toggleAllSalesmen() {
    setSelectedSalesmen((current) => (
      current.length === salesmanOptions.length
        ? []
        : salesmanOptions.map((option) => option.key)
    ));
  }

  function toggleScheduler(optionKey) {
    setSelectedSchedulers((current) => (
      current.includes(optionKey)
        ? current.filter((value) => value !== optionKey)
        : [...current, optionKey]
    ));
  }

  function toggleAllSchedulers() {
    setSelectedSchedulers((current) => (
      current.length === scheduledRevisitSchedulerOptions.length
        ? []
        : scheduledRevisitSchedulerOptions.map((option) => option.key)
    ));
  }

  const supabaseClient = getSupabaseClient();
  const activeRow = useMemo(() => {
    return [...dueCustomers, ...notDueCustomers, ...legalCustomers].find((row) => rowKey(row) === activeRowKey) || null;
  }, [activeRowKey, dueCustomers, legalCustomers, notDueCustomers]);
  const collectionEntryOpen = Boolean(savingCustomerCode) || (Boolean(activeRowKey) && collectionFormIsDirty(form, activeRow));
  useUnsavedEntryGuard(collectionEntryOpen);

  // Reset the visit form only when the selected customer changes.
  // Do not depend on `activeRow` — background queue refreshes replace that
  // object and were wiping in-progress Funds Received entry (looked like a reload loop).
  useEffect(() => {
    setShowPaymentCopy(false);
    if (activeRow?.is_advance_entry) {
      setForm(applyFundsReceivedDefaults({
        ...buildInitialForm(),
        visitOutcome: "FUNDS_RECEIVED",
      }, activeRow, getTodayDateKey()));
      return;
    }
    setForm(buildInitialForm());
  }, [activeRowKey]);

  useEffect(() => {
    setSummaryForWhatsApp("");
    setCopyStatus("");
    setWhatsappShareFiles([]);
  }, [activeRowKey]);

  useEffect(() => {
    if (!activeRowKey || typeof window === "undefined") return undefined;

    const timer = window.setTimeout(() => {
      const detail = document.getElementById(`collector-detail-${activeRowKey}`);
      detail?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);

    return () => window.clearTimeout(timer);
  }, [activeRowKey]);

  useEffect(() => {
    setSummaryForWhatsApp("");
    setCopyStatus("");
  }, [language]);

  async function applyQueuePayload(payload, preferredKey = "") {
    const due = Array.isArray(payload.dueCustomers) ? payload.dueCustomers : [];
    const notDue = Array.isArray(payload.notDueCustomers) ? payload.notDueCustomers : [];
    const legal = Array.isArray(payload.legalCustomers) ? payload.legalCustomers : [];
    setDueCustomers(due);
    setNotDueCustomers(notDue);
    setLegalCustomers(legal);
    if (payload.schedulerScope) {
      setSchedulerScope(payload.schedulerScope);
    }

    const allRows = [...due, ...notDue, ...legal];
    if (preferredKey) {
      const preferred = allRows.find((row) => rowKey(row) === preferredKey);
      setActiveRowKey(preferred ? preferredKey : rowKey(allRows[0] || {}));
    }

    return { dueCustomers: due, notDueCustomers: notDue, legalCustomers: legal };
  }

  async function loadQueue(preferredKey = "", options = {}) {
    const supabase = getSupabaseClient();
    const seq = ++loadSeqRef.current;
    const forceRefresh = Boolean(options.forceRefresh);

    if (!supabase) {
      setLoading(false);
      showPopup({ message: t("msgSupabaseMissing"), variant: "error" });
      return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };
    }

    setError("");
    window.clearTimeout(queueRefreshWatchdogRef.current);
    queueRefreshWatchdogRef.current = 0;

    let cachedResult = null;
    let keepWatchdog = false;
    let watchdog = 0;

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (loadSeqRef.current !== seq) return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };

      if (!session?.access_token || !session?.user?.id) throw new Error("Please login again.");

      let cachedQueues = forceRefresh ? null : await readCollectionQueuesForUser(session.user.id);
      if (loadSeqRef.current !== seq) return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (!forceRefresh && !queueHasRows(cachedQueues) && getDataRefreshStatus().active && !offline) {
        setLoading(true);
        cachedQueues = await waitForHydratedCollectionQueues(session.user.id);
        if (loadSeqRef.current !== seq) return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };
      }
      if (queueHasRows(cachedQueues)) {
        cachedResult = await applyQueuePayload(cachedQueues, preferredKey);
        setQueueFromCache(true);
        setQueueOffline(offline);
        setLoading(false);
        if (offline) {
          setRefreshingQueue(false);
          setError("");
          return cachedResult;
        }
        setRefreshingQueue(true);
      } else {
        setLoading(true);
      }

      watchdog = window.setTimeout(() => {
        if (loadSeqRef.current !== seq) return;
        if (queueRefreshWatchdogRef.current === watchdog) {
          queueRefreshWatchdogRef.current = 0;
        }
        setLoading(false);
        setRefreshingQueue(false);
        const hasSavedQueue = Boolean(cachedResult) || queueHasRows(queuesRef.current);
        if (!hasSavedQueue) {
          setError((current) => current || t("msgQueueLoadTimeout"));
        }
      }, QUEUE_NETWORK_TIMEOUT_MS);
      queueRefreshWatchdogRef.current = watchdog;

      const queueResult = await fetchCollectionQueuesCached(session.access_token, session.user.id, {
        forceRefresh,
        onUpdate: (freshQueues) => {
          if (loadSeqRef.current !== seq) return;
          if (queueRefreshWatchdogRef.current === watchdog) {
            window.clearTimeout(watchdog);
            queueRefreshWatchdogRef.current = 0;
          }
          applyQueuePayload(freshQueues, preferredKey);
          setQueueFromCache(false);
          setQueueOffline(false);
          setRefreshingQueue(false);
          setError("");
        },
      });

      if (loadSeqRef.current !== seq) return cachedResult || queueResult.queues;

      const result = await applyQueuePayload({
        ...queueResult.queues,
        schedulerScope: queueResult.queues?.schedulerScope || queueResult.schedulerScope || null,
      }, preferredKey);
      setQueueFromCache(Boolean(queueResult.fromCache));
      setQueueOffline(Boolean(queueResult.offline));
      keepWatchdog = Boolean(queueResult.fromCache && queueResult.stale && !queueResult.offline);
      setRefreshingQueue(keepWatchdog);
      setError("");
      return result;
    } catch (err) {
      if (loadSeqRef.current !== seq) return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };

      if (cachedResult || queueHasRows(queuesRef.current)) {
        setQueueFromCache(true);
        setQueueOffline(typeof navigator !== "undefined" && !navigator.onLine);
        setRefreshingQueue(false);
        setError("");
        return cachedResult || queuesRef.current;
      }

      const message = String(err.message || "");
      // Re-check after awaits — the phone may have come back online while the
      // failed request was settling, which previously left the offline-only
      // message up under an Online status bar.
      const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
      if (offlineNow) {
        setError(t("offlineQueueMissing"));
      } else if (message === "SESSION_TIMEOUT") {
        setError("Session check timed out. Please refresh the page or login again.");
      } else if (message.includes("timed out") || /offline|not available on the device/i.test(message)) {
        setError(t("msgQueueLoadTimeout"));
      } else {
        setError(localizeApiMessage(message || "Unable to load payment collection queue."));
      }
      setDueCustomers([]);
      setNotDueCustomers([]);
      setLegalCustomers([]);
      return { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };
    } finally {
      if (!keepWatchdog && queueRefreshWatchdogRef.current === watchdog) {
        window.clearTimeout(watchdog);
        queueRefreshWatchdogRef.current = 0;
        if (loadSeqRef.current === seq) {
          setRefreshingQueue(false);
        }
      }
      if (loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }

  async function lookupAdvanceCustomerForFilter(rawQuery = customerFilter, { openRow = true, silent = false } = {}) {
    const query = String(rawQuery || "").trim();
    if (!query) return null;

    const existing = [...dueCustomers, ...notDueCustomers, ...legalCustomers].find((row) => (
      matchesCollectionCustomerQuery(row, query)
    ));
    if (existing) {
      if (openRow) setActiveRowKey(rowKey(existing));
      return existing;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      if (!silent) showPopup({ message: t("msgSupabaseMissing"), variant: "error" });
      return null;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (!silent) showPopup({ message: t("advanceLookupFailed"), variant: "error" });
      return null;
    }

    setAdvanceLookupBusy(true);
    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const params = new URLSearchParams({ customer_code: query });
      const response = await fetch(`/api/payment-collections?${params.toString()}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || t("advanceLookupFailed"));
      }

      const advanceRow = payload.advanceCustomer
        || [...(payload.dueCustomers || []), ...(payload.notDueCustomers || []), ...(payload.legalCustomers || [])]
          .find((row) => matchesCollectionCustomerQuery(row, query));
      if (!advanceRow) {
        throw new Error(t("advanceLookupFailed"));
      }

      await applyQueuePayload({
        dueCustomers: Array.isArray(payload.dueCustomers) ? payload.dueCustomers : [],
        notDueCustomers: Array.isArray(payload.notDueCustomers) ? payload.notDueCustomers : [],
        legalCustomers: Array.isArray(payload.legalCustomers) ? payload.legalCustomers : [],
      }, openRow ? rowKey(advanceRow) : undefined);
      setCustomerFilter(String(advanceRow.customer_code || query).trim());
      setError("");
      return advanceRow;
    } catch (err) {
      if (!silent) {
        showPopup({
          message: localizeApiMessage(err?.message || t("advanceLookupFailed")),
          variant: "error",
        });
      }
      return null;
    } finally {
      setAdvanceLookupBusy(false);
    }
  }

  async function persistOptimisticVisitSave(row, visitDetails, userId, scope) {
    const latestCollection = buildOptimisticLatestCollection(row, visitDetails);
    const patchedQueues = patchCollectionQueuesWithOptimisticVisit(
      queuesRef.current,
      row.customer_code,
      latestCollection,
    );

    queuesRef.current = patchedQueues;
    await applyQueuePayload(patchedQueues, rowKey(row));
    await writeCollectionQueuesForUser(userId, scope, patchedQueues);
    await incrementLocalCollectionVisitCount(userId);
    return latestCollection;
  }

  async function refreshPendingSyncCount() {
    try {
      const count = await countCollectionPendingSync();
      setPendingSyncCount(count);
      return count;
    } catch {
      setPendingSyncCount(0);
      return 0;
    }
  }

  useEffect(() => {
    loadQueue();
    refreshTodayVisitCount();
    refreshPendingSyncCount();

    const onSnapshotHydrated = () => {
      loadQueue();
    };
    const onQueueChanged = async () => {
      const previousCount = pendingSyncCountRef.current;
      const nextCount = await refreshPendingSyncCount();
      if (previousCount > 0 && nextCount < previousCount) {
        void loadQueue(activeRowKeyRef.current);
        refreshTodayVisitCount();
      }
    };
    // Reconnect used to only refresh pending-sync counts. After a brief offline
    // miss (no device queue yet), the status bar flipped to Online while the
    // "No saved collection queue" error stayed up. Reload whenever reconnect
    // finds an error, an offline banner, or an empty queue.
    const onOnline = () => {
      void (async () => {
        try {
          await requeueFailedCollectionVisits();
          const supabase = getSupabaseClient();
          const session = supabase ? await resolveAuthSession(supabase, 4000) : null;
          if (session?.access_token) {
            await processOfflineQueue(async () => session.access_token);
          }
        } catch {
          // Best-effort: still refresh the pending count below.
        }
        await refreshPendingSyncCount();
        const needsReload = Boolean(errorRef.current)
          || queueOfflineRef.current
          || !queueHasRows(queuesRef.current);
        if (needsReload) {
          void loadQueue(activeRowKeyRef.current);
        }
      })();
    };

    window.addEventListener("madiba-mobile-snapshot-hydrated", onSnapshotHydrated);
    window.addEventListener("madiba-offline-queue-changed", onQueueChanged);
    window.addEventListener("online", onOnline);
    return () => {
      loadSeqRef.current += 1;
      window.clearTimeout(queueRefreshWatchdogRef.current);
      queueRefreshWatchdogRef.current = 0;
      window.removeEventListener("madiba-mobile-snapshot-hydrated", onSnapshotHydrated);
      window.removeEventListener("madiba-offline-queue-changed", onQueueChanged);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const salesmanOptions = useMemo(
    () => buildSalesmanOptions([...dueCustomers, ...notDueCustomers, ...legalCustomers]),
    [dueCustomers, legalCustomers, notDueCustomers],
  );

  const queueToday = useMemo(() => new Date().toISOString().slice(0, 10), []);

  function keepRowInActiveDueQueue(row) {
    const key = rowKey(row);
    if (activeRowKey && key === activeRowKey) return true;
    // Cash-only customers live in the cash subsection; mixed cash+credit customers stay in both.
    if (isCashOnlyQueueCustomer(row, queueToday)) return false;
    return true;
  }

  const filteredDueRows = useMemo(
    () => mergeLegalMatchesIntoDueRows(
      filterQueueRows(dueCustomers, customerFilter, selectedSalesmen),
      filterQueueRows(legalCustomers, customerFilter, selectedSalesmen),
      customerFilter,
    ),
    [customerFilter, dueCustomers, legalCustomers, selectedSalesmen],
  );

  const cashQueueSourceRows = useMemo(() => {
    if (view !== "due") return [];
    const sourceRows = filterQueueRows(
      [...dueCustomers, ...notDueCustomers],
      customerFilter,
      selectedSalesmen,
    );
    return sortCashQueueCustomers(
      sourceRows.filter((row) => isCashQueueCustomer(row, queueToday)),
    );
  }, [customerFilter, dueCustomers, notDueCustomers, queueToday, selectedSalesmen, view]);

  const visibleRows = useMemo(
    () => (view === "legal"
      ? filterQueueRows(legalCustomers, customerFilter, selectedSalesmen)
      : filteredDueRows.filter((row) => keepRowInActiveDueQueue(row))),
    [activeRowKey, customerFilter, filteredDueRows, legalCustomers, queueToday, selectedSalesmen, view],
  );

  const visibleNotDueRows = useMemo(
    () => (view === "due"
      ? filterQueueRows(notDueCustomers, customerFilter, selectedSalesmen)
        .filter((row) => keepRowInActiveDueQueue(row))
      : []),
    [activeRowKey, customerFilter, notDueCustomers, queueToday, selectedSalesmen, view],
  );

  const scheduledRevisitSourceRows = useMemo(() => {
    if (view !== "due") return [];
    const viewer = buildSchedulerViewerContext(schedulerScope);
    return filterQueueRows([...dueCustomers, ...notDueCustomers], customerFilter, selectedSalesmen)
      .filter((row) => isScheduledRevisitQueueCustomer(row, queueToday))
      .filter((row) => !viewer || canViewerSeeScheduledRevisit(row?.latest_collection, null, viewer))
      .sort((left, right) => (
        toDateInputValue(scheduledRevisitDate(left))
          .localeCompare(toDateInputValue(scheduledRevisitDate(right)))
      ));
  }, [customerFilter, dueCustomers, notDueCustomers, queueToday, schedulerScope, selectedSalesmen, view]);

  const scheduledRevisitSchedulerOptions = useMemo(() => {
    if (schedulerScope?.canSeeAllSchedulers) {
      const options = new Map();
      scheduledRevisitSourceRows.forEach((row) => {
        const key = getScheduledByKey(row);
        const label = getScheduledByLabel(row);
        if (!key || label === "-") return;
        if (!options.has(key)) {
          options.set(key, { key, label });
        }
      });
      return [...options.values()].sort((left, right) => left.label.localeCompare(right.label));
    }

    return (schedulerScope?.visibleSchedulers || [])
      .map((entry) => ({ key: entry.id, label: entry.label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [scheduledRevisitSourceRows, schedulerScope]);

  const scheduledRevisitRows = useMemo(() => {
    if (schedulerScope?.canSeeAllSchedulers) {
      if (selectedSchedulers.length === 0) return scheduledRevisitSourceRows;
      const selected = new Set(selectedSchedulers);
      return scheduledRevisitSourceRows.filter((row) => selected.has(getScheduledByKey(row)));
    }

    const defaultSelection = schedulerScope?.visibleSchedulerUserIds || [];
    const activeSelection = selectedSchedulers.length > 0 ? selectedSchedulers : defaultSelection;
    if (activeSelection.length === 0) return scheduledRevisitSourceRows;
    const selected = new Set(activeSelection);
    return scheduledRevisitSourceRows.filter((row) => selected.has(getScheduledByKey(row)));
  }, [scheduledRevisitSourceRows, schedulerScope, selectedSchedulers]);

  const scheduledRevisitGroups = useMemo(() => {
    const groups = new Map();
    const todayKey = getScheduleTodayKey();

    scheduledRevisitRows.forEach((row) => {
      const dateKey = toDateInputValue(scheduledRevisitDate(row));
      if (!isScheduleDateInWindow(dateKey, todayKey)) return;

      if (!groups.has(dateKey)) {
        groups.set(dateKey, []);
      }
      groups.get(dateKey).push(row);
    });

    return [...groups.entries()].map(([dateKey, rows]) => ({
      dateKey,
      dateLabel: formatDateOnly(dateKey),
      rows,
    }));
  }, [scheduledRevisitRows]);

  function toggleRevisitDateGroup(dateKey) {
    setExpandedRevisitDates((current) => {
      const next = new Set(current);
      if (next.has(dateKey)) {
        next.delete(dateKey);
      } else {
        next.add(dateKey);
      }
      return next;
    });
  }

  const tableRows = useMemo(() => {
    const applyColumnFilters = (rows) => (
      rows.filter((row) => rowMatchesCreditColumnFilters(row, creditColumnFilters))
    );
    const applySort = (rows) => sortCreditRows(rows, creditSort, t);

    if (view !== "due") {
      return applySort(applyColumnFilters(visibleRows)).map((row) => ({ type: "customer", row }));
    }

    const filteredDue = applySort(applyColumnFilters(visibleRows));
    const filteredNotDue = applySort(applyColumnFilters(visibleNotDueRows));
    const items = filteredDue.map((row) => ({ type: "customer", row }));
    if (filteredNotDue.length > 0) {
      items.push({ type: "separator" });
      filteredNotDue.forEach((row) => items.push({ type: "customer", row }));
    }
    return items;
  }, [creditColumnFilters, creditSort, t, visibleNotDueRows, visibleRows, view]);

  function toggleCreditSort(sortKey) {
    setCreditSort((current) => {
      if (current.key !== sortKey) return { key: sortKey, dir: "asc" };
      if (current.dir === "asc") return { key: sortKey, dir: "desc" };
      return { key: "", dir: "asc" };
    });
  }

  function renderCreditSortHeader(sortKey, label) {
    const active = creditSort.key === sortKey;
    const indicator = active ? (creditSort.dir === "asc" ? " ▲" : " ▼") : "";
    return (
      <th aria-sort={active ? (creditSort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          className="moduleCollectorSortButton"
          title={t("sortByColumn")}
          aria-label={`${label}. ${t("sortByColumn")}`}
          onClick={() => toggleCreditSort(sortKey)}
        >
          <span>{label}</span>
          {indicator ? <span aria-hidden="true">{indicator}</span> : null}
        </button>
      </th>
    );
  }

  const creditQueueCount = useMemo(
    () => tableRows.filter((item) => item.type === "customer").length,
    [tableRows],
  );

  const cashQueuePriorityByKey = useMemo(() => {
    const priorities = new Map();
    cashQueueSourceRows.forEach((row, index) => {
      priorities.set(rowKey(row), index + 1);
    });
    return priorities;
  }, [cashQueueSourceRows]);

  const dueQueuePriorityByCode = useMemo(
    () => buildVisibleDueQueuePriorityMap(dueCustomers, queueToday),
    [dueCustomers, queueToday],
  );

  const nearestCustomerSourceRows = useMemo(
    () => [...dueCustomers, ...notDueCustomers],
    [dueCustomers, notDueCustomers],
  );

  const {
    suggestions: nearestCustomerSuggestions,
    loading: nearestCustomersLoading,
    locationUnavailable: nearestCustomersUnavailable,
    refresh: refreshNearestCustomers,
  } = useNearestCustomerSuggestions(nearestCustomerSourceRows);

  const openNearestCustomer = useCallback((customer) => {
    const code = String(customer?.customer_code || "").trim().toUpperCase();
    const row = nearestCustomerSourceRows.find(
      (entry) => String(entry.customer_code || "").trim().toUpperCase() === code,
    );
    if (!row) return;

    const key = rowKey(row);
    setActiveRowKey(key);
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        document.getElementById(`collector-detail-${key}`)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    }
  }, [nearestCustomerSourceRows]);

  useEffect(() => {
    if (urlCustomerFilterAppliedRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const query = String(params.get("customer") || params.get("customer_code") || "").trim();
    urlCustomerFilterAppliedRef.current = true;
    if (query) setCustomerFilter(query);
  }, []);

  useEffect(() => {
    if (prefilledCollectionOpenedRef.current || loading || advanceLookupBusy || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const query = String(params.get("customer") || params.get("customer_code") || "").trim();
    if (!query) {
      prefilledCollectionOpenedRef.current = true;
      return;
    }
    if (String(customerFilter || "").trim() !== query) return;

    const match = [...dueCustomers, ...notDueCustomers, ...legalCustomers].find((row) => (
      matchesCollectionCustomerQuery(row, query)
    ));
    if (match) {
      prefilledCollectionOpenedRef.current = true;
      setActiveRowKey(rowKey(match));
      return;
    }

    if (advanceLookupAttemptedRef.current === query) return;
    advanceLookupAttemptedRef.current = query;
    prefilledCollectionOpenedRef.current = true;
    void lookupAdvanceCustomerForFilter(query, { openRow: true });
  }, [loading, advanceLookupBusy, customerFilter, dueCustomers, notDueCustomers, legalCustomers]);

  useEffect(() => {
    if (loading || advanceLookupBusy || view !== "due") return;
    const query = String(customerFilter || "").trim();
    if (!query || query.length < 2) return;
    if (visibleRows.length > 0 || visibleNotDueRows.length > 0) return;
    if (advanceLookupAttemptedRef.current === query) return;

    const timer = window.setTimeout(() => {
      if (advanceLookupAttemptedRef.current === query) return;
      advanceLookupAttemptedRef.current = query;
      void lookupAdvanceCustomerForFilter(query, {
        openRow: true,
        silent: !shouldAutoLookupCollectionCustomer(query),
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    advanceLookupBusy,
    customerFilter,
    loading,
    view,
    visibleNotDueRows.length,
    visibleRows.length,
  ]);

  const allSalesmenSelected = salesmanOptions.length > 0 && selectedSalesmen.length === salesmanOptions.length;
  const allSchedulersSelected = scheduledRevisitSchedulerOptions.length > 0
    && selectedSchedulers.length === scheduledRevisitSchedulerOptions.length;

  useEffect(() => {
    const text = String(form.remarkArabic || "").trim();
    if (!activeRowKey || !text) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsTranslating(true);
      try {
        const response = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, from: "ar", to: "en" }),
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && payload.success && payload.translatedText) {
          const translated = String(payload.translatedText).trim();
          setForm((current) => {
            // Only apply if Arabic is still the text we translated (race-safe).
            // Always overwrite English when Arabic changed — do not keep a
            // previous English remark that no longer matches.
            if (String(current.remarkArabic || "").trim() !== text) return current;
            if (String(current.remarkEnglish || "").trim() === translated) return current;
            return { ...current, remarkEnglish: translated };
          });
        }
      } catch (error) {
        if (error?.name === "AbortError") return;
      } finally {
        if (!controller.signal.aborted) setIsTranslating(false);
      }
    }, 700);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [form.remarkArabic, activeRowKey]);

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Collections unavailable"
        message="The payment collections screen needs Supabase credentials to load customer queues."
      />
    );
  }

  async function exportDueCollectionQueue() {
    setExportingDueQueue(true);
    setError("");

    try {
      const XLSX = await import("xlsx");
      const { summaryRows, invoiceRows, cashRows } = buildDueCollectionQueueExport({
        dueCustomers,
        notDueCustomers,
        queueToday,
        priorityByCode: dueQueuePriorityByCode,
        keepRow: (row) => !isCashOnlyQueueCustomer(row, queueToday),
      });

      const workbook = { Sheets: {}, SheetNames: [] };

      workbook.Sheets.Customers = XLSX.utils.json_to_sheet(summaryRows);
      workbook.SheetNames.push("Customers");

      if (invoiceRows.length > 0) {
        workbook.Sheets["Pending Invoices"] = XLSX.utils.json_to_sheet(invoiceRows);
        workbook.SheetNames.push("Pending Invoices");
      }

      if (cashRows.length > 0) {
        workbook.Sheets["Cash Due"] = XLSX.utils.json_to_sheet(cashRows);
        workbook.SheetNames.push("Cash Due");
      }

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      XLSX.writeFile(workbook, `due-collection-queue-${stamp}.xlsx`);
    } catch {
      setError(t("msgDownloadFailed"));
    } finally {
      setExportingDueQueue(false);
    }
  }

  async function openVisitReport(row) {
    if (!row?.latest_collection?.saved_at) return;

    setVisitReportRow(row);
    setVisitReportLoading(true);
    setVisitReportText("");

    try {
      setVisitReportText(await buildVisitReportText(row, t));
    } finally {
      setVisitReportLoading(false);
    }
  }

  function promptCustomerLocationChoice(promptDetails) {
    return new Promise((resolve) => {
      locationPromptResolverRef.current = resolve;
      setLocationPrompt(promptDetails);
    });
  }

  function finishLocationPrompt(choice) {
    setLocationPrompt(null);
    const resolve = locationPromptResolverRef.current;
    locationPromptResolverRef.current = null;
    resolve?.(choice);
  }

  async function resolveLocationUpdateBeforeAction({
    customerCode,
    customerName,
    entryLocation,
    accessToken,
    customer = null,
  }) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const promptDetails = await evaluateCustomerLocationUpdatePrompt({
      language,
      customerCode,
      customerName,
      entryLocation,
      accessToken,
      customer,
      skipReverseGeocode: offline,
    });
    if (!promptDetails) {
      return { choice: CUSTOMER_LOCATION_UPDATE_SKIP, customer };
    }

    const choice = await promptCustomerLocationChoice(promptDetails);
    let nextCustomer = customer;
    if (promptDetails.reportOnlyBlocked || choice === CUSTOMER_LOCATION_UPDATE_REPORT_ONLY) {
      return { choice: CUSTOMER_LOCATION_UPDATE_REPORT_ONLY, customer };
    }
    if (choice === CUSTOMER_LOCATION_UPDATE_UPDATE) {
      try {
        await applyCustomerLocationUpdateFromPrompt(promptDetails);
      } catch (locationError) {
        // Location sync is best-effort; do not block the collection save.
        console.warn("Customer location update skipped", locationError);
      }
      // Always use the accepted GPS for distance-from-customer in the visit summary.
      nextCustomer = customerWithUpdatedLocation(customer, promptDetails.updatePayload);
    }
    return { choice, customer: nextCustomer };
  }

  async function saveVisit(row, options = {}) {
    const transferToLegal = Boolean(options.transferToLegal);
    const supabase = getSupabaseClient();
    if (!supabase) {
      showPopup({ message: t("msgSupabaseMissing"), variant: "error" });
      return;
    }

    setSavingCustomerCode(row.customer_code);
    setCollectionSavePhase("pending");
    setError("");
    let saveWatchdog = 0;
    if (typeof window !== "undefined") {
      saveWatchdog = window.setTimeout(() => {
        setSavingCustomerCode((current) => (current === row.customer_code ? "" : current));
      }, 90000);
    }

    try {
      const session = await resolveAuthSession(supabase, 8000);

      if (!session?.access_token) throw new Error(t("msgLoginAgain"));

      const selectedOutcome = transferToLegal ? "TRANSFER_TO_LEGAL" : form.visitOutcome;

      if (!selectedOutcome) {
        throw new Error(t("msgSelectOutcome"));
      }
      if (selectedOutcome === "FUNDS_RECEIVED" && Number(form.amountReceived || 0) <= 0) {
        throw new Error(t("msgAmountRequired"));
      }
      if (selectedOutcome === "FUNDS_RECEIVED" && !form.receiptMode) {
        throw new Error(t("msgModeRequired"));
      }

      let receiptCopyFile = form.receiptCopy;
      let paymentCopyFile = form.paymentCopy;
      try {
        const resolvedCopies = resolveCollectionVisitCopyFiles({
          visitOutcome: selectedOutcome,
          receiptCopy: receiptCopyFile,
          paymentCopy: paymentCopyFile,
        });
        receiptCopyFile = resolvedCopies.receiptCopy;
        paymentCopyFile = resolvedCopies.paymentCopy;
        if (resolvedCopies.promotedPaymentToReceipt) {
          setForm((current) => ({
            ...current,
            receiptCopy: receiptCopyFile,
            paymentCopy: null,
          }));
        }
      } catch {
        throw new Error(t("msgReceiptRequired"));
      }

      const paymentStatus = determinePaymentStatus(selectedOutcome, form.amountReceived, row.total_due_amount);
      const requiresNextVisit = !transferToLegal
        && selectedOutcome !== "TRANSFER_TO_LEGAL"
        && paymentStatus !== "PAID";
      if (requiresNextVisit && !form.nextVisitAt) {
        throw new Error(t("msgNextVisitRequired"));
      }
      try {
        assertCollectionVisitRemark({
          paymentStatus,
          visitOutcome: selectedOutcome,
          remarkArabic: form.remarkArabic,
          remarkEnglish: form.remarkEnglish,
        });
      } catch {
        throw new Error(t("msgRemarkRequired"));
      }
      if (form.nextVisitAt) {
        try {
          validateNextVisitDate(form.nextVisitAt, { required: requiresNextVisit });
        } catch (validationError) {
          if (String(validationError?.message || "").includes("past")) {
            throw new Error(t("msgNextVisitPast"));
          }
          throw new Error(t("msgNextVisitRequired"));
        }
      }

      const outcomeReason = ["RESPONSIBLE_NOT_AVAILABLE", "WRONG_CREDIT_DAYS", "NO_DUE_AS_PER_CUSTOMER", "TRANSFER_TO_LEGAL"].includes(selectedOutcome)
        ? formatOutcomeLabel(selectedOutcome, t)
        : "";

      const pendingQueuedCount = await countCollectionPendingSync();
      const [effectiveEnglishRemark, visitNumberForDay, gps] = await Promise.all([
        resolveEnglishRemarkForSave(form.remarkArabic, form.remarkEnglish),
        resolveCollectionVisitNumberForDay(session.user.id, {
          cachedServerCount: todayVisitCount,
          pendingQueuedCount,
        }),
        captureGpsLocationWithFallbackConfirm(language, {
          customerCode: row.customer_code,
          customerName: row.customer_name,
          accessToken: session.access_token,
          role: access.role,
          skipCustomerLocationUpdate: true,
        }),
      ]);

      if (effectiveEnglishRemark !== form.remarkEnglish) {
        setForm((current) => ({ ...current, remarkEnglish: effectiveEnglishRemark }));
      }

      const locationUpdate = gps
        ? await resolveLocationUpdateBeforeAction({
          customerCode: row.customer_code,
          customerName: row.customer_name,
          entryLocation: gps,
          accessToken: session.access_token,
          customer: row,
        })
        : { choice: CUSTOMER_LOCATION_UPDATE_SKIP, customer: row };
      const locationChoice = locationUpdate.choice;
      if (locationChoice === CUSTOMER_LOCATION_UPDATE_CANCEL) {
        return;
      }

      let salesScope = null;
      try {
        const scopeResult = await fetchSalesScopeCached();
        salesScope = scopeResult?.scope || null;
      } catch {
        salesScope = null;
      }

      await promptCustomerMobileUpdateIfMissing({
        language,
        customer: row,
        customerCode: row.customer_code,
        customerName: row.customer_name,
        accessToken: session.access_token,
        scope: salesScope,
      });

      const customerCodeKey = String(row.customer_code || "").trim().toUpperCase();
      const resolvedQueuePriority = dueQueuePriorityByCode.get(customerCodeKey)
        || cashQueuePriorityByKey.get(rowKey(row))
        || 0;

      // Skip the activity timeline so the visit can still queue offline.
      // Avg days runs in parallel with working hours (same 8s budget): the queue
      // row, a finished prefetch, the in-flight prefetch, then one history load.
      // Phone snapshots often omit the figure, which was dropping it from WhatsApp.
      const visitSavedAt = new Date().toISOString();
      const visitCustomer = locationUpdate.customer || row;
      const currentHoursEntry = buildCurrentWorkingHoursEntry({
        transactionType: "COLLECTION_VISIT",
        savedAt: visitSavedAt,
        location: gps,
        customer: visitCustomer,
        customerCode: row.customer_code,
      });
      const currentDayActivityEntry = buildCurrentDayActivityEntry({
        transactionType: "COLLECTION_VISIT",
        savedAt: visitSavedAt,
        customer: visitCustomer,
        customerCode: row.customer_code,
        amountReceived: Number(form.amountReceived || 0),
        visitOutcome: selectedOutcome,
      });
      const [visitDistance, workingHours, dayActivity, avgDaysToPay] = await Promise.all([
        loadVisitDistanceMetrics({
          supabase,
          userId: session.user.id,
          location: gps,
          customer: visitCustomer,
          savedAt: visitSavedAt,
          skipTimeline: true,
        }),
        loadWorkingHoursTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: visitSavedAt,
          skipTimeline: true,
          timelineTimeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
          localEntries: workingHoursEntriesRef.current,
          currentEntry: currentHoursEntry,
        }),
        loadDayActivityTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: visitSavedAt,
          skipTimeline: true,
          timelineTimeoutMs: DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
          currentEntry: currentDayActivityEntry,
        }),
        resolveAvgDaysForWhatsapp({
          local: row,
          cached: customerCodeKey ? avgDaysResolvedByCodeRef.current.get(customerCodeKey) : null,
          pending: customerCodeKey ? avgDaysPrefetchByCodeRef.current.get(customerCodeKey) : null,
          timeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
          load: session.access_token && customerCodeKey
            ? () => loadCustomerAvgDaysToPay({
              accessToken: session.access_token,
              customerCode: row.customer_code,
              customerName: row.customer_name || "",
              scope: salesScope,
            })
            : null,
        }),
      ]);
      if (workingHours?.known !== false) {
        workingHoursEntriesRef.current = [
          ...(workingHoursEntriesRef.current || []),
          currentHoursEntry,
        ];
      }
      if (avgDaysToPay && customerCodeKey) {
        rememberCollectionAvgDays(customerCodeKey, avgDaysToPay);
      }

      const summaryText = buildVisitSummary(
        row,
        { ...form, visitOutcome: selectedOutcome },
        effectiveEnglishRemark,
        t,
        {
          visitNumberForDay,
          queuePriority: resolvedQueuePriority,
          visitDistance,
          workingHours,
          dayActivity,
          visitAt: visitSavedAt,
          avgDaysToPay,
          lastVisit: row?.latest_collection || null,
        },
      );

      const clientSubmissionId = createClientSubmissionId();
      const formData = new FormData();
      formData.append("clientSubmissionId", clientSubmissionId);
      formData.append("customerCode", row.customer_code);
      formData.append("customerName", row.customer_name || "");
      formData.append("paymentStatus", paymentStatus);
      formData.append("amountReceived", form.amountReceived || "0");
      formData.append("receiptMode", form.receiptMode || "");
      formData.append("nonPaymentReason", outcomeReason || "");
      formData.append("nextVisitAt", form.nextVisitAt || "");
      formData.append("visitOutcome", selectedOutcome || "");
      formData.append("remarkArabic", form.remarkArabic || "");
      formData.append("remarkEnglish", effectiveEnglishRemark || "");
      formData.append("summaryText", summaryText);
      formData.append("sendWhatsapp", "1");
      formData.append("whatsappMessage", summaryText);
      formData.append("queuePriority", String(resolvedQueuePriority));
      formData.append("probabilityScore", String(row.probability_score || 0));
      formData.append("probabilityLabel", String(row.probability_label || ""));
      formData.append("visitNumberForDay", String(visitNumberForDay));
      formData.append("capturedAt", visitSavedAt);
      formData.append("customerGpsUpdateAccepted", locationChoice === CUSTOMER_LOCATION_UPDATE_UPDATE ? "1" : "0");
      formData.append("legalNote", form.legalNote || t("defaultLegalNote"));

      if (gps) {
        formData.append("latitude", String(gps.latitude));
        formData.append("longitude", String(gps.longitude));
        formData.append("gpsAccuracyMeters", String(gps.accuracy));
      }

      const shareFiles = [];
      if (paymentCopyFile) {
        const preparedPayment = await prepareUploadFile(paymentCopyFile);
        const paymentFallback = String(preparedPayment?.type || "").includes("pdf")
          ? "payment-copy.pdf"
          : "payment-copy.jpg";
        const paymentFile = toWhatsappShareFile(preparedPayment, paymentFallback);
        formData.append("paymentCopy", paymentFile);
        if (paymentFile) shareFiles.push(paymentFile);
      }

      if (receiptCopyFile) {
        const preparedReceipt = await prepareReceiptUploadFile(receiptCopyFile);
        const receiptFallback = String(preparedReceipt?.type || "").includes("pdf")
          ? "receipt-copy.pdf"
          : "receipt-copy.jpg";
        const receiptFile = toWhatsappShareFile(preparedReceipt, receiptFallback);
        formData.append("receiptCopy", receiptFile);
        if (receiptFile) shareFiles.push(receiptFile);
      }

      const saveResult = await postFormDataResilient({
        url: "/api/payment-collections",
        formData,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        metadata: {
          type: "collection_visit",
          customerCode: row.customer_code,
          clientSubmissionId,
        },
        // Always save on-device first (including Funds Received PDF/photo). Sync
        // re-resolves Android MIME on upload so queued attachments do not stick.
        timeoutMs: shareFiles.length > 0 ? 45000 : 12000,
        queueOnTimeout: true,
        queueFirst: true,
      });

      // Clear Saving before success UI / queue refresh so attachment saves do not
      // look stuck while the outstanding queue reloads on mobile.
      if (saveWatchdog && typeof window !== "undefined") {
        window.clearTimeout(saveWatchdog);
        saveWatchdog = 0;
      }
      setSavingCustomerCode("");

      const payload = saveResult.payload || {};
      const correctedSummary = String(payload?.summaryText || "").trim();
      const whatsappSummary = correctedSummary || summaryText;
      const popupMessage = saveResult.queued
        ? t("msgSavedOffline")
        : payload?.whatsapp?.error
          ? `${t("msgVisitSaved")} ${t("msgWhatsappNotSent")}: ${payload.whatsapp.error}`
          : t("msgVisitSaved");
      setCollectionSavePhase(saveResult.queued ? "queued" : "success");

      const isNative = await isNativeMobilePlatform();
      await presentWhatsappSummaryAfterSave(whatsappSummary, {
        files: shareFiles,
      });
      showPopup({
        message: popupMessage,
        variant: "success",
        whatsappText: whatsappSummary,
        whatsappFiles: shareFiles,
        autoShareWhatsapp: isNative || Boolean(saveResult.queued),
      });

      setTodayVisitCount(Number(payload?.visitNumberForDay || visitNumberForDay));
      requestLoginFirstCustomerHintCheck();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("madiba-stale-order-block-refresh"));
      }
      await refreshPendingSyncCount();

      if (!saveResult.queued) {
        void loadQueue(rowKey(row));
      } else {
        const scope = salesScope || (await fetchSalesScopeCached().catch(() => null))?.scope;
        await persistOptimisticVisitSave(row, {
          visitOutcome: selectedOutcome,
          paymentStatus,
          amountReceived: form.amountReceived,
          nextVisitAt: form.nextVisitAt,
          remarkArabic: form.remarkArabic,
          remarkEnglish: effectiveEnglishRemark,
          summaryText: whatsappSummary,
          savedAt: visitSavedAt,
        }, session.user.id, scope);
        void processOfflineQueue(async () => session.access_token);
      }
    } catch (err) {
      setCollectionSavePhase("idle");
      showPopup({ message: localizeApiMessage(err.message || t("msgSaveFailed")), variant: "error" });
    } finally {
      if (saveWatchdog && typeof window !== "undefined") {
        window.clearTimeout(saveWatchdog);
      }
      setSavingCustomerCode("");
    }
  }

  function startDictation() {
    if (typeof window === "undefined") return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      showPopup({ message: t("msgSpeechUnsupported"), variant: "warning" });
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
      setIsDictating(false);
      return;
    }

    const recognition = new Recognition();
    recognition.lang = "ar-SA";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = String(event?.results?.[0]?.[0]?.transcript || "").trim();
      if (transcript) {
        setForm((current) => ({
          ...current,
          remarkArabic: [current.remarkArabic, transcript].filter(Boolean).join(" ").trim(),
        }));
      }
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setIsDictating(false);
    };
    recognition.onerror = () => {
      recognitionRef.current = null;
      setIsDictating(false);
    };

    recognitionRef.current = recognition;
    setIsDictating(true);
    recognition.start();
  }

  function openCollectionCopy(collection, kind) {
    openAttachment({
      getAccessToken: async () => (await resolveAuthSession(getSupabaseClient(), 8000))?.access_token,
      attachmentId: collection?.[`${kind}_attachment_id`] || "",
      legacyKind: `${kind}_copy`,
      legacyRef: collection?.id ?? "",
    }).catch((err) => {
      showPopup({ message: localizeApiMessage(err?.message || "Unable to open attachment."), variant: "error" });
    });
  }

  function renderCollectionCopyLinks(collection) {
    if (!collection || collection.pending_sync) return null;
    const canOpen = (kind) => Boolean(
      collection[`${kind}_attachment_id`] || (collection.id && collection[`has_${kind}_copy`]),
    );
    const link = (kind, label) => (
      <div>
        <a
          href="#"
          onClick={(event) => {
            event.preventDefault();
            openCollectionCopy(collection, kind);
          }}
        >
          {t(label)}
        </a>
      </div>
    );
    return (
      <>
        {canOpen("payment") ? link("payment", "viewPaymentCopy") : null}
        {canOpen("receipt") ? link("receipt", "viewReceiptCopy") : null}
      </>
    );
  }

  async function copySummaryText() {
    const summaryText = String(summaryForWhatsApp || "").trim();
    if (!summaryText) return;
    try {
      const copied = await copyTextToClipboard(summaryText);
      if (!copied) throw new Error("copy-failed");
      setCopyStatus(t("copied"));
      setTimeout(() => setCopyStatus(""), 1200);
    } catch {
      setCopyStatus("");
      showPopup({ message: t("msgCopyFailed"), variant: "error" });
    }
  }

  function scrollToWhatsappSummary() {
    if (typeof window === "undefined") return;
    window.setTimeout(() => {
      document.getElementById("collector-whatsapp-summary")?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 120);
  }

  async function shareSummaryOnWhatsapp(summaryText = summaryForWhatsApp, files = whatsappShareFiles) {
    const text = String(summaryText || "").trim();
    const shareFiles = (Array.isArray(files) ? files : [])
      .map((file, index) => toWhatsappShareFile(file, `attachment-${index + 1}.jpg`))
      .filter(Boolean);
    if (!text && shareFiles.length === 0) return;

    const result = shareFiles.length > 0
      ? await shareTextAndFilesOnWhatsapp(text, shareFiles, {
        title: t("summary"),
        dialogTitle: t("shareWhatsapp"),
      })
      : await shareTextOnWhatsapp(text, {
        title: t("summary"),
        dialogTitle: t("shareWhatsapp"),
      });

    if (result.success) {
      if (result.fallback) {
        showPopup({ message: t("msgWhatsappReceiptFallback"), variant: "warning" });
      } else if (result.textFollowUp === false) {
        showPopup({ message: t("msgWhatsappSummaryFollowUp"), variant: "warning" });
      }
      return;
    }
    if (result.reason === "cancelled") return;

    showPopup({ message: t("msgWhatsappShareFailed"), variant: "warning" });
  }

  async function presentWhatsappSummaryAfterSave(summaryText, options = {}) {
    const files = Array.isArray(options.files) ? options.files.filter((file) => file instanceof Blob) : [];
    setSummaryForWhatsApp(summaryText);
    setWhatsappShareFiles(files);
    scrollToWhatsappSummary();

    const copied = await copyTextToClipboard(summaryText);
    if (copied) {
      setCopyStatus(t("copied"));
      setTimeout(() => setCopyStatus(""), 1200);
    }
  }

  async function toggleLegal(row, action) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      showPopup({ message: t("msgSupabaseMissing"), variant: "error" });
      return;
    }

    if (action === "remove") {
      const confirmed = window.confirm(
        `${t("confirmRemoveLegal")}\n${row.customer_name || ""} (${row.customer_code || ""})`,
      );
      if (!confirmed) return;
    }

    setLegalBusyCode(row.customer_code);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);

      if (!session?.access_token) throw new Error(t("msgLoginAgain"));

      // Office remove (admin/manager) should not wait on GPS — that blocked legal
      // removals on desktop and made the row look stuck.
      const skipGpsForOfficeRemove = action === "remove" && !shouldRequireGpsAccessGate(access.role);
      const gps = skipGpsForOfficeRemove
        ? null
        : await captureGpsLocationWithFallbackConfirm(language, {
          customerCode: row.customer_code,
          customerName: row.customer_name,
          accessToken: session.access_token,
          role: access.role,
          skipCustomerLocationUpdate: true,
          customer: row,
        });
      const locationChoice = gps
        ? (await resolveLocationUpdateBeforeAction({
          customerCode: row.customer_code,
          customerName: row.customer_name,
          entryLocation: gps,
          accessToken: session.access_token,
          customer: row,
        })).choice
        : CUSTOMER_LOCATION_UPDATE_SKIP;
      if (locationChoice === CUSTOMER_LOCATION_UPDATE_CANCEL) {
        return;
      }
      const platform = skipGpsForOfficeRemove ? "web" : await resolveGpsCapturePlatform();
      const legalNote = String(
        (activeRowKey === rowKey(row) ? form.legalNote : "") || row.legal_transfer?.note || "",
      ).trim();

      const saveResult = await sendJsonResilient({
        url: "/api/payment-collections",
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        jsonBody: {
          customerCode: row.customer_code,
          customerName: row.customer_name,
          note: legalNote,
          action,
          latitude: gps?.latitude ?? null,
          longitude: gps?.longitude ?? null,
          gpsAccuracyMeters: gps?.accuracy ?? null,
          platform,
        },
        metadata: {
          type: "collection_legal_transfer",
          customerCode: row.customer_code,
          action,
        },
        // Legal updates also save on-device first so flaky mobile data cannot block
        // transfer/remove. Sync applies the PATCH when the connection improves.
        timeoutMs: 60000,
        queueFirst: true,
      });

      if (!saveResult.success) {
        throw new Error(saveResult.message || "Unable to update legal transfer status.");
      }

      showPopup({
        message: saveResult.queued
          ? t("msgSavedOffline")
          : (action === "remove"
            ? `${row.customer_name} ${t("msgLegalRemoved")}`
            : `${row.customer_name} ${t("msgLegalTransferred")}`),
        variant: "success",
      });
      if (action === "remove") {
        const removedKey = rowKey(row);
        setActiveRowKey("");
        const nextLegal = (queuesRef.current.legalCustomers || []).filter((item) => rowKey(item) !== removedKey);
        const patchedQueues = {
          ...queuesRef.current,
          legalCustomers: nextLegal,
        };
        queuesRef.current = patchedQueues;
        setLegalCustomers(nextLegal);
        if (!saveResult.queued) {
          await invalidateCollectionQueuesForUser(session.user.id);
          // Force a network reload so the on-device queue cache cannot put the
          // customer back on the Legal tab after a successful remove.
          await loadQueue("", { forceRefresh: true });
        }
      } else if (!saveResult.queued) {
        await invalidateCollectionQueuesForUser(session.user.id);
        await loadQueue(rowKey(row), { forceRefresh: true });
        if (view !== "legal") {
          setActiveRowKey("");
        }
      } else if (view !== "legal") {
        setActiveRowKey("");
      }
      if (saveResult.queued) {
        void processOfflineQueue(async () => session.access_token);
      }
    } catch (err) {
      showPopup({ message: localizeApiMessage(err.message || t("msgLegalUpdateFailed")), variant: "error" });
    } finally {
      setLegalBusyCode("");
    }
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
            <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><Link href={access.canAccess("management") ? "/management" : "/"} className="moduleBackLink">{access.canAccess("management") ? t("dashboard") : t("home")}</Link></div>
          </div>

          {error ? (
            <div className="moduleActionRow" style={{ marginBottom: "12px" }}>
              {error.toLowerCase().includes("login") ? (
                <Link href="/" className="moduleInlineButton moduleActionButton">Go to login</Link>
              ) : (
                <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => loadQueue()} disabled={loading}>
                  Retry
                </button>
              )}
            </div>
          ) : null}

          {queueOffline ? (
            <div className="moduleHint" style={{ marginBottom: "12px" }}>{t("offlineQueueBanner")}</div>
          ) : null}
          {queueFromCache && !queueOffline ? (
            <div className="moduleHint" style={{ marginBottom: "12px" }}>{t("staleQueueBanner")}</div>
          ) : null}
          {refreshingQueue ? (
            <div className="moduleHint" style={{ marginBottom: "12px" }}>{t("cacheRefreshing")}</div>
          ) : null}
          {pendingSyncCount > 0 ? (
            <div className="moduleHint" style={{ marginBottom: "12px" }}>
              {pendingSyncCount} {t("pendingSyncBanner")}
            </div>
          ) : null}

          <div className="moduleInlineStack" style={{ marginBottom: "12px" }}>
            <Link href="/management/payment-collections" className={`moduleInlineButton moduleActionButton${view === "due" ? " moduleCollectorTabActive" : ""}`}>{t("dueQueue")}</Link>
            <Link href="/management/payment-collections/legal" className={`moduleInlineButton moduleActionButton${view === "legal" ? " moduleCollectorTabActive" : ""}`}>{t("legalQueue")}</Link>
            <AccessibleHeaderLink moduleKey="collectionReport" href="/management/collection-report" className="moduleInlineButton moduleActionButton">
              Collection Route Report
            </AccessibleHeaderLink>
            <AccessibleHeaderLink moduleKey="dailyVisitReport" href="/management/daily-visit-report" className="moduleInlineButton moduleActionButton">
              Daily Visit Report
            </AccessibleHeaderLink>
          </div>

          {view === "due" ? (
            <>
            <NearestCustomerSuggestions
              suggestions={nearestCustomerSuggestions}
              loading={nearestCustomersLoading}
              locationUnavailable={nearestCustomersUnavailable}
              onSelect={openNearestCustomer}
              onRefresh={refreshNearestCustomers}
              actionLabel={t("open")}
            />
            <section className="moduleSection" style={{ marginBottom: "12px" }}>
              <div className="moduleSectionHeader">
                <h2>{t("scheduledRevisitsTitle")}</h2>
                <span>{scheduledRevisitGroups.reduce((count, group) => count + group.rows.length, 0)}</span>
              </div>
              <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("scheduledRevisitsHint")}</div>
              <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("scheduledRevisitsMobileHint")}</div>
              {scheduledRevisitSourceRows.length > 0 ? (
                <div style={{ marginBottom: "10px" }}>
                  <div className="moduleCollectorCheckboxList" role="group" aria-label={t("scheduledByFilter")}>
                    {scheduledRevisitSchedulerOptions.length === 0 ? (
                      <div className="moduleHint">{t("allSchedulers")}</div>
                    ) : (
                      <>
                        <label className="moduleCollectorCheckbox moduleCollectorCheckboxSelectAll">
                          <input
                            type="checkbox"
                            checked={allSchedulersSelected}
                            onChange={toggleAllSchedulers}
                          />
                          <span>{t("selectAllSchedulers")}</span>
                        </label>
                        {scheduledRevisitSchedulerOptions.map((option) => (
                          <label key={option.key} className="moduleCollectorCheckbox">
                            <input
                              type="checkbox"
                              checked={selectedSchedulers.includes(option.key)}
                              onChange={() => toggleScheduler(option.key)}
                            />
                            <span>{option.label}</span>
                          </label>
                        ))}
                      </>
                    )}
                  </div>
                  <div className="moduleHint" style={{ marginTop: "4px" }}>{t("scheduledByFilterHint")}</div>
                  {selectedSchedulers.length > 0 ? (
                    <button
                      type="button"
                      className="moduleInlineButton moduleActionButton"
                      style={{ marginTop: "6px" }}
                      onClick={() => setSelectedSchedulers([])}
                    >
                      {t("clearScheduledByFilter")}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {scheduledRevisitGroups.length === 0 ? (
                <div className="moduleHint">
                  {scheduledRevisitSourceRows.length > 0 && selectedSchedulers.length > 0
                    ? t("noScheduledRevisitsForFilter")
                    : t("noScheduledRevisits")}
                </div>
              ) : (
                <ExportableTable filename="scheduled-revisits" sheetName="Scheduled" className="moduleTableWrap">
                  <table className="moduleTable moduleCollectorInvoiceTable">
                    <thead>
                      <tr>
                        <th>{t("priorityNumber")}</th>
                        <th>{t("customerCode")}</th>
                        <th>{t("customer")}</th>
                        <th>{t("salesman")}</th>
                        <th>{t("scheduledBy")}</th>
                        <th>{t("lastVisitDate")}</th>
                        <th>{t("visitRemark")}</th>
                        <th>{t("amount")}</th>
                        <th>{t("actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scheduledRevisitGroups.map((group) => {
                        const isExpanded = expandedRevisitDates.has(group.dateKey);
                        const isOverdueGroup = group.dateKey < queueToday;
                        return (
                        <Fragment key={`revisit-group-${group.dateKey}`}>
                          <tr
                            className="moduleCollectorSectionRow moduleCollectorSectionRow--mobileToggle"
                            onClick={() => toggleRevisitDateGroup(group.dateKey)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                toggleRevisitDateGroup(group.dateKey);
                              }
                            }}
                            tabIndex={0}
                            role="button"
                            aria-expanded={isExpanded}
                          >
                            <td colSpan={9}>
                              <div className="moduleCollectorSectionRowContent">
                                <strong>{group.dateLabel}</strong>
                                {isOverdueGroup ? (
                                  <span className="moduleCollectorProbability moduleCollectorProbabilityLOW" style={{ marginInlineStart: "8px" }}>
                                    {t("overdueRevisit")}
                                  </span>
                                ) : null}
                                <span className="moduleHint" style={{ marginInlineStart: "8px" }}>
                                  {group.rows.length}
                                </span>
                                <span className="moduleCollectorSectionRowToggleIcon" aria-hidden="true">
                                  {isExpanded ? "▾" : "▸"}
                                </span>
                              </div>
                            </td>
                          </tr>
                          {group.rows.map((row) => {
                            const key = rowKey(row);
                            const customerCodeKey = String(row.customer_code || "").trim().toUpperCase();
                            const queuePriority = dueQueuePriorityByCode.get(customerCodeKey)
                              || cashQueuePriorityByKey.get(key)
                              || 0;
                            const isOpen = activeRowKey === key;
                            if (!isExpanded) return null;
                            return (
                              <tr
                                key={`revisit-${key}`}
                                className="moduleCollectorRevisitDetailRow"
                              >
                                <td data-label={t("priorityNumber")}>{queuePriority > 0 ? queuePriority : "-"}</td>
                                <td data-label={t("customerCode")}>{row.customer_code}</td>
                                <td data-label={t("customer")}>{row.customer_name}</td>
                                <td data-label={t("salesman")}>{getSalesmanLabel(row)}</td>
                                <td data-label={t("scheduledBy")}>{getScheduledByLabel(row)}</td>
                                <td data-label={t("lastVisitDate")}>{formatLastVisitDate(row)}</td>
                                <td data-label={t("visitRemark")}>
                                  <VisitRemarkCell row={row} t={t} />
                                </td>
                                <td data-label={t("amount")}>{formatMoney(resolveQueueReceivableAmount(row))}</td>
                                <td data-label={t("actions")}>
                                  <div className="moduleInlineStack moduleActionStack">
                                    <button
                                      type="button"
                                      className="moduleInlineButton moduleActionButton"
                                      onClick={() => setActiveRowKey(isOpen ? "" : key)}
                                    >
                                      {isOpen ? t("close") : t("open")}
                                    </button>
                                    {canViewVisitReports && row?.latest_collection?.saved_at ? (
                                      <button
                                        type="button"
                                        className="moduleInlineButton moduleActionButton"
                                        onClick={() => openVisitReport(row)}
                                      >
                                        {t("viewVisitReport")}
                                      </button>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </ExportableTable>
              )}
            </section>
            </>
          ) : null}

          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{view === "legal" ? t("legalQueue") : t("dueQueue")}</h2>
              <div className="moduleInlineStack moduleActionStack">
                {view === "due" ? (
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    onClick={exportDueCollectionQueue}
                    disabled={exportingDueQueue || loading || (dueCustomers.length === 0 && notDueCustomers.length === 0)}
                    title={t("downloadDueQueueHint")}
                  >
                    {exportingDueQueue ? t("downloadingDueQueue") : t("downloadDueQueue")}
                  </button>
                ) : null}
                <span>{creditQueueCount}</span>
              </div>
            </div>
            {view === "due" ? (
              <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("downloadDueQueueHint")}</div>
            ) : null}

            <div className="moduleCollectorFilterGrid" style={{ marginBottom: "10px" }}>
              <div>
                <ExpandableSearch
                  inputClassName="moduleInput"
                  value={customerFilter}
                  onChange={(event) => setCustomerFilter(event.target.value)}
                  placeholder={t("customerFilterPlaceholder")}
                />
                {String(customerFilter || "").trim() ? (
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    style={{ marginTop: "6px" }}
                    onClick={() => setCustomerFilter("")}
                  >
                    {t("clearCustomerFilter")}
                  </button>
                ) : null}
              </div>
              <div>
                <div className="moduleCollectorCheckboxList" role="group" aria-label={t("salesmanFilter")}>
                  {salesmanOptions.length === 0 ? (
                    <div className="moduleHint">{t("allSalesmen")}</div>
                  ) : (
                    <>
                      <label className="moduleCollectorCheckbox moduleCollectorCheckboxSelectAll">
                        <input
                          type="checkbox"
                          checked={allSalesmenSelected}
                          onChange={toggleAllSalesmen}
                        />
                        <span>{t("selectAllSalesmen")}</span>
                      </label>
                      {salesmanOptions.map((option) => (
                        <label key={option.key} className="moduleCollectorCheckbox">
                          <input
                            type="checkbox"
                            checked={selectedSalesmen.includes(option.key)}
                            onChange={() => toggleSalesman(option.key)}
                          />
                          <span>{option.label}</span>
                        </label>
                      ))}
                    </>
                  )}
                </div>
                <div className="moduleHint" style={{ marginTop: "4px" }}>{t("salesmanFilterHint")}</div>
                {selectedSalesmen.length > 0 ? (
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    style={{ marginTop: "6px" }}
                    onClick={() => setSelectedSalesmen([])}
                  >
                    {t("clearSalesmanFilter")}
                  </button>
                ) : null}
              </div>
            </div>

            {view === "due" ? (
              <div style={{ marginBottom: "14px" }}>
                <div className="moduleSectionHeader">
                  <h3 style={{ margin: 0, fontSize: "1rem" }}>{t("cashQueueTitle")}</h3>
                  <span>{cashQueueSourceRows.length}</span>
                </div>
                <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("cashQueueHint")}</div>
                {cashQueueSourceRows.length === 0 ? (
                  <div className="moduleHint">{t("noCashQueue")}</div>
                ) : (
                  <ExportableTable filename="cash-collection-queue" sheetName="Cash Queue" className="moduleTableWrap moduleCollectorTableWrap">
                    <table className="moduleTable moduleCollectorTable">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>{t("customerCode")}</th>
                          <th>{t("customer")}</th>
                          <th>{t("salesman")}</th>
                          <th>{t("cashDueAmount")}</th>
                          <th>{t("amount")}</th>
                          <th>{t("overdue")}</th>
                          <th>{t("lastVisitDate")}</th>
                          <th>{t("actions")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cashQueueSourceRows.map((row, index) => {
                          const key = rowKey(row);
                          return (
                            <tr key={`cash-${key}`}>
                              <td data-label="#">{index + 1}</td>
                              <td data-label={t("customerCode")}>{row.customer_code}</td>
                              <td data-label={t("customer")}>{row.customer_name}</td>
                              <td data-label={t("salesman")}>{getSalesmanLabel(row)}</td>
                              <td data-label={t("cashDueAmount")}>{formatMoney(row.outstanding_cash)}</td>
                              <td data-label={t("amount")}>{formatMoney(resolveQueueReceivableAmount(row))}</td>
                              <td data-label={t("overdue")}>{row.max_overdue_days || 0}</td>
                              <td data-label={t("lastVisitDate")}>{formatLastVisitDate(row)}</td>
                              <td data-label={t("actions")}>
                                <div className="moduleInlineStack moduleActionStack">
                                  <button
                                    type="button"
                                    className="moduleInlineButton moduleActionButton"
                                    onClick={() => setActiveRowKey(activeRowKey === key ? "" : key)}
                                  >
                                    {activeRowKey === key ? t("close") : t("open")}
                                  </button>
                                  {canViewVisitReports && row?.latest_collection?.saved_at ? (
                                    <button
                                      type="button"
                                      className="moduleInlineButton moduleActionButton"
                                      onClick={() => openVisitReport(row)}
                                    >
                                      {t("viewVisitReport")}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </ExportableTable>
                )}
              </div>
            ) : null}

            {view === "due" ? (
              <div className="moduleSectionHeader" style={{ marginTop: "4px" }}>
                <h3 style={{ margin: 0, fontSize: "1rem" }}>{t("creditQueueTitle")}</h3>
                <span>{creditQueueCount}</span>
              </div>
            ) : null}
            {view === "due" ? (
              <div className="moduleHint" style={{ marginBottom: "10px" }}>{t("creditQueueHint")}</div>
            ) : null}

            <ExportableTable filename="collection-queue" sheetName="Collection Queue" className="moduleTableWrap moduleCollectorTableWrap">
              <table className="moduleTable moduleCollectorTable">
                <thead>
                  <tr>
                    {renderCreditSortHeader("code", t("customerCode"))}
                    {renderCreditSortHeader("customer", t("customer"))}
                    {renderCreditSortHeader("salesman", t("salesman"))}
                    {renderCreditSortHeader("cityArea", t("cityArea"))}
                    {renderCreditSortHeader("dueAmount", t("amount"))}
                    {renderCreditSortHeader("cash", t("cashBucket"))}
                    {renderCreditSortHeader("receivedLast10Days", t("receivedLast10Days"))}
                    {renderCreditSortHeader("avgPayingDays", t("avgPayingDays"))}
                    {renderCreditSortHeader("lastReceiptDate", t("lastReceiptDate"))}
                    {renderCreditSortHeader("bucket30", t("bucket30"))}
                    {renderCreditSortHeader("bucket31to60", t("bucket31to60"))}
                    {renderCreditSortHeader("bucket61to90", t("bucket61to90"))}
                    {renderCreditSortHeader("bucket91to120", t("bucket91to120"))}
                    {renderCreditSortHeader("bucket120plus", t("bucket120plus"))}
                    {renderCreditSortHeader("maxOverdue", t("overdue"))}
                    {renderCreditSortHeader("dueInvoices", t("invoices"))}
                    {renderCreditSortHeader("probability", t("probability"))}
                    {renderCreditSortHeader("lastOutcome", t("lastOutcome"))}
                    {renderCreditSortHeader("lastVisitRemark", t("lastVisitRemark"))}
                    {renderCreditSortHeader("lastUpdate", t("lastUpdate"))}
                    <th>{t("actions")}</th>
                  </tr>
                  <tr className="moduleCollectorFilterRow">
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.code}
                        placeholder={t("filterCode")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          code: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.customer}
                        placeholder={t("filterCustomer")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          customer: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <MultiSelectDropdown
                        className="moduleCollectorColumnFilter"
                        label={t("filterSalesman")}
                        language={language}
                        options={salesmanOptions.map((option) => ({ value: option.key, label: option.label }))}
                        selected={creditColumnFilters.salesman}
                        onChange={(next) => setCreditColumnFilters((current) => ({ ...current, salesman: next }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.cityArea}
                        placeholder={t("filterCityArea")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          cityArea: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.dueAmount}
                        placeholder={t("filterAmount")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          dueAmount: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.cash}
                        placeholder={t("filterNumeric")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          cash: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.receivedLast10Days}
                        placeholder={t("filterNumeric")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          receivedLast10Days: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.avgPayingDays}
                        placeholder={t("filterNumeric")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          avgPayingDays: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.lastReceiptDate}
                        placeholder={t("filterLastReceiptDate")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          lastReceiptDate: event.target.value,
                        }))}
                      />
                    </th>
                    {[
                      ["bucket30", creditColumnFilters.bucket30],
                      ["bucket31to60", creditColumnFilters.bucket31to60],
                      ["bucket61to90", creditColumnFilters.bucket61to90],
                      ["bucket91to120", creditColumnFilters.bucket91to120],
                      ["bucket120plus", creditColumnFilters.bucket120plus],
                    ].map(([key, value]) => (
                      <th key={key}>
                        <input
                          className="moduleInput moduleCollectorColumnFilter"
                          type="text"
                          value={value}
                          placeholder={t("filterNumeric")}
                          title={t("numericFilterHint")}
                          onChange={(event) => setCreditColumnFilters((current) => ({
                            ...current,
                            [key]: event.target.value,
                          }))}
                        />
                      </th>
                    ))}
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.maxOverdue}
                        placeholder={t("filterOverdue")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          maxOverdue: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.dueInvoices}
                        placeholder={t("filterInvoices")}
                        title={t("numericFilterHint")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          dueInvoices: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <MultiSelectDropdown
                        className="moduleCollectorColumnFilter"
                        label={t("filterProbability")}
                        language={language}
                        options={PROBABILITY_FILTER_OPTIONS.map((option) => ({ value: option.value, label: t(option.textKey) }))}
                        selected={creditColumnFilters.probability}
                        onChange={(next) => setCreditColumnFilters((current) => ({ ...current, probability: next }))}
                      />
                    </th>
                    <th>
                      <MultiSelectDropdown
                        className="moduleCollectorColumnFilter"
                        label={t("filterOutcome")}
                        language={language}
                        options={Object.entries(OUTCOME_KEYS).map(([value, textKey]) => ({ value, label: t(textKey) }))}
                        selected={creditColumnFilters.lastOutcome}
                        onChange={(next) => setCreditColumnFilters((current) => ({ ...current, lastOutcome: next }))}
                      />
                    </th>
                    <th>
                      <input
                        className="moduleInput moduleCollectorColumnFilter"
                        type="text"
                        value={creditColumnFilters.lastVisitRemark}
                        placeholder={t("filterLastVisitRemark")}
                        onChange={(event) => setCreditColumnFilters((current) => ({
                          ...current,
                          lastVisitRemark: event.target.value,
                        }))}
                      />
                    </th>
                    <th>
                      <div className="moduleCollectorDateRangeFilter">
                        <input
                          className="moduleInput moduleCollectorColumnFilter"
                          type="date"
                          value={creditColumnFilters.lastUpdateFrom}
                          title={t("filterLastUpdateFrom")}
                          aria-label={t("filterLastUpdateFrom")}
                          onChange={(event) => setCreditColumnFilters((current) => ({
                            ...current,
                            lastUpdateFrom: event.target.value,
                          }))}
                        />
                        <input
                          className="moduleInput moduleCollectorColumnFilter"
                          type="date"
                          value={creditColumnFilters.lastUpdateTo}
                          title={t("filterLastUpdateTo")}
                          aria-label={t("filterLastUpdateTo")}
                          onChange={(event) => setCreditColumnFilters((current) => ({
                            ...current,
                            lastUpdateTo: event.target.value,
                          }))}
                        />
                      </div>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="moduleInlineButton moduleCollectorColumnFilterClear"
                        onClick={() => setCreditColumnFilters(EMPTY_CREDIT_COLUMN_FILTERS)}
                      >
                        {t("clearColumnFilters")}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((item, tableIndex) => {
                    if (item.type === "separator") {
                      return (
                        <tr key="not-due-separator" className="moduleCollectorSectionRow">
                          <td colSpan={21}>
                            <strong>{t("notDueQueue")}</strong>
                            <div className="moduleHint">{t("notDueHint")}</div>
                          </td>
                        </tr>
                      );
                    }

                    const row = item.row;
                    const key = rowKey(row);
                    const customerCodeKey = String(row.customer_code || "").trim().toUpperCase();
                    const queuePriority = dueQueuePriorityByCode.get(customerCodeKey) || 0;
                    const isOpen = activeRowKey === key;
                    const isNotDue = row.queue_kind === "not_due";
                    return (
                      <Fragment key={`${key}-${tableIndex}`}>
                        <tr key={key}>
                          <td data-label={t("customerCode")}>{formatCustomerCodeWithPriority(row.customer_code, queuePriority)}</td>
                          <td data-label={t("customer")} className="moduleCollectorCellPrimary">
                            {row.customer_name || row.customer_code}
                            {row.is_advance_entry ? (
                              <div className="moduleHint">{t("advanceBadge")}</div>
                            ) : null}
                            {row.is_machine_open_entry ? (
                              <div className="moduleHint">{t("machineOpenBadge")}</div>
                            ) : null}
                            {isNotDue ? (
                              <div className="moduleHint">{t("notYetDueBadge")}</div>
                            ) : null}
                            {view !== "legal" && row.legal_transfer?.is_transferred ? (
                              <div className="moduleHint">{t("legalSearchMatch")}</div>
                            ) : null}
                          </td>
                          <td data-label={t("salesman")}>{getSalesmanLabel(row) || "-"}</td>
                          <td data-label={t("cityArea")}>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                          <td data-label={t("amount")} className="moduleCollectorCellPrimary">{formatMoney(resolveQueueReceivableAmount(row))}</td>
                          <td data-label={t("cashBucket")}>{formatMoney(row.outstanding_cash)}</td>
                          <td data-label={t("receivedLast10Days")}>{formatMoney(row.received_last_10_days)}</td>
                          <td data-label={t("avgPayingDays")}>
                            {row.avg_days_to_pay == null || row.avg_days_to_pay === ""
                              ? "—"
                              : Number(row.avg_days_to_pay).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                          </td>
                          <td data-label={t("lastReceiptDate")}>
                            {row.last_receipt_date ? formatDateOnly(row.last_receipt_date) || row.last_receipt_date : "—"}
                          </td>
                          <td data-label={t("bucket30")}>{formatMoney(row.outstanding_0_30)}</td>
                          <td data-label={t("bucket31to60")}>{formatMoney(row.outstanding_30_60)}</td>
                          <td data-label={t("bucket61to90")}>{formatMoney(row.outstanding_61_90)}</td>
                          <td data-label={t("bucket91to120")}>{formatMoney(row.outstanding_91_120)}</td>
                          <td data-label={t("bucket120plus")}>{formatMoney(row.outstanding_above_120)}</td>
                          <td data-label={t("overdue")}>{row.max_overdue_days || 0}</td>
                          <td data-label={t("invoices")}>{isNotDue ? row.not_due_invoice_count || 0 : row.due_invoice_count || 0}</td>
                          <td data-label={t("probability")}>
                            {isNotDue ? (
                              <span className="moduleHint">{t("probNA")}</span>
                            ) : (
                              <span className={`moduleCollectorProbability moduleCollectorProbability${String(row.probability_label || "").toUpperCase()}`}>{formatProbabilityLabel(row.probability_label, t)}</span>
                            )}
                          </td>
                          <td data-label={t("lastOutcome")}>{formatOutcomeLabel(row?.latest_collection?.visit_outcome || row?.latest_collection?.payment_status, t)}</td>
                          <td data-label={t("lastVisitRemark")}>
                            <LastVisitRemarkText row={row} t={t} />
                          </td>
                          <td data-label={t("lastUpdate")}>{formatLastUpdateText(row, t)}</td>
                          <td data-label={t("actions")} className="moduleCollectorCellActions">
                            <div className="moduleInlineStack moduleActionStack">
                              <button
                                type="button"
                                className="moduleInlineButton moduleActionButton"
                                onClick={() => {
                                  setActiveRowKey(isOpen ? "" : key);
                                }}
                              >
                                {isOpen ? t("close") : t("open")}
                              </button>
                              {canViewVisitReports && row?.latest_collection?.saved_at ? (
                                <button
                                  type="button"
                                  className="moduleInlineButton moduleActionButton"
                                  onClick={() => openVisitReport(row)}
                                >
                                  {t("viewVisitReport")}
                                </button>
                              ) : null}
                              <Link href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`} className="moduleInlineButton moduleActionButton">
                                {t("customerDetails")}
                              </Link>
                              {view === "legal" ? (
                                <button
                                  type="button"
                                  className="moduleInlineButton moduleActionButton"
                                  onClick={() => toggleLegal(row, "remove")}
                                  disabled={legalBusyCode === row.customer_code}
                                >
                                  {legalBusyCode === row.customer_code ? t("removingLegal") : t("removeLegal")}
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                        {isOpen ? (
                          <tr id={`collector-detail-${key}`} className="moduleCollectorDetailRow">
                            <td colSpan={21}>
                              <VisitSnapshotCard
                                customerName={row.customer_name || ""}
                                customerCode={row.customer_code || ""}
                                outstandingLabel={formatSnapshotMoney(resolveQueueReceivableAmount(row))}
                                overdueLabel={
                                  Number(row.max_overdue_days || 0) > 0
                                    ? (language === "ar"
                                      ? `${Number(row.max_overdue_days)} يوماً`
                                      : `${Number(row.max_overdue_days)} days`)
                                    : (language === "ar" ? "لا يوجد" : "None")
                                }
                                lastOrderLabel={formatLastOrderValue({
                                  date: lastInvoiceDateFromCollectionRow(row),
                                  language,
                                })}
                                schemeLabel={formatSchemeValue(collectionSchemes, language)}
                                language={language}
                              />
                              {view === "legal" ? (
                                <div className="moduleInlineStack moduleActionStack" style={{ marginBottom: "12px" }}>
                                  <button
                                    type="button"
                                    className="modulePrimaryButton"
                                    onClick={() => toggleLegal(row, "remove")}
                                    disabled={legalBusyCode === row.customer_code}
                                  >
                                    {legalBusyCode === row.customer_code ? t("removingLegal") : t("removeLegal")}
                                  </button>
                                </div>
                              ) : null}
                              <ExportableTable filename="collection-aging" sheetName="Aging" className="moduleTableWrap moduleCollectorSubTableWrap" style={{ marginBottom: "10px" }}>
                                <table className="moduleTable">
                                  <thead>
                                    <tr>
                                      <th>{t("bucketSummary")}</th>
                                      <th>{t("amount")}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    <tr>
                                      <td>{t("cashBucket")}</td>
                                      <td>{formatMoney(row.outstanding_cash)}</td>
                                    </tr>
                                    <tr>
                                      <td>0-30</td>
                                      <td>{formatMoney(row.outstanding_0_30)}</td>
                                    </tr>
                                    <tr>
                                      <td>31-60</td>
                                      <td>{formatMoney(row.outstanding_30_60)}</td>
                                    </tr>
                                    <tr>
                                      <td>61-90</td>
                                      <td>{formatMoney(row.outstanding_61_90)}</td>
                                    </tr>
                                    <tr>
                                      <td>91-120</td>
                                      <td>{formatMoney(row.outstanding_91_120)}</td>
                                    </tr>
                                    <tr>
                                      <td>{">120"}</td>
                                      <td>{formatMoney(row.outstanding_above_120)}</td>
                                    </tr>
                                  </tbody>
                                </table>
                              </ExportableTable>
                              <ExportableTable filename="collection-invoices" sheetName="Invoices" className="moduleTableWrap moduleCollectorSubTableWrap" style={{ marginBottom: "12px" }}>
                                <table className="moduleTable moduleCollectorInvoiceTable">
                                  <thead>
                                    <tr>
                                      <th>{t("invDate")}</th>
                                      <th>{t("invRef")}</th>
                                      <th>{t("invPending")}</th>
                                      <th>{t("invDue")}</th>
                                      <th>{t("invOverdue")}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(row.invoices || []).map((invoice, index) => (
                                      <tr
                                        key={`${key}-${invoice.ref_no || invoice.invoice_date || index}-${index}`}
                                        className={resolveOverdueDaysFromDueDate(invoice) > 0 ? "moduleCollectorInvoiceOverdue" : (isNotDue ? "moduleCollectorInvoiceNotDue" : "")}
                                      >
                                        <td data-label={t("invDate")}>{invoice.invoice_date || "-"}</td>
                                        <td data-label={t("invRef")}>{invoice.ref_no || "-"}</td>
                                        <td data-label={t("invPending")}>{formatMoney(invoice.pending_amount)}</td>
                                        <td data-label={t("invDue")}>{invoice.due_date || "-"}</td>
                                        <td data-label={t("invOverdue")}>{resolveInvoiceAgingDays(invoice)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </ExportableTable>

                              <div className="moduleSection" style={{ marginTop: "8px" }} data-entry-form={collectionEntryOpen ? "open" : undefined}>
                                <div className="moduleSectionHeader">
                                  <h2>{row.customer_name}</h2>
                                  <span>{t("visitForm")}</span>
                                </div>

                                <div className="moduleMetricGrid" style={{ marginBottom: "10px" }}>
                                  <section className="moduleMetricCard"><span>{isNotDue ? t("notDueAmount") : t("amount")}</span><strong>{formatMoney(resolveQueueReceivableAmount(row))}</strong></section>
                                  <section className="moduleMetricCard"><span>{isNotDue ? t("notDueInvoices") : t("invoices")}</span><strong>{isNotDue ? row.not_due_invoice_count || 0 : row.due_invoice_count || 0}</strong></section>
                                  <section className="moduleMetricCard"><span>{t("probability")}</span><strong>{isNotDue ? "N/A" : row.probability_label}</strong></section>
                                </div>

                                <div className="moduleSectionHeader" style={{ marginTop: "4px" }}>
                                  <h2>{t("latestVisit")}</h2>
                                </div>
                                {Array.isArray(row.collection_history) && row.collection_history.length > 0 ? (
                                  <div className="moduleHint" style={{ marginBottom: "12px" }}>
                                    <strong>{t("lastThreeVisits")}</strong>
                                    {row.collection_history.map((visit, index) => (
                                      <div key={`${row.customer_code || key}-visit-${visit.id || visit.saved_at || index}`} style={{ marginTop: index === 0 ? "8px" : "4px" }}>
                                        {renderVisitHistoryLine(visit, t)}
                                      </div>
                                    ))}
                                    {renderCollectionCopyLinks(row.latest_collection)}
                                  </div>
                                ) : row.latest_collection ? (
                                  <div className="moduleHint" style={{ marginBottom: "12px" }}>
                                    {renderVisitHistoryLine(row.latest_collection, t)}
                                    {renderCollectionCopyLinks(row.latest_collection)}
                                  </div>
                                ) : <div className="moduleHint" style={{ marginBottom: "12px" }}>{t("noLatestVisit")}</div>}

                                <div className="moduleFilterRow moduleCollectorFormGrid">
                                  <label>
                                    {t("visitOutcome")}
                                    <select
                                      className="moduleInput"
                                      value={form.visitOutcome}
                                      onChange={(event) => {
                                        const nextOutcome = event.target.value;
                                        setForm((current) => {
                                          const next = { ...current, visitOutcome: nextOutcome };
                                          return nextOutcome === "FUNDS_RECEIVED"
                                            ? applyFundsReceivedDefaults(next, row, getTodayDateKey())
                                            : next;
                                        });
                                      }}
                                    >
                                      <option value="">{t("selectOutcome")}</option>
                                      <option value="FUNDS_RECEIVED">{t("fundsReceived")}</option>
                                      <option value="ASKED_COME_LATER">{t("askedComeLater")}</option>
                                      <option value="RESPONSIBLE_NOT_AVAILABLE">{t("responsibleAbsent")}</option>
                                      <option value="WRONG_CREDIT_DAYS">{t("wrongCreditDays")}</option>
                                      <option value="NO_DUE_AS_PER_CUSTOMER">{t("noDueAsPerCustomer")}</option>
                                      <option value="TRANSFER_TO_LEGAL">{t("outcomeTransferLegal")}</option>
                                    </select>
                                  </label>
                                  <label>
                                    {t("amountReceived")}
                                    <input
                                      className="moduleInput"
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={form.amountReceived}
                                      onChange={(event) => {
                                        const amountReceived = event.target.value;
                                        setForm((current) => {
                                          const next = { ...current, amountReceived };
                                          if (
                                            collectionVisitShowsFollowUp(next.visitOutcome, amountReceived, row.total_due_amount)
                                            && !String(next.nextVisitAt || "").trim()
                                          ) {
                                            next.nextVisitAt = defaultCollectionNextVisitDate(getTodayDateKey(), 7);
                                          }
                                          return next;
                                        });
                                      }}
                                      disabled={form.visitOutcome !== "FUNDS_RECEIVED"}
                                    />
                                    {form.visitOutcome === "FUNDS_RECEIVED" ? (
                                      <span className="moduleHint" style={{ display: "block", marginTop: "4px" }}>{t("amountPrefillHint")}</span>
                                    ) : null}
                                  </label>
                                  <div className="moduleFieldFull">
                                    <div>{t("modeOfReceipt")}</div>
                                    <div className="collectionChoiceRow">
                                      {[
                                        ["CASH", t("cash")],
                                        ["CHEQUE", t("cheque")],
                                        ["BANK_TRANSFER", t("bankTransfer")],
                                        ["ATM_MACHINE", t("atmMachine")],
                                      ].map(([mode, label]) => (
                                        <button
                                          key={mode}
                                          type="button"
                                          className={`collectionChoiceChip ${form.receiptMode === mode ? "active" : ""}`}
                                          disabled={form.visitOutcome !== "FUNDS_RECEIVED"}
                                          onClick={() => setForm((current) => ({ ...current, receiptMode: mode }))}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  {form.visitOutcome === "FUNDS_RECEIVED" && Number(form.amountReceived || 0) > 0 ? (
                                    <div className="moduleFieldFull moduleHint">
                                      {collectionVisitShowsFollowUp(form.visitOutcome, form.amountReceived, row.total_due_amount)
                                        ? t("partialFollowUpNeeded")
                                        : t("paidFollowUpHidden")}
                                    </div>
                                  ) : null}
                                  {collectionVisitShowsFollowUp(form.visitOutcome, form.amountReceived, row.total_due_amount) ? (
                                    <>
                                      <label className="moduleFieldFull">
                                        {t("nextVisit")}
                                        <div className="collectionChoiceRow">
                                          {[3, 7, 14].map((days) => {
                                            const value = defaultCollectionNextVisitDate(getTodayDateKey(), days);
                                            return (
                                              <button
                                                key={days}
                                                type="button"
                                                className={`collectionChoiceChip ${form.nextVisitAt === value ? "active" : ""}`}
                                                onClick={() => setForm((current) => ({ ...current, nextVisitAt: value }))}
                                              >
                                                {t(days === 3 ? "nextVisitIn3" : days === 7 ? "nextVisitIn7" : "nextVisitIn14")}
                                              </button>
                                            );
                                          })}
                                        </div>
                                        <input
                                          className="moduleInput"
                                          type="date"
                                          min={getTodayDateKey()}
                                          value={form.nextVisitAt}
                                          onChange={(event) => {
                                            const value = event.target.value;
                                            try {
                                              if (value) validateNextVisitDate(value);
                                              setForm((current) => ({ ...current, nextVisitAt: value }));
                                            } catch (validationError) {
                                              setForm((current) => ({ ...current, nextVisitAt: "" }));
                                              showPopup({
                                                message: String(validationError?.message || "").includes("past")
                                                  ? t("msgNextVisitPast")
                                                  : t("msgNextVisitRequired"),
                                                variant: "error",
                                              });
                                            }
                                          }}
                                        />
                                      </label>
                                      <label className="moduleFieldFull">
                                        {t("remark")}
                                        <textarea
                                          className="moduleTextArea"
                                          rows={3}
                                          value={language === "ar" ? form.remarkArabic : (form.remarkEnglish || form.remarkArabic)}
                                          required={collectionVisitRequiresRemark(
                                            determinePaymentStatus(form.visitOutcome, form.amountReceived, row.total_due_amount),
                                            form.visitOutcome,
                                          )}
                                          onChange={(event) => {
                                            const value = event.target.value;
                                            setForm((current) => (
                                              language === "ar"
                                                ? { ...current, remarkArabic: value }
                                                : { ...current, remarkEnglish: value }
                                            ));
                                          }}
                                        />
                                        <span className="moduleHint" style={{ display: "block", marginTop: "4px" }}>{t("remarkHint")}</span>
                                      </label>
                                      <div className="moduleInlineStack" style={{ marginTop: "4px", marginBottom: "4px" }}>
                                        <button type="button" className="moduleInlineButton moduleActionButton" onClick={startDictation}>{isDictating ? `${t("dictation")}...` : t("dictation")}</button>
                                        {isTranslating ? <span className="moduleHint">{t("translating")}</span> : null}
                                      </div>
                                    </>
                                  ) : null}
                                  <label className="moduleFieldFull">
                                    {t("receiptCopy")}
                                    {form.visitOutcome === "FUNDS_RECEIVED" ? (
                                      <label className="collectionReceiptPhotoButton" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                                        {t("takeReceiptPhoto")}
                                        <input
                                          hidden
                                          type="file"
                                          accept="image/*"
                                          capture="environment"
                                          required={form.visitOutcome === "FUNDS_RECEIVED"}
                                          onChange={(event) => setForm((current) => ({ ...current, receiptCopy: event.target.files?.[0] || null }))}
                                        />
                                      </label>
                                    ) : (
                                      <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "6px" }}>
                                        <label className="moduleInlineButton moduleActionButton">
                                          {t("capturePhoto")}
                                          <input
                                            hidden
                                            type="file"
                                            accept="image/*"
                                            capture="environment"
                                            onChange={(event) => setForm((current) => ({ ...current, receiptCopy: event.target.files?.[0] || null }))}
                                          />
                                        </label>
                                      </div>
                                    )}
                                    <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "6px" }}>
                                      <label className="moduleInlineButton moduleActionButton">
                                        {t("chooseFile")}
                                        <input
                                          hidden
                                          type="file"
                                          accept="image/*,application/pdf"
                                          onChange={(event) => setForm((current) => ({ ...current, receiptCopy: event.target.files?.[0] || null }))}
                                        />
                                      </label>
                                    </div>
                                    {form.receiptCopy ? (
                                      <div className="moduleHint" style={{ marginTop: "6px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                        <span>{t("attachmentSelected")}: {form.receiptCopy.name || "receipt-copy"}</span>
                                        <button
                                          type="button"
                                          className="moduleInlineButton moduleActionButton"
                                          onClick={() => setForm((current) => ({ ...current, receiptCopy: null }))}
                                        >
                                          {t("clearAttachment")}
                                        </button>
                                      </div>
                                    ) : null}
                                  </label>
                                  {showPaymentCopy || form.paymentCopy ? (
                                    <label className="moduleFieldFull">
                                      {t("paymentCopy")}
                                      <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "6px" }}>
                                        <label className="moduleInlineButton moduleActionButton">
                                          {t("capturePhoto")}
                                          <input
                                            hidden
                                            type="file"
                                            accept="image/*"
                                            capture="environment"
                                            onChange={(event) => setForm((current) => ({ ...current, paymentCopy: event.target.files?.[0] || null }))}
                                          />
                                        </label>
                                        <label className="moduleInlineButton moduleActionButton">
                                          {t("chooseFile")}
                                          <input
                                            hidden
                                            type="file"
                                            accept="image/*,application/pdf"
                                            onChange={(event) => setForm((current) => ({ ...current, paymentCopy: event.target.files?.[0] || null }))}
                                          />
                                        </label>
                                      </div>
                                      {form.paymentCopy ? (
                                        <div className="moduleHint" style={{ marginTop: "6px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                          <span>{t("attachmentSelected")}: {form.paymentCopy.name || "payment-copy"}</span>
                                          <button
                                            type="button"
                                            className="moduleInlineButton moduleActionButton"
                                            onClick={() => setForm((current) => ({ ...current, paymentCopy: null }))}
                                          >
                                            {t("clearAttachment")}
                                          </button>
                                        </div>
                                      ) : null}
                                    </label>
                                  ) : (
                                    <button type="button" className="collectionMoreLink moduleFieldFull" onClick={() => setShowPaymentCopy(true)}>
                                      {t("addAnotherPhoto")}
                                    </button>
                                  )}
                                </div>

                                <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "12px" }}>
                                  <HoldToConfirmButton
                                    className="modulePrimaryButton progressSubmitButton"
                                    onConfirm={() => saveVisit(row)}
                                    disabled={savingCustomerCode === row.customer_code}
                                    data-state={savingCustomerCode === row.customer_code ? "pending" : collectionSavePhase}
                                  >
                                    {savingCustomerCode === row.customer_code
                                      ? t("saving")
                                      : collectionSavePhase === "queued"
                                        ? (language === "ar" ? "تم الحفظ، ستتم المزامنة" : "Saved, will sync")
                                        : collectionSavePhase === "success"
                                          ? (language === "ar" ? "تم حفظ التحصيل ✓" : "Collection saved ✓")
                                          : t("saveVisit")}
                                  </HoldToConfirmButton>
                                  {view === "legal" || row.legal_transfer?.is_transferred ? (
                                    <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => toggleLegal(row, "remove")} disabled={legalBusyCode === row.customer_code}>{legalBusyCode === row.customer_code ? t("removingLegal") : t("removeLegal")}</button>
                                  ) : (
                                    <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => saveVisit(row, { transferToLegal: true })} disabled={savingCustomerCode === row.customer_code || legalBusyCode === row.customer_code}>{t("transferLegal")}</button>
                                  )}
                                </div>

                                <label className="moduleFieldFull" style={{ marginTop: "12px", display: "block" }}>
                                  {t("legalNote")}
                                  <textarea className="moduleTextArea" rows={2} value={form.legalNote} onChange={(event) => setForm((current) => ({ ...current, legalNote: event.target.value }))} />
                                </label>

                                <label id="collector-whatsapp-summary" className="moduleFieldFull" style={{ marginTop: "12px", display: "block" }}>
                                  {t("summary")}
                                  {summaryForWhatsApp ? (
                                    <>
                                      <div className="moduleHint" style={{ marginTop: "6px", color: "#166534" }}>
                                        {whatsappShareFiles.length > 0 ? t("whatsappShareAttachmentsHint") : t("whatsappShareHint")}
                                      </div>
                                      <textarea className="moduleTextArea" rows={8} value={summaryForWhatsApp} readOnly />
                                    </>
                                  ) : (
                                    <div className="moduleHint" style={{ marginTop: "6px" }}>{t("summaryAfterSave")}</div>
                                  )}
                                </label>
                                {summaryForWhatsApp ? (
                                  <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "8px" }}>
                                    <button
                                      type="button"
                                      className="modulePrimaryButton"
                                      onClick={() => shareSummaryOnWhatsapp()}
                                    >
                                      {t("shareWhatsapp")}
                                    </button>
                                    <button type="button" className="moduleInlineButton moduleActionButton" onClick={copySummaryText}>{t("copySummary")}</button>
                                    {copyStatus ? <span className="moduleHint">{copyStatus}</span> : null}
                                  </div>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </ExportableTable>

            {!loading && visibleRows.length === 0 && visibleNotDueRows.length === 0 && (
              <div className="moduleHint">
                {String(customerFilter || "").trim()
                  ? (
                    <>
                      <div>{t("noFilterMatch")}</div>
                      <div style={{ marginTop: "6px" }}>{t("advanceLookupHint")}</div>
                      <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "8px" }}>
                        <button
                          type="button"
                          className="modulePrimaryButton"
                          disabled={advanceLookupBusy}
                          onClick={() => void lookupAdvanceCustomerForFilter(customerFilter, { openRow: true })}
                        >
                          {advanceLookupBusy ? t("lookingUpAdvance") : t("openAdvanceCustomer")}
                        </button>
                        <button
                          type="button"
                          className="moduleInlineButton moduleActionButton"
                          onClick={() => setCustomerFilter("")}
                        >
                          {t("clearCustomerFilter")}
                        </button>
                      </div>
                    </>
                  )
                  : (view === "legal" ? t("noLegal") : t("noDue"))}
              </div>
            )}
          </section>

          {loading && <div className="moduleLoading">{t("loading")}</div>}
        </div>

        {visitReportRow ? (
          <div className="moduleModalOverlay" dir={dir}>
            <div className="moduleModal" role="dialog" aria-modal="true">
              <h2>{t("visitReportTitle")}</h2>
              <p className="moduleHint">
                {visitReportRow.customer_name || visitReportRow.customer_code}
                {" · "}
                {visitReportRow.customer_code}
              </p>
              {visitReportLoading ? (
                <div className="moduleHint">{t("translating")}</div>
              ) : (
                <>
                  {Array.isArray(visitReportRow.collection_history) && visitReportRow.collection_history.length > 1 ? (
                    <p className="moduleHint">{t("lastThreeVisits")}</p>
                  ) : null}
                  <textarea className="moduleTextArea" rows={22} value={visitReportText} readOnly />
                </>
              )}
              <div className="moduleOrderActions">
                <button
                  type="button"
                  className="modulePrimaryButton"
                  onClick={async () => {
                    const copied = await copyTextToClipboard(visitReportText);
                    if (copied) {
                      setCopyStatus(t("copied"));
                      setTimeout(() => setCopyStatus(""), 1200);
                    }
                  }}
                  disabled={!visitReportText}
                >
                  {t("copySummary")}
                </button>
                <button
                  type="button"
                  className="moduleSecondaryButton"
                  onClick={() => {
                    setVisitReportRow(null);
                    setVisitReportText("");
                  }}
                >
                  {t("close")}
                </button>
              </div>
              {copyStatus ? <div className="moduleHint">{copyStatus}</div> : null}
            </div>
          </div>
        ) : null}

        {locationPrompt ? (
          <div className="moduleModalOverlay" dir={dir}>
            <div className="moduleModal" role="dialog" aria-modal="true">
              <h2>
                {locationPrompt.reportOnlyBlocked
                  ? t("locationReportOnlyTitle")
                  : t("locationUpdateTitle")}
              </h2>
              <p>{locationPrompt.message}</p>
              <div className="moduleOrderActions">
                {locationPrompt.reportOnlyBlocked ? (
                  <button
                    type="button"
                    className="modulePrimaryButton"
                    onClick={() => finishLocationPrompt(CUSTOMER_LOCATION_UPDATE_REPORT_ONLY)}
                  >
                    {t("locationReportOnlyOk")}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="modulePrimaryButton"
                      onClick={() => finishLocationPrompt(CUSTOMER_LOCATION_UPDATE_UPDATE)}
                    >
                      {t("locationUpdateAndSave")}
                    </button>
                    <button
                      type="button"
                      className="moduleSecondaryButton"
                      onClick={() => finishLocationPrompt(CUSTOMER_LOCATION_UPDATE_SKIP)}
                    >
                      {t("locationSaveWithoutUpdate")}
                    </button>
                    <button
                      type="button"
                      className="moduleInlineButton"
                      onClick={() => finishLocationPrompt(CUSTOMER_LOCATION_UPDATE_CANCEL)}
                    >
                      {t("cancel")}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </MorningAttendanceGate>
  );
}