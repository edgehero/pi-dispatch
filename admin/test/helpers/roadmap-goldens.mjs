import assert from "node:assert/strict";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { ROADMAP_FLAGGED, ROADMAP_GOALS, ROADMAP_MOVE } from "./council-goldens.mjs";

// Issue #1254: the Roadmap tab in the states no seeded deployment holds at once: a roadmap its trigger keeps (with Update
// now), an advise proposal to apply whole, a Valkey that did not answer, and a console that takes no changes. Each is a
// whole page drawn from the page's own data, as a load hands it.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const R = (n) => `github:acme/web#${n}`;
const ROADMAP = { version: 1, project: "web", lanes: { now: [R(12)], next: [R(15), R(9)], later: [R(21)], notPlanned: [{ ref: R(4), why: "No one asked for it since June." }] }, why: { [R(15)]: "Exports come before the launch." }, forecast: { [R(12)]: { start: "2026-10-08", days: 3 } }, dependsOn: {} };
const FACTS = { at: "2026-10-08T14:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [12, 15, 9, 21, 4].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", draft: false, updatedAt: NOW - 3_600_000, blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };
const ID = "3f9a0c1d2e4b5a67";

function snapshot(mode, extra = {}, members = ["github:acme/web"], settings = {}) {
  return {
    projects: { projects: [{ id: "web", members, roadmap: { mode, goals: "Stable exports for the billing launch on 15 Jan.", hour: 6, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"], ...settings } }] },
    triggers: { triggers: [{ index: 3, id: "roadmap-web", type: "cron", roadmap: "web" }] },
    parked: [],
    ...extra,
  };
}

const kept = (extra = {}) => ({ current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap: ROADMAP }, proposal: null, pins: { [R(9)]: "next" }, last: { at: "2026-10-08T14:00:00.000Z", outcome: "applied", reason: null, keptAt: "2026-10-08T14:00:00.000Z" }, log: [{ at: "2026-10-08T14:00:00.000Z", outcome: "applied", applied: 1, clamped: 0, requests: 0, changes: [{ ref: R(21), from: "next", to: "later", kind: "next-later", outcome: "applied" }], writer: { kind: "roadmap-job", jobId: "manual:roadmap-web:1759932000000" } }], facts: FACTS, ...extra });

/**
 * Issue #1363: the titles pi-dispatch keeps of the items it worked on, which an operator's load reads (`roadmapTitles`); one
 * of a long title, so a lane and the timeline's label hold it. Sample data.
 */
export const ROADMAP_TITLES = Object.freeze({ [R(12)]: "Export filters, in the API", [R(15)]: "Clear error for expired keys", [R(9)]: "Rate limit docs page", [R(21)]: "A read-only GraphQL API for every account that exports more than a thousand rows a day" });

async function draw({ mode = "keep", roadmap, role = "operator", readOnly = false, query = "id=web", live = {}, residentItems = null, members = undefined, councils = null, titles = ROADMAP_TITLES, settings = {} }) {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  // Which item a resident's question names is read for an operator's load alone (`residentItems`), as the loader does, and
  // so are the titles of the items (`roadmapTitles`).
  const items = role === "operator" ? { ...(residentItems !== null && { residentItems }), ...(titles !== null && { roadmapTitles: { titles } }) } : {};
  const result = await renderPage("project-roadmap", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { snapshot: snapshot(mode, live, members, settings), roadmap, now: NOW, ...items, ...(councils === null ? {} : { roadmapCouncils: councils }) }, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}

// Issue #1254: what each item is doing and what waits on what. #12 is being worked, #15 is parked on a question, #9 on an
// approval, #21 is held to a date and depends on #15, which #9 blocks on the forge. The owner's question of 7 Dec: #30
// waits on resident planner's question (an operator sees it), #31 on the owner's review as the flow's update says, and
// #33 is after it; and the last 14 days' done items: #26 done, pull request #27 merged, #28 closed as not planned.
const DAY = 86_400_000;
const QID = "5bb1b3e0c985d3d14e4cdb9fdc20b2595bb1b3e0c985d3d14e4cdb9fdc20b259";
const WORKING = {
  active: [{ jobId: "gh-7a1b", queue: "pi-jobs", kind: "github", target: "acme/web#12" }],
  parked: [{ kind: "github", target: "acme/web#15", jobId: "gh-5c2d", answered: false, question: { state: "open" } }, { kind: "github", target: "acme/web#9", jobId: "gh-3e4f", answered: false, reason: "awaiting-approval", approval: { action: "deploy:prod" } }, { target: null, kind: null, jobId: null, resident: "planner", project: null, parkedAt: NOW - 2 * DAY, ageMs: 2 * DAY, answered: false, question: { id: QID, state: "open", mode: "page", cue: "owner-decision", cueWords: "Awaiting owner decision" }, chainCount: null }],
  held: { rows: [{ jobId: "gh-8a9b", target: "acme/web#21", after: NOW + 2 * DAY }] },
  // Issue #1363: #12's task, being worked, and what it cost so far, which its facts line says.
  work: { cards: { line: [], work: [{ item: R(12), project: "web", spentMicros: 1_870_000 }], you: [], review: [], merge: [], done: [] } },
};
const RESIDENT_ITEMS = { items: { [QID]: R(30) } };
// Issue #1291: a second repository whose owner and name are 31 characters, so the lanes, the dependency lists and the
// chart's row labels hold a long reference: the project's members share a forge and no owner, so its references drop the
// forge alone (`acme/web#12`, `northwind-platform/checkout-api#1589`).
const LONG_MEMBER = "github:northwind-platform/checkout-api";
const LONG = `${LONG_MEMBER}#1589`;
const MEMBERS = ["github:acme/web", LONG_MEMBER];
const DONE = [
  { ref: R(26), member: "github:acme/web", kind: "issue", createdAt: NOW - 30 * DAY, closedAt: NOW - 2 * DAY, reason: "completed", entered: NOW - 8 * DAY },
  { ref: R(27), member: "github:acme/web", kind: "pr", createdAt: NOW - 4 * DAY, closedAt: NOW - DAY, reason: "merged", entered: null },
  { ref: R(28), member: "github:acme/web", kind: "issue", createdAt: NOW - 60 * DAY, closedAt: NOW - 5 * DAY, reason: "not-planned", entered: NOW - 20 * DAY },
];
const working = () => {
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, next: [...ROADMAP.lanes.next, LONG], later: [R(21), R(30), R(31), R(33)] }, dependsOn: { [R(21)]: [R(15)], [R(33)]: [R(31), LONG] }, waitsFor: { [R(31)]: { who: "owner", since: "2026-10-05", why: "Its pull request waits for the owner's review." } } };
  // Issue #1289: pull request !40 is open and closes #12, which the lanes mark in the ok tone with the pr glyph.
  const extra = [...[30, 31, 33].map((n) => ({ ...FACTS.items[0], ref: R(n) })), { ...FACTS.items[0], ref: LONG, member: LONG_MEMBER }, { ...FACTS.items[0], ref: "github:acme/web!40", kind: "pr", closes: [R(12)] }];
  // Issue #1301: #15 is a part of #12, whose other part, #50, is closed (the read holds it no more), and #9 is a part of
  // #3, an item the read does not hold.
  const family = { [R(12)]: { children: [R(15), R(50)] }, [R(15)]: { parent: R(12), blockedBy: [R(9)] }, [R(9)]: { parent: R(3), blocks: [R(15)] } };
  const facts = { ...FACTS, repos: [{ member: "github:acme/web", state: "read", done: "read" }, { member: LONG_MEMBER, state: "read", done: "read" }], items: [...FACTS.items.map((i) => ({ ...i, ...family[i.ref] })), ...extra], done: DONE };
  return kept({ current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap }, facts });
};

// Issue #1294: what was asked of the host that keeps the roadmap, as each stands at NOW: an add being read, a make taken
// (its title the person's words, which the page never draws), a make placed with its Undo, an add refused, an add no host
// took, and a make whose answer said nothing; and an open item no lane holds, under Not planned's fold.
const iso = (ms) => new Date(ms).toISOString();

// Issue #1363: a long roadmap, a hundred and one items with a Now of one, so its estimates run most of a year: the timeline
// draws its first 16 weeks, a week's day only where it does not run into the next, and says the rest are in its table.
const many = () => {
  const refs = Array.from({ length: 101 }, (_, i) => R(100 + i));
  const roadmap = { version: 1, project: "web", lanes: { now: refs.slice(0, 1), next: refs.slice(1, 31), later: refs.slice(31), notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const facts = { ...FACTS, items: refs.map((ref) => ({ ...FACTS.items[0], ref })) };
  return kept({ current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap }, pins: {}, facts });
};
const ASK = (n, fields) => ({ v: 1, id: String(n).padStart(16, "0"), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", at: iso(NOW - n * 60_000), ...fields });
export const ROADMAP_ASKS = Object.freeze([
  ASK(1, { kind: "add", ref: R(44), state: "pending" }),
  ASK(2, { kind: "make", title: "The person's own title", body: "The person's own words.", lane: "now", state: "taken", host: "w1", takenAt: iso(NOW - 60_000) }),
  ASK(3, { kind: "make", made: R(77), state: "placed", host: "w1", takenAt: iso(NOW - 170_000), settledAt: iso(NOW - 160_000), result: { ref: R(77), from: null, fromAt: null, to: "next", toAt: 3 } }),
  ASK(4, { kind: "add", ref: R(45), state: "refused", host: "w1", settledAt: iso(NOW - 230_000), result: { sentence: `${R(45)} is closed on the forge, and only an open item goes on the roadmap; nothing was placed` } }),
  ASK(16, { kind: "add", ref: R(46), state: "pending" }),
  ASK(5, { kind: "make", state: "unknown", host: "w1", settledAt: iso(NOW - 290_000), result: { sentence: "not known whether github:acme/web made the issue (no answer): look on the forge before asking again; nothing was placed" } }),
]);
const asked = () => kept({ current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap: { ...ROADMAP, lanes: { ...ROADMAP.lanes, next: [...ROADMAP.lanes.next, R(77)] } } }, facts: { ...FACTS, items: [...FACTS.items, ...[77, 50].map((n) => ({ ...FACTS.items[0], ref: R(n) })), { ...FACTS.items[0], ref: R(51), kind: "pr", draft: true }] }, asks: ROADMAP_ASKS });

const asking = () => kept({ proposal: { at: "2026-10-08T14:00:00.000Z", jobId: "repeat:roadmap-web:1", requests: [
  { kind: "into-now", ref: R(15), from: "next", to: "now", why: "Exports come before the launch." }, { kind: "drop", ref: R(21), from: "later", to: "notPlanned", why: "Nobody asked for it since June." },
  { kind: "goals", text: "Stable exports first, then the billing launch." },
] } });
const LOOKED = Object.freeze({ rows: [{ ...ROADMAP_MOVE().record, project: "web" }, null, { ...ROADMAP_GOALS().record, project: "web" }] });
/** A member flagged the first and the goals, and nobody can read what was made of the second. */
const FLAGGED = Object.freeze({ rows: [{ ...ROADMAP_FLAGGED().record, project: "web" }, { damaged: true, id: "d".repeat(64) }, { ...ROADMAP_FLAGGED().record, project: "web" }] });

const ONE_FLAGGED = Object.freeze({ roadmapsWaiting: { rows: [{ project: "web", requests: 3, proposal: false, goals: true, at: "2026-10-08T14:00:00.000Z", flagged: 1 }] } });

/**
 * Issue #1310: a plan a person confirmed in New task, its three issues on the lanes with the mark "from a plan": the first done, the
 * second in Now, the third in Next, which it moves into Now by itself when one of it closes.
 */
export const ROADMAP_PLAN = Object.freeze({ v: 1, id: "0f1e2d3c4b5a6978", project: "web", goal: "Exports can be scheduled, and a link goes out by mail.", by: "2027-01-15", who: { by: "ops", via: "new-task" }, at: iso(NOW - 2 * 86_400_000), until: iso(NOW + 28 * 86_400_000), state: "open", moved: [], tasks: [
  { n: 1, member: "github:acme/web", needs: [], state: "made", ref: R(11), lane: "now", madeAt: iso(NOW - 2 * 86_400_000), closedAt: iso(NOW - 86_400_000) },
  { n: 2, member: "github:acme/web", needs: [1], state: "made", ref: R(12), lane: "now", madeAt: iso(NOW - 2 * 86_400_000), linked: [1] },
  { n: 3, member: "github:acme/web", needs: [2], state: "made", ref: R(15), lane: "next", madeAt: iso(NOW - 2 * 86_400_000), linked: [2] },
] });

export const ROADMAP_DRAW = Object.freeze({
  // Issue #1310: a plan on the lanes and in short beside them, as an operator and a viewer read it.
  "roadmap-plan.operator": () => draw({ roadmap: { ...kept(), plans: [ROADMAP_PLAN] } }),
  "roadmap-plan.viewer": () => draw({ roadmap: { ...kept(), plans: [ROADMAP_PLAN] }, role: "viewer" }),
  // Issue #1294: the Add box, Not on the roadmap, Make a new item, and what was asked of the host, as it stands.
  "roadmap-asks.operator": () => draw({ roadmap: asked() }),
  // What each item is doing now and what waits on what, on the lanes, and the same as a Gantt with its arrows.
  "roadmap-working.operator": () => draw({ roadmap: working(), live: WORKING, residentItems: RESIDENT_ITEMS, members: MEMBERS }),
  "roadmap-working.viewer": () => draw({ roadmap: working(), live: WORKING, residentItems: RESIDENT_ITEMS, role: "viewer", members: MEMBERS }),
  "roadmap-gantt.operator": () => draw({ roadmap: working(), live: WORKING, query: "id=web&view=timeline", residentItems: RESIDENT_ITEMS, members: MEMBERS }),
  "roadmap-gantt.viewer": () => draw({ roadmap: working(), live: WORKING, query: "id=web&view=timeline", role: "viewer", residentItems: RESIDENT_ITEMS, members: MEMBERS }),
  // A hundred and one items with a Now of one: the timeline cut at 16 weeks, and how it says so.
  "roadmap-many.operator": () => draw({ roadmap: many(), settings: { nowLimit: 1 }, query: "id=web&view=timeline" }),
  // Kept by its trigger: Update now beside the lanes, a pinned item, the flow's reason and its forecast.
  "roadmap-kept.operator": () => draw({ roadmap: kept() }),
  "roadmap-kept.viewer": () => draw({ roadmap: kept(), role: "viewer" }),
  // Issue #1242: what the project's council made of each request that waits, one no council looked at, and new goals.
  "roadmap-council.operator": () => draw({ roadmap: asking(), councils: LOOKED }),
  "roadmap-council.viewer": () => draw({ roadmap: asking(), councils: LOOKED, role: "viewer" }),
  // One a member flagged says so and recommends nothing, and one whose record nobody can read says that.
  "roadmap-flagged.operator": () => draw({ roadmap: asking(), councils: FLAGGED }),
  "roadmap-flagged.viewer": () => draw({ roadmap: asking(), councils: FLAGGED, role: "viewer" }),
  // The councils did not read, and the snapshot counts a flag: which request it is of is not known, so none gives the flow's reason.
  "roadmap-flag-unread.operator": () => draw({ roadmap: asking(), councils: { unreachable: true }, live: ONE_FLAGGED }),
  "roadmap-flag-unread.viewer": () => draw({ roadmap: asking(), councils: { unreachable: true }, live: ONE_FLAGGED, role: "viewer" }),
  // Advise mode: the last update waits whole, with the goals it proposes.
  "roadmap-advise-proposal.operator": () => draw({ mode: "advise", roadmap: kept({ proposal: { basis: ID, roadmap: { ...ROADMAP, lanes: { ...ROADMAP.lanes, now: [R(15)], next: [R(12), R(9)] } }, goalsProposal: "Stable exports first, then the billing launch.", changes: [{ ref: R(15), from: "next", to: "now", kind: "into-now", outcome: "proposed" }, { ref: R(12), from: "now", to: "next", kind: "out-of-now", outcome: "proposed" }], at: "2026-10-08T14:00:00.000Z", jobId: "manual:roadmap-web:1759932000000" } }) }),
  // Drive mode, in shadow: what it would start, and how its choices compared with the starts people made.
  // Real starts on: the bar met (nine of ten), switched on by a person, the last update's start queued.
  "roadmap-drive-on.operator": () => draw({ mode: "drive", roadmap: kept({ drive: { real: { on: true, by: "alice", at: "2026-10-08T09:00:00.000Z" }, stopped: null, journal: [{ at: "2026-10-08T14:00:00.000Z", jobId: "manual:roadmap-web:1759932000000", roadmap: ID, would: R(12), reason: "next-in-now", start: "started", startedJob: "gh-roadmap-drive-web-12-3" }], compared: [...Array.from({ length: 9 }, (_, i) => ({ at: "2026-10-07T10:00:00.000Z", jobId: `gh-${i}`, started: R(30 + i), would: R(30 + i), same: true })), { at: "2026-10-06T10:00:00.000Z", jobId: "gh-9", started: R(40), would: R(41), same: false }] } }) }),
  // Issue #1310: every item drive could start waits for what blocks it; the card says which waits for which.
  "roadmap-drive-waits.operator": () => draw({ mode: "drive", roadmap: kept({ drive: { real: { on: true, by: "alice", at: "2026-10-08T09:00:00.000Z" }, stopped: null, journal: [{ at: "2026-10-08T14:00:00.000Z", jobId: "manual:roadmap-web:1759932000000", roadmap: ID, would: null, reason: "waits-for-blockers", waits: { ref: R(12), on: [R(11), "github:acme/lib#5"] } }], compared: [] } }) }),
  // And the item it would start, whose blocker in a repository the project does not hold is read alone before the start.
  "roadmap-drive-check.operator": () => draw({ mode: "drive", roadmap: kept({ drive: { journal: [{ at: "2026-10-08T14:00:00.000Z", jobId: "manual:roadmap-web:1759932000000", roadmap: ID, would: R(12), reason: "next-in-now", check: ["github:acme/lib#5"] }], compared: [] } }) }),
  "roadmap-drive-shadow.operator": () => draw({ mode: "drive", roadmap: kept({ drive: { journal: [{ at: "2026-10-08T14:00:00.000Z", jobId: "manual:roadmap-web:1759932000000", roadmap: ID, would: R(12), reason: "next-in-now" }], compared: [...Array.from({ length: 8 }, (_, i) => ({ at: "2026-10-07T10:00:00.000Z", jobId: `gh-${i}`, started: R(30 + i), would: R(30 + i), same: true })), { at: "2026-10-06T10:00:00.000Z", jobId: "gh-9", started: R(40), would: R(41), same: false }] } }) }),
  // Valkey did not answer: said, never drawn as an empty roadmap.
  "roadmap-unread.operator": () => draw({ roadmap: { unreadable: "timeout" } }),
  // A console that takes no changes: the same facts, no form.
  "roadmap-read-only.operator": () => draw({ roadmap: kept(), readOnly: true }),
});

export const ROADMAP_PANEL_STATES = Object.freeze(Object.keys(ROADMAP_DRAW));

/** Issue #1294: the lanes `roadmap-kept.operator` draws. */
export const ROADMAP_KEPT_LANES = ROADMAP.lanes;
/**
 * Issue #1294: `renderPage`'s and `pagePanels`' context for `roadmap-kept.operator`, its lanes as `lanes` says (and its
 * Timeline with `view` "timeline"), so the board's browser check (`.github/scripts/console-roadmap-drag-browser.mjs`) draws the board again after each move it
 * makes from the very page the golden holds.
 */
export function keptContext(lanes = ROADMAP.lanes, view = null) {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(view === null ? "id=web" : `id=web&view=${view}`));
  // Issue #1363: and the operator's titles of the items, as `draw` hands them, so the page is the golden's byte for byte.
  return { query: parsed.query, session: { name: "ops", role: "operator" }, data: { snapshot: snapshot("keep", {}), roadmap: kept({ current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap: { ...ROADMAP, lanes } } }), now: NOW, roadmapTitles: { titles: ROADMAP_TITLES } }, readOnly: false, theme: null, maxStreams: 4 };
}
