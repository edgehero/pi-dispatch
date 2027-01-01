/**
 * One automation (issue #1710, the WorkAutomationCalm card): is it doing its work, and does it need you?
 *
 *   p-wa1c-state   what keeps it from starting, first: switched off, a limit that would refuse its next job, one that holds it, and for a
 *                  schedule the machines that disagree or do not serve it;
 *   p-wam-main     how main stands, for one that tests it;
 *   p-wa1c-you     what waits for a person from it, the first to answer here;
 *   p-wa1c-did     30 days: merged, first time right, what each cost, a bar a week; the rest of the numbers one press away;
 *                  a new automation has what it waits for there, and what its first run came to, until 10 runs are in (issue #1724);
 *   p-wa1c-changed after a change of its models, limits or instructions: the runs before beside the runs since, until 10 are in;
 *   p-wa1c-models  what its runs draw from, who draws now, and what each model merged for this automation alone;
 *   p-wa1c-weights, p-wa1c-another   its weights, or another pool, opened by their own address;
 *   p-wa1c-limits  a week of hours with its runs, and the limits a person asks for most;
 *   p-wa1c-steps   the way of a task, one that is not set an outline that leads to its field;
 *   p-wa1c-tasks   its latest tasks;   p-wa1c-rest   what a person seldom needs, each a line that opens or goes on.
 *
 * Nothing here decides, and no number is worked out twice: each is the page's own read (`automation-page.mjs`), or the reader's that Outcomes and
 * Models draw. A read that did not answer is said as not known, never as none, and never drawn as fine.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { lastRunOn, lastRunsOf } from "@edgehero/pi-dispatch/model-pool-checks";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { loginsOfWork, payersOfWork } from "../../login-reach.mjs";
import { payerNames } from "../../pool-cost-words.mjs";
import { scheduledOccurrences } from "../../trigger-list.mjs";
import { activeMatchesTrigger } from "../../trigger-match.mjs";
import { shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { itemMark } from "../needs-you.mjs";
import { mixFull, mixLine, poolTitleOf, shortOf, splitOf } from "../pool-mix.mjs";
import { automationPickHref, namedParts, reviewOfRow, rowPoolTitle } from "../pool-named.mjs";
import { boardOf } from "../task-board.mjs";
import { clockHtml } from "../when.mjs";
import { grantNow } from "./automation-merging.mjs";
import { automationNew } from "./automation-first.mjs";
import { automationChangedPanel, changedMark, comparesRuns } from "./automation-since.mjs";
import { automationWeek, historyKnown, runsOf, startOf } from "./automation-week.mjs";
import { AUTOMATION_NEEDS_SHOWN, AUTOMATION_WORDS, appliesBody, appliesFirst, automationCardKeep, automationMain, automationNeeds, automationOf, automationTabHref, chainBody, deliveredBody, holdBody, mayPress, noRowCard, opensNoPullRequest, schedulesHeld, setInHtml, unservedLines, wfCard } from "./automation-page.mjs";
import { poolsFor } from "./automation-pool.mjs";
import { canAct, changesOffered, costText, count, noChangeText, plural, runCost, timeHtml } from "./common.mjs";
import { editLineIds } from "./automation-edit-calm.mjs";
import { cameTo, cameToShort, mergingSmall } from "./history-calm.mjs";
import { noHours, quietOver, quietUntil, quietUntilHtml, weekStartOf, windowText } from "./hours.mjs";
import { askedOfLogins } from "./automation-login.mjs";
import { modelsOf, noneRuns, payerStop, runsRefused, stopOf } from "./models.mjs";
import { agentStops } from "./model-agents.mjs";
import { pageMarks } from "./overview.mjs";
import { poolWeights } from "./pool.mjs";
import { partsOf, poolHref, usersOf } from "./pools.mjs";
import { opensAtEnd, opensLine, says } from "./project-parts.mjs";
import { askFirst, cutWords, holdsText, needHref, rowSays, rowTitle } from "./needs.mjs";
import { runMark } from "./run-marks.mjs";
import { settingLines } from "./setting-lines.mjs";
import { triggerStepsParts } from "./skills.mjs";
import { followUpLine, triggerFollowUpsBody } from "./trigger-follow.mjs";

/** The card's own words, for the docs, the ledger and the tests. */
export const AUTOMATION_PAGE_WORDS = Object.freeze({
  now: "Now",
  off: "Switched off",
  you: "Needs you",
  did: "Last 30 days",
  models: "Its models",
  poolHelp: "A few models under one name. Each run draws one by chance when it starts, by the shares a person set, among those that can run then. What each merged is counted for this automation alone.",
  weights: "Change the weights",
  another: "Use another pool",
  limits: "When it may run, and its limits",
  week: "Its next 7 days, and its limits",
  steps: "Its steps",
  tasks: "Latest tasks",
  runs: "Latest runs",
  followUps: "Follow-ups",
  goal: "Plan a goal",
  applies: "What applies to its jobs",
  holds: "What its jobs hold",
  merging: "Merging by itself",
  never: "It never ran.",
  unread: "Its runs could not be read, so what it did is not known.",
});
const W = AUTOMATION_PAGE_WORDS;
const DAY = 86_400_000, TASKS_SHOWN = 4;
/** From this many pull requests of a model on, a share is said; under it each is a dot. */
const ENOUGH = 10;
const list = (v) => (Array.isArray(v) ? v : []);
const you = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
const person = (view) => (you(view) ? "you" : "a person");
const icon = (name) => ui.icon(name, { size: "sm" });
const sys = (text) => html`<p class="wf-sys__l">${text}</p>`;
const say = (text) => html`<p class="wf-say"><span>${text}</span></p>`;
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const usd = (micros) => `$${(micros / 1e6).toFixed(2)}`;
/** The line of its Edit tab where a thing is changed; null where that kind of automation has no such line, so nothing leads to one that is not there. */
const editHref = (view, at) => (you(view) && editLineIds(view).has(at) ? `${automationTabHref(view, "trigger-edit")}#${at}` : null);
/** Its page with a part of it open, to that part. */
const openHref = (view, change, at) => `${automationTabHref(view, "trigger", { change })}#${at}`;
/** The first moments of this week and the three before it, for its bars. */
export const weekStarts = (now) => [3, 2, 1, 0].map((i) => weekStartOf(now) - i * 7 * DAY);

// ---- what keeps it from starting ------------------------------------------------------------------------------------------------------

/** `p-wa1c-state`: a line for what keeps it from starting, with the one button that helps. Nothing where nothing does. */
export function automationState(view) {
  const t = automationOf(view);
  if (t === null) return noRowCard(view);
  const lines = [];
  if (t.off === true) {
    const queued = view.data?.triggerDetail?.queued;
    const line = Array.isArray(queued) && queued.length > 0 ? `${plural(queued.length, "task")} in line still ${queued.length === 1 ? "runs" : "run"}` : "Jobs it queued before still run";
    const still = t.type === "cron" && view.data?.triggerDetail?.cron?.next != null ? " Its schedule is still installed, so a machine whose file has it on can still start a run." : "";
    const on = mayPress(view) ? ui.actForm({ action: "trigger-on", hidden: [["index", String(view.query.index), "int"], ["pageDigest", view.data.triggerGets.pageDigest]], label: "Switch it on", kind: ["sm"] }) : null;
    lines.push({ mark: icon("pause"), title: "It is switched off, so nothing new starts", small: `${line}; questions, approvals and follow-ups go on.${still}`, act: on });
  } else {
    const first = appliesFirst(view);
    if (first !== null && !(first.key === "pause" && first.state === "holds")) {
      const until = Number.isFinite(first.until) ? html` until ${clockHtml(first.until, view.now)}` : null;
      const title = first.state === "refuses" ? "It can't start anything" : html`Its next job would wait${until}`;
      const set = you(view) && first.state === "refuses" ? setInHtml(view, first.setIn, first.key, { label: "Change it" }) : null;
      lines.push({ mark: first.state === "refuses" ? ui.mark("fix") : icon("clock"), title, small: html`${first.name}: ${first.says}`, act: set });
    }
  }
  const held = schedulesHeld(view);
  const none = canAct(view) && !changesOffered(view) ? sys(noChangeText(view)) : null;
  if (held !== null) lines.push(held.line);
  lines.push(...unservedLines(view));
  if (lines.length === 0) return none === null ? null : wfCard({ title: W.now, body: none });
  return wfCard({ title: t.off === true ? W.off : W.now, help: held?.help ?? null, body: html`${says(lines)}${held?.acts ?? null}${held === null || held.full === null ? null : opensAtEnd("wa1c-held", "In full", held.full)}${none}` });
}

// ---- what waits for a person ----------------------------------------------------------------------------------------------------------

/** A request after the first as one line, as Home draws it, which leads to where it is answered. */
function needLine(view, it) {
  const said = you(view) ? rowSays(view, it) : null, holds = holdsText(view, it);
  return { mark: itemMark(it, { viewer: !you(view) }), title: rowTitle(view, it), small: said !== null ? cutWords(said) : holds, href: needHref(view, it) };
}

/** `p-wa1c-you`: what waits for a person from this automation, the first to answer here and the next as lines. Nothing where nothing waits. */
export function automationNeedsYou(view) {
  const t = automationOf(view);
  if (t === null || (view.data?.snapshot ?? null) === null) return null;
  const { known, atLeast, items } = automationNeeds(view, t);
  const end = html`<a class="link" href="${automationTabHref(view, "trigger-tasks")}">${AUTOMATION_WORDS.itsTasks}</a>`;
  const title = you(view) ? W.you : "Needs a person";
  if (!known && items.length === 0) return wfCard({ title, help: AUTOMATION_WORDS.youHelp, end, body: say(AUTOMATION_WORDS.youUnread) });
  if (items.length === 0) return null;
  const shown = items.slice(0, AUTOMATION_NEEDS_SHOWN);
  const sub = items.length > 1 || atLeast ? `${atLeast ? "at least " : ""}${count(items.length)}` : null;
  return wfCard({ title, help: AUTOMATION_WORDS.youHelp, sub, end, body: html`${askFirst(view, shown[0])}${ui.lineList(shown.slice(1).map((it) => needLine(view, it)), { say: true })}` });
}

// ---- 30 days --------------------------------------------------------------------------------------------------------------------------

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
/** A bar a week, with its number over it and its first day under it. */
function weekBars(rows, what) {
  const max = Math.max(1, ...rows.map((r) => r.n)), tall = (n) => (n === 0 ? 0 : Math.max(3, Math.round((n / max) * 60)));
  const day = (from, i) => (i + 1 === rows.length ? "now" : `${new Date(from).getUTCDate()} ${MONTHS[new Date(from).getUTCMonth()]}`);
  return html`<svg class="wkb" viewBox="0 0 220 96" role="img" aria-label="${`${what} each week: ${rows.map((r, i) => `${r.n} ${i + 1 === rows.length ? "this week" : `from ${day(r.from, i)}`}`).join(", ")}`}">${rows.map((r, i) => html`<rect x="${8 + i * 54}" y="${74 - tall(r.n)}" width="34" height="${tall(r.n)}" rx="4"/><text x="${25 + i * 54}" y="${68 - tall(r.n)}" text-anchor="middle">${r.n}</text><text class="d" x="${25 + i * 54}" y="90" text-anchor="middle">${day(r.from, i)}</text>`)}</svg>`;
}
const total = (value, words) => html`<span><b>${value}</b> ${words}</span>`;

/** What of the 30 days no bar counts: the number is of 30 days and the bars are of whole weeks, so its first days can lie before them. */
const beforeBars = (n, from, what) => (n > 0 ? sys(`${count(n)} more ${what} before ${new Date(from).getUTCDate()} ${MONTHS[new Date(from).getUTCMonth()]}, where these weeks begin.`) : null);

/** What each merged one cost: what was paid, or its list price where a plan carried it. Both where both were. */
function eachCost(n) {
  if (n.merged === 0 || n.costPerMergedMicros === null) return null;
  const listed = n.notionalPerMergedMicros > 0 ? n.notionalPerMergedMicros : null;
  if (n.costPerMergedMicros === 0 && listed !== null) return total(usd(listed), "each, at list price");
  return total(usd(n.costPerMergedMicros), listed === null ? "paid each" : `paid each, and ${usd(listed)} at list price on plans`);
}

const inFull = (view, t) => opensAtEnd("wa1c-delivered", "In full", deliveredBody(view, t));
/** Whether the runs before and since a change stand where Last 30 days does: until enough are in, once there is something to set side by side, and never over what a new automation says there. */
const sinceStands = (view) => { const t = automationOf(view); return t !== null && comparesRuns(view.data?.automationChanged) && automationNew(view, paidAtMost(view, t), null) === null; };

/** `p-wa1c-did`: what 30 days came to in three numbers and a bar a week; every number of before behind In full. */
export function automationDid(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const end = html`<a class="link" href="${automationTabHref(view, "trigger-history")}">History</a>`;
  const full = html`${changedMark(view, view.data.automationChanged)}${inFull(view, t)}`;
  const fresh = automationNew(view, paidAtMost(view, t), full);
  if (fresh !== null) return fresh;
  if (sinceStands(view)) return null;
  const runs = runsOf(view).filter((r) => startOf(r) >= view.now - 30 * DAY);
  if (historyKnown(view) && runs.length === 0 && view.data.triggerDetail.historyIncomplete !== true) {
    const start = you(view) && changesOffered(view) && t.off !== true ? html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "play", label: t.type === "cron" ? "Fire it once" : "Start it once", href: `${automationTabHref(view, "trigger-history")}#${t.type === "cron" ? "wahc-schedule" : "wahc-start"}` })}</div>` : null;
    return wfCard({ title: W.did, end, body: html`${say("Nothing of it started in 30 days.")}${start}${full}` });
  }
  const starts = weekStarts(view.now);
  if (opensNoPullRequest(t)) {
    if (!historyKnown(view)) return wfCard({ title: W.did, end, body: html`${say(W.unread)}${full}` });
    const least = view.data.triggerDetail.historyIncomplete === true || view.data.snapshot?.recordsWhole !== true ? "\u2265" : "", marks = pageMarks(view);
    const ok = runs.filter((r) => cameTo(r, marks) === "ok").length, costs = runs.map((r) => runCost(r, list(view.data?.subscriptions))), paid = costs.reduce((sum, c) => sum + (Number.isFinite(c?.usd) ? c.usd : 0), 0);
    // What was not metered and what a plan carried stand beside the dollars, as History says them: counted as nothing, they would read as free.
    const unmetered = costs.filter((c) => c === null).length, onPlans = costs.filter((c) => ["plan", "subscription"].includes(c?.class)).length;
    const more = [[onPlans, "on plans"], [unmetered, "not metered"]].filter(([n]) => n > 0).map(([n, words]) => `, ${count(n)} ${words}`).join("");
    const spent = costs.length > 0 && unmetered === costs.length ? html`<span>What they cost was <b>not metered</b></span>` : total(`${least}$${paid.toFixed(2)}`, `paid${more}`);
    const rows = starts.map((from, i) => ({ from, n: runs.filter((r) => startOf(r) >= from && (i + 1 === starts.length || startOf(r) < starts[i + 1])).length }));
    return wfCard({ title: W.did, end, body: html`<p class="wk__tot">${total(`${least}${count(runs.length)}`, runs.length === 1 ? "run" : "runs")}${total(count(ok), "went well")}${agentOf(view) ? null : spent}</p>${weekBars(rows, "Runs")}${beforeBars(runs.filter((r) => startOf(r) < starts[0]).length, starts[0], "started")}${full}` });
  }
  const o = view.data?.delivered ?? null;
  if (o === null || o.state !== "ready") return wfCard({ title: W.did, end, body: html`${say(o?.state === "off" || o?.state === "not-started" ? "What its runs delivered is not followed here." : "What its runs delivered could not be read, so no number stands here.")}${full}` });
  const n = o.totals, floor = o.short ? "\u2265" : "", passes = n.merged - n.firstPassUnknown;
  if (n.merged === 0) return wfCard({ title: W.did, end, body: html`${say(o.short ? "No merged pull request was seen. Not every run was read, so there may be one." : n.pullRequests === 0 ? "No pull request yet." : `${plural(n.pullRequests, "pull request")}, and none merged yet.`)}${full}` });
  const numbers = html`<p class="wk__tot">${total(`${floor}${count(n.merged)}`, "merged")}${passes > 0 ? total(`${Math.round((100 * n.firstPass) / passes)}%`, "first time right") : null}${eachCost(n)}</p>`;
  const undated = o.mergedWeeks?.undated > 0 ? sys(`When ${count(o.mergedWeeks.undated)} of them merged was not kept, so no bar counts ${o.mergedWeeks.undated === 1 ? "it" : "them"}.`) : null;
  return wfCard({ title: W.did, end, body: html`${numbers}${list(o.mergedWeeks?.rows).length > 0 ? html`${weekBars(o.mergedWeeks.rows, "Merged")}${beforeBars(o.mergedWeeks.before, o.mergedWeeks.rows[0].from, "merged")}` : null}${undated}${full}` });
}

// ---- its models -----------------------------------------------------------------------------------------------------------------------

/** The Models view's row of this automation's own draw: its candidates with who draws now, its limits and its pool. Undefined where it was not read. */
const drawRow = (view, t) => list(modelsOf(view).randomPools).find((r) => r.index === t.index && (r.part === undefined || r.part === "work"));
const deliveredBy = (view, ref) => (view.data?.delivered?.state === "ready" ? list(view.data.delivered.by?.rows).find((g) => g.key === ref) ?? null : null);

/** What a model merged: a dot for each while they are few, filled when it merged, and a share from ten on. */
function mergedHtml(view, ref) {
  if (view.data?.delivered?.state !== "ready") return html`<span class="mr__c" data-l="Merged"><span></span><b>not known</b></span>`;
  const g = deliveredBy(view, ref), decided = g === null ? 0 : g.merged + g.closedUnmerged, floor = view.data.delivered.short;
  if (decided === 0) return html`<span class="mr__c" data-l="Merged"><span></span><b>${floor ? "not known" : "none"}</b></span>`;
  const of = `${g.merged} of ${decided}`;
  if (decided < ENOUGH) return html`<span class="mr__c" data-l="Merged"><svg class="mb" height="16" role="img" aria-label="merged ${of}">${Array.from({ length: decided }, (_, i) => html`<circle class="mb__d${i < g.merged ? "" : " mb__d--no"}" cx="${6 + i * 16}" cy="8" r="5"/>`)}</svg><b>${of}</b></span>`;
  const pct = Math.round((100 * g.merged) / decided);
  return html`<span class="mr__c" data-l="Merged"><svg class="mb" height="16" role="img" aria-label="merged ${of}"><rect class="mb__t" y="4" width="100%" height="8" rx="4"/><rect class="mb__f--ok" y="4" width="${pct}%" height="8" rx="4"/></svg><b>${pct}%<small>${g.merged}/${decided}</small></b></span>`;
}
/** What one merged of a model cost: paid, and its list price under it. */
function costHtml(view, ref) {
  const g = deliveredBy(view, ref);
  if (g === null || g.merged === 0 || g.costPerMergedMicros === null) return html`<span class="mr__p">${g !== null && g.merged > 0 ? html`<b>not known</b>` : null}</span>`;
  return html`<span class="mr__p"><b>${usd(g.costPerMergedMicros)}</b>${g.notionalPerMergedMicros > 0 ? html`<small>${usd(g.notionalPerMergedMicros)}</small>` : null}</span>`;
}
/** How many runs of the last 7 days each model had, or null where the history was not read. */
function weekRuns(view, ref) {
  if (!historyKnown(view)) return null;
  return runsOf(view).filter((r) => startOf(r) >= view.now - 7 * DAY && `${r.provider}/${r.model}` === ref).length;
}
const shortStop = (stop) => (/sign/i.test(stop) ? "sign in again" : `${stop.charAt(0).toLowerCase()}${stop.slice(1)}`);

/** The rows under the mix: a model, how it stands, its runs of 7 days, what it merged here and what one cost. */
function modelRows(view, parts, candidates) {
  const least = view.data?.triggerDetail?.historyIncomplete === true ? "\u2265" : "";
  const rows = parts.map((p, i) => {
    const c = candidates[i] ?? null, stop = c === null ? null : stopOf(c) ?? payerStop(c), runs = weekRuns(view, p.ref);
    const now = html`<span class="mr__d">${stop === null ? null : html`<b>${shortStop(stop)}</b>`}<small>${runs === null ? "runs not known" : `${least}${plural(runs, "run")}`}</small></span>`;
    return html`<li><a href="${`${hrefOf("models-all")}#p-wm2-compare`}">${stop === null ? icon(p.now === null ? "info" : "done") : ui.mark("fix")}<span class="mr__n"><b><span class="mx-l" aria-hidden="true">${p.letter}</span>${p.name}</b><small>${p.on}</small></span>${now}${mergedHtml(view, p.ref)}${costHtml(view, p.ref)}</a></li>`;
  });
  return html`<div class="mr mr--5"><p class="mr__h" aria-hidden="true"><span></span><span></span><span>7 days</span><span>Merged</span><span>Paid, list price</span></p><ul>${rows}</ul></div>`;
}

/** What is wrong with who draws now, in one line, and what it costs until it is right. What an agent that takes no jobs has of it is `agentStops`' to say. */
function mixWrong(view, parts, candidates, stops = null) {
  if (stops !== null && candidates.every((c) => c.agentShut === true)) return null;
  const out = (p, i) => p.now === 0 && candidates[i] !== undefined && candidates[i].agentShut !== true, at = parts.findIndex((p, i) => out(p, i) && stopOf(candidates[i]) !== null);
  const back = candidates.map((c) => c.stoppedUntil).filter(Number.isSafeInteger), n = list(view.data?.triggerDetail?.queued).length;
  if (parts.length > 0 && parts.every((p) => p.now === 0)) return html`<p class="wf-say tone-attention">${ui.mark("fix")} <span><b>None of its models can run now</b>${back.length > 0 ? html`; the first is back ${clockHtml(Math.min(...back), view.now)}` : null}${n > 0 && !runsRefused(candidates) ? html`, and ${plural(n, "job")} ${n === 1 ? "waits" : "wait"}. <a class="link" href="${hrefOf("jobs")}">See the jobs</a>` : `, ${noneRuns(candidates)}.`}</span></p>`;
  if (at < 0) return null;
  const stop = stopOf(candidates[at]), signs = /sign/i.test(stop), who = signs ? parts[at].on : parts[at].name, others = parts.filter(out).length - 1;
  const [set, now] = [splitOf(parts, "set"), splitOf(parts, "now")];
  const until = now.paid > set.paid ? ` Until then ${now.paid}% of its runs cost dollars, where ${you(view) ? "you" : "a person"} set ${set.paid}%.` : "";
  return html`<p class="wf-say tone-attention">${ui.mark("fix")} <span><b>${signs ? `${who} needs signing in again` : html`${who}: ${shortStop(stop)}`}${others > 0 ? `, and ${count(others)} more ${others === 1 ? "is" : "are"} left out` : ""}.</b>${until}</span></p>`;
}
const mostText = (row) => ({ plan: typeof row?.planCapUsd === "string" ? `max ${usdOf(row.planCapUsd)} a run` : null, paid: Number.isSafeInteger(row?.capMicros) ? `max ${usd(row.capMicros)} a run` : null });
const usdOf = (value) => { const n = Number(value); return Number.isFinite(n) ? `$${n.toFixed(2)}` : `$${value}`; };
const mayChangeModels = (view, t) => you(view) && mayPress(view) && typeof t.command !== "string" && !(t.type === "after_merge" && t.main?.proof === "checks");

/** `p-wa1c-models`: what its runs draw from. A pool in full with what each model merged here; one model is one line. */
export function automationModels(view) {
  const t = automationOf(view);
  if (t === null || typeof t.command === "string" || (t.type === "after_merge" && t.main?.proof === "checks")) return null;
  const may = mayChangeModels(view, t), help = { what: "Pool", body: W.poolHelp, docs: "docs/model-pools.md#a-pool-in-the-file" };
  const another = may ? ui.btn({ label: t.modelSelection === undefined ? "Draw from a pool" : W.another, href: openHref(view, "pool", "p-wa1c-another"), kind: ["sm"], icon: "layers" }) : null;
  if (t.modelPool?.missing === true) return wfCard({ title: W.models, end: another, body: html`<p class="wf-say tone-attention">${ui.mark("fix")} <span><b>${rowPoolTitle(t)} is gone.</b> It starts nothing until ${person(view)} ${you(view) ? "choose" : "chooses"} a pool.</span></p>` });
  if (t.modelSelection === undefined) return oneModel(view, t, another);
  const m = modelsOf(view), row = drawRow(view, t), known = row !== undefined && m.state !== "unreadable";
  const parts = known ? partsOf(m, row) : namedParts(view, t.modelSelection, { of: t }), candidates = known ? list(row.candidates) : [];
  const stops = known ? agentStops(view, t.index, { runs: parts.some((p) => p.now !== 0) }) : null;
  const shared = typeof t.modelPool?.name === "string" ? list(m.sharedPools).find((p) => p.name === t.modelPool.name && p.scope === (t.modelPool.scope ?? "default")) ?? null : null;
  const title = rowPoolTitle(t) ?? "Its own pool", others = shared === null ? 0 : shared.uses.filter((u) => u.index !== t.index || u.part === "review").length;
  const sub = typeof t.modelPool?.name === "string"
    ? html`drawn from <a class="link" href="${poolHref({ name: t.modelPool.name, scope: t.modelPool.scope ?? "default" })}">${title}</a>${shared === null ? null : others === 0 ? ", which nothing else uses" : `, with ${plural(others, "other automation")}`}`
    : "a pool of its own, which nothing else draws from";
  const weights = !may || !known ? null : ui.btn({ label: W.weights, href: shared === null ? `${hrefOf("models-edit", { pool: String(t.index) })}#p-wmec-weights` : openHref(view, "weights", "p-wa1c-weights"), kind: ["sm"], icon: "edit" });
  const share = may && known && shared === null ? ui.btn({ label: "Share it", href: automationPickHref(t.index, "own"), kind: ["sm"] }) : null;
  const unread = parts.some((p) => p.now === null) ? sys("Who draws now could not be read, so its bar is as it was set.") : null;
  return wfCard({ title: W.models, help, sub, end: html`${weights}${another}${share}`, body: html`${mixFull(parts, `${title}, for this automation`, { most: known ? mostText(row) : null })}${unread}${modelRows(view, parts, candidates)}${stops}${mixWrong(view, parts, candidates, stops)}` });
}

/**
 * What pays for the one model of the automation `t` (issue #1844): `{ payers, ids }`, `payers` by the worker's own rule (`payersOfWork`), null where nobody can say, and `ids` the logins its runs were on, null where that is
 * no one plan's. An agent token's copy says neither which machine keeps a login nor which keys a machine holds, so the server answers this over the whole of what it read and hands the answer beside the copy.
 */
export function modelPayers(view, t) {
  if (view.data?.modelPayers !== undefined) return view.data.modelPayers;
  const asked = askedOfLogins(view, t), hosts = view.data?.snapshot?.hostBudgets ?? null, unread = view.data?.snapshot?.triggers?.loginGroupsUnread === true;
  const payers = typeof t.provider !== "string" || unread ? null : payersOfWork({ ...asked, hosts }, t.provider), work = payers === null ? null : loginsOfWork(asked, t.provider);
  return { payers, ids: work === null || payers.length > 1 ? null : [...work.logins.map((at) => at.id), ...work.lost] };
}

/** One model and no pool: one line, with what it runs on, what it merged here and what one cost. */
function oneModel(view, t, another) {
  const role = typeof t.model === "string" && t.model.startsWith("role:") ? t.model.slice(5) : null;
  const ref = role === null && typeof t.model === "string" ? (typeof t.provider === "string" ? `${t.provider}/${t.model}` : t.model) : null;
  const title = role !== null ? `The role ${role}` : ref === null ? "The deployment's model" : shortOf([ref])(ref);
  const o = view.data?.delivered ?? null, n = o?.state === "ready" ? o.totals : null, decided = n === null ? 0 : n.merged + n.closedUnmerged, floor = o?.short ? "at least " : "";
  // Issue #1746: what pays by its name, by the worker's rule for this automation (issue #1844), and when its last run on that worked: of ChatGPT nobody gives another sign of room.
  const { payers, ids } = modelPayers(view, t);
  const plan = payerNames(t.provider, payers, t.provider);
  const worked = ref === null || !historyKnown(view) ? null : lastRunOn(lastRunsOf(runsOf(view), { now: view.now }), ref, ids)?.workedAt ?? null;
  const facts = [
    role !== null ? "whichever model that role has" : typeof t.provider === "string" ? `on ${plan}` : ref === null ? "as Settings says" : null,
    list(t.fallbackModels).length > 0 ? `then ${shortOf(t.fallbackModels)(t.fallbackModels[0])}${t.fallbackModels.length > 1 ? ` and ${t.fallbackModels.length - 1} more` : ""}` : null,
    decided > 0 ? `merged ${floor}${n.merged} of ${floor}${decided} here` : null,
    n !== null && n.merged > 0 && n.costPerMergedMicros !== null ? `${usd(n.costPerMergedMicros)} paid each` : null,
  ].filter(Boolean).join(", ");
  const small = worked === null ? facts : html`${facts}${facts === "" ? "" : ", "}last worked ${clockHtml(worked, view.now)}`;
  return wfCard({ title: W.models, end: another, body: html`${says([{ mark: icon("spend"), title, small, href: you(view) ? editHref(view, "wae-draws") : hrefOf("models") }])}${agentStops(view, t.index)}` });
}

/** `p-wa1c-weights`: today above and after under it, redrawn with each number typed; for this one alone, or for all that draw from the pool. */
export function automationWeights(view) {
  const t = automationOf(view);
  if (t === null || view.query?.change !== "weights" || !mayChangeModels(view, t) || typeof t.modelPool?.name !== "string") return null;
  const m = modelsOf(view), pool = list(m.sharedPools).find((p) => p.name === t.modelPool.name && p.scope === (t.modelPool.scope ?? "default")) ?? null, row = drawRow(view, t);
  if (pool === null || typeof row?.pageDigest !== "string") return wfCard({ title: W.weights, body: say("The pools could not be read now, so none is changed here. Reload the page.") });
  return wfCard({ title: W.weights, body: poolWeights(view, pool, { index: t.index, pageDigest: row.pageDigest, back: automationTabHref(view, "trigger") }) });
}

/** `p-wa1c-another`: the pools it can take, with who else uses each, then a pool of its own, one model, or another pool for its review. */
export function automationAnother(view) {
  const t = automationOf(view);
  if (t === null || view.query?.change !== "pool" || !mayChangeModels(view, t)) return null;
  const m = modelsOf(view);
  if (m.state === "unreadable" || view.data?.models == null) return wfCard({ title: W.another, body: say("The pools could not be read now, so none is offered here. Reload the page.") });
  const pick = (query) => `${hrefOf("trigger-edit", { index: view.query.index, ...query })}#p-wae-pool`;
  const pools = poolsFor(view, t).map((pool) => {
    const here = pool.name === t.modelPool?.name, { n } = usersOf(view, pool);
    return { mark: here ? icon("done") : icon("layers"), title: poolTitleOf(pool.name), small: html`${pool.scope === "default" ? "every project" : `${pool.scope} alone`}${here ? ", in use here" : ""}`, href: pick({ pick: "shared", pool: pool.name }), end: html`${mixLine(partsOf(m, pool))}<small class="pk-n">${n}</small>` };
  });
  const review = reviewOfRow(t);
  const more = says([
    { mark: icon("plus"), title: "A pool of its own", small: t.modelPool !== undefined ? "starts as a copy of the one it has" : t.modelSelection !== undefined ? "what it has now" : "name its models yourself", href: pick({ pick: "own" }) },
    { mark: icon("config"), title: "One model", small: "every run on the same one", href: pick({ pick: "one" }) },
    { mark: icon("fleet"), title: "A role", small: "the model that Models names for it", href: pick({ pick: "role" }) },
    ...(review === null ? [] : [{ mark: icon("eye"), title: "Another pool for its review", small: typeof review.pool === "string" ? `${poolTitleOf(review.pool)} now` : "as the work does now", href: `${hrefOf("trigger-edit", { index: view.query.index })}#wae-review` }]),
  ]);
  return wfCard({ title: W.another, body: html`${pools.length === 0 ? say("There is no shared pool yet.") : ui.lineList(pools, { say: true })}${more}${sys("Each says what a run may cost before it is saved: on a plan, and in dollars on an API key.")}` });
}

// ---- when it may run, and its limits --------------------------------------------------------------------------------------------------


/** The micros a run of it may cost, by the rules that would judge its next job: null for no limit, undefined where neither says. */
function paidAtMost(view, t) {
  const run = list(view.data?.applies?.rows).find((r) => r.run !== undefined)?.run;
  if (run !== undefined) return run.micros;
  return typeof t.maxCostUsd === "string" && !isNoLimit(t.maxCostUsd) ? Number(t.maxCostUsd) * 1e6 : undefined;
}
/** `p-wa1c-changed`: the runs before a change beside the runs since. Nothing where nothing was changed, or it never ran. */
export function automationSince(view) {
  const t = automationOf(view);
  if (t === null) return null;
  return automationChangedPanel(view, view.data?.automationChanged ?? null, sinceStands(view) ? { end: html`<a class="link" href="${automationTabHref(view, "trigger-history")}">History</a>`, full: inFull(view, t) } : {});
}

/** The limits a person asks for most, each the value that counts: bold where this automation set it, grey where it comes from elsewhere. */
function limitLines(view, t, quiet) {
  const run = list(view.data?.applies?.rows).find((r) => r.run !== undefined)?.run ?? null, to = (at) => editHref(view, at);
  const own = typeof t.maxCostUsd === "string" && !isNoLimit(t.maxCostUsd) ? Number(t.maxCostUsd) * 1e6 : null;
  // The smaller of the two counts (`effectiveCostCapMicros`), so a deployment's lower limit is said, and is not this automation's own.
  const paid = run === null ? (own === null ? null : `at most ${usd(own)}`) : run.micros === null ? "no limit" : usd(run.micros);
  const turns = isNoLimit(t.maxTurns) ? "no limit" : Number.isSafeInteger(t.maxTurns) ? count(t.maxTurns) : run === null ? null : run.turns === null ? "no limit" : count(run.turns);
  const f = agentOf(view) ? null : followUpSettingsOf(t, { deployment: view.data?.followUps?.deployment ?? null });
  const repairs = f === null || f.none !== undefined ? null : f.mode === "off" ? "off" : f.itemMicros === null || f.itemMicros === undefined ? "no limit" : `$${formatMicros(f.itemMicros)}`;
  const hours = !quiet.known ? null : quiet.windows.length === 0 ? noHours(quiet) : quiet.windows.length === 1 ? windowText(quiet.windows[0]) : `${count(quiet.windows.length)} of them`;
  return settingLines([
    { name: "Quiet hours", value: hours, own: false, href: you(view) ? `${hrefOf("settings-defaults")}#p-wdfc-xwin` : null },
    typeof t.command === "string" ? null : { name: "One run, paid", value: paid, own: (own !== null && (run === null || run.micros === own)) || (isNoLimit(t.maxCostUsd) && run?.micros === null), href: to("wae-paid") },
    typeof t.command === "string" ? null : { name: "Turns in a run", value: turns, own: t.maxTurns !== undefined, href: to("wae-turns") },
    f === null || f.none !== undefined ? null : { name: "Repairs of one task", value: repairs, own: t.followUp !== undefined, href: to("wae-repairs") },
    typeof t.command === "string" ? null : { name: "Waits for an answer", value: t.awaitInput !== true ? "it does not ask" : Number.isSafeInteger(t.pauseHours) ? `${t.pauseHours}h, paused` : t.resume === true ? "yes, in its session" : "yes, from the start", own: t.awaitInput === true, href: to("wae-pause") },
  ], { label: "Its limits" });
}


/** `p-wa1c-limits`: its week, and its limits beside it. */
export function automationLimits(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const week = automationWeek(view, t), end = you(view) ? html`<a class="link" href="${automationTabHref(view, "trigger-edit")}">All settings</a>` : null;
  return wfCard({ title: t.type === "cron" ? W.week : W.limits, sub: "UTC", end, body: html`<div class="wh"><div>${week.html}${week.notes.map(sys)}</div><div>${limitLines(view, t, week.quiet)}</div></div>` });
}

/** What its head says of its quiet hours now, with how many tasks wait: null while it may start. */
export function automationQuietNow(view) {
  const t = automationOf(view);
  if (t === null || t.off === true || !Number.isFinite(view?.now)) return null;
  const quiet = quietOver(view.data?.snapshot ?? null, t, runsOf(view));
  const until = quiet.known ? quietUntil(quiet.windows, view.now) : null;
  if (until === null) return null;
  const n = list(view.data?.triggerDetail?.queued).filter((q) => q?.own !== false).length;
  return html`<b>${quietUntilHtml(until, view.now)}</b>${n > 0 ? `, and ${plural(n, "task")} ${n === 1 ? "waits" : "wait"}` : ""}.`;
}

// ---- its steps ------------------------------------------------------------------------------------------------------------------------

/** One step: what it is and how it is set. One that is not set is an outline, and its name leads to the field that sets it. */
function stepHtml(view, { glyph, name, small, set = true, at = null, mine = false }) {
  const href = at === null ? null : editHref(view, at);
  return html`<li class="sp__s sp__s--${mine ? "you" : set ? "set" : "to"}"><i>${icon(glyph)}</i><b>${href === null ? name : html`<a class="link" href="${href}">${name}</a>`}</b><small>${small}</small></li>`;
}

const reviewScope = (view, t, review) => list(modelsOf(view).sharedPools).find((p) => p.name === review.pool && p.scope === (t.modelPool?.scope ?? "default"))?.scope ?? "default";
/** `p-wa1c-steps`: the line a task follows, and all of its counts behind In full. */
export function automationStepsLine(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const { title, help, body } = chainBody(view, t), full = opensAtEnd("wa1c-chain", "In full", body);
  if (t.type === "after_merge") return wfCard({ title, help, body });
  const inside = triggerStepsParts(view)?.steps ?? null, folder = opensNoPullRequest(t), review = reviewOfRow(t);
  const f = agentOf(view) ? null : followUpSettingsOf(t, { deployment: view.data?.followUps?.deployment ?? null });
  const repair = agentOf(view) ? ["not in an agent's read", true] : f === null || f.none !== undefined || f.mode === "off" ? ["not set", false] : f.mode === "shadow" ? ["in shadow", true] : [`${f.maxTries} ${f.maxTries === 1 ? "time" : "times"} at most`, true];
  const merge = mergingStep(view, t);
  const steps = [
    { glyph: "edit", name: "The work", small: typeof t.command === "string" ? "a command" : inside !== null ? `in ${plural(inside, "step")}` : typeof t.flow === "string" ? `the skill ${t.flow}` : "the deployment's skill" },
    ...(folder ? [] : [
      { glyph: "shield", name: "Checks", small: "the repository's" },
      { glyph: "eye", name: "Review", small: review === null ? "not set" : typeof review.pool === "string" ? html`drawn from <a class="link" href="${poolHref({ name: review.pool, scope: reviewScope(view, t, review) })}">${poolTitleOf(review.pool)}</a>` : `the skill ${review.flow}`, set: review !== null, at: "wae-review" },
      { glyph: "rerun", name: "Repair", small: repair[0], set: repair[1], at: "wae-repairs" },
      { glyph: merge.person ? "comment" : "pr", name: "Merge", small: merge.says, mine: merge.person },
    ]),
  ];
  return wfCard({ title: W.steps, help, end: null, body: html`<ol class="sp">${steps.map((step) => stepHtml(view, step))}</ol>${folder ? sys("It works in a folder, so nothing is checked, reviewed or merged after it.") : null}${full}` });
}
/** Who merges now, past what the file asks: a person until its record allows more, the worker, or its agent where that was allowed. */
function mergingStep(view, t) {
  const whose = you(view) ? "yours" : "a person's", grant = t.mergeGrant && typeof t.mergeGrant === "object" ? t.mergeGrant : null;
  if (view.data?.mergeGateStop?.unreadable && grant !== null) return { says: `${whose} for now: whether all merging is stopped could not be read`, person: true };
  if (view.data?.mergeGateStop?.row) return { says: `${whose}: all merging is stopped`, person: true };
  if (grant === null) return t.mayMerge === true ? { says: "by its agent", person: false } : { says: `${whose}, on the forge`, person: true };
  const now = grantNow(grant, { kind: t.forge ?? t.runKind, record: view.data?.mergeRecord ?? null });
  if (now.state === "merges") return { says: now.part === null ? "by the worker, once all is right" : `by the worker for ${now.part} changes, the rest ${whose}`, person: false };
  return now.state === "unknown" ? { says: "by the worker, if its record allows it", person: false } : { says: `${whose} for now`, person: true };
}

// ---- its latest tasks -----------------------------------------------------------------------------------------------------------------

const LANES = Object.freeze([["you", "person", "needs"], ["work", "work", "working"], ["review", "work", "in review"], ["merge", "done", "yours to merge"], ["line", "none", "in line"], ["done", "done", "done"]]);

/** The run a task's line speaks of, from the runs this page read. */
const lastRunOf = (view, card) => { const id = card.last?.runId; return typeof id === "string" ? runsOf(view).find((r) => r.jobId === id) ?? null : null; };
/** What a run ran on and paid: `gpt-6.2-sol, $0.96`. */
function ranOn(view, r) {
  if (r === null || agentOf(view)) return null;
  const cost = runCost(r, list(view.data?.subscriptions));
  return [typeof r.model === "string" ? shortOf([r.model])(r.model) : null, cost === null ? null : costText(cost)].filter((x) => x !== null && String(x) !== "");
}

/** `p-wa1c-tasks`: its tasks, those that wait for a person first; for one that works in a folder its runs. */
export function automationLatest(view) {
  const t = automationOf(view), s = view.data?.snapshot ?? null;
  if (t === null || s === null) return null;
  const board = boardOf(s, { keep: automationCardKeep(view, t), now: view.now, all: "done" });
  if (board === null || (board.read !== "whole" && board.total === 0)) return latestRuns(view, t) ?? wfCard({ title: W.tasks, body: say("Its tasks could not be read, so none is named here.") });
  if (board.total === 0) return latestRuns(view, t) ?? wfCard({ title: W.tasks, body: say("No task of it stands on the board.") });
  const all = LANES.flatMap(([lane, look, word]) => board.lanes[lane].cards.map((card) => ({ card, look, word: lane === "you" ? `needs ${person(view)}` : lane === "merge" && !you(view) ? "ready to merge" : word })));
  const rows = all.slice(0, TASKS_SHOWN).map(({ card, look, word }) => {
    const title = you(view) ? view.data?.workTitles?.titles?.[card.item] ?? card.title ?? null : null;
    const on = ranOn(view, lastRunOf(view, card));
    return { mark: runMark(look, { you: you(view) }), title: html`${typeof title === "string" && title !== "" ? title : agentOf(view) ? "A task" : shortRef(card.item)}${on === null || on.length === 0 ? null : html`<small>${on.map((x, i) => html`${i > 0 ? ", " : null}${x}`)}</small>`}`, small: word, href: hrefOf("task", { item: card.item }) };
  });
  const least = board.read === "whole" ? "" : "at least ";
  return wfCard({ title: W.tasks, end: html`<a class="link" href="${automationTabHref(view, "trigger-tasks", { show: "all" })}">${least === "" ? "All" : "At least"} ${count(board.total)}</a>`, body: ui.lineList(rows) });
}
function latestRuns(view, t) {
  if (!historyKnown(view) || runsOf(view).length === 0) return null;
  const marks = pageMarks(view);
  const rows = runsOf(view).slice(0, TASKS_SHOWN).map((r) => {
    const look = cameTo(r, marks), on = ranOn(view, r), item = workItemOfRun(r);
    return { mark: runMark({ ok: "done", bad: "fix", you: "person", no: "none" }[look], { you: you(view) }), title: html`${item !== null && !agentOf(view) ? shortRef(r.target) : upper(cameToShort(view, r, marks))}${on === null || on.length === 0 ? null : html`<small>${on.map((x, i) => html`${i > 0 ? ", " : null}${x}`)}</small>`}`, small: Number.isFinite(startOf(r)) ? timeHtml(startOf(r), view.now) : "", href: hrefOf("run", { id: r.jobId }) };
  });
  return wfCard({ title: W.runs, end: html`<a class="link" href="${automationTabHref(view, "trigger-history")}">History</a>`, body: ui.lineList(rows) });
}

// ---- the rest -------------------------------------------------------------------------------------------------------------------------

/** `p-wa1c-rest`: what a person seldom needs, each line with how it stands. */
export function automationRest(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const lines = [], way = (glyph, title, small, href) => html`<li><a href="${href}">${icon(glyph)}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span></a></li>`;
  const follow = triggerFollowUpsBody(view);
  if (follow !== null) lines.push(opensLine({ mark: icon("rerun"), title: W.followUps, small: followUpLine(view)?.replace(/^None: .*$/, "none") ?? null }, follow, { id: "wa1c-follow" }));
  const plans = view.data?.chainPlans ?? null;
  if (canAct(view) && changesOffered(view) && !opensNoPullRequest(t)) lines.push(way("flag", W.goal, plans === null || typeof plans.project !== "string" ? "its tasks first" : plans.unread ? "its plans are not known now" : plans.plans.length === 0 ? "its tasks first" : `${plural(plans.plans.length, "plan")} in 30 days`, hrefOf("task-new", { goal: "1", ...(typeof plans?.project === "string" ? { project: plans.project } : {}) })));
  const applies = appliesBody(view);
  if (applies !== null) lines.push(opensLine({ mark: applies.wrong ? ui.mark("fix") : icon("info"), title: W.applies, small: applies.small }, applies.body, { id: "wa1c-applies" }));
  const holds = holdBody(view, t);
  lines.push(opensLine({ mark: icon("key"), title: W.holds, small: holds.small }, holds.body, { id: "wa1c-hold" }));
  if (!opensNoPullRequest(t)) lines.push(way("pr", W.merging, mergingSmall(view), automationTabHref(view, "trigger-merging")));
  return wfCard({ title: ui.REST_TITLE, body: html`<ul class="ways ways--in">${lines}</ul>` });
}

/** The page's panels, in the order the card draws them. */
export const AUTOMATION_PANELS = Object.freeze([
  ["p-wa1c-state", automationState], ["p-wam-main", automationMain], ["p-wa1c-you", automationNeedsYou], ["p-wa1c-did", automationDid], ["p-wa1c-changed", automationSince],
  ["p-wa1c-models", automationModels], ["p-wa1c-weights", automationWeights], ["p-wa1c-another", automationAnother],
  ["p-wa1c-limits", automationLimits], ["p-wa1c-steps", automationStepsLine], ["p-wa1c-tasks", automationLatest], ["p-wa1c-rest", automationRest],
]);

/**
 * Where each stands: what needs a person beside what 30 days came to, or beside what a change did while its runs are few, then its models and its week in full width. With nothing that needs one the
 * numbers lead, and its latest tasks stand beside them.
 */
export function automationLayout(view) {
  const two = (left, right) => ({ cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: left }, { cls: "wf-stack", items: right }] });
  const t = view === null ? null : automationOf(view), needs = t !== null && automationNeedsYou(view) !== null;
  const [came, other] = t !== null && sinceStands(view) ? ["p-wa1c-changed", "p-wa1c-did"] : ["p-wa1c-did", "p-wa1c-changed"];
  const top = needs ? two(["p-wa1c-you"], [came]) : two([came], ["p-wa1c-tasks"]);
  const foot = needs ? [two(["p-wa1c-tasks"], ["p-wa1c-rest"])] : ["p-wa1c-rest"];
  const spare = needs ? [] : ["p-wa1c-you"];
  return [{ cls: "calm", items: ["p-wa1c-state", "p-wam-main", ...spare, top, other, "p-wa1c-models", "p-wa1c-weights", "p-wa1c-another", "p-wa1c-limits", "p-wa1c-steps", ...foot] }];
}
