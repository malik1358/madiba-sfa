"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppLanguage } from "../lib/appLanguage";
import { isPublicCustomerOrderPath } from "../lib/customerOrderLinks";
import {
  buildMorningStaleVisitNoticeCopy,
  hasShownMorningStalePopupToday,
  markMorningStalePopupShownToday,
} from "../lib/staleOrderSubmitBlock";
import { useStaleOrderSubmitBlock } from "../hooks/useStaleOrderSubmitBlock";

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function MorningStaleCustomersPrompt() {
  const pathname = usePathname();
  const publicOrderPath = isPublicCustomerOrderPath(pathname);
  const { language, dir } = useAppLanguage();
  const {
    staleOrderBlock,
    staleOrderBlockLoading,
    staleOrderBlockUserId,
    refreshStaleOrderBlock,
  } = useStaleOrderSubmitBlock({ enabled: !publicOrderPath });
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (publicOrderPath) return;
    if (!staleOrderBlock?.blocked || !staleOrderBlockUserId) {
      setModalOpen(false);
      return;
    }
    const dateKey = staleOrderBlock.date || undefined;
    if (!hasShownMorningStalePopupToday(staleOrderBlockUserId, dateKey)) {
      markMorningStalePopupShownToday(staleOrderBlockUserId, dateKey);
      setModalOpen(true);
    }
  }, [publicOrderPath, staleOrderBlock, staleOrderBlockUserId]);

  if (publicOrderPath || !staleOrderBlock?.blocked) return null;

  const customers = Array.isArray(staleOrderBlock.staleCustomers) ? staleOrderBlock.staleCustomers : [];
  const copy = buildMorningStaleVisitNoticeCopy({
    remainingCount: staleOrderBlock.remainingCount,
    staleCustomers: customers,
    language,
  });
  const isAr = language === "ar";

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        dir={dir}
        role="status"
        style={{
          display: "block",
          width: "100%",
          border: "none",
          borderBottom: "2px solid #b91c1c",
          background: "linear-gradient(90deg, #991b1b, #b91c1c)",
          color: "#ffffff",
          padding: "9px 14px",
          fontSize: "13px",
          fontWeight: 700,
          textAlign: "center",
          cursor: "pointer",
        }}
      >
        {copy.banner}
      </button>

      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          dir={dir}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 12000,
            background: "rgba(15, 23, 42, 0.65)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: "620px",
              maxHeight: "88vh",
              background: "#ffffff",
              borderRadius: "14px",
              border: "2px solid #dc2626",
              boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                background: "linear-gradient(135deg, #991b1b, #b91c1c)",
                color: "#ffffff",
                padding: "16px 18px",
              }}
            >
              <div style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", opacity: 0.9 }}>
                MADIBA SFA
              </div>
              <h2 style={{ margin: "4px 0 0", fontSize: "18px", color: "#ffffff" }}>
                {copy.title}
              </h2>
            </div>

            <div style={{ padding: "14px 18px", overflowY: "auto", flex: "1 1 auto" }}>
              <p style={{ margin: "0 0 12px", fontSize: "13px", color: "#7f1d1d", fontWeight: 600, lineHeight: 1.5 }}>
                {copy.subtitle}
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {customers.map((customer) => {
                  const code = customer.customerCode || "";
                  const name = customer.customerName || "-";
                  const locationText = [customer.city, customer.area].filter((v) => v && v !== "-").join(" / ");
                  return (
                    <div
                      key={code || name}
                      style={{
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        borderRadius: "10px",
                        padding: "10px 12px",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ minWidth: "180px", flex: "1 1 220px" }}>
                        <div style={{ fontWeight: 800, fontSize: "13px", color: "var(--sfa-table-header)" }}>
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
                            onClick={() => setModalOpen(false)}
                            style={{
                              padding: "6px 10px",
                              borderRadius: "7px",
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
                            onClick={() => setModalOpen(false)}
                            style={{
                              padding: "6px 10px",
                              borderRadius: "7px",
                              background: "#ffffff",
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
            </div>

            <div
              style={{
                padding: "12px 18px",
                borderTop: "1px solid #e2e8f0",
                background: "#f8fafc",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                onClick={() => void refreshStaleOrderBlock()}
                disabled={staleOrderBlockLoading}
                style={{
                  padding: "8px 14px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "var(--sfa-table-header)",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: staleOrderBlockLoading ? "wait" : "pointer",
                }}
              >
                {staleOrderBlockLoading
                  ? (isAr ? "جارٍ التحديث..." : "Refreshing...")
                  : (isAr ? "تحديث القائمة" : "Refresh list")}
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                style={{
                  padding: "8px 18px",
                  borderRadius: "8px",
                  border: "none",
                  background: "var(--sfa-table-header)",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                {copy.okButton}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
