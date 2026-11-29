const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseListPage,
  listSearchClause,
  listSortClause,
  parseListStatus,
  listStatusClause,
  parseOwnerId,
} = require("./list-page");

test("list paging stays off unless the client asks for a page", () => {
  const parsed = parseListPage({});
  assert.equal(parsed.paginate, false);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.pageSize, 20);
  assert.equal(parsed.offset, 0);
});

test("list paging clamps page size and keeps the requested page", () => {
  const parsed = parseListPage({ page: "3", pageSize: "500", q: "  kas  " });
  assert.equal(parsed.paginate, true);
  assert.equal(parsed.page, 3);
  assert.equal(parsed.pageSize, 100);
  assert.equal(parsed.offset, 200);
  assert.equal(parsed.q, "kas");
});

test("invalid page values fall back to the first page", () => {
  const parsed = parseListPage({ page: "0", pageSize: "-1" });
  assert.equal(parsed.page, 1);
  assert.equal(parsed.pageSize, 20);
});

test("search escapes LIKE wildcards and matches id, name, and owner", () => {
  const clause = listSearchClause("100%_a");
  assert.match(clause.sql, /l\.name LIKE/);
  assert.match(clause.sql, /CAST\(l\.id AS CHAR\)/);
  assert.match(clause.sql, /u\.email/);
  assert.deepEqual(clause.params, [
    "%100\\%\\_a%",
    "%100\\%\\_a%",
    "%100\\%\\_a%",
    "%100\\%\\_a%",
  ]);
  assert.equal(listSearchClause("  ").sql, "");
});

test("list sort accepts id, created date, and owner and rejects anything else", () => {
  assert.equal(listSortClause("id", "asc").sql, "ORDER BY l.id ASC");
  assert.match(listSortClause("createdAt", "desc").sql, /l\.created_at DESC, l\.id DESC/);
  assert.match(listSortClause("owner", "asc").sql, /u\.name/);
  assert.match(listSortClause("total", "desc").sql, /l\.total DESC/);
  assert.match(listSortClause("status", "asc").sql, /FIELD\(l\.status, 'progress', 'done'\) ASC/);
  assert.match(listSortClause("amount; drop", "asc").sql, /l\.created_at ASC/);
  assert.equal(listSortClause("createdAt", "sideways").dir, "desc");
});

test("owner filter only keeps a positive id", () => {
  assert.equal(parseOwnerId("12"), 12);
  assert.equal(parseOwnerId("0"), null);
  assert.equal(parseOwnerId("nope"), null);
  assert.equal(parseOwnerId(""), null);
});

test("list status only accepts progress and done", () => {
  assert.equal(parseListStatus("progress"), "progress");
  assert.equal(parseListStatus("done"), "done");
  assert.equal(parseListStatus("closed"), null);
  assert.equal(parseListStatus(""), null);
  assert.deepEqual(listStatusClause("done"), { sql: " AND l.status = ?", params: ["done"] });
  assert.deepEqual(listStatusClause("nope"), { sql: "", params: [] });
});
