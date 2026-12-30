const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const multer = require("multer");
const path = require("path");
const fs = require("fs-extra");
const db = require("./config/database");
const {
  parseListPage,
  listSearchClause,
  listSortClause,
  listStatusClause,
  parseListStatus,
  parseOwnerId,
} = require("./list-page");
const {
  compressAndSaveImage,
  deleteImage,
} = require("./utils/imageCompression");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const {
  parseFinanceExchange,
  linkFinanceUserFromExchange,
  createMysqlLinkStore,
} = require("./platform-link");
const { overlayLivePlatformClaims } = require("./platform-live");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET =
  process.env.JWT_SECRET || "your_super_secret_jwt_key_should_be_in_env";
const PLATFORM_JWT_SECRET =
  process.env.PLATFORM_JWT_SECRET ||
  process.env.JWT_SECRET ||
  "change-me-platform-jwt-secret-long-random";
const PLATFORM_JWT_ISSUER =
  process.env.PLATFORM_JWT_ISSUER || "http://localhost:3020";
const PLATFORM_API_URL = (process.env.PLATFORM_API_URL || "http://localhost:3020").replace(
  /\/$/,
  "",
);

// Ensure public/images directory exists
const publicImagesDir = path.join(__dirname, "public", "images");
fs.ensureDirSync(publicImagesDir);

// Middleware
app.use(cors());
// 2mb so logistics can attach a compressed bukti penerimaan image on PO receipts.
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// Serve static files from public folder
app.use("/images", express.static(path.join(__dirname, "public", "images")));

// Configure multer for file uploads (memory storage)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max upload
  },
  fileFilter: (req, file, cb) => {
    // Accept only image files
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"), false);
    }
  },
});

function isPlatformToken(decoded) {
  return (
    decoded &&
    Array.isArray(decoded.mods) &&
    typeof decoded.cid === "string" &&
    typeof decoded.sub === "string"
  );
}

async function resolveLocalCompanyId(decoded) {
  if (decoded.plat) return null;
  const slug = decoded.slug || "whtb";
  const [rows] = await db.query(
    "SELECT id, purchasing_enabled FROM companies WHERE slug = ? LIMIT 1",
    [slug],
  );
  if (!rows.length) {
    const [fallback] = await db.query(
      "SELECT id, purchasing_enabled FROM companies ORDER BY id ASC LIMIT 1",
    );
    return fallback[0] || null;
  }
  return rows[0];
}

async function resolveFinanceUserFromPlatform(decoded) {
  if (!decoded.mods?.includes("finance") && !decoded.plat) {
    const err = new Error("Finance module not granted");
    err.status = 403;
    throw err;
  }

  const company = await resolveLocalCompanyId(decoded);
  const companyId = company?.id ?? null;
  const financeRole = decoded.roles?.finance || "user";
  const displayName = decoded.name || decoded.email || "User";

  let users = [];
  if (decoded.sub) {
    [users] = await db.query(
      `SELECT u.id, u.email, u.role, u.company_id, u.purchasing_editor, u.purchasing_commercial, u.name,
              c.purchasing_enabled
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE u.auth_user_id = ? LIMIT 1`,
      [decoded.sub],
    );
  }
  if (!users.length && decoded.email) {
    [users] = await db.query(
      `SELECT u.id, u.email, u.role, u.company_id, u.purchasing_editor, u.purchasing_commercial, u.name,
              c.purchasing_enabled
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE LOWER(u.email) = LOWER(?) LIMIT 1`,
      [decoded.email],
    );
    if (users.length && decoded.sub) {
      await db.query(
        "UPDATE users SET auth_user_id = ? WHERE id = ? AND auth_user_id IS NULL",
        [decoded.sub, users[0].id],
      );
    }
  }

  // Auto-provision local finance row for platform SSO (same idea as HR).
  if (!users.length) {
    if (!decoded.email) {
      const err = new Error(
        "No finance account linked. Ask an admin to create your finance user.",
      );
      err.status = 403;
      throw err;
    }
    const crypto = require("crypto");
    const placeholderHash = await bcrypt.hash(
      crypto.randomBytes(32).toString("hex"),
      10,
    );
    const [insert] = await db.query(
      `INSERT INTO users (email, password, name, role, company_id, auth_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        String(decoded.email).toLowerCase().trim(),
        placeholderHash,
        displayName,
        decoded.plat ? "superadmin" : financeRole,
        decoded.plat ? null : companyId,
        decoded.sub || null,
      ],
    );
    [users] = await db.query(
      `SELECT u.id, u.email, u.role, u.company_id, u.purchasing_editor, u.purchasing_commercial, u.name,
              c.purchasing_enabled
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE u.id = ? LIMIT 1`,
      [insert.insertId],
    );
  } else if (!decoded.plat) {
    // Keep local role/name in sync with platform grants
    const patch = [];
    const vals = [];
    if (financeRole && users[0].role !== financeRole) {
      patch.push("role = ?");
      vals.push(financeRole);
    }
    if (displayName && users[0].name !== displayName) {
      patch.push("name = ?");
      vals.push(displayName);
    }
    if (companyId != null && users[0].company_id == null) {
      patch.push("company_id = ?");
      vals.push(companyId);
    }
    if (patch.length) {
      vals.push(users[0].id);
      await db.query(`UPDATE users SET ${patch.join(", ")} WHERE id = ?`, vals);
      users[0].role = financeRole || users[0].role;
      users[0].name = displayName || users[0].name;
      if (companyId != null) users[0].company_id = companyId;
    }
  }

  const u = users[0];
  const role = decoded.plat
    ? "superadmin"
    : financeRole || u.role || "user";
  const purchasing_enabled = decoded.plat
    ? true
    : !!(
        company?.purchasing_enabled ??
        u.purchasing_enabled
      );

  return {
    id: u.id,
    email: u.email,
    name: u.name || displayName,
    role,
    company_id: decoded.plat ? null : companyId ?? u.company_id ?? null,
    purchasing_editor: !!u.purchasing_editor,
    purchasing_commercial: !!u.purchasing_commercial,
    purchasing_enabled,
    platform: true,
    auth_user_id: decoded.sub,
    mods: decoded.mods || [],
  };
}

// Auth Middleware — accepts platform JWT (preferred) or legacy local JWT
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token)
    return res.status(401).json({ success: false, error: "Access denied" });

  const tryPlatform = () =>
    new Promise((resolve) => {
      jwt.verify(
        token,
        PLATFORM_JWT_SECRET,
        { issuer: PLATFORM_JWT_ISSUER },
        (err, decoded) => {
          if (err || !isPlatformToken(decoded)) resolve(null);
          else resolve(decoded);
        },
      );
    });

  const tryLegacy = () =>
    new Promise((resolve, reject) => {
      jwt.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) reject(err);
        else resolve(decoded);
      });
    });

  (async () => {
    try {
      const platformDecoded = await tryPlatform();
      if (platformDecoded) {
        try {
          const liveDecoded = await overlayLivePlatformClaims(
            token,
            platformDecoded,
            PLATFORM_API_URL,
          );
          req.user = await resolveFinanceUserFromPlatform(liveDecoded);
          return next();
        } catch (e) {
          return res
            .status(e.status || 403)
            .json({ success: false, error: e.message });
        }
      }

      const decoded = await tryLegacy();
      const [users] = await db.query(
        `SELECT u.id, u.email, u.role, u.company_id, u.purchasing_editor, u.purchasing_commercial,
                c.purchasing_enabled
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE u.id = ?`,
        [decoded.id],
      );
      if (users.length === 0) {
        return res.status(403).json({ success: false, error: "Invalid token" });
      }
      req.user = {
        id: users[0].id,
        email: users[0].email,
        role: users[0].role || "user",
        company_id: users[0].company_id ?? null,
        purchasing_editor: !!users[0].purchasing_editor,
        purchasing_commercial: !!users[0].purchasing_commercial,
        purchasing_enabled: !!users[0].purchasing_enabled,
        platform: false,
      };
      next();
    } catch (error) {
      console.error("Auth lookup error:", error);
      return res
        .status(403)
        .json({ success: false, error: "Invalid token" });
    }
  })();
};

const ALLOWED_ROLES = [
  "user",
  "admin",
  "management",
  "finance",
  "stakeholder",
  "requestor",
];
const isSuperadmin = (user) => user?.role === "superadmin";
const isManagement = (user) => user?.role === "management";
const isFinance = (user) => user?.role === "finance";
const isStakeholder = (user) => user?.role === "stakeholder";
const isAdmin = (user) => user?.role === "admin";
/** View all company lists (management/finance/stakeholder). */
const canViewAllLists = (user) =>
  isSuperadmin(user) ||
  ((isManagement(user) || isFinance(user) || isStakeholder(user)) &&
    !!user?.company_id);
const listReadOnlyError = (user) =>
  isStakeholder(user)
    ? "Stakeholder users have read-only access"
    : "This role has read-only access";
/**
 * List/entry write blocked for stakeholder only.
 * Finance (and user/admin) may create lists and edit their own — same as a normal user.
 * Management/superadmin may edit lists in company/global scope.
 */
const isListReadOnly = (user) => isStakeholder(user);

const canManageCategories = (user) =>
  isSuperadmin(user) ||
  ((isManagement(user) || isFinance(user) || isAdmin(user)) &&
    !!user?.company_id);
/** View categories admin page (includes stakeholder read-only). */
const canViewCategories = (user) =>
  canManageCategories(user) ||
  (isStakeholder(user) && !!user?.company_id);

const requireManagement = (req, res, next) => {
  if (isSuperadmin(req.user)) return next();
  if (!isManagement(req.user) || !req.user.company_id) {
    return res
      .status(403)
      .json({ success: false, error: "Management access required" });
  }
  next();
};

/** Management can edit users; stakeholder can only list them. */
const requireUsersViewer = (req, res, next) => {
  if (isSuperadmin(req.user)) return next();
  if (
    (isManagement(req.user) || isStakeholder(req.user)) &&
    req.user.company_id
  ) {
    return next();
  }
  return res
    .status(403)
    .json({ success: false, error: "User list access required" });
};

const requireCategoryAdmin = (req, res, next) => {
  if (!canManageCategories(req.user)) {
    return res
      .status(403)
      .json({ success: false, error: "Category admin access required" });
  }
  next();
};

const requireSuperadmin = (req, res, next) => {
  if (!isSuperadmin(req.user)) {
    return res
      .status(403)
      .json({ success: false, error: "Superadmin access required" });
  }
  next();
};

/** Company members or platform superadmin (cross-tenant viewers). */
const requireCompanyUser = (req, res, next) => {
  if (isSuperadmin(req.user)) return next();
  if (!req.user.company_id) {
    return res
      .status(403)
      .json({ success: false, error: "Company membership required" });
  }
  if (req.user.role === "requestor") {
    const path = String(req.originalUrl || "").split("?")[0];
    const allowed =
      path.startsWith("/api/purchasing") || path === "/api/upload-image";
    if (!allowed) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
  }
  next();
};

const requireAnalyticsAccess = (req, res, next) => {
  if (req.user?.role === "requestor") {
    return res.status(403).json({ success: false, error: "Forbidden" });
  }
  if (isSuperadmin(req.user)) return next();
  if (!req.user.company_id) {
    return res
      .status(403)
      .json({ success: false, error: "Analytics access required" });
  }
  next();
};

/**
 * Resolve optional company scope.
 * Superadmin: query/body companyId (null = all companies).
 * Others: always own company_id.
 */
const resolveCompanyFilter = (req, { required = false } = {}) => {
  if (isSuperadmin(req.user)) {
    const raw =
      req.query?.companyId ??
      req.body?.company_id ??
      req.body?.companyId ??
      null;
    if (raw === undefined || raw === null || raw === "") {
      if (required) {
        return { error: "company_id is required" };
      }
      return { companyId: null };
    }
    const companyId = Number(raw);
    if (!Number.isFinite(companyId) || companyId <= 0) {
      return { error: "Invalid company_id" };
    }
    return { companyId };
  }
  if (!req.user.company_id) {
    return { error: "Company membership required" };
  }
  return { companyId: req.user.company_id };
};

const { categoryValue, mapCategoryRow, seedCategoriesForCompany } = require(
  "./database/categories",
);
const { slugify } = require("./database/companies");

require("./routes/purchasing")({
  app,
  db,
  authenticateToken,
  requireCompanyUser,
  resolveCompanyFilter,
  isSuperadmin,
  isManagement,
  isFinance,
  isStakeholder,
});

require("./routes/suppliers")({
  app,
  db,
  authenticateToken,
  requireCompanyUser,
  resolveCompanyFilter,
  isSuperadmin,
  isManagement,
  isFinance,
  isStakeholder,
});

// Routes

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", message: "Reimbursement API is running" });
});

app.post("/api/internal/sync-role", async (req, res) => {
  const expected = process.env.PLATFORM_INTERNAL_SECRET || "";
  const got = req.headers["x-platform-internal-secret"] || "";
  if (!expected || got !== expected) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const role = String(req.body?.role || "");
  if (!email || !ALLOWED_ROLES.includes(role)) {
    return res
      .status(400)
      .json({ success: false, error: "email and role are required" });
  }
  try {
    const [users] = await db.query(
      "SELECT id, email, role FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1",
      [email],
    );
    if (!users.length) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    if (users[0].role !== role) {
      await db.query("UPDATE users SET role = ? WHERE id = ?", [
        role,
        users[0].id,
      ]);
    }
    return res.json({
      success: true,
      data: { email: users[0].email, role },
    });
  } catch (error) {
    console.error("Finance role sync failed:", error.message);
    return res.status(500).json({ success: false, error: "Sync failed" });
  }
});

// Auth Routes — public employee signup disabled (management creates users)
app.post("/api/auth/register", (_req, res) => {
  return res.status(403).json({
    success: false,
    error: "Public registration is disabled. Ask your company management to create an account.",
  });
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    // Prefer platform SSO when configured
    if (PLATFORM_API_URL) {
      try {
        const r = await fetch(`${PLATFORM_API_URL}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const body = await r.json().catch(() => ({}));
        const data = body.data || body;
        if (r.ok && data.accessToken) {
          const decoded = jwt.verify(data.accessToken, PLATFORM_JWT_SECRET, {
            issuer: PLATFORM_JWT_ISSUER,
          });
          if (isPlatformToken(decoded)) {
            try {
              const user = await resolveFinanceUserFromPlatform(decoded);
              return res.json({
                success: true,
                token: data.accessToken,
                refreshToken: data.refreshToken,
                user: {
                  id: user.id,
                  email: user.email,
                  name: user.name,
                  role: user.role,
                  company_id: user.company_id,
                  purchasing_editor: user.purchasing_editor,
                  purchasing_enabled: user.purchasing_enabled,
                  mods: user.mods,
                },
              });
            } catch (grantErr) {
              return res.status(grantErr.status || 403).json({
                success: false,
                error: grantErr.message || "Finance module not granted",
              });
            }
          }
        }
        // Platform rejected (wrong password / no finance grant) — fall through only if
        // we want legacy; if user has no finance module, surface that error.
        if (r.status === 403 || body.error?.includes?.("module")) {
          return res.status(403).json({
            success: false,
            error: body.error || "Finance module not granted",
          });
        }
      } catch (e) {
        console.warn("Platform login unavailable, using local auth:", e.message);
      }
    }

    const [users] = await db.query("SELECT * FROM users WHERE email = ?", [
      email,
    ]);
    if (users.length === 0) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid email or password" });
    }

    const user = users[0];
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid email or password" });
    }

    const role = user.role || "user";
    const company_id = user.company_id ?? null;
    const purchasing_editor = !!user.purchasing_editor;

    let purchasing_enabled = false;
    if (role === "superadmin") {
      purchasing_enabled = true;
    } else if (company_id) {
      const [companies] = await db.query(
        "SELECT purchasing_enabled FROM companies WHERE id = ?",
        [company_id],
      );
      purchasing_enabled = !!companies[0]?.purchasing_enabled;
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role, company_id },
      JWT_SECRET,
      { expiresIn: "12h" },
    );

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role,
        company_id,
        purchasing_editor,
        purchasing_commercial: !!user.purchasing_commercial,
        purchasing_enabled,
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Portal SSO handoff: exchange one-time launch code for a finance session.
 * Body: { code }
 */
app.post("/api/auth/sso/exchange", async (req, res) => {
  try {
    const code = req.body?.code;
    if (!code) {
      return res.status(400).json({ success: false, error: "code is required" });
    }
    if (!PLATFORM_API_URL) {
      return res
        .status(503)
        .json({ success: false, error: "Platform SSO unavailable" });
    }
    const r = await fetch(`${PLATFORM_API_URL}/api/auth/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const body = await r.json().catch(() => ({}));
    const parsed = parseFinanceExchange(r.ok, body);
    if (!parsed.ok) {
      return res.status(parsed.status).json(parsed.body);
    }
    if (parsed.module && parsed.module !== "finance") {
      return res.status(403).json({
        success: false,
        error: "Launch code is not for finance",
      });
    }
    let decoded;
    try {
      decoded = jwt.verify(body?.data?.accessToken || body?.accessToken, PLATFORM_JWT_SECRET, {
        issuer: PLATFORM_JWT_ISSUER,
      });
    } catch {
      return res
        .status(401)
        .json({ success: false, error: "Invalid or expired launch code" });
    }
    if (!isPlatformToken(decoded)) {
      return res
        .status(401)
        .json({ success: false, error: "Invalid or expired launch code" });
    }
    const linked = await linkFinanceUserFromExchange(createMysqlLinkStore(db), {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      plat: !!decoded.plat,
      mods: decoded.mods,
      roles: decoded.roles,
      exchangeUserId: parsed.userId,
      company: decoded.plat ? null : await resolveLocalCompanyId(decoded),
      requestBody: req.body,
      hashPlaceholder: () => bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
    });
    if (!linked.ok) {
      return res.status(linked.status).json(linked.body);
    }
    return res.json({
      success: true,
      token: body?.data?.accessToken || body?.accessToken,
      refreshToken: body?.data?.refreshToken || body?.refreshToken,
      redirectPath: parsed.redirectPath,
      user: linked.user,
    });
  } catch (e) {
    console.error("SSO exchange error");
    res.status(500).json({ success: false, error: "Login failed" });
  }
});

/** Proxy platform refresh so the finance SPA can renew SSO access tokens. */
app.post("/api/auth/refresh", async (req, res) => {
  const refreshToken = req.body?.refreshToken;
  if (!refreshToken) {
    return res
      .status(400)
      .json({ success: false, error: "refreshToken is required" });
  }
  if (!PLATFORM_API_URL) {
    return res
      .status(401)
      .json({ success: false, error: "Refresh not available" });
  }
  try {
    const r = await fetch(`${PLATFORM_API_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    const body = await r.json().catch(() => ({}));
    const data = body.data || body;
    if (!r.ok || !data.accessToken) {
      return res
        .status(401)
        .json({ success: false, error: "Invalid refresh token" });
    }
    const decoded = jwt.verify(data.accessToken, PLATFORM_JWT_SECRET, {
      issuer: PLATFORM_JWT_ISSUER,
    });
    if (!isPlatformToken(decoded)) {
      return res
        .status(401)
        .json({ success: false, error: "Invalid refresh token" });
    }
    try {
      const liveDecoded = await overlayLivePlatformClaims(
        data.accessToken,
        decoded,
        PLATFORM_API_URL,
      );
      await resolveFinanceUserFromPlatform(liveDecoded);
    } catch (grantErr) {
      return res.status(grantErr.status || 403).json({
        success: false,
        error: grantErr.message || "Finance module not granted",
      });
    }
    return res.json({
      success: true,
      token: data.accessToken,
      refreshToken: data.refreshToken,
    });
  } catch (e) {
    console.warn("Platform refresh failed:", e.message);
    return res.status(401).json({ success: false, error: "Refresh failed" });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  const refreshToken = req.body?.refreshToken;
  if (PLATFORM_API_URL && refreshToken) {
    try {
      await fetch(`${PLATFORM_API_URL}/api/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch (e) {
      console.warn("Platform logout failed:", e.message);
    }
  }
  res.json({ success: true });
});

// Categories — company-scoped (superadmin: optional companyId filter)
app.get(
  "/api/categories",
  authenticateToken,
  requireCompanyUser,
  async (req, res) => {
    try {
      const scope = resolveCompanyFilter(req);
      if (scope.error) {
        return res.status(400).json({ success: false, error: scope.error });
      }

      let rows;
      if (scope.companyId == null) {
        [rows] = await db.query(
          `SELECT c.id, c.company_id, c.name_id, c.name_zh, c.sort_order,
                  c.created_at, c.updated_at, co.name AS company_name
           FROM categories c
           LEFT JOIN companies co ON co.id = c.company_id
           ORDER BY co.name ASC, c.sort_order ASC, c.id ASC`,
        );
      } else {
        [rows] = await db.query(
          `SELECT c.id, c.company_id, c.name_id, c.name_zh, c.sort_order,
                  c.created_at, c.updated_at, co.name AS company_name
           FROM categories c
           LEFT JOIN companies co ON co.id = c.company_id
           WHERE c.company_id = ?
           ORDER BY c.sort_order ASC, c.id ASC`,
          [scope.companyId],
        );
      }

      res.json({
        success: true,
        companyId: scope.companyId,
        categories: rows.map((row) => ({
          ...mapCategoryRow(row),
          company_name: row.company_name || null,
        })),
      });
    } catch (error) {
      console.error("Error loading categories:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.post(
  "/api/categories",
  authenticateToken,
  requireCategoryAdmin,
  async (req, res) => {
    try {
      const scope = resolveCompanyFilter(req, { required: true });
      if (scope.error) {
        return res.status(400).json({ success: false, error: scope.error });
      }
      const companyId = scope.companyId;
      const name_id = String(req.body.name_id || "").trim();
      const name_zh = String(req.body.name_zh || "").trim();

      if (!name_id || !name_zh) {
        return res.status(400).json({
          success: false,
          error: "Both Indonesian and Chinese names are required",
        });
      }

      const [existing] = await db.query(
        `SELECT id FROM categories
         WHERE company_id = ? AND (name_id = ? OR name_zh = ?)`,
        [companyId, name_id, name_zh],
      );
      if (existing.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Category name already exists",
        });
      }

      const [maxRows] = await db.query(
        `SELECT COALESCE(MAX(sort_order), 0) AS max_sort
         FROM categories WHERE company_id = ?`,
        [companyId],
      );
      const sort_order = Number(maxRows[0]?.max_sort || 0) + 1;

      const [result] = await db.query(
        `INSERT INTO categories (company_id, name_id, name_zh, sort_order)
         VALUES (?, ?, ?, ?)`,
        [companyId, name_id, name_zh, sort_order],
      );

      const [rows] = await db.query(
        `SELECT id, company_id, name_id, name_zh, sort_order, created_at, updated_at
         FROM categories WHERE id = ? AND company_id = ?`,
        [result.insertId, companyId],
      );

      res.json({ success: true, category: mapCategoryRow(rows[0]) });
    } catch (error) {
      console.error("Error creating category:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.put(
  "/api/categories/:id",
  authenticateToken,
  requireCategoryAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const name_id = String(req.body.name_id || "").trim();
      const name_zh = String(req.body.name_zh || "").trim();

      if (!name_id || !name_zh) {
        return res.status(400).json({
          success: false,
          error: "Both Indonesian and Chinese names are required",
        });
      }

      let existing;
      if (isSuperadmin(req.user)) {
        [existing] = await db.query(
          "SELECT id, company_id, name_id, name_zh FROM categories WHERE id = ?",
          [id],
        );
      } else {
        [existing] = await db.query(
          `SELECT id, company_id, name_id, name_zh FROM categories
           WHERE id = ? AND company_id = ?`,
          [id, req.user.company_id],
        );
      }
      if (existing.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Category not found" });
      }

      const companyId = existing[0].company_id;

      const [dupes] = await db.query(
        `SELECT id FROM categories
         WHERE company_id = ? AND (name_id = ? OR name_zh = ?) AND id <> ?`,
        [companyId, name_id, name_zh, id],
      );
      if (dupes.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Category name already exists",
        });
      }

      const oldValue = categoryValue(existing[0].name_id, existing[0].name_zh);
      const newValue = categoryValue(name_id, name_zh);

      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        await connection.query(
          `UPDATE categories SET name_id = ?, name_zh = ?
           WHERE id = ? AND company_id = ?`,
          [name_id, name_zh, id, companyId],
        );
        if (oldValue !== newValue) {
          await connection.query(
            `UPDATE entries e
             INNER JOIN lists l ON l.id = e.list_id
             INNER JOIN users u ON u.id = l.user_id
             SET e.category = ?
             WHERE e.category = ? AND u.company_id = ?`,
            [newValue, oldValue, companyId],
          );
        }
        await connection.commit();
      } catch (err) {
        await connection.rollback();
        throw err;
      } finally {
        connection.release();
      }

      const [rows] = await db.query(
        `SELECT id, company_id, name_id, name_zh, sort_order, created_at, updated_at
         FROM categories WHERE id = ? AND company_id = ?`,
        [id, companyId],
      );

      res.json({ success: true, category: mapCategoryRow(rows[0]) });
    } catch (error) {
      console.error("Error updating category:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.delete(
  "/api/categories/:id",
  authenticateToken,
  requireCategoryAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      let existing;
      if (isSuperadmin(req.user)) {
        [existing] = await db.query(
          "SELECT id, company_id, name_id, name_zh FROM categories WHERE id = ?",
          [id],
        );
      } else {
        [existing] = await db.query(
          `SELECT id, company_id, name_id, name_zh FROM categories
           WHERE id = ? AND company_id = ?`,
          [id, req.user.company_id],
        );
      }
      if (existing.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Category not found" });
      }

      const companyId = existing[0].company_id;
      const value = categoryValue(existing[0].name_id, existing[0].name_zh);
      const [inUse] = await db.query(
        `SELECT COUNT(*) AS c
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         WHERE e.category = ? AND u.company_id = ?`,
        [value, companyId],
      );
      if (Number(inUse[0]?.c) > 0) {
        return res.status(400).json({
          success: false,
          error: "Category is used by existing entries and cannot be deleted",
        });
      }

      await db.query("DELETE FROM categories WHERE id = ? AND company_id = ?", [
        id,
        companyId,
      ]);
      res.json({ success: true, message: "Category deleted successfully" });
    } catch (error) {
      console.error("Error deleting category:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

// Analytics: company users scoped; superadmin all or by companyId
app.get(
  "/api/analytics",
  authenticateToken,
  requireAnalyticsAccess,
  async (req, res) => {
    try {
      const scope = resolveCompanyFilter(req);
      if (scope.error) {
        return res.status(400).json({ success: false, error: scope.error });
      }
      const companyId = scope.companyId;
      const { category, dateFrom, dateTo, ownerId } = req.query;
      const scopedToSelf = !canViewAllLists(req.user);

      const where = [];
      const params = [];

      if (companyId != null) {
        where.push("u.company_id = ?");
        params.push(companyId);
      } else if (!isSuperadmin(req.user)) {
        where.push("u.company_id = ?");
        params.push(req.user.company_id);
      }

      if (category) {
        where.push("e.category = ?");
        params.push(category);
      }
      if (dateFrom) {
        where.push("e.date >= ?");
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push("e.date <= ?");
        params.push(dateTo);
      }

      if (scopedToSelf) {
        where.push("l.user_id = ?");
        params.push(req.user.id);
      } else if (ownerId) {
        where.push("l.user_id = ?");
        params.push(Number(ownerId));
      }

      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

      const [summaryRows] = await db.query(
        `SELECT
           COALESCE(SUM(e.amount), 0) AS total_amount,
           COUNT(e.id) AS entry_count,
           COUNT(DISTINCT e.list_id) AS list_count
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         ${whereSql}`,
        params,
      );

      const [byCategory] = await db.query(
        `SELECT
           e.category AS category,
           COALESCE(SUM(e.amount), 0) AS total_amount,
           COUNT(e.id) AS entry_count
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         ${whereSql}
         GROUP BY e.category
         ORDER BY total_amount DESC, e.category ASC`,
        params,
      );

      const [entries] = await db.query(
        `SELECT
           e.id,
           e.date,
           e.category,
           e.note,
           e.amount,
           e.list_id,
           l.name AS list_name,
           u.id AS owner_id,
           u.name AS owner_name,
           u.email AS owner_email,
           u.company_id AS company_id,
           co.name AS company_name
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         LEFT JOIN companies co ON co.id = u.company_id
         ${whereSql}
         ORDER BY e.date DESC, e.id DESC
         LIMIT 500`,
        params,
      );

      let owners = [];
      if (scopedToSelf) {
        const [selfRows] = await db.query(
          "SELECT id, name, email, company_id FROM users WHERE id = ?",
          [req.user.id],
        );
        owners = selfRows;
      } else if (companyId != null) {
        const [ownerRows] = await db.query(
          `SELECT DISTINCT u.id, u.name, u.email, u.company_id
           FROM users u
           INNER JOIN lists l ON l.user_id = u.id
           WHERE u.company_id = ?
           ORDER BY u.name ASC, u.email ASC`,
          [companyId],
        );
        owners = ownerRows;
      } else {
        const [ownerRows] = await db.query(
          `SELECT DISTINCT u.id, u.name, u.email, u.company_id
           FROM users u
           INNER JOIN lists l ON l.user_id = u.id
           WHERE u.company_id IS NOT NULL
           ORDER BY u.name ASC, u.email ASC`,
        );
        owners = ownerRows;
      }

      const summary = summaryRows[0] || {};

      res.json({
        success: true,
        scopedToSelf,
        companyId,
        summary: {
          totalAmount: parseFloat(summary.total_amount) || 0,
          entryCount: Number(summary.entry_count) || 0,
          listCount: Number(summary.list_count) || 0,
        },
        byCategory: byCategory.map((row) => ({
          category: row.category || "(empty)",
          totalAmount: parseFloat(row.total_amount) || 0,
          entryCount: Number(row.entry_count) || 0,
        })),
        entries: entries.map((entry) => ({
          id: entry.id,
          date: entry.date.toISOString().split("T")[0],
          category: entry.category,
          note: entry.note || "",
          amount: parseFloat(entry.amount),
          listId: entry.list_id,
          listName: entry.list_name,
          ownerId: entry.owner_id,
          ownerName: entry.owner_name || "",
          ownerEmail: entry.owner_email || "",
          companyId: entry.company_id,
          companyName: entry.company_name || "",
        })),
        owners: owners.map((owner) => ({
          id: owner.id,
          name: owner.name || "",
          email: owner.email,
          companyId: owner.company_id ?? null,
        })),
      });
    } catch (error) {
      console.error("Error loading analytics:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

// Management / stakeholder / superadmin: list users (optional companyId for superadmin)
app.get("/api/admin/users", authenticateToken, requireUsersViewer, async (req, res) => {
  try {
    const scope = resolveCompanyFilter(req);
    if (scope.error) {
      return res.status(400).json({ success: false, error: scope.error });
    }

    let users;
    if (scope.companyId == null) {
      [users] = await db.query(
        `SELECT u.id, u.email, u.name, u.role, u.company_id, u.purchasing_editor,
                u.created_at, u.updated_at,
                c.name AS company_name
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE u.role <> 'superadmin'
         ORDER BY c.name ASC, u.created_at DESC`,
      );
    } else {
      [users] = await db.query(
        `SELECT u.id, u.email, u.name, u.role, u.company_id, u.purchasing_editor,
                u.created_at, u.updated_at,
                c.name AS company_name
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE u.company_id = ?
         ORDER BY u.created_at DESC`,
        [scope.companyId],
      );
    }

    res.json({
      success: true,
      companyId: scope.companyId,
      users: users.map((user) => ({
        id: user.id,
        email: user.email,
        name: user.name || "",
        role: user.role || "user",
        company_id: user.company_id,
        company_name: user.company_name || null,
        purchasing_editor: !!user.purchasing_editor,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
      })),
    });
  } catch (error) {
    console.error("Error listing users:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create user (management: own company; superadmin: any company via company_id)
app.post("/api/admin/users", authenticateToken, requireManagement, async (req, res) => {
  return res.status(403).json({
    success: false,
    error:
      "User creation moved to the platform console (https://admin.whtb.glass). Create the account there and grant the finance module.",
  });
});

app.put("/api/admin/users/:id", authenticateToken, requireManagement, async (req, res) => {
  return res.status(403).json({
    success: false,
    error:
      "User edits moved to the platform console (https://admin.whtb.glass). Update module roles there.",
  });
});

app.delete("/api/admin/users/:id", authenticateToken, requireManagement, async (req, res) => {
  return res.status(403).json({
    success: false,
    error:
      "User deletion moved to the platform console (https://admin.whtb.glass). Deactivate the membership there.",
  });
});


// Get current user profile (Protected)
app.get("/api/users/me", authenticateToken, async (req, res) => {
  try {
    const [users] = await db.query(
      `SELECT u.id, u.email, u.name, u.role, u.company_id, u.purchasing_editor,
              u.created_at, c.purchasing_enabled
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE u.id = ?`,
      [req.user.id],
    );

    if (users.length === 0) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const user = users[0];
    // Prefer platform-resolved role from JWT (SSO) over stale local DB role
    const role = req.user.platform
      ? req.user.role || user.role || "user"
      : req.user.role === "superadmin"
        ? "superadmin"
        : user.role || "user";
    res.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name || "",
        role,
        company_id:
          req.user.platform && req.user.company_id != null
            ? req.user.company_id
            : (user.company_id ?? null),
        purchasing_editor: !!user.purchasing_editor,
        purchasing_enabled:
          role === "superadmin"
            ? true
            : !!(
                user.purchasing_enabled ||
                req.user.purchasing_enabled
              ),
        mods: req.user.mods || ["finance"],
        createdAt: user.created_at,
      },
    });
  } catch (error) {
    console.error("Error fetching profile:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update current user profile (Protected)
app.put("/api/users/profile", authenticateToken, async (req, res) => {
  try {
    const { email, name, password } = req.body;

    if (!email || !String(email).trim()) {
      return res.status(400).json({ success: false, error: "Email is required" });
    }
    if (!/.+@.+\..+/.test(email)) {
      return res.status(400).json({ success: false, error: "Email must be valid" });
    }
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: "Name is required" });
    }

    const [existing] = await db.query(
      "SELECT id FROM users WHERE email = ? AND id != ?",
      [email.trim(), req.user.id],
    );
    if (existing.length > 0) {
      return res
        .status(400)
        .json({ success: false, error: "Email already registered" });
    }

    const [currentUsers] = await db.query(
      "SELECT role FROM users WHERE id = ?",
      [req.user.id],
    );
    if (currentUsers.length === 0) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    const currentRole = currentUsers[0].role || "user";

    if (password) {
      if (String(password).length < 6) {
        return res.status(400).json({
          success: false,
          error: "Password must be at least 6 characters",
        });
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      await db.query(
        "UPDATE users SET email = ?, name = ?, password = ? WHERE id = ?",
        [email.trim(), name.trim(), hashedPassword, req.user.id],
      );
    } else {
      await db.query("UPDATE users SET email = ?, name = ? WHERE id = ?", [
        email.trim(),
        name.trim(),
        req.user.id,
      ]);
    }

    const user = {
      id: req.user.id,
      email: email.trim(),
      name: name.trim(),
      role: currentRole,
      company_id: req.user.company_id ?? null,
    };

    res.json({
      success: true,
      message: "Profile updated successfully",
      user,
    });
  } catch (error) {
    console.error("Error updating profile:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update user name (Protected)
app.put("/api/users/name", authenticateToken, async (req, res) => {
  try {
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res
        .status(400)
        .json({ success: false, error: "Name is required" });
    }

    await db.query("UPDATE users SET name = ? WHERE id = ?", [
      name.trim(),
      req.user.id,
    ]);

    res.json({
      success: true,
      message: "Name updated successfully",
      name: name.trim(),
    });
  } catch (error) {
    console.error("Error updating user name:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});


const findCompanyList = async (listId, companyId, { ownerId = null } = {}) => {
  if (companyId == null) {
    // Superadmin: any list
    if (ownerId != null) {
      const [rows] = await db.query(
        "SELECT id FROM lists WHERE id = ? AND user_id = ?",
        [listId, ownerId],
      );
      return rows;
    }
    const [rows] = await db.query("SELECT id FROM lists WHERE id = ?", [listId]);
    return rows;
  }
  if (ownerId != null) {
    const [rows] = await db.query(
      `SELECT l.id FROM lists l
       INNER JOIN users u ON u.id = l.user_id
       WHERE l.id = ? AND l.user_id = ? AND u.company_id = ?`,
      [listId, ownerId, companyId],
    );
    return rows;
  }
  const [rows] = await db.query(
    `SELECT l.id FROM lists l
     INNER JOIN users u ON u.id = l.user_id
     WHERE l.id = ? AND u.company_id = ?`,
    [listId, companyId],
  );
  return rows;
};

async function listOwners(companyId) {
  if (companyId == null) {
    const [rows] = await db.query(
      `SELECT DISTINCT u.id, u.name, u.email
       FROM users u
       INNER JOIN lists l ON l.user_id = u.id
       WHERE COALESCE(l.company_id, u.company_id) IS NOT NULL
       ORDER BY u.name ASC, u.email ASC`,
    );
    return rows;
  }
  const [rows] = await db.query(
    `SELECT DISTINCT u.id, u.name, u.email
     FROM users u
     INNER JOIN lists l ON l.user_id = u.id
     WHERE COALESCE(l.company_id, u.company_id) = ?
     ORDER BY u.name ASC, u.email ASC`,
    [companyId],
  );
  return rows;
}

function formatListRow(list) {
  return {
    id: list.id,
    name: list.name,
    status: list.status === "done" ? "done" : "progress",
    total: parseFloat(list.total),
    userId: list.user_id,
    ownerEmail: list.owner_email || null,
    ownerName: list.owner_name || null,
    companyId: list.company_id ?? null,
    companyName: list.company_name || null,
    createdAt: list.created_at.toISOString(),
    lastUpdated: list.updated_at.toISOString(),
  };
}

// Get lists (Protected). Without page/pageSize the full filtered set is returned.
// With page/pageSize the same filter is applied, then LIMIT/OFFSET.
app.get("/api/lists", authenticateToken, requireCompanyUser, async (req, res) => {
  try {
    const scope = resolveCompanyFilter(req);
    if (scope.error) {
      return res.status(400).json({ success: false, error: scope.error });
    }

    const pageQuery = parseListPage(req.query);
    const search = listSearchClause(pageQuery.q);
    const status = listStatusClause(req.query.status);
    const sort = listSortClause(req.query.sort, req.query.dir);
    const ownerId = canViewAllLists(req.user) ? parseOwnerId(req.query.ownerId) : null;
    const ownerSql = ownerId ? " AND l.user_id = ?" : "";
    const ownerParams = ownerId ? [ownerId] : [];
    const limitSql = pageQuery.paginate
      ? ` LIMIT ${pageQuery.pageSize} OFFSET ${pageQuery.offset}`
      : "";
    const limitParams = [];

    const selectSql = `SELECT l.id, l.name, l.status, l.total, l.created_at, l.updated_at, l.user_id,
              u.email AS owner_email, u.name AS owner_name,
              COALESCE(l.company_id, u.company_id) AS company_id, c.name AS company_name`;

    let countSql;
    let dataSql;
    let filterParams;
    if (canViewAllLists(req.user)) {
      const fromSql = `FROM lists l
         INNER JOIN users u ON u.id = l.user_id
         LEFT JOIN companies c ON c.id = COALESCE(l.company_id, u.company_id)`;
      if (scope.companyId == null) {
        const whereSql = `WHERE COALESCE(l.company_id, u.company_id) IS NOT NULL${ownerSql}${status.sql}${search.sql}`;
        countSql = `SELECT COUNT(*) AS total ${fromSql} ${whereSql}`;
        dataSql = `${selectSql} ${fromSql} ${whereSql} ${sort.sql}${limitSql}`;
        filterParams = [...ownerParams, ...status.params, ...search.params];
      } else {
        const whereSql = `WHERE COALESCE(l.company_id, u.company_id) = ?${ownerSql}${status.sql}${search.sql}`;
        countSql = `SELECT COUNT(*) AS total ${fromSql} ${whereSql}`;
        dataSql = `${selectSql} ${fromSql} ${whereSql} ${sort.sql}${limitSql}`;
        filterParams = [scope.companyId, ...ownerParams, ...status.params, ...search.params];
      }
    } else {
      const fromSql = `FROM lists l
         LEFT JOIN users u ON u.id = l.user_id
         LEFT JOIN companies c ON c.id = COALESCE(l.company_id, u.company_id)`;
      const whereSql = `WHERE l.user_id = ?${status.sql}${search.sql}`;
      countSql = `SELECT COUNT(*) AS total ${fromSql} ${whereSql}`;
      dataSql = `${selectSql} ${fromSql} ${whereSql} ${sort.sql}${limitSql}`;
      filterParams = [req.user.id, ...status.params, ...search.params];
    }

    const [[countRow]] = await db.query(countSql, filterParams);
    const [lists] = await db.query(dataSql, [...filterParams, ...limitParams]);
    const total = Number(countRow?.total || 0);
    const formattedLists = lists.map(formatListRow);
    const owners = canViewAllLists(req.user)
      ? (await listOwners(scope.companyId)).map((owner) => ({
          id: owner.id,
          name: owner.name || "",
          email: owner.email,
        }))
      : [];

    res.json({
      success: true,
      companyId: scope.companyId,
      lists: formattedLists,
      owners,
      total,
      page: pageQuery.paginate ? pageQuery.page : 1,
      pageSize: pageQuery.paginate ? pageQuery.pageSize : total,
    });
  } catch (error) {
    console.error("Error fetching lists:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get a specific list with entries (Protected)
app.get("/api/lists/:id", authenticateToken, requireCompanyUser, async (req, res) => {
  try {
    const { id } = req.params;

    let lists;
    if (isSuperadmin(req.user)) {
      [lists] = await db.query(
        `SELECT l.id, l.name, l.status, l.total, l.created_at, l.updated_at, l.user_id,
                u.email AS owner_email, u.name AS owner_name,
                u.company_id AS company_id, c.name AS company_name
         FROM lists l
         INNER JOIN users u ON u.id = l.user_id
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE l.id = ?`,
        [id],
      );
    } else if (canViewAllLists(req.user)) {
      [lists] = await db.query(
        `SELECT l.id, l.name, l.status, l.total, l.created_at, l.updated_at, l.user_id,
                u.email AS owner_email, u.name AS owner_name,
                u.company_id AS company_id, c.name AS company_name
         FROM lists l
         INNER JOIN users u ON u.id = l.user_id
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE l.id = ? AND u.company_id = ?`,
        [id, req.user.company_id],
      );
    } else {
      [lists] = await db.query(
        `SELECT l.id, l.name, l.status, l.total, l.created_at, l.updated_at, l.user_id,
                NULL AS owner_email, NULL AS owner_name,
                NULL AS company_id, NULL AS company_name
         FROM lists l
         WHERE l.id = ? AND l.user_id = ?`,
        [id, req.user.id],
      );
    }

    if (lists.length === 0) {
      return res.status(404).json({ success: false, error: "List not found" });
    }

    const list = lists[0];

    const [entries] = await db.query(
      "SELECT id, date, category, note, amount, proof_image, created_at FROM entries WHERE list_id = ? ORDER BY created_at ASC",
      [id],
    );

    const formattedEntries = entries.map((entry) => ({
      id: entry.id,
      Date: entry.date.toISOString().split("T")[0],
      Category: entry.category,
      Note: entry.note || "",
      Amount: parseFloat(entry.amount),
      Proof: entry.proof_image ? { url: entry.proof_image } : null,
    }));

    res.json({
      success: true,
      list: {
        id: list.id,
        name: list.name,
        status: list.status === "done" ? "done" : "progress",
        total: parseFloat(list.total),
        userId: list.user_id,
        ownerEmail: list.owner_email || null,
        ownerName: list.owner_name || null,
        companyId: list.company_id ?? null,
        companyName: list.company_name || null,
        entries: formattedEntries,
        createdAt: list.created_at.toISOString(),
        lastUpdated: list.updated_at.toISOString(),
      },
    });
  } catch (error) {
    console.error("Error fetching list:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create a new list (Protected) — user/admin/management/finance (own list)
app.post("/api/lists", authenticateToken, requireCompanyUser, async (req, res) => {
  try {
    // Stakeholder = view-only; superadmin uses company tools, not personal lists
    if (isStakeholder(req.user) || isSuperadmin(req.user)) {
      return res.status(403).json({
        success: false,
        error: "This role cannot create lists",
      });
    }

    const { name } = req.body;

    if (!name || !name.trim()) {
      return res
        .status(400)
        .json({ success: false, error: "List name is required" });
    }

    const [result] = await db.query(
      "INSERT INTO lists (user_id, company_id, name, total, status) VALUES (?, ?, ?, ?, 'progress')",
      [req.user.id, req.user.company_id ?? null, name.trim(), 0],
    );

    res.json({
      success: true,
      list: {
        id: result.insertId,
        name: name.trim(),
        status: "progress",
        total: 0,
      },
    });
  } catch (error) {
    console.error("Error creating list:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update a list (Protected)
app.put("/api/lists/:id", authenticateToken, requireCompanyUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, entries, total, status } = req.body;

    if (isListReadOnly(req.user)) {
      return res.status(403).json({
        success: false,
        error: listReadOnlyError(req.user),
      });
    }

    // Verify ownership (management/superadmin can access lists in scope)
    let lists;
    if (isSuperadmin(req.user)) {
      lists = await findCompanyList(id, null);
    } else if (isManagement(req.user)) {
      lists = await findCompanyList(id, req.user.company_id);
    } else {
      lists = await findCompanyList(id, req.user.company_id, {
        ownerId: req.user.id,
      });
    }
    if (lists.length === 0)
      return res.status(404).json({ success: false, error: "List not found" });

    const nextStatus = status !== undefined ? parseListStatus(status) : null;
    if (status !== undefined && !nextStatus) {
      return res.status(400).json({ success: false, error: "Invalid status" });
    }
    const [statusRows] = await db.query("SELECT status FROM lists WHERE id = ?", [id]);
    const currentStatus = statusRows[0]?.status === "done" ? "done" : "progress";
    const contentChange = name !== undefined || total !== undefined || entries !== undefined;
    if (currentStatus === "done" && contentChange) {
      return res.status(403).json({
        success: false,
        error: "Completed lists are view only",
      });
    }

    const connection = await db.getConnection();
    await connection.beginTransaction();

    try {
      if (nextStatus) {
        await connection.query(
          "UPDATE lists SET status = ?, updated_at = NOW() WHERE id = ?",
          [nextStatus, id],
        );
      }

      // Update list name if provided
      if (name !== undefined) {
        await connection.query(
          "UPDATE lists SET name = ?, updated_at = NOW() WHERE id = ?",
          [name, id],
        );
      }

      // Update total if provided
      if (total !== undefined) {
        await connection.query(
          "UPDATE lists SET total = ?, updated_at = NOW() WHERE id = ?",
          [total, id],
        );
      }

      // If entries are provided, replace all entries
      if (entries !== undefined && Array.isArray(entries)) {
        // Get existing entry images to delete
        const [existingEntries] = await connection.query(
          "SELECT proof_image FROM entries WHERE list_id = ? AND proof_image IS NOT NULL",
          [id],
        );

        // Delete existing entries
        await connection.query("DELETE FROM entries WHERE list_id = ?", [id]);

        // Delete old image files that are not in the new entries
        const newImageUrls = new Set(
          entries.map((e) => e.Proof?.url).filter((url) => url),
        );

        for (const entry of existingEntries) {
          if (entry.proof_image && !newImageUrls.has(entry.proof_image)) {
            // Only delete if image is not in the new entries
            await deleteImage(entry.proof_image);
          }
        }

        // Insert new entries (ignore entry.id if present, as we're replacing all entries)
        if (entries.length > 0) {
          for (const [index, entry] of entries.entries()) {
            if (!entry.Date || !/^\d{4}-\d{2}-\d{2}$/.test(entry.Date)) {
              throw new Error(
                `Entry ${index + 1}: date is required (YYYY-MM-DD)`,
              );
            }
            if (!entry.Category || !String(entry.Category).trim()) {
              throw new Error(`Entry ${index + 1}: category is required`);
            }
            if (entry.Amount == null || Number.isNaN(Number(entry.Amount))) {
              throw new Error(`Entry ${index + 1}: amount is required`);
            }
          }

          const companyId = req.user.company_id ?? null;
          const values = entries.map((entry) => [
            id,
            companyId,
            entry.Date, // Date format: YYYY-MM-DD
            entry.Category,
            entry.Note || null,
            entry.Amount,
            entry.Proof?.url || null,
          ]);

          await connection.query(
            "INSERT INTO entries (list_id, company_id, date, category, note, amount, proof_image) VALUES ?",
            [values],
          );
        }
      }

      await connection.commit();
      res.json({ success: true, message: "List updated successfully" });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("Error updating list:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete a list (Protected)
app.delete("/api/lists/:id", authenticateToken, requireCompanyUser, async (req, res) => {
  try {
    const { id } = req.params;

    if (isListReadOnly(req.user)) {
      return res.status(403).json({
        success: false,
        error: listReadOnlyError(req.user),
      });
    }

    // Verify ownership (management/superadmin can delete lists in scope)
    let lists;
    if (isSuperadmin(req.user)) {
      lists = await findCompanyList(id, null);
    } else if (isManagement(req.user)) {
      lists = await findCompanyList(id, req.user.company_id);
    } else {
      lists = await findCompanyList(id, req.user.company_id, {
        ownerId: req.user.id,
      });
    }
    if (lists.length === 0)
      return res.status(404).json({ success: false, error: "List not found" });

    const [statusRows] = await db.query("SELECT status FROM lists WHERE id = ?", [id]);
    if (statusRows[0]?.status === "done") {
      return res.status(403).json({
        success: false,
        error: "Completed lists are view only",
      });
    }

    const connection = await db.getConnection();
    await connection.beginTransaction();

    try {
      // Get all entry images to delete
      const [entries] = await connection.query(
        "SELECT proof_image FROM entries WHERE list_id = ? AND proof_image IS NOT NULL",
        [id],
      );

      // Delete entries (cascade will handle this, but we need images first)
      await connection.query("DELETE FROM entries WHERE list_id = ?", [id]);

      // Delete list
      await connection.query("DELETE FROM lists WHERE id = ?", [id]);

      await connection.commit();

      // Delete image files (after transaction commit to ensure DB consistency)
      // Process deletions asynchronously to not block response
      setImmediate(async () => {
        for (const entry of entries) {
          if (entry.proof_image) {
            await deleteImage(entry.proof_image);
          }
        }
      });

      res.json({ success: true, message: "List deleted successfully" });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("Error deleting list:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});


// ---------- Superadmin: companies ----------
app.get(
  "/api/superadmin/companies",
  authenticateToken,
  requireSuperadmin,
  async (_req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT c.id, c.name, c.slug, c.purchasing_enabled, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM users u WHERE u.company_id = c.id) AS user_count,
                (SELECT COUNT(*) FROM categories cat WHERE cat.company_id = c.id) AS category_count
         FROM companies c
         ORDER BY c.created_at DESC`,
      );
      res.json({
        success: true,
        companies: rows.map((row) => ({
          id: row.id,
          name: row.name,
          slug: row.slug,
          purchasing_enabled: !!row.purchasing_enabled,
          userCount: Number(row.user_count) || 0,
          categoryCount: Number(row.category_count) || 0,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
      });
    } catch (error) {
      console.error("Error listing companies:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.post(
  "/api/superadmin/companies",
  authenticateToken,
  requireSuperadmin,
  async (req, res) => {
    try {
      const name = String(req.body.name || "").trim();
      let slug = String(req.body.slug || "").trim().toLowerCase();
      if (!name) {
        return res
          .status(400)
          .json({ success: false, error: "Company name is required" });
      }
      if (!slug) slug = slugify(name);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        return res.status(400).json({
          success: false,
          error: "Slug must be lowercase letters, numbers, and hyphens",
        });
      }

      const [dupes] = await db.query(
        "SELECT id FROM companies WHERE slug = ?",
        [slug],
      );
      if (dupes.length > 0) {
        return res
          .status(400)
          .json({ success: false, error: "Company slug already exists" });
      }

      const [result] = await db.query(
        "INSERT INTO companies (name, slug, purchasing_enabled) VALUES (?, ?, ?)",
        [name, slug, req.body.purchasing_enabled ? 1 : 0],
      );
      await seedCategoriesForCompany(db, result.insertId);

      const [rows] = await db.query(
        "SELECT id, name, slug, purchasing_enabled, created_at, updated_at FROM companies WHERE id = ?",
        [result.insertId],
      );
      res.json({
        success: true,
        company: {
          id: rows[0].id,
          name: rows[0].name,
          slug: rows[0].slug,
          purchasing_enabled: !!rows[0].purchasing_enabled,
          createdAt: rows[0].created_at,
          updatedAt: rows[0].updated_at,
        },
      });
    } catch (error) {
      console.error("Error creating company:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.get(
  "/api/superadmin/companies/:id",
  authenticateToken,
  requireSuperadmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const [rows] = await db.query(
        "SELECT id, name, slug, purchasing_enabled, created_at, updated_at FROM companies WHERE id = ?",
        [id],
      );
      if (rows.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Company not found" });
      }
      const [users] = await db.query(
        `SELECT id, email, name, role, purchasing_editor, created_at
         FROM users WHERE company_id = ?
         ORDER BY role ASC, email ASC`,
        [id],
      );
      res.json({
        success: true,
        company: {
          id: rows[0].id,
          name: rows[0].name,
          slug: rows[0].slug,
          purchasing_enabled: !!rows[0].purchasing_enabled,
          createdAt: rows[0].created_at,
          updatedAt: rows[0].updated_at,
          users: users.map((u) => ({
            id: u.id,
            email: u.email,
            name: u.name || "",
            role: u.role || "user",
            purchasing_editor: !!u.purchasing_editor,
            createdAt: u.created_at,
          })),
        },
      });
    } catch (error) {
      console.error("Error getting company:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.put(
  "/api/superadmin/companies/:id",
  authenticateToken,
  requireSuperadmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const nameRaw = req.body.name;
      const slugRaw = req.body.slug;
      const hasPurchasingFlag = Object.prototype.hasOwnProperty.call(
        req.body,
        "purchasing_enabled",
      );

      const [existing] = await db.query(
        "SELECT id, name, slug, purchasing_enabled FROM companies WHERE id = ?",
        [id],
      );
      if (existing.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Company not found" });
      }

      let name =
        nameRaw !== undefined
          ? String(nameRaw || "").trim()
          : existing[0].name;
      let slug =
        slugRaw !== undefined
          ? String(slugRaw || "").trim().toLowerCase()
          : existing[0].slug;

      if (!name) {
        return res
          .status(400)
          .json({ success: false, error: "Company name is required" });
      }
      if (!slug) slug = slugify(name);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        return res.status(400).json({
          success: false,
          error: "Slug must be lowercase letters, numbers, and hyphens",
        });
      }

      const [dupes] = await db.query(
        "SELECT id FROM companies WHERE slug = ? AND id <> ?",
        [slug, id],
      );
      if (dupes.length > 0) {
        return res
          .status(400)
          .json({ success: false, error: "Company slug already exists" });
      }

      const purchasing_enabled = hasPurchasingFlag
        ? req.body.purchasing_enabled
          ? 1
          : 0
        : existing[0].purchasing_enabled
          ? 1
          : 0;

      await db.query(
        "UPDATE companies SET name = ?, slug = ?, purchasing_enabled = ? WHERE id = ?",
        [name, slug, purchasing_enabled, id],
      );
      res.json({
        success: true,
        company: {
          id: Number(id),
          name,
          slug,
          purchasing_enabled: !!purchasing_enabled,
        },
      });
    } catch (error) {
      console.error("Error updating company:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.delete(
  "/api/superadmin/companies/:id",
  authenticateToken,
  requireSuperadmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const [existing] = await db.query(
        "SELECT id, slug FROM companies WHERE id = ?",
        [id],
      );
      if (existing.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Company not found" });
      }
      if (existing[0].slug === "whtb") {
        return res.status(400).json({
          success: false,
          error: "Cannot delete the default WHTB company",
        });
      }

      const [userCount] = await db.query(
        "SELECT COUNT(*) AS c FROM users WHERE company_id = ?",
        [id],
      );
      if (Number(userCount[0]?.c) > 0) {
        return res.status(400).json({
          success: false,
          error: "Company still has users; remove them first",
        });
      }

      await db.query("DELETE FROM categories WHERE company_id = ?", [id]);
      await db.query("DELETE FROM companies WHERE id = ?", [id]);
      res.json({ success: true, message: "Company deleted successfully" });
    } catch (error) {
      console.error("Error deleting company:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

app.post(
  "/api/superadmin/companies/:id/bootstrap",
  authenticateToken,
  requireSuperadmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const [companies] = await db.query(
        "SELECT id, name FROM companies WHERE id = ?",
        [id],
      );
      if (companies.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Company not found" });
      }

      const management = req.body.management || {};
      const finance = req.body.finance || {};
      const created = [];

      async function upsertRoleUser(payload, role) {
        const email = String(payload.email || "").trim();
        const password = String(payload.password || "");
        const name = String(payload.name || "").trim();
        if (!email || !password) {
          throw new Error(`${role} email and password are required`);
        }
        if (!/.+@.+\..+/.test(email)) {
          throw new Error(`${role} email must be valid`);
        }
        if (password.length < 6) {
          throw new Error(`${role} password must be at least 6 characters`);
        }

        const [existing] = await db.query(
          "SELECT id, company_id, role FROM users WHERE email = ?",
          [email],
        );
        const hashedPassword = await bcrypt.hash(password, 10);

        if (existing.length > 0) {
          if (
            existing[0].company_id &&
            Number(existing[0].company_id) !== Number(id)
          ) {
            throw new Error(
              `${email} already belongs to another company`,
            );
          }
          if (existing[0].role === "superadmin") {
            throw new Error(`${email} is a superadmin and cannot be reassigned`);
          }
          await db.query(
            `UPDATE users
             SET password = ?, name = ?, role = ?, company_id = ?
             WHERE id = ?`,
            [hashedPassword, name || role, role, id, existing[0].id],
          );
          created.push({
            id: existing[0].id,
            email,
            name: name || role,
            role,
            updated: true,
          });
          return;
        }

        const [result] = await db.query(
          `INSERT INTO users (email, password, name, role, company_id)
           VALUES (?, ?, ?, ?, ?)`,
          [email, hashedPassword, name || role, role, id],
        );
        created.push({
          id: result.insertId,
          email,
          name: name || role,
          role,
          updated: false,
        });
      }

      await upsertRoleUser(management, "management");
      await upsertRoleUser(finance, "finance");
      await seedCategoriesForCompany(db, Number(id));

      res.json({
        success: true,
        companyId: Number(id),
        users: created,
      });
    } catch (error) {
      console.error("Error bootstrapping company:", error);
      const status = /required|valid|another company|superadmin/i.test(
        error.message || "",
      )
        ? 400
        : 500;
      res.status(status).json({ success: false, error: error.message });
    }
  },
);

// Parse receipt via OCR.space and suggest form fields
app.post(
  "/api/parse-receipt",
  authenticateToken,
  requireCompanyUser,
  upload.single("image"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res
          .status(400)
          .json({ success: false, error: "No image file provided" });
      }
      if (!process.env.OCR_SPACE_API_KEY) {
        return res.status(503).json({
          success: false,
          error: "Receipt OCR is not configured",
        });
      }

      const { parseReceipt } = require("./utils/receiptOcr");
      const { categoryValue } = require("./database/categories");

      let categories = [];
      const companyId = isSuperadmin(req.user)
        ? Number(req.query.companyId || req.body?.companyId) || null
        : req.user.company_id;

      if (companyId) {
        const [rows] = await db.query(
          `SELECT name_id, name_zh FROM categories
           WHERE company_id = ?
           ORDER BY sort_order ASC, id ASC`,
          [companyId],
        );
        categories = rows.map((row) => ({
          name_id: row.name_id,
          name_zh: row.name_zh,
          value: categoryValue(row.name_id, row.name_zh),
        }));
      }

      const parsed = await parseReceipt(req.file.buffer, {
        filename: req.file.originalname || "receipt.jpg",
        categories,
      });

      res.json({
        success: true,
        fields: {
          date: parsed.date,
          amount: parsed.amount,
          currency: parsed.currency || "IDR",
          note: parsed.note || "",
          category: parsed.category || "",
        },
        confidence: parsed.confidence,
        rawText: parsed.text,
      });
    } catch (error) {
      console.error("Error parsing receipt:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Failed to parse receipt",
      });
    }
  },
);

// Upload image
app.post("/api/upload-image", authenticateToken, requireCompanyUser, upload.single("image"), async (req, res) => {
  try {
    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, error: "No image file provided" });
    }

    // Compress and save image
    const result = await compressAndSaveImage(
      req.file.buffer,
      req.file.originalname,
    );

    res.json({
      success: true,
      url: result.url,
      filename: result.filename,
      size: result.size,
    });
  } catch (error) {
    console.error("Error uploading image:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Find similar/exact reimbursement entries across the company in the last 30 days.
 * Used by the entry form to block exact duplicates and warn on same date+amount.
 */
app.post(
  "/api/entries/check-duplicate",
  authenticateToken,
  requireCompanyUser,
  async (req, res) => {
    try {
      const date = String(req.body?.date || "").trim();
      const category = String(req.body?.category || "").trim();
      const note = req.body?.note != null ? String(req.body.note) : "";
      const amount = Number(req.body?.amount);
      const excludeId = Number(req.body?.excludeId);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({
          success: false,
          error: "date is required (YYYY-MM-DD)",
        });
      }
      if (!Number.isFinite(amount)) {
        return res.status(400).json({
          success: false,
          error: "amount is required",
        });
      }

      const params = [date, amount];
      let companySql = "";
      if (!isSuperadmin(req.user)) {
        if (!req.user.company_id) {
          return res.status(403).json({
            success: false,
            error: "Company membership required",
          });
        }
        companySql = "AND COALESCE(e.company_id, l.company_id, u.company_id) = ?";
        params.push(req.user.company_id);
      }
      let excludeSql = "";
      if (Number.isFinite(excludeId) && excludeId > 0) {
        excludeSql = "AND e.id <> ?";
        params.push(excludeId);
      }

      const [rows] = await db.query(
        `SELECT e.id,
                e.list_id,
                l.name AS list_name,
                e.date,
                e.category,
                e.note,
                e.amount,
                u.name AS owner_name,
                u.email AS owner_email,
                (
                  SELECT COUNT(*)
                  FROM entries e2
                  WHERE e2.list_id = e.list_id
                    AND (
                      e2.date < e.date
                      OR (e2.date = e.date AND e2.id <= e.id)
                    )
                ) AS entry_number
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         WHERE e.date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
           AND e.date = ?
           AND ABS(e.amount - ?) < 0.005
           ${companySql}
           ${excludeSql}
         ORDER BY e.date DESC, e.id DESC
         LIMIT 50`,
        params,
      );

      const noteNorm = note.trim().toLowerCase();
      const categoryNorm = category.trim().toLowerCase();
      const matches = rows.map((row) => ({
        entryId: row.id,
        listId: row.list_id,
        listName: row.list_name || "",
        entryNumber: Number(row.entry_number) || 0,
        date:
          row.date instanceof Date
            ? row.date.toISOString().slice(0, 10)
            : String(row.date).slice(0, 10),
        category: row.category || "",
        note: row.note || "",
        amount: parseFloat(row.amount),
        ownerName: row.owner_name || "",
        ownerEmail: row.owner_email || "",
      }));

      const exact = matches.filter(
        (row) =>
          String(row.category || "").trim().toLowerCase() === categoryNorm &&
          String(row.note || "").trim().toLowerCase() === noteNorm,
      );
      const similar = matches.filter(
        (row) =>
          !(
            String(row.category || "").trim().toLowerCase() === categoryNorm &&
            String(row.note || "").trim().toLowerCase() === noteNorm
          ),
      );

      res.json({ success: true, exact, similar, windowDays: 30 });
    } catch (error) {
      console.error("Error checking duplicate entries:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

// Update an entry
app.put(
  "/api/entries/:id",
  authenticateToken,
  requireCompanyUser,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { Date: date, Category, Note, Amount, Proof } = req.body;

      if (isListReadOnly(req.user)) {
        return res.status(403).json({
          success: false,
          error: listReadOnlyError(req.user),
        });
      }

      const [rows] = await db.query(
        `SELECT e.id, e.list_id, e.proof_image, e.amount, l.user_id, u.company_id
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         WHERE e.id = ?`,
        [id],
      );

      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: "Entry not found" });
      }

      const entry = rows[0];
      if (
        !isSuperadmin(req.user) &&
        Number(entry.company_id) !== Number(req.user.company_id)
      ) {
        return res.status(404).json({ success: false, error: "Entry not found" });
      }
      if (
        !isSuperadmin(req.user) &&
        !isManagement(req.user) &&
        Number(entry.user_id) !== Number(req.user.id)
      ) {
        return res.status(403).json({ success: false, error: "Access denied" });
      }

      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({
          success: false,
          error: "date is required (YYYY-MM-DD)",
        });
      }
      if (!Category || !String(Category).trim()) {
        return res
          .status(400)
          .json({ success: false, error: "category is required" });
      }
      if (Amount == null || Number.isNaN(Number(Amount))) {
        return res
          .status(400)
          .json({ success: false, error: "amount is required" });
      }

      const nextAmount = Number(Amount);
      const nextProof =
        Proof && typeof Proof === "object" && Proof.url
          ? Proof.url
          : typeof Proof === "string"
            ? Proof
            : Proof === null
              ? null
              : entry.proof_image;

      await db.query(
        `UPDATE entries
         SET date = ?, category = ?, note = ?, amount = ?, proof_image = ?
         WHERE id = ?`,
        [
          date,
          String(Category).trim(),
          Note != null ? String(Note) : null,
          nextAmount,
          nextProof,
          id,
        ],
      );

      if (
        entry.proof_image &&
        nextProof &&
        entry.proof_image !== nextProof
      ) {
        await deleteImage(entry.proof_image);
      } else if (entry.proof_image && nextProof === null) {
        await deleteImage(entry.proof_image);
      }

      // Recalculate list total
      const [sumRows] = await db.query(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM entries WHERE list_id = ?",
        [entry.list_id],
      );
      const listTotal = parseFloat(sumRows[0].total) || 0;
      await db.query(
        "UPDATE lists SET total = ?, updated_at = NOW() WHERE id = ?",
        [listTotal, entry.list_id],
      );

      res.json({
        success: true,
        entry: {
          id: Number(id),
          Date: date,
          Category: String(Category).trim(),
          Note: Note != null ? String(Note) : "",
          Amount: nextAmount,
          Proof: nextProof ? { url: nextProof } : null,
        },
        listTotal,
      });
    } catch (error) {
      console.error("Error updating entry:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

// Delete an entry (helper endpoint)
app.delete(
  "/api/entries/:id",
  authenticateToken,
  requireCompanyUser,
  async (req, res) => {
    try {
      const { id } = req.params;

      const [entries] = await db.query(
        `SELECT e.id, e.proof_image, l.user_id, l.status, u.company_id
         FROM entries e
         INNER JOIN lists l ON l.id = e.list_id
         INNER JOIN users u ON u.id = l.user_id
         WHERE e.id = ?`,
        [id],
      );

      if (entries.length === 0) {
        return res.status(404).json({ success: false, error: "Entry not found" });
      }

      const entry = entries[0];
      if (
        !isSuperadmin(req.user) &&
        Number(entry.company_id) !== Number(req.user.company_id)
      ) {
        return res.status(404).json({ success: false, error: "Entry not found" });
      }
      if (
        !isSuperadmin(req.user) &&
        !isManagement(req.user) &&
        Number(entry.user_id) !== Number(req.user.id)
      ) {
        return res.status(403).json({ success: false, error: "Access denied" });
      }
      if (isListReadOnly(req.user)) {
        return res.status(403).json({
          success: false,
          error: listReadOnlyError(req.user),
        });
      }
      if (entry.status === "done") {
        return res.status(403).json({
          success: false,
          error: "Completed lists are view only",
        });
      }

      await db.query("DELETE FROM entries WHERE id = ?", [id]);

      if (entry.proof_image) {
        await deleteImage(entry.proof_image);
      }

      res.json({ success: true, message: "Entry deleted successfully" });
    } catch (error) {
      console.error("Error deleting entry:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

// Apply schema migrations + system user seeds on startup (idempotent)
async function setupDatabaseOnStartup() {
  try {
    const setup = require("./database/setup");
    const runSeed = !["0", "false", "no"].includes(
      String(process.env.RUN_SEEDS || "true").toLowerCase(),
    );
    await setup({ db, runSeed });
  } catch (error) {
    console.error("⚠️  Database setup failed:", error.message);
    console.error("   Run manually: npm run db:setup");
  }
}

// Start server
app.listen(PORT, async () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
  console.log(
    `Images served from: ${path.join(__dirname, "public", "images")}`,
  );
  await setupDatabaseOnStartup();
});
