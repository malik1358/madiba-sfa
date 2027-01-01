"use client";

import { useEffect, useState } from "react";
import {
  isAndroidApkUpdateAvailable,
  LATEST_ANDROID_APK_DOWNLOAD_URL,
} from "../lib/androidAppVersionPolicy";
import { translate, useAppLanguage } from "../lib/appLanguage";
import { APP_ONLY_VERSION_EVENT } from "./AppOnlyAccessGate";

const DISMISS_KEY = "madiba_apk_update_banner_dismissed";

const TEXT = {
  message: {
    en: "A new MADIBA app is ready with better GPS tracking.",
    ar: "يتوفر إصدار جديد من تطبيق MADIBA مع تتبع GPS أفضل.",
  },
  download: { en: "Download update", ar: "تنزيل التحديث" },
  later: { en: "Later", ar: "لاحقاً" },
};

export default function AndroidApkUpdateBanner() {
  const { language, dir } = useAppLanguage();
  const t = translate(language, TEXT);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      // Storage may be unavailable; still show the banner.
    }
    setVisible(isAndroidApkUpdateAvailable(window.Capacitor?.PluginHeaders));

    const onVersion = (event) => {
      const { installedVersionCode, requiredVersionCode } = event?.detail || {};
      if (installedVersionCode > 0 && requiredVersionCode > installedVersionCode) setVisible(true);
    };
    window.addEventListener(APP_ONLY_VERSION_EVENT, onVersion);
    return () => window.removeEventListener(APP_ONLY_VERSION_EVENT, onVersion);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
    setVisible(false);
  };

  return (
    <div
      role="region"
      aria-label={t("download")}
      dir={dir}
      style={{
        position: "fixed",
        left: 8,
        right: 8,
        bottom: 28,
        zIndex: 99998,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        padding: "10px 12px",
        borderRadius: 10,
        background: "var(--sfa-table-header)",
        color: "#fff",
        boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
        fontSize: 14,
      }}
    >
      <span style={{ flex: "1 1 180px" }}>{t("message")}</span>
      <a
        href={LATEST_ANDROID_APK_DOWNLOAD_URL}
        target="_blank"
        rel="noreferrer"
        style={{
          padding: "8px 12px",
          borderRadius: 8,
          background: "#fff",
          color: "var(--sfa-table-header)",
          fontWeight: 700,
          textDecoration: "none",
        }}
      >
        {t("download")}
      </a>
      <button
        type="button"
        onClick={dismiss}
        style={{
          padding: "8px 10px",
          borderRadius: 8,
          border: "1px solid rgba(255,255,255,0.6)",
          background: "transparent",
          color: "#fff",
        }}
      >
        {t("later")}
      </button>
    </div>
  );
}
