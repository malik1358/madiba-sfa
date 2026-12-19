"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAppLanguage } from "../lib/appLanguage";
import {
  copyTextToClipboard,
  openWhatsappDirect,
  shareTextAndFilesOnWhatsapp,
  shareTextOnWhatsapp,
} from "../lib/whatsappShare";

const AppPopupContext = createContext(null);

const VARIANT_LABELS = {
  success: { en: "Done", ar: "تم" },
  error: { en: "Error", ar: "خطأ" },
  warning: { en: "Notice", ar: "تنبيه" },
  info: { en: "MADIBA SFA", ar: "MADIBA SFA" },
};

function isShareableFile(file) {
  return Boolean(file) && (
    (typeof Blob !== "undefined" && file instanceof Blob)
    || typeof file?.arrayBuffer === "function"
  );
}

function normalizeWhatsappFiles(payload = {}) {
  const files = [];
  if (Array.isArray(payload.whatsappFiles)) {
    files.push(...payload.whatsappFiles);
  }
  if (isShareableFile(payload.whatsappFile)) {
    files.push(payload.whatsappFile);
  }
  return files.filter(isShareableFile);
}

export function AppPopupProvider({ children }) {
  const { language, dir } = useAppLanguage();
  const [popup, setPopup] = useState(null);

  const closePopup = useCallback((choice = "ok") => {
    setPopup((current) => {
      if (current?.resolveChoice) {
        const resolve = current.resolveChoice;
        queueMicrotask(() => resolve(choice));
      }
      return null;
    });
  }, []);

  const showPopup = useCallback((input) => {
    const payload = typeof input === "string" ? { message: input } : (input || {});
    const message = String(payload.message || "").trim();
    if (!message) return Promise.resolve("ok");

    const choices = Array.isArray(payload.choices)
      ? payload.choices
        .map((choice) => ({
          id: String(choice?.id || "").trim(),
          label: String(choice?.label || "").trim(),
        }))
        .filter((choice) => choice.id && choice.label)
      : [];

    return new Promise((resolve) => {
      setPopup((current) => {
        if (current?.resolveChoice) {
          const previous = current.resolveChoice;
          queueMicrotask(() => previous("ok"));
        }
        return {
          title: String(payload.title || VARIANT_LABELS[payload.variant || "info"]?.[language] || VARIANT_LABELS.info[language]).trim(),
          message,
          variant: payload.variant || "info",
          whatsappText: String(payload.whatsappText || "").trim(),
          whatsappFiles: normalizeWhatsappFiles(payload),
          whatsappKeepSeparateFiles: Boolean(payload.whatsappKeepSeparateFiles),
          autoShareWhatsapp: Boolean(payload.autoShareWhatsapp),
          choices,
          resolveChoice: resolve,
        };
      });
    });
  }, [language]);

  const shareWhatsappPayload = useCallback(async (payload, options = {}) => {
    const text = String(payload?.whatsappText || "").trim();
    const files = Array.isArray(payload?.whatsappFiles) ? payload.whatsappFiles.filter(isShareableFile) : [];
    if (!text && files.length === 0) return { success: false, reason: "empty" };

    const title = language === "ar" ? "ملخص للمشاركة" : "Share summary";
    const dialogTitle = files.length > 0
      ? (language === "ar" ? "مشاركة المرفقات والملخص على واتساب" : "Share attachments and summary on WhatsApp")
      : (language === "ar" ? "مشاركة على واتساب" : "Share on WhatsApp");

    if (files.length > 0) {
      return shareTextAndFilesOnWhatsapp(text, files, {
        title,
        dialogTitle,
        keepSeparateFiles: Boolean(payload?.whatsappKeepSeparateFiles),
        ...options,
      });
    }

    return shareTextOnWhatsapp(text, {
      title,
      dialogTitle,
      ...options,
    });
  }, [language]);

  useEffect(() => {
    if (!popup?.whatsappText && !(popup?.whatsappFiles || []).length) return undefined;

    if (popup.whatsappText) {
      void copyTextToClipboard(popup.whatsappText);
    }

    if (!popup.autoShareWhatsapp) return undefined;

    const timer = window.setTimeout(() => {
      void (async () => {
        if (popup.whatsappText) {
          await copyTextToClipboard(popup.whatsappText);
        }
        const text = String(popup.whatsappText || "").trim();
        const files = Array.isArray(popup.whatsappFiles) ? popup.whatsappFiles.filter(isShareableFile) : [];
        if (text && files.length === 0) {
          openWhatsappDirect(text, { shareComposerOnly: true });
          return;
        }
        await shareWhatsappPayload(popup);
      })();
    }, 50);

    return () => window.clearTimeout(timer);
  }, [popup, shareWhatsappPayload]);

  const shareWhatsappFromPopup = useCallback(async () => {
    if (!popup) return;

    const text = String(popup.whatsappText || "").trim();
    const files = Array.isArray(popup.whatsappFiles) ? popup.whatsappFiles.filter(isShareableFile) : [];
    if (text && files.length === 0) {
      openWhatsappDirect(text, { shareComposerOnly: true });
      return;
    }

    const result = await shareWhatsappPayload(popup);

    if (result.success) {
      if (result.textFollowUp === false) {
        setPopup((current) => {
          if (!current) return current;
          return {
            ...current,
            message: language === "ar"
              ? "تم إرسال الصورة. افتح واتساب مرة أخرى وأرسل الملخص المنسوخ إذا لم يظهر."
              : "The photo was shared. Open WhatsApp again and send the copied summary if it did not appear.",
            variant: "warning",
          };
        });
        return;
      }
      if (result.fallback) {
        const downloadedOnly = result.method === "download-files";
        setPopup((current) => {
          if (!current) return current;
          const hasText = Boolean(String(current.whatsappText || "").trim());
          let message;
          if (downloadedOnly && !hasText) {
            message = language === "ar"
              ? "تم تنزيل الصور. افتح واتساب وأرفقها يدوياً."
              : "Photos downloaded. Open WhatsApp and attach them manually.";
          } else if (downloadedOnly) {
            message = language === "ar"
              ? "تم تنزيل المرفقات. افتح واتساب وأرفقها، والصق الملخص إذا لزم."
              : "Attachments downloaded. Open WhatsApp, attach them, and paste the summary if needed.";
          } else {
            message = language === "ar"
              ? "تم فتح واتساب بالملخص. أرفق الصور أو الملفات يدوياً إذا لم تُضمَّن."
              : "WhatsApp opened with the summary. Attach the photos/files manually if they were not included.";
          }
          return {
            ...current,
            message,
            variant: "warning",
          };
        });
      }
      return;
    }

    if (result.reason === "cancelled") return;

    setPopup((current) => {
      if (!current) return current;
      const hasText = Boolean(String(current.whatsappText || "").trim());
      const hasFiles = (current.whatsappFiles || []).length > 0;
      let message;
      if (hasFiles && !hasText) {
        message = language === "ar"
          ? "تعذر مشاركة الصور على واتساب من هذا المتصفح. جرّب من الجوال أو احفظ الصور وأرفقها يدوياً."
          : "Could not share the photos to WhatsApp from this browser. Try from a phone, or save the photos and attach them manually.";
      } else if (hasFiles) {
        message = language === "ar"
          ? "تعذر فتح واتساب بالمرفقات. انسخ الملخص أدناه وأرفق الملفات يدوياً."
          : "Could not open WhatsApp with the attachments. Copy the summary below and attach the files manually.";
      } else {
        message = language === "ar"
          ? "تعذر فتح واتساب. انسخ الملخص أدناه والصقه يدوياً."
          : "Could not open WhatsApp. Copy the summary below and paste manually.";
      }
      return {
        ...current,
        message,
        variant: "warning",
      };
    });
  }, [language, popup, shareWhatsappPayload]);

  const value = useMemo(() => ({ showPopup, closePopup }), [showPopup, closePopup]);

  const hasWhatsappFiles = (popup?.whatsappFiles || []).length > 0;
  const hasWhatsappText = Boolean(String(popup?.whatsappText || "").trim());
  const firstFileType = String(popup?.whatsappFiles?.[0]?.type || popup?.whatsappFiles?.[0]?.name || "").toLowerCase();
  const isSinglePdf = hasWhatsappFiles && popup?.whatsappFiles?.length === 1 && firstFileType.includes("pdf");
  const whatsappHint = hasWhatsappFiles
    ? (hasWhatsappText
      ? (isSinglePdf
        ? (language === "ar"
          ? "تم نسخ الملخص. شارك PDF والملخص على واتساب الآن."
          : "Summary copied. Share the PDF and summary on WhatsApp now.")
        : (language === "ar"
          ? "تم نسخ الملخص. شارك الصورة والملخص على واتساب. على أندرويد تُرسل الصورة أولاً ثم يُفتح الملخص كرسالة."
          : "Summary copied. Share the photo and summary on WhatsApp. On Android the photo goes first, then the summary opens as a message."))
      : (language === "ar"
        ? "الصور جاهزة وفيها التفاصيل. اضغط مشاركة على واتساب."
        : "Photos are ready with the details on the image. Tap Share on WhatsApp."))
    : (language === "ar"
      ? "تم نسخ الملخص. شاركه على واتساب الآن."
      : "Summary copied. Share it on WhatsApp now.");

  const whatsappButtonLabel = isSinglePdf
    ? (language === "ar" ? "مشاركة PDF على واتساب" : "Share PDF on WhatsApp")
    : (language === "ar" ? "مشاركة على واتساب" : "Share on WhatsApp");

  return (
    <AppPopupContext.Provider value={value}>
      {children}
      {popup ? (
        <div className="appPopupOverlay" dir={dir} role="presentation" onClick={() => closePopup(popup.choices?.length ? "no" : "ok")}>
          <div
            className={`appPopupDialog appPopupDialog${String(popup.variant || "info").charAt(0).toUpperCase()}${String(popup.variant || "info").slice(1)}`}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="app-popup-title"
            aria-describedby="app-popup-message"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="app-popup-title">{popup.title}</h2>
            <p id="app-popup-message">{popup.message}</p>
            {popup.choices?.length ? (
              <div className="appPopupActions appPopupChoices">
                {popup.choices.map((choice) => (
                  <button
                    key={choice.id}
                    type="button"
                    className={choice.id === "yes" || choice.id === "ok"
                      ? "modulePrimaryButton"
                      : "moduleInlineButton moduleActionButton appPopupOkButton"}
                    onClick={() => closePopup(choice.id)}
                  >
                    {choice.label}
                  </button>
                ))}
              </div>
            ) : popup.whatsappText || hasWhatsappFiles ? (
              <>
                <p className="appPopupWhatsappHint">{whatsappHint}</p>
                {popup.whatsappText ? (
                  <textarea
                    className="moduleTextArea appPopupWhatsappSummary"
                    rows={7}
                    value={popup.whatsappText}
                    readOnly
                  />
                ) : null}
                <div className="appPopupActions">
                  <button type="button" className="modulePrimaryButton" onClick={() => { void shareWhatsappFromPopup(); }}>
                    {whatsappButtonLabel}
                  </button>
                  <button type="button" className="moduleInlineButton moduleActionButton appPopupOkButton" onClick={() => closePopup("ok")}>
                    {language === "ar" ? "حسناً" : "OK"}
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="modulePrimaryButton appPopupOkButton" onClick={() => closePopup("ok")}>
                {language === "ar" ? "حسناً" : "OK"}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </AppPopupContext.Provider>
  );
}

export function useAppPopup() {
  const context = useContext(AppPopupContext);
  if (!context) {
    throw new Error("useAppPopup must be used within AppPopupProvider.");
  }
  return context;
}
