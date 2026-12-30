const path = require("path");
const fs = require("fs");
const multer = require("multer");
const flow = require("../services/purchaseFlow");
const { compressAndSaveImage } = require("../utils/imageCompression");
const {
  fetchIncomingDocument,
  fetchIncomingFile,
  fetchIncomingByPoCode,
} = require("../utils/logisticsIncoming");

const invoiceDir = path.join(__dirname, "..", "private", "invoices");

function hasCommercial(user) {
  if (!user) return false;
  if (user.purchasing_commercial) return true;
  return ["finance", "admin", "superadmin", "management"].includes(user.role);
}

function present(order, user) {
  if (!order) return order;
  return hasCommercial(user) ? order : flow.stripCommercial(order);
}

/**
 * `adoptOrdered`: logistics may receive older lines that finance marked "ordered"
 * before the order workflow existed. They count as linked, with the PO quantity
 * as the ordered quantity.
 */
function toFlowLine(row, posts, { adoptOrdered = false } = {}) {
  const mine = posts.filter((post) => Number(post.item_id) === Number(row.id));
  const accepted = mine
    .filter((post) => !post.exception_code)
    .reduce((sum, post) => sum + flow.qty(post.accepted_qty), 0);
  const posted = mine
    .filter((post) => post.posting_status === "posted" && !post.exception_code)
    .reduce((sum, post) => sum + flow.qty(post.accepted_qty), 0);
  const needs = mine.some((post) => post.posting_status === "needs_attention");
  return {
    id: row.id,
    legacyStatus: row.status,
    quantity: Number(row.quantity),
    unit: row.unit,
    supplier: row.supplier || "",
    fulfillment: row.fulfillment_type || "inventory",
    workflowLinked:
      Number(row.workflow_linked) === 1 ||
      (adoptOrdered &&
        row.status === "ordered" &&
        (row.fulfillment_type || "inventory") !== "service"),
    orderedQty: row.ordered_qty != null ? Number(row.ordered_qty) : Number(row.quantity),
    acceptedQty: accepted,
    cancelledQty: Number(row.cancelled_qty || 0),
    postedQty: posted,
    returnedQty: 0,
    allocatedQty: 0,
    postingStatus: needs ? "needs_attention" : posted > 0 ? "posted" : "pending",
    agreedPrice: row.agreed_unit_price != null ? Number(row.agreed_unit_price) : null,
    currency: row.price_currency || "IDR",
    sku: row.stock_sku || "",
  };
}

async function loadPosts(db, orderId) {
  const [rows] = await db.query(
    `SELECT * FROM purchasing_receipt_posts WHERE order_id = ? ORDER BY id ASC`,
    [orderId],
  );
  return rows;
}

async function decorate(db, order) {
  if (!order) return order;
  const posts = await loadPosts(db, order.id);
  const [invoices] = await db.query(
    `SELECT id, supplier, invoice_number, invoice_date, currency, status, total, variance_reason, attachment_path
     FROM purchasing_invoices WHERE order_id = ? ORDER BY id ASC`,
    [order.id],
  );
  let invoiceLines = [];
  if (invoices.length) {
    const [lineRows] = await db.query(
      `SELECT l.invoice_id, l.item_id, l.quantity, l.unit, l.unit_price, i.item_name
       FROM purchasing_invoice_lines l
       LEFT JOIN purchasing_order_items i ON i.id = l.item_id
       WHERE l.invoice_id IN (${invoices.map(() => "?").join(",")})`,
      invoices.map((row) => row.id),
    );
    invoiceLines = lineRows;
  }
  const lines = [];
  const [itemRows] = await db.query(
    `SELECT * FROM purchasing_order_items WHERE order_id = ?`,
    [order.id],
  );
  for (const row of itemRows) lines.push(toFlowLine(row, posts));
  const byId = new Map(lines.map((line) => [line.id, line]));
  order.items = (order.items || []).map((item) => {
    const flowLine = byId.get(item.id);
    if (!flowLine) return item;
    return {
      ...item,
      fulfillment_type: flowLine.fulfillment,
      workflow_linked: flowLine.workflowLinked ? 1 : 0,
      stock_sku: flowLine.sku,
      ordered_qty: flowLine.orderedQty,
      accepted_qty: flowLine.acceptedQty,
      cancelled_qty: flowLine.cancelledQty,
      outstanding_qty: flow.outstanding(flowLine),
      delivery_status: flow.deliveryStatus(flowLine),
      stock_status: flow.stockStatus(flowLine),
      agreed_unit_price: flowLine.agreedPrice,
      price_currency: flowLine.currency,
    };
  });
  order.delivery_status = flow.headerDelivery(lines) || order.status;
  order.stock_status = flow.headerStock(lines);
  order.invoice_status = flow.invoiceHeaderStatus(lines, invoices);
  order.receipts = posts.map((post) => ({
    id: post.id,
    document_id: post.logistics_doc_id,
    document_number: post.document_number,
    item_id: post.item_id,
    accepted_qty: Number(post.accepted_qty),
    rejected_qty: Number(post.rejected_qty),
    inspection_qty: Number(post.inspection_qty),
    posting_status: post.posting_status,
    exception_code: post.exception_code,
    submission_id: post.submission_id,
  }));
  order.invoices = invoices.map((row) => ({
    id: row.id,
    supplier: row.supplier,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    currency: row.currency,
    status: row.status,
    total: row.total != null ? Number(row.total) : null,
    variance_reason: row.variance_reason,
    attachment_path: row.attachment_path || null,
    lines: invoiceLines
      .filter((line) => line.invoice_id === row.id)
      .map((line) => ({
        item_id: line.item_id,
        item_name: line.item_name || "",
        quantity: line.quantity != null ? Number(line.quantity) : null,
        unit: line.unit || "",
        unit_price: line.unit_price != null ? Number(line.unit_price) : null,
      })),
  }));
  order.workflow_linked = order.items.some((item) => Number(item.workflow_linked) === 1);
  return order;
}

function internalOk(req) {
  const expected = process.env.PLATFORM_INTERNAL_SECRET || "";
  const got = req.headers["x-platform-internal-secret"] || "";
  return Boolean(expected) && got === expected;
}

function registerPurchaseWorkflow({
  app,
  db,
  authenticateToken,
  requireCompanyUser,
  isSuperadmin,
  canFullEditPurchasing,
  loadOrder,
}) {
  fs.mkdirSync(invoiceDir, { recursive: true });
  const upload = multer({
    dest: invoiceDir,
    limits: { fileSize: 8 * 1024 * 1024 },
  });

  async function orderOr404(req, res) {
    const order = await loadOrder(req.params.id);
    if (!order) {
      res.status(404).json({ success: false, error: "Purchase order not found" });
      return null;
    }
    if (!isSuperadmin(req.user) && order.company_id !== req.user.company_id) {
      res.status(403).json({ success: false, error: "Forbidden" });
      return null;
    }
    return decorate(db, order);
  }

  app.post(
    "/api/purchasing/:id/place-order",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (!canFullEditPurchasing(req.user)) {
          return res.status(403).json({ success: false, error: "Not allowed to place this order" });
        }
        const order = await orderOr404(req, res);
        if (!order) return;
        const priced = (req.body.lines || []).some(
          (line) => line.agreedPrice != null && line.agreedPrice !== "",
        );
        if (priced && !hasCommercial(req.user)) {
          return res.status(403).json({ success: false, error: "Commercial data grant is required to record a price" });
        }
        const [rows] = await db.query(
          `SELECT * FROM purchasing_order_items WHERE order_id = ?`,
          [order.id],
        );
        const posts = await loadPosts(db, order.id);
        const existing = rows.map((row) => toFlowLine(row, posts));
        const plan = flow.planPlaceOrder(existing, req.body || {});
        if (plan.error) return res.status(400).json({ success: false, error: plan.error });
        const conn = await db.getConnection();
        try {
          await conn.beginTransaction();
          for (const placed of plan.placed) {
            await conn.query(
              `UPDATE purchasing_order_items SET
                 status = 'ordered',
                 supplier = ?,
                 fulfillment_type = ?,
                 stock_sku = ?,
                 unit = ?,
                 ordered_qty = ?,
                 ordered_at = NOW(),
                 ordered_by_id = ?,
                 expected_delivery = ?,
                 destination_site = ?,
                 agreed_unit_price = ?,
                 price_currency = ?,
                 workflow_linked = 1
               WHERE id = ? AND order_id = ? AND status = 'approved'`,
              [
                placed.supplier,
                placed.fulfillment,
                placed.sku || null,
                placed.unit,
                placed.orderedQty,
                req.user.id,
                placed.expectedDelivery,
                placed.destination,
                placed.agreedPrice,
                placed.currency,
                placed.id,
                order.id,
              ],
            );
            await conn.query(
              `INSERT INTO purchasing_line_revisions
                 (order_id, item_id, actor_id, reason, change_json)
               VALUES (?, ?, ?, ?, ?)`,
              [
                order.id,
                placed.id,
                req.user.id,
                "place-order",
                JSON.stringify({ orderedQty: placed.orderedQty, supplier: placed.supplier, sku: placed.sku }),
              ],
            );
          }
          await conn.query(
            `UPDATE purchasing_orders SET destination_site = ?, expected_delivery = ?, status_updated_at = NOW() WHERE id = ?`,
            [plan.destination, req.body.expectedDelivery || null, order.id],
          );
          await conn.commit();
        } catch (error) {
          await conn.rollback();
          throw error;
        } finally {
          conn.release();
        }
        const fresh = present(await decorate(db, await loadOrder(order.id)), req.user);
        res.json({ success: true, order: fresh });
      } catch (error) {
        console.error("place-order", error.message);
        res.status(500).json({ success: false, error: "Could not place the order" });
      }
    },
  );

  app.post(
    "/api/purchasing/:id/accept-service",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (!canFullEditPurchasing(req.user)) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        const order = await orderOr404(req, res);
        if (!order) return;
        const itemId = Number(req.body.itemId);
        const note = String(req.body.note || "").trim();
        if (!note) return res.status(400).json({ success: false, error: "Acceptance note is required" });
        const [rows] = await db.query(
          `SELECT * FROM purchasing_order_items WHERE id = ? AND order_id = ?`,
          [itemId, order.id],
        );
        const row = rows[0];
        if (!row || row.fulfillment_type !== "service" || Number(row.workflow_linked) !== 1) {
          return res.status(400).json({ success: false, error: "Only an ordered service line can be accepted here" });
        }
        await db.query(
          `UPDATE purchasing_order_items
             SET status = 'received', received_note = ?, received_at = NOW()
           WHERE id = ?`,
          [note, itemId],
        );
        res.json({ success: true, order: present(await decorate(db, await loadOrder(order.id)), req.user) });
      } catch (error) {
        console.error("accept-service", error.message);
        res.status(500).json({ success: false, error: "Could not accept the service" });
      }
    },
  );

  app.get("/api/internal/purchasing/by-code", async (req, res) => {
    if (!internalOk(req)) return res.status(401).json({ error: "Unauthorized" });
    const poCode = String(req.query.poCode || "").trim();
    if (!poCode) return res.status(400).json({ error: "poCode is required" });
    const [orders] = await db.query(
      `SELECT id, po_code, status, company_id FROM purchasing_orders WHERE po_code = ? LIMIT 1`,
      [poCode],
    );
    const order = orders[0];
    if (!order) return res.status(404).json({ error: "Purchase order not found" });
    const [itemRows] = await db.query(
      `SELECT * FROM purchasing_order_items WHERE order_id = ? ORDER BY sort_order ASC, id ASC`,
      [order.id],
    );
    const full = await decorate(db, { ...order, items: itemRows });
    res.json({
      order: {
        id: full.id,
        poCode: full.po_code,
        status: full.status,
        deliveryStatus: full.delivery_status,
        lines: (full.items || []).map((item) => ({
          id: item.id,
          itemName: item.item_name,
          unit: item.unit,
          ordered: Number(item.ordered_qty || item.quantity || 0),
          accepted: Number(item.accepted_qty || 0),
          outstanding: Number(item.outstanding_qty || 0),
          deliveryStatus: item.delivery_status || item.status,
        })),
      },
    });
  });

  app.get(
    "/api/internal/purchasing/open-lines",
    async (req, res) => {
      if (!internalOk(req)) return res.status(401).json({ error: "Unauthorized" });
      const companyId = Number(req.query.companyId);
      const q = String(req.query.q || "").trim();
      const supplier = String(req.query.supplier || "").trim();
      const params = [];
      let orderScope = "";
      const orderParams = [];
      if (Number.isFinite(companyId) && companyId > 0) {
        orderScope += " AND o.company_id = ?";
        orderParams.push(companyId);
      }
      // One box finds a PO by number, requestor (name or email), supplier, or item.
      if (q) {
        const like = `%${q}%`;
        orderScope += ` AND (o.po_code LIKE ? OR r.name LIKE ? OR r.email LIKE ?
          OR EXISTS (
            SELECT 1 FROM purchasing_order_items s
            WHERE s.order_id = o.id AND (s.supplier LIKE ? OR s.item_name LIKE ?)
          ))`;
        orderParams.push(like, like, like, like, like);
      }
      params.push(...orderParams);
      let search = orderScope;
      if (supplier) {
        search += " AND poi.supplier = ?";
        params.push(supplier);
      }
      // Lines already placed through the order workflow, plus older POs that finance
      // marked "ordered" before the workflow existed. The first receipt adopts them.
      const [rows] = await db.query(
        `SELECT o.id AS order_id, o.po_code, o.company_id, o.destination_site,
                o.status AS order_status, o.category AS order_category, o.note AS order_note,
                r.name AS requestor_name, r.email AS requestor_email,
                poi.*
         FROM purchasing_order_items poi
         JOIN purchasing_orders o ON o.id = poi.order_id
         LEFT JOIN users r ON r.id = o.requestor_id
         WHERE (poi.workflow_linked = 1 OR poi.status = 'ordered')
           AND poi.fulfillment_type IN ('inventory', 'direct_use')
           AND poi.status IN ('ordered', 'received')
           ${search}
         ORDER BY o.id DESC, poi.sort_order ASC`,
        params,
      );
      const orderIds = [...new Set(rows.map((row) => row.order_id))];
      const posts = orderIds.length
        ? (await db.query(
            `SELECT * FROM purchasing_receipt_posts WHERE order_id IN (${orderIds.map(() => "?").join(",")})`,
            orderIds,
          ))[0]
        : [];
      const grouped = new Map();
      for (const row of rows) {
        const flowLine = toFlowLine(
          row,
          posts.filter((post) => post.order_id === row.order_id),
          { adoptOrdered: true },
        );
        if (!flow.eligibleForLogistics(flowLine)) continue;
        if (!grouped.has(row.order_id)) {
          grouped.set(row.order_id, {
            id: row.order_id,
            poCode: row.po_code,
            companyId: row.company_id,
            supplier: row.supplier || "",
            destination: row.destination_site || "",
            requestor: row.requestor_name || row.requestor_email || "",
            category: row.order_category || row.category || "",
            note: row.order_note || "",
            status: row.order_status || "ordered",
            receivable: true,
            lines: [],
          });
        }
        grouped.get(row.order_id).lines.push({
          id: row.id,
          itemName: row.item_name,
          sku: row.stock_sku || "",
          unit: row.unit,
          fulfillment: row.fulfillment_type,
          ordered: flowLine.orderedQty,
          accepted: flowLine.acceptedQty,
          outstanding: flow.outstanding(flowLine),
          cancelled: flowLine.cancelledQty,
          picture: row.picture || "",
          note: row.note || "",
        });
      }
      const orders = [...grouped.values()].filter((order) => order.lines.length);
      const [approvedRows] = await db.query(
        `SELECT o.id AS order_id, o.po_code, o.company_id, o.destination_site,
                o.status AS order_status, o.category AS order_category, o.note AS order_note,
                r.name AS requestor_name, r.email AS requestor_email,
                poi.*
         FROM purchasing_order_items poi
         JOIN purchasing_orders o ON o.id = poi.order_id
         LEFT JOIN users r ON r.id = o.requestor_id
         WHERE o.status = 'approved'
           AND poi.fulfillment_type IN ('inventory', 'direct_use')
           ${search}
         ORDER BY o.id DESC, poi.sort_order ASC`,
        params,
      );
      const found = new Set(orders.map((order) => Number(order.id)));
      const approved = new Map();
      for (const row of approvedRows) {
        if (found.has(Number(row.order_id))) continue;
        if (!approved.has(row.order_id)) {
          approved.set(row.order_id, {
            id: row.order_id,
            poCode: row.po_code,
            companyId: row.company_id,
            supplier: row.supplier || "",
            destination: row.destination_site || "",
            requestor: row.requestor_name || row.requestor_email || "",
            category: row.order_category || row.category || "",
            note: row.order_note || "",
            status: "approved",
            receivable: false,
            lines: [],
          });
        }
        approved.get(row.order_id).lines.push({
          id: row.id,
          itemName: row.item_name,
          sku: row.stock_sku || "",
          unit: row.unit,
          fulfillment: row.fulfillment_type,
          ordered: Number(row.quantity || 0),
          accepted: 0,
          outstanding: 0,
          cancelled: 0,
          picture: row.picture || "",
          note: row.note || "",
        });
      }
      orders.push(...[...approved.values()].filter((order) => order.lines.length));
      // Matches that cannot be received yet, so the search can say why.
      let unavailable = [];
      if (q) {
        const [others] = await db.query(
          `SELECT o.id, o.po_code, o.status, o.category, r.name AS requestor_name, r.email AS requestor_email
           FROM purchasing_orders o
           LEFT JOIN users r ON r.id = o.requestor_id
           WHERE 1 = 1 ${orderScope}
           ORDER BY o.id DESC
           LIMIT 20`,
          orderParams,
        );
        const listed = new Set(orders.map((order) => Number(order.id)));
        unavailable = others
          .filter((row) => !listed.has(Number(row.id)))
          .slice(0, 8)
          .map((row) => ({
            id: row.id,
            poCode: row.po_code,
            status: row.status,
            category: row.category || "",
            requestor: row.requestor_name || row.requestor_email || "",
          }));
      }
      res.json({ orders, unavailable });
    },
  );

  app.post("/api/internal/purchasing/receipts", async (req, res) => {
    if (!internalOk(req)) return res.status(401).json({ error: "Unauthorized" });
    const body = req.body || {};
    const companyId = Number(body.companyId);
    if (!Number.isFinite(companyId) || !body.submissionId || !body.documentId) {
      return res.status(400).json({ error: "companyId, submissionId, and documentId are required" });
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const lineIds = (body.lines || []).map((line) => Number(line.poLineId)).filter(Number.isFinite);
      if (!lineIds.length) {
        await conn.rollback();
        return res.status(400).json({ error: "At least one receipt line is required" });
      }
      const [rows] = await conn.query(
        `SELECT poi.*, o.company_id
         FROM purchasing_order_items poi
         JOIN purchasing_orders o ON o.id = poi.order_id
         WHERE poi.id IN (${lineIds.map(() => "?").join(",")})
         FOR UPDATE`,
        lineIds,
      );
      if (rows.some((row) => Number(row.company_id) !== companyId)) {
        await conn.rollback();
        return res.status(403).json({ error: "Company scope does not match" });
      }
      const orderIds = [...new Set(rows.map((row) => row.order_id))];
      const [posts] = await conn.query(
        `SELECT * FROM purchasing_receipt_posts WHERE order_id IN (${orderIds.map(() => "?").join(",")})`,
        orderIds,
      );
      const flowLines = rows.map((row) => toFlowLine(row, posts, { adoptOrdered: true }));
      const plan = flow.planReceipt(flowLines, posts.map((post) => ({
        submissionId: post.submission_id,
        lineId: post.item_id,
        batchNo: post.batch_no || "",
      })), body);
      if (plan.error) {
        await conn.rollback();
        return res.status(400).json({ error: plan.error });
      }
      for (const row of plan.apply) {
        const source = rows.find((item) => Number(item.id) === Number(row.lineId));
        if (Number(source.workflow_linked) !== 1) {
          // Older ordered line: from now on it follows the order workflow.
          await conn.query(
            `UPDATE purchasing_order_items
                SET workflow_linked = 1,
                    ordered_qty = COALESCE(ordered_qty, quantity),
                    fulfillment_type = COALESCE(NULLIF(fulfillment_type, ''), 'inventory'),
                    stock_sku = COALESCE(NULLIF(stock_sku, ''), ?)
              WHERE id = ? AND workflow_linked = 0`,
            [row.sku || null, row.lineId],
          );
        }
        await conn.query(
          `INSERT INTO purchasing_receipt_posts
             (company_id, order_id, item_id, logistics_doc_id, submission_id, document_number,
              accepted_qty, rejected_qty, inspection_qty, batch_no, sku, posting_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            companyId,
            source.order_id,
            row.lineId,
            String(body.documentId),
            plan.submissionId,
            body.documentNumber || null,
            row.accepted,
            row.rejected,
            row.inspection,
            row.batchNo || "",
            row.sku || null,
            row.postingStatus,
          ],
        );
      }
      for (const row of plan.exceptions) {
        const source = rows.find((item) => Number(item.id) === Number(row.lineId));
        await conn.query(
          `INSERT INTO purchasing_receipt_posts
             (company_id, order_id, item_id, logistics_doc_id, submission_id, document_number,
              accepted_qty, rejected_qty, inspection_qty, batch_no, posting_status, exception_code, exception_qty)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 'needs_attention', ?, ?)`,
          [
            companyId,
            source.order_id,
            row.lineId,
            String(body.documentId),
            plan.submissionId,
            body.documentNumber || null,
            row.batchNo || "",
            row.code,
            row.attempted,
          ],
        );
      }

      // When logistics finishes a line, mirror Diterima + penerima/supplier + bukti onto the PO.
      let proofUrl = null;
      const proof = body.proofImage || body.proof || null;
      if (proof && proof.base64 && plan.apply.length) {
        try {
          const buf = Buffer.from(String(proof.base64), "base64");
          if (buf.length > 0 && buf.length <= 2 * 1024 * 1024) {
            const saved = await compressAndSaveImage(
              buf,
              String(proof.filename || proof.fileName || "bukti-penerimaan.jpg"),
            );
            proofUrl = saved.url;
          }
        } catch (proofError) {
          console.error("receipt-proof", proofError.message);
        }
      }
      const receiverNote = flow.receivedNoteFromLogistics({
        receiverName: body.receiverName,
        supplier: body.supplier,
      });
      const supplierName = String(body.supplier || "").trim();
      const receivedAt = new Date();
      const touchedLineIds = new Set(plan.apply.map((row) => Number(row.lineId)));
      for (const line of flowLines) {
        if (!touchedLineIds.has(Number(line.id))) continue;
        if (flow.deliveryStatus(line) !== "received") continue;
        await conn.query(
          `UPDATE purchasing_order_items
              SET status = 'received',
                  supplier = COALESCE(NULLIF(?, ''), supplier),
                  received_note = COALESCE(NULLIF(?, ''), received_note),
                  received_proof_image = COALESCE(?, received_proof_image),
                  received_at = COALESCE(received_at, ?)
            WHERE id = ?`,
          [supplierName, receiverNote, proofUrl, receivedAt, line.id],
        );
      }
      for (const orderId of orderIds) {
        const [itemRows] = await conn.query(
          `SELECT id, status FROM purchasing_order_items WHERE order_id = ?`,
          [orderId],
        );
        const orderStatus = flow.deriveStoredOrderStatus(itemRows.map((row) => row.status));
        const allReceived =
          itemRows.length > 0 && itemRows.every((row) => row.status === "received");
        await conn.query(
          `UPDATE purchasing_orders
              SET status = ?,
                  status_updated_at = NOW(),
                  received_note = CASE
                    WHEN ? = 1 THEN COALESCE(NULLIF(?, ''), received_note)
                    ELSE received_note
                  END,
                  received_proof_image = CASE
                    WHEN ? = 1 THEN COALESCE(?, received_proof_image)
                    ELSE received_proof_image
                  END,
                  received_at = CASE
                    WHEN ? = 1 THEN COALESCE(received_at, ?)
                    ELSE received_at
                  END
            WHERE id = ?`,
          [
            orderStatus,
            allReceived ? 1 : 0,
            receiverNote,
            allReceived ? 1 : 0,
            proofUrl,
            allReceived ? 1 : 0,
            receivedAt,
            orderId,
          ],
        );
      }

      await conn.commit();
      res.json({
        ok: true,
        duplicate: plan.duplicate,
        applied: plan.apply,
        exceptions: plan.exceptions,
        receivedNote: receiverNote || null,
        proofUrl,
      });
    } catch (error) {
      await conn.rollback();
      if (error && error.code === "ER_DUP_ENTRY") {
        return res.json({ ok: true, duplicate: true, applied: [], exceptions: [] });
      }
      console.error("receipt-post", error.message);
      res.status(500).json({ error: "Could not record the receipt" });
    } finally {
      conn.release();
    }
  });

  app.post("/api/internal/purchasing/posting-status", async (req, res) => {
    if (!internalOk(req)) return res.status(401).json({ error: "Unauthorized" });
    const documentId = String(req.body?.documentId || "");
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    for (const line of lines) {
      const status = ["pending", "posted", "needs_attention", "not_applicable"].includes(line.status)
        ? line.status
        : "needs_attention";
      await db.query(
        `UPDATE purchasing_receipt_posts
           SET posting_status = ?
         WHERE logistics_doc_id = ? AND item_id = ? AND exception_code IS NULL`,
        [status, documentId, Number(line.poLineId)],
      );
    }
    res.json({ ok: true });
  });

  async function assertLinkedIncoming(req, res, docId) {
    const order = await orderOr404(req, res);
    if (!order) return null;
    const [posts] = await db.query(
      `SELECT id FROM purchasing_receipt_posts
       WHERE order_id = ? AND logistics_doc_id = ?
       LIMIT 1`,
      [order.id, String(docId)],
    );
    if (!posts.length) {
      res.status(404).json({ success: false, error: "Linked barang masuk was not found on this PO" });
      return null;
    }
    return order;
  }

  function rewriteAttachmentUrls(orderId, docId, attachments) {
    return (attachments || []).map((row) => {
      const storageKey = row?.storageKey ? String(row.storageKey) : "";
      if (!storageKey) return row;
      return {
        ...row,
        url: `/api/purchasing/${orderId}/incoming/${encodeURIComponent(docId)}/files/${encodeURIComponent(storageKey)}`,
      };
    });
  }

  /** Every surat jalan linked to this PO, including later partial receipts. */
  app.get(
    "/api/purchasing/:id/incoming",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const order = await orderOr404(req, res);
        if (!order) return;
        const posts = await loadPosts(db, order.id);
        const ids = new Set(
          posts.map((post) => String(post.logistics_doc_id || "").trim()).filter(Boolean),
        );
        const listed = await fetchIncomingByPoCode(order.po_code);
        if (listed.ok) {
          for (const doc of listed.documents || []) {
            if (doc?.id) ids.add(String(doc.id));
          }
        }
        const documents = [];
        for (const docId of ids) {
          const result = await fetchIncomingDocument(docId);
          if (!result.ok || !result.document) continue;
          const document = result.document;
          documents.push({
            ...document,
            deliveryNotes: rewriteAttachmentUrls(order.id, docId, document.deliveryNotes),
            goodsPhotos: rewriteAttachmentUrls(order.id, docId, document.goodsPhotos),
          });
        }
        res.json({ success: true, documents });
      } catch (error) {
        console.error("purchasing-incoming-list", error.message);
        res.status(500).json({ success: false, error: "Could not load barang masuk" });
      }
    },
  );

  /** Full logistics barang masuk detail for a receipt linked to this PO. */
  app.get(
    "/api/purchasing/:id/incoming/:docId",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const docId = String(req.params.docId || "");
        const order = await assertLinkedIncoming(req, res, docId);
        if (!order) return;
        const result = await fetchIncomingDocument(docId);
        if (!result.ok) {
          return res.status(result.status || 502).json({
            success: false,
            error: result.error || "Could not load barang masuk",
          });
        }
        const document = result.document;
        res.json({
          success: true,
          document: {
            ...document,
            deliveryNotes: rewriteAttachmentUrls(order.id, docId, document.deliveryNotes),
            goodsPhotos: rewriteAttachmentUrls(order.id, docId, document.goodsPhotos),
          },
        });
      } catch (error) {
        console.error("purchasing-incoming", error.message);
        res.status(500).json({ success: false, error: "Could not load barang masuk" });
      }
    },
  );

  /** Proxy one logistics attachment so finance can show the same lampiran gallery. */
  app.get(
    "/api/purchasing/:id/incoming/:docId/files/:key",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const docId = String(req.params.docId || "");
        const key = String(req.params.key || "");
        if (!/^[A-Za-z0-9._-]+$/.test(key)) {
          return res.status(404).json({ success: false, error: "Not found" });
        }
        const order = await assertLinkedIncoming(req, res, docId);
        if (!order) return;
        const result = await fetchIncomingFile(docId, key);
        if (!result.ok) {
          return res.status(result.status || 502).json({
            success: false,
            error: result.error || "File not found",
          });
        }
        res.setHeader("Content-Type", result.mime);
        res.setHeader("Content-Disposition", "inline");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.send(result.buffer);
      } catch (error) {
        console.error("purchasing-incoming-file", error.message);
        res.status(500).json({ success: false, error: "Could not load file" });
      }
    },
  );

  app.post(
    "/api/purchasing/:id/invoices",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (!hasCommercial(req.user)) {
          return res.status(403).json({ success: false, error: "Commercial data grant is required" });
        }
        const order = await orderOr404(req, res);
        if (!order) return;
        const supplier = String(req.body.supplier || order.items.find((item) => item.supplier)?.supplier || "").trim();
        const invoiceNumber = String(req.body.invoiceNumber || "").trim();
        if (!supplier || !invoiceNumber) {
          return res.status(400).json({ success: false, error: "Supplier and invoice number are required" });
        }
        const total = flow.money(req.body.total);
        const [dupes] = await db.query(
          `SELECT id FROM purchasing_invoices
           WHERE company_id = ? AND supplier = ? AND invoice_number = ?`,
          [order.company_id, supplier, invoiceNumber],
        );
        if (dupes.length) {
          return res.status(409).json({
            success: false,
            error: "Duplicate invoice",
            invoiceId: dupes[0].id,
          });
        }
        const [ins] = await db.query(
          `INSERT INTO purchasing_invoices
             (company_id, order_id, supplier, invoice_number, invoice_date, currency, total, attachment_path, status, created_by_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting_match', ?)`,
          [
            order.company_id,
            order.id,
            supplier,
            invoiceNumber,
            req.body.invoiceDate || null,
            String(req.body.currency || "IDR").toUpperCase(),
            total,
            req.body.attachmentPath || null,
            req.user.id,
          ],
        );
        for (const raw of req.body.lines || []) {
          await db.query(
            `INSERT INTO purchasing_invoice_lines
               (invoice_id, item_id, quantity, unit, unit_price, discount, tax, freight)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              ins.insertId,
              Number(raw.itemId),
              flow.qty(raw.quantity),
              raw.unit || "pcs",
              flow.money(raw.unitPrice),
              flow.money(raw.discount) || 0,
              flow.money(raw.tax) || 0,
              flow.money(raw.freight) || 0,
            ],
          );
        }
        res.json({ success: true, order: present(await decorate(db, await loadOrder(order.id)), req.user) });
      } catch (error) {
        if (error && error.code === "ER_DUP_ENTRY") {
          return res.status(409).json({ success: false, error: "Duplicate invoice" });
        }
        console.error("invoice-create", error.message);
        res.status(500).json({ success: false, error: "Could not save the invoice" });
      }
    },
  );

  app.post(
    "/api/purchasing/invoices/:invoiceId/match",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      const conn = await db.getConnection();
      try {
        if (!hasCommercial(req.user)) {
          return res.status(403).json({ success: false, error: "Commercial data grant is required" });
        }
        await conn.beginTransaction();
        const [invoices] = await conn.query(
          `SELECT * FROM purchasing_invoices WHERE id = ? FOR UPDATE`,
          [req.params.invoiceId],
        );
        const invoice = invoices[0];
        if (!invoice) {
          await conn.rollback();
          return res.status(404).json({ success: false, error: "Invoice not found" });
        }
        if (!isSuperadmin(req.user) && invoice.company_id !== req.user.company_id) {
          await conn.rollback();
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        const [invoiceLines] = await conn.query(
          `SELECT * FROM purchasing_invoice_lines WHERE invoice_id = ?`,
          [invoice.id],
        );
        const [itemRows] = await conn.query(
          `SELECT * FROM purchasing_order_items WHERE order_id = ?`,
          [invoice.order_id],
        );
        const [posts] = await conn.query(
          `SELECT * FROM purchasing_receipt_posts WHERE order_id = ? FOR UPDATE`,
          [invoice.order_id],
        );
        const [alloc] = await conn.query(
          `SELECT item_id, SUM(quantity) AS qty
           FROM purchasing_invoice_allocations
           WHERE invoice_id <> ?
           GROUP BY item_id`,
          [invoice.id],
        );
        const allocated = new Map(alloc.map((row) => [Number(row.item_id), Number(row.qty)]));
        let variance = null;
        const matches = [];
        for (const invoiceLine of invoiceLines) {
          const row = itemRows.find((item) => Number(item.id) === Number(invoiceLine.item_id));
          if (!row) {
            variance = { code: "line", message: "Invoice line is not on the PO" };
            break;
          }
          const flowLine = toFlowLine(row, posts);
          flowLine.allocatedQty = allocated.get(flowLine.id) || 0;
          const decision = flow.planMatch(flowLine, {
            quantity: invoiceLine.quantity,
            unitPrice: invoiceLine.unit_price,
            currency: invoice.currency,
            tax: invoiceLine.tax,
            discount: invoiceLine.discount,
            freight: invoiceLine.freight,
          });
          if (!decision.ok) {
            variance = decision;
            break;
          }
          matches.push({ itemId: flowLine.id, quantity: decision.billed });
        }
        if (variance && !req.body.acceptVariance) {
          await conn.query(
            `UPDATE purchasing_invoices SET status = 'variance', variance_json = ? WHERE id = ?`,
            [JSON.stringify({ code: variance.code, message: variance.message || variance.code }), invoice.id],
          );
          await conn.commit();
          return res.status(409).json({ success: false, error: "Invoice difference", variance });
        }
        if (variance && req.body.acceptVariance) {
          const reason = String(req.body.reason || "").trim();
          if (!reason) {
            await conn.rollback();
            return res.status(400).json({ success: false, error: "A reason is required to accept a variance" });
          }
        }
        await conn.query(`DELETE FROM purchasing_invoice_allocations WHERE invoice_id = ?`, [invoice.id]);
        for (const match of matches) {
          await conn.query(
            `INSERT INTO purchasing_invoice_allocations (invoice_id, item_id, quantity) VALUES (?, ?, ?)`,
            [invoice.id, match.itemId, match.quantity],
          );
        }
        await conn.query(
          `UPDATE purchasing_invoices
             SET status = 'matched', matched_by_id = ?, matched_at = NOW(), variance_reason = ?
           WHERE id = ?`,
          [req.user.id, variance ? String(req.body.reason || "") : null, invoice.id],
        );
        await conn.commit();
        res.json({ success: true, order: present(await decorate(db, await loadOrder(invoice.order_id)), req.user) });
      } catch (error) {
        await conn.rollback();
        console.error("invoice-match", error.message);
        res.status(500).json({ success: false, error: "Could not match the invoice" });
      } finally {
        conn.release();
      }
    },
  );

  app.get(
    "/api/purchasing/invoices/:invoiceId/file",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      if (!hasCommercial(req.user)) return res.status(403).json({ success: false, error: "Forbidden" });
      const [rows] = await db.query(
        `SELECT attachment_path, company_id FROM purchasing_invoices WHERE id = ?`,
        [req.params.invoiceId],
      );
      const row = rows[0];
      if (!row?.attachment_path) return res.status(404).json({ success: false, error: "Not found" });
      if (!isSuperadmin(req.user) && row.company_id !== req.user.company_id) {
        return res.status(403).json({ success: false, error: "Forbidden" });
      }
      const filePath = path.join(invoiceDir, path.basename(row.attachment_path));
      if (!filePath.startsWith(invoiceDir) || !fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, error: "Not found" });
      }
      res.sendFile(filePath);
    },
  );

  app.post(
    "/api/purchasing/invoices/upload",
    authenticateToken,
    requireCompanyUser,
    upload.single("file"),
    async (req, res) => {
      if (!hasCommercial(req.user)) return res.status(403).json({ success: false, error: "Forbidden" });
      if (!req.file) return res.status(400).json({ success: false, error: "File is required" });
      res.json({ success: true, attachmentPath: req.file.filename });
    },
  );

  app.post(
    "/api/users/:id/purchasing-commercial",
    authenticateToken,
    async (req, res) => {
      if (!isSuperadmin(req.user)) return res.status(403).json({ success: false, error: "Forbidden" });
      await db.query(`UPDATE users SET purchasing_commercial = ? WHERE id = ?`, [
        req.body.enabled ? 1 : 0,
        req.params.id,
      ]);
      res.json({ success: true });
    },
  );

  return { decorate, present, hasCommercial, toFlowLine };
}

module.exports = { registerPurchaseWorkflow, hasCommercial, present };
