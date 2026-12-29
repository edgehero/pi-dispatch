/**
 * The console's nine sections (issue #1257, decided 6 Dec; built in #1259): the bar, in its order, and each section's
 * tabs. Each section answers one question, and every page is in exactly one (`PAGES[name].section`), so "where is it?"
 * has one answer: what pi works on, and what of it waits for a person, is in Tasks (the board and Needs you), what starts
 * work on its own is in Automation, what a project works toward is in Projects.
 *
 * A LEAF, imported by the shell (the bar) and by the panels that draw a section's tab row (`panels/section-tabs.mjs`).
 * A section's `page` is the page its pill opens; a tab is `[page, label, role?, icon?]`, the role `operator` on a tab whose page
 * is an operator's (Sandboxes, the audit log), so a viewer's row leaves it out; `section-tabs.test` holds the mark to
 * `PAGES[page].auth`. The fleet chat is a button on
 * every page, never a section, and the sign-in and error pages are in none.
 *
 * Tabs the designs draw that are not built yet are left out here, not drawn dead: each joins its row with the page that holds it.
 */

/** The bar: `{ id, label, icon, page, tabs }`, in its order. */
export const SECTIONS = Object.freeze([
  Object.freeze({ id: "home", label: "Home", icon: "home", page: "overview", tabs: Object.freeze([]) }),
  Object.freeze({ id: "tasks", label: "Tasks", icon: "issue", page: "tasks", tabs: Object.freeze([["tasks", "Board", null, "layers"], ["parked", "Needs you"]]) }),
  Object.freeze({ id: "system", label: "System", icon: "fleet", page: "system", tabs: Object.freeze([]) }),
  Object.freeze({ id: "runs", label: "Runs", icon: "runs", page: "runs", tabs: Object.freeze([["runs", "Runs"], ["outcomes", "Outcomes"], ["zero-touch", "Zero touch"], ["kept-pages", "Kept pages"], ["sandboxes", "Sandboxes", "operator"]]) }),
  // Issue #1674: every goal of every project, in one place.
  Object.freeze({ id: "goals", label: "Goals", icon: "flag", page: "goals", tabs: Object.freeze([]) }),
  Object.freeze({ id: "projects", label: "Projects", icon: "folder", page: "projects", tabs: Object.freeze([["projects", "Projects"], ["projects-timeline", "Timeline", null, "clock"], ["projects-lists", "Lists"]]) }),
  Object.freeze({ id: "automation", label: "Automation", icon: "bolt", page: "automation", tabs: Object.freeze([["automation", "All"], ["automation-map", "Map"], ["trigger-check", "Check an event"], ["watch", "Watch"], ["residents", "Always on"], ["starters", "Starters"]]) }),
  Object.freeze({ id: "fleet", label: "Fleet", icon: "fleet", page: "fleet", tabs: Object.freeze([["fleet", "Machines"], ["jobs", "Jobs"], ["locks", "Locks"], ["network", "Network"], ["venues", "Venues"]]) }),
  Object.freeze({ id: "spend", label: "Spend", icon: "spend", page: "insights", tabs: Object.freeze([["insights", "Spend"], ["insights-budget-split", "Budget split"], ["insights-capacity", "Capacity"], ["insights-breakdown", "Breakdown"], ["models", "Models"]]) }),
  Object.freeze({ id: "settings", label: "Settings", icon: "config", page: "config", tabs: Object.freeze([["config", "General"], ["settings-defaults", "Defaults for every job"], ["settings-notifications", "Notifications"], ["settings-integrations", "Integrations"], ["connections", "Connections"], ["secrets", "Secrets"], ["devices", "Access"], ["settings-credentials", "What jobs hold"], ["updates", "Updates"], ["audit", "Audit log", "operator"], ["settings-backup", "Backup"]]) }),
]);

/**
 * The sidebar (issue #1356, the WorkShell card): the sections in the one layout's words and order. Work first (Home,
 * Goals, Tasks, Projects, Automations), then System with its health line (Runs, Fleet, Spend, Settings). Each entry is
 * `[sectionId, label, icon]`; its link is the section's `page` above, so a section moves in one place. Tasks opens the
 * board (#1357), and Automations is the Automation section, renamed on the first layer.
 * New task stands above them (issue #1358, `shell.mjs`): it is an act, not a place, so it is no section of its own.
 */
export const SIDEBAR = Object.freeze({
  work: Object.freeze([["home", "Home", "home"], ["goals", "Goals", "flag"], ["tasks", "Tasks", "issue"], ["projects", "Projects", "folder"], ["automation", "Automations", "bolt"]]),
  system: Object.freeze([["runs", "Runs", "runs"], ["fleet", "Fleet", "fleet"], ["spend", "Spend", "spend"], ["settings", "Settings", "config"]]),
});

/** A project's own tabs, on each of its pages, each with its mark (the WorkProjectCalm card's row): `[page, label, icon]`. Its own views stand before Settings. */
export const PROJECT_TABS = Object.freeze([["project-home", "Overview", "home"], ["project-views", "Board", "layers", { view: "work-board" }], ["project-roadmap", "Roadmap", "flag"], ["project-progress", "Progress", null], ["project-roadmap", "Timeline", "clock", { view: "timeline" }], ["project-runs", "Runs", null], ["project-knowledge", "Knowledge", "info"], ["project-skills", "Skills", "skill"], ["project", "Settings", "config"]]);

/** Issue #1359: one automation's own tabs, on each of its pages (the WorkAutomation card's row): `[page, label, icon]`. */
export const AUTOMATION_TABS = Object.freeze([["trigger", "Overview", "home"], ["trigger-tasks", "Tasks", null], ["trigger-edit", "Edit", null], ["trigger-merging", "Merging", null], ["trigger-history", "History", null]]);

/** The section `id` names, or null. */
export function sectionOf(id) {
  return SECTIONS.find((s) => s.id === id) ?? null;
}
