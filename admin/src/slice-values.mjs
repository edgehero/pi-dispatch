/**
 * One value out of a payload a page is handed, or a safe stand-in: a number, a whole number, a count, a word. Shared by
 * the slices a page reads (`spend-slices.mjs`, `capacity-chart.mjs`, `graph-slice.mjs`). Pure: it loads nothing.
 */
export function finOr(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

export function intOr(v, fallback) {
  return Number.isInteger(v) ? v : fallback;
}

export function posInt(v) {
  return Number.isInteger(v) && v > 0 ? v : 0;
}

export function strOr(v, fallback) {
  return typeof v === "string" && v !== "" ? v : fallback;
}

export function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
