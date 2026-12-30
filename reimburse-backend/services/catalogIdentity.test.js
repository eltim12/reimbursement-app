const assert = require("node:assert/strict");
const { officialName } = require("./catalogIdentity");

assert.equal(officialName({ name_id: "PAC", name_zh: "聚合氯化铝粉" }), "聚合氯化铝粉\nPAC");
assert.equal(officialName({ name_id: "Batu gerinda poles BK 80", name_zh: "BK 80 抛光磨石" }), "BK 80 抛光磨石\nBatu gerinda poles BK 80");
console.log("catalog identity helpers ok");
