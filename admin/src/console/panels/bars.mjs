/**
 * Two small drawings a calm page answers with (issue #1713; the WorkZeroTouchCalm and WorkOutcomesCalm cards): names with a bar and a
 * number, and a number by week as one line. PURE.
 *
 * THE NUMBER IS ALWAYS IN WORDS BESIDE ITS DRAWING, so a bar is hidden from a screen reader and a line says its values. What was
 * not counted is never drawn as a zero: a week with no value breaks the line, and one of fewer than `SPARK_LEAST` weeks is not drawn.
 */
import { html } from "../html.mjs";
import { svgNum } from "../kit.mjs";

/** The fewest weeks with a number that a line is drawn of: two say no more than their two numbers. */
export const SPARK_LEAST = 3;

/** Names with a bar each: `rows` of `{ href, name, small, share, value, tone }`, `share` 0 to 1 of the longest and `tone` of `ok`, `bad`, `you` or null. */
export function barList(rows, { label }) {
  const bar = (r) => html`<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/>${r.share === null ? null : html`<rect class="${r.tone ? `bz-f bz-f--${r.tone}` : "bz-f"}" width="${svgNum(Math.max(r.share, 0.012) * 100, 0, 100)}%" height="10" rx="5"/>`}</svg>`;
  return html`<ul class="bz bz--s" aria-label="${label}">${rows.map((r) => html`<li><a href="${r.href}"><span class="bz-n">${r.name}${r.small ? html`<small>${r.small}</small>` : null}</span>${bar(r)}<b>${r.value}</b></a></li>`)}</ul>`;
}

/** Whether `values` has the weeks a line is drawn of. */
export const sparkDrawn = (values) => values.filter((v) => Number.isFinite(v)).length >= SPARK_LEAST;

/**
 * One number by week, oldest first, as a line with its newest value marked: `{ href, title, values, now, before, says }`. `values` holds null for a
 * week that has none, `says` a week in words, and the line has no axis: its first and its last value are what it is about.
 */
export function sparkRow({ href, title, values, now, before, says }) {
  const known = values.filter((v) => Number.isFinite(v));
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const x = (i) => (values.length < 2 ? 96 : 2 + (i / (values.length - 1)) * 94);
  const y = (v) => (hi === lo ? 27 : 46 - ((v - lo) / (hi - lo)) * 38);
  const lines = values.slice(1).map((v, i) => (Number.isFinite(v) && Number.isFinite(values[i]) ? html`<line x1="${svgNum(x(i), 0, 100)}%" x2="${svgNum(x(i + 1), 0, 100)}%" y1="${svgNum(y(values[i]), 0, 52)}" y2="${svgNum(y(v), 0, 52)}"/>` : null));
  const last = values.findLastIndex((v) => Number.isFinite(v));
  const drawn = sparkDrawn(values) ? html`<svg height="52" width="100%" role="img" aria-label="${`${title}, by week: ${values.map((v, i) => (Number.isFinite(v) ? says(v, i) : "not known")).join(", ")}`}">${lines}<circle cx="${svgNum(x(last), 0, 100)}%" cy="${svgNum(y(values[last]), 0, 52)}" r="5"/></svg>` : html`<span class="muted">Not enough weeks yet</span>`;
  return html`<li><a href="${href}"><span class="spk__t">${title}</span>${drawn}<span class="spk__v"><b>${now}</b>${before ? html`<small>${before}</small>` : null}</span></a></li>`;
}
export const sparkList = (rows, { one = false } = {}) => html`<ul class="${one ? "spk spk--1" : "spk"}">${rows.map(sparkRow)}</ul>`;
