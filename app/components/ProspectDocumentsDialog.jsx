"use client";

import { useEffect, useState } from "react";
import { translate } from "../lib/appLanguage";
import { fetchJsonWithTimeout, resolveAuthSession } from "../lib/authSession";
import { openAttachment } from "../lib/openAttachment";
import { prospectDocumentLabel } from "../lib/prospectDocuments";
import { getSupabaseClient } from "../lib/supabase";
import { formatKsaDateTime } from "../lib/workdayActivity";

const TEXT = {
  title: { en: "Documents", ar: "المستندات" },
  loading: { en: "Loading documents...", ar: "جاري تحميل المستندات..." },
  empty: { en: "No documents saved for this customer.", ar: "لا توجد مستندات محفوظة لهذا العميل." },
  open: { en: "Open", ar: "فتح" },
  close: { en: "Close", ar: "إغلاق" },
  loadError: { en: "Unable to load documents.", ar: "تعذر تحميل المستندات." },
  openError: { en: "Unable to open the document.", ar: "تعذر فتح المستند." },
};

async function accessToken() {
  return (await resolveAuthSession(getSupabaseClient(), 8000))?.access_token;
}

export default function ProspectDocumentsDialog({ prospect, language, dir, onClose }) {
  const t = translate(language, TEXT);
  const [documents, setDocuments] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { response, payload } = await fetchJsonWithTimeout(
          `/api/prospect-documents?prospectId=${encodeURIComponent(prospect.id)}`,
          { headers: { Authorization: `Bearer ${await accessToken()}` } },
          20000,
        );
        if (!response.ok || !payload.success) throw new Error(payload.error);
        if (!cancelled) setDocuments(payload.documents || []);
      } catch (err) {
        if (!cancelled) setError(err?.message || t("loadError"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prospect.id]);

  return (
    <div className="moduleModalOverlay" dir={dir}>
      <div className="moduleModal" role="dialog" aria-modal="true" aria-label={t("title")}>
        <h2>{t("title")} — {prospect.company_name || prospect.customer_name || prospect.shop_name || prospect.id}</h2>
        {error ? <p className="moduleHint" role="alert" style={{ color: "#9b1c1c" }}>{error}</p> : null}
        {!documents && !error ? <p className="moduleHint">{t("loading")}</p> : null}
        {documents?.length === 0 ? <p className="moduleHint">{t("empty")}</p> : null}
        {documents?.length ? (
          <ul className="moduleList">
            {documents.map((document) => (
              <li key={document.id}>
                <strong>{prospectDocumentLabel(document.document_type, language)}</strong>
                <span>{document.file_name} · {formatKsaDateTime(document.created_at)}</span>
                <button
                  type="button"
                  className="moduleInlineButton moduleActionButton"
                  onClick={() => {
                    setError("");
                    openAttachment({
                      getAccessToken: accessToken,
                      attachmentId: document.attachment_id || "",
                      legacyKind: "customer_document",
                      legacyRef: document.id,
                    }).catch((err) => setError(err?.message || t("openError")));
                  }}
                >
                  {t("open")}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <button type="button" className="modulePrimaryButton" onClick={onClose}>{t("close")}</button>
      </div>
    </div>
  );
}
