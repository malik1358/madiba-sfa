import ExportableTable from "../../../components/ExportableTable";
import { formatKsaDateTime } from "../../../lib/workdayActivity";
import { orderAuditText } from "../../../lib/orderAuditCopy";

function formatAmount(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return "—";
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export default function VisitHistory({ visits = [], loading = false, language = "en" }) {
  const rows = Array.isArray(visits) ? visits : [];
  const t = (key) => orderAuditText(language, key);

  return (
    <section className="auditSection">
      <div className="auditTransactionHeader">
        <div>
          <h3>{t("visitHistory")}</h3>
          <p className="auditSectionNote">
            {t("visitHistoryHint")}
          </p>
        </div>
        <span className="auditTransactionCount">
          {loading ? t("loadingVisits") : `${rows.length}`}
        </span>
      </div>

      {loading ? (
        <div className="auditEmpty">{t("loadingVisits")}</div>
      ) : (
        <ExportableTable filename="customer-visit-history" sheetName="Visits" className="moduleTableWrap" style={{ marginTop: "10px" }}>
          <table className="moduleTable moduleBiTable">
            <thead>
              <tr>
                <th>{t("date")}</th>
                <th>{t("user")}</th>
                <th>{t("type")}</th>
                <th>{t("outcome")}</th>
                <th>{t("amount")}</th>
                <th>{t("nextVisit")}</th>
                <th>{t("remark")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((visit) => (
                <tr key={visit.id || `${visit.savedAt}-${visit.userId}-${visit.outcome}`}>
                  <td>{visit.savedAt ? formatKsaDateTime(visit.savedAt) : "—"}</td>
                  <td>{visit.userName || "—"}</td>
                  <td>{visit.typeLabel || visit.type || "—"}</td>
                  <td>{visit.outcomeLabel || visit.outcome || "—"}</td>
                  <td>{formatAmount(visit.amountReceived)}</td>
                  <td>{visit.nextVisitAt || "—"}</td>
                  <td>{visit.remark || "—"}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7}>{t("noVisits")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </ExportableTable>
      )}
    </section>
  );
}
