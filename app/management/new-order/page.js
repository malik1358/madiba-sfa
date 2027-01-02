"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExpandableSearch from "../../components/ExpandableSearch";
import HoldToConfirmButton from "../../components/HoldToConfirmButton";
import ProgressSubmitButton from "../../components/ProgressSubmitButton";
import SkeletonHandoff, { CardListSkeleton } from "../../components/SkeletonHandoff";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { multiSelectMatches } from "../../lib/multiSelect";
import MultiSelectDropdown from "../../components/MultiSelectDropdown";
import { getSessionWithTimeout, withTimeout } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import {
  fetchItemsMasterCached,
  fetchSalesScopeCached,
  fetchVisibleCustomersCached,
  hydrateFoundationFromCache,
} from "../../lib/mobileDataCache";
import { dedupeCustomerMasterRows } from "../../lib/customerMasterQuery";
import { isProspectCustomerCode } from "../../lib/customerCode";
import { loadOpenProspectCustomers } from "../../lib/openProspectCustomers";
import { PRICE_CACHE_KEY } from "../../lib/priceApiConfig";
import { evaluateOrderSchemes, formatSchemeDetail, lookupSchemeApplication } from "../../lib/orderSchemes";
import { customerMatchesFieldSearch, rankFieldSearchRows } from "../../lib/fieldCustomerSearch";
import { orderAuditText } from "../../lib/orderAuditCopy";
import {
  formatLastOrderValue,
  formatSchemeValue,
  formatSnapshotMoney,
  lastOrderFromTransactions,
} from "../../lib/visitSnapshot";
import { normalizeCategoryName } from "../../lib/categoryIdentity.js";
import { isBuildingMaterialItem, loadPricePayload, pickCatalogCategory } from "../../lib/pricePayload";
import { isTemporarilyDisabledOrderItem } from "../../lib/temporarilyDisabledOrderItems";
import { buildRepeatLastOrderQuantities } from "../../lib/repeatLastOrder";
import {
  buildEffectivePriceList,
  formatDiscountDetail,
  formatDiscountPercent,
  formatOrderVatLabel,
  allowedOrderPricingRegions,
  formatMoneyAmount,
  getPricedOrderLine,
  lookupDiscountRate,
  lookupValueDiscountSlabs,
  summarizePricedLines,
  normalizePaymentType,
  PRICING_REGIONS,
  pricingRegionLabel,
  orderPriceMapFor,
  resolveOrderPricingRegion,
} from "../../lib/regionalPricing";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import ExportableTable from "../../components/ExportableTable";
import { useOrder } from "../customer-audit/hooks/useOrder";
import { useStaleOrderSubmitBlock } from "../../hooks/useStaleOrderSubmitBlock";
import StaleCustomerBlockPanel from "../../components/StaleCustomerBlockPanel";
import { getPrice, isDoNotUseItem } from "../customer-audit/lib/helpers";
import { pickCatalogItemName } from "../customer-audit/lib/orderHelpers";
import { qtyFormat } from "../customer-audit/lib/format";
import { useAnalytics } from "../customer-audit/hooks/useAnalytics";
import { useQuickOrder } from "../customer-audit/hooks/useQuickOrder";
import CustomerHeader from "../customer-audit/components/CustomerHeader";
import MonthlyPerformance from "../customer-audit/components/MonthlyPerformance";
import CategoryPerformance from "../customer-audit/components/CategoryPerformance";
import QuickOrder from "../customer-audit/components/QuickOrder";
import TransactionHistory from "../customer-audit/components/TransactionHistory";
import {
  DEFAULT_OUTSTANDING_BUCKET_LABELS,
  resolveMachineOpenOutstandingForDisplay,
  resolveOutstandingBucketLabels,
  sortBucketLabels,
  toNumber as parseOutstandingNumber,
  visibleOutstandingBucketLabels,
} from "../../lib/outstanding";
import { evaluateCreditApproval } from "../../lib/creditApproval";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { useAppPopup } from "../../components/AppPopupProvider";
import { useNearestCustomerSuggestions } from "../../hooks/useNearestCustomerSuggestions";
import NearestCustomerSuggestions from "../../components/NearestCustomerSuggestions";
import VisitSnapshotCard from "../../components/VisitSnapshotCard";
import RepeatLastOrderButton from "../../components/RepeatLastOrderButton";
import { buildOrderPdfFileName, saveOrShareOrderPdf } from "../../lib/orderPdfExport";
import {
  collectPreviouslySuppliedItemCodes,
  createOrderPdfDocument,
  enrichOrderPdfLiveData,
  formatHistoryChange,
  markOrderPdfLinesPreviouslySupplied,
  preloadOrderPdfLibrary,
  resolveLiveOrderPdfSnapshot,
} from "../../lib/orderPdfDocument";
import { buildOrderWhatsappSummary } from "../../lib/orderWhatsapp";
import { resolveOrderMakerFromScope } from "../../lib/orderSalesman";
import { isNativeMobilePlatform } from "../../lib/whatsappShare";
import { isExcludedNewOrderCustomer } from "../../lib/buildingMaterialCustomerFilter";
import { buildSettlementCustomerHistoryUrl } from "../../lib/customerHistoryApi";
import { processOfflineQueue } from "../../lib/offlineApi";
import { isQueuedPendingOrderId } from "../../lib/queuedSalesOrders";
import { formatSalesOrderNumber, formatSalesOrderNumberForDisplay } from "../../lib/salesOrderNumber";
import { formatKsaDateTime, getKsaDateString } from "../../lib/workdayActivity";
import { blockedByAvgDaysMessage, canSaveBlockedCustomerQuotation, cashOrderAllowedDespiteBlockMessage, isSalesOrderSubmissionBlocked, resolveDisplayedOrderBlock, resolveOrderBlockStatus } from "../../lib/customerOrderBlock";
import {
  canSaveLateCashQuotation,
  evaluateLateCashOrderBlock,
  isCashOrderBlockedByLatePayment,
  lateCashHistoryPendingMessage,
  lateCashOrderBlockMessage,
  lateCashQuotationHint,
} from "../../lib/lateCashOrderBlock";
import { fetchCustomerOrderBlockStatus } from "../../lib/customerOrderBlockClient";
import ProductCatalogue from "../../components/ProductCatalogue";
import { hasCataloguePrice, isVisibleCatalogueItem } from "../../lib/productCatalogue";
import {
  countryEodStockDisplayQty,
  countryEodStockQty,
  formatEodStockAvailableLabel,
  isEodStockQtyOverAvailable,
  maxOrderQtyForEodStock,
} from "../../lib/eodStock.js";
import { canonicalizeCatalogItemRow } from "../../lib/itemName.js";
import {
  buildOrderUnitOptions,
  orderQtyInUnit,
  orderQtyToMaster,
  orderRateInUnit,
  pickOrderUnit,
  stepOrderQtyInUnit,
} from "../../lib/masterUnitQty.js";

const PRICE_CACHE_API = "/api/pricing/cache";
const CUSTOMER_HISTORY_API = "/api/customer-history";
const OUTSTANDING_API = "/api/outstanding";
const PENDING_TALLY_RECEIPTS_API = "/api/customer-pending-tally-receipts";

const TEXT = {
  title: { en: "New Order", ar: "طلب جديد" },
  subtitle: { en: "Create, save draft, and submit customer orders", ar: "إنشاء طلبات العملاء وحفظها وإرسالها" },
  dashboard: { en: "← Dashboard", ar: "← الرئيسية" },
  loading: { en: "Loading order workspace...", ar: "جاري تحميل مساحة الطلبات..." },
};

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function OrderTotalsPanel({ totals, actions, remark, language = "en" }) {
  const t = (key) => orderAuditText(language, key);
  const cashLabel = totals.cashDiscountTotal > 0
    ? formatMoneyAmount(totals.cashDiscountTotal)
    : t("none");
  const valueLabel = totals.valueDiscountTotal > 0
    ? formatMoneyAmount(totals.valueDiscountTotal)
    : t("none");
  const schemeLabel = totals.schemeDiscountTotal > 0
    ? formatMoneyAmount(totals.schemeDiscountTotal)
    : t("none");
  const vatLabel = formatOrderVatLabel(totals, { language });

  return (
    <>
      <div className="moduleOrderTotals">
        <div>
          <span>{t("beforeDiscount")}</span>
          <strong>{formatMoneyAmount(totals.wholesaleTotal)}</strong>
        </div>
        <div>
          <span>{t("cashDiscount")}</span>
          <strong>{cashLabel}</strong>
        </div>
        <div>
          <span>{t("valueDiscount")}</span>
          <strong>{valueLabel}</strong>
        </div>
        <div>
          <span>{t("schemeDiscount")}</span>
          <strong>{schemeLabel}</strong>
        </div>
        <div className="moduleOrderTotalsExcl">
          <span>{t("amountWithoutVat")}</span>
          <strong>{formatMoneyAmount(totals.amountExclVat)}</strong>
        </div>
        <div>
          <span>{vatLabel}</span>
          <strong>{formatMoneyAmount(totals.vatAmount)}</strong>
        </div>
        <div className="moduleOrderTotalsIncl">
          <span>{t("amountAfterVat")}</span>
          <strong>{formatMoneyAmount(totals.amountInclVat)}</strong>
        </div>
      </div>
      {actions}
      {remark}
    </>
  );
}

function PaymentTypeControl({ paymentType, onChange, pricingRegion, pricingType = "wholesale", allowedRegions, onRegionChange, language = "en" }) {
  const t = (key) => orderAuditText(language, key);
  const canSelectRegion = Array.isArray(allowedRegions) && allowedRegions.length > 1;

  return (
    <div className="moduleFilterRow" style={{ marginTop: "12px" }}>
      {canSelectRegion ? (
        <label>
          {t("pricingRegion")}
          <select
            className="moduleInput"
            value={pricingRegion}
            onChange={(event) => onRegionChange(event.target.value)}
          >
            {allowedRegions.map((region) => (
              <option key={region} value={region}>
                {pricingRegionLabel(region)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        {t("paymentType")}
        <select
          className="moduleInput"
          value={paymentType}
          onChange={(event) => onChange(normalizePaymentType(event.target.value))}
        >
          <option value="credit">{t("credit")}</option>
          <option value="cash">{t("cash")}</option>
        </select>
      </label>
      <div className="moduleHint" style={{ alignSelf: "end", paddingBottom: "8px" }}>
        {pricingRegionLabel(pricingRegion)} {pricingType === "retail" ? "retail" : "wholesale"} prices
        {paymentType === "cash" ? " • cash discount applied when published" : ""}
        {" • value discount applies when a SKU reaches 5,000 ﷼"}
      </div>
    </div>
  );
}

async function waitForAccessToken(supabase, attempts = 8, delayMs = 250) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.access_token) {
      return session.access_token;
    }

    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return null;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function toNumber(value) {
  const cleaned = String(value ?? "")
    .replace(/,/g, "")
    .trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readAny(source, keys) {
  if (!source || typeof source !== "object") return "";
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "";
}

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeCategoryKey(value) {
  return normalizeText(value).replace(/\s+/g, " ").toLowerCase();
}

function normalizeCategoryLabel(value) {
  const text = normalizeText(value).replace(/\s+/g, " ");
  if (!text) return "Unclassified";

  const titled = text
    .split(" ")
    .map((word) => (word.toUpperCase() === "POS"
      ? "POS"
      : `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`))
    .join(" ");
  return normalizeCategoryName(titled);
}

function isPlaceholderValue(value) {
  const text = normalizeText(value).toUpperCase();
  if (!text) return true;
  if (/^REAL_(?:ITEM_NAME|CATEGORY)_FOR_[A-Z0-9/._-]+$/.test(text)) return true;
  return [
    "PUT_REAL_ITEM_NAME_HERE",
    "PUT_REAL_CATEGORY_HERE",
    "TO_MAP",
    "TBD",
    "TODO",
  ].includes(text);
}

function hasMeaningfulValue(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (isPlaceholderValue(text)) return false;
  return !["UNCLASSIFIED", "N/A", "NA", "-"] .includes(text.toUpperCase());
}

function hasMeaningfulItemName(value, itemCode = "") {
  const text = normalizeText(value);
  if (!text) return false;
  if (isPlaceholderValue(text)) return false;
  if (looksLikeItemCode(text)) return false;
  if (normalizeCode(text) === normalizeCode(itemCode)) return false;
  return true;
}

function hasCurrentItemName(value, itemCode = "") {
  return hasMeaningfulItemName(value, itemCode) && !isDoNotUseItem(value);
}

const MISSING_CATEGORY = "Missing Category";

async function fetchItemCategoryLookup(supabase, scope, { maxPages = 5 } = {}) {
  const pageSize = 1000;
  let from = 0;
  let page = 0;
  const lookup = new Map();

  while (page < maxPages) {
    let query = supabase
      .from("active_sales")
      .select("id,item_code,item_name,category,salesman_code,transaction_date")
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + pageSize - 1);

    if (!scope.hasAllAccess) {
      query = query.in("salesman_code", scope.visibleSalesmanCodes);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    rows.forEach((row) => {
      const code = normalizeCode(row.item_code);
      if (!code) return;

      const current = lookup.get(code) || { item_name: "", category: "" };
      const nextName = normalizeText(row.item_name);
      const nextCategory = normalizeText(row.category);

      if (!hasCurrentItemName(current.item_name, code) && hasCurrentItemName(nextName, code)) {
        current.item_name = nextName;
      }

      if (!hasMeaningfulValue(current.category) && hasMeaningfulValue(nextCategory)) {
        current.category = nextCategory;
      }

      lookup.set(code, current);
    });

    if (rows.length < pageSize) break;
    from += pageSize;
    page += 1;
  }

  return lookup;
}

function customerRowsFromCache(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.customers)) return value.customers;
  return [];
}

function mergeOrderWorkspaceCustomers(loadedCustomers, openProspects, prefilledCustomer, editOrderId) {
  const visibleCustomers = dedupeCustomerMasterRows(
    (loadedCustomers || []).filter((customer) => customer?.is_prospect || !isExcludedNewOrderCustomer(customer)),
  );
  const allowPrefilled = Boolean(prefilledCustomer)
    && (Boolean(prefilledCustomer.is_prospect) || !isExcludedNewOrderCustomer(prefilledCustomer) || Boolean(editOrderId));
  const withOpenProspects = [
    ...(Array.isArray(openProspects) ? openProspects : []),
    ...visibleCustomers,
  ].filter((customer, index, rows) => {
    const code = String(customer?.customer_code || "").trim().toUpperCase();
    if (!code) return false;
    return rows.findIndex((row) => String(row?.customer_code || "").trim().toUpperCase() === code) === index;
  });

  if (
    allowPrefilled
    && !withOpenProspects.some((customer) => customer.customer_code === prefilledCustomer.customer_code)
  ) {
    return [prefilledCustomer, ...withOpenProspects];
  }

  return withOpenProspects;
}

function isRowLike(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  return [
    "item_code",
    "itemCode",
    "code",
    "item_name",
    "itemName",
    "name",
    "category",
    "CO",
    "rate",
    "price",
    "C",
  ].some((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function sheetCell(row, index) {
  if (!Array.isArray(row)) return "";
  return row[index] ?? "";
}

function sheetColumnIndex(columnName) {
  const name = String(columnName || "").trim().toUpperCase();
  let index = 0;

  for (let i = 0; i < name.length; i += 1) {
    const charCode = name.charCodeAt(i);
    if (charCode < 65 || charCode > 90) return -1;
    index = (index * 26) + (charCode - 64);
  }

  return index > 0 ? index - 1 : -1;
}

function looksLikeItemCode(value) {
  const text = normalizeCode(value);
  return /^[A-Z][A-Z0-9]{4,12}$/.test(text);
}

function looksLikeItemName(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (looksLikeItemCode(text)) return false;
  if (/^\d+(\.\d+)?$/.test(text)) return false;
  return text.length >= 3;
}

function scoreSheetName(value) {
  const text = normalizeText(value);
  if (!text) return -1;
  if (looksLikeItemCode(text)) return -1;
  if (/^\d+(\.\d+)?$/.test(text)) return -1;
  return text.length;
}

function normalizeHeaderCell(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ");
}

function findHeaderIndex(rows, aliases, maxRows = 5) {
  if (!Array.isArray(rows) || rows.length === 0) return -1;
  const normalizedAliases = aliases.map((alias) => normalizeHeaderCell(alias));
  const limit = Math.min(maxRows, rows.length);

  for (let r = 0; r < limit; r += 1) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    for (let c = 0; c < row.length; c += 1) {
      const cell = normalizeHeaderCell(row[c]);
      if (!cell) continue;
      if (normalizedAliases.includes(cell)) {
        return c;
      }
    }
  }

  return -1;
}

function hasDataAtIndex(rows, index, maxRows = 50) {
  if (!Array.isArray(rows) || index < 0) return false;
  const limit = Math.min(rows.length, maxRows);

  for (let r = 0; r < limit; r += 1) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length <= index) continue;
    if (String(row[index] ?? "").trim() !== "") return true;
  }

  return false;
}

function parsePricePayload(payload) {
  const priceMap = {};
  const sheetItems = [];
  const seen = new Set();

  function upsertSheetItem(rawCode, rawName, rawCategory) {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const name = String(rawName || "").trim();
    const category = String(rawCategory || "").trim();
    const key = `${code}::${name}::${category}`;
    if (seen.has(key)) return;

    seen.add(key);
    sheetItems.push({
      item_code: code,
      item_name: name || code,
      category: category || "Unclassified",
      source: "PRICE_SHEET",
    });
  }

  function addRate(rawCode, rawRate) {
    const code = normalizeCode(rawCode);
    if (!code) return;
    const rate = toNumber(rawRate);
    priceMap[code] = rate;
  }

  function walk(value) {
    if (!value) return;

    if (Array.isArray(value)) {
      if (value.length && Array.isArray(value[0])) {
        const headerCodeIndex = findHeaderIndex(value, [
          "item code",
          "item_code",
          "code",
          "sku",
          "stock code",
        ]);
        const headerNameIndex = findHeaderIndex(value, [
          "item name",
          "item",
          "item description",
          "description",
          "product name",
        ]);
        const headerCategoryIndex = findHeaderIndex(value, [
          "item category",
          "category",
          "product category",
          "item group",
          "group",
        ]);
        const headerRateIndex = findHeaderIndex(value, [
          "rate",
          "price",
          "selling rate",
          "unit price",
        ]);

        const codeColumnIndex = sheetColumnIndex("B");
        const nameColumnIndex = sheetColumnIndex("C");
        const categoryColumnIndex = sheetColumnIndex("CO");
        const rateColumnIndex = sheetColumnIndex("D");

        const itemCodeIndex = hasDataAtIndex(value, codeColumnIndex) ? codeColumnIndex : headerCodeIndex;
        const itemNameIndex = hasDataAtIndex(value, nameColumnIndex) ? nameColumnIndex : headerNameIndex;
        const categoryIndex = hasDataAtIndex(value, categoryColumnIndex) ? categoryColumnIndex : headerCategoryIndex;
        const rateIndex = hasDataAtIndex(value, rateColumnIndex) ? rateColumnIndex : headerRateIndex;

        value.forEach((row) => {
          const isHeaderRow = Array.isArray(row)
            && row.some((cell) => {
              const header = normalizeHeaderCell(cell);
              return ["item code", "item name", "item", "rate", "price", "category", "item category"].includes(header);
            });
          if (isHeaderRow) return;

          const explicitCode = itemCodeIndex >= 0 ? normalizeCode(sheetCell(row, itemCodeIndex)) : "";
          const codeCandidates = row.filter((cell) => looksLikeItemCode(cell)).map((cell) => normalizeCode(cell));
          const code = explicitCode || codeCandidates.find(Boolean) || "";
          const codeCellIndex = explicitCode
            ? itemCodeIndex
            : row.findIndex((cell) => normalizeCode(cell) === code);

          const explicitName = itemNameIndex >= 0 ? normalizeText(sheetCell(row, itemNameIndex)) : "";
          const nameCandidate = explicitName || row
            .map((cell, index) => ({ cell, index }))
            .filter(({ cell, index }) => index !== codeCellIndex && looksLikeItemName(cell))
            .sort((a, b) => scoreSheetName(b.cell) - scoreSheetName(a.cell))[0]?.cell || "";
          const name = normalizeText(nameCandidate) && normalizeCode(nameCandidate) !== code ? normalizeText(nameCandidate) : "";

          const explicitCategory = categoryIndex >= 0 ? normalizeText(sheetCell(row, categoryIndex)) : "";
          const categoryCandidate = explicitCategory || row.find((cell) => /electronics|fridge|freezer|air conditioner|ac|window/i.test(String(cell || ""))) || "";
          const category = normalizeText(categoryCandidate);
          const rate = sheetCell(row, rateIndex) || row.find((cell) => Number.isFinite(Number(String(cell).replace(/,/g, "")))) || "";

          if (!code && !name) return;

          if (code) {
            addRate(code, rate);
            upsertSheetItem(code, name || code, category || "Unclassified");
          }
        });
      }

      value.forEach((entry) => walk(entry));
      return;
    }

    if (typeof value !== "object") return;

    if (isRowLike(value)) {
      const code = readAny(value, ["item_code", "itemCode", "code", "B", "Item Code", "ITEM CODE", "sku", "SKU"]);
      const name = readAny(value, ["item_name", "itemName", "name", "C", "Item Name", "ITEM NAME", "description", "Description"]);
      const category = readAny(value, ["category", "item_category", "CO", "Category", "ITEM CATEGORY", "Item Category", "group", "Group", "item_group", "Item Group"]);
      const rate = readAny(value, ["rate", "price", "RATE", "Price", "D", "Selling Rate"]);

      if (code) {
        addRate(code, rate);
        upsertSheetItem(code, name, category);
      }
    }

    Object.entries(value).forEach(([key, entry]) => {
      if (["priceMap", "prices", "data", "rows", "result", "items", "sheetData", "values"].includes(key)) {
        walk(entry);
        return;
      }

      if (typeof entry === "object") {
        walk(entry);
      }
    });
  }

  if (Array.isArray(payload)) {
    walk(payload);

    return { priceMap, sheetItems };
  }

  if (payload && typeof payload === "object") {
    walk(payload);

    // If the payload is a direct code -> rate map, keep those rates too.
    Object.entries(payload).forEach(([key, value]) => {
      if (typeof value !== "object" || value === null) {
        addRate(key, value);
      }
    });
  }

  return { priceMap, sheetItems };
}

export default function NewOrderPage() {
  const pathname = usePathname();
  const router = useRouter();
  const retiredNewOrderPath = pathname === "/management/new-order";
  // Standalone New Order is retired. The shared workspace always runs as Product Catalogue.
  const catalogueMode = true;
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  usePopupMessages({ message, error });
  const { showPopup } = useAppPopup();
  const [customers, setCustomers] = useState([]);
  const [itemsMaster, setItemsMaster] = useState([]);
  const [priceSheetItems, setPriceSheetItems] = useState([]);
  const [historyCategoryLookup, setHistoryCategoryLookup] = useState(new Map());
  const [selectedCustomerCode, setSelectedCustomerCode] = useState("");
  const [selectedCustomerFallback, setSelectedCustomerFallback] = useState(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState([]);
  const [expandedItemCategories, setExpandedItemCategories] = useState({});
  const [auditExpandedCategories, setAuditExpandedCategories] = useState({});
  const [showTransactions, setShowTransactions] = useState(false);
  const [loadingCustomerHistory, setLoadingCustomerHistory] = useState(false);
  const [orderSubmitPhase, setOrderSubmitPhase] = useState("idle");
  const [historyCustomerCode, setHistoryCustomerCode] = useState("");
  const [transactions, setTransactions] = useState([]);
  const [peerTransactions, setPeerTransactions] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [priceList, setPriceList] = useState({});
  const [regionPriceMaps, setRegionPriceMaps] = useState({});
  const [retailRegionPriceMaps, setRetailRegionPriceMaps] = useState({});
  const [pricingType, setPricingType] = useState("wholesale");
  const [cashDiscountMap, setCashDiscountMap] = useState({});
  const [valueDiscountMap, setValueDiscountMap] = useState({});
  const [schemes, setSchemes] = useState([]);
  const [quantityControls, setQuantityControls] = useState([]);
  const [eodStock, setEodStock] = useState(null);
  const [orderUnitChoice, setOrderUnitChoice] = useState({});
  const [paymentType, setPaymentType] = useState("credit");
  const [selectedPricingRegion, setSelectedPricingRegion] = useState("");
  const [lastSavedOrder, setLastSavedOrder] = useState(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [outstandingUploadFile, setOutstandingUploadFile] = useState(null);
  const [outstandingUploading, setOutstandingUploading] = useState(false);
  const [outstandingLoading, setOutstandingLoading] = useState(false);
  const [outstandingInfo, setOutstandingInfo] = useState({
    customerCode: "",
    uploadedAt: "",
    fileName: "",
    bucketLabels: [],
    customer: null,
    customerInvoices: [],
    needsInvoiceRowsReupload: false,
    rowsCount: 0,
  });
  const [pendingTallyReceipts, setPendingTallyReceipts] = useState([]);
  const [customerDocumentCompliance, setCustomerDocumentCompliance] = useState(null);
  const [accessScope, setAccessScope] = useState(null);
  const [orderBlock, setOrderBlock] = useState(null);
  const [prefilledCustomer, setPrefilledCustomer] = useState(null);
  const [editOrderId, setEditOrderId] = useState("");

  useEffect(() => {
    void preloadOrderPdfLibrary();
  }, []);

  const mergedItemsMaster = useMemo(() => {
    const itemMap = new Map();
    const excludedCodes = new Set();

    (itemsMaster || []).forEach((item) => {
      const canonical = canonicalizeCatalogItemRow(item);
      const code = normalizeCode(canonical.item_code);
      if (!code) return;
      const historyFallback = historyCategoryLookup.get(code) || {};
      const existing = itemMap.get(code);
      const nextItem = {
        ...(existing || {}),
        ...canonical,
        item_code: code,
        // Prefer a real display name over a leftover Tally CODE_NAME label.
        item_name: pickCatalogItemName([
          historyFallback.item_name,
          existing?.item_name,
          canonical.item_name,
        ], code),
        category: pickCatalogCategory(
          historyFallback.category,
          existing?.category,
          canonical.category,
        ) || "Unclassified",
        source: "ITEM_MASTER",
      };

      if (isBuildingMaterialItem(nextItem)) {
        excludedCodes.add(code);
        return;
      }

      itemMap.set(code, nextItem);
    });

    (priceSheetItems || []).forEach((sheetItem) => {
      const code = normalizeCode(sheetItem.item_code);
      if (!code) return;

      const existing = itemMap.get(code);
      if (!existing) {
        const historyFallback = historyCategoryLookup.get(code) || {};
        const historyName = normalizeText(historyFallback.item_name);
        const sheetName = normalizeText(sheetItem.item_name);
        const historyCategory = normalizeText(historyFallback.category);
        const sheetCategory = normalizeText(sheetItem.category);
        // Google Sheet name first, then sales history.
        const nextName = pickCatalogItemName([sheetName, historyName], code);
        const nextCategory = pickCatalogCategory(sheetCategory, historyCategory) || MISSING_CATEGORY;
        const nextItem = {
          item_code: code,
          item_name: nextName,
          category: nextCategory,
          source: "PRICE_SHEET_ONLY",
        };

        if (isBuildingMaterialItem(nextItem)) {
          excludedCodes.add(code);
          return;
        }

        itemMap.set(code, nextItem);
        return;
      }

      const existingName = normalizeText(existing.item_name);
      const sheetName = normalizeText(sheetItem.item_name);
      const existingCategory = normalizeText(existing.category);
      const sheetCategory = normalizeText(sheetItem.category);
      const historyFallback = historyCategoryLookup.get(code) || {};
      const historyName = normalizeText(historyFallback.item_name);
      const nextName = pickCatalogItemName([sheetName, historyName, existingName], code);
      const nextCategory = pickCatalogCategory(sheetCategory, historyFallback.category, existingCategory) || "Unclassified";
      const nextItem = {
        ...existing,
        item_name: nextName,
        category: nextCategory,
        source: existing.source === "PRICE_SHEET_ONLY" || hasMeaningfulValue(sheetCategory) ? "PRICE_SHEET" : existing.source,
      };

      if (isBuildingMaterialItem(nextItem)) {
        excludedCodes.add(code);
        itemMap.delete(code);
        return;
      }

      itemMap.set(code, nextItem);
    });

    Object.keys(priceList || {}).forEach((rawCode) => {
      const code = normalizeCode(rawCode);
      if (!code || itemMap.has(code) || excludedCodes.has(code)) return;
      const historyFallback = historyCategoryLookup.get(code) || {};
      const fallbackCategory = historyFallback.category || "";

      itemMap.set(code, {
        item_code: code,
        item_name: pickCatalogItemName([historyFallback.item_name], code),
        category: pickCatalogCategory(fallbackCategory) || MISSING_CATEGORY,
        source: "PRICE_MAP_ONLY",
      });
    });

    return Array.from(itemMap.values())
      .filter((item) => !isDoNotUseItem(item.item_name) && !isBuildingMaterialItem(item) && !isTemporarilyDisabledOrderItem(item.item_code))
      .sort((a, b) => String(a.item_name || "").localeCompare(String(b.item_name || "")));
  }, [historyCategoryLookup, itemsMaster, priceSheetItems, priceList]);

  const selectedCustomer = useMemo(() => {
    const wanted = normalizeCode(selectedCustomerCode);
    if (!wanted) return null;
    const match = customers.find((customer) => normalizeCode(customer.customer_code) === wanted);
    if (match) return match;
    // Keep the tapped customer if a later list refresh rewrites code spacing/case.
    if (selectedCustomerFallback && normalizeCode(selectedCustomerFallback.customer_code) === wanted) {
      return selectedCustomerFallback;
    }
    return null;
  }, [customers, selectedCustomerCode, selectedCustomerFallback]);

  const allowedPricingRegions = useMemo(
    () => (catalogueMode
      ? [...PRICING_REGIONS]
      : allowedOrderPricingRegions({
        currentUserRegions: accessScope?.pricingRegions,
        currentUserRegion: accessScope?.pricingRegion,
      })),
    [accessScope, catalogueMode]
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

  const analytics = useAnalytics(transactions, receipts, {}, {
    customer: outstandingInfo.customer,
    customerInvoices: outstandingInfo.customerInvoices,
  });
  const displayOutstanding = useMemo(() => {
    // Keep the Tally upload on screen until settlement history (with receipts)
    // is ready; otherwise every bill looks open.
    if (
      loadingCustomerHistory
      || !selectedCustomer
      || normalizeCode(historyCustomerCode) !== normalizeCode(selectedCustomer.customer_code)
    ) {
      return {
        bucketLabels: Array.isArray(outstandingInfo.bucketLabels) ? outstandingInfo.bucketLabels : [],
        customer: outstandingInfo.customer || null,
        customerInvoices: Array.isArray(outstandingInfo.customerInvoices)
          ? outstandingInfo.customerInvoices
          : [],
        source: "tally",
        uploadedAt: outstandingInfo.uploadedAt || "",
        needsInvoiceRowsReupload: Boolean(outstandingInfo.needsInvoiceRowsReupload),
      };
    }
    const resolved = resolveMachineOpenOutstandingForDisplay({
      outstanding: outstandingInfo,
      paymentSettlement: analytics?.paymentSettlement || null,
    });
    return {
      ...resolved,
      uploadedAt: outstandingInfo.uploadedAt || "",
      needsInvoiceRowsReupload: Boolean(outstandingInfo.needsInvoiceRowsReupload)
        && resolved.source !== "machine_open",
    };
  }, [
    analytics?.paymentSettlement,
    historyCustomerCode,
    loadingCustomerHistory,
    outstandingInfo,
    selectedCustomer,
  ]);
  const suggestionItems = useMemo(
    () => catalogueMode ? mergedItemsMaster.filter((item) => isVisibleCatalogueItem(item, regionPriceList[item.item_code])) : mergedItemsMaster,
    [catalogueMode, mergedItemsMaster, regionPriceList],
  );
  const suggestionTransactions = useMemo(
    () => (transactions || []).filter((row) => !isTemporarilyDisabledOrderItem(row?.item_code)),
    [transactions],
  );
  const suggestionPeers = useMemo(
    () => (peerTransactions || []).filter((row) => {
      if (isTemporarilyDisabledOrderItem(row?.item_code)) return false;
      if (catalogueMode && !isVisibleCatalogueItem({ item_code: row.item_code }, regionPriceList[normalizeCode(row.item_code)])) return false;
      return true;
    }),
    [catalogueMode, peerTransactions, regionPriceList],
  );
  const quickOrderSuggestions = useQuickOrder({
    analytics: catalogueMode && normalizeCode(historyCustomerCode) !== normalizeCode(selectedCustomerCode) ? null : analytics,
    transactions: suggestionTransactions,
    peerTransactions: suggestionPeers,
    itemMaster: suggestionItems,
  });

  const quickOrderAllItems = useMemo(
    () => [
      ...quickOrderSuggestions.newItems,
      ...quickOrderSuggestions.notBoughtRecently,
      ...quickOrderSuggestions.buyingLess,
    ],
    [quickOrderSuggestions]
  );

  const categories = useMemo(
    () => [
      "ALL",
      ...new Set(
        (catalogueMode ? suggestionItems : mergedItemsMaster)
          .map((item) => normalizeCategoryLabel(normalizeText(item.category) || "Unclassified"))
          .filter(Boolean)
      ).values(),
    ],
    [catalogueMode, mergedItemsMaster, suggestionItems]
  );

  const {
    suggestions: nearestCustomerSuggestions,
    loading: nearestCustomersLoading,
    locationUnavailable: nearestCustomersUnavailable,
    refresh: refreshNearestCustomers,
  } = useNearestCustomerSuggestions(customers);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim();
    const matched = customers.filter((customer) => {
      if (!customer?.is_prospect && isExcludedNewOrderCustomer(customer)) return false;
      if (!q) return true;
      return customerMatchesFieldSearch(customer, q);
    });
    if (!q) return matched;
    return rankFieldSearchRows(matched, {
      nearestCodes: nearestCustomerSuggestions.map((row) => row.customer_code),
    });
  }, [customers, customerSearch, nearestCustomerSuggestions]);

  const customerNameSuggestions = useMemo(
    () => customerSearch.trim() ? filteredCustomers.slice(0, 10) : [],
    [customerSearch, filteredCustomers]
  );

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();

    return mergedItemsMaster.filter((item) => {
      if (catalogueMode && !isVisibleCatalogueItem(item, regionPriceList[item.item_code])) return false;
      if (!multiSelectMatches(categoryFilter, normalizeCategoryLabel(normalizeText(item.category) || "Unclassified"))) return false;

      return !q || (
        String(item.item_code || "").toLowerCase().includes(q) ||
        String(item.item_name || "").toLowerCase().includes(q) ||
        String(item.category || "").toLowerCase().includes(q)
      );
    });
  }, [mergedItemsMaster, categoryFilter, itemSearch, catalogueMode, regionPriceList]);

  const groupedItems = useMemo(() => {
    const map = new Map();

    filteredItems.forEach((item) => {
      const category = normalizeCategoryLabel(normalizeText(item.category) || "Unclassified");
      const current = map.get(category) || [];
      current.push(item);
      map.set(category, current);
    });

    return Array.from(map.entries())
      .map(([category, items]) => ({
        category,
        items,
      }))
      .sort((a, b) => a.category.localeCompare(b.category));
  }, [filteredItems]);

  const visibleOutstandingBuckets = useMemo(() => {
    const resolved = resolveOutstandingBucketLabels(
      displayOutstanding.bucketLabels,
      displayOutstanding.customer?.buckets
    );
    const baseLabels = resolved.length ? resolved : DEFAULT_OUTSTANDING_BUCKET_LABELS;
    return visibleOutstandingBucketLabels(baseLabels, displayOutstanding.customer?.buckets);
  }, [displayOutstanding.bucketLabels, displayOutstanding.customer]);

  const unpaidOutstandingSummary = useMemo(() => {
    if (displayOutstanding.source === "machine_open") {
      const invoices = Array.isArray(displayOutstanding.customerInvoices)
        ? displayOutstanding.customerInvoices
        : [];
      return {
        total: parseOutstandingNumber(displayOutstanding.customer?.total_outstanding),
        oldestDays: invoices.reduce(
          (oldest, invoice) => Math.max(oldest, parseOutstandingNumber(invoice?.invoice_day)),
          0,
        ),
        overdueCount: invoices.filter(
          (invoice) => parseOutstandingNumber(invoice?.overdue_days) > 0,
        ).length,
      };
    }
    return {
      total: Number(analytics?.paymentBehavior?.outstandingTotal || 0),
      oldestDays: Number(analytics?.paymentBehavior?.outstandingOldestDays || 0),
      overdueCount: Number(analytics?.paymentBehavior?.outstandingOverdueCount || 0),
    };
  }, [analytics?.paymentBehavior, displayOutstanding]);

  const canUploadOutstanding = useMemo(() => {
    const role = String(accessScope?.role || "").toLowerCase();
    return ["admin", "report-user", "report_user", "manager", "invoice-maker", "invoice_maker"].includes(role);
  }, [accessScope]);

  function toggleItemCategory(category) {
    setExpandedItemCategories((current) => ({
      ...current,
      [category]: !current[category],
    }));
  }

  function toggleAuditCategory(category) {
    setAuditExpandedCategories((current) => ({
      ...current,
      [category]: !current[category],
    }));
  }

  function selectCustomer(customerCode, customerName = "") {
    const code = String(customerCode || "").trim();
    setSelectedCustomerCode(code);
    if (!code) {
      setSelectedCustomerFallback(null);
    } else {
      const match = customers.find((customer) => normalizeCode(customer.customer_code) === normalizeCode(code));
      setSelectedCustomerFallback(match || {
        customer_code: code,
        customer_name: customerName || code,
      });
    }
    if (customerName) setCustomerSearch(customerName);
    setError("");
    setMessage("");
    setLastSavedOrder(null);
    setShowTransactions(false);
    setAuditExpandedCategories({});
  }

  const orderAnalytics = useMemo(
    () => (analytics ? { ...analytics, items: analytics.items || mergedItemsMaster } : null),
    [analytics, mergedItemsMaster],
  );

  const lateCashHistoryReady = Boolean(selectedCustomer)
    && !loadingCustomerHistory
    && normalizeCode(historyCustomerCode) === normalizeCode(selectedCustomer?.customer_code)
    && Boolean(analytics);
  const lateCashOrderBlock = useMemo(
    () => (lateCashHistoryReady
      ? evaluateLateCashOrderBlock({ invoices: analytics.paymentSettlement.invoices || [] })
      : null),
    [analytics?.paymentSettlement, lateCashHistoryReady],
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
    draftOrderId,
    orderItems,
    orderSummary,
    orderQuantities,
    setOrderQuantities,
    savingOrder,
    savingQuotation,
    submittingOrder,
    deletingDraft,
    orderHistory,
    loadedOrderStatus,
    enforceEodStockCap,
    updateQty,
    increaseQty,
    decreaseQty,
    saveDraft,
    submitOrder,
    deleteDraft,
  } = useOrder({
    analytics: orderAnalytics,
    quickOrderAllItems,
    catalogItems: mergedItemsMaster,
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
    editOrderId,
    language,
    userRole: accessScope?.role || "",
    orderBlock,
    lateCashOrderBlock,
    lateCashHistoryReady,
    staleOrderSubmitBlock: staleOrderBlock,
  });

  const schemeApplications = useMemo(
    () => evaluateOrderSchemes(orderQuantities || {}, schemes),
    [orderQuantities, schemes],
  );
  const repeatLastOrder = useMemo(
    () => buildRepeatLastOrderQuantities(transactions, {
      masterUnits: eodStock?.masterUnits,
      allowedCodes: suggestionItems.map((item) => item.item_code),
      priceList: regionPriceList,
      maxQtyFor: enforceEodStockCap ? (code) => maxOrderQtyForEodStock(eodStock, code) : null,
    }),
    [eodStock, enforceEodStockCap, regionPriceList, suggestionItems, transactions],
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

  const pricedOrderLines = useMemo(
    () => (orderItems || []).map((item) => {
      const quantity = Number(item.order_quantity || 0);
      const wholesaleRate = Number(getPrice(regionPriceList, item.item_code) || 0);
      const cashDiscount = lookupDiscountRate(cashDiscountMap, item.item_code);
      const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, item.item_code);
      const scheme = lookupSchemeApplication(schemeApplications, item.item_code);
      const priced = getPricedOrderLine({
        wholesaleRate,
        quantity,
        paymentType,
        cashDiscountRate: cashDiscount,
        valueDiscountRate: valueSlabs,
        schemeUnitDiscount: scheme.unitDiscount,
        schemeDiscountedQty: scheme.discountedQty,
        excludeCashDiscount: scheme.excludeCashDiscount === true,
        item_code: item.item_code,
        item_name: item.item_name,
        category: item.category,
      });
      return {
        ...priced,
        item_code: item.item_code,
        item_name: item.item_name,
        category: item.category || "Unclassified",
        cashDiscount,
        valueDiscount: priced.valueDiscountRate,
        schemeDetail: formatSchemeDetail(scheme),
        cashApplied: priced.applied.cash,
        valueApplied: priced.applied.value,
        schemeApplied: priced.applied.scheme,
        lineTotal: priced.lineValue,
      };
    }),
    [cashDiscountMap, orderItems, paymentType, regionPriceList, schemeApplications, valueDiscountMap]
  );

  const orderTotals = useMemo(
    () => summarizePricedLines(pricedOrderLines),
    [pricedOrderLines]
  );

  const orderGrandTotal = orderTotals.amountExclVat;

  const creditApproval = useMemo(
    () => evaluateCreditApproval({
      outstanding: displayOutstanding.customer || {},
      orderValue: orderGrandTotal,
      creditApplication: customerDocumentCompliance?.creditApplication || { present: false },
      paymentType,
    }),
    [customerDocumentCompliance, displayOutstanding.customer, orderGrandTotal, paymentType]
  );
  const orderBlockFromAnalytics = useMemo(
    () => resolveDisplayedOrderBlock({
      avgDaysToPay: analytics?.paymentBehavior?.avgDaysToPay ?? null,
      avgDaysToPay6m: analytics?.paymentBehavior?.avgDaysToPay6m ?? null,
      payload: orderBlock,
    }) || resolveOrderBlockStatus({
      avgDaysToPay: analytics?.paymentBehavior?.avgDaysToPay ?? null,
      avgDaysToPay6m: analytics?.paymentBehavior?.avgDaysToPay6m ?? null,
    }),
    [analytics?.paymentBehavior?.avgDaysToPay, analytics?.paymentBehavior?.avgDaysToPay6m, orderBlock],
  );
  const orderSubmissionBlocked = isSalesOrderSubmissionBlocked(orderBlockFromAnalytics, paymentType)
    || cashLateWriteBlocked;
  // A failed or stale load shows 0 on screen, so the total only counts once it belongs to this customer.
  const outstandingTotalReady = Boolean(selectedCustomer)
    && !outstandingLoading
    && !loadingCustomerHistory
    && normalizeCode(outstandingInfo.customerCode) === normalizeCode(selectedCustomer?.customer_code)
    && normalizeCode(historyCustomerCode) === normalizeCode(selectedCustomer?.customer_code);
  const canSaveQuotation = String(loadedOrderStatus || "DRAFT").toUpperCase() === "DRAFT"
    && (
      canSaveBlockedCustomerQuotation({
        blockStatus: orderBlockFromAnalytics,
        outstandingTotal: outstandingTotalReady
          ? parseOutstandingNumber(displayOutstanding.customer?.total_outstanding)
          : null,
      })
      || canSaveLateCashQuotation({ lateCashStatus: lateCashOrderBlock, paymentType })
    );
  const lateCashMessage = cashLateWriteBlocked
    ? (lateCashHistoryReady
      ? lateCashOrderBlockMessage(lateCashOrderBlock, language)
      : lateCashHistoryPendingMessage(language))
    : "";
  const orderBlockedMessage = [
    orderBlockFromAnalytics.blocked
      ? (isSalesOrderSubmissionBlocked(orderBlockFromAnalytics, paymentType)
        ? blockedByAvgDaysMessage({
          threshold: orderBlockFromAnalytics.threshold,
          avgDaysToPay: orderBlockFromAnalytics.avgDaysToPay,
        })
        : (cashLateWriteBlocked
          ? ""
          : cashOrderAllowedDespiteBlockMessage({
            threshold: orderBlockFromAnalytics.threshold,
            avgDaysToPay: orderBlockFromAnalytics.avgDaysToPay,
          })))
      : "",
    lateCashMessage,
  ].filter(Boolean).join(" · ");

  const buildOrderSnapshot = useCallback(
    (orderId, statusLabel, orderNumber = "", visitDistance = null, workingHours = null, dayActivity = null) => {
      if (!selectedCustomer || orderItems.length === 0) return null;

      const savedAtIso = new Date().toISOString();
      const previouslySuppliedCodes = collectPreviouslySuppliedItemCodes(transactions, {
        beforeDate: getKsaDateString(new Date(savedAtIso)),
      });
      const lines = markOrderPdfLinesPreviouslySupplied(pricedOrderLines, previouslySuppliedCodes);
      const totals = summarizePricedLines(lines);
      const orderMaker = resolveOrderMakerFromScope(accessScope);

      return {
        orderId,
        orderNumber: formatSalesOrderNumber({ id: orderId, orderNumber }),
        statusLabel,
        savedAtIso,
        customerCode: selectedCustomer.customer_code,
        customerName: selectedCustomer.customer_name,
        salesmanCode: orderMaker.salesmanCode,
        salesmanName: orderMaker.salesmanName,
        paymentType: normalizePaymentType(paymentType),
        pricingRegion,
        pricingType,
        itemCount: orderSummary.itemCount,
        totalQuantity: orderSummary.totalQuantity,
        grandTotal: totals.amountExclVat,
        totals,
        lines,
        history: orderHistory,
        creditApprovalRemark: creditApproval.remark,
        outstanding: {
          bucketLabels: Array.isArray(displayOutstanding?.bucketLabels) ? displayOutstanding.bucketLabels : [],
          customer: displayOutstanding?.customer || null,
          customerInvoices: Array.isArray(displayOutstanding?.customerInvoices)
            ? displayOutstanding.customerInvoices
            : [],
        },
        // Prefetched with the customer so fast WhatsApp PDFs still show
        // Receipts not yet in Tally even if the live enrich call fails.
        pendingTallyReceipts: Array.isArray(pendingTallyReceipts) ? pendingTallyReceipts : [],
        visitDistance: visitDistance || null,
        workingHours: workingHours || null,
        dayActivity: dayActivity || null,
      };
    },
    [
      accessScope,
      orderHistory,
      orderItems,
      orderSummary.itemCount,
      orderSummary.totalQuantity,
      displayOutstanding,
      pendingTallyReceipts,
      creditApproval.remark,
      pricedOrderLines,
      paymentType,
      pricingRegion,
      pricingType,
      selectedCustomer,
      transactions,
      visibleOutstandingBuckets,
    ]
  );

  const downloadOrderPdf = useCallback(
    async (snapshot, options = {}) => {
      if (!snapshot) return null;

      setDownloadingPdf(true);
      try {
        if (options.fast) {
          // Fast share still loads Receipts not yet in Tally (one light API). Skip
          // outstanding/history/pricing refreshes so WhatsApp after save stays quick.
          const supabase = getSupabaseClient();
          const accessToken = supabase ? await waitForAccessToken(supabase) : "";
          let fastSnapshot = snapshot;
          if (accessToken) {
            try {
              const enriched = await enrichOrderPdfLiveData(snapshot, {
                accessToken,
                analyticsFallback: analytics,
                skipOutstanding: true,
                skipHistory: true,
                skipPricing: true,
                skipPendingTallyReceipts: false,
              });
              fastSnapshot = enriched.snapshot;
            } catch {
              // Keep the local snapshot if pending Tally receipts cannot be refreshed.
            }
          }
          const orderNumber = formatSalesOrderNumberForDisplay(fastSnapshot) || "syncing";
          const doc = await createOrderPdfDocument(fastSnapshot, { analytics: analytics || null });
          const isQuotation = fastSnapshot.documentKind === "quotation";
          const fileName = buildOrderPdfFileName({
            orderId: `${isQuotation ? "quotation-" : ""}${orderNumber}`,
            customerCode: fastSnapshot.customerCode || snapshot.customerCode,
            savedAtIso: new Date().toISOString(),
            pendingSync: isQueuedPendingOrderId(fastSnapshot.orderId || snapshot.orderId),
          });
          const summaryText = buildOrderWhatsappSummary(fastSnapshot, language, {
            analytics: analytics || null,
            omitFieldExtras: isQuotation,
          });
          const blob = doc.output("blob");
          return {
            method: "prepared",
            file: new File([blob], fileName, { type: "application/pdf" }),
            fileName,
            summaryText,
            snapshot: fastSnapshot,
          };
        }

        const supabase = getSupabaseClient();
        const accessToken = supabase ? await waitForAccessToken(supabase) : "";
        const { snapshot: liveSnapshot, analytics: monthlyAnalytics } = await resolveLiveOrderPdfSnapshot(snapshot, {
          accessToken,
          analyticsFallback: analytics,
        }, {
          processQueue: accessToken
            ? () => processOfflineQueue(async () => accessToken)
            : undefined,
        });
        const orderNumber = formatSalesOrderNumberForDisplay(liveSnapshot) || "syncing";
        const doc = await createOrderPdfDocument(liveSnapshot, { analytics: monthlyAnalytics });

        const fileName = buildOrderPdfFileName({
          orderId: orderNumber,
          customerCode: liveSnapshot.customerCode || snapshot.customerCode,
          savedAtIso: new Date().toISOString(),
          pendingSync: isQueuedPendingOrderId(liveSnapshot.orderId),
        });
        const summaryText = buildOrderWhatsappSummary(liveSnapshot, language, {
          analytics: monthlyAnalytics || analytics || null,
        });

        if (options.returnFileOnly) {
          const blob = doc.output("blob");
          return {
            method: "prepared",
            file: new File([blob], fileName, { type: "application/pdf" }),
            fileName,
            summaryText,
            snapshot: liveSnapshot,
          };
        }

        const shareResult = await saveOrShareOrderPdf(doc, fileName, {
          title: `Order #${orderNumber}`,
          text: summaryText,
          dialogTitle: "Save or share order PDF",
        });
        return shareResult;
      } catch (error) {
        if (error?.name === "AbortError" || String(error?.message || "").toLowerCase().includes("cancel")) {
          return { method: "cancelled" };
        }
        setError("Order saved, but PDF could not be prepared. Please try Save / Share PDF again.");
        return { method: "error" };
      } finally {
        setDownloadingPdf(false);
      }
    },
    [analytics, language, setError]
  );

  const presentOrderWhatsappShare = useCallback(async (snapshot, { savedMessage, queued = false } = {}) => {
    if (!snapshot) return;

    setMessage("");
    const shareSnapshot = {
      ...snapshot,
      pendingTallyReceipts: Array.isArray(snapshot.pendingTallyReceipts) && snapshot.pendingTallyReceipts.length
        ? snapshot.pendingTallyReceipts
        : (Array.isArray(pendingTallyReceipts) ? pendingTallyReceipts : []),
    };
    setLastSavedOrder(shareSnapshot);

    const [prepared, isNative] = await Promise.all([
      downloadOrderPdf(shareSnapshot, { returnFileOnly: true, fast: true }),
      isNativeMobilePlatform(),
    ]);
    if (prepared?.snapshot) {
      setLastSavedOrder(prepared.snapshot);
    }
    if (!prepared?.file) {
      showPopup({
        message: language === "ar"
          ? "تم حفظ الطلب، لكن تعذر تجهيز PDF. حاول Share PDF مرة أخرى."
          : "Order saved, but PDF could not be prepared. Tap Share PDF to try again.",
        variant: "warning",
      });
      return;
    }

    showPopup({
      message: savedMessage,
      variant: "success",
      whatsappText: prepared.summaryText,
      whatsappFile: prepared.file,
      autoShareWhatsapp: isNative || queued,
    });
  }, [downloadOrderPdf, language, pendingTallyReceipts, showPopup]);

  const handleSaveDraft = useCallback(async () => {
    const saved = await saveDraft({ silent: true });
    if (!saved?.orderId) return;

    const snapshot = buildOrderSnapshot(
      saved.orderId,
      "Draft Saved",
      saved.orderNumber,
      saved.visitDistance,
      saved.workingHours,
      saved.dayActivity,
    );
    if (!snapshot) return;

    const queued = isQueuedPendingOrderId(saved.orderId);
    const orderNumber = formatSalesOrderNumberForDisplay(
      { id: saved.orderId, orderNumber: saved.orderNumber },
    ) || "—";
    const savedMessage = queued
      ? (language === "ar"
        ? `تم حفظ مسودة الطلب #${orderNumber} على الجهاز وسيتم المزامنة تلقائياً.`
        : `Draft order #${orderNumber} saved on device and will sync automatically.`)
      : (language === "ar"
        ? `تم حفظ مسودة الطلب #${orderNumber}.`
        : `Draft order #${orderNumber} saved.`);

    await presentOrderWhatsappShare(snapshot, { savedMessage, queued });
  }, [buildOrderSnapshot, language, presentOrderWhatsappShare, saveDraft]);

  const handleSaveQuotation = useCallback(async () => {
    const saved = await saveDraft({ silent: true, asQuotation: true });
    if (!saved?.orderId) return;

    const snapshot = buildOrderSnapshot(saved.orderId, "Quotation", saved.orderNumber);
    if (!snapshot) return;

    const queued = isQueuedPendingOrderId(saved.orderId);
    const orderNumber = formatSalesOrderNumberForDisplay(
      { id: saved.orderId, orderNumber: saved.orderNumber },
    ) || "—";
    const savedMessage = language === "ar"
      ? `تم حفظ عرض السعر #${orderNumber}. لم يتم إنشاء طلب.`
      : `Quotation #${orderNumber} saved. No order was created.`;

    await presentOrderWhatsappShare({ ...snapshot, ...saved.quotation }, { savedMessage, queued });
  }, [buildOrderSnapshot, language, presentOrderWhatsappShare, saveDraft]);

  const handleSubmitOrder = useCallback(async () => {
    setOrderSubmitPhase("pending");
    const saved = await submitOrder({
      silent: true,
      creditApprovalRequired: Boolean(creditApproval?.required),
    });
    if (!saved?.orderId) {
      setOrderSubmitPhase("idle");
      return;
    }

    const snapshot = buildOrderSnapshot(
      saved.orderId,
      "Submitted",
      saved.orderNumber,
      saved.visitDistance,
      saved.workingHours,
      saved.dayActivity,
    );
    if (!snapshot) return;

    const queued = isQueuedPendingOrderId(saved.orderId);
    setOrderSubmitPhase(queued ? "queued" : "success");
    const orderNumber = formatSalesOrderNumberForDisplay(
      { id: saved.orderId, orderNumber: saved.orderNumber },
    ) || "—";
    const savedMessage = queued
      ? (language === "ar"
        ? `تم حفظ الطلب #${orderNumber} على الجهاز وسيتم الإرسال عند عودة الاتصال.`
        : `Order #${orderNumber} saved on device and will submit when back online.`)
      : (language === "ar"
        ? `تم إرسال الطلب #${orderNumber}.`
        : `Order #${orderNumber} submitted.`);

    await presentOrderWhatsappShare(snapshot, { savedMessage, queued });
  }, [buildOrderSnapshot, creditApproval?.required, language, presentOrderWhatsappShare, submitOrder]);

  const canDeleteDraft = Boolean(draftOrderId)
    && String(loadedOrderStatus || "DRAFT").toUpperCase() === "DRAFT";

  const handleDeleteDraft = useCallback(async () => {
    const deleted = await deleteDraft({ silent: true });
    if (!deleted?.orderId) return;
    setLastSavedOrder(null);
    setMessage(
      language === "ar"
        ? "تم حذف مسودة الطلب."
        : "Draft order deleted.",
    );
  }, [deleteDraft, language, setMessage]);

  const lastSavedIsQuotation = lastSavedOrder?.documentKind === "quotation";
  const lastSavedKind = lastSavedIsQuotation ? "Quotation" : "Order";

  const shareText = useMemo(() => {
    if (!lastSavedOrder) return "";
    return `${lastSavedKind} #${formatSalesOrderNumberForDisplay(lastSavedOrder) || "—"} (${lastSavedOrder.statusLabel}) for ${lastSavedOrder.customerName} - ${formatMoney(lastSavedOrder.grandTotal)}. PDF downloaded and ready to attach.`;
  }, [lastSavedKind, lastSavedOrder]);

  const fetchOutstandingForCustomer = useCallback(async (customer) => {
    if (!customer) {
      setOutstandingInfo({
        uploadedAt: "",
        fileName: "",
        bucketLabels: [],
        customer: null,
        customerInvoices: [],
        needsInvoiceRowsReupload: false,
        rowsCount: 0,
      });
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    setOutstandingLoading(true);

    try {
      const accessToken = await waitForAccessToken(supabase);
      if (!accessToken) throw new Error("Please login again.");

      const response = await fetch(
        `${OUTSTANDING_API}?customerCode=${encodeURIComponent(customer.customer_code || "")}&customerName=${encodeURIComponent(customer.customer_name || "")}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load outstanding data.");
      }

      setOutstandingInfo({
        customerCode: customer.customer_code || "",
        uploadedAt: String(payload.uploadedAt || ""),
        fileName: String(payload.fileName || ""),
        bucketLabels: sortBucketLabels(payload.bucketLabels || []),
        customer: payload.customer || null,
        customerInvoices: Array.isArray(payload.customerInvoices) ? payload.customerInvoices : [],
        needsInvoiceRowsReupload: Boolean(payload.needsInvoiceRowsReupload),
        rowsCount: Number(payload.rowsCount || 0),
      });
    } catch (err) {
      setOutstandingInfo({
        uploadedAt: "",
        fileName: "",
        bucketLabels: [],
        customer: null,
        customerInvoices: [],
        needsInvoiceRowsReupload: false,
        rowsCount: 0,
      });
      setError(err.message || "Unable to load outstanding data.");
    } finally {
      setOutstandingLoading(false);
    }
  }, [setError]);

  const fetchPendingTallyReceiptsForCustomer = useCallback(async (customer) => {
    if (!customer?.customer_code) {
      setPendingTallyReceipts([]);
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    try {
      const accessToken = await waitForAccessToken(supabase);
      if (!accessToken) {
        setPendingTallyReceipts([]);
        return;
      }

      const response = await fetch(
        `${PENDING_TALLY_RECEIPTS_API}?customerCode=${encodeURIComponent(customer.customer_code || "")}&customerName=${encodeURIComponent(customer.customer_name || "")}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        setPendingTallyReceipts([]);
        return;
      }
      setPendingTallyReceipts(
        Array.isArray(payload.pendingTallyReceipts) ? payload.pendingTallyReceipts : [],
      );
    } catch {
      setPendingTallyReceipts([]);
    }
  }, []);

  useEffect(() => {
    async function loadOrderBlockStatus() {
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

    loadOrderBlockStatus();
  }, [selectedCustomer?.customer_code, selectedCustomer?.customer_name]);

  const fetchCustomerDocuments = useCallback(async (customer) => {
    if (!customer?.customer_code) {
      setCustomerDocumentCompliance(null);
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    try {
      const accessToken = await waitForAccessToken(supabase);
      if (!accessToken) return;

      const response = await fetch(
        `/api/customer-documents?customerCode=${encodeURIComponent(customer.customer_code)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        setCustomerDocumentCompliance(null);
        return;
      }
      setCustomerDocumentCompliance(payload.compliance || null);
    } catch {
      setCustomerDocumentCompliance(null);
    }
  }, []);

  const handleOutstandingUpload = useCallback(async () => {
    if (!outstandingUploadFile) {
      setError("Please select outstanding Excel file first.");
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    setOutstandingUploading(true);
    setError("");
    setMessage("");

    try {
      const accessToken = await waitForAccessToken(supabase);
      if (!accessToken) throw new Error("Please login again.");

      const formData = new FormData();
      formData.append("file", outstandingUploadFile);

      const response = await fetch(OUTSTANDING_API, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: formData,
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to upload outstanding file.");
      }

      setMessage(`Outstanding file uploaded. Replaced with ${payload.rowsCount || 0} customer row(s).`);
      setOutstandingUploadFile(null);
      await fetchOutstandingForCustomer(selectedCustomer);
    } catch (err) {
      setError(err.message || "Unable to upload outstanding file.");
    } finally {
      setOutstandingUploading(false);
    }
  }, [fetchOutstandingForCustomer, outstandingUploadFile, selectedCustomer, setError, setMessage]);

  const emailShareUrl = useMemo(() => {
    if (!lastSavedOrder) return "#";
    const subject = `${lastSavedKind} #${formatSalesOrderNumberForDisplay(lastSavedOrder) || "—"} - ${lastSavedOrder.customerName}`;
    const body = `${shareText}\n\nUse Save / Share PDF in the app to attach the order PDF.`;
    return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }, [lastSavedKind, lastSavedOrder, shareText]);

  useEffect(() => {
    const SESSION_TIMEOUT_MS = 10000;
    const NETWORK_TIMEOUT_MS = 60000;
    let cancelled = false;

    const params = typeof window === "undefined"
      ? new URLSearchParams()
      : new URLSearchParams(window.location.search);
    const customerCode = String(params.get("customer_code") || "").trim();
    const customerName = String(params.get("customer_name") || "").trim();
    const salesmanCode = String(params.get("salesman_code") || "").trim();
    const orderId = String(params.get("order_id") || "").trim();
    const source = String(params.get("source") || "").trim().toLowerCase();
    const nextPrefilled = customerCode && customerName
      ? {
          customer_code: customerCode,
          customer_name: customerName,
          current_salesman_code: salesmanCode,
          is_prospect: source === "prospect"
            || isProspectCustomerCode(customerCode)
            || /^PROSPECT-/i.test(customerCode),
        }
      : null;

    setPrefilledCustomer(nextPrefilled);
    setEditOrderId(orderId);

    async function loadFoundation() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        setLoading(false);
        return;
      }

      setError("");
      let paintedFromCache = false;
      let openProspects = [];
      let latestCustomers = [];

      const applyCustomers = (rows) => {
        if (cancelled) return;
        latestCustomers = customerRowsFromCache(rows);
        setCustomers(mergeOrderWorkspaceCustomers(
          latestCustomers,
          openProspects,
          nextPrefilled,
          orderId,
        ));
      };
      const applyItems = (rows) => {
        if (cancelled) return;
        setItemsMaster((rows || []).filter((item) => !isBuildingMaterialItem(item)));
      };

      try {
        const session = await getSessionWithTimeout(supabase, SESSION_TIMEOUT_MS);
        if (cancelled) return;
        if (!session?.access_token) {
          throw new Error("Please login again.");
        }

        const hydrated = await hydrateFoundationFromCache(session.user.id);
        if (cancelled) return;

        if (hydrated?.scope) {
          setAccessScope(hydrated.scope);
        }
        if (hydrated) {
          const cachedCustomers = customerRowsFromCache(hydrated.customers);
          applyCustomers(cachedCustomers);
          applyItems(hydrated.itemsMaster);
          if (cachedCustomers.length > 0 || (hydrated.itemsMaster || []).length > 0) {
            paintedFromCache = true;
            setLoading(false);
          }
        }

        // Prospects are optional on this screen. Waiting for them used to block
        // the saved customer list and trip the workspace timeout.
        const prospectsTask = loadOpenProspectCustomers(session.access_token)
          .catch(() => [])
          .then((rows) => {
            if (cancelled) return;
            openProspects = Array.isArray(rows) ? rows : [];
            applyCustomers(latestCustomers);
          });

        const refreshWorkspace = async () => {
          const scopeResult = await fetchSalesScopeCached({
            accessToken: session.access_token,
            userId: session.user.id,
            onUpdate: (freshScope) => {
              if (!cancelled) setAccessScope(freshScope);
            },
          });
          if (cancelled) return;
          const scope = scopeResult.scope;
          setAccessScope(scope);

          const [customersResult, itemsResult] = await Promise.all([
            fetchVisibleCustomersCached(session.access_token, scope, {
              onUpdate: (freshCustomers) => applyCustomers(freshCustomers),
            }),
            fetchItemsMasterCached({
              onUpdate: (freshItems) => applyItems(freshItems?.rows || []),
            }),
          ]);
          if (cancelled) return;

          applyCustomers(customersResult.data);
          applyItems(itemsResult.data?.rows || []);

          fetchItemCategoryLookup(supabase, scope)
            .then((categories) => {
              if (!cancelled) setHistoryCategoryLookup(categories || new Map());
            })
            .catch(() => {
              if (!cancelled) setHistoryCategoryLookup(new Map());
            });
        };

        const refreshPromise = refreshWorkspace().catch((err) => {
          if (cancelled || paintedFromCache) return;
          const message = String(err?.message || "");
          setError(message === "SESSION_TIMEOUT" ? "Please login again." : (message || "Unable to load new order data."));
        });
        void prospectsTask;
        await withTimeout(refreshPromise, NETWORK_TIMEOUT_MS, "NETWORK_TIMEOUT");
      } catch (err) {
        if (cancelled || paintedFromCache) return;
        const message = String(err?.message || "");
        if (message === "NETWORK_TIMEOUT") return;
        setError(message === "SESSION_TIMEOUT" ? "Please login again." : (message || "Unable to load new order data."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    async function loadPrices() {
      try {
        const parsed = await loadPricePayload(PRICE_CACHE_API, PRICE_CACHE_KEY);
        setPriceList(parsed.priceMap || {});
        setRegionPriceMaps(parsed.regionPriceMaps || {});
        setRetailRegionPriceMaps(parsed.retailRegionPriceMaps || {});
        setCashDiscountMap(parsed.cashDiscountMap || {});
        setValueDiscountMap(parsed.valueDiscountMap || {});
        setSchemes(parsed.schemes || []);
        setQuantityControls(parsed.quantityControls || []);
        setEodStock(parsed.eodStock || null);
        setPriceSheetItems(parsed.sheetItems || []);
      } catch (err) {
        if (catalogueMode) setError(err.message || "Unable to load catalogue prices.");
        // Keep previously loaded prices if fresh and cached sources are unavailable.
      }
    }

    loadFoundation();
    loadPrices();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!prefilledCustomer?.customer_code) return;
    if (!prefilledCustomer?.is_prospect && isExcludedNewOrderCustomer(prefilledCustomer) && !editOrderId) return;

    setSelectedCustomerCode(prefilledCustomer.customer_code);
    setMessage(`Prospect ${prefilledCustomer.customer_name} is ready for order creation.`);
  }, [editOrderId, prefilledCustomer]);

  useEffect(() => {
    let cancelled = false;
    async function loadCustomerHistory() {
      setHistoryCustomerCode("");
      if (!selectedCustomer) {
        setLoadingCustomerHistory(false);
        setTransactions([]);
        setPeerTransactions([]);
        setReceipts([]);
        setShowTransactions(false);
        setAuditExpandedCategories({});
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) return;

      setLoadingCustomerHistory(true);
      setShowTransactions(false);
      setAuditExpandedCategories({});

      try {
        const accessToken = await waitForAccessToken(supabase);
        if (!accessToken) {
          throw new Error("Please login again.");
        }

        async function loadHistory(refresh = false) {
          // fullHistory: avg days / FIFO must use day-1 sales, not the 6-month BI window.
          const response = await fetch(
            buildSettlementCustomerHistoryUrl(
              CUSTOMER_HISTORY_API,
              selectedCustomer.customer_code,
              selectedCustomer.customer_name || "",
              { refresh },
            ),
            {
              headers: {
                Authorization: `Bearer ${accessToken}`,
              },
            }
          );

          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.success) {
            throw new Error(payload.error || "Unable to load customer details history.");
          }

          return payload;
        }

        let payload = await loadHistory(false);
        if (cancelled) return;
        if (!Array.isArray(payload.transactions) || payload.transactions.length === 0) {
          payload = await loadHistory(true);
        }

        if (cancelled) return;
        setTransactions(Array.isArray(payload.transactions) ? payload.transactions : []);
        setPeerTransactions(Array.isArray(payload.peerTransactions) ? payload.peerTransactions : []);
        setReceipts(Array.isArray(payload.receipts) ? payload.receipts : []);
        setHistoryCustomerCode(selectedCustomer.customer_code);
      } catch (err) {
        if (cancelled) return;
        setTransactions([]);
        setPeerTransactions([]);
        setReceipts([]);
        setError(err.message || "Unable to load customer details history.");
      } finally {
        if (!cancelled) setLoadingCustomerHistory(false);
      }
    }

    loadCustomerHistory();
    return () => { cancelled = true; };
  }, [accessScope, selectedCustomer, setError]);

  useEffect(() => {
    fetchOutstandingForCustomer(selectedCustomer);
  }, [fetchOutstandingForCustomer, selectedCustomer]);

  useEffect(() => {
    fetchPendingTallyReceiptsForCustomer(selectedCustomer);
  }, [fetchPendingTallyReceiptsForCustomer, selectedCustomer]);

  useEffect(() => {
    fetchCustomerDocuments(selectedCustomer);
  }, [fetchCustomerDocuments, selectedCustomer]);

  useEffect(() => {
    if (!retiredNewOrderPath) return;
    const search = typeof window === "undefined" ? "" : window.location.search;
    router.replace(`/management/product-catalogue${search}`);
  }, [retiredNewOrderPath, router]);

  if (retiredNewOrderPath) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <div className="moduleLoading">{language === "ar" ? "جاري فتح كتالوج المنتجات..." : "Opening Product Catalogue..."}</div>
        </div>
      </main>
    );
  }

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="New Order unavailable"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to create orders."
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
            <h1>{catalogueMode ? (language === "ar" ? "كتالوج المنتجات" : "Product Catalogue") : t("title")}</h1>
            <p className="moduleSubtitle">{catalogueMode ? (language === "ar" ? "تصفح المنتجات والصور وأعد طلب العميل" : "Browse products, photos, and packing - then prepare a customer order") : t("subtitle")}</p>
          </div>
          <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><Link href="/" className="moduleBackLink">{t("dashboard")}</Link></div>
        </div>

        {catalogueMode && (
          <ProductCatalogue
            items={filteredItems}
            categories={categories}
            search={itemSearch}
            onSearch={setItemSearch}
            category={categoryFilter}
            onCategory={setCategoryFilter}
            quantities={orderQuantities}
            onQty={updateQty}
            onIncrease={increaseQty}
            onDecrease={decreaseQty}
            eodStock={eodStock}
            enforceEodStockCap={enforceEodStockCap}
            priceList={regionPriceList}
            pricingRegion={pricingRegion}
            pricingType={pricingType}
            onPricingType={setPricingType}
            allowedPricingRegions={allowedPricingRegions}
            onPricingRegion={setSelectedPricingRegion}
            retailAvailable={Object.values(retailRegionPriceMaps[pricingRegion] || {}).some(hasCataloguePrice)}
            paymentType={paymentType}
            onPaymentType={setPaymentType}
            cashDiscountMap={cashDiscountMap}
            valueDiscountMap={valueDiscountMap}
            schemeApplications={schemeApplications}
            newItems={quickOrderSuggestions.newItems}
            notBoughtRecently={quickOrderSuggestions.notBoughtRecently}
            buyingLess={quickOrderSuggestions.buyingLess}
            historyMonthCount={quickOrderSuggestions.historyMonthCount || 0}
            historyLoading={loadingCustomerHistory}
            historyReady={Boolean(selectedCustomer && normalizeCode(historyCustomerCode) === normalizeCode(selectedCustomer.customer_code))}
            nearestCustomers={<NearestCustomerSuggestions
              suggestions={nearestCustomerSuggestions.slice(0, 3)}
              loading={nearestCustomersLoading}
              locationUnavailable={nearestCustomersUnavailable}
              onSelect={(customer) => selectCustomer(customer.customer_code, customer.customer_name)}
              onRefresh={refreshNearestCustomers}
              actionLabel={language === "ar" ? "اختيار" : "Select"}
            />}
            language={language}
            selectedCustomer={selectedCustomer}
            customerSearch={customerSearch}
            onCustomerSearch={setCustomerSearch}
            customerSuggestions={customerNameSuggestions}
            onCustomer={selectCustomer}
            orderTotal={orderTotals.amountInclVat}
            selectedCount={orderSummary.itemCount}
            orderLines={pricedOrderLines}
          />
        )}

        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{orderAuditText(language, "outstandingCustomerwise")}</h2>
            <span>
              {displayOutstanding.source === "machine_open"
                ? "SFA Machine Open (same as Balance Confirmation)"
                : outstandingInfo.uploadedAt
                  ? `Uploaded ${formatKsaDateTime(outstandingInfo.uploadedAt)}`
                  : "No outstanding upload yet"}
            </span>
          </div>

          {canUploadOutstanding && (
            <div className="moduleFormGrid">
              <label>
                Upload Outstanding Excel (.xlsx/.xls)
                <input
                  className="moduleInput"
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={(event) => setOutstandingUploadFile(event.target.files?.[0] || null)}
                />
              </label>
              <div className="moduleFieldFull">
                <button
                  type="button"
                  className="modulePrimaryButton"
                  onClick={handleOutstandingUpload}
                  disabled={outstandingUploading || !outstandingUploadFile}
                >
                  {outstandingUploading ? "Uploading outstanding..." : "Upload & Replace Outstanding Data"}
                </button>
              </div>
            </div>
          )}

          {!selectedCustomer && <div className="moduleHint">{orderAuditText(language, "selectCustomerOutstanding")}</div>}

          {selectedCustomer && outstandingLoading && <div className="moduleLoading">{orderAuditText(language, "loadingOutstanding")}</div>}

          {selectedCustomer && !outstandingLoading && analytics?.paymentBehavior ? (
            <div className="moduleHint" style={{ marginTop: "10px" }}>
              <strong>{orderAuditText(language, "paymentBehavior")}</strong>{" "}
              {analytics.paymentBehavior.avgDaysToPay != null
                ? `Avg ${analytics.paymentBehavior.avgDaysToPay} days to pay`
                  + (Number(analytics.paymentBehavior.openAmountInAvg || 0) > 0.009
                    ? " (paid avg + open older than that avg)"
                    : " from collected receipts")
                : "Avg days to pay unavailable (need sales + receipts or open invoices)"}
              {analytics.paymentBehavior.avgDaysToPay6m != null
                ? ` · 6m ${analytics.paymentBehavior.avgDaysToPay6m}`
                : ""}
              {analytics.paymentBehavior.medianDaysToPay != null
                && analytics.paymentBehavior.medianDaysToPay !== analytics.paymentBehavior.avgDaysToPay
                ? ` · median ${analytics.paymentBehavior.medianDaysToPay}`
                : ""}
              {analytics.paymentBehavior.avgDaysPaidOnly != null
                && Number(analytics.paymentBehavior.openAmountInAvg || 0) > 0.009
                && analytics.paymentBehavior.avgDaysPaidOnly !== analytics.paymentBehavior.avgDaysToPay
                ? ` · paid-only ${analytics.paymentBehavior.avgDaysPaidOnly}d`
                : ""}
              {unpaidOutstandingSummary.total > 0
                ? ` · unpaid ${unpaidOutstandingSummary.total.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
                : ""}
              {unpaidOutstandingSummary.oldestDays > 0
                ? ` · oldest unpaid invoice ${unpaidOutstandingSummary.oldestDays}d`
                : ""}
              {unpaidOutstandingSummary.overdueCount > 0
                ? ` · ${unpaidOutstandingSummary.overdueCount} overdue`
                : ""}
              {Number(analytics.receiptAmountLast10Days || 0) > 0
                ? ` · receipts last 10d ${Number(analytics.receiptAmountLast10Days).toLocaleString("en-US", { maximumFractionDigits: 0 })}`
                : ""}
            </div>
          ) : null}

          {selectedCustomer && !outstandingLoading && (
            <>
              <ExportableTable filename="order-outstanding-buckets" sheetName="Outstanding" className="moduleTableWrap" style={{ marginTop: "10px" }}>
                <table className="moduleTable">
                  <thead>
                    <tr>
                      <th>{orderAuditText(language, "customer")}</th>
                      {visibleOutstandingBuckets.map((label) => (
                        <th key={`bucket-head-${label}`}>{label} days</th>
                      ))}
                      <th>{orderAuditText(language, "openInvoices")}</th>
                      <th>{orderAuditText(language, "totalOutstanding")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{selectedCustomer.customer_code} - {selectedCustomer.customer_name}</td>
                      {visibleOutstandingBuckets.map((label) => (
                        <td key={`bucket-val-${label}`}>{parseOutstandingNumber(displayOutstanding.customer?.buckets?.[label]).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                      ))}
                      <td>{parseOutstandingNumber(displayOutstanding.customer?.open_invoices).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</td>
                      <td>{parseOutstandingNumber(displayOutstanding.customer?.total_outstanding).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                    </tr>
                  </tbody>
                </table>
              </ExportableTable>

              <ExportableTable filename="order-outstanding-invoices" sheetName="Invoices" className="moduleTableWrap" style={{ marginTop: "10px" }}>
                <table className="moduleTable">
                  <thead>
                    <tr>
                      <th>{orderAuditText(language, "date")}</th>
                      <th>{orderAuditText(language, "refNo")}</th>
                      <th>{orderAuditText(language, "pendingAmount")}</th>
                      <th>{orderAuditText(language, "dueDate")}</th>
                      <th>{orderAuditText(language, "overdueDays")}</th>
                      <th>{orderAuditText(language, "invoiceDay")}</th>
                      <th>{orderAuditText(language, "salesman")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(displayOutstanding.customerInvoices || []).map((invoice, index) => (
                      <tr key={`${invoice.ref_no || "no-ref"}-${invoice.due_date || "no-due"}-${index}`}>
                        <td>{invoice.invoice_date || "-"}</td>
                        <td>{invoice.ref_no || "-"}</td>
                        <td>{parseOutstandingNumber(invoice.pending_amount).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                        <td>{invoice.due_date || "-"}</td>
                        <td>{parseOutstandingNumber(invoice.overdue_days).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</td>
                        <td>{parseOutstandingNumber(invoice.invoice_day).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</td>
                        <td>{invoice.salesman || "-"}</td>
                      </tr>
                    ))}
                    {(!Array.isArray(displayOutstanding.customerInvoices) || displayOutstanding.customerInvoices.length === 0) && (
                      <tr>
                        <td colSpan={7}>
                          {displayOutstanding.needsInvoiceRowsReupload
                            ? "Invoice-level rows are missing in current dataset. Re-upload the outstanding file once to include Ref No and invoice row details."
                            : displayOutstanding.source === "machine_open"
                              ? "No open Machine Open invoices for this customer."
                              : "No invoice-level rows found for this customer in the latest upload."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </ExportableTable>
            </>
          )}

          {selectedCustomer && !outstandingLoading && !displayOutstanding.customer && (
            <div className="moduleHint">No outstanding row found for this customer. Showing zeros.</div>
          )}
        </section>

        <section className="moduleSection" id="catalogue-customer">
          <div className="moduleSectionHeader">
            <h2>{orderAuditText(language, "customerSearch")}</h2>
            {editOrderId && <span>Editing order #{editOrderId}</span>}
          </div>
          <NearestCustomerSuggestions
            suggestions={nearestCustomerSuggestions}
            loading={nearestCustomersLoading}
            locationUnavailable={nearestCustomersUnavailable}
            onSelect={(customer) => selectCustomer(customer.customer_code, customer.customer_name)}
            onRefresh={refreshNearestCustomers}
            actionLabel={language === "ar" ? "اختيار" : "Select"}
          />
          <div className="moduleFilterRow">
            <div className="moduleCustomerSearch">
              <ExpandableSearch
                inputClassName="moduleInput"
                type="text"
                placeholder={language === "ar" ? "ابحث بالاسم أو الرمز أو الجوال أو المنطقة" : "Search name, code, phone, or area"}
                value={customerSearch}
                onChange={(event) => setCustomerSearch(event.target.value)}
                autoComplete="off"
                language={language}
              />
              {customerNameSuggestions.length > 0 && (
                <div className="moduleCustomerSuggestions">
                  {customerNameSuggestions.map((customer) => (
                    <button
                      type="button"
                      key={`name-suggest-${customer.customer_code}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectCustomer(customer.customer_code, customer.customer_name)}
                    >
                      <strong>{customer.customer_name || orderAuditText(language, "unnamedCustomer")}{customer.is_prospect ? ` (${orderAuditText(language, "prospect")})` : ""}</strong>
                      <span>{customer.customer_code || "-"}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <select
              className="moduleInput"
              value={selectedCustomerCode}
              onChange={(event) => selectCustomer(event.target.value)}
            >
              <option value="">{orderAuditText(language, "selectCustomer")}</option>
              {filteredCustomers.map((customer) => (
                <option key={customer.customer_code} value={customer.customer_code}>
                  {customer.customer_code} - {customer.customer_name}{customer.is_prospect ? ` (${orderAuditText(language, "prospect")})` : ""}
                </option>
              ))}
            </select>
          </div>

          <PaymentTypeControl
            paymentType={paymentType}
            onChange={setPaymentType}
            pricingRegion={pricingRegion}
            pricingType={pricingType}
            allowedRegions={allowedPricingRegions}
            onRegionChange={setSelectedPricingRegion}
            language={language}
          />

          {!selectedCustomer && (
            <div className="moduleHint">{orderAuditText(language, "selectCustomerHint")}</div>
          )}
        </section>

        {selectedCustomer && (
          <>
            <VisitSnapshotCard
              customerName={selectedCustomer.customer_name || ""}
              customerCode={selectedCustomer.customer_code || ""}
              outstandingLabel={formatSnapshotMoney(unpaidOutstandingSummary.total)}
              overdueLabel={
                unpaidOutstandingSummary.oldestDays > 0
                  ? (language === "ar"
                    ? `${unpaidOutstandingSummary.oldestDays} يوماً`
                    : `${unpaidOutstandingSummary.oldestDays} days`)
                  : (language === "ar" ? "لا يوجد" : "None")
              }
              lastOrderLabel={formatLastOrderValue({
                ...lastOrderFromTransactions(transactions),
                language,
              })}
              schemeLabel={formatSchemeValue(schemes, language)}
              language={language}
              loading={outstandingLoading || loadingCustomerHistory}
            />
            <RepeatLastOrderButton
              itemCount={repeatLastOrder.itemCount}
              language={language}
              disabled={loadingCustomerHistory}
              onRepeat={() => setOrderQuantities(repeatLastOrder.quantities)}
            />
            {loadingCustomerHistory && (
              <section className="moduleSection">
                <SkeletonHandoff loading skeleton={<CardListSkeleton cards={4} />} label="Loading customer details sections...">
                  <div className="moduleLoading">{orderAuditText(language, "loadingHistory")}</div>
                </SkeletonHandoff>
              </section>
            )}

            {!loadingCustomerHistory && analytics && (
              <>
                <CustomerHeader
                  customer={selectedCustomer}
                  analytics={analytics}
                  orderBlock={orderBlockFromAnalytics}
                  pricingRegion={pricingRegion}
                  pricingType={pricingType}
                  paymentType={paymentType}
                  language={language}
                  showOrderLink={!catalogueMode}
                />
                <MonthlyPerformance analytics={analytics} language={language} />
                <CategoryPerformance
                  analytics={analytics}
                  itemCatalog={mergedItemsMaster}
                  expandedCategories={auditExpandedCategories}
                  toggleCategory={toggleAuditCategory}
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

                {Array.isArray(orderHistory) && orderHistory.length > 0 && (
                  <section className="moduleSection">
                    <div className="moduleSectionHeader">
                      <h2>Order Change History</h2>
                      <span>{orderHistory.length} event(s)</span>
                    </div>
                    <ExportableTable filename="order-change-history" sheetName="History" className="moduleTableWrap">
                      <table className="moduleTable">
                        <thead>
                          <tr>
                            <th>When</th>
                            <th>Action</th>
                            <th>Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {orderHistory.slice().reverse().map((entry, index) => (
                            <tr key={`${entry.changedAt || entry.savedAt || entry.saved_at || index}-${index}`}>
                              <td>{entry.changedAt ? formatKsaDateTime(entry.changedAt) : formatKsaDateTime(entry.savedAt || entry.saved_at)}</td>
                              <td>{entry.action || "UPDATED"}</td>
                              <td>
                                {(Array.isArray(entry.changes) ? entry.changes : []).map((change, changeIndex) => (
                                  <div key={`${change.item_code || index}-${changeIndex}`}>{formatHistoryChange(change)}</div>
                                ))}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ExportableTable>
                  </section>
                )}
              </>
            )}

            {!loadingCustomerHistory && !analytics && (
              <section className="moduleSection">
                <div className="moduleHint">
                  {orderAuditText(language, "noHistoryForOrder")}
                </div>
              </section>
            )}

            <section className="moduleSection">
              <div className="moduleSectionHeader">
                <h2>{orderAuditText(language, "fullItemList")}</h2>
                <span>
                  {mergedItemsMaster.length} catalog items • {orderSummary.itemCount} selected • {qtyFormat(orderSummary.totalQuantity)} units
                </span>
              </div>

              <div className="moduleFilterRow">
                <ExpandableSearch
                  inputClassName="moduleInput"
                  type="text"
                  placeholder={orderAuditText(language, "searchItems")}
                  value={itemSearch}
                  onChange={(event) => setItemSearch(event.target.value)}
                  language={language}
                />
                <MultiSelectDropdown
                  label={language === "ar" ? "الفئة" : "Category"}
                  allLabel={language === "ar" ? "كل الفئات" : "All categories"}
                  language={language}
                  options={categories.filter((category) => category !== "ALL")}
                  selected={categoryFilter}
                  onChange={setCategoryFilter}
                />
              </div>

              <ExportableTable filename="new-order-items" sheetName="Order Items" className="moduleTableWrap">
                <table className="moduleTable moduleOrderTable">
                  <thead>
                    <tr>
                      <th>{orderAuditText(language, "category")}</th>
                      <th>{orderAuditText(language, "item")}</th>
                      <th>{orderAuditText(language, "qty")}</th>
                      <th>{orderAuditText(language, "total")}</th>
                      <th>{orderAuditText(language, "price")}</th>
                      <th>{orderAuditText(language, "cashDiscountShort")}</th>
                      <th>{orderAuditText(language, "valueDiscountShort")}</th>
                      <th>{orderAuditText(language, "scheme")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedItems.map((group) => {
                      const isExpanded = Boolean(expandedItemCategories[group.category]);

                      return (
                        <Fragment key={`group-${group.category}`}>
                          <tr className="moduleCategoryRow">
                            <td colSpan={8}>
                              <button
                                type="button"
                                className="moduleCategoryToggle"
                                onClick={() => toggleItemCategory(group.category)}
                                aria-expanded={isExpanded}
                              >
                                <span className="moduleCategorySymbol">{isExpanded ? "−" : "+"}</span>
                                <strong>{group.category}</strong>
                                <small>{group.items.length} items</small>
                              </button>
                            </td>
                          </tr>
                          {isExpanded &&
                            group.items.map((item) => {
                              const qty = Number(orderQuantities[item.item_code] || 0);
                              const wholesale = getPrice(regionPriceList, item.item_code);
                              const cashDiscount = lookupDiscountRate(cashDiscountMap, item.item_code);
                              const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, item.item_code);
                              const scheme = lookupSchemeApplication(schemeApplications, item.item_code);
                              const priced = getPricedOrderLine({
                                wholesaleRate: wholesale,
                                quantity: qty,
                                paymentType,
                                cashDiscountRate: cashDiscount,
                                valueDiscountRate: valueSlabs,
                                schemeUnitDiscount: scheme.unitDiscount,
                                schemeDiscountedQty: scheme.discountedQty,
                                excludeCashDiscount: scheme.excludeCashDiscount === true,
                                item_code: item.item_code,
                                item_name: item.item_name,
                                category: item.category,
                              });
                              const nameIsCode = normalizeCode(item.item_name) === normalizeCode(item.item_code);
                              const hasSourceBadge = item.source === "PRICE_SHEET_ONLY";
                              const hasDoNotUseBadge = isDoNotUseItem(item.item_name);
                              const showMetaLine = !nameIsCode || hasSourceBadge || hasDoNotUseBadge;
                              const availableStock = countryEodStockQty(eodStock, item.item_code);
                              const availableDisplay = countryEodStockDisplayQty(eodStock, item.item_code);
                              const availableLabel = formatEodStockAvailableLabel(availableStock, language, qty, eodStock, item.item_code);
                              const overStock = isEodStockQtyOverAvailable(qty, availableDisplay);
                              const unitOptions = buildOrderUnitOptions(eodStock?.masterUnits, item.item_code);
                              const unit = pickOrderUnit(unitOptions, orderUnitChoice[item.item_code]);
                              const perMaster = unit?.perMaster || 1;
                              const shownQty = unit ? orderQtyInUnit(qty, perMaster) : qty;
                              const stockCap = enforceEodStockCap ? availableDisplay : null;

                              return (
                                <tr key={item.item_code} className="moduleItemRow">
                                  <td>{item.category || "Unclassified"}</td>
                                  <td>
                                    <strong>
                                      {nameIsCode ? item.item_code : item.item_name}
                                    </strong>
                                    {showMetaLine && (
                                      <div className="moduleCode">
                                        {!nameIsCode ? item.item_code : ""}
                                        {hasSourceBadge ? " • Price Sheet" : ""}
                                        {hasDoNotUseBadge ? " • Do Not Use" : ""}
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <div className="moduleQtyControl">
                                      <button type="button" onClick={() => (unit ? updateQty(item.item_code, stepOrderQtyInUnit(qty, perMaster, -1)) : decreaseQty(item.item_code))}>−</button>
                                      <input
                                        type="number"
                                        min="0"
                                        max={stockCap == null ? undefined : (unit ? orderQtyInUnit(stockCap, perMaster) : stockCap)}
                                        step="1"
                                        value={shownQty || ""}
                                        onChange={(event) => updateQty(item.item_code, unit ? orderQtyToMaster(event.target.value, perMaster) : event.target.value)}
                                      />
                                      <button
                                        type="button"
                                        disabled={stockCap != null && qty >= stockCap}
                                        onClick={() => (unit ? updateQty(item.item_code, stepOrderQtyInUnit(qty, perMaster, 1)) : increaseQty(item.item_code))}
                                      >
                                        +
                                      </button>
                                    </div>
                                    {unit ? (
                                      <select
                                        className="moduleCode"
                                        aria-label={language === "ar" ? "الوحدة" : "Unit"}
                                        value={unit.key}
                                        onChange={(event) => setOrderUnitChoice((current) => ({ ...current, [item.item_code]: event.target.value }))}
                                      >
                                        {unitOptions.map((option) => (
                                          <option key={option.key} value={option.key}>{option.label}</option>
                                        ))}
                                      </select>
                                    ) : null}
                                    {availableLabel ? (
                                      <div className={`moduleCode moduleStockAvailable${overStock ? " moduleStockAvailable--over" : ""}`}>
                                        {availableLabel}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td>{formatMoney(priced.lineValue)}</td>
                                  <td>
                                    {wholesale ? formatMoney(orderRateInUnit(wholesale, perMaster)) : "NOT FOUND"}
                                    {wholesale && unit ? (
                                      <div className="moduleCode">per {unit.label}</div>
                                    ) : null}
                                    {wholesale && qty > 0 && priced.rate !== wholesale ? (
                                      <div className="moduleCode">Net {formatMoney(orderRateInUnit(priced.rate, perMaster))}</div>
                                    ) : null}
                                  </td>
                                  <td>{formatDiscountDetail(cashDiscount, priced.applied.cash, priced.cashDiscountAmount)}</td>
                                  <td>{formatDiscountDetail(priced.valueDiscountRate, priced.applied.value, priced.valueDiscountAmount)}</td>
                                  <td>{formatSchemeDetail(scheme)}</td>
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}
                    {groupedItems.length === 0 && (
                      <tr>
                        <td colSpan={8}>No items found for this filter.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </ExportableTable>
            </section>

            <section className="moduleSection" id="catalogue-order-review">
              <PaymentTypeControl
                paymentType={paymentType}
                onChange={setPaymentType}
                pricingRegion={pricingRegion}
                pricingType={pricingType}
                allowedRegions={allowedPricingRegions}
                onRegionChange={setSelectedPricingRegion}
                language={language}
              />
              <OrderTotalsPanel
                totals={orderTotals}
                language={language}
                actions={(
                  <div className="moduleOrderBar">
                    <div>
                      <span>{orderAuditText(language, "currentOrderAfterVat")}</span>
                      <strong>{formatMoneyAmount(orderTotals.amountInclVat)}</strong>
                    </div>
                    <div className="moduleOrderActions">
                      <button type="button" onClick={handleSaveDraft} disabled={savingOrder || submittingOrder || deletingDraft || downloadingPdf || orderSubmissionBlocked}>
                        {savingOrder && !savingQuotation ? orderAuditText(language, "saving") : draftOrderId ? orderAuditText(language, "updateDraft") : orderAuditText(language, "saveDraft")}
                      </button>
                      {canSaveQuotation ? (
                        <button
                          type="button"
                          onClick={handleSaveQuotation}
                          disabled={savingOrder || submittingOrder || deletingDraft || downloadingPdf}
                        >
                          {savingQuotation
                            ? (language === "ar" ? "جارٍ الحفظ..." : "Saving...")
                            : (language === "ar" ? "حفظ كعرض سعر" : "Save as Quotation")}
                        </button>
                      ) : null}
                      {canDeleteDraft ? (
                        <HoldToConfirmButton
                          className="moduleDangerButton"
                          onConfirm={handleDeleteDraft}
                          disabled={savingOrder || submittingOrder || deletingDraft || downloadingPdf}
                          language={language}
                        >
                          {deletingDraft
                            ? (language === "ar" ? "جارٍ الحذف..." : "Deleting...")
                            : (language === "ar" ? "حذف المسودة" : "Delete Draft")}
                        </HoldToConfirmButton>
                      ) : null}
                      <ProgressSubmitButton
                        onClick={handleSubmitOrder}
                        disabled={savingOrder || submittingOrder || deletingDraft || downloadingPdf || orderSubmissionBlocked || Boolean(staleOrderBlock?.blocked)}
                        pending={submittingOrder || orderSubmitPhase === "pending"}
                        success={orderSubmitPhase === "success"}
                        queued={orderSubmitPhase === "queued"}
                        idleLabel={language === "ar" ? "إرسال الطلب" : "Submit Order"}
                        successLabel={language === "ar" ? "تم تقديم الطلب ✓" : "Order placed ✓"}
                        queuedLabel={language === "ar" ? "تم الحفظ، ستتم المزامنة" : "Saved, will sync"}
                        language={language}
                      />
                    </div>
                  </div>
                )}
                remark={(
                  <>
                    <StaleCustomerBlockPanel
                      staleOrderBlock={staleOrderBlock}
                      language={language}
                      loading={staleOrderBlockLoading}
                      onRefresh={refreshStaleOrderBlock}
                    />
                    <div
                      className="moduleHint"
                      style={{
                        marginTop: "10px",
                        fontWeight: 700,
                        color: (creditApproval.required || orderSubmissionBlocked) ? "#9b1c1c" : undefined,
                      }}
                    >
                      {creditApproval.remark}
                      {orderBlockedMessage ? ` · ${orderBlockedMessage}` : ""}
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
                  </>
                )}
              />
            </section>

            {!loadingCustomerHistory && analytics && (
              <TransactionHistory
                transactions={transactions}
                showTransactions={showTransactions}
                setShowTransactions={setShowTransactions}
                analytics={analytics}
                language={language}
              />
            )}

            {lastSavedOrder && (
              <section className="moduleSection moduleReviewSection">
                <div className="moduleSectionHeader">
                  <h2>Saved {lastSavedKind} Review</h2>
                  <span>{lastSavedOrder.statusLabel}</span>
                </div>

                <div className="moduleReviewMeta">
                  <div>
                    <span>{lastSavedKind} Number</span>
                    <strong>#{formatSalesOrderNumberForDisplay(lastSavedOrder) || "—"}</strong>
                  </div>
                  <div>
                    <span>Customer</span>
                    <strong>{lastSavedOrder.customerCode} - {lastSavedOrder.customerName}</strong>
                  </div>
                  <div>
                    <span>Saved At</span>
                    <strong>{formatKsaDateTime(lastSavedOrder.savedAtIso)}</strong>
                  </div>
                  <div>
                    <span>Amount without VAT</span>
                    <strong>{formatMoneyAmount(lastSavedOrder.totals?.amountExclVat ?? lastSavedOrder.grandTotal)}</strong>
                  </div>
                  <div>
                    <span>Amount after VAT</span>
                    <strong>{formatMoneyAmount(lastSavedOrder.totals?.amountInclVat ?? lastSavedOrder.grandTotal * 1.15)}</strong>
                  </div>
                  <div>
                    <span>Payment</span>
                    <strong>{String(lastSavedOrder.paymentType || "credit").toUpperCase()}</strong>
                  </div>
                  <div>
                    <span>Region</span>
                    <strong>{pricingRegionLabel(lastSavedOrder.pricingRegion)}</strong>
                  </div>
                </div>

                {lastSavedOrder.totals ? <OrderTotalsPanel totals={lastSavedOrder.totals} language={language} /> : null}

                {lastSavedOrder.creditApprovalRemark ? (
                  <div
                    className="moduleHint"
                    style={{
                      marginTop: "10px",
                      fontWeight: 700,
                      color: /approval required/i.test(lastSavedOrder.creditApprovalRemark) ? "#9b1c1c" : undefined,
                    }}
                  >
                    {lastSavedOrder.creditApprovalRemark}
                  </div>
                ) : null}

                <ExportableTable filename="saved-order-lines" sheetName="Saved Order" className="moduleTableWrap">
                  <table className="moduleTable">
                    <thead>
                      <tr>
                        <th>Item Code</th>
                        <th>Item Name</th>
                        <th>Qty</th>
                        <th>Rate</th>
                        <th>Cash Discount</th>
                        <th>Value Discount</th>
                        <th>Scheme</th>
                        <th>Without VAT</th>
                        <th>{formatOrderVatLabel(lastSavedOrder.totals || {}, { language })}</th>
                        <th>After VAT</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lastSavedOrder.lines.map((line) => (
                        <tr key={`${lastSavedOrder.orderId}-${line.item_code}`}>
                          <td>{line.item_code}</td>
                          <td>{line.item_name}</td>
                          <td>{line.quantity}</td>
                          <td>{formatMoney(line.rate)}</td>
                          <td>{formatDiscountDetail(line.cashDiscount, line.cashApplied, line.cashDiscountAmount)}</td>
                          <td>{formatDiscountDetail(line.valueDiscount, line.valueApplied, line.valueDiscountAmount)}</td>
                          <td>{line.schemeDetail || formatSchemeDetail({ schemeAmount: line.schemeDiscountAmount })}</td>
                          <td>{formatMoneyAmount(line.lineValue || line.lineTotal)}</td>
                          <td>{formatMoneyAmount(line.vatAmount)}</td>
                          <td>{formatMoneyAmount(line.lineTotalInclVat)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ExportableTable>

                <div className="moduleReviewActions">
                  <button
                    type="button"
                    className="modulePrimaryButton"
                    disabled={downloadingPdf || !lastSavedOrder}
                    onClick={() => {
                      void presentOrderWhatsappShare(lastSavedOrder, {
                        savedMessage: language === "ar"
                          ? `PDF ${lastSavedIsQuotation ? "لعرض السعر" : "للطلب"} #${formatSalesOrderNumberForDisplay(lastSavedOrder) || "—"} جاهز للمشاركة.`
                          : `${lastSavedKind} #${formatSalesOrderNumberForDisplay(lastSavedOrder) || "—"} PDF is ready to share.`,
                      });
                    }}
                  >
                    {downloadingPdf ? "Preparing PDF..." : "Share PDF on WhatsApp"}
                  </button>
                  <a className="moduleShareLink" href={emailShareUrl}>Share {lastSavedKind.toLowerCase()} details via Email</a>
                </div>

                <p className="moduleReviewNote">
                  After save or submit, the app opens WhatsApp sharing with the {lastSavedKind.toLowerCase()} PDF attached, same as collection visits.
                </p>
              </section>
            )}
          </>
        )}

      </div>
    </main>
    </MorningAttendanceGate>
  );
}
