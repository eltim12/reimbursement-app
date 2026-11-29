const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseListPage(query = {}) {
  const page = parsePositiveInt(query.page, 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    parsePositiveInt(query.pageSize, DEFAULT_PAGE_SIZE),
  );
  const q = String(query.q ?? "").trim().slice(0, 200);
  const paginate = query.page != null || query.pageSize != null;
  return {
    page,
    pageSize,
    q,
    paginate,
    offset: (page - 1) * pageSize,
  };
}

const LIST_SORT_COLUMNS = {
  id: "l.id",
  createdAt: "l.created_at",
  owner: "COALESCE(NULLIF(u.name, ''), u.email, '')",
  total: "l.total",
  status: "FIELD(l.status, 'progress', 'done')",
};

const LIST_STATUSES = new Set(["progress", "done"]);

function listSortClause(sort, dir) {
  const key = Object.prototype.hasOwnProperty.call(LIST_SORT_COLUMNS, sort)
    ? sort
    : "createdAt";
  const direction = String(dir || "").toLowerCase() === "asc" ? "ASC" : "DESC";
  const tie = key === "id" ? "" : ", l.id DESC";
  return {
    key,
    dir: direction.toLowerCase(),
    sql: `ORDER BY ${LIST_SORT_COLUMNS[key]} ${direction}${tie}`,
  };
}

function parseListStatus(value) {
  const status = String(value ?? "").trim();
  return LIST_STATUSES.has(status) ? status : null;
}

function listStatusClause(status) {
  const parsed = parseListStatus(status);
  if (!parsed) return { sql: "", params: [] };
  return { sql: " AND l.status = ?", params: [parsed] };
}

function parseOwnerId(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function listSearchClause(q) {
  const term = String(q || "").trim();
  if (!term) return { sql: "", params: [] };
  const like = `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  return {
    sql: ` AND (l.name LIKE ? ESCAPE '\\\\' OR CAST(l.id AS CHAR) LIKE ? ESCAPE '\\\\' OR IFNULL(u.name, '') LIKE ? ESCAPE '\\\\' OR IFNULL(u.email, '') LIKE ? ESCAPE '\\\\')`,
    params: [like, like, like, like],
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parseListPage,
  listSearchClause,
  listSortClause,
  parseListStatus,
  listStatusClause,
  parseOwnerId,
};
