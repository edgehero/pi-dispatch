/**
 * A project's Views page (issue #1328, the WorkViewsCalm card), each state as the whole page. The views, the proposals and the repository's
 * files are the drawing goldens' own (`project-view-goldens.mjs`), read by the page's loader from a deployment those hold too.
 */
import { projectViewDigest } from "@edgehero/pi-dispatch/project-view-store";
import { drawProjectPage } from "./project-page-goldens.mjs";
import { VIEWS_NOW, VIEW_SPECS, VIEW_STATE, entry, run, viewDeps } from "./project-view-goldens.mjs";

const HOUR = 3_600_000;
const iso = (ago) => new Date(VIEWS_NOW - ago).toISOString();
const named = (id) => Object.values(VIEW_SPECS).flat().find((v) => v.id === id);
/** One the release that made it can read and this one cannot. */
export const BROKEN = Object.freeze({ id: "weekly", spec: null, broken: { field: "layout", rule: "must be one of board, table, timeline, matrix, counts" }, by: { kind: "person", name: "sam" }, at: iso(50 * HOUR), digest: "b".repeat(16) });
/** The views of the project: one of each shape, an always-on automation's page, the repository's, and one this release cannot read. */
export const VIEWS = Object.freeze({
  ...VIEW_STATE, default: "task-table", missingDefault: null, covered: [], repository: "github:acme/web",
  views: [named("task-table"), named("lag"), named("in-review-by-repo"), named("task-time"), named("lanes"), named("its-page"), BROKEN, { ...named("runs-by-outcome"), by: { kind: "repository" }, commit: "4e1a9c2".padEnd(40, "0"), repository: "github:acme/web" }],
});
const NONE = Object.freeze({ views: [], covered: [], default: null, missingDefault: null, repository: null, files: null, proposals: [], moreViews: 0, moreProposals: 0 });
export const PROPOSAL = VIEW_STATE.proposals[0];
const WIDE = "Every export that still waits for a person, by the repository it is in, x";
const LONG = Object.freeze({
  ...VIEWS, default: "a-view-whose-id-is-as-long-as-it",
  views: [entry("a-view-whose-id-is-as-long-as-it", { layout: "matrix", source: "work", rows: "repository", cols: "lane", title: WIDE, filter: { repository: ["acme/a-repository-whose-name-goes-on-and-on-to-a-hundred-characters", "acme/web"] } }), entry("two", { layout: "table", source: "work", title: "word ".repeat(16).trim(), columns: [{ field: "item", label: "W".repeat(60) }, "title"] })],
  proposals: [{ ...PROPOSAL, spec: { ...PROPOSAL.spec, title: "N".repeat(80) } }],
});
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
const own = (i, over = {}) => { const v = VIEW_SPECS.work[i % 5]; const spec = { ...v.spec, id: `view-${i + 1}`, title: `View ${i + 1}` }; return { ...v, id: spec.id, spec, digest: projectViewDigest(spec), ...over }; };
/** Twelve of the project's own, eight files and the twenty proposals that may wait. */
export const MANY_VIEWS = Object.freeze({
  ...VIEWS, default: "view-1",
  views: [...many(12, (i) => own(i)), ...many(8, (i) => own(i + 12, { by: { kind: "repository" }, commit: "4e1a9c2".padEnd(40, "0"), repository: "github:acme/web" }))],
  proposals: many(20, (i) => ({ ...own(i), key: `${i}`.padStart(16, "c"), id: `asked-${i + 1}`, spec: { ...own(i).spec, id: `asked-${i + 1}`, title: `Asked ${i + 1}` }, by: { kind: "job", name: `gh-${i}` } })),
});

/** A project with a lot in it: 240 runs of twelve skills over 25 days, and an always-on automation whose page has every kind of block, each long. */
const LINE = "Ask who owns the export page before the next release, since nobody answered yet.";
export const BUSY = Object.freeze({
  runs: many(240, (i) => run(i + 1, { flow: `skill-number-${i % 12}`, outcome: ["completed", "failed", "policy"][i % 3], ...(i % 3 === 0 ? {} : { reason: ["container-exit", "budget-exceeded"][(i % 3) - 1] }), startedAt: iso((i * 2.5 + 0.4) * HOUR), endedAt: iso(i * 2.5 * HOUR) })),
  page: {
    v: 1, updatedAt: iso(0.2 * HOUR), tone: "attention", summary: "Two support issues wait for an owner since this morning. The rest is sorted.",
    blocks: [
      { type: "numbers", items: many(6, (i) => ({ label: `Issues of kind ${i + 1}`, value: 14 * i, tone: "ok" })) },
      { type: "table", title: "Waiting", columns: ["Issue", "Since", "State"], rows: many(20, (i) => [{ item: `github:acme/web#${88 + i}` }, { time: iso((3 + i) * HOUR) }, { status: "attention", text: "two owners" }]) },
      { type: "list", title: "Next", items: many(10, () => LINE) }, { type: "text", text: many(20, () => LINE).join(" ") },
    ],
  },
});
const busyView = (id, over) => { const v = entry(id, { source: "runs", ...over }); return { ...VIEWS, default: id, views: [v, ...VIEWS.views.slice(1)] }; };
export const BUSY_VIEWS = Object.freeze({ board: busyView("by-skill", { layout: "board", groupBy: "flow" }), days: busyView("by-day", { layout: "matrix", rows: "flow", cols: "day" }), counts: busyView("days-counted", { layout: "counts", groupBy: "day" }) });

/** What this console draws of a page somebody made (issue #1329): both script settings and custom views on, as `serve` hands it. */
export const PAGES_ON = Object.freeze({ renderHtml: true, scripts: true, customViews: true });
const PAGE_SHA = "5".repeat(64);
const custom = (id, page, over, more) => entry(id, { layout: "custom", source: "work", page, title: "Dependency upgrade", ...over }, { by: { kind: "resident", name: "triage" }, adoptedBy: { kind: "person", name: "sam" }, ...more });
/** A page of each kind of maker: an always-on automation's, a run's file a person adopted, and the repository's own beside its view. */
export const CUSTOM = Object.freeze({
  resident: custom("deps", { resident: "triage", name: "deps.html" }, { filter: { lane: ["work", "review"] }, limit: 50 }),
  run: custom("release-map", { run: "gh-77c1", name: "map.html", sha256: PAGE_SHA }, { title: "The way to the release", source: "runs" }, { by: { kind: "job", name: "gh-77c1" } }),
  file: Object.freeze({ id: "ours", spec: Object.freeze({ id: "ours", layout: "custom", source: "work", page: Object.freeze({ file: "ours.html" }), title: "Our own map" }), by: { kind: "repository" }, digest: "d".repeat(16), page: PAGE_SHA, commit: "4e1a9c2".padEnd(40, "0"), repository: "github:acme/web" }),
});
export const CUSTOM_VIEWS = Object.freeze({
  ...VIEWS, default: "deps", views: [CUSTOM.resident, named("task-table"), CUSTOM.run, CUSTOM.file],
  proposals: [{ ...CUSTOM.resident, key: "e".repeat(16), id: "deps-by-repo", spec: { ...CUSTOM.resident.spec, id: "deps-by-repo" }, by: { kind: "resident", name: "triage" }, adoptedBy: undefined }],
});
/** The deployment the page is read from; `views` null is a read that failed. */
export const viewsDeps = async ({ views = VIEWS, settings = PAGES_ON, opens = { deps: 12, "release-map": 1, ours: 0 }, opened = [], ...rest } = {}) => ({
  ...(await viewDeps(rest)), artifactSettings: () => settings,
  projectViews: { read: async () => (views === null ? { unread: true } : views), opens: async () => opens, opened: async (project, id) => { opened.push(`${project}/${id}`); return { count: 1 }; } },
});
/** The whole page with its loaded data. */
export const drawViews = async ({ query = "", role = "operator", readOnly = false, live = false, ...rest } = {}) => drawProjectPage("project-views", { role, readOnly, live, query: `id=web${query}`, deps: await viewsDeps(rest) });
const draw = (opts) => async () => { const got = await drawViews(opts); if (got.status !== 200) throw new Error(`${got.status}`); return got.html; };
const both = (key, opts = {}) => Object.fromEntries(["operator", "viewer"].map((role) => [`${key}.${role}`, draw({ ...opts, role })]));
const down = () => ({ runs: null, roadmap: null, page: null, spend: null, outcomes: null, snapshot: { work: { read: "unreadable", lanes: null, items: [], cards: null } } });

export const PROJECT_VIEWS_DRAW = Object.freeze({
  ...both("project-views"),
  "project-views-agent.viewer": draw({ role: "agent" }),
  "project-views-read-only.operator": draw({ readOnly: true }),
  // One of each other shape, open: the page has one at a time.
  ...both("project-views-matrix", { query: "&view=lag" }),
  ...both("project-views-board", { query: "&view=in-review-by-repo" }),
  ...both("project-views-timeline", { query: "&view=task-time" }),
  ...both("project-views-counts", { query: "&view=lanes" }),
  ...both("project-views-resident", { query: "&view=its-page" }),
  // One of each source the views above are not of, in its widest layout: the sheets of all of them (`views-*`) are no page, so these are what a page's length is measured on.
  ...Object.fromEntries(["runs-table", "plan-table", "spend-matrix", "outcome-table"].map((id) => [`project-views-${id}.operator`, draw({ query: `&view=${id}`, views: { ...VIEWS, views: [named(id), ...VIEWS.views.slice(1)] } })])),
  // A project with a lot in it: what a page's length is worth is what it is then. The last is every row of one, which a person asked for.
  ...both("project-views-busy-board", { ...BUSY, views: BUSY_VIEWS.board }),
  "project-views-busy-days.operator": draw({ ...BUSY, views: BUSY_VIEWS.days }),
  "project-views-busy-resident.operator": draw({ ...BUSY, query: "&view=its-page" }),
  "project-views-busy-all.operator": draw({ ...BUSY, views: BUSY_VIEWS.board, query: "&rows=all" }),
  "project-views-built-in.operator": draw({ query: "&view=work-board" }),
  "project-views-file.operator": draw({ query: "&view=runs-by-outcome" }),
  "project-views-gone.operator": draw({ query: "&view=no-such-view" }),
  ...both("project-views-broken", { query: "&view=weekly" }),
  ...both("project-views-proposal", { query: `&proposal=${PROPOSAL.key}` }),
  "project-views-proposal-gone.operator": draw({ query: `&proposal=${"f".repeat(16)}` }),
  // New view, of a source and a shape, and Change with the view's own fields in it.
  "project-views-new.operator": draw({ query: "&form=work.table" }),
  "project-views-new-matrix.operator": draw({ query: "&form=outcomes.matrix" }),
  "project-views-new-spend.operator": draw({ query: "&form=spend.counts" }),
  "project-views-new-resident.operator": draw({ query: "&form=resident.table" }),
  "project-views-change.operator": draw({ query: "&view=task-table&form=work.table" }),
  "project-views-change-file.operator": draw({ query: "&view=runs-by-outcome&form=runs.board" }),
  "project-views-full.operator": draw({ query: "&form=work.board", views: MANY_VIEWS }),
  // Nothing made yet, the view it chose gone, no view read, and no record read.
  ...both("project-views-empty", { views: NONE }),
  "project-views-lost.operator": draw({ views: { ...VIEWS, default: null, missingDefault: "lag" } }),
  ...both("project-views-unread", { views: null }),
  "project-views-records-unread.operator": draw({ ...down() }),
  // Issue #1329: a page somebody drew as the view, by who made it, and each reason it is not drawn.
  ...both("project-views-custom", { query: "&view=deps", views: CUSTOM_VIEWS }),
  "project-views-custom-agent.viewer": draw({ query: "&view=deps", views: CUSTOM_VIEWS, role: "agent" }),
  "project-views-custom-read-only.operator": draw({ query: "&view=deps", views: CUSTOM_VIEWS, readOnly: true }),
  "project-views-custom-run.operator": draw({ query: "&view=release-map", views: CUSTOM_VIEWS }),
  "project-views-custom-file.operator": draw({ query: "&view=ours", views: CUSTOM_VIEWS }),
  "project-views-custom-scripts-off.operator": draw({ query: "&view=deps", views: CUSTOM_VIEWS, settings: { renderHtml: true, scripts: false, customViews: true } }),
  "project-views-custom-host-off.viewer": draw({ role: "viewer", query: "&view=deps", views: CUSTOM_VIEWS, settings: { ...PAGES_ON, customViews: false } }),
  "project-views-custom-project-off.operator": draw({ query: "&view=deps", views: CUSTOM_VIEWS, snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], optOut: ["custom-views"] }] } } }),
  "project-views-custom-gone.operator": draw({ query: "&view=deps", views: CUSTOM_VIEWS, snapshot: { residents: { state: "ok", rows: [] } } }),
  "project-views-custom-numbers-unread.operator": draw({ query: "&view=deps", views: CUSTOM_VIEWS, ...down() }),
  "project-views-custom-proposal.operator": draw({ query: `&proposal=${"e".repeat(16)}`, views: CUSTOM_VIEWS }),
  "project-views-new-custom.operator": draw({ query: "&form=work.custom" }),
  "project-views-change-custom.operator": draw({ query: "&view=release-map&form=runs.custom", views: CUSTOM_VIEWS }),
  "project-views-long.operator": draw({ views: LONG }),
  "project-views-many.operator": draw({ views: MANY_VIEWS }),
});
export const PROJECT_VIEWS_STATES = Object.freeze(Object.keys(PROJECT_VIEWS_DRAW));
