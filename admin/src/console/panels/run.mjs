import { localShort } from "@edgehero/pi-dispatch/local-item";
import { answererRun, offeredAnswerDraft } from "./answerer.mjs";
import { sandboxBrowserLink, sandboxCopy, sandboxNativeLink, sandboxDriverLine } from "../sandbox-links.mjs";
import { questionStateForRun } from "@edgehero/pi-dispatch/question-record";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { recordAnswered } from "../needs-you.mjs";
import { returnedHtml, todoDayText, todoReportedHtml, todoStandsText } from "../todo-part.mjs";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { LOADED_WORDS, loadedFold, loadedRows, loadedVerdict, outcomeBanner, outcomeNote, runningVerdict } from "../../loaded-words.mjs";
import { fixButton, loadedFoot, loadedList, stateLine, wordsHtml } from "./loaded-parts.mjs";
/**
 * The run page's panels (the outcome banner, progress, inbox, chat and the record's panels), split out of
 * `../panels.mjs` (issue #737), which re-exports what this module exports. The rules every panel keeps (one pure,
 * deterministic renderer per region, every value through `html`, the role and run-text rule, the action controls and
 * the PATHS rule) are stated once, in `../panels.mjs`'s header.
 */
import { FORK_THINKING_LEVELS } from "../../run-fork.mjs";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { UNATTRIBUTED_BACKEND, servesOf, SERVES, declarationOf, BACKENDS } from "@edgehero/pi-dispatch/backends";
import { VENUE_MAY_NOT_STREAM, liveAbsentCause, progressAbsentText, sandboxShellRefusal, isProgressSnapshot, progressStaleFor, recordRecovery, openshellCountsText, openshellHostsText, recordOpenshell, recordPrivateEndpoints, privateEndpointsText, RUN_RECORD_UNREAD, runPlaces, runPlacesText, SERVES_TEXT, CUSTODY_TEXT, venueCustody, transcriptAbsentText, forgeBaseLinkOf, forgeLinkOf } from "../../read-model.mjs";
import { CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { RECOVERY_CAP, RECOVERY_TTL_MS, RECOVERY_MAX_WAIT_MS } from "@edgehero/pi-dispatch/recovery-queue";
import { recordedEarlier } from "@edgehero/pi-dispatch/run-history";
import { WORK_LOOK_WORDS, WORK_NEWER, WORK_RUNS_HEADING, WORK_SUB, WORK_TITLE, WORK_UNREAD, workChecksText, workLookState, workMergeText, workPullRequestText, workReviewText, workItemOfRun, workRunText, workSpentTail } from "../../work-view.mjs";
import { beatAgeOf, doctorHostsOf, doctorProblems, doctorCountsText } from "../../doctor-view.mjs";
import { PROPERTY_LABEL, DECLARATION_TEXT } from "../../read-model.mjs";
import { QUESTION_EXPIRY_DAYS } from "./parked.mjs";
import { hrefTo } from "./overview.mjs";
import { requestFull, requestOfRun } from "./request.mjs";
import { sessionSavedOf } from "../run-api.mjs";
import { NO_EXPLANATION, VENUE_LABEL, capitalised, docsHref, outcomeWord, recordReason } from "../../words.mjs";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { rerunRefusalOf } from "../../job-actions.mjs";
import { fromNewerRelease, NEWER_RECORD_SENTENCE } from "../../newer-release.mjs";
import { sessionKeyOfRecord } from "@edgehero/pi-dispatch/session-key";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { cronRunOf, isSchedulerJobId } from "@edgehero/pi-dispatch/bullmq-internals";
import { MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS, mergeGateRows } from "../../merge-gate-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { REVIEW_WORDS, findingsCount, foundBody, rejectionWent, reviewOfAutomation, verdictMark, verdictOf, verdictWord } from "../review-part.mjs";
import { VERDICT_REASON_WORDS } from "../../work-view.mjs";
import { STEER_MAX_MESSAGES, STEER_TOTAL_MAX_BYTES } from "@edgehero/pi-dispatch/steer-inbox";
import { lineUnread, cell, ageText, exactTimeHtml, clockHtml, timeHtml, msOf, moneyHtml, count, RUN_ID_RE, runLink, targetLink, canAct, actForm, area, table, staleText, outcomeText, bannerCut, HOSTS_UNREAD, hostsUnread, registryReadInPart, hostPartCase, rowLastSeen, SHELLS_SHOWN, shellsShort, hostOperation, upgradeLeverCtx } from "./common.mjs";
import { windowFloor } from "./runs.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { followUpAsksEnd } from "../../follow-up-words.mjs";
import { explainWait, leversHtml, partsHtml as waitPartsHtml, waitActionsOf, waitContextOf, waitLinksOf } from "../wait-words.mjs";
import { titled, facts, factsOne, recordOf, kindLabel, command, runningWithoutRecord, refusedBeforeStart, nestedText, NO_REASON_TEXT, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, REASON_FIXES, queuedText, stepDuration, callWords, recordSteps, possibleCalls, recordProgressBody, phaseBody, SANDBOX_KEPT_TEXT, COUNCIL_VOTES, councilHrefOf, councilLink } from "./run-parts.mjs";
import { recoveryRows, recordSummary, skillsUsedRow, failedCallsKept } from "./run-ended.mjs";
export { refusedBeforeStart, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, REASON_FIXES, queuedText } from "./run-parts.mjs";
export { roleChoiceText, capChargeMicros, notionalRows, floorCountText, settlementText, runCostPanel, runResources, runSession, roadmapUpdateText, childSearchText, runChain, skillsUsedRow, runSecrets, mainCredentialText, runModels, ARTIFACT_STATES, artifactHref, runArtifacts, runNoLimit } from "./run-ended.mjs";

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
  if (fromNewerRelease(r)) return newerOutcome(r);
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
  const reason = said?.known ? ui.withCode(said.sentence) : token ? html`${bannerCut(token)}, ${NO_EXPLANATION}.` : html`${NO_REASON_TEXT[w.word] ?? NO_REASON_TEXT.failed}${w.word === "failed" ? view.role === "operator" ? " The Fleet page's failed list may say more." : " Failure reasons are shown to operators only." : ""}`;
  const next = said?.known ? html`<p><strong>What to do:</strong> ${ui.withCode(token === "awaiting-input" && isTodo(view.data?.question?.question) ? TODO_RUN_NEXT : token === "awaiting-input" && answerRefusedHere(view) ? AWAITING_INPUT_ELSEWHERE : said.next)}</p>${docsHref(said.anchor) ? ui.outLink({ href: docsHref(said.anchor), label: "Read more in the reasons docs" }) : null}` : null;
  const href = forgeLinkOf(r, view.env);
  const recoveryId = view.data?.chat?.activeJobId ?? view.data?.chat?.queuedJobId;
  const recoveryActions = recovering ? html`${typeof recoveryId === "string" && RUN_ID_RE.test(recoveryId) ? ui.btn({ href: `/run?id=${encodeURIComponent(recoveryId)}`, label: "Open recovery run", kind: "primary", icon: "running" }) : null}${view.data?.siblings?.map((s) => ui.btn({ href: `/run?id=${encodeURIComponent(s.jobId)}`, label: "Open sibling replica", kind: "sm", icon: "runs" }))}` : null;
  const fixLink = r.outcome === "policy" && !["awaiting-input", "awaiting-approval"].includes(token) && /^[a-f0-9]{64}$/.test(r.touchScopeId ?? "") ? ui.btn({ href: `${hrefOf("config")}?becauseRun=${encodeURIComponent(r.jobId)}`, label: "Fix configuration", kind: "sm", icon: "config" }) : null;
  const here = typeof view.data?.selfHost === "string" && view.data.selfHost !== "" && r.host === view.data.selfHost;
  const reasonFix = token && here && canAct(view) && Object.hasOwn(REASON_FIXES, token) ? REASON_FIXES[token] : null;
  // Issue #1293: a run refused because its host's egress proxy was stopped gets Start the proxy on that host, the host's own
  // worker starting it after its checks (the host request `egress-start`); the catalog's "What to do" above stays word for word.
  const proxyStart = token === "egress-proxy-missing" && typeof r.host === "string" && r.host !== "" && canAct(view) ? hostOperation(view, { action: "egress-start", host: r.host, label: `Start the proxy on ${r.host}`, icon: "running", argv: ["pi-dispatch", "up"], cls: "card__sub" }) : null;
  // Issue #1240: what a council made is its votes. It opened no pull request, so none is said to wait for a merge.
  const votes = councilHrefOf(r) === null ? null : ui.btn({ href: councilHrefOf(r), label: COUNCIL_VOTES, kind: "primary", icon: "fleet" });
  const actions = view.role !== "operator" ? null : recovering ? recoveryActions : html`${proxyStart}${lacked ? lacked.fixes.map((fix) => fixButton(fix, { repositoryHref: forgeBaseLinkOf(r, view.env) })) : null}${reasonFix ? ui.btn({ href: reasonFix.href, label: reasonFix.label, kind: "sm", icon: reasonFix.icon }) : null}${refusedBeforeStart(r) ? ui.btn({ href: "/fleet", label: "Open Fleet", kind: "primary", icon: "fleet" }) : votes !== null ? votes : href ? ui.outLink({ href, label: "Open target on the forge", btn: "primary" }) : null}${r.purpose !== "council" && r.outcome === "completed" && ownTaskOf(r) === null && !["awaiting-input", "awaiting-approval"].includes(token) ? ui.btn({ href: "#p-workspace", label: "Try it in its workspace", kind: "sm", icon: "terminal" }) : null}${rerunLine(r, view)}${fixLink}`;
  return ui.banner({ block: true, status: recovering ? "running" : note !== null ? "attention" : w.status, title: `${word}${refusedBeforeStart(r) ? "" : duration}`, body: html`${startedNowHtml(r, view)}${lacked === null || token ? html`<p>${reason}</p>` : null}${lacked === null ? null : lacked.sentences.map((sentence) => html`<p>${sentence}</p>`)}${next}${(view.data?.children?.length ?? 0) > 0 || r.chainRefused > 0 ? html`<p>${queuedText(view.data)}${r.chainRefused > 0 ? `, and ${r.chainRefused} more requests were refused: a job may queue at most ${view.data?.chainMaxPerJob ?? CHAIN_MAX_PER_JOB_DEFAULT}` : ""}. ${view.data?.children?.map((child) => runLink(child.jobId))}</p>` : null}${refusedBeforeStart(r) ? html`<p>Nothing was spent.</p>` : href && r.purpose !== "council" ? html`<p>Merges are never automatic: a person merges the pull request on the forge.</p>` : null}`, actions });
}

/**
 * The banner for a record a NEWER pi-dispatch wrote (issue #761): its outcome and times, which keep their meaning in
 * every release, and the one sentence that says why the page shows nothing else. No reason, no next step and no action:
 * each reads a field past the stable core, which this record reaches the page without.
 */
function newerOutcome(r) {
  const w = outcomeWord(r.outcome, null);
  const started = msOf(r.startedAt), ended = msOf(r.endedAt);
  const where = r.host ? ` on ${r.host}` : "";
  const duration = Number.isFinite(started) && Number.isFinite(ended) ? `: finished in ${ageText(ended - started)}${where}` : where;
  return ui.banner({ block: true, status: w.status, title: `${capitalised(w.known ? w.word : bannerCut(r.outcome))}${duration}`, body: html`<p>${NEWER_RECORD_SENTENCE}.</p>` });
}

/** The "Run" card for a record a newer pi-dispatch wrote (issue #761): its stable core alone, each field by name. */
function newerSummary(r, source, now) {
  const started = msOf(r.startedAt), ended = msOf(r.endedAt);
  return titled("Run", facts([
    ["Job", html`<span class="mono">${cell(r.jobId)}</span>`],
    ["Outcome", outcomeText(r)],
    ["Attempt", cell(r.attempt)],
    [kindLabel(r.kind), cell(r.kind)],
    ["Project", cell(r.project)],
    ["Host", cell(r.host)],
    ["Started", clockHtml(started, now)],
    ["Ended", clockHtml(ended, now)],
    ["Took", Number.isFinite(started) && Number.isFinite(ended) ? ageText(ended - started) : "-"],
    ["Read from", source === "host" ? "the worker holding this run" : source === "mirror" ? "the fleet's run mirror" : "this host's run history"],
  ]));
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
    const body = recordProgressBody(record, view.data?.possibleCalls ?? null);
    // Both bounds: a key that started before this record's attempt did is an EARLIER attempt's (attempt 2 refused before
    // its container leaves attempt 1's ended key in place), and its phase names are not this record's. An unreadable
    // start pairs with nothing, as an unreadable end does.
    const recordStart = typeof record.startedAt === "string" ? Date.parse(record.startedAt) : Number.NaN;
    const same = live && live.ended && Number.isFinite(recordEnd) && Number.isFinite(recordStart) && live.startedAt >= recordStart && live.startedAt <= recordEnd;
    // Issue #1355: the record holds the declared steps itself, for every role, so the key adds them no second time: its
    // phases for a run that reported those, and for one that reported steps pi's notes, which the record never holds.
    const keyed = same && view.role === "operator";
    const stepped = live?.skillSteps?.reported === true;
    const steps = recordSteps(record, keyed && stepped ? live.stepNotes : null);
    const names = keyed && !stepped && live.phases.length > 0 ? html`<h3>Phases</h3>${phaseBody({ ...live, skillSteps: null }, true)}` : null;
    // Issue #712: a record that names its live skip says it; one on a venue that does not always stream adds that cause.
    if (body === null && names === null) {
      const cause = liveAbsentCause(record);
      const why = cause?.skipped ? `it had no live transcript to read it from: ${cause.skipped}` : cause?.venue ? `an older worker, run progress off on its host, ${VENUE_MAY_NOT_STREAM}` : "an older worker, or run progress off on its host";
      return titled(title, html`<p class="note">This run's record holds no progress (${why}).</p>${steps}${possibleCalls(view)}`);
    }
    return titled(title, html`${body ?? html`<p class="note">This run's record holds no progress.</p>`}${steps}${names}${possibleCalls(view)}`);
  }
  if (live) return ui.card({ title, end: !live.ended && progressStaleFor(live, view.now) === null ? ui.chip("live", { status: "running", icon: "running" }) : null, body: liveProgressBody(live, view) });
  if (g?.unreachable) return titled(title, html`<p class="warn">The run's progress could not be read (is Valkey reachable?).</p>`);
  if (g?.invalid) return titled(title, html`<p class="warn">The run's progress key is not one this console reads (a newer or older worker?).</p>`);
  // No record and no snapshot: a queued job, or no run at all, which the banner names. A running job keeps the sentence.
  if (!runningWithoutRecord(view)) return html``;
  return titled(title, html`<p class="note">${progressAbsentText(record)}</p>`);
}

// ---- run inbox (issue #646) ------------------------------------------------------------------------------------------

/** Why an active, steer-armed job's run takes no message: the open key cannot tell these apart, so all are named. */
export const INBOX_NOT_OPEN = "The run is not accepting messages: it has not started its loop yet, it has finished, or its venue cannot deliver (bind mounts, an exit key and an image with the steer capability).";

const MODE_WORD = Object.freeze({ steer: "steer", followUp: "follow-up" });
/** A message id as the inbox mints it (INT-STEER-INBOX-CONTRACT): only such an id gets a withdraw button. */
const MESSAGE_ID_RE = /^[0-9a-f]{32}$/;

/**
 * The run page's "Inbox" panel (issue #646, REQ-STEER-RUNNING-JOB): the messages sent into a steer-armed job, as
 * `readJobInbox` reads them, WITHOUT TEXT for every role (id, mode, source, state, time, size): the text is the
 * sender's words for one run, and a list is no place for them (the audit row keeps only their sha256 too). A job that
 * is not steer-armed, or not found, draws nothing at all (its empty section is hidden by the stylesheet's
 * `section[data-panel]:empty`), so every other run page reads as it did.
 *
 * The controls (`canAct`: an operator on a console that is not read-only): one form to steer and one to send a
 * follow-up, drawn only while the job is ACTIVE and its run takes messages (`open`), and a Withdraw button on each
 * message still `queued` (withdrawn for certain) or `written` (best effort; the preview says which). A viewer sees the
 * list and the run's status, never a control, which is the parked answer form's and the cancel button's rule. The page
 * is live, so a message's state moves from queued to written to delivered without a reload; a form being typed into is
 * not swapped (the script's `inUse`).
 */
export function runInbox(view) {
  const box = view.data?.inbox ?? null;
  if (box === null || typeof box !== "object" || box.invalid || box.found === false || (box.found === true && box.steer !== true)) return html``;
  const title = "Inbox";
  if (box.unreachable) return titled(title, html`<p class="warn">The run's inbox could not be read (is Valkey reachable?).</p>`);
  const jobId = view.query?.id;
  // Review F4: a job that is not active whose run goes on as a recovery job (`continuesAs`, same run, same inbox): the
  // forms stay, since the planner sends through the active job, and the panel names that job with a link.
  const next = typeof box.continuesAs === "string" && RUN_ID_RE.test(box.continuesAs) ? box.continuesAs : null;
  const running = box.state === "active" || next !== null;
  const takes = running && box.open === true;
  const status = takes
    ? "The run takes messages. A steer reaches the agent after its current tool calls, before its next model call; a follow-up once the agent would otherwise stop. Either one spends from the run's existing reservation."
    : running
      ? box.open === null
        ? "Whether the run takes messages could not be read."
        : INBOX_NOT_OPEN
      : `The job is ${cell(box.state)}, not running, so it takes no message; its inbox is kept for an hour after its run.`;
  const act = canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId);
  const withdraw = (e) => {
    if (!act) return null;
    if ((e.state !== "queued" && e.state !== "written") || typeof e.id !== "string" || !MESSAGE_ID_RE.test(e.id)) return null;
    return actForm("steer-withdraw", { hidden: [["jobId", jobId], ["id", e.id]], label: "Withdraw" });
  };
  const entries = Array.isArray(box.entries) ? box.entries : null;
  const list =
    entries === null
      ? html`<p class="warn">The messages could not be read this time; the next refresh tries again.</p>`
      : entries.length === 0
        ? html`<p class="note">No message has been sent to this run.</p>`
        : html`<ul class="rows">${entries.map((e) => ui.rowPill({
            icon: e.state === "delivered" ? "done" : "clock",
            items: [html`<span class="run-inbox"><strong>${cell(MODE_WORD[e.mode])}</strong> <span class="muted">${cell(e.source)}, ${e.bytes === 1 ? "1 byte" : `${count(e.bytes)} bytes`}</span><br><span class="run-at">${Number.isSafeInteger(e.at) ? timeHtml(e.at) : "-"}</span> <span class="code">${cell(e.id)}</span></span>`],
            end: ui.chip(e.state, { icon: e.state === "delivered" ? "done" : e.state === "withdrawn" ? "cancel" : "clock" }),
            action: withdraw(e),
          }))}</ul>`;
  // Issue #647: when the Chat panel draws the message forms (a live run an operator can steer), they are drawn THERE and
  // not here, so the page holds one steer form per mode, never two copies of the same action.
  const forms = act && takes && !chatDrawsSteer(view) ? steerForms(jobId) : null;
  const cont = next !== null ? html`<p class="note">This job is ${cell(box.state)}; its run continues as ${runLink(next)}, and a message sent here goes to that job.</p>` : null;
  return titled(title, html`${cont}<p class="note">${status}</p>${entries ? ui.meter({ value: entries.length, max: STEER_MAX_MESSAGES, label: "Messages" }) : null}${entries ? ui.meter({ value: entries.reduce((n, e) => n + (e.bytes ?? 0), 0), max: STEER_TOTAL_MAX_BYTES, label: "Bytes" }) : null}${entries?.some((e) => e.state === "late") ? html`<p>Late: the run ended before the message arrived, so the agent never saw it.</p>` : null}${list}${forms}<p class="note">A message's text is never listed: the run reads it, and the audit log keeps its sha256.</p>`);
}

// ---- run chat (issue #647) -------------------------------------------------------------------------------------------

/** What each run state is called in the Chat panel's status line (`RUN_STATES`, chat-mode.mjs). */
const CHAT_STATE_WORD = Object.freeze({ active: "running", queued: "queued", parked: "parked, waiting for an answer", answered: "answered by a later run", finished: "finished", unknown: "unknown" });
/** The parked word of a run that asked for a To do (issue #1470), which no answer settles. */
const CHAT_TODO_WORD = "parked, waiting for a person to do something";

/**
 * Issue #1292 (the owner's decision, 2026-12-07): the line that says an answer was the person's, given through the fleet
 * chat (`chat:answered:*`, which the console keeps when an answer card is confirmed), or null. An operator's page alone
 * reads it (`chatAnsweredRead`), as only an operator answers.
 */
export const CHAT_ANSWERED_WORDS = "through the fleet chat";
/**
 * Whether `given` (`chat:answered:*`) is this run's answer now: a parked run's, where the run that takes or took its answer
 * (`chat.answeringJobId`, else `chat.newer.jobId`) is the job the confirm queued; a question's, where its record is answered
 * at the generation the card answered, by that answer's decision id. Anything else (asked again since, answered in Needs you
 * or the forge after, a read that could not say) draws no line.
 */
export function chatAnsweredNow(given, { chat = null, question = null } = {}) {
  if (given === null || typeof given !== "object" || !Array.isArray(given.decisions)) return false;
  if (question !== null) return Boolean(question.answer) && ["answered", "claimed"].includes(question.state) && Number.isSafeInteger(given.generation) && question.generation === given.generation && typeof question.answer.decisionId === "string" && given.decisions.includes(question.answer.decisionId);
  const took = typeof chat?.answeringJobId === "string" ? chat.answeringJobId : typeof chat?.newer?.jobId === "string" ? chat.newer.jobId : null;
  return took !== null && given.decisions.includes(took);
}
function chatAnsweredLine(view, given, which) {
  // An operator's alone (issue #1292, the review): a live page's shared load reads it for its operator, and a viewer
  // drawn from that load reads no person's name.
  if (view?.role !== "operator") return null;
  if (given === null || typeof given !== "object" || typeof given.by !== "string" || !Number.isFinite(given.at)) return null;
  if (!chatAnsweredNow(given, which === "question" ? { question: view.data?.question?.question ?? null } : { chat: view.data?.chat ?? null })) return null;
  return html`<p class="note">Answered by <b>${given.by}</b> ${CHAT_ANSWERED_WORDS}, ${clockHtml(given.at)}: the fleet chat drafted it, and ${given.by} confirmed it on its card.</p>`;
}

/** The Chat panel's line for a run that cannot chat because another job holds it: a link to that job, or null. */
function chatHeldBy(chat) {
  if (typeof chat.answeringJobId === "string" && RUN_ID_RE.test(chat.answeringJobId)) return html`<p class="note">The run taking the answer is ${runLink(chat.answeringJobId)}.</p>`;
  if (typeof chat.queuedJobId === "string" && RUN_ID_RE.test(chat.queuedJobId)) return html`<p class="note">The queued recovery job is ${runLink(chat.queuedJobId)}.</p>`;
  return null;
}

/**
 * The run page's "Chat" panel (issue #647, REQ-TERMINAL-CHAT): the chat this run can have now (`data.chat`, from
 * `chatModeOf` through `run-api.mjs`'s `chatFactsOf`, the rule `/api/run` and `pi-dispatch chat` share), composed of what
 * the console already has, never a second copy of an action:
 *
 *   - live: the live transcript section below (issue #643, an operator's) and the steer and follow-up forms, which move
 *     here from the Inbox panel while this panel shows them (`chatDrawsSteer`);
 *   - reply: the whole request this run waits on with every way to answer it (`runRequestHtml`, issue #1239), the very part
 *     its task's own page draws;
 *   - fork: the exact `pi-dispatch chat <id>` command to fork the run's session on a host that holds the session store
 *     (shown to copy, never run, like the sandbox command), or why its session cannot be found from the record.
 *
 * A VIEWER SEES STATUS ONLY (REQ-CONSOLE-SECURITY clause l): the state, the mode and a refusal's sentence, never a form
 * or a command; a read-only console draws no form for anyone. Nothing here is free text: the state words are this
 * module's, `says` is one of `chatModeOf`'s fixed sentences, and the id is charset-checked. A page whose fleet has no
 * job-state reader draws nothing (the empty section is hidden), so an older reader's page reads as it did.
 */
export function runChat(view) {
  const chat = view.data?.chat ?? null;
  if (chat === null || typeof chat !== "object") return html``;
  // Issue #710: nothing to chat with in a run refused before it started; and a job with no record that is itself queued,
  // or that nothing knows, is the outcome banner's to say, once. Every other state keeps its sentence.
  const record = view.data?.run?.record ?? null;
  if (refusedBeforeStart(record)) return html``;

  const title = "Chat";
  if (record?.purpose === "answer-draft") return titled(title, html`<p>This draft helper takes no replies. Review and send the answer from the parked source run ${runLink(record.answerDraft?.sourceRunId)}.</p>`);
  if (chat.unreachable) return titled(title, html`<p class="warn">The queue could not be read (is Valkey reachable?), so whether this run can chat is unknown. The next refresh tries again.</p>`);
  const jobId = typeof view.query?.id === "string" && RUN_ID_RE.test(view.query.id) ? view.query.id : null;
  const answering = chat.state === "answered" && typeof chat.answeringJobId === "string";
  const status = html`<p>This run is ${answering ? "being answered" : chat.state === "parked" && record?.question?.cue === QUESTION_TODO_CUE ? CHAT_TODO_WORD : Object.hasOwn(CHAT_STATE_WORD, chat.state) ? CHAT_STATE_WORD[chat.state] : "unknown"}.</p>${chatAnsweredLine(view, view.data?.chatAnswered?.run, "run")}`;
  if (!record && view.data?.run?.missing !== true && chat.state === "unknown") return titled(title, html`<p>The run's chat state is unknown while its record could not be read.</p>`);
  // Issue #1239: what it waits for is on its page for every role, a viewer's without a word of it.
  // Issue #1470: a To do of either mode is drawn whole where its question is (`runQuestion`), which says it where its record
  // could not be read too, and no chat answers it.
  if (chat.mode === "reply" && record?.question?.cue === QUESTION_TODO_CUE) return html``;
  if (view.role !== "operator" && chat.mode === "reply" && requestOfRun(view.data) !== null) return runRequestHtml(view, requestOfRun(view.data));
  if (view.role !== "operator") return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  if (chat.mode !== "live" && chat.mode !== "reply" && chat.mode !== "fork") return titled(title, html`${status}<p class="note">${typeof chat.says === "string" ? chat.says : "This run has no chat."}</p>${chatHeldBy(chat)}`);
  if (jobId === null) return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  const terminal = (id) => command(id, record?.host);
  const readOnly = view.readOnly ? html`<p class="note">This console is read-only, so it sends nothing.</p>` : null;
  if (chat.mode === "live") {
    const active = typeof chat.activeJobId === "string" && RUN_ID_RE.test(chat.activeJobId) ? chat.activeJobId : jobId;
    const via = active !== jobId ? html`<p class="note">The run goes on as ${runLink(active)}; its transcript is on that job's page, and a message sent here reaches it.</p>` : html`<p class="note">Its live transcript is <a href="#transcript">below</a>.</p>`;
    const box = view.data?.inbox ?? null;
    // An inbox that could not be read says so: "not steer-armed" about a run whose inbox was never read would be a guess.
    const boxRead = box !== null && typeof box === "object" && !box.unreachable && !box.invalid;
    const armed = boxRead && box.found === true && box.steer === true;
    const send = chatDrawsSteer(view)
      ? steerForms(jobId)
      : canAct(view)
        ? !boxRead
          ? html`<p class="warn">The run's inbox could not be read (is Valkey reachable?), so whether it takes a message is unknown. The next refresh tries again.</p>`
          : html`<p class="note">${!armed ? "This run is not steer-armed (its trigger sets no run.steer), so it takes no message; watch it instead." : "The run takes no message right now; the Inbox panel says why."}</p>`
        : null;
    return titled(title, html`${status}${via}${send}${readOnly}`);
  }
  if (chat.mode === "reply") {
    const request = requestOfRun(view.data);
    return request === null ? titled(title, html`${status}<p class="note">What it waits for could not be read here. Reload the page, or answer on its issue.</p>`) : runRequestHtml(view, request);
  }
  // fork: whether the record names a session the host-local fork can find, said before the command is offered.
  const kept = sessionSavedOf(record);
  const why = !kept ? record?.session?.reason ? `${nestedText("session.reason", record.session.reason)} There is no saved transcript to fork.` : "This run's trigger keeps no session (no run.resume), so there is no transcript to fork." : sessionKeyOfRecord(record) === null ? "This run's session cannot be found from its record (a pull or merge request's session is keyed by its head branch, which the record does not carry), so a fork would refuse." : null;
  if (why !== null) return titled(title, html`${status}<p class="note">${why}</p>`);
  return titled(title, html`${status}<p class="note">Continue it in your own pi, as a fork of its session, on a host that holds the session store (PI_SESSIONS_DIR): its command is below. The session's transcript is not redacted and goes to your pi's provider; the run's own transcript is never written.</p>${chat.newer?.jobId ? html`<p class="warn">The session holds a later run's turns too: ${runLink(chat.newer.jobId)} continued it on ${record.target} after this run.</p>` : null}${terminal(jobId)}`);
}

/**
 * The request a run waits on, whole on its own page (issue #1239), as its task's page draws it and in the same order; its
 * task is a press away, and so is each thing only that page holds (a draft opened in the answer). Where its words were not
 * kept, the last assistant entry of its transcript stands in (`data-run-question`, `script.mjs`).
 */
function runRequestHtml(view, p) {
  const item = workItemOfRun(p);
  const task = item === null ? null : hrefTo(view, "task", { item });
  const run = (view.data?.work?.record?.runs ?? []).find((r) => r.runId === p.jobId) ?? null;
  const record = view.data?.run?.record ?? {};
  const asked = [typeof record.flow === "string" ? `flow ${record.flow}` : null, typeof record.host === "string" && record.host !== "" ? `on ${record.host}` : null].filter((x) => x !== null).join(" ");
  const id = p.approval?.requestId ?? p.question?.id ?? null;
  // Its words and choices are the request's read, and where that has none the ones this page reads of the question or the
  // approval itself: an operator's either way.
  const read = view.data?.requestTexts ?? null;
  const own = read?.texts?.[id] ?? (typeof p.question?.text === "string" ? { text: p.question.text, ...(p.question.todoWords ? { todo: p.question.todoWords } : {}) } : Array.isArray(view.data?.approvalChoices?.choices?.[id]) ? { request: { choices: view.data.approvalChoices.choices[id] } } : null);
  const labels = view.data?.questionChoices ?? (Array.isArray(p.question?.choices) ? { choices: { [id]: p.question.choices } } : null);
  const data = { ...view.data, parkedChecks: { [p.jobId]: (isTodo(p.question) ? view.data?.todoCheck : view.data?.chatAnswer) ?? null }, requestTexts: id === null || own === null ? read : { ...read, texts: { ...read?.texts, [id]: own } }, questionChoices: labels };
  const worded = view.role !== "operator" || typeof own?.[p.approval ? "summary" : "text"] === "string";
  const where = worded ? null : view.data?.transcript?.exists === true ? html`<div data-run-question></div><p class="ny__s">Its words are the last assistant entry of the transcript <a href="#transcript">below</a>.</p>` : html`<p class="ny__s">Read the question on the forge: ${targetLink(record, view.env)}. ${view.data?.transcript?.unreachable ? TRANSCRIPT_UNREAD_TEXT : "The live transcript is no longer kept."}</p>`;
  // The other jobs in line on its item, as its task's page names them: an operator's load reads them while the run asks.
  const line = view.data?.waiting ?? null;
  const behind = item === null || view.role !== "operator" || view.data?.waiting === undefined ? undefined : lineUnread(line) ? null : line.rows.filter((row) => row?.item === item && typeof row.jobId === "string").map((row) => row.jobId);
  const body = requestFull(p, { ...view, data }, { id: "run-answer", stays: true, at: (over) => (item === null ? `/run?${new URLSearchParams({ id: p.jobId })}` : hrefTo(view, "task", { item, ...over })), facts: { refHref: task, who: asked === "" ? null : `, ${asked}`, spentMicros: run?.settledMicros ?? null, ...(behind === undefined ? {} : { behind }) } });
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${recordAnswered(p) ? (isTodo(p.question) ? "Its report" : "Its answer") : todoHeld(p.question, view.now) === null ? "Needs you" : "In line"}</h2>${p.question?.cueWords ? html`<span class="wf-card__sub">${p.question.cueWords}: ${isTodo(p.question) ? (recordAnswered(p) ? "reported; its run is in line" : todoOpenWords(p.question, view.now)) : recordAnswered(p) ? "answered; its run is in line" : QUESTION_STATE_WORDS.open}</span>` : null}${task === null ? null : html`<span class="wf-card__end"><a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a></span>`}</div>${where}${body}</div>`;
}

/** What a question's record says it is now (issue #917), in fixed words: never model text, never a run's outcome. */
export const QUESTION_STATE_WORDS = Object.freeze({
  open: "open, waiting for an answer",
  "asked-again": "asked again by a later run since; the question is open under that newer ask",
  answered: "answered; the new run of its flow is queued",
  claimed: "answered, and its flow continued with the answer",
  lost: "answered, but the run that took the answer is gone",
  superseded: "superseded by a newer question on the same item",
  withdrawn: "withdrawn",
  closed: "closed",
  expired: `expired, unanswered after ${QUESTION_EXPIRY_DAYS} days`,
  unclaimed: `ended: answered, but no new run of its flow took the answer within ${QUESTION_EXPIRY_DAYS} days`,
  unreachable: "not known: the question store could not be read",
  unknown: `not known: its record is gone (a question's record is kept a day past a job's ${FORGE_JOB_RETENTION_DAYS} days once it ends)`,
  newer: "not known here: a newer release wrote its record",
});

/** The same of a To do (issue #1470), by what a person reported (`done` or `cannot`), where its words differ. */
const TODO_STATE_WORDS = Object.freeze({
  open: () => "open, for a person to do and report",
  answered: (outcome) => `reported ${outcome === "cannot" ? "as something that cannot be done" : "done"}; the new run of its flow is queued`,
  claimed: (outcome) => `reported ${outcome === "cannot" ? "as something that cannot be done" : "done"}, and its flow continued with the report`,
  expired: () => `expired: nobody reported it within ${QUESTION_EXPIRY_DAYS} days`,
});

/** An open one's words: while a person holds it, the day it waits for, since nobody is asked to do it before that. */
const todoOpenWords = (question, now) => { const hold = todoHeld(question, now); return hold === null ? TODO_STATE_WORDS.open() : `waits until ${todoDayText(hold.until)}`; };

/** Beside Withdraw on an answered question: what stops its queued run, and that nobody is asked again after either act. */
export const QUESTION_ANSWERED_STOP = "To stop the new run this answer queued, withdraw the question, or cancel that run: either ends the question, and nobody is asked again.";

/** Beside Withdraw on an answered question whose new run never went on (issue #1357). */
export const QUESTION_LOST_STOP = "The run that took the answer is on no queue and left no record, so pi does not go on. Withdraw the question, and its flow can ask it again.";

/** The two of a To do (issue #1470), which was reported. */
export const TODO_REPORTED_STOP = "To stop the new run this report queued, withdraw the To do, or cancel that run: either ends it, and nobody is asked again.";
export const TODO_LOST_STOP = "The run that took the report is on no queue and left no record, so pi does not go on. Withdraw the To do, and its flow can ask for it again.";

/** Who ended a question, by its record's `closed.cause` (issue #917). */
const QUESTION_CAUSE_WORDS = Object.freeze({ flow: "by the flow, on a later run", operator: "by an operator", cancel: "by an operator, who cancelled the run that carried its answer", policy: "because the trigger that asked changed", merged: "because its item was merged", closed: "because its item was closed", gone: "because its item is gone", cap: "", expiry: "", unclaimed: "" });

/** The same where an agent cancelled that run (`closed.agent`). */
const QUESTION_AGENT_CANCEL = "by an agent, which cancelled the run that carried its answer";

/** This run's part in its question (the record's `question.role`). */
const QUESTION_ROLE_WORDS = Object.freeze({ ask: "This run asked it.", answer: "This run took the answer; it started no container and spent nothing.", continue: "This run continued the flow with the answer." });

/**
 * The run page's Question card (issue #917): the outcome above stays this run's own (an asking run is a green
 * completed), and this says what its question's RECORD says now: the cue's fixed words, its state (open; answered and
 * continued as a run; superseded; withdrawn and by whom; closed because merged; expired), how often it was asked, its
 * item, and for an operator the private copy of the question the skill handed over, escaped. Nothing for a run that
 * touched no question.
 */
export function runQuestion(view) {
  const record = view.data?.run?.record ?? null;
  const request = requestOfRun(view.data);
  // A question asked without a conversation is answered on its record: its request stands here whole while it is open, where
  // a saved conversation's stands in the Chat's place.
  if (request?.question?.mode === "fresh" || isTodo(request?.question)) return runRequestHtml(view, request);
  if (request !== null && view.data?.chat?.mode === "reply" && request.question) return html``;
  const asked = record?.question;
  const got = view.data?.question ?? null;
  const q = got?.question ?? null;
  if (!asked || typeof asked !== "object" || !/^[a-f0-9]{64}$/.test(asked.id ?? "")) {
    // An agent's copy of a record names no question, and its copy of a To do says where that stands and no more (`agentTodo`).
    const stood = isTodo(q) ? (q.state === "open" ? todoOpenWords(q, view.now) : Object.hasOwn(TODO_STATE_WORDS, q.state) ? TODO_STATE_WORDS[q.state](q.answer?.outcome) : QUESTION_STATE_WORDS[q.state]) : undefined;
    return stood === undefined ? html`` : titled("Question", html`<p><b>${q.cueWords}</b>: ${stood}.</p>${[todoStandsText(q, view.now), returnedHtml(q, view.now)].filter((s) => s !== null).map((s) => html`<p class="card__sub">${s}</p>`)}`);
  }
  // The state THIS run reads (`questionStateForRun`): asked again by a later run, its ask is no longer the one waiting.
  const read = got?.unreachable ? "unreachable" : got?.newer ? "newer" : q === null ? "unknown" : questionStateForRun(q, asked);
  const state = read === "expired" && q?.closed?.cause === "unclaimed" ? "unclaimed" : read === "claimed" && q?.lost === true ? "lost" : read;
  // Issue #1470: a To do is reported, so its states say that and what came of it, a closed word.
  const todo = isTodo(q);
  const words = todo && state === "open" ? todoOpenWords(q, view.now) : todo && Object.hasOwn(TODO_STATE_WORDS, state) ? TODO_STATE_WORDS[state](q.answer?.outcome) : Object.hasOwn(QUESTION_STATE_WORDS, state) ? QUESTION_STATE_WORDS[state] : "not known";
  const cue = q?.cueWords ?? null;
  const cause = q?.closed?.agent === true ? QUESTION_AGENT_CANCEL : q?.closed?.cause && Object.hasOwn(QUESTION_CAUSE_WORDS, q.closed.cause) ? QUESTION_CAUSE_WORDS[q.closed.cause] : "";
  const next = typeof q?.answer?.continuation === "string" && RUN_ID_RE.test(q.answer.continuation) ? q.answer.continuation : null;
  const stateLine = html`<p><b>${cue ?? "A question"}</b>: ${words}${cause ? html` ${cause}` : null}${state === "claimed" && next !== null ? html`, as ${runLink(next)}` : null}.</p>`;
  const asks = Number.isSafeInteger(q?.askCount) ? html`<p class="card__sub">Asked ${q.askCount === 1 ? "once" : `${count(q.askCount)} times`}${todo ? ": its report starts a new run of the flow that asked" : q.mode === "fresh" ? ", without a saved conversation: an answer starts a new run of its flow" : ", in a saved conversation the reply resumes"}.</p>` : null;
  const role = Object.hasOwn(QUESTION_ROLE_WORDS, asked.role) ? html`<p class="card__sub">${QUESTION_ROLE_WORDS[asked.role]}</p>` : null;
  const item = typeof q?.target === "string" ? targetLink({ kind: q.kind, target: q.target }, view.env) : null;
  const where = item ? html`<p class="card__sub">On ${item}.</p>` : null;
  const text = view.role === "operator" && typeof q?.text === "string" && q.text !== "" ? html`<p class="card__sub">${todo ? "What pi asked for, as it was handed over" : "The question as the skill handed it over"} (an operator's view only):</p><blockquote class="qcard__body"><p>${q.text}</p></blockquote>` : null;
  // Issue #1165: a choice question's choices, each key with its label (model text, escaped), and the one taken: an
  // operator's view only, as the question's copy is. A viewer reads the cue's words above and nothing of the choices.
  const choices = view.role === "operator" && Array.isArray(q?.choices) && q.choices.length > 0 ? html`<p class="card__sub">The choices it offered (an operator's view only):</p><ul class="plain">${q.choices.map((c) => html`<li><span class="mono">${c.key}</span> ${c.label}${q.answer?.choice === c.key ? html`, <b>chosen</b>` : null}</li>`)}</ul>` : null;
  // Issue #1470: what was asked and what a person reported of it, an operator's: the reference and the note are in no other place.
  const told = view.role === "operator" && todo && q?.todoWords ? todoReportedHtml(q.todoWords, view.now) : null;
  // Answered and not yet claimed: Withdraw stops the new run its answer queued, as a cancel of that run does (issue #1436).
  // One whose new run's job is gone (issue #1357) is withdrawn too: nothing else ends it.
  const stop = (state === "answered" || state === "lost") && canAct(view) && typeof q?.id === "string" && Number.isSafeInteger(q?.generation) ? html`<p class="card__sub">${state === "lost" ? (todo ? TODO_LOST_STOP : QUESTION_LOST_STOP) : todo ? TODO_REPORTED_STOP : QUESTION_ANSWERED_STOP}</p>${ui.questionWithdrawForm({ questionId: q.id, generation: q.generation, ...(todo ? { label: "Withdraw the To do" } : {}) })}` : null;
  const returned = state === "open" ? returnedHtml(q, view.now) : null;
  return titled("Question", html`${stateLine}${chatAnsweredLine(view, view.data?.chatAnswered?.question, "question")}${returned === null ? null : html`<p class="card__sub">${returned}</p>`}${asks}${role}${where}${text}${choices}${told}${stop}`);
}

/**
 * The two message forms of a steer-armed run that takes messages (issue #646): a steer and a follow-up, both the `steer`
 * action with a `mode`. Drawn by the Inbox panel, or by the Chat panel when it shows a live run (issue #647), never by
 * both (`chatDrawsSteer`).
 */
function steerForms(jobId) {
  const text = (label) => area("text", label, { rows: 3, required: true, max: 8192 });
  return html`<h3>Send a message</h3>${actForm("steer", { hidden: [["jobId", jobId], ["mode", "steer"]], fields: text("Steer: read after the agent's current tool calls"), label: "Preview the steer" })}${actForm("steer", { hidden: [["jobId", jobId], ["mode", "followUp"]], fields: text("Follow-up: read once the agent would otherwise stop"), label: "Preview the follow-up" })}`;
}

/**
 * Whether the run's inbox takes a message now and this view may send one: the Inbox panel's own rule (an operator on a
 * writable console, a steer-armed job that is active or continues as an active recovery, and an open inbox).
 */
function inboxTakes(view) {
  const box = view.data?.inbox ?? null;
  if (box === null || typeof box !== "object" || box.found !== true || box.steer !== true || box.unreachable) return false;
  const next = typeof box.continuesAs === "string" && RUN_ID_RE.test(box.continuesAs) ? box.continuesAs : null;
  return (box.state === "active" || next !== null) && box.open === true;
}

/** Whether the Chat panel draws the message forms (so the Inbox panel does not): a live run an operator can steer now. */
function chatDrawsSteer(view) {
  const jobId = view.query?.id;
  return view.data?.chat?.mode === "live" && canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId) && inboxTakes(view);
}

/**
 * The verdicts (`sandboxRetentionOf`'s `why`) that hide the sandbox command: the ones true whatever the shell that runs
 * it blesses. A venue-policy verdict (`unblessed`, `policy-unreadable`, and any word added later) never hides it
 * (review round 1): the console never sees the PI_BACKENDS that shell opens under (`OQ-038`), so it would hide the
 * command of every podman run, and the opener's own venue check (`sandboxVenueRefusal`) is the one that can tell. The
 * fleet reader asks with the policy unknown, so those words should not reach here; this list is the backstop.
 */
const SANDBOX_CERTAIN = new Set(["retention-off", "swept", "id-mismatch", "manifest-newer", "no-image", "workspace-gone", "venue", "no-venue", "no-launcher"]);

/** Codes the fork reader returns, in words a person can act on. Anything else it says is already a sentence. */
const FORK_REFUSAL_WORDS = Object.freeze({
  "fork-source-store-unset": "this host keeps no saved sessions (PI_SESSIONS_DIR is not set)",
  "fork-source-unavailable": "no saved session is available for this run",
});
const forkRefusalWords = (refusal) => FORK_REFUSAL_WORDS[refusal] ?? refusal;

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

/** The task pi-dispatch keeps itself that a run was for (issue #1358), or null: its words and what it changed are on that task's page, and so is its next run. */
const ownTaskOf = (r) => (r?.kind === "local" && localShort(r.target) !== null ? r.target : null);
const ownTaskLink = (view, item, kind = ["sm", "primary"]) => ui.btn({ href: hrefTo(view, "task", { item }) ?? `/tasks/${encodeURIComponent(item)}`, label: "Open its task", kind, icon: "chev-r" });

export function runWorkspaceState(view) {
  const r = recordOf(view), data = view.data ?? {};
  const id = r?.jobId ?? view.query?.id;
  const active = data.chat?.jobState === "active" || data.chat?.state === "active" || runningWithoutRecord(view) || r?.reason === "recovery-enqueued" && Boolean(data.chat?.activeJobId || data.chat?.queuedJobId);
  if (active) return { kind: "running", id, title: "Opens when it ends.", text: "To change it now, steer it. The running job's container is never a browser terminal." };
  if (!r) return { kind: "unknown", id, title: "Workspace unknown.", text: "This run's record is unavailable; no workspace or shell is inferred." };
  // Issue #1240: a council reads and votes. It changes no file, so nothing of it is there to open or to try.
  if (r.purpose === "council") return { kind: "nothing", id, title: "Nothing to open.", text: "A council reads a request and votes on it. It changes no file." };
  if (refusedBeforeStart(r) || r.reason === "container-never-started") return { kind: "nothing", id, title: "Nothing to open.", text: r.reason === "container-never-started" ? "Its container never started." : "The run was refused before it started." };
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
  const points = view.data?.forkPoints;
  const canFork = points?.ok && points.entries?.some((entry) => entry.positions?.length);
  const found = r && !view.readOnly && !["nothing", "running"].includes(state.kind) ? html`<p class="ws-found"><b>Found something?</b><a class="link" href="${hrefOf("automation")}">Add it to a trigger’s instructions</a>${canFork ? html`<a class="link" href="#run-fork">Fork it with a message</a>` : html`<span>Fork unavailable: ${(r.forkSource?.saved === false ? forkRefusalWords(forkArchiveFact(r.forkSource).reason) : forkRefusalWords(points?.refusal)) ?? "no exact retained point is available"}.</span>`}</p>` : null;
  // A gone workspace has no "kept until", and "not verified" would contradict the row beneath it.
  const sub = !state.host ? null : state.kind === "prepare" ? html`on ${state.host}` : state.until && Number.isFinite(state.until) ? html`kept on ${state.host} until ${exactTimeHtml(state.until)}` : html`on ${state.host}, retention not verified`;
  return ui.card({ title: "Workspace", sub, body: html`<div class="ws-row"><p class="ws-row__t"><span class="dot ${state.kind === "open" ? "tone-running" : "tone-idle"}"></span><span>${line}</span></p><div class="ws-row__a">${actions}</div></div>${below}${shellsNote(view.data)}${more}${found}` });
}

/**
 * The re-run line: the form, or, where the planner would refuse on the record and the job's retained data alone, its
 * sentence instead. The refusal is `rerunRefusalOf`'s, the function `planRerun` asks first, so the page cannot offer
 * what the planner refuses on those, nor hide what it would plan: from the fleet's check (`data.rerunCheck`, which read
 * the retained data, cached 15 s), else from the record alone. The click still runs the whole planner (the triggers
 * file, git, a replica). Drawn only where actions can be taken (`canAct`).
 */
function rerunLine(r, view, { dated = false } = {}) {
  // A council looks at a request once (issue #1240), so nothing is offered, the greyed button and its sentence included.
  if (!canAct(view) || r.purpose === "council") return null;
  if (ownTaskOf(r) !== null) return dated ? html`${ownTaskLink(view, ownTaskOf(r))}<p class="card__sub">It is run again there, with what you say to pi, from the folder or from what it changed.</p>` : ownTaskLink(view, ownTaskOf(r));
  const check = view.data?.rerunCheck ?? null;
  const refusal = typeof check?.refusal === "string" ? check.refusal : check?.ok === true ? null : rerunRefusalOf(r, view.now);
  if (refusal !== null) return html`${ui.btn({ label: "Preview a re-run", kind: ["sm", "paid"], disabled: true })}<p class="card__sub">Not offered for a re-run: ${refusal}.</p>`;
  // Issue #1126: "Run after" on a forge or cron run's re-run, which reads the item or the trigger again at its date. Left
  // empty, it re-runs now.
  // Drawn in the Actions card only (`dated`), so the page holds one such field and one id.
  // A forge run reads its item again at the date; a cron run (`repeat:` from the scheduler, `manual:` by hand, as
  // planRerun tells them) reads its trigger.
  const cron = cronRunOf(r.jobId) !== null;
  const after = dated && (isForgeKind(r.kind) || cron) ? ui.field({ label: "Run after (optional)", id: "rerun-after", hint: `Holds the re-run until then (a bare date is 00:00 UTC), and reads ${cron ? "the trigger" : "the item"} again at that moment. Empty re-runs now.`, control: ui.input({ id: "rerun-after", name: "after", placeholder: "2026-12-01 or 2026-12-01T08:00Z", autocomplete: "off", spellcheck: false, describedBy: "rerun-after-hint" }) }) : null;
  return ui.actForm({ action: "rerun", hidden: [["jobId", r.jobId]], label: "Preview a re-run", kind: ["sm", "paid"], icon: "rerun", fields: after });
}

/** The elapsed run time, with fixed-width components so updates do not move the card. */
export function timecode(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

/** The title's changing line also carries its status and the active run's destructive preview. */
export function runHeadline(view) {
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
    if (fromNewerRelease(recordOf(view))) return newerSummary(recordOf(view), view.data?.run?.source, view.now);
    if (refusedBeforeStart(recordOf(view))) return titled("Run", facts([["Job", recordOf(view).jobId], ["Target", targetLink(recordOf(view), view.env)], ["Project", recordOf(view).project], ["Council", councilLink(recordOf(view))], ["Host", recordOf(view).host], [VENUE_LABEL, recordOf(view).backend]]));
    return recordSummary(view);
  }
  const a = view.data?.activeRun;
  if (!a) return html``;
  return titled("Run", facts([["Target", targetLink(a, view.env)], ["Project", a.project], ["Flow", a.flow], ["Host", a.host], [VENUE_LABEL, a.backend], ["Provider and model", [a.provider, a.model].filter(Boolean).join(" / ")], ["Queue", a.queue], ["Queued", clockHtml(msOf(a.queuedAt), view.now)], ["Started", clockHtml(msOf(a.startedAt), view.now)]]));
}

/**
 * The Loaded card (issue #800, the RunLoaded and LoadedStates cards): what the job had when it started, from its record, one
 * line per kind with the details folded. Its top line says whether everything the trigger asks for loaded, or names what
 * did not, with a way to where each thing is fixed. Both roles read the same words, names, versions, counts and states and
 * never content; a viewer has no button. A running job's line says when the card arrives: the record is written from the
 * exit line, and a live card would need the worker to trust a second line during the run. An agent's page draws no card: its copy
 * of the record has no `loaded`, by rule (`agentReadProjection`), and a card over that copy would say "an older release wrote this".
 */
export function runLoaded(view) {
  if (view.role === "agent") return html``;
  const r = recordOf(view);
  if (!r && !runningWithoutRecord(view)) return html``;
  const v = r ? loadedVerdict(r, view.data?.hostLoads ?? null, { jobState: view.data?.chat?.jobState ?? null }) : runningVerdict(view.data?.activeRun?.triggerIndex);
  const operator = view.role === "operator";
  const repositoryHref = r ? forgeBaseLinkOf(r, view.env) : null;
  const fix = (entry) => (operator ? entry.fixes.map((one) => fixButton(one, { repositoryHref })) : null);
  // A problem and a chosen line draw their icon and tone; the quiet ones (no record, nothing loaded) are one muted line, as on the card.
  const line = (entry, lead = null) => html`${lead === null ? null : html`${lead} `}${entry.bold ? html`<b>${entry.bold}</b> ` : null}${entry.rest}${(entry.then ?? []).map((part) => html` <b>${part.bold}</b> ${part.rest}`)}`;
  const top = v.tone === "idle" ? html`<span class="muted">${line(v)}</span>` : stateLine(v.tone, v.icon, line(v, v.lead));
  const small = v.small.map((text) => html`<small>${text}</small>`);
  const also = v.also.map((entry) => html`<p class="ld-top">${stateLine(entry.tone, entry.icon, line(entry))} ${fix(entry)}</p>`);
  const used = operator && r && !refusedBeforeStart(r) ? skillsUsedRow(view.data?.toolLog, r.flow) : null;
  const rows = r ? [...loadedRows(r), ...(used ? [used] : [])] : [];
  const fold = r ? loadedFold(r) : [];
  const folded = fold.length === 0 ? null : html`<details class="ld-more"><summary>${LOADED_WORDS.fold}</summary><div class="tbl-wrap"><table class="tbl tbl--stack ld-fold"><caption class="sr">What ${r.jobId} loaded</caption><thead><tr><th scope="col">Kind</th><th scope="col">Name or count</th><th scope="col">Version</th><th scope="col">From</th></tr></thead><tbody>${fold.map((row) => html`<tr><td>${row.kind}</td><td class="ld-fold__n">${wordsHtml(row.name)}</td><td${row.version ? html` data-l="Version"` : null}>${row.version}</td><td class="wide">${wordsHtml(row.from, { repositoryHref })}</td></tr>`)}</tbody></table></div></details>`;
  return ui.card({ title: LOADED_WORDS.title, sub: LOADED_WORDS.sub, body: html`<p class="ld-top">${top} ${fix(v)}${small}</p>${also}${rows.length > 0 ? loadedList(rows) : null}${folded}${fold.length > 0 ? loadedFoot(LOADED_WORDS.foot) : null}` });
}

export function runRecord(view) {
  return recordOf(view) || !runningWithoutRecord(view) ? html`` : ui.collapsed({ icon: "runs", title: "Run record, tokens, resources, session and chain are written when the run ends." });
}

export function runRest(view) {
  return refusedBeforeStart(recordOf(view)) ? ui.collapsed({ icon: "runs", title: "Nothing ran, so there is no progress, transcript or spend.", body: "Session fresh, no parent or child runs. No workspace to reopen: none was made." }) : html``;
}

export function runTranscriptState(view) {
  if (refusedBeforeStart(recordOf(view))) return html``;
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

export function runActionsPanel(view) {
  const r = recordOf(view);
  if (!r || view.role !== "operator" || !RUN_ID_RE.test(r.jobId ?? "")) return html``;
  const continuing = r.reason === "recovery-enqueued" && [view.data?.chat?.activeJobId, view.data?.chat?.queuedJobId].some((id) => typeof id === "string" && id !== r.jobId);
  if (continuing || r.purpose === "council") return html``;
  return titled("Actions", html`${rerunLine(r, view, { dated: true })}${forkLine(r, view)}${isSchedulerJobId(r.jobId) ? html`<p>A cron run is fired again with Fire now on its trigger's page, as the trigger reads now.</p>` : null}`);
}

export function runSandbox(view) {
  const record = recordOf(view);
  const r = record ?? view.data?.activeRun;
  if (!r || (!record && !runningWithoutRecord(view))) return html``;
  // Only a historical record can predate venue attribution. Missing live facts are unknown, never legacy local.
  // A job at work that has published no venue yet: absent, which is not a read that failed (issue #988).
  if (!record && !r.backend) return titled("Sandbox", html`<p>This running job has not published its venue yet. Its host's default is not known here.</p>`);
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const serves = servesOf(venue), custody = venueCustody(venue);
  const check = view.data?.sandboxCheck;
  const o = recordOpenshell(r);
  const workspace = refusedBeforeStart(r) ? "No workspace was made: the run was refused before it started." : sandboxShellRefusal(venue) ? `Its workspace is ${sandboxShellRefusal(venue)}.` : check?.retained === true && Number.isFinite(check.until) ? html`Kept on ${r.host} until ${exactTimeHtml(check.until)}. PI_SANDBOX_RETENTION_HOURS controls this window (24 hours by default; 0 keeps none).` : check?.retained === false ? check.why === "past-window" ? "Past its retention window: the sandbox command needs --pin." : SANDBOX_KEPT_TEXT[check.why] ?? check.reason ?? "Its workspace cannot be reopened." : "Its host keeps a run's workspace for PI_SANDBOX_RETENTION_HOURS after the run (24 hours by default), unless retention is off there or the run's trigger keeps no sandbox. This console cannot read another host's workspaces; the CLI on that host decides.";
  const siblings = Array.isArray(view.data?.siblings) ? view.data.siblings : [];
  return titled(`Sandbox: ${venue}${r.host ? ` on ${r.host}` : ""}`, html`${r.backend ? null : html`<p>A local run from before venues were recorded.</p>`}${factsOne([...(serves ? SERVES.map((key) => [key === "liveTranscript" ? "Live transcript" : key === "sandboxShell" ? "Sandbox shell" : capitalised(key), SERVES_TEXT[key]?.[serves[key]]]) : [[VENUE_LABEL, "This console does not know this venue yet."]]), [VENUE_LABEL, BACKENDS[venue]?.describe ?? "This console does not know this venue yet."], ["Who holds the credentials", custody ? CUSTODY_TEXT[custody] : "unknown"], ["Sandbox policy", o ? openshellCountsText(o) : null], ["Rule hosts", o ? o.ruleHostCount === 0 ? openshellHostsText(o) : html`${o.ruleHostCount} rule hosts: ${o.ruleHosts.map((name) => ui.chip(name))}${o.ruleHostCount > o.ruleHosts.length ? ` and ${o.ruleHostCount - o.ruleHosts.length} more` : ""}` : null], ["Private endpoints", (() => { const p = recordPrivateEndpoints(r); return p ? privateEndpointsText(p) : null; })()], ["Workspace", workspace], ["Replica", Number.isInteger(r.replica) ? `replica ${r.replica} of ${r.replicas}: each replica is its own sandbox, racing the others on the same event` : null]])}${siblings.length ? html`<p>Sibling replicas: ${siblings.map((s) => html`${runLink(s.jobId)} ${ui.outcomeBadge(s.outcome, recordReason(s))} `)}</p>` : null}`);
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

export function runViewer(view) {
  return view.role !== "operator" ? ui.banner({ status: "idle", sm: true, icon: "shield", title: "Signed in as a viewer", body: "Transcripts, chat, phase names, the run's note, failure reasons and every action are shown to operators only. The files a run kept are shown to you too." }) : html``;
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
  const item = typeof r.item === "string" ? /^([a-z]+):(.+)([#!])([0-9]+)$/.exec(r.item) : null;
  const sep = item !== null && (item[1] === "gitlab" || item[1] === "azure") ? "!" : "#";
  // A record on a pull request is its own pull request, also before the first look says where it stands.
  const pr = r.pr ?? (r.type === "pull_request" && item !== null ? { number: Number(item[4]), state: null, ours: null } : null);
  const prHref = pr !== null && item !== null ? forgeLinkOf({ kind: item[1], target: `${item[2]}${sep}${pr.number}` }, view.data?.env ?? view.env ?? {}) : null;
  const checks = pr !== null && pr.state === "open" ? workChecksText(r.checks) : null;
  const merges = pr !== null && pr.state !== null ? workMergeText(r) : null;
  // A task pi-dispatch keeps itself has no pull request and no look (issue #1358): its change is on its own page.
  const own = localShort(r.item) !== null;
  const look = own ? null : workLookState(r);
  // Oldest first, as the card lists them: the first run, then what followed it.
  const runs = (Array.isArray(r.runs) ? [...r.runs] : []).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const label = pr === null ? null : `${sep}${pr.number}`;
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

/** Only exact retained points are selectable; ids carry no transcript text into the page. */
function forkLine(r, view) {
  if (!canAct(view)) return null;
  const points = view.data?.forkPoints;
  if (!points?.ok) return html`<p>Fork unavailable: ${(r.forkSource?.saved === false ? forkRefusalWords(forkArchiveFact(r.forkSource).reason) : forkRefusalWords(points?.refusal)) ?? forkRefusalWords("fork-source-unavailable")}.</p>`;
  const entries = points.entries.filter((e) => e.positions?.length);
  if (!entries.length) return html`<p>Fork unavailable: no exact workspace point is retained.</p>`;
  return html`<form class="act" id="run-fork" data-action="run-fork" autocomplete="off"><input type="hidden" name="jobId" value="${r.jobId}">
    <p><b>Fork this run.</b> Continue from a retained point on a separate branch and pull request.</p>
    ${ui.field({ label: "Fork point", id: "fork-point", control: ui.select({ id: "fork-point", name: "point", options: entries.flatMap((e) => e.positions.map((position) => ({ value: `${e.id}:${position}`, label: `${position} ${e.id} (${e.role ?? e.type})` }))) }) })}
    ${ui.field({ label: "Provider (optional)", id: "fork-provider", control: ui.input({ id: "fork-provider", name: "provider" }) })}
    ${ui.field({ label: "Model (optional)", id: "fork-model", control: ui.input({ id: "fork-model", name: "model" }) })}
    ${ui.field({ label: "Thinking level (optional)", id: "fork-thinking", control: ui.select({ id: "fork-thinking", name: "thinking", options: ["", ...FORK_THINKING_LEVELS] }) })}
    ${ui.field({ label: "Message (optional)", id: "fork-message", control: ui.input({ id: "fork-message", name: "message" }) })}
    ${ui.btn({ type: "submit", label: "Preview a fork", kind: ["sm", "paid"], icon: "rerun" })}</form>`;
}

/** Private answer-rule text is mounted only on operator run pages. */
/** The draft on the page of the run that wrote it; on the asking run's, the request itself draws it, with every way to answer. */
export const runAnswerDraft = (view) => (offeredAnswerDraft(view)?.meta.runId === view.query?.id && requestOfRun(view.data) !== null ? html`` : answererRun(view));

