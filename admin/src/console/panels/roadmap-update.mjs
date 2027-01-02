/**
 * The newest update of a project's roadmap, on a page of its own, as the WorkRoadmapRunCalm card draws it (issue #1720,
 * `/projects/<id>/roadmap/update`): what did it do? First what it asks of a person (`p-wruc-you`), then each change with its reason and result
 * (`p-wruc-did`), the checks worker code made (`p-wruc-ck`), what it read (`p-wruc-read`), and a line each for the rest (`p-wruc-rest`): every
 * check, the files an update reads and writes, and the roadmap in its other states. The Roadmap tab's Last update opens it.
 *
 * THE NEWEST UPDATE ALONE. pi-dispatch keeps no update's snapshot (`/job/roadmap.json`, written on the job's read-only mount)
 * or plan (`/outbox/roadmap.json`) after its job: the job's folder goes with it. What is kept is the store's (`INT-ROADMAP-STATE`):
 * the last outcome (`roadmap:<p>:last`), the log row a kept update wrote with each change and its outcome (`:log`, no reason
 * text), the proposal still waiting (`:proposal`, with the flow's reason for each request, and in advise mode the whole plan's
 * roadmap), the roadmap in force with the flow's one-line reasons, the last read's facts (`:items`), and the update's run record
 * (`roadmapUpdate`, its cost). So this page draws the newest update from them and says so; an older one is its run's page and
 * the tab's What changed. Nothing is made up where the store holds nothing: a reason not kept is not drawn.
 *
 * WHO SEES WHAT. A reason is the flow's words, model text: an operator's to read, never a viewer's, and never one a member of
 * the project's council flagged (the Roadmap tab's rule, #1242). References, lanes, outcomes, counts and the checks are
 * every role's. Forms (Update now, apply a proposal, keep the roadmap as it is) are an operator's on a console that takes
 * changes, the very actions the Roadmap tab draws, each with its own preview, Confirm and audit row.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { WORK_FORGE_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { cronRunOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { leftOut } from "@edgehero/pi-dispatch/goal-path";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { planProposalApply } from "@edgehero/pi-dispatch/roadmap-person";
import { ROADMAP_UPDATE_REASONS } from "@edgehero/pi-dispatch/run-history";
import { ROADMAP_CHANGE_OUTCOMES, ROADMAP_DEPENDS_MAX, ROADMAP_FORECAST_DAYS_MAX, ROADMAP_GOALS_MAX, ROADMAP_LANES, ROADMAP_MIN_GAP_MS, ROADMAP_MIRROR_OUTCOMES, ROADMAP_PLAN_KEYS, ROADMAP_PLAN_MAX_BYTES, ROADMAP_WHY_MAX } from "@edgehero/pi-dispatch/roadmap-plan";
import { DECISIONS_MAX, DECISION_CHOICES } from "@edgehero/pi-dispatch/roadmap-decisions";
import { councilFlagged } from "../../council-view.mjs";
import { clockHtml, durText, moneyHtml } from "./common.mjs";
import { projectSlot } from "./overview.mjs";
import { ROADMAP_LANE_LABELS, roadmapModel, updateCommand } from "./roadmap.mjs";
import { ROADMAP_PARTS, councilAt, councilLine, refHtml, roadmapHeadEnd, roadmapItemHref, whyWaits } from "./roadmap-tab.mjs";
import { itemMark } from "../needs-you.mjs";

const { card, say, note, fold, nextRow } = ROADMAP_PARTS;
const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The page's own words, exported for the ledger and the tests. */
export const ROADMAP_UPDATE_WORDS = Object.freeze({
  title: "What the last update did",
  you: "Needs you",
  youElse: "Needs a person",
  changesTitle: "What it changed",
  everyChange: "Every change",
  readTitle: "What it read",
  readWhole: "What it read, whole",
  judgeTitle: "Checked before it moved anything",
  everyCheck: "Every check",
  updateNow: "Update now",
  aloneTitle: "What it may change alone",
  issueTitle: "The issue it writes the plan in",
  runTitle: "Its run",
  statesTitle: "The roadmap in its other states",
  open: "Open the roadmap",
  none: "No update of this roadmap has run yet.",
  noneBody: "Its first update appears here once its automation runs it, or a person presses Update now.",
  running: "Its first update is running.",
  runningBody: "Its changes show here when its plan is judged.",
  noChange: "It changed nothing: the roadmap stood as the flow would keep it.",
  reasonsHidden: "The flow's reasons are shown to operators.",
  worker: "by pi-dispatch, not by a model",
  newestOnly: "pi-dispatch keeps no update's snapshot or plan after its job: this page draws the newest update from the roadmap's store.",
  logCut: "Its changes are older than the log rows this page reads, so they are not listed here.",
  snapshotFold: "What /job/roadmap.json holds",
  planFold: "What a plan may hold",
  outcomesFold: "What an update can record",
});
const W = ROADMAP_UPDATE_WORDS;

/**
 * The keys of the snapshot a roadmap flow reads, `/job/roadmap.json` (worker/src/roadmap-snapshot.mjs `buildRoadmapSnapshot`,
 * held to it key for key by `console-roadmap-update.test.mjs`), and of each item in it, in the snapshot's order.
 */
export const ROADMAP_SNAPSHOT_WORDS = Object.freeze([
  ["version", "1"],
  ["project", "the project's id"],
  ["roadmap", "the id of the roadmap in force, which the plan names as its basis; null for none yet"],
  ["mode", "off, advise, keep or drive"],
  ["goals", "the words a person wrote for the flow to steer by"],
  ["goal", "the project's goal, its name and its day, where it has one"],
  ["goalList", "every goal the items work for: its id, its name, its day, its days of slack and how many goals it helps"],
  ["decisionNotes", "the project's council's decision notes, once it keeps them (empty now)"],
  ["limits", "how many items Now holds, and how many moves one update may make"],
  ["alone", "what the flow may change alone"],
  ["last", "the last update's time and outcome"],
  ["waitsFor", "the items that wait for a person, and since when"],
  ["decisions", "the decisions the goal still waits for, by id, and what a person decided: the question, the answer and the day"],
  ["mirror", "the pinned issue the flow writes the roadmap to, so it writes the same one again"],
  ["cut", "whether the forge's read stopped short"],
  ["repos", "each repository and whether it was read"],
  ["items", "each open item in the roadmap's order"],
]);
export const ROADMAP_SNAPSHOT_ITEM_WORDS = Object.freeze([
  ["ref", "its reference"], ["kind", "an issue or a pull request"], ["lane", "its lane, or none yet"], ["position", "its place in its lane"],
  ["pinned", "the lane a person pinned it to"], ["goal", "the goal it is for, by its id"], ["draft", "a draft pull request"], ["updatedAt", "when it last changed"],
  ["blockedBy", "what blocks it, by the forge's links"], ["blocks", "what it blocks"], ["parent", "what it is a part of"],
  ["children", "its parts"], ["closes", "what a pull request closes"],
]);

/** What each key of a plan may hold, by the judge's own list (`ROADMAP_PLAN_KEYS`, every other key refused) and its bounds. */
export const ROADMAP_PLAN_WORDS = Object.freeze({
  version: "1",
  basis: "the id of the roadmap the flow read, from the snapshot; a basis that is not the roadmap in force when it is judged is refused (plan-stale)",
  lanes: "now, next, later and notPlanned, each a list of references in order (a notPlanned one with its reason); each an open item of the project, once",
  why: `the flow's reason for an item, one line of at most ${ROADMAP_WHY_MAX} characters`,
  forecast: `when an item starts and how many days it takes, 1 to ${ROADMAP_FORECAST_DAYS_MAX}`,
  dependsOn: `the items an item waits on, at most ${ROADMAP_DEPENDS_MAX}, never itself and closing no cycle with the forge's own links`,
  waitsFor: "whom an item on Now, Next or Later waits for, since a day, and why",
  goalsProposal: `new goals, at most ${ROADMAP_GOALS_MAX} characters, which wait for a person and never apply alone`,
  mirror: `the pinned issue the flow wrote, and whether it was ${ROADMAP_MIRROR_OUTCOMES.join(", ")}`,
  decisions: `what the goal waits for a person to decide, the whole list, at most ${DECISIONS_MAX}: each with a question, why, ${DECISION_CHOICES.min} to ${DECISION_CHOICES.max} choices, one it suggests and the items it unblocks. A person alone decides one; an update without the key leaves the list as it was`,
  forGoal: "the goal an item is placed for, by its id from the snapshot; the page says it beside the move, and the item is given no goal by it",
});

/** What a change of a judged plan came to (`ROADMAP_CHANGE_OUTCOMES`), as its Result says it and as the outcome words list it, to `you` or "a person". */
export const roadmapChangeWords = (you) => ({
  applied: "it applied alone, within what the flow may change alone",
  clamped: "a move between Next and Later past the moves one update may make: the item stayed, and the next update may move it",
  pinned: "the item is pinned: it kept its lane and its place",
  request: `the flow may not make it alone (the goals ever; into or out of Now and a drop until a person switches them on; or what the project does not leave to it), or Now is at its limit: it waits for ${you}`,
  proposed: `advise mode: the whole plan waits for ${you} to apply it or keep the roadmap as it is`,
});

/** A count's order word, for a move clamped past the limit ("a 4th move"). */
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const isFlow = (row) => row?.writer?.kind === "roadmap-job";
const atOf = (iso) => Date.parse(typeof iso === "string" ? iso : "");

const models = new WeakMap();

/**
 * Everything the page draws, worked out once per page: the roadmap's model (`roadmapModel`), the newest update (`last`, else the
 * newest log row the flow wrote), the log row it wrote and the kept update before it, its proposal where it still waits, its run
 * record, the update that runs now, and each change with its result and, for an operator, its reason.
 */
export function roadmapUpdateModel(view) {
  if (view && models.has(view)) return models.get(view);
  const m = roadmapModel(view);
  const newestRow = m.log.find(isFlow) ?? null;
  const last = m.last ?? (newestRow === null ? null : { at: newestRow.at, outcome: newestRow.outcome, reason: null, jobId: newestRow.writer?.jobId ?? null, command: newestRow.writer?.command });
  const jobId = typeof last?.jobId === "string" ? last.jobId : null;
  const at = atOf(last?.at);
  // The log row a kept update wrote (keep and drive modes); a refused update and an advise one write none.
  const row = jobId === null ? null : m.log.find((r) => isFlow(r) && r.writer.jobId === jobId) ?? null;
  // The kept update before it, for what happened since: the newest row of the flow older than this update.
  const before = Number.isFinite(at) ? m.log.find((r) => isFlow(r) && atOf(r.at) < at) ?? null : null;
  const proposal = m.proposal !== null && jobId !== null && m.proposal.jobId === jobId ? m.proposal : null;
  const got = view?.data?.roadmapUpdateRun ?? null;
  const record = got?.record && typeof got.record === "object" ? got.record : null;
  const u = record?.roadmapUpdate && typeof record.roadmapUpdate === "object" ? record.roadmapUpdate : null;
  const active = Array.isArray(m.s?.active) ? m.s.active : [];
  const running = typeof m.trigger?.id === "string" ? active.find((a) => typeof a?.jobId === "string" && cronRunOf(a.jobId)?.id === m.trigger.id) ?? null : null;
  // A request a member of the project's council flagged keeps no reason here either (the Roadmap tab's rule, #1242).
  const requests = Array.isArray(m.proposal?.requests) ? m.proposal.requests : [];
  const flagged = new Set(requests.filter((r, n) => typeof r?.ref === "string" && (m.flagUnread > 0 || councilFlagged(m.councils?.rows?.[n]))).map((r) => r.ref));
  const changes = changesOf(m, { row, proposal, flagged });
  const drive = view?.data?.roadmapDriveRun?.record ?? null;
  const model = { m, last, jobId, at, row, before, proposal, record, u, running, changes, drive, got };
  if (view) models.set(view, model);
  return model;
}

/** The references of the newest update's changes and requests, whose titles an operator's load reads: one it took off is on no lane any more. */
export function roadmapUpdateRefs(read) {
  const row = (Array.isArray(read?.log) ? read.log : []).find(isFlow);
  return [row?.changes, read?.proposal?.changes, read?.proposal?.requests].flatMap((list) => (Array.isArray(list) ? list : [])).map((c) => c?.ref).filter((r) => typeof r === "string");
}

/** The flow's reason for a change, an operator's alone: a request's own, else the plan's or the roadmap's for the item. */
function whyOf(m, c, { proposal, flagged }) {
  if (!m.operator || c.ref === null || flagged.has(c.ref)) return null;
  const text = (v) => (typeof v === "string" && v !== "" ? v : null);
  if (c.outcome === "request") return text((Array.isArray(proposal?.requests) ? proposal.requests : []).find((r) => r?.ref === c.ref && r.to === c.to)?.why);
  // Advise mode keeps the whole plan's roadmap with its reasons; a kept update merged its reasons into the roadmap in force.
  const from = proposal?.roadmap ?? m.roadmap;
  if (c.to === "notPlanned") return text((Array.isArray(from?.lanes?.notPlanned) ? from.lanes.notPlanned : []).find((e) => e?.ref === c.ref)?.why);
  return text(from?.why?.[c.ref]);
}

/**
 * Each change of the update: a kept update's log row (each change with its outcome), else the proposal it left (advise mode's
 * whole plan), and the goals it proposed. `{ ref, from, to, kind, outcome, why, nth }`, `nth` a clamped move's place among the
 * moves between Next and Later: the judge counts them in the row's order and clamps every one past the limit.
 */
function changesOf(m, { row, proposal, flagged }) {
  const raw = Array.isArray(row?.changes) ? row.changes : Array.isArray(proposal?.changes) ? proposal.changes : [];
  const list = raw.filter((c) => c && typeof c === "object" && (typeof c.ref === "string" || c.ref === null));
  const applied = list.filter((c) => c.kind === "next-later" && c.outcome === "applied").length;
  let clamped = 0;
  const out = list.map((c) => ({ ref: c.ref, from: c.from ?? null, to: c.to ?? null, kind: c.kind ?? null, outcome: c.outcome ?? null, why: whyOf(m, c, { proposal, flagged }), ...(c.outcome === "clamped" && { nth: applied + (clamped += 1) }) }));
  const goals = typeof proposal?.goalsProposal === "string" ? proposal.goalsProposal : (Array.isArray(proposal?.requests) ? proposal.requests : []).find((r) => r?.kind === "goals")?.text;
  if (typeof goals === "string") out.push({ ref: null, from: null, to: null, kind: "goals", outcome: proposal?.roadmap ? "proposed" : "request", why: null });
  return out;
}

const counted = (changes, outcomes) => changes.filter((c) => outcomes.includes(c.outcome)).length;
/** The most changes the table draws; the rest are counted under it. The log keeps an update's first `UPDATE_LOG_CHANGES`. */
export const UPDATE_ROWS_MAX = 20;
const UPDATE_LOG_CHANGES = 40;

/**
 * A refusal's sentence: its reason's own (the reason catalog's, as the run page says it), with the field and the rule a judged
 * plan broke where its run record names them. `{ reason, sentence }`, the reason null where none was recorded.
 */
function refusalOf(u) {
  const reason = typeof u.last?.reason === "string" ? u.last.reason : typeof u.u?.reason === "string" ? u.u.reason : null;
  if (reason === null) return { reason: null, sentence: "No reason was recorded." };
  const said = explainReason(reason, { field: "roadmapUpdate.reason" });
  const broke = typeof u.u?.field === "string" && u.u.reason === reason ? ` The field ${u.u.field} broke ${typeof u.u.rule === "string" ? `the ${u.u.rule} rule` : "a rule"}.` : "";
  return { reason, sentence: `${said.known ? said.sentence.replace(/`/g, "") : "No explanation yet."}${broke}` };
}
const refusalText = (u) => {
  const r = refusalOf(u);
  return r.reason === null ? r.sentence : `${r.reason}: ${r.sentence}`;
};

// ---- the head -------------------------------------------------------------------------------------------------------------

/** The page's heading. The crumb says which update, by its time. */
export const roadmapUpdateTitle = () => W.title;

/** The crumb that names the update, the card's "06:00": when it ran, or that none has. */
export function roadmapUpdateCrumb(view) {
  const u = roadmapUpdateModel(view);
  return Number.isFinite(u.at) ? clockHtml(u.at, u.m.now) : "No update yet";
}

/** Under the heading: the project's tag, when it ran, that it was refused, and what it paid (its run record's). */
export function roadmapUpdateHeadline(view) {
  const u = roadmapUpdateModel(view);
  const m = u.m;
  if (m.project === null) return null;
  const slot = projectSlot(m.id, m.s);
  const tag = html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${m.id}</span>`;
  if (u.last === null) return html`${tag} ${u.running ? "Its first update is running." : "No update has run yet."}`;
  const spent = Number.isSafeInteger(u.record?.dollars?.settledMicros) ? html` It paid ${moneyHtml(u.record.dollars.settledMicros)}.` : null;
  const by = updateCommand(u.last) === null ? null : html` The command <span class="code">${updateCommand(u.last)}</span> ran it.`;
  return html`${tag} ${Number.isFinite(u.at) ? html`At ${clockHtml(u.at, m.now)}` : "At a time not recorded"}${u.last.outcome === "refused" ? ", and it was refused" : null}.${by}${spent}`;
}

/** At the head's end: the way back to the roadmap. */
export function roadmapUpdateHeadEnd(view) {
  const m = roadmapUpdateModel(view).m;
  return m.project === null ? null : ui.btn({ label: W.open, href: hrefOf("project-roadmap", { id: m.id }), icon: "flag" });
}

// ---- what it asks -----------------------------------------------------------------------------------------------------------

/** A task by its title, an operator's where pi-dispatch keeps one; by its short reference to every other reader. */
const nameOf = (m, ref) => (m.operator && typeof m.titles?.[ref] === "string" && m.titles[ref].trim() !== "" ? m.titles[ref] : m.short(ref));
/** The most requests that stand open; the others are a line that leads to all of them on the roadmap. */
const ASKS_SHOWN = 2;

/** What a request asks, as a question. */
function askOf(m, r) {
  if (r.kind === "goals") return "Use the new goals it wrote?";
  const task = nameOf(m, r.ref);
  if (r.to === "notPlanned") return `Take ${task} off, to Not planned?`;
  if (r.from === null || r.from === undefined) return `Add ${task} to ${laneLabel(r.to)}?`;
  return `Move ${task} ${r.to === "now" ? "into" : "to"} ${laneLabel(r.to)}?`;
}

/**
 * One request of the update: the question, why it waits, the flow's reason (an operator's, never where a member of the project's council flagged
 * it), what the council made of it, and its two answers, the Roadmap tab's own actions. `n` its place among the requests, null for the
 * goals of a proposal that waits whole, which have no answer of their own to keep.
 */
function askHtml(m, r, n) {
  const council = councilAt(m, n), flagged = councilFlagged(council), silent = flagged || (n !== null && m.flagUnread > 0);
  const why = m.operator && !silent && typeof r.why === "string" && r.why !== "" ? html`<p class="ask1__t"><b>Its reason:</b> ${r.why}</p>` : null;
  const left = m.operator && silent ? html`<p class="ask1__t">${flagged ? html`${itemMark({ flagged: true })} A member of the project's council flagged it, so` : "Whether the project's council flagged it could not be read, so"} the flow's reason is left out.</p>` : null;
  const goals = r.kind !== "goals" ? null : m.operator ? html`<p class="gps__goal">${r.text}</p>` : html`<p class="ask1__t">New goals are shown to operators.</p>`;
  const number = n === null ? [] : [["request", String(n + 1)]];
  const keep = n === null ? null : ui.actForm({ action: "roadmap-dismiss", hidden: [["project", m.id], ...number], label: "Keep as is", kind: silent ? ["sm"] : ["sm", "ghost"] });
  const saved = r.kind === "goals" && typeof r.text === "string" && r.text === m.settings?.goals;
  const apply = r.kind !== "goals" ? ui.actForm({ action: "roadmap-apply", hidden: [["project", m.id], ...number], label: "Apply", kind: silent ? ["sm"] : ["sm", "answer"] }) : saved ? null : ui.actForm({ action: "roadmap-settings", hidden: [["project", m.id], ["goals", String(r.text ?? "")]], label: "Use these goals", kind: ["sm"] });
  const wait = whyWaits(r, m.settings, m.you);
  return html`<div class="ask1" data-ask><p class="ask1__q">${saved ? "These are your goals now" : askOf(m, r)}</p><p class="ask1__t">${`${wait.charAt(0).toUpperCase()}${wait.slice(1)}`}.${councilLine(m, council)}</p>${why}${left}${goals}${m.act ? html`<div class="tk__acts">${apply}${keep}</div>` : null}</div>`;
}

/** What of this update still waits for a person: an advise plan whole with its goals, else each request; with its place among the requests. */
const asksOf = (u) => (u.proposal === null ? [] : [
  ...(u.proposal.roadmap ? [{ whole: true }] : []),
  ...(u.proposal.roadmap && typeof u.proposal.goalsProposal === "string" ? [{ r: { kind: "goals", text: u.proposal.goalsProposal }, n: null }] : []),
  ...(Array.isArray(u.proposal.requests) ? u.proposal.requests : []).map((r, n) => ({ r, n })),
]);

/** `p-wruc-you`: what this update asks of a person, with its answers. Not drawn where nothing of it waits. */
export function roadmapUpdateAsks(view) {
  const u = roadmapUpdateModel(view);
  const m = u.m;
  if (m.project === null || m.unreadable) return null;
  const asks = asksOf(u);
  if (asks.length === 0) return null;
  // What applying it does, by the plan its preview is made of (`roadmap-apply`): a new order of a lane counts, what a pin holds back does
  // not, nor do the goals, which are asked on their own. One that no longer fits the roadmap has no number: its preview says why. Nor has one whose lanes were not kept whole.
  const wholePlan = ROADMAP_LANES.every((lane) => Array.isArray(u.proposal.roadmap?.lanes?.[lane]));
  const planned = wholePlan ? planProposalApply({ project: m.id, current: m.read.current, proposal: u.proposal, facts: m.read.facts, pins: m.read.pins ?? {} }) : null;
  const n = planned === null || planned.refusal ? 0 : counted(planned.changes, ["applied"]);
  const whole = () => html`<div class="ask1" data-ask><p class="ask1__q">${n === 0 ? "Apply this update?" : n === 1 ? "Apply its one change?" : `Apply its ${n} changes?`}</p><p class="ask1__t">The roadmap is in advise mode, so this update waits whole. Applying it is ${m.operator ? "your" : "a person's"} change, and Keep as is clears it.</p>${m.act ? html`<div class="tk__acts">${ui.actForm({ action: "roadmap-apply", hidden: [["project", m.id]], label: "Apply the proposal", kind: ["sm"] })}${ui.actForm({ action: "roadmap-dismiss", hidden: [["project", m.id]], label: "Keep as is", kind: ["sm", "ghost"] })}</div>` : null}</div>`;
  const shown = asks.slice(0, ASKS_SHOWN).map((a) => (a.whole ? whole() : askHtml(m, a.r, a.n)));
  const more = asks.length > ASKS_SHOWN ? html`<a class="cl-more" href="${`${hrefOf("project-roadmap", { id: m.id })}#p-wrm-waiting`}">${plural(asks.length - ASKS_SHOWN, "more request")} on the roadmap</a>` : null;
  const unread = m.councils?.unreachable && asks.some((a) => !a.whole) ? note("What the project's council made of them could not be read.") : null;
  return card({ title: m.operator ? W.you : W.youElse, sub: asks.length === 1 ? null : String(asks.length), body: html`${shown}${more}${unread}` });
}

// ---- each change ----------------------------------------------------------------------------------------------------------

/** The most changes that stand open, and the most of a reason said there; every one, with its reason whole, is under The rest of it. */
const MOVES_SHOWN = 5;
const REASON_SHOWN = 90;
const shortWhy = (why) => (typeof why !== "string" || why.length <= REASON_SHOWN ? why : `${why.slice(0, REASON_SHOWN).replace(/\s+\S*$/, "")}...`);
/** Whether the list that stands open leaves anything out: a change, or a reason (one that did not apply says there only what stopped it). */
const shortened = (changes) => changes.length > MOVES_SHOWN || changes.some((c) => c.why !== null && (c.outcome !== "applied" || c.why.length > REASON_SHOWN));

/** What came of a change, in words: null where it applied, which its mark says. */
function resultWords(m, c) {
  if (c.outcome === "applied") return null;
  if (c.outcome === "request" || c.outcome === "proposed") return `waits for ${m.you}`;
  if (c.outcome === "clamped") return Number.isSafeInteger(c.nth) ? `not done: it would be the ${ordinal(c.nth)} move, and ${m.settings?.movesPerUpdate ?? 3} is the most` : "not done: past the moves one update may make";
  if (c.outcome === "pinned") return "not done: it is pinned";
  return "what came of it is not known";
}

/** One change as a line: how it ended, the task, its reason (an operator's) or what stopped it, and from which lane to which. */
function moveLine(m, c, whole) {
  const done = c.outcome === "applied", asks = c.outcome === "request" || c.outcome === "proposed";
  const mark = done ? ui.icon("done", { size: "sm" }) : asks ? ui.mark("decide", { you: m.operator }) : ui.icon("minus", { size: "sm" });
  const title = c.kind === "goals" ? "New goals" : c.ref === null ? `The order of ${laneLabel(c.from)}` : nameOf(m, c.ref);
  const came = resultWords(m, c), why = whole ? c.why : done ? shortWhy(c.why) : null;
  const small = [came, why].filter(Boolean).join(". ") || (done ? "done" : null);
  const lanes = c.kind === "goals" || c.ref === null ? null : html`<span class="mv-w"><i>${c.from === null ? "new" : laneLabel(c.from)}</i>${ui.icon("chev-r", { size: "sm" })}<i class="mv-to">${laneLabel(c.to)}</i></span>`;
  const inner = html`${mark}<span class="mv-t"><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span>${lanes}`;
  return html`<li class="${done ? "mv--ok" : asks ? "mv--you" : "mv--no"}">${c.ref === null ? html`<a>${inner}</a>` : html`<a href="${roadmapItemHref(m.id, c.ref)}">${inner}</a>`}</li>`;
}
const movesHtml = (m, changes, whole = false) => html`<ul class="mvs">${changes.map((c) => moveLine(m, c, whole))}</ul>`;

/**
 * `p-wruc-did`: each change of the update with its reason (an operator's) and its result, those that waited or were refused among them; a
 * refused update's refusal; that none has run, or that the first one runs now.
 */
export function roadmapUpdateChanges(view) {
  const u = roadmapUpdateModel(view);
  const m = u.m;
  if (m.project === null || m.unreadable) return null;
  if (u.last === null) return card({ title: W.changesTitle, body: u.running === null ? say(W.none, W.noneBody) : say(W.running, W.runningBody) });
  if (u.last.outcome === "refused") {
    const r = refusalOf(u);
    return card({ title: W.changesTitle, body: say(`Nothing: it was refused${r.reason === null ? "" : `, ${r.reason}`}.`, `${r.sentence} The roadmap stays as it was.`) });
  }
  if (u.changes.length === 0) {
    // A kept update whose row the log's newest rows no longer hold: its counts are its run record's, and nothing is said changed.
    const lost = u.row === null && u.proposal === null && u.last.outcome === "applied";
    const counts = lost && u.u !== null ? [Number.isSafeInteger(u.u.applied) ? `${u.u.applied} applied` : null, u.u.clamped === true ? "clamped" : null, Number.isSafeInteger(u.u.requests) ? `${u.u.requests} waiting for ${m.operator ? "you" : "a person"}` : null].filter(Boolean) : [];
    return card({ title: W.changesTitle, body: lost ? html`${note(W.logCut)}${counts.length > 0 ? note(`Its run record counts ${counts.join(", ")}.`) : null}` : note(W.noChange) });
  }
  const more = u.changes.length > MOVES_SHOWN ? html`<a class="cl-more" href="#${UPDATE_CHANGES_ID}">All ${String(u.changes.length)} changes</a>` : null;
  const gone = counted(u.changes, ["request"]) > 0 && u.proposal === null && u.row !== null ? note("Its requests no longer wait: a person answered them, or a later update replaced them.") : null;
  const hidden = m.operator ? null : note(W.reasonsHidden);
  return card({ title: W.changesTitle, sub: `${counted(u.changes, ["applied"])} of ${u.changes.length} done`, body: html`${movesHtml(m, u.changes.slice(0, MOVES_SHOWN))}${more}${gone}${hidden}` });
}

/** Every change of the update, up to what the log keeps of one, and how many are left out. */
function changesBody(u) {
  const m = u.m, rest = u.changes.slice(UPDATE_ROWS_MAX);
  return html`${movesHtml(m, u.changes.slice(0, UPDATE_ROWS_MAX), true)}${rest.length > 0 ? note(`and ${plural(rest.length, "more change")}: ${counted(rest, ["applied"])} applied, ${counted(rest, ["request", "proposed"])} waiting for ${m.operator ? "you" : "a person"}, ${counted(rest, ["clamped", "pinned"])} refused.`) : null}${Array.isArray(u.row?.changes) && u.row.changes.length >= UPDATE_LOG_CHANGES ? note(`The roadmap's log keeps an update's first ${UPDATE_LOG_CHANGES} changes; the counts above are of those.`) : null}`;
}

// ---- what it read ---------------------------------------------------------------------------------------------------------

/** What the flow may change alone, in the card's short words: "Next and Later; at most 3 moves". */
function aloneWords(settings, you) {
  const alone = Array.isArray(settings?.alone) ? settings.alone : [];
  const parts = [alone.includes("reorder") || alone.includes("next-later") ? "Next and Later" : null, alone.includes("add-later") ? "new items to Later" : null, alone.includes("into-now") ? "into and out of Now" : null, alone.includes("drop") ? "to Not planned" : null].filter(Boolean);
  if (parts.length === 0) return `nothing: every change waits for ${you}`;
  return `${parts.join(", ")}; at most ${plural(settings?.movesPerUpdate ?? 3, "move")}`;
}

/** The same for a line of The rest of it: how many moves, or that nothing goes without a person. */
const aloneShort = (settings) => (Array.isArray(settings?.alone) && settings.alone.length > 0 ? `at most ${plural(settings.movesPerUpdate ?? 3, "move")}` : "nothing");

/** What happened since the kept update before this one: what closed on the forge, and the changes others made between them. */
function sinceWords(u) {
  const m = u.m;
  if (!Number.isFinite(u.at)) return null;
  if (u.before === null) return `no update before it in the newest ${m.log.length} rows of the roadmap's log`;
  const from = atOf(u.before.at);
  const closed = (Array.isArray(m.facts?.done) ? m.facts.done : []).filter((d) => Number.isFinite(d?.closedAt) && d.closedAt > from && d.closedAt <= u.at).length;
  const others = m.log.filter((r) => !isFlow(r) && atOf(r.at) > from && atOf(r.at) < u.at).length;
  return html`since ${clockHtml(from, m.now)}: ${plural(closed, "item")} closed on the forge, ${plural(others, "change")} by people, agents, jobs or residents`;
}

/** `p-wruc-read`: what the flow read before it, in three lines; the whole of it and the file's keys are under The rest of it. */
export function roadmapUpdateRead(view) {
  const u = roadmapUpdateModel(view);
  const m = u.m;
  if (m.project === null || m.unreadable || u.last === null) return null;
  const items = Array.isArray(m.facts?.items) ? m.facts.items : null;
  const links = (items ?? []).reduce((n, i) => n + (Array.isArray(i?.blockedBy) ? i.blockedBy.length : 0), 0);
  const unread = (Array.isArray(m.facts?.repos) ? m.facts.repos : []).filter((r) => r?.state !== "read").length;
  const goals = typeof m.settings?.goals === "string" && m.settings.goals !== "";
  return card({ title: W.readTitle, body: html`${ui.lineList([
    { mark: "flag", title: "The goals and the roadmap", small: goals ? null : "no goals set" },
    { mark: "issue", title: items === null ? "The open tasks" : `${plural(items.length, "open task")} and where they stand`, small: items === null ? "not read yet" : unread > 0 ? `${plural(unread, "repository", "repositories")} not read` : null },
    { mark: "chain", title: "What waits for what", small: items === null ? "not read yet" : plural(links, "link") },
  ])}${m.facts?.cut === true ? note(leftOut(m.facts) ? "The read stopped at its bound, so there may be more." : "Some of their links were not read.") : null}` });
}

/**
 * What the flow read, whole:  the snapshot pi-dispatch wrote before its job: the goals and the roadmap as it stood (its id,
 * the plan's basis), the open items and their lanes from the forge's read, the forge's dependency links, what it may change
 * alone, and what happened since the update before it; and, folded, the snapshot's keys. Facts and counts, every role's. The
 * facts are the last read's, which the update was judged against (the worker reads the forge again after the job).
 */
function readBody(u) {
  const m = u.m;
  const items = Array.isArray(m.facts?.items) ? m.facts.items : [];
  const repos = Array.isArray(m.facts?.repos) ? m.facts.repos : [];
  const links = items.reduce((n, i) => n + (Array.isArray(i?.blockedBy) ? i.blockedBy.length : 0), 0);
  // The plan's basis: a kept update's log row says it (`from`, the id it was written over); an advise proposal keeps the roadmap
  // in force it was judged against. A keep update's requests are kept over the roadmap it wrote, so their basis is not the plan's.
  const basis = typeof u.row?.from === "string" ? u.row.from : u.proposal?.roadmap && typeof u.proposal.basis === "string" ? u.proposal.basis : null;
  const stood = basis !== null ? html`roadmap <span class="code">${basis}</span>` : u.last?.outcome === "refused" ? "the roadmap in force then (a refused update keeps no id of it)" : u.row !== null || u.last === null ? "no roadmap before it" : "the roadmap in force then";
  const goals = typeof m.settings?.goals === "string" && m.settings.goals !== "";
  const readAt = Number.isFinite(atOf(m.facts?.at)) ? html`, read at ${clockHtml(atOf(m.facts.at), m.now)}` : null;
  const unread = repos.filter((r) => r?.state !== "read").length;
  const lines = [
    nextRow("folder", html`${m.id}'s goals and the roadmap as it stood`, html`${stood}, ${goals ? "its goals" : "no goals set"}${readAt}`),
    m.facts === null
      ? nextRow("issue", "The open items and their lanes", "not read yet: the forge is read when an update starts")
      : nextRow("issue", `${plural(items.length, "open item")} and their lanes`, html`from the forge's read of ${plural(repos.length, "repository", "repositories")}${unread > 0 ? `, ${unread} not read` : ""}${m.facts.cut !== true ? "" : leftOut(m.facts) ? ", cut at its bound" : ", some of their links not read"}; each with its lane, its place and a pin`),
    nextRow("git", "Dependencies from the forge", m.facts === null ? "not read yet" : `${links}, from issue links`),
    nextRow("info", "What it may change alone", aloneWords(m.settings, m.you)),
    nextRow("clock", "What happened since the last update", u.last === null ? "no update has run yet" : sinceWords(u) ?? "not known: the update's time was not recorded"),
  ];
  const list = (rows) => html`<ul class="wf-next">${rows.map(([key, words]) => html`<li>${ui.icon("info", { size: "sm" })}<span><b class="code">${key}</b> <small>${words}</small></span></li>`)}</ul>`;
  const keys = html`${list(ROADMAP_SNAPSHOT_WORDS)}<h3 class="wf-h3">Each item</h3>${list(ROADMAP_SNAPSHOT_ITEM_WORDS)}${note("No issue's title, text or author: the flow reads what an issue says with its own token, as data.")}`;
  return html`<ul class="wf-next">${lines}</ul>${note(u.last === null ? "No update has read it yet: these are what the next one reads." : W.newestOnly)}${fold(W.snapshotFold, "written before the job", keys)}`;
}

// ---- the checks -----------------------------------------------------------------------------------------------------------

/** Where in the judge's ladder an update's refusal stopped it: the check that failed, or null for one outside the checks. */
function failedAt(reason, rule) {
  if (["plan-absent", "plan-oversize", "plan-not-regular-file", "plan-unreadable"].includes(reason)) return "plan";
  if (reason === "plan-invalid") return rule === "unknown-ref" || rule === "duplicate-ref" ? "items" : "plan";
  if (reason === "plan-stale") return "basis";
  if (reason === "plan-too-soon") return "limits";
  return null;
}
/** The moves that are a person's until a roadmap's settings let the flow make them (issue #1363). */
const PERSONS_KINDS = Object.freeze(["into-now", "out-of-now", "drop"]);
const CHECK_ORDER = Object.freeze(["plan", "items", "basis", "limits", "now", "pins", "mirror"]);

/**
 * The checks worker code made, never a model, each `{ key, state, title, small }`, `state` ok, no, info or later, in the judge's order (`roadmap-plan.mjs`): a plan in the contract's
 * shape, every item open, its basis the roadmap in force, inside its limits, nothing into Now without a person or a person's switch, pinned items
 * stay, and the pinned issue as the flow reports it. A refused update fails the check its reason names, and the ones after it
 * were not judged.
 */
function checksOf(u) {
  const m = u.m;
  const refused = u.last.outcome === "refused";
  const reason = refused ? (typeof u.last.reason === "string" ? u.last.reason : u.u?.reason ?? null) : null;
  const rule = u.u?.reason === reason ? u.u?.rule ?? null : null;
  const stop = refused ? failedAt(reason, rule) : null;
  const stopAt = stop === null ? (refused ? -1 : CHECK_ORDER.length) : CHECK_ORDER.indexOf(stop);
  const moves = u.changes.filter((c) => c.ref !== null);
  const applied = moves.filter((c) => ["next-later", ...PERSONS_KINDS].includes(c.kind) && c.outcome === "applied").length;
  const itself = moves.filter((c) => PERSONS_KINDS.includes(c.kind) && c.outcome === "applied").length;
  const clamped = counted(moves, ["clamped"]);
  const asked = moves.filter((c) => c.outcome === "request" && PERSONS_KINDS.includes(c.kind)).length;
  const pinned = counted(moves, ["pinned"]);
  const advise = u.proposal?.roadmap ? true : false;
  const max = m.settings?.movesPerUpdate ?? 3;
  const spent = Number.isSafeInteger(u.record?.dollars?.settledMicros) ? u.record.dollars.settledMicros : null;
  const cap = Number.isSafeInteger(u.record?.dollars?.reservedMicros) ? u.record.dollars.reservedMicros : null;
  const money = spent === null ? null : html`; the run spent ${moneyHtml(spent)}${cap === null ? null : html` of the ${moneyHtml(cap)} it held`}`;
  // The store keeps the flow's LAST report of its pinned issue: an update that reports none keeps the one before it
  // (roadmap-collect.mjs), so the line says whose it may be, never that this update reported it.
  const mirror = u.last.mirror && typeof u.last.mirror === "object" ? u.last.mirror : null;
  const mirrorRef = typeof mirror?.ref === "string" ? refHtml(m, mirror.ref) : "its pinned issue";
  const mirrorSaid = mirror === null ? null : mirror.outcome === "failed" ? html`it could not write ${mirrorRef}` : mirror.outcome === "unchanged" ? html`${mirrorRef} needed no change` : html`it wrote ${mirrorRef}`;
  const mirrorWords = mirrorSaid === null ? "the flow has reported nothing of it" : html`the flow's last report of it: ${mirrorSaid}, this update's or an earlier one's`;
  const checks = {
    plan: ["A plan in the contract's shape", stop === "plan" ? refusalText(u) : `/outbox/roadmap.json, at most ${ROADMAP_PLAN_MAX_BYTES / 1024} KiB, of the contract's keys alone`],
    items: ["Each task exists and is open", stop === "items" ? refusalText(u) : W.worker],
    basis: ["Its basis is the roadmap in force", stop === "basis" ? refusalText(u) : typeof u.row?.from === "string" && typeof u.row?.id === "string" ? html`it named <span class="code">${u.row.from}</span>, the roadmap in force; <span class="code">${u.row.id}</span> replaced it` : u.proposal?.roadmap && typeof u.proposal.basis === "string" ? html`it named <span class="code">${u.proposal.basis}</span>, the roadmap in force` : u.row !== null && u.row.from === null ? "it named none, and no roadmap was kept before it" : "it named the roadmap in force"],
    limits: ["Inside its limits", stop === "limits" ? refusalText(u) : advise ? html`nothing applies alone in advise mode${money}` : html`${plural(applied, "move")} from lane to lane, of at most ${max}${clamped > 0 ? `; ${clamped} more stayed where ${clamped === 1 ? "it was" : "they were"}` : ""}${money}`],
    now: itself > 0 ? ["Now and Not planned, as the switches allow", `${plural(itself, "move")} into or out of Now, or to Not planned, made alone, since a person switched that on${asked > 0 ? `; ${asked} more became ${asked === 1 ? "a request" : "requests"}` : ""}`] : ["Nothing into Now without a person", asked > 0 ? `${plural(asked, "move")} into or out of Now, or to Not planned, became ${asked === 1 ? "a request" : "requests"}` : null],
    pins: ["Pinned items stay", pinned > 0 ? `${plural(pinned, "pinned item")} kept ${pinned === 1 ? "its" : "their"} lane and place` : "the plan moved no pinned item"],
    mirror: ["The pinned issue", html`${mirrorWords}; pi-dispatch does not read it back`],
  };
  const lines = CHECK_ORDER.map((key, i) => {
    const [title, small] = checks[key];
    if (key === "mirror") return { key, state: mirror?.outcome === "failed" ? "attention" : "info", title, small };
    return i > stopAt ? { key, state: "later", title, small: "not judged: the update was refused before it" } : { key, state: i === stopAt ? "no" : "ok", title, small };
  });
  return refused && stop === null ? [{ key: "outside", state: "no", title: `Refused outside the checks: ${typeof reason === "string" ? reason : "no reason recorded"}`, small: refusalText(u) }, ...lines] : lines;
}

/** The checks a person asks for first; the shape of the plan, its basis and its pinned issue are among every check. */
const CHECKS_SHOWN = Object.freeze(["items", "limits", "now", "pins"]);

/** `p-wruc-ck`: what was checked before anything moved: the check that stopped the update, else the ones that say what it could not do. */
export function roadmapUpdateChecks(view) {
  const u = roadmapUpdateModel(view);
  if (u.m.project === null || u.m.unreadable || u.last === null) return null;
  const shown = checksOf(u).filter((c) => c.state === "no" || (c.state === "ok" && CHECKS_SHOWN.includes(c.key)));
  // A plan that is refused for what it is says so alone: what came before it passed, and the checks after it were never made.
  const list = html`<ul class="ck">${shown.map((c) => html`<li${c.state === "ok" ? null : html` class="ck--no"`}><i>${ui.icon(c.state === "ok" ? "done" : "cancel", { size: "sm" })}</i><span><b>${c.title}</b><small>${c.key === "items" && c.state === "ok" ? null : c.small}</small></span></li>`)}</ul>`;
  return card({ title: W.judgeTitle, sub: W.worker, body: list });
}

const CHECK_ICONS = Object.freeze({ ok: "done", no: "failed", later: "clock", info: "info", attention: "attention" });
/** Every check in the judge's order. */
const checksBody = (u) => (u.last === null ? note("No update has been judged yet: each one is checked here by worker code, never a model.") : html`<ul class="wf-next">${checksOf(u).map((c) => nextRow(CHECK_ICONS[c.state], c.title, c.small))}</ul>`);

/** The plan's keys, from the judge's own list, each with what it may hold. */
function planHtml() {
  return html`${note(html`<span class="code">/outbox/roadmap.json</span>, which the flow writes and the worker judges after the job:`)}<ul class="wf-next">${ROADMAP_PLAN_KEYS.map((key) => html`<li>${ui.icon("info", { size: "sm" })}<span><b class="code">${key}</b> <small>${ROADMAP_PLAN_WORDS[key] ?? "a key of the contract"}</small></span></li>`)}</ul>${[
    `At most ${ROADMAP_PLAN_MAX_BYTES / 1024} KiB of JSON. A key it does not name, at any level, is refused (unknown-key): a misspelled lane would read as empty.`,
    `A plan sooner than ${ROADMAP_MIN_GAP_MS / 60_000} minutes after the last kept one is refused (plan-too-soon).`,
    "A refusal names the field and the rule, never the flow's words.",
  ].map((line) => note(line))}`;
}

/** The words an update can record (the run record's outcomes and `ROADMAP_UPDATE_REASONS`), and what each change can come to. */
function outcomesHtml(you) {
  const changes = roadmapChangeWords(you);
  const reasons = ROADMAP_UPDATE_REASONS.map((reason) => {
    const said = explainReason(reason, { field: "roadmapUpdate.reason" });
    return html`<li>${ui.icon("refused", { size: "sm" })}<span><b class="code">${reason}</b> <small>${said.known ? said.sentence.replace(/`/g, "") : "no explanation yet"}</small></span></li>`;
  });
  const outcomes = [["applied", `a keep or drive update kept: what applies alone applied, and the rest waits for ${you}`], ["proposed", `an advise update kept whole as a proposal, for ${you} to apply`], ["refused", "nothing of it applied, for one of the reasons below"]];
  return html`<ul class="wf-next">${outcomes.map(([word, words]) => html`<li>${ui.icon("done", { size: "sm" })}<span><b class="code">${word}</b> <small>${words}</small></span></li>`)}${reasons}</ul><h3 class="wf-h3">Each change</h3><ul class="wf-next">${ROADMAP_CHANGE_OUTCOMES.map((word) => html`<li>${ui.icon("info", { size: "sm" })}<span><b class="code">${word}</b> <small>${changes[word]}</small></span></li>`)}</ul>`;
}

// ---- the roadmap in its other states --------------------------------------------------------------------------------------

/** A state's tile, as the card draws it: its mark, its name, what it means here, and what a person may do. */
const stateTile = (mk, title, text, acts = null) => html`<article class="stt">${mk}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;

/** Whether the newest update's refusal is one of the states with a tile of its own (a stale plan, no plan). */
const ownTile = (reason) => reason === "plan-stale" || reason === "plan-absent";

/**
 * Every state a roadmap can be in, each a tile with what it means (the card's six, then the old RoadmapStates
 * card's): no roadmap yet, off, advise (with Review and apply), an update failed (with Update now), the pinned issue not
 * written, a console that takes no changes; an update running, clamped, a stale plan, no plan, drive held by a spent share of
 * the budget, an item closed on the forge, and as a viewer. A state this roadmap is in now carries its mark and says it of
 * this roadmap, with what a person may do there; the others say what they mean.
 */
function statesBody(view, u) {
  const m = u.m;
  const mode = m.settings?.mode ?? null;
  const on = mode !== null && mode !== "off";
  const jobLink = (id) => html`<a class="link code" href="${hrefOf("run", { id })}">${id}</a>`;
  const reason = u.last?.outcome === "refused" ? u.last.reason ?? null : null;
  const blank = ui.mark();
  const tiles = [];
  // No roadmap yet: on, and nothing kept.
  const none = on && !m.unreadable && m.stored === null;
  tiles.push(stateTile(blank, "No roadmap yet", none ? "Nothing has been kept for this roadmap yet. Its goals steer the first update, which drafts Now, Next and Later from the open items." : "Before its first update keeps one. Its goals steer that update, which drafts Now, Next and Later from the open items.", none && m.act ? html`<a class="btn btn--sm btn--primary" href="${`${hrefOf("project-roadmap", { id: m.id })}#wrm-goals`}">Add a goal</a>` : null));
  tiles.push(stateTile(blank, "Off", !on ? "This roadmap is off: nothing is ordered. The board still shows what runs." : "Nothing is ordered. The board still shows what runs."));
  const waiting = m.proposal?.roadmap ? m.proposal : null;
  const review = waiting !== null ? html`<a class="link" href="${waiting === u.proposal ? "#p-wruc-you" : `${hrefOf("project-roadmap", { id: m.id })}#p-wrm-waiting`}">Review and apply</a>` : null;
  tiles.push(stateTile(waiting !== null ? ui.mark("decide", { you: m.operator }) : blank, "Advise", mode === "advise" ? html`pi proposes moves; each update waits for ${m.operator ? "you" : "a person"} to apply it whole.${waiting !== null ? html` One from ${clockHtml(atOf(waiting.at), m.now)} waits now. Applying is a person's change, audited as roadmap-apply.` : null}` : "pi proposes moves; each update waits for a person to apply it whole, audited as roadmap-apply.", review));
  const failed = reason !== null && !ownTile(reason);
  const failedText = failed ? html`${Number.isFinite(u.at) ? html`${clockHtml(u.at, m.now)}'s update` : "The last update"} was refused (${reason}). The roadmap stays as it was.` : "An update was refused, so nothing of it applied. The roadmap stays as it was, and its reason says what to do.";
  tiles.push(stateTile(failed ? ui.mark("fix") : blank, "An update failed", failedText, failed ? roadmapHeadEnd(view) : null));
  const mirrorFailed = u.last?.mirror?.outcome === "failed";
  tiles.push(stateTile(mirrorFailed ? ui.mark("fix") : blank, "The pinned issue was not written", mirrorFailed ? "The flow's last report of it says it could not write it. The roadmap here is unchanged: pi-dispatch's store is its truth." : "The flow reports it could not write it. The roadmap here is unchanged: pi-dispatch's store is its truth.", mirrorFailed && u.jobId !== null ? html`<a class="link" href="${hrefOf("run", { id: u.jobId })}">Open the update</a>` : null));
  tiles.push(stateTile(blank, "Read-only console", view?.readOnly === true ? "This console takes no changes: moves, settings and Update now are made on one that does." : "Moves, settings and Update now need a console that takes changes."));
  // The old RoadmapStates card's, each from what the store and the snapshot hold now.
  const running = u.running;
  const first = running !== null && m.stored === null;
  tiles.push(stateTile(running !== null ? ui.mark("run") : blank, first ? "First update running" : "An update running", running !== null ? html`${jobLink(running.jobId)} has run ${Number.isFinite(running.startedAt) ? durText(m.now - running.startedAt) : "for a time not known"}. ${first ? "The lanes fill when its plan is judged." : "Its changes show here when its plan is judged."}` : "Its changes show here when its plan is judged."));
  const clamped = u.row?.clamped === true || (Number.isSafeInteger(u.row?.clamped) && u.row.clamped > 0);
  tiles.push(stateTile(clamped ? ui.mark("fix") : blank, "Clamped", clamped ? `This update planned more moves between Next and Later than one update may make: ${m.settings?.movesPerUpdate ?? 3} applied, and the rest stayed where they were. The next update may move them.` : `An update may make ${m.settings?.movesPerUpdate ?? 3} moves between Next and Later; the rest stay where they were until the next one.`));
  tiles.push(stateTile(reason === "plan-stale" ? ui.mark("fix") : blank, "Stale plan", reason === "plan-stale" ? html`The roadmap changed while ${u.jobId === null ? "its update" : jobLink(u.jobId)} ran, so its plan's basis was not the roadmap in force (plan-stale). Nothing applied; the next update reads the change.` : "The roadmap changed while an update ran: nothing of it applies (plan-stale), and the next update reads the change."));
  tiles.push(stateTile(reason === "plan-absent" ? ui.mark("fix") : blank, "No plan", reason === "plan-absent" ? html`${u.jobId === null ? "Its update" : jobLink(u.jobId)} wrote no plan (plan-absent). The roadmap stays as it was.` : "An update that writes no plan changes nothing (plan-absent)."));
  // Drive held by the budget split: its last start was refused for the project's share (allocation-cap), and drive does not
  // start that item again until it leaves Now and comes back (its claim, roadmap-drive-start.mjs).
  const journal = Array.isArray(m.read?.drive?.journal) ? m.read.drive.journal : [];
  const held = mode === "drive" && journal[0]?.start === "started" && u.drive?.outcome === "refused" && u.drive?.reason === "allocation-cap";
  tiles.push(stateTile(held ? ui.mark("fix") : blank, "Drive holding on a spent allocation", held ? html`Drive started ${typeof journal[0].would === "string" ? refHtml(m, journal[0].would) : "its item"} as ${jobLink(journal[0].startedJob)}, refused: the project's share of the budget split had no room left (allocation-cap), and nothing was spent. Drive starts it again only once it leaves Now and comes back.` : "A run drive starts meets the project's share of the budget split like any run: refused where the share has no room left, with nothing spent."));
  tiles.push(stateTile(blank, "Closed on the forge", m.closed.length > 0 ? html`${m.closed.slice(0, 4).map((r, i) => html`${i > 0 ? ", " : null}${refHtml(m, r)}`)}${m.closed.length > 4 ? ` and ${m.closed.length - 4} more` : ""} closed on the forge; each shows as closed until the next update, 15 minutes after the close, takes it off.` : "An item closed on the forge shows as closed until the next update, 15 minutes after the close, takes it off."));
  tiles.push(stateTile(blank, "As a viewer", !m.operator ? "You read references, lanes, outcomes and the checks; the flow's reasons and the goals are shown to operators, and nothing here is yours to change." : "A viewer reads references, lanes, outcomes and the checks; never the flow's reasons or the goals, and no action."));
  return html`<div class="stts">${tiles}</div>`;
}

// ---- the rest of it ---------------------------------------------------------------------------------------------------------

/** The ids of the folds a link opens (script.mjs, `openNamedFold`). */
export const UPDATE_CHANGES_ID = "wru-changes";
export const UPDATE_READ_ID = "wru-read";
export const UPDATE_CHECKS_ID = "wru-checks";
export const UPDATE_STATES_ID = "wru-states";

/** `p-wruc-rest`: Update now, what it may change alone, its run and its pinned issue, and every change, check, file and state in full. */
export function roadmapUpdateRest(view) {
  const u = roadmapUpdateModel(view);
  const m = u.m;
  if (m.project === null || m.unreadable) return null;
  const now = roadmapHeadEnd(view);
  const cap = Number.isFinite(m.trigger?.maxCostUsd) ? m.trigger.maxCostUsd : null;
  const mirror = u.last?.mirror && typeof u.last.mirror === "object" && typeof u.last.mirror.ref === "string" ? u.last.mirror : null;
  return card({
    title: ui.REST_TITLE,
    body: ui.ways([
      now === null ? null : { icon: "rerun", title: W.updateNow, small: cap === null ? "a paid run, its preview first" : `$${cap.toFixed(2)} at most`, id: "wru-now", body: html`<div class="tk__acts">${now}</div>`, live: true },
      { icon: "config", title: W.aloneTitle, small: aloneShort(m.settings), href: `${hrefOf("project-roadmap", { id: m.id })}#p-wrm-keep` },
      u.jobId === null ? null : { icon: "runs", title: W.runTitle, small: "what it did, step by step", href: hrefOf("run", { id: u.jobId }) },
      mirror === null ? null : { icon: "issue", title: W.issueTitle, small: mirror.outcome === "failed" ? "it could not be written" : m.short(mirror.ref), href: WORK_FORGE_ITEM_RE.test(mirror.ref.toLowerCase()) ? hrefOf("task", { item: mirror.ref.toLowerCase() }) : null },
      !shortened(u.changes) ? null : { icon: "steer", title: W.everyChange, small: `${u.changes.length}, each with its reason`, id: UPDATE_CHANGES_ID, body: changesBody(u) },
      { icon: "done", title: W.everyCheck, small: String(CHECK_ORDER.length), id: UPDATE_CHECKS_ID, body: checksBody(u) },
      { icon: "flag", title: W.readWhole, small: "and the file it reads", id: UPDATE_READ_ID, body: readBody(u) },
      { icon: "box", title: W.planFold, small: null, id: "wru-plan", body: html`${planHtml()}<h3 class="wf-h3">${W.outcomesFold}</h3>${outcomesHtml(m.you)}` },
      { icon: "layers", title: W.statesTitle, small: null, id: UPDATE_STATES_ID, body: statesBody(view, u) },
    ]),
  });
}
