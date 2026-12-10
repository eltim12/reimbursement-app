const { supplierKey } = require("../services/purchaseFlow");

module.exports = function registerSupplierRoutes({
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
  const canManage = (user) => {
    if (isStakeholder(user)) return false;
    if (isSuperadmin(user)) return true;
    if (!user?.company_id) return false;
    if (isFinance(user) || isManagement(user) || user?.role === "admin") return true;
    return !!user.purchasing_editor;
  };

  const canRead = (user) => isSuperadmin(user) || !!user?.purchasing_enabled;

  const denyRead = (req, res) => {
    if (canRead(req.user)) return false;
    res.status(403).json({ success: false, error: "Purchasing access required" });
    return true;
  };

  const denyWrite = (req, res) => {
    if (canManage(req.user)) return false;
    res.status(403).json({ success: false, error: "Supplier edit access required" });
    return true;
  };

  const clean = (value, max) => {
    const text = String(value || "").trim();
    if (!text) return null;
    return text.slice(0, max);
  };

  const readBody = (body) => {
    const name = clean(body?.name, 160);
    if (!name) return { error: "Supplier name is required" };
    const emailOk = (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    const salesEmail = clean(body?.sales_email, 160);
    const financeEmail = clean(body?.finance_email, 160);
    if (!emailOk(salesEmail) || !emailOk(financeEmail)) {
      return { error: "Email is not valid" };
    }
    return {
      name,
      description: clean(body?.description, 4000),
      sales_name: clean(body?.sales_name, 120),
      sales_phone: clean(body?.sales_phone, 40),
      sales_email: salesEmail,
      finance_name: clean(body?.finance_name, 120),
      finance_phone: clean(body?.finance_phone, 40),
      finance_email: financeEmail,
    };
  };

  const mapRow = (row, extra = {}) => ({
    id: row.id,
    company_id: row.company_id,
    name: row.name,
    description: row.description || "",
    sales_name: row.sales_name || "",
    sales_phone: row.sales_phone || "",
    sales_email: row.sales_email || "",
    finance_name: row.finance_name || "",
    finance_phone: row.finance_phone || "",
    finance_email: row.finance_email || "",
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...extra,
  });

  async function historyLines(companyId) {
    const [rows] = await db.query(
      `SELECT o.id AS order_id, o.po_code, o.request_date, i.item_name, i.quantity, i.unit, i.status, i.supplier
       FROM purchasing_order_items i
       JOIN purchasing_orders o ON o.id = i.order_id
       WHERE o.company_id = ? AND TRIM(IFNULL(i.supplier, '')) <> ''
       ORDER BY o.request_date DESC, i.id DESC`,
      [companyId],
    );
    return rows;
  }

  function linesFor(lines, name) {
    const key = supplierKey(name);
    if (!key) return [];
    return lines.filter((line) => supplierKey(line.supplier) === key);
  }

  app.get(
    "/api/suppliers/suggestions",
    authenticateToken,
    requireCompanyUser,
    async (req, res) => {
      try {
        if (denyRead(req, res)) return;
        const scope = resolveCompanyFilter(req, { required: true });
        if (scope.error) {
          return res.status(400).json({ success: false, error: scope.error });
        }
        const search = supplierKey(req.query.search);
        const [saved] = await db.query(
          `SELECT id, name FROM suppliers WHERE company_id = ? ORDER BY name ASC`,
          [scope.companyId],
        );
        const history = await historyLines(scope.companyId);
        const byKey = new Map();
        for (const row of saved) {
          const key = supplierKey(row.name);
          if (!key) continue;
          byKey.set(key, { id: row.id, name: row.name, kind: "saved" });
        }
        for (const line of history) {
          const key = supplierKey(line.supplier);
          if (!key || byKey.has(key)) continue;
          byKey.set(key, { id: null, name: String(line.supplier).trim(), kind: "history" });
        }
        let suppliers = [...byKey.values()];
        if (search) {
          suppliers = suppliers.filter(
            (row) => supplierKey(row.name).includes(search) || row.name.toLowerCase().includes(String(req.query.search || "").trim().toLowerCase()),
          );
        }
        res.json({ success: true, suppliers: suppliers.slice(0, 30) });
      } catch (error) {
        console.error("supplier suggestions:", error);
        res.status(500).json({ success: false, error: error.message });
      }
    },
  );

  app.get("/api/suppliers", authenticateToken, requireCompanyUser, async (req, res) => {
    try {
      if (denyRead(req, res)) return;
      const scope = resolveCompanyFilter(req, { required: true });
      if (scope.error) {
        return res.status(400).json({ success: false, error: scope.error });
      }
      const [rows] = await db.query(
        `SELECT * FROM suppliers WHERE company_id = ? ORDER BY name ASC`,
        [scope.companyId],
      );
      const history = await historyLines(scope.companyId);
      const suppliers = rows.map((row) => {
        const matched = linesFor(history, row.name);
        const orders = new Set(matched.map((line) => line.order_id));
        return mapRow(row, { order_count: orders.size, line_count: matched.length });
      });
      res.json({ success: true, suppliers });
    } catch (error) {
      console.error("list suppliers:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.get("/api/suppliers/:id", authenticateToken, requireCompanyUser, async (req, res) => {
    try {
      if (denyRead(req, res)) return;
      const id = Number(req.params.id);
      const [rows] = await db.query(`SELECT * FROM suppliers WHERE id = ? LIMIT 1`, [id]);
      if (!rows.length) {
        return res.status(404).json({ success: false, error: "Supplier not found" });
      }
      if (!isSuperadmin(req.user) && rows[0].company_id !== req.user.company_id) {
        return res.status(403).json({ success: false, error: "Supplier not found" });
      }
      const history = await historyLines(rows[0].company_id);
      const matched = linesFor(history, rows[0].name);
      const goods = new Map();
      for (const line of matched) {
        const name = String(line.item_name || "").trim();
        if (!name) continue;
        const current = goods.get(name) || { item_name: name, times: 0, last_date: line.request_date };
        current.times += 1;
        if (String(line.request_date || "") > String(current.last_date || "")) {
          current.last_date = line.request_date;
        }
        goods.set(name, current);
      }
      res.json({
        success: true,
        supplier: mapRow(rows[0], {
          order_count: new Set(matched.map((line) => line.order_id)).size,
          purchases: matched.map((line) => ({
            order_id: line.order_id,
            po_code: line.po_code,
            request_date: line.request_date,
            item_name: line.item_name,
            quantity: line.quantity,
            unit: line.unit,
            status: line.status,
          })),
          goods: [...goods.values()],
        }),
      });
    } catch (error) {
      console.error("get supplier:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post("/api/suppliers", authenticateToken, requireCompanyUser, async (req, res) => {
    try {
      if (denyWrite(req, res)) return;
      const scope = resolveCompanyFilter(req, { required: true });
      if (scope.error) {
        return res.status(400).json({ success: false, error: scope.error });
      }
      const body = readBody(req.body);
      if (body.error) return res.status(400).json({ success: false, error: body.error });
      const [dupes] = await db.query(
        `SELECT id, name FROM suppliers WHERE company_id = ?`,
        [scope.companyId],
      );
      if (dupes.some((row) => supplierKey(row.name) === supplierKey(body.name))) {
        return res.status(409).json({ success: false, error: "Supplier already exists" });
      }
      const [result] = await db.query(
        `INSERT INTO suppliers
          (company_id, name, description, sales_name, sales_phone, sales_email, finance_name, finance_phone, finance_email)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          scope.companyId,
          body.name,
          body.description,
          body.sales_name,
          body.sales_phone,
          body.sales_email,
          body.finance_name,
          body.finance_phone,
          body.finance_email,
        ],
      );
      const [rows] = await db.query(`SELECT * FROM suppliers WHERE id = ?`, [result.insertId]);
      res.status(201).json({ success: true, supplier: mapRow(rows[0]) });
    } catch (error) {
      console.error("create supplier:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.put("/api/suppliers/:id", authenticateToken, requireCompanyUser, async (req, res) => {
    try {
      if (denyWrite(req, res)) return;
      const id = Number(req.params.id);
      const [existing] = await db.query(`SELECT * FROM suppliers WHERE id = ? LIMIT 1`, [id]);
      if (!existing.length) {
        return res.status(404).json({ success: false, error: "Supplier not found" });
      }
      if (!isSuperadmin(req.user) && existing[0].company_id !== req.user.company_id) {
        return res.status(403).json({ success: false, error: "Supplier not found" });
      }
      const body = readBody(req.body);
      if (body.error) return res.status(400).json({ success: false, error: body.error });
      const [dupes] = await db.query(
        `SELECT id, name FROM suppliers WHERE company_id = ? AND id <> ?`,
        [existing[0].company_id, id],
      );
      if (dupes.some((row) => supplierKey(row.name) === supplierKey(body.name))) {
        return res.status(409).json({ success: false, error: "Supplier already exists" });
      }
      await db.query(
        `UPDATE suppliers
         SET name = ?, description = ?, sales_name = ?, sales_phone = ?, sales_email = ?,
             finance_name = ?, finance_phone = ?, finance_email = ?
         WHERE id = ?`,
        [
          body.name,
          body.description,
          body.sales_name,
          body.sales_phone,
          body.sales_email,
          body.finance_name,
          body.finance_phone,
          body.finance_email,
          id,
        ],
      );
      const [rows] = await db.query(`SELECT * FROM suppliers WHERE id = ?`, [id]);
      res.json({ success: true, supplier: mapRow(rows[0]) });
    } catch (error) {
      console.error("update supplier:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.delete("/api/suppliers/:id", authenticateToken, requireCompanyUser, async (req, res) => {
    try {
      if (denyWrite(req, res)) return;
      const id = Number(req.params.id);
      const [existing] = await db.query(`SELECT * FROM suppliers WHERE id = ? LIMIT 1`, [id]);
      if (!existing.length) {
        return res.status(404).json({ success: false, error: "Supplier not found" });
      }
      if (!isSuperadmin(req.user) && existing[0].company_id !== req.user.company_id) {
        return res.status(403).json({ success: false, error: "Supplier not found" });
      }
      await db.query(`DELETE FROM suppliers WHERE id = ?`, [id]);
      res.json({ success: true });
    } catch (error) {
      console.error("delete supplier:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });
};
