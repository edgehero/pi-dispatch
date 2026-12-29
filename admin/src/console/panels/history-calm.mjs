/**
 * An automation's History tab (issue #1710, the WorkAutomationHistoryCalm card): what did it do, and what comes next?
 *
 *   p-wahc-day    what became of the runs that started in the last 24 hours, as one bar, with what they cost;
 *   p-wahc-runs   those runs, at work first, then its newest, each to its own page; every run is a click away;
 *   p-wahc-line   what waits in line and for what, with Cancel, and how a person starts one;
 *   p-wahc-gets   a line a machine: as this automation says, or what is different there;
 *   p-wahc-rest   its merging, its schedule with Fire now, what a change does to a job in line, a sandbox, and Delete.
 *
 * A read that did not answer is said as not known, never as none, and never drawn as fine. The parts behind the lines and their rules
 * are `automation-history.mjs`; a viewer reads no title, no reason and no button, an agent token ids, outcomes, times and counts.
 */
import { MACHINES_WORDS } from "../../trigger-machines-view.mjs";
import { parseRunFilter } from "../../run-filter.mjs";
import { activeMatchesTrigger } from "../../trigger-match.mjs";
import { refusedJobWords, shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { partsHtml, waitWhy } from "../wait-words.mjs";
import { automationOf, automationRowMissing, automationTabHref, grantOf, noRowCard, wfCard } from "./automation-page.mjs";
import { HISTORY_WORDS, beforePart, deletePart, drawn, elsewherePart, fileTroubleOf, fireNowPart, getsPart, healthOf, historyRead, keyOf, listedRuns, matched, otherLines, runsHref, schedulePart, startPart, startedAt } from "./automation-history.mjs";
import { ageText, cancellable, canAct, changesOffered, costText, count, exactTimeHtml, moneyHtml, outcomeParts, plural, runCost, timeHtml, waitingFloor } from "./common.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { pageMarks } from "./overview.mjs";
import { code, opens, opensAtEnd, opensLine, says } from "./project-parts.mjs";
import { runMark } from "./run-marks.mjs";

/** The card's own words, for the docs, the ledger and the tests. */
export const HISTORY_PAGE_WORDS = Object.freeze({
  day: "The last 24 hours",
  dayNone: "No run of it started in the last 24 hours.",
  dayNoneEnded: "No run of it ended in the last 24 hours.",
  runs: "Its runs",
  older: "none started in the last 24 hours",
  line: "In line",
  gets: "What its jobs get",
  same: "as this automation says",
  merging: "Merging, and its record",
  schedule: "Schedule and Fire now",
  before: "Before you change it",
  beforeSub: "what a job in line keeps",
  sandbox: "Prepare a sandbox",
  sandboxSub: "as this automation",
  remove: "Delete it",
  removeSub: "its lines can be pasted back",
});
const W = HISTORY_PAGE_WORDS;

const agentOf = (view) => view?.role === "agent";
const you = (view) => view?.role === "operator";
const sys = (text) => html`<p class="wf-sys__l">${text}</p>`;
const icon = (name) => ui.icon(name, { size: "sm" });
const lower = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const detail = (view) => view?.data?.triggerDetail ?? null;
const subsOf = (view) => (Array.isArray(view?.data?.subscriptions) ? view.data.subscriptions : []);

// ---- its runs --------------------------------------------------------------------------------------------------------------------

/** Its jobs at work now, the longest first, or null where the queue was not read whole: one may then be at work and not be here. */
function atWork(view) {
  const s = view?.data?.snapshot ?? null;
  const t = automationOf(view);
  if (s === null || !Array.isArray(s.active) || s.activeUnreachable === true) return null;
  return s.active.filter((row) => activeMatchesTrigger(row, t)).sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity));
}

const ASKS = Object.freeze(["awaiting-input", "awaiting-approval"]);
/** Whether a run that ended by asking still waits for its person. With the requests not read, it is taken as waiting: never as answered. */
const stillAsks = (r, marks) => ASKS.includes(keyOf(r)) && (marks === null || Object.hasOwn(marks.runs, r.jobId));

/** What became of a run, as the bar and its line count it: `ok`, `you`, `bad` or `no`. */
export const cameTo = (r, marks) => (ASKS.includes(keyOf(r)) ? (stillAsks(r, marks) ? "you" : "no") : keyOf(r) === "completed" ? "ok" : keyOf(r) === "failed" || keyOf(r) === "refused" ? "bad" : "no");

/** The day's runs by what became of them: `[look, its words, how many, the runs filter's outcome]`, in the bar's order. */
function dayParts(view, runs, work) {
  const marks = pageMarks(view);
  const n = (test) => runs.filter(test).length;
  const asks = n((r) => stillAsks(r, marks));
  return [
    ["ok", "completed", n((r) => keyOf(r) === "completed"), "completed"],
    ["run", work.length === 1 ? "works" : "work", work.length, null],
    ["you", `${asks === 1 ? "asks" : "ask"} ${you(view) ? "you" : "a person"}`, asks, runs.some((r) => stillAsks(r, marks) && keyOf(r) === "awaiting-approval") ? "awaiting-approval" : "awaiting-input"],
    ["bad", "failed", n((r) => keyOf(r) === "failed"), "failed"],
    ["bad", "refused", n((r) => keyOf(r) === "refused"), "refused"],
    ["no", "asked before", n((r) => ASKS.includes(keyOf(r)) && !stillAsks(r, marks)), null],
    ["no", "cancelled", n((r) => keyOf(r) === "cancelled"), "cancelled"],
    ["no", "ended otherwise", n((r) => ![...ASKS, "completed", "failed", "refused", "cancelled"].includes(keyOf(r))), null],
  ].filter(([, , how]) => how > 0);
}

/** What the day's runs were billed, and how many of them a plan carried: the panel's line at its right. */
function daySpent(view, runs) {
  if (agentOf(view) || runs.length === 0) return null;
  const costs = runs.map((r) => runCost(r, subsOf(view)));
  // Nothing of it was metered: a sum of nothing would read as free.
  if (costs.every((c) => c === null)) return html`<span class="rn-p">What ${runs.length === 1 ? "it" : "they"} cost was <b>not metered</b></span>`;
  const usd = costs.reduce((sum, c) => sum + (c && Number.isFinite(c.usd) ? c.usd : 0), 0);
  const of = (...kinds) => costs.filter((c) => c && kinds.includes(c.class)).length;
  const more = [[of("plan", "subscription"), "on plans"], [of("plan-credit"), "on included credit"], [costs.filter((c) => c === null).length, "not metered"]].filter(([n]) => n > 0).map(([n, words]) => `, ${count(n)} ${words}`).join("");
  return html`<span class="rn-p">${detail(view)?.historyIncomplete === true ? "at least " : ""}<b>${moneyHtml(Math.round(usd * 1_000_000))}</b> paid${more}</span>`;
}

/** What became of a run in a few words, for a line with room for no more: never one word for what failed, was refused and was cancelled. */
export function cameToShort(view, r, marks) {
  if (ASKS.includes(keyOf(r))) return stillAsks(r, marks) ? `waits for ${you(view) ? "you" : "a person"}` : "asked, and waits no more";
  return keyOf(r) === "completed" ? "went well" : lower(outcomeParts(r, { link: false }).word);
}

/** `p-wahc-day`: the last 24 hours as one bar, each part opening its runs. */
export function historyDay(view) {
  const t = automationOf(view);
  if (!drawn(view)) return null;
  if (!historyRead(view)) return wfCard({ title: W.day, body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${matched(view) ? HISTORY_WORDS.runsUnread : HISTORY_WORDS.unmatched}</span></p>` });
  const { day, runs } = listedRuns(view);
  const mine = day ? runs : [];
  const atNow = atWork(view), work = atNow ?? [];
  const total = mine.length + work.length;
  const floor = html`${detail(view)?.historyIncomplete === true ? sys("Not every run was read, so there may be more.") : null}${atNow === null ? sys("Whether one is at work now could not be read.") : null}`;
  if (total === 0) return wfCard({ title: W.day, body: html`<p class="wf-say"><span>${atNow === null ? W.dayNoneEnded : W.dayNone}</span></p>${floor}` });
  const base = runsHref(view, t);
  const hrefFor = (look, n, outcome) => {
    if (look === "run") return n === 1 ? hrefOf("run", { id: work[0].jobId }) : hrefOf("jobs");
    const query = Object.fromEntries(new URLSearchParams(base === null ? "" : base.slice(base.indexOf("?") + 1)));
    return base !== null && outcome !== null && parseRunFilter({ ...query, outcome }).filter ? hrefOf("runs", { ...query, outcome }) : null;
  };
  const part = ([look, words, n, outcome]) => {
    const href = hrefFor(look, n, outcome);
    return html`<a class="bc--${look} bc-${Math.max(1, Math.round((n / total) * 12))}"${href === null ? null : html` href="${href}"`}><svg height="16" width="100%" aria-hidden="true"><rect width="100%" height="16" rx="5"/></svg><b>${count(n)}</b><span>${words}</span></a>`;
  };
  return wfCard({ title: W.day, end: daySpent(view, mine), body: html`<div class="bc" role="group" aria-label="${`What became of ${plural(total, "run")}`}">${dayParts(view, mine, work).map(part)}</div>${floor}` });
}

/** What the lanes' cards know of a run's task: its pull request, only where this run is the last one on it. */
function pullRequestOf(view, r) {
  const cards = Object.values(view?.data?.snapshot?.work?.cards ?? {}).flatMap((lane) => (Array.isArray(lane) ? lane : []));
  const card = cards.find((c) => c?.last?.runId === r.jobId) ?? null;
  const pr = card?.pr ?? null;
  if (!Number.isSafeInteger(pr?.number)) return null;
  return `pull request #${pr.number}${pr.state === "merged" ? ", merged" : pr.state === "closed" ? ", closed" : pr.draft === true ? ", a draft" : pr.state === "open" ? ", open" : ""}`;
}

/** What a run that asked wants, in the reader's words. */
const askWords = (view, r) => (keyOf(r) === "awaiting-input" ? `asks ${you(view) ? "you" : "a person"} a question` : you(view) && r?.approval?.action === "budget-raise" ? "asks for more budget" : `asks ${you(view) ? "you" : "a person"} for an approval`);

/** What became of a run, as the small line under its task. */
function cameToWords(view, r, marks) {
  if (agentOf(view)) return typeof r.key === "string" ? r.key : "not known";
  if (ASKS.includes(keyOf(r))) return stillAsks(r, marks) ? askWords(view, r) : "asked, and waits no more";
  const { word, quiet, note, why } = outcomeParts(r, { link: false });
  if (quiet && r?.noChange !== true) return pullRequestOf(view, r) ?? lower(word);
  return why === null || note || !you(view) ? lower(word) : html`${lower(word)}: ${why}`;
}

/** A task's name: its title for an operator, else its reference; a run in a folder has neither, and is called by what became of it. */
function taskName(view, r) {
  const item = workItemOfRun(r);
  if (agentOf(view)) return r.jobId;
  const title = you(view) && item !== null ? view?.data?.workTitles?.titles?.[item] ?? null : null;
  if (typeof title === "string" && title !== "") return title;
  return typeof r?.target === "string" && r.target !== "" ? shortRef(r.target) : null;
}

const RUNS_SHOWN = 6;
const LOOKS = Object.freeze({ ok: "done", you: "person", bad: "fix", no: "none" });

/** `p-wahc-runs`: what is at work, then its newest runs, a line each to its own page. */
export function historyRuns(view) {
  const t = automationOf(view);
  if (t === null || automationRowMissing(view)) return noRowCard(view);
  const { day, runs, all } = listedRuns(view);
  const work = atWork(view);
  const href = runsHref(view, t);
  const end = href === null ? null : html`<a class="link" href="${href}">${all > 0 ? `All ${detail(view)?.historyIncomplete ? "at least " : ""}${count(all)}` : "On Runs"}</a>`;
  const trouble = fileTroubleOf(view);
  const foot = html`${work === null && !agentOf(view) ? sys("Which of its runs are at work now is not known.") : null}${trouble === null ? null : html`<p class="wf-say"><span>${trouble}</span></p>`}`;
  const marks = pageMarks(view);
  const line = (id, mark, title, small, cost, at) => html`<li><a href="${hrefOf("run", { id })}">${mark}<span class="rn-t"><b>${title}</b><small>${small}</small></span><span class="rn-c">${cost}</span><span class="rn-a">${at}</span></a></li>`;
  const doing = (row) => {
    const p = row.progress;
    if (Number.isSafeInteger(p?.phase?.index) && Number.isSafeInteger(p.phase.count)) return `step ${p.phase.index + 1} of ${p.phase.count}`;
    return Number.isSafeInteger(p?.turn) ? `turn ${p.turn}` : "at work";
  };
  const lines = [
    ...(work ?? []).map((row) => line(row.jobId, runMark("work"), taskName(view, row) ?? "At work", doing(row), typeof row.host === "string" ? `on ${row.host}` : "", Number.isFinite(row.startedAt) && Number.isFinite(view.now) ? ageText(view.now - row.startedAt) : "")),
    ...(historyRead(view) ? runs : []).map((r) => {
      const name = taskName(view, r);
      const words = cameToWords(view, r, marks);
      const small = name === null ? (typeof r.host === "string" ? `on ${r.host}` : r.jobId) : words;
      return line(r.jobId, runMark(LOOKS[cameTo(r, marks)], { you: you(view) }), name ?? (typeof words === "string" ? upper(words) : words), small, agentOf(view) ? "" : costText(runCost(r, subsOf(view))), startedAt(r) === null ? "" : timeHtml(startedAt(r), view.now));
    }),
  ].slice(0, RUNS_SHOWN);
  const none = historyRead(view) ? HISTORY_WORDS.runsNone : matched(view) ? "Not known: the run history could not be read just now." : HISTORY_WORDS.unmatched;
  return wfCard({ title: W.runs, sub: day || !historyRead(view) || runs.length === 0 ? null : W.older, end, body: html`${lines.length === 0 ? html`<p class="wf-say"><span>${none}</span></p>` : html`<ul class="rn">${lines}</ul>`}${foot}` });
}

// ---- in line, and how it starts --------------------------------------------------------------------------------------------------

const LINE_SHOWN = 5;

/** The jobs of it in line, a line each with what it waits for and Cancel; one a change would refuse now says that in place of its wait. */
function lineRows(view, queued) {
  const t = automationOf(view);
  const rows = new Map((view?.data?.snapshot?.waiting?.rows ?? []).map((r) => [r?.jobId, r]));
  const skewed = new Map((Array.isArray(detail(view)?.skewed) ? detail(view).skewed : []).map((r) => [r.jobId, r]));
  // One a change would refuse is said first: it is the one a person must know of.
  const sorted = [...queued].sort((a, b) => Number(skewed.has(b.jobId ?? b.id)) - Number(skewed.has(a.jobId ?? a.id)));
  return sorted.slice(0, LINE_SHOWN).map((q) => {
    const id = q.jobId ?? q.id;
    const row = { ...rows.get(id), ...q };
    // A waiting row names its task by its item (`github:acme/web#433`); a skew read's own row by nothing, so the queue's row says it.
    const target = typeof row.target === "string" && row.target !== "" ? row.target : typeof row.item === "string" && row.item.includes(":") ? row.item.slice(row.item.indexOf(":") + 1) : null;
    const item = typeof row.item === "string" ? row.item : workItemOfRun({ kind: t.forge ?? null, target });
    const title = you(view) && item !== null ? view?.data?.workTitles?.titles?.[item] ?? null : null;
    const name = agentOf(view) || target === null ? id : typeof title === "string" && title !== "" ? title : shortRef(target);
    const refused = skewed.get(id);
    const since = Number.isFinite(row.queuedAt) ? row.queuedAt : Date.parse(row.queuedAt ?? "");
    const why = refused ? html`would be refused now ${refusedJobWords(refused)}` : you(view) ? partsHtml(waitWhy(row) ?? []) : Number.isFinite(since) ? html`waits since ${exactTimeHtml(since)}` : "waits";
    const cancel = canAct(view) && changesOffered(view) && cancellable(row) ? ui.actForm({ action: "cancel-queued", hidden: [["jobId", String(id)], ["queue", row.queue]], label: "Cancel", kind: ["sm", "ghost"] }) : null;
    return { mark: refused ? ui.mark("fix") : icon("chain"), title: name, small: why, href: hrefOf("run", { id }), act: cancel };
  });
}

/** What waits in line, in words where no line says it: none, not known, or that one may be missing. */
function lineBody(view) {
  const t = automationOf(view);
  if (t.runKind === "local") return null;
  const d = detail(view);
  const all = Array.isArray(d?.queued) ? d.queued : null;
  if (all === null) return html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${matched(view) ? HISTORY_WORDS.lineUnread : HISTORY_WORDS.lineUnmatched}</span></p>`;
  // Its own jobs; one its row's number matched that another entry queued (`own: false`: the automation that stood at this row before a
  // row above it was deleted, or this one before an edit) is named apart, and its Delete keeps it. A job no entry matches is nobody's here.
  const queued = all.filter((q) => q?.own !== false);
  const others = all.filter((q) => q?.own === false && q?.orphan !== true);
  const floor = d.queuedIncomplete === true ? waitingFloor(view?.data?.snapshot?.waiting) : null;
  const kept = others.length > 0 ? sys(`${plural(others.length, "other job")} in line may be another automation's: queued by the entry that stood at this row before, by this one before an edit, or by one alike: ${others.slice(0, 3).map((q) => q.jobId ?? q.id).join(", ")}${others.length > 3 ? " and more" : ""}. Its Delete does not cancel ${others.length === 1 ? "it" : "them"}.`) : null;
  if (queued.length === 0) return html`<p class="wf-say"><span>${d.queuedIncomplete === true ? `${HISTORY_WORDS.lineFloor}${floor === null ? "" : ` ${floor.text}`}` : HISTORY_WORDS.lineNone}</span></p>${kept}`;
  const more = queued.length > LINE_SHOWN ? html`<a class="cl-more" href="${automationTabHref(view, "trigger-tasks")}">${count(queued.length - LINE_SHOWN)} more</a>` : null;
  return html`${says(lineRows(view, queued))}${more}${floor === null ? null : sys(floor.text)}${kept}`;
}

/** `p-wahc-line`: what of it waits and for what, then the one way a person starts it: its label, its phrase, or Fire now. */
export function historyLine(view) {
  const t = automationOf(view);
  if (!drawn(view)) return null;
  const n = Array.isArray(detail(view)?.queued) ? detail(view).queued.filter((q) => q?.own !== false).length : 0;
  const start = startPart(view);
  const fire = t.type === "cron" && you(view) && changesOffered(view) && t.off !== true ? html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "bolt", label: HISTORY_WORDS.fireTitle, href: "#wahc-schedule" })}</div>` : null;
  return wfCard({
    title: W.line,
    sub: n > 1 ? `${detail(view)?.queuedIncomplete === true ? "at least " : ""}${count(n)}` : null,
    body: html`${lineBody(view)}${says(otherLines(view))}${start === null ? fire : opens("wahc-start", html`${icon(t.type === "label" ? "plus" : "info")}${start.title}`, start.body)}`,
  });
}

// ---- what its jobs get -----------------------------------------------------------------------------------------------------------

/** What a machine's line says: `[its look, its words]`, the first of a refusal, a skill it lacks, what differs, what is not known. */
function machineWords(m, i) {
  const cells = m.rows.map((row) => ({ row, cell: row.cells[i] }));
  const of = (mark) => cells.filter(({ cell }) => cell.mark === mark);
  const [refuses] = of("refuses");
  if (refuses !== undefined) return ["fix", html`would refuse its jobs as ${code(refuses.cell.refuses.word)}: ${refuses.cell.refuses.why}`];
  if (of("lacks").length > 0) return ["fix", "would run without its skill"];
  const differs = of("differs");
  if (differs.length > 0) return ["fix", html`${lower(differs[0].row.label)}: ${wordsHtml(differs[0].cell.says)}${differs.length > 1 ? `, and ${differs.length - 1} more` : null}`];
  // Which secrets a machine holds is published by none, so that row's unknown is no news of this one.
  if (cells.some(({ row, cell }) => cell.unknown === true && row.key !== "secrets")) return ["unknown", "not every kind is known here"];
  return ["done", W.same];
}

/** `p-wahc-gets`: a line a machine, what is wrong first; every kind on every machine opens from it. */
export function historyGets(view) {
  if (!drawn(view) || agentOf(view)) return null;
  const { machines: m, where, line, body } = getsPart(view);
  const ORDER = ["fix", "unknown", "done"];
  const lines = m.hosts.map((host, i) => [host, ...machineWords(m, i)]).sort((a, b) => ORDER.indexOf(a[1]) - ORDER.indexOf(b[1])).map(([host, look, words]) => ({
    mark: look === "fix" ? ui.mark("fix") : icon(look === "done" ? "done" : "info"), title: host, small: words, href: hrefOf("host", { name: host }),
  }));
  return wfCard({ title: W.gets, help: HISTORY_WORDS.getsHelp, body: html`${where === null ? null : sys(where)}${lines.length === 0 ? html`<p class="wf-say"><span>${line}</span></p>` : says(lines)}${opensAtEnd("wahc-gets", `All ${count(m.rows.length)} ${MACHINES_WORDS.kinds}`, body)}` });
}

// ---- the rest --------------------------------------------------------------------------------------------------------------------

/** How often its gate chose as a person did, over the newest of each class. An agent token's copy has no record, so it reads the grant's mode. */
export function mergingSmall(view) {
  const g = grantOf(view);
  if (g === null) return "no grant";
  if (agentOf(view)) return g.mode === "merge" ? "asks to merge" : "in shadow";
  const record = view.data?.mergeRecord ?? null;
  if (record === null || record.unread) return "not known now";
  const of = Object.values(record.classes);
  const compared = of.reduce((n, c) => n + c.compared, 0);
  return compared === 0 ? "none compared yet" : `${count(of.reduce((n, c) => n + c.same, 0))} of ${count(compared)} agreed`;
}

/** `p-wahc-rest`: what a person seldom needs, each a line that opens or goes on. */
export function historyRest(view) {
  const t = automationOf(view);
  if (!drawn(view)) return null;
  const way = (glyph, title, small, href) => html`<li><a href="${href}">${icon(glyph)}<span><b>${title}</b><small>${small}</small></span></a></li>`;
  const lines = [way("pr", W.merging, mergingSmall(view), automationTabHref(view, "trigger-merging"))];
  const schedule = schedulePart(view);
  if (schedule !== null) {
    const health = healthOf(view, t, detail(view));
    lines.push(opensLine({ mark: health.wrong ? ui.mark("fix") : icon("clock"), title: W.schedule, small: health.word }, html`${schedule}${fireNowPart(view)}${elsewherePart(view)}`, { id: "wahc-schedule" }));
  }
  const before = beforePart(view);
  if (before !== null) lines.push(opensLine({ mark: before.refusedNow > 0 || before.unknown ? ui.mark("fix") : icon("info"), title: W.before, small: before.refusedNow > 0 ? `${count(before.refusedNow)} in line would be refused` : before.unknown ? "what waits is not known" : W.beforeSub }, before.body, { id: "wahc-before" }));
  if (you(view) && t.runKind !== "local" && t.type !== "watch") lines.push(way("terminal", W.sandbox, W.sandboxSub, `/runs/sandboxes?${new URLSearchParams({ index: String(view.query.index) })}`));
  const remove = deletePart(view);
  if (remove !== null) lines.push(opensLine({ mark: icon("cancel"), title: W.remove, small: W.removeSub }, remove, { id: "wahc-delete" }));
  return wfCard({ title: ui.REST_TITLE, body: html`<ul class="ways ways--in">${lines}</ul>` });
}

/** The tab's panels, in the card's order, and its layout. */
export const HISTORY_PANELS = Object.freeze([["p-wahc-day", historyDay], ["p-wahc-runs", historyRuns], ["p-wahc-line", historyLine], ["p-wahc-gets", historyGets], ["p-wahc-rest", historyRest]]);
export const HISTORY_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wahc-day", { cls: "nt", items: [{ cls: "nt-l", items: ["p-wahc-runs"] }, { cls: "nt-l", items: ["p-wahc-line", "p-wahc-gets"] }] }, "p-wahc-rest"] }]);
