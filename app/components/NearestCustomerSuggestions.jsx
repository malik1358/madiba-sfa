"use client";

import Link from "next/link";
import { formatDistanceKm } from "../lib/geo.js";
import { translate, useAppLanguage } from "../lib/appLanguage.js";
import SkeletonHandoff, { CardListSkeleton } from "./SkeletonHandoff.jsx";

const TEXT = {
  title: { en: "Nearest customers", ar: "أقرب العملاء" },
  hint: {
    en: "Based on your current location and saved customer GPS.",
    ar: "بناءً على موقعك الحالي وإحداثيات العملاء المحفوظة.",
  },
  loading: { en: "Finding nearby customers...", ar: "جاري البحث عن العملاء القريبين..." },
  unavailable: {
    en: "Unable to find nearby customers with saved GPS from your current location.",
    ar: "تعذر العثور على عملاء قريبين بإحداثيات محفوظة من موقعك الحالي.",
  },
  refresh: { en: "Refresh", ar: "تحديث" },
};

function resolveActions(actions, customer) {
  if (typeof actions === "function") return actions(customer) || [];
  if (Array.isArray(actions)) return actions;
  return [];
}

export default function NearestCustomerSuggestions({
  suggestions = [],
  loading = false,
  locationUnavailable = false,
  onSelect,
  onRefresh,
  actionLabel,
  actions,
}) {
  const { language, dir } = useAppLanguage();
  const t = translate(language, TEXT);

  if (!loading && suggestions.length === 0 && !locationUnavailable) {
    return null;
  }

  return (
    <section className="moduleNearestCustomers" dir={dir} aria-label={t("title")}>
      <div className="moduleSectionHeader">
        <h2>{t("title")}</h2>
        {onRefresh ? (
          <button type="button" className="moduleInlineButton" onClick={onRefresh} disabled={loading}>
            {t("refresh")}
          </button>
        ) : null}
      </div>
      <div className="moduleHint">{t("hint")}</div>

      {loading ? (
        <SkeletonHandoff loading skeleton={<CardListSkeleton cards={3} />} label={t("loading")}>
          <div className="moduleLoading">{t("loading")}</div>
        </SkeletonHandoff>
      ) : suggestions.length > 0 ? (
        <div className="moduleNearestCustomersList">
          {suggestions.map((customer) => {
            const actionItems = resolveActions(actions, customer);
            const hasActions = actionItems.length > 0;
            const cardClassName = `moduleNearestCustomersCard${hasActions ? " moduleNearestCustomersCardHasActions" : ""}`;
            const body = (
              <>
                <div className="moduleNearestCustomersInfo">
                  <strong>{customer.customer_name || customer.customer_code}</strong>
                  <div className="moduleCode">{customer.customer_code}</div>
                </div>
                <span className="moduleNearestCustomersDistance">{formatDistanceKm(customer.distanceKm)}</span>
                {hasActions ? (
                  <div className="moduleNearestCustomersActions">
                    {actionItems.map((action) => {
                      const key = `${customer.customer_code}-${action.key}`;
                      if (action.href) {
                        return (
                          <Link
                            key={key}
                            href={action.href}
                            prefetch={false}
                            className="moduleNearestCustomersActionLink"
                          >
                            {action.label}
                          </Link>
                        );
                      }
                      return (
                        <button
                          type="button"
                          key={key}
                          className="moduleNearestCustomersActionLink"
                          onClick={() => action.onClick?.(customer)}
                        >
                          {action.label}
                        </button>
                      );
                    })}
                  </div>
                ) : actionLabel ? (
                  <span className="moduleNearestCustomersAction">{actionLabel}</span>
                ) : null}
              </>
            );

            if (hasActions) {
              return (
                <div key={`nearest-${customer.customer_code}`} className={cardClassName}>
                  {body}
                </div>
              );
            }

            return (
              <button
                type="button"
                key={`nearest-${customer.customer_code}`}
                className={cardClassName}
                onClick={() => onSelect?.(customer)}
              >
                {body}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="moduleHint">{t("unavailable")}</div>
      )}
    </section>
  );
}
