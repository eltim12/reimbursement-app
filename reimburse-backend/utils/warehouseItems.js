/**
 * Warehouse (stock-management-app) item catalog for the purchase request form.
 * Read only. Never throws: returns { ok:false } on misconfig or network failure.
 */

function warehouseBase() {
  return String(process.env.WAREHOUSE_API_URL || "http://127.0.0.1:3040").replace(/\/$/, "");
}

function warehouseSecret() {
  return String(process.env.PLATFORM_INTERNAL_SECRET || "").trim();
}

/** Stock against the minimum, using the same rule as the warehouse dashboard. */
function stockLevel(stock, minStock) {
  const onHand = Number(stock) || 0;
  const min = Number(minStock) || 0;
  if (onHand <= min) return "low";
  if (min > 0 && onHand < min * 2) return "near";
  return "ok";
}

async function listWarehouseUnits() {
  const secret = warehouseSecret();
  if (!secret) return { ok: false, units: [] };
  try {
    const response = await fetch(`${warehouseBase()}/api/internal/units`, {
      headers: { "x-platform-internal-secret": secret },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return { ok: false, units: [] };
    const rows = await response.json();
    if (!Array.isArray(rows)) return { ok: false, units: [] };
    return {
      ok: true,
      units: rows.map((row) => ({
        id: String(row.id || ""),
        name: String(row.name || ""),
        nameZh: String(row.nameZh || ""),
      })).filter((row) => row.id && row.name),
    };
  } catch {
    return { ok: false, units: [] };
  }
}

async function lookupWarehouseItemBySku(sku) {
  const wanted = String(sku || "").trim();
  if (!wanted) return { ok: false, item: null };
  const catalog = await searchWarehouseCatalog("", { sku: wanted, limit: 1 });
  if (!catalog.ok) return { ok: false, item: null };
  const item = catalog.items.find((row) => row.sku === wanted) || null;
  return { ok: true, item };
}

async function warehouseProposalRequest(path, { method = "GET", body } = {}) {
  const secret = warehouseSecret();
  if (!secret) return { ok: false, proposal: null };
  try {
    const response = await fetch(`${warehouseBase()}${path}`, {
      method,
      headers: {
        "x-platform-internal-secret": secret,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { ok: false, proposal: null };
    const proposal = await response.json();
    return { ok: true, proposal };
  } catch {
    return { ok: false, proposal: null };
  }
}

async function searchWarehouseCatalog(search = "", options = {}) {
  const secret = warehouseSecret();
  if (!secret) return { ok: false, items: [] };
  try {
    const params = new URLSearchParams();
    if (String(search || "").trim()) params.set("search", String(search).trim());
    if (options.sku) params.set("sku", String(options.sku).trim());
    params.set("limit", String(options.limit || 40));
    const response = await fetch(`${warehouseBase()}/api/internal/items-catalog?${params}`, {
      headers: { "x-platform-internal-secret": secret },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return { ok: false, items: [] };
    const rows = await response.json();
    if (!Array.isArray(rows)) return { ok: false, items: [] };
    return {
      ok: true,
      items: rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name_id: row.nameId || "",
        name_zh: row.nameZh || "",
        description: row.description || "",
        description_zh: row.descriptionZh || "",
        photo_url: row.photoUrl || null,
        brand: row.brand || "",
        unit: row.unit?.name || "",
        unit_id: row.unit?.id || "",
        unit_zh: row.unit?.nameZh || "",
        stock: Number(row.stock) || 0,
        min_stock: Number(row.minStock) || 0,
        stock_level: stockLevel(row.stock, row.minStock),
      })),
    };
  } catch {
    return { ok: false, items: [] };
  }
}

/** Only warehouse upload paths are fetched, so this cannot be pointed at other hosts. */
function isWarehouseUploadPath(value) {
  return /^\/api\/uploads\/[A-Za-z0-9._-]+$/.test(String(value || ""));
}

async function fetchWarehousePhoto(photoPath) {
  if (!isWarehouseUploadPath(photoPath)) return null;
  try {
    const response = await fetch(`${warehouseBase()}${photoPath}`, {
      headers: { "x-platform-internal-secret": warehouseSecret() },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  } catch {
    return null;
  }
}

module.exports = {
  stockLevel,
  searchWarehouseCatalog,
  lookupWarehouseItemBySku,
  warehouseProposalRequest,
  listWarehouseUnits,
  isWarehouseUploadPath,
  fetchWarehousePhoto,
};
