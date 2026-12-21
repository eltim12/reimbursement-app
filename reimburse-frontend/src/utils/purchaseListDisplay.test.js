import assert from "node:assert/strict";
import test from "node:test";
import { formatLocaleDateShort } from "./formatters.js";
import { purchaseItemSummary, purchaseListQuery } from "./purchaseListDisplay.js";

test("compact dates use the Indonesian short month", () => {
  assert.equal(formatLocaleDateShort("2026-12-21 09:15", "en"), "21 Des 2026");
  assert.match(formatLocaleDateShort("2026-12-21", "zh"), /2026/);
});

test("item summary counts lines, not ordered quantity", () => {
  const one = purchaseItemSummary(
    [{ item_name: "Diamond drill (PZ3-95-G1/2″-6,5)", note: "6,5 mm", quantity: 26 }],
    "en",
  );
  assert.equal(one.more, 0);
  assert.equal(one.count, 1);
  assert.match(one.name, /Diamond drill/);

  const many = purchaseItemSummary(
    Array.from({ length: 26 }, (_, index) => ({ item_name: `Item ${index + 1}`, quantity: 1 })),
    "en",
  );
  assert.equal(many.more, 25);
  assert.equal(many.count, 26);
});

test("list query keeps the all view and omits the default review page", () => {
  assert.deepEqual(purchaseListQuery({ view: "review", page: 1 }), {});
  assert.deepEqual(purchaseListQuery({ view: "all", search: "KP-191", page: 2, sort: "newest" }), {
    view: "all",
    q: "KP-191",
    sort: "newest",
    page: "2",
  });
});
