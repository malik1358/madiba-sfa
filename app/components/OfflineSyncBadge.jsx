"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAppLanguage } from "../lib/appLanguage";
import { isPublicCustomerOrderPath } from "../lib/customerOrderLinks.js";
import { isCollectionOnlyAccess } from "../lib/moduleAccess";
import { listUnresolvedOfflineQueue } from "../lib/offlineSyncQueue";
import { offlineSyncBadgeHref, offlineSyncBadgeText, summarizeOfflineQueueItems } from "../lib/offlineSyncBadge";
import { getSupabaseClient } from "../lib/supabase";

const EMPTY = { total: 0, orders: 0, collections: 0, other: 0 };

export default function OfflineSyncBadge() {
  const pathname = usePathname();
  const { language, dir } = useAppLanguage();
  const [summary, setSummary] = useState(EMPTY);
  const [collector, setCollector] = useState(false);
  const hideChrome = isPublicCustomerOrderPath(pathname);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const items = await listUnresolvedOfflineQueue();
        if (!cancelled) setSummary(summarizeOfflineQueueItems(items));
      } catch {
        if (!cancelled) setSummary(EMPTY);
      }
    }

    refresh();
    window.addEventListener("madiba-offline-queue-changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("madiba-offline-queue-changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return undefined;
    let mounted = true;

    async function loadRole(session) {
      if (!session?.user) {
        if (mounted) setCollector(false);
        return;
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("role,salesman_code")
        .eq("id", session.user.id)
        .maybeSingle();
      if (!mounted) return;
      setCollector(isCollectionOnlyAccess({
        role: profile?.role,
        salesmanCode: profile?.salesman_code,
        collectionOnlyMetadata: Boolean(session.user.user_metadata?.collection_only),
      }));
    }

    supabase.auth.getSession().then(({ data }) => loadRole(data?.session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      loadRole(session);
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    document.body.classList.toggle("hasOfflineSyncBadge", summary.total > 0 && !hideChrome);
    return () => document.body.classList.remove("hasOfflineSyncBadge");
  }, [summary.total, hideChrome]);

  if (hideChrome || summary.total <= 0) return null;

  return (
    <Link
      href={offlineSyncBadgeHref({ collector })}
      className="offlineSyncBadge"
      role="status"
      dir={dir}
    >
      <strong>{offlineSyncBadgeText(summary, language)}</strong>
      <span>{language === "ar" ? "افتح القائمة" : "Open the list"}</span>
    </Link>
  );
}
