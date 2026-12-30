/**
 * Purchasing order routes (PO with multi-items).
 * Status can be set for the whole PO or per item (multi-supplier).
 */
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { searchPlatformUsers } = require("../utils/platformUsers");
const { registerPurchaseWorkflow } = require("./purchaseWorkflow");
const flow = require("../services/purchaseFlow");
const purchaseList = require("../purchaseList");
const {
  searchWarehouseCatalog,
  listWarehouseUnits,
  isWarehouseUploadPath,
  fetchWarehousePhoto,
} = require("../utils/warehouseItems");
const {
  applyCatalogIdentity,
  saveLineProposal,
  refreshResolvedProposal,
} = require("../services/catalogIdentity");
const { compressAndSaveImage } = require("../utils/imageCompression");
const { sanitizeItemName } = require("../utils/itemName");

module.exports = function registerPurchasingRoutes({
  app,
  db,
  authenticateToken,
  requireCompanyUser,
  resolveCompanyFilter,
  isSuperadmin,
  isManagement,
  isFinance,
  isStakeholder,
}) {
  let workflow;
  const ITEM_STATUSES = [
    "pending",
    "approved",
    "ordered",
    "received",
    "rejected",
  ];
  const ORDER_STATUSES = [...ITEM_STATUSES, "partial"];
  const URGENCIES = ["low", "medium", "high"];
  const CATEGORIES = ["office", "production"];

  const isPurchaseRequestor = (user) => user?.role === "requestor";

  const canDecidePurchase = (user) =>
    purchaseList.canDecidePurchase(user, isSuperadmin);

  const canFullEditPurchasing = (user) => {
    if (isStakeholder(user) || isPurchaseRequestor(user)) return false;
    if (isSuperadmin(user)) return true;
    if (!user?.company_id) return false;
    if (isFinance(user) || isManagement(user) || user?.role === "admin") {
      return true;
    }
    return !!user.purchasing_editor;
  };

  const denyIfStakeholder = (req, res) => {
    if (!isStakeholder(req.user)) return false;
    res.status(403).json({
      success: false,
      error: "Stakeholder users have read-only access",
    });
    return true;
  };

  const formatDateTime = (value) => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) {
      const raw = String(value);
      if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
        return raw.slice(0, 16).replace("T", " ");
      }
      return raw;
    }
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const deriveOrderStatus = (items) => {
    const statuses = (items || [])
      .map((i) => i.status)
      .filter((s) => ITEM_STATUSES.includes(s));
    if (!statuses.length) return "pending";
    const unique = [...new Set(statuses)];
    if (unique.length === 1) return unique[0];
    return "partial";
  };

  const mapItem = (row) => ({
    id: row.id,
    order_id: row.order_id,
    item_name: row.item_name,
    quantity: Number(row.quantity),
    unit: row.unit || "pcs",
    note: row.note || "",
    picture: row.picture || null,
    category: row.category,
    status: row.status || "pending",
    supplier: row.supplier || "",
    received_proof_image: row.received_proof_image || null,
    received_note: row.received_note || "",
    received_at: row.received_at || null,
    sort_order: Number(row.sort_order) || 0,
    fulfillment_type: row.fulfillment_type || "inventory",
    workflow_linked: Number(row.workflow_linked) === 1 ? 1 : 0,
    stock_sku: row.stock_sku || "",
    catalog_item_id: row.catalog_item_id || "",
    catalog_status: row.catalog_status || (row.stock_sku ? "linked" : "legacy"),
    proposal_id: row.proposal_id || "",
    official_name_id: row.official_name_id || "",
    official_name_zh: row.official_name_zh || "",
  });

  /** Order category, or the shared item category for orders saved before it existed. */
  const orderCategory = (row, mappedItems) => {
    if (CATEGORIES.includes(row.category)) return row.category;
    const found = [...new Set(mappedItems.map((i) => i.category).filter(Boolean))];
    if (found.length === 1) return found[0];
    return found.length ? "mixed" : null;
  };

  const mapOrder = (row, items = []) => {
    const mappedItems = items.map(mapItem);
    return {
      id: row.id,
      category: orderCategory(row, mappedItems),
      company_id: row.company_id,
      company_name: row.company_name || null,
      requestor_id: row.requestor_id,
      requestor_name: row.requestor_name || "",
      requestor_email: row.requestor_email || "",
      created_by_id: row.created_by_id,
      created_by_name: row.created_by_name || "",
      created_by_email: row.created_by_email || "",
      po_code: row.po_code,
      urgency: row.urgency,
      status: deriveOrderStatus(mappedItems),
      note: row.note || "",
      reject_reason: row.reject_reason || "",
      quotation_no: row.quotation_no || "",
      request_date: formatDateTime(row.request_date),
      received_proof_image: row.received_proof_image || null,
      received_note: row.received_note || "",
      received_at: row.received_at || null,
      status_updated_at: row.status_updated_at || null,
      item_count: mappedItems.length,
      items: mappedItems,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  };

  async function assertCompanyPurchasingEnabled(companyId) {
    const [rows] = await db.query(
      "SELECT purchasing_enabled FROM companies WHERE id = ?",
      [companyId],
    );
    if (rows.length === 0) {
      return { ok: false, status: 404, error: "Company not found" };
    }
    if (!rows[0].purchasing_enabled) {
      return {
        ok: false,
        status: 403,
        error: "Purchasing feature is disabled for this company",
      };
    }
    return { ok: true };
  }

  /**
   * WHTB-PO-KO-123 for Kebutuhan Office, WHTB-PO-KP-123 for Kebutuhan Produksi.
   * One running number per company across KO, KP, and older WHTB-PO-123 codes,
   * so a number is never reused.
   */
  async function generatePoCode(companyId, category) {
    const [companies] = await db.query(
      "SELECT slug FROM companies WHERE id = ?",
      [companyId],
    );
    const slug = String(companies[0]?.slug || "PO").trim();
    const base = `${slug.toUpperCase().replace(/[^A-Z0-9]+/g, "") || "PO"}-PO-`;

    const [rows] = await db.query(
      `SELECT po_code FROM purchasing_orders
       WHERE company_id = ? AND po_code LIKE ?
       ORDER BY id DESC`,
      [companyId, `${base}%`],
    );

    return flow.nextPoCode(slug, category, rows.map((row) => row.po_code));
  }

  async function loadItems(orderId) {
    const [rows] = await db.query(
      `SELECT * FROM purchasing_order_items
       WHERE order_id = ?
       ORDER BY sort_order ASC, id ASC`,
      [orderId],
    );
    return rows;
  }

  async function loadOrder(id) {
    const [rows] = await db.query(
      `SELECT o.*,
              r.name AS requestor_name,
              r.email AS requestor_email,
              cb.name AS created_by_name,
              cb.email AS created_by_email,
              c.name AS company_name
       FROM purchasing_orders o
       LEFT JOIN users r ON r.id = o.requestor_id
       LEFT JOIN users cb ON cb.id = o.created_by_id
       LEFT JOIN companies c ON c.id = o.company_id
       WHERE o.id = ?`,
      [id],
    );
    if (!rows[0]) return null;
    const items = await loadItems(id);
    return mapOrder(rows[0], items);
  }

  async function syncOrderStatus(orderId) {
    const items = await loadItems(orderId);
    const status = deriveOrderStatus(items.map(mapItem));
    await db.query(
      `UPDATE purchasing_orders
       SET status = ?, status_updated_at = NOW()
       WHERE id = ?`,
      [status, orderId],
    );
    return status;
  }

  function validateReceivedFields(status, proof, note, label) {
    if (status !== "received") return null;
    if (!proof) {
      return `${label}: received proof image is required`;
    }
    if (!String(note || "").trim()) {
      return `${label}: received note (receiver or supplier) is required`;
    }
    return null;
  }

  /**
   * `lockedCategory` is the PO category. Every item inherits it.
   * Without it (older mixed orders) each item keeps its own category.
   */
  function normalizeItems(
    rawItems,
    { forCreate = false, lockedCategory = null, skipReceivedCheck = false } = {},
  ) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return { error: "At least one item is required" };
    }

    const items = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const raw = rawItems[i] || {};
      const item_name = String(raw.stock_sku || "").trim()
        ? String(raw.item_name || "").trim()
        : sanitizeItemName(raw.item_name);
      const quantity = Number(raw.quantity);
      const unit = String(raw.unit || "pcs").trim() || "pcs";
      const note = String(raw.note || "").trim();
      const picture = raw.picture ? String(raw.picture) : null;
      const category = CATEGORIES.includes(lockedCategory)
        ? lockedCategory
        : raw.category;
      const stock_sku =
        raw.stock_sku === undefined
          ? undefined
          : String(raw.stock_sku || "").trim().slice(0, 80) || null;
      const supplier = String(raw.supplier || "").trim();
      const status = ITEM_STATUSES.includes(raw.status)
        ? raw.status
        : "pending";
      const received_proof_image = raw.received_proof_image
        ? String(raw.received_proof_image)
        : null;
      const received_note = String(raw.received_note || "").trim();

      if (!item_name) {
        return { error: `Item #${i + 1}: name is required` };
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return { error: `Item #${i + 1}: quantity must be greater than 0` };
      }
      if (!CATEGORIES.includes(category)) {
        return {
          error: `Item #${i + 1}: category must be office or production`,
        };
      }

      if (!forCreate && !skipReceivedCheck) {
        const err = validateReceivedFields(
          status,
          received_proof_image,
          received_note,
          `Item #${i + 1}`,
        );
        if (err) return { error: err };
      }

      items.push({
        id: raw.id != null ? Number(raw.id) : null,
        item_name,
        quantity,
        unit,
        note: note || null,
        picture,
        category,
        stock_sku,
        proposal: raw.proposal || null,
        proposal_id: raw.proposal_id || null,
        fulfillment_type: raw.fulfillment_type || raw.fulfillment || "inventory",
        supplier: supplier || null,
        status: forCreate ? "pending" : status,
        received_proof_image: forCreate ? null : received_proof_image,
        received_note: forCreate ? null : received_note || null,
        received_at:
          !forCreate && status === "received" ? raw.received_at || new Date() : null,
        sort_order: i,
      });
    }
    return { items };
  }

  async function upsertOrderItems(orderId, items) {
    const [existing] = await db.query(
      "SELECT id FROM purchasing_order_items WHERE order_id = ?",
      [orderId],
    );
    const existingIds = new Set(existing.map((r) => r.id));
    const keepIds = new Set();

    for (const item of items) {
      const received_at =
        item.status === "received"
          ? item.received_at || new Date()
          : null;

      if (item.id && existingIds.has(item.id)) {
        keepIds.add(item.id);
        await db.query(
          `UPDATE purchasing_order_items SET
            item_name = ?, quantity = ?, unit = ?, note = ?, picture = ?,
            category = ?, status = ?, supplier = ?,
            received_proof_image = ?, received_note = ?, received_at = ?,
            sort_order = ?, catalog_item_id = ?, catalog_status = ?,
            proposal_id = ?, official_name_id = ?, official_name_zh = ?
           WHERE id = ? AND order_id = ?`,
          [
            item.item_name,
            item.quantity,
            item.unit,
            item.note,
            item.picture,
            item.category,
            item.status,
            item.supplier,
            item.received_proof_image,
            item.received_note,
            received_at,
            item.sort_order,
            item.catalog_item_id || null,
            item.catalog_status || "legacy",
            item.proposal_id || null,
            item.official_name_id || null,
            item.official_name_zh || null,
            item.id,
            orderId,
          ],
        );
        if (item.stock_sku !== undefined) {
          await db.query(
            "UPDATE purchasing_order_items SET stock_sku = ? WHERE id = ? AND order_id = ?",
            [item.stock_sku, item.id, orderId],
          );
        }
      } else {
        const [ins] = await db.query(
          `INSERT INTO purchasing_order_items
            (order_id, item_name, quantity, unit, note, picture, category,
             status, supplier, received_proof_image, received_note, received_at,
             sort_order, stock_sku, catalog_item_id, catalog_status,
             proposal_id, official_name_id, official_name_zh)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            item.item_name,
            item.quantity,
            item.unit,
            item.note,
            item.picture,
            item.category,
            item.status,
            item.supplier,
            item.received_proof_image,
            item.received_note,
            received_at,
            item.sort_order,
            item.stock_sku || null,
            item.catalog_item_id || null,
            item.catalog_status || "legacy",
            item.proposal_id || null,
            item.official_name_id || null,
            item.official_name_zh || null,
          ],
        );
        keepIds.add(ins.insertId);
      }
    }

    for (const id of existingIds) {
      if (!keepIds.has(id)) {
        await db.query(
          "DELETE FROM purchasing_order_items WHERE id = ? AND order_id = ?",
          [id, orderId],
        );
      }
    }
  }

  function syntheticHrEmail(code) {
    const safe = String(code || "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return safe ? `hr+${safe}@whtb.internal` : "";
  }

  /**
   * Resolve pemohon: HR email/name/code upserts a local finance User,
   * or legacy numeric requestor_id, or current user when empty.
   */
  async function resolveRequestorId(req, companyId, body = {}) {
    const emailRaw = String(body.requestor_email || "")
      .trim()
      .toLowerCase();
    const name = String(body.requestor_name || "").trim();
    const code = String(body.requestor_employee_code || "").trim();
    const bodyRequestorId = body.requestor_id;

    const pickingHr = Boolean(emailRaw || name || code);
    if (!pickingHr) {
      if (bodyRequestorId == null || bodyRequestorId === "") {
        return req.user.id;
      }
      const id = Number(bodyRequestorId);
      if (!Number.isFinite(id)) return req.user.id;

      const [rows] = await db.query(
        `SELECT id, company_id, role FROM users WHERE id = ?`,
        [id],
      );
      if (!rows[0]) {
        return { error: "Requestor not found" };
      }
      if (rows[0].role === "superadmin") {
        return { error: "Invalid requestor" };
      }
      if (!isSuperadmin(req.user) && rows[0].company_id !== companyId) {
        return { error: "Requestor must belong to the same company" };
      }
      if (
        isSuperadmin(req.user) &&
        rows[0].company_id != null &&
        rows[0].company_id !== companyId
      ) {
        return { error: "Requestor must belong to the selected company" };
      }
      return id;
    }

    const email = emailRaw || syntheticHrEmail(code);
    if (!email) {
      return { error: "Requestor email or employee code required" };
    }
    const displayName = name || emailRaw || code || email;

    const [existing] = await db.query(
      `SELECT id, name, company_id, role FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`,
      [email],
    );
    if (existing[0]) {
      if (existing[0].role === "superadmin") {
        return { error: "Invalid requestor" };
      }
      if (
        displayName &&
        existing[0].name !== displayName
      ) {
        await db.query(`UPDATE users SET name = ? WHERE id = ?`, [
          displayName,
          existing[0].id,
        ]);
      }
      // Align company when missing (SSO/HR upserts)
      if (
        companyId != null &&
        existing[0].company_id == null &&
        !isSuperadmin(req.user)
      ) {
        await db.query(`UPDATE users SET company_id = ? WHERE id = ?`, [
          companyId,
          existing[0].id,
        ]);
      }
      return existing[0].id;
    }

    const placeholderHash = await bcrypt.hash(
      crypto.randomBytes(32).toString("hex"),
      10,
    );
    const [insert] = await db.query(
      `INSERT INTO users (email, password, name, role, company_id)
       VALUES (?, ?, ?, ?, ?)`,
      [email, placeholderHash, displayName, "user", companyId],
    );
    return insert.insertId;
  }

  // Platform company users (admin.whtb.glass) for the pemohon combobox.
  app.get(
    "/api/purchasing/colleagues",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const scope = resolveCompanyFilter(req, { required: true });
        if (scope.error) {
          return res.status(400).json({ success: false, error: scope.error });
        }

        const [companies] = await db.query(
          "SELECT slug FROM companies WHERE id = ?",
          [scope.companyId],
        );
        const companySlug = String(companies[0]?.slug || "whtb").trim().toLowerCase() || "whtb";
        const search = String(req.query.search || req.query.q || "").trim();
        const users = await searchPlatformUsers(search, companySlug);
        const selfEmail = String(req.user.email || "").trim().toLowerCase();
        const self = {
          id: `self:${req.user.id}`,
          employeeCode: "",
          name: req.user.name || req.user.email || "",
          email: req.user.email || "",
          departmentName: null,
          isSelf: true,
        };
        const q = search.toLowerCase();
        const selfMatches =
          !q ||
          self.name.toLowerCase().includes(q) ||
          selfEmail.includes(q);
        const listed = users.map((row) => {
          const email = String(row.email || "").trim().toLowerCase();
          return {
            id: String(row.id),
            employeeCode: "",
            name: row.name || "",
            email,
            departmentName: null,
            isSelf: Boolean(selfEmail) && email === selfEmail,
          };
        });
        const selfAlreadyListed = listed.some((row) => row.isSelf);
        const rows = [
          ...(selfMatches && !selfAlreadyListed ? [self] : []),
          ...listed,
        ];

        const seen = new Set();
        const unique = rows.filter((row) => {
          const key = String(row.email || row.id).toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        res.json({
          success: true,
          colleagues: unique,
        });
      } catch (error) {
        console.error("Error listing purchasing colleagues:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  // Same unit catalog as Gudang and Logistics, so a PO satuan matches a warehouse unit id.
  app.get(
    "/api/purchasing/units",
    authenticateToken,
    requireCompanyUser,
    async (_req, res) => {
      try {
        const catalog = await listWarehouseUnits();
        res.json({ success: true, available: catalog.ok, units: catalog.units });
      } catch (error) {
        console.error("Error listing warehouse units:", error);
        res.status(500).json({ success: false, error: "Could not load units" });
      }
    },
  );

  // Warehouse items for the barang detail picker: name, photo, unit, spec note,
  // last supplier used on a PO, and stock against the warehouse minimum.
  app.get(
    "/api/purchasing/stock-items",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const scope = resolveCompanyFilter(req, { required: true });
        if (scope.error) {
          return res.status(400).json({ success: false, error: scope.error });
        }
        const search = String(req.query.search || req.query.q || "").trim();
        const catalog = await searchWarehouseCatalog(search);
        const items = [];
        for (const item of catalog.items) {
          const [last] = await db.query(
            `SELECT poi.supplier
             FROM purchasing_order_items poi
             JOIN purchasing_orders o ON o.id = poi.order_id
             WHERE o.company_id = ?
               AND poi.supplier IS NOT NULL AND poi.supplier <> ''
               AND (poi.stock_sku = ? OR poi.item_name = ? OR poi.item_name = ?)
             ORDER BY poi.id DESC
             LIMIT 1`,
            [scope.companyId, item.sku, item.name_id, item.name_zh || item.name_id],
          );
          items.push({ ...item, last_supplier: last[0]?.supplier || "" });
        }
        res.json({ success: true, available: catalog.ok, items });
      } catch (error) {
        console.error("Error listing warehouse items:", error);
        res.status(500).json({ success: false, error: "Could not load warehouse items" });
      }
    },
  );

  app.get(
    "/api/purchasing/stock-items/photo",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const photoPath = String(req.query.path || "");
        if (!isWarehouseUploadPath(photoPath)) {
          return res.status(400).json({ success: false, error: "Invalid photo" });
        }
        const buffer = await fetchWarehousePhoto(photoPath);
        if (!buffer) return res.status(404).end();
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cache-Control", "private, max-age=300");
        res.send(buffer);
      } catch (error) {
        console.error("Error reading warehouse photo:", error);
        res.status(500).end();
      }
    },
  );

  // Copy a warehouse item photo into this app so the PO keeps its own picture.
  app.post(
    "/api/purchasing/stock-items/photo",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyIfStakeholder(req, res)) return;
        const photoPath = String(req.body?.photo_url || "");
        if (!isWarehouseUploadPath(photoPath)) {
          return res.status(400).json({ success: false, error: "Invalid photo" });
        }
        const buffer = await fetchWarehousePhoto(photoPath);
        if (!buffer) {
          return res.status(502).json({ success: false, error: "Photo unavailable" });
        }
        const saved = await compressAndSaveImage(buffer, photoPath.split("/").pop());
        res.json({ success: true, url: saved.url });
      } catch (error) {
        console.error("Error copying warehouse photo:", error);
        res.status(500).json({ success: false, error: "Could not copy the photo" });
      }
    },
  );

  // List POs
  app.get(
    "/api/purchasing",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const scope = resolveCompanyFilter(req);
        if (scope.error) {
          return res.status(400).json({ success: false, error: scope.error });
        }

        if (scope.companyId != null) {
          if (!isSuperadmin(req.user)) {
            const gate = await assertCompanyPurchasingEnabled(scope.companyId);
            if (!gate.ok) {
              return res
                .status(gate.status)
                .json({ success: false, error: gate.error });
            }
          }
        } else if (!isSuperadmin(req.user)) {
          return res
            .status(400)
            .json({ success: false, error: "Company membership required" });
        }

        const {
          search,
          category,
          urgency,
          status,
          requestorId,
          dateFrom,
          dateTo,
        } = req.query;

        const where = [];
        const params = [];

        if (scope.companyId != null) {
          where.push("o.company_id = ?");
          params.push(scope.companyId);
        } else {
          where.push("c.purchasing_enabled = 1");
        }

        if (urgency && URGENCIES.includes(urgency)) {
          where.push("o.urgency = ?");
          params.push(urgency);
        }
        if (status && ORDER_STATUSES.includes(status)) {
          if (status === "partial") {
            where.push("o.status = ?");
            params.push("partial");
          } else {
            where.push("o.status = ?");
            params.push(status);
          }
        }
        if (requestorId && !isPurchaseRequestor(req.user)) {
          where.push("o.requestor_id = ?");
          params.push(Number(requestorId));
        }
        if (isPurchaseRequestor(req.user)) {
          where.push("(o.requestor_id = ? OR o.created_by_id = ?)");
          params.push(req.user.id, req.user.id);
        }
        if (dateFrom) {
          where.push("DATE(o.request_date) >= ?");
          params.push(String(dateFrom).slice(0, 10));
        }
        if (dateTo) {
          where.push("DATE(o.request_date) <= ?");
          params.push(String(dateTo).slice(0, 10));
        }
        if (category && CATEGORIES.includes(category)) {
          where.push(
            `(o.category = ? OR (o.category IS NULL AND EXISTS (
              SELECT 1 FROM purchasing_order_items poi
              WHERE poi.order_id = o.id AND poi.category = ?
            )))`,
          );
          params.push(category, category);
        }
        if (search && String(search).trim()) {
          where.push(
            `(o.po_code LIKE ? OR o.note LIKE ? OR r.name LIKE ? OR r.email LIKE ?
              OR EXISTS (
                SELECT 1 FROM purchasing_order_items poi
                WHERE poi.order_id = o.id
                  AND (poi.item_name LIKE ? OR poi.note LIKE ? OR poi.supplier LIKE ?)
              ))`,
          );
          const q = `%${String(search).trim()}%`;
          params.push(q, q, q, q, q, q, q);
        }

        const adminList = req.query.view === "review" || req.query.view === "all" || req.query.page != null;
        const scopeWhere = [];
        const scopeParams = [];
        if (scope.companyId != null) {
          scopeWhere.push("o.company_id = ?");
          scopeParams.push(scope.companyId);
        } else {
          scopeWhere.push("c.purchasing_enabled = 1");
        }
        if (isPurchaseRequestor(req.user)) {
          scopeWhere.push("(o.requestor_id = ? OR o.created_by_id = ?)");
          scopeParams.push(req.user.id, req.user.id);
        }
        const sql = `
          SELECT o.*,
                 r.name AS requestor_name,
                 r.email AS requestor_email,
                 cb.name AS created_by_name,
                 cb.email AS created_by_email,
                 c.name AS company_name
          FROM purchasing_orders o
          LEFT JOIN users r ON r.id = o.requestor_id
          LEFT JOIN users cb ON cb.id = o.created_by_id
          LEFT JOIN companies c ON c.id = o.company_id
          WHERE ${(adminList ? scopeWhere : where).join(" AND ")}
          ORDER BY o.request_date DESC, o.id DESC
        `;

        const [rows] = await db.query(sql, adminList ? scopeParams : params);
        const orders = [];
        for (const row of rows) {
          const items = await loadItems(row.id);
          const mapped = await workflow.decorate(db, mapOrder(row, items));
          const presented = workflow.present(mapped, req.user);
          presented.canReview = purchaseList.canReviewPurchase(req.user, presented, isSuperadmin);
          orders.push(presented);
        }

        if (!adminList) {
          return res.json({
            success: true,
            companyId: scope.companyId,
            canFullEdit: canFullEditPurchasing(req.user),
            canCommercial: workflow.hasCommercial(req.user),
            canDecide: canDecidePurchase(req.user),
            orders,
            requests: orders,
          });
        }

        const reviewCount = orders.filter((order) => order.canReview).length;
        const view = req.query.view === "all" ? "all" : canDecidePurchase(req.user) ? "review" : "all";
        const filtered = purchaseList.filterPurchaseOrders(
          orders,
          {
            view,
            search,
            category,
            urgency,
            status,
            requestorId,
            dateFrom,
            dateTo,
          },
          req.user,
          isSuperadmin,
        );
        const sorted = purchaseList.sortPurchaseOrders(filtered, req.query.sort, view);
        const paged = req.query.page != null || req.query.pageSize != null
          ? purchaseList.paginatePurchaseOrders(sorted, req.query.page, req.query.pageSize)
          : { page: 1, pageSize: sorted.length || 20, total: sorted.length, pageCount: 1, orders: sorted };

        res.json({
          success: true,
          companyId: scope.companyId,
          canFullEdit: canFullEditPurchasing(req.user),
          canCommercial: workflow.hasCommercial(req.user),
          canDecide: canDecidePurchase(req.user),
          view,
          reviewCount,
          total: paged.total,
          page: paged.page,
          pageSize: paged.pageSize,
          pageCount: paged.pageCount,
          orders: paged.orders,
          requests: paged.orders,
        });
      } catch (error) {
        console.error("Error listing purchasing:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  // Get one PO
  app.get(
    "/api/purchasing/:id",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        const order = await loadOrder(req.params.id);
        if (!order) {
          return res
            .status(404)
            .json({ success: false, error: "Purchase order not found" });
        }
        if (
          !isSuperadmin(req.user) &&
          order.company_id !== req.user.company_id
        ) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        if (
          isPurchaseRequestor(req.user) &&
          order.requestor_id !== req.user.id &&
          order.created_by_id !== req.user.id
        ) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        const decorated = await workflow.decorate(db, order);
        if (Array.isArray(decorated.items)) {
          decorated.items = await Promise.all(
            decorated.items.map((item) => refreshResolvedProposal(item, order.company_id)),
          );
          for (const item of decorated.items) {
            if (item.catalog_status === "linked" && item.stock_sku && item.id) {
              await db.query(
                `UPDATE purchasing_order_items
                 SET stock_sku = ?, catalog_item_id = ?, catalog_status = 'linked',
                     official_name_id = ?, official_name_zh = ?
                 WHERE id = ? AND order_id = ?`,
                [
                  item.stock_sku,
                  item.catalog_item_id || null,
                  item.official_name_id || null,
                  item.official_name_zh || null,
                  item.id,
                  order.id,
                ],
              );
            }
          }
        }
        const presented = workflow.present(decorated, req.user);
        presented.canReview = purchaseList.canReviewPurchase(
          req.user,
          presented,
          isSuperadmin,
        );
        res.json({
          success: true,
          order: presented,
          canCommercial: workflow.hasCommercial(req.user),
          canDecide: canDecidePurchase(req.user),
        });
      } catch (error) {
        console.error("Error loading purchasing:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  // Create PO
  app.post(
    "/api/purchasing",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyIfStakeholder(req, res)) return;

        const scope = resolveCompanyFilter(req, { required: true });
        if (scope.error) {
          return res.status(400).json({ success: false, error: scope.error });
        }

        const gate = await assertCompanyPurchasingEnabled(scope.companyId);
        if (!gate.ok) {
          return res
            .status(gate.status)
            .json({ success: false, error: gate.error });
        }

        const category = req.body.category;
        if (!CATEGORIES.includes(category)) {
          return res.status(400).json({
            success: false,
            error: "Category must be office or production",
          });
        }

        const normalized = normalizeItems(req.body.items, {
          forCreate: true,
          lockedCategory: category,
        });
        if (normalized.error) {
          return res
            .status(400)
            .json({ success: false, error: normalized.error });
        }
        const identified = await applyCatalogIdentity(normalized.items);
        if (identified.error) {
          return res
            .status(identified.status || 400)
            .json({ success: false, error: identified.error });
        }
        normalized.items = identified.items;

        const urgency = URGENCIES.includes(req.body.urgency)
          ? req.body.urgency
          : "medium";
        const note = String(req.body.note || "").trim();
        const quotationNo = String(req.body.quotation_no || "").trim();

        const requestorResolved = await resolveRequestorId(
          req,
          scope.companyId,
          req.body,
        );
        if (requestorResolved?.error) {
          return res
            .status(400)
            .json({ success: false, error: requestorResolved.error });
        }
        const requestorId = isPurchaseRequestor(req.user)
          ? req.user.id
          : requestorResolved;

        const poCode = await generatePoCode(scope.companyId, category);

        const [result] = await db.query(
          `INSERT INTO purchasing_orders
            (company_id, requestor_id, created_by_id, po_code, quotation_no, category, urgency, status,
             note, request_date, status_updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, NOW(), NOW())`,
          [
            scope.companyId,
            requestorId,
            req.user.id,
            poCode,
            quotationNo || null,
            category,
            urgency,
            note || null,
          ],
        );

        await upsertOrderItems(result.insertId, normalized.items);
        const savedItems = await loadItems(result.insertId);
        for (let i = 0; i < savedItems.length; i += 1) {
          const line = { ...normalized.items[i], id: savedItems[i].id };
          const saved = await saveLineProposal({
            companyId: scope.companyId,
            orderId: result.insertId,
            poCode,
            line,
            requesterName: req.user.name || req.user.email || "Requester",
            requesterEmail: req.user.email || null,
          });
          if (!saved.ok) {
            return res.status(503).json({ success: false, error: saved.error });
          }
          if (saved.proposal?.id) {
            await db.query(
              "UPDATE purchasing_order_items SET proposal_id = ?, catalog_status = 'proposed' WHERE id = ?",
              [saved.proposal.id, savedItems[i].id],
            );
          }
        }

        const order = workflow.present(
          await workflow.decorate(db, await loadOrder(result.insertId)),
          req.user,
        );
        try {
          const {
            notifyPurchaseSubmitted,
          } = require("../services/platformNotifications");
          void notifyPurchaseSubmitted(db, order);
        } catch (notifyError) {
          console.warn("purchasing notify failed", notifyError?.message || notifyError);
        }
        res.json({ success: true, order, request: order });
      } catch (error) {
        console.error("Error creating purchasing:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  // Update PO (content and/or status)
  app.put(
    "/api/purchasing/:id",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyIfStakeholder(req, res)) return;

        const existing = await loadOrder(req.params.id);
        if (!existing) {
          return res
            .status(404)
            .json({ success: false, error: "Purchase order not found" });
        }

        if (
          !isSuperadmin(req.user) &&
          existing.company_id !== req.user.company_id
        ) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }

        const gate = await assertCompanyPurchasingEnabled(existing.company_id);
        if (!gate.ok && !isSuperadmin(req.user)) {
          return res
            .status(gate.status)
            .json({ success: false, error: gate.error });
        }

        const fullEdit = canFullEditPurchasing(req.user);
        const isOwnerPending =
          (existing.requestor_id === req.user.id ||
            existing.created_by_id === req.user.id) &&
          existing.status === "pending";

        if (!fullEdit && !isOwnerPending) {
          return res.status(403).json({
            success: false,
            error: "Not allowed to edit this purchase order",
          });
        }

        let requestorId = existing.requestor_id;
        const requestorTouched =
          req.body.requestor_id !== undefined ||
          req.body.requestor_email !== undefined ||
          req.body.requestor_name !== undefined ||
          req.body.requestor_employee_code !== undefined;
        if (requestorTouched) {
          const resolved = await resolveRequestorId(
            req,
            existing.company_id,
            req.body,
          );
          if (resolved?.error) {
            return res
              .status(400)
              .json({ success: false, error: resolved.error });
          }
          requestorId = resolved;
        }
        if (isPurchaseRequestor(req.user)) requestorId = req.user.id;

        const urgency = URGENCIES.includes(req.body.urgency)
          ? req.body.urgency
          : existing.urgency;
        const note =
          req.body.note != null
            ? String(req.body.note).trim()
            : existing.note || "";
        const quotationNo =
          req.body.quotation_no != null
            ? String(req.body.quotation_no).trim()
            : existing.quotation_no || "";

        let received_proof_image = existing.received_proof_image;
        let received_note = existing.received_note || "";
        let received_at = existing.received_at;

        const overrideLocks = purchaseList.canOverridePurchaseLocks(req.user);

        // Content items (owner or full edit) — skip during status-only updates
        if (
          Array.isArray(req.body.items) &&
          (existing.status !== "received" || overrideLocks) &&
          req.body.statusScope !== "order" &&
          req.body.statusScope !== "items"
        ) {
          const incoming = req.body.items.map((item) => {
            const prev = existing.items.find((i) => i.id === Number(item.id));
            return {
              ...item,
              status: prev?.status || item.status || "pending",
              received_proof_image:
                prev?.received_proof_image || item.received_proof_image || null,
              received_note: prev?.received_note || item.received_note || "",
              received_at: prev?.received_at || item.received_at || null,
              supplier:
                item.supplier != null && item.supplier !== ""
                  ? item.supplier
                  : prev?.supplier || "",
            };
          });
          // The PO number carries the category, so it cannot change after create.
          // Older mixed orders can still pick one; they keep their number.
          const lockedCategory = CATEGORIES.includes(existing.category)
            ? existing.category
            : CATEGORIES.includes(req.body.category)
              ? req.body.category
              : null;
          const normalized = normalizeItems(incoming, {
            lockedCategory,
            skipReceivedCheck: overrideLocks,
          });
          if (normalized.error) {
            return res
              .status(400)
              .json({ success: false, error: normalized.error });
          }
          const identified = await applyCatalogIdentity(normalized.items, {
            existingItems: existing.items || [],
            allowLegacy: true,
          });
          if (identified.error) {
            return res
              .status(identified.status || 400)
              .json({ success: false, error: identified.error });
          }
          normalized.items = identified.items;
          await upsertOrderItems(existing.id, normalized.items);
          const savedItems = await loadItems(existing.id);
          for (const item of normalized.items) {
            const savedRow = savedItems.find((row) =>
              item.id ? Number(row.id) === Number(item.id) : row.sort_order === item.sort_order,
            );
            if (!savedRow) continue;
            const saved = await saveLineProposal({
              companyId: existing.company_id,
              orderId: existing.id,
              poCode: existing.po_code,
              line: { ...item, id: savedRow.id },
              requesterName: req.user.name || req.user.email || "Requester",
              requesterEmail: req.user.email || null,
            });
            if (!saved.ok) {
              return res.status(503).json({ success: false, error: saved.error });
            }
            if (saved.proposal?.id) {
              await db.query(
                "UPDATE purchasing_order_items SET proposal_id = ?, catalog_status = 'proposed' WHERE id = ?",
                [saved.proposal.id, savedRow.id],
              );
            }
          }
          if (lockedCategory && !CATEGORIES.includes(existing.category)) {
            await db.query(
              "UPDATE purchasing_orders SET category = ? WHERE id = ?",
              [lockedCategory, existing.id],
            );
          }
        }

        // Status updates (full edit only)
        if (fullEdit) {
          if (!overrideLocks) {
            const linkedInventory = (existing.items || []).filter(
              (item) => Number(item.workflow_linked) === 1 && item.fulfillment_type !== "service",
            );
            if (req.body.status === "received" && linkedInventory.length) {
              return res.status(400).json({
                success: false,
                error: "Linked PO lines are received in Logistics",
              });
            }
            if (req.body.statusScope === "items" && Array.isArray(req.body.itemStatuses)) {
              for (const row of req.body.itemStatuses) {
                const prev = existing.items.find((item) => item.id === Number(row.id));
                if (
                  row.status === "received" &&
                  prev &&
                  Number(prev.workflow_linked) === 1 &&
                  prev.fulfillment_type !== "service"
                ) {
                  return res.status(400).json({
                    success: false,
                    error: "Linked PO lines are received in Logistics",
                  });
                }
              }
            }
          }
          const scopeMode =
            req.body.statusScope === "items" ? "items" : "order";

          if (scopeMode === "order" && req.body.status != null) {
            if (!ITEM_STATUSES.includes(req.body.status)) {
              return res
                .status(400)
                .json({ success: false, error: "Invalid status" });
            }
            if (
              (req.body.status === "approved" || req.body.status === "rejected") &&
              req.body.status !== existing.status &&
              !canDecidePurchase(req.user)
            ) {
              return res.status(403).json({
                success: false,
                error: "Only admin or management can approve or reject a purchase request",
              });
            }
            if (
              (req.body.status === "approved" || req.body.status === "rejected") &&
              existing.status !== "pending" &&
              !overrideLocks
            ) {
              return res.status(409).json({
                success: false,
                error: "This purchase request was already decided",
                status: existing.status,
              });
            }

            if (req.body.received_proof_image !== undefined) {
              received_proof_image = req.body.received_proof_image
                ? String(req.body.received_proof_image)
                : null;
            }
            if (req.body.received_note !== undefined) {
              received_note = String(req.body.received_note || "").trim();
            }

            const recvErr = validateReceivedFields(
              req.body.status,
              received_proof_image,
              received_note,
              "PO",
            );
            if (recvErr) {
              return res.status(400).json({ success: false, error: recvErr });
            }

            if (req.body.status === "received") {
              received_at = existing.received_at || new Date();
            }

            if (req.body.status === "rejected") {
              const rejectReason = String(req.body.reject_reason || "")
                .trim()
                .slice(0, 500);
              await db.query(
                "UPDATE purchasing_orders SET reject_reason = ? WHERE id = ?",
                [rejectReason || null, existing.id],
              );
            }

            // Apply same status to all items (single-supplier / whole PO)
            await db.query(
              `UPDATE purchasing_order_items SET
                status = ?,
                received_proof_image = CASE WHEN ? = 'received' THEN ? ELSE received_proof_image END,
                received_note = CASE WHEN ? = 'received' THEN ? ELSE received_note END,
                received_at = CASE WHEN ? = 'received' THEN ? ELSE received_at END
               WHERE order_id = ?`,
              [
                req.body.status,
                req.body.status,
                received_proof_image,
                req.body.status,
                received_note || null,
                req.body.status,
                received_at,
                existing.id,
              ],
            );
          }

          if (scopeMode === "items" && Array.isArray(req.body.itemStatuses)) {
            for (const row of req.body.itemStatuses) {
              const itemId = Number(row.id);
              if (!Number.isFinite(itemId)) continue;
              if (!ITEM_STATUSES.includes(row.status)) {
                return res.status(400).json({
                  success: false,
                  error: `Invalid status for item ${itemId}`,
                });
              }
              const prevItem = existing.items.find((item) => item.id === itemId);
              if (
                (row.status === "approved" || row.status === "rejected") &&
                row.status !== prevItem?.status &&
                !canDecidePurchase(req.user)
              ) {
                return res.status(403).json({
                  success: false,
                  error: "Only admin or management can approve or reject a purchase request",
                });
              }
              const proof = row.received_proof_image
                ? String(row.received_proof_image)
                : null;
              const rnote = String(row.received_note || "").trim();
              const recvErr = validateReceivedFields(
                row.status,
                proof,
                rnote,
                `Item ${itemId}`,
              );
              if (recvErr) {
                return res.status(400).json({ success: false, error: recvErr });
              }
              const supplier =
                row.supplier != null
                  ? String(row.supplier).trim() || null
                  : undefined;

              await db.query(
                `UPDATE purchasing_order_items SET
                  status = ?,
                  ${supplier !== undefined ? "supplier = ?," : ""}
                  received_proof_image = ?,
                  received_note = ?,
                  received_at = ?
                 WHERE id = ? AND order_id = ?`,
                supplier !== undefined
                  ? [
                      row.status,
                      supplier,
                      proof,
                      rnote || null,
                      row.status === "received" ? new Date() : null,
                      itemId,
                      existing.id,
                    ]
                  : [
                      row.status,
                      proof,
                      rnote || null,
                      row.status === "received" ? new Date() : null,
                      itemId,
                      existing.id,
                    ],
              );
            }
          }
        }

        const derivedStatus = await syncOrderStatus(existing.id);

        await db.query(
          `UPDATE purchasing_orders SET
            requestor_id = ?, urgency = ?, note = ?, quotation_no = ?,
            received_proof_image = ?, received_note = ?, received_at = ?
           WHERE id = ?`,
          [
            requestorId,
            urgency,
            note || null,
            quotationNo || null,
            received_proof_image,
            received_note || null,
            derivedStatus === "received"
              ? received_at || new Date()
              : received_at,
            existing.id,
          ],
        );

        const order = workflow.present(
          await workflow.decorate(db, await loadOrder(existing.id)),
          req.user,
        );
        try {
          const {
            notifyPurchaseDecision,
          } = require("../services/platformNotifications");
          if (
            existing.status !== order.status &&
            (order.status === "approved" || order.status === "rejected")
          ) {
            void notifyPurchaseDecision(db, order, order.status);
          }
        } catch (notifyError) {
          console.warn("purchasing notify failed", notifyError?.message || notifyError);
        }
        res.json({ success: true, order, request: order });
      } catch (error) {
        console.error("Error updating purchasing:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  // Delete PO
  app.delete(
    "/api/purchasing/:id",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyIfStakeholder(req, res)) return;

        const existing = await loadOrder(req.params.id);
        if (!existing) {
          return res
            .status(404)
            .json({ success: false, error: "Purchase order not found" });
        }

        if (
          !isSuperadmin(req.user) &&
          existing.company_id !== req.user.company_id
        ) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }

        const fullEdit = canFullEditPurchasing(req.user);
        const isOwnerPending =
          (existing.requestor_id === req.user.id ||
            existing.created_by_id === req.user.id) &&
          existing.status === "pending";

        if (!fullEdit && !isOwnerPending) {
          return res.status(403).json({
            success: false,
            error: "Not allowed to delete this purchase order",
          });
        }

        await db.query("DELETE FROM purchasing_orders WHERE id = ?", [
          existing.id,
        ]);
        try {
          const { postEvent } = require("../services/platformNotifications");
          if (existing.status === "pending") {
            void postEvent({
              idempotencyKey: `finance:purchase:${existing.id}:cancelled:v1`,
              module: "finance",
              eventType: "cancelled",
              companySlug: "whtb",
              entityType: "purchase_order",
              entityId: String(existing.id),
              entityRef: existing.po_code,
              deepLinkPath: `/purchasing`,
              requestStatus: "cancelled",
              recipientUserIds: [],
              resolveApprovers: true,
            });
          }
        } catch (notifyError) {
          console.warn("purchasing notify failed", notifyError?.message || notifyError);
        }
        res.json({ success: true, message: "Deleted" });
      } catch (error) {
        console.error("Error deleting purchasing:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  app.post(
    "/api/purchasing/:id/items/:itemId/link-catalog",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyIfStakeholder(req, res)) return;
        const order = await loadOrder(req.params.id);
        if (!order) {
          return res.status(404).json({ success: false, error: "Purchase order not found" });
        }
        if (!isSuperadmin(req.user) && order.company_id !== req.user.company_id) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        if (!canFullEditPurchasing(req.user) && !canDecidePurchase(req.user)) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        const line = (order.items || []).find((item) => Number(item.id) === Number(req.params.itemId));
        if (!line) {
          return res.status(404).json({ success: false, error: "Item not found" });
        }
        const identified = await applyCatalogIdentity(
          [{ ...line, stock_sku: String(req.body?.stock_sku || "").trim() }],
          { existingItems: [line], allowLegacy: false },
        );
        if (identified.error) {
          return res.status(identified.status || 400).json({ success: false, error: identified.error });
        }
        const linked = identified.items[0];
        await db.query(
          `UPDATE purchasing_order_items
           SET stock_sku = ?, catalog_item_id = ?, catalog_status = 'linked',
               official_name_id = ?, official_name_zh = ?, unit = ?
           WHERE id = ? AND order_id = ?`,
          [
            linked.stock_sku,
            linked.catalog_item_id,
            linked.official_name_id,
            linked.official_name_zh,
            linked.unit,
            line.id,
            order.id,
          ],
        );
        const presented = workflow.present(
          await workflow.decorate(db, await loadOrder(order.id)),
          req.user,
        );
        res.json({ success: true, order: presented });
      } catch (error) {
        console.error("Error linking catalog item:", error);
        res.status(500).json({ success: false, error: "Could not link the warehouse item" });
      }
    },
  );

  workflow = registerPurchaseWorkflow({
    app,
    db,
    authenticateToken,
    requireCompanyUser,
    isSuperadmin,
    canFullEditPurchasing,
    loadOrder,
  });
};
