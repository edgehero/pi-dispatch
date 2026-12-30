import { UNATTRIBUTED_BACKEND, declarationOf, servesOf } from "@edgehero/pi-dispatch/backends";
import { otherAgentOf } from "../../run-agent.mjs";
import { agentLacksText } from "./agents.mjs";
import { CHAT_REFUSALS, QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { RECOVERY_CAP, RECOVERY_MAX_WAIT_MS, RECOVERY_TTL_MS, recoveryJobId } from "@edgehero/pi-dispatch/recovery-queue";
import { recordedEarlier } from "@edgehero/pi-dispatch/run-history";
import { beatAgeOf, doctorCountsText, doctorHostsOf, doctorProblems } from "../../doctor-view.mjs";
import { notOfferedRefs } from "../../held-models.mjs";
import { neverInContainer, outcomeNote } from "../../loaded-words.mjs";
import { MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS, mergeGateRows } from "../../merge-gate-view.mjs";
import { fromNewerRelease } from "../../newer-release.mjs";
import { DECLARATION_TEXT, PROPERTY_LABEL, RUN_RECORD_UNREAD, forgeLinkOf, isProgressSnapshot, noStepLine, progressAbsentText, progressStaleFor, recordRecovery, runPlaces, runPlacesText, sandboxShellRefusal, transcriptAbsentText } from "../../read-model.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { stepLine } from "../../skill-steps-words.mjs";
import { REASON_HELD_TEXT, VENUE_LABEL, capitalised, docsHref, outcomeWord, recordReason, shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { poolAheadHtml, poolDrawnHtml } from "../pool-named.mjs";
import { runPathLink } from "../run-path.mjs";
import { PAUSE_WORDS, askEnded, pauseHtml, pauseLineHtml, pauseStandsAs, runPauseOf } from "../pause-part.mjs";
import { BUCKET_STATES, LIFE_STATES, PAUSE_STATE_OF, WAIT_STATES, familyOf } from "../run-states.mjs";
import { sandboxBrowserLink, sandboxCopy, sandboxDriverLine, sandboxNativeLink } from "../sandbox-links.mjs";
import { explainWait, leversHtml, partsHtml as waitPartsHtml, waitActionsOf, waitContextOf, waitLinksOf } from "../wait-words.mjs";
import { HOSTS_UNREAD, RUN_ID_RE, SHELLS_SHOWN, ageText, bannerCut, canAct, cell, clockHtml, costText, count, exactTimeHtml, hostOperation, hostPartCase, hostsUnread, msOf, registryReadInPart, rowLastSeen, runCost, runLink, runLoginsHtml, shellsShort, staleText, targetLink, timeHtml, upgradeLeverCtx, waitsForMachine, cancellable } from "./common.mjs";
import { wfCard } from "./frame.mjs";
import { hrefTo } from "./overview.mjs";
import { pausedRequestOf, requestOfRun } from "./request.mjs";
import { forkOffer, messageNotTaken, ownTaskLink, ownTaskOf, rerunRefusal } from "./run-actions.mjs";
import { NOT_RECORDED, endedProgress, endedTranscriptLine, failedCallsKept, pullOver, recoveryRows, runCould, runEndedActs, runEndedHeadline, runEndedProps, starterText } from "./run-ended.mjs";
import { ASKING, REASON_FIXES, TRANSCRIPT_UNREAD_TEXT, callWords, councilLink, kindLabel, letGoOnBy, letGoOnHtml, letPiGoOn, neededText, phaseBody, possibleCalls, reasonHtml, recordOf, recoveredFrom, recordProgressBody, recordSteps, refusedBeforeStart, runEnded, runIdOf, runningWithoutRecord, startedNowHtml, stepDuration } from "./run-parts.mjs";
import { windowFloor } from "./runs.mjs";
import { titleOf } from "./tasks.mjs";

/**
 * The run page of a run that has not ended (issue #1360, the WorkRunLiveCalm card): at work, in line, asking a person, answered,
 * recovering, refused before it started, or not known; and the parts it shares with an ended run's page (`run-ended.mjs`): the
 * workspace, the recovery, the merge gate and who moves a failure on.
 *
 * ONE STATE LEADS. `runStateOf` says which row of `run-states.mjs` the page is, and every panel here asks it, so the title, the
 * sentence and the action cannot say three things. A FACT NOBODY HOLDS IS SAID AS NOT KNOWN: a run at work has no record, so what
 * it cost, loaded and was allowed is "said when it ends", never a guess, and what started it is its automation's row or nothing.
 *
 * A VIEWER READS STATES, STEPS AND TIMES, never pi's words, a cost, a command or a button. The rules every panel keeps are in
 * `../panels.mjs`'s header.
 */

const operatorOf = (view) => view.role === "operator";

/** Pairs as the card's `wf-props`, those with no value left out; null where none has one. */
function props(pairs) {
  const kept = pairs.filter(([, value]) => value !== null && value !== undefined && value !== "");
  return kept.length === 0 ? null : html`<dl class="wf-props">${kept.map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
}
const say = (text) => html`<p class="wf-say"><span>${text}</span></p>`;
const small = (text) => html`<p class="wf-sys__l">${text}</p>`;
const acts = (...buttons) => { const kept = buttons.flat().filter(Boolean); return kept.length === 0 ? null : html`<div class="tk__acts">${kept}</div>`; };
const idLike = (id) => typeof id === "string" && RUN_ID_RE.test(id);

// ---- which state it is in --------------------------------------------------------------------------------------------

/** Whether a record is one of a run whose container never started and that a person, or its queue, stopped. */
const cancelledBeforeStart = (r) => outcomeWord(r.outcome, recordReason(r)).word === "cancelled";

/**
 * The progress of the recovery a lost attempt goes on as, or null. A recovery writes under its RUN's key, where the lost attempt's own
 * last word stands until it does, so only a key that began after the lost attempt's record ended is the recovery's.
 */
export function recoveryKey(view, r) {
  const g = view.data?.recoveryProgress?.progress ?? (view.data?.progressContinues ? view.data?.progress : null);
  if (!isProgressSnapshot(g)) return null;
  // Its host's clock may be behind the lost one's: where the queue names it at work, its own start, by that same clock, says it.
  const active = view.data?.chat?.activeJobId, began = idLike(active) && active !== r.jobId ? msOf(view.data?.recoveryLive?.startedAt) : Number.NaN;
  return g.startedAt > msOf(r.endedAt) || g.startedAt >= began ? g : null;
}

/** The job a run goes on as: a recovery of it at work (`live`; `quiet` how long it wrote nothing, as `quietOf` says) or in line; null for a run that goes on under its own id or not at all. */
function goesOnAs(view, r) {
  const chat = view.data?.chat ?? null;
  const other = (id) => (idLike(id) && id !== r.jobId ? id : null);
  if (recordReason(r) !== "recovery-enqueued") return null;
  const active = other(chat?.activeJobId), queued = other(chat?.queuedJobId);
  const key = recoveryKey(view, r), quiet = quietOf(key, view.now);
  if (active !== null) return { id: active, live: true, quiet };
  if (queued !== null) return { id: queued, live: false, quiet: null };
  const as = other(view.data?.progressContinues?.as);
  return as !== null && key !== null && !key.ended ? { id: as, live: true, quiet } : null;
}

/** The live snapshot of the attempt after the one whose record is here: an infra retry keeps the job id, so the key is a later attempt's when it began after that record ended. */
export function laterProgress(view, r) {
  const g = view.data?.progress;
  return isProgressSnapshot(g) && !view.data?.progressContinues && g.startedAt > msOf(r.endedAt) ? g : null;
}

/** Whether the planner, or the chat's facts, say this page cannot take the answer of the run that asked. */
function answerRefusedHere(view) {
  const chat = view.data?.chat ?? null;
  if (typeof view.data?.chatAnswer?.refusal === "string") return true;
  return chat !== null && typeof chat === "object" && !chat.unreachable && typeof chat.mode === "string" && chat.mode !== "reply";
}

/** The states of a run that works, or goes on by itself: at work or in line again under its own id, or as a recovery. */
const GOES_ON = Object.freeze(["working", "quiet", "working-again", "queued-again", "waits-machine", "recovering", "recovery-queued"]);

export const quietOf = (g, now) => (isProgressSnapshot(g) ? progressStaleFor(g, now) : null);

/** What `pause-part.mjs` takes beside the wait of the page's run: the question, whether it is answered, and whether it is a set. That
 * pi-dispatch is paused is the worker's own word here (`hold`), once it looks at an answer: this page reads no queue's state for it. */
function pauseFacts(view, pause) {
  const q = view.data?.question?.question ?? null, asks = q !== null && q.id === pause.id;
  const ended = asks && askEnded(q.state), answered = asks && !ended && (q.state !== "open" || typeof view.data?.questionAnswering?.jobId === "string");
  return { id: pause.id ?? null, answered, ended, several: asks && Array.isArray(q.set) && q.set.length > 1 };
}
/** Whether a run of this state stands still in a sandbox that waits: nothing of it runs, so no clock of its work goes on. */
export const standsStill = (s) => s !== null && s.pause !== undefined;

/** The job of this run in the waiting list, or null: it started, or the list was cut before it, or not read. */
export function waitingRow(view) {
  const jobId = typeof view.query?.id === "string" ? view.query.id : null;
  const rows = Array.isArray(view.data?.waiting?.rows) ? view.data.waiting.rows : [];
  return jobId === null ? null : rows.find((x) => x?.jobId === jobId) ?? null;
}

/**
 * The state of a run that has not ended, `{ id, ...what it needs }`, `id` a key of `LIFE_STATES`; null for one that has. With no
 * record the order is what is known first: an id that is none, a run at work, one in line, a record that could not be read, a job
 * that ended elsewhere, a place that could not be read, and only then that there is no such run. The tone is the job's: nothing
 * here says "failed" of a run this page knows no failure of.
 */
export function runStateOf(view) {
  if (runEnded(view)) return null;
  const got = view.data?.run, r = recordOf(view), chat = view.data?.chat ?? null;
  // Issue #1567: its job reads active all the while, and its worker says that its sandbox waits: that word is first.
  const waits = runPauseOf(view.data);
  if (waits?.own === true) return { id: PAUSE_STATE_OF[pauseStandsAs(waits.pause, pauseFacts(view, waits.pause))], pause: waits.pause };
  const job = chat?.jobState ?? null, inLine = typeof job === "string" && QUEUED_STATES.includes(job);
  if (r === null || typeof r !== "object") {
    if (got?.invalid) return { id: "not-an-id" };
    if (runningWithoutRecord(view)) { const quiet = quietOf(view.data?.progress, view.now); return quiet === null ? { id: "working" } : { id: "quiet", quiet }; }
    if (inLine || waitingRow(view) !== null) return { id: "queued" };
    // A record neither side said it does not hold (`missing`) is one this page could not read, whatever it was handed.
    if (got?.missing !== true) return { id: "unread", why: typeof got?.unreadable === "string" ? got.unreadable : RUN_RECORD_UNREAD };
    if (job === "completed" || job === "failed") return { id: "ended-unread" };
    const told = view.data?.runPlaces;
    const places = told !== null && typeof told === "object" && typeof told.shown === "boolean" && Array.isArray(told.unread) ? told : runPlaces({ run: got, lookup: view.data?.chat, transcript: view.data?.transcript, progress: view.data?.progress });
    if (!places.shown && places.unread.length > 0) return { id: "untold", places: places.unread };
    return typeof job === "string" ? { id: "unnamed", job } : { id: "absent" };
  }
  if (refusedBeforeStart(r)) return { id: cancelledBeforeStart(r) ? "cancelled" : "refused" };
  const next = goesOnAs(view, r);
  if (next !== null) return { id: next.live ? "recovering" : "recovery-queued", next: next.id, quiet: next.quiet };
  const again = laterProgress(view, r);
  if (job === "active" || (again !== null && !again.ended)) { const quiet = quietOf(again, view.now); return quiet === null ? { id: "working-again" } : { id: "quiet", quiet }; }
  if (inLine) return { id: "queued-again" };
  if (waitsForMachine(view.data)) return { id: "waits-machine" };
  if (again !== null) return { id: "again-ended" };
  // It goes on as another job (`runEnded` says it has not ended) and no id this page can name says which.
  if (!ASKING.includes(recordReason(r))) return { id: "recovering", next: null, quiet: quietOf(recoveryKey(view, r), view.now) };
  // It asked a person. Whether it still waits is the queue's and the question's to say.
  if (chat?.unreachable) return { id: "queue-unread" };
  const taken = [chat?.answeringJobId, chat?.newer?.jobId].find(idLike) ?? null;
  if (chat?.says === CHAT_REFUSALS.answered) return { id: "answered", next: taken };
  if (chat?.says === CHAT_REFUSALS.answering) return { id: "being-answered", next: taken };
  if (chat?.says === CHAT_REFUSALS.parkedTooMany) return { id: "asks-too-many" };
  if (chat?.says === CHAT_REFUSALS.parkedUnknown) return { id: "asks-unknown" };
  if (r.question?.cue === QUESTION_TODO_CUE) return { id: "asks-todo" };
  if (recordReason(r) === "awaiting-approval" && typeof view.data?.chatAnswer?.refusal !== "string") return { id: "asks-approval", later: taken };
  return { id: answerRefusedHere(view) ? "asks-elsewhere" : "asks" };
}

/** Whether the request itself is drawn on the page, which then says what it waits for and holds the page's one solid button. */
const requestDrawn = (view, id) => (id === "asks-todo" ? operatorOf(view) && Boolean(view.data?.question?.question) : ["asks", "asks-approval", "asks-elsewhere"].includes(id) && view.data?.chat?.mode === "reply" && requestOfRun(view.data) !== null);

/** Whether the request leads the page: it is drawn in full (`pages.mjs` places it first in the main column). */
export const requestLeads = (view) => { const s = runStateOf(view); return s !== null && requestDrawn(view, s.id); };

/** Whether the state card says what the Chat card would say of a run nobody can chat with, so that card is left out. */
export function chatSaidByState(view) {
  const chat = view.data?.chat ?? null;
  const s = runStateOf(view);
  if (s === null || chat === null) return false;
  // Nothing of it has run, so there is no session to talk to, whatever its automation keeps.
  if (["queued", "refused", "cancelled"].includes(s.id)) return true;
  // Nothing in a sandbox that waits reads a message; the answer's own form is the request's.
  if (standsStill(s)) return true;
  // The chat's facts judge a run that asked for an approval as any finished one (`chatModeOf`), and it is not over: whoever decides it.
  // Who answered it through the fleet chat stands in the chat panel, so that one is drawn.
  if (s.id === "asks-approval") return chat.mode !== "reply" && !view.data?.chatAnswered?.run;
  return chat.unreachable === true || (chat.mode === null && !view.data?.chatAnswered?.run);
}

// ---- the state, in one sentence with its one action -------------------------------------------------------------------

/** Every console page's address, for a wait's levers (`leversHtml`). */
const WAIT_LINKS = waitLinksOf(PAGE_PATHS);
const leverHref = (l) => { const base = ui.pageHref(WAIT_LINKS, l.page, l.query ?? null); return base === null ? null : l.anchor ? `${base}#${l.anchor}` : base; };

/** What a waiting job is, by its table's row: `{ row, state, ex }`, or null where the waiting list does not hold it. */
function waitOf(view) {
  const row = waitingRow(view);
  if (row === null) return null;
  // Issue #1340: with the subscriptions' state and the clock, so a sign-in only a person can renew is said as one.
  const ex = explainWait(row, waitContextOf({ subscriptionAuth: view.data?.waitingSubscriptions, triggers: view.data?.waitingTriggers }, operatorOf(view) ? "operator" : "viewer", Number.isFinite(view.now) ? view.now : null, view.data?.loginText));
  const why = row.pausedUnknown !== true && row.goneHost === undefined && row.bucket !== "due" && row.known === true && Object.hasOwn(WAIT_STATES, row.why ?? "") ? WAIT_STATES[row.why] : null;
  const bucket = typeof row.goneHost === "string" ? "gone-host" : row.pausedUnknown === true ? "slot-or-pause" : Object.hasOwn(BUCKET_STATES, row.bucket ?? "") ? row.bucket : "none";
  return { row, state: why ?? BUCKET_STATES[bucket], ex };
}

/** The first of the state's own moves that applies to this row, `{ action }` or `{ lever }`, or null. */
function waitMove(view, { row, state, ex }) {
  const own = waitActionsOf(row, upgradeLeverCtx(view));
  for (const name of state.act) {
    const action = own.find((a) => a.action === name);
    if (action) return { action };
    // A host nobody names is Fleet's, as `WAIT_REASONS` links it.
    const lever = ex.levers.find((l) => l.kind === "page" && (l.page === name || (name === "host" && l.page === "fleet")));
    if (lever) return { lever };
  }
  return null;
}

/**
 * Why a job in line waits (issue #1298): the worker's own sentence, what holds it, the one move that takes it on as a button, and
 * the others as links. A viewer reads where an operator changes it.
 */
function waitBody(view, wait) {
  const { row, ex } = wait;
  const move = waitMove(view, wait);
  const act = canAct(view);
  const button = move === null ? null
    : move.action ? (act ? ui.actForm({ action: move.action.action, hidden: move.action.fields, label: move.action.label, kind: ["sm", ...(move.action.action === "start-now" ? ["paid"] : [])] }) : null)
    : operatorOf(view) && leverHref(move.lever) !== null ? ui.btn({ href: leverHref(move.lever), label: move.lever.label, kind: ["sm"] }) : null;
  const buttonAction = button !== null && move.action ? move.action.action : null;
  const others = act ? waitActionsOf(row, upgradeLeverCtx(view)).filter((a) => a.action !== buttonAction).map((a) => ui.actForm({ action: a.action, hidden: a.fields, label: a.label, kind: ["sm", "ghost"] })) : [];
  // This page is where Start now is pressed, so its own link is not said; nor is a cooldown's page beside its button.
  const drawn = (l) => (l.page === "run" && l.query?.id === view.query?.id) || (l === move?.lever && button !== null) || (l.anchor === "p-wm2-cool" && act && waitActionsOf(row, {}).some((a) => a.action === "cooldown-clear"));
  const levers = leversHtml(ex.levers.filter((l) => !drawn(l)), { href: (name, query) => ui.pageHref(WAIT_LINKS, name, query), operator: operatorOf(view) });
  const free = ex.freeAt !== null && ex.freeAt !== ex.nextLookAt ? html` It frees up at ${exactTimeHtml(ex.freeAt)}.` : null;
  const by = ex.selfClears === true ? "It starts by itself once that is over." : ex.selfClears === false ? "It waits until somebody changes that." : null;
  return html`${say(html`Why it waits: ${waitPartsHtml(ex.why)}${ex.blocker === null ? null : html`. ${waitPartsHtml(ex.blocker)}`}.${free}`)}${acts(button, ...others)}${levers === null ? null : small(html`${operatorOf(view) ? "Also" : "Where an operator changes it"}: ${levers}`)}${by === null ? null : small(by)}`;
}

/**
 * The card that says which state the run is in (`p-wrl-state`): its title, one sentence and one action. For a run at work, whose
 * progress leads, only that a council let it go on; for one refused, whose cause leads (`p-wrl-refused`); and where its request is drawn.
 */
export function runState(view) {
  const s = runStateOf(view);
  if (s === null || s.id === "refused" || s.id === "cancelled") return html``;
  if (requestDrawn(view, s.id)) return html``;
  // Issue #1241: nobody was asked before it went on, so its page says so first, and how a person still says no to it.
  const council = letGoOnHtml(view, { works: s.id !== "queued" });
  if (standsStill(s)) return pausedCard(view, s, council);
  if (GOES_AT_IT.includes(s.id) && view.data?.questionPauses?.unread === true) return wfCard({ title: "Whether it waits is not known", body: html`${say(PAUSE_WORDS.unread)}${council}${s.id === "quiet" ? small(quietText(view, s)) : null}` });
  // Issue #1567: a run that waited says that it goes on with the answer, and what changed meanwhile.
  const woke = view.data?.questionPauses?.woke ?? null;
  const goesOn = !["working", "working-again"].includes(s.id) || woke === null ? null : pauseLineHtml(woke, { now: view.now, you: operatorOf(view), working: true });
  if (s.id === "working" && goesOn !== null) return wfCard({ title: LIFE_STATES.working.title, body: html`${goesOn}${council}` });
  if (s.id === "working") return council === null ? html`` : wfCard({ title: "A council let it go on", body: council });
  // A recovery with no sign of life is that before it is a recovery, as a run at work is.
  const paused = s.id === "recovering" ? recoveryPause(view) : null;
  const silent = s.id === "recovering" && paused === null && Number.isFinite(s.quiet), row = LIFE_STATES[silent ? "quiet" : s.id];
  const r = recordOf(view);
  if (s.id === "queued" || s.id === "queued-again") {
    const wait = waitOf(view);
    return wait === null
      ? wfCard({ title: row.title, body: html`${say(inLineText(view, row, s))}${council}${small("Why it waits is not in the waiting list this page read. The next update looks again.")}` })
      : wfCard({ title: wait.state.title, sub: s.id === "queued" ? "in line" : "in line again", body: html`${waitBody(view, wait)}${council}${small(inLineText(view, row, s))}` });
  }
  const text = {
    unread: () => runUnreadText(s.why),
    untold: () => runUntoldText(s.places),
    unnamed: () => `The queue holds this job in a state this console does not name yet (${s.job}); its run record is not readable here.`,
    quiet: () => quietText(view, s),
    "waits-machine": () => `${r.hostWait === "disk-full" ? "The disk of its machine was full" : "Its machine stopped answering"} while it ran, so this try did not fail by itself. The same run goes once more, by itself, when that machine is well again.`,
    asks: () => reasonHtml(view, { token: recordReason(r), said: explainReason(recordReason(r)), word: null }),
    recovering: () => (silent ? html`${capitalised(staleText(s.quiet))}: the recovery this run goes on as${s.next === null ? "" : html`, ${runLink(s.next)}`}. Fleet shows whether ${view.data?.recoveryLive?.host || "its machine"} still beats.` : ui.withCode(row.say)),
  }[s.id === "asks-approval" ? "asks" : s.id]?.() ?? ui.withCode(row.say);
  const forge = (label) => { const href = r === null ? null : forgeLinkOf(r, view.env); return href === null ? null : ui.outLink({ href, label, btn: "sm" }); };
  const button = {
    runs: () => ui.btn({ href: hrefOf("runs"), label: "Open Runs", kind: ["sm"], icon: "runs" }),
    host: () => { const href = typeof r?.host === "string" ? hrefTo(view, "host", { name: r.host }, "fleet") : null; return href === null ? null : ui.btn({ href, label: `Open ${r.host}`, kind: ["sm"], icon: "fleet" }); },
    fleet: () => ui.btn({ href: hrefOf("fleet"), label: "Open Fleet", kind: ["sm"], icon: "fleet" }),
    continues: () => (idLike(s.next) ? ui.btn({ href: hrefOf("run", { id: s.next }), label: `Open ${s.next}`, kind: ["sm"], icon: "chev-r" }) : null),
    forge: () => forge("Answer it on the forge"),
    // Drawn only where the request is not, which its task and Needs you then hold.
    answer: () => { const item = operatorOf(view) ? workItemOfRun(r) : null; return operatorOf(view) ? ui.btn({ href: (item === null ? null : hrefTo(view, "task", { item })) ?? hrefOf("parked"), label: item === null ? "Open Needs you" : "Open its task", kind: ["sm"], icon: "chev-r" }) : null; },
  }[row.act]?.() ?? null;
  // Issue #1470: a To do is reported in the console alone, and its task's page takes it where this one does not draw it.
  const more = s.id === "working-again" && workingOn(view) !== null ? small(`This try works on ${workingOn(view)}.`)
    : s.id === "asks-approval" ? small(html`${s.later === null ? null : html`Another run on the same item came after it: ${runLink(s.later)}. `}Whether it was decided since is on its task, or on Needs you while it still waits.`)
    : s.id === "waits-machine" ? small("It keeps the run it was counted for. After a day without its machine it ends as failed. What stands beside is the try that was stopped.")
    : s.id === "answered" && s.next === null ? small("Which run took the answer is not known here.")
    : s.id === "recovering" && s.next === null ? small("Which run goes on with it is not known here.")
    : s.id === "recovery-queued" ? small(`It waits ${RECOVERY_TTL_MS / 3_600_000} hours for that host, longer while the host is alive, and at most ${RECOVERY_MAX_WAIT_MS / 86_400_000} days.`) : null;
  return wfCard({ title: row.title, body: html`${say(text)}${paused}${goesOn}${council}${acts(button)}${more}` });
}

/** The states of a run this page takes to be at work, which one whose sandbox waits looks like where that could not be read. */
const GOES_AT_IT = Object.freeze(["working", "quiet", "working-again"]);
const quietText = (view, s) => `${capitalised(staleText(s.quiet))}. Fleet shows whether ${workingOn(view) ?? "its machine"} still beats.`;

/** The line of the recovery this run goes on as, where that one waits: its own page holds the request and the buttons. */
function recoveryPause(view) {
  const waits = runPauseOf(view.data);
  return waits === null || waits.own ? null : pauseHtml(waits.pause, view, { ...pauseFacts(view, waits.pause), you: false, acts: false, alone: true });
}

/**
 * The card of a run whose sandbox waits (issue #1567): the line its task's page draws, with Keep a day longer and Free it now. The
 * request is the next card, whole; where that is not drawn (its answer was sent, or it could not be read) its task holds it.
 */
function pausedCard(view, s, council) {
  const facts = pauseFacts(view, s.pause), drawn = pausedRequestOf(view.data) !== null;
  const line = s.id === "waking" ? pauseLineHtml(s.pause, { now: view.now, you: operatorOf(view), several: facts.several, working: true }) : pauseHtml(s.pause, view, { ...facts, you: operatorOf(view) && (drawn || facts.answered), alone: true });
  const q = view.data?.question?.question ?? null;
  const unread = !facts.answered && !facts.ended && !drawn ? small(view.data?.question?.unreachable ? PAUSED_WORDS.requestUnread : PAUSED_WORDS.requestElsewhere) : null;
  const item = drawn || !operatorOf(view) || s.id === "waking" ? null : workItemOfRun(q !== null && typeof q.target === "string" ? q : view.data?.activeRun ?? {});
  const task = item === null ? null : hrefTo(view, "task", { item });
  const cancel = canAct(view) && view.data?.chat?.jobState === "active" && !["waking", "paused-ending"].includes(s.id) ? small(PAUSED_WORDS.cancel) : null;
  return wfCard({ title: LIFE_STATES[s.id].title, sub: ["waking", "paused-ending"].includes(s.id) ? null : "its sandbox waits", body: html`${line}${council}${unread}${task === null ? null : acts(ui.btn({ href: task, label: "Open its task", kind: ["sm"], icon: "chev-r" }))}${cancel}` });
}

/** What this page alone says of a run whose sandbox waits; the rest is `PAUSE_WORDS`'. */
export const PAUSED_WORDS = Object.freeze({
  requestUnread: "What it asked could not be read here.",
  requestElsewhere: "What it asked is not on this page.",
  cancel: "Cancel ends this run and closes its sandbox. The question stays open, and its answer then starts a new run.",
  progress: "until it paused",
  transcript: "What it streamed until it paused. It goes on here when pi does.",
  shell: "Its sandbox waits, and nobody can open a shell in one that does.",
});

/** Whether the waiting list says that a try of this job started before the one it waits for: its record is not here where the page has none. */
const startedBefore = (row) => row !== null && (row.attemptsMade > 0 || row.stalled > 0);

/** What being in line means for this run: `row`'s sentence, but never "not started yet" of a job the queue saw start. */
const inLineText = (view, row, s) => (s.id === "queued" && startedBefore(waitingRow(view)) ? "An earlier try of this run started, and its record is not here. This is the wait for its next one." : row.say);

/** The sentence for a run whose record could not be read (`readRunById`'s `unreadable`, what could not be read). */
export function runUnreadText(why) {
  return `${capitalised(String(why))}, so this page cannot say what the run did. Reload to try again.`;
}

/**
 * The sentence for a run whose record both sides said they do not hold while no other place shows a run and some could not be read
 * (`runPlaces`' `unread`, in `RUN_PLACES`' words): the page names what it could not read rather than say there is no run.
 */
export function runUntoldText(unread) {
  return `No record of this run is in this host's history or the fleet's run mirror, but this page could not read ${runPlacesText(unread)}, so it cannot say whether the run exists. Reload to try again.`;
}

// ---- the head ---------------------------------------------------------------------------------------------------------

/** The run's facts there are now: its record's, else its live ones. */
const factsOf = (view) => recordOf(view) ?? view.data?.activeRun ?? null;

/** The machine the run works on now, by its live facts alone: a record beside a run at work is an earlier try's, whose machine may be another. */
export const workingOn = (view) => (typeof view.data?.activeRun?.host === "string" && view.data.activeRun.host !== "" ? view.data.activeRun.host : null);

/** A run's title before it has ended: its task's title for an operator, its task's reference else; null for one on no task (its id is its title). */
export function runLiveTitle(view) {
  const facts = factsOf(view);
  if (runEnded(view) || facts === null) return null;
  const item = workItemOfRun(facts);
  return item === null ? null : titleOf(view, item) ?? shortRef(item);
}

/** Where a run at work is: its skill's step, else pi's phase by its number, for every role; null where it said neither. */
function whereText(g) {
  if (!isProgressSnapshot(g)) return null;
  if (g.skillSteps?.reported === true) return stepLine(g.skillSteps, { running: true }).replace(/\.$/, "");
  return g.phase ? `Phase ${g.phase.index + 1} of ${count(Math.max(g.phases.length, g.phase.index + 1))}` : null;
}

/**
 * The state's badge, `[status, word]`. A state with a record that asks is its own outcome's (`outcomeBadge`), "awaiting input", only
 * where the page knows that it still waits: where it does not, the badge says what the record holds, that it asked.
 */
const BADGES = Object.freeze({
  working: ["running", "Working"], quiet: ["attention", "No sign of life"], "working-again": ["running", "Working again"], "again-ended": ["idle", "Ended"], recovering: ["running", "Recovering"], "recovery-queued": ["idle", "Recovery in line"],
  paused: ["parked", "Paused"], "paused-turn": ["parked", "Gave its turn"], "paused-line": ["parked", "In line"], "paused-lock": ["refused", "Holds a lock"], "paused-asleep": ["idle", "Asleep"], "paused-sent": ["idle", "Answered"], "paused-ending": ["idle", "Closing"], waking: ["running", "Working"],
  queued: ["idle", "In line"], "queued-again": ["idle", "In line again"], "waits-machine": ["attention", "Waits for its machine"], answered: ["idle", "Answered"], "asks-unknown": ["idle", "Asked a person"], "asks-too-many": ["idle", "Asked a person"], "queue-unread": ["idle", "Asked a person"], "asks-approval": ["attention", "Asked for approval"], "being-answered": ["idle", "Being answered"], refused: ["refused", "Refused"], cancelled: ["idle", "Cancelled"],
});

/** The line under the title: the task's reference, the attempt's id, the state, and where it is. */
export function runHeadline(view) {
  const s = runStateOf(view);
  if (s === null) return runEndedHeadline(view);
  const r = recordOf(view), facts = factsOf(view), item = facts === null ? null : workItemOfRun(facts);
  const key = s.id === "recovering" && Number.isFinite(s.quiet) ? "quiet" : s.id === "asks-approval" && requestDrawn(view, s.id) ? null : s.id;
  const known = key !== null && Object.hasOwn(BADGES, key) ? ui.badge(...BADGES[key]) : r !== null ? (outcomeNote(r) !== null ? ui.badge("attention", outcomeNote(r)) : ui.outcomeBadge(r.outcome, recordReason(r))) : ui.badge("idle", "Not known");
  const wait = s.id === "queued" || s.id === "queued-again" ? waitOf(view) : null;
  const where = wait !== null ? wait.state.title
    : standsStill(s) ? (s.id === "waking" ? "goes on with the answer" : s.id === "paused-ending" ? "its question is closed" : pauseFacts(view, s.pause).answered ? "its answer was sent" : "waits for an answer")
    : idLike(s.next) ? html`goes on as <span class="code">${s.next}</span>`
    : s.id === "working" || s.id === "working-again" ? whereText(view.data?.progress) : null;
  return html`${item !== null && titleOf(view, item) !== null ? html`<span class="tk__ref">${shortRef(item)}</span> ` : null}${runLiveTitle(view) === null || runIdOf(view) === null ? null : html`<span>attempt <span class="code">${view.query.id}</span></span> `}${known}${where === null ? null : html` <span>${where}</span>`}`;
}

/** The head's end: an ended run's (`runEndedActs`), or Cancel, quiet, while there is a job of this id to stop. Its preview opens under the head. */
export function runActs(view) {
  if (runEnded(view)) return runEndedActs(view);
  const id = runIdOf(view);
  if (!canAct(view) || id === null) return html``;
  const form = (action, hidden) => ui.actForm({ action, hidden, label: "Cancel", kind: ["sm", "ghost"], icon: "cancel", slotTo: "p-viewer" });
  // The queue's word is on the job this run goes on as where that is another: its own page stops that one.
  const active = view.data?.chat?.activeJobId;
  if (view.data?.chat?.jobState === "active" && (!idLike(active) || active === id)) return form("cancel-active", [["jobId", id]]);
  if (waitsForMachine(view.data)) return form("cancel-queued", [["jobId", id]]);
  const row = waitingRow(view);
  return row !== null && cancellable(row) ? form("cancel-queued", [["jobId", id], ["queue", row.queue]]) : html``;
}

// ---- progress ---------------------------------------------------------------------------------------------------------

/**
 * The live snapshot (issue #644), for every role: its skill's steps or pi's phases, then integers, times and charset-checked tool
 * names. A STALE one (`progressStaleFor`: no write past the worker's heartbeat) says so, and its open calls read as open at the
 * last update, never as running now with an age the console's clock keeps growing.
 */
function liveBody(g, view, pause = null) {
  // Issue #1567: its worker writes on while its sandbox waits, but nothing in it does: what it did last is at the latest when it paused.
  const at = pause === null || !Number.isSafeInteger(pause.since) ? g.updatedAt : Math.min(g.updatedAt, pause.since);
  const now = view.now, stale = pause === null ? progressStaleFor(g, now) : null;
  const words = callWords(g.skillSteps);
  const max = view.data?.activeRun?.maxTurns;
  const open = (r) => (pause !== null ? `open ${at >= r.since ? ageText(at - r.since) : "-"} when it paused` : stale === null ? (Number.isFinite(now) && now >= r.since ? ageText(now - r.since) : "-") : `open ${g.updatedAt >= r.since ? ageText(g.updatedAt - r.since) : "-"} at the last update`);
  const recent = [...g.recent].reverse().slice(0, 3);
  const last = recent.length === 0 ? null : html`<ul class="wf-att">${recent.map((r) => html`<li>${ui.icon(r.status === "ok" ? "done" : "failed", { size: "sm" })}<span><span class="code">${r.tool}</span> ${r.status}</span><span class="muted">${stepDuration(r.durationMs)} · ${timeHtml(r.at, now)}</span></li>`)}</ul>`;
  const facts = props([
    ["Turn", `${count(g.turn)}${Number.isSafeInteger(max) ? ` of ${max}` : ""}`],
    [words.many, `${count(g.steps)}${g.failed > 0 ? `, ${count(g.failed)} failed` : ""}`],
    ["Now", g.running.length === 0 ? words.idle.replace(/\.$/, "") : g.running.map((r, i) => html`${i === 0 ? "" : ", "}<span class="code">${r.tool}</span> ${open(r)}`)],
    ["Last word", timeHtml(at, now)],
    [words.interrupted, g.interrupted > 0 ? count(g.interrupted) : null],
    ["Replayed calls", Number.isSafeInteger(g.replayed) ? count(g.replayed) : null],
    ["Earlier runs of this session", g.prior ? `${count(g.prior.turns)} turns, ${count(g.prior.steps)} ${words.count} before this run resumed the session` : null],
  ]);
  // Issue #1634: no step for an hour, and what keeps it going. Not of one that waits, nor of one whose worker went silent.
  const idle = pause === null && stale === null ? noStepLine(g, now) : null;
  return html`<div class="wf-stack" data-progress-at="${String(g.updatedAt)}">${idle === null ? null : say(idle)}${phaseBody(g, operatorOf(view), { running: pause === null && stale === null && !g.ended })}${facts}${last === null ? small(words.none) : html`<div data-live-fold>${foldHtml(words.recent, last, { sub: `the last ${recent.length}` })}</div>`}</div>`;
}

/**
 * How far it is (`p-wrl-progress`, issue #644): a run at work, from its live key; one that stopped to ask, from its record; and a
 * run that goes on as a recovery, whose key is the RUN's and so the recovery's (issue #662): that is said, with its own under it.
 * Nothing for a run that never started, and none where the page's state card already says why there is nothing.
 */
export function runLiveProgress(view) {
  const s = runStateOf(view);
  if (s === null || s.id === "refused" || s.id === "cancelled") return html``;
  const r = recordOf(view), g = view.data?.progress ?? null;
  const card = (body, sub = null) => wfCard({ title: "Progress", sub, body });
  const running = r === null ? (isProgressSnapshot(g) ? g : null) : laterProgress(view, r);
  if (running !== null && standsStill(s)) return card(liveBody(running, view, s.pause), s.id === "waking" ? null : PAUSED_WORDS.progress);
  if (running !== null) return running.ended ? card(html`${small(`The run has ended (${outcomeWord(running.outcome).word ?? running.outcome ?? "unknown"}); its record is on its way.`)}${liveBody(running, view)}`) : card(liveBody(running, view));
  if (r === null) {
    // A record this page could not read says nothing of the progress, so a progress it could not read either says so itself.
    if (!runningWithoutRecord(view) && !(s.id === "unread" && g?.unreachable)) return html``;
    if (g?.unreachable) return card(small("The run's progress could not be read (is Valkey reachable?)."));
    if (g?.invalid) return card(small("The run's progress key is not one this console reads (a newer or older worker?)."));
    return card(small(progressAbsentText(r)));
  }
  if (view.data?.progressContinues) {
    const next = view.data?.recoveryProgress?.progress === undefined ? null : recoveryKey(view, r);
    const live = next !== null && !next.ended ? html`${small(html`The recovery${idLike(s.next) ? html`, ${runLink(s.next)},` : ""} ${quietOf(next, view.now) === null ? "is at work." : html`gave ${staleText(quietOf(next, view.now))}.`}`)}${liveBody(next, { ...view, data: { ...view.data, activeRun: view.data?.recoveryLive ?? null } })}` : null;
    const own = recordProgressBody(r) ?? small("This attempt's record holds no progress.");
    return card(html`${live}<div data-live-fold>${foldHtml("Before it was lost", html`${own}${recordSteps(r)}`, { open: live === null, sub: "this attempt" })}</div>`);
  }
  const { body, steps, names, why } = endedProgress(view);
  const calls = body === null ? small(`This run's record holds no progress (${why}).`) : html`<div data-live-fold>${foldHtml("Tool calls and turns", body, { open: steps === null && names === null })}</div>`;
  return card(html`${steps}${names}${possibleCalls(view)}${calls}`, "until it stopped");
}

/**
 * The line over the transcript's box (`p-transcript`), the head of the Live card while the run goes on: where it comes from, or why
 * there is none. Empty for a run that has none to show yet or ever, which hides the box with it: one in line gets both as it starts,
 * without a reload. A viewer reads that it is an operator's. `data-tx-none` hides the box alone.
 */
export function runTranscriptState(view) {
  // An ended run's is opened from What pi did, whose part says why where there is none.
  if (runEnded(view)) return operatorOf(view) && view.data?.transcript?.exists && !fromNewerRelease(recordOf(view)) ? html`<div class="wf-card__h" data-tx-over><h2>Transcript</h2><span class="wf-card__end"><a class="link" href="#p-wrnc-did">Close</a></span></div>${endedTranscriptLine(view)}` : html``;
  const s = runStateOf(view), r = recordOf(view), meta = view.data?.transcript;
  if (s.id === "refused" || s.id === "cancelled" || (r === null && !["working", "quiet"].includes(s.id) && !standsStill(s) && meta?.exists !== true)) return html``;
  const live = ["working", "working-again", "quiet"].includes(s.id);
  // Issue #1713: Follow and Hold say whether the lines move as pi works; the script keeps which over an update of this panel. Transcript opens the box whole.
  const whole = meta?.exists ? html`<span class="wf-card__end">${live ? html`<div class="seg" role="group" aria-label="The live view"><button type="button" data-transcript-hold="0" aria-pressed="true">Follow</button><button type="button" data-transcript-hold="1" aria-pressed="false">Hold</button></div>` : null}<a class="link run-whole" href="#transcript">Transcript</a><a class="link run-short" href="#p-transcript">In short</a></span>` : null;
  const head = html`<div class="wf-card__h"><h2>${live ? "What pi does now" : "What pi did"}</h2>${operatorOf(view) ? whole : null}</div>`;
  if (!operatorOf(view)) return html`${head}<p class="wf-sys__l" data-tx-none>Transcripts are shown to operators only. The run's messages, tool calls and results stay with operators.</p>`;
  // The try that works now may be on another machine than the one its earlier try's record names.
  const host = workingOn(view) ?? "its worker";
  // Where the record here is an earlier try's, the stream's own end is what ended: the record's outcome is another's.
  const own = (["working-again", "quiet", "queued-again", "waits-machine", "again-ended"].includes(s.id) || standsStill(s)) && typeof meta?.outcome === "string";
  const [outcome, reason] = own ? [meta.outcome, null] : [r?.outcome ?? meta?.outcome, recordReason(r)];
  const line = meta?.exists ? (meta.ended ? `It has ended (${outcomeWord(outcome, reason).word ?? outcome ?? "unknown"}); kept 24 hours after the end.` : live ? `pi's own words and the tools it ran, streamed from ${host} as they happen.` : standsStill(s) ? PAUSED_WORDS.transcript : "What it streamed until it stopped. It has no end entry.")
    : meta?.unreachable ? TRANSCRIPT_UNREAD_TEXT : r ? transcriptAbsentText(r) : "Waiting for the run's live transcript. It attaches here when it starts.";
  // A run that stopped has no transcript coming: the box is left out with it, and comes back with one that could not be read.
  const none = r !== null && !meta?.exists && !["working-again", "quiet"].includes(s.id) && !standsStill(s);
  return html`${head}<p class="wf-sys__l"${none ? html` data-tx-none` : null} data-transcript-status role="status" aria-live="polite">${line}</p>${meta?.exists ? null : failedCallsKept(view)}`;
}

// ---- the side ---------------------------------------------------------------------------------------------------------

/**
 * What started it, by the ended page's own rule (`starterText`). A run with no record has its id and its automation's row alone: who
 * answered, sent it back or made its task is written when it ends, so the row by itself is never said to be the whole answer.
 */
function starterHtml(view, record, facts) {
  if (record !== null) return starterText(record, view);
  const id = runIdOf(view) ?? "", first = recoveredFrom(id);
  const live = { ...facts, jobId: id, ...(first === null ? {} : { recoveryOf: first }) };
  if (!Number.isSafeInteger(facts.triggerIndex) && !startsById(live, view)) return "not known until it ends";
  return startsById(live, view) ? starterText(live, view) : html`${starterText(live, view)} <small class="muted">what else had a part in it is said when it ends</small>`;
}
/**
 * What a run at work has spent so far (issue #1603), an operator's: against its own cap, a plan's at list price, and "at least"
 * where it is not known whole. What the credit of its login's plan pays (issue #1606) is said as that, never as billed. For reading alone: its worker settles it from its last line, and its container holds it to the cap.
 */
export function spentSoFar(view) {
  const s = view.data?.runSpent ?? null;
  if (s === null) return "said when it ends";
  if (s.unreachable) return "could not be read now";
  if (s.absent) return html`not said so far <small class="muted">its record has the amount when it ends</small>`;
  const least = s.atLeast ? "at least " : "", cap = s.capMicros === null ? "" : ` of at most $${formatMicros(s.capMicros)}`;
  if (s.credit === true) return html`${least}$${formatMicros(s.billedMicros)}${cap} so far, of the credit that comes with its login's plan, nothing billed <small class="muted">${timeHtml(s.at, view.now)}</small>`;
  // With every call of a plan so far at a price nobody knows there is no amount to say, only that.
  const unpriced = s.planMicros === 0 && s.planAtLeast && !s.atLeast;
  const plan = s.planMicros > 0 ? `${s.planAtLeast ? "at least " : ""}$${formatMicros(s.planMicros)} at list price on a plan` : null;
  const said = plan !== null && s.billedMicros === 0 ? `${plan} so far, ${s.atLeast ? "and what was billed is not known" : "nothing billed"}` : `${least}$${formatMicros(s.billedMicros)}${cap} so far${unpriced ? ", and calls on a plan at no known price" : plan === null ? "" : `, and ${plan}`}`;
  return html`${said} <small class="muted">${timeHtml(s.at, view.now)}</small>`;
}
/** Whether a run's id alone says what started it. */
const startsById = (facts, view) => starterText({ ...facts, triggerIndex: null }, view) !== NOT_RECORDED;

/**
 * About this attempt (`p-wrl-facts`) for a run with no record yet, and for one refused before it started: what the queue, its host
 * and the refusal hold. An attempt whose record is there has the ended page's own (`runAttempt`).
 */
export function runLiveFacts(view) {
  const s = runStateOf(view), r = recordOf(view), facts = factsOf(view);
  if (s === null || facts === null || (r !== null && s.id !== "refused" && s.id !== "cancelled")) return html``;
  const operator = operatorOf(view), id = runIdOf(view), now = view.now;
  const item = workItemOfRun(facts), task = item === null ? null : hrefTo(view, "task", { item });
  const queued = msOf(facts.queuedAt), started = msOf(facts.startedAt), ended = msOf(facts.endedAt);
  const inLine = r === null && s.id === "queued", first = inLine && !startedBefore(waitingRow(view));
  const waited = Number.isFinite(queued) && Number.isFinite(started) && started >= queued ? ageText(started - queued) : null;
  const model = [facts.provider, facts.model].filter(Boolean).join(" / ");
  const top = props([
    ["Task", html`${facts.project ? html`${ui.ptag(facts.project)} ` : null}${task === null ? null : html`<a class="link" href="${task}">${shortRef(item)}</a> `}${facts.target ? targetLink(facts, view.env) : task === null ? "none" : null}`],
    ["Attempt", html`<span class="code">${cell(view.query?.id)}</span>${runPathLink(facts) === null ? null : html` ${runPathLink(facts)}`}`],
    ["Started by", starterHtml(view, r, facts)],
    ["Let go on by", letGoOnBy(view)],
    ["Machine", facts.host ? `${facts.host}${facts.backend ? `, ${facts.backend}` : ""}` : inLine ? "none yet" : r === null ? "not known yet" : "not known"],
    ["Its host needs", neededText(r)],
    ["Agent", otherAgentOf(r)],
    ["Its agent can't", agentLacksText(r)],
    ["Its login", r === null ? null : runLoginsHtml(r, view)],
    ["Model", model === "" ? (inLine ? "chosen when it starts" : "not known") : model],
    [r === null ? "Draws from" : "Drew from", r === null ? poolAheadHtml(view, facts) : poolDrawnHtml(view, r)],
    r === null ? ["Started", inLine ? (first ? "not yet" : "an earlier try did") : Number.isFinite(started) ? html`${timeHtml(started, now)}${waited === null ? "" : `, after ${waited} in line`}` : "not known"] : [s.id === "cancelled" ? "Cancelled" : "Refused", Number.isFinite(ended) ? timeHtml(ended, now) : "not known"],
    ["In line since", inLine && Number.isFinite(queued) ? timeHtml(queued, now) : null],
    ["Limit", r !== null ? null : Number.isSafeInteger(facts.maxTurns) ? `${facts.maxTurns} turns` : "its deployment's, not known here"],
    // Nothing is spent before a first try starts; what an earlier one spent is in a record this page does not have.
    ["Spent", r !== null ? "nothing" : !operator ? null : inLine && first ? "nothing yet" : inLine ? "not known here" : spentSoFar(view)],
    ["Council", r === null ? null : councilLink(r)],
  ]);
  const terminal = operator && id !== null && r === null && !inLine && view.data?.chat?.mode === "live" ? foldHtml("Or follow it from your own pi", html`${ui.fallback([["pi-dispatch", "chat", id]], { host: facts.host ? `Run it on ${facts.host}, or a host that holds the session store (PI_SESSIONS_DIR).` : "Run it on a host that holds the session store (PI_SESSIONS_DIR)." })}`, { sub: "the same session" }) : null;
  const serves = facts.backend ? servesOf(facts.backend) : null;
  const hood = foldHtml("Under the hood", html`${props([
    [kindLabel(facts.kind), cell(facts.kind)], ["Flow", facts.flow ? html`<span class="code">${facts.flow}</span>` : null], ["Queue", facts.queue ? html`<span class="code">${facts.queue}</span>` : null],
    [VENUE_LABEL, facts.backend ?? (r !== null ? UNATTRIBUTED_BACKEND : "not published yet")],
    ["A shell on its workspace", serves === null || r !== null ? null : sandboxShellRefusal(facts.backend) ? "none: its venue cannot reopen a sandbox" : "once it ends"],
    ["Queued", Number.isFinite(queued) ? clockHtml(queued, now) : null], [r !== null && refusedBeforeStart(r) ? "Picked up" : "Started", !inLine && Number.isFinite(started) ? clockHtml(started, now) : null], ["Ended", Number.isFinite(ended) ? clockHtml(ended, now) : null],
  ])}${r !== null ? null : small("What it loaded and was told of the project, its tokens, its sandbox's policy and endpoints, and which variables were placeholders are written when it ends.")}`, { sub: inLine ? "queue" : "queue, sandbox" });
  return html`<aside class="wf-card wf-side2" aria-label="About this attempt" data-live-fold>${top}${terminal}${hood}</aside>`;
}

/** About this attempt (`p-wr-props`) for every run with a record that started: an ended one's, and one that asks, was answered or goes on as another. */
export function runAttempt(view) {
  const s = runStateOf(view);
  return recordOf(view) === null || s?.id === "refused" || s?.id === "cancelled" ? html`` : runEndedProps(view);
}

/** What the agent could read (`p-wr-could`), for the same runs. */
export function runCouldRead(view) {
  const s = runStateOf(view);
  return recordOf(view) === null || s?.id === "refused" || s?.id === "cancelled" ? html`` : runCould(view);
}

// ---- refused before it started ------------------------------------------------------------------------------------------

/**
 * What the refused run's card says of a fact its host did not give (issue #988), told apart by what the snapshot says of the read.
 * "could not be read" is said of a read that failed and of nothing else. Where the hosts were not read the card says that
 * (`HOSTS_UNREAD`, or the registry's own "read in part"). And where everything was read and the host has no row, no doctor result
 * or no queue, it says that it has none: a host that left, or one that never published, is not a read that failed.
 */
const REFUSED_WORDS = Object.freeze({
  unread: "could not be read",
  inPart: "not read this time: the host registry was read in part",
  // The registry answered before and not this time: the rows are as they were last seen, so a host with no row may have
  // registered since, and a row's beat is not this read's.
  lastSeen: "not read this time: the host registry could not be read",
  noRow: (host) => `no live registry row for ${cell(host)}`,
  noDoctor: "no doctor result published",
  doctorRefused: "its newest result does not load",
  noQueue: "no queue of this host is listed",
  partWindow: ": part of the run history could not be read",
});

/**
 * The run's host row and its newest doctor result, from the snapshot the refused run's page reads, and for each what is known
 * where there is none: `hostGap` (the words for a missing row's beat), `floorGap` (the same for its floor, which says "not known"
 * with the reason), `doctorGap` and `queueGap`, each null where the fact is there.
 */
function hostFacts(view, name) {
  const s = view.data?.snapshot;
  const read = s !== null && typeof s === "object";
  const host = (Array.isArray(s?.hostBudgets) ? s.hostBudgets : []).find((h) => h.name === name) ?? null;
  const doctor = doctorHostsOf(s).filter((d) => d.name === name).sort((a, b) => (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity))[0] ?? null;
  // "No live registry row" is said only over a registry read THIS time (`rowLastSeen`), and "part" only where that read may have
  // missed this host's row (issue #1073, `hostPartCase`): a read that names every host it missed and not this one found none.
  const kind = !read ? "unread" : registryReadInPart(s) && (host?.notRead === true || (!host && hostPartCase(s, name) !== null)) ? "part" : hostsUnread(s) ? "hosts" : rowLastSeen(s, host) ? "last" : host ? null : "none";
  const hostGap = { unread: REFUSED_WORDS.unread, part: REFUSED_WORDS.inPart, hosts: HOSTS_UNREAD, last: REFUSED_WORDS.lastSeen, none: REFUSED_WORDS.noRow(name) }[kind] ?? null;
  const floorGap = { unread: HOSTS_UNREAD, part: REFUSED_WORDS.inPart, hosts: HOSTS_UNREAD, last: REFUSED_WORDS.lastSeen, none: `not known: ${REFUSED_WORDS.noRow(name)}` }[kind] ?? null;
  // A row that is as last seen has a beat, and its age is not this read's to tell.
  const beatUnread = host !== null && (kind === "last" || kind === "part");
  const doctorRead = read && s.doctor !== null && typeof s.doctor === "object" && !s.doctor.unreachable;
  const doctorGap = !doctorRead ? REFUSED_WORDS.unread : doctor === null ? REFUSED_WORDS.noDoctor : doctor.unreadable ? REFUSED_WORDS.doctorRefused : null;
  // The host's own queue is found through the hosts: where they were not read, a queue that is not listed is theirs to explain.
  const queuesRead = read && Array.isArray(s.queueCounts);
  const queueGap = !queuesRead ? REFUSED_WORDS.unread : kind === "hosts" || kind === "part" || kind === "last" ? hostGap : REFUSED_WORDS.noQueue;
  return { host, doctor, hostGap, floorGap, doctorGap, queueGap, beatUnread };
}

/** The page that puts a reason's cause right, by its family: `{ href, label }`, or null where no page does, or this run names none. */
function familyLink(view, family, r) {
  if (family === null || family.act === null) return null;
  const { label, page, anchor } = family.act;
  const item = workItemOfRun(r);
  const query = { "trigger-edit": Number.isSafeInteger(r.triggerIndex) ? { index: r.triggerIndex } : null, task: item === null ? null : { item }, project: typeof r.project === "string" && r.project !== "" ? { id: r.project } : null };
  if (Object.hasOwn(query, page) && query[page] === null) return null;
  const href = hrefTo(view, page, query[page] ?? null);
  return href === null ? null : { href: anchor === null ? href : `${href}#${anchor}`, label };
}

/** Whether a page's own form fixes this refusal on this console's host (`REASON_FIXES`). */
const ownFix = (view, r, token) => (canAct(view) && typeof view.data?.selfHost === "string" && r.host === view.data.selfHost && Object.hasOwn(REASON_FIXES, token ?? "") ? REASON_FIXES[token] : null);

/**
 * Issue #1359: the model a sign-in does not offer, for a run refused for it: the run's own, by its record; else those its automation
 * names now, said as now, since the list may have been changed since. Null where neither names one, and the reason stands alone.
 */
function notOfferedHtml(view, r) {
  const named = (refs) => html`${refs.map((ref, i) => html`${i > 0 ? ", " : null}<span class="code">${ref}</span>`)}`;
  const own = notOfferedRefs(r.provider && r.model ? [`${r.provider}/${r.model}`] : []);
  const role = typeof r.modelRole === "string" ? html` It came from the role <a class="link" href="${hrefOf("models")}#p-wpls-roles">${r.modelRole}</a>.` : null;
  if (own.length > 0) return html`<p class="wf-say"><span>The model it does not offer: ${named(own)}.${role}</span></p>`;
  const row = (view.data?.snapshot?.triggers?.triggers ?? []).find?.((t) => t?.index === r.triggerIndex);
  const listed = notOfferedRefs([...(Array.isArray(row?.models) ? row.models : []), ...(Array.isArray(row?.fallbackModels) ? row.fallbackModels : [])]);
  return listed.length === 0 ? null : html`<p class="wf-say"><span>Its automation names a model now that a sign-in does not offer: ${named([...new Set(listed)])}.</span></p>`;
}

/**
 * Why it was refused (`p-wrl-refused`), for a run that never started: the rule in the catalog's words, what to do, the one button
 * that puts the cause right (the proxy's Start on its host, a page's own form, else the page of the reason's family), and the facts
 * a person checks it by: the machine with its beat, its doctor and its queue, the venue's floor, and how often the same reason
 * stood in the last 24 hours. It spent nothing and there is no workspace. A viewer reads all of it, without the buttons.
 */
export function runRefused(view) {
  const r = recordOf(view), s = runStateOf(view);
  if (s === null || (s.id !== "refused" && s.id !== "cancelled")) return html``;
  const operator = operatorOf(view), token = recordReason(r);
  const said = token ? explainReason(token, { why: r.why }) : null;
  const { host, doctor, hostGap, floorGap, doctorGap, queueGap, beatUnread } = hostFacts(view, r.host);
  const age = beatUnread ? null : beatAgeOf(host), fail = doctorGap === null ? doctorProblems(doctor).find((p) => p.level === "fail") : null;
  const queues = Array.isArray(view.data?.snapshot?.queueCounts) ? view.data.snapshot.queueCounts : [];
  const queue = queues.find((q) => q.queue === host?.queue || q.queue === `pi-jobs@${r.host}`);
  const window = view.data?.runsWindow, windowRead = window !== null && typeof window === "object";
  // The day's window, read: a reason it does not count had no run in it, which is 0 and not a read that failed. A count over a
  // window that ended inside the day, or that was folded without a side of the history, is a floor.
  const n = windowRead && token ? window.byReason?.[token] ?? 0 : null, least = windowRead && windowFloor(window) ? "at least " : null;
  const floor = host?.backends?.floor, properties = floor && typeof floor === "object" ? Object.entries(floor) : [];
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const fix = ownFix(view, r, token), link = familyLink(view, familyOf(token), r);
  // Issue #1293: a run refused because its host's egress proxy was stopped gets Start the proxy on that host, the host's own worker
  // starting it after its checks (the host request `egress-start`).
  const proxy = token === "egress-proxy-missing" && typeof r.host === "string" && r.host !== "" && canAct(view) ? hostOperation(view, { action: "egress-start", host: r.host, label: `Start the proxy on ${r.host}`, icon: "play", argv: ["pi-dispatch", "up"], kind: ["sm", "primary"], cls: "wf-sys__l" }) : null;
  const lead = !operator || proxy !== null ? null : fix !== null ? ui.btn({ href: fix.href, label: fix.label, kind: ["sm", "primary"], icon: fix.icon }) : link !== null ? ui.btn({ href: link.href, label: link.label, kind: ["sm", "primary"] }) : null;
  const config = operator && s.id === "refused" && /^[a-f0-9]{64}$/.test(r.touchScopeId ?? "") ? ui.btn({ href: `${hrefOf("settings-defaults")}?becauseRun=${encodeURIComponent(r.jobId)}`, label: "Fix configuration", kind: ["sm"], icon: "config" }) : null;
  const again = canAct(view) && runIdOf(view) !== null && r.purpose !== "council" && localShort(r.target) === null && rerunRefusal(r, view) === null ? ui.btn({ href: "#p-actions", label: "Run again", kind: ["sm", "ghost"], icon: "rerun" }) : null, toPi = again === null ? null : letPiGoOn(view, r, ["sm", "ghost"]);
  const doctorAsk = s.id !== "refused" ? null : operator ? hostOperation(view, { action: "host-doctor", host: r.host ?? null, label: `Run doctor on ${r.host ?? "its host"}`, icon: "doctor", argv: ["pi-dispatch", "doctor"], cls: "wf-sys__l" }) : small("Ask an operator to run the host's doctor checks.");
  // A run a person cancelled was refused by no rule: its host's state had no part in it.
  const facts = s.id === "cancelled" ? props([["Reason", token === null ? "its record names none" : html`<span class="code">${bannerCut(token)}</span>`], ["Its machine", cell(r.host)]]) : props([
    ["The rule that said no", token === null ? "its record names none" : html`<span class="code">${bannerCut(token)}</span>`],
    ["The same reason", Number.isFinite(n) ? html`${least}${n > 0 ? html`<a class="link" href="/runs?reason=${encodeURIComponent(token)}">${count(n)}</a>` : count(n)} in the last 24 hours${window.partial === true ? REFUSED_WORDS.partWindow : null}` : `in the last 24 hours: ${REFUSED_WORDS.unread}`],
    ["Its machine", html`${cell(r.host)}, ${Number.isFinite(age) ? `last beat ${ageText(age)} ago` : hostGap ?? "no beat published"}`],
    ["Its queue", queue ? `${count(queue.counts?.waiting)} waiting, ${count(queue.counts?.active)} working` : queueGap],
    ["Its doctor", doctorGap === null ? html`${fail ? html`${fail.label}. ` : null}${doctorCountsText(doctor)}, ${timeHtml(doctor.at, view.now)}` : doctorGap],
    ["Its venue's floor", properties.length ? properties.map(([name, want]) => html`<span>${PROPERTY_LABEL[name] ?? name}: ${want}; ${venue} declares ${DECLARATION_TEXT[declarationOf(venue, name)?.word] ?? "unknown"}. </span>`) : floorGap ?? "this host has published none"],
  ]);
  const docs = said?.known && docsHref(said.anchor) ? html` ${ui.outLink({ href: docsHref(said.anchor), label: "What this reason means" })}` : null;
  return wfCard({
    title: s.id === "cancelled" ? LIFE_STATES.cancelled.title : "Why it was refused",
    body: html`<p class="wf-say">${s.id === "cancelled" ? null : html`${ui.mark("fix", { beside: true })} `}<span>${reasonHtml(view, { token, said, word: "refused" })}</span></p>${token === "auth-model-not-offered" ? notOfferedHtml(view, r) : null}${startedNowHtml(r, view)}${said?.known ? html`<p class="wf-say"><span><b>What to do:</b> ${ui.withCode(said.next)}</span></p>` : null}${proxy}${acts(lead, config, again, toPi)}${facts}${small(html`Nothing was spent. It never started, so there is no workspace to open.${docs}`)}${doctorAsk}`,
  });
}

// ---- who moves a failure on ----------------------------------------------------------------------------------------------

/**
 * What happens next (`p-wrl-journey`), for a run that was refused or failed: what stopped it, the cause, putting it right and running
 * it again, and who moves each on. On the ended run's page too. Only what is held: a cause its record names, a page the cause has,
 * and whether the planner takes a re-run. A run pi-dispatch made for itself (a council, a review) is nobody's to move on, and one that
 * went on as a recovery has moved on by itself.
 */
export function runJourney(view) {
  const r = recordOf(view);
  if (r === null || typeof r !== "object" || fromNewerRelease(r) || typeof r.purpose === "string" || recordReason(r) === "recovery-enqueued") return html``;
  const s = runStateOf(view), word = outcomeWord(r.outcome, recordReason(r)).word;
  if (s === null ? word !== "failed" && word !== "refused" : s.id !== "refused") return html``;
  const operator = operatorOf(view), token = recordReason(r), family = familyOf(token), link = familyLink(view, family, r);
  const started = msOf(r.startedAt), ended = msOf(r.endedAt), took = Number.isFinite(started) && Number.isFinite(ended) && ended >= started ? ageText(ended - started) : null;
  const refusal = rerunRefusal(r, view);
  const you = operator ? "you" : "an operator";
  const row = Number.isSafeInteger(r.triggerIndex);
  const step = (icon, title, text, who) => html`<li class="ch">${ui.icon(icon, { size: "sm" })}<b>${title}</b><small>${text}</small><span>${who}</span></li>`;
  const body = html`<ol class="chs chs--plain chs--4">${step("attention", refusedBeforeStart(r) || word === "refused" ? "It was refused" : "It failed", s !== null ? "Before its container started. Nothing was spent." : took === null ? "When is not recorded." : `After ${took}.`, "pi-dispatch")}${step("doctor", "The cause", token === null ? (r.reasonHeld === true ? REASON_HELD_TEXT : "Its record names no reason.") : html`${family === null ? "A reason this console does not know yet" : family.title}: <span class="code">${bannerCut(token)}</span>.`, token === null ? (r.reasonHeld === true ? "an operator reads it" : "nobody knows from here") : "its worker named it")}${step("play", "Put it right", link !== null ? (operator ? html`<a class="link" href="${link.href}">${link.label}</a>, or what the card above says.` : "On the page of its cause.") : token === null ? "The worker's log may say more." : "What to do is said above.", you)}${step("rerun", "Run it again", html`${refusal === null ? "From this page, with a preview first." : html`Not from this page: ${refusal}.`}${row ? " Its automation starts another when it next fires." : ""}`, refusal === null ? you : row ? "its automation" : "nobody from here")}</ol>`;
  return wfCard({ title: "What happens next", sub: "and who moves each step on", body });
}

// ---- recovery -----------------------------------------------------------------------------------------------------------

/**
 * The attempt that was lost and the one after it, each with its own checkpoints. A record has no checkpoint's time, so they are
 * evenly spaced and the line under them says so. `first` is a record, `second` a record, or a job there is no record of yet.
 */
function recoveryTrack(first, second) {
  const bar = (record, x, width) => {
    const c = recordRecovery(record)?.checkpoints, written = c?.written ?? 0, failed = c?.failed ?? 0, total = written + failed + (c?.skipped ?? 0), visible = Math.min(total, 24);
    const marks = Array.from({ length: visible }, (_, i) => {
      const kind = i < written ? "written" : i < written + failed ? "failed" : "skipped";
      return html`<g class="run-cp run-cp--${kind}"><title>${kind} checkpoint ${i + 1}; its time was not recorded</title><circle cx="${x + 20 + (visible <= 1 ? 0 : i * (width - 40) / (visible - 1))}" cy="20" r="4"></circle></g>`;
    });
    const word = outcomeWord(record.outcome, recordReason(record)).word ?? record.outcome;
    return { total, more: total - visible, drawn: html`<rect class="run-track__${word === "failed" ? "attempt" : "done"}" x="${x}" y="42" width="${width}" height="28" rx="14"></rect><text x="${x + 14}" y="61">${record.recoveryOf ? "Recovery" : Number.isSafeInteger(record.attempt) ? `Attempt ${record.attempt}` : "Attempt"}: ${word}</text>${marks}` };
  };
  const a = bar(first, 20, 300), b = second?.record ? bar(second.record, 395, 225) : null;
  const total = a.total + (b?.total ?? 0), more = a.more + (b?.more ?? 0);
  return html`<div class="run-track"><svg viewBox="0 0 640 80" role="img" aria-label="Attempt and recovery; checkpoint positions are evenly spaced, not timestamps">${a.drawn}${second === null ? null : html`<line class="run-track__wait" x1="325" y1="56" x2="390" y2="56"></line>${b !== null ? b.drawn : html`<rect class="run-track__next" x="395" y="42" width="225" height="28" rx="14"></rect><text x="409" y="61">${second.live ? (Number.isFinite(second.quiet) ? "Recovery: no sign of life" : "Recovery running") : "Recovery in line"}</text>`}`}</svg></div>${small(total === 0 ? "No checkpoint is on record." : `The marks are the checkpoints, evenly spaced: their times and kinds were not recorded.${more > 0 ? ` ${more} more are counted below.` : ""}`)}`;
}

/** Whether the record is of a run that completed on its first try: over, by its own work, and no earlier try or second pickup on record. */
const firstTryDid = (view, r) => runEnded(view) && outcomeWord(r.outcome, recordReason(r)).word === "completed" && r.attempt === 1 && !r.stalledRepick && (recordedEarlier(r.earlier) ?? []).length === 0;

/**
 * Recovery (`p-recovery`, issue #645), an operator's: the attempt and what it goes on as on one track, each attempt with its machine
 * and what it cost, ONCE: each settles on its own, and no sum is made here. Then the checkpoints, where it went on from, and
 * what became of the calls that were open. Shared by both pages; nothing for a run with no recovery to speak of.
 */
export function runRecovery(view) {
  const r = recordOf(view), rec = r ? recordRecovery(r) : null;
  if (!operatorOf(view) || (!rec && !view.data?.trigger?.recover && !String(r?.reason ?? "").startsWith("recovery-")) || refusedBeforeStart(r)) return html``;
  const next = goesOnAs(view, r), atWork = next?.quiet === null || next?.quiet === undefined ? "at work" : "no sign of life";
  const runs = Array.isArray(view.data?.recoveryRuns) ? view.data.recoveryRuns : [];
  const recovered = rec?.recovered ?? [...runs].reverse().map((record) => recordRecovery(record)?.recovered).find(Boolean);
  const live = view.data?.recoveryLive ?? null, waited = live ?? (rec?.recoveryOf ? r : null), queuedAt = msOf(waited?.queuedAt), startedAt = msOf(waited?.startedAt);
  const subscriptions = Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [];
  // The run a recovery goes on as has no record yet, and one that has is listed by it, so no attempt stands here twice.
  const listed = [...new Map((runs.length > 0 ? runs : [r]).filter((a) => idLike(a?.jobId)).map((a) => [a.jobId, a])).values()];
  const rows = [
    ...(recordedEarlier(r.earlier) ?? []).map((a) => html`<li><span>an earlier try of <span class="code">${r.jobId}</span>, on ${a.host}, ${exactTimeHtml(msOf(a.startedAt))} to ${exactTimeHtml(msOf(a.endedAt))}</span><span class="muted">${"its cost is not recorded apart"}</span></li>`),
    ...listed.map((a) => html`<li>${a.jobId === r.jobId ? html`<span class="code">${a.jobId}</span>` : runLink(a.jobId)}<span>${outcomeWord(a.outcome, recordReason(a)).word ?? cell(a.outcome)}, on ${cell(a.host)}</span><span class="muted">${costText(runCost(a, subscriptions))}</span></li>`),
    ...(next !== null && !listed.some((a) => a.jobId === next.id) ? [html`<li>${runLink(next.id)}<span>${next.live ? atWork : "in line"}${live?.host ? `, on ${live.host}` : ""}</span><span class="muted">${"cost said when it ends"}</span></li>`] : []),
  ];
  // Which one it goes on as is in the id its worker makes for it; a finished recovery's record names its own.
  const n = next !== null ? Array.from({ length: RECOVERY_CAP }, (_, i) => i + 1).find((i) => recoveryJobId(r.recoveryOf ?? r.jobId, i) === next.id) : recovered?.n;
  // This attempt and the one it goes on as; for a recovery, the attempt it went on from and this one.
  const at = listed.findIndex((a) => a.jobId === r.jobId), before = rec?.recoveryOf && at > 0 ? listed[at - 1] : null, after = at >= 0 ? listed[at + 1] ?? null : null;
  const track = next !== null ? recoveryTrack(r, listed.some((a) => a.jobId === next.id) ? { record: listed.find((a) => a.jobId === next.id) } : next) : before !== null ? recoveryTrack(before, { record: r }) : after !== null ? recoveryTrack(r, { record: after }) : rec?.checkpoints ? recoveryTrack(r, null) : null;
  const own = recoveryRows(r).filter(([k]) => k !== "Recovery" || !recovered);
  const facts = props([
    ...own,
    ["Went on from", recovered ? `${recovered.from} checkpoint ${recovered.checkpointSeq ?? "(its number is not recorded)"}` : null],
    ["Recovery", Number.isSafeInteger(n) ? `${n} of at most ${RECOVERY_CAP}` : null],
    ["Calls replayed", recovered ? cell(recovered.replayed) : null],
    ["Calls interrupted", recovered ? html`${cell(recovered.interrupted)}${recovered.interrupted > 0 ? ": each may or may not have happened" : ""}` : null],
    ["Calls not started", recovered ? cell(recovered.notStarted) : null],
    ["Wait for a slot", Number.isFinite(queuedAt) ? `${ageText((Number.isFinite(startedAt) ? startedAt : view.now) - queuedAt)}${Number.isFinite(startedAt) ? "" : " so far"}` : null],
  ]);
  // An armed run records its checkpoints whether or not anything was recovered, so a record of them alone is no recovery.
  const none = next === null && runStateOf(view)?.id !== "recovering" && !recovered && !rec?.recoveryOf && !rec?.recoverSkipped && listed.length < 2 && (recordedEarlier(r.earlier) ?? []).length === 0 && !String(recordReason(r) ?? "").startsWith("recovery-");
  // The last calls stand under the attempt they are of: the one that still goes on, or a recovery on its own page.
  const calls = next !== null || rec?.recoveryOf ? html`<div data-recovery-tools></div>` : null;
  const armed = Number.isInteger(r.triggerIndex) && view.data?.trigger?.recover ? `run.recover is on in ${view.data.trigger.name ?? `row ${r.triggerIndex + 1}`}` : null;
  return wfCard({ title: "Recovery", sub: armed, body: html`${track}${none ? say(firstTryDid(view, r) ? "None was needed: this run finished on its first attempt." : "No recovery is on record.") : html`<ul class="wf-att">${rows}</ul>`}${facts}${recovered?.checkpointSeq ? html`${small(`pi was told that it restarts from checkpoint ${recovered.checkpointSeq}, and to check before it repeats anything with outside effects.`)}${small("Its workspace was put back, with .pi/, .agents/ and the root context files as the base commit has them.")}` : null}${r.stalledRepick ? small("Picked up again: its worker stopped answering, and this pickup ran it again.") : null}${calls}` });
}

// ---- merge gate (issue #834) -----------------------------------------------------------------------------------------------

/** What a decision's outcome says, by outcome. */
const MERGE_GATE_OUTCOME_WORDS = Object.freeze({
  "would-merge": "Would merge. Left for a person: shadow mode",
  merged: "Merged by the gate, with the merge identity",
  left: "Left for a person",
  waiting: "Waiting for the checks; the gate looks again",
});

/** A change's class, as the Merging tab sorts them (issue #1315). */
const CLASS_WORDS = Object.freeze({ low: "low: no review is bought", normal: "normal", person: "person: always a person's to merge" });

/** What the person did with a pull request the gate left, by the decision's own agreement. */
const PERSON_WORDS = Object.freeze({ merged: "merged", closed: "closed without merging", open: "still open", moved: "merged at a later head, so no verdict on this one" });

/**
 * The merge gate's decision on this run's pull request (issue #834, `REQ-DELEGATED-MERGE`): the outcome, its reason, and each
 * condition with what was found, at the head commit it read, and what the person did. Shown to viewers too: a decision holds reason
 * words, counts and a commit id, never a title, a path or a body. Nothing at all for a run its trigger granted nothing.
 */
export function runMergeGate(view) {
  const d = view.data?.mergeGate;
  if (d === null || d === undefined) return html``;
  if (d.unread) return wfCard({ title: "Merge gate", body: say("Valkey could not be read, so the gate's decision is not known. Reload to try again.") });
  const glyph = (ok) => ui.icon(ok === true ? "done" : ok === false ? "failed" : "minus", { size: "sm" });
  const pull = Number.isSafeInteger(d.pullRequest) ? `#${d.pullRequest}` : "none";
  const conditions = [...mergeGateRows(d), ["What the default branch requires", MERGE_GATE_FACT_WORDS.branch[d.facts?.branch] ?? "Not known", d.facts?.branch === "ready" ? true : null]];
  return wfCard({
    title: "Merge gate",
    sub: d.mode === "merge" ? "it may merge" : d.mode === "shadow" ? "in shadow" : null,
    body: html`${say(html`<b>${MERGE_GATE_OUTCOME_WORDS[d.outcome] ?? bannerCut(String(d.outcome))}</b>${d.reason ? html`: ${MERGE_GATE_REASON_WORDS[d.reason] ?? bannerCut(String(d.reason))}` : null}.`)}${props([
      ["Head commit", typeof d.head === "string" ? html`<span class="code">${d.head.slice(0, 12)}</span>` : "none"],
      ["Pull request", pull],
      // Issue #1315: the class of its riskiest file, where the gate read the files.
      ["Class", ["low", "normal", "person"].includes(d.facts?.files?.class) ? CLASS_WORDS[d.facts.files.class] : null],
      // What the second agent wrote, so an operator's alone: `mergeNotes` is no part of another's load, and is not drawn for one.
      ["Why it asks for a person", view.role === "operator" && typeof view.data?.mergeNotes?.[d.runId] === "string" ? view.data.mergeNotes[d.runId] : null],
      ["Checked", Number.isFinite(d.at) ? timeHtml(d.at, view.now) : null],
      // A merged run has no person's verdict to read back: nothing is left to merge or close.
      ["What the person did", d.outcome === "merged" ? null : PERSON_WORDS[d.agreement?.person] ?? "not known yet"],
    ])}<ul class="wf-next">${conditions.map(([label, said, ok]) => html`<li>${glyph(ok)}<span><b>${label}</b><small>${ok === false && label !== "What the default branch requires" ? "Not held: " : null}${said}</small></span></li>`)}</ul>`,
  });
}

// ---- the workspace (issues #792 and #793) -------------------------------------------------------------------------------------

/**
 * The verdicts (`sandboxRetentionOf`'s `why`) that hide the sandbox command: the ones true whatever the shell that runs it blesses. A
 * venue-policy verdict (`unblessed`, `policy-unreadable`, and any word added later) never hides it: the console never sees the
 * PI_BACKENDS that shell opens under (`OQ-038`), and the opener's own venue check (`sandboxVenueRefusal`) is the one that can tell.
 */
const SANDBOX_CERTAIN = new Set(["retention-off", "swept", "id-mismatch", "manifest-newer", "no-image", "workspace-gone", "venue", "no-venue", "no-launcher"]);

/** Why an absent watcher is not inferred (issue #988, `shellsShort`): one sentence each, and never "could not be read" of a list that is only cut. */
const SHELLS_NOTE = Object.freeze({
  unread: "Some shell or browser status could not be read; an absent watcher is not inferred.",
  cut: `More shells are open than the first ${SHELLS_SHOWN} this list holds; an absent watcher is not inferred.`,
  rows: "A registration in the open shells' list does not parse and is left out; an absent watcher is not inferred.",
});
const shellsNote = (data) => {
  const why = shellsShort(data);
  return why === null ? null : html`<p class="wf-sys__l" role="status">${SHELLS_NOTE[why]}</p>`;
};

/** Whether the run at work takes a message now, as the Message pi card judges it: `run.steer` is off unless its automation sets it. */
const takesMessages = (view) => view.data?.chat?.mode === "live" && !standsStill(runStateOf(view)) && messageNotTaken(view) === null;

/** One decision for the row and its action. Tracking loss is unknown, never evidence that a shell or workspace ended. */
export function runWorkspaceState(view) {
  const r = recordOf(view), data = view.data ?? {};
  const id = r?.jobId ?? view.query?.id;
  const state = runStateOf(view)?.id ?? null;
  // The state's own word first: a queue that could not be read says nothing, and a progress key of the try at work does.
  const active = !["queued-again", "waits-machine"].includes(state) && GOES_ON.includes(state) || data.chat?.jobState === "active" || data.chat?.state === "active" || runningWithoutRecord(view) || r?.reason === "recovery-enqueued" && Boolean(data.chat?.activeJobId || data.chat?.queuedJobId);
  if (standsStill(runStateOf(view))) return { kind: "running", id, title: "Opens when it ends.", text: state === "waking" ? null : PAUSED_WORDS.shell };
  if (active) return { kind: "running", id, title: "Opens when it ends.", text: takesMessages(view) ? "To change it now, steer it. The running job's container is never a browser terminal." : null };
  if (!r) return { kind: "unknown", id, title: "Workspace unknown.", text: "This run's record is unavailable; no workspace or shell is inferred." };
  // Issue #1240: a council reads and votes. It changes no file, so nothing of it is there to open or to try.
  if (r.purpose === "council") return { kind: "nothing", id, title: "Nothing to open.", text: "A council reads a request and votes on it. It changes no file." };
  // Issue #1360: a refusal that kept its count slot (`over-budget`) had no container either.
  if (refusedBeforeStart(r) || neverInContainer(r)) return { kind: "nothing", id, title: "Nothing to open.", text: r.reason === "container-never-started" ? "Its container never started." : "The run was refused before it started." };
  if (ownTaskOf(r) !== null) return { kind: "nothing", id, title: "It worked on a copy of the folder.", text: "The copy went with it. What it changed waits on its task, to read and to apply." };
  const published = data.workspace ?? {};
  const check = data.sandboxCheck;
  const shell = published.shell ?? data.browserGateways?.sessions?.find((s) => s.host === r.host && s.id === r.jobId) ?? null;
  const certain = check?.retained === true || check?.retained === false && SANDBOX_CERTAIN.has(check.why) || check?.why === "past-window" ? check : null;
  const evidence = certain ?? published;
  const until = Number.isSafeInteger(evidence.until) ? evidence.until : msOf(evidence.until);
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const noVenue = sandboxShellRefusal(venue);
  if (!shell && (noVenue || evidence.retained === false || Number.isFinite(until) && until <= view.now)) return { kind: "prepare", id, host: r.host, title: noVenue ? "Cannot reopen." : evidence.why === "retention-off" ? "Not kept." : "Workspace gone.", text: noVenue ? `Its ${venue} venue cannot reopen a sandbox.` : evidence.why === "retention-off" ? "Workspace retention is off on its host." : "It was swept or never kept, or it is past its opening window.", until };
  const checks = "The native terminal checks the workspace again before opening.", word = outcomeWord(r.outcome, recordReason(r)).word;
  // Each purpose is said of the run it is true of: nobody answers what was answered, decides what may be decided, or merges what did not complete;
  // and the record of a run whose last try has ended without one is not that try's.
  const purpose = state === "answered" || state === "being-answered" || state === "again-ended" ? { title: "Look at what it left.", text: checks }
    : recordReason(r) === "awaiting-approval" ? { title: runStateOf(view)?.later ? "Look at what it left." : "Look before you decide.", text: checks }
    : recordReason(r) === "awaiting-input" ? { title: "Look before you answer.", text: "Your answer starts a new job, so put what you find in it; shell edits do not reach it." }
    : word === "failed" ? { title: "Reproduce it.", text: "The kept sandbox uses the run's recorded limits." }
    : word === "completed" && !pullOver(view) ? { title: "Try it before you merge.", text: checks } : { title: "Look at what it left.", text: checks };
  return { kind: shell ? "open" : evidence.retained === true ? "kept" : "unknown", id, host: r.host, shell, until, ...purpose, ...(shell || evidence.retained === true ? {} : { text: "The workspace's current retention could not be verified. The native command checks again; missing tracking does not prove it was swept." }) };
}

/** Workspace (`p-workspace`), an operator's: why to open it, who is in it, how, End, the command, and where what is found goes. None for a run that has none yet: in line, refused (its cause says so), or not known. */
export function runWorkspace(view) {
  if (!operatorOf(view)) return html``;
  const state = runWorkspaceState(view), r = recordOf(view);
  if (r === null && state.kind === "unknown" || refusedBeforeStart(r)) return html``;
  let actions = state.kind === "nothing" && ownTaskOf(r) !== null ? ownTaskLink(view, ownTaskOf(r), ["sm"]) : null, more = null;
  if (state.kind === "running") actions = !view.readOnly && takesMessages(view) ? ui.btn({ href: "#p-chat", label: "Steer this run", kind: "sm", icon: "steer" }) : null;
  else if (state.kind === "prepare") actions = !view.readOnly ? ui.btn({ href: `/runs/sandboxes?${new URLSearchParams({ fromRun: state.id })}`, label: "Prepare from this run", kind: "sm", icon: "plus" }) : null;
  else if (r && ["open", "kept", "unknown"].includes(state.kind) && RUN_ID_RE.test(state.id ?? "")) {
    const verb = state.shell ? "attach" : "open";
    if (!view.readOnly) actions = html`${state.shell ? sandboxBrowserLink(view, state.shell) : null}${typeof state.host === "string" ? sandboxNativeLink({ id: state.id, host: state.host, verb }) : null}`;
    // Issue #1293 (PR 6): the command folded below Open in Terminal, and End in a fold of its own where a shell is open.
    const copy = typeof state.host === "string" ? sandboxCopy({ id: state.id, host: state.host, verb, config: view.data?.sandboxHosts }) : html`<aside data-sandbox-command>${ui.fallback([["pi-dispatch", "sandbox", state.id]], { host: "Run on the host that kept this workspace; its historical host was not recorded." })}</aside>`;
    more = html`${copy}${!view.readOnly && state.shell ? foldHtml("End the shell", ui.actForm({ action: "sandbox-end", hidden: [["host", state.shell.host], ["id", state.shell.id], ["nonce", state.shell.nonce], ["containerId", state.shell.containerId]], label: "Preview End", kind: ["sm", "danger"], icon: "cancel" })) : null}`;
  }
  // Who is in it comes first, and what opening it would do depends on who is reading: a watcher never joins, they only see.
  const driver = state.shell ? view.data?.browserGateways?.drivers?.find((s) => s.host === state.shell.host && s.id === state.shell.id && s.containerId === state.shell.containerId && s.nonce === state.shell.nonce) : null;
  const since = Number.isFinite(state.shell?.since) ? html`, since ${clockHtml(state.shell.since)}` : null;
  const opener = html`<b>${state.shell?.by ?? "The native terminal operator"}</b> opened the shell${since}.`;
  const shared = driver?.watching && driver.by !== view.name;
  const line = !state.shell ? html`<b>${state.title}</b>${state.text === null ? null : ` ${state.text}`}`
    : shared ? html`<b>${driver.by} is driving</b>, and lets operators watch. You see new output and cannot type.`
    : html`${opener}${view.readOnly ? null : " Opening it joins that shell."}`;
  // Watching and joining are different promises: Open in Terminal still shares the driver's prompt, so say so here.
  const below = !state.shell ? null
    : shared ? small(html`${opener}${view.readOnly ? null : " A native terminal joins that shell and its prompt."}${driver.watchers?.length ? ` Watching now: ${driver.watchers.map((w) => w.name).join(", ")}.` : null}`)
    : sandboxDriverLine(view, state.shell);
  // The fork's form stands with Run again, and neither is on the page of a run that goes on, whatever its session holds.
  const fork = r === null || GOES_ON.includes(runStateOf(view)?.id) ? null : forkOffer(r, view);
  const found = r && !view.readOnly && !["nothing", "running"].includes(state.kind) ? html`${small(html`<b>Found something?</b> <a class="link" href="${hrefOf("automation")}">Add it to a trigger’s instructions</a>${fork?.ok ? html`, or <a class="link" href="#run-fork">fork it with a message</a>` : null}.`)}${fork === null || fork.ok ? null : small(`Fork unavailable: ${fork.text}`)}` : null;
  // A gone workspace has no "kept until", and "not verified" would contradict the row beneath it.
  const sub = !state.host ? null : state.kind === "prepare" ? html`on ${state.host}` : state.until && Number.isFinite(state.until) ? html`kept on ${state.host} until ${exactTimeHtml(state.until)}` : html`on ${state.host}, retention not verified`;
  return wfCard({ title: "Workspace", sub, body: html`${say(line)}${actions === null ? null : html`<div class="tk__acts">${actions}</div>`}${below}${shellsNote(view.data)}${more === null ? null : html`<div class="wf-stack" data-live-fold>${more}</div>`}${found}` });
}

/** What a viewer's page of an ended run leaves out, every part of it, and what of money and files it does not (issue #1360). */
const ENDED_VIEWER_TEXT = "An operator also sees what this attempt cost in detail, its transcript and pi's notes, what it could read, its limits, its machine's memory, and every action. What each run of the task cost is under Every run on its task.";
const viewerBanner = (body) => ui.banner({ status: "idle", sm: true, icon: "shield", title: "Signed in as a viewer", body });

/** The line every page of a run opens with for a reader who is no operator. */
export function runViewer(view) {
  // Where a record is drawn, its outcome and reason stand at the side for a viewer too.
  const kept = recordOf(view) === null ? ", failure reasons" : "";
  return operatorOf(view) ? html`` : runEnded(view) ? viewerBanner(ENDED_VIEWER_TEXT) : viewerBanner(["refused", "cancelled"].includes(runStateOf(view)?.id) ? "Why it did not start is shown to you too. The task's title and every action are shown to operators only." : `The transcript, messages, phase names, notes${kept} and every action are shown to operators only.`);
}
