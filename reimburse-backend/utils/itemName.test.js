const assert = require("node:assert/strict");
const { sanitizeItemName } = require("./itemName");

assert.equal(sanitizeItemName("  batu   gerinda poles bk 80 "), "Batu Gerinda Poles Bk 80");
assert.equal(sanitizeItemName("PAC"), "PAC");
assert.equal(sanitizeItemName("BK 80"), "BK 80");
assert.equal(sanitizeItemName("聚合氯化铝粉\npac powder"), "聚合氯化铝粉\nPac Powder");
assert.equal(sanitizeItemName(""), "");
console.log("item name sanitize ok");
