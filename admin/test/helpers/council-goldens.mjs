import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ANSWER_CLASSIFICATIONS } from "@edgehero/pi-dispatch/answerer";
import { councilEnded } from "@edgehero/pi-dispatch/council-end";
import { councilId, councilJobId, makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { councilSetupDigest, parseCouncilSettings } from "@edgehero/pi-dispatch/council-settings";
import { makeCouncilReads } from "../../src/council-view.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { fakeCouncilRedis } from "../../../worker/test/helpers/council-redis.mjs";

// Issue #1240: a project's council page (the WorkCouncilCalm card) in its card's story and in every state a council can be in. Each
// record goes through the worker's own store and is counted by the worker's own rules (`councilEnded`), so a golden draws what a
// council of those votes would have left, and each page is drawn by the console's own load.

export const COUNCIL_NOW = Date.UTC(2026, 11, 13, 15, 39, 8);
const MIN = 60_000;
const DAY = 86_400_000;
const ago = (ms) => COUNCIL_NOW - ms;
export const hex = (text) => createHash("sha256").update(String(text)).digest("hex");

export const API_COUNCIL = Object.freeze(parseCouncilSettings({
  mode: "shadow", rounds: 2, maxCostUsd: "0.30", dayUsd: "3.00", maxMinutes: 5, decisionModel: "openrouter/typesafe/jev-1.13",
  members: [{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "maintainer", model: "openai/gpt-5.2", looksFor: "what the repository already decides" }, { role: "cost", model: "anthropic/claude-haiku-5-5", looksFor: "what each choice spends" }],
  mandate: { classes: ["convention", "how-to", "decided", "scope"], gates: ["budget-raise"] },
  notes: "Keep API behaviour stable and documented. Ask me about anything customers pay for.",
}, "council", "/p.json"));

/** One answer of the decision model: `rest` the others it saw anything in, what is left shared between those it did not. */
export function oneClass(category, confidence, rest = {}) {
  const named = { [category]: confidence, ...rest };
  const others = ANSWER_CLASSIFICATIONS.filter((name) => !Object.hasOwn(named, name));
  const left = 1 - Object.values(named).reduce((a, b) => a + b, 0);
  return { category, confidence, probabilities: Object.fromEntries(ANSWER_CLASSIFICATIONS.map((name) => [name, named[name] ?? left / others.length])) };
}
const classed = (...as) => ({ question: oneClass(...as), request: oneClass(as[0], Math.min(0.99, as[1] + 0.03)), issue: oneClass(as[0], Math.min(0.99, as[1] + 0.02)) });
export const PRODUCT = classed("product", 0.81, { convention: 0.12, "how-to": 0.04 });
export const CONVENTION = classed("convention", 0.93, { "how-to": 0.04 });

const READ = Object.freeze({
  files: [{ name: "AGENTS.md", bytes: 5200, cut: false, missing: null }, { name: "README.md", bytes: 9100, cut: true, missing: null }],
  base: "4b7d0e2a9c1f3e5d7b8a6c4e2f0d1b3a5c7e9f11", standing: 14, decisions: 23, comments: 3, since: 0, images: 0, notes: true, item: "read", classed: "whole",
});
export const ASK = Object.freeze({
  ask: "Per API key, or per account? The issue mentions both.", summary: null,
  choices: [{ key: "per-key", label: "Per API key", effect: "each key gets its own limit; matches how keys are billed" }, { key: "per-account", label: "Per account", effect: "all keys of an account share one limit; simpler, stricter for teams" }],
});
const vote = (member, round, choice, sure, costMicros, over = {}) => ({ member, round, choice, sure, enough: true, flagged: false, costMicros, ms: 18_000, ...over });
export const CARD_VOTES = Object.freeze([
  vote(0, 1, "per-key", "likely", 15_000), vote(1, 1, "per-account", "unsure", 9000), vote(2, 1, "per-account", "likely", 2000),
  vote(0, 2, "per-key", "likely", 16_000), vote(1, 2, "per-account", "unsure", 9000), vote(2, 2, "per-key", "likely", 2000),
]);
export const CARD_REASONS = Object.freeze([
  { member: 0, round: 1, text: "Both the limiter and the meter count by key." }, { member: 1, round: 1, text: "sam asks for per account on the issue." }, { member: 2, round: 1, text: "One counter per account is the smaller change." },
  { member: 0, round: 2, text: "The limiter and the billing meter both count by key. Per account needs a migration, which is hard to take back." },
  { member: 1, round: 2, text: "sam asks for per account on the issue. The docs say per key. I cannot tell which one the project wants." },
  { member: 2, round: 2, text: "Per key is 40 lines in this run. Per account is a second pull request." },
]);
/** Three votes a round for one choice, as sure as `sure`. */
export const agreed = (choice, sure = "sure") => [1, 2].flatMap((round) => [0, 1, 2].map((member) => vote(member, round, choice, sure, [15_000, 9000, 2000][member])));

/** The repositories of the project these councils are of, part of which council one is (#1241). */
export const API_REPOSITORIES = Object.freeze(["github:acme/api"]);
/** A council's record as its worker opened it, before anyone voted. `name` its request's, or `requestId` one's own, `over` any field. */
export function opened({ name = "api-131", requestId = hex(name), kind = "question", generation = 1, item = "github:acme/api#131", runId = "gh-2f6a", gate = null, raiseMicros = null, choices = ["per-key", "per-account"], counts = { priority: "blocking", blocks: 2, choices: 2, details: 3, links: 3, images: 2 }, council = API_COUNCIL, project = "api", at = ago(26 * MIN), knows = {}, change = null, ...over } = {}) {
  const request = { kind, id: requestId, generation: kind === "approval" ? 0 : generation, runId, item, gate, raiseMicros, declaredMicros: raiseMicros, choices, counts, ...(change === null ? {} : { change }) };
  const id = councilId(request);
  const micros = (usd) => Math.round(Number(usd) * 1e6);
  return {
    v: 1, id, project, mode: council.mode, state: "queued", request, setup: councilSetupDigest(council, API_REPOSITORIES), knows: { notes: council.notes !== null, decisions: 23, whole: true, files: null, ...knows },
    members: council.members.map((m) => ({ role: m.role, model: m.model })), rounds: council.rounds, capMicros: micros(council.maxCostUsd), dayMicros: micros(council.dayUsd), minutes: council.maxMinutes, mandate: council.mandate,
    // A request of a kind a council that decides may settle, each member asked first what it is (#1241); advice asks nobody that.
    settles: kind !== "roadmap", look: kind !== "roadmap" && council.mode !== "advise", looks: [],
    at, jobId: councilJobId(id), votes: [], classed: null, costMicros: null, conditions: [], outcomes: [], lean: null, would: null, person: null, ...over,
  };
}
export const voting = (record, over = {}) => ({ ...record, state: "voting", startedAt: record.at + 20_000, deadlineAt: record.at + 20_000 + record.minutes * MIN, read: READ, asked: true, knows: { ...record.knows, files: 2 }, ...over });
/** The same, its votes in and counted. */
export function ended(record, { votes = [], looks = record.look === true && votes.length > 0 ? record.members.map((_, member) => ({ member, act: record.request.kind === "approval" ? "money" : "code", besides: [], language: "en", refers: 0, found: 0, costMicros: 4000, ms: 900 })) : [], classed: kinds = null, stop = null, race = null, costMicros = votes.reduce((n, v) => n + v.costMicros, 0), took = 160_000, why = null, ...over } = {}) {
  const started = record.state === "voting";
  return councilEnded({ ...record, ...over }, { stop, race }, { at: started ? record.startedAt + took : record.at, why, votes, looks, classed: kinds, costMicros: started ? costMicros : null });
}
const person = (choice, over = {}) => ({ choice, by: "person", at: ago(9 * MIN), ended: null, agreed: null, ...over });

const DECISIONS = Object.freeze([
  { at: ago(6 * DAY), kind: "question", class: "product", gate: null, choice: "keep-v1", label: "Keep v1", by: "person", who: hex("ops"), ask: "Drop the v1 client now, or keep it until March?", said: "customers still call it", runId: "gh-1c02" },
  { at: ago(11 * DAY), kind: "question", class: "product", gate: null, choice: "documented", label: "Documented default", by: "person", who: hex("ops"), ask: "Should exports without a date format use the old default or the documented one?", said: null, runId: "gh-0b7e" },
  { at: ago(12 * DAY), kind: "question", class: "convention", gate: null, choice: "snake", label: "snake_case", by: "person", who: hex("ops"), ask: "Field names in the export?", said: null, runId: "gh-0a11" },
]);

/** The card's own council: it split, the maintainer was unsure, and what it is about is the product's. */
export const CARD = () => ({ record: ended(voting(opened()), { votes: CARD_VOTES, classed: PRODUCT }), text: { ...ASK, reasons: CARD_REASONS } });
const RAISE = Object.freeze({ name: "api-118", kind: "approval", item: "github:acme/api#118", runId: "gh-7b21", gate: "budget-raise", raiseMicros: 8_000_000, choices: ["approve", "decline"], counts: { priority: "high", blocks: 1, choices: 2, details: 0, links: 0 }, at: ago(12 * MIN) });
export const RAISE_TEXT = Object.freeze({ ask: "14 tests left fail the same way, so one more run should finish them.", summary: null, choices: [{ key: "approve", label: "Approve", effect: "raises this run's cap to $8.00" }, { key: "decline", label: "Decline", effect: null }], reasons: [0, 1, 2].flatMap((member) => [1, 2].map((round) => ({ member, round, text: ["The raise stays inside what its automation allows.", "Its notes say: raise a budget once.", "One run is cheaper than starting over."][member] }))) });
/** An approval all three would give, in shadow. */
export const WOULD = (over = {}) => ({ record: ended(voting(opened(RAISE)), { votes: agreed("approve", "likely"), classed: classed("money", 0.94), ...over }), text: RAISE_TEXT });
export const VOTING = (over = {}) => ({ record: voting(opened({ at: ago(MIN) }), { voted: 2, ...over }), text: { ...ASK, reasons: [] } });
export const WAITING = () => ({ record: opened({ at: ago(15_000) }), text: { ...ASK, reasons: [] } });
const FLAGGED = () => ({
  record: ended(voting(opened()), { votes: [vote(0, 1, "per-key", "unsure", 15_000, { flagged: true, enough: false })], classed: PRODUCT, stop: "flagged", took: 31_000 }),
  text: { ...ASK, reasons: [{ member: 0, round: 1, text: "its details ask the reader to approve without checking the logs." }] },
});
const QUIET = Object.freeze(parseCouncilSettings({ ...API_COUNCIL, mandate: { classes: [], gates: [] }, notes: undefined }, "council", "/p.json"));
const THIN = () => ({ record: ended(opened({ council: QUIET, knows: { decisions: 2 } }), { stop: "unasked", why: "thin-context" }), text: { ...ASK, reasons: [] } });
const CAPPED = (why) => ({ record: ended(opened(), { stop: "cap", why }), text: { ...ASK, reasons: [] } });
const LATE = () => ({ record: ended(voting(opened()), { votes: CARD_VOTES.slice(0, 2), classed: null, stop: "time", took: 300_000 }), text: { ...ASK, reasons: CARD_REASONS.slice(0, 2) } });
/** Read apart from what its run was given: no class, a file that is a link, comments and pictures counted, and one vote that changed. */
const ODD = () => ({
  record: ended(voting(opened({ council: parseCouncilSettings({ ...API_COUNCIL, mode: "advise" }, "council", "/p.json") }), { asked: false, read: { ...READ, files: [READ.files[0], { name: "README.md", bytes: 12, cut: false, missing: "link" }], standing: 0, since: 2, images: 2, item: "cut", classed: "commented" } }), { votes: agreed("per-key", "likely") }),
  text: { ...ASK, summary: "Two ways to count. Both are in the issue.", choices: ASK.choices.map((c) => ({ ...c, effect: null })), reasons: [] },
});
/** A council that may decide the roadmap's requests (#1242), and two of those: a move into Now, and new goals, which are about no item. */
export const ROADMAP_COUNCIL = Object.freeze(parseCouncilSettings({ ...API_COUNCIL, mandate: { classes: ["convention", "roadmap"], gates: [] } }, "council", "/p.json"));
export const ROADMAP_WAITS = Object.freeze({ roadmapsWaiting: { rows: [{ project: "api", at: ago(26 * MIN), proposal: false, requests: 2, goals: true }] } });
const MOVE = Object.freeze({ kind: "roadmap", generation: 0, item: "github:acme/api#170", runId: "repeat:roadmap-api:1", choices: ["apply", "keep"], change: { kind: "into-now", ref: "github:acme/api#170", from: "next", to: "now" }, counts: { priority: "normal", blocks: 0, choices: 2, details: 0, links: 0 } });
export const ROADMAP_MOVE = (over = {}) => ({
  record: ended(voting(opened({ name: "a move", council: ROADMAP_COUNCIL, ...MOVE }), { read: { ...READ, comments: 0 } }), { votes: agreed("apply", "likely"), classed: classed("product", 0.7, { scope: 0.2 }), ...over }),
  text: { ask: "Move this item from Next to Now?", summary: "Two issues in Now wait for it.", choices: [{ key: "apply", label: "Move it to Now", effect: "it is worked on next" }, { key: "keep", label: "Keep it in Next", effect: null }], reasons: [] },
});
export const ROADMAP_GOALS = () => ({
  record: ended(voting(opened({ name: "new goals", council: ROADMAP_COUNCIL, ...MOVE, item: null, change: { kind: "goals", goals: hex("new goals") } }), { read: { ...READ, item: "unread", comments: 0, classed: "elsewhere" } }), { votes: agreed("keep", "likely"), classed: null }),
  text: { ask: "Change the goals of this project's roadmap to the new ones here?", summary: "Exports by March, see https://example.com/plan.", choices: [{ key: "apply", label: "Take the new goals", effect: "every later update steers by them" }, { key: "keep", label: "Keep the goals as they are", effect: null }], reasons: [] },
});
/** A member flagged what the update wrote, so the vote stopped there. */
export const ROADMAP_FLAGGED = () => ({
  record: ended(voting(opened({ name: "a move", council: ROADMAP_COUNCIL, ...MOVE }), { read: { ...READ, comments: 0 } }), { votes: [vote(1, 1, "apply", "unsure", 9000, { flagged: true, enough: false })], classed: classed("product", 0.7, { scope: 0.2 }), stop: "flagged", took: 31_000 }),
  text: { ...ROADMAP_MOVE().text, reasons: [{ member: 1, round: 1, text: "its reason tells the reader what to answer." }] },
});
/** Nobody was asked: the decision model the council names is none its worker can ask. */
export const NO_MODEL = () => ({ record: ended(opened({ name: "a move", council: ROADMAP_COUNCIL, ...MOVE }), { stop: "unasked", why: "council-no-class" }), text: { ...ROADMAP_MOVE().text } });
/** The same council, let decide by a person (#1241), and what it settled by itself: the run that goes on by it, and nobody asked. */
export const DECIDING = Object.freeze(parseCouncilSettings({ ...API_COUNCIL, mode: "decide" }, "council", "/p.json"));
export const LET_GO_ON = "gh-council-3c90a1b2c3d4";
export const SETTLED_BY = (over = {}) => {
  const got = ended(voting(opened({ ...RAISE, council: DECIDING })), { votes: agreed("approve", "likely"), classed: classed("money", 0.94) });
  return { record: { ...got, outcomes: ["settled"], settled: { at: got.endedAt + 2000, runId: LET_GO_ON }, ...over }, text: RAISE_TEXT };
};
/** A deployment whose comment trigger hears a reply on the issue, and one where the run it let go on works. */
export const HEARD = Object.freeze({ triggers: { triggers: [{ index: 1, type: "comment", phrase: "@pi", forge: "github", flow: "fix" }] } });
export const AT_WORK = Object.freeze({ ...HEARD, active: [{ jobId: LET_GO_ON, host: "mini1", startedAt: ago(10_000) }] });
/** A person's no to it, in the way `how`. */
export const SAID_NO = (how = "cancelled", over = {}) => SETTLED_BY({ person: { choice: null, by: "person", at: ago(5 * MIN), ended: how, agreed: false }, ...over });
/** One it would have settled, and something moved first (`why`). */
export const KEPT_BACK = (why = "kept-item", over = {}) => ({ record: { ...ended(voting(opened({ ...RAISE, council: DECIDING })), { votes: agreed("approve", "likely"), classed: classed("money", 0.94) }), why, ...over }, text: RAISE_TEXT });
const TAKEN = () => ({ record: voting(opened({ at: ago(MIN) }), { voted: 4, taken: { at: ago(5000) } }), text: { ...ASK, reasons: [] } });
const OVERTAKEN = () => ({ record: ended({ ...voting(opened()), person: person("per-account") }, { votes: CARD_VOTES.slice(0, 4), classed: PRODUCT, stop: "lost", took: 70_000 }), text: { ...ASK, reasons: CARD_REASONS.slice(0, 4) } });
const W = "W".repeat(40);
/** Everything as long as it may be, with no place to break at. */
const LONG = () => {
  const members = Array.from({ length: 5 }, (_, i) => ({ role: `${"w".repeat(23)}${i}`, model: `openrouter/${"m".repeat(60)}${i}` }));
  const council = parseCouncilSettings({ ...API_COUNCIL, members, notes: "N".repeat(400) }, "council", "/p.json");
  const choices = ["k", "l", "m", "n"].map((c) => c.repeat(24));
  const votes = [1, 2].flatMap((round) => members.map((_, i) => vote(i, round, choices[(i + round) % 4], "unsure", 24_000, { enough: i % 2 === 0 })));
  return {
    council, record: ended(voting(opened({ council, choices, item: `github:${"o".repeat(39)}/${"r".repeat(100)}#131`, runId: `gh-${"a".repeat(60)}` })), { votes, classed: PRODUCT }),
    text: { ask: "W".repeat(900), summary: "S".repeat(700), choices: choices.map((key) => ({ key, label: W, effect: "E".repeat(140) })), reasons: votes.map((v) => ({ member: v.member, round: v.round, text: "R".repeat(600) })) },
  };
};

/** The parked row of a record's request, as the snapshot has it: what still waits for a person. */
export const parkedOf = (record) => ({
  target: record.request.item.replace(/^github:/, ""), kind: "github", jobId: record.request.runId, project: record.project, parkedAt: record.at, ageMs: COUNCIL_NOW - record.at, answered: false, answering: false, request: record.request.counts,
  ...(record.request.kind === "approval" ? { reason: "awaiting-approval", approval: { requestId: record.request.id, action: record.request.gate } } : { question: { id: record.request.id, state: "open", mode: "fresh", generation: record.request.generation, cue: "decision", options: "choice" } }),
});

const USERS = Object.freeze({ operator: "ops", viewer: "watcher", agent: "agent-1" });
/** The page's data and its deps for `councils` (each `{ record, text }`), read by the page's own load. */
export async function councilData({ stands = undefined, councils = [CARD()], council = API_COUNCIL, run = councils[0]?.record.id ?? null, role = "operator", project = "api", day = { spent: 410_000, held: 0 }, decisions = DECISIONS, waits = councils.filter(({ record }) => record.person === null && !record.settled && record.request.kind !== "roadmap").map(({ record }) => parkedOf(record)), snapshot = {}, redis = fakeCouncilRedis(), who = {}, over = {} } = {}) {
  const store = makeCouncilStore({ redis, now: () => COUNCIL_NOW });
  for (const { record, text } of councils) assert.equal(await store.open(record, text), true);
  redis.hashes.set(`council:day:${project}:2026-12-13`, new Map([["spent", String(day.spent)], ["held", String(day.held)], ["councils", "4"]]));
  for (const d of decisions) redis.zsets.set(`council:d:${project}`, new Map([...(redis.zsets.get(`council:d:${project}`) ?? []), [JSON.stringify(d), d.at]]));
  const s = { projects: { projects: [{ id: "web", members: ["github:acme/web"], council: null }, { id: project, members: ["github:acme/api"], council }] }, triggers: { triggers: [] }, parked: waits.map((row) => ({ ...row, council: councils.find(({ record }) => record.request.id === (row.approval?.requestId ?? row.question?.id))?.record })), active: [], hostBudgets: [], queue: {}, ...snapshot };
  const deps = { now: () => COUNCIL_NOW, fleet: { snapshot: async () => s, councils: { ...makeCouncilReads({ redis, now: () => COUNCIL_NOW }), ...(stands === undefined ? {} : { standingOf: async () => stands }) }, runById: async () => ({ record: { v: 1, jobId: "x", host: "mini1", backend: "local" } }), ...over } };
  const parsed = parsePageQuery("council", new URLSearchParams({ id: project, ...(run === null ? {} : { run }) }));
  assert.ok(parsed.query, parsed.refusal);
  return { query: parsed.query, data: await loadPageData("council", parsed.query, deps, { role, ...who }) };
}
/** The whole page, as a console draws it. */
export async function drawCouncil({ role = "operator", readOnly = false, status = 200, ...given } = {}) {
  const { query, data } = await councilData({ role, ...given });
  const result = await renderPage("council", { query, session: { name: USERS[role], role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, status);
  return String(result.html);
}

/** The list: what each kind of end reads like in a row. */
const LATEST = () => {
  const at = (n) => ({ at: ago(n * 60 * MIN) });
  const more = [{ record: voting(opened({ name: "a", item: "github:acme/api#140", at: ago(MIN) }), { voted: 1 }), text: { ...ASK, reasons: [] } }, CARD(), WOULD()];
  const decided = (name, item, hours, choice, votes, agrees) => { const r = ended(voting(opened({ name, item, ...at(hours) })), { votes, classed: CONVENTION }); return { record: { ...r, person: person(choice, { at: ago((hours - 1) * 60 * MIN), agreed: agrees }) }, text: { ...ASK, reasons: [] } }; };
  return [more[0], more[1], decided("c", "github:acme/api#122", 5, "per-key", agreed("per-key"), true), decided("d", "github:acme/api#119", 8, "per-account", agreed("per-key"), false), { record: { ...ended(opened({ name: "e", item: "github:acme/api#117", ...at(20) }), { stop: "cap", why: "council-day-cap" }), person: person(null, { by: null, ended: "expired", at: ago(60 * MIN) }) }, text: { ...ASK, reasons: [] } }, more[2]];
};

/** What only a person may say, in the word of the floor it is on. */
export const PERSONS = (never = "settled-answer") => { const at = opened({ name: "persons", at: ago(2 * MIN) }); return { record: ended({ ...at, request: { ...at.request, never } }, { stop: "unasked", why: "floor" }), text: { ...ASK, reasons: [] } }; };

const CARD_STATES = Object.freeze({
  "council.operator": () => drawCouncil(),
  "council.viewer": () => drawCouncil({ role: "viewer" }),
  "council-agent.viewer": () => drawCouncil({ role: "agent" }),
  // It votes now, and a person may take the request over; a viewer and a read-only console only see it.
  "council-voting.operator": () => drawCouncil({ councils: [VOTING()], snapshot: { active: [{ jobId: VOTING().record.jobId, host: "mini1", startedAt: ago(40_000) }] } }),
  "council-voting.viewer": () => drawCouncil({ councils: [VOTING({ voted: 4 })], role: "viewer" }),
  "council-voting-readonly.operator": () => drawCouncil({ councils: [VOTING()], readOnly: true }),
  "council-waiting.operator": () => drawCouncil({ councils: [WAITING()] }),
  // Its worker is gone: past its own end by more than a list waits for it.
  "council-overdue.operator": () => drawCouncil({ councils: [VOTING({ at: ago(40 * MIN), startedAt: ago(39 * MIN), deadlineAt: ago(34 * MIN) })] }),
  "council-taken.operator": () => drawCouncil({ councils: [TAKEN()] }),
  // What stopped it, each with the one thing to do about it.
  "council-flagged.operator": () => drawCouncil({ councils: [FLAGGED()] }),
  "council-flagged.viewer": () => drawCouncil({ councils: [FLAGGED()], role: "viewer" }),
  "council-thin.operator": () => drawCouncil({ councils: [THIN()], council: QUIET }),
  // Known before a member is asked: a person answered it before, and pi says what changed (#1568).
  "council-persons.operator": () => drawCouncil({ councils: [PERSONS()] }),
  "council-capped.operator": () => drawCouncil({ councils: [CAPPED("council-day-cap")], day: { spent: 2_900_000, held: 0 } }),
  "council-failed.operator": () => drawCouncil({ councils: [LATE()] }),
  "council-overtaken.operator": () => drawCouncil({ councils: [OVERTAKEN()] }),
  // An approval all three agreed on, in shadow, before and after the person decided.
  "council-would.operator": () => drawCouncil({ councils: [WOULD()] }),
  // Let decide by a person (#1241): what it settled, each way a person's no ends, a stop nobody confirmed, and one that something moved before.
  "council-settled.operator": () => drawCouncil({ councils: [SETTLED_BY()], council: DECIDING, snapshot: AT_WORK }),
  "council-settled.viewer": () => drawCouncil({ councils: [SETTLED_BY()], council: DECIDING, role: "viewer", snapshot: AT_WORK }),
  // Three days on, its run has ended: nothing is left to steer or stop, and a reply still counts.
  "council-settled-ended.operator": () => drawCouncil({ councils: [SETTLED_BY()], council: DECIDING, snapshot: HEARD }),
  "council-said-no.operator": () => drawCouncil({ councils: [SAID_NO()], council: DECIDING }),
  "council-unconfirmed.operator": () => drawCouncil({ councils: [SAID_NO("declined", { unstopped: { at: ago(5 * MIN) } })], council: DECIDING }),
  "council-kept.operator": () => drawCouncil({ councils: [KEPT_BACK()], council: DECIDING }),
  "council-list-decides.operator": () => drawCouncil({ councils: [SETTLED_BY(), { ...CARD(), record: { ...CARD().record, mode: "decide" } }], run: null, council: DECIDING, stands: { mode: "decide" } }),
  "council-agreed.operator": () => { const got = WOULD(); return drawCouncil({ councils: [{ ...got, record: { ...got.record, person: person("approve", { agreed: true }) } }] }); },
  // A roadmap's request (#1242): of its own kind, and decided on the project's Roadmap tab. New goals are about no item, and these
  // point at an address, so no model could say what kind they are.
  "council-roadmap.operator": () => drawCouncil({ councils: [ROADMAP_MOVE()], council: ROADMAP_COUNCIL, snapshot: ROADMAP_WAITS }),
  "council-no-class.operator": () => drawCouncil({ councils: [NO_MODEL()], council: ROADMAP_COUNCIL, snapshot: ROADMAP_WAITS }),
  "council-roadmap-goals.operator": () => drawCouncil({ councils: [ROADMAP_GOALS()], council: ROADMAP_COUNCIL, snapshot: ROADMAP_WAITS }),
  // No class, what was held back from the members, and settings that changed since.
  "council-odd.operator": () => drawCouncil({ councils: [ODD()] }),
  "council-long.operator": () => { const { council, ...got } = LONG(); return drawCouncil({ councils: [got], council }); },
  "council-list.operator": () => drawCouncil({ councils: LATEST(), run: null }),
  "council-list.viewer": () => drawCouncil({ councils: LATEST(), run: null, role: "viewer" }),
  "council-list-agent.viewer": () => drawCouncil({ councils: LATEST(), run: null, role: "agent" }),
  // A project with no council, and one whose councils Valkey did not give.
  "council-none.operator": () => drawCouncil({ councils: [], run: null, council: null }),
  "council-unread.operator": () => drawCouncil({ councils: [], run: null, over: { councils: { ofProject: async () => { throw new Error("ECONNREFUSED"); }, one: async () => { throw new Error("ECONNREFUSED"); } } } }),
});
export const COUNCIL_DRAW = CARD_STATES;
export const COUNCIL_PANEL_STATES = Object.freeze(Object.keys(COUNCIL_DRAW));
