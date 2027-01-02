import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { orderAuditText } from "../app/lib/orderAuditCopy.js";

test("order and audit copy switches search, submit, and history labels to Arabic", () => {
  assert.equal(orderAuditText("en", "customerSearch"), "Customer Search");
  assert.equal(orderAuditText("ar", "customerSearch"), "بحث العميل");
  assert.equal(orderAuditText("ar", "saveDraft"), "حفظ المسودة");
  assert.equal(orderAuditText("ar", "transactionHistory"), "سجل الحركات");
  assert.equal(orderAuditText("ar", "visitHistory"), "سجل الزيارات");
  assert.equal(orderAuditText("ar", "repeatLastOrder"), "إعادة آخر طلب");
});

test("New Order and Customer Audit use the shared bilingual copy", () => {
  const newOrder = fs.readFileSync(new URL("../app/management/new-order/page.js", import.meta.url), "utf8");
  const audit = fs.readFileSync(new URL("../app/management/customer-audit/page.js", import.meta.url), "utf8");
  const list = fs.readFileSync(new URL("../app/management/customer-audit/components/CustomerList.jsx", import.meta.url), "utf8");
  assert.match(newOrder, /orderAuditText/);
  assert.match(newOrder, /selectCustomerHint/);
  assert.match(audit, /language=\{language\}/);
  assert.match(list, /searchCustomerPlaceholder/);
});
