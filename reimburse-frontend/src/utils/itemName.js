/**
 * Clean a newly typed purchase item name.
 * Catalog names stay untouched. Chinese characters stay as written.
 * Latin words keep an existing capital and otherwise take a leading capital.
 */

function collapseSpaces(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function capitalizeToken(token) {
  if (!token) return token;
  if (/[\u4e00-\u9fa5]/.test(token)) return token;
  if (/^[0-9]/.test(token)) return token;
  const first = token.charAt(0);
  if (first === first.toUpperCase() && first !== first.toLowerCase()) return token;
  return first.toUpperCase() + token.slice(1);
}

function capitalizeLatinWords(line) {
  return collapseSpaces(line)
    .split(" ")
    .map((word) =>
      word
        .split(/([-/])/)
        .map((part) => (part === "-" || part === "/" ? part : capitalizeToken(part)))
        .join(""),
    )
    .join(" ");
}

export function sanitizeItemName(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw
    .split(/\n+/)
    .map((line) => capitalizeLatinWords(line))
    .filter(Boolean)
    .join("\n");
}
