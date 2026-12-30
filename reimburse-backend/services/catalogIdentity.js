const {
  lookupWarehouseItemBySku,
  warehouseProposalRequest,
} = require("../utils/warehouseItems");
const { sanitizeItemName } = require("../utils/itemName");

function officialName(item) {
  const id = String(item.name_id || "").trim();
  const zh = String(item.name_zh || "").trim();
  if (id && zh && id.toLowerCase() !== zh.toLowerCase()) return `${zh}\n${id}`;
  return id || zh;
}

function proposalPayload(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const proposed_name = String(src.proposed_name || src.proposedName || "").trim();
  const requested_unit = String(src.requested_unit || src.requestedUnit || raw.unit || "").trim();
  const specification = String(src.specification || "").trim();
  if (!proposed_name && !specification) return null;
  return {
    id: String(src.id || raw.proposal_id || "").trim() || null,
    proposed_name,
    requested_unit,
    specification,
    note: String(src.note || raw.note || "").trim(),
    photo_url: src.photo_url || raw.picture || null,
  };
}

function isNonStock(item) {
  const fulfillment = String(item.fulfillment_type || item.fulfillment || "inventory");
  return fulfillment === "service" || fulfillment === "direct_use";
}

/**
 * Catalog-linked lines take official names, SKU, and unit from Gudang.
 * A client-supplied name cannot override a verified catalog identity.
 */
async function applyCatalogIdentity(items, { existingItems = [], allowLegacy = false } = {}) {
  const next = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = { ...items[i] };
    const prev = existingItems.find((row) => Number(row.id) === Number(item.id));
    const sku = String(item.stock_sku || "").trim();
    const proposal = proposalPayload(item.proposal || item);
    const fulfillment = String(item.fulfillment_type || prev?.fulfillment_type || "inventory");
    item.fulfillment_type = fulfillment;

    if (isNonStock({ fulfillment_type: fulfillment })) {
      item.catalog_status = fulfillment;
      item.catalog_item_id = null;
      next.push(item);
      continue;
    }

    if (sku) {
      const found = await lookupWarehouseItemBySku(sku);
      if (!found.ok) {
        return { error: `Item #${i + 1}: warehouse catalog is unavailable`, status: 503 };
      }
      if (!found.item) {
        return { error: `Item #${i + 1}: catalog SKU was not found`, status: 400 };
      }
      item.stock_sku = found.item.sku;
      item.catalog_item_id = found.item.id;
      item.item_name = officialName(found.item);
      item.unit = found.item.unit_id || found.item.unit || item.unit;
      item.official_name_id = found.item.name_id;
      item.official_name_zh = found.item.name_zh;
      item.catalog_status = "linked";
      item.proposal_id = null;
      next.push(item);
      continue;
    }

    if (proposal && proposal.proposed_name && proposal.requested_unit) {
      item.stock_sku = null;
      item.catalog_item_id = null;
      item.catalog_status = "proposed";
      item.item_name = sanitizeItemName(proposal.proposed_name);
      item.unit = proposal.requested_unit;
      item.proposal = {
        ...proposal,
        specification: proposal.specification || String(item.note || "").trim(),
      };
      next.push(item);
      continue;
    }

    if (!String(item.item_name || "").trim()) {
      return { error: `Item #${i + 1}: name is required`, status: 400 };
    }

    item.item_name = sanitizeItemName(item.item_name);
    item.stock_sku = null;
    item.catalog_item_id = null;
    item.catalog_status =
      allowLegacy && prev && (!prev.catalog_status || prev.catalog_status === "legacy")
        ? prev.catalog_status || "legacy"
        : "legacy";
    item.proposal_id = null;
    item.official_name_id = null;
    item.official_name_zh = null;
    next.push(item);
  }
  return { items: next };
}

async function saveLineProposal({
  companyId,
  orderId,
  poCode,
  line,
  requesterName,
  requesterEmail,
}) {
  if (line.catalog_status !== "proposed" || !line.proposal) return { ok: true, proposal: null };
  const result = await warehouseProposalRequest("/api/internal/item-proposals", {
    method: "POST",
    body: {
      id: line.proposal.id || line.proposal_id || undefined,
      companyId: String(companyId),
      financeOrderId: String(orderId),
      financeLineId: String(line.id),
      poCode: poCode || null,
      proposedName: line.proposal.proposed_name,
      requestedUnit: line.proposal.requested_unit,
      specification: line.proposal.specification || line.note || "",
      note: line.proposal.note || null,
      photoUrl: line.proposal.photo_url || line.picture || null,
      requesterName,
      requesterEmail,
    },
  });
  if (!result.ok || !result.proposal?.id) {
    return { ok: false, error: "Could not save the item proposal" };
  }
  return { ok: true, proposal: result.proposal };
}

async function refreshResolvedProposal(item, companyId) {
  if (!item?.proposal_id) return item;
  const result = await warehouseProposalRequest(`/api/internal/item-proposals/${encodeURIComponent(item.proposal_id)}`);
  if (!result.ok || !result.proposal) return item;
  const proposal = result.proposal;
  if (proposal.companyId && String(proposal.companyId) !== String(companyId)) return item;
  if ((proposal.status === "linked" || proposal.status === "created") && proposal.resolvedSku) {
    const found = await lookupWarehouseItemBySku(proposal.resolvedSku);
    if (found.ok && found.item) {
      return {
        ...item,
        stock_sku: found.item.sku,
        catalog_item_id: found.item.id,
        catalog_status: "linked",
        official_name_id: found.item.name_id,
        official_name_zh: found.item.name_zh,
      };
    }
  }
  return {
    ...item,
    catalog_status: proposal.status === "needs_info" ? "needs_info" : item.catalog_status || "proposed",
    proposal,
  };
}

module.exports = {
  officialName,
  applyCatalogIdentity,
  saveLineProposal,
  refreshResolvedProposal,
};
