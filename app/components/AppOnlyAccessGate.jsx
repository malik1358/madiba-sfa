"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ADMIN_LOGIN_AS_SESSION_KEY, isActiveAdminLoginAsContext } from "../lib/adminLoginAs";
import { LATEST_ANDROID_APK_DOWNLOAD_URL } from "../lib/androidAppVersionPolicy";
import { translate, useAppLanguage } from "../lib/appLanguage";
import { clearAuthSessionCache, fetchJsonWithTimeout, resolveAuthSession, withTimeout } from "../lib/authSession";
import { isPublicCustomerOrderPath } from "../lib/customerOrderLinks.js";
import { getSupabaseClient } from "../lib/supabase";

export const APP_ONLY_VERSION_EVENT = "madiba-app-only-version";
const WEB_RECHECK_MS = 2 * 60 * 1000;

const TEXT = {
  title: { en: "Use the MADIBA app", ar: "استخدم تطبيق MADIBA" },
  message: {
    en: "Your MADIBA app is up to date, so website access is closed for your account. Open the MADIBA app on your phone to continue.",
    ar: "تطبيق MADIBA لديك محدّث، لذلك تم إيقاف الدخول من الموقع لحسابك. افتح تطبيق MADIBA على هاتفك للمتابعة.",
  },
  forcedMessage: {
    en: "Website access is closed for your account. Open the MADIBA app on your phone to continue.",
    ar: "تم إيقاف الدخول من الموقع لحسابك. افتح تطبيق MADIBA على هاتفك للمتابعة.",
  },
  download: { en: "Download the app", ar: "تنزيل التطبيق" },
  back: { en: "Back to sign in", ar: "العودة لتسجيل الدخول" },
};

function isAndroidApp() {
  const capacitor = window.Capacitor;
  return Boolean(window.androidBridge) || capacitor?.getPlatform?.() === "android";
}

function isAdminLoginAs(userId) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(ADMIN_LOGIN_AS_SESSION_KEY) || "null");
    return isActiveAdminLoginAsContext(saved, userId);
  } catch {
    return false;
  }
}

async function readApkVersion() {
  try {
    const app = window.Capacitor?.Plugins?.App || (await import("@capacitor/app")).App;
    const info = await withTimeout(app.getInfo(), 5000, "APP_INFO_TIMEOUT");
    return { versionCode: Number(info?.build) || 0, versionName: String(info?.version || "") };
  } catch {
    return { versionCode: 0, versionName: "" };
  }
}

export default function AppOnlyAccessGate() {
  const pathname = usePathname();
  const { language, dir } = useAppLanguage();
  const t = translate(language, TEXT);
  const [blockedReason, setBlockedReason] = useState("");
  const skip = isPublicCustomerOrderPath(pathname) || pathname === "/privacy";

  useEffect(() => {
    if (skip) return undefined;
    const supabase = getSupabaseClient();
    if (!supabase) return undefined;

    const android = isAndroidApp();
    let cancelled = false;
    let inFlight = false;
    let rerun = false;
    let doneUserId = "";

    async function check() {
      if (cancelled) return;
      if (inFlight) {
        rerun = true;
        return;
      }
      inFlight = true;
      try {
        const session = await resolveAuthSession(supabase, 8000);
        const userId = session?.user?.id;
        if (!userId || !session?.access_token || isAdminLoginAs(userId)) return;
        if (doneUserId === userId) return;

        const version = android ? await readApkVersion() : { versionCode: 0, versionName: "" };
        if (android && !version.versionCode) return;

        const { response, payload } = await fetchJsonWithTimeout("/api/auth/app-only-access", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ platform: android ? "android" : "web", ...version }),
        }, 10000);
        if (cancelled || !response.ok || !payload?.success) return;

        if (payload.applies === false) {
          doneUserId = userId;
          return;
        }

        if (android) {
          doneUserId = userId;
          window.dispatchEvent(new CustomEvent(APP_ONLY_VERSION_EVENT, {
            detail: {
              installedVersionCode: version.versionCode,
              requiredVersionCode: Number(payload.requiredVersionCode) || 0,
            },
          }));
          return;
        }

        if (payload.blocked) {
          setBlockedReason(String(payload.reason || "app_up_to_date"));
          clearAuthSessionCache();
          await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        }
      } catch {
        // A failed check never locks the user out; the next check retries.
      } finally {
        inFlight = false;
        if (rerun && !cancelled) {
          rerun = false;
          check();
        }
      }
    }

    check();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") {
        clearAuthSessionCache();
        Promise.resolve().then(check);
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = android ? 0 : window.setInterval(onVisible, WEB_RECHECK_MS);

    return () => {
      cancelled = true;
      subscription?.unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) window.clearInterval(timer);
    };
  }, [skip]);

  if (!blockedReason) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("title")}
      dir={dir}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "#f1f5f6",
      }}
    >
      <section className="moduleSection" style={{ maxWidth: 420, width: "100%" }}>
        <h2 style={{ marginTop: 0 }}>{t("title")}</h2>
        <p className="moduleHint">{t(blockedReason === "user_forced" ? "forcedMessage" : "message")}</p>
        <div className="moduleActionRow">
          <a className="modulePrimaryButton" href={LATEST_ANDROID_APK_DOWNLOAD_URL} target="_blank" rel="noreferrer">
            {t("download")}
          </a>
          <button
            type="button"
            className="moduleInlineButton moduleActionButton"
            onClick={() => window.location.replace("/")}
          >
            {t("back")}
          </button>
        </div>
      </section>
    </div>
  );
}
