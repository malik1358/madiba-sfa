import {
  BACKGROUND_GPS_IDLE_MS,
  IDLE_GPS_ACTIVITY_ENTRY_TYPES,
  INACTIVITY_MS,
  INACTIVITY_ALERT_REPEAT_MS,
  areActivityRemindersEnabled,
  getInactivityAlertMessage,
  shouldCaptureIdleGpsPing,
  shouldWarnInactivity,
  ksaDayBounds,
  getKsaDateString,
  logEventTimestamp,
  isWithinActiveWorkSession,
} from "./workdayActivity.js";
import { getSupabaseClient } from "./supabase.js";
import { fetchJsonWithTimeout, resolveAuthSession, withTimeout } from "./authSession.js";

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const FOREGROUND_CHANNEL_ID = "madiba-field-tracking";
const PUSH_ALERTS_CHANNEL_ID = "madiba-push-alerts";
const INACTIVITY_NOTIFICATION_ID = 9045;
const TRACKING_PREFS_PREFIX = "madiba.nativeTracking.";

let trackingTimer = null;
let activeUserId = null;
let cycleInFlight = false;
let appStateListener = null;
let visibilityListener = null;
let nativeGpsServiceActive = false;

export const NATIVE_WORKDAY_READY_EVENT = "madiba-workday-ready";
export const NATIVE_WORKDAY_STOP_EVENT = "madiba-workday-stop";
export const NATIVE_GPS_STATUS_EVENT = "madiba-native-gps-status";

// On-screen breadcrumb for Android field phones: shows the last native GPS start step
// (with a Riyadh timestamp) so a single screenshot reveals where startup stopped.
const NATIVE_GPS_STATUS_STORAGE_KEY = "madiba_native_gps_status";

export function setNativeGpsStatus(text) {
  if (typeof window === "undefined") return;
  const stamp = new Date().toLocaleTimeString("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const detail = `${stamp} ${text}`;
  try {
    window.sessionStorage.setItem(NATIVE_GPS_STATUS_STORAGE_KEY, detail);
  } catch {
    // Ignore storage failures on restricted WebViews.
  }
  window.dispatchEvent(new CustomEvent(NATIVE_GPS_STATUS_EVENT, {
    detail,
  }));
}

export function readNativeGpsStatus() {
  if (typeof window === "undefined") return "";
  try {
    return String(window.sessionStorage.getItem(NATIVE_GPS_STATUS_STORAGE_KEY) || "");
  } catch {
    return "";
  }
}

let cachedNativeGpsPlugin = null;
let lastNativePluginLoadError = null;

function getInjectedCapacitor() {
  if (typeof window === "undefined") return null;
  return window.Capacitor || null;
}

function isAndroidCapacitorRuntime(Capacitor) {
  if (typeof window !== "undefined" && window.androidBridge) return true;
  try {
    if (Capacitor?.getPlatform?.() === "android") return true;
    if (Capacitor?.isNativePlatform?.()) return true;
  } catch {
    // Ignore bridge probing errors.
  }
  return false;
}

function getNativeGpsTrackerPluginSync() {
  // Fully synchronous: never dynamic-import @capacitor/core and never setTimeout.
  // Production on build 3235c6a issued the token at 23:46:27 KSA then sat on
  // "loading native plugin" with no further diag — a setTimeout retry after a brief
  // missing window.Capacitor can stall forever under Android WebView timer throttling.
  if (cachedNativeGpsPlugin) return cachedNativeGpsPlugin;
  lastNativePluginLoadError = null;
  try {
    const Capacitor = getInjectedCapacitor();
    if (!Capacitor) {
      lastNativePluginLoadError = "no_window_capacitor";
      return null;
    }
    if (!isAndroidCapacitorRuntime(Capacitor)) {
      lastNativePluginLoadError = `not_android_runtime platform=${String(Capacitor.getPlatform?.() || "unknown")}`;
      return null;
    }
    const existing = Capacitor.Plugins?.NativeGpsTracker;
    if (existing) {
      cachedNativeGpsPlugin = existing;
      lastNativePluginLoadError = null;
      return cachedNativeGpsPlugin;
    }
    if (typeof Capacitor.registerPlugin !== "function") {
      lastNativePluginLoadError = "no_registerPlugin";
      return null;
    }
    const plugin = Capacitor.registerPlugin("NativeGpsTracker");
    if (!plugin) {
      const headers = Array.isArray(Capacitor.PluginHeaders)
        ? Capacitor.PluginHeaders.map((h) => h?.name).filter(Boolean)
        : [];
      lastNativePluginLoadError = `register_returned_null headers=${headers.join(",") || "none"}`;
      return null;
    }
    cachedNativeGpsPlugin = plugin;
    lastNativePluginLoadError = null;
    return cachedNativeGpsPlugin;
  } catch (err) {
    lastNativePluginLoadError = String(err?.message || err).slice(0, 120);
    return null;
  }
}

function yieldForBridge() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
      return;
    }
    // Microtask only — never setTimeout (can stall forever in Android WebViews).
    Promise.resolve().then(resolve);
  });
}

async function getNativeGpsTrackerPlugin() {
  if (cachedNativeGpsPlugin) return cachedNativeGpsPlugin;
  // A few animation-frame yields if the bridge global is not visible yet.
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const plugin = getNativeGpsTrackerPluginSync();
    if (plugin) return plugin;
    const reason = String(lastNativePluginLoadError || "");
    if (reason !== "no_window_capacitor" && !reason.startsWith("not_android_runtime")) {
      setNativeGpsStatus(`plugin load error: ${reason.slice(0, 80)}`);
      return null;
    }
    setNativeGpsStatus(`waiting for Capacitor bridge (try ${attempt})`);
    await yieldForBridge();
  }
  return null;
}

export async function checkNativeBackgroundLocationStatus() {
  try {
    const plugin = await getNativeGpsTrackerPlugin();
    if (!plugin || typeof plugin.getBackgroundLocationStatus !== "function") {
      return { supported: false, granted: true };
    }
    const result = await plugin.getBackgroundLocationStatus();
    if (typeof result?.granted !== "boolean") {
      return { supported: false, granted: true };
    }
    return {
      supported: true,
      granted: result.granted,
      fineGranted: Boolean(result.fineGranted),
      backgroundGranted: Boolean(result.backgroundGranted),
      sdkInt: Number(result.sdkInt || 0),
    };
  } catch {
    return { supported: false, granted: true };
  }
}

export async function openNativeAppSettings() {
  try {
    const plugin = await getNativeGpsTrackerPlugin();
    if (!plugin || typeof plugin.openAppSettings !== "function") return false;
    await plugin.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

async function fetchNativeGpsToken(accessToken) {
  const { response, payload } = await fetchJsonWithTimeout(
    "/api/gps-ping/token",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    },
    15000,
  );
  if (!response.ok || !payload?.success) {
    return {
      ok: false,
      status: response.status,
      error: String(payload?.error || `http_${response.status}`),
    };
  }
  if (payload.skipped || !payload.token) {
    return {
      ok: false,
      status: response.status,
      error: payload.skipped ? `skipped:${payload.reason || "role_exempt"}` : "missing_token",
    };
  }
  return { ok: true, ...payload };
}

async function reportNativeGpsDiag(accessToken, diag) {
  if (!accessToken) return;
  try {
    await fetchJsonWithTimeout(
      "/api/gps-ping/token",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ diag }),
      },
      8000,
    );
  } catch {
    // Ignore diagnostic failures.
  }
}

const EXACT_ALARM_PROMPT_MAX = 3;
const EXACT_ALARM_PROMPT_MIN_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * Android 12+ delays inexact alarms by minutes on idle phones. Ask the user (at most 3 times, a day
 * apart) to allow "Alarms & reminders" so the 15-minute ping stays on time. Never blocks start.
 */
function maybePromptExactAlarmPermission(plugin, status, userId) {
  try {
    if (!status || status.exactAlarmAllowed !== false) return false;
    if (typeof plugin?.openExactAlarmSettings !== "function") return false;
    const key = `madiba-exact-alarm-prompt-v1:${String(userId || "").toLowerCase()}`;
    let state = { count: 0, lastAt: 0 };
    try {
      state = { ...state, ...JSON.parse(window.localStorage.getItem(key) || "{}") };
    } catch {
      // Ignore a corrupt prompt record.
    }
    const now = Date.now();
    if (state.count >= EXACT_ALARM_PROMPT_MAX) return false;
    if (state.lastAt && now - state.lastAt < EXACT_ALARM_PROMPT_MIN_GAP_MS) return false;
    try {
      window.localStorage.setItem(key, JSON.stringify({ count: state.count + 1, lastAt: now }));
    } catch {
      // Without storage we may prompt again next start; still harmless.
    }
    Promise.resolve(plugin.openExactAlarmSettings()).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

async function startNativeAndroidGpsService(userId) {
  const supabase = getSupabaseClient();
  if (!supabase) return false;

  setNativeGpsStatus("reading login session");
  const session = await resolveAuthSession(supabase, 8000);
  if (!session?.access_token) {
    setNativeGpsStatus("no login session on phone");
    return false;
  }
  if (session.user?.id !== userId) {
    setNativeGpsStatus("session user mismatch");
    return false;
  }

  // Token first so a hung plugin load still leaves a server diag trail.
  setNativeGpsStatus("requesting GPS token");
  const tokenPayload = await fetchNativeGpsToken(session.access_token).catch((err) => ({
    ok: false,
    error: String(err?.message || err),
  }));
  if (!tokenPayload?.ok || !tokenPayload?.token) {
    const reason = String(tokenPayload?.error || "no_token").slice(0, 120);
    setNativeGpsStatus(`no GPS token: ${reason}`);
    await reportNativeGpsDiag(session.access_token, {
      step: "no_token",
      reason,
      status: tokenPayload?.status || null,
    });
    return false;
  }

  setNativeGpsStatus("loading native plugin");
  const plugin = await getNativeGpsTrackerPlugin();
  if (!plugin) {
    const reason = lastNativePluginLoadError || "native plugin missing";
    setNativeGpsStatus(`native plugin missing: ${reason.slice(0, 80)}`);
    await reportNativeGpsDiag(session.access_token, {
      step: "no_plugin",
      reason,
      pluginHeaders: typeof window !== "undefined" && Array.isArray(window.Capacitor?.PluginHeaders)
        ? window.Capacitor.PluginHeaders.map((h) => h?.name).filter(Boolean)
        : [],
      hasAndroidBridge: typeof window !== "undefined" && Boolean(window.androidBridge),
    });
    return false;
  }

  // Write diag before the native bridge call so a hung plugin.start still leaves a server trail.
  await reportNativeGpsDiag(session.access_token, { step: "about_to_start_plugin" });
  setNativeGpsStatus("starting native plugin");

  const apiUrl = `${window.location.origin}/api/gps-ping`;
  try {
    await withTimeout(plugin.start({
      token: tokenPayload.token,
      apiUrl,
      intervalMs: Number(tokenPayload.interval_ms) || 15 * 60 * 1000,
    }), 15000, "PLUGIN_START_TIMEOUT");
    const status = typeof plugin.getStatus === "function"
      ? await withTimeout(plugin.getStatus(), 4000, "PLUGIN_STATUS_TIMEOUT").catch(() => null)
      : null;
    setNativeGpsStatus("native GPS service running");
    const exactAlarmPrompted = maybePromptExactAlarmPermission(plugin, status, userId);
    await reportNativeGpsDiag(session.access_token, {
      step: "plugin_started",
      status,
      exactAlarmPrompted,
    });
    return true;
  } catch (err) {
    setNativeGpsStatus(`native start error: ${String(err?.message || err || "unknown").slice(0, 80)}`);
    await reportNativeGpsDiag(session.access_token, {
      step: "plugin_start_error",
      error: String(err?.message || err || "unknown"),
    });
    return false;
  }
}

export async function isNativeAndroidPlatform() {
  if (typeof window === "undefined") return false;
  try {
    await import("@capacitor/core").catch(() => null);
    const Capacitor = getInjectedCapacitor();
    return isAndroidCapacitorRuntime(Capacitor);
  } catch {
    return false;
  }
}

function prefKey(userId, suffix) {
  return `${TRACKING_PREFS_PREFIX}${userId}.${suffix}`;
}

async function readPrefNumber(userId, suffix) {
  try {
    const { Preferences } = await import("@capacitor/preferences");
    const { value } = await Preferences.get({ key: prefKey(userId, suffix) });
    return Number(value || 0);
  } catch {
    return 0;
  }
}

async function writePrefNumber(userId, suffix, value) {
  try {
    const { Preferences } = await import("@capacitor/preferences");
    await Preferences.set({ key: prefKey(userId, suffix), value: String(value) });
  } catch {
    // Ignore preference write failures.
  }
}

function readCapturedAt(note, createdAt) {
  try {
    const parsed = typeof note === "string" ? JSON.parse(note) : note;
    const capturedAt = Date.parse(String(parsed?.captured_at || ""));
    if (Number.isFinite(capturedAt)) return capturedAt;
  } catch {
    // Fall back to created_at below.
  }
  const fallback = Date.parse(String(createdAt || ""));
  return Number.isFinite(fallback) ? fallback : 0;
}

async function hydrateActivityTimestamps(userId) {
  const supabase = getSupabaseClient();
  if (!supabase) return { lastActivityTs: 0, lastGpsPingTs: 0, workdayEnded: false };

  const reportDate = getKsaDateString();
  const { startIso, endIso } = ksaDayBounds(reportDate);

  const { data, error } = await supabase
    .from("daily_activity_logs")
    .select("entry_type,note,created_at")
    .eq("user_id", userId)
    .in("entry_type", [...IDLE_GPS_ACTIVITY_ENTRY_TYPES, "GPS_PING", "END_OF_DAY"])
    .gte("created_at", startIso)
    .lte("created_at", endIso)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw error;

  let lastGpsPingTs = await readPrefNumber(userId, "lastPing");
  let lastActivityTs = 0;
  let workdayEnded = false;

  (data || []).forEach((row) => {
    const ts = readCapturedAt(row?.note, row?.created_at);
    if (row.entry_type === "END_OF_DAY") workdayEnded = true;
    if (row.entry_type === "GPS_PING") lastGpsPingTs = Math.max(lastGpsPingTs, ts);
    if (IDLE_GPS_ACTIVITY_ENTRY_TYPES.includes(row.entry_type)) {
      lastActivityTs = Math.max(lastActivityTs, ts);
    }
  });

  await writePrefNumber(userId, "lastPing", lastGpsPingTs);
  await writePrefNumber(userId, "lastActivity", lastActivityTs);

  return { lastActivityTs, lastGpsPingTs, workdayEnded };
}

async function captureNativeLocation() {
  const { normalizeGpsCoords } = await import("./geo.js");
  const { Geolocation } = await import("@capacitor/geolocation");
  const position = await Geolocation.getCurrentPosition({
    enableHighAccuracy: true,
    timeout: 15000,
    maximumAge: 0,
  });

  return normalizeGpsCoords(position?.coords);
}

async function postGpsPing(accessToken, location) {
  const { response, payload } = await fetchJsonWithTimeout(
    "/api/gps-ping",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...location,
        source: "native_foreground_service",
        platform: "android",
      }),
    },
    20000,
  );

  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error || "Unable to save GPS ping.");
  }

  if (payload.skipped) return false;
  return true;
}

async function ensureNativePermissions() {
  const { Geolocation } = await import("@capacitor/geolocation");
  await Geolocation.requestPermissions().catch(() => {});

  const { ForegroundService } = await import("@capawesome-team/capacitor-android-foreground-service");
  await ForegroundService.createNotificationChannel({
    id: FOREGROUND_CHANNEL_ID,
    name: "Field tracking",
    description: "Shows when MADIBA is tracking field location during the workday.",
    importance: 3,
  }).catch(() => {});

  await ForegroundService.requestPermissions().catch(() => {});

  const { LocalNotifications } = await import("@capacitor/local-notifications");
  await LocalNotifications.requestPermissions().catch(() => {});
  await LocalNotifications.createChannel({
    id: PUSH_ALERTS_CHANNEL_ID,
    name: "MADIBA alerts",
    description: "Remote push alerts from MADIBA during the workday.",
    importance: 4,
    visibility: 1,
  }).catch(() => {});

  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.requestPermissions().catch(() => {});
}

async function startForegroundServiceNotification() {
  const { ForegroundService, ServiceType } = await import("@capawesome-team/capacitor-android-foreground-service");
  await ForegroundService.startForegroundService({
    id: 1001,
    title: "MADIBA field tracking active",
    body: "Location is checked during your workday for attendance monitoring.",
    smallIcon: "ic_launcher",
    notificationChannelId: FOREGROUND_CHANNEL_ID,
    serviceType: ServiceType.Location,
    silent: true,
  });
}

async function registerPushNotifications(userId) {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  const supabase = getSupabaseClient();
  if (!supabase) return;

  await PushNotifications.addListener("registration", async (event) => {
    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token || !event?.value) return;

      await fetchJsonWithTimeout(
        "/api/push-tokens",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            token: event.value,
            platform: "android",
          }),
        },
        15000,
      );
    } catch {
      // Push token registration is best-effort until Firebase is configured.
    }
  }).catch(() => {});

  await PushNotifications.addListener("registrationError", () => {}).catch(() => {});

  const forwardOfflineDataRefresh = async (notification) => {
    const data = notification?.data || notification?.notification?.data || {};
    if (String(data.type || "") !== "offline_data_refresh") return;
    const { emitOfflineDataRefresh } = await import("./offlineDataRefresh.js");
    emitOfflineDataRefresh(data);
  };

  await PushNotifications.addListener("pushNotificationReceived", (notification) => {
    forwardOfflineDataRefresh(notification).catch(() => {});
  }).catch(() => {});

  await PushNotifications.addListener("pushNotificationActionPerformed", (event) => {
    forwardOfflineDataRefresh(event?.notification || event).catch(() => {});
  }).catch(() => {});

  await PushNotifications.register().catch(() => {});
}

async function maybeShowInactivityNotification(userId, lastActivityTs, loginAt) {
  const lastInactivityAlertTs = await readPrefNumber(userId, "lastInactivityAlert");
  const now = Date.now();

  if (lastInactivityAlertTs && now - lastInactivityAlertTs < INACTIVITY_ALERT_REPEAT_MS) {
    return;
  }

  if (!lastActivityTs || now - lastActivityTs < INACTIVITY_MS) {
    return;
  }

  const language = typeof window !== "undefined"
    && window.localStorage.getItem("madiba-language") === "ar"
    ? "ar"
    : "en";
  const { title, body } = getInactivityAlertMessage(language);

  const { LocalNotifications } = await import("@capacitor/local-notifications");
  await LocalNotifications.schedule({
    notifications: [{
      id: INACTIVITY_NOTIFICATION_ID,
      title,
      body,
      channelId: FOREGROUND_CHANNEL_ID,
      smallIcon: "ic_launcher",
      schedule: { at: new Date(now + 1000) },
    }],
  });

  await writePrefNumber(userId, "lastInactivityAlert", now);
}

async function runTrackingCycle(userId) {
  if (cycleInFlight || !userId) return;
  cycleInFlight = true;

  try {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const session = await resolveAuthSession(supabase, 8000);
    if (!session?.access_token || session.user?.id !== userId) return;

    const { lastActivityTs, lastGpsPingTs, workdayEnded } = await hydrateActivityTimestamps(userId);
    if (workdayEnded) {
      await stopNativeFieldTracking();
      return;
    }

    const reportDate = getKsaDateString();
    const { startIso, endIso } = ksaDayBounds(reportDate);
    const { data: logs } = await supabase
      .from("daily_activity_logs")
      .select("entry_type,note,created_at")
      .eq("user_id", userId)
      .gte("created_at", startIso)
      .lte("created_at", endIso)
      .order("created_at", { ascending: true });

    const loginLog = (logs || []).find((row) => row.entry_type === "MORNING_ATTENDANCE");
    const logoutLog = [...(logs || [])].reverse().find((row) => row.entry_type === "END_OF_DAY");
    const loginAt = loginLog
      ? new Date(logEventTimestamp(loginLog) || loginLog.created_at).toISOString()
      : null;
    const logoutAt = logoutLog
      ? new Date(logEventTimestamp(logoutLog) || logoutLog.created_at).toISOString()
      : null;

    if (!isWithinActiveWorkSession({
      loginAt,
      logoutAt,
      userLogs: logs || [],
    })) {
      return;
    }

    const now = Date.now();
    if (
      !nativeGpsServiceActive
      && shouldCaptureIdleGpsPing({
        now,
        lastActivityTs,
        lastGpsPingTs,
        idleMs: BACKGROUND_GPS_IDLE_MS,
      })
    ) {
      const location = await captureNativeLocation();
      const saved = await postGpsPing(session.access_token, location);
      if (saved) {
        await writePrefNumber(userId, "lastPing", now);
      }
    }

    const [{ data: collections }, { data: orders }, { data: profile }] = await Promise.all([
      supabase
        .from("collection_visits")
        .select("saved_at")
        .eq("created_by", userId)
        .gte("saved_at", startIso)
        .lte("saved_at", endIso),
      supabase
        .from("sales_orders")
        .select("created_at,updated_at,submitted_at")
        .eq("created_by", userId)
        .gte("updated_at", startIso)
        .lte("updated_at", endIso),
      supabase
        .from("profiles")
        .select("activity_reminders_enabled")
        .eq("id", userId)
        .maybeSingle(),
    ]);

    if (
      areActivityRemindersEnabled(profile)
      && shouldWarnInactivity({
        loginAt,
        logoutAt,
        userLogs: logs || [],
        collections: collections || [],
        orders: orders || [],
      })
    ) {
      await maybeShowInactivityNotification(userId, lastActivityTs, loginAt);
    }
  } catch {
    // Native tracking should never block the app shell.
  } finally {
    cycleInFlight = false;
  }
}

async function installResumeListeners(userId) {
  if (!(await isNativeAndroidPlatform())) return;

  if (appStateListener) {
    await appStateListener.remove().catch(() => {});
    appStateListener = null;
  }

  try {
    const { App } = await import("@capacitor/app");
    appStateListener = await App.addListener("appStateChange", ({ isActive }) => {
      if (isActive && activeUserId === userId) {
        runTrackingCycle(userId);
      }
    });
  } catch {
    // Resume catch-up is best-effort when App plugin is unavailable.
  }

  if (typeof document !== "undefined") {
    if (visibilityListener) {
      document.removeEventListener("visibilitychange", visibilityListener);
    }
    visibilityListener = () => {
      if (document.visibilityState === "visible" && activeUserId === userId) {
        runTrackingCycle(userId);
      }
    };
    document.addEventListener("visibilitychange", visibilityListener);
  }
}

function clearJsTrackingState() {
  if (trackingTimer) {
    window.clearInterval(trackingTimer);
    trackingTimer = null;
  }

  if (appStateListener) {
    void appStateListener.remove().catch(() => {});
    appStateListener = null;
  }

  if (visibilityListener && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityListener);
    visibilityListener = null;
  }
}

// Fire-and-forget: never await these from the start path. A hung plugin.stop() blocks the
// Capacitor bridge and prevents plugin.start() from running on the same WebView.
function stopNativePluginsBestEffort() {
  if (typeof window === "undefined") return;
  (async () => {
    try {
      const plugin = await getNativeGpsTrackerPlugin();
      if (plugin && typeof plugin.stop === "function") {
        await withTimeout(plugin.stop(), 3000, "PLUGIN_STOP_TIMEOUT");
      }
    } catch {
      // Ignore native GPS tracker stop failures.
    }
    try {
      const { ForegroundService } = await import("@capawesome-team/capacitor-android-foreground-service");
      await withTimeout(ForegroundService.stopForegroundService(), 3000, "FGS_STOP_TIMEOUT");
    } catch {
      // Ignore stop failures.
    }
  })();
}

export async function startNativeFieldTracking(userId) {
  if (!userId || !(await isNativeAndroidPlatform())) return;
  if (activeUserId === userId && trackingTimer) {
    // JS fallback may be running while native never got a token — retry native only.
    if (nativeGpsServiceActive) {
      setNativeGpsStatus("native GPS already running this session");
      return;
    }
    setNativeGpsStatus("JS tracking running, retrying native service");
    nativeGpsServiceActive = await startNativeAndroidGpsService(userId).catch((err) => {
      setNativeGpsStatus(`native retry crashed: ${String(err?.message || err).slice(0, 80)}`);
      return false;
    });
    return;
  }

  setNativeGpsStatus("starting native GPS");
  // Clear JS timers/listeners only. Do not await plugin.stop() — production showed
  // "stop step timed out, continuing" with zero server diags, which matches a hung
  // native stop holding the Capacitor bridge so plugin.start never runs.
  clearJsTrackingState();
  activeUserId = userId;

  nativeGpsServiceActive = await startNativeAndroidGpsService(userId).catch((err) => {
    setNativeGpsStatus(`native start crashed: ${String(err?.message || err).slice(0, 80)}`);
    return false;
  });
  await ensureNativePermissions().catch(() => {});
  if (!nativeGpsServiceActive) {
    await startForegroundServiceNotification().catch(() => {});
  }
  await registerPushNotifications(userId);
  await installResumeListeners(userId);

  await runTrackingCycle(userId);
  trackingTimer = window.setInterval(() => {
    runTrackingCycle(userId);
  }, CHECK_INTERVAL_MS);
}

export async function stopNativeFieldTracking() {
  clearJsTrackingState();
  activeUserId = null;
  nativeGpsServiceActive = false;
  if (!(await isNativeAndroidPlatform())) return;
  stopNativePluginsBestEffort();
}

export function installNativeFieldTrackingListeners() {
  if (typeof window === "undefined") return () => {};

  const onReady = (event) => {
    const userId = String(event?.detail?.userId || "").trim();
    const enabled = event?.detail?.trackingEnabled !== false;
    if (!userId || !enabled) return;
    startNativeFieldTracking(userId);
  };

  const onStop = () => {
    stopNativeFieldTracking();
  };

  window.addEventListener(NATIVE_WORKDAY_READY_EVENT, onReady);
  window.addEventListener(NATIVE_WORKDAY_STOP_EVENT, onStop);

  return () => {
    window.removeEventListener(NATIVE_WORKDAY_READY_EVENT, onReady);
    window.removeEventListener(NATIVE_WORKDAY_STOP_EVENT, onStop);
    stopNativeFieldTracking();
  };
}
