const URGENCY_RANK = { high: 3, medium: 2, low: 1 };

function canDecidePurchase(user, isSuperadmin) {
  if (typeof isSuperadmin === "function" && isSuperadmin(user)) return true;
  return (
    user?.role === "admin" ||
    user?.role === "management" ||
    user?.role === "superadmin"
  );
}

function canReviewPurchase(user, order, isSuperadmin) {
  return canDecidePurchase(user, isSuperadmin) && order?.status === "pending";
}

/** Management can change any PO status and any PO data, regardless of the current status. */
function canOverridePurchaseLocks(user) {
  return user?.role === "management";
}

function urgencyRank(urgency) {
  return URGENCY_RANK[urgency] || 0;
}

function requestTime(order) {
  const raw = String(order?.request_date || "");
  const parsed = Date.parse(raw.replace(" ", "T"));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareId(a, b, dir) {
  return ((Number(a?.id) || 0) - (Number(b?.id) || 0)) * dir;
}

function sortPurchaseOrders(orders, sort, view) {
  const rows = [...(orders || [])];
  const mode = sort || (view === "review" ? "urgency" : "newest");
  rows.sort((a, b) => {
    if (mode === "urgency") {
      const rank = urgencyRank(b.urgency) - urgencyRank(a.urgency);
      if (rank) return rank;
      const time = requestTime(a) - requestTime(b);
      if (time) return time;
      return compareId(a, b, 1);
    }
    if (mode === "oldest") {
      const time = requestTime(a) - requestTime(b);
      if (time) return time;
      return compareId(a, b, 1);
    }
    const time = requestTime(b) - requestTime(a);
    if (time) return time;
    return compareId(a, b, -1);
  });
  return rows;
}

function matchesPurchaseSearch(order, search) {
  const q = String(search || "").trim().toLowerCase();
  if (!q) return true;
  const hay = [
    order?.po_code,
    order?.note,
    order?.requestor_name,
    order?.requestor_email,
    ...(order?.items || []).flatMap((item) => [item.item_name, item.note, item.supplier]),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return hay.includes(q);
}

function filterPurchaseOrders(orders, query, user, isSuperadmin) {
  const view = query.view === "review" ? "review" : "all";
  return (orders || []).filter((order) => {
    if (view === "review" && !canReviewPurchase(user, order, isSuperadmin)) return false;
    if (query.urgency && order.urgency !== query.urgency) return false;
    if (view !== "review" && query.status && order.status !== query.status) return false;
    if (query.category && order.category !== query.category) return false;
    if (query.requestorId && Number(order.requestor_id) !== Number(query.requestorId)) return false;
    const day = String(order.request_date || "").slice(0, 10);
    if (query.dateFrom && day && day < String(query.dateFrom).slice(0, 10)) return false;
    if (query.dateTo && day && day > String(query.dateTo).slice(0, 10)) return false;
    return matchesPurchaseSearch(order, query.search);
  });
}

function paginatePurchaseOrders(orders, page, pageSize) {
  const size = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const total = (orders || []).length;
  const pageCount = Math.max(1, Math.ceil(total / size) || 1);
  const current = Math.min(pageCount, Math.max(1, Number(page) || 1));
  const start = (current - 1) * size;
  return {
    page: current,
    pageSize: size,
    total,
    pageCount,
    orders: (orders || []).slice(start, start + size),
  };
}

function remainingItemCount(items) {
  return Math.max(0, (items || []).length - 1);
}

module.exports = {
  canDecidePurchase,
  canReviewPurchase,
  canOverridePurchaseLocks,
  urgencyRank,
  sortPurchaseOrders,
  matchesPurchaseSearch,
  filterPurchaseOrders,
  paginatePurchaseOrders,
  remainingItemCount,
};
