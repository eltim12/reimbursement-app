const LIVE_TTL_MS = 3000;
const liveCache = new Map();

function cacheKey(token) {
  return String(token || "");
}

function readCache(token) {
  const hit = liveCache.get(cacheKey(token));
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    liveCache.delete(cacheKey(token));
    return null;
  }
  return hit.value;
}

function writeCache(token, value) {
  liveCache.set(cacheKey(token), {
    value,
    expiresAt: Date.now() + LIVE_TTL_MS,
  });
}

async function overlayLivePlatformClaims(token, decoded, platformApiUrl) {
  const base = String(platformApiUrl || "").replace(/\/$/, "");
  if (!base || !token) return decoded;
  const cached = readCache(token);
  if (cached) return { ...decoded, ...cached };

  let response;
  try {
    response = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    const err = new Error("Platform session unavailable");
    err.status = 503;
    throw err;
  }
  const body = await response.json().catch(() => ({}));
  const user = body?.data?.user;
  if (!response.ok || !user) {
    const err = new Error("Invalid or expired token");
    err.status = 401;
    throw err;
  }
  const live = {
    plat: !!user.isPlatformAdmin,
    mods: Array.isArray(user.modules) ? user.modules : [],
    roles: user.roles && typeof user.roles === "object" ? user.roles : {},
    name: user.name || decoded.name,
    email: user.email || decoded.email,
  };
  writeCache(token, live);
  return { ...decoded, ...live };
}

function clearLivePlatformCache() {
  liveCache.clear();
}

module.exports = {
  overlayLivePlatformClaims,
  clearLivePlatformCache,
};
