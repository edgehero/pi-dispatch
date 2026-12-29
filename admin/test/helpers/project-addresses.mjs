/**
 * Every address the project pages answered on before issue #1363 drew the Projects list, a project's Overview and its
 * Settings from their cards, each with the query forms its page took then, and the page it lands on now. The roadmap
 * pages' are `roadmap-addresses.mjs`'s. Read out of the console of the last releases before it: the addresses of the
 * route table and of `OLD_ADDRESSES`, and every link its pages, `docs/console.md` and an issue drew to one.
 * `console-addresses.test.mjs` walks each by the console's own rules and in its script, and `console-server.test.mjs`
 * through the server, both as an operator and as a viewer.
 */

import { OLD_PROJECT_ANCHORS } from "../../src/console/addresses.mjs";

/** The old pages' panels, each the id an anchor named it by, with the panel that took its part. */
export const OLD_PROJECT_PANELS = Object.freeze({
  projects: Object.freeze({ "p-projects-list": "p-wpc-list", "p-projects-stuck": "p-wpc-soon", "p-roadmap-now": "p-wpc-list" }),
  "project-home": Object.freeze({ "p-project-board": "p-wprc-goal", "p-project-now": "p-wprc-goal", "p-project-goals": "p-wprc-goal", "p-project-waiting": "p-wprc-you", "p-project-spend": "p-wprc-done", "p-project-runs": "p-wprc-rest", "p-project-settings-sum": "p-wprc-rest" }),
});

/**
 * Issue #1709: a council's run leads with what came of it, and what stood in panels of its own is behind a link of one of
 * these. The parts of a project's Settings went to a page each: `OLD_PROJECT_ANCHORS` (addresses.mjs) names the page too.
 */
export const OLD_COUNCIL_PANELS = Object.freeze({ "p-wco-states": "p-wcoc-out", "p-wco-request": "p-wcoc-out", "p-wco-head": "p-wcoc-out", "p-wco-votes": "p-wcoc-votes", "p-wco-count": "p-wcoc-why", "p-wco-knew": "p-wcoc-knew", "p-wco-records": "p-wcoc-rest", "p-wco-run": "p-wcoc-rest" });

/** The one panel a viewer's page leaves empty: what a council's members read is an operator's, as it was before issue #1709. */
export const OPERATORS_PANELS = Object.freeze(["p-wcoc-knew"]);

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
  ...Object.keys(OLD_COUNCIL_PANELS).map((id) => [`/projects/billing/council?run=${RUN}#${id}`, "council", { id: "billing", run: RUN }]),
  ["/projects/billing/settings", "project", { id: "billing" }],
  // Before issue #1259 a project had one page, under Configuration.
  ["/config/project?id=billing", "project", { id: "billing" }],
  ...Object.keys(OLD_PROJECT_PANELS.projects).map((id) => [`/projects#${id}`, "projects", {}]),
  ...Object.keys(OLD_PROJECT_PANELS["project-home"]).map((id) => [`/projects/billing#${id}`, "project-home", { id: "billing" }]),
  ...Object.keys(OLD_PROJECT_ANCHORS).flatMap((id) => [`/projects/billing/settings#${id}`, `/config/project?id=billing#${id}`].map((address) => [address, "project", { id: "billing" }])),
]);
