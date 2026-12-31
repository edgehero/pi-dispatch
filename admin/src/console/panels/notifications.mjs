/**
 * Settings > Notifications (issues #1326 and #1792, the WorkNotificationsCalm card): does a person hear of what fails and what waits, machine by
 * machine; how that travels; and the last times a script ran. Each machine has two scripts of its own, one for a job that fails and one for what
 * waits for a person, and one file may be both.
 *
 * AN EXIT IS NOT A MESSAGE. What is kept is how a script ended, so the page says that it ran and how it ended, and never that somebody was reached.
 */
import { hookRunsView } from "@edgehero/pi-dispatch/hook-runs";
import { faultId } from "../../faults-view.mjs";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostSettingForm, noMachineText, settingHosts, timeHtml, triggerNameAt } from "./common.mjs";
import { GRANTS_REFUSED, GRANTS_UNREAD } from "./connections.mjs";
import { acts, list, note } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT, says } from "./machine-parts.mjs";
import { SCRIPT_KEYS, SETTINGS_WORDS, hookResult, ownHost, scriptOn, shownHost } from "./settings.mjs";

/** The most rows of the last ones that show; the others are one press away. */
export const NOTIFY_SHOWN = 4;
const may = (view) => canAct(view) && !deploymentUnread(view);
const KINDS = Object.keys(SCRIPT_KEYS);
/** What each script is for, as a line says it. */
const FOR = Object.freeze({ failure: "a job that fails", needs: "what waits for you" });
const SWITCHED = Object.freeze({ failure: "a job that fails", needs: "what waits for you", machine: "a machine that goes away", late: "a task that takes longer than usual", done: "a task you asked about" });

/** What the script for a person was run for, in words (issue #1326). A word of a later release is said as something. */
const NEEDED = Object.freeze({ question: "a question", approval: "an approval", "resident-question": "a question of an always-on automation", todo: "a step for a person", fault: "a fault", main: "main stays broken", "sign-in": "a sign-in of a subscription", late: "a task that takes longer than usual", done: "a task you asked to hear of is done" });
const cap = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const aboutWords = (run) => (run.kind === "failure" ? `${run.outcome === "policy" ? "a refused job" : "a failed job"}${run.reason ? `, for ${run.reason}` : ""}` : `${run.event === "approval" && run.cue === "change" ? "a change to a protected file" : NEEDED[run.event] ?? "something that waits"}${run.priority === null ? "" : `, ${run.priority}`}`);
/** Where what it was about has a page: a job, a fault, an always-on automation by its name or the sign-ins. */
function hrefOfRun(run) {
  if (run.jobId === null || run.event === "main") return null;
  if (run.event === "fault") return faultId(run.jobId) === null ? null : hrefOf("fault", { id: run.jobId });
  return run.event === "resident-question" ? hrefOf("resident", { name: run.jobId }) : run.event === "sign-in" ? hrefOf("connections-sign-in") : hrefOf("run", { id: run.jobId });
}
/** How a run of it ended, as the end of "the script …". */
const endedWords = (run) => { const { ok, words } = hookResult(run); return ok ? "ended well" : words.startsWith("exit ") ? `ended with error ${words.slice(5)}` : words === "its exit is not known" ? "ended, and how is not known" : words; };

/** Every machine with a script or a run, each `{ name, own, scripts, runs, unread }`: `runs` of both kinds, the newest first. */
function machinesOf(view) {
  const v = view.data?.connections ?? null;
  const histories = { failure: hookRunsView(v?.notify?.history), needs: hookRunsView(v?.notify?.needsHistory, { kind: "needs" }) };
  const names = [...new Set([...settingHosts(view), ...KINDS.flatMap((kind) => histories[kind].hosts.map((h) => h.name))])];
  const rows = names.map((name) => {
    const by = Object.fromEntries(KINDS.map((kind) => [kind, histories[kind].hosts.find((h) => h.name === name)]));
    const runs = KINDS.flatMap((kind) => (by[kind]?.runs ?? []).map((run) => ({ ...run, kind, host: name }))).sort((a, b) => b.at - a.at);
    const ran = (kind) => (by[kind]?.runs ?? []).length > 0;
    // One that nobody could read and that ran has a script all the same.
    const scripts = Object.fromEntries(KINDS.map((kind) => { const said = scriptOn(view, name, SCRIPT_KEYS[kind]); return [kind, said.state === "unknown" && ran(kind) ? { state: "set", path: null } : said]; }));
    return { name, scripts, runs, unread: KINDS.some((kind) => by[kind]?.unreadable || (by[kind] === undefined && histories[kind].partial)) };
  });
  return { rows, partial: KINDS.some((kind) => histories[kind].partial) };
}
/** Whether a machine's worker is from before the switches, and so runs its scripts whatever they say (issue #1717). */
const deafOf = (view, name) => list(view.data?.snapshot?.hostBudgets).some((h) => h?.name === name && h.notifySwitch !== true);
const fileOf = (path) => (typeof path === "string" ? path.split(/\s/)[0].split("/").at(-1) : null);

const changeHref = (view, name, kind) => `${hrefOf("settings-notifications", { ...(name === ownHost(view) ? {} : { host: name }), change: SCRIPT_KEYS[kind] })}#p-wntf-pick`;
const saidHref = (name) => `${hrefOf("settings-notifications", { said: name })}#p-wntf-said`;
const press = (label, name, href, kind = ["sm"], icon = null) => ui.btn({ kind, icon, label: html`${label}<span class="sr"> on ${name}</span>`, href });

/** The lines of one machine: one where its two scripts are one file or only one is there, else one for each. `bad` says that the newest run did not end well. */
function linesOf(view, { name, scripts, runs, unread }) {
  const href = hrefOf("host", { name }), act = may(view), older = deafOf(view, name) ? ", an older release that does not listen to the switches" : "";
  const set = KINDS.filter((kind) => scripts[kind].state === "set"), unknown = KINDS.filter((kind) => scripts[kind].state === "unknown");
  const silent = KINDS.every((kind) => view.data?.notifySwitch?.[kind]) && !deafOf(view, name);
  const line = (kinds, title) => {
    // Beside its other script, one speaks of its own runs. One alone speaks of all that ran there: what a script that is gone now missed was missed all the same.
    const mine = kinds.length === 1 && title !== name ? runs.filter((run) => run.kind === kinds[0]) : runs;
    const newest = mine[0] ?? null, ranLast = (kinds.length === 1 ? mine.find((run) => run.kind === kinds[0]) : mine[0]) ?? null;
    // Where two scripts may be two files, one that ended well says nothing of the other.
    const same = (kinds.length === 1 && title !== name) || (scripts.failure.path !== null && scripts.failure.path === scripts.needs.path);
    const bad = (same ? [newest] : KINDS.map((kind) => mine.find((run) => run.kind === kind) ?? null)).find((run) => run !== null && !hookResult(run).ok) ?? null;
    if (bad !== null) return { bad: true, mark: ui.mark("fix"), title, href, small: html`its last script ${endedWords(bad)} at ${clockHtml(bad.at, view.now)}, so nobody may know what ${bad.kind === "failure" ? "failed" : "waits"} there${older}`, button: press("See how it ended", name, saidHref(name), ["sm"], "eye") };
    const script = fileOf(scripts[kinds[0]].path) ?? "its script";
    const last = view.role === "agent" && ranLast === null ? "what it ran is not in an agent's read" : ranLast === null ? (unread ? "what it ran could not be read" : `${script} ran for nothing in 7 days`) : html`${script} ran last at ${clockHtml(ranLast.at, view.now)}, and ended well${unread ? ". More of its runs could not be read" : ""}`;
    const only = kinds.length === 1 && set.length === 1 && unknown.length === 0 ? `, only for ${FOR[kinds[0]]}` : kinds.length === 1 && unknown.length > 0 ? `. Whether it has one for ${FOR[unknown[0]]} is ${view.role === "agent" ? LEFT_OUT_TEXT : "not known"}` : "";
    return { bad: false, mark: ranLast === null || silent ? "info" : ui.wellMark(), title, href, small: html`${last}${only}${older}`, button: act ? press("Change", name, changeHref(view, name, kinds[0]), ["sm", "ghost"]) : null };
  };
  if (set.length === 0 && unknown.length > 0) return [{ bad: false, mark: "info", title: name, href, small: `whether it has a script is ${view.role === "agent" ? LEFT_OUT_TEXT : name === ownHost(view) ? "not known" : "not read"}`, button: press("Open", name, hrefOf("host", { name }), ["sm", "ghost"]) }];
  if (set.length === 0) return [{ bad: false, none: true, mark: "bell", title: name, href, small: `has no script, so it tells nobody${older}`, button: act ? press("Choose a script", name, changeHref(view, name, "needs"), ["sm"], "terminal") : null }];
  const apart = set.length === 2 && scripts.failure.path !== null && scripts.needs.path !== null && scripts.failure.path !== scripts.needs.path;
  return apart ? set.map((kind) => line([kind], `${name}, ${FOR[kind]}`)) : [line(set, name)];
}

/** `p-wntf-work`: whether a person hears of it, a line for each machine, the ones that went wrong first. */
export function notifyWork(view) {
  const title = "Does it work?";
  if ((view.data?.connections ?? null) === null) return wfCard({ title, body: says("attention", ui.mark("fix"), "What the machines have set and how their scripts ended could not be read. Reload to try again.") });
  const off = Object.keys(SWITCHED).filter((kind) => view.data?.notifySwitch?.[kind]);
  const switched = off.length === 0 ? null : { mark: ui.mark("fix"), title: "Switched off for every machine", small: off.map((kind) => SWITCHED[kind]).join(" and "), button: ui.btn({ kind: ["sm"], label: "Turn it on", icon: "bell", href: `${hrefOf("config")}#p-wsec-tell` }) };
  const { rows, partial } = machinesOf(view);
  const lines = rows.flatMap((row) => linesOf(view, row));
  const nobody = lines.length > 0 && lines.every((l) => l.none === true);
  const rank = (l) => (l.bad ? 0 : l.none ? 1 : 2);
  const shown = [switched, ...(nobody && lines.length > 1 ? [{ mark: "bell", title: "Nobody is told", small: "no machine has a script yet" }] : []), ...lines.sort((a, b) => rank(a) - rank(b))];
  return wfCard({ title, body: html`${ui.lineList(shown, { say: true }) ?? note(noMachineText(view))}${partial && view.role !== "agent" ? note("Some machines' runs could not be read, so a machine may be missing here.") : null}` });
}

/** `p-wntf-how`: the way from what happens to a person. */
export const notifyHow = () => wfCard({ title: "How it reaches you", help: SETTINGS_WORDS.hook, body: ui.stepRow([
  { state: "bell", title: "Something happens", small: "a job fails, or pi needs you" },
  { state: "terminal", title: "Your script runs", small: "on its machine" },
  { state: "comment", title: "You get it", small: "where your script sends it" },
]) });

const GUIDE = "docs/notifications.md";
/** `p-wntf-start`: the scripts the guide has, for somebody who may choose one. */
export function notifyStart(view) {
  if (!may(view)) return html``;
  const start = [["ntfy", "pi_on_failure-one-command-wired-by-you"], ["Slack", "pi_on_failure-one-command-wired-by-you"], ["Pushover", "pushover"]];
  return wfCard({ title: "A script to start from", sub: "copy it, and fill in your key", body: acts(start.map(([label, at]) => ui.outLink({ href: `${docsHref(GUIDE)}#${at}`, label, btn: "sm" }))) });
}

/** `p-wntf-forge`: the other way a person hears of a run: what pi writes on the forge, which is always on. */
export const notifyForge = () => wfCard({ title: "On a forge it needs no script", body: ui.lineList([{ mark: ui.wellMark("Always on"), title: "pi comments when it needs you", small: "on the task, and when a paid run fails" }], { say: true }) });

const runLine = (view, run, { host = true } = {}) => ({ mark: hookResult(run).ok ? ui.wellMark("Ended well") : ui.mark("fix"), title: cap(aboutWords(run)), small: `${run.jobId === null ? "" : `${run.jobId}: `}the script ${endedWords(run)}`, href: hrefOfRun(run), end: html`<small>${host ? html`${run.host} ` : null}${timeHtml(run.at, view.now)}</small>` });
const everyRun = (view) => machinesOf(view).rows.flatMap((row) => row.runs).sort((a, b) => b.at - a.at);

/** `p-wntf-last`: the last times any script ran. */
export function notifyLast(view) {
  if ((view.data?.connections ?? null) === null || view.role === "agent") return html``;
  const all = everyRun(view), { partial } = machinesOf(view);
  if (all.length === 0) return wfCard({ title: "The last ones", sub: "7 days", body: note(partial ? "What ran could not be read." : "No script ran in 7 days.") });
  return wfCard({ title: "The last ones", sub: "7 days", body: html`${ui.lineList(all.slice(0, NOTIFY_SHOWN).map((run) => runLine(view, run)), { say: true })}${all.length > NOTIFY_SHOWN ? html`<a class="cl-more" href="#p-wntf-all">${all.length - NOTIFY_SHOWN} more</a>` : null}` });
}
/** `p-wntf-all`: each run that is kept. */
export function notifyAll(view) {
  const all = view.role === "agent" ? [] : everyRun(view);
  return all.length <= NOTIFY_SHOWN ? html`` : wfCard({ title: "Every one of 7 days", sub: String(all.length), body: ui.lineList(all.map((run) => runLine(view, run)), { say: true }) });
}

/** The automations that keep one comment up to date, or why that is not known. */
function keptOf(view) {
  const n = view.data?.connections?.notify ?? null;
  return n === null ? { unread: GRANTS_UNREAD } : n.triggersUnread === true ? { unread: n.triggersRefused === true ? GRANTS_REFUSED : GRANTS_UNREAD } : { at: list(n.triggers) };
}
/** `p-wntf-rest`: the ways on, each with how it stands. */
export function notifyRest(view) {
  const now = view.data?.notifySwitch ?? null, kinds = Object.keys(SWITCHED), kept = keptOf(view);
  const on = now === null || kinds.some((kind) => now[kind] === undefined) ? null : kinds.filter((kind) => !now[kind]).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "bell", title: "When it tells you", small: on === null ? "in Settings" : `${on} of ${kinds.length} on, in Settings`, href: `${hrefOf("config")}#p-wsec-tell` },
    { icon: "comment", title: "One comment that is kept up to date", small: kept.unread ? `for which automations is ${kept.unread}` : kept.at.length === 0 ? "no automation keeps one" : `on for ${kept.at.length} ${kept.at.length === 1 ? "automation" : "automations"}`, href: kept.unread || kept.at.length === 0 ? hrefOf("automation") : "#p-wntf-kept" },
  ]) });
}
/** `p-wntf-kept`: those automations by name. */
export function notifyKept(view) {
  const at = keptOf(view).at ?? [];
  return at.length === 0 ? html`` : wfCard({ title: "One comment that is kept up to date", body: ui.lineList(at.map((i) => ({ mark: "bolt", title: triggerNameAt(view, i, `automation ${i + 1}`), href: hrefOf("trigger", { index: i }) }))) });
}

const close = (label) => html`<a class="btn btn--sm btn--ghost" href="${hrefOf("settings-notifications")}">${label}</a>`;
/** `p-wntf-pick`: one script of one machine, as its address asks. */
export function notifyPick(view) {
  if (!may(view) || view.query?.change === undefined) return html``;
  const host = shownHost(view), kind = KINDS.find((one) => SCRIPT_KEYS[one] === view.query.change);
  if (kind === undefined || host === null) return wfCard({ title: "Choose a script", end: close("Close"), body: note("There is no script by that name.") });
  const own = host === ownHost(view), key = SCRIPT_KEYS[kind];
  const { state, path } = scriptOn(view, host, key), other = scriptOn(view, host, SCRIPT_KEYS[KINDS.find((one) => one !== kind)]).path;
  const isSet = path !== null || state === "set";
  return wfCard({
    title: isSet ? `Change the script on ${host}` : `Choose a script for ${host}`, end: close("Cancel"),
    body: html`<p class="pg-say">What should ${host} run?</p>${ui.seg(KINDS.map((one) => ({ label: one === "failure" ? "A job fails" : "It waits for you", href: changeHref(view, host, one), on: one === kind })), { label: "What it is for" })}${hostSettingForm(view, { id: "wntf", key, host, value: path ?? (isSet ? null : other), label: `The script on ${host}`, button: "See what changes" })}${note(`One script can be both. It runs as the worker's own account, outside every sandbox${own ? "" : `, and only from a folder that PI_SCRIPT_ROOTS names on ${host}`}.`)}${isSet ? acts([ui.actForm({ action: "host-env-unset", hidden: [["host", host], ["key", key], ["restart", "drained"]], label: "Tell nobody", kind: ["sm", "ghost"] })]) : null}`,
  });
}

/** `p-wntf-said`: how the scripts of the machine its address names ended, the ones that went wrong first. */
export function notifySaid(view) {
  const name = view.query?.said;
  if (name === undefined || view.role === "agent") return html``;
  const row = machinesOf(view).rows.find((r) => r.name === name) ?? null, runs = row?.runs ?? [];
  const bad = runs.find((run) => !hookResult(run).ok) ?? null;
  if (bad === null) return wfCard({ title: `How it ended on ${name}`, end: close("Close"), body: runs.length === 0 ? note(row?.unread ? "What it ran could not be read." : "No script ran there in 7 days.") : ui.lineList(runs.map((run) => runLine(view, run, { host: false })), { say: true }) });
  const path = row.scripts[bad.kind].path, file = fileOf(path), href = hrefOfRun(bad);
  return wfCard({
    title: `How it ended on ${name}`, end: close("Close"),
    body: html`<p class="pg-say">${file ?? "The script"} ${endedWords(bad)}</p>${note(html`For ${aboutWords(bad)}, ${timeHtml(bad.at, view.now)}. What it wrote is not kept.`)}${path === null ? null : html`<p class="wf-sys__l"><span class="code">${path}</span></p>`}${acts([href === null ? null : ui.btn({ kind: ["sm"], icon: "chev-r", label: "Open what it was about", href }), may(view) ? press("Change the script", name, changeHref(view, name, bad.kind)) : null])}${runs.length < 2 ? null : ui.lineList(runs.filter((run) => run !== bad).map((run) => runLine(view, run, { host: false })), { say: true })}`,
  });
}

export const NOTIFY_PANELS = [["p-wntf-work", notifyWork], ["p-wntf-pick", notifyPick], ["p-wntf-said", notifySaid], ["p-wntf-how", notifyHow], ["p-wntf-start", notifyStart], ["p-wntf-forge", notifyForge], ["p-wntf-last", notifyLast], ["p-wntf-rest", notifyRest], ["p-wntf-all", notifyAll], ["p-wntf-kept", notifyKept]];
export const NOTIFY_LAYOUT = [{ cls: "calm", slotAfter: true, items: ["p-wntf-work", "p-wntf-pick", "p-wntf-said", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wntf-how"] }, { cls: "nt-l", items: ["p-wntf-start", "p-wntf-forge"] }] }, "p-wntf-last", "p-wntf-rest", { cls: "rg-part", items: ["p-wntf-all", "p-wntf-kept"] }] }];
