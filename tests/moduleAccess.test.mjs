import test from "node:test";
import assert from "node:assert/strict";

import {
  ACCESS_MATRIX_ROLES,
  buildDefaultRoleModuleMatrix,
  buildModuleAccess,
  canViewManagementReports,
  canManageOrderInvoice,
  filterAccessibleModulesByQuery,
  canDeleteReceiptRegisterEntry,
  canDeleteSettlementTransaction,
  COLLECTOR_VISIBLE_MODULE_KEYS,
  isCollectionOnlyAccess,
  isCollectorBossAccess,
  isSalesmanVisitPlanSalesmanAccessApproved,
  listAccessibleModules,
  listAccessibleNavGroups,
  localizedModuleLabel,
  localizedNavGroupLabel,
  matrixRoleKey,
  moduleLabelForPath,
  NAV_GROUPS,
  normalizeRoleModuleMatrix,
  pathMatchesModuleHref,
  pinnedModuleKeysForAccess,
  shouldRequireTransactionGps,
  shouldRequireGpsAccessGate,
  shouldEnableBackgroundGps,
  shouldShowWorkdayInactivityDialog,
} from "../app/lib/moduleAccess.js";

test("collector-only users only see collection modules", () => {
  const access = buildModuleAccess({
    role: "salesman",
    salesmanCode: "CL01",
    collectionOnlyMetadata: true,
  });

  assert.equal(access.canAccess("paymentCollections"), true);
  assert.equal(access.canAccess("collectionReport"), true);
  assert.equal(access.canAccess("customerAudit"), true);
  assert.equal(access.canAccess("myDay"), false);
  assert.equal(access.canAccess("newOrder"), false);
  assert.equal(access.canAccess("mySalesInvoices"), false);
  assert.equal(access.canAccess("salesmanHierarchy"), false);
  assert.equal(access.canAccess("upload"), false);
});

test("the no-activity dialog is limited to field salesmen", () => {
  assert.equal(shouldShowWorkdayInactivityDialog("salesman"), true);
  assert.equal(shouldShowWorkdayInactivityDialog("Salesman"), true);
  assert.equal(shouldShowWorkdayInactivityDialog("salesman", { collectionOnly: true }), false);
  for (const role of ["admin", "report-user", "report_user", "manager", "collector", "invoice-maker", "invoice_maker", "product-promoter", "product_promoter", ""]) {
    assert.equal(shouldShowWorkdayInactivityDialog(role), false, role || "(blank)");
  }
});

test("salesmen see field modules and payment collections", () => {
  const access = buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" });

  assert.equal(access.canAccess("myDay"), true);
  assert.equal(access.canAccess("newOrder"), false);
  assert.equal(access.canAccess("productCatalogue"), true);
  assert.equal(access.canAccessPath("/management/new-order"), true);
  assert.equal(access.canAccess("visitWithoutOrder"), true);
  assert.equal(access.canAccess("itemPriceHistory"), true);
  assert.equal(access.canAccess("myCollections"), false);
  assert.equal(access.canAccess("paymentCollections"), true);
  assert.equal(access.canAccessPath("/management/my-collections"), true);
  assert.equal(access.canAccessPath("/management/payment-collections"), true);
  assert.equal(access.canAccess("mySalesInvoices"), true);
  assert.equal(access.canAccess("dailyVisitReport"), true);
  assert.equal(access.canAccess("gpsMap"), false);
  assert.equal(access.canAccess("promoterCoverage"), true);
  assert.equal(access.canAccess("salesmanHierarchy"), false);
  assert.equal(access.canAccess("upload"), false);
});

test("saved Role Access cannot reopen the retired New Order screen", () => {
  const access = buildModuleAccess({
    role: "salesman",
    salesmanCode: "PARVEZ",
    roleModuleMatrix: {
      salesman: { newOrder: true, productCatalogue: false },
    },
  });

  assert.equal(access.canAccess("newOrder"), false);
  assert.equal(access.canAccess("productCatalogue"), true);
  assert.equal(access.canAccessPath("/management/new-order"), true);
  assert.equal(access.canAccessPath("/management/product-catalogue"), true);
});

test("potential sales targets is available to salesmen and report viewers, not collectors", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("potentialSalesTargets"), false);
  assert.equal(buildModuleAccess({ role: "product-promoter" }).canAccess("potentialSalesTargets"), false);
  assert.equal(moduleLabelForPath("/management/potential-sales-targets", "en"), "Potential Sales Targets");
  assert.equal(localizedModuleLabel("potentialSalesTargets", "ar"), "\u0639\u0645\u0644\u0627\u0621 \u0645\u0633\u062a\u0647\u062f\u0641\u0648\u0646 \u0645\u062d\u062a\u0645\u0644\u0648\u0646");
});

test("end-of-day stock is open to import roles and listed in the warehouse group", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("eodStock"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("eodStock"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("eodStock"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("eodStock"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("eodStock"), false);
  assert.equal(moduleLabelForPath("/management/eod-stock", "en"), "End-of-day Stock");
  assert.equal(localizedModuleLabel("eodStock", "ar"), "مخزون نهاية اليوم");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "eodStock"), true);
});

test("ordered not in sales is open to management report roles and listed in warehouse", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("orderedNotInSales"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("orderedNotInSales"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("orderedNotInSales"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("orderedNotInSales"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("orderedNotInSales"), false);
  assert.equal(moduleLabelForPath("/management/ordered-not-in-sales", "en"), "Ordered Not in Sales");
  assert.equal(localizedModuleLabel("orderedNotInSales", "ar"), "مطلوب وغير مباع");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "orderedNotInSales"), true);
});

test("local repeat order is open to management report roles and listed in warehouse", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("localRepeatOrder"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("localRepeatOrder"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("localRepeatOrder"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("localRepeatOrder"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("localRepeatOrder"), false);
  assert.equal(moduleLabelForPath("/management/local-repeat-order", "en"), "Repeat Order (Local)");
  assert.equal(localizedModuleLabel("localRepeatOrder", "ar"), "طلب تكرار (محلي)");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "localRepeatOrder"), true);
});

test("sales raw explorer is a management report in Sales Reports", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("salesRaw"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("salesRaw"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("salesRaw"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("salesRaw"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("salesRaw"), false);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("salesRaw"), false);
  assert.equal(moduleLabelForPath("/management/sales-raw", "en"), "Sales Raw");
  assert.equal(localizedModuleLabel("salesRaw", "ar"), "بيانات المبيعات الخام");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "admin" }))
    .find((group) => group.key === "salesReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "salesRaw"), true);
});

test("invoice upload timing is open to management report roles and listed in warehouse", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("invoiceUploadTiming"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("invoiceUploadTiming"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("invoiceUploadTiming"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("invoiceUploadTiming"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("invoiceUploadTiming"), false);
  assert.equal(moduleLabelForPath("/management/invoice-upload-timing", "en"), "Invoice Upload Timing");
  assert.equal(localizedModuleLabel("invoiceUploadTiming", "ar"), "توقيت رفع الفواتير");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "invoiceUploadTiming"), true);
});

test("order to invoice board is open to management report roles and listed in warehouse", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("orderInvoiceBoard"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("orderInvoiceBoard"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("orderInvoiceBoard"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("orderInvoiceBoard"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("orderInvoiceBoard"), false);
  assert.equal(moduleLabelForPath("/management/order-invoice-board", "en"), "Order to Invoice");
  assert.equal(localizedModuleLabel("orderInvoiceBoard", "ar"), "من الطلب إلى الفاتورة");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "orderInvoiceBoard"), true);
});

test("inter-city stock transfer is open to management report roles and listed in warehouse", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("interCityStockTransfer"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("interCityStockTransfer"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("interCityStockTransfer"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("interCityStockTransfer"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("interCityStockTransfer"), false);
  assert.equal(moduleLabelForPath("/management/inter-city-stock-transfer", "en"), "Inter-city Stock Transfer");
  assert.equal(localizedModuleLabel("interCityStockTransfer", "ar"), "نقل المخزون بين المدن");
  const warehouse = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "warehouse");
  assert.equal(warehouse.items.some((item) => item.moduleKey === "interCityStockTransfer"), true);
});

test("active customers is a management report in Reports", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("activeCustomers"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("activeCustomers"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("activeCustomers"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("activeCustomers"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("activeCustomers"), false);
  assert.equal(moduleLabelForPath("/management/active-customers", "en"), "Active Customers");
  assert.equal(localizedModuleLabel("activeCustomers", "ar"), "العملاء النشطون");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "salesReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "activeCustomers"), true);
});

test("customer map is a management report in Reports", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("customerMap"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("customerMap"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("customerMap"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("customerMap"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("customerMap"), false);
  assert.equal(moduleLabelForPath("/management/customer-map", "en"), "Customer Map");
  assert.equal(localizedModuleLabel("customerMap", "ar"), "خريطة العملاء");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "invoice-maker" }))
    .find((group) => group.key === "gpsReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "customerMap"), true);
});

test("promoter coverage is available to all app roles", () => {
  const roles = ["admin", "report-user", "manager", "salesman", "collector", "invoice-maker", "product_promoter"];

  roles.forEach((role) => {
    assert.equal(buildModuleAccess({ role }).canAccess("promoterCoverage"), true, role);
  });
  assert.equal(moduleLabelForPath("/management/promoter-coverage", "en"), "Promoter Coverage");
  assert.ok(pinnedModuleKeysForAccess(buildModuleAccess({ role: "product_promoter" })).includes("promoterCoverage"));
});

test("collectors cannot open item price history", () => {
  const access = buildModuleAccess({
    role: "salesman",
    salesmanCode: "CL01",
    collectionOnlyMetadata: true,
  });
  assert.equal(access.canAccess("itemPriceHistory"), false);
});

test("admin manager and invoice-maker can set pending order invoice status", () => {
  assert.equal(canManageOrderInvoice("admin"), true);
  assert.equal(canManageOrderInvoice("manager"), true);
  assert.equal(canManageOrderInvoice("invoice-maker"), true);
  assert.equal(canManageOrderInvoice("invoice_maker"), true);
  assert.equal(canManageOrderInvoice("salesman"), false);
});

test("only admin and Chaina can delete receipt-register rows", () => {
  assert.equal(canDeleteReceiptRegisterEntry({ role: "admin" }), true);
  assert.equal(canDeleteReceiptRegisterEntry({ role: "report-user" }), true);
  assert.equal(canDeleteReceiptRegisterEntry({
    role: "invoice-maker",
    salesmanCode: "IV006",
    salesmanName: "Chaina",
  }), true);
  assert.equal(canDeleteReceiptRegisterEntry({
    role: "invoice-maker",
    salesman_code: "iv006",
  }), true);
  assert.equal(canDeleteReceiptRegisterEntry({
    role: "invoice-maker",
    salesmanName: "Chaina",
  }), true);
  assert.equal(canDeleteReceiptRegisterEntry({ role: "invoice-maker" }), false);
  assert.equal(canDeleteReceiptRegisterEntry({ role: "manager" }), false);
  assert.equal(canDeleteReceiptRegisterEntry({ role: "salesman", salesmanCode: "SM001" }), false);
});

test("admin and Chaina/China can delete any settlement transaction", () => {
  assert.equal(canDeleteSettlementTransaction({ role: "admin" }), true);
  assert.equal(canDeleteSettlementTransaction({
    role: "invoice-maker",
    salesmanCode: "IV006",
    salesmanName: "Chaina",
  }), true);
  assert.equal(canDeleteSettlementTransaction({
    role: "invoice-maker",
    salesmanName: "China",
  }), true);
  assert.equal(canDeleteSettlementTransaction({ role: "manager" }), false);
});

test("module access exposes salesman identity for receipt-delete gates", () => {
  const access = buildModuleAccess({
    role: "invoice-maker",
    salesmanCode: "IV006",
    salesmanName: "Chaina",
  });
  assert.equal(access.salesmanCode, "IV006");
  assert.equal(access.salesmanName, "Chaina");
  assert.equal(canDeleteReceiptRegisterEntry(access), true);
  assert.equal(canDeleteSettlementTransaction(access), true);
});

test("invoice-makers can access hierarchy upload, reports, and gps map", () => {
  const access = buildModuleAccess({ role: "invoice-maker" });

  assert.equal(access.canAccess("salesmanHierarchy"), true);
  assert.equal(access.canAccess("customerBookShares"), false);
  assert.equal(access.canAccess("upload"), true);
  assert.equal(access.canAccess("gpsMap"), true);
  assert.equal(access.canAccess("userActivity"), true);
  assert.equal(access.canAccess("workingHours"), true);
});

test("admins, managers, invoice-makers, and collectors can open working hours attendance", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("workingHours"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("workingHours"), true);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("workingHours"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("workingHours"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("workingHours"), false);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("monthlyAttendance"), true);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("monthlyAttendance"), true);
  assert.equal(buildModuleAccess({ role: "product-promoter" }).canAccess("monthlyAttendance"), false);
  assert.equal(localizedModuleLabel("monthlyAttendance", "en"), "Monthly Attendance");
  assert.equal(localizedModuleLabel("monthlyAttendance", "ar"), "الحضور الشهري");
  assert.equal(localizedModuleLabel("workingHours", "en"), "Working Hours");
  assert.equal(localizedModuleLabel("workingHours", "ar"), "ساعات العمل");
  assert.equal(moduleLabelForPath("/management/working-hours", "en"), "Working Hours");
});

test("admins and managers can manage customer book shares", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("customerBookShares"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("customerBookShares"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("customerBookShares"), false);
});

test("admins and managers can configure order quantity controls", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("orderQuantityControls"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("orderQuantityControls"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("orderQuantityControls"), false);
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("discontinuedItems"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("discontinuedItems"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("discontinuedItems"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("discontinuedItems"), false);
  assert.equal(localizedModuleLabel("discontinuedItems", "ar"), "الأصناف المتوقفة");
  assert.equal(
    moduleLabelForPath("/management/order-quantity-controls", "en"),
    "Sales Qty Limits",
  );
});

test("listAccessibleModules returns only allowed modules", () => {
  const access = buildModuleAccess({ role: "admin" });
  const modules = listAccessibleModules(access, [
    "upload",
    "gpsMap",
    "myCollections",
  ]);

  assert.deepEqual(
    modules.map((module) => module.moduleKey),
    ["upload", "gpsMap"],
  );
});

test("salesmen can open payment collections but not the legacy myCollections module key", () => {
  const access = buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" });
  assert.deepEqual(
    listAccessibleModules(access, ["myCollections", "paymentCollections"]).map((module) => module.moduleKey),
    ["paymentCollections"],
  );
});

test("isCollectionOnlyAccess detects collector metadata and codes", () => {
  assert.equal(isCollectionOnlyAccess({ role: "salesman", collectionOnlyMetadata: true }), true);
  assert.equal(isCollectionOnlyAccess({ role: "salesman", salesmanCode: "CL12" }), true);
  assert.equal(isCollectionOnlyAccess({ role: "salesman", salesmanCode: "PARVEZ" }), false);
});

test("invoice-makers are exempt from transaction GPS requirements", () => {
  assert.equal(shouldRequireTransactionGps("salesman"), true);
  assert.equal(shouldRequireTransactionGps("invoice-maker"), false);
  assert.equal(shouldRequireTransactionGps("invoice_maker"), false);
});

test("admin and manager bypass GPS access gate on management pages", () => {
  assert.equal(shouldRequireGpsAccessGate("admin"), false);
  assert.equal(shouldRequireGpsAccessGate("manager"), false);
  assert.equal(shouldRequireGpsAccessGate("salesman"), true);
  assert.equal(shouldRequireGpsAccessGate("invoice-maker"), false);
});

test("managers still get background GPS like other field users", () => {
  assert.equal(shouldEnableBackgroundGps("manager"), true);
  assert.equal(shouldEnableBackgroundGps("salesman"), true);
  assert.equal(shouldEnableBackgroundGps("collector"), true);
  assert.equal(shouldEnableBackgroundGps("admin"), false);
  assert.equal(shouldEnableBackgroundGps("invoice-maker"), false);
});

test("business dashboard is available to management report viewers and salesmen", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("businessDashboard"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("businessDashboard"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("businessDashboard"), true);
  assert.equal(buildModuleAccess({ role: "salesman" }).canAccess("businessDashboard"), true);
  assert.equal(buildModuleAccess({ role: "collector" }).canAccess("businessDashboard"), false);
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("mis"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("mis"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("mis"), true);
  assert.equal(buildModuleAccess({ role: "salesman" }).canAccess("mis"), false);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("mis"), false);
});

test("outstanding without GPS is available to management report viewers", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("outstandingNoGps"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("outstandingNoGps"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("outstandingNoGps"), true);
  assert.equal(buildModuleAccess({ role: "salesman" }).canAccess("outstandingNoGps"), false);
  assert.equal(localizedModuleLabel("outstandingNoGps", "en"), "Outstanding Without GPS");
});

test("potential bad debts and legal transfers are management reports", () => {
  for (const moduleKey of ["potentialBadDebts", "legalTransfers"]) {
    assert.equal(buildModuleAccess({ role: "admin" }).canAccess(moduleKey), true);
    assert.equal(buildModuleAccess({ role: "report-user" }).canAccess(moduleKey), true);
    assert.equal(buildModuleAccess({ role: "manager" }).canAccess(moduleKey), true);
    assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess(moduleKey), true);
    assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess(moduleKey), false);
    assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01", collectionOnlyMetadata: true }).canAccess(moduleKey), false);
  }
  assert.equal(moduleLabelForPath("/management/potential-bad-debts", "en"), "Potential Bad Debts");
  assert.equal(moduleLabelForPath("/management/legal-transfers", "ar"), "عملاء محولون للقانوني");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "admin" })).find((group) => group.key === "receivablesReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "potentialBadDebts"), true);
  assert.equal(reports.items.some((item) => item.moduleKey === "legalTransfers"), true);
});

test("stale overdue collections is a management report", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("collectionStaleOverdue"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("collectionStaleOverdue"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("collectionStaleOverdue"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("collectionStaleOverdue"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("collectionStaleOverdue"), false);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01", collectionOnlyMetadata: true }).canAccess("collectionStaleOverdue"), false);
  assert.equal(moduleLabelForPath("/management/collection-stale-overdue", "en"), "Stale Overdue Collections");
  assert.equal(localizedModuleLabel("collectionStaleOverdue", "ar"), "تحصيلات متأخرة راكدة");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "admin" })).find((group) => group.key === "receivablesReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "collectionStaleOverdue"), true);
});

test("missing catalogue photos is a management report", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("missingCataloguePhotos"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("missingCataloguePhotos"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("missingCataloguePhotos"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("missingCataloguePhotos"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("missingCataloguePhotos"), false);
  assert.equal(moduleLabelForPath("/management/missing-catalogue-photos", "en"), "Missing Catalogue Photos");
});

test("item master analysis is a management report", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("itemMasterAnalysis"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("itemMasterAnalysis"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("itemMasterAnalysis"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("itemMasterAnalysis"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("itemMasterAnalysis"), false);
  assert.equal(moduleLabelForPath("/management/item-master-analysis", "en"), "Item Master Analysis");
  assert.equal(localizedModuleLabel("itemMasterAnalysis", "ar"), "تحليل أصناف المخزون");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "admin" })).find((group) => group.key === "itemReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "itemMasterAnalysis"), true);
});

test("expected stocked sales is a management report", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("expectedStockedSales"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("expectedStockedSales"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("expectedStockedSales"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("expectedStockedSales"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("expectedStockedSales"), false);
  assert.equal(moduleLabelForPath("/management/expected-stocked-sales", "en"), "Expected Stocked Sales");
  assert.equal(localizedModuleLabel("expectedStockedSales", "ar"), "المبيعات المتوقعة مع توفر المخزون");
  const reports = listAccessibleNavGroups(buildModuleAccess({ role: "admin" })).find((group) => group.key === "salesReports");
  assert.equal(reports.items.some((item) => item.moduleKey === "expectedStockedSales"), true);
});

test("invoice makers can view every management report without setup access", () => {
  for (const role of ["invoice-maker", "invoice_maker"]) {
    const access = buildModuleAccess({ role });
    for (const moduleKey of [
      "businessDashboard",
      "salesRaw",
      "returnsAboveSales",
      "expectedCollection",
      "ledgerInvoices",
      "expectedStockedSales",
      "activeCustomers",
      "myPerformance",
      "salesmanIncentive",
      "annualRebate",
      "dailyVisitReport",
      "userActivity",
      "workingHours",
      "monthlyAttendance",
      "outstandingNoGps",
      "collectionStaleOverdue",
      "potentialBadDebts",
      "legalTransfers",
      "missingCataloguePhotos",
      "itemMasterAnalysis",
      "customerMap",
      "orderedNotInSales",
      "localRepeatOrder",
      "invoiceUploadTiming",
      "orderInvoiceBoard",
      "interCityStockTransfer",
      "eodStock",
      "gpsMap",
      "collectionReport",
      "receiptsNotInTally",
      "paymentSettlement",
      "outstandingCompare",
    ]) {
      assert.equal(access.canAccess(moduleKey), true, `${role} should access ${moduleKey}`);
    }
    for (const moduleKey of ["customerMaster", "customerBookShares", "kpiTargets", "schemes", "orderQuantityControls"]) {
      assert.equal(access.canAccess(moduleKey), false, `${role} should not access ${moduleKey}`);
    }
  }
  assert.equal(canViewManagementReports("invoice_maker"), true);
  assert.equal(canViewManagementReports("salesman"), false);
});
test("salesman visit plan is available to admin and field sales after promotion", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("salesmanVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("salesmanVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("salesmanVisitPlan"), true);
  assert.equal(localizedModuleLabel("salesmanVisitPlan", "en"), "Salesman Visit Plan");
  assert.equal(isSalesmanVisitPlanSalesmanAccessApproved({}), true);
  assert.equal(isSalesmanVisitPlanSalesmanAccessApproved({
    NEXT_PUBLIC_SALESMAN_VISIT_PLAN_SALESMAN_ACCESS: "false",
  }), false);
});

test("collector visit plan is on the collections menu for the collector and management", () => {
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "SM001", collectionOnlyMetadata: true }).canAccess("collectorVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("collectorVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("collectorVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("collectorVisitPlan"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("collectorVisitPlan"), false);
  const collector = buildModuleAccess({ role: "collector", salesmanCode: "CL01", collectionOnlyMetadata: true });
  assert.equal(pinnedModuleKeysForAccess(collector)[0], "collectorVisitPlan");
  assert.equal(localizedModuleLabel("collectorVisitPlan", "en"), "Collector Visit Plan");
  assert.equal(moduleLabelForPath("/management/collector-visit-plan", "ar"), "خطة زيارات المحصل");
  const collections = listAccessibleNavGroups(buildModuleAccess({ role: "collector", salesmanCode: "CL01", collectionOnlyMetadata: true }))
    .find((group) => group.key === "collections");
  assert.equal(collections.items.some((item) => item.moduleKey === "collectorVisitPlan"), true);
});

test("collector visit plan stays on for collectors even when Role Access turns it off", () => {
  const matrix = buildDefaultRoleModuleMatrix();
  matrix.collector.collectorVisitPlan = false;
  const access = buildModuleAccess({
    role: "collector",
    salesmanCode: "SM001",
    collectionOnlyMetadata: true,
    roleModuleMatrix: matrix,
  });
  assert.equal(access.canAccess("collectorVisitPlan"), true);
});

test("collectors can open Customer Audit and Role Access cannot hide it", () => {
  const collector = buildModuleAccess({
    role: "collector",
    salesmanCode: "SM001",
    collectionOnlyMetadata: true,
  });
  assert.equal(collector.canAccess("customerAudit"), true);
  assert.equal(collector.canAccessPath("/management/customer-audit"), true);
  assert.equal(pinnedModuleKeysForAccess(collector).includes("customerAudit"), true);

  const matrix = buildDefaultRoleModuleMatrix();
  assert.equal(matrix.collector.customerAudit, true);
  matrix.collector.customerAudit = false;
  const forced = buildModuleAccess({
    role: "collector",
    salesmanCode: "SM001",
    collectionOnlyMetadata: true,
    roleModuleMatrix: matrix,
  });
  assert.equal(forced.canAccess("customerAudit"), true);
});

test("Sohail (collector boss SM005) sees the same Collections screens as the collector", () => {
  assert.equal(isCollectorBossAccess({ salesmanCode: "SM005" }), true);
  assert.equal(isCollectorBossAccess({ salesmanCode: "SOHAL" }), true);
  assert.equal(isCollectorBossAccess({ salesmanName: "Sohail Budhiya" }), true);
  assert.equal(isCollectorBossAccess({ salesmanName: "SOHAL" }), true);
  assert.equal(isCollectorBossAccess({
    userId: "34cf89cb-7526-498d-b735-d23f8d09496e",
  }), true);
  assert.equal(isCollectorBossAccess({ email: "sohail.budhiya@noorshukran.com" }), true);
  assert.equal(isCollectorBossAccess({ salesmanCode: "PARVEZ" }), false);
  const sohail = buildModuleAccess({ role: "salesman", salesmanCode: "SM005" });
  assert.equal(sohail.collectorBoss, true);
  for (const moduleKey of COLLECTOR_VISIBLE_MODULE_KEYS) {
    assert.equal(sohail.canAccess(moduleKey), true, `Sohail should access ${moduleKey}`);
  }
  assert.equal(sohail.canAccess("myDay"), true);
  assert.equal(sohail.canAccess("potentialSalesTargets"), true);
  assert.equal(sohail.canAccess("collectionRemarkImport"), false);

  const byNameOnly = buildModuleAccess({
    role: "salesman",
    salesmanCode: "X",
    salesmanName: "SOHAL",
  });
  assert.equal(byNameOnly.canAccess("collectorVisitPlan"), true);

  const byUserId = buildModuleAccess({
    role: "salesman",
    salesmanCode: "X",
    userId: "34cf89cb-7526-498d-b735-d23f8d09496e",
  });
  assert.equal(byUserId.canAccess("collectorVisitPlan"), true);

  const matrix = buildDefaultRoleModuleMatrix();
  for (const moduleKey of COLLECTOR_VISIBLE_MODULE_KEYS) {
    matrix.salesman[moduleKey] = false;
  }
  const sohailWithMatrix = buildModuleAccess({
    role: "salesman",
    salesmanCode: "SM005",
    roleModuleMatrix: matrix,
  });
  for (const moduleKey of COLLECTOR_VISIBLE_MODULE_KEYS) {
    assert.equal(sohailWithMatrix.canAccess(moduleKey), true, `matrix cannot hide ${moduleKey} from Sohail`);
  }

  const collections = listAccessibleNavGroups(sohail)
    .find((group) => group.key === "collections");
  assert.equal(collections.items.some((item) => item.moduleKey === "collectorVisitPlan"), true);
});

test("collection remark import is admin/manager only", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("collectionRemarkImport"), true);
  assert.equal(buildModuleAccess({ role: "report-user" }).canAccess("collectionRemarkImport"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("collectionRemarkImport"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" }).canAccess("collectionRemarkImport"), false);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("collectionRemarkImport"), false);
  assert.equal(localizedModuleLabel("collectionRemarkImport", "en"), "Import Collection Remarks");
  assert.equal(moduleLabelForPath("/management/collection-remark-import", "en"), "Import Collection Remarks");
  const collections = listAccessibleNavGroups(buildModuleAccess({ role: "admin" }))
    .find((group) => group.key === "collections");
  assert.equal(collections.items.some((item) => item.moduleKey === "collectionRemarkImport"), true);
});

test("KPI targets can be updated by admin and manager only", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("kpiTargets"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("kpiTargets"), true);
  assert.equal(buildModuleAccess({ role: "salesman" }).canAccess("kpiTargets"), false);
  assert.equal(localizedModuleLabel("kpiTargets", "en"), "KPI Targets");
});

test("schemes can be configured by admin and manager only", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("schemes"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("schemes"), true);
  assert.equal(buildModuleAccess({ role: "salesman" }).canAccess("schemes"), false);
  assert.equal(localizedModuleLabel("schemes", "en"), "Schemes");
});

test("admin shortcut buttons stay the same set on every page", () => {
  const access = buildModuleAccess({ role: "admin" });
  assert.deepEqual(pinnedModuleKeysForAccess(access), [
    "customerAudit",
    "paymentCollections",
    "upload",
    "dailyVisitReport",
  ]);
  assert.equal(pathMatchesModuleHref("/management/customer-audit", "/management/customer-audit"), true);
  assert.equal(pathMatchesModuleHref("/management/payment-collections/legal", "/management/payment-collections"), true);
  assert.equal(pathMatchesModuleHref("/management/customer-audit", "/"), false);
});

test("salesman shortcut buttons include payment collections", () => {
  const access = buildModuleAccess({ role: "salesman", salesmanCode: "PARVEZ" });
  assert.deepEqual(pinnedModuleKeysForAccess(access), [
    "myDay",
    "customerAudit",
    "productCatalogue",
    "paymentCollections",
    "monthlyAttendance",
  ]);
});

test("localized module and nav labels return Arabic text", () => {
  assert.equal(localizedModuleLabel("newOrder", "ar"), "طلب جديد");
  assert.equal(localizedNavGroupLabel("collections", "ar"), "التحصيلات");
  assert.equal(moduleLabelForPath("/management/new-order", "ar"), "طلب جديد");
});

test("reports nav group is subdivided into themed report groups", () => {
  const groupModules = Object.fromEntries(NAV_GROUPS.map((group) => [group.key, group.modules]));
  assert.equal(groupModules.reports, undefined);
  assert.deepEqual(groupModules.salesReports, [
    "businessDashboard",
    "salesRaw",
    "mis",
    "myPerformance",
    "salesmanIncentive",
    "promoterCoverage",
    "potentialSalesTargets",
    "returnsAboveSales",
    "expectedStockedSales",
    "activeCustomers",
  ]);
  assert.deepEqual(groupModules.receivablesReports, [
    "expectedCollection",
    "annualRebate",
    "ledgerInvoices",
    "collectionStaleOverdue",
    "potentialBadDebts",
    "legalTransfers",
  ]);
  assert.deepEqual(groupModules.activityReports, [
    "dailyVisitReport",
    "userActivity",
    "workingHours",
    "monthlyAttendance",
  ]);
  assert.deepEqual(groupModules.gpsReports, [
    "outstandingNoGps",
    "customerGpsHistory",
    "customerMap",
    "gpsMap",
  ]);
  assert.deepEqual(groupModules.itemReports, [
    "itemMasterAnalysis",
    "missingCataloguePhotos",
  ]);
  assert.equal(localizedNavGroupLabel("salesReports", "en"), "Sales Reports");
  assert.equal(localizedNavGroupLabel("receivablesReports", "ar"), "المستحقات والديون");
  assert.equal(localizedNavGroupLabel("activityReports", "ar"), "الزيارات والحضور");
  assert.equal(localizedNavGroupLabel("gpsReports", "en"), "GPS & Maps");
  assert.equal(localizedNavGroupLabel("itemReports", "ar"), "تقارير الأصناف");
});

test("role access matrix defaults match built-in module flags", () => {
  const matrix = buildDefaultRoleModuleMatrix();
  assert.deepEqual(Object.keys(matrix).sort(), [...ACCESS_MATRIX_ROLES].sort());
  assert.equal(matrix.admin.roleAccess, true);
  assert.equal(matrix["report-user"].roleAccess, true);
  assert.equal(matrix.salesman.roleAccess, false);
  assert.equal(matrix.salesman.myDay, true);
  assert.equal(matrix.collector.myDay, false);
  assert.equal(matrix.collector.paymentCollections, true);
  assert.equal(moduleLabelForPath("/management/role-access", "en"), "Role Access");
});

test("role module matrix overrides grant and revoke page access", () => {
  const matrix = normalizeRoleModuleMatrix(buildDefaultRoleModuleMatrix());
  matrix.manager.upload = false;
  matrix.collector.collectionStaleOverdue = true;

  const salesman = buildModuleAccess({
    role: "salesman",
    salesmanCode: "PARVEZ",
    roleModuleMatrix: matrix,
  });
  assert.equal(salesman.canAccess("businessDashboard"), true);

  const manager = buildModuleAccess({
    role: "manager",
    roleModuleMatrix: matrix,
  });
  assert.equal(manager.canAccess("upload"), false);

  assert.equal(buildModuleAccess({
    role: "collector",
    salesmanCode: "CL01",
    collectionOnlyMetadata: true,
  }).canAccess("collectionStaleOverdue"), false);
  assert.equal(buildModuleAccess({
    role: "collector",
    salesmanCode: "CL01",
    collectionOnlyMetadata: true,
    roleModuleMatrix: matrix,
  }).canAccess("collectionStaleOverdue"), true);
});

test("stored role matrix cannot hide Business Intelligence from salesmen", () => {
  const matrix = normalizeRoleModuleMatrix({
    salesman: { businessDashboard: false, myPerformance: true },
  });
  assert.equal(matrix.salesman.businessDashboard, true);

  const salesman = buildModuleAccess({
    role: "salesman",
    salesmanCode: "PARVEZ",
    roleModuleMatrix: {
      salesman: { businessDashboard: false, myPerformance: true },
    },
  });
  assert.equal(salesman.canAccess("businessDashboard"), true);
});

test("admin and report-user cannot lose Role Access via matrix", () => {
  const matrix = normalizeRoleModuleMatrix(buildDefaultRoleModuleMatrix());
  matrix.admin.roleAccess = false;
  matrix["report-user"].roleAccess = false;

  assert.equal(buildModuleAccess({ role: "admin", roleModuleMatrix: matrix }).canAccess("roleAccess"), true);
  assert.equal(buildModuleAccess({ role: "report-user", roleModuleMatrix: matrix }).canAccess("roleAccess"), true);
  assert.equal(normalizeRoleModuleMatrix(matrix).admin.roleAccess, true);
});

test("matrix role key maps collectors and underscore role aliases", () => {
  assert.equal(matrixRoleKey({ role: "salesman", salesmanCode: "CL01" }), "collector");
  assert.equal(matrixRoleKey({ role: "report_user" }), "report-user");
  assert.equal(matrixRoleKey({ role: "product_promoter" }), "product-promoter");
});

test("stock take profile flag still grants access when role matrix is off", () => {
  const matrix = normalizeRoleModuleMatrix(buildDefaultRoleModuleMatrix());
  matrix.salesman.stockTake = false;
  const access = buildModuleAccess({
    role: "salesman",
    salesmanCode: "PARVEZ",
    stockTakeAccess: true,
    roleModuleMatrix: matrix,
  });
  assert.equal(access.canAccess("stockTake"), true);
});

test("potential sales targets is available to salesmen and report viewers, not collectors", () => {
  assert.equal(buildModuleAccess({ role: "admin" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "manager" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "invoice-maker" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }).canAccess("potentialSalesTargets"), true);
  assert.equal(buildModuleAccess({ role: "collector", salesmanCode: "CL01" }).canAccess("potentialSalesTargets"), false);
  assert.equal(buildModuleAccess({ role: "product-promoter" }).canAccess("potentialSalesTargets"), false);
  assert.equal(moduleLabelForPath("/management/potential-sales-targets", "en"), "Potential Sales Targets");
  assert.equal(localizedModuleLabel("potentialSalesTargets", "ar"), "\u0639\u0645\u0644\u0627\u0621 \u0645\u0633\u062a\u0647\u062f\u0641\u0648\u0646 \u0645\u062d\u062a\u0645\u0644\u0648\u0646");
});

test("themed report menus only include screens accessible to the role", () => {
  for (const role of ["admin", "salesman", "collector"]) {
    const access = buildModuleAccess({ role, salesmanCode: "SM001" });
    const groups = listAccessibleNavGroups(access);
    for (const group of groups) {
      assert.ok(group.items.length > 0);
      assert.deepEqual(group.items, listAccessibleModules(access, group.modules));
    }
  }
});

test("screen search matches accessible module labels only", () => {
  const admin = buildModuleAccess({ role: "admin" });
  const salesman = buildModuleAccess({ role: "salesman", salesmanCode: "SM001" });

  const misHits = filterAccessibleModulesByQuery(admin, "management mis", "en");
  assert.equal(misHits.some((item) => item.moduleKey === "mis"), true);

  const mapHits = filterAccessibleModulesByQuery(admin, "customer map", "en");
  assert.equal(mapHits.some((item) => item.moduleKey === "customerMap"), true);
  const arabicMapHits = filterAccessibleModulesByQuery(admin, "خريطة العملاء", "ar");
  assert.equal(arabicMapHits.some((item) => item.moduleKey === "customerMap"), true);

  const salesmanMapHits = filterAccessibleModulesByQuery(salesman, "customer map", "en");
  assert.equal(salesmanMapHits.some((item) => item.moduleKey === "customerMap"), false);

  assert.deepEqual(filterAccessibleModulesByQuery(admin, "   ", "en"), []);
  assert.equal(filterAccessibleModulesByQuery(admin, "zzzz-not-a-screen", "en").length, 0);
});

test("HR module: screens for admin/report-user/manager, payroll summary for report viewers, nav group before admin", () => {
  const hrKeys = ["hrEmployees", "hrMonthly", "hrLeave", "hrPayrollSummary"];
  for (const role of ["admin", "report-user", "manager"]) {
    const access = buildModuleAccess({ role });
    for (const key of hrKeys) assert.equal(access.canAccess(key), true, `${role} ${key}`);
  }

  const invoiceMaker = buildModuleAccess({ role: "invoice-maker" });
  assert.equal(invoiceMaker.canAccess("hrPayrollSummary"), true);
  assert.equal(invoiceMaker.canAccess("hrEmployees"), false);
  assert.equal(invoiceMaker.canAccess("hrMonthly"), false);
  assert.equal(invoiceMaker.canAccess("hrLeave"), false);

  for (const access of [
    buildModuleAccess({ role: "salesman", salesmanCode: "SM001" }),
    buildModuleAccess({ role: "collector", salesmanCode: "CL01" }),
    buildModuleAccess({ role: "product-promoter" }),
  ]) {
    for (const key of hrKeys) assert.equal(access.canAccess(key), false, `${access.role} ${key}`);
  }

  const keys = NAV_GROUPS.map((group) => group.key);
  assert.ok(keys.indexOf("hr") > -1);
  assert.equal(keys.indexOf("hr"), keys.indexOf("admin") - 1);
  assert.deepEqual(NAV_GROUPS.find((group) => group.key === "hr").modules, hrKeys);
  assert.equal(localizedNavGroupLabel("hr", "en"), "HR Management");
  assert.equal(localizedNavGroupLabel("hr", "ar"), "إدارة الموارد البشرية");
  assert.equal(localizedModuleLabel("hrPayrollSummary", "en"), "Payroll Summary");
  assert.equal(moduleLabelForPath("/management/hr-monthly", "en"), "HR Monthly Feed");
  assert.ok(localizedModuleLabel("hrLeave", "ar"));

  const matrix = buildDefaultRoleModuleMatrix();
  assert.equal(matrix.manager.hrEmployees, true);
  assert.equal(matrix["invoice-maker"].hrPayrollSummary, true);
  assert.equal(matrix.salesman.hrEmployees, false);
});
