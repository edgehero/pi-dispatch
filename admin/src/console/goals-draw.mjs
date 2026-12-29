/**
 * What the goals' two pages draw (issue #1674, the WorkGoals and WorkGoalPage cards): a goal's mark, its life as a bar, its days of slack, and a line of what happened to it.
 * Pure, over what the console read of the goals (`goalsShown`, `goalDetail` and the lines of their stories, goals-service.mjs): nothing here works out a state, a day or a slack.
 *
 * WHO SEES WHAT (REQ-CONSOLE-SECURITY). A goal's name, a part's, a request's line and who did something are a person's words: the read leaves them out for everybody but an
 * operator, and a goal without its name is "a goal" here.
 */
import { goalSlackWords, dayWords } from "./goal-part.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { count, plural } from "./panels/common.mjs";
import { shortRefOf } from "./roadmap-status.mjs";
import { clockHtml, dayText } from "./when.mjs";

export const DAY_MS = 86_400_000;
/** The most lines a story holds on a page; the rest are behind a link (design/system/README.md, "A calm page"). */
export const STORY_SHOWN = 8;
/** Each state's class, icon, tone and word. `person` for a reader who can do nothing about it. */
const LOOKS = Object.freeze({
  waits: Object.freeze(["you", "comment", "parked", "Waits for you"]), late: Object.freeze(["late", "clock", "failed", "Late"]), work: Object.freeze(["work", "running", "running", "Being worked on"]),
  none: Object.freeze(["no", "clock", "idle", "Not started"]), reached: Object.freeze(["reached", "done", "ok", "Reached"]), ended: Object.freeze(["no", "cancel", "idle", "Ended"]),
});
/** The state a page draws a goal in: an ended one is ended, whatever its parts say. */
export const stateOf = (g) => (g.ended !== undefined ? "ended" : g.state);
export const stateWord = (state, operator = true) => (state === "waits" && !operator ? "Waits for a person" : LOOKS[state][3]);
export function goalMark(state, operator = true) {
  const [cls, icon, tone] = LOOKS[state];
  const word = stateWord(state, operator);
  return html`<i class="gl-m gl-m--${cls} tone-${tone}" role="img" aria-label="${word}" title="${word}">${ui.icon(icon, { size: "sm" })}</i>`;
}
export const nameOf = (g) => (g === null || g === undefined ? "a goal that is gone" : g.name ?? "a goal");
const first = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** A goal's day and slack in one line: "By 8 Jan, 2 days of slack", "Reached since 7 Dec", "No day". */
export function dayLine(g, today, { by = "By" } = {}) {
  if (g.ended !== undefined) return "Ended";
  if (g.state === "reached") return g.since === null ? "Reached" : `Reached since ${dayText(g.since, today * DAY_MS)}`;
  if (g.days !== undefined) return `${g.days.map((d) => dayWords(d, today)).join(" or ")}, ${goalSlackWords(g.slack)}`;
  if (g.day === null) return "No day";
  return `${by} ${dayWords(g.day, today)}, ${goalSlackWords(g.slack)}`;
}
export const isLate = (g) => g.ended === undefined && g.state !== "reached" && ((g.slack.days !== null && g.slack.days < 0) || g.slack.word === "later");

const STATE_FIRST = ["late", "waits", "work", "none", "reached", "ended"];
/**
 * A goal as a line of a list that opens it: its name and day, the marks of its subgoals with those that need a look first (its own mark where it has
 * none), and under them the projects that work toward it, its days of slack and how many of its subgoals are reached. `by` the goals by id, `tag`
 * draws a project.
 */
export function goalRow(g, { by, operator, today, tag }) {
  const subs = g.subgoals.map((id) => by.get(id)).filter((x) => x !== undefined).sort((a, b) => STATE_FIRST.indexOf(stateOf(a)) - STATE_FIRST.indexOf(stateOf(b)));
  const open = g.ended === undefined && g.state !== "reached" && (g.day !== null || g.days !== undefined);
  const day = !open ? dayLine(g, today) : `By ${g.days === undefined ? dayWords(g.day, today) : g.days.map((d) => dayWords(d, today)).join(" or ")}`;
  const marks = subs.length === 0 ? goalMark(stateOf(g), operator) : subs.map((x) => goalMark(stateOf(x), operator));
  const reached = subs.length === 0 ? null : html`<span>${count(subs.filter((x) => stateOf(x) === "reached").length)} of ${count(subs.length)} reached</span>`;
  return html`<li><a class="gl-row" href="${hrefOf("goal", { id: g.id })}"><span class="gl-row__n"><b>${operator && g.name !== null ? g.name : "A goal"}</b><small>${day}</small></span><span class="gl-ms">${marks}</span><span class="gl-row__s"><span class="gl-ps">${g.projects.map((id) => tag(id))}</span>${open ? html`<span>${goalSlackWords(g.slack)}</span>` : null}${reached}</span></a></li>`;
}

// ---- over time ----------------------------------------------------------------------------------------------------------------

const BACK_MAX = 120, AHEAD_MAX = 180, SPAN_MIN = 28;
const dayOf = (ms) => Math.floor(ms / DAY_MS);
const numberOf = (date) => dayOf(Date.parse(`${date}T00:00:00Z`));
/** The days the chart runs over: from the first thing known of the goals to the last of their days, at most four months back and six ahead. `at(day)` where a day stands, in per cent. */
export function axisOf(goals, today) {
  const began = goals.flatMap((g) => g.spans.slice(0, 1).map(([, at]) => dayOf(at)));
  const ends = goals.filter((g) => g.state !== "reached" && g.ended === undefined && g.day !== null).map((g) => numberOf(g.day));
  const from = Math.max(today - BACK_MAX, Math.min(today - SPAN_MIN, ...began));
  const to = Math.min(today + AHEAD_MAX, Math.max(today + SPAN_MIN, ...ends.map((d) => d + 4)));
  const at = (day) => (Math.min(to, Math.max(from, day)) - from) / (to - from) * 100;
  const months = [];
  const start = new Date(from * DAY_MS);
  for (let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)); dayOf(m.getTime()) < to; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) months.push(dayOf(m.getTime()));
  return { from, to, today, at, months };
}
const n = (v) => ui.svgNum(v, 0, 100, 2);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthOf = (day) => MONTHS[new Date(day * DAY_MS).getUTCMonth()];
/** The months over the rows. */
export function axisRow(axis) {
  const { months, at, from } = axis;
  // The first month's name needs room before the next one's.
  const lead = months.length === 0 || at(months[0]) > 7 ? html`<text x="0.2%" y="13">${monthOf(from)}</text>` : null;
  return html`<li class="gt-h" aria-hidden="true"><span></span><svg class="gt-x" height="20" aria-hidden="true">${lead}${months.filter((m) => at(m) < 96).map((m) => html`<text x="${n(at(m) + 0.6)}%" y="13">${monthOf(m)}</text>`)}</svg><span></span></li>`;
}

/** What a mark on a bar is of: its shape, and what it says. */
const MARK_PATHS = Object.freeze({ reached: "M-3.4 .2l2.3 2.4 4.4-4.8", back: "M-2.6-2.6l5.2 5.2M2.6-2.6l-5.2 5.2", moved: "M-2.8 0h5M.4-2.4l2.4 2.4-2.4 2.4", you: "M0-3.4v3.6M0 3v.2", made: "M0-3v6M-3 0h6" });
const MARK_WORDS = Object.freeze({ reached: "reached", back: "it went back, or got late", moved: "its day moved", you: "it waited for you", made: "it was made" });
const MARK_ICONS = Object.freeze({ reached: ["done", "ok"], back: ["failed", "failed"], moved: ["clock", "idle"], you: ["comment", "parked"], made: ["plus", "idle"] });
/** The mark of a line of a story: which of the five shapes. */
const KIND_MARK = Object.freeze({ made: "made", ended: "back", again: "made", reached: "reached", back: "back", late: "back", intime: "reached", day: "moved", waits: "you", waited: "reached", slack: "moved", done: "reached", helps: "made", unhelps: "moved", words: "moved" });
export const markOf = (e) => (e.k === "part" ? (e.to === "broke" ? "back" : "reached") : KIND_MARK[e.k]);
/** What of a story stands on the bar: the five things a person looks for, and no line for each small change. */
const ON_BAR = new Set(["made", "reached", "back", "late", "day", "waits"]);
const wordOfMark = (mark, operator) => (mark === "you" && !operator ? "it waited for a person" : MARK_WORDS[mark]);
const markAt = (mark, x, title) => html`<svg x="${x}" y="16" overflow="visible"><g class="gt-e gt-e--${mark}"><title>${title}</title><circle r="7.5"/><path d="${MARK_PATHS[mark]}"/></g></svg>`;

/** What a goal was from day to day until now, then dashed to its own day. `events` its lines, the newest first. */
export function lifeSvg(g, axis, events, operator) {
  const { at, today, from } = axis;
  const spans = g.spans.map(([state, ms]) => [state, dayOf(ms)]);
  const bars = spans.map(([state, day], i) => [state, day, spans[i + 1]?.[1] ?? today]).filter(([, , end], i) => end >= from || i === spans.length - 1);
  const [now, open] = [at(today), stateOf(g) !== "reached" && g.ended === undefined && g.day !== null];
  const end = open ? at(numberOf(g.day)) : 0;
  const seen = new Set();
  const marks = events.filter((e) => ON_BAR.has(e.k) && dayOf(e.at) >= from).filter((e) => { const key = `${markOf(e)} ${dayOf(e.at)}`; return seen.has(key) ? false : seen.add(key); }).reverse();
  const says = [...bars.map(([state, day]) => `${stateWord(state, operator).toLowerCase()} from ${dayText(day * DAY_MS, today * DAY_MS)}`), ...(g.day === null ? [] : [`its day is ${dayWords(g.day, today)}`])].join(", ") || "nothing is known of it before today";
  return html`<svg class="gt-x" height="32" role="img" aria-label="${first(nameOf(g))}: ${says}">${axis.months.map((m) => html`<line class="gt-m" x1="${n(at(m))}%" x2="${n(at(m))}%" y1="0" y2="32"/>`)}${bars.map(([state, a, b]) => html`<rect class="gt-b gt-b--${LOOKS[state][0]}" x="${n(Math.min(at(a), 98.6))}%" y="11" width="${n(Math.max(at(b) - at(a), 1.4))}%" height="10" rx="5"/>`)}${!open ? null : html`${end > now ? html`<rect class="gt-d" x="${n(now)}%" y="11.5" width="${n(end - now)}%" height="9" rx="4.5"/>` : null}<rect class="gt-f${isLate(g) ? " gt-f--late" : ""}" x="${n(Math.min(end, 99.6))}%" y="6" width="3" height="20" rx="1.5"/>`}<line class="gt-n" x1="${n(now)}%" x2="${n(now)}%" y1="0" y2="32"/>${marks.map((e) => markAt(markOf(e), `${n(at(dayOf(e.at)))}%`, `${dayText(e.at, today * DAY_MS)}: ${wordOfMark(markOf(e), operator)}`))}</svg>`;
}
/** What the marks mean. */
export const marksKey = (operator) => html`<p class="gt-key">${Object.keys(MARK_WORDS).map((mark) => html`<span><svg width="16" height="16" aria-hidden="true"><svg x="8" y="8" overflow="visible"><g class="gt-e gt-e--${mark}"><circle r="7.5"/><path d="${MARK_PATHS[mark]}"/></g></svg></svg>${wordOfMark(mark, operator)}</span>`)}<span><i class="gt-kd"></i>its day</span><span><i class="gt-kn"></i>today</span></p>`;

/** The right end of a row: its day over its slack. */
export function dayCell(g, today) {
  const [day, slack] = g.ended !== undefined ? ["Ended", dayText(g.ended.at, today * DAY_MS)] : g.state === "reached" ? ["Reached", g.since === null ? "" : `since ${dayText(g.since, today * DAY_MS)}`]
    : g.days !== undefined ? [g.days.map((d) => dayWords(d, today)).join(" or "), goalSlackWords(g.slack)] : g.day === null ? ["No day", ""] : [dayWords(g.day, today), goalSlackWords(g.slack)];
  return html`<span class="gt-s${isLate(g) ? " tone-attention" : ""}"><b>${day}</b>${slack}</span>`;
}

// ---- what happened ------------------------------------------------------------------------------------------------------------

const markWords = (mark) => (typeof mark === "number" ? goalSlackWords({ word: "slack", days: mark }) : goalSlackWords({ word: mark, days: null }));
/** A slack before and after: "10 to 7 days", or each in words where one is no number of days to spare. */
export function slackPair(pair) {
  if (!Array.isArray(pair)) return null;
  const [was, now] = pair;
  if (now === null || was === now) return null;
  if (was === null) return markWords(now);
  return [was, now].every((v) => typeof v === "number" && v >= 0) ? `${was} to ${plural(now, "day")}` : `${markWords(was)}, then ${markWords(now)}`;
}
/** What it did to a goal it helps: how many of its subgoals are reached now, or its slack. */
const aboveWords = (row, by) => `${first(nameOf(by.get(row.goal)))}: ${row.count === undefined ? slackPair(row.slack) : `${row.count[0]} of ${row.count[1]}`}`;
const waitedWords = (ms) => (ms < 3_600_000 ? "in under an hour" : ms < DAY_MS ? `after ${plural(Math.floor(ms / 3_600_000), "hour")}` : `after ${plural(Math.floor(ms / DAY_MS), "day")}`);
const pullsWords = (pulls, short) => (pulls?.length > 0 ? `after ${pulls.map((ref) => short(ref)).join(", ")}` : null);
/** A reference as short as the repositories of every project together let it be read without doubt: a goal's tasks can be of several projects. */
export function shortOf(snapshot) {
  const projects = snapshot?.projects?.projects;
  const members = (Array.isArray(projects) ? projects : []).flatMap((p) => (Array.isArray(p?.members) ? p.members : []));
  return (ref) => shortRefOf(ref, members);
}

/**
 * One line of a story in words, `{ title, text, effect }`. `own` where it stands on its goal's own page, which has the goal's name already. `by` the goals by id, `parts` the
 * parts' names by `project/part`, `titles` the tasks' titles by reference, `short` a
 * reference as the page draws it (`shortOf`).
 */
export function eventWords(e, { own = false, by, parts = new Map(), titles = {}, short = (ref) => ref, today, operator }) {
  const who = e.by ?? (e.role === "plan" ? "A plan" : e.role === "person" ? "Somebody" : "pi");
  const name = own ? "it" : nameOf(by.get(e.goal));
  const It = first(name);
  const task = e.ref === undefined ? null : titles[e.ref] ?? short(e.ref);
  const part = typeof e.on === "string" && e.on.includes("/") ? parts.get(e.on) ?? `a part of ${e.on.split("/")[0]}` : null;
  const other = part === null && e.on !== undefined ? nameOf(by.get(e.on)) : null;
  const day = (d) => (d === null || d === undefined ? "no day" : dayWords(d, today));
  const said = {
    made: () => [`${who} made ${own ? "this goal" : name}`, null],
    ended: () => [`${who} ended ${own ? "this goal" : name}`, null],
    again: () => [`${who} went on with ${own ? "this goal" : name}`, null],
    reached: () => [`${It} is reached`, e.role === "person" ? `${who} said so` : part !== null ? `${part} is proven` : other !== null ? `${other} is reached` : pullsWords(e.pulls, short)],
    back: () => [`${It} is not reached any more`, part !== null ? `${part} broke` : other !== null ? `${other} is not reached` : e.role === "person" ? `${who} took it back` : task],
    part: () => [`${first(part ?? "a part")} ${e.to === "broke" ? "broke" : "is proven"}`, [own ? null : `for ${name}`, pullsWords(e.pulls, short)].filter((w) => w !== null).join(", ") || null],
    late: () => [`${It} is late`, task],
    intime: () => [`${It} is on time again`, task],
    day: () => [`${who} moved ${own ? "its day" : name}`, `from ${day(e.from)} to ${day(e.to)}`],
    waits: () => [`${It} waits for ${operator ? "you" : "a person"}`, e.line ?? task],
    waited: () => [`${It} has its answer`, e.ms === undefined ? null : waitedWords(e.ms)],
    slack: () => [e.role === "person" ? `${who} changed what it needs` : task === null ? (Array.isArray(e.slack) && e.slack.includes("unknown") ? `What is known of ${own ? "its work" : name} changed` : Array.isArray(e.slack) && e.slack.some((s) => typeof s !== "number") ? "Its work changed" : "Its forecast changed") : `${task} changed its forecast`, null],
    done: () => [`${task ?? "A task"} is done`, null],
    helps: () => [`${who} let ${name} help ${other ?? "a goal"}`, null],
    unhelps: () => [`${It} no longer helps ${other ?? "a goal"}`, null],
    words: () => [`${who} changed what ${own ? "it" : name} says`, null],
  }[e.k]();
  const mine = slackPair(e.slack);
  const above = (e.above ?? []).map((row) => aboveWords(row, by)).filter((w) => !w.endsWith(": null"));
  return { title: said[0], text: said[1], effect: own ? mine ?? above[0] ?? null : above.length > 0 ? `${above[0]}${above.length > 1 ? ` and ${count(above.length - 1)} more` : ""}` : mine };
}

/** The lines of a story, the newest first. `ctx` as `eventWords` takes it. */
export function storyList(events, ctx) {
  const now = ctx.now;
  return html`<ul class="ha">${events.map((e) => {
    const { title, text, effect } = eventWords(e, ctx);
    const mark = markOf(e);
    const [icon, tone] = MARK_ICONS[mark];
    // On a goal's own page a line goes to the task it is about, else nowhere; on Goals to the goal.
    const href = ctx.own ? (e.ref === undefined ? null : hrefOf("task", { item: e.ref })) : ctx.by.has(e.goal) ? hrefOf("goal", { id: e.goal }) : null;
    return html`<li><a${href === null ? null : html` href="${href}"`}>${clockHtml(e.at, now)}<i class="gl-m gl-m--ev tone-${tone}" role="img" aria-label="${wordOfMark(mark, ctx.operator)}">${ui.icon(icon, { size: "sm" })}</i><span><b>${title}</b>${text === null ? null : html`<small>${text}</small>`}</span>${effect === null ? null : html`<em>${effect}</em>`}</a></li>`;
  })}</ul>`;
}

/** A goal's days of slack, a step for each day it was another: `kept` the store's (`{ day, slack }`). Null where no day has a number. */
export function slackSvg(kept, { today, day }) {
  const days = kept.map((d) => ({ day: numberOf(d.day), slack: d.slack })).sort((x, y) => x.day - y.day);
  const rows = days.filter((d, i) => i === 0 || d.slack !== days[i - 1].slack);
  const numbers = rows.filter((r) => typeof r.slack === "number");
  if (numbers.length === 0) return null;
  const [a, b] = [rows[0].day, Math.max(today + 1, day === null ? 0 : numberOf(day))];
  const most = Math.max(5, ...numbers.map((r) => r.slack)) * 1.08;
  const x = (d) => (Math.min(b, d) - a) / Math.max(1, b - a) * 100;
  const high = (v) => Math.max(3, Math.max(0, v) / most * 78);
  // A number stands on its step where there is room for it before the next one.
  let last = -10;
  const steps = rows.map((r, i) => {
    if (typeof r.slack !== "number") return null;
    const left = x(r.day), width = Math.max(x(rows[i + 1]?.day ?? today + 1) - left - 0.35, 0.8), h = high(r.slack);
    const text = left - last > 6 ? ((last = left), html`<text class="sk-t" x="${n(left + 0.8)}%" y="${ui.svgNum(86 - h, 0, 112)}">${String(r.slack)}</text>`) : null;
    return html`<rect class="sk-b${r.slack < 5 ? " sk-b--low" : ""}" x="${n(Math.min(left, 99))}%" y="${ui.svgNum(92 - h, 0, 112)}" width="${n(width)}%" height="${ui.svgNum(h, 0, 112)}" rx="3"/>${text}`;
  });
  const label = (d, words, anchor = null) => html`<text class="sk-a" x="${n(x(d))}%" y="108"${anchor === null ? null : html` text-anchor="${anchor}"`}>${words}</text>`;
  const says = rows.map((r) => `${typeof r.slack === "number" ? r.slack : markWords(r.slack)} from ${dayText(r.day * DAY_MS, today * DAY_MS)}`).join(", ");
  return html`<svg class="gt-x sk" height="112" role="img" aria-label="Days of slack: ${says}"><line class="gt-m" x1="0" x2="100%" y1="92" y2="92"/>${steps}${x(today) > 14 ? label(a, dayText(a * DAY_MS, today * DAY_MS)) : null}${label(today, "today", x(today) > 90 ? "end" : null)}${day !== null && x(today) < 80 ? label(b, dayWords(day, today), "end") : null}</svg>`;
}
