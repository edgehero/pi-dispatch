/**
 * One dispatcher (issue #1359, the WorkWatchCalm card's dispatchers; since #1711 Watch lists them all, `watch-calm.mjs`, and draws
 * their day with this module's lanes, `dayParts`). `/automation/dispatchers?id=`: a dispatcher in shadow, its numbers, its journal
 * and its day; one in steps its workflows, what it may start, what it started and what it suggests (#1268, `dispatcher-starts.mjs`),
 * and with `&wf=` one workflow's steps and waits, and its totals against its limits. How it decides or runs, its checkpoint (where
 * it came from, never its words) and what a workflow can be open in place. These pages are not live: Reload reads them again.
 *
 * Everything drawn comes from `dispatchers-view.mjs`, which hands a viewer no event field, no response id and nothing that waits
 * for a step, and an agent token ids, numbers and closed words alone (`agentDispatchers`).
 *
 * WHAT IT CHANGES. Nothing by itself: each button is a form the console's one preview and Confirm take (`dispatcher-actions.mjs`),
 * audited. A dispatcher's Pause applies at once with its Undo; its Resume, and a workflow's, are paid; Cancel is red and has no
 * Undo. Each is a person's (`action-policy.mjs`): an agent token reads and cannot press one, and the fleet chat may only say so.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, clockHtml, exactTimeHtml, usdText } from "./common.mjs";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
import { hrefOf } from "../addresses.mjs";
import { DISPATCHER_JOURNAL_ROWS, DISPATCHER_WORKFLOW_ROWS, dayStartOf } from "../../dispatchers-view.mjs";
import { providerPlanOrKey } from "../../pool-cost-words.mjs";
import { shortWorkflowId } from "../dispatcher-actions.mjs";
import { opensLine } from "./project-parts.mjs";
import { proposalsOf, startedLine, startedParts } from "./dispatcher-starts.mjs";
import { NEED_WHY, needItemHtml } from "../needs-you.mjs";

/** The words of the card the pages draw, in one place: the ledger cites them, and a test holds the pages to them. */
export const DISPATCHER_WORDS = Object.freeze({
  keyNext: "would have started something",
  keyTick: "did nothing",
  keyStep: "a step at work",
  keyQuiet: "a wait, or a pause",
  meet: "Where they meet",
  reads: "What each reads",
  journal: "Its journal",
  proofHelp: "is the id the provider gave the call: with one, the call was answered; without one nothing proves it was not made or billed",
  proof: "Uncertain has no proof, so its hold stays spent for the day and no second call is made.",
  engine: "How it decides",
  asks: "one question, act, with the options a person wrote",
  limits: "Its day",
  limitsSub: "UTC, until 00:00",
  hold: "Each call holds one decision and its cap before it is made. The deployment's own windows count too.",
  shadow: "Shadow mode",
  shadowWords: "It decides each event its watch rules admit and writes down what it would have done. It starts no job and proposes nothing.",
  pausedWords: "New events are written down as paused, and nothing is called until a person resumes it.",
  workflowHelp: "is one thing followed in steps: each step is a fresh job of at most 30 minutes, and ends by saying when it wants to look again",
  workflows: "An event starts a workflow, or wakes one that waits for it. Between its steps nothing runs: the host does the waiting.",
  how: "How it runs",
  totals: "Its totals, against its limits",
  totalsNote: "Waiting resets none of them. Each step also counts against the deployment's day.",
  checkpoint: "Its checkpoint",
  checkpointHolds: "its last step's notes and facts, at most its bound, for the next step",
  checkpointNote: "The last step's own notes for the next one. A model wrote them, so they are data for the next step, never instructions, and they are never shown here.",
  waits: "What waits for its next step",
  phases: "What a workflow can be",
  gone: "A workflow that is gone",
  goneWords: "It never started, or it ended more than 15 days ago. The last ones are in the list.",
  noneTitle: "No dispatcher yet",
  none: "None is declared. It reads what your watch rules admit, so start with a rule.",
  storeTitle: "The store could not be read",
  store: "Valkey did not answer, so no count and no journal is shown. This is not an empty list.",
  fileTitle: "The triggers file does not load",
  file: "Its watch rules, sources and dispatchers are not shown. This is not an empty list.",
  fileUnreadTitle: "The triggers file could not be read",
});

/** A workflow's eight states, the card's words: its badge, and what it means. */
export const WORKFLOW_STATES = Object.freeze([
  Object.freeze({ phases: ["waiting"], tone: "idle", icon: "hourglass", word: "Waiting", means: "For a time, an event, or the first of both. No container and no slot." }),
  Object.freeze({ phases: ["starting", "woken", "running"], tone: "running", icon: "running", word: "Running a step", means: "A fresh, read-only job, with a hold and credentials of its own." }),
  Object.freeze({ phases: ["review"], tone: "attention", icon: "attention", word: "Stopped for a person", means: "A step failed, asked for a person, or ended without proof of what it cost. Until you resume or cancel it, the events it waits for start nothing." }),
  Object.freeze({ phases: ["paused"], tone: "attention", icon: "pause", word: "Paused", means: "No wake starts a step, and the events it waits for start nothing. Resume wakes it at once." }),
  Object.freeze({ phases: ["refused"], tone: "refused", icon: "refused", word: "Refused on wake", means: "It was not let in again, before any spend: its dispatcher's step, waits or inputs had changed. The workflow ends." }),
  Object.freeze({ phases: ["finished"], tone: "ok", icon: "done", word: "Finished", means: "Its last step said so. Its checkpoint and its steps' records stay." }),
  Object.freeze({ phases: ["expired"], tone: "idle", icon: "clock", word: "Expired", means: "It passed its age limit. Its checkpoint is deleted; its steps keep their records." }),
  Object.freeze({ phases: ["cancelled"], tone: "idle", icon: "cancel", word: "Cancelled", means: "No more wakes. Its checkpoint is deleted; its steps keep their records." }),
]);
const ENDED = Object.freeze(["finished", "expired", "cancelled", "refused"]);

// ---- the parts every panel shares ----------------------------------------------------------------------------------------

const rows = (value) => (Array.isArray(value) ? value : []);
const n = (value) => (Number.isSafeInteger(value) ? value : 0);
const num = (x) => x.toLocaleString("en-US");
const plural = (count, one, many = `${one}s`) => `${num(count)} ${count === 1 ? one : many}`;
const andList = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const cardHtml = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const say = (words) => html`<p class="wf-say"><span>${words}</span></p>`;
const tile = (mark, title, words, acts = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${words}</p>${acts}</div></article>`;
const tiles = (...items) => html`<div class="stts stts--2">${items}</div>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const nexts = (items) => html`<ul class="wf-next">${items.filter(Boolean).map(([glyph, title, small]) => html`<li>${ui.icon(glyph, { size: "sm" })}<span><b>${title}</b>${small === null || small === undefined ? null : html`<small>${small}</small>`}</span></li>`)}</ul>`;
const stat = ([label, value, small]) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b>${small === null || small === undefined ? null : html`<small>${small}</small>`}</div>`;
const stats = (items) => html`<div class="wf-stats">${items.filter(Boolean).map(stat)}</div>`;
const fold = (title, sub, body) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const help = (what, body, docs) => ui.tip({ what, body, docs });
/** A table in the card's frame: `heads` `[words, cls?]`, the status slot first where `slot`. */
const tableOf = (label, heads, body, { slot = false } = {}) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="${slot ? "wt wt--slot" : "wt"}"><thead><tr>${slot ? html`<th scope="col" aria-label="Its state"></th>` : null}${heads.map(([words, cls]) => html`<th scope="col"${cls ? html` class="${cls}"` : null}>${words}</th>`)}</tr></thead><tbody>${body}</tbody></table></div>`;
/** An hour and minute of the UTC day, "15:27": the lanes' words, whose axis says UTC. */
const utcClock = (ms) => new Date(ms).toISOString().slice(11, 16);

const dataOf = (view) => view?.data?.dispatchers ?? null;
export const listOf = (view) => dataOf(view)?.list ?? null;
const oneOf = (view) => dataOf(view)?.one ?? null;
const rowOf = (view) => oneOf(view)?.row ?? null;
const shadowRowOf = (view) => { const row = rowOf(view); return row && row.mode !== "workflow" ? row : null; };
const workflowRowOf = (view) => { const row = rowOf(view); return row && row.mode === "workflow" ? row : null; };
const operatorOf = (view) => view?.role === "operator";
const pageHref = (id, wf = null) => hrefOf("dispatchers", { id, ...(wf ? { wf } : {}) });
const watchHref = (rule) => hrefOf("watch", { rule });
/**
 * A workflow as the page names it (the card's `wf-3c1a`): `wf-` and its id's first six characters, which keep two of the 50 a
 * dispatcher lists from reading alike (about one chance in 14,000) where four would about once in fifty. Every act names it by
 * its whole id.
 */
export const workflowName = shortWorkflowId;
/** A decision model as the card names it: its own name, then the plan or key it runs on ("jev-1.13, on OpenRouter"). */
const modelText = (ref) => { if (typeof ref !== "string") return "not known"; const [provider, ...rest] = ref.split("/"); return rest.length ? `${rest.at(-1)}, on ${providerPlanOrKey(provider) ?? provider}` : ref; };
const modelName = (ref) => (typeof ref === "string" ? ref.split("/").at(-1) : "not known");

/** Why there is no dispatcher to draw, or null: `{ title, words, failed }`, `failed` where the file or Valkey did not answer. */
export function emptyWords(view, which = "list") {
  const data = dataOf(view);
  const list = data?.list ?? null;
  if (!data || data.unavailable) return { title: DISPATCHER_WORDS.storeTitle, words: DISPATCHER_WORDS.store, failed: true };
  const read = which === "one" ? (oneOf(view) ?? list) : list;
  if (read?.unreadable) return { title: DISPATCHER_WORDS.fileUnreadTitle, words: DISPATCHER_WORDS.file, failed: true };
  if (read?.invalid) return { title: DISPATCHER_WORDS.fileTitle, words: read.newer ? `${DISPATCHER_WORDS.file} A newer pi-dispatch wrote it.` : DISPATCHER_WORDS.file, failed: true };
  if (which === "list" && !rows(list?.rows).length) return { title: DISPATCHER_WORDS.noneTitle, words: DISPATCHER_WORDS.none, failed: false };
  return null;
}
/** The same as a tile, for the page of one: also where the address names none. */
function emptyTile(view) {
  const why = emptyWords(view, "one");
  if (why !== null) return tile("fix", why.title, why.words);
  const one = oneOf(view);
  if (one?.refusal) return tile("fix", "No such page", `${typeof one.refusal === "string" ? one.refusal : "the address names no dispatcher"}.`);
  if (one?.missing) return tile(null, "No such dispatcher", html`The triggers file declares no dispatcher of that id. <a class="link" href="${hrefOf("watch")}#p-wwc-disp">Watch</a> lists those there are.`);
  return null;
}
/** Issue #1359 row 6: the learning form, a dispatcher filled in where one is named; a person's, on a console that takes changes. */
export const learnHref = (id = null) => hrefOf("trigger-add", { starts: "learning", ...(id === null ? {} : { dispatcher: id }) });
const mayChange = (view) => canAct(view) && changesOffered(view);
const changeLink = (view, id) => (mayChange(view) ? html`<a class="link" href="${learnHref(id)}#p-wae-learn">Change</a>` : null);

/**
 * Whether an option's answer would have started something: the file gives it words (`would`), or, on an agent token's copy, which
 * holds no file words, its id is among those that have them (`acting`).
 */
const acts = (row, option) => typeof option === "string" && (typeof row?.would?.[option] === "string" || rows(row?.acting).includes(option));

/** What a dispatcher is doing now, for its badge and the overview's Now: paused, at work, waiting, reading its rules, or not known. */
export function dispatcherStateOf(row) {
  if (!row || row.unavailable) return { key: "unknown", badge: ui.badge("attention", "not known", { icon: "attention" }) };
  if (row.paused) return { key: "paused", badge: ui.badge("attention", "Paused", { icon: "pause" }) };
  if (row.mode === "workflow") {
    const open = rows(row.workflows);
    if (open.some((w) => ["starting", "woken", "running"].includes(w.phase))) return { key: "work", badge: ui.badge("running", "At work", { icon: "running" }) };
    if (open.some((w) => w.phase === "review")) return { key: "person", badge: ui.badge("attention", "Stopped for a person", { icon: "attention" }) };
    if (open.some((w) => w.phase === "waiting") || n(row.open) > 0) return { key: "waits", badge: ui.badge("idle", "Waiting", { icon: "hourglass" }) };
    return { key: "reads", badge: ui.badge("idle", "In steps", { icon: "flows" }) };
  }
  if (n(row.open) > 0) return { key: "work", badge: ui.badge("running", "Deciding", { icon: "running" }) };
  return { key: "reads", badge: ui.badge("idle", "Shadow", { icon: "eye" }) };
}

/** What a dispatcher spent today: a shadow one's day hash (held and settled), a workflow one's steps of today and what a step holds. */
export function spentTodayOf(row, since) {
  if (row.mode !== "workflow") return row.today ? n(row.today.heldMicros) + n(row.today.settledMicros) : null;
  if (!Array.isArray(row.workflows)) return null;
  let micros = 0;
  for (const w of row.workflows) {
    for (const s of rows(w.steps)) if (n(s.endedAt) >= since) micros += n(s.costMicros);
    micros += n(w.heldMicros);
  }
  return micros;
}
/**
 * Whether a workflow dispatcher's numbers of today are a floor (issue #1359): its page reads its last `DISPATCHER_WORKFLOW_ROWS`
 * workflows, so where that many were read and the oldest of them changed today, an older one may have run a step today too.
 */
export const todayCutOf = (row, since) => row?.mode === "workflow" && Array.isArray(row.workflows) && row.workflows.length >= DISPATCHER_WORKFLOW_ROWS && n(row.workflows.at(-1)?.updatedAt) >= since;

/** The Pause or Resume form of one dispatcher, an operator's on a console that takes changes, or null. */
export function pauseForm(view, row, { kind = ["sm", "ghost"], named = false } = {}) {
  if (!canAct(view) || !row?.id || row.unavailable) return null;
  return row.paused
    ? ui.actForm({ action: "dispatcher-resume", hidden: [["id", row.id]], label: named ? `Resume ${row.id}` : "Resume", kind: ["sm"], icon: "play" })
    : ui.actForm({ action: "dispatcher-pause", hidden: [["id", row.id]], label: named ? `Pause ${row.id}` : "Pause", kind, icon: "pause", atOnce: true });
}

/**
 * The pause as its role reads it: who and when for an operator, when alone for the rest. `whole` for a banner, a region read aloud
 * once (`role="status"`), which holds a whole instant and never a clock that would go stale (#1325).
 */
export function pausedWords(view, row, { whole = false, short = false } = {}) {
  const at = Number.isSafeInteger(row.paused?.at) ? row.paused.at : null;
  const who = typeof row.paused?.by === "string" && row.paused.by !== "" ? row.paused.by : null;
  if (short) return html`paused${who ? ` by ${who}` : ""}${at ? html` at ${clockHtml(at, view.now)}` : null}: nothing is called until a person resumes it`;
  if (row.paused?.unreadable === true) return html`Paused, by a pause whose record this console cannot read. ${DISPATCHER_WORDS.pausedWords}`;
  return html`Paused${who ? ` by ${who}` : ""}${at ? html` at ${whole ? exactTimeHtml(at) : clockHtml(at, view.now)}` : null}. ${DISPATCHER_WORDS.pausedWords}`;
}

// ---- its day, as Watch opens it ------------------------------------------------------------------------------------------

/** The window the lanes draw: from the third hour before the first thing of today (never before 00:00) to the third hour after now. */
function laneWindow(marks, now) {
  const H3 = 3 * 3_600_000;
  const since = dayStartOf(now);
  const first = Math.min(now, ...marks.filter((t) => Number.isFinite(t) && t >= since));
  let start = Math.max(since, Math.floor(first / H3) * H3);
  let end = Math.min(since + 86_400_000, Math.ceil((now + 1) / H3) * H3);
  if (end - start < 2 * H3) start = Math.max(since, end - 2 * H3);
  if (end - start < 2 * H3) end = Math.min(since + 86_400_000, start + 2 * H3);
  return { start, end };
}

/** One dispatcher's marks of today: `{ next, tick, step, quiet }`, each `{ at, until?, words }`, and what its lane's label says of it. */
function laneOf(row, now, view) {
  const since = dayStartOf(now);
  const out = { next: [], tick: [], step: [], quiet: [] };
  if (row.paused && Number.isSafeInteger(row.paused.at)) out.quiet.push({ at: Math.max(since, row.paused.at), until: now, words: `${typeof row.paused.by === "string" && row.paused.by ? `Paused by ${row.paused.by}` : "Paused"} since ${utcClock(row.paused.at)}` });
  if (row.mode !== "workflow") {
    for (const e of rows(row.journal)) {
      if (!Number.isSafeInteger(e.at) || e.at < since) continue;
      const words = typeof row.would?.[e.would] === "string" ? row.would[e.would] : null;
      if (e.phase === "answered" && acts(row, e.would)) out.next.push({ at: e.at, words: `${utcClock(e.at)} ${e.ruleId ?? "an event"}: ${words === null ? `would have acted on ${e.would}` : `would ${words}`}` });
      else out.tick.push({ at: e.at, words: `${utcClock(e.at)} ${tickWords(e)}` });
    }
    return out;
  }
  for (const w of rows(row.workflows)) {
    const steps = rows(w.steps);
    steps.forEach((s, i) => {
      if (!Number.isSafeInteger(s.endedAt) || s.endedAt < since) return;
      const from = Number.isSafeInteger(s.startedAt) ? s.startedAt : s.endedAt;
      out.step.push({ at: Math.max(since, from), until: s.endedAt, words: `${workflowName(w.wfId)}, step ${s.n}, ${Number.isSafeInteger(s.startedAt) ? `${utcClock(s.startedAt)} to ` : "ended "}${utcClock(s.endedAt)}` });
      const later = steps[i + 1];
      const woke = rows(w.wakes).find((t) => t > s.endedAt) ?? (Number.isSafeInteger(later?.startedAt) ? later.startedAt : null);
      if (s.next === "wait") {
        if (Number.isSafeInteger(woke)) out.quiet.push({ at: s.endedAt, until: woke, words: `${workflowName(w.wfId)} waited ${minutes(woke - s.endedAt)}` });
        else if (i === steps.length - 1 && w.phase === "waiting" && Number.isSafeInteger(w.wakeAt)) out.quiet.push({ at: s.endedAt, until: w.wakeAt, words: `${workflowName(w.wfId)} waits until ${utcClock(w.wakeAt)}${w.wakeEvents.length ? `, or for ${andList(w.wakeEvents)}` : ""}` });
      }
    });
    if (w.phase === "running" && Number.isSafeInteger(w.stepStartedAt)) out.step.push({ at: Math.max(since, w.stepStartedAt), until: now, words: `${workflowName(w.wfId)}, step ${n(w.step)} at work since ${utcClock(w.stepStartedAt)}` });
  }
  return out;
}
const minutes = (ms) => plural(Math.max(1, Math.round(ms / 60_000)), "minute");
/** What an event that started nothing was, in the lane's words. */
function tickWords(e) {
  if (e.phase === "capped") return "over its day limit, no call";
  if (e.phase === "paused") return "while paused, no call";
  if (e.phase === "uncertain") return "uncertain";
  if (e.phase === "review-needed") return "under its threshold";
  if (e.phase === "answered") return e.would ?? "nothing";
  if (["admitted", "dispatching"].includes(e.phase)) return "being decided";
  return "not decided";
}

/**
 * Every dispatcher's day, for Watch: a lane each, what it would have started, what it did nothing for, its steps, waits and pause,
 * then what a decision holds and the events several of them took. `small` is its line: the decisions used of the limits a day.
 */
export function dayParts(view) {
  const list = listOf(view);
  const all = rows(list.rows);
  const now = Number.isFinite(list.now) ? list.now : view.now;
  const lanes = all.map((row) => ({ row, marks: laneOf(row, now, view) }));
  const { start, end } = laneWindow(lanes.flatMap(({ marks }) => [...marks.next, ...marks.tick, ...marks.step, ...marks.quiet].map((m) => m.at)), now);
  const x = (t) => ui.svgNum(((Math.min(end, Math.max(start, t)) - start) / (end - start)) * 100, 0, 100, 2);
  const RH = 34;
  const h = lanes.length * RH;
  const hours = [];
  for (let t = start; t <= end; t += 3 * 3_600_000) hours.push(t);
  // Beds, then the hour lines, then each lane's marks, the waits under the steps and the points over both.
  const g = lanes.map((_, i) => html`<rect class="aw-bed" x="0" y="${i * RH + 4}" width="100%" height="${RH - 8}" rx="12"/>`);
  g.push(...hours.slice(1, -1).map((t) => html`<line class="aw-day" x1="${x(t)}%" x2="${x(t)}%" y1="0" y2="${h}"/>`));
  lanes.forEach(({ marks }, i) => {
    const y = i * RH;
    const band = (cls, m, rx) => { const w = Math.max(0.3, Number(x(m.until)) - Number(x(m.at))); return html`<rect class="${cls}" x="${x(m.at)}%" y="${y + 10}" width="${ui.svgNum(w, 0, 100, 2)}%" height="14" rx="${rx}"><title>${m.words}</title></rect>`; };
    for (const m of marks.quiet) g.push(band("aw-quiet", m, 2));
    for (const m of marks.step) g.push(band("aw-step", m, 2));
    for (const m of marks.tick) g.push(html`<line class="aw-tick" x1="${x(m.at)}%" x2="${x(m.at)}%" y1="${y + 10}" y2="${y + 24}"><title>${m.words}</title></line>`);
    for (const m of marks.next) g.push(html`<circle class="aw-next" cx="${x(m.at)}%" cy="${y + 17}" r="5"><title>${m.words}</title></circle>`);
  });
  const nowLine = now >= start && now <= end ? html`<line class="aw-now" x1="${x(now)}%" x2="${x(now)}%" y1="0" y2="${h}"><title>now, ${utcClock(now)} UTC</title></line>` : null;
  const axis = hours.map((t, i) => html`<text class="aw-ax" x="${x(t)}%" y="${h + 16}" text-anchor="${i === 0 ? "start" : i === hours.length - 1 ? "end" : "middle"}">${utcClock(t)}</text>`);
  const said = lanes.map(({ row, marks }) => `${row.id}: ${[marks.next.length ? plural(marks.next.length, "event") + " it would have started something for" : null, marks.tick.length ? plural(marks.tick.length, "event") + " that started nothing" : null, marks.step.length ? plural(marks.step.length, "step") : null, marks.quiet.length ? plural(marks.quiet.length, "wait or pause", "waits or pauses") : null].filter(Boolean).join(", ") || "nothing yet"}`);
  const svg = html`<svg class="aw-svg" height="${h + 22}" role="img" aria-label="${`Today from ${utcClock(start)} to ${utcClock(end)} UTC. ${said.join(". ")}.`}">${g}${nowLine}${axis}</svg>`;
  const labels = html`<ul class="aw-l">${lanes.map(({ row }) => html`<li>${ui.icon("flows", { size: "sm" })}<b>${row.id}</b><small>${row.paused ? "paused" : row.mode === "workflow" ? "in steps" : "in shadow"}</small></li>`)}</ul>`;
  const key = html`<p class="aw-key"><span><i class="aw-k aw-k--next"></i>${DISPATCHER_WORDS.keyNext}</span><span><i class="aw-k aw-k--tick"></i>${DISPATCHER_WORDS.keyTick}</span><span><i class="aw-k aw-k--step"></i>${DISPATCHER_WORDS.keyStep}</span><span><i class="aw-k aw-k--quiet"></i>${DISPATCHER_WORDS.keyQuiet}</span></p>`;
  const cut = all.filter((r) => r.journalCut).map((r) => r.id);
  const flowCut = all.filter((r) => todayCutOf(r, dayStartOf(now))).map((r) => r.id);
  const unread = all.filter((r) => r.todayUnread || r.unavailable).map((r) => r.id);
  const notes = [cut.length ? note(`${andList(cut)} ${cut.length === 1 ? "draws" : "draw"} its newest events of today; its counts above are the whole day's.`) : null, flowCut.length ? note(`${andList(flowCut)} ${flowCut.length === 1 ? "draws" : "draw"} its last ${DISPATCHER_WORKFLOW_ROWS} workflows, all changed today: an older one may have run a step today too.`) : null, unread.length ? note(`What ${andList(unread)} did today could not be read: ${unread.length === 1 ? "its lane is" : "their lanes are"} empty for that reason, not for having done nothing.`) : null];
  const shadow = all.filter((r) => r.mode !== "workflow");
  const small = shadow.length === 0 ? "a lane each" : shadow.some((r) => !r.today) ? "not known" : `${num(shadow.reduce((a, r) => a + n(r.today.decisions), 0))} of ${num(shadow.reduce((a, r) => a + n(r.limits?.decisionsPerDay), 0))} used`;
  return { small, body: html`<p class="wf-sys__l">${`A lane each, ${utcClock(start)} to ${utcClock(end)} UTC`}</p><div class="aw">${labels}${svg}</div>${key}${notes}${shadow.length === 0 ? null : note(DISPATCHER_WORDS.hold)}${meetHtml(view)}` };
}

/** What each reads, and the events several of them acted on today. */
function meetHtml(view) {
  const list = listOf(view);
  const all = rows(list.rows);
  const inputs = [...new Set(all.flatMap((r) => rows(r.inputs)))];
  // The card's mark with its word for a screen reader, as one image: a visually hidden span is positioned against the page, not
  // the table's scrolling frame, so in a table wider than a phone it widened the page past its edge.
  const yes = html`<span role="img" aria-label="reads it">${ui.icon("done", { size: "sm" })}</span>`;
  const table = tableOf("What each reads", [["Input"], ...all.map((r) => [r.id])], inputs.map((rule) => html`<tr><td><a class="link" href="${watchHref(rule)}">${rule}</a></td>${all.map((r) => html`<td>${rows(r.inputs).includes(rule) ? yes : null}</td>`)}</tr>`));
  const met = rows(list.meet);
  const several = all.length === 2 ? "both" : "several";
  const operator = operatorOf(view);
  const took = (m) => m.took.map((t) => {
    if (t.mode === "workflow") return `${t.id} started ${workflowName(t.workflow?.wfId)}`;
    const e = t.event ?? {};
    const p = Number.isFinite(e.probability) ? ` ${e.probability.toFixed(2)}` : "";
    if (e.phase === "answered" && e.would) return `${t.id} chose ${e.would}${p}`;
    return `${t.id}: ${tickWords(e)}`;
  }).join("; ");
  // An operator reads the event's own fields (a shadow dispatcher's journal keeps what its model saw); every other role its rule alone.
  const fields = (m) => {
    if (!operator) return null;
    const state = m.took.find((t) => t.event?.state)?.event.state ?? null;
    const words = state ? Object.entries(state).filter(([k]) => !["count", "window", "severity", "firstSeen", "lastSeen"].includes(k)).map(([k, v]) => `${k}=${String(v)}`) : [];
    return words.length ? `, ${words.join(", ")}` : null;
  };
  const items = met.slice(0, 8).map((m) => html`<li><span class="wf-act__t">${clockHtml(m.at, view.now)}</span>${ui.icon("box", { size: "sm" })}<span><b>${m.ruleId ?? "an event"}</b>${fields(m)}. ${took(m)}${m.ruleId && m.findingId ? html`. <a class="link" href="${hrefOf("watch-board", { rule: m.ruleId, finding: m.findingId })}">Its finding</a>` : null}</span></li>`);
  const unread = all.some((r) => r.todayUnread || r.unavailable);
  // Events a worker of an earlier release wrote name no finding: whether another dispatcher took them is not known (#1359).
  const unnamed = n(list.meetUnnamed);
  const older = unnamed > 0 ? note(`${plural(unnamed, "event")} of today ${unnamed === 1 ? "names" : "name"} no finding (a worker of an earlier release wrote ${unnamed === 1 ? "it" : "them"}), so whether another dispatcher took ${unnamed === 1 ? "it" : "them"} too is not known.`) : null;
  const right = all.length < 2
    ? html`<h4 class="wf-h4">Events ${several} acted on today</h4>${say("There is one dispatcher, so no event meets another.")}`
    : unread && met.length === 0
      ? html`<h4 class="wf-h4">Events ${several} acted on today</h4>${say("Not known: what each did today could not be read. This is not none.")}`
      : unnamed > 0 && met.length === 0
        ? html`<h4 class="wf-h4">Events ${several} acted on today</h4>${say("Not known yet.")}${older}`
    : html`<h4 class="wf-h4">Events ${several} acted on today: ${num(met.length)}</h4>${met.length ? html`<ol class="wf-act">${items}</ol>${met.length > 8 ? note(`The newest 8 of ${num(met.length)}.`) : null}` : say("None yet today.")}${older}${note("An event that only woke a workflow is not counted: a workflow keeps what woke it until its next step.")}`;
  return html`<h3 class="wf-h4">${DISPATCHER_WORDS.meet}</h3><div class="wf-two"><div><h4 class="wf-h4">${DISPATCHER_WORDS.reads}</h4>${table}</div><div>${right}</div></div>`;

}

// ---- /automation/dispatchers?id=, one in shadow ---------------------------------------------------------------------------

/** One journal row's proof cell: the badge, and for an operator the provider's id shortened. */
function proofOf(event) {
  const answered = event.phase === "answered" || (event.proof === "answered" && event.phase === "review-needed");
  if (answered) return html`<span class="wt__r">${ui.badge("ok", "answered", { icon: "done" })}${event.responseId ? html`<small>${event.responseId}</small>` : null}</span>`;
  if (event.phase === "uncertain") return html`<span class="wt__r">${ui.badge("attention", "uncertain", { icon: "attention" })}<small>no response id</small></span>`;
  if (event.phase === "dispatching") return ui.badge("running", "deciding", { icon: "running" });
  if (event.phase === "admitted") return ui.badge("idle", "queued", { icon: "clock" });
  return ui.badge("idle", "no call", { icon: "minus" });
}

/** What the journal says was asked and answered. */
function askedOf(event) {
  if (event.would && ["answered", "uncertain"].includes(event.phase)) return `act: ${event.would}${Number.isFinite(event.probability) ? ` ${event.probability.toFixed(2)}` : ""}`;
  if (["capped", "paused", "refused", "lost"].includes(event.phase)) return "not asked";
  if (event.phase === "admitted" || event.phase === "dispatching") return "not yet";
  return `act: ${event.reason === "decision-below-threshold" ? "under its threshold" : "no usable answer"}`;
}

/** What it would have done, in the operator's words where the file gives them. */
function wouldOf(event, row) {
  if (event.would && event.phase === "answered") return typeof row.would?.[event.would] === "string" ? html`<b>${row.would[event.would]}</b>` : acts(row, event.would) ? html`<b>what its file says for ${event.would}</b>` : "nothing";
  if (event.phase === "review-needed") return "nothing, left for a person";
  if (event.phase === "capped") return "nothing: its day limit held it";
  if (event.phase === "paused") return "nothing: paused";
  // A reason is said in the catalog's words, never as its code (issue #1359).
  if (event.phase === "refused" || event.phase === "lost") return `nothing: ${REASONS[event.reason]?.sentence ?? "not decided"}`;
  return "nothing";
}

/** The other dispatchers a journal links by name. */
const OTHERS_NAMED = 2;
/** The events of a journal that stand open, before the rest behind their count. */
const JOURNAL_FIRST = 5;
/** `p-wwl-journal`: the newest events, each with its input, what was asked and answered, what it would have done, its proof and cost. */
export function dispatcherJournal(view) {
  const one = oneOf(view);
  if (one && !one.row) return cardHtml({ title: DISPATCHER_WORDS.journal, body: tiles(emptyTile(view) ?? tile("fix", DISPATCHER_WORDS.storeTitle, DISPATCHER_WORDS.store)) });
  const row = shadowRowOf(view);
  if (!row) return null;
  const others = rows(listOf(view)?.rows).filter((r) => r.id !== row.id).map((r) => html`<a class="link" href="${pageHref(r.id)}">${r.id} instead</a>`);
  // Many of them are a list of their own, on Watch, and never a row of links wider than a phone.
  const end = others.length > OTHERS_NAMED ? html`<a class="link" href="${hrefOf("watch")}#p-wwc-disp">${num(others.length)} others</a>` : others.length ? html`${others.map((a, i) => html`${i ? " " : null}${a}`)}` : null;
  const proof = help("the proof", DISPATCHER_WORDS.proofHelp, "docs/dispatchers.md#what-happens-to-an-event");
  if (one.journalUnavailable) return cardHtml({ title: DISPATCHER_WORDS.journal, help: proof, end, body: tiles(tile("fix", "Its journal could not be read", "Valkey did not answer. This is not an empty journal.")) });
  const operator = operatorOf(view);
  const journal = rows(row.journal);
  // The page reads its newest events (`DISPATCHER_JOURNAL_ROWS`): where every one of them is today's, today may hold more.
  const since = dayStartOf(Number.isFinite(view.now) ? view.now : Date.now());
  const ofToday = journal.filter((e) => n(e.at) >= since).length;
  const sub = journal.length >= DISPATCHER_JOURNAL_ROWS && ofToday === journal.length ? `${row.id}, its newest ${num(journal.length)}, all of today` : `${row.id}, newest first, ${num(ofToday)} today`;
  const body = journal.map((e) => {
    const fields = operator && e.state ? Object.entries(e.state).filter(([key]) => !["count", "window", "firstSeen", "lastSeen", "severity"].includes(key)).map(([key, value]) => `${key}=${String(value)}`) : [];
    const matches = Number.isSafeInteger(e.count) ? plural(e.count, "match", "matches") : null;
    const small = [matches, ...fields].filter(Boolean).join(", ");
    const cost = Number.isSafeInteger(e.chargeMicros) && e.chargeMicros > 0 ? `${usdText(e.chargeMicros)}${e.phase === "uncertain" ? " held" : ""}` : "nothing";
    return html`<tr><td>${Number.isSafeInteger(e.at) ? clockHtml(e.at, view.now) : "not known"}</td><td><span class="wt__t"><b>${e.ruleId ?? "an event"}</b>${small ? html`<small>${small}</small>` : null}</span></td><td>${askedOf(e)}</td><td>${wouldOf(e, row)}</td><td>${proofOf(e)}</td><td class="num">${cost}</td></tr>`;
  });
  const heads = [["At"], ["Event"], ["Asked, and the answer"], ["Would have"], ["Proof"], ["Cost", "num"]];
  const older = body.slice(JOURNAL_FIRST);
  const table = journal.length ? html`${tableOf("Its journal", heads, body.slice(0, JOURNAL_FIRST))}${older.length === 0 ? null : html`<details class="cl-f"><summary class="cl-more">${num(older.length)} more</summary>${tableOf("Its older events", heads, older)}</details>`}` : say("No event yet: its watch rules have admitted none since it was declared.");
  return cardHtml({ title: DISPATCHER_WORDS.journal, help: proof, sub, end, body: html`${table}${journal.some((e) => e.phase === "uncertain") ? note(DISPATCHER_WORDS.proof) : null}` });
}

/** What a person wrote that it is for, an operator's to read. */
const purposeRow = (row) => (typeof row.purpose === "string" && row.purpose !== "" ? [["What it is for", row.purpose]] : []);
/** How it decides: its model, each decision's container and cap, what it sees, what it asks, and each option's threshold. */
function engineParts(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const sees = [...rows(row.sees), "count", "severity"];
  const options = rows(row.options).map((option) => {
    const at = row.thresholds?.[option];
    const does = typeof row.would?.[option] === "string" ? `would ${row.would[option]}` : acts(row, option) ? "acts as its file says" : "does nothing";
    return [option, Number.isFinite(at) ? `${does}, from ${at.toFixed(2)}` : `${does}; never acted on: it has no threshold`];
  });
  return { title: DISPATCHER_WORDS.engine, end: changeLink(view, row.id), body: props([
    ...purposeRow(row),
    ["Model", modelText(row.model)],
    ["Each decision", `a fresh container, at most $${row.maxCostUsd}`],
    ["It sees", `${andList([...new Set(sees)])}; never a sample or a message`],
    ["Asks", DISPATCHER_WORDS.asks],
    ...options,
  ]) };
}

/** `p-wwl-limits`: its day: decisions and dollars against its own limits, and the events held before any call. */
export function dispatcherLimits(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = row.today;
  if (!t) return cardHtml({ title: DISPATCHER_WORDS.limits, sub: DISPATCHER_WORDS.limitsSub, body: tiles(tile("fix", "Its day could not be read", "Valkey did not answer, so its counts are not known. This is not zero.")) });
  const spent = n(t.heldMicros) + n(t.settledMicros);
  const meterRow = (label, small, value, max, shown, cap) => html`<div class="meterrow"><span class="meterrow__l">${label}<small>${small}</small></span>${ui.meter({ value, max, label: `${label}: ${shown} of ${cap}` })}<span class="meterrow__v">${shown} <span>/ ${cap}</span></span></div>`;
  const held = n(t.heldMicros) > 0 ? `${usdText(n(t.heldMicros))} of it held` : "nothing held now";
  const by = typeof row.paused?.by === "string" && row.paused.by !== "" ? `, by ${row.paused.by}` : "";
  const paused = row.paused ? html`paused now${Number.isSafeInteger(row.paused.at) ? html`, since ${clockHtml(row.paused.at, view.now)}` : null}${by}; nothing is called until a person resumes it` : `nothing was called for ${n(t.paused) === 1 ? "it" : "them"}`;
  return cardHtml({ title: DISPATCHER_WORDS.limits, sub: DISPATCHER_WORDS.limitsSub, body: html`<div class="wf-meters">${meterRow("Decisions", "of its own limit", n(t.decisions), n(row.limits?.decisionsPerDay), num(n(t.decisions)), num(n(row.limits?.decisionsPerDay)))}${meterRow("Paid", held, spent, n(row.limits?.maxUsdPerDayMicros), usdText(spent), `$${row.limits?.maxUsdPerDay}`)}</div>${nexts([
    n(t.capped) ? ["refused", `${plural(n(t.capped), "event")} over its limit`, `nothing was called for ${n(t.capped) === 1 ? "it" : "them"}`] : null,
    n(t.paused) || row.paused ? ["pause", `${plural(n(t.paused), "event")} while it was paused`, paused] : null,
    n(t.refused) ? ["attention", `${plural(n(t.refused), "event")} refused`, "as many waited for a decision as it may hold open; nothing was called"] : null,
  ])}${note(DISPATCHER_WORDS.hold)}` });
}

/** `p-wwl-learn`: the dispatcher in shadow: its four numbers, the shadow banner, what it reads and may start, its proposals' tile (#1462). */
export function dispatcherLearn(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = row.today;
  const acting = rows(row.options).filter((o) => acts(row, o));
  const would = t ? acting.reduce((sum, o) => sum + n(t.would?.[o]), 0) : null;
  const decided = t ? n(t.answered) + n(t.uncertain) + n(t.reviewNeeded) : null;
  const inputs = rows(row.inputs);
  const off = rows(row.inputsOff);
  const reads = html`the watch ${inputs.length === 1 ? "rule" : "rules"} ${inputs.map((rule, i) => html`${i === 0 ? null : i === inputs.length - 1 ? " and " : ", "}<a class="link" href="${watchHref(rule)}">${rule}</a>${off.includes(rule) ? " (switched off: it admits no event until it is on again)" : null}`)}`;
  // An operator reads the file's words for each option; every other role which options have them, by their ids.
  const words = acting.filter((o) => typeof row.would?.[o] === "string").map((o) => row.would[o]);
  const may = !acting.length ? "nothing yet" : words.length === acting.length ? `nothing yet. Later, only what its file says: ${andList(words)}` : `nothing yet. Later, only what its file says to do on an answer of ${andList(acting)}`;
  const end = pauseForm(view, row, { kind: ["sm"] });
  return cardHtml({ title: `${row.id}, learning`, sub: row.paused ? "paused" : "in shadow", end, body: html`${stats([
    ["Events admitted", t ? num(n(t.admitted)) : "not known", t ? `today, by ${plural(inputs.length, "watch rule")}` : "its counts could not be read"],
    ["Would have started", would === null ? "not known" : num(would), "in shadow"],
    ["Answered", t ? `${num(n(t.answered))} of ${num(decided)}` : "not known", t ? [n(t.uncertain) ? `${num(n(t.uncertain))} uncertain` : null, n(t.reviewNeeded) ? `${num(n(t.reviewNeeded))} left for a person` : null].filter(Boolean).join(", ") || "all with proof" : null],
    ["Spent", t ? usdText(n(t.heldMicros) + n(t.settledMicros)) : "not known", `of its $${row.limits?.maxUsdPerDay} a day`],
  ])}${row.paused ? ui.banner({ status: "attention", icon: "pause", title: "Paused", body: pausedWords(view, row, { whole: true }), sm: true }) : null}${ui.banner({ status: "idle", icon: "eye", title: DISPATCHER_WORDS.shadow, body: DISPATCHER_WORDS.shadowWords, sm: true })}${nexts([["eye", "Reads", reads], ["bolt", "May start", may]])}` });
}

// ---- /automation/dispatchers?id=, one in steps ---------------------------------------------------------------------------

/** A workflow's phase as its badge, in the card's words. */
export function workflowPhaseBadge(wf) {
  if (wf.phase === "starting") return ui.badge("running", "starting its first step", { icon: "running" });
  if (wf.phase === "woken") return ui.badge("running", wf.wokenBy === "event" ? "woken by an event" : "woken by its time", { icon: "running" });
  if (wf.phase === "running") return ui.badge("running", `running step ${n(wf.step)}`, { icon: "running" });
  const s = WORKFLOW_STATES.find((x) => x.phases.includes(wf.phase));
  return s ? ui.badge(s.tone, s.word.toLowerCase(), { icon: s.icon }) : ui.badge("idle", "not known", { icon: "minus" });
}

/** `p-wwl-workflows`: its workflows, the newest first, each a link to its own steps, and the dispatcher's own Pause. */
export function dispatcherWorkflows(view) {
  const one = oneOf(view);
  if (one && !one.row) return cardHtml({ title: "Its workflows", body: tiles(emptyTile(view) ?? tile("fix", DISPATCHER_WORDS.storeTitle, DISPATCHER_WORDS.store)) });
  const row = workflowRowOf(view);
  if (!row) return null;
  const helpHtml = help("a workflow", DISPATCHER_WORDS.workflowHelp, "docs/dispatchers.md#workflow-mode");
  const end = pauseForm(view, row, { kind: ["sm"], named: true });
  const title = `${row.id}: its workflows`;
  if (one.workflowsUnavailable) return cardHtml({ title, help: helpHtml, end, body: tiles(tile("fix", "Its workflows could not be read", "Valkey did not answer. This is not an empty list.")) });
  const list = rows(row.workflows);
  const paused = row.paused ? ui.banner({ status: "attention", icon: "pause", title: "Paused", body: html`${pausedWords(view, row, { whole: true })} While it is paused a new event starts no workflow, and a step in line waits.`, sm: true }) : null;
  if (!list.length) return cardHtml({ title, help: helpHtml, end, body: html`${paused}${say("No workflow yet: the next event its watch rules admit starts one.")}` });
  const selected = row.selected?.wfId ?? null;
  const body = list.map((wf) => {
    const name = workflowName(wf.wfId);
    const next = wf.phase === "waiting" && Number.isSafeInteger(wf.wakeAt) ? html`${clockHtml(wf.wakeAt, view.now)}${wf.wakeEvents.length ? `, or ${andList(wf.wakeEvents)}` : ""}` : "none";
    return html`<tr><td>${ui.mark(wf.phase === "review" ? "decide" : null, { you: operatorOf(view) })}</td><td>${wf.wfId === selected ? html`<b><span class="code">${name}</span></b>` : html`<a class="link code" href="${pageHref(row.id, wf.wfId)}">${name}</a>`}</td><td>${workflowPhaseBadge(wf)}</td><td class="num">${num(n(wf.step))}</td><td>${next}</td><td class="num">${usdText(n(wf.spentMicros))}</td><td>${Number.isSafeInteger(wf.updatedAt) ? clockHtml(wf.updatedAt, view.now) : "not known"}</td></tr>`;
  });
  return cardHtml({ title, help: helpHtml, sub: `the last ${num(list.length)}, newest first`, end, body: html`${paused}${tableOf(title, [["Workflow"], ["Phase"], ["Steps", "num"], ["Next wake"], ["Spent", "num"], ["Updated"]], body, { slot: true })}` });
}

/** One step, in the card's list: its time, its run, what it cost and what it chose. */
function stepItem(view, wf, s) {
  const when = Number.isSafeInteger(s.startedAt) ? html`${clockHtml(s.startedAt, view.now)} to ${clockHtml(s.endedAt, view.now)}` : html`ended ${clockHtml(s.endedAt, view.now)}`;
  const run = typeof s.runId === "string" ? html`<a class="link" href="${hrefOf("run", { id: s.runId })}">its run</a>, ` : null;
  const chose = s.next === "wait" ? `It chose to wait${Number.isSafeInteger(s.minutes) ? ` ${plural(s.minutes, "minute")}` : ""}${wf.wakeEvents?.length && s === rows(wf.steps).at(-1) ? `, or for ${andList(wf.wakeEvents)}` : ""}` : s.next === "finish" ? "It finished the workflow" : s.reason && REASONS[s.reason] ? REASONS[s.reason].sentence : "It asked for a person";
  const bad = Boolean(s.reason);
  return html`<li class="wf-step wf-step--done">${ui.icon(bad ? "attention" : "done", { size: "sm" })}<span><b>Step ${num(n(s.n))} · ${when}</b><span class="wf-stepnote">${run}read-only, ${usdText(n(s.costMicros))}. ${chose}</span></span></li>`;
}

/** `p-wwl-steps`: one workflow's steps as fresh jobs, each wake between them, the wait now and the step to come; Resume or Cancel where it stopped for a person. */
export function dispatcherSteps(view) {
  const row = workflowRowOf(view);
  if (!row) return null;
  if (oneOf(view)?.wfMissing) return cardHtml({ title: `Workflow ${workflowName(view.query?.wf)}`, body: tiles(tile(null, DISPATCHER_WORDS.gone, DISPATCHER_WORDS.goneWords)) });
  const wf = row.selected;
  if (!wf) return null;
  const steps = rows(wf.steps);
  const items = [];
  steps.forEach((s, i) => {
    items.push(stepItem(view, wf, s));
    const woke = rows(wf.wakes).find((t) => t >= n(s.endedAt) && (i === steps.length - 1 || t <= n(steps[i + 1].startedAt ?? steps[i + 1].endedAt)));
    // A wake is drawn as let in once its step runs or has run: while it is still in line, no gate has been passed yet.
    if (Number.isSafeInteger(woke) && (i < steps.length - 1 || wf.phase === "running")) items.push(html`<li class="wf-step wf-step--done">${ui.icon("clock", { size: "sm" })}<span><b>Woke at ${clockHtml(woke, view.now)}</b><span class="wf-stepnote">Let in again through every gate</span></span></li>`);
  });
  const next = n(wf.step) + (wf.phase === "running" ? 0 : 1);
  const L = row.workflow?.limits ?? {};
  if (wf.phase === "running") items.push(html`<li class="wf-step wf-step--now">${ui.icon("running", { size: "sm" })}<span><b>Step ${num(n(wf.step))} at work${Number.isSafeInteger(wf.stepStartedAt) ? html` since ${clockHtml(wf.stepStartedAt, view.now)}` : null}</b><span class="wf-stepnote">A fresh read-only job, at most $${row.maxCostUsd}; ${usdText(n(wf.heldMicros))} held for it</span></span></li>`);
  else if (wf.phase === "waiting") items.push(html`<li class="wf-step wf-step--now">${ui.icon("hourglass", { size: "sm" })}<span><b>Waiting${steps.length ? html` since ${clockHtml(steps.at(-1).endedAt, view.now)}` : null}</b><span class="wf-stepnote">${Number.isSafeInteger(wf.wakeAt) ? html`Until ${clockHtml(wf.wakeAt, view.now)}` : "Until its time"}${wf.wakeEvents.length ? `, or an event of ${andList(wf.wakeEvents)}` : ""}. Nothing runs meanwhile</span></span></li>`);
  else if (wf.phase === "paused") items.push(html`<li class="wf-step wf-step--now">${ui.icon("pause", { size: "sm" })}<span><b>Paused</b><span class="wf-stepnote">No time and no event wakes it until a person resumes it, and a step in line is refused before it holds anything.${startsNothing(wf, view?.role === "operator")}</span></span></li>`);
  else if (wf.phase === "starting" || wf.phase === "woken") items.push(html`<li class="wf-step wf-step--now">${ui.icon("running", { size: "sm" })}<span><b>Step ${num(next)} in line</b><span class="wf-stepnote">${wf.phase === "woken" ? (wf.wokenBy === "event" ? "An event woke it. " : "Its time came. ") : ""}It is let in again through every gate before it holds anything</span></span></li>`);
  if (["waiting", "paused"].includes(wf.phase)) items.push(html`<li class="wf-step wf-step--next">${ui.icon("minus", { size: "sm" })}<span><b>Step ${num(next)}${Number.isSafeInteger(L.maxSteps) ? ` of at most ${num(L.maxSteps)}` : ""}</b><span class="wf-stepnote">A fresh job, let in again when it wakes</span></span></li>`);
  const ended = ENDED.includes(wf.phase) ? say(html`${workflowPhaseBadge(wf)} ${wf.reason && REASONS[wf.reason] ? REASONS[wf.reason].sentence : WORKFLOW_STATES.find((x) => x.phases.includes(wf.phase))?.means ?? ""}`) : null;
  const stopped = wf.phase === "review" ? stoppedHtml(view, row, wf) : null;
  const operator = operatorOf(view);
  const events = Array.isArray(wf.events) ? wf.events : null;
  const waits = operator ? fold(DISPATCHER_WORDS.waits, "operators only", events && events.length ? html`<ul class="wf-next">${events.map((e) => html`<li>${ui.icon("box", { size: "sm" })}<span><b>${e.ruleId ?? "an event"}</b><small>${Number.isSafeInteger(e.count) ? plural(e.count, "match", "matches") : "its count not known"}${Number.isSafeInteger(e.at) ? html`, at ${clockHtml(e.at, view.now)}` : null}</small></span></li>`)}</ul>` : html`<p>Nothing yet. An event that wakes it is listed here: its rule, and how many matched.</p>`) : null;
  const start = Number.isSafeInteger(wf.startedAt) ? html`, at ${clockHtml(wf.startedAt, view.now)}` : null;
  return cardHtml({ title: `Workflow ${workflowName(wf.wfId)}`, sub: html`started by an event of ${wf.startedBy ?? "its watch rules"}${start}`, body: html`${stopped}${ended}<ol class="wf-steps">${items}</ol>${waits}` });
}

/** What holds a resume, in words, where only its closed word was handed (an agent token's copy): `workflowResumeHold`'s, shorter. */
const RESUME_HOLD_WORDS = Object.freeze({
  config: "its dispatcher's step, waits or inputs changed since it started, so it cannot be resumed under them: cancel it",
  steps: "it has run all the steps its limit allows, so it would stop again at once: raise maxSteps and resume it, or cancel it",
  spend: "its next step would pass its dollar limit, so it would stop again at once: raise maxUsdPerWorkflow and resume it, or cancel it",
  age: "it is older than its age limit, so its next step would expire it: cancel it",
  wakes: "it woke as often in the last hour as its limit allows: resume it once an hour has passed, or cancel it",
});

/**
 * Issue #1359 (#1462): a workflow that stopped for a person as the Needs you item (`needs-you.mjs`), the one record Home, the board's
 * Needs you lane and its own page draw: `r` is the snapshot's row (`stopped()`: `{ dispatcher, wf, reason, step, at, spentMicros,
 * wakeEvents, hold }`). Its words are pi-dispatch's own (an id, a step, an amount, the catalog's sentence, the rules it waits for, a
 * limit's name and number), so a viewer reads them all; Resume (paid) and Cancel are an operator's on a console that takes changes,
 * each with its preview. Where its resume would be refused or stop it again at once (`hold`, `workflowResumeHold`, the preview's own
 * rule), it says what to raise or do and offers Cancel alone, never a Resume that cannot run. `here`: drawn on its own page, so no
 * link to it.
 */
export function workflowStoppedItem(view, r, { here = false } = {}) {
  const act = canAct(view);
  const you = view?.role === "operator";
  const short = workflowName(r.wf);
  const page = pageHref(r.dispatcher, r.wf);
  const step = n(r.step) ?? 0;
  // The catalog's sentence of its reason, never the code; a reason a newer worker wrote, which the catalog here does not know, is
  // said as that; a step that asked for a person itself has none.
  const why = typeof r.reason === "string" && r.reason !== ""
    ? REASONS[r.reason]?.sentence ?? "It stopped for a person for a reason this console does not know: a worker of a later release wrote it."
    : step > 0 ? `Its step ${num(step)} asked for a person.` : "It stopped before its first step.";
  const holds = startsNothing({ wakeEvents: r.wakeEvents }, you);
  const held = r.hold && typeof r.hold.hold === "string" ? (typeof r.hold.words === "string" ? r.hold.words : RESUME_HOLD_WORDS[r.hold.hold] ?? null) : null;
  const form = (action, label, kind, icon) => ui.actForm({ action, hidden: [["id", r.dispatcher], ["wf", r.wf]], label, kind, icon });
  const open = here ? null : ui.btn({ href: page, kind: act ? ["sm", "ghost"] : ["sm"], icon: "chev-r", label: "Open its page" });
  const todo = held !== null
    ? `${held.charAt(0).toUpperCase()}${held.slice(1)}`
    : act ? html`<b>Resume</b> it, which runs step ${num(step + 1)}, or <b>Cancel</b> it` : you ? "resume or cancel it on a console that takes changes" : "a person resumes or cancels it on its page";
  const acts = !act ? (here ? null : ui.btn({ href: page, kind: ["sm"], icon: "chev-r", label: "Open its page" }))
    : held !== null ? html`${form("workflow-cancel", `Cancel ${short}`, ["sm", "danger"], "cancel")}${open}`
      : html`${form("workflow-resume", `Resume ${short}`, ["sm", "primary"], "play")}${form("workflow-cancel", `Cancel ${short}`, ["sm", "danger"], "cancel")}`;
  return {
    kind: "workflow-stopped", dispatcher: r.dispatcher, wf: r.wf, ...(Number.isSafeInteger(r.at) ? { at: r.at } : {}),
    ref: `${r.dispatcher} ${short}`, refHref: here ? null : page, rowHref: here ? null : page,
    title: `Workflow ${short} of ${r.dispatcher} stopped for ${you ? "you" : "a person"}`,
    lead: `${why} It stopped after step ${num(step)}, with ${usdText(n(r.spentMicros) ?? 0)} spent.${holds}`,
    // Its first sentence, for the list's one line: "workflow.limits.maxSteps" is no sentence's end.
    say: why.split(/\.\s/)[0].replace(/\.$/, ""), why: NEED_WHY["workflow-stopped"],
    todo, acts,
    after: act ? (held !== null ? "Cancel opens a preview first." : "Each opens a preview first; Resume is paid.") : null,
  };
}

/** The Needs you item of the workflow its page draws, stopped for a person, in full (`needItemHtml`): on its own page it leads nowhere. */
function stoppedHtml(view, row, wf) {
  const item = workflowStoppedItem(view, { dispatcher: row.id, wf: wf.wfId, reason: wf.reason, step: wf.step, at: wf.updatedAt, spentMicros: wf.spentMicros, wakeEvents: wf.wakeEvents, hold: wf.resumeHold ?? null }, { here: true });
  return needItemHtml(item, { size: "full", now: view.now, viewer: view?.role !== "operator", solid: true });
}

/**
 * What an open workflow holds back while a person decides it (`admitEvents`: an open workflow that waits for an event's rule takes
 * it, so no new workflow starts for it): said beside Resume where it stopped for a person and where it is paused, as the card asks.
 * `you`: an operator reads it as theirs to do; every other role, as a person's.
 */
const startsNothing = (wf, you = true) => (Array.isArray(wf.wakeEvents) && wf.wakeEvents.length ? ` Until ${you ? "you resume or cancel" : "a person resumes or cancels"} it, new events of ${andList(wf.wakeEvents)} start nothing.` : "");

const controlForm = (row, wf, action, label, kind, icon) => ui.actForm({ action, hidden: [["id", row.id], ["wf", wf.wfId]], label, kind, icon });

/** Where its checkpoint came from and how big it is, never its words. */
function checkpointParts(view) {
  const row = workflowRowOf(view);
  const wf = row?.selected;
  if (!wf) return null;
  const has = Number.isSafeInteger(wf.checkpointBytes) && wf.checkpointBytes > 0;
  const max = n(row.workflow?.checkpointMaxBytes);
  const writer = rows(wf.steps).find((s) => s.n === wf.checkpointStep) ?? null;
  const written = has && wf.checkpointStep ? html`by step ${num(wf.checkpointStep)}${writer && Number.isSafeInteger(writer.endedAt) ? html`, at ${clockHtml(writer.endedAt, view.now)}` : null}` : ENDED.includes(wf.phase) && wf.phase !== "finished" ? "deleted when the workflow ended" : "none yet";
  return { small: has ? `${bytes(wf.checkpointBytes)} of ${bytes(max)}` : "none", title: DISPATCHER_WORDS.checkpoint, body: html`${props([["Written", written], ["Size", has ? `${bytes(wf.checkpointBytes)} of ${bytes(max)}` : `none of ${bytes(max)}`], ["Holds", DISPATCHER_WORDS.checkpointHolds], ["Its words", "not shown"]])}${note(DISPATCHER_WORDS.checkpointNote)}` };
}
const bytes = (b) => (b >= 1024 ? `${Math.round((b / 1024) * 10) / 10} KB` : `${num(b)} bytes`);

/** How its steps run: the model and a step's bounds, its waits, what wakes it, its checkpoint and its bounds. */
function howParts(view) {
  const row = workflowRowOf(view);
  if (!row) return null;
  const w = row.workflow ?? {};
  const L = w.limits ?? {};
  const events = rows(w.wake?.events);
  return { title: DISPATCHER_WORDS.how, sub: row.id, end: changeLink(view, row.id), body: html`${props([
    ...purposeRow(row),
    ["Each step", `${modelName(row.model)}, at most $${row.maxCostUsd}, ${num(n(w.maxTurns))} turns and ${num(n(w.maxMinutes))} minutes, read-only, in a fresh container`],
    ["Waits", `${num(n(w.wake?.minMinutes))} to ${num(n(w.wake?.maxMinutes))} minutes${events.length ? ", or until an event" : ""}`],
    ["Wakes on", events.length ? andList(events) : "its time alone"],
    ["Reads", andList(rows(row.inputs))],
    ["Checkpoint", `at most ${bytes(n(w.checkpointMaxBytes))} of notes, handed to the next step as data`],
    ["Bounds", `at most ${num(n(L.maxActive))} open at once; each at most ${plural(n(L.maxSteps), "step")}, $${L.maxUsdPerWorkflow}, ${num(n(L.maxAgeHours))} hours and ${plural(n(L.maxWakesPerHour), "wake")} an hour`],
    ...(events.length ? [["Wakes only for", rows(w.wake?.sameFields).length ? `the same ${andList(rows(w.wake.sameFields))}: an event of another one starts a workflow of its own` : `any event of ${andList(events)}: it wakes every workflow that waits for it`]] : []),
    ["Jobs it started", startedLine(view, row)],
  ])}${note(DISPATCHER_WORDS.workflows)}${note(DISPATCHER_WORDS.totalsNote)}` };
}

/** `p-wwl-totals`: one workflow's steps, age, spend, wakes and checkpoint against its limits, and its Pause, Resume and Cancel. */
export function dispatcherTotals(view) {
  const row = workflowRowOf(view);
  const wf = row?.selected;
  if (!wf) return null;
  const L = row.workflow?.limits ?? {};
  const now = Number.isFinite(view.now) ? view.now : Date.now();
  const ageMs = Number.isSafeInteger(wf.startedAt) ? Math.max(0, (ENDED.includes(wf.phase) && Number.isSafeInteger(wf.updatedAt) ? wf.updatedAt : now) - wf.startedAt) : null;
  const ageText = (ms) => (ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`);
  const wakesHour = rows(wf.wakes).filter((t) => now - t < 3_600_000).length;
  const meterRow = (label, small, value, max, shown, cap) => html`<div class="meterrow"><span class="meterrow__l">${label}${small === null ? null : html`<small>${small}</small>`}</span>${ui.meter({ value, max, label: `${label}: ${shown} of ${cap}` })}<span class="meterrow__v">${shown} <span>/ ${cap}</span></span></div>`;
  const ends = Number.isSafeInteger(wf.startedAt) && Number.isSafeInteger(L.maxAgeHours) ? html`ends ${clockHtml(wf.startedAt + L.maxAgeHours * 3_600_000, view.now)} at the latest` : "its end not known";
  const meters = html`<div class="wf-meters">${meterRow("Steps", null, n(wf.step), n(L.maxSteps), num(n(wf.step)), num(n(L.maxSteps)))}${ageMs === null ? null : meterRow("Age", ENDED.includes(wf.phase) ? "when it ended" : ends, ageMs, n(L.maxAgeHours) * 3_600_000, ageText(ageMs), `${num(n(L.maxAgeHours))}h`)}${meterRow("Spent", n(wf.heldMicros) > 0 ? `${usdText(n(wf.heldMicros))} held for the step at work` : "no step at work, nothing held", n(wf.spentMicros) + n(wf.heldMicros), n(L.maxUsdPerWorkflowMicros), usdText(n(wf.spentMicros)), `$${L.maxUsdPerWorkflow}`)}${meterRow("Wakes this hour", null, wakesHour, n(L.maxWakesPerHour), num(wakesHour), num(n(L.maxWakesPerHour)))}</div>`;
  const forms = [];
  // A workflow stopped for a person has its Resume and Cancel where it says why, in its steps (the card's "in place of Waiting").
  if (canAct(view) && wf.phase !== "review") {
    const name = workflowName(wf.wfId);
    if (["waiting", "woken", "starting"].includes(wf.phase)) forms.push(controlForm(row, wf, "workflow-pause", `Pause ${name}`, ["sm"], "pause"));
    if (wf.phase === "paused") forms.push(controlForm(row, wf, "workflow-resume", `Resume ${name}`, ["sm"], "play"));
    if (!ENDED.includes(wf.phase)) forms.push(controlForm(row, wf, "workflow-cancel", `Cancel ${name}`, ["sm", "danger"], "cancel"));
  }
  return cardHtml({ title: DISPATCHER_WORDS.totals, body: html`${meters}${forms.length ? html`<div class="tk__acts">${forms}</div>` : null}` });
}

/** What a workflow can be: its states, and what each means. */
function phasesParts(view) {
  if (!workflowRowOf(view)) return null;
  return { title: DISPATCHER_WORDS.phases, sub: `${WORKFLOW_STATES.length} states`, body: tableOf(DISPATCHER_WORDS.phases, [["State"], ["What it means"]], WORKFLOW_STATES.map((s) => html`<tr><td>${ui.badge(s.tone, s.word, { icon: s.icon })}</td><td>${s.means}</td></tr>`)) };
}

/** `p-wwl-rest`: how it decides or runs, its checkpoint and what a workflow can be, each opened in place by the id its panel had. */
export function dispatcherRest(view) {
  const row = rowOf(view);
  if (!row) return null;
  const line = (id, icon, parts, small = null) => (parts === null ? null : opensLine({ mark: ui.icon(icon, { size: "sm" }), title: parts.title, small }, html`${parts.body}${parts.end ?? null}`, { id }));
  const shadow = shadowRowOf(view) !== null;
  const checkpoint = shadow ? null : checkpointParts(view);
  const started = shadow ? null : startedParts(view);
  return cardHtml({ title: ui.REST_TITLE, body: html`<ul class="ways ways--in">${shadow
    ? html`${line("p-wwl-engine", "info", engineParts(view), modelName(row.model))}<li><a href="${hrefOf("watch")}#wwc-day">${ui.icon("clock", { size: "sm" })}<span><b>${DISPATCHER_WORDS.meet}</b><small>every dispatcher's day, side by side</small></span></a></li>`
    : html`${line("p-wwl-started", "play", started, started?.small ?? null)}${proposalsOf(row) === 0 ? null : html`<li><a href="${hrefOf("watch")}#p-wwc-sug">${ui.icon("clock", { size: "sm" })}<span><b>What it suggests</b><small>${proposalsOf(row) === 1 ? "1 waits" : `${num(proposalsOf(row))} wait`}</small></span></a></li>`}${line("p-wwl-how", "info", howParts(view), modelName(row.model))}${line("p-wwl-checkpoint", "folder", checkpoint, checkpoint?.small ?? null)}${line("p-wwl-phases", "flows", phasesParts(view), plural(WORKFLOW_STATES.length, "state"))}`}</ul>` });
}

/** The page's head: a page under Watch, by its dispatcher. */
export const dispatcherHead = (view) => { const id = typeof view?.query?.id === "string" ? view.query.id : "A dispatcher"; return { title: id }; };

/** Which of the two layouts a dispatcher's page draws: one in shadow, or one in steps. */
export const dispatchersPageKind = (view) => {
  const row = rowOf(view);
  if (row) return row.mode === "workflow" ? "workflow" : "shadow";
  return "shadow";
};
