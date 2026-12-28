/**
 * One automation's page (issue #1359, the WorkAutomation card): its head, with what it does in a sentence and whether it is
 * on, and three of its five tabs. The Overview answers what it does, whether it is on and what needs you, then its chain,
 * what applies to its jobs, its follow-ups and its merging in short; the Tasks tab draws its tasks by lane; the Merging tab
 * its merge grant, the gate's decisions, Stop all merging, the branch rules and the floor. The Edit and History tabs draw
 * today's trigger page's parts until their cards are built (WorkAutomationEdit, WorkAutomationHistory).
 *
 *   p-wa1-held       a schedule held because the machines' triggers files differ, the machine that differs named;
 *   p-wa1-unserved   the other ways a schedule does not fire: another time zone, no machine that serves it, another one;
 *   p-wa1-you        Needs you (#1462): the same items Home and the board draw, filtered to this automation, at most 3;
 *   p-wa1-chain      its chain (#1310), each stage set or the field that would set it, and the steps its skill declares;
 *   p-wa1-applies    what applies to its jobs (#1325), in the order the worker checks them, the first that stops a job marked;
 *   p-wa1-follow     its follow-ups (#1309), `trigger-follow.mjs`;
 *   p-wa1-merge      its merging in short, with the Merging tab; `p-wah-merge` on History, without its decisions;
 *   p-wa1-delivered  what its runs of 30 days delivered, beside what they paid (#1308);   p-wa1-hold  what its jobs hold (#1311), and a tile until #1320;
 *   p-wa1-tasks      the Tasks tab: the board's lanes, its tasks alone;
 *   p-wa1-grant, p-wa1-decisions, p-wa1-stop, p-wa1-branch, p-wa1-floor   the Merging tab, with the classes, the reviewer, who may switch
 *                    what and what stands around the grant (p-wmg-*, automation-merging.mjs).
 *
 * NOTHING HERE DECIDES: every fact is a read the page's load made (the trigger's row, its runs, the requests that wait, the
 * bounds the worker's own functions judge, the gate's journal and stop, doctor's results), and a read that did not answer is
 * said as not known, never as none. A viewer reads every field and number with no button; an agent token reads ids, counts
 * and closed words, may stop all merging, and cannot set a grant or resume merging.
 */
import { outcomeCardBody } from "./outcome-parts.mjs";
import { NOT_KNOWN, facts, listText, paidText } from "./spend-parts.mjs";
import { followUpTriesText } from "../../follow-up-words.mjs";
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { chainBuildOf } from "../../chain-view.mjs";
import { automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { APPLIES_GROUPS, APPLIES_ON_WORDS, APPLIES_STATE_WORDS } from "../../applies-view.mjs";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { MERGE_FLOOR_LINES, MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS } from "../../merge-gate-view.mjs";
import { recordMatchesTrigger } from "../../trigger-match.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { listed } from "../../words.mjs";
import { countedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { hrefOf } from "../addresses.mjs";
import { heldInShort } from "../credential-words.mjs";
import { jobsHold } from "../held-by-jobs.mjs";
import { poolTitleOf } from "../pool-mix.mjs";
import { poolNamedRows, rowPoolTitle } from "../pool-named.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml, needItemHtml } from "../needs-you.mjs";
import { classLines, classesCard, countsCell, grantBadge, grantNow, floorForm, ownFloor, reviewCard, statesCard, togetherText, whoCard } from "./automation-merging.mjs";
import { boardOf } from "../task-board.mjs";
import { canAct, changesOffered, count, exactTimeHtml, noChangeText, plural, runCost, runLink, schedulesShort, shownPath, snapshotMissingText } from "./common.mjs";
import { ELSEWHERE_WORDS, copyActs, putBackActs } from "./elsewhere-parts.mjs";
import { ruleSentence } from "./automation.mjs";
import { fileTrouble } from "./config.mjs";
import { mainAutomationCard } from "./main-check.mjs";
import { needsItemsOf, needsOf, projectSlot, projectsByJob } from "./overview.mjs";
import { triggerStepsParts } from "./skills.mjs";
import { tasksBoard } from "./tasks.mjs";

/** The card's own words, for the ledger, the docs and the tests. */
export const AUTOMATION_WORDS = Object.freeze({
  youTitle: "Needs you",
  youHelp: Object.freeze({ what: "Needs you", body: "What waits for a person from this automation: the same items Home and Tasks show. Answering here settles one everywhere.", docs: "docs/questions.md#answering-in-the-console-and-the-terminal" }),
  youSub: "from its tasks",
  youUnread: "What waits for a person could not be read, so nothing here says that nothing does. The next refresh tries again.",
  itsTasks: "Its tasks",
  chainTitle: "Its chain",
  chainHelp: Object.freeze({ what: "Its chain", body: "The line a task follows. The boxes are this automation's fields; one that is not set is dashed and names what would set it. The steps inside Build are the repository's, read at the commit each job pins: labels that add no tool, stage or permission.", docs: "docs/workflows.md#say-what-a-skills-steps-are" }),
  chainUnread: "not known now",
  chainSchedule: "not counted for a schedule: its runs work on no issue, so no pull request is tied to it",
  folderNeeds: "needs a repository",
  mergeNotHere: "it opens no pull request: it works in a folder",
  mergeNotMain: "it opens no pull request: it tests main",
  mainTitle: "After a merge",
  mainHelp: Object.freeze({ what: "After a merge", body: "The worker looks at the default branch once a minute, so it sees every merge, whoever made it. A test that gives no answer never says that main works. Nothing here merges, and nothing is taken out without a person.", docs: "docs/triggers.md#after-a-merge" }),
  appliesTitle: "What applies to its jobs",
  appliesHelp: Object.freeze({ what: "What applies", body: "Every bound a job of this automation meets, in the order pi-dispatch checks them. The first that would hold or refuse a job now is marked, and the rows under it are checked again then. It is a read: nothing is reserved. A merge grant acts after a run, so it is under Merging.", docs: "docs/console.md#what-applies" }),
  appliesClear: "Nothing holds a job now",
  appliesDepends: "Nothing read here holds a job now",
  appliesOff: "It is switched off, so no job of it is judged",
  appliesUnread: "What applies could not be read just now. The next refresh tries again.",
  appliesNotReached: "not reached",
  appliesAgain: "Checked again when this one lets a job through.",
  appliesLater: "Asked when a run starts",
  mergeTitle: "Merging",
  mergeTab: "Merging tab",
  deliveredTitle: "Delivered, 30 days",
  deliveredMain: "Its runs test main and change nothing, so they deliver no pull request. What they found is on main's own card.",
  deliveredFolder: "Its runs work in a folder, not on a forge, so what they delivered is on each task and is not counted here.",
  holdTitle: "What its jobs hold",
  holdUnknown: "not known: no live machine would run it",
  holdLast: "What its last run held",
  holdNote: "What a job would hold if it started now. What its jobs get is under History.",
  holdTile: "What its agent guarantees",
  holdText: "Shows here with #1320.",
  offTitle: "Turned off",
  heldTitle: "Schedules held by a disagreement",
  heldHelp: Object.freeze({ what: "Held by a disagreement", body: "A schedule belongs to every machine at once, so pi-dispatch installs none while two machines read different files or different time zones. It names the machine that differs and never picks a file itself.", docs: "docs/multi-host.md#2-divergent-triggers-files-freeze-cron-rather-than-fighting-over-it" }),
  heldBanner: "No schedule is added, changed or removed",
  decisionsUnread: "Valkey could not be read, so the gate's decisions are not known. The next refresh tries again.",
  unservedTitle: "The other ways a schedule does not fire",
  tasksTitle: "Its tasks, by lane",
  tasksNone: "Nothing of it is in flight",
  tasksNoneText: "No task this automation worked on stands in a lane now. A task shows here once a run of it has ended on it, while a job of it waits in line, or while it asks a person.",
  cameSay: "The tasks its follow-ups handed to a person, as they stand now. Open shows the rest.",
  cameNone: "None stands on the board now",
  cameNoneText: "The tasks its follow-ups handed to a person in 30 days are done with, or have left the board.",
  grantTitle: "Its merge grant",
  grantHelp: Object.freeze({ what: "A merge grant", body: "A person's permission for the worker to merge this automation's pull requests, under conditions it checks itself. In shadow it records what it would do and merges nothing. No tool and no agent token can write or widen one.", docs: "docs/merge-grant.md#writing-one" }),
  grantFoot: "The worker merges, never the job: each condition is checked at the pull request's exact head commit.",
  grantNone: "No merge grant",
  identityTitle: "Does each worker have a merge identity?",
  decisionsTitle: "Its decisions",
  stopTitle: "Stop all merging",
  stopSay: "Every grant on every automation, on every worker. The gate then merges nothing and buys no review.",
  stoppedTitle: "All merging is stopped, on every worker",
  stopWho: "An operator or an agent token may stop. Only a person resumes, and the banner stands on every automation with a grant.",
  stopUnread: "Valkey did not answer, so whether merging is stopped is not known. The gate then merges nothing.",
  branchTitle: "What merging stands on",
  branchHelp: Object.freeze({ what: "What merging stands on", body: "The repository's rulesets and its protection rule, read before every merge. One rule short, and the whole branch is not ready: every pull request is left to a person.", docs: "docs/merge-grant.md#what-the-gate-checks" }),
  floorTitle: "Never merged, whatever the paths say",
  floorHelp: Object.freeze({ what: "The floor", body: "Files no grant can merge. A change that touches one is left to a person, with the reason named.", docs: "docs/merge-grant.md#the-floor-never-merged-whatever-the-paths-say" }),
  decisionsFoot: "Agreement is read back after a day and after a week. What the gate left never counts toward a bar.",
  floorOwnFoot: "Every grant leaves these to a person. The floor only adds: no class takes a file off it, and adding one never starts a record again.",
  noRow: "No such row",
  never: "It never ran",
});

const operatorOf = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
const code = (text) => html`<code class="wf-mono">${text}</code>`;
const span = (text) => html`<span class="code">${text}</span>`;
/** A card in the WorkAutomation card's frame: its head (title, its ?, a sub line, an end) and its body. */
export const wfCard = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
/** A state tile: its mark, its word and its sentence, and what may follow it. */
export const tile = (title, text, mark = ui.mark(), more = null) => html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p>${more}</div></article>`;
export const props = (rows) => html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

// ---- which automation -------------------------------------------------------------------------------------------------------

/**
 * The page's automation: the snapshot's row at the query's index, or with Valkey down the row the load read from the file
 * itself (`triggerGets`), since nothing about the row needs Valkey. Null where the file holds no such row.
 */
export const automationOf = (view) => view?.data?.triggerDetail?.trigger ?? view?.data?.triggerGets?.trigger ?? null;

/** A tab of this automation, at its row, keeping the run that sent a person here (`becauseRun`), as its tab row does. */
export const automationTabHref = (view, page, query = {}) => hrefOf(page, { index: view?.query?.index, ...(typeof view?.query?.becauseRun === "string" ? { becauseRun: view.query.becauseRun } : {}), ...query });

/** Its row number, as every page numbers it, from 1. */
const rowOf = (view) => (Number.isSafeInteger(view?.query?.index) ? view.query.index + 1 : null);

/**
 * What its head calls it: its own name, else its skill and its row ("frontend-fix, row 2"), else its row alone. An agent's read
 * holds no name a person gave, so its head reads the skill and the row.
 */
export function automationTitle(view) {
  const t = automationOf(view);
  const row = rowOf(view);
  if (t === null) return row === null ? "Automation" : `Row ${row}`;
  if (!agentOf(view) && automationNameProblem(t.name) === null) return t.name.trim();
  const what = typeof t.flow === "string" ? t.flow : typeof t.command === "string" ? t.command : null;
  return what === null ? `Row ${row}` : `${what}, row ${row}`;
}

/**
 * What it does, in one sentence (the card's head): the Automations list's own (`ruleSentence`, #1359 row 1), what starts it, then
 * what it runs and where, a schedule's time in the zone its machines keep (`scheduleZone`). An agent token's copy keeps no label,
 * phrase or folder, so its sentence says the kind.
 */
export const automationSentence = (t, zone = null) => (t === null ? null : ruleSentence(t, zone));

/** The projects its runs were in, newest first, from the runs the page read. */
function ranIn(view) {
  const runs = view?.data?.triggerDetail?.history ?? [];
  return [...new Set(runs.map((r) => r?.project).filter((p) => typeof p === "string" && p !== ""))].slice(0, 4);
}

/** The line under its name: its sentence, and where it has run. */
export function automationDescription(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const projects = agentOf(view) ? [] : ranIn(view);
  const s = view?.data?.snapshot ?? null;
  const tags = projects.map((p, i) => { const slot = projectSlot(p, s); return html`${i > 0 ? " " : null}<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${p}</span>`; });
  return html`${automationSentence(t, view?.data?.scheduleZone?.zone ?? null)}${projects.length === 0 ? null : html` Has run in ${tags}`}`;
}

/** Whether a person may press its switch here: an operator, on a console that takes changes, over the entry the page drew. */
const mayPress = (view) => changesOffered(view) && Number.isSafeInteger(view?.query?.index) && typeof view?.data?.triggerGets?.pageDigest === "string";
const hiddenOf = (view) => html`<input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}">`;

/**
 * Its head's end (the card's): On or Off beside its switch, one button a keyboard reaches. A press on On switches it off at
 * once with its Undo, since off only stops new starts (`trigger-off`); a press on Off opens the preview of switching it on,
 * which starts paid runs again (`trigger-on`). Then Edit. A viewer, an agent and a read-only console read the word alone.
 */
export function automationHeadEnd(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const on = t.off !== true;
  const word = on ? "On" : "Off";
  const name = automationTitle(view);
  const sw = html`<span class="wf-sw${on ? " wf-sw--on" : ""}" aria-hidden="true"></span>`;
  const button = mayPress(view)
    ? html`<form class="act" data-action="${on ? "trigger-off" : "trigger-on"}"${on ? html` data-at-once` : null} autocomplete="off">${hiddenOf(view)}<button class="btn btn--sm wf-onoff" type="submit" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${`${word}: ${name}`}">${sw}${word}</button></form>`
    : ui.badge(on ? "ok" : "idle", word);
  const because = typeof view.query?.becauseRun === "string" ? { becauseRun: view.query.becauseRun } : {};
  const edit = canAct(view) && changesOffered(view) && view.page !== "trigger-edit" ? ui.btn({ kind: ["sm"], icon: "edit", label: "Edit", href: hrefOf("trigger-edit", { index: view.query.index, ...because }) }) : null;
  return html`${button}${edit}`;
}

// ---- which of its things: runs, tasks and requests --------------------------------------------------------------------------

/**
 * The ids of the runs the page read that are this automation's, by the rule every page ties a run to its trigger with; and on an
 * agent token's page, which keeps no run record, those the load judged before it made the agent's copy (`automationRunsOf`).
 */
function runIdsOf(view, t) {
  const ids = new Set(Array.isArray(view?.data?.automationRuns) ? view.data.automationRuns.filter((id) => typeof id === "string") : []);
  for (const r of view?.data?.triggerDetail?.history ?? []) if (typeof r?.jobId === "string") ids.add(r.jobId);
  for (const r of view?.data?.triggerDetail?.queued ?? []) if (typeof (r?.jobId ?? r?.id) === "string") ids.add(r.jobId ?? r.id);
  return ids;
}

/**
 * Whether a run is this automation's: one of its records, or where the run history no longer holds the run, a schedule's by its
 * id (a schedule's run carries it), since nothing else of a run left the window says whose it was.
 */
function runIsMine(view, t, id, ids = runIdsOf(view, t)) {
  if (typeof id !== "string") return false;
  if (ids.has(id)) return true;
  const records = view?.data?.snapshot?.recordDetails;
  const record = records instanceof Map ? records.get(id) ?? null : (view?.data?.snapshot?.runs ?? []).find((r) => r?.jobId === id) ?? null;
  if (record !== null) return recordMatchesTrigger(record, t);
  // A test of main (issue #1581) carries its automation's id as a schedule's run does.
  return ["cron", "after_merge"].includes(t.type) && recordMatchesTrigger({ jobId: id, kind: typeof t.repository === "string" && t.forge ? t.forge : "local" }, t);
}

/**
 * Whether a task on the board is this automation's (#1462): its last run is one of its runs, or a job of it waits in line or
 * asks a person. A card whose last run the history no longer holds is judged by the row, the forge and the flow that run named:
 * a row is a place in the file, so a run of another flow at this row was another automation's before the file changed.
 */
export function automationCardKeep(view, t) {
  if (t === null) return () => false;
  // An agent token's copy keeps no run record: the tasks are the ones the load kept for it (`automationRunsOf`).
  if (Array.isArray(view?.data?.automationTasks)) { const kept = new Set(view.data.automationTasks); return (card) => kept.has(card?.item); }
  const ids = runIdsOf(view, t);
  const records = view?.data?.snapshot?.recordDetails instanceof Map ? view.data.snapshot.recordDetails : null;
  const mine = (id) => runIsMine(view, t, id, ids);
  return (card) => {
    if ([...(card?.waits ?? []), ...(card?.asks ?? []), ...(card?.jobs ?? [])].some(mine)) return true;
    const last = card?.last ?? null;
    if (last === null || typeof last !== "object") return false;
    if (typeof last.runId === "string" && mine(last.runId)) return true;
    if (typeof last.runId === "string" && records !== null && records.has(last.runId)) return false;
    const forge = typeof card.item === "string" ? card.item.slice(0, card.item.indexOf(":")) : null;
    const flow = typeof last.flow === "string" && typeof t.flow === "string" ? last.flow === t.flow : true;
    return Number.isSafeInteger(last.triggerIndex) && last.triggerIndex === t.index && t.type !== "cron" && forge === (t.forge ?? null) && flow;
  };
}

/**
 * The Needs you items that are this automation's (#1462), in Needs you's order: a run's request by its run, a failed job by its
 * id, a wait check that answers unreadably by its row, a task's own need by its card. `{ known, items }`, `known` false where the
 * requests were not read, so nothing says that nothing waits.
 */
export function automationNeeds(view, t) {
  const s = view?.data?.snapshot ?? null;
  if (s === null || t === null) return { known: false, items: [] };
  const need = needsOf(s, { now: view.now });
  const all = needsItemsOf(need, view, projectsByJob(s));
  const ids = runIdsOf(view, t);
  const keep = automationCardKeep(view, t);
  const cards = s.work?.cards ?? {};
  const cardOf = (item) => Object.values(cards).flatMap((lane) => (Array.isArray(lane) ? lane : [])).find((c) => c?.item === item) ?? null;
  const items = all.filter((it) => {
    if (it.kind === "resident-question" || it.kind === "resident" || it.kind === "roadmap") return false;
    if (it.kind === "wait-unclear") return Number.isSafeInteger(it.trigger) && it.trigger === t.index;
    if (it.raised === true) { const card = cardOf(`${it.forge}:${it.target}`); return card !== null && keep(card); }
    if (typeof it.jobId === "string") return runIsMine(view, t, it.jobId, ids);
    if (typeof it.runId === "string") return runIsMine(view, t, it.runId, ids);
    return false;
  });
  return { known: need.questionsKnown === true, atLeast: need.unread.length > 0, items };
}

/**
 * What an agent token's copy of an automation's Overview or Tasks tab is handed, judged over the whole snapshot before that copy
 * is made, since the copy keeps no run record: `{ automationRuns, automationTasks }`, the ids of this automation's runs that its
 * Needs you items and its tasks name, and the tasks it keeps. Ids only, which an agent token reads.
 */
export function automationRunsOf(view, t) {
  const s = view?.data?.snapshot ?? null;
  if (s === null || t === null) return { automationRuns: [], automationTasks: [] };
  const ids = runIdsOf(view, t);
  const named = new Set(ids);
  const cards = Object.values(s.work?.cards ?? {}).flatMap((lane) => (Array.isArray(lane) ? lane : []));
  for (const c of cards) for (const id of [...(c?.waits ?? []), ...(c?.asks ?? []), ...(c?.jobs ?? []), c?.last?.runId]) if (typeof id === "string") named.add(id);
  for (const it of needsItemsOf(needsOf(s, { now: view.now }), view, projectsByJob(s))) for (const id of [it.jobId, it.runId]) if (typeof id === "string") named.add(id);
  const keep = automationCardKeep(view, t);
  return { automationRuns: [...named].filter((id) => runIsMine(view, t, id, ids)).sort(), automationTasks: cards.filter(keep).map((c) => c.item).filter((item) => typeof item === "string").sort() };
}

/** The most rows Needs you draws on an automation's Overview; the rest are on its Tasks tab. */
export const AUTOMATION_NEEDS_SHOWN = 3;

/**
 * The request ids and runs of the rows `automationYou` draws, for the page's load to read their words and checks for (the
 * reads Home makes for its own rows): judged over a viewer's view, as Home's `homeResidentIds` judges its own.
 */
export function automationRequestIds(snapshot, index, { now, triggerDetail = null } = {}) {
  const t = triggerDetail?.trigger ?? null;
  if (snapshot === null || typeof snapshot !== "object" || t === null || t.index !== index) return { questions: [], approvals: [], runs: [], items: [] };
  const view = { role: "viewer", now, data: { snapshot, triggerDetail } };
  const shown = automationNeeds(view, t).items.slice(0, AUTOMATION_NEEDS_SHOWN);
  const requests = shown.map((it) => it.request).filter((p) => p && typeof p === "object");
  return {
    questions: [...new Set(requests.map((p) => p.question?.id).filter((id) => typeof id === "string"))],
    approvals: [...new Set(requests.map((p) => p.approval?.requestId).filter((id) => typeof id === "string"))],
    runs: [...new Set(shown.map((it) => it.jobId).filter((id) => typeof id === "string"))],
    // The tasks they are on, whose titles an operator's row names.
    items: [...new Set(shown.map((it) => (it.raised === true ? `${it.forge}:${it.target}` : it.request ? workItemOfRun(it.request) : null)).filter((item) => typeof item === "string"))],
  };
}

// ---- the Overview -------------------------------------------------------------------------------------------------------------

/** `p-wa1-you`: what waits for a person from this automation, as Home draws it, the most urgent first; nothing where nothing waits. */
export function automationYou(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const s = view?.data?.snapshot ?? null;
  const end = html`<a class="link" href="${automationTabHref(view, "trigger-tasks")}">${AUTOMATION_WORDS.itsTasks}</a>`;
  if (s === null) return null;
  const { known, atLeast, items } = automationNeeds(view, t);
  if (!known && items.length === 0) return wfCard({ title: AUTOMATION_WORDS.youTitle, help: AUTOMATION_WORDS.youHelp, end, body: html`<p class="wf-sys__l">${AUTOMATION_WORDS.youUnread}</p>` });
  if (items.length === 0) return null;
  const shown = items.slice(0, AUTOMATION_NEEDS_SHOWN);
  const sub = `${items.length > shown.length ? `${count(shown.length)} of ` : ""}${atLeast ? "at least " : ""}${count(items.length)}, ${AUTOMATION_WORDS.youSub}`;
  return wfCard({ title: AUTOMATION_WORDS.youTitle, help: AUTOMATION_WORDS.youHelp, sub, end, body: html`<ul class="nys">${shown.map((it, i) => needItemHtml(it, { now: view.now, viewer: !operatorOf(view), solid: i === 0 }))}</ul>` });
}

/** The shared pool a review draws from, where it has one (issue #1683). */
const onPool = (review) => (typeof review.pool === "string" ? html`, a model from ${poolSaid(poolTitleOf(review.pool))}` : null);
/** A pool's name in a sentence: the longest one breaks, and the words around it stay whole. */
const poolSaid = (title) => html`<span class="pk-w">${title}</span>`;

/** What its jobs run on, as a person says it: a role's, a pool's, one named, or the deployment's own. */
function modelWords(t) {
  if (typeof t.modelPool?.name === "string") return html`a model from ${poolSaid(rowPoolTitle(t))}`;
  if (t.modelSelection?.strategy === "random" || t.modelSelection?.strategy === "ordered" || t.modelSelection?.kind === "random" || t.modelSelection?.kind === "ordered") return `a model from its pool of ${plural(t.modelSelection.candidates?.length ?? t.modelSelection.models?.length ?? 0, "model")}`;
  const model = typeof t.model === "string" ? t.model : null;
  if (model === null) return "the deployment's model";
  if (model.startsWith("role:")) return `a model from ${model.slice(5)}`;
  return typeof t.provider === "string" ? `${model}, on ${t.provider}` : model;
}

/**
 * What stands under a box of the chain (issue #1310): its counts over 30 days from the page's read of the items' records
 * (`chain-view.mjs`), with what went to a person there leading to its Tasks tab. Not known is said, never 0; a read cut short says
 * "at least". Null where the page made no read of them.
 */
function chainUnder(view, t, stage) {
  if (stage === "build") return buildUnder(view, t);
  // A schedule on a repository: its runs start on no issue, so no work record ties a pull request, its review or its merge to it.
  // Checks says so; Review and Land stand blank beside it.
  if (t.type === "cron" && ["checks", "review", "land"].includes(stage)) return stage === "checks" ? AUTOMATION_WORDS.chainSchedule : null;
  const c = view.data?.chain ?? null;
  if (c === null || c === undefined) return null;
  if (c.unread) return AUTOMATION_WORDS.chainUnread;
  const least = c.partial ? "at least " : "";
  const paid = (micros) => (micros > 0 ? ` · $${formatMicros(micros)} paid` : "");
  const toYou = (n, words) => toYouHtml(view, t, n, words);
  if (stage === "checks") return c.checks.prs === 0 ? "no pull request in 30 days" : `${least}${c.checks.passedFirst} of ${c.checks.prs} passed first time`;
  // Issue #1310: from the verdicts on the records, a review's own (run.review) or its grant's: reviewed, rejected, and sent to a person.
  if (stage === "review") return c.review.reviewed === 0 && c.review.toPerson === 0 ? null : html`${least}${c.review.reviewed} reviewed${c.review.rejected > 0 ? ` · ${c.review.rejected} rejected` : ""}${toYou(c.review.toPerson, (w) => `came to ${w}`)}${paid(c.review.paidMicros)}`;
  if (stage === "repair") return c.repair.sent === 0 && c.repair.toPerson === 0 ? null : html`${least}${c.repair.sent} sent · ${c.repair.green} turned green${toYou(c.repair.toPerson, (w) => `came to ${w}`)}${paid(c.repair.paidMicros)}`;
  if (stage === "land") return c.land.merged === 0 ? null : `${least}${c.land.merged} merged`;
  return null;
}

/** What went to a person, leading to the Tasks tab with what stands there. */
function toYouHtml(view, t, n, words) {
  if (n === 0) return null;
  const href = hrefOf("trigger-tasks", { index: t.index, show: "open" });
  const said = `${n} ${words(operatorOf(view) ? "you" : "a person")}`;
  return href === null ? html` · ${said}` : html` · <a class="link" href="${href}">${said}</a>`;
}

/**
 * Build's counts (issue #1310): the automation's own runs over 30 days, from the history its page reads (`chainBuildOf`), so a
 * schedule's runs, which make no work record, count too. Not known where the history was not read; at least where it was cut short.
 */
function buildUnder(view, t) {
  const d = view.data?.triggerDetail ?? null;
  if (d === null || d.historyUnread === true || !Array.isArray(d.history) || agentOf(view)) return agentOf(view) ? null : AUTOMATION_WORDS.chainUnread;
  const subs = Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [];
  const b = chainBuildOf(d.history, { now: Number.isFinite(view.now) ? view.now : Number.isFinite(view.data?.now) ? view.data.now : Date.now(), costOf: (r) => runCost(r, subs) });
  // A floor where the history was cut short, or the fleet's window of runs (the newest 1,000) may not hold them all.
  const least = d.historyIncomplete === true || view.data?.snapshot?.recordsWhole !== true ? "at least " : "";
  if (b.started === 0) return least === "" ? "nothing started in 30 days" : AUTOMATION_WORDS.chainUnread;
  return html`${least}${b.started} started${toYouHtml(view, t, b.asked, (w) => `went to ${w}`)}${b.paidMicros > 0 ? ` · $${formatMicros(b.paidMicros)} paid` : ""}`;
}

/**
 * Plan (issue #1310): a goal on New task plans tasks for the project whose goals this automation works on, and its plans over 30
 * days are counted; an automation that works on no project's goals has no Plan of its own.
 */
function planBox(view) {
  const p = view.data?.chainPlans ?? null;
  const goal = canAct(view) && changesOffered(view) ? html`<a class="link" href="${hrefOf("task-new", { goal: "1", ...(typeof p?.project === "string" ? { project: p.project } : {}) })}">Plan a goal</a>` : null;
  if (p === null || typeof p.project !== "string") return box({ icon: "flag", name: "Plan", small: "Not set: a goal on New task plans its tasks", under: goal, off: true });
  const said = p.unread ? AUTOMATION_WORDS.chainUnread : p.plans.length === 0 ? "no plan in 30 days" : `${p.plans.length} ${p.plans.length === 1 ? "plan" : "plans"} · ${p.plans.reduce((n, plan) => n + plan.tasks.filter((t) => t.state === "made").length, 0)} issues opened`;
  return box({ icon: "flag", name: "Plan", small: `a goal on New task plans its tasks for ${p.project}`, under: goal === null ? said : html`${said} · ${goal}` });
}

/** One box of the chain: its icon, name, how it is set, and what stands under it. */
const box = ({ icon, name, small, under = null, off = false }) => html`<li class="ch${off ? " ch--off" : ""}">${ui.icon(icon, { size: "sm" })}<b>${name}</b><small>${small}</small>${under === null ? null : html`<span>${under}</span>`}</li>`;

/**
 * The steps its skill declares (#1355), folded inside Build: from the read the page made of where its jobs run, with what each
 * place says where it declares none or could not be read (`triggerStepsParts`). Nothing for an agent's page, which reads none.
 */
function insideBuild(view, box = "Build") {
  const parts = triggerStepsParts(view);
  if (parts === null) return null;
  const title = parts.steps === null ? `Inside ${box}: what ${parts.flow} does` : `Inside ${box}: the ${parts.steps === 1 ? "one step" : `${count(parts.steps)} steps`} ${parts.skill} declares`;
  // No line beside the title: on a phone it took a word a line, and the fold's own lines say where each part was read.
  return foldHtml(title, parts.body);
}

/**
 * The same card for a test of main after a merge (issue #1581): the merge that asks for it, the test, what waits and who fixes it while it fails, and
 * when a person is asked. It builds nothing, so it has none of a task's boxes.
 */
function mainChain(view, t) {
  const m = t.main ?? {};
  const checks = m.proof === "checks";
  const paths = Array.isArray(t.paths) ? t.paths : [];
  const boxes = [
    box({ icon: "pr", name: "Merge", small: agentOf(view) && paths.length === 0 ? "one that changes a file it names" : html`one that changes ${paths.slice(0, 3).map((p, i) => html`${i > 0 ? ", " : ""}${code(p)}`)}${paths.length > 3 ? ` and ${count(paths.length - 3)} more` : ""}, whoever merges it` }),
    box({ icon: "done", name: "Test", small: checks ? "the repository's own checks on the newest commit: no run, and nothing paid" : html`the skill ${t.flow ?? "the deployment's flow"} on the newest commit, on ${modelWords(t)}. Merges that land together are tested together`, under: checks ? null : chainUnder(view, t, "build") }),
    m.hold === false ? box({ icon: "slot", name: "Hold", small: "Not set: merges go on while main fails", under: span("run.main.hold"), off: true }) : box({ icon: "slot", name: "Hold", small: "while main fails, the merge grants' merges of the same files wait. A person's own merge never does" }),
    m.fix ? box({ icon: "rerun", name: "Fix", small: html`one task with the label ${code(m.fix)}, first in line, for at most ${count(MAIN_ROUNDS_MAX)} rounds` }) : box({ icon: "rerun", name: "Fix", small: "Not set: a person fixes main", under: span("run.main.fix"), off: true }),
    m.fix ? box({ icon: "parked", name: operatorOf(view) ? "You" : "A person", small: "asked only after its rounds: take the merge out, one more round, or let merges go on" }) : null,
  ];
  const none = canAct(view) && !changesOffered(view) ? html`<p class="wf-sys__l">${noChangeText(view)}</p>` : null;
  return wfCard({ title: AUTOMATION_WORDS.mainTitle, help: AUTOMATION_WORDS.mainHelp, sub: checks ? null : "last 30 days", body: html`${none}<ol class="chs">${boxes}</ol>${checks ? null : insideBuild(view, "Test")}` });
}

/**
 * `p-wa1-chain`: Plan, Build, Checks, Review, Repair, Land (#1310), each as this automation's fields set it, one that is not
 * set dashed with the field that would set it. On a schedule in a folder, the four that need a repository say so and name no
 * field. Under each box its counts over 30 days (`chainUnder`, issue #1310): how many passed it, how many went to a person there and
 * what was paid. Review is its merge grant's second agent or its own (`run.review`), counted from the verdicts on the work records.
 */
export function automationChain(view) {
  const t = automationOf(view);
  if (t === null) return noRowCard(view);
  if (t.type === "after_merge") return mainChain(view, t);
  const you = operatorOf(view) ? "you" : "a person";
  const folder = t.type === "cron" && typeof t.repository !== "string";
  const grant = t.mergeGrant && typeof t.mergeGrant === "object" ? t.mergeGrant : null;
  const settings = agentOf(view) ? null : followUpSettingsOf(t, { deployment: view.data?.followUps?.deployment ?? null });
  const needs = (icon, name) => box({ icon, name, small: `Not here: it ${AUTOMATION_WORDS.folderNeeds}, and this one works in a folder`, off: true });
  const build = box({ icon: "bolt", name: "Build", small: typeof t.command === "string" ? html`the command ${code(t.command)}` : html`the skill ${t.flow ?? "the deployment's flow"}, on ${modelWords(t)}`, under: chainUnder(view, t, "build") });
  // Issue #1310: a review after the checks, its grant's or its own (`run.review`), once a head; the same review under a grant.
  const own = t.review && typeof t.review.flow === "string" ? t.review : null;
  const review = grant?.review
    ? box({ icon: "eye", name: "Review", small: html`its merge grant's second agent, after the checks: the skill ${grant.review.flow}, read only${onPool(grant.review)}${grant.review.maxCostUsd ? `, $${grant.review.maxCostUsd} at most` : ""}`, under: chainUnder(view, t, "review") })
    : own !== null
      ? box({ icon: "eye", name: "Review", small: html`a second agent, after the checks: the skill ${own.flow}, read only${onPool(own)}${own.maxCostUsd ? `, $${own.maxCostUsd} at most` : ""}`, under: chainUnder(view, t, "review") })
      : box({ icon: "eye", name: "Review", small: "Not set: no second agent reads the change", under: span("run.review"), off: true });
  // An agent's copy of the row holds no follow-up settings (`agentReadProjection`), so its box claims neither way.
  const repair = agentOf(view)
    ? box({ icon: "rerun", name: "Repair", small: "its follow-ups are not in an agent’s read" })
    : settings !== null && settings.none === undefined && settings.mode === "on"
    ? box({ icon: "rerun", name: "Repair", small: `follow-ups, ${settings.fresh === true ? "each a new run on its branch" : "back to checks"}: at most ${followUpTriesText(settings.maxTries)}`, under: chainUnder(view, t, "repair") })
    : settings !== null && settings.none === undefined && settings.mode === "shadow"
      ? box({ icon: "rerun", name: "Repair", small: "follow-ups in shadow: what they would send is recorded, and nothing is sent", under: span("run.followUp"), off: true })
      : box({ icon: "rerun", name: "Repair", small: "Not set: no follow-up goes back to a pull request", under: span("run.followUp"), off: true });
  const lands = grantNow(grant, { kind: t.forge ?? t.runKind, record: view.data?.mergeRecord ?? null });
  const land = ["merges", "unknown"].includes(lands.state)
    ? box({ icon: "pr", name: "Land", small: `its merge grant merges${lands.part === null ? "" : ` ${lands.part} changes`}, once ${lands.state === "unknown" ? "its record allows it and " : ""}every condition holds${lands.part === null ? "" : `; ${you === "you" ? "you merge" : "a person merges"} the rest`}`, under: chainUnder(view, t, "land") })
    : grant !== null
      ? box({ icon: "pr", name: "Land", small: `${you === "you" ? "you merge" : "a person merges"}; the merge grant is in shadow${lands.state === "bar" ? " until its bar" : ""}`, under: chainUnder(view, t, "land") })
      : t.mayMerge === true
        ? box({ icon: "pr", name: "Land", small: "its agent may merge, through the forge's checks and approvals", under: chainUnder(view, t, "land") })
        : box({ icon: "pr", name: "Land", small: `Not set: ${you} merge${you === "you" ? "" : "s"}, on the forge`, under: html`${span("run.mergeGrant")}${chainUnder(view, t, "land") === null ? null : html` · ${chainUnder(view, t, "land")}`}`, off: true });
  const boxes = [
    planBox(view),
    build,
    folder ? needs("done", "Checks") : box({ icon: "done", name: "Checks", small: "the repository's own CI", under: chainUnder(view, t, "checks") }),
    folder ? needs("eye", "Review") : review,
    folder ? needs("rerun", "Repair") : repair,
    folder ? needs("pr", "Land") : land,
  ];
  const fold = insideBuild(view);
  // A page that could not read the deployment offers no change (issue #988), its switch among them: said once, at its head's card.
  const none = canAct(view) && !changesOffered(view) ? html`<p class="wf-sys__l">${noChangeText(view)}</p>` : null;
  return wfCard({ title: AUTOMATION_WORDS.chainTitle, help: AUTOMATION_WORDS.chainHelp, sub: "last 30 days", body: html`${none}<ol class="chs">${boxes}</ol>${fold}` });
}

/** `p-wa1-pool` (issue #1683): the shared pools its work and its review draw from, each a line that opens the pool. Nothing where it names none. */
export function automationPools(view) {
  const t = automationOf(view), rows = t === null ? null : poolNamedRows(view, t);
  return rows === null ? html`` : wfCard({ title: "Its models", body: rows });
}

/** The page of a row the file does not hold: the card's "No such row", with the way back to Automations. */
/**
 * Whether the page's row is past the end of a triggers file that loaded: then every tab says so in one card (`noRowCard`), and
 * History draws none of the trigger page's cards, which would speak of no row.
 */
export function automationRowMissing(view) {
  const triggers = view?.data?.snapshot?.triggers ?? view?.data?.files?.triggers ?? null;
  const list = Array.isArray(triggers?.triggers) ? triggers.triggers : null;
  return list !== null && Number.isSafeInteger(view?.query?.index) && !list.some((t) => t?.index === view.query.index) && view.query.index >= list.length;
}

/** The card every tab draws for a row it cannot show: a file that does not load in doctor's words, or no such row. */
export function noRowCard(view) {
  const s = view?.data?.snapshot ?? null;
  const triggers = s?.triggers ?? view?.data?.files?.triggers ?? null;
  const n = Number.isSafeInteger(triggers?.count) ? triggers.count : Array.isArray(triggers?.triggers) ? triggers.triggers.length : null;
  const row = rowOf(view);
  // A file that does not load is said as doctor names it (`fileTrouble`); one that holds no such row says how many it has.
  const trouble = triggers === null ? null : fileTrouble(triggers, "triggers file", s);
  const said = trouble ?? (Number.isSafeInteger(row) && n !== null && row <= n ? `The file's entry at row ${row} is not a usable automation, so this page has nothing to show.` : `Row ${row} does not exist${n === null ? "" : `: the file has ${count(n)}`}.`);
  return wfCard({ title: AUTOMATION_WORDS.noRow, body: html`<p class="wf-sys__l">${said}</p><div class="tk__acts"><a class="link" href="${hrefOf("automation")}">Automations</a></div>` });
}

/**
 * Where a row of What applies is changed: a link for an operator, its words for anyone else. A row the automation's own entry
 * sets (#1359): its forms are on its Edit tab and a one-shot's Arm again on History, not on the
 * Overview, the reader's "the rule itself". Each row by its key, to the card that holds its form; its switch is in every tab's head.
 */
const RULE_FORMS = Object.freeze({
  off: null,
  // Issue #1359: a one-shot's Arm again on History (`p-wah-other`); its limits, its runs and what its jobs get each a part of the
  // Edit tab (row 5), opened where the address names it.
  once: ["trigger-history", "p-wah-other"], "one-run": ["trigger-edit", "p-wae-limits"], image: ["trigger-edit", "p-wae-it"], secrets: ["trigger-edit", "p-wae-jobs"],
  venue: ["trigger-edit", "p-wae-it"],
});
function setInHtml(view, setIn, key = null) {
  if (!setIn || typeof setIn.label !== "string") return null;
  if (!operatorOf(view) || setIn.page === null || setIn.page === undefined) return setIn.label;
  if (setIn.page === "trigger") {
    const to = Object.hasOwn(RULE_FORMS, key) ? RULE_FORMS[key] : ["trigger-edit", "p-wae-it"];
    if (to === null) return setIn.label;
    const href = hrefOf(to[0], setIn.query ?? null);
    return href === null ? setIn.label : html`<a class="link" href="${href}#${to[1]}">${setIn.label}</a>`;
  }
  const href = hrefOf(setIn.page, setIn.query ?? null);
  return href === null ? setIn.label : html`<a class="link" href="${href}${setIn.anchor ? `#${setIn.anchor}` : ""}">${setIn.label}</a>`;
}

/** A row's state badge, in the card's words: Would wait, Would refuse, Not known, Depends, Asked when a run starts. */
function stateBadge(row) {
  if (row.state === "holds") return ui.badge("idle", APPLIES_STATE_WORDS.holds, { icon: "clock" });
  if (row.state === "refuses") return ui.badge("refused", APPLIES_STATE_WORDS.refuses);
  if (row.state === "unknown") return ui.badge("attention", APPLIES_STATE_WORDS.unknown);
  if (row.state === "depends") return ui.badge("idle", `Depends on ${listed(row.on.map((on) => APPLIES_ON_WORDS[on].short))}`);
  return null;
}

/** What a marked row's ground is, under its value. */
function groundOf(row) {
  if (row.state === "holds") return html`${Number.isFinite(row.until) ? html`Until ${exactTimeHtml(row.until)}. ` : null}A job waits in line, spends nothing and keeps its place.`;
  if (row.state === "refuses") return html`${row.bounds?.[0] ? html`${span(row.bounds[0])}: ` : null}a job is refused before it spends, and not tried again.`;
  if (row.state === "unknown") return "Never read as free, and no count as 0. A job asks again when it starts.";
  return null;
}

/** One row of the table: the marked one with its badge and ground, one past it faded, a later one with when it is asked. */
function appliesRow(view, row, { marked = false, after = false } = {}) {
  const badge = marked ? stateBadge(row) : null;
  const ground = marked ? groundOf(row) : null;
  const later = row.state === "later" ? html`<span class="wt__s">${AUTOMATION_WORDS.appliesLater}</span>` : row.state === "depends" && !marked ? html`<span class="wt__s">${APPLIES_ON_WORDS[row.on?.[0]]?.says ?? ""}</span>` : null;
  const value = badge === null ? html`${row.says}${later}` : html`<span class="setr__t">${badge}<span>${row.says}</span></span>${ground === null ? null : html`<span class="wt__s">${ground}</span>`}`;
  const tone = marked ? (row.state === "refuses" ? " tone-refused" : " tone-attention") : "";
  return html`<tr${marked ? html` class="${`wt__hold${tone}`}"` : after ? html` class="wt__after"` : null}><th scope="row">${row.name}</th><td><span class="wt__v">${value}</span></td><td>${setInHtml(view, row.setIn, row.key)}</td></tr>`;
}

/** The table of rows, each group under its heading, in the worker's order. */
function appliesTable(view, rows, mark = () => ({})) {
  const groups = [];
  for (const row of rows) {
    if (groups.length === 0 || groups.at(-1).key !== row.group) groups.push({ key: row.group, rows: [] });
    groups.at(-1).rows.push(row);
  }
  return html`<div class="wt-wrap"><table class="wt wt--rows wt--groups"><tbody>${groups.map((g) => html`<tr class="wt__g"><th scope="colgroup" colspan="3">${APPLIES_GROUPS[g.key] ?? g.key}</th></tr>${g.rows.map((row) => appliesRow(view, row, mark(row)))}`)}</tbody></table></div>`;
}

/**
 * `p-wa1-applies`: what applies to its jobs (#1325). While nothing holds a job it is one closed line with how many bounds apply;
 * opened, every row in the worker's order, in its groups, each with where it is changed. While a row would hold or refuse a
 * job, or could not be read, its group stands open with that row marked, and the rest is one closed fold, since it is checked
 * again then. A merge grant acts after a run, so it is no row here.
 */
export function automationApplies(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const a = view?.data?.applies;
  const head = { title: AUTOMATION_WORDS.appliesTitle, help: AUTOMATION_WORDS.appliesHelp };
  if (a === null || a === undefined || !Array.isArray(a.rows)) return wfCard({ ...head, body: html`<p class="wf-sys__l">${a?.unavailable === true || a === undefined ? AUTOMATION_WORDS.appliesUnread : AUTOMATION_WORDS.appliesUnread}</p>` });
  if (a.off === true) return wfCard({ ...head, body: html`<p class="wf-say"><span>${AUTOMATION_WORDS.appliesOff}: what it began goes on, and those jobs are judged by the worker that has them.</span></p>` });
  const rows = a.rows;
  const stop = typeof a.first === "string" ? rows.findIndex((r) => r.key === a.first) : -1;
  const unread = Array.isArray(a.unread) ? a.unread : [];
  const firstUnread = unread.length === 0 ? -1 : rows.findIndex((r) => unread.includes(r.key));
  const at = stop >= 0 ? stop : firstUnread;
  if (at < 0) {
    const depends = Array.isArray(a.depends) ? a.depends : [];
    const lead = depends.length === 0 ? html`${ui.mark("ready")} ${AUTOMATION_WORDS.appliesClear}` : AUTOMATION_WORDS.appliesDepends;
    const sub = `${plural(rows.length, "limit")} apply${depends.length === 0 ? "" : `; ${count(depends.length)} ${depends.length === 1 ? "depends" : "depend"} on ${listed([...new Set(depends.flatMap((d) => d.on))].map((on) => APPLIES_ON_WORDS[on].short))}`}`;
    return wfCard({ ...head, body: foldHtml(lead, appliesTable(view, rows), { sub }) });
  }
  const marked = rows[at];
  const group = rows.filter((r) => r.group === marked.group);
  const others = rows.filter((r) => r.group !== marked.group);
  const opened = appliesTable(view, group, (row) => (row === marked ? { marked: true } : { after: rows.indexOf(row) > at }));
  const lead = stop >= 0
    ? (marked.state === "refuses" ? html`${ui.mark("fix")} ${marked.name} would refuse a job` : html`${marked.name} ${marked.name.endsWith("s") ? "hold" : "holds"} a job${Number.isFinite(marked.until) ? html` until ${exactTimeHtml(marked.until)}` : null}`)
    : html`${ui.mark("fix")} ${plural(unread.length, "limit")} could not be read`;
  const rest = others.length === 0 ? null : foldHtml(`The other ${count(others.length)}`, stop >= 0 ? html`<p class="wf-sys__l">${AUTOMATION_WORDS.appliesAgain}</p>` : appliesTable(view, others), { sub: stop >= 0 ? AUTOMATION_WORDS.appliesNotReached : listed([...new Set(others.map((r) => (APPLIES_GROUPS[r.group] ?? r.group).toLowerCase()))]) });
  return wfCard({ ...head, sub: a.at && Number.isFinite(a.at) ? html`at ${exactTimeHtml(a.at)}` : null, body: html`${foldHtml(lead, opened, { open: true })}${rest}` });
}

/** Whether an automation's jobs open no pull request of their own: a schedule in a folder, a command a forge event starts, or a test of main. */
export const opensNoPullRequest = (t) => t.type === "after_merge" || t.runKind === "local" || (t.type === "cron" && typeof t.repository !== "string");

/** What its grant does now, then a line for each class where it sorts its changes (issue #1315): the Overview's card and History's say the same. */
function grantLines(view, t, grant, line) {
  const person = operatorOf(view) ? "you" : "a person";
  const kind = t.forge ?? t.runKind;
  const now = grantNow(grant, { kind, record: view.data?.mergeRecord ?? null });
  const theirs = person === "you" ? "you still merge" : "a person still merges";
  const says = {
    shadow: ["eye", "In shadow", `the gate records what it would do, and ${theirs}`],
    forge: ["eye", "In shadow, on this forge", `a grant cannot merge there yet, so ${theirs}`],
    bar: ["eye", "In shadow, until its bar", `it asks to merge, and its record does not allow it yet, so ${theirs}`],
    unknown: ["pr", `Merges${now.part === null ? "" : ` ${now.part} changes`} once its record allows it`, "its record against the bar is not known here"],
    merges: now.part === null ? ["pr", "Merges", "the worker merges once every condition holds"] : ["pr", `Merges ${now.part} changes`, `once every condition holds; the rest is in shadow, so ${person === "you" ? "you merge" : "a person merges"} it`],
  }[now.state];
  return [line(...says), ...(agentOf(view) ? [] : classLines({ grant, kind, record: view.data?.mergeRecord ?? null })).map(([cls, mode, record]) => line("layers", `${cls}: ${mode}`, record))];
}

/** `p-wah-merge`: on History, how its pull requests merge as of now, with the tab that has every decision; null where it holds no grant. */
export function automationMergeNow(view) {
  const t = automationOf(view);
  const grant = grantOf(view);
  if (t === null || grant === null) return null;
  const line = (icon, b, small) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`;
  return wfCard({ title: AUTOMATION_WORDS.mergeTitle, end: html`<a class="link" href="${automationTabHref(view, "trigger-merging")}">${AUTOMATION_WORDS.mergeTab}</a>`, body: html`<ul class="wf-next">${grantLines(view, t, grant, line)}</ul>` });
}

/** `p-wa1-merge`: its merging in short, with the Merging tab: the grant's mode, and how often a person agreed with the gate. */
export function automationMergeShort(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const end = html`<a class="link" href="${automationTabHref(view, "trigger-merging")}">${AUTOMATION_WORDS.mergeTab}</a>`;
  const grant = t.mergeGrant && typeof t.mergeGrant === "object" ? t.mergeGrant : null;
  const person = operatorOf(view) ? "you" : "a person";
  const line = (icon, b, small) => html`<li>${typeof icon === "string" ? ui.icon(icon, { size: "sm" }) : icon}<span><b>${b}</b><small>${small}</small></span></li>`;
  if (grant === null && opensNoPullRequest(t)) return wfCard({ title: AUTOMATION_WORDS.mergeTitle, end, body: html`<ul class="wf-next">${line("pr", AUTOMATION_WORDS.grantNone, t.type === "after_merge" ? AUTOMATION_WORDS.mergeNotMain : AUTOMATION_WORDS.mergeNotHere)}</ul>` });
  if (grant === null) return wfCard({ title: AUTOMATION_WORDS.mergeTitle, end, body: html`<ul class="wf-next">${line("pr", AUTOMATION_WORDS.grantNone, `${person === "you" ? "you merge" : "a person merges"} each pull request, on the forge`)}</ul>` });
  const stop = view.data?.mergeGateStop;
  const c = view.data?.mergeGateJournal?.counts;
  const decided = c ? c.agreed + c.disagreed : 0;
  const how = grantLines(view, t, grant, line);
  const lines = [
    stop?.row ? line(ui.mark("fix"), "All merging is stopped", "on every worker, until a person resumes it") : null,
    ...how,
    view.data?.mergeGateJournal?.unread ? line("info", "Its decisions are not known", "Valkey did not answer") : c && decided > 0 ? line("done", `${count(c.agreed)} of the last ${count(decided)} agreed`, `what it would have merged against what ${person === "you" ? "you" : "a person"} did`) : line("info", "No decision yet", "no run of it has been through the gate"),
  ];
  return wfCard({ title: AUTOMATION_WORDS.mergeTitle, end, body: html`<ul class="wf-next">${lines}</ul>` });
}

/** `p-wam-main` on its own page (issue #1581): how main stands, for an automation that tests it. */
export function automationMain(view) {
  const t = automationOf(view);
  return t?.type === "after_merge" ? mainAutomationCard(view, t.id) : null;
}

/** The automation's key in the outcome report: a schedule by its id, any other by its row. */
export const outcomeKeyOf = (t) => (t.type === "cron" && typeof t.id === "string" ? `cron:${t.id}` : `rule:${t.index}`);
/** What all of its runs cost over the same 30 days, as Spend's Breakdown has it: every run, followed or not. */
function deliveredSpend(view) {
  const got = view.data?.automationSpend ?? null;
  if (got === null || got.unread) return [["Paid, all its runs", "could not be read"]];
  if (got.row === null) return [["Paid, all its runs", got.short ? NOT_KNOWN : "nothing ran"]];
  const plans = listText(got.row);
  return [["Paid, all its runs", `${paidText(got.row)}, ${plural(got.row.runs, "run")}${got.row.notPriced > 0 ? `, ${got.row.notPriced} not priced` : ""}`], plans === "" ? null : ["On plans, all its runs", plans === NOT_KNOWN ? plans : `${plans} at list price, not paid`]];
}
/** `p-wa1-delivered`: what its runs of 30 days delivered, off the reader Outcomes draws, beside what they cost (issue #1308). */
export function automationDelivered(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const o = view.data?.delivered;
  const end = html`<a class="link" href="${hrefOf("outcomes", { days: "30", trigger: outcomeKeyOf(t) })}">The runs behind them</a>`;
  const about = (n, one) => `Of the ${n} pull request${one === 1 ? "" : "s"} its runs worked on. What it paid is every run of these 30 days; what one merged cost is every run on it, of any automation.`;
  const more = deliveredSpend(view);
  // A run in a folder is on no forge, so nothing follows it: its spend alone, and why.
  if (opensNoPullRequest(t)) return wfCard({ title: AUTOMATION_WORDS.deliveredTitle, body: html`${facts(more)}<p class="wf-sys__l">${t.type === "after_merge" ? AUTOMATION_WORDS.deliveredMain : AUTOMATION_WORDS.deliveredFolder}</p>` });
  return wfCard({ title: AUTOMATION_WORDS.deliveredTitle, end, body: outcomeCardBody(o, ["merged", "pass", "touch", "reverted", "none", "paid", "plans"], { about, more }) });
}

/** `p-wa1-hold`: what a job of it would hold now (issue #1311), its newest run that says what it held, and a tile until #1320. */
export function automationHold(view) {
  const t = automationOf(view);
  if (t === null) return null;
  const w = AUTOMATION_WORDS;
  const holds = jobsHold({ ...t, index: view.query.index }, view.data?.snapshot);
  const last = (Array.isArray(view.data?.triggerDetail?.history) ? view.data.triggerDetail.history : []).find((r) => countedCredentials(r?.credentials) !== null);
  const rows = [["Model", holds.model ?? w.holdUnknown], ["Forge", holds.forge ?? w.holdUnknown], ["Secrets", holds.secrets], ...(last ? [[w.holdLast, html`${heldInShort(countedCredentials(last.credentials))}, ${runLink(last.jobId)}`]] : [])];
  return wfCard({ title: w.holdTitle, end: html`<a class="link" href="${hrefOf("settings-credentials")}">What jobs hold</a>`, body: html`${facts(rows)}<p class="wf-sys__l">${w.holdNote}</p>${tile(w.holdTile, w.holdText)}` });
}

/**
 * `p-wa1-off`: while it is off, what that does (the card's "Turned off"): nothing new starts, and what it queued goes on. The head's
 * Off is the press that opens the preview of switching it on.
 */
export function automationOff(view) {
  const t = automationOf(view);
  if (t === null || t.off !== true) return null;
  const queued = view.data?.triggerDetail?.queued;
  const line = Array.isArray(queued) && queued.length > 0 ? `${plural(queued.length, "task")} in line still ${queued.length === 1 ? "runs" : "run"}` : "Jobs it queued before still run";
  const still = t.type === "cron" && view.data?.triggerDetail?.cron?.next != null ? " Its schedule is still installed, so a machine whose file has it on can still start a run." : "";
  return wfCard({ title: AUTOMATION_WORDS.offTitle, sub: operatorOf(view) && mayPress(view) ? "Off in the head switches it on, after a preview" : null, body: html`<p class="wf-say"><span><b>Off.</b> Nothing new starts. ${line}; questions, approvals and follow-ups go on.${still}</span></p>` });
}

// ---- a schedule's machines ----------------------------------------------------------------------------------------------------

/** The live machines that publish a triggers file's schedules, with their fingerprint, count and clock. */
function scheduleHosts(view) {
  const hosts = view?.data?.snapshot?.hostBudgets;
  return (Array.isArray(hosts) ? hosts : []).filter((h) => typeof h?.name === "string" && typeof h.fpCron === "string" && h.fpCron !== "");
}

/**
 * The machines whose triggers file differs, against the most of them, or where as many say one as another, against this
 * console's own machine: `{ differ, same, all }`, null where every machine that says agrees.
 */
function disagreement(view) {
  const hosts = scheduleHosts(view);
  const groups = new Map();
  for (const h of hosts) groups.set(h.fpCron, [...(groups.get(h.fpCron) ?? []), h]);
  if (groups.size < 2) return null;
  const self = view?.data?.snapshot?.doctorSelf ?? null;
  const ranked = [...groups.values()].sort((a, b) => b.length - a.length || (b.some((h) => h.name === self) ? 1 : 0) - (a.some((h) => h.name === self) ? 1 : 0));
  return { same: ranked[0], differ: ranked.slice(1).flat(), all: hosts };
}

const cronCountText = (h) => (Number.isSafeInteger(h.cronCount) ? plural(h.cronCount, "schedule") : "its schedules, not counted");
const zoneText = (h) => (typeof h.tz === "string" && h.tz !== "" ? h.tz : "not published");

/**
 * `p-wa1-held`: on a schedule's page, while the machines' triggers files differ: no schedule is added, changed or removed
 * (`reconcileGated`, worker/src/cron.mjs), the machine that differs is named, and Copy the triggers file settles it (issue #1359
 * row 11, `triggers-copy`): this console's file, previewed as the change on that machine's file and written there by its worker.
 * A machine on another clock is told what to set instead: no copy changes a clock.
 */
export function automationSchedulesHeld(view) {
  const t = automationOf(view);
  if (t === null || t.type !== "cron") return null;
  const d = disagreement(view);
  // Once the machines agree, a copy that settled it still has its way back: a machine whose file is a copy, its own kept.
  if (d === null) {
    const back = putBackActs(view);
    return back === null ? null : wfCard({ title: ELSEWHERE_WORDS.putBackTitle, body: back });
  }
  const counts = (hs) => [...new Set(hs.map(cronCountText))].join(" or ");
  // The worker's fingerprint takes in its clock (`cronFingerprint`), so a machine on another clock differs whatever its file
  // holds: that is said of its clock, and no copy of the file settles it. One on the same clock differs by its file.
  const zones = [...new Set(d.same.map((h) => h.tz))];
  const clock = zones.length === 1 && typeof zones[0] === "string" && zones[0] !== "" ? zones[0] : null;
  const byClock = clock === null ? [] : d.differ.filter((h) => h.tz !== clock);
  const byFile = d.differ.filter((h) => !byClock.includes(h));
  const fileSays = byFile.length === 0 ? null : `${listed(byFile.map((h) => `${h.name}'s`))} triggers file${byFile.length === 1 ? " has" : "s have"} ${counts(byFile)}; ${listed(d.same.map((h) => `${h.name}'s`))} ${d.same.length === 1 ? "has" : "have"} ${counts(d.same)}.`;
  const clockSays = byClock.length === 0 ? null : `${listed(byClock.map((h) => h.name))} ${byClock.length === 1 ? "reads" : "read"} it on another clock, ${listed([...new Set(byClock.map(zoneText))])}, where ${listed(d.same.map((h) => h.name))} ${d.same.length === 1 ? "reads" : "read"} ${clock}, and the machines compare the clock too.`;
  const body = `${[fileSays, clockSays].filter((x) => x !== null).join(" ")} Those installed before keep firing.`;
  const rows = [...d.same, ...d.differ].map((h, i) => {
    const file = byFile.includes(h), late = byClock.includes(h);
    return html`<tr><td>${file || late ? html`<b>${h.name}</b>` : h.name}</td><td>${file ? html`${ui.badge("attention", "differs")} ` : null}${i > 0 && !file && !late ? "the same" : cronCountText(h)}</td><td>${late ? html`${ui.badge("attention", "differs")} ` : null}${zoneText(h)}</td></tr>`;
  });
  return wfCard({
    title: AUTOMATION_WORDS.heldTitle,
    help: AUTOMATION_WORDS.heldHelp,
    body: html`${ui.banner({ status: "attention", sm: true, title: AUTOMATION_WORDS.heldBanner, body })}<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Machine</th><th scope="col">Triggers file</th><th scope="col">Clock</th></tr></thead><tbody>${rows}</tbody></table></div>${copyActs(view)}${putBackActs(view)}`,
  });
}

/**
 * `p-wa1-unserved`: the other ways a schedule does not fire (the card's three): the machines read the file on other clocks, no
 * live machine serves it, or another machine does. Each only where the page read it; nothing where none of them holds.
 */
export function automationUnserved(view) {
  const t = automationOf(view);
  if (t === null || t.type !== "cron" || t.off === true) return null;
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  const tiles = [];
  const hosts = scheduleHosts(view);
  const zones = [...new Set(hosts.map((h) => h.tz).filter((z) => typeof z === "string" && z !== ""))];
  if (zones.length > 1) {
    const byZone = new Map();
    for (const h of hosts) byZone.set(h.tz, [...(byZone.get(h.tz) ?? []), h.name]);
    const ranked = [...byZone.entries()].sort((a, b) => b[1].length - a[1].length);
    const odd = ranked.slice(1).flatMap(([, names]) => names);
    const pattern = t.pattern ?? "its pattern";
    tiles.push(tile("Another time zone", html`${listed(odd)}'s clock reads ${listed(ranked.slice(1).map(([z]) => z))}, the others ${ranked[0][0]}, so ${code(pattern)} is two times. Set the zone on the machine, then restart its worker.`, ui.mark("fix"), html`<div class="tk__acts">${odd.slice(0, 2).map((name) => ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${name}`, href: hrefOf("host", { name }) }))}</div>`));
  }
  const installed = Array.isArray(s.schedulers) && s.schedulers.some((sc) => sc?.key === t.id);
  const whole = Array.isArray(s.schedulers) && !schedulesShort(s) && s.schedulersUnread !== true;
  const folder = typeof t.folder === "string" ? shownPath(t.folder) : null;
  const zone = view?.data?.scheduleZone ?? null;
  if (!installed && whole && disagreement(view) === null) {
    const last = (view.data?.triggerDetail?.lastRuns ?? []).find((r) => typeof r?.host === "string") ?? null;
    const at = last === null ? null : Date.parse(last.endedAt ?? last.startedAt ?? "");
    tiles.push(tile("No machine serves it", html`${folder === null ? "It " : html`Its folder, ${folder}, `}is on no machine that is up. It never fires until one ${folder === null ? "that serves it" : "with the folder"} starts.${last === null ? "" : html` ${last.host} had it last${Number.isFinite(at) ? html`, ${exactTimeHtml(at)}` : null}.`}`, ui.mark("fix"), last === null ? null : html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${last.host}`, href: hrefOf("host", { name: last.host }) })}</div>`));
  }
  const elsewhere = view.data?.triggerFireCheck?.why === "elsewhere";
  if (installed && elsewhere) {
    const names = Array.isArray(zone?.hosts) ? zone.hosts : [];
    tiles.push(tile("Another machine serves it", html`${folder === null ? "It" : html`Its folder, ${folder},`} is on ${names.length > 0 ? listed(names) : "another machine"}, so it runs there. Fire now asks ${names.length > 0 ? listed(names.map((n) => `${n}'s`)) : "that machine's"} worker.`, ui.mark(), html`<div class="tk__acts"><a class="link" href="${hrefOf("trigger-history", { index: view.query.index })}">Its History</a></div>`));
  }
  if (tiles.length === 0) return null;
  return wfCard({ title: AUTOMATION_WORDS.unservedTitle, body: html`<div class="stts">${tiles}</div>` });
}

// ---- the Tasks tab ------------------------------------------------------------------------------------------------------------

/** What the Tasks tab shows: `open` (the five lanes, Done folded) or `all`, and as lanes or a list. */
/** What its Tasks tab shows: the open ones, all, or those its follow-ups handed to a person (the Overview's Came to you, #1462). */
export const AUTOMATION_TASKS_SHOW = Object.freeze(["open", "all", "came"]);
export const AUTOMATION_TASKS_AS = Object.freeze(["lanes", "list"]);

/** The Tasks tab's address with `over` put over its query. */
function tasksTabHref(view, over = {}) {
  const q = view?.query ?? {};
  const show = Object.hasOwn(over, "show") ? over.show : q.show ?? null;
  const as = Object.hasOwn(over, "as") ? over.as : q.as ?? null;
  return automationTabHref(view, "trigger-tasks", { ...(show === "all" || show === "came" ? { show } : {}), ...(as === "list" ? { as } : {}) });
}

/** Its tools: Show (Open, All) and As (Lanes, List), each a link. */
export function automationTasksTools(view) {
  const q = view?.query ?? {};
  const show = ui.seg([{ label: "Open", href: tasksTabHref(view, { show: null }), on: q.show !== "all" }, { label: "All", href: tasksTabHref(view, { show: "all" }), on: q.show === "all" }], { label: "Show" });
  const as = ui.seg([{ label: "Lanes", href: tasksTabHref(view, { as: null }), on: q.as !== "list" }, { label: "List", href: tasksTabHref(view, { as: "list" }), on: q.as === "list" }], { label: "As" });
  return html`<div class="wf-tools"><div class="wf-tools__f">${show}${as}</div></div>`;
}

/**
 * `p-wa1-tasks`: its tasks by lane, Needs you first (#1462): the Tasks board's lanes and cards, keeping those this automation
 * worked on (`automationCardKeep`). A task opens on its own page; nothing else of the board is drawn here.
 */
export function automationTasks(view) {
  const t = automationOf(view);
  if (t === null) return noRowCard(view);
  const s = view?.data?.snapshot ?? null;
  if (s === null) return html`<div class="wf-card"><p class="wf-sys__l">${snapshotMissingText(view)}</p></div>`;
  const mine = automationCardKeep(view, t);
  const q = view.query ?? {};
  // Came to you (#1462): the tasks its follow-ups handed to a person, as they stand now, Done among them.
  const came = q.show === "came";
  const keep = came ? (card) => mine(card) && card?.followUp?.word === "stopped" : mine;
  const query = { view: q.as === "list" ? "list" : null, all: q.show === "all" || came ? "done" : null, keep };
  const board = boardOf(s, { ...query, now: view.now });
  if (board !== null && board.total === 0 && board.read === "whole") return wfCard({ title: AUTOMATION_WORDS.tasksTitle, body: tile(came ? AUTOMATION_WORDS.cameNone : AUTOMATION_WORDS.tasksNone, came ? AUTOMATION_WORDS.cameNoneText : AUTOMATION_WORDS.tasksNoneText) });
  const boardHref = (over) => {
    if (typeof over.open === "string") return hrefOf("task", { item: over.open });
    if (Object.hasOwn(over, "all")) return tasksTabHref(view, { show: over.all === null ? null : "all" });
    return tasksTabHref(view);
  };
  const drawn = tasksBoard({ ...view, query, boardHref, besides: false, grid: true, gridLabel: AUTOMATION_WORDS.tasksTitle });
  return came ? html`<p class="wf-sys__l">${AUTOMATION_WORDS.cameSay}</p>${drawn}` : drawn;
}

// ---- the Merging tab ----------------------------------------------------------------------------------------------------------

const grantOf = (view) => { const t = automationOf(view); return t?.mergeGrant && typeof t.mergeGrant === "object" ? t.mergeGrant : null; };
const mayGrant = (view) => operatorOf(view) && mayPress(view);

/**
 * Doctor's word on each worker's merge identity, by its named checks (`merge.identity`, `merge.identity-none`, issue #1359):
 * `{ host, state, label }`, `state` `set`, `none`, `refused`, or null where its published run says neither (a doctor of an
 * earlier release). Null where doctor's results were not read.
 */
function identityRows(view) {
  const doctor = view?.data?.snapshot?.doctor;
  if (!Array.isArray(doctor?.hosts)) return null;
  return doctor.hosts.filter((h) => typeof h?.name === "string").map((h) => {
    const checks = Array.isArray(h.checks) ? h.checks : [];
    const set = checks.find((c) => c?.id === "merge.identity") ?? null;
    const none = checks.find((c) => c?.id === "merge.identity-none") ?? null;
    const state = set !== null ? (set.level === "ok" ? "set" : "refused") : none !== null ? "none" : null;
    return { host: h.name, state, label: (set ?? none)?.label ?? null };
  });
}

/** What the table says of a worker whose last doctor run said nothing of it. */
const IDENTITY_UNSAID = "not in its last doctor run";

/**
 * Doctor's merge identity per worker, as a table: a mark, the machine, what doctor says (the card's, beside Turn shadow off). For a
 * GitHub grant alone: the named lines are the GitHub identity's, and a Forgejo grant's token has none.
 */
function identityTable(view) {
  const rows = identityRows(view);
  if (rows === null) return html`<p class="wf-sys__l">Doctor's results could not be read, so whether each worker has a merge identity is not known.</p>`;
  if (rows.length === 0) return html`<p class="wf-sys__l">No worker has published a doctor run yet, so whether each has a merge identity is not known.</p>`;
  // A check that passed is published by its id and level alone (`INT-DOCTOR-RESULTS-KEY`), so a set identity is said by its id;
  // a refused one carries doctor's own words.
  const said = (r) => (r.state === "none" ? html`none. Its runs are left as ${span("merge-identity-missing")}` : r.state === "set" ? "merge identity set" : r.state === "refused" ? r.label ?? "refused: the worker refuses to start" : IDENTITY_UNSAID);
  return html`<h3 class="wf-h4">${AUTOMATION_WORDS.identityTitle}</h3><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Machine</th><th scope="col">Doctor says</th></tr></thead><tbody>${rows.map((r) => html`<tr><td>${r.state === "set" ? ui.mark("ready") : r.state === null ? ui.mark() : ui.mark("fix")}</td><td>${r.host}</td><td>${said(r)}</td></tr>`)}</tbody></table></div>`;
}

/**
 * `p-wa1-grant`: its merge grant (`REQ-DELEGATED-MERGE`): its mode, what it covers, its paths and limits, what it merges with and
 * its second agent's review, then Turn shadow off (a danger preview, a person's) or Back to shadow, and Change the grant on the
 * Edit tab. An agent token reads the mode and the counts, and sets nothing. With no grant, what that means and where one is set.
 */
export function automationGrant(view) {
  const t = automationOf(view);
  if (t === null) return noRowCard(view);
  const g = grantOf(view);
  const head = { title: AUTOMATION_WORDS.grantTitle, help: AUTOMATION_WORDS.grantHelp };
  const change = mayGrant(view) ? ui.btn({ kind: ["sm"], icon: "edit", label: "Change the grant", href: `${automationTabHref(view, "trigger-edit")}#p-wae-it` }) : null;
  if (g === null && opensNoPullRequest(t)) return wfCard({ ...head, body: tile(AUTOMATION_WORDS.grantNone, `${t.type === "after_merge" ? "It opens no pull request" : `${AUTOMATION_WORDS.mergeNotHere[0].toUpperCase()}${AUTOMATION_WORDS.mergeNotHere.slice(1)}`}: a merge grant covers the pull requests a job on a repository opens.`) });
  if (g === null) {
    return wfCard({ ...head, body: html`${tile(AUTOMATION_WORDS.grantNone, `${operatorOf(view) ? "You merge" : "A person merges"} each pull request it opens, on the forge. A grant lets the worker merge them under conditions it checks itself; a person writes one in its fields (run.mergeGrant), in shadow first.`)}${change === null ? null : html`<div class="tk__acts">${change}</div>`}` });
  }
  const mode = grantBadge(grantNow(g, { kind: t.forge ?? t.runKind, record: view.data?.mergeRecord ?? null }));
  if (agentOf(view)) return wfCard({ ...head, body: props([["Mode", mode], ["Covers", Array.isArray(g.from) ? g.from.join(", ") : "not in an agent's read"]]) });
  // Issue #1315: shadow is turned off a class at a time, in the classes' own table; here the whole grant goes back at once.
  const press = mayGrant(view) && g.mode === "merge"
    ? ui.actForm({ action: "merge-grant-shadow", hidden: [["index", view.query.index, "int"], ["pageDigest", view.data.triggerGets.pageDigest]], label: "Back to shadow", kind: ["sm"] })
    : null;
  // Issue #1319: the switch for a change that spans repositories. A schedule's run has no issue, so no change of its own to be a part of.
  const parts = mayGrant(view) && t.type !== "cron"
    ? ui.actForm({ action: "trigger-run-set", hidden: [["index", view.query.index, "int"], ["pageDigest", view.data.triggerGets.pageDigest], ["key", "mergeGrant"], ["together", g.together === true ? "false" : "true", "json"]], label: g.together === true ? "Let each part merge by itself" : "Merge its parts together", kind: ["sm", "ghost"] })
    : null;
  const covers = (Array.isArray(g.from) ? g.from : []).map((k) => (k === "cron" ? "runs its schedule starts" : k === "label" ? "runs its label starts" : k === "issue" ? "runs an issue starts" : `${k} runs`));
  return wfCard({
    ...head,
    body: html`${props([
      ["Mode", mode],
      ["Covers", covers.length > 0 ? listed(covers) : "not said"],
      ["Paths", html`${(g.paths ?? []).map((p, i) => html`${i > 0 ? " " : null}${span(p)}`)}`],
      ["At most", `${plural(g.maxFiles, "file")} and ${plural(g.maxLines, "line")}`],
      ["Manifests and lockfiles", g.allowManifests ? "allowed by this grant" : "never: on the floor"],
      ["Across repositories", togetherText(g)],
      ["Merges with", g.method ? `the method ${g.method}` : "the repository's default"],
      ["Waits for checks", `up to ${plural(g.checksWaitMinutes, "minute")}`],
      ["A second agent's review", g.review ? html`the skill ${g.review.flow}, read only${onPool(g.review)}${g.review.maxCostUsd ? `, up to $${g.review.maxCostUsd}` : ""}` : "none in this grant"],
    ])}${press === null && parts === null && change === null ? null : html`<div class="tk__acts">${press}${parts}${change}</div>`}<p class="wf-sys__l">${AUTOMATION_WORDS.grantFoot}</p>${operatorOf(view) && g.mode !== "merge" && (t.forge ?? t.runKind) === "github" ? identityTable(view) : null}`,
  });
}

/** What the gate did with a pull request, in a cell: waits, would merge, merged, or left with its reason's word. */
function gateCell(d, note = null) {
  if (d.outcome === "waiting" && d.facts?.set !== undefined) return "waits for its other parts";
  if (d.outcome === "waiting" && d.facts?.main !== undefined) return "waits for main";
  if (d.outcome === "waiting") return d.facts?.checks === "pending" ? "waits for checks" : "waits";
  if (d.outcome === "would-merge") return "would merge";
  if (d.outcome === "merged") return "merged it";
  return html`left: ${span(d.reason ?? "unknown")}${typeof note === "string" ? html`, "${note}"` : null}`;
}

/** The class a change had, where its grant or the deployment sorts them: `normal` for one from before there were classes. */
const classCell = (d) => d.facts?.files?.class ?? (d.facts?.files === undefined ? "" : "normal");

/** What a person did, against it: merged it, closed it, or nothing yet. */
function personCell(d, viewer) {
  const p = d.agreement?.person;
  const who = viewer ? "a person " : "";
  if (d.outcome === "waiting" || d.outcome === "merged") return null;
  if (p === "merged") return `${who}merged it${d.outcome === "would-merge" ? ": agreed" : ""}`;
  if (p === "closed") return `${who}closed it${d.outcome === "left" ? ": agreed" : ""}`;
  if (p === "moved") return "merged at another head";
  return "not merged yet";
}

/** `p-wa1-decisions`: the gate's decisions on its runs, with how often a person agreed: four numbers and the newest rows. */
export function automationDecisions(view) {
  if (grantOf(view) === null) return null;
  const journal = view.data?.mergeGateJournal;
  const title = AUTOMATION_WORDS.decisionsTitle;
  // The journal is read for the grant the snapshot names: with no snapshot it was not read, which is not that none went through.
  if ((journal === undefined || journal === null) && (view.data?.snapshot ?? null) === null) return wfCard({ title, body: html`<p class="wf-sys__l">${AUTOMATION_WORDS.decisionsUnread}</p>` });
  if (journal === undefined || journal === null) return wfCard({ title, body: html`<p class="wf-sys__l">No run of it has been through the gate yet.</p>` });
  if (journal.unread) return wfCard({ title, body: html`<p class="wf-sys__l">${AUTOMATION_WORDS.decisionsUnread}</p>` });
  const c = journal.counts;
  const decided = c.agreed + c.disagreed;
  if (c.wouldMerge + (c.merged ?? 0) + c.left + c.waiting === 0) return wfCard({ title, body: html`<p class="wf-sys__l">No run of it has been through the gate yet.</p>` });
  const viewer = !operatorOf(view);
  const stat = (label, n, small, tone = null) => html`<div class="${`wf-stat${tone === null ? "" : ` tone-${tone}`}`}"><span>${label}</span><b>${count(n)}</b><small>${small}</small></div>`;
  const stats = html`<div class="wf-stats">${(c.merged ?? 0) > 0 ? stat("Merged", c.merged, "by the worker") : stat("Would merge", c.wouldMerge, grantOf(view).mode === "merge" ? "at the time" : "in shadow")}${stat(viewer ? "A person agreed" : "You agreed", c.agreed, `of the ${count(decided)} ${viewer ? "a person" : "you"} decided`, "ok")}${stat(viewer ? "Left to a person" : "Left to you", c.left, "with the reason named")}${stat("Waiting", c.waiting, "for its checks")}</div>`;
  // An agent token reads the counts; its copy keeps no reason and no person's verdict, so no row would say what the gate did.
  const rows = (agentOf(view) ? [] : journal.decisions ?? []).slice(0, 10).map((d) => {
    const pr = Number.isSafeInteger(d.pullRequest) ? d.pullRequest : Number.isSafeInteger(d.pullRequest?.number) ? d.pullRequest.number : null;
    const run = typeof d.runId === "string" ? html`<a class="link" href="${hrefOf("run", { id: d.runId })}">${pr === null ? d.runId : `#${pr}`}</a>` : pr === null ? "-" : `#${pr}`;
    return html`<tr><td>${run}</td><td>${classCell(d)}</td><td>${gateCell(d, viewer ? null : view.data?.mergeNotes?.[d.runId])}</td><td>${personCell(d, viewer)}</td><td>${countsCell(d, view.data?.mergeRecord)}</td></tr>`;
  });
  return wfCard({ title, body: html`${stats}${rows.length === 0 ? null : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Pull request</th><th scope="col">Class</th><th scope="col">The gate</th><th scope="col">${viewer ? "A person" : "You"}</th><th scope="col">Counts</th></tr></thead><tbody>${rows}</tbody></table></div><p class="wf-sys__l">${AUTOMATION_WORDS.decisionsFoot}</p>`}` });
}

/**
 * `p-wa1-stop`: Stop all merging (#1228), on every automation's Merging tab: an operator or an agent token may stop it; while it
 * holds, the banner names who stopped it and when, and Resume merging is a person's. A stop Valkey did not answer is not known.
 */
export function automationStop(view) {
  if (automationOf(view) === null) return null;
  const s = view.data?.mergeGateStop;
  if (s === undefined || s === null) return null;
  if (s.unreadable) return wfCard({ title: AUTOMATION_WORDS.stopTitle, body: tile("Not known", AUTOMATION_WORDS.stopUnread, ui.mark("fix")) });
  if (s.row) {
    const banner = ui.banner({ status: "attention", sm: true, icon: "pause", title: AUTOMATION_WORDS.stoppedTitle, body: html`Stopped${typeof s.row.by === "string" && s.row.by !== "" ? ` by ${s.row.by}` : null}${Number.isFinite(s.row.at) ? html` at ${exactTimeHtml(s.row.at)}` : null}. The gate merges nothing and asks for no review until a person resumes it.` });
    const resume = changesOffered(view) && operatorOf(view) ? html`<div class="tk__acts">${ui.actForm({ action: "merge-gate-resume", hidden: [], label: "Resume merging", kind: ["sm", "primary"], icon: "play" })}</div>` : null;
    return wfCard({ title: AUTOMATION_WORDS.stopTitle, body: html`${banner}${resume}<p class="wf-sys__l">${AUTOMATION_WORDS.stopWho}</p>` });
  }
  return wfCard({ title: AUTOMATION_WORDS.stopTitle, body: html`<p class="wf-say"><span>${AUTOMATION_WORDS.stopSay}</span></p>${changesOffered(view) ? html`<div class="tk__acts">${ui.actForm({ action: "merge-gate-stop", hidden: [], label: "Stop all merging", kind: ["sm", "danger"], icon: "pause" })}</div>` : null}${agentOf(view) ? html`<p class="wf-sys__l">${AUTOMATION_WORDS.stopWho}</p>` : null}` });
}

/** The branch rules the gate stands on, each with its word from the newest decision that read the branch. */
const BRANCH_RULES = Object.freeze([
  ["A merge identity", "a second App, or a second account, that no job holds", null],
  ["One approving review", "which only that identity gives", "no-review"],
  ["Old approvals dropped on a push", "so it approves what it read", "stale-kept"],
  ["The checks its default branch names", "all required", "no-checks"],
  ["No code owner's review asked for", "the identity is no code owner, so a branch that asks for one is not ready", "code-owners"],
]);

/**
 * `p-wa1-branch`: what merging stands on, folded: the branch rules, judged by the newest decision whose gate read the branch
 * (`facts.branch`). A branch one rule short is not ready, and every pull request is left to a person (`branch-not-ready`).
 */
export function automationBranch(view) {
  const t = automationOf(view);
  if (grantOf(view) === null || agentOf(view)) return null;
  const decisions = view.data?.mergeGateJournal?.decisions ?? [];
  // Issue #1571: `last-push` is of one pull request, whose head the merge identity pushed: the branch itself is ready.
  const word = decisions.map((d) => (d?.facts?.branch === "last-push" ? "ready" : d?.facts?.branch)).find((w) => typeof w === "string") ?? null;
  const repo = typeof t.repository === "string" ? t.repository : null;
  const where = repo === null ? "Its default branch" : `${repo}'s default branch`;
  const head = { title: AUTOMATION_WORDS.branchTitle, help: AUTOMATION_WORDS.branchHelp };
  if (word !== null && word !== "ready" && word !== "unknown") {
    const said = MERGE_GATE_FACT_WORDS.branch[word] ?? MERGE_GATE_REASON_WORDS["branch-not-ready"];
    return wfCard({ ...head, body: tile(`${where} is not ready`, html`${said}. Every pull request is left as ${span("branch-not-ready")}, whatever it touches. Change the branch's rules on the forge, or merge yourself.`, ui.mark("fix")) });
  }
  const mark = (rule) => (word === "ready" ? ui.mark("ready") : ui.mark());
  const items = BRANCH_RULES.map(([b, small, rule]) => html`<li>${mark(rule)}<span><b>${b}</b><small>${small}</small></span></li>`);
  const lead = word === "ready" ? html`${ui.mark("ready")} ${where} is ready for it` : `${where}: read before every merge`;
  return wfCard({ ...head, body: foldHtml(lead, html`<ul class="wf-next">${items}</ul>${word === null ? html`<p class="wf-sys__l">No decision has read the branch yet, so whether it is ready is not said here.</p>` : null}`, { sub: plural(BRANCH_RULES.length, "rule") }) });
}

/** `p-wa1-floor`: the files no grant merges, folded. */
export function automationFloor(view) {
  const g = grantOf(view);
  if (g === null) return null;
  // The gate's own lines (`MERGE_FLOOR_LINES`), each its kind before the colon and its files after, with the card's icons.
  const icons = ["shield", "git", "layers"];
  const lines = MERGE_FLOOR_LINES.map((line, i) => {
    const at = line.indexOf(": ");
    return { icon: icons[i] ?? "shield", b: at < 0 ? line : line.slice(0, at), small: at < 0 ? "git counts no lines for them" : line.slice(at + 2) };
  });
  if (!g.allowManifests) lines.push({ icon: "box", b: "Manifests and lockfiles", small: "package.json, package-lock.json and their kind, unless the grant allows them" });
  // Issue #1315: the deployment's own part, which every grant and every proposed change to a protected file reads.
  const own = view.data?.mergeFloor;
  const ours = agentOf(view) ? null : html`${props([["This deployment's", Array.isArray(own) ? ownFloor(own) : "not known now"]])}`;
  return wfCard({ title: AUTOMATION_WORDS.floorTitle, help: AUTOMATION_WORDS.floorHelp, body: html`${foldHtml("The floor", html`<ul class="wf-next">${lines.map((l) => html`<li>${ui.icon(l.icon, { size: "sm" })}<span><b>${l.b}</b><small>${l.small}</small></span></li>`)}</ul>`, { sub: plural(lines.length, "kind of file", "kinds of file") })}${ours}${mayGrant(view) ? floorForm() : null}<p class="wf-sys__l">${AUTOMATION_WORDS.floorOwnFoot}</p>` });
}

/** The Merging tab's parts of issue #1315 (automation-merging.mjs), each null without a grant; an agent's copy names no path, so it has none of them. */
const mergingOf = (view) => {
  const g = grantOf(view);
  if (g === null || agentOf(view) || !Array.isArray(g.paths)) return null;
  const t = automationOf(view);
  return { grant: g, kind: t.forge ?? t.runKind, record: view.data?.mergeRecord ?? null, decisions: view.data?.mergeGateJournal?.decisions ?? [], press: mayGrant(view) ? { index: view.query.index, pageDigest: view.data.triggerGets.pageDigest } : null };
};
const part = (draw) => (view) => { const m = mergingOf(view); return m === null ? null : draw(m); };
export const automationClasses = part(classesCard);
export const automationReviewer = part(reviewCard);
export const automationMergingStates = part(statesCard);
/** `p-wmg-who`: who may switch what, also for an agent, whom it tells what it may do itself. */
export const automationWho = (view) => (grantOf(view) === null ? null : whoCard({ kept: view.data?.mergeShadowKept === true }));
