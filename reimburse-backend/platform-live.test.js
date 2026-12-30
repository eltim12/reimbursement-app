const assert = require("node:assert/strict");
const { describe, it, beforeEach } = require("node:test");
const {
  overlayLivePlatformClaims,
  clearLivePlatformCache,
} = require("./platform-live");

describe("overlayLivePlatformClaims", () => {
  beforeEach(() => {
    clearLivePlatformCache();
  });

  it("replaces stale JWT grants with the live platform modules and finance role", async () => {
    const original = global.fetch;
    global.fetch = async () => ({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          user: {
            email: "ada@whtb.test",
            name: "Ada",
            isPlatformAdmin: false,
            modules: ["hr"],
            roles: { hr: "ADMIN", finance: "requestor" },
          },
        },
      }),
    });
    try {
      const live = await overlayLivePlatformClaims(
        "stale-token",
        {
          email: "ada@whtb.test",
          mods: ["finance", "hr"],
          roles: { finance: "management", hr: "ADMIN" },
        },
        "http://platform.test",
      );
      assert.deepEqual(live.mods, ["hr"]);
      assert.equal(live.roles.finance, "requestor");
    } finally {
      global.fetch = original;
    }
  });
});
