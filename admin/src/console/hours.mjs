/**
 * Home > Timeline's chart (issue #1721, the WorkRunTimelineCalm card): what ran, what runs and what is next, a line for each run with its
 * task's title on it. PURE: `hoursModel` turns the snapshot's parts and an instant into lines and positions, `hoursHtml` draws them as the
 * card does. What an item is, and what is left out of a window, is `timeline.mjs`'s `collect`, so this chart, Home's summary and the browser
 * of the whole history never disagree about a run. Only the labels and the packing are this module's: that module names a bar by its run's
 * id, and a person asks for the work.
 *
 * POSITIONS ARE SVG PERCENTAGES, as there: the CSP forbids `style=`. A title is judged against the narrowest chart a wide page has
 * (`TRACK_PX`) and, for a phone, against `PHONE_PX`: one that has no room on a phone is hidden there (`hrl-far`), never cut off at an edge.
 *
 * LINES: a job in line, one at work and one that waits for a person always say their title, and take a line of their own for it; a finished
 * run says it where there is room. A row draws as many lines as leaves the page its length (`lanesOf`), what a person acts on first, and counts
 * the rest; `every` gives each run a line, at most `HOURS_EVERY_MAX`. Past `HOURS_ROWS_MAX` rows the others are counted.
 *
 * REVIEWS (issue #1884) are laid on their own, on the last line or two of their project, so a busy project never drops them first and their
 * place says what they are to a person who does not see their colour.
 */
import { html } from "./html.mjs";
import { ptag, svgNum } from "./kit.mjs";
import { TIMELINE_KINDS, TIMELINE_ZOOMS, collect, groupRows, sansPx } from "./timeline.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How long the chart may show: the timeline's three, and seven days with the days ahead in the same measure (now at two thirds). */
export const HOURS_ZOOMS = Object.freeze({ ...TIMELINE_ZOOMS, "7d": Object.freeze({ pastMs: 7 * DAY, futureMs: 3.5 * DAY, tickMs: DAY }) });
/** What each is called on its button. */
export const HOURS_ZOOM_WORDS = Object.freeze({ "1h": "1h", "3h": "3h", "24h": "24h", "7d": "7 days" });
export const HOURS_ROWS_MAX = 8;
export const HOURS_EVERY_MAX = 25;
/** How many lines a row may have: four where a few projects ran, two where many did. */
export const lanesOf = (rows) => (rows <= 4 ? 4 : rows <= 6 ? 3 : 2);
/** And how many of its reviews, under those: two, or one where many projects ran. */
export const reviewLanesOf = (rows) => (rows <= 6 ? 2 : 1);

const TRACK_PX = 596;
const PHONE_PX = 300;
/** `sansPx` is the width at 12 px; the chart's titles are 13 px, and 12 on a phone. */
const TITLE_SCALE = 13 / 12;
const TITLE_MAX = 34;
const TITLE_DX = 8;
const BAR_DX = 10;
const BAR_MIN_PCT = 1.2;
const LEAD_PCT = 0.4;
const GAP_PCT = 0.8;
const RANK = Object.freeze(Object.fromEntries(TIMELINE_KINDS.map((kind, i) => [kind, i])));
/** The kinds whose title is worth a line of its own. */
const NAMED = new Set(["run", "parked", "wait", "held"]);

const pc = (v) => svgNum(v, 0, 100, 2);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const cut = (s, max) => { const cps = Array.from(s); return cps.length <= max ? s : `${cps.slice(0, max - 1).join("").trimEnd()}…`; };
const titlePct = (text) => ((sansPx(text) * TITLE_SCALE) / TRACK_PX) * 100;
const phonePct = (text) => (sansPx(text) / PHONE_PX) * 100;
const byStart = (a, b) => a.x0 - b.x0 || (a.item.jobId < b.item.jobId ? -1 : a.item.jobId > b.item.jobId ? 1 : 0);

/**
 * The chart of one window. `nameOf(item)` is what a bar says, for the reader it is drawn for. `recorded` is a window that ended before now: nothing live is in it.
 * `counts` is every project's items in the window, before the filter, and `items` what the filter leaves, for the panels under the chart.
 */
export function hoursModel({ now, anchor = null, zoom = "24h", rows = "project", project = null, every = false, runs = [], active = [], hostJobs = [], waiting = null, parked = [], nameOf }) {
  if (!Number.isFinite(now)) throw new TypeError("hours: now is an instant in ms");
  if (!Object.hasOwn(HOURS_ZOOMS, zoom)) throw new RangeError(`hours: unknown length ${JSON.stringify(zoom)}`);
  const z = HOURS_ZOOMS[zoom], at = anchor ?? now, start = at - z.pastMs, end = at + z.futureMs, span = end - start;
  const current = now >= start && now <= end;
  // A job due after the right edge stands at that edge: it is in line now.
  const xOf = (t) => clamp(((t - start) / span) * 100, 0, 100);
  const nowX = xOf(now);
  const all = collect({ now, start, recorded: !current, runs, active: current ? active : [], hostJobs: current ? hostJobs : [], waiting: current ? waiting : null, parked: current ? parked : [] }).filter((i) => current || i.startAt <= end);
  const counts = new Map();
  for (const i of all) if (i.project !== null) counts.set(i.project, (counts.get(i.project) ?? 0) + 1);
  const items = project === null ? all : all.filter((i) => i.project === project);
  // The most pressing rows, in the order of their names: `groupRows` picks, so a project that needs a person is never cut for one that does not.
  const { rows: grouped, rowsMore: { rows: rowsMore } } = groupRows(items, rows, HOURS_ROWS_MAX);
  const ctx = { nowX, xOf, start, nameOf, current };
  const axis = [];
  for (let t = Math.ceil(start / z.tickMs) * z.tickMs; t <= end; t += z.tickMs) {
    const x = xOf(t);
    axis.push({ at: t, x: pc(x), day: z.tickMs >= DAY, label: (current && Math.abs(x - nowX) < 5) || x < 3 || x > 97 ? null : z.tickMs >= DAY ? dayWord(t) : new Date(t).toISOString().slice(11, 16) });
  }
  return { now, current, zoom, by: rows, project, every, start, end, nowX: pc(nowX), axis, rows: grouped.map((row) => ({ key: row.key, label: row.label, tag: row.tag, said: rowSaid(row), ...layRow(row.items, ctx, grouped.length, every) })), rowsMore, counts, total: all.length, items };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWord = (t) => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };

/** What a row holds, for a screen reader: only what is there. */
const SAID = Object.freeze([["run", "at work"], ["parked", "waiting for a person"], ["held", "holding a slot"], ["failed", "failed"], ["refused", "refused"], ["ok", "done"], ["wait", "in line"]]);
const rowSaid = (row) => {
  const looks = row.items.filter((i) => i.review === true), said = (items, kinds) => kinds.map(([kind, word]) => [items.filter((i) => i.kind === kind).length, word]).filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  const wrong = said(looks, SAID.filter(([kind]) => ["parked", "failed", "refused"].includes(kind)));
  return `${row.label}: ${[...said(row.items.filter((i) => i.review !== true), SAID), ...(looks.length === 0 ? [] : [`${looks.length} ${looks.length === 1 ? "review" : "reviews"}${wrong.length === 0 ? "" : ` (${wrong.join(", ")})`}`])].join(", ")}`;
};

/** One bar with the places its title may stand: `variants`, the best first, each with the room it takes. */
function shapeOf(item, { nowX, xOf, start, nameOf, current }) {
  const name = nameOf(item), text = cut(name, TITLE_MAX);
  const s = { item, name, kind: item.kind, review: item.review === true, pill: true, tail: false, x0: 0, x1: 0, variants: [] };
  const place = (label, e0, e1) => ({ label, e0, e1: e1 + GAP_PCT });
  if (item.kind === "wait") {
    // From when it is due, and never so late that its title has no room; what it waits for stands under the chart too.
    const room = 100 - (nowX + LEAD_PCT) - (BAR_DX * 2 * 100) / TRACK_PX;
    let said = text;
    for (let k = Array.from(said).length - 1; titlePct(said) > room && k > 3; k -= 1) said = cut(text, k);
    s.x0 = Math.max(nowX + LEAD_PCT, Math.min(xOf(item.startAt), 100 - titlePct(said) - (BAR_DX * 2 * 100) / TRACK_PX));
    s.x1 = 100;
    s.variants = [place({ text: said, side: "in" }, s.x0, 100)];
    return s;
  }
  const hi = current ? nowX : 100;
  s.x0 = Math.min(xOf(item.startAt), hi - BAR_MIN_PCT);
  s.x0 = Math.max(0, s.x0);
  s.x1 = Math.max(xOf(item.endAt), s.x0 + BAR_MIN_PCT);
  // A question from before the window has no bar in it, only the line that says it is still open.
  if (item.kind === "parked" && !item.recorded) {
    s.tail = true;
    if (item.endAt < start) Object.assign(s, { pill: false, x0: 0, x1: 0 });
  }
  const far = s.tail ? Math.max(s.x1, nowX) : s.x1;
  const wide = titlePct(text) + (BAR_DX * 2 * 100) / TRACK_PX, out = titlePct(text) + (TITLE_DX * 100) / TRACK_PX;
  // No title stands in the grey of a finished run, where its ink would be too faint: before the bar, or after it.
  const plain = item.kind === "ok" && !s.review;
  if (s.pill && !s.tail && !plain && wide <= s.x1 - s.x0) s.variants.push(place({ text, side: "in" }, s.x0, far));
  if (s.x0 - out >= 0) s.variants.push(place({ text, side: "before" }, s.x0 - out, far));
  if (s.tail && s.x1 + out <= nowX) s.variants.push(place({ text, side: "after" }, s.x0, far));
  if (plain && s.x1 + out <= hi) s.variants.push(place({ text, side: "after" }, s.x0, s.x1 + out));
  s.variants.push(place(null, s.x0, far));
  return s;
}

/** A row's lines, its reviews last. `reviewLanes` is how many of them are. */
function layRow(items, ctx, rows, every) {
  const own = layLines(items.filter((i) => i.review !== true), ctx, every ? HOURS_EVERY_MAX : lanesOf(rows), every);
  const looks = layLines(items.filter((i) => i.review === true), ctx, every ? Math.max(reviewLanesOf(rows), HOURS_EVERY_MAX - own.lanes.length) : reviewLanesOf(rows), every);
  return { more: own.more + looks.more, lanes: [...own.lanes, ...looks.lanes], reviewLanes: looks.lanes.length };
}

/** The lines of some runs: by start while they fit, else what a person acts on first; what fits in none is counted. */
function layLines(items, ctx, max, every) {
  const shaped = items.map((item) => shapeOf(item, ctx));
  const run = (order) => {
    const lanes = [];
    let more = 0;
    for (const s of order) {
      const named = NAMED.has(s.kind), wanted = named ? s.variants.filter((v) => v.label !== null) : s.variants;
      const free = (lane, v) => lane.every((o) => !(v.e0 < o.e1 && o.e0 < v.e1));
      let got = null;
      if (!every) for (const v of wanted) { const lane = lanes.find((l) => free(l, v)); if (lane !== undefined) { got = [lane, v]; break; } }
      if (got === null && lanes.length < max) { const lane = []; lanes.push(lane); got = [lane, s.variants[0]]; }
      if (got === null) for (const v of s.variants) { const lane = lanes.find((l) => free(l, v)); if (lane !== undefined) { got = [lane, v]; break; } }
      if (got === null) { more += 1; continue; }
      got[0].push({ s, ...got[1] });
    }
    return { lanes, more };
  };
  const first = [...shaped].sort(byStart);
  let laid = run(first);
  if (laid.more > 0) laid = run([...shaped].sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.kind === "wait" ? a.item.startAt - b.item.startAt : 0) || byStart(a, b)));
  return { more: laid.more, lanes: laid.lanes.map((lane) => {
    // On a phone a title stands before its bar or not at all: where the bar before it on this line leaves the room.
    let edge = 0;
    return lane.sort((a, b) => byStart(a.s, b.s)).map(({ s, label }) => {
      const text = label?.text ?? null;
      const phone = text !== null && s.x0 - phonePct(text) - (TITLE_DX * 100) / PHONE_PX >= edge;
      edge = s.tail ? Number(ctx.nowX) : s.x1;
      return { item: s.item, kind: s.kind, review: s.review, name: s.name, pill: s.pill, tail: s.tail, label, phone, x: pc(s.x0), w: pc(s.x1 - s.x0), end: pc(s.x1) };
    });
  }) };
}

const BAR = Object.freeze({ ok: "ok", run: "run", parked: "you", failed: "bad", refused: "ref", held: "held", wait: "to" });

/** A review that is done or at work has the colour of a review; one that failed is red, and one that waits for a person violet. */
const REVIEW_KINDS = new Set(["ok", "run"]);

function barHtml(b, { nowX, hrefOf, saidOf, picked }) {
  const kind = b.review && REVIEW_KINDS.has(b.kind) ? "rv" : BAR[b.kind], side = b.label?.side ?? null, said = saidOf(b.item, b.name);
  const rect = b.pill ? html`<rect class="hrl-b hrl-b--${kind}${picked === b.item.jobId ? " hrl-b--on" : ""}" x="${b.x}%" width="${b.w}%" y="2" height="22" rx="8"/>` : null;
  const tail = b.tail && Number(b.end) < Number(nowX) ? html`<line class="hrl-w" x1="${b.end}%" x2="${nowX}%" y1="13" y2="13"/>` : null;
  const you = b.kind === "parked" ? " hrl-t--you" : "";
  const before = (cls) => html`<text class="hrl-t${you}${cls}" x="${b.x}%" dx="-${TITLE_DX}" y="18" text-anchor="end">${b.label.text}</text>`;
  const label = b.label === null ? null
    : side === "in" ? html`<text class="hrl-in hrl-in--${kind}" x="${b.x}%" dx="${BAR_DX}" y="18">${b.label.text}</text>${b.phone ? before(" hrl-p") : null}`
      : side === "after" ? html`<text class="hrl-t${you}${b.phone && b.tail ? "" : " hrl-far"}" x="${b.end}%" dx="${TITLE_DX}" y="18">${b.label.text}</text>${b.phone && !b.tail ? before(" hrl-p") : null}`
        : before(b.phone ? "" : " hrl-far");
  const href = hrefOf(b.item);
  const inner = html`<title>${said}</title>${rect}${tail}${label}`;
  return href === null ? html`<g>${inner}</g>` : html`<a href="${href}" aria-label="${said}"${picked === b.item.jobId ? html` aria-current="true"` : null}>${inner}</a>`;
}

/**
 * A model as the card draws it: the hours across, a part per project (or machine) with its lines, and the times under them. `hrefOf(item)` is
 * where a bar leads, `saidOf(item, name)` its whole sentence, `rowHref(row)` where a row's name leads, `moreHref(row)` where every run of a row
 * has a line. Null where there is nothing to draw: the page says why.
 */
export function hoursHtml(model, { hrefOf, saidOf, rowHref = () => null, moreHref = () => null, picked = null }) {
  if (model.rows.length === 0) return null;
  const grid = html`<svg class="tl9-grid" aria-hidden="true">${model.axis.map((t) => html`<line x1="${t.x}%" x2="${t.x}%" y1="0" y2="100%"/>`)}${model.current ? html`<line class="tl9-now" x1="${model.nowX}%" x2="${model.nowX}%" y1="0" y2="100%"/>` : null}</svg>`;
  const rows = model.rows.map((row) => {
    const name = row.tag === "project" ? ptag(row.label, { title: row.label }) : row.tag === "host" ? html`<b>${row.label}</b>` : html`<span class="muted">${row.label}</span>`;
    const href = rowHref(row), every = row.more > 0 ? moreHref(row) : null;
    const more = row.more === 0 ? null : every === null ? html`<span class="hrl-m">and ${row.more} more</span>` : html`<a class="hrl-m" href="${every}">and ${row.more} more</a>`;
    return html`<div class="hrl-r"><h3>${href === null ? name : html`<a href="${href}">${name}</a>`}${more}</h3><ul aria-label="${row.said}">${row.lanes.map((lane, i) => html`<li${i >= row.lanes.length - row.reviewLanes ? html` class="hrl-rv"` : null}><svg height="26" width="100%" role="group" aria-label="${row.label}, ${lane.length} ${i >= row.lanes.length - row.reviewLanes ? "review" : "run"}${lane.length === 1 ? "" : "s"}">${lane.map((b) => barHtml(b, { nowX: model.nowX, hrefOf, saidOf, picked }))}</svg></li>`)}</ul></div>`;
  });
  const axis = html`<svg class="hrl-x" height="18" width="100%" aria-hidden="true">${model.axis.filter((t) => t.label !== null).map((t) => html`<text x="${t.x}%" y="13" text-anchor="middle" data-axis-at="${t.at}"${t.day ? html` data-axis="day"` : null}>${t.label}</text>`)}${model.current ? html`<text class="hrl-now" x="${model.nowX}%" y="13" text-anchor="middle">now</text>` : null}</svg>`;
  return html`<div class="hrl">${grid}${rows}</div>${axis}`;
}

const KEY = Object.freeze([["ok", "done"], ["run", "at work"], ["review", "review"], ["parked", "needs you"], ["failed", "failed"], ["wait", "in line"]]);
const KEY_WHERE = Object.freeze([["refused", "refused, nothing spent"], ["held", "over, and still holds a slot"]]);
/** What each colour is. The two that are rare stand only where the window has one. */
export function hoursKey(model, { you = "needs you" } = {}) {
  const has = new Set(model.items.map((i) => i.kind));
  return html`<p class="sl-k">${[...KEY, ...KEY_WHERE.filter(([kind]) => has.has(kind))].map(([kind, word]) => html`<span><i class="hrl-k hrl-k--${kind === "review" ? "rv" : BAR[kind]}"></i>${kind === "parked" ? you : word}</span>`)}</p>`;
}
