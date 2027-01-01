/**
 * A machine's Settings (issue #1715, the WorkHostSettingsCalm card), an operator's alone: how is it set, and is what runs on it well? What
 * runs on it leads, each service with its state and its button. Then every setting is a line with its value (`setting-lines.mjs`), bold where
 * it is set here, and a line opens its form on the page (`rg-part`), each with its own preview as before. Its disk's marks are changed on the
 * disk's own page (`hostDiskWhen`, `host-disk`).
 *
 * NOW BESIDE NEW. Each setting is one field with its own preview, and a change goes to the machine's own worker, which judges it again.
 * A `.env` change made here waits for one Restart, under What runs on it, so that four changes are not four restarts. What a machine does
 * not publish is said as that, with an empty field: a guess in the field would be sent as if the person had chosen it.
 * An older worker takes no request, and a read-only console sends none: every value, no button, and one line that says why.
 */
import { RELAY_STAYS } from "@edgehero/pi-dispatch/model-relay-record";
import { DISK_MARKS_SHIPPED, bytesWords, markWords } from "@edgehero/pi-dispatch/disk-doctor";
import { HOST_DESCRIPTION_MAX, HOST_PERSON_TEXT_MAX } from "@edgehero/pi-dispatch/host-labels";
import { loginReasonWords } from "@edgehero/pi-dispatch/login-words";
import { HOST_LOGIN_OPERATIONS, MACHINE_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { disksOf, markedDisk } from "../../machine-view.mjs";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { diskReasonWords, imageCalled } from "../disk-actions.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { machineReasonWords } from "../machine-actions.mjs";
import { settingReasonWords } from "../host-settings.mjs";
import { openerInstallFold } from "../sandbox-links.mjs";
import { VALKEY_FINISHED_WORDS } from "../valkey-words.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { doctorStale } from "../../doctor-view.mjs";
import { ageText, canAct, doctorAskedLine, hostDescriptionOf, plural, restartNeededOf, rowLastSeen, timeHtml, upgradeAskedLine, upgradeFold, upgradeOfferOf } from "./common.mjs";
import { labelsOf, machineProblems } from "./fleet.mjs";
import { act, acts, doctorOf, list, note, tableOf, operatorOf } from "./fleet-parts.mjs";
import { concurrencyAboveBudget, restartAsked } from "./host.mjs";
import { budgetNowText } from "./host-room.mjs";
import { ask, askBlocked, blockedNote, byHand, doctorGap, fold, line, machineOf, nameOf, noRow, pullRelease, readOf, said, says } from "./machine-parts.mjs";
import { relayModeText, relayStateText } from "./credentials.mjs";
import { residentsOf } from "./residents.mjs";
import { settingLines } from "./setting-lines.mjs";

export const RESTART_DEADLINE_DEFAULT_MIN = 30;
/** A log's lines, each escaped and on a line of its own. */
const linesHtml = (lines) => lines.map((line, i) => (i === 0 ? html`${line}` : html`\n${line}`));
const code = (x) => html`<span class="code">${x}</span>`;
const later = [["restart", "later"]];
const hoursText = (n) => plural(Number(n), "hour");
/** Whether a control may be drawn: a form this machine's worker would answer. */
const open = (view) => canAct(view) && askBlocked(view) === null;
/** A setting's value on the console's own machine: its text, null where it is not set there, or undefined where it is not known. */
const ownOf = (view, key) => { const own = readOf(view).own; return own ? own.settings[key] : undefined; };
const notKnown = "not known";
/** How long a sandbox waits where nobody set it (`config.mjs`, `PI_SANDBOX_RETENTION_HOURS`). */
export const SANDBOX_HOURS_SHIPPED = 24;
const SHIPPED = Object.freeze({ PI_SANDBOX_IDLE_MINUTES: "30", PI_LOG_RETENTION_DAYS: "30", PI_EGRESS: "1", PI_GLOBAL_ALLOW_EXTENSIONS: "1" });
/**
 * One of the four settings a worker publishes (issue #1632): `now` what it runs with, as text, or null where nothing says; `next` what
 * its field starts from; `later` whether its `.env` says something else since it started. The worker's own word comes first. A worker
 * from before the field says none, and then only the console's own machine is known, by its file. A line changed on another machine is
 * not known here, so its field starts empty: the running value in it would put the old one back.
 */
function plainOf(view, h, key) {
  const said = h?.plainSettings?.[key];
  const file = ownOf(view, key);
  const inFile = file === undefined ? null : file ?? SHIPPED[key];
  const now = said === undefined ? inFile : typeof said === "boolean" ? (said ? "1" : "0") : String(said);
  const later = said !== undefined && restartNeededOf(h).includes(key);
  return { now, later, next: inFile ?? (later ? null : now) };
}
/** Its value in a table, in words, with what a changed line waits for. */
const plainNow = ({ now, later }, words) => (now === null ? notKnown : later ? `${words(now)}; its .env has changed, a restart takes it` : words(now));
/** Under a table with a value nobody says: why, and what brings it. */
const UNPUBLISHED = "Its worker is older and does not say it. An upgrade of that machine brings it.";
/** On and off, with neither chosen where it is not known what it is now. */
const onOff = (on) => [...(on === null ? [["", "choose"]] : []), ["1", "on"], ["0", "off"]];
const onOffWord = (v) => (v === "0" ? "off" : "on");

/** A field with its label, its hint and its own preview (the card's two-column forms). */
function setField(view, { id, action = "host-env-set", key, label, hint, value, empty = false, max = 256 }) {
  const hidden = [["key", key], ...(action === "host-env-set" ? later : [])];
  const control = ui.input({ id, name: "value", value: value ?? "", maxlength: max, autocomplete: "off", spellcheck: false, sendsEmpty: empty });
  return ask(view, action, "Preview the change", { hidden, icon: "eye", fields: ui.field({ label, id, hint, control }) });
}
/** One row of a Now and New table: what it is, what it is now, and the field that changes it with its own preview. */
function setRow(view, { words, now, key, value = "", action = "host-env-set", options = null }) {
  const hidden = [["key", key], ...(action === "host-env-set" ? later : [])];
  const name = `New: ${words}`;
  const control = options === null
    ? html`<input class="wf-box wf-box--sm" type="text" name="value" value="${value ?? ""}" maxlength="64" aria-label="${name}" autocomplete="off" spellcheck="false">`
    : html`<select class="wf-box wf-box--sm" name="value" aria-label="${name}">${options.map(([v, text]) => html`<option value="${v}"${v === value ? html` selected` : null}>${text}</option>`)}</select>`;
  return [html`<b>${words}</b>`, now, ask(view, action, "Preview", { hidden, icon: "eye", fields: control }) ?? ""];
}
const settingsTable = (view, label, rows) => (open(view) ? tableOf(label, [{ name: "Setting" }, "Now", "New"], rows) : tableOf(label, [{ name: "Setting" }, "Now"], rows.map((r) => r.slice(0, 2))));

// ---- identity ----------------------------------------------------------------------------------------------------------------

export function settingsIdentity(view) {
  const h = machineOf(view);
  const name = nameOf(view);
  if (h === null) { const why = noRow(view); return wfCard({ title: "Identity", body: html`${props([["Name", name]])}${says(why.kind === "unread" ? "attention" : null, why.kind === "unread" ? ui.mark("fix") : ui.mark(), html`<b>${why.title}.</b> ${why.body}`)}` }); }
  const labels = labelsOf(h);
  const own = labels.filter((l) => l.startsWith("arch:")), given = labels.filter((l) => !l.startsWith("arch:"));
  const description = hostDescriptionOf(view, name);
  const unnamed = machineProblems(view, h).find((p) => p.kind === "name") ?? null;
  const leave = acts([html`<a class="link" href="${hrefOf("host-retire", { name })}">Rename or retire it</a>`]);
  const forms = open(view) ? html`<div class="wf-cols wf-cols--even"><div>${setField(view, { id: "whs-description", action: "host-setting-set", key: "hostDescription", label: "Description", hint: `One line, up to ${HOST_DESCRIPTION_MAX} characters. Empty takes it away. Only people read it.`, value: description, empty: true, max: HOST_DESCRIPTION_MAX })}</div><div>${setField(view, { id: "whs-labels", action: "host-setting-set", key: "hostLabels", label: "Labels", hint: "Up to 8, with commas. Empty takes them away. An automation asks for them.", value: given.join(", "), empty: true, max: HOST_PERSON_TEXT_MAX })}</div></div>` : props([["Description", description ?? "none"], ["Labels", h.capsSeen === false ? "not published" : given.length > 0 ? given.join(", ") : "none"]]);
  return wfCard({
    title: "Identity",
    body: html`${props([["Name", name]])}${unnamed === null ? null : html`${says("attention", ui.mark("fix"), html`<b>It has no name of its own.</b> It goes by its computer's, so no job is sent to it by name or by label.`)}${acts([unnamed.act()])}`}${leave}${forms}${h.capsSeen === false && open(view) ? note("Its worker does not publish its labels, so what it has now is not known: what you send takes their place.") : null}${props([
      ["Its own label", h.capsSeen === false ? "not published" : own.length === 0 ? "not known: its container engine did not say it" : html`${own.map((l) => html`<span class="lbl">${l}</span>`)}<span>its container engine says it</span>`],
      ["Time zone", h.tz ?? "not published"],
    ])}${blockedNote(view)}`,
  });
}

// ---- room --------------------------------------------------------------------------------------------------------------------

const budgetValue = (h, key) => {
  const [mode, budget, by, unit] = key === "memory" ? [h.budgetFrom?.memMode, h.budgetMemMiB, 1024, "g"] : [h.budgetFrom?.cpuMode, h.budgetCpuCenti, 100, ""];
  if (budget === "off" || mode === "off") return "off";
  if (mode === "auto") return "auto";
  const n = Number(budget);
  if (!Number.isFinite(n) || n <= 0) return "";
  return key === "memory" && n % by !== 0 ? `${n}m` : `${n / by}${unit}`;
};
export function settingsRoom(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const above = concurrencyAboveBudget(view, h.name);
  const lower = above === null ? null : ask(view, "host-setting-set", `Lower jobs at once to ${above.budget}`, { hidden: [["key", "concurrency"], ["value", String(above.budget)]], icon: "eye" });
  return wfCard({
    title: "Room",
    body: html`${above === null ? null : html`${says("attention", ui.mark("fix"), html`<b>It may start ${plural(above.concurrency, "job")} at once, and its budget has room for ${above.budget}.</b> The others then wait for room.`)}${acts([lower])}`}${settingsTable(view, `Room of ${h.name}`, [
      setRow(view, { words: "Jobs at once", now: h.concurrency ?? "not published", key: "concurrency", action: "host-setting-set", value: h.concurrency ?? "" }),
      setRow(view, { words: "Memory budget", now: budgetNowText(h, "memory"), key: "PI_HOST_MEMORY_BUDGET", value: budgetValue(h, "memory") }),
      setRow(view, { words: "CPU budget", now: budgetNowText(h, "cpu"), key: "PI_HOST_CPU_BUDGET", value: budgetValue(h, "cpu") }),
    ])}${note("auto, a value such as 24g or 12, or off. Jobs at once holds from the next job, the budgets once the worker restarts.")}${note("Change what you want, then restart once, under What runs on it.")}${blockedNote(view)}`,
  });
}

// ---- venues ------------------------------------------------------------------------------------------------------------------

const REAL_CHECK = Object.freeze(["local", "podman", "openshell"]);
export function settingsVenues(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const allowed = Array.isArray(h.backends?.blessed) ? h.backends.blessed : null;
  const asks = h.backends?.floor && typeof h.backends.floor === "object" ? Object.entries(h.backends.floor).map(([k, v]) => `${k}=${v}`) : null;
  const byDefault = allowed === null ? [] : [...allowed].sort((a, b) => (a === h.backends.default ? -1 : b === h.backends.default ? 1 : 0));
  const checks = byDefault.filter((v) => REAL_CHECK.includes(v)).map((venue) => ask(view, "host-venue-check", `Check ${venue} for real`, { hidden: [["venue", venue]], icon: "doctor" }));
  return wfCard({
    title: "Venues",
    body: html`${props([["Allowed", allowed === null ? "not published" : byDefault.map((v) => (v === h.backends.default ? `${v}, the default` : v)).join("; ")], ...(open(view) ? [] : [["Asks of each venue", asks === null ? "not published" : asks.length === 0 ? "nothing" : asks.join(", ")]])])}${open(view) ? html`<div class="wf-cols wf-cols--even"><div>${setField(view, { id: "whs-venues", key: "PI_BACKENDS", label: "Allowed venues", hint: "With commas, the default first.", value: byDefault.join(", ") })}</div><div>${setField(view, { id: "whs-floor", key: "PI_BACKEND_FLOOR", label: "Asks of each venue", hint: `A venue below it is refused before anything is spent. Empty asks nothing.${asks === null ? " What it asks now is not published." : ""}`, value: (asks ?? []).join(", "), empty: true })}</div></div>` : null}${acts(checks)}${checks.some((c) => c !== null) ? note("Check for real starts short-lived containers with no model and no key. It costs nothing.") : null}${blockedNote(view)}`,
  });
}

// ---- what it keeps -----------------------------------------------------------------------------------------------------------

export function settingsKeeps(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const folders = readOf(view).own?.folders ?? null;
  const hours = h.sandboxRetentionHours;
  const [idle, records] = ["PI_SANDBOX_IDLE_MINUTES", "PI_LOG_RETENTION_DAYS"].map((key) => plainOf(view, h, key));
  const shipped = (key, text, v) => `${text}${v === SHIPPED[key] ? ", as shipped" : ""}`;
  const FOLDERS = [["Logs", "logs"], ["Jobs", "jobs"], ["Sandboxes", "sandboxes"], ["Settings", "settings"]];
  // Its jobs' folder is the worker's own temporary one where the file names none: that folder is the worker's process's, not this one's.
  const known = folders === null ? [] : FOLDERS.filter(([, key]) => folders[key] !== null || key === "jobs").map(([words, key]) => [words, folders[key] === null ? "the machine's temporary folder, as shipped" : code(folders[key])]);
  return wfCard({
    title: "What it keeps, and for how long",
    body: html`${settingsTable(view, `What ${h.name} keeps`, [
      setRow(view, { words: "Kept sandboxes", now: hours === null || hours === undefined ? "not published" : Number(hours) === 0 ? "none" : hoursText(hours), key: "PI_SANDBOX_RETENTION_HOURS", value: hours ?? "" }),
      setRow(view, { words: "Idle shell closes after", now: plainNow(idle, (v) => shipped("PI_SANDBOX_IDLE_MINUTES", v === "0" ? "never" : plural(Number(v), "minute"), v)), key: "PI_SANDBOX_IDLE_MINUTES", value: idle.next ?? "" }),
      setRow(view, { words: "Run records", now: plainNow(records, (v) => shipped("PI_LOG_RETENTION_DAYS", v === "0" ? "for ever" : plural(Number(v), "day"), v)), key: "PI_LOG_RETENTION_DAYS", value: records.next ?? "" }),
    ])}${note("Hours, minutes and days. A 0 keeps no sandbox, never closes a shell, and keeps run records for ever.")}${idle.now === null || records.now === null ? note(UNPUBLISHED) : null}<h3 class="wf-h3">Its folders</h3>${known.length > 0 ? props(known) : null}${note(`${known.length > 0 ? "Known for the console's own machine alone: no machine publishes a path." : "Not known here: no machine publishes a path."} Each folder is one machine's own. A shared sandbox folder destroys workspaces.`)}${blockedNote(view)}`,
  });
}

// ---- the terminal ------------------------------------------------------------------------------------------------------------

export function settingsTerminal(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const data = view.data ?? {};
  const set = data.sandboxHosts?.hosts?.[h.name] ?? null;
  const unread = Boolean(data.sandboxHostsProblem) || data.sandboxHostsUnread === true;
  const now = unread ? "could not be read" : set === null ? "not set, so Open does not know where to go" : set.target ? html`${code(set.target)} over SSH` : "this computer";
  const input = (name, value) => ui.input({ id: `whs-t-${name.toLowerCase()}`, name, value: value ?? "", code: true, sendsEmpty: name === "target", autocomplete: "off", spellcheck: false });
  const row = (name, label, hint) => ui.field({ label, id: `whs-t-${name.toLowerCase()}`, hint, control: input(name, set?.[name]) });
  const form = !canAct(view) || unread ? null : ui.actForm({
    action: "sandbox-host-set", hidden: [["host", h.name]], label: "Preview the change", kind: ["sm"], icon: "eye",
    fields: html`<div class="wf-cols wf-cols--even">${row("target", "SSH target", "user@host, or an SSH alias. Empty for this computer.")}${row("deployment", "Its deployment folder", "The whole path.")}</div>${fold("Where its programs are", set?.nodePath ? null : "not set", html`<div class="wf-cols wf-cols--even">${row("nodePath", "Node", "The whole path of node there.")}${row("cliPath", "pi-dispatch", "The whole path of its cli.mjs there.")}${ui.field({ label: "Its shell", id: "whs-t-shell", control: ui.select({ id: "whs-t-shell", name: "shell", value: set?.shell ?? "posix", options: [{ value: "posix", label: "POSIX" }, { value: "powershell", label: "PowerShell" }] }) })}</div>`, { open: !set?.nodePath })}`,
  });
  return wfCard({
    title: "Open its sandboxes from here",
    body: html`${props([["Now", now]])}${data.sandboxHostsProblem ? note(`The terminal targets could not be read: ${data.sandboxHostsProblem}`) : null}${form}${note("This console opens a terminal there with your own SSH key. pi-dispatch keeps the target, never a key.")}${openerInstallFold(view)}`,
  });
}

// ---- the disk by itself ------------------------------------------------------------------------------------------------------

/** One mark in the words of its two settings, or that it is off. */
const markOf = (percent, gb) => (percent === 0 ? "off" : `${markWords(percent, gb)} free`.replace(/, whichever is less free$/, " free, whichever is less"));
/** `p-wdkc-xwhen`, behind Change when on the disk's own page: each mark, and its field for an operator. */
export function hostDiskWhen(view) {
  const disk = readOf(view).disk;
  const h = machineOf(view);
  const title = "When it cleans up", sub = "by itself";
  if (!operatorOf(view)) return html``;
  if (h === null && !disk) return html``;
  if (disk?.unread) return wfCard({ title, sub, body: note("Not known: what the machine says of its disk could not be read. The next look tries again.") });
  if (!disk) return wfCard({ title, sub, body: html`${note("Its worker does not publish it. A release that cleans up by itself does.")}${blockedNote(view)}` });
  const { low, critical, lowGb, criticalGb, cacheHours } = disk.settings;
  const on = markedDisk(disk);
  const at = (n) => bytesWords(n);
  const lines = [
    ["ok", on === null || low === 0 ? "Always" : `Above ${at(on.marks.clean)}`, "The daily sweep", "Sandboxes and files past their time go."],
    ["attention", low === 0 ? "Off" : on === null ? `Below ${low}%` : `Below ${at(on.marks.clean)}`, "It cleans up at once", low === 0 ? "It is off: the mark is set to 0." : `${markOf(low, lowGb)}. The oldest sandboxes first, then old files, old job images and build cache, a few at a time.`],
    ["refused", critical === 0 ? "Off" : on === null ? `Below ${critical}%` : `Below ${at(on.marks.hold)}`, "No new job starts", critical === 0 ? "It is off: the mark is set to 0. A full disk then breaks running jobs." : `${markOf(critical, criticalGb)}. Running jobs finish.${on === null ? " Jobs start again by themselves above it." : ` Jobs start again by themselves at ${at(on.marks.again)}.`}`],
  ];
  const all = disksOf(disk);
  const more = all.length < 2 ? null : note(`It has more than one disk, and each is looked at by itself. These bytes are those of ${on?.held ? "the one that holds its jobs back" : all.some((d) => d.marks === null) ? "the smallest that was measured" : "the smallest"}.`);
  const table = html`${settingsTable(view, `When ${nameOf(view)} cleans up`, [
    setRow(view, { words: "Clean up below", now: low === 0 ? "off" : `${low} % free`, key: "PI_DISK_LOW_PERCENT", value: String(low) }),
    setRow(view, { words: "or below", now: lowGb === 0 ? "no limit in GB" : `${lowGb} GB free`, key: "PI_DISK_LOW_GB", value: String(lowGb) }),
    setRow(view, { words: "Start no job below", now: critical === 0 ? "off" : `${critical} % free`, key: "PI_DISK_CRITICAL_PERCENT", value: String(critical) }),
    setRow(view, { words: "or below that many", now: criticalGb === 0 ? "no limit in GB" : `${criticalGb} GB free`, key: "PI_DISK_CRITICAL_GB", value: String(criticalGb) }),
    setRow(view, { words: "Keep build cache", now: hoursText(cacheHours), key: "PI_BUILD_CACHE_KEEP_HOURS", value: String(cacheHours) }),
  ])}${note("The mark that leaves less free is the one that counts. Each holds once the worker restarts.")}`;
  return wfCard({
    title, sub,
    body: html`<ul class="wq-lines">${lines.map(([tone, when, words, small]) => html`<li><span class="wq-pill tone-${tone}">${when}</span><span><b>${words}</b><small>${small}</small></span></li>`)}</ul>${more}${fold("Change when", null, table)}${blockedNote(view)}`,
  });
}

// ---- requests ----------------------------------------------------------------------------------------------------------------

/** What each request is, in the words of its button. One this console does not know is shown by its own name. */
export const REQUEST_WORDS = Object.freeze({
  doctor: "Run doctor", "worker-restart": "Restart the worker", "receiver-restart": "Restart the receiver", "egress-start": "Start the proxy", "env-set": "A setting", "env-unset": "A setting taken away",
  "overlay-set": "A setting", "overlay-unset": "A setting taken away", "leftover-remove": "Remove a leftover container", "import-pi": "Copy settings from pi", "auth-login": "Sign in to a subscription", "auth-logout": "Sign out of a subscription",
  "auth-usage": "Read a subscription's usage", "auth-trial": "Try a subscription", "mcp-login": "Sign in to an MCP server", "mcp-logout": "Sign out of an MCP server", "agent-login": "Sign in to an agent for jobs", "agent-logout": "Sign out of an agent", upgrade: "Upgrade", "pi-update": "Update pi", canary: "Try a model",
  backup: "Make a backup", restore: "Restore a backup", "cron-fire": "Start an automation now", "triggers-copy": "Copy the automations", "resident-log": "Read an always-on automation's log", "triggers-restore": "Put back the automations",
  "egress-lists": "The lists of allowed addresses", "disk-clean": "Clean up its disk", "image-adopt": "Which images may go", rename: "Rename it", retire: "Take it out of the fleet", "image-pull": "Pull the job image", "proxy-reload": "Reload the proxy's rules",
  "proxy-rules": "Take the proxy's new rules", "service-log": "Read the worker's log", "venue-check": "Check a venue for real", "agent-try": "Try another agent", "metrics-timer": "The metrics file",
  "settings-read": "Read its settings", "bundle-try": "Try a secret bundle", "updates-look": "Look for newer packages", "global-files": "Read its global files", "issue-writers": "Who may write an issue", "global-write": "Change a global file", "mcp-servers": "Its list of integrations", "endpoint-set": "Change a model server or private device", "forge-connect": "Connect a forge",
  "counted-dollars": "What its runs spent", "valkey-own": "A password of its own for Valkey",
  // Issue #1605: a change of the logins it keeps, and of the credit that comes with a plan (issue #1606).
  "auth-add": "Add a login", "auth-edit": "Change a login's name or plan", "auth-default": "Another default login", "auth-next": "The list of next logins", "auth-credit": "A plan's included credit",
  "auth-credit-stop": "Stop using a plan's included credit", "auth-credit-count": "The count of a plan's included credit", "auth-remove": "Remove a login",
  "auth-extra": "What a login may cost beside its plan", "auth-extra-stop": "Turn paid extra usage off", "auth-link": "Name another machine's login", "auth-unlink": "Take another machine's login out",
});
/** Words that stand inside a sentence elsewhere, as one: a machine's name keeps its own letters. */
const sentenceOf = (words, name) => (typeof words !== "string" || words.startsWith(name) ? words : `${words.charAt(0).toUpperCase()}${words.slice(1)}`);
/** Why a request was refused, in one sentence: what the person asked for did not happen, which the row's own word says already. */
function refusedWords(view, row) {
  if (row.reason === null) return "its worker did not say why";
  const host = nameOf(view), version = machineOf(view)?.version ?? null;
  const words = ["disk-clean", "image-adopt"].includes(row.op) ? diskReasonWords(row.reason, { host, version, op: row.op })
    : ["env-set", "env-unset", "overlay-set", "overlay-unset"].includes(row.op) ? settingReasonWords(row.reason, { host, key: "That setting" })
      : (HOST_LOGIN_OPERATIONS.includes(row.op) ? sentenceOf(loginReasonWords(row.reason, { host }), host) : null) ?? machineReasonWords(row.reason, { host, version, op: row.op });
  return /^.*?[.!?](?=\s|$)/.exec(String(words))?.[0] ?? String(words);
}
const REQUESTS_FIRST = 6;
/** What was asked of it, newest first, a line each, or null where the read failed. A preview that was answered is no change. */
function askedOf(view) {
  const got = readOf(view).requests;
  if (!got || got.unreachable) return null;
  // A preview that was answered is no change: what a person looks for here is what was asked for, and what got no answer.
  const rows = list(got.rows).filter((r) => r.phase === "apply" || ["taken", "no-answer"].includes(r.state));
  return rows.map((r) => {
    // Adding up what its runs spent is a look and never a change, so there is nothing it would be a preview of.
    const title = `${REQUEST_WORDS[r.op] ?? r.op}${r.phase === "plan" && r.op !== "counted-dollars" ? ", the preview" : ""}`;
    const at = html`${timeHtml(r.endedAt ?? r.at, view.now)}`;
    const row = (mark, small) => ({ mark, title, small });
    if (r.state === "sent") return row(ui.mark(), html`sent ${timeHtml(r.at, view.now)} by ${r.by}, not taken yet`);
    if (r.state === "taken") return row(ui.mark(), html`sent ${timeHtml(r.at, view.now)} by ${r.by}, its worker has it`);
    if (r.state === "no-answer") return row(ui.mark("fix"), html`no answer, sent ${timeHtml(r.at, view.now)} by ${r.by}. Is the worker running?`);
    if (r.state === "refused") return row(ui.mark("fix"), html`refused ${at}, asked by ${r.by}: ${refusedWords(view, r)}`);
    if (r.result === "unknown" || r.result === "partial") return row(ui.mark("fix"), html`${r.result === "partial" ? "done in part" : "how it ended is not known"}, ${at}, by ${r.by}`);
    return row(ui.mark("ready"), html`${r.result === "unchanged" ? "nothing to change" : "done"} ${at}, by ${r.by}`);
  });
}

const ASKED_FIRST = 3;
/** `p-whsc-asked`: the newest of what this console asked its worker, and what came of it. */
export function settingsAsked(view) {
  const title = "Asked of it";
  const rows = askedOf(view);
  if (rows === null) return wfCard({ title, body: note("Not known: the last requests could not be read. Reload to try again.") });
  const at = "#p-whsc-f12";
  return wfCard({ title, end: rows.length === 0 ? null : html`<a class="link" href="${at}">Every request</a>`, body: rows.length === 0 ? note("Nothing lately.") : ui.lineList(rows.slice(0, ASKED_FIRST).map((r) => ({ ...r, href: at })), { say: true }) });
}

/** `p-whsc-f12`, behind Every request. */
export function settingsRequests(view) {
  const name = nameOf(view);
  const title = `Requests to ${name}'s worker`;
  const rows = askedOf(view);
  if (rows === null) return wfCard({ title, body: note("Not known: the last requests could not be read. Reload to try again.") });
  const one = (r) => said(r.mark, r.title, [r.small]);
  return wfCard({
    title,
    body: html`${rows.length === 0 ? note("No change was asked of it lately.") : html`<ul class="wf-next">${rows.slice(0, REQUESTS_FIRST).map(one)}</ul>`}${rows.length > REQUESTS_FIRST ? fold("Earlier ones", plural(rows.length - REQUESTS_FIRST, "request"), html`<ul class="wf-next">${rows.slice(REQUESTS_FIRST).map(one)}</ul>`) : null}${note("The console asks; the machine's own worker does it and says how it ended. The newest 50 of each kind are kept.")}${note("A secret, a sign-in and a log leave no line here; the audit has them.")}`,
  });
}

/** Why a machine's row does not say every leftover of it, or null (issue #1753). */
const leftoversGap = (view, h) => (rowLastSeen(view.data?.snapshot, h) ? "its row was not read" : Number(h.jobsMore ?? 0) !== 0 ? "its row does not list every job" : null);

// ---- services ----------------------------------------------------------------------------------------------------------------

export function settingsServices(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const read = readOf(view);
  const doctor = doctorOf(view.data?.snapshot, h.name);
  const older = restartNeededOf(h);
  const last = rowLastSeen(view.data?.snapshot, h), late = machineProblems(view, h).some((p) => p.kind === "late");
  const leftovers = Array.isArray(h.jobs) && !h.jobsUnreadable ? h.jobs.filter((j) => j.o).length : null;
  const lacks = leftoversGap(view, h);
  const took = read.receiver;
  const live = h.consumerHealth?.state;
  const restart = ask(view, "host-restart", "Restart", { hidden: [["mode", "drained"], ["deadlineMin", String(RESTART_DEADLINE_DEFAULT_MIN)]], icon: "rerun", kind: older.length > 0 ? "primary" : null });
  const metrics = read.metrics === true
    ? ["Metrics file", "a file for your own monitoring", html`<span class="formrow">${ask(view, "host-metrics-timer", "Turn it on", { hidden: [["on", "1"]], kind: "ghost", icon: "clock", fields: html`<select class="wf-box wf-box--sm" name="everyMin" aria-label="Write it every">${MACHINE_LIMITS.everyMin.map((n) => html`<option value="${String(n)}"${n === 5 ? html` selected` : null}>${n === 60 ? "every hour" : `every ${plural(n, "minute")}`}</option>`)}</select>` })}${ask(view, "host-metrics-timer", "Turn it off", { hidden: [["on", "0"]], kind: "ghost", icon: "cancel" })}</span>`]
    : ["Metrics file", "not known: this console found no metrics command in its own install", ""];
  const rows = [
    ["Worker", last || late || live === "unknown" ? `${h.version ? `${h.version}, ` : ""}${last ? "its row was not read" : late ? "its last heartbeat is late, so whether it runs is not known" : "running, whether it takes jobs is not known"}` : `running${h.version ? ` ${h.version}` : ""}`, restart ?? ""],
    ["Receiver", took === undefined || took?.unread ? "could not be read" : took === null ? "none reports from here" : `running ${took.version}`, took && !took.unread ? ask(view, "receiver-restart", "Restart", { kind: "ghost", icon: "rerun" }) ?? "" : ""],
    ["Doctor", doctor === null ? "not known, or never run" : doctor.unreadable ? "its result cannot be read" : timeHtml(doctor.at, view.now), ask(view, "host-doctor", "Run doctor", { kind: "ghost", icon: "doctor" }) ?? ""],
    ["Leftover containers", leftovers === null ? "not known" : leftovers === 0 ? (lacks === null ? "none" : `not known: ${lacks}`) : `${lacks === null ? "" : "at least "}${leftovers}, from ${leftovers === 1 ? "a job" : "jobs"} that ended`, leftovers !== null && leftovers > 0 ? ask(view, "host-leftover-remove", leftovers === 1 ? "Remove" : "Remove all", { hidden: [["all", "1"]], kind: "ghost", icon: "cancel" }) ?? "" : ""],
    metrics,
  ];
  const log = read.log;
  const offer = upgradeOfferOf(view, h);
  const minutes = ui.field({ label: "Wait at most, in minutes", id: "whs-restart-min", hint: `1 to 240. Past it the worker restarts anyway. Not used where it restarts now.`, control: ui.input({ id: "whs-restart-min", name: "deadlineMin", type: "number", value: String(RESTART_DEADLINE_DEFAULT_MIN) }) });
  const when = ui.field({ label: "When", id: "whs-restart-when", control: ui.select({ id: "whs-restart-when", name: "mode", value: "drained", options: [{ value: "drained", label: "Once its jobs finish" }, { value: "now", label: "Now, interrupting its jobs" }] }) });
  const another = ask(view, "host-restart", "Preview the restart", { icon: "eye", fields: html`<div class="wf-cols wf-cols--even">${when}${minutes}</div>` });
  const release = ask(view, "host-upgrade", "Preview the upgrade", { icon: "eye", fields: ui.field({ label: "Release", id: "whs-release", hint: "One exact version, such as 5.9.0.", control: ui.input({ id: "whs-release", name: "version", value: offer?.to ?? "", maxlength: 32, needed: true, autocomplete: "off", spellcheck: false }) }) });
  return wfCard({
    title: "Services",
    body: html`${older.length > 0 ? says("attention", ui.mark("fix"), html`<b>It runs with older settings: ${older.join(", ")}.</b> A restart takes the new ones.`) : null}${restartAsked(view, h)}${upgradeAskedLine(view, h.name, h, "wf-sys__l")}${doctorAskedLine(view, h.name, doctor && !doctor.unreadable ? doctor.at : null)}${tableOf(`Services of ${h.name}`, ["Service", "State", { name: "What you can do" }], rows)}${acts([ask(view, "host-log-read", "Read the worker's log", { kind: "ghost", icon: "runs" })])}${log === null || log === undefined ? null : fold("The worker's log", html`read ${timeHtml(log.at, view.now)}`, html`<pre class="as-pre" aria-label="The worker's log" tabindex="0">${linesHtml(list(log.shown?.lines))}</pre>${note(`Its last ${plural(list(log.shown?.lines).length, "line")}, ${log.by === null ? "read" : `asked by ${log.by}`}${log.shown?.cut === true ? "; what is before them is not read" : ""}. This console forgets them after 10 minutes.`)}`, { open: true })}${another === null ? null : fold("Restart another way", null, another)}${release === null ? null : fold("Another release of pi-dispatch", offer === null ? null : `${offer.to} is newer`, release)}${blockedNote(view)}${byHand(view, [["pi-dispatch", "service", "restart"], ["pi-dispatch", "service", "restart", "--receiver"], ["pi-dispatch", "doctor"], ...(offer === null ? [] : upgradeFold(offer.to))])}`,
  });
}

// ---- the proxy ---------------------------------------------------------------------------------------------------------------

export function settingsProxy(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const doctor = doctorOf(view.data?.snapshot, h.name);
  const checks = doctor === null || doctor.unreadable ? null : list(doctor.checks).filter((c) => /^egress\.proxy(?:-\d+)?$/.test(String(c.id)));
  const down = checks?.some((c) => c.level === "fail") === true;
  const egress = plainOf(view, h, "PI_EGRESS"), gap = doctorGap(view, h.name);
  // The fence as a list held for it says it: a machine with no policy publishes no word at all (`egressLists`, `[]`).
  const on = egress.now === null ? null : egress.now === "1";
  const state = checks === null ? "not known: doctor has not said" : down ? line("does not answer, says doctor ", timeHtml(doctor.at, view.now)) : checks.length === 0 ? (on === false ? "not used: jobs do not go through it" : gap !== null ? `not known: ${gap}` : "doctor had nothing to check of it") : line("answers, says doctor ", timeHtml(doctor.at, view.now));
  return wfCard({
    title: "Network proxy",
    body: html`${props([["State", state], ["Rules", "the shipped ones and yours"]])}${acts([
      ask(view, "egress-start", "Start", { icon: "play", kind: down ? "primary" : null }), ask(view, "host-proxy-reload", "Reload the rules", { icon: "rerun" }), ask(view, "host-proxy-rules", "Take the new rules", { kind: "ghost", icon: "rerun" }),
    ])}${note("Take the new rules restarts it, which cuts the tunnels of running jobs. Your own lines stay.")}${settingsTable(view, `Network policy of ${h.name}`, [setRow(view, { words: "Jobs go through it", now: plainNow(egress, onOffWord), key: "PI_EGRESS", value: egress.next ?? "", options: onOff(egress.next) })])}${on === null ? note(UNPUBLISHED) : null}${note("Off: a job reaches any address it likes. It holds once the worker restarts.")}${blockedNote(view)}${byHand(view, [["pi-dispatch", "up"]])}`,
  });
}

// ---- image and keys ----------------------------------------------------------------------------------------------------------

function subscriptionsOf(view, host) {
  const got = view.data?.snapshot?.subscriptionAuth ?? null;
  if (got === null || got.state === "unavailable" || !Array.isArray(got.connections)) return "not known";
  const owned = got.connections.filter((c) => c?.ownerHost === host).map((c) => c.id);
  // Its own word alone settles this (issue #1361): another machine that says nothing, or whose word was damaged, does not.
  const told = got.hosts ? Object.hasOwn(got.hosts, host) && got.hosts[host] !== null : got.partial !== true;
  if (owned.length === 0) return told ? "none that it reports" : "not known: what it says of them was not read";
  return `${owned.join(", ")}${told ? "" : ", and maybe more: what it says of them was not read whole"}`;
}
const RELAY_CHOICES = Object.freeze([["auto", "on: count first, then keep to the cap"], ["count", "count only"], ["enforce", "keep each job to its cap"], ["off", "off: the key is in the job"]]);
/** Its model relay (issue #1311): what it does now, which provider's key goes to it and why another's does not, and its setting. */
function relayPart(view, h) {
  const relay = h.modelRelay ?? null;
  if (relay === null) return fold("Its model relay", "not published", note("Its worker is of an earlier release, so each job here holds the model key itself."));
  const absent = relay.state === "not-set-up";
  const mode = relayModeText(relay);
  const providers = Object.entries(relay.providers);
  const through = providers.filter(([, how]) => how === "relay").map(([name]) => name);
  const why = [...new Set(providers.map(([, how]) => how).filter((how) => !["relay", "no-key"].includes(how)))].map((how) => `${providers.filter(([, own]) => own === how).map(([name]) => name).join(", ")}: ${RELAY_STAYS[how]}`);
  // An endpoint that takes no key puts none in a job, and a machine with subscriptions alone has none to give.
  const keyless = providers.filter(([, how]) => how === "no-key").map(([name]) => name), hasKey = providers.some(([, how]) => !["subscription", "no-key"].includes(how));
  // With no relay here yet, a stricter setting would only make its jobs wait for one.
  const options = absent ? RELAY_CHOICES.filter(([word]) => ["auto", "off", relay.setting].includes(word)) : RELAY_CHOICES;
  return fold("Its model relay", relayStateText(relay, h), html`${props([
    ["Through the relay", through.length === 0 ? "no provider" : through.join(", ")], ...(why.length > 0 ? [["In the job itself", why.join("; ")]] : []), ...(keyless.length > 0 ? [["Takes no key", keyless.join(", ")]] : []),
    ...(mode === "" ? [] : [["What it does", mode]]), ...(relay.apart === null ? [] : [["Last apart from pi's own count", relay.apart]]),
  ])}${settingsTable(view, `Model relay of ${h.name}`, [setRow(view, { words: "Jobs get a token, not the key", now: RELAY_CHOICES.find(([word]) => word === relay.setting)[1], key: "PI_MODEL_RELAY", value: relay.setting, options })])}${absent
    ? html`${note(hasKey ? "Set it up once on the machine. Until it has answered, jobs run as they did, with the key." : "Set it up once on the machine. It has no key to give a job now, so nothing waits for it.")}${byHand(view, [["pi-dispatch", "service", "install", "--relay"]])}`
    : ["down", "other"].includes(relay.state) ? byHand(view, [["pi-dispatch", "service", "restart", "--relay"]]) : null}${note(html`<a class="link" href="${hrefOf("settings-credentials")}">What jobs hold</a>`)}`);
}

export function settingsImage(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const release = pullRelease(view, h);
  const pull = release === null ? null : ask(view, "host-image-pull", `Pull ${release}`, { hidden: [["release", release]], icon: "rerun" });
  const residents = residentsOf(view);
  const here = residents === null ? null : list(residents.rows).filter((r) => (r.elsewhere?.host ?? r.host) === h.name);
  const ext = plainOf(view, h, "PI_GLOBAL_ALLOW_EXTENSIONS");
  const now = plainNow(ext, onOffWord);
  return wfCard({
    title: "Image and keys",
    body: html`${props([["Job image", h.image ? code(h.image) : "not published"]])}${acts([pull])}${release === null ? html`${note("It does not publish its release, so which image to pull is not known here.")}${h.image ? byHand(view, [[list(h.backends?.blessed)[0] === "podman" ? "podman" : "docker", "pull", h.image]]) : null}` : null}${props([
      ["Model keys here", !Array.isArray(h.credProviders) ? "not published" : h.credProviders.length === 0 ? "none, so a job on a paid model is refused here" : `${h.credProviders.join(", ")}; a job on another provider is refused here`],
      ["Subscriptions it owns", subscriptionsOf(view, h.name)],
      ["Always-on here", here === null || (here.length === 0 && (residents.unknown || !["read", "none"].includes(residents.state))) ? "not known: the always-on automations were not read" : here.length === 0 ? (rowLastSeen(view.data?.snapshot, h) ? "none when its row was last read" : "none") : line(here.map((r, i) => html`${i > 0 ? ", " : null}<a class="link" href="${hrefOf("resident", { name: r.name })}">${r.name}</a>`))],
    ])}${acts([html`<a class="link" href="${hrefOf("connections")}">Add a key</a>`])}${relayPart(view, h)}${fold("Extensions of its own", now, html`${settingsTable(view, `Extensions of ${h.name}`, [setRow(view, { words: "Its overlay may load them", now, key: "PI_GLOBAL_ALLOW_EXTENSIONS", value: ext.next ?? "", options: onOff(ext.next) })])}${ext.now === null ? note(UNPUBLISHED) : null}${note("The overlay is this machine's own folder of pi settings. An extension in it runs inside every job here.")}`)}${blockedNote(view)}`,
  });
}

// ---- its images --------------------------------------------------------------------------------------------------------------

export function settingsImages(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const got = readOf(view).images ?? null;
  const why = note("pi-dispatch removes the images it pulled itself. One you built or pulled stays until you tick it here. It never removes one an automation names.");
  const title = "Images it may remove";
  const show = ask(view, "host-image-list", got === null ? "Show its images" : "Read them again", { icon: "eye", kind: got === null ? null : "ghost" });
  if (got === null) return wfCard({ title, body: html`${note("The list is read on the machine when you ask, and kept here for 10 minutes.")}${acts([show])}${why}${blockedNote(view)}` });
  const rows = list(got.images);
  const ticked = rows.filter((r) => r.adopted).map((r) => r.id);
  const boxes = rows.map((r) => html`<li><label><input type="checkbox" name="ids" data-in-list="ids" value="${r.id}"${r.adopted ? html` checked` : null}> <span>${code(imageCalled(r))}<small>${r.tags.length === 0 ? "no name any more" : r.adopted ? "yours, and it may go" : "yours"}${r.tags.length > 1 ? `; also ${r.tags.slice(1).join(", ")}` : ""}</small></span></label></li>`);
  const form = rows.length === 0 ? null : ask(view, "host-image-adopt", "Preview the change", { icon: "eye", hidden: [["was", ticked.join(","), "list"]], fields: html`<ul class="wf-checks">${boxes}</ul>` });
  return wfCard({
    title, sub: html`read ${timeHtml(got.at, view.now)}`,
    body: html`${rows.length === 0 ? note("There is no image here to choose: each one is pi-dispatch's own, or another program's.") : form ?? html`<ul class="wf-next">${rows.map((r) => said(ui.mark(), imageCalled(r), [r.adopted ? "it may go" : "it stays"]))}</ul>`}${Number(got.more) > 0 ? note(`${plural(Number(got.more), "more image")}, not listed here.`) : null}${acts([show])}${why}${blockedNote(view)}`,
  });
}

// ---- Valkey's address and this console, on its own machine alone -------------------------------------------------------------

/** How this machine gets in to the queue: `own`, `shared`, or null for not published. The registry says it, and the list where its worker has not started again yet. */
const passwordOf = (view) => { const user = machineOf(view)?.valkeyUser ?? null; return user === null ? null : user === "" ? "shared" : "own"; };
/** Whether every other machine that runs has one of its own: then the shared one is this machine's alone, and can end. */
const sharedAlone = (view) => { const others = list(view.data?.snapshot?.hostBudgets).filter((h) => h?.name !== nameOf(view)); return others.length > 0 && others.every((h) => typeof h?.valkeyUser === "string" && h.valkeyUser !== ""); };
/** Another machine's password for the queue: the shared one until a person presses this, once. */
export function settingsPassword(view) {
  const has = passwordOf(view), got = view.data?.ownPasswords ?? null;
  if (got === null || machineOf(view) === null) return html``;
  const listedAs = got.own?.[nameOf(view)] ?? null;
  // A release that does not say which password it uses: the list does, where this machine has one of its own.
  if (has === null && listedAs !== null) return wfCard({ title: "Its password for the queue", body: html`${note(`${nameOf(view)} has a password of its own. Its release does not say whether it uses it.`)}${got.cannot === null ? acts([canAct(view) ? act(view, "host-join-drop", "Take it off now", [["user", listedAs]], { icon: "cancel" }) : null]) : null}` });
  if (has === null) return wfCard({ title: "Its password for the queue", body: note(`${nameOf(view)} uses the password that machines share. Its release can have none of its own: upgrade it first.`) });
  const user = has === "own" && got.own?.[nameOf(view)] === machineOf(view).valkeyUser ? machineOf(view).valkeyUser : null;
  // A worker that started after it was given one and still uses the shared one does not have it, such as with an older `.env` put back.
  const waits = has === "shared" && Object.hasOwn(got.own ?? {}, nameOf(view)) && !(machineOf(view).startedAt > got.since?.[nameOf(view)]);
  return wfCard({
    title: "Its password for the queue",
    body: has === "own" ? html`${note(html`${nameOf(view)} has a password of its own. It ends when the machine retires, and no other does. <a class="link" href="${hrefOf("host-retire", { name: nameOf(view) })}">Retire it</a>`)}${user !== null && got.cannot === null ? html`${acts([canAct(view) ? act(view, "host-join-drop", "Take it off now", [["user", user]], { icon: "cancel" }) : null])}${note("For one that is lost or not yours any more: it is out at once, also in the middle of a job.")}` : null}`
      : html`${note(`${nameOf(view)} uses the password that machines share. With one of its own, it can be taken off without a new one for the rest.`)}${waits ? note("It has one already, and uses it once its worker starts again.") : got.cannot === null ? acts([ask(view, "host-own-password", "Give it its own", { icon: "key" })]) : got.words ? note(got.words) : null}${waits ? null : blockedNote(view)}`,
    end: canAct(view) ? html`<a class="link" href="${hrefOf("host-add", { for: nameOf(view) })}">What may it use?</a>` : null,
  });
}

export function settingsValkey(view) {
  const valkey = readOf(view).own?.valkey ?? null;
  if (valkey === null) return settingsPassword(view);
  const closed = Object.hasOwn(VALKEY_FINISHED_WORDS, valkey.finished ?? "") ? VALKEY_FINISHED_WORDS[valkey.finished] : null;
  const form = canAct(view) ? ui.actForm({
    action: "valkey-listen", label: "Preview the change", kind: ["sm"], icon: "eye",
    fields: ui.field({ label: "Also listen on", id: "whs-listen", hint: "This machine's own address, for the other machines. Empty takes it away.", control: ui.input({ id: "whs-listen", name: "address", value: valkey.listen ?? "", maxlength: 64, sendsEmpty: true, autocomplete: "off", spellcheck: false }) }),
  }) : null;
  return wfCard({
    title: "Valkey's address", sub: "this is its machine",
    body: html`${closed === null ? null : says("attention", ui.mark("fix"), html`<b>Valkey listens on 127.0.0.1 alone.</b> ${closed}`)}${props([["Now", closed !== null || valkey.listen === null ? "127.0.0.1 alone" : `127.0.0.1 and ${valkey.listen}`]])}${form}${says("attention", ui.mark("fix"), html`<b>Whoever holds the address with its password can do anything in this fleet.</b>`)}${sharedAlone(view) ? note(html`<b>The shared password can end.</b> Every other machine that runs has one of its own. ${ui.outLink({ href: docsHref("docs/secrets.md#end-the-shared-password"), label: "How to change it" })}`) : null}`,
  });
}

export function settingsConsole(view) {
  const c = readOf(view).console ?? null;
  if (c === null) return html``;
  const h = machineOf(view);
  const restart = canAct(view) && c.managed ? ui.actForm({ action: "console-restart", label: "Restart the console", kind: ["sm"], icon: "rerun" }) : null;
  return wfCard({
    title: "This console",
    body: html`${props([
      ["Runs here", `${c.version ?? "a version not known"}${Number.isFinite(c.startedAt) ? `, for ${ageText(Math.max(0, view.now - c.startedAt))}` : ""}, ${c.managed ? "as a service" : "in a terminal"}`],
      ...(c.dir ? [["Its folder", code(c.dir)]] : []),
      ["Sets this machine up", c.hostSetup ? "on: started with --host-setup" : "off: it was started without --host-setup"],
      ["A worker here", h === null ? (noRow(view).kind === "unread" ? "not known" : "no: this console runs where no worker does") : `yes, ${h.name}`],
    ])}${acts([restart])}${canAct(view) && !c.managed ? note("It runs in a terminal, so it is stopped and started there.") : null}`,
  });
}

// ---- the page's own six panels -----------------------------------------------------------------------------------------------

const proxyChecks = (doctor) => (doctor === null || doctor.unreadable ? null : list(doctor.checks).filter((c) => /^egress\.proxy(?:-\d+)?$/.test(String(c.id))));

/** `p-whsc-run`: each service with its state and its one button, and what was read of it a moment ago. */
export function settingsRuns(view) {
  const h = machineOf(view), c = readOf(view).console ?? null;
  const own = c === null ? null : { mark: ui.mark("ready"), title: "This console", small: c.version ?? "a version not known", href: "#p-whsc-f11", button: canAct(view) && c.managed ? ui.actForm({ action: "console-restart", label: "Restart the console", kind: ["sm"], icon: "rerun" }) : null };
  if (h === null) return own === null ? html`` : wfCard({ title: "What runs on it", body: ui.lineList([own], { say: true }) });
  const read = readOf(view);
  const bad = machineProblems(view, h).filter((p) => ["stopped", "restart", "late"].includes(p.kind));
  const last = rowLastSeen(view.data?.snapshot, h);
  const took = read.receiver;
  const doctor = doctorOf(view.data?.snapshot, h.name);
  const checks = proxyChecks(doctor);
  const down = checks?.some((x) => x.level === "fail") === true;
  const stale = doctor !== null && !doctor.unreadable && doctorStale(doctor);
  const fence = plainOf(view, h, "PI_EGRESS").now, gap = doctorGap(view, h.name), lacks = leftoversGap(view, h);
  const leftovers = Array.isArray(h.jobs) && !h.jobsUnreadable ? h.jobs.filter((j) => j.o).length : 0;
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const rows = [
    { mark: last ? ui.mark() : bad.length > 0 ? ui.mark("fix") : ui.mark("ready"), title: "Worker", small: [h.version ?? "its release is not published", ...(last ? ["its row was not read"] : bad.map((p) => lower(p.word)))].join(", "), href: "#p-whsc-f6", button: ask(view, "host-restart", "Restart", { hidden: [["mode", "drained"], ["deadlineMin", String(RESTART_DEADLINE_DEFAULT_MIN)]], icon: "rerun" }) },
    { mark: took && !took.unread ? ui.mark("ready") : ui.mark(), title: "Receiver", small: took === undefined || took?.unread ? "could not be read" : took === null ? "none reports from here" : took.version, href: "#p-whsc-f6", button: took && !took.unread ? ask(view, "receiver-restart", "Restart", { icon: "rerun" }) : null },
    { mark: down ? ui.mark("fix") : checks !== null && checks.length > 0 && !stale ? ui.mark("ready") : ui.mark(), title: "Network proxy", small: checks === null ? "not known: doctor has not said" : down ? html`does not answer, ${timeHtml(doctor.at, view.now)}` : checks.length > 0 ? html`${stale ? "answered then" : "answers"}, ${timeHtml(doctor.at, view.now)}` : fence === "0" ? "not used" : gap !== null ? `not known: ${gap}` : "doctor had nothing to check of it", href: "#p-whsc-f7", button: down ? ask(view, "egress-start", "Start the proxy", { icon: "play" }) : null },
    h.jobsUnreadable || !Array.isArray(h.jobs) ? { mark: ui.mark(), title: "Leftover containers", small: "not known: its jobs could not be read", href: "#p-whsc-f6" } : leftovers === 0 ? (lacks === null ? null : { mark: ui.mark(), title: "Leftover containers", small: `not known: ${lacks}`, href: "#p-whsc-f6" }) : { mark: "box", title: plural(leftovers, "leftover container"), small: leftovers === 1 ? "of a job that ended" : "of jobs that ended", href: "#p-whsc-f6", button: ask(view, "host-leftover-remove", leftovers === 1 ? "Remove" : "Remove all", { hidden: [["all", "1"]] }) },
    own,
    read.log === null || read.log === undefined ? null : { mark: "runs", title: "The worker's log", small: html`read ${timeHtml(read.log.at, view.now)}`, href: "#p-whsc-f6" },
  ].filter((r) => r !== null);
  return wfCard({
    title: "What runs on it",
    body: html`${ui.lineList(rows, { say: true })}${restartAsked(view, h)}${upgradeAskedLine(view, h.name, h, "wf-sys__l")}${doctorAskedLine(view, h.name, doctor && !doctor.unreadable ? doctor.at : null)}${acts([ask(view, "host-doctor", "Run doctor", { icon: "beat" }), ask(view, "host-log-read", "Read the worker's log", { kind: "ghost" })])}${blockedNote(view)}`,
  });
}

/** `p-whsc-id`: its name, its description and its labels, or why there is no row of it. */
export function settingsIs(view) {
  const h = machineOf(view), name = nameOf(view);
  const title = "What it is";
  if (h === null) { const why = noRow(view); return wfCard({ title, body: html`${settingLines([{ name: "Name", value: name, own: true }], { label: title })}${says(why.kind === "unread" ? "attention" : null, why.kind === "unread" ? ui.mark("fix") : ui.mark(), html`<b>${why.title}.</b> ${why.body}`)}` }); }
  const labels = labelsOf(h), hidden = h.capsSeen === false;
  const own = labels.filter((l) => l.startsWith("arch:")), given = labels.filter((l) => !l.startsWith("arch:"));
  const description = hostDescriptionOf(view, name);
  const unnamed = machineProblems(view, h).find((p) => p.kind === "name") ?? null;
  const at = "#p-whsc-f1";
  return wfCard({
    title,
    body: html`${unnamed === null ? null : html`${says("attention", ui.mark("fix"), html`<b>It has no name of its own.</b> It goes by its computer's, so no job is sent to it by name or by label.`)}${acts([unnamed.act()])}`}${settingLines([
      { name: "Name", value: name, own: unnamed === null, href: at },
      { name: "Description", value: description ?? "none", own: description !== null && description !== undefined, href: at },
      { name: "Labels", value: hidden ? null : given.length > 0 ? given.join(", ") : "none", own: given.length > 0, href: at },
      { name: "Its own label", value: hidden || own.length === 0 ? null : own.join(", "), href: at },
    ], { label: title })}${acts([html`<a class="btn btn--sm btn--ghost" href="${hrefOf("host-retire", { name })}">Rename or retire it</a>`])}`,
  });
}

/** `p-whsc-room`: how many jobs it takes, of what, and where they run. */
export function settingsTakes(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const title = "How much it takes";
  const above = concurrencyAboveBudget(view, h.name);
  const allowed = Array.isArray(h.backends?.blessed) ? [...h.backends.blessed].sort((a, b) => (a === h.backends.default ? -1 : b === h.backends.default ? 1 : 0)) : null;
  const floor = h.backends?.floor && typeof h.backends.floor === "object" ? Object.entries(h.backends.floor) : null;
  const budget = (key) => { const text = budgetNowText(h, key); return { value: text === "not published" ? null : text.replace(/, set by hand$/, "").replace(/^auto: /, "all of it: "), own: !/^auto|^not published/.test(text) }; };
  const venue = allowed?.find((v) => REAL_CHECK.includes(v)) ?? null;
  return wfCard({
    title,
    body: html`${settingLines([
      { name: "Jobs at once", value: h.concurrency === null || h.concurrency === undefined ? null : above === null ? h.concurrency : `${h.concurrency}, with room for ${above.budget}`, own: true, href: "#p-whsc-f2" },
      { name: "Memory", ...budget("memory"), href: "#p-whsc-f2" },
      { name: "CPU", ...budget("cpu"), href: "#p-whsc-f2" },
      { name: "Runs jobs in", value: allowed === null ? null : allowed.join(", "), own: true, href: "#p-whsc-f3" },
      { name: "Asks of a venue", value: floor === null ? null : floor.length === 0 ? "nothing" : floor.map(([k, v]) => (k === "egress" && v === "enforced" ? "the network enforced" : `${k}=${v}`)).join(", "), own: floor !== null && floor.length > 0, href: "#p-whsc-f3" },
    ], { label: title })}${acts([venue === null ? null : ask(view, "host-venue-check", `Check ${venue} for real`, { hidden: [["venue", venue]], icon: "play" })])}`,
  });
}

/** `p-whsc-keep`: how long what it keeps stays, and when its disk is cleaned. */
export function settingsStays(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const title = "What it keeps", name = h.name;
  const hours = h.sandboxRetentionHours ?? null;
  const [idle, records] = ["PI_SANDBOX_IDLE_MINUTES", "PI_LOG_RETENTION_DAYS"].map((key) => ({ key, ...plainOf(view, h, key) }));
  const plain = (p, zero, unit) => ({ value: p.now === null ? null : `${p.now === "0" ? zero : plural(Number(p.now), unit)}${p.later ? ", its .env has changed" : ""}`, own: p.now !== null && p.now !== SHIPPED[p.key] });
  const disk = readOf(view).disk, known = disk && !disk.unread ? disk : null;
  const on = known === null ? null : markedDisk(known);
  const when = `${hrefOf("host-disk", { name })}#p-wdkc-xwhen`;
  const mark = (percent, gb, key) => (known === null ? { value: null } : { value: percent === 0 ? "off" : on === null ? markOf(percent, gb) : `${bytesWords(on.marks[key])} free`, own: percent !== DISK_MARKS_SHIPPED[key][0] || gb !== DISK_MARKS_SHIPPED[key][1] });
  const images = readOf(view).images ?? null, rows = list(images?.images);
  return wfCard({
    title,
    body: settingLines([
      { name: "Sandboxes", value: hours === null ? null : Number(hours) === 0 ? "none" : hoursText(hours), own: hours !== null && Number(hours) !== SANDBOX_HOURS_SHIPPED, href: "#p-whsc-f4" },
      { name: "A shell nobody uses", ...plain(idle, "never closes", "minute"), href: "#p-whsc-f4" },
      { name: "Run records", ...plain(records, "for ever", "day"), href: "#p-whsc-f4" },
      { name: "Cleans up below", ...mark(known?.settings.low, known?.settings.lowGb, "clean"), href: when },
      { name: "Starts no job below", ...mark(known?.settings.critical, known?.settings.criticalGb, "hold"), href: when },
      { name: "Images it may remove", value: images === null ? "read when you ask" : rows.length === 0 ? "none of yours here" : `${rows.filter((r) => r.adopted).length} of ${rows.length}`, own: rows.some((r) => r.adopted), href: "#p-whsc-f9" },
    ], { label: title }),
  });
}

/** `p-whsc-hold`: what is on it for its jobs: their image, the keys, the relay, and how this console reaches it. */
export function settingsHolds(view) {
  const h = machineOf(view);
  const valkey = readOf(view).own?.valkey ?? null;
  const address = valkey === null ? null : { name: "Valkey's address", value: Object.hasOwn(VALKEY_FINISHED_WORDS, valkey.finished ?? "") || valkey.listen === null ? "127.0.0.1 alone" : valkey.listen, own: valkey.listen !== null, href: "#p-whsc-f10" };
  const title = "What it holds";
  if (h === null) return address === null ? html`` : wfCard({ title, body: settingLines([address], { label: title }) });
  const offer = upgradeOfferOf(view, h), release = pullRelease(view, h);
  const keys = Array.isArray(h.credProviders) ? h.credProviders : null;
  const relay = h.modelRelay ?? null;
  const fence = plainOf(view, h, "PI_EGRESS");
  const data = view.data ?? {};
  const set = data.sandboxHosts?.hosts?.[h.name] ?? null, unread = Boolean(data.sandboxHostsProblem) || data.sandboxHostsUnread === true;
  return wfCard({
    title,
    body: html`${settingLines([
      { name: "Job image", value: h.version ? `${h.version}${offer === null ? "" : `, and ${offer.to} is out`}` : h.image ?? null, own: true, href: "#p-whsc-f8" },
      { name: "Model keys", value: keys === null ? null : keys.length === 0 ? "none" : keys.length > 3 ? `${keys.slice(0, 3).join(", ")} and ${keys.length - 3} more` : keys.join(", "), own: keys !== null && keys.length > 0, href: "#p-whsc-f8" },
      { name: "Its relay", value: relay === null ? null : relayStateText(relay, h), href: "#p-whsc-f8" },
      { name: "Jobs go through the proxy", value: fence.now === null ? null : `${fence.now === "0" ? "no" : "yes"}${fence.later ? ", its .env has changed" : ""}`, own: fence.now === "0", href: "#p-whsc-f7" },
      { name: "Terminal from here", value: unread ? null : set === null ? "not set" : set.target ? set.target : "this computer", own: set !== null, href: "#p-whsc-f5" },
      { name: "Metrics file", value: readOf(view).metrics === true ? "turn it on or off" : null, href: "#p-whsc-f6" },
      address ?? (passwordOf(view) === null || !view.data?.ownPasswords ? null : { name: "Its password for the queue", value: passwordOf(view) === "own" ? "its own" : "the shared one", own: passwordOf(view) === "own", href: "#p-whsc-f10" }),
    ], { label: title })}${acts([offer === null || release === null ? null : ask(view, "host-image-pull", `Pull ${release}`, { hidden: [["release", release]] })])}`,
  });
}
