import { localShort } from "@edgehero/pi-dispatch/local-item";
import { answererRun, offeredAnswerDraft } from "./answerer.mjs";
import { sandboxBrowserLink, sandboxCopy, sandboxNativeLink, sandboxDriverLine } from "../sandbox-links.mjs";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { endedBeforeContainer, outcomeBanner, outcomeNote } from "../../loaded-words.mjs";
/**
 * The run page's panels (the outcome banner, progress, inbox, chat and the record's panels), split out of
 * `../panels.mjs` (issue #737), which re-exports what this module exports. The rules every panel keeps (one pure,
 * deterministic renderer per region, every value through `html`, the role and run-text rule, the action controls and
 * the PATHS rule) are stated once, in `../panels.mjs`'s header.
 */
import { UNATTRIBUTED_BACKEND, declarationOf } from "@edgehero/pi-dispatch/backends";
import { progressAbsentText, sandboxShellRefusal, isProgressSnapshot, progressStaleFor, recordRecovery, RUN_RECORD_UNREAD, runPlaces, runPlacesText, transcriptAbsentText, forgeLinkOf } from "../../read-model.mjs";
import { RECOVERY_CAP, RECOVERY_TTL_MS, RECOVERY_MAX_WAIT_MS } from "@edgehero/pi-dispatch/recovery-queue";
import { recordedEarlier } from "@edgehero/pi-dispatch/run-history";
import { WORK_LOOK_WORDS, WORK_NEWER, WORK_RUNS_HEADING, WORK_SUB, WORK_TITLE, WORK_UNREAD, workChecksText, workLookState, workMergeText, workPullRequestText, workReviewText, workRunText, workSpentTail } from "../../work-view.mjs";
import { beatAgeOf, doctorHostsOf, doctorProblems, doctorCountsText } from "../../doctor-view.mjs";
import { PROPERTY_LABEL, DECLARATION_TEXT } from "../../read-model.mjs";
import { hrefTo } from "./overview.mjs";
import { requestOfRun } from "./request.mjs";
import { VENUE_LABEL, capitalised, docsHref, outcomeWord, recordReason } from "../../words.mjs";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS, mergeGateRows } from "../../merge-gate-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { REVIEW_WORDS, findingsCount, foundBody, rejectionWent, reviewOfAutomation, verdictMark, verdictOf, verdictWord } from "../review-part.mjs";
import { VERDICT_REASON_WORDS } from "../../work-view.mjs";
import { cell, ageText, exactTimeHtml, clockHtml, timeHtml, msOf, moneyHtml, count, RUN_ID_RE, runLink, targetLink, canAct, actForm, staleText, bannerCut, HOSTS_UNREAD, hostsUnread, registryReadInPart, hostPartCase, rowLastSeen, SHELLS_SHOWN, shellsShort, hostOperation, upgradeLeverCtx } from "./common.mjs";
import { windowFloor } from "./runs.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { followUpAsksEnd } from "../../follow-up-words.mjs";
import { explainWait, leversHtml, partsHtml as waitPartsHtml, waitActionsOf, waitContextOf, waitLinksOf } from "../wait-words.mjs";
import { titled, facts, factsOne, recordOf, fixActions, queuedChildrenHtml, reasonHtml, command, runningWithoutRecord, refusedBeforeStart, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, stepDuration, callWords, recordSteps, possibleCalls, recordProgressBody, phaseBody, COUNCIL_VOTES, councilHrefOf, councilLink, runEnded, workPull } from "./run-parts.mjs";
import { endedProgress, endedTranscriptLine, failedCallsKept, runEndedHeadline, recordSummary, recoveryRows, sandboxPairs } from "./run-ended.mjs";
import { forkOffer, ownTaskOf, ownTaskLink, rerunLine } from "./run-actions.mjs";
export { refusedBeforeStart, runEnded, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, REASON_FIXES, queuedText } from "./run-parts.mjs";
export { roleChoiceText, capChargeMicros, notionalRows, floorCountText, settlementText, runCostPanel, runResources, runSession, roadmapUpdateText, childSearchText, runChain, skillsUsedRow, runSecrets, mainCredentialText, runModels, ARTIFACT_STATES, artifactHref, runArtifacts, runNoLimit, runLoaded, runCould, runDid, runEndedActs, runEndedCrumbs, runEndedOutcome, runEndedProps, runEndedTitle } from "./run-ended.mjs";
export { INBOX_NOT_OPEN, runInbox, CHAT_ANSWERED_WORDS, chatAnsweredNow, runChat, QUESTION_STATE_WORDS, QUESTION_ANSWERED_STOP, QUESTION_LOST_STOP, TODO_REPORTED_STOP, TODO_LOST_STOP, runQuestion, runActionsPanel } from "./run-actions.mjs";

// ---- run detail ------------------------------------------------------------------------------------------------------

// ---- the outcome banner (issue #710) ---------------------------------------------------------------------------------

/** A catalog string with its Markdown code spans (`run.mcp`) as `<code>`, every part escaped by the template. */
function catalogText(text) {
  return String(text)
    .split("`")
    .map((part, i) => (i % 2 === 1 ? html`<code>${part}</code>` : part));
}

/**
 * The `awaiting-input` next step where THIS page cannot take the answer (review of issue #710): the catalog's line
 * without its console path. The catalog's own next step ends "or answer from the console's run page", which the Chat
 * panel beside it contradicts when the planner refuses the answer here (the queue no longer holds the job's data, a pull
 * request's park, a forge with no reply route) or when the run is no longer waiting for one. Fixed text, as the
 * catalog's is, and the same for both roles (an operator's Chat panel says why; a viewer's shows no chat).
 */
/** Issue #1470: the same for a run that left a To do: no reply settles it, so the catalogue's next step is none. */
const TODO_RUN_NEXT = "If it was not reported yet, an operator reports the To do on this page, on its task, or with `pi-dispatch chat` and this run's id: its steps, the day an ordered thing arrives, done, or that it cannot be done. A reply on the issue or pull request does not.";
const AWAITING_INPUT_ELSEWHERE = "If no reply was taken yet, answer the question: reply on the issue or pull request (on a pull request, start the reply with this repository's pi-dispatch comment phrase). This console cannot take the answer for this run.";

/**
 * Whether the page's own Chat panel offers no answer for a parked record: the planner's check refused it
 * (`data.chatAnswer`, the very value that panel reads), or the chat facts say the run takes no reply now. Unknown
 * facts (no reader, an unreadable check) are not a contradiction: the catalog's line stays.
 */
function answerRefusedHere(view) {
  const chat = view.data?.chat ?? null;
  if (typeof view.data?.chatAnswer?.refusal === "string") return true;
  return chat !== null && typeof chat === "object" && !chat.unreachable && typeof chat.mode === "string" && chat.mode !== "reply";
}

/** The banner for a run whose record could not be read (`readRunById`'s `unreadable`, what could not be read). */
export function runUnreadText(why) {
  return `${capitalised(String(why))}, so this page cannot say what the run did. Reload to try again.`;
}

/**
 * The banner for a run whose record both sides said they do not hold while no other place shows a run and some could
 * not be read (`runPlaces`' `unread`, in `RUN_PLACES`' words): the page names what it could not read rather than say
 * there is no run.
 */
export function runUntoldText(unread) {
  return `No record of this run is in this host's history or the fleet's run mirror, but this page could not read ${runPlacesText(unread)}, so it cannot say whether the run exists. Reload to try again.`;
}

/**
 * Why the page has no record, said ONCE (issue #710): not a run id, a running job (a record is written at its end), a
 * queued job, a record that could not be read (`runUnreadText`), a job the queue holds as ended whose record this host
 * cannot read, a run no place shows while some could not be read (`runUntoldText`, issue #737: the places, the queues
 * and the live transcript included, for both roles), or no such run. `{ cls, text }`.
 *
 * THE TONE IS THE JOB'S, DELIBERATELY, and none of these prints an outcome word (there is no outcome yet, or none this
 * page can read). A job that exists and has not ended (queued, running) is a grey `note`: nothing is wrong, the record
 * comes at its end. What the page cannot show is an amber `warn`: an id that is not one, a run no history or mirror
 * holds, a record or a place that could not be read, and an ended job whose record is not readable here. Never `bad`:
 * no run failed that this page knows of.
 */
function absentOutcome(view) {
  const got = view.data?.run;
  if (got?.invalid) return { cls: "warn", text: "That is not a run id." };
  if (runningWithoutRecord(view)) {
    // A snapshot the worker stopped rewriting (its heartbeat is 30 s) may be a run that will never write a record.
    const stale = isProgressSnapshot(view.data?.progress) ? progressStaleFor(view.data.progress, view.now) : null;
    return { cls: "note", text: `This run has no record yet: a run's record is written when it ends.${stale !== null ? ` Its progress has had ${staleText(stale)}.` : ""}` };
  }
  const state = view.data?.chat?.jobState ?? null;
  if (typeof state === "string" && QUEUED_STATES.includes(state)) return { cls: "note", text: "This job is queued and has not started yet: a run's record is written when it ends, and its live transcript attaches on this page once it runs." };
  // A record neither side said it does not hold (`missing`) is one this page could not read, whatever it was handed.
  if (got?.missing !== true) return { cls: "warn", text: runUnreadText(typeof got?.unreadable === "string" ? got.unreadable : RUN_RECORD_UNREAD) };
  if (state === "completed" || state === "failed") return { cls: "warn", text: "This job has ended, but its record is not in this host's history or the fleet's run mirror (another host's run, with the mirror off?)." };
  // The load's own answer where it told one (`data.runPlaces`): an agent's copy of the data holds no transcript and no
  // progress, and neither is a place that could not be read.
  const told = view.data?.runPlaces;
  const places = told !== null && typeof told === "object" && typeof told.shown === "boolean" && Array.isArray(told.unread) ? told : runPlaces({ run: got, lookup: view.data?.chat, transcript: view.data?.transcript, progress: view.data?.progress });
  if (!places.shown && places.unread.length > 0) return { cls: "warn", text: runUntoldText(places.unread) };
  if (typeof state === "string") return { cls: "warn", text: `The queue holds this job in a state this console does not name yet (${state}); its run record is not readable here.` };
  return { cls: "warn", text: "No run with that id is in this host's history or the fleet's run mirror." };
}

/** Every console page's address, for a wait's levers (`leversHtml`). */
const WAIT_LINKS = waitLinksOf(PAGE_PATHS);

/**
 * Issue #1298: why a job that has not started waits, from the overview's own waiting read (`data.waiting`): the
 * worker's sentence, what holds it, and what a person can do, each a link to the page that changes it. Null where the
 * job is no row of that read (it started, or the read was cut before it, or not made).
 */
function queuedWaitHtml(view) {
  const jobId = typeof view.query?.id === "string" ? view.query.id : null;
  const rows = Array.isArray(view.data?.waiting?.rows) ? view.data.waiting.rows : [];
  const row = jobId === null ? null : rows.find((x) => x?.jobId === jobId) ?? null;
  // Issue #1340: with the subscriptions' state and the clock, so a sign-in only a person can renew is said as one.
  const ex = row === null ? null : explainWait(row, waitContextOf({ subscriptionAuth: view.data?.waitingSubscriptions }, view.role === "operator" ? "operator" : "viewer", Number.isFinite(view.now) ? view.now : null));
  if (ex === null) return null;
  // Issues #1336 and #1337: this page is where Start now is drawn, so its own link is not said; an operator gets the
  // row's Start now and Clear cooldown as buttons, and their links are then not said twice.
  const buttons = canAct(view) ? waitActionsOf(row, upgradeLeverCtx(view)) : [];
  const drawn = (l) => (l.page === "run" && l.query?.id === jobId) || (l.page === "models" && l.anchor === "p-cooldowns" && buttons.some((b) => b.action === "cooldown-clear"));
  const levers = leversHtml(ex.levers.filter((l) => !drawn(l)), { href: (name, query) => ui.pageHref(WAIT_LINKS, name, query), operator: view.role === "operator" });
  const forms = buttons.length === 0 ? null : html`<p>${buttons.map((b) => ui.actForm({ action: b.action, hidden: b.fields, label: b.label, kind: ["sm", b.action === "start-now" ? "paid" : "ghost"] }))}</p>`;
  return html`<p>Why it waits: ${waitPartsHtml(ex.why)}${ex.blocker === null ? null : html`. ${waitPartsHtml(ex.blocker)}`}.</p>${levers === null ? null : html`<p>${view.role === "operator" ? "What you can do" : "Where an operator changes it"}: ${levers}</p>`}${forms}`;
}

/**
 * The run page's first panel (issue #710, REQ-OPERATOR-CONSOLE-SCREENS (c)): what happened, why and what now. The
 * outcome in the console's words (words.mjs, the panel's too) in its tone, the reason's catalog sentence (the record's
 * `why` picks its variant where the catalog has one), its next step and a link to its heading in `docs/reasons.md`.
 *
 * THE SAME FOR BOTH ROLES, AND NO FREE TEXT (REQ-CONSOLE-SECURITY (l)): the outcome and reason are the record's closed
 * enums, which the run summary already shows a viewer; every sentence is the catalog's fixed text, escaped like any
 * value; a job's free-text `failedReason` never comes here. A token the catalog does not know (a newer worker's) is
 * printed once, cut to `BANNER_TOKEN_MAX`, with "no explanation yet"; an outcome word it does not know is cut the same.
 */
export function runOutcome(view) {
  const r = recordOf(view);
  if (!r) {
    const { text } = absentOutcome(view);
    const wait = queuedWaitHtml(view);
    return ui.banner({ status: "idle", title: text, ...(wait === null ? {} : { body: wait, block: true }) });
  }
  const token = recordReason(r);
  const w = outcomeWord(r.outcome, token);
  const recovering = token === "recovery-enqueued" && [view.data?.chat?.activeJobId, view.data?.chat?.queuedJobId].some((id) => typeof id === "string" && id !== r.jobId);
  // Issue #800: a clean exit is not proof. The record's outcome stays completed, so every count does; only the word changes.
  const note = outcomeNote(r);
  const lacked = outcomeBanner(r);
  const word = recovering ? "Failed, continuing" : refusedBeforeStart(r) ? w.word === "cancelled" ? "Cancelled before it started" : "Refused before it started" : note ?? capitalised(w.known ? w.word : bannerCut(r.outcome));
  const started = msOf(r.startedAt), ended = msOf(r.endedAt);
  const where = r.host ? ` on ${r.host}${String(r.backend).startsWith("openshell") ? ", in an OpenShell sandbox" : ""}` : "";
  const duration = Number.isFinite(started) && Number.isFinite(ended) ? `: finished in ${ageText(ended - started)}${where}` : where;
  const said = token ? explainReason(token, { why: r.why }) : null;
  const reason = reasonHtml(view, { token, said, word: w.word });
  const next = said?.known ? html`<p><strong>What to do:</strong> ${ui.withCode(token === "awaiting-input" && isTodo(view.data?.question?.question) ? TODO_RUN_NEXT : token === "awaiting-input" && answerRefusedHere(view) ? AWAITING_INPUT_ELSEWHERE : said.next)}</p>${docsHref(said.anchor) ? ui.outLink({ href: docsHref(said.anchor), label: "Read more in the reasons docs" }) : null}` : null;
  const href = forgeLinkOf(r, view.env);
  const recoveryId = view.data?.chat?.activeJobId ?? view.data?.chat?.queuedJobId;
  const recoveryActions = recovering ? html`${typeof recoveryId === "string" && RUN_ID_RE.test(recoveryId) ? ui.btn({ href: `/run?id=${encodeURIComponent(recoveryId)}`, label: "Open recovery run", kind: "primary", icon: "running" }) : null}${view.data?.siblings?.map((s) => ui.btn({ href: `/run?id=${encodeURIComponent(s.jobId)}`, label: "Open sibling replica", kind: "sm", icon: "runs" }))}` : null;
  // Issue #1240: what a council made is its votes. It opened no pull request, so none is said to wait for a merge.
  const votes = councilHrefOf(r) === null ? null : ui.btn({ href: councilHrefOf(r), label: COUNCIL_VOTES, kind: "primary", icon: "fleet" });
  const actions = view.role !== "operator" ? null : recovering ? recoveryActions : fixActions(r, view, { token, lacked, after: html`${refusedBeforeStart(r) ? ui.btn({ href: "/fleet", label: "Open Fleet", kind: "primary", icon: "fleet" }) : votes !== null ? votes : href ? ui.outLink({ href, label: "Open target on the forge", btn: "primary" }) : null}${r.purpose !== "council" && r.outcome === "completed" && ownTaskOf(r) === null && !["awaiting-input", "awaiting-approval"].includes(token) ? ui.btn({ href: "#p-workspace", label: "Try it in its workspace", kind: "sm", icon: "terminal" }) : null}${rerunLine(r, view)}` });
  return ui.banner({ block: true, status: recovering ? "running" : note !== null ? "attention" : w.status, title: `${word}${refusedBeforeStart(r) ? "" : duration}`, body: html`${startedNowHtml(r, view)}${lacked === null || token ? html`<p>${reason}</p>` : null}${lacked === null ? null : lacked.sentences.map((sentence) => html`<p>${sentence}</p>`)}${next}${queuedChildrenHtml(r, view)}${refusedBeforeStart(r) ? html`<p>Nothing was spent.</p>` : href && r.purpose !== "council" ? html`<p>Merges are never automatic: a person merges the pull request on the forge.</p>` : null}`, actions });
}

// ---- run progress (issue #644) ---------------------------------------------------------------------------------------

/**
 * The live snapshot's counters and steps, for every role: integers, UTC times and charset-checked tool names. A STALE
 * snapshot (`progressStaleFor`: no write past the worker's heartbeat) leads with a warning, and its open steps read as
 * open at the last update, never as running now with an age the console's clock keeps growing.
 */
function liveProgressBody(g, view) {
  const now = view.now;
  const operator = view.role === "operator";
  const stale = progressStaleFor(g, now);
  const words = callWords(g.skillSteps);
  const open = (r) => (stale === null ? `running ${Number.isFinite(now) && now >= r.since ? ageText(now - r.since) : "-"}` : `open ${g.updatedAt >= r.since ? ageText(g.updatedAt - r.since) : "-"} at the last update`);
  const running = g.running.length === 0 ? html`<p class="note">${g.ended ? `The run has ended (${typeof g.outcome === "string" ? (outcomeWord(recordOf(view)?.outcome ?? g.outcome, recordReason(recordOf(view))).word ?? recordOf(view)?.outcome ?? g.outcome) : "unknown"}).` : words.idle}</p>` : html`<ul class="plain">${g.running.map((r) => html`<li><span class="mono">${r.tool}</span> ${open(r)}</li>`)}</ul>`;
  const recent = [...g.recent].reverse().slice(0, 3);
  const max = view.data?.activeRun?.maxTurns;
  const stepRow = (r) => ui.rowPill({
    icon: r.status === "ok" ? "done" : "failed",
    status: r.status === "ok" ? "ok" : "failed",
    items: [html`<span class="code">${r.tool}</span>`, html`<span class="run-st tinted">${r.status}</span>`],
    end: html`<span>${stepDuration(r.durationMs)}</span><span class="run-at">${timeHtml(r.at)}</span>`,
  });
  // The rare rows stay facts: on most runs none of them draws, and the run's own numbers lead (the RunLive card).
  const rare = [
    [words.interrupted, g.interrupted > 0 ? count(g.interrupted) : null],
    ["Replayed calls", Number.isSafeInteger(g.replayed) ? count(g.replayed) : null],
    // The resume prior: what the session's earlier runs did before this run resumed it, not this job's retries.
    ["Earlier runs of this session", g.prior ? `${count(g.prior.turns)} turns, ${count(g.prior.steps)} ${words.count} before this run resumed the session` : null],
  ].filter(([, value]) => value !== null);
  return html`${stale !== null ? html`<p class="warn">Stale: ${staleText(stale)}${view.data?.activeRun?.host ? ` on ${view.data.activeRun.host}` : ""}. <a href="/fleet">Open Fleet</a>.</p>` : null}<div class="run-prog"${!g.ended && Number.isSafeInteger(g.updatedAt) ? html` data-progress-at="${String(g.updatedAt)}"` : null}><div class="run-big"><p class="kpi"><b class="run-tc">${Number.isFinite(now) && now >= g.startedAt ? timecode(now - g.startedAt) : "-"}</b><span>elapsed since ${clockHtml(g.startedAt)}</span></p></div><dl class="run-stats"><div><dt>Turn</dt><dd><span><b>${count(g.turn)}</b>${Number.isSafeInteger(max) ? ` of ${max}` : ""}</span></dd></div><div><dt>${words.many}</dt><dd><span><b>${count(g.steps)}</b>${g.failed > 0 ? `, ${count(g.failed)} failed` : ""}</span></dd></div><div class="tone-running"><dt>Running now</dt><dd>${running}</dd></div></dl></div>${rare.length ? facts(rare) : null}${phaseBody(g, operator, { running: !g.ended && stale === null })}<h3 class="run-sub">${words.recent}</h3>${recent.length ? html`<ul class="rows">${recent.map(stepRow)}</ul>` : html`<p class="note">${words.none}</p>`}<p class="run-at">Updated ${timeHtml(g.updatedAt)}</p>`;
}

/**
 * Why a run on a venue that streams has no progress snapshot: the key cannot tell these apart, so the panel names all
 * three. Issue #712: the panel says `progressAbsentText(record)`, `TRANSCRIPT_ABSENT`'s rule (progress is read off the
 * live transcript), so a run on a venue that does not stream it is not blamed on the switch alone.
 */
export const PROGRESS_ABSENT = progressAbsentText({ backend: "local" });

/**
 * The run page's "Progress" panel (issue #644). A run with a record shows the record's `progress` (and, while the key
 * is still kept, an operator also gets the phase names it declared); a running job shows the live snapshot, counters
 * and recent steps for everyone, phase names, the done/total bar and the note for an operator alone. The page is live
 * (the hub re-renders this panel by digest), so a running job's counters move without a reload.
 *
 * An infra retry keeps the job id: attempt 1 writes its record and attempt 2 then rewrites the key. So the key is set
 * beside the record only when the two are the SAME attempt, judged by time: a key that started after the record ended
 * is a later attempt's, and the panel shows that live body (saying an earlier attempt ended, with the record's
 * outcome); the key's phase names join the record only when the key has ended and started inside the record's
 * attempt (no earlier than the record started, no later than it ended). A record whose start or end cannot be read
 * pairs with no key.
 *
 * Issue #662: the key is read by the job's RUN id (pages.mjs, `readRunProgress`), so a recovery's page pairs with its
 * own live key, and an attempt whose record says its run continues as a recovery (`data.progressContinues`) pairs with
 * nothing: it shows its own record's progress and links the recovery job.
 */
export function runProgress(view) {
  const title = "Progress";
  const record = view.data?.run?.record ?? null;
  const g = view.data?.progress ?? null;
  // Issue #710: a run refused before it started made no container, so it has no progress to show and the panel draws
  // nothing (its empty section is hidden); and with no record and no live snapshot, the outcome banner says why once.
  if (refusedBeforeStart(record)) return html``;
  // Issue #662: an attempt whose run went on as a #645 recovery (its record says `recovery-enqueued`). The key is the
  // RUN's, so it now holds the recovery's progress: pairing it here would show another job's live steps as this
  // attempt's. The attempt shows its own record's progress, and names the job that continues it (its own page reads the
  // key live). A BullMQ retry keeps the job id and keeps the pairing below.
  const cont = view.data?.progressContinues ?? null;
  if (record && cont) {
    const next = typeof cont.as === "string" && RUN_ID_RE.test(cont.as) ? cont.as : null;
    const line = html`<p class="note">This run continues as ${next !== null ? runLink(next) : "a recovery job"}.</p>`;
    const nextProgress = view.data?.recoveryProgress?.progress;
    return titled(title, html`${line}${recordProgressBody(record) ?? html`<p class="note">This attempt's record holds no progress.</p>`}${recordSteps(record)}${isProgressSnapshot(nextProgress) ? html`<h3>Recovery progress</h3>${liveProgressBody(nextProgress, { ...view, data: { ...view.data, run: null, activeRun: view.data.recoveryLive } })}` : null}`);
  }
  const live = isProgressSnapshot(g) ? g : null;
  const recordEnd = typeof record?.endedAt === "string" ? Date.parse(record.endedAt) : Number.NaN;
  if (record && live && Number.isFinite(recordEnd) && live.startedAt > recordEnd) {
    const outcome = typeof record.outcome === "string" && /^[a-z-]{1,40}$/.test(record.outcome) ? record.outcome : "unknown";
    return titled(title, html`<p class="note">An earlier attempt of this run ended (${outcome}); this is the attempt after it.</p>${liveProgressBody(live, { ...view, data: { ...view.data, run: null } })}`);
  }
  if (record) {
    const { body, steps, names, why } = endedProgress(view);
    if (body === null && names === null) return titled(title, html`<p class="note">This run's record holds no progress (${why}).</p>${steps}${possibleCalls(view)}`);
    return titled(title, html`${body ?? html`<p class="note">This run's record holds no progress.</p>`}${steps}${names}${possibleCalls(view)}`);
  }
  if (live) return ui.card({ title, end: !live.ended && progressStaleFor(live, view.now) === null ? ui.chip("live", { status: "running", icon: "running" }) : null, body: liveProgressBody(live, view) });
  if (g?.unreachable) return titled(title, html`<p class="warn">The run's progress could not be read (is Valkey reachable?).</p>`);
  if (g?.invalid) return titled(title, html`<p class="warn">The run's progress key is not one this console reads (a newer or older worker?).</p>`);
  // No record and no snapshot: a queued job, or no run at all, which the banner names. A running job keeps the sentence.
  if (!runningWithoutRecord(view)) return html``;
  return titled(title, html`<p class="note">${progressAbsentText(record)}</p>`);
}

/**
 * The verdicts (`sandboxRetentionOf`'s `why`) that hide the sandbox command: the ones true whatever the shell that runs
 * it blesses. A venue-policy verdict (`unblessed`, `policy-unreadable`, and any word added later) never hides it
 * (review round 1): the console never sees the PI_BACKENDS that shell opens under (`OQ-038`), so it would hide the
 * command of every podman run, and the opener's own venue check (`sandboxVenueRefusal`) is the one that can tell. The
 * fleet reader asks with the policy unknown, so those words should not reach here; this list is the backstop.
 */
const SANDBOX_CERTAIN = new Set(["retention-off", "swept", "id-mismatch", "manifest-newer", "no-image", "workspace-gone", "venue", "no-venue", "no-launcher"]);

/** One decision for the row and its action. Tracking loss is unknown, never evidence that a shell or workspace ended. */
/**
 * Under the Workspace row, why an absent watcher is not inferred (issue #988, `shellsShort`): the shells or the
 * browser sessions were not read, or the list is cut at its cap, or a registration in it does not parse. One sentence,
 * "could not be read", said all three, so a deployment with more open shells than the list holds said it for good.
 */
const SHELLS_NOTE = Object.freeze({
  unread: "Some shell or browser status could not be read; an absent watcher is not inferred.",
  cut: `More shells are open than the first ${SHELLS_SHOWN} this list holds; an absent watcher is not inferred.`,
  rows: "A registration in the open shells' list does not parse and is left out; an absent watcher is not inferred.",
});
const shellsNote = (data) => {
  const why = shellsShort(data);
  return why === null ? null : html`<p class="note" role="status">${SHELLS_NOTE[why]}</p>`;
};

export function runWorkspaceState(view) {
  const r = recordOf(view), data = view.data ?? {};
  const id = r?.jobId ?? view.query?.id;
  const active = data.chat?.jobState === "active" || data.chat?.state === "active" || runningWithoutRecord(view) || r?.reason === "recovery-enqueued" && Boolean(data.chat?.activeJobId || data.chat?.queuedJobId);
  if (active) return { kind: "running", id, title: "Opens when it ends.", text: "To change it now, steer it. The running job's container is never a browser terminal." };
  if (!r) return { kind: "unknown", id, title: "Workspace unknown.", text: "This run's record is unavailable; no workspace or shell is inferred." };
  // Issue #1240: a council reads and votes. It changes no file, so nothing of it is there to open or to try.
  if (r.purpose === "council") return { kind: "nothing", id, title: "Nothing to open.", text: "A council reads a request and votes on it. It changes no file." };
  // Issue #1360: a refusal that kept its count slot (`over-budget`) had no container either.
  if (refusedBeforeStart(r) || endedBeforeContainer(r) || r.reason === "container-never-started") return { kind: "nothing", id, title: "Nothing to open.", text: r.reason === "container-never-started" ? "Its container never started." : "The run was refused before it started." };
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
  const purpose = ["awaiting-input", "awaiting-approval"].includes(recordReason(r)) ? { title: "Look before you answer.", text: "Your answer starts a new job, so put what you find in it; shell edits do not reach it." } : outcomeWord(r.outcome, recordReason(r)).word === "failed" ? { title: "Reproduce it.", text: "The kept sandbox uses the run's recorded limits." } : { title: "Try it before you merge.", text: "The native terminal checks the workspace again before opening." };
  return { kind: shell ? "open" : evidence.retained === true ? "kept" : "unknown", id, host: r.host, shell, until, ...purpose, ...(shell || evidence.retained === true ? {} : { text: "The workspace's current retention could not be verified. The native command checks again; missing tracking does not prove it was swept." }) };
}

export function runWorkspace(view) {
  if (view.role !== "operator") return html``;
  const state = runWorkspaceState(view), r = recordOf(view);
  let actions = state.kind === "nothing" && ownTaskOf(r) !== null ? ownTaskLink(view, ownTaskOf(r), ["sm"]) : null, more = null;
  if (state.kind === "running") actions = !view.readOnly ? ui.btn({ href: "#p-chat", label: "Steer this run", kind: "sm", icon: "steer" }) : null;
  else if (state.kind === "prepare") actions = !view.readOnly ? ui.btn({ href: `/runs/sandboxes?${new URLSearchParams({ fromRun: state.id })}`, label: "Prepare from this run", kind: "sm", icon: "plus" }) : null;
  else if (r && ["open", "kept", "unknown"].includes(state.kind) && RUN_ID_RE.test(state.id ?? "")) {
    const verb = state.shell ? "attach" : "open";
    if (!view.readOnly) actions = html`${state.shell ? sandboxBrowserLink(view, state.shell) : null}${typeof state.host === "string" ? sandboxNativeLink({ id: state.id, host: state.host, verb }) : null}`;
    // Issue #1293 (PR 6): the command folded below Open in Terminal, and End in a fold of its own where a shell is open.
    const copy = typeof state.host === "string" ? sandboxCopy({ id: state.id, host: state.host, verb, config: view.data?.sandboxHosts }) : html`<aside data-sandbox-command>${ui.fallback([["pi-dispatch", "sandbox", state.id]], { host: "Run on the host that kept this workspace; its historical host was not recorded." })}</aside>`;
    more = html`${copy}${!view.readOnly && state.shell ? html`<details class="ws-more"><summary>End the shell</summary><div class="ws-more__b">${ui.actForm({ action: "sandbox-end", hidden: [["host", state.shell.host], ["id", state.shell.id], ["nonce", state.shell.nonce], ["containerId", state.shell.containerId]], label: "Preview End", kind: ["sm", "danger"], icon: "cancel" })}</div></details>` : null}`;
  }
  // Who is in it comes first, and what opening it would do depends on who is reading: a watcher never joins, they only see.
  const driver = state.shell ? view.data?.browserGateways?.drivers?.find((s) => s.host === state.shell.host && s.id === state.shell.id && s.containerId === state.shell.containerId && s.nonce === state.shell.nonce) : null;
  const since = Number.isFinite(state.shell?.since) ? html`, since ${clockHtml(state.shell.since)}` : null;
  const opener = html`<b>${state.shell?.by ?? "The native terminal operator"}</b> opened the shell${since}.`;
  const shared = driver?.watching && driver.by !== view.name;
  const line = !state.shell ? html`<b>${state.title}</b> ${state.text}`
    : shared ? html`<b>${driver.by} is driving</b>, and lets operators watch. You see new output and cannot type.`
    : html`${opener}${view.readOnly ? null : " Opening it joins that shell."}`;
  // Watching and joining are different promises: Open in Terminal still shares the driver's prompt, so say so here.
  const below = !state.shell ? null
    : shared ? html`<p class="sx-open__s">${opener}${view.readOnly ? null : " A native terminal joins that shell and its prompt."}${driver.watchers?.length ? ` Watching now: ${driver.watchers.map((w) => w.name).join(", ")}.` : null}</p>`
    : sandboxDriverLine(view, state.shell);
  const fork = r === null ? null : forkOffer(r, view);
  const found = r && !view.readOnly && !["nothing", "running"].includes(state.kind) ? html`<p class="ws-found"><b>Found something?</b><a class="link" href="${hrefOf("automation")}">Add it to a trigger’s instructions</a>${fork.ok ? html`<a class="link" href="#run-fork">Fork it with a message</a>` : html`<span>Fork unavailable: ${fork.text}</span>`}</p>` : null;
  // A gone workspace has no "kept until", and "not verified" would contradict the row beneath it.
  const sub = !state.host ? null : state.kind === "prepare" ? html`on ${state.host}` : state.until && Number.isFinite(state.until) ? html`kept on ${state.host} until ${exactTimeHtml(state.until)}` : html`on ${state.host}, retention not verified`;
  return ui.card({ title: "Workspace", sub, body: html`<div class="ws-row"><p class="ws-row__t"><span class="dot ${state.kind === "open" ? "tone-running" : "tone-idle"}"></span><span>${line}</span></p><div class="ws-row__a">${actions}</div></div>${below}${shellsNote(view.data)}${more}${found}` });
}

/** The elapsed run time, with fixed-width components so updates do not move the card. */
export function timecode(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

/** The title's changing line also carries its status and the active run's destructive preview. */
export function runHeadline(view) {
  if (runEnded(view)) return runEndedHeadline(view);
  const r = recordOf(view), a = view.data?.activeRun;
  const chat = view.data?.chat;
  const recovering = r?.reason === "recovery-enqueued" && (chat?.activeJobId || chat?.queuedJobId);
  const active = chat?.jobState === "active" || runningWithoutRecord(view);
  const badge = recovering ? ui.badge("running", "Recovering") : r ? outcomeNote(r) !== null ? ui.badge("attention", outcomeNote(r)) : ui.outcomeBadge(r.outcome, recordReason(r)) : ui.badge(active ? "running" : "idle", active ? "Running" : QUEUED_STATES.includes(chat?.jobState) ? "Queued" : "Unknown");
  const facts = r ?? a ?? {};
  const cancel = canAct(view) && chat?.jobState === "active" && RUN_ID_RE.test(view.query?.id ?? "") ? ui.actForm({ action: "cancel-active", hidden: [["jobId", view.query.id]], label: "Cancel run", kind: ["sm", "danger"], icon: "cancel" }) : null;
  return html`${badge} ${facts.project ? ui.ptag(facts.project) : null} ${facts.target ? targetLink(facts, view.env) : null} ${facts.flow ?? ""} ${facts.host ? `on ${facts.host}` : ""} ${facts.endedAt ? timeHtml(msOf(facts.endedAt)) : facts.startedAt ? timeHtml(msOf(facts.startedAt)) : null}${cancel}`;
}

export function runSummary(view) {
  if (recordOf(view)) {
    if (refusedBeforeStart(recordOf(view))) return titled("Run", facts([["Job", recordOf(view).jobId], ["Target", targetLink(recordOf(view), view.env)], ["Project", recordOf(view).project], ["Council", councilLink(recordOf(view))], ["Host", recordOf(view).host], [VENUE_LABEL, recordOf(view).backend]]));
    return recordSummary(view);
  }
  const a = view.data?.activeRun;
  if (!a) return html``;
  return titled("Run", facts([["Target", targetLink(a, view.env)], ["Project", a.project], ["Flow", a.flow], ["Host", a.host], [VENUE_LABEL, a.backend], ["Provider and model", [a.provider, a.model].filter(Boolean).join(" / ")], ["Queue", a.queue], ["Queued", clockHtml(msOf(a.queuedAt), view.now)], ["Started", clockHtml(msOf(a.startedAt), view.now)]]));
}

export function runRecord(view) {
  return recordOf(view) || !runningWithoutRecord(view) ? html`` : ui.collapsed({ icon: "runs", title: "Run record, tokens, resources, session and chain are written when the run ends." });
}

export function runRest(view) {
  return refusedBeforeStart(recordOf(view)) ? ui.collapsed({ icon: "runs", title: "Nothing ran, so there is no progress, transcript or spend.", body: "Session fresh, no parent or child runs. No workspace to reopen: none was made." }) : html``;
}

export function runTranscriptState(view) {
  if (refusedBeforeStart(recordOf(view))) return html``;
  if (runEnded(view)) return endedTranscriptLine(view);
  const meta = view.data?.transcript;
  const r = recordOf(view);
  const state = meta?.exists ? meta.ended ? `Ended (${outcomeWord(r?.outcome ?? meta.outcome, recordReason(r)).word ?? r?.outcome ?? meta.outcome ?? "unknown"}); kept 24 hours after the end.` : `Streamed from ${r?.host ?? view.data?.activeRun?.host ?? "the worker"} as it happens.` : meta?.unreachable ? TRANSCRIPT_UNREAD_TEXT : r ? transcriptAbsentText(r) : "Waiting for the run's live transcript. It attaches here when it starts.";
  return titled("Live transcript", html`<p data-transcript-status role="status" aria-live="polite">${state}</p>${meta?.exists ? null : failedCallsKept(view)}`);
}

export function runTerminal(view) {
  const chat = view.data?.chat;
  if (view.role !== "operator" || refusedBeforeStart(recordOf(view)) || !["live", "reply"].includes(chat?.mode)) return html``;
  return titled("Terminal chat", html`<p class="note">This page's Chat is the way in. The same chat from your own terminal pi:</p>${command(view.query.id, recordOf(view)?.host ?? view.data?.activeRun?.host)}`);
}

export function runSandbox(view) {
  const record = recordOf(view);
  const r = record ?? view.data?.activeRun;
  if (!r || (!record && !runningWithoutRecord(view))) return html``;
  // Only a historical record can predate venue attribution. Missing live facts are unknown, never legacy local.
  // A job at work that has published no venue yet: absent, which is not a read that failed (issue #988).
  if (!record && !r.backend) return titled("Sandbox", html`<p>This running job has not published its venue yet. Its host's default is not known here.</p>`);
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const siblings = Array.isArray(view.data?.siblings) ? view.data.siblings : [];
  return titled(`Sandbox: ${venue}${r.host ? ` on ${r.host}` : ""}`, html`${r.backend ? null : html`<p>A local run from before venues were recorded.</p>`}${factsOne(sandboxPairs(r, view))}${siblings.length ? html`<p>Sibling replicas: ${siblings.map((s) => html`${runLink(s.jobId)} ${ui.outcomeBadge(s.outcome, recordReason(s))} `)}</p>` : null}`);
}

export function runTail(view) {
  return view.role === "operator" && view.data?.chat?.mode === "reply" && view.data?.transcript?.exists ? titled("Last transcript entries", html`<div data-run-tail></div><a href="#transcript">Read the whole transcript</a>`) : html``;
}

/** Counts are positioned evenly: a record has no checkpoint timestamps, so the track invents none. */
function recoveryTrack(record, next, view) {
  const c = recordRecovery(record)?.checkpoints;
  const total = (c?.written ?? 0) + (c?.failed ?? 0) + (c?.skipped ?? 0);
  const visible = Math.min(total, 24);
  const marks = Array.from({ length: visible }, (_, i) => {
    const kind = i < (c?.written ?? 0) ? "written" : i < (c?.written ?? 0) + (c?.failed ?? 0) ? "failed" : "skipped";
    return html`<g class="run-cp run-cp--${kind}"><title>${kind} checkpoint ${i + 1}; its time was not recorded</title><circle cx="${40 + (visible <= 1 ? 0 : i * 270 / (visible - 1))}" cy="20" r="4"></circle></g>`;
  });
  return html`<div class="run-track"><svg viewBox="0 0 640 110" role="img" aria-label="Attempt and recovery; checkpoint positions are evenly spaced, not timestamps"><line class="run-track__line" x1="20" y1="70" x2="620" y2="70"></line><rect class="run-track__attempt" x="20" y="42" width="300" height="28" rx="14"></rect><text x="34" y="61">Attempt ${record.attempt ?? 1}: ${outcomeWord(record.outcome, recordReason(record)).word ?? record.outcome}</text>${marks}${next ? html`<line class="run-track__wait" x1="325" y1="56" x2="390" y2="56"></line><rect class="run-track__next" x="395" y="42" width="225" height="28" rx="14"></rect><text x="408" y="61">${view.data?.chat?.activeJobId === next ? "Recovery running" : "Recovery queued"}</text>` : null}</svg></div><p class="card__sub">Checkpoint positions are evenly spaced; their times and kinds were not recorded.${total > visible ? ` ${total - visible} more checkpoints are counted below.` : ""}</p>`;
}

export function runRecovery(view) {
  const r = recordOf(view), rec = r ? recordRecovery(r) : null;
  if ((!rec && !view.data?.trigger?.recover && !String(r?.reason ?? "").startsWith("recovery-")) || refusedBeforeStart(r)) return html``;
  const next = view.data?.chat?.activeJobId ?? view.data?.chat?.queuedJobId;
  const continuation = typeof next === "string" && next !== r.jobId ? next : null;
  const recovered = rec?.recovered ?? [...(view.data?.recoveryRuns ?? [])].reverse().map((record) => recordRecovery(record)?.recovered).find(Boolean);
  const earlier = recordedEarlier(r.earlier) ?? [];
  const queuedAt = msOf(view.data?.recoveryLive?.queuedAt), startedAt = msOf(view.data?.recoveryLive?.startedAt);
  return titled(`Recovery${Number.isInteger(r.triggerIndex) ? `: run.recover is armed on ${view.data?.trigger?.name ?? `trigger row ${r.triggerIndex + 1}`}` : ""}`, html`${continuation || rec?.checkpoints ? recoveryTrack(r, continuation, view) : null}${facts(recoveryRows(r))}${!rec && !continuation ? html`<p>None needed: this run finished on its first attempt.</p>` : null}${continuation ? html`<p>${ui.badge(view.data.chat.activeJobId === continuation ? "running" : "idle", view.data.chat.activeJobId === continuation ? "Recovery running" : "Recovery queued")} ${runLink(continuation)}.</p>` : null}${recovered ? facts([["Restored from", `${recovered.from} checkpoint ${recovered.checkpointSeq ?? "(sequence not recorded)"}`], ["Recovery", `${recovered.n} of at most ${RECOVERY_CAP}`], ["Calls replayed", recovered.replayed], ["Calls interrupted (may or may not have happened)", recovered.interrupted], ["Calls not started", recovered.notStarted]]) : null}${recovered?.checkpointSeq ? html`<p>The agent was told it restarts from checkpoint ${recovered.checkpointSeq}. Its workspace was restored, with .pi/, .agents/ and the root context files reset to the base commit. It checks before repeating anything with outside effects.</p>` : null}${Number.isFinite(queuedAt) ? html`<p>Wait for a slot: ${ageText((Number.isFinite(startedAt) ? startedAt : view.now) - queuedAt)} on ${view.data.recoveryLive.host ?? r.host}.</p>` : null}${earlier.map((a) => html`<p>Retried: an earlier attempt ran on ${a.host}, ${exactTimeHtml(msOf(a.startedAt))} to ${exactTimeHtml(msOf(a.endedAt))}.</p>`)}${r.stalledRepick ? html`<p>Re-picked: its worker stopped answering and this pickup ran it again.</p>` : null}${view.role === "operator" ? html`<div data-recovery-tools></div>` : null}<p class="card__sub">Recovery queued waits for the checkpoint's host: ${RECOVERY_TTL_MS / 3_600_000} hours, longer while that host is alive, at most ${RECOVERY_MAX_WAIT_MS / 86_400_000} days.</p>`);
}

/**
 * What the refused run's two cards say of a fact its host did not give (issue #988), told apart by what the snapshot
 * says of the read. "could not be read" is said of a read that failed and of nothing else: there is no snapshot, or the
 * part of it the fact comes from was not read. Where the hosts were not read the cards say that (`HOSTS_UNREAD`, or
 * the registry's own "read in part"). And where everything was read and the host has no row, no doctor result or no
 * queue, they say that it has none: a host that left, or one that never published, is not a read that failed.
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
 * The run's host row and its newest doctor result, from the snapshot the refused run's page reads, and for each what
 * is known where there is none: `hostGap` (the words for a missing row's beat), `floorGap` (the same for its floor,
 * which says "not known" with the reason), `doctorGap` and `queueGap` (for a queue of the host's that is not in the
 * snapshot's list), each null where the fact is there.
 */
function hostFacts(view, name) {
  const s = view.data?.snapshot;
  const read = s !== null && typeof s === "object";
  const host = (Array.isArray(s?.hostBudgets) ? s.hostBudgets : []).find((h) => h.name === name) ?? null;
  const doctor = doctorHostsOf(s).filter((d) => d.name === name).sort((a, b) => (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity))[0] ?? null;
  // "No live registry row" is said only over a registry read THIS time (`rowLastSeen`): after one good read a registry
  // that fails shows its rows as last seen, and the cards said "none" of a host that had registered since.
  // A host with no row over a registry read in part (issue #1073): "part" only where that read may have missed its row
  // (`hostPartCase`: it names this host, or does not name every host it missed); a read that names every host it missed
  // and not this one found no row, so the host has none, as over a registry read whole. It said "part" of any such host.
  const kind = !read ? "unread" : registryReadInPart(s) && (host?.notRead === true || (!host && hostPartCase(s, name) !== null)) ? "part" : hostsUnread(s) ? "hosts" : rowLastSeen(s, host) ? "last" : host ? null : "none";
  const hostGap = { unread: REFUSED_WORDS.unread, part: REFUSED_WORDS.inPart, hosts: HOSTS_UNREAD, last: REFUSED_WORDS.lastSeen, none: REFUSED_WORDS.noRow(name) }[kind] ?? null;
  const floorGap = { unread: HOSTS_UNREAD, part: REFUSED_WORDS.inPart, hosts: HOSTS_UNREAD, last: REFUSED_WORDS.lastSeen, none: `not known: ${REFUSED_WORDS.noRow(name)}` }[kind] ?? null;
  // A row that is as last seen has a beat, and its age is not this read's to tell.
  const beatUnread = host !== null && (kind === "last" || kind === "part");
  const doctorRead = read && s.doctor !== null && typeof s.doctor === "object" && !s.doctor.unreachable;
  const doctorGap = !doctorRead ? REFUSED_WORDS.unread : doctor === null ? REFUSED_WORDS.noDoctor : doctor.unreadable ? REFUSED_WORDS.doctorRefused : null;
  // The host's own queue is found through the hosts: where they were not read, a queue that is not listed is theirs to
  // explain, and "no queue is listed" is said only over a list that was read whole.
  const queuesRead = read && Array.isArray(s.queueCounts);
  const queueGap = !queuesRead ? REFUSED_WORDS.unread : kind === "hosts" || kind === "part" || kind === "last" ? hostGap : REFUSED_WORDS.noQueue;
  return { host, doctor, hostGap, floorGap, doctorGap, queueGap, beatUnread };
}

export function runWhy(view) {
  const r = recordOf(view);
  if (!refusedBeforeStart(r)) return html``;
  const token = recordReason(r), window = view.data?.runsWindow;
  // The day's window, read: a reason it does not count had no run in it, which is 0 and not a read that failed.
  const windowRead = window !== null && typeof window === "object";
  const n = windowRead && token ? window.byReason?.[token] ?? 0 : null;
  // A count over a window that ended inside the day, or that was folded without a side of the history, is a floor.
  const least = windowRead && windowFloor(window) ? "at least " : null;
  const { host, doctor, floorGap, doctorGap } = hostFacts(view, r.host);
  const floor = host?.backends?.floor;
  const properties = floor && typeof floor === "object" ? Object.entries(floor) : [];
  const said = token ? explainReason(token, { why: r.why }) : null;
  return titled("Why it was refused", html`${facts([["Rule", said?.known ? ui.withCode(said.sentence) : "No explanation is recorded for this rule yet."], ["Venue floor (PI_BACKEND_FLOOR)", properties.length ? properties.map(([name, want]) => html`<span>${PROPERTY_LABEL[name] ?? name}: ${want}; ${r.backend ?? UNATTRIBUTED_BACKEND} declares ${DECLARATION_TEXT[declarationOf(r.backend ?? UNATTRIBUTED_BACKEND, name)?.word] ?? "unknown"}. </span>`) : floorGap ?? "This host has not published a floor."], ["Same reason in the last 24 hours", Number.isFinite(n) ? html`${least}${n > 0 ? html`<a href="/runs?reason=${encodeURIComponent(token)}">${count(n)}</a>` : count(n)}${window.partial === true ? REFUSED_WORDS.partWindow : null}` : REFUSED_WORDS.unread], ["Newest doctor result", doctorGap === null ? html`${doctorCountsText(doctor)}, ${timeHtml(doctor.at, view.now)}` : doctorGap]])}${said?.known && docsHref(said.anchor) ? ui.outLink({ href: docsHref(said.anchor), label: "Read the rule in the reasons docs" }) : null}${view.role === "operator" ? hostOperation(view, { action: "host-doctor", host: r.host ?? null, label: `Run doctor on ${r.host ?? "its host"}`, icon: "rerun", argv: ["pi-dispatch", "doctor"], cls: "card__sub" }) : html`<p>Ask an operator to run the host's doctor checks.</p>`}`);
}

export function runHost(view) {
  const r = recordOf(view);
  if (!refusedBeforeStart(r)) return html``;
  const { host, doctor, hostGap, doctorGap, queueGap, beatUnread } = hostFacts(view, r.host);
  const age = beatUnread ? null : beatAgeOf(host), fail = doctorGap === null ? doctorProblems(doctor).find((p) => p.level === "fail") : null;
  const queues = Array.isArray(view.data?.snapshot?.queueCounts) ? view.data.snapshot.queueCounts : [];
  const queue = queues.find((q) => q.queue === host?.queue || q.queue === `pi-jobs@${r.host}`);
  return titled("The host", html`${facts([["Host", r.host], [VENUE_LABEL, r.backend ?? UNATTRIBUTED_BACKEND], ["Heartbeat", Number.isFinite(age) ? `${ageText(age)} ago` : hostGap ?? "not published"], ["Newest failing doctor check", fail ? fail.label : doctorGap ?? "none in its newest result"], ["Queue waiting", queue ? count(queue.counts?.waiting) : queueGap], ["Queue running", queue ? count(queue.counts?.active) : queueGap]])}<a href="/fleet">Open Fleet for this host's queues and doctor checks</a>`);
}

/** What a viewer's page of an ended run leaves out, every part of it, and what of money and files it does not (issue #1360). */
const ENDED_VIEWER_TEXT = "Operators only, for this attempt: its tokens and how its cost is made up, its dollar and time limits, its memory, its transcript and failed tool calls, phase names and pi's notes, its chat, the secrets it could read, its sandbox and workspace, its session and plan, its parent and child runs, its raw log, the task's title and every action. What each run of the task cost, this one too, stands under This work, and the files the run kept are shown to you too, where there are any.";

export function runViewer(view) {
  return view.role !== "operator" ? ui.banner({ status: "idle", sm: true, icon: "shield", title: "Signed in as a viewer", body: runEnded(view) ? ENDED_VIEWER_TEXT : "Transcripts, chat, phase names, the run's note, failure reasons and every action are shown to operators only. The files a run kept are shown to you too." }) : html``;
}

// ---- merge gate (issue #834) -----------------------------------------------------------------------------------------

/** What a decision's outcome says, by outcome. */
const MERGE_GATE_OUTCOME_WORDS = Object.freeze({
  "would-merge": "Would merge. Left for a person: shadow mode",
  merged: "Merged by the gate, with the merge identity",
  left: "Left for a person",
  waiting: "Waiting for the checks; the gate looks again",
});

/**
 * The merge gate's decision on this run's pull request (issue #834, `REQ-DELEGATED-MERGE`): the outcome, its reason
 * word, and each condition with what it found, at the head commit it read. Shown to viewers too: a decision holds reason
 * words, counts and a commit id, never a title, a path or a body. Nothing at all for a run its trigger granted nothing.
 */
export function runMergeGate(view) {
  const d = view.data?.mergeGate;
  if (d === null || d === undefined) return html``;
  if (d.unread) return titled("Merge gate", html`<p>Valkey could not be read, so the gate's decision is not known. Reload to try again.</p>`);
  const rows = mergeGateRows(d);
  const mark = (ok) => (ok === true ? "Held" : ok === false ? "Not held" : "Not reached");
  return titled(
    "Merge gate",
    html`<p><b>${MERGE_GATE_OUTCOME_WORDS[d.outcome] ?? d.outcome}</b>${d.reason ? html`: ${MERGE_GATE_REASON_WORDS[d.reason] ?? d.reason}` : null}.</p>
      ${factsOne([
        ["Head commit", typeof d.head === "string" ? html`<code>${d.head.slice(0, 12)}</code>` : "None"],
        ["Pull request", Number.isSafeInteger(d.pullRequest) ? `#${d.pullRequest}` : "None"],
        ["Checked", Number.isFinite(d.at) ? timeHtml(d.at) : null],
        // A merged run has no person's verdict to read back (issue #834): nothing is left to merge or close.
        ...(d.outcome === "merged" ? [] : [["A person's verdict", d.agreement?.person === "merged" ? "Merged" : d.agreement?.person === "closed" ? "Closed without merging" : d.agreement?.person === "open" ? "Still open" : d.agreement?.person === "moved" ? "Merged at a later head, so no verdict on this one" : "Not known yet"]]),
      ])}
      <h3>Its conditions</h3>
      ${factsOne([
        ...rows.map(([label, word, ok]) => [label, html`<b>${mark(ok)}</b>: ${word}`]),
        ["What the default branch requires", MERGE_GATE_FACT_WORDS.branch[d.facts?.branch] ?? "Not known"],
      ])}`,
  );
}

// ---- this work (issue #1309) -----------------------------------------------------------------------------------------

/**
 * This work (the WorkRun card's `p-wr-work`): the run's task across every run on it, from the item's work record. The
 * task's pull request and whether it is the job's own, its head's checks, its review and whether it merges cleanly, what
 * every run on the task cost, each run with its cause and how it ended, and when the task was last looked at. Every role
 * reads the same: the record the console reads holds no check name and no text (work-view.mjs `workShown`). A run on no
 * item (a cron run, a local run) and an item with no record draw nothing; a failed read says so.
 */
export function runWork(view) {
  const got = view.data?.work;
  if (got === null || got === undefined || got.none) return html``;
  if (got.unread) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_UNREAD}</p>` });
  if (got.newer) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_NEWER}</p>` });
  const r = got.record;
  // The run the page is about, as the work record names it: a recovery's own record (`<runId>.rN`) is listed under the run
  // it continues.
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  // Issue #1357: the task's own page, which says what it needs now and answers it.
  const task = typeof r.item === "string" ? hrefTo(view, "task", { item: r.item }) : null;
  return ui.card({ title: WORK_TITLE, sub: WORK_SUB, end: task === null ? null : html`<a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a>`, body: workBody(r, view, { runId, heading: WORK_RUNS_HEADING }) });
}

/**
 * What This work says of a task's record: its facts, every run on it, and when it was last looked at. The run page's card
 * and the task's own page (issue #1357) draw the same; `heading` stands over the runs where the caller gives one, `now`
 * is the page's clock, and `asked` says that a task with no pull request yet is one whose run asked first.
 */
export function workBody(r, view, { runId = null, heading = null, now = null, asked = false } = {}) {
  const when = (ms) => timeHtml(ms, now);
  const pull = workPull(r, view);
  const pr = pull?.pr ?? null;
  const label = pull?.label ?? null;
  const prHref = pull?.href ?? null;
  const checks = pr !== null && pr.state === "open" ? workChecksText(r.checks) : null;
  const merges = pr !== null && pr.state !== null ? workMergeText(r) : null;
  // A task pi-dispatch keeps itself has no pull request and no look (issue #1358): its change is on its own page.
  const own = localShort(r.item) !== null;
  const look = own ? null : workLookState(r);
  // Oldest first, as the card lists them: the first run, then what followed it.
  const runs = (Array.isArray(r.runs) ? [...r.runs] : []).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const rows = [
    // Its own page on its forge opens apart (`outLink`): the forge gets no handle on this window and no Referer.
    ["Pull request", own ? null : pr === null ? (asked ? "none yet: pi asked before it pushed" : "none yet") : html`${prHref ? ui.outLink({ href: prHref, label }) : label} ${pr.state === null ? WORK_LOOK_WORDS.never.replace(/\.$/, "").toLowerCase() : workPullRequestText(pr)}`],
    ["Checks", checks === null ? null : html`${checks.mark ? ui.mark(checks.mark) : null} ${checks.text}`],
    ["Review", pr === null || pr.state === null ? null : workReviewText(r)],
    ["Merges", merges],
    ["Spent on it", html`<span>${moneyHtml(r.spentMicros)}${workSpentTail(r)}</span>`],
  ].filter(([, value]) => value !== null);
  return html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${heading === null ? null : html`<h3 class="wf-h3">${heading}</h3>`}
      <ul class="wf-att">${runs.map((run) => html`<li><span class="code">${run.runId}</span><span>${workRunText(run, runId, runs)}</span><span class="muted">${moneyHtml(run.settledMicros)}${run.final === true && Number.isSafeInteger(run.endedAt) ? html` · ${when(run.endedAt)}` : null}</span></li>`)}</ul>
      ${own ? null : html`<p class="wf-sys__l">${look ?? html`Looked at ${when(r.lookedAt)}.`}</p>`}`;
}

// ---- the review (issue #1310) ------------------------------------------------------------------------------------------

/**
 * The review (the WorkRun card's `p-wr-review`): a second agent's verdict on the head this run pushed, once its checks had passed,
 * with when, its own run and what it cost against its cap, and what it found, a key and one line each, for an operator alone. A
 * rejection says where its findings went: back to the job as a follow-up with the cause review, or, the same keys twice, to a
 * person. An older job image's verdict names none; one that never came back is no rejection. Before a verdict, on an automation that
 * has a review, it says what it waits for. On an automation with none and no verdict, it is not drawn.
 */
export function runReview(view) {
  const got = view.data?.work;
  const r = got?.record;
  if (r === null || r === undefined || typeof r !== "object") return html``;
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  const t = view.data?.trigger ?? null;
  const set = reviewOfAutomation(t);
  const v = verdictOf(r, { runId });
  const operator = view.role === "operator";
  const when = (ms) => timeHtml(ms, view.now);
  const card = (body) => ui.card({ title: REVIEW_WORDS.title, sub: REVIEW_WORDS.sub, body });
  if (v === null) {
    if (set === null || r.pr === null || r.pr?.state !== "open" || r.pr?.ours !== true) return html``;
    const state = r.checks?.state ?? null;
    const said = state === "none" ? REVIEW_WORDS.noChecks : state === "passed" ? REVIEW_WORDS.next : REVIEW_WORDS.checksFirst;
    return card(html`<dl class="wf-props"><div><dt>Verdict</dt><dd>${ui.mark()} not yet</dd></div><div><dt>Set</dt><dd>the skill ${set.flow}${set.maxCostUsd ? `, $${set.maxCostUsd} at most` : ""}${set.grant ? ", its merge grant's" : ""}</dd></div></dl><p class="wf-sys__l">${said}</p>`);
  }
  const head = typeof v.head === "string" ? v.head.slice(0, 7) : null;
  const run = (Array.isArray(r.runs) ? r.runs : []).find((x) => x.runId === v.runId) ?? null;
  const cap = typeof set?.maxCostUsd === "string" ? `$${set.maxCostUsd}` : null;
  const checks = r.checks?.state === "passed" && Number.isSafeInteger(r.checks?.passed) ? `the ${count(r.checks.passed)} checks` : "its checks";
  // Each value one span, as the card's, so no part of it stands apart from the rest.
  const rows = [
    ["Verdict", html`${verdictMark(v)} <span>${verdictWord(v)}${head === null ? "" : `, at the head ${head}`}</span>`],
    ["When", Number.isSafeInteger(v.at) ? html`<span>${when(v.at)}, once ${checks} had passed</span>` : null],
    ["By", v.runId === null ? (set === null ? null : `the skill ${set.flow}`) : html`<span>${set === null ? "its review" : set.flow}, in ${runLink(v.runId)}</span>`],
    ["Cost", run === null ? null : html`<span>${moneyHtml(run.settledMicros)}${cap === null ? "" : ` of its ${cap}`}</span>`],
  ].filter(([, value]) => value !== null);
  const went = v.verdict === "reject" ? rejectionWent(r.followUps) : null;
  const n = Number.isSafeInteger(v.count) ? v.count : null;
  // What stands besides the facts, each as the card draws a state: its mark, a title and a line (`stt`).
  const states = [];
  const state = (mark, title, text, acts = null) => states.push(html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p>${acts}</div></article>`);
  if (v.verdict === null) state(ui.mark("fix"), REVIEW_WORDS.notReviewedTitle, `${capitalised(VERDICT_REASON_WORDS[v.reason] ?? "no verdict came back")}. ${REVIEW_WORDS.notReviewed}`);
  else if (n === null) state(ui.mark(), REVIEW_WORDS.olderTitle, `${capitalised(verdictWord(v))}, and it named no finding: the job image that ran it is from before them.${v.verdict === "reject" ? " Nothing says what to fix, so nothing is sent back and the pull request waits for a person." : ""}`);
  else if (n === 0 && v.verdict === "reject") state(ui.mark(), REVIEW_WORDS.noneTitle, REVIEW_WORDS.none);
  if (went?.word === "back") state(ui.mark("fix"), REVIEW_WORDS.backTitle, operator ? `Its ${findingsCount(n)} ${REVIEW_WORDS.backToPi}: round ${went.try} of ${went.of}.` : `Rejected, ${findingsCount(n)}, round ${went.try} of ${went.of}.`);
  else if (went?.word === "twice") {
    // Issue #1568: how the task ends is asked on its own page, once, with everything that is left.
    const acts = operator && canAct(view) && followUpAsksEnd(r.followUps) ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("task", { item: r.item })}#p-wt-ask`, kind: ["sm"], icon: "chev-r", label: END_WORDS.choose })}</div>` : null;
    state(ui.mark("fix"), operator ? REVIEW_WORDS.twiceTitle : REVIEW_WORDS.twiceTitleViewer, operator ? REVIEW_WORDS.twice : REVIEW_WORDS.twiceViewer, acts);
  }
  // Each a state of its own across the card, not the card's grid of other tasks' states.
  const lines = states.length === 0 ? null : states;
  // A viewer reads the word and how many, never a key or a line (the card's As a viewer).
  const found = n === null || n === 0 ? null : operator ? html`<h3 class="wf-h3">${REVIEW_WORDS.found} · ${count(n)}</h3>${foundBody(view.data?.workFindings, v, operator)}` : went?.word === "back" ? null : html`<p class="wf-say"><span>${verdictWord(v).charAt(0).toUpperCase()}${verdictWord(v).slice(1)}, ${findingsCount(n)}. ${REVIEW_WORDS.viewerFound}</span></p>`;
  // Under a grant the review is the grant's too, which its Merging tab draws.
  const merging = Number.isSafeInteger(t?.index) ? hrefOf("trigger-merging", { index: t.index }) : null;
  const foot = html`<p class="wf-sys__l">${operator ? REVIEW_WORDS.foot : REVIEW_WORDS.footViewer}${v.by === "grant" ? html` ${REVIEW_WORDS.grant} ${merging === null ? "merge grant" : html`<a class="link" href="${merging}">merge grant</a>`}.` : null}</p>`;
  return card(html`<dl class="wf-props">${rows.map(([k, value]) => html`<div><dt>${k}</dt><dd>${value}</dd></div>`)}</dl>${lines}${found}${foot}`);
}

/** Private answer-rule text is mounted only on operator run pages. */
/** The draft on the page of the run that wrote it; on the asking run's, the request itself draws it, with every way to answer. */
export const runAnswerDraft = (view) => (offeredAnswerDraft(view)?.meta.runId === view.query?.id && requestOfRun(view.data) !== null ? html`` : answererRun(view));

