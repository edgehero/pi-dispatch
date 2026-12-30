/**
 * The live `/dispatch` dashboard overlay: a self-refreshing TUI panel over the same read-model the slash
 * commands use. It holds ONE queue and ONE redis client for its whole lifetime and polls them on a fixed
 * interval -- the self-closing read-model wrappers are one-shots for a single command, so a per-second
 * tick through them would open and drop a connection every second.
 *
 * The render never blocks on I/O: a background fetch writes the latest snapshot and the component always
 * renders the last one, so a slow or unreachable queue degrades the panel rather than freezing it. A
 * fetch already in flight suppresses the next tick's fetch, so a stall cannot stack overlapping reads.
 *
 * The in-component views sharing this one overlay: LIST -- a framed panel of status, spend, the unified
 * TRIGGERS pane and an interactive runs list; RUN_DETAIL -- a drill-in of one run's PII-free `.json`
 * fields; LIVE_TAIL -- a running job's live transcript (issue #643, any host), else its `.log`; TRIGGER_DETAIL -- one trigger's trust model;
 * FAILED (`f`) and HELD_LIST (`h`) -- the failed and held jobs; ALLOCATION (`b`) -- the budget split;
 * PROJECTS (`j`) -- the projects with their spend and sizes; and HOSTS (`u`) -- each live host's slots,
 * budget and running jobs, with its last 7 days, and from it VENUES (`v`, issue #712) -- each venue, the hosts that
 * bless it and what it declares; PARKED (`k`) -- the runs waiting for an answer on their issue
 * (issue #641). Analytics live on the operator console's spend screen (the insights move to the console): the `i`
 * key shows its address.
 *
 * PII discipline (no-pii-in-logs, INT-RUN-HISTORY-FILE-CONTRACT): LIST and RUN_DETAIL surface only
 * PII-free run records, counts, budget, schedulers and the settings overlay. LIVE_TAIL renders tail bytes
 * obtained through the injected `tailLog` seam whose `fs` access lives in index.ts, so this module never
 * touches the filesystem, and transcript entries obtained through the injected `tailTranscript` seam (the
 * fleet reader's held client) -- both reach the overlay alone, never `snapshot`, never a shared renderer,
 * never a message.
 */
import { OWN_START_TYPES } from "@edgehero/pi-dispatch/triggers";
import { windowState } from "@edgehero/pi-dispatch/budget";
import { isTodo, todoHeld, todoUntilHere } from "@edgehero/pi-dispatch/question-todo";
import { recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { ranBefore } from "@edgehero/pi-dispatch/cancel-state";
import { windowEndAt } from "@edgehero/pi-dispatch/pause-windows";
import { fromNewerRelease, NEWER_RECORD_SENTENCE, newerSkippedSentence } from "./newer-release.mjs";
import { triggersCalled, BUNDLE_SKIPPED_TEXT, CUSTODY_TEXT, DECLARATION_TEXT, GATEWAY_TEXT, OPENSHELL_UNPUBLISHED_TEXT, venuesView, LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT, liveAbsentCause, recordSkips, venueCustody, VENUE_MAY_NOT_STREAM, bundleCountsText, bundleReceivedText, recordBundle, renderSecretBundles, triggerBundleOf, cancelHeldJob, checkpointsText, createFleetReader, enqueueSteer, listRuns, planSteer, steerAuditTarget, progressStaleFor, recordRecovery, recoveryCountsText, FORGE_MCP_SERVER_NAME, TRANSCRIPT_PAGE_MAX, openshellCountsText, openshellHostsText, recordOpenshell, recordSecretsProfile, secretProfileFacts } from "./read-model.mjs";
import { dollarWindowRows, renderDollarWindows } from "./dollar-windows.mjs";
import { formatMicros, optionalUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit, turnLimitText } from "./no-limit-words.mjs";
import { projectKeyOf } from "./costs.mjs";
import { formatCpus, formatMemory } from "@edgehero/pi-dispatch/job-size";
import { SUGGEST_WINDOW_DAYS, coresText, cpusText, notEnoughRunsText } from "@edgehero/pi-dispatch/size-suggest";
import { flowSizesShown } from "./trigger-size-shown.mjs";
import { LIVE_FRESH_MS } from "@edgehero/pi-dispatch/capacity";
import { basisNote, durationText, fleetRecordNotes, historyNotes, hostCaveats, milliText, noRunText, notSharedWhy, percentText, share, shareText } from "@edgehero/pi-dispatch/capacity-cli";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { LIVE_MAX_ENTRIES } from "@edgehero/pi-dispatch/live-transcript";
import { FORGE_JOB_RETENTION_DAYS, LOCAL_JOB_KEPT_FAILED_S } from "@edgehero/pi-dispatch/retention";
import { sizeBits, renderStatus, renderBudget, renderHeldJobs, renderScopedLimits, renderTriggers, renderSettingsView, commandSlashLabel, scrubTrigger, skillsBasename, allocAt, allocHostsShown, allocPlanId, outsideEdit, outsideEditText, splitTotalMicros, fileTotalText, allocationRowIds, SPLIT_ONLY_MARK } from "./render.mjs";
import { matchesKey } from "./keys.mjs";
// The one vocabulary both surfaces read (issue #710): outcome words, the venue label, the Spend and Held titles.
import { HELD_LABEL, NO_EXPLANATION, SPEND_TITLE, SWITCH_ERRORED_READS, VENUE_LABEL, listed, outcomeWord, queueErrorsLine, queueErrorsOf, reasonWords, recordReason, rowNumber, switchErroredQueue, switchListShort, switchShortCause, switchShortLead, switchShortNote } from "./words.mjs";
import { outcomeNote } from "./loaded-words.mjs";
import { beatAgeOf, doctorByText, doctorCountsText, doctorHostsOf, doctorProblems, doctorStale } from "./doctor-view.mjs";
import { box, clip, clipData, cutUnits, escapeInterpreted, fmtCost, hasControls, makeLineInput, meter, scrubControls, scrubKeepingStyle, sliceColumns } from "./panel.mjs";
import { makeStyler, frame, RULE } from "./style.mjs";

const KEY_HINTS = "[p]ause  [r]esume  [q]uit";
// The read model fetches the full window (listRuns clamps at 50); the list renders a cursor-following viewport of
// RUNS_VIEWPORT rows -- runs 11..50 must be reachable without the frame growing 40 rows taller.
const RUNS_VIEWPORT = 10;
// The runs-list orderings `o` cycles through. "time" is listRuns' own endedAt-descending order; the other
// three re-sort the records already in the snapshot and never re-read.
const RUN_SORTS = ["time", "tokens", "cost", "outcome"];
const REFRESH_MS = 1000;
// Lines requested per tail fetch, and the on-screen window of them the LIVE_TAIL view scrolls through.
const TAIL_LINES = 200;
const TAIL_VIEWPORT = 20;
// The live transcript's page (the read model's TRANSCRIPT_PAGE_MAX: a full page means more may wait) and the most pages
// one tick reads: the stream's retained entries (LIVE_MAX_ENTRIES, 2,000) over a page each, plus one for the entries
// that arrived while it read.
const TRANSCRIPT_PAGE = TRANSCRIPT_PAGE_MAX;
const TAIL_PAGES_MAX = Math.ceil(LIVE_MAX_ENTRIES / TRANSCRIPT_PAGE) + 1;
// panel.mjs floors a box to this width; below it (or a missing/non-finite width) the panel degrades to
// unframed plain lines rather than a ragged or over-width frame.
const MIN_WIDTH = 8;
// Drill-in views (TRIGGER_DETAIL, RUN_DETAIL) are small; they frame to a compact width and center within
// the wider overlay rather than stretching a handful of key/value lines across the full LIST width.
const DRILL_WIDTH = 70;
// The ALLOCATION view's frame (issue #507): its history row needs the columns DRILL_WIDTH leaves out; see the view.
const ALLOC_WIDTH = 80;
// The runs list's project filter when it shows every run (issue #499 part C). A symbol, because null is a filter value
// of its own: the runs recorded under no project.
const ALL_RUNS = Symbol("all runs");

/** Left-pad each line to center a `blockWidth`-wide frame within the `overlayWidth` overlay. */
function centerBlock(lines: string[], overlayWidth: number, blockWidth: number): string[] {
  const pad = Math.max(0, Math.floor((overlayWidth - blockWidth) / 2));
  if (pad === 0) return lines;
  const prefix = " ".repeat(pad);
  return lines.map((l) => prefix + l);
}

// How many failed rows the LIST section spends before counting the rest (issue #289); the read model's fleet reader
// bounds what the FAILED drill view gets.
const FAILED_ON_DASHBOARD = 3;
// The FAILED view's header (issue #761): how long the queue keeps a failed job, by class, from the queue's own values, so
// a changed retention changes this line with it. A forge job's `removeOnFail` is the forge retention; a local or cron
// job's is `LOCAL_JOB_KEPT_FAILED_S`, a whole number of days.
export const FAILED_KEPT_TEXT = `reasons kept ${FORGE_JOB_RETENTION_DAYS}d (forge) / ${LOCAL_JOB_KEPT_FAILED_S / 86_400}d (local & cron)`;
// How many parked runs the LIST section shows before counting the rest, and the PARKED view's viewport (issue #641): the
// fleet reader folds parked runs from a window of up to 1000 records, so the view scrolls rather than growing.
const PARKED_ON_DASHBOARD = 3;
const PARKED_VIEWPORT = 12;

/**
 * The control-byte class for text this pane renders (issue #337, widened under #402).
 *
 * WHICH CLASS, because the project has two and the first version of this picked the wrong one. The
 * narrow one is `triggers.mjs`'s VALIDATOR, C0 + DEL, which decides whether an operator-authored file
 * is acceptable. The wider one is `panel.mjs`'s `interpreted`, which since issue #402 asks what a code
 * point DRAWS rather than listing shapes -- what a terminal executes, plus what breaks a line, draws
 * nothing or draws a blank a reader cannot tell from a space, minus what COMPOSES a neighbouring glyph --
 * and which already backs `clip`,
 * so the PLAIN and ASCII render paths have stripped C1 out of these same rows all along. A themed row
 * and a plain row of the same record going through two different classes is the drift this must not be,
 * and the wider one is the right one for the job: this is text on its way to a terminal, not a file
 * being accepted.
 *
 * That also settles what issue #337 asked, and settles it by matching code rather than by arguing about
 * terminals. The argument was available -- a JavaScript C1 code point leaves Node as two UTF-8 bytes and
 * most modern terminals do not read that back as CSI -- but "most" is doing work there (xterm has
 * `allowC1Printable` precisely because it does read them), and the project had already answered the
 * question in `panel.mjs` years earlier.
 *
 * `scrubReason` (the read model's fleet reader, since issue #641) applies it in the DEPS layer to one field, which is where it started and where
 * `DES-ADMIN-VIA-PI-EXTENSION` argues the injection boundary holds by placement. RUN_DETAIL applies it
 * again at RENDER time to every record string it prints, and that is belt-and-braces rather than a second
 * boundary: the record is PII-free and its fields are worker-written, so this is not a trust judgement
 * about the data, it is a property of the terminal. A byte that moves the cursor, clears the screen or
 * opens a hyperlink must not reach it from a stored field, whoever wrote that field.
 *
 * Must be applied INSIDE the value, before styling. The styler emits its own SGR escapes, so scrubbing a
 * composed line would destroy the colour and the pane's width math with it. (The panel used to emit OSC-8
 * hyperlinks too; it stopped, because the gate over finished lines can only allowlist a shape and an
 * attacker's link has the same one.)
 */
function scrubControl(value: string): string {
  return scrubControls(value);
}

/**
 * The proxy name `b` will look for, rendered so a reader can actually see it (issue #367).
 *
 * It is shown UNTRIMMED, because the line's whole point is to name what `openSandbox` will look for and
 * `openSandbox` does not trim either, so `" myproxy "` is a container called `" myproxy "`. Bare, that is
 * unreadable: a leading space is indistinguishable from the separator before it and a trailing one is
 * invisible. So a name is shown verbatim ONLY when every character of it is printable ASCII, its first and
 * last are visible glyphs, and it holds no quote; anything else is quoted and fully escaped.
 *
 * THE EDGE TEST IS "VISIBLE", NOT "WHITESPACE", and that is the correction rather than the first idea. A
 * `\s` test misses U+200B and U+2060, which are exactly the edges a reader cannot see, so the first version
 * of this rendered them bare -- the failure it exists to prevent. `[\x21-\x7e]` is one rule covering
 * space, tab, NBSP, zero-width anything and any non-ASCII edge.
 *
 * ESCAPED, NOT JUST WRAPPED, for two reasons the first version got wrong. It ran on the SCRUBBED value, so
 * a tab at the edge was already a space: the operator read `" myproxy "` and typed spaces while `b` looked
 * for tabs. And bare quotes are not injective -- a name that already contains quotes rendered identically
 * to the padded one, which is precisely the over-quoted `.env` this line exists to expose. It runs on the
 * RAW value now, and the escape covers the control bytes that would otherwise reach the terminal, so this
 * is safe ahead of `show`.
 *
 * ACCEPTED, because clipping is not this function's to solve: a name long enough for `fitLine` to clip
 * loses its closing quote, like any other clipped text. The budget is 39 columns and the leading edge,
 * which is the one a reader meets first, survives.
 */
function proxyName(raw: any): string {
  const value = String(raw ?? "");
  // EMPTY OR SPACES ONLY gets the sentence, and it is `[ ]` rather than `\s` deliberately. A first version
  // tested `\s` and ran this branch FIRST, so a name made of one tab, an ideographic space or a BOM was
  // reported as "blank or spaces" -- a different value described as the one thing it is not. Everything
  // else with odd bytes falls through and is escaped, where a reader can see exactly what it is.
  // SPACES ARE COUNTED, because this branch was not injective either: `" "`, `"       "` and a name whose
  // text literally is this sentence all rendered the same line, and the line's whole point is to name what
  // `b` will look for. An empty value is a different thing from a name made of spaces and says so.
  if (value === "") return "a proxy whose name is empty";
  if (/^ +$/.test(value)) return `a proxy whose name is ${value.length} space${value.length === 1 ? "" : "s"}`;
  // VERBATIM only when the whole value is plainly printable, its edges are visible, and it holds no quote.
  // The interior matters as much as the edges: an earlier version tested only the edges and then passed the
  // value through `scrubControl`, so `my<TAB>proxy` and `my proxy` rendered identically -- the operator
  // read a space and `b` looked for a tab, which is the exact failure this rule was rewritten to remove.
  // The quote test keeps the rendering injective: `" myproxy "` stored verbatim would otherwise draw
  // exactly like the escaped form of ` myproxy `, and an over-quoted `.env` is the mistake this line exists
  // to expose.
  if (!value.includes('"') && /^[\x21-\x7e][\x20-\x7e]*$/.test(value) && /[\x21-\x7e]$/.test(value)) return value;
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, "0")}`);
}

/**
 * One cell of a RECORD pane, scrubbed, with a dash for an absent value. Every pane that renders a job --
 * LIST, RUN_DETAIL, HELD, HELD_LIST and its armed question, FAILED -- goes through this (issue #367):
 * `runRow` and `renderRunDetail` had written the identical ternary under two names, and the HELD and
 * FAILED panes had neither, so the same job id was safe in one pane and raw in the next.
 *
 * NOT every value in the panel comes through here, and that is no longer a carve-out: TRIGGERS,
 * TRIGGER_DETAIL, SETTINGS, SCOPED LIMITS and PAUSE WINDOWS were excused from it on the ground that they
 * render what the operator typed into their own file, and issue #382 refuted that twice -- two of those
 * values are worker-written, and `writeTriggers` accepts a label or a phrase verbatim from the
 * model-callable `dispatch_trigger_add` as well as from a dialog. The boundary is the GATE in
 * `renderPanel` and in `frame`'s `padVisible`; this function is one of the belts behind it.
 *
 * The dash is for ABSENCE only, `null` or `undefined`. A value made ENTIRELY of control bytes becomes the
 * same number of spaces, so a destructive confirm can name what looks like nothing; that is the cost of
 * substituting rather than deleting, and the next paragraph is why substitution wins anyway.
 *
 * WHY EVERY CELL AND NOT THE OBVIOUSLY UNSAFE ONES. The comments those panes carried argued their cells
 * were safe because each is "host-chosen", and host-chosen is not control-byte-free: a job id is derived
 * from forge data, and a review pass drove a record whose id carried a carriage return and a clear-screen
 * sequence straight into a row and into an armed cancel question. A rule with an exception is a rule that
 * has to be re-argued at every new cell, which is how these two panes came to be the exception.
 */
function cellOf(v: any): string {
  return v === null || v === undefined ? "-" : scrubControl(String(v));
}

/**
 * The longest the HOSTS view waits for its capacity read (issue #599): well above `readCapacity`'s own bounds (2 s per
 * Valkey read, plus a bounded local file scan), so it only ever ends a read that would otherwise never settle.
 */
const CAPACITY_READ_BOUND_MS = 30_000;

/**
 * The panel's REAL plumbing: the read model's fleet reader (`createFleetReader`, issue #641), which this file held as
 * its own code until the console needed the same snapshot -- ONE queue pool and ONE redis client for the overlay's
 * lifetime, closed once in `dispose`. The seams pass straight through, so every test of this factory tests the reader.
 * `cancelHeld` stays a read-model one-shot: it owns its own connections and 2.5s timeout envelope, so a slow cancel
 * cannot sit in front of the refresh tick's reads.
 */
export function createDashboardDeps(paths: any, seams: any = {}) {
  const reader = createFleetReader(paths, seams);
  return {
    fetchSnapshot: () => reader.snapshot(),
    watch: reader.watch,
    pause: () => reader.pause(),
    resume: () => reader.resume(),
    cancelActive: ({ jobId }: any) => reader.cancelActive({ jobId }),
    // The PARKED view's Enter (issue #641): a parked run can be older than the 50 runs the snapshot carries, so its
    // record is read by id, off the reader's own client (the local file first, then the fleet mirror).
    runById: (jobId: string) => reader.runById(jobId),
    // LIVE_TAIL's transcript (issue #643): the run's live transcript stream, read off the reader's own held client with
    // non-blocking XRANGEs, so the tail of a run on ANY host costs this panel no second connection. `transcriptMeta`
    // says whether the run has a stream at all (no stream: the view falls back to this host's `.log`).
    tailTranscript: (jobId: string, after: string | null) => reader.transcriptSince(jobId, after),
    transcriptMeta: (jobId: string) => reader.transcriptMeta(jobId),
    // The ACTIVE row's progress (issue #644): the running job's whole snapshot, phase names included (the panel is the
    // operator's), off the same held client. The snapshot's own `active[].progress` carries the integers.
    progress: (jobId: string) => reader.progress(jobId),
    // Issue #662: the progress key by the job's RUN id (a #645 recovery writes its run's key, not its own job id's), and
    // whether an attempt's run continues as a recovery job (`readRunProgress`). The ACTIVE row's phase name and the
    // RUN_DETAIL "continues" line read it.
    progressOfRun: (jobId: string, record: any = null) => reader.progressOfRun(jobId, record),
    // Issue #1136: a held job this panel removes ends in this host's job lifecycle feed (`seams.lifecycleFeedFn`, the
    // panel's), read when the cancel is asked, so the deployment's current env names the folder and the host.
    // `seams.cancelHeldJobFn` is a test's stand-in for the read model's one-shot.
    async cancelHeld({ jobId }: any) {
      return (seams.cancelHeldJobFn ?? cancelHeldJob)({ url: paths.valkeyUrl, jobId, lifecycleFeed: seams.lifecycleFeedFn?.() ?? null });
    },
    // The ACTIVE row's `t`/`T` (issue #646): a message into the running, steer-armed job, the console's two steps. The
    // PLAN is free and unaudited (the console's preview: every refusal said before anything is written); the push is the
    // audited write `withAuditedWrites` wraps. Source `panel`, author `{ kind: "operator", by: "panel" }`; the row's
    // actor is this account (`panelActor`).
    planSteer: ({ jobId, text, mode }: any) => planSteer({ url: paths.valkeyUrl, jobId, text, mode, by: "panel", source: "panel" }),
    steer: (plan: any) => enqueueSteer(plan, { url: paths.valkeyUrl }),
    dispose: () => reader.dispose(),
  };
}

/**
 * The panel's writes wrapped in the console's audit chain (issue #642): pause and resume (the kill switch), cancelling
 * the active job and cancelling a held one, each through `write(opts, fn)` (index.ts hands `panelWrite` bound to the
 * deployment's logs directory), which appends the `ok` row BEFORE the write, a `failed` row after one that did not
 * land, and refuses the write when the first append fails. The audit writer is injected rather than imported because
 * this file touches no filesystem of its own (index.ts holds the reads and writes); the reads pass through untouched.
 * A refused write comes back as `{ refused, invalid }`, which the cancel note and the switch note already render.
 */
export function withAuditedWrites(deps: any, write: (opts: any, fn: () => any) => any) {
  return {
    ...deps,
    pause: () => write({ kind: "fleet-pause", target: "fleet", failure: switchFailure, note: switchShortRow(true) }, () => deps.pause()),
    resume: () => write({ kind: "fleet-resume", target: "fleet", failure: switchFailure, note: switchShortRow(false) }, () => deps.resume()),
    cancelActive: ({ jobId }: any) => write({ kind: "cancel-active", target: jobId, failure: cancelFailure }, () => deps.cancelActive({ jobId })),
    cancelHeld: ({ jobId }: any) => write({ kind: "cancel-held", target: jobId, failure: cancelFailure }, () => deps.cancelHeld({ jobId })),
    // Issue #646: the steer push, kind `steer`, its row naming the job and the message id (`steerAuditTarget`) and
    // carrying the message's sha256 (`afterDigest`), never its text.
    ...(typeof deps.steer === "function" ? { steer: (plan: any) => write({ kind: "steer", target: steerAuditTarget(plan?.jobId, plan?.id), afterDigest: plan?.digest ?? null, failure: steerFailure }, () => deps.steer(plan)) } : {}),
  };
}

/** A steer push's failure (issue #646): the refusal it names (`gone`, `closed`, `full`, ...) or Valkey out of reach. */
function steerFailure(res: any): string | null {
  if (typeof res?.refusal === "string" && res.refusal !== "") return res.refusal;
  if (typeof res?.invalid === "string" && res.invalid !== "") return res.invalid;
  if (res?.unreachable !== undefined) return "Valkey could not be reached";
  if (res?.ok !== true) return "the message was not accepted";
  return null;
}

/**
 * The footer note after a `t`/`T` (issue #646): what became of the message, never its text. The id, mode and state
 * are host-chosen; a refusal can quote what Valkey or the inbox said, so it is scrubbed.
 */
function steerNote(res: any): string {
  if (res?.ok === true) return `${res.mode === "followUp" ? "follow-up" : "steer"} ${cellOf(res.id)} queued for ${cellOf(res.jobId)}: the worker writes it into the run, and the console's run page shows its state`;
  const why = steerFailure(res);
  return `message not sent: ${cellOf(why ?? "unknown")}`;
}

/**
 * Whether a pause or resume result (`killSwitchSet`'s shape) switched over a set of queues that may be short on any
 * Valkey (issue #964, `switchListShort`).
 */
function switchedShort(res: any): boolean {
  return (Array.isArray(res?.results) ? res.results : []).some((r: any) => switchListShort(r?.res));
}

/**
 * The reason of the second `ok` row a pause or resume that landed over a set of queues that may be short gets (issue
 * #964, `auditedWrite`'s `note`), or null. index.ts gives the `/dispatch pause` and `resume` command's row the same.
 */
export function switchShortRow(paused: boolean) {
  return (res: any): string | null => (switchedShort(res) ? switchShortNote(paused, shortCauseOfResults(res)) : null);
}

/**
 * Why a pause or resume result's set of queues may be short (issue #1035, `switchShortCause`), over every Valkey of
 * its `results`: a read that got no answer, or one Valkey answered with an error, by its key and code.
 */
function shortCauseOfResults(res: any): any {
  return switchShortCause((Array.isArray(res?.results) ? res.results : []).map((r: any) => r?.res));
}

/**
 * A pause or resume result's failure: a refusal it carries (`{ refused }`, the kill switch's two-Valkey disagreement on
 * a resume, or `{ invalid }`), or a Valkey in its `results` (`killSwitchSet`'s shape, which the fleet reader returns
 * since issue #642) it could not reach, whole or half. Undefined, or results that all landed, is a switch that landed.
 * index.ts judges the tools' and the command's kill-switch audit rows by it too, so the panel has one rule.
 */
export function switchFailure(res: any): string | null {
  if (typeof res?.refused === "string" && res.refused !== "") return res.refused;
  if (typeof res?.invalid === "string" && res.invalid !== "") return res.invalid;
  const bad = (Array.isArray(res?.results) ? res.results : []).filter((r: any) => r?.res?.unreachable);
  if (bad.length === 0) return null;
  // EVERY Valkey that failed is said (issue #842), a lost answer first: with the first failure alone, one Valkey that
  // could not be reached hid a pause that was sent to the other and may have been made there.
  const words = bad.map((r: any) => {
    const at = r.shown ?? "the deployment's Valkey";
    const short = switchListShort(r.res);
    const cause = switchShortCause(r.res);
    const lost = switchUnconfirmed(r.res.partial, short, cause);
    if (lost !== null) return { lost: true, text: `${lost} on ${at}` };
    return { lost: false, text: r.res.partial ? `${short ? switchShortLead(cause) : ""}FAILED at ${r.res.partial.failed} on ${at}, so the deployment is half switched` : `could not reach the queue at ${at}` };
  });
  return [...words.filter((w: any) => w.lost), ...words.filter((w: any) => !w.lost)].map((w: any) => w.text).join("; ");
}

/**
 * A part-way switch with a queue whose pause or resume is not known to have been made (issue #842, the read model's
 * `partial.unconfirmed`: sent and not answered, or its queue not connected within the step, which may still send it):
 * `short` (the registry or the scan was not read whole, issue #964) first, saying the list itself may be missing a
 * queue, then the queues not known, since that is what an operator must look at, then those Valkey answered with an
 * error after the script may have run, with what each reads now (`partial.errored`, issue #1014, or that it may have
 * partly applied where its read back was answered with an error too, issue #1041), then those that did
 * not change, those a resume never tried and those known switched, the console confirm's. Null for a switch that lost
 * no answer and had no such error. Queue names only. The `/dispatch pause` and `resume` command says the same
 * (`switchCommandLost`). `cause` (issue #1035, `switchShortCause`) is why the list may be short: the lead names the
 * read Valkey answered with an error and what its code's class supports (`switchShortLead`).
 */
export function switchUnconfirmed(partial: any, short = false, cause: any = null): string | null {
  const names = (list: any): string[] => (Array.isArray(list) ? list.map(String) : []);
  const unconfirmed = names(partial?.unconfirmed);
  // Issue #1014: a queue Valkey answered with an error after its script may have run is not known either way, so it is
  // said as what it reads now, read back, never as not switched; or as possibly partly applied where Valkey answered its
  // read back with an error too (issue #1041, `reads` "unknown").
  const errored = (Array.isArray(partial?.errored) ? partial.errored : []).filter((e: any) => typeof e?.queue === "string" && SWITCH_ERRORED_READS.includes(e.reads));
  if (unconfirmed.length === 0 && errored.length === 0) return null;
  const refused = names(partial?.refused);
  const notTried = names(partial?.notTried);
  const heads = [
    ...(unconfirmed.length > 0 ? [`NOT CONFIRMED for ${unconfirmed.join(", ")}: the switch may or may not have been made there`] : []),
    ...(errored.length > 0 ? [`ANSWERED WITH AN ERROR for ${errored.map(switchErroredQueue).join(", ")}`] : []),
  ];
  return `${short ? switchShortLead(cause) : ""}${heads.join("; ")}${refused.length > 0 ? `; not switched: ${refused.join(", ")}` : ""}${notTried.length > 0 ? `; not tried: ${notTried.join(", ")}` : ""}; known switched: ${names(partial?.done).join(", ") || "none"}`;
}

/**
 * The `/dispatch pause` and `resume` command's line for one Valkey whose switch lost an answer (issue #842), or null
 * for one that lost none: `at` is " at <url>" when the command names more than one Valkey, else empty.
 */
export function switchCommandLost(paused: boolean, at: string, res: any): string | null {
  const lost = switchUnconfirmed(res?.partial, switchListShort(res), switchShortCause(res));
  return lost === null ? null : `${paused ? "pause" : "resume"}${at}: ${lost}`;
}

/**
 * The `/dispatch pause` and `resume` command's line for one Valkey whose switch stopped part-way with no lost answer (a
 * queue refused, or a loop that stopped), led by the clause that the list of queues may be short where it may (issue
 * #964), as the panel's note and the lost-answer line are.
 */
export function switchCommandHalf(paused: boolean, at: string, res: any): string {
  const verb = paused ? "paused" : "resumed";
  const done = Array.isArray(res?.partial?.done) ? res.partial.done.map(String).join(", ") : "";
  return `${switchListShort(res) ? switchShortLead(switchShortCause(res)) : ""}${verb} ${done}${at} but FAILED at ${String(res?.partial?.failed ?? "-")}: the deployment is half ${verb}`;
}

/** A cancel result's failure: a refusal, or no worker acknowledging (nothing changed). */
function cancelFailure(res: any): string | null {
  if (typeof res?.invalid === "string" && res.invalid !== "") return res.invalid;
  if (typeof res?.refused === "string" && res.refused !== "") return res.refused;
  if (res?.timeout) return "no worker acknowledged";
  return null;
}

/**
 * The footer note for a pause or resume: why it was refused or failed (a half switched deployment is the one outcome
 * this switch exists to prevent, so it is said, never left to the next snapshot), the two Valkeys a pause switched when
 * this process's and the deployment's disagree, a switch that landed over a set of queues that may be short (issue
 * #964: the next snapshot's paused flags would show only the queues it knew, all switched), or null for a switch that
 * simply landed (the next snapshot's paused flag says that). Scrubbed: a refusal can quote a URL or a reason another
 * process wrote.
 */
export function switchNote(verb: string, res: any): string | null {
  const why = switchFailure(res);
  if (why !== null) {
    const refused = typeof res?.refused === "string" || typeof res?.invalid === "string";
    return `${verb} ${refused ? "refused" : "failed"}: ${scrubControl(why)}`;
  }
  const said = [
    ...(typeof res?.disagreement === "string" && res.disagreement !== "" ? [`${scrubControl(res.disagreement)}: ${verb}d both`] : []),
    ...(switchedShort(res) ? [`${verb}d the fleet, but ${switchShortNote(verb === "pause", shortCauseOfResults(res))}`] : []),
  ];
  return said.length > 0 ? said.join("; ") : null;
}

/**
 * The dashboard overlay component. `deps` is the one injection seam: production defaults to a real
 * `createDashboardDeps(paths)` (one queue + one redis for the panel's lifetime); tests pass a canned
 * `fetchSnapshot` and `pause`/`resume`/`dispose` spies and never touch Redis. The first fetch fires
 * immediately so the panel is populated before the first interval tick; every fetch requests a re-render.
 */
export function makeDashboard({
  paths,
  done,
  tui,
  theme,
  intervalMs = REFRESH_MS,
  deps = createDashboardDeps(paths),
  // Issue #647, part 2: `/dispatch chat <run>` for a LIVE run opens the overlay straight on that job's LIVE_TAIL (the
  // run's active job: its own id, or the #645 recovery job its run goes on as). Esc then lands on the LIST with the
  // cursor on the ACTIVE row when it is that job, where `t` and `T` steer it. A value outside the run-id charset is
  // ignored, and the overlay opens on the LIST as always.
  initialTail = null,
}: any = {}) {
  // The overlay-only color styler, bound to pi's injected theme (null in tests -> plain, same geometry).
  // The ascii opt-in rides the same resolved paths as panel.mjs' setGlyphs funnel, so PI_DISPATCH_ASCII=1
  // degrades the overlay frame and the panel primitives TOGETHER -- half-ASCII output was the pending gap
  // the old comment here deferred (issue #54's works-in-ASCII acceptance is what landed it).
  const styler = makeStyler(theme, { ascii: paths?.asciiGlyphs === true });
  let snapshot: any = null;
  let fetching = false;
  let disposed = false;
  let interval: any = null;
  // In-component view machine: LIST is the framed panel with the interactive run list; RUN_DETAIL is the
  // single-record dump; LIVE_TAIL tails a running job's `.log` inside the overlay. `selected` is the list
  // cursor; `detailRun` is the record captured on Enter.
  let view = "LIST";
  let watchInfo: any = null;
  let readingWatch = false;
  let selected = 0;
  let detailRun: any = null;
  // REQ-RESURRECTABLE-SANDBOX: whether the run opened in RUN_DETAIL still has a retained workspace, read
  // ONCE on entry through the injected seam rather than on every tick -- the answer changes at worker boot,
  // not per second, and this module does no I/O of its own.
  let detailSandbox: any = null;
  // Issue #662: the run opened in RUN_DETAIL, when its record says its run went on as a #645 recovery
  // (`recovery-enqueued`): `{ jobId, as }`, `as` the recovery job's id once `progressOfRun` has answered with one, else
  // null. Read once on entry like the sandbox state, never per tick; `continuesSeq` drops an answer for a run the pane
  // has already left.
  let detailContinues: { jobId: string; as: string | null } | null = null;
  let continuesSeq = 0;
  let detailTrigger: any = null; // the trigger opened in TRIGGER_DETAIL (its display record + file index)
  // LIVE_TAIL state, held here in dedicated component fields keyed only by the id-only `activeJobId`. The
  // raw `.log` bytes in `tail` are PII-bearing and untrusted: they live here and reach the TUI overlay via
  // render() alone -- never `snapshot`, never a shared renderer, never `sendMessage` (INT-RUN-HISTORY-FILE-CONTRACT).
  let tailJobId: any = null;
  let tail: any = null;
  let tailTop = 0;
  // Follow mode: the tail opens pinned to the BOTTOM (the newest lines are what the view is opened for)
  // and stays pinned as the log grows. Scrolling up pauses following; scrolling back to the bottom
  // re-arms it. The footer names the state, so a paused tail cannot masquerade as a live one.
  let tailFollow = true;
  // LIVE_TAIL search: `tailSearchInput` is the open `/` line input (null when closed), `tailQuery` the
  // armed case-insensitive substring (null when none), `tailMatchLine` the absolute index of the current
  // match in the tail. They live beside the other tail fields and reset with them on Esc-to-LIST; the
  // query only ever matches over the same held `tail` bytes the view already renders, so search adds no
  // new surface for the untrusted log to reach.
  let tailSearchInput: any = null;
  let tailQuery: any = null;
  let tailMatchLine: any = null;
  // LIVE_TAIL's TRANSCRIPT source (issue #643): the run's live transcript stream, read through `deps.tailTranscript`
  // from `tailCursor` on each tick, so a refresh fetches only what is new. The entries are agent-written text, with the
  // same posture as the `.log` bytes above: they live in these fields and reach the overlay through render() alone.
  // `tailStreaming` latches once `deps.transcriptMeta` has said the run has a stream; until then each tick asks again
  // and the view shows this host's `.log` (or why there is none). `tailEnded` is the `end` entry's outcome. `tailGen`
  // numbers each opening, so a read that lands after Esc or after another job's tail opened is dropped, never appended
  // to the wrong run's transcript. `tailHost` is the host the snapshot says runs the job, for the `.log` fallback's
  // "this run is on host X". `tailWrapped` memoizes the wrapped lines by width and `tailVersion`.
  let tailStreaming = false;
  let tailEntries: any[] = [];
  let tailCursor: string | null = null;
  let tailEnded: string | null = null;
  let tailStreamNote: string | null = null;
  let tailVersion = 0;
  let tailGen = 0;
  let tailHost: string | null = null;
  let tailWrapped: any = null;
  const openTail = (jobId: string) => {
    tailJobId = jobId;
    tail = null;
    tailTop = 0;
    tailFollow = true;
    tailStreaming = false;
    tailEntries = [];
    tailCursor = null;
    tailEnded = null;
    tailStreamNote = null;
    tailVersion += 1;
    tailGen += 1;
    tailWrapped = null;
    tailHost = activeHostOf(snapshot, jobId);
    view = "LIVE_TAIL";
  };
  // One tick's tail read: the transcript stream when the run has one, else this host's `.log` (today's tail).
  const readTail = async () => {
    const jobId = tailJobId;
    const gen = tailGen;
    const current = () => gen === tailGen && view === "LIVE_TAIL" && !disposed;
    tailHost = activeHostOf(snapshot, jobId) ?? tailHost;
    if (typeof deps?.tailTranscript === "function") {
      if (!tailStreaming && typeof deps?.transcriptMeta === "function") {
        const meta = await deps.transcriptMeta(jobId);
        if (!current()) return;
        if (meta?.exists === true) tailStreaming = true;
      }
      if (tailStreaming) {
        // Pages until the stream has nothing new, the end entry, or TAIL_PAGES_MAX pages: opening a long run reads its
        // retained 2,000 entries in one tick instead of 200 a second, and the lines kept are the last TAIL_LINES anyway.
        for (let page = 0; page < TAIL_PAGES_MAX && tailEnded === null; page++) {
          const res = await deps.tailTranscript(jobId, tailCursor);
          if (!current()) return;
          if (!Array.isArray(res?.entries)) {
            tailStreamNote = scrubControl(String(res?.unreachable ?? res?.invalid ?? "no answer"));
            break;
          }
          tailStreamNote = null;
          if (res.entries.length > 0) {
            tailEntries = [...tailEntries, ...res.entries].slice(-TAIL_LINES);
            tailVersion += 1;
          }
          if (typeof res.next === "string") tailCursor = res.next;
          if (res.ended === true) tailEnded = typeof res.outcome === "string" && res.outcome !== "" ? res.outcome : "unknown";
          if (res.entries.length < TRANSCRIPT_PAGE) break;
        }
        tail = { stream: true, entries: tailEntries, version: tailVersion, ended: tailEnded, note: tailStreamNote, lines: tail?.stream ? tail.lines : [] };
        return;
      }
    }
    if (deps.tailLog) {
      const res = await deps.tailLog({ jobId, lines: TAIL_LINES, host: tailHost });
      if (!current()) return;
      tail = res && typeof res === "object" && res.missing && typeof deps?.tailTranscript === "function" ? { ...res, noStream: true } : res;
    } else {
      tail = { missing: true, noStream: true };
    }
  };
  // RUN_DETAIL's transient clipboard acknowledgment: set by y/Y, cleared by the NEXT handleInput or
  // refresh, so it renders for exactly the frames between two inputs -- simple and test-observable.
  let copiedNote: any = null;
  // The active runs-list ordering (`o` cycles RUN_SORTS); named in the runs divider so the list is never
  // silently re-ordered.
  let runSort = "time";
  // TRIGGER_DETAIL: `x` armed a y/n confirm rendered in the frame's own footer, so the question costs a
  // keystroke rather than a dispose/reopen cycle of the whole overlay. Only the `y` closes the overlay,
  // carrying `confirmed: true` so the command loop does not ask the same question twice.
  let pendingDelete = false;
  // LIST/HELD_LIST cancel confirm (issue #287), the pendingDelete pattern with one addition: the armed
  // TARGET is stored at arm time -- jobId plus which door answers it -- so a snapshot refresh between the
  // question and the `y` cannot retarget the confirm onto a different job. `actionNote` carries the
  // cancel's outcome; unlike `copiedNote` it must SURVIVE refresh() (the active ack can take 10s of
  // polling, several ticks), so it clears on the next input instead. `heldSelected` is HELD_LIST's cursor.
  let pendingCancel: any = null; // { jobId, kind: "active" | "held", target? } | null
  // The ACTIVE row's message input (issue #646, keys `t` steer and `T` follow-up): `{ jobId, mode, input }` while open.
  // Like `pendingCancel`, the job is captured when the key is pressed, so a snapshot refresh while the operator types
  // cannot send the message to a different job. The typed text lives here and in the plan alone, never in a note.
  let steerInput: any = null;
  let actionNote: any = null;
  let heldSelected = 0;
  // The PARKED view (issue #641, key `k`): its cursor over the snapshot's `parked` rows, the note Enter leaves when the
  // run's record cannot be opened, and `parkedSeq`, which numbers each by-id read so an answer that lands after a cursor
  // move, a second Enter or a reopening `k` is never drawn (after Esc, the view check drops it). `detailFrom` is the
  // view RUN_DETAIL returns to on Esc: PARKED when opened from it.
  let parkedSelected = 0;
  let parkedNote: any = null;
  let parkedSeq = 0;
  let detailFrom = "LIST";
  // The PROJECTS view (issue #499 part C): its cursor, and the spend read ONCE on entry through the injected
  // `projectsInfo` seam (the month's fold by project; index.ts does the records scan), never per tick. `runProject`
  // filters the runs list: ALL_RUNS for every run, null for runs recorded under no project, or a project id.
  let projectsSelected = 0;
  let projectsInfo: any = null;
  // The VENUES view's cursor (issue #712), over BACKENDS' venues: the selected one's properties are drawn below the list.
  let venuesSelected = 0;
  let runProject: any = ALL_RUNS;
  // The ALLOCATION view (issue #504 part C, key `b`): the envelope and the applied split, read through the injected
  // `allocationInfo` seam when the view opens and again after a revert, never per tick (index.ts holds the Valkey and
  // file reads). `allocSelected` is the history cursor; `pendingRevert` the history ROW captured when `r` armed the
  // in-frame y/n, so a reload between the question and the `y` cannot retarget it; `allocNote` the revert's outcome.
  let allocInfo: any = null;
  let allocSelected = 0;
  let pendingRevert: any = null;
  let allocNote: any = null;
  const loadAllocation = async () => {
    try {
      allocInfo = typeof deps?.allocationInfo === "function" ? await deps.allocationInfo() : { unwired: true };
    } catch (err: any) {
      allocInfo = { unreachable: err?.message ?? String(err) };
    }
    tui?.requestRender?.();
  };
  // The HOSTS view (issue #599, key `u`): the 7-day capacity report, read through the injected `capacityInfo` seam when
  // the view opens and when `u` is pressed in it, never per tick (index.ts holds the Valkey and file reads); the live
  // lines come from the tick's own registry rows. AT MOST ONE READ IS IN FLIGHT (`capRead`): a `u` while one runs waits
  // for that one rather than starting another, so pressing Esc and `u` over a slow mirror cannot stack reads. `capSeq`
  // numbers each request, so an answer that lands after Esc is never drawn, and only the latest request draws it.
  let capInfo: any = null;
  let capSeq = 0;
  let capRead: Promise<any> | null = null;
  const loadCapacity = async () => {
    const seq = ++capSeq;
    if (!capRead) {
      // BOUNDED HERE TOO. `readCapacity` bounds its own Valkey reads, but a read that never settles (a wedged file read,
      // a seam that forgot a bound) would otherwise hold `capRead` for the panel's life, and every later `u` would join
      // it. Past `CAPACITY_READ_BOUND_MS` the view says the history did not answer and the next `u` starts a fresh read;
      // the abandoned one is left to settle into nothing. The timer is a seam so a test need not wait 30 s.
      const setTimer = typeof deps?.setTimer === "function" ? deps.setTimer : setTimeout;
      const clearTimer = typeof deps?.clearTimer === "function" ? deps.clearTimer : clearTimeout;
      let timer: any = null;
      const bound = new Promise<any>((resolve) => {
        timer = setTimer(() => resolve({ timedOut: true }), CAPACITY_READ_BOUND_MS);
        timer?.unref?.();
      });
      const read = (async () => {
        try {
          const res = typeof deps?.capacityInfo === "function" ? await deps.capacityInfo({ window: "7d" }) : { unwired: true };
          return res && typeof res === "object" ? res : { unreachable: "no answer" };
        } catch (err: any) {
          return { unreachable: err?.message ?? String(err) };
        }
      })();
      capRead = Promise.race([read, bound]).finally(() => {
        clearTimer(timer);
        capRead = null;
      });
    }
    const res = await capRead;
    // VENUES counts as HOSTS here (issue #712): it is opened from HOSTS and Esc returns there, so a read that lands while
    // it is open is the one HOSTS shows next. Dropping it left HOSTS "reading" forever with no read running.
    if (seq !== capSeq || disposed || (view !== "HOSTS" && view !== "VENUES")) return;
    capInfo = res;
    tui?.requestRender?.();
  };
  const readContinues = (record: any) => {
    const seq = ++continuesSeq;
    detailContinues = null;
    if (record?.reason !== "recovery-enqueued" || typeof record?.jobId !== "string") return;
    // Known to continue from the record alone; the recovery job's id follows when the read answers with one.
    const jobId = record.jobId;
    detailContinues = { jobId, as: null };
    if (typeof deps?.progressOfRun !== "function") return;
    void Promise.resolve()
      .then(() => deps.progressOfRun(jobId, record))
      .then(
        (got: any) => {
          if (seq !== continuesSeq || disposed) return;
          const as = typeof got?.continuesAs === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(got.continuesAs) ? got.continuesAs : null;
          detailContinues = { jobId, as };
          tui?.requestRender?.();
        },
        () => {},
      );
  };
  const readWatch = async () => {
    if (readingWatch) return;
    readingWatch = true;
    try {
      if (!deps.watch) { watchInfo = { unavailable: true }; return; }
      const rules = await deps.watch.listRules();
      const findings = await Promise.all(rules.slice(0, 20).map(async (rule: any) => ({ rule, findings: await deps.watch.listFindings(rule.id, { limit: 20 }) })));
      watchInfo = { rules: findings };
    } catch { watchInfo = { unavailable: true }; }
    finally { readingWatch = false; if (!disposed) tui?.requestRender?.(); }
  };

  const refresh = async () => {
    if (fetching || disposed) return;
    fetching = true;
    copiedNote = null; // the copy note is one-frame-transient: any refresh outdates it

    try {
      snapshot = await deps.fetchSnapshot();
      if (view === "WATCH") await readWatch();
      // Stamp WHEN this data was fetched, and render that rather than reading the wall clock mid-paint.
      // The header's clock used to be `new Date()` inside the renderer, which made the same snapshot
      // render two different frames either side of a second boundary -- issue #293's own class, and it
      // had already produced a real intermittent failure. Fetch time is also the more honest number: the
      // panel repaints on keystrokes, and a clock that ticks on keypress claims a freshness the data
      // does not have.
      if (snapshot && typeof snapshot === "object") snapshot.fetchedAt = deps.now ? deps.now() : Date.now();
      // The ACTIVE row's phase NAME (issue #644): one GET for the one job the row shows, through the injected seam. The
      // name is the model's words, so it is held on THIS panel's copy of the snapshot alone (the panel is the
      // operator's), never on the fleet snapshot lists and `/api/state` are drawn from. Caught on its own: a failed read
      // costs the name, never the tick.
      if (snapshot && typeof snapshot === "object" && typeof snapshot.activeJobId === "string" && typeof deps?.progress === "function") {
        const jobId = snapshot.activeJobId;
        // Issue #662: by the RUN id where the reader offers it, so a running recovery's row names its phase too.
        const got = typeof deps?.progressOfRun === "function" ? await Promise.resolve(deps.progressOfRun(jobId, null)).then((r: any) => r?.progress ?? null).catch(() => null) : await Promise.resolve(deps.progress(jobId)).catch(() => null);
        snapshot.activePhase = { jobId, name: phaseNameOf(got) };
      }
      // Only while the tail view is open, and only through the injected capability, re-read the tail keyed
      // by the id-only `tailJobId`. `await` unwraps a synchronous return too. The bytes stay in `tail`.
      if (view === "LIVE_TAIL" && tailJobId && (deps.tailLog || typeof deps?.tailTranscript === "function")) {
        // Caught on its own: a tail seam that throws costs the tail a note, never the snapshot this tick just read.
        await readTail().catch((err: any) => {
          tailStreamNote = scrubControl(String(err?.message ?? err));
        });
      }
    } catch (err: any) {
      snapshot = { unreachable: err?.message ?? String(err) };
    } finally {
      fetching = false;
      tui?.requestRender?.();
    }
  };

  const act = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch {
      // A failed pause/resume surfaces as the next snapshot's paused state; never crash the overlay.
    }
    await refresh();
  };

  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
    try {
      await deps.dispose();
    } catch {
      // best-effort teardown
    }
  };

  if (typeof initialTail === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(initialTail)) openTail(initialTail);

  interval = setInterval(() => void refresh(), intervalMs);
  interval?.unref?.(); // never keep the process alive on the poll timer alone (dispose still clears it)
  void refresh();

  const component = {
    render(width: number): string[] {
      // Clamp the cursor here so a rows list that shrank between ticks can never leave `selected` pointing
      // past the end. `rows` spans the optional ACTIVE row plus the run records.
      const rows = buildRows(snapshot, runSort, runProject);
      if (selected > rows.length - 1) selected = Math.max(0, rows.length - 1);
      // Clamp the tail scroll so a shrinking log can never scroll past the end; follow mode instead pins
      // the window to the bottom of every fresh tail.
      if (view === "LIVE_TAIL") {
        // The transcript's entries become lines HERE, at the width this frame draws, so a resize re-wraps what is held;
        // memoized by width and version, so a frame that changes neither does no work. The scroll keys read the same
        // `tail.lines`, so scrolling counts the lines drawn.
        if (tail?.stream) {
          const inner = framedAt(width) ? Math.trunc(width) - 4 : null;
          if (!tailWrapped || tailWrapped.inner !== inner || tailWrapped.version !== tail.version) {
            tailWrapped = { inner, version: tail.version, lines: transcriptLines(tail.entries, inner, styler) };
          }
          tail = { ...tail, lines: tailWrapped.lines };
        }
        const len = Array.isArray(tail?.lines) ? tail.lines.length : 0;
        const maxTop = Math.max(0, len - TAIL_VIEWPORT);
        tailTop = tailFollow ? maxTop : Math.min(Math.max(0, tailTop), maxTop);
      }
      return renderPanel(snapshot, width, {
        view,
        watchInfo,
        selected,
        detailRun,
        detailTrigger,
        tailJobId,
        tail,
        tailTop,
        tailFollow,
        tailAvailable: typeof deps?.tailLog === "function" || typeof deps?.tailTranscript === "function",
        tailSearchInput,
        tailQuery,
        tailMatchLine,
        detailSandbox,
        detailContinues,
        sandboxAvailable: typeof deps?.launchSandbox === "function",
        pendingDelete,
        pendingCancel,
        steerInput,
        actionNote,
        heldSelected,
        parkedSelected,
        parkedNote,
        runSort,
        runProject,
        projectsSelected,
        projectsInfo,
        allocInfo,
        allocSelected,
        pendingRevert,
        allocNote,
        capInfo,
        venuesSelected,
        copiedNote,
        copyAvailable: typeof deps?.copyText === "function",
        // Height through the injected seam, read per frame (a resize changes it): null (seam absent, or
        // stdout not a TTY) means the collapse budget stays off and the panel composes exactly as before.
        terminalRows: typeof deps?.terminalRows === "function" ? deps.terminalRows() : null,
      }, styler);
    },
    invalidate(): void {
      // No cached render state to clear; the TUI redraws from render().
    },
    handleInput(data: string): void {
      // Whatever key arrives next outdates the copy acknowledgment; y/Y below set a fresh one AFTER this
      // line, so the note lives for exactly the renders between two inputs. The cancel note follows the
      // same rule from the input side (refresh deliberately leaves it alone).
      copiedNote = null;
      actionNote = null;
      if (view === "WATCH") {
        if (matchesKey(data, "escape")) { view = "LIST"; tui?.requestRender?.(); }
        return;
      }
      if (view === "LIST" && (data === "z" || data === "Z")) {
        view = "WATCH";
        watchInfo = null;
        void readWatch();
        tui?.requestRender?.();
        return;
      }
      // The armed cancel confirm eats every key first (the pendingDelete discipline: y confirms, n/Esc
      // stand down, anything buffered is inert). It can only be armed in LIST or HELD_LIST -- every key
      // that would leave either view is inert while the question is up -- and the guard keeps a stale
      // flag from ever eating a detail view's keys.
      if (pendingCancel && (view === "LIST" || view === "HELD_LIST")) {
        if (data === "y" || data === "Y") {
          const target = pendingCancel;
          pendingCancel = null;
          void act(async () => {
            try {
              const res = target.kind === "held" ? await deps.cancelHeld?.({ jobId: target.jobId }) : await deps.cancelActive?.({ jobId: target.jobId });
              actionNote = cancelNote(res);
            } catch (err: any) {
              // act() swallows to protect the overlay; the note is how the operator still learns.
              // SCRUBBED here rather than in the two footers that render it (issue #367): `cancelNote` two
              // functions down already scrubs every value it interpolates, and this sibling did not, which
              // is the same "one field with a belt beside two without one" shape the issue is about. The
              // message is a thrown Error's, and `requestCancel` is not wrapped, so an ioredis rejection
              // reaches here verbatim.
              actionNote = err?.valkeyMayStillRun ? "cancel not confirmed: it may or may not have been made" : `cancel failed: ${cellOf(err?.message ?? String(err))}`;
            }
          });
          tui?.requestRender?.();
          return;
        }
        if (data === "n" || data === "N" || matchesKey(data, "escape")) {
          pendingCancel = null;
          tui?.requestRender?.();
        }
        return;
      }
      // The open message input (issue #646) takes every key, the LIVE_TAIL search's discipline: a printable byte joins
      // the text and never fires a LIST key. Esc stands down with nothing sent; Enter plans (free: a refusal is said
      // and nothing is written) and then pushes through the audited write.
      if (steerInput && view === "LIST") {
        if (matchesKey(data, "escape")) {
          steerInput = null;
          tui?.requestRender?.();
          return;
        }
        if (data === "\r" || data === "\n") {
          const { jobId, mode, input } = steerInput;
          const text = input.value();
          steerInput = null;
          if (text.trim() === "") {
            actionNote = "message not sent: it is empty";
            tui?.requestRender?.();
            return;
          }
          void act(async () => {
            try {
              const planned = await deps.planSteer({ jobId, text, mode });
              if (!planned?.plan) {
                actionNote = `message not sent: ${cellOf(planned?.refusal ?? "it could not be planned")}`;
                return;
              }
              actionNote = steerNote(await deps.steer(planned.plan));
            } catch (err: any) {
              actionNote = `message not sent: ${cellOf(err?.message ?? String(err))}`;
            }
          });
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "backspace")) steerInput.input.backspace();
        else if (matchesKey(data, "left")) steerInput.input.left();
        else if (matchesKey(data, "right")) steerInput.input.right();
        else if (matchesKey(data, "home")) steerInput.input.home();
        else if (matchesKey(data, "end")) steerInput.input.end();
        else if (!data.startsWith("\x1b") && data >= " ") steerInput.input.insert(data);
        else return;
        tui?.requestRender?.();
        return;
      }
      if (view === "RUN_DETAIL") {
        // Escape backs out to the list only; it never closes the overlay or disposes the held clients.
        if (matchesKey(data, "escape")) {
          view = detailFrom;
          detailFrom = "LIST";
          detailSandbox = null;
          continuesSeq++;
          detailContinues = null;
          tui?.requestRender?.();
          return;
        }
        // ←/→ walk the run records in place: post-mortems are read in sequence, and Esc-arrow-Enter per
        // record is the tax this removes. The LIST cursor follows, so Esc lands on the run being read.
        if (matchesKey(data, "left") || matchesKey(data, "right")) {
          const rows = buildRows(snapshot, runSort, runProject);
          const i = rows.findIndex((r) => r.kind === "run" && r.record?.jobId && r.record.jobId === detailRun?.jobId);
          if (i === -1) return;
          const step = matchesKey(data, "left") ? -1 : 1;
          const next = rows[i + step];
          if (!next || next.kind !== "run") return;
          detailRun = next.record;
          // Same one-read-on-entry rule as Enter: sandbox state through the injected seam, never per tick.
          detailSandbox = typeof deps?.sandboxInfo === "function" ? deps.sandboxInfo({ jobId: detailRun?.jobId }) : null;
          readContinues(detailRun);
          selected = i + step;
          tui?.requestRender?.();
          return;
        }
        // `b` re-opens this run's sandbox as a shell (REQ-RESURRECTABLE-SANDBOX).
        //
        // Launched IN PLACE, unlike TRIGGER_DETAIL's `e`/`x`, which resolve the overlay so ctx.ui dialogs
        // can run after it closes. This needs the opposite: the LIVE `tui`, because handing the terminal to
        // an interactive container means suspending pi's own render loop and input handling for the
        // duration and restoring them after. `stop()`/`start()` are pi's designed pair for exactly that --
        // it uses them itself to launch $EDITOR -- and `requestRender(true)` forces the full redraw that
        // an external program's output has invalidated.
        //
        // The spawn itself is the injected `launchSandbox`; this module holds the tui and nothing else.
        if (data === "b" || data === "B") {
          if (typeof deps?.launchSandbox !== "function" || !detailRun?.jobId) return;
          if (detailSandbox && detailSandbox.retained === false) return; // nothing to open; the view says so
          void (async () => {
            tui?.stop?.();
            try {
              await deps.launchSandbox({ jobId: detailRun.jobId });
            } catch {
              // A failed launch must not leave the panel suspended -- the `finally` is the whole guarantee.
            } finally {
              tui?.start?.();
              tui?.requestRender?.(true);
            }
          })();
          return;
        }
        // OSC 52 copy, bound only while the seam is wired (the terminal write lives in index.ts beside
        // tailLog). `y` takes the job id -- the handle every other command keys off -- and `Y` the
        // browsable target URL when the record's forge yields one (github only; see targetUrl). Both are
        // operator-initiated, id-only strings; the acknowledgment rides the footer until the next input.
        if ((data === "y" || data === "Y") && typeof deps?.copyText === "function") {
          const text = data === "y" ? detailRun?.jobId : targetUrl(detailRun);
          if (!text) return; // nothing to copy: inert, no note
          // SCRUBBED on the way OUT, and this is the one path where that is not about the terminal
          // (issue #337). `copyText` base64s into OSC-52, which the payload cannot break, but the
          // terminal decodes it into the operator's system CLIPBOARD: a carriage return inside a job id
          // then SUBMITS a line when it is pasted at a shell prompt. The bytes leave the panel here, so
          // this is the last place that can decline to hand them over.
          deps.copyText(scrubControl(String(text)));
          copiedNote = `copied ${data === "y" ? "job id" : "target url"}`;
          tui?.requestRender?.();
          return;
        }
        // Every other key (including q/p/r) is inert in the detail view.
        return;
      }
      if (view === "TRIGGER_DETAIL") {
        // Read-only trust-model view. `e` edits the flow via the command loop's dialogs; `x` arms an
        // in-frame y/n whose `y` alone closes the overlay with the delete action (carrying `confirmed`,
        // so the command loop does not ask the same question twice); Esc backs out to the list.
        if (pendingDelete) {
          if (data === "y" || data === "Y") {
            void dispose().finally(() => done({ action: "deleteTrigger", index: detailTrigger?.index, confirmed: true }));
            return;
          }
          // An explicit decline (or Esc) stands down; every other key is inert while the question is up,
          // so a buffered keystroke cannot answer it by accident.
          if (data === "n" || data === "N" || matchesKey(data, "escape")) {
            pendingDelete = false;
            tui?.requestRender?.();
          }
          return;
        }
        if (matchesKey(data, "escape")) {
          view = "LIST";
          detailTrigger = null;
          tui?.requestRender?.();
          return;
        }
        if (data === "e" || data === "E") {
          void dispose().finally(() => done({ action: "editTrigger", index: detailTrigger?.index }));
          return;
        }
        if (data === "x" || data === "X") {
          pendingDelete = true;
          tui?.requestRender?.();
          return;
        }
        return;
      }
      if (view === "FAILED") {
        // A static read-only list (issue #289): Esc backs out; everything else is inert. No scroll --
        // FAILED_LIMIT rows is the same floor the held section takes, and redis-cli holds the rest.
        if (matchesKey(data, "escape")) {
          view = "LIST";
          tui?.requestRender?.();
        }
        return;
      }
      if (view === "ALLOCATION") {
        // The allocation view (issue #504 part C). With a revert armed, the question eats every key: `y` reverts to the
        // CAPTURED row (writer operator-revert, through the worker's own `revert`: no interval, no step, still a
        // compare-and-set), `n` or Esc stands down. Otherwise Esc backs out, the arrows move the history cursor, and
        // `r` arms the question on the cursor's row when that row carries a split to go back to.
        const rows: any[] = Array.isArray(allocInfo?.alloc?.log) ? allocInfo.alloc.log : [];
        if (pendingRevert) {
          if (data === "y" || data === "Y") {
            const target = pendingRevert;
            pendingRevert = null;
            void (async () => {
              try {
                const res = typeof deps?.revertAllocation === "function" ? await deps.revertAllocation({ target }) : { outcome: "refused", reason: "no revert wired" };
                allocNote = revertNote(res);
              } catch (err: any) {
                allocNote = err?.valkeyMayStillRun === true ? "revert not confirmed: Valkey took it and did not answer, so it may or may not have been made" : `revert failed: ${cellOf(err?.message ?? String(err))}`;
              }
              await loadAllocation();
            })();
            tui?.requestRender?.();
            return;
          }
          if (data === "n" || data === "N" || matchesKey(data, "escape")) {
            pendingRevert = null;
            tui?.requestRender?.();
          }
          return;
        }
        allocNote = null;
        if (matchesKey(data, "escape")) {
          view = "LIST";
          allocInfo = null;
          allocSelected = 0;
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "up")) {
          allocSelected = Math.max(0, allocSelected - 1);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "down")) {
          allocSelected = Math.min(Math.max(0, rows.length - 1), allocSelected + 1);
          tui?.requestRender?.();
          return;
        }
        if (data === "r" || data === "R") {
          const row = rows[allocSelected];
          if (!row) return;
          if (!revertible(row)) {
            allocNote = "this row holds no split to go back to";
            tui?.requestRender?.();
            return;
          }
          pendingRevert = row;
          tui?.requestRender?.();
        }
        return;
      }
      if (view === "HOSTS") {
        // Read-only (issue #599): Esc backs out and drops the report; `u` reads the 7 days again, keeping the report on
        // screen, marked, until the new one lands; every other key is inert, like FAILED.
        if (matchesKey(data, "escape")) {
          view = "LIST";
          capInfo = null;
          capSeq++;
          tui?.requestRender?.();
          return;
        }
        if (data === "u" || data === "U") {
          capInfo = capInfo?.report ? { ...capInfo, refreshing: true } : { loading: true };
          void loadCapacity();
          tui?.requestRender?.();
          return;
        }
        // `v` opens the VENUES view (issue #712) from here, where the hosts are; Esc there comes back. The report stays
        // held, and a read still running when `v` is pressed lands while VENUES is open (`loadCapacity` accepts it there),
        // so coming back costs no second read and never finds HOSTS waiting on a read that was dropped.
        if (data === "v" || data === "V") {
          view = "VENUES";
          tui?.requestRender?.();
        }
        return;
      }
      if (view === "VENUES") {
        // Read-only (issue #712): a cursor over the venues; Esc backs out to HOSTS. Every other key is inert.
        const count = venuesView(snapshot?.hostBudgets).venues.length;
        if (matchesKey(data, "escape")) {
          view = "HOSTS";
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "up")) {
          venuesSelected = Math.max(0, venuesSelected - 1);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "down")) {
          venuesSelected = Math.min(Math.max(0, count - 1), venuesSelected + 1);
          tui?.requestRender?.();
        }
        return;
      }
      if (view === "PROJECTS") {
        // The projects view (issue #499 part C): a cursor over the projects and the "(no project)" row; Enter filters
        // the runs list to the cursor's project (Enter on the filtered one clears it) and backs out to the list, where
        // the runs divider names the filter. Esc backs out unchanged; everything else is inert.
        const rows = projectRows(snapshot, projectsInfo);
        if (projectsSelected > rows.length - 1) projectsSelected = Math.max(0, rows.length - 1);
        if (matchesKey(data, "escape")) {
          view = "LIST";
          projectsInfo = null;
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "up")) {
          projectsSelected = Math.max(0, projectsSelected - 1);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "down")) {
          projectsSelected = Math.min(Math.max(0, rows.length - 1), projectsSelected + 1);
          tui?.requestRender?.();
          return;
        }
        if (data === "\r" || data === "\n") {
          const row = rows[projectsSelected];
          if (!row) return;
          runProject = runProject === row.key ? ALL_RUNS : row.key;
          view = "LIST";
          projectsInfo = null;
          tui?.requestRender?.();
        }
        return;
      }
      if (view === "PARKED") {
        // The parked inbox (issue #641): read-only, a cursor over the snapshot's `parked` rows. Enter opens the cursor
        // row's run in RUN_DETAIL, whose Esc returns here; Esc backs out to the list; everything else is inert. Answering
        // is not a key here: the run waits for a reply on its issue (issue #642 adds actions).
        const rows: any[] = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
        if (parkedSelected > rows.length - 1) parkedSelected = Math.max(0, rows.length - 1);
        parkedNote = null;
        // Esc leaves the view, and a by-id answer that lands after it is dropped by the `view` check alone; every way
        // back to PARKED (`k`, or RUN_DETAIL's Esc after an Enter) numbers a new read, which the `seq` check then holds.
        if (matchesKey(data, "escape")) {
          view = "LIST";
          parkedSelected = 0;
          tui?.requestRender?.();
          return;
        }
        // A cursor move abandons a by-id read still in flight, so a slow answer cannot open a row the cursor has left.
        if (matchesKey(data, "up")) {
          parkedSeq++;
          parkedSelected = Math.max(0, parkedSelected - 1);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "down")) {
          parkedSeq++;
          parkedSelected = Math.min(Math.max(0, rows.length - 1), parkedSelected + 1);
          tui?.requestRender?.();
          return;
        }
        if (data === "\r" || data === "\n") {
          const jobId = rows[parkedSelected]?.jobId;
          if (typeof jobId !== "string" || jobId === "") return;
          const open = (record: any) => {
            detailRun = record;
            detailFrom = "PARKED";
            // The Enter rule on the LIST: sandbox state read once on entry, through the seam.
            detailSandbox = typeof deps?.sandboxInfo === "function" ? deps.sandboxInfo({ jobId: record?.jobId }) : null;
            readContinues(record);
            view = "RUN_DETAIL";
            tui?.requestRender?.();
          };
          // The snapshot's own runs first (no read); a parked run older than those 50 is read by id when the deps
          // carry the reader's `runById`, and otherwise the row is all there is, which the note says.
          const known = (Array.isArray(snapshot?.runs) ? snapshot.runs : []).find((r: any) => r?.jobId === jobId);
          if (known) {
            parkedSeq++;
            open(known);
            return;
          }
          if (typeof deps?.runById !== "function") {
            parkedNote = "this run is older than the runs list, and this panel cannot read it by id";
            tui?.requestRender?.();
            return;
          }
          const seq = ++parkedSeq;
          parkedNote = "reading the run...";
          tui?.requestRender?.();
          void (async () => {
            let res: any;
            try {
              res = await deps.runById(jobId);
            } catch (err: any) {
              res = { unreachable: err?.message ?? String(err) };
            }
            if (seq !== parkedSeq || disposed || view !== "PARKED") return;
            if (res?.record && typeof res.record === "object") {
              parkedNote = null;
              open(res.record);
              return;
            }
            // "No record" only where the reader says both places were read and hold none (`missing`); any other answer
            // (a read that failed, a shape this panel does not know) is a run that could not be read.
            parkedNote = res?.invalid ? `the run id is not readable (${cellOf(res.invalid)})` : res?.missing === true ? "no record of this run on this host or in the mirror" : `the run could not be read (${cellOf(res?.unreachable ?? res?.unreadable ?? "no answer the panel can read")})`;
            tui?.requestRender?.();
          })();
        }
        return;
      }
      if (view === "HELD_LIST") {
        // The held drill-in (issue #287): rows are the snapshot's own PII-free projections (target,
        // label, waited), a cursor, and `x` arming the shared cancel confirm on the CURSOR row's stored
        // id. Esc backs out to the list; everything else is inert.
        const rows = Array.isArray(snapshot?.held?.rows) ? snapshot.held.rows : [];
        if (heldSelected > rows.length - 1) heldSelected = Math.max(0, rows.length - 1);
        if (matchesKey(data, "escape")) {
          view = "LIST";
          heldSelected = 0;
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "up")) {
          heldSelected = Math.max(0, heldSelected - 1);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "down")) {
          heldSelected = Math.min(Math.max(0, rows.length - 1), heldSelected + 1);
          tui?.requestRender?.();
          return;
        }
        if (data === "x" || data === "X") {
          const row = rows[heldSelected];
          if (!row?.jobId) return;
          pendingCancel = { jobId: row.jobId, kind: "held", target: row.target ?? row.jobId };
          tui?.requestRender?.();
          return;
        }
        return;
      }
      if (view === "LIVE_TAIL") {
        // The `/` search input is the innermost layer, routed BEFORE every view key: a printable byte
        // must land in the query, never fire a scroll or view key.
        if (tailSearchInput) {
          if (matchesKey(data, "escape")) {
            // Esc closes the SEARCH -- input and armed query together -- one layer above the view's own
            // Esc-to-LIST below, matching the pop-one-layer discipline everywhere else in the overlay.
            tailSearchInput = null;
            tailQuery = null;
            tailMatchLine = null;
            tui?.requestRender?.();
            return;
          }
          if (data === "\r" || data === "\n") {
            // Enter closes the input keeping the query armed; an empty query arms nothing.
            const q = tailSearchInput.value();
            tailQuery = q.length > 0 ? q : null;
            if (tailQuery === null) tailMatchLine = null;
            tailSearchInput = null;
            tui?.requestRender?.();
            return;
          }
          if (matchesKey(data, "backspace")) tailSearchInput.backspace();
          else if (matchesKey(data, "left")) tailSearchInput.left();
          else if (matchesKey(data, "right")) tailSearchInput.right();
          else if (matchesKey(data, "home")) tailSearchInput.home();
          else if (matchesKey(data, "end")) tailSearchInput.end();
          else if (!data.startsWith("\x1b") && data >= " ") tailSearchInput.insert(data);
          else return; // any other control sequence is inert while the search is up
          tui?.requestRender?.();
          return;
        }
        // Escape pops ONE layer: an armed query first, the view second. Backing out to the list drops the
        // held tail bytes AND the search state; scroll keys move the window. Every other key is inert.
        // This view never closes the overlay or disposes the held clients.
        if (matchesKey(data, "escape")) {
          if (tailQuery !== null) {
            tailQuery = null;
            tailMatchLine = null;
            tui?.requestRender?.();
            return;
          }
          view = "LIST";
          // Back on the ACTIVE row when the tail was that job's (it is where Enter or `l` opened it from, and where
          // `/dispatch chat`'s `t`/`T` steer it), so the steer keys apply to the run just watched. When that job is no
          // longer the ACTIVE row (it ended while watched, or another job is active now), the cursor goes on NO row
          // (-1: no key acts until an arrow picks one) with a note saying so: left where it was, or at the top, it could
          // rest on another job's ACTIVE row, and the `t` meant for the run just watched would steer that one.
          {
            const at = buildRows(snapshot, runSort, runProject).findIndex((r) => r.kind === "active" && r.jobId === tailJobId);
            if (at >= 0) selected = at;
            else {
              selected = -1;
              if (snapshot) actionNote = `${cellOf(String(tailJobId))} is no longer the active run; use the arrows to pick a row`;
            }
          }
          tailJobId = null;
          tail = null;
          tailTop = 0;
          tailFollow = true;
          tailSearchInput = null;
          tailMatchLine = null;
          // The transcript goes with the view: nothing of it outlives the tail, and a read still in flight is dropped.
          tailGen += 1;
          tailStreaming = false;
          tailEntries = [];
          tailCursor = null;
          tailEnded = null;
          tailStreamNote = null;
          tailWrapped = null;
          tui?.requestRender?.();
          return;
        }
        if (data === "/") {
          // Seeded with the armed query (empty when none), so reopening the bar refines rather than
          // restarts; Enter re-arms whatever it says.
          tailSearchInput = makeLineInput(tailQuery ?? "");
          tui?.requestRender?.();
          return;
        }
        // Scrolling up pauses follow mode at the current window; reaching the bottom again re-arms it.
        const len = Array.isArray(tail?.lines) ? tail.lines.length : 0;
        const maxTop = Math.max(0, len - TAIL_VIEWPORT);
        // With a query armed, n/N jump to the next/previous matching line (wrapping). A matched jump is
        // manual scrolling in every way that matters, so it suspends follow exactly as the arrows do; with
        // no match there is nothing to jump to and the footer already says `no match`.
        if ((data === "n" || data === "N") && tailQuery !== null) {
          const all = Array.isArray(tail?.lines) ? tail.lines : [];
          const matches = tailMatches(all, tailQuery);
          if (matches.length === 0) return;
          const from = tailMatchLine === null ? tailTop : tailMatchLine;
          tailMatchLine =
            data === "n"
              ? matches.find((i) => i > from) ?? matches[0]
              : [...matches].reverse().find((i) => i < from) ?? matches[matches.length - 1];
          tailFollow = false;
          tailTop = Math.min(tailMatchLine, maxTop);
          tui?.requestRender?.();
          return;
        }
        if (matchesKey(data, "up")) {
          tailFollow = false;
          tailTop = Math.max(0, tailTop - 1);
          tui?.requestRender?.();
        } else if (matchesKey(data, "down")) {
          tailTop = Math.min(maxTop, tailTop + 1);
          if (tailTop >= maxTop) tailFollow = true;
          tui?.requestRender?.();
        } else if (matchesKey(data, "pageUp")) {
          tailFollow = false;
          tailTop = Math.max(0, tailTop - TAIL_VIEWPORT);
          tui?.requestRender?.();
        } else if (matchesKey(data, "pageDown")) {
          tailTop = Math.min(maxTop, tailTop + TAIL_VIEWPORT);
          if (tailTop >= maxTop) tailFollow = true;
          tui?.requestRender?.();
        }
        return;
      }
      if (matchesKey(data, "escape") || data === "q" || data === "Q") {
        void dispose().finally(() => done(undefined));
        return;
      }
      if (data === "\r" || data === "\n") {
        const rows = buildRows(snapshot, runSort, runProject);
        const row = rows[selected];
        if (!row) return;
        if (row.kind === "trigger") {
          // The instructions text is captured HERE, from the snapshot the record came from (issue #482). Read
          // at render time from the LIVE snapshot by index, a trigger deleted or moved while this pane was
          // open handed the pane its new occupant's words under the old record's header.
          detailTrigger = { record: row.trigger, index: row.index, instructions: snapshot?.triggerInstructions?.[row.index] ?? null };
          pendingDelete = false;
          view = "TRIGGER_DETAIL";
          tui?.requestRender?.();
        } else if (row.kind === "active") {
          // Opening the tail: fire an immediate fetch so the first frame carries the tail, not the next tick.
          openTail(row.jobId);
          void refresh();
        } else {
          detailRun = row.record;
          detailFrom = "LIST";
          // One read on entry, through the seam whose fs access lives in index.ts.
          detailSandbox = typeof deps?.sandboxInfo === "function" ? deps.sandboxInfo({ jobId: row.record?.jobId }) : null;
          readContinues(row.record);
          view = "RUN_DETAIL";
          tui?.requestRender?.();
        }
        return;
      }
      // `l` -- the footer's logs key: jump straight to the live tail when a job is running (the same path
      // Enter takes on the ACTIVE row); inert otherwise, because there is no log to open.
      if (data === "l" || data === "L") {
        if (!snapshot?.activeJobId) return;
        openTail(snapshot.activeJobId);
        void refresh();
        return;
      }
      // `i` -- the insights page (issue #181): analytics live on the operator console's spend screen, so the key
      // resolves the overlay with a done-action, index.ts shows the console's address between overlays (the
      // addTrigger route -- no dep seam here, no TUI suspend bracket), and the panel reopens.
      if (data === "i" || data === "I") {
        void dispose().finally(() => done({ action: "openInsights" }));
        return;
      }
      // Tab jumps between the two section heads (triggers <-> runs) instead of arrowing through every row.
      if (data === "\t") {
        const rows = buildRows(snapshot, runSort, runProject);
        if (rows.length === 0) return;
        const trgCount = (snapshot?.triggers?.triggers ?? []).length;
        selected = selected < trgCount && trgCount < rows.length ? trgCount : 0;
        tui?.requestRender?.();
        return;
      }
      // `o` cycles the runs-list order; the runs divider names the active one, so the list is never
      // silently re-ordered. Sorting reads the records already in the snapshot -- no re-read.
      if (data === "o" || data === "O") {
        runSort = RUN_SORTS[(RUN_SORTS.indexOf(runSort) + 1) % RUN_SORTS.length];
        tui?.requestRender?.();
        return;
      }
      // CRUD (operator-typed, live via the reload watchers): add a trigger, or edit the limits/settings.
      // Both close the overlay with an action the command loop drives via ctx.ui dialogs, then reopen.
      if (data === "a" || data === "A") {
        void dispose().finally(() => done({ action: "addTrigger" }));
        return;
      }
      if (data === "s" || data === "S") {
        void dispose().finally(() => done({ action: "editSettings" }));
        return;
      }
      if (data === "w" || data === "W") {
        void dispose().finally(() => done({ action: "managePauses" }));
        return;
      }
      if (data === "m" || data === "M") {
        void dispose().finally(() => done({ action: "manageLimits" }));
        return;
      }
      // `f` opens the FAILED drill-in (issue #289) -- the section's divider names it; inert when the
      // failed set is empty or unreadable, the `h` rule below.
      if (data === "f" || data === "F") {
        const rows = Array.isArray(snapshot?.failed?.rows) ? snapshot.failed.rows : [];
        if (rows.length === 0) return;
        view = "FAILED";
        tui?.requestRender?.();
        return;
      }
      // `h` opens the HELD drill-in (issue #287) -- the section's divider names it. Inert when nothing is
      // held, exactly as `l` is inert with no active job: a view of an empty list answers no question.
      if (data === "h" || data === "H") {
        const rows = Array.isArray(snapshot?.held?.rows) ? snapshot.held.rows : [];
        if (rows.length === 0) return;
        heldSelected = 0;
        view = "HELD_LIST";
        tui?.requestRender?.();
        return;
      }
      // `b` opens the ALLOCATION view (issue #504 part C): `p` and `r` are pause and resume here, and `c`/`g` stay dead
      // for the removed views. The split is read once, here, through the injected seam, and again after a revert.
      if (data === "b" || data === "B") {
        allocSelected = 0;
        pendingRevert = null;
        allocNote = null;
        allocInfo = { loading: true };
        view = "ALLOCATION";
        void loadAllocation();
        tui?.requestRender?.();
        return;
      }
      // `j` opens the PROJECTS view (issue #499 part C) -- the runs divider names it. Not `g`: that was the removed graph
      // view's key, pinned inert so an old habit opens nothing. The spend is read once, here,
      // through the injected seam; a panel wired without one shows the projects and their members without spend.
      if (data === "j" || data === "J") {
        projectsSelected = 0;
        try {
          projectsInfo = typeof deps?.projectsInfo === "function" ? deps.projectsInfo({ hosts: Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : [] }) : null;
        } catch (err: any) {
          projectsInfo = { unreachable: err?.message ?? String(err) };
        }
        view = "PROJECTS";
        tui?.requestRender?.();
        return;
      }
      // `k` opens the PARKED view (issue #641), the parked inbox the console's /parked page shows: its LIST section names
      // the key when something is parked. It opens on an empty inbox too, which then says so: unlike `h` and `f`, a
      // parked run is the one an operator comes looking for, and "none" is the answer. Not `p` (pause) or `a` (add);
      // `k` is the free letter of parKed.
      if (data === "k" || data === "K") {
        parkedSelected = 0;
        parkedNote = null;
        parkedSeq++;
        view = "PARKED";
        tui?.requestRender?.();
        return;
      }
      // `u` opens the HOSTS view (issue #599) -- the runs divider names it, as it names `j`. The report of the last 7 days
      // is read here, through the injected seam, and again on `u` in the view; the live lines are the snapshot's.
      // `h` is the held view's, so the key is `u` (use); not `c` or `g`, the removed views' keys, which stay inert.
      if (data === "u" || data === "U") {
        capInfo = { loading: true };
        view = "HOSTS";
        void loadCapacity();
        tui?.requestRender?.();
        return;
      }
      // `x` on the ACTIVE row arms the cancel confirm (issue #287). Only there: a run row is history and
      // a trigger row already has its own delete behind Enter. The armed jobId is captured HERE.
      if (data === "x" || data === "X") {
        const row = buildRows(snapshot, runSort, runProject)[selected];
        if (row?.kind !== "active" || !row.jobId) return;
        pendingCancel = { jobId: row.jobId, kind: "active" };
        tui?.requestRender?.();
        return;
      }
      // `t` (steer) and `T` (follow-up) on the ACTIVE row open the message input (issue #646, REQ-STEER-RUNNING-JOB).
      // The two cases are two keys on purpose, unlike every other letter here: the mode is the one choice the message
      // needs, and a second prompt for it would cost a keystroke on every message. Only on the ACTIVE row, and only
      // when the panel is wired to send; a run that is not steer-armed says so rather than opening an input whose
      // message the inbox would refuse.
      if (data === "t" || data === "T") {
        const row = buildRows(snapshot, runSort, runProject)[selected];
        if (row?.kind !== "active" || !row.jobId || typeof deps?.planSteer !== "function" || typeof deps?.steer !== "function") return;
        if (row.steer !== true) {
          actionNote = "t and T send a message only to a steer-armed run (its trigger sets run.steer); this one is not";
          tui?.requestRender?.();
          return;
        }
        // Issue #712: armed is not open. The inbox opens once the run's loop starts on a venue and image that can deliver,
        // so an input here would only lead to the planner's refusal; the run page's Inbox panel says which cause it is.
        if (row.steerOpen !== true) {
          actionNote = "inbox closed: not started, ended, or venue can't deliver";
          tui?.requestRender?.();
          return;
        }
        steerInput = { jobId: row.jobId, mode: data === "T" ? "followUp" : "steer", input: makeLineInput("") };
        tui?.requestRender?.();
        return;
      }
      if (matchesKey(data, "up")) {
        selected = Math.max(0, selected - 1);
        tui?.requestRender?.();
        return;
      }
      if (matchesKey(data, "down")) {
        selected = Math.min(Math.max(0, buildRows(snapshot, runSort, runProject).length - 1), selected + 1);
        tui?.requestRender?.();
        return;
      }
      // Issue #642: a pause or resume that did not land (the kill switch's refusal, or the audit log that could not be
      // written) is said in the footer note; one that landed shows as the next snapshot's paused flag, as before.
      if (data === "p" || data === "P") {
        void act(async () => {
          actionNote = switchNote("pause", await deps.pause());
        });
        return;
      }
      if (data === "r" || data === "R") {
        void act(async () => {
          actionNote = switchNote("resume", await deps.resume());
        });
      }
    },
    dispose,
  };
  return component;
}

/** Split a renderer's multi-line string into the per-line array a `box` section expects. */
function toLines(text: string): string[] {
  return String(text).split("\n");
}

/**
 * One meter per spend window whose cap the admin can read (the overlay sets it). The day meter always shows
 * (parity with the single-window panel); week/month meters show only when their overlay cap is set. Each
 * meter's state comes from the worker's own `windowState`, so the bar's amber/red marker cannot drift from
 * what `reserveBudget` enforces. `meter` renders "? (worker env cap)" for a window with no readable cap, so a
 * missing overlay cap degrades in place rather than guessing a denominator, and says where the cap lives. Not read
 * from the env (issue #507 looked): with no deployment pointer the env the panel sees is pi's own, not the worker's,
 * so a number from it, or the worker's default of 25 when it sets none, would be a guess.
 */
function budgetMeters(budget: any, settings: any, width: number): string[] {
  const overlay = settings?.overlay ?? {};
  const pct = Number.isInteger(overlay.softHoldPct) ? overlay.softHoldPct : null;
  const specs = [
    { key: "day", cap: overlay.dailyCap, always: true },
    { key: "week", cap: overlay.weeklyCap, always: false },
    { key: "month", cap: overlay.monthlyCap, always: false },
  ];
  const out: string[] = [];
  for (const s of specs) {
    if (!s.always && !Number.isInteger(s.cap)) continue;
    const reserved = Number(budget?.[s.key] ?? 0);
    const state = Number.isInteger(s.cap) ? windowState(reserved, s.cap, pct) : "ok";
    out.push(meter(reserved, s.cap, width, state));
  }
  return out;
}

/**
 * Compose the monochrome framed panel from the last snapshot alone, reusing the slash-command renderers so
 * the panel and the commands cannot drift. A null snapshot is the pre-first-fetch loading state; a snapshot
 * carrying `unreachable` degrades the whole panel to one line rather than a wall of empty sections. A width
 * that is missing, non-finite, or below `MIN_WIDTH` degrades to unframed plain lines; a sane width frames
 * the same content with `box`, its inner column count driving every meter and clip.
 */
function renderPanel(snapshot: any, width: number, state: any, styler: any): string[] {
  // THE SECOND HALF OF THE GATE. `frame`'s `padVisible` holds every framed body line and footer; this holds
  // the rest -- every pane title, every hint row, and the whole UNFRAMED degrade, which returns bare array
  // elements and never goes near `frame()`. One pass over the finished lines, so a pane added later cannot
  // opt out of it by forgetting a belt. It is a no-op on a line that is already clean, and it never touches
  // the styler's own SGR.
  const lines = renderPanelLines(snapshot, width, state, styler).map((l) => scrubKeepingStyle(String(l)));
  // AND THE DEGRADE HONOURS ITS WIDTH (issue #403). Below MIN_WIDTH the frame is dropped and the lines were
  // returned as they were built -- except the run rows, which are bounded to their own fixed 24-column pane.
  // So one render held rows cut to that pane beside section headers, settings lines and hints running past
  // the width the caller asked for: 28 of 59 lines over it at `render(4)`, the widest at 52 columns. A
  // layout promise that holds on one branch of an `if` is the same shape as the logs viewer's (#399), which
  // this file already fixed. (The live tail's unframed branch had no clip at all, and its own comment said
  // so: "an unframed pane has no width to clip to". It has one now.)
  //
  // ONLY WHEN THERE IS A WIDTH TO HONOUR. The degrade is also what a MISSING or non-finite width gets, and
  // there the right answer is to leave the lines alone rather than invent a number -- `clip(x, NaN)` would
  // return the empty string and blank the pane, which is the trap the logs viewer hit.
  //
  // `clipData` is safe here because this path is MONOCHROME: measured under a real theme, zero of its 59
  // lines carry an SGR sequence, because the degrade's own branches strip colour before returning. A test
  // pins that. What would happen otherwise is worse than losing colour, which is how a first version of
  // this comment put it: `clipData` substitutes the ESC and leaves the rest of the sequence VISIBLE, so a
  // coloured degrade would print `[31m` as text AND charge four phantom columns against the width. The
  // answer then is an ANSI-aware cut, not this one.
  //
  // The width is a COLUMN count under issue #401: `clipData` cuts through the one table in `panel.mjs`, so
  // this branch is right about CJK, fullwidth and combining content for the same reason the framed pane is.
  const w = degradeWidth(width);
  return w === null ? lines : lines.map((l) => clipData(l, w));
}

/** The one place the framed/unframed decision is spelled, so the gate above and `renderPanelLines` agree. */
function framedAt(width: number): boolean {
  return Number.isFinite(width) && Math.trunc(width) >= MIN_WIDTH;
}

/**
 * The width a DEGRADED render must fit, or `null` when there is none to fit.
 *
 * The truncation lives here rather than at the call site, which is the other half of what `framedAt` is
 * for: centralising only the COMPARISON left `Math.trunc` spelled twice, and a review pass showed that
 * splitting them is invisible -- `Math.round(7.9)` frames nothing and clips to 8, so 25 lines sit one
 * column over the width the framing decision used, and `Math.round(0.5)` clips every line to a single
 * ellipsis where the rule says leave them alone.
 */
function degradeWidth(width: number): number | null {
  if (framedAt(width) || !Number.isFinite(width)) return null;
  const w = Math.trunc(width);
  return w > 0 ? w : null;
}

function renderPanelLines(snapshot: any, width: number, state: any, styler: any): string[] {
  const { view, selected, detailRun, detailTrigger, tailJobId, tail, tailTop, tailFollow, tailAvailable, tailSearchInput, tailQuery, tailMatchLine, detailSandbox, detailContinues, sandboxAvailable, pendingDelete, pendingCancel, steerInput, actionNote, heldSelected, runSort, copiedNote, copyAvailable, terminalRows } = state;
  const runProject = "runProject" in (state ?? {}) ? state.runProject : ALL_RUNS;
  const framed = framedAt(width);
  const inner = Math.trunc(width) - 4;
  const title = "pi-dispatch";

  if (view === "WATCH") {
    const info = state.watchInfo;
    const lines = !info ? ["Reading watch findings..."] : info.unavailable ? ["The watch store could not be read. Try again."] : info.rules.length === 0 ? ["No watch rules configured."] : info.rules.flatMap(({ rule, findings }: any) => [`${rule.id}: ${rule.source} (${Number.isSafeInteger(Number(rule.summary?.suppressed ?? 0)) ? Number(rule.summary?.suppressed ?? 0) : 0} suppressed, ${Number.isSafeInteger(Number(rule.summary?.capped ?? 0)) ? Number(rule.summary?.capped ?? 0) : 0} capped)`, ...findings.slice(0, 10).map((f: any) => `  ${f.fingerprint}: ${f.count} events, ${f.status}${f.runId ? `, run ${f.runId}` : ""}`)]);
    if (!framed) return ["Watch", "", ...lines, "", "Esc back"];
    return frame(styler, { title: "Watch", width: Math.trunc(width), lines, footer: "Esc back" });
  }

  if (view === "TRIGGER_DETAIL") {
    const t = detailTrigger?.record;
    const detailTitle = `trigger · ${scrubControl(String(t?.type ?? "?"))}`;
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const sched = cronSchedInfo(t, snapshot);
    const lines = renderTriggerDetail(t, framed ? dw - 4 : 24, styler, sched, snapshot?.stagedPackages, snapshot?.fetchedAt, detailTrigger?.instructions, snapshot?.overlayMcp, snapshot?.secretBundles ?? null, snapshot?.defaultBackend ?? null);
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", pendingDelete ? "delete this trigger? y/n" : "e edit · x delete · esc back"];
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer: triggerDetailHints(dw - 4, styler, pendingDelete) });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "RUN_DETAIL") {
    // The pane's own TITLE is built from a record id and reaches the terminal through `frame`, whose
    // `clipPlain` CLIPS but does not strip. Scrubbed for the same reason every line under it is.
    // Scrubbed HERE and not only in `clipPlain`, which is a correction of last round's correction. The
    // strip moved into `clipPlain` so every frame title would inherit it, and that is right for the
    // framed path -- but a title has TWO consumers, and the unframed degrade (`width` under 8, or not a
    // finite number) returns it as a bare array element without going near `frame()`. Both consumers
    // now hold the property, and `clipPlain` keeps its own strip as the belt for any future caller.
    const detailTitle = `run ${scrubControl(String(detailRun?.jobId ?? "-"))}`;
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const allRuns = Array.isArray(snapshot?.runs) ? snapshot.runs : [];
    const canOpen = Boolean(sandboxAvailable && detailSandbox?.retained);
    const canCopy = Boolean(copyAvailable);
    const continues = detailContinues !== null && detailContinues.jobId === detailRun?.jobId ? detailContinues : null;
    const lines = renderRunDetail(detailRun, framed ? dw - 4 : 24, styler, allRuns, detailSandbox, continues);
    if (!framed) {
      const bits = ["←→ prev/next"];
      if (canOpen) bits.push("b sandbox");
      if (canCopy) bits.push("y copy");
      bits.push("esc back");
      return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", (copiedNote ? `${copiedNote} · ` : "") + bits.join(" · ")];
    }
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer: runDetailHints(dw - 4, styler, canOpen, canCopy, copiedNote) });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "LIVE_TAIL") {
    return renderLiveTail({ snapshot, framed, width, tailJobId, tail, tailTop, tailFollow, tailAvailable, tailSearchInput, tailQuery, tailMatchLine, styler });
  }

  if (view === "FAILED") {
    // The failed drill-in (issue #289): the snapshot's own projected rows, whole. Same PII posture as
    // the section -- the projection's key-set pin is what keeps `.data` structurally out of reach.
    const failed = snapshot?.failed ?? {};
    const rows: any[] = Array.isArray(failed.rows) ? failed.rows : [];
    const total = rows.length + (Number(failed.more) || 0);
    const detailTitle = `failed · ${total} in the queue`;
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    // Retention honesty in the header: the two job classes age out differently (`FAILED_KEPT_TEXT`), so a uniform
    // claim would be false for half the rows.
    const lines = [
      styler.cell(FAILED_KEPT_TEXT, iw, { color: "dim" }),
      ...(rows.length === 0 ? [styler.cell("(nothing failed)", iw)] : rows.map((r: any) => failedRow(r, iw, styler))),
    ];
    if (Number(failed.more) > 0) lines.push(styler.cell(`↓ ${failed.more} more (redis-cli holds the rest)`, iw, { color: "dim" }));
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", "esc back"];
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer: fitLine(styler.fg("accent", "esc") + " " + styler.fg("dim", "back"), iw, styler) });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "ALLOCATION") {
    // ALLOC_WIDTH, not DRILL_WIDTH (issue #507): this pane's history row is the widest line in the panel (an instant, a
    // host on a fleet, a writer, a plan id, an outcome with its reason). The frame takes up to 80 of the columns the
    // overlay is given (the overlay is 75% of the terminal, so 80 needs a terminal of 107 or more); narrower, it takes
    // what there is, like every drill-in, and a row's clip then takes the reason's tail first (see the row).
    const dw = framed ? Math.min(Math.trunc(width), ALLOC_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const { title: detailTitle, lines } = allocationView(state.allocInfo, state.allocSelected ?? 0, iw, styler);
    // The armed question is a BODY line (wrapped, never clipped: it names what a `y` does), and the footer the keys.
    const question = state.pendingRevert ? `revert to ${revertTargetName(state.pendingRevert)} as operator-revert? it skips the interval and the step` : null;
    if (question) lines.push(...wrapColumns(question, iw, styler).map((l) => styler.cell(l, iw, { color: "warning" })));
    // A revert's outcome is a body line too (issue #507), wrapped, for the question's reason: it grew the sentence that a
    // due plan may move the split again, and in the footer the clip took that sentence and the keys with it.
    else if (state.allocNote) lines.push(...wrapColumns(cellOf(state.allocNote), iw, styler).map((l) => styler.cell(l, iw, { color: "warning" })));
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", question ? "y/n" : "↑↓ select · r revert · esc back"];
    const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
    const footer = question
      ? fitLine([k("y", "revert"), k("n", "cancel")].join(styler.fg("dim", "  ·  ")), iw, styler)
      : fitLine([k("↑↓", "select"), k("r", "revert"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), iw, styler);
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "PROJECTS") {
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const { title: detailTitle, lines } = projectsView(snapshot, state.projectsInfo, state.projectsSelected ?? 0, runProject, iw, styler);
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", "↑↓ select · ↵ filter runs · esc back"];
    const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
    const footer = fitLine([k("↑↓", "select"), k("↵", "filter runs"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), iw, styler);
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "HOSTS") {
    // ALLOC_WIDTH, not DRILL_WIDTH: a host's live line and its 7-day line carry several numbers each, and a running job's
    // row an id beside its project, size and age. Narrower, the frame takes what there is and those lines wrap or clip.
    const dw = framed ? Math.min(Math.trunc(width), ALLOC_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const { title: detailTitle, lines } = hostsView(snapshot, state.capInfo, iw, styler);
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", "u refresh · v venues · esc back"];
    const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
    const footer = fitLine([k("u", "refresh"), k("v", "venues"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), iw, styler);
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "VENUES") {
    const dw = framed ? Math.min(Math.trunc(width), ALLOC_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const { title: detailTitle, lines } = venuesPanelView(snapshot, state.venuesSelected ?? 0, iw, styler);
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", "↑↓ select · esc back"];
    const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
    const footer = fitLine([k("↑↓", "select"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), iw, styler);
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "PARKED") {
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const { title: detailTitle, lines } = parkedView(snapshot, state.parkedSelected ?? 0, iw, styler);
    // The note (a by-id read in flight, or why the run cannot be opened) is a BODY line, wrapped, so its reason is
    // never the part a footer clip takes.
    if (state.parkedNote) lines.push(...wrapColumns(cellOf(state.parkedNote), iw, styler).map((l) => styler.cell(l, iw, { color: "warning" })));
    if (!framed) return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", "↑↓ select · ↵ open run · esc back"];
    const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
    const footer = fitLine([k("↑↓", "select"), k("↵", "open run"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), iw, styler);
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (view === "HELD_LIST") {
    // The held drill-in (issue #287): the section's rows with a cursor and the shared in-frame confirm.
    // Same PII posture as the section -- every cell is the worker's own projection, never a queue job.
    const held = snapshot?.held ?? {};
    const rows: any[] = Array.isArray(held.rows) ? held.rows : [];
    const total = rows.length + (Number(held.more) || 0);
    const detailTitle = `held · ${total}${held.truncated ? "+" : ""} waiting`;
    const dw = framed ? Math.min(Math.trunc(width), DRILL_WIDTH) : Math.trunc(width);
    const iw = framed ? dw - 4 : 24;
    const lines = rows.length === 0 ? [styler.cell("(nothing held)", iw)] : rows.map((r: any, i: number) => heldListRow(r, i === heldSelected, iw, styler));
    if (Number(held.more) > 0) lines.push(styler.cell(`↓ ${held.more} more`, iw, { color: "dim" }));
    if (!framed) {
      // The UNFRAMED twin of `heldListHints`, and it is the literal second half of #367 item 1: the framed
      // question gained `cellOf` and this one did not. A degrade is a width under 8 or one that is not a
      // finite number, and it returns bare array elements without going near `frame()`, so anything
      // scrubbed only inside the frame builders is unscrubbed here.
      const q = pendingCancel ? `cancel held job ${cellOf(pendingCancel.target ?? pendingCancel.jobId)}? it will never run · y/n` : (actionNote ? `${actionNote} · ` : "") + "↑↓ select · x cancel job · esc back";
      return [detailTitle, "", ...lines.map((l: string) => styler.stripAnsi(l)), "", q];
    }
    const boxed = frame(styler, { title: detailTitle, width: dw, lines, footer: heldListHints(iw, styler, pendingCancel, actionNote) });
    return centerBlock(boxed, Math.trunc(width), dw);
  }

  if (snapshot === null) {
    if (!framed) return [`${title} -- loading`, "", KEY_HINTS];
    return box({ title, sections: [{ lines: ["loading"] }], footer: KEY_HINTS, width });
  }
  if (snapshot.unreachable) {
    // Every `unreachable` on this snapshot is a CAUGHT error's `.message` (see the readers above), so it
    // is the same class as the cancel note: a thrown string, not a field this panel wrote (issue #367).
    const msg = `unreachable (${cellOf(snapshot.unreachable)})`;
    if (!framed) return [`${title} -- ${msg}`, "", KEY_HINTS];
    return box({ title, sections: [{ lines: [msg] }], footer: KEY_HINTS, width });
  }

  // LIST — the colored dashboard. Content is composed on PLAIN text (widths via styler.cell/visibleLen)
  // and colored last, so pi's ANSI-aware visibleWidth frames it correctly. `terminalRows` (the injected
  // height, when known) drives the section collapse budget in buildListLines; the degraded path below
  // stays uncollapsed -- it is already the everything-else-failed rendering.
  if (framed) {
    const lines = buildListLines(snapshot, selected, inner, styler, runSort, terminalRows, runProject);
    return frame(styler, { title, width, lines, footer: listFooter(inner, styler, pendingCancel, actionNote, steerInput) });
  }

  // Degraded (too-narrow) plain path — reuse the shared, plain renderers unframed.
  const sections = [
    {
      title: "STATUS",
      // The degraded path carries the breakdown too (review finding): the acceptance is about the
      // PANEL, not about its wide rendering, and both parts are already on the snapshot.
      lines: toLines(
        renderStatus(queueRead(snapshot), {
          heldCount: Array.isArray(snapshot.held?.rows) ? snapshot.held.rows.length + (Number(snapshot.held.more) || 0) : undefined,
          cronNext: Array.isArray(snapshot.schedulers) ? snapshot.schedulers.length : undefined,
        }),
      ),
    },
    {
      title: SPEND_TITLE.toUpperCase(),
      lines: [
        ...toLines(renderBudget({ budget: snapshot.budget, settings: snapshot.settings })),
        ...budgetMeters(snapshot.budget, snapshot.settings, 24),
      ],
    },
    // The project secret bundles (issue #704) under the triggers; "" when the file binds none, so the section is as before.
    { title: "TRIGGERS", lines: toLines([renderTriggers({ schedulers: snapshot.schedulers, triggers: snapshot.triggers }), (snapshot?.triggers?.triggers ?? []).some((t: any) => t.type === "watch") ? "z watch findings and outcomes" : "", renderSecretBundles(snapshot.secretBundles)].filter((x) => x !== "").join("\n\n")) },
    // The section TITLE carries the fleet fact, not a seventh cell in each row (issue #57, Gap 3). A cell
    // would compete with jobId and target inside one `fitLine(..., inner)` and clip silently at width 80;
    // the title answers the completeness question once rather than fifty times. Absent on a single host,
    // so that output is byte-identical.
    { title: runsTitle(snapshot) + (runProject === ALL_RUNS ? "" : ` · project ${runProject ?? "(none)"}`), lines: renderRunList(buildRows(snapshot, runSort, runProject), selected, 24) },
    { title: "SETTINGS", lines: toLines(renderSettingsView(snapshot.settings)) },
  ];
  // Scoped limits appear only when configured (the mutex needs no line) -- renderScopedLimits returns
  // null for the nothing-configured case, and a section with no lines would render an empty box.
  // The dollar counters come from the DOLLAR WINDOWS rows (issue #507), as on the framed row: this snapshot's scoped
  // read takes no dollar key, and a second read could disagree with the section beside it.
  const scopedText = renderScopedLimits({ limits: snapshot.scopedLimits, scopedBudget: snapshot.scopedBudget, projects: snapshot.projects, dollars: snapshot.dollars ?? null });
  if (scopedText) sections.splice(2, 0, { title: "SCOPED LIMITS", lines: toLines(scopedText) });
  // Held jobs appear only when something is held, for the same reason: a section with no lines renders an
  // empty box, and a deployment that never waits must look exactly as it did before the feature existed.
  // The dollar windows, after SPEND, only when one is set (issue #501, part 7).
  const dollarText = renderDollarWindows(snapshot.dollars);
  if (dollarText) sections.splice(2, 0, { title: "DOLLAR WINDOWS", lines: toLines(dollarText) });
  const heldText = renderHeldJobs({ held: snapshot.held });
  if (heldText) sections.push({ title: HELD_LABEL.toUpperCase(), lines: toLines(heldText) });
  // The parked runs (issue #641), only when one waits: the framed section's facts, plain.
  const parked: any[] = Array.isArray(snapshot.parked) ? snapshot.parked : [];
  if (parked.length > 0) sections.push({ title: `PARKED · ${parked.some((r) => isTodo(r?.question)) ? parkedCounts(parked, snapshotNow(snapshot)) : parked.length} · k view`, lines: parked.slice(0, PARKED_ON_DASHBOARD).map((r) => parkedPlain(r, snapshotNow(snapshot))).concat(parked.length > PARKED_ON_DASHBOARD ? [`${parked.length - PARKED_ON_DASHBOARD} more`] : []) });
  const plain = [title];
  for (const section of sections) plain.push(section.title, ...section.lines);
  // The degraded path carries the same armed question / outcome note the framed footer does -- a narrow
  // terminal must not hide that a y is about to stop a paid job. Unarmed and noteless stays byte-identical.
  plain.push(pendingCancel ? `cancel active job ${scrubControl(String(pendingCancel.jobId ?? "-"))}? y/n` : steerInput ? `${steerPrompt(steerInput)}${scrubControl(steerInput.input.value())} (enter send, esc cancel)` : actionNote ? `${actionNote}\n${KEY_HINTS}` : KEY_HINTS);
  return plain.join("\n\n").split("\n");
}

// ── colored LIST builders (overlay-only; every returned line is exactly `inner` visible columns) ────────

// One hue per kind so the badge column scans; issue takes a syntax color the other kinds left free, and
// not an amber one -- warning stays reserved for the risk badges appended after layout.
const KIND_COLOR: Record<string, string> = { cron: "accent", label: "syntaxType", comment: "syntaxKeyword", pull_request: "syntaxFunction", issue: "syntaxString" };
const KIND_WIDTH = 13; // fits "pull_request "

/**
 * Pad an already-colored line up to `inner` visible columns; if it overflows, clip it KEEPING its colour.
 *
 * It used to clip the PLAIN form (`styler.cell(styler.stripAnsi(line), inner)`), so every line one column
 * too wide lost all of its colour, not just its end (issue #482): the dim post-mortem printed bright, and a
 * trigger row too long for the frame printed its amber risk badges in the default colour. `clipStyled`
 * cuts through the colour instead; under PLAIN_THEME the result is byte-identical to the old branch.
 */
function fitLine(line: string, inner: number, styler: any): string {
  const vis = styler.visibleLen(line);
  if (vis === inner) return line;
  if (vis < inner) return line + " ".repeat(inner - vis);
  const cut = styler.clipStyled(line, inner);
  return cut + " ".repeat(Math.max(0, inner - styler.visibleLen(cut)));
}

/**
 * Plain text broken at spaces into lines of at most `width` COLUMNS, measured with the styler's own
 * `visibleLen` (issue #401's table, not `.length`). A word wider than `width` on its own is cut by
 * `sliceColumns`, whole characters only, rather than left to overrun: a wrap that can still emit an
 * over-wide line is a clip with extra steps. Colour is the caller's, applied per line after this.
 */
function wrapColumns(text: string, width: number, styler: any): string[] {
  const w = Math.max(1, Math.trunc(width) || 1);
  const lines: string[] = [];
  let cur = "";
  for (let word of String(text ?? "").split(" ").filter((x) => x !== "")) {
    while (styler.visibleLen(word) > w) {
      if (cur) { lines.push(cur); cur = ""; }
      // By COLUMNS, then back to the last GRAPHEME boundary inside that, through panel's own segmenter:
      // `sliceColumns` alone could stop inside a ZWJ emoji sequence, strip the joiner it ended on, and
      // start the next line with a bare U+200D. `cutUnits` returns an exact prefix, so the remainder is too.
      const head = cutUnits(word, sliceColumns(word, w).length);
      if (!head) break; // one cluster wider than the budget: emitted below, and `fitLine` clips it
      lines.push(head);
      word = word.slice(head.length);
    }
    if (!word) continue;
    const next = cur ? `${cur} ${word}` : word;
    if (!cur || styler.visibleLen(next) <= w) cur = next;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// The frame rows around a composed body -- top border, footer rule, footer, bottom border -- charged to
// the collapse budget before any section is measured. Kept beside the LIST budget because both
// frame with the same chrome.
const FRAME_CHROME_ROWS = 4;

/**
 * The pure collapse decision for the LIST budget: which sections give way when the composed panel
 * outgrows the terminal. `sections` carry `{ key, rows, keptRows, priority }`; `baseRows` is everything
 * that never collapses (frame chrome, RULE separators, the fixed blocks); collapsing a section keeps
 * `keptRows` of it -- LIST keeps the divider line. Sections
 * fold in ascending `priority`, never the `focus`ed one and never one without a priority, until the total
 * fits. A null/non-finite `availableRows` (seam absent, stdout not a TTY) collapses NOTHING, so an
 * unknown height renders byte-identically to the panel before this existed. Best-effort on purpose: when
 * everything foldable is folded the panel may still overflow, and the residue is the runs/tail viewport's
 * own already-bounded height.
 */
function collapseKeys(sections: any[], availableRows: any, focus: string | null, baseRows: number): Set<string> {
  const out = new Set<string>();
  if (!Number.isFinite(availableRows)) return out;
  let total = baseRows;
  for (const s of sections) total += s.rows;
  const order = sections
    .filter((s) => Number.isFinite(s.priority) && s.key !== focus)
    .sort((a, b) => a.priority - b.priority);
  for (const s of order) {
    if (total <= availableRows) break;
    out.add(s.key);
    total -= s.rows - s.keptRows;
  }
  return out;
}

/** Compose the colored LIST body lines (RULE marks a `├──┤` separator). With a known terminal height
 * (`availableRows` through the injected seam) sections collapse by priority until the frame fits; an
 * unknown height composes exactly the full panel it always did -- byte-identical by construction. */
function buildListLines(snapshot: any, selected: number, inner: number, styler: any, runSort = "time", availableRows: any = null, runProject: any = ALL_RUNS): any[] {
  // Triggers are selectable and come FIRST in buildRows, so a trigger's file index == its selection index.
  const trg = triggerLines(snapshot, selected, inner, styler);
  const pw = pauseLines(snapshot.pauseWindows, inner, styler, snapshot.fetchedAt);
  const sl = limitLines(snapshot.scopedLimits, snapshot.scopedBudget, inner, styler, snapshot.projects, snapshot.dollars);
  // Active + run rows follow the triggers in buildRows, so offset the selection index by the trigger count.
  const runRows = buildRows(snapshot, runSort, runProject).slice(trg.count);
  // Under a project filter (issue #499 part C) the count is of the runs shown, and the divider names the filter.
  const runCount = runRows.filter((r: any) => r.kind === "run").length;
  // The panel as an ordered section model. `head` is the divider label+meta (null for the status header),
  // `priority` the collapse order -- pause windows give way first, then settings, then triggers, then
  // spend, roughly inverse to how often an operator acts on them from this panel -- and `viewKey` the key
  // the collapsed divider names. Status and runs carry no priority: the header is the panel's one
  // constant and the runs viewport already bounds itself.
  const sections: any[] = [
    { key: "status", head: null, body: [statusHeader(queueRead(snapshot), inner, styler, snapshot.fetchedAt, supersededCount(snapshot.failed)), ...queueErrorsRow(snapshot, inner, styler), ...delayedBreakdownLine(snapshot, inner, styler)] },
    // `b split` rides this divider's meta when the deployment has an allocation envelope (issue #504 part C): the footer
    // has no headroom for another hint (`keyHints`' arithmetic), the `j projects` precedent on the runs divider.
    { key: "spend", head: [`${SPEND_TITLE.toLowerCase()} & limits`, `jobs & tokens/day · s set${snapshot.envelopeSet ? " · b split" : ""}`], body: spendLines(snapshot.budget, snapshot.settings, inner, styler, snapshot.fetchedAt), priority: 4, viewKey: "s" },
    ...dollarSection(snapshot.dollars, inner, styler),
    { key: "triggers", head: ["triggers", trg.known ? `${trg.count} standing · a add · ↵ open` : "not known"], body: [...trg.lines, ...((snapshot?.triggers?.triggers ?? []).some((t: any) => t.type === "watch") ? ["z watch findings and outcomes"] : [])], priority: 3, viewKey: "tab" },
    ...bundlesSection(snapshot.secretBundles, inner, styler),
    ...profilesSection(snapshot.secretProfiles, inner, styler),
    { key: "pauses", head: ["pause windows", `${pw.count} · w manage`], body: pw.lines, priority: 1, viewKey: "w" },
    // Priority 0: the section an operator acts on least often from the panel folds FIRST under the
    // collapse budget. The key hint lives in this divider, not the footer -- the footer's width
    // arithmetic has no headroom for another hint (its own comment), the s/o/Tab precedent.
    { key: "limits", head: ["scoped limits", `${sl.count} · m manage`], body: sl.lines, priority: 0, viewKey: "m" },
    ...heldSection(snapshot.held, inner, styler),
    ...failedSection(snapshot.failed, inner, styler),
    ...parkedSection(snapshot.parked, inner, styler, snapshotNow(snapshot)),
    // `u hosts` rides here beside `j` (issue #599 phase 3), last: a long project filter then clips the hint, never its id.
    { key: "runs", head: ["runs", `last ${runCount} · o ${runSort} · j ${runProject === ALL_RUNS ? "projects" : `project ${runProject ?? "(none)"}`} · u hosts`], body: runLines(runRows, selected - trg.count, inner, styler) },
    { key: "settings", head: ["settings", "s edit"], body: settingsLines(snapshot.settings, inner, styler), priority: 2, viewKey: "s" },
  ];
  // The cursor's section is never collapsed out from under it. Runs cannot collapse anyway; the rule is
  // stated for both so Tab-into-triggers always re-expands them on the very next frame.
  const focus = selected < trg.count ? "triggers" : "runs";
  const collapsed = collapseKeys(
    sections.map((s) => ({ key: s.key, rows: (s.head ? 1 : 0) + s.body.length, keptRows: 1, priority: s.priority })),
    availableRows,
    focus,
    FRAME_CHROME_ROWS + sections.length - 1, // chrome + one RULE between each pair of sections
  );
  const lines: any[] = [];
  sections.forEach((s, i) => {
    if (i > 0) lines.push(RULE);
    if (collapsed.has(s.key)) {
      // The divider line alone, its meta now saying what folded away and which key gets it back.
      // Only name a key when there IS one. A section can be foldable without being openable -- the held
      // section's unreachable degrade carries none -- and "(N hidden — undefined to view)" is worse than
      // saying nothing.
      lines.push(styler.divider(s.head[0], s.viewKey ? `(${s.body.length} hidden — ${s.viewKey} to view)` : `(${s.body.length} hidden)`, inner));
      return;
    }
    if (s.head) lines.push(styler.divider(s.head[0], s.head[1], inner));
    for (const l of s.body) lines.push(l);
  });
  return lines;
}

/**
 * The dollar windows (issue #501, part 7), one row per ACTIVE window: the deployment's, then each scoped-limits row's
 * (repo or folder, then model), each window day, week, month. Absent when no dollar window is set, so a deployment
 * without one renders exactly the panel it always did. Numbers, fixed tokens and the operator's own scope and model
 * names only: no record field that a job could have chosen reaches a row.
 *
 * Two sources, never blended (`dollar-windows.mjs`): the counter (spent and held, fleet-wide, what the next job is
 * admitted against) and the run records this host can read (settled, how each run settled, boundExceeded). A row
 * whose runs a record cannot name (a folder, a model) says `records n/a` rather than showing a sum of nothing.
 */
function dollarSection(dollars: any, inner: number, styler: any): any[] {
  if (!dollars) return [];
  const body: string[] = [];
  if (dollars.unreachable) body.push(styler.cell(`dollar windows unreadable (${cellOf(dollars.unreachable)})`, inner, { color: "error" }));
  // A dollar setting that does not parse: the worker refuses it, and the panel names the key rather than guess a cap.
  if (Array.isArray(dollars.invalid) && dollars.invalid.length > 0) body.push(styler.cell(`not a dollar amount: ${dollars.invalid.join(", ")}`, inner, { color: "error" }));
  const rows: any[] = Array.isArray(dollars.rows) ? dollars.rows : [];
  for (const r of rows) body.push(dollarRow(r, inner, styler));
  if (body.length === 0) return [];
  return [{ key: "dollars", priority: 4, head: ["dollar windows", "spent+held / cap · settled from records"], body }];
}

/** `$1.20`: integer micro-dollars as dollars, through the worker's own formatter. `-` for a missing number. */
function usd(micros: any): string {
  return Number.isSafeInteger(micros) && micros >= 0 ? `$${formatMicros(micros)}` : "-";
}

function dollarRow(r: any, inner: number, styler: any): string {
  const name = r.ledger === "deployment" ? "deployment" : r.ledger === "model" ? `model:${r.name ?? "-"}` : String(r.name ?? "-");
  // Amber when FULL (`dollarWindowRows`): no job at the deployment's per-job cap fits, because a reservation adds
  // that whole cap, even while the counter itself is still below the window.
  const full = r.full === true;
  const bits = [
    styler.cell(r.window ?? "-", 6, { color: "muted" }) + styler.fg("accent", cellOf(name)),
    styler.fg(full ? "warning" : "text", `${usd(r.counterMicros)}/${usd(r.capMicros)}${full ? " full" : ""}`),
  ];
  if (r.records) {
    // Fitted to 80 columns with exact micro-dollar amounts (issue #507): the amounts are the one part a reader cannot
    // round, so the words around them got shorter. `boundExceeded` is drawn only when it is above zero, amber and
    // BEFORE the settled part, because a non-zero count is the evidence that reopens the bound and a zero is the
    // normal case; the plain-text path (`renderDollarWindows`) still prints the 0. The runs are counted by basis alone
    // ("13 metered, 1 floor") when those counts add up to the runs, so the total is implied; a run with a basis this
    // panel does not know keeps the long form, "5 runs (4 metered)", which says that one run is not in a count.
    if (r.records.boundExceeded > 0) bits.push(styler.fg("warning", `boundExceeded ${r.records.boundExceeded}`));
    const b = r.records.basis ?? {};
    const runs = r.records.runs;
    const present = ["metered", "floor", "refunded", "unreserved"].filter((k) => Number(b[k]) > 0);
    const counts = present.map((k) => `${b[k]} ${k}`);
    const counted = present.reduce((n, k) => n + Number(b[k]), 0);
    const how =
      counts.length > 0 && counted === runs
        ? counts.join(", ")
        : `${runs} run${runs === 1 ? "" : "s"}${counts.length > 0 ? ` (${counts.join(", ")})` : ""}`;
    bits.push(styler.fg("dim", `settled ${usd(r.records.settledMicros)} · ${how}`));
  } else {
    bits.push(styler.fg("dim", "records n/a"));
  }
  return fitLine(bits.join(styler.fg("dim", "  ")), inner, styler);
}

/**
 * The project secret bundles (issue #704), two rows per bundle the triggers file binds: its id, then the facts every
 * surface states (project, profile and whether this deployment declares it, fork reviews, the endpoint count, the
 * triggers that opt out), and under it the variable NAMES the newest run in view received. CONDITIONAL,
 * `heldSection`'s rule: no bundle, no section, so a deployment without one renders exactly the panel it always did.
 * Collapsible beside the triggers it belongs to (priority 3, Tab opens the triggers). Nothing here is resolved:
 * `pi-dispatch doctor --secrets` does that on the host that runs the jobs.
 */
function bundlesSection(view: any, inner: number, styler: any): any[] {
  const rows: any[] = Array.isArray(view?.bundles) ? view.bundles : [];
  if (rows.length === 0) return [];
  const body: string[] = [];
  // Compact words, the console's facts shortened to fit 80 columns: the declared state is the one an operator must not
  // miss, so a profile this deployment does not serve is in capitals and red. The console spells each one out.
  const DECLARED: Record<string, string> = { env: "env", overlay: "overlay", "overlay-outside-roots": "OUTSIDE ROOTS", ambiguous: "AMBIGUOUS", "env-malformed": "ENV MALFORMED", missing: "NOT DECLARED", unseen: "env not visible" };
  for (const b of rows) {
    const ok = b.declared === "env" || b.declared === "overlay";
    const ends = Array.isArray(b.endpoints) ? b.endpoints.length : 0;
    // The triggers that opt out, by the name or the number a person calls them (`#1` is the first), never the raw 0-based index.
    const opted = Array.isArray(b.optedOut) && b.optedOut.length > 0 ? triggersCalled(b.optedOut, b).join(b.triggerNames ? ", " : " ") : "none";
    const facts = [
      `project ${b.project ?? "-"}${b.projectKnown === false ? " (not in projects.json)" : ""}`,
      `profile ${b.profile ?? "-"} (${DECLARED[b.declared] ?? "NOT DECLARED"}${b.format ? `, ${b.format}` : ""})`,
      `forks ${b.forkReviews ? "yes" : "no"}`,
      `${ends} endpoint${ends === 1 ? "" : "s"}`,
      `opt-out ${opted}`,
    ];
    body.push(fitLine(styler.fg("warning", cellOf(b.id)) + styler.fg(ok ? "dim" : b.declared === "unseen" ? "warning" : "error", `  ${cellOf(facts.join(" · "))}`), inner, styler));
    body.push(fitLine(styler.fg("dim", `  ${b.last ? cellOf(`last received: ${b.last.variables.length > 0 ? b.last.variables.join(", ") : "none"}`) : "no run in view recorded it yet"}`), inner, styler));
  }
  return [{ key: "bundles", priority: 3, viewKey: "tab", head: ["secret bundles", `${rows.length} · names only · doctor --secrets resolves`], body }];
}

/**
 * The secret profiles (issue #712): per profile its name, then its facts (`secretProfileFacts`: source, where its
 * resolver stands against PI_SECRET_RESOLVER_ROOTS on this host, the triggers and projects that use it, the last
 * resolve a run in view recorded, the live hosts that advertise it), WRAPPED under it at most three lines, the rest
 * counted. Names and words only, never a resolver path (the bundles section's rule; `/dispatch secrets list` prints the
 * paths). CONDITIONAL: no profile declared or named, no section, so such a deployment renders the panel it always did.
 */
function profilesSection(view: any, inner: number, styler: any): any[] {
  const rows: any[] = Array.isArray(view?.profiles) ? view.profiles : [];
  if (rows.length === 0) return [];
  const body: string[] = [];
  for (const p of rows) {
    const bad = p.source === "ambiguous" || p.source === "undeclared" || p.roots === "outside" || p.roots === "empty" || p.last?.outcome === "refused";
    body.push(fitLine(styler.fg(bad ? "error" : "warning", cellOf(p.name)), inner, styler));
    const parts = wrapColumns(cellOf(secretProfileFacts(p, view).join(" · ")), Math.max(1, inner - 2), styler);
    parts.slice(0, 3).forEach((part: string) => body.push(fitLine(styler.fg("dim", `  ${part}`), inner, styler)));
    if (parts.length > 3) body.push(fitLine(styler.fg("dim", `  ${styler.glyphs?.ellipsis ?? "…"} ${parts.length - 3} more line(s): the console's configuration page shows them`), inner, styler));
  }
  return [{ key: "profiles", priority: 3, viewKey: "tab", head: ["secret profiles", `${rows.length} · names only · doctor --secrets resolves`], body }];
}

/** How many held rows the section shows before it stops and counts the rest. */
const HELD_ON_DASHBOARD = 3;

/**
 * The held-jobs section, or NOTHING when nothing is held (issue #230).
 *
 * CONDITIONAL, which is the difference between a section and a lie. `buildListLines` charges one RULE plus
 * a divider for every section it is given, and its row budget is `chrome + sections.length - 1`, so an
 * unconditional section moves the floor on every deployment -- including those that never wait -- and the
 * byte-identity assertion this panel keeps would be false for a feature nobody enabled.
 *
 * SELF-BOUNDING like `runs`, rather than collapsible like the config sections, so it can never blow the
 * frame however many jobs are waiting. Since issue #287 it also carries `viewKey: "h"`: a held row finally
 * HAS a drill-in (the HELD_LIST view, where `x` cancels one hold), which retires the older "nothing to
 * drill into" reasoning this comment used to carry -- the collapsed divider now names the key instead of
 * needing the no-key carve-out below.
 */
function heldSection(held: any, inner: number, styler: any): any[] {
  if (!held) return [];
  if (held.unreachable) {
    // No viewKey on the degraded row: the view would render an empty list over an unreadable index.
    return [{ key: "held", priority: 5, head: [HELD_LABEL.toLowerCase(), "waiting on conditions"], body: [styler.cell(`unreadable (${cellOf(held.unreachable)})`, inner, { color: "error" })] }];
  }
  const rows: any[] = Array.isArray(held.rows) ? held.rows : [];
  if (rows.length === 0) return [];
  const shown = rows.slice(0, HELD_ON_DASHBOARD);
  const hidden = rows.length - shown.length + (Number(held.more) || 0);
  const body = shown.map((r: any) => heldRow(r, inner, styler));
  if (hidden > 0) body.push(styler.cell(`↓ ${hidden} more`, inner, { color: "dim" }));
  const total = rows.length + (Number(held.more) || 0);
  // `truncated` means the index was longer than the reader would hydrate, so the count is a FLOOR. Said as
  // "200+" rather than stated flat: a header that names a number it cannot stand behind is the invented
  // figure this panel refuses everywhere else.
  return [{ key: "held", priority: 5, viewKey: "h", head: [HELD_LABEL.toLowerCase(), `${total}${held.truncated ? "+" : ""} waiting · h view`], body }];
}

/** One HELD_LIST row: the section's cells plus a cursor and the id-only jobId the cancel would take. */
function heldListRow(r: any, sel: boolean, inner: number, styler: any): string {
  const cursor = sel ? styler.fg("accent", "›") : " ";
  const bits = [
    `${cursor} ${styler.fg("accent", cellOf(r.target ?? r.jobId))}`,
    styler.fg("text", cellOf(r.label)),
    styler.fg("dim", `waited ${fmtDuration(r.waitedMs)}`),
    styler.fg("dim", cellOf(r.jobId)),
  ];
  return fitLine(bits.join(styler.fg("dim", " · ")), inner, styler);
}

/** The HELD_LIST footer; with a cancel armed, the footer IS the question (the triggerDetailHints shape). */
function heldListHints(inner: number, styler: any, pendingCancel: any, actionNote: any): string {
  const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
  if (pendingCancel) {
    // The dialog wording dispatch_wait_cancel already uses: what stops, and that it will never run.
    return fitLine(
      styler.fg("warning", `cancel held job ${cellOf(pendingCancel.target ?? pendingCancel.jobId)}? it will never run`) + "  " + [k("y", "confirm"), k("n", "cancel")].join(styler.fg("dim", "  ·  ")),
      inner,
      styler,
    );
  }
  const note = actionNote ? styler.fg("warning", actionNote) + styler.fg("dim", " · ") : "";
  return fitLine(note + [k("↑↓", "select"), k("x", "cancel job"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), inner, styler);
}

/** The message input's lead (issue #646): which mode, to which job. The job id is scrubbed like every cell. */
function steerPrompt(steerInput: any): string {
  return `${steerInput.mode === "followUp" ? "follow-up" : "steer"} ${scrubControl(String(steerInput.jobId ?? "-"))}: `;
}

/** The LIST footer: the armed cancel question, else the open message input, else the outcome note, else the hints. */
function listFooter(inner: number, styler: any, pendingCancel: any, actionNote: any, steerInput: any = null): string {
  const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
  if (pendingCancel) {
    return fitLine(styler.fg("warning", `cancel active job ${scrubControl(String(pendingCancel.jobId ?? "-"))}?`) + "  " + [k("y", "confirm"), k("n", "cancel")].join(styler.fg("dim", "  ·  ")), inner, styler);
  }
  if (steerInput) {
    // The input gets what the lead and the two hints leave of the row, at least one cell: the lineInput scrolls its
    // own window, so a long message stays editable at any width rather than pushing the hints off the frame.
    const lead = styler.fg("accent", steerPrompt(steerInput));
    const hints = "  " + [k("enter", "send"), k("esc", "cancel")].join(styler.fg("dim", "  ·  "));
    const room = Math.max(1, inner - styler.visibleLen(lead) - styler.visibleLen(hints));
    return fitLine(lead + styler.lineInput(steerInput.input, room) + hints, inner, styler);
  }
  if (actionNote) return fitLine(styler.fg("warning", actionNote), inner, styler);
  return keyHints(inner, styler);
}

/** One sentence for the footer from a cancel's result shape -- every branch names what actually happened. */
function cancelNote(res: any): string {
  if (res?.note) return scrubControl(String(res.note));
  // Three of these interpolate something the panel did not write: `ack` is a value ANOTHER PROCESS put in
  // redis (`cancel-state.mjs`), and `jobId`/`invalid` are queue-side ids. They land in the same footer,
  // through the same render call, as the armed question beside them (issue #337).
  const say = (v: any): string => scrubControl(String(v ?? "-"));
  if (res?.ack !== undefined) return `cancel accepted by ${res.ack === "" ? "the worker" : say(res.ack)} — stopping the container (~30s)`;
  if (res?.timeout) return "no worker acknowledged: the job may have just finished, gone back to the queue (cancel it again to remove it), or its host is unreachable; nothing was changed";
  // Issue #477: the job's past from its own counter (`ranBefore`), as the CLI says it: a held retry had run.
  // Issue #1436: a cancel ends the question its job answers, so the run does not come back; said first, and where the job
  // itself could not be taken out of line, that it starts nothing.
  if (res?.ok && res.left) return `cancelled ${say(res.jobId)}: its question ended, so it refuses itself at its pickup`;
  const asked = res?.question === "ended" ? "its question ended with it; " : res?.question === "unread" ? "whether its question ended is not known; " : "";
  if (res?.ok) return `cancelled ${say(res.jobId)}: ${asked}${ranBefore(res)}${res.touchWarning ? "; touch tracking is incomplete. Do not repeat the cancellation." : ""}`;
  if (res?.invalid) return `rejected: ${say(res.invalid)}`;
  return "cancel failed — check the worker log";
}

/**
 * The failed-jobs section, or NOTHING when nothing has failed (issue #289; the held section's rules,
 * one surface over). CONDITIONAL, so a deployment with a clean failed set renders byte-identically;
 * SELF-BOUNDING at FAILED_ON_DASHBOARD with the remainder counted from the queue's own `failed` count
 * rather than from what the reader hydrated; and -- unlike held before #287 -- born WITH a `viewKey`,
 * because `f` opens the drill view, so a fold's divider names its key.
 */
function failedSection(failed: any, inner: number, styler: any): any[] {
  if (!failed) return [];
  if (failed.unreachable) {
    // No viewKey on the degrade: a view over an unreadable set answers nothing (the held rule).
    return [{ key: "failed", priority: 6, head: ["failed", "queue failures"], body: [styler.cell(`unreadable (${cellOf(failed.unreachable)})`, inner, { color: "error" })] }];
  }
  const rows: any[] = Array.isArray(failed.rows) ? failed.rows : [];
  if (rows.length === 0) return [];
  const shown = rows.slice(0, FAILED_ON_DASHBOARD);
  const hidden = rows.length - shown.length + (Number(failed.more) || 0);
  const body = shown.map((r: any) => failedRow(r, inner, styler));
  if (hidden > 0) body.push(styler.cell(`↓ ${hidden} more`, inner, { color: "dim" }));
  const total = rows.length + (Number(failed.more) || 0);
  const done = supersededCount(failed);
  return [{ key: "failed", priority: 6, viewKey: "f", head: ["failed", `${total} in the queue${done > 0 ? ` (${done} done since)` : ""} · f view`], body }];
}

/** One failed row: id, attempt count, queue, and the worker's own scrubbed throw message. */
function failedRow(r: any, inner: number, styler: any): string {
  // Host-chosen, and that is NOT the same as control-byte-free, which is what this comment used to claim
  // (issue #367): the projection's key-set pin keeps `.data` and the payload out, and a job id is still
  // derived from forge data. `failedReason` was scrubbed by the projection and `jobId` taken raw on the
  // very next key, so one field had a belt and the two beside it did not. Every cell goes through `cellOf`.
  // A row whose work a later run has since done (issue #897) is dimmed and names that run: nothing about it is to fix.
  const done = typeof r.supersededBy === "string" && r.supersededBy !== "";
  const bits = [
    `${styler.fg(done ? "dim" : "error", "✗")} ${styler.fg(done ? "muted" : "text", cellOf(r.jobId))}`,
    styler.fg("dim", `a${r.attemptsMade ?? 0}`),
    styler.fg("muted", cellOf(r.queue)),
    ...(done ? [styler.fg("dim", `done since by ${cellOf(r.supersededBy)}`)] : []),
    styler.fg("dim", cellOf(r.failedReason)),
  ];
  return fitLine(bits.join(styler.fg("dim", " · ")), inner, styler);
}

/**
 * The parked-runs section (issue #641), or NOTHING when no run waits for an answer: the held section's rules (conditional,
 * so a deployment that never parks renders byte-identically; self-bounding at PARKED_ON_DASHBOARD with the rest counted).
 * Its divider is the count badge and names `k`. Priority 7, the last to fold: a parked run waits on a person.
 */
function parkedSection(parked: any, inner: number, styler: any, now: number): any[] {
  const rows: any[] = Array.isArray(parked) ? parked : [];
  if (rows.length === 0) return [];
  const body = rows.slice(0, PARKED_ON_DASHBOARD).map((r: any) => parkedRow(r, false, false, inner, styler, now));
  if (rows.length > PARKED_ON_DASHBOARD) body.push(styler.cell(`↓ ${rows.length - PARKED_ON_DASHBOARD} more`, inner, { color: "dim" }));
  return [{ key: "parked", priority: 7, viewKey: "k", head: ["parked", `${parkedCounts(rows, now)} · k view`], body }];
}

/** The moment a snapshot was read, which its rows are judged by. */
const snapshotNow = (snapshot: any): number => (Number.isFinite(snapshot?.fetchedAt) ? (snapshot.fetchedAt as number) : Date.now());

/**
 * What the rows wait for, counted by what they are: `2 waiting for an answer · 1 To do · 1 held`, each part only where there is one.
 * Issue #1470: a To do is no answer anybody waits for, and one a person holds until a day waits on nobody (`todoHeld`, the one rule).
 */
function parkedCounts(rows: any[], now: number): string {
  const held = rows.filter((r) => todoHeld(r?.question, now) !== null).length;
  const todos = rows.filter((r) => isTodo(r?.question)).length - held;
  const asked = rows.length - held - todos;
  return [asked > 0 || rows.length === 0 ? `${asked} waiting for an answer` : "", todos > 0 ? `${todos} To do${todos === 1 ? "" : "s"}` : "", held > 0 ? `${held} held` : ""].filter((part) => part !== "").join(" · ");
}

/** A parked run's resume-chain count, or `?` when this host cannot see the session store (never a fabricated 0). */
function chainText(n: any): string {
  return Number.isInteger(n) && n >= 0 ? String(n) : "?";
}

/**
 * One parked row: `◇ acme/web#7 · github · waiting 2h0m · chain 1`, and in the view a cursor and the job id. Every cell
 * through `cellOf`: a target and a job id are derived from forge data (issue #367's rule).
 */
/** What a parked row is about: its item, else the resident that asked (issue #1166: a resident's question has no item or run), else its run. */
const parkedSubject = (r: any): string => cellOf(r?.target ?? (typeof r?.resident === "string" ? `resident ${r.resident}` : r?.jobId));

/** How long a row has waited; a To do a person holds says its day in place of that, since it waits on nobody (issue #1470). */
function waitBits(r: any, now: number): string[] {
  const hold = todoHeld(r?.question, now);
  const chain = `chain ${chainText(r?.chainCount)}`;
  return hold !== null ? [`To do, held until ${todoUntilHere(hold.until)}`, chain] : [`waiting ${fmtDuration(r?.ageMs)}`, chain, ...(isTodo(r?.question) ? ["To do"] : [])];
}

function parkedRow(r: any, inView: boolean, sel: boolean, inner: number, styler: any, now: number): string {
  const lead = inView ? (sel ? styler.fg("accent", "›") : " ") : styler.fg("warning", "◇");
  const bits = [
    `${lead} ${styler.fg("accent", parkedSubject(r))}`,
    styler.fg("muted", cellOf(r?.kind)),
    ...waitBits(r, now).map((bit) => styler.fg("dim", bit)),
  ];
  if (inView) bits.push(styler.fg("dim", cellOf(r?.jobId)));
  return fitLine(bits.join(styler.fg("dim", " · ")), inner, styler);
}

/** The degraded LIST's plain twin of `parkedRow`. */
function parkedPlain(r: any, now: number): string {
  return [parkedSubject(r), cellOf(r?.kind), ...waitBits(r, now)].join(" · ");
}

/**
 * The PARKED view's title and body (issue #641): a hint saying what the runs wait for, then a cursor-following viewport
 * of the snapshot's `parked` rows, or the loading, unreachable or empty state. The rows are the fleet reader's
 * unanswered ones. A reader that could not fold them says so in `parkedUnreachable`, shown in place of the empty state, so
 * "nothing parked" is never claimed for a list nobody could read.
 */
function parkedView(snapshot: any, selected: number, iw: number, styler: any): { title: string; lines: string[] } {
  if (snapshot === null || snapshot === undefined) return { title: "parked", lines: [styler.cell("loading", iw, { color: "dim" })] };
  if (snapshot.unreachable) return { title: "parked", lines: [styler.cell(`unreachable (${cellOf(snapshot.unreachable)})`, iw, { color: "error" })] };
  if (snapshot.parkedUnreachable) return { title: "parked", lines: [styler.cell(`parked runs unknown (${cellOf(snapshot.parkedUnreachable)})`, iw, { color: "error" })] };
  const rows: any[] = Array.isArray(snapshot.parked) ? snapshot.parked : [];
  const now = snapshotNow(snapshot);
  const title = `parked · ${parkedCounts(rows, now)}`;
  const hint = `each run asked a question on its issue and resumes when someone answers there; answer it on the forge${rows.some((r) => isTodo(r?.question)) ? ". A To do is reported in the console or with pi-dispatch chat, never by a reply" : ""}`;
  const lines = wrapColumns(hint, iw, styler).map((l) => styler.cell(l, iw, { color: "dim" }));
  if (rows.length === 0) {
    lines.push(styler.cell("(nothing parked)", iw));
    return { title, lines };
  }
  const sel = Math.min(Math.max(0, selected), rows.length - 1);
  const count = Math.min(rows.length, PARKED_VIEWPORT);
  const top = Math.min(Math.max(0, sel - Math.floor(PARKED_VIEWPORT / 2)), rows.length - count);
  if (top > 0) lines.push(styler.cell(`↑ ${top} more`, iw, { color: "dim" }));
  for (let i = top; i < top + count; i++) lines.push(parkedRow(rows[i], true, i === sel, iw, styler, now));
  const below = rows.length - top - count;
  if (below > 0) lines.push(styler.cell(`↓ ${below} more`, iw, { color: "dim" }));
  return { title, lines };
}

/** One held row: `○ owner/repo#7  after 2026-09-01T09:00Z + jira  waited 2h14m`. */
function heldRow(r: any, inner: number, styler: any): string {
  // No `.data` reaches this function, which is why the reader takes the worker's own hashes rather than a
  // delayed job -- a delayed job's data holds the issue title and body. That keeps the PAYLOAD out and says
  // nothing about control bytes, which this comment used to conflate (issue #367): an id-only target is
  // still derived from forge data, and an operator-authored condition label is whatever the operator typed.
  const bits = [
    `${styler.fg("dim", "○")} ${styler.fg("accent", cellOf(r.target ?? r.jobId))}`,
    styler.fg("text", cellOf(r.label)),
    styler.fg("dim", `waited ${fmtDuration(r.waitedMs)}`),
  ];
  return fitLine(bits.join(styler.fg("dim", " · ")), inner, styler);
}

/** A compact, honest duration. `?` when the worker recorded no hold clock, never a fabricated zero. */
function fmtDuration(ms: any): string {
  if (!Number.isFinite(ms) || ms < 0) return "?";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h${m % 60}m` : `${Math.floor(h / 24)}d${h % 24}h`;
}

/**
 * Issue #897: how many failed rows a later run of the same work has since completed (`supersededBy`, read-model.mjs
 * `supersededFailures`). Only the rows read are judged; the failed count's rest is not.
 */
function supersededCount(failed: any): number {
  const rows: any[] = Array.isArray(failed?.rows) ? failed.rows : [];
  return rows.filter((r: any) => typeof r?.supersededBy === "string" && r.supersededBy !== "").length;
}

/**
 * The snapshot's queue slice with, beside it, the queues its read left out because Valkey answered with an error
 * (issue #1064): `queueErrors` is the snapshot's own key, and the header and the narrow status text are handed the
 * slice alone. An unreachable or missing slice is handed on as it is.
 */
function queueRead(snapshot: any): any {
  const queue = snapshot?.queue;
  return !queue || queue.unreachable ? queue : { ...queue, queueErrors: snapshot.queueErrors };
}

/**
 * The one-line STATUS header: `● RUNNING  N waiting · … · K workers        HH:MM:SS`. Over queues the snapshot left out
 * because Valkey answered their read with an error (issue #1064, `queueRead`), the counts are those of the queues that
 * were read, which the line under the header says (`queueErrorsRow`); and when none was read the word is NOT READ,
 * never RUNNING, since nothing here read a queue that runs.
 */
function statusHeader(queue: any, inner: number, styler: any, fetchedAt: any, superseded = 0): string {
  if (!queue || queue.unreachable) {
    return styler.cell(`queue unreachable (${cellOf(queue?.unreachable ?? "?")})`, inner, { color: "error" });
  }
  const c = queue.counts ?? {};
  const errored = queueErrorsOf(queue).length;
  const noneRead = errored > 0 && Number.isSafeInteger(queue.queues) && errored >= queue.queues;
  const running = !queue.pausedState && !queue.pausedPartial && !noneRead;
  const failed = Number(c.failed ?? 0);
  // Three states, not two. A fleet where one host is paused and another is spending is the state an
  // operator most needs named, and it is precisely the one a boolean cannot say.
  const stateColor = running ? "success" : "warning";
  const dot = styler.fg(stateColor, "●");
  const word = styler.bold(styler.fg(stateColor, running ? "RUNNING" : noneRead ? "NOT READ" : queue.pausedPartial ? "PART PAUSED" : "PAUSED"));
  const sep = styler.fg("dim", " · ");
  // `delayed` renders only when nonzero, NEUTRAL, never amber: every cron scheduler keeps one
  // permanent job in the delayed set (its next occurrence), and the count also mixes retry backoff,
  // quiet-hours, scope and host deferrals, and -- since issue #230 -- jobs held on `run.waitFor`. The count
  // itself stays an undifferentiated, unambered number; since issue #289 the parts the panel can
  // COUNT FROM THEIR OWN SOURCES (cron next-occurrences from the scheduler list, holds from the
  // wait:held index) are named on `delayedBreakdownLine` below, without the per-job classifier the
  // spec refuses. An always-on amber here would still teach an operator to ignore it. Absent at
  // zero, the header is byte-identical to before the count existed.
  const delayed = Number(c.delayed ?? 0);
  const vitals =
    `${c.waiting ?? 0} waiting` + sep + `${c.active ?? 0} active` + sep +
    (delayed > 0 ? `${delayed} delayed` + sep : "") +
    // Red only for a failure whose work has not been done since (issue #897): the queue keeps a superseded job until it
    // expires, and a red count it can never clear by itself would teach an operator to ignore the colour.
    (failed > superseded ? styler.fg("error", `${failed} failed`) : `${failed} failed`) +
    (superseded > 0 && failed > 0 ? styler.fg("dim", ` (${Math.min(superseded, failed)} done since)`) : "") + sep +
    `${queue.workers ?? "?"} workers`;
  // From the SNAPSHOT, never from the wall clock here: a renderer that reads the time is not a function
  // of its input, and two renders of one snapshot could disagree across a second boundary.
  const clock = new Date(Number.isFinite(fetchedAt) ? fetchedAt : 0).toISOString().slice(11, 19); // HH:MM:SS UTC
  const left = `${dot} ${word}  ${vitals}`;
  const gap = inner - styler.visibleLen(left) - clock.length;
  if (gap < 1) return styler.cell(styler.stripAnsi(left), inner);
  return left + " ".repeat(gap) + styler.fg("dim", clock);
}

/**
 * The HOSTS view's line over a registry read in part (issues #1062, #1036): the read's own words, then what became of
 * each host it did not read, by name (`queue.unreadHosts`, `queue.unreadHostsMore` counting those past the ones
 * named). A host this panel read before keeps its last row, marked `notRead` in `hostBudgets`, and is said to be
 * shown as last read. One it NEVER read has no row at all, and is said so: "the rows not read are the last read",
 * which this line said of both, was false of a host whose row Valkey has answered with an error since before the panel
 * opened, since no last read of it exists. Over a snapshot that names no host, the sentence says both cases.
 */
function registryPartText(snapshot: any): string {
  const q = snapshot?.queue ?? {};
  const lead = `host registry read in part (${cellOf(q.fleetDegraded)})`;
  const unread: string[] = (Array.isArray(q.unreadHosts) ? q.unreadHosts : []).map((u: any) => u?.name).filter((n: any) => typeof n === "string");
  if (unread.length === 0) return `${lead}: a row not read now is shown as it was last read, and a host never read here has no row`;
  const lastRows = new Set((Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : []).filter((h: any) => h?.notRead === true).map((h: any) => h?.name));
  const kept = unread.filter((n) => lastRows.has(n));
  const never = unread.filter((n) => !lastRows.has(n));
  const more = Number.isSafeInteger(q.unreadHostsMore) && q.unreadHostsMore > 0 ? q.unreadHostsMore : 0;
  return `${lead}: ${[
    ...(kept.length > 0 ? [`${listed(kept.map(cellOf))} ${kept.length === 1 ? "is" : "are"} shown as last read`] : []),
    ...(never.length > 0 ? [`${listed(never.map(cellOf))} ${never.length === 1 ? "was" : "were"} never read here and ${never.length === 1 ? "has" : "have"} no row`] : []),
    ...(more > 0 ? [`${more} more ${more === 1 ? "host is" : "hosts are"} not named`] : []),
  ].join("; ")}`;
}

/**
 * The queues the snapshot left out because Valkey answered their read with an error (issue #1064), in warning colour
 * under the header, or nothing: which queues and what Valkey answered, that they are in none of the header's counts
 * (the delayed one among them), and that whether they are paused is not known. The sentence every surface shares
 * (`queueErrorsLine`), wrapped to the frame and never clipped, since its end is the part about the paused state. With
 * such a queue the header says PART PAUSED where every queue it read is paused, since the fleet is not known wholly
 * paused, and RUNNING where none is.
 */
function queueErrorsRow(snapshot: any, inner: number, styler: any): string[] {
  const errored = queueErrorsOf(snapshot);
  if (errored.length === 0) return [];
  return wrapColumns(cellOf(queueErrorsLine(errored)), Math.max(1, inner - 2), styler).map((l, i) => fitLine(styler.fg("warning", `${i === 0 ? "└ " : "  "}${l}`), inner, styler));
}

/**
 * The delayed count's honest breakdown (issue #289), one conditional dim line under the vitals, or
 * NOTHING. Each named part comes from ITS OWN SOURCE, already in the snapshot at zero added reads --
 * cron-next from the scheduler list, holds from the `wait:held` index -- and the remainder is called
 * what it is: undifferentiated. Deliberately NOT a decomposition by wake instant: the 5s/11s floors
 * are floors, not signatures, and `INT-WAIT-PROFILES-CONTRACT` already refused a classifier that
 * could only ever be a guess. Rendered only when `delayed` is nonzero AND some part is explainable,
 * so a deployment with nothing to explain renders byte-identically to before the line existed; the
 * `other`'s own `> 0` filter absorbs the one-tick races between the three reads (a cron job
 * promoted between them, a stale held hash) rather than ever printing a negative or a zero.
 */
function delayedBreakdownLine(snapshot: any, inner: number, styler: any): string[] {
  const delayed = Number(snapshot?.queue?.counts?.delayed ?? 0);
  if (delayed <= 0) return [];
  const held = snapshot?.held;
  const heldCount = Array.isArray(held?.rows) ? held.rows.length + (Number(held.more) || 0) : 0;
  const cronNext = Array.isArray(snapshot?.schedulers) ? snapshot.schedulers.length : 0;
  if (heldCount + cronNext <= 0) return [];
  const other = delayed - cronNext - heldCount;
  const parts = [
    ...(cronNext > 0 ? [`${cronNext} cron-next`] : []),
    ...(heldCount > 0 ? [`${heldCount} held on waitFor`] : []),
    ...(other > 0 ? [`${other} other`] : []),
  ];
  return [fitLine(styler.fg("dim", `└ delayed: ${parts.join(" · ")}`), inner, styler)];
}

/** Colored spend meters (day/week/month) with reset countdown + soft-hold marker. */
function spendLines(budget: any, settings: any, inner: number, styler: any, fetchedAt?: number): string[] {
  if (!budget || budget.unreachable) {
    return [styler.cell(`budget unreachable (${cellOf(budget?.unreachable ?? "?")})`, inner, { color: "error" })];
  }
  const overlay = (settings && settings.overlay) ?? {};
  const pct = Number.isInteger(overlay.softHoldPct) ? overlay.softHoldPct : null;
  // THE SNAPSHOT'S instant, not the paint clock. `statusHeader` was moved to `fetchedAt` by issue #293
  // because the same snapshot rendered two different frames whenever two renders straddled a second; these
  // countdowns had the identical defect and kept it, so the property that issue established ("one snapshot
  // always renders one frame") was true of the header alone. The day row is `always: true`, so this line is
  // in EVERY frame, and it turns over once a minute rather than once a second.
  // The fallback is the paint clock rather than the epoch `statusHeader` falls back to: `refresh()` always
  // stamps `fetchedAt` before a render, so it is unreachable, and a renderer called without one should
  // degrade to today's behaviour rather than to a countdown measured from 1970.
  const now = new Date(Number.isFinite(fetchedAt) ? (fetchedAt as number) : Date.now());
  const specs = [
    { key: "day", label: "day", cap: overlay.dailyCap, reset: nextDayResetMs(now), always: true },
    { key: "week", label: "week", cap: overlay.weeklyCap, reset: nextWeekResetMs(now), always: false },
    { key: "month", label: "month", cap: overlay.monthlyCap, reset: nextMonthResetMs(now), always: false },
  ];
  const out: string[] = [];
  const labW = 6;
  for (const s of specs) {
    const reserved = Number(budget[s.key] ?? 0);
    const capSet = Number.isInteger(s.cap);
    // The day cap always applies (env default even when the overlay is silent). Week/month default to
    // disabled, so when the overlay sets no cap and nothing has reserved, show them as an off, enableable
    // window rather than hiding them — the operator sees every limit and which are switched off.
    if (!capSet && !s.always && reserved === 0) {
      out.push(styler.fg("muted", s.label.padEnd(labW)) + styler.fg("dim", "off · no cap set (s to enable)"));
      continue;
    }
    const state = capSet ? windowState(reserved, s.cap, pct) : "ok";
    const marker = state === "soft-hold" ? " · soft-hold" : state === "over" ? " · over" : "";
    const tail = countdownText(s.reset) + marker;
    const barW = Math.max(8, inner - labW - 2 - tail.length);
    const line =
      styler.cell(s.label, labW, { color: "muted" }) + " " +
      styler.meter(reserved, s.cap, barW, state) + " " +
      styler.fg("dim", tail);
    out.push(fitLine(line, inner, styler));
  }
  if (pct !== null) out.push(styler.cell(`soft-hold band: ${pct}% of each cap`, inner, { color: "muted" }));
  out.push(tokenLine(budget, overlay, pct, inner, styler));
  return out;
}

/** The daily token counter (issue #25): today's spend vs the daily token cap, plus the per-job budget. */
function tokenLine(budget: any, overlay: any, pct: number | null, inner: number, styler: any): string {
  const spent = Number(budget?.tokensToday ?? 0);
  const cap = overlay?.dailyTokenCap;
  const perJob = overlay?.maxTokens;
  const perJobNote = Number.isInteger(perJob) ? ` · per-job ${fmtTokens(perJob)}` : " · per-job budget off";
  const lab = styler.fg("muted", "tokens") + " "; // 6-wide label + space, matching the meter rows
  if (Number.isInteger(cap)) {
    const state = spent >= cap ? "over" : Number.isInteger(pct) && spent > Math.floor((cap * pct) / 100) ? "soft-hold" : "ok";
    const color = state === "over" ? "error" : state === "soft-hold" ? "warning" : "success";
    const marker = state === "soft-hold" ? " soft-hold" : state === "over" ? " over" : "";
    return fitLine(lab + styler.fg(color, `${fmtTokens(spent)} / ${fmtTokens(cap)} today${marker}`) + styler.fg("dim", perJobNote), inner, styler);
  }
  return fitLine(lab + styler.fg("text", `${fmtTokens(spent)} today`) + styler.fg("dim", ` · daily cap off${perJobNote}`), inner, styler);
}

/** Compact token count: 1234 -> "1.2k", 1234567 -> "1.2M". */
function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return "-";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

/** The configured triggers as colored rows: `<kind>  <match>  → <target> <flow>`. Takes the whole snapshot
 * (not just `snapshot.triggers`) so each cron row can join its resident scheduler for the health badge. */
function triggerLines(snapshot: any, selected: number, inner: number, styler: any): { count: number; known: boolean; lines: string[] } {
  const triggers = snapshot?.triggers;
  const lines: string[] = [];
  if (triggers && triggers.missing) { lines.push(styler.cell("(triggers file not found · a to add)", inner, { color: "dim" })); return { count: 0, known: true, lines }; }
  // A count of 0 and "a add" over a file nobody could read would say it holds none, and offer a write its planner refuses. The count is still 0 for the
  // selection, which has no row to land on: `known` is what the head says.
  if (triggers && triggers.unreadable) { lines.push(styler.cell(`(triggers file could not be read: ${triggers.unreadable})`, inner, { color: "error" })); return { count: 0, known: false, lines }; }
  if (triggers && triggers.invalid) { lines.push(styler.cell(`(triggers file invalid: ${triggers.invalid})`, inner, { color: "error" })); return { count: 0, known: false, lines }; }
  const list = (triggers && triggers.triggers) ?? [];
  if (list.length === 0) { lines.push(styler.cell("(no triggers · a to add)", inner, { color: "dim" })); return { count: 0, known: true, lines }; }
  list.forEach((t: any, i: number) => lines.push(triggerRow(t, i === selected, inner, styler, cronSchedInfo(t, snapshot), triggerBundleOf(t, snapshot?.secretBundles))));
  return { count: list.length, known: true, lines };
}

function triggerRow(raw: any, sel: boolean, inner: number, styler: any, sched: any = null, bundle: any = null): string {
  const t = scrubTrigger(raw);
  const cursor = sel ? styler.fg("accent", "›") : " ";
  const kind = t?.type ?? "?";
  const badge = styler.cell(kind, KIND_WIDTH, { color: KIND_COLOR[kind] ?? "muted" });
  // A trigger that loads the operator-staged third-party pi packages says so: without this, a trigger
  // running third-party code with open network egress renders identically to one that does not. Loading is
  // the default (`run.packages` is an opt-out), so the badge is present unless the trigger declined.
  // Amber, and appended AFTER the layout parts, so color stays post-layout.
  // NO forge badge here, deliberately -- unlike render.mjs, which still needs one. This row's target now
  // NAMES the forge (`-> gitlab fix`), so a badge would say it twice. The badge existed because the target
  // used to read `-> github` for every forge, which made a gitlab row contradict its own badge; fixing the
  // target removed the badge's reason to exist rather than merely its wrongness. render.mjs keeps its badge
  // because its line goes straight to the flow (`-> fix`) and never names the forge at all.
  const pkgs = t?.packages === true ? rowBadge("warning", true, "[packages]") : null;
  // A non-default image, in `accent` rather than `warning`: amber is reserved for the risk badge (third-party
  // code), and an operator-built image is not third-party. `accent` is already this file's colour for "this
  // trigger overrides a deployment default" -- the same choice the pinned-model row makes below.
  const img = t?.image ? rowBadge("accent", false, "[", t.image, "]") : null;
  // `warning`, not `accent`: amber is this file's colour for a risk badge rather than for "overrides a
  // deployment default", and persisting the agent's full working history to host disk -- issue text, file
  // contents, tool output, its own reasoning -- is a disclosure, not a preference. Same class as
  // [packages], which is the badge whose inverted polarity 0.1.4 had to fix.
  const res = t?.resume === true ? rowBadge("warning", true, "[resume]") : null;
  // `warning` for the same reason [resume] is: a spend multiplier is a risk badge, not a preference. A
  // trigger without it renders byte-identically -- the badge is purely additive, appended last.
  const rep = t?.replicas > 1 ? rowBadge("warning", true, `[x${t.replicas}]`) : null;
  // The three badges `render.mjs`'s `triggerLine` always carried and this row did not (issue #482), so the
  // same trigger read differently on the two surfaces. Same texts, and the basename through render.mjs's
  // own `skillsBasename`, so the two surfaces cannot drift apart; each value through `cellOf` like every
  // other operator string in this panel.
  // [skills] and [instructions] in `accent`, NOT `warning`: both are operator-authored (a directory on the
  // operator's own host, standing text from their own triggers file), so neither is the third-party code
  // amber marks on [packages]. What they are is an override of a deployment default -- which skills load,
  // what every prompt is told -- and that is exactly `accent`'s meaning here ([image], the pinned model).
  const skl = t?.skillsDir ? rowBadge("accent", false, "[skills ", cellOf(skillsBasename(t.skillsDir)), "]") : null;
  const ins = t?.instructions === true ? rowBadge("accent", false, "[instructions]") : null;
  // [secrets] in `warning`: the sharpest risk badge on the row. [image] and [skills] change what the agent
  // can DO, this changes what it can REACH, and the drill-in's own secrets lines are amber for that reason.
  // The COUNT and the profile name, never the references (the reference list maps the operator's vault).
  const sec = t?.secrets > 0 ? rowBadge("warning", true, `[secrets ${t.secrets}${t.secretsProfile ? " via " : ""}`, t.secretsProfile ? cellOf(t.secretsProfile) : "", "]") : null;
  // The MCP servers the jobs connect (REQ-MCP-OPERATOR-SERVERS), amber with [secrets] for its reason: what a job can
  // REACH, set only in the triggers file. Names in full; the drill-in says what each one is.
  const mcp = Array.isArray(t?.mcp) && t.mcp.length > 0 ? rowBadge("warning", true, "[mcp ", cellOf(t.mcp.join(", ")), "]") : null;
  // The one-shot badges (issue #231). [once] in `accent`, NOT `warning`: amber is this file's colour for
  // a risk badge, and a one-shot NARROWS spend to a single future run -- [x N]'s inverse, an override of
  // the fire-forever default, which is exactly what `accent` marks ([image], the pinned model). [spent]
  // in `dim`: a rule that finished its job, not a risk -- the row stays on the list because the raw file
  // keeps the entry, and it dims so it cannot be misread as armed. Mutually exclusive by construction
  // (the worker only disarms once rules); absent otherwise, so every existing row is byte-identical.
  const shot = t?.disarmed ? rowBadge("dim", false, "[spent]") : t?.once === true ? rowBadge("accent", false, "[once]") : null;
  // Issue #1359: the name the operator gave it, the first badge since it is what they look for, and [off] in `warning`, kept
  // on the narrowest row as a risk is: a row that reads as one that starts runs when nothing does is the mistake that costs.
  const nam = typeof t?.name === "string" ? rowBadge("accent", false, "[", cellOf(t.name), "]") : null;
  const off = t?.off === true ? rowBadge("warning", true, "[off]") : null;
  // Health is a LIST-level fact, not only a drill-in one: an overdue scheduler or a stall counter at the
  // backstop max is exactly the row an operator must notice without opening it. Amber, appended last like
  // the other risk badges; a healthy or non-cron row renders byte-identically to before.
  const health = sched && (sched.overdueMs || (sched.stallMax > 0 && sched.stalls >= sched.stallMax))
    ? rowBadge("warning", true, sched.overdueMs ? "⚠ overdue" : "⚠ stalled")
    : null;
  // The spend narrowings no tool can set (issues #501 and #502): `accent`, the colour of an override that NARROWS
  // ([once], [image]), never amber. The model list is free text that may be clipped; the drill-in lists it whole.
  const mdl = Array.isArray(t?.models) && t.models.length > 0 ? rowBadge("accent", false, "[models ", cellOf(t.models.join(", ")), "]") : null;
  const randomPool = t?.modelSelection?.strategy === "random" ? rowBadge("accent", false, t.modelPool?.name ? `[random from ${t.modelPool.name}: ` : "[random ", cellOf(t.modelSelection.candidates.join(", ")), "]") : null;
  const fallbacks = Array.isArray(t?.fallbackModels) && t.fallbackModels.length > 0 ? rowBadge("accent", false, "[fallbacks ", cellOf(t.fallbackModels.join(", ")), "]") : null;
  // A cap lifted on purpose (issue #1456) raises the bill, amber's meaning on this row, and so does a lifted turn limit.
  const cap = isNoLimit(t?.maxCostUsd) ? rowBadge("warning", true, "[no dollar limit]") : t?.maxCostUsd ? rowBadge("accent", false, "[max $", cellOf(t.maxCostUsd), "]") : null;
  // A portfolio trigger (issues #505 and #507): its jobs write the budget split. `accent`, NOT `warning`: amber marks
  // what raises the bill ([xN]), what a job can reach ([secrets]) or what leaves it ([resume]), and a plan can do none
  // of those. It moves money between projects only inside the operator's envelope, above every floor and by at most
  // the envelope's step, so the total never rises. What it is, is an override of the neutral split the envelope would
  // apply, which is `accent`'s meaning on this row. Not a risk badge, so a narrow row may drop it; the drill-in keeps
  // the fact on its own line. Cron only, absent otherwise, appended after the cap so every other row is byte-identical.
  const pfo = t?.portfolio === true ? rowBadge("accent", false, "[portfolio]") : null;
  // The project secret bundle (issue #704), beside [secrets]: `[bundle <id>]` amber with it, for its reason (what a job
  // can REACH, here a project's whole environment), on a cron row whose folder is in a bundled project; `[no bundle]`
  // in `accent` on a trigger that opts out (`run.secretBundle: false`), a narrowing like [once]. Absent when the
  // deployment binds no bundle, so every row is byte-identical then.
  const bnd = bundle === null ? null : bundle.optedOut ? rowBadge("accent", false, "[no bundle]") : rowBadge("warning", true, "[bundle ", cellOf(bundle.id), "]");
  const badges = [nam, off, pkgs, img, skl, ins, res, rep, sec, bnd, mcp, shot, mdl, cap, fallbacks, randomPool, pfo, health].filter((b): b is RowBadge => b !== null);
  const match = matchColored(t, styler);
  return fitTriggerRow(`${cursor} ${badge} `, match, targetColored(t, styler), badges, inner, styler, rowFloorMatch(t, match, styler));
}

/** One LIST-row badge: fixed text around an optional FREE part (an operator string) that may be clipped. */
type RowBadge = { color: string; risk: boolean; pre: string; free: string; post: string };
function rowBadge(color: string, risk: boolean, pre: string, free = "", post = ""): RowBadge {
  return { color, risk, pre, free, post };
}

// The selector's share of the row's identity: its first 4 columns and an ellipsis. A cron row's floor is
// its id instead (`rowFloorMatch`), because a cron selector is `id  pattern` and the id is what names it.
const ROW_MIN_MATCH = 5;

/** The fewest selector columns a row keeps: the whole selector if shorter, else the floor above. */
function rowFloorMatch(t: any, match: string, styler: any): number {
  const full = styler.visibleLen(match);
  const want = t?.type === "cron" ? styler.visibleLen(String(t.id ?? "-")) + 1 : ROW_MIN_MATCH;
  return Math.min(full, want);
}

/**
 * Fit a trigger row to the frame (issue #482). ONE rule, in three parts.
 *
 * A row that fits renders exactly as it always did: everything below exists only on overflow.
 *
 * THE FLOOR is the row's identity and is never given away: the cursor, the kind column, the selector's
 * first columns (`rowFloorMatch`) and the target with its flow. With it, the RISK badges ([packages],
 * [resume], [xN], [secrets], health) always stay. So the row is first taken to its MINIMUM: the selector
 * at its floor and the free text inside EVERY badge (image ref, secrets profile, skills basename, risk or
 * not) at its ellipsis; then, only if that still does not fit, the non-risk badges drop right to left.
 * The room left over is GIVEN BACK in order of what the operator most needs: the selector first, then the
 * risk badges' text, then the other badges' text. Below floor plus the risk badges at their minimum, the
 * plain right-hand clip is all there is.
 *
 * Two rules came before this one, and review refuted both. A fixed threshold cut [secrets] at common
 * widths; then a give-way ORDER dropped the selector before it had cut badge text to its ellipsis, so two
 * rules differing only in their label rendered as the same row, and it gave room back to an image ref
 * before a secrets profile. A floor plus a give-back order has no step that can run out of turn.
 */
function fitTriggerRow(lead: string, match: string, target: string, badges: RowBadge[], inner: number, styler: any, floorMatch: number): string {
  const vl = (x: string) => styler.visibleLen(x);
  // Narrower than the ellipsis, a cut shows the ellipsis and no text: `clipStyled` would keep the first
  // character bare, and `[secrets 2 via p]` names a profile called "p" rather than a clipped one.
  const ell = styler.glyphs?.ellipsis ?? "…";
  const clip = (x: string, w: number) => (w <= 0 ? "" : vl(x) <= w ? x : w <= vl(ell) ? sliceColumns(ell, w) : styler.clipStyled(x, w));
  const free = new Map(badges.map((b) => [b, vl(b.free)]));
  let kept = badges;
  let mw = vl(match);
  const compose = () => lead + (mw > 0 ? clip(match, mw) + " " : "") + target + kept.map((b) => " " + styler.fg(b.color, b.pre + clip(b.free, free.get(b) ?? 0) + b.post)).join("");
  const over = () => vl(compose()) - inner;
  if (over() <= 0) return fitLine(compose(), inner, styler);
  // The minimum.
  mw = floorMatch;
  for (const b of badges) free.set(b, Math.min(1, vl(b.free)));
  for (let i = kept.length - 1; i >= 0 && over() > 0; i--) if (!kept[i].risk) kept = kept.filter((_, j) => j !== i);
  if (over() > 0) return fitLine(compose(), inner, styler);
  // The give-back: each grown by the slack, then stepped back until the row fits.
  const regrow = (get: () => number, set: (w: number) => void, full: number) => {
    if (over() >= 0 || get() >= full) return;
    const was = get();
    set(Math.min(full, was - over()));
    while (over() > 0 && get() > was) set(get() - 1);
  };
  regrow(() => mw, (w) => { mw = w; }, vl(match));
  for (const risk of [true, false]) {
    for (const b of kept) if (b.risk === risk) regrow(() => free.get(b) ?? 0, (w) => free.set(b, w), vl(b.free));
  }
  return fitLine(compose(), inner, styler);
}

function matchColored(t: any, styler: any): string {
  switch (t?.type) {
    case "cron": return styler.fg("text", `${t.id ?? "-"}  ${t.pattern ?? "-"}`);
    case "comment": return styler.fg("text", `"${t.phrase ?? "-"}"`);
    // Issue #1581: the files whose change asks for a test, as a label rule shows its labels.
    case "after_merge": return styler.fg("text", `${t.id ?? "-"}  ${(t.paths ?? []).join(" ")}`);
    case "issue": {
      // The pull_request idiom below -- muted [action] first -- then the one narrowing an issue rule can
      // carry: the item number, in `success` because it is the positive match term, exactly what a green
      // label is in the arm below (issue #231). An unnarrowed rule ends at the action: it matches every
      // item, and there is no selector for a placeholder to stand in for.
      const num = Number.isInteger(t.number) ? " " + styler.fg("success", `#${t.number}`) : "";
      return styler.fg("muted", `[${(t.action ?? []).join(",")}]`) + num;
    }
    case "label":
    case "pull_request": {
      const parts: string[] = [];
      if (t.type === "pull_request") parts.push(styler.fg("muted", `[${(t.action ?? []).join(",")}]`));
      // A close-only rule's narrowing renders as the issue arm's does (issue #231): the number IS the
      // positive match term, and a one-shot on #40 must not render like "every close".
      if (t.type === "pull_request" && Number.isInteger(t.number)) parts.push(styler.fg("success", `#${t.number}`));
      for (const x of t.any ?? []) parts.push(styler.fg("success", x));
      for (const x of t.all ?? []) parts.push(styler.fg("success", `+${x}`));
      for (const x of t.none ?? []) parts.push(styler.fg("error", `!${x}`));
      return parts.length ? parts.join(" ") : styler.fg("dim", "(any)");
    }
    default: return styler.fg("dim", "?");
  }
}

function targetColored(t: any, styler: any): string {
  const arrow = styler.fg("dim", "→");
  // A command trigger shows its `/name` in the flow position, through render.mjs's one exported
  // vocabulary (issue #188): before this fallback the row rendered a bare "-", as if the trigger
  // targeted nothing.
  const flow = styler.bold(styler.fg("text", t?.flow ?? commandSlashLabel(t) ?? "-"));
  if (t?.type === "cron") {
    // A local/cron trigger runs its flow against a folder — show `local <folder>/<flow>` so the target
    // (not just the flow name) is visible; github triggers get their repo from the webhook, so none there.
    const base = t.folder ? String(t.folder).split(/[/\\]/).filter(Boolean).pop() ?? "" : "";
    const folderPart = base ? styler.fg("muted", base) + styler.fg("dim", "/") : "";
    return `${arrow} ${styler.fg("success", "local")} ${folderPart}${flow}`;
  }
  // The forge is READ, never assumed. It was the literal "github" here, which rendered a gitlab or azure
  // trigger as `→ github <flow>  [gitlab]` -- the row contradicting its own badge. `forge` is carried
  // verbatim by read-model.mjs, so an unrecognised one shows as itself rather than as a plausible default.
  return `${arrow} ${styler.fg("accent", t?.forge ?? "github")} ${flow}`;
}

/** The scheduled pause windows as colored rows, each marked `●` (paused now, with a resume countdown) or `○`. */
function pauseLines(pauseWindows: any, inner: number, styler: any, fetchedAt?: number): { count: number; lines: string[] } {
  const lines: string[] = [];
  if (pauseWindows && pauseWindows.missing) { lines.push(styler.cell("(no pause windows · w to manage)", inner, { color: "dim" })); return { count: 0, lines }; }
  // Issue #962: a file that is there and cannot be read is not one with no windows in it.
  if (pauseWindows && pauseWindows.unreadable) { lines.push(styler.cell(`(pause-windows file cannot be read${typeof pauseWindows.unreadable === "string" ? `: ${pauseWindows.unreadable}` : ""})`, inner, { color: "error" })); return { count: 0, lines }; }
  if (pauseWindows && pauseWindows.invalid) { lines.push(styler.cell(`(pause-windows file invalid: ${pauseWindows.invalid})`, inner, { color: "error" })); return { count: 0, lines }; }
  const list = (pauseWindows && pauseWindows.windows) ?? [];
  if (list.length === 0) { lines.push(styler.cell("(no pause windows · w to manage)", inner, { color: "dim" })); return { count: 0, lines }; }
  // The snapshot's instant, for `spendLines`' reason: a resume countdown painted from the wall clock makes
  // one snapshot render two frames.
  const now = Number.isFinite(fetchedAt) ? (fetchedAt as number) : Date.now();
  for (const w of list) lines.push(pauseRow(w, now, inner, styler));
  return { count: list.length, lines };
}

function pauseRow(w: any, now: number, inner: number, styler: any): string {
  const until = windowEndAt(w, now); // ms when this window resumes, or null when not active now
  const dot = until ? styler.fg("warning", "●") : styler.fg("dim", "○");
  const bits = [
    `${dot} ${styler.fg("accent", w.scope ?? "-")}`,
    styler.fg("text", `${w.from ?? "-"}–${w.to ?? "-"}`) + " " + styler.fg("dim", w.tz ?? "UTC"),
  ];
  if (w.days) bits.push(styler.fg("muted", `[${w.days.join(",")}]`));
  if (w.dateFrom || w.dateTo) bits.push(styler.fg("dim", `${w.dateFrom ?? "…"}→${w.dateTo ?? "…"}`));
  if (until) bits.push(styler.fg("warning", `resumes in ${humanizeMs(until - now) || "<1m"}`));
  return fitLine(bits.join(styler.fg("dim", "  ")), inner, styler);
}

/** The scoped limits (issue #242) as colored rows: used/cap per capped window, config-only concurrency. */
function limitLines(scopedLimits: any, scopedBudget: any, inner: number, styler: any, projects: any = null, dollars: any = null): { count: number; lines: string[] } {
  const lines: string[] = [];
  if (scopedLimits && scopedLimits.missing) { lines.push(styler.cell("(no scoped limits · m to manage)", inner, { color: "dim" })); return { count: 0, lines }; }
  if (scopedLimits && scopedLimits.unreadable) { lines.push(styler.cell(`(scoped-limits file cannot be read${typeof scopedLimits.unreadable === "string" ? `: ${scopedLimits.unreadable}` : ""})`, inner, { color: "error" })); return { count: 0, lines }; }
  if (scopedLimits && scopedLimits.invalid) { lines.push(styler.cell(`(scoped-limits file invalid: ${scopedLimits.invalid})`, inner, { color: "error" })); return { count: 0, lines }; }
  const list = (scopedLimits && scopedLimits.limits) ?? [];
  if (list.length === 0) { lines.push(styler.cell("(no scoped limits · m to manage)", inner, { color: "dim" })); return { count: 0, lines }; }
  // A row's dollar windows are the DOLLAR WINDOWS section's rows for the same file index (issue #507): the same
  // counter and the same `full` verdict, read once, so the two sections cannot disagree. A deployment row's index is
  // null, so it never matches a file row.
  const dollarRows: any[] = Array.isArray(dollars?.rows) ? dollars.rows : [];
  list.forEach((l: any, i: number) => lines.push(limitRow(l, scopedBudget?.rows?.[i] ?? null, inner, styler, projects, dollarRows.filter((r: any) => r?.index === i))));
  return { count: list.length, lines };
}

function limitRow(l: any, used: any, inner: number, styler: any, projects: any = null, dollarRows: any[] = []): string {
  // The dot goes amber when any capped window's used count has reached its cap (the next job refuses
  // scope-cap, or project-cap on a `project:<id>` row). Concurrency never drives the dot: per-scope in-flight is worker-process state this
  // panel cannot see, and the panel never invents a number -- `≤K at once` is config, stated as such.
  let atCap = false;
  const windows: string[] = [];
  for (const key of ["day", "week", "month"]) {
    if (!Number.isInteger(l[key])) continue;
    const u = used && Number.isFinite(used[key]) ? used[key] : null;
    const over = u !== null && u >= l[key];
    if (over) atCap = true;
    windows.push(styler.fg(over ? "warning" : "text", `${key} ${u ?? "-"}/${l[key]}`));
  }
  // The row's dollar windows (issue #507): a dollar-only row (a `model:` row, or a `project:` row with `weekUsd`) used to
  // show no cap at all here. Each is `window $spent+held/$cap`, after the concurrency, the order of the plain-text path
  // (`renderScopedLimits`). The CAP comes from the row's own field, so it stays on screen when the dollar read fails as a
  // whole (the counter is then `-`, DOLLAR WINDOWS' convention for an unread counter). The counter and the verdict come
  // from the DOLLAR WINDOWS row of the same window: amber and `full`, and the dot with it, when the next job at the
  // deployment's per-job cap would be refused `dollar-cap`, which is what the dot means for a count window. A full
  // window is drawn first among the row's dollar windows. The count windows still come before them, so on a row with
  // both a long row can clip the dollar cell; DOLLAR WINDOWS above names the full window in that case.
  const usdCells: { full: boolean; text: string }[] = [];
  for (const key of ["day", "week", "month"]) {
    let cap: number | null = null;
    try {
      cap = optionalUsdMicros(l[`${key}Usd`], `${key}Usd`);
    } catch {
      cap = null; // the shared parser already refused such a file; a hand-built row is skipped, never guessed
    }
    if (cap === null) continue;
    const d = dollarRows.find((r: any) => r?.window === key) ?? null;
    const full = d?.full === true;
    if (full) atCap = true;
    usdCells.push({ full, text: styler.fg(full ? "warning" : "text", `${key} ${usd(d?.counterMicros ?? null)}/${usd(cap)}${full ? " full" : ""}`) });
  }
  const usdWindows = [...usdCells.filter((c) => c.full), ...usdCells.filter((c) => !c.full)].map((c) => c.text);
  const dot = atCap ? styler.fg("warning", "●") : styler.fg("dim", "○");
  const bits = [`${dot} ${styler.fg("accent", l.scope ?? "-")}`, ...windows];
  if (Number.isInteger(l.concurrent)) bits.push(styler.fg("muted", `≤${l.concurrent} at once`));
  bits.push(...usdWindows);
  // Issue #596: the project's job size, after its windows, the plain-text path's order (`renderScopedLimits`, one helper).
  bits.push(...sizeBits(l).map((b) => styler.fg("muted", b)));
  // A project row (issue #499 part C) says how many members it caps, or that its project is missing, which the worker
  // refuses (doctor names it). Read from the projects file the worker reads; nothing when that is unreadable.
  const note = projectRowNote(l, projects);
  if (note) bits.push(styler.fg(note.missing ? "warning" : "muted", note.text));
  return fitLine(bits.join(styler.fg("dim", "  ")), inner, styler);
}


/** The project id a run record carries, or null (issue #499 part C). The fold's rule, so the panel and the costs agree. */
function recordProject(record: any): string | null {
  return projectKeyOf(record);
}

/**
 * The venue a run row names (issue #712): the record's `backend` when it is not `local`, else null. A record that names
 * none is a `local` run from before venues were recorded (the worker's own reading), so a `local` run keeps the row it
 * always had and only a run elsewhere gains the cell, `recordProject`'s posture.
 */
function recordVenue(record: any): string | null {
  const venue = typeof record?.backend === "string" && record.backend !== "" ? record.backend : "local";
  return venue === "local" ? null : venue;
}

/**
 * A `project:<id>` row's note for the limits view (issue #499 part C): how many members the project has, or that the
 * project is missing from the projects file the worker reads (the worker refuses such a row; doctor names it). Null
 * for any other row, and when the projects file does not load (its own line says so; a guess here would not).
 */
function projectRowNote(l: any, projects: any): { text: string; missing: boolean } | null {
  if (typeof l?.scope !== "string" || !l.scope.startsWith("project:")) return null;
  const id = l.scope.slice("project:".length);
  if (projects?.unset) return { text: "not in projects.json (PI_PROJECTS_FILE unset)", missing: true };
  if (!Array.isArray(projects?.projects)) return null;
  const p = projects.projects.find((x: any) => x?.id === id);
  if (!p) return { text: "not in projects.json", missing: true };
  const n = Array.isArray(p.members) ? p.members.length : 0;
  return { text: `${n} member${n === 1 ? "" : "s"}`, missing: false };
}

/** What the PROJECTS view's suggestions are capped by: each live host's own budget pair, or none read. */
function budgetShown(sizing: any): string {
  const n = sizing?.hostBudgetCount;
  if (!Number.isSafeInteger(n) || n === 0) return "no host budget read";
  return `capped by ${n} host budget${n === 1 ? "" : "s"}`;
}

/**
 * An exact call cut into the pieces it may be broken between: after the space that ends the tool's name, and after a
 * `{` or `,` OUTSIDE a JSON string (so before a key), and with `colon` also after a `:` outside one (between a key and
 * its value, for a panel too narrow for a whole `"scope":"project:<id>",`). Never inside a string: a scope broken mid-string and pasted back with the
 * line break (or the panel's indent) in it is a different scope, while whitespace between JSON tokens is still the
 * same JSON. An escaped quote inside a string does not end it.
 */
export function callPieces(text: string, colon = false): string[] {
  const pieces: string[] = [];
  let cur = "";
  let inString = false;
  let escaped = false;
  for (const ch of String(text ?? "")) {
    cur += ch;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === " " || ch === "{" || ch === "," || (colon && ch === ":")) {
      pieces.push(cur);
      cur = "";
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

/**
 * An exact call as lines of the PROJECTS view, each at most `iw` columns with its indent: never clipped (a clipped
 * call is a different call, or none) and never broken inside a JSON string (`callPieces`). The indent gives way
 * before a string would have to break: it is the usual six columns where the widest piece fits beside it, and less
 * (down to none) where it does not. Only a piece wider than the whole line (a panel narrower than any scope) is cut
 * at a column, as the last resort that still keeps every character on screen. A call on more than one line is
 * followed by one dim line saying to join them, since a terminal copies the breaks too.
 */
function callLines(text: string, iw: number, styler: any, indentMax: number): string[] {
  const w = Math.max(1, Math.trunc(iw) || 1);
  const loose = callPieces(text);
  const pieces = loose.some((p) => styler.visibleLen(p) > w) ? callPieces(text, true) : loose;
  const widest = Math.max(0, ...pieces.map((p) => styler.visibleLen(p)));
  const indent = " ".repeat(Math.max(0, Math.min(indentMax, w - widest)));
  const room = Math.max(1, w - indent.length);
  const rows: string[] = [];
  let cur = "";
  for (const piece of pieces) {
    if (styler.visibleLen(cur + piece) <= room) {
      cur += piece;
      continue;
    }
    if (cur) rows.push(cur);
    cur = "";
    if (styler.visibleLen(piece) <= room) cur = piece;
    else {
      const parts = wrapColumns(piece, room, styler);
      cur = parts.pop() ?? "";
      rows.push(...parts);
    }
  }
  if (cur) rows.push(cur);
  const out = rows.map((r) => fitLine(`${indent}${styler.fg("accent", r)}`, w, styler));
  if (rows.length > 1) for (const l of wrapColumns(CALL_JOIN_NOTE, Math.max(1, w - indentMax), styler)) out.push(fitLine(`${" ".repeat(indentMax)}${styler.fg("dim", l)}`, w, styler));
  return out;
}

/** The note under a call that took more than one line. */
export const CALL_JOIN_NOTE = "join the lines before running it";

/** One dimension's verdict in the PROJECTS view: a suggestion, a held raise, or null (fits / not enough runs). */
function sizingVerdict(dim: any, name: string, shown: (v: number) => string): string | null {
  if (dim.suggested) return `${name} ${shown(dim.suggested)} (${dim.reason}${dim.held === "cap" ? ", the most a live host offers" : ""})`;
  if (dim.held === "largest") return `${name} stays (${dim.reason}, ${Number.isSafeInteger(dim.cap) && dim.current > dim.cap ? "already above the most a live host offers" : "already the largest size a live host offers"})`;
  if (dim.held === "no-cap") return `${name} wants ${shown(dim.wanted)} (${dim.reason}, ${NO_CAP_WORDS[dim.capMissing] ?? NO_CAP_WORDS.unread}: no call)`;
  return null;
}

/**
 * Why a raise has no cap across the live hosts (`suggestSize`'s `capMissing`), worded apart: "no budget read" said of a
 * fleet whose budgets WERE read sends the operator looking for a registry fault that is not there.
 */
const NO_CAP_WORDS: Record<string, string> = {
  unread: "no host budget read as a number",
  "none-holds": "no live host's budget holds this size",
  off: "every live host's budget is off",
};

/**
 * A project's size lines in the PROJECTS view (issue #596, phase 3, DES-SIZE-SUGGESTIONS): its size, its runs' peaks
 * (p95 memory, p95 cores) and the verdict, from the worker's own `suggestSize` (index.ts reads the records); a
 * suggestion is spelled out on its own lines, then the EXACT `dispatch_limit_edit` call that applies it, then any fact
 * about the runs (information, no call). Everything after the first line WRAPS onto continuation lines and is never
 * clipped: a clipped call is a different call, or none. Never applied from here: the call is what an operator (or their
 * agent) runs, and its confirm is the decision. Every cell is digits, fixed words and the project id.
 */
function sizingLines(sizing: any, id: string, iw: number, styler: any): string[] {
  const s = sizing?.projects?.[id];
  if (!s) return [];
  const m = s.memory;
  const c = s.cpu;
  const size = `${formatMemory(m.current)}, ${cpusText(c.current)}`;
  const peaks = `p95 ${m.evidence?.p95MiB === null || m.evidence?.p95MiB === undefined ? "-" : formatMemory(m.evidence.p95MiB)}, ${c.evidence?.p95CoresCenti === null || c.evidence?.p95CoresCenti === undefined ? "-" : coresText(c.evidence.p95CoresCenti)}`;
  const verdicts = [sizingVerdict(m, "memory", formatMemory), sizingVerdict(c, "CPUs", formatCpus)].filter((v): v is string => v !== null);
  // the worker's one rule (`sizeRefusal`): no call exactly when every live host with an integer budget refuses the pair
  const over = s.refusal !== null && s.refusal !== undefined;
  const tone = over ? "error" : "warning";
  // "fits" only when BOTH dimensions were judged and fit; otherwise each dimension says what it is, so a CPU still short
  // of runs is never hidden behind memory's "fits", and both counts show when both lack runs.
  const judged = (d: any, sizeText: (v: number) => string) => (d.reason === "not-enough-runs" ? notEnoughRunsText(d, sizeText) : "fits");
  const headText = verdicts.length > 0 ? "suggest" : m.reason !== "not-enough-runs" && c.reason !== "not-enough-runs" ? "fits" : `memory ${judged(m, formatMemory)}, CPUs ${judged(c, cpusText)}`;
  const headTone = verdicts.length > 0 ? tone : "dim";
  const indent = "      ";
  const sub = Math.max(1, iw - indent.length);
  const push = (lines: string[], color: string) => {
    for (const l of lines) out.push(fitLine(`${indent}${styler.fg(color, l)}`, iw, styler));
  };
  // the verdict rides on the size line where it fits, and on its own line where it does not: never clipped
  const fits = styler.visibleLen(`    ${size} · ${peaks} · ${headText}`) <= iw;
  const out = [fitLine(`    ${styler.fg("muted", size)} · ${styler.fg("text", peaks)}${fits ? ` · ${styler.fg(headTone, headText)}` : ""}`, iw, styler)];
  if (!fits) push(wrapColumns(headText, sub, styler), headTone);
  if (verdicts.length > 0) push(wrapColumns(verdicts.join("; "), sub, styler), tone);
  if (typeof s.call === "string") out.push(...callLines(cellOf(s.call), iw, styler, indent.length));
  if (over) push(wrapColumns(`no live host admits it (${cellOf(s.words?.refusal ?? "")}): a job of it would wait for a host that never comes`, sub, styler), "error");
  // issue #865: `memoryCeiling` (the CPU count an OOM-killed run's tools counted at least) rides with the facts: information, no call
  for (const fact of [s.words?.memoryFact, s.words?.cpuFact, s.words?.memoryCeiling]) if (typeof fact === "string" && fact !== "") push(wrapColumns(cellOf(fact), sub, styler), "dim");
  // Issue #1610: each flow whose trigger sets a size, and any other that suggests something, with its own call or words.
  for (const f of flowSizesShown(s)) {
    const said = [sizingVerdict(f.memory, "memory", formatMemory), sizingVerdict(f.cpu, "CPUs", formatCpus)].filter((v): v is string => v !== null);
    const none = f.memory.reason !== "not-enough-runs" && f.cpu.reason !== "not-enough-runs" ? "fits" : `memory ${judged(f.memory, formatMemory)}, CPUs ${judged(f.cpu, cpusText)}`;
    push(wrapColumns(`flow ${cellOf(f.flow)}: ${formatMemory(f.memory.current)}, ${cpusText(f.cpu.current)}${f.sized ? " (its trigger's own)" : ""}: ${said.length > 0 ? said.join("; ") : none}`, sub, styler), said.length > 0 ? "warning" : "dim");
    if (typeof f.call === "string") out.push(...callLines(cellOf(f.call), iw, styler, indent.length));
    for (const words of [f.words?.refusal ? `no live host admits it (${f.words.refusal})` : "", f.words?.byHand]) if (words) push(wrapColumns(cellOf(words), sub, styler), "warning");
  }
  return out;
}

/**
 * The PROJECTS view's selectable rows: each project in the file, then each id the month's records carry that the file
 * no longer defines (a deleted or renamed project, or every id when the file does not load: PR #569's lab), marked
 * so, then the "(no project)" bucket (key null). The rows add up to the month: spend recorded under an id is never
 * dropped because today's file lacks it.
 */
function projectRows(snapshot: any, info: any = null): any[] {
  const list: any[] = Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects : [];
  const known = new Set(list.map((p: any) => p?.id));
  const orphans = (Array.isArray(info?.byProject) ? info.byProject : [])
    .map((r: any) => r?.key)
    .filter((k: any) => typeof k === "string" && k !== "" && !known.has(k));
  return [...list.map((p: any) => ({ key: p.id, project: p })), ...orphans.map((k: string) => ({ key: k, project: null, orphan: true })), { key: null, project: null }];
}

/**
 * The PROJECTS view (issue #499 part C): each project with its members and its spend this month, then the runs
 * recorded under no project. Spend is the cost fold's `byProject` (typed dollars through `fmtCost`, the panel's one
 * money renderer), keyed by the project id each RECORD carries, read once when the view opened.
 *
 * THE NAME is the operator's free text, and `projects.json` admits a bidi override or an invisible character in it.
 * It is ESCAPED (`escapeInterpreted`: such a character becomes visible `\u{...}` text, so the operator sees it is
 * there) and ISOLATED: it is the LAST thing on its line, so there is nothing after it for it to reorder, and the id it
 * names is drawn before it. Members are scopes the parser checked; they are drawn through `cellOf` like every cell.
 */
function projectsView(snapshot: any, info: any, selected: number, runProject: any, iw: number, styler: any): { title: string; lines: string[] } {
  const pv = snapshot?.projects;
  const count = Array.isArray(pv?.projects) ? pv.projects.length : 0;
  const title = `projects · ${count}`;
  const lines: string[] = [];
  if (pv?.unset) lines.push(styler.cell("PI_PROJECTS_FILE is unset: the worker reads no projects", iw, { color: "dim" }));
  else if (pv?.missing) lines.push(styler.cell("(the projects file is missing)", iw, { color: "error" }));
  else if (pv?.unreadable) lines.push(styler.cell(`(the projects file is unreadable: ${cellOf(pv.unreadable)})`, iw, { color: "error" }));
  else if (pv?.invalid) lines.push(styler.cell(`(projects file invalid: ${cellOf(pv.invalid)})`, iw, { color: "error" }));
  const spend = new Map<any, any>();
  if (info?.unreachable) lines.push(styler.cell(`spend unreadable (${cellOf(info.unreachable)})`, iw, { color: "error" }));
  else if (Array.isArray(info?.byProject)) {
    for (const r of info.byProject) spend.set(r?.key ?? null, r);
    lines.push(styler.cell("spend this month, by the project each run recorded", iw, { color: "dim" }));
  } else lines.push(styler.cell("spend not read (no records scan wired)", iw, { color: "dim" }));
  if (info?.sizing?.unreachable) lines.push(styler.cell(`sizes unreadable (${cellOf(info.sizing.unreachable)})`, iw, { color: "error" }));
  else if (info?.sizing) {
    lines.push(styler.cell(`sizes: p95 of ${SUGGEST_WINDOW_DAYS} days' runs · ${budgetShown(info.sizing)}`, iw, { color: "dim" }));
    if (Number.isSafeInteger(info.sizing.skipped) && info.sizing.skipped > 0) lines.push(styler.cell(`${info.sizing.skipped} run record${info.sizing.skipped === 1 ? "" : "s"} over 256 KiB skipped`, iw, { color: "warning" }));
    // Issue #761: the window's records a newer pi-dispatch wrote, which no suggestion reads, said beside the oversize ones.
    const newer = newerSkippedSentence(info.sizing.newerSkipped);
    if (newer) lines.push(styler.cell(newer, iw, { color: "warning" }));
  }
  const rows = projectRows(snapshot, info);
  rows.forEach((row: any, i: number) => {
    const cursor = i === selected ? styler.fg("accent", "›") : " ";
    const s = spend.get(row.key);
    const money = s ? `${fmtCost(s.cost)} · ${s.runs} run${s.runs === 1 ? "" : "s"}` : "no runs";
    const filtering = runProject === row.key ? styler.fg("warning", " · filtering runs") : "";
    if (row.orphan) {
      lines.push(fitLine(`${cursor} ${styler.fg("accent", cellOf(row.key))}  ${styler.fg("warning", "not in projects.json")}  ${styler.fg("text", money)}${filtering}`, iw, styler));
      return;
    }
    if (row.project === null) {
      lines.push(fitLine(`${cursor} ${styler.fg("muted", "(no project)")}  ${styler.fg("text", money)}${filtering}`, iw, styler));
      return;
    }
    const p = row.project;
    const n = Array.isArray(p.members) ? p.members.length : 0;
    const name = typeof p.name === "string" && p.name !== "" ? styler.fg("dim", ` · ${escapeInterpreted(p.name)}`) : "";
    lines.push(fitLine(`${cursor} ${styler.fg("accent", cellOf(p.id))}  ${styler.fg("muted", `${n} member${n === 1 ? "" : "s"}`)}  ${styler.fg("text", money)}${filtering}${name}`, iw, styler));
    for (const l of sizingLines(info?.sizing, p.id, iw, styler)) lines.push(l);
    for (const m of Array.isArray(p.members) ? p.members : []) lines.push(fitLine(`    ${styler.fg("dim", cellOf(escapeInterpreted(String(m))))}`, iw, styler));
  });
  return { title, lines };
}

/**
 * A cell of the ALLOCATION view read back from Valkey (a history row, a reason and its key): `cellOf` (a control byte
 * becomes a space) over `escapeInterpreted` (a bidi or format character becomes visible `\u{...}` text). The worker
 * writes these rows from enums and ids, so this is defence in depth against a key another writer set.
 */
function textCell(v: any): string {
  return v === null || v === undefined ? "-" : cellOf(escapeInterpreted(String(v)));
}

/**
 * An `alloc:log` row a revert can go back to: one that carries the weights of a split (applied, reverted, neutral,
 * expired, rebased). A refusal, a duplicate, a lost apply and an outside edit carry none.
 */
function revertible(row: any): boolean {
  const w = row?.weights;
  return w !== null && typeof w === "object" && !Array.isArray(w) && Object.keys(w).length > 0;
}

/**
 * How the revert question names its target, with the row's instant as the history shows it (`allocAt`). A row with a
 * plan names the plan. A row with none (neutral, default, `expired`) restores TODAY's neutral split, not that row's
 * weights (issue #507, the worker's `revert`), so the question says so and names the row it came from: an `expired`
 * row's id is the plan that ran out, never the one a `y` restores.
 */
function revertTargetName(row: any): string {
  const at = cellOf(allocAt(row?.at));
  return row?.planId && row?.outcome !== "expired" ? `plan ${cellOf(row.planId)} (${at})` : `the current neutral split (the ${cellOf(row?.outcome)} row of ${at})`;
}

/** One sentence for the footer from a revert's result: every branch names what happened, never a reason text. */
function revertNote(res: any): string {
  // "a due plan may move it again" (issue #507): a revert is a split, not a hold. The next portfolio run applies its plan
  // over it once the interval allows, and #507's end-to-end test saw a weekly portfolio cron do exactly that.
  if (res?.outcome === "reverted") return `reverted to ${res.planId ? cellOf(res.planId) : "the neutral weights"} (operator-revert); a due plan may move it again`;
  if (res?.outcome === "apply-failed") return `revert lost a race (${cellOf(res.reason)}): the split changed meanwhile, look again`;
  return `revert refused: ${cellOf(res?.reason ?? "unknown")}`;
}

/**
 * The ALLOCATION view (issue #504 part C): the envelope, each entry's floor, weight, allocation and spend in the
 * envelope window (with the Valkey key it counts under, which is what an operator seeds or reads with valkey-cli), the
 * applied plan, its per-project REASONS, and the history from `alloc:log`, newest first, with a cursor for `r`.
 *
 * THE REASONS are agent text (`REQ-DELEGATED-ALLOCATION`) and this is the one surface that draws them: read from
 * `alloc:plan` only (`readAllocations` with reasons, which no tool passes), ESCAPED (`escapeInterpreted`: a bidi
 * override or an invisible character becomes visible `\u{...}` text) and gated (`cellOf`), and ISOLATED: the last
 * thing on its line, after the id it belongs to, so it has nothing to reorder. The banner says when the newest outcome
 * is an edit no admin write announced (`envelope-changed-externally`).
 */
function allocationView(info: any, selected: number, iw: number, styler: any): { title: string; lines: string[] } {
  const e = info?.envelope;
  // The applied split's own total beside the split (issue #507, render.mjs `splitTotalMicros`): during an envelope
  // mismatch this host's file may hold another total, and the mismatch line below says which.
  const shownState = info && !info.loading && !info.unwired && !info.unreachable && !info.alloc?.unreachable ? info.alloc?.state ?? null : null;
  const total = e ? splitTotalMicros(shownState, e.totalMicros) : null;
  const title = e ? `allocation · ${cellOf(e.window)} · total ${usd(total)}` : "allocation";
  const dim = (t: string) => styler.cell(t, iw, { color: "dim" });
  const wrapped = (t: string, color: string) => wrapColumns(t, iw, styler).map((l) => styler.cell(l, iw, { color }));
  if (!info || info.loading) return { title, lines: [dim("reading the split")] };
  if (info.unwired) return { title, lines: [dim("not wired in this panel (no allocation reader)")] };
  if (info.unreachable) return { title, lines: wrapped(`unreadable (${cellOf(info.unreachable)})`, "error") };
  if (!e) return { title, lines: wrapped(cellOf(info.problem ?? "no envelope"), "dim") };
  const lines: string[] = [];
  const a = info.alloc ?? {};
  const log: any[] = Array.isArray(a.log) ? a.log : [];
  // The outside-edit notice: render.mjs `outsideEdit`, the rule and the words `/dispatch priorities` and the insights
  // page use too (issue #507). Historical, because the log cannot say whether that host still runs the edited file.
  const edit = outsideEdit(log, a.state?.envelopeDigest);
  if (edit) lines.push(...wrapped(cellOf(outsideEditText(edit)), "warning"));
  if (a.unreachable) lines.push(...wrapped(`split unreadable (${cellOf(a.unreachable)})`, "error"));
  const d = e.delegation ?? {};
  // Wrapped, not clipped (issue #507): with both writers named the rules ran past the frame and lost the plan length.
  lines.push(...wrapped(d.enabled ? `delegation on · ${(d.writers ?? []).join(", ")} · step ${d.maxStepPct}% · every ${d.minIntervalHours}h · plans up to ${d.maxPlanDays}d` : "delegation off: the neutral split applies", "dim"));
  if (a.stateProblem === "newer") lines.push(...wrapped("the applied split was written by a newer pi-dispatch: upgrade this console", "warning"));
  else if (a.stateProblem === "unreadable") lines.push(...wrapped("the applied split does not decode; the next pickup replaces it with the neutral split", "warning"));
  const st = a.state ?? null;
  if (st && st.envelopeDigest !== info.digest) lines.push(...wrapped(`the split was made for envelope ${cellOf(st.envelopeDigest)}, not this host's ${cellOf(info.digest)}: governed jobs here refuse as envelope-mismatch${total !== e.totalMicros ? `.${fileTotalText(usd(e.totalMicros))}` : ""}`, "warning"));
  const spend = a.spend ?? null;
  // During a mismatch an entry only the split names is listed too, marked (render.mjs `allocationRowIds`, issue #507).
  for (const { id, splitOnly } of allocationRowIds(e.floors, st, !!st && st.envelopeDigest !== info.digest)) {
    const weight = st?.weights?.[id] ?? e.defaultWeights?.[id];
    const bits = [
      styler.fg("accent", cellOf(id)),
      styler.fg("muted", `floor ${splitOnly ? "-" : usd(e.floors[id])}`),
      styler.fg("muted", `weight ${weight ?? "-"}`),
      styler.fg("text", `${usd(st?.allocations?.[id])}`),
      styler.fg("dim", splitOnly ? SPLIT_ONLY_MARK : `spent ${usd(spend?.projects?.[id]?.micros)}`),
    ];
    lines.push(fitLine(bits.join("  "), iw, styler));
    if (spend?.projects?.[id]?.key) lines.push(fitLine(`    ${styler.fg("dim", cellOf(spend.projects[id].key))}`, iw, styler));
  }
  // The headroom against the split it is headroom of (issue #507), `/dispatch priorities`' line word for word.
  if (st) lines.push(dim(`unallocated ${usd(st.unallocated)} · deployment spent ${usd(spend?.deployment?.micros)} of ${usd(total)}`));
  if (st) {
    const plan = st.planId ? `plan ${cellOf(st.planId)}` : "neutral, no plan";
    // The applied instant as the history shows one (`allocAt`, issue #507), so the line keeps its `until` at 80 columns.
    // Wrapped, not clipped (issue #507): with a long writer the line ran past 80 and the clip took `clamped`, the one word
    // that says the step cut the plan.
    lines.push(...wrapped(`${plan} · ${cellOf(st.writer)} · ${cellOf(allocAt(st.appliedAt))}${st.validUntil ? ` · until ${cellOf(String(st.validUntil).slice(0, 10))}` : ""}${st.clamped ? " · clamped" : ""}`, "text"));
    const reasons = st.reasons && typeof st.reasons === "object" ? st.reasons : {};
    for (const id of Object.keys(reasons).sort()) {
      lines.push(fitLine(`  ${styler.fg("accent", textCell(id))}${styler.fg("dim", ": ")}${styler.fg("text", textCell(reasons[id]))}`, iw, styler));
    }
  } else if (!a.unreachable && !a.stateProblem) {
    lines.push(dim("no split applied yet: the first host to look writes the neutral one"));
  }
  lines.push(dim("history, newest first (alloc:log)"));
  if (log.length === 0) lines.push(dim("(no outcomes yet)"));
  // The row's cells are `/dispatch priorities`' (render.mjs `allocAt`, `allocHostsShown`, `allocPlanId`, issue #507):
  // the instant as MM-DD HH:MM, the host only when the history names more than one, the plan id's first 8 digits, and
  // the plan id BEFORE the outcome and its reason. The reason is the longest and least needed cell (an
  // `envelope-changed-externally envelope-mismatch` row is 87 columns on one host), so when a row is clipped the clip
  // takes the reason's tail, never the id a revert names.
  const hosts = allocHostsShown(log);
  log.forEach((h: any, i: number) => {
    const cursor = i === selected ? styler.fg("accent", "›") : " ";
    const why = h.reason ? ` ${textCell(h.reason)}` : "";
    const bits = [
      `${cursor} ${styler.fg("dim", textCell(allocAt(h.at)))}`,
      ...(hosts ? [styler.fg("dim", clip(textCell(h.host), 10))] : []),
      styler.fg("muted", textCell(h.writer)),
      ...(h.planId ? [styler.fg("dim", textCell(allocPlanId(h.planId)))] : []),
      styler.fg(h.outcome === "refused" || h.outcome === "apply-failed" || h.outcome === "envelope-changed-externally" ? "warning" : "text", `${textCell(h.outcome)}${why}`),
      ...(h.clamped ? [styler.fg("dim", "clamped")] : []),
    ];
    lines.push(fitLine(bits.join("  "), iw, styler));
  });
  return { title, lines };
}

/** The running jobs a host's block lists before it counts the rest. */
const HOSTS_JOBS_SHOWN = 4;

/** A registry count back: a non-negative integer (a row's digits, or a number a reader already parsed), or null. */
function countOf(v: any): number | null {
  if (Number.isSafeInteger(v) && v >= 0) return v;
  return typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : null;
}

/** A host's name as the HOSTS view draws it: the escaped, control-free cell, so a row's text cannot style the panel. */
function hostName(v: any): string {
  return typeof v === "string" && v !== "" ? textCell(v) : "(no name)";
}

/**
 * A live row's budget in words. Each dimension is a published integer (what the jobs HOLD against it is what the budget
 * promised them: `memory 6g of 16g`), `off` (`no memory budget`), "" (the worker has not read it yet: it publishes ""
 * until its budget exists), or absent (a worker from before the budget fields). Never a guessed number.
 */
function budgetText(r: any): string {
  // Both numbers of a dimension in ONE unit: memory's is `formatMemory`'s `g` only when both are whole gigabytes, else
  // both in `m` ("0g of 6812m" read as two units).
  const dim = (label: string, budget: any, used: any, fmt: (u: number, b: number) => [string, string]) => {
    if (budget === undefined || budget === null) return { kind: "absent", text: `no ${label} budget published` };
    if (budget === "off") return { kind: "off", text: `no ${label} budget` };
    // "" is what a starting worker publishes before its budget exists; anything else that is not a positive integer is
    // no value a worker writes (`budgetField`: an integer, `off` or "", and a budget is floored above 0), so it is said
    // to be unreadable rather than read as not known yet.
    if (budget === "") return { kind: "unknown", text: `${label} budget not known yet` };
    if (typeof budget !== "string" || !/^[1-9]\d{0,14}$/.test(budget)) return { kind: "unreadable", text: `${label} budget unreadable` };
    const b = Number(budget);
    const u = countOf(used);
    const [usedShown, budgetShown] = fmt(u ?? 0, b);
    return { kind: "set", text: `${label} ${u === null ? "?" : usedShown} of ${budgetShown}` };
  };
  const memPair = (u: number, b: number): [string, string] => (u % 1024 === 0 && b % 1024 === 0 ? [formatMemory(u), formatMemory(b)] : [`${u}m`, `${b}m`]);
  const parts = [dim("memory", r?.budgetMemMiB, r?.usedMemMiB, memPair), dim("CPU", r?.budgetCpuCenti, r?.usedCpuCenti, (u, b) => [formatCpus(u), formatCpus(b)])];
  if (parts.every((p) => p.kind === "absent")) return "no host budget published";
  if (parts.every((p) => p.kind === "unknown")) return "budget not known yet";
  if (parts.every((p) => p.kind === "unreadable")) return "budget unreadable";
  const set = parts.filter((p) => p.kind === "set").map((p) => p.text);
  return [...(set.length > 0 ? [`promised ${set.join(", ")}`] : []), ...parts.filter((p) => p.kind !== "set").map((p) => p.text)].join(", ");
}

/**
 * The HOSTS view (issue #599 phase 3, `REQ-CAPACITY-INSIGHTS`): per host, the live lines from the registry rows the
 * tick already read (`hostRowOf`), then its last 7 days from the capacity report read when the view opened or on `u`
 * in it (`capacityInfo`, the report `pi-dispatch capacity` and `dispatch_capacity` print, `INT-CAPACITY-REPORT`),
 * labelled with the minute it was read, so a week read then never reads as contradicting the live lines above it.
 *
 * LIVE: the slots in use of the limit (the listed jobs that are not orphans plus the row's `jobsMore`; a worker from
 * before `jobs` falls back to its budget's running count; a list that does not parse, or a row with no beat time, is
 * `?`, never 0), what the budget has promised its jobs against the budget (or that a dimension is off, not known yet or
 * not published), who waits for it, and the row's age once it is older than the report trusts (`LIVE_FRESH_MS`). Then
 * up to `HOSTS_JOBS_SHOWN` running jobs, oldest first: id, project, size, age, an orphan (a container whose stop did not
 * take) marked; the rest are counted, running and orphaned apart.
 *
 * HISTORY: busy share, slots on average and at peak, time full, the wait p95 and the top projects, from the report as it
 * is, then the CLI's own caveats and history notes. MISSING HISTORY IS NEVER IDLE: a host whose history is not here
 * says why with the sentence every surface uses (`notSharedWhy`). Every value is
 * another host's or a record's: names and ids are escaped and gated (`textCell`), and every line is fitted to `iw`.
 */
function hostsView(snapshot: any, info: any, iw: number, styler: any): { title: string; lines: string[] } {
  const rows: any[] = Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : [];
  const report = info && !info.loading && Array.isArray(info.report?.hosts) ? info.report : null;
  // The moment the report was read (its `nowMs`): the 7 days are a reading taken then, not the live lines' now.
  const readAt = Number.isSafeInteger(report?.window?.toMs) ? `${new Date(report.window.toMs).toISOString().slice(11, 16)} UTC` : null;
  const last7 = readAt ? `last 7d to ${readAt}` : "last 7d";
  const byName = new Map<string, any>(report ? report.hosts.map((h: any) => [h?.name, h]) : []);
  const liveNames = new Set(rows.map((r: any) => r?.name));
  const historyOnly: any[] = report ? report.hosts.filter((h: any) => !liveNames.has(h?.name)) : [];
  const title = `hosts · ${rows.length} live · last 7d`;
  const lines: string[] = [];
  const wrapped = (t: string, color: string, indent = "") =>
    wrapColumns(t, Math.max(1, iw - indent.length), styler).map((l) => styler.cell(indent + l, iw, { color }));
  // Clauses joined by ` · ` and broken only BETWEEN them, so a line never starts with a separator; a clause wider than
  // the line on its own is wrapped at its spaces.
  const wrappedBits = (bits: string[], color: string, indent = ""): string[] => {
    const w = Math.max(1, iw - indent.length);
    const out: string[] = [];
    let cur = "";
    for (const bit of bits) {
      const next = cur ? `${cur} · ${bit}` : bit;
      if (styler.visibleLen(next) <= w) cur = next;
      else {
        if (cur) out.push(cur);
        if (styler.visibleLen(bit) <= w) cur = bit;
        else {
          const parts = wrapColumns(bit, w, styler);
          out.push(...parts.slice(0, -1));
          cur = parts[parts.length - 1] ?? "";
        }
      }
    }
    if (cur) out.push(cur);
    return out.map((l) => styler.cell(indent + l, iw, { color }));
  };
  const now = Number.isSafeInteger(snapshot?.fetchedAt) ? snapshot.fetchedAt : null;

  // Issue #1062: a registry read in part is said so; the rows it read are this read's (`registryPartText`).
  if (snapshot?.queue?.fleetDegraded) lines.push(...wrapped(snapshot.queue.registryReadInPart === true ? registryPartText(snapshot) : `host registry unreadable (${cellOf(snapshot.queue.fleetDegraded)}): the rows last read`, "warning"));
  if (!info || info.loading) lines.push(...wrapped("reading the last 7 days of run records", "dim"));
  else if (info.refreshing) lines.push(...wrapped("reading the last 7 days again", "dim"));
  else if (info.unwired) lines.push(...wrapped("history not wired in this panel (no capacity reader)", "dim"));
  else if (info.timedOut) lines.push(...wrapped(`history did not answer in time (${CAPACITY_READ_BOUND_MS / 1000} s): u reads it again`, "error"));
  else if (info.unreachable || info.error || !report) lines.push(...wrapped(`history unreadable (${cellOf(info.unreachable ?? info.error ?? "no report")})`, "error"));
  if (rows.length === 0 && historyOnly.length === 0) lines.push(...wrapped(report ? `no live host, and ${noRunText(report.coverage, "in the last 7d")}` : "no live host row", "dim"));

  const historyLines = (h: any, name: any): string[] => {
    if (!report) return wrapped(`last 7d: ${!info || info.loading ? "reading" : "not read"}`, "dim", "  ");
    const label = last7;
    if (!h) {
      // The report judges names by the worker's rule, so a row named outside it has no history line to show.
      const why = typeof name === "string" && WORKER_NAME_RE.test(name) ? "not in the report (its read did not see this host)" : "not counted (not a worker name)";
      return wrapped(`${label}: ${why}`, "warning", "  ");
    }
    if (!h.shared) return wrapped(`${label}: not here: ${notSharedWhy(h, report.coverage)}`, "warning", "  ");
    if (!(h.coveredMs > 0)) return wrapped(`${label}: no history here`, "dim", "  ");
    const out: string[] = [];
    const slots = Number.isSafeInteger(h.capacity?.slots) ? ` of ${h.capacity.slots}` : "";
    const bits = [`busy ${shareText(h.busyMs, h.coveredMs)}`, `avg ${milliText(h.avgMilli ?? 0)}${slots}, peak ${h.peak}`];
    if (h.fullMs !== null && h.fullMs !== undefined) bits.push(`full ${shareText(h.fullMs, h.coveredMs)}`);
    bits.push(h.waits?.n > 0 ? `wait p95 ${durationText(h.waits.p95Ms)}` : "no wait recorded");
    out.push(...wrappedBits([`${label}: ${bits[0]}`, ...bits.slice(1)], "text", "  "));
    const projects: any[] = Array.isArray(h.projects) ? h.projects : [];
    if (projects.length > 0) {
      const named = projects.map((p: any) => `${p?.project === null || p?.project === undefined ? "(no project)" : clip(textCell(p.project), 20)} ${durationText(p.runMs)}`);
      if (h.otherProjects) named.push(`${h.otherProjects.count} other${h.otherProjects.count === 1 ? "" : "s"} ${durationText(h.otherProjects.runMs)}`);
      out.push(...wrapped(`top: ${named.join(", ")}`, "muted", "  "));
    }
    // What these numbers leave out or infer, and what the history cannot see, in the CLI's own sentences (capacity-cli
    // `basisNote`, `hostCaveats`, `historyNotes`), so the panel cannot word a caveat differently or drop one. Never folded
    // into busy or idle.
    const cov = h.coverage ?? {};
    const basis = basisNote(h.capacity);
    const caveats = [...(basis ? [`slots: ${basis}`] : []), ...hostCaveats(cov)];
    if (caveats.length > 0) out.push(...wrapped(caveats.join("; "), "warning", "  "));
    out.push(...wrapped(historyNotes(h).join("; "), "dim", "  "));
    return out;
  };

  const jobRow = (j: any): string => {
    const age = now !== null && Number.isSafeInteger(j?.at) ? durationText(Math.max(0, now - j.at)) : "?";
    const size = Number.isSafeInteger(j?.m) && Number.isSafeInteger(j?.c) ? `${formatMemory(j.m)}, ${cpusText(j.c)}` : "no size";
    const project = j?.p ? clip(textCell(j.p), 16) : "(no project)";
    const tail = `  ${project}  ${size}  ${age}${j?.o ? "  orphan" : ""}`;
    const idWidth = Math.max(6, iw - 4 - styler.visibleLen(tail));
    return fitLine(`    ${styler.fg("accent", clip(textCell(j?.id), idWidth))}${styler.fg(j?.o ? "warning" : "muted", tail)}`, iw, styler);
  };

  const liveLines = (r: any): string[] => {
    const out: string[] = [];
    // A row with no readable beat time is no evidence the host runs (capabilities.mjs, and the report counts none of its
    // jobs), so its slots in use are `?`, never its list's count; a row older than the report trusts is stale. Its age
    // is `beatAgeOf`'s, the console's (issue #737): Valkey's measure of the row's last refresh where the reader had it,
    // else the host's own beat time, so a host whose clock runs behind reads as beating when it beats, never stale.
    const age = beatAgeOf(r);
    const undated = age === null;
    const stale = undated ? "no beat time" : age > LIVE_FRESH_MS ? `stale ${durationText(age)}` : "";
    const nameWidth = Math.max(8, iw - (stale ? styler.visibleLen(stale) + 2 : 0));
    out.push(fitLine(styler.bold(styler.fg("accent", clip(hostName(r?.name), nameWidth))) + (stale ? "  " + styler.fg("warning", stale) : ""), iw, styler));
    const listed: any[] | null = Array.isArray(r?.jobs) ? r.jobs : null;
    const running = undated ? null : listed ? listed.filter((j: any) => !j?.o).length + (countOf(r?.jobsMore) ?? 0) : r?.jobsUnreadable ? null : countOf(r?.budgetRunning);
    const limit = countOf(r?.concurrency);
    const bits = [running === null ? (limit === null ? "? running" : `? of ${limit} slots`) : limit === null ? `${running} running` : `${running} of ${limit} slots`];
    bits.push(budgetText(r));
    const waiting = countOf(r?.waiters);
    if (waiting !== null && waiting > 0) bits.push(`${waiting} waiting for the budget`);
    out.push(...wrappedBits(bits, "text", "  "));
    if (undated) out.push(...wrapped("its row carries no beat time, so it is no evidence the host runs: its jobs are not counted", "warning", "  "));
    else if (stale) out.push(...wrapped("its row is stale: its running jobs count up to its last beat", "warning", "  "));
    if (r?.jobsUnreadable) out.push(...wrapped("its list of running jobs could not be read: how many run is unknown", "warning", "  "));
    else if (!listed) {
      // `waiters` came with `jobs` (issue #599): a row that has the one and not the other is a worker still starting,
      // which publishes "" for both; a row with neither is a worker from before the fields.
      const why = r?.waiters !== undefined ? "its running jobs are not published yet (the worker is starting)" : running === null ? "it lists no running jobs (a worker older than this panel)" : `it lists no running jobs (a worker older than this panel): ${running} by its budget`;
      out.push(...wrapped(why, "dim", "  "));
    } else {
      const more = countOf(r?.jobsMore) ?? 0;
      if (listed.length === 0 && more === 0) out.push(styler.cell("    no job running", iw, { color: "dim" }));
      for (const j of listed.slice(0, HOSTS_JOBS_SHOWN)) out.push(jobRow(j));
      // The hidden rest, running and orphaned counted apart: an orphan holds no slot, as the slots line already says.
      const hidden = listed.slice(HOSTS_JOBS_SHOWN);
      const hiddenOrphans = hidden.filter((j: any) => j?.o).length;
      const hiddenRunning = hidden.length - hiddenOrphans + more;
      const rest = [...(hiddenRunning > 0 ? [`${hiddenRunning} more running`] : []), ...(hiddenOrphans > 0 ? [`${hiddenOrphans} orphaned container${hiddenOrphans === 1 ? "" : "s"}`] : [])];
      if (rest.length > 0) out.push(...wrapped(`+${rest.join(", ")}`, "dim", "    "));
      if (listed.some((j: any) => j?.o)) out.push(...wrapped("orphan: a container whose stop did not take, still held by the budget", "warning", "    "));
    }
    return out;
  };

  // Issue #712: each host's last published doctor run under its other lines, and a host that published one but has no
  // live row and no history drawn after them, so a host that went quiet still says what was wrong with it.
  const doctorRead = snapshot?.doctor && !snapshot.doctor.unreachable;
  const doctorByName = new Map<string, any>(doctorHostsOf(snapshot).map((d: any) => [d.name, d]));
  const doctorOf = (name: any): string[] => (doctorRead ? doctorLines(doctorByName.get(name), iw, styler) : []);
  if (snapshot?.doctor?.unreachable) lines.push(...wrapped(`doctor results unreadable (${cellOf(snapshot.doctor.unreachable)})`, "warning"));
  for (const r of rows) {
    if (lines.length > 0) lines.push(styler.cell("", iw));
    lines.push(...liveLines(r), ...historyLines(byName.get(r?.name), r?.name), ...doctorOf(r?.name));
  }
  for (const h of historyOnly) {
    if (lines.length > 0) lines.push(styler.cell("", iw));
    lines.push(fitLine(styler.bold(styler.fg("accent", clip(hostName(h?.name), Math.max(8, iw - 14)))) + "  " + styler.fg("dim", "no live row"), iw, styler));
    lines.push(...historyLines(h, h?.name), ...doctorOf(h?.name));
  }
  const drawn = new Set<any>([...rows.map((r: any) => r?.name), ...historyOnly.map((h: any) => h?.name)]);
  for (const d of doctorRead ? [...doctorByName.values()].filter((d: any) => !drawn.has(d.name)) : []) {
    if (lines.length > 0) lines.push(styler.cell("", iw));
    lines.push(fitLine(styler.bold(styler.fg("accent", clip(hostName(d.name), Math.max(8, iw - 14)))) + "  " + styler.fg("dim", "no live row"), iw, styler));
    lines.push(...doctorOf(d.name));
  }
  if (report) {
    lines.push(styler.cell("", iw));
    const cov = report.coverage ?? {};
    const notes: string[] = ["Jobs only: a machine busy with other work reads as idle", ...fleetRecordNotes(cov).map(textCell)];
    if (typeof cov.reason === "string" && cov.reason !== "") notes.push(textCell(cov.reason));
    lines.push(...wrapped(`${notes.join("; ")}.`, "dim"));
  }
  return { title, lines };
}

/** The warn and fail checks a host's doctor lines list before they count the rest. */
const DOCTOR_TUI_SHOWN = 4;

/**
 * A host's doctor lines in the HOSTS view (issue #712, `INT-DOCTOR-RESULTS-KEY`): its last published run's age and counts
 * (and `stale` once it is older than two of its own intervals), then up to `DOCTOR_TUI_SHOWN` failing and warning checks,
 * failing first, each with its fix. A host that published nothing says so, so an empty list never reads as healthy.
 * Labels are another host's redacted text, escaped and gated (`textCell`), and every line is fitted to `iw`.
 */
function doctorLines(row: any, iw: number, styler: any): string[] {
  const wrapped = (t: string, color: string, indent: string) =>
    wrapColumns(t, Math.max(1, iw - indent.length), styler).map((l) => styler.cell(indent + l, iw, { color }));
  if (!row) return wrapped("doctor: nothing published by this host yet", "dim", "  ");
  if (row.unreadable) return wrapped("doctor: its published result cannot be read", "warning", "  ");
  const age = Number.isSafeInteger(row.ageMs) ? `${durationText(row.ageMs)} ago` : "at an unknown time";
  const stale = doctorStale(row);
  const failing = Number.isSafeInteger(row.counts?.fail) && row.counts.fail > 0;
  const head = `doctor ${age}, ${doctorByText(row)}: ${doctorCountsText(row)}${stale ? ` · stale (runs every ${row.every}h)` : ""}${row.workerRun && row.by?.worker !== true ? " · replaced the worker's run" : ""}`;
  const out = wrapped(head, failing ? "error" : stale || row.counts?.warn > 0 ? "warning" : "muted", "  ");
  const problems = doctorProblems(row);
  for (const c of problems.slice(0, DOCTOR_TUI_SHOWN)) {
    out.push(...wrapped(`${c.level === "fail" ? "✗" : "⚠"} ${textCell(c.label ?? c.id)}`, c.level === "fail" ? "error" : "warning", "    "));
    if (c.fix) out.push(...wrapped(`→ ${textCell(c.fix)}`, "dim", "      "));
  }
  const hidden = problems.length - Math.min(problems.length, DOCTOR_TUI_SHOWN) + (Number.isSafeInteger(row.more) ? row.more : 0);
  if (hidden > 0) out.push(...wrapped(`+${hidden} more: the console's Fleet page lists them, and doctor on that host prints them`, "dim", "    "));
  return out;
}

/**
 * The VENUES view (issue #712, `DES-OPERATOR-CONSOLE`, the console Fleet page's Venues panel in the panel's width): one
 * line per venue in BACKENDS (the hosts that bless it, `*` where it is the default), then the selected venue: what it is,
 * who holds its credentials, what it serves, each blessing host's OpenShell engine, modes and gateway word, and its
 * fourteen properties as `label  word`, marked where a switch (`PI_EGRESS`) or an observation qualifies the word and
 * where a host's floor asks for it, with the three words in sentences below. From `venuesView` over the rows the tick
 * already read, so the view adds no read; every host name is another host's text and goes through `hostName`.
 */
function venuesPanelView(snapshot: any, selected: number, iw: number, styler: any): { title: string; lines: string[] } {
  const v = venuesView(snapshot?.hostBudgets);
  const sel = Math.min(Math.max(0, selected), v.venues.length - 1);
  const rows: any[] = Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : [];
  const title = `venues · ${v.venues.length} known · ${rows.length} live host${rows.length === 1 ? "" : "s"}`;
  const lines: string[] = [];
  const wrapped = (t: string, color: string, indent = "") =>
    wrapColumns(t, Math.max(1, iw - indent.length), styler).map((l) => styler.cell(indent + l, iw, { color }));
  const hostList = (names: string[]) => names.map((n) => hostName(n)).join(", ");
  const nameWidth = Math.max(...v.venues.map((x: any) => x.name.length));
  v.venues.forEach((x: any, i: number) => {
    const cursor = i === sel ? styler.fg("accent", "›") : " ";
    const on = x.blessedOn.length === 0 ? styler.fg("dim", "blessed on no live host") : styler.fg("text", x.blessedOn.map((n: string) => `${hostName(n)}${x.defaultOn.includes(n) ? "*" : ""}`).join(", "));
    lines.push(fitLine(`${cursor} ${styler.bold(styler.fg(i === sel ? "accent" : "text", x.name.padEnd(nameWidth)))}  ${on}`, iw, styler));
  });
  if (v.venues.some((x: any) => x.defaultOn.length > 0)) lines.push(styler.cell("  * the host's default venue", iw, { color: "dim" }));
  if (v.unpublished.length > 0) lines.push(...wrapped(`not published by ${hostList(v.unpublished)} (a worker older than this panel)`, "warning"));
  if (v.others.length > 0) lines.push(...wrapped(`blessed and not in this panel's table: ${v.others.map((o: any) => `${textCell(o.name)} (${hostList(o.blessedOn)})`).join("; ")}`, "warning"));
  for (const f of v.floors) lines.push(...wrapped(`floor on ${hostName(f.host)}: ${Object.entries(f.floor).map(([p, w]) => `${p}=${w}`).join(", ")}`, "muted"));

  const x = v.venues[sel];
  if (x) {
    lines.push(styler.cell("", iw));
    lines.push(fitLine(styler.bold(styler.fg("accent", x.name)), iw, styler));
    lines.push(...wrapped(x.describe, "dim", "  "));
    lines.push(...wrapped(`credentials: ${x.custody === "layer" ? "held by the venue's egress layer" : "in the job's container"}: ${x.custodyText}`, "text", "  "));
    for (const sv of x.serves) lines.push(...wrapped(`it ${sv.text ?? `${sv.key}: ${sv.word}`}`, sv.word === "yes" ? "text" : "muted", "  "));
    for (const o of x.openshell ?? []) {
      if (o.unpublished) {
        lines.push(...wrapped(`${hostName(o.host)}: OpenShell setup ${OPENSHELL_UNPUBLISHED_TEXT}`, "dim", "  "));
        continue;
      }
      lines.push(...wrapped(`${hostName(o.host)}: ${o.engine} engine, ${o.modes.length > 0 ? o.modes.join(" and ") : "no"} mode, ${GATEWAY_TEXT[o.gateway] ?? GATEWAY_TEXT.unknown}`, o.gateway === "local" ? "text" : "warning", "  "));
    }
    const labelWidth = Math.min(34, Math.max(...x.properties.map((p: any) => p.label.length)));
    for (const p of x.properties) {
      const marks = [...(p.armedBy ? [`only with ${p.armedBy}`] : []), ...(p.observedBy ? ["where observed"] : []), ...p.flooredOn.map((f: any) => `floor ${f.want} on ${hostName(f.host)}`)];
      const word = styler.fg(p.word === "enforced" ? "success" : p.word === "asserted" ? "warning" : "error", p.word.padEnd(8));
      const base = `  ${styler.fg("text", clip(p.label, labelWidth).padEnd(labelWidth))}  ${word}`;
      const tail = marks.join(", ");
      // The marks beside the word when they fit, else wrapped below it, so a floor's host is never the part a clip takes.
      if (marks.length === 0) lines.push(fitLine(base, iw, styler));
      else if (styler.visibleLen(base) + 2 + styler.visibleLen(tail) <= iw) lines.push(fitLine(`${base}  ${styler.fg("dim", tail)}`, iw, styler));
      else lines.push(fitLine(base, iw, styler), ...wrapped(tail, "dim", "    "));
    }
    lines.push(styler.cell("", iw));
    for (const word of ["enforced", "asserted", "absent"]) lines.push(...wrapped(`${word}: ${DECLARATION_TEXT[word]}`, "dim", "  "));
    if (x.properties.some((p: any) => p.observedBy)) lines.push(...wrapped("where observed: the word holds on a host that observes it (pi-dispatch doctor names the observation); elsewhere it counts as asserted", "dim", "  "));
    lines.push(...wrapped("The hosts' parts are what each worker published when it started. The console's Fleet page has each property's full question.", "dim", "  "));
  }
  return { title, lines };
}

/**
 * `RUNS`, or `RUNS · 2 hosts`, or `RUNS · this host only`.
 *
 * The mirror's degradation channel is what distinguishes the last one from a single-host deployment, and
 * the two must not read alike: "off" on a fleet means the other hosts are below the version floor or their
 * Valkey writes are failing, and an operator reading a short list needs to know it is short.
 */
function runsTitle(snapshot: any): string {
  const hosts: string[] = Array.isArray(snapshot?.runHosts) ? snapshot.runHosts : [];
  if (hosts.length > 1) return `RUNS · ${hosts.length} hosts`;
  const mirror = snapshot?.runMirror;
  if (typeof mirror === "string" && mirror.startsWith("unreachable")) return "RUNS · this host only";
  return "RUNS";
}

/** The interactive RUNS list, colored: cursor, id, target, flow, outcome (✔/⚠/✘), turns, tokens.
 * A cursor-following viewport of RUNS_VIEWPORT rows over the (up to 50) records, with `↑/↓ N more` edge
 * markers -- the frame stays the same height no matter how many records the read model served. */
function runLines(rows: any[], selected: number, inner: number, styler: any): string[] {
  if (!Array.isArray(rows) || rows.length === 0) return [styler.cell("(no runs)", inner, { color: "dim" })];
  const { top, count } = runsWindow(rows.length, selected);
  const out: string[] = [];
  if (top > 0) out.push(styler.cell(`↑ ${top} more`, inner, { color: "dim" }));
  for (let i = top; i < top + count; i++) out.push(runRow(rows[i], i === selected, inner, styler));
  const below = rows.length - top - count;
  if (below > 0) out.push(styler.cell(`↓ ${below} more`, inner, { color: "dim" }));
  return out;
}

/** The viewport over the run rows: centered on the cursor, clamped to the ends. A cursor outside the runs
 * section (negative `selected`, i.e. still up in the triggers) anchors the window at the top. */
function runsWindow(len: number, selected: number): { top: number; count: number } {
  const count = Math.min(len, RUNS_VIEWPORT);
  const want = selected >= 0 ? selected - Math.floor(RUNS_VIEWPORT / 2) : 0;
  const top = Math.min(Math.max(0, want), len - count);
  return { top, count };
}

/**
 * The browsable URL for a run record's target, or null. Only github is derivable: the record's target is
 * `repo#number`, and `https://github.com/<repo>/issues/<n>` resolves for BOTH kinds -- GitHub redirects
 * issues/N to pull/N when N is a PR, so one shape covers issues and pull requests without the record
 * having to say which. Everything else is null ON PURPOSE: gitlab/azure/forgejo run against
 * operator-hosted instances whose hosts are unknowable from the record, and a guessed URL an operator
 * would click is worse than no link at all.
 */
export function targetUrl(record: any): string | null {
  if (record?.kind !== "github" || typeof record?.target !== "string") return null;
  // The repo half excludes control bytes as well as whitespace, and that is the fix for a real hole
  // rather than tidiness (issue #337): JS `\s` does NOT include ESC, BEL or NUL, so `[^#\s]+` admitted
  // them, and the URL used to be emitted into an OSC-8 sequence a BEL terminates early. The DISPLAY half of
  // that same call was scrubbed and the URL half was not, which is exactly the byte the design entry
  // says must never reach a terminal from a stored field.
  const m = record.target.match(/^([^#\s]+)#(\d+)$/);
  // THROUGH `hasControls`, not a fifth spelling of the class inline: this was the one copy the first draft
  // of #382 left behind while claiming panel.mjs held the only one.
  if (!m || hasControls(m[1])) return null;
  return `https://github.com/${m[1]}/issues/${m[2]}`;
}

function runRow(row: any, sel: boolean, inner: number, styler: any): string {
  const cursor = sel ? styler.fg("accent", "›") : " ";
  if (row.kind === "active") {
    // The cancel hint rides the SELECTED row, not the footer -- the footer's width arithmetic has no
    // headroom for another hint (its own comment), and the key only means anything on this row anyway.
    // Issue #646: a steer-armed run's selected row adds its two message keys after the cancel key.
    const hint = sel ? ` ${styler.fg("dim", row.steerOpen === true ? "· x cancel · t steer · T follow-up" : "· x cancel")}` : "";
    const progress = activeProgressText(row.progress, row.phaseName, row.now);
    return fitLine(`${cursor} ${styler.fg("success", "● ACTIVE")} ${styler.fg("text", scrubControl(String(row.jobId ?? "-")))} ${styler.fg("dim", "running")}${progress ? ` ${styler.fg("muted", `· ${progress}`)}` : ""}${hint}`, inner, styler);
  }
  const r = row.record ?? {};
  // The LIST pane renders the same stored fields as the drill-in and into the same terminal, so it holds
  // the same property (issue #337). The issue named RUN_DETAIL, but a belt that stops at one pane while
  // the row above it prints the same field raw is a belt the next reader will assume covers both.
  const cell = cellOf; // the shared rule (issue #367); this name is what the rest of the function reads
  const tree = r.chainDepth > 0 ? styler.fg("dim", "└ ") : "";
  // The replica badge sits beside the chain glyph because it answers the same question the glyph does --
  // "is this run one of a set, and which one" -- and a row that is silently one of two racing jobs is the
  // one misreading this list can produce. Absent on an unreplicated run, so today's rows are unchanged.
  const rep = r.replica > 0 ? styler.fg("warning", `r${cell(r.replica)}/${cell(r.replicas ?? "?")} `) : "";
  const sep = styler.fg("dim", " · ");
  // No `targetUrl` call here any more: this row printed the target as a link and now prints it as text, and
  // the `y` copy seam asks `targetUrl` itself. Leaving the call would have been a dead read with a comment
  // explaining a caller that does not exist.
  const targetCell = styler.fg("muted", cell(r.target));
  // The run's project (issue #499 part C), after its target, only when the record carries one: a run outside every
  // project, and one recorded before projects existed, keeps the row it always had.
  const project = recordProject(r);
  const cells = [
    styler.fg("text", cell(r.jobId)),
    // NO HYPERLINK, deliberately (issue #382). The gate over every pane line can only allowlist a SHAPE, and
    // an attacker's link in a trigger field has the same shape as ours, so the panel stopped emitting the
    // shape it cannot tell apart from theirs. `targetUrl` survives for the `y` copy seam, which asks it
    // directly. The target text prints either way; what is lost is a click.
    targetCell,
    ...(project === null ? [] : [styler.fg("syntaxType", project)]),
    styler.fg("accent", cell(r.flow)),
    loadedNoteColored(r, styler) ?? outcomeColored(r.outcome, r.reason, styler),
    styler.fg("dim", `${cell(r.turns)}t`),
    styler.fg("dim", Number.isFinite(r.tokens?.total) ? fmtTokens(r.tokens.total) : "-"),
    // Last, so a narrow frame clips the venue before the outcome; only a run off `local` carries it (`recordVenue`).
    ...(recordVenue(r) === null ? [] : [styler.fg("muted", cell(recordVenue(r)))]),
    // The reason's token LAST of all (issue #710, round 1): the outcome cell says the word, and a token beside it
    // (`✘ failed (job-image-observable-runner-unsupported)`, 51 columns) pushed the turns and the tokens off an 80-column
    // row. Here a narrow frame clips the token first, the token the drill-in explains in a sentence.
    ...(reasonToken(r.outcome, r.reason) === null ? [] : [styler.fg("dim", cell(reasonToken(r.outcome, r.reason)))]),
  ];
  return fitLine(`${cursor} ${tree}${rep}${cells.join(sep)}`, inner, styler);
}

function outcomeColored(outcome: any, reason: any, styler: any): string {
  // Compared against the RAW values and rendered from scrubbed ones, so a control byte can change what a
  // row looks like but never what it says a run did.
  // The console's words (issue #710, words.mjs): completed, refused, failed, and the reasons that change the word
  // (`REASON_WORDS`): awaiting input (a completed run waiting on a person, REQ-AWAIT-INPUT: the word "done" once told the
  // operator nothing waited on them), cancelled, and the recovery ends, which read failed. A reason the word does not
  // say is its own cell at the row's end (`reasonToken`). An outcome this release does not know prints as itself, as a
  // failure.
  const w = outcomeWord(outcome, reason);
  const word = w.known ? w.word : scrubControl(String(outcome ?? "failed"));
  return styler.fg(w.tone, `${w.glyph} ${word}`);
}

/**
 * Issue #800: a completed run that lacked its flow or an extension, in the console's words and a warning's glyph and tone,
 * so a clean exit does not read as fine. Fixed words, and the record's outcome stays completed. Null for every other run.
 */
function loadedNoteColored(record: any, styler: any): string | null {
  const note = outcomeNote(record);
  return note === null ? null : styler.fg("warning", `⚠ ${note.charAt(0).toLowerCase()}${note.slice(1)}`);
}

/** The reason a list row names after its other cells: a reason the outcome's word does not already say, or null. */
function reasonToken(outcome: any, reason: any): any {
  // A reason that is no token (an older worker's error text) is shown nowhere, here as on the console.
  const token = recordReason({ reason });
  if (token === null) return null;
  return outcomeWord(outcome, token).says ? null : token;
}

/** A compact colored settings summary (the full editor is the `s` drill-in). */
function settingsLines(settings: any, inner: number, styler: any): string[] {
  if (settings && settings.invalid) return [styler.cell(`settings invalid: ${settings.invalid}`, inner, { color: "error" })];
  const o = (settings && settings.overlay) ?? {};
  const kv = (k: string, v: any) => styler.fg("muted", k) + " " + styler.fg("text", v === undefined ? "·" : String(v));
  // Token caps render compact (5000000 -> "5M") so the limits line never clips on a narrower overlay.
  const tk = (k: string, v: any) => styler.fg("muted", k) + " " + styler.fg("text", Number.isInteger(v) ? fmtTokens(v) : "·");
  const pctVal = Number.isInteger(o.softHoldPct) ? `${o.softHoldPct}%` : "·";
  const gap = styler.fg("dim", "   ");
  const l1 = [kv("model", o.model), kv("provider", o.provider), kv("maxTurns", o.maxTurns), tk("maxTokens", o.maxTokens)].join(gap);
  const l2 = [kv("dailyCap", o.dailyCap), tk("dailyTokenCap", o.dailyTokenCap), kv("concurrency", o.concurrency), styler.fg("muted", "softHold") + " " + styler.fg("text", pctVal)].join(gap);
  return [fitLine(l1, inner, styler), fitLine(l2, inner, styler)];
}

/**
 * The TRIGGER_DETAIL drill-in, three scannable sections: MATCHES (what fires it), RUNS (what it produces),
 * and a per-kind TRUST MODEL. The flow lives once in the header, so the sections carry only distinct facts —
 * no crammed "produces" line. Read-only; `e`/`x` drive edit/delete through the command loop. Every line is
 * `inner` cols.
 */
function renderTriggerDetail(raw: any, inner: number, styler: any, sched: any = null, staged: any = null, fetchedAt?: number, instructionsText: any = null, overlayMcp: any = null, bundles: any = null, defaultVenue: string | null = null): string[] {
  if (!raw) return [styler.cell("(no trigger)", inner, { color: "dim" })];
  const t = scrubTrigger(raw); // the rule at the door: see `scrubTrigger`
  const out: string[] = [];
  const kv = (k: string, v: string, color = "text") =>
    fitLine(styler.cell(k, 12, { color: "muted" }) + " " + styler.fg(color, v), inner, styler);
  const blank = () => out.push(styler.cell("", inner));
  const section = (label: string) => out.push(styler.divider(label, null, inner));
  // A value that may be wider than the 53 columns `kv` leaves WRAPS under a blank label instead of being
  // clipped (issue #482): a skills path or the instructions text cut at the frame would show the operator
  // a different path, or half a sentence, while looking whole. `maxLines` bounds a pane that has no scroll;
  // what it holds back is COUNTED on a dim line, never silently dropped.
  const kvWrap = (k: string, v: string, color: string, maxLines = Infinity) => {
    const parts = wrapColumns(v, inner - 13, styler);
    parts.slice(0, maxLines).forEach((part, i) => out.push(kv(i === 0 ? k : "", part, color)));
    if (parts.length > maxLines) out.push(kv("", `${styler.glyphs?.ellipsis ?? "…"} ${parts.length - maxLines} more line(s) in triggers.json`, "dim"));
  };

  // Header: kind badge -> flow, plus a health marker for cron (✔ healthy / ⚠ overdue) derived from the
  // scheduler's overdueMs. A trigger with no matching scheduler shows no health marker rather than a guess.
  let header = styler.fg(KIND_COLOR[t.type] ?? "muted", t.type ?? "?") + "  " + styler.bold(styler.fg("text", `→ ${t.flow ?? commandSlashLabel(t) ?? "-"}`));
  if (t.type === "cron" && sched) {
    const healthy = !sched.overdueMs;
    // One that is off and installed all the same (issue #1359) is neither: it can still start what a person switched off.
    header += "   " + (t.off === true ? styler.fg("warning", "⚠ off, still installed") : healthy ? styler.fg("success", "✔ healthy") : styler.fg("warning", `⚠ overdue ${formatDuration(sched.overdueMs)}`));
  }
  out.push(fitLine(header, inner, styler));

  // Issue #1359: the name the operator gave it, and that it is switched off, before anything it would do.
  if (typeof t.name === "string") out.push(kv("name", t.name, "accent"));
  if (t.off === true) out.push(kv("switched off", t.type === "cron" && sched ? "runs only where a machine's file has it on" : t.type === "comment" ? "starts nothing; comments still reach what it began" : "nothing starts it; jobs it queued before go on", "warning"));

  // MATCHES — the condition that fires this trigger.
  blank();
  section("matches");
  if (t.type === "cron") {
    out.push(kv("schedule", `${t.pattern ?? "-"}`));
    // next fire + countdown, and drift/stalls, from the resident scheduler + the stall backstop counter.
    // `next` is real (BullMQ scheduler); `last` fire time is not stored on the scheduler, so it is omitted
    // rather than faked. Absent scheduler -> next unknown.
    if (sched) {
      // The snapshot's instant, for `spendLines`' reason.
      const inMs = typeof sched.next === "number" ? sched.next - (Number.isFinite(fetchedAt) ? (fetchedAt as number) : Date.now()) : NaN;
      const next = typeof sched.next === "number" ? `${formatTs(sched.next)} (${humanizeMs(inMs) ? `in ${humanizeMs(inMs)}` : "due"})` : "—";
      out.push(kv("next fire", next, "accent"));
      const drift = sched.overdueMs ? formatDuration(sched.overdueMs) : "0s";
      out.push(kv("health", `drift ${drift} · stalls ${sched.stalls}/${sched.stallMax}`, sched.overdueMs ? "warning" : "success"));
    }
  } else if (t.type === "after_merge") {
    out.push(kv("a merge of", (t.paths ?? []).join(" · ") || "-", "success"));
    out.push(kv("proof", t.main?.proof === "checks" ? "the repository's own checks; nothing runs" : "a run of its flow"));
    out.push(kv("while it fails", `${t.main?.hold === false ? "merges go on" : "merges of those files wait"}; ${t.main?.fix ? `the automation of ${t.main.fix} fixes it` : "nothing fixes it by itself"}`));
  } else if (t.type === "label" || t.type === "pull_request") {
    if (t.type === "pull_request") out.push(kv("PR actions", (t.action ?? []).join(", ") || "-"));
    // A close-only rule's narrowing and one-shot state render here too (issue #231): the list row
    // shows both, and this detail view must not tell less than the row it drills into.
    if (t.type === "pull_request" && Number.isInteger(t.number)) out.push(kv("item", `#${t.number}`, "success"));
    if (t.once === true) out.push(kv("one-shot", spentMark(t.disarmed), t.disarmed ? "dim" : "accent"));
    out.push(kv("any of", (t.any ?? []).join(" · ") || "-", "success"));
    out.push(kv("all of", (t.all ?? []).join(" · ") || "-", "success"));
    out.push(kv("none of", (t.none ?? []).join(" · ") || "-", "error"));
  } else if (t.type === "comment") {
    out.push(kv("phrase", `"${t.phrase ?? "-"}"`));
  } else if (t.type === "issue") {
    // The close-trigger kind (issue #231): the action word, the item it is narrowed to, and the
    // one-shot state. `spent` renders dim rather than warning: a spent one-shot is a rule that
    // finished its job, not a risk.
    out.push(kv("issue actions", (t.action ?? []).join(", ") || "-"));
    if (Number.isInteger(t.number)) out.push(kv("item", `#${t.number}`, "success"));
    if (t.once === true) out.push(kv("one-shot", spentMark(t.disarmed), t.disarmed ? "dim" : "accent"));
  }

  // RUNS — what it produces when it fires. One fact per row.
  blank();
  section("runs");
  if (OWN_START_TYPES.includes(t.type) && t.repository) {
    // Issue #834: a cron run on a repository: its forge and repository, never a folder.
    out.push(kv("job", `${t.forge}`, "success"));
    out.push(kv("repository", `${t.repository ?? "-"}`, "success"));
  } else if (t.type === "cron") {
    out.push(kv("job", "local", "success"));
    out.push(kv("folder", `${t.folder ?? "-"}`, "success"));
  } else {
    // The forge is read from the entry, never assumed: with two forges configured, "which one does this
    // trigger listen to" is the first question the drill-in has to answer, and guessing github would be
    // wrong for half the file.
    out.push(kv("job", t.forge ?? "-", "accent"));
    out.push(kv("target", forgeTargetLabel(t?.forge), "accent"));
  }
  // Every kind may name its model since #502, so the row is shared: the forge branch used to print a
  // hard "deployment default" that became untrue the day a webhook trigger could choose. Provider and
  // turn limit get a row only when set, because their absence is already said by the model row's default.
  out.push(kv("model", t.model ?? "deployment default", t.model ? "accent" : "dim"));
  if (typeof t.provider === "string" && t.provider !== "") out.push(kv("provider", t.provider, "accent"));
  if (Number.isInteger(t.maxTurns) || isNoLimit(t.maxTurns)) out.push(kv("maxTurns", turnLimitText(t.maxTurns), isNoLimit(t.maxTurns) ? "warning" : "accent"));
  // Issues #501 and #502: which models the jobs may call, in full, and the per-job dollar cap, each set by hand in
  // the triggers file and by no tool. A row only when set, like provider and maxTurns above: absent, the jobs run
  // under the deployment's list and cap, and a trigger that sets neither keeps exactly the pane it had.
  if (Array.isArray(t.models) && t.models.length > 0) kvWrap("models", t.models.map((m: any) => cellOf(m)).join(", "), "accent");
  if (t.modelSelection?.strategy === "random") kvWrap(t.modelPool?.name ? `shared pool ${t.modelPool.name}` : "random pool", t.modelSelection.candidates.map((m: any) => cellOf(m)).join(", "), "accent");
  if (Array.isArray(t.fallbackModels) && t.fallbackModels.length > 0) kvWrap("fallbacks", t.fallbackModels.map((m: any) => cellOf(m)).join(", "), "accent");
  if (isNoLimit(t.maxCostUsd)) out.push(kv("max cost", "no limit of its own", "warning"));
  else if (t.maxCostUsd) out.push(kv("max cost", `$${cellOf(t.maxCostUsd)} per job`, "accent"));
  // The portfolio flag (issue #507), the row badge's fact in words: what the job may write back. A row only when set, so
  // every other pane is byte-identical; `accent` for the row badge's reason.
  if (t.portfolio === true) out.push(kv("portfolio", "its jobs write the budget split", "accent"));
  // A command trigger's full `/name args` line (issue #189): the list and header show the name only,
  // and this drill-in is where the args belong -- the reviewed file staged them, the operator's own
  // session shows them. Rendered only when armed, on both branches, because all four kinds can carry
  // a command; a flow trigger's pane stays byte-identical.
  if (typeof t.command === "string" && t.command.trim() !== "") out.push(kv("command", `/${t.command.trim()}`, "accent"));
  // Same shape as the model row -- a per-trigger override of a deployment default -- and rendered on BOTH
  // branches, because unlike model, all four kinds can carry an image. The dim "deployment default" is
  // deliberate rather than an omitted row: a missing row would read as "I don't know", this reads as
  // "I checked". Which image runs is which code runs, so it is not a fact to leave implicit.
  out.push(kv("image", t.image ?? "deployment default", t.image ? "accent" : "dim"));
  // #227, and it earns its row by the same argument the image row states: the dim "deployment default" is
  // "I checked". Where the box was BUILT bounds what the box can be, so it is not a fact to leave implicit.
  // This row is what the trigger REQUESTED, readable before anything runs; the venue a job actually resolved
  // to is the run record's `backend` (#277), shown in RUN_DETAIL. Both are needed, because the record can
  // only confirm a venue after the job was picked up.
  out.push(kv("backend", t.backend ?? "deployment default", t.backend ? "accent" : "dim"));
  // #291, beside the image row by the issue's own instruction: what the box CANNOT DO is not a fact to
  // leave implicit, and the dim "full pinned tool set" is the image row's "I checked", not an omission.
  // `accent` rather than `warning` when armed: this row is a NARROWING, and warning on this pane is
  // reserved for spend and for what leaves the job (the resume/replicas rows directly below).
  out.push(kv("excludeTools", Array.isArray(t.excludeTools) && t.excludeTools.length > 0 ? `${t.excludeTools.join(", ")} removed` : "full pinned tool set", Array.isArray(t.excludeTools) && t.excludeTools.length > 0 ? "accent" : "dim"));
  // The skills dir IN FULL (issue #482): the LIST row names its basename only, on the promise that the whole
  // path lives here, which it did not. `accent` when set, the dim "I checked" default when not, the image
  // row's shape: an operator-authored directory overrides what the agent can do, it is not a risk badge.
  kvWrap("skills", t.skillsDir ? cellOf(t.skillsDir) : "none injected", t.skillsDir ? "accent" : "dim");
  // The instructions TEXT, which the display record does not carry: it arrives on its own snapshot key,
  // because the record is the model-callable `dispatch_triggers` result and this overlay is not model
  // context. Scrubbed like every operator string (a newline becomes a space and the wrap folds it), and
  // capped at six lines, since up to 2000 characters would otherwise push the trust model off the pane.
  // `true` without text is a file changed between reads of an older panel: said, not faked.
  const insText = typeof instructionsText === "string" && instructionsText.trim() !== "" ? cellOf(instructionsText) : null;
  if (t.mayMerge === true) kvWrap("may merge", "yes, through the forge’s checks and approvals", "accent", 6);
  kvWrap("instructions", insText ?? (t.instructions === true ? "attached (text not read)" : "none"), t.instructions === true || insText ? "accent" : "dim", 6);
  // Rendered on BOTH branches and on every kind, with the same "I checked" dim default the image row uses.
  // `warning` when armed, because this is the one row on this pane that describes something LEAVING the
  // job: everything above says what the job runs, this says what it writes down and hands to the next one.
  out.push(kv("resume", t.resume === true ? "continues the previous session" : "cold start", t.resume === true ? "warning" : "dim"));
  // Secrets get a row of their own beside resume, so the three #482 fields read alike here as on the LIST
  // row; the trust-model lines below still say what binding them means. `warning` when bound, for the
  // row badge's reason: this is what the job can REACH. Count and profile name, never the references.
  kvWrap("secrets", t.secrets > 0 ? `${t.secrets} bound${t.secretsProfile ? ` via profile ${cellOf(t.secretsProfile)}` : ""}` : "none bound", t.secrets > 0 ? "warning" : "dim");
  // The project secret bundle (issue #704), beside the secrets it adds to: only when the deployment binds one, so every
  // other drill-in is byte-identical. A cron trigger belongs to its folder's project; a webhook trigger to none until
  // a repository does, so its row says which bundles its jobs may hold. `warning` for the secrets row's reason.
  const bundleAt = bundles ? triggerBundleOf(raw, bundles) : null;
  const bundleIds = Array.isArray(bundles?.bundles) ? bundles.bundles.map((b: any) => cellOf(b.id)) : [];
  if (bundles) {
    if (bundleAt?.optedOut) kvWrap("bundle", `opted out${bundleAt.id !== null ? ` of ${cellOf(bundleAt.id)}` : " of every project's bundle"} (run.secretBundle: false)`, "accent");
    else if (bundleAt?.id) kvWrap("bundle", `${cellOf(bundleAt.id)}: its project's whole environment`, "warning");
    else if (t.type === "cron") kvWrap("bundle", "none: the folder is in no bundled project", "dim");
    else kvWrap("bundle", `a job on a bundled project's repository holds it (${bundleIds.join(", ")})`, "warning");
  }
  // The same "I checked" dim default, for the one field on this pane that changes what a delivery COSTS
  // (REQ-REPLICA-RUNS). `warning` when armed: this row is a multiplier, and a multiplier that renders like
  // a preference is the polarity mistake 0.1.4 shipped a fix for on [packages].
  out.push(kv("replicas", t.replicas > 1 ? `${t.replicas} sandboxes race this flow` : "one run per delivery", t.replicas > 1 ? "warning" : "dim"));
  // REQ-MCP-OPERATOR-SERVERS: the servers the jobs connect, by name, `warning` for the secrets row's reason.
  kvWrap("mcp", Array.isArray(t.mcp) && t.mcp.length > 0 ? t.mcp.map((n: any) => cellOf(n)).join(", ") : "none", Array.isArray(t.mcp) && t.mcp.length > 0 ? "warning" : "dim");

  // TRUST MODEL — who authorizes it, how it dedups, which service owns it.
  blank();
  section("trust model");
  // Every trust-model bullet WRAPS under its own indent (issue #482). They were clipped at the pane's inner
  // width, so the secrets disclosure read "the job holds no vau…" and "the egress allowli…": the one
  // block written to be read in full was the one the frame cut. A bullet that fits is byte-identical.
  const bullet = (text: string, color: string) =>
    wrapColumns(text, inner - 2, styler).forEach((part, i) => out.push(fitLine(styler.fg("border", i === 0 ? "· " : "  ") + styler.fg(color, part), inner, styler)));
  for (const line of trustModel(t)) bullet(line, "text");
  // A trigger that did not decline (`run.packages: false`) additionally loads the operator-staged
  // third-party pi packages into the job — name+version, so the operator sees exactly which pinned code this
  // trigger runs, plus the one-line consequence. Display only: declining is an edit to the reviewed triggers
  // file, never a panel key.
  // Each MCP server the trigger names, as the overlay offers it now: where it runs, how its tools are reached, and the
  // variable NAMES it is handed. A name the overlay does not offer, turns off or refuses is said here, before the
  // pickup refuses the job for it.
  if (Array.isArray(t.mcp) && t.mcp.length > 0) {
    for (const name of t.mcp) bullet(mcpServerLine(name, overlayMcp), "warning");
    bullet("an MCP server's tools and text are input the job did not write; a stdio server runs code with the variables it names", "warning");
  }
  if (t.packages === true) {
    const loads = (text: string) => bullet(text, "warning");
    loads(`packages loaded · ${stagedNames(staged)}`);
    loads("third-party code on adversarial input, open network egress");
  }
  // The disclosure, stated where an operator is already reading the trust model rather than only in
  // SECURITY.md. A transcript is strictly MORE PII-bearing than the raw job log, which is opt-in and off
  // by default for exactly this reason -- and unlike that log it must exist for the feature to work.
  if (t.resume === true) {
    const keeps = (text: string) => bullet(text, "warning");
    keeps("persists the agent transcript to PI_SESSIONS_DIR");
    keeps("issue text, file contents, tool output, the agent's own reasoning");
    keeps("replayed into the next job on the same branch; forks never resume");
  }
  // The sharpest disclosure on this panel, and it belongs where an operator is already reading the trust
  // model. [image] and [skills] change what the agent can DO; this changes what it can REACH. The COUNT and
  // the profile NAME, never the references: this view renders on the operator's own host, but the same
  // record feeds the model-callable read tool, and a reference list is the map of their vault.
  if (t.secrets > 0) {
    const holds = (text: string) => bullet(text, "warning");
    holds(`${t.secrets} vault secret(s) injected${t.secretsProfile ? ` via profile ${t.secretsProfile}` : ""}`);
    holds("resolved on the host before the container; the job holds no vault credential");
    // Issue #712: WHO HOLDS THEM is the venue's (`credentialCustody`), so the line follows the trigger's own run.backend,
    // else the deployment default (`PI_BACKENDS[0]`). On a `layer` venue (OpenShell) the agent holds placeholders, and
    // saying "the agent can read them" there would overstate the exposure the operator is weighing. A venue this panel
    // cannot name keeps the container line, the wider claim.
    holds(CUSTODY_TEXT[venueCustody(t.backend ?? defaultVenue) === "layer" ? "layer" : "container"]);
  }
  if (bundleAt?.id && !bundleAt.optedOut) {
    bullet(`bundle ${cellOf(bundleAt.id)}: every variable its resolver prints, read once per job start; each run records the names`, "warning");
    bullet("a variable added in the manager reaches the next job with no edit here", "warning");
  }
  // Stated beside the trust model rather than only in docs/replicas.md, because the multiplier is the whole
  // of what an operator needs to weigh: N replicas is N HONEST budget reservations, not a bypass, so the
  // daily/weekly/monthly caps stay the ceiling and simply divide by N (CONST-BUDGET-BEFORE-TOKENS).
  if (t.replicas > 1) {
    const races = (text: string) => bullet(text, "warning");
    races(`each delivery starts ${t.replicas} independent jobs`);
    races(`${t.replicas} budget slots reserved, ${t.replicas}× the tokens, ${t.replicas} pull requests`);
    races("nothing cancels a sibling; a human picks the better result");
  }
  return out;
}

/**
 * The one-shot mark: two values in these panes that the WORKER writes, not the operator (issue #382).
 *
 * `on.disarmed.at` and `on.disarmed.jobId` come from the queue job id (`worker/src/triggers-file.mjs`) and
 * `read-model.mjs` carries them through verbatim, so `DES-ADMIN-VIA-PI-EXTENSION`'s old ground for leaving
 * these panes unscrubbed -- that they render what the OPERATOR typed into their own file -- was not true of
 * them. Drawing the line by PROVENANCE instead was the first repair, and an adversarial pass refuted that
 * too: `writeTriggers` accepts `run.image`, `on.phrase` and a label verbatim, and the last two arrive there
 * from the model-callable `dispatch_trigger_add` as well as from a dialog, so "the operator typed it" is not
 * a property of the file either.
 * The boundary is now a GATE over every finished pane line (`renderPanel`, and `frame`'s `padVisible`),
 * and these belts are what they should always have been: belt-and-braces behind it, not the boundary.
 *
 * Both arms of the trigger detail share this, because they were two copies of the same interpolation and
 * the first version of this fix corrected one of them.
 */
function spentMark(disarmed: any): string {
  if (!disarmed) return "armed";
  const by = disarmed.jobId ? ` by ${cellOf(disarmed.jobId)}` : "";
  return `spent ${cellOf(disarmed.at ?? "-")}${by}`;
}

/** One `run.mcp` name as the overlay offers it, for the drill-in's trust model. */
function mcpServerLine(name: any, overlayMcp: any): string {
  const label = `mcp ${cellOf(name)}`;
  // Not an overlay server: the worker writes its entry, the job's GitHub or GitLab through that forge's own MCP server,
  // as the token the job already holds for gh or glab (DES-FORGE-MCP).
  if (name === FORGE_MCP_SERVER_NAME) return `${label} · the forge's own server, as the job's own token`;
  // Only a file the reader refuses is a refusal of every job; an errno may pass, and the pickup retries a few of them.
  if (overlayMcp?.unreadable === "invalid") return `${label} · the overlay's mcp.json cannot be used, so every job is refused`;
  if (overlayMcp?.unreadable) return `${label} · the overlay's mcp.json cannot be read just now (${cellOf(overlayMcp.unreadable)})`;
  const server = Array.isArray(overlayMcp?.servers) ? overlayMcp.servers.find((s: any) => s?.name === name) : undefined;
  if (!server) {
    const refused = Array.isArray(overlayMcp?.refused) && overlayMcp.refused.includes(name);
    return `${label} · ${refused ? "refused by the overlay's mcp.json (pi-dispatch doctor says why)" : "not offered by the overlay"}, so every job is refused`;
  }
  if (server.enabled === false) return `${label} · turned off in the overlay, so every job is refused`;
  const refs = Array.isArray(server.refs) && server.refs.length > 0 ? ` · handed ${server.refs.map((r: any) => cellOf(r)).join(", ")}` : "";
  return `${label} · ${cellOf(server.transport)} ${cellOf(server.where)} · ${cellOf(server.exposure)}${refs}`;
}

/** The staged `name@version` list for the armed trust-model line, or the nothing-staged notice. */
function stagedNames(staged: any): string {
  // READ BACK from the stage manifest, which the worker writes -- so it is not operator prose either, even
  // though the pane it lands in is a config pane. Defence in depth rather than a live leak: `packages.mjs`
  // checks every name against `NPM_NAME_RE` at stage time, so through the worker it cannot carry one. What
  // it defends against is a hand-edited manifest and a future writer that is not the worker.
  const list = Array.isArray(staged?.packages) ? staged.packages : [];
  return list.length > 0 ? list.map(cellOf).join(" · ") : "(none staged in the overlay)";
}

/** The static per-kind trust model (who authorizes it, how it dedups, which service owns it). */
/** What the target of a forge trigger is called, in that forge's own notation. */
function forgeTargetLabel(forge: string | null | undefined): string {
  if (forge === "gitlab") return "the triggering project#issue / !MR";
  if (forge === "azure") return "the triggering project/repo#work-item / !PR";
  return "the triggering repo#issue / PR";
}

/**
 * How this trigger is authorized, deduplicated, and where it runs — per forge, because the answers really
 * do differ and the panel is where an operator checks them.
 *
 * These lines were GitHub's for every webhook kind: they said "HMAC" and "X-GitHub-Delivery GUID" on a
 * gitlab trigger, and would have said it on an azure one, where BOTH are false -- Azure has no HMAC at all
 * and no delivery-id header. A trust model that is wrong is worse than one that is absent, because an
 * operator reads it to decide whether they are comfortable.
 */
function trustModel(t: any): string[] {
  if (t?.type === "cron") {
    return [
      "authorized by the operator's triggers file, at boot",
      "dedup by time — deterministic repeat:<id>:<millis> id",
      "lives in the worker · task is operator-authored",
    ];
  }
  const subject = t?.type === "comment" ? "adversarial comment text" : "adversarial issue/PR text";
  const where = `lives in the receiver · task is ${subject}`;
  // A close-capable rule (the issue kind, or a pull_request whose action is the forge's close word —
  // the loader makes the close word ride alone) is gated on the CLOSER, and a one-shot's spend is
  // bookkept by the worker. Both join the per-forge lines: who may spend the trigger and who writes
  // the disarm are exactly what an operator reads this panel to learn (issue #231).
  const closeCapable = t?.type === "issue" || (t?.type === "pull_request" && (t?.action ?? []).some((a: string) => a === "closed" || a === "close"));
  const oneShot = (lines: string[]) =>
    closeCapable && (t?.once === true || t?.disarmed)
      ? [...lines, "one-shot: the WORKER writes on.disarmed into triggers.json, strictly after the run record — spent always has its run"]
      : lines;
  switch (t?.forge) {
    case "gitlab":
      return oneShot([
        "authorized by the actor's resolved project access level (>= Developer) — a label is NOT approval here",
        "HMAC over the body (19.0+) or a bare X-Gitlab-Token · dedup by webhook-id",
        where,
      ]);
    case "forgejo":
      return oneShot([
        "authorized by the actor's resolved repository permission (admin|write), on every trigger type",
        "HMAC over the body (GitHub-compatible) · dedup by X-GitHub-Delivery GUID",
        where,
      ]);
    case "azure":
      return oneShot([
        "authorized by the actor's resolved project membership — work items name the actor only by email",
        "NO HMAC: a shared secret that covers no bytes · dedup by the payload's own id (OQ-015)",
        where,
      ]);
    default:
      return oneShot([
        // A review trigger reads the REVIEWER's author_association, not the PR author's (issue #66), so it
        // cannot share the generic line: an operator reading "author gate" would picture the wrong person.
        // A close rule reads the CLOSER's resolved permission (issue #231), for the inversion's sharper
        // sibling: GitHub sends NO association for a close at all, so the collaborator-label line would
        // name a gate this rule never runs — and a wrong trust model is worse than an absent one.
        closeCapable
          ? "authorized by the CLOSER's resolved repository permission (admin|write) + HMAC — a close names no author_association"
          : t?.type === "comment"
            ? "authorized by a collaborator comment (author_association) + HMAC"
            : t?.type === "pull_request" && (t?.action ?? []).includes("review_submitted")
              ? "authorized by the REVIEWER's author_association (not the PR author's) + HMAC"
              : "authorized by a collaborator's label + HMAC webhook + author gate",
        "dedup by X-GitHub-Delivery GUID (redelivery-safe)",
        where,
      ]);
  }
}

/** The TRIGGER_DETAIL footer hints; with a delete armed, the footer IS the question. */
function triggerDetailHints(inner: number, styler: any, pendingDelete = false): string {
  const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
  if (pendingDelete) {
    return fitLine(styler.fg("warning", "delete this trigger?") + "  " + [k("y", "confirm"), k("n", "cancel")].join(styler.fg("dim", "  ·  ")), inner, styler);
  }
  return fitLine([k("e", "edit flow"), k("x", "delete"), k("esc", "back")].join(styler.fg("dim", "  ·  ")), inner, styler);
}

/** The colored key-hint footer. The labels stay COMPRESSED -- the select/open pair shares one hint --
 * so the full row fits a width-80 frame (inner 76) with no ellipsis; the fit is pinned by the
 * dashboard test, so a new hint here must pay for itself in label characters. */
function keyHints(inner: number, styler: any): string {
  const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
  // The arithmetic is the review gate against a width-80 frame (inner 76): labels 51 + six
  // separators × 3 = 69 visible columns, 7 of headroom. `i insights` (issue #181) replaced the
  // `c costs`/`g graph` pair when the analytics views left the terminal for the page, which is how
  // the row got its headroom back. A new hint must re-run this arithmetic, or the footer clips and
  // a key silently disappears.
  const hints = [k("↑↓", "open"), k("a", "add"), k("w", "pauses"), k("l", "logs"), k("i", "insights"), k("p/r", "pause"), k("q", "quit")].join(styler.fg("dim", " · "));
  return fitLine(hints, inner, styler);
}

/** ms until the next UTC midnight / Monday 00:00 UTC / month-1 00:00 UTC. */
function nextDayResetMs(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime();
}
function nextWeekResetMs(now: Date): number {
  const daysUntilMon = ((1 - now.getUTCDay() + 7) % 7) || 7;
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMon) - now.getTime();
}
function nextMonthResetMs(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - now.getTime();
}

/** A bare positive span as "9h 54m" / "12m" / "3d"; "" when unknown or non-positive. */
function humanizeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalMin = Math.floor(ms / 60000);
  if (totalMin >= 2 * 1440) return `${Math.round(totalMin / 1440)}d`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** "resets 9h 54m" / "resets 12m" / "" when unknown -- the spend-window reset countdown. */
function countdownText(ms: number): string {
  const h = humanizeMs(ms);
  return h ? `resets ${h}` : "";
}

/** The longest a phase name is drawn on the ACTIVE row, in columns, so it cannot push the job id's row into a wrap. */
const PHASE_NAME_COLUMNS = 24;

/**
 * A progress read's current phase name (`readProgress`'s snapshot), or null: only when `phases[index]` exists, and never
 * off an ENDED snapshot (the row is active, so an ended key is an earlier attempt's).
 */
function phaseNameOf(got: any): string | null {
  const i = got?.phase?.index;
  const phases = got?.phases;
  return got?.v === 1 && got?.ended !== true && Number.isSafeInteger(i) && Array.isArray(phases) && i >= 0 && i < phases.length && typeof phases[i] === "string" ? phases[i] : null;
}

/**
 * The ACTIVE row's progress (issue #644): "turn 7 · 12 steps (1 failed) · bash 40s · phase 2/4 build", or "" when the
 * row has none. The integers come off the snapshot's active row (`activeProgressOf`), the tool name is the live stream's
 * charset or `?`, and the phase name is the model's words: SCRUBBED AND CLIPPED here (`clipData` substitutes the
 * control class, then cuts to `PHASE_NAME_COLUMNS`), before the whole row is clipped to the pane again. Exported for the
 * width tests.
 *
 * An ENDED snapshot draws nothing: the row is active, so the key is an earlier attempt's (an infra retry keeps the job
 * id) and this attempt has not written yet. A STALE one (`progressStaleFor`: no write past the worker's heartbeat) leads
 * with "no update for Nm" and its running tool gets no age, which would otherwise keep growing for a step nobody watches.
 */
export function activeProgressText(p: any, phaseName: any, now: any): string {
  if (p === null || typeof p !== "object" || p.ended === true) return "";
  const n = (v: any) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  const stale = progressStaleFor(p, now);
  const parts: string[] = stale !== null ? [`no update for ${ageWords(stale)}, the worker may be gone`] : [];
  if (n(p.turn) !== null) parts.push(`turn ${p.turn}`);
  if (n(p.steps) !== null) parts.push(`${p.steps} ${p.steps === 1 ? "step" : "steps"}${n(p.failed) ? ` (${p.failed} failed)` : ""}`);
  const r = p.running;
  if (r && typeof r.tool === "string") {
    const age = stale === null && n(r.since) !== null && Number.isFinite(now) && now >= r.since ? ageWords(now - r.since) : "";
    parts.push(`${cellOf(r.tool)}${age ? ` ${age}` : ""}`);
  }
  const f = p.phase;
  if (f && n(f.index) !== null) {
    const name = typeof phaseName === "string" && phaseName !== "" ? ` ${clipData(phaseName, PHASE_NAME_COLUMNS)}` : "";
    parts.push(`phase ${f.index + 1}/${n(f.count) ?? "?"}${name}`);
  }
  return parts.join(" · ");
}

/** A short age: `40s`, `12m`, `3h 5m`. */
function ageWords(ms: number): string {
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`;
  return `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`;
}

/**
 * The selectable LIST rows: the optional ACTIVE row first (present only when the snapshot carries an
 * id-only `activeJobId`), then one row per run record. `selected` and up/down span this array; Enter
 * dispatches on `kind`. A null or malformed snapshot yields an empty list. No `.log`, no `.data` -- the
 * ACTIVE row carries only the id-only job id.
 */
function buildRows(snapshot: any, runSort = "time", runProject: any = ALL_RUNS): any[] {
  // Triggers lead the selectable list (Enter -> TRIGGER_DETAIL), then the optional ACTIVE row, then runs.
  // A trigger row carries its RAW file `index` -- the one every display record now carries (issue #54)
  // -- so a CRUD action targets the right entry in triggers.json even when the display dropped an
  // unusable row above it. The display POSITION this used before was a live-fire wrong-delete: one
  // garbage entry at row 0 and `x`+`y` on the visible trigger deleted the garbage while the real
  // trigger kept firing, reported as deleted (review finding). Falls back to the position only for a
  // record predating the field, where it is the best available claim.
  const triggers = (snapshot?.triggers?.triggers ?? []).map((t: any, i: number) => ({ kind: "trigger", trigger: t, index: Number.isInteger(t?.index) ? t.index : i }));
  // Issue #644: the row's progress, the integers off the snapshot's own `active` row and the phase name the panel read
  // for this id (`activePhase`), both optional, so a snapshot without them draws the row it always did.
  const activeRow = (Array.isArray(snapshot?.active) ? snapshot.active : []).find((a: any) => a?.jobId === snapshot?.activeJobId);
  const phaseName = snapshot?.activePhase?.jobId === snapshot?.activeJobId ? snapshot?.activePhase?.name ?? null : null;
  // Issue #646: `steer` only when the snapshot says the job is steer-armed, so the `t`/`T` hint rides that row alone.
  // Issue #712: and `steerOpen` only while its inbox takes a message now (the snapshot's `steerOpen`, the open key the
  // console's Inbox panel reads), so the hint is never offered for a run the planner would refuse: an armed run whose
  // venue or image could not deliver never opens its inbox.
  const active = snapshot?.activeJobId ? [{ kind: "active", jobId: snapshot.activeJobId, progress: activeRow?.progress ?? null, phaseName, now: snapshot?.fetchedAt, ...(activeRow?.steer === true ? { steer: true } : {}), ...(activeRow?.steer === true && activeRow?.steerOpen === true ? { steerOpen: true } : {}) }] : [];
  // The project filter (issue #499 part C) reads the id the record carries, never the projects file as it is now.
  const runs = (Array.isArray(snapshot?.runs) ? snapshot.runs : [])
    .filter((record: any) => runProject === ALL_RUNS || recordProject(record) === runProject)
    .map((record: any) => ({ kind: "run", record }));
  return [...triggers, ...active, ...sortRuns(runs, runSort)];
}

/** Re-order the run rows for the `o` cycle. Absent numbers sort LAST under tokens/cost (a pre-metering
 * record is not a cheap one, it is an unknown one); "outcome" puts failures first, the triage order.
 * "time" returns the rows untouched -- listRuns' endedAt-descending order is already the time sort. */
function sortRuns(rows: any[], runSort: string): any[] {
  if (runSort === "time" || rows.length < 2) return rows;
  const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : -1);
  const outcomeRank = (r: any) => (r?.outcome === "completed" ? 2 : r?.outcome === "policy" ? 1 : 0);
  const sorted = [...rows];
  if (runSort === "tokens") sorted.sort((a, b) => num(b.record?.tokens?.total) - num(a.record?.tokens?.total));
  else if (runSort === "cost") sorted.sort((a, b) => num(b.record?.tokens?.cost) - num(a.record?.tokens?.cost));
  else if (runSort === "outcome") sorted.sort((a, b) => outcomeRank(a.record) - outcomeRank(b.record));
  return sorted;
}

/**
 * The interactive RUNS list over the rows model: one compact row per entry, cursor-prefixed (`›` on the
 * selected row, space otherwise). The ACTIVE row leads with its id-only job id; run rows lead with `jobId`
 * so a jobId match still hits. Each row goes through `clipData` -- substitute, then clip to the inner
 * column count -- so a long target can neither
 * overflow the frame nor mis-size a row. Operates only on the passed rows -- no read, no `.log`, no `.data`.
 */
export function renderRunList(rows: any[], selected: number, w: number): string[] {
  if (!Array.isArray(rows) || rows.length === 0) return [clip("(no runs)", w)];
  // The plain twin of runLines' viewport, with ASCII edge markers -- the windowing is a fact about which
  // rows are visible, and the monochrome panel must not silently show a different set than the colored one.
  const { top, count } = runsWindow(rows.length, selected);
  const out: string[] = [];
  if (top > 0) out.push(clip(`^ ${top} more`, w));
  for (let i = top; i < top + count; i++) {
    const row = rows[i];
    const cursor = i === selected ? "›" : " ";
    if (row.kind === "active") {
      // The plain twin of runRow's selected-row cancel hint: the monochrome panel must not hide a key
      // the colored one advertises.
      const progress = activeProgressText(row.progress, row.phaseName, row.now);
      out.push(clipData(`${cursor} * ACTIVE ${cellOf(row.jobId)} running${progress ? ` · ${progress}` : ""}${i === selected ? (row.steerOpen === true ? " · x cancel · t steer · T follow-up" : " · x cancel") : ""}`, w));
      continue;
    }
    const run = row.record;
    // The plain twin of the colored badge in `runRow`. It has to be here too: this is the renderer a
    // non-TTY/no-color panel uses, and "one of two racing runs" must not be a fact only the pretty one tells.
    // THROUGH `cellOf`, like every other renderer of this record. This pane composed with `clip`, which
    // DELETES the control class where `cellOf` and render.mjs's `cell` substitute it -- so one record
    // rendered "a b" framed and "ab" here, which is precisely what `cell`'s docblock says must not happen
    // (issue #382, item 1). `clipData` substitutes before clipping, so the line is belt-and-braces: a field
    // added here without `cellOf` still cannot delete a column's worth of width.
    const rep = run?.replica > 0 ? cellOf(`r${run.replica}/${run.replicas ?? "?"} `) : "";
    const project = recordProject(run);
    const venue = recordVenue(run);
    // The outcome in the console's word (issue #710), the raw value only for an outcome this release does not know, and
    // the reason's token last, as the colored row has them.
    const said = outcomeWord(run?.outcome, run?.reason);
    const token = reasonToken(run?.outcome, run?.reason);
    // Issue #800: the colored row's word for a completed run that lacked something, so the monochrome panel does not read it as fine.
    const note = outcomeNote(run);
    const cells = [run?.jobId, run?.target, ...(project === null ? [] : [project]), run?.flow, note !== null ? `${note.charAt(0).toLowerCase()}${note.slice(1)}` : said.known ? said.word : run?.outcome, run?.turns, run?.tokens?.total, ...(venue === null ? [] : [venue]), ...(token === null ? [] : [token])].map(cellOf).join(" · ");
    out.push(clipData(`${cursor} ${rep}${cells}`, w));
  }
  const below = rows.length - top - count;
  if (below > 0) out.push(clip(`v ${below} more`, w));
  return out;
}

/**
 * The host the snapshot says runs `jobId` (the registry row that publishes it, issue #641), or null: only a name in the
 * worker-name charset, so a registry row cannot put anything else into the fallback's "this run is on host X".
 */
function activeHostOf(snapshot: any, jobId: any): string | null {
  const row = (Array.isArray(snapshot?.active) ? snapshot.active : []).find((a: any) => a?.jobId === jobId);
  return typeof row?.host === "string" && WORKER_NAME_RE.test(row.host) ? row.host : null;
}

// A line break inside an entry's text: a real one, or the worker's escaped form of one (`escapeControls` writes the
// whole control class out as `\u{XXXX}`, newlines included). Splitting on the escaped form turns it into a LINE, never
// back into the character, so nothing a reader could be fooled by is restored.
const TRANSCRIPT_BREAK = /\\u\{000D\}\\u\{000A\}|\\u\{000A\}|\r?\n/;

/** A transcript entry's header line: its kind, its tool, and the error and truncated markers. Never its text. */
function transcriptHeader(e: any, calls: Map<string, string> | null = null): string {
  const kind = cellOf(e?.kind ?? "note");
  if (e?.kind === "reset") return "> reset: the transcript started over";
  if (e?.kind === "skipped") return "> skipped: an oversize or unreadable line";
  const bits = [`> ${kind}`];
  if (typeof e?.tool === "string" && e.tool !== "") bits.push(cellOf(e.tool));
  // Issue #1201: a call's short line, and on a failed result the line of the call it answers (by its token).
  const call = typeof e?.call === "string" && /^[0-9a-f]{16}$/.test(e.call) ? e.call : null;
  if (e?.kind === "tool-call" && typeof e?.line === "string" && e.line !== "") {
    const line = cellOf(scrubControl(e.line));
    bits.push(line);
    if (call !== null && calls) calls.set(call, line);
  }
  if (e?.error === true) bits.push("ERROR");
  if (e?.kind === "tool-result" && e?.error === true && call !== null && calls?.has(call)) bits.push(`for ${calls.get(call)}`);
  if (e?.truncated === true) bits.push("(truncated)");
  return bits.join(" ");
}

/** One scrubbed line cut into pieces of at most `w` columns, whole graphemes only (`wrapColumns`' cut, keeping spaces). */
function hardWrap(line: string, w: number | null, styler: any): string[] {
  if (w === null) return [line];
  const out: string[] = [];
  let rest = line;
  while (styler.visibleLen(rest) > w) {
    const head = cutUnits(rest, sliceColumns(rest, w).length);
    if (!head) break; // one cluster wider than the budget: left whole, and the view's clipData cuts it
    out.push(head);
    rest = rest.slice(head.length);
  }
  out.push(rest);
  return out;
}

/**
 * The live transcript's entries as the LIVE_TAIL view's lines (issue #643): per entry a header and its text, each text
 * line scrubbed FIRST (the control class substituted, the gate every tail byte passes) and then cut to `inner - 2`
 * columns under a two-space indent; `inner` null (an unframed pane) cuts nothing. The `end` entry draws no line here:
 * the view names it in its own "(run ended: ...)" line. At most the last TAIL_LINES lines are kept.
 */
export function transcriptLines(entries: any[], inner: number | null, styler: any): string[] {
  const w = inner === null ? null : Math.max(1, inner - 2);
  const out: string[] = [];
  const calls = new Map<string, string>();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e?.kind === "end") continue;
    out.push(transcriptHeader(e, calls));
    if (typeof e?.text !== "string" || e.text === "") continue;
    for (const part of e.text.split(TRANSCRIPT_BREAK)) {
      for (const piece of hardWrap(scrubControl(part), w, styler)) out.push(`  ${piece}`);
    }
  }
  return out.slice(-TAIL_LINES);
}

/** The indices of tail lines containing `query` (case-insensitive substring) -- the LIVE_TAIL search
 * model, computed over the held tail bytes alone, so search reads nothing the view does not already. */
// Exported for its own pin, as `targetUrl` is: what an operator can SEARCH FOR has to stay tied to what
// the pane DRAWS, and that relation is not visible from a rendered frame.
export function tailMatches(lines: any[], query: string): number[] {
  // SEARCH WHAT THE PANE DRAWS, not the raw bytes behind it (issue #402). The pane substitutes the whole
  // control class, and the search box DELETES it from what the operator types, so once the class grew to
  // hold the invisible characters that real log output carries, a line drawn as `repo -prod` could not be
  // found by any query at all: typing what is on screen missed the raw byte, and pasting the original
  // missed because the box had dropped it. Scrubbing both sides is the only arrangement where what an
  // operator reads is what they can search for.
  // ONE READING, THE DRAWN ONE, on both sides. The pane substitutes the class and the search box now
  // substitutes it too, so typing what is on screen and pasting the original bytes produce the same query
  // and both find the line. A first repair compared the drawn reading OR the deleted one, and a review pass
  // showed what that costs: the deleted reading RE-MERGES the collision this class was widened to expose,
  // so a search for `deploy-prod` matched both it and `deploy` plus a zero-width space plus `-prod`. The
  // pane tells those two rows apart; the search must not put them back together.
  const drawn = (v: string) => scrubControls(v).toLowerCase();
  const q = drawn(query);
  const out: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (drawn(String(lines[i])).includes(q)) out.push(i);
  }
  return out;
}

/**
 * The LIVE_TAIL view: a bounded, scrollable window of a running job's captured `.log`, framed in the
 * overlay. The tail bytes arrive here only through render() -> this pure function and are returned as
 * overlay lines; they never enter `snapshot`, a shared renderer, or `sendMessage` (INT-RUN-HISTORY-FILE-CONTRACT).
 * Four states: capability absent, no captured log, the windowed tail, and the tail after the job left the
 * active slot. `tailTop` is clamped to `[0, maxTop]` so a shrunk log cannot scroll past the end.
 *
 * The tail state frames through `frame` (not panel's box) because the search bar's cursor and the match
 * highlight are escapes box's own clip would strip; under PLAIN_THEME the two framers are byte-identical
 * for this content, so the plain path is unchanged. The ORDER inside is the security seam: every
 * untrusted tail byte passes through `clipData` FIRST -- substitute, then width -- and the warning color
 * wraps the ALREADY-clipped text, so a stray escape in the log dies there and the highlight can never
 * carry raw bytes past it. `clipData` and not `clip`, which DELETES: the framed branch used to delete
 * where the degrade substituted, so the two branches clipped the same log to different widths.
 */
function renderLiveTail({ snapshot, framed, width, tailJobId, tail, tailTop, tailFollow, tailAvailable, tailSearchInput, tailQuery, tailMatchLine, styler }: any): string[] {
  const boxTitle = `live ${scrubControl(String(tailJobId ?? "-"))}`;
  if (tail === null && !tailAvailable) {
    const lines = ["live tail unavailable in this build"];
    if (!framed) return [boxTitle, "", ...lines, "", "Esc back"];
    return box({ title: boxTitle, footer: "Esc back", width, sections: [{ lines }] });
  }
  if (tail?.missing) {
    // ANOTHER HOST'S RUN (issue #643): with no stream to read and the raw log on that host, the honest sentence names the
    // host and both reasons the stream can be absent; "no captured log" alone would send the operator looking at this
    // host's PI_CAPTURE_JOB_LOGS for a log that was never going to be here. `elsewhere` arrives only from the read model's log tail
    // with the run's host and this host's name both known, and it is a registry name in the worker-name charset.
    const id = scrubControl(String(tailJobId ?? "-"));
    // Issue #712: the run's own record, when the snapshot holds it, may NAME the cause (`liveSkipped`), or put the run on
    // a venue that does not always stream (`serves.liveTranscript`), which is then said as one of the causes. A running
    // job has no record yet, so its venue cannot be named here and that cause is listed too.
    const record = (Array.isArray(snapshot?.runs) ? snapshot.runs : []).find((r: any) => r?.jobId === tailJobId) ?? null;
    const cause = liveAbsentCause(record);
    const said = typeof tail.elsewhere === "string" && tail.elsewhere !== ""
      ? [
          `live ${id} -- this run is on host ${scrubControl(tail.elsewhere)}.`,
          cause?.skipped
            ? `Its live transcript is not in Valkey: ${cause.skipped}.`
            : `Its live transcript is not in Valkey: that host publishes none (PI_LIVE_TRANSCRIPTS=0), the run has not written one yet, ${cause?.venue ? `it has expired, ${VENUE_MAY_NOT_STREAM}` : "or it has expired"}.`,
          "Its raw log stays on that host.",
        ]
      : [
          `live ${id} -- no captured log (PI_CAPTURE_JOB_LOGS off or not found)`,
          ...(tail.noStream ? [cause?.skipped ? `and no live transcript in Valkey (${cause.skipped})` : `and no live transcript in Valkey (PI_LIVE_TRANSCRIPTS=0, not written yet, ${cause?.venue ? `expired, ${VENUE_MAY_NOT_STREAM}` : "or expired"})`] : []),
        ];
    if (!framed) return [boxTitle, "", ...said, "", "Esc back"];
    const lines = said.flatMap((l) => wrapColumns(l, Math.trunc(width) - 4, styler));
    return box({ title: boxTitle, footer: "Esc back", width, sections: [{ lines }] });
  }
  const all = Array.isArray(tail?.lines) ? tail.lines : [];
  const len = all.length;
  const maxTop = Math.max(0, len - TAIL_VIEWPORT);
  const top = Math.min(Math.max(0, tailTop), maxTop);
  const ended = snapshot?.activeJobId !== tailJobId;
  // The transcript's own end entry is the better word than the active slot: it names the outcome, and it is right for a
  // run on another host too. The source is named in the header, so a transcript cannot pass for the raw log.
  const streamEnded = tail?.stream && typeof tail.ended === "string" ? `(run ended: ${scrubControl(outcomeWord(tail.ended).word ?? tail.ended)})` : null;
  const endedLine = streamEnded ?? (ended ? "(run ended -- Esc to go back)" : null);
  const source = tail?.stream ? "live transcript, " : "";
  const note = tail?.stream && typeof tail.note === "string" && tail.note !== "" ? `(transcript read failed: ${scrubControl(tail.note)}; retrying)` : null;
  // The state is named, not implied: a paused tail reads "paused", so stale lines cannot pass as live.
  let footer = `[${Math.min(top + TAIL_VIEWPORT, len)}/${len}] ${tailFollow ? "follow" : "paused"} · Up/Down PgUp/PgDn scroll, Esc back`;
  // An armed query joins the footer with its match position (`/err · 3/7`; 0/N before the first jump),
  // or the honest `no match` -- the search state must be readable without guessing.
  if (tailQuery !== null) {
    const matches = tailMatches(all, tailQuery);
    const pos = tailMatchLine !== null ? matches.indexOf(tailMatchLine) + 1 : 0;
    footer += matches.length === 0 ? ` · /${tailQuery} · no match` : ` · /${tailQuery} · ${pos}/${matches.length}`;
  }
  if (!framed) {
    // The plain header carries the id a SECOND time, beside `boxTitle`, and the framed branch below passes
    // its copy through `clipData`. This one reached neither gate, which is the same two-consumers-one-scrub
    // shape as the titles: every place the id is interpolated holds it.
    // THE TAIL LINES THEMSELVES, not only the id. These are the file's own bytes -- container output, the
    // most untrusted content this panel renders -- and the framed branch below runs every one through
    // `clipData`, which is the gate this function's docblock calls "the security seam". The degrade spread
    // them RAW, so the seam existed on one branch of an if (issue #367). Scrubbed rather than clipped,
    // because an unframed pane has no width to clip to; the class is the one `scrubControls` owns, so both
    // branches now SUBSTITUTE and the two panes cannot clip differently (issue #382).
    const plain = [`live ${scrubControl(String(tailJobId ?? "-"))} -- ${source}${len} line(s)`, ...all.slice(top, top + TAIL_VIEWPORT).map((l: string) => scrubControl(String(l)))];
    if (note) plain.push(note);
    if (endedLine) plain.push(endedLine);
    if (tailSearchInput) plain.push("/ " + tailSearchInput.value());
    return [boxTitle, "", ...plain, "", footer];
  }
  const inner = Math.trunc(width) - 4;
  // `clipData`, not `clip`: the framed branch DELETED the control class where the degrade above and every
  // other renderer of this content SUBSTITUTE it, so one `.log` line rendered a column narrower framed than
  // unframed (issue #382, item 1). Same gate, same class, one operation.
  const lines: any[] = [clipData(`live ${cellOf(tailJobId)} -- ${source}${len} line(s)`, inner)];
  for (let i = top; i < Math.min(top + TAIL_VIEWPORT, len); i++) {
    // Substitute and clip FIRST (the untrusted-byte gate), color the result second -- see the doc comment above.
    const safe = clipData(all[i], inner);
    lines.push(tailQuery !== null && i === tailMatchLine ? styler.fg("warning", safe) : safe);
  }
  // The job left the active slot (ended, or a different job now runs): keep showing the last tail.
  if (note) lines.push(clipData(note, inner));
  if (endedLine) lines.push(clipData(endedLine, inner));
  // The search bar is the view's last body line, layered-input style: a 2-col `/ ` sigil plus the focused
  // line input (inverse-video cursor via styler.lineInput) filling the rest.
  if (tailSearchInput) lines.push(styler.fg("accent", "/ ") + styler.lineInput(tailSearchInput, Math.max(1, inner - 2)));
  return frame(styler, { title: boxTitle, width: Math.trunc(width), lines, footer: clip(footer, inner) });
}

/**
 * The RUN_DETAIL post-mortem: one run's PII-free record rendered as a colored, grouped drill-in (following
 * the design mock) -- outcome, target, timing (+ duration), turns/exit/budget, tokens/cost, and a chain line
 * that names spawned children found in the run window. Operates only on the passed record and the runs list
 * already in the snapshot: no read, no `.log`, no `.data` -- exactly the PII-free run-history fields
 * (INT-RUN-HISTORY-FILE-CONTRACT). Every line is `inner` cols; a missing field renders `-` rather than throw.
 */
function renderRunDetail(record: any, inner: number, styler: any, allRuns: any[] = [], sandbox: any = null, continues: { as: string | null } | null = null): string[] {
  const r = record ?? {};
  // Every record string this pane prints goes through here, which is why the scrub lives INSIDE `show`
  // rather than around the lines it builds: `styler.fg("accent", show(r.target))` puts the value inside an
  // escape the styler owns, and scrubbing the composed string would take the width math with it.
  const show = cellOf; // the shared rule (issue #367); this name is what the rest of the function reads
  const out: string[] = [];
  const kv = (k: string, v: string, color = "text") =>
    fitLine(styler.cell(k, 12, { color: "muted" }) + " " + styler.fg(color, v), inner, styler);

  // Issue #761: a record a newer pi-dispatch wrote reaches this pane cut to its stable core (`shownRecord`), so it shows
  // that core and the one sentence that says why, wrapped, and nothing a field past the core would claim.
  if (fromNewerRelease(r)) {
    const nw = outcomeWord(r.outcome, null);
    out.push(fitLine(styler.bold(styler.fg(nw.tone, `${nw.glyph} ${nw.known ? nw.word : show(r.outcome ?? "-")}`)), inner, styler));
    wrapColumns(show(`${NEWER_RECORD_SENTENCE}.`), Math.max(1, inner - 13), styler).forEach((part: string, i: number) => out.push(kv(i === 0 ? "note" : "", part, "dim")));
    out.push(styler.cell("", inner));
    out.push(kv("timing", `${fmtStamp(r.startedAt)} → ${fmtStamp(r.endedAt)}`));
    for (const [k, v] of [["job", r.jobId], ["kind", r.kind], ["project", r.project], ["host", r.host], ["attempt", r.attempt]]) if (v !== undefined && v !== null) out.push(kv(k as string, show(String(v))));
    return out;
  }

  // Header: colored outcome glyph + word, plus the reason when it is not a clean completion. `outcome` is
  // a record STRING and goes through `show` like every other one; the enum comparisons below read
  // `r.outcome` directly, so a scrubbed display value cannot change a colour or a glyph.
  // Compared RAW and rendered SCRUBBED. The two readings happen to be equivalent for this class, since
  // scrubbing replaces a control byte with a space and can never turn a dirty value INTO one of the
  // enum words, so no mutation distinguishes them; the split is here because a comparison is a decision
  // and a decision should read the stored value, which is what the comment beside it has claimed since
  // the first draft. The word is the console's (words.mjs, issue #710); an unknown outcome prints as itself.
  const w = outcomeWord(r.outcome, r.reason);
  const oc = w.known ? w.word : show(r.outcome ?? "-");
  // Issue #800: a completed run that lacked its flow or an extension says so here as on its row, and not "✔ completed".
  let head = styler.bold(loadedNoteColored(r, styler) ?? styler.fg(w.tone, `${w.glyph} ${oc}`));
  // The reason's detail (the record's `why`, a fixed token, PR #558) in parentheses after it, so a refusal says WHICH
  // rule refused: `model-unknown (overlay-link)`, and since issue #507 `cost-cap (unboundable)`. That one carries a
  // pointer to doctor, which distinguishes an unsupported protocol such as Radius from an output-cap
  // compatibility field. A refusal at $0 otherwise reads as a cap set too low. Absent when `why` is absent.
  const why = typeof r.why === "string" && r.why !== "" ? r.why : null;
  const hint = r.reason === "cost-cap" && why === "unboundable" ? ": run doctor" : "";
  // Only a reason that is a token: an older worker's record may hold an error's own words, which no surface shows.
  const reasonShown = recordReason(r);
  if (reasonShown) head += styler.fg("dim", ` · ${show(reasonShown)}${why !== null ? ` (${show(why)}${hint})` : ""}`);
  out.push(fitLine(head, inner, styler));
  // WHAT THE REASON MEANS AND WHAT TO DO (issue #710): the reason catalog's sentence (its `why` variant where it has one)
  // and next step, WRAPPED under their labels, never clipped, since half a sentence reads as a whole one. Fixed catalog
  // text, but it still goes through `show` like every line here. A token the catalog does not know (a newer worker's)
  // says so in one dim line. A record with no reason (a clean completion) renders as before.
  if (reasonShown) {
    const said = reasonWords(reasonShown, why);
    const wrapped = (k: string, v: string, color: string) =>
      wrapColumns(show(v), Math.max(1, inner - 13), styler).forEach((part: string, i: number) => out.push(kv(i === 0 ? k : "", part, color)));
    if (said.known) {
      wrapped("what", said.sentence, "text");
      wrapped("next", said.next, "accent");
    } else wrapped("what", NO_EXPLANATION, "dim");
  }
  out.push(styler.cell("", inner));

  // Nothing on this line is wrapped in a link, and the copy seam asks `targetUrl` for itself.
  const targetPart = styler.fg("accent", show(r.target)); // no OSC-8: see the run row's note on the gate
  out.push(fitLine(styler.cell("target", 12, { color: "muted" }) + " " + targetPart + styler.fg("accent", ` · flow ${show(r.flow)}`), inner, styler));

  // timing: start -> end (+ duration when both timestamps resolve; they may be ms or ISO strings).
  const startMs = toMs(r.startedAt);
  const endMs = toMs(r.endedAt);
  const dur = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? ` (${formatDuration(endMs - startMs)})` : "";
  out.push(kv("timing", `${fmtStamp(r.startedAt)} → ${fmtStamp(r.endedAt)}${dur}`));
  // WHICH MACHINE, beside WHEN (issue #57). A drill-in line rather than a list column, deliberately: the
  // list row composes six cells into one `fitLine(..., inner)` and a seventh competes with the job id and
  // the target for the same budget, clipping silently at width 80 -- while this pane is variable-length
  // and framed at DRILL_WIDTH. Absent on records written before the field existed, and on a deployment
  // that never declared a name, so a single-host drill-in is byte-identical.
  if (r.host) out.push(kv("host", show(r.host)));
  // WHICH VENUE, beside which machine (#277): the backend this job RESOLVED to, which TRIGGER_DETAIL's
  // backend row cannot show -- that row is what a trigger requested before anything ran. A refused job
  // resolved to a venue too, so this is not a claim that a container ran there; the header's outcome says
  // whether one did. Not nested under `host`: a single-host deployment names no host and still has a venue.
  // Absent on a record that carries no field (written before #277, or by an older host in a mixed fleet),
  // and nothing is inferred for it -- the panel shows a record, it decides nothing from one. Unlike the host
  // line, every record this version writes carries the field, so the line is the normal case.
  if (typeof r.backend === "string" && r.backend !== "") out.push(kv(VENUE_LABEL.toLowerCase(), show(r.backend)));
  // THE SANDBOX POLICY an openshell run was given (issue #712): its mode, the credential providers and placeholders, then
  // the hosts its policy admitted, WRAPPED under the label (a cut host list would read as the whole policy), at most four
  // lines, the rest counted. `recordOpenshell` is the worker's rebuild (the host-name charset, counts bounded), and each
  // part still goes through `show`. Then the secrets profile NAME run.secrets resolved through. A record without either
  // key (every other venue, every run without secrets) renders byte-identical. MCP connection state is no part of these fields: the record's `loaded.mcp` holds it (#800).
  const policy = recordOpenshell(r);
  if (policy !== null) {
    wrapColumns(show(openshellCountsText(policy)), Math.max(1, inner - 13), styler).forEach((part: string, i: number) => out.push(kv(i === 0 ? "policy" : "", part, "dim")));
    const parts = wrapColumns(show(openshellHostsText(policy)), Math.max(1, inner - 13), styler);
    parts.slice(0, 4).forEach((part: string, i: number) => out.push(kv(i === 0 ? "rule hosts" : "", part, "dim")));
    if (parts.length > 4) out.push(kv("", `${styler.glyphs?.ellipsis ?? "…"} ${parts.length - 4} more line(s) in the run record`, "dim"));
  }
  const profileName = recordSecretsProfile(r);
  if (profileName !== null) out.push(kv("secrets via", show(profileName), "warning"));
  // WHICH PROJECT (issue #499 part C): the id the worker resolved at pickup and wrote into the record. Absent for a run
  // outside every project and for one recorded before projects existed, which are never re-attributed.
  if (recordProject(r) !== null) out.push(kv("project", recordProject(r)));
  // THE PROJECT SECRET BUNDLE (issue #704): the variable NAMES the run received and the bundle they came from, the names
  // its trigger's own run.secrets shadowed, and on an openshell venue how many were placeholders; or why it ran without
  // its project's bundle, as a sentence. `recordBundle` is the worker's rebuild (environment-name charset, a closed
  // enum), and each part still goes through `show`. WRAPPED under the label, never clipped: a cut list of names would
  // read as the whole grant. At most six lines, the rest counted. A record with neither key renders byte-identical.
  const bundleGot = recordBundle(r);
  if (bundleGot !== null) {
    const wrapped = (k: string, v: string, color: string, maxLines = 6) => {
      const parts = wrapColumns(v, Math.max(1, inner - 13), styler);
      parts.slice(0, maxLines).forEach((part: string, i: number) => out.push(kv(i === 0 ? k : "", part, color)));
      if (parts.length > maxLines) out.push(kv("", `${styler.glyphs?.ellipsis ?? "…"} ${parts.length - maxLines} more line(s) in the run record`, "dim"));
    };
    const b = bundleGot.bundle;
    if (b) {
      wrapped("bundle", show(bundleReceivedText(b)), "warning");
      if (b.shadowed.length > 0) wrapped("", show(`shadowed by run.secrets: ${b.shadowed.join(", ")}`), "dim");
      const counts = bundleCountsText(b);
      if (counts !== "") wrapped("", show(counts), "dim");
    }
    if (bundleGot.bundleSkipped !== null) wrapped("bundle", show(`skipped (${bundleGot.bundleSkipped}): ${BUNDLE_SKIPPED_TEXT[bundleGot.bundleSkipped]}`), "dim");
  }
  // WHAT A PORTFOLIO RUN ASKED FOR (issue #507): the record's `plan` (issue #505), its outcome, the reason as the enum
  // word the worker wrote (there is no reason-to-words table, and the plan's own reason TEXT is never in a record), and
  // the plan id the `b` view's history names. A line only when the record carries the object, so every older record,
  // and every run that left no plan, renders byte-identical. Every field through `show`: a record file is read back.
  if (r.plan !== null && typeof r.plan === "object" && !Array.isArray(r.plan)) {
    const p = r.plan;
    const head = p.reason ? `${show(p.outcome)} ${show(p.reason)}` : show(p.outcome);
    out.push(kv("plan", [head, ...(p.clamped === true ? ["clamped"] : []), ...(p.planId ? [show(p.planId)] : [])].join(" · ")));
  }
  // WHAT THE RUN SETTLED in dollars (issue #501's `dollars`), so the drill-in and the other surfaces can be held to one
  // number (issue #507). The basis is the worker's fixed token. Absent on a record with no dollar window.
  if (r.dollars !== null && typeof r.dollars === "object" && !Array.isArray(r.dollars)) {
    out.push(kv("dollars", `settled ${usd(r.dollars.settledMicros)} (${show(r.dollars.basis)})`));
  }

  // turns · exit · budget slot · attempt (each present only when the field is).
  const turnBits = [`${show(r.turns)} turns`, `exit ${show(r.exitCode)}`];
  // `budgetReserved` is a boolean or null in every record the worker has written (INT-RUN-HISTORY-FILE-CONTRACT): did
  // this run keep a global job-count slot. Said in words (issue #507): printing the value gave "true budget slot". Any
  // other value is not a record this contract describes, so nothing is said for it rather than a guess.
  if (r.budgetReserved === true) turnBits.push("budget slot held");
  else if (r.budgetReserved === false) turnBits.push("no budget slot");
  if (r.attempt !== null && r.attempt !== undefined) turnBits.push(`attempt ${show(r.attempt)}`);
  out.push(kv("turns", turnBits.join(" · ")));

  // DURABLE RUNS (issue #645): the record's `recoveryOf`, `recovered`, `recoverSkipped` and `checkpoints`, rebuilt by the
  // worker's own rules (`recordRecovery`: integers, closed enums, a charset-checked id; anything else dropped). The
  // "recovery" line says where the run came from (the source, checkpoint, recovery number and crashed attempt, then the
  // base run's id) or why an armed job ran without recovery, and the runner's counts go on the line under it; the
  // checkpoints this attempt wrote get their own line. THREE short lines rather than two long ones, measured: the value
  // budget is 53 columns at DRILL_WIDTH, the counts alone take 43 and the checkpoints 35, so on one line `fitLine` cut
  // the checkpoints off mid-word. The console's sentence ("recovered from a live checkpoint (...)") is 70 columns
  // before its counts, so this pane says the same in its own compact words. An armed run that never crashed shows only
  // its checkpoints line, and a record without these keys renders byte-identical.
  const rec = recordRecovery(r);
  if (rec !== null) {
    const v = rec.recovered;
    const head = [
      v ? [`${v.from} checkpoint${Number.isSafeInteger(v.checkpointSeq) ? ` ${v.checkpointSeq}` : ""}`, `recovery ${v.n}`, ...(Number.isSafeInteger(v.fromAttempt) ? [`attempt ${v.fromAttempt}`] : [])].join(", ") : null,
      rec.recoveryOf !== null ? `of ${show(rec.recoveryOf)}` : null,
      rec.recoverSkipped !== null ? `skipped: ${rec.recoverSkipped}` : null,
    ].filter(Boolean);
    const counts = v ? recoveryCountsText(v) : "";
    if (head.length > 0) out.push(kv("recovery", head.join(" · "), "warning"));
    if (counts !== "") out.push(kv("", counts, "dim"));
    if (rec.checkpoints) out.push(kv("checkpoints", checkpointsText(rec.checkpoints)));
  }
  // WHAT THE RUN WENT WITHOUT (issue #712): the record's `steerSkipped` (a steer-armed run that took no message) and
  // `liveSkipped` (a run with no live transcript, so no live progress), each the closed enum in words
  // (STEER_SKIPPED_TEXT, LIVE_SKIPPED_TEXT), WRAPPED under the label as the bundle lines are, since the cause is the
  // point of the line. A record with neither key renders byte-identical.
  const skips = recordSkips(r);
  const said = (k: string, v: string) => wrapColumns(v, Math.max(1, inner - 13), styler).forEach((part: string, i: number) => out.push(kv(i === 0 ? k : "", part, "warning")));
  if (skips.steerSkipped !== null) said("steering", `skipped (${skips.steerSkipped}): ${STEER_SKIPPED_TEXT[skips.steerSkipped]}`);
  if (skips.liveSkipped !== null) said("live", `no transcript (${skips.liveSkipped}): ${LIVE_SKIPPED_TEXT[skips.liveSkipped]}`);
  // Issue #662: an attempt whose run went on as a #645 recovery. The record above is this attempt's own (its progress
  // counts included); the line names the job that continues the run, whose own row shows the run's live progress. Only
  // for a `recovery-enqueued` record, so every other record renders byte-identical.
  if (continues && r.reason === "recovery-enqueued") {
    const own = recordedProgress(r.progress);
    const bits = own ? [Number.isSafeInteger(own.turns) ? `${own.turns} turns` : null, Number.isSafeInteger(own.steps) ? `${own.steps} steps` : null, Number.isSafeInteger(own.interrupted) ? `${own.interrupted} interrupted` : null].filter(Boolean) : [];
    if (bits.length > 0) out.push(kv("progress", bits.join(" · ")));
    out.push(kv("continues", continues.as !== null ? `as ${show(continues.as)}` : "as a recovery job", "warning"));
  }

  // Per-job token accounting (issue #25): total + cost-USD, or `-` when the container died before reporting.
  const cost = typeof r.tokens?.cost === "number" ? ` · $${r.tokens.cost.toFixed(4)}` : "";
  out.push(kv("tokens", `${show(r.tokens?.total)}${cost}`));

  // The share of that total spent outside the root session, from the runner's process-wide metering. "other
  // sessions", not "subagents": since the 0.99.1 pin `otherTotal` also holds compaction and branch summaries, each
  // under a fresh session id. "subprocesses" is `childTotal` (issue #500), the pi child processes the runner metered
  // through their ledgers. Records written before either key carry none, so each line appears only for a positive
  // number -- never a NaN, and never a bare 0 on an older record. A child the runner could not meter is named, since
  // the run's numbers are then a floor.
  const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  const otherTotal = r.tokens?.otherTotal;
  if (positive(otherTotal)) out.push(kv("of which", `other sessions: ${otherTotal}`, "dim"));
  const childTotal = r.tokens?.childTotal;
  const unmetered = r.tokens?.unmeteredChildren;
  if (positive(childTotal) || positive(unmetered)) {
    const counted = positive(childTotal) ? childTotal : 0;
    out.push(kv("of which", `subprocesses: ${counted}${positive(unmetered) ? ` · ${unmetered} unmetered` : ""}`, "dim"));
  }

  // chain: root vs child, depth, spawned children (scanned from the run window -- best-effort, no new I/O),
  // and refused-child count.
  const children = (Array.isArray(allRuns) ? allRuns : []).filter((x) => x?.parentJobId && r.jobId && x.parentJobId === r.jobId);
  const chainBits = [r.parentJobId ? `child of ${show(r.parentJobId)}` : "root"];
  if (r.chainDepth !== null && r.chainDepth !== undefined) chainBits.push(`depth ${show(r.chainDepth)}`);
  if (children.length > 0) chainBits.push(`spawned ${children.length} → ${children.map((c) => show(c.jobId)).join(", ")}`);
  if (r.chainRefused) chainBits.push(`${show(r.chainRefused)} refused`);
  out.push(kv("chain", chainBits.join(" · ")));

  // replica: which member of a racing set this run is, and which siblings the scan `chain` already does can
  // see. Matched on target + flow + a DIFFERENT index -- the same fields the semantic dedup key uses, so
  // "same subject, same flow, other sandbox" is exactly what it finds. Best-effort like `chain`: the window
  // is the runs already in the snapshot, so a sibling that aged out is simply not named. The line appears
  // only for a replica run, so an ordinary post-mortem is unchanged.
  if (r.replica > 0) {
    const sibs = (Array.isArray(allRuns) ? allRuns : []).filter(
      // `kind` is load-bearing since #187, not decoration: `target` is repo + separator + number, and
      // targetFor renders github and forgejo with the SAME `#`, so a github `o/r#5` and a forgejo `o/r#5`
      // are one string. While only github could replicate, no two replica runs could collide; now they can,
      // and naming a stranger's job as your sibling is worse than naming none.
      (x) => x?.replica > 0 && x.replica !== r.replica && x.kind === r.kind && x.target === r.target && x.flow === r.flow,
    );
    const repBits = [`r${show(r.replica)}/${show(r.replicas ?? "?")}`];
    repBits.push(sibs.length > 0 ? `sibling ${sibs.map((s) => `r${show(s.replica)} ${show(s.jobId)}`).join(", ")}` : "no sibling in this window");
    out.push(kv("replica", repBits.join(" · "), "warning"));
  }

  // REQ-RESURRECTABLE-SANDBOX. A retention state, never a path: the manifest holds a host path (which on
  // Windows embeds the operator's account name) and this view is the one that renders beside PII-free
  // record fields, so only the verdict crosses.
  if (sandbox) {
    // `retained`, never `running`: `readSandboxInfo` deliberately asks docker nothing, so it cannot know
    // whether a container is up, and the branch that rendered "running" was unreachable from the day it was
    // written (issue #367). Removed rather than reserved, because the one state it would have shown is the
    // one that warns an operator BEFORE `openSandbox`'s `already-running` refusal, and a dead branch is a
    // worse placeholder for that than nothing: it reads as covered.
    // BOTH halves through `show`. `expiresIn` is computed arithmetically by `readSandboxInfo` today, so a
    // control byte in it is latent rather than live -- but it was the one raw interpolation left in a
    // framed record pane, beside a sibling that is scrubbed, on the line this round rewrote for a
    // different reason. "One field with a belt beside one without" is the defect #367 reports.
    // With no reason given, the words of a run that has no kept directory (issue #1023): swept, or never kept
    // because its trigger keeps no sandbox. The pane cannot know which.
    const state = sandbox.retained ? `retained${sandbox.expiresIn ? ` · ${show(sandbox.expiresIn)} left` : ""}` : show(sandbox.reason ?? "swept, or never kept");
    out.push(kv("sandbox", state, sandbox.retained ? "success" : "dim"));
    // WHAT `b` WOULD GIVE THIS SHELL, and that it is this shell's (#337). The panel resolves PI_EGRESS
    // from its OWN process, because that is what `openSandbox` uses when the key is pressed, and it
    // genuinely cannot see the deployment's: nothing here loads a `.env`, the panel may have been started
    // anywhere, and the deployment pointer carries paths and never capability grants
    // (`INT-DEPLOYMENT-POINTER-CONTRACT`, not `OQ-025`, which is about tier resolution). So this
    // states the posture AND its provenance rather than claiming a mismatch it cannot detect.
    //
    // TWO LINES, and the second is not decoration. `kv` pays a 12-column label plus a space out of an
    // `inner` of 66 at the pane's DRILL_WIDTH, leaving 53 for a value that `fitLine` CLIPS rather than
    // wraps; `retained · 19h left · egress on (this shell, not the deployment)` is 64 and would lose its
    // own point silently. The caveat gets its own budget under a blank label.
    if (sandbox.retained && sandbox.egress) {
      // NO HAND-CAP on the name, and that is a measured retraction rather than an omission. One was
      // written, on the reasoning that an operator-set name is unbounded and `fitLine` truncates
      // silently. It is a no-op: `kv` leaves 53 columns and `egress on via ` is 14, so the budget is 39,
      // and `styler.cell` already clips to 38 plus an ellipsis -- byte-identical at every width the pane
      // can take, across 568 renders. Worse, the hand-cap hardcoded the ellipsis while `fitLine` swaps it
      // under `PI_DISPATCH_ASCII`, so it pushed a non-ASCII glyph into the one mode that exists to avoid
      // them.
      //
      // `egressProxyName` falls back with `||`, so an EMPTY `PI_EGRESS_PROXY` gets the default and a
      // whitespace one does not: unsaid, the line reads `egress on via` and then stops, naming a
      // container whose name is three spaces. Said rather than hidden, because that value is what `b`
      // will actually look for, and shown WITHOUT trimming for the same reason: `openSandbox` reads the
      // variable itself and does not trim, so `" myproxy "` is a container called `" myproxy "`.
      const named = proxyName(sandbox.egress.proxy);
      // "egress off" alone reads as "no network at all", and it is the opposite: `PI_EGRESS=0` omits
      // `--network` entirely, so the shell lands on docker's default bridge with the whole internet.
      // On the podman venue (issue #429) an egress-off shell gets the job's own `--network=private`, not a bridge.
      const offLands = sandbox.runtime === "podman" ? "podman's private network" : "docker's default bridge";
      const posture = sandbox.egress.malformed ? "egress unreadable" : sandbox.egress.armed ? `egress on via ${named}` : `egress off (${offLands})`;
      out.push(kv("", posture, sandbox.egress.malformed ? "error" : "text"));
      out.push(kv("", "read from this shell, not the deployment", "dim"));
    }
  }

  out.push(styler.cell("", inner));
  out.push(styler.divider("post-mortem", null, inner));
  // WRAPPED, not clipped (issue #482): the sentence is 86 columns and the pane's inner width is 66, so a
  // single `fitLine` cut it at "+ optiona…" and the one line saying what this pane is NOT showing lost its
  // own end. Every wrapped line is dimmed on its own, so no line depends on a colour opened on another.
  for (const part of wrapColumns("container torn down at job end · stored PII-free fields + optional raw-log overlay only", inner, styler)) {
    out.push(fitLine(styler.fg("dim", part), inner, styler));
  }
  return out;
}

/**
 * Join a cron trigger to its resident scheduler + stall counter for the drill-in's next/health fields. Matches
 * by the scheduler's KEY alone, which is the cron id (issue #737): never by BullMQ's `name`, the job name its runs
 * are minted with (`local` for every one the worker upserts, so a trigger with that id matched every scheduler),
 * and never by pattern, which two triggers can share. Returns null for a non-cron trigger or no match, so
 * the detail view renders only real schedule data (`next` is the BullMQ scheduler's; `stalls` the money
 * backstop's). `last` is not stored on the scheduler and is deliberately not shown rather than faked.
 */
function cronSchedInfo(t: any, snapshot: any): any {
  if (t?.type !== "cron" || typeof t?.id !== "string" || t.id === "") return null;
  const schedulers = Array.isArray(snapshot?.schedulers) ? snapshot.schedulers : [];
  const s = schedulers.find((x: any) => x?.key === t.id);
  if (!s) return null;
  const stalls = Number(snapshot?.schedulerStalls?.[t.id] ?? 0) || 0;
  const stallMax = Number.isFinite(snapshot?.schedulerStallMax) ? snapshot.schedulerStallMax : 2;
  return { next: s.next, overdueMs: s.overdueMs, stalls, stallMax };
}

/** Coerce a timestamp field (ms number or ISO string) to ms, or NaN when it cannot resolve. */
function toMs(v: any): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Date.parse(v);
  return NaN;
}

/** A stored timestamp for display: `—` when absent, else a compact UTC stamp (parsing an ISO string), or the
 * string verbatim when it does not parse. Keeps the timing line short enough to carry its duration. */
function fmtStamp(v: any): string {
  if (v === null || v === undefined) return "—";
  const ms = toMs(v);
  // The FALLBACK is a record string printed verbatim, so it is scrubbed for the same reason every other
  // one is: a timestamp that does not parse is still a stored field reaching a terminal.
  return Number.isFinite(ms) ? formatTs(ms) : scrubControl(String(v));
}

/** A timestamp (ms) as compact UTC `YYYY-MM-DD HH:MM`; `—` when not a finite number. */
function formatTs(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** A span in ms as `45s` / `1m 32s` / `2h 3m`; `0s` when not a positive finite number. */
function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/**
 * The RUN_DETAIL footer hint. Still a read-only post-mortem, with two actions: `b` re-opens this run's
 * sandbox, offered ONLY while a retained workspace exists, and `y` copies -- offered only when the OSC 52
 * seam is wired, the same capability pattern, so neither key is ever advertised where it would do nothing
 * (`triggerDetailHints` is the shape). A fresh copy's acknowledgment leads the line and is gone by the
 * next input.
 */
function runDetailHints(inner: number, styler: any, canOpen = false, canCopy = false, copiedNote: any = null): string {
  const k = (key: string, label: string) => styler.fg("accent", key) + " " + styler.fg("dim", label);
  const bits = [k("←→", "prev/next")];
  if (canOpen) bits.push(k("b", "sandbox"));
  if (canCopy) bits.push(k("y", "copy"));
  bits.push(k("esc", "back"));
  const line = bits.join(styler.fg("dim", "  ·  "));
  if (copiedNote) return fitLine(styler.fg("success", copiedNote) + styler.fg("dim", "  ·  ") + line, inner, styler);
  return fitLine(line, inner, styler);
}
