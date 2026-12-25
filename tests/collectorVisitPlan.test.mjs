import test from "node:test";
import assert from "node:assert/strict";

import {
  applyCollectionToBuckets,
  applyCollectionToInvoices,
  assignCollectorZones,
  buildCollectorCycle,
  buildCollectorPlanActualEmail,
  buildCollectorVisitPlanEmail,
  collectionAmountSince,
  compareCollectorPlanVisits,
  collectorPayChanceScore,
  collectorVisitBranch,
  collectorPlanActualCollections,
  collectorPlanActualDateList,
  collectorScreenVisitDate,
  resolveCollectorPlanActualScreenDate,
  compareCollectorStops,
  cycleNeedsRebuild,
  invoiceOverdueDays,
  isDueForCollectorVisit,
  over90FromBuckets,
  planCollectorDays,
  rememberCollectorPlanSentDay,
  resolveCollectorNightRun,
  resolveCollectorPlanActualRun,
  resolveCollectorVisitPlanRecipients,
  splitCollectorDay,
  summarizeCollectorInvoices,
  summarizeCollectorPlanCoverage,
} from "../app/lib/collectorVisitPlan.js";

test("the night email goes to the collector, Malik, Sohail, and Fazlur", () => {
  assert.deepEqual(
    resolveCollectorVisitPlanRecipients({}, "ahmed.hadia@noorshukran.com"),
    [
      "ahmed.hadia@noorshukran.com",
      "malik@pinasz.com",
      "sohail.budhiya@noorshukran.com",
      "fazlur.rahiman@noorshukran.com",
    ],
  );
  assert.deepEqual(
    resolveCollectorVisitPlanRecipients({ COLLECTOR_VISIT_PLAN_EMAIL_TO: "malik@pinasz.com" }, "ahmed.hadia@noorshukran.com"),
    ["malik@pinasz.com"],
  );
});

test("the collector plan screen opens on today, and Friday opens on Saturday", () => {
  assert.equal(collectorScreenVisitDate(new Date("2026-12-13T07:00:00Z")), "2026-12-13");
  assert.equal(collectorScreenVisitDate(new Date("2026-12-18T07:00:00Z")), "2026-12-19");
});

test("a pin far outside Riyadh does not become its own zone", () => {
  const customers = [];
  for (let index = 0; index < 30; index += 1) {
    customers.push({
      code: `R${index}`,
      lat: 24.6 + (index % 5) * 0.01,
      lng: 46.7 + Math.floor(index / 5) * 0.01,
      area: "Al Jazah",
    });
  }
  customers.push({ code: "FAR", lat: 26.44, lng: 50.07, area: "Dammam" });
  const zoned = assignCollectorZones(customers, 3);
  const far = zoned.find((customer) => customer.code === "FAR");
  const zones = new Set(zoned.map((customer) => customer.zone));
  assert.equal(far.far, true);
  assert.equal(zones.size, 3);
  assert.ok(zoned.filter((customer) => customer.zone === far.zone).length > 1);
});

test("collections come off the oldest aging bucket first", () => {
  const buckets = applyCollectionToBuckets({
    ">120": 100,
    "91-120": 40,
    "61-90": 20,
    "31-60": 10,
    "0-30": 5,
  }, 120);
  assert.equal(buckets[">120"], 0);
  assert.equal(buckets["91-120"], 20);
  assert.equal(buckets["61-90"], 20);
  assert.equal(over90FromBuckets(buckets), 20);
  const cleared = applyCollectionToBuckets(buckets, 20);
  assert.equal(over90FromBuckets(cleared), 0);
  assert.equal(cleared["61-90"], 20);
});

test("riyadh branch keeps field salesmen and drops building material, Dammam, and Jeddah", () => {
  assert.equal(collectorVisitBranch("ST107 MR BELAL", "Riyadh"), "riyadh");
  assert.equal(collectorVisitBranch("JUNAID", "Riyadh"), "riyadh");
  assert.equal(collectorVisitBranch("JUNAID", "Al Jubayl"), "dammam");
  assert.equal(collectorVisitBranch("MOINUDDIN KHAJA", "Dammam"), "dammam");
  assert.equal(collectorVisitBranch("BASHEER KARUVAL", "Jeddah"), "jeddah");
  assert.equal(collectorVisitBranch("ZIA", "Riyadh"), "building-material");
  assert.equal(collectorVisitBranch("AHMED HADIA", "Riyadh"), "building-material");
  // Mom/Moinudin Dammam (and Jeddah) cities stay off even when Tally salesman is Osama.
  assert.equal(collectorVisitBranch("Osama", "DAMMAM"), "dammam");
  assert.equal(collectorVisitBranch("Osama", "Jeddah"), "jeddah");
  assert.equal(collectorVisitBranch("ST106  Mr George", "Khobar"), "dammam");
});

test("six zones stay near 20 customers and keep a cluster together", () => {
  const customers = [];
  const centers = [
    [24.60, 46.70],
    [24.80, 46.65],
    [24.70, 46.90],
    [24.55, 46.80],
    [24.90, 46.80],
    [24.65, 46.55],
  ];
  centers.forEach(([lat, lng], cluster) => {
    for (let index = 0; index < 20; index += 1) {
      customers.push({
        code: `C${cluster}-${index}`,
        lat: lat + (index % 5) * 0.004,
        lng: lng + Math.floor(index / 5) * 0.004,
        area: `Area ${cluster}`,
      });
    }
  });
  const zoned = assignCollectorZones(customers, 6);
  const sizes = new Map();
  const clusterZones = new Map();
  zoned.forEach((customer) => {
    sizes.set(customer.zone, (sizes.get(customer.zone) || 0) + 1);
    const cluster = customer.code.split("-")[0];
    if (!clusterZones.has(cluster)) clusterZones.set(cluster, new Set());
    clusterZones.get(cluster).add(customer.zone);
  });
  assert.equal(zoned.length, 120);
  sizes.forEach((size) => {
    assert.ok(size >= 18 && size <= 22, `zone size ${size}`);
  });
  clusterZones.forEach((zones) => {
    assert.equal(zones.size, 1);
  });
});

test("a customer is due only when visit and collection are both more than 7 days before the visit date", () => {
  assert.equal(isDueForCollectorVisit({ lastVisit: "2026-12-05", lastCollection: "2026-11-01" }, "2026-12-13"), true);
  assert.equal(isDueForCollectorVisit({ lastVisit: "2026-12-06", lastCollection: "2026-11-01" }, "2026-12-13"), false);
  assert.equal(isDueForCollectorVisit({ lastVisit: "2026-11-01", lastCollection: "2026-12-10" }, "2026-12-13"), false);
  assert.equal(isDueForCollectorVisit({ lastVisit: "", lastCollection: "" }, "2026-12-13"), true);
});

test("collections since the outstanding file reduce the oldest invoices and can take a customer off the list", () => {
  const amount = collectionAmountSince({
    uploadDate: "2026-12-10",
    receipts: [{ date: "2026-12-11", amount: 80, type: "Receipt" }],
    visits: [
      { date: "2026-12-11", amount: 80 },
      { date: "2026-12-12", amount: 30 },
    ],
  });
  assert.equal(amount, 110);
  const open = applyCollectionToInvoices([
    { ref_no: "OLD", invoice_date: "2026-08-01", due_date: "2026-09-01", pending_amount: 100 },
    { ref_no: "NEW", invoice_date: "2026-11-20", due_date: "2026-12-20", pending_amount: 40 },
  ], amount);
  const summary = summarizeCollectorInvoices(open, "2026-12-13");
  assert.deepEqual(summary.invoices.map((invoice) => invoice.refNo), ["NEW"]);
  assert.equal(summary.over60, 0);
  assert.equal(summary.total, 30);
});

test("one invoice above 60 days keeps every outstanding invoice on the customer", () => {
  const summary = summarizeCollectorInvoices([
    { ref_no: "OLD", invoice_date: "2026-08-01", due_date: "2026-09-01", pending_amount: 500 },
    { ref_no: "NEW", invoice_date: "2026-12-01", due_date: "2026-12-31", pending_amount: 125 },
  ], "2026-12-13");
  assert.equal(summary.invoices.length, 2);
  assert.ok(summary.over60 >= 500);
  assert.equal(summary.total, 625);
  assert.ok(summary.invoices[0].overdueDays > 60);
  assert.equal(
    invoiceOverdueDays({ invoice_date: "2026-10-06", due_date: "2026-11-05" }, "2026-12-17"),
    72,
  );
});

test("61-90 alone is off the collector list and an old over-60 cycle is rebuilt", () => {
  const byCode = new Map([
    ["OLD", { code: "OLD", over90: 400, lastVisit: "2026-11-01", lastCollection: "2026-11-01" }],
    ["MID", { code: "MID", over90: 0, over60: 300, bucket6190: 300, lastVisit: "2026-10-01", lastCollection: "" }],
  ]);
  const split = splitCollectorDay(byCode, ["OLD", "MID"], "2026-12-13");
  assert.deepEqual(split.stops.map((row) => row.code), ["OLD"]);
  const oldCycle = {
    qualification: "over90",
    days: [{ date: "2026-12-13", customerCodes: ["MID"] }],
  };
  assert.equal(cycleNeedsRebuild(oldCycle, "2026-12-13"), true);
  assert.equal(cycleNeedsRebuild({
    qualification: "over90-only-min13-city",
    days: [{ date: "2026-12-13", customerCodes: ["OLD"] }],
  }, "2026-12-13"), false);
  assert.equal(cycleNeedsRebuild({
    qualification: "over90-only-min13",
    days: [{ date: "2026-12-13", customerCodes: ["OLD"] }],
  }, "2026-12-13"), true);
  assert.equal(cycleNeedsRebuild({
    qualification: "over90-min13",
    days: [{ date: "2026-12-13", customerCodes: ["OLD"] }],
  }, "2026-12-13"), true);
});

test("above-90 balances below 1000 stay on the list and do not count toward the 13", () => {
  const byCode = new Map([[
    "SMALL",
    {
      code: "SMALL",
      over90: 400,
      total: 400,
      lat: 24.7,
      lng: 46.7,
      lastVisit: "",
      lastCollection: "",
    },
  ]]);
  byCode.set("YOUNG", {
    code: "YOUNG",
    over90: 0,
    bucket6190: 5000,
    total: 5000,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
  });
  byCode.set("TINY", {
    code: "TINY",
    over90: 800,
    total: 9000,
    lat: 24.701,
    lng: 46.701,
    lastVisit: "",
    lastCollection: "",
  });
  for (let index = 0; index < 13; index += 1) {
    byCode.set(`O${index}`, {
      code: `O${index}`,
      over90: 1500,
      total: 1500,
      lat: 24.71 + (index * 0.001),
      lng: 46.71,
      lastVisit: "2026-10-01",
      lastCollection: "",
    });
  }
  const [day] = planCollectorDays({
    days: [{ date: "2026-12-13", zone: 1, area: "North", customerCodes: ["SMALL"], farCodes: [] }],
    customersByCode: byCode,
  });
  const counted = day.stops.filter((stop) => Number(stop.over90) >= 1000);
  assert.equal(counted.length, 13);
  assert.equal(day.stops[0].code, "SMALL");
  assert.equal(day.stops.some((stop) => stop.code === "YOUNG"), false);
  assert.equal(day.stops.some((stop) => stop.code === "TINY"), false);
  assert.equal(day.stops.filter((stop) => stop.added).length, 13);
  assert.equal(day.stops.length, 14);
});

test("a morning still under 13 visits adds above-60 customers and does not fill with a small above-90 balance", () => {
  const byCode = new Map();
  byCode.set("SMALL", {
    code: "SMALL",
    over90: 400,
    over60: 400,
    total: 400,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
  });
  byCode.set("TINY", {
    code: "TINY",
    over90: 800,
    over60: 800,
    total: 9000,
    lat: 24.701,
    lng: 46.701,
    lastVisit: "",
    lastCollection: "",
  });
  byCode.set("YOUNG", {
    code: "YOUNG",
    over90: 0,
    over60: 0,
    total: 5000,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
  });
  for (let index = 0; index < 2; index += 1) {
    byCode.set(`O${index}`, {
      code: `O${index}`,
      over90: 1500,
      over60: 1500,
      total: 1500,
      lat: 24.8,
      lng: 46.8,
      lastVisit: "2026-10-01",
      lastCollection: "",
    });
  }
  byCode.set("NOTDUE", {
    code: "NOTDUE",
    over90: 0,
    over60: 9000,
    bucket6190: 9000,
    total: 6348,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
    invoices: [{ refNo: "RNFD/539", overdueDays: 42, pending: 135.25 }],
  });
  for (let index = 0; index < 12; index += 1) {
    byCode.set(`S${index}`, {
      code: `S${index}`,
      over90: 0,
      over60: 200 + index,
      bucket6190: 200 + index,
      total: 200 + index,
      lat: 24.7 + (index * 0.001),
      lng: 46.7,
      lastVisit: "2026-10-01",
      lastCollection: "",
      invoices: [{ refNo: `OLD${index}`, overdueDays: 70, pending: 200 + index }],
    });
  }
  const [day] = planCollectorDays({
    days: [{ date: "2026-12-19", zone: 4, area: "Ad Dirah", customerCodes: ["SMALL"], farCodes: [] }],
    customersByCode: byCode,
  });
  const counted = day.stops.filter((stop) => Number(stop.over90) >= 1000);
  const fills = day.stops.filter((stop) => stop.addedReason === "over60");
  assert.equal(counted.length, 2);
  assert.equal(day.stops.length, 13);
  assert.equal(day.stops[0].code, "SMALL");
  assert.equal(day.stops.some((stop) => stop.code === "TINY"), false);
  assert.equal(day.stops.some((stop) => stop.code === "YOUNG"), false);
  assert.equal(fills.length, 10);
  assert.equal(day.stops.some((stop) => stop.code === "NOTDUE"), false);
  assert.ok(fills.every((stop) => !(Number(stop.over90) > 0) && Number(stop.over60) > 0));
  assert.ok(fills.every((stop) => (stop.invoices || []).some((invoice) => invoice.overdueDays > 60)));
});

test("a finished morning does not keep its missed stops away from a later morning under 13", () => {
  const byCode = new Map();
  byCode.set("MISSED", {
    code: "MISSED",
    over90: 4000,
    over60: 4000,
    total: 4000,
    lat: 24.71,
    lng: 46.71,
    lastVisit: "2026-12-01",
    lastCollection: "2026-12-01",
  });
  for (let index = 0; index < 3; index += 1) {
    byCode.set(`D${index}`, {
      code: `D${index}`,
      over90: 2500,
      over60: 2500,
      total: 2500,
      lat: 24.62,
      lng: 46.72,
      lastVisit: "2026-11-01",
      lastCollection: "",
    });
  }
  for (let index = 0; index < 12; index += 1) {
    byCode.set(`F${index}`, {
      code: `F${index}`,
      over90: 0,
      over60: 800,
      total: 800,
      lat: 24.63 + (index * 0.001),
      lng: 46.72,
      lastVisit: "2026-11-15",
      lastCollection: "",
      invoices: [{ refNo: `OLD${index}`, overdueDays: 74, pending: 800 }],
    });
  }
  const days = [
    { date: "2026-12-17", zone: 3, area: "Utayqah", customerCodes: ["MISSED"], farCodes: [] },
    { date: "2026-12-19", zone: 4, area: "Ad Dirah", customerCodes: ["D0", "D1", "D2"], farCodes: [] },
  ];
  const heldBack = planCollectorDays({ days, customersByCode: byCode });
  assert.equal(heldBack[1].stops.length < 13, true);
  assert.equal(heldBack[1].stops.some((stop) => stop.code === "MISSED"), false);

  const planned = planCollectorDays({
    days,
    customersByCode: byCode,
    claimFromDate: "2026-12-19",
  });
  const saturday = planned.find((day) => day.date === "2026-12-19");
  assert.equal(saturday.stops.length, 13);
  assert.equal(saturday.stops.some((stop) => stop.code === "MISSED"), true);
  assert.equal(saturday.stops.filter((stop) => stop.addedReason === "over60").length, 9);
});

test("a morning that already has 13 above-90 balances of SAR 1000 or more does not borrow, and keeps smaller stops", () => {
  const byCode = new Map();
  const codes = [];
  for (let index = 0; index < 13; index += 1) {
    const code = `P${index}`;
    codes.push(code);
    byCode.set(code, {
      code,
      over90: 1200,
      total: 1200,
      lat: 24.7,
      lng: 46.7,
      lastVisit: "",
      lastCollection: "",
    });
  }
  codes.push("SMALL");
  byCode.set("SMALL", {
    code: "SMALL",
    over90: 300,
    total: 300,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
  });
  byCode.set("EXTRA", {
    code: "EXTRA",
    over90: 2000,
    total: 2000,
    lat: 24.7,
    lng: 46.7,
    lastVisit: "",
    lastCollection: "",
  });
  const [day] = planCollectorDays({
    days: [{ date: "2026-12-13", zone: 1, area: "North", customerCodes: codes, farCodes: [] }],
    customersByCode: byCode,
  });
  assert.equal(day.stops.length, 14);
  assert.equal(day.stops.some((stop) => stop.code === "SMALL"), true);
  assert.equal(day.stops.some((stop) => stop.added), false);
  assert.equal(day.stops.some((stop) => stop.code === "EXTRA"), false);
});

test("the longest wait is visited first, then the higher pay chance", () => {
  const visitDate = "2026-12-13";
  const never = { code: "A", lastVisit: "", lastCollection: "", over60: 100, bucket6190: 0, bucket91120: 0 };
  const waited = { code: "B", lastVisit: "2026-10-01", lastCollection: "2026-11-20", over60: 100, bucket6190: 100, bucket91120: 0, lastOutcome: "PROMISED" };
  const recentScore = { code: "C", lastVisit: "2026-11-01", lastCollection: "2026-11-20", over60: 100, bucket6190: 100, bucket91120: 0, lastOutcome: "PROMISED" };
  const lowScore = { code: "D", lastVisit: "2026-11-01", lastCollection: "2025-01-01", over60: 100, bucket6190: 0, bucket91120: 0 };
  const ordered = [lowScore, recentScore, waited, never].sort(compareCollectorStops(visitDate));
  assert.deepEqual(ordered.map((row) => row.code), ["A", "B", "C", "D"]);
  assert.ok(collectorPayChanceScore(recentScore, visitDate) > collectorPayChanceScore(lowScore, visitDate));
});

test("thursday night does not send and friday night is saturday", () => {
  const thursday = resolveCollectorNightRun(new Date("2026-12-17T19:00:00Z"));
  const friday = resolveCollectorNightRun(new Date("2026-12-18T19:00:00Z"));
  const saturday = resolveCollectorNightRun(new Date("2026-12-12T19:00:00Z"));
  const afternoon = resolveCollectorNightRun(new Date("2026-12-12T12:00:00Z"));
  assert.equal(thursday.send, false);
  assert.equal(thursday.reason, "friday_off");
  assert.equal(friday.visitDate, "2026-12-19");
  assert.equal(saturday.visitDate, "2026-12-13");
  assert.equal(afternoon.reason, "before_10pm");
});

test("the six-day cycle skips friday and the email shows young invoices too", () => {
  const customers = Array.from({ length: 12 }, (_, index) => ({
    code: `P${index}`,
    lat: 24.6 + (index % 3) * 0.08,
    lng: 46.6 + Math.floor(index / 3) * 0.08,
    area: `Area ${index % 3}`,
  }));
  const cycle = buildCollectorCycle(customers, "2026-12-13", 6);
  assert.equal(cycle.days.length, 6);
  assert.equal(cycle.days.some((day) => day.date === "2026-12-18"), false);
  assert.equal(cycle.days[5].date, "2026-12-19");
  const byCode = new Map([["P0", {
    code: "P0",
    name: "Dar Rayhana",
    area: "Al Jazah",
    salesman: "Abdul Rehman",
    over60: 500,
    over90: 500,
    bucket120: 500,
    total: 625,
    lastVisit: "2026-11-01",
    lastCollection: "2026-11-01",
    invoices: [
      { refNo: "OLD", invoiceDate: "2026-08-01", overdueDays: 100, pending: 500 },
      { refNo: "NEW", invoiceDate: "2026-12-01", overdueDays: 0, pending: 125 },
    ],
  }]]);
  const split = splitCollectorDay(byCode, ["P0"], "2026-12-13");
  const email = buildCollectorVisitPlanEmail({
    visitDate: "2026-12-13",
    area: "Al Jazah",
    zone: 1,
    stops: split.stops,
    held: [],
    week: cycle.days.map((day) => ({ ...day, assigned: day.customerCodes.length, due: 1 })),
    outstandingAsOf: "2026-12-10",
  });
  assert.match(email.subject, /13 Dec 2026/);
  assert.match(email.html, /above 90 days/);
  assert.match(email.html, /OLD/);
  assert.match(email.html, /NEW/);
  assert.match(email.text, /Dar Rayhana/);
  assert.doesNotMatch(email.html, /Your incentive/);
});

test("collector visit plan email shows the collector month-to-date incentive", () => {
  const email = buildCollectorVisitPlanEmail({
    visitDate: "2026-12-13",
    area: "Al Jazah",
    zone: 1,
    stops: [],
    held: [],
    week: [],
    outstandingAsOf: "2026-12-10",
    incentiveSection: {
      html: "<h2>Your incentive</h2><p>Total incentive 261.14</p>",
      text: "Your incentive:\n- Total incentive: 261.14 ﷼",
    },
  });
  assert.match(email.html, /Your incentive/);
  assert.match(email.html, /261\.14/);
  assert.match(email.text, /Total incentive: 261\.14/);
});

test("coverage counts Riyadh above-60 and above-90 customers left off the cycle", () => {
  const customers = [
    { code: "ON90", branch: "riyadh", legal: false, over60: 200, over90: 200 },
    { code: "OFF90", branch: "riyadh", legal: false, over60: 150, over90: 150 },
    { code: "ONLY60", branch: "riyadh", legal: false, over60: 80, over90: 0 },
    { code: "LEGAL", branch: "riyadh", legal: true, over60: 400, over90: 400 },
    { code: "DAMMAM", branch: "dammam", legal: false, over60: 300, over90: 300 },
  ];
  const cycle = {
    days: [{ date: "2026-12-14", customerCodes: ["ON90"] }],
  };
  const coverage = summarizeCollectorPlanCoverage(customers, cycle);
  assert.equal(coverage.above60, 3);
  assert.equal(coverage.above90, 2);
  assert.equal(coverage.planned, 1);
  assert.equal(coverage.notConsideredAbove90, 1);
  assert.equal(coverage.notConsideredAbove60, 2);
  const withVisit = summarizeCollectorPlanCoverage(customers, cycle, [
    { stops: [{ code: "ONLY60" }] },
  ]);
  assert.equal(withVisit.notConsideredAbove60, 1);
  assert.equal(withVisit.notConsideredAbove90, 1);
  assert.equal(withVisit.planned, 2);
});

test("thursday night still scores the day, and friday night does not", () => {
  const thursday = resolveCollectorPlanActualRun(new Date("2026-12-17T19:00:00Z"));
  const friday = resolveCollectorPlanActualRun(new Date("2026-12-18T19:00:00Z"));
  const tuesday = resolveCollectorPlanActualRun(new Date("2026-12-15T19:00:00Z"));
  const afternoon = resolveCollectorPlanActualRun(new Date("2026-12-15T12:00:00Z"));
  const justAfterMidnight = resolveCollectorPlanActualRun(new Date("2026-12-15T21:10:00Z"));
  assert.equal(thursday.send, true);
  assert.equal(thursday.reportDate, "2026-12-17");
  assert.equal(friday.send, false);
  assert.equal(friday.reason, "friday_off");
  assert.equal(tuesday.reportDate, "2026-12-15");
  assert.equal(afternoon.reason, "before_10pm");
  assert.equal(justAfterMidnight.reportDate, "2026-12-15");
});

test("plan vs visits ignores far stops and keeps missed and unplanned", () => {
  const compared = compareCollectorPlanVisits(
    [
      { code: "a1", name: "Planned Hit", area: "Olaya", total: 1500, over90: 1200, lastVisit: "2026-11-01" },
      { code: "B2", name: "Missed Shop", area: "Malaz", total: 800, over90: 800, lastVisit: "" },
    ],
    [
      { code: "A1", name: "Planned Hit", savedAt: "2026-12-15T08:00:00.000Z", outcome: "PROMISED", amount: 10, far: false },
      { code: "A1", savedAt: "2026-12-15T07:30:00.000Z", outcome: "PARTIAL", amount: 5, far: false },
      { code: "B2", name: "Missed Shop", savedAt: "2026-12-15T09:00:00.000Z", outcome: "NOT_PAID", amount: 0, far: true, distanceKm: 1.2 },
      { code: "C3", name: "Extra Shop", area: "Narjis", savedAt: "2026-12-15T10:00:00.000Z", outcome: "PAID", amount: 40, far: false },
      { code: "D4", name: "Far Extra", area: "Aziziyah", savedAt: "2026-12-15T11:00:00.000Z", outcome: "PAID", amount: 90, far: true, distanceKm: 21.038 },
    ],
  );
  assert.deepEqual(compared.visited.map((stop) => stop.code), ["A1"]);
  assert.equal(compared.visited[0].amount, 15);
  assert.equal(compared.visited[0].savedAt, "2026-12-15T07:30:00.000Z");
  assert.equal(compared.visited[0].outcome, "PARTIAL");
  assert.deepEqual(compared.missed.map((stop) => stop.code), ["B2"]);
  assert.deepEqual(compared.unplanned.map((stop) => stop.code), ["C3"]);
  assert.deepEqual(compared.far.map((stop) => stop.code), ["B2", "D4"]);
  assert.equal(compared.far[0].planned, true);
  assert.equal(compared.far[1].planned, false);
  const email = buildCollectorPlanActualEmail({
    reportDate: "2026-12-15",
    area: "Olaya",
    zone: 2,
    source: "sent",
    ...compared,
  });
  assert.equal(email.subject, "Collector plan vs visits — Tue 15 Dec 2026 — 1 of 2");
  assert.match(email.html, /Planned and visited/);
  assert.match(email.html, /Missed/);
  assert.match(email.html, /Visited without a plan/);
  assert.match(email.html, /Far visits \(not counted\)/);
  assert.match(email.html, /10:30/);
  assert.match(email.html, /Promised To Pay|Partial/);
  assert.match(email.html, /Extra Shop/);
  assert.match(email.html, /Missed Shop/);
  assert.match(email.html, /Far Extra/);
  assert.match(email.html, /21 km/);
  assert.match(email.text, /D4/);
  assert.match(email.text, /Far visits are listed separately and are not counted/);
  assert.match(email.html, /Far visits <strong style="color:#b45309;">2<\/strong> \(not counted\)/);
});

test("sent plan days keep the first send and drop the oldest", () => {
  let store = rememberCollectorPlanSentDay(null, {
    date: "2026-12-01",
    area: "Old",
    zone: 1,
    sentAt: "2026-11-30T19:00:00.000Z",
    stops: [{ code: "old", name: "Old", total: 10, over90: 10 }],
  });
  store = rememberCollectorPlanSentDay(store, {
    date: "2026-12-01",
    sentAt: "2026-12-01T19:00:00.000Z",
    stops: [{ code: "old", name: "Old again", total: 12, over90: 11 }],
  });
  assert.equal(store.days["2026-12-01"].sentAt, "2026-11-30T19:00:00.000Z");
  assert.equal(store.days["2026-12-01"].stops[0].name, "Old again");
  for (let day = 2; day <= 25; day += 1) {
    const date = `2026-12-${String(day).padStart(2, "0")}`;
    store = rememberCollectorPlanSentDay(store, { date, stops: [{ code: `C${day}` }] });
  }
  assert.equal(store.days["2026-12-01"], undefined);
  assert.equal(Object.keys(store.days).length, 24);
  assert.equal(store.days["2026-12-25"].stops[0].code, "C25");
});

test("plan vs visits screen lists working days and opens on the requested day", () => {
  const dates = collectorPlanActualDateList({
    sentDates: ["2026-12-17", "2026-12-18", "bad"],
    weekDates: ["2026-12-22", "2026-12-23", "2026-12-18"],
  });
  assert.deepEqual(dates, ["2026-12-17", "2026-12-22", "2026-12-23"]);
  assert.equal(resolveCollectorPlanActualScreenDate(dates, "2026-12-23", "2026-12-22"), "2026-12-23");
  assert.equal(resolveCollectorPlanActualScreenDate(dates, "", "2026-12-22"), "2026-12-22");
  assert.equal(resolveCollectorPlanActualScreenDate(dates, "2026-12-18", "2026-12-19"), "2026-12-17");
});

test("plan vs visits keeps far collection apart from visited collection", () => {
  const compared = compareCollectorPlanVisits(
    [{ code: "A1", name: "Planned Hit", total: 100, over90: 100 }],
    [
      { code: "A1", amount: 40, far: false, savedAt: "2026-12-19T10:00:00.000Z" },
      { code: "C3", amount: 15, far: false, savedAt: "2026-12-19T11:00:00.000Z" },
      { code: "D4", amount: 90, far: true, savedAt: "2026-12-19T12:00:00.000Z" },
    ],
  );
  assert.deepEqual(collectorPlanActualCollections(compared), { collected: 55, farCollected: 90 });
});
