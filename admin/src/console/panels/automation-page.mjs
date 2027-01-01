/**
 * One automation, what its pages share (issue #1359): its row, its head with what it does in a sentence and its switch, its Tasks tab
 * (`p-wa1-tasks`, the board's lanes with its tasks alone), and the parts its first page (automation-calm.mjs, issue #1710) opens behind its
 * lines: its chain with every count (#1310), what applies to its jobs (#1325) in the order the worker checks them, every number of what it
 * delivered (#1308), what its jobs hold (#1311), and why a schedule does not fire. Its Merging tab is merging-calm.mjs, its Edit tab
 * automation-edit.mjs and its History history-calm.mjs.
 *
 * NOTHING HERE DECIDES: every fact is a read the page's load made (the trigger's row, its runs, the requests that wait, the
 * bounds the worker's own functions judge, the gate's journal and stop, doctor's results), and a read that did not answer is
 * said as not known, never as none. A viewer reads every field and number with no button; an agent token reads ids, counts
 * and closed words, may stop all merging, and cannot set a grant or resume merging.
 */
import { outcomeCardBody } from "./outcome-parts.mjs";
import { NOT_KNOWN, atListText, facts, listText, paidText } from "./spend-parts.mjs";
import { followUpTriesText } from "../../follow-up-words.mjs";
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { chainBuildOf } from "../../chain-view.mjs";
import { automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { APPLIES_GROUPS, APPLIES_ON_WORDS, APPLIES_STATE_WORDS } from "../../applies-view.mjs";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { recordMatchesTrigger } from "../../trigger-match.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { listed } from "../../words.mjs";
import { countedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { hrefOf } from "../addresses.mjs";
import { heldInShort } from "../credential-words.mjs";
import { jobsHold, machinesInPart, nobodyRuns } from "../held-by-jobs.mjs";
import { poolTitleOf } from "../pool-mix.mjs";
import { rowPoolTitle } from "../pool-named.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { editLineIds } from "./automation-edit-calm.mjs";
import { grantNow } from "./automation-merging.mjs";
import { boardOf } from "../task-board.mjs";
import { canAct, changesOffered, count, exactTimeHtml, plural, runCost, runLink, schedulesShort, shownPath, snapshotMissingText } from "./common.mjs";
import { ELSEWHERE_WORDS, copyActs, putBackActs } from "./elsewhere-parts.mjs";
import { ruleSentence } from "./automation.mjs";
import { fileTrouble } from "./config.mjs";
import { mainAutomationCard } from "./main-check.mjs";
import { needsItemsOf, needsOf, projectSlot, projectsByJob } from "./overview.mjs";
import { triggerStepsParts } from "./skills.mjs";
import { tasksBoard } from "./tasks.mjs";
import { wfCard } from "./frame.mjs";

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
  holdLast: "What its last run held",
  holdNote: "What a job would hold if it started now. What its jobs get is under History.",
  holdTile: "What its agent guarantees",
  holdText: "Shows here with #1320.",
  offTitle: "Turned off",
  heldHelp: Object.freeze({ what: "Held by a disagreement", body: "A schedule belongs to every machine at once, so pi-dispatch installs none while two machines read different files or different time zones. It names the machine that differs and never picks a file itself.", docs: "docs/multi-host.md#2-divergent-triggers-files-freeze-cron-rather-than-fighting-over-it" }),
  heldBanner: "No schedule is added, changed or removed",
  decisionsUnread: "Valkey could not be read, so the gate's decisions are not known. The next refresh tries again.",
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

const list = (v) => (Array.isArray(v) ? v : []);
const operatorOf = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
const code = (text) => html`<code class="wf-mono">${text}</code>`;
const span = (text) => html`<span class="code">${text}</span>`;
export { wfCard };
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

/** The line under its name: its sentence, where it has run, and `now`, what its quiet hours do now. */
export function automationDescription(view, now = null) {
  const t = automationOf(view);
  if (t === null) return null;
  const projects = agentOf(view) ? [] : ranIn(view);
  const s = view?.data?.snapshot ?? null;
  const tags = projects.map((p, i) => { const slot = projectSlot(p, s); return html`${i > 0 ? " " : null}<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}" title="It has run in ${p}">${p}</span>`; });
  return html`${projects.length === 0 ? null : html`${tags} `}${automationSentence(t, view?.data?.scheduleZone?.zone ?? null)}${now === null ? null : html` ${now}`}`;
}

/** Whether a person may press its switch here: an operator, on a console that takes changes, over the entry the page drew. */
export const mayPress = (view) => changesOffered(view) && Number.isSafeInteger(view?.query?.index) && typeof view?.data?.triggerGets?.pageDigest === "string";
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
  const edit = canAct(view) && changesOffered(view) && !["trigger-edit", "trigger-merging"].includes(view.page) ? ui.btn({ kind: ["sm"], icon: "edit", label: "Edit", href: hrefOf("trigger-edit", { index: view.query.index, ...because }) }) : null;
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
 * reads Home makes for its own rows): judged over a viewer's view.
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
  return { title: AUTOMATION_WORDS.mainTitle, help: AUTOMATION_WORDS.mainHelp, body: html`<ol class="chs">${boxes}</ol>${checks ? null : insideBuild(view, "Test")}` };
}

/**
 * Its chain in full, behind Its steps: Plan, Build, Checks, Review, Repair, Land (#1310), each as this automation's fields set it, one that is not
 * set dashed with the field that would set it. On a schedule in a folder, the four that need a repository say so and name no
 * field. Under each box its counts over 30 days (`chainUnder`, issue #1310): how many passed it, how many went to a person there and
 * what was paid. Review is its merge grant's second agent or its own (`run.review`), counted from the verdicts on the work records.
 */
export function chainBody(view, t) {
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
  const stopped = grant === null ? null : view.data?.mergeGateStop?.unreadable ? "for now: whether all merging is stopped could not be read" : view.data?.mergeGateStop?.row ? "since all merging is stopped" : null;
  const land = stopped !== null
    ? box({ icon: "pr", name: "Land", small: `${you === "you" ? "you merge" : "a person merges"} ${stopped}`, under: chainUnder(view, t, "land") })
    : ["merges", "unknown"].includes(lands.state)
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
  return { title: AUTOMATION_WORDS.chainTitle, help: AUTOMATION_WORDS.chainHelp, body: html`<p class="wf-sys__l">Last 30 days.</p><ol class="chs">${boxes}</ol>${insideBuild(view)}` };
}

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
  // Issue #1359: a one-shot's Arm again on History (`p-wahc-line`); its limits, its runs and what its jobs get each a part of the
  // Edit tab, each its line there (issue #1710), opened where the address names it.
  once: ["trigger-history", "p-wahc-line"],
  ...Object.fromEntries(Object.entries({ "one-run": "paid", image: "venue", venue: "venue", secrets: "keys", waits: "waits", locks: "locks", gates: "raise", questions: "ask", labels: "machine", "private-endpoints": "devices", egress: "reach", target: "target", allowed: "draws" }).map(([key, line]) => [key, ["trigger-edit", `wae-${line}`]])),
});
export function setInHtml(view, setIn, key = null, { label = null } = {}) {
  // Issue #1710: with a `label` it is the one button of a line, and what has no form of its own has none.
  const setLink = (href) => (label === null ? html`<a class="link" href="${href}">${setIn.label}</a>` : ui.btn({ label, href, kind: ["sm"] }));
  if (!setIn || typeof setIn.label !== "string") return null;
  if (!operatorOf(view) || setIn.page === null || setIn.page === undefined) return setIn.label;
  if (setIn.page === "trigger") {
    const to = Object.hasOwn(RULE_FORMS, key) ? RULE_FORMS[key] : ["trigger-edit", "p-waec-top"];
    if (to === null) return label === null ? setIn.label : null;
    // A setting its kind cannot have has no line on Edit, so nothing leads there.
    if (to[0] === "trigger-edit" && to[1].startsWith("wae-") && !editLineIds(view).has(to[1])) return label === null ? setIn.label : null;
    const href = hrefOf(to[0], setIn.query ?? null);
    return href === null ? setIn.label : setLink(`${href}#${to[1]}`);
  }
  const href = hrefOf(setIn.page, setIn.query ?? null);
  return href === null ? setIn.label : setLink(`${href}${setIn.anchor ? `#${setIn.anchor}` : ""}`);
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

/** The first limit that would refuse or hold its next job, or null: what the page says on top. */
export function appliesFirst(view) {
  const a = view?.data?.applies;
  return a && a.off !== true && typeof a.first === "string" ? list(a.rows).find((r) => r.key === a.first) ?? null : null;
}

/**
 * What applies to its jobs (#1325), behind its line: `{ small, wrong, body }`. Every bound in the worker's order, in its groups, each with where it is
 * changed. While a row would hold or refuse a job, or could not be read, its group stands on top with that row marked, and the rest is one closed
 * fold, since it is checked again then. A merge grant acts after a run, so it is no row here.
 */
export function appliesBody(view) {
  const a = view?.data?.applies;
  const lead = (words) => html`<div class="wf-card__h"><p class="wf-sys__l">${words}</p>${ui.tip(AUTOMATION_WORDS.appliesHelp)}</div>`;
  if (a === null || a === undefined || !Array.isArray(a.rows)) return { small: "not known now", wrong: true, body: lead(AUTOMATION_WORDS.appliesUnread) };
  if (a.off === true) return { small: "it is switched off", wrong: false, body: lead(`${AUTOMATION_WORDS.appliesOff}: what it began goes on, and those jobs are judged by the worker that has them.`) };
  const rows = a.rows;
  const stop = typeof a.first === "string" ? rows.findIndex((r) => r.key === a.first) : -1;
  const unread = list(a.unread);
  const firstUnread = unread.length === 0 ? -1 : rows.findIndex((r) => unread.includes(r.key));
  const at = stop >= 0 ? stop : firstUnread;
  if (at < 0) {
    const depends = list(a.depends);
    const on = depends.length === 0 ? "" : `; ${count(depends.length)} ${depends.length === 1 ? "depends" : "depend"} on ${listed([...new Set(depends.flatMap((d) => d.on))].map((one) => APPLIES_ON_WORDS[one].short))}`;
    return { small: depends.length === 0 ? "nothing holds a job now" : "nothing read here holds a job now", wrong: false, body: html`${lead(`${depends.length === 0 ? AUTOMATION_WORDS.appliesClear : AUTOMATION_WORDS.appliesDepends}. ${plural(rows.length, "limit")} apply${on}.`)}${appliesTable(view, rows)}` };
  }
  const marked = rows[at];
  const others = rows.filter((r) => r.group !== marked.group);
  const opened = appliesTable(view, rows.filter((r) => r.group === marked.group), (row) => (row === marked ? { marked: true } : { after: rows.indexOf(row) > at }));
  const small = stop >= 0 ? `${marked.name} ${marked.state === "refuses" ? "would refuse" : marked.name.endsWith("s") ? "hold" : "holds"} a job` : `${plural(unread.length, "limit")} could not be read`;
  const rest = others.length === 0 ? null : foldHtml(`The other ${count(others.length)}`, stop >= 0 ? html`<p class="wf-sys__l">${AUTOMATION_WORDS.appliesAgain}</p>` : appliesTable(view, others), { sub: stop >= 0 ? AUTOMATION_WORDS.appliesNotReached : listed([...new Set(others.map((r) => (APPLIES_GROUPS[r.group] ?? r.group).toLowerCase()))]) });
  return { small, wrong: stop < 0 || marked.state === "refuses", body: html`${lead(html`${small.charAt(0).toUpperCase()}${small.slice(1)}${Number.isFinite(marked.until) && stop >= 0 ? html` until ${exactTimeHtml(marked.until)}` : null}.${Number.isFinite(a.at) ? html` As read at ${exactTimeHtml(a.at)}.` : null}`)}${opened}${rest}` };
}

/** Whether an automation's jobs open no pull request of their own: a schedule in a folder, a command a forge event starts, or a test of main. */
export const opensNoPullRequest = (t) => t.type === "after_merge" || t.runKind === "local" || (t.type === "cron" && typeof t.repository !== "string");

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
  return [["Paid, all its runs", `${paidText(got.row)}, ${plural(got.row.runs, "run")}${got.row.notPriced > 0 ? `, ${got.row.notPriced} not priced` : ""}`], plans === "" ? null : ["On plans, all its runs", plans === NOT_KNOWN ? plans : `${atListText(got.row)}, not paid`]];
}
/** Every number of what its runs of 30 days delivered, off the reader Outcomes draws, beside what they cost (issue #1308): behind In full. */
export function deliveredBody(view, t) {
  const more = deliveredSpend(view);
  // A run in a folder is on no forge, so nothing follows it: its spend alone, and why.
  if (opensNoPullRequest(t)) return html`${facts(more)}<p class="wf-sys__l">${t.type === "after_merge" ? AUTOMATION_WORDS.deliveredMain : AUTOMATION_WORDS.deliveredFolder}</p>`;
  const about = (n, one) => `Of the ${n} pull request${one === 1 ? "" : "s"} its runs worked on. What it paid is every run of these 30 days; what one merged cost is every run on it, of any automation.`;
  return html`${outcomeCardBody(view.data?.delivered, ["merged", "pass", "touch", "reverted", "none", "paid", "plans"], { about, more })}<p class="wf-sys__l"><a class="link" href="${hrefOf("outcomes", { days: "30", trigger: outcomeKeyOf(t) })}">The runs behind them</a></p>`;
}

/** What a job of it would hold now (issue #1311), and its newest run that says what it held, behind its line. */
export function holdBody(view, t) {
  const w = AUTOMATION_WORDS;
  const holds = jobsHold({ ...t, index: view.query.index }, view.data?.snapshot), unknown = `not known: ${nobodyRuns(view.data?.snapshot)}`;
  const last = list(view.data?.triggerDetail?.history).find((r) => countedCredentials(r?.credentials) !== null);
  const rows = [["Model", holds.model ?? unknown], ["Forge", holds.forge ?? unknown], ["Secrets", holds.secrets], ...(last ? [[w.holdLast, html`${heldInShort(countedCredentials(last.credentials))}, ${runLink(last.jobId)}`]] : [])];
  return { small: holds.model === null || holds.model === undefined ? "not known now" : holds.secrets, body: html`${facts(rows)}<p class="wf-sys__l">${w.holdNote} <a class="link" href="${hrefOf("settings-credentials")}">What jobs hold</a></p>${machinesInPart(view.data?.snapshot) ? html`<p class="wf-sys__l">Not every machine could be read, so another may give it something else.</p>` : null}` };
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
 * On a schedule's page, while the machines' triggers files differ: no schedule is added, changed or removed
 * (`reconcileGated`, worker/src/cron.mjs), the machine that differs is named, and Copy the triggers file settles it (issue #1359
 * row 11, `triggers-copy`): this console's file, previewed as the change on that machine's file and written there by its worker.
 * A machine on another clock is told what to set instead: no copy changes a clock. `{ line, help, acts, full }`, or null.
 */
export function schedulesHeld(view) {
  const t = automationOf(view);
  if (t === null || t.type !== "cron") return null;
  const d = disagreement(view);
  // Once the machines agree, a copy that settled it still has its way back: a machine whose file is a copy, its own kept.
  if (d === null) {
    const back = putBackActs(view);
    return back === null ? null : { line: { mark: ui.mark(), title: ELSEWHERE_WORDS.putBackTitle }, help: null, acts: back, full: null };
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
  return {
    line: { mark: ui.mark("fix"), title: AUTOMATION_WORDS.heldBanner, small: body },
    help: AUTOMATION_WORDS.heldHelp,
    acts: html`${copyActs(view)}${putBackActs(view)}`,
    full: html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Machine</th><th scope="col">Triggers file</th><th scope="col">Clock</th></tr></thead><tbody>${rows}</tbody></table></div>`,
  };
}

/**
 * The other ways a schedule does not fire, a line each (the card's three): the machines read the file on other clocks, no
 * live machine serves it, or another machine does. Each only where the page read it; nothing where none of them holds.
 */
export function unservedLines(view) {
  const t = automationOf(view);
  if (t === null || t.type !== "cron" || t.off === true) return [];
  const s = view?.data?.snapshot ?? null;
  if (s === null) return [];
  const lines = [];
  const line = (title, small, mark, act) => lines.push({ mark, title, small, act });
  const hosts = scheduleHosts(view);
  const zones = [...new Set(hosts.map((h) => h.tz).filter((z) => typeof z === "string" && z !== ""))];
  if (zones.length > 1) {
    const byZone = new Map();
    for (const h of hosts) byZone.set(h.tz, [...(byZone.get(h.tz) ?? []), h.name]);
    const ranked = [...byZone.entries()].sort((a, b) => b[1].length - a[1].length);
    const odd = ranked.slice(1).flatMap(([, names]) => names);
    const pattern = t.pattern ?? "its pattern";
    line("Another time zone", html`${listed(odd)}'s clock reads ${listed(ranked.slice(1).map(([z]) => z))}, the others ${ranked[0][0]}, so ${code(pattern)} is two times. Set the zone on the machine, then restart its worker.`, ui.mark("fix"), html`${odd.slice(0, 2).map((name) => ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${name}`, href: hrefOf("host", { name }) }))}`);
  }
  const installed = Array.isArray(s.schedulers) && s.schedulers.some((sc) => sc?.key === t.id);
  const whole = Array.isArray(s.schedulers) && !schedulesShort(s) && s.schedulersUnread !== true;
  const folder = typeof t.folder === "string" ? shownPath(t.folder) : null;
  const zone = view?.data?.scheduleZone ?? null;
  if (!installed && whole && disagreement(view) === null) {
    const last = (view.data?.triggerDetail?.lastRuns ?? []).find((r) => typeof r?.host === "string") ?? null;
    const at = last === null ? null : Date.parse(last.endedAt ?? last.startedAt ?? "");
    line("No machine serves it", html`${folder === null ? "It " : html`Its folder, ${folder}, `}is on no machine that is up. It never fires until one ${folder === null ? "that serves it" : "with the folder"} starts.${last === null ? "" : html` ${last.host} had it last${Number.isFinite(at) ? html`, ${exactTimeHtml(at)}` : null}.`}`, ui.mark("fix"), last === null ? null : ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${last.host}`, href: hrefOf("host", { name: last.host }) }));
  }
  const elsewhere = view.data?.triggerFireCheck?.why === "elsewhere";
  if (installed && elsewhere) {
    const names = Array.isArray(zone?.hosts) ? zone.hosts : [];
    line("Another machine serves it", html`${folder === null ? "It" : html`Its folder, ${folder},`} is on ${names.length > 0 ? listed(names) : "another machine"}, so it runs there. Fire now asks ${names.length > 0 ? listed(names.map((n) => `${n}'s`)) : "that machine's"} worker.`, ui.mark(), html`<a class="link" href="${hrefOf("trigger-history", { index: view.query.index })}">Its History</a>`);
  }
  return lines;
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

export const grantOf = (view) => { const t = automationOf(view); return t?.mergeGrant && typeof t.mergeGrant === "object" ? t.mergeGrant : null; };
export const mayGrant = (view) => operatorOf(view) && mayPress(view);
