/**
 * Settings > Backup, drawn calm (issue #1792, the WorkBackupCalm card): the days a machine can go back to, the copies there are, what
 * one holds, and behind a line each: a copy now, going back, the folder, the commands and how the last one went. The page of before
 * (issue #1322 and #1293 PR 11) had the same forms in one table; its table of every copy stands behind "All copies".
 *
 * WHAT IS NOT KNOWN IS SAID. A machine whose worker publishes nothing, one with no folder and one whose folder is not its own are three
 * things, and none of them is "no copy". Where Valkey did not answer, no machine is said to have none.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { canAct, clockHtml, dayText, deploymentUnread, exactTimeHtml, hostAskBlocked, hostAskOf, hostOperation, hostSettingForm, noMachineText, plural, settingHosts, timeHtml } from "./common.mjs";
import { wfCard } from "./automation-page.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { BACKUP_ENDING_WORDS, lastRunHtml, sizeText } from "../backup-words.mjs";

const DAY = 86_400_000;
/** The days the grid draws, today the last. */
export const BACKUP_DAYS = 14;
/** The copies the page itself has; the others stand in the table behind it. */
const COPIES_SHOWN = 3;
export const BACKUP_WORDS = Object.freeze({
  can: "What you can go back to",
  unread: "Which copies there are could not be read. Reload to try again.",
  none: "No copy yet.",
  noneKnown: "No copy that this page knows of. What it does not know stands above.",
  noHost: "No machine is known here.",
  noUndo: "There is no Undo. Back up now first, to keep what is there today.",
  keep: "keep it where only you can read it",
});

const nowOf = (view) => (Number.isFinite(view?.now) ? view.now : Date.now());
const operator = (view) => view?.role === "operator";
const published = (view) => view?.data?.updates?.backups ?? null;
const ownHost = (view) => settingHosts(view)[0] ?? null;
const hostsOf = (view) => {
  const own = ownHost(view);
  return [...new Set([...settingHosts(view), ...Object.keys(published(view) ?? {})])].sort((a, b) => (a === own ? -1 : b === own ? 1 : a.localeCompare(b)));
};
/** Whether the machines were not read, so that one may be missing here (issue #1741). */
const mayMiss = (view) => noMachineText(view, null) !== null;
/** An agent's copy says how the last one ended, and not whether it was a backup or a restore, what it held or which release made it. */
const opHeld = (last) => last !== null && last !== undefined && last.op === undefined;
const going = (rec) => rec?.last && (rec.last.state === "starting" || rec.last.state === "running");
/** The last backup that did not end well, where no whole copy was made since; null otherwise. */
function failedOf(rec) {
  const last = rec?.last;
  if (!last || last.op !== "backup" || !["failed", "refused", "unknown"].includes(last.state)) return null;
  const at = last.endedAt ?? last.at;
  return rec.backups.some((b) => b.at > at) ? null : { at, reason: last.reason, state: last.state };
}
/** Why it did not end well, in the few words a line has. The rest stands behind How the last one went. */
const SHORT = Object.freeze({ "jobs-running": "its jobs still ran", "drain-timeout": "its jobs still ran", interrupted: "it was cut short", "setup-busy": "a setup step held it", "folder-unsafe": "its folder is not its own" });
const whyShort = (f) => SHORT[f.reason] ?? BACKUP_ENDING_WORDS[f.reason]?.replace(/:.*$/, "") ?? "it did not end well";
const holds = (b, host) => `${b.from && b.from !== host ? `from ${b.from}, ` : ""}${b.scope === "full" ? `${host} with the queue` : `${host}, its own files`}, ${sizeText(b.bytes)}${b.withSessions ? ", with the talks" : ""}`;
const copiesOf = (view) => hostsOf(view).flatMap((host) => (published(view)?.[host]?.backups ?? []).map((b) => ({ host, b }))).sort((a, b) => b.b.at - a.b.at);
const copyHref = (host, b) => `${hrefOf("settings-backup", { back: host, copy: b.id })}#p-wbkc-put`;
/** Whether a press can reach the machine at all. Where it can't, its line leads to the part that says why. */
const reach = (view) => operator(view) && !view.readOnly;

/** Whether what is known of a machine's copies is all there is: a worker that says nothing, or a folder that is not its own, is neither. */
const allKnown = (rec) => rec !== undefined && !rec.dirUnsafe && !(rec.unsafe > 0);
/** The 14 days of one machine as marks: a copy, one that did not end well, or neither. A day nobody knows of has no mark. */
function daysHtml(host, rec, today) {
  if (rec === undefined || rec.dirUnsafe) return html`<span class="nd-ds" role="img" aria-label="${`${host}: which days have a copy is not known`}">${Array.from({ length: BACKUP_DAYS }, () => html`<i class="nd-d"></i>`)}</span>`;
  const dayOf = (ms) => Math.floor(ms / DAY);
  const good = new Set((rec?.backups ?? []).map((b) => dayOf(b.at)));
  const failed = failedOf(rec);
  const bad = failed === null ? null : dayOf(failed.at);
  const cells = Array.from({ length: BACKUP_DAYS }, (_, i) => today - BACKUP_DAYS + 1 + i);
  const made = cells.filter((d) => good.has(d)).map((d) => dayText(d * DAY, today * DAY));
  // The worker names its newest copies and counts the others, so the days before the oldest it names are not known.
  const from = rec.more > 0 && rec.backups.length > 0 ? Math.min(...rec.backups.map((b) => dayOf(b.at))) : -Infinity, older = cells.some((d) => d < from);
  // Of a copy that is left out nobody says the day here, so a day without another is not known either.
  const left = rec.unsafe > 0 && cells.some((d) => !good.has(d));
  const say = `${host}: ${made.length === 0 ? (left ? "no copy that can be used in these days" : "no copy in these days") : `a copy on ${made.join(", ")}`}${bad !== null && cells.includes(bad) ? `; one that did not end well on ${dayText(bad * DAY, today * DAY)}` : ""}${older ? `; the days before ${dayText(from * DAY, today * DAY)} are not known` : ""}${left ? "; a copy that is left out may be of another day" : ""}`;
  return html`<span class="nd-ds" role="img" aria-label="${say}">${cells.map((d) => (d === bad ? html`<i class="nd-d nd-d--bad">${ui.icon("cancel", { size: "sm" })}</i>` : good.has(d) ? html`<i class="nd-d nd-d--ok">${ui.icon("done", { size: "sm" })}</i>` : html`<i class="${d < from || left ? "nd-d" : "nd-d nd-d--no"}"></i>`))}</span>`;
}

/** A machine's words and its one button. */
function hostLine(view, host, rec) {
  const now = nowOf(view);
  const link = (label, icon, href) => (reach(view) ? ui.btn({ kind: ["sm"], label, icon, href }) : null);
  const make = (label, icon) => link(label, icon, `${hrefOf("settings-backup", { now: host })}#p-wbkc-now`);
  if (rec === undefined) return { words: "its worker says nothing of its copies" };
  if (going(rec)) return { words: html`${opHeld(rec.last) ? "a backup or a restore runs" : rec.last.op === "restore" ? "going back" : "backing up"} since ${clockHtml(rec.last.at, now)}` };
  const ask = hostAskOf(view, host, "backup") ?? hostAskOf(view, host, "restore");
  if (ask && !(Number.isFinite(rec.last?.at) && rec.last.at >= ask.at - 60_000)) return { words: html`asked ${timeHtml(ask.at, now)}; it says how it ended once it is back` };
  if (rec.dirUnsafe) return { words: "another account can change its folder, so its copies are left out", bad: true, button: link("What to do", "chev-r", `${hrefOf("settings-backup", { folder: host })}#p-wbkc-folder`) };
  if (!rec.dir) return { words: "keeps none", button: link("Choose a folder", "folder", `${hrefOf("settings-backup", { folder: host })}#p-wbkc-folder`) };
  const failed = failedOf(rec);
  if (failed !== null) return { words: html`${failed.state === "refused" ? "refused" : "failed"} ${timeHtml(failed.at, now)}: ${whyShort(failed)}`, bad: true, button: make("Try again", "rerun") };
  if (rec.backups.length === 0 && rec.unsafe > 0) return { words: `${plural(rec.unsafe, "copy", "copies")} left out: another account can change ${rec.unsafe === 1 ? "it" : "them"}`, bad: true, button: make("Back up now", "layers") };
  if (rec.backups.length === 0) return { words: "no copy yet", button: make("Back up now", "layers") };
  return { words: timeHtml(rec.backups[0].at, now), button: make("Back up now", "layers") };
}

/** `p-wbkc-can`: a line for each machine, its 14 days beside it. */
export function backupDays(view) {
  const hosts = hostsOf(view);
  if (published(view) === null) return wfCard({ title: BACKUP_WORDS.can, body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${BACKUP_WORDS.unread}</span></p>` });
  if (hosts.length === 0) return wfCard({ title: BACKUP_WORDS.can, body: html`<p class="wf-sys__l">${noMachineText(view, BACKUP_WORDS.noHost)}</p>` });
  const today = Math.floor(nowOf(view) / DAY);
  const days = Array.from({ length: BACKUP_DAYS }, (_, i) => (today - BACKUP_DAYS + 1 + i) * DAY);
  return wfCard({
    title: BACKUP_WORDS.can,
    sub: `${dayText(days[0], days.at(-1))} to ${dayText(days.at(-1), days.at(-1))}`,
    body: html`<div class="nd-k"><div class="nd-days" aria-hidden="true"><span></span><span class="nd-ds">${days.map((d) => html`<b>${new Date(d).getUTCDate()}</b>`)}</span><span></span></div><ul>${hosts.map((host) => {
      const rec = published(view)[host];
      const line = hostLine(view, host, rec);
      return html`<li><span class="nd-n"><b>${host}</b><small${line.bad ? html` class="nd-bad"` : null}>${line.words}</small></span>${daysHtml(host, rec, today)}<span class="nd-a">${line.button ?? null}</span></li>`;
    })}</ul></div>`,
  });
}

/** `p-wbkc-list`: the newest copies, each with the way back to it. */
export function backupCopies(view) {
  if (published(view) === null) return html``;
  const copies = copiesOf(view);
  const recs = hostsOf(view).map((host) => published(view)[host]), unsafe = recs.reduce((n, rec) => n + (rec?.unsafe ?? 0), 0);
  if (copies.length === 0) return wfCard({ title: "Go back to one", body: html`<p class="wf-sys__l">${recs.every(allKnown) && !mayMiss(view) ? BACKUP_WORDS.none : BACKUP_WORDS.noneKnown}</p>` });
  const now = nowOf(view);
  const all = hostsOf(view).reduce((n, host) => n + (published(view)[host]?.backups.length ?? 0) + (published(view)[host]?.more ?? 0), 0);
  const row = ({ host, b }) => ({
    mark: ui.icon("layers", { size: "sm" }),
    title: timeHtml(b.at, now),
    small: b.newer ? `made by a newer pi-dispatch than ${host} has` : holds(b, host),
    button: !reach(view) ? null : b.newer ? ui.btn({ kind: ["sm"], label: "Open Upgrade", href: hrefOf("upgrade") }) : ui.btn({ kind: ["sm"], label: html`Restore<span class="sr"> ${b.id} on ${host}</span>`, href: copyHref(host, b) }),
  });
  return wfCard({ title: "Go back to one", sub: String(all), body: html`${ui.lineList(copies.slice(0, COPIES_SHOWN).map(row), { say: true })}${all > COPIES_SHOWN ? html`<a class="cl-more" href="#p-wbkc-xall">${all - COPIES_SHOWN} more</a>` : null}${unsafe === 0 ? null : html`<p class="wf-sys__l">${plural(unsafe, "copy", "copies")} left out: another account can change ${unsafe === 1 ? "it" : "them"}.</p>`}` });
}

/** The machine that runs Valkey, as its own copies say; null where no copy says so. */
const queueHost = (view) => copiesOf(view).find(({ b, host }) => b.scope === "full" && (b.from ?? host) === host)?.host ?? null;

/** `p-wbkc-what`: what is in a copy. */
export function backupHolds(view) {
  const queue = queueHost(view);
  const line = (icon, title, words) => html`<li><span class="nd-i">${ui.icon(icon)}</span><span><b>${title}</b><small>${words}</small></span></li>`;
  return wfCard({ title: "What a copy holds", sub: BACKUP_WORDS.keep, body: html`<ul class="nd-h2">${line("fleet", "Each machine", "its settings, its secrets, its history and kept files")}${line("queue", queue === null ? "The machine with Valkey also" : `${queue} also`, "the queue: what waits, and what is asked")}</ul>` });
}

/** `p-wbkc-rest`: the ways on. */
export function backupRest(view) {
  const own = ownHost(view);
  const dir = view.data?.updates?.backupDir ?? { unread: true };
  const lasts = hostsOf(view).map((host) => published(view)?.[host]?.last).filter((l) => l && !going({ last: l })).sort((a, b) => (b.endedAt ?? b.at) - (a.endedAt ?? a.at));
  const last = lasts[0] ?? null;
  const took = last === null ? (mayMiss(view) || hostsOf(view).some((host) => published(view)?.[host] === undefined) ? "not known of every machine" : "none asked from here yet") : [last.state === "completed" ? null : "it did not end well", Number.isSafeInteger(last.stoppedSec) ? plural(last.stoppedSec, "second") : null, Number.isSafeInteger(last.entries) ? plural(last.entries, "file") : null].filter((w) => w !== null).join(", ") || (opHeld(last) ? `what it was is ${LEFT_OUT_TEXT}` : last.op === "restore" ? "a way back" : "a copy");
  const copies = copiesOf(view).length;
  return wfCard({ title: ui.REST_TITLE, body: html`${ui.ways([
    own === null || !operator(view) ? null : { icon: "folder", title: `Folder on ${own}`, small: dir.unread ? "not known" : dir.value ?? "not set", href: "#p-wbkc-folder" },
    copies === 0 ? null : { icon: "layers", title: "All copies", small: `${copies}, with what each holds`, href: "#p-wbkc-xall" },
    published(view) === null ? null : { icon: "clock", title: "How the last one went", small: took, href: "#p-wbkc-last" },
  ])}${operator(view) ? ui.fallback([["pi-dispatch", "backup", "<folder>"], ["pi-dispatch", "restore", "<folder>", "--check"], ["pi-dispatch", "restore", "<folder>"]]) : null}` });
}

// ---- what a line opens ----------------------------------------------------------------------------------------------------

const choice = (name, value, title, words, on) => html`<label class="op${on ? " op--on" : ""}"><input type="radio" name="${name}" value="${value}"${on ? html` checked` : null}><span><b>${title}</b><small>${words}</small></span></label>`;
/** What is done with the jobs that run there: the count where the snapshot has it. */
function jobsChoice(view, host) {
  const s = view.data?.snapshot ?? null;
  const n = Array.isArray(s?.active) && s.activeUnreachable !== true ? s.active.filter((j) => j.host === host).length : null;
  return html`<h3 class="wf-h3">${n === null ? "Jobs that run there" : n === 0 ? "No job runs there now" : `The ${plural(n, "job")} there`}</h3><div class="op-row">${choice("jobs", "drain", "Wait for them", "10 minutes at most", true)}${choice("jobs", "interrupt", "Cut them off", "some go on after it, others end", false)}</div>`;
}
const cancel = () => html`<a class="btn btn--sm btn--ghost" href="${hrefOf("settings-backup")}">Cancel</a>`;

/** `p-wbkc-now`: a copy now, of the machine its address names. */
export function backupNowPart(view) {
  const host = view.query?.now;
  if (!operator(view) || typeof host !== "string") return html``;
  if (published(view) === null) return wfCard({ title: "Back up now", end: cancel(), body: html`<p class="wf-sys__l">${BACKUP_WORDS.unread}</p>` });
  const rec = published(view)[host];
  if (rec === undefined || !hostsOf(view).includes(host)) return wfCard({ title: "Back up now", body: html`<p class="wf-sys__l">${host} keeps no copies that this page knows of. ${cancel()}</p>` });
  if (going(rec)) return wfCard({ title: "Back up now", body: html`<p class="wf-sys__l">Nothing else is started on ${host} until what runs there ends. ${cancel()}</p>` });
  if (!rec.dir || rec.dirUnsafe) return wfCard({ title: "Back up now", body: html`<p class="wf-sys__l">${host} has no folder for its copies that it can use. <a class="link" href="${`${hrefOf("settings-backup", { folder: host })}#p-wbkc-folder`}">Choose a folder</a></p>` });
  const self = host === ownHost(view);
  const steps = ui.stepRow([{ state: "pause", title: `${host} stops`, small: "once its jobs are done" }, { state: "layers", title: "It copies", small: "no job runs meanwhile" }, { state: "play", title: "It starts again", small: self ? "this page comes back too" : "its line says how it went" }]);
  const talks = html`<label class="nd-t"><input type="checkbox" name="sessions"><span><b>The talks of unfinished work too</b><small>it takes more room</small></span></label>`;
  const form = hostOperation(view, { action: "host-backup", host, label: `Back up ${host}`, icon: "layers", kind: ["sm", "primary"], fields: html`${jobsChoice(view, host)}${talks}`, argv: ["pi-dispatch", "backup", "<folder>"], cls: "wf-sys__l" });
  return wfCard({ title: "Back up now", end: cancel(), body: html`<p class="pg-say">Back up ${host} now?</p>${steps}${form}` });
}

/** `p-wbkc-put`: back to the copy its address names. What comes back with it is what the preview reads there. */
export function backupPut(view) {
  const host = view.query?.back;
  const id = view.query?.copy;
  if (!operator(view) || typeof host !== "string") return html``;
  if (published(view) === null) return wfCard({ title: "Restore", end: cancel(), body: html`<p class="wf-sys__l">${BACKUP_WORDS.unread}</p>` });
  const b = published(view)[host]?.backups.find((x) => x.id === id) ?? null;
  if (b === null) return wfCard({ title: "Restore", body: html`<p class="wf-sys__l">That copy is not on ${host} any more. ${cancel()}</p>` });
  if (b.newer) return wfCard({ title: "Restore", body: html`<p class="wf-sys__l">A newer pi-dispatch made this copy. <a class="link" href="${hrefOf("upgrade")}">Upgrade ${host} first</a></p>` });
  const form = hostOperation(view, { action: "host-restore", host, label: "See what comes back", icon: "eye", kind: ["sm", "primary"], hidden: [["backup", b.id]], fields: jobsChoice(view, host), argv: ["pi-dispatch", "restore", "<folder>"], cls: "wf-sys__l" });
  return wfCard({ title: "Restore", end: cancel(), body: html`<p class="pg-say">Take ${host} back to ${exactTimeHtml(b.at)}?</p><p class="wf-sys__l">${BACKUP_WORDS.noUndo}</p>${form}` });
}

/** `p-wbkc-folder`: where a machine keeps its copies. This console's own host has a form; any other sets it itself, since a copy holds its secrets. */
export function backupFolder(view) {
  if (!operator(view)) return html``;
  const own = ownHost(view);
  const asked = view.query?.folder;
  const host = typeof asked === "string" && hostsOf(view).includes(asked) ? asked : own;
  if (host === null) return html``;
  if (host !== own) return wfCard({ title: "Its folder", body: html`<p class="pg-say">Where does ${host} keep its copies?</p><p class="wf-sys__l">Open the console on ${host}, and set it on this page there. A copy holds its secrets, so no other machine chooses the place.</p>` });
  const dir = view.data?.updates?.backupDir ?? { unread: true };
  return wfCard({ title: "Its folder", sub: dir.unread ? "not known: the .env could not be read" : dir.value ?? "not set", body: html`<p class="wf-sys__l">A folder on ${own} that only its own account can change. Another machine names its own.</p>${hostSettingForm(view, { id: "up-backup-dir", key: "PI_BACKUP_DIR", host: own, label: "New folder for backups", restart: false, cls: "nd-one" })}` });
}

/** The last one as an agent's copy has it. */
const heldRunHtml = (last, now) => html`What was asked last ${going({ last }) ? "still runs" : last.state === "completed" ? "ended well" : "did not end well"}, ${timeHtml(last.endedAt ?? last.at, now)}. Whether it was a backup or a restore is ${LEFT_OUT_TEXT}.`;
/** `p-wbkc-last`: how the last one ended on each machine, whole. */
export function backupLast(view) {
  if (published(view) === null) return html``;
  const now = nowOf(view);
  const rows = hostsOf(view).map((host) => ({ host, last: published(view)[host]?.last ?? null })).filter((r) => r.last !== null);
  const silent = hostsOf(view).filter((host) => published(view)[host] === undefined);
  return wfCard({ title: "How the last one went", body: rows.length === 0 ? html`<p class="wf-sys__l">${silent.length > 0 ? `Not known: ${silent.join(", ")} says nothing of it.` : mayMiss(view) ? noMachineText(view) : "None was asked from the console yet."}</p>` : html`<ul class="wf-list">${rows.map((r) => html`<li><b>${r.host}</b>. ${opHeld(r.last) ? heldRunHtml(r.last, now) : lastRunHtml(r.last, now)}</li>`)}</ul>` });
}

/** `p-wbkc-xall`: every copy as a table, by machine, with what each holds. */
export function backupTable(view) {
  const copies = published(view) === null ? [] : copiesOf(view);
  if (copies.length === 0) return html``;
  const now = nowOf(view);
  const rows = hostsOf(view).filter((host) => (published(view)[host]?.backups ?? []).length > 0).flatMap((host) => {
    const rec = published(view)[host];
    const left = rec.unsafe > 0 ? `, ${rec.unsafe} left out: another account can change ${rec.unsafe === 1 ? "it" : "them"}` : "";
    return [{ group: `${host}${rec.more > 0 ? `, the newest ${rec.backups.length} of ${rec.backups.length + rec.more}` : ""}${left}` }, ...rec.backups.map((b) => ({ cells: [html`<b class="code">${b.id}</b>`, timeHtml(b.at, now), { html: html`<div class="up-line">${holds(b, host)}${view.role === "agent" ? `; its number of files and its release are ${LEFT_OUT_TEXT}` : `, ${plural(b.entries, "file")}, by ${b.release ? `pi-dispatch ${b.release}` : "a release not known"}`}</div>`, wide: true }, reach(view) ? { html: b.newer ? html`<span class="muted">Upgrade ${host} first</span>` : html`<a class="link" href="${copyHref(host, b)}">Restore<span class="sr"> ${b.id} on ${host}</span></a>`, wide: true } : ""] }))];
  });
  return wfCard({ title: "All copies", body: ui.tbl({ label: "Every copy on each machine", heads: ["Copy", "Made", "Holds", { label: "" }], rows, stack: true }) });
}

export const BACKUP_PANELS = [["p-wbkc-can", backupDays], ["p-wbkc-now", backupNowPart], ["p-wbkc-put", backupPut], ["p-wbkc-list", backupCopies], ["p-wbkc-what", backupHolds], ["p-wbkc-rest", backupRest], ["p-wbkc-folder", backupFolder], ["p-wbkc-last", backupLast], ["p-wbkc-xall", backupTable]];
export const BACKUP_LAYOUT = [{ cls: "calm", items: ["p-wbkc-can", "p-wbkc-now", "p-wbkc-put", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wbkc-list"] }, { cls: "nt-l", items: ["p-wbkc-what"] }] }, "p-wbkc-rest", { cls: "rg-part", items: ["p-wbkc-folder", "p-wbkc-last", "p-wbkc-xall"] }] }];
