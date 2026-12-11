"use client";

import { useEffect, useRef, useState } from "react";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { shouldEnableBackgroundGps, shouldRequireGpsAccessGate, shouldShowWorkdayInactivityDialog } from "../lib/moduleAccess";
import { getSupabaseClient } from "../lib/supabase";
import { resolveAuthSession } from "../lib/authSession";
import { translate, useAppLanguage } from "../lib/appLanguage";
import { autoCloseForgottenWorkdays, BACKGROUND_GPS_IDLE_MS, IDLE_GPS_ACTIVITY_ENTRY_TYPES, shouldCaptureIdleGpsPing } from "../lib/workdayActivity";
import {
  checkNativeBackgroundLocationStatus,
  isNativeAndroidPlatform,
  NATIVE_WORKDAY_READY_EVENT,
  openNativeAppSettings,
  setNativeGpsStatus,
} from "../lib/nativeFieldTracking";
import {
  isAndroidBatteryRestricted,
  openAndroidBatterySettings,
  requestAndroidBatteryUnrestricted,
} from "../lib/androidBatteryOptimization";
import { evaluateNativeAndroidApkVersion } from "../lib/androidAppVersion";
import AndroidApkUpdateRequired from "./AndroidApkUpdateRequired";
import WorkdayInactivityPrompt from "./WorkdayInactivityPrompt";
import LunchInSuggestionPrompt from "./LunchInSuggestionPrompt";
import LunchPunchNoonPrompt from "./LunchPunchNoonPrompt";
import LoginAtFirstCustomerPrompt from "./LoginAtFirstCustomerPrompt";
import { buildGpsActivityNote, formatGpsFailureMessage, probeGpsLocationWithRetries, resolveGpsCapturePlatform } from "../lib/geo";
import { hasMorningAttendanceToday, isMorningAttendanceRequiredForRole, MORNING_ATTENDANCE_COMPLETE_EVENT, readGateReadyState, writeGateReadyState } from "../lib/morningAttendance";
import { usePopupMessages } from "../hooks/usePopupMessages";

const TEXT = {
  checking: { en: "Checking morning attendance...", ar: "جاري التحقق من حضور الصباح..." },
  capturing: { en: "Capturing GPS for morning attendance...", ar: "جاري التقاط GPS لحضور الصباح..." },
  title: { en: "Morning Attendance Required", ar: "حضور الصباح مطلوب" },
  description: { en: "You must complete morning attendance before starting work today.", ar: "يجب تسجيل حضور الصباح قبل بدء العمل اليوم." },
  gpsHelp: { en: "Allow location access to auto-capture GPS and continue.", ar: "اسمح بالوصول إلى الموقع لالتقاط GPS تلقائياً والمتابعة." },
  retry: { en: "Retry Attendance", ar: "إعادة محاولة الحضور" },
  locationUnsupported: { en: "Geolocation is not supported on this device.", ar: "خدمة تحديد الموقع غير مدعومة على هذا الجهاز." },
  locationFailed: { en: "Unable to read GPS location. Please allow location and retry.", ar: "تعذر قراءة موقع GPS. يرجى السماح بالموقع وإعادة المحاولة." },
  logsUnavailableBypass: {
    en: "Attendance log table is unavailable. Access is allowed, but attendance logging is temporarily disabled.",
    ar: "جدول سجلات الحضور غير متاح. تم السماح بالدخول، لكن تسجيل الحضور معطل مؤقتاً.",
  },
  sessionCheckFailed: {
    en: "Unable to verify attendance status right now. You can continue, but attendance may not be recorded.",
    ar: "تعذر التحقق من حضور الصباح الآن. يمكنك المتابعة، لكن قد لا يتم تسجيل الحضور.",
  },
  batteryTitle: { en: "Battery must be Unrestricted", ar: "يجب ضبط البطارية على غير مقيد" },
  batteryDescription: {
    en: "MADIBA needs unrestricted battery access on this phone so idle GPS tracking works while you are in the field. Open settings, choose MADIBA SFA, and set Battery to Unrestricted, then tap Check again.",
    ar: "يحتاج MADIBA إلى وصول غير مقيد للبطارية على هذا الهاتف حتى يعمل تتبع GPS أثناء العمل. افتح الإعدادات، اختر MADIBA SFA، واضبط البطارية على غير مقيد، ثم اضغط تحقق مرة أخرى.",
  },
  openBatterySettings: { en: "Open battery settings", ar: "فتح إعدادات البطارية" },
  allowUnrestrictedBattery: { en: "Allow unrestricted battery", ar: "السماح ببطارية غير مقيدة" },
  checkBatteryAgain: { en: "Check again", ar: "تحقق مرة أخرى" },
  backgroundLocationTitle: { en: "Allow location all the time", ar: "السماح بالموقع طوال الوقت" },
  backgroundLocationDescription: {
    en: "MADIBA SFA requires Location permission set to \"Allow all the time\" so 15-minute GPS tracking works in the background. Tap Open app settings → Permissions → Location → Allow all the time, then return and tap Check again.",
    ar: "يتطلب تطبيق MADIBA SFA ضبط إذن الموقع على «السماح طوال الوقت» حتى يعمل تتبع GPS كل 15 دقيقة في الخلفية. اضغط «فتح إعدادات التطبيق» ← الأذونات ← الموقع ← السماح طوال الوقت، ثم عُد واضغط «تحقق مرة أخرى».",
  },
  openAppSettings: { en: "Open app settings", ar: "فتح إعدادات التطبيق" },
  checkingBattery: { en: "Checking battery settings...", ar: "جاري التحقق من إعدادات البطارية..." },
  locationTitle: { en: "Location access required", ar: "الوصول إلى الموقع مطلوب" },
  locationDescription: {
    en: "MADIBA cannot work without GPS. Allow location access for this app in your browser or phone settings, then tap Check again.",
    ar: "لا يمكن لـ MADIBA العمل بدون GPS. اسمح بالوصول إلى الموقع لهذا التطبيق في المتصفح أو إعدادات الهاتف، ثم اضغط تحقق مرة أخرى.",
  },
  checkingLocation: { en: "Checking location access...", ar: "جاري التحقق من الوصول إلى الموقع..." },
  checkLocationAgain: { en: "Check location again", ar: "تحقق من الموقع مرة أخرى" },
  locationPermissionDenied: {
    en: "Location is blocked for this website. Phone GPS can be on while Safari still blocks MADIBA. Allow Location for this site, then tap Check again.",
    ar: "إذن الموقع محظور لهذا الموقع. قد يكون GPS الهاتف مفعلاً بينما Safari يحظر MADIBA. اسمح بالموقع لهذا الموقع ثم اضغط تحقق مرة أخرى.",
  },
  locationUnsupported: { en: "Geolocation is not supported on this device.", ar: "خدمة تحديد الموقع غير مدعومة على هذا الجهاز." },
  locationUnavailable: {
    en: "Unable to read GPS right now. Move to an open area and try again.",
    ar: "تعذر قراءة GPS الآن. انتقل إلى منطقة مفتوحة وحاول مرة أخرى.",
  },
};

async function captureLocation() {
  return probeGpsLocationWithRetries();
}

function gpsVerifiedStorageKey(userId) {
  return `madiba-sfa:gps-verified:${userId}`;
}

function isGpsVerifiedForSession(userId) {
  if (typeof window === "undefined" || !userId) return false;
  try {
    return window.sessionStorage.getItem(gpsVerifiedStorageKey(userId)) === "1";
  } catch {
    return false;
  }
}

function markGpsVerifiedForSession(userId) {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.sessionStorage.setItem(gpsVerifiedStorageKey(userId), "1");
  } catch {
    // Ignore storage failures.
  }
}

function clearGpsVerifiedForSession(userId) {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.sessionStorage.removeItem(gpsVerifiedStorageKey(userId));
  } catch {
    // Ignore storage failures.
  }
}

function readCapturedAt(note, fallbackDate) {
  try {
    const parsed = JSON.parse(String(note || ""));
    const capturedAt = parsed?.captured_at || fallbackDate;
    const ts = new Date(capturedAt).getTime();
    return Number.isFinite(ts) ? ts : 0;
  } catch {
    const ts = new Date(fallbackDate || "").getTime();
    return Number.isFinite(ts) ? ts : 0;
  }
}

const BACKGROUND_GPS_CHECK_MS = 5 * 60 * 1000;
const ACCESS_LOADING_MAX_MS = 4000;

function backgroundGpsStorageKey(userId, suffix) {
  return `madiba-sfa:bg-gps:${userId}:${suffix}`;
}

function readStoredTimestamp(userId, suffix) {
  if (typeof window === "undefined" || !userId) return 0;
  try {
    const ts = Number(window.sessionStorage.getItem(backgroundGpsStorageKey(userId, suffix)) || 0);
    return Number.isFinite(ts) ? ts : 0;
  } catch {
    return 0;
  }
}

function writeStoredTimestamp(userId, suffix, value) {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.sessionStorage.setItem(backgroundGpsStorageKey(userId, suffix), String(value));
  } catch {
    // Ignore storage failures.
  }
}

function withTimeout(promise, timeoutMs, timeoutMessage = "REQUEST_TIMEOUT") {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    }),
  ]);
}

async function getSessionWithTimeout(supabase, timeoutMs = 15000) {
  const { data, error } = await withTimeout(
    supabase.auth.getSession(),
    timeoutMs,
    "SESSION_TIMEOUT",
  );
  if (error) throw error;
  return data?.session || null;
}

export default function MorningAttendanceGate({
  children,
  requireMorningAttendance = true,
  enableBackgroundGps = true,
}) {
  const { language, dir } = useAppLanguage();
  const { access, loading: accessLoading } = useModuleAccess();
  const t = translate(language, TEXT);
  const roleNeedsAttendance = isMorningAttendanceRequiredForRole(access.role);
  const attendanceRequired = requireMorningAttendance && roleNeedsAttendance;
  const backgroundGpsEnabled = enableBackgroundGps && shouldEnableBackgroundGps(access.role);
  const batteryCheckRequired = shouldRequireGpsAccessGate(access.role);
  const locationCheckRequired = shouldRequireGpsAccessGate(access.role);
  const [checking, setChecking] = useState(requireMorningAttendance);
  const nativeStartRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const [accessLoadTimedOut, setAccessLoadTimedOut] = useState(false);
  const [ready, setReady] = useState(!requireMorningAttendance);
  const [attendanceComplete, setAttendanceComplete] = useState(!requireMorningAttendance);
  const [batteryReady, setBatteryReady] = useState(false);
  const [checkingBattery, setCheckingBattery] = useState(false);
  const [locationReady, setLocationReady] = useState(false);
  const [backgroundLocationBlocked, setBackgroundLocationBlocked] = useState(false);
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [apkVersionReady, setApkVersionReady] = useState(true);
  const [checkingApkVersion, setCheckingApkVersion] = useState(false);
  const [apkVersionState, setApkVersionState] = useState(null);
  const [nativeAndroidApp, setNativeAndroidApp] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  usePopupMessages({ error, warnings: warning ? [warning] : [] });
  const autoPingInFlightRef = useRef(false);
  const lastGpsPingAtRef = useRef(0);
  const lastActivityAtRef = useRef(0);
  const workdayCheckDoneRef = useRef(false);
  const accessPending = accessLoading && !accessLoadTimedOut;

  async function syncAttendanceState(userId) {
    const supabase = getSupabaseClient();
    if (!supabase || !userId) return false;

    const hasAttendance = await withTimeout(
      hasMorningAttendanceToday(supabase, userId),
      15000,
      "ATTENDANCE_CHECK_TIMEOUT",
    );
    setAttendanceComplete(hasAttendance);
    writeGateReadyState(userId, hasAttendance);
    if (hasAttendance) {
      hydrateActivityTimestamps(userId).catch(() => {});
    }
    return hasAttendance;
  }

  async function verifyApkVersion() {
    const isNative = await isNativeAndroidPlatform();
    setNativeAndroidApp(isNative);
    if (!isNative) {
      setApkVersionReady(true);
      setApkVersionState(null);
      return true;
    }

    setCheckingApkVersion(true);
    try {
      const result = await evaluateNativeAndroidApkVersion();
      setApkVersionState(result);
      const allowed = !result.outdated;
      setApkVersionReady(allowed);
      return allowed;
    } catch {
      setApkVersionReady(true);
      setApkVersionState(null);
      return true;
    } finally {
      setCheckingApkVersion(false);
    }
  }

  async function verifyLocationAccess(hasActiveSession = true, options = {}) {
    const forceRecheck = options.force === true;

    if (!locationCheckRequired || !hasActiveSession) {
      setBackgroundLocationBlocked(false);
      setLocationReady(true);
      setLocationError("");
      return true;
    }

    const bgLocation = await checkNativeBackgroundLocationStatus();
    if (bgLocation.supported && !bgLocation.granted) {
      setBackgroundLocationBlocked(true);
      setLocationReady(false);
      setLocationError(t("backgroundLocationDescription"));
      return false;
    }
    setBackgroundLocationBlocked(false);

    let userId = "";
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const session = await getSessionWithTimeout(supabase);
        userId = session?.user?.id || "";
      } catch {
        userId = "";
      }
    }

    if (!forceRecheck && userId && isGpsVerifiedForSession(userId)) {
      setLocationReady(true);
      setLocationError("");
      return true;
    }

    if (!options.background) {
      setCheckingLocation(true);
      setLocationError("");
    }

    try {
      await probeGpsLocationWithRetries({ attempts: 2, timeoutMs: 6000, retryDelayMs: 1000 });
      if (userId) markGpsVerifiedForSession(userId);
      setLocationReady(true);
      setLocationError("");
      return true;
    } catch (err) {
      if (options.background) {
        return false;
      }
      if (userId) clearGpsVerifiedForSession(userId);
      setLocationError(formatGpsFailureMessage(err, language) || t("locationFailed"));
      setLocationReady(false);
      return false;
    } finally {
      setCheckingLocation(false);
    }
  }

  async function verifyBatteryAccess() {
    if (!batteryCheckRequired) {
      setBatteryReady(true);
      return true;
    }

    setCheckingBattery(true);
    try {
      const restricted = await isAndroidBatteryRestricted();
      setBatteryReady(!restricted);
      return !restricted;
    } catch {
      setBatteryReady(true);
      return true;
    } finally {
      setCheckingBattery(false);
    }
  }

  function openWorkdayGate(userId, hasAttendance) {
    if (userId) writeGateReadyState(userId, hasAttendance);
    setAttendanceComplete(hasAttendance);
    setLocationReady(true);
    setBatteryReady(true);
    setApkVersionReady(true);
    setReady(true);
    setChecking(false);
    setWarning("");
    workdayCheckDoneRef.current = true;
  }

  function continueAccessChecksInBackground(hasActiveSession) {
    verifyLocationAccess(hasActiveSession, { background: true }).catch(() => {});
    verifyBatteryAccess().catch(() => {});
    verifyApkVersion().catch(() => {});
  }

  async function refreshWorkdayState(options = {}) {
    const forceRecheck = options.force === true;
    const attendanceOnly = options.attendanceOnly === true;
    const supabase = getSupabaseClient();
    let session = null;

    if (supabase) {
      try {
        session = await getSessionWithTimeout(supabase, attendanceOnly ? 8000 : 15000);
      } catch {
        session = null;
      }
    }

    const userId = session?.user?.id || "";
    const hasActiveSession = Boolean(userId);
    const cachedGate = !forceRecheck && userId ? readGateReadyState(userId) : null;

    if (cachedGate?.attendanceComplete) {
      openWorkdayGate(userId, true);
      if (userId) {
        syncAttendanceState(userId).catch(() => {});
        hydrateActivityTimestamps(userId).catch(() => {});
      }
      if (!attendanceOnly) {
        continueAccessChecksInBackground(hasActiveSession);
        autoCloseForgottenWorkdays(supabase, userId).catch(() => {});
      }
      return;
    }

    if (userId && attendanceRequired) {
      try {
        const hasAttendance = await withTimeout(
          hasMorningAttendanceToday(supabase, userId),
          8000,
          "ATTENDANCE_CHECK_TIMEOUT",
        );
        if (hasAttendance) {
          openWorkdayGate(userId, true);
          hydrateActivityTimestamps(userId).catch(() => {});
          if (!attendanceOnly) {
            continueAccessChecksInBackground(hasActiveSession);
            autoCloseForgottenWorkdays(supabase, userId).catch(() => {});
          }
          return;
        }
      } catch (err) {
        const message = String(err?.message || "");
        if (message === "ATTENDANCE_CHECK_TIMEOUT" && cachedGate) {
          openWorkdayGate(userId, Boolean(cachedGate.attendanceComplete));
          syncAttendanceState(userId).catch(() => {});
          return;
        }
      }
    }

    if (attendanceOnly) {
      return;
    }

    const locationOk = await verifyLocationAccess(hasActiveSession);
    if (!locationOk) {
      setReady(false);
      setChecking(false);
      return;
    }

    const batteryOk = await verifyBatteryAccess();
    if (!batteryOk) {
      setReady(false);
      setChecking(false);
      return;
    }

    const apkOk = await verifyApkVersion();
    if (!apkOk) {
      setReady(false);
      setChecking(false);
      return;
    }

    if (!supabase) {
      setAttendanceComplete(true);
      setReady(true);
      setChecking(false);
      return;
    }

    setChecking(true);
    setError("");
    setWarning("");

    try {
      if (!session?.user?.id) {
        try {
          session = await getSessionWithTimeout(supabase);
        } catch {
          session = null;
        }
      }

      if (!session?.user?.id) {
        setLocationReady(true);
        setAttendanceComplete(true);
        setReady(true);
        workdayCheckDoneRef.current = true;
        return;
      }

      autoCloseForgottenWorkdays(supabase, session.user.id).catch(() => {
        // Do not block access if auto-close fails.
      });

      if (!attendanceRequired) {
        setAttendanceComplete(true);
        if (!roleNeedsAttendance) writeGateReadyState(session.user.id, true);
        setReady(true);
        workdayCheckDoneRef.current = true;
        return;
      }

      setAttendanceComplete(false);
      writeGateReadyState(session.user.id, false);
      setReady(true);
      setWarning("");
      workdayCheckDoneRef.current = true;
    } catch (err) {
      const message = String(err.message || "");
      if (message === "SESSION_TIMEOUT" || message === "ATTENDANCE_CHECK_TIMEOUT") {
        const cached = userId ? readGateReadyState(userId) : null;
        setAttendanceComplete(cached?.attendanceComplete ?? false);
        setReady(true);
        workdayCheckDoneRef.current = true;
        if (userId) {
          syncAttendanceState(userId).catch(() => {});
        }
        return;
      }
      setError(err.message || t("sessionCheckFailed"));
      setAttendanceComplete(false);
      setReady(false);
    } finally {
      setChecking(false);
    }
  }

  async function captureBackgroundPing(sessionUserId) {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const location = await captureLocation();
    const nowIso = new Date().toISOString();
    const platform = await resolveGpsCapturePlatform();

    const payload = {
      user_id: sessionUserId,
      entry_type: "GPS_PING",
      note: buildGpsActivityNote("GPS_PING", location, {
        captured_at: nowIso,
        source: "web_idle",
        platform,
      }),
    };

    const { error: insertError } = await supabase.from("daily_activity_logs").insert(payload);
    if (insertError) throw insertError;

    const capturedTs = new Date(nowIso).getTime();
    lastGpsPingAtRef.current = capturedTs;
    writeStoredTimestamp(sessionUserId, "lastPing", capturedTs);
  }

  async function hydrateActivityTimestamps(sessionUserId) {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const start = new Date();
    start.setHours(0, 0, 0, 0);

    const { data, error: latestError } = await supabase
      .from("daily_activity_logs")
      .select("entry_type,note,created_at")
      .eq("user_id", sessionUserId)
      .in("entry_type", [...IDLE_GPS_ACTIVITY_ENTRY_TYPES, "GPS_PING"])
      .gte("created_at", start.toISOString())
      .order("created_at", { ascending: false })
      .limit(200);

    if (latestError) return;

    let lastGpsPingTs = readStoredTimestamp(sessionUserId, "lastPing");
    let lastActivityTs = 0;

    (data || []).forEach((row) => {
      const ts = readCapturedAt(row?.note, row?.created_at);
      if (row.entry_type === "GPS_PING") {
        lastGpsPingTs = Math.max(lastGpsPingTs, ts);
      }
      if (IDLE_GPS_ACTIVITY_ENTRY_TYPES.includes(row.entry_type)) {
        lastActivityTs = Math.max(lastActivityTs, ts);
      }
    });

    lastGpsPingAtRef.current = lastGpsPingTs;
    lastActivityAtRef.current = lastActivityTs;
    writeStoredTimestamp(sessionUserId, "lastPing", lastGpsPingTs);
    writeStoredTimestamp(sessionUserId, "lastActivity", lastActivityTs);
  }

  async function maybeCaptureBackgroundPing() {
    if (autoPingInFlightRef.current) return;

    const supabase = getSupabaseClient();
    if (!supabase) return;

    autoPingInFlightRef.current = true;
    try {
      const {
        data: { session },
      } = await withTimeout(
        supabase.auth.getSession(),
        10000,
        "SESSION_TIMEOUT",
      );

      const userId = session?.user?.id;
      if (!userId) return;

      await hydrateActivityTimestamps(userId);

      const now = Date.now();
      const lastActivityTs = Math.max(
        lastActivityAtRef.current || 0,
        readStoredTimestamp(userId, "lastActivity"),
      );
      const lastGpsPingTs = Math.max(
        lastGpsPingAtRef.current || 0,
        readStoredTimestamp(userId, "lastPing"),
      );

      if (!shouldCaptureIdleGpsPing({ now, lastActivityTs, lastGpsPingTs, idleMs: BACKGROUND_GPS_IDLE_MS })) {
        return;
      }

      await captureBackgroundPing(userId);
    } catch {
      // Ignore background GPS failures; user can continue working.
    } finally {
      autoPingInFlightRef.current = false;
    }
  }

  useEffect(() => {
    let cancelled = false;

    isNativeAndroidPlatform().then((isNative) => {
      if (!cancelled) setNativeAndroidApp(isNative);
    });

    verifyApkVersion();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!accessLoading) {
      setAccessLoadTimedOut(false);
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setAccessLoadTimedOut(true);
    }, ACCESS_LOADING_MAX_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [accessLoading]);

  useEffect(() => {
    if (accessPending) return undefined;

    if (!batteryCheckRequired) {
      setBatteryReady(true);
      return undefined;
    }

    verifyBatteryAccess();
    return undefined;
  }, [accessPending, batteryCheckRequired]);

  useEffect(() => {
    if (accessPending) return undefined;

    if (!locationCheckRequired) {
      setLocationReady(true);
      return undefined;
    }

    return undefined;
  }, [accessPending, locationCheckRequired]);

  useEffect(() => {
    if (accessPending) {
      refreshWorkdayState({ attendanceOnly: true });

      const safetyTimer = window.setTimeout(() => {
        if (workdayCheckDoneRef.current) return;
        setReady(true);
        setChecking(false);
        setLocationReady(true);
        setBatteryReady(true);
        workdayCheckDoneRef.current = true;
      }, 12000);

      return () => {
        window.clearTimeout(safetyTimer);
      };
    }

    if (!attendanceRequired) {
      let cancelled = false;

      async function runAutoClose() {
        const supabase = getSupabaseClient();
        if (!supabase || cancelled) return;

        try {
          const session = await getSessionWithTimeout(supabase);
          if (session?.user?.id && !cancelled) {
            await autoCloseForgottenWorkdays(supabase, session.user.id);
          }
        } catch {
          // Do not block access if auto-close fails.
        }
      }

      async function runBatteryAndAutoClose() {
        if (!batteryCheckRequired && !locationCheckRequired) {
          if (!cancelled) {
            setReady(true);
            setChecking(false);
            setBatteryReady(true);
            setLocationReady(true);
            if (!roleNeedsAttendance) {
              const supabase = getSupabaseClient();
              supabase?.auth.getSession().then(({ data }) => {
                const userId = data?.session?.user?.id;
                if (userId) writeGateReadyState(userId, true);
              }).catch(() => {});
            }
          }
          runAutoClose().catch(() => {});
          verifyApkVersion().catch(() => {});
          return;
        }

        const apkOk = await verifyApkVersion();
        if (cancelled) return;
        if (!apkOk) {
          setReady(false);
          setChecking(false);
          return;
        }

        const batteryOk = await verifyBatteryAccess();
        if (cancelled) return;
        if (!batteryOk) {
          setReady(false);
          setChecking(false);
          return;
        }

        const supabase = getSupabaseClient();
        let hasActiveSession = false;
        if (supabase) {
          try {
            const session = await getSessionWithTimeout(supabase);
            hasActiveSession = Boolean(session?.user?.id);
          } catch {
            hasActiveSession = false;
          }
        }

        const locationOk = await verifyLocationAccess(hasActiveSession);
        if (cancelled) return;
        if (!locationOk) {
          setReady(false);
          setChecking(false);
          return;
        }

        runAutoClose().catch(() => {});
        if (!cancelled) {
          setReady(true);
          setChecking(false);
          if (!roleNeedsAttendance) {
            const supabase = getSupabaseClient();
            supabase?.auth.getSession().then(({ data }) => {
              const userId = data?.session?.user?.id;
              if (userId) writeGateReadyState(userId, true);
            }).catch(() => {});
          }
        }
      }

      runBatteryAndAutoClose();

      const safetyTimer = window.setTimeout(() => {
        if (!cancelled) {
          setReady(true);
          setChecking(false);
        }
      }, 12000);

      return () => {
        cancelled = true;
        window.clearTimeout(safetyTimer);
      };
    }

    workdayCheckDoneRef.current = false;
    refreshWorkdayState();

    const safetyTimer = window.setTimeout(() => {
      if (workdayCheckDoneRef.current) return;
      setReady(true);
      setChecking(false);
      workdayCheckDoneRef.current = true;
    }, 20000);

    function handleAttendanceComplete() {
      setAttendanceComplete(true);
      const supabase = getSupabaseClient();
      supabase?.auth.getSession().then(({ data }) => {
        const userId = data?.session?.user?.id;
        if (userId) writeGateReadyState(userId, true);
      }).catch(() => {});
      refreshWorkdayState({ force: true });
    }

    window.addEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleAttendanceComplete);

    return () => {
      window.clearTimeout(safetyTimer);
      window.removeEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleAttendanceComplete);
    };
  }, [attendanceRequired, accessPending, batteryCheckRequired, roleNeedsAttendance]);

  useEffect(() => {
    if (!nativeAndroidApp) return undefined;

    let cancelled = false;

    async function recheckOnResume() {
      if (cancelled) return;
      await verifyApkVersion();
    }

    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      recheckOnResume();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleResume);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleResume);
      }
    };
  }, [nativeAndroidApp]);

  useEffect(() => {
    if (!locationCheckRequired || accessPending) return undefined;
    if (locationReady && !nativeAndroidApp) return undefined;

    let cancelled = false;

    async function recheckOnResume() {
      if (cancelled) return;
      await verifyLocationAccess(true);
    }

    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      recheckOnResume();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleResume);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleResume);
      }
    };
  }, [locationCheckRequired, locationReady, accessPending]);

  useEffect(() => {
    if (!batteryCheckRequired || batteryReady || accessPending) return undefined;

    let cancelled = false;

    async function recheckOnResume() {
      if (cancelled) return;
      await verifyBatteryAccess();
    }

    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      recheckOnResume();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleResume);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleResume);
      }
    };
  }, [batteryCheckRequired, batteryReady, accessPending]);

  useEffect(() => {
    if (!backgroundGpsEnabled) return undefined;

    const backgroundGpsReady = (attendanceRequired ? attendanceComplete : ready)
      && batteryReady
      && apkVersionReady
      && locationReady;
    if (!backgroundGpsReady) return undefined;

    let cancelled = false;

    async function startBackgroundGps() {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      try {
        const session = await getSessionWithTimeout(supabase);
        const userId = session?.user?.id;
        if (!userId || cancelled) return;

        await hydrateActivityTimestamps(userId);
      } catch {
        // Background GPS should not block page access.
      }
    }

    startBackgroundGps();

    const timer = window.setInterval(() => {
      maybeCaptureBackgroundPing();
    }, BACKGROUND_GPS_CHECK_MS);

    let focusTimer = 0;
    const handleVisibleOrFocused = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        maybeCaptureBackgroundPing();
      }, 1000);
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibleOrFocused);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleVisibleOrFocused);
      window.addEventListener("online", handleVisibleOrFocused);
    }

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(focusTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibleOrFocused);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleVisibleOrFocused);
        window.removeEventListener("online", handleVisibleOrFocused);
      }
    };
  }, [backgroundGpsEnabled, attendanceRequired, attendanceComplete, ready, batteryReady, apkVersionReady, locationReady]);

  // Android-only breadcrumb: which readiness flag is holding back native GPS start.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    let cancelled = false;
    isNativeAndroidPlatform().then((native) => {
      if (cancelled || !native) return;
      const blockers = [];
      if (!ready) blockers.push("gate not ready");
      if (!batteryReady) blockers.push("battery not unrestricted");
      if (!apkVersionReady) blockers.push("APK version check");
      if (!backgroundGpsEnabled) blockers.push("GPS disabled for role");
      if (attendanceRequired && !attendanceComplete) blockers.push("attendance not done");
      if (!locationReady) blockers.push("location not ready");
      setNativeGpsStatus(blockers.length ? `waiting: ${blockers.join(", ")}` : "gate ready, starting GPS");
    });
    return () => {
      cancelled = true;
    };
  }, [ready, batteryReady, apkVersionReady, backgroundGpsEnabled, attendanceRequired, attendanceComplete, locationReady]);

  // Send the native start event once per mount. Location/battery re-checks flip these flags on resume,
  // so the loop must not be cancelled by dependency changes; it only stops on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || !batteryReady || !apkVersionReady || !backgroundGpsEnabled || typeof window === "undefined") return;
    if (attendanceRequired && !attendanceComplete) return;
    if (nativeStartRequestedRef.current) return;

    const supabase = getSupabaseClient();
    if (!supabase) return;
    nativeStartRequestedRef.current = true;

    // Timeout-protected session lookup: a bare auth.getSession() can hang in the Android WebView and never send the start event.
    (async () => {
      for (let attempt = 1; attempt <= 30; attempt += 1) {
        if (!mountedRef.current) return;
        setNativeGpsStatus(`checking login session (try ${attempt})`);
        const session = await resolveAuthSession(supabase, 8000).catch(() => null);
        if (!mountedRef.current) return;
        const userId = session?.user?.id;
        if (userId) {
          setNativeGpsStatus(`start event sent (try ${attempt})`);
          window.dispatchEvent(new CustomEvent(NATIVE_WORKDAY_READY_EVENT, {
            detail: { userId, trackingEnabled: true },
          }));
          return;
        }
        setNativeGpsStatus(`waiting for login session (try ${attempt})`);
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      nativeStartRequestedRef.current = false;
    })();
  }, [backgroundGpsEnabled, attendanceComplete, attendanceRequired, ready, batteryReady, apkVersionReady, locationReady]);

  const batteryGateReady = !batteryCheckRequired || batteryReady;
  const locationGateReady = !locationCheckRequired || locationReady;
  const accessGateReady = ready && batteryGateReady && apkVersionReady && locationGateReady;

  if (accessPending && requireMorningAttendance) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{t("checking")}</h2>
            </div>
          </section>
        </div>
      </main>
    );
  }

  if (accessGateReady) {
    return (
      <>
        {shouldShowWorkdayInactivityDialog(access.role, { collectionOnly: access.collectionOnly })
          && attendanceRequired
          && attendanceComplete
          ? <WorkdayInactivityPrompt />
          : null}
        <LunchPunchNoonPrompt />
        <LunchInSuggestionPrompt />
        <LoginAtFirstCustomerPrompt />
        {children}
      </>
    );
  }

  if (nativeAndroidApp && !apkVersionReady) {
    return (
      <AndroidApkUpdateRequired
        currentVersion={apkVersionState?.current}
        minimum={apkVersionState?.minimum}
        checking={checkingApkVersion}
        onRecheck={() => verifyApkVersion()}
      />
    );
  }

  if (locationCheckRequired && !locationReady) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>
                {checkingLocation
                  ? t("checkingLocation")
                  : backgroundLocationBlocked
                    ? t("backgroundLocationTitle")
                    : t("locationTitle")}
              </h2>
            </div>
            {!checkingLocation && (
              <>
                <div className="moduleHint">
                  {locationError || (backgroundLocationBlocked ? t("backgroundLocationDescription") : t("locationDescription"))}
                </div>
                <div className="moduleActionRow">
                  {backgroundLocationBlocked ? (
                    <button
                      type="button"
                      className="modulePrimaryButton"
                      onClick={() => openNativeAppSettings()}
                    >
                      {t("openAppSettings")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={backgroundLocationBlocked ? "moduleInlineButton moduleActionButton" : "modulePrimaryButton"}
                    onClick={() => verifyLocationAccess(true, { force: true })}
                  >
                    {t("checkLocationAgain")}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    );
  }

  if (batteryCheckRequired && !batteryReady) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{checkingBattery ? t("checkingBattery") : t("batteryTitle")}</h2>
            </div>
            {!checkingBattery && (
              <>
                <div className="moduleHint">{t("batteryDescription")}</div>
                <div className="moduleActionRow">
                  <button
                    type="button"
                    className="modulePrimaryButton"
                    onClick={() => requestAndroidBatteryUnrestricted().catch(() => openAndroidBatterySettings())}
                  >
                    {t("allowUnrestrictedBattery")}
                  </button>
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    onClick={() => openAndroidBatterySettings()}
                  >
                    {t("openBatterySettings")}
                  </button>
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    onClick={() => verifyBatteryAccess()}
                  >
                    {t("checkBatteryAgain")}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="modulePage" dir={dir}>
      <div className="moduleShell">
        <section className="moduleSection">
          <div className="moduleSectionHeader">
            <h2>{checking ? t("checking") : t("title")}</h2>
          </div>
          {!ready && (checking || !error) ? (
            <div className="moduleHint">{t("checking")}</div>
          ) : null}
          {!checking && error ? (
            <button type="button" className="modulePrimaryButton" onClick={() => refreshWorkdayState()}>
              {t("retry")}
            </button>
          ) : null}
        </section>
      </div>
    </main>
  );
}