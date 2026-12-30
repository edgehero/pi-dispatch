/**
 * Every console page's address, in one table (issue #1259): the path each page answers on, the pages whose path holds
 * one of their parameters, and every address a page answered on before the console moved into its sections, with the
 * page it moved to.
 *
 * A LEAF, imported by `pages.mjs` (whose `PAGES` takes its paths from here), by the kit's `pageHref`, by the server's
 * routes and redirects, by the panels, and by the read models and words outside the console that build a link. One
 * table, so a page cannot move while a link to its old address stays drawn: `console-addresses.test.mjs` reads every
 * golden for an `href` this table does not answer.
 *
 * PATH PARAMETERS. Five pages carry their subject in the path: a task (`/tasks/github%3Aacme%2Fweb%2312`), a trigger (`/automation/triggers/3`), a resident and a
 * starter (`/automation/residents/triage`), a project (`/projects/billing/settings`). The path names the parameter the
 * page's query already takes (`:index`, `:name`, `:id`), so `parsePageQuery`, the live stream's `data-query` and every
 * panel see the same query as before; only the address changes. One page carries two (issue #1363): a roadmap item, under
 * its project (`/projects/web/roadmap/github%3Aacme%2Fweb%2312`), each its own segment. A trigger's segment is the row number a person sees, its
 * index plus one (the Automations list numbers its rows from 1, and a link reading "Trigger 3" opens `/automation/triggers/3`).
 *
 * OLD ADDRESSES answer for good with a 308 to the page they moved to, the query kept (`newAddressOf`), so a bookmark, a
 * link in an issue comment, a canary report written before the move and a sign-in link's `next` keep working.
 */

/** Each page's path, by its `PAGES` key. A `:key` segment is the page's own query parameter, written into the path. */
export const PAGE_PATHS = Object.freeze({
  setup: "/setup",
  // Issue #1762: the five questions after it.
  "setup-talk": "/setup/talk",
  overview: "/",
  system: "/system",
  timeline: "/timeline",
  runs: "/runs",
  sandboxes: "/runs/sandboxes",
  // Issue #1308: what the runs delivered.
  outcomes: "/runs/outcomes",
  "zero-touch": "/runs/zero-touch",
  run: "/run",
  // Issue #1271: every kept file, whichever host keeps it; `/runs/kept` is one of them.
  "kept-pages": "/runs/kept-pages",
  artifact: "/runs/kept",
  // Issue #1357: every task as a board of the six lanes or a list, one open beside it. Needs you keeps the Parked inbox's address.
  tasks: "/tasks",
  // Issue #1357: one task's own page, its item as one segment (`github:acme/web#12`, percent-encoded).
  task: "/tasks/:item",
  // Issue #1358: New task, the WorkNewTaskCalm card.
  "task-new": "/tasks/new",
  parked: "/parked",
  "answer-rules": "/parked/rules",
  // Issue #1580: one fault behind several stopped runs, whose request no task owns.
  fault: "/parked/fault",
  insights: "/spend",
  "insights-budget-split": "/spend/budget-split",
  "insights-capacity": "/spend/capacity",
  "insights-breakdown": "/spend/breakdown",
  models: "/spend/models",
  // Issue #1361: Models > Change, a role, a pool's weights, a canary and what doctor asks about models.
  "models-edit": "/spend/models/edit",
  // Issue #1683: every model and pool with all its numbers, one click from Models, and the page of one shared pool.
  "models-all": "/spend/models/all",
  "model-pool": "/spend/models/pool",
  fleet: "/fleet",
  host: "/fleet/host",
  // Issue #1715: its disk, a page under it.
  "host-disk": "/fleet/host/disk",
  "host-settings": "/fleet/host/settings",
  "host-retire": "/fleet/host/retire",
  "host-add": "/fleet/add",
  upgrade: "/fleet/upgrade",
  // Issue #1361: Fleet's other views, each a page of its own (the WorkJobsCalm, WorkLocksCalm and WorkVenuesCalm cards).
  jobs: "/fleet/jobs",
  locks: "/fleet/locks",
  network: "/fleet/network",
  venues: "/fleet/venues",
  trigger: "/automation/triggers/:index",
  // Issue #1359: one automation's other tabs (the WorkAutomation card), each under its row.
  "trigger-tasks": "/automation/triggers/:index/tasks",
  "trigger-edit": "/automation/triggers/:index/edit",
  "trigger-merging": "/automation/triggers/:index/merging",
  "trigger-history": "/automation/triggers/:index/history",
  "trigger-add": "/automation/triggers/new",
  "trigger-check": "/automation/check",
  // Issue #1359: Automations > Map, which starts which skill and what calls what (the WorkFlowsMapCalm card). It was Spend's
  // Flows map until then, and `/spend/flows` answers with this page.
  "automation-map": "/automation/map",
  watch: "/automation/watch",
  "watch-board": "/automation/watch/board",
  dispatchers: "/automation/dispatchers",
  residents: "/automation/residents",
  // Issue #1359: New always-on automation (the WorkResidentEditCalm card), a fixed path matched before a resident's, so the name
  // `new` is this page's, and the planner refuses it for an always-on automation (`resident-plans.mjs`).
  "resident-new": "/automation/residents/new",
  resident: "/automation/residents/:name",
  // Issue #1359: an always-on automation's other tabs: its messages, its history and its entry.
  "resident-messages": "/automation/residents/:name/messages",
  "resident-history": "/automation/residents/:name/history",
  "resident-edit": "/automation/residents/:name/edit",
  starters: "/automation/starters",
  starter: "/automation/starters/:name",
  // Issue #1674: every goal over time, and one goal (the WorkGoals and WorkGoalPage cards).
  goals: "/goals",
  goal: "/goals/:id",
  projects: "/projects",
  // Issue #1254: every project's roadmap on one timeline. An exact path, matched before `/projects/:id`, so a project of
  // the id `timeline` (which the console refuses to make, and the worker still loads) has its Overview at
  // `/projects/timeline/overview` (`PROJECT_HOME_ALIAS`, issue #1285).
  "projects-timeline": "/projects/timeline",
  // Central lists: every list across projects, one of them drawn whole. Exact too, so a project of the id `lists` has
  // its Overview at `/projects/lists/overview`, as one of the id `timeline` has.
  "projects-lists": "/projects/lists",
  // Issue #1708: where a project is made. Exact as well, so one of the id `new` has its Overview at `/projects/new/overview`.
  "project-new": "/projects/new",
  "project-home": "/projects/:id",
  "project-runs": "/projects/:id/runs",
  "project-roadmap": "/projects/:id/roadmap",
  // Issue #1363: the newest update of a project's roadmap (the WorkRoadmapRunCalm card).
  // Before the item's pattern below: patterns are tried in this order, and "update" is never an item's reference.
  "project-roadmap-update": "/projects/:id/roadmap/update",
  // Issue #1363: one item of a project's roadmap (the WorkRoadmapItemCalm card), the item by its reference, as a task's page
  // names it, one segment percent-encoded (`/projects/web/roadmap/github%3Aacme%2Fweb%2312`). Its project is the path's too.
  "project-roadmap-item": "/projects/:id/roadmap/:item",
  "project-skills": "/projects/:id/skills",
  // Issue #1317: what a project knows (the WorkKnowledgeCalm card), the form it has open in its query.
  "project-knowledge": "/projects/:id/knowledge",
  // Issue #1668: what works in the project, week by week.
  "project-progress": "/projects/:id/progress",
  // Issue #1719: whether its default branch works after a merge (the WorkAfterMergeCalm card), of several repositories the one in its query.
  "project-main": "/projects/:id/main",
  // Issue #1328: a project's views, one at a time (the WorkViewsCalm card), the one, the proposal or the form it has open in its query.
  "project-views": "/projects/:id/views",
  council: "/projects/:id/council",
  project: "/projects/:id/settings",
  // Issue #1709: a project's Settings open as one page, and each group of them has an address of its own (PROJECT_SECTIONS).
  "project-council": "/projects/:id/settings/council",
  "project-answers": "/projects/:id/settings/answers",
  "project-health": "/projects/:id/settings/health",
  "project-money": "/projects/:id/settings/money",
  "project-kinds": "/projects/:id/settings/kinds",
  "project-secrets": "/projects/:id/settings/secrets",
  "project-repositories": "/projects/:id/settings/repositories",
  automation: "/automation",
  config: "/settings",
  secrets: "/settings/secrets",
  connections: "/settings/connections",
  "connections-subscriptions": "/settings/connections/subscriptions",
  // Issue #1756: when each sign-in ends, and the steps of signing in again (the WorkSignInAgain card).
  "connections-sign-in": "/settings/connections/subscriptions/sign-in",
  "connections-mcp": "/settings/connections/mcp",
  devices: "/settings/access",
  audit: "/settings/audit",
  updates: "/settings/updates",
  // Issue #1362: three sections of Settings that were cards of other pages (the WorkSettingsCalm card).
  "settings-notifications": "/settings/notifications",
  "settings-integrations": "/settings/integrations",
  "settings-credentials": "/settings/credentials",
  "settings-backup": "/settings/backup",
  // Issue #1722: what every job gets, when nothing starts, and who has a limit of its own (the WorkDefaultsCalm card).
  "settings-defaults": "/settings/defaults",
  chat: "/chat",
});

/**
 * The pages a run's policy refusal links to with `?becauseRun=<run>` (issue #1012's fix-up): the settings a refused
 * touch can be fixed in. The page script tags every link to one of them on a page drawn for a run, so their paths are
 * written into it (`BECAUSE_RUN_PATH_SOURCE`) rather than a prefix: since issue #1259 they live under Settings,
 * Automation and Projects.
 */
export const BECAUSE_RUN_PAGES = Object.freeze(["config", "settings-defaults", "trigger", "trigger-tasks", "trigger-edit", "trigger-merging", "trigger-history", "trigger-add", "secrets", "connections", "updates", "project", "project-council", "project-answers", "project-health", "project-money", "project-kinds", "project-secrets", "project-repositories"]);

/** Issue #1709: the sections of a project's Settings, in the order its list and the Settings page draw them: `[page, label]`. */
export const PROJECT_SECTIONS = Object.freeze([["project-council", "Council"], ["project-answers", "Answers"], ["project-health", "Health targets"], ["project-money", "Money and size"], ["project-kinds", "Kinds of work"], ["project-secrets", "Secrets and network"], ["project-repositories", "Repositories"]].map((row) => Object.freeze(row)));
/** A project's Settings and its sections: the pages that read and draw one project's own configuration. */
export const PROJECT_SETTINGS_PAGES = Object.freeze(["project", ...PROJECT_SECTIONS.map(([page]) => page)]);

/** What a page's path parameter shows beyond its value: a trigger's row number is its index plus one. */
const PATH_OFFSETS = Object.freeze({ trigger: 1, "trigger-tasks": 1, "trigger-edit": 1, "trigger-merging": 1, "trigger-history": 1 });

/**
 * Issue #1285: the project ids the console's own addresses take, restated from `RESERVED_PROJECT_IDS`
 * (worker/src/project-id.mjs; this module imports nothing, and a test holds the two equal). A project of one of these ids
 * has its Overview at `PROJECT_HOME_ALIAS`, which answers for every project and is written only for these.
 */
export const RESERVED_PROJECT_IDS = Object.freeze(["timeline", "lists", "new"]);
export const PROJECT_HOME_ALIAS = "/projects/:id/overview";

/** A trigger's row number in a path: a whole number from 1, at most the index rule's bound (999999) plus one. */
const ROW_RE = /^[1-9]\d{0,6}$/;

/**
 * The parameters a path template carries, or null for a fixed path: `{ keys, texts }`, each `:key` segment's key in the
 * path's order and the fixed text around them (`texts` one longer than `keys`), so the path is `texts[0]`, `/` and the first
 * value, `texts[1]`, and so on. Issue #1363: one roadmap item's page carries two, its project and the item
 * (`/projects/:id/roadmap/:item`); every other page one or none.
 */
function templateOf(path) {
  const pieces = path.split(/\/:([a-z]+)(?=\/|$)/);
  if (pieces.length === 1) return null;
  return { keys: pieces.filter((_, i) => i % 2 === 1), texts: pieces.filter((_, i) => i % 2 === 0) };
}

/** A path template as a regular expression's source: each parameter one segment, `segment` its pattern. */
function patternSource(t, segment) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return t.texts.map((text, i) => (i === 0 ? esc(text) : `/${segment}${esc(text)}`)).join("");
}

/** The path segment for a page's parameter value, or null for a value the path cannot carry. */
function segmentOf(name, value) {
  if (value === null || value === undefined || value === "") return null;
  const offset = PATH_OFFSETS[name] ?? 0;
  if (offset !== 0) {
    const text = String(value);
    // The index rule's own form (`parsePageQuery`): no sign, no leading zero, at most six digits.
    if (!/^(?:0|[1-9]\d{0,5})$/.test(text)) return null;
    return String(Number(text) + offset);
  }
  return encodeURIComponent(String(value));
}

/** A path segment back to the page's parameter value, or null for a segment that is not one. */
function valueOf(name, segment) {
  let text;
  try {
    text = decodeURIComponent(segment);
  } catch {
    return null;
  }
  if (text === "") return null;
  const offset = PATH_OFFSETS[name] ?? 0;
  if (offset !== 0) return ROW_RE.test(text) && Number(text) <= 1000000 ? String(Number(text) - offset) : null;
  return text;
}

/**
 * The parameter key a page's path carries (`index`, `name`, `id`), or null for a page whose path is fixed. A path that
 * carries two (issue #1363, a roadmap item's: its project, then the item) answers its last, the page's own subject.
 */
export function pathParamOf(name) {
  const path = Object.hasOwn(PAGE_PATHS, name) ? PAGE_PATHS[name] : null;
  return path === null ? null : templateOf(path)?.keys.at(-1) ?? null;
}

/**
 * A page's address with its query, from a path template: `template` is the page's path (`PAGES[name].path`, which is
 * `PAGE_PATHS[name]`), `query` an object (a value list repeated, null and "" left out) or a `URLSearchParams`. A path
 * parameter is taken out of the query and written into the path; null when the page's path needs one the query lacks.
 */
export function fillPath(name, template, query = null) {
  if (typeof template !== "string") return null;
  const q = new URLSearchParams();
  if (query instanceof URLSearchParams) {
    for (const [k, v] of query) q.append(k, v);
  } else if (query !== null && typeof query === "object") {
    for (const [k, v] of Object.entries(query)) for (const one of Array.isArray(v) ? v : [v]) if (one !== null && one !== undefined && one !== "") q.append(k, String(one));
  }
  // Issue #1285: a project whose id one of the console's own pages takes has its Overview at the alias, through every
  // writer of the address (`hrefOf`, the kit's `pageHref`, the shell's Reload and the fleet chat's page).
  if (name === "project-home" && template === PAGE_PATHS["project-home"] && RESERVED_PROJECT_IDS.includes(q.getAll("id").length === 1 ? q.get("id") : "")) template = PROJECT_HOME_ALIAS;
  let path = template;
  const t = templateOf(template);
  if (t !== null) {
    const segments = [];
    for (const key of t.keys) {
      const values = q.getAll(key);
      const segment = values.length === 1 ? segmentOf(name, values[0]) : null;
      if (segment === null) return null;
      segments.push(segment);
    }
    for (const key of t.keys) q.delete(key);
    path = t.texts.map((text, i) => (i === 0 ? text : `/${segments[i - 1]}${text}`)).join("");
  }
  const s = q.toString();
  return s === "" ? path : `${path}?${s}`;
}

/** Page `name`'s address with `query`, or null for no such page (or a path parameter the query does not give). */
export function hrefOf(name, query = null) {
  if (typeof name !== "string" || !Object.hasOwn(PAGE_PATHS, name)) return null;
  return fillPath(name, PAGE_PATHS[name], query);
}

/** The patterns of the pages whose path carries a parameter, built once: `[name, regex, keys]`. */
const PATTERNS = Object.freeze([...Object.entries(PAGE_PATHS), ["project-home", PROJECT_HOME_ALIAS]].flatMap(([name, path]) => {
  const t = templateOf(path);
  if (t === null) return [];
  return [Object.freeze([name, new RegExp(`^${patternSource(t, "([^/]+)")}$`), Object.freeze(t.keys)])];
}));

/**
 * The page a path names, for a path no page answers on exactly: `{ name, key, value }` (the path parameter as the
 * page's query takes it, not yet judged by `parsePageQuery`), or null. A fixed path wins over a pattern
 * (`/automation/triggers/new` is Add a trigger, never a trigger's row), so the caller looks fixed paths up first. A path
 * that carries two parameters (issue #1363) answers its last as `key` and `value`, the page's own subject, and those
 * before it in `within`, `[[key, value]]`, each value null where its segment is none.
 */
export function matchPagePath(pathname) {
  if (typeof pathname !== "string") return null;
  for (const [name, re, keys] of PATTERNS) {
    const m = re.exec(pathname);
    if (m === null) continue;
    const values = keys.map((_, i) => valueOf(name, m[i + 1]));
    const own = { name, key: keys.at(-1), value: values.at(-1) };
    return keys.length === 1 ? own : { ...own, within: keys.slice(0, -1).map((key, i) => [key, values[i]]) };
  }
  return null;
}

/** Each page's pattern, for the route table: `[name, regex]`. */
export const PAGE_PATTERNS = Object.freeze(PATTERNS.map(([name, re]) => Object.freeze([name, re])));

/**
 * Every address a page answered on before issue #1259, with the page it moved to. Each answers a GET or HEAD with a
 * 308 to that page's address, its query kept (a page that carries its subject in the path takes it out of the query).
 */
export const OLD_ADDRESSES = Object.freeze({
  "/models": "models",
  "/artifact": "artifact",
  "/insights": "insights",
  "/insights/budget-split": "insights-budget-split",
  "/insights/capacity": "insights-capacity",
  "/insights/breakdown": "insights-breakdown",
  // Issue #1359: the Flows map moved from Spend to Automations, Map.
  "/insights/flows": "automation-map",
  "/spend/flows": "automation-map",
  // Issue #1361: a venue's own page is Venues now, with that venue in full (`?name=`, kept).
  "/fleet/venue": "venues",
  "/fleet/residents": "residents",
  "/fleet/resident": "resident",
  // Issue #1359: the Triggers list is the Automations list now, a rule's page still under it.
  "/triggers": "automation",
  "/automation/triggers": "automation",
  "/triggers/check": "trigger-check",
  "/config/trigger": "trigger",
  "/config/trigger-add": "trigger-add",
  "/watch": "watch",
  "/watch/board": "watch-board",
  "/dispatchers": "dispatchers",
  "/starters": "starters",
  "/starters/starter": "starter",
  "/config/project": "project",
  "/config": "config",
  "/config/secrets": "secrets",
  "/config/connections": "connections",
  "/config/updates": "updates",
  "/config/devices": "devices",
  "/audit": "audit",
});

/**
 * The address an old one moved to, its query kept, or null when the old address carried no valid subject for a page
 * whose path needs one (`/config/trigger` with no `index`, or two). `/insights` with a what-if and a flow goes
 * straight to Breakdown, where `/insights` already sent it, so a saved estimate is one redirect, not two.
 */
export function newAddressOf(pathname, searchParams = new URLSearchParams()) {
  if (typeof pathname !== "string" || !Object.hasOwn(OLD_ADDRESSES, pathname)) return null;
  let params = new URLSearchParams(searchParams);
  let name = OLD_ADDRESSES[pathname];
  if (name === "insights" && params.get("whatif") && params.get("flow")) name = "insights-breakdown";
  // Issue #1359: a resident's message drawn whole goes straight to its Messages tab, one redirect and not two.
  if (name === "resident") {
    const messages = residentMessagesAddressOf(params);
    if (messages !== null) return messages;
  }
  // Issue #1711: every dispatcher is a part of Watch now, and an old address goes straight there too.
  if (name === "dispatchers") {
    const all = dispatchersAddressOf(params);
    if (all !== null) return all;
  }
  // Issue #1359: the map keeps its view, its selected rule, full paths and the project it was narrowed to. Its window is the
  // last 30 days now, so Spend's range is not carried: the map takes none, and a saved link with one would land on a refusal.
  if (name === "automation-map") params = new URLSearchParams([...params].filter(([key]) => MAP_KEPT_KEYS.includes(key)));
  return hrefOf(name, params);
}

/**
 * Issue #1363, its last part: the panels of the old layout's roadmap pages (a project's Roadmap tab, Projects > Timeline and
 * Projects > Lists, before #1556 drew the first of them from its card), by the anchor a link or a bookmark named one with,
 * and what took its part on the page at the same address. Needs you and a council's page linked `#p-roadmap-waiting` until
 * then. A fragment never reaches the server, so no redirect can move it: the page's script swaps it in place
 * (`script.mjs`), where the page draws the new one and nothing of the old id. The old Goals card and the roadmap's states land on the rows by goal (issue #1674), the states at their top; drive and the settings are parts of How this roadmap is kept; About this list is a fold of the board with no
 * anchor of its own, so its old anchor lands on the board, and so does what held the old page, which stands at its top.
 */
export const OLD_PANEL_ANCHORS = Object.freeze({
  // Issue #1719: one fault's own cards, drawn calm.
  "p-wfl-ask": "p-wflc-ask", "p-wfl-night": "p-wflc-ask", "p-wfl-well": ["p-wflc-then", "p-wflc-ask"], "p-wfl-tasks": ["p-wflc-waits", "p-wflc-ask"], "p-wfl-share": "fault-share", "p-wfl-set": "p-wflc-set", "p-wfl-where": "fault-where", "p-wfl-states": "fault-share",
  // Issue #1721: Set up's, the first Home's and the run timeline's own cards, drawn calm. What was a card of its own and is a line under The
  // rest of it now is named by that line, which the script opens.
  "p-wsu-list": "p-wsuc-next",
  "p-wsu-services": "su-services",
  "p-wsu-model": "p-wsuc-model",
  "p-wsu-first": "su-first",
  "p-wsu-viewer": "p-wsuc-look",
  "p-wsu-github": ["su-github", "p-wsuc-app"],
  // The line that makes a GitHub App gives its place to the panel of one under way.
  "su-github": "p-wsuc-app",
  "p-wsu-ask": "su-ask",
  "p-wfr-steps": "p-wfrc-way",
  "p-wfr-new": "p-wfrc-task",
  "p-wfr-lanes": "p-wfrc-moves",
  "p-wfr-ask": "p-wfrc-talk",
  "p-wrt-chart": "p-wrtc-chart",
  // Issue #1706: Home, Tasks, Needs you and a task's page of before.
  "p-wh-flow": "p-whc-next", "p-wh-runs": "p-whc-today", "p-wh-new": "p-whc-next", "p-wh-goal": "p-whc-goals", "p-wh-you": "p-whc-you", "p-wh-work": "p-whc-work",
  "p-wh-next": "p-whc-goals", "p-wh-suggest": "p-whc-tips", "p-wh-activity": "p-whc-today", "p-wh-pins": "p-whc-pins", "p-wh-week": "p-whc-week",
  "p-wn-next": "p-wntc-steps", "p-wn-pi": "p-wntc-drafts", "p-wn-draft": "p-wntc-draft",
  "p-wb-board": "p-wtc-board", "p-wb-panel": "p-wtc-one",
  "p-wrq-needs": "p-wtc-you", "p-wrq-checked": "p-wtc-you", "p-wrq-how": "p-wtc-you", "p-wrq-states": "p-wtc-you", "p-wrq-council": "p-wtc-all", "p-wrq-settled": "p-wtc-all",
  "p-wt-ask": "p-wkc-ask", "p-wt-states": "p-wkc-states", "p-wt-set": "p-wkc-set", "p-wt-done": "p-wkc-done", "p-wtc-chain": "p-wkc-done", "p-wt-story": ["p-wkc-way", "p-wkc-ask"],
  // Issue #1708: the pages of a project of before.
  "p-wps-grid": "p-wpc-list", "p-wps-across": "p-wpc-soon", "p-wps-new": "p-wpc-list",
  "p-wpg-now": "p-wpgc-now", "p-wpg-weeks": "p-wpgc-weeks", "p-wpg-week": "p-wpgc-week", "p-wpg-parts": "the-parts p-wpgc-parts", "p-wpg-pic": "week-picture", "p-wpg-when": "when-it-moves",
  "p-wk-answers": "every-answer p-wkn-know", "p-wk-kept": "p-wkn-kept", "p-wk-council": "council-notes", "p-wk-form": "p-wkn-form", "p-wk-reconfirm": "p-wkn-again", "p-wk-proposed": "p-wkn-prop",
  "p-wp-goal": "p-wprc-goal", "p-wp-board": "p-wprc-goal", "p-wp-progress": "p-wprc-works", "p-wp-chains": "how-work-runs", "p-wp-delivered": "p-wprc-done", "p-wp-spend": "p-wprc-done",
  "p-wp-you": "p-wprc-you", "p-wp-health": "its-health", "p-wp-council": "its-council", "p-wp-numbers": "p-wprc-numbers",
  "p-wp-views": "p-wprc-rest", "p-wp-knowledge": "p-wprc-rest", "p-wp-runs": "p-wprc-rest", "p-wp-settings": "p-wprc-rest", "p-wam-main": "p-wprc-off p-wprc-rest",
  "p-wsk-list": "p-wskc-list", "p-wsk-bad": "p-wskc-look", "p-wsk-where": "p-wskc-rest", "p-wsk-skill": "p-wskc-one",
  "p-wt-settled": "task-settled", "p-wt-props": "task-facts", "p-wt-parts": "p-wkc-ask", "p-wt-journey": "p-wkc-ask",
  // Issue #1711: Watch's and the dispatchers' panels of before, the map's and Check an event's: what took each one's part.
  "p-wwl-sources": "p-wwc-rules", "p-wwl-rules": "p-wwc-rules", "p-wwl-findings": "p-wwc-found", "p-wwl-count": "p-wwc-disp", "p-wwl-today": "p-wwc-rest", "p-wwl-each": "p-wwc-disp", "p-wwl-meet": "p-wwc-rest",
  "p-wfm-map": "p-wfmc-map", "p-wfm-key": "p-wfmc-map", "p-wfm-selected": "p-wfmc-map", "p-wfm-list": "p-wfmc-map", "p-wfm-find": "p-wfmc-look", "p-wfm-not": "p-wfmc-look", "p-wfm-viewer": "p-wfmc-map",
  "p-wec-form": "p-wecc-form", "p-wec-result": "p-wecc-then", "p-wec-meet": "p-wecc-then", "p-wec-others": "p-wecc-others", "p-wec-never": "p-wecc-never", "p-wec-checks": "p-wecc-rest", "p-wec-file": "p-wecc-rest", "p-wec-viewer": "p-wecc-form",
  // Issue #1709: a council's run leads with what came of it, and what stood in panels of their own stands behind the link of one of these.
  "p-wco-states": "p-wcoc-out", "p-wco-request": "p-wcoc-out", "p-wco-head": "p-wcoc-out", "p-wco-votes": "p-wcoc-votes", "p-wco-count": "p-wcoc-why", "p-wco-knew": "p-wcoc-knew", "p-wco-records": "p-wcoc-rest", "p-wco-run": "p-wcoc-rest", "p-wco-list": "p-wcoc-list",
  "p-roadmap-state": "p-wrc-road",
  "p-roadmap-lanes": "p-wrc-road",
  "p-roadmap-plan": "p-wrm-plan",
  "p-roadmap-timeline": "p-wrm-timeline",
  "p-roadmap-waiting": "p-wrm-waiting",
  "p-roadmap-drive": "p-wrm-keep",
  "p-roadmap-goals": "p-wrc-road",
  "p-roadmap-settings": "p-wrm-keep",
  "p-roadmap-changes": "p-wrm-changed",
  // Issue #1674: the goal and the lanes of a project's Roadmap, before its rows by goal.
  "p-wrm-goal": "p-wrc-road",
  "p-wrm-lanes": "p-wrc-road",
  // Issue #1363: the Projects list's cards and a project's Overview's, before the cards of #1363.
  "p-projects-list": "p-wpc-list",
  "p-projects-stuck": "p-wpc-soon",
  "p-roadmap-now": "p-wpc-list",
  "p-project-board": "p-wprc-goal",
  "p-project-now": "p-wprc-goal",
  "p-project-goals": "p-wprc-goal",
  "p-project-waiting": "p-wprc-you",
  "p-project-spend": "p-wprc-done",
  "p-project-runs": "p-wprc-rest",
  "p-project-settings-sum": "p-wprc-rest",
  "p-projects-timeline": "p-wtlc-chart",
  "p-lists-state": "p-wlc-board",
  "p-lists": "wl-all",
  "p-list-lanes": "p-wlc-board",
  "p-list-about": "wl-about",
  "p-list-changes": "p-wlc-changed",
  // Issue #1720: the lists' own cards, a roadmap item's and an update's, drawn calm.
  "p-wri-item": "p-wric-where", "p-wri-parts": ["p-wric-parts", "wri-parts"], "p-wri-deps": "p-wric-chain", "p-wri-cost": "p-wric-cost", "p-wri-history": "p-wric-way", "p-wri-off": "wri-off",
  "p-wtl-chart": "p-wtlc-chart", "p-wtl-path": "p-wtlc-goals", "p-wtl-parked": "p-wtlc-you", "p-wtl-blocked": "p-wtlc-chart",
  "p-wv-view": "p-wvc-view", "p-wv-matrix": "p-wvc-view", "p-wv-timeline": "p-wvc-view", "p-wv-board": "p-wvc-view", "p-wv-counts": "p-wvc-view", "p-wv-resident": "p-wvc-view", "p-wv-custom": "p-wvc-view",
  "p-wv-shape": "wvr-shape", "p-wv-form": "p-wvc-form", "p-wv-proposed": "p-wvc-new", "p-wv-all": "p-wvc-all", "p-wv-repository": "wvr-repo", "p-wv-numbers": "p-wvc-numbers",
  "p-wru-changes": "p-wruc-did", "p-wru-read": "p-wruc-read", "p-wru-judge": "p-wruc-ck", "p-wru-states": "wru-states",
  "p-wl-board": "p-wlc-board", "p-wl-lists": "wl-all", "p-wl-changed": "p-wlc-changed", "p-wl-who": "p-wlc-who",
  // Issue #1360: the System holding page's cards. Fleet draws a `p-active` of its own, where a link to it stays as it is.
  "p-waiting": "p-wsc-queues",
  "p-waitlists": "p-wsc-queues",
  "p-active": "p-wsc-machines",
  "p-hosts": "p-wsc-health",
  "p-caps": "p-wsc-all",
  // Issue #1714: System, Fleet, Jobs, Locks, Venues and Network, drawn calm: what stood on the page whole is what one of its lines opens now.
  "p-ws-state": "p-wsc-now",
  "p-ws-problems": "p-wsc-look",
  "p-ws-machines": "p-wsc-health",
  "p-ws-line": "p-wsc-queues",
  "p-ws-limits": "p-wsc-all",
  "p-ws-deeper": "p-wsc-rest",
  "p-ws-pause": "p-wsc-now",
  "p-wf-state": "p-wfc-state",
  "p-wf-filter": "p-wfc-filter",
  "p-wf-machines": "p-wfc-machines",
  "p-wf-line": "p-wfc-all",
  "p-wj-state": "p-wjc-state",
  "p-wj-active": "p-wjc-active",
  "p-wj-queues": "p-wjc-qall",
  "p-wj-held": "p-wjc-hall",
  "p-wj-failed": "p-wjc-fall",
  "p-wj-pause": "p-wjc-pause",
  "p-wj-sched": "p-wjc-schedall",
  "p-wlk-list": "p-wlc-all",
  "p-wlk-line": "p-wlc-line",
  "p-wlk-held": "p-wlc-held",
  "p-wlk-how": "p-wlc-set",
  "p-wlk-states": "p-wlc-states",
  "p-wvn-list": "p-wvc-all",
  "p-wvn-compare": "p-wvc-compare",
  "p-wvn-one": "p-wvc-one",
  "p-wvn-serves": "p-wvc-serves",
  "p-wvn-floors": "p-wvc-fl",
  "p-wvn-gateway": "p-wvc-gw",
  "p-wnet-refused": "p-wnc-all",
  "p-wnet-suggest": "p-wnc-suggest",
  "p-wnet-lists": "p-wnc-listall",
  "p-wnet-edit": "p-wnc-edit",
  "p-wnet-reach": "p-wnc-rule",
  "p-wnet-inbound": "p-wnc-inbound",
  "p-wnet-states": "p-wnc-states",
  // Issue #1712: an always-on automation's Overview, Messages and History, drawn calm.
  "p-wrs2-status": ["p-wrsc-ask", "p-wrsc-week"],
  "p-wrs2-you": ["p-wrsc-ask", "p-wrsc-answered"],
  "p-wrs2-page": ["p-wrsc-whole", "p-wrsc-page"],
  "p-wrs2-feed": "p-wrsc-week",
  "p-wrs2-spend": "p-wrsc-week",
  "p-wrs2-pages": "p-wrsc-kept",
  "p-wrs2-gets": "p-wrsc-getsall",
  "p-wrs2-messages": ["p-wrmc-all", "p-wrmc-talk"],
  "p-wrs2-reads": ["p-wrmc-texts", "p-wrmc-read"],
  "p-wrs2-trail": "p-wrmc-told",
  "p-wrs2-segments": "p-wrhc-all",
  "p-wrs2-log": "p-wrhc-log",
  "p-wrs2-more": ["p-wrhc-more", "p-wrhc-feed"],
  "p-wrs2-delete": "p-wrhc-delete",
  // Its Edit, and New always-on automation and the Always on list, whose panels the same card holds.
  "p-wre-form": "p-wrec-form",
  "p-wre-change": "p-wrec-change",
  "p-wre-add": "p-waon-own",
  "p-wre-summary": "p-waoc-all",
  "p-wre-list": "p-waoc-all",
  "p-wre-look": ["p-waoc-look", "p-waoc-all"],
  "p-wrec-look": ["p-waoc-look", "p-waoc-all"],
  "p-wau-applied": ["p-wstc-yours", "p-wstc-all"],
  // Issue #1792: one starter, drawn calm.
  "p-wau-readme": "p-wsrc-readme",
  "p-wau-parts": "p-wsrc-parts",
  "p-wau-apply": "p-wsrc-where",
  "p-wau-files": "p-wsrc-files",
  "p-wau-upgrade": ["p-wsrc-up", "p-wsrc-out", "p-wsrc-mine"],
  "p-wau-back": ["p-wsrc-back", "p-wsrc-mine"],
  // Issue #1713: Runs, Kept pages and a kept page, drawn calm.
  "p-wkl-list": "p-wklc-xtable",
  "p-wkl-hosts": "p-wklc-xhosts",
  "p-wkp-page": "p-wkpc-page",
  "p-wkp-ask": "p-wkpc-xask",
  "p-wkp-side": "p-wkpc-about",
  "p-wkp-states": "p-wkpc-xstates",
  "p-wsb-one": "p-wsbc-one",
  "p-wo-numbers": ["p-woc-table", "p-woc-held"],
  "p-wo-states": "p-woc-missed",
  "p-wo-by": ["p-woc-table", "p-woc-held"],
  "p-wo-list": ["p-woc-list", "p-woc-held"],
  "p-wo-week": ["p-woc-week", "p-woc-held"],
  "p-wo-learn": ["p-woc-learned", "p-woc-held"],
  "p-wzt-numbers": "p-wzc-nums",
  "p-wzt-asks": ["p-wzc-asks", "p-wzc-nums"],
  "p-wzt-projects": ["p-wzc-projs", "p-wzc-nums"],
  "p-wzt-fixed": ["p-wzc-fixed", "p-wzc-nums"],
  "p-wzt-rules": ["p-wzc-rules", "p-wzc-nums"],
  "p-wsb-kept": "p-wsbc-all",
  "p-wsb-fresh": "p-wsbc-fresh",
  "p-wsb-open": "p-wsbc-now",
  "p-wsb-paused": "p-wsbc-paused",
  "p-wsb-how": "p-wsbc-how",
  "p-wrs-find": "p-wrsn-find",
  "p-wrs-list": "p-wrsn-all",
  "p-wrs-delivered": "p-wrsn-out",
  "p-wrs-asks": "p-wrsn-asks",
  // Issue #1360: the runs page's cards of #737 and the kept page's of #1192. A project's Runs tab keeps `p-runs`.
  "p-filters": "p-wrsn-find",
  "p-summary": "p-wrsn-day",
  "p-runs": "p-wrsn-all",
  "p-artifact": "p-wkpc-page",
  // Issue #1360: Sandboxes' cards of #771. The workspace picker is the list itself, whose rows open one.
  "p-sb-run": "p-wsbc-all",
  "p-sb-new": "p-wsbc-fresh",
  "p-sb-open": "p-wsbc-now",
  "p-sb-kept": "p-wsbc-all",
  "p-sb-browser": "p-wsbc-how",
  // Issue #1360: Zero touch's cards of #777.
  "p-zt-rate": "p-wzc-nums",
  "p-zt-streak": "p-wzc-nums",
  "p-zt-wait": "p-wzc-nums",
  "p-zt-handled": "p-wzc-nums",
  "p-zt-projects": ["p-wzc-projs", "p-wzc-nums"],
  "p-zt-causes": ["p-wzc-rules", "p-wzc-nums"],
  "p-zt-questions": ["p-wzc-asks", "p-wzc-nums"],
  "p-zt-fixes": ["p-wzc-fixed", "p-wzc-nums"],
  "zt-counting": "p-wzc-nums",
  // Issue #1360: a run's cards of #747. A list names where its part is by the run's state, and the script takes the first the page
  // draws. #p-chat stays a live page's own; where that page has no chat, its state says why, and an ended one's What pi did. In line, it,
  // the transcript and the workspace are the state's one line, which says when each comes. A refused run's banner says that it has no workspace.
  "p-outcome": ["p-wr-outcome", "p-wrl-state", "p-wrl-refused", "p-wrl-progress"],
  "p-why": ["p-wrl-refused", "p-wr-outcome", "p-wrl-state"],
  "p-host": ["p-wrl-refused", "p-wr-props", "p-wrl-facts"],
  "p-progress": ["p-wr-did", "p-wrl-progress"],
  "p-chat": ["p-wr-did", "p-wrl-state", "p-wrl-refused"],
  "p-transcript": "p-wrl-state",
  "p-workspace": ["p-wrl-state", "p-wrl-refused"],
  "p-terminal": ["p-wrnc-term", "p-wr-did", "p-wrl-facts", "p-chat"],
  // Issue #1713: a settled question is behind its line, an open one in front.
  "p-question": "p-wrnc-question",
  "p-tail": ["p-wr-did", "p-transcript"],
  "p-secrets": ["p-wr-could", "p-wrl-facts"],
  "p-sandbox": ["p-wr-could", "p-wrl-facts"],
  "p-record": ["p-wr-props", "p-wrl-state", "p-wrl-facts"],
  "p-rest": ["p-wr-props", "p-wrl-state", "p-wrl-facts"],
  "p-run": ["p-wr-props", "p-wrl-facts"],
  "p-loaded": ["p-wrnc-loaded", "p-wr-props", "p-wrl-facts"],
  // Issue #1710: an automation's Merging, drawn from its calm card. What a line of its last panel holds has that line's own id.
  "p-wah-day": "p-wahc-day",
  "p-wah-runs": "p-wahc-runs",
  "p-wah-line": "p-wahc-line",
  "p-wah-other": "p-wahc-line",
  "p-wah-fire": ["wahc-start", "p-wahc-line"],
  "p-wah-schedule": ["wahc-schedule", "p-wahc-rest"],
  "p-wah-fire-now": ["wahc-schedule", "p-wahc-rest"],
  "p-wah-elsewhere": ["wahc-schedule", "p-wahc-rest"],
  "p-wah-before": ["wahc-before", "p-wahc-rest"],
  "p-wah-merge": "p-wahc-rest",
  "p-wah-gets": ["wahc-gets", "p-wahc-gets"],
  "p-wah-delete": ["wahc-delete", "p-wahc-rest"],
  // One automation: what stood in a panel of its own stands behind a line, whose id is its own.
  "p-wa1-off": "p-wa1c-state",
  "p-wa1-held": "p-wa1c-state",
  "p-wa1-unserved": "p-wa1c-state",
  "p-wa1-you": ["p-wa1c-you", "p-wa1c-did"],
  "p-wa1-chain": ["wa1c-chain", "p-wa1c-steps"],
  "p-wa1-pool": ["p-wa1c-models", "p-wa1c-steps"],
  "p-wa1-applies": ["wa1c-applies", "p-wa1c-rest"],
  "p-wa1-follow": ["wa1c-follow", "p-wa1c-rest"],
  "p-wa1-merge": "p-wa1c-rest",
  "p-wa1-delivered": ["wa1c-delivered", "p-wa1c-did"],
  "p-wa1-hold": ["wa1c-hold", "p-wa1c-rest"],
  "p-wa1-classes": "p-wmgc-may",
  "p-wa1-grant": "p-wmgc-may",
  "p-wa1-decisions": "p-wmgc-did",
  "p-wa1-stop": ["p-wmgc-states", "p-wmgc-may"],
  "p-wa1-branch": ["wmgc-stands", "p-wmgc-rest"],
  "p-wa1-floor": ["p-wmgc-floor", "p-wmgc-may"],
  "p-wmg-classes": "p-wmgc-may",
  "p-wmg-review": ["p-wmgc-rev", "p-wmgc-may"],
  "p-wmg-who": ["wmgc-who", "p-wmgc-rest"],
  "p-wmg-states": ["p-wmgc-states", "p-wmgc-may"],
  // Issue #1710: an automation's Edit tab, a line a setting: what a part of before held is on that line, or in the panel it stands in.
  "p-wae-it": ["p-waec-top", "p-waec-does"],
  "p-wae-settings": ["p-waec-top", "p-waec-does"],
  "p-wae-who": ["p-waec-top", "p-waec-does"],
  "p-wae-trust": ["wae-trust", "p-waec-does"],
  "p-wae-limits": ["wae-paid", "p-waec-spend"],
  "p-wae-jobs": "p-waec-gets",
  "p-wae-chain": ["wae-review", "p-waec-does"],
  "p-wae-follow": ["wae-repairs", "p-waec-does"],
  "p-wae-council": ["wae-council", "p-waec-asks"],
  "p-wae-knows": ["wae-knows", "p-waec-gets"],
  "p-wae-steps": ["wae-review", "p-waec-does"],
  // New automation (issue #1710): the sentence, its parts, where the change opens, and the ways that stand among the others.
  "p-wae-sentence": "p-wanc-say",
  "p-wae-sentence-off": "p-wanc-say",
  "p-wae-parts": "p-wanc-set",
  "p-wae-preview": "p-wanc-save",
  "p-wae-paste": "p-wanc-kinds",
  "p-wae-reach": ["wae-reach", "p-wanc-set"],
  "p-wae-pool": ["wae-draws", "p-waec-model"],
  "p-wae-change": "p-waec-top",
  "p-wae-labels": "p-wanc-set",
  "p-wlg-set": ["wae-login", "p-waec-model"],
  "p-cost": ["p-wrnc-money", "p-wr-props", "p-wrl-facts"],
  "p-models": ["p-wrnc-money", "p-wr-props", "p-wrl-facts"],
  "p-resources": ["p-wr-props", "p-wrl-facts"],
  "p-session": ["p-wr-props", "p-wrl-facts"],
  "p-chain": ["p-wrnc-related", "p-wr-props", "p-wrl-facts"],
});

/** A part of Defaults for every job (issue #1722), by the end of its panel's id. */
const DEFAULTS_AT = (part) => `${PAGE_PATHS["settings-defaults"]}#p-wdfc-${part}`;

/**
 * Issue #1361: the panels that stood on Fleet's one page, on a venue's own and on others drawn anew since, by the address a link to one opens now: where that
 * address draws no panel of the old id, the page's script goes to what took its part (`script.mjs`). A value of its own page is
 * `#<panel>`; another page's is its whole address. `/fleet/venue` answers with `/fleet/venues`, and a browser keeps the fragment.
 */
export const OLD_PAGE_ANCHORS = Object.freeze({
  // Issue #1792: Starters, Always on and a new one, drawn from their calm cards.
  [PAGE_PATHS.residents]: Object.freeze({ "p-wrec-sum": "#p-waoc-all", "p-wrec-list": "#p-waoc-all" }),
  [PAGE_PATHS["resident-new"]]: Object.freeze({ "p-wrec-add": "#p-waon-own" }),
  [PAGE_PATHS["answer-rules"]]: Object.freeze({ "p-wt-rule": "#p-warc-may", "p-wt-standing": "#p-warc-own" }),
  [PAGE_PATHS.starters]: Object.freeze({ "p-wau-gallery": "#p-wstc-all", "p-wau-outside": "#p-wstc-out", "p-wau-proposal": "#p-wstc-ask" }),
  // Issue #1710: Automations, drawn from its calm card.
  [PAGE_PATHS.automation]: Object.freeze({ "p-wau-kinds": "#p-wac-list", "p-wau-count": "#p-wac-list", "p-wau-list": "#p-wac-list", "p-wau-viewer": "#p-wac-list", "p-wau-ask": "#p-wac-new", "p-wau-templates": "#p-wac-new", "p-wau-never": "#p-wac-look", "p-wau-week": "#p-wac-week" }),
  // Issue #1711: what a viewer may not read is said at its place, so its panel of before leads to what each page begins with.
  [PAGE_PATHS.watch]: Object.freeze({ "p-wwl-viewer": "#p-wwc-today" }),
  [PAGE_PATHS["watch-board"]]: Object.freeze({ "p-wwl-viewer": "#p-wwl-board" }),
  // The rest of it is the one panel that a dispatcher in shadow and one in steps both draw.
  [PAGE_PATHS.dispatchers]: Object.freeze({ "p-wwl-viewer": "#p-wwl-rest", "p-wwl-suggests": "#p-wwl-rest" }),
  // Issue #1365: Setup and Home's first run, drawn from their own cards.
  [PAGE_PATHS.setup]: Object.freeze({ "p-setup-way": "#su-ask", "p-setup": "#p-wsuc-hand", "p-setup-ready": "#p-wsuc-hand", "p-wsuc-next": "#p-wsuc-hand", "p-wsuc-todo": "#p-wsuc-hand", "p-wsuc-done": "#p-wsuc-hand", "p-wsuc-look": "#su-viewer", "p-setup-github": ["#su-github", "#p-wsuc-app"], "p-setup-start": "#su-first" }),
  [PAGE_PATHS.overview]: Object.freeze(Object.fromEntries(["p-setup", "p-setup-pi", "p-setup-empty", "p-wfrc-way", "p-wfrc-pick", "p-wfrc-moves", "p-wfrc-task", "p-wfrc-talk"].map((id) => [id, "#p-wfrc-half"]))),
  [PAGE_PATHS.fleet]: Object.freeze({
    "p-fleetbar": `${PAGE_PATHS.jobs}#p-wjc-pause`,
    "p-queues": `${PAGE_PATHS.jobs}#p-wjc-qall`,
    "p-active": `${PAGE_PATHS.jobs}#p-wjc-active`,
    "p-held": `${PAGE_PATHS.jobs}#p-wjc-hall`,
    "p-delayed": `${PAGE_PATHS.jobs}#p-wjc-hall`,
    "p-failed": `${PAGE_PATHS.jobs}#p-wjc-fall`,
    "p-schedules": `${PAGE_PATHS.jobs}#p-wjc-schedall`,
    "p-hosts": "#p-wfc-machines",
    "p-doctor": "#p-wfc-machines",
    "p-venues": `${PAGE_PATHS.venues}#p-wvc-all`,
  }),
  // Its Settings keep the machine's name: `?#` carries this page's own query there.
  [PAGE_PATHS.host]: Object.freeze({
    "p-hoststate": "#p-whc-look",
    "p-hostjobs": "#p-whc-list",
    "p-hostsandboxes": "#p-whc-kept",
    "p-hostbudget": "#p-whc-room",
    "p-hostcap": "#p-whc-week",
    "p-hostrow": "#p-whc-labels",
    "p-hostdoctor": "#p-whc-doctor",
    "p-hostops": `${PAGE_PATHS["host-settings"]}?#p-whsc-run`,
    // Issue #1715: the WorkHost and WorkDisk cards' own panels, before the calm ones.
    "p-who-now": "#p-whc-look",
    "p-who-jobs": "#p-whc-list",
    "p-who-kept": "#p-whc-kept",
    "p-who-room": "#p-whc-room",
    "p-who-week": "#p-whc-week",
    "p-who-labels": "#p-whc-labels",
    "p-who-doctor": "#p-whc-doctor",
    "p-who-venues": "#p-whc-venues",
    "p-who-probes": "#p-whc-probes",
    "p-wdk-now": `${PAGE_PATHS["host-disk"]}?#p-wdkc-now`,
  }),
  // Issue #1715: the forms of the WorkHostSettings card, each behind its line now; the disk's marks are changed on the disk's own page.
  [PAGE_PATHS["host-settings"]]: Object.freeze({
    "p-whs-ident": "#p-whsc-f1", "p-whs-room": "#p-whsc-f2", "p-whs-venues": "#p-whsc-f3", "p-whs-folders": "#p-whsc-f4", "p-whs-terminal": "#p-whsc-f5", "p-whs-services": "#p-whsc-f6",
    "p-whs-proxy": "#p-whsc-f7", "p-whs-image": "#p-whsc-f8", "p-whs-images": "#p-whsc-f9", "p-whs-valkey": "#p-whsc-f10", "p-whs-console": "#p-whsc-f11", "p-whs-requests": "#p-whsc-f12",
    "p-wdk-alone": `${PAGE_PATHS["host-disk"]}?#p-wdkc-xwhen`,
  }),
  // Issue #1762: the four steps by hand, which stand behind Do it by hand.
  [PAGE_PATHS["host-add"]]: Object.freeze({ "p-wha-valkey": `${PAGE_PATHS["host-add"]}?by=hand&#p-whac-s1`, "p-wha-install": `${PAGE_PATHS["host-add"]}?by=hand&#p-whac-s2`, "p-wha-wait": `${PAGE_PATHS["host-add"]}?by=hand&#p-whac-s3`, "p-wha-checks": `${PAGE_PATHS["host-add"]}?by=hand&#p-whac-s4` }),
  [PAGE_PATHS["host-retire"]]: Object.freeze({ "p-whr-bound": "#p-whrc-all", "p-whr-gone": "#p-whrc-now", "p-whr-steps": "#p-whrc-steps", "p-whr-rename": "#p-whrc-renamef" }),
  [PAGE_PATHS.upgrade]: Object.freeze({ "p-wup-order": "#p-wupc-full", "p-wup-after": "#p-wupc-yours", "p-wup-what": "#p-wupc-stop", "p-wup-back": "#p-wupc-backs" }),
  [PAGE_PATHS.venues]: Object.freeze({
    "p-venue": "#p-wvc-all",
    "p-venue-serves": "#p-wvc-serves",
    "p-venue-hosts": "#p-wvc-gw",
    "p-venue-props": "#p-wvc-one",
    "p-venue-fix": "#p-wvc-one",
    "p-venue-compare": "#p-wvc-compare",
  }),
  // Issues #1361 and #1716: Spend's five pages, each part of the page before its calm card, and of the one before that.
  [PAGE_PATHS.insights]: Object.freeze({
    "p-wsp-top": "#p-wspc-days", "p-wsp-days": "#p-wspc-days", "p-over": "#p-wspc-days", "p-wsp-missing": "#p-wspc-days", "p-wpc-spend": "#p-wspc-credit",
    "p-wpc-order": "#p-wspc-credit", "p-caps": "#p-wspc-caps", "p-wsp-plans": "#p-wspc-planall", "p-wsp-export": "#p-wspc-export", "p-wsp-projects": "#p-wspc-projects",
    "p-byproject": "#p-wspc-projects", "p-split": "#p-wspc-projects", "p-wsp-today": "#p-wspc-today", "p-week": "#p-wspc-today", "p-today": "#p-wspc-today",
    "p-tokens": "#p-wspc-today", "p-avg": "#p-wspc-today", "p-sizes": "#p-wspc-sizes", "p-byflow": "#p-wspc-skill", "p-bymodel": "#p-wspc-model",
    "p-plan": "#p-wspc-planrows", "p-whatif": "#p-wspc-whatif",
  }),
  [PAGE_PATHS["insights-budget-split"]]: Object.freeze({
    "p-wsv-split": "#p-wsbs-share", "p-split": "#p-wsbs-share", "p-env-kpi": "#p-wsbs-share", "p-alloc-kpi": "#p-wsbs-share", "p-spent-kpi": "#p-wsbs-share",
    "p-plan-kpi": "#p-wsbs-share", "p-split-states": "#p-wsbs-state", "p-split-history": "#p-wsbs-histall", "p-plan-reasons": "#p-wsbs-reasons", "p-priorities": "#p-wsbs-prio",
    "p-envelope": "#p-wsbs-envall", "p-split-counts": "#p-wsbs-counts", "p-wsv-manager": ["p-wsbs-manager", "p-wsbs-on", "p-wsbs-share"],
  }),
  [PAGE_PATHS["insights-capacity"]]: Object.freeze({
    "p-wsv-capacity": "#p-wcpc-sum", "p-cap-busy": "#p-wcpc-sum", "p-cap-peak": "#p-wcpc-sum", "p-cap-wait": "#p-wcpc-sum", "p-cap-mem": "#p-wcpc-sum",
    "p-cap-window": "#p-wcpc-sum", "p-cap-states": "#p-wcpc-states", "p-cap-hosts": "#p-wcpc-hosts", "p-cap-key": "#p-wcpc-key", "p-cap-coverage": "#p-wcpc-count",
  }),
  [PAGE_PATHS["insights-breakdown"]]: Object.freeze({
    "p-wsv-breakdown": "#p-wsbk-sums", "p-bk-spend": "#p-wsbk-sums", "p-bk-runs": "#p-wsbk-sums", "p-bk-plans": "#p-wsbk-sums", "p-bk-top": "#p-wsbk-sums",
    "p-bk-states": "#p-wsbk-state", "p-daily": "#p-wsbk-daily", "p-daily-flow": "#p-wsbk-flowday", "p-breakdown": "#p-wsbk-rows", "p-plans": "#p-wsbk-plans",
    "p-whatif-flow": "#p-wsbk-ifflow", "p-money-legend": "#p-wsbk-legend", "p-provenance": "#p-wsbk-from",
  }),
  [PAGE_PATHS["models-edit"]]: Object.freeze({
    "p-wme-role": "#p-wmec-role", "p-wme-pools": "#p-wmec-weights", "p-wme-canary": "#p-wmec-try", "p-wme-quota": "#p-wmec-quota", "p-wme-watch": "#p-wmec-watch",
    "p-wme-states": "#p-wmec-states",
  }),
  // Models before it was drawn from its card: what changes something stands on Models > Change, and since #1683 every table on Models in full.
  [PAGE_PATHS.models]: Object.freeze({
    ...Object.fromEntries(["p-wm2-states", "p-wm2-pools", "p-wlg-pool", "p-wm2-compare", "p-wm2-advice", "p-wm2-roles", "p-wm2-cool", "p-wm2-plans", "p-wm2-use"].map((id) => [id, `${PAGE_PATHS["models-all"]}#${id}`])),
    "p-model-problems": `${PAGE_PATHS["models-all"]}#p-wm2-states`,
    "p-roles": "#p-wpls-roles",
    "p-model-pools": "#p-wpls-pools",
    "p-cooldowns": `${PAGE_PATHS["models-all"]}#p-wm2-cool`,
    "p-models": `${PAGE_PATHS["models-all"]}#p-wm2-use`,
    "p-subscription-quota": `${PAGE_PATHS["models-edit"]}#p-wmec-quota`,
    "p-proposals": `${PAGE_PATHS["models-edit"]}#p-wmec-try`,
  }),
  // Issue #1717: What jobs hold, each table of the page before its calm card.
  [PAGE_PATHS["settings-credentials"]]: Object.freeze({ "p-wcr-relay": "#p-wcrc-each", "p-wcr-forge": "#p-wcrc-forge", "p-wcr-autos": "#p-wcrc-autos", "p-wcr-log": "#p-wcrc-log" }),
  // Issue #1362: Settings in one frame. What General held as sections are cards of their own, and two cards of Connections moved.
  [PAGE_PATHS.config]: Object.freeze({
    // Issue #1722: every setting, the pause windows and the scoped limits have a page of their own.
    "p-wse2-settings": DEFAULTS_AT("xall"),
    "p-wse2-windows": DEFAULTS_AT("xwin"),
    "p-wse2-limits": DEFAULTS_AT("xlim"),
    "p-wse2-change": DEFAULTS_AT("xchange"),
    "p-wse2-unset": DEFAULTS_AT("xunset"),
    "cf-settings": DEFAULTS_AT("xall"),
    "cf-pause-windows": DEFAULTS_AT("xwin"),
    "cf-scoped-limits": DEFAULTS_AT("xlim"),
    "cf-unset": DEFAULTS_AT("xunset"),
    "cf-navigation": "#p-wse-general",
    "cf-files": DEFAULTS_AT("xall"),
    "cf-triggers": `${PAGE_PATHS.automation}#p-wac-list`,
    "cf-projects": `${PAGE_PATHS.projects}#p-wpc-list`,
    "cf-mcp-servers": `${PAGE_PATHS["connections-mcp"]}?#p-wmcc-each`,
    "cf-packages": `${PAGE_PATHS.connections}#p-wcc-import`,
    "cf-secret-profiles": `${PAGE_PATHS.secrets}#p-wscc-xall`,
    "cf-secret-bundles": `${PAGE_PATHS.secrets}#p-secret-bundles`,
  }),
  // The same on the page itself: General with a machine or a setting in its query answers with this page, and a browser keeps the fragment.
  [PAGE_PATHS["settings-defaults"]]: Object.freeze({
    "p-wse2-settings": "#p-wdfc-xall", "p-wse2-windows": "#p-wdfc-xwin", "p-wse2-limits": "#p-wdfc-xlim", "p-wse2-change": "#p-wdfc-xchange", "p-wse2-unset": "#p-wdfc-xunset",
    "cf-settings": "#p-wdfc-xall", "cf-files": "#p-wdfc-xall", "cf-pause-windows": "#p-wdfc-xwin", "cf-scoped-limits": "#p-wdfc-xlim", "cf-unset": "#p-wdfc-xunset",
  }),
  [PAGE_PATHS.connections]: Object.freeze({
    "p-env": DEFAULTS_AT("xall"),
    // Issue #1717: the logins and the servers are pages of their own.
    ...Object.fromEntries(Object.entries({ "p-subscription-auth": "each", "p-wce-subs": "each", "p-wlg-who": "who", "p-wlg-next": "next", "p-wpc-each": "credit", "p-wpc-cant": "ends" }).map(([was, now]) => [was, `${PAGE_PATHS["connections-subscriptions"]}?#p-wlgc-${now}`])),
    // Its own parts, from the forms and tables of before its calm card. One that opens a form keeps the form its address names.
    ...Object.fromEntries(Object.entries({ "p-connection-problems": "look", "p-wse-connections": "own", "p-forges": "forges", "p-wce-forge": "gitlab", "p-wce-folders": "folders", "p-provider-keys": "keyall", "p-endpoints": "ends", "p-private-endpoints": "private", "p-wce-endpoint": "endform", "p-egress": "egress", "p-packages": "import", "p-wce-global": "global", "p-wce-file": "file" }).map(([was, now]) => [was, `#p-wcc-${now}`])),
    "p-mcp": `${PAGE_PATHS["connections-mcp"]}?#p-wmcc-each`,
    "p-wce-mcp": `${PAGE_PATHS["connections-mcp"]}?#p-wmcc-add`,
    "p-notify": `${PAGE_PATHS["settings-notifications"]}#p-wntf-work`,
  }),
  [PAGE_PATHS.updates]: Object.freeze({
    "p-up-backup": `${PAGE_PATHS["settings-backup"]}#p-wbkc-can`,
    // Issue #1722: the tables stand behind the lines of the WorkUpdatesCalm card.
    "p-up-jobs": "#p-wupc-xall",
    "p-up-hosts": "#p-wupc-xhosts",
    "p-up-how": "#p-wupc-xhow",
    "p-up-recent": "#p-wupc-xrecent",
  }),
  // Issue #1792: the pages of Settings that got their calm card last.
  [PAGE_PATHS["settings-notifications"]]: Object.freeze({ "p-wse-notify": "#p-wntf-work", "p-wse-script": "#p-wntf-pick" }),
  [PAGE_PATHS["settings-integrations"]]: Object.freeze({ "p-wse-integrations": "#p-witc-on", "p-wi2-dialog": "#p-witc-one" }),
  [PAGE_PATHS["settings-backup"]]: Object.freeze({ "p-wse-backup": "#p-wbkc-can" }),
  [PAGE_PATHS.secrets]: Object.freeze({ "p-secret-profiles": "#p-wscc-xall" }),
  [PAGE_PATHS.devices]: Object.freeze({ "p-wse-access": "#p-wacs-who", "p-wse-agents": "#p-wacs-xag", "p-dev-list": "#p-wacs-xbr" }),
  [PAGE_PATHS.audit]: Object.freeze({ "p-audit-chain": "#p-walc-whole", "p-audit-filter": "#p-walc-xfilter", "p-audit-message": "#p-walc-xmessage", "p-audit": "#p-walc-xtable", "p-audit-about": "#p-walc-xstates" }),
  // The Assistant's page before #1364 drew it from its card. A run's page has a `p-chat` of its own, so these stand here.
  [PAGE_PATHS.chat]: Object.freeze({
    "p-chat": "#p-wapc-chat",
    "p-chat-list": "#p-wapc-list",
    "p-chat-about": "#p-wapc-conv",
    "p-chat-resident": "#p-wapc-state",
    // The parts of its page before #1717.
    ...Object.fromEntries(Object.entries({ list: "list", chat: "chat", about: "conv", state: "state", on: "on", never: "never", who: "who", built: "built" }).map(([was, now]) => [`p-wap-${was}`, `#p-wapc-${now}`])),
  }),
});

/**
 * Issue #1709: the panels of a project's Settings while they stood on its one page, by the page that has each now. The page's path holds
 * the project, so no exact address can stand for it: the page's script takes the project from the address it is on (`script.mjs`). The ids
 * of the page before that (`p-proj-*`, #751) stand beside them.
 */
export const OLD_PROJECT_ANCHORS = Object.freeze({
  "p-wps-council": ["project-council", "p-wpcc-mode"], "p-proj-council": ["project-council", "p-wpcc-mode"],
  "p-wps-health": ["project-health", "p-wpsc-health"], "p-wps-kinds": ["project-kinds", "p-wpsc-kinds"],
  "p-wps-size": ["project-money", "p-wpsc-money"], "p-proj-size": ["project-money", "p-wpsc-money"], "p-proj-sizing": ["project-money", "p-wpsc-money"],
  "p-wps-alloc": ["project-money", "p-wpsc-money"], "p-proj-alloc": ["project-money", "p-wpsc-money"], "p-wps-limits": ["project-money", "p-wpsc-money"], "p-proj-limits": ["project-money", "p-wpsc-money"], "p-wlg-set": ["project-money", "p-wlg-set"],
  "p-wps-defaults": ["project", "p-wpsc-may"], "p-proj-defaults": ["project", "p-wpsc-may"], "p-proj-spend": ["project", "p-wpsc-spend"], "p-wps-settled": ["project-answers", "p-wpsc-kept-open"], "p-proj-settled": ["project-answers", "p-wpsc-kept-open"],
  "p-wps-network": ["project-secrets", "p-wpsc-secret"], "p-wps-bundle": ["project-secrets", "p-wpsc-secret"], "p-proj-bundle": ["project-secrets", "p-wpsc-secret"],
  "p-wps-members": ["project-repositories", "p-wpsc-repos"], "p-proj-members": ["project-repositories", "p-wpsc-repos"], "p-wps-delete": ["project-repositories", "p-wpsc-repos"], "p-proj-delete": ["project-repositories", "p-wpsc-repos"],
  "p-wps-loads": ["project-runs", "p-wps-loads"], "p-proj-loads": ["project-runs", "p-wps-loads"],
  "p-wps-runs": ["project-runs", "p-wprn-day"], "p-proj-runs": ["project-runs", "p-wprn-day"], "p-proj-recent": ["project-runs", "p-wprn-list"], "p-proj-triggers": ["project-runs", "p-wprn-who"],
});

/** What an old Flows map address keeps on its way to the map (issue #1359): the map page's own parameters. */
const MAP_KEPT_KEYS = Object.freeze(["view", "select", "paths", "project"]);

/**
 * Issue #1359: a resident's message drawn whole was `?message=<id>` on its page until its Messages tab took the thread. The
 * page with that query, and the old address with it, answer 308 there, its name and its message kept (a `question` beside
 * them is the Overview's, which Messages does not take); a sign-in's `next` returns there too. Null where the query names no
 * one message of one resident, which the page then judges as it judges any query.
 */
export function residentMessagesAddressOf(searchParams = new URLSearchParams()) {
  const params = new URLSearchParams(searchParams);
  if (params.getAll("message").length !== 1 || params.getAll("name").length !== 1) return null;
  return hrefOf("resident-messages", { name: params.get("name"), message: params.get("message") });
}

/**
 * Issue #1356: the run timeline's own query, which the overview took until the timeline became a page of its own. The
 * overview with any of them answers 308 to the timeline, its query kept, so a saved or shared view still opens.
 */
export const TIMELINE_QUERY_KEYS = Object.freeze(["rows", "zoom", "project", "anchor"]);

/** The timeline's address for an overview address that carries the timeline's query, or null for one that carries none. */
export function timelineAddressOf(searchParams = new URLSearchParams()) {
  const params = new URLSearchParams(searchParams);
  return TIMELINE_QUERY_KEYS.some((key) => params.has(key)) ? hrefOf("timeline", params) : null;
}

/**
 * Issue #1722: a setting's form, a pause window's, a scoped limit's and the machine whose settings are shown stood on `/settings`,
 * behind `change`, `window`, `limit` and `host`, until they got a page of their own. General with any of them answers 308 there, its query kept.
 */
export function defaultsAddressOf(searchParams = new URLSearchParams()) {
  const params = new URLSearchParams(searchParams);
  return ["change", "window", "limit", "host"].some((key) => params.has(key)) ? hrefOf("settings-defaults", params) : null;
}

/**
 * Issue #1711: every dispatcher was `/automation/dispatchers` with none named, and is a part of Watch now. That address answers 308 to
 * that part; null for one that names a dispatcher, whose page is where it was.
 */
export const dispatchersAddressOf = (searchParams = new URLSearchParams()) => ((new URLSearchParams(searchParams).get("id") ?? "") !== "" ? null : `${hrefOf("watch")}#p-wwc-disp`);

/**
 * Issue #1328: one of a project's views, or a proposed one, was `?view=` and `?proposal=` on its Overview until the views got a page of
 * their own. The Overview with either answers 308 there, its query kept; null for one that carries neither or names no one project.
 */
export function projectViewsAddressOf(searchParams = new URLSearchParams()) {
  const params = new URLSearchParams(searchParams);
  return params.getAll("id").length === 1 && (params.has("view") || params.has("proposal")) ? hrefOf("project-views", params) : null;
}

/** A regular expression source matching the path of every page in `BECAUSE_RUN_PAGES`, a path parameter as one segment. */
export const BECAUSE_RUN_PATH_SOURCE = `^(?:${BECAUSE_RUN_PAGES.map((name) => {
  const t = templateOf(PAGE_PATHS[name]);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return t === null ? esc(PAGE_PATHS[name]) : patternSource(t, "[^/]+");
}).join("|")})$`;
