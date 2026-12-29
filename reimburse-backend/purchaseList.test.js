const assert = require("node:assert/strict");
const test = require("node:test");
const {
  canReviewPurchase,
  canOverridePurchaseLocks,
  sortPurchaseOrders,
  filterPurchaseOrders,
  paginatePurchaseOrders,
  remainingItemCount,
} = require("./purchaseList");

const admin = { id: 1, role: "admin" };
const finance = { id: 2, role: "finance" };
const management = { id: 3, role: "management" };
const isSuperadmin = (user) => user?.role === "superadmin";

const orders = [
  {
    id: 1,
    po_code: "WHTB-PO-KP-191",
    status: "pending",
    urgency: "high",
    request_date: "2026-12-18 09:00",
    requestor_name: "吴晓菲 Wu XiaoFei",
    requestor_email: "wu@example.com",
    note: "Kebutuhan produksi",
    items: [{ item_name: "Diamond drill", quantity: 26 }],
  },
  {
    id: 2,
    po_code: "WHTB-PO-KP-190",
    status: "pending",
    urgency: "high",
    request_date: "2026-12-17 08:00",
    requestor_name: "Budi",
    items: Array.from({ length: 26 }, (_, i) => ({ item_name: `Item ${i + 1}`, quantity: 1 })),
  },
  {
    id: 3,
    po_code: "WHTB-PO-KO-12",
    status: "approved",
    urgency: "medium",
    request_date: "2026-12-20 10:00",
    requestor_name: "Sari",
    items: [{ item_name: "Kertas A4", quantity: 1 }],
  },
  {
    id: 4,
    po_code: "WHTB-PO-KO-13",
    status: "pending",
    urgency: "low",
    request_date: "2026-12-21 11:00",
    requestor_name: "Andi",
    items: [{ item_name: "Pulpen", quantity: 26 }],
  },
];

test("management can override purchase status and edit locks", () => {
  assert.equal(canOverridePurchaseLocks(management), true);
  assert.equal(canOverridePurchaseLocks(admin), false);
  assert.equal(canOverridePurchaseLocks(finance), false);
  assert.equal(canOverridePurchaseLocks({ role: "superadmin" }), false);
  assert.equal(canOverridePurchaseLocks({ role: "requestor" }), false);
});

test("admin and management can review a pending request", () => {
  assert.equal(canReviewPurchase(admin, orders[0], isSuperadmin), true);
  assert.equal(canReviewPurchase(management, orders[0], isSuperadmin), true);
  assert.equal(canReviewPurchase(finance, orders[0], isSuperadmin), false);
  assert.equal(canReviewPurchase(admin, orders[2], isSuperadmin), false);
  assert.equal(canReviewPurchase(management, orders[2], isSuperadmin), false);
  assert.equal(canReviewPurchase({ role: "superadmin" }, orders[0], isSuperadmin), true);
});

test("review queue keeps pending requests and drops decided ones", () => {
  const review = filterPurchaseOrders(orders, { view: "review" }, admin, isSuperadmin);
  assert.deepEqual(
    review.map((row) => row.id),
    [1, 2, 4],
  );
  const financeView = filterPurchaseOrders(orders, { view: "review" }, finance, isSuperadmin);
  assert.equal(financeView.length, 0);
  const managementView = filterPurchaseOrders(orders, { view: "review" }, management, isSuperadmin);
  assert.deepEqual(
    managementView.map((row) => row.id),
    [1, 2, 4],
  );
});

test("review sort puts the oldest high-urgency request first", () => {
  const review = sortPurchaseOrders(
    filterPurchaseOrders(orders, { view: "review" }, admin, isSuperadmin),
    "urgency",
    "review",
  );
  assert.deepEqual(
    review.map((row) => row.id),
    [2, 1, 4],
  );
});

test("all requests default to newest submission first", () => {
  const all = sortPurchaseOrders(orders, "newest", "all");
  assert.deepEqual(
    all.map((row) => row.id),
    [4, 3, 1, 2],
  );
});

test("search matches PO, requester email, and item name", () => {
  assert.equal(filterPurchaseOrders(orders, { search: "KP-191" }, admin, isSuperadmin).length, 1);
  assert.equal(filterPurchaseOrders(orders, { search: "wu@example.com" }, admin, isSuperadmin).length, 1);
  assert.equal(filterPurchaseOrders(orders, { search: "Diamond" }, admin, isSuperadmin).length, 1);
});

test("review count stays independent of search and a finance user cannot review", () => {
  const scoped = orders.map((order) => ({
    ...order,
    canReview: canReviewPurchase(admin, order, isSuperadmin),
  }));
  assert.equal(scoped.filter((order) => order.canReview).length, 3);
  assert.equal(
    filterPurchaseOrders(scoped, { view: "review", search: "KP-191" }, admin, isSuperadmin).length,
    1,
  );
  assert.equal(canReviewPurchase(finance, orders[3], isSuperadmin), false);
});

test("pagination is stable and a quantity of 26 is still one item line", () => {
  const page = paginatePurchaseOrders(orders, 2, 2);
  assert.equal(page.total, 4);
  assert.equal(page.page, 2);
  assert.deepEqual(
    page.orders.map((row) => row.id),
    [3, 4],
  );
  assert.equal(remainingItemCount(orders[0].items), 0);
  assert.equal(remainingItemCount(orders[1].items), 25);
  assert.equal(remainingItemCount(orders[3].items), 0);
});
