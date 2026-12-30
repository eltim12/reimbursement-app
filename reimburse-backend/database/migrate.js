const mysql = require("mysql2/promise");
require("dotenv").config();

function dbConfig(includeDatabase = true) {
  const config = {
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    port: Number(process.env.DB_PORT || 3306),
  };
  if (includeDatabase) {
    config.database = process.env.DB_NAME || "reimbursement_db";
  }
  return config;
}

async function ensureDatabaseExists() {
  const dbName = process.env.DB_NAME || "reimbursement_db";
  const connection = await mysql.createConnection(dbConfig(false));
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    console.log(`✓ Database ready: ${dbName}`);
  } finally {
    await connection.end();
  }
}

async function columnExists(db, table, column) {
  const [columns] = await db.query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [
    column,
  ]);
  return columns.length > 0;
}

async function tableExists(db, table) {
  const [rows] = await db.query("SHOW TABLES LIKE ?", [table]);
  return rows.length > 0;
}

async function indexExists(db, table, indexName) {
  const [rows] = await db.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [
    indexName,
  ]);
  return rows.length > 0;
}

/**
 * Idempotent schema migration for deploy / startup.
 * Accepts a mysql2 pool or connection; creates one if omitted.
 */
async function migrate(existingDb = null) {
  let db = existingDb;
  let shouldClose = false;

  if (!db) {
    await ensureDatabaseExists();
    db = await mysql.createConnection(dbConfig(true));
    shouldClose = true;
  }

  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS companies (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(80) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_companies_slug (slug)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ companies table");

    await db.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) NOT NULL DEFAULT 'user',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ users table");

    if (!(await columnExists(db, "users", "name"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN name VARCHAR(255) AFTER password",
      );
      console.log("✓ Added users.name column");
    }

    if (!(await columnExists(db, "users", "role"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN role VARCHAR(50) NOT NULL DEFAULT 'user' AFTER name",
      );
      console.log("✓ Added users.role column");
    }

    if (!(await columnExists(db, "users", "company_id"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN company_id INT NULL AFTER role",
      );
      console.log("✓ Added users.company_id column");
    }

    if (!(await columnExists(db, "users", "purchasing_editor"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN purchasing_editor TINYINT(1) NOT NULL DEFAULT 0 AFTER company_id",
      );
      console.log("✓ Added users.purchasing_editor column");
    }

    if (!(await columnExists(db, "companies", "purchasing_enabled"))) {
      await db.query(
        "ALTER TABLE companies ADD COLUMN purchasing_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER slug",
      );
      console.log("✓ Added companies.purchasing_enabled column");
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_requests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        requestor_id INT NOT NULL,
        item_name VARCHAR(255) NOT NULL,
        quantity DECIMAL(12, 2) NOT NULL DEFAULT 1,
        unit VARCHAR(40) NOT NULL DEFAULT 'pcs',
        note TEXT,
        picture VARCHAR(500),
        urgency VARCHAR(20) NOT NULL DEFAULT 'medium',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        category VARCHAR(40) NOT NULL,
        request_date DATETIME NOT NULL,
        received_proof_image VARCHAR(500),
        received_note TEXT,
        received_at DATETIME NULL,
        status_updated_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_purchasing_company (company_id),
        INDEX idx_purchasing_requestor (requestor_id),
        INDEX idx_purchasing_status (status),
        INDEX idx_purchasing_request_date (request_date),
        CONSTRAINT fk_purchasing_company
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
        CONSTRAINT fk_purchasing_requestor
          FOREIGN KEY (requestor_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ purchasing_requests table");

    if (!(await columnExists(db, "purchasing_requests", "unit"))) {
      await db.query(
        "ALTER TABLE purchasing_requests ADD COLUMN unit VARCHAR(40) NOT NULL DEFAULT 'pcs' AFTER quantity",
      );
      console.log("✓ Added purchasing_requests.unit column");
    }

    // Upgrade legacy DATE → DATETIME for request_date
    try {
      const [col] = await db.query(
        "SHOW COLUMNS FROM purchasing_requests LIKE 'request_date'",
      );
      if (col[0] && String(col[0].Type).toLowerCase().startsWith("date") && !String(col[0].Type).toLowerCase().includes("datetime") && !String(col[0].Type).toLowerCase().includes("timestamp")) {
        await db.query(
          "ALTER TABLE purchasing_requests MODIFY COLUMN request_date DATETIME NOT NULL",
        );
        console.log("✓ Upgraded purchasing_requests.request_date to DATETIME");
      }
    } catch (err) {
      console.warn("purchasing request_date upgrade:", err.message);
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_orders (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        requestor_id INT NOT NULL,
        created_by_id INT NOT NULL,
        po_code VARCHAR(40) NOT NULL,
        urgency VARCHAR(20) NOT NULL DEFAULT 'medium',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        note TEXT,
        reject_reason VARCHAR(500) NULL,
        request_date DATETIME NOT NULL,
        received_proof_image VARCHAR(500),
        received_note TEXT,
        received_at DATETIME NULL,
        status_updated_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_purchasing_orders_po_code (po_code),
        INDEX idx_po_company (company_id),
        INDEX idx_po_requestor (requestor_id),
        INDEX idx_po_status (status),
        INDEX idx_po_request_date (request_date),
        CONSTRAINT fk_po_company
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
        CONSTRAINT fk_po_requestor
          FOREIGN KEY (requestor_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_po_created_by
          FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ purchasing_orders table");

    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_order_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        order_id INT NOT NULL,
        item_name VARCHAR(255) NOT NULL,
        quantity DECIMAL(12, 2) NOT NULL DEFAULT 1,
        unit VARCHAR(40) NOT NULL DEFAULT 'pcs',
        note TEXT,
        picture VARCHAR(500),
        category VARCHAR(40) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        supplier VARCHAR(255) NULL,
        received_proof_image VARCHAR(500) NULL,
        received_note TEXT NULL,
        received_at DATETIME NULL,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_poi_order (order_id),
        CONSTRAINT fk_poi_order
          FOREIGN KEY (order_id) REFERENCES purchasing_orders(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ purchasing_order_items table");

    if (!(await columnExists(db, "purchasing_order_items", "status"))) {
      await db.query(
        "ALTER TABLE purchasing_order_items ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'pending' AFTER category",
      );
      console.log("✓ Added purchasing_order_items.status");
    }
    if (!(await columnExists(db, "purchasing_order_items", "supplier"))) {
      await db.query(
        "ALTER TABLE purchasing_order_items ADD COLUMN supplier VARCHAR(255) NULL AFTER status",
      );
      console.log("✓ Added purchasing_order_items.supplier");
    }
    if (!(await columnExists(db, "purchasing_order_items", "received_proof_image"))) {
      await db.query(
        "ALTER TABLE purchasing_order_items ADD COLUMN received_proof_image VARCHAR(500) NULL AFTER supplier",
      );
      console.log("✓ Added purchasing_order_items.received_proof_image");
    }
    if (!(await columnExists(db, "purchasing_order_items", "received_note"))) {
      await db.query(
        "ALTER TABLE purchasing_order_items ADD COLUMN received_note TEXT NULL AFTER received_proof_image",
      );
      console.log("✓ Added purchasing_order_items.received_note");
    }
    if (!(await columnExists(db, "purchasing_order_items", "received_at"))) {
      await db.query(
        "ALTER TABLE purchasing_order_items ADD COLUMN received_at DATETIME NULL AFTER received_note",
      );
      console.log("✓ Added purchasing_order_items.received_at");
    }

    // One-time migrate legacy single-item requests → PO + items
    try {
      const [[legacy]] = await db.query(
        "SELECT COUNT(*) AS c FROM purchasing_requests",
      );
      const [[orders]] = await db.query(
        "SELECT COUNT(*) AS c FROM purchasing_orders",
      );
      if (Number(legacy.c) > 0 && Number(orders.c) === 0) {
        const [rows] = await db.query(
          `SELECT * FROM purchasing_requests ORDER BY id ASC`,
        );
        for (const row of rows) {
          const [co] = await db.query(
            "SELECT slug FROM companies WHERE id = ?",
            [row.company_id],
          );
          const slug = String(co[0]?.slug || "PO")
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, "") || "PO";
          const poCode = `${slug}-PO-${row.id}`;
          const [ins] = await db.query(
            `INSERT INTO purchasing_orders
              (company_id, requestor_id, created_by_id, po_code, urgency, status,
               note, request_date, received_proof_image, received_note, received_at,
               status_updated_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
            [
              row.company_id,
              row.requestor_id,
              row.requestor_id,
              poCode,
              row.urgency || "medium",
              row.status || "pending",
              row.request_date,
              row.received_proof_image || null,
              row.received_note || null,
              row.received_at || null,
              row.status_updated_at || null,
              row.created_at || null,
              row.updated_at || null,
            ],
          );
          await db.query(
            `INSERT INTO purchasing_order_items
              (order_id, item_name, quantity, unit, note, picture, category,
               status, received_proof_image, received_note, received_at, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              ins.insertId,
              row.item_name,
              row.quantity,
              row.unit || "pcs",
              row.note || null,
              row.picture || null,
              row.category || "office",
              row.status || "pending",
              row.received_proof_image || null,
              row.received_note || null,
              row.received_at || null,
            ],
          );
        }
        console.log(`✓ Migrated ${rows.length} purchasing_requests → purchasing_orders`);
      }
    } catch (err) {
      console.warn("purchasing legacy migrate:", err.message);
    }

    // Rewrite legacy PO codes (PO-YYYYMMDD-####) → {SLUG}-PO-{n}
    try {
      const [companies] = await db.query("SELECT id, slug FROM companies");
      let rewritten = 0;
      for (const company of companies) {
        const slug = String(company.slug || "PO")
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "") || "PO";
        const prefix = `${slug}-PO-`;
        const [orders] = await db.query(
          `SELECT id, po_code FROM purchasing_orders
           WHERE company_id = ?
           ORDER BY id ASC`,
          [company.id],
        );

        // Valid codes: {SLUG}-PO-{n}, or {SLUG}-PO-KO-{n} / {SLUG}-PO-KP-{n}.
        // They are never renumbered; only older formats are rewritten.
        const validCode = (code) =>
          String(code || "").startsWith(prefix) &&
          /^(?:K[OP]-)?\d+$/.test(String(code).slice(prefix.length));
        const legacy = orders.filter((o) => !validCode(o.po_code));
        if (legacy.length === 0) continue;

        let seq = 0;
        for (const o of orders) {
          if (!validCode(o.po_code)) continue;
          const n = parseInt(String(o.po_code).slice(prefix.length).replace(/^K[OP]-/, ""), 10);
          if (Number.isFinite(n) && n > seq) seq = n;
        }
        for (const order of legacy) {
          seq += 1;
          await db.query(
            "UPDATE purchasing_orders SET po_code = ? WHERE id = ?",
            [`${prefix}${seq}`, order.id],
          );
          rewritten += 1;
        }
      }
      if (rewritten > 0) {
        console.log(`✓ Rewrote ${rewritten} purchasing PO codes to {SLUG}-PO-n`);
      }
    } catch (err) {
      console.warn("purchasing PO code rewrite:", err.message);
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS lists (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        name VARCHAR(255) NOT NULL,
        total DECIMAL(15, 2) DEFAULT 0.00,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_user_id (user_id),
        INDEX idx_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ lists table");

    await db.query(`
      CREATE TABLE IF NOT EXISTS entries (
        id INT AUTO_INCREMENT PRIMARY KEY,
        list_id INT NOT NULL,
        date DATE NOT NULL,
        category VARCHAR(255) NOT NULL,
        note TEXT,
        amount DECIMAL(15, 2) NOT NULL,
        proof_image VARCHAR(500),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (list_id) REFERENCES lists(id) ON DELETE CASCADE,
        INDEX idx_list_id (list_id),
        INDEX idx_date (date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ entries table");

    await db.query(`
      CREATE TABLE IF NOT EXISTS categories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name_id VARCHAR(255) NOT NULL,
        name_zh VARCHAR(255) NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_sort_order (sort_order)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log("✓ categories table");

    // Drop legacy global unique on name_id if present
    if (await indexExists(db, "categories", "uq_categories_name_id")) {
      await db.query("ALTER TABLE categories DROP INDEX uq_categories_name_id");
      console.log("✓ Dropped categories.uq_categories_name_id");
    }

    if (!(await columnExists(db, "categories", "company_id"))) {
      await db.query(
        "ALTER TABLE categories ADD COLUMN company_id INT NULL AFTER id",
      );
      console.log("✓ Added categories.company_id column");
    }

    // Ensure default company and backfill existing rows
    const { ensureDefaultCompany } = require("./companies");
    const defaultCompanyId = await ensureDefaultCompany(db);

    await db.query(
      "UPDATE users SET company_id = ? WHERE company_id IS NULL AND role <> 'superadmin'",
      [defaultCompanyId],
    );
    console.log(
      "✓ Assigned existing users to PT WHTB Glass Industry (non-superadmin)",
    );

    await db.query(
      "UPDATE categories SET company_id = ? WHERE company_id IS NULL",
      [defaultCompanyId],
    );
    console.log("✓ Assigned existing categories to PT WHTB Glass Industry");

    // Add FKs if missing (ignore errors if already exist)
    try {
      if (!(await indexExists(db, "users", "fk_users_company"))) {
        await db.query(`
          ALTER TABLE users
          ADD CONSTRAINT fk_users_company
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL
        `);
        console.log("✓ Added users → companies FK");
      }
    } catch (err) {
      if (err.code !== "ER_DUP_KEYNAME" && err.errno !== 1826) {
        console.warn("users company FK:", err.message);
      }
    }

    try {
      if (!(await indexExists(db, "categories", "fk_categories_company"))) {
        await db.query(`
          ALTER TABLE categories
          ADD CONSTRAINT fk_categories_company
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        `);
        console.log("✓ Added categories → companies FK");
      }
    } catch (err) {
      if (err.code !== "ER_DUP_KEYNAME" && err.errno !== 1826) {
        console.warn("categories company FK:", err.message);
      }
    }

    if (!(await indexExists(db, "categories", "uq_categories_company_name_id"))) {
      try {
        await db.query(`
          ALTER TABLE categories
          ADD UNIQUE KEY uq_categories_company_name_id (company_id, name_id)
        `);
        console.log("✓ Added unique (company_id, name_id) on categories");
      } catch (err) {
        console.warn("categories unique key:", err.message);
      }
    }

    if (!(await indexExists(db, "users", "idx_users_company_id"))) {
      try {
        await db.query(
          "ALTER TABLE users ADD INDEX idx_users_company_id (company_id)",
        );
      } catch {
        /* ignore */
      }
    }

    // Platform SSO + list/entry tenancy
    if (!(await columnExists(db, "users", "auth_user_id"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN auth_user_id VARCHAR(36) NULL UNIQUE AFTER id",
      );
      console.log("✓ users.auth_user_id");
    }

    if (!(await columnExists(db, "users", "platform_user_id"))) {
      await db.query(require("../platform-link").PLATFORM_USER_ID_COLUMN_SQL);
      console.log("✓ users.platform_user_id");
    }

    if (!(await columnExists(db, "lists", "status"))) {
      await db.query(
        "ALTER TABLE lists ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'progress' AFTER name",
      );
      console.log("✓ lists.status");
    }

    if (!(await columnExists(db, "lists", "company_id"))) {
      await db.query(
        "ALTER TABLE lists ADD COLUMN company_id INT NULL AFTER user_id",
      );
      await db.query(`
        UPDATE lists l
        INNER JOIN users u ON u.id = l.user_id
        SET l.company_id = u.company_id
        WHERE l.company_id IS NULL
      `);
      console.log("✓ lists.company_id backfilled");
    }
    if (!(await indexExists(db, "lists", "idx_lists_company_id"))) {
      try {
        await db.query(
          "ALTER TABLE lists ADD INDEX idx_lists_company_id (company_id)",
        );
      } catch {
        /* ignore */
      }
    }

    if (!(await columnExists(db, "entries", "company_id"))) {
      await db.query(
        "ALTER TABLE entries ADD COLUMN company_id INT NULL AFTER list_id",
      );
      await db.query(`
        UPDATE entries e
        INNER JOIN lists l ON l.id = e.list_id
        SET e.company_id = l.company_id
        WHERE e.company_id IS NULL
      `);
      console.log("✓ entries.company_id backfilled");
    }
    if (!(await indexExists(db, "entries", "idx_entries_company_id"))) {
      try {
        await db.query(
          "ALTER TABLE entries ADD INDEX idx_entries_company_id (company_id)",
        );
      } catch {
        /* ignore */
      }
    }

    if (!(await columnExists(db, "purchasing_orders", "quotation_no"))) {
      await db.query(
        "ALTER TABLE purchasing_orders ADD COLUMN quotation_no VARCHAR(80) NULL AFTER po_code",
      );
      console.log("✓ purchasing_orders.quotation_no");
    }

    if (!(await columnExists(db, "purchasing_orders", "reject_reason"))) {
      await db.query(
        "ALTER TABLE purchasing_orders ADD COLUMN reject_reason VARCHAR(500) NULL AFTER note",
      );
      console.log("✓ purchasing_orders.reject_reason");
    }

    if (!(await columnExists(db, "users", "purchasing_commercial"))) {
      await db.query(
        "ALTER TABLE users ADD COLUMN purchasing_commercial TINYINT NOT NULL DEFAULT 0 AFTER purchasing_editor",
      );
      console.log("✓ users.purchasing_commercial");
    }

    const itemColumns = [
      ["fulfillment_type", "VARCHAR(20) NOT NULL DEFAULT 'inventory'"],
      ["stock_sku", "VARCHAR(80) NULL"],
      ["agreed_unit_price", "DECIMAL(18,4) NULL"],
      ["price_currency", "CHAR(3) NOT NULL DEFAULT 'IDR'"],
      ["ordered_qty", "DECIMAL(12,3) NULL"],
      ["ordered_at", "DATETIME NULL"],
      ["ordered_by_id", "INT NULL"],
      ["expected_delivery", "DATE NULL"],
      ["cancelled_qty", "DECIMAL(12,3) NOT NULL DEFAULT 0"],
      ["cancel_reason", "VARCHAR(500) NULL"],
      ["workflow_linked", "TINYINT NOT NULL DEFAULT 0"],
      ["destination_site", "VARCHAR(160) NULL"],
      ["catalog_item_id", "VARCHAR(80) NULL"],
      ["catalog_status", "VARCHAR(20) NOT NULL DEFAULT 'legacy'"],
      ["proposal_id", "VARCHAR(80) NULL"],
      ["official_name_id", "VARCHAR(255) NULL"],
      ["official_name_zh", "VARCHAR(255) NULL"],
    ];
    for (const [name, definition] of itemColumns) {
      if (!(await columnExists(db, "purchasing_order_items", name))) {
        await db.query(
          `ALTER TABLE purchasing_order_items ADD COLUMN ${name} ${definition}`,
        );
      }
    }
    if (!(await columnExists(db, "purchasing_orders", "destination_site"))) {
      await db.query(
        "ALTER TABLE purchasing_orders ADD COLUMN destination_site VARCHAR(160) NULL",
      );
    }
    if (!(await columnExists(db, "purchasing_orders", "expected_delivery"))) {
      await db.query(
        "ALTER TABLE purchasing_orders ADD COLUMN expected_delivery DATE NULL",
      );
    }
    // Kebutuhan office / produksi lives on the PO. Older POs take it from their
    // items when every item agrees; mixed ones stay empty and keep per-item values.
    if (!(await columnExists(db, "purchasing_orders", "category"))) {
      await db.query(
        "ALTER TABLE purchasing_orders ADD COLUMN category VARCHAR(20) NULL",
      );
    }
    await db.query(`
      UPDATE purchasing_orders o
      JOIN (
        SELECT order_id, MIN(category) AS only_category
        FROM purchasing_order_items
        GROUP BY order_id
        HAVING MIN(category) = MAX(category)
      ) x ON x.order_id = o.id
      SET o.category = x.only_category
      WHERE o.category IS NULL AND x.only_category IN ('office', 'production')
    `);
    if (!(await columnExists(db, "purchasing_orders", "closed_at"))) {
      await db.query("ALTER TABLE purchasing_orders ADD COLUMN closed_at DATETIME NULL");
      await db.query("ALTER TABLE purchasing_orders ADD COLUMN closed_by_id INT NULL");
      await db.query("ALTER TABLE purchasing_orders ADD COLUMN close_reason VARCHAR(500) NULL");
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_line_revisions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        order_id INT NOT NULL,
        item_id INT NOT NULL,
        actor_id INT NULL,
        reason VARCHAR(255) NOT NULL,
        change_json TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_plr_order (order_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_receipt_posts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        order_id INT NOT NULL,
        item_id INT NOT NULL,
        logistics_doc_id VARCHAR(80) NOT NULL,
        submission_id VARCHAR(80) NOT NULL,
        document_number VARCHAR(80) NULL,
        accepted_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
        rejected_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
        inspection_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
        batch_no VARCHAR(80) NOT NULL DEFAULT '',
        sku VARCHAR(80) NULL,
        posting_status VARCHAR(32) NOT NULL DEFAULT 'pending',
        exception_code VARCHAR(40) NULL,
        exception_qty DECIMAL(12,3) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_receipt_post (submission_id, item_id, batch_no),
        INDEX idx_receipt_order (order_id),
        INDEX idx_receipt_doc (logistics_doc_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_invoices (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        order_id INT NOT NULL,
        supplier VARCHAR(255) NOT NULL,
        invoice_number VARCHAR(80) NOT NULL,
        invoice_date DATE NULL,
        currency CHAR(3) NOT NULL DEFAULT 'IDR',
        total DECIMAL(18,4) NULL,
        attachment_path VARCHAR(255) NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'waiting_match',
        variance_json TEXT NULL,
        variance_reason VARCHAR(500) NULL,
        created_by_id INT NULL,
        matched_by_id INT NULL,
        matched_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_invoice_supplier (company_id, supplier, invoice_number),
        INDEX idx_invoice_order (order_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_invoice_lines (
        id INT AUTO_INCREMENT PRIMARY KEY,
        invoice_id INT NOT NULL,
        item_id INT NOT NULL,
        quantity DECIMAL(12,3) NOT NULL,
        unit VARCHAR(40) NOT NULL DEFAULT 'pcs',
        unit_price DECIMAL(18,4) NULL,
        discount DECIMAL(18,4) NOT NULL DEFAULT 0,
        tax DECIMAL(18,4) NOT NULL DEFAULT 0,
        freight DECIMAL(18,4) NOT NULL DEFAULT 0,
        INDEX idx_inv_line (invoice_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS purchasing_invoice_allocations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        invoice_id INT NOT NULL,
        item_id INT NOT NULL,
        quantity DECIMAL(12,3) NOT NULL,
        UNIQUE KEY uq_inv_alloc (invoice_id, item_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✓ purchasing workflow tables");

    await db.query(`
      CREATE TABLE IF NOT EXISTS suppliers (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        name VARCHAR(160) NOT NULL,
        description TEXT NULL,
        sales_name VARCHAR(120) NULL,
        sales_phone VARCHAR(40) NULL,
        sales_email VARCHAR(160) NULL,
        finance_name VARCHAR(120) NULL,
        finance_phone VARCHAR(40) NULL,
        finance_email VARCHAR(160) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_supplier_company_name (company_id, name),
        INDEX idx_suppliers_company (company_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✓ suppliers");

    const required = [
      "companies",
      "users",
      "lists",
      "entries",
      "categories",
      "purchasing_requests",
      "purchasing_orders",
      "purchasing_order_items",
      "suppliers",
    ];
    for (const table of required) {
      if (!(await tableExists(db, table))) {
        throw new Error(`Required table missing after migrate: ${table}`);
      }
    }

    console.log("✓ Schema migration complete");
  } finally {
    if (shouldClose && db) {
      await db.end();
    }
  }
}

if (require.main === module) {
  migrate()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("Migration failed:", error);
      process.exit(1);
    });
}

module.exports = migrate;
module.exports.ensureDatabaseExists = ensureDatabaseExists;
