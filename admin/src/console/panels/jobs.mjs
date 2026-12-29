/**
 * Fleet's Jobs (issue #1361, the WorkJobsCalm card): what runs, what each queue holds, what is held or delayed and why, what failed, the
 * schedules, and pausing everything. It took over the job cards of the old Fleet page; the machines are Fleet's own page.
 *
 * WHAT THE PAGE SHOWS (issue #1714, the WorkJobsCalm card), each `(view) -> SafeHtml`:
 *   - `p-wjc-state`: only where the fleet is paused, part paused, not read whole or served by nobody (`pausedCard`, Fleet's too);
 *   - `p-wjc-run`: the jobs at work, a line each with how far it is; a job that ended and still holds its slot; one that waits for an answer;
 *   - `p-wjc-held`: the held jobs that waited longest, with Start now, and in one line what waits for something else;
 *   - `p-wjc-bad`: the first failed jobs, each with why and its one button;
 *   - `p-wjc-queues`: a line a queue, with Pause or Resume;
 *   - `p-wjc-sched`: the schedules that come next, those with a problem first.
 * WHAT ITS LINES OPEN, on this page, only while the address names it:
 *   - `p-wjc-active`, Running, as a table: each job, its task, machine, how long and how far, and a job that ended and still holds a slot; under
 *     it, in no count of what runs, the jobs that wait paused for an answer (#1567) with what each keeps;
 *   - `p-wjc-qall`, Queues, in numbers: each queue's state and counts, a queue Valkey answered with an error in words;
 *   - `p-wjc-hall`, Everything held or delayed: a fold a held job with its conditions and Change when it starts, then every other wait by its
 *     reason with that reason's own lever;
 *   - `p-wjc-fall`, Failed, with every way on: each failed job with why and what next, and several at once by queue or repository;
 *   - `p-wjc-head`, in the page's head: Pause everything, Resume everything, as they apply;
 *   - `p-wjc-pause`: whether the fleet is paused, and what a pause or a resume of all of it does;
 *   - `p-wjc-schedall`, Schedules, in full: the schedules, and those that do not fire here.
 *
 * NEVER A ZERO FOR A READ THAT FAILED. A list, count or state that was not read says so in its place (issues #962, #1035, #1064).
 * A VIEWER sees every list and count and no button, no name of a check, no Valkey address and no queue's own words of a failure.
 */
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { HELD_CHANGE_WHYS, HELD_CHECK_KEEP, HELD_CHECK_NONE, waitChecksOf } from "../../held-change.mjs";
import { REASON_HELD_TEXT, listed, queueErrorsLine, queueErrorsOf, reasonWords } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { waitSentence } from "../wait-words.mjs";
import { wfCard } from "./automation-page.mjs";
import {
  HOSTS_AS_LAST_READ, HOSTS_UNREAD, HOSTS_UNREAD_TEXT, NO_BEAT_READ, RUN_ID_RE, SCHEDULES_PART_TEXT, WAIT_BUCKETS, WAIT_BUCKET_WORDS, ageText, canAct, clockHtml,
  NO_MACHINE_STARTS, everyHostHolds, exactTimeHtml, hostQueuesUnasked, hostsAsLastRead, hostsUnread, killSwitchUnreadForms, pausedStateUnknown, pausesNotRead, plural, progressText, registryPartText,
  registryReadInPart, retryAsideText, schedulesCount, schedulesShort, timeHtml, unaskedQueuesText, waitBucketOf, waitingFloor, waitingPausedUnread, workersOnline,
} from "./common.mjs";
import { copyActs, copyTargetsOf, putBackActs } from "./elsewhere-parts.mjs";
import { WHAT_IT_IS, act, acts, cellActs, fleetUnreadText, heldByWords, hostHref, jobAct, jobTitle, linkHost, list, moreLink, note, operatorOf, ref, runLink, said, tableOf, taskName, taskOf, waitActs, waitHtml, waitIcon, waitSlot, whileJobEnded } from "./fleet-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { NO_WORKER_TEXT, REGISTRY_UNREAD_TEXT, STALE_BEATS_TEXT, pageMarks, runMark, slotOf, waitingSentence } from "./overview.mjs";
import { answerWords, askMark, keepsHtml, pausedJob, questionHref } from "./paused-jobs.mjs";
import { fleetResidentsNote } from "./residents.mjs";

// ---- unread is not empty (issue #962) ---------------------------------------------------------------------------------

/** Active jobs' sentence when no queue's active list was read and none is listed: never "Nothing is running." */
export const ACTIVE_UNREAD_TEXT = "The running jobs could not be read, so what runs is not known. The next refresh tries again.";
/** The same under rows: some queues answered, so the list is a floor. */
export const ACTIVE_PARTIAL_TEXT = "Not every queue's running jobs could be read, so more may be running.";
/** Queues' note where the registry was never read: the machines' own queues are named by it, so none of them is listed. */
export const QUEUES_UNREAD_TEXT = "The machines could not be read, so their own queues are not listed and what they hold is not counted.";
/** A schedule's stalls where the stall counters could not be read: never "0 of" the cap. */
export const STALLS_UNREAD = "not known";
/** Why Resume everything refuses where two Valkeys disagree, after the banner that names them. */
export const RESUME_NEITHER = "A resume would start jobs on only one of them, so Resume everything resumes neither.";
/** Issue #897: a failed job whose work a later run has since done: listed with that run, and offers Remove but never Retry. */
export const SUPERSEDED_ROW_TEXT = "The same work ran again later and completed:";

/** The page's own words, for the ledger and the tests. */
export const JOBS_WORDS = Object.freeze({
  description: "What runs, waits, is held or failed, and why",
  active: "Running",
  activeAll: "Running, as a table",
  queues: "Queues",
  queuesAll: "Queues, in numbers",
  held: "Held",
  heldAll: "Everything held or delayed",
  failedAll: "Failed, with every way on",
  schedulesAll: "Schedules, in full",
  heldOn: "Held on a time or a check",
  delayed: "Delayed for another reason",
  failed: "Failed",
  schedules: "Schedules",
  pause: "Pause everything",
  resume: "Resume everything",
  pauseSays: "Nothing new starts, on any machine or from any automation, and always-on automations stop. Running jobs finish; delayed and held jobs wait.",
  resumeSays: "Queued jobs start again and reserve again, and the always-on automations it stopped start.",
  previews: "Its button stands at the top of this page. The preview names each queue before anything changes.",
  viewer: "Only an operator can pause or resume.",
  readOnly: "This console is read-only, so it pauses and resumes nothing.",
  change: "Change when it starts",
  slotHeld: "still holds a slot",
  asks: "Its sandbox is kept, so an answer goes on in the same conversation. It keeps its memory until a job needs it, and then it sleeps on disk.",
  asksUnread: "Whether one of them waits for an answer could not be read, and one that does is not running. The next refresh tries again.",
});

const activeUnread = (s) => s?.activeUnreachable === true;
const numberOf = (n) => (Number.isFinite(n) ? String(n) : html`<span class="nr">not read</span>`);
const card = (title, fn, { sub = null, end = null } = {}) => (view) => {
  const s = view.data?.snapshot;
  const given = (x) => (s && typeof x === "function" ? x(s, view) : null);
  return wfCard({ title, sub: given(sub), end: given(end), body: s ? fn(s, view) : note(fleetUnreadText(view)) });
};
/** The jobs a machine says it still holds a slot for after their stop did not take (a registry row's `o`). */
export const orphanRows = (s) => list(s?.hostBudgets).flatMap((host) => list(host.jobs).filter((j) => j.o).map((job) => ({ ...job, host })));

// ---- Running ---------------------------------------------------------------------------------------------------------------

/** The jobs at work, those that wait paused for an answer apart: a queue counts them as active, and they run nothing. */
export function atWork(s, v) {
  const paused = list(s.active).map((job) => ({ job, waits: pausedJob(v, job.jobId) })).filter(({ waits }) => waits !== null);
  const ids = new Set(paused.map(({ job }) => job));
  return { running: list(s.active).filter((job) => !ids.has(job)), paused };
}

/** The jobs that wait paused, each with what it keeps and the way to its question. */
function pausedPart(s, v, paused) {
  const can = canAct(v);
  if (paused.length === 0) return null;
  const rows = paused.map(({ job: j, waits }) => {
    const href = questionHref(v, waits);
    const since = Number.isSafeInteger(waits.pause?.since) ? ageText(Math.max(0, v.now - waits.pause.since)) : "since when is not known";
    return [ref(html`${runLink(j.jobId)}<span class="reason">on ${linkHost(j.host ?? waits.pause?.host ?? null)}, ${since}</span>`, j.jobId), ref(taskOf(v, j), taskName(v, j)), said(keepsHtml(v, waits)),
      cellActs([href === null ? null : ui.btn({ kind: ["sm"], label: "Open the question", icon: "chev-r", href }), can ? jobAct(v, "cancel-active", "Cancel", j, { kind: "ghost", icon: "cancel" }) : null])];
  });
  return html`<h3 class="wf-h4">${askMark(v)} Paused, waiting for ${answerWords(v)} <span class="muted">${paused.length}, not counted as running</span></h3>${tableOf(`Jobs that wait for ${answerWords(v)}`, ["Job", "Task", "What it holds", { name: "What you can do" }], rows)}${note(JOBS_WORDS.asks)}`;
}

export const jobsActive = card(JOBS_WORDS.activeAll, (s, v) => {
  const can = canAct(v);
  const { running, paused } = atWork(s, v);
  const rows = running.map((j) => {
    const p = j.progress;
    return [ref(runLink(j.jobId), j.jobId), ref(taskOf(v, j), taskName(v, j)), ref(linkHost(j.host), j.host ?? ""), j.startedAt ? ageText(v.now - j.startedAt) : "not known", p && !p.ended && !p.absent ? progressText(p, v.now) : "this worker reports no progress", ...(can ? [jobAct(v, "cancel-active", "Cancel", j, { kind: "ghost", icon: "cancel" })] : [])];
  });
  const orphans = orphanRows(s);
  const held = orphans.map((j) => [
    ref(runLink(j.id), j.id), ref(taskOf(v, { project: j.p }), j.p ?? ""), ref(linkHost(j.host.name), j.host.name), "ended",
    html`<b class="tinted tone-attention">${ui.icon("attention", { size: "sm" })} ${whileJobEnded(j) ? "ended" : "found left over"}${j.s ? html` ${clockHtml(j.s)}` : null}, ${JOBS_WORDS.slotHeld}</b>`,
    ...(can ? [ui.btn({ kind: ["sm"], label: "Free the slot", icon: "rerun", href: `${hostHref(j.host.name)}#p-who-jobs` })] : []),
  ]);
  const all = [...rows, ...held];
  // Where the cause is a machine's own queue that no read asked (issue #1036), the card says that.
  const short = activeUnread(s) ? unaskedQueuesText(s) ?? (all.length > 0 ? ACTIVE_PARTIAL_TEXT : ACTIVE_UNREAD_TEXT) : null;
  const fewer = [...new Set(orphans.map((j) => j.host))].map((h) => `${h.name} runs ${plural(list(h.jobs).filter((x) => !x.o && x.w !== true).length, "job")} where it could run ${h.concurrency}`);
  return html`${all.length === 0 ? (short === null ? note("Nothing is running.") : null) : tableOf("Running jobs", ["Job", "Task", "On", { words: "For", num: true }, "How far", ...(can ? [{ name: "What you can do" }] : [])], all)}${short === null ? null : note(short)}${fewer.length === 0 ? null : note(`A job that ended and ${JOBS_WORDS.slotHeld}: ${fewer.join("; ")}, until its slot is freed.`)}${pausedPart(s, v, paused)}${pausesNotRead(v.data) ? note(JOBS_WORDS.asksUnread) : null}`;
}, {
  sub: (s, v) => {
    const { running, paused } = atWork(s, v);
    const n = running.length;
    const orphans = orphanRows(s);
    return `${activeUnread(s) ? (n > 0 ? `at least ${n}` : "not known") : n}${orphans.length > 0 ? `, ${paused.length > 0 ? "" : "and "}${plural(orphans.length, "slot")} ${heldByWords(orphans)}` : ""}${paused.length > 0 ? `, and ${paused.length} paused` : ""}`;
  },
});

/** The page's tables of many columns, whose columns stand closer, so no button of the last is cut off on a laptop. */
const CLOSE = Object.freeze({ cls: "wt--close" });

// ---- Queues ----------------------------------------------------------------------------------------------------------------

const queueState = (paused) => (paused ? ui.badge("idle", "Paused", { icon: "pause" }) : ui.badge("ok", "Running", { icon: "play" }));
/** How many jobs each queue holds back on a time or a check, off their own rows in line; null where those were not read whole. */
function heldByQueue(s) {
  if (!s.held || s.held.unreachable || s.held.truncated || Number(s.held.more ?? 0) > 0 || !Array.isArray(s.waiting?.rows)) return null;
  const at = new Map(s.waiting.rows.map((r) => [r.jobId, r.queue]));
  const out = new Map();
  for (const r of list(s.held.rows)) {
    if (!at.has(r.jobId)) return null;
    out.set(at.get(r.jobId), (out.get(at.get(r.jobId)) ?? 0) + 1);
  }
  return out;
}
export const jobsQueues = card(JOBS_WORDS.queuesAll, (s, v) => {
  const held = heldByQueue(s);
  const noRow = list(s.hostBudgets).length === 0 && registryReadInPart(s);
  const shared = hostsUnread(s) ? `shared; its machines are ${HOSTS_UNREAD}` : noRow ? "shared; which machines take from it was not read" : `shared by ${plural(list(s.hostBudgets).length, "machine")}${hostsAsLastRead(s) ? ` ${HOSTS_AS_LAST_READ}` : ""}`;
  // A held list cut at its bound was read: only how many each queue holds is not known.
  const cutShort = held === null && Boolean(s.held) && !s.held.unreachable && Array.isArray(s.waiting?.rows);
  // A job that waits paused for an answer is active to its queue and runs nothing.
  const asking = new Map();
  for (const { job } of atWork(s, v).paused) asking.set(job.queue, (asking.get(job.queue) ?? 0) + 1);
  const running = (count, queue) => {
    const n = asking.get(queue) ?? 0;
    return n === 0 || !Number.isFinite(count) ? numberOf(count) : html`${Math.max(0, count - n)}<span class="reason">and ${n} asking</span>`;
  };
  // Issue #1361: a queue the waiting read found jobs in and the counts leave out, as one whose machine is gone: its rows in line are
  // what is known of it.
  const counted = new Set([...list(s.queueCounts), ...queueErrorsOf(s)].map((q) => q.queue));
  const uncounted = list(s.waiting?.byQueue).filter((q) => typeof q?.queue === "string" && !counted.has(q.queue) && Number(q.inLine) > 0);
  const cells = (counts, heldHere, queue = null) => [numberOf(counts?.waiting), running(counts?.active, queue), numberOf(counts?.delayed), counts && cutShort ? "not known" : numberOf(heldHere), numberOf(counts?.failed)];
  const rows = [
    ...list(s.queueCounts).map((q) => [
      html`${ref(html`<span class="code">${q.queue}</span>`, q.queue)}<span class="reason">${q.queue === "pi-jobs" ? shared : q.paused ? "its machine still takes shared jobs" : "one machine's own"}</span>`,
      // Its button stands with its state, so a narrow window cuts a number off its row and never the button.
      !canAct(v) ? queueState(q.paused) : cellActs([queueState(q.paused), act(v, q.paused ? "queue-resume" : "queue-pause", q.paused ? "Resume" : "Pause", [["queue", q.queue]], { icon: q.paused ? "play" : "pause" })]), ...cells(q.counts, held === null ? null : held.get(q.queue) ?? 0, q.queue),
    ]),
    // A queue Valkey answered with an error (issue #1064) has no counts: a row of its own, paused or running only where its flag was read.
    ...queueErrorsOf(s).map((e) => [
      html`${ref(html`<span class="code">${e.queue}</span>`, e.queue)}<span class="reason">Not read: Valkey answered ${e.error}${typeof e.paused === "boolean" ? " for its counts" : ""}.</span>`,
      typeof e.paused === "boolean" ? queueState(e.paused) : ui.badge("attention", "Not known"), ...cells(null, null),
    ]),
    ...uncounted.map((q) => [
      html`${ref(html`<span class="code">${q.queue}</span>`, q.queue)}<span class="reason">${plural(q.inLine, "job")} in line. ${typeof q.goneHost === "string" ? html`<a class="link" href="${hostHref(q.goneHost)}">${q.goneHost}</a> is not in the registry, so nothing takes ${q.inLine === 1 ? "it" : "them"}` : "Its counts were not read"}.</span>`,
      typeof q.goneHost === "string" ? ui.badge("attention", "Its machine is gone") : ui.badge("attention", "Not known"),
      // No count is asked of a queue whose machine is gone, which is no failed read.
      ...cells(null, held === null ? null : held.get(q.queue) ?? 0).map((cell, i) => (typeof q.goneHost === "string" && i !== 3 ? "not counted" : cell)),
    ]),
  ];
  return html`${rows.length === 0 ? note("No queue was read.") : tableOf("Queues", ["Queue", "State", ...["Waiting", "Running", "Delayed", "Held", "Failed"].map((words) => ({ words, num: true }))], rows, CLOSE)}${hostsUnread(s) ? note(QUEUES_UNREAD_TEXT) : null}${note(html`Pause stops new starts on one queue; running jobs finish. ${operatorOf(v) ? html`<span class="code">${s.valkey ?? "The deployment's Valkey"}</span>` : "The deployment's Valkey"}${twoValkeys(v) === null ? ", the same the machines use" : ", which is not the one the machines use"}.`)}`;
}, {
  sub: (s) => {
    const errored = queueErrorsOf(s).length;
    const total = list(s.queueCounts).length + errored;
    return total === 0 ? null : `${list(s.queueCounts).filter((q) => q.paused).length} of ${total} paused${errored > 0 ? `, ${errored} not read` : ""}`;
  },
});

// ---- Held and delayed ------------------------------------------------------------------------------------------------------

const ANSWERS = Object.freeze({ go: ["met", "done"], hold: ["not yet", "hourglass"], refuse: ["refused", "refused"], fault: ["could not tell", "attention"], unclear: ["unclear", "attention"] });

/** The form of one held job's Change when it starts: its time and its check, each as it is until a person changes it. */
function changeForm(v, s, r, wait) {
  if (!canAct(v) || wait === null || !HELD_CHANGE_WHYS.includes(wait.why)) return null;
  // A date that is a label on the item is read there again when the job wakes, so the label is where it changes.
  // Once that date has come it is behind the job, which then waits for its automation's own time or check.
  if (typeof r.from === "string" && r.from.startsWith("label") && wait.why === "deferred-start") return note(html`Its date is the ${r.from} on its task, which is read again when it wakes: change the label there.`);
  const id = `wj-${String(r.jobId).replace(/[^A-Za-z0-9_-]/g, "-")}`;
  const own = list(r.answers).map((a) => a.profile);
  const checks = waitChecksOf(wait.queue, s.hostBudgets);
  // A time that has passed holds nothing: the field is empty, and empty it stays as it is.
  const at = Number.isSafeInteger(r.after) && r.after > v.now ? new Date(r.after).toISOString().replace(".000Z", "Z") : "";
  return html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${JOBS_WORDS.change}</b></summary><div class="wf-fold__b">${act(v, "held-change", "Preview the change", [["jobId", r.jobId], ["queue", wait.queue], ["shown", at]], {
    fields: html`${ui.field({ label: "Not before", id: `${id}-at`, control: ui.input({ id: `${id}-at`, name: "after", value: at, code: true, placeholder: "2026-12-08T18:00Z", maxlength: 64, describedBy: `${id}-at-hint`, sendsEmpty: true }), hint: "A date, or a date and time with its zone. Empty: no time." })}${ui.field({ label: "And its check", id: `${id}-ck`, control: ui.select({ id: `${id}-ck`, name: "check", value: HELD_CHECK_KEEP, options: [{ value: HELD_CHECK_KEEP, label: "As it is" }, ...list(checks).filter((name) => own.length !== 1 || name !== own[0]).map((name) => ({ value: name, label: name })), { value: HELD_CHECK_NONE, label: "No check" }] }), hint: checks === null ? "Which checks its machine has is not known, so none is offered." : checks.length === 0 ? "No check is on every machine that may take it." : null })}`,
  })}</div></details>`;
}

function heldFold(v, s, r) {
  const wait = list(s.waiting?.rows).find((row) => row?.jobId === r.jobId) ?? null;
  const operator = operatorOf(v);
  const answers = list(r.answers);
  const max = s.waitMaxChecks ?? 96;
  const lines = [
    ...(r.after ? [html`<li>${ui.icon("clock", { size: "sm" })}<span><b>After ${exactTimeHtml(r.after)}</b><small>${r.after <= v.now ? "met" : `in ${ageText(r.after - v.now)}`}${typeof r.from === "string" ? html`, dated by the ${r.from}` : null}</small></span></li>`] : []),
    ...answers.map((a) => {
      const [words, icon] = ANSWERS[a.answer] ?? ANSWERS.unclear;
      return html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${operator ? a.profile : "A check"}</b><small>${words}${a.at ? html`, last asked ${timeHtml(a.at)}` : null}</small></span></li>`;
    }),
  ];
  const unclear = answers.filter((a) => a.answer === "unclear" || a.answer === "fault").length;
  // The words its automation or its request gave its wait, while no condition above says them. They name its checks, so they are an operator's.
  const gone = typeof wait?.goneHost === "string" ? wait : null;
  const waits = operator && lines.length === 0 && typeof r.label === "string" ? html`Waits for <span class="code">${r.label}</span>. ` : null;
  return html`<details class="wf-fold" data-live-fold data-slot-here><summary>${ui.icon("chev-r", { size: "sm" })}<b>${waitSlot(v, wait)}<span class="code">${r.jobId}</span> ${typeof r.target === "string" ? r.target : r.project ?? ""}</b><span>${typeof r.from === "string" ? "dated, " : ""}held ${ageText(r.waitedMs)}${answers.length > 0 || Number(r.checks) > 0 ? `, ${r.checks ?? 0} of ${max} checks` : ""}</span></summary><div class="wf-fold__b"><ul class="wf-next">${lines}</ul>${note(html`${waits}${lines.length === 0 ? "What it waits for was not published. " : null}${gone === null ? "It starts when every condition is met; a check spends nothing." : html`${waitHtml(v, gone)}.`}${unclear > 0 ? ` ${plural(unclear, "check")} could not tell: ${s.waitMaxFaults ?? 5} in a row end the wait.` : ""}`)}${note(html`${runLink(r.jobId)}: ${taskOf(v, { ...r, item: wait?.item })}`)}${acts([...(wait === null ? [] : waitActs(v, { ...wait, attemptsMade: null })), jobAct(v, "cancel-held", "Cancel", r, { kind: "ghost", icon: "cancel" })])}${changeForm(v, s, r, wait)}</div></details>`;
}

/** What can delay a job, by the worker's own table (`DEFER_WHYS`), each with its placeholders in general words. */
const FILL = Object.freeze({ host: "the machine", until: "its next scheduled check", holder: "the preceding run", attempt: "the current attempt", attempts: "the allowed attempts", due: "its due time" });
const delaysFold = () => {
  const said = ([why]) => html`<li><span class="code">${why}</span><span>${waitSentence(why).replace(/\{([a-z]+)\}/g, (_m, name) => (name === "endpoint" ? (why.startsWith("private-endpoint") ? "its trigger names" : "the model endpoint") : FILL[name] ?? `its ${name}`))}</span></li>`;
  return html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>What can delay a job, and when it asks again</b><span>${Object.keys(DEFER_WHYS).length} reasons</span></summary><div class="wf-fold__b"><ul class="wf-next">${Object.entries(DEFER_WHYS).map(said)}</ul>${note("A pause window moves a job to the window's end and reserves nothing. A retry waits from 60 seconds, and longer each time.")}${note("A lock, a busy folder and a machine's slots are asked again after 5 seconds, and a model endpoint after 7.")}${note("A machine without room is asked about every 9 seconds, and the job keeps its place. One no machine can run is asked after 60, for a machine that can.")}</div></details>`;
};

function heldPart(s, v) {
  if (!s.held || s.held.unreachable) return note("The held jobs could not be read.");
  const rows = [...list(s.held.rows)].sort((a, b) => (b.waitedMs ?? 0) - (a.waitedMs ?? 0));
  const more = Number(s.held.more ?? 0);
  const floor = s.held.truncated === true;
  const hours = Number(s.waitMaxMs ?? 86_400_000) / 3_600_000;
  return html`<h3 class="wf-h4">${JOBS_WORDS.heldOn} <span class="muted">${floor ? "at least " : ""}${rows.length + more}${rows.length > 1 ? ", longest first" : ""}</span></h3>${rows.map((r) => heldFold(v, s, r))}${rows.length === 0 ? note(floor ? "Not every held job was read." : "No job is held.") : note(`A check gives up after ${hours} hours or ${s.waitMaxChecks ?? 96} checks, and ends its job. A held job that is cancelled spent nothing while it waited.`)}${more > 0 ? note(`${floor ? "At least " : ""}${more} more ${more === 1 ? "is" : "are"} held${floor ? ". Not every one was read" : ""}.`) : null}${rows.length > 0 && canAct(v) ? acts([act(v, "cancel-all-held", "Cancel all held", [], { kind: "ghost", icon: "cancel" })]) : null}`;
}

function delayedPart(s, v) {
  const w = s.waiting;
  if (!w || w.unreachable || !Array.isArray(w.rows)) return html`<h3 class="wf-h4">${JOBS_WORDS.delayed}</h3>${note("The waiting jobs could not be read.")}`;
  const held = new Set(list(s.held?.rows).map((r) => r.jobId));
  const rows = w.rows.filter((r) => !held.has(r.jobId));
  const can = canAct(v);
  const groups = WAIT_BUCKETS.flatMap((bucket) => {
    const of = rows.filter((r) => waitBucketOf(r) === bucket);
    return of.length === 0 ? [] : [{ group: WAIT_BUCKET_WORDS[bucket].title }, ...of.map((r) => [waitSlot(v, r), ref(runLink(r.jobId), r.jobId), ref(taskOf(v, r), taskName(v, r)), said(waitHtml(v, r)), ...(can ? [cellActs(waitActs(v, r)) ?? html`<span class="muted">Already started or scheduled</span>`] : [])])];
  });
  const floor = waitingFloor(w);
  const unread = waitingPausedUnread(w);
  return html`<h3 class="wf-h4">${JOBS_WORDS.delayed} <span class="muted">${floor === null ? "" : "at least "}${rows.length}</span></h3>${groups.length === 0 ? note(floor === null ? "Nothing else waits." : "None was read.") : tableOf("Jobs that wait for another reason", [{ name: WHAT_IT_IS }, "Job", "Task", "Why it waits", ...(can ? [{ name: "What you can do" }] : [])], groups, CLOSE)}${floor === null ? null : note(floor.text)}${unread === null ? null : note(unread.text)}${schedulesShort(s) ? note(SCHEDULES_PART_TEXT) : note(html`${list(s.schedulers).length === 0 ? null : `${schedulesCount(s)} ${list(s.schedulers).length === 1 ? "keeps its next start" : "keep their next starts"} among the delayed, under Schedules. `}A job whose models can still draw does not wait here: it draws among those that can run.`)}`;
}

export const jobsHeld = card(JOBS_WORDS.heldAll, (s, v) => html`${heldPart(s, v)}${delayedPart(s, v)}${delaysFold()}`, {
  sub: (s) => {
    const n = s.queue?.counts?.delayed;
    if (!Number.isFinite(n)) return "not read";
    // The count is a sum over the queues that were read: a floor while one answered with an error or was not asked.
    return `${queueErrorsOf(s).length > 0 || hostQueuesUnasked(s) ? "at least " : ""}${n} delayed`;
  },
});

// ---- Failed ----------------------------------------------------------------------------------------------------------------

/** Why a failed job failed, from its run record alone: the reason's sentence and what to do next, or that there is none. */
export function failedWhy(r) {
  if (r?.reasonHeld === true) return html`<span class="muted">${REASON_HELD_TEXT}</span>`;
  if (!r?.hasRecord && !r?.reason) return html`<span class="muted">No run record, so why is not known here.</span>`;
  if (!r.reason) return html`<span class="muted">Its run record names no reason.</span>`;
  const words = reasonWords(r.reason);
  return words.known ? html`${ui.withCode(words.sentence)}${words.next ? html` ${ui.withCode(words.next)}` : null}` : html`<span class="code">${r.reason}</span>, a reason this console has no explanation for.`;
}
const superseded = (r) => typeof r?.supersededBy === "string" && RUN_ID_RE.test(r.supersededBy);

/** Whether a queue that may keep a failed job was not read: then a count is a floor, and none that was read is not none. */
const failedShort = (s) => s.failed?.truncated === true || hostQueuesUnasked(s) || queueErrorsOf(s).length > 0;
const noFailed = (s) => note(failedShort(s) ? "No failed job was read, and not every queue was read." : "No failed job is kept by a queue.");

export const jobsFailed = card(JOBS_WORDS.failedAll, (s, v) => {
  const f = s.failed;
  if (!f || f.unreachable) return note("The failed jobs could not be read.");
  const rows = list(f.rows);
  const can = canAct(v);
  const marks = pageMarks(v);
  const aside = (r) => (superseded(r) ? html`<span class="reason">${SUPERSEDED_ROW_TEXT} ${runLink(r.supersededBy)}</span>` : retryAsideText(r) === null ? null : html`<span class="reason">${retryAsideText(r)}</span>`);
  const table = rows.length === 0 ? noFailed(s) : tableOf("Failed jobs", [{ name: WHAT_IT_IS }, "Job", "Queue", "Attempts", "Why, and what next", ...(can ? [{ name: "What you can do" }] : [])], rows.map((r) => [
    slotOf(v, runMark(r, marks)), ref(html`${runLink(r.jobId)}<span class="reason">${taskOf(v, r)}</span>`, `${r.jobId}`.length > `${taskName(v, r)}`.length ? r.jobId : taskName(v, r)), ref(html`<span class="code">${r.queue}</span>`, r.queue), html`${r.attemptsMade ?? "not known"}${Number.isFinite(r.attempts) ? ` of ${r.attempts}` : ""}<span class="reason">${r.endedAt ? timeHtml(r.endedAt) : "when is not known"}</span>`,
    said(html`${failedWhy(r)}${aside(r)}`),
    ...(can ? [cellActs([superseded(r) ? null : jobAct(v, "retry-failed", "Retry", r, { icon: "rerun" }), jobAct(v, "remove-failed", "Remove", r, { kind: "ghost" })])] : []),
  ]), CLOSE);
  // Several at once: one queue or repository, or every one; each press opens a preview that names the jobs.
  const retryable = rows.filter((r) => !superseded(r)).length;
  const queues = [...new Set([...list(s.queueCounts).map((q) => q.queue), ...rows.map((r) => r.queue)].filter((q) => typeof q === "string"))];
  // One row of the two fields, and a button for each act: the button names its own.
  const field = (words, control) => html`<label class="mc-f"><span>${words}</span>${control}</label>`;
  const bulk = (buttons) => html`<form class="act wf-tools__f mc-fs" data-action="${buttons[0].action}" autocomplete="off">${field("Queue", ui.select({ id: "failed-queue", name: "queue", options: [{ value: "", label: "Every queue" }, ...queues.map((q) => ({ value: q, label: q }))] }))}${field("Repository", ui.input({ id: "failed-repo", name: "repo", placeholder: "owner/name" }))}${buttons.map((b) => ui.btn({ type: "submit", ...b }))}</form>`;
  const more = Number(f.more ?? 0);
  const all = (n) => `${more > 0 || f.truncated ? "" : ` ${n}`}`;
  return html`${table}${more > 0 ? note(`${more} more failed, not listed here.`) : null}${can && rows.length > 0 ? bulk([...(retryable > 0 ? [{ action: "retry-all-failed", kind: ["sm"], label: `Retry all${all(retryable)}`, icon: "rerun" }] : []), { action: "remove-all-failed", kind: ["ghost", "sm"], label: `Remove all${all(rows.length)}` }]) : null}${rows.length === 0 ? null : operatorOf(v) ? html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>Why each failed, in the queue's own words</b><span>operators only</span></summary><div class="wf-fold__b">${rows.map((r) => html`<p><span class="code">${r.jobId}</span> ${r.failedReason ?? "no words kept"}</p>`)}</div></details>` : note("What the queue itself says of a failure is shown to operators only.")}${note(`Kept by the queue until retried or removed. Retry keeps the model the job drew${can ? ", and its preview says what it reserves" : ""}.`)}`;
}, { sub: (s) => (!s.failed || s.failed.unreachable ? "not read" : `${failedShort(s) ? "at least " : ""}${list(s.failed.rows).length + Number(s.failed.more ?? 0)}`) });

// ---- Pause everything ------------------------------------------------------------------------------------------------------

/**
 * Whether the fleet is paused, and what may be pressed: `{ title, off, pause, resume }`, from the snapshot's own marks
 * (`queue.pausedState`, issue #1064) and never from `queueCounts` alone, since a queue Valkey answered with an error is in none of
 * its rows (issue #1035). The fleet is paused only where every queue was read and is paused. BOTH buttons are offered whenever a
 * queue's state is not known (`pausedStateUnknown`); Resume alone over a fleet known wholly paused.
 */
export function pauseState(s) {
  const queues = list(s.queueCounts);
  const paused = queues.filter((q) => q.paused);
  const errored = queueErrorsOf(s);
  const total = queues.length + errored.length;
  const all = queues.length > 0 && s.queue?.pausedState === true;
  const partial = !all && paused.length > 0;
  const unknown = pausedStateUnknown(s);
  const short = Boolean(s.queue?.fleetDegraded);
  const notRead = [...(errored.length > 0 ? [`${errored.length} of ${total} not read`] : []), ...(short ? ["the machines were not read whole"] : [])].join(", and ");
  const title = queues.length === 0 ? "Whether it is paused was not read"
    : partial ? `Part paused: ${paused.length} of ${total} queues are paused${errored.length > 0 ? `, ${errored.length} not read` : ""}`
      : all ? (short ? `Every queue that was read is paused: ${notRead}` : "Everything is paused")
        : notRead !== "" ? `No queue that was read is paused: ${notRead}`
          : everyHostHolds(s) ? NO_MACHINE_STARTS : "Running: nothing is paused";
  return { title, off: queues.length === 0 || partial || all || errored.length > 0 || short || everyHostHolds(s), paused, partial, all, unknown, pause: !all || unknown, resume: partial || all || unknown };
}
/** Pause everything and Resume everything as they apply, or null for a reader who changes nothing. */
const pauseButtons = (v, s, slotTo) => {
  const st = pauseState(s);
  return canAct(v) ? html`<div class="tk__acts">${st.resume ? ui.actForm({ action: "fleet-resume", label: JOBS_WORDS.resume, kind: ["paid"], icon: "play", slotTo }) : null}${st.pause ? ui.actForm({ action: "fleet-pause", label: JOBS_WORDS.pause, kind: [], icon: "pause", slotTo }) : null}</div>` : null;
};

/** Issue #1293 (PR 6): where this console and the deployment's `.env` name two Valkeys, the deployment's own resume. */
function deploymentResume(v, mismatch) {
  if (!operatorOf(v) || !Array.isArray(mismatch?.resumeArgv)) return null;
  const which = typeof mismatch.deploymentShown === "string" ? html`<span class="code">${mismatch.deploymentShown}</span>, the one its .env names` : "the Valkey its .env names";
  const fold = ui.fallback([mismatch.resumeArgv]);
  if (v.readOnly) return html`${note("This console is read-only, so it resumes no Valkey.")}${fold}`;
  return html`${note(html`The machines read their jobs from ${which}. Resuming it starts their jobs again and leaves the other as it is.`)}${ui.actForm({ action: "fleet-resume-deployment", label: "Resume the deployment's Valkey", icon: "play", kind: ["sm"] })}${fold}`;
}
export function twoValkeys(v) {
  const m = v.data?.killSwitch;
  if (!m?.disagreement && !m?.refused) return null;
  return html`${m.disagreement ? ui.banner({ status: "attention", title: "Two Valkeys: this console and the service disagree", block: true, sm: true, body: html`<p>${m.disagreement}</p><p>A pause reaches both; a resume neither until they agree.</p>` }) : null}${m.refused ? html`${ui.banner({ status: "refused", title: `Refused: ${JOBS_WORDS.resume}`, block: true, sm: true, body: html`<p>${m.disagreement ? RESUME_NEITHER : m.refused}</p><p><b>Nothing was changed.</b> One queue can still be resumed on the Valkey this console read it from.</p>` })}${deploymentResume(v, m)}` : deploymentResume(v, m)}`;
}

/** What keeps the fleet from being read or run as usual: its registry, its workers and its two Valkeys, on both pages. */
export function fleetTrouble(v, s) {
  const online = workersOnline(s);
  const st = pauseState(s);
  const errored = queueErrorsOf(s);
  const errors = errored.length > 0 ? queueErrorsLine(errored) : null;
  return html`${s.queue?.fleetDegraded ? ui.banner({ status: "attention", sm: true, title: registryReadInPart(s) ? "Read in part" : "The machines could not be read", body: hostsUnread(s) ? HOSTS_UNREAD_TEXT : html`${registryReadInPart(s) ? registryPartText(s) : REGISTRY_UNREAD_TEXT} Last read ${s.hostsReadAt ? exactTimeHtml(s.hostsReadAt) : "at a time not known"}.` }) : null}${errors ? ui.banner({ status: "attention", sm: true, title: "A queue could not be read", body: `${errors}.` }) : null}${st.paused.length === 0 && online.none ? ui.banner({ status: "attention", title: NO_WORKER_TEXT, sm: true }) : online.staleBeats ? note(STALE_BEATS_TEXT) : null}`;
}

/** The two buttons in the page's head, Fleet's too; without a snapshot they stand in the pause card, with why. */
const headOf = (slotTo) => (view) => (view.data?.snapshot ? pauseButtons(view, view.data.snapshot, slotTo) : null);
export const fleetHead = (view) => (operatorOf(view) ? html`<div class="tk__acts">${ui.btn({ icon: "plus", label: "Add a machine", href: hrefOf("host-add") })}${headOf("p-wfc-state")(view)}</div>` : null);
export const jobsHead = headOf("p-wjc-state");

/**
 * The one card that says the fleet is paused, part paused, not read whole or served by nobody, on Fleet and on Jobs; null where all runs.
 * With no snapshot it holds the kill switch, which works without a read (`killSwitchUnreadForms`), for who may press it.
 */
export function pausedCard(view) {
  const s = view.data?.snapshot;
  if (!s) return canAct(view) ? wfCard({ title: "The fleet could not be read", body: html`${note(fleetUnreadText(view))}${killSwitchUnreadForms(view)}` }) : null;
  const st = pauseState(s);
  const trouble = fleetTrouble(view, s);
  const valkeys = twoValkeys(view);
  if (!st.off && valkeys === null && String(trouble) === "") return null;
  const paused = st.paused.map((q) => q.queue);
  return wfCard({
    title: st.title, end: html`<a class="link" href="${hrefOf("jobs")}#p-wjc-pause">What a pause does</a>`,
    body: html`${paused.length > 0 && !st.all ? note(`Starts nothing new: ${listed(paused)}.`) : null}${trouble}${valkeys}`,
  });
}
export const jobsState = pausedCard;

// ---- the page itself (issue #1714): a line a job, a queue and a schedule -------------------------------------------------------

/** The most lines of a list on the page; the rest are in its part. */
export const JOBS_FIRST = Object.freeze({ running: 8, held: 3, failed: 3, queues: 6, schedules: 4 });
const cardOf = (title, id, view, fn) => {
  const s = view.data?.snapshot;
  if (!s) return wfCard({ title, body: note(fleetUnreadText(view)) });
  const { sub = null, end = null, body } = fn(s);
  return wfCard({ title, sub, end: end === null ? null : html`<a class="link" href="#${id}">${end}</a>`, body });
};
const titled = (v, s, row) => html`${ptagHtml(row.project, s)}<b>${jobTitle(v, row)}</b>`;

/** `p-wjc-run`, Running: a line a job, how far it is and where; a slot held by a job that ended, and a job that waits for an answer, after them. */
export function jobsRunning(v) {
  return cardOf(JOBS_WORDS.active, "p-wjc-active", v, (s) => {
    const { running, paused } = atWork(s, v);
    const orphans = orphanRows(s);
    const on = (host, at) => `${typeof host === "string" ? host : "no machine recorded"}${Number.isFinite(at) && at > 0 && v.now >= at ? `, ${ageText(v.now - at)}` : ""}`;
    const li = ({ href, title, words, where, act: button, held = false }) => html`<li${held ? html` class="jb--held"` : null}><a href="${href}"><span class="jb-t">${title}</span><span class="jb-w">${words}</span><span class="jb-m">${where}</span></a>${button}</li>`;
    const runHref = (id) => (RUN_ID_RE.test(String(id)) ? hrefOf("run", { id }) : "#p-wjc-active");
    const lines = [
      ...paused.map(({ job: j, waits }) => ({ href: runHref(j.jobId), title: titled(v, s, j), words: `waits for ${answerWords(v)}`, where: on(j.host ?? waits.pause?.host, waits.pause?.since), act: questionHref(v, waits) === null ? null : ui.btn({ kind: ["sm"], label: "Open the question", href: questionHref(v, waits) }) })),
      ...orphans.map((j) => ({ held: true, href: `${hostHref(j.host.name)}#p-who-jobs`, title: html`<b>${whileJobEnded(j) ? "A job that ended" : "A leftover container"}</b>`, words: "holds its slot", where: on(j.host.name, Number(j.at)), act: canAct(v) ? ui.btn({ kind: ["sm"], label: "Free the slot", href: `${hostHref(j.host.name)}#p-who-jobs` }) : null })),
      ...running.map((j) => ({ href: runHref(j.jobId), title: titled(v, s, j), words: j.progress && !j.progress.ended && !j.progress.absent ? progressText(j.progress, v.now) : "", where: on(j.host, j.startedAt), act: jobAct(v, "cancel-active", "Cancel", j, { kind: "ghost" }) })),
    ];
    const first = lines.slice(0, JOBS_FIRST.running);
    const short = activeUnread(s) ? unaskedQueuesText(s) ?? (lines.length > 0 ? ACTIVE_PARTIAL_TEXT : ACTIVE_UNREAD_TEXT) : null;
    const n = running.length;
    return {
      sub: `${activeUnread(s) ? (n > 0 ? `at least ${n}` : "not known") : n}${orphans.length > 0 ? `, and ${plural(orphans.length, "slot")} held` : ""}${paused.length > 0 ? `, and ${paused.length} paused` : ""}`,
      end: "As a table",
      body: html`${lines.length === 0 ? (short === null ? note("Nothing is running.") : null) : html`<ul class="jb" data-slot-above>${first.map(li)}</ul>`}${moreLink(lines.length - first.length, "#p-wjc-active")}${short === null ? null : note(short)}${pausesNotRead(v.data) ? note(JOBS_WORDS.asksUnread) : null}`,
    };
  });
}

/** `p-wjc-held`, Held: the jobs a time or a check holds back, longest first; then one line for all that waits for something else. */
export function jobsHeldFirst(v) {
  return cardOf(JOBS_WORDS.held, "p-wjc-hall", v, (s) => {
    const unread = !s.held || s.held.unreachable;
    const rows = unread ? [] : [...list(s.held.rows)].sort((a, b) => (b.waitedMs ?? 0) - (a.waitedMs ?? 0));
    const more = Number(s.held?.more ?? 0);
    const w = s.waiting;
    const waits = !w || w.unreachable || !Array.isArray(w.rows) ? null : w.rows;
    const lines = rows.slice(0, JOBS_FIRST.held).map((r) => {
      const wait = list(waits).find((row) => row?.jobId === r.jobId) ?? null;
      const unclear = list(r.answers).filter((a) => a.answer === "unclear" || a.answer === "fault").length;
      const row = wait ?? r;
      return {
        mark: wait === null ? "clock" : waitIcon(v, wait), href: RUN_ID_RE.test(String(r.jobId)) ? hrefOf("run", { id: r.jobId }) : "#p-wjc-hall", title: html`${ptagHtml(row.project ?? r.project, s)} ${jobTitle(v, row)}`,
        small: html`${wait === null ? "Held for" : html`${waitingSentence({ ...wait, attemptsMade: null })}, held`} ${ageText(r.waitedMs)}${unclear === 0 ? null : `. ${plural(unclear, "check")} could not tell`}`,
        button: wait === null ? jobAct(v, "cancel-held", "Cancel", r, { kind: "ghost" }) : waitActs(v, { ...wait, attemptsMade: null })[0] ?? jobAct(v, "cancel-held", "Cancel", r, { kind: "ghost" }),
      };
    });
    const held = new Set(rows.map((r) => r.jobId));
    const other = waits === null ? [] : waits.filter((r) => !held.has(r.jobId));
    if (other.length > 0) {
      const why = WAIT_BUCKETS.filter((bucket) => other.some((r) => waitBucketOf(r) === bucket)).map((bucket) => { const words = WAIT_BUCKET_WORDS[bucket].title; return `${words.charAt(0).toLowerCase()}${words.slice(1)}`; });
      const cools = canAct(v) ? other.find((r) => r.why === "model-cooldown" || String(waitActs(v, r)[0] ?? "").includes("cooldown-clear")) ?? null : null;
      lines.push({ mark: "hourglass", href: "#p-wjc-hall", title: `${other.length} ${rows.length > 0 ? "more " : ""}${other.length === 1 ? "waits" : "wait"} for something else`, small: listed(why), button: cools === null ? null : waitActs(v, cools)[0] ?? null });
    }
    const floor = waitingFloor(w);
    return {
      sub: unread ? "not read" : rows.length + more === 0 ? null : `${s.held.truncated === true ? "at least " : ""}${rows.length + more}${rows.length > 1 ? ", longest first" : ""}`,
      end: "Everything held",
      body: html`${lines.length > 0 ? ui.lineList(lines, { say: true, above: true }) : null}${moreLink(rows.length + more - Math.min(rows.length, JOBS_FIRST.held), "#p-wjc-hall")}${unread ? note("The held jobs could not be read.") : null}${waits === null ? note("The waiting jobs could not be read.") : floor === null ? null : note(floor.text)}${lines.length === 0 && !unread && waits !== null && floor === null ? note(s.held.truncated === true ? "No held job was read, and not every one was read." : "No job is held, and none waits.") : null}${rows.length > 1 && canAct(v) ? acts([act(v, "cancel-all-held", "Cancel all held", [], { kind: "ghost", icon: "cancel" })]) : null}`,
    };
  });
}

/** `p-wjc-bad`, Failed: the first failed jobs a queue keeps, each with why in one sentence, and Retry, or Remove where a retry would undo work. */
export function jobsBad(v) {
  return cardOf(JOBS_WORDS.failed, "p-wjc-fall", v, (s) => {
    const f = s.failed;
    if (!f || f.unreachable) return { sub: "not read", body: note("The failed jobs could not be read.") };
    const rows = list(f.rows);
    const total = rows.length + Number(f.more ?? 0);
    const lines = rows.slice(0, JOBS_FIRST.failed).map((r) => {
      const words = r.reasonHeld === true || !r.reason ? null : reasonWords(r.reason);
      const title = superseded(r) ? "The same work ran again later and completed" : words?.known ? ui.withCode(words.short) : r.reasonHeld === true ? REASON_HELD_TEXT : typeof r.reason === "string" ? r.reason : "Why is not known here";
      const tried = Number.isSafeInteger(r.attemptsMade) ? `, tried ${r.attemptsMade === 1 ? "once" : `${r.attemptsMade} times`}` : "";
      return { mark: slotOf(v, superseded(r) ? null : "fix"), href: RUN_ID_RE.test(String(r.jobId)) ? hrefOf("run", { id: r.jobId }) : "#p-wjc-fall", title, small: html`${String(jobTitle(v, r)) === String(r.jobId) ? null : html`${r.jobId}, `}${jobTitle(v, r)}${tried}`,
        button: superseded(r) ? jobAct(v, "remove-failed", "Remove", r, { kind: "ghost" }) : jobAct(v, "retry-failed", "Retry", r, { icon: "rerun" }) };
    });
    return { sub: total === 0 ? null : `${failedShort(s) ? "at least " : ""}${total}`, end: rows.length === 0 ? null : canAct(v) ? "Several at once" : "In full", body: html`${rows.length === 0 ? noFailed(s) : ui.lineList(lines, { say: true, above: true })}${moreLink(total - lines.length, "#p-wjc-fall")}` };
  });
}

/** `p-wjc-queues`, Queues: a line each, what it runs and what waits in it, with Pause or Resume. One that needs a look stands first. */
export function jobsLines(v) {
  return cardOf(JOBS_WORDS.queues, "p-wjc-qall", v, (s) => {
    const asking = new Map();
    for (const { job } of atWork(s, v).paused) asking.set(job.queue, (asking.get(job.queue) ?? 0) + 1);
    const own = (queue) => (queue.includes("@") ? queue.slice(queue.indexOf("@") + 1) : queue === "pi-jobs" ? "shared" : queue);
    const href = (queue) => (queue.includes("@") ? hostHref(own(queue)) : "#p-wjc-qall");
    const words = (q) => {
      const n = (key) => (Number.isFinite(q.counts?.[key]) ? q.counts[key] : 0);
      const active = Math.max(0, n("active") - (asking.get(q.queue) ?? 0));
      const line = [q.paused ? "paused" : null, active > 0 ? `${active} at work` : null, n("waiting") > 0 ? `${n("waiting")} ${n("waiting") === 1 ? "waits" : "wait"}` : null, n("delayed") > 0 ? `${n("delayed")} delayed` : null].filter(Boolean);
      return { active, waiting: n("waiting"), text: q.counts ? line.join(", ") || "nothing in it" : "not read" };
    };
    const counted = new Set([...list(s.queueCounts), ...queueErrorsOf(s)].map((q) => q.queue));
    const rows = [
      ...queueErrorsOf(s).map((e) => ({ queue: e.queue, first: 0, text: "not read" })),
      ...list(s.waiting?.byQueue).filter((q) => typeof q?.queue === "string" && !counted.has(q.queue) && Number(q.inLine) > 0).map((q) => ({ queue: q.queue, first: 0, text: `${q.inLine} in line, ${typeof q.goneHost === "string" ? "its machine is gone" : "its counts were not read"}` })),
      ...list(s.queueCounts).map((q) => ({ queue: q.queue, first: q.paused ? 1 : 2, ...words(q), act: act(v, q.paused ? "queue-resume" : "queue-pause", q.paused ? "Resume" : "Pause", [["queue", q.queue]], { kind: q.paused ? null : "ghost", icon: q.paused ? "play" : "pause" }) })),
    ];
    const shown = (rows.length > JOBS_FIRST.queues ? [...rows].sort((a, b) => a.first - b.first) : rows).slice(0, JOBS_FIRST.queues);
    const boxes = (r) => { const n = (r.active ?? 0) + (r.waiting ?? 0); return n === 0 || n > 8 ? html`<span></span>` : html`<span class="sq" aria-hidden="true">${Array(r.active).fill(html`<i class="sq--run"></i>`)}${Array(r.waiting).fill(html`<i class="sq--free"></i>`)}</span>`; };
    return {
      end: "In numbers",
      body: html`${rows.length === 0 ? note("No queue was read.") : html`<ul class="mrow mrow--b" data-slot-above>${shown.map((r) => html`<li><a href="${href(r.queue)}"><b>${r.first === 0 ? html`${ui.mark("fix")} ` : null}${own(r.queue)}</b>${boxes(r)}<small>${r.text}</small></a>${r.act ?? null}</li>`)}</ul>`}${moreLink(rows.length - shown.length, "#p-wjc-qall")}${hostsUnread(s) ? note(QUEUES_UNREAD_TEXT) : null}`,
    };
  });
}

/** `p-wjc-sched`, Schedules: the next ones, after any that is overdue and, first of all, that some do not fire here. */
export function jobsNext(v) {
  return cardOf(JOBS_WORDS.schedules, "p-wjc-schedall", v, (s) => {
    const triggers = list(s.triggers?.triggers);
    const late = (x) => Boolean(x.next) && (x.next <= v.now || Number(x.overdueMs) > 0);
    const rows = [...list(s.schedulers)].sort((a, b) => Number(late(b)) - Number(late(a)) || (a.next ?? Infinity) - (b.next ?? Infinity));
    const first = rows.slice(0, JOBS_FIRST.schedules).map((x) => {
      const t = triggers.find((one) => one?.type === "cron" && one.id === x.key) ?? null;
      return {
        mark: late(x) ? ui.mark("fix") : "clock", href: Number.isSafeInteger(t?.index) ? hrefOf("trigger", { index: t.index }) : "#p-wjc-schedall",
        title: typeof t?.name === "string" && t.name !== "" ? t.name : x.key ?? "a schedule with no name",
        small: late(x) ? `overdue by ${ageText(x.overdueMs || v.now - x.next)}` : x.next ? html`next ${clockHtml(x.next, v.now)}` : "next start not recorded",
      };
    });
    const apart = schedulesApart(s, v) === null ? [] : [{ mark: ui.mark("fix"), href: "#p-wjc-schedall", title: SCHEDULES_APART_WORDS.heading, small: "why, and what to do about it" }];
    return {
      end: rows.length === 0 && apart.length === 0 ? null : "In full",
      body: html`${rows.length === 0 ? note(schedulesShort(s) ? "No schedule was read." : "No schedule is registered.") : null}${apart.length + first.length === 0 ? null : ui.lineList([...apart, ...first], { say: true })}${moreLink(rows.length - first.length, "#p-wjc-schedall")}${rows.length > 0 && schedulesShort(s) ? note(SCHEDULES_PART_TEXT) : null}`,
    };
  });
}

export function jobsPause(v) {
  const s = v.data?.snapshot;
  if (!s) return wfCard({ title: JOBS_WORDS.pause, body: html`${note(fleetUnreadText(v))}${killSwitchUnreadForms(v)}` });
  const st = pauseState(s);
  const online = workersOnline(s);
  const machines = list(s.hostBudgets).length;
  const beating = machines === 0 && registryReadInPart(s) ? "its machines were not read whole" : online.online !== null && machines === 0 ? (online.online > 0 ? `${plural(online.online, "worker")} connected, no machine registered` : "no machine registered") : online.online === null ? "its machines were not read whole" : online.atLeast && online.online === 0 ? NO_BEAT_READ : `${online.atLeast ? "at least " : ""}${online.online} of ${plural(Math.max(machines, online.online), "machine")} beating`;
  const inPaused = st.partial ? st.paused.reduce((n, q) => n + Number(q.counts?.waiting ?? 0) + Number(q.counts?.paused ?? 0), 0) : 0;
  const li = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  const queues = list(s.queueCounts).map((q) => q.queue);
  const asking = atWork(s, v).paused.length;
  const counted = (key, less = 0) => (Number.isFinite(s.queue?.counts?.[key]) ? `${hostsUnread(s) || queueErrorsOf(s).length > 0 ? "at least " : ""}${Math.max(0, s.queue.counts[key] - less)}` : "not read");
  return wfCard({
    title: st.all && !st.unknown ? JOBS_WORDS.resume : JOBS_WORDS.pause, sub: beating,
    body: html`${ui.banner({ status: st.off ? "attention" : "ok", sm: true, icon: st.partial || st.all ? "pause" : st.off ? "attention" : "play", title: st.title, body: st.partial ? `${plural(inPaused, "job")} in paused queues.` : null })}${fleetTrouble(v, s)}<ul class="wf-next">${li("queue", plural(queues.length, "queue"), queues.join(", ") || "none was read")}${li("running", `Running: ${counted("active", asking)}`, `a pause stops none of them${asking > 0 ? `; ${asking} more ${asking === 1 ? "waits" : "wait"} for ${answerWords(v)}` : ""}`)}${li("hourglass", `Delayed and held: ${counted("delayed")}`, "they wait until you resume")}</ul>${fleetResidentsNote(v)}${note(st.all && !st.unknown ? JOBS_WORDS.resumeSays : JOBS_WORDS.pauseSays)}${twoValkeys(v)}${canAct(v) ? note(JOBS_WORDS.previews) : note(operatorOf(v) ? JOBS_WORDS.readOnly : JOBS_WORDS.viewer)}${note(html`Read ${ageText(Math.max(0, v.now - Number(s.at ?? s.readAt ?? v.now)))} ago from ${operatorOf(v) ? html`<span class="code">${s.valkey ?? "the deployment's Valkey"}</span>` : "the deployment's Valkey"}.`)}`,
  });
}

// ---- Schedules -------------------------------------------------------------------------------------------------------------

export const jobsSchedules = card(JOBS_WORDS.schedulesAll, (s, v) => {
  const triggers = list(s.triggers?.triggers);
  const rows = list(s.schedulers).map((x) => {
    // The reader keeps null for a stall counter it could not read, and has no entry for a schedule that never stalled: only that is 0.
    const stall = typeof x.key === "string" ? s.schedulerStalls?.[x.key] : null;
    const stalls = typeof x.key === "string" ? (stall === null ? STALLS_UNREAD : `${stall ?? 0} of ${s.schedulerStallMax ?? "?"}`) : STALLS_UNREAD;
    const t = triggers.find((one) => one?.type === "cron" && one.id === x.key) ?? null;
    const name = typeof t?.name === "string" && t.name !== "" ? t.name : x.key ?? "a schedule with no name";
    const next = x.next ? html`next ${exactTimeHtml(x.next)}, ${x.next > v.now ? `in ${ageText(x.next - v.now)}` : `overdue by ${ageText(x.overdueMs || v.now - x.next)}`}` : "next start not recorded";
    return html`<li>${ui.icon("clock", { size: "sm" })}<span><b>${Number.isSafeInteger(t?.index) ? html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${name}</a>` : name}${x.project ? `, ${x.project}` : ""}</b><small><span class="code">${x.pattern ?? (x.every ? `every ${x.every} ms` : v.role === "agent" ? "pattern not in an agent's read" : "pattern not recorded")}</span> · ${next}${x.overdueMs && !x.next ? ` · overdue by ${ageText(x.overdueMs)}` : ""} · stalls ${stalls}</small></span></li>`;
  });
  // Over a list read in part (issue #986) no schedule read is not no schedule registered.
  return html`${rows.length === 0 ? note(schedulesShort(s) ? "No schedule was read." : "No schedule is registered.") : html`<ul class="wf-next">${rows}</ul>`}${schedulesShort(s) ? note(SCHEDULES_PART_TEXT) : null}${schedulesApart(s, v)}`;
}, { sub: (s) => schedulesCount(s) });

/** What Fleet's schedules say of the schedules that do not fire on their own, for the ledgers, the docs and the tests. */
export const SCHEDULES_APART_WORDS = Object.freeze({
  heading: "Schedules that do not fire here",
  held: "Schedules held by a disagreement",
  heldBody: "No schedule is added, changed or removed while the machines' triggers files or clocks differ. Those installed before keep firing.",
  unserved: "No machine serves it",
  unservedText: "its folder is on no machine that is up, so it never fires until one with the folder starts.",
  elsewhere: "Another machine serves it",
  elsewhereText: (hosts) => `it runs on ${hosts}. Fire now asks ${hosts.includes(" and ") ? "that machine's" : `${hosts}'s`} worker, from its History.`,
});

/**
 * Issue #1359 (row 11), the WorkJobsCalm card's part of three carry-over items: under the schedules, those that do not fire on
 * their own here. While the machines' files or clocks differ, every schedule is held, said with Copy the triggers file to the
 * machine that differs (`copyActs`); a schedule of this console's file that no live machine serves (none installed, over a whole
 * read, and no disagreement to explain it); and one another machine serves (`scheduleZones`), whose Fire now that machine's
 * worker takes from its History. Each only where the page read it; nothing where none holds.
 */
function schedulesApart(s, v) {
  const lines = [];
  const copy = copyTargetsOf(v);
  const crons = (s?.triggers?.triggers ?? []).filter((t) => t?.type === "cron" && t.off !== true && typeof t.id === "string" && Number.isSafeInteger(t.index));
  const whole = Array.isArray(s?.schedulers) && !schedulesShort(s) && s.schedulersUnread !== true;
  const zones = v?.data?.scheduleZones ?? null;
  const self = s?.doctorSelf ?? null;
  const named = (t) => (typeof t.name === "string" && t.name !== "" ? t.name : t.id);
  for (const t of crons) {
    const installed = Array.isArray(s?.schedulers) && s.schedulers.some((x) => x?.key === t.id);
    const serves = Array.isArray(zones?.[t.id]?.hosts) ? zones[t.id].hosts.filter((h) => typeof h === "string" && h !== self) : [];
    if (!installed && whole && copy === null) lines.push(html`<li>${ui.icon("attention", { size: "sm" })}<span><b>${SCHEDULES_APART_WORDS.unserved}</b><small><a class="link" href="${hrefOf("trigger", { index: t.index })}">${named(t)}</a>: ${SCHEDULES_APART_WORDS.unservedText}</small></span></li>`);
    else if (installed && serves.length > 0 && !(zones[t.id].hosts ?? []).includes(self)) lines.push(html`<li>${ui.icon("fleet", { size: "sm" })}<span><b>${SCHEDULES_APART_WORDS.elsewhere}</b><small><a class="link" href="${hrefOf("trigger-history", { index: t.index })}#p-wah-elsewhere">${named(t)}</a>: ${SCHEDULES_APART_WORDS.elsewhereText(listedNames(serves))}</small></span></li>`);
  }
  // A machine whose file is a copy a console made, its own kept: Put back, here too.
  const back = putBackActs(v);
  if (copy === null && lines.length === 0 && back === null) return null;
  const held = copy === null ? null : html`${ui.banner({ status: "attention", sm: true, title: SCHEDULES_APART_WORDS.held, body: SCHEDULES_APART_WORDS.heldBody })}${copyActs(v, copy)}`;
  return html`<div><h3 class="wf-h4">${SCHEDULES_APART_WORDS.heading}</h3>${held}${back}${lines.length > 0 ? html`<ul class="wf-next">${lines}</ul>` : null}</div>`;
}
/** Names in a sentence: a, b and c. */
const listedNames = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
