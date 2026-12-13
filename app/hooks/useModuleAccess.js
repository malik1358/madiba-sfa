"use client";

import { useEffect, useState } from "react";
import { fetchJsonWithTimeout, resolveAuthSession, withTimeout } from "../lib/authSession";
import { buildModuleAccess } from "../lib/moduleAccess";
import { readCacheEntry, writeCacheEntry } from "../lib/localDataStore";
import { getSupabaseClient } from "../lib/supabase";

const ACCESS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACCESS_MEMORY_MS = 5 * 60 * 1000;
const ACCESS_FRESH_KEY = "moduleAccessFresh:v1";

let sharedAccessLoad = null;
let sharedAccessMemory = { userId: "", context: null, at: 0 };

function accessCacheKey(userId) {
  // v5: include userId/email so Sohail/Sohal collector-boss matching refreshes.
  return `moduleAccess:v5:${String(userId || "").trim()}`;
}

function readFreshStamp(userId) {
  if (typeof sessionStorage === "undefined") return false;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(ACCESS_FRESH_KEY) || "null");
    return parsed?.userId === userId && Date.now() - Number(parsed.at) < ACCESS_MEMORY_MS;
  } catch {
    return false;
  }
}

function writeFreshStamp(userId) {
  try {
    sessionStorage.setItem(ACCESS_FRESH_KEY, JSON.stringify({ userId, at: Date.now() }));
  } catch {
    // Private browsing can block session storage. The in-memory window still applies.
  }
}

async function fetchRoleModuleMatrix(accessToken) {
  if (!accessToken) return null;
  try {
    const { response, payload } = await fetchJsonWithTimeout(
      "/api/role-module-access",
      { headers: { Authorization: `Bearer ${accessToken}` } },
      8000,
    );
    if (!response.ok || !payload?.success || !payload.matrix) return null;
    return payload.matrix;
  } catch {
    return null;
  }
}

async function fetchProfileRow(supabase, userId) {
  const profileQuery = supabase
    .from("profiles")
    .select("role,salesman_code,salesman_name,stock_take_access")
    .eq("id", userId)
    .maybeSingle();
  let profileRes = await withTimeout(profileQuery, 8000, "PROFILE_TIMEOUT");

  if (profileRes.error) {
    profileRes = await withTimeout(
      supabase
        .from("profiles")
        .select("role,salesman_code,salesman_name")
        .eq("id", userId)
        .maybeSingle(),
      8000,
      "PROFILE_TIMEOUT",
    );
  }

  if (profileRes.error) throw profileRes.error;
  return profileRes.data;
}

function loadSharedAccessContext(supabase, session) {
  const userId = String(session?.user?.id || "").trim();
  if (!userId) return Promise.resolve(null);

  const now = Date.now();
  if (
    sharedAccessMemory.userId === userId
    && sharedAccessMemory.context
    && now - sharedAccessMemory.at < ACCESS_MEMORY_MS
  ) {
    return Promise.resolve(sharedAccessMemory.context);
  }

  if (sharedAccessLoad?.userId === userId) return sharedAccessLoad.promise;

  const promise = (async () => {
    if (readFreshStamp(userId)) {
      try {
        const cached = await withTimeout(readCacheEntry(accessCacheKey(userId)), 2000, "ACCESS_CACHE_TIMEOUT");
        if (cached?.value) {
          sharedAccessMemory = { userId, context: cached.value, at: Date.now() };
          return cached.value;
        }
      } catch {
        // The saved copy is missing. Load the profile and role matrix below.
      }
    }

    const profile = await fetchProfileRow(supabase, userId);
    const roleModuleMatrix = await fetchRoleModuleMatrix(session.access_token);
    const context = {
      role: profile?.role,
      salesmanCode: profile?.salesman_code,
      salesmanName: profile?.salesman_name,
      userId,
      email: session.user.email || "",
      collectionOnlyMetadata: Boolean(session.user.user_metadata?.collection_only),
      stockTakeAccess: profile?.stock_take_access === true,
      roleModuleMatrix,
    };
    sharedAccessMemory = { userId, context, at: Date.now() };
    writeFreshStamp(userId);
    writeCacheEntry(accessCacheKey(userId), context, { ttlMs: ACCESS_TTL_MS }).catch(() => {});
    return context;
  })().finally(() => {
    if (sharedAccessLoad?.promise === promise) sharedAccessLoad = null;
  });

  sharedAccessLoad = { userId, promise };
  return promise;
}

export function useModuleAccess() {
  const [access, setAccess] = useState(() => buildModuleAccess({}));
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let accessLoadPending = false;
    let initialSessionSettled = false;
    const supabase = getSupabaseClient();
    const stopLoading = () => {
      if (!cancelled) setLoading(false);
    };
    const failsafeTimer = window.setTimeout(() => {
      if (cancelled || accessLoadPending) return;
      setSignedIn((current) => (current == null ? false : current));
      stopLoading();
    }, 10000);

    if (!supabase) {
      setAccess(buildModuleAccess({}));
      setSignedIn(false);
      stopLoading();
      window.clearTimeout(failsafeTimer);
      return undefined;
    }

    async function loadAccess(session) {
      accessLoadPending = true;
      try {
        if (!session?.user) {
          if (!cancelled) {
            setSignedIn(false);
            setAccess(buildModuleAccess({}));
          }
          return;
        }
        if (!cancelled) setSignedIn(true);

        const cacheKey = accessCacheKey(session.user.id);
        try {
          const cached = await withTimeout(readCacheEntry(cacheKey), 2000, "ACCESS_CACHE_TIMEOUT");
          if (cached?.value && !cancelled) {
            setAccess(buildModuleAccess(cached.value));
            stopLoading();
          }
        } catch {
          // Continue with the live profile fetch.
        }

        const context = await loadSharedAccessContext(supabase, session);
        if (!cancelled && context) {
          setAccess(buildModuleAccess(context));
        }
      } catch {
        // Keep cached access when the live profile request fails offline.
      } finally {
        accessLoadPending = false;
        stopLoading();
      }
    }

    resolveAuthSession(supabase, 8000).then((session) => {
      initialSessionSettled = true;
      if (!cancelled) loadAccess(session);
    }).catch(() => {
      initialSessionSettled = true;
      if (!cancelled && !accessLoadPending) {
        setSignedIn(false);
        stopLoading();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (cancelled) return;
      if (!initialSessionSettled && !session?.user) return;
      loadAccess(session);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(failsafeTimer);
      subscription.unsubscribe();
    };
  }, []);

  return { access, loading, signedIn };
}
