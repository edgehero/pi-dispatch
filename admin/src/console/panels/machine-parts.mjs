/**
 * What a machine's two pages share (issue #1361, the WorkHostCalm and WorkHostSettingsCalm cards since #1715): which machine, why there is no row of it,
 * a request to its worker as a button, the one line that says why no request can be sent, and a card's one fold of commands.
 */
import { awayOf } from "../away-rows.mjs";
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import {
  HOSTS_UNREAD_TEXT, REGISTRY_PART_TEXT, canAct, deploymentUnread, hostAskBlocked, hostHistoryUnread, hostPartCase, hostsAsLastRead, hostsUnread, plural, registryReadInPart, timeHtml, unreadHostText, unreadHostsMore,
  unreadHostsOf, upgradeOfferOf, waitingFloor, waitingOf,
} from "./common.mjs";
import { act, doctorOf, fleetUnreadText, list, note, operatorOf } from "./fleet-parts.mjs";

/**
 * What stands where a machine's row does not hold a value. An agent's copy of a row leaves out what is an operator's or a viewer's to
 * read (issue #766, `agentReadProjection`), whether the machine published it or not, so it is never told "not published" or "none" of it.
 */
export const LEFT_OUT_TEXT = "not in an agent's read";
export const notSaid = (view) => (view.role === "agent" ? LEFT_OUT_TEXT : "not published");

export const nameOf = (view) => (typeof view?.query?.name === "string" ? view.query.name : "this machine");
/** Its registry row, or null. */
export const machineOf = (view) => view?.data?.host ?? list(view?.data?.snapshot?.hostBudgets).find((h) => h?.name === view?.query?.name) ?? null;
/** What this console read of it beside the snapshot (`machine-read.mjs`), or `{}`. */
export const readOf = (view) => view?.data?.machine ?? {};
export const settingsHref = (name) => hrefOf("host-settings", { name });

/** A value of several parts that reads as one line: a value's own box lays each part apart. */
export const line = (...parts) => html`<span>${parts}</span>`;
/** A fold of the one layout. */
export const fold = (title, sub, body, { open = false } = {}) => html`<details class="wf-fold"${open ? html` open` : null} data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
/** A row of a list that says one thing: its mark (or none), its words, and lines under them. */
export const said = (mark, title, lines = []) => html`<li>${mark ?? ui.mark()}<span><b>${title}</b>${lines.filter((l) => l !== null && l !== undefined).map((l) => html`<small>${l}</small>`)}</span></li>`;
/** One sentence of weight, with its mark. */
export const says = (tone, mark, body) => html`<p class="wf-say${tone === null ? "" : ` tone-${tone}`}">${mark}${mark === null ? null : " "}<span>${body}</span></p>`;

/**
 * Why no request can be sent to this machine from here, in one line of its card, or null: this console is read-only, the deployment was
 * not read, or its worker takes none. Null for a reader who is offered no change at all.
 */
export function askBlocked(view) {
  if (!operatorOf(view)) return null;
  if (view.readOnly) return "This console is read-only, so it changes nothing here.";
  if (deploymentUnread(view)) return "The deployment could not be read, so this page asks no machine for anything. Reload to try again.";
  const s = view.data?.snapshot;
  // No worker beats there: only this console's own machine is set up without one, by its setup child, where it may do that.
  if (machineOf(view) === null && !(view.data?.setupGranted === true && s?.doctorSelf === nameOf(view)) && noRow(view).kind !== "unread") return `No worker runs on ${nameOf(view)}, so nothing there can be asked.`;
  return hostAskBlocked(view, nameOf(view));
}
/** A request to this machine's worker as a button, or null where none can be sent. */
export const ask = (view, action, label, { hidden = [], ...options } = {}) => (canAct(view) && askBlocked(view) === null ? act(view, action, label, [["host", nameOf(view)], ...hidden], options) : null);
export const blockedNote = (view) => { const why = askBlocked(view); return why === null ? null : note(why); };
/**
 * The release whose job image is pulled for it: the one it may go to, else its own; null where it publishes none. A machine held for
 * its disk needs the image its worker runs on now, so there it is its own: with a newer one the hold would end, and its waiting jobs
 * would start on an image that is not there.
 */
export function pullRelease(view, h) {
  const release = (h?.consumerHealth?.hold ? null : upgradeOfferOf(view, h)?.to) ?? h?.version;
  return typeof release === "string" && UPGRADE_VERSION_RE.test(release) ? release : null;
}
/** Pull that release's job image, or the way to its Settings where which one is not known. */
export function pullImage(view) {
  const release = pullRelease(view, machineOf(view));
  if (release !== null) return ask(view, "host-image-pull", "Pull the job image", { hidden: [["release", release]], icon: "rerun" });
  return canAct(view) && askBlocked(view) === null ? html`<a class="link" href="${settingsHref(nameOf(view))}#p-whsc-f8">Its job image, in Settings</a>` : null;
}
/** The commands of a card's buttons, for a person on the machine: an operator's alone. */
export const byHand = (view, commands) => (operatorOf(view) && commands.length > 0 ? ui.fallback(commands, { host: `On ${nameOf(view)}, in its deployment folder.` }) : null);

/** When its newest run ended, off the runs read for the page, or null. */
export function lastRunAt(view) {
  const [record] = list(view.data?.hostHistory?.records);
  const at = record ? Date.parse(record.endedAt ?? record.startedAt ?? "") : NaN;
  return Number.isFinite(at) ? at : null;
}
/** How a retirement of it went, off its own record, or null for none. */
export const retiredOf = (view) => { const r = readOf(view).retired; return r && r.unread !== true ? r : null; };

/** What a step of a retirement (`RETIRE_STEPS`) was to do, where it failed. */
export const RETIRE_STEP_WORDS = Object.freeze({
  pause: "pausing its queue", wait: "waiting for its jobs", jobs: "the jobs in its line", worker: "stopping its worker", proxy: "its network proxy", timer: "its metrics timer", queue: "its own queue", keys: "what it published",
});
/**
 * Why this page has no row of the machine, `{ title, body, kind }`, each its own case (issues #844, #962, #1036, #1062): not read, read
 * in part, renamed, retired, gone, or a name nothing knows. Only a read that showed no row says that it is gone.
 */
export function noRow(view) {
  const s = view.data?.snapshot;
  const name = nameOf(view);
  const at = lastRunAt(view);
  const seen = at === null ? null : html` Its last run here ended ${timeHtml(at, view.now)}.`;
  if (!s) return { kind: "unread", title: "It was not read", body: fleetUnreadText(view) };
  if (hostsUnread(s)) return { kind: "unread", title: "It was not read", body: `${HOSTS_UNREAD_TEXT} Nothing here says whether ${name} is live, late or gone.` };
  const part = hostPartCase(s, name);
  if (part === "unread") return { kind: "unread", title: "Its row was not read", body: unreadHostText(s, name) };
  if (part === "unnamed") return { kind: "unread", title: "It was not read", body: `${REGISTRY_PART_TEXT} Nothing here says whether ${name} is live, late or gone.` };
  const r = retiredOf(view);
  // Not once another machine went by this name since: that one has a disk, a doctor result or a run of its own.
  const renamed = readOf(view).renamed ?? null;
  if (renamed !== null && (r === null || r.at < renamed.at) && (at === null || at <= renamed.at) && (readOf(view).disk ?? null) === null && doctorOf(s, name) === null) return { kind: "renamed", title: "It has another name now", body: html`It was renamed ${timeHtml(renamed.at, view.now)}, and goes by <a class="link" href="${hrefOf("host", { name: renamed.to })}">${renamed.to}</a>.${seen}` };
  if (r !== null && r.done) {
    const left = r.steps.filter((step) => step.state === "failed").map((step) => RETIRE_STEP_WORDS[step.step] ?? step.step);
    return { kind: "retired", title: "It retired", body: html`It left the fleet ${timeHtml(r.at, view.now)}${operatorOf(view) ? `, by ${r.by}` : ""}.${left.length > 0 ? ` Its worker could not take down ${left.join(", ")}, so that is left on the machine.` : ""}${seen}` };
  }
  // A queue of its own with jobs in line is a machine this deployment had, whatever else is left of it.
  const line = list(s.waiting?.byQueue).find((q) => q.goneHost === name && Number(q.inLine) > 0) ?? null;
  const known = at !== null || doctorOf(s, name) !== null || r !== null || line !== null;
  if (!known && s.doctorSelf === name) return { kind: "console", title: "No worker runs here", body: "This console does, and it reads the whole fleet from here." };
  // Only a line that was read says that none is there: a machine that is gone may be known by nothing else.
  const own = (queue) => queue === `pi-jobs@${name}`;
  const read = waitingOf(s) !== null && waitingFloor(s.waiting, own)?.unread !== true;
  // And a machine that is gone may have left nothing but its disk's record, its retirement or doctor's result.
  const left = [readOf(view).disk?.unread === true ? "its disk" : null, readOf(view).retired?.unread === true ? "whether it retired" : null, s.doctor?.unreachable ? "what doctor saw" : null].filter((x) => x !== null);
  if (!known && !hostHistoryUnread(view.data?.hostHistory)) return { kind: "unknown", title: read && left.length === 0 ? "No machine of that name" : "Not known here", body: `No worker published it, and no run names it.${read ? "" : " Whether jobs are in line for it alone was not read, so it may be a machine that is gone."}${left.length === 0 ? "" : ` Not read either: ${left.join(", ")}.`}${view.role === "agent" ? ` Whether one retired or was renamed is ${LEFT_OUT_TEXT}.` : ""}` };
  return { kind: "gone", title: awayOf(s, name) === null ? "It is gone" : "It does not answer", body: html`No row, so it stopped beating.${line === null ? null : ` ${plural(line.inLine, "job")} in line ${line.inLine === 1 ? "is" : "are"} for it alone; Retire moves ${line.inLine === 1 ? "it" : "them"}.`}${hostHistoryUnread(view.data?.hostHistory) ? " Its runs could not be read." : null}${seen}${r !== null && r.off === undefined ? " It was leaving the fleet and did not finish." : null}${readOf(view).retired?.unread === true ? " Whether it retired could not be read." : null}` };
}

/** Whether another machine's row than `h` may be missing or old: then only the rows that were read were compared. A read in part that names `h` alone read every other. */
export function othersInPart(view, h) {
  const s = view.data?.snapshot;
  if (!s || hostsUnread(s) || hostsAsLastRead(s)) return true;
  if (!registryReadInPart(s)) return false;
  const unread = unreadHostsOf(s);
  return unread.length === 0 || unreadHostsMore(s) > 0 || unread.some((u) => u.name !== h.name);
}

/** Why doctor's result of a machine says less than all it saw, or null (issue #1753): it was not read, or its list was cut short. Without one, what it does not name it did not find. */
export function doctorGap(view, name) {
  const s = view.data?.snapshot ?? null, d = s === null ? null : doctorOf(s, name);
  if (s === null || (d === null && (Boolean(s.doctor?.unreachable) || hostsUnread(s)))) return "doctor's result was not read";
  if (d?.unreadable) return "doctor ran, and its result cannot be read";
  return d !== null && Number(d.more ?? 0) > 0 ? "doctor's list was cut short" : null;
}
