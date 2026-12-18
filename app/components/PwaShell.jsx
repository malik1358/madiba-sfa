"use client";

import { useEffect, useState } from "react";
import { countPendingOfflineQueue, processOfflineQueue } from "../lib/offlineSyncQueue";
import { ensureMobileSnapshotFresh } from "../lib/mobileDataCache";
import {
  OFFLINE_DATA_REFRESH_EVENT,
  refreshOfflineDeviceData,
} from "../lib/offlineDataRefresh";
import { reportOfflineOrderQueueHeartbeat } from "../lib/offlineOrderQueueHeartbeat";
import { getSupabaseClient } from "../lib/supabase";
import { startCataloguePhotoSync } from "../lib/catalogueOfflineClient";
import { WORKDAY_GATE_READY_EVENT } from "../lib/morningAttendance";

const BACKGROUND_DATA_START_DELAY_MS = 2500;
const CATALOGUE_SYNC_DELAY_MS = 45000;
// Realtime on system_settings is the immediate path. This poll only covers a dropped channel.
const OFFLINE_VERSION_POLL_MS = 120 * 1000;

async function hydrateMobileSnapshotIfMissing() {
  try {
    await ensureMobileSnapshotFresh();
  } catch {
    // Keep using whatever is already saved on the device.
  }
}

export default function PwaShell() {
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return undefined;

    // Do not register a worker. A controlling worker that calls Response.error()
    // turns a page navigation into Chrome's net::ERR_FAILED screen.
    navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(
        registrations.map((registration) => registration.unregister()),
      ))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let started = false;
    let fallbackTimer = 0;
    let catalogueTimer = 0;

    function scheduleCatalogueSync() {
      if (catalogueTimer) return;
      catalogueTimer = window.setTimeout(() => {
        catalogueTimer = 0;
        void Promise.resolve(startCataloguePhotoSync()).catch(() => {});
      }, CATALOGUE_SYNC_DELAY_MS);
    }

    function startBackgroundHydrate() {
      if (started) return;
      started = true;
      window.clearTimeout(fallbackTimer);
      hydrateMobileSnapshotIfMissing();
      scheduleCatalogueSync();
    }

    fallbackTimer = window.setTimeout(startBackgroundHydrate, BACKGROUND_DATA_START_DELAY_MS);
    window.addEventListener(WORKDAY_GATE_READY_EVENT, startBackgroundHydrate);

    const supabase = getSupabaseClient();
    if (!supabase) {
      const onOnline = () => startBackgroundHydrate();
      window.addEventListener("online", onOnline);
      return () => {
        window.clearTimeout(fallbackTimer);
        window.clearTimeout(catalogueTimer);
        window.removeEventListener(WORKDAY_GATE_READY_EVENT, startBackgroundHydrate);
        window.removeEventListener("online", onOnline);
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.access_token && (event === "SIGNED_IN" || event === "INITIAL_SESSION") && started) {
        hydrateMobileSnapshotIfMissing();
        scheduleCatalogueSync();
      }
    });

    const onOnline = () => {
      if (!started) return;
      hydrateMobileSnapshotIfMissing();
      scheduleCatalogueSync();
    };
    window.addEventListener("online", onOnline);

    return () => {
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(catalogueTimer);
      window.removeEventListener(WORKDAY_GATE_READY_EVENT, startBackgroundHydrate);
      subscription.unsubscribe();
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function refreshPendingCount() {
      try {
        const count = await countPendingOfflineQueue();
        if (!cancelled) setPendingCount(count);
      } catch {
        if (!cancelled) setPendingCount(0);
      }
    }

    refreshPendingCount();

    const onQueueChanged = () => refreshPendingCount();
    window.addEventListener("madiba-offline-queue-changed", onQueueChanged);
    window.addEventListener("online", onQueueChanged);

    return () => {
      cancelled = true;
      window.removeEventListener("madiba-offline-queue-changed", onQueueChanged);
      window.removeEventListener("online", onQueueChanged);
    };
  }, []);

  useEffect(() => {
    async function getAccessToken() {
      const supabase = getSupabaseClient();
      if (!supabase) return "";
      const { data: { session } } = await supabase.auth.getSession();
      return session?.access_token || "";
    }

    async function syncNow() {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const accessToken = await getAccessToken();
      await processOfflineQueue(async () => accessToken);
      if (!accessToken) return;
      try {
        await reportOfflineOrderQueueHeartbeat({
          accessToken,
          deviceLabel: typeof navigator !== "undefined" ? String(navigator.userAgent || "").slice(0, 80) : "",
        });
      } catch {
        // Heartbeat is best-effort only.
      }
    }

    syncNow();
    window.addEventListener("online", syncNow);
    const timer = setInterval(syncNow, 30000);

    return () => {
      window.removeEventListener("online", syncNow);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onRefresh = (event) => {
      refreshOfflineDeviceData(event?.detail || {}).catch(() => undefined);
    };
    window.addEventListener(OFFLINE_DATA_REFRESH_EVENT, onRefresh);

    const supabase = getSupabaseClient();
    let cancelled = false;
    let channel = null;
    let timer = 0;
    let started = false;
    let fallbackTimer = 0;

    async function pollVersion() {
      try {
        if (!supabase) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token || cancelled) return;
        const response = await fetch("/api/offline-data-version", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.version) return;
        await refreshOfflineDeviceData(payload);
      } catch {
        // Keep using saved device data if the version check fails.
      }
    }

    function pollVersionIfVisible() {
      if (typeof document !== "undefined" && document.hidden) return;
      pollVersion();
    }

    function startVersionPolling() {
      if (started) return;
      started = true;
      window.clearTimeout(fallbackTimer);
      pollVersionIfVisible();
      timer = window.setInterval(pollVersionIfVisible, OFFLINE_VERSION_POLL_MS);
      document.addEventListener("visibilitychange", pollVersionIfVisible);
    }

    window.addEventListener(WORKDAY_GATE_READY_EVENT, startVersionPolling);
    fallbackTimer = window.setTimeout(startVersionPolling, BACKGROUND_DATA_START_DELAY_MS);

    if (supabase) {
      channel = supabase
        .channel("offline-data-version")
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "system_settings",
            filter: "setting_key=eq.offline_data_version_v1",
          },
          (message) => {
            try {
              const payload = JSON.parse(message?.new?.setting_value || "null");
              if (payload) refreshOfflineDeviceData(payload).catch(() => undefined);
            } catch {
              pollVersion();
            }
          },
        )
        .subscribe();
    }

    return () => {
      cancelled = true;
      started = true;
      window.clearTimeout(fallbackTimer);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", pollVersionIfVisible);
      window.removeEventListener(OFFLINE_DATA_REFRESH_EVENT, onRefresh);
      window.removeEventListener(WORKDAY_GATE_READY_EVENT, startVersionPolling);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.dataset.offlineQueue = String(pendingCount);
  }, [pendingCount]);

  return null;
}
