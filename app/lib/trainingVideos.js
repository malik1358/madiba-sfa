import { MODULES, pathMatchesModuleHref } from "./moduleAccess.js";

/**
 * Training videos shown on /management/training. Files are `public/training/<id>-<language>.mp4`
 * with a `.jpg` poster. Bump `version` when a file is replaced, because phones cache them.
 * `moduleKeys` are the screens the video teaches, main screen first. The Training button in the
 * top bar plays it on those screens, and only people who can open one of them see the video.
 */
export const TRAINING_VIDEOS = [
  {
    id: "my-day",
    version: 1,
    moduleKeys: ["myDay"],
    title: { en: "My Day: attendance, visits, and lunch", ar: "يومي: الحضور والزيارات والغداء" },
    description: {
      en: "Morning attendance, today's visits, a visit without an order, lunch, and end of day.",
      ar: "حضور الصباح، زيارات اليوم، زيارة بدون طلب، الغداء، ونهاية اليوم.",
    },
    seconds: { en: 103, ar: 140 },
  },
  {
    id: "new-order",
    version: 1,
    moduleKeys: ["newOrder"],
    title: { en: "Make a new order", ar: "إنشاء طلب جديد" },
    description: {
      en: "Choose the customer, add items, save a draft or submit, and share the PDF on WhatsApp.",
      ar: "اختر العميل، أضف الأصناف، احفظ مسودة أو أرسل الطلب، وشارك ملف PDF على واتساب.",
    },
    seconds: { en: 89, ar: 120 },
  },
  {
    id: "new-customer",
    version: 1,
    moduleKeys: ["newCustomer"],
    title: { en: "Register a new customer", ar: "تسجيل عميل جديد" },
    description: {
      en: "Register at the shop, check for an existing customer, then create an order or plan a follow-up.",
      ar: "سجّل العميل في محله، تأكد أنه غير مسجل، ثم أنشئ طلباً أو حدد متابعة.",
    },
    seconds: { en: 103, ar: 127 },
  },
  {
    id: "product-catalogue",
    version: 1,
    moduleKeys: ["productCatalogue"],
    title: { en: "Use the Product Catalogue", ar: "استخدام كتالوج المنتجات" },
    description: {
      en: "Choose the price list, find a product, show its photos, and send a product or the catalogue link on WhatsApp.",
      ar: "اختر قائمة الأسعار، ابحث عن المنتج، اعرض صوره، وأرسل المنتج أو رابط الكتالوج على واتساب.",
    },
    seconds: { en: 121, ar: 148 },
  },
  {
    id: "customer-audit",
    version: 1,
    moduleKeys: ["customerAudit"],
    title: { en: "Check a customer before you sell", ar: "مراجعة العميل قبل البيع" },
    description: {
      en: "Open My Customers, find the customer, check unpaid bills and days to pay, then use Quick Order.",
      ar: "افتح عملائي، ابحث عن العميل، راجع الفواتير غير المدفوعة وأيام السداد، ثم استخدم الطلب السريع.",
    },
    seconds: { en: 75, ar: 108 },
  },
  {
    id: "salesman-visit-plan",
    version: 1,
    moduleKeys: ["salesmanVisitPlan"],
    title: { en: "Use the Salesman Visit Plan", ar: "استخدام خطة زيارات المندوب" },
    description: {
      en: "Open the plan from the Menu, follow the visit order, and check Sales or Collection before you go.",
      ar: "افتح الخطة من القائمة، واتبع ترتيب الزيارة، وراجع المبيعات أو التحصيل قبل أن تذهب.",
    },
    seconds: { en: 53, ar: 79 },
  },
  {
    id: "visit-without-order",
    version: 1,
    moduleKeys: ["visitWithoutOrder"],
    title: { en: "Record a visit without an order", ar: "تسجيل زيارة بدون طلب" },
    description: {
      en: "Open Visit Without Order, choose the outcome, set the next visit date, mark the items, save, and share on WhatsApp.",
      ar: "افتح زيارة بدون طلب، اختر النتيجة، حدد تاريخ الزيارة القادمة، حدد حالة الأصناف، ثم احفظ وشارك على واتساب.",
    },
    seconds: { en: 62, ar: 88 },
  },
  {
    id: "pending-orders",
    version: 1,
    moduleKeys: ["pendingOrders"],
    title: { en: "Use Old Pending Orders", ar: "استخدام طلبات معلقة قديمة" },
    description: {
      en: "Open the queue, check draft and submitted status, open the items, finish a draft, make a quotation, and send pending sync.",
      ar: "افتح القائمة، راجع حالة المسودة والمرسل، افتح الأصناف، أكمل المسودة، أنشئ عرض سعر، وأرسل المزامنة المعلقة.",
    },
    seconds: { en: 73, ar: 100 },
  },
  {
    id: "my-sales-invoices",
    version: 1,
    moduleKeys: ["mySalesInvoices"],
    title: { en: "Use My Sales Invoices", ar: "استخدام فواتير المبيعات" },
    description: {
      en: "Open My Sales Invoices, check this month's totals, search a customer or voucher, open the items, and open the customer.",
      ar: "افتح فواتير المبيعات، راجع مجاميع هذا الشهر، ابحث عن عميل أو سند، افتح الأصناف، ثم افتح العميل.",
    },
    seconds: { en: 54, ar: 69 },
  },
  {
    id: "payment-collection",
    version: 1,
    moduleKeys: ["paymentCollections"],
    title: { en: "Record a payment collection", ar: "تسجيل زيارة تحصيل" },
    description: {
      en: "Open Collections, record the payment, add the receipt photo, and save the visit.",
      ar: "افتح التحصيلات، سجّل المبلغ، أضف صورة الإيصال، ثم احفظ الزيارة.",
    },
    seconds: { en: 145, ar: 183 },
  },
  {
    id: "blocked-customer-quotation",
    version: 1,
    moduleKeys: ["newOrder", "productCatalogue", "customerAudit"],
    title: { en: "Save a quotation for a blocked customer", ar: "حفظ عرض سعر لعميل محظور" },
    description: {
      en: "When a blocked customer has zero outstanding, save a quotation and share it on WhatsApp.",
      ar: "عندما يكون رصيد العميل المحظور صفراً، احفظ عرض سعر وشاركه على واتساب.",
    },
    seconds: { en: 90, ar: 112 },
  },
];

export const TRAINING_LANGUAGES = ["ar", "en"];

export function normalizeTrainingLanguage(language) {
  return language === "ar" ? "ar" : "en";
}

export function trainingVideosForAccess(access) {
  return TRAINING_VIDEOS.filter((video) => video.moduleKeys.some((key) => access?.canAccess?.(key)));
}

/** Videos that teach the screen at `pathname`. */
export function trainingVideosForPath(access, pathname) {
  return trainingVideosForAccess(access).filter((video) => (
    video.moduleKeys.some((key) => pathMatchesModuleHref(pathname, MODULES[key]?.href))
  ));
}

export function trainingVideoFiles(video, language) {
  const base = `/training/${video.id}-${normalizeTrainingLanguage(language)}`;
  return { src: `${base}.mp4?v=${video.version}`, poster: `${base}.jpg?v=${video.version}` };
}

export function formatTrainingDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
