"use client";

import { formatDistanceKm } from "../lib/geo.js";

export default function NextVisitCard({
  customer,
  actions = [],
  language = "en",
  onAction,
}) {
  if (!customer) return null;
  const ar = language === "ar";
  const name = customer.customer_name || customer.customer_code || "";
  const code = customer.customer_code || "";
  const distance = formatDistanceKm(customer.distanceKm);

  return (
    <section className="nextVisitCard" aria-label={ar ? "الزيارة التالية" : "Next visit"}>
      <p className="nextVisitEyebrow">
        {ar ? "الزيارة التالية" : "Next visit"}
        {distance ? ` · ${distance}` : ""}
      </p>
      <h2>{name}</h2>
      {code ? <p className="nextVisitMeta">{code}</p> : null}
      <div className="nextVisitActions">
        {actions.map((action, index) => (
          <button
            key={action.key}
            type="button"
            className={index === 0 ? "nextVisitPrimary" : "nextVisitSecondary"}
            onClick={() => onAction?.(action, customer)}
          >
            {action.label}
          </button>
        ))}
      </div>
    </section>
  );
}
