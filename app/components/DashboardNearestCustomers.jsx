"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  buildNearestCustomerActions,
  buildNearestCustomerNavigateHandlers,
} from "../lib/dashboardNearestCustomers.js";
import { fetchVisibleCustomersCached } from "../lib/mobileDataCache.js";
import { fetchSalesScope } from "../lib/salesScope.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { useNearestCustomerSuggestions } from "../hooks/useNearestCustomerSuggestions.js";
import NearestCustomerSuggestions from "./NearestCustomerSuggestions.jsx";
import NextVisitCard from "./NextVisitCard.jsx";

const ACTION_LABELS = {
  visit: { en: "Check in", ar: "تسجيل حضور" },
  order: { en: "New order", ar: "طلب جديد" },
  collection: { en: "Collect", ar: "تحصيل" },
};

export default function DashboardNearestCustomers({ moduleAccess, language = "en" }) {
  const router = useRouter();
  const [customers, setCustomers] = useState([]);
  const [customersLoading, setCustomersLoading] = useState(true);
  const ar = language === "ar";
  const labels = {
    visit: ACTION_LABELS.visit[ar ? "ar" : "en"],
    order: ACTION_LABELS.order[ar ? "ar" : "en"],
    collection: ACTION_LABELS.collection[ar ? "ar" : "en"],
  };
  const navigateHandlers = buildNearestCustomerNavigateHandlers(router, moduleAccess);

  useEffect(() => {
    let cancelled = false;

    async function loadCustomers() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        if (!cancelled) setCustomersLoading(false);
        return;
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) return;

        const scope = await fetchSalesScope();
        const result = await fetchVisibleCustomersCached(session.access_token, scope, { enriched: false });
        if (cancelled) return;
        const rows = Array.isArray(result?.data) ? result.data : [];
        setCustomers(rows);
      } catch {
        if (!cancelled) setCustomers([]);
      } finally {
        if (!cancelled) setCustomersLoading(false);
      }
    }

    loadCustomers();

    return () => {
      cancelled = true;
    };
  }, []);

  const {
    suggestions,
    loading,
    locationUnavailable,
    refresh,
  } = useNearestCustomerSuggestions(customers);

  const awaitingGps = customers.length > 0 && suggestions.length === 0 && !locationUnavailable;
  const finding = customersLoading || loading || awaitingGps;
  if (!finding && suggestions.length === 0 && !locationUnavailable) {
    return null;
  }

  const nextVisit = !finding && suggestions.length > 0 ? suggestions[0] : null;
  const laterSuggestions = nextVisit ? suggestions.slice(1) : suggestions;
  const nextActions = nextVisit
    ? buildNearestCustomerActions(nextVisit, moduleAccess, labels, navigateHandlers)
    : [];

  return (
    <div className="dashboardNearestCustomers">
      {nextVisit ? (
        <NextVisitCard
          customer={nextVisit}
          actions={nextActions}
          language={language}
          onAction={(action) => {
            if (typeof action.onClick === "function") action.onClick(nextVisit);
          }}
        />
      ) : null}
      {finding || locationUnavailable || laterSuggestions.length > 0 ? (
        <NearestCustomerSuggestions
          suggestions={laterSuggestions}
          loading={finding}
          locationUnavailable={locationUnavailable}
          onRefresh={refresh}
          actions={(customer) =>
            buildNearestCustomerActions(customer, moduleAccess, labels, navigateHandlers)
          }
        />
      ) : null}
    </div>
  );
}
