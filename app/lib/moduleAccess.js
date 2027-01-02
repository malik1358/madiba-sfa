function envFlagEnabled(value, defaultValue = false) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return defaultValue;
  return raw !== "0" && raw !== "false" && raw !== "no";
}

export function isSalesmanVisitPlanSalesmanAccessApproved(
  env = typeof process !== "undefined" ? process.env : {},
) {
  return envFlagEnabled(env.NEXT_PUBLIC_SALESMAN_VISIT_PLAN_SALESMAN_ACCESS, true);
}

export const MODULES = {
  dashboard: { href: "/", label: "Dashboard" },
  management: { href: "/management", label: "Management" },
  myDay: { href: "/management/my-day", label: "My Day" },
  customerAudit: { href: "/management/customer-audit", label: "Customers Audit" },
  paymentSettlement: { href: "/management/payment-settlement", label: "Payment Settlement" },
  outstandingCompare: { href: "/management/outstanding-compare", label: "Outstanding Compare" },
  newOrder: { href: "/management/new-order", label: "New Order" },
  productCatalogue: { href: "/management/product-catalogue", label: "Product Catalogue" },
  visitWithoutOrder: { href: "/management/visit-without-order", label: "Visit Without Order" },
  pendingOrders: { href: "/management/pending-orders", label: "Old Pending Orders" },
  newCustomer: { href: "/management/new-customer", label: "New Customers" },
  myPerformance: { href: "/management/my-performance", label: "Performance" },
  mySalesInvoices: { href: "/management/my-sales-invoices", label: "My Sales Invoices" },
  myCollections: { href: "/management/my-collections", label: "My Customer Collections" },
  paymentCollections: { href: "/management/payment-collections", label: "Payment Collections" },
  collectorVisitPlan: { href: "/management/collector-visit-plan", label: "Collector Visit Plan" },
  collectionRemarkImport: { href: "/management/collection-remark-import", label: "Import Collection Remarks" },
  collectionReport: { href: "/management/collection-report", label: "Collection Report" },
  collectionStaleOverdue: { href: "/management/collection-stale-overdue", label: "Stale Overdue Collections" },
  receiptsNotInTally: { href: "/management/receipts-not-in-tally", label: "Receipts Not in Tally" },
  dailyVisitReport: { href: "/management/daily-visit-report", label: "Daily Visit Report" },
  potentialSalesTargets: { href: "/management/potential-sales-targets", label: "Potential Sales Targets" },
  userActivity: { href: "/management/user-activity", label: "User Activity" },
  workingHours: { href: "/management/working-hours", label: "Working Hours" },
  monthlyAttendance: { href: "/management/monthly-attendance", label: "Monthly Attendance" },
  businessDashboard: { href: "/management/business-dashboard", label: "Business Intelligence" },
  salesRaw: { href: "/management/sales-raw", label: "Sales Raw" },
  returnsAboveSales: { href: "/management/returns-above-sales", label: "Returns Above Sales" },
  expectedCollection: { href: "/management/expected-collection", label: "Expected Collection" },
  ledgerInvoices: { href: "/management/ledger-invoices", label: "Ledger Invoices" },
  expectedStockedSales: { href: "/management/expected-stocked-sales", label: "Expected Stocked Sales" },
  activeCustomers: { href: "/management/active-customers", label: "Active Customers" },
  mis: { href: "/management/mis", label: "Management MIS" },
  salesmanIncentive: { href: "/management/salesman-incentive", label: "Salesman Incentive" },
  annualRebate: { href: "/management/annual-rebate", label: "Annual Rebate" },
  promoterCoverage: { href: "/management/promoter-coverage", label: "Promoter Coverage" },
  customerMaster: { href: "/management/customer-master", label: "Customer Master" },
  outstandingNoGps: { href: "/management/outstanding-no-gps", label: "Outstanding Without GPS" },
  potentialBadDebts: { href: "/management/potential-bad-debts", label: "Potential Bad Debts" },
  legalTransfers: { href: "/management/legal-transfers", label: "Customers Transferred to Legal" },
  missingCataloguePhotos: { href: "/management/missing-catalogue-photos", label: "Missing Catalogue Photos" },
  itemMasterAnalysis: { href: "/management/item-master-analysis", label: "Item Master Analysis" },
  customerGpsHistory: { href: "/management/customer-gps-history", label: "Customer GPS History" },
  customerMap: { href: "/management/customer-map", label: "Customer Map" },
  salesmanVisitPlan: { href: "/management/salesman-visit-plan", label: "Salesman Visit Plan" },
  salesmanHierarchy: { href: "/management/salesman-hierarchy", label: "Salesman Hierarchy" },
  customerBookShares: { href: "/management/customer-book-shares", label: "Customer Book Shares" },
  kpiTargets: { href: "/management/kpi-targets", label: "KPI Targets" },
  schemes: { href: "/management/schemes", label: "Schemes" },
  orderQuantityControls: { href: "/management/order-quantity-controls", label: "Sales Qty Limits" },
  discontinuedItems: { href: "/management/discontinued-items", label: "Discontinued Items" },
  itemPriceHistory: { href: "/management/item-price-history", label: "Item Price History" },
  gpsMap: { href: "/management/gps-map", label: "GPS Map" },
  upload: { href: "/management/upload", label: "Imports" },
  stockTake: { href: "/management/stock-take", label: "Stock Take" },
  eodStock: { href: "/management/eod-stock", label: "End-of-day Stock" },
  orderedNotInSales: { href: "/management/ordered-not-in-sales", label: "Ordered Not in Sales" },
  localRepeatOrder: { href: "/management/local-repeat-order", label: "Repeat Order (Local)" },
  invoiceUploadTiming: { href: "/management/invoice-upload-timing", label: "Invoice Upload Timing" },
  orderInvoiceBoard: { href: "/management/order-invoice-board", label: "Order to Invoice" },
  interCityStockTransfer: { href: "/management/inter-city-stock-transfer", label: "Inter-city Stock Transfer" },
  hrEmployees: { href: "/management/hr-employees", label: "HR Employees" },
  hrMonthly: { href: "/management/hr-monthly", label: "HR Monthly Feed" },
  hrLeave: { href: "/management/hr-leave", label: "HR Leave" },
  hrPayrollSummary: { href: "/management/hr-payroll-summary", label: "Payroll Summary" },
  roleAccess: { href: "/management/role-access", label: "Role Access" },
  training: { href: "/management/training", label: "Training Videos" },
};

export const NAV_GROUPS = [
  { key: "home", label: "Home", modules: ["dashboard", "management", "training"] },
  {
    key: "field",
    label: "Field Sales",
    modules: [
      "myDay",
      "customerAudit",
      "productCatalogue",
      "visitWithoutOrder",
      "pendingOrders",
      "newCustomer",
      "mySalesInvoices",
      "salesmanVisitPlan",
      "itemPriceHistory",
    ],
  },
  {
    key: "collections",
    label: "Collections",
    modules: [
      "paymentCollections",
      "collectorVisitPlan",
      "collectionRemarkImport",
      "myCollections",
      "collectionReport",
      "receiptsNotInTally",
      "paymentSettlement",
      "outstandingCompare",
    ],
  },
  {
    key: "salesReports",
    label: "Sales Reports",
    modules: [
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
    ],
  },
  {
    key: "receivablesReports",
    label: "Receivables & Debt",
    modules: [
      "expectedCollection",
      "annualRebate",
      "ledgerInvoices",
      "collectionStaleOverdue",
      "potentialBadDebts",
      "legalTransfers",
    ],
  },
  {
    key: "activityReports",
    label: "Visits & Attendance",
    modules: [
      "dailyVisitReport",
      "userActivity",
      "workingHours",
      "monthlyAttendance",
    ],
  },
  {
    key: "gpsReports",
    label: "GPS & Maps",
    modules: [
      "outstandingNoGps",
      "customerGpsHistory",
      "customerMap",
      "gpsMap",
    ],
  },
  {
    key: "itemReports",
    label: "Item Reports",
    modules: [
      "itemMasterAnalysis",
      "missingCataloguePhotos",
    ],
  },
  {
    key: "warehouse",
    label: "Warehouse",
    modules: ["stockTake", "eodStock", "orderedNotInSales", "localRepeatOrder", "invoiceUploadTiming", "orderInvoiceBoard", "interCityStockTransfer"],
  },
  {
    key: "hr",
    label: "HR Management",
    modules: ["hrEmployees", "hrMonthly", "hrLeave", "hrPayrollSummary"],
  },
  {
    key: "admin",
    label: "Setup & Admin",
    modules: [
      "customerMaster",
      "salesmanHierarchy",
      "customerBookShares",
      "kpiTargets",
      "schemes",
      "orderQuantityControls",
      "discontinuedItems",
      "roleAccess",
      "upload",
    ],
  },
];

export function normalizeAccessRole(role) {
  return String(role || "").trim().toLowerCase().replace(/_/g, "-");
}

/** Admin and report-user share the same app access. */
export function isAdminRole(role) {
  const normalized = normalizeAccessRole(role);
  return normalized === "admin" || normalized === "report-user";
}

/** Admin-equivalent roles plus manager (common API / scope gate). */
export function isManagementRole(role) {
  const normalized = normalizeAccessRole(role);
  return isAdminRole(normalized) || normalized === "manager";
}

/** Values accepted in profiles.role / Auth metadata for admin-equivalent users. */
export const ADMIN_ROLE_VALUES = ["admin", "report-user", "report_user"];

/** Values for management-level scope checks (admin-equivalent + manager). */
export const MANAGEMENT_ROLE_VALUES = [...ADMIN_ROLE_VALUES, "manager"];

export function isInvoiceMakerRole(role) {
  const normalized = normalizeAccessRole(role);
  return normalized === "invoice-maker";
}

export function canViewManagementReports(role) {
  const normalized = normalizeAccessRole(role);
  return isAdminRole(normalized) || normalized === "manager" || isInvoiceMakerRole(normalized);
}

export function canManageOrderInvoice(role) {
  const normalized = normalizeAccessRole(role);
  return isInvoiceMakerRole(normalized) || isAdminRole(normalized) || normalized === "manager";
}

/**
 * Admin/report-user, or invoice-maker Chaina/China (IV006) —
 * Payment Settlement delete for receipts, invoices, credit notes, purchases, payments.
 */
export const RECEIPT_DELETE_ALLOWED_SALESMAN_CODES = ["IV006"];
export const SETTLEMENT_DELETE_ALLOWED_SALESMAN_CODES = RECEIPT_DELETE_ALLOWED_SALESMAN_CODES;
const SETTLEMENT_DELETE_ALLOWED_NAMES = new Set(["chaina", "china"]);

export function canDeleteSettlementTransaction(context = {}) {
  if (isAdminRole(context.role)) return true;
  const code = String(context.salesmanCode || context.salesman_code || "").trim().toUpperCase();
  if (SETTLEMENT_DELETE_ALLOWED_SALESMAN_CODES.includes(code)) return true;
  const name = String(context.salesmanName || context.salesman_name || "").trim().toLowerCase();
  return SETTLEMENT_DELETE_ALLOWED_NAMES.has(name);
}

/** @deprecated Prefer canDeleteSettlementTransaction — same gate. */
export function canDeleteReceiptRegisterEntry(context = {}) {
  return canDeleteSettlementTransaction(context);
}

export function shouldRequireTransactionGps(role) {
  return !isInvoiceMakerRole(role);
}

export function shouldRequireGpsAccessGate(role) {
  if (isManagementRole(role)) {
    return false;
  }
  return shouldRequireTransactionGps(role);
}

export function shouldEnableBackgroundGps(role) {
  if (isAdminRole(role) || isInvoiceMakerRole(role)) {
    return false;
  }
  return shouldRequireTransactionGps(role);
}

export function isProductPromoterRole(role) {
  const normalized = normalizeAccessRole(role);
  return normalized === "product-promoter";
}

export function isSalesmanRole(role) {
  return normalizeAccessRole(role) === "salesman";
}

/** On-screen "No activity recorded" dialog. Field salesmen only. */
export function shouldShowWorkdayInactivityDialog(role, { collectionOnly = false } = {}) {
  return isSalesmanRole(role) && !collectionOnly;
}

export function isCollectionOnlyAccess({ role, salesmanCode, collectionOnlyMetadata = false }) {
  const normalizedRole = normalizeAccessRole(role);
  return Boolean(collectionOnlyMetadata)
    || normalizedRole === "collector"
    || /^CL\d+$/i.test(String(salesmanCode || "").trim());
}

/**
 * Field heads who supervise the collector and must see the same Collections
 * screens the collector sees (still role `salesman`, e.g. Sohail / Sohal SM005).
 * Match on code, auth user id, email, or name — production profiles have used
 * SM005 and also name-only "SOHAIL"/"SOHAL" spellings.
 */
export const COLLECTOR_BOSS_SALESMAN_CODES = ["SM005", "SOHAIL", "SOHAL"];
export const COLLECTOR_BOSS_USER_IDS = [
  "34cf89cb-7526-498d-b735-d23f8d09496e", // sohail (SM005)
];
export const COLLECTOR_BOSS_EMAILS = ["sohail.budhiya@noorshukran.com"];
export const COLLECTOR_BOSS_NAME_TOKENS = ["SOHAIL", "SOHAL", "BUDHIYA"];

/** Modules every collector can open; bosses of collectors get these too. */
export const COLLECTOR_VISIBLE_MODULE_KEYS = [
  "collectorVisitPlan",
  "paymentCollections",
  "collectionReport",
  "receiptsNotInTally",
  "dailyVisitReport",
  "userActivity",
  "workingHours",
  "monthlyAttendance",
];

function normalizeCollectorBossToken(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isCollectorBossAccess(context = {}) {
  const code = normalizeCollectorBossToken(context.salesmanCode || context.salesman_code);
  if (code && COLLECTOR_BOSS_SALESMAN_CODES.includes(code.replace(/\s+/g, ""))) return true;

  const userId = String(context.userId || context.user_id || context.id || "").trim().toLowerCase();
  if (userId && COLLECTOR_BOSS_USER_IDS.includes(userId)) return true;

  const email = String(context.email || context.reportEmail || context.report_email || "")
    .trim()
    .toLowerCase();
  if (email && COLLECTOR_BOSS_EMAILS.includes(email)) return true;

  const nameBlob = normalizeCollectorBossToken([
    context.salesmanName,
    context.salesman_name,
    context.fullName,
    context.full_name,
    context.name,
  ].filter(Boolean).join(" "));
  if (!nameBlob) return false;
  const nameCompact = nameBlob.replace(/\s+/g, "");
  return COLLECTOR_BOSS_NAME_TOKENS.some((token) => (
    nameBlob.split(" ").includes(token) || nameCompact.includes(token)
  ));
}

export function buildModuleAccess(context = {}) {
  const role = normalizeAccessRole(context.role);
  const collectionOnly = isCollectionOnlyAccess(context);
  const isAdmin = isAdminRole(role);
  const isManager = role === "manager";
  const isSalesman = role === "salesman";
  const isInvoiceMaker = isInvoiceMakerRole(role);
  const isProductPromoter = isProductPromoterRole(role);
  const isCollector = collectionOnly;
  const isCollectorBoss = !isCollector && isCollectorBossAccess(context);
  const hasManagementReportAccess = canViewManagementReports(role);
  const seesCollectorModules = isCollector || isCollectorBoss || hasManagementReportAccess;
  const isFieldSales = isSalesman || isManager || isAdmin || isInvoiceMaker || isProductPromoter;
  const stockTakeAccess = isAdmin || Boolean(context.stockTakeAccess);

  const access = {
    role,
    salesmanCode: String(context.salesmanCode || "").trim(),
    salesmanName: String(context.salesmanName || "").trim(),
    email: String(context.email || "").trim(),
    collectionOnly: isCollector,
    collectorBoss: isCollectorBoss,
    hasManagementPanel: isAdmin || isManager || isInvoiceMaker || isCollector,
    modules: {
      dashboard: true,
      management: isAdmin || isManager || isInvoiceMaker || isCollector,
      myDay: isFieldSales && !isCollector,
      // Collectors open Customer Audit for the customer ledger and Export Ledger PDF.
      customerAudit: isCollector || (isFieldSales && !isCollector),
      paymentSettlement: isFieldSales && !isCollector,
      outstandingCompare: isFieldSales && !isCollector,
      newOrder: false,
      productCatalogue: isFieldSales && !isCollector,
      visitWithoutOrder: isFieldSales && !isCollector,
      pendingOrders: isFieldSales && !isCollector,
      newCustomer: isFieldSales && !isCollector,
      myPerformance: isFieldSales && !isCollector,
      mySalesInvoices: isFieldSales && !isCollector,
      // Legacy /management/my-collections path stays available via canAccessPath.
      myCollections: false,
      paymentCollections: isAdmin || isManager || isCollector || isInvoiceMaker || (isSalesman && !isCollector),
      collectorVisitPlan: seesCollectorModules,
      collectionRemarkImport: isAdmin || isManager,
      collectionReport: seesCollectorModules,
      collectionStaleOverdue: hasManagementReportAccess,
      receiptsNotInTally: seesCollectorModules,
      dailyVisitReport: seesCollectorModules || isSalesman,
      potentialSalesTargets: hasManagementReportAccess || (isSalesman && !isCollector),
      userActivity: seesCollectorModules,
      workingHours: seesCollectorModules,
      monthlyAttendance: seesCollectorModules || (isSalesman && !isCollector),
      businessDashboard: hasManagementReportAccess || (isSalesman && !isCollector),
      salesRaw: hasManagementReportAccess,
      returnsAboveSales: hasManagementReportAccess,
      expectedCollection: hasManagementReportAccess,
      ledgerInvoices: hasManagementReportAccess,
      expectedStockedSales: hasManagementReportAccess,
      activeCustomers: hasManagementReportAccess,
      mis: isAdmin || isManager,
      salesmanIncentive: hasManagementReportAccess || (isSalesman && !isCollector),
      annualRebate: hasManagementReportAccess,
      promoterCoverage: true,
      customerMaster: isAdmin || isManager,
      outstandingNoGps: hasManagementReportAccess,
      potentialBadDebts: hasManagementReportAccess,
      legalTransfers: hasManagementReportAccess,
      missingCataloguePhotos: hasManagementReportAccess,
      itemMasterAnalysis: hasManagementReportAccess,
      customerGpsHistory: isAdmin || isManager,
      customerMap: hasManagementReportAccess,
      // Enabled for field sales after admin approval. Set NEXT_PUBLIC_SALESMAN_VISIT_PLAN_SALESMAN_ACCESS=false to lock again.
      salesmanVisitPlan: isAdmin || (
        isSalesmanVisitPlanSalesmanAccessApproved()
        && isFieldSales
        && !isCollector
      ),
      salesmanHierarchy: isAdmin || isManager || isInvoiceMaker,
      customerBookShares: isAdmin || isManager,
      kpiTargets: isAdmin || isManager,
      schemes: isAdmin || isManager,
      orderQuantityControls: isAdmin || isManager,
      discontinuedItems: isAdmin || isManager || isInvoiceMaker,
      itemPriceHistory: (isAdmin || isManager || isInvoiceMaker || isSalesman || isProductPromoter) && !isCollector,
      gpsMap: isAdmin || isInvoiceMaker || isProductPromoter,
      upload: isAdmin || isManager || isInvoiceMaker,
      eodStock: isAdmin || isManager || isInvoiceMaker,
      orderedNotInSales: hasManagementReportAccess,
      localRepeatOrder: hasManagementReportAccess,
      invoiceUploadTiming: hasManagementReportAccess,
      orderInvoiceBoard: hasManagementReportAccess,
      interCityStockTransfer: hasManagementReportAccess,
      stockTake: stockTakeAccess,
      // HR: admin/report-user/manager open the staff screens (writes are admin|manager only, see hrAccess.js).
      hrEmployees: isAdmin || isManager,
      hrMonthly: isAdmin || isManager,
      hrLeave: isAdmin || isManager,
      hrPayrollSummary: hasManagementReportAccess,
      roleAccess: isAdmin,
      training: true,
    },
  };

  applyRoleModuleMatrixOverrides(access, context);

  // New Order is retired. A saved Role Access tick must not reopen it.
  // Anyone who still had New Order keeps Product Catalogue so they can order.
  if (access.modules.newOrder) {
    access.modules.productCatalogue = true;
  }
  access.modules.newOrder = false;

  access.hasManagementPanel = Boolean(access.modules.management);
  access.canAccess = (moduleKey) => Boolean(access.modules[moduleKey]);
  access.canAccessPath = (href) => {
    const normalizedHref = String(href || "").trim().split("?")[0];
    if (
      (normalizedHref === MODULES.myCollections.href || normalizedHref === MODULES.paymentCollections.href)
      && (access.canAccess("myCollections") || access.canAccess("paymentCollections"))
    ) {
      return true;
    }
    // Old New Order links redirect to Product Catalogue.
    if (normalizedHref === MODULES.newOrder.href) {
      return access.canAccess("productCatalogue");
    }
    const match = Object.entries(MODULES).find(([, module]) => module.href === normalizedHref);
    return match ? access.canAccess(match[0]) : true;
  };

  return access;
}

/** Roles shown as columns on the Role Access matrix (and stored in system_settings). */
export const ACCESS_MATRIX_ROLES = [
  "admin",
  "report-user",
  "manager",
  "salesman",
  "collector",
  "invoice-maker",
  "product-promoter",
];

export const ROLE_MODULE_ACCESS_SETTING_KEY = "role_module_access_v1";

/** Admin-equivalent roles always keep Role Access so the matrix cannot lock them out. */
export const ROLE_ACCESS_LOCKED_ROLES = ["admin", "report-user"];

export function matrixRoleKey(context = {}) {
  if (isCollectionOnlyAccess(context)) return "collector";
  const role = normalizeAccessRole(context.role);
  if (role === "report_user") return "report-user";
  if (role === "invoice_maker") return "invoice-maker";
  if (role === "product_promoter") return "product-promoter";
  return role || "salesman";
}

export function buildDefaultRoleModuleMatrix() {
  const matrix = {};
  for (const role of ACCESS_MATRIX_ROLES) {
    const access = buildModuleAccess({
      role,
      salesmanCode: role === "collector" ? "CL01" : "SM001",
      collectionOnlyMetadata: role === "collector",
      stockTakeAccess: false,
      // Avoid re-applying a matrix while building defaults.
      roleModuleMatrix: null,
      skipRoleModuleMatrix: true,
    });
    matrix[role] = { ...access.modules };
  }
  return matrix;
}

export function normalizeRoleModuleMatrix(input, { fillDefaults = true } = {}) {
  const defaults = buildDefaultRoleModuleMatrix();
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const matrix = {};

  for (const role of ACCESS_MATRIX_ROLES) {
    const roleSource = source[role] && typeof source[role] === "object" ? source[role] : {};
    const row = {};
    for (const moduleKey of Object.keys(MODULES)) {
      if (Object.prototype.hasOwnProperty.call(roleSource, moduleKey)) {
        row[moduleKey] = Boolean(roleSource[moduleKey]);
      } else if (fillDefaults) {
        row[moduleKey] = Boolean(defaults[role]?.[moduleKey]);
      } else {
        row[moduleKey] = Boolean(defaults[role]?.[moduleKey]);
      }
    }
    if (ROLE_ACCESS_LOCKED_ROLES.includes(role) && Object.prototype.hasOwnProperty.call(row, "roleAccess")) {
      row.roleAccess = true;
    }
    if (role === "salesman" && Object.prototype.hasOwnProperty.call(row, "businessDashboard")) {
      row.businessDashboard = true;
    }
    matrix[role] = row;
  }

  return matrix;
}

export function parseStoredRoleModuleAccess(settingValue) {
  let parsed = settingValue;
  if (typeof settingValue === "string") {
    try {
      parsed = JSON.parse(settingValue);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const matrixSource = parsed.matrix && typeof parsed.matrix === "object" ? parsed.matrix : parsed;
  return {
    matrix: normalizeRoleModuleMatrix(matrixSource),
    updatedAt: parsed.updatedAt || null,
    updatedBy: parsed.updatedBy || null,
  };
}

function applyRoleModuleMatrixOverrides(access, context = {}) {
  if (context.skipRoleModuleMatrix) return;
  const matrix = context.roleModuleMatrix;
  if (!matrix || typeof matrix !== "object") return;

  const roleKey = matrixRoleKey(context);
  const row = matrix[roleKey];
  if (!row || typeof row !== "object") return;

  for (const moduleKey of Object.keys(access.modules)) {
    if (Object.prototype.hasOwnProperty.call(row, moduleKey)) {
      access.modules[moduleKey] = Boolean(row[moduleKey]);
    }
  }

  if (ROLE_ACCESS_LOCKED_ROLES.includes(roleKey) && Object.prototype.hasOwnProperty.call(access.modules, "roleAccess")) {
    access.modules.roleAccess = true;
  }

  // Field salesmen always keep Business Intelligence (API still team-scopes sales-only, no GP).
  if (roleKey === "salesman" && Object.prototype.hasOwnProperty.call(access.modules, "businessDashboard")) {
    access.modules.businessDashboard = true;
  }

  // Collectors always keep Collector Visit Plan (Role Access cannot hide tonight's list)
  // and Customer Audit, so they can open a customer ledger and export it.
  if (roleKey === "collector" || isCollectionOnlyAccess(context)) {
    if (Object.prototype.hasOwnProperty.call(access.modules, "collectorVisitPlan")) {
      access.modules.collectorVisitPlan = true;
    }
    if (Object.prototype.hasOwnProperty.call(access.modules, "customerAudit")) {
      access.modules.customerAudit = true;
    }
  }

  // Boss of the collector (Sohail SM005) keeps the same Collections screens the collector sees.
  if (isCollectorBossAccess(context) && !isCollectionOnlyAccess(context)) {
    access.collectorBoss = true;
    for (const moduleKey of COLLECTOR_VISIBLE_MODULE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(access.modules, moduleKey)) {
        access.modules[moduleKey] = true;
      }
    }
  }

  // Per-user stock-take flag still grants Stock Take even when the role matrix is off.
  if (Boolean(context.stockTakeAccess)) {
    access.modules.stockTake = true;
  }
}

export function listAccessibleModules(access, moduleKeys) {
  return (moduleKeys || Object.keys(MODULES))
    .filter((moduleKey) => access.canAccess(moduleKey))
    .map((moduleKey) => ({
      moduleKey,
      ...MODULES[moduleKey],
    }));
}

export function listAccessibleNavGroups(access) {
  return NAV_GROUPS
    .map((group) => ({
      ...group,
      items: listAccessibleModules(access, group.modules),
    }))
    .filter((group) => group.items.length > 0);
}

/** Case-insensitive screen search across accessible modules (EN + AR labels). */
export function filterAccessibleModulesByQuery(access, query = "", language = "en") {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return [];

  return listAccessibleModules(access)
    .map((item) => {
      const label = localizedModuleLabel(item.moduleKey, language)
        || localizedModuleLabel(item.moduleKey, "en")
        || item.label
        || item.moduleKey;
      const en = localizedModuleLabel(item.moduleKey, "en").toLowerCase();
      const ar = localizedModuleLabel(item.moduleKey, "ar").toLowerCase();
      const key = String(item.moduleKey || "").toLowerCase();
      const href = String(item.href || "").toLowerCase();
      const haystack = `${en} ${ar} ${key} ${href}`;
      if (!haystack.includes(needle)) return null;
      return {
        ...item,
        label,
      };
    })
    .filter(Boolean);
}

export function moduleLabelForPath(href, language = "en") {
  const normalizedHref = String(href || "").trim();
  const match = Object.entries(MODULES).find(([, module]) => module.href === normalizedHref);
  if (!match) return null;
  return localizedModuleLabel(match[0], language);
}

export const MODULE_LABELS = {
  dashboard: { en: "Dashboard", ar: "الرئيسية" },
  management: { en: "Management", ar: "الإدارة" },
  training: { en: "Training Videos", ar: "فيديوهات التدريب" },
  myDay: { en: "My Day", ar: "يومي" },
  customerAudit: { en: "Customers Audit", ar: "عملائي" },
  paymentSettlement: { en: "Payment Settlement", ar: "تسوية المدفوعات" },
  outstandingCompare: { en: "Outstanding Compare", ar: "مقارنة المستحقات" },
  newOrder: { en: "New Order", ar: "طلب جديد" },
  productCatalogue: { en: "Product Catalogue", ar: "كتالوج المنتجات" },
  visitWithoutOrder: { en: "Visit Without Order", ar: "زيارة بدون طلب" },
  pendingOrders: { en: "Old Pending Orders", ar: "طلبات معلقة قديمة" },
  newCustomer: { en: "New Customers", ar: "عميل جديد" },
  myPerformance: { en: "Performance", ar: "أدائي" },
  mySalesInvoices: { en: "My Sales Invoices", ar: "فواتير المبيعات" },
  myCollections: { en: "My Customer Collections", ar: "تحصيلات عملائي" },
  paymentCollections: { en: "Payment Collections", ar: "التحصيلات" },
  collectorVisitPlan: { en: "Collector Visit Plan", ar: "خطة زيارات المحصل" },
  collectionRemarkImport: { en: "Import Collection Remarks", ar: "استيراد ملاحظات التحصيل" },
  collectionReport: { en: "Collection Report", ar: "تقرير التحصيل" },
  collectionStaleOverdue: { en: "Stale Overdue Collections", ar: "تحصيلات متأخرة راكدة" },
  receiptsNotInTally: { en: "Receipts Not in Tally", ar: "إيصالات غير موجودة في تالي" },
  dailyVisitReport: { en: "Daily Visit Report", ar: "تقرير الزيارات اليومية" },
  potentialSalesTargets: { en: "Potential Sales Targets", ar: "عملاء مستهدفون محتملون" },
  userActivity: { en: "User Activity", ar: "نشاط المستخدمين" },
  workingHours: { en: "Working Hours", ar: "ساعات العمل" },
  monthlyAttendance: { en: "Monthly Attendance", ar: "الحضور الشهري" },
  businessDashboard: { en: "Business Intelligence", ar: "ذكاء الأعمال" },
  salesRaw: { en: "Sales Raw", ar: "بيانات المبيعات الخام" },
  returnsAboveSales: { en: "Returns Above Sales", ar: "مرتجعات أعلى من المبيعات" },
  expectedCollection: { en: "Expected Collection", ar: "التحصيل المتوقع" },
  ledgerInvoices: { en: "Ledger Invoices", ar: "فواتير دفتر الأستاذ" },
  expectedStockedSales: { en: "Expected Stocked Sales", ar: "المبيعات المتوقعة مع توفر المخزون" },
  activeCustomers: { en: "Active Customers", ar: "العملاء النشطون" },
  mis: { en: "Management MIS", ar: "تقرير الإدارة" },
  salesmanIncentive: { en: "Salesman Incentive", ar: "حوافز المندوبين" },
  annualRebate: { en: "Annual Rebate", ar: "الخصم السنوي" },
  promoterCoverage: { en: "Promoter Coverage", ar: "تغطية مروج المنتجات" },
  customerMaster: { en: "Customer Master", ar: "سجل العملاء" },
  outstandingNoGps: { en: "Outstanding Without GPS", ar: "مستحقات بدون GPS" },
  potentialBadDebts: { en: "Potential Bad Debts", ar: "ديون محتملة معدومة" },
  legalTransfers: { en: "Customers Transferred to Legal", ar: "عملاء محولون للقانوني" },
  missingCataloguePhotos: { en: "Missing Catalogue Photos", ar: "صور الكتالوج الناقصة" },
  itemMasterAnalysis: { en: "Item Master Analysis", ar: "تحليل أصناف المخزون" },
  customerGpsHistory: { en: "Customer GPS History", ar: "سجل مواقع العملاء" },
  customerMap: { en: "Customer Map", ar: "خريطة العملاء" },
  salesmanVisitPlan: { en: "Salesman Visit Plan", ar: "خطة زيارات المندوب" },
  salesmanHierarchy: { en: "Salesman Hierarchy", ar: "هيكل المندوبين" },
  customerBookShares: { en: "Customer Book Shares", ar: "مشاركة دفاتر العملاء" },
  kpiTargets: { en: "KPI Targets", ar: "أهداف الأداء" },
  schemes: { en: "Schemes", ar: "العروض" },
  orderQuantityControls: { en: "Sales Qty Limits", ar: "حدود كمية البيع للعميل" },
  discontinuedItems: { en: "Discontinued Items", ar: "الأصناف المتوقفة" },
  itemPriceHistory: { en: "Item Price History", ar: "سجل أسعار الأصناف" },
  gpsMap: { en: "GPS Map", ar: "خريطة GPS" },
  upload: { en: "Imports", ar: "الاستيراد" },
  eodStock: { en: "End-of-day Stock", ar: "مخزون نهاية اليوم" },
  orderedNotInSales: { en: "Ordered Not in Sales", ar: "مطلوب وغير مباع" },
  localRepeatOrder: { en: "Repeat Order (Local)", ar: "طلب تكرار (محلي)" },
  invoiceUploadTiming: { en: "Invoice Upload Timing", ar: "توقيت رفع الفواتير" },
  orderInvoiceBoard: { en: "Order to Invoice", ar: "من الطلب إلى الفاتورة" },
  interCityStockTransfer: { en: "Inter-city Stock Transfer", ar: "نقل المخزون بين المدن" },
  stockTake: { en: "Stock Take", ar: "جرد المخزون" },
  hrEmployees: { en: "HR Employees", ar: "موظفو الموارد البشرية" },
  hrMonthly: { en: "HR Monthly Feed", ar: "بيانات الرواتب الشهرية" },
  hrLeave: { en: "HR Leave", ar: "إجازات الموظفين" },
  hrPayrollSummary: { en: "Payroll Summary", ar: "ملخص الرواتب" },
  roleAccess: { en: "Role Access", ar: "صلاحيات الأدوار" },
};

export const NAV_GROUP_LABELS = {
  home: { en: "Home", ar: "الرئيسية" },
  field: { en: "Field Sales", ar: "المبيعات الميدانية" },
  collections: { en: "Collections", ar: "التحصيلات" },
  salesReports: { en: "Sales Reports", ar: "تقارير المبيعات" },
  receivablesReports: { en: "Receivables & Debt", ar: "المستحقات والديون" },
  activityReports: { en: "Visits & Attendance", ar: "الزيارات والحضور" },
  gpsReports: { en: "GPS & Maps", ar: "الخرائط و GPS" },
  itemReports: { en: "Item Reports", ar: "تقارير الأصناف" },
  warehouse: { en: "Warehouse", ar: "المستودع" },
  hr: { en: "HR Management", ar: "إدارة الموارد البشرية" },
  admin: { en: "Setup & Admin", ar: "الإعداد والإدارة" },
};

export const ROLE_LABELS = {
  admin: { en: "admin", ar: "مدير النظام" },
  "report-user": { en: "report-user", ar: "مستخدم تقارير" },
  report_user: { en: "report_user", ar: "مستخدم تقارير" },
  manager: { en: "manager", ar: "مدير" },
  salesman: { en: "salesman", ar: "مندوب مبيعات" },
  collector: { en: "collector", ar: "محصل" },
  "invoice-maker": { en: "invoice-maker", ar: "مُصدر فواتير" },
  "invoice_maker": { en: "invoice_maker", ar: "مُصدر فواتير" },
  "product-promoter": { en: "product-promoter", ar: "مروج منتجات" },
};

export const PINNED_MODULE_KEYS = {
  admin: ["customerAudit", "paymentCollections", "upload", "dailyVisitReport"],
  "report-user": ["customerAudit", "paymentCollections", "upload", "dailyVisitReport"],
  manager: ["customerAudit", "paymentCollections", "upload", "dailyVisitReport"],
  salesman: ["myDay", "customerAudit", "productCatalogue", "paymentCollections", "monthlyAttendance"],
  collector: ["collectorVisitPlan", "paymentCollections", "customerAudit", "collectionReport", "receiptsNotInTally", "dailyVisitReport", "monthlyAttendance"],
  "invoice-maker": ["customerAudit", "pendingOrders", "upload", "paymentCollections"],
  "product-promoter": ["myDay", "customerAudit", "productCatalogue", "gpsMap", "promoterCoverage"],
};

export function pinnedModuleKeysForAccess(access) {
  const role = access?.collectionOnly ? "collector" : normalizeAccessRole(access?.role);
  const keys = PINNED_MODULE_KEYS[role]
    || (isAdminRole(role) ? PINNED_MODULE_KEYS.admin : null)
    || PINNED_MODULE_KEYS.salesman;
  return keys.filter((moduleKey) => access?.canAccess?.(moduleKey));
}

export function pathMatchesModuleHref(pathname, href) {
  const path = String(pathname || "").trim();
  const target = String(href || "").trim();
  if (!path || !target) return false;
  if (path === target) return true;
  if (target === "/") return false;
  return path.startsWith(`${target}/`);
}

export function localizedModuleLabel(moduleKey, language = "en") {
  const labels = MODULE_LABELS[moduleKey];
  if (labels) return labels[language] || labels.en || "";
  return MODULES[moduleKey]?.label || "";
}

export function localizedNavGroupLabel(groupKey, language = "en") {
  const labels = NAV_GROUP_LABELS[groupKey];
  if (labels) return labels[language] || labels.en || "";
  const group = NAV_GROUPS.find((entry) => entry.key === groupKey);
  return group?.label || "";
}

export function localizedRoleLabel(role, language = "en") {
  const normalized = String(role || "").trim().toLowerCase().replace(/_/g, "-");
  const labels = ROLE_LABELS[normalized] || ROLE_LABELS[String(role || "").trim().toLowerCase()];
  if (labels) return labels[language] || labels.en || normalized;
  return String(role || "").trim();
}
