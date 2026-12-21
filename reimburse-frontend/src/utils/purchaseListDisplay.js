import { pickLocaleFromBilingual } from "./translator.js";

export function localizedPurchaseText(text, locale = "en") {
  if (!text || !String(text).trim()) return "";
  const picked = pickLocaleFromBilingual(text, locale);
  if (picked) return picked;
  const lines = String(text)
    .trim()
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (locale !== "zh" && lines.length >= 2) return lines[lines.length - 1];
  return lines[0] || String(text);
}

export function purchaseItemSummary(items, locale = "en") {
  const lines = Array.isArray(items) ? items : [];
  if (!lines.length) return { name: "—", spec: "", more: 0, count: 0 };
  const first = lines[0] || {};
  return {
    name: localizedPurchaseText(first.item_name, locale) || "—",
    spec: localizedPurchaseText(first.note, locale),
    more: Math.max(0, lines.length - 1),
    count: lines.length,
  };
}

export function purchaseListQuery(state) {
  const query = {};
  if (state.view === "all") query.view = "all";
  if (state.search) query.q = state.search;
  if (state.urgency) query.urgency = state.urgency;
  if (state.view === "all" && state.status) query.status = state.status;
  if (state.category) query.category = state.category;
  if (state.sort) query.sort = state.sort;
  if (state.page && Number(state.page) > 1) query.page = String(state.page);
  return query;
}
