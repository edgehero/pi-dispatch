/**
 * A section's views (issue #1259; since #1356 the WorkShell card's `wf-views` row): under a page's head, the pages of its
 * section, the one shown current. One renderer for every section, from `sections.mjs`, so a tab cannot point where its
 * section does not.
 *
 * A tab whose page is an operator's (Sandboxes, the audit log) is left out of a viewer's row, as the sidebar leaves out
 * a page a role may not open. A page that is one subject of a tab's list (a watch board, a starter) draws the row with that tab
 * current, as the list's; a resident's page draws Automation's row with none current (`residentTabs`).
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { viewName } from "../project-view-draw.mjs";
import { projectViewEntry } from "../project-view-page.mjs";
import { AUTOMATION_TABS, PROJECT_TABS, sectionOf } from "../sections.mjs";

/** The tab a page that draws a row counts as: a board and a dispatcher as Watch, a starter as Starters; any other page as itself. */
const COUNTS_AS = Object.freeze({ "watch-board": "watch", dispatchers: "watch", starter: "starters", "answer-rules": "parked", "host-add": "fleet", upgrade: "fleet" });


/** Section `id`'s tab row for `view`, with `current` (a tab's page, or null for none) the tab shown current. */
export function sectionTabs(view, id, current = COUNTS_AS[view?.page] ?? view?.page ?? null) {
  const section = sectionOf(id);
  if (section === null || section.tabs.length === 0) return null;
  const items = section.tabs.filter(([, , only]) => only !== "operator" || view?.role === "operator").map(([page, label, , icon]) => {
    const [name, anchor] = page.split("#");
    return { href: `${hrefOf(name)}${anchor ? `#${anchor}` : ""}`, label, icon: icon ?? null, current: page === current };
  });
  return ui.tabs(items, { label: `${section.label} views` });
}

/** How many of a project's own views have a tab. */
export const VIEW_TABS_MAX = 6;
/** A view's title on its tab: the start of a long one, whose whole is on the view itself. */
const tabName = (name) => ([...name].length > 32 ? `${[...name].slice(0, 31).join("").trimEnd()}…` : name);
/** A project's tab row: its Overview, its board and its roadmap (issue #1254) as lanes and in time, its own views (#1328), what it knows (#1317), its runs, its skills (issue #1355) and its settings, for the project the page's query names. */
export function projectTabs(view) {
  const id = view?.query?.id;
  if (typeof id !== "string" || id === "") return null;
  // Issue #1363: a roadmap item's page stands under the Roadmap tab, which stays marked there.
  // Issue #1719: and its main under Overview, whose line leads there.
  const at = view.page === "project-roadmap-item" ? "project-roadmap" : view.page === "project-main" ? "project-home" : view.page;
  // Issue #1328: a project's Views page with no view named draws the one the project opens with, so that one's tab is marked.
  const plain = at === "project-views" && view.query.view === undefined && view.query.proposal === undefined && view.query.form === undefined;
  const asked = plain ? projectViewEntry(view.data?.projectViews ?? null).id : view.query.view ?? null;
  // Issue #1674: a project whose Roadmap opens on the timeline (`roadmap-view`) has that tab marked there, and its Roadmap tab names the rows.
  const timed = at === "project-roadmap" && view.data?.roadmap?.view === "timeline";
  const shown = at !== "project-roadmap" ? asked : (view.query.view ?? (timed ? "timeline" : "lanes")) === "timeline" ? "timeline" : null;
  const row = PROJECT_TABS.map(([page, label, icon, query = {}]) => ({ href: hrefOf(page, { id, ...(timed && page === "project-roadmap" && query.view === undefined ? { view: "lanes" } : {}), ...query }), label, icon, current: at === page && (query.view ?? null) === shown }));
  // Issue #1363: and each view the project has adopted, after the built-in ones, by its title to an operator; one with no room is on their page.
  const state = view.data?.projectViews ?? null;
  const kept = Array.isArray(state?.views) ? state.views : [];
  const own = kept.slice(0, VIEW_TABS_MAX).map((v) => ({ href: hrefOf("project-views", { id, view: v.id }), label: tabName(viewName(v, view)), current: at === "project-views" && asked === v.id }));
  const more = kept.length > VIEW_TABS_MAX ? [{ href: `${hrefOf("project-views", { id })}#p-wvc-all`, label: `${kept.length - VIEW_TABS_MAX} more`, current: at === "project-views" && kept.slice(VIEW_TABS_MAX).some((v) => v.id === asked) }] : [];
  // Its own views stand after the built-in ones and before its settings.
  const at4 = PROJECT_TABS.findIndex(([page]) => page === "project");
  return ui.tabs([...row.slice(0, at4), ...own, ...more, ...row.slice(at4)], { label: "Project views" });
}

/**
 * Issue #1359: one automation's tab row (the WorkAutomation card's): its Overview, its tasks, its Edit tab, its merging and its
 * history, each at the row the page's query names. Every tab is a link with its own address, so it works with no script.
 */
export function automationPageTabs(view) {
  const index = view?.query?.index;
  if (!Number.isSafeInteger(index)) return null;
  // A page opened from a refused run keeps that run on every tab, so a fix confirmed on its Edit or History tab is linked to it.
  const because = typeof view.query.becauseRun === "string" ? { becauseRun: view.query.becauseRun } : {};
  // Its Edit tab is Settings to a reader who changes nothing there (the card's viewer and read-only console).
  const edit = view?.role === "operator" && view?.readOnly !== true ? "Edit" : "Settings";
  return ui.tabs(AUTOMATION_TABS.map(([page, label, icon]) => ({ href: hrefOf(page, { index, ...because }), label: page === "trigger-edit" ? edit : label, icon, current: view.page === page })), { label: "Automation views" });
}

/** Issue #1361: one machine's two tabs, each at the machine the page's query names. Its Settings are an operator's, and Retire stands under them, as its disk does under its Overview. */
export function machineTabs(view) {
  const name = view?.query?.name;
  if (typeof name !== "string" || name === "") return null;
  const tabs = [["host", "Overview", "home"], ...(view.role === "operator" ? [["host-settings", "Settings", "config"]] : [])];
  return ui.tabs(tabs.map(([page, label, icon]) => ({ href: hrefOf(page, { name }), label, icon, current: (view.page === "host-retire" ? "host-settings" : view.page === "host-disk" ? "host" : view.page) === page })), { label: "Machine views" });
}

/** The panels that draw a row. */
export const runsTabs = (view) => sectionTabs(view, "runs");
export const automationTabs = (view) => sectionTabs(view, "automation");
/** Issue #1254: Projects' own row, All projects, the Timeline of every roadmap and the central lists. */
export const projectsSectionTabs = (view) => sectionTabs(view, "projects");
export const fleetSectionTabs = (view) => sectionTabs(view, "fleet");
/** Issue #1362: Settings' sections, a list beside the one that is open (the WorkSettingsCalm card's `st__nav`), in a row on a phone. */
export function settingsNav(view) {
  const items = sectionOf("settings").tabs.filter(([, , only]) => only !== "operator" || view?.role === "operator");
  return html`<nav class="st__nav" aria-label="Settings">${items.map(([page, label]) => html`<a href="${hrefOf(page)}"${page === view?.page ? html` aria-current="page"` : null}>${label}</a>`)}</nav>`;
}
