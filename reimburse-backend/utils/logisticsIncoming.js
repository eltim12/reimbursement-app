/**
 * Finance → logistics reads for linked barang masuk detail on a PO.
 */

function logisticsBase() {
  return String(process.env.LOGISTICS_API_URL || "").replace(/\/$/, "");
}

function secret() {
  return String(process.env.PLATFORM_INTERNAL_SECRET || "").trim();
}

async function logisticsFetch(path, options = {}) {
  const base = logisticsBase();
  const token = secret();
  if (!base || !token) {
    return { ok: false, status: 503, error: "Logistics API is not configured" };
  }
  try {
    const response = await fetch(`${base}${path}`, {
      ...options,
      headers: {
        ...(options.headers || {}),
        "x-platform-internal-secret": token,
      },
      signal: AbortSignal.timeout(10000),
    });
    return { ok: response.ok, status: response.status, response };
  } catch {
    return { ok: false, status: 502, error: "Logistics is unavailable" };
  }
}

async function fetchIncomingByPoCode(poCode) {
  const code = String(poCode || "").trim();
  if (!code) return { ok: true, documents: [] };
  const qs = new URLSearchParams({ poCode: code });
  const result = await logisticsFetch(`/api/internal/incoming?${qs}`);
  if (!result.ok) {
    if (result.error) return result;
    const payload = await result.response.json().catch(() => ({}));
    return {
      ok: false,
      status: result.status,
      error: payload.error || "Logistics documents were not found",
    };
  }
  const body = await result.response.json();
  return { ok: true, documents: body.documents || [] };
}

async function fetchIncomingDocument(docId) {
  const result = await logisticsFetch(`/api/internal/incoming/${encodeURIComponent(docId)}`);
  if (!result.ok) {
    if (result.error) return result;
    const payload = await result.response.json().catch(() => ({}));
    return {
      ok: false,
      status: result.status,
      error: payload.error || "Logistics document was not found",
    };
  }
  const body = await result.response.json();
  return { ok: true, document: body.document };
}

async function fetchIncomingFile(docId, storageKey) {
  const qs = new URLSearchParams({ documentId: String(docId) });
  const result = await logisticsFetch(
    `/api/internal/files/${encodeURIComponent(storageKey)}?${qs}`,
  );
  if (!result.ok) {
    if (result.error) return result;
    return {
      ok: false,
      status: result.status,
      error: "Logistics file was not found",
    };
  }
  const buffer = Buffer.from(await result.response.arrayBuffer());
  const mime =
    result.response.headers.get("content-type") || "application/octet-stream";
  return { ok: true, buffer, mime };
}

module.exports = {
  logisticsBase,
  fetchIncomingByPoCode,
  fetchIncomingDocument,
  fetchIncomingFile,
};
