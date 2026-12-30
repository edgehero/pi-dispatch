/**
 * Tasks as bars in time, a row each by its title (issue #1720, the WorkTimelineCalm card): the chart of Projects > Timeline and of a
 * central list under its The rest of it. Every position is an SVG attribute in percent, so the drawing takes the width it gets with no
 * script and no style attribute (the console's CSP), and every number goes through `svgNum`.
 *
 * A BAR is solid until today and dashed after it. Its kind is what it waits for: a person (`you`), nothing (`work`), another task (`hold`,
 * which says which one), or its turn (`plan`; `guess` where it has no forecast and its days are pi-dispatch's estimate). A dark edge is on
 * the way to a goal. A goal is a diamond at its day, or at each day its projects say.
 *
 * WHERE ITS WORDS STAND. Behind the bar, or before it where the room is there. SVG text does not wrap and no word is cut, so words that
 * fit at neither side stand under the task's title, where they wrap: on a phone alone where a computer has the room, else on both.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";

const DAY_MS = 86_400_000;
/** The narrowest the drawing gets on a phone and beside its titles, in px, and how wide a character of its words is read at. */
const PHONE_PX = 250;
const WIDE_PX = 440;
const CHAR_PX = 7;
const GAP_PX = 9;
/** A diamond is 16 px wide around its day, so a goal's words start further from it. */
const GOAL_GAP_PX = 14;
/** The most weeks the line over the chart names. */
const WEEKS_NAMED = 8;

/** The kinds of bar in the key's order, with their words. */
export const BAR_KINDS = Object.freeze({ you: "needs you", work: "at work", hold: "waits for another", plan: "planned", guess: "an estimate, no forecast yet", goal: "on the way to a goal" });

/** Which side of a bar from `a` to `b` (percent) has room for `words` in a drawing `px` wide: "end", "start", or null. */
export function sideFor(words, a, b, px) {
  const need = words.length * CHAR_PX + GAP_PX;
  return ((100 - b) / 100) * px >= need ? "end" : (a / 100) * px >= need ? "start" : null;
}

const pct = (v) => `${ui.svgNum(v, 0, 100, 2)}%`;

/**
 * The chart of `groups` over the weeks `win` (`{ from, to }`, epoch ms) at `now`. A group is `{ head, rows, goals }`, `head` drawn over its
 * rows; a row `{ title, href, kind, goal, start, end, words, say }`, `say` what a screen reader hears of its bar; a goal
 * `{ title, href, at, words, done }`, `at` its days in epoch ms, `late` one that ends after its day, `done` one that is completed or proven: a check at the day of it.
 *
 * WHOSE GOAL (issue #1723). A row's `says` stands behind its bar in the place of its words while a person points at it, and `point(row)` gives
 * the classes by which the rest steps back (`HOVER_CSS`, goals-css.mjs); a chart without either has neither. What finds no room at either side
 * stands over the bar, which then steps back too. No script, and nothing of it on a phone or without a mouse: the task's page names its goal.
 */
export function barsHtml({ groups, win, now, day, point = null }) {
  const x = (ms) => Math.min(100, Math.max(0, ((ms - win.from) / (win.to - win.from)) * 100));
  const weeks = Math.round((win.to - win.from) / (7 * DAY_MS));
  const step = Math.max(1, Math.ceil(weeks / WEEKS_NAMED));
  const at = (i) => (i / weeks) * 100;
  const today = x(now);
  const text = (side, a, b, words, cls, gap) => html`<text class="${cls}" x="${pct(side === "end" ? b : a)}" dx="${String(side === "end" ? gap : -gap)}" y="17"${side === "start" ? html` text-anchor="end"` : null}>${words}</text>`;
  const placed = (words, a, b, cls, gap = GAP_PX) => {
    if (words === null) return { drawn: null, under: null };
    const phone = sideFor(words, a, b, PHONE_PX);
    if (phone !== null) return { drawn: text(phone, a, b, words, cls, gap), under: null };
    const wide = sideFor(words, a, b, WIDE_PX);
    return wide === null ? { drawn: null, under: html`<small>${words}</small>` } : { drawn: text(wide, a, b, words, `${cls} tl9-wide`, gap), under: html`<small class="tl9-phone">${words}</small>` };
  };
  const stays = (r) => (point === null ? null : html` class="${point(r).stays}"`);
  const over = (r) => (point === null || point(r).over === null ? null : html` class="${point(r).over}"`);
  const row = (r) => {
    const [a, b] = [x(r.start), Math.max(x(r.start) + 0.6, x(r.end))];
    const worked = (r.kind === "you" || r.kind === "work") && a < today;
    const edge = r.goal ? " tl9-b--g" : "";
    const from = worked ? Math.min(today, b) : a;
    const solid = worked ? html`<rect class="${`tl9-b tl9-b--${r.kind}${edge}`}" x="${pct(a)}" y="5" width="${pct(from - a)}" height="16" rx="5"/>` : null;
    const rest = b - from > 0.05 ? html`<rect class="${`tl9-b tl9-b--to${r.kind === "guess" ? "" : ` tl9-b--${r.kind}t`}${edge}`}" x="${pct(from)}" y="5" width="${pct(b - from)}" height="16" rx="5"/>` : null;
    const { drawn, under } = placed(r.words, a, b, `tl9-t tl9-w${r.kind === "you" ? " tl9-t--you" : ""}`);
    const side = typeof r.says === "string" ? sideFor(r.says, a, b, WIDE_PX) : null;
    const says = typeof r.says !== "string" ? null : side === null ? html`<text class="tl9-t tl9-f tl9-f--over" x="0" y="17">${r.says}</text>` : text(side, a, b, r.says, "tl9-t tl9-f", GAP_PX);
    return html`<li${stays(r)}><a${over(r)} href="${r.href}"><span>${r.title}${under}</span><svg height="26" width="100%" role="img" aria-label="${r.say}">${solid}${rest}${drawn}${says}</svg></a></li>`;
  };
  const goal = (g) => {
    const days = g.at.map(x);
    const { drawn, under } = placed(g.words, days[0], days.at(-1), "tl9-t", GOAL_GAP_PX);
    const mark = g.done ? html`<circle class="tl9-ok" cy="13" r="8"/><path class="tl9-okp" d="M-3.6 13.2l2.4 2.5 4.8-5.2"/>` : html`<path d="M0 5l8 8-8 8-8-8z"/>`;
    return html`<li class="${`tl9-goal${g.late ? " tl9-goal--late" : ""}${point === null ? "" : ` ${point(g).stays}`}`}"><a${over(g)} href="${g.href}"><span>${g.title}${under}</span><svg height="26" width="100%" role="img" aria-label="${`${g.title}: ${g.words}`}">${days.map((d) => html`<svg x="${pct(d)}" overflow="visible">${mark}</svg>`)}${drawn}</svg></a></li>`;
  };
  const lines = Array.from({ length: weeks }, (_, i) => html`<line x1="${pct(at(i))}" x2="${pct(at(i))}" y1="0" y2="100%"/>`);
  const names = Array.from({ length: Math.ceil(weeks / step) }, (_, i) => html`<text x="${pct(at(i * step))}" y="13">${day(win.from + i * step * 7 * DAY_MS)}</text>`);
  const now_ = now >= win.from && now < win.to ? html`<line class="tl9-now" x1="${pct(today)}" x2="${pct(today)}" y1="0" y2="100%"/>` : null;
  return html`<div class="${point === null ? "tl9" : "tl9 gof"}"><svg class="tl9-x" height="18" aria-hidden="true">${names}</svg><div class="tl9-in"><svg class="tl9-grid" aria-hidden="true">${lines}${now_}</svg>${groups.map((g) => html`<section class="tl9-p">${g.head}<ul>${(g.goals ?? []).map(goal)}${(g.rows ?? []).map(row)}</ul></section>`)}</div></div>`;
}

/** The key under the chart: the kinds of bar it draws, `you` in the reader's words. */
export function barsKey(rows, { operator }) {
  const has = new Set(rows.flatMap((r) => [r.kind, ...(r.goal ? ["goal"] : [])]));
  return html`<p class="sl-k">${Object.entries(BAR_KINDS).filter(([k]) => has.has(k)).map(([k, words]) => html`<span><i class="${`tl9-k tl9-k--${k}`}"></i>${k === "you" && !operator ? "needs a person" : words}</span>`)}</p>`;
}
