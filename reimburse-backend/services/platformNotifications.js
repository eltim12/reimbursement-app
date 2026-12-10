/**
 * Publish Finance purchasing events to the central WHTB platform notification API.
 * Failures are logged and never block the purchasing request.
 */

function platformApiUrl() {
  return String(process.env.PLATFORM_API_URL || "http://127.0.0.1:3020").replace(
    /\/$/,
    "",
  );
}

function internalSecret() {
  return String(process.env.PLATFORM_INTERNAL_SECRET || "").trim();
}

async function postEvent(body) {
  const secret = internalSecret();
  const base = platformApiUrl();
  if (!secret || !base) {
    console.warn("[platform-notifications] missing PLATFORM_API_URL or secret");
    return { skipped: true };
  }
  try {
    const res = await fetch(`${base}/api/internal/notifications/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-platform-internal-secret": secret,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn(
        "[platform-notifications]",
        res.status,
        data?.error || res.statusText,
      );
      return { ok: false, status: res.status, data };
    }
    return { ok: true, data };
  } catch (error) {
    console.warn("[platform-notifications]", error?.message || error);
    return { ok: false, error: String(error?.message || error) };
  }
}

async function platformIdsForApprovers(db, companyId) {
  const [rows] = await db.query(
    `SELECT COALESCE(platform_user_id, auth_user_id) AS pid
     FROM users
     WHERE company_id = ?
       AND (
         role IN ('admin', 'finance', 'management', 'superadmin')
         OR purchasing_editor = 1
       )
       AND COALESCE(platform_user_id, auth_user_id) IS NOT NULL`,
    [companyId],
  );
  return [
    ...new Set(
      (rows || [])
        .map((r) => String(r.pid || "").trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

async function platformIdForUser(db, userId) {
  const [rows] = await db.query(
    `SELECT COALESCE(platform_user_id, auth_user_id) AS pid
     FROM users WHERE id = ? LIMIT 1`,
    [userId],
  );
  const pid = rows?.[0]?.pid;
  return pid ? String(pid).trim().toLowerCase() : null;
}

async function notifyPurchaseSubmitted(db, order) {
  if (!order?.id || !order.po_code) return;
  const recipients = await platformIdsForApprovers(db, order.company_id);
  if (!recipients.length) return;
  return postEvent({
    idempotencyKey: `finance:purchase:${order.id}:approval_needed:v1`,
    module: "finance",
    eventType: "approval_needed",
    companySlug: "whtb",
    entityType: "purchase_order",
    entityId: String(order.id),
    entityRef: order.po_code,
    deepLinkPath: `/purchasing/${order.id}`,
    requestStatus: "pending",
    recipientUserIds: recipients,
  });
}

async function notifyPurchaseDecision(db, order, eventType) {
  if (!order?.id || !order.po_code) return;
  if (eventType !== "approved" && eventType !== "rejected") return;
  const requestorPlatformId = await platformIdForUser(db, order.requestor_id);
  if (!requestorPlatformId) return;
  return postEvent({
    idempotencyKey: `finance:purchase:${order.id}:${eventType}:v1`,
    module: "finance",
    eventType,
    companySlug: "whtb",
    entityType: "purchase_order",
    entityId: String(order.id),
    entityRef: order.po_code,
    deepLinkPath: `/purchasing/${order.id}`,
    requestStatus: eventType,
    recipientUserIds: [requestorPlatformId],
  });
}

module.exports = {
  notifyPurchaseSubmitted,
  notifyPurchaseDecision,
  postEvent,
};
