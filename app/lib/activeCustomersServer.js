import {
  ACTIVE_CUSTOMERS_SELECT,
  buildActiveCustomersReport,
} from "./activeCustomers.js";
import { isMissingSchemaColumn } from "./performanceKpis.js";
import { loadSalesmanTeamMembers } from "./salesmanTeamMomServer.js";
import { getKsaDateString } from "./workdayActivity.js";

const KPI_SUMMARY_ACTIVE_CUSTOMERS_SELECT = `${ACTIVE_CUSTOMERS_SELECT},category,item_code,item_name,source_data`;

const PAGE_SIZE = 1000;

function isMissingRelation(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01" || message.includes("does not exist");
}

async function fetchActiveSalesPages(admin, select = ACTIVE_CUSTOMERS_SELECT) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("active_sales")
      .select(select)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

export async function loadActiveCustomersReport(admin, { asOfDate = "" } = {}) {
  try {
    const [sourceRows, teamMembers] = await Promise.all([
      fetchActiveSalesPages(admin),
      loadSalesmanTeamMembers(admin).catch(() => []),
    ]);
    return buildActiveCustomersReport(sourceRows, {
      teamMembers,
      asOfDate: asOfDate || getKsaDateString(),
    });
  } catch (error) {
    if (isMissingRelation(error)) {
      throw new Error("Active sales are not available.");
    }
    throw error;
  }
}

/**
 * Company-only active-customer series for the KPI upload summary email.
 * Skips salesman/team rollups so the scan stays lighter than the full report.
 */
export async function loadActiveCustomersCompanyReport(admin, {
  asOfDate = "",
  salesmanCodes = null,
} = {}) {
  try {
    let sourceRows;
    let includeDimensions = true;
    try {
      sourceRows = await fetchActiveSalesPages(admin, KPI_SUMMARY_ACTIVE_CUSTOMERS_SELECT);
    } catch (error) {
      if (!isMissingSchemaColumn(error)) throw error;
      includeDimensions = false;
      sourceRows = await fetchActiveSalesPages(admin);
    }
    return buildActiveCustomersReport(sourceRows, {
      teamMembers: [],
      companyOnly: true,
      includeDimensions,
      salesmanCodes,
      asOfDate: asOfDate || getKsaDateString(),
    });
  } catch (error) {
    if (isMissingRelation(error)) {
      console.error("KPI upload summary: active sales unavailable for active customers.");
      return null;
    }
    console.error("KPI upload summary: active customers load failed:", error);
    return null;
  }
}
