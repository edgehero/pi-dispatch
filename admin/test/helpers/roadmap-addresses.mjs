/**
 * Every address the roadmap pages answered on before #1556 drew the first of them from its card (issue #1363, its last
 * part), each with the query forms its page took then, and the page it lands on now: a project's Roadmap tab with its
 * `view` and `repo`, Projects > Timeline, which took no query, and Projects > Lists with `?id=`; the roadmap of a project
 * whose id one of the console's own pages takes, which #1285 kept on the project (`/projects/timeline/roadmap`); and every
 * old panel's anchor, which a link or a bookmark named a panel by (Needs you and a council's page linked
 * `#p-roadmap-waiting`). No address of `OLD_ADDRESSES` named a roadmap page: before #1259 there was none.
 * `console-addresses.test.mjs` walks each by the console's own rules and `console-server.test.mjs` through the server.
 */
import { OLD_PANEL_ANCHORS } from "../../src/console/addresses.mjs";

/** The old pages' panels by page, before #1556 (`pages.mjs` PANELS then), each the id an anchor named it by. */
export const OLD_ROADMAP_PANELS = Object.freeze({
  "project-roadmap": Object.freeze(["p-roadmap-state", "p-roadmap-lanes", "p-roadmap-plan", "p-roadmap-timeline", "p-roadmap-waiting", "p-roadmap-drive", "p-roadmap-goals", "p-roadmap-settings", "p-roadmap-changes"]),
  "projects-timeline": Object.freeze(["p-projects-timeline"]),
  "projects-lists": Object.freeze(["p-lists-state", "p-lists", "p-list-lanes", "p-list-about", "p-list-changes"]),
});

const REPO = encodeURIComponent("github:acme/web");

/** `[address, the page it lands on]`, the address as a person or a link had it before #1556. */
export const ROADMAP_ADDRESSES_BEFORE_1556 = Object.freeze([
  // A project's Roadmap tab, its view (the lanes, or the Timeline in their place) and its repository filter, alone and together.
  ["/projects/web/roadmap", "project-roadmap"],
  ["/projects/web/roadmap?view=lanes", "project-roadmap"],
  ["/projects/web/roadmap?view=timeline", "project-roadmap"],
  [`/projects/web/roadmap?repo=${REPO}`, "project-roadmap"],
  [`/projects/web/roadmap?repo=${REPO}&view=timeline`, "project-roadmap"],
  [`/projects/web/roadmap?view=lanes&repo=${REPO}`, "project-roadmap"],
  // Issue #1285: a project whose id one of the console's pages takes keeps its roadmap under its own id.
  ["/projects/timeline/roadmap", "project-roadmap"],
  ["/projects/lists/roadmap?view=timeline", "project-roadmap"],
  // Every project's timeline, which took no query, and the central lists, with the list drawn whole.
  ["/projects/timeline", "projects-timeline"],
  ["/projects/lists", "projects-lists"],
  ["/projects/lists?id=launch", "projects-lists"],
  // Each old panel by its anchor, on its page's address (the Roadmap tab's with the query a link wrote).
  ...OLD_ROADMAP_PANELS["project-roadmap"].map((id) => [`/projects/web/roadmap#${id}`, "project-roadmap"]),
  ["/projects/web/roadmap?view=timeline#p-roadmap-timeline", "project-roadmap"],
  ...OLD_ROADMAP_PANELS["projects-timeline"].map((id) => [`/projects/timeline#${id}`, "projects-timeline"]),
  ...OLD_ROADMAP_PANELS["projects-lists"].map((id) => [`/projects/lists?id=launch#${id}`, "projects-lists"]),
]);

/** The anchor an address names, or null, and where it lands: `OLD_PANEL_ANCHORS`' answer. */
export function anchorOf(address) {
  const at = address.indexOf("#");
  if (at === -1) return null;
  const id = address.slice(at + 1);
  return { id, to: Object.hasOwn(OLD_PANEL_ANCHORS, id) ? OLD_PANEL_ANCHORS[id] : null };
}

/** The address as a browser sends it: never its fragment. */
export const sentOf = (address) => (address.includes("#") ? address.slice(0, address.indexOf("#")) : address);
