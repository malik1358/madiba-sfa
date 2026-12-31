import { qtyFormat } from '../lib/format';
import HoldToConfirmButton from '../../../components/HoldToConfirmButton';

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
  const canDeleteDraft = Boolean(draftOrderId)
    && String(loadedOrderStatus || 'DRAFT').toUpperCase() === 'DRAFT'
    && typeof deleteDraft === 'function';

  return (
    <section className="auditOrderBar">
      <div className="auditOrderBarSummary">
        <span>Current Order</span>
        <strong>
          {orderSummary.itemCount} {orderSummary.itemCount === 1 ? 'item' : 'items'} • {qtyFormat(orderSummary.totalQuantity)} units<br />
          <strong>{grandTotal.toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong>
        </strong>
      </div>

      <div className="auditOrderBarActions">
        <button type="button" className="auditDraftButton" disabled={savingOrder || submittingOrder || deletingDraft || orderWriteBlocked} onClick={saveDraft}>
          {savingOrder && !savingQuotation ? 'Saving...' : draftOrderId ? 'Update Draft' : 'Save Draft'}
        </button>
        {typeof saveQuotation === 'function' ? (
          <button type="button" className="auditSaveDraftButton" disabled={savingOrder || submittingOrder || deletingDraft} onClick={saveQuotation}>
            {savingQuotation ? 'Saving...' : language === 'ar' ? 'حفظ كعرض سعر' : 'Save as Quotation'}
          </button>
        ) : null}
        {canDeleteDraft ? (
          <HoldToConfirmButton
            className="auditDeleteDraftButton"
            disabled={savingOrder || submittingOrder || deletingDraft}
            onConfirm={deleteDraft}
            language={language}
          >
            {deletingDraft ? 'Deleting...' : 'Delete Draft'}
          </HoldToConfirmButton>
        ) : null}
        <button type="button" className="auditViewOrderButton" onClick={() => setShowOrderReview(true)}>
          View Order
        </button>
      </div>
    </section>
  );
}
