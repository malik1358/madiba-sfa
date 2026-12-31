"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabaseClient } from "../lib/supabase";
import { fetchJsonWithTimeout, resolveAuthSession } from "../lib/authSession";
import { MORNING_ATTENDANCE_COMPLETE_EVENT } from "../lib/morningAttendance";
import {
  STALE_ORDER_SUBMIT_BLOCK_REFRESH_EVENT,
  readCachedStaleOrderBlockStatus,
  writeCachedStaleOrderBlockStatus,
} from "../lib/staleOrderSubmitBlock";

const EMPTY_STATUS = {
  enforced: false,
  blocked: false,
  bypassActive: false,
  date: "",
  remainingCount: 0,
  staleCustomers: [],
};

export function useStaleOrderSubmitBlock({ enabled = true } = {}) {
  const [status, setStatus] = useState(EMPTY_STATUS);
  const [loading, setLoading] = useState(false);
  const [userId, setUserId] = useState("");
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || inFlightRef.current) return null;
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    inFlightRef.current = true;
    setLoading(true);
    try {
      const session = await resolveAuthSession(supabase, 8000);
      const uid = session?.user?.id || "";
      const token = session?.access_token || "";
      if (!uid || !token) {
        setUserId("");
        setStatus(EMPTY_STATUS);
        return null;
      }
      setUserId(uid);

      const cached = readCachedStaleOrderBlockStatus(uid);
      if (cached) {
        setStatus(cached);
      }

      const { response, payload } = await fetchJsonWithTimeout("/api/salesman-stale-order-block", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      }, 15000);

      if (response.ok && payload?.success === true) {
        const next = {
          enforced: Boolean(payload.enforced),
          blocked: Boolean(payload.blocked),
          bypassActive: Boolean(payload.bypassActive),
          bypassDate: payload.bypassDate || "",
          bypassNote: payload.bypassNote || "",
          date: payload.date || "",
          remainingCount: Number(payload.remainingCount || 0) || 0,
          staleCustomers: Array.isArray(payload.staleCustomers) ? payload.staleCustomers : [],
        };
        setStatus(next);
        writeCachedStaleOrderBlockStatus(uid, next);
        return next;
      }
      return cached || null;
    } catch {
      return null;
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    void refresh();

    const handleRefresh = () => {
      void refresh();
    };
    window.addEventListener(STALE_ORDER_SUBMIT_BLOCK_REFRESH_EVENT, handleRefresh);
    window.addEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleRefresh);
    window.addEventListener("focus", handleRefresh);
    return () => {
      window.removeEventListener(STALE_ORDER_SUBMIT_BLOCK_REFRESH_EVENT, handleRefresh);
      window.removeEventListener(MORNING_ATTENDANCE_COMPLETE_EVENT, handleRefresh);
      window.removeEventListener("focus", handleRefresh);
    };
  }, [enabled, refresh]);

  return {
    staleOrderBlock: status,
    staleOrderBlockLoading: loading,
    staleOrderBlockUserId: userId,
    refreshStaleOrderBlock: refresh,
  };
}
