/**
 * Settings' own search (issue #1717, the WorkSettingsCalm card's `p-wsec-find`): a setting by its name or by its key, wherever it is set, for
 * every job, a project or an automation, with its value now and a link to where it is changed.
 *
 * EACH ROLE FINDS WHAT IT MAY ALREADY OPEN, and reads no more of it: a deployment's values come from what the page read for this reader
 * (`knownSettings`), an automation's from its own row, which its Edit tab says too (`editLines`). An agent's read holds no setting of the
 * deployment and nothing of a project but its name, so its search names neither. What was not read is "not known", never "not set".
 */
import { optedOutOf } from "@edgehero/pi-dispatch/projects";
import { ENV_REGISTRY } from "@edgehero/pi-dispatch/env-registry";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { listed, plural, VENUE_LABEL } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { SEARCH_MAX, SEARCH_PATH, SETTINGS_SEARCH } from "../search.mjs";
import { editLines, holds } from "./automation-edit-calm.mjs";
import { grantPart } from "./automation-merging.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, changesOffered, deploymentUnread, shownPath, triggerNameAt } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { list, note } from "./fleet-parts.mjs";
import { loginsOf } from "./logins.mjs";
import { changeable, knownSettings, LIMIT_ROWS, settingNow, settingWords, SETTING_ROWS, windowWhen, ownHost } from "./settings.mjs";

/** The most results one page draws; more words narrow them. */
export const SETTINGS_FOUND_MAX = 20;

/** An automation's fields in the words a person would type; one without words here has the name of its line on the Edit tab. */
const FIELD_WORDS = Object.freeze({
  flow: "Skill", provider: "Provider", model: "Model", models: "Models it may use", fallbackModels: "Models it falls back on", modelSelection: "Pool of models", maxCostUsd: "Dollars a run at most", maxSubscriptionUsd: "Dollars a run on a plan at most",
  maxTurns: "Turns a run at most", mcp: "MCP servers", packages: "pi packages", excludeTools: "Tools it leaves out", excludeExtensions: "Extensions it leaves out", excludeExtensionTools: "Extension tools it leaves out",
  backend: VENUE_LABEL, memory: "Memory a job", cpus: "CPUs a job", progress: "Run progress", statusComment: "Status comment", steer: "Messages while it runs", recover: "Go on after a machine stops", secrets: "Secrets", secretFiles: "Secret files", secretBundle: "Secret bundle",
  resume: "Go on in its session", awaitInput: "Questions", image: "Job image", waitFor: "Waits for", replicas: "How many at once", skillsDir: "Skills folder", instructions: "Instructions", mayMerge: "May merge", mergeGrant: "Merging", followUp: "Follow-ups", task: "Task", kind: "Forge",
  folder: "Folder", repository: "Repository", command: "Command", secretsProfile: "Secret profile", gates: "Checks", gateTimeout: "Time for its checks", gateBudgetRaiseUsd: "Dollars more for its checks", idleTimeoutMinutes: "Minutes it may do nothing", stallTimeoutMinutes: "Minutes without a step",
  maxMinutes: "Minutes a run at most", worker: "Machine", privateEndpoints: "Private endpoints", egress: "Hosts it may reach", logins: "Login", auxiliaryModels: "Helper models", optionalModels: "Helpers it may go without", locks: "Locks", requires: "Labels its machine needs", thinkingLevel: "Thinking level",
  proposeNotes: "May propose notes", proposeViews: "May propose a view", healthRepair: "Repairs the health of", pauseHours: "Hours it waits for an answer", quotaReserve: "Starts at a plan's reserve too", council: "Council first", review: "Review after it",
});
/** Where the parts of Settings are, for words that name none of its values: `[title, words more, page, anchor, whose it is alone]`. */
const PLACES = Object.freeze([
  ["When something needs you", "notifications tell question approval switch", "config", "p-wsec-tell"], ["When a job fails", "notifications tell failure switch", "config", "p-wsec-tell"], ["Live transcripts", "switch", "config", "p-wsec-gen"], ["Look for updates daily", "switch", "config", "p-wsec-gen"],
  ["Stop for one fault", "switch in a row", "config", "p-wsec-gen"], ["Run progress", "switch", "config", "p-wse-general"], ["Times", "relative exact clock", "config", "p-wsec-gen"], ["Scripts per machine", "notifications hook", "settings-notifications", "p-wntf-work"],
  ["Integrations", "tools sentry linear grafana jira", "settings-integrations", "p-witc-add"], ["MCP servers", "tools sign in", "connections-mcp", null], ["Subscriptions", "logins plans claude chatgpt sign in", "connections-subscriptions", null], ["Signing in again", "subscription login ends expires renew claude chatgpt google", "connections-sign-in", null], ["Model keys", "api key provider", "connections", "p-wcc-keys"],
  ["GitHub, GitLab, Forgejo and Azure DevOps", "forge connect token app", "connections", "p-wcc-forge"], ["Webhook deliveries", "events receiver", "connections", "p-wcc-forges"], ["Reach per machine", "egress proxy hosts internet", "connections", "p-wcc-egress"], ["What jobs hold", "credentials tokens relay", "settings-credentials", null],
  ["Secrets", "profiles bundles resolver", "secrets", null], ["Updates", "pi packages canary", "updates", null], ["Backup", "restore", "settings-backup", "p-wbkc-can"], ["Who may sign in", "access tokens people devices invite", "devices", null], ["Audit log", "who changed history", "audit", null, "operator"],
  ["Pause windows", "quiet hours night", "settings-defaults", "p-wdfc-xwin"], ["Scoped limits", "caps project repository", "settings-defaults", "p-wdfc-xlim"],
]);

/** Parts of Connections that are empty in an agent's read, so for one the result opens the page, which says what is left out. */
const NOT_AN_AGENTS = Object.freeze(["p-wcc-keys", "p-wcc-forge"]);

const folded = (text) => String(text).normalize("NFC").toLowerCase();
const at = (page, query, anchor) => `${hrefOf(page, query)}${anchor === null ? "" : `#${anchor}`}`;

/** Every setting of the deployment, by the name a person reads and by its key. */
function ofDeployment(view) {
  if (view.role === "agent") return [];
  const own = { ...view, query: {} }, known = knownSettings(own), act = canAct(view) && !deploymentUnread(view), host = ownHost(view);
  const change = (key) => at("settings-defaults", act ? { change: key } : null, act ? "p-wdfc-xchange" : "p-wdfc-xall");
  const named = Object.entries(SETTING_ROWS).map(([key, [title, envKey]]) => {
    const got = settingNow(known, key);
    return { icon: "play", title, more: `${key} ${envKey}`, where: "Defaults for every job", value: got.value === undefined ? (got.from === null ? "not known" : "set, not shown") : settingWords(key, got.value), href: change(key) };
  });
  const above = new Set(Object.values(SETTING_ROWS).map(([, envKey]) => envKey));
  const env = Object.keys(ENV_REGISTRY).filter((key) => !above.has(key)).map((key) => ({
    icon: "config", title: key, more: "", less: ENV_REGISTRY[key].sentence, where: `${ENV_REGISTRY[key].sentence}${host === null ? "" : ` Set on ${host}.`}`,
    value: known.env === null || known.unread.includes(key) ? "not known" : Object.hasOwn(known.env, key) ? known.env[key] : known.set.includes(key) ? "set, not shown" : "not set",
    href: act && changeable(own, key) ? change(key) : at("settings-defaults", null, "p-wdfc-xall"),
  }));
  return [...named, ...env];
}
/** The rows of the limits file and of the pause windows, each by what it applies to. */
function ofRows(view) {
  if (view.role === "agent") return [];
  const s = view.data?.snapshot ?? null, act = canAct(view) && !deploymentUnread(view), scope = (text) => String(text ?? "").replace(/^project:/, "").replace(/^github:/, "");
  // A folder is a path of its machine, so its row is named by its last part, as the list itself does.
  const said = (text) => { const word = scope(text); return word === "*" ? "everything" : word.includes("/") && word.startsWith("/") ? word.split("/").filter(Boolean).at(-1) ?? "a folder" : word; };
  const limits = list(s?.scopedLimits?.limits).flatMap((row, i) => LIMIT_ROWS.filter(([key]) => row?.[key] !== null && row?.[key] !== undefined).map(([key, title, words]) => ({
    icon: String(row.scope).startsWith("project:") ? "folder" : "spend", title: `${title}, ${said(row.scope)}`, more: key, where: String(row.scope).startsWith("project:") ? "on the project" : "a limit of its own", value: words(row[key]), href: at("settings-defaults", act ? { limit: String(i + 1) } : null, act ? "p-wdfc-xchange" : "p-wdfc-xlim"),
  })));
  const windows = list(s?.pauseWindows?.windows).map((row, i) => ({ icon: "pause", title: `Quiet hours, ${said(row.scope)}`, more: "pause window", where: "Pause windows", value: windowWhen(row), href: at("settings-defaults", act ? { window: String(i + 1) } : null, act ? "p-wdfc-xchange" : "p-wdfc-xwin") }));
  return [...limits, ...windows];
}
const PROJECT_FIELDS = Object.freeze([
  ["The model relay", "model-relay", (p) => (optedOutOf(p, "model-relay") ? "off" : "on")], ["Follow-ups", "followUps", (p) => (p.followUps === false ? "off" : "on")], ["Draft a fix", "fix-drafts", (p) => (optedOutOf(p, "fix-drafts") ? "off" : "on")],
  ["Merging back to shadow", "merge-shadow", (p) => (optedOutOf(p, "merge-shadow") ? "off" : "on")], ["Custom views", "custom-views", (p) => (optedOutOf(p, "custom-views") ? "off" : "on")],
]);
const COUNCIL_SAYS = Object.freeze({ off: "off", shadow: "in shadow", advise: "advises", decide: "decides" });
const some = (n, word) => (n === 0 ? null : `${n} ${word}`);
/**
 * The rest of a project's settings, each where it is changed: `[title, words more, its value, page, anchor]`. A folder among its members is a
 * path of its machine, so no word of it is looked in: a search that finds it would tell a viewer that it is there.
 */
const PROJECT_PARTS = Object.freeze([
  ["Members", "repositories folders", (p) => plural(list(p.members).length, "member"), "project-repositories", "p-wpsc-repos"],
  ["Council", "models vote decide advise shadow", (p) => (p.council ? COUNCIL_SAYS[p.council.mode] ?? "set" : "none"), "project-council", "p-wpcc-mode"],
  ["Hosts its jobs may reach", "egress network allow block", (p) => [some(list(p.egress?.allow).length, "allowed"), some(list(p.egress?.block).length, "blocked")].filter(Boolean).join(", ") || "as everyone", "project-secrets", "p-wpsc-secret"],
  ["Kinds of task", "taskKinds labels", (p) => (list(p.taskKinds).length === 0 ? "none of its own" : String(p.taskKinds.length)), "project-kinds", "p-wpsc-kinds"],
  ["Share of the budget", "allocation envelope weight floor split", () => null, "project-money", "p-wpsc-money"],
  ["Limits", "caps jobs dollars a day at once", () => null, "project-money", "p-wpsc-money"],
  ["Secret bundle", "secrets resolver 1password", (p, s) => { const rows = s?.triggers?.secretBundles; return !Array.isArray(s?.triggers?.triggers) && !s?.triggers?.missing && !s?.triggers?.unset ? "not known" : !Array.isArray(rows) ? "none" : rows.some((b) => b?.project === p.id) ? "set" : "none"; }, "project-secrets", "p-wpsc-secret"],
  ["Goal", "goal parts done when", (p) => (p.goal ? "set" : "none"), "project-home", "p-wprc-goal"],
  ["Roadmap", "goals keep up to date", (p) => (p.roadmap ? "set" : "none"), "project-roadmap", null],
]);
/** What a project says for itself. An agent's copy of a project holds none of it, so nothing is guessed there. */
function ofProjects(view) {
  if (view.role === "agent") return [];
  const s = view.data?.snapshot, m = loginsOf(view);
  const login = (p) => { const own = m.choices.filter((c) => c.level === "project" && c.id === p.id); return own.length > 0 ? listed(own.map((c) => c.title)) : m.unread && Object.keys({ ...p.logins, ...p.onlyLogins }).length > 0 ? "not known" : "as everyone"; };
  return list(s?.projects?.projects).filter((p) => typeof p?.id === "string").flatMap((p) => {
    const one = (title, more, value, page, anchor) => ({ icon: "folder", title: `${title}, ${p.name ?? p.id}`, more: `${more} ${p.id}`, where: "on the project", value, href: at(page, { id: p.id }, anchor) });
    return [...PROJECT_FIELDS.map(([title, more, value]) => one(title, more, value(p), "project", "p-wpsc-may")), one("Login", "logins subscription plan account", login(p), "project-money", "p-wlg-set"), ...PROJECT_PARTS.map(([title, more, value, page, anchor]) => one(title, more, value(p, s), page, anchor))];
  });
}
/** What a line of the Edit tab is found by that is no field of `run`, and what one of its other fields says already. */
const NO_RUN_FIELD = Object.freeze(["name", "on", "off", "mode", "main", "repositoryLock"]);
/** A value of its own as the file has it. The deployment's part of it, or its project's, is for its Edit tab: this page did not read those. */
function ownValue(t, k) {
  const v = t[k], several = (list, one) => plural(list.length, one);
  if (k === "instructions" || k === "task") return "set";
  if (k === "secrets" || k === "secretFiles") return `${Array.isArray(v) ? v.length : v} by name`;
  if (k === "folder" || k === "skillsDir") return shownPath(v);
  if (k === "locks" && t.lockByRepository === true) return "one lock by repository";
  if (k === "mergeGrant") return v.mode !== "merge" ? "in shadow" : grantPart(v) === null ? "in merge mode" : `in merge mode for ${grantPart(v)} changes`;
  if (k === "followUp" && typeof v === "object") return `${v.mode ?? "on"}${Number.isSafeInteger(v.maxTries) ? `, ${v.maxTries === 1 ? "1 try" : `${v.maxTries} tries`}` : ""}`;
  if (k === "modelSelection") return typeof t.modelPool?.name === "string" ? `from the shared pool ${t.modelPool.name}` : `from ${several(list(v.candidates ?? v.models), "model")}`;
  if (k === "egress") return `${plural(v.allow, "host")} of its own`;
  if (k === "logins") return Object.entries(v).map(([provider, id]) => `${id} for ${provider}`).join(", ");
  if (k === "waitFor") return several(v, "condition");
  if (/Minutes$/.test(k) && v === 0) return "off";
  if (isNoLimit(v)) return "no limit";
  if (typeof v === "boolean") return v ? "yes" : "no";
  return Array.isArray(v) ? v.map(String).join(", ") : typeof v === "object" ? "set" : String(v);
}
/**
 * What an automation sets itself, a result a field, which opens the line of its Edit tab that holds it. A watch rule's fields stand in one form
 * there for who may change them. A field it does not set is the deployment's, which is a result of its own.
 */
function ofAutomations(view) {
  return list(view.data?.snapshot?.triggers?.triggers).filter((t) => t !== null && typeof t === "object").flatMap((row, i) => {
    const index = Number.isSafeInteger(row.index) ? row.index : i, name = triggerNameAt(view, index, `automation ${index + 1}`);
    // Every watch rule's row says `packages: false`, which its file cannot hold. And a row counts the keys it gets as files among its keys: each is said once.
    const t = { ...row, index, ...(Number.isSafeInteger(row.secrets) && Number.isSafeInteger(row.secretFiles) ? { secrets: row.secrets - row.secretFiles } : {}) };
    const its = editLines({ ...view, query: { index }, data: { ...view.data, triggerDetail: { trigger: t } } }, { bare: true });
    const inForm = t.type === "watch" && changesOffered(view), set = (k) => (holds(k, t[k]) && !(t.type === "watch" && k === "packages")) || (k === "locks" && t.lockByRepository === true);
    const fields = new Map(Object.values(its?.groups ?? {}).flat().filter((r) => r.extra !== true).flatMap((r) => r.find.split(" ").filter((k) => k !== "" && !NO_RUN_FIELD.includes(k) && set(k)).map((k) => [k, r])));
    // One its kind has no line for is found all the same, and opens the top of that tab.
    for (const k of Object.keys(FIELD_WORDS)) if (!fields.has(k) && set(k)) fields.set(k, { name: "", id: "p-waec-top" });
    return [...fields].map(([k, r]) => ({ icon: "bolt", title: `${FIELD_WORDS[k] ?? r.name}, ${name}`, more: `run.${k} ${r.name}`, where: "on the automation", value: ownValue(t, k), href: at("trigger-edit", { index }, inForm ? "p-wae-watch" : r.id) }));
  });
}
const ofPlaces = (view) => PLACES.filter(([, , , , only]) => only === undefined || view.role === only).map(([title, more, page, anchor]) => ({ icon: "config", title, more, where: "Settings", value: null, href: at(page, null, view.role === "agent" && NOT_AN_AGENTS.includes(anchor) ? null : anchor) }));

/**
 * What `words` find, the best first: a name that begins with them, one that has them, then one whose key or description does. Every word has
 * to be somewhere in it. Among equals the deployment's come first, then a project's, then an automation's.
 */
export function settingsFind(view, words) {
  const parts = folded(words).split(/\s+/).filter(Boolean), whole = parts.join(" ");
  if (parts.length === 0) return [];
  const rank = (r) => { const title = folded(r.title); return title.startsWith(whole) ? 0 : parts.every((part) => title.includes(part)) ? 1 : parts.every((part) => folded(`${r.title} ${r.more}`).includes(part)) ? 2 : parts.every((part) => folded(`${r.title} ${r.more} ${r.less ?? ""} ${r.where}`).includes(part)) ? 3 : 9; };
  return [...ofPlaces(view), ...ofDeployment(view), ...ofRows(view), ...ofProjects(view), ...ofAutomations(view)].map((r, i) => ({ r, i, rank: rank(r) })).filter((x) => x.rank < 9).sort((a, b) => a.rank - b.rank || a.i - b.i).map(({ r }) => r);
}

/**
 * What could not be read whole, in one sentence, or null: a setting of it may be missing here, and a search that finds nothing does not say
 * that there is none. A file that is not there holds none, and that is its answer. An agent's search looks in the automations alone.
 */
function searchUnread(view) {
  if (deploymentUnread(view)) return "The deployment could not be read whole, so a setting may be missing here.";
  const s = view.data?.snapshot ?? {}, trouble = (file, what) => !(file?.unset || file?.missing) && fileTrouble(file ?? null, what) !== null;
  const kinds = [["automations", trouble(s.triggers, "triggers file")], ...(view.role === "agent" ? [] : [["projects", trouble(s.projects, "projects file")], ["limits", trouble(s.scopedLimits, "scoped-limits file")], ["quiet hours", trouble(s.pauseWindows, "pause-windows file")]])].filter(([, bad]) => bad).map(([kind]) => kind);
  return kinds.length === 0 ? null : `The ${listed(kinds)} could not be read, so a setting may be missing here.`;
}

/** The search on a phone, whose top line has none (the stylesheet draws it there alone). */
const phoneSearch = (value = null) => ui.searchForm({ ...SETTINGS_SEARCH, action: hrefOf("config"), max: SEARCH_MAX, value, cls: "st-find" });

/** `p-wsec-find`: what the search found, in the place of the page. Where nobody searched, the search itself, for a phone. */
export function settingsFound(view) {
  const words = view.query?.q;
  if (typeof words !== "string" || words === "") return phoneSearch();
  const found = settingsFind(view, words), shown = found.slice(0, SETTINGS_FOUND_MAX);
  const back = html`<a class="link" href="${hrefOf("config")}">All settings</a>`;
  const missing = searchUnread(view);
  const unread = html`${missing === null ? null : note(missing)}${view.role === "agent" ? note("For an agent, this search looks in the names of the parts of Settings and in part of the automations' settings. It leaves out the deployment's, the projects', limits and quiet hours.") : null}`;
  const elsewhere = html`<a class="link" href="${`${SEARCH_PATH}?${new URLSearchParams({ q: words })}`}">Search tasks, projects and runs for it</a>`;
  if (shown.length === 0) return html`${phoneSearch(words)}${wfCard({ title: view.role === "agent" || missing !== null ? "This search found nothing" : "No setting has those words", end: back, body: html`<p class="wf-say">Try one word of its name, such as turns.</p>${unread}<p class="wf-say">${elsewhere}</p>` })}`;
  return html`${phoneSearch(words)}${wfCard({
    title: `${found.length} ${found.length === 1 ? "setting" : "settings"} found`, end: back,
    body: html`${ui.lineList(shown.map((r) => ({ mark: r.icon, title: r.title, small: r.where, end: r.value === null ? null : html`<small class="sf-v">${r.value}</small>`, href: r.href })), { say: true })}${found.length > shown.length ? note(`The first ${SETTINGS_FOUND_MAX}. A word more finds fewer.`) : null}${unread}<p class="wf-say">${elsewhere}</p>`,
  })}`;
}
