import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  MODULES,
  buildModuleAccess,
  listAccessibleNavGroups,
  localizedModuleLabel,
} from "../app/lib/moduleAccess.js";
import { canAccessWithoutMorningAttendance } from "../app/lib/morningAttendance.js";
import {
  TRAINING_LANGUAGES,
  TRAINING_VIDEOS,
  formatTrainingDuration,
  trainingVideoFiles,
  trainingVideosForAccess,
  trainingVideosForPath,
} from "../app/lib/trainingVideos.js";

const salesman = buildModuleAccess({ role: "salesman", salesmanCode: "SM009" });
const collector = buildModuleAccess({ role: "collector", salesmanCode: "CL01", collectionOnlyMetadata: true });
const ids = (videos) => videos.map((video) => video.id);

test("every role can open Training Videos, even before morning attendance", () => {
  for (const role of ["admin", "manager", "salesman", "collector", "invoice-maker", "product-promoter"]) {
    const access = buildModuleAccess({ role });
    assert.equal(access.canAccess("training"), true, role);
    assert.ok(listAccessibleNavGroups(access).find((group) => group.key === "home").items.some((item) => item.moduleKey === "training"));
  }
  assert.equal(localizedModuleLabel("training", "ar"), "فيديوهات التدريب");
  assert.equal(canAccessWithoutMorningAttendance(MODULES.training.href), true);
});

test("each video has both languages, a poster, a duration, and real screens", () => {
  for (const video of TRAINING_VIDEOS) {
    assert.ok(video.moduleKeys.every((key) => MODULES[key]), video.id);
    for (const language of TRAINING_LANGUAGES) {
      assert.ok(video.title[language] && video.description[language]);
      assert.ok(video.seconds[language] > 0, `${video.id} ${language} duration`);
      for (const file of Object.values(trainingVideoFiles(video, language))) {
        const path = new URL(`../public${file.split("?")[0]}`, import.meta.url);
        assert.ok(fs.statSync(path).size > 1000, file);
      }
    }
  }
});

test("a page offers the video for that page, and only to people who can open it", () => {
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/payment-collections")), ["payment-collection"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/payment-collections/legal")), ["payment-collection"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/new-order")), []);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/my-day")), ["my-day"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/new-customer")), ["new-customer"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/product-catalogue")), ["new-order", "product-catalogue", "blocked-customer-quotation"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/customer-audit")), ["customer-audit", "blocked-customer-quotation"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/salesman-visit-plan")), ["salesman-visit-plan"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/visit-without-order")), ["visit-without-order"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/pending-orders")), ["pending-orders"]);
  assert.deepEqual(ids(trainingVideosForPath(salesman, "/management/my-sales-invoices")), ["my-sales-invoices"]);
  assert.deepEqual(trainingVideosForPath(salesman, "/management/monthly-attendance"), []);
  assert.deepEqual(ids(trainingVideosForAccess(collector)), ["customer-audit", "payment-collection", "blocked-customer-quotation"]);
});

test("durations read as minutes and seconds", () => {
  assert.equal(formatTrainingDuration(145), "2:25");
  assert.equal(formatTrainingDuration(60), "1:00");
});
