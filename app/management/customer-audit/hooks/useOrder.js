import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabaseClient } from '../../../lib/supabase';
import {
  captureGpsLocationWithFallbackConfirm,
} from '../../../lib/customerLocation';
import { postJsonResilient } from '../../../lib/offlineApi';
import { removeLocalPendingOrder, upsertLocalPendingOrder } from '../../../lib/mobileDataCache';
import { promptCustomerMobileUpdateIfMissing } from '../../../lib/customerContact';
import { buildQueuedPendingOrderId, cancelQueuedSalesOrderDraft } from '../../../lib/queuedSalesOrders';
import { removeOfflineQueueItemById } from '../../../lib/offlineSyncQueue';
import { allocateLocalSalesOrderNumber, rememberSalesmanOrderSequence } from '../../../lib/offlineOrderNumber';
import { resolveOrderMakerFromScope } from '../../../lib/orderSalesman';
import { resolveGpsCapturePlatform } from '../../../lib/geo';
import { sumOrderLineValue } from '../../../lib/collectionDaySummary';
import {
  buildCurrentDayActivityEntry,
  loadDayActivityTillMessage,
  DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
} from '../../../lib/dayActivityWhatsapp';
import { loadVisitDistanceMetrics } from '../../../lib/visitDistanceWhatsapp';
import {
  buildCurrentWorkingHoursEntry,
  loadWorkingHoursTillMessage,
  WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
} from '../../../lib/workingHoursWhatsapp';
import { buildOrderItems, buildOrderSummary, changeOrderQty, decreaseOrderQty, increaseOrderQty } from '../lib/orderHelpers';
import { getPrice } from '../lib/helpers';
import { normalizePaymentType, normalizePricingType } from '../../../lib/regionalPricing';
import { priceOrderLines } from '../../../lib/orderPricing';
import { claimUnsavedEntry } from '../../../lib/unsavedEntryGuard';
import { requestLoginFirstCustomerHintCheck } from '../../../lib/loginFirstCustomerHint';
import { friendlyErrorMessage } from '../../../lib/abortError';
import { blockedByAvgDaysMessage, isSalesOrderSubmissionBlocked } from '../../../lib/customerOrderBlock';
import {
  isCashOrderBlockedByLatePayment,
  lateCashHistoryPendingMessage,
  lateCashOrderBlockMessage,
} from '../../../lib/lateCashOrderBlock';
import { formatStaleCustomerBlockError } from '../../../lib/staleOrderSubmitBlock';
import { buildQuotationOnlyMeta, quotationPdfSnapshotFields } from '../../../lib/orderQuotation';
import {
  assertLocalOrderQuantityControls,
  recordConfirmedOrderQuantityUsage,
  releaseConfirmedOrderQuantityUsage,
} from '../../../lib/orderQuantityControlsClient';
import {
  assertOrderLinesWithinEodStock,
  maxOrderQtyForEodStock,
  shouldEnforceEodStockOrderQtyCap,
} from '../../../lib/eodStock.js';

function isPendingOrderId(orderId) {
  return String(orderId || '').startsWith('pending:');
}

function buildPendingOrderId(queueId) {
  return buildQueuedPendingOrderId(queueId);
}

function orderContextKey(selectedCustomer, editOrderId) {
  if (editOrderId) return `order:${String(editOrderId)}`;
  const customerCode = String(selectedCustomer?.customer_code || '').trim().toUpperCase();
  return customerCode ? `customer:${customerCode}` : '';
}

function buildOrderPayload({
  action,
  selectedCustomer,
  orderMaker,
  orderItems,
  priceList,
  paymentType,
  cashDiscountMap,
  valueDiscountMap,
  schemes,
  pricingRegion,
  pricingType = 'wholesale',
  draftOrderId,
  loadedOrderStatus,
  location,
  capturedAt,
  platform,
  creditApprovalRequired = false,
  orderBlock = null,
  orderNumber = "",
  requestId = "",
}) {
  const pricedLines = priceOrderLines(
    orderItems.map((item) => ({
      item_code: item.item_code,
      item_name: item.item_name,
      category: item.category,
      quantity: Number(item.order_quantity),
      rate: Number(getPrice(priceList, item.item_code) || 0),
    })),
    {
      regionPriceMap: priceList,
      cashDiscountMap,
      valueDiscountMap,
      paymentType,
      schemes,
      pricingType,
    },
  );

  return {
    action,
    orderId: draftOrderId && !isPendingOrderId(draftOrderId) ? Number(draftOrderId) : null,
    orderNumber: String(orderNumber || "").trim() || undefined,
    requestId: requestId || undefined,
    customerCode: selectedCustomer.customer_code,
    customerName: selectedCustomer.customer_name,
    salesmanCode: orderMaker?.salesmanCode || "",
    salesmanName: orderMaker?.salesmanName || "",
    customerSalesmanCode: String(selectedCustomer.current_salesman_code || "").trim(),
    paymentType: normalizePaymentType(paymentType),
    pricingRegion,
    pricingType: normalizePricingType(pricingType),
    loadedOrderStatus: loadedOrderStatus || 'DRAFT',
    capturedAt,
    location,
    platform,
    creditApprovalRequired: Boolean(creditApprovalRequired),
    orderBlockSnapshot: orderBlock
      ? {
        avgDaysToPay: orderBlock.avgDaysToPay,
        threshold: orderBlock.threshold,
      }
      : null,
    lines: pricedLines,
  };
}

export function useOrder({
  analytics,
  quickOrderAllItems,
  catalogItems = [],
  selectedCustomer,
  priceList,
  setError,
  setMessage,
  accessScope = null,
  editOrderId = '',
  language = 'en',
  userRole = '',
  paymentType = 'credit',
  setPaymentType = null,
  cashDiscountMap = {},
  valueDiscountMap = {},
  schemes = [],
  quantityControls = null,
  eodStock = null,
  pricingRegion = 'riyadh',
  setPricingRegion = null,
  pricingType = 'wholesale',
  setPricingType = null,
  creditApprovalRequired = false,
  orderBlock = null,
  lateCashOrderBlock = null,
  lateCashHistoryReady = true,
  staleOrderSubmitBlock = null,
}) {
  const [draftOrderId, setDraftOrderId] = useState(null);
  const [draftOrderNumber, setDraftOrderNumber] = useState('');
  const [draftContextKey, setDraftContextKey] = useState('');
  const draftContextRef = useRef('');
  const [orderQuantities, setOrderQuantities] = useState({});
  const [savingOrder, setSavingOrder] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const submitInFlight = useRef(false);
  const orderRequestId = useRef(null);
  const completedOrderIds = useRef(new Set());
  const [showOrderReview, setShowOrderReview] = useState(false);
  const [orderHistory, setOrderHistory] = useState([]);
  const [loadedOrderStatus, setLoadedOrderStatus] = useState('DRAFT');
  const [savingQuotation, setSavingQuotation] = useState(false);

  const selectedQuantityCount = useMemo(
    () => Object.values(orderQuantities || {}).filter((qty) => Number(qty) > 0).length,
    [orderQuantities]
  );

  useEffect(() => {
    orderRequestId.current = null;
  }, [selectedCustomer?.customer_code, editOrderId]);

  useEffect(() => {
    const orderEntryOpen = selectedQuantityCount > 0 || showOrderReview || savingOrder || submittingOrder;
    if (!orderEntryOpen) return undefined;
    return claimUnsavedEntry();
  }, [savingOrder, selectedQuantityCount, showOrderReview, submittingOrder]);

  const orderItems = useMemo(
    () => buildOrderItems(orderQuantities, analytics, quickOrderAllItems, catalogItems),
    [analytics, catalogItems, orderQuantities, quickOrderAllItems]
  );

  const orderSummary = useMemo(() => buildOrderSummary(orderItems), [orderItems]);

  const clearSubmittedOrder = useCallback((contextKey, orderId) => {
    completedOrderIds.current.add(String(orderId));
    if (draftContextRef.current !== contextKey) return;
    setOrderQuantities({});
    setDraftOrderId(null);
    setDraftOrderNumber('');
    setOrderHistory([]);
    setLoadedOrderStatus('DRAFT');
    setShowOrderReview(false);
    orderRequestId.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const contextKey = orderContextKey(selectedCustomer, editOrderId);
    if (draftContextRef.current !== contextKey) {
      draftContextRef.current = contextKey;
      setDraftContextKey(contextKey);
      setDraftOrderId(null);
      setDraftOrderNumber('');
      setOrderQuantities({});
      setLoadedOrderStatus('DRAFT');
      setOrderHistory([]);
    }

    async function loadDraftOrderOrEditOrder() {
      if (!selectedCustomer && !editOrderId) {
        return;
      }

      if (!accessScope) {
        // Wait for visibility scope before resolving draft/edit access checks.
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) return;

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (!session) return;

        let order = null;

        if (editOrderId) {
          const { data: requestedOrder, error: requestedError } = await supabase
            .from('sales_orders')
            .select('id, customer_code, status, created_by, order_number')
            .eq('id', editOrderId)
            .maybeSingle();

          if (cancelled) return;
          if (requestedError) throw requestedError;
          if (!requestedOrder) {
            throw new Error(`Order #${editOrderId} not found.`);
          }

          const canAccess = accessScope?.hasAllAccess
            || (accessScope?.visibleUserIds || []).includes(requestedOrder.created_by)
            || requestedOrder.created_by === session.user.id;

          if (!canAccess) {
            throw new Error('You do not have access to edit this order.');
          }

          order = requestedOrder;
        } else {
          let draftQuery = supabase
            .from('sales_orders')
            .select('id, customer_code, status, created_by, order_number')
            .eq('customer_code', selectedCustomer.customer_code)
            .eq('status', 'DRAFT')
            .order('updated_at', { ascending: false })
            .limit(1);

          if (accessScope?.hasAllAccess) {
            draftQuery = draftQuery;
          } else if (accessScope?.visibleUserIds?.length) {
            draftQuery = draftQuery.in('created_by', accessScope.visibleUserIds);
          } else {
            draftQuery = draftQuery.eq('created_by', session.user.id);
          }

          const { data: draft, error: draftError } = await draftQuery.maybeSingle();
          if (cancelled) return;
          if (draftError) throw draftError;
          order = draft;
        }

        if (!order || completedOrderIds.current.has(String(order.id))) {
          return;
        }

        setDraftOrderId(order.id);
        setDraftOrderNumber(String(order.order_number || '').trim());
        const orderMaker = resolveOrderMakerFromScope(accessScope);
        if (order.order_number && orderMaker.salesmanCode) {
          void rememberSalesmanOrderSequence(orderMaker.salesmanCode, order.order_number);
        }
        setLoadedOrderStatus(String(order.status || 'DRAFT').toUpperCase());
        const { data: lines, error: lineError } = await supabase
          .from('sales_order_items')
          .select('id, item_code, quantity')
          .eq('order_id', order.id)
          .order('id');

        if (cancelled) return;
        if (lineError) throw lineError;
        if (completedOrderIds.current.has(String(order.id))) return;

        const loadedQuantities = {};
        (lines || []).forEach((line) => {
          loadedQuantities[line.item_code] = Number(line.quantity || 0);
        });

        setOrderQuantities(loadedQuantities);

        const historyResponse = await fetch(`/api/order-history?orderId=${encodeURIComponent(order.id)}`, {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        });

        if (cancelled) return;
        const historyPayload = await historyResponse.json().catch(() => ({}));
        if (cancelled) return;
        if (completedOrderIds.current.has(String(order.id))) return;
        if (!historyResponse.ok || !historyPayload.success) {
          setOrderHistory([]);
        } else {
          const history = Array.isArray(historyPayload.history) ? historyPayload.history : [];
          setOrderHistory(history);
          const latestPaymentType = [...history].reverse().find((entry) => entry?.paymentType)?.paymentType;
          if (latestPaymentType && typeof setPaymentType === "function") {
            setPaymentType(normalizePaymentType(latestPaymentType));
          }
          const latestPricingRegion = [...history].reverse().find((entry) => entry?.pricingRegion)?.pricingRegion;
          if (latestPricingRegion && typeof setPricingRegion === "function") {
            setPricingRegion(latestPricingRegion);
          }
          if (typeof setPricingType === "function") {
            const latestPricingType = [...history].reverse().find((entry) => entry?.pricingType)?.pricingType;
            setPricingType(normalizePricingType(latestPricingType));
          }
        }
      } catch (err) {
        if (!cancelled) setError(friendlyErrorMessage(err, 'Unable to restore draft order.'));
      }
    }

    loadDraftOrderOrEditOrder();
    return () => {
      cancelled = true;
    };
  }, [accessScope, editOrderId, selectedCustomer?.customer_code, setError]);

  const enforceEodStockCap = shouldEnforceEodStockOrderQtyCap(userRole);

  const updateQty = useCallback((itemCode, value) => {
    const maxQty = enforceEodStockCap ? maxOrderQtyForEodStock(eodStock, itemCode) : null;
    setOrderQuantities((current) => changeOrderQty(current, itemCode, value, maxQty));
  }, [eodStock, enforceEodStockCap]);

  const increaseQty = useCallback((itemCode) => {
    const maxQty = enforceEodStockCap ? maxOrderQtyForEodStock(eodStock, itemCode) : null;
    setOrderQuantities((current) => increaseOrderQty(current, itemCode, maxQty));
  }, [eodStock, enforceEodStockCap]);

  const decreaseQty = useCallback((itemCode) => {
    setOrderQuantities((current) => decreaseOrderQty(current, itemCode));
  }, []);

  const saveDraft = useCallback(async (options = {}) => {
    if (!selectedCustomer) return null;
    const asQuotation = options?.asQuotation === true;
    const action = asQuotation ? 'save_quotation' : 'save_draft';
    const requestContextKey = orderContextKey(selectedCustomer, editOrderId);
    const contextMatches = draftContextKey === requestContextKey;
    const currentDraftOrderId = contextMatches ? draftOrderId : null;
    const currentDraftOrderNumber = contextMatches ? draftOrderNumber : '';
    if (orderItems.length === 0) {
      if (selectedQuantityCount > 0) {
        setError('Selected items are not allowed for ordering. Please choose active items and try again.');
      } else {
        setError(asQuotation
          ? 'Add at least one item before saving the quotation.'
          : 'Add at least one item before saving the draft.');
      }
      return null;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase is not configured.');
      return null;
    }

    setSavingOrder(true);
    setSavingQuotation(asQuotation);
    setError('');
    setMessage('');

    try {
      if (!asQuotation && isSalesOrderSubmissionBlocked(orderBlock, paymentType)) {
        throw new Error(blockedByAvgDaysMessage({
          threshold: orderBlock.threshold,
          avgDaysToPay: orderBlock.avgDaysToPay,
        }));
      }
      if (!asQuotation && String(paymentType || '').trim().toLowerCase() === 'cash' && !lateCashHistoryReady) {
        throw new Error(lateCashHistoryPendingMessage(language));
      }
      if (!asQuotation && isCashOrderBlockedByLatePayment(lateCashOrderBlock, paymentType)) {
        throw new Error(lateCashOrderBlockMessage(lateCashOrderBlock, language));
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please login again.');

      await promptCustomerMobileUpdateIfMissing({
        language,
        customer: selectedCustomer,
        customerCode: selectedCustomer.customer_code,
        customerName: selectedCustomer.customer_name,
        accessToken: session.access_token,
        scope: accessScope,
      });

      const location = await captureGpsLocationWithFallbackConfirm(language, {
        customerCode: selectedCustomer.customer_code,
        customerName: selectedCustomer.customer_name,
        accessToken: session.access_token,
        role: userRole,
        customer: selectedCustomer,
      });
      const capturedAt = new Date().toISOString();
      const platform = await resolveGpsCapturePlatform();
      const quotation = asQuotation
        ? quotationPdfSnapshotFields(buildQuotationOnlyMeta({}, { now: new Date(capturedAt) }))
        : null;
      // A quotation goes to the customer, so it never carries the salesman's field totals.
      const [visitDistance, workingHours, dayActivity] = asQuotation ? [null, null, null] : await Promise.all([
        loadVisitDistanceMetrics({
          supabase,
          userId: session.user.id,
          location,
          customer: selectedCustomer,
          savedAt: capturedAt,
          skipTimeline: true,
        }),
        loadWorkingHoursTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
        }),
        // Draft shares show today's running totals without counting this draft as an order.
        loadDayActivityTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
        }),
      ]);

      const peerCodes = Object.keys(accessScope?.pricingRegionBySalesmanCode || {});
      const orderMaker = resolveOrderMakerFromScope(accessScope);
      if (!orderMaker.salesmanCode) {
        throw new Error('Your profile is missing a salesman code. Ask admin to set it before placing orders.');
      }
      const allottedOrderNumber = await allocateLocalSalesOrderNumber(
        orderMaker.salesmanCode,
        {
          existingOrderNumber: currentDraftOrderNumber,
          peerCodes,
          accessToken: session.access_token,
        },
      );
      if (draftContextRef.current === requestContextKey) setDraftOrderNumber(allottedOrderNumber);
      orderRequestId.current ||= crypto.randomUUID();

      const quantityControlCheck = await assertLocalOrderQuantityControls({
        customerCode: selectedCustomer.customer_code,
        orderItems,
        excludeOrderId: currentDraftOrderId,
        controls: quantityControls,
        language,
      });
      if (!quantityControlCheck.ok) {
        throw new Error(quantityControlCheck.error || 'Order quantity limit exceeded.');
      }

      if (enforceEodStockCap) {
        const stockCheck = assertOrderLinesWithinEodStock(orderItems, eodStock, language);
        if (!stockCheck.ok) {
          throw new Error(stockCheck.error || 'Order quantity exceeds available stock.');
        }
      }

      const saveResult = await postJsonResilient({
        url: '/api/sales-orders',
        timeoutMs: 15000,
        queueFirst: true,
        jsonBody: buildOrderPayload({
          action,
          selectedCustomer,
          orderMaker,
          orderItems,
          priceList,
          paymentType,
          cashDiscountMap,
          valueDiscountMap,
          schemes,
          pricingRegion,
          pricingType,
          draftOrderId: currentDraftOrderId,
          loadedOrderStatus: contextMatches ? loadedOrderStatus : 'DRAFT',
          location,
          capturedAt,
          platform,
          orderNumber: allottedOrderNumber,
          requestId: orderRequestId.current,
        }),
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        metadata: {
          type: 'sales_order',
          action,
          customerCode: selectedCustomer.customer_code,
          orderNumber: allottedOrderNumber,
        },
      });

      if (saveResult.queued) {
        const pendingOrderId = buildPendingOrderId(saveResult.queueId);
        const existingServerOrderId = currentDraftOrderId && !isPendingOrderId(currentDraftOrderId)
          ? currentDraftOrderId
          : null;
        if (!currentDraftOrderId && draftContextRef.current === requestContextKey) {
          setDraftOrderId(pendingOrderId);
        }
        // Only invent a local pending row for brand-new offline drafts. Re-saves of
        // an existing server order already appear in Pending Orders as that id.
        if (accessScope && !existingServerOrderId) {
          void upsertLocalPendingOrder(session.user.id, accessScope, {
            id: pendingOrderId,
            customer_code: selectedCustomer.customer_code,
            customer_name: selectedCustomer.customer_name,
            salesman_code: String(orderMaker.salesmanCode || '').trim().toUpperCase(),
            salesman_name: String(orderMaker.salesmanName || orderMaker.salesmanCode || '').trim(),
            order_number: allottedOrderNumber,
            created_at: capturedAt,
            updated_at: capturedAt,
            status: 'DRAFT',
            ...(asQuotation ? { quotationOnly: true } : {}),
            queuedLocally: true,
          });
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('madiba-pending-orders-changed'));
        }
        requestLoginFirstCustomerHintCheck();
        if (!options.silent) {
          setMessage(asQuotation
            ? (language === 'ar'
              ? `تم حفظ عرض السعر #${allottedOrderNumber}. يمكنك مشاركة ملف PDF من الطلبات المعلقة.`
              : `Quotation #${allottedOrderNumber} saved. Share its PDF from Old Pending Orders.`)
            : (saveResult.message || 'Draft saved on device. It will sync automatically when you are back online.'));
        }
        return {
          orderId: existingServerOrderId || pendingOrderId,
          orderNumber: allottedOrderNumber,
          quotation,
          visitDistance,
          workingHours,
          dayActivity,
        };
      }

      const payload = saveResult.payload || {};
      if (!payload.orderId) {
        throw new Error('Unable to save draft order.');
      }

      const confirmedNumber = String(payload.orderNumber || allottedOrderNumber || payload.orderId || '').trim();
      if (draftContextRef.current === requestContextKey) {
        setDraftOrderId(payload.orderId);
        setDraftOrderNumber(confirmedNumber);
      }
      if (confirmedNumber) {
        void rememberSalesmanOrderSequence(orderMaker.salesmanCode, confirmedNumber);
      }
      if (draftContextRef.current === requestContextKey) {
        setOrderHistory(Array.isArray(payload.history) ? payload.history : []);
        setLoadedOrderStatus(String(payload.status || 'DRAFT').toUpperCase());
      }
      requestLoginFirstCustomerHintCheck();
      if (!options.silent) {
        setMessage(asQuotation
          ? (language === 'ar' ? `تم حفظ عرض السعر #${confirmedNumber}.` : `Quotation #${confirmedNumber} saved.`)
          : 'Draft order saved successfully.');
      }
      return {
        orderId: payload.orderId,
        orderNumber: confirmedNumber,
        quotation,
        visitDistance,
        workingHours,
        dayActivity,
      };
    } catch (err) {
      setError(friendlyErrorMessage(err, asQuotation ? 'Unable to save quotation.' : 'Unable to save draft order.'));
      return null;
    } finally {
      setSavingOrder(false);
      setSavingQuotation(false);
    }
  }, [accessScope, cashDiscountMap, draftContextKey, draftOrderId, draftOrderNumber, editOrderId, enforceEodStockCap, eodStock, language, lateCashHistoryReady, lateCashOrderBlock, loadedOrderStatus, orderBlock, orderItems, paymentType, priceList, pricingRegion, pricingType, quantityControls, schemes, selectedCustomer, selectedQuantityCount, setError, setMessage, userRole, valueDiscountMap]);

  const submitOrder = useCallback(async (options = {}) => {
    if (submitInFlight.current) return null;
    const requestContextKey = orderContextKey(selectedCustomer, editOrderId);
    const contextMatches = draftContextKey === requestContextKey;
    const currentDraftOrderId = contextMatches ? draftOrderId : null;
    const currentDraftOrderNumber = contextMatches ? draftOrderNumber : '';
    if (orderItems.length === 0) {
      if (selectedQuantityCount > 0) {
        setError('Selected items are not allowed for ordering. Please choose active items and try again.');
      } else {
        setError('Add at least one item before submitting the order.');
      }
      return null;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase is not configured.');
      return null;
    }

    submitInFlight.current = true;
    setSubmittingOrder(true);
    setError('');
    setMessage('');

    try {
      if (isSalesOrderSubmissionBlocked(orderBlock, paymentType)) {
        throw new Error(blockedByAvgDaysMessage({
          threshold: orderBlock.threshold,
          avgDaysToPay: orderBlock.avgDaysToPay,
        }));
      }
      if (String(paymentType || '').trim().toLowerCase() === 'cash' && !lateCashHistoryReady) {
        throw new Error(lateCashHistoryPendingMessage(language));
      }
      if (isCashOrderBlockedByLatePayment(lateCashOrderBlock, paymentType)) {
        throw new Error(lateCashOrderBlockMessage(lateCashOrderBlock, language));
      }

      if (staleOrderSubmitBlock?.blocked) {
        throw new Error(formatStaleCustomerBlockError({
          remainingCount: staleOrderSubmitBlock.remainingCount,
          staleCustomers: staleOrderSubmitBlock.staleCustomers,
          language,
        }));
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please login again.');

      await promptCustomerMobileUpdateIfMissing({
        language,
        customer: selectedCustomer,
        customerCode: selectedCustomer?.customer_code,
        customerName: selectedCustomer?.customer_name,
        accessToken: session.access_token,
        scope: accessScope,
      });

      const location = await captureGpsLocationWithFallbackConfirm(language, {
        customerCode: selectedCustomer?.customer_code,
        customerName: selectedCustomer?.customer_name,
        accessToken: session.access_token,
        role: userRole,
        customer: selectedCustomer,
      });
      const capturedAt = new Date().toISOString();
      const platform = await resolveGpsCapturePlatform();
      const currentOrderValue = sumOrderLineValue(
        (orderItems || []).map((item) => ({
          quantity: item.order_quantity,
          rate: Number(getPrice(priceList, item.item_code) || 0),
        })),
      );
      const [visitDistance, workingHours, dayActivity] = await Promise.all([
        loadVisitDistanceMetrics({
          supabase,
          userId: session.user.id,
          location,
          customer: selectedCustomer,
          savedAt: capturedAt,
          skipTimeline: true,
        }),
        loadWorkingHoursTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: WORKING_HOURS_WHATSAPP_TIMEOUT_MS,
          currentEntry: buildCurrentWorkingHoursEntry({
            transactionType: 'ORDER_SUBMITTED',
            savedAt: capturedAt,
            location,
            customer: selectedCustomer,
            customerCode: selectedCustomer?.customer_code,
          }),
        }),
        loadDayActivityTillMessage({
          supabase,
          userId: session.user.id,
          savedAt: capturedAt,
          skipTimeline: true,
          timelineTimeoutMs: DAY_ACTIVITY_WHATSAPP_TIMEOUT_MS,
          currentEntry: buildCurrentDayActivityEntry({
            transactionType: 'ORDER_SUBMITTED',
            savedAt: capturedAt,
            customer: selectedCustomer,
            customerCode: selectedCustomer?.customer_code,
            orderValue: currentOrderValue,
          }),
        }),
      ]);

      const peerCodes = Object.keys(accessScope?.pricingRegionBySalesmanCode || {});
      const orderMaker = resolveOrderMakerFromScope(accessScope);
      if (!orderMaker.salesmanCode) {
        throw new Error('Your profile is missing a salesman code. Ask admin to set it before placing orders.');
      }
      const allottedOrderNumber = await allocateLocalSalesOrderNumber(
        orderMaker.salesmanCode,
        {
          existingOrderNumber: currentDraftOrderNumber,
          peerCodes,
          accessToken: session.access_token,
        },
      );
      if (draftContextRef.current === requestContextKey) setDraftOrderNumber(allottedOrderNumber);
      orderRequestId.current ||= crypto.randomUUID();

      const quantityControlCheck = await assertLocalOrderQuantityControls({
        customerCode: selectedCustomer?.customer_code || '',
        orderItems,
        excludeOrderId: currentDraftOrderId,
        controls: quantityControls,
        language,
      });
      if (!quantityControlCheck.ok) {
        throw new Error(quantityControlCheck.error || 'Order quantity limit exceeded.');
      }

      if (enforceEodStockCap) {
        const stockCheck = assertOrderLinesWithinEodStock(orderItems, eodStock, language);
        if (!stockCheck.ok) {
          throw new Error(stockCheck.error || 'Order quantity exceeds available stock.');
        }
      }

      const saveResult = await postJsonResilient({
        url: '/api/sales-orders',
        timeoutMs: 15000,
        queueFirst: true,
        jsonBody: buildOrderPayload({
          action: 'submit',
          selectedCustomer,
          orderMaker,
          orderItems,
          priceList,
          paymentType,
          cashDiscountMap,
          valueDiscountMap,
          schemes,
          pricingRegion,
          pricingType,
          draftOrderId: currentDraftOrderId,
          loadedOrderStatus: contextMatches ? loadedOrderStatus : 'DRAFT',
          location,
          capturedAt,
          platform,
          creditApprovalRequired: Boolean(options.creditApprovalRequired ?? creditApprovalRequired),
          orderBlock,
          orderNumber: allottedOrderNumber,
          requestId: orderRequestId.current,
        }),
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        metadata: {
          type: 'sales_order',
          action: 'submit',
          customerCode: selectedCustomer?.customer_code || '',
          orderNumber: allottedOrderNumber,
        },
      });

      if (saveResult.queued) {
        const pendingOrderId = buildPendingOrderId(saveResult.queueId);
        const existingServerOrderId = currentDraftOrderId && !isPendingOrderId(currentDraftOrderId)
          ? currentDraftOrderId
          : null;
        if (!currentDraftOrderId && draftContextRef.current === requestContextKey) {
          setDraftOrderId(pendingOrderId);
        }
        // Only invent a local pending row for brand-new offline submits. Re-submits of
        // an existing server order already appear in Pending Orders as that id.
        if (accessScope && !existingServerOrderId) {
          void upsertLocalPendingOrder(session.user.id, accessScope, {
            id: pendingOrderId,
            customer_code: selectedCustomer?.customer_code || '',
            customer_name: selectedCustomer?.customer_name || '',
            salesman_code: String(orderMaker.salesmanCode || '').trim().toUpperCase(),
            salesman_name: String(orderMaker.salesmanName || orderMaker.salesmanCode || '').trim(),
            order_number: allottedOrderNumber,
            created_at: capturedAt,
            updated_at: capturedAt,
            status: 'SUBMITTED',
            queuedLocally: true,
          });
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('madiba-pending-orders-changed'));
        }
        requestLoginFirstCustomerHintCheck();
        if (!options.silent) {
          setMessage(saveResult.message || 'Order saved on device. It will submit automatically when you are back online.');
        }
        clearSubmittedOrder(requestContextKey, existingServerOrderId || pendingOrderId);
        return {
          orderId: existingServerOrderId || pendingOrderId,
          orderNumber: allottedOrderNumber,
          visitDistance,
          workingHours,
          dayActivity,
        };
      }

      const payload = saveResult.payload || {};
      if (!payload.orderId) {
        throw new Error('Unable to submit order.');
      }

      const confirmedNumber = String(payload.orderNumber || allottedOrderNumber || payload.orderId || '').trim();
      if (draftContextRef.current === requestContextKey) {
        setDraftOrderId(payload.orderId);
        setDraftOrderNumber(confirmedNumber);
      }
      if (confirmedNumber) {
        void rememberSalesmanOrderSequence(orderMaker.salesmanCode, confirmedNumber);
      }
      if (draftContextRef.current === requestContextKey) {
        setOrderHistory(Array.isArray(payload.history) ? payload.history : []);
        setLoadedOrderStatus(String(payload.status || 'SUBMITTED').toUpperCase());
      }
      recordConfirmedOrderQuantityUsage({
        customerCode: selectedCustomer?.customer_code || '',
        lines: orderItems,
        orderId: payload.orderId,
      });
      requestLoginFirstCustomerHintCheck();
      if (!options.silent) {
        setMessage(`Order #${confirmedNumber} submitted successfully.`);
      }
      clearSubmittedOrder(requestContextKey, payload.orderId);
      return {
        orderId: payload.orderId,
        orderNumber: confirmedNumber,
        visitDistance,
        workingHours,
        dayActivity,
      };
    } catch (err) {
      setError(friendlyErrorMessage(err, 'Unable to submit order.'));
      return null;
    } finally {
      submitInFlight.current = false;
      setSubmittingOrder(false);
    }
  }, [accessScope, cashDiscountMap, clearSubmittedOrder, creditApprovalRequired, draftContextKey, draftOrderId, draftOrderNumber, editOrderId, enforceEodStockCap, eodStock, language, lateCashHistoryReady, lateCashOrderBlock, loadedOrderStatus, orderBlock, orderItems, paymentType, priceList, pricingRegion, pricingType, quantityControls, schemes, selectedCustomer, selectedQuantityCount, setError, setMessage, staleOrderSubmitBlock, userRole, valueDiscountMap]);

  const deleteDraft = useCallback(async (options = {}) => {
    const requestContextKey = orderContextKey(selectedCustomer, editOrderId);
    const contextMatches = draftContextKey === requestContextKey;
    const currentDraftOrderId = contextMatches ? draftOrderId : null;
    const currentStatus = String((contextMatches ? loadedOrderStatus : 'DRAFT') || 'DRAFT').toUpperCase();

    if (!currentDraftOrderId) {
      setError(language === 'ar' ? 'لا توجد مسودة لحذفها.' : 'There is no draft to delete.');
      return null;
    }
    if (currentStatus !== 'DRAFT') {
      setError(language === 'ar' ? 'يمكن حذف المسودات فقط.' : 'Only draft orders can be deleted.');
      return null;
    }

    if (options.confirm !== false && typeof window !== 'undefined') {
      const confirmed = window.confirm(
        language === 'ar'
          ? 'حذف مسودة الطلب؟ لا يمكن التراجع عن هذا الإجراء.'
          : 'Delete this draft order? This cannot be undone.',
      );
      if (!confirmed) return null;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase is not configured.');
      return null;
    }

    setDeletingDraft(true);
    setError('');
    setMessage('');

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please login again.');

      if (isPendingOrderId(currentDraftOrderId)) {
        await cancelQueuedSalesOrderDraft(currentDraftOrderId);
        releaseConfirmedOrderQuantityUsage({
          customerCode: selectedCustomer?.customer_code || '',
          orderId: currentDraftOrderId,
        });
        if (accessScope) {
          void removeLocalPendingOrder(session.user.id, accessScope, currentDraftOrderId);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('madiba-pending-orders-changed'));
          window.dispatchEvent(new CustomEvent('madiba-offline-queue-changed'));
        }
        clearSubmittedOrder(requestContextKey, currentDraftOrderId);
        if (!options.silent) {
          setMessage(language === 'ar' ? 'تم حذف المسودة من الجهاز.' : 'Draft deleted from this device.');
        }
        return { orderId: currentDraftOrderId, status: 'CANCELLED', localOnly: true };
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error(language === 'ar'
          ? 'تعذر حذف المسودة دون اتصال. حاول مرة أخرى عند عودة الشبكة.'
          : 'Unable to delete the draft while offline. Try again when you are back online.');
      }

      const deleteResult = await postJsonResilient({
        url: '/api/sales-orders',
        timeoutMs: 15000,
        queueFirst: false,
        jsonBody: {
          action: 'delete_draft',
          orderId: Number(currentDraftOrderId),
        },
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        metadata: {
          type: 'sales_order',
          action: 'delete_draft',
          customerCode: selectedCustomer?.customer_code || '',
        },
      });

      if (deleteResult.queued) {
        if (deleteResult.queueId) {
          await removeOfflineQueueItemById(deleteResult.queueId).catch(() => false);
        }
        throw new Error(language === 'ar'
          ? 'تعذر حذف المسودة دون اتصال. حاول مرة أخرى عند عودة الشبكة.'
          : 'Unable to delete the draft while offline. Try again when you are back online.');
      }

      const payload = deleteResult.payload || {};
      if (!payload.orderId) {
        throw new Error(payload.error || 'Unable to delete draft order.');
      }

      const deletedId = payload.orderId;
      releaseConfirmedOrderQuantityUsage({
        customerCode: selectedCustomer?.customer_code || '',
        orderId: deletedId,
      });
      if (accessScope) {
        void removeLocalPendingOrder(session.user.id, accessScope, deletedId);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('madiba-pending-orders-changed'));
      }
      clearSubmittedOrder(requestContextKey, deletedId);
      if (!options.silent) {
        setMessage(language === 'ar' ? 'تم حذف مسودة الطلب.' : 'Draft order deleted.');
      }
      return {
        orderId: deletedId,
        orderNumber: payload.orderNumber || draftOrderNumber || '',
        status: 'CANCELLED',
      };
    } catch (err) {
      setError(friendlyErrorMessage(err, language === 'ar' ? 'تعذر حذف مسودة الطلب.' : 'Unable to delete draft order.'));
      return null;
    } finally {
      setDeletingDraft(false);
    }
  }, [accessScope, clearSubmittedOrder, draftContextKey, draftOrderId, draftOrderNumber, editOrderId, language, loadedOrderStatus, selectedCustomer, setError, setMessage]);

  return {
    draftOrderId,
    orderQuantities,
    setOrderQuantities,
    savingOrder,
    savingQuotation,
    submittingOrder,
    deletingDraft,
    showOrderReview,
    setShowOrderReview,
    orderItems,
    orderSummary,
    orderHistory,
    loadedOrderStatus,
    enforceEodStockCap,
    updateQty,
    increaseQty,
    decreaseQty,
    saveDraft,
    submitOrder,
    deleteDraft,
  };
}
