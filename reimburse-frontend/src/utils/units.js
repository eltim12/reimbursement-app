/**
 * Common purchasing units (office + production / warehouse).
 * value is stored in DB; labels follow UI locale.
 */
export const PURCHASING_UNITS = [
  { value: "pcs", id: "pcs / buah", zh: "个" },
  { value: "set", id: "set", zh: "套" },
  { value: "pair", id: "pasang", zh: "双" },
  { value: "dozen", id: "lusin", zh: "打" },
  { value: "pack", id: "pak", zh: "包" },
  { value: "box", id: "kotak", zh: "盒" },
  { value: "carton", id: "karton", zh: "纸箱" },
  { value: "bag", id: "kantong / karung", zh: "袋" },
  { value: "bottle", id: "botol", zh: "瓶" },
  { value: "can", id: "kaleng", zh: "罐" },
  { value: "drum", id: "drum", zh: "桶" },
  { value: "roll", id: "gulungan", zh: "卷" },
  { value: "sheet", id: "lembar", zh: "张" },
  { value: "ream", id: "rim", zh: "令" },
  { value: "unit", id: "unit", zh: "台" },
  { value: "kg", id: "kg", zh: "公斤" },
  { value: "g", id: "gram", zh: "克" },
  { value: "ton", id: "ton", zh: "吨" },
  { value: "L", id: "liter", zh: "升" },
  { value: "ml", id: "ml", zh: "毫升" },
  { value: "m", id: "meter", zh: "米" },
  { value: "cm", id: "cm", zh: "厘米" },
  { value: "mm", id: "mm", zh: "毫米" },
  { value: "m2", id: "m²", zh: "平方米" },
  { value: "m3", id: "m³", zh: "立方米" },
];

/** Old PO values stored a purchasing code. Warehouse units use the Indonesian name. */
export const LEGACY_UNIT_NAMES = {
  pair: "pasang",
  dozen: "lusin",
  pack: "pak",
  box: "kotak",
  carton: "karton",
  bag: "kantong",
  bottle: "botol",
  can: "kaleng",
  roll: "gulungan",
  sheet: "lembar",
  ream: "rim",
  g: "gram",
  m: "meter",
};

export function resolveWarehouseUnit(value, units = []) {
  const raw = String(value || "").trim();
  if (!raw || !units.length) return null;
  const lower = raw.toLowerCase();
  const aliased = LEGACY_UNIT_NAMES[lower] || lower;
  return (
    units.find((unit) => unit.id === raw) ||
    units.find(
      (unit) =>
        String(unit.name || "").toLowerCase() === lower ||
        (unit.nameZh && unit.nameZh === raw),
    ) ||
    units.find((unit) => String(unit.name || "").toLowerCase() === aliased) ||
    null
  );
}

export function warehouseUnitItems(units, locale = "en") {
  return units.map((unit) => ({
    value: unit.id,
    label: locale === "zh" ? unit.nameZh || unit.name : unit.name,
  }));
}

export function warehouseUnitLabel(value, units, locale = "en") {
  const row = resolveWarehouseUnit(value, units);
  if (!row) return getUnitLabel(value, locale);
  return locale === "zh" ? row.nameZh || row.name : row.name;
}

export function getUnitLabel(unit, locale = "en") {
  if (!unit) return "";
  const match = PURCHASING_UNITS.find((u) => u.value === unit);
  if (!match) return unit;
  return locale === "zh" ? match.zh : match.id;
}

export function purchasingUnitItems(locale = "en") {
  return PURCHASING_UNITS.map((u) => ({
    value: u.value,
    label: locale === "zh" ? `${u.zh} (${u.value})` : `${u.id} (${u.value})`,
    id: u.id,
    zh: u.zh,
  }));
}

/**
 * Map a warehouse unit name (Indonesian or Chinese) onto a purchasing unit value.
 * Falls back to the warehouse name so nothing is silently replaced.
 */
export function matchPurchasingUnit(...names) {
  const wanted = names
    .map((name) => String(name || "").trim().toLowerCase())
    .filter(Boolean);
  for (const name of wanted) {
    const match = PURCHASING_UNITS.find(
      (u) =>
        u.value.toLowerCase() === name ||
        u.zh === name ||
        u.id
          .toLowerCase()
          .split("/")
          .some((part) => part.trim() === name),
    );
    if (match) return match.value;
  }
  return String(names.find((name) => String(name || "").trim()) || "pcs").trim();
}
