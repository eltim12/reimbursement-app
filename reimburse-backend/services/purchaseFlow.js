/**
 * Purchase → receipt → stock → invoice rules.
 * Quantities round half-up to 3 decimal places. Money rounds half-up to 4.
 * Unknown prices stay null. Receipt and invoice history are never rewritten here.
 */

const FULFILLMENTS = ["inventory", "direct_use", "service"];

function qty(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function money(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10000) / 10000;
}

function outstanding(line) {
  if (!line.workflowLinked) return 0;
  return Math.max(
    0,
    qty((line.orderedQty || 0) - (line.acceptedQty || 0) - (line.cancelledQty || 0)),
  );
}

function deliveryStatus(line) {
  if (!line.workflowLinked) return line.legacyStatus || "pending";
  if (line.fulfillment === "service") {
    return line.legacyStatus === "received" ? "received" : line.legacyStatus === "ordered" ? "ordered" : line.legacyStatus || "ordered";
  }
  const ordered = qty(line.orderedQty);
  const done = qty((line.acceptedQty || 0) + (line.cancelledQty || 0));
  if (ordered <= 0) return "approved";
  if (done <= 0) return "ordered";
  if (done + 1e-9 < ordered) return "partial";
  return "received";
}

function headerDelivery(lines) {
  const tracked = (lines || []).filter((line) => line.workflowLinked);
  if (!tracked.length) return null;
  const states = tracked.map(deliveryStatus);
  if (states.every((state) => state === "received")) return "received";
  if (states.some((state) => state === "partial" || state === "received")) return "partial";
  if (states.every((state) => state === "ordered")) return "ordered";
  return "partial";
}

function stockStatus(line) {
  if (!line.workflowLinked || line.fulfillment === "service" || line.fulfillment === "direct_use") {
    return "not_applicable";
  }
  if (line.postingStatus === "needs_attention") return "needs_attention";
  const accepted = qty(line.acceptedQty);
  const posted = qty(line.postedQty);
  if (accepted <= 0) return "not_applicable";
  if (posted + 1e-9 < accepted) return "pending";
  return "posted";
}

function headerStock(lines) {
  const states = (lines || []).map(stockStatus);
  if (states.includes("needs_attention")) return "needs_attention";
  if (states.includes("pending")) return "pending";
  if (states.includes("posted")) return "posted";
  return "not_applicable";
}

function invoiceHeaderStatus(lines, invoices) {
  const rows = invoices || [];
  if (!rows.length) return "waiting_invoice";
  if (rows.some((row) => row.status === "variance")) return "variance";
  if (rows.some((row) => row.status !== "matched")) return "waiting_match";
  const open = (lines || []).some((line) => line.workflowLinked && outstanding(line) > 0 && deliveryStatus(line) !== "received");
  if (open) return "waiting_match";
  return "matched";
}

function planPlaceOrder(existingLines, request) {
  const requested = Array.isArray(request?.lines) ? request.lines : [];
  if (!requested.length) return { error: "Choose at least one approved line to order" };
  const supplier = String(request.supplier || "").trim();
  const destination = String(request.destination || "").trim();
  if (!supplier) return { error: "Supplier is required before the order is placed" };
  if (!destination) return { error: "Destination is required before the order is placed" };
  const byId = new Map(existingLines.map((line) => [Number(line.id), line]));
  const placed = [];
  for (const raw of requested) {
    const line = byId.get(Number(raw.id));
    if (!line) return { error: `Line ${raw.id} is not on this PO` };
    if (line.legacyStatus !== "approved" && !line.workflowLinked) {
      return { error: `Line ${line.id} must be approved before it can be ordered` };
    }
    if (line.workflowLinked && qty(line.acceptedQty) > 0) {
      return { error: `Line ${line.id} already has receipts and cannot be re-ordered` };
    }
    const fulfillment = String(raw.fulfillment || line.fulfillment || "inventory");
    if (!FULFILLMENTS.includes(fulfillment)) return { error: `Line ${line.id} has an unknown fulfillment` };
    const orderedQty = qty(raw.orderedQty != null ? raw.orderedQty : line.quantity);
    if (orderedQty <= 0) return { error: `Line ${line.id} ordered quantity must be greater than 0` };
    if (orderedQty - qty(line.quantity) > 1e-9) {
      return { error: `Line ${line.id} cannot be ordered above the approved quantity` };
    }
    const price = raw.agreedPrice == null || raw.agreedPrice === "" ? null : money(raw.agreedPrice);
    if (raw.agreedPrice != null && raw.agreedPrice !== "" && price == null) {
      return { error: `Line ${line.id} price is not a number` };
    }
    placed.push({
      id: line.id,
      orderedQty,
      fulfillment,
      sku: raw.sku != null ? String(raw.sku).trim() : line.sku || "",
      unit: String(raw.unit || line.unit || "pcs").trim() || "pcs",
      supplier,
      destination,
      expectedDelivery: request.expectedDelivery || null,
      agreedPrice: price,
      currency: String(raw.currency || request.currency || "IDR").trim().toUpperCase() || "IDR",
    });
  }
  return { placed, supplier, destination };
}

function receiptKey(submissionId, lineId, batchNo) {
  return `${submissionId}::${lineId}::${batchNo || ""}`;
}

/** Finance UI label is "Penerima / supplier". */
function receivedNoteFromLogistics({ receiverName, supplier } = {}) {
  return [String(receiverName || "").trim(), String(supplier || "").trim()]
    .filter(Boolean)
    .join(" / ");
}

function deriveStoredOrderStatus(itemStatuses) {
  const statuses = (itemStatuses || []).filter(Boolean);
  if (!statuses.length) return "pending";
  const unique = [...new Set(statuses)];
  if (unique.length === 1) return unique[0];
  return "partial";
}

/** Same company even when the PO lines differ by case or spaces. */
function supplierKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, "");
}

function planReceipt(lines, posts, body) {
  const submissionId = String(body?.submissionId || "").trim();
  if (!submissionId) return { error: "submissionId is required" };
  const incoming = Array.isArray(body.lines) ? body.lines : [];
  if (!incoming.length) return { error: "At least one receipt line is required" };
  const byId = new Map(lines.map((line) => [Number(line.id), line]));
  const seen = new Set((posts || []).map((post) => receiptKey(post.submissionId, post.lineId, post.batchNo)));
  const apply = [];
  const exceptions = [];
  let duplicate = false;
  for (const raw of incoming) {
    const line = byId.get(Number(raw.poLineId));
    if (!line) return { error: `PO line ${raw.poLineId} was not found` };
    if (!line.workflowLinked || line.fulfillment === "service") {
      return { error: `Line ${line.id} is not open for logistics receiving` };
    }
    const lineSupplier = supplierKey(line.supplier);
    const documentSupplier = supplierKey(body.supplier);
    if (lineSupplier && documentSupplier && lineSupplier !== documentSupplier) {
      return { error: `Line ${line.id} belongs to a different supplier` };
    }
    const batchNo = String(raw.batchNo || "").trim();
    const key = receiptKey(submissionId, line.id, batchNo);
    if (seen.has(key)) {
      duplicate = true;
      continue;
    }
    const accepted = qty(raw.accepted);
    const rejected = qty(raw.rejected);
    const inspection = qty(raw.inspection);
    if (accepted < 0 || rejected < 0 || inspection < 0) return { error: "Quantities cannot be negative" };
    const arriving = qty(raw.arriving != null ? raw.arriving : accepted + rejected + inspection);
    if (Math.abs(arriving - qty(accepted + rejected + inspection)) > 0.001) {
      return { error: `Line ${line.id} must account for the full delivered quantity` };
    }
    const open = outstanding(line);
    if (accepted - open > 0.001) {
      exceptions.push({
        lineId: line.id,
        code: "over_receipt",
        attempted: accepted,
        outstanding: open,
        batchNo,
      });
      continue;
    }
    apply.push({
      lineId: line.id,
      accepted,
      rejected,
      inspection,
      batchNo,
      sku: raw.sku || line.sku || "",
      postingStatus: line.fulfillment === "inventory" && accepted > 0 ? "pending" : "not_applicable",
    });
    line.acceptedQty = qty((line.acceptedQty || 0) + accepted);
    seen.add(key);
  }
  return { submissionId, apply, exceptions, duplicate };
}

function billableQty(line) {
  return Math.max(0, qty((line.acceptedQty || 0) - (line.returnedQty || 0) - (line.allocatedQty || 0)));
}

function planMatch(line, invoiceLine, options = {}) {
  const billed = qty(invoiceLine.quantity);
  const open = billableQty(line);
  if (billed - open > 0.001 && !options.credit) {
    return { ok: false, code: "quantity", billed, open };
  }
  const agreed = line.agreedPrice == null ? null : money(line.agreedPrice);
  const billedPrice = invoiceLine.unitPrice == null || invoiceLine.unitPrice === "" ? null : money(invoiceLine.unitPrice);
  if (agreed == null) {
    return {
      ok: false,
      code: "price_missing",
      message: "Harga PO belum tersedia",
      billed,
      open,
      billedPrice,
    };
  }
  const currency = String(invoiceLine.currency || line.currency || "IDR").toUpperCase();
  const agreedCurrency = String(line.currency || "IDR").toUpperCase();
  if (currency !== agreedCurrency) {
    return { ok: false, code: "currency", currency, agreedCurrency };
  }
  if (billedPrice == null || Math.abs(billedPrice - agreed) > 0.0001) {
    return { ok: false, code: "price", agreed, billedPrice, tax: money(invoiceLine.tax), discount: money(invoiceLine.discount), freight: money(invoiceLine.freight) };
  }
  return { ok: true, billed, price: billedPrice, currency };
}

function canManualReceive(line) {
  if (!line.workflowLinked) return true;
  return line.fulfillment === "service";
}

function eligibleForLogistics(line) {
  return Boolean(
    line.workflowLinked &&
      line.fulfillment !== "service" &&
      outstanding(line) > 0 &&
      deliveryStatus(line) !== "received",
  );
}

function stripCommercial(order) {
  if (!order) return order;
  const items = (order.items || []).map((item) => {
    const next = { ...item };
    delete next.agreed_unit_price;
    delete next.agreedPrice;
    delete next.price_currency;
    delete next.currency;
    return next;
  });
  const next = { ...order, items };
  delete next.invoices;
  delete next.invoice_total;
  return next;
}

function canClose(lines, invoices) {
  const delivery = headerDelivery(lines);
  if (delivery && delivery !== "received") return { ok: false, reason: "Delivery is still open" };
  const stock = headerStock(lines);
  if (stock === "pending" || stock === "needs_attention") return { ok: false, reason: "Stock posting is not finished" };
  const invoice = invoiceHeaderStatus(lines, invoices);
  if (invoice !== "matched" && invoice !== "waiting_invoice") {
    const resolved = (invoices || []).every((row) => row.status === "matched" || row.resolved);
    if (!resolved) return { ok: false, reason: "Invoices are not matched" };
  }
  if (invoice === "waiting_invoice" && (lines || []).some((line) => line.workflowLinked && line.fulfillment !== "service" && qty(line.acceptedQty) > 0)) {
    return { ok: false, reason: "A supplier invoice is still expected" };
  }
  return { ok: true };
}

/**
 * Next PO code: `<SLUG>-PO-KO-<n>` (Kebutuhan Office) or `<SLUG>-PO-KP-<n>` (Kebutuhan Produksi).
 * <n> is one running number across KO, KP, and older `<SLUG>-PO-<n>` codes.
 */
function nextPoCode(slug, category, existingCodes) {
  const base = `${String(slug || "PO").toUpperCase().replace(/[^A-Z0-9]+/g, "") || "PO"}-PO-`;
  let max = 0;
  for (const raw of existingCodes || []) {
    const code = String(raw || "");
    if (!code.startsWith(base)) continue;
    const match = code.slice(base.length).match(/^(?:K[OP]-)?(\d+)$/);
    const n = match ? parseInt(match[1], 10) : NaN;
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${base}${category === "production" ? "KP" : "KO"}-${max + 1}`;
}

module.exports = {
  nextPoCode,
  FULFILLMENTS,
  qty,
  money,
  outstanding,
  deliveryStatus,
  headerDelivery,
  stockStatus,
  headerStock,
  invoiceHeaderStatus,
  planPlaceOrder,
  planReceipt,
  planMatch,
  billableQty,
  canManualReceive,
  eligibleForLogistics,
  stripCommercial,
  canClose,
  receiptKey,
  receivedNoteFromLogistics,
  deriveStoredOrderStatus,
  supplierKey,
};
