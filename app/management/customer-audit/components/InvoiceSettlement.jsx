"use client";

import { useState } from "react";
import ExportableTable from "../../../components/ExportableTable";
import { HISTORIC_PERFORMANCE_PERIOD_LABEL, HISTORIC_PERFORMANCE_SHORT_LABEL } from "../../../lib/paymentBehavior.js";
import {
  formatSettlementInvoiceDays,
  formatSettlementOpenDelta,
  isSettlementOpenDeltaDust,
  isTallyOnlySettlementInvoice,
  isTallyOnlyStatus,
  settlementInvoiceStatusLabel,
  settlementTransactionDelta,
} from "../../../lib/settlementOpenDelta.js";

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function statusClass(status) {
  if (status === "Paid") return "paymentSettleStatus paymentSettleStatus--paid";
  if (status === "Partial") return "paymentSettleStatus paymentSettleStatus--partial";
  if (status === "Reversed" || isTallyOnlyStatus(status)) return "paymentSettleStatus paymentSettleStatus--reversed";
  if (status === "Matched" || status === "Applied") {
    return "paymentSettleStatus paymentSettleStatus--paid";
  }
  if (status === "Credit" || status === "Sales Return" || status === "Credit Note") {
    return "paymentSettleStatus paymentSettleStatus--credit";
  }
  return "paymentSettleStatus paymentSettleStatus--open";
}

function formatDelta(value) {
  return formatSettlementOpenDelta(value);
}

function deltaClass(value) {
  if (isSettlementOpenDeltaDust(value)) return "";
  return Number(value || 0) > 0 ? "moduleBiMonthCell--up" : "moduleBiMonthCell--down";
}

function InvoiceSettlementRow({ invoice, open, onToggle }) {
  const receiptCount = Array.isArray(invoice.settlements) ? invoice.settlements.length : 0;
  const creditCount = Array.isArray(invoice.credit_notes) ? invoice.credit_notes.length : 0;
  const purchaseCount = Array.isArray(invoice.purchase_settlements) ? invoice.purchase_settlements.length : 0;
  const detailCount = receiptCount + creditCount + purchaseCount;
  const tallyOnly = isTallyOnlySettlementInvoice(invoice);
  const statusLabel = settlementInvoiceStatusLabel(invoice);
  const machineOpen = Number(invoice.remaining || 0);
  const tallyOpen = invoice.outstanding_pending == null ? null : Number(invoice.outstanding_pending || 0);
  const openDelta = settlementTransactionDelta(invoice);

  return (
    <>
      <tr>
        <td>{invoice.invoice_date || "—"}</td>
        <td>{invoice.voucher_number || "—"}</td>
        <td>{tallyOnly ? "—" : formatMoney(invoice.amount_excl_vat)}</td>
        <td>{tallyOnly ? "—" : formatMoney(invoice.amount_incl_vat)}</td>
        <td>{tallyOnly ? "—" : formatMoney(invoice.paid_amount)}</td>
        <td>{formatMoney(machineOpen)}</td>
        <td>{tallyOpen == null ? "—" : formatMoney(tallyOpen)}</td>
        <td className={openDelta == null ? "" : deltaClass(openDelta)}>
          {openDelta == null ? "—" : formatDelta(openDelta)}
        </td>
        <td><span className={statusClass(statusLabel)}>{statusLabel}</span></td>
        <td>
          {formatSettlementInvoiceDays(invoice)}
        </td>
        <td>
          {detailCount ? (
            <button type="button" className="moduleInlineButton" onClick={onToggle}>
              {open ? "Hide" : `Show ${detailCount}`}
            </button>
          ) : "—"}
        </td>
      </tr>
      {open && (invoice.settlements || []).map((settlement, index) => {
        const isPayment = Boolean(settlement.is_payment) || Number(settlement.amount) < 0;
        return (
          <tr key={`${invoice.invoice_date}-rcpt-${settlement.receipt_date}-${index}`} className="paymentSettleChildRow">
            <td colSpan={2} style={{ paddingLeft: 18 }}>
              {isPayment ? "Payment" : "Paid"} on {settlement.receipt_date}
              {settlement.vch_no
                ? ` · ${isPayment ? "" : "Rcpt "}${settlement.vch_no}`
                : ""}
            </td>
            <td colSpan={2} />
            <td>{formatMoney(settlement.amount)}</td>
            <td colSpan={3} />
            <td>{isPayment ? <span className={statusClass("Open")}>Dr</span> : null}</td>
            <td>{settlement.days != null ? `${settlement.days} days` : "—"}</td>
            <td />
          </tr>
        );
      })}
      {open && (invoice.purchase_settlements || []).map((purchase, index) => (
        <tr key={`${invoice.invoice_date}-pur-${purchase.voucher_number}-${index}`} className="paymentSettleChildRow">
          <td colSpan={2} style={{ paddingLeft: 18 }}>
            Purchase
            {purchase.voucher_number ? ` · ${purchase.voucher_number}` : ""}
            {purchase.purchase_date ? ` · ${purchase.purchase_date}` : ""}
            {" · settles this invoice"}
          </td>
          <td colSpan={2} />
          <td>{formatMoney(purchase.amount)}</td>
          <td colSpan={3} />
          <td><span className={statusClass("Applied")}>Purchase</span></td>
          <td>Not in avg days</td>
          <td />
        </tr>
      ))}
      {open && (invoice.credit_notes || []).map((note, index) => (
        <tr key={`${invoice.invoice_date}-cn-${note.voucher_number}-${index}`} className="paymentSettleChildRow paymentSettleChildRow--credit">
          <td colSpan={2} style={{ paddingLeft: 18 }}>
            {note.kind || "Credit note"}
            {" · "}
            {note.voucher_number || "—"}
            {note.credit_date ? ` · ${note.credit_date}` : ""}
            {" · settles like receipt"}
          </td>
          <td colSpan={2} />
          <td>{formatMoney(note.amount)}</td>
          <td colSpan={3} />
          <td><span className={statusClass("Credit")}>{note.kind || "Credit"}</span></td>
          <td>Not in avg days</td>
          <td />
        </tr>
      ))}
    </>
  );
}

function CreditNotesTable({
  creditNotes = [],
  totals = {},
  filenamePrefix = "customer-settlement",
}) {
  return (
    <section className="auditSection">
      <div className="auditTransactionHeader">
        <div>
          <h3>Sales Returns & Credit Notes</h3>
          <p className="auditSectionNote">
            Partial or later credit notes and sales returns — not same-day / next-day full
            invoice reversals. Orphans cross to a same-amount invoice ±1 day (items when available).
            Reduce net sales; never counted as cash collected or avg days to pay.
          </p>
        </div>
        <span>{formatCount(totals.credit_note_count || creditNotes.length)} vouchers</span>
      </div>

      <ExportableTable filename={`${filenamePrefix}-credit-notes`} sheetName="CreditNotes" className="moduleTableWrap" style={{ marginTop: "10px" }}>
        <table className="moduleTable moduleBiTable paymentSettleTable">
          <thead>
            <tr>
              <th>Date</th>
              <th>Ref. No.</th>
              <th>Type</th>
              <th>Reference</th>
              <th>Applied To</th>
              <th>Amount excl VAT</th>
              <th>Amount incl VAT</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {creditNotes.map((row) => (
              <tr key={`${row.credit_date}::${row.voucher_number}`}>
                <td>{row.credit_date || "—"}</td>
                <td>{row.voucher_number || "—"}</td>
                <td>{row.kind || row.voucher_type || "Credit Note"}</td>
                <td>{row.reference || "—"}</td>
                <td>{row.applied_to_voucher || "—"}</td>
                <td>{formatMoney(row.amount_excl_vat)}</td>
                <td>{formatMoney(row.amount_incl_vat)}</td>
                <td><span className={statusClass("Credit")}>{row.kind || "Credit"}</span></td>
              </tr>
            ))}
            {!creditNotes.length && (
              <tr>
                <td colSpan={8}>No sales returns or partial/later credit notes for this customer.</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5}><strong>Total</strong></td>
              <td><strong>{formatMoney(totals.credit_note_excl_vat || 0)}</strong></td>
              <td><strong>{formatMoney(totals.credit_note_amount || 0)}</strong></td>
              <td />
            </tr>
          </tfoot>
        </table>
      </ExportableTable>
    </section>
  );
}

export function SalesReturnsSection({ ledger, filenamePrefix = "customer-settlement" }) {
  if (!ledger) return null;
  const creditNotes = Array.isArray(ledger.creditNotes) ? ledger.creditNotes : [];
  return (
    <CreditNotesTable
      creditNotes={creditNotes}
      totals={ledger.totals || {}}
      filenamePrefix={filenamePrefix}
    />
  );
}

export default function InvoiceSettlement({
  ledger,
  filenamePrefix = "customer-settlement",
  /** When true, credit-notes table is rendered elsewhere (e.g. under outstanding). */
  hideCreditNotesTable = false,
}) {
  const [expandedInvoice, setExpandedInvoice] = useState("");

  if (!ledger) return null;

  const totals = ledger.totals || {};
  const summary = ledger.summary || {};
  const invoices = Array.isArray(ledger.invoices) ? ledger.invoices : [];
  const reversed = Array.isArray(ledger.reversedInvoices) ? ledger.reversedInvoices : [];
  const matchedPurchasePayments = Array.isArray(ledger.matchedPurchasePayments)
    ? ledger.matchedPurchasePayments
    : [];
  const creditNotes = Array.isArray(ledger.creditNotes) ? ledger.creditNotes : [];
  const invoicePaidTotal = Number(totals.paid_amount || 0) - Number(totals.reversed_sales_incl_vat || 0);
  const salesInclVat = Number(
    totals.net_sales_incl_vat != null ? totals.net_sales_incl_vat : totals.sales_incl_vat || 0,
  );
  const collected = Number(totals.collected_amount || 0);
  const openAmount = Number(totals.open_sales_amount || 0);
  const outstandingAmount = Number(totals.outstanding_unpaid || 0);
  const openOutstandingDelta = openAmount - outstandingAmount;
  const salesMinusCollected = Number(
    totals.sales_minus_collected != null ? totals.sales_minus_collected : salesInclVat - collected,
  );
  const balanceMatches = totals.sales_collected_matches_open !== false;
  const openMatchesOutstanding = totals.open_matches_outstanding !== false;
  const creditNoteAmount = Number(totals.credit_note_amount || 0);
  const tallyOpenTotal = invoices.reduce(
    (total, row) => total + (row.outstanding_pending == null ? 0 : Number(row.outstanding_pending || 0)),
    0,
  );

  return (
    <>
      <section className="auditSection">
        <div className="auditSummaryGrid" style={{ marginBottom: "12px" }}>
          <div className="auditSummaryCard">
            <span>Avg Days to Pay</span>
            <strong>
              {summary.avgDaysToPay != null
                ? (
                  summary.avgDaysToPay6m != null
                    ? `${summary.avgDaysToPay} days · 6m ${summary.avgDaysToPay6m}`
                    : `${summary.avgDaysToPay} days`
                )
                : (summary.avgDaysToPay6m != null ? `6m ${summary.avgDaysToPay6m} days` : "—")}
            </strong>
            <em className="auditSummaryCardMeta">
              {summary.avgDaysToPay != null
                ? (Number(summary.openAmountInAvg || 0) > 0.009
                  ? "Lifetime · paid avg + open invoices older than that avg only"
                  : "Lifetime · from collected receipts")
                : "Needs sales, receipts, or open invoices"}
            </em>
            {summary.avgDaysToPay6m != null ? (
              <em className="auditSummaryCardMeta">
                {HISTORIC_PERFORMANCE_PERIOD_LABEL}: {formatCount(summary.avgDaysToPay6m)} days
                {Number(summary.openAmountInAvg6m || 0) > 0.009
                  ? ` · includes open older than ${HISTORIC_PERFORMANCE_SHORT_LABEL} paid avg`
                  : ""}
              </em>
            ) : null}
            {summary.avgDaysPaidOnly != null
              && Number(summary.openAmountInAvg || 0) > 0.009
              && summary.avgDaysPaidOnly !== summary.avgDaysToPay ? (
              <em className="auditSummaryCardMeta">
                Paid-only avg: {formatCount(summary.avgDaysPaidOnly)}d
              </em>
            ) : null}
            {Number(summary.outstandingOldestDays || 0) > 0 ? (
              <em className="auditSummaryCardMeta">
                Oldest unpaid invoice: {formatCount(summary.outstandingOldestDays)}d
                {Number(summary.outstandingOverdueCount || 0) > 0
                  ? ` · ${formatCount(summary.outstandingOverdueCount)} overdue`
                  : ""}
              </em>
            ) : null}
          </div>
          <div className="auditSummaryCard">
            <span>Sales incl. VAT</span>
            <strong>{formatMoney(salesInclVat)}</strong>
            {creditNoteAmount > 0.009 ? (
              <em className="auditSummaryCardMeta">
                After sales returns {formatMoney(creditNoteAmount)}
              </em>
            ) : (
              <em className="auditSummaryCardMeta">Gloves stay excl. VAT</em>
            )}
          </div>
          <div className="auditSummaryCard">
            <span>Sales Returns</span>
            <strong>{formatMoney(creditNoteAmount)}</strong>
            <em className="auditSummaryCardMeta">
              {creditNotes.length
                ? `${formatCount(creditNotes.length)} partial / later CN · not cash`
                : "No partial or later credit notes"}
            </em>
          </div>
          <div className="auditSummaryCard">
            <span>Collected</span>
            <strong>{formatMoney(collected)}</strong>
          </div>
          <div className="auditSummaryCard">
            <span>FIFO Open (SFA)</span>
            <strong>{formatMoney(openAmount)}</strong>
            {openMatchesOutstanding === false ? (
              <em className="auditSummaryCardMeta">
                Tally outstanding {formatMoney(outstandingAmount)} · FIFO {openOutstandingDelta > 0 ? "higher" : "lower"} by {formatMoney(Math.abs(openOutstandingDelta))}
              </em>
            ) : balanceMatches === false ? (
              <em className="auditSummaryCardMeta">
                Sales − Collected {formatMoney(salesMinusCollected)} (gap {formatMoney(totals.balance_delta)})
              </em>
            ) : (
              <em className="auditSummaryCardMeta">Sales − Collected = Open (matches outstanding)</em>
            )}
          </div>
        </div>
      </section>

      {!hideCreditNotesTable ? (
        <CreditNotesTable
          creditNotes={creditNotes}
          totals={totals}
          filenamePrefix={filenamePrefix}
        />
      ) : null}

      <section className="auditSection">
        <div className="auditTransactionHeader">
          <div>
            <h3>Invoices & Settlement</h3>
            <p className="auditSectionNote">
              Referenced credit notes settle the named Ref. No. and count
              in Paid — they do not cut that invoice&apos;s sales. Machine Open is sales − cash − CN from
              day-1 history. Tally Open is the outstanding upload. Open Δ is Machine Open
              minus Tally Open.
              A voucher Tally does not list has no bill to compare.
              Gloves stay excl. VAT; other lines gross up at 15%.
            </p>
          </div>
          <span>
            {formatCount(totals.paid_invoice_count)} paid ·{" "}
            {formatCount(totals.partial_invoice_count)} partial ·{" "}
            {formatCount(totals.open_invoice_count)} open
          </span>
        </div>

        <ExportableTable filename={`${filenamePrefix}-invoices`} sheetName="Invoices" className="moduleTableWrap" style={{ marginTop: "10px" }}>
          <table className="moduleTable moduleBiTable paymentSettleTable">
            <thead>
              <tr>
                <th>Sales Date</th>
                <th>Voucher</th>
                <th>Sales excl VAT</th>
                <th>Sales incl VAT</th>
                <th>Paid</th>
                <th>Machine Open</th>
                <th>Tally Open</th>
                <th>Open Δ</th>
                <th>Status</th>
                <th>Payment Days</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => {
                const key = `${invoice.invoice_date}::${invoice.voucher_number}`;
                const open = expandedInvoice === key;
                return (
                  <InvoiceSettlementRow
                    key={key}
                    invoice={invoice}
                    open={open}
                    onToggle={() => setExpandedInvoice(open ? "" : key)}
                  />
                );
              })}
              {!invoices.length && (
                <tr>
                  <td colSpan={11}>No sales invoices found for this customer in history.</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}><strong>Total</strong></td>
                <td><strong>{formatMoney(
                  invoices.reduce(
                    (total, row) => total + (isTallyOnlySettlementInvoice(row) ? 0 : Number(row.amount_excl_vat || 0)),
                    0,
                  ),
                )}</strong></td>
                <td><strong>{formatMoney(
                  invoices.reduce(
                    (total, row) => total + (isTallyOnlySettlementInvoice(row) ? 0 : Number(row.amount_incl_vat || 0)),
                    0,
                  ),
                )}</strong></td>
                <td><strong>{formatMoney(invoicePaidTotal)}</strong></td>
                <td><strong>{formatMoney(totals.open_sales_amount)}</strong></td>
                <td><strong>{formatMoney(tallyOpenTotal)}</strong></td>
                <td className={deltaClass(invoices.reduce((total, row) => total + (settlementTransactionDelta(row) || 0), 0))}>
                  <strong>{formatDelta(invoices.reduce((total, row) => total + (settlementTransactionDelta(row) || 0), 0))}</strong>
                </td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </ExportableTable>
      </section>

      <section className="auditSection">
        <div className="auditTransactionHeader">
          <div>
            <h3>Reversed by Credit Note</h3>
            <p className="auditSectionNote">
              Same-day, next-day, or previous-day credit notes that fully reverse an invoice
              (including reissue pairs). Excluded from avg days to pay.
            </p>
          </div>
          <span>{formatCount(totals.reversed_invoice_count || 0)} excluded from avg days</span>
        </div>

        <ExportableTable filename={`${filenamePrefix}-reversed`} sheetName="Reversed" className="moduleTableWrap" style={{ marginTop: "10px" }}>
          <table className="moduleTable moduleBiTable paymentSettleTable">
            <thead>
              <tr>
                <th>Sales Date</th>
                <th>Invoice Voucher</th>
                <th>Sales excl VAT</th>
                <th>Sales incl VAT</th>
                <th>Credit Note Date</th>
                <th>Credit Note Voucher</th>
                <th>Credit Note Amount</th>
                <th>Reversal Days</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {reversed.map((row) => (
                <tr key={`${row.invoice_date}::${row.voucher_number}::${row.credit_note_voucher}`}>
                  <td>{row.invoice_date || "—"}</td>
                  <td>{row.voucher_number || "—"}</td>
                  <td>{formatMoney(row.amount_excl_vat)}</td>
                  <td>{formatMoney(row.amount_incl_vat)}</td>
                  <td>{row.credit_note_date || "—"}</td>
                  <td>{row.credit_note_voucher || "—"}</td>
                  <td>{formatMoney(row.credit_note_amount)}</td>
                  <td>{row.reversal_days != null ? row.reversal_days : "—"}</td>
                  <td><span className={statusClass("Reversed")}>Reversed</span></td>
                </tr>
              ))}
              {!reversed.length && (
                <tr>
                  <td colSpan={9}>No immediate credit-note reversals for this customer.</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}><strong>Total</strong></td>
                <td><strong>{formatMoney(totals.reversed_sales_excl_vat || 0)}</strong></td>
                <td><strong>{formatMoney(totals.reversed_sales_incl_vat || 0)}</strong></td>
                <td colSpan={5} />
              </tr>
            </tfoot>
          </table>
        </ExportableTable>
      </section>

      <section className="auditSection">
        <div className="auditTransactionHeader">
          <div>
            <h3>Payment Matched to Purchase</h3>
            <p className="auditSectionNote">
              Dual-party Payments applied to Purchases (Matched = exact amount; Applied = FIFO).
              Leftover Payment after Purchases unpays prior Paid on sales invoices (Dr).
            </p>
          </div>
          <span>{formatCount(totals.matched_purchase_payment_count || 0)} applications</span>
        </div>

        <ExportableTable filename={`${filenamePrefix}-purchase-matches`} sheetName="PurchaseMatches" className="moduleTableWrap" style={{ marginTop: "10px" }}>
          <table className="moduleTable moduleBiTable paymentSettleTable">
            <thead>
              <tr>
                <th>Purchase Date</th>
                <th>Purchase Voucher</th>
                <th>Purchase Amount</th>
                <th>Payment Date</th>
                <th>Payment Voucher</th>
                <th>Payment Amount</th>
                <th>Match Days</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {matchedPurchasePayments.map((row) => (
                <tr key={`${row.purchase_date}::${row.purchase_voucher}::${row.payment_voucher}`}>
                  <td>{row.purchase_date || "—"}</td>
                  <td>{row.purchase_voucher || "—"}</td>
                  <td>{formatMoney(row.purchase_amount)}</td>
                  <td>{row.payment_date || "—"}</td>
                  <td>{row.payment_voucher || "—"}</td>
                  <td>{formatMoney(row.amount)}</td>
                  <td>{row.match_days != null ? row.match_days : "—"}</td>
                  <td>
                    <span className={statusClass(row.status || "Matched")}>
                      {row.status || "Matched"}
                    </span>
                  </td>
                </tr>
              ))}
              {!matchedPurchasePayments.length && (
                <tr>
                  <td colSpan={8}>No Payment↔Purchase applications for this customer.</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}><strong>Total</strong></td>
                <td><strong>{formatMoney(totals.matched_purchase_payment_amount || 0)}</strong></td>
                <td colSpan={2} />
                <td><strong>{formatMoney(totals.matched_purchase_payment_amount || 0)}</strong></td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </ExportableTable>
      </section>
    </>
  );
}
