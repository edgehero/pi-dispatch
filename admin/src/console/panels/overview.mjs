import { historyFrame } from "../history-view.mjs";
import { libraryTimelineHtml } from "../timeline-view.mjs";
import { timelineSeed } from "../timeline-data.mjs";
import { loginMachine, partsHtml as waitPartsHtml, waitContextOf, waitNeedsPerson, waitWhy } from "../wait-words.mjs";
/**
 * The overview screen's panels (issue #737: the OverviewScreen, OverviewAllClear, OverviewPhone, SetupScreen,
 * TimelineAndWaitlists, Status and CardsAndBanners cards), re-exported by `../panels.mjs`. The rules every panel keeps
 * (one pure, deterministic renderer per region, every value through `html`, the role and run-text rule, the action
 * controls and the PATHS rule) are stated once, in `../panels.mjs`'s header. Drawn in the Pulse kit's markup: the screen
 * left the legacy layer with this module.
 *
 * THE PANELS, each `(view) -> SafeHtml`:
 *   - the headline (`overviewHeadline`), the shell's `#p-headline` under the title: what needs the person, or "All
 *     clear", or on a first run how many steps stand before the first job;
 *   - the first run's three (`overviewSetup`, `overviewSetupPi`, `overviewSetupEmpty`), drawn only while
 *     `firstRunState(...).applies`, each on the page in both states, an empty panel hidden (`section[data-panel]:empty`),
 *     so the live stream moves a deployment from the checklist to Home by swapping panels, with no reload;
 *   - the Timeline page's chart (`overviewTimeline`), which the overview drew until issue #1356;
 *   - what the System page draws from (issue #1360, `system.mjs`, which took the machinery's cards): the waiting read
 *     (`waitingOf`, `waitingSentence`), a host's slots, clock and queue, and the machinery's problems (`healthOf`);
 *   - what Home draws from (issue #1356, `home.mjs`): Needs you's items and notes (`needsOf`, `needsItemsOf`,
 *     `needsNotes`), the day's spend (`spendTodayParts`), a host's slots (`slotsOf`) and the links (`hrefTo`).
 *
 * THE ROLE RULE. A viewer reads counts, ids, hosts and why each job waits, in the worker's closed vocabulary: a
 * reason this console has no words for is still a word of that vocabulary (a newer worker's: the worker writes no
 * reason outside its table, and the reader takes only `[a-z][a-z0-9-]`, 32 at most, no wider than an id a viewer reads
 * anyway), so every role reads it as recorded, the token in the code face, rather than the `none` bucket's "No reason
 * was recorded", which would be false. A wait check's profile names are the operator's own configuration, so a viewer
 * never reads them. Never a failure's text, a form, a command or a reader's own error message (every read that fails
 * is said in a fixed sentence). An operator on a console that takes changes also gets the writes (`canAct`): Retry,
 * Cancel, a host's pause, Pause everything, a question's Answer (its run page's Chat panel takes the answer only there; a
 * question is Open otherwise), and the waitlists' links; on a read-only console an operator still reads the commands,
 * which run in a shell, not here.
 *
 * LINKS. A page this console has (`PAGES`) is linked by name (`kit.mjs` `pageHref`); a page a later change adds (a
 * host's, a trigger's, the trigger editor) is linked by its name too, falling back to the page that holds it today
 * (Fleet, Configuration), so the overview reaches the new page the day it exists. The table is `view.pages` when the
 * caller hands it (`pages.mjs`'s `PAGES`, which this module cannot import: `pages.mjs` reads these renderers as it
 * loads), else `OVERVIEW_LINKS`, a copy of the paths the overview links to today, pinned to `PAGES` by a test.
 *
 * TIMES are `<time>` elements (`timeHtml`), which the browser script shows in the reader's zone; the timeline's axis is
 * UTC text inside its SVG (`timeline.mjs`). An instant no date can show (past the year 9999, `DEFER_TIME_MAX_MS`) is
 * missing, never "unknown".
 *
 * WHERE THE OVERVIEW'S OLD PANELS WENT (issue #710's acceptance holds on the new ones): the parked runs, with the ones being
 * answered, are Needs you's questions; the day's failed and refused runs (the floor rule, and cancels not counted as
 * refusals) are Needs you's foot line, linking the runs; the fleet's paused state, the workers, each queue's counts, the
 * windows and "no worker online" are the System page's (`system.mjs`); the active jobs' table with its progress is Fleet's.
 */
import { DEFER_PROJECT_RE, DEFER_TIME_MAX_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { HOST_SKEW_CLAIM_MS } from "@edgehero/pi-dispatch/host-registry";
import { FIRST_RUN_COMMANDS, FIRST_RUN_STATES, doctorHostsOf, doctorProblems, firstRunCommandHint, firstRunState, stepSentenceText } from "../../doctor-view.mjs";
import { usd2 } from "../../panel.mjs";
import { councilHas } from "../../council-view.mjs";
import { FLAGGED_VIEWER_TEXT, councilAdvice, councilViewerText, councilWhy } from "../council-part.mjs";
import { askedAgainAt, waitingSinceOf, workItemOfRun } from "../../work-view.mjs";
import { forgeLinkOf, OPEN_QUESTIONS_MAX, OPEN_RESIDENT_QUESTIONS_MAX } from "../../read-model.mjs";
import { residentsNeedingAPerson } from "../../residents-view.mjs";
import { OVERVIEW_RESIDENTS_UNASKED_TEXT, OVERVIEW_RESIDENTS_UNKNOWN_TEXT, overviewResidentsView } from "./residents.mjs";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { FORGE_LABELS, docsHref, outcomeKey, recordReason, shortRef, wholeRef } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { TIMELINE_DEFAULTS, TIMELINE_ROWS, TIMELINE_ZOOMS, timelineHtml, timelineLegend, timelineModel } from "../timeline.mjs";
import { retryAsideText, triggerNameAt, utcText, NEXT_REFRESH_TEXT, snapshotMissingText, unreadCauseOf, unreadText, BEAT_FRESH_MS, WAITING_CUT_TEXT, registryReadInPart, waitBucketOf, waitingFloor, RUN_ID_RE, ageText, dayText, beatFresh, canAct, count, durText, unaskedQueuesText, moneyHtml, residentQuestionHref, residentWordsOf, timeHtml, workersOnline, hostOperation, exactTimeHtml, clockHtml, waitingOf, subscriptionsReadFor } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { faultsUnread, openFaultsOf } from "../../faults-view.mjs";
import { workflowStoppedItem } from "./dispatchers.mjs";
import { faultNeedItem } from "./fault.mjs";
import { shortRefOf } from "../roadmap-status.mjs";
import { cardItems, cardOf, cardOfQuestion, openTasksOf, raisedCardsOf, raisedKindOf } from "../task-board.mjs";
import { meanwhileText } from "../../follow-up-words.mjs";
import { raisedNeedItem } from "./tasks.mjs";
import { CHANGE_WORDS } from "../protected-change-part.mjs";
import { changeCounts, isProtectedChange } from "../../protected-change-view.mjs";
import { questionSetOf } from "@edgehero/pi-dispatch/question-set";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { setAskText, setLead, setWord } from "../question-set-part.mjs";
import { TODO_WORDS, todoListText, todoPlace, todoViewerText } from "../todo-part.mjs";
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { decisionsCount, decisionsSentence } from "./goal-decisions.mjs";
import { waitsForTest } from "@edgehero/pi-dispatch/work-lanes";
import { rejectionStays } from "../review-part.mjs";
import { comesFirst, waitsPaused } from "../pause-part.mjs";
import { NEED_CHECK_UNREAD, NEED_GROUPS, NEED_KINDS, NEED_WHY, NEEDS_YOU_HOME_MAX, approvalEndForm, askerWord, endWords, endsOf, heldImagesText, heldUnnamedOf, markOfItem, needGroupOf, needItemHtml, needTab, needsYouOrder, requestDetailsOf, requestKindOf, requestPriority } from "../needs-you.mjs";

// ---- the sentences -----------------------------------------------------------------------------------------------------

/** The sentence the hosts panel leads with when no worker drains the queue (issue #710). */
export const NO_WORKER_TEXT = "No worker online: jobs queue but nothing runs them.";

/**
 * The softer note when BullMQ sees more workers than beat freshly (issue #710). It claims only what both sources say:
 * a clock out of step is the likely cause, and a wedged worker (which keeps its connection) the other one, so it never
 * says jobs are being run.
 */
export const STALE_BEATS_TEXT = "Machine beats look stale (clock skew?), but the queue still sees its workers connected.";

/** The hosts panel's note when the registry could not be read this tick: the rows are the last ones read. */
export const REGISTRY_UNREAD_TEXT = "The machine registry could not be read; this shows the fleet as it was last seen.";

/** The line under the caps: the budget's windows reset on UTC boundaries, not on the reader's local ones. */
export const COUNT_WINDOWS_UTC_TEXT = "Days, weeks (Monday to Sunday) and months here are UTC, as the budget counts them.";

/** The line under the title where the snapshot could not be read, for a Valkey that did not answer (`unreadText` for the others). */
export const OVERVIEW_UNREAD_HEADLINE = "Valkey could not be read; the next refresh tries again.";
/**
 * What a panel says when the snapshot could not be read at all (the panels' shared sentence, `common.mjs`'s
 * `SNAPSHOT_MISSING`), for a Valkey that did not answer; `snapshotMissingText` says it in the words of each cause.
 */
export const OVERVIEW_UNREAD_TEXT = "The deployment's Valkey could not be read, so this panel has nothing to show. The next refresh tries again.";

/**
 * A resident's row in Needs you, by its need (`residentsNeedingAPerson`, issue #1157): its tone and its words after its
 * name, fixed words for every role. Egress lost says what it reaches meanwhile, as the card does; a shared worker name
 * says what to change. `noun` is "resident", or "fleet chat" for the fleet chat's (issue #1292): no resident list draws
 * it, but a need of its own still needs a person, so it is named as what it is.
 */
const RESIDENT_NEED_ROWS = Object.freeze({
  "crash-loop": ["failed", (r, noun) => `${noun} in a crash loop`],
  refused: ["refused", (r, noun) => `${noun} refused`],
  "exit-2": ["attention", (r, noun) => `${noun} exited 2`],
  "egress-lost": ["attention", (r, noun) => (r.stayed ? `${noun} with its egress grant lost: it may reach more than its own hosts` : `${noun} with its egress grant lost: it reaches no host`)],
  "egress-unread": ["attention", (r, noun) => `${noun} whose egress grant no check can confirm: its proxy could not be inspected`],
  twin: ["attention", (r, noun) => `${noun} on a worker name two workers carry: give each machine its own PI_WORKER_NAME`],
});

/** The same need as a row of Tasks' Needs you says it (issue #1357), after the automation's own name: a sentence. */
const RESIDENT_NEED_SAYS = Object.freeze({
  "crash-loop": () => "In a crash loop: it stays stopped until a person resumes it",
  refused: () => "Refused at its start",
  "exit-2": () => "Stopped: it exited 2",
  "egress-lost": (r) => (r.stayed ? "Its egress grant is lost: it may reach more than its own hosts" : "Its egress grant is lost: it reaches no host"),
  "egress-unread": () => "No check can confirm its egress grant: its proxy could not be inspected",
  twin: () => "Two workers carry its machine's name: give each machine its own PI_WORKER_NAME",
});

/**
 * Issue #897: the failed jobs Needs you leaves out because a later run of the same work completed (`supersededBy`,
 * read-model.mjs `supersededFailures`), said once so the count here and the queue's own failed count can be told apart.
 * They are not asked for: a retry would do the work again and pay for it. Fleet still lists them, with their run.
 */
export function supersededText(n) {
  return n === 1
    ? "1 failed job is not counted: the same work ran again later and completed. Fleet still lists it."
    : `${n} failed jobs are not counted: the same work ran again later and completed. Fleet still lists them.`;
}

/** Needs you's foot line when the day's read is a floor that holds no failure or refusal: why it is not All clear. */
export const DAY_FLOOR_TEXT = "Last 24 hours: no failed or refused run among the runs read, but the run history read does not reach back a day.";

/**
 * A Needs you row with no project tag. Its project is a run record's (the parked list and the failed set name none), so
 * the job is in no project or no record read here names it; In line's "not known until it starts" would be false of a
 * job that ran.
 */
export const NEEDS_UNKNOWN_PROJECT_TEXT = "A job with no project tag is in no project, or no run record read here names one.";

/**
 * A row of In line with no project tag: the row carries what the reader found (its defer record's project, a forge job's
 * repository's or a cron trigger's folder's through the projects file), so a job without one is in no project, or in
 * one that is known only once it starts.
 */
export const WAITING_UNKNOWN_PROJECT_TEXT = "A job with no project tag is in no project, or its project is not known until it starts.";

/**
 * Each panel's empty state: `title` the few words its number reads beside 0 (and the first run's preview of the panel
 * says), `body` its sentence. Shared with `p-setup-empty`, so the preview and the panel cannot drift.
 */
export const NEEDS_EMPTY = Object.freeze({ title: "nothing needs you", body: "No questions, failures or refusals in the last 24 hours." });
export const WAITING_EMPTY = Object.freeze({ title: "nothing is waiting", body: "No job is waiting to start." });
export const RUNNING_EMPTY = Object.freeze({ title: "nothing is running", body: "No job is running on any machine." });
export const SPEND_EMPTY = Object.freeze({ title: "no runs in the spend window", body: "No run has settled any spend today." });
/** Running's words where the active jobs could not be read and none is listed (issue #962). */
export const RUNNING_UNREAD_TITLE = "running jobs are not known";

export const HOSTS_EMPTY = Object.freeze({ title: "no machine is registered yet", body: "No machine is registered. A worker registers when it starts." });

/** In line's sentence when nothing waits on a slot, another run or a check (a retry or a pause may still wait). */
export const WAITLISTS_CALM = "No job waits for a slot, another run, or a time or check.";

/** A slot held by a job that is gone: the console cannot free it (no action reaches another host's runtime). */
export const FREE_SLOT_TEXT = "The slot frees when that job's container is gone; nothing in the console reaches another machine's runtime.";

/**
 * A registry row with no expiry (`noExpiry`). Never a host's first beat: a beat sets the row, its expiry, then its
 * place in the live set, and readers walk the live set, so a row without an expiry was left so (by an earlier worker
 * of the same name that crashed, or written by hand).
 */
export const HOST_NO_EXPIRY_TEXT = "Its registry row has no expiry, so it will not leave the registry by itself, and the machine may be gone. Doctor or a restart of its worker clears it.";

/** A host that has published no doctor result. */
export const NO_DOCTOR_TEXT = "No doctor result yet";

/**
 * What the spend dots are, under them, and where the number beside them comes from: the deployment's day window, its
 * counter's spent and held (`SPEND_HOURS_TEXT`), or, with no such window read, the dots' own sum (`SPEND_SUM_TEXT`).
 * The note names the number's source, so it never says the window's counter over a number that is not it.
 */
export const SPEND_HOURS_TEXT = "Bars: each UTC hour's settled spend, from the run records. The number is the day window's spent and held.";
export const SPEND_SUM_TEXT = "Bars: each UTC hour's settled spend, from the run records. The number is their sum.";

/**
 * The one sentence for a waiting read cut by a bound of its own (it stopped at its bound on queues, or a queue held
 * more waiting jobs than one read takes), handed on from `common.mjs`, where every reader of the waiting set takes
 * why its rows are a floor (`waitingFloor`, issue #1037): In line and the timeline's notes draw that
 * one text, so no two of them say a floor in different words, and a floor with another cause (a list that was not
 * read, a set of queues that may be short) says that cause.
 */
export { WAITING_CUT_TEXT, subscriptionsReadFor, waitingOf };

/** Caps' sentence when the settings overlay was read whole and sets no cap: it names its source, the overlay. */
export const CAPS_EMPTY_TEXT = "The settings overlay sets no cap.";

/**
 * The fixed sentences of reads that failed, or that were not made whole (a reader's own message can name a host, so
 * none is ever drawn). THE READ RULE, every panel's: a whole count, an empty sentence (`CAPS_EMPTY_TEXT`, "nothing is
 * waiting", "No run in this window, and nothing in line.", Spend today's, the waitlists' calm line) or All clear is
 * drawn only over the reads behind it, each made whole; a read that failed or was cut is said here instead, never drawn
 * as nothing.
 */
/** Issue #1356: the Timeline page's line under its title, the WorkRunTimeline card's. */
export const TIMELINE_HEADLINE = "What ran, what runs and what waits, on one timeline.";

/** Issue #1356: the Spend today card's way to the runs behind the day, before and as the link (the WorkHome card's words). */
export const TIMELINE_LINK_TEXT = Object.freeze(["By project, window and machine on the ", "Timeline"]);

/** Machines' line where the doctor results were not read (issue #1356). */
export const HOSTS_DOCTOR_UNREAD_TEXT = "The doctor results could not be read, so no machine's doctor is shown.";

export const UNREAD = Object.freeze({
  requests: "A machine runs an older release, which keeps no list of the approvals that wait, so one may be missing here. Fleet says which machine, and its release.",
  lanes: "The tasks could not be read, so one whose checks failed, or one the setup refused, is not counted.",
  lanesPart: "Part of the work could not be read, so a task whose checks failed, or one the setup refused, may be missing here.",
  parked: "The parked runs could not be read, so the questions are not counted.",
  failed: "The failed jobs could not be read, so they are not counted.",
  doctor: "The doctor results could not be read, so failing doctors are not counted.",
  registry: "The machine registry could not be read, so failing doctors are not counted.",
  registryNoWorker: "The machine registry could not be read and the queue sees no worker connected, so failing doctors are not counted and whether a worker is online is not known.",
  // Issue #1062: a registry that answered with some hosts' rows not read in time.
  registryPart: "The machine registry was read in part, so failing doctors are not counted.",
  registryPartNoWorker: "The machine registry was read in part and the queue sees no worker connected, so failing doctors are not counted and whether a worker is online is not known.",
  // Issue #1136: the residents' reads (Valkey's, or the triggers file's) did not answer whole.
  residents: "The residents could not be read whole, so a resident that needs a person may not be counted.",
  // Issue #1357: the roadmaps' proposals and requests, which Needs you lists and counts.
  roadmaps: "The roadmaps could not be read, so one that waits for a person may not be counted.",
  // Issue #1585: the two reads of `NEEDS_READS` that had no sentence here, so Needs you said "not known" and not of what.
  subscriptions: "The subscriptions' state could not be read, so a sign-in to renew may not be counted.",
  faults: "The faults could not be read, so one that holds jobs may not be counted.",
  workflows: "The workflows could not be read, so one that stopped for a person may not be counted.",
  day: "The run history could not be read, so the day's failures are not counted.",
  waiting: "The waiting jobs could not be read.",
  active: "The running jobs could not be read, so what runs is not known.",
  activePartial: "Not every queue's running jobs could be read, so more may be running.",
  activeTimeline: "The running jobs could not be read, so runs under way may be missing.",
  settings: "The settings overlay could not be read, so its caps are not drawn.",
  // One word per case (issue #988): an overlay that was read and is refused is not a read that failed.
  settingsRefused: "The settings overlay does not load, so its caps are not drawn.",
  dollars: "The dollar counters could not be read.",
  counts: "The job or token counters could not be read, so their windows are not drawn.",
  spend: "The run records could not be read, so the spend per hour is not drawn.",
  spendShort: "Not every run record of today was read, so these hours may be missing spend.",
  runs: "The run history could not be read, so only what runs and waits is drawn.",
  runsPartial: "Some run records could not be read, so runs in this window may be missing.",
  runsFloor: "Only the newest runs are read, so older runs in this window may be missing.",
  timelineQuiet: "No run in this window, and nothing in line.",
});

// ---- links ---------------------------------------------------------------------------------------------------------------

/** The pages the overview links to, as `pages.mjs` `PAGES` names them (pinned to it by a test; see the header). */
export const OVERVIEW_LINKS = Object.freeze({
  overview: Object.freeze({ path: "/" }),
  system: Object.freeze({ path: "/system" }),
  timeline: Object.freeze({ path: "/timeline" }),
  runs: Object.freeze({ path: "/runs" }),
  run: Object.freeze({ path: "/run" }),
  parked: Object.freeze({ path: "/parked" }),
  tasks: Object.freeze({ path: "/tasks" }),
  task: Object.freeze({ path: "/tasks/:item" }),
  insights: Object.freeze({ path: hrefOf("insights") }),
  fleet: Object.freeze({ path: "/fleet" }),
  jobs: Object.freeze({ path: "/fleet/jobs" }),
  config: Object.freeze({ path: hrefOf("config") }),
});

/** A page's link: `name` in the caller's page table, else `fallback`'s (see the header); null for neither. */
export function hrefTo(view, name, query = null, fallback = null) {
  const pages = view?.pages !== null && typeof view?.pages === "object" ? view.pages : OVERVIEW_LINKS;
  const own = ui.pageHref(pages, name, query);
  if (own !== null || fallback === null) return own;
  return ui.pageHref(pages, fallback) ?? ui.pageHref(OVERVIEW_LINKS, fallback);
}

/** A run's page, for an id `/run?id=` takes (`RUN_ID_RE`); null for any other. */
export const runHref = (view, jobId) => (typeof jobId === "string" && RUN_ID_RE.test(jobId) ? hrefTo(view, "run", { id: jobId }) : null);

const failedJobsHref = (view) => `${hrefTo(view, "jobs", null, "jobs")}#p-wj-failed`;

// ---- small words ----------------------------------------------------------------------------------------------------------

const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** An age in whole words, for a line that says how old something is ("2 minutes", "3 days"): its largest unit alone. */
export function ageWords(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "an unknown time";
  const [n, unit] = ms < 60_000 ? [Math.floor(ms / 1000), "second"] : ms < 3_600_000 ? [Math.floor(ms / 60_000), "minute"] : ms < 86_400_000 ? [Math.floor(ms / 3_600_000), "hour"] : [Math.floor(ms / 86_400_000), "day"];
  return `${count(n)} ${n === 1 ? unit : `${unit}s`}`;
}

/**
 * An instant as a `<time>`, or null for one outside what the worker's leaf passes on: a whole number of ms from 0 to
 * `DEFER_TIME_MAX_MS`, the year 9999's last instant (see the header). Past it `utcText` writes a six-digit year cut at
 * sixteen characters, a date that is not the instant's; the cancel preview's line holds its instants to the same range.
 */
export const timeOrNull = (ms) => (Number.isSafeInteger(ms) && ms >= 0 && ms <= DEFER_TIME_MAX_MS ? exactTimeHtml(ms) : null);

/** A project id as the projects file spells one, or null. */
export const projectId = (v) => (typeof v === "string" && DEFER_PROJECT_RE.test(v) ? v : null);

/** A queue's name as a row shows it: the shared `pi-jobs`, and a host's queue by its host (`@build3`). */
export function queueLabel(name) {
  const at = typeof name === "string" ? name.indexOf("@") : -1;
  return at > 0 ? name.slice(at) : String(name ?? "-");
}

/** A host queue's name for host `name` (`pi-jobs@build3`), as the snapshot's `queueCounts` carries it. */
export const hostQueueOf = (s, name) => (Array.isArray(s?.queueCounts) ? s.queueCounts.find((q) => typeof q?.queue === "string" && q.queue.endsWith(`@${name}`) && q.queue.indexOf("@") === q.queue.length - name.length - 1) ?? null : null);

/** Whether this view's overview is the first run's checklist (`firstRunState`). */
const setupOf = (view) => firstRunState(view?.data?.snapshot ?? null, { session: { role: view?.role ?? null }, deployment: view?.data?.deployment ?? null, freshMs: BEAT_FRESH_MS });

/**
 * One of the overview's eight: the fixed sentence in its card when there is no snapshot, nothing while the first run's
 * checklist stands in for the overview, else `render(snapshot, view)`. `unread(view)` (issue #1035) is what a card
 * draws under that sentence when there is no snapshot: the kill switch's card alone gives one, the kill switch's two forms
 * (`killSwitchUnreadForms`, the one change a page that read nothing still offers); every other card offers none.
 */
export function overviewPanel(title, render, { unread = null } = {}) {
  return (view) => {
    const s = view?.data?.snapshot;
    if (!s) return ui.card({ title, body: html`<p class="muted">${snapshotMissingText(view)}</p>${typeof unread === "function" ? unread(view) : null}` });
    // The first run's checklist stands in for the overview alone: the System and Timeline pages (#1356) draw theirs
    // whatever.
    if (view?.page !== "system" && view?.page !== "timeline" && setupOf(view).applies) return html``;
    return render(s, view);
  };
}

/** The registry rows the overview draws (named rows only). */
export const hostsOf = (s) => (Array.isArray(s?.hostBudgets) ? s.hostBudgets.filter((h) => h && typeof h.name === "string") : []);

/** Each job id's project, from the day's records and the newest runs (a parked or failed job's own record). */
export function projectsByJob(s) {
  const out = new Map();
  for (const r of [...(Array.isArray(s?.runsDay?.runs) ? s.runsDay.runs : []), ...(Array.isArray(s?.runs) ? s.runs : [])]) {
    if (typeof r?.jobId === "string" && !out.has(r.jobId) && projectId(r.project) !== null) out.set(r.jobId, r.project);
  }
  return out;
}

/**
 * A job id as a row shows it, in the code face: a scheduler's run by its trigger and its run time ("hourly-sync,
 * <time> run"), since `repeat:hourly-sync:1791471600000` says neither to a person, the raw id in `title`; any other id
 * as it is.
 */
export function jobIdHtml(jobId) {
  const id = String(jobId);
  const run = ui.schedulerRunOf(id);
  if (run === null || run.at === null) return html`<span class="code">${id}</span>`;
  return html`<span class="code" title="${id}">${run.scheduler}, ${exactTimeHtml(run.at)} run</span>`;
}

// ---- the headline -----------------------------------------------------------------------------------------------------------

/**
 * The reads Needs you rests on, each `[key, noun]`: the noun is how the headline names it when it could not be read
 * (`UNREAD` holds the card's sentence for the same key). `registry` is the host registry's own read this tick (the
 * snapshot's `queue.fleetDegraded` unset, its rows a list): "to fix" counts the registry's hosts whose doctor fails, so
 * its 0 and All clear stand on that read as much as on the three lists, and nothing else stands in for it.
 */
export const NEEDS_READS = Object.freeze([
  ["parked", "the parked runs"],
  ["failed", "the failed jobs"],
  ["doctor", "the doctor results"],
  ["registry", "the machine registry"],
  ["residents", "the residents"],
  // Issue #1298: a wait only a person can clear needs the person, so a list of waiting jobs nobody read (or read only in
  // part) is no All clear, nor is a subscription's state nobody read while a job waits on a subscription.
  ["waiting", "the waiting jobs"],
  ["subscriptions", "the subscriptions' state"],
  // Issue #1357: a roadmap that waits for a person needs one, so roadmaps nobody read are no All clear.
  ["roadmaps", "the roadmaps"],
  // Issue #1309: a task whose checks failed, or whose follow-ups stopped, needs one too, so lanes nobody read are no All clear.
  ["lanes", "the tasks"],
  // And an approval a worker of an earlier release asked, which no list holds once its run has left the run history.
  ["requests", "an older machine's approvals"],
  // Issue #1359 (#1462): a workflow that stopped for a person needs one, so workflows nobody read are no All clear.
  ["workflows", "the workflows that stopped for a person"],
  ["faults", "the faults that hold jobs"],
]);

/** A live machine's release keeps no list of open approvals (`APPROVAL_OPEN_SINCE`): every read answered, and one may still be missing. */
export const OLDER_MACHINE_TEXT = "An approval that an older machine asked for may be missing here.";
/** The reads of `need` that failed, named; what an older machine does not keep is none of them (`OLDER_MACHINE_TEXT`). */
const unreadNouns = (need, but = []) => NEEDS_READS.filter(([key]) => key !== "requests" && !but.includes(key) && need.unread.includes(key)).map(([, noun]) => noun);
/** Whether a read that number stands on failed, over a page's snapshot: when `needsUnreadText` names one. Tasks' pill turns by it (#1583). */
export const needsReadFailed = (s) => s !== null && typeof s === "object" && unreadNouns(needsOf(s)).length > 0;
/**
 * Why the one number is a floor ("at least 9", "9+"), for a place that does not list the reads one by one: which were not made, and
 * that more may wait. Null where every one was.
 */
export function needsUnreadText(need) {
  const named = unreadNouns(need);
  const said = [...(named.length === 0 ? [] : [`Not read: ${andList(named)}, so more may wait for you.`]), ...(need.unread.includes("requests") ? [OLDER_MACHINE_TEXT] : [])];
  return said.length === 0 ? null : said.join(" ");
}

/** A login as this page names it: by the name a person gave it for an operator, else its id, with its machine where two machines keep one of that id. */
function loginAt(view, id, host) {
  const own = (list) => (Array.isArray(list) ? list : []).filter((c) => c?.id === id);
  const name = view.role === "operator" ? own(view.data?.loginText?.connections).find((c) => host === null || host === undefined || c.ownerHost === host)?.name : undefined;
  const machines = new Set(own(view.data?.snapshot?.subscriptionAuth?.connections).filter((c) => c.state !== "other-host").map((c) => c.ownerHost));
  return `${typeof name === "string" && name !== "" ? name : id}${machines.size > 1 && typeof host === "string" ? `, on ${host}` : ""}`;
}

/**
 * Issue #1298 (the owner's decision of 8 Dec): the waits only a person can clear (`waitNeedsPerson`, wait-words.mjs, the
 * one rule In line's words and the chat use too), one need per subscription connection or trigger with how many jobs
 * wait on it and `since`, when the first of them was queued: `subscription-used`, `subscription-sign-in` (with the connection's `state`) and `wait-unclear`. A
 * connection is one need however many hosts publish a row for it. A wait that clears by itself is not here.
 *
 * Issue #1605: two machines may each keep a login of one id, so a need is one login on its machine (`host`), and `endsAt` is when the first of
 * its jobs ends where nobody acts. Issue #1606: `included-credit` is a need of its own beside its login's.
 */
export function waitsNeedingAPerson(s, now = null) {
  if (Array.isArray(s?.personWaits)) return s.personWaits;
  const w = waitingOf(s);
  if (w === null) return [];
  const ctx = waitContextOf(s, "operator", now);
  const needs = new Map();
  for (const r of w.rows) {
    const kind = waitNeedsPerson(r, ctx);
    if (kind === null) continue;
    const key = kind === "wait-unclear" ? `t:${Number.isSafeInteger(r.trigger) ? r.trigger : ""}` : `${kind === "included-credit" ? "i" : "c"}:${loginMachine(r) ?? ""}:${r.connection}`;
    const need = needs.get(key) ?? (kind === "wait-unclear" ? { kind, trigger: Number.isSafeInteger(r.trigger) ? r.trigger : null, count: 0 } : { kind, id: r.connection, host: loginMachine(r), count: 0 });
    if (kind !== "wait-unclear" && Number.isSafeInteger(r.giveUpAt) && (need.endsAt === undefined || r.giveUpAt < need.endsAt)) need.endsAt = r.giveUpAt;
    need.count += 1;
    if (kind === "wait-unclear") need.streak = Math.max(need.streak ?? 0, r.streak);
    // Issue #1357: how long the first of them has waited, which is how long it has waited for a person at the most.
    if (Number.isSafeInteger(r.queuedAt) && (need.since === undefined || r.queuedAt < need.since)) need.since = r.queuedAt;
    // A connection both used up and signed out is one need: signing in again comes first.
    if (kind === "subscription-sign-in") need.kind = kind;
    needs.set(key, need);
  }
  return [...needs.values()];
}

/**
 * What an agent's copy of snapshot `s` takes beside it (issue #1309), so that the one number is the same for it. Its copy names no
 * subscription on a waiting job, and by that name these waits are judged: so they are worked out here, over the snapshot as it was read,
 * and handed on without it. With them whether the subscriptions were read for every wait, and how many machines make the number a floor, without a name.
 */
export const needsForAgent = (s, now = null) => ({
  personWaits: waitsNeedingAPerson(s, now).map(({ id, host, ...wait }) => wait), subscriptionsRead: subscriptionsReadFor(s, waitingOf(s)),
  ...(Array.isArray(s?.olderWorkers) ? { olderWorkers: s.olderWorkers.map(() => null) } : {}),
});

/**
 * Whether the snapshot's residents were read whole (issue #1136): a snapshot without the field (no block was read for
 * it) or with none declared counts as read; a Valkey that did not answer every resident's read, or a triggers file
 * that could not be read or does not load, is a read not made, so "to fix" is then a floor, never a whole count.
 */
const residentsReadWhole = (s) => {
  const r = s?.residents;
  if (r === null || r === undefined || typeof r !== "object") return true;
  return !r.unreadable && r.unknown !== true && r.state !== "file-unreadable" && r.state !== "file-invalid";
};

/**
 * What needs the person, Needs you's and the headline's one rule, so the two cannot disagree:
 * `{ questions, answering, failedRows, failedJobs, failingHosts, fix, unread, questionsKnown, fixKnown, read, day,
 * noWorker, workerKnown, clear }`.
 *
 * Each list holds what was read. `unread` is the keys of `NEEDS_READS` whose read failed, or whose field the snapshot
 * lacks: an empty list where a read failed would say nothing needs the person, which nobody knows. A count is whole
 * only where every read behind it was made (`questionsKnown`: the parked runs; `fixKnown`: the failed jobs, the doctor
 * results, the host registry and the residents), else it is a floor, and neither surface ever writes 0 for what it could
 * not read; `read` is every one of `NEEDS_READS`. `failingHosts` are the registry's hosts whose doctor fails, never a host gone from it, so none
 * while the registry was not read: its rows are then the last ones seen, and a host may have left since.
 * BULLMQ'S LIST ANSWERS ONE QUESTION ONLY, whether a worker is online (`workersOnline`: its `online` is null for a
 * registry that could not be read, and its `none` false, since it judges nothing then; `workerKnown` is false only
 * there with no worker the queue sees connected), never which hosts the registry holds: it once stood in for the
 * registry's read, and the card then drew a whole "0 to fix" and All clear over failing doctors nobody had counted.
 * `day` is the last 24 hours' failed and refused runs (`{ read, floor, failed, refused }`, read only as whole counts).
 * `noWorker` is the hosts panel's "no worker online" (`workersOnline`). `residents` are `residentsNeedingAPerson`'s,
 * one per need, whose egress facts count only where the status is fresh at `now` (the view's clock, as the cards judge
 * it), and an unconfirmed grant only once it lasts longer than `RESIDENT_EGRESS_UNREAD_NEED_MS` at `now`. `clear` is
 * the one All clear rule (the card's, `REQ-OPERATOR-CONSOLE-SCREENS` (a2)): every read made, a worker online to run
 * what is in line, nothing to answer or fix, and a day read whole with no failure and no refusal.
 * Issue #1240: a request its project's council has now (`councilHas`) is not a person's yet, so it is in `withCouncil` and no
 * need (the WorkNeedsYou card); `held` true keeps it among them, for the task a person opened and its card on the board.
 * Issue #1470: so is a To do a person holds until a day, `onHold`: its task waits in In line, and on its day, by `now`, it is a
 * need again with nothing written for it.
 */
export function needsOf(s, { now = null, held = false } = {}) {
  const parkedRead = Array.isArray(s?.parked) && !s.parkedUnreachable;
  const failedRead = s?.failed !== null && typeof s?.failed === "object" && !s.failed.unreachable && Array.isArray(s.failed.rows);
  const doctorRead = s?.doctor !== null && typeof s?.doctor === "object" && !s.doctor.unreachable;
  const registryRead = Array.isArray(s?.hostBudgets) && !s?.queue?.fleetDegraded;
  const workers = workersOnline(s);
  const parked = parkedRead ? s.parked.filter((p) => p && p.answered !== true) : [];
  const answered = parked.filter((p) => typeof p.answering === "string");
  // Issue #1470: of those, the To dos a person reported, whose report waits in line: each is said as that and not as a question.
  const reported = answered.filter((p) => isTodo(p.question)).length;
  const answering = answered.length - reported;
  // Every request nobody is answering (`asked`), and of those the ones that wait for a person now (`questions`), the only ones that
  // count. THE ONE PLACE for a request that leaves the count for a while, as one its project's council has (#1240): it is not in
  // `questions`, and every number follows (`needsCountOf`). `asked` keeps it, so that its task, which the board holds in Needs you
  // meanwhile, is not counted as one nobody asked about.
  const asked = parked.filter((p) => typeof p.answering !== "string");
  const withCouncil = asked.filter((p) => councilHas(p.council, now));
  const onHold = asked.filter((p) => todoHeld(p.question, now) !== null);
  const questions = held ? asked : asked.filter((p) => !withCouncil.includes(p) && !onHold.includes(p));
  // A failed job whose work a later run has since done (issue #897) asks nothing of anyone: it is not a row, not in "to
  // fix" and not in the headline, and the card says how many it left out. The jobs past the rows read (`more`) were not
  // judged, so they still count.
  const keptRows = failedRead ? s.failed.rows : [];
  const pending = keptRows.filter((r) => !(typeof r?.supersededBy === "string" && RUN_ID_RE.test(r.supersededBy)));
  const superseded = keptRows.length - pending.length;
  // A retry set aside is still a failure, never a success. Count each reason separately from completed work.
  const retriesAside = new Map();
  const failedRows = pending.filter((r) => {
    const why = retryAsideText(r);
    if (why === null) return true;
    retriesAside.set(why, (retriesAside.get(why) ?? 0) + 1);
    return false;
  });
  const failedJobs = failedRows.length + (failedRead && Number.isSafeInteger(s.failed.more) && s.failed.more > 0 ? s.failed.more : 0);
  // A host's failing doctor counts while the host is in the registry: a gone host's record outlives it by days.
  const live = new Set(hostsOf(s).map((h) => h.name));
  const failingHosts = doctorRead && registryRead ? doctorHostsOf(s).filter((r) => live.has(r.name) && !r.unreadable && Number.isSafeInteger(r.counts?.fail) && r.counts.fail > 0) : [];
  // Issue #1416: a machine whose worker cannot read everyone's blocked hosts, said from its own beat, since its jobs run as if the list
  // were empty; once its doctor says the same, that item says it.
  const blocksUnread = registryRead ? hostsOf(s).filter((h) => Array.isArray(h.egressLists) && h.egressLists.some((l) => l.word === "unreadable") && !failingHosts.some((r) => r.name === h.name && doctorProblems(r).some((c) => typeof c.label === "string" && c.label.includes(BLOCKS_UNREAD_TEXT)))) : [];
  const residentsRead = residentsReadWhole(s);
  // A read that stopped at its bound is whole for what it read (its counts are floors); one that failed to read a list,
  // or whose set of queues may be short, may hide the very wait a person must clear.
  const waitingNow = waitingOf(s);
  const waitingRead = waitingNow !== null && (waitingFloor(waitingNow)?.failedText ?? null) === null;
  const subscriptionsRead = subscriptionsReadFor(s, waitingNow);
  const unread = NEEDS_READS.map(([key]) => key).filter((key) => !{ parked: parkedRead, failed: failedRead, doctor: doctorRead, registry: registryRead, residents: residentsRead, waiting: waitingRead, subscriptions: subscriptionsRead, roadmaps: !s?.roadmapsWaiting?.unreadable, lanes: s?.work === undefined || s.work?.read === "whole", requests: !(Array.isArray(s?.olderWorkers) && s.olderWorkers.length > 0), faults: !faultsUnread(s), workflows: !(typeof s?.workflowsStopped?.unreadable === "string" || s?.workflowsStopped?.unreadable === true) }[key]);
  // Issue #1136: a resident stopped in a crash loop, refused, or stopped after an exit 2 needs a person too; issue
  // #1157: and one whose egress grant is lost, or unconfirmed for longer than `RESIDENT_EGRESS_UNREAD_NEED_MS`, while
  // it runs (judged against `now`, as its card is), or whose worker name two workers carry. Each need is one to fix.
  const residents = residentsNeedingAPerson(s?.residents, { now });
  // Issue #1298: a wait only a person can clear is one to fix, as a resident's need is.
  const waits = waitsNeedingAPerson(s, now);
  // Issue #1580: and a fault behind several stopped runs is one thing to mend, however many tasks wait for it.
  const faults = openFaultsOf(s);
  // Issue #1309: and the tasks of the board's Needs you lane that nobody asked about, each one need (`raisedCardsOf`): a merge its
  // gate left and how a task ends are ones to decide, the others are to fix. A read that asked for no lanes (`work` absent) says nothing of them.
  const raised = raisedCardsOf(s, { questions: asked, failedRows });
  const merges = raised.filter((card) => NEED_KINDS[raisedKindOf(card)].of === "decide").length;
  const fix = failedJobs + failingHosts.length + blocksUnread.length + residents.length + waits.length + faults.length + raised.length - merges;
  // Issue #1357: the roadmaps that wait for a person (the snapshot's `roadmapsWaiting`, counts and a time), one need each.
  // A snapshot without the field has no project that keeps one.
  const roadmaps = !unread.includes("roadmaps") && Array.isArray(s?.roadmapsWaiting?.rows) ? s.roadmapsWaiting.rows.filter((r) => projectId(r?.project) !== null) : [];
  // Issue #1359 (#1462): the workflows that stopped for a person (the snapshot's `workflowsStopped`), one to decide each: Resume or
  // Cancel. A read in part keeps the ones it read; a snapshot without the field declares no workflow dispatcher.
  const workflows = Array.isArray(s?.workflowsStopped?.rows) ? s.workflowsStopped.rows.filter((r) => typeof r?.dispatcher === "string" && typeof r?.wf === "string") : [];
  const dayRead = Number.isSafeInteger(s?.failures24h) && s.failures24h >= 0;
  const day = { read: dayRead, floor: dayRead && s.failures24hFloor === true, failed: dayRead ? s.failures24h : 0, refused: dayRead && Number.isSafeInteger(s.refusals24h?.count) && s.refusals24h.count > 0 ? s.refusals24h.count : 0 };
  const read = unread.length === 0;
  const noWorker = workers.none;
  // Issue #917: open questions past the read's bound still need someone; they count, and the card says so.
  const questionsMore = parkedRead ? questionsNotShown(s) : 0;
  const clear = read && !noWorker && questions.length === 0 && questionsMore === 0 && fix === 0 && merges === 0 && roadmaps.length === 0 && workflows.length === 0 && day.read && !day.floor && day.failed === 0 && day.refused === 0;
  return { questions, withCouncil, onHold, councilsUnread: s?.councilsUnreachable === true, questionsMore, answering, reported, failedRows, failedJobs, superseded, retriesAside, failingHosts, blocksUnread, residents, roadmaps, workflows, faults, raised, merges, fix, unread, questionsKnown: parkedRead, fixKnown: failedRead && doctorRead && registryRead && residentsRead && waitingRead && subscriptionsRead, waits, read, day, noWorker, workerKnown: (workers.online !== null && !(workers.atLeast === true && workers.online === 0)) || workers.connected > 0, clear };
}

/** Doctor's own words for it (`egress-lists-doctor.mjs`), which this one reads to say it once. */
export const BLOCKS_UNREAD_TEXT = "Everyone's blocked hosts cannot be read";

/** Whether a queue's active list could not be read (the snapshot's `activeUnreachable`, issue #962). */
export const activeUnread = (s) => s?.activeUnreachable === true;
/**
 * What Running says where the active list was not read whole (issue #962), for `n` jobs listed: the queues not asked,
 * or that what runs is not known, or that more may run; null where it was read whole. Home's "pi is working on" says
 * the same (issue #1356).
 */
export function activeUnreadText(s, n) {
  return activeUnread(s) ? unaskedQueuesText(s) ?? (n === 0 ? UNREAD.active : UNREAD.activePartial) : null;
}

/**
 * How many jobs run, as the headline says it. Over an active list that could not be read the count is a floor, and a
 * floor of none is "not known", never "nothing is running".
 */
function runningText(s) {
  const n = Array.isArray(s?.active) ? s.active.length : 0;
  if (activeUnread(s)) return n === 0 ? RUNNING_UNREAD_TITLE : `at least ${plural(n, "job")} running`;
  return n === 0 ? "nothing is running" : `${plural(n, "job")} running`;
}

const capFirst = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Issue #1298: each bucket's words after "N wait", for the headline. */
const WAITING_TAIL_WORDS = Object.freeze({ slot: "for a free slot", run: "for another run", check: "on a time or a check", retry: "in retry backoff", pause: "in a pause window", ready: "for a machine to get ready", paused: "in a paused queue", due: "overdue", "gone-host": "for a machine that is gone" });

/**
 * Issue #1298: when nothing needs the person, what still waits to start, so "All clear" never hides a long line: "; 8 wait
 * on a time or a check, the longest 8h 24m". The reason where every job shares one, the count a floor over a cut read,
 * nothing where none waits or the list was not read (Needs you then says it was not read).
 */
export function waitingTail(s, view) {
  const w = waitingOf(s);
  if (w === null || w.rows.length === 0) return "";
  const buckets = new Set(w.rows.map((r) => waitBucketOf(r)));
  const only = buckets.size === 1 ? [...buckets][0] : null;
  const how = only !== null && Object.hasOwn(WAITING_TAIL_WORDS, only) ? ` ${WAITING_TAIL_WORDS[only]}` : " to start";
  const oldest = w.rows.reduce((a, r) => (Number.isSafeInteger(r?.queuedAt) && (a === null || r.queuedAt < a) ? r.queuedAt : a), null);
  const floor = waitingFloor(w) !== null;
  const age = oldest !== null && Number.isFinite(view?.now) && view.now >= oldest ? `, the longest ${ageText(view.now - oldest)}${floor ? " or more" : ""}` : "";
  return `; ${count(w.rows.length)}${floor ? " or more" : ""} ${w.rows.length === 1 && !floor ? "waits" : "wait"}${how}${age}`;
}

/** A list in words: "a", "a and b", "a, b and c". */
const andList = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * THE ONE NUMBER (issue #1309): how many things wait for a person, `{ count, atLeast }`, from `needsOf`'s one rule, on Home, in the
 * sidebar's badge, under the board and on Needs you. Every item of the list is one, and so is what waits and no row can be drawn
 * for. `atLeast` where a part was not read, so more may wait. Null where the questions were not read: they are what a person
 * looks for first, and a number without them, or a 0, would say that nobody asks. The same for every role.
 *
 * `kinds` (issue #1573) is that number in its three: `{ decide, do, change }`, whose sum it is, by the one rule an item's tab and card
 * follow (`needGroupOf`). What no row can be drawn for is of its kind too: a question past the ones read is one to decide, a failed job one to do.
 */
export function needsCountOf(need) {
  if (need === null || !need.questionsKnown) return null;
  const kinds = { decide: need.questionsMore + need.roadmaps.length + need.workflows.length + need.merges, do: need.fix, change: 0 };
  for (const p of need.questions) kinds[needGroupOf({ kind: requestKindOf(p), request: p })] += 1;
  return { count: kinds.decide + kinds.do + kinds.change, atLeast: need.unread.length > 0, kinds };
}

/**
 * Which runs a person has to act on, by run id, as the status slot marks each where a list draws it (issue #1325): `ask` a question,
 * `decide` an approval or a merge left, `todo` what only a person can do, `fix` a failed job the queue keeps. By the one rule the number
 * stands on (`needsOf`), so a run that was answered, that its council has, or whose work a later run has since done is in no list as one
 * to act on. A task of Needs you that nobody asked about (`raisedCardsOf`: a merge left, failed checks) is marked on its last run, the row a person looks for it by.
 */
function runMarksOf(need) {
  const marks = {};
  for (const card of need.raised) if (typeof card?.last?.runId === "string") marks[card.last.runId] = markOfItem({ kind: raisedKindOf(card) });
  for (const r of need.failedRows) if (typeof r?.jobId === "string") marks[r.jobId] = "fix";
  for (const p of need.questions) if (typeof p.jobId === "string") marks[p.jobId] = markOfItem({ kind: p.reason === "awaiting-approval" ? "approval" : "question", request: p, flagged: p.council?.outcomes?.includes("flagged") === true });
  return marks;
}

/** Each project's status mark, by project id: of the most urgent thing that waits for a person in it, in Needs you's own order. */
function projectMarksOf(need, s, now) {
  const marks = {};
  const view = { role: "viewer", now, data: { snapshot: s } };
  for (const it of needsItemsOf(need, view, projectsByJob(s))) if (typeof it.project === "string" && !Object.hasOwn(marks, it.project)) marks[it.project] = markOfItem(it);
  return marks;
}

/**
 * What a list may mark its rows with (issue #1325), from a snapshot that holds what Needs you stands on: `{ runs, projects, ready }`,
 * two maps of id to mark, and whether a completed run in neither is ready: only where the lanes were read whole, since what a person
 * has left to do on a task is read there, and only while every task raised there names its last run. One kept by an older worker names
 * none, so which completed run it waits on is not known and any of them could be it. Null where the questions were not read: a slot is then empty, never a guess from a run's
 * own outcome, which an answer does not change.
 */
export function marksOf(s, now) {
  const need = s === null || s === undefined ? null : needsOf(s, { now });
  if (need === null || !need.questionsKnown) return null;
  return { runs: runMarksOf(need), projects: projectMarksOf(need, s, now), ready: Array.isArray(s.work?.cards?.you) && !need.unread.includes("lanes") && need.raised.every((card) => typeof card?.last?.runId === "string") };
}

/**
 * What the sidebar says beside its links (issue #1449), from a snapshot that holds what Needs you stands on: `{ projects, problems }`.
 * `projects` is every project of the projects file, in its order, `{ id, slot, open, atLeast }`: `open` its open tasks, the number its own
 * page says (`openTasksOf`), null where the lanes were not read, `atLeast` where they were read in part; and null in place of the list where
 * the file could not be read or does not load. `problems` is the machines', `{ count, atLeast }`, counted by the one rule Home's line of
 * health and System count by (`healthOf`), `atLeast` where a read behind it was not made. Ids, places and numbers alone: no task's title
 * and no problem's words are in it, so it is the same for every role.
 */
export function sideOf(s, now, need = needsOf(s, { now })) {
  const tasks = openTasksOf(s);
  const file = s.projects;
  const listed = Array.isArray(file?.projects) ? file.projects.map((p) => p?.id).filter((id) => projectId(id) !== null) : [];
  const health = healthOf(s, { role: "viewer", now, data: { snapshot: s } }, need);
  return {
    projects: file?.unreadable !== undefined || file?.invalid !== undefined ? null : listed.map((id) => ({ id, slot: projectSlot(id, s), open: tasks === null ? null : tasks.of.get(id) ?? 0, atLeast: tasks !== null && tasks.read !== "whole" })),
    problems: { count: health.problems.length, atLeast: health.unread.length > 0 },
  };
}

/**
 * The marks of this page's rows, or null where nothing read whole stands behind any: the page's own snapshot where it holds the lanes'
 * cards, else what the fleet reader keeps beside the sidebar's number (`countNeeds`). REJECTED: the page's own snapshot where it reads
 * less. It knew a question and no failed check, so a project's slot stood empty in the list whose own page said Needs a fix, and a run
 * whose merge waits for a person read Ready.
 */
export function pageMarks(view) {
  const s = view?.data?.snapshot ?? null;
  if (Array.isArray(s?.work?.cards?.you)) return marksOf(s, view.now);
  const kept = view?.data?.parkedCount;
  return kept !== null && typeof kept === "object" && kept.runs !== null && typeof kept.runs === "object" ? { runs: kept.runs, projects: kept.projects ?? {}, ready: kept.ready === true } : null;
}

/**
 * A run's status mark in a list: what waits for a person is Needs you's to say (`pageMarks`), and a run that completed with nothing
 * left for one is ready. Any other says nothing: a question since answered, a refusal nobody has to act on, running, or not known.
 */
export function runMark(r, marks) {
  if (marks === null) return null;
  const id = r?.jobId;
  if (typeof id === "string" && Object.hasOwn(marks.runs, id)) return marks.runs[id];
  return marks.ready && outcomeKey(r?.outcome, recordReason(r)) === "completed" ? "ready" : null;
}

/** A row's mark as its slot, in the words of who reads the page. */
export const slotOf = (view, kind) => ui.mark(kind, { you: view?.role === "operator" });

/**
 * The headline (`#p-headline`): on a first run the checklist's lead; else, by `needsOf`'s one rule, "All clear. 4 jobs
 * running, nothing needs you." only where Needs you says All clear; what needs the person as it was read ("Needs you:
 * 1 question and 3 to fix. 4 jobs running."); where a read failed, which, in fixed words, and that more may need the
 * person, or that what does is not known ("The failed jobs could not be read, so what needs you is not known."), all
 * led by `NO_WORKER_TEXT` when no worker is online; else "Nothing needs you." (the day had a failure or a refusal, or
 * was not read whole, which Needs you's foot line says).
 *
 * Issue #1573: a goal's decisions stand before all of it and are counted apart ("web's goal waits for 2 decisions. Also needs you: 1
 * question."): they hold up a goal, and are never in Needs you's number. While one is open, or whether one is could not be read, it is
 * not "All clear".
 */
export function overviewHeadline(view) {
  const s = view?.data?.snapshot;
  // In the words of the cause (issue #1073): the line said Valkey could not be read of every failed read.
  if (!s) return html`${unreadCauseOf(view?.data).kind === "silent" ? OVERVIEW_UNREAD_HEADLINE : unreadText(view, { retry: NEXT_REFRESH_TEXT })}`;
  const setup = setupOf(view);
  if (setup.applies) return html`${setup.lead}`;
  const need = needsOf(s, { now: view.now });
  const running = runningText(s);
  const goals = decisionsCount(s);
  const waits = decisionsSentence(goals);
  const first = waits === null ? "" : `${waits}. `;
  const more = waits === null ? "" : " else";
  const goalsUnread = goals?.atLeast === true ? "Whether a goal waits for a decision could not all be read. " : "";
  if (need.clear && first === "" && goalsUnread === "") return html`All clear. ${capFirst(running)}, nothing needs you${waitingTail(s, view)}.`;
  // What was read, counted; a read that failed adds nothing here (its list is empty) and is said after.
  // A To do is no question a person answers (issue #1470), so it is counted by its own name.
  const todos = need.questions.filter((p) => isTodo(p.question)).length;
  const asked = need.questions.length - todos + need.questionsMore;
  const parts = [...(asked > 0 ? [plural(asked, "question")] : []), ...(todos > 0 ? [plural(todos, "To do")] : []), ...(need.roadmaps.length > 0 ? [`${plural(need.roadmaps.length, "roadmap")} to decide`] : []), ...(need.workflows.length > 0 ? [`${plural(need.workflows.length, "workflow")} to decide`] : []), ...(need.merges > 0 ? [`${plural(need.merges, "merge")} to decide`] : []), ...(need.fix > 0 ? [`${count(need.fix)} to fix`] : [])];
  // With no worker online the line leads with it: nothing in line runs until one starts, which needs the person first.
  const own = `${need.noWorker ? `${NO_WORKER_TEXT} ` : ""}${parts.length > 0 ? `${waits === null ? "Needs" : "Also needs"} you: ${andList(parts)}. ` : ""}`;
  const lead = `${need.noWorker ? own.replace(NO_WORKER_TEXT, `${NO_WORKER_TEXT} ${first}`.trimEnd()) : `${first}${own}`}${goalsUnread}`;
  if (!need.read) {
    // A registry read in part (issue #1062) is said so, never among the reads that could not be read.
    const part = registryReadInPart(s) && need.unread.includes("registry");
    const nouns = unreadNouns(need, part ? ["registry"] : []);
    const older = need.unread.includes("requests") ? `${OLDER_MACHINE_TEXT} ` : "";
    if (nouns.length === 0 && !part) return html`${lead}${older}${capFirst(running)}.`;
    const said = [...(nouns.length > 0 ? [`${capFirst(andList(nouns))} could not be read`] : []), ...(part ? [`${nouns.length > 0 ? "the" : "The"} machine registry was read in part`] : [])].join(" and ");
    return html`${lead}${said}, so ${parts.length > 0 ? "more may need you" : "what needs you is not known"}. ${older}${capFirst(running)}.`;
  }
  return own !== "" ? html`${lead}${capFirst(running)}.` : html`${lead}Nothing${more} needs you. ${capFirst(running)}${need.clear ? waitingTail(s, view) : ""}.`;
}

// ---- Needs you -------------------------------------------------------------------------------------------------------------

/** The most items Needs you lists before it counts the rest (issue #1356, the WorkNeedsYou card's five). */
export const NEEDS_ROWS_MAX = NEEDS_YOU_HOME_MAX;

/**
 * The day's failures and refusals, Needs you's foot line (`refusalsIn`'s rule: cancels are not refusals), from
 * `needsOf`'s `day`: a day that could not be read is said; a floor with nothing in it is said, since it is why the card
 * is not All clear; a day with neither is no line.
 */
function dayLine(day, view) {
  if (!day.read) return html`<p class="wf-sys__l">${UNREAD.day}</p>`;
  if (day.failed === 0 && day.refused === 0) return day.floor ? html`<p class="wf-sys__l">${DAY_FLOOR_TEXT}</p>` : null;
  const floor = day.floor ? "at least " : "";
  const parts = [];
  if (day.failed > 0) parts.push(html`<a href="${hrefTo(view, "runs", { outcome: "failed" })}">${floor}${count(day.failed)} failed</a>`);
  if (day.refused > 0) parts.push(html`<a href="${hrefTo(view, "runs", { outcome: "refused" })}">${floor}${count(day.refused)} refused</a>`);
  return html`<p class="wf-sys__l">Last 24 hours: ${parts.length === 2 ? html`${parts[0]} and ${parts[1]}` : parts[0]}${day.refused > 0 ? ", not counting runs an operator cancelled" : ""}.</p>`;
}

/** Issue #917: how many open questions the console's read did not reach (`parkedQuestionsMore`), 0 for none or unknown. */
export function questionsNotShown(s) {
  const n = s?.parkedQuestionsMore;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * The sentence for them: the console reads the newest OPEN_QUESTIONS_MAX open questions skills asked and the newest
 * OPEN_RESIDENT_QUESTIONS_MAX residents asked (issue #1166), and says what it left out. A resident's question is not
 * withdrawn here (it goes when the resident takes it off its page), so the sentence offers withdrawing a skill's only.
 */
export function questionsNotShownText(n) {
  return `${count(n)} more open ${n === 1 ? "question is" : "questions are"} not shown: the console reads the newest ${count(OPEN_QUESTIONS_MAX)} open questions skills asked and the newest ${count(OPEN_RESIDENT_QUESTIONS_MAX)} residents asked. Answer some, or withdraw a skill's, and the rest appear; a resident's question goes when the resident takes it off its page.`;
}

/**
 * Issue #1356: the Needs you items (the WorkNeedsYou card, `needs-you.mjs`) of what `needsOf` found, each with its facts
 * as this console knows them. A request's words (its question or summary, suggestion, blocks and More from pi) are an
 * operator's, from the load's `requestTexts` read (REQ-CONSOLE-SECURITY (l)): never built for another role. Its controls
 * are the ones its open task draws, where the load checked they can be used here; else a link to where it is answered.
 */
/**
 * A project's colour on the cards (`wf-ptag--1` to `--4`, issue #1356): its place in the projects file, the first four
 * alone, as the bundle's own rule says ("after the faint default"): two projects in one colour would read as one. Null for
 * a fifth and for a project the file does not name, which keep the plain tag.
 */
export function projectSlot(project, s) {
  const list = Array.isArray(s?.projects?.projects) ? s.projects.projects.map((p) => p?.id) : [];
  const at = list.indexOf(project);
  return at < 0 || at > 3 ? null : at + 1;
}

/** The side panel's anchor on the board: on a phone it stands under the lanes, so a link that opens a task beside it leads there. */
export const TASK_OPEN_ANCHOR = "task-open";

/**
 * Where a request is read whole and answered (issue #1357): the own page of the task it is on, or, for a run that is on
 * none, that run's page. The task is the card the lanes read put it on (a pull request joined to its issue is its issue's
 * card), else the item its run names, which the page finds the request by. `over` is put over that page's query (`draft`).
 */
export function askHref(view, p, over = {}) {
  const item = askItemOf(view, p);
  return (item === null ? null : hrefTo(view, "task", { item, ...over })) ?? runHref(view, p?.jobId);
}

/** The task a request is on: the card that names its run, or (issue #1470) that waits in line for its day; else the item its run names. */
export function askItemOf(view, p) {
  const cards = view?.data?.snapshot?.work?.cards;
  const on = (lane, names) => (Array.isArray(cards?.[lane]) ? cards[lane] : []).find((c) => typeof p?.jobId === "string" && names(c));
  const card = on("you", (c) => Array.isArray(c?.asks) && c.asks.includes(p.jobId)) ?? on("line", (c) => Array.isArray(c?.holds) && c.holds.some((h) => h.jobId === p.jobId)) ?? null;
  return card?.item ?? workItemOfRun(p);
}

/** What an approval asks for, in pi-dispatch's words: the raise with both limits where the planner's check knows them, else its gate. */
function approvalTitle(p, check) {
  const { raiseMicros = null, limitMicros = null } = check?.ok === true ? check : {};
  if (p.approval?.action === "budget-raise" && Number.isSafeInteger(raiseMicros)) return `Raise the limit${Number.isSafeInteger(limitMicros) ? ` from ${usd2(limitMicros)}` : ""} to ${usd2(raiseMicros)} for one run`;
  return html`Approval for <span class="code">${p.approval?.action ?? "an action"}</span>`;
}

/** A roadmap reference as its project's cards write it, the owner left out where every member has it (`shortRefOf`). */
function roadmapRef(view, project, ref) {
  const projects = view?.data?.snapshot?.projects?.projects;
  const members = ((Array.isArray(projects) ? projects : []).find((p) => p?.id === project)?.members ?? []).map((m) => (typeof m === "string" ? m : m?.label));
  return shortRefOf(ref, members);
}

const LANE_WORDS = Object.freeze({ now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" });

/** What a waiting roadmap asks first, as a phrase ("move api#170 into Now"), from an operator's read of it; null without one. */
function roadmapAsk(view, project, first) {
  if (first === null || first === undefined) return null;
  if (Number.isSafeInteger(first.changes)) return `apply a proposal of ${plural(first.changes, "change")}`;
  if (typeof first.ref !== "string") return null;
  const to = LANE_WORDS[first.to] ?? null;
  return to === null ? null : `move ${roadmapRef(view, project, first.ref)} ${first.to === "now" || LANE_WORDS[first.from] === undefined ? "" : `from ${LANE_WORDS[first.from]} `}${first.to === "now" ? "into" : "to"} ${to}`;
}

/** The kinds of thing a roadmap waits with, for every role: "a proposal to apply, 2 requests". */
const roadmapParts = (r) => [r.proposal === true ? "a proposal to apply" : null, r.requests > 0 ? plural(r.requests, "request") : null, r.goals === true ? "new goals proposed" : null].filter((x) => x !== null);

export function needsItemsOf(need, view, projects) {
  const operator = view?.role === "operator";
  const act = canAct(view);
  // A request's choices, their labels and effects and pi's suggestion among them are for an operator on a console that
  // takes changes alone (REQ-CONSOLE-SECURITY (l), AMENDED 2026-12-06): a read-only console draws the ask without them.
  const full = operator && act;
  const read = operator ? view.data?.requestTexts ?? null : null;
  const texts = read?.texts ?? null;
  const textOf = (id) => (texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id] : null);
  const own = (map, key) => (map !== null && typeof map === "object" && typeof key === "string" && Object.hasOwn(map, key) ? map[key] : null);
  const listed = (list) => (Array.isArray(list) ? list.filter((c) => typeof c?.key === "string") : []);
  const items = [];
  need.questions.forEach((p) => {
    const resident = typeof p?.resident === "string";
    // Issue #1495: the task an always-on automation's question asks on, as the board finds it (its card names the question):
    // its reference, project and title stand on the item as a run's request's do (the WorkHome card), and who asked under
    // its words. A question that names no item keeps its automation as its reference.
    const asksOn = resident ? cardOfQuestion(view.data?.snapshot, p.question?.id) : null;
    const project = projectId(p.project) ?? projects.get(p.jobId) ?? asksOn?.project ?? null;
    const approval = p?.reason === "awaiting-approval";
    const kind = resident ? "resident-question" : approval ? "approval" : "question";
    // Issue #1571: a change to a protected file is looked at and approved under its own lines, on its task alone.
    const guarded = approval && isProtectedChange(p);
    // Issue #1470: a To do is drawn as what it is, its words and steps, with where it is reported in place of an answer.
    const todo = isTodo(p?.question);
    const taskAt = resident ? null : askHref(view, p);
    const cue = typeof p?.question?.cueWords === "string" ? p.question.cueWords : "Awaiting input";
    // An always-on automation's question in its own words (issue #1166), an operator's, on a read-only console too (the ask
    // stays, its choices do not), where this page's load read them; since issue #1495 with its request fields beside them.
    const spoken = resident && operator ? own(view.data?.questionChoices?.words, p.question?.id) : null;
    const said = resident ? null : textOf(approval ? p.approval?.requestId : p.question?.id);
    const asked = resident ? spoken?.request : said?.request;
    const request = asked && typeof asked === "object" ? asked : null;
    // A question's choices and an approval's named ones, each from the read the load made for its kind, so a question's
    // choice keyed approve or decline is its own and never taken for an approval's Approve or Decline.
    const choices = approval ? listed(request?.choices).map((c) => ({ key: c.key, label: c.label })) : listed(own(view.data?.questionChoices?.choices, p.question?.id));
    const gate = approval || p.question?.options === "approve-decline";
    const decision = gate || p.question?.options === "choice";
    const fresh = !resident && p.question?.mode === "fresh";
    // Issue #1566: a set, asked and answered as one: its item says how many questions it holds and names them, and its form is on its task.
    const set = approval || todo || resident ? null : questionSetOf(request);
    const word = guarded ? CHANGE_WORDS.kind : todo ? "To do" : set !== null ? setWord(set) : !operator || approval ? null : decision || ["owner-decision", "decision"].includes(p.question?.cue) ? "Decision" : p.question?.options === "free-text" ? "Information needed" : null;
    const labelOf = (key, question) => {
      // Issue #1566: of a set a choice is named with its question's key.
      if (question !== undefined) return set?.find((q) => q.key === question)?.choices?.find((c) => c.key === key)?.label ?? key;
      if (gate && key === "approve") return "Approve";
      if (gate && key === "decline") return "Decline";
      const c = choices.find((x) => x.key === key);
      return typeof c?.label === "string" && c.label !== "" ? c.label : key;
    };
    const check = own(view.data?.parkedChecks, p.jobId);
    // Issue #1357: a request its trigger left behind takes no answer, so it suggests none and says nothing of its choices.
    const moved = endsOf(check) !== null;
    const rec = full && !moved && !todo && p.question?.options !== "free-text" ? request?.recommendation : null;
    // Issue #1240: what a council advises is the choice marked, over pi's own suggestion, which stays beside it in words. One in
    // shadow marks nothing: it records, and the choice is the person's. One a member flagged has no choice marked at all: its text
    // tries to steer whoever reads it, and what pi suggests is of that text. The suggestion still stands in words.
    const advised = full && !moved && p.council?.outcomes?.includes("advised") && typeof p.council.would === "string" ? p.council.would : null;
    const flagged = p.council?.outcomes?.includes("flagged") === true;
    const marked = flagged ? null : advised ?? (typeof rec?.choice === "string" ? rec.choice : null);
    const suggest = rec && typeof rec.choice === "string" ? html`<b>${labelOf(rec.choice)}</b>, ${rec.sure}: ${rec.why}` : null;
    // The lane card's short forms (issue #1357): the choice and how sure, and the references alone.
    const suggestShort = rec && typeof rec.choice === "string" ? html`<b>${labelOf(rec.choice)}</b>, ${rec.sure}` : null;
    const blocksShort = Array.isArray(request?.blocks) && request.blocks.length > 0 ? request.blocks.map((b) => b.ref).join(", ") : null;
    const blocks = Array.isArray(request?.blocks) && request.blocks.length > 0 ? html`${request.blocks.map((b, k) => html`${k > 0 ? "; " : null}<span class="code">${b.ref}</span>: ${b.why}`)}` : null;
    const effects = !full || moved ? [] : approval ? (Array.isArray(request?.choices) ? request.choices.filter((c) => typeof c?.effect === "string" && c.effect !== "").map((c) => ({ label: labelOf(c.key), effect: c.effect })) : []) : request?.effects && typeof request.effects === "object" ? Object.entries(request.effects).map(([key, effect]) => ({ label: labelOf(key), effect })) : [];
    // Issue #1405: its details with their images, each from the files the run that asked kept, as this load read them.
    const details = requestDetailsOf(request, { run: p.jobId, kept: own(view.data?.requestImages, p.jobId) });
    // Issue #1470: what pi does once a To do is reported is its own field, in the fold of every choice's on a row. Issue #1462: an
    // always-on automation's To do's are read with its words (`questionChoices`), a job's with its run's (`requestTexts`).
    const todoWords = todo ? (resident ? spoken?.todo : said?.todo) ?? null : null;
    if (full && todoWords?.effects) effects.push(...[["done", TODO_WORDS.done], ["cannot", TODO_WORDS.cannot]].filter(([key]) => typeof todoWords.effects[key] === "string").map(([key, label]) => ({ label, effect: todoWords.effects[key] })));
    const more = request || effects.length > 0 ? { run: p.jobId, held: heldUnnamedOf(request), summary: approval ? null : request?.summary ?? null, details, links: request?.links, effects, change: rec?.change ?? null } : null;
    // Issue #1461: a question since it opened under its key, however often it was asked again since; the run named is the one
    // that asked it last, so where that was later its own time is said beside it (`askedAgainAt`).
    const at = waitingSinceOf(p);
    const again = askedAgainAt(p);
    // Who asked, as pi-dispatch knows it: the run that asked, or the always-on automation's own page.
    const checked = operator ? [["Asked", resident ? html`${at === null ? "" : html`${clockHtml(at, view.now)} `}on its page` : html`${at === null ? null : html`${clockHtml(at, view.now)}${again === null ? "" : html`, again ${clockHtml(again, view.now)}`} `}by <span class="code">${p.jobId}</span>`], ...(heldImagesText(request) === null ? [] : [["Held back", heldImagesText(request)]])] : null;
    // Its controls: one row of answers where the load's check says this console can take the answer (the open task's
    // own preview and Confirm), else Answer where it is answered; nothing on a console that takes no change.
    // Issue #1571: one whose answer an approval on its task goes before is no answer to give here yet: it says what comes first.
    const first = comesFirst(p, view);
    const answerable = first === null && full && !guarded && !resident && !fresh && check?.ok === true && (approval || (p.question?.options === "choice" && p.question.state === "open" && choices.length > 0));
    let answer = null;
    let acts = null;
    let after = null;
    let answerHref = null;
    let residentAnswer = null;
    if (answerable) {
      const raise = approval && p.approval?.action === "budget-raise" && Number.isSafeInteger(check.raiseMicros) ? usd2(check.raiseMicros) : null;
      answer = { jobId: p.jobId, choices, approve: approval, raise, suggested: marked };
      after = approval ? html`Each opens a preview first. A reason for declining, or a question back, goes on ${taskAt === null ? "its run" : html`<a href="${taskAt}">its task</a>`}.` : html`Each opens a preview first. pi goes on in <span class="code">${p.jobId}</span> where it stopped.`;
    } else if (act && operator && moved) {
      // Issue #1357: nothing can decide it any more, so a person ends it, here as on its task.
      acts = approvalEndForm(endsOf(check));
      after = endWords(check).short;
    } else if (guarded && act && operator) {
      if (taskAt !== null) acts = html`${ui.btn({ href: taskAt, kind: ["sm", "primary"], icon: "eye", label: CHANGE_WORDS.see })}${ui.actForm({ action: "parked-answer", hidden: [["jobId", p.jobId], ["decision", "decline"]], label: "Decline", kind: ["sm", "ghost"] })}`;
      after = CHANGE_WORDS.before;
    } else if (act && operator) {
      // Issue #1357: its task has the whole request and every way to answer it; an always-on automation's question is
      // answered on its page. Where the planner's check could not be read, the item says so.
      const hasId = typeof p?.question?.id === "string" && /^[a-f0-9]{64}$/.test(p.question.id);
      if (!todo) answerHref = resident ? (hasId ? residentQuestionHref(p.resident, p.question.id) : hrefTo(view, "resident", { name: p.resident }, "fleet")) : taskAt;
      if (!todo) acts = answerHref === null ? null : first !== null ? ui.btn({ href: answerHref, kind: ["sm", "ghost"], icon: "chev-r", label: "Open its task" }) : ui.btn({ href: answerHref, kind: ["sm"], icon: "comment", label: "Answer" });
      if (check?.unreachable === true && !todo) after = NEED_CHECK_UNREAD;
      if (first !== null) { after = answerFirstText(first, { report: todo }); answerHref = null; }
      if (resident && answerHref !== null) after = "Answer opens a preview on its page.";
      // Issue #1495: its choices, or Approve and Decline, as buttons each opening the preview its page opens, as a run's
      // request's are; words are written on its page, which Answer still opens.
      const q = p.question ?? {};
      if (resident && !todo && q.state === "open" && hasId && Number.isSafeInteger(q.generation) && (q.options === "approve-decline" || (q.options === "choice" && choices.length > 0))) {
        residentAnswer = { questionId: q.id, generation: q.generation, options: q.options, choices, suggested: marked };
        after = "Each opens a preview first.";
      }
    }
    // An always-on automation's question in its own words (issue #1166), an operator's, on a read-only console too (the ask
    // stays, its choices do not), where this page's load read them: the board's (#1357), Needs you's for its rows, and since
    // #1462 Home's for the rows it draws (`homeResidentIds`), so five questions from one automation no longer read alike.
    const words = typeof spoken?.text === "string" && spoken.text !== "" ? residentWordsOf(spoken.text).text : null;
    // Issue #1470: what a To do is drawn from in every size (`todo-part.mjs`): its words, whether this console takes its ticks and its
    // report, and its form's address with a choice picked. Its task's title stands over it where this page read that: its cue says what
    // its kind beside it says already.
    // Issue #1462: an always-on automation's is reported on its own page, with the question named, as its words are answered there.
    const todoAt = resident ? (over) => hrefTo(view, "resident", { name: p.resident, question: p.question?.id, ...over }) : (over) => askHref(view, p, over);
    const todoOf = !todo || !operator ? null : { question: p.question, words: todoWords, resident: resident ? p.resident : null, ...(p.kind === "local" && { folder: true }), act: act && first === null && p.question.state === "open" && /^[a-f0-9]{64}$/.test(p.question.id ?? "") && Number.isSafeInteger(p.question.generation), href: (what) => todoPlace(todoAt, p.question.id, what) };
    const todoTitle = todo && operator ? own(view.data?.workTitles?.titles ?? null, askItemOf(view, p)) : null;
    // Issue #1240: what the project's council made of it, in the request's own labels where this page may show them.
    const council = p.council ?? null;
    // A forge item's reference as the card writes it (the repository and number, api#131), the whole target in its title.
    const target = typeof p?.target === "string" && p.target !== "" ? p.target : null;
    // A work lane joins the issue and its pull request. Only use the request's actual target when
    // this card independently names it. In particular a resident's own prose never selects a link.
    const task = resident ? asksOn?.item : askItemOf(view, p);
    const on = resident ? spoken?.item : workItemOfRun(p);
    const card = resident ? asksOn : task && task !== on ? cardOf(view.data?.snapshot, task) : null;
    const linked = operator && card && typeof on === "string" && on !== task && cardItems(card).includes(on);
    const where = linked ? { ref: shortRef(on), refTitle: wholeRef(on), linkedRef: shortRef(task), linkedHref: hrefTo(view, "task", { item: task }), forge: on.split(":")[0], target: wholeRef(on) } : null;
    // The preview has the planner's exact posting policy. For approvals it depends on the
    // original event, which the parked row does not carry. Never infer that policy from a PR number.
    const forge = FORGE_LABELS[p.kind];
    const result = !full || moved || first !== null || typeof p.answering === "string" ? null
      : resident ? `Your ${todo ? "report" : decision ? "decision" : "answer"} goes to ${p.resident}. No run starts.`
      : guarded ? null
      : approval ? "Your decision is recorded and starts another run. Check the preview for where it is shared."
      : todo ? `Reporting starts another run.${forge ? ` Only your name and the outcome appear on ${forge}.` : ""}`
      : fresh ? `${waitsPaused(p, view) ? "Your answer goes to the run that waits for it." : "Your answer starts a new run."}${forge ? ` It is posted on ${forge} with your name.` : ""}`
      : p.question?.mode === "resume" && check?.ok === true ? `Your answer resumes this run.${forge ? ` It is posted on ${forge} with your name.` : ""}` : null;
    items.push({
      kind, ...(word ? { word } : {}), result, project, prio: requestPriority(p, view.now), at, request: p, onHold: todoHeld(p.question, view.now) !== null, ...(first !== null ? { waitsTurn: true } : {}), limits: check?.ok === true ? check : null,
      // Issue #1357: what its own page draws the answer from (`panels/request.mjs`), an operator's who may answer alone.
      asked: full ? { text: said, choices, labelOf, suggested: marked, advised: advised !== null, why: rec?.why ?? null, change: typeof rec?.change === "string" ? rec.change : null } : { text: null, choices: [], labelOf: null, suggested: null, why: null, change: null },
      jobId: typeof p.jobId === "string" ? p.jobId : null,
      ref: resident ? (asksOn !== null ? shortRef(asksOn.item) : p.resident) : target === null ? String(p.jobId ?? "-") : p.kind === "local" ? shortRef(target) : target.replace(/^[^/#]+\/(?=[^/#]+#)/, ""),
      refTitle: resident ? (asksOn !== null ? asksOn.item.replace(/^[a-z]+:/, "") : null) : p.kind === "local" ? null : target,
      // Its reference leads to its task (issue #1357), whose head opens it on its forge; with no task, to the forge itself.
      refHref: resident ? (asksOn !== null ? hrefTo(view, "task", { item: asksOn.item }) : hrefTo(view, "resident", { name: p.resident }, "fleet")) : target === null ? null : workItemOfRun(p) === null ? forgeLinkOf(p, view?.env ?? {}) : askHref(view, p),
      refOut: !resident && workItemOfRun(p) === null,
      ...where,
      title: guarded ? (full && said?.change ? html`${CHANGE_WORDS.title}: ${changeCounts(said.change).says}` : CHANGE_WORDS.title) : todo ? todoTitle : approval ? approvalTitle(p, check) : resident ? (operator && asksOn !== null ? own(view.data?.workTitles?.titles ?? null, asksOn.item) : null) ?? `${p.resident} resident asks` : cue,
      // An always-on automation's question is read on its page alone: its cue's words say it, pi-dispatch's own.
      lead: words ?? (resident ? `${cue}.` : approval ? said?.summary ?? null : set !== null ? (full ? setLead(set) : setAskText(set)) : said?.text ?? null), quote: !resident || words !== null,
      // Issue #1495: and whole, which its task's page draws (`needItemHtml`'s full size, within the panel's share: `wholeWithin`),
      // with whether the card's words are cut and where they are read whole; a card keeps the cut words.
      ...(words !== null ? { leadWhole: spoken.text, leadCut: residentWordsOf(spoken.text).cut, ...(/^[a-f0-9]{64}$/.test(p.question?.id ?? "") ? { wholeHref: residentQuestionHref(p.resident, p.question.id) } : {}) } : {}),
      by: resident ? (words === null ? null : `${p.resident} asked on its page`) : typeof p.jobId === "string" ? html`${askerWord(p)} asked in <span class="code">${p.jobId}</span>` : null,
      // An always-on automation's words are the choices' read, where the page makes it, and no run's request.
      unread: resident ? (operator && words === null && view.data?.questionChoices?.unreachable === true ? "Its words could not be read just now." : null) : operator && !(approval ? said?.summary : said?.text) && (read?.unreachable === true || (Array.isArray(read?.partial) && read.partial.includes(approval ? "approvals" : "questions"))) ? "Its words could not be read just now." : null,
      moved, named: full && approval && !moved ? choices.length : 0, why: councilWhy(council, { labelOf, now: view.now, choices: full }) ?? (guarded ? CHANGE_WORDS.why : null) ?? NEED_WHY[todo ? "question-todo" : p.request?.questions > 0 ? "question-set" : fresh ? "question-fresh" : kind], council, withCouncil: councilHas(council, view.now), flagged, advice: advised === null ? null : councilAdvice(council, labelOf), said: todo ? todoViewerText(p.question, view.now) : councilViewerText(council, view.now), ...(typeof request?.changed === "string" ? { changed: request.changed } : {}), ...(todoOf === null ? {} : { todoOf, stands: todoListText(p.question, view.now) }), ...(guarded && full && !moved ? { todo: CHANGE_WORDS.todo } : {}), suggest, suggestLead: rec && typeof rec.choice === "string" ? html`<b>${labelOf(rec.choice)}</b>, ${rec.sure}: ` : null, suggestShort, unsuggested: full && !moved && !todo && !guarded && (gate || (decision && choices.length > 0)) && request !== null && !rec && !advised, blocks, blocksShort, blockRefs: blocksShort === null ? null : request.blocks.map((b) => b.ref), more, checked, answer, residentAnswer, acts: residentAnswer !== null ? null : acts, after, answerHref,
      pageHref: resident ? hrefTo(view, "resident", { name: p.resident }, "fleet") : null,
      // Issue #1495: who asked, by name, for a place whose subject is the task already (its page, the board's open task),
      // which names the automation as the reference again (`onItsTask`).
      ...(resident ? { asker: p.resident } : {}),
      readOnly: operator && !act,
    });
  });
  for (const j of need.failedRows) {
    const id = typeof j?.jobId === "string" ? j.jobId : null;
    if (id === null) continue;
    const retry = act && RUN_ID_RE.test(id) && typeof j.queue === "string";
    const href = j.hasRecord === false ? failedJobsHref(view) : runHref(view, id);
    const open = j.hasRecord === false ? "Open Fleet" : "Open the run";
    const acts = html`${retry ? ui.actForm({ action: "retry-failed", hidden: [["jobId", id], ["queue", j.queue]], label: "Retry", kind: ["sm"], icon: "rerun" }) : null}${href === null ? null : ui.btn({ href, kind: retry ? ["sm", "ghost"] : ["sm"], icon: "chev-r", label: open })}`;
    const attempts = Number.isSafeInteger(j.attemptsMade) && j.attemptsMade > 0 ? `, after ${plural(j.attemptsMade, "attempt")}` : "";
    // A scheduler's run is named by its trigger and its run time, the raw id in its title (`jobIdHtml`'s words, as text).
    const run = ui.schedulerRunOf(id);
    const named = run !== null && run.at !== null ? `${run.scheduler}, ${utcText(run.at)} run` : null;
    items.push({ kind: "failed", say: `Failed: it stopped${attempts.replace(/^,/, "")}`, rowHref: href, act: retry ? ui.actForm({ action: "retry-failed", hidden: [["jobId", id], ["queue", j.queue]], label: "Retry", kind: ["sm"], icon: "rerun" }) : href === null ? null : ui.btn({ href, kind: ["sm"], icon: "chev-r", label: open }), jobId: id, project: projects.get(id) ?? null, at: Number.isFinite(j.endedAt) && j.endedAt > 0 ? j.endedAt : null, ref: named ?? id, refTitle: named === null ? null : id, title: typeof j.target === "string" ? (localShort(j.target) ?? j.target) : "A failed job", lead: `Failed: ${id} stopped${attempts}.`, why: NEED_WHY.failed, todo: html`<b>Retry</b> it, or remove it from its queue on Fleet`, acts, after: retry ? "Retry opens a preview first, which says what it holds until it settles." : null });
  }
  for (const h of need.failingHosts) {
    // What its doctor found first, in the doctor's own words, and its fix where the check gives one.
    const [first] = doctorProblems(h);
    const lead = typeof first?.label === "string" && first.label !== "" ? `${first.label}${h.counts.fail > 1 ? `, and ${count(h.counts.fail - 1)} more failing` : ""}.` : null;
    const checkedAt = Number.isSafeInteger(h.at) && h.at >= 0 ? h.at : null;
    const hostAt = hrefTo(view, "host", { name: h.name }, "fleet");
    items.push({ kind: "doctor", say: lead === null ? "Its doctor fails" : `Its doctor fails: ${lead.replace(/\.$/, "")}`, rowHref: hostAt, ref: h.name, at: checkedAt, title: `${h.name}'s doctor fails`, lead, why: NEED_WHY.doctor, todo: typeof first?.fix === "string" && first.fix !== "" ? first.fix : "its doctor says what to fix", acts: ui.btn({ href: hostAt, kind: ["sm"], icon: "chev-r", label: "Open the machine" }) });
  }
  for (const h of need.blocksUnread ?? []) {
    const hostAt = hrefTo(view, "host", { name: h.name }, "fleet");
    items.push({ kind: "doctor", say: BLOCKS_UNREAD_TEXT, rowHref: hostAt, ref: h.name, at: null, title: `${BLOCKS_UNREAD_TEXT} on ${h.name}`, lead: "Its jobs run as if no host were blocked for everyone, but the ones whose project or automation has a list of its own, which are refused.", why: "a host everyone's block list names may be open there until the file can be read", todo: html`run <code>pi-dispatch doctor</code> there, which says why it cannot be read`, acts: ui.btn({ href: hostAt, kind: ["sm"], icon: "chev-r", label: "Open the machine" }) });
  }
  // Issue #1298: a wait only a person can clear, one item per subscription or trigger, linked to where it is changed.
  for (const w of need.waits) {
    const jobs = `${count(w.count)} ${w.count === 1 ? "job waits" : "jobs wait"}`;
    const row = { holds: plural(w.count, "job"), ...(Number.isSafeInteger(w.since) ? { at: w.since } : {}) };
    if (w.kind === "wait-unclear") {
      const page = w.trigger === null ? null : hrefTo(view, "trigger", { index: w.trigger });
      const name = w.trigger === null ? "A wait check" : triggerNameAt(view, w.trigger, `Trigger #${w.trigger + 1}`);
      // `trigger`, its row in the triggers file, so the Automations list counts it on that rule (#1462).
      items.push({ ...row, kind: "wait-unclear", trigger: w.trigger, say: `answers its wait check unreadably, ${count(w.streak)} times in a row`, rowHref: page, ref: name, title: `${name} answers its wait check unreadably; ${jobs}`, why: NEED_WHY["wait-unclear"], todo: "fix its wait check, or what it reads", acts: ui.btn({ href: page ?? `${hrefTo(view, "system")}#wl-check`, kind: ["sm"], icon: "chev-r", label: page === null ? "See it in line" : "Open the trigger" }), after: page === null ? null : "Its wait check is changed on the trigger's page." });
      continue;
    }
    const page = hrefTo(view, "connections");
    // An agent reads the kind; a person the connection's id, as Connections names it.
    // Issue #1605: an operator the name a person gave it, and its machine where another machine keeps a login of that id.
    const login = typeof w.id !== "string" ? null : loginAt(view, w.id, w.host);
    const name = login ?? "A subscription";
    const ends = Number.isSafeInteger(w.endsAt) ? html`If nobody does that, ${w.count === 1 ? "its job" : "the first of its jobs"} ends at ${exactTimeHtml(w.endsAt)}.` : null;
    const by = Number.isSafeInteger(w.endsAt) ? ` by ${dayText(w.endsAt, view.now)}, or ${w.count === 1 ? "its job ends" : "its first job ends"}` : "";
    if (w.kind === "included-credit") {
      // Issue #1606: a run that started on its plan's credit is held to it, and what closed that credit is a person's to put right.
      items.push({ ...row, kind: "included-credit", say: `Its included credit needs a person${by}`, rowHref: page === null ? null : `${page}#p-wpc-each`, ref: name, title: `${login === null ? "A subscription's" : `${login}'s`} included credit needs a person; ${jobs}`, why: NEED_WHY["included-credit"], todo: "put its credit right on Connections: its key, or what was spent", after: ends, acts: page === null ? null : ui.btn({ href: `${page}#p-wpc-each`, kind: ["sm"], icon: "chev-r", label: "Open Connections" }) });
      continue;
    }
    const words = w.kind === "subscription-used" ? `used up six hours or more, no reset known; ${jobs}` : `needs signing in again; ${jobs}`;
    items.push({ ...row, kind: w.kind === "subscription-used" ? "subscription-used" : "subscription-sign-in", say: w.kind === "subscription-used" ? "No reset known, and its retest has passed" : `Needs signing in again${by}`, rowHref: page === null ? null : `${page}#p-wce-subs`, ref: name, title: `${name} ${words}`, why: NEED_WHY[w.kind === "subscription-used" ? "subscription-used" : "subscription-sign-in"], todo: w.kind === "subscription-used" ? "run its jobs on another connection, or wait for it to reset" : "sign in again on Connections", after: w.kind === "subscription-used" ? null : ends === null ? "Signing in happens on Connections." : html`Signing in happens on Connections. ${ends}`, acts: page === null ? null : ui.btn({ href: `${page}#p-wce-subs`, kind: ["sm"], icon: "chev-r", label: "Open Connections" }) });
  }
  // Issue #1136: a resident that needs a person. Over a crash loop's or an exit 2's stored pause its fix is Resume, the
  // residents page's own action, whose preview says what it starts and refuses while the kill switch holds it (#1356:
  // the card's "a problem's action is its fix"), with its page beside it; else its page.
  for (const r of need.residents) {
    const resume = act && r.resume;
    const [, words] = RESIDENT_NEED_ROWS[r.need];
    const page = hrefTo(view, "resident", { name: r.name }, "fleet");
    items.push({ kind: "resident", say: RESIDENT_NEED_SAYS[r.need](r), rowHref: page, act: resume ? ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: "Resume", kind: ["sm"], icon: "play" }) : ui.btn({ href: page, kind: ["sm"], icon: "chev-r", label: "Open its page" }), ...(Number.isSafeInteger(r.at) ? { at: r.at } : {}), ref: r.name, refHref: page, title: `${r.name} ${words(r, r.fleetChat ? "Assistant" : "resident")}`, why: NEED_WHY.resident, todo: resume ? html`<b>Resume</b> it once the cause is fixed` : "its page says what to change", acts: html`${resume ? ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: "Resume", kind: ["sm"], icon: "play" }) : null}${ui.btn({ href: page, kind: resume ? ["sm", "ghost"] : ["sm"], icon: "chev-r", label: "Open its page" })}`, after: resume ? "Resume opens a preview first." : null });
  }
  // Issue #1580: one fault behind several stopped runs is one request, whatever waits for it.
  for (const fault of need.faults ?? []) items.push(faultNeedItem(view, fault));
  // Issue #1359 (#1462): a workflow that stopped for a person, the one record its page draws too (`workflowStoppedItem`).
  for (const r of need.workflows ?? []) items.push(workflowStoppedItem(view, r));
  // Issue #1357: a roadmap that waits for a person (#1254): the move it asks for or the proposal to apply, with the flow's own
  // reason for an operator, whose page alone reads them (`roadmapWaiting`'s `first`); every role reads how much waits.
  const asked = operator && Array.isArray(view.data?.roadmapWaiting?.rows) ? new Map(view.data.roadmapWaiting.rows.map((r) => [r?.project, r?.first ?? null])) : new Map();
  for (const r of need.roadmaps) {
    const first = asked.get(r.project) ?? null;
    const ask = roadmapAsk(view, r.project, first);
    const parts = roadmapParts(r);
    const more = (r.requests ?? 0) + (r.proposal === true ? 1 : 0) + (r.goals === true ? 1 : 0) - 1;
    const page = `${hrefOf("project-roadmap", { id: r.project })}#p-wrm-waiting`;
    const at = typeof r.at === "string" && Number.isFinite(Date.parse(r.at)) ? Date.parse(r.at) : null;
    // Issue #1242: where a member of the project's council flagged one of its requests, the flow's reason is what may have been
    // flagged, so it is said nowhere here and nothing is recommended by it: the council's own page quotes it as what it judged.
    const flagged = Number.isSafeInteger(r.flagged) && r.flagged > 0;
    const why = !flagged && ask !== null && typeof first.why === "string" ? first.why.replace(/\.$/, "") : null;
    const flaggedWhy = `a member of ${r.project}'s council flagged ${more === 0 ? "it" : r.flagged === 1 ? "one of these changes" : `${count(r.flagged)} of these changes`}: ${r.flagged === 1 ? "its" : "their"} text tries to steer whoever reads it`;
    const acts = ui.btn({ href: page, kind: ["sm"], icon: act ? "flag" : "chev-r", label: act ? "Decide" : "Open its roadmap" });
    items.push({
      kind: "roadmap", flagged, project: r.project, at, ref: `${r.project}'s roadmap`, refHref: page, rowHref: page,
      title: `${more > 0 ? `${count(more + 1)} changes wait` : `One ${first?.ref ? "move" : "change"} waits`} for ${operator ? "you" : "a person"}`,
      lead: ask !== null ? `${r.project}'s roadmap asks to ${ask}${more > 0 ? `, and ${plural(more, "more change")}` : ""}.` : `${r.project}'s roadmap waits with ${andList(parts)}.`,
      say: ask !== null ? `${capFirst(ask)}${why === null ? "" : `: ${why}`}` : `It waits with ${andList(parts)}`, saysMore: ask !== null && more > 0 ? `and ${plural(more, "more change")} on this roadmap` : null,
      why: !flagged ? NEED_WHY.roadmap : operator ? flaggedWhy : FLAGGED_VIEWER_TEXT.replace(/\.$/, ""), todo: act ? html`<b>Decide</b> on its roadmap: do it, or keep things as they are${why === null ? null : `. ${why}, says the roadmap's flow`}` : "a person decides it on its roadmap",
      acts, after: act ? "Decide opens it on the roadmap. Moving an item starts no run." : null,
    });
  }
  // Issue #1309: the tasks nobody asked about, as their cards on the board say them. A failed job whose task the setup refused is one
  // thing, so it is one row: the job's, which has its Retry, saying why.
  for (const card of need.raised ?? []) items.push(raisedNeedItem(card, view));
  const refused = (Array.isArray(view?.data?.snapshot?.work?.cards?.you) ? view.data.snapshot.work.cards.you : []).filter((card) => raisedKindOf(card) === "setup");
  for (const it of items) if (it.kind === "failed" && it.jobId) { const card = refused.find((c) => c.last?.runId === it.jobId); if (card !== undefined) it.saysMore = raisedNeedItem(card, view).say; }
  // And what went wrong on the pull request of a task that asks, which waits behind the answer.
  for (const it of items) if (it.request && typeof it.request.target === "string") it.beside = meanwhileText(cardOf(view?.data?.snapshot, workItemOfRun(it.request)));
  // Issue #1356: each item's project as the card colours it, by its place in the projects file.
  return needsYouOrder(items).map((it) => (typeof it.project === "string" ? { ...it, slot: projectSlot(it.project, view?.data?.snapshot) } : it));
}

/** The Needs you kinds that are the machinery's problems (issue #1356); a request or a failed job is not one. */
const HEALTH_KINDS = Object.freeze(["fault", "doctor", "subscription-sign-in", "subscription-used", "included-credit", "wait-unclear", "resident"]);
/** The reads those problems stand on (`NEEDS_READS`). */
const HEALTH_READS = Object.freeze(["faults", "doctor", "registry", "residents", "subscriptions", "waiting"]);

/**
 * The machinery's problems, Needs you's own items of those kinds and that no worker is online, with the reads behind them that
 * were not made, `{ key, label }`. ONE LIST for Home's line of health and the System page (issue #1360), so the two never count
 * differently and neither judges a host's health a second time.
 */
export function healthOf(s, view, need = needsOf(s, { now: view.now }), listed = needsItemsOf(need, view, projectsByJob(s))) {
  const worker = need.noWorker ? [{ kind: "worker", title: NO_WORKER_TEXT.replace(/\.$/, ""), short: "no worker is online", acts: ui.btn({ href: hrefTo(view, "fleet"), kind: ["sm"], icon: "chev-r", label: "Open Fleet" }) }] : [];
  return {
    problems: [...worker, ...listed.filter((it) => HEALTH_KINDS.includes(it.kind) && String(it.title ?? "") !== "")],
    unread: NEEDS_READS.filter(([key]) => HEALTH_READS.includes(key) && need.unread.includes(key)).map(([key, label]) => ({ key, label })),
  };
}

/**
 * What Needs you says under its items (issue #1356, Home's `p-wh-needs`, the old card's notes kept): past five, what is
 * to fix on Fleet; the questions not shown; those being answered now; the failures a later run superseded; what was
 * not read, each said by name (never a 0); that no worker is online; an item whose project is not known; and the last
 * 24 hours' failed and refused runs, linked. `whole` (issue #1357) is Tasks' Needs you, which lists every item page by page
 * and names each question being answered itself, and leaves the day to Home: what is left is what the list cannot show.
 */
export const COUNCILS_UNREAD_TEXT = "Whether a council looked at these could not be read. The next refresh tries again.";
function homeSettledNote(view) {
  const rows = view.data?.homeSettled;
  if (rows === undefined) return null;
  const href = `${hrefTo(view, "parked") ?? "/parked"}#p-wrq-settled`;
  if (rows === null) return html`<p class="wf-sys__l">Whether a council settled a request by itself in the last 24 hours could not be read. The next refresh tries again.</p>`;
  if (rows.length === 0) return null;
  const refs = rows.slice(0, 3).map((r, i) => html`${i === 0 ? null : ", "}<b>${r.item === null ? "a run's request" : shortRef(r.item)}</b>`);
  return html`<p class="wf-sys__l"><a class="link" href="${href}">${rows.length === 1 ? "A council settled 1 request" : `Councils settled ${count(rows.length)} requests`}</a> in the last 24 hours, with nobody asked: ${refs}${rows.length > 3 ? ` and ${count(rows.length - 3)} more` : ""}.</p>`;
}

/**
 * What Needs you shows of its three (issue #1573, WorkHome and WorkRequests), for Home and for its own page: `{ on, listed, tabs }`, the
 * tab open, its own items in their order, and the tabs with their counts as links, so they work with no script and a live page keeps
 * the one open. The counts are `needsCountOf`'s own parts; where the questions were not read there is no number to say.
 */
export function needTabsOf(view, page, need, items) {
  const listedBy = Object.fromEntries(Object.keys(NEED_GROUPS).map((g) => [g, items.filter((it) => needGroupOf(it) === g)]));
  const kinds = needsCountOf(need)?.kinds ?? null;
  const on = needTab(kinds ?? Object.fromEntries(Object.entries(listedBy).map(([g, list]) => [g, list.length])), view?.query?.kind);
  // The rest of the page's address stands (Home's week and window); another tab starts at its first page.
  const { part: _part, kind: _kind, ...rest } = view?.query ?? {};
  const href = (g) => hrefTo(view, page, { ...rest, kind: g }) ?? `${page === "overview" ? "/" : "/parked"}?kind=${g}`;
  return { on, inTab: kinds === null ? listedBy[on].length : kinds[on], listed: listedBy[on], tabs: ui.seg(Object.entries(NEED_GROUPS).map(([g, label]) => ({ label, href: href(g), on: g === on, count: kinds?.[g] ?? null })), { label: "What you do" }) };
}

/**
 * The tasks whose review misses a test the pipeline can run and nothing else (issue #1573): no person's, so they are no need, and said
 * beside the count, so that none stands still without a word. One nothing goes back for by itself is said apart: its card has why.
 */
function testsNote(s) {
  const cards = s?.work?.cards;
  if (cards === null || typeof cards !== "object") return [];
  const waits = ["line", "work", "review", "merge"].flatMap((lane) => (Array.isArray(cards[lane]) ? cards[lane] : [])).filter(waitsForTest);
  const rows = Array.isArray(s.triggers?.triggers) ? s.triggers.triggers : [];
  const stays = waits.filter((card) => card.lane === "review" && rejectionStays(card.verdict, card.followUp, rows.find((t) => t?.index === card.last?.triggerIndex) ?? null) !== null).length;
  const goes = waits.length - stays;
  return [
    ...(goes > 0 ? [html`<b>${plural(goes, "task waits", "tasks wait")} for a test.</b> pi runs ${goes === 1 ? "it" : "those"} itself, so ${goes === 1 ? "it is" : "they are"} not in your count.`] : []),
    ...(stays > 0 ? [html`<b>${plural(stays, `${goes > 0 ? "more " : ""}task waits`, `${goes > 0 ? "more " : ""}tasks wait`)} for a test</b> that nothing sends back to pi by itself: ${stays === 1 ? "its card says why. It is" : "each card says why. They are"} not in your count.`] : []),
  ];
}

/** `items` are the tab's own (`on`, one of `NEED_GROUPS`), so what a note says is past the rows is past that tab's. */
export function needsNotes(s, view, need, items, shownCount, { whole = false, on = null } = {}) {
  const shown = items.slice(0, shownCount);
  const has = (group) => on === null || on === group;
  const fixHidden = has("do") && ((!whole && items.slice(shownCount).some((it) => NEED_KINDS[it.kind]?.request !== true)) || need.failedJobs > need.failedRows.length);
  const note = (body) => html`<p class="wf-sys__l">${body}</p>`;
  const part = registryReadInPart(s);
  const unreadText = (key) => (key === "registry" ? UNREAD[`${part ? "registryPart" : "registry"}${need.workerKnown ? "" : "NoWorker"}`] : key === "lanes" && s.work?.read === "partial" ? UNREAD.lanesPart : UNREAD[key]);
  const notes = [
    // Past the rows shown here, everything is on Needs you; past the failed jobs the reader reads, only Fleet holds the rest.
    ...(fixHidden ? [note(whole ? html`The failed jobs past these are on <a class="link" href="${failedJobsHref(view)}">Fleet, Jobs</a>.` : html`What is to fix past these is in <a class="link" href="${hrefTo(view, "parked", on === null ? null : { kind: "do" }) ?? hrefTo(view, "parked")}">Needs you</a>.`)] : []),
    ...testsNote(s).map(note),
    ...(need.questionsMore > 0 && has("decide") ? [note(whole ? questionsNotShownText(need.questionsMore) : html`<a class="link" href="${hrefTo(view, "parked")}">${questionsNotShownText(need.questionsMore)}</a>`)] : []),
    ...(need.answering > 0 && !whole ? [note(`${plural(need.answering, "more question is", "more questions are")} being answered now.`)] : []),
    ...(need.reported > 0 && !whole ? [note(`${plural(need.reported, "To do was", "To dos were")} reported: ${need.reported === 1 ? "its run is" : "their runs are"} in line.`)] : []),
    // Issue #1470: a To do somebody ordered or put off is no need until its day, and is not lost sight of meanwhile.
    ...(need.onHold?.length > 0 ? [note(html`<a class="link" href="${`${hrefTo(view, "tasks")}#lane-line`}">${plural(need.onHold.length, "To do waits", "To dos wait")} in In line</a> until the day a person gave.`)] : []),
    // Issue #1240: what a council has is said and not counted, and what was not read of one is never taken for none.
    ...(need.withCouncil.length > 0 && !whole ? [note(html`<a class="link" href="${`${hrefTo(view, "parked")}#p-wrq-council`}">${plural(need.withCouncil.length, "more request is", "more requests are")} with a council</a>, and not a person's yet.`)] : []),
    ...(need.councilsUnread ? [note(COUNCILS_UNREAD_TEXT)] : []),
    // Issue #1241: what councils settled by themselves in the last day never came to this list, so it says that, with the way to it.
    ...(whole ? [] : [homeSettledNote(view)]),
    ...(need.superseded > 0 ? [note(html`<a class="link" href="${failedJobsHref(view)}">${supersededText(need.superseded)}</a>`)] : []),
    ...[...(need.retriesAside ?? [])].map(([why, n]) => note(html`<a class="link" href="${failedJobsHref(view)}">${plural(n, "failed job")} on Fleet</a>. ${why}`)),
    ...(need.noWorker ? [note(NO_WORKER_TEXT)] : []),
    ...need.unread.map((key) => note(unreadText(key))),
    ...(!whole && shown.some((it) => ["question", "approval", "failed"].includes(it.kind) && !it.project) ? [note(NEEDS_UNKNOWN_PROJECT_TEXT)] : []),
  ];
  return html`${notes}${whole ? null : dayLine(need.day, view)}`;
}

// ---- In line ---------------------------------------------------------------------------------------------------------------


/**
 * How many jobs are in line, `{ n, label, cut }` for the big number and its label: a count where the read was whole; a
 * floor in the label where it was cut and found jobs ("5 or more jobs waiting to start"); and where it was cut before
 * it found any, a dash with "not known", as Needs you writes a number nothing was read for (`cut`), since "0 or more"
 * says nothing and "nothing is waiting" would be false. The setup's preview says the same.
 */
export function inLineOf(w) {
  const n = w.rows.length;
  if (waitingFloor(w) !== null) return n > 0 ? { n: count(n), label: "or more jobs waiting to start", cut: false } : { n: "-", label: "jobs waiting: not known", cut: true };
  return { n: count(n), label: n === 0 ? WAITING_EMPTY.title : n === 1 ? "job waiting to start" : "jobs waiting to start", cut: false };
}

// ---- Running ---------------------------------------------------------------------------------------------------------------

/** A host whose list of running jobs could not be read (the reader's `jobsUnreadable`), as its row says it. */
export const JOBS_UNREAD_WORDS = "running jobs unreadable";

/** Machines' note for such a host. */
export const JOBS_UNREAD_TEXT = "Its list of running jobs could not be read, so how many it runs, and how many of its slots are free, is not known.";

/** A host that has not beaten within `BEAT_FRESH_MS`, as its Running row and its slots say it. */
export const NOT_BEATING_WORDS = "not beating";

/** A host row of a registry that could not be read this tick (the rows last seen), as its Running row and slots say it. */
export const LAST_SEEN_WORDS = "as last seen";

/** A machine's beat dot, named for a screen reader, over a registry that could not be read this tick. */
export const BEAT_NOT_READ_WORDS = "beat not read";

/** Whether a registry row's host beats: a last beat within `BEAT_FRESH_MS`, the rule `workersOnline` counts online by. */
const beats = (h) => beatFresh(h);

/**
 * A host row's slots: `{ unknown, run, hold, free, total }`, `total` null when the host publishes no slot count, and
 * `unknown` why nothing about its slots is drawn as a count, and none of them as free, or null: `lastSeen` for every row
 * of a registry that could not be read this tick (`lastSeen`, the snapshot's `queue.fleetDegraded`: the rows are the
 * last ones read, their beat ages as old as that read, so a slot drawn free from them is one nobody knows is free),
 * `stale` for a host that has not beaten within `BEAT_FRESH_MS` (its list is as its last beat left it, and a host that
 * does not beat takes no job, so a slot drawn free there would sit beside "No worker online" as one that is), `unread`
 * for one whose list of running jobs could not be read. Any of them leaves the slots used a floor with no total
 * (`runningLabel`).
 */
export function slotsOf(h, lastSeen = false) {
  const raw = typeof h?.concurrency === "number" ? h.concurrency : typeof h?.concurrency === "string" && /^\d{1,4}$/.test(h.concurrency) ? Number(h.concurrency) : null;
  const total = Number.isSafeInteger(raw) ? raw : null;
  if (lastSeen) return { unknown: "lastSeen", run: 0, hold: 0, free: 0, total };
  if (!beats(h)) return { unknown: "stale", run: 0, hold: 0, free: 0, total };
  if (h?.jobsUnreadable === true) return { unknown: "unread", run: 0, hold: 0, free: 0, total };
  const jobs = Array.isArray(h?.jobs) ? h.jobs : [];
  const hold = jobs.filter((j) => j?.o === true).length;
  // Issue #1567: a job whose sandbox waits paused for an answer gave its slot back.
  const run = jobs.length - hold - jobs.filter((j) => j?.w === true).length + (Number.isSafeInteger(h?.jobsMore) && h.jobsMore > 0 ? h.jobsMore : 0);
  return { unknown: null, run, hold, free: total === null ? 0 : Math.max(0, total - run - hold), total };
}

// ---- Spend today -----------------------------------------------------------------------------------------------------------

/**
 * `used` as a percentage of `cap`, or null: rounded DOWN below the cap (`moneyHtml`'s spent rule), so a window one unit
 * short of its cap never reads as full; at or past it, as it is.
 */
const pctOf = (used, cap) => (Number.isFinite(used) && Number.isFinite(cap) && cap > 0 ? (used >= cap ? (used / cap) * 100 : Math.floor((used / cap) * 100)) : null);

/**
 * The day's spend as facts (issue #1356), which Home's Last 7 days draws on its Today in the card's parts: the number
 * (the day window's spent and held against its cap, else the settled sum of the hours, else not known), each past UTC
 * hour's settled spend, and the notes that say where the number comes from and what was not read.
 */
export function spendTodayFacts(s, view) {
  const d = s.dollars;
  const day = Array.isArray(d?.rows) ? d.rows.find((r) => r?.ledger === "deployment" && r.window === "day") ?? null : null;
  const windowRead = day !== null && Number.isSafeInteger(day.counterMicros);
  const countersUnread = Boolean(d?.unreachable) || (day !== null && !windowRead);
  const hours = Array.isArray(s.spendByHour?.hours) ? s.spendByHour.hours : null;
  const cut = hours === null ? -1 : hours.indexOf(null);
  const past = hours === null ? null : hours.slice(0, cut === -1 ? hours.length : Math.max(1, cut));
  const settled = past === null ? null : past.reduce((a, v) => a + (Number.isSafeInteger(v) && v > 0 ? v : 0), 0);
  const amount = windowRead
    ? { micros: day.counterMicros, cap: Number.isSafeInteger(day.capMicros) ? day.capMicros : null, pct: pctOf(day.counterMicros, day.capMicros), full: day.full === true, settled: false }
    : settled !== null ? { micros: settled, cap: null, pct: null, full: false, settled: true } : null;
  const unpriced = Number.isSafeInteger(s.spendByHour?.unpriced) && s.spendByHour.unpriced > 0 ? ` ${plural(s.spendByHour.unpriced, "run")} today ${s.spendByHour.unpriced === 1 ? "carries" : "carry"} no settled amount.` : "";
  // The read rule: "No run has settled any spend today." only over the day's records read whole; over a day read in part
  // the note names its number's source as it does for any sum, and `spendShort` says the hours may be missing spend.
  const short = past !== null && (s.spendByHour.floor === true || s.spendByHour.partial === true);
  // The runs behind the day, by project, window and machine, are on the Timeline page (the WorkHome card's line).
  const timeline = hrefTo(view, "timeline");
  const notes = [
    past === null ? UNREAD.spend : html`${settled === 0 && !short ? SPEND_EMPTY.body : windowRead ? SPEND_HOURS_TEXT : SPEND_SUM_TEXT}${unpriced}`,
    ...(short ? [UNREAD.spendShort] : []),
    ...(countersUnread ? [UNREAD.dollars] : []),
    ...(timeline === null ? [] : [html`${TIMELINE_LINK_TEXT[0]}<a class="link" href="${timeline}">${TIMELINE_LINK_TEXT[1]}</a>.`]),
  ];
  return { amount, hours: past, notes };
}

// ---- the timeline ----------------------------------------------------------------------------------------------------------

/** The timeline's query as the overview's links write it: a default is left out, so a link is the canonical one. */
function timelineQuery(view) {
  const q = view?.query ?? {};
  return {
    rows: TIMELINE_ROWS.includes(q.rows) ? q.rows : null,
    zoom: typeof q.zoom === "string" && Object.hasOwn(TIMELINE_ZOOMS, q.zoom) ? q.zoom : null,
    project: projectId(q.project),
    anchor: Number.isSafeInteger(q.anchor) ? q.anchor : null,
  };
}

/**
 * The overview's own link with the timeline's query changed by `over`. A default is left out by `TIMELINE_DEFAULTS`
 * itself: the zoom's was a "3h" literal here, which would have kept `/?zoom=3h` canonical and drawn the default's own
 * button as a link to itself with a query once the default moved (issue #896).
 */
function overviewHref(view, q, over) {
  const next = { ...q, ...over };
  return hrefTo(view, "timeline", { rows: next.rows === TIMELINE_DEFAULTS.rows ? null : next.rows, zoom: next.zoom === TIMELINE_DEFAULTS.zoom ? null : next.zoom, project: next.project, anchor: next.anchor });
}

/**
 * The project chips (the card's title-bar filter, here in the card): All, then each project of the window, as links.
 * All counts every project, the chips the timeline did not draw (`chipsMore`) too, and those are said in one "+N more".
 */
function chipsHtml(view, q, model) {
  if (!Array.isArray(model.chips) || model.chips.length === 0) return null;
  const more = model.chipsMore ?? null;
  const moreCount = Number.isSafeInteger(more?.count) ? more.count : 0;
  const all = model.chips.reduce((a, c) => a + (Number.isSafeInteger(c.count) ? c.count : 0), 0) + moreCount;
  const link = (href, on, inner) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${inner}</a>`;
  const rest = Number.isSafeInteger(more?.projects) && more.projects > 0 ? html`<button class="btn btn--sm btn--ghost" type="button" data-history-reveal>+${count(more.projects)} more</button>` : null;
  return html`<div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project</span>${link(overviewHref(view, q, { project: null }), model.project === null, html`All<b>${count(all)}</b>`)}${model.chips.map((c) => link(overviewHref(view, q, { project: c.project }), c.on === true, html`${ui.ptag(c.project)}<b>${count(c.count)}</b>`))}${rest}</div>`;
}

export const overviewTimeline = overviewPanel("Runs", (s, view) => {
  if (!Number.isFinite(view.now)) return ui.card({ title: "Runs", body: html`<p class="muted">${snapshotMissingText(view)}</p>` });
  const q = timelineQuery(view);
  // A parked run's project is its record's (the parked list carries none), as Needs you reads it.
  const projects = projectsByJob(s);
  const parked = (Array.isArray(s.parked) ? s.parked : []).map((p) => ({ ...p, project: projectId(p?.project) ?? projects.get(p?.jobId) ?? null }));
  // The waiting read whole, for every role: the timeline reads no hold's label or answers (the wait check's profiles,
  // an operator's), so there is nothing in it a viewer may not read.
  const model = timelineModel({ now: view.now, anchor: q.anchor ?? view.now, zoom: q.zoom, rows: q.rows, project: q.project, runs: s.runsDay ?? [], active: Array.isArray(s.active) ? s.active : [], hostJobs: hostsOf(s), waiting: s.waiting ?? null, parked });
  // Issue #1356, the WorkRunTimeline card: the title says the window in UTC, which the script keeps as it moves.
  const title = `Runs, ${utcWindowText(model.start, model.end)}`;
  const rowsSeg = ui.seg(TIMELINE_ROWS.map((r) => ({ label: r === "host" ? "Machine" : "Project", href: overviewHref(view, q, { rows: r }), on: model.by === r })), { label: "Rows" });
  const zoomSeg = ui.seg(Object.keys(TIMELINE_ZOOMS).map((z) => ({ label: z, href: overviewHref(view, q, { zoom: z }), on: model.zoom === z })), { label: "Zoom" });
  // The read rule (`UNREAD`): the empty sentence only over a run history and a waiting read both made whole; each read
  // that was not says so instead, whether or not the timeline is empty.
  const runsRead = s.runsDay !== null && typeof s.runsDay === "object" && Array.isArray(s.runsDay.runs);
  const runsWhole = runsRead && s.runsDay.partial !== true;
  const w = waitingOf(s);
  const notes = [
    runsRead ? null : UNREAD.runs,
    w === null ? UNREAD.waiting : waitingFloor(w)?.text ?? null,
    activeUnread(s) ? unaskedQueuesText(s) ?? UNREAD.activeTimeline : null,
    runsRead && s.runsDay.partial === true ? UNREAD.runsPartial : null,
    runsRead && s.runsDay.floor ? UNREAD.runsFloor : null,
    q.anchor === null && model.empty && runsWhole && w !== null && waitingFloor(w) === null && !activeUnread(s) ? UNREAD.timelineQuiet : null,
  ].filter(Boolean);
  const seed = { now: view.now, start: model.start, end: model.end, project: q.project, rows: model.by, notes, items: timelineSeed({ now: view.now, start: model.start, runs: s.runsDay ?? [], active: s.active ?? [], hostJobs: hostsOf(s), waiting: s.waiting, parked }) };
  if (seed.items.length === 2000) seed.notes = [...notes, "The live snapshot reached its 2,000-run limit. Retained history loads separately."];
  const body = html`${libraryTimelineHtml(seed)}<div data-timeline-fallback><div class="rtl-bar">${rowsSeg}${zoomSeg}</div>${chipsHtml(view, q, model)}${historyFrame({ model, query: q, runHref: (id) => runHref(view, id), note: q.anchor === null ? null : "Reading this window from retained history…" })}<noscript><p class="card__sub">Enable JavaScript to browse retained history here, or open <a href="/runs">Runs</a>.</p></noscript>${notes.map((n) => html`<p class="card__sub">${n}</p>`)}</div>${timelineLegend()}`;
  // The card's head links to the runs as a list (the Runs page, by project where one is chosen); the rows and zoom of
  // the page without its script stand over its fallback, since the script's own bar draws them otherwise.
  const listHref = hrefTo(view, "runs", q.project ? { project: q.project } : null);
  const list = listHref === null ? null : html`<a class="link" href="${listHref}">Runs as a list</a>`;
  return ui.card({ title, end: list, body });
});

/** A window in UTC as the WorkRunTimeline card says it: "13:15 to 16:45 UTC", or with each end's day where they differ. */
export function utcWindowText(start, end) {
  const pad = (n) => String(n).padStart(2, "0");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const at = (ms) => { const d = new Date(ms); return { day: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, key: d.toISOString().slice(0, 10), time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` }; };
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "UTC";
  const a = at(start);
  const b = at(end);
  return a.key === b.key ? `${a.time} to ${b.time} UTC` : `${a.day} ${a.time} to ${b.day} ${b.time} UTC`;
}

// ---- Caps ------------------------------------------------------------------------------------------------------------------

/**
 * A count window's status by the budget's own band (budget.mjs `windowState`): failed once the next start would pass the
 * cap, attention once it would pass the soft hold, else ok.
 */
export function countStatus(used, cap, hold) {
  if (used >= cap) return "failed";
  return Number.isInteger(hold) && used >= Math.floor((cap * hold) / 100) ? "attention" : "ok";
}

// ---- Why a job waits -------------------------------------------------------------------------------------------------------------

/**
 * Why a waiting job waits, as a row says it (issue #1298: `waitWhy`, wait-words.mjs, the one wording every page, the
 * cancel preview, the chat and the pi tools draw): a job the reader found past its due says so, else the worker's own
 * sentence for the reason it recorded, each `{placeholder}` filled from the row, a time as a `<time>`; a sentence whose
 * placeholder the row lacks says the bucket's title instead; a reason this console has no words for is its token in the
 * code face with `NO_EXPLANATION`. Null for no row.
 */
export function waitingSentence(row) {
  const parts = waitWhy(row);
  return parts === null ? null : waitPartsHtml(parts);
}

// ---- Hosts -----------------------------------------------------------------------------------------------------------------

/**
 * A host's clock against this console's, in words, when the registry says it is out by more than `HOST_SKEW_CLAIM_MS`
 * (`skewMs`: this console's clock minus the host's, beyond how long ago Valkey last refreshed the row): "build3's
 * clock is about 1m 48s behind this console's: its beat says 2m ago, and Valkey last refreshed its row 12s ago." Null
 * for a host within the bound, or a row that cannot say.
 */
export function hostSkewText(row) {
  const skew = row?.skewMs;
  const age = row?.ttlAgeMs;
  if (!Number.isSafeInteger(skew) || !Number.isSafeInteger(age) || age < 0 || Math.abs(skew) <= HOST_SKEW_CLAIM_MS || typeof row.name !== "string") return null;
  if (skew > 0) return `${row.name}'s clock is about ${durText(skew)} behind this console's: its beat says ${Number.isSafeInteger(row.staleMs) ? `${ageText(row.staleMs)} ago` : "nothing readable"}, and Valkey last refreshed its row ${ageText(age)} ago.`;
  return `${row.name}'s clock is about ${durText(-skew)} ahead of this console's: Valkey last refreshed its row ${ageText(age)} ago, and its beat is stamped later than that.`;
}

// ---- the first run -------------------------------------------------------------------------------------------------------

/** A step's sentence parts (`firstRunState`'s) as markup: text, a name in the code face, bold, an age. */
const partsHtml = (parts) => html`${(Array.isArray(parts) ? parts : []).map((p) => (typeof p === "string" ? p : typeof p?.code === "string" ? html`<span class="code">${p.code}</span>` : typeof p?.b === "string" ? html`<b>${p.b}</b>` : Number.isFinite(p?.age) ? ageText(p.age) : null))}`;

/** The icon a step's tile carries while it is to do or optional (a state's own icon otherwise). */
const STEP_ICONS = Object.freeze({ deployment: "folder", queue: "queue", token: "key", worker: "fleet", egress: "globe", provider: "key", trigger: "plus", forge: "git" });

/** A step's tile icon: the state's (done, failed, attention), or the step's own while it is to do or optional. */
const stepIcon = (st) => (st.state === "ready" ? "done" : st.state === "not-yet" ? "failed" : st.state === "check" ? "attention" : STEP_ICONS[st.id] ?? "clock");

/** The segmented bar under the count: a segment per step in its state's tone, a step to do on the inset's grey. */
function progressBar(steps) {
  const gap = 0.8;
  const w = (100 - gap * (steps.length - 1)) / steps.length;
  const n = (state) => steps.filter((x) => x.state === state).length;
  const label = `${count(n("ready"))} of ${count(steps.length)} ready: ${count(n("not-yet"))} not yet, ${count(n("check"))} to check, ${count(n("to-do") + n("optional"))} to do`;
  return html`<svg class="su-bar" height="10" role="img" aria-label="${label}">${steps.map((x, i) => {
    const st = FIRST_RUN_STATES[x.state];
    const todo = x.state === "to-do" || x.state === "optional";
    return html`<rect class="${todo ? `su-seg tone-${st.status} su-seg--todo` : `su-seg tone-${st.status}`}" x="${ui.svgNum(i * (w + gap), 0, 100, 2)}%" y="0" width="${ui.svgNum(w, 0, 100, 2)}%" height="10" rx="5"/>`;
  })}</svg>`;
}

/**
 * The first-run steps /setup does in the browser when the host-setup grant is on (issue #849): the worker service, the egress stack and doctor, a
 * provider key, and (issue #1265, closing `OQ-054`) the forge's GitHub App, each on this console's own host only. Every command a step names folds
 * below its way in (issue #1293, `kit.fallback`): a link to /setup, a host's own button, Access for a viewer's invitation, or the line that says why
 * the browser cannot do it here.
 */
export const SETUP_DOES_STEPS = Object.freeze(["worker", "egress", "provider", "forge"]);

/** The line a granted step shows in place of its commands, which move into a disclosure beside it. */
export const SETUP_DOES_TEXT = "Do this on Set up, here in the browser.";

/** One step of the checklist, the card's: its tile, number, title, word, sentence, and an operator's commands or action. */
function stepHtml(st, i, view) {
  const word = FIRST_RUN_STATES[st.state];
  const operator = view.role === "operator";

  // Issue #1293: doctor is a button, Run doctor on the host the line is about (the step's, else this console's own), the
  // host's worker running it, its command folded below; the other commands as before.
  const isDoctor = (argv) => argv.length === 2 && argv[0] === "pi-dispatch" && argv[1] === "doctor";
  const self = view.data?.snapshot?.doctorSelf;
  const doctorHost = typeof st.host === "string" && st.host !== "" ? st.host : typeof self === "string" && self !== "" ? self : null;
  const doctor = operator && st.commands.some(isDoctor) ? hostOperation(view, { action: "host-doctor", host: doctorHost, label: doctorHost ? `Run doctor on ${doctorHost}` : "Run doctor", icon: "rerun", argv: [...FIRST_RUN_COMMANDS.doctor], cls: "su-alt" }) : null;
  const commands = st.commands.filter((argv) => !isDoctor(argv));
  // Issue #1293: every command folds below the step's way in (`kit.fallback`), never the way in itself.
  // A command with a placeholder in it says what to put there (`firstRunCommandHint`), as the fold's own line under it.
  const hint = commands.map((argv) => firstRunCommandHint(argv)).find((h) => h !== null) ?? null;
  const fold = operator && commands.length > 0 ? ui.fallback(commands.map((argv) => [...argv]), { host: hint === null ? null : stepSentenceText(hint) }) : null;
  const ownHost = st.host === undefined || (typeof self === "string" && self !== "" && st.host === self);
  const viaSetup = operator && canAct(view) && view.data?.setupGranted === true && SETUP_DOES_STEPS.includes(st.id) && st.state !== "ready" && st.commands.length > 0 && ownHost;
  let way = null;
  if (viaSetup) way = html`<p class="su-alt"><a class="link" href="${st.id === "forge" ? "/setup#p-setup-github" : "/setup"}">${SETUP_DOES_TEXT}</a></p>${fold}`;
  else if (operator && commands.length > 0) {
    if (st.id === "token") way = html`<p class="su-alt"><a class="link" href="${hrefOf("devices")}#p-dev-invite">Invite a viewer on Access</a></p>${fold}`;
    // A proxy that is down on a host whose worker runs (its doctor said so): that worker starts it, asked from here.
    else if (st.id === "egress" && typeof st.host === "string" && st.host !== "") way = hostOperation(view, { action: "egress-start", host: st.host, label: `Start the egress proxy on ${st.host}`, icon: "running", argv: [...commands[0]], cls: "su-alt" });
    else way = html`<p class="su-alt">${!canAct(view) ? "This console is read-only, so it does no step on a machine." : view.data?.setupGranted === true ? "That machine is not this console's, so this step is done there." : "This console has no host setup grant, so this step is done on the machine."}</p>${fold}`;
  }
  const cmds = html`${way}${doctor}`;
  const href = docsHref("docs/triggers.md");
  const add = st.id === "trigger" && st.state !== "ready" && canAct(view) ? html`<div class="su-act">${ui.btn({ kind: "primary", label: "Add a trigger", icon: "plus", href: hrefTo(view, "trigger-add", null, "config") })}${href === null ? null : ui.outLink({ href, label: "What triggers can do", btn: "ghost" })}</div>` : null;
  return html`<li class="${st.state === "ready" ? "su-step su-step--done" : "su-step"}">${ui.tile(word.status, { icon: stepIcon(st) })}<div class="su-step__b"><p class="su-step__t"><span class="su-n">${count(i + 1)}</span>${st.title}${ui.chip(word.word, { status: word.status })}</p><p class="su-step__s">${partsHtml(st.sentence)}</p>${cmds}${add}</div></li>`;
}

/**
 * The first run's checklist (the SetupScreen card's "Getting ready"): how many of the eight steps are ready with a bar
 * of them, what jobs wait for, then each step. Nothing unless the first run applies (`firstRunState`).
 */
export function overviewSetup(view) {
  const st = setupOf(view);
  if (!st.applies) return html``;
  const from = st.doctor === null ? null : html`from doctor on ${st.doctor.host}${st.doctor.at === null ? null : html`, ${timeHtml(st.doctor.at, view.now)}`}`;
  const prog = html`<div class="su-prog"><p><b class="su-big">${count(st.ready)}</b> of ${count(st.total)} ready</p>${progressBar(st.steps)}<p class="muted">${st.sub}</p></div>`;
  return ui.card({ title: "Getting ready", sub: from, body: html`${prog}<p class="su-p"><a class="btn" href="/setup">Open setup</a></p><ol class="su-steps">${st.steps.map((x, i) => stepHtml(x, i, view))}</ol>` });
}

/** "Do it from pi": the guided setup, `/dispatch setup`, its command an operator's. */
export function overviewSetupPi(view) {
  if (!setupOf(view).applies) return html``;
  // Issue #1293: pi's guided setup runs in pi on the host, so its command folds as every host command does.
  return ui.card({ title: "Do it from pi", body: html`<p class="muted su-p">The guided setup in pi walks through every step and asks before each one. It never asks for the provider key.</p>${view.role === "operator" ? ui.fallback([[...FIRST_RUN_COMMANDS.pi]]) : null}` });
}

/**
 * The overview's panels as they will read once it runs: each one's empty words (the panels' own constants), or for In
 * line, Running and Hosts what they already have to show.
 */
export function overviewSetupEmpty(view) {
  if (!setupOf(view).applies) return html``;
  const s = view.data.snapshot;
  const line = (icon, title, body) => ui.collapsed({ icon, title, body });
  // A panel that already has something to show says what, from the rows the checklist reads (the first run's own
  // registry rows, its waiting and active jobs), so the preview never says "no host is registered yet" beside step 4's
  // host that beats.
  const hosts = hostsOf(s).length;
  const active = Array.isArray(s.active) ? s.active.length : 0;
  const w = waitingOf(s);
  const inLine = w === null ? null : inLineOf(w);
  const waiting = inLine === null ? "could not be read" : inLine.cut ? waitingFloor(w).text : w.rows.length === 0 ? WAITING_EMPTY.title : `${inLine.n} ${inLine.label}`;
  return ui.card({
    title: "Home and System, once it runs",
    sub: "each panel says what it is waiting for",
    body: html`<div class="stack su-empties">${line("parked", "Needs you", NEEDS_EMPTY.title)}${line("queue", "In line", waiting)}${line("running", "Running", activeUnread(s) && active === 0 ? "could not be read" : active === 0 ? RUNNING_EMPTY.title : `${activeUnread(s) ? "at least " : ""}${plural(active, "job")} running`)}${line("spend", "Spend today", SPEND_EMPTY.title)}${line("fleet", "Machines", hosts === 0 ? HOSTS_EMPTY.title : `${plural(hosts, "machine")} registered`)}</div>`,
  });
}
