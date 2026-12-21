"use client";

import { useEffect, useState } from "react";
import { useAppLanguage } from "../lib/appLanguage";
import { isCollectionOnlyAccess } from "../lib/moduleAccess";
import { hasMorningAttendanceToday, MORNING_ATTENDANCE_COMPLETE_EVENT } from "../lib/morningAttendance";
import { getKsaDateString, ksaDayBounds } from "../lib/workdayActivity";
import { getSupabaseClient } from "../lib/supabase";
import { fetchJsonWithTimeout } from "../lib/authSession";
import { parseGpsFromActivityNote, probeGpsLocationWithRetries } from "../lib/geo";
import {
  getCollectorLoginNearCustomerCopy,
  hasShownCollectorLoginNearCustomerPopup,
  markCollectorLoginNearCustomerPopupShown,
  shouldKeepCollectorAwayFromCustomerBanner,
  shouldWarnCollectorLoginAwayFromCustomer,
} from "../lib/collectorLoginNearCustomer";
import { useAppPopup } from "./AppPopupProvider";

const CURRENT_LOCATION_RECHECK_MS = 60 * 1000;

async function checkNearCustomer(accessToken, location) {
  if (!accessToken || !location) return null;
  const params = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
  });
  const { response, payload } = await fetchJsonWithTimeout(`/api/customers/near-login?${params}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }, 12000);
  if (!response.ok || payload?.success !== true) return null;
  return Boolean(payload.nearCustomer);
}

export default function CollectorLoginNearCustomerPrompt() {
  const { language, dir } = useAppLanguage();
  const { showPopup } = useAppPopup();
  const copy = getCollectorLoginNearCustomerCopy();
  const [bannerVisible, setBannerVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let recheckTimer = 0;

    async function evaluateWarning({ probeCurrent = false } = {}) {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      try {
        const { data: { session } } = await supabase.auth.getSession();
        const userId = session?.user?.id;
        const accessToken = session?.access_token;
        if (!userId || !accessToken || cancelled) {
          if (!cancelled) setBannerVisible(false);
          return;
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("role,salesman_code")
          .eq("id", userId)
          .maybeSingle();
        const collectionOnly = isCollectionOnlyAccess({
          role: profile?.role,
          salesmanCode: profile?.salesman_code,
          collectionOnlyMetadata: Boolean(session.user.user_metadata?.collection_only),
        });
        if (!collectionOnly) {
          if (!cancelled) setBannerVisible(false);
          return;
        }

        const attendanceComplete = await hasMorningAttendanceToday(supabase, userId);
        if (!attendanceComplete) {
          if (!cancelled) setBannerVisible(false);
          return;
        }

        const reportDate = getKsaDateString();
        const { startIso, endIso } = ksaDayBounds(reportDate);
        const { data: loginRows } = await supabase
          .from("daily_activity_logs")
          .select("note,created_at")
          .eq("user_id", userId)
          .eq("entry_type", "MORNING_ATTENDANCE")
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: true })
          .limit(1);

        const loginLocation = parseGpsFromActivityNote(loginRows?.[0]?.note);
        const loginNearCustomer = loginLocation
          ? await checkNearCustomer(accessToken, loginLocation)
          : null;
        const warn = shouldWarnCollectorLoginAwayFromCustomer({
          collectionOnly,
          loginLocation,
          nearCustomer: loginNearCustomer,
        });

        if (!warn) {
          if (!cancelled) setBannerVisible(false);
          return;
        }

        let currentlyNearCustomer = null;
        if (probeCurrent) {
          try {
            const current = await probeGpsLocationWithRetries({
              attempts: 1,
              timeoutMs: 8000,
              retryDelayMs: 800,
            });
            currentlyNearCustomer = await checkNearCustomer(accessToken, current);
          } catch {
            currentlyNearCustomer = null;
          }
        }

        if (cancelled) return;

        const keepBanner = shouldKeepCollectorAwayFromCustomerBanner({
          collectionOnly,
          warningActive: true,
          currentlyNearCustomer,
        });
        setBannerVisible(keepBanner);

        if (keepBanner && !hasShownCollectorLoginNearCustomerPopup(userId, reportDate)) {
          markCollectorLoginNearCustomerPopupShown(userId, reportDate);
          showPopup({
            title: language === "ar" ? copy.titleAr : copy.titleEn,
            message: language === "ar" ? copy.bodyAr : copy.bodyEn,
            variant: "warning",
          });
        }
      } catch {
        // Never block the collector if the nearby-customer check fails.
      }
    }

    function scheduleEvaluate(options) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        evaluateWarning(options);
      }, 600);
    }

    scheduleEvaluate({ probeCurrent: true });
    recheckTimer = window.setInterval(() => {
      evaluateWarning({ probeCurrent: true });
    }, CURRENT_LOCATION_RECHECK_MS);

    const handleRefresh = () => scheduleEvaluate({ probeCurrent: true });
    window.addEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleRefresh);
    window.addEventListener("focus", handleRefresh);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(recheckTimer);
      window.removeEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleRefresh);
      window.removeEventListener("focus", handleRefresh);
    };
  }, [copy.bodyAr, copy.bodyEn, copy.titleAr, copy.titleEn, language, showPopup]);

  if (!bannerVisible) return null;

  return (
    <div className="collectorLoginNearCustomerBanner" role="status" dir={dir}>
      {language === "ar" ? copy.bannerAr : copy.bannerEn}
    </div>
  );
}
