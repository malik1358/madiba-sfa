import {
  EXPECTED_STOCKED_SALES_SELECT,
  buildExpectedStockedSalesReport,
} from "./expectedStockedSales.js";
import { loadMasterUnitConvMap } from "./masterUnitQtyServer.js";

const PAGE_SIZE = 1000;

function isMissingRelation(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01" || message.includes("does not exist");
}

async function fetchActiveSalesPages(admin, { includeCreatedAt = false } = {}) {
  const select = includeCreatedAt
    ? `${EXPECTED_STOCKED_SALES_SELECT},created_at`
    : EXPECTED_STOCKED_SALES_SELECT;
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

/** Rows imported before the cutoff stay in the previous cohort. Missing created_at stays previous. */
export function splitSalesRowsByImportedBefore(rows = [], importedBefore = "") {
  const cutoff = Date.parse(String(importedBefore || "").trim());
  if (!Number.isFinite(cutoff)) {
    throw new Error("importedBefore must be an ISO timestamp.");
  }
  const previousRows = [];
  (rows || []).forEach((row) => {
    const created = Date.parse(row?.created_at || "");
    if (!Number.isFinite(created) || created < cutoff) previousRows.push(row);
  });
  return { currentRows: rows || [], previousRows };
}

export async function loadExpectedStockedSalesReportComparison(admin, {
  now = new Date(),
  importedBefore = "",
} = {}) {
  const [sourceRows, masterUnits] = await Promise.all([
    fetchActiveSalesPages(admin, { includeCreatedAt: true }),
    loadMasterUnitConvMap(admin),
  ]);
  const { previousRows } = splitSalesRowsByImportedBefore(sourceRows, importedBefore);
  return {
    current: buildExpectedStockedSalesReport(sourceRows, { now, masterUnits }),
    previous: buildExpectedStockedSalesReport(previousRows, { now, masterUnits }),
  };
}

export async function loadExpectedStockedSalesReport(admin, { now = new Date() } = {}) {
  try {
    const [sourceRows, masterUnits] = await Promise.all([
      fetchActiveSalesPages(admin),
      loadMasterUnitConvMap(admin),
    ]);
    return buildExpectedStockedSalesReport(sourceRows, { now, masterUnits });
  } catch (error) {
    if (isMissingRelation(error)) {
      throw new Error("Active sales are not available.");
    }
    throw error;
  }
}
