/**
 * What a learning automation may start, what it started and what it suggests (issue #1268, the WorkWatchLearn card's `p-wwl-may`,
 * `p-wwl-started` and `p-wwl-suggests`), on the page of one that follows something in steps; and the suggestions as Home draws them.
 *
 * Everything drawn is `dispatchers-view.mjs`'s read: a viewer reads the list, the counts and what became of each start, and nobody's
 * name; the words of a suggestion are a model's, an operator's alone and marked as the agent's. Each button is a form the console's one
 * preview and Confirm take (`dispatcher-actions.mjs`), a person's alone. Look at it is a link: it opens New automation with the
 * suggestion's own fields filled in, and that page's own preview is what makes one.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, clockHtml, exactTimeHtml, usdText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { byAgent } from "../needs-you.mjs";
import { fillHrefOf } from "../chat-parts.mjs";
import { shortWorkflowId } from "../dispatcher-actions.mjs";
import { STARTS_KEPT } from "@edgehero/pi-dispatch/dispatcher-start-store";
import { SHADOW_BAR } from "@edgehero/pi-dispatch/shadow-bar";
import { shortRef } from "../../words.mjs";
import { cronWords } from "./automation.mjs";

export const START_WORDS = Object.freeze({
  may: "What it may start",
  mayHelp: "is a list a person wrote. A step picks from it, and never what a job works on: one that changes code works on the issue its watch rule keeps for the event",
  mayNote: `A person writes this list. One that changes code starts in shadow. Once ${SHADOW_BAR.same} of its last ${SHADOW_BAR.compared} were right, you can let it start.`,
  mayNoteOthers: `A person writes this list. One that changes code starts in shadow. Once ${SHADOW_BAR.same} of its last ${SHADOW_BAR.compared} were right, an operator can let it start.`,
  none: "It may start nothing",
  noneWords: "Its list is empty, so its steps only read. Add an automation to the list to let it start one.",
  noneWordsOthers: "Its list is empty, so its steps only read. An operator can add an automation to it.",
  stopped: "Every start is stopped",
  stoppedWords: "Its steps go on, and nothing they ask for is started. Only a person turns it on again.",
  unread: "What it started could not be read",
  unreadWords: "Valkey did not answer, so its list, its starts and its suggestions are not shown. This is not an empty list.",
  started: "What it started",
  startedNone: "Nothing yet. What a step asks for is written down here before it starts, or as what it would have started.",
  startedNote: "Each is written down before it starts, once per issue in a workflow. What it starts can start nothing more through it, and merges only by its own grant.",
  suggests: "pi suggests",
  suggestsNone: "Nothing waits. A step may suggest a schedule of its own; it shows here and on Home.",
  suggestsNote: "Look at it opens New automation, filled in. Nothing is made until you save it there. It goes after 30 days.",
  suggestsHeld: "Its words are a model's, for an operator to read.",
});

/** Why a start did not happen, each of `START_REASONS` in a person's words. */
export const START_REASON_WORDS = Object.freeze({
  "not-listed": "it is not on the list",
  "already-asked": "this workflow asked for it before",
  stopped: "every start was stopped",
  "dispatcher-paused": "this learning automation was paused",
  paused: "a pause held it",
  "automation-gone": "it is no longer in the triggers file",
  "automation-off": "it was switched off",
  "no-event": "its workflow keeps no event it could be about",
  "event-gone": "the event is no longer kept",
  "no-issue": "the watch rule kept no issue for the event",
  "not-open": "the issue was not open",
  busy: "another run was on it",
  "open-pull-request": "a pull request was open on it",
  "day-limit": "its limit for the day was reached",
  "cap-changed": "its dollar limit changed after it was asked for",
  "workflow-limit": "the workflow's own limits had no room for it",
  unread: "something checked before a start could not be read",
  unrecorded: "it could not be written down first",
  "not-asked": "its step's end was not recorded, so it was not asked for",
  "workflow-ended": "its workflow ended first",
  "switched-off": "a person put it back in shadow first",
  "refused-at-pickup": "its run was refused when it was picked up",
  "job-lost": "its job was lost from the queue",
});

const rows = (value) => (Array.isArray(value) ? value : []);
const n = (value) => (Number.isSafeInteger(value) ? value : 0);
const num = (x) => x.toLocaleString("en-US");
const orList = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const say = (words) => html`<p class="wf-say"><span>${words}</span></p>`;
const card = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const tiles = (...items) => html`<div class="stts stts--2">${items}</div>`;
const tile = (mark, title, words) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${words}</p></div></article>`;
const table = (label, heads, body) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt"><thead><tr>${heads.map((h) => (h === "" ? html`<th scope="col"><span class="sr">What you can do</span></th>` : html`<th scope="col">${h}</th>`))}</tr></thead><tbody>${body}</tbody></table></div>`;
const two = (title, small) => html`<span class="wt__t"><b>${title}</b><small>${small}</small></span>`;

const oneOf = (view) => view?.data?.dispatchers?.one ?? null;
const rowOf = (view) => { const row = oneOf(view)?.row ?? null; return row?.mode === "workflow" ? row : null; };
const operatorOf = (view) => view?.role === "operator";
const mayChange = (view) => canAct(view) && changesOffered(view);
const listHref = (id) => `${hrefOf("trigger-add", { starts: "learning", dispatcher: id })}#p-wae-learn`;
const flowHref = (id, wf) => hrefOf("dispatchers", { id, wf });

/** How one entry of the list stands: its badge. A stop holds every start, so an entry that starts says stopped meanwhile. */
function stateBadge(s, stopped) {
  if (s.state === "gone") return ui.badge("attention", "not in the file", { icon: "attention" });
  if (s.state === "off") return ui.badge("idle", "switched off", { icon: "pause" });
  if (s.state === "shadow") return ui.badge("idle", "in shadow", { icon: "eye" });
  return stopped ? ui.badge("attention", "stopped", { icon: "pause" }) : ui.badge("ok", "starts it", { icon: "done" });
}

/** Its record in shadow. The store keeps the last 200 of what its steps asked for; past that a word given on an older one is gone. */
const barWords = (bar, full) => (n(bar?.compared) === 0 ? (full ? `none judged of the last ${num(STARTS_KEPT)}` : "none judged yet") : `${num(n(bar.same))} of ${n(bar.compared) >= SHADOW_BAR.compared ? "the last " : ""}${num(n(bar.compared))} right`);

/** An entry's one act for a person who may change things here, or in words what it still needs. */
function mayAct(view, row, s) {
  const named = [["id", row.id], ["name", s.name]];
  if (s.state === "shadow" && !s.bar?.met) return `needs ${SHADOW_BAR.same} right of its last ${SHADOW_BAR.compared}`;
  if (!mayChange(view)) return null;
  if (s.state === "shadow") return ui.actForm({ action: "dispatcher-start-on", hidden: named, label: "Let it start", kind: ["sm"] });
  if (s.state === "on") return ui.actForm({ action: "dispatcher-start-off", hidden: named, label: "Put back in shadow", kind: ["sm"] });
  return ui.btn({ href: listHref(row.id), kind: ["sm"], label: "Take off" });
}

/** `p-wwl-may`: the list a person wrote, how each entry stands, its record in shadow, and the one button that stops every start. */
export function dispatcherMay(view) {
  const row = rowOf(view);
  if (!row) return null;
  if (oneOf(view).startsUnavailable) return card({ title: START_WORDS.may, body: tiles(tile("fix", START_WORDS.unread, START_WORDS.unreadWords)) });
  const change = mayChange(view) ? ui.btn({ href: listHref(row.id), kind: ["sm"], icon: "edit", label: "Change the list" }) : null;
  const starts = row.starts ?? null;
  const list = rows(starts?.list);
  if (list.length === 0) return card({ title: START_WORDS.may, body: html`${tiles(tile(null, START_WORDS.none, mayChange(view) ? START_WORDS.noneWords : START_WORDS.noneWordsOthers))}${change === null ? null : html`<div class="tk__acts">${change}</div>`}` });
  const cap = row.workflow?.limits?.maxUsdPerWorkflow;
  const body = list.map((s) => {
    const reads = s.kind === "investigation";
    const name = reads ? html`<a class="link" href="${hrefOf("watch", { rule: s.name })}">${s.name}</a>` : Number.isSafeInteger(s.index) ? html`<a class="link" href="${hrefOf("trigger", { index: String(s.index) })}">${s.name}</a>` : s.name;
    const labels = rows(s.labels);
    const small = reads ? "reads only" : html`changes code${labels.length ? `, by the label ${orList(labels)}` : null}${s.wasOn ? ". What it was judged on changed, so it is in shadow again" : null}`;
    const soFar = s.state === "shadow" ? barWords(s.bar, starts.full === true) : `${atLeast(starts)}${num(n(s.week))} this week`;
    const what = reads ? `a read-only job, inside this workflow's own $${cap}` : `the issue ${orList(rows(s.issues))} keeps, and no other`;
    return html`<tr><td>${two(name, small)}</td><td>${stateBadge(s, Boolean(starts.stopped))}</td><td>${soFar}</td><td>${what}</td><td>${mayAct(view, row, s)}</td></tr>`;
  });
  const by = operatorOf(view) && typeof starts.stopped?.by === "string" ? starts.stopped.by : null;
  const held = starts.stopped ? ui.banner({ status: "attention", icon: "pause", title: START_WORDS.stopped, body: html`Stopped${by === null ? null : ` by ${by}`}${Number.isSafeInteger(starts.stopped.at) ? html` at ${exactTimeHtml(starts.stopped.at)}` : null}. ${START_WORDS.stoppedWords}`, sm: true }) : null;
  const stop = !mayChange(view) ? null : starts.stopped
    ? ui.actForm({ action: "dispatcher-starts-resume", label: "Turn starts on again", kind: ["sm"], icon: "play" })
    : ui.actForm({ action: "dispatcher-starts-stop", label: "Stop every start", kind: ["sm", "danger"], icon: "pause" });
  return card({ title: START_WORDS.may, help: ui.tip({ what: "what it may start", body: START_WORDS.mayHelp, docs: "docs/dispatchers.md#what-its-steps-may-start" }), sub: `${num(list.length)} listed`, body: html`${held}${table(START_WORDS.may, ["Automation", "Now", "So far", "On what", ""], body)}${note(operatorOf(view) ? START_WORDS.mayNote : START_WORDS.mayNoteOthers)}${stop === null && change === null ? null : html`<div class="tk__acts">${stop}${change}</div>`}` });
}

/** What became of one start: its badge. */
function becameBadge(r) {
  const paid = Number.isSafeInteger(r.costMicros) ? `, ${usdText(r.costMicros)}` : "";
  if (r.phase === "would") return ui.badge("idle", "would have started", { icon: "eye" });
  if (r.phase === "not") return ui.badge("refused", "not started", { icon: "refused" });
  if (r.phase === "asked") return ui.badge("idle", "asked for", { icon: "hourglass" });
  if (r.phase === "starting") return ui.badge("running", "starting", { icon: "running" });
  if (r.phase === "started") return ui.badge("running", "started", { icon: "running" });
  if (r.ok === null || r.ok === undefined) return ui.badge("idle", `ended${paid}`, { icon: "minus" });
  return r.ok ? ui.badge("ok", `finished${paid}`, { icon: "done" }) : ui.badge("failed", `failed${paid}`, { icon: "failed" });
}

/** A person's word on a start in shadow, or the form that gives one; for a start that did not happen, why. */
function wordOf(view, row, r) {
  if (r.phase === "not") return r.reason === null || r.reason === undefined ? "for a reason this console does not know" : START_REASON_WORDS[r.reason];
  if (r.phase !== "would") return null;
  if (r.mark) return `${r.mark.right ? "right" : "wrong"}${operatorOf(view) && typeof r.mark.by === "string" ? `, by ${r.mark.by}` : ""}`;
  if (r.kind === "investigation") return null;
  if (!mayChange(view)) return "waits for an operator's word";
  const form = (word, label, icon, kind) => ui.actForm({ action: "dispatcher-start-mark", hidden: [["id", row.id], ["start", r.id], ["word", word]], label, icon, kind, atOnce: true });
  return html`<div class="tk__acts">${form("right", "Right", "done", ["sm"])}${form("wrong", "Wrong", "failed", ["sm", "ghost"])}</div>`;
}

/** How many starts stand open in the list; the older ones are folded under them. */
export const STARTED_FIRST = 10;
/** `p-wwl-started`: what its steps started or would have, the newest first, each with the step that asked and what became of it. */
export function dispatcherStarted(view) {
  const row = rowOf(view);
  if (!row || oneOf(view).startsUnavailable || !row.starts) return null;
  const list = rows(row.starts.recent);
  if (list.length === 0) return card({ title: START_WORDS.started, body: say(START_WORDS.startedNone) });
  const body = list.map((r) => {
    const asked = html`${r.wf === null || r.wf === undefined ? "a workflow" : html`<a class="link" href="${flowHref(row.id, r.wf)}">${shortWorkflowId(r.wf)}</a>`}${Number.isSafeInteger(r.step) ? `, step ${num(r.step)}` : null}`;
    const run = typeof r.jobId === "string" ? hrefOf("run", { id: r.jobId }) : null;
    const on = typeof r.ref === "string" ? html`<a class="link" href="${hrefOf("task", { item: r.ref })}">${shortRef(r.ref)}</a>` : run === null ? "the event" : html`<a class="link" href="${run}">its run</a>`;
    // One on an issue links its run from what became of it, so both are a press away.
    const became = typeof r.ref === "string" && run !== null && r.phase !== "would" && r.phase !== "not" ? html`<a class="link" href="${run}">${becameBadge(r)}</a>` : becameBadge(r);
    return html`<tr><td>${clockHtml(r.at, view.now)}</td><td>${two(r.name, asked)}</td><td>${on}</td><td>${became}</td><td>${wordOf(view, row, r)}</td></tr>`;
  });
  const total = n(row.starts.total);
  const heads = ["At", "Automation", "On", "What became of it", operatorOf(view) ? "Your word" : "A person's word"];
  const older = body.slice(STARTED_FIRST);
  const rest = older.length === 0 ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>Older ones</b><span>${num(older.length)}</span></summary><div class="wf-fold__b">${table("Older ones", heads, older)}</div></details>`;
  return card({ title: START_WORDS.started, sub: `the last ${num(list.length)}${total > list.length ? ` of the ${num(total)}${row.starts.full ? " kept" : ""}` : ""}, newest first`, body: html`${table(START_WORDS.started, heads, body.slice(0, STARTED_FIRST))}${rest}${note(START_WORDS.startedNote)}` });
}

/** Where Look at it goes: New automation with the suggestion's own fields, by the link the Assistant's card of a new one opens. */
export const suggestionHref = (p) => fillHrefOf("trigger-add", { trigger: { kind: "cron", pattern: p.pattern, task: p.task, ...(Number.isSafeInteger(p.maxTurns) ? { maxTurns: p.maxTurns } : {}) } });

/** One suggestion as an operator reads it: its title, its schedule and limit, why in the agent's words, who asked, and its two buttons. */
/** What both draw of it. */
function suggestionParts(view, id, p) {
  const when = cronWords(p.pattern) ?? `On the schedule ${p.pattern}`;
  const limit = Number.isSafeInteger(p.maxTurns) ? `, at most ${num(p.maxTurns)} turns a run` : "";
  const from = p.wf === null || p.wf === undefined ? html`from <a class="link" href="${hrefOf("dispatchers", { id })}">${id}</a>` : html`from ${id}, <a class="link" href="${flowHref(id, p.wf)}">${shortWorkflowId(p.wf)}</a>${Number.isSafeInteger(p.step) ? `, step ${num(p.step)}` : null}`;
  const acts = mayChange(view) ? html`<div class="tk__acts">${ui.btn({ href: suggestionHref(p), kind: ["sm"], label: "Look at it" })}${ui.actForm({ action: "dispatcher-proposal-dismiss", hidden: [["id", id], ["proposal", p.id]], label: "Not now", kind: ["sm", "ghost"] })}</div>` : null;
  return { say: html`${when}${limit}. ${byAgent(p.why)}`, from, acts };
}
export function suggestionItem(view, id, p) {
  const { say: said, from, acts } = suggestionParts(view, id, p);
  return html`<li class="sg">${ui.icon("clock", { size: "sm" })}<div class="sg__m"><b>${p.title}</b><p>${said}</p><small>${from}</small>${acts}</div></li>`;
}
/** The same as the first thing pi suggests on Home. */
export function suggestionLead(view, id, p) {
  const { say: said, from, acts } = suggestionParts(view, id, p);
  return html`<p class="ask1__s">${p.title}</p><p class="ask1__t">${said} <span>${capFrom(from)}</span></p>${acts}`;
}
const capFrom = (from) => html`It comes ${from}.`;

export const suggestsTitle = () => html`<span class="wf-pi wf-pi--sm" aria-hidden="true">pi</span> ${START_WORDS.suggests}`;

/** Whether the page draws what it suggests: beside its list then, and the list the width of the page where it suggests nothing. */
export const suggestsHere = (view) => { const row = rowOf(view); return row !== null && !oneOf(view).startsUnavailable && (row.workflow?.proposes === true || proposalsOf(row) > 0); };
const proposalsOf = (row) => (Array.isArray(row.proposals) ? row.proposals.length : n(row.proposals));

/** `p-wwl-suggests`: the schedules its steps suggested, for an operator; every other role reads how many wait. */
export function dispatcherSuggests(view) {
  if (!suggestsHere(view)) return null;
  const row = rowOf(view);
  const list = Array.isArray(row.proposals) ? row.proposals : null;
  const count = proposalsOf(row);
  const sub = count === 0 ? null : `${num(count)} ${count === 1 ? "automation" : "automations"}`;
  if (count === 0) return card({ title: suggestsTitle(), body: say(START_WORDS.suggestsNone) });
  if (!operatorOf(view) || list === null) return card({ title: suggestsTitle(), sub, body: say(START_WORDS.suggestsHeld) });
  return card({ title: suggestsTitle(), sub, body: html`<ul class="sgs">${list.map((p) => suggestionItem(view, row.id, p))}</ul>${mayChange(view) ? note(START_WORDS.suggestsNote) : null}` });
}

/** What How it runs says of its starts: how many this week and of which kind, or that its steps only read. */
export function startedLine(view, row) {
  if (oneOf(view)?.startsUnavailable) return "not known: Valkey did not answer";
  return startedWords(row?.starts ?? null);
}

const atLeast = (starts) => (starts?.weekCut === true ? "at least " : "");
/** The same from one row's `starts`, as Automations says it too. A list that a person emptied hides nothing of what was started before. */
export function startedWords(starts) {
  const total = n(starts?.week?.all);
  if (total === 0) return rows(starts?.list).length === 0 && rows(starts?.recent).length === 0 ? "none: a step only reads" : starts?.weekCut === true ? `none among the last ${num(STARTS_KEPT)} it asked for` : "none this week";
  const reads = n(starts.week.reads);
  return `${atLeast(starts)}${num(total)} this week, ${reads === total ? (total === 1 ? "read-only" : "all of them read-only") : `${num(total - reads)} of them on code`}`;
}
