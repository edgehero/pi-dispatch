import assert from "node:assert/strict";
import { goalsData } from "./goal-reads.mjs";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";

// Issue #1363: Projects > Timeline as the WorkTimelineCalm card draws it, in the states no seeded deployment holds at once: every
// project on one timeline with what holds what across projects, a central list's band and what closed, as an operator and a
// viewer read it; one project alone; only what is blocked or parked; two weeks; a console that takes no changes; no roadmap
// yet; roadmaps that could not be read; long names; and more rows than the drawing takes. Each is a whole page drawn from the
// page's own data, as a load hands it.
//
// The story is the card's, in October: exports across api, web and billing, a changelog in docs, and the Launch list. Titles,
// runs and dates are sample data.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const DAY = 86_400_000;
const at = (ms) => new Date(ms).toISOString();
const ref = (repo, n) => `github:acme/${repo}#${n}`;
const API = (n) => ref("api", n);
const WEB = (n) => ref("web", n);
const BILL = (n) => ref("billing", n);
const DOCS = (n) => ref("docs", n);

const PROJECTS = ["api", "web", "billing", "docs"].map((id) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep", goals: "Stable exports for the billing launch.", nowLimit: 3, movesPerUpdate: 3, alone: ["reorder"] } }));

const fact = (r, extra = {}) => ({ ref: r, member: r.slice(0, r.indexOf("#")), kind: "issue", draft: false, updatedAt: NOW - 3_600_000, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const read = (project, roadmap, facts, extra = {}) => ({ current: { id: "3f9a0c1d2e4b5a67", at: at(NOW - 6 * 3_600_000), roadmap: { version: 1, project, why: {}, forecast: {}, dependsOn: {}, ...roadmap } }, proposal: null, pins: {}, last: null, log: [], facts: { at: at(NOW - 6 * 3_600_000), cut: false, repos: [{ member: `github:acme/${project}`, state: "read", done: "read" }], done: [], ...facts }, ...extra });

// api: #131 waits for an answer and blocks #140 on the forge; #165 and #160 are worked (pull request #168 closes #160); #163 comes
// after #147 in the flow's order.
const api = () => read("api", {
  lanes: { now: [API(131), API(165), API(160)], next: [API(147), API(140), API(163)], later: [], notPlanned: [] },
  forecast: { [API(165)]: { start: "2026-10-06", days: 4 }, [API(160)]: { start: "2026-10-02", days: 7 }, [API(147)]: { start: "2026-10-10", days: 3 } },
  dependsOn: { [API(163)]: [API(147)] },
}, {
  items: [fact(API(131), { blocks: [API(140)] }), fact(API(165)), fact(API(160)), fact(API(147)), fact(API(140), { blockedBy: [API(131)] }), fact(API(163)), fact("github:acme/api!168", { kind: "pr", closes: [API(160)] })],
  done: [{ ref: API(157), member: "github:acme/api", kind: "pr", createdAt: NOW - 6 * DAY, closedAt: NOW - 3 * DAY, reason: "merged", entered: NOW - 5 * DAY }],
});
// web: #415 waits for an approval and blocks #433; #520 is worked; #527 comes after api's #160, and a resident asks about it.
const web = () => read("web", {
  lanes: { now: [WEB(415), WEB(520)], next: [WEB(433), WEB(527)], later: [], notPlanned: [] },
  forecast: { [WEB(520)]: { start: "2026-10-05", days: 5 } },
  dependsOn: { [WEB(527)]: [API(160)] },
}, {
  items: [fact(WEB(415), { blocks: [WEB(433)] }), fact(WEB(520)), fact(WEB(433), { blockedBy: [WEB(415)] }), fact(WEB(527))],
  done: [{ ref: WEB(516), member: "github:acme/web", kind: "issue", createdAt: NOW - 12 * DAY, closedAt: NOW - DAY, reason: "completed", entered: NOW - 9 * DAY }],
});
// billing: #261 is worked; #270, the launch's page, waits on api's #140 in the flow's order and is blocked by api's #163 on the forge.
const billing = () => read("billing", {
  lanes: { now: [BILL(261)], next: [BILL(270)], later: [], notPlanned: [] },
  forecast: { [BILL(261)]: { start: "2026-10-03", days: 8 }, [BILL(270)]: { start: "2026-10-14", days: 12 } },
  dependsOn: { [BILL(270)]: [API(140)] },
}, { items: [fact(BILL(261)), fact(BILL(270), { blockedBy: [API(163)] })] });
// docs: #88's pull request waits for the owner's review, as the flow's update says; #91 comes after api's #160 and web's #527.
const docs = () => read("docs", {
  lanes: { now: [DOCS(88)], next: [DOCS(91)], later: [], notPlanned: [] },
  dependsOn: { [DOCS(91)]: [API(160), WEB(527)] },
  waitsFor: { [DOCS(88)]: { who: "owner", since: "2026-10-02", why: "Its pull request waits for the owner's review." } },
}, {
  items: [fact(DOCS(88)), fact(DOCS(91))],
  done: [{ ref: DOCS(80), member: "github:acme/docs", kind: "issue", createdAt: NOW - 40 * DAY, closedAt: NOW - 5 * DAY, reason: "not-planned", entered: NOW - 9 * DAY }],
});
const ROADMAPS = () => ({ rows: [{ project: "api", read: api() }, { project: "web", read: web() }, { project: "billing", read: billing() }, { project: "docs", read: docs() }], more: 0 });

const LIMIT_QID = "2f6a".repeat(16);
const QID = "7cc2c4f1d096e4e25f5ded0aed31c3606cc2c4f1d096e4e25f5ded0aed31c360";
const SNAPSHOT = () => ({
  projects: { projects: PROJECTS },
  triggers: { triggers: [] },
  active: [{ jobId: "gh-5e7a", queue: "pi-jobs", kind: "github", target: "acme/api#165" }, { jobId: "gh-8d14", queue: "pi-jobs", kind: "github", target: "acme/web#520" }, { jobId: "gh-3c90", queue: "pi-jobs", kind: "github", target: "acme/billing#261" }],
  parked: [
    { kind: "github", target: "acme/api#131", jobId: "gh-2f6a", answered: false, parkedAt: NOW - 9 * DAY, question: { id: LIMIT_QID, state: "open" } },
    { kind: "github", target: "acme/web#415", jobId: "gh-7b21", answered: false, parkedAt: NOW - 8 * DAY, reason: "awaiting-approval", approval: { action: "limit-raise" } },
    { target: null, kind: null, jobId: null, resident: "planner", project: null, parkedAt: NOW - 2 * DAY, ageMs: 2 * DAY, answered: false, question: { id: QID, state: "open", mode: "page", cue: "owner-decision", cueWords: "Awaiting owner decision" }, chainCount: null },
  ],
});
/**
 * The same, where the request of each run in `jobs` is one its project's council looks at first (issue #1363): it asked a moment ago and
 * votes now. With `unread` the councils could not be read, so no row has one and every request is a person's.
 */
export const councilSnapshot = (jobs, { unread = false } = {}) => {
  const s = SNAPSHOT();
  const council = (jobId) => ({ id: `council-${jobId}`, state: "voting", at: NOW - 90_000, startedAt: NOW - 60_000, deadlineAt: NOW + 4 * 60_000 });
  return { ...s, ...(unread ? { councilsUnreachable: true } : {}), parked: s.parked.map((p) => (!unread && jobs.includes(p.jobId) ? { ...p, council: council(p.jobId) } : p)) };
};
/** What the open requests ask, which an operator's load reads (`requestTexts`). Sample data. */
const REQUEST_TEXTS = { [LIMIT_QID]: { text: "Should the export limit be per key or per account?" }, [QID]: { text: "The export page has filters now. Should they also cover archived exports?" } };
/** Which item the resident's open question names: an operator's load reads it (`residentQuestionItems`), nobody else's. */
const RESIDENT_ITEMS = { items: { [QID]: WEB(527) } };
/** The titles pi-dispatch keeps of the items it worked on, which an operator's load reads (`roadmapTitles`). Sample data. */
export const TIMELINE_TITLES = Object.freeze({
  [API(131)]: "Export limit: per key or per account", [API(165)]: "Clear error for expired keys", [API(160)]: "Export filters, in the API", [API(147)]: "Cursor pagination", [API(140)]: "Rate limit docs page", [API(163)]: "Retry exports on HTTP 429",
  [WEB(415)]: "Finish the browser tests", [WEB(520)]: "Date format for exports", [WEB(433)]: "New checkout tests", [WEB(527)]: "Filter controls for exports",
  [BILL(261)]: "Usage metering for exports", [BILL(270)]: "Exports page for the billing launch", [DOCS(88)]: "Move the changelog", [DOCS(91)]: "Document export filters",
  [WEB(516)]: "Sort exports by date", [API(157)]: "Bump the SDK pin",
});
/** The Launch list: api's #140 in its Now, billing's #270 in its Next, across both projects. */
const LISTS = () => ({ lists: [{ id: "launch", list: { id: "launch", name: "Launch", projects: ["api", "billing"] }, current: { id: "fedcba9876543210", roadmap: { version: 1, list: "launch", lanes: { now: [API(140)], next: [BILL(270)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } } }] });

// Long names: a project and a list whose names are as long as they may be, and an item of a repository whose owner and name are
// 31 characters.
const LONG_ID = "northwind-platform-checkout-api";
const LONG_MEMBER = "github:northwind-platform/checkout-api";
const LONG = (n) => `${LONG_MEMBER}#${n}`;
const long = () => ({
  projects: [{ id: LONG_ID, members: [LONG_MEMBER], roadmap: { mode: "keep", nowLimit: 2 } }, PROJECTS[0]],
  roadmaps: { rows: [{ project: LONG_ID, read: { ...read(LONG_ID, { lanes: { now: [LONG(1589)], next: [LONG(1590)], later: [], notPlanned: [] }, dependsOn: { [LONG(1590)]: [API(131)] } }, { items: [fact(LONG(1589)), fact(LONG(1590), { blockedBy: [API(131)] })] }) } }, { project: "api", read: api() }] },
  lists: { lists: [{ id: "launch", list: { id: "launch", name: "The billing launch, every export and the pages that explain them", projects: [LONG_ID, "api"] }, current: { id: "fedcba9876543210", roadmap: { version: 1, list: "launch", lanes: { now: [LONG(1589)], next: [API(140)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } } }] },
});

// Goals (issue #1363): the billing launch, one goal api and billing share, a week after the last forecast on its path; and web's own.
const goals = () => {
  const on = (project, goal, roadmap) => ({ project, goal, roadmap });
  const rows = [on("api", { name: "Billing launch", date: "2026-11-01" }, api()), on("web", { name: "New checkout", date: "2026-10-23" }, web()), on("billing", { name: "Billing launch", date: "2026-11-01" }, billing()), on("docs", null, docs())];
  const forecast = { [API(131)]: { start: "2026-10-08", days: 2 }, [API(140)]: { start: "2026-10-10", days: 4 }, [API(163)]: { start: "2026-10-13", days: 1 }, [BILL(270)]: { start: "2026-10-14", days: 12 } };
  for (const { roadmap } of rows) for (const lane of ["now", "next"]) for (const r of roadmap.current.roadmap.lanes[lane]) if (forecast[r]) roadmap.current.roadmap.forecast[r] = forecast[r];
  return {
    projects: PROJECTS.map((p) => ({ ...p, ...(rows.find((r) => r.project === p.id).goal && { goal: rows.find((r) => r.project === p.id).goal }) })),
    roadmaps: { rows: rows.map(({ project, roadmap }) => ({ project, read: roadmap })), more: 0 },
    // What the fleet reader keeps for every page (`parkedCount`): the badge, and each project's open tasks in the sidebar.
    kept: { count: 3, atLeast: false, side: { projects: [["api", 1, 5], ["web", 2, 5], ["billing", 3, 2], ["docs", 4, 2]].map(([id, slot, open]) => ({ id, slot, open, atLeast: false })), problems: { count: 0, atLeast: false } } },
  };
};

// Issue #1723: goals a person made, one that helps another; one is completed and one proven, and a task says which goal it is for.
const made = () => {
  const g = goals();
  const goal = (n, name, day, more = {}) => ({ v: 1, id: `g${String(n).padStart(12, "0")}`, name, ...(day && { day }), helps: [], projects: [], parts: [], made: { at: NOW - 40 * DAY, by: "sam", role: "person" }, ...more });
  const kept = (state, since, steps) => ({ v: 2, at: NOW - 3_600_000, state, since, steps, slack: 0, began: true, day: null, spans: [["work", NOW - 40 * DAY], [state, since]], parts: {}, holds: [], path: {}, own: {}, lates: false });
  const by = { by: "sam", role: "person", at: NOW - 20 * DAY };
  const [launch, exports, safe, signin] = ["Billing launch", "Exports are stable", "The API is safe to build on", "Customers can sign in"].map((name, i) => goal(i + 1, name, ["2026-11-01", "2026-10-24", null, null][i], [{}, { helps: [`g${"1".padStart(12, "0")}`] }, { parts: [{ project: "api", part: "safe" }] }, { parts: [{ project: "web", part: "sign-in" }] }][i]));
  const steps = (completed, proven) => ({ completed: { at: completed, on: "api/safe" }, from: completed, tested: completed + DAY, proven: proven === null ? null : { at: proven } });
  // Without docs: this page is about goals in every state, and `goals()` is the one with every project.
  return {
    ...g, projects: PROJECTS.filter((p) => p.id !== "docs"), roadmaps: { ...g.roadmaps, rows: g.roadmaps.rows.filter((r) => r.project !== "docs") },
    sample: {
      goals: [launch, exports, safe, signin], set: { [API(131)]: { goal: exports.id, ...by }, [API(140)]: { goal: exports.id, ...by }, [BILL(270)]: { goal: launch.id, ...by }, [API(165)]: { goal: null, ...by } },
      parts: { "api/safe": { state: "works", since: NOW - 2 * DAY, works: NOW - 2 * DAY, passed: NOW - DAY }, "web/sign-in": { state: "proven", since: NOW - 3 * DAY, works: NOW - 10 * DAY, passed: NOW - 3 * DAY } },
      kept: { [safe.id]: kept("completed", NOW - 2 * DAY, steps(NOW - 2 * DAY, null)), [signin.id]: kept("proven", NOW - 3 * DAY, steps(NOW - 10 * DAY, NOW - 3 * DAY)) },
    },
  };
};

// Many: twelve projects of fifteen items each, more than the drawing takes in a band and in all.
const many = () => {
  const ids = Array.from({ length: 12 }, (_, i) => `team-${String.fromCharCode(97 + i)}`);
  const projects = ids.map((id) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep", nowLimit: 2 } }));
  const rows = ids.map((id) => {
    const refs = Array.from({ length: 15 }, (_, n) => ref(id, 100 + n));
    return { project: id, read: read(id, { lanes: { now: refs.slice(0, 2), next: refs.slice(2, 8), later: refs.slice(8), notPlanned: [] } }, { items: refs.map((r) => fact(r)) }) };
  });
  return { projects, roadmaps: { rows, more: 0 } };
};

async function draw({ role = "operator", readOnly = false, query = "", roadmaps = ROADMAPS(), projects = PROJECTS, lists = LISTS(), snapshot = null, kept = null, sample = {} }) {
  const parsed = parsePageQuery("projects-timeline", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  // Which item a resident's question names, and the titles of the items, are read for an operator's load alone, as the loader does.
  const own = role === "operator" ? { residentItems: RESIDENT_ITEMS, roadmapTitles: { titles: TIMELINE_TITLES }, requestTexts: { texts: REQUEST_TEXTS } } : {};
  const snap = snapshot === null ? { ...SNAPSHOT(), projects: { projects } } : snapshot;
  const result = await renderPage("projects-timeline", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { now: NOW, snapshot: snap, roadmaps, goals: goalsData({ projects: snap.projects?.projects ?? projects, roadmaps, now: NOW, ...sample }, role === "operator"), centralLists: lists, ...(kept && { parkedCount: kept }), ...own }, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}

/** The page of `made()` and the like, for a test that moves one thing of it. */
export { draw as timelineDraw, made as timelineMade };

export const TIMELINE_DRAW = Object.freeze({
  // Every project on one timeline: what each item is doing, what holds what across projects, the Launch list and what closed.
  "projects-timeline-working.operator": () => draw({}),
  "projects-timeline-working.viewer": () => draw({ role: "viewer" }),
  // Issue #1363: two goals the projects name. The billing launch, api's and billing's, every item it needs forecast; and web's
  // checkout, whose slack is not known while three of its items have no forecast.
  "projects-timeline-goals.operator": () => draw(goals()),
  "projects-timeline-goals.viewer": () => draw({ ...goals(), role: "viewer" }),
  // Issue #1723: what is completed and what is proven, each a check on the day it was completed, and each task's goal behind its bar.
  "projects-timeline-ended.operator": () => draw(made()),
  "projects-timeline-ended.viewer": () => draw({ ...made(), role: "viewer" }),
  // One goal alone, as the card draws it: the path to it, and the item a person is waited on for on that path.
  "projects-timeline-goal.operator": () => draw({ ...goals(), query: "project=billing" }),
  // api#131's request is with its council, on the path to the billing launch and holding up three items; and the councils not read,
  // where it is a person's again.
  "projects-timeline-council.operator": () => { const g = goals(); return draw({ ...g, kept: { ...g.kept, count: 2 }, snapshot: { ...councilSnapshot(["gh-2f6a"]), projects: { projects: g.projects } } }); },
  "projects-timeline-council.viewer": () => { const g = goals(); return draw({ ...g, kept: { ...g.kept, count: 2 }, role: "viewer", snapshot: { ...councilSnapshot(["gh-2f6a"]), projects: { projects: g.projects } } }); },
  "projects-timeline-council-unread.operator": () => { const g = goals(); return draw({ ...g, snapshot: { ...councilSnapshot(["gh-2f6a"], { unread: true }), projects: { projects: g.projects } } }); },
  // One project alone, and only what is blocked or parked.
  "projects-timeline-project.operator": () => draw({ query: "project=api" }),
  "projects-timeline-stuck.operator": () => draw({ query: "only=stuck" }),
  // Two weeks around today.
  "projects-timeline-2w.operator": () => draw({ query: "range=2w" }),
  // A console that takes no changes: the same facts, no Decide.
  "projects-timeline-read-only.operator": () => draw({ readOnly: true }),
  // No roadmap kept yet, and the roadmaps not read: said, never drawn as an empty timeline.
  "projects-timeline-empty.operator": () => draw({ roadmaps: { rows: [] }, lists: { lists: [] } }),
  "projects-timeline-unread.operator": () => draw({ roadmaps: { unreadable: "timeout" } }),
  // Long names, and more rows than the drawing takes.
  "projects-timeline-long.operator": () => {
    const l = long();
    return draw({ projects: l.projects, roadmaps: l.roadmaps, lists: l.lists });
  },
  "projects-timeline-many.operator": () => {
    const m = many();
    return draw({ projects: m.projects, roadmaps: m.roadmaps, lists: { lists: [] }, snapshot: { projects: { projects: m.projects }, triggers: { triggers: [] }, parked: [] } });
  },
});

export const TIMELINE_PANEL_STATES = Object.freeze(Object.keys(TIMELINE_DRAW));
