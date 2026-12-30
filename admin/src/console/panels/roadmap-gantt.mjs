/**
 * A project's roadmap as a timeline, drawn by the server (issue #1363, the WorkRoadmapCalm card's `p-wrm-timeline`): one SVG in the
 * card's `.gt` marks, inside a frame that scrolls sideways (`.gt-wrap`), a legend under it, and the same facts as a table in a
 * fold. Every position is an SVG attribute (the console's CSP takes no style attribute), every number through the kit's
 * `svgNum`, so no value of a store reaches an attribute but a reference, which the template escapes.
 *
 * WHAT IS DRAWN: a band for Now, Next and Later with each item's bar (`roadmapTimelineRows`: its forecast, or an estimate in the
 * roadmap's order), and a band for Done (14 days) with each item closed in that window (`roadmapDoneRows`). A bar says its state
 * as the card does: running solid to today and its forecast after it; parked solid from when it began to wait and stalled
 * after today; blocked hatched; a forecast dashed in the running tint; an estimate dashed and grey; done solid in the ok tone
 * and closed as not planned dotted. An arrow is a dependency: solid from the forge, dashed where only the flow named it, and in
 * the attention tone from an item that is stuck (parked or blocked). One note beside each bar says what holds it, in the
 * reader's words (an operator reads whom it waits for and which run; a viewer "a person"). The weeks are Mondays, UTC.
 *
 * WHY THE SERVER DRAWS IT. The card's timeline is a picture of a few dozen bars and their arrows, which the server knows whole.
 * Drawn here, a timeline is the same bytes for the same roadmap and the same day, reads without a script and needs no second
 * stylesheet. Every project's timeline (Projects > Timeline, the WorkTimelineCalm card) is drawn by the same parts (`fleetGanttSvg`):
 * a band a project, each central list's band under them, and Done (14 days) at the foot, with arrows across projects. It once
 * drew with the browser's timeline library; that library now draws the run timeline alone.
 *
 * A GOAL (issue #1363) is a row of its own: a diamond at its day, or at each day its projects say, with its slack beside it; the
 * bars on its path are outlined, and so is each forge link between two of them. A goal's name is an operator's to read.
 *
 * WHAT IT DOES NOT DRAW: on a project's own tab, other projects' items that wait on this one. Nor a bar wholly outside the weeks it draws: the whole roadmap is drawn from at most
 * four weeks back to at most 16 weeks on from there, so a long roadmap keeps bars a reader can see, and the page says how many
 * items lie outside and that its table holds them (`ganttOutside`). A week's day is written only where it does not run into
 * the next one written.
 *
 * A ROW IS DRAGGED WITHIN ITS LANE (#1294, kept by #1363): for an operator on a console that takes changes the drawing names the
 * project (`data-roadmap-rows`) and each row of Now, Next and Later its item and lane (`g.gt-row[data-ref][data-lane]`, one
 * closed on the forge `data-fixed`), with a band under its label to take hold of (`.gt-hit`); the board's script
 * (`board-client.mjs`, `mountTimelineRows`) moves it up or down its lane and sends the same `roadmap-move` the lanes' drag
 * does. A Done row never moves, and a move to another lane is the lanes'.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { goalLink } from "../goal-part.mjs";
import { ROADMAP_ESTIMATE_DAYS, WITH_COUNCIL } from "../roadmap-status.mjs";
import { dayText } from "./common.mjs";

const DAY_MS = 86_400_000;
/** The card's geometry: the drawing's width, where the chart starts and ends, and the heights of a band, a row and a bar. */
export const GANTT_W = 1077;
const CHART_X = 250;
const CHART_END = 1069;
const TOP = 36;
const BAND_H = 28;
const ROW_H = 30;
const BAR_H = 16;
/** The narrowest bar, so a day's item stays a bar a reader can see. */
const BAR_MIN = 4;
/** The whole roadmap's weeks: from at most this many weeks before today, and at most this many weeks from there. */
const BACK_WEEKS = 4;
export const GANTT_WEEKS_MAX = 16;
/** How wide a week's day is read at, a character each, and the room left after it, so two days written never touch. */
const WEEK_PX = 6.8;
const WEEK_GAP = 12;
/** How wide a reference and a title are read at, a character each, so a label that would run into the chart is cut. */
const REF_PX = 7;
const TITLE_PX = 6.3;
const NOTE_PX = 6.2;

/** The ranges the timeline's head offers: two weeks around today, or the whole roadmap. */
export const GANTT_RANGES = Object.freeze(["2w", "all"]);
export const GANTT_RANGE_WORDS = Object.freeze({ "2w": "2 weeks", all: "The whole roadmap" });
/** The whole range's word where a goal is drawn, whose day it reaches. */
export const GANTT_TO_GOAL = "To the goal";

/** Each band, in the card's order and words. */
const BANDS = Object.freeze([["now", "Now"], ["next", "Next"], ["later", "Later"], ["done", "Done (14 days)"]]);

/** The legend, in the card's words, for the marks this timeline draws. */
export const GANTT_LEGEND = Object.freeze([
  ["done", "done"],
  ["now", "running"],
  ["parked", "parked: waits for a person"],
  ["stall", "stalled until answered"],
  ["council", `${WITH_COUNCIL} first`],
  ["blocked", "blocked"],
  ["plan", "forecast"],
  ["later", "estimate"],
  ["crit", "on the path to a goal date"],
  ["dep", "depends on (forge)"],
  ["flow", "depends on (the flow)"],
  ["ms", "goal date"],
  ["np", "closed: not planned"],
]);

/** How the bars of `n` items with their council are drawn, for the notes under both timelines; null for none. */
export const councilDrawnText = (n) => (n > 0 ? `${n} ${n === 1 ? "item is with its" : "items are with their"} council: drawn from the day its run asked to ${ROADMAP_ESTIMATE_DAYS} days after today, and what depends on ${n === 1 ? "it" : "them"} after that.` : null);

const mondayOnOrBefore = (ms) => {
  const day = Math.floor(ms / DAY_MS) * DAY_MS;
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
};

/**
 * The window a range draws, `{ from, to, cut }` in epoch ms, whole weeks from a Monday: two weeks takes a week before today and
 * two after; the whole roadmap takes every bar and at least a week either side of today, from no more than `BACK_WEEKS` before
 * today and for no more than `GANTT_WEEKS_MAX` weeks, `cut` saying it ends before the last bar does.
 */
export function ganttWindow(bars, now, range = "all") {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  if (range === "2w") {
    const from = mondayOnOrBefore(today - 7 * DAY_MS);
    return { from, to: mondayOnOrBefore(today + 14 * DAY_MS) + 7 * DAY_MS, cut: false };
  }
  const starts = bars.map((b) => b.start).filter(Number.isFinite);
  const ends = bars.map((b) => b.end).filter(Number.isFinite);
  const from = Math.max(mondayOnOrBefore(today - BACK_WEEKS * 7 * DAY_MS), mondayOnOrBefore(Math.min(today - 7 * DAY_MS, ...starts)));
  const whole = mondayOnOrBefore(Math.max(today + 7 * DAY_MS, ...ends)) + 7 * DAY_MS;
  const to = Math.min(whole, from + GANTT_WEEKS_MAX * 7 * DAY_MS);
  return { from, to, cut: to < whole };
}

/** Whether a row's bar lies wholly outside the window, so the drawing leaves it to the table. A row with no dates is drawn. */
const outside = (r, win) => Number.isFinite(r.start) && Number.isFinite(r.end) && (r.end <= win.from || r.start >= win.to);

/**
 * What the timeline leaves out at a range: how many of its rows (`rows` and `done`, as `ganttSvg` takes them) lie wholly outside
 * the weeks it draws, the days those weeks begin and end, and whether the whole roadmap was cut at `GANTT_WEEKS_MAX` weeks.
 */
export function ganttOutside(rows, done, now, range = "all", goal = null) {
  const win = ganttWindow([...rows, ...done, ...goalDates(goal)], now, range);
  return { count: [...rows, ...done].filter((r) => outside(r, win)).length, from: win.from, to: win.to, cut: win.cut };
}

/** A goal's days as bars, so the whole roadmap's weeks hold them, with the week after each for its words beside the diamond. */
const goalDates = (goal) => (goal === null ? [] : goal.at.map((ms) => ({ start: ms, end: ms + 7 * DAY_MS })));
/** Whether any of a goal's days lies in the weeks drawn. */
const goalIn = (goal, win) => goal.at.some((ms) => ms >= win.from && ms < win.to);

/** `text` cut to `px` at `per` a character, with an ellipsis where it was cut. */
function cut(text, px, per) {
  const s = String(text ?? "");
  const max = Math.max(1, Math.floor(px / per));
  return s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1))}…`;
}

const n = (v, min = 0, max = 100_000) => ui.svgNum(v, min, max);

/**
 * The note beside a bar: what holds it, else what it is after, its pull request, its plan or its pin; `[words, kind]` with the
 * note's tone (`gt-note--<kind>`), or null. `r` a row of `roadmapTimelineRows`, `item` its lane item.
 */
function noteOf(m, r, item, fromPlan) {
  const who = m.operator;
  if (r.closed) return ["✓ closed on the forge", "fin"];
  if (r.status === "parked") {
    if (r.parkedBy === "wait") return [`waits for ${r.parkedWho} since ${dayText(r.parkedSince, m.now)}`, "parked"];
    if (!who) return ["waits for a person", "parked"];
    const p = item?.status?.parked?.[0] ?? null;
    if (r.parkedBy === "resident") return [`resident ${r.parkedResident}: ${r.parkedWords}`, "parked"];
    if (r.parkedBy === "approval") return [`needs your approval${p?.action ? ` of ${p.action}` : ""}${p?.jobId ? `: ${p.jobId}` : ""}`, "parked"];
    return [`needs you${p?.jobId ? `: ${p.jobId} asks` : ""}`, "parked"];
  }
  // Its council looks first: not a person's yet, so none of the parked words, and an operator reads which run asks.
  if (r.status === "council") {
    const asks = who ? item?.status?.council?.[0]?.jobId ?? null : null;
    return [`${WITH_COUNCIL}${asks ? `: ${asks} asks` : ""}`, "council"];
  }
  if (r.blocked) return [`blocked by ${r.blockedBy.slice(0, 2).map(m.short).join(", ")}${r.blockedBy.length > 2 ? " and more" : ""}`, "blocked"];
  if (r.status === "running") {
    const job = item?.status?.running?.[0]?.jobId ?? null;
    return [`running${job ? ` ${job}` : ""}`, "now"];
  }
  if (r.status === "held" && Number.isFinite(r.heldUntil)) return [`held until ${dayText(r.heldUntil, m.now)}`, "plan"];
  if (r.status === "held") return ["held: waiting for its condition", "plan"];
  if (r.pull) return [`pull request ${m.short(r.pull)} open`, "now"];
  if (r.afterWaits) return [`after ${m.short(r.afterWaits.ref)} (waits for ${r.afterWaits.who})`, "plan"];
  if (r.afterCouncil) return [`after ${m.short(r.afterCouncil)} (${WITH_COUNCIL})`, "plan"];
  if (fromPlan) return ["from a plan", "plan"];
  if (r.pinned) return [`pinned by ${r.pinnedWho}`, "plan"];
  return null;
}

/** A done bar's note: a check for one done or merged, a cross for one closed as not planned, and the day it closed. */
function doneNote(m, d) {
  const word = { completed: "done", merged: "merged", "not-planned": "closed: not planned", closed: "closed" }[d.reason] ?? "closed";
  return [`${d.reason === "not-planned" ? "✕" : "✓"} ${word} ${dayText(d.end, m.now)}`, "fin"];
}

/**
 * The SVG of the timeline, or null where there is nothing to draw. `rows` and `done` the page's (`roadmapTimelineRows`,
 * `roadmapDoneRows`), `range` one of `GANTT_RANGES`, `titles` an operator's titles by reference (none for a viewer), and
 * `fromPlan(ref)` whether a plan placed the item. `goal` is the project's own, or null: `{ title, at, note, path, links, after }`,
 * its name (an operator's, else null), its days in epoch ms, its slack's words, the references on its path and the links between
 * them (`goalLink`), and the items its day follows.
 */
export function ganttSvg(m, { rows, done, now, range = "all", titles = {}, fromPlan = () => false, goal = null, label }) {
  const lanes = new Map(["now", "next", "later"].flatMap((lane) => m.lanes[lane].map((item) => [item.ref, item])));
  const win = ganttWindow([...rows, ...done, ...goalDates(goal)], now, range);
  const items = BANDS.map(([key, words]) => ({ key, words, rows: (key === "done" ? done.map((d) => ({ ...d, done: true })) : rows.filter((r) => r.lane === key)).filter((r) => !outside(r, win)) })).filter((b) => b.rows.length > 0);
  if (items.length === 0) return null;
  // The goal under the lanes it follows, in no band of its own, over what is done.
  const bands = goal !== null && goalIn(goal, win) ? [...items.filter((b) => b.key !== "done"), { key: "goal", words: null, rows: [goal] }, ...items.filter((b) => b.key === "done")] : items;
  // An operator on a console that takes changes drags a row of Now, Next or Later within its lane (#1294).
  const movable = m.act === true;
  const span = win.to - win.from;
  const x = (t) => CHART_X + ((t - win.from) / span) * (CHART_END - CHART_X);
  const clipX = (t) => Math.min(CHART_END, Math.max(CHART_X, x(t)));
  const height = TOP + bands.reduce((h, b) => h + (b.words === null ? 0 : BAND_H) + b.rows.length * ROW_H, 0) + 8;
  const parts = [];
  // Where each bar was drawn, by reference: an arrow runs from the end of what an item waits on to its own start.
  const at = new Map();
  const goalArrows = [];
  let y = TOP;
  const bandParts = [];
  for (const band of bands) {
    if (band.words !== null) {
      bandParts.push(html`<rect class="gt-band" x="0" y="${n(y)}" width="${GANTT_W}" height="${BAND_H}"/><text class="gt-grp" x="10" y="${n(y + 18)}">${band.words}</text>`);
      y += BAND_H;
    }
    for (const r of band.rows) {
      const top = y;
      y += ROW_H;
      if (band.key === "goal") {
        const drawnGoal = goalRow(r, { win, x, top, from: (ref) => at.get(ref) ?? null, prefix: "wrm" });
        parts.push(() => drawnGoal.row);
        goalArrows.push(...drawnGoal.arrows);
        continue;
      }
      const base = top + 19;
      const barY = top + 7;
      const item = band.key === "done" ? null : lanes.get(r.ref) ?? null;
      const shown = cut(r.label, CHART_X - 18, REF_PX);
      const refW = shown.length * REF_PX;
      const title = m.operator && typeof titles[r.ref] === "string" && titles[r.ref] !== "" ? titles[r.ref] : null;
      const titleX = 10 + refW + 8;
      // The row's own parts, in a group of their own: for a row that moves, its item, its lane and the band to take hold of.
      const row = [];
      const moves = movable && band.key !== "done";
      if (moves) row.push(html`<rect class="gt-hit" x="0" y="${n(top)}" width="${CHART_X - 4}" height="${ROW_H}"/>`);
      row.push(html`<text class="gt-ref" x="10" y="${n(base)}"><title>${r.ref}</title>${shown}</text>`);
      if (title !== null && titleX < CHART_X - 30) row.push(html`<text class="gt-ttl" x="${n(titleX)}" y="${n(base)}">${cut(title, CHART_X - 10 - titleX, TITLE_PX)}</text>`);
      parts.push(() => html`<g class="gt-row"${moves ? html` data-ref="${r.ref}" data-lane="${band.key}"${r.closed ? html` data-fixed` : null}` : null}>${row}</g>`);
      if (!(Number.isFinite(r.start) && Number.isFinite(r.end))) continue;
      const x1 = clipX(r.start);
      const x2 = Math.max(x1 + BAR_MIN, clipX(r.end));
      const today = clipX(now);
      let note = null;
      if (band.key === "done") {
        row.push(barHtml(r, x1, x2, today, barY, "wrm", true));
        note = doneNote(m, r);
      } else {
        row.push(barHtml(goal?.path.has(r.ref) ? { ...r, crit: true } : r, x1, x2, today, barY, "wrm"));
        at.set(r.ref, { x1, x2, y: barY + BAR_H / 2, stuck: r.status === "parked" || r.blocked });
        note = noteOf(m, r, item, fromPlan(r.ref));
      }
      if (note !== null) row.push(noteHtml(note, x1, x2, base));
    }
  }
  // The arrows: from what an item waits on (the flow's dependsOn and the forge's blocked-by) to the item.
  const arrows = [];
  for (const r of rows) {
    const to = at.get(r.ref);
    if (!to) continue;
    for (const a of r.after) {
      const from = at.get(a);
      if (!from) continue;
      const flow = r.deps.includes(a) && !r.blockedBy.includes(a);
      const cls = `gt-dep${flow ? " gt-dep--flow" : ""}${from.stuck ? " gt-dep--stuck" : ""}${!flow && goal?.links.has(goalLink(a, r.ref)) ? " gt-dep--crit" : ""}`;
      arrows.push(html`<path class="${cls}" d="${`M${n(from.x2)},${n(from.y)} H${n(from.x2 + 6)} V${n(to.y)} H${n(to.x1 - 1)}`}" marker-end="${from.stuck ? "url(#wrm-gt-arr2)" : "url(#wrm-gt-arr)"}"/>`);
    }
  }
  return html`<div class="gt-wrap" tabindex="0" aria-label="${`${label}, scrolls sideways`}"><svg class="gt" viewBox="${`0 0 ${GANTT_W} ${n(height)}`}" width="${GANTT_W}" height="${n(height)}" role="img" aria-labelledby="wrm-gt-t"${movable ? html` data-roadmap-rows="${m.id}"` : null}><title id="wrm-gt-t">${label}</title>${defsHtml("wrm")}${bandParts}${weeksHtml(win, now, height)}${arrows}${goalArrows}${parts.map((p) => p())}</svg></div>`;
}

// ---- the parts both timelines draw ----------------------------------------------------------------------------------------

/** Where `t` stands across the chart, for the window `win`. */
const xOf = (win, t) => CHART_X + ((t - win.from) / (win.to - win.from)) * (CHART_END - CHART_X);

/**
 * A goal's row: its name (an operator's; "Goal" for a viewer), a diamond at each of its days and, beside the last, what its slack
 * is; and the arrows from the last items of its path to its day, each along its own row and down together beside the day, or past
 * it where a forecast ends after it. Where its projects say more than one day no arrow says which it is.
 */
function goalRow(goal, { win, x, top, from, prefix }) {
  const cy = top + ROW_H / 2;
  const days = goal.at.filter((ms) => ms >= win.from && ms < win.to).map(x);
  const ends = goal.at.length === 1 ? goal.after.map(from).filter(Boolean) : [];
  const past = ends.filter((f) => f.x2 + 6 > days[0] - 14);
  const turn = (f) => (past.includes(f) ? { v: Math.max(...past.map((p) => p.x2)) + 6, to: days[0] + 9 } : { v: days[0] - 14, to: days[0] - 9 });
  const arrows = ends.map((f) => html`<path class="gt-dep gt-dep--crit" d="${`M${n(f.x2)},${n(f.y)} H${n(turn(f).v)} V${n(cy)} H${n(turn(f).to)}`}" marker-end="${`url(#${prefix}-gt-arr)`}"/>`);
  const marks = days.map((cx) => html`<path class="gt-ms" d="${`M${n(cx)},${n(cy - 8)} L${n(cx + 8)},${n(cy)} L${n(cx)},${n(cy + 8)} L${n(cx - 8)},${n(cy)} z`}"/>`);
  const right = Math.max(days.at(-1) + 8, ...past.map((p) => p.x2 + 6));
  const row = html`<g class="gt-row"><text class="gt-ttl gt-ttl--ms" x="10" y="${n(top + 19)}">${goal.title === null ? "Goal" : cut(goal.title, CHART_X - 20, TITLE_PX)}</text>${marks}${noteHtml([goal.note, "ms"], days[0] - 20, right, top + 19)}</g>`;
  return { row, arrows };
}

/**
 * A row's bar, as the card says its state: running solid to today and its forecast after it; parked solid to today and stalled
 * after; one with its council in the idle tone; blocked hatched (the drawing's own pattern, `<prefix>-gt-hatch`); an estimate grey, a forecast dashed; done in the ok
 * tone, closed as not planned dotted (`done`); one closed on the forge done. `today` is where today stands, held to the chart.
 */
function barHtml(r, x1, x2, today, barY, prefix, done = false) {
  const rect = (cls, a, b, extra = null) => html`<rect class="${`gt-b ${cls}${r.crit === true ? " gt-b--crit" : ""}`}" x="${n(a)}" y="${n(barY)}" width="${n(Math.max(BAR_MIN, b - a), BAR_MIN)}" height="${BAR_H}" rx="4"${extra}/>`;
  if (done) return rect(r.reason === "not-planned" ? "gt-b--np" : "gt-b--fin", x1, x2);
  if (r.closed) return rect("gt-b--fin", x1, x2);
  if (r.status === "parked" && x1 < today && today < x2) return html`${rect("gt-b--parked", x1, today)}${rect("gt-b--stall", today, x2)}`;
  if (r.status === "parked") return rect(x2 <= today ? "gt-b--parked" : "gt-b--stall", x1, x2);
  // With its council: solid in the idle tone to today, and after it an estimate, since nobody knows when it is settled.
  if (r.status === "council" && x1 < today && today < x2) return html`${rect("gt-b--council", x1, today)}${rect("gt-b--later", today, x2)}`;
  if (r.status === "council") return rect(x2 <= today ? "gt-b--council" : "gt-b--later", x1, x2);
  if (r.blocked) return rect("gt-b--blocked", x1, x2, html` fill="${`url(#${prefix}-gt-hatch)`}"`);
  if (r.status === "running" && x1 < today && today < x2) return html`${rect("gt-b--now", x1, today)}${rect("gt-b--plan", today, x2)}`;
  if (r.status === "running") return rect("gt-b--now", x1, x2);
  return rect(r.estimated ? "gt-b--later" : "gt-b--plan", x1, x2);
}

/** A bar's note, `[words, kind]`: beside the bar where it fits, else before it, so it never runs past the drawing's edge. */
function noteHtml([words, kind], x1, x2, base) {
  const wide = words.length * NOTE_PX;
  const right = x2 + 6 + wide <= GANTT_W - 4 || x1 - 6 - wide < CHART_X;
  return html`<text class="${`gt-note gt-note--${kind}`}" x="${n(right ? x2 + 6 : x1 - 6)}" y="${n(base)}"${right ? null : html` text-anchor="end"`}>${words}</text>`;
}

/**
 * The weeks, each Monday's line and its day, and today: a day written every `step` weeks, so that no two run together where
 * many weeks share the drawing's width, and a line at each week written.
 */
function weeksHtml(win, now, height) {
  const span = win.to - win.from;
  const weekW = ((CHART_END - CHART_X) * 7 * DAY_MS) / span;
  const longest = Math.max(0, ...Array.from({ length: Math.round(span / (7 * DAY_MS)) }, (_, i) => dayText(win.from + i * 7 * DAY_MS, now).length));
  const step = Math.max(1, Math.ceil((6 + longest * WEEK_PX + WEEK_GAP) / weekW));
  const weeks = [];
  for (let t = win.from, i = 0; t <= win.to; t += 7 * DAY_MS, i++) {
    if (i % step !== 0 && t < win.to) continue;
    const wx = xOf(win, t);
    weeks.push(html`<line class="gt-grid" x1="${n(wx)}" y1="30" x2="${n(wx)}" y2="${n(height)}"/>${t < win.to ? html`<text class="gt-wk" x="${n(wx + 6)}" y="22">${dayText(t, now)}</text>` : null}`);
  }
  const tx = xOf(win, now);
  const todayLine = tx >= CHART_X && tx <= CHART_END ? html`<line class="gt-today" x1="${n(tx)}" y1="26" x2="${n(tx)}" y2="${n(height)}"/><text class="gt-today-l" x="${n(tx + 4)}" y="35">today</text>` : null;
  return html`${weeks}${todayLine}`;
}

/** The drawing's hatch and its two arrowheads, the second in the attention tone, each id under the drawing's own prefix. */
const defsHtml = (p) => html`<defs><pattern id="${`${p}-gt-hatch`}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="gt-hatch-bg" width="6" height="6"/><line class="gt-hatch" x1="0" y1="0" x2="0" y2="6"/></pattern><marker id="${`${p}-gt-arr`}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="gt-arr" d="M0,0 L8,4 L0,8 z"/></marker><marker id="${`${p}-gt-arr2`}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="gt-arr gt-arr--stuck" d="M0,0 L8,4 L0,8 z"/></marker></defs>`;

/** The legend under the timeline, in the card's words; a goal's two marks where one is drawn. */
export const ganttLegend = ({ goals = false } = {}) => html`<p class="rm-legend gt-legend">${GANTT_LEGEND.filter(([key]) => goals || (key !== "crit" && key !== "ms")).map(([key, words]) => html`<span><i class="${`gt-k gt-k--${key}`}"></i>${words}</span>`)}</p>`;

// ---- every project's timeline ------------------------------------------------------------------------------------------------

/**
 * The most rows a band of every project's timeline draws, and the most it draws in all, so a fleet of many roadmaps stays a
 * drawing a reader can scroll: a band's first rows are its Now, then its Next and Later, the most pressing first, and the page
 * says how many are left to its table.
 */
export const FLEET_BAND_ROWS = 12;
export const FLEET_ROWS_MAX = 96;
/** How wide a band's name is read at, a character each (12.5 px, bold), so a list's mark stands after it. */
const GRP_PX = 8;
/** The longest band name drawn whole; a longer one is cut with an ellipsis (the table names it whole). */
const GRP_MAX = 60;

/**
 * Every project on one timeline (Every link between tasks, a line of the WorkTimelineCalm card's `p-wtlc-rest`): `{ svg, left, outside, clipped, from, to, cut }`, `svg`
 * null where nothing is drawn; `from` and `to` the weeks drawn, `cut` where the whole was cut at `GANTT_WEEKS_MAX` weeks, and
 * `clipped` how many bars drawn run on past them and are cut at their edge, so the page can say every part it leaves out. `bands` in order, each `{ words, kind, rows }` (`kind` "project", "list" or "done"); each row:
 *   - `ref`, `label` (its reference as its project draws it short) and `title` (an operator's, else null);
 *   - its bar as `roadmapTimelineRows` or `roadmapDoneRows` give it (`start`, `end`, `status`, `blocked`, `closed`, `estimated`,
 *     `reason`), and `done` for a row of Done;
 *   - `scope`, the rows its arrows run between (every project's rows share one, so an arrow crosses projects; a central list's
 *     rows their own), and `after`, what it waits on, `[{ ref, flow }]` (`flow` where only a roadmap's flow named it);
 *   - `note`, `[words, kind]` beside its bar, or null;
 *   - `crit`, whether it is on the path to a goal, and in `after` each link of that path (`crit` too).
 * A band may hold `goals`, each as `ganttSvg` takes one, drawn under its rows; one whose day lies outside the weeks drawn is
 * counted in `goalsOutside`.
 * `atToday` marks the box for the page's script to open with today in sight (issue #1328's views; `openAtToday`, script.mjs).
 * `id` is put before each id of the drawing, so a page may draw two (issue #1328: a project's views).
 * The weeks are the whole of every row's (`ganttWindow`): a row wholly outside them is left to the table (`outside`), and so are
 * the rows past `FLEET_BAND_ROWS` in a band or `FLEET_ROWS_MAX` in all (`left`). Nothing here moves: a row is moved on its
 * project's own tab.
 */
export function fleetGanttSvg({ bands, now, range = "all", label, id = "wtl", atToday = false }) {
  const all = bands.flatMap((b) => [...b.rows, ...(b.goals ?? []).flatMap(goalDates)]);
  const win = ganttWindow(all, now, range);
  let goalsOutside = 0;
  let budget = FLEET_ROWS_MAX;
  let left = 0;
  let out = 0;
  const shown = [];
  for (const band of bands) {
    const inside = band.rows.filter((r) => !outside(r, win));
    out += band.rows.length - inside.length;
    const take = Math.min(inside.length, FLEET_BAND_ROWS, budget);
    left += inside.length - take;
    budget -= take;
    const goals = (band.goals ?? []).filter((goal) => goalIn(goal, win));
    goalsOutside += (band.goals ?? []).length - goals.length;
    if (take > 0 || goals.length > 0) shown.push({ ...band, rows: inside.slice(0, take), goals });
  }
  const clipped = shown.reduce((c, b) => c + b.rows.filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && (r.start < win.from || r.end > win.to)).length, 0);
  if (shown.length === 0) return { svg: null, left, outside: out, goalsOutside, clipped, from: win.from, to: win.to, cut: win.cut };
  const x = (t) => xOf(win, t);
  const clipX = (t) => Math.min(CHART_END, Math.max(CHART_X, x(t)));
  const height = TOP + shown.reduce((h, b) => h + BAND_H + (b.rows.length + b.goals.length) * ROW_H, 0) + 8;
  const today = clipX(now);
  const goalTops = [];
  const bandParts = [];
  const rowParts = [];
  // Where each bar was drawn, by its scope and reference, with its band: an arrow runs from the end of what an item waits on to
  // its own start, from the same band where both stand in it (an item two projects hold is drawn in each).
  const at = new Map();
  const place = (scope, ref, pos) => {
    if (!at.has(scope)) at.set(scope, new Map());
    const refs = at.get(scope);
    if (!refs.has(ref)) refs.set(ref, []);
    refs.get(ref).push(pos);
  };
  const drawn = [];
  let y = TOP;
  shown.forEach((band, bandIndex) => {
    const words = cut(band.words, GRP_MAX * GRP_PX, GRP_PX);
    const list = band.kind === "list";
    bandParts.push(html`<rect class="${list ? "gt-band gt-band--list" : "gt-band"}" x="0" y="${n(y)}" width="${GANTT_W}" height="${BAND_H}"/><text class="gt-grp" x="10" y="${n(y + 18)}">${words}</text>${list ? html`<text class="gt-kind" x="${n(10 + words.length * GRP_PX + 6)}" y="${n(y + 18)}">list</text>` : null}`);
    y += BAND_H;
    for (const r of band.rows) {
      const top = y;
      y += ROW_H;
      const base = top + 19;
      const barY = top + 7;
      const shownRef = cut(r.label, CHART_X - 18, REF_PX);
      const titleX = 10 + shownRef.length * REF_PX + 8;
      const row = [html`<text class="gt-ref" x="10" y="${n(base)}"><title>${r.ref}</title>${shownRef}</text>`];
      if (typeof r.title === "string" && r.title !== "" && titleX < CHART_X - 30) row.push(html`<text class="gt-ttl" x="${n(titleX)}" y="${n(base)}">${cut(r.title, CHART_X - 10 - titleX, TITLE_PX)}</text>`);
      if (Number.isFinite(r.start) && Number.isFinite(r.end)) {
        const x1 = clipX(r.start);
        const x2 = Math.max(x1 + BAR_MIN, clipX(r.end));
        row.push(barHtml(r, x1, x2, today, barY, id, r.done === true));
        if (r.done !== true) {
          const pos = { x1, x2, y: barY + BAR_H / 2, stuck: r.status === "parked" || r.blocked, band: bandIndex };
          place(r.scope, r.ref, pos);
          drawn.push({ r, pos });
        }
        if (r.note) row.push(noteHtml(r.note, x1, x2, base));
      }
      rowParts.push(html`<g class="gt-row">${row}</g>`);
    }
    for (const goal of band.goals) {
      goalTops.push([goal, y]);
      y += ROW_H;
    }
  });
  // The arrows: from what an item waits on (a roadmap's dependsOn, the forge's blocked-by) to the item, within its scope.
  const arrows = [];
  for (const { r, pos: to } of drawn) {
    for (const a of r.after) {
      const from = at.get(r.scope)?.get(a.ref);
      if (!from) continue;
      const f = from.find((p) => p.band === to.band) ?? from[0];
      const cls = `gt-dep${a.flow ? " gt-dep--flow" : ""}${f.stuck ? " gt-dep--stuck" : ""}${a.crit === true ? " gt-dep--crit" : ""}`;
      arrows.push(html`<path class="${cls}" d="${`M${n(f.x2)},${n(f.y)} H${n(f.x2 + 6)} V${n(to.y)} H${n(to.x1 - 1)}`}" marker-end="${`url(#${id}-gt-arr${f.stuck ? "2" : ""})`}"/>`);
    }
  }
  for (const [goal, top] of goalTops) {
    const got = goalRow(goal, { win, x, top, from: (ref) => at.get("projects")?.get(ref)?.[0] ?? null, prefix: id });
    rowParts.push(got.row);
    arrows.push(...got.arrows);
  }
  const svg = html`<div class="gt-wrap"${atToday ? html` role="region" data-at-today` : null} tabindex="0" aria-label="${`${label}, scrolls sideways`}"><svg class="gt" id="${`${id}-gt`}" viewBox="${`0 0 ${GANTT_W} ${n(height)}`}" width="${GANTT_W}" height="${n(height)}" role="img" aria-labelledby="${`${id}-gt-t`}"><title id="${`${id}-gt-t`}">${label}</title>${defsHtml(id)}${bandParts}${weeksHtml(win, now, height)}${arrows}${rowParts}</svg></div>`;
  return { svg, left, outside: out, goalsOutside, clipped, from: win.from, to: win.to, cut: win.cut };
}

/** A done row's note on every project's timeline, as a project's tab says it: a check or a cross, how and when it closed. */
export const fleetDoneNote = (now, d) => doneNote({ now }, d);

/** A bar's note on every project's timeline, as its project's tab says it (`noteOf`), from the row's own project's model. */
export const fleetNote = (m, r, item, fromPlan) => noteOf(m, r, item, fromPlan);
