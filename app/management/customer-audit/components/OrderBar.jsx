import { qtyFormat } from '../lib/format';
import HoldToConfirmButton from '../../../components/HoldToConfirmButton';
import { orderAuditText } from '../../../lib/orderAuditCopy';

export default function OrderBar({
  orderItems,
  orderSummary,
  savingOrder,
  submittingOrder,
  deletingDraft = false,
  saveDraft,
  saveQuotation = null,
  savingQuotation = false,
  language = 'en',
  deleteDraft = null,
  setShowOrderReview,
  priceList,
  draftOrderId,
  loadedOrderStatus = 'DRAFT',
  orderWriteBlocked = false,
}) {
  if (orderItems.length === 0) return null;

  const grandTotal = orderItems.reduce((sum, item) => sum + Number(priceList[String(item.item_code).trim().toUpperCase()] || 0) * Number(item.order_quantity), 0);
  const t = (key) => orderAuditText(language, key);
  const canDeleteDraft = Boolean(draftOrderId)
    && String(loadedOrderStatus || 'DRAFT').toUpperCase() === 'DRAFT'
    && typeof deleteDraft === 'function';

  return (
    <section className="auditOrderBar">
      <div className="auditOrderBarSummary">
        <span>{t("currentOrder")}</span>
        <strong>
          {orderSummary.itemCount} {orderSummary.itemCount === 1 ? 'item' : 'items'} • {qtyFormat(orderSummary.totalQuantity)} units<br />
          <strong>{grandTotal.toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong>
        </strong>
      </div>

      <div className="auditOrderBarActions">
        <button type="button" className="auditDraftButton" disabled={savingOrder || submittingOrder || deletingDraft || orderWriteBlocked} onClick={saveDraft}>
          {savingOrder && !savingQuotation ? t("saving") : draftOrderId ? t("updateDraft") : t("saveDraft")}
        </button>
        {typeof saveQuotation === 'function' ? (
          <button type="button" className="auditSaveDraftButton" disabled={savingOrder || submittingOrder || deletingDraft} onClick={saveQuotation}>
            {savingQuotation ? t("saving") : language === 'ar' ? 'حفظ كعرض سعر' : 'Save as Quotation'}
          </button>
        ) : null}
        {canDeleteDraft ? (
          <HoldToConfirmButton
            className="auditDeleteDraftButton"
            disabled={savingOrder || submittingOrder || deletingDraft}
            onConfirm={deleteDraft}
            language={language}
          >
            {deletingDraft ? t("deleting") : t("deleteDraft")}
          </HoldToConfirmButton>
        ) : null}
        <button type="button" className="auditViewOrderButton" onClick={() => setShowOrderReview(true)}>
          {t("viewOrder")}
        </button>
      </div>
    </section>
  );
}
