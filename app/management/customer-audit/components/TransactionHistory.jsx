import { numberFormat, shortDate } from '../lib/format';
import ExportableTable from '../../../components/ExportableTable';
import { formatItemQtyMasterDisplay } from '../../../lib/masterUnitQty.js';
import { orderAuditText } from '../../../lib/orderAuditCopy';

export default function TransactionHistory({ transactions, analytics, eodStock = null, language = "en" }) {
  const t = (key) => orderAuditText(language, key);
  return (
    <section className="auditSection">
      <div className="auditTransactionHeader">
        <div>
          <h3>{t("transactionHistory")}</h3>
          <p className="auditSectionNote">{t("transactionHistoryHint")}</p>
        </div>
        <span className="auditTransactionCount">{analytics.transactionCount} {t("transactions")}</span>
      </div>

      <ExportableTable filename="customer-transaction-history" sheetName="Transactions" className="auditTableScroll">
        <table className="auditTransactionTable">
          <thead>
            <tr>
              <th>{t("date")}</th>
              <th>{t("voucher")}</th>
              <th>{t("itemCode")}</th>
              <th>{t("item")}</th>
              <th>{t("category")}</th>
              <th>{t("qty")}</th>
              <th>{t("sales")}</th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((row) => (
              <tr key={row.id}>
                <td>{shortDate(row.transaction_date)}</td>
                <td>{row.voucher_number || row.reference || '—'}</td>
                <td>{row.item_code || '—'}</td>
                <td>{row.item_name || '—'}</td>
                <td>{row.category || 'Unclassified'}</td>
                <td className={`auditNumberCell ${Number(row.quantity) < 0 ? 'auditNegativeValue' : ''}`}>{formatItemQtyMasterDisplay(row.quantity, row.item_code, eodStock?.masterUnits)}</td>
                <td className={`auditNumberCell ${Number(row.sales_amount) < 0 ? 'auditNegativeValue' : ''}`}>{numberFormat(row.sales_amount)}</td>
              </tr>
            ))}
            {transactions.length === 0 && (
              <tr>
                <td colSpan={7}>{t("noTransactions")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </ExportableTable>
    </section>
  );
}
