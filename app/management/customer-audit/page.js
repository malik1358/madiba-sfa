"use client";

const PRICE_CACHE_API = "/api/pricing/cache";

const PAGE_VERSION = "Quick Order V5";
const TEXT = {
  title: { en: "Customer Details", ar: "تفاصيل العميل" },
  subtitle: { en: "Management sales history validation", ar: "مراجعة سجل مبيعات العملاء" },
  home: { en: "← Home", ar: "← الرئيسية" },
  customers: { en: "← Customers", ar: "← العملاء" },
  loadingCustomer: { en: "Loading customer history...", ar: "جاري تحميل سجل العميل..." },
  cacheRefreshing: { en: "Showing saved data. Refreshing in background...", ar: "عرض البيانات المحفوظة. جاري التحديث في الخلفية..." },
};

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import ExportableTable from "../../components/ExportableTable";
import RepeatLastOrderButton from "../../components/RepeatLastOrderButton";
import { buildRepeatLastOrderQuantities } from "../../lib/repeatLastOrder";
import { maxOrderQtyForEodStock } from "../../lib/eodStock.js";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { getSupabaseClient } from "../../lib/supabase";
import { PRICE_CACHE_KEY } from "../../lib/priceApiConfig";
import { evaluateOrderSchemes } from "../../lib/orderSchemes";
import { loadPricePayload } from "../../lib/pricePayload";
import {
  allowedOrderPricingRegions,
  buildEffectivePriceList,
  normalizePaymentType,
  pricingRegionLabel,
  orderPriceMapFor,
  resolveOrderPricingRegion,
} from "../../lib/regionalPricing";
import { DEFAULT_OUTSTANDING_BUCKET_LABELS, resolveMachineOpenOutstandingForDisplay, resolveOutstandingBucketLabels, resolveOverdueDaysFromDueDate, resolveUploadedOutstandingSalesman, sortBucketLabels, toNumber as parseOutstandingNumber, visibleOutstandingBucketLabels } from "../../lib/outstanding";
import { fetchOutstandingCached, subscribeOutstandingCacheCleared } from "../../lib/mobileDataCache";
import { formatKsaDateTime } from "../../lib/workdayActivity";

import { shortDate } from "./lib/format";
import { usePopupMessages } from "../../hooks/usePopupMessages";

import CustomerList from "./components/CustomerList";
import CustomerHeader from "./components/CustomerHeader";
import MonthlyPerformance from "./components/MonthlyPerformance";
import CategoryPerformance from "./components/CategoryPerformance";
import QuickOrder from "./components/QuickOrder";
import FullItemList from "./components/FullItemList";
import InvoiceSettlement, { SalesReturnsSection } from "./components/InvoiceSettlement";
import CustomerLedgerExport from "./components/CustomerLedgerExport";
import OrderBar from "./components/OrderBar";
import OrderReview from "./components/OrderReview";
import { useStaleOrderSubmitBlock } from "../../hooks/useStaleOrderSubmitBlock";
import StaleCustomerBlockPanel from "../../components/StaleCustomerBlockPanel";
import TransactionHistory from "./components/TransactionHistory";
import VisitHistory from "./components/VisitHistory";
import LoadingScreen from "./components/LoadingScreen";
import SkeletonHandoff, { CardListSkeleton, TableSkeleton } from "../../components/SkeletonHandoff";
import EmptyState from "./components/EmptyState";
import { useCustomerData } from "./hooks/useCustomerData";
import { useAnalytics } from "./hooks/useAnalytics";
import { useQuickOrder } from "./hooks/useQuickOrder";
import { useOrder } from "./hooks/useOrder";
import { isQueuedPendingOrderId } from "../../lib/queuedSalesOrders";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { buildOrderCatalog } from "./lib/orderHelpers";
import { resolveCustomerAuditSalesmanFilter } from "./lib/helpers";
import { buildPaymentSettlementLedger } from "../../lib/paymentBehavior.js";
import { isAdminRole } from "../../lib/moduleAccess.js";
import { fetchCustomerOrderBlockStatus } from "../../lib/customerOrderBlockClient.js";
import { blockedByAvgDaysMessage, canSaveBlockedCustomerQuotation, cashOrderAllowedDespiteBlockMessage, isSalesOrderSubmissionBlocked, resolveDisplayedOrderBlock } from "../../lib/customerOrderBlock.js";
import {
  canSaveLateCashQuotation,
  evaluateLateCashOrderBlock,
  isCashOrderBlockedByLatePayment,
  lateCashHistoryPendingMessage,
  lateCashOrderBlockMessage,
  lateCashQuotationHint,
} from "../../lib/lateCashOrderBlock.js";

function formatAmount(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function sumOutstandingPending(invoices) {
  return (Array.isArray(invoices) ? invoices : []).reduce(
    (total, row) => total + parseOutstandingNumber(row?.pending_amount),
    0,
  );
}

function CustomerAuditPageContent() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  usePopupMessages({ message, error });
  const [priceList, setPriceList] = useState({});
  const [regionPriceMaps, setRegionPriceMaps] = useState({});
  const [retailRegionPriceMaps, setRetailRegionPriceMaps] = useState({});
  const [pricingType, setPricingType] = useState("wholesale");
  const [cashDiscountMap, setCashDiscountMap] = useState({});
  const [valueDiscountMap, setValueDiscountMap] = useState({});
  const [schemes, setSchemes] = useState([]);
  const [quantityControls, setQuantityControls] = useState([]);
  const [eodStock, setEodStock] = useState(null);
  const [paymentType, setPaymentType] = useState("credit");
  const [selectedPricingRegion, setSelectedPricingRegion] = useState("");
  const [priceSheetItems, setPriceSheetItems] = useState([]);
  const [requestedCustomerCode, setRequestedCustomerCode] = useState("");
  const [outstandingLoading, setOutstandingLoading] = useState(false);
  const [auditSubmitPhase, setAuditSubmitPhase] = useState("idle");
  const [outstandingLoadFailed, setOutstandingLoadFailed] = useState(false);
  const [outstandingRefreshToken, setOutstandingRefreshToken] = useState(0);
  const [outstandingInfo, setOutstandingInfo] = useState({
    uploadedAt: "",
    fileName: "",
    bucketLabels: [],
    customer: null,
    customerInvoices: [],
    needsInvoiceRowsReupload: false,
  });
  const [orderBlock, setOrderBlock] = useState(null);
  const [updatingOrderBlock, setUpdatingOrderBlock] = useState(false);

  const {
    customers,
    salesmen,
    selectedSalesman,
    setSelectedSalesman,
    search,
    setSearch,
    selectedCustomer,
    transactions,
    peerTransactions,
    receipts,
    receiptsPending,
    visits,
    loadingVisits,
    itemMaster,
    itemMasterStatus,
    loading,
    searching,
    loadingCustomer,
    refreshing,
    expandedCategories,
    toggleCategory,
    openCustomer,
    closeCustomer,
    accessScope,
  } = useCustomerData({ setError, setMessage });

  const { access } = useModuleAccess();
  const isAdmin = isAdminRole(access?.role);
  const collectorLedgerOnly = Boolean(access?.collectionOnly);
  const analytics = useAnalytics(transactions, receipts, {}, {
    customer: outstandingInfo.customer,
    customerInvoices: outstandingInfo.customerInvoices,
  });
  const displayedOrderBlock = useMemo(
    () => resolveDisplayedOrderBlock({
      avgDaysToPay: receiptsPending ? null : (analytics?.paymentBehavior?.avgDaysToPay ?? null),
      avgDaysToPay6m: receiptsPending ? null : (analytics?.paymentBehavior?.avgDaysToPay6m ?? null),
      payload: orderBlock,
    }),
    [analytics?.paymentBehavior?.avgDaysToPay, analytics?.paymentBehavior?.avgDaysToPay6m, orderBlock, receiptsPending],
  );
  const paymentSettlement = useMemo(() => {
    if (receiptsPending) return null;
    if (analytics?.paymentSettlement) return analytics.paymentSettlement;
    // Outstanding bills are already listed above. Do not paint them as the
    // invoice book when sales history has not loaded — that hides every other invoice.
    if (!transactions?.length) return null;
    return buildPaymentSettlementLedger({
      transactions: transactions || [],
      receipts: receipts || [],
      outstandingCustomer: outstandingInfo.customer || null,
      outstandingInvoices: outstandingInfo.customerInvoices || [],
    });
  }, [
    analytics?.paymentSettlement,
    outstandingInfo.customer,
    outstandingInfo.customerInvoices,
    receipts,
    receiptsPending,
    transactions,
  ]);
  const quickOrderSuggestions = useQuickOrder({ analytics, transactions, peerTransactions, itemMaster });
  const allowedPricingRegions = useMemo(
    () => allowedOrderPricingRegions({
      currentUserRegions: accessScope?.pricingRegions,
      currentUserRegion: accessScope?.pricingRegion,
    }),
    [accessScope]
  );
  const pricingRegion = useMemo(
    () => resolveOrderPricingRegion({
      selectedRegion: selectedPricingRegion,
      currentUserRegion: accessScope?.pricingRegion,
      currentUserRegions: accessScope?.pricingRegions,
      customerSalesmanCode: selectedCustomer?.current_salesman_code,
      pricingRegionBySalesmanCode: accessScope?.pricingRegionBySalesmanCode || {},
    }),
    [accessScope, selectedCustomer, selectedPricingRegion]
  );

  const regionPriceList = useMemo(
    () => orderPriceMapFor({ regionPriceMaps, retailRegionPriceMaps, priceMap: priceList }, pricingRegion, pricingType),
    [priceList, pricingRegion, regionPriceMaps, retailRegionPriceMaps, pricingType]
  );

  const orderCatalog = useMemo(
    () => buildOrderCatalog(itemMaster, priceSheetItems, regionPriceList),
    [itemMaster, regionPriceList, priceSheetItems],
  );
  const lateCashHistoryReady = Boolean(selectedCustomer) && !loadingCustomer && !receiptsPending;
  const lateCashOrderBlock = useMemo(
    () => (lateCashHistoryReady
      ? evaluateLateCashOrderBlock({ invoices: paymentSettlement?.invoices || [] })
      : null),
    [lateCashHistoryReady, paymentSettlement],
  );
  const cashLateWriteBlocked = Boolean(selectedCustomer)
    && String(paymentType || "").trim().toLowerCase() === "cash"
    && (!lateCashHistoryReady || isCashOrderBlockedByLatePayment(lateCashOrderBlock, paymentType));
  const {
    staleOrderBlock,
    staleOrderBlockLoading,
    refreshStaleOrderBlock,
  } = useStaleOrderSubmitBlock();

  const {
    orderItems,
    orderSummary,
    orderQuantities,
    setOrderQuantities,
    savingOrder,
    savingQuotation,
    submittingOrder,
    deletingDraft,
    showOrderReview,
    setShowOrderReview,
    updateQty,
    increaseQty,
    decreaseQty,
    saveDraft,
    submitOrder,
    deleteDraft,
    draftOrderId,
    loadedOrderStatus,
    enforceEodStockCap,
  } = useOrder({
    analytics,
    quickOrderAllItems: [
      ...quickOrderSuggestions.newItems,
      ...quickOrderSuggestions.notBoughtRecently,
      ...quickOrderSuggestions.buyingLess,
    ],
    catalogItems: orderCatalog,
    selectedCustomer,
    priceList: regionPriceList,
    paymentType,
    setPaymentType,
    cashDiscountMap,
    valueDiscountMap,
    schemes,
    quantityControls,
    eodStock,
    pricingRegion,
    setPricingRegion: setSelectedPricingRegion,
    pricingType,
    setPricingType,
    setError,
    setMessage,
    accessScope,
    language,
    userRole: access.role,
    orderBlock: displayedOrderBlock,
    lateCashOrderBlock,
    lateCashHistoryReady,
    staleOrderSubmitBlock: staleOrderBlock,
  });

  const canSaveQuotation = useMemo(() => {
    if (String(loadedOrderStatus || "DRAFT").toUpperCase() !== "DRAFT") return false;
    const outstandingReady = !outstandingLoading && !outstandingLoadFailed && Boolean(paymentSettlement);
    return canSaveBlockedCustomerQuotation({
      blockStatus: displayedOrderBlock,
      outstandingTotal: outstandingReady
        ? Number(resolveMachineOpenOutstandingForDisplay({
          outstanding: outstandingInfo,
          paymentSettlement,
        }).customer?.total_outstanding || 0)
        : null,
    }) || canSaveLateCashQuotation({ lateCashStatus: lateCashOrderBlock, paymentType });
  }, [displayedOrderBlock, lateCashOrderBlock, loadedOrderStatus, outstandingInfo, outstandingLoadFailed, outstandingLoading, paymentSettlement, paymentType]);
  const saveQuotation = useCallback(() => saveDraft({ asQuotation: true }), [saveDraft]);

  const schemeApplications = useMemo(
    () => evaluateOrderSchemes(orderQuantities || {}, schemes),
    [orderQuantities, schemes],
  );
  const repeatLastOrder = useMemo(
    () => buildRepeatLastOrderQuantities(transactions, {
      masterUnits: eodStock?.masterUnits,
      allowedCodes: orderCatalog.map((item) => item.item_code),
      priceList: regionPriceList,
      maxQtyFor: enforceEodStockCap ? (code) => maxOrderQtyForEodStock(eodStock, code) : null,
    }),
    [eodStock, enforceEodStockCap, orderCatalog, regionPriceList, transactions],
  );

  const displayPriceList = useMemo(
    () => buildEffectivePriceList({
      wholesaleMap: regionPriceList,
      cashDiscountMap,
      valueDiscountMap,
      paymentType,
      quantities: orderQuantities || {},
      schemeApplications,
    }),
    [cashDiscountMap, orderQuantities, paymentType, regionPriceList, schemeApplications, valueDiscountMap]
  );

  useEffect(() => {
    return subscribeOutstandingCacheCleared(() => {
      setOutstandingRefreshToken((value) => value + 1);
    });
  }, []);

  useEffect(() => {
    async function loadOutstanding() {
      if (!selectedCustomer) {
        setOutstandingInfo({ uploadedAt: "", fileName: "", bucketLabels: [], customer: null, customerInvoices: [], needsInvoiceRowsReupload: false });
        setOutstandingLoadFailed(false);
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) return;

      setOutstandingLoading(true);
      setOutstandingLoadFailed(false);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session?.access_token) throw new Error("Please login again.");

        const outstandingResult = await fetchOutstandingCached(
          session.access_token,
          selectedCustomer.customer_code,
          selectedCustomer.customer_name,
          {
            forceRefresh: outstandingRefreshToken > 0,
            onUpdate: (fresh) => {
              setOutstandingLoadFailed(false);
              setOutstandingInfo({
                uploadedAt: String(fresh.uploadedAt || ""),
                fileName: String(fresh.fileName || ""),
                bucketLabels: sortBucketLabels(fresh.bucketLabels || []),
                customer: fresh.customer || null,
                customerInvoices: Array.isArray(fresh.customerInvoices) ? fresh.customerInvoices : [],
                needsInvoiceRowsReupload: Boolean(fresh.needsInvoiceRowsReupload),
              });
            },
          },
        );

        const payload = outstandingResult.data;
        setOutstandingLoadFailed(false);
        setOutstandingInfo({
          uploadedAt: String(payload.uploadedAt || ""),
          fileName: String(payload.fileName || ""),
          bucketLabels: sortBucketLabels(payload.bucketLabels || []),
          customer: payload.customer || null,
          customerInvoices: Array.isArray(payload.customerInvoices) ? payload.customerInvoices : [],
          needsInvoiceRowsReupload: Boolean(payload.needsInvoiceRowsReupload),
        });
      } catch (err) {
        setOutstandingLoadFailed(true);
        setOutstandingInfo({ uploadedAt: "", fileName: "", bucketLabels: [], customer: null, customerInvoices: [], needsInvoiceRowsReupload: false });
        setError(err.message || "Unable to load outstanding data.");
      } finally {
        setOutstandingLoading(false);
      }
    }

    loadOutstanding();
  }, [outstandingRefreshToken, selectedCustomer, setError]);

  useEffect(() => {
    async function loadOrderBlock() {
      if (!selectedCustomer?.customer_code) {
        setOrderBlock(null);
        return;
      }
      const supabase = getSupabaseClient();
      if (!supabase) return;

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error("Please login again.");

        const payload = await fetchCustomerOrderBlockStatus(
          session.access_token,
          selectedCustomer.customer_code,
          selectedCustomer.customer_name,
        );
        setOrderBlock(payload);
      } catch {
        setOrderBlock(null);
      }
    }

    loadOrderBlock();
  }, [selectedCustomer?.customer_code, selectedCustomer?.customer_name]);

  const toggleOrderBlockOverride = useCallback(async () => {
    if (!selectedCustomer?.customer_code || !displayedOrderBlock || !isAdmin) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const nextUnblocked = !displayedOrderBlock.isAdminUnblocked;
    setUpdatingOrderBlock(true);
    setError("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please login again.");

      const response = await fetch("/api/customer-order-block", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerCode: selectedCustomer.customer_code,
          customerName: selectedCustomer.customer_name,
          isUnblocked: nextUnblocked,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to update customer unblock override.");
      }
      setOrderBlock(payload);
      setMessage(nextUnblocked
        ? "Customer unblocked for sales orders today (KSA). The block returns tomorrow."
        : "Customer follows automatic block rule now.");
    } catch (err) {
      setError(err.message || "Unable to update customer unblock override.");
    } finally {
      setUpdatingOrderBlock(false);
    }
  }, [displayedOrderBlock, isAdmin, selectedCustomer, setError, setMessage]);

  const visibleOutstandingBuckets = useMemo(() => {
    const resolved = resolveOutstandingBucketLabels(
      outstandingInfo.bucketLabels,
      outstandingInfo.customer?.buckets
    );
    const baseLabels = resolved.length ? resolved : DEFAULT_OUTSTANDING_BUCKET_LABELS;
    return visibleOutstandingBucketLabels(baseLabels, outstandingInfo.customer?.buckets);
  }, [outstandingInfo.bucketLabels, outstandingInfo.customer]);

  const outstandingSalesman = useMemo(
    () => resolveUploadedOutstandingSalesman({
      customerInvoices: outstandingInfo.customerInvoices,
      aggregateRowSalesman: outstandingInfo.customer?.salesman,
    }),
    [outstandingInfo.customer?.salesman, outstandingInfo.customerInvoices],
  );

  useEffect(() => {
    if (!selectedCustomer?.customer_code) return undefined;

    let cancelled = false;
    async function loadPrices() {
      try {
        const parsed = await loadPricePayload(PRICE_CACHE_API, PRICE_CACHE_KEY);
        if (cancelled) return;
        setPriceList(parsed.priceMap || {});
        setRegionPriceMaps(parsed.regionPriceMaps || {});
        setRetailRegionPriceMaps(parsed.retailRegionPriceMaps || {});
        setCashDiscountMap(parsed.cashDiscountMap || {});
        setValueDiscountMap(parsed.valueDiscountMap || {});
        setSchemes(parsed.schemes || []);
        setQuantityControls(parsed.quantityControls || []);
        setEodStock(parsed.eodStock || null);
        setPriceSheetItems(parsed.sheetItems || []);
      } catch {
        // Keep previous prices if fresh fetch fails.
      }
    }

    loadPrices();
    return () => {
      cancelled = true;
    };
  }, [selectedCustomer?.customer_code]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const salesmanFilter = resolveCustomerAuditSalesmanFilter(selectedSalesman, salesmen);

    return customers.filter((customer) => {
      const salesmanOK = salesmanFilter.length === 0
        || salesmanFilter.includes(customer.current_salesman_code)
        || salesmanFilter.includes(customer.previous_salesman_code);
      if (!salesmanOK) return false;
      if (!q) return true;

      return (
        String(customer.customer_code || "").toLowerCase().includes(q) ||
        String(customer.customer_name || "").toLowerCase().includes(q)
      );
    });
  }, [customers, selectedSalesman, salesmen, search]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setRequestedCustomerCode(String(params.get("customer_code") || "").trim().toUpperCase());
  }, []);

  function handleOpenCustomer(customer) {
    setOrderQuantities({});
    setShowOrderReview(false);
    openCustomer(customer);
  }

  function handleCloseCustomer() {
    closeCustomer();
    setOrderQuantities({});
    setShowOrderReview(false);
    setMessage("");
    setError("");
  }

  useEffect(() => {
    if (!requestedCustomerCode || selectedCustomer) return undefined;

    let cancelled = false;
    (async () => {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || cancelled) return;

      const response = await fetch(`/api/customers/lookup?code=${encodeURIComponent(requestedCustomerCode)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (cancelled) return;
      if (!response.ok || !payload.customer) {
        setError(payload.error || "Customer not found.");
        return;
      }
      setOrderQuantities({});
      setShowOrderReview(false);
      openCustomer(payload.customer);
    })();

    return () => {
      cancelled = true;
    };
  }, [requestedCustomerCode, selectedCustomer, openCustomer, setError]);

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Customer details unavailable"
        message="The customer details screen needs Supabase credentials to load customer and sales data."
      />
    );
  }

  if (loading) {
    return <LoadingScreen title={t("title")} subtitle="Loading customer data..." />;
  }

  if (!selectedCustomer) {
    return (
      <main className="auditPage" dir={dir}>
        <div className="auditShell">
          <div className="auditTop">
            <div>
              <div className="auditBrand">MADIBA SFA</div>
              <h1>{t("title")}</h1>
              <p className="auditSubtitle">{t("subtitle")}</p>
            </div>
            <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><a href="/management" className="auditHomeButton">{t("home")}</a></div>
          </div>

          {error && error.toLowerCase().includes("login") ? (
            <div style={{ marginTop: "8px" }}>
              <Link href="/" className="moduleInlineButton">Go to login</Link>
            </div>
          ) : null}
          {refreshing && <div className="moduleHint">{t("cacheRefreshing")}</div>}

          <CustomerList
            customers={filteredCustomers}
            selectedSalesman={selectedSalesman}
            setSelectedSalesman={setSelectedSalesman}
            search={search}
            setSearch={setSearch}
            salesmen={salesmen}
            openCustomer={handleOpenCustomer}
            searching={searching}
            language={language}
          />

          <div className="auditVersion">Page updated: {PAGE_VERSION}</div>
        </div>
      </main>
    );
  }

  if (loadingCustomer) {
    return (
      <main className="auditPage" dir={dir}>
        <div className="auditShell">
          <div className="auditTop">
            <div>
              <div className="auditBrand">MADIBA SFA</div>
              <h1>{t("title")}</h1>
              <p className="auditSubtitle">{t("loadingCustomer")}</p>
            </div>
            <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><a href="/management" className="auditHomeButton">{t("home")}</a></div>
          </div>
          <button type="button" className="auditBackButton" onClick={handleCloseCustomer}>{t("customers")}</button>
          <SkeletonHandoff loading skeleton={(
            <>
              <CardListSkeleton cards={3} />
              <TableSkeleton rows={7} columns={5} />
            </>
          )} label={t("loadingCustomer")}>
            <p className="auditSubtitle">{t("loadingCustomer")}</p>
          </SkeletonHandoff>
        </div>
      </main>
    );
  }

  return (

    <MorningAttendanceGate>
    <main className="auditPage" dir={dir}>
      <div className="auditShell">
        <div className="auditTop">
          <div>
            <div className="auditBrand">MADIBA SFA</div>
            <h1>{t("title")}</h1>
            <p className="auditSubtitle">{t("subtitle")}</p>
          </div>
          <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><a href="/management" className="auditHomeButton">{t("home")}</a></div>
        </div>

        <button type="button" className="auditBackButton" onClick={handleCloseCustomer}>{t("customers")}</button>

        <CustomerHeader
          customer={selectedCustomer}
          analytics={analytics}
          receiptsPending={receiptsPending}
          outstandingSalesman={outstandingSalesman}
          orderBlock={displayedOrderBlock}
          canManageOrderBlock={isAdmin}
          updatingOrderBlock={updatingOrderBlock}
          onToggleOrderBlock={toggleOrderBlockOverride}
          pricingRegion={pricingRegion}
          pricingType={pricingType}
          paymentType={paymentType}
          language={language}
          showOrderLink={!collectorLedgerOnly}
          showSettlementLink={!collectorLedgerOnly}
        />

        {!analytics ? (
          <EmptyState
            title={language === "ar" ? "لا يوجد سجل مبيعات" : "No sales history"}
            message={language === "ar"
              ? `لا يوجد سجل مبيعات لـ ${selectedCustomer.customer_name}. المستحقات وتفاصيل العميل ما زالت ظاهرة أدناه.`
              : `No sales history was found for ${selectedCustomer.customer_name}. Outstanding and customer details are still shown below.`}
          />
        ) : null}

        <section className="auditSection">
          <div className="auditTransactionHeader">
            <div>
              <h3>{language === "ar" ? "المستحقات حسب العميل" : "Outstanding Customerwise"}</h3>
              <p className="auditSectionNote">
                {outstandingInfo.uploadedAt
                  ? `Latest upload: ${formatKsaDateTime(outstandingInfo.uploadedAt)}`
                  : "No outstanding upload yet"}
              </p>
            </div>
          </div>

          {outstandingLoading && (
            <SkeletonHandoff loading skeleton={<TableSkeleton rows={4} columns={4} />} label="Loading outstanding buckets...">
              <div className="auditEmpty">Loading outstanding buckets...</div>
            </SkeletonHandoff>
          )}

          {!outstandingLoading && receiptsPending ? (
            <div className="auditSectionNote" style={{ marginTop: "8px" }}>
              <strong>Payment behavior:</strong> Loading receipts…
            </div>
          ) : null}

          {!outstandingLoading && !receiptsPending && analytics?.paymentBehavior ? (
            <div className="auditSectionNote" style={{ marginTop: "8px" }}>
              <strong>Payment behavior:</strong>{" "}
              {analytics.paymentBehavior.avgDaysToPay != null
                ? `Avg ${analytics.paymentBehavior.avgDaysToPay} days to pay`
                  + (Number(analytics.paymentBehavior.openAmountInAvg || 0) > 0.009
                    ? " (paid avg + open invoices older than that avg)"
                    : " from collected receipts")
                : "Avg days to pay unavailable (need sales + receipts or open invoices)"}
              {analytics.paymentBehavior.avgDaysToPay6m != null
                ? ` · 6m ${analytics.paymentBehavior.avgDaysToPay6m}`
                : ""}
              {analytics.paymentBehavior.avgDaysPaidOnly != null
                && Number(analytics.paymentBehavior.openAmountInAvg || 0) > 0.009
                && analytics.paymentBehavior.avgDaysPaidOnly !== analytics.paymentBehavior.avgDaysToPay
                ? ` · paid-only ${analytics.paymentBehavior.avgDaysPaidOnly}d`
                : ""}
              {analytics.paymentBehavior.matchedInvoiceCount
                ? ` · ${analytics.paymentBehavior.matchedInvoiceCount} invoices matched`
                : ""}
              {Number(analytics.paymentBehavior.outstandingTotal || 0) > 0
                ? ` · unpaid ${formatAmount(analytics.paymentBehavior.outstandingTotal)}`
                : ""}
              {Number(analytics.paymentBehavior.outstandingOldestDays || 0) > 0
                ? ` · oldest unpaid invoice ${analytics.paymentBehavior.outstandingOldestDays}d`
                : ""}
              {" · "}
              <Link
                href={`/management/payment-settlement?customer_code=${encodeURIComponent(selectedCustomer.customer_code || "")}`}
              >
                View settlement
              </Link>
            </div>
          ) : null}

          {!outstandingLoading && (
            <>
              <ExportableTable filename="customer-outstanding-buckets" sheetName="Outstanding" className="moduleTableWrap" style={{ marginTop: "10px" }}>
                <table className="moduleTable">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      {visibleOutstandingBuckets.map((label) => (
                        <th key={`audit-out-bucket-${label}`}>{label} days</th>
                      ))}
                      <th>Open Invoices</th>
                      <th>Total Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{selectedCustomer.customer_code} - {selectedCustomer.customer_name}</td>
                      {visibleOutstandingBuckets.map((label) => (
                        <td key={`audit-out-val-${label}`}>{formatAmount(parseOutstandingNumber(outstandingInfo.customer?.buckets?.[label]))}</td>
                      ))}
                      <td>{formatCount(parseOutstandingNumber(outstandingInfo.customer?.open_invoices))}</td>
                      <td>
                        {formatAmount(
                          sumOutstandingPending(outstandingInfo.customerInvoices)
                          || parseOutstandingNumber(outstandingInfo.customer?.total_outstanding),
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </ExportableTable>

              <ExportableTable filename="customer-outstanding-invoices" sheetName="Invoices" className="moduleTableWrap" style={{ marginTop: "10px" }}>
                <table className="moduleTable">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Ref. No.</th>
                      <th>Pending Amount</th>
                      <th>Due Date</th>
                      <th>Overdue Days</th>
                      <th>Invoice Day</th>
                      <th>Salesman</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(outstandingInfo.customerInvoices || []).map((invoice, index) => (
                      <tr key={`${invoice.ref_no || "no-ref"}-${invoice.due_date || "no-due"}-${index}`}>
                        <td>{invoice.invoice_date || "-"}</td>
                        <td>{invoice.ref_no || "-"}</td>
                        <td>{formatAmount(parseOutstandingNumber(invoice.pending_amount))}</td>
                        <td>{invoice.due_date || "-"}</td>
                        <td>{formatCount(resolveOverdueDaysFromDueDate(invoice))}</td>
                        <td>{formatCount(parseOutstandingNumber(invoice.invoice_day))}</td>
                        <td>{invoice.salesman || "-"}</td>
                      </tr>
                    ))}
                    {(!Array.isArray(outstandingInfo.customerInvoices) || outstandingInfo.customerInvoices.length === 0) && (
                      <tr>
                        <td colSpan={7}>
                          {outstandingInfo.needsInvoiceRowsReupload
                            ? "Invoice-level rows are missing in current dataset. Re-upload the outstanding file once to include Ref No and invoice row details."
                            : "No invoice-level rows found for this customer in the latest upload."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </ExportableTable>

              {paymentSettlement ? (
                <div style={{ marginTop: "12px" }}>
                  <SalesReturnsSection ledger={paymentSettlement} filenamePrefix="customer-outstanding" />
                </div>
              ) : null}
            </>
          )}

          {!outstandingLoading && !outstandingInfo.customer && (
            <div className="auditEmpty">No outstanding row found for this customer in latest upload. Showing zeros.</div>
          )}
        </section>

        {receiptsPending ? (
          <section className="auditSection">
            <div className="auditTransactionHeader">
              <div>
                <h3>Invoices & Settlement</h3>
                <p className="auditSectionNote">Loading receipts…</p>
              </div>
            </div>
          </section>
        ) : null}

        {!receiptsPending && !outstandingLoading && paymentSettlement ? (
          <>
            <CustomerLedgerExport
              customer={selectedCustomer}
              ledger={paymentSettlement}
              outstandingCustomer={outstandingInfo.customer}
              outstandingInvoices={outstandingInfo.customerInvoices}
              outstandingBucketLabels={visibleOutstandingBuckets}
              tallyOutstandingKnown={!outstandingLoadFailed}
              language={language}
              viewerProfile={{
                role: access?.role,
                salesmanCode: access?.salesmanCode,
                salesmanName: access?.salesmanName,
                email: access?.email,
              }}
            />
            <InvoiceSettlement ledger={paymentSettlement} hideCreditNotesTable />
          </>
        ) : null}

        {collectorLedgerOnly ? null : (
        <section className="auditSection">
          <div className="auditTransactionHeader">
            <div>
              <h3>Price Status</h3>
              <p className="auditSectionNote">Current price load for the order workflow.</p>
            </div>
            <button type="button" className="auditTransactionToggle" onClick={() => window.print()}>Print / Save PDF</button>
          </div>
          <div className="auditEmpty" style={{ marginTop: "8px" }}>
            Loaded {Object.keys(regionPriceList).length} {pricingRegionLabel(pricingRegion)} {pricingType} prices • Item master {itemMasterStatus}
          </div>
          <div className="moduleFilterRow" style={{ marginTop: "10px" }}>
            {allowedPricingRegions.length > 1 ? (
              <label>
                Pricing Region
                <select
                  className="moduleInput"
                  value={pricingRegion}
                  onChange={(event) => setSelectedPricingRegion(event.target.value)}
                >
                  {allowedPricingRegions.map((region) => (
                    <option key={region} value={region}>
                      {pricingRegionLabel(region)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              Payment Type
              <select
                className="moduleInput"
                value={paymentType}
                onChange={(event) => setPaymentType(normalizePaymentType(event.target.value))}
              >
                <option value="credit">Credit</option>
                <option value="cash">Cash</option>
              </select>
            </label>
          </div>
          {displayedOrderBlock?.blocked || cashLateWriteBlocked ? (
            <div
              className="moduleHint"
              style={{
                marginTop: "10px",
                fontWeight: 700,
                color: (isSalesOrderSubmissionBlocked(displayedOrderBlock, paymentType) || cashLateWriteBlocked) ? "#9b1c1c" : undefined,
              }}
            >
              {displayedOrderBlock?.blocked
                ? (isSalesOrderSubmissionBlocked(displayedOrderBlock, paymentType)
                  ? blockedByAvgDaysMessage({
                    threshold: displayedOrderBlock.threshold,
                    avgDaysToPay: displayedOrderBlock.avgDaysToPay,
                  })
                  : (cashLateWriteBlocked
                    ? ""
                    : cashOrderAllowedDespiteBlockMessage({
                      threshold: displayedOrderBlock.threshold,
                      avgDaysToPay: displayedOrderBlock.avgDaysToPay,
                    })))
                : null}
              {cashLateWriteBlocked ? (
                <div>
                  {lateCashHistoryReady
                    ? lateCashOrderBlockMessage(lateCashOrderBlock, language)
                    : lateCashHistoryPendingMessage(language)}
                </div>
              ) : null}
              {canSaveQuotation ? (
                <div style={{ color: "var(--sfa-success)", marginTop: "4px" }}>
                  {canSaveLateCashQuotation({ lateCashStatus: lateCashOrderBlock, paymentType })
                    ? lateCashQuotationHint(language)
                    : (language === "ar"
                      ? "لا يوجد رصيد مستحق على هذا العميل، يمكنك الحفظ كعرض سعر فقط بدون إنشاء طلب."
                      : "Outstanding is zero, so you can save this as a quotation only. It will not create an order.")}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
        )}

        {analytics ? (
          <>
            {collectorLedgerOnly ? null : (
            <RepeatLastOrderButton
              itemCount={repeatLastOrder.itemCount}
              language={language}
              onRepeat={() => setOrderQuantities(repeatLastOrder.quantities)}
            />
            )}
        <MonthlyPerformance analytics={analytics} language={language} />

            {collectorLedgerOnly ? null : (
            <>
            <CategoryPerformance
              analytics={analytics}
              itemCatalog={itemMaster}
              expandedCategories={expandedCategories}
              toggleCategory={toggleCategory}
              orderQuantities={orderQuantities}
              decreaseOrderQty={decreaseQty}
              increaseOrderQty={increaseQty}
              changeOrderQty={updateQty}
              priceList={regionPriceList}
              cashDiscountMap={cashDiscountMap}
              valueDiscountMap={valueDiscountMap}
              paymentType={paymentType}
              schemeApplications={schemeApplications}
              eodStock={eodStock}
              enforceEodStockCap={enforceEodStockCap}
              language={language}
            />

            <QuickOrder
              quickOrderSuggestions={quickOrderSuggestions}
              orderQuantities={orderQuantities}
              decreaseOrderQty={decreaseQty}
              increaseOrderQty={increaseQty}
              changeOrderQty={updateQty}
              priceList={regionPriceList}
              cashDiscountMap={cashDiscountMap}
              valueDiscountMap={valueDiscountMap}
              paymentType={paymentType}
              schemeApplications={schemeApplications}
              eodStock={eodStock}
              enforceEodStockCap={enforceEodStockCap}
              pricingRegion={pricingRegion}
              language={language}
            />

            <FullItemList
              itemCatalog={itemMaster}
              priceSheetItems={priceSheetItems}
              orderQuantities={orderQuantities}
              decreaseOrderQty={decreaseQty}
              increaseOrderQty={increaseQty}
              changeOrderQty={updateQty}
              priceList={regionPriceList}
              cashDiscountMap={cashDiscountMap}
              valueDiscountMap={valueDiscountMap}
              paymentType={paymentType}
              schemeApplications={schemeApplications}
              eodStock={eodStock}
              enforceEodStockCap={enforceEodStockCap}
              pricingRegion={pricingRegion}
              language={language}
            />

            <StaleCustomerBlockPanel
              staleOrderBlock={staleOrderBlock}
              language={language}
              loading={staleOrderBlockLoading}
              onRefresh={refreshStaleOrderBlock}
              compact
            />

            <OrderBar
              orderItems={orderItems}
              orderSummary={orderSummary}
              savingOrder={savingOrder}
              submittingOrder={submittingOrder}
              deletingDraft={deletingDraft}
              saveDraft={saveDraft}
              saveQuotation={canSaveQuotation ? saveQuotation : null}
              savingQuotation={savingQuotation}
              language={language}
              deleteDraft={deleteDraft}
              setShowOrderReview={setShowOrderReview}
              priceList={displayPriceList}
              draftOrderId={draftOrderId}
              loadedOrderStatus={loadedOrderStatus}
              orderWriteBlocked={isSalesOrderSubmissionBlocked(displayedOrderBlock, paymentType) || cashLateWriteBlocked}
            />

            <OrderReview
              showOrderReview={showOrderReview}
              orderItems={orderItems}
              orderSummary={orderSummary}
              priceList={displayPriceList}
              savingOrder={savingOrder}
              submittingOrder={submittingOrder}
              deletingDraft={deletingDraft}
              saveDraft={saveDraft}
              saveQuotation={canSaveQuotation ? saveQuotation : null}
              savingQuotation={savingQuotation}
              language={language}
              deleteDraft={deleteDraft}
              submitOrder={async () => {
                setAuditSubmitPhase("pending");
                const saved = await submitOrder();
                if (!saved?.orderId) {
                  setAuditSubmitPhase("idle");
                  return saved;
                }
                setAuditSubmitPhase(isQueuedPendingOrderId(saved.orderId) ? "queued" : "success");
                return saved;
              }}
              submitQueued={auditSubmitPhase === "queued"}
              submitSuccess={auditSubmitPhase === "success"}
              setShowOrderReview={setShowOrderReview}
              draftOrderId={draftOrderId}
              loadedOrderStatus={loadedOrderStatus}
              decreaseOrderQty={decreaseQty}
              increaseOrderQty={increaseQty}
              changeOrderQty={updateQty}
              orderWriteBlocked={isSalesOrderSubmissionBlocked(displayedOrderBlock, paymentType) || cashLateWriteBlocked}
              staleOrderBlock={staleOrderBlock}
              staleOrderBlockLoading={staleOrderBlockLoading}
              refreshStaleOrderBlock={refreshStaleOrderBlock}
            />

            {draftOrderId && String(loadedOrderStatus || "DRAFT").toUpperCase() === "DRAFT" && (
              <div className="auditDraftNotice">
                <span>{language === "ar" ? "طلب مسودة" : "Draft Order"}</span>
                <small>{language === "ar" ? "التعديلات ليست نهائية حتى يتم إرسال الطلب." : "Changes are not final until the order is submitted."}</small>
                <button
                  type="button"
                  className="auditDeleteDraftButton"
                  disabled={savingOrder || submittingOrder || deletingDraft}
                  onClick={deleteDraft}
                >
                  {deletingDraft ? (language === "ar" ? "جارٍ الحذف..." : "Deleting...") : (language === "ar" ? "حذف المسودة" : "Delete Draft")}
                </button>
              </div>
            )}

            </>
            )}

            <TransactionHistory
              transactions={transactions}
              analytics={analytics}
              eodStock={eodStock}
              language={language}
            />
          </>
        ) : null}

        <VisitHistory visits={visits} loading={loadingVisits} language={language} />

        <div className="auditVersion">Page updated: {PAGE_VERSION}</div>
        <div className="auditPageFooter">
          <span>
            {language === "ar" ? "أحدث بيانات المبيعات" : "Latest sales data"}: <strong>{analytics ? shortDate(analytics.latestDate) : "-"}</strong>
          </span>
          <span>
            {language === "ar" ? "العميل" : "Customer"}: <strong>{selectedCustomer.customer_code}</strong>
          </span>
        </div>
      </div>
    </main>
    </MorningAttendanceGate>
  );
}

export default function CustomerAuditPage() {
  return (
    <Suspense fallback={<LoadingScreen title="Customer Details" subtitle="Loading customer data..." />}>
      <CustomerAuditPageContent />
    </Suspense>
  );
}
