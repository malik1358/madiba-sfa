import { qtyFormat } from '../lib/format';
import { calculateGrandTotal } from '../lib/orderHelpers';
import StaleCustomerBlockPanel from '../../../components/StaleCustomerBlockPanel';
import HoldToConfirmButton from '../../../components/HoldToConfirmButton';
import ProgressSubmitButton from '../../../components/ProgressSubmitButton';

export default function OrderReview({
  showOrderReview,
  orderItems,
  orderSummary,
  priceList,
  savingOrder,
  submittingOrder,
  deletingDraft = false,
  saveDraft,
  saveQuotation = null,
  savingQuotation = false,
  language = 'en',
  deleteDraft = null,
  submitOrder,
  submitQueued = false,
  submitSuccess = false,
  setShowOrderReview,
  draftOrderId,
  loadedOrderStatus = 'DRAFT',
  decreaseOrderQty,
  increaseOrderQty,
  changeOrderQty,
  orderWriteBlocked = false,
  staleOrderBlock = null,
  staleOrderBlockLoading = false,
  refreshStaleOrderBlock = null,
}) {
  if (!showOrderReview || orderItems.length === 0) return null;

  const canDeleteDraft = Boolean(draftOrderId)
    && String(loadedOrderStatus || 'DRAFT').toUpperCase() === 'DRAFT'
    && typeof deleteDraft === 'function';

  return (
    <div className="auditOrderOverlay">
      <div className="auditOrderReview">
        <div className="auditOrderReviewHeader">
          <div>
            <span className="auditOrderReviewEyebrow">MADIBA SFA</span>
            <h3>{language === 'ar' ? 'مراجعة الطلب' : 'Review Order'}</h3>
            <p>{language === 'ar' ? 'مراجعة طلب العميل' : 'Customer order review'}</p>
          </div>
          <button type="button" className="auditOrderClose" aria-label="Close order review" onClick={() => setShowOrderReview(false)}>×</button>
        </div>

        <div className="auditOrderReviewSummary">
          <div><span>{language === 'ar' ? 'الأصناف' : 'Items'}</span><strong>{orderSummary.itemCount}</strong></div>
          <div><span>{language === 'ar' ? 'إجمالي الكمية' : 'Total Qty'}</span><strong>{qtyFormat(orderSummary.totalQuantity)}</strong></div>
          <div><span>{language === 'ar' ? 'الحالة' : 'Status'}</span><strong>{draftOrderId ? (language === 'ar' ? 'مسودة' : 'Draft') : (language === 'ar' ? 'جديد' : 'New')}</strong></div>
        </div>

        <div className="auditOrderReviewLines">
          {orderItems.map((item) => (
            <div key={item.item_code} className="auditOrderReviewLine">
              <div className="auditOrderReviewItem">
                <span>{item.item_code}</span>
                <strong>{item.item_name}</strong>
                <small>{item.category || 'Unclassified'}</small>
              </div>
              <div className="auditOrderReviewRate">
                <span>{language === 'ar' ? 'السعر' : 'Rate'}</span>
                <strong style={{ color: priceList[String(item.item_code).trim().toUpperCase()] ? 'var(--sfa-success)' : 'red' }}>
                  {priceList[String(item.item_code).trim().toUpperCase()] ? Number(priceList[String(item.item_code).trim().toUpperCase()]).toLocaleString('en-US', { maximumFractionDigits: 0 }) : 'PRICE NOT FOUND'}
                </strong>
              </div>
              <div className="auditOrderReviewQty">
                <span>{language === 'ar' ? 'الكمية' : 'Qty'}</span>
                <div className="auditQtyControl auditQtyControlReview">
                  <button type="button" className="auditQtyButton" onClick={() => decreaseOrderQty(item.item_code)}>−</button>
                  <input type="number" min="0" step="1" inputMode="numeric" value={item.order_quantity} onChange={(e) => changeOrderQty(item.item_code, e.target.value)} />
                  <button type="button" className="auditQtyButton" onClick={() => increaseOrderQty(item.item_code)}>+</button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="auditOrderGrandTotal">
          <strong>{language === 'ar' ? 'الإجمالي الكلي' : 'Grand Total'} : {calculateGrandTotal(orderItems, priceList).toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong>
        </div>

        <StaleCustomerBlockPanel
          staleOrderBlock={staleOrderBlock}
          language={language}
          loading={staleOrderBlockLoading}
          onRefresh={refreshStaleOrderBlock}
          compact
        />

        <div className="auditOrderReviewActions">
          <button type="button" className="auditSaveDraftButton" disabled={savingOrder || submittingOrder || deletingDraft || orderWriteBlocked} onClick={saveDraft}>
            {savingOrder && !savingQuotation ? (language === 'ar' ? 'جارٍ الحفظ...' : 'Saving...') : draftOrderId ? (language === 'ar' ? 'تحديث المسودة' : 'Update Draft') : (language === 'ar' ? 'حفظ المسودة' : 'Save Draft')}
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
              {deletingDraft ? (language === 'ar' ? 'جارٍ الحذف...' : 'Deleting...') : (language === 'ar' ? 'حذف المسودة' : 'Delete Draft')}
            </HoldToConfirmButton>
          ) : null}
          <ProgressSubmitButton
            className="auditSubmitOrderButton"
            disabled={savingOrder || submittingOrder || deletingDraft || orderWriteBlocked || Boolean(staleOrderBlock?.blocked)}
            onClick={submitOrder}
            pending={submittingOrder}
            success={submitSuccess}
            queued={submitQueued}
            idleLabel={language === 'ar' ? 'إرسال الطلب النهائي' : 'Submit Final Order'}
            successLabel={language === 'ar' ? 'تم تقديم الطلب ✓' : 'Order placed ✓'}
            queuedLabel={language === 'ar' ? 'تم الحفظ، ستتم المزامنة' : 'Saved, will sync'}
            language={language}
          />
        </div>
      </div>
    </div>
  );
}
