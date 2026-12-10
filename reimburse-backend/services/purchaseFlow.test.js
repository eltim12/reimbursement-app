const test = require("node:test");
const assert = require("node:assert/strict");
const flow = require("./purchaseFlow");

function line(overrides = {}) {
  return {
    id: 1,
    legacyStatus: "approved",
    quantity: 100,
    unit: "pcs",
    supplier: "ACME",
    fulfillment: "inventory",
    workflowLinked: false,
    orderedQty: 0,
    acceptedQty: 0,
    cancelledQty: 0,
    postedQty: 0,
    returnedQty: 0,
    allocatedQty: 0,
    agreedPrice: 1000,
    currency: "IDR",
    sku: "SKU-1",
    ...overrides,
  };
}

test("an approved PO is not receivable until it is ordered", () => {
  const approved = line();
  assert.equal(flow.eligibleForLogistics(approved), false);
  const placed = flow.planPlaceOrder([approved], {
    supplier: "ACME",
    destination: "Plant",
    lines: [{ id: 1, orderedQty: 100, fulfillment: "inventory" }],
  });
  assert.equal(placed.error, undefined);
  const ordered = line({
    workflowLinked: true,
    legacyStatus: "ordered",
    orderedQty: placed.placed[0].orderedQty,
  });
  assert.equal(flow.eligibleForLogistics(ordered), true);
  assert.equal(flow.deliveryStatus(ordered), "ordered");
});

test("logistics receipt note joins penerima and supplier", () => {
  assert.equal(
    flow.receivedNoteFromLogistics({ receiverName: "Budi", supplier: "ACME" }),
    "Budi / ACME",
  );
  assert.equal(flow.receivedNoteFromLogistics({ supplier: "ACME" }), "ACME");
  assert.equal(
    flow.deriveStoredOrderStatus(["received", "received"]),
    "received",
  );
  assert.equal(
    flow.deriveStoredOrderStatus(["ordered", "received"]),
    "partial",
  );
});

test("split receipts move delivery from partial to received and stock posts once", () => {
  const ordered = line({ workflowLinked: true, legacyStatus: "ordered", orderedQty: 100 });
  const first = flow.planReceipt([ordered], [], {
    submissionId: "sub-1",
    supplier: "ACME",
    lines: [{ poLineId: 1, arriving: 60, accepted: 60, rejected: 0, inspection: 0 }],
  });
  assert.equal(first.apply[0].accepted, 60);
  assert.equal(flow.deliveryStatus(ordered), "partial");
  const second = flow.planReceipt([ordered], [], {
    submissionId: "sub-2",
    supplier: "ACME",
    lines: [{ poLineId: 1, arriving: 40, accepted: 40, rejected: 0, inspection: 0 }],
  });
  assert.equal(second.apply[0].accepted, 40);
  assert.equal(flow.deliveryStatus(ordered), "received");
  const retry = flow.planReceipt(
    [line({ workflowLinked: true, orderedQty: 100, acceptedQty: 100 })],
    [{ submissionId: "sub-2", lineId: 1, batchNo: "" }],
    {
      submissionId: "sub-2",
      supplier: "ACME",
      lines: [{ poLineId: 1, arriving: 40, accepted: 40, rejected: 0, inspection: 0 }],
    },
  );
  assert.equal(retry.duplicate, true);
  assert.equal(retry.apply.length, 0);
});

test("a receipt accepts the same supplier when only case or spacing differs", () => {
  const glass = line({
    id: 422,
    workflowLinked: true,
    orderedQty: 30,
    supplier: "Mulia glass",
  });
  const matched = flow.planReceipt([glass], [], {
    submissionId: "sub-supplier",
    supplier: "Mulia Glass",
    lines: [{ poLineId: 422, arriving: 30, accepted: 30, rejected: 0, inspection: 0 }],
  });
  assert.equal(matched.error, undefined);
  assert.equal(matched.apply.length, 1);

  const spaced = line({
    id: 409,
    workflowLinked: true,
    orderedQty: 3,
    supplier: "PTMulia Glass",
  });
  const spacedMatch = flow.planReceipt([spaced], [], {
    submissionId: "sub-supplier-2",
    supplier: "PT Mulia Glass",
    lines: [{ poLineId: 409, arriving: 3, accepted: 3, rejected: 0, inspection: 0 }],
  });
  assert.equal(spacedMatch.error, undefined);

  const other = flow.planReceipt([glass], [], {
    submissionId: "sub-supplier-3",
    supplier: "PT KURITA INDONESIA",
    lines: [{ poLineId: 422, arriving: 30, accepted: 30, rejected: 0, inspection: 0 }],
  });
  assert.equal(other.error, "Line 422 belongs to a different supplier");
});

test("concurrent over-receipt is an exception and damaged qty does not enter stock", () => {
  const ordered = line({ workflowLinked: true, orderedQty: 100, acceptedQty: 60 });
  const result = flow.planReceipt([ordered], [], {
    submissionId: "sub-3",
    supplier: "ACME",
    lines: [{ poLineId: 1, arriving: 50, accepted: 50, rejected: 0, inspection: 0 }],
  });
  assert.equal(result.exceptions[0].code, "over_receipt");
  assert.equal(result.apply.length, 0);
  assert.equal(ordered.acceptedQty, 60);
  const damaged = flow.planReceipt(
    [line({ id: 2, workflowLinked: true, orderedQty: 10, supplier: "ACME" })],
    [],
    {
      submissionId: "sub-4",
      supplier: "ACME",
      lines: [{ poLineId: 2, arriving: 10, accepted: 6, rejected: 3, inspection: 1 }],
    },
  );
  assert.equal(damaged.apply[0].accepted, 6);
  assert.equal(damaged.apply[0].rejected, 3);
  assert.equal(damaged.apply[0].postingStatus, "pending");
});

test("price match, missing price, and quantity hold", () => {
  const received = line({
    workflowLinked: true,
    orderedQty: 100,
    acceptedQty: 100,
    allocatedQty: 0,
    agreedPrice: 1500,
  });
  assert.equal(flow.planMatch(received, { quantity: 40, unitPrice: 1500, currency: "IDR" }).ok, true);
  const missing = flow.planMatch(
    { ...received, agreedPrice: null },
    { quantity: 10, unitPrice: 10, currency: "IDR" },
  );
  assert.equal(missing.code, "price_missing");
  const over = flow.planMatch(
    { ...received, allocatedQty: 90 },
    { quantity: 20, unitPrice: 1500, currency: "IDR" },
  );
  assert.equal(over.code, "quantity");
  const price = flow.planMatch(received, { quantity: 10, unitPrice: 1600, currency: "IDR", tax: 11, freight: 2 });
  assert.equal(price.code, "price");
  assert.equal(price.tax, 11);
  assert.equal(price.freight, 2);
});

test("commercial fields are removed for operational readers", () => {
  const stripped = flow.stripCommercial({
    po_code: "WHTB-PO-1",
    items: [{ item_name: "Glass", agreed_unit_price: 10, price_currency: "IDR" }],
    invoices: [{ id: 1 }],
  });
  assert.equal(stripped.po_code, "WHTB-PO-1");
  assert.equal(stripped.items[0].item_name, "Glass");
  assert.equal("agreed_unit_price" in stripped.items[0], false);
  assert.equal(stripped.invoices, undefined);
});

test("legacy lines can still be received manually and services do not go to logistics", () => {
  assert.equal(flow.canManualReceive(line()), true);
  const linked = line({ workflowLinked: true, fulfillment: "inventory" });
  assert.equal(flow.canManualReceive(linked), false);
  const service = line({ workflowLinked: true, fulfillment: "service", legacyStatus: "ordered", orderedQty: 1 });
  assert.equal(flow.eligibleForLogistics(service), false);
  assert.equal(flow.canManualReceive(service), true);
  assert.equal(flow.stockStatus(service), "not_applicable");
});

test("PO codes carry KO or KP and share one running number with older codes", () => {
  const existing = ["WHTB-PO-148", "WHTB-PO-149", "OTHER-PO-900"];
  assert.equal(flow.nextPoCode("whtb", "office", existing), "WHTB-PO-KO-150");
  assert.equal(flow.nextPoCode("whtb", "production", existing), "WHTB-PO-KP-150");
  assert.equal(
    flow.nextPoCode("whtb", "production", [...existing, "WHTB-PO-KO-150"]),
    "WHTB-PO-KP-151",
  );
  assert.equal(flow.nextPoCode("whtb", "office", []), "WHTB-PO-KO-1");
  assert.equal(flow.nextPoCode("pt-fortune-weston-glass", "office", []), "PTFORTUNEWESTONGLASS-PO-KO-1");
});
