"use client";

import Link from "next/link";

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function StaleCustomerBlockPanel({
  staleOrderBlock = null,
  language = "en",
  loading = false,
  onRefresh = null,
  compact = false,
}) {
  if (!staleOrderBlock?.blocked) return null;
  const customers = Array.isArray(staleOrderBlock.staleCustomers) ? staleOrderBlock.staleCustomers : [];
  const count = Math.max(Number(staleOrderBlock.remainingCount || 0) || 0, customers.length);
  const isAr = language === "ar";

  return (
    <div
      role="alert"
      dir={isAr ? "rtl" : "ltr"}
      style={{
        marginTop: compact ? "10px" : "12px",
        marginBottom: compact ? "10px" : "12px",
        padding: compact ? "12px" : "14px 16px",
        borderRadius: "12px",
        border: "2px solid #dc2626",
        background: "#fef2f2",
        color: "#7f1d1d",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: compact ? "14px" : "15px", color: "#991b1b" }}>
            {isAr
              ? `إرسال الطلب محظور — يمكنك حفظ المسودة فقط (${count} عملاء متأخرين)`
              : `Submit Order is blocked — Save Draft is still allowed (${count} stale customer${count === 1 ? "" : "s"} left)`}
          </div>
          <div style={{ fontSize: "13px", marginTop: "4px", color: "#7f1d1d" }}>
            {isAr
              ? "قم بزيارة هؤلاء العملاء أولاً (زيارة GPS قريبة ≤ 500 م عبر التحصيلات أو زيارة بدون طلب) لفتح إرسال الطلبات اليوم:"
              : "Visit these stale overdue customers first (near GPS ≤ 500 m via Payment Collections or Visit Without Order) to unlock order submission today:"}
          </div>
        </div>
        {typeof onRefresh === "function" ? (
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={loading}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid #b91c1c",
              background: "#ffffff",
              color: "#991b1b",
              fontWeight: 700,
              fontSize: "12px",
              cursor: loading ? "wait" : "pointer",
            }}
          >
            {loading
              ? (isAr ? "جارٍ التحديث..." : "Checking...")
              : (isAr ? "تحديث الحالة" : "Refresh status")}
          </button>
        ) : null}
      </div>

      {customers.length > 0 ? (
        <div
          style={{
            marginTop: "10px",
            maxHeight: compact ? "200px" : "260px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          {customers.map((customer) => {
            const code = customer.customerCode || "";
            const name = customer.customerName || "-";
            const locationText = [customer.city, customer.area].filter((v) => v && v !== "-").join(" / ");
            return (
              <div
                key={code || name}
                style={{
                  background: "#ffffff",
                  border: "1px solid #fecaca",
                  borderRadius: "8px",
                  padding: "8px 10px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ minWidth: "180px", flex: "1 1 200px" }}>
                  <div style={{ fontWeight: 700, fontSize: "13px", color: "var(--sfa-table-header)" }}>
                    {code ? `${code} — ` : ""}{name}
                  </div>
                  <div style={{ fontSize: "12px", color: "#475569", marginTop: "2px" }}>
                    {locationText ? `${locationText} · ` : ""}
                    <strong style={{ color: "#b91c1c" }}>
                      {customer.agingLabel || "Over 60"}: {formatMoney(customer.overdueAmount)}
                    </strong>
                    {customer.maxOverdueDays ? ` · ${customer.maxOverdueDays}d` : ""}
                  </div>
                </div>
                {code ? (
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <Link
                      href={`/management/payment-collections?customer_code=${encodeURIComponent(code)}`}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "6px",
                        background: "var(--sfa-table-header)",
                        color: "#ffffff",
                        textDecoration: "none",
                        fontSize: "12px",
                        fontWeight: 700,
                      }}
                    >
                      {isAr ? "تحصيل" : "Collection"}
                    </Link>
                    <Link
                      href={`/management/visit-without-order?customer_code=${encodeURIComponent(code)}`}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "6px",
                        background: "#f0fdfa",
                        border: "1px solid var(--sfa-brand)",
                        color: "var(--sfa-table-header)",
                        textDecoration: "none",
                        fontSize: "12px",
                        fontWeight: 700,
                      }}
                    >
                      {isAr ? "زيارة بدون طلب" : "Visit w/o Order"}
                    </Link>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
