import { shortDate } from '../lib/format';
import { customerMasterDedupeKey } from '../../../lib/customerMasterQuery';
import { resolveCustomerMasterExportFields } from '../../../lib/customerCode';
import { resolveCustomerAuditSalesmanFilter } from '../lib/helpers';
import MultiSelectDropdown from '../../../components/MultiSelectDropdown';
import ExpandableSearch from '../../../components/ExpandableSearch';

export default function CustomerList({ customers, selectedSalesman, setSelectedSalesman, search, setSearch, salesmen, openCustomer, searching = false }) {
  const salesmanValue = resolveCustomerAuditSalesmanFilter(selectedSalesman, salesmen);

  return (
    <>
      <div className="auditFilters">
        <div className="auditFilterField">
          <label>Salesman</label>
          <MultiSelectDropdown
            label="Salesman"
            allLabel="All Salesmen"
            options={salesmen}
            selected={salesmanValue}
            onChange={setSelectedSalesman}
          />
        </div>
        <div className="auditFilterField auditSearchField">
          <label>Search Customer</label>
          <ExpandableSearch
            inputClassName=""
            type="search"
            value={search}
            placeholder="Name, code, phone, or area..."
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="auditCustomerCount">
        {search.trim().length < 2
          ? "Search a customer name, code, phone, or area. Details load after you choose one."
          : searching
            ? "Searching..."
            : <><strong>{customers.length}</strong> matches</>}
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
              <span>{customer.current_salesman_code || 'No salesman'}</span>
              <small>Last transaction: {shortDate(customer.latest_transaction_date)}</small>
            </div>
            <div className="auditCustomerArrow">›</div>
          </button>
          );
        })}
      </div>

      {search.trim().length >= 2 && !searching && customers.length === 0 && (
        <div className="auditEmpty">No customers match the current filters.</div>
      )}
    </>
  );
}
