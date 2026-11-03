/**
 * Reimbursement lists sit in normal document flow.
 * The browser window scrolls the page. A wide table may scroll sideways.
 */

export const listPageClass = "flex flex-col gap-3";

export const listSectionClass = "flex flex-col gap-3";

export const listScrollClass = "space-y-3";

export const listTableScrollClass = "overflow-x-auto";

const VERTICAL_SCROLL = new Set([
  "overflow-y-auto",
  "overflow-y-scroll",
  "overflow-auto",
]);

export function verticalScrollOwnerCount(classNames) {
  return classNames.filter((name) =>
    String(name)
      .split(/\s+/)
      .some((token) => VERTICAL_SCROLL.has(token)),
  ).length;
}

export function scrollListPageToTop() {
  window.scrollTo({ top: 0 });
}
