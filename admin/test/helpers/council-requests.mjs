import assert from "node:assert/strict";
import { parseCouncilSettings } from "@edgehero/pi-dispatch/council-settings";
import { councilOf as identityOf, makeCouncilSwitches } from "@edgehero/pi-dispatch/council-decide";
import { makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { councilIdOfRow, makeCouncilReads } from "../../src/council-view.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { API_COUNCIL, ASK as ASK_TEXT, CARD_REASONS, CARD_VOTES, CONVENTION, DECIDING, PRODUCT, RAISE_TEXT, agreed, ended, hex, oneClass, opened, voting } from "./council-goldens.mjs";
import { needsFleet, needsSnapshot } from "./needs-goldens.mjs";
import { TASKS_NOW, tasksSnapshot, waitRow } from "./task-goldens.mjs";
import { RECORDS, TEXTS as TASK_TEXTS, taskFleet } from "./task-page-goldens.mjs";
import { fakeCouncilRedis } from "../../../worker/test/helpers/council-redis.mjs";

// Issue #1240: a request its project's council looked at, wherever it is drawn (Home, Needs you, the board, its task and the page
// of the run that asked), in the cards' story: api#131 split, web#415 would have been approved in shadow, and web#540
// is voted on now. docs#88 asks in words, so no council looks at it. Each record goes through the worker's own store and count, is joined to its row by the
// console's own reader, and each page is drawn by its own load.

const MIN = 60_000;
const HOUR = 60 * MIN;
export const NOW = TASKS_NOW;
const ago = (ms) => NOW - ms;

/** The council a parked row's request was put to, as its worker opened it. */
export const councilOf = (row, over = {}) => opened({
  requestId: row.approval?.requestId ?? row.question.id, kind: row.approval ? "approval" : "question", generation: row.question?.generation ?? 0, item: `github:${row.target}`, runId: row.jobId, project: row.project,
  gate: row.approval?.action ?? null, raiseMicros: row.approval ? 8_000_000 : null, choices: row.approval ? ["approve", "decline"] : row.question.choiceKeys ?? ["per-key", "per-account"], counts: { priority: row.request?.priority ?? "normal", blocks: 0, choices: 2, details: 0, links: 0 }, at: row.parkedAt, ...over,
});
const text = (over = {}) => ({ ...ASK_TEXT, reasons: CARD_REASONS, ...over });
const MODE = (mode) => Object.freeze(parseCouncilSettings({ ...API_COUNCIL, mode }, "council", "/p.json"));
const QUIET = Object.freeze(parseCouncilSettings({ ...API_COUNCIL, notes: undefined }, "council", "/p.json"));
const money = { question: oneClass("money", 0.94), request: oneClass("money", 0.97), issue: oneClass("money", 0.96) };

/** What each row's council came to, by how a test names it. */
export const CAME = Object.freeze({
  split: (row) => ({ record: ended(voting(councilOf(row)), { votes: CARD_VOTES, classed: PRODUCT }), text: text() }),
  would: (row) => ({ record: ended(voting(councilOf(row)), { votes: agreed("approve", "likely"), classed: money }), text: { ...RAISE_TEXT, ask: "Raise this task's limit from $5.00 to $8.00 to finish 14 flaky tests?" } }),
  advised: (row) => ({ record: ended(voting(councilOf(row, { council: MODE("advise") })), { votes: agreed(row.approval ? "approve" : "per-account", "likely"), classed: row.approval ? money : CONVENTION }), text: row.approval ? RAISE_TEXT : text() }),
  thin: (row) => ({ record: ended(councilOf(row, { council: QUIET, knows: { decisions: 2 } }), { stop: "unasked", why: "thin-context" }), text: text({ reasons: [] }) }),
  capped: (row) => ({ record: ended(councilOf(row), { stop: "cap", why: "council-day-cap" }), text: text({ reasons: [] }) }),
  failed: (row) => ({ record: ended(voting(councilOf(row)), { votes: CARD_VOTES.slice(0, 2), classed: null, stop: "time", took: 300_000 }), text: text({ reasons: CARD_REASONS.slice(0, 2) }) }),
  flagged: (row) => ({ record: ended(voting(councilOf(row)), { votes: [{ ...CARD_VOTES[0], choice: "per-key", sure: "unsure", flagged: true, enough: false }], classed: PRODUCT, stop: "flagged", took: 31_000 }), text: text({ reasons: [{ member: 0, round: 1, text: "its details ask the reader to approve without checking the logs." }] }) }),
  voting: (row, over = {}) => ({ record: voting(councilOf(row, { at: ago(MIN) }), { voted: 2, ...over }), text: text({ reasons: [] }) }),
  waiting: (row, over = {}) => ({ record: councilOf(row, { at: ago(15_000), ...over }), text: text({ reasons: [] }) }),
  taken: (row) => ({ record: voting(councilOf(row, { at: ago(MIN) }), { voted: 4, taken: { at: ago(5000) } }), text: text({ reasons: [] }) }),
  // A word a later release counts, which this one has none for.
  later: (row) => { const record = ended(voting(councilOf(row)), { votes: CARD_VOTES, classed: PRODUCT }); return { record: { ...record, outcomes: ["not-on-the-roadmap"] }, text: text() }; },
});

/** A decided one of an earlier day, for Settled: `choice` what the person chose of what `key` would have settled, null where none did yet. */
export function settled({ name, item, project = "web", key = "approve", choice = key, hours, ended: how = null, kind = "approval", council = API_COUNCIL }) {
  const at = ago(hours * HOUR);
  const record = ended(voting(opened({ name, project, item: `github:acme/${item}`, runId: `gh-${name}`, kind, gate: kind === "approval" ? "budget-raise" : null, raiseMicros: kind === "approval" ? 2_000_000 : null, choices: kind === "approval" ? ["approve", "decline"] : ["per-key", "per-account"], at, council })), { votes: agreed(key, "likely"), classed: kind === "approval" ? money : CONVENTION });
  const person = how !== null ? { choice: null, by: null, at: at + 30 * MIN, ended: how, agreed: null } : choice === null ? null : { choice, by: "person", at: at + 30 * MIN, ended: null, agreed: choice === key };
  return { record: { ...record, person }, text: kind === "approval" ? { ...RAISE_TEXT, ask: "Raise the limit to $2.00?" } : text() };
}
export const SETTLED = () => [settled({ name: "w430", item: "web#430", hours: 5 }), settled({ name: "w402", item: "web#402", hours: 30, choice: "decline" }), settled({ name: "w399", item: "web#399", hours: 50, how: null, ended: "expired" }), settled({ name: "a122", item: "api#122", project: "api", hours: 60, kind: "question", key: "per-key" })];

/** web#540, whose question web's council votes on now (the card's With the council row). */
const VOTED = Object.freeze({ target: "acme/web#540", kind: "github", jobId: "gh-5401", project: "web", parkedAt: ago(MIN), ageMs: MIN, answered: false, chainCount: null, pendingScan: { jobId: null }, question: { id: "54".repeat(32), state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["iso", "local"], generation: 1, askCount: 1 }, request: { priority: "normal", blocks: 0, choices: 2, details: 0, links: 0 } });

/**
 * A world of requests and their councils: `came` names, by the run that asked, what each council came to; `more` adds councils of
 * requests that wait no longer. The rows are joined to their records by the console's own reader, as a snapshot joins them.
 */
export async function councilWorld({ came = { "gh-2f6a": "split", "gh-7b21": "would", "gh-5401": "voting" }, over = {}, more = SETTLED(), rows = null, projects = ["api", "web", "docs"], council = API_COUNCIL, unread = false, snapshot = {} } = {}) {
  const redis = fakeCouncilRedis();
  const store = makeCouncilStore({ redis, now: () => NOW });
  const base = await needsSnapshot();
  const parked = rows ?? [...base.parked, VOTED];
  const { work } = await tasksSnapshot({ parked });
  for (const row of parked) if (Object.hasOwn(came, row.jobId ?? "")) { const got = CAME[came[row.jobId]](row, over[row.jobId]); assert.equal(await store.open(got.record, got.text), true); }
  for (const got of more) assert.equal(await store.open(got.record, got.text), true);
  const councils = makeCouncilReads({ redis, now: () => NOW });
  const read = await councils.ofRows(parked);
  const down = async () => { throw new Error("ECONNREFUSED"); };
  const s = {
    ...base, work, ...(unread ? { councilsUnreachable: true } : {}),
    parked: parked.map((row) => (!unread && read.has(councilIdOfRow(row)) ? { ...row, council: read.get(councilIdOfRow(row)) } : row)),
    projects: { projects: base.projects.projects.map((p) => (projects.includes(p.id) ? { ...p, council } : p)) }, ...snapshot,
  };
  return { snapshot: s, redis, store, councils: unread ? { ofProject: down, one: down, ofRows: down, settledOf: down, textsOf: down, forget: () => {} } : councils };
}

const USERS = Object.freeze({ operator: "ops", viewer: "watcher", agent: "agent-1" });
const VOTED_CHOICES = Object.freeze([{ key: "iso", label: "ISO 8601" }, { key: "local", label: "The reader's own" }]);
const VOTED_TEXT = Object.freeze({ [VOTED.question.id]: { text: "Which date format do exports use?", request: { recommendation: null } } });
/** Page `name` over a world, loaded and drawn for `role`: `{ html, data, query }`. Every panel it streams is checked to be the page's own. */
export async function drawWith(name, query, { world = null, role = "operator", readOnly = false, who = {}, texts = TASK_TEXTS, fleet = {}, run = null, live = false, flash = null } = {}) {
  const w = world ?? (await councilWorld());
  const s = w.snapshot;
  const words = { ...texts, ["c".repeat(64)]: { text: "Which site should host the changelog, docs or the main site?", request: {} }, ...VOTED_TEXT };
  const base = { ...needsFleet(s, { texts: words }), ...taskFleet(s, { texts: words }), approvalEnds: needsFleet(s).approvalEnds, councils: w.councils, ...fleet };
  const choices = base.questionChoices;
  base.questionChoices = async (ids) => { const got = await choices(ids); return ids.includes(VOTED.question.id) ? { ...got, choices: { ...got.choices, [VOTED.question.id]: VOTED_CHOICES } } : got; };
  const parsed = parsePageQuery(name, new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const deps = { fleet: base, now: () => NOW, deployment: { folder: "pi-dispatch" }, roadmap: { waiting: async () => ({ rows: [] }), placeOf: async () => ({ lane: null }), nowOf: async () => ({ rows: [] }) }, work: { ofItem: async (item) => (Object.hasOwn(RECORDS, item) ? { record: RECORDS[item] } : { none: true, item }), ofRun: async () => ({ record: RECORDS["github:acme/api#131"] }) }, ...(run === null ? {} : run) };
  const data = await loadPageData(name, parsed.query, deps, live ? { live: true, readOnly } : { role, readOnly, ...who });
  const ctx = { query: parsed.query, session: { name: USERS[role], role }, data, readOnly, theme: null, flash, maxStreams: 4 };
  const page = await renderPage(name, ctx);
  assert.equal(page.status, 200);
  for (const { id, html } of await pagePanels(name, ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `${name}: panel ${id}`);
  return { html: String(page.html), data, query: parsed.query, ctx };
}

const API131 = "item=github%3Aacme%2Fapi%23131";
const WEB415 = "item=github%3Aacme%2Fweb%23415";
const WEB540 = "item=github%3Aacme%2Fweb%23540";
const drawn = async (name, query, opts = {}) => (await drawWith(name, query, opts)).html;
const asked = async (came, over) => ({ world: await councilWorld({ came: { "gh-2f6a": came }, over: over === undefined ? {} : { "gh-2f6a": over } }) });

/** The goldens: the cards' story wherever a request is drawn, and one state of a council each on the task it is about. */
const STATES = Object.freeze({
  "needs-council.operator": () => drawn("parked", ""),
  "needs-council.viewer": () => drawn("parked", "", { role: "viewer" }),
  "needs-council-agent.viewer": () => drawn("parked", "", { role: "agent" }),
  "needs-council-read-only.operator": () => drawn("parked", "", { readOnly: true }),
  "needs-council-unread.operator": async () => drawn("parked", "", { world: await councilWorld({ unread: true }) }),
  "overview-council.operator": () => drawn("overview", ""),
  "overview-council.viewer": () => drawn("overview", "", { role: "viewer" }),
  "tasks-council.operator": () => drawn("tasks", `open=${WEB540.slice(5)}`),
  "tasks-council.viewer": () => drawn("tasks", "view=list", { role: "viewer" }),
  "task-council-split.operator": () => drawn("task", API131),
  "task-council-split.viewer": () => drawn("task", API131, { role: "viewer" }),
  "task-council-read-only.operator": () => drawn("task", API131, { readOnly: true }),
  "task-council-would.operator": () => drawn("task", WEB415),
  "task-council-advised.operator": async () => drawn("task", API131, await asked("advised")),
  "task-council-flagged.operator": async () => drawn("task", API131, await asked("flagged")),
  "task-council-capped.operator": async () => drawn("task", API131, await asked("capped")),
  "task-council-voting.operator": () => drawn("task", WEB540),
  "task-council-taken.operator": async () => drawn("task", API131, await asked("taken")),
  "tasks-council-advised.operator": async () => drawn("tasks", "", await asked("advised")),
  "needs-council-flagged.operator": async () => drawn("parked", "", await asked("flagged")),
  "needs-council-no-file.operator": async () => drawn("parked", "", { world: await councilWorld({ snapshot: { projects: { invalid: "x" } } }) }),
  // Let decide by a person (#1241): what was settled with nobody asked, a person's no to one, and a council that is back in shadow by itself.
  "needs-council-decides.operator": async () => drawn("parked", "", { world: await decidedWorld() }),
  "needs-council-decides.viewer": async () => drawn("parked", "", { world: await decidedWorld(), role: "viewer" }),
  "needs-council-decides-agent.viewer": async () => drawn("parked", "", { world: await decidedWorld(), role: "agent" }),
  "task-council-settled.operator": async () => drawn("task", "item=github%3Aacme%2Fapi%23118", { world: await goingOn() }),
  "task-council-settled.viewer": async () => drawn("task", "item=github%3Aacme%2Fapi%23118", { world: await goingOn(), role: "viewer" }),
  // Its run still in line: the same tile, and the Waitlists' Cancel under it.
  "task-council-line.operator": async () => drawn("task", "item=github%3Aacme%2Fapi%23118", { world: await inLine() }),
  "overview-council-settled.operator": async () => drawn("overview", "", { world: await inLine() }),
  "overview-council-settled.viewer": async () => drawn("overview", "", { world: await inLine(), role: "viewer" }),
  "task-council-voting.viewer": () => drawn("task", WEB540, { role: "viewer" }),
  "task-council-unread.operator": async () => drawn("task", API131, { world: await councilWorld({ unread: true }) }),
});
/** The run that goes on by what api's council settled on api#118. */
export const WENT_ON = "gh-council-3c90a1b2c3d4";
/** A request a council that decides settled by itself (#1241), `hours` ago, and `no` a person's no to it, in that way. */
export function settledBy({ name, item, project = "api", hours, runId = `gh-council-${hex(name).slice(0, 12)}`, no = null, unstopped = false, ...more }) {
  const { record, text: said } = settled({ name, item, project, hours, choice: null, council: DECIDING, ...more });
  return { record: { ...record, outcomes: ["settled"], settled: { at: record.endedAt + 2000, runId }, person: no === null ? null : { choice: null, by: "person", at: record.endedAt + 20 * MIN, ended: no, agreed: false }, ...(unstopped ? { unstopped: { at: record.endedAt + 20 * MIN } } : {}) }, text: said };
}
/**
 * A world whose councils a person let decide: api's, which settled a raise on api#118 and one on api#109 that a person then said no to, and web's, which fell below its bar
 * and is back in shadow by itself, written by the worker's own switch.
 */
export async function decidedWorld({ snapshot = {}, more = [settledBy({ name: "api-118", item: "api#118", hours: 1, runId: WENT_ON }), settledBy({ name: "api-109", item: "api#109", hours: 20, no: "steered" })] } = {}) {
  const world = await councilWorld({ came: {}, council: DECIDING, more, snapshot });
  // Which councils settled on an item, as `takeSettle` keeps it beside the settle.
  for (const { record } of more) world.redis.zsets.set(`council:settled:i:${hex(record.request.item.toLowerCase())}`, new Map([[record.id, record.settled.at]]));
  const switches = makeCouncilSwitches({ redis: world.redis, now: () => NOW - 26 * HOUR });
  for (const id of ["api", "web"]) {
    const entry = world.snapshot.projects.projects.find((p) => p.id === id);
    const proof = Array.from({ length: 10 }, (_, i) => ({ id: hex(`${id} proof ${i}`), at: NOW - (30 + i) * HOUR, ...identityOf(entry), settles: true, look: true, ask: hex(`${id} ask ${i}`), outcomes: ["would-settle"], person: { agreed: true } }));
    assert.equal((await switches.open({ project: entry, records: proof, by: "ops", uncapped: [] })).ok, true);
    if (id === "web") for (const n of [1, 2]) await switches.count({ project: id, id: hex(`web miss ${n}`), at: NOW - 27 * HOUR + n, agreed: false, ask: hex(`web miss ${n}`), ...identityOf(entry) });
  }
  return world;
}
/** The same while that run is at work on api#118, as the board and the task's page read it. */
async function goingOn(over = {}) {
  const base = await needsSnapshot();
  const { work, active } = await tasksSnapshot({ parked: base.parked, running: [{ jobId: WENT_ON, queue: "pi-jobs", target: "acme/api#118", kind: "github", flow: "fix", project: "api", host: "mini1", triggerIndex: 1, startedAt: ago(56 * MIN) }] });
  return decidedWorld({ snapshot: { work, active }, ...over });
}

/** The same with that run in line behind a busy slot. */
export async function inLine(over = {}) {
  const base = await needsSnapshot();
  const { work, active, waiting } = await tasksSnapshot({ parked: base.parked, waiting: [waitRow({ jobId: WENT_ON, item: "github:acme/api#118", project: "api", state: "waiting", bucket: "slot", queue: "pi-jobs", queuedAt: ago(4 * MIN), attemptsMade: 0, stalled: 0 })] });
  return decidedWorld({ snapshot: { work, active, waiting }, ...over });
}

export const COUNCIL_REQUEST_DRAW = STATES;
export const COUNCIL_REQUEST_STATES = Object.freeze(Object.keys(STATES));
