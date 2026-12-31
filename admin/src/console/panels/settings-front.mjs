/**
 * Settings (issue #1717, the WorkSettingsCalm card): is everything connected, and does it tell me when it should? Each connection is a line
 * with whether it works, then what keeps the deployment safe, the switches a person turns most, and the tools pi can use. Every form stands
 * behind its line, on the page it is about.
 *
 * WHAT IS WRONG IS RED AND SAYS WHAT, and the card it is on goes first (`settingsLayoutOf`). What was not read says so: it is never a dash, and
 * never drawn as fine. A viewer reads which connections work and the last backup: no name of a key, no path and no address. Who may sign in
 * and the audit log are an operator's, as their pages are.
 *
 * TWO KINDS OF SWITCH. Those of "When it tells you" are the whole deployment's (`notify-actions.mjs`); the ones of "How it works for you"
 * are this console's own machine's `.env`, so each is previewed and its worker restarts once its jobs are done.
 */
import { FAULT_RUNS_DEFAULT } from "@edgehero/pi-dispatch/fault-judge";
import { hookRunsView } from "@edgehero/pi-dispatch/hook-runs";
import { providerHelp } from "../../provider-help.mjs";
import { providerInventoryView } from "../../provider-inventory.mjs";
import { isAuditRow } from "../audit-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import { integrationCatalogue } from "../integration-actions.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, hostAskBlocked, hostsAsLastRead, hostsUnread, plural, registryReadInPart, restartNeededOf, settingHosts, timeHtml, clockHtml } from "./common.mjs";
import { filesOnlyText } from "./config-ui.mjs";
import { deliveries, foldersOf } from "./connections-edit.mjs";
import { forgeLines, folderWords } from "./connections-front.mjs";
import { filesRead, list, moreLink, note } from "./fleet-parts.mjs";
import { integrationStands, integrationState } from "./integrations.mjs";
import { loginsOf, signInWanted, stateOf } from "./logins.mjs";
import { says } from "./machine-parts.mjs";
import { signInHref } from "./sign-in-lines.mjs";
import { generalSettings, hookResult, knownSettings, ownHost, scriptOn, settingNow, settingWords, SCRIPT_KEYS } from "./settings.mjs";

const DAY_MS = 86_400_000;
const may = (view) => canAct(view) && !deploymentUnread(view);
const link = (href, label) => html`<a class="link" href="${href}">${label}</a>`;
const works = (words) => html`<small class="stv--ok">${words}</small>`;
const wrong = (words) => html`<small class="stv--bad">${words}</small>`;
/** Whether the page is the answer to a search: then it draws what was found and nothing else. */
export const settingsAsked = (view) => typeof view?.query?.q === "string" && view.query.q !== "";

// ---- what is connected -------------------------------------------------------------------------------------------------------------

const AT = (anchor) => `${hrefOf("connections")}#${anchor}`;
const providerName = (id) => { const help = providerHelp(id); return help.label === "Custom provider" ? id : help.label; };
/** Each connection, as a line of `ui.lineList` and `bad` where a person should look. */
function connections(view) {
  const v = view.data?.connections ?? null;
  if (v === null) return null;
  const forges = forgeLines(view).map(({ bad, small, works: does, ...row }) => ({ ...row, bad, small: bad ? null : small, href: AT("p-wcc-forges"), end: bad ? wrong(small) : does ? works("works") : null }));
  const folders = foldersOf(view);
  const m = loginsOf(view), out = m.logins.filter((login) => signInWanted(m, login)), other = m.logins.filter((login) => login.state !== "connected" && !out.includes(login)), providers = new Set(m.logins.map((login) => login.provider)).size;
  const unreadLogins = m.auth?.state !== "ready", ended = out.every((login) => ["disconnected", "reauth-required"].includes(login.state));
  // A login whose machine is off, or that nobody could read, is not signed out: signing in would not help it.
  const said = [out.length === 0 ? null : ended ? `${out.length} signed out` : `${out.length} ${out.length === 1 ? "needs" : "need"} a sign-in`, other.length === 0 ? null : other.length === 1 && out.length === 0 ? stateOf(m, other[0])[1].replace(/^./, (c) => c.toLowerCase()) : `${other.length} ${other.length === 1 ? "needs" : "need"} a look`].filter(Boolean);
  const wrongLogins = said.length > 0 || unreadLogins;
  const logins = {
    mark: wrongLogins ? ui.mark("fix") : "plug", title: "Subscriptions", href: hrefOf("connections-subscriptions"), bad: wrongLogins,
    small: unreadLogins ? "which there are could not be read" : m.logins.length === 0 ? (m.partial ? "not every machine's logins could be read" : "no login yet") : `${plural(m.logins.length, "login")} of ${plural(providers, "provider")}${m.partial ? ", and not all could be read" : ""}`,
    end: said.length > 0 ? wrong(said.join(", ")) : unreadLogins || m.partial || m.logins.length === 0 ? null : works("work"),
    button: out.length > 0 && may(view) ? html`<a class="btn btn--sm" href="${out.length === 1 ? signInHref(out[0]) : hrefOf("connections-sign-in")}">Sign in<span class="sr"> to the login that needs it</span></a>` : null,
  };
  const inventory = providerInventoryView(v.providerKeys), ready = inventory.state === "ready";
  const set = ready ? inventory.rows.filter((r) => r.status === "configured") : [], missing = ready ? inventory.rows.filter((r) => r.status === "missing" && r.usage.length > 0) : [];
  // An agent's copy leaves out what each provider is for, so whether a key is missing is not known there.
  const kept = view.role === "agent" && ready && inventory.rows.some((r) => r.status === "missing");
  // Which providers they are of is an operator's to read here: a viewer reads how many work.
  const names = set.map((r) => providerName(r.provider));
  const keys = {
    mark: !ready || missing.length > 0 ? ui.mark("fix") : "key", title: "Model keys", href: view.role === "agent" ? hrefOf("connections") : AT("p-wcc-keys"), bad: !ready || missing.length > 0,
    small: !ready ? "which are set could not be read" : kept ? `${set.length === 0 ? "none is set" : plural(set.length, "provider")}; whether one is missing is not in an agent's read` : set.length === 0 ? "none is set" : view.role !== "operator" ? plural(set.length, "provider") : names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : listed(names),
    end: missing.length > 0 ? wrong(`${missing.length} missing`) : ready && set.length > 0 && !kept ? works("work") : null,
  };
  const got = deliveries(v), all = got === null ? 0 : got.taken + got.refused;
  const hooks = {
    mark: got === null ? ui.mark("fix") : "bolt", title: "Webhooks", href: AT("p-wcc-forges"), bad: got === null,
    small: got === null ? "what arrived could not be read whole" : got.hosts === 0 ? "no receiver runs" : all === 0 ? "none came in today" : `${got.taken} of ${all} came in today`,
    end: got !== null && all > 0 && got.refused === 0 ? works("works") : null,
  };
  return [...forges, { mark: "folder", title: "Folders", href: AT("p-wcc-folders"), small: folderWords(view, folders), bad: false }, logins, keys, hooks];
}

/** That the machines were not read, or not all of them, and what that leaves unsaid on a card; null where they were. */
function machinesSaid(view, rest) {
  const s = view.data?.snapshot ?? null;
  if (s === null || !s.queue?.fleetDegraded) return null;
  return says("attention", ui.mark("fix"), `${registryReadInPart(s) ? "Some machines could not be read" : hostsAsLastRead(s) ? "The machines are as they were last read" : "The machines could not be read"}, so ${rest}.`);
}

/** `p-wsec-con`: every connection on a line with whether it works. */
export function settingsConnected(view) {
  if (settingsAsked(view)) return html``;
  const rows = connections(view), end = may(view) ? ui.btn({ kind: "sm", icon: "plus", label: "Connect", href: hrefOf("connections") }) : link(hrefOf("connections"), "Every connection");
  const files = deploymentUnread(view) ? says("attention", ui.mark("fix"), filesOnlyText(view)) : machinesSaid(view, "one may be missing here");
  if (rows === null) return wfCard({ title: "Connected", end, body: html`${files}${says("attention", ui.mark("fix"), "What is connected could not be read. Reload to try again.")}` });
  return wfCard({ title: "Connected", end, body: html`${files}${ui.lineList(rows, { say: true })}` });
}

// ---- what keeps it safe --------------------------------------------------------------------------------------------------------------

const ENDED_BADLY = Object.freeze(["failed", "refused", "unknown"]);
/** The newest backup of any machine, and whether the last one that was asked for went wrong. */
function backupLine(view) {
  const published = view.data?.updates?.backups ?? null, row = { mark: "box", title: "Backup", href: hrefOf("settings-backup"), bad: false };
  if (published === null) return { ...row, mark: ui.mark("fix"), bad: true, small: "which there are could not be read" };
  const hosts = Object.entries(published).filter(([, rec]) => rec !== null && typeof rec === "object");
  const all = hosts.flatMap(([host, rec]) => list(rec.backups).map((b) => ({ ...b, host }))).filter((b) => Number.isFinite(b.at)).sort((a, b) => b.at - a.at);
  // A backup that went wrong after the newest one there is: what is there is older than somebody thinks.
  const failed = hosts.filter(([, rec]) => rec.last && ENDED_BADLY.includes(rec.last.state) && Number.isFinite(rec.last.at) && rec.last.at > (all[0]?.at ?? 0));
  const end = failed.length > 0 ? wrong(`${failed[0][1].last.op === "restore" ? "the restore" : "the last"} on ${failed[0][0]} did not end well`) : null;
  if (all.length === 0) return { ...row, mark: ui.mark("fix"), bad: true, small: hostsUnread(view.data?.snapshot ?? null) || view.data.snapshot.queue?.registryReadInPart === true ? "none that is known; not every machine could be read" : hosts.length === 0 ? "no machine says which it has" : list(view.data?.snapshot?.hostBudgets).some((h) => typeof h?.name === "string" && !hosts.some(([host]) => host === h.name)) ? "none that is known; not every machine says which it has" : "none yet", end };
  const [b] = all;
  return { ...row, ...(failed.length > 0 ? { mark: ui.mark("fix"), bad: true } : {}), small: html`${timeHtml(b.at, view.now ?? view.data?.now)}${Number.isFinite(b.entries) ? `, ${plural(b.entries, "entry", "entries")}` : ""}${hosts.length > 1 ? `, on ${b.host}` : ""}`, end };
}
const ROLES = Object.freeze(["operator", "viewer", "agent"]);
function peopleLine(view) {
  const read = view.data?.people ?? null, row = { mark: "logout", title: "Who may sign in", href: hrefOf("devices"), bad: false };
  if (read === null || typeof read.problem === "string" || !Array.isArray(read.people)) return { ...row, mark: ui.mark("fix"), bad: true, small: "could not be read" };
  const counts = ROLES.map((role) => [role, read.people.filter((p) => p.role === role).length]).filter(([, n]) => n > 0), other = read.people.filter((p) => !ROLES.includes(p.role)).length;
  return { ...row, small: read.people.length === 0 ? "nobody yet" : [...counts.map(([role, n]) => plural(n, role)), ...(other > 0 ? [`${other} of another role`] : [])].join(", ") };
}
function secretsLine(view) {
  const s = view.data?.secrets ?? null, row = { mark: "key", title: "Secrets", href: hrefOf("secrets"), bad: false };
  if (s === null || s.filesKnown !== true) return { ...row, mark: ui.mark("fix"), bad: true, small: "could not be read" };
  const profiles = list(s.profiles).length, bundles = list(s.bundles).length, problems = list(s.problems).length, part = s.settingsKnown === false || s.triggersKnown === false;
  const said = [profiles > 0 ? plural(profiles, "profile") : null, bundles > 0 ? plural(bundles, "bundle") : null].filter(Boolean).join(", ");
  return { ...row, ...(problems > 0 ? { mark: ui.mark("fix"), bad: true } : {}), small: part ? "not read whole" : said === "" ? "none is declared" : said, end: problems > 0 ? wrong(plural(problems, "problem")) : null };
}
function auditLine(view) {
  const a = view.data?.audit ?? null, row = { mark: "runs", title: "Audit log", href: hrefOf("audit"), bad: false }, chain = a?.chain ?? null;
  if (a === null || chain === null || chain.state === "unreadable") return { ...row, mark: ui.mark("fix"), bad: true, small: "could not be checked" };
  const now = view.now ?? view.data?.now, rows = list(a.rows).filter((r) => isAuditRow(r.entry));
  const recent = rows.filter((r) => Date.parse(r.entry.at) >= now - 7 * DAY_MS).length;
  // One page of rows is read: where the whole page is of this week and there is more, it is at least that many.
  const whole = rows.length > recent || (a.next === null && !a.stopped);
  if (a.unreadable) return { ...row, mark: ui.mark("fix"), bad: true, small: "what changed could not be read", end: chain.state === "broken" ? wrong("a row is damaged") : null };
  const small = !whole && recent === 0 ? "not all of this week could be looked through" : `${!whole ? `${recent} or more changes` : recent === 0 ? "no change" : plural(recent, "change")} this week`;
  if (chain.state === "broken") return { ...row, mark: ui.mark("fix"), bad: true, small, end: wrong("a row is damaged") };
  return { ...row, small, end: chain.through === null ? null : works("chain holds") };
}
/** Who may sign in is an operator's to read. The page has a viewer's own browsers too, so a viewer gets a line that says that. */
const ownBrowsersLine = () => ({ mark: "logout", title: "Access", href: hrefOf("devices"), bad: false, small: "your browsers that stay signed in" });
const safeLines = (view) => [backupLine(view), view.role === "operator" ? peopleLine(view) : ownBrowsersLine(), secretsLine(view), view.role === "operator" ? auditLine(view) : null].filter(Boolean);

/** `p-wsec-safe`: the last backup, who may sign in, the secrets and the audit log. */
export function settingsSafe(view) {
  if (settingsAsked(view) || view.role === "agent") return html``;
  const acts = may(view) ? html`<div class="tk__acts">${ui.btn({ kind: "sm", icon: "box", label: "Back up now", href: hrefOf("settings-backup") })}${ui.btn({ kind: ["sm", "ghost"], icon: "rerun", label: "Restore", href: hrefOf("settings-backup") })}</div>` : null;
  return wfCard({ title: "Kept safe", body: html`${ui.lineList(safeLines(view), { say: true })}${acts}` });
}

/** The page's columns: what is wrong goes to the top of the left one, where Connected stands otherwise. */
export function settingsLayoutOf(view) {
  // With no view it is the page's usual order, which is what the table of layouts holds.
  if (view !== null && settingsAsked(view)) return [{ cls: "calm", items: ["p-wsec-find", "p-wsec-con", "p-wsec-safe", "p-wsec-tell", "p-wsec-gen", "p-wsec-tools", "p-wsec-rest", "p-wse-general"] }];
  const connected = view === null || (connections(view) ?? [{ bad: true }]).some((row) => row.bad), safe = view !== null && view.role !== "agent" && safeLines(view).some((row) => row.bad);
  const left = safe && !connected ? ["p-wsec-safe", "p-wsec-con"] : ["p-wsec-con", "p-wsec-safe"];
  return [{ cls: "calm", items: ["p-wsec-find", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: left }, { cls: "nt-l", items: ["p-wsec-tell", "p-wsec-gen", "p-wsec-tools"] }] }, "p-wsec-rest", { cls: "rg-part", items: ["p-wse-general"] }] }];
}

// ---- when it tells you ---------------------------------------------------------------------------------------------------------------

const row = (title, words, control) => html`<li class="setr"><span><b>${title}</b><small>${words}</small></span>${control}</li>`;
const unknown = html`<small class="muted">not known</small>`;
const TOLD = Object.freeze({ needs: Object.freeze({ title: "When something needs you", words: "a question, an approval, a To do" }), failure: Object.freeze({ title: "When a job fails", words: "with its reason" }), machine: Object.freeze({ title: "When a machine with work goes away", words: "after 10 minutes, and once it is back" }), late: Object.freeze({ title: "When a task takes much longer than usual", words: "once, for each task" }), done: Object.freeze({ title: "When a task you asked about is done", words: "only after Tell me when it is done" }) });
/** The two that are a script of their own: the others are said by the script for what waits. */
const KINDS = Object.freeze(["needs", "failure"]);
const NAMED = 8;
/** The machines by name, since a person has to go to each; past a page's worth the rest are named on Notifications, a row each. */
const names = (hosts) => (hosts.length > NAMED ? `${hosts.slice(0, NAMED).join(", ")} and ${hosts.length - NAMED} more` : listed(hosts));
const each = (hosts, one, many) => (hosts.length === 1 ? one : many);

/** Which machines tell nobody, or do not hear the switches: a line each, none for a deployment where every machine does both. */
function whoTells(view) {
  const v = view.data?.connections ?? null;
  if (v === null) return [says("attention", ui.mark("fix"), "Which machines have a script could not be read.")];
  const runs = { failure: hookRunsView(v.notify?.history), needs: hookRunsView(v.notify?.needsHistory, { kind: "needs" }) };
  const ran = Object.fromEntries(KINDS.map((kind) => [kind, new Map(runs[kind].hosts.map((host) => [host.name, list(host.runs)]))]));
  const machines = settingHosts(view);
  // A machine whose settings nobody read has a script where one ran there; else it is not known.
  const has = (name, kind) => { const { state } = scriptOn(view, name, SCRIPT_KEYS[kind]); return state === "set" || (state === "unknown" && ran[kind].get(name)?.length > 0) ? true : state === "not set" ? false : null; };
  const of = (test) => machines.filter((name) => test(KINDS.map((kind) => has(name, kind))));
  const none = of(([a, b]) => a === false && b === false), unread = of((both) => both.some((x) => x === null));
  const half = KINDS.map((kind) => [kind, machines.filter((name) => has(name, kind) === false && !none.includes(name) && !unread.includes(name))]).filter(([, hosts]) => hosts.length > 0);
  const rows = list(view.data?.snapshot?.hostBudgets);
  const old = machines.filter((name) => !none.includes(name) && rows.some((h) => h?.name === name && h.notifySwitch !== true));
  const badly = [...new Set(KINDS.flatMap((kind) => [...ran[kind]].filter(([, list_]) => list_[0] && !hookResult(list_[0]).ok).map(([name]) => name)))];
  return [
    machinesSaid(view, "one that tells nobody may be missing here"),
    badly.length > 0 ? says("attention", ui.mark("fix"), `The last script on ${names(badly)} did not end well, so it may have reached nobody.`) : null,
    old.length > 0 ? says(null, ui.mark("fix"), `${names(old)} ${each(old, "runs", "run")} an older release and ${each(old, "does", "do")} not listen to these switches.`) : null,
    none.length > 0 ? note(`${names(none)} ${each(none, "has no script, so it tells", "have no script, so they tell")} nobody.`) : null,
    ...half.map(([kind, hosts]) => note(`${names(hosts)} ${each(hosts, "has", "have")} no script for ${kind === "needs" ? "when something needs you" : "when a job fails"}.`)),
    unread.length > 0 ? note(`Whether ${names(unread)} ${each(unread, "has", "have")} a script is not read.`) : null,
  ].filter(Boolean);
}

/** `p-wsec-tell`: the deployment's switches, and the machines that tell nobody whatever they say. */
export function settingsTell(view) {
  if (settingsAsked(view)) return html``;
  const title = "When it tells you", end = link(hrefOf("settings-notifications"), "Per machine");
  if (view.role === "agent") return wfCard({ title, body: note("What tells people is not in an agent's read. Ask a person.") });
  const now = view.data?.notifySwitch ?? null;
  const rows = Object.keys(TOLD).map((kind) => {
    const off = now === null ? undefined : now[kind], label = TOLD[kind].title;
    const words = off ? html`off since ${clockHtml(off.at, view.now ?? view.data?.now)}` : TOLD[kind].words;
    return row(label, words, off === undefined ? unknown : ui.switchHtml(may(view) ? { action: off ? "notify-on" : "notify-off", hidden: [["kind", kind]], on: !off, label } : { on: !off, label }));
  });
  return wfCard({ title, end, body: html`<ul class="setl">${rows}</ul>${note("Other finished work sends nothing.")}${whoTells(view)}` });
}

// ---- how it works for you ------------------------------------------------------------------------------------------------------------

/** What Updates found that is newer, in a few words. */
export function newerWords(view) {
  const u = view.data?.updates ?? null;
  if (u === null || u.state === "unknown") return "what is newer is not known";
  if (u.state === "not-looking") return "nobody looks for them";
  if (u.state === "stale") return "the last look is old";
  const packages = list(u.packages).filter((p) => ["newer", "canary-completed", "canary-failed", "partial"].includes(p.state)).length, moving = list(u.packages).filter((p) => ["adopting", "undoing"].includes(p.state)).length;
  // "The newest" is said of what was looked at and compared, each of them.
  const known = u.pi?.state === "current" || String(u.pi?.state ?? "").startsWith("checks-"), unsaid = !known || u.stagedUnreadable === true || !Array.isArray(u.packages) || u.packages.some((p) => !["newer", "canary-completed", "canary-failed", "partial", "adopting", "undoing", "current", "adopted"].includes(p.state)), pi = String(u.pi?.state ?? "").startsWith("checks-") && u.pi.newest ? `pi ${u.pi.newest} is out` : null;
  const said = [pi, packages > 0 ? `${plural(packages, "package")} can move` : null, moving > 0 ? `${plural(moving, "package")} on the way` : null].filter(Boolean);
  return said.length === 0 ? (unsaid ? "what is newer is not known" : "all is the newest") : [...said, ...(unsaid ? ["the rest is not known"] : [])].join(", ");
}

/** The switches of this console's own machine: `[key, title, words, whether it is on where nobody set it, the value that turns it on]`. */
const SWITCHES = Object.freeze([
  ["PI_LIVE_TRANSCRIPTS", "Live transcripts", () => "what pi writes while it works", true, "1"],
  ["PI_UPDATES_LOOK", "Look for updates daily", newerWords, false, "1"],
  ["PI_FAULT_RUNS", "Stop for one fault", (view, value) => (value === undefined ? "the same fault in a row" : `after ${value === null || value.startsWith("0") ? FAULT_RUNS_DEFAULT : value} in a row`), true, String(FAULT_RUNS_DEFAULT)],
]);

/** `p-wsec-gen`: the switches a person turns most, and how a time is written. */
export function settingsWorks(view) {
  if (settingsAsked(view)) return html``;
  const own = { ...view, query: {} }, known = knownSettings(own), host = ownHost(view), agent = view.role === "agent";
  const machine = list(view.data?.snapshot?.hostBudgets).find((h) => h?.name === host) ?? null;
  const open = may(view) && host !== null && hostAskBlocked(own, host) === null;
  const rows = agent ? [] : SWITCHES.map(([key, title, words, byDefault, turnOn]) => {
    const value = known.env === null || known.unread.includes(key) ? undefined : known.env[key] ?? null;
    if (value === undefined) return row(title, words(view, value), unknown);
    const on = value === null ? byDefault : !["0", "0 (off)"].includes(value);
    return row(title, words(view, value), ui.switchHtml(open ? { action: "host-env-set", hidden: [["host", host], ["key", key], ["value", on ? "0" : turnOn], ["restart", "drained"]], on, label: title } : { on, label: title }));
  });
  const waits = restartNeededOf(machine).length;
  const wait = waits === 0 || agent ? null : says("attention", ui.mark("fix"), html`${waits === 1 ? "One change waits" : `${waits} changes wait`} for a restart of ${host}.${view.role === "operator" ? html` ${link(`${hrefOf("host-settings", { name: host })}#p-whsc-run`, "Restart it")}` : null}`);
  const why = agent || host === null ? null : view.readOnly ? note("This console is read-only, so it changes none of them.") : open ? note(`${settingHosts(view).length > 1 ? `Of ${host} alone. ` : ""}A change waits until its jobs are done.`) : null;
  const times = html`<div class="st-t" data-times-choice hidden><span>Times</span><div class="seg" role="group" aria-label="Times"><button type="button" data-times="ago" aria-pressed="true">8m ago</button><button type="button" data-times="exact" aria-pressed="false">15:31</button></div></div>`;
  return wfCard({ title: "How it works for you", end: link("#p-wse-general", "All of them"), body: html`${wait}${rows.length === 0 ? null : html`<ul class="setl">${rows}</ul>`}${times}${why}` });
}

/** `p-wse-general`, behind "All of them": every switch of the machine, as its own card has them. */
export function settingsAll(view) {
  return settingsAsked(view) ? html`` : generalSettings(view);
}

// ---- the tools -----------------------------------------------------------------------------------------------------------------------

const TOOLS = 3;
/** `p-wsec-tools`: the known tools that are on, what else a job can use, and three more to add. */
export function settingsTools(view) {
  if (settingsAsked(view)) return html``;
  const title = "Tools pi can use", page = hrefOf("settings-integrations"), end = link(page, "All of them"), v = view.data?.connections ?? null;
  const at = (name) => `${hrefOf("settings-integrations", { add: name })}#p-witc-one`;
  const all = integrationCatalogue().map((doc) => ({ doc, state: integrationState(view, doc.name) }));
  const servers = view.role !== "agent" && v?.mcp && !v.mcp.unreadable ? list(v.mcp.servers).length : null, packages = view.role !== "agent" && v?.packages && !v.packages.unreadable ? list(v.packages.packages).length : null;
  const on = all.filter(({ state }) => state !== "none" && state !== null), off = all.filter(({ state }) => state === "none");
  const rows = [
    ...on.slice(0, TOOLS).map(({ doc }) => { const { mark, words } = integrationStands(view, doc.name); return { mark: mark ?? "eye", title: doc.label, small: words, end: mark === null ? works("on") : null, href: at(doc.name) }; }),
    { mark: view.role !== "agent" && (servers === null || packages === null) ? ui.mark("fix") : "layers", title: "MCP servers and pi packages", small: view.role === "agent" ? "not in an agent's read" : servers === null && packages === null ? "could not be read" : `${servers ?? "not known"} and ${packages ?? "not known"}`, href: hrefOf("connections-mcp") },
  ];
  const add = may(view) && off.length > 0 ? html`<div class="tk__acts">${off.slice(0, TOOLS).map(({ doc }) => ui.btn({ kind: "sm", icon: "plus", label: `Add ${doc.label}`, href: at(doc.name) }))}</div>` : null;
  return wfCard({ title, end, body: html`${ui.lineList(rows, { say: true })}${moreLink(on.length - TOOLS, page)}${add}` });
}

// ---- the rest ------------------------------------------------------------------------------------------------------------------------

/** `p-wsec-rest`: what is seldom needed, a line each with its value now. */
export function settingsMore(view) {
  if (settingsAsked(view)) return html``;
  const page = hrefOf("settings-defaults"), known = knownSettings({ ...view, query: {} }), s = filesRead(view), v = view.data?.connections ?? null;
  const now = (key) => { const got = settingNow(known, key); return got.value === undefined ? null : settingWords(key, got.value); };
  const turns = now("maxTurns"), caps = [["maxCostUsd", "a run"], ["dailyCostUsd", "a day"], ["weeklyCostUsd", "a week"], ["monthlyCostUsd", "a month"]].map(([key, each_]) => [now(key), each_]);
  // Each dollar limit that is set is named. That there is none is said only where every one was read and none is set.
  const dollars = caps.filter(([value]) => value !== null && value !== "not set").map((cap) => cap.join(" ")).join(", ") || (caps.some(([value]) => value === null) ? null : "no dollar limit");
  // A file that is not there holds none; one that does not load or could not be read holds nobody knows what.
  const broken = (file) => (file?.invalid || file?.newer ? "its file does not load" : file?.missing ? null : file === null || file === undefined || file.unreadable || file.unreachable ? "could not be read" : null);
  const counted = (file, rows, word) => broken(file) ?? (file.missing || !Array.isArray(rows) || rows.length === 0 ? "none" : plural(rows.length, word));
  const hosts = Array.isArray(v?.egress?.allowlist) ? v.egress.allowlist.length + (v.egress.more ?? 0) : null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "play", title: "Defaults for every job", small: broken(s?.settings) !== null ? broken(s?.settings) : turns === null ? "model, turns, limits" : `${turns === "No limit" ? "no turn limit" : `${turns} turns`}${dollars === null ? "" : `, ${dollars}`}`, href: page },
    { icon: "shield", title: "What jobs hold", small: "keys, tokens and logins", href: hrefOf("settings-credentials") },
    { icon: "rerun", title: "Updates", small: newerWords(view), href: hrefOf("updates") },
    { icon: "globe", title: "Reach per machine", small: v?.egress?.on === false ? "not held to a list" : hosts === null ? (view.role === "agent" ? "not in an agent's read" : "not read") : v.egress.on === true ? `${plural(hosts, "host")} for all` : v.egress.problem ? "its setting is not valid" : "whether jobs are held to the list could not be read", href: AT("p-wcc-egress") },
    { icon: "runs", title: "Webhook deliveries", small: "of the last 24 hours", href: AT("p-wcc-forges") },
    { icon: "spend", title: "Limits", small: counted(s?.scopedLimits, s?.scopedLimits?.limits, "limit"), href: `${page}#p-wdfc-xlim` },
  ]) });
}
