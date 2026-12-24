import { localShort } from "@edgehero/pi-dispatch/local-item";
import { HOST_FAULT_CAUSES } from "@edgehero/pi-dispatch/host-lost";
import { answererRun, offeredAnswerDraft } from "./answerer.mjs";
import { sandboxLinks, sandboxBrowserLink, sandboxCopy, sandboxNativeLink, sandboxDriverLine } from "../sandbox-links.mjs";
import { lacksOfRecord, modelRolesTelemetryOf, needsOfRecord, roleChoiceOf } from "@edgehero/pi-dispatch/run-history";
import { needWords } from "../trigger-sandbox.mjs";

/** Issue #1233: the class a job's roles settled on, in words. */
const ROLE_CLASS_WORDS = Object.freeze({ subscription: "a subscription", api: "billed per call", free: "free" });

/**
 * Issue #1233: which candidate each model role took on the host that ran it, the roles it left out and the class its
 * roles settled on, in one line: why two hosts' runs of one trigger cost differently. Null without a choice recorded.
 */
export function roleChoiceText(record) {
  const c = roleChoiceOf(record?.roleChoice);
  if (c === null) return null;
  const chosen = Object.entries(c.chosen).map(([role, ref]) => `${role} ${ref}`);
  const parts = [chosen.length > 0 ? chosen.join(", ") : "no role taken", c.omitted.length > 0 ? `left out: ${c.omitted.join(", ")}` : null, c.cls !== null ? `class: ${ROLE_CLASS_WORDS[c.cls]}` : null];
  return parts.filter(Boolean).join("; ");
}
import { questionStateForRun } from "@edgehero/pi-dispatch/question-record";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { recordAnswered } from "../needs-you.mjs";
import { returnedHtml, todoDayText, todoReportedHtml, todoStandsText } from "../todo-part.mjs";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { modelChoiceSentence, providerFailureSentence } from "../../model-words.mjs";
import { LOADED_WORDS, loadedFold, loadedOf, loadedRows, loadedVerdict, outcomeBanner, outcomeNote, runningVerdict } from "../../loaded-words.mjs";
import { fixButton, loadedFoot, loadedList, stateLine, wordsHtml } from "./loaded-parts.mjs";
/**
 * The run page's panels (the outcome banner, progress, inbox, chat and the record's panels), split out of
 * `../panels.mjs` (issue #737), which re-exports what this module exports. The rules every panel keeps (one pure,
 * deterministic renderer per region, every value through `html`, the role and run-text rule, the action controls and
 * the PATHS rule) are stated once, in `../panels.mjs`'s header.
 */
import { providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import { notionalFloorPart, recordNotionalMicros, recordNotionalProviders, refusedBeforeSpend } from "../../costs.mjs";
import { notionalBasisText } from "../../notional-basis.mjs";
import { drawnRunBillingLine } from "../../pool-cost-words.mjs";
import { FORK_THINKING_LEVELS } from "../../run-fork.mjs";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { modelIdProblem } from "@edgehero/pi-dispatch/model-ref";
import { recordedEgressProxy, recordedMainCredential, recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { UNATTRIBUTED_BACKEND, servesOf, SERVES, declarationOf, BACKENDS } from "@edgehero/pi-dispatch/backends";
import { BUNDLE_SKIPPED_TEXT, LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT, VENUE_MAY_NOT_STREAM, liveAbsentCause, progressAbsentText, recordSkips, sandboxShellRefusal, bundleCountsText, bundleReceivedText, checkpointsText, isProgressSnapshot, progressStaleFor, recordBundle, recordRecovery, recoveredText, openshellCountsText, openshellHostsText, recordOpenshell, recordPrivateEndpoints, privateEndpointsText, recordSecretsProfile, RUN_RECORD_UNREAD, runPlaces, runPlacesText, SERVES_TEXT, CUSTODY_TEXT, venueCustody, transcriptAbsentText, forgeBaseLinkOf, forgeLinkOf } from "../../read-model.mjs";
import { CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { RECOVERY_CAP, RECOVERY_TTL_MS, RECOVERY_MAX_WAIT_MS } from "@edgehero/pi-dispatch/recovery-queue";
import { recordedEarlier } from "@edgehero/pi-dispatch/run-history";
import { recordedSkillSteps } from "@edgehero/pi-dispatch/skill-steps";
import { STEP_NOTES_TEXT, STEP_STATE_WORDS, stepLine, stepStates, stepsFileText, stepsUnreadableText, stepsWhyText } from "../../skill-steps-words.mjs";
import { WORK_LOOK_WORDS, WORK_NEWER, WORK_RUNS_HEADING, WORK_SUB, WORK_TITLE, WORK_UNREAD, workChecksText, workLookState, workMergeText, workPullRequestText, workReviewText, workItemOfRun, workRunText, workSpentTail } from "../../work-view.mjs";
import { beatAgeOf, doctorHostsOf, doctorProblems, doctorCountsText } from "../../doctor-view.mjs";
import { PROPERTY_LABEL, DECLARATION_TEXT } from "../../read-model.mjs";
import { QUESTION_EXPIRY_DAYS } from "./parked.mjs";
import { cancellable, hrefTo } from "./overview.mjs";
import { COUNCIL_ID_RE } from "../../council-view.mjs";
import { choiceHtml, councilHref, saidNoText, sayNoText } from "../council-part.mjs";
import { requestFull, requestOfRun } from "./request.mjs";
import { sessionSavedOf } from "../run-api.mjs";
import { coresText } from "@edgehero/pi-dispatch/size-suggest";
import { NO_EXPLANATION, VENUE_LABEL, capitalised, docsHref, listed, outcomeWord, recordReason } from "../../words.mjs";
import { EGRESS_PROXY_LOST_TEXT, explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { rerunRefusalOf } from "../../job-actions.mjs";
import { fromNewerRelease, NEWER_RECORD_SENTENCE } from "../../newer-release.mjs";
import { sessionKeyOfRecord } from "@edgehero/pi-dispatch/session-key";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { cronRunOf, isSchedulerJobId } from "@edgehero/pi-dispatch/bullmq-internals";
import { ARTIFACT_DROP_REASONS, ARTIFACT_DROP_TEXT, artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS, mergeGateRows } from "../../merge-gate-view.mjs";
import { artifactFileHref, artifactPageHref } from "../../artifact-links.mjs";
import { pinControl } from "./pins.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { REVIEW_WORDS, askedSaid, findingsCount, foundBody, foundCount, rejectionStays, rejectionWent, reviewOfAutomation, testsSaid, verdictMark, verdictOf, verdictWord, yoursCount } from "../review-part.mjs";
import { VERDICT_REASON_WORDS } from "../../work-view.mjs";
import { preText } from "../transcript.mjs";
import { STEER_MAX_MESSAGES, STEER_TOTAL_MAX_BYTES } from "@edgehero/pi-dispatch/steer-inbox";
import { NO_LIMIT_WORDS, isNoLimit } from "../../no-limit-words.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { lineUnread, plural, SEC, MIN, cell, ageText, exactTimeHtml, clockHtml, timeHtml, msOf, usdText, moneyHtml, count, RUN_ID_RE, runLink, targetLink, canAct, actForm, area, table, runCost, costText, capMicrosOf, staleText, outcomeText, bannerCut, HOSTS_UNREAD, hostsUnread, registryReadInPart, hostPartCase, rowLastSeen, SHELLS_SHOWN, shellsShort, hostOperation, upgradeLeverCtx } from "./common.mjs";
import { windowFloor } from "./runs.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { followUpAsksEnd } from "../../follow-up-words.mjs";
import { explainWait, leversHtml, partsHtml as waitPartsHtml, waitActionsOf, waitContextOf, waitLinksOf } from "../wait-words.mjs";

const titled = (title, body) => ui.card({ title, body });
const facts = (pairs) => ui.facts(pairs.filter(([, value]) => value !== null && value !== undefined));
/** Facts whose values are sentences, which three narrow columns would split mid-word. */
const factsOne = (pairs) => ui.facts(pairs.filter(([, value]) => value !== null && value !== undefined), { cols: 1 });
const recordOf = (view) => view.data?.run?.record ?? null;
/**
 * The run card's label for the record's `kind`: "Forge" where it names a forge (its value then says which), "Kind" for
 * anything else (`local`, or a kind a newer release added), so a local run is never labelled with a forge.
 */
const kindLabel = (kind) => (isForgeKind(kind) ? "Forge" : "Kind");
const hiddenRecord = (view) => !recordOf(view) || refusedBeforeStart(recordOf(view));
// Issue #1293 (PR 6): the terminal chat is folded below the page's own Chat, never beside it as a second way in.
const command = (jobId, host = null) => ui.fallback([["pi-dispatch", "chat", jobId]], { host: host ? `Run it on ${host}, or a host that holds the session store (PI_SESSIONS_DIR).` : "Run it on a host that holds the session store (PI_SESSIONS_DIR)." });

// ---- run detail ------------------------------------------------------------------------------------------------------

/**
 * Whether the page's run is RUNNING with no record yet (a record is written at its end): its live transcript exists, a
 * live progress snapshot has not ended, or the queue says the job is active.
 */
function runningWithoutRecord(view) {
  if (view.data?.run?.record) return false;
  return (view.data?.transcript?.exists === true && view.data.transcript.ended !== true) || (isProgressSnapshot(view.data?.progress) && !view.data.progress.ended) || view.data?.chat?.jobState === "active";
}

/**
 * Whether the record is a run REFUSED BEFORE IT STARTED (issue #710): a policy outcome (never retried,
 * CONST-RETRY-INFRA-ONLY, so no later attempt of the same id can start) whose record says no spend at all, the cost
 * fold's own `refusedBeforeSpend` (no tokens, no exit code, `budgetReserved: false`). Such a run made no container and
 * no workspace, so its page draws no Progress, no Chat, no transcript section and no sandbox command. A refusal the fold
 * cannot tell from a spend (one that kept its count slot, `over-budget`) keeps those panels, and says what they say.
 */
export function refusedBeforeStart(record) {
  return record !== null && typeof record === "object" && record.outcome === "policy" && refusedBeforeSpend(record);
}

/**
 * The record panels of the run page. With no record they draw NOTHING (issue #710): the empty section is hidden by the
 * stylesheet's `section[data-panel]:empty`, and the outcome banner (`runOutcome`) says once why there is no record,
 * where every panel used to say it again.
 */
function withRun(title, render) {
  return (view) => {
    const got = view.data?.run;
    if (!got?.record) return html``;
    if (refusedBeforeStart(got.record)) return html``;
    return titled(title, render(got.record, view, got.source));
  };
}

// ---- the outcome banner (issue #710) ---------------------------------------------------------------------------------

/**
 * A nested reason's sentence (issue #710): the catalog's table for the record field (`session.reason`,
 * `recoverSkipped`, `plan.reason`), its fixed text with the Markdown backticks dropped (a facts value is plain text), or
 * "no explanation yet" for a token the catalog does not know. The token itself is printed beside it by the caller.
 */
function nestedText(field, token) {
  const said = explainReason(token, { field });
  return said.known ? said.sentence.replace(/`/g, "") : NO_EXPLANATION;
}

/** A catalog string with its Markdown code spans (`run.mcp`) as `<code>`, every part escaped by the template. */
function catalogText(text) {
  return String(text)
    .split("`")
    .map((part, i) => (i % 2 === 1 ? html`<code>${part}</code>` : part));
}

/** What the banner says of a record that names no reason, by its outcome word. */
const NO_REASON_TEXT = Object.freeze({
  completed: "The run finished, and its record names no reason to say more.",
  refused: "The run was refused, and its record names no reason.",
  failed: "The run failed, and its record names no reason. Its exit code and the worker log say more.",
});

/**
 * The `awaiting-input` next step where THIS page cannot take the answer (review of issue #710): the catalog's line
 * without its console path. The catalog's own next step ends "or answer from the console's run page", which the Chat
 * panel beside it contradicts when the planner refuses the answer here (the queue no longer holds the job's data, a pull
 * request's park, a forge with no reply route) or when the run is no longer waiting for one. Fixed text, as the
 * catalog's is, and the same for both roles (an operator's Chat panel says why; a viewer's shows no chat).
 */
/**
 * A live transcript whose read failed (`data.transcript.unreachable`), said the same at every place the page mentions
 * the transcript (issue #962): never "no longer kept" or a reason the run has none, which only a read can say.
 */
export const TRANSCRIPT_UNREAD_TEXT = "The live transcript could not be read; the next update tries again.";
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
 * Issue #1336: a run a person started now says so, and what it skipped; an operator reads who (the audit log's row names
 * them too). Null for every other record.
 */
export function startedNowHtml(r, view) {
  const s = r?.startedNow;
  if (s === null || typeof s !== "object" || (s.skipped !== "date" && s.skipped !== "check")) return null;
  const what = s.skipped === "date" ? "its date" : "its wait check";
  const who = view?.role === "operator" && typeof s.by === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(s.by) ? html`, as <span class="code">${s.by}</span>` : null;
  return html`<p>A person started it now, skipping ${what}${who}.</p>`;
}

/**
 * The console page that fixes what a refusal names (issue #849), beside the catalog's own "What to do", which stays word for word (`INT-REASON-CATALOG`).
 * Only pages with a form that fixes it, and only for a run refused on this console's own host (`data.selfHost`), since the secret profiles a page writes
 * are this host's. REJECTED: links to pages that only show the problem (subscription authentication, egress, MCP servers); a provider key, which the page
 * writes only under the host-setup grant; and an invalid settings overlay, which the settings form refuses to change until the file is fixed by hand: a
 * button there would send a person somewhere that cannot do it. A test holds each
 * key to a catalog token and each link to a page's own panel.
 */
export const REASON_FIXES = Object.freeze({
  "secret-profile-unknown": Object.freeze({ label: "Declare it on Secrets", href: `${hrefOf("secrets")}#p-secret-add`, icon: "key" }),
  "secret-bundle-profile-unknown": Object.freeze({ label: "Declare it on Secrets", href: `${hrefOf("secrets")}#p-secret-add`, icon: "key" }),
  "secret-bundle-profile-ambiguous": Object.freeze({ label: "Open Secrets", href: `${hrefOf("secrets")}#p-secret-bundles`, icon: "key" }),
});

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
    const council = letGoOnHtml(view);
    return ui.banner({ status: "idle", title: text, ...(wait === null && council === null ? {} : { body: html`${wait}${council}`, block: true }) });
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
 * How many runs the banner says a run queued from /outbox: the children the search found, "at least" that many where
 * the search was incomplete (`childrenIncomplete`, issue #962), and with none found then, that the number is not known,
 * never "0 runs" over pages nobody read.
 */
export function queuedText(data) {
  const n = Array.isArray(data?.children) ? data.children.length : 0;
  if (!data?.childrenIncomplete) return `It queued ${plural(n, "run")} from /outbox`;
  return n > 0 ? `It queued at least ${plural(n, "run")} from /outbox (the search for them was incomplete)` : "How many runs it queued from /outbox is not known (the search for them was incomplete)";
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

/** A step's duration: `1.2 s`, `40s`-style past a minute, or `-` when pi recorded none (the tool never ran). */
function stepDuration(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return "-";
  return ms < MIN ? `${(ms / SEC).toFixed(1)} s` : ageText(ms);
}

/**
 * What the page calls the tool calls a run made. "Steps", as ever; but where the run's skill declares steps (issue #1355),
 * readable or not, or the panel says that it declares none (`possibleCalls`), that word is the skill's, and the calls are
 * tool calls, so one panel has one meaning for each.
 */
const CALL_WORDS = Object.freeze({
  steps: Object.freeze({ many: "Steps", failed: "Failed steps", interrupted: "Interrupted steps", sum: "Sum of step durations", longest: "Longest step", longestInterrupted: "Longest interrupted step", by: "Steps by tool", count: "steps", recent: "Recent steps", none: "No step has finished yet.", idle: "No step is running." }),
  calls: Object.freeze({ many: "Tool calls", failed: "Failed tool calls", interrupted: "Interrupted tool calls", sum: "Sum of tool call durations", longest: "Longest tool call", longestInterrupted: "Longest interrupted tool call", by: "Tool calls by tool", count: "tool calls", recent: "Recent tool calls", none: "No tool call has finished yet.", idle: "No tool is running." }),
});
const callWords = (declared, guessed = null) => ((declared ?? guessed) === null ? CALL_WORDS.steps : CALL_WORDS.calls);

/**
 * The declared steps of an ended run, from its record, under their own heading; null for a skill that declares none.
 * `notes` are its steps key's, while that lives and is this attempt's, for an operator.
 */
function recordSteps(r, notes = null) {
  const steps = declaredSteps(recordedSkillSteps(r?.skillSteps), { completed: r?.outcome === "completed", notes });
  return steps === null ? null : html`<h3>The skill's steps</h3>${steps}`;
}

/**
 * The skills a run's own skill names in its text, where it declares no steps (issue #1355, the WorkRun card's Possible
 * calls), from what was last read of its repository or folder; nothing where that was not read. A guess, and said as one.
 */
const skillName = (name) => html`<code class="wf-mono">${name}</code>`;
function possibleCalls(view) {
  const p = view.data?.possibleCalls ?? null;
  if (p === null) return null;
  return html`<h3>The skill's calls</h3><p class="wf-sys__l">${ui.icon("chain", { size: "sm" })} <b>Possible calls:</b> ${p.names.map((name, i) => html`${i === 0 ? "" : ", "}${skillName(name)}`)}. Named in the text of ${skillName(p.skill)} at ${p.commit.slice(0, 7)} on ${p.where}. It is a guess, not a step, and nothing counts or decides on it.</p>`;
}

/** Each step's mark (the WorkRunLive card's list): the row's class, its icon, and the word a screen reader gets. */
const STEP_MARKS = Object.freeze({ done: ["wf-step wf-step--done", "done"], now: ["wf-step wf-step--now", "running"], last: ["wf-step", "flag"], next: ["wf-step wf-step--next", "minus"] });

/**
 * The steps a run's skill declares (issue #1355), for every role: which one it is on, the list with what is done, now and
 * not reached, and the file and commit they were read from. The names are the file's, read before the agent ran, so a
 * viewer reads them where a phase name is the agent's and an operator's alone; the template escapes them like any text.
 * A run that did not report against its steps says why, and unreadable ones name the line. Null for a skill that
 * declares none, and the panel is then what it was.
 *
 * A step that uses a skill says which under its name, one level: what that skill's own steps are is its own page's.
 *
 * `notes` is `[{ step, note }]`, the agent's last note on each step, drawn under its name as the WorkRun card draws it:
 * the agent's words, so a caller passes them for an operator alone, and null for a viewer and where there are none to read.
 */
function declaredSteps(s, { running = false, completed = false, phase = null, notes = null } = {}) {
  if (s === null || s === undefined) return null;
  if (s.unreadable) return html`<p class="wf-sys__l">${stepsUnreadableText(s)}</p>`;
  const why = stepsWhyText(s);
  // Only a run whose reports were read says which steps it reached; any other list is the names alone, none marked unreached.
  const states = Array.isArray(s.reached) ? stepStates(s, { running, completed }) : null;
  const noteOf = new Map((why === null ? notes ?? [] : []).map(({ step, note }) => [step, note]));
  const row = (step, state, note) => {
    const [cls, icon] = state === null ? ["wf-step", "minus"] : STEP_MARKS[state];
    return html`<li class="${cls}"${state === "now" ? html` aria-current="step"` : null}>${ui.icon(icon, { size: "sm" })}<span>${step.name}${state === null ? null : html`<span class="sr">, ${STEP_STATE_WORDS[state]}</span>`}${step.uses === undefined ? null : html`<small class="wf-stepnote">calls <code class="wf-mono">${step.uses}</code></small>`}${note === undefined ? null : html`<small class="wf-stepnote">${note}</small>`}</span></li>`;
  };
  const list = html`<ol class="wf-steps">${s.steps.map((step, i) => row(step, states?.[i] ?? null, noteOf.get(i)))}</ol>`;
  return html`${why === null ? html`<p class="run-phase">${stepLine(s, { running, done: phase?.done ?? null, total: phase?.total ?? null })}</p>` : null}${list}<p class="wf-sys__l">The steps ${skillName(s.skill)} declares, read from ${stepsFileText(s)}.${why === null ? "" : ` ${why}`}${noteOf.size > 0 ? ` ${STEP_NOTES_TEXT.operator}` : ""}</p>`;
}

/** The run record's `progress`, rebuilt by the worker's own rule (`recordedProgress`): integers and closed keys only. */
function recordProgressBody(r, guessed = null) {
  const p = recordedProgress(r?.progress);
  if (p === undefined) return null;
  const declared = recordedSkillSteps(r?.skillSteps);
  const z = (v) => (Number.isSafeInteger(v) ? count(v) : "0");
  const tools = p.tools ? Object.entries(p.tools) : [];
  // A run that reported its skill's steps says them as steps, below, and not a second time as phases.
  const phased = declared?.reported !== true;
  const words = callWords(declared, guessed);
  return html`${facts([
    ["Turns", z(p.turns)],
    [words.many, z(p.steps)],
    [words.failed, z(p.failed)],
    [words.interrupted, z(p.interrupted)],
    // A sum, not wall time: steps the model ran in parallel overlap, so this can exceed the run's own duration.
    [words.sum, Number.isSafeInteger(p.toolMs) ? stepDuration(p.toolMs) : "-"],
    [words.longest, Number.isSafeInteger(p.longestStepMs) ? stepDuration(p.longestStepMs) : "-"],
    [words.longestInterrupted, Number.isSafeInteger(p.longestInterruptedMs) ? stepDuration(p.longestInterruptedMs) : null],
    ["Phases declared", phased ? z(p.phasesDeclared) : null],
    ["Last phase", phased && Number.isSafeInteger(p.lastPhaseIndex) ? `${p.lastPhaseIndex + 1} of ${count(p.phasesDeclared)}` : null],
  ])}${tools.length > 0 ? table(words.by, ["Tool", { num: words.many }], tools.map(([name, n]) => html`<tr><td class="mono">${name}</td><td class="num">${count(n)}</td></tr>`), "") : null}`;
}

/** The run's own note, the agent's words: an operator's alone. */
const runNote = (g) => (g.note !== null ? html`<p class="run-note">${ui.icon("runs", { size: "sm" })}<span>Note from the run: ${g.note}</span></p>` : null);

/**
 * The live snapshot's phase section; a run that reports its skill's declared steps draws those in its place (issue
 * #1355). The integers (which phase of how many, done of total) are a list's own facts and
 * every role gets them; the NAMES, the bar and the note are the model's words and go to an operator alone, escaped by
 * the template (the worker already escaped the control class; this is the second belt). A `phase.index` past the list
 * (the worker's size cut) shows no name rather than a neighbour's.
 */
function phaseBody(g, operator, { running = false } = {}) {
  const f = g.phase;
  const s = g.skillSteps ?? null;
  if (s?.reported === true) return html`${declaredSteps(s, { running, phase: f, notes: operator ? g.stepNotes : null })}${operator ? null : html`<p class="card__sub">${STEP_NOTES_TEXT.viewer}</p>`}`;
  // A skill whose steps did not read, or an image that does not take them: the phases as ever, and what was declared under them.
  if (!f && g.phases.length === 0) return html`${ui.noProgress("The worker reports no phase progress.")}${declaredSteps(s)}`;
  const total = f ? Math.max(g.phases.length, f.index + 1) : g.phases.length;
  return html`${f ? html`<p class="run-phase">Phase ${f.index + 1} of ${count(total)}${f.done !== null ? `: ${count(f.done)}${f.total !== null ? ` of ${count(f.total)}` : ""} done` : ""}</p>` : null}${ui.phases({ names: Array.from({ length: total }, (_, i) => operator ? g.phases[i] ?? `Phase ${i + 1}` : `Phase ${i + 1}`), index: f?.index ?? 0, done: f?.done, total: f?.total })}${operator ? runNote(g) : html`<p class="card__sub">Phase names and the run's note are shown to operators only.</p>`}${declaredSteps(s)}`;
}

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
  const first = view.data?.answerFirst?.first ?? view.data?.chatAnswer?.first;
  const body = requestFull(first === undefined ? p : { ...p, first }, { ...view, data }, { id: "run-answer", stays: true, at: (over) => (item === null ? `/run?${new URLSearchParams({ id: p.jobId })}` : hrefTo(view, "task", { item, ...over })), facts: { refHref: task, who: asked === "" ? null : `, ${asked}`, spentMicros: run?.settledMicros ?? null, ...(behind === undefined ? {} : { behind }) } });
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
  // Issue #1566: of a set, which one it was of all this task asked under that name: each is another round for a person.
  const set = asked.role === "ask" && record?.request?.questions !== undefined && Number.isSafeInteger(asked.generation) && Number.isSafeInteger(q?.generation) && q.generation >= asked.generation;
  const sets = set ? html`<p class="card__sub">${plural(record.request.questions, "question")} at once: set ${count(asked.generation)} of ${count(q.generation)} this task has asked so far.</p>` : null;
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
  return titled("Question", html`${stateLine}${chatAnsweredLine(view, view.data?.chatAnswered?.question, "question")}${returned === null ? null : html`<p class="card__sub">${returned}</p>`}${sets}${asks}${role}${where}${text}${choices}${told}${stop}`);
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
 * What the run page says of a sandbox whose manifest this host read and refused (`sandboxRetentionOf`'s `why`), when
 * the pane's own words (`reason`) would not read as a sentence after "Its workspace is".
 */
const SANDBOX_KEPT_TEXT = Object.freeze({
  "retention-off": "Its workspace was not kept: sandbox retention is off on this host (PI_SANDBOX_RETENTION_HOURS=0).",
  swept: "Its workspace is no longer kept on this host: it was swept after its retention window, or never kept.",
  // Issue #761: the manifest's version is above what this release reads, so no shell of it opens the workspace; the
  // retention sweep still honours its deadline, which keeps its meaning in every version.
  "manifest-newer": "Its workspace was kept by a newer pi-dispatch, whose manifest this release cannot read: open it with the pi-dispatch of that release on its host.",
});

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

/**
 * The run summary's skip rows (issue #712): "Steering" (why a steer-armed run took no message, the record's
 * `steerSkipped`) and "Live transcript" (why it had none, `liveSkipped`), each the closed enum and its sentence; no row
 * for a record that carries neither, so every other run renders byte-identical. A transcript whose read failed is "could
 * not be read" (issue #962), never one of the reasons a run has none.
 */
function skipRows(r, view) {
  const { liveSkipped, steerSkipped } = recordSkips(r);
  return [
    ["Steering", steerSkipped !== null ? `skipped: ${STEER_SKIPPED_TEXT[steerSkipped]}` : r.steered ? `armed: ${r.steered.delivered} delivered, ${r.steered.late} late, ${r.steered.withdrawn} withdrawn` : "not armed: its trigger sets no run.steer"],
    ["Live transcript", liveSkipped !== null ? `none: ${LIVE_SKIPPED_TEXT[liveSkipped]}` : view?.data?.transcript?.exists ? "streamed, kept 24 hours after the end" : view?.data?.transcript?.unreachable ? TRANSCRIPT_UNREAD_TEXT : transcriptAbsentText(r)],
  ];
}

/**
 * The run summary's "Egress proxy" row (issue #1147): what the running job's egress check did, the worker's rebuild
 * (`recordedEgressProxy`), each part said only as far as it is known. How many times it put the proxy back on the job's
 * network or granted it again where it sat; where the proxy was off the network at the end and could not be put back,
 * when and why, so the run's network errors are not read as the agent's; where its grant did not hold and the proxy could
 * not be taken off again, what the job could reach then; and where no check could read the proxy, that nothing could be
 * confirmed from then on. No row for a record without it, so every other run renders byte-identical.
 */
function egressProxyText(r) {
  const e = recordedEgressProxy(r.egressProxy);
  if (e === null) return null;
  const times = e.reattached === 1 ? "once" : e.reattached === 2 ? "twice" : `${e.reattached} times`;
  const back = e.reattached > 0 ? `Put back on this job's network, or granted again, ${times}.` : null;
  const stayed = { blocked: "the detach gate refused to take it off", failed: "its disconnect failed" };
  const lost = !e.lost ? null : e.lost.detach
    ? html`At ${clockHtml(msOf(e.lost.at))} its grant on this job's network did not hold: ${EGRESS_PROXY_LOST_TEXT[e.lost.why]}, and the proxy stayed on the network (${stayed[e.lost.detach]}), ${e.lost.why === "stale-grant-unremovable" ? "so the job may have reached what that grant names" : "so the job kept the allowlist's reach without its private endpoints"}.`
    : html`Left this job's network at ${clockHtml(msOf(e.lost.at))} and could not be put back: ${EGRESS_PROXY_LOST_TEXT[e.lost.why]}. The run's network errors from then on are not the agent's own.`;
  const unread = e.unread ? html`The egress check could not read the proxy from ${clockHtml(msOf(e.unread.at))} (removed, or not answering), so it could not confirm or restore this job's network; network errors from then on may be the proxy's.` : null;
  const parts = [back, lost, unread].filter((part) => part !== null);
  return html`${parts.map((part, i) => html`${i > 0 ? " " : ""}${part}`)}`;
}

/** What today's triggers file says the trigger matches, or nothing: an agent's copy keeps its name alone (issue #1359), and an empty clause would still name the file. */
function triggerMatchWords(view) {
  const trigger = view.data?.trigger;
  // Its own name first (issue #1359), as today's file has it.
  const said = trigger ? [trigger.name, trigger.phrase, trigger.label, trigger.pattern].filter(Boolean).join(", ") : "";
  return said === "" ? "" : `: ${said} (as the triggers file says now)`;
}

/**
 * The Run card's MCP row: what today's triggers file names, and only where nothing better is on the page. A record whose `loaded.mcp`
 * says what connected is the Loaded card's, and today's file beside it could disagree. Every other record says nothing of it (older,
 * `absent`, `invalid`, `cut`, stopped at the loader), so the row stands. An agent's page has no row: its copy has no `loaded`, so "the record
 * does not say" would be false of it, and the projection keeps no server's name, so it would read "none" of a trigger that names one.
 */
function triggerServersRow(view, r) {
  const trigger = view.data?.trigger;
  if (!trigger || view.role === "agent") return null;
  const servers = trigger.mcp?.length ? trigger.mcp.join(", ") : "none";
  return Array.isArray(loadedOf(r)?.mcp) ? null : `${servers} (as the triggers file says now; the record does not say which connected)`;
}

/**
 * The run summary's OpenShell rows (issue #712): "Sandbox policy" (the mode, the credential providers and placeholders
 * the sandbox was given) and "Rule hosts" (the hosts its policy admitted, with the count of any the record does not
 * list), the worker's rebuild (`recordOpenshell`: hosts held to the host-name charset), escaped by the renderer; and
 * "Secrets profile", the profile NAME run.secrets resolved through. No row for a record without the keys, so every
 * other run renders byte-identical. MCP connection state is no part of these fields: the record's `loaded.mcp` holds it (#800).
 */
function openshellRows(r) {
  const o = recordOpenshell(r);
  return [
    ["Sandbox policy", o !== null ? openshellCountsText(o) : null],
    ["Rule hosts", o !== null ? openshellHostsText(o) : null],
    ["Secrets profile", recordSecretsProfile(r)],
  ];
}

/**
 * The run summary's durable-run rows (issue #645): "Recovery of" (the base run, linked), "Recovery" (where it came from
 * and the runner's counts, or why an armed job ran without recovery) and "Checkpoints". Every value is `recordRecovery`'s
 * rebuild (integers, closed enums and a charset-checked id), so both roles see them; each row is null, and so not drawn,
 * when the record holds nothing for it, which keeps every record of a job that never armed `run.recover` byte-identical.
 */
function recoveryRows(r) {
  const rec = recordRecovery(r);
  if (rec === null) return [];
  const said = [rec.recovered ? recoveredText(rec.recovered) : null, rec.recoverSkipped ? `recovery skipped (${rec.recoverSkipped}): ${nestedText("recoverSkipped", rec.recoverSkipped)}` : null].filter(Boolean);
  return [
    ["Recovery of", rec.recoveryOf !== null ? runLink(rec.recoveryOf) : null],
    ["Recovery", said.length > 0 ? said.join("; ") : null],
    ["Checkpoints", rec.checkpoints ? checkpointsText(rec.checkpoints) : null],
  ];
}

/**
 * The run summary's secret-bundle rows (issue #704): "Secret bundle" (the variable NAMES the run received and the bundle
 * they came from, the names a trigger's own run.secrets shadowed, and on an openshell venue how many were placeholders),
 * or why the run went without its project's bundle. `recordBundle`'s rebuild (names held to the environment-name
 * charset, a closed enum), escaped by the renderer like every record string; no row for a record that carries neither
 * key, so every run outside a bundled project renders byte-identical.
 */
function bundleRows(r) {
  const got = recordBundle(r);
  if (got === null) return [];
  const b = got.bundle;
  const said = b ? [bundleReceivedText({ ...b, variables: b.variables.filter((name) => !b.shadowed.includes(name)) }), b.shadowed.length > 0 ? `shadowed by the trigger's own run.secrets: ${b.shadowed.join(", ")}` : null, bundleCountsText(b) || null].filter(Boolean) : [];
  return [
    ["Secret bundle", said.length > 0 ? said.join("; ") : null],
    ["Bundle skipped", got.bundleSkipped !== null ? `${got.bundleSkipped}: ${BUNDLE_SKIPPED_TEXT[got.bundleSkipped]}` : null],
  ];
}

/** Lineage is identifiers only. A damaged record never supplies link targets or arbitrary text. */
function forkRows(record) {
  const f = record.fork;
  if (!f || typeof f !== "object" || typeof f.id !== "string" || typeof f.fromJob !== "string" || typeof f.fromEntry !== "string" || !/^[0-9a-f]{32}$/.test(f.id ?? "") || !RUN_ID_RE.test(f.fromJob ?? "") || !/^[0-9a-f]{8}$/.test(f.fromEntry ?? "") || !["before", "at"].includes(f.position)) return [];
  return [["Forked from", runLink(f.fromJob)], ["Fork point", `${f.position} ${f.fromEntry}`], ["Fork model", typeof f.model === "string" && modelIdProblem(f.model) === null ? f.model : null]];
}

/**
 * Issue #1321: what its job asked of a host, as its record keeps it, and which label the host that refused it did not hold; or null
 * (no row) for a run that asked nothing or an older record.
 */
const neededText = (r) => {
  const [needs, lacks] = [needsOfRecord(r), lacksOfRecord(r)];
  return needs.length === 0 ? null : `${listed(needs.map(needWords))}${lacks.length === 0 ? "" : `; its host did not hold ${listed(lacks.map(needWords))}`}`;
};
const recordSummary = withRun("Run", (r, view, source) => {
  const started = msOf(r.startedAt);
  const ended = msOf(r.endedAt);
  return html`${facts([
    ["Job", html`<span class="mono">${cell(r.jobId)}</span>`],
    ["Target", targetLink(r, view.env)],
    [kindLabel(r.kind), cell(r.kind)],
    ["Flow", cell(r.flow)],
    ["Outcome", outcomeText(r)],
    ["Reason", recordReason(r)],

    ["Exit code", cell(r.exitCode)],
    ["Attempt", cell(r.attempt)],
    ...recoveryRows(r),
    ...forkRows(r),
    ["Host", cell(r.host)],
    [VENUE_LABEL, cell(r.backend)],
    ["Its host needs", neededText(r)],
    ["Egress proxy", egressProxyText(r)],
    ...skipRows(r, view),

    ["Project", cell(r.project)],
    ["Council", councilLink(r)],
    ["Let go on by", letGoOnBy(view)],

    ["Provider and model", [r.provider, r.model].filter(Boolean).join(" / ") || "-"],
    ["Model role", typeof r.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(r.modelRole) ? r.modelRole : null],
    ["Model roles", roleChoiceText(r)],
    ["Agent refusals", modelRolesTelemetryOf(r.modelRoles)?.refusals.length || null],
    ["Model choice", modelChoiceSentence(r)],
    ["Provider failure", providerFailureSentence(r.providerFailure)],
    ["Provider reset", providerFailureOf(r.providerFailure)?.resetAt !== undefined ? exactTimeHtml(r.providerFailure.resetAt) : null],
    // Issue #1456: a run with no turn limit reads its turns as taken, never "of" a number, and says No limit.
    ["Turns", `${cell(r.turns)}${Number.isSafeInteger(r.maxTurns) ? ` of ${r.maxTurns}` : isNoLimit(r.maxTurns) ? ", No limit" : ""}`],
    // Not for a run with no turn limit (issue #1456): a job image from before it watched the number that stands for none.
    ["Turn warning", isNoLimit(r.maxTurns) ? null : limitWarningText(r.tokens?.turnsWarned, "turn limit")],
    ["Trigger", r.triggerIndex !== null && r.triggerIndex !== undefined ? html`<a href="${hrefOf("config")}">row ${r.triggerIndex + 1}</a> (${cell(r.triggerType)})${triggerMatchWords(view)}` : "-"],
    ["MCP", triggerServersRow(view, r)],
    ["Replica", Number.isInteger(r.replica) ? html`${r.replica} of ${cell(r.replicas)}${view.data?.siblings?.length ? html` · ${view.data.siblings.map((s) => html`${runLink(s.jobId)} ${ui.outcomeBadge(s.outcome, recordReason(s))} `)}` : null}` : null],
    // The clock and not an age (issue #1325): three ages of one run all read "4h ago", and a phone has no hover to tell them apart.
    ["Queued", Number.isFinite(msOf(r.queuedAt)) ? clockHtml(msOf(r.queuedAt), view.now) : null],
    ["Wait for a slot", Number.isFinite(msOf(r.queuedAt)) && Number.isFinite(started) ? ageText(started - msOf(r.queuedAt)) : null],
    ["Stalled re-pick", r.stalledRepick ? "This job was re-picked after its worker stopped reporting." : null],
    ["Started", clockHtml(started, view.now)],
    ["Ended", clockHtml(ended, view.now)],
    ["Took", Number.isFinite(started) && Number.isFinite(ended) ? ageText(ended - started) : "-"],
    ["Read from", source === "host" ? "the worker holding this run" : source === "mirror" ? "the fleet's run mirror" : "this host's run history"],
  ])}`;
});

/** A whole count of micro-dollars, or null: the shape of every issue #985 amount the record carries. */
const microsOf = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * The cap's own facts on the run page (issue #985), from a capped run's `tokens` and its `costRefusal`: what the cap
 * charged (the run and its subprocesses, which can be far above `Cost`), the part of it above pi's price, the calls that
 * waited for room, whether the warning at 70% was queued, and the numbers the first refusal judged. Each row only when its
 * key is there and well formed, so a run with no cap, or from before these keys, renders as it did. Numbers and fixed
 * words only. Not floor counters: no settlement reads them (costs.mjs).
 */
function capChargeRows(r) {
  const t = r.tokens ?? null;
  const charged = microsOf(t?.costChargedMicros);
  const lifted = microsOf(t?.costLiftedMicros);
  const waited = microsOf(t?.costWaited);
  const n = r.costRefusal ?? null;
  const parts = n && typeof n === "object" ? [n.spentMicros, n.inflightMicros, n.externalMicros, n.boundMicros].map(microsOf) : [];
  const refusal = parts.length === 4 && parts.every((part) => part !== null) ? parts : null;
  const sum = refusal ? refusal.reduce((a, b) => a + b, 0) : null;
  return [
    ["Charged against the cap", charged !== null ? `${usdText(charged)}, this run and its subprocesses` : null],
    ["Above pi's price", lifted !== null ? (lifted > 0 ? `${usdText(lifted)}: calls charged their most (failed or cut after they started, with broken usage, without a price, or a provider's forward) or the long-context rate` : usdText(0)) : null],
    ["Calls that waited", waited !== null ? `${count(waited)} waited for room under the cap` : null],
    ["Cost warning", t?.costWarned === 1 ? "queued for the agent at 70% of the cap" : t?.costWarned === 0 ? "not queued" : null],
    ["Refused at", refusal && Number.isSafeInteger(sum) ? `${usdText(refusal[0])} spent + ${usdText(refusal[1])} held by calls in flight + ${usdText(refusal[2])} elsewhere in the job + ${usdText(refusal[3])} for the refused call = ${usdText(sum)}, against the ${usdText(capMicrosOf(r))} cap` : null],
  ];
}

/** US dollars as whole micro-dollars, rounded to the nearest, or null for a value that is not an amount. */
const dollarsToMicros = (usd) => (typeof usd === "number" && Number.isFinite(usd) && usd >= 0 && Number.isSafeInteger(Math.round(usd * 1e6)) ? Math.round(usd * 1e6) : null);

/**
 * What the job cap's meter plots (issue #1008's console part): what the cap CHARGED, `costChargedMicros` (the run and its
 * subprocesses, issue #985), where the record carries it, else the recorded `tokens.cost`, which is what an image from
 * before those keys counted against the cap. Never the run's billed or list price: a run stopped at $141.70 charged once
 * read 25% of its $150 cap here, because the meter plotted the recorded cost. Null when neither is an amount.
 */
export function capChargeMicros(r) {
  const t = r?.tokens ?? null;
  return microsOf(t?.costChargedMicros) ?? dollarsToMicros(t?.cost);
}

/**
 * Billed and notional apart (issue #1008), from a record that names its notional providers AND carries
 * `tokens.costNotional` (`recordNotionalProviders`), split the worker's way (`recordNotionalMicros`, the same split the
 * Cost row's typed cost makes, ledger or none): what was billed (`cost` less `costNotional`, what the worker settled the
 * dollar windows to), and the list price of the subscription calls nobody was billed for, with the providers. And the
 * trigger's list-price allowance (`allowanceMicros`) against that list price, rounded up as the allowance guard reads it,
 * whenever the record carries one. No row for any other record, so a run without a subscription renders as it did.
 * The list price is named by its basis (issue #1397, notional-basis.mjs): a Google AI Ultra plan's calls are counted at
 * the Gemini API list price. Numbers, fixed words and closed-enum providers only.
 */
export function notionalRows(r) {
  const t = r?.tokens ?? null;
  const providers = recordNotionalProviders(r);
  const split = providers ? recordNotionalMicros(r) : null;
  const allowance = microsOf(t?.allowanceMicros);
  const used = typeof t?.costNotional === "number" && Number.isFinite(t.costNotional) && t.costNotional >= 0 && Number.isSafeInteger(Math.ceil(t.costNotional * 1e6)) ? Math.ceil(t.costNotional * 1e6) : null;
  // Issue #1397: a plan's calls are counted at their Gemini API twin's list price, and the basis says so.
  const basis = notionalBasisText(providers ?? []);
  return [
    ["Billed", split ? `${usdText(split.billedMicros)}: the calls the job cap and the dollar windows count` : null],
    ["Notional", split ? `${usdText(split.notionalMicros)} at ${basis} on ${[...providers].join(" and ")}'s subscription: not billed, so no cap or dollar window counts it` : null],
    ["Subscription allowance", allowance !== null ? (used !== null ? `${usdText(used)} of ${usdText(allowance)} at ${basis}${allowance > 0 ? ` (${Math.floor((100 * used) / allowance)}%)` : ""}` : `${usdText(allowance)} at ${basis}; what was used is not recorded`) : null],
  ];
}

/**
 * A floor counter's cell, the cost card's "Cost unreported" and the Model usage card's "Unpriced calls" (issue #1058):
 * the count, and when the record says some of those calls were on a subscription with no paid extra usage
 * (`notionalFloorPart`, the cost fold's reading), how many were billed and how many were not. Only the billed ones keep
 * the dollar windows at the whole hold. The count as it is otherwise, so a record without the part renders as it did.
 * Numbers and fixed words only.
 */
export function floorCountText(t, key) {
  const value = t?.[key];
  const notional = notionalFloorPart(t, key);
  if (notional === null || notional === 0) return value;
  return `${count(value - notional)} billed, ${count(notional)} on a subscription (not billed)`;
}

/** Dollar windows have no soft hold; these are settlement facts, never a promise to spend again. */
export function settlementText(basis) {
  return ({ metered: "settled from the reported model cost", floor: "the window keeps the whole hold because the full cost was not known", refunded: "the hold was released before the run spent", unreserved: "no dollar hold was reserved" })[basis] ?? "no settlement explanation was recorded";
}

export const runCostPanel = withRun("Tokens and dollars", (r, view) => {
  const t = r.tokens ?? null;
  const d = r.dollars ?? null;
  const subscriptions = Array.isArray(view.data.subscriptions) ? view.data.subscriptions : [];
  const cost = runCost(r, subscriptions);
  const attempts = view.data?.recoveryRuns ?? [];
  const holds = Array.isArray(view.data?.runHolds) ? view.data.runHolds : [];
  const billingLine = drawnRunBillingLine(r, cost, capMicrosOf(r), subscriptions);
  return html`${attempts.length > 1 || holds.length ? html`<h3>Each attempt</h3>${attempts.map((a) => html`<p>${runLink(a.jobId)}: ${costText(runCost(a, subscriptions))}${a.dollars ? `; ${usdText(a.dollars.settledMicros)} settled` : ""}.</p>`)}${holds.map((h) => html`<p>Container attempt ${h.seq}: ${usdText(h.amountMicros)} ${h.state === "held" ? "held while it runs" : h.state === "settled-crashed" ? "settled at the whole hold after it was lost" : h.state}.</p>`)}<p>A durable run can hold up to ${(2 + RECOVERY_CAP)} per-job caps: two queue attempts and ${RECOVERY_CAP} recoveries. Each settles on its own.</p>` : null}${capMicrosOf(r) > 0 && cost && capChargeMicros(r) !== null ? ui.meter({ value: capChargeMicros(r), max: capMicrosOf(r), label: "Job cap (dollars)" }) : null}${facts([
    ...(billingLine ? [["Model and billing", billingLine]] : []),
    ["Cost", costText(cost)],
    ["Cost class", cost ? `${cost.class}${cost.floor ? " (a floor: the meter could not see all of it)" : ""}` : "not metered"],
    ["Input tokens", t ? count(t.input) : "-"],
    ["Output tokens", t ? count(t.output) : "-"],
    ["Total tokens", t ? count(t.total) : "-"],
    ["Model calls", t ? cell(t.calls) : "-"],
    ...notionalRows(r),
    ["Job cap", usdText(capMicrosOf(r))],
    ...capChargeRows(r),
    ["Reserved", d ? usdText(d.reservedMicros) : "no dollar window applied"],
    ["Settled", d && d.settledMicros !== null && d.settledMicros !== undefined ? `${usdText(d.settledMicros)}: ${settlementText(d.basis)}` : null],
    ["Released at the end", d && Number.isFinite(d.reservedMicros) && Number.isFinite(d.settledMicros) ? usdText(Math.max(0, d.reservedMicros - d.settledMicros)) : null],
    ["Token split", t && (t.rootTotal != null || t.otherTotal != null || t.childTotal != null) ? `${count(t.rootTotal ?? 0)} this run, ${count(t.otherTotal ?? 0)} other sessions, ${count(t.childTotal ?? 0)} subprocesses` : null],
    ["Unmetered children", t?.unmeteredChildren],
    ["Cost unreported", floorCountText(t, "costUnreported")],
    ["Model window", d?.modelBasis ? settlementText(d.modelBasis) : null],
  ])}`;
});

/** Bytes as MiB. */
const mib = (bytes) => (Number.isFinite(bytes) ? `${count(bytes / (1024 * 1024))} MiB` : "-");

/**
 * Whether the warning at 70% of a limit was queued (issue #1055, the record's `tokens.turnsWarned` and
 * `tokens.timeWarned`), in fixed words, or null for a record without the key: a run that did not watch that limit, or
 * one from before it, renders as it did.
 */
function limitWarningText(value, limit) {
  return value === 1 ? `queued for the agent at 70% of the ${limit}` : value === 0 ? "not queued" : null;
}

/** Why a run kept the 30-minute limit (issue #888, the record's `limits.why` and `limits.unavailable`), in words. */
const LIMITS_WHY_WORDS = Object.freeze({ image: "its job image does not declare idleWatch", subscription: "it signed in to its model with a subscription", "forge-token": "its GitHub token comes from an App and lives an hour" });
const LIMITS_UNAVAILABLE_WORDS = Object.freeze({ "venue-copies": "its venue has no channel for the activity counters", "no-capability": "its image cannot sign the counters on this venue", "no-exit-key": "it had no exit key to sign the counters with", "no-transcript": "it had no transcript folder for the counters" });

/** The record's `limits` in one line (issue #888), or null for a record without it. */
function limitsText(l) {
  if (!l || typeof l !== "object") return null;
  const minutes = (n) => (Number.isSafeInteger(n) ? `${n} min` : "?");
  const parts = [`idle ${minutes(l.idleMinutes)}`, `stall ${l.stallMinutes === 0 ? "off" : minutes(l.stallMinutes)}`, l.maxMinutes ? `ceiling ${minutes(l.maxMinutes)}` : "no ceiling"];
  const reason = LIMITS_WHY_WORDS[l.why] ?? LIMITS_UNAVAILABLE_WORDS[l.unavailable] ?? null;
  const basis = l.basis === "activity" ? "stopped only when idle, stalled or at the ceiling" : `kept the 30-minute limit${reason ? ` because ${reason}` : ""}`;
  return `${parts.join(", ")}; ${basis}`;
}

export const runResources = withRun("Resources", (r) => {
  const x = r.resources ?? null;
  const size = r.size ?? null;
  return html`${x && size?.memMiB > 0 ? ui.meter({ value: x.memPeak, max: size.memMiB * 1024 * 1024, label: "Peak memory against size given" }) : null}${facts([
    ["Size given", size ? `${count(size.memMiB)} MiB, ${Number.isSafeInteger(size.cpuCenti) && size.cpuCenti >= 0 ? coresText(size.cpuCenti) : "- cores"} (${cell(size.source)})` : "-"],
    ["Peak memory", x ? mib(x.memPeak) : "not reported"],
    ["Out-of-memory kills", x ? cell(x.oomKills) : null],
    ["CPU time", x && Number.isFinite(x.cpuUsec) ? `${(x.cpuUsec / 1e6).toFixed(1)} s` : null],
    ["Throttled", x && Number.isFinite(x.throttledUsec) ? `${(x.throttledUsec / 1e6).toFixed(1)} s` : null],
    ["Peak processes", x ? cell(x.pidsPeak) : null],
    ["Peak swap", x?.swapPeak != null ? mib(x.swapPeak) : null],
    ["Memory pressure", x ? `${(x.memSomeUsec ?? 0) / 1e6} s some, ${(x.memFullUsec ?? 0) / 1e6} s full` : null],
    ["Throttled periods", x?.throttledPeriods],
    ["Limits", limitsText(r.limits)],
    ["Time warning", limitWarningText(r.tokens?.timeWarned, "time limit")],
    ["Last step seen", r.limits?.lastStepAt ? timeHtml(msOf(r.limits.lastStepAt)) : null],
    ["Last activity seen", r.limits?.lastActivityAt ? timeHtml(msOf(r.limits.lastActivityAt)) : null],
    ["Host offered at admission", r.capacity ? `${r.capacity.slots ?? "?"} slots, ${r.capacity.memMiB ?? "?"} MiB, ${r.capacity.cpuCenti === "off" ? "CPU budget off" : r.capacity.cpuCenti != null ? coresText(r.capacity.cpuCenti) : "CPU budget unknown"}; ${r.capacity.cpus ?? "?"} physical CPUs` : null],
  ])}`;
});

export const runSession = withRun("Session and plan", (r) => {
  const s = r.session ?? null;
  const p = r.plan ?? null;
  return facts([
    ["Session", s ? (s.resumed ? "resumed" : `fresh${typeof s.reason === "string" ? `: ${nestedText("session.reason", s.reason)}` : ""}`) : "this trigger keeps no session"],
    ["Kept", sessionSavedOf(r) ? `for the next run on ${r.target ?? "this target"}` : null],
    ["Transcript", s && Number.isFinite(s.bytes) ? `${count(s.bytes / 1024)} KB in the session store` : null],
    ["Plan", p ? `${cell(p.outcome)}${p.clamped ? ", clamped" : ""}${typeof p.reason === "string" && p.reason !== "" ? `: ${nestedText("plan.reason", p.reason)}` : ""}` : "none"],
    ["Plan id", p?.planId ? html`<span class="mono">${p.planId}</span>` : null],
    // Issue #1254: a roadmap job's update, only on its own run: what of it applied, and why not when it did not.
    ...(r.roadmapUpdate ? [["Roadmap", roadmapUpdateText(r.roadmapUpdate)]] : []),
    ...(typeof r.roadmapUpdate?.id === "string" ? [["Roadmap id", html`<span class="mono">${r.roadmapUpdate.id}</span>`]] : []),
  ]);
});

/**
 * A roadmap job's update as one line (issue #1254): its project and outcome, the counts, and a refusal's reason with the
 * field and rule it broke. Every part is a closed word, an id or a count (the record's `roadmapUpdate`).
 */
export function roadmapUpdateText(u) {
  const counts = [
    Number.isSafeInteger(u.applied) ? `${count(u.applied)} applied` : null,
    u.clamped === true ? "clamped" : null,
    Number.isSafeInteger(u.proposed) ? `${count(u.proposed)} proposed` : null,
    Number.isSafeInteger(u.requests) && u.requests > 0 ? `${count(u.requests)} waiting for you` : null,
  ].filter(Boolean);
  const broke = typeof u.field === "string" ? ` The field ${u.field} broke ${typeof u.rule === "string" ? `the ${u.rule} rule` : "a rule"}.` : "";
  const why = typeof u.reason === "string" ? ` (${u.reason}): ${nestedText("roadmapUpdate.reason", u.reason)}${broke}` : "";
  return `project ${u.project}, ${u.outcome}${why}${counts.length > 0 ? `${why ? " " : ", "}${counts.join(", ")}` : ""}`;
}

/**
 * What the search for a run's children found when it lists none: "No child run among the N newest runs." for a search
 * that read every page it asked for, and for one that did not (`childrenIncomplete`, issue #962: a page that could not
 * be read, or one read without the other hosts' runs) that it was incomplete, never a count of the runs it did not read.
 */
export function childSearchText(data, { found = 0 } = {}) {
  const searched = count(data?.childrenSearched ?? 0);
  if (data?.childrenIncomplete) return found > 0 ? `The search for child runs was incomplete: part of the run history could not be read, so there may be more than these. ${searched} ${data.childrenSearched === 1 ? "run was" : "runs were"} searched.` : `The search for child runs was incomplete: part of the run history could not be read, so whether this run has child runs is not known. ${searched} ${data.childrenSearched === 1 ? "run was" : "runs were"} searched.`;
  return found > 0 ? null : `No child run among the ${searched} newest runs.`;
}

export const runChain = withRun("Chain", (r, view) => {
  const kids = Array.isArray(view.data?.children) ? view.data.children : [];
  const searchText = childSearchText(view.data, { found: kids.length });
  if (!r.parentJobId && kids.length === 0 && !(r.chainRefused > 0)) return ui.collapsed({ icon: "chain", title: view.data?.childrenIncomplete ? "No parent run; child runs not known" : "No parent or child runs", body: searchText });
  return html`${facts([
    ["Parent", r.parentJobId ? runLink(r.parentJobId) : "none"],
    ["Depth", cell(r.chainDepth)],
    ["Refused chain requests", `${cell(r.chainRefused)}; a job may queue at most ${view.data?.chainMaxPerJob ?? CHAIN_MAX_PER_JOB_DEFAULT} (PI_CHAIN_MAX_PER_JOB)`],
  ])}<h3>Children</h3>${kids.length === 0 ? null : html`<ul class="plain">${kids.map((k) => html`<li>${runLink(k.jobId)} ${outcomeText(k)}</li>`)}</ul>`}${searchText === null ? null : html`<p class="note">${searchText}</p>`}`;
});

/** The elapsed run time, with fixed-width components so updates do not move the card. */
export function timecode(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

/** The Waitlists' Cancel for a run in line, on its own page too: the same act, and the same rule for which jobs take it. */
function waitingCancel(view) {
  const row = recordOf(view) || !canAct(view) ? null : (Array.isArray(view.data?.waiting?.rows) ? view.data.waiting.rows : []).find((x) => x?.jobId === view.query?.id) ?? null;
  return row === null || !cancellable(row) ? null : ui.actForm({ action: "cancel-queued", hidden: [["jobId", String(row.jobId)], ["queue", row.queue]], label: "Cancel run", kind: ["sm", "danger"], icon: "cancel" });
}

/** The title's changing line also carries its status and the active run's destructive preview. */
export function runHeadline(view) {
  const r = recordOf(view), a = view.data?.activeRun;
  const chat = view.data?.chat;
  const recovering = r?.reason === "recovery-enqueued" && (chat?.activeJobId || chat?.queuedJobId);
  const active = chat?.jobState === "active" || runningWithoutRecord(view);
  // Issue #1422: a failed attempt whose machine lost it is no end yet: it runs once more, unless a person cancels it.
  const waits = r?.outcome === "failed" && HOST_FAULT_CAUSES.includes(r.hostWait) && chat?.jobState !== "active" && !QUEUED_STATES.includes(chat?.jobState);
  const badge = waits ? ui.badge("attention", "Waits for its machine") : recovering ? ui.badge("running", "Recovering") : r ? outcomeNote(r) !== null ? ui.badge("attention", outcomeNote(r)) : ui.outcomeBadge(r.outcome, recordReason(r)) : ui.badge(active ? "running" : "idle", active ? "Running" : QUEUED_STATES.includes(chat?.jobState) ? "Queued" : "Unknown");
  const facts = r ?? a ?? {};
  const cancel = canAct(view) && chat?.jobState === "active" && RUN_ID_RE.test(view.query?.id ?? "") ? ui.actForm({ action: "cancel-active", hidden: [["jobId", view.query.id]], label: "Cancel run", kind: ["sm", "danger"], icon: "cancel" })
    : canAct(view) && waits && RUN_ID_RE.test(r.jobId ?? "") ? ui.actForm({ action: "cancel-queued", hidden: [["jobId", r.jobId]], label: "Cancel", kind: ["sm", "danger"], icon: "cancel" }) : waitingCancel(view);
  return html`${badge} ${facts.project ? ui.ptag(facts.project) : null} ${facts.target ? targetLink(facts, view.env) : null} ${facts.flow ?? ""} ${facts.host ? `on ${facts.host}` : ""} ${facts.endedAt ? timeHtml(msOf(facts.endedAt)) : facts.startedAt ? timeHtml(msOf(facts.startedAt)) : null}${cancel}`;
}

/** Issue #1240: for a run that was a council's, its council's own page, where its votes and their count are; null for any other. */
const COUNCIL_VOTES = "Its votes and the count";
const councilHrefOf = (r) => (COUNCIL_ID_RE.test(r?.council?.id ?? "") && typeof r.project === "string" && r.project !== "" ? councilHref(r.project, r.council.id) : null);
const councilLink = (r) => (councilHrefOf(r) === null ? null : html`<a class="link" href="${councilHrefOf(r)}">${COUNCIL_VOTES}</a>`);

/** Issue #1241: the council whose settle let this run go on with nobody asked, and a person's no to it; null for every other run. */
function letGoOnBy(view) {
  const r = recordOf(view);
  const c = view.data?.runCouncil ?? null;
  if (c === null) return r?.startedBy === "council" ? "its project's council: no person answered" : null;
  return html`<a class="link" href="${councilHref(c.project, c.id)}">${c.project}'s council</a>: ${c.members.length} of ${c.members.length} chose ${choiceHtml(c) ?? "the same"}, and no person answered${c.person === null ? null : `. A person said no to it: they ${saidNoText(c)}`}`;
}

/** The same at the top of the page of a run that waits or works, which is while a no still stops something, with how a person says it. */
function letGoOnHtml(view) {
  const c = view.data?.runCouncil ?? null;
  if (recordOf(view) || c === null) return null;
  if (c.person !== null) return html`<p>${c.project}'s council let it go on, and a person said no to it: they ${saidNoText(c)}.</p>`;
  const n = c.members.length;
  return html`<p><a class="link" href="${councilHref(c.project, c.id)}">${c.project}'s council</a> let it go on, with nobody asked: ${n} of ${n} chose ${choiceHtml(c) ?? "the same"}. ${sayNoText(view, c, { it: "it", state: view.data?.chat?.jobState !== "active" && !view.data?.activeRun ? "waits" : "works" })}</p>`;
}

export function runSummary(view) {
  if (recordOf(view)) {
    if (fromNewerRelease(recordOf(view))) return newerSummary(recordOf(view), view.data?.run?.source, view.now);
    if (refusedBeforeStart(recordOf(view))) return titled("Run", facts([["Job", recordOf(view).jobId], ["Target", targetLink(recordOf(view), view.env)], ["Project", recordOf(view).project], ["Council", councilLink(recordOf(view))], ["Host", recordOf(view).host], [VENUE_LABEL, recordOf(view).backend], ["Its host needs", neededText(recordOf(view))]]));
    return recordSummary(view);
  }
  const a = view.data?.activeRun;
  if (!a) return html``;
  return titled("Run", facts([["Target", targetLink(a, view.env)], ["Project", a.project], ["Let go on by", letGoOnBy(view)], ["Flow", a.flow], ["Host", a.host], [VENUE_LABEL, a.backend], ["Provider and model", [a.provider, a.model].filter(Boolean).join(" / ")], ["Queue", a.queue], ["Queued", clockHtml(msOf(a.queuedAt), view.now)], ["Started", clockHtml(msOf(a.startedAt), view.now)]]));
}

/** Where a used skill came from, as the Used line says it. */
const USED_TIER_WORDS = Object.freeze({ package: "a staged package", repository: "the repository", trigger: "the trigger's skills folder", overlay: "the host's overlay", other: "elsewhere" });

/**
 * Issue #1201: the Loaded card's Used line, an operator's alone: the skills the agent read, from the run's tool log
 * (`INT-RUN-TOOL-LOG-KEY`), each with where it came from and the flow's marked; "none" when the runner said it read none;
 * "not known" when its job image does not say (an image from before this writes no word of it), the log was not kept (the
 * live transcript off, or past its lifetime), or could not be read. A repository's names included, as an operator reads
 * them in the transcript; a viewer's card keeps the counts it had.
 */
export function skillsUsedRow(log, flow = null) {
  const row = (value, more = null) => ({ icon: "skill", label: "Used", value, more });
  if (log === undefined || log === null || log.continues === true) return null;
  if (log.unreachable) return row("not known", "which skills it used could not be read");
  const skills = Array.isArray(log.skills) ? log.skills : [];
  if (log.absent === true || (log.skillsReported !== true && skills.length === 0)) return row("not known", "its job image does not say which skills a run used, or its live transcript was off");
  if (skills.length === 0) return row("none", "the agent read no skill's file");
  const parts = [];
  skills.forEach((k, i) => {
    if (i > 0) parts.push(", ");
    parts.push({ code: k.name }, ` from ${USED_TIER_WORDS[k.tier] ?? "elsewhere"}`);
    if (typeof flow === "string" && k.name === flow) parts.push({ b: " (its flow)" });
  });
  return row(parts, "each skill whose file the agent read");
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

/**
 * Issue #1201: the run's last failed tool calls, kept beside the record (`INT-RUN-TOOL-LOG-KEY`), for an operator once
 * the live transcript is gone, so a run page next week still says which call failed and what it asked. Each call's tool,
 * its short line and its error's head and tail, escaped, and when it failed. Nothing for a viewer or an agent, whose page
 * data never holds it, and nothing when the log keeps no call.
 */
function failedCallsKept(view) {
  const log = view.role === "operator" ? view.data?.toolLog : null;
  if (log?.unreachable) return html`<p class="muted">Its failed tool calls could not be read.</p>`;
  if (!Array.isArray(log?.calls) || log.calls.length === 0) return null;
  const more = log.failed > log.calls.length ? ` of ${log.failed}` : "";
  return html`<p><b>Failed tool calls.</b> Kept with the run after its transcript: the last ${log.calls.length}${more}.</p><ol class="tx run-failed-calls">${log.calls.map((c) => html`<li class="tx__e tx__e--error"><span class="tx__k">${ui.icon("failed", { size: "sm" })}tool call <span class="code">${c.tool}</span></span><div class="tx__b">${c.line ? html`<p class="tx__line">${c.line}</p>` : null}${c.error ? html`<pre>${preText(c.error)}</pre>` : html`<p class="muted">Its error was not kept.</p>`}</div>${Number.isSafeInteger(c.at) ? html`<span class="tx__t">${exactTimeHtml(c.at)}</span>` : null}</li>`)}</ol>`;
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

export function runSecrets(view) {
  const r = recordOf(view);
  if (!r || (!recordBundle(r) && !recordSecretsProfile(r))) return html``;
  const got = recordBundle(r), b = got?.bundle;
  const names = (b?.variables ?? []).filter((name) => !b.shadowed.includes(name));
  return titled("Secrets", html`${facts([["Secrets profile", recordSecretsProfile(r)], ...bundleRows(r)])}${Array.isArray(names) && names.length ? html`<p>${names.map((name) => ui.chip(`${name}${Array.isArray(b.placeholderNames) ? b.placeholderNames.includes(name) ? " (placeholder)" : " (value)" : ""}`))}</p>` : null}${b?.shadowed?.length ? html`<p>The trigger's value won; the bundle's was not passed: ${b.shadowed.join(", ")}.</p>` : null}<p class="card__sub">Names only: no secret value reaches a log, a record or this page.</p>`);
}

/**
 * Where the run's main model got its credential (issue #998), from the record's `mainCredential` (the worker's closed word
 * and, for a declared key, its variable's name, never a value), or null for a record without one: a run refused before
 * its container, or one an earlier release wrote. A declared key is named by what declared it, the record's purpose
 * telling an answer draft and a question grouping from a trigger's job.
 */
export function mainCredentialText(record) {
  const c = recordedMainCredential(record?.mainCredential);
  if (c === null) return null;
  if (c.source === "run-secret") {
    const owner = record.purpose === "answer-draft" ? "the answer rule's" : record.purpose === "zero-touch-grouping" ? "the zeroTouch block's" : "the trigger's";
    return `${owner} declared key${c.variable ? ` ${c.variable}` : ""}`;
  }
  return { "host-env": "the host's key", "pi-login": "the host's pi login", subscription: "a subscription connection", keyless: "no key (keyless)" }[c.source];
}

export function runModels(view) {
  const r = recordOf(view), u = r?.usage;
  // Issue #998: a run with no usage still says where its credential came from, when its record knows.
  const credential = r ? mainCredentialText(r) : null;
  if (hiddenRecord(view) || (!u && credential === null)) return html``;
  if (!u) return titled("Model usage", facts([["Credential", credential]]));
  // A damaged ledger row (not an object) is skipped, as the cost fold skips it (costs.mjs `hasLedger`).
  const models = Array.isArray(u.models) ? u.models.filter((m) => m !== null && typeof m === "object" && !Array.isArray(m)) : [];
  // Issue #1008: a row of a provider the record names notional is its list price, not billed, and says so.
  const notional = recordNotionalProviders(r);
  return titled("Model usage", html`${table("Model usage", ["Provider", "Model", "Calls", "Input", "Output", "Cost"], models.map((m) => html`<tr><td>${m.provider}</td><td>${m.model}</td><td>${count(m.calls)}</td><td>${count(m.input)}</td><td>${count(m.output)}</td><td>${usdText(Number.isFinite(m.cost) ? Math.round(m.cost * 1e6) : null)}${notional?.has(m.provider) ? " notional" : ""}</td></tr>`), "No per-model usage was recorded.")}${facts([["Credential", credential], ["Cache reads", models.reduce((n, m) => n + (m.cacheRead ?? 0), 0)], ["Cache writes", models.reduce((n, m) => n + (m.cacheWrite ?? 0) + (m.cacheWrite1h ?? 0), 0)], ["Unpriced calls", floorCountText(r.tokens, "unpriced")], ["No model resolved", r.tokens?.unresolved]])}<p>Priced by pi-ai ${u.piAi ?? "unknown"} at stream time.</p>`);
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
  else if (n === 0 && v.verdict === "reject" && !(v.yours > 0)) state(ui.mark(), REVIEW_WORDS.noneTitle, REVIEW_WORDS.none);
  if (went?.word === "back") state(ui.mark("fix"), REVIEW_WORDS.backTitle, operator ? `Its ${findingsCount(n)} ${REVIEW_WORDS.backToPi}: round ${went.try} of ${went.of}.` : `Rejected, ${findingsCount(n)}, round ${went.try} of ${went.of}.`);
  else if (went?.word === "twice") {
    // Issue #1568: how the task ends is asked on its own page, once, with everything that is left.
    const acts = operator && canAct(view) && followUpAsksEnd(r.followUps) ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("task", { item: r.item })}#p-wt-ask`, kind: ["sm"], icon: "chev-r", label: END_WORDS.choose })}</div>` : null;
    state(ui.mark("fix"), operator ? REVIEW_WORDS.twiceTitle : REVIEW_WORDS.twiceTitleViewer, operator ? REVIEW_WORDS.twice : REVIEW_WORDS.twiceViewer, acts);
  }
  // Issue #1573: a rejection that goes nowhere says why, and a test only a person can do says whether that person was asked.
  // A review that another came after says what it asked itself: where the task went since is the newer one's to say.
  const newest = (Array.isArray(r.verdicts) ? r.verdicts : []).at(-1) === v;
  const stays = newest ? rejectionStays(v, r.followUps, t) : null;
  if (stays !== null) state(ui.mark("fix"), REVIEW_WORDS.staysTitle, `${capitalised([...testsSaid({ missing: v.missing }), stays].join("; "))}. ${REVIEW_WORDS.stays}`);
  if (v.yours > 0) state(ui.mark("todo"), capitalised(yoursCount(v)), `${capitalised(askedSaid(v, newest ? r.followUps ?? null : undefined).replace(/^(?:and|but) /, ""))}.`);
  // Each a state of its own across the card, not the card's grid of other tasks' states.
  const lines = states.length === 0 ? null : states.length === 1 ? states : html`<div class="wf-stack">${states}</div>`;
  // A viewer reads the word and how many, never a key or a line (the card's As a viewer).
  const found = n === null || n + (v.yours ?? 0) === 0 ? null : operator ? html`<h3 class="wf-h3">${n === 0 ? REVIEW_WORDS.yoursFound : REVIEW_WORDS.found} · ${count(n === 0 ? v.yours : n)}</h3>${foundBody(view.data?.workFindings, v, operator)}` : went?.word === "back" ? null : html`<p class="wf-say"><span>${verdictWord(v).charAt(0).toUpperCase()}${verdictWord(v).slice(1)}, ${foundCount(v)}. ${REVIEW_WORDS.viewerFound}</span></p>`;
  // Under a grant the review is the grant's too, which its Merging tab draws.
  const merging = Number.isSafeInteger(t?.index) ? hrefOf("trigger-merging", { index: t.index }) : null;
  const foot = html`<p class="wf-sys__l">${operator ? REVIEW_WORDS.foot : REVIEW_WORDS.footViewer}${v.by === "grant" ? html` ${REVIEW_WORDS.grant} ${merging === null ? "merge grant" : html`<a class="link" href="${merging}">merge grant</a>`}.` : null}</p>`;
  return card(html`<dl class="wf-props">${rows.map(([k, value]) => html`<div><dt>${k}</dt><dd>${value}</dd></div>`)}</dl>${lines}${found}${foot}`);
}

// ---- artifacts (issue #920) ------------------------------------------------------------------------------------------

/** The states the Artifacts panel draws, in docs/console.md's order (console-doc-tables.test.mjs holds the table). */
export const ARTIFACT_STATES = Object.freeze(["kept", "dropped", "expired", "elsewhere", "unreadable"]);

/**
 * A file's own address on this console: the route looks the name up in the run's manifest and serves only that. `host`
 * only for a file another host keeps (issue #942), which the route then asks that host for.
 */
export function artifactHref(jobId, name, host = null) {
  return artifactFileHref({ id: jobId }, name, host);
}

/** One line per drop reason that happened, in the closed list's order. */
function droppedLines(dropped) {
  const rows = ARTIFACT_DROP_REASONS.filter((reason) => Number.isSafeInteger(dropped?.[reason]) && dropped[reason] > 0);
  if (rows.length === 0) return null;
  return html`<ul class="plain">${rows.map((reason) => html`<li>${count(dropped[reason])} not kept: ${ARTIFACT_DROP_TEXT[reason]}</li>`)}</ul>`;
}

/**
 * What a forge job left in /artifacts (issue #920, `REQ-FORGE-JOB-ARTIFACTS`): the files this host keeps, or since issue
 * #942 the host that ran the job keeps, each served by `/api/artifact` (an image drawn small and opened whole, text
 * opened as text, anything else downloaded), what was not kept and why, or why the files cannot be shown here. Shown to
 * viewers too (`RUN_VIEWER_PANELS`): the evidence is for a pull request's reviewer, who is often one. Nothing at all for
 * a run that kept and dropped nothing. The files the run's own request named (issue #1405) are an operator's: listed for
 * one after the rest, without Pin, and for anyone else only how many there are. Where that request could not be read,
 * every file is, and the card says that instead.
 */
export function runArtifacts(view) {
  // Not `withRun`: that draws the card whatever its body says, and a run with nothing kept must draw no card at all.
  const r = view.data?.run?.record;
  const a = view.data?.artifacts;
  if (!r || refusedBeforeStart(r) || !a || !ARTIFACT_STATES.includes(a.state)) return html``;
  return titled("Artifacts", artifactsBody(r, a, view));
}

/**
 * Why another host's files cannot be shown now (issue #942), by the reader's `why`: each says what is known and what
 * brings them back. A `why` this console does not know says only that they were not fetched.
 */
function elsewhereWhy(host, why) {
  if (why === "not-running") return html`${host} is not running now; its files show here once it runs again, until its retention removes them.`;
  if (why === "no-answer") return html`${host} did not answer in time, or runs an earlier version that cannot send files; reload to ask again.`;
  if (why === "busy") return html`${host} is busy sending other files; reload to ask again.`;
  return html`They could not be fetched from ${host}; reload to ask again.`;
}

function artifactsBody(r, a, view = null) {
  const kept = a.counts?.kept ?? 0;
  // The host that keeps the files, where it is not this console's (issue #942): the reader names it then alone.
  const host = typeof a.host === "string" && a.host !== "" ? a.host : null;
  if (a.state === "dropped") return html`<p>This run kept no file.</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "expired") return html`<p>The ${count(kept)} ${kept === 1 ? "file" : "files"} this run kept (${artifactSizeText(a.counts?.bytes)}) were removed after ${host === null ? "this host" : host}'s retention (PI_ARTIFACTS_RETENTION_DAYS).</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "elsewhere") return html`<p>Kept on ${a.host}: ${count(kept)} ${kept === 1 ? "file" : "files"}, ${artifactSizeText(a.counts?.bytes)}. ${elsewhereWhy(a.host, a.why)}</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "unreadable") return html`<p>The ${count(kept)} ${kept === 1 ? "file" : "files"} this run kept could not be read ${host === null ? "here" : html`on ${host}`}.</p>`;
  const operator = view?.role === "operator";
  const own = operator && Array.isArray(a.requestFiles) ? a.requestFiles : [];
  const ownMore = own.length > 0 ? 0 : a.requestCount ?? 0;
  const files = [...(Array.isArray(a.files) ? a.files : []), ...own];
  const rows = files.map((f) => {
    const href = artifactHref(r.jobId, f.name, host);
    const image = f.type.startsWith("image/");
    const text = f.type === "text/plain";
    // Issue #1192: text opens inside the console (`/runs/kept`), an HTML page in its sealed frame; an image opens whole in
    // its own tab; anything else is a download, as the route sends it.
    const link = text ? html`<a class="mono" href="${artifactPageHref({ id: r.jobId }, f.name, host)}">${f.name}</a>` : image ? html`<a class="mono" href="${href}" target="_blank" rel="noopener noreferrer">${f.name}</a>` : html`<a class="mono" href="${href}" download="${f.name}">${f.name}</a>`;
    // Issue #1192: Pin, or Pinned, beside the file, for the host that keeps it (`pinControl`).
    // Issue #1405: never beside one a request named, which a pin would show to every viewer.
    const pin = view === null || own.includes(f) ? null : pinControl(view, { kind: "run", host: host ?? r.host, subject: r.jobId, name: f.name });
    return [
      image ? html`${link}${pin === null ? null : html` ${pin}`}<br><a href="${href}" target="_blank" rel="noopener noreferrer"><img src="${href}" alt="${f.name}" width="240" loading="lazy"></a>` : html`${link}${pin === null ? null : html` ${pin}`}`,
      artifactSizeText(f.size),
      html`${image ? "image" : text ? (f.scrubbed ? "text, cleaned of the job's secrets" : "text") : "download"}${own.includes(f) ? (a.requestUnread === true ? ", operators only: this run's request could not be read" : ", part of its request: operators only") : ""}`,
    ];
  });
  const where = host === null ? "" : html` on ${host}`;
  const request = ownMore > 0 && a.requestUnread === true ? html`<p class="note">${count(ownMore)} ${ownMore === 1 ? "file is" : "files are"} for an operator only: this run's request could not be read, so which of them it shows is not known.</p>` : ownMore > 0 ? html`<p class="note">${count(ownMore)}${rows.length > 0 ? " more" : ""} ${ownMore === 1 ? "file is" : "files are"} part of this run's request, which only an operator sees.</p>` : null;
  return html`${rows.length > 0 || request === null ? ui.tbl({ label: "Files this run kept", heads: ["File", "Size", "Kind"], rows, stack: true }) : null}${request}${droppedLines(a.dropped)}${a.keepUntil ? html`<p class="note">Kept${where} until ${exactTimeHtml(msOf(a.keepUntil))}.</p>` : html`<p class="note">Kept${where} until ${host === null ? "this host" : host}'s retention removes them.</p>`}`;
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


/**
 * A run with No limit (issue #1456, the WorkRun card's `p-wr-nolimit`): its turns as taken and what it paid, then what could still
 * stop it, from its record: the deployment's cap for one run where the record holds one, the idle, stall and time limits it ran
 * under, a plan's window, and Stop. Drawn for a run whose record says its turns had no limit; a record holds no word for a lifted
 * dollar cap of its own, so a run that lifted only that reads the cap it ran under in its cost.
 */
export function runNoLimit(view) {
  const r = recordOf(view) ?? null;
  if (r === null) return null;
  // Either limit lifted (issue #1456): its turns (`maxTurns`), or its automation's own dollar cap (`maxCostUsd`, the record's word).
  const turns = isNoLimit(r.maxTurns);
  const dollars = isNoLimit(r.maxCostUsd);
  if (!turns && !dollars) return null;
  // The cap it was held to, as its cost card reads it: what it reserved, else the cap its exit line names. With its own cap lifted
  // that is the deployment's; otherwise it is the one it ran under, its automation's or the deployment's, and never named as either.
  const cap = capMicrosOf(r);
  const paid = Number.isFinite(r.tokens?.cost) ? `$${Number(r.tokens.cost).toFixed(2)}` : "not known";
  const limits = r.limits ?? {};
  const minutes = (n) => (n === 1 ? "1 minute" : `${n} minutes`);
  const capWords = cap === null ? "none, so dollars show with no cap beside them" : dollars ? `$${formatMicros(cap)} a run, the deployment's (PI_MAX_COST_USD): its own is lifted` : `$${formatMicros(cap)} a run`;
  const stops = [
    ...(turns ? [] : [["Its turn limit", Number.isSafeInteger(r.maxTurns) ? `${r.maxTurns} turns` : "the one it ran under"]]),
    ["The cap it ran under", capWords],
    ["The idle limit", `${Number.isSafeInteger(limits.idleMinutes) ? minutes(limits.idleMinutes) : "the deployment's"} with nothing done; the stall and time limits too, where they are set${Number.isSafeInteger(limits.stallMinutes) && limits.stallMinutes > 0 ? ` (a stall after ${minutes(limits.stallMinutes)})` : ""}${Number.isSafeInteger(limits.maxMinutes) ? ` (${minutes(limits.maxMinutes)} at most)` : ""}`],
    ["A plan's window", "for a run on a plan"],
    ["Stop", "a person's, at any time"],
  ];
  const turnsWords = `${cell(r.turns)}${turns ? ", No limit" : Number.isSafeInteger(r.maxTurns) ? ` of ${r.maxTurns}` : ""}`;
  return ui.card({ title: "A run with No limit", body: html`<dl class="wf-props"><div><dt>Turns</dt><dd>${turnsWords}</dd></div><div><dt>Paid</dt><dd>${paid}${dollars ? ", No limit of its own" : ""}</dd></div></dl><h3 class="wf-h4">${NO_LIMIT_WORDS.runTitle}</h3><ul class="ny__list">${stops.map(([b, rest]) => html`<li><b>${b}</b>: ${rest}</li>`)}</ul><p class="wf-sys__l">${NO_LIMIT_WORDS.lifts}</p>` });
}
