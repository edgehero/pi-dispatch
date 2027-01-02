/**
 * The goals' two pages (issue #1674, the WorkGoals and WorkGoalPage cards), each state as the whole page. The goals are stored records over sample projects and roadmaps; how each
 * stands, what each needs and what is counted is what the worker's own rules make of them (`goal-reads.mjs`). What happened is written here as the store holds it.
 */
import { GOAL_SWITCHES, aboutNow } from "@edgehero/pi-dispatch/goals-draft";
import { askedNow, decisionsOf } from "@edgehero/pi-dispatch/roadmap-decisions";
import { decisionsShown } from "../../src/roadmap-view.mjs";
import { makeGoalsAsked } from "../../src/goals-asked.mjs";
import { makeGoalsDraftService } from "../../src/goals-draft-view.mjs";
import { goalRead, goalsDeps } from "./goal-reads.mjs";
import { drawProjectPage, PAGES_NOW, projectDeps } from "./project-page-goldens.mjs";
import { mainCheckOver, makeStates } from "./main-check-states.mjs";
import { PROGRESS_OF } from "./progress-world.mjs";
import { BROKEN } from "./project-progress-goldens.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
export const ago = (days, hours = 0) => PAGES_NOW - days * DAY - hours * HOUR;
export const dayOn = (n) => new Date(PAGES_NOW + n * DAY).toISOString().slice(0, 10);
export const gh = (repo, n) => `github:acme/${repo}#${n}`;
export const ID = Object.freeze(Object.fromEntries(["launch", "exports", "invoices", "vat", "checkout", "signin", "self", "fast", "docs", "answers", "old"].map((name, i) => [name, `g${String(i + 1).padStart(12, "0")}`])));
const goal = (name, words, day, more = {}) => ({ v: 1, id: ID[name], name: words, ...(day !== null && { day: dayOn(day) }), helps: [], projects: [], parts: [], made: { at: ago(60), by: "sam", role: "person" }, ...more });

export const GOALS = Object.freeze([
  goal("launch", "Billing launch", 37, { why: "Customers pay for their exports, and every invoice is right." }),
  goal("self", "Customers help themselves", 82, { why: "Customers make, plan and find an export without asking us." }),
  goal("exports", "Exports are stable", 16, { why: "Every export finishes or says why, also when many ask at once.", helps: [ID.launch, ID.self], parts: [{ project: "api", part: "exports" }, { project: "api", part: "rate-limits" }] }),
  goal("invoices", "Invoices are right", 34, { helps: [ID.launch] }),
  goal("vat", "Every invoice has its VAT", 27, { helps: [ID.invoices], parts: [{ project: "billing", part: "invoices" }] }),
  goal("checkout", "Checkout works", 30, { helps: [ID.launch], parts: [{ project: "web", part: "checkout" }] }),
  goal("signin", "Customers can sign in", null, { helps: [ID.launch, ID.self], parts: [{ project: "web", part: "sign-in" }] }),
  goal("answers", "Customers find the answer", null, { helps: [ID.self], projects: ["docs"] }),
  goal("fast", "Pages load in a second", 6, { label: "speed" }),
  goal("old", "The old importer is gone", 20, { ended: { at: ago(9), by: "alice", role: "person" } }),
]);
export const road = (repo, { now = [], next = [], later = [], blocked = {}, forecast = {} }) => {
  const refs = [...now, ...next, ...later];
  const lanes = (list) => list.map((n) => gh(repo, n));
  return {
    current: { roadmap: { version: 1, project: repo, lanes: { now: lanes(now), next: lanes(next), later: lanes(later), notPlanned: [] }, why: {}, forecast: Object.fromEntries(Object.entries(forecast).map(([n, [start, days]]) => [gh(repo, n), { start: dayOn(start), days }])), waits: {}, dependsOn: {} } },
    facts: { at: new Date(ago(0, 2)).toISOString(), cut: false, repos: [{ member: `github:acme/${repo}`, state: "read", done: "read" }], done: [], items: refs.map((n) => ({ ref: gh(repo, n), member: `github:acme/${repo}`, kind: "issue", draft: false, updatedAt: ago(0, 1), blockedBy: (blocked[n] ?? []).map((x) => gh(repo, x)) })) },
  };
};
const PROJECTS = Object.freeze([
  { id: "api", progress: PROGRESS_OF.api, members: ["github:acme/api"], roadmap: { mode: "keep" } }, { id: "web", name: "Web app", progress: PROGRESS_OF.web, members: ["github:acme/web"], roadmap: { mode: "keep" } },
  { id: "billing", progress: PROGRESS_OF.billing, members: ["github:acme/billing"], roadmap: { mode: "keep" } }, { id: "docs", members: ["github:acme/docs"], roadmap: { mode: "keep" } },
]);
const ROADMAPS = Object.freeze({
  api: road("api", { now: [131, 158, 159], next: [163, 170], later: [97], blocked: { 163: [131], 170: [158] }, forecast: { 131: [0, 3], 158: [-1, 6], 159: [0, 2], 163: [5, 4], 170: [6, 5] } }),
  web: road("web", { now: [520], next: [415], forecast: { 520: [0, 9], 415: [9, 6] } }),
  billing: road("billing", { now: [261], next: [270], forecast: { 261: [0, 8], 270: [8, 9] } }), docs: road("docs", { next: [77] }),
});
const role = (by) => ({ by, role: "person", at: ago(20) });
const SET = Object.freeze({ ...Object.fromEntries([131, 158, 163, 170].map((n) => [gh("api", n), { goal: ID.exports, ...role("sam") }])), [gh("api", 159)]: { goal: null, ...role("sam") }, [gh("web", 520)]: { goal: ID.fast, ...role("sam") }, [gh("billing", 261)]: { goal: ID.vat, ...role("sam") }, [gh("billing", 270)]: { goal: ID.invoices, ...role("sam") } });
/** A part: what it is and since when, since when it works without a break, and the last test of main that passed for it (`partHolds`). */
const part = (state, days, works = null, passed = null) => ({ state, since: ago(days), works: works === null ? null : ago(works), passed: passed === null ? null : ago(passed) });
const PARTS = Object.freeze({ "api/exports": part("works", 40, 40, 1), "api/rate-limits": part("building", 12), "billing/invoices": part("building", 30), "web/checkout": part("works", 2, 2, 1), "web/sign-in": part("proven", 51, 58, 1) });
const kept = (state, since, spans, more = {}) => ({ v: 2, at: ago(0, 1), state, since, steps: null, slack: 0, began: true, day: null, spans, parts: {}, holds: [], path: {}, own: {}, lates: false, ...more });
const KEPT = Object.freeze({
  [ID.launch]: kept("waits", ago(0, 5), [["work", ago(66)], ["waits", ago(0, 5)]]), [ID.self]: kept("waits", ago(0, 5), [["work", ago(66)], ["waits", ago(0, 5)]]), [ID.exports]: kept("waits", ago(0, 5), [["none", ago(50)], ["work", ago(44)], ["waits", ago(0, 5)]]),
  [ID.invoices]: kept("work", ago(30), [["work", ago(30)]]), [ID.vat]: kept("work", ago(9), [["none", ago(16)], ["work", ago(9)]]), [ID.checkout]: kept("completed", ago(2), [["work", ago(58)], ["completed", ago(30)], ["late", ago(22)], ["work", ago(15)], ["completed", ago(2)]], { steps: { completed: { at: ago(2), on: "web/checkout" }, from: ago(2), tested: ago(1), proven: null } }),
  [ID.signin]: kept("proven", ago(51), [["work", ago(60)], ["completed", ago(58)], ["proven", ago(51)]], { steps: { completed: { at: ago(58), on: "web/sign-in" }, from: ago(58), tested: ago(55), proven: { at: ago(51) } } }), [ID.fast]: kept("late", ago(1), [["work", ago(37)], ["late", ago(1)]]), [ID.answers]: kept("none", ago(20), [["none", ago(20)]], { began: false }),
});
const ASKS = Object.freeze([
  { id: "c1".repeat(32), kind: "question", item: gh("api", 131), at: ago(0, 5), line: "How many rows may one export hold?" }, { id: "c2".repeat(32), kind: "approval", item: gh("api", 170), at: ago(1), line: "Pull request #171 changes the export format." },
]);
const DONE = Object.freeze(Object.fromEntries([[120, "exports", 1_400_000, 122], [124, "exports", 900_000, 125], [310, "checkout", 2_300_000, 314]].map(([n, on, micros, pull], i) => { const repo = n > 300 ? "web" : "api"; return [gh(repo, n), { goal: ID[on], project: repo, at: ago(2 + i * 9), micros, pull: gh(repo, pull) }]; })));
export const SAMPLE = Object.freeze({ now: PAGES_NOW, projects: PROJECTS, roadmaps: ROADMAPS, goals: GOALS, set: SET, parts: PARTS, kept: KEPT, holds: ASKS, done: DONE, work: { [gh("api", 131)]: { runs: 2, spentMicros: 1_100_000 }, [gh("web", 520)]: { runs: 3, spentMicros: 700_000 }, [gh("billing", 261)]: { runs: 1, spentMicros: 300_000 } } });
export const EVENTS = Object.freeze([
  { at: ago(0, 5), goal: ID.exports, k: "waits", ref: gh("api", 131), line: "How many rows may one export hold?" }, { at: ago(1), goal: ID.fast, k: "late", ref: gh("web", 520), slack: [2, -4] },
  { at: ago(1, 1), goal: ID.checkout, k: "tested", on: "web/checkout" }, { at: ago(2), goal: ID.checkout, k: "completed", on: "web/checkout", pulls: [gh("web", 314)], above: [{ goal: ID.launch, slack: [14, 20], count: [2, 4] }] },
  { at: ago(3), goal: ID.exports, k: "slack", ref: gh("api", 158), slack: [8, 6] }, { at: ago(5), goal: ID.exports, k: "day", by: "sam", role: "person", from: dayOn(12), to: dayOn(16), slack: [1, 8], above: [{ goal: ID.launch, slack: [20, 16] }] },
  { at: ago(9), goal: ID.vat, k: "made", by: "sam", role: "person", above: [{ goal: ID.invoices, count: [0, 1] }] }, { at: ago(9, 1), goal: ID.old, k: "ended", by: "alice", role: "person" }, { at: ago(11), goal: ID.exports, k: "done", ref: gh("api", 124), pulls: [gh("api", 125)] },
  { at: ago(15), goal: ID.checkout, k: "intime", ref: gh("web", 310), slack: [-2, 6] }, { at: ago(22), goal: ID.checkout, k: "back", on: "web/checkout", slack: ["completed", -2], above: [{ goal: ID.launch, count: [1, 4], slack: [21, 11] }] },
  { at: ago(26), goal: ID.exports, k: "waited", ref: gh("api", 124), ms: 26 * HOUR, line: "May an export run twice?" }, { at: ago(30), goal: ID.checkout, k: "completed", on: "web/checkout", above: [{ goal: ID.launch, count: [2, 4] }] },
  { at: ago(51), goal: ID.signin, k: "proven", on: "web/sign-in", above: [{ goal: ID.launch, proven: [1, 4] }] }, { at: ago(58), goal: ID.signin, k: "completed", on: "web/sign-in", above: [{ goal: ID.launch, count: [1, 4] }] }, { at: ago(60), goal: ID.exports, k: "helps", on: ID.launch, by: "sam", role: "person" }, { at: ago(60), goal: ID.exports, k: "made", by: "sam", role: "person" },
]);
export const SLACK = Object.freeze({ [ID.exports]: [[44, 12], [36, 9], [28, 9], [20, 4], [12, 1], [5, 8], [3, 6], [0, 6]].map(([back, slack]) => ({ day: dayOn(-back), slack })) });
export const TITLES = Object.freeze({
  [gh("api", 131)]: "Export limit", [gh("api", 158)]: "Export filters", [gh("api", 159)]: "Tidy the tools", [gh("api", 163)]: "Rate limit docs page", [gh("api", 170)]: "Retry exports on HTTP 429", [gh("api", 124)]: "Clear error for expired keys", [gh("web", 520)]: "Smaller pictures on the front page",
  [gh("web", 415)]: "Cursor pagination", [gh("web", 310)]: "Pay with a saved card", [gh("billing", 261)]: "VAT on every line", [gh("billing", 270)]: "An invoice for a refund", [gh("docs", 77)]: "Search in the docs",
});
/** What pi proposes over the sample (issue #1674, the card's own five changes), and a look that has it. */
export const NEW_GOAL = "g0000000000aa";
export const PROPOSED = Object.freeze([
  { k: "new", goal: NEW_GOAL, name: "Refunds are right", why: "Two tasks are about refunds." }, { k: "help", goal: NEW_GOAL, on: ID.launch, why: null }, { k: "task", ref: gh("api", 97), goal: NEW_GOAL, why: null },
  { k: "task", ref: gh("web", 415), goal: ID.exports, why: "It changes the same endpoint." }, { k: "day", goal: ID.invoices, day: dayOn(32), why: "Refunds need it first." },
]);
export const LOOK = "0123456789abcdef";
export const lookOf = (more = {}) => ({ v: 1, id: LOOK, at: new Date(ago(0, 2)).toISOString(), endedAt: new Date(ago(0, 2)).toISOString(), by: "pi", auto: true, state: "drafted", provider: "anthropic", model: "claude-x", capMicros: 400_000, costMicros: 31_000, host: "studio", proposed: PROPOSED, did: [], ...more });
/** What Goals reads of pi over the sample: `looks` the stored ones, the newest first, `on` the switches that differ from how they ship. */
export function piDeps(sample, { looks = [], on = {}, terms = {} } = {}) {
  const read = goalRead(sample);
  const stood = looks.map((d) => ({ ...(d.state === "drafted" && { about: aboutNow(d.proposed, read) }), ...d }));
  const service = makeGoalsDraftService({ goals: { over: async (fn) => fn(read) }, now: () => PAGES_NOW, drafts: { all: async () => stood }, pi: { switches: async () => ({ ...GOAL_SWITCHES, ...on }) } });
  return { page: service.page, terms: () => ({ provider: "anthropic", model: "claude-x", capMicros: 400_000, needsMicros: 90_000, setting: "PI_GOALS_LOOK_COST_USD", noun: "look", ...terms }) };
}
/** Issue #1912: two goals a session proposed for the person who looks, as they are kept; `more` changes it. */
export const ASKED = "s0123456789abcdef";
const PROPOSED_BY_SESSION = [
  { k: "new", goal: "g0000000000e1", name: "Customers can pay by invoice", for: "A customer without a card can still buy.", day: dayOn(20), label: "invoices", projects: ["billing"], why: null }, { k: "new", goal: "g0000000000e2", name: "A late invoice gets a reminder", day: dayOn(30), why: null },
  { k: "help", goal: "g0000000000e1", on: ID.launch, why: null }, { k: "help", goal: "g0000000000e2", on: "g0000000000e1", why: null },
];
export const askedOf = (more = {}) => ({ v: 1, id: ASKED, at: new Date(ago(0, 1)).toISOString(), session: "my-terminal", for: "ops", said: "yes, make both, the launch needs them", proposed: PROPOSED_BY_SESSION, ...more });
/** The sample once it was confirmed, with the two goals it made, and the proposal as it then is, for its Undo. */
export const askedMade = () => {
  const made = { at: ago(0), by: "ops", role: "person" };
  const goals = PROPOSED_BY_SESSION.filter((c) => c.k === "new").map((c) => ({ v: 1, id: c.goal, name: c.name, ...(c.for && { why: c.for }), day: c.day, ...(c.label && { label: c.label }), helps: PROPOSED_BY_SESSION.filter((h) => h.k === "help" && h.goal === c.goal).map((h) => h.on), projects: c.projects ?? [], parts: [], made }));
  return { sample: { goals: [...GOALS, ...goals] }, told: { asked: [askedOf({ answer: { by: "ops", at: new Date(ago(0)).toISOString(), kept: PROPOSED_BY_SESSION.map((_, n) => n), back: { goals: goals.map((g) => [g.id, null, g]), set: [] } } })] } };
};
export function askedDeps(sample, list) {
  const read = goalRead(sample);
  const kept = Object.fromEntries(list.map((d) => [d.id, JSON.stringify({ about: aboutNow(d.proposed, read), ...d })]));
  return { page: makeGoalsAsked({ redis: { hgetall: async () => kept }, goals: { over: async (fn) => fn(read) }, now: () => PAGES_NOW }).page };
}
/** What billing's roadmap asks a person (issue #1706): one that holds up a task the launch needs, one of a task no goal needs, and one that holds up none. */
export const DECIDE = Object.freeze([
  { id: "D1", question: "Charge for exports at launch, or later?", why: "Charging at once needs a price page and a notice first.", choices: [{ label: "Free until March", effect: "The launch goes out without a price page" }, { label: "Charge from day one" }], suggested: "Free until March", unblocks: [gh("billing", 270)] },
  { id: "D2", question: "Do we keep the old importer's files?", why: "They take 40 GB.", choices: [{ label: "Yes" }, { label: "No" }], unblocks: [gh("billing", 300)] },
  { id: "D3", question: "Which date do we name in the mail?", why: "The mail goes out ten days before.", choices: [{ label: "15 January" }, { label: "No date yet" }], unblocks: [] },
]);
const WEB_TESTS = { index: 9, type: "after_merge", id: "web-works", name: "After a merge on web", forge: "github", repository: "acme/web", paths: ["src/**"], flow: "smoke", main: { proof: "skill", hold: true, fix: "pi:fix", status: false } };
const mainAt = makeStates({ now: PAGES_NOW, repo: "acme/web", id: "web-works" });
export const MAIN = Object.freeze({ works: mainAt.works(), fails: mainAt.failsWith(mainAt.fixAt()) });
/** Issue #1792: the same two requests as Needs you has them, for the page of a goal that waits for them, with the first one's words and choices. */
const asking = (over) => ({ kind: "github", project: "api", answered: false, chainCount: 0, pendingScan: { jobId: null }, answering: false, reason: "awaiting-input", ...over });
export const GOAL_PARKED = Object.freeze([
  asking({ target: "acme/api#131", jobId: "gh-9a31", parkedAt: ago(0, 5), ageMs: 5 * HOUR, question: { id: ASKS[0].id, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["fifty", "million"] }, request: { priority: "high", choices: 2 } }),
  asking({ target: "acme/api#170", jobId: "gh-9a70", parkedAt: ago(1), ageMs: DAY, reason: "awaiting-approval", approval: { requestId: ASKS[1].id, action: "merge" }, request: null }),
]);
const GOAL_TEXT = Object.freeze({ text: "How many rows may one export hold?", request: { summary: "One export can hold any number of rows today, and the largest ran for 40 minutes.", recommendation: { choice: "fifty", sure: "likely", why: "98 of 100 exports are smaller than that", change: null }, effects: {}, details: [], links: [], blocks: [] } });
const GOAL_APPROVAL = Object.freeze({ summary: "Pull request #171 changes the export format.", request: { recommendation: null, effects: {}, details: [], links: [], blocks: [] } });
const askedOfGoal = (words) => ({
  parkedAnswerCheck: async () => ({ ok: true, limitMicros: 1_000_000 }),
  questionChoices: async (ids) => ({ choices: ids.includes(ASKS[0].id) ? { [ASKS[0].id]: [{ key: "fifty", label: "50,000 rows" }, { key: "million", label: "A million rows" }] } : {}, words: {} }),
  requestTexts: async () => (words === null ? { unreachable: true } : { texts: { [ASKS[0].id]: words, [ASKS[1].id]: GOAL_APPROVAL } }),
});
/** The console over the sample: `more` in place of what the sample has, `told` other things that happened, `decide` what billing's roadmap asks. */
export async function goalDepsOf(more = {}, told = {}, decide = null) {
  const sample = { ...SAMPLE, ...more };
  // `weeks` how web's parts went, `main` what a worker keeps of web's main, tested after each merge; without it nothing tests main anywhere.
  // `parked` the requests as Needs you has them, `words` what the first says, null where that was not read.
  const { pi = {}, asked = [], main = null, weeks = null, parked = null, words = GOAL_TEXT, ...said } = told;
  const record = decide === null ? null : askedNow(decisionsOf(null), decide, { at: ago(0, 7), jobId: "repeat:roadmap-billing:1" });
  const deps = await projectDeps({ projects: sample.projects, roadmaps: sample.roadmaps, titles: TITLES, ...(main !== null && { triggers: [WEB_TESTS] }), ...(weeks !== null && { parts: { lines: { web: weeks } } }), ...(parked !== null && { tasks: { parked, list: [], running: [], waiting: [] } }), ...(record !== null && { decisions: { rows: [{ project: "billing", open: decide.length, since: ago(0, 7) }] } }) });
  if (record !== null) deps.roadmap = { ...deps.roadmap, decisions: async (ids) => ({ rows: ids.map((project) => ({ project, ...decisionsShown(record, { items: [] }) })) }) };
  if (parked !== null) deps.fleet = { ...deps.fleet, ...askedOfGoal(words) };
  return { ...deps, ...(main !== null && { mainCheck: mainCheckOver({ "web-works": main }) }), goals: goalsDeps(sample, { events: EVENTS, slack: SLACK, ...said }), goalsDrafts: piDeps(sample, pi), goalsAsked: askedDeps(sample, asked) };
}
export async function drawGoals(name = "goals", { query = "", sample = {}, told = {}, decide = null, deps = null, ...rest } = {}) { return drawProjectPage(name, { query, deps: deps ?? (await goalDepsOf(sample, name === "goal" ? { parked: GOAL_PARKED, ...told } : told, decide)), ...rest }); }
/** Issue #1724: the goals with one more that has no task yet, made an hour ago; `over` changes it. */
export const BARE_GOAL = "g0000000000c7";
export const bareGoal = (over = {}) => ({ goals: [...GOALS, { id: BARE_GOAL, name: "Customers can pay by invoice", helps: [], projects: ["api"], parts: [], day: "2027-02-01", from: "store", made: { at: ago(0, 1), by: "sam", role: "person" }, ...over }] });
const draw = (name, opts) => async () => { const got = await drawGoals(name, opts); if (got.status !== (opts?.status ?? 200)) throw new Error(`HTTP ${got.status}`); return got.html; };
const both = (state, name, opts) => ({ [`${state}.operator`]: draw(name, opts), [`${state}.viewer`]: draw(name, { ...opts, role: "viewer" }) });
/** What else a goal can be once its work is done, or as it is about to be (issue #1723): the goal it is of, what differs of the sample, and what happened. */
const sam = (days) => ({ at: ago(days), by: "sam", role: "person" });
const own = (name, more) => ({ goals: GOALS.map((g) => (g.id === ID[name] ? { ...g, ...more } : g)) });
const keptAs = (name, state, days, steps) => ({ kept: { ...KEPT, [ID[name]]: kept(state, ago(days), [["work", ago(58)], [state, ago(days)]], { steps }) } });
export const ENDS = Object.freeze({
  // Its seven days went by and no test passed in them.
  untested: [ID.checkout, { parts: { ...PARTS, "web/checkout": part("works", 9, 9, 12) }, ...keptAs("checkout", "completed", 9, { completed: { at: ago(9), on: "web/checkout" }, from: ago(9), tested: null, proven: null }) }, { events: [{ at: ago(9), goal: ID.checkout, k: "completed", on: "web/checkout" }] }],
  said: [ID.answers, { ...own("answers", { reached: sam(2) }), ...keptAs("answers", "completed", 2, { completed: sam(2), from: null, tested: null, proven: null }) }, { events: [{ goal: ID.answers, k: "completed", ...sam(2) }] }],
  asks: [ID.answers, { ...own("answers", { projects: ["docs"] }), set: { ...SET, [gh("docs", 77)]: { goal: null, ...role("sam") } }, done: Object.fromEntries([70, 71, 72].map((n, i) => [gh("docs", n), { goal: ID.answers, project: "docs", at: ago(3 + i), micros: 400_000 }])) }, { events: [] }],
  // A part of it broke yesterday, two days after its work was done.
  broke: [ID.checkout, { parts: { ...PARTS, "web/checkout": part("broke", 1) }, ...keptAs("checkout", "work", 1, null) }, { events: [{ at: ago(1), goal: ID.checkout, k: "back", on: "web/checkout", slack: ["completed", 26] }, { at: ago(3), goal: ID.checkout, k: "completed", on: "web/checkout" }], main: MAIN.fails, weeks: BROKEN.web }],
  // One with subgoals, of which one is proven: a task that was given to it since does not take it back.
  over: [ID.launch, { goals: GOALS.map((g) => (g.id === ID.checkout || g.id === ID.signin || g.id === ID.launch ? g : { ...g, helps: g.helps.filter((id) => id !== ID.launch) })), ...keptAs("launch", "completed", 2, { completed: { at: ago(2), on: ID.checkout }, from: ago(2), tested: ago(1), proven: null }) }, { events: [{ at: ago(2), goal: ID.launch, k: "completed", on: ID.checkout }, { at: ago(26), goal: ID.launch, k: "waited", ref: gh("web", 310), ms: 26 * HOUR, line: "Which card?" }], main: MAIN.works }],
});
/** The address of a new goal with its fields filled in, as an agent or a person writes it (issue #1912). */
export const goalLink = (more = {}) => String(new URLSearchParams({ form: "new", name: "Customers can pay by invoice", why: "A customer without a card can still buy.", label: "invoices", ...more }));
const EMPTY = { goals: [], kept: {}, done: {}, set: {} };
/** Issue #1840: the default model on a login of a plan, whose machine has an older job image, or which needs a person. */
const onLogin = ({ state = "connected", loginAlone = true }) => (d) => ({ ...d, snapshot: { ...d.snapshot,
  subscriptionAuth: { state: "ready", partial: false, missing: false, silent: false, connections: [{ id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", active: true, state, compatibility: "ready" }], hosts: { mini1: { bound: { anthropic: { id: "claude", ownerHost: "mini1" } }, logins: {} } } },
  hostBudgets: [{ name: "mini1", loginAlone, credProviders: ["anthropic"] }] } });
const down = async () => ({ ...(await goalDepsOf()), goals: { shown: async () => ({ unreadable: "timeout" }), news: async () => ({ unreadable: "timeout" }) } });

export const GOALS_DRAW = Object.freeze({
  ...both("goals", "goals", {}), "goals-late.operator": draw("goals", { query: "show=late" }), "goals-ended.operator": draw("goals", { query: "show=ended&news=back" }), ...both("goals-map", "goals", { query: "view=map" }),
  "goals-new.operator": draw("goals", { query: "form=new&project=web" }),
  // Issue #1912: what a link filled in, and one whose day went by and whose goal is over.
  "goals-new-linked.operator": draw("goals", { query: goalLink({ day: dayOn(60), helps: ID.launch }) }), "goals-new-linked-gone.operator": draw("goals", { query: goalLink({ day: dayOn(-3), helps: ID.old, project: "gone" }) }),
  "goals-none.operator": draw("goals", { sample: EMPTY, told: { events: [] } }), "goals-none.viewer": draw("goals", { sample: EMPTY, told: { events: [] }, role: "viewer" }),
  // Issue #1674, pi's part of the page.
  "goals-pi.operator": draw("goals", { told: { pi: { looks: [lookOf()] } } }), "goals-pi.viewer": draw("goals", { told: { pi: { looks: [lookOf()] } }, role: "viewer" }),
  "goals-pi-proposed.operator": draw("goals", { query: "form=proposed", told: { pi: { looks: [lookOf()] } } }), "goals-pi-words.operator": draw("goals", { query: "form=proposed", told: { pi: { looks: [lookOf({ auto: false, by: "sam", words: "Put the refunds together." })] } } }),
  // Issue #1912: what a session proposed, one that is out of date beside it, and what was confirmed of it.
  "goals-asked.operator": draw("goals", { told: { asked: [askedOf()] } }), "goals-asked.viewer": draw("goals", { told: { asked: [askedOf()] }, role: "viewer" }),
  "goals-asked-old.operator": draw("goals", { told: { asked: [askedOf({ about: { goals: [[ID.launch, "0".repeat(64)]], tasks: [] } }), askedOf({ id: "s0123456789abcde0", session: "ci-agent", for: "sam", said: "add one for the docs", proposed: [{ k: "new", goal: "g0000000000e3", name: "The docs say how to pay", why: null }] })] } }),
  "goals-asked-made.operator": draw("goals", askedMade()),
  "goals-pi-did.operator": draw("goals", { told: { pi: { looks: [lookOf({ proposed: [], did: [{ k: "task", ref: gh("api", 163), goal: ID.exports, why: "It is about the same limit." }], back: { goals: [], set: [[gh("api", 163), null, ID.exports]] } })] } } }),
  "goals-pi-old.operator": draw("goals", { query: "form=proposed", told: { pi: { looks: [lookOf({ about: "of before" })] } } }),
  "goals-pi-may.operator": draw("goals", { query: "form=pi", told: { pi: {} } }), "goals-pi-off.operator": draw("goals", { query: "form=pi", told: { pi: { on: { look: false, task: false } } } }),
  "goals-pi-looks.operator": draw("goals", { told: { pi: { looks: [lookOf({ state: "running", startedAt: new Date(ago(0)).toISOString(), at: new Date(ago(0)).toISOString() })] } } }),
  "goals-pi-failed.operator": draw("goals", { told: { pi: { looks: [lookOf({ state: "failed", why: "model", costMicros: 0 })] } } }), "goals-pi-short.operator": draw("goals", { query: "form=pi", told: { pi: { terms: { needsMicros: 900_000 } } } }),
  "goals-pi-image.operator": draw("goals", { query: "form=pi", told: { pi: { looks: [] } }, data: onLogin({ loginAlone: false }) }), "goals-pi-login.operator": draw("goals", { query: "form=pi", told: { pi: { looks: [] } }, data: onLogin({ state: "reauth-required" }) }),
  "goals-unread.operator": async () => (await drawGoals("goals", { deps: await down() })).html, "goals-newer.operator": draw("goals", { sample: { unread: ["g0000000000ff"] }, told: { events: [] } }), "goals-read-only.operator": draw("goals", { readOnly: true }),
  ...both("goal", "goal", { query: `id=${ID.exports}` }), "goal-top.operator": draw("goal", { query: `id=${ID.launch}` }), ...both("goal-completed", "goal", { query: `id=${ID.checkout}`, told: { main: MAIN.works } }), "goal-proven.operator": draw("goal", { query: `id=${ID.signin}` }), ...Object.fromEntries(Object.entries(ENDS).map(([name, [id, sample, told]]) => [`goal-${name}.operator`, draw("goal", { query: `id=${id}`, sample, told })])),
  // Issue #1792: its request when its words were not read, when Needs you has it no more, and for one who may change nothing.
  "goal-ask-unread.operator": draw("goal", { query: `id=${ID.exports}`, told: { words: null } }), "goal-ask-gone.operator": draw("goal", { query: `id=${ID.exports}`, told: { parked: [] } }), "goal-ask-gone.viewer": draw("goal", { query: `id=${ID.exports}`, told: { parked: [] }, role: "viewer" }), "goal-ask-read-only.operator": draw("goal", { query: `id=${ID.exports}`, readOnly: true }),
  // Issue #1792: the first of them has its answer in line, and then both.
  "goal-ask-answered.operator": draw("goal", { query: `id=${ID.exports}`, told: { parked: [{ ...GOAL_PARKED[0], answering: "gh-console-0123456789abcdef" }, GOAL_PARKED[1]] } }),
  "goal-ask-answered-all.operator": draw("goal", { query: `id=${ID.exports}`, told: { parked: GOAL_PARKED.map((p) => ({ ...p, answering: "gh-console-0123456789abcdef" })) } }),
  "goal-late.operator": draw("goal", { query: `id=${ID.fast}` }),
  ...both("goal-decide", "goal", { query: `id=${ID.launch}`, decide: DECIDE }),
  // Issue #1724: a goal somebody just made, with the ways to its first task.
  "goal-new.operator": draw("goal", { query: `id=${BARE_GOAL}`, sample: bareGoal() }), "goal-new.viewer": draw("goal", { query: `id=${BARE_GOAL}`, sample: bareGoal(), role: "viewer" }),
  "goal-ended.operator": draw("goal", { query: `id=${ID.old}&form=end` }), "goal-no-day.operator": draw("goal", { query: `id=${ID.answers}` }), "goal-say.operator": draw("goal", { query: `id=${ID.answers}&form=reached` }),
  ...Object.fromEntries(["change", "help", "task", "end"].map((form) => [`goal-${form}.operator`, draw("goal", { query: `id=${ID.exports}&form=${form}` })])),
  "goal-gone.operator": draw("goal", { query: "id=g00000000beef", status: 404 }),
});
export const GOALS_PAGE_STATES = Object.freeze(Object.keys(GOALS_DRAW));
