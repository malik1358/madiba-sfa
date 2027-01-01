"use client";

export default function VisitSnapshotCard({
  customerName = "",
  customerCode = "",
  outstandingLabel = "",
  overdueLabel = "",
  lastOrderLabel = "",
  schemeLabel = "",
  language = "en",
  loading = false,
}) {
  const ar = language === "ar";
  const name = customerName || customerCode || "";

  return (
    <section className="visitSnapshotCard" aria-label={ar ? "لقطة الزيارة" : "Visit snapshot"}>
      <p className="visitSnapshotEyebrow">
        {ar ? "لقطة الزيارة" : "Visit snapshot"}
        {customerCode ? ` · ${customerCode}` : ""}
      </p>
      {name ? <h2>{name}</h2> : null}
      {loading ? (
        <p className="visitSnapshotLoading">{ar ? "جاري تحميل أرقام العميل..." : "Loading customer figures..."}</p>
      ) : (
        <div className="visitSnapshotGrid">
          <div className="visitSnapshotCell">
            <span>{ar ? "المستحقات" : "Outstanding"}</span>
            <strong>{outstandingLabel || (ar ? "لا يوجد" : "None")}</strong>
          </div>
          <div className="visitSnapshotCell">
            <span>{ar ? "أيام التأخير" : "Overdue"}</span>
            <strong className={overdueLabel && overdueLabel !== "None" && overdueLabel !== "لا يوجد" ? "visitSnapshotWarn" : ""}>
              {overdueLabel || (ar ? "لا يوجد" : "None")}
            </strong>
          </div>
          <div className="visitSnapshotCell">
            <span>{ar ? "آخر طلب" : "Last order"}</span>
            <strong>{lastOrderLabel || (ar ? "لا يوجد" : "None")}</strong>
          </div>
          <div className="visitSnapshotCell">
            <span>{ar ? "العروض النشطة" : "Active schemes"}</span>
            <strong>{schemeLabel || (ar ? "لا يوجد" : "None")}</strong>
          </div>
        </div>
      )}
    </section>
  );
}
