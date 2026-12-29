/**
 * Every address the project pages answered on before issue #1363 drew the Projects list, a project's Overview and its
 * Settings from their cards, each with the query forms its page took then, and the page it lands on now. The roadmap
 * pages' are `roadmap-addresses.mjs`'s. Read out of the console of the last releases before it: the addresses of the
 * route table and of `OLD_ADDRESSES`, and every link its pages, `docs/console.md` and an issue drew to one.
 * `console-addresses.test.mjs` walks each by the console's own rules and in its script, and `console-server.test.mjs`
 * through the server, both as an operator and as a viewer.
 */

/** The old pages' panels, each the id an anchor named it by, with the panel that took its part. */
export const OLD_PROJECT_PANELS = Object.freeze({
  projects: Object.freeze({ "p-projects-list": "p-wpc-list", "p-projects-stuck": "p-wpc-soon", "p-roadmap-now": "p-wpc-list" }),
  "project-home": Object.freeze({ "p-project-board": "p-wprc-goal", "p-project-now": "p-wprc-goal", "p-project-goals": "p-wprc-goal", "p-project-waiting": "p-wprc-you", "p-project-spend": "p-wprc-done", "p-project-runs": "p-wprc-rest", "p-project-settings-sum": "p-wprc-rest" }),
  // What a project spent and its newest runs stand on its Overview: its Settings has its share and its last 24 hours.
  project: Object.freeze({
    ...Object.fromEntries(["council", "loads", "members", "defaults", "settled", "limits", "bundle", "delete", "size", "runs", "alloc"].map((id) => [`p-proj-${id}`, `p-wps-${id}`])),
    "p-proj-spend": "p-wps-alloc", "p-proj-sizing": "p-wps-size", "p-proj-recent": "p-wps-runs", "p-proj-triggers": "p-wps-runs",
  }),
});

/** The one panel a viewer's page left empty before issue #1363, and leaves empty now: Delete is an operator's. */
export const OPERATORS_PANELS = Object.freeze(["p-wps-delete"]);

const RUN = "a".repeat(64);

/** `[address, the page it lands on, the query that page reads]`, the address as a person or a link had it. */
export const PROJECT_ADDRESSES_BEFORE_1363 = Object.freeze([
  ["/projects", "projects", {}],
  ["/projects/billing", "project-home", { id: "billing" }],
  // Issue #1285: a project whose id one of the console's own pages takes has its Overview one segment further.
  ["/projects/timeline/overview", "project-home", { id: "timeline" }],
  ["/projects/lists/overview", "project-home", { id: "lists" }],
  ["/projects/billing/runs", "project-runs", { id: "billing" }],
  ["/projects/billing/runs?before=1765000000000", "project-runs", { id: "billing", before: 1765000000000 }],
  ["/projects/billing/skills", "project-skills", { id: "billing" }],
  ["/projects/billing/skills?skill=fix", "project-skills", { id: "billing", skill: "fix" }],
  ["/projects/billing/council", "council", { id: "billing" }],
  [`/projects/billing/council?run=${RUN}`, "council", { id: "billing", run: RUN }],
  [`/projects/billing/council?run=${RUN}#p-wco-votes`, "council", { id: "billing", run: RUN }],
  ["/projects/billing/settings", "project", { id: "billing" }],
  // Before issue #1259 a project had one page, under Configuration.
  ["/config/project?id=billing", "project", { id: "billing" }],
  ...Object.keys(OLD_PROJECT_PANELS.projects).map((id) => [`/projects#${id}`, "projects", {}]),
  ...Object.keys(OLD_PROJECT_PANELS["project-home"]).map((id) => [`/projects/billing#${id}`, "project-home", { id: "billing" }]),
  ...Object.keys(OLD_PROJECT_PANELS.project).flatMap((id) => [`/projects/billing/settings#${id}`, `/config/project?id=billing#${id}`].map((address) => [address, "project", { id: "billing" }])),
]);
