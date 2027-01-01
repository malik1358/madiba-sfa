"use client";

import { Fragment, useDeferredValue, useMemo, useState } from "react";
import { getPrice, normalizeCode } from "../lib/helpers";
import { buildOrderCatalog } from "../lib/orderHelpers";
import { formatSchemeDetail, lookupSchemeApplication } from "../../../lib/orderSchemes";
import ExpandableSearch from "../../../components/ExpandableSearch";
import { formatAppliedDiscount, getPricedOrderLine, lookupDiscountRate, lookupValueDiscountSlabs, previewValueDiscountRate } from "../../../lib/regionalPricing";
import {
  countryEodStockDisplayQty,
  countryEodStockQty,
  formatEodStockAvailableLabel,
  isEodStockQtyOverAvailable,
} from "../../../lib/eodStock.js";
import ExportableTable from "../../../components/ExportableTable";
import MultiSelectDropdown from "../../../components/MultiSelectDropdown";
import { multiSelectMatches } from "../../../lib/multiSelect";
import { normalizeCategoryName } from "../../../lib/categoryIdentity.js";

function normalizedText(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeCategoryLabel(value) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (!text) return "Unclassified";

  const titled = text
    .split(" ")
    .map((word) => (word.toUpperCase() === "POS"
      ? "POS"
      : `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`))
    .join(" ");
  return normalizeCategoryName(titled);
}

export default function FullItemList({
  itemCatalog,
  priceSheetItems,
  orderQuantities,
  decreaseOrderQty,
  increaseOrderQty,
  changeOrderQty,
  priceList,
  cashDiscountMap = {},
  valueDiscountMap = {},
  paymentType = "credit",
  schemeApplications = {},
  eodStock = null,
  enforceEodStockCap = true,
  pricingRegion = "riyadh",
  language = "en",
}) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState([]);
  const [expandedCategories, setExpandedCategories] = useState({});
  const deferredSearch = useDeferredValue(search);
  const query = normalizedText(deferredSearch);

  const catalog = useMemo(
    () => buildOrderCatalog(itemCatalog, priceSheetItems, priceList),
    [itemCatalog, priceSheetItems, priceList]
  );

  const categories = useMemo(
    () => ["ALL", ...new Set(catalog.map((item) => normalizeCategoryLabel(item.category)))],
    [catalog]
  );

  const groups = useMemo(() => {
    const grouped = new Map();
    catalog.forEach((item) => {
      const category = normalizeCategoryLabel(item.category);
      if (!multiSelectMatches(categoryFilter, category)) return;
      if (query && ![item.item_code, item.item_name, item.category].some((value) => normalizedText(value).includes(query))) return;

      const items = grouped.get(category) || [];
      items.push(item);
      grouped.set(category, items);
    });
    return Array.from(grouped.entries())
      .map(([category, items]) => ({ category, items }))
      .sort((left, right) => left.category.localeCompare(right.category));
  }, [catalog, categoryFilter, query]);

  return (
    <section className="auditSection">
      <div className="auditQuickOrderHeading">
        <div>
          <h3>{language === "ar" ? "قائمة الأصناف كاملة" : "Full Item List"}</h3>
          <p>{language === "ar" ? "ابحث في الكتالوج الكامل وأضف أي صنف متاح إلى هذا الطلب." : "Search the full catalog and add any available item to this order."}</p>
        </div>
        <span className="auditQuickOrderCount">{catalog.length} catalog items</span>
      </div>

      <div className="moduleFilterRow">
        <ExpandableSearch inputClassName="moduleInput" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={language === "ar" ? "ابحث برمز الصنف أو الاسم أو الفئة" : "Search item name, code, or category"} aria-label="Search full item list" language={language} />
        <MultiSelectDropdown
          label={language === "ar" ? "الفئة" : "Category"}
          allLabel={language === "ar" ? "كل الفئات" : "All categories"}
          language={language}
          options={categories.filter((category) => category !== "ALL")}
          selected={categoryFilter}
          onChange={setCategoryFilter}
        />
      </div>

      <ExportableTable filename="customer-full-item-list" sheetName="Items" className="auditTableScroll" style={{ marginTop: "10px" }}>
        <table className="moduleTable moduleOrderTable auditFullItemListTable">
          <thead>
            <tr>
              <th>{language === "ar" ? "الفئة" : "Category"}</th>
              <th>{language === "ar" ? "الصنف" : "Item"}</th>
              <th>{language === "ar" ? "الكمية" : "Qty"}</th>
              <th>{language === "ar" ? "الإجمالي" : "Total"}</th>
              <th>{language === "ar" ? "السعر" : "Price"}</th>
              <th>{language === "ar" ? "خصم نقدي" : "Cash Discount"}</th>
              <th>{language === "ar" ? "خصم القيمة" : "Value Discount"}</th>
              <th>{language === "ar" ? "العرض" : "Scheme"}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const isExpanded = Boolean(expandedCategories[group.category]);
              return (
                <Fragment key={group.category}>
                  <tr className="moduleCategoryRow">
                    <td colSpan={8}>
                      <button type="button" className="moduleCategoryToggle" onClick={() => setExpandedCategories((current) => ({ ...current, [group.category]: !current[group.category] }))} aria-expanded={isExpanded}>
                        <span className="moduleCategorySymbol">{isExpanded ? "−" : "+"}</span><strong>{group.category}</strong><small>{group.items.length} items</small>
                      </button>
                    </td>
                  </tr>
                  {isExpanded && group.items.map((item) => {
                    const code = String(item.item_code || "").trim();
                    const orderQty = Number(orderQuantities[code] || 0);
                    const wholesale = getPrice(priceList, code);
                    const cashDiscount = lookupDiscountRate(cashDiscountMap, code);
                    const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, code);
                    const scheme = lookupSchemeApplication(schemeApplications, code);
                    const priced = getPricedOrderLine({
                      wholesaleRate: wholesale,
                      quantity: orderQty,
                      paymentType,
                      cashDiscountRate: cashDiscount,
                      valueDiscountRate: valueSlabs,
                      schemeUnitDiscount: scheme.unitDiscount,
                      schemeDiscountedQty: scheme.discountedQty,
                      excludeCashDiscount: scheme.excludeCashDiscount === true,
                    });
                    const nameIsCode = normalizeCode(item.item_name) === normalizeCode(code);
                    const availableStock = countryEodStockQty(eodStock, code);
                    const availableDisplay = countryEodStockDisplayQty(eodStock, code);
                    const availableLabel = formatEodStockAvailableLabel(availableStock, language, orderQty, eodStock, code);
                    const overStock = isEodStockQtyOverAvailable(orderQty, availableDisplay);
                    const stockCap = enforceEodStockCap ? availableDisplay : null;
                    return (
                      <tr key={code} className="moduleItemRow">
                        <td>{group.category}</td>
                        <td><strong>{nameIsCode ? code : item.item_name}</strong>{!nameIsCode && <div className="moduleCode">{code}</div>}</td>
                        <td>
                          <div className="moduleQtyControl">
                            <button type="button" onClick={() => decreaseOrderQty(code)}>−</button>
                            <input type="number" min="0" max={stockCap == null ? undefined : stockCap} step="1" inputMode="numeric" value={orderQty || ""} placeholder="0" onChange={(event) => changeOrderQty(code, event.target.value)} />
                            <button type="button" disabled={stockCap != null && orderQty >= stockCap} onClick={() => increaseOrderQty(code)}>+</button>
                          </div>
                          {availableLabel ? (
                            <div className={`moduleCode moduleStockAvailable${overStock ? " moduleStockAvailable--over" : ""}`}>
                              {availableLabel}
                            </div>
                          ) : null}
                        </td>
                        <td>{Number(priced.lineValue || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                        <td>
                          {wholesale ? Number(wholesale).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "NOT FOUND"}
                          {wholesale && orderQty > 0 && priced.rate !== wholesale ? (
                            <div className="moduleCode">Net {Number(priced.rate).toLocaleString("en-US", { maximumFractionDigits: 2 })}</div>
                          ) : null}
                        </td>
                        <td>{formatAppliedDiscount(cashDiscount, priced.applied.cash)}</td>
                        <td>{formatAppliedDiscount(priced.applied.value ? priced.valueDiscountRate : previewValueDiscountRate(valueSlabs), priced.applied.value)}</td>
                        <td>{formatSchemeDetail(scheme)}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
            {groups.length === 0 && (
              <tr><td colSpan={8}>{language === "ar" ? "لا توجد أصناف مطابقة لهذا البحث." : "No catalog items match this search."}</td></tr>
            )}
          </tbody>
        </table>
      </ExportableTable>
    </section>
  );
}
