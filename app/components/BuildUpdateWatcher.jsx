"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  buildCacheBustingReloadUrl,
  getClientBuildId,
  hasAttemptedReloadForBuild,
} from "../lib/buildInfo";
import { isPublicCustomerOrderPath } from "../lib/customerOrderLinks.js";
import {
  createEntryEditTracker,
  hasOpenUnsavedEntry,
  UNSAVED_ENTRY_EVENT,
} from "../lib/unsavedEntryGuard";

const POLL_MS = 60 * 1000;
const RETRY_MS = 15 * 1000;

function reloadForBuild(serverBuild) {
  const nextUrl = buildCacheBustingReloadUrl(serverBuild, window.location.href);
  window.location.replace(nextUrl);
}

export default function BuildUpdateWatcher() {
  const pathname = usePathname();
  const clientBuildRef = useRef("");
  const pendingReloadRef = useRef(false);
  const targetBuildRef = useRef("");
  const retryTimerRef = useRef(0);

  useEffect(() => {
    // Guest catalogue links keep the quantities the customer has already entered.
    // A new deploy must not reload /order/<token> while that page is open.
    if (isPublicCustomerOrderPath(pathname)) return undefined;
    clientBuildRef.current = getClientBuildId();
    if (clientBuildRef.current === "local") return undefined;
    const editTracker = createEntryEditTracker();

    function clearRetry() {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = 0;
      }
    }

    function attemptReload() {
      if (!pendingReloadRef.current) return;
      if (hasOpenUnsavedEntry(document, editTracker)) {
        clearRetry();
        retryTimerRef.current = window.setTimeout(attemptReload, RETRY_MS);
        return;
      }
      clearRetry();
      reloadForBuild(targetBuildRef.current);
    }

    function scheduleReload(serverBuild) {
      targetBuildRef.current = serverBuild;
      if (!pendingReloadRef.current) {
        pendingReloadRef.current = true;
      }
      attemptReload();
    }

    async function checkForUpdate() {
      try {
        const response = await fetch("/api/build-info");
        const payload = await response.json().catch(() => ({}));
        const serverBuild = String(payload.buildId || "").trim();
        if (!serverBuild || serverBuild === "local") return;
        if (serverBuild !== clientBuildRef.current) {
          // Prerendered HTML can stay stale after deploy even with ?_build=.
          // Only attempt one reload per build id so collectors are not stuck
          // in a full-page reload loop on Payment Collections.
          if (hasAttemptedReloadForBuild(serverBuild, window.location.href)) {
            clientBuildRef.current = serverBuild;
            pendingReloadRef.current = false;
            return;
          }
          if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
            navigator.serviceWorker.getRegistrations()
              .then((registrations) => Promise.all(registrations.map((registration) => registration.update())))
              .catch(() => undefined);
          }
          scheduleReload(serverBuild);
        }
      } catch {
        // Ignore polling errors.
      }
    }

    checkForUpdate();

    const timer = window.setInterval(checkForUpdate, POLL_MS);
    const onFocus = () => checkForUpdate();
    const onVisibility = () => {
      if (!document.hidden) checkForUpdate();
    };
    const onControllerChange = () => {
      if (pendingReloadRef.current) {
        attemptReload();
        return;
      }
      checkForUpdate();
    };
    const onEntryStateChange = () => attemptReload();
    const onEntryFocus = (event) => {
      editTracker.noteFocus(event.target);
      attemptReload();
    };
    const onEntryEdit = (event) => {
      editTracker.noteEdit(event.target);
      attemptReload();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pointerdown", onEntryFocus, true);
    document.addEventListener("focusin", onEntryFocus);
    document.addEventListener("focusout", onEntryStateChange);
    document.addEventListener("input", onEntryEdit, true);
    document.addEventListener("change", onEntryEdit, true);
    window.addEventListener(UNSAVED_ENTRY_EVENT, onEntryStateChange);
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    }

    return () => {
      window.clearInterval(timer);
      clearRetry();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerdown", onEntryFocus, true);
      document.removeEventListener("focusin", onEntryFocus);
      document.removeEventListener("focusout", onEntryStateChange);
      document.removeEventListener("input", onEntryEdit, true);
      document.removeEventListener("change", onEntryEdit, true);
      window.removeEventListener(UNSAVED_ENTRY_EVENT, onEntryStateChange);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, [pathname]);

  return null;
}
