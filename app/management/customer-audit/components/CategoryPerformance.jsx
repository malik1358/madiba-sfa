import { Fragment } from 'react';
import { monthName, numberFormat, trendClass } from '../lib/format';
import { isDoNotUseItem } from '../lib/helpers';
import ExportableTable from '../../../components/ExportableTable';
import { formatSchemeDetail, lookupSchemeApplication } from '../../../lib/orderSchemes';
import { formatAppliedDiscount, getPricedOrderLine, lookupDiscountRate, lookupValueDiscountSlabs, previewValueDiscountRate } from '../../../lib/regionalPricing';
import { formatItemQtyMasterDisplay } from '../../../lib/masterUnitQty.js';
import { countryEodStockDisplayQty } from '../../../lib/eodStock.js';

export default function CategoryPerformance({ analytics, itemCatalog = [], expandedCategories, toggleCategory, orderQuantities, decreaseOrderQty, increaseOrderQty, changeOrderQty, priceList, cashDiscountMap = {}, valueDiscountMap = {}, paymentType = 'credit', schemeApplications = {}, eodStock = null, enforceEodStockCap = true, language = "en" }) {
  const catalogByCode = new Map(
    itemCatalog.map((item) => [String(item.item_code || '').trim().toUpperCase(), item])
  );

  return (
    <section className="auditSection">
      <div className="auditCategoryTitle">
        <span>{language === "ar" ? "أداء الفئات حسب الشهر" : "Category Performance by Month"}</span>
        <small>{language === "ar" ? "اضغط فئة لعرض الأصناف وإنشاء طلب." : "Tap a category to view items and place an order."}</small>
      </div>
      <ExportableTable filename="customer-category-performance" sheetName="Categories" className="auditTableScroll">
        <table className="auditMatrix auditCategoryMatrixV3">
          <thead>
            <tr className="auditYearRow">
              <th rowSpan="2" className="auditCategoryHeader">{language === "ar" ? "الفئة" : "Category"}</th>
              <th rowSpan="2" className="auditCategoryMetricHeader">{language === "ar" ? "المؤشر" : "Metric"}</th>
              {analytics.yearGroups.map((group) => (
                <th key={group.year} colSpan={group.months.length} className="auditYearHeader">{group.year}</th>
              ))}
              <th rowSpan="2" className="auditTotalHeader">Total</th>
            </tr>
            <tr className="auditMonthRow">
              {analytics.months.map((month) => (
                <th key={month}>{monthName(month)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {analytics.categories.map((category) => {
              const isExpanded = Boolean(expandedCategories[category.category]);

              return (
                <Fragment key={category.category}>
                  <tr className="auditCategorySalesRow">
                    <th rowSpan="2" className="auditMergedCategory auditClickableCategory" onClick={() => toggleCategory(category.category)}>
                      <button type="button" className="auditCategoryToggle" onClick={(e) => {
                        e.stopPropagation();
                        toggleCategory(category.category);
                      }}>
                        <span className="auditCategoryArrow">{isExpanded ? '▼' : '▶'}</span>
                        <span>{category.category}</span>
                      </button>
                    </th>
                    <th className="auditCategoryMetric">Sales</th>
                    {analytics.months.map((month, index) => {
                      const current = category.months[month]?.sales || 0;
                      const previous = index > 0 ? category.months[analytics.months[index - 1]]?.sales || 0 : 0;
                      return (
                        <td key={month} className={trendClass(current, previous, index > 0)}>
                          {current ? numberFormat(current) : '—'}
                        </td>
                      );
                    })}
                    <td className="auditMatrixTotal">{numberFormat(category.totalSales)}</td>
                  </tr>

                  <tr className="auditCategorySkuRow">
                    <th className="auditCategoryMetric">SKUs Sold</th>
                    {analytics.months.map((month, index) => {
                      const current = category.months[month]?.skuCount || 0;
                      const previous = index > 0 ? category.months[analytics.months[index - 1]]?.skuCount || 0 : 0;
                      return (
                        <td key={month} className={trendClass(current, previous, index > 0)}>
                          {current || '—'}
                        </td>
                      );
                    })}
                    <td className="auditMatrixTotal">{category.totalSkuCount}</td>
                  </tr>

                  {isExpanded && (
                    <tr className="auditExpandedItemsRow">
                      <td colSpan={analytics.months.length + 3} className="auditExpandedItemsCell">
                        <div className="auditExpandedCategory">
                          <div className="auditExpandedCategoryHeader">
                            <div>
                              <strong>{category.category}</strong>
                              <span>{category.items.length} items</span>
                            </div>
                            <button type="button" className="auditCollapseButton" onClick={() => toggleCategory(category.category)}>
                              Close
                            </button>
                          </div>

                          {category.items.length === 0 ? (
                            <div className="auditEmpty">No items found in this category.</div>
                          ) : (
                            <ExportableTable filename={`customer-category-items-${category.category}`} sheetName="Items" className="auditItemTableScroll">
                              <table className="auditItemMatrix">
                                <thead>
                                  <tr className="auditItemYearRow">
                                    <th rowSpan="2" className="auditItemNameHeader">Item</th>
                                    <th rowSpan="2" className="auditItemMetricHeader">Metric</th>
                                    {analytics.yearGroups.map((group) => (
                                      <th key={group.year} colSpan={group.months.length}>{group.year}</th>
                                    ))}
                                    <th rowSpan="2" className="auditItemTotalHeader">Total</th>
                                    <th rowSpan="2" className="auditRateHeader">Rate</th>
                                    <th rowSpan="2" className="auditRateHeader">Cash Disc</th>
                                    <th rowSpan="2" className="auditRateHeader">Value Disc</th>
                                    <th rowSpan="2" className="auditOrderQtyHeader">Order Qty</th>
                                  </tr>
                                  <tr className="auditItemMonthRow">
                                    {analytics.months.map((month) => (
                                      <th key={month}>{monthName(month)}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {category.items.map((item) => {
                                    const orderQty = Number(orderQuantities[item.item_code] || 0);
                                    const itemCode = String(item.item_code || '').trim().toUpperCase();
                                    const wholesale = Number(priceList[itemCode] || 0);
                                    const cashDiscount = lookupDiscountRate(cashDiscountMap, item.item_code);
                                    const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, item.item_code);
                                    const scheme = lookupSchemeApplication(schemeApplications, item.item_code);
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
                                    const catalogItem = catalogByCode.get(String(item.item_code || '').trim().toUpperCase());
                                    const currentName = String(catalogItem?.item_name || '').trim();
                                    const hasCurrentReplacement = Boolean(currentName) && !isDoNotUseItem(currentName);
                                    const displayName = hasCurrentReplacement ? currentName : item.item_name;
                                    const isNotOrderable = isDoNotUseItem(displayName);
                                    const availableDisplay = countryEodStockDisplayQty(eodStock, item.item_code);
                                    const stockCap = enforceEodStockCap ? availableDisplay : null;
                                    return (
                                      <Fragment key={item.item_key}>
                                        <tr className="auditItemValueRow">
                                          <th rowSpan="2" className="auditItemNameCell">
                                            <div className="auditItemCode">{item.item_code}</div>
                                            <div className="auditItemName">{displayName}</div>
                                            {item.abc_class && <div className="auditItemABC">{item.abc_class}</div>}
                                            {isNotOrderable && <div className="auditItemABC">Do Not Use</div>}
                                          </th>
                                          <th className="auditItemMetricCell">Value</th>
                                          {analytics.months.map((month, index) => {
                                            const current = item.months[month]?.value || 0;
                                            const previous = index > 0 ? item.months[analytics.months[index - 1]]?.value || 0 : 0;
                                            return (
                                              <td key={month} className={trendClass(current, previous, index > 0)}>
                                                {current ? numberFormat(current) : '—'}
                                              </td>
                                            );
                                          })}
                                          <td className="auditItemTotal">{numberFormat(item.total_value)}</td>
                                          <td rowSpan="2" className="auditRateCell">
                                            <span>
                                                {wholesale ? Number(wholesale).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}
                                            </span>
                                            {wholesale && orderQty > 0 && priced.rate !== wholesale ? (
                                              <div className="auditItemABC">Net {Number(priced.rate).toLocaleString('en-US', { maximumFractionDigits: 2 })}</div>
                                            ) : null}
                                            {priced.applied.scheme ? (
                                              <div className="auditItemABC">{formatSchemeDetail(scheme)}</div>
                                            ) : null}
                                          </td>
                                          <td rowSpan="2" className="auditRateCell">{formatAppliedDiscount(cashDiscount, priced.applied.cash)}</td>
                                          <td rowSpan="2" className="auditRateCell">{formatAppliedDiscount(priced.applied.value ? priced.valueDiscountRate : previewValueDiscountRate(valueSlabs), priced.applied.value)}</td>
                                          <td rowSpan="2" className={isNotOrderable ? "auditOrderQtyCell auditCategoryNoOrder" : "auditOrderQtyCell"}>
                                            {isNotOrderable ? (
                                              <span>Not orderable</span>
                                            ) : (
                                              <div className="auditQtyControl">
                                                <button type="button" className="auditQtyButton" onClick={() => decreaseOrderQty(item.item_code)}>−</button>
                                                <input type="number" min="0" max={stockCap == null ? undefined : stockCap} step="1" inputMode="numeric" value={orderQty || ''} placeholder="0" onChange={(e) => changeOrderQty(item.item_code, e.target.value)} />
                                                <button type="button" className="auditQtyButton" disabled={stockCap != null && orderQty >= stockCap} onClick={() => increaseOrderQty(item.item_code)}>+</button>
                                              </div>
                                            )}
                                          </td>
                                        </tr>
                                        <tr className="auditItemQtyRow">
                                          <th className="auditItemMetricCell">Qty</th>
                                          {analytics.months.map((month, index) => {
                                            const current = item.months[month]?.quantity || 0;
                                            const previous = index > 0 ? item.months[analytics.months[index - 1]]?.quantity || 0 : 0;
                                            return (
                                              <td key={month} className={trendClass(current, previous, index > 0)}>
                                                {current ? formatItemQtyMasterDisplay(current, item.item_code, eodStock?.masterUnits) : '—'}
                                              </td>
                                            );
                                          })}
                                          <td className="auditItemTotal">{formatItemQtyMasterDisplay(item.total_quantity, item.item_code, eodStock?.masterUnits)}</td>
                                        </tr>
                                      </Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </ExportableTable>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </ExportableTable>
    </section>
  );
}
