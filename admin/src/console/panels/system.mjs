/**
 * System (issue #1714, the WorkSystemCalm card): is everything running, and if not, what do I press? What is wrong leads, each on a
 * line with its button; then what waits, the limits, the machines at a glance and what starts next. The rest stands one line away.
 *
 * THE PANELS, each `(view) -> SafeHtml`:
 *   - the headline (`systemHeadline`), under the title: running or paused, and how many problems;
 *   - `p-wsc-head`, at the head's end: Pause everything, Resume everything, as they apply;
 *   - `p-wsc-now`: only where the fleet starts nothing: a pause, a pause window, no worker, no machine that starts a job. With what
 *     waits meanwhile and the button that helps;
 *   - `p-wsc-look`, Needs a look: each problem, what it stops and its fix. The problems are Home's (`healthOf`): one list, so its
 *     line of health and this page never count differently. Under them what works again and refused work meanwhile (#1724).
 *     Not there where nothing is wrong, nothing was repaired and everything was read;
 *   - `p-wsc-line`, In line: the first jobs that wait, each with why and its one action;
 *   - `p-wsc-limits`: the money and the jobs of today and this week, and every limit that is full or past the soft hold;
 *   - `p-wsc-machines`: a line a machine, a square a slot;
 *   - `p-wsc-next`: the pauses that are on or start next, and the schedules that start next;
 *   - `p-wsc-rest`, The rest of it: a line each to what is one press away.
 * AND WHAT THOSE LINES OPEN, on this page, by its address (`#p-wsc-health`):
 *   - `p-wsc-health`: each machine's beat, doctor, own queue and pause, and what is wrong with its row;
 *   - `p-wsc-queues`: every job in line by its reason, and what each queue holds. A fold's id (`#wl-check`) is what other pages link;
 *   - `p-wsc-all`: every limit, the soft hold and what it refused, and the plans.
 *
 * THE ROLE RULE is `overview.mjs`'s: a viewer reads every count, reason and limit in the worker's closed vocabulary, never a
 * wait check's profile names or a task's title, and gets no form; an operator on a read-only console reads what an operator reads,
 * and gets no form. THE READ RULE is its too: a whole count, an empty sentence and a green state are drawn only over reads made whole.
 *
 * FOLDS. The page is live, and a panel is swapped whole. A fold here holds buttons and nothing a person types, so it is marked
 * `data-live-fold`: an open one does not hold its panel back (`script.mjs` `inUse`), and the swap keeps it open (`foldsIn`).
 */
import { consumerHealthText } from "@edgehero/pi-dispatch/consumer-health";
import { WAITING_DUE_GRACE_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { pauseRunEnd, windowStartAfter } from "@edgehero/pi-dispatch/pause-windows";
import { doctorHostsOf, doctorProblems, doctorStale } from "../../doctor-view.mjs";
import { usd2 } from "../../panel.mjs";
import { queueErrorsOf } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { explainWait, topReasons, waitActionsOf, waitContextOf, waitMoreHtml } from "../wait-words.mjs";
import {
  HOSTS_UNREAD_TEXT, NO_BEAT_READ, PAUSED_UNKNOWN_BUCKET, RUN_ID_RE, SCHEDULES_PART_TEXT, WAIT_BUCKETS, WAIT_BUCKET_WORDS, ageText, beatAgeOf,
  beatFresh, canAct, count, exactTimeHtml, hostsUnread, killSwitchUnreadForms, moneyHtml, overlayRefused, pausedStateUnknown, everyHostHolds, NO_MACHINE_STARTS,
  hostQueuesUnasked, queueErrorsText, registryPartText, registryReadInPart, rowLastSeen, schedulesShort, shownPath, snapshotMissingText, upgradeLeverCtx, usdText,
  WAITING_CUT_TEXT, waitBucketOf, waitingFloor, waitingPausedUnread, workersOnline, cancellable } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { awayRows } from "../away-rows.mjs";
import { repairedLines } from "./fault.mjs";
import { wfCard } from "./frame.mjs";
import { homePlansLine } from "./home.mjs";
import { planWatch } from "./plan-watch.mjs";
import { jobTitle, machineLine, rowSlots, sharedWays, takesJobs, unknownSlotWords, waitIcon } from "./fleet-parts.mjs";
import {
  BEAT_NOT_READ_WORDS, CAPS_EMPTY_TEXT, COUNT_WINDOWS_UTC_TEXT, FREE_SLOT_TEXT, HOSTS_DOCTOR_UNREAD_TEXT, HOSTS_EMPTY, HOST_NO_EXPIRY_TEXT,
  JOBS_UNREAD_TEXT, JOBS_UNREAD_WORDS, LAST_SEEN_WORDS, NOT_BEATING_WORDS, NO_DOCTOR_TEXT, REGISTRY_UNREAD_TEXT, STALE_BEATS_TEXT,
  UNREAD, WAITING_EMPTY, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM, activeUnread, activeUnreadText, ageWords, countStatus, healthOf, hostQueueOf,
  hostSkewText, hostsOf, hrefTo, jobIdHtml, projectId, projectSlot, queueLabel, runHref, spendTodayFacts, timeOrNull, waitingOf, waitingSentence,
} from "./overview.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const SYSTEM_WORDS = Object.freeze({
  problems: "Needs a look",
  again: "Works again",
  noProblems: "No problem in what was read.",
  allGood: "all good",
  machines: "Machines",
  health: "Health, queues and pauses",
  line: "In line",
  next: "Next",
  startsNone: "No schedule has a start planned.",
  pausesNone: "No pause starts within a week.",
  pausesMore: "Also paused now",
  pausesUnread: "The pause windows could not be read, so the next pause is not known.",
  pausesInvalid: "The pause windows file does not load, so the next pause is not known.",
  windowHolds: "The pause window holds new jobs on a repository or a folder, also one a person starts, and what a dispatcher does next. It stops no running job and no always-on automation.",
  windowsUnread: "The pause windows could not be read, so whether one is on now is not known.",
  windowsInvalid: "The pause windows file does not load, so whether one is on now is not known.",
  queues: "What each queue holds",
  byReason: "In line, by reason, and what each queue holds",
  limits: "Limits",
  allLimits: "All limits",
  scopedUnread: "The limits of single projects, repositories and folders could not be read, so none is drawn.",
  scopedInvalid: "The scoped limits file does not load, so its limits are not drawn.",
  scopedCounts: "Not every counter of a single limit could be read; such a limit says not known.",
  softHoldDollars: "Dollar caps refuse at the cap.",
  pause: "Pause everything",
  resume: "Resume everything",
  bothText: "Not every queue's state was read, so both Pause and Resume are offered.",
});

/** The most problems, jobs in line and machines the page draws before a line counts the rest. */
export const LOOK_MAX = 5;
export const LINE_MAX = 5;
export const MACHINES_MAX = 8;
/** The most jobs one reason's fold lists before it counts the rest, and the most schedules Scheduled next names. */
export const WAITLIST_ROWS_MAX = 5;
export const SCHEDULED_MAX = 3;
/** The most paused scopes Scheduled next names outside its fold; everything's own pause is always the first. */
export const PAUSED_MAX = 3;

const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const capFirst = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const line = (body) => html`<p class="wf-sys__l">${body}</p>`;
/** A fold of this page (see the header): its title is what the live swap knows it by, so no two of one card share one. */
const fold = (title, sub, body, id = null) => html`<details class="wf-fold"${id === null ? null : html` id="${id}"`} data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;

/** A card drawn from the snapshot; with none, the sentence that says why, and `unread(view)` under it where a card has one. */
function systemPanel(title, render, { unread = null } = {}) {
  return (view) => {
    const s = view?.data?.snapshot;
    if (!s) return wfCard({ title, body: html`${line(snapshotMissingText(view))}${unread === null ? null : unread(view)}` });
    return render(s, view);
  };
}

// ---- the state in a sentence ---------------------------------------------------------------------------------------------

/**
 * What a partial pause holds, for the state's sentence: how many queues, never their names ("the shared queue and 2
 * host queues"). A host's queue is named by its host, up to 64 characters, and the head has no room for a list of them;
 * What each queue holds names every paused queue.
 */
function pausedText(s) {
  const paused = (Array.isArray(s?.queueCounts) ? s.queueCounts : []).filter((x) => x?.paused === true && typeof x.queue === "string");
  const hosts = paused.filter((x) => x.queue.indexOf("@") > 0).length;
  const parts = [...(paused.length > hosts ? ["the shared queue"] : []), ...(hosts > 0 ? [plural(hosts, "host queue")] : [])];
  return parts.length > 0 ? parts.join(" and ") : "some queues";
}

/**
 * Whether the fleet runs, in a word or two, with whether that is good: what the queues that were read say, then what the
 * pause windows do (`pausesOf`). A person's pause of a queue is the stronger state, so it leads where both hold; a window over
 * everything leads where no queue is paused, and one over less is Scheduled next's alone. Windows nobody could read may
 * hold everything, so "Running" is not said over them.
 */
function fleetState(s, pauses) {
  const q = s.queue ?? {};
  const unknown = pausedStateUnknown(s);
  const window = everythingPaused(pauses);
  if (q.pausedState) return { word: unknown ? "Every queue that was read is paused" : "Paused", ok: false };
  if (q.pausedPartial) return { word: `Part paused: ${pausedText(s)}`, ok: false };
  if (window !== null) return { word: html`${pausedNowWords(window)} ${pauseEndHtml(window)}`, ok: false, window: true };
  if (unknown) return { word: "No queue that was read is paused", ok: false };
  if (everyHostHolds(s)) return { word: NO_MACHINE_STARTS, ok: false, full: true };
  return pauses.read ? { word: "Running", ok: true } : { word: "No queue is paused", ok: false };
}

/** How many problems, as the headline says it after the state: a floor where a read behind the list was not made. */
function problemsWords(health, state) {
  const n = health.problems.length;
  if (health.unread.length > 0) return n === 0 ? ", and not everything was read" : `, with at least ${plural(n, "problem")}`;
  // Disks that are nearly full are a problem, so "all good" is never said behind them, nor over a fleet that starts nothing.
  if (n === 0) return state.ok ? `, ${SYSTEM_WORDS.allGood}` : "";
  return `, with ${plural(n, "problem")}`;
}

/** What runs, what waits and the day's spend: each a number, a floor, or that it is not known; never a 0 nobody read. */
function stateFacts(s, view) {
  const active = Array.isArray(s.active) ? s.active.length : 0;
  const runs = activeUnread(s) ? (active === 0 ? "what runs is not known" : `at least ${plural(active, "job")} ${active === 1 ? "is" : "are"} running`) : active === 0 ? "nothing is running" : `${plural(active, "job")} ${active === 1 ? "is" : "are"} running`;
  const w = waitingOf(s);
  const cut = w !== null && waitingFloor(w) !== null;
  const n = w === null ? 0 : w.rows.length;
  const waits = w === null || (cut && n === 0) ? "what waits is not known" : n === 0 ? "nothing is in line" : `${cut ? "at least " : ""}${count(n)} ${n === 1 ? "is" : "are"} in line`;
  const { amount } = spendTodayFacts(s, view);
  const spent = amount === null
    ? "today's spend is not known"
    : amount.cap !== null
      ? html`${moneyHtml(amount.micros, { spent: true })} of today's ${moneyHtml(amount.cap)} is spent or held`
      : html`${moneyHtml(amount.micros, { spent: true })} is spent today`;
  return html`${capFirst(runs)}, ${waits}, and ${spent}.`;
}

/** Everything the headline and `p-wsc-now` say of the fleet as a whole, read once: both draw the same state. */
function stateOf(s, view) {
  const pauses = pausesOf(s, view);
  const state = fleetState(s, pauses);
  const none = workersOnline(s).none;
  const queuePaused = Boolean(s.queue?.pausedState || s.queue?.pausedPartial);
  // With no worker online a window over everything never leads: it is said after the lead, once, by the same words.
  const queueLeads = queuePaused || (pausedStateUnknown(s) && state.window !== true);
  return { pauses, state, none, window: everythingPaused(pauses), lead: none ? `${queueLeads ? state.word : "Nothing runs"}: no worker is online` : state.word };
}

/** The line under the title: "Running, with 3 problems." */
export function systemHeadline(view) {
  const s = view?.data?.snapshot;
  if (!s) return html`<b>Not known.</b> ${snapshotMissingText(view)}`;
  const { state, lead } = stateOf(s, view);
  return html`${lead}${problemsWords(healthOf(s, view), state)}.`;
}

/** The kill switch, by Fleet's rule (`panels/fleet.mjs`): Pause unless the whole fleet is paused, Resume once any of it is,
 * and both whenever some queue's state is not known (issue #1035, `pausedStateUnknown`). */
function killSwitch(s) {
  const q = s.queue ?? {};
  const unknown = pausedStateUnknown(s);
  return { pause: !q.pausedState || unknown, resume: Boolean(q.pausedState || q.pausedPartial || unknown), unknown };
}
const pauseForm = (kind) => ui.actForm({ action: "fleet-pause", label: SYSTEM_WORDS.pause, kind, icon: "pause", slotTo: "p-wsc-now" });
const resumeForm = (kind) => ui.actForm({ action: "fleet-resume", label: SYSTEM_WORDS.resume, kind, icon: "play" });

/** `p-wsc-head`: Pause everything. Resume everything stands with what is paused (`p-wsc-now`). */
export function systemHead(view) {
  const s = view?.data?.snapshot;
  return s && canAct(view) && killSwitch(s).pause ? pauseForm([]) : null;
}

/**
 * `p-wsc-now`: that the fleet starts nothing, or not all of it, and why, with what waits meanwhile and the button that helps. Nothing
 * where it runs. With no snapshot read at all, why, and the kill switch, which works without one.
 */
export function systemNow(view) {
  const s = view?.data?.snapshot;
  if (!s) return canAct(view) ? wfCard({ title: SYSTEM_WORDS.pause, body: html`${line(snapshotMissingText(view))}${killSwitchUnreadForms(view)}` }) : null;
  const { pauses, state, none, window, lead } = stateOf(s, view);
  const { resume, unknown } = killSwitch(s);
  if (!none && state.ok && window === null) return null;
  const windows = window !== null
    ? html`${none || state.window !== true ? html`${pausedNowWords(window)} ${pauseEndHtml(window)}. ` : null}${SYSTEM_WORDS.windowHolds}`
    : pauses.read ? null : s.pauseWindows?.invalid ? SYSTEM_WORDS.windowsInvalid : SYSTEM_WORDS.windowsUnread;
  const fleet = hrefTo(view, "fleet");
  const settings = window === null || !canAct(view) ? null : hrefTo(view, "settings-defaults");
  const acts = [
    resume && canAct(view) ? resumeForm(["paid"]) : null,
    none && fleet !== null ? ui.btn({ kind: ["sm"], label: "Open Fleet", href: fleet }) : null,
    settings === null ? null : ui.btn({ kind: ["sm"], label: "Change the pause", href: `${settings}#p-wdfc-xwin` }),
  ].filter((x) => x !== null);
  return ui.banner({
    status: none ? "failed" : "attention", icon: state.full === true || none ? null : "pause", title: lead, block: true,
    body: html`<p>${stateFacts(s, view)}</p>${windows === null ? null : html`<p>${windows}</p>`}${unknown && canAct(view) ? html`<p>${SYSTEM_WORDS.bothText}</p>` : null}`,
    actions: acts.length === 0 ? null : html`${acts}`,
  });
}

// ---- Needs a look --------------------------------------------------------------------------------------------------------

/** One problem on a line: what it is, what it stops (its reason, or what its doctor found first), and its fix, a link or a preview. */
function problemRow(item, operator) {
  const why = item.small ?? (typeof item.lead === "string" && item.lead !== "" ? item.lead : typeof item.why === "string" ? `${capFirst(item.why)}.` : null);
  // The fix in words is an operator's: a doctor's names the command it takes.
  const todo = operator && item.kind === "doctor" && typeof item.todo === "string" ? capFirst(item.todo) : null;
  return { mark: item.mark ?? ui.mark("fix"), title: item.title, small: why === null && todo === null ? null : html`${why}${why !== null && todo !== null ? " " : null}${todo}`, href: typeof item.rowHref === "string" ? item.rowHref : null, button: item.acts ?? null };
}

/**
 * Needs a look: Home's problems (`healthOf`), the first `LOOK_MAX` of them, and under them what of the machines was not read, each
 * by name: a beat that looks stale while its worker is connected, a registry or a queue that did not answer. Nothing at all where
 * nothing is wrong and everything was read: the headline says so.
 */
export function systemLook(view) {
  const s = view?.data?.snapshot;
  if (!s) return null;
  const { problems, unread } = healthOf(s, view);
  const w = workersOnline(s);
  const registry = !s.queue?.fleetDegraded ? null : registryText(s);
  const others = unread.filter(({ key }) => key !== "registry").map(({ label }) => label);
  const notes = [
    w.staleBeats ? STALE_BEATS_TEXT : null,
    registry,
    queueErrorsText(s),
    others.length === 0 ? null : `Not read: ${others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]}`}, so a problem may be missing.`,
  ].filter((n) => n !== null);
  // Issue #1746: a plan that is nearly full or may stop is no problem yet, so it stands under them and is in no number.
  const plans = s.subscriptionAuth ? planWatch(view) : [];
  // Issue #1724: what works again since its reader last saw what is wrong, with the work it refused. It is no problem, so nothing counts it.
  const again = repairedLines({ ...view, now: view.now ?? view.data?.now });
  if (problems.length === 0 && notes.length === 0 && plans.length === 0 && again.length === 0) return null;
  const more = problems.length - LOOK_MAX;
  const all = hrefTo(view, "parked", { kind: "do" });
  return wfCard({
    title: problems.length === 0 && notes.length === 0 && plans.length === 0 ? SYSTEM_WORDS.again : SYSTEM_WORDS.problems,
    body: html`${problems.length > 0 ? ui.lineList(problems.slice(0, LOOK_MAX).map((it) => problemRow(it, view.role === "operator")), { say: true }) : plans.length > 0 || notes.length === 0 ? null : line(SYSTEM_WORDS.noProblems)}${more <= 0 ? null : all === null ? line(`${count(more)} more.`) : html`<a class="cl-more" href="${all}">${count(more)} more</a>`}${plans.length === 0 ? null : ui.lineList(plans.map((row) => ({ mark: ui.icon("clock", { size: "sm" }), title: row.title, small: row.small, href: row.href })), { say: true })}${ui.lineList(again, { say: true })}${notes.map(line)}`,
  });
}

// ---- Machines ------------------------------------------------------------------------------------------------------------

/** A host's slot dots, named for a screen reader; none for a host whose slots are not known (`rowSlots`). */
const slotDots = (name, sl) =>
  sl.unknown !== null
    ? ui.slots({ label: `${name}: ${unknownSlotWords(sl.unknown)}` })
    : ui.slots({ run: sl.run, hold: sl.hold, free: sl.free, label: `${name}: ${count(sl.run)} running, ${count(sl.hold)} held, ${sl.total === null ? "slots not published" : `${count(sl.free)} free`}` });

/** What a host's slots say in words: free, full, or one held by a job that is gone. */
function slotsSay(sl) {
  if (sl.unknown !== null) return { text: unknownSlotWords(sl.unknown), tone: "attention" };
  const free = sl.total === null ? "slots not published" : sl.free > 0 ? `${count(sl.free)} free` : "full";
  if (sl.hold > 0) return { text: `${plural(sl.hold, "slot")} held by ${sl.hold === 1 ? "a job that is" : "jobs that are"} gone, ${free}`, tone: "attention" };
  return { text: capFirst(free), tone: null };
}

/** The slots in use of every host's, for the card's head: a floor with no total where one host's are not known. */
function slotsWords(slots) {
  const used = slots.reduce((a, sl) => a + sl.run + sl.hold, 0);
  if (slots.some((sl) => sl.unknown !== null)) return used > 0 ? `at least ${plural(used, "slot")} busy` : "busy slots not known";
  const total = slots.every((sl) => sl.total !== null) ? slots.reduce((a, sl) => a + sl.total, 0) : null;
  return total === null ? `${plural(used, "slot")} busy` : `${count(used)} of ${plural(total, "slot")} busy`;
}

const say = (body, tone = null, glyph = "attention") => html`<p class="wf-mach__say${tone === null ? "" : ` tone-${tone}`}">${tone === null ? null : ui.icon(glyph, { size: "sm" })}<span>${body}</span></p>`;

/** A host's doctor in one line: the first failing check with its age, the warnings, or the passes. */
function doctorLine(s, name) {
  if (!s?.doctor || s.doctor.unreachable) return null;
  const row = doctorHostsOf(s).find((r) => r.name === name) ?? null;
  if (row === null) return say(NO_DOCTOR_TEXT);
  if (row.unreadable) return say("Its doctor result cannot be read", "attention");
  const stale = doctorStale(row) ? ", stale" : "";
  const old = Number.isSafeInteger(row.ageMs) ? `, ${ageWords(row.ageMs)} old` : "";
  const fail = doctorProblems(row).find((c) => c.level === "fail") ?? null;
  const c = row.counts ?? {};
  if (fail !== null || (Number.isSafeInteger(c.fail) && c.fail > 0)) {
    const others = (Number.isSafeInteger(c.fail) ? c.fail : 1) - 1;
    return say(`Doctor: ${fail?.label ?? "a check fails"}${others > 0 ? ` and ${plural(others, "more failing", "more failing")}` : ""}${old}${stale}`, "failed", "failed");
  }
  if (Number.isSafeInteger(c.warn) && c.warn > 0) return say(`${plural(c.warn, "doctor warning")}${stale}`, "attention");
  return say(`Doctor: ${count(Number.isSafeInteger(c.ok) ? c.ok : 0)} passing${stale}`, "ok", "done");
}

/** How many of a host's jobs wait in a paused sandbox for a person's answer (issue #1567), by a list of them that is known. */
const waitsOn = (h, sl) => (sl.unknown === null && Array.isArray(h.jobs) ? h.jobs.filter((j) => j?.w === true).length : 0);

/** That such jobs hold no slot, under the slots that do not count them, with the way to them for an operator, whose page that is. */
function waitsLine(view, n) {
  if (n === 0) return null;
  const words = `${plural(n, "sandbox", "sandboxes")} ${n === 1 ? "waits" : "wait"} for an answer and ${n === 1 ? "holds" : "hold"} no slot`;
  return say(view.role === "operator" ? html`<a class="link" href="${hrefOf("sandboxes")}#p-wsbc-paused">${words}</a>` : words);
}

/** A host's own queue: not started and running. Its queue counts a job that waits for an answer as running, so that is said where there is one. */
function hostQueueLine(q, waits = 0) {
  if (q === null) return null;
  const c = q.counts ?? {};
  const n = (k) => (Number.isSafeInteger(c[k]) && c[k] > 0 ? c[k] : 0);
  return say(html`Its own queue, <span class="code">${queueLabel(q.queue)}</span>: ${q.paused ? "paused, " : ""}${count(n("waiting") + n("prioritized") + n("delayed") + n("paused"))} waiting, ${count(n("active"))} running${waits > 0 && n("active") > 0 ? ", the ones that wait for an answer included" : ""}`);
}

/** A host's pause: its own queue's pause or resume, drawn only for a queue the snapshot counts. */
function hostPause(q, name) {
  if (q === null) return null;
  return q.paused
    ? ui.actForm({ action: "queue-resume", hidden: [["queue", q.queue]], label: `Resume ${name}`, kind: ["sm", "paid"], icon: "play" })
    : ui.actForm({ action: "queue-pause", hidden: [["queue", q.queue]], label: `Pause ${name}`, kind: ["sm", "danger"], icon: "pause" });
}

/** A host's venues as the registry publishes them (`backends.blessed`), the default first. */
function venuesText(h) {
  const blessed = Array.isArray(h?.backends?.blessed) ? h.backends.blessed.filter((v) => typeof v === "string") : null;
  if (blessed === null) return "venues not published";
  return blessed.length === 0 ? "no venue" : blessed.join(", ");
}

/**
 * Machines' count, saying what it counts (`workersOnline`): "as last seen" for
 * a registry that could not be read; with no registry row, the workers BullMQ sees connected (its own list, no beat in
 * it), or none registered where it cannot say; else the hosts that beat, and where that is not every registered host
 * or BullMQ sees more connected, all three: "3 registered, 1 beating, 3 connected".
 */
function workersText(s, w) {
  if (w.online === null) return "as last seen";
  // A registry read in part (issue #1062): the rows it read that beat, a floor.
  if (w.atLeast === true) return w.online > 0 ? `at least ${count(w.online)} beating` : NO_BEAT_READ;
  // The registry's rows as `workersOnline` and `resolveWorkerCount` count them (`count` is their number when there are any).
  const rows = Array.isArray(s.hostBudgets) ? s.hostBudgets.length : 0;
  if (rows === 0) return Number.isSafeInteger(s.queue?.workers) && s.queue.workers >= 0 ? `${count(s.queue.workers)} connected` : "none registered";
  if (w.online === rows && !w.staleBeats) return `${count(w.online)} beating`;
  return `${count(rows)} registered, ${count(w.online)} beating${w.staleBeats ? `, ${count(w.connected)} connected` : ""}`;
}

/** Everything that is wrong with one machine's row, in its order: its queue or its jobs not read, a clock that is out, a row that never leaves. */
function machineNotes(s, view, h, sl, errored) {
  const own = errored.get(h.name) ?? null;
  const skew = hostSkewText(h);
  const said = slotsSay(sl);
  return [
    said.tone === null ? null : say(said.text, said.tone),
    // Issue #1422: nothing is paused, and it starts nothing: its disk is why its free slots stay free.
    h.consumerHealth?.hold ? say(consumerHealthText(h.consumerHealth), "attention") : null,
    own === null ? null : say(html`<span class="code">${queueLabel(own.queue)}</span> not read (Valkey answered ${own.error})`, "attention"),
    h.jobsUnreadable === true ? say(JOBS_UNREAD_TEXT, "attention") : null,
    skew === null ? null : say(skew, "attention"),
    h.noExpiry === true ? say(HOST_NO_EXPIRY_TEXT, "attention") : null,
  ].filter((n) => n !== null);
}

const hostRows = (s) => hostsOf(s).map((h) => ({ h, lastSeen: rowLastSeen(s, h), sl: rowSlots(s, h) }));
const erroredHosts = (s) => new Map(queueErrorsOf(s).filter((e) => e.queue.indexOf("@") > 0).map((e) => [e.queue.slice(e.queue.indexOf("@") + 1), e]));

/** What is said of a registry that was not read whole: nothing of it, a part, or not this time. */
const registryText = (s) => (hostsUnread(s) ? HOSTS_UNREAD_TEXT : registryReadInPart(s) ? registryPartText(s) : REGISTRY_UNREAD_TEXT);
/** Why no machine is drawn: none was read, or none is there. */
const noMachineText = (s) => (s.queue?.fleetDegraded ? registryText(s) : awayRows(s).length > 0 ? "No machine answers." : HOSTS_EMPTY.body);

/**
 * Machines: a line each, its slots as squares, and a mark where something is wrong with its row, which Health says in words. Its slots
 * follow one rule (`rowSlots`): none is drawn free from a registry nobody read this tick.
 */
export const systemMachines = systemPanel(SYSTEM_WORDS.machines, (s, view) => {
  // Issue #1734: a machine that does not answer has no slot to give, so it is not drawn and not counted. Needs a look has it.
  const away = awayRows(s).map((row) => row.name);
  const hosts = hostRows(s).filter(({ h }) => !away.includes(h.name));
  const errored = erroredHosts(s);
  const rows = hosts.slice(0, MACHINES_MAX).map(({ h, sl }) => {
    return machineLine(h.name, sl, { wrong: machineNotes(s, view, h, sl, errored).length > 0, takes: takesJobs(s, h), href: hrefTo(view, "host", { name: h.name }) });
  });
  const fleet = hrefTo(view, "fleet");
  const more = hosts.length - rows.length;
  const notes = [
    rows.length > 0 || away.length > 0 ? null : noMachineText(s),
    away.length === 0 ? null : `${away.length === 1 ? away[0] : `${count(away.length)} machines`} ${away.length === 1 ? "does" : "do"} not answer, and ${away.length === 1 ? "its" : "their"} slots are not counted.`,
    activeUnread(s) ? activeUnreadText(s, Array.isArray(s.active) ? s.active.length : 0) : null,
  ].filter((n) => n !== null);
  return wfCard({
    title: SYSTEM_WORDS.machines,
    sub: hosts.length === 0 ? workersText(s, workersOnline(s)) : slotsWords(hosts.map(({ sl }) => sl)),
    end: fleet === null ? null : html`<a class="link" href="${fleet}">Fleet</a>`,
    body: html`${rows.length > 0 ? html`<ul class="mrow">${rows}</ul>` : null}${more <= 0 ? null : fleet === null ? line(`${count(more)} more.`) : html`<a class="cl-more" href="${fleet}">${count(more)} more</a>`}${notes.map(line)}`,
  });
});

/** `p-wsc-health`, behind its line: each machine's venues, beat, doctor, own queue and that queue's pause, and what is wrong with its row. */
export const systemHealth = systemPanel(SYSTEM_WORDS.health, (s, view) => {
  const act = canAct(view);
  const errored = erroredHosts(s);
  const rows = hostRows(s).map(({ h, lastSeen, sl }) => {
    const age = beatAgeOf(h);
    const hq = hostQueueOf(s, h.name);
    const beat = lastSeen ? ui.dot("idle", { label: BEAT_NOT_READ_WORDS }) : ui.dot(beatFresh(h) ? "ok" : "attention", { label: beatFresh(h) ? "beating" : "beat late" });
    return html`<li class="wf-mach"><span class="wf-mach__n">${beat}<b>${h.name}</b><small>${venuesText(h)}, ${lastSeen ? LAST_SEEN_WORDS : age === null ? "beat unknown" : `beat ${ageText(age)} ago`}</small></span>${slotDots(h.name, sl)}${act ? hostPause(hq, h.name) : null}${machineNotes(s, view, h, sl, errored)}${waitsLine(view, waitsOn(h, sl))}${doctorLine(s, h.name)}${hostQueueLine(hq, waitsOn(h, sl))}</li>`;
  });
  return wfCard({
    title: SYSTEM_WORDS.health, sub: workersText(s, workersOnline(s)),
    body: html`${rows.length > 0 ? html`<ul class="wf-machs">${rows}</ul>` : line(noMachineText(s))}${s.doctor?.unreachable ? line(HOSTS_DOCTOR_UNREAD_TEXT) : null}`,
  });
});

// ---- In line -------------------------------------------------------------------------------------------------------------

/** A wait check's last answer, in words (the worker's `WAIT_ANSWERS`). */
const ANSWER_WORDS = Object.freeze({ go: "met", hold: "not yet", fault: "fault", refuse: "refused", unclear: "unclear" });

/** The registry's orphan entries (a job gone, its slot still held) per host name. */
function orphansByHost(s) {
  const out = new Map();
  for (const h of hostsOf(s)) {
    const held = (Array.isArray(h.jobs) ? h.jobs : []).filter((j) => j?.o === true && typeof j.id === "string").map((j) => j.id);
    if (held.length > 0) out.set(h.name, held);
  }
  return out;
}

/** Whether a row waits for its host's slot while a job that is gone holds one there (the timeline's arrow, too). */
const heldSlot = (row, orphans) => row.bucket === "slot" && (row.why === "host-slot" || row.why === "host-budget") && typeof row.host === "string" && orphans.has(row.host);

/** A trigger's Edit link: its Edit tab (issue #1359) by its name once that page exists, Configuration until then. */
const editTrigger = (view, index) => ui.btn({ kind: ["sm"], label: "Edit", href: hrefTo(view, "trigger-edit", { index }, "config") });

/** The triggers file's index of the cron trigger whose scheduler minted `jobId` (the snapshot's `triggers`), or null. */
function schedulerTriggerOf(s, jobId) {
  const run = ui.schedulerRunOf(jobId);
  const t = run !== null && Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers.find((x) => x?.type === "cron" && x.id === run.scheduler) : null;
  return Number.isSafeInteger(t?.index) ? t.index : null;
}

/** The row's own lever (issue #1336, #1337, #1339), the first `waitActionsOf` names, or null. */
const rowLever = (row, view = null) => waitActionsOf(row, view ? upgradeLeverCtx(view) : {})[0] ?? null;

/** A lever as its button: Start now is paid (it may start a run that spends), Clear cooldown is not. */
const leverForm = (lever) => ui.actForm({ action: lever.action, hidden: lever.fields, label: lever.label, kind: ["sm"], icon: lever.action === "start-now" ? "play" : null });

/**
 * A waiting row's one action, an operator's (see the panel's docblock), or null. A scheduler's next run (in line once it
 * is overdue) is one the queue refuses to remove, so it gets no Cancel but its cron trigger's Edit, as a held check's
 * row gets its trigger's. A slot a gone job holds gets a link, never a button: nothing in the console frees it
 * (`FREE_SLOT_TEXT`), so the row leads to the host, by its page's name once that page exists, Fleet until then, and
 * says which.
 */
function waitAction(row, view, orphans, s, cancel = "danger") {
  if (row.schedulerNext === true) {
    const index = schedulerTriggerOf(s, row.jobId);
    return index === null ? null : editTrigger(view, index);
  }
  if (heldSlot(row, orphans)) {
    const host = hrefTo(view, "host", { name: row.host });
    return ui.btn({ kind: ["sm"], label: host === null ? "Open Fleet" : `Open ${row.host}`, href: host ?? hrefTo(view, "fleet") });
  }
  if (row.bucket === "run" && runHref(view, row.holder) !== null) return ui.btn({ kind: ["sm"], label: "Chain", href: runHref(view, row.holder) });
  // Issues #1336 and #1337: a held or dated job's Start now, a cooling model's Clear cooldown; its trigger's Edit is then
  // one of the row's links.
  const lever = rowLever(row, view);
  if (lever) return leverForm(lever);
  if (row.bucket === "check" && Number.isSafeInteger(row.trigger)) return editTrigger(view, row.trigger);
  if (cancellable(row)) return ui.actForm({ action: "cancel-queued", hidden: [["jobId", String(row.jobId)], ["queue", row.queue]], label: "Cancel", kind: ["sm", cancel] });
  return null;
}

/**
 * A waiting row's sentence with what the row adds to it: the job holding its host's slot, and how long it was held.
 */
function waitText(row, view, orphans, operator, s) {
  const said = waitingSentence(row);
  const held = heldSlot(row, orphans) ? html`. <span class="code">${orphans.get(row.host)[0]}</span> still holds one of its slots` : null;
  const since = row.held !== null && typeof row.held === "object" && Number.isSafeInteger(row.held.since) && Number.isFinite(view.now) && view.now >= row.held.since ? html`. Held ${ageText(view.now - row.held.since)}` : null;
  const answers = operator && Array.isArray(row.held?.answers) && row.held.answers.length > 0 ? html`; last answers: ${row.held.answers.map((a, i) => html`${i === 0 ? null : ", "}<span class="code">${a.profile}</span> ${ANSWER_WORDS[a.answer] ?? a.answer}`)}` : null;
  // Issue #1126: a dated hold says where its date came from (a label, a comment, the console, the CLI).
  const from = typeof row.held?.from === "string" ? html`. Dated by the <span class="code">${row.held.from}</span>` : null;
  return html`${said}${from}${held}${since}${answers}${waitMore(row, view, operator, s)}`;
}

/**
 * Issue #1298: what a row's sentence leaves out, from the explainer (`explainWait`): what holds the job (the limit row,
 * the pause window, the subscription, the models it tried), when that frees up where something says so and the sentence
 * does not, and what a person can do about it, each a link to the page that changes it.
 */
function waitMore(row, view, operator, s) {
  // A lever the row's own button already is (Chain to the run, Edit to the trigger, Open to the host) is not said twice;
  // a reader who may not act sees no button, so every link stays.
  const act = canAct(view);
  // Issues #1336 and #1337: the row's Start now or Clear cooldown is its button, so the link to where a person does it is
  // not said again, and its trigger's Edit is a link.
  const lever = act ? rowLever(row, view) : null;
  const leverLink = (l) => (lever?.action === "start-now" && l.page === "run" && row.bucket !== "run") || (lever?.action === "cooldown-clear" && l.page === "models-all" && l.anchor === "p-wm2-cool");
  const drop = (l) => act && ((l.page === "run" && row.bucket === "run") || ((l.page === "trigger" || l.page === "trigger-edit") && ((row.bucket === "check" && lever === null) || row.schedulerNext === true)) || (l.page === "host" && heldSlot(row, orphansByHost(s))) || leverLink(l));
  return waitMoreHtml(row, { ctx: waitContextOf(s, operator ? "operator" : "viewer", view.now, view.data?.loginText), href: (name, query) => hrefTo(view, name, query), operator, drop });
}

/**
 * Issue #1298: what a bucket's jobs mostly wait on, "6 held on a wait check, 2 dated", the rest counted; under a cut read
 * every count a floor, "1 or more", as the card's own numbers are.
 */
function reasonsLine(rows, cut = false, ctx = {}) {
  const { top, rest } = topReasons(rows, 2, ctx);
  const n = (k) => `${count(k)}${cut ? " or more" : ""}`;
  const said = top.map((r) => `${n(r.count)} ${r.short}`).join(", ");
  return rest > 0 ? `${said}, ${n(rest)} other` : said;
}

/**
 * Why the waiting counts are a floor, in one line for every role, or null when they are not (`waitingFloor`): a list
 * of a queue was not read, or the set of queues may be short (issue #1037, which this line did not say: the counts
 * were then drawn whole); the read stopped at its bound on queues (it read the first `byQueue.length` and counts the
 * rest, `queuesCut`); or a queue holds more waiting jobs than one read takes. In line's label says "or more" for the
 * same floor.
 */
function floorText(w) {
  const floor = waitingFloor(w);
  if (floor === null) return null;
  const read = Array.isArray(w.byQueue) ? w.byQueue.length : 0;
  // A read that failed (issue #1037: a list not read, a set of queues that may be short) in the floor's own words,
  // then the bound's, which this card has always said with its numbers.
  const bound = floor.cut > 0
    ? `Only the first ${count(read)} queues were read; ${count(floor.cut)} more ${floor.cut === 1 ? "was" : "were"} not${floor.full ? ", and a queue holds more waiting jobs than one read takes" : ""}, so the counts are a floor.`
    : floor.full || floor.failedText === null ? `${WAITING_CUT_TEXT} The counts are a floor.` : null;
  return [...(floor.failedText === null ? [] : [`${floor.failedText} The counts are a floor.`]), ...(bound === null ? [] : [bound])].join(" ");
}

/**
 * Next: every pause that is on, everything's first, then the pause that starts next, then the next
 * `SCHEDULED_MAX` starts of the cron triggers, soonest first, each by its trigger's id (a scheduler's `key`; BullMQ's `name`
 * is the job's, "local" for every one, so a scheduler whose key the reader refused is counted rather than drawn as "local").
 *
 * What is not drawn is said, and nothing is said to be none that was not looked for: a start more than the waiting read's
 * own grace past is an overdue schedule, which In line lists as due, and the pauses are looked for a week ahead, which the
 * sentence says.
 */
export const systemNext = systemPanel(SYSTEM_WORDS.next, (s, view) => {
  const jobs = hrefTo(view, "jobs");
  const row = (mark, title, small, href = null) => ({ mark, title, small, href });
  const list = (rows) => ui.lineList(rows, { say: true });
  const schedules = Array.isArray(s.schedulers) ? s.schedulers.filter((x) => timeOrNull(x?.next) !== null) : null;
  const past = (x) => Number.isFinite(view.now) && x.next < view.now - WAITING_DUE_GRACE_MS;
  const overdue = (schedules ?? []).filter(past).length;
  const coming = (schedules ?? []).filter((x) => !past(x));
  const starts = coming.filter((x) => typeof x.key === "string").sort((a, b) => a.next - b.next);
  const nameless = coming.length - starts.length;
  const pauses = pausesOf(s, view);
  const onRow = (p) => row("pause", pausedNowWords(p), pauseEndHtml(p));
  const nextRow = (p) => row("pause", `Next pause: ${scopeWords(p.scope)}${p.others > 0 ? ` and ${count(p.others)} more` : ""}`, html`${exactTimeHtml(p.at)}, ${p.window.from} to ${p.window.to} ${p.window.tz}`);
  const on = pauses.on.slice(0, PAUSED_MAX).map(onRow);
  const more = pauses.on.slice(PAUSED_MAX);
  const ahead = [
    ...pauses.next.map(nextRow),
    ...starts.slice(0, SCHEDULED_MAX).map((x) => row("clock", x.key, exactTimeHtml(x.next), jobs === null ? null : `${jobs}#p-wjc-schedall`)),
  ];
  const none = on.length === 0 && ahead.length === 0;
  const notes = [
    starts.length > SCHEDULED_MAX ? `And ${count(starts.length - SCHEDULED_MAX)} more.` : null,
    nameless > 0 ? `${plural(nameless, "schedule")} with an id this page does not show ${nameless === 1 ? "has" : "have"} a start planned.` : null,
    overdue > 0 ? `${schedulesShort(s) ? "At least " : ""}${plural(overdue, "schedule")} ${overdue === 1 ? "is" : "are"} overdue.` : null,
    none && schedules !== null && schedules.length === 0 && !schedulesShort(s) ? SYSTEM_WORDS.startsNone : null,
    none && pauses.read ? SYSTEM_WORDS.pausesNone : null,
    // A schedule list read in part (issue #986): the soonest start may be one of a queue nobody read.
    schedulesShort(s) ? SCHEDULES_PART_TEXT : null,
    pauses.read ? null : s.pauseWindows?.invalid ? SYSTEM_WORDS.pausesInvalid : SYSTEM_WORDS.pausesUnread,
  ].filter((n) => n !== null);
  return wfCard({
    title: SYSTEM_WORDS.next, end: jobs === null ? null : html`<a class="link" href="${jobs}#p-wjc-schedall">All schedules</a>`,
    body: html`${more.length === 0 ? list([...on, ...ahead]) : html`${list(on)}${fold(SYSTEM_WORDS.pausesMore, count(more.length), list(more.map(onRow)))}${list(ahead)}`}${notes.map(line)}`,
  });
});

/** What a pause window holds, as Automations' week names it: everything, a repository without its forge, or a folder by its last name. */
const scopeWords = (scope) => (scope === "*" ? "everything" : shownPath(String(scope).replace(/^[a-z]+:(?=[^/\\])/, "")));

/** A pause that is on, in the words and with the end the state's sentence and Scheduled next both draw. */
const pausedNowWords = (p) => `Paused now: ${scopeWords(p.scope)}`;
const pauseEndHtml = (p) => html`${p.more ? "at least until" : "until"} ${exactTimeHtml(p.until)}`;

/** The pause of everything that is on, or null. */
const everythingPaused = (pauses) => pauses.on.find((p) => p.scope === "*") ?? null;

/** The snapshot's pause windows as `pausesAhead` gives them, with `read`: whether the file was read whole, so that none is none. */
function pausesOf(s, view) {
  const file = s.pauseWindows;
  const pauses = pausesAhead(Array.isArray(file?.windows) ? file.windows : [], view.now);
  return { ...pauses, read: file !== null && typeof file === "object" && !file.invalid && !file.unreadable && pauses.whole };
}

/** How far ahead a pause is looked for: a week to the minute, as `SYSTEM_WORDS.pausesNone` says. */
const PAUSES_AHEAD_MS = 7 * 86_400_000;

/**
 * The pauses to draw, `{ on, next, whole }`: every scope that is paused now, each once with the end of its pause, everything
 * first and then the one that ends last; and the pause that starts next, also while one is on. A start of everything that a
 * narrower one comes before is given too, since it holds what the first does not. `others` counts the scopes that start
 * at the same time, which a start of everything holds itself. `whole` is false where a row names no time or there is no clock, so that none found is not none.
 */
function pausesAhead(windows, now) {
  if (!Number.isFinite(now)) return { on: [], next: [], whole: false };
  const formatters = new Map();
  const scopes = new Map();
  let whole = true;
  for (const window of windows) {
    // The parser's own fields (`parsePauseWindows`): a row without them came from no file read whole, and names no time.
    if (!Number.isSafeInteger(window?.fromMin) || !Number.isSafeInteger(window.toMin) || typeof window.tz !== "string") whole = false;
    else scopes.set(window.scope, [...(scopes.get(window.scope) ?? []), window]);
  }
  const on = [];
  const next = [];
  for (const [scope, list] of scopes) {
    const run = pauseRunEnd(list, now, { withinMs: PAUSES_AHEAD_MS, formatters });
    if (run !== null) on.push({ scope, ...run });
    // A window that opens while its own scope is paused starts nothing: the next start is one after that pause.
    const starts = list.map((window) => ({ scope, window, at: windowStartAfter(window, run?.until ?? now, { formatters }) })).filter((x) => x.at !== null && x.at <= now + PAUSES_AHEAD_MS);
    if (starts.length > 0) next.push(starts.reduce((a, b) => (b.at < a.at ? b : a)));
  }
  const everythingFirst = (a, b) => Number(b.scope === "*") - Number(a.scope === "*");
  on.sort((a, b) => everythingFirst(a, b) || b.until - a.until);
  next.sort((a, b) => a.at - b.at || everythingFirst(a, b));
  const first = next[0];
  const all = next.find((x) => x.scope === "*");
  return {
    on,
    next: first === undefined ? [] : [{ ...first, others: first === all ? 0 : next.filter((x) => x.at === first.at).length - 1 }, ...(all === undefined || all === first ? [] : [{ ...all, others: 0 }])],
    whole,
  };
}

/**
 * What each queue holds: the shared queue, then each host's (the snapshot's `queueCounts`), then each queue the waiting read
 * found jobs in that those leave out (`w.byQueue`: a host gone from the registry whose queue still holds jobs), then each
 * one Valkey answered with an error, which is in no count here. A queue read with nothing in line that no host names is not
 * listed: a host gone for good leaves its queue's keys behind.
 */
function queuesFold(s, w) {
  const list = Array.isArray(s.queueCounts) ? s.queueCounts.filter((q) => typeof q?.queue === "string") : [];
  const counted = new Set(list.map((q) => q.queue));
  const extra = (Array.isArray(w?.byQueue) ? w.byQueue : []).filter((q) => typeof q?.queue === "string" && !counted.has(q.queue) && Number.isSafeInteger(q.inLine) && q.inLine > 0);
  const errored = queueErrorsOf(s);
  if (list.length === 0 && extra.length === 0 && errored.length === 0) return null;
  const unread = new Set(errored.map((e) => e.queue));
  const inLine = new Map(extra.map((q) => [q.queue, `${count(q.inLine)} in line`]));
  const words = (q) => {
    const c = q.counts ?? {};
    const n = (k) => (Number.isSafeInteger(c[k]) && c[k] > 0 ? c[k] : 0);
    const parts = [...(q.paused ? ["paused"] : []), ...(n("waiting") + n("prioritized") > 0 ? [`${count(n("waiting") + n("prioritized"))} waiting`] : []), ...(n("delayed") > 0 ? [`${count(n("delayed"))} delayed`] : []), ...(n("paused") > 0 ? [`${count(n("paused"))} held by the pause`] : [])];
    return parts.length === 0 ? "0" : parts.join(", ");
  };
  const row = (queue, said) => html`<div><dt><span class="code">${queueLabel(queue)}</span></dt><dd>${said}</dd></div>`;
  const rows = [
    ...list.map((q) => row(q.queue, words(q))),
    ...extra.filter((q) => !unread.has(q.queue)).map((q) => row(q.queue, `${inLine.get(q.queue)}${typeof q.goneHost === "string" ? ", its machine not in the registry" : ""}`)),
    ...errored.map((e) => row(e.queue, inLine.has(e.queue) ? `${inLine.get(e.queue)}, its counts not read` : "not read")),
  ];
  return fold(SYSTEM_WORDS.queues, errored.length > 0 ? `${count(errored.length)} not read` : null, html`<dl class="wf-props">${rows}</dl>${errored.length > 0 ? line(queueErrorsText(s)) : null}`);
}

/**
 * Issue #1298: the job that has waited longest, by its run's page, how long, and what holds it. Under a cut read not drawn:
 * the job that has waited longest may be one the read did not reach.
 */
function longestLine(w, view, ctx) {
  const row = w.rows.reduce((a, r) => (Number.isSafeInteger(r?.queuedAt) && (a === null || r.queuedAt < a.queuedAt) ? r : a), null);
  if (row === null) return null;
  const href = runHref(view, row.jobId);
  const age = Number.isFinite(view.now) && view.now >= row.queuedAt ? `, ${ageText(view.now - row.queuedAt)}` : "";
  return line(html`Waiting longest${age}: ${href === null ? jobIdHtml(row.jobId) : html`<a class="link" href="${href}">${jobIdHtml(row.jobId)}</a>`}, ${explainWait(row, ctx)?.short ?? "waiting"}.`);
}

/** A project's tag in the card's colour. */
const projectTag = (project, s) => {
  const slot = projectSlot(project, s);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${project}</span>`;
};

/** A job in line by its project and its title. */
const lineTitle = (view, row, s) => {
  const project = projectId(row.project);
  return html`${project === null ? null : html`${projectTag(project, s)} `}${jobTitle(view, row)}`;
};

/**
 * In line: `LINE_MAX` jobs, by the worker's order of reasons (a slot, another run, a time or a check, a retry) and the longest wait
 * first, each by its title with why it waits, and its one action (Start now, Clear
 * cooldown, Cancel, or a link to what holds it). "N more" opens every one, by its reason. Under a cut read every count is a floor.
 */
export const systemLine = systemPanel(SYSTEM_WORDS.line, (s, view) => {
  const w = waitingOf(s);
  if (w === null) return wfCard({ title: SYSTEM_WORDS.line, sub: "not known", body: line(UNREAD.waiting) });
  const act = canAct(view);
  const orphans = orphansByHost(s);
  const floor = floorText(w);
  const n = w.rows.length;
  const place = (row) => WAIT_BUCKETS.indexOf(waitBucketOf(row));
  const since = (row) => (Number.isSafeInteger(row.queuedAt) ? row.queuedAt : Number.MAX_SAFE_INTEGER);
  const ordered = [...w.rows].sort((a, b) => place(a) - place(b) || since(a) - since(b));
  const rows = ordered.slice(0, LINE_MAX).map((row) => ({
    mark: waitIcon(view, row), title: lineTitle(view, row, s), small: html`${waitingSentence(row)}${row.held !== null && typeof row.held === "object" && Number.isSafeInteger(row.held.since) && view.now >= row.held.since ? `, held ${ageText(view.now - row.held.since)}` : null}`,
    href: runHref(view, row.jobId), button: act ? waitAction(row, view, orphans, s, "ghost") : null,
  }));
  const more = n - rows.length;
  const notes = [floor, waitingPausedUnread(w)?.text ?? null].filter(Boolean);
  return wfCard({
    title: SYSTEM_WORDS.line, sub: floor !== null ? (n > 0 ? `${count(n)} or more jobs` : "not known") : plural(n, "job"),
    body: html`${rows.length > 0 ? ui.lineList(rows, { say: true }) : floor === null ? line(WAITING_EMPTY.body) : null}${more > 0 ? html`<a class="cl-more" href="#p-wsc-queues">${count(more)} more</a>` : null}${notes.map(line)}`,
  });
});

/**
 * `p-wsc-queues`, behind its line: a fold a reason, in the worker's order, with how many wait for it; open, what they mostly wait on and its first
 * `WAITLIST_ROWS_MAX` jobs, each with its project, id, why, and one action an operator can take (Start now, Clear cooldown,
 * Cancel, or a link to what holds it). Then the longest wait, and what each queue holds. A fold's id
 * (`#wl-check`) is what other pages link, and the page opens the fold a link names.
 */
export const systemQueues = systemPanel(SYSTEM_WORDS.byReason, (s, view) => {
  const w = waitingOf(s);
  const foot = queuesFold(s, w);
  if (w === null) return wfCard({ title: SYSTEM_WORDS.byReason, sub: "not known", body: html`${line(UNREAD.waiting)}${foot}` });
  const operator = view.role === "operator";
  const act = canAct(view);
  const orphans = orphansByHost(s);
  const floor = floorText(w);
  const cut = floor !== null;
  const ctx = waitContextOf(s, operator ? "operator" : "viewer", view.now, view.data?.loginText);
  let unknownProject = false;
  const groups = WAIT_BUCKETS.map((b) => [b, w.rows.filter((r) => waitBucketOf(r) === b)]).filter(([, rows]) => rows.length > 0).map(([b, rows]) => {
    let freeSlot = false;
    const items = rows.slice(0, WAITLIST_ROWS_MAX).map((r) => {
      const project = projectId(r.project);
      if (project === null) unknownProject = true;
      if (operator && heldSlot(r, orphans)) freeSlot = true;
      const job = runHref(view, r.jobId);
      return html`<li><span class="wf-line__t">${project === null ? null : projectTag(project, s)}${job === null ? jobIdHtml(r.jobId) : html`<a class="link" href="${job}">${jobIdHtml(r.jobId)}</a>`}</span><span>${waitText(r, view, orphans, operator, s)}</span>${act ? waitAction(r, view, orphans, s) : null}</li>`;
    });
    const fleet = hrefTo(view, "jobs");
    const more = rows.length > WAITLIST_ROWS_MAX ? line(html`And ${count(rows.length - WAITLIST_ROWS_MAX)} more waiting for this${fleet === null ? "." : html`; <a class="link" href="${fleet}#p-wjc-hall">every one is on Jobs</a>.`}`) : null;
    return fold(WAIT_BUCKET_WORDS[b].title, `${count(rows.length)}${cut ? " or more" : ""}`, html`${rows.length > 1 ? line(html`Mostly: ${reasonsLine(rows, cut, ctx)}.`) : null}<ul>${items}</ul>${more}${freeSlot ? line(FREE_SLOT_TEXT) : null}`, `wl-${b}`);
  });
  const has = (b) => w.rows.some((r) => waitBucketOf(r) === b);
  // Calm only over a read made whole, and never while a job waits for a free slot or on a pause nobody could tell apart.
  const calm = cut || ["slot", "run", "check", PAUSED_UNKNOWN_BUCKET].some(has) ? null : line(w.rows.length === 0 ? WAITING_EMPTY.body : WAITLISTS_CALM);
  const notes = [unknownProject ? WAITING_UNKNOWN_PROJECT_TEXT : null, floor, waitingPausedUnread(w)?.text ?? null].filter(Boolean);
  const n = w.rows.length;
  const sub = cut ? (n > 0 ? `${count(n)} or more jobs` : "not known") : plural(n, "job");
  return wfCard({ title: SYSTEM_WORDS.byReason, sub, body: html`${groups.length > 0 ? html`<div class="wf-line">${groups}</div>` : null}${calm}${cut ? null : longestLine(w, view, ctx)}${notes.map(line)}${foot}` });
});

// ---- Limits --------------------------------------------------------------------------------------------------------------

/** The deployment's job and token windows: `[label, counter key, overlay cap key, takes the soft hold, always drawn]`. */
const COUNT_CAPS = Object.freeze([
  ["Jobs today", "day", "dailyCap", true, true],
  ["Jobs this week", "week", "weeklyCap", true, true],
  ["Jobs this month", "month", "monthlyCap", true, false],
  ["Tokens today", "tokensToday", "dailyTokenCap", false, false],
]);
const WINDOW_WORDS = Object.freeze({ day: "today", week: "this week", month: "this month" });

/**
 * What a limit of a narrower scope is on: its name, and what kind of thing that is. A scope is the operator's own
 * `scoped-limits.json` row; a folder scope is a host path, which every role reads by its last folder (the PATHS rule).
 */
function scopeOf(raw) {
  const text = typeof raw === "string" ? raw : "";
  if (text.startsWith("project:")) return { name: text.slice("project:".length), kind: "a project" };
  return { name: shownPath(text), kind: shownPath(text) === text ? "a repository" : "a folder" };
}

/** One limit as a bar: what it is, what is used of its cap (`whole` its exact amount, in the title), the soft hold's line where it takes one, and "not known" for a counter nobody read. A limit short of its cap is never drawn as full. */
function limitRow({ label, sub, used, cap, shown, whole = null, status, hold = null }) {
  const bar = used === null
    ? html`<svg class="pbar tone-idle" height="10" role="img" aria-label="${label}, ${sub}: not known"><rect class="pbar__bed" width="100%" height="10" rx="5"/></svg>`
    : ui.meter({ value: used < cap ? Math.min(used, cap * 0.99) : used, max: cap, label: `${label}, ${sub}`, status, hold });
  return html`<div class="meterrow"><span class="meterrow__l">${label}<small>${sub}</small></span>${bar}<span class="meterrow__v"${used === null || whole === null ? null : html` title="${whole(used)}"`}>${used === null ? "not known" : shown(used, true)} <span>/ ${shown(cap)}</span></span></div>`;
}

/**
 * Every limit that is set, as rows, and what of them was not read. The job and token caps and the soft hold are the settings overlay's,
 * so they are drawn only from a settings read made whole, never from one the worker refuses. The soft hold is the deployment's alone:
 * a limit of its own refuses at its cap. `main` are the four the page itself draws: money and jobs, today and this week.
 */
function limitsOf(s) {
  const read = s.settings;
  const settingsRead = read !== null && typeof read === "object" && !read.invalid && read.overlay !== null && typeof read.overlay === "object" && !Array.isArray(read.overlay);
  const overlay = settingsRead ? read.overlay : {};
  const budget = s.budget !== null && typeof s.budget === "object" ? s.budget : {};
  const hold = Number.isInteger(overlay.softHoldPct) && overlay.softHoldPct >= 1 && overlay.softHoldPct <= 99 ? overlay.softHoldPct : null;
  const limits = [];
  let dollarsUnread = Boolean(s.dollars?.unreachable);
  let countsUnread = false;
  let scopedUnread = false;
  for (const r of Array.isArray(s.dollars?.rows) ? s.dollars.rows : []) {
    if (!Number.isSafeInteger(r?.capMicros) || r.capMicros <= 0) continue;
    const used = Number.isSafeInteger(r.counterMicros) ? r.counterMicros : null;
    if (used === null) dollarsUnread = true;
    const window = WINDOW_WORDS[r.window] ?? String(r.window);
    const own = r.ledger === "deployment" ? null : r.ledger === "model" ? { name: String(r.name ?? ""), kind: "a model" } : scopeOf(r.name);
    limits.push({ label: own === null ? `Paid ${window}` : own.name, sub: own === null ? "everything" : `${own.kind}, paid ${window}`, used, cap: r.capMicros, shown: (n, spent = false) => usd2(n, { spent }), whole: usdText, status: r.full === true ? "failed" : "ok", main: own === null && r.window !== "month", window: r.window });
  }
  for (const [label, key, capKey, holds, main] of COUNT_CAPS) {
    const cap = overlay[capKey];
    if (!Number.isSafeInteger(cap) || cap <= 0) continue;
    const used = Number.isSafeInteger(budget[key]) ? budget[key] : null;
    if (used === null) countsUnread = true;
    const line_ = holds ? hold : null;
    limits.push({ label, sub: line_ === null ? "everything" : `refused from ${line_}%`, used, cap, shown: count, status: used === null ? "idle" : countStatus(used, cap, line_), hold: line_, main, window: key === "tokensToday" ? "day" : key });
  }
  const scoped = Array.isArray(s.scopedLimits?.limits) ? s.scopedLimits.limits : [];
  scoped.forEach((row, i) => {
    for (const key of ["day", "week", "month"]) {
      if (!Number.isInteger(row?.[key]) || row[key] <= 0) continue;
      const got = s.scopedBudget?.rows?.[i]?.[key];
      const used = Number.isSafeInteger(got) ? got : null;
      if (used === null) scopedUnread = true;
      const { name, kind } = scopeOf(row.scope);
      limits.push({ label: name, sub: `${kind}, jobs ${WINDOW_WORDS[key]}`, used, cap: row[key], shown: count, status: used === null ? "idle" : countStatus(used, row[key], null), main: false, window: key });
    }
  });
  const unread = [
    settingsRead ? null : overlayRefused(read) ? UNREAD.settingsRefused : UNREAD.settings,
    countsUnread ? SYSTEM_COUNTS_UNREAD : null,
    dollarsUnread ? UNREAD.dollars : null,
    s.scopedLimits?.invalid ? SYSTEM_WORDS.scopedInvalid : s.scopedLimits?.unreadable ? SYSTEM_WORDS.scopedUnread : null,
    scopedUnread ? SYSTEM_WORDS.scopedCounts : null,
  ].filter((n) => n !== null);
  return { limits, unread, hold };
}

/** When a full window opens again: each counts from midnight UTC, a week from its Monday, a month from its first day. */
function opensAgain(window, now) {
  if (!Number.isFinite(now)) return null;
  const d = new Date(now);
  const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  return window === "day" ? Date.UTC(y, m, day + 1) : window === "week" ? Date.UTC(y, m, day + 7 - ((d.getUTCDay() + 6) % 7)) : window === "month" ? Date.UTC(y, m + 1, 1) : null;
}

/** `p-wsc-limits`: the four main limits, and before them each that is full or past the soft hold. A full one says when it opens again. */
export const systemLimits = systemPanel(SYSTEM_WORDS.limits, (s, view) => {
  const { limits, unread } = limitsOf(s);
  const rank = (l) => (l.status === "failed" ? 0 : l.status === "attention" ? 1 : 2);
  const first = limits.filter((l) => l.main || rank(l) < 2).sort((a, b) => rank(a) - rank(b));
  const rows = first.map((l) => { const at = l.status === "failed" ? opensAgain(l.window, view.now) : null; return limitRow(at === null ? l : { ...l, sub: html`${l.sub}, full until ${exactTimeHtml(at)}` }); });
  return wfCard({
    title: SYSTEM_WORDS.limits, end: html`<a class="link" href="#p-wsc-all">${limits.length === 0 ? "In full" : `All ${count(limits.length)}`}</a>`,
    body: html`${rows}${limits.length === 0 && unread.length === 0 ? line(CAPS_EMPTY_TEXT) : null}${unread.map(line)}`,
  });
});

/** `p-wsc-all`, behind "All 9": every limit, what the soft hold does and refused, the plans, and how a window counts. */
export const systemAll = systemPanel(SYSTEM_WORDS.allLimits, (s, view) => {
  const { limits, unread, hold } = limitsOf(s);
  const spend = hrefTo(view, "insights");
  return wfCard({
    title: SYSTEM_WORDS.allLimits, end: spend === null ? null : html`<a class="link" href="${spend}">Spend</a>`,
    body: html`${limits.length > 0 ? limits.map(limitRow) : unread.length === 0 ? line(CAPS_EMPTY_TEXT) : null}${unread.map(line)}${softHoldLine(s, view, hold)}${homePlansLine(s, view, null)}${line(COUNT_WINDOWS_UTC_TEXT)}`,
  });
});

/** A deployment window whose counter was not read: its row stands and says so. */
const SYSTEM_COUNTS_UNREAD = "The job or token counters could not be read, so what is used of them is not known.";

/** What the soft hold does and how many starts it refused today, linked to those runs; nothing where none is set and none was refused. */
function softHoldLine(s, view, hold) {
  const t = s.softHoldToday;
  const read = t !== null && typeof t === "object" && Number.isSafeInteger(t.count);
  if (hold === null && !(read && t.count > 0)) return null;
  const rule = hold === null ? "The soft hold" : `The soft hold: past ${count(hold)}% of a job-count window new starts are refused, not held. It`;
  const n = read ? html`refused ${t.floor ? "at least " : ""}${count(t.count)} today` : null;
  const href = hrefTo(view, "runs", { outcome: "refused", reason: "soft-hold" });
  return line(html`${read ? html`${rule} ${t.count > 0 && href !== null ? html`<a class="link" href="${href}">${n}</a>` : n}.` : `${rule.replace(/ It$/, "")} How many it refused today could not be read.`} ${SYSTEM_WORDS.softHoldDollars}`);
}

// ---- The rest of it ----------------------------------------------------------------------------------------------------------

/** How many queues hold a job in line, and how many there are, for the line that opens them; null where they were not read. */
function queuesWords(s) {
  const w = waitingOf(s);
  if (w === null || floorText(w) !== null || !Array.isArray(s.queueCounts) || queueErrorsOf(s).length > 0 || hostQueuesUnasked(s)) return null;
  return `${count(w.rows.length)} in ${plural(s.queueCounts.length, "queue")}`;
}

/** `p-wsc-rest`: a line each to what is one press away, with the one number that says whether to look. A number that was not read is left out. */
export function systemRest(view) {
  const s = view?.data?.snapshot;
  const shared = sharedWays(view);
  const out = s ? healthOf(s, view).problems.filter((p) => p.kind === "subscription-sign-in").length : 0;
  const rows = [
    { icon: "beat", title: SYSTEM_WORDS.health, small: "each machine", href: "#p-wsc-health" },
    { icon: "queue", title: SYSTEM_WORDS.queues, small: s ? queuesWords(s) : null, href: "#p-wsc-queues" },
    shared.locks, shared.sandboxes, shared.network,
    view?.role === "operator" ? { icon: "plug", title: "Subscriptions", small: out === 0 ? null : `${count(out)} signed out`, href: hrefOf("connections-subscriptions") } : null,
  ];
  return wfCard({ title: ui.REST_TITLE, body: ui.ways(rows) });
}
