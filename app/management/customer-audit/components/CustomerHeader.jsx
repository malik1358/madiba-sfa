import Link from "next/link";
import { formatPaymentDaysLabel, HISTORIC_PERFORMANCE_PERIOD_LABEL, HISTORIC_PERFORMANCE_SHORT_LABEL } from "../../../lib/paymentBehavior.js";
import { blockedByAvgDaysMessage } from "../../../lib/customerOrderBlock.js";
import GenerateOrderLinkButton from "../../../components/GenerateOrderLinkButton";
import { orderAuditText } from "../../../lib/orderAuditCopy";

export default function CustomerHeader({
  customer,
  analytics,
  receiptsPending = false,
  outstandingSalesman = "",
  orderBlock = null,
  canManageOrderBlock = false,
  updatingOrderBlock = false,
  onToggleOrderBlock = null,
  pricingRegion = "",
  pricingType = "wholesale",
  paymentType = "credit",
  language = "en",
  showOrderLink = true,
  showSettlementLink = true,
}) {
  const t = (key) => orderAuditText(language, key);
  const salesmanLabel = String(outstandingSalesman || "").trim()
    || String(customer.current_salesman_code || "").trim()
    || t("noSalesman");
  const payment = analytics?.paymentBehavior || null;
  const avgDaysLabel = formatPaymentDaysLabel(payment);
  const unpaidTotal = Number(payment?.outstandingTotal || 0);
  const unpaidOldest = Number(payment?.outstandingOldestDays || 0);
  const receiptAmountLast10Days = Number(analytics?.receiptAmountLast10Days || 0);
  const settlementHref = `/management/payment-settlement?customer_code=${encodeURIComponent(customer.customer_code || "")}`;
  const blockMessage = orderBlock?.blocked
    ? blockedByAvgDaysMessage({
      threshold: orderBlock.threshold,
      avgDaysToPay: orderBlock.avgDaysToPay,
    })
    : "";

  return (
    <section className="auditCustomerHero">
      <div className="auditHeroCode">{customer.customer_code}</div>
      <h2>
        {customer.customer_code} {customer.customer_name}
      </h2>
      <div className="auditHeroSalesman">{salesmanLabel}</div>
      {showOrderLink ? (
        <div style={{ marginTop: "10px" }}>
          <GenerateOrderLinkButton
            customerCode={customer.customer_code}
            customerName={customer.customer_name}
            pricingRegion={pricingRegion}
            pricingType={pricingType}
            paymentType={paymentType}
            language={language}
          />
        </div>
      ) : null}

      <section className="auditSummaryGrid">
        <div className="auditSummaryCard">
          <span>{t("orders")}</span>
          <strong>{analytics?.orderCount ?? 0}</strong>
        </div>
        <div className="auditSummaryCard">
          <span>{t("lastPurchase")}</span>
          <strong>{analytics?.latestDate || "-"}</strong>
        </div>
        <div className="auditSummaryCard">
          <span>{t("avgDaysToPay")}</span>
          <strong>{receiptsPending ? "…" : avgDaysLabel}</strong>
          {receiptsPending ? (
            <em className="auditSummaryCardMeta">{t("loadingReceipts")}</em>
          ) : payment?.avgDaysToPay != null ? (
            <em className="auditSummaryCardMeta">
              Lifetime
              {Number(payment.openAmountInAvg || 0) > 0.009
                ? " · paid avg + open older than that avg only"
                : " · from collected receipts"}
            </em>
          ) : null}
          {!receiptsPending && payment?.avgDaysToPay6m != null ? (
            <em className="auditSummaryCardMeta">
              {HISTORIC_PERFORMANCE_PERIOD_LABEL}: {payment.avgDaysToPay6m} days
              {Number(payment.openAmountInAvg6m || 0) > 0.009
                ? ` · includes open older than ${HISTORIC_PERFORMANCE_SHORT_LABEL} paid avg`
                : ""}
            </em>
          ) : null}
          {!receiptsPending && payment?.avgDaysPaidOnly != null
            && Number(payment.openAmountInAvg || 0) > 0.009
            && payment.avgDaysPaidOnly !== payment.avgDaysToPay ? (
            <em className="auditSummaryCardMeta">
              Paid-only avg: {payment.avgDaysPaidOnly}d
            </em>
          ) : null}
          {unpaidTotal > 0 && unpaidOldest > 0 ? (
            <em className="auditSummaryCardMeta">
              Oldest unpaid invoice: {unpaidOldest}d
            </em>
          ) : null}
          {showSettlementLink ? (
            <Link href={settlementHref} className="auditSummaryCardLink">
              {t("settlementDetail")}
            </Link>
          ) : null}
        </div>
        <div className="auditSummaryCard">
          <span>{t("unpaidBills")}</span>
          <strong>
            {unpaidTotal > 0
              ? unpaidTotal.toLocaleString("en-US", { maximumFractionDigits: 0 })
              : "0"}
          </strong>
          {unpaidTotal > 0 && unpaidOldest > 0 ? (
            <em style={{ display: "block", fontStyle: "normal", fontSize: "0.78rem", opacity: 0.8 }}>
              oldest {unpaidOldest}d
              {payment?.outstandingOverdueCount > 0
                ? ` · ${payment.outstandingOverdueCount} overdue`
                : ""}
            </em>
          ) : null}
        </div>
        <div className="auditSummaryCard">
          <span>{t("receiptLast10")}</span>
          <strong>
            {receiptsPending
              ? "…"
              : (receiptAmountLast10Days > 0
                ? receiptAmountLast10Days.toLocaleString("en-US", { maximumFractionDigits: 0 })
                : "0")}
          </strong>
        </div>
        <div className="auditSummaryCard">
          <span>{t("orderBlock")}</span>
          <strong style={{ color: orderBlock?.blocked ? "#b42318" : "var(--sfa-success)" }}>
            {orderBlock?.blocked ? t("blocked") : t("allowed")}
          </strong>
          {orderBlock?.isAdminUnblocked ? (
            <em className="auditSummaryCardMeta">
              Unblocked by admin for today (KSA)
              {orderBlock?.unblockedOnKsaDate ? ` · ${orderBlock.unblockedOnKsaDate}` : ""}
              . Block returns next day.
            </em>
          ) : null}
          {blockMessage ? (
            <em className="auditSummaryCardMeta">{blockMessage}</em>
          ) : null}
          {canManageOrderBlock && typeof onToggleOrderBlock === "function" ? (
            <button
              type="button"
              className="moduleInlineButton moduleActionButton"
              style={{ marginTop: "8px", alignSelf: "flex-start" }}
              onClick={onToggleOrderBlock}
              disabled={updatingOrderBlock || !orderBlock?.isOverThreshold}
              title={!orderBlock?.isOverThreshold ? "Average below threshold; unblock override is not needed." : "Unblock lasts for the current KSA day only."}
            >
              {updatingOrderBlock
                ? "Saving..."
                : (orderBlock?.isAdminUnblocked ? "Re-enable block rule" : "Unblock for today")}
            </button>
          ) : null}
        </div>
      </section>
    </section>
  );
}
