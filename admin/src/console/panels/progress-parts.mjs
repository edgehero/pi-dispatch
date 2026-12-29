/**
 * The parts of a project as lines and marks (issue #1668, the WorkProgressCalm card), drawn one way on the project's Progress tab, its Overview,
 * Projects and Home. PURE, over `progressShown` and `partsNowShown` (progress-view.mjs): nothing is counted here.
 *
 * A STATE IS NEVER ITS COLOUR ALONE: each block has its mark, its line says every state in words to a reader of the screen, and the state now
 * stands beside it as a word. A week nobody knows is a gap that says so, and is never drawn as Not started.
 */
import { PART_WORKS } from "@edgehero/pi-dispatch/part-state";
import { partNow } from "@edgehero/pi-dispatch/progress-record";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { partsNowCounts } from "../../progress-view.mjs";
import { plural } from "./common.mjs";

/** Each state by the card's own key: `[key, icon, tone, word]`. `before`, `unknown` and `unread` are a week's, where it has no states. */
export const PART_LOOKS = Object.freeze({
  none: ["0", null, null, "Not started"], planned: ["1", "clock", "idle", "Planned"], building: ["2", "running", "running", "Being built"], works: ["3", "done", "ok", "Works"], proven: ["4", "proven", "ok", "Proven"],
  broke: ["x", "failed", "failed", "Broke"], before: ["q", null, null, "Not known"], unknown: ["q", null, null, "Not known"], unread: ["u", null, null, "Could not be read"],
});
const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
/** A week's Monday, `2 Nov`; the year too where it is not this one's. */
export const mondayText = (week, now = null) => `${Number(week.slice(8))} ${MONTHS[Number(week.slice(5, 7)) - 1]}${now !== null && now.slice(0, 4) !== week.slice(0, 4) ? ` ${week.slice(0, 4)}` : ""}`;
/** The day of an instant on the console's own calendar, the one its weeks are cut by. */
export function dayIn(ms, zone, now = null) {
  const at = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(ms).map((p) => [p.type, p.value]));
  return mondayText(`${at.year}-${at.month}-${at.day}`, now);
}
export const toneOf = (state) => (PART_LOOKS[state][2] === null ? "" : ` tone-${PART_LOOKS[state][2]}`);
const glyphOf = (state) => (PART_LOOKS[state][1] === null ? null : ui.icon(PART_LOOKS[state][1], { size: "sm" }));
const wordOf = (state) => PART_LOOKS[state][3];
export const weekLink = (project, week, { range = null } = {}) => `${hrefOf("project-progress", { id: project, week, ...(range === null ? {} : { range }) })}#p-wpgc-week`;

/** What each week was for the part `id`: a state, or why there is none. One that was not a part yet in a week that is known is `before`. */
const statesOf = (weeks, id) => weeks.map((w) => (w.state !== "ready" ? w.state : ((p) => (p === undefined ? "before" : p.state ?? "unread"))(w.parts.find((p) => p.id === id))));
/** The most parts a line of them names; the rest are a number. */
export const CHIPS_SHOWN = 12;
/** Each part with how it stands, what broke first, then what is not done yet. */
export function partChips(weeks) {
  const at = (part) => (part.state === null ? "unread" : partNow(part));
  const order = ["broke", "unread", "building", "planned", "none", "works", "proven"];
  const parts = [...partsHere(weeks)].sort((a, b) => order.indexOf(at(a)) - order.indexOf(at(b)));
  return html`<ul class="wk">${parts.slice(0, CHIPS_SHOWN).map((part) => html`<li><i class="pg-s pg-s--${PART_LOOKS[at(part)][0]}${toneOf(at(part))}" role="img" aria-label="${wordOf(at(part))}" title="${wordOf(at(part))}">${glyphOf(at(part))}</i>${part.name}</li>`)}${parts.length > CHIPS_SHOWN ? html`<li>and ${String(parts.length - CHIPS_SHOWN)} more</li>` : null}</ul>`;
}
/** The parts to draw, by the running week: the ones a person has named, in their own order. */
export const partsHere = (weeks) => weeks.at(-1)?.parts ?? [];

function runsOf(states) {
  const out = [];
  for (const [i, state] of states.entries()) {
    const last = out.at(-1);
    if (last !== undefined && PART_LOOKS[last.state][0] === PART_LOOKS[state][0]) last.n += 1;
    else out.push({ state, at: i, n: 1 });
  }
  return out;
}

/** One part: a block for each state, as long as it lasted, and what it is now with `more` under it. */
function lane(part, weeks, { small, now, zone, more = null, href = null }) {
  const states = statesOf(weeks, part.id);
  const words = small ? 4 : weeks.length > 10 ? 8 : 2;
  const runs = runsOf(states);
  const said = `${part.name}: ${runs.map((r) => `${wordOf(r.state).toLowerCase()} from ${mondayText(weeks[r.at].week, now)}`).join(", ")}`;
  const blocks = runs.map(({ state, n }) => html`<i class="pg-s pg-s--${PART_LOOKS[state][0]}${toneOf(state)} pg-w${n}">${glyphOf(state)}${PART_LOOKS[state][1] !== null && n >= words ? html`<b>${wordOf(state)}</b>` : null}</i>`);
  const at = part.state === null ? "unread" : partNow(part);
  const name = href === null ? html`<span class="pg-n">${part.name}</span>` : html`<a class="pg-n" href="${href}">${part.name}</a>`;
  return html`<li class="pg-r">${name}<span class="pg-b${weeks.length > 10 ? " pg-b--y" : ""}" role="img" aria-label="${said}">${blocks}</span><span class="pg-now${toneOf(at)}">${glyphOf(at)}<span><b>${wordOf(at)}</b><small>${more ?? sinceText(part, zone, now)}</small></span></span></li>`;
}
/** Under the state now: since when, and what else is known of it. */
export function sinceText(part, zone, now) {
  if (part.state === null) return "what is kept of it did not answer";
  if (part.untested !== undefined) return part.untested.since === null ? "no test has said anything of it" : `not tested since ${dayIn(part.untested.since, zone, now)}`;
  if (part.open > 0 && PART_WORKS.includes(partNow(part))) return `${plural(part.open, "task")} still open`;
  const at = part.ended === undefined ? part.since : part.fixed?.at ?? part.since;
  const since = Number.isSafeInteger(at) ? `since ${dayIn(at, zone, now)}` : "";
  return part.by !== undefined && partNow(part) === "works" ? `${part.by} marked it, ${since}` : since;
}
/** Every part's line. `hrefFor` where a part's name leads. */
export const partLines = (weeks, { small = false, now, zone, hrefFor = () => null }) => html`<ul class="pg-rs${small ? " pg-rs--sm" : ""}">${partsHere(weeks).map((p) => lane(p, weeks, { small, now, zone, href: hrefFor(p) }))}</ul>`;

/** The weeks over the lines, each a link that opens it; in a year one date over every four weeks, without its year: no day is there twice. */
export function weeksHead(project, weeks, { on = null, small = false, now }) {
  const year = weeks.length > 10;
  const last = weeks.length - 1;
  const cell = (w, i, span) => html`<a class="pg-wk${w.week === on ? " pg-wk--on" : ""}${(year ? i % 12 !== 0 : i % 2 === 1) ? " pg-wk--odd" : ""}${small && i % 3 !== 0 ? " pg-wk--off" : ""}${span > 1 ? ` pg-w${span}` : ""}" href="${weekLink(project, w.week, { range: year ? "year" : null })}"${w.week === on ? html` aria-current="date"` : null}>${i === last && !small ? "This week" : mondayText(w.week, year ? null : now)}</a>`;
  const cells = year ? weeks.flatMap((w, i) => (i % 4 === 0 ? [cell(w, i, Math.min(4, weeks.length - i))] : [])) : weeks.map((w, i) => cell(w, i, 1));
  return html`<div class="pg-r pg-r--h${small ? " pg-r--sm" : ""}"><span class="pg-n">Week of</span><span class="pg-b${year ? " pg-b--y" : ""}">${cells}</span><span class="pg-now">Now</span></div>`;
}

export const partsKey = () => html`<p class="pg-k">${["planned", "building", "works", "proven", "broke"].map((state) => html`<span><i class="pg-s pg-s--${PART_LOOKS[state][0]}${toneOf(state)}">${glyphOf(state)}</i>${wordOf(state)}</span>`)}</p>`;

const ORDER = Object.freeze(["broke", "proven", "works", "building", "planned", "none", "unread"]);
/**
 * One mark for each part by its state now, the ones that matter first. `parts` by name for an operator; without it `counts`, whose marks say how
 * many are in each state and name none.
 */
export function partMarks({ parts = null, counts }) {
  const rows = parts === null ? ORDER.flatMap((state) => Array.from({ length: counts[state] ?? 0 }, () => ({ state }))) : parts.map((p) => ({ name: p.name, state: p.state ?? "unread" })).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const said = parts === null ? countsText(counts) : rows.map((r) => `${r.name} ${wordOf(r.state).toLowerCase()}`).join(", ");
  return html`<span class="pg-ms" role="img" aria-label="${said}">${rows.map((r) => html`<i class="pg-s pg-s--${PART_LOOKS[r.state][0]}${toneOf(r.state)}">${glyphOf(r.state)}</i>`)}</span>`;
}
/** How many parts are in each state, in words: "2 proven, 1 broke". */
export const countsText = (counts) => ORDER.filter((state) => counts[state] > 0).map((state) => `${counts[state]} ${wordOf(state).toLowerCase()}`).join(", ") || "no part";
/** "4 of 6 parts work", and "at least" where one could not be read: the one sentence of all four pages. */
export const workText = ({ works, of, unread }) => `${unread > 0 ? "at least " : ""}${works} of ${plural(of, "part")} ${of === 1 ? "works" : "work"}`;
const IS = Object.freeze({ planned: "is planned", building: "is being built", works: "works", proven: "is proven", broke: "broke" });
/** What Projects and Home say under it: the newest change to an operator, and to anyone else how many are in each state. `now` one of `partsNowShown`'s projects. */
export const latestText = (now, zone, week = null) => (now.parts === undefined ? countsText(now.counts) : now.latest === null ? "No part has moved yet." : `${now.latest.name} ${IS[now.latest.state]}${now.latest.state === "broke" ? " on" : " since"} ${dayIn(now.latest.since, zone, week)}`);

/** (`brief` leaves out under a picture who kept it, which its words for a reader keep.) A week's picture, a frame that says there is none, or one that says its machine is away. `live` the machines that answer now, or null where that is not known. */
export function weekPicture(w, { project, caption = null, live = null, brief = false }) {
  const p = w?.picture ?? null;
  const under = (words, joint = ". ") => html`<figcaption>${caption === null ? null : html`${caption}${joint}`}${words}</figcaption>`;
  const empty = (words) => html`<figure class="pg-f"><svg class="pg-pic" viewBox="0 0 160 100" aria-hidden="true"><rect class="pg-i0" x=".5" y=".5" width="159" height="99" rx="8"/></svg>${under(words)}</figure>`;
  if (p === null) return empty(w?.state === "unread" ? "This week could not be read" : w?.state === "before" || w?.state === "unknown" ? "Not known" : "No picture");
  if (live !== null && !live.has(p.host)) return empty(brief ? `on ${p.host}, which does not answer now` : `${p.host} keeps this picture, and does not answer now`);
  const from = p.by !== undefined ? `a photo ${p.by} added` : p.what !== undefined ? `kept by ${p.what}` : "kept by a test of main";
  return html`<figure class="pg-f"><img class="pg-pic" src="${p.href}" alt="${project} in the week of ${mondayText(w.week)}, ${from}" data-week-picture="${`${p.host} keeps this picture, and it could not be read now`}">${under(brief ? null : from, brief ? null : ", ")}</figure>`;
}

// ---- in short: a project's card -------------------------------------------------------------------------------------

/** The parts of every project now, as this reader may have them; null where this console reads none. */
const nowOf = (view) => ((value) => (value === null ? null : view?.role === "operator" ? value : partsNowCounts(value)))(view?.data?.partsNow ?? null);
const nowHtml = (view, got, now) => html`<div class="pg-pc">${partMarks({ parts: now.parts ?? null, counts: now.counts })}<span><b>${workText(now.work)}</b><small>${latestText(now, got.zone)}</small></span></div>`;

/** On a project's line on Projects: a mark for each part, which opens its Progress. `act` whether this reader may name parts, `words` what the page says where there are none. */
export function projectPartsCell(view, id, { act = false, words }) {
  const got = nowOf(view);
  if (got === null) return null;
  const now = got.state === "read" ? got.projects[id] ?? null : null;
  if (got.state !== "read") return html`<span class="pcn">${words.unknown}</span>`;
  if (now === null) return act ? html`<a class="link" href="${hrefOf("project-progress", { id, open: "add" })}#p-wpgc-parts">${words.nameParts}</a>` : html`<span class="pcn">${words.noParts}</span>`;
  return html`<a class="pcm" href="${hrefOf("project-progress", { id })}" title="${workText(now.work)}">${partMarks({ parts: now.parts ?? null, counts: now.counts })}</a>`;
}
