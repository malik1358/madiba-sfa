import { shortDate } from '../lib/format';
import { customerMasterDedupeKey } from '../../../lib/customerMasterQuery';
import { resolveCustomerMasterExportFields } from '../../../lib/customerCode';
import { resolveCustomerAuditSalesmanFilter } from '../lib/helpers';
import MultiSelectDropdown from '../../../components/MultiSelectDropdown';
import ExpandableSearch from '../../../components/ExpandableSearch';
import { orderAuditText } from '../../../lib/orderAuditCopy';

export default function CustomerList({ customers, selectedSalesman, setSelectedSalesman, search, setSearch, salesmen, openCustomer, searching = false, language = "en" }) {
  const salesmanValue = resolveCustomerAuditSalesmanFilter(selectedSalesman, salesmen);
  const t = (key) => orderAuditText(language, key);

  return (
    <>
      <div className="auditFilters">
        <div className="auditFilterField">
          <label>{t("salesman")}</label>
          <MultiSelectDropdown
            label={t("salesman")}
            allLabel={t("allSalesmen")}
            options={salesmen}
            selected={salesmanValue}
            onChange={setSelectedSalesman}
          />
        </div>
        <div className="auditFilterField auditSearchField">
          <label>{t("searchCustomer")}</label>
          <ExpandableSearch
            inputClassName=""
            type="search"
            value={search}
            placeholder={t("searchCustomerPlaceholder")}
            onChange={(e) => setSearch(e.target.value)}
            language={language}
          />
        </div>
      </div>

      <div className="auditCustomerCount">
        {search.trim().length < 2
          ? t("searchCustomerHint")
          : searching
            ? t("searching")
            : <><strong>{customers.length}</strong> {t("matches")}</>}
      </div>

      <div className="auditCustomerList">
        {customers.map((customer) => {
          const display = resolveCustomerMasterExportFields(customer);
          const rowKey = customerMasterDedupeKey(customer) || display.customer_code || customer.customer_code;

          return (
          <button type="button" className="auditCustomerCard" key={rowKey} onClick={() => openCustomer({
            ...customer,
            // Keep the master customer_code for history lookup candidate expansion.
            // Only fill gaps from the display parser; never replace a real master code
            // with an empty parsed code when the stored value is a dirty name-as-code.
            customer_code: customer.customer_code || display.customer_code,
            customer_name: display.customer_name || customer.customer_name || customer.customer_code,
          })}>
            <div className="auditCustomerCode">{display.customer_code || customer.customer_code}</div>
            <div className="auditCustomerMain">
              <strong>{display.customer_name || customer.customer_name}</strong>
              <span>{customer.current_salesman_code || t("noSalesman")}</span>
              <small>{t("lastTransaction")}: {shortDate(customer.latest_transaction_date)}</small>
            </div>
            <div className="auditCustomerArrow">›</div>
          </button>
          );
        })}
      </div>

      {search.trim().length >= 2 && !searching && customers.length === 0 && (
        <div className="auditEmpty">{t("noCustomerMatches")}</div>
      )}
    </>
  );
}
