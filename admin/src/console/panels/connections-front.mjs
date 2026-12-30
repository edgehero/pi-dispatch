/**
 * Settings > Connections (issue #1717, the WorkConnectionsCalm card): which login has room, and is everything connected? A line for each
 * login, each place the code is, each model key and each thing of your own, with whether it works. Every form and every table stands behind
 * its line, in the panels of `connections.mjs`, `connections-edit.mjs` and `provider-keys.mjs`, and only one form is open at a time.
 *
 * "Works" is said of what was read and is in order. What was not read says so: it is never a dash, and never drawn as fine.
 */
import { RECEIVER_FORGES, RECEIVER_OUTCOMES, receiverForgeFacts } from "@edgehero/pi-dispatch/receiver-status";
import { connectionRowFields } from "@edgehero/pi-dispatch/auth-policy";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { extraUsageOf } from "../../login-reach.mjs";
import { listed } from "../../words.mjs";
import { providerInventoryView } from "../../provider-inventory.mjs";
import { providerHelp } from "../../provider-help.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, plural, settingHosts, triggerNameAt } from "./common.mjs";
import { connectionsHost, deliveries, foldersOf, forgeName } from "./connections-edit.mjs";
import { list, moreLink, note } from "./fleet-parts.mjs";
import { addLoginForm } from "./login-forms.mjs";
import { loginRoom } from "./logins-front.mjs";
import { frontLogins, loginName, loginsOf, signInWanted, usedLine, usedParts } from "./logins.mjs";
import { says } from "./machine-parts.mjs";
import { planBar, planCompany, planRead, planUseOf, usedText } from "./plan-use.mjs";
import { mcpNeedsSignIn } from "../../mcp-sign-ins.mjs";
import { mcpNeedRows } from "./mcp-sign-ins.mjs";
import { keyChanges } from "./provider-keys.mjs";
import { subscriptionEmpty, subscriptionPartial } from "./subscription-auth.mjs";

const read = (view) => view.data?.connections ?? null;
const may = (view) => canAct(view) && !deploymentUnread(view);
const link = (href, label) => html`<a class="link" href="${href}">${label}</a>`;
const formHref = (view, query, anchor) => `${hrefOf("connections", { ...(typeof view.query?.host === "string" ? { host: view.query.host } : {}), ...query })}#${anchor}`;

// ---- the logins --------------------------------------------------------------------------------------------------------------------

/** Two bars of a login's own limits, the fullest of them (issue #1746), or in words why it has none. */
function loginBars(m, login) {
  if (m.agent) return null;
  const use = planUseOf(login, m.now), known = use.limits.filter((row) => !row.gone && row.usedPercent !== null), shown = [...known].sort((a, b) => b.usedPercent - a.usedPercent).slice(0, 2);
  if (use.gives === false) return html`<small>${planCompany(login.provider)} gives apps no number</small>`;
  if (shown.length > 0) return known.filter((row) => shown.includes(row)).map((row) => html`<span><small>${row.name}, ${usedText(row.usedPercent)}</small>${planBar({ label: `${login.title}, ${row.name}: ${usedText(row.usedPercent)} used`, usedPercent: row.usedPercent, level: row.level, height: 8, hold: login.reservePercent })}</span>`);
  if (signInWanted(m, login)) return html`<small>its jobs wait for the sign-in</small>`;
  const gone = use.limits.find((row) => row.gone) ?? null;
  return html`<small>${login.state !== "connected" ? "how much is used is not known" : gone !== null ? html`not known since ${clockHtml(gone.resetAt, m.now)}` : use.limits.length > 0 ? "how much is used is not known" : use.at !== null ? `${planCompany(login.provider)} gave no number` : "how much is used was not read yet"}</small>`;
}
/** `p-wcc-subs`: each login, what runs on it, how full it is and whether it has room. */
export function connectedLogins(view) {
  const m = loginsOf(view), page = hrefOf("connections-subscriptions"), shown = frontLogins(m), end = link(`${page}#p-wlgc-all`, "Each in full");
  const add = may(view) && addLoginForm(view, m) !== null ? html`<div class="tk__acts">${ui.btn({ kind: "sm", icon: "plus", label: "Add a login", href: `${page}#p-wlgc-add` })}</div>` : null;
  const rows = shown.map((login) => {
    const [tone, , words] = loginRoom(m, login), uses = usedParts(m, login, { plain: true }), use = planUseOf(login, m.now), read = m.agent || use.at === null || !use.old && use.failedAt === null ? null : planRead(use, m.now);
    return html`<li><a href="${page}"><span class="sb-n"><b>${loginName(login)}</b>${uses === null ? null : html`<small>${Array.isArray(uses) ? usedLine(uses, 2) : uses}</small>`}</span><span class="sb-b">${loginBars(m, login)}</span><span class="sb-t${tone === "wait" ? " sb-t--wait" : ""}">${words}${read === null ? null : html`<small>${read}</small>`}</span></a></li>`;
  });
  // One time for the numbers that are new, the oldest of them; a number that is old has its own on its line.
  const reads = m.agent ? [] : shown.map((login) => planUseOf(login, m.now)).filter((use) => use.at !== null && !use.old).map((use) => use.at);
  return wfCard({ title: "Subscriptions", sub: reads.length === 0 ? null : html`read ${clockHtml(Math.min(...reads), m.now)}`, end, body: html`${subscriptionPartial(m.auth)}${rows.length === 0 ? subscriptionEmpty(m.auth) : html`<ul class="sbs">${rows}</ul>`}${moreLink(m.logins.length - shown.length, page)}${add}` });
}

// ---- where the code is ------------------------------------------------------------------------------------------------------------

const FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
// By what GitHub is asked with; every other forge has a token that is shared by its jobs.
const AUTH = Object.freeze({ app: "its own App", gh: "the gh sign-in of the machine", "gh (default)": "the gh sign-in of the machine", "shared token": "a token", invalid: "how it signs in is not valid" });
/**
 * What a connected forge's own receivers say, as `{ bad, words }`, `words` null where its events arrive: the same facts its table reads. What
 * was not read is said, and no receiver's silence is called a failure of the forge.
 */
function forgeSays(v, f) {
  if (f.enabled === false) {
    const poll = v.pollers, hosts = list(poll?.hosts);
    if (f.polling?.state !== "on") return { bad: true, words: "It is asked for news, and which repositories is not known" };
    if (hosts.some((h) => h.unreadable)) return { bad: true, words: "Whether its poller runs could not be read" };
    return hosts.length > 0 ? { bad: false, words: null } : { bad: true, words: poll?.complete === true ? "No poller runs, so nothing arrives" : "Whether its poller runs is not known" };
  }
  if (f.secret?.set === false) return { bad: true, words: "Its webhook secret is not set" };
  if (v.receiver?.complete !== true) return { bad: true, words: "Whether its events arrive could not be read" };
  const hosts = list(v.receiver.hosts).filter((h) => !h.unreadable);
  if (hosts.length === 0) return { bad: true, words: "No receiver runs, so nothing arrives" };
  if (!hosts.some((h) => list(h.forges).includes(f.name))) return { bad: true, words: "The receiver started before it was connected. Restart it" };
  if (!RECEIVER_FORGES.includes(f.name)) return { bad: false, words: null };
  const facts = hosts.map((h) => receiverForgeFacts(h, f.name, v.now)), sum = (word) => facts.reduce((n, one) => n + one.counts[word], 0);
  const lost = sum("lookup-failed") + sum("enqueue-failed"), refused = sum("unauthorized");
  if (refused > 0 && RECEIVER_OUTCOMES.every((word) => word === "unauthorized" || sum(word) === 0)) return { bad: true, words: "Every event was refused. Check the secret on both sides" };
  if (lost > 0) return { bad: true, words: `${plural(lost, "event")} of the last 24 hours did not get through` };
  return { bad: false, words: null };
}

const forgesOf = (v) => {
  const forges = list(v.forges).filter((f) => FORGES.includes(f.name));
  const polled = (f) => f.name === "github" && f.enabled === false && f.ingest === "poll";
  const on = forges.filter((f) => f.enabled !== false || polled(f));
  return { on, off: forges.filter((f) => !on.includes(f)) };
};
/**
 * Each connected forge as `{ mark, title, small, bad, works }`, for this page and for Settings: how it signs in and what listens, or what is
 * wrong. An agent's copy names no receiver's forges, so there `works` is null: neither that its events arrive nor that they do not.
 */
export function forgeLines(view) {
  const v = read(view);
  return v === null ? [] : forgesOf(v).on.map((f) => {
    if (view.role === "agent") return { mark: "git", title: forgeName(f.name), small: "whether it works is not in an agent's read", bad: false, works: null };
    if (f.enabled === null) return { works: false, mark: ui.mark("fix"), title: forgeName(f.name), small: "whether it is connected could not be read", bad: true };
    const n = f.triggers.length, { bad, words } = forgeSays(v, f), auth = AUTH[f.source] ?? "a token of its own";
    const repos = f.polling?.state === "on" && f.polling.source === "POLL_REPOS" ? `, ${plural(f.polling.repos.length, "repository", "repositories")}` : "";
    const mark = bad ? ui.mark("fix") : "git";
    return { mark, title: forgeName(f.name), small: words ?? `${auth}${repos}, ${n === 0 ? (v.privateEndpoints?.triggersUnread === true ? "which automations listen could not be read" : "no automation listens yet") : plural(n, "automation")}`, bad, works: !bad };
  });
}
/** How many folders each machine lets a run start in, in a few words. */
export function folderWords(view, folders = foldersOf(view)) {
  const known = folders.filter((f) => Array.isArray(f.paths) && f.paths.length > 0), unread = folders.filter((f) => f.paths === null);
  const some = [...known.map((f) => `${f.paths.length} on ${f.host}`), ...folders.filter((f) => f.paths === "set").map((f) => `some on ${f.host}`)];
  return some.length > 0 ? `${some.slice(0, 2).join(", ")}${some.length > 2 ? ` and ${some.length - 2} more machines` : ""}` : view.role !== "operator" ? "each machine lists its own" : unread.length > 0 || folders.length === 0 ? "not read" : "none yet";
}

/** `p-wcc-forge`: each forge that is connected and whether its events arrive, the folders, and a button for each that is not connected. */
export function connectedForges(view) {
  const v = read(view), title = "Where the code is";
  if (v === null) return html``;
  const { off } = forgesOf(v);
  const rows = [...forgeLines(view).map(({ bad, works, ...row }) => ({ ...row, end: works ? html`<small>works</small>` : null, href: "#p-wcc-forges" })), { mark: "folder", title: "Folders", href: "#p-wcc-folders", small: folderWords(view) }];
  // GitHub's own App is made on Setup, in the browser. The others are a form each.
  const connect = !may(view) ? null : off.map((f) => ui.btn({ kind: "sm", label: `Connect ${forgeName(f.name)}`, href: f.name === "github" ? hrefOf("setup") : formHref(view, { forge: f.name }, "p-wcc-gitlab") }));
  return wfCard({ title, body: html`${ui.lineList(rows, { say: true })}${connect === null || connect.length === 0 ? null : html`<div class="tk__acts">${connect}</div>`}` });
}

// ---- the keys ---------------------------------------------------------------------------------------------------------------------

const KEYS = 4;
const providerName = (id) => { const help = providerHelp(id); return help.label === "Custom provider" ? id : help.label; };
/** `p-wcc-keys`: each provider's key on this console's machine, the ones something needs and that are not there first. */
export function modelKeys(view) {
  const v = read(view), title = "Model keys", all = link("#p-wcc-keyall", "Each in full");
  if (v === null) return html``;
  const keys = providerInventoryView(v.providerKeys);
  if (keys.state !== "ready") return wfCard({ title, end: all, body: says("attention", ui.mark("fix"), "Which keys are set could not be read.") });
  const own = view.data?.snapshot?.doctorSelf ?? view.data?.selfHost ?? settingHosts(view)[0] ?? "this console's machine", change = keyChanges(view);
  const rank = (r) => (r.status === "missing" && r.usage.length > 0 ? 0 : ["shadowed", "unknown"].includes(r.status) ? 1 : 2);
  // A login's provider needs no key: its line is a card higher.
  const rows = keys.rows.filter((r) => r.status === "configured" || rank(r) < 2).sort((a, b) => rank(a) - rank(b));
  const small = (r) => (r.status === "configured" ? `on ${own}${r.usage.includes("default") ? ", the default" : ""}` : r.status === "missing" ? `not on ${own}, and something here uses it` : r.status === "shadowed" ? "another credential goes before it" : "not known");
  const line = (r) => ({
    mark: rank(r) === 2 ? "key" : ui.mark("fix"), title: providerName(r.provider), small: small(r), href: "#p-wcc-keyall",
    button: r.key !== null && ["add", "replace"].includes(r.mode) && change[r.mode] ? html`<a class="btn btn--sm" href="#provider-key-editor" data-provider-pick="${r.provider}" data-provider-mode="${r.mode}">${r.mode === "replace" ? "Replace" : "Add"}<span class="sr"> the key of ${providerName(r.provider)}</span></a>` : null,
  });
  const add = change.add ? html`<div class="tk__acts">${ui.btn({ kind: "sm", icon: "plus", label: "Add a key", href: "#provider-key-editor" })}</div>` : null;
  return wfCard({ title, end: all, body: html`${rows.length === 0 ? note(`No key is set on ${own}.`) : ui.lineList(rows.slice(0, KEYS).map(line), { say: true })}${moreLink(rows.length - KEYS, "#p-wcc-keyall")}${add}` });
}

// ---- what is your own --------------------------------------------------------------------------------------------------------------

const OWN = 3;
/** What the MCP servers are and what they wait for, in one line; null words where it was not read. */
function serversLine(v) {
  const signed = list(v.mcpSignIns?.servers), servers = v.mcp === null || v.mcp?.unreadable ? null : list(v.mcp?.servers);
  const need = signed.filter(mcpNeedsSignIn), out = need.filter((r) => r.state !== "disconnected"), none = need.filter((r) => r.state === "disconnected");
  const looks = signed.filter((r) => mcpNeedRows({ servers: [r] }).shown.some(({ kind }) => kind === "look")), unread = signed.some((r) => r.state === "unread");
  const names = (rows) => (rows.length > 2 ? `${rows.length} of them` : listed(rows.map((r) => r.server)));
  const said = [out.length > 0 ? `${names(out)} ${out.length === 1 ? "needs" : "need"} a sign-in` : null, none.length > 0 ? `${names(none)} ${none.length === 1 ? "has" : "have"} none yet` : null, looks.length > 0 ? `${names(looks)} ${looks.length === 1 ? "needs" : "need"} a look` : null].filter(Boolean);
  const n = servers === null ? null : servers.length;
  return {
    mark: out.length > 0 || none.some((r) => r.triggers === null || r.triggers.length > 0) || looks.length > 0 || unread || n === null ? ui.mark("fix") : "chain", href: hrefOf("connections-mcp"), title: n === null ? "MCP servers" : n === 0 ? "No MCP server" : plural(n, "MCP server"),
    small: n === null ? "which there are could not be read" : unread ? "whether their sign-ins work could not be read" : said.length > 0 ? said.join(", ") : n === 0 ? "a tool a job can use" : "none waits for a sign-in",
  };
}
/** `p-wcc-own`: the servers, the model servers and the devices that are yours, and what every job may reach. */
export function ownConnections(view) {
  const v = read(view), title = "Of your own";
  if (v === null) return html``;
  const act = may(view), devices = v.privateEndpoints && !v.privateEndpoints.unread ? list(v.privateEndpoints.rows) : null;
  const mine = (kind, e, row) => ({ href: act && e.host !== null ? formHref(view, { endpoint: `${kind}.${e.id}` }, "p-wcc-endform") : `#p-wcc-${kind === "model" ? "ends" : "private"}`, title: e.id, ...row });
  const models = Array.isArray(v.endpoints) ? v.endpoints.map((e) => { const slots = e.declaredSlots ?? e.slots; return mine("model", e, { mark: "play", small: `a model server${Number.isInteger(slots) ? `, ${plural(slots, "slot")}` : ""}` }); }) : null;
  const granted = (e) => (e.host === null ? "an automation names it, and it is not declared here" : v.privateEndpoints.triggersUnread ? "which automations may reach it is not known" : e.triggers.length === 0 ? "a device, and no automation may reach it yet" : e.triggers.length > 2 ? `a device only ${e.triggers.length} automations may reach` : `a device only ${listed(e.triggers.map((i) => triggerNameAt(view, i, `trigger ${i + 1}`)))} may reach`);
  const reach = devices === null ? null : devices.map((e) => mine("private", e, { mark: e.host === null ? ui.mark("fix") : "plug", small: granted(e) }));
  const wrong = (words, id) => ({ mark: ui.mark("fix"), title: words, small: "Correct its file on the machine.", href: `#p-wcc-${id}` });
  const others = [...(models ?? [wrong("The model servers could not be read", "ends")]), ...(reach ?? [wrong("The devices could not be read", "private")])];
  const hosts = Array.isArray(v.egress?.allowlist) ? v.egress.allowlist.length + (v.egress.more ?? 0) : null;
  const rows = [serversLine(v), ...others.slice(0, OWN), { mark: hosts === null || (v.egress?.on ?? null) === null ? ui.mark("fix") : "globe", title: hosts === null ? "What every job may reach" : v.egress?.on === true || v.egress?.on === false ? `${plural(hosts, "host")} for every job` : `${plural(hosts, "host")} on the list`, small: v.egress?.on === false ? "not held to it: jobs reach what their machine reaches" : hosts === null ? "the list could not be read" : v.egress?.on !== true ? (v.egress?.problem ? "its setting is not valid, so this machine's worker does not start" : "whether jobs are held to it could not be read") : "more on Fleet, Network", href: hrefOf("network") }];
  const rest = others.length - OWN;
  const add = act ? html`<div class="tk__acts">${ui.btn({ kind: "sm", icon: "plus", label: "Add an endpoint", href: formHref(view, { endpoint: "model" }, "p-wcc-endform") })}${ui.btn({ kind: "sm", icon: "plus", label: "Add an MCP server", href: `${hrefOf("connections-mcp")}#p-wmcc-add` })}</div>` : null;
  return wfCard({ title, body: html`${ui.lineList(rows, { say: true })}${moreLink(rest, others[OWN]?.mark === "play" ? "#p-wcc-ends" : "#p-wcc-private")}${add}` });
}

// ---- the rest ---------------------------------------------------------------------------------------------------------------------

/** `p-wcc-rest`: what is seldom needed, with its value now. */
export function connectionsRest(view) {
  const v = read(view);
  if (v === null) return html``;
  const m = loginsOf(view), sells = m.agent ? [] : m.logins.filter((login) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(login.provider) && connectionRowFields(login.provider).includes("extraUsageCreditMicros")), extra = sells.filter((login) => extraUsageOf(login) !== null).length;
  const got = deliveries(v), act = may(view), packages = v.packages === null || v.packages?.unreadable ? null : list(v.packages?.packages).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "runs", title: "What arrived", small: got === null ? "not read whole" : got.hosts === 0 ? "no receiver runs" : `${got.taken} taken, ${got.refused} refused in 24 hours`, href: "#p-wcc-forges" },
    { icon: "box", title: act ? "Import from the host's pi" : "Packages of the host's pi", small: packages === null ? "not read" : packages === 0 ? "models, skills, packages" : plural(packages, "package"), href: "#p-wcc-import" },
    view.role === "operator" ? { icon: "layers", title: "For every job on a machine", small: `persona, skills, models${settingHosts(view).length > 1 ? `, on ${connectionsHost(view)}` : ""}`, href: "#p-wcc-global" } : null,
    { icon: act ? "rerun" : "shield", title: act ? "Reload the proxy rules" : "What jobs may reach", small: v.egress?.on === false ? "off" : v.egress?.on === true ? "each machine's proxy" : view.role === "agent" ? "not in an agent's read" : v.egress?.problem ? "its setting is not valid" : "whether it is on could not be read", href: "#p-wcc-egress" },
    sells.length > 0 ? { icon: "spend", title: "Paid extra usage", small: extra === 0 ? (m.partial ? "not every login could be read" : "off") : `on for ${extra} of ${plural(m.logins.length, "login")}${m.partial ? " that were read" : ""}`, href: `${hrefOf("connections-subscriptions")}#p-wlgc-all` } : null,
    { icon: "info", title: "How each provider signs in", href: `${hrefOf("connections-subscriptions")}#wlgc-how` },
  ]) });
}
