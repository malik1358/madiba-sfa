import { monthName, numberFormat, trendClass } from '../lib/format';
import ExportableTable from '../../../components/ExportableTable';
import { orderAuditText } from '../../../lib/orderAuditCopy';

export default function MonthlyPerformance({ analytics, language = "en" }) {
  const t = (key) => orderAuditText(language, key);
  return (
    <section className="auditSection">
      <h3>{t("monthlyPerformance")}</h3>
      <ExportableTable filename="customer-monthly-performance" sheetName="Monthly" className="auditTableScroll">
        <table className="auditMatrix auditPerformanceMatrix">
          <thead>
            <tr className="auditYearRow">
              <th rowSpan="2">{t("metric")}</th>
              {analytics.yearGroups.map((group) => (
                <th key={group.year} colSpan={group.months.length} className="auditYearHeader">
                  {group.year}
                </th>
              ))}
              <th rowSpan="2" className="auditTotalHeader">{t("total")}</th>
            </tr>
            <tr className="auditMonthRow">
              {analytics.months.map((month) => (
                <th key={month}>{monthName(month)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>{t("sales")}</th>
              {analytics.monthlySummary.map((month, index) => {
                const previous = index > 0 ? analytics.monthlySummary[index - 1].sales : 0;
                return (
                  <td key={month.month} className={trendClass(month.sales, previous, index > 0)}>
                    {numberFormat(month.sales)}
                  </td>
                );
              })}
              <td className="auditMatrixTotal">{numberFormat(analytics.monthlySummary.reduce((total, month) => total + month.sales, 0))}</td>
            </tr>
            <tr>
              <th>{language === "ar" ? "الإيصالات" : "Receipts"}</th>
              {analytics.monthlySummary.map((month, index) => {
                const previous = index > 0 ? Number(analytics.monthlySummary[index - 1].receipts || 0) : 0;
                const value = Number(month.receipts || 0);
                return (
                  <td key={month.month} className={trendClass(value, previous, index > 0)}>
                    {numberFormat(value)}
                  </td>
                );
              })}
              <td className="auditMatrixTotal">
                {numberFormat(
                  analytics.receiptTotal
                  ?? analytics.monthlySummary.reduce((total, month) => total + Number(month.receipts || 0), 0),
                )}
              </td>
            </tr>
            <tr>
              <th>{t("skusSold")}</th>
              {analytics.monthlySummary.map((month, index) => {
                const previous = index > 0 ? analytics.monthlySummary[index - 1].skuCount : 0;
                return (
                  <td key={month.month} className={trendClass(month.skuCount, previous, index > 0)}>
                    {month.skuCount}
                  </td>
                );
              })}
              <td className="auditMatrixTotal">{analytics.itemCount}</td>
            </tr>
          </tbody>
        </table>
      </ExportableTable>
    </section>
  );
}
