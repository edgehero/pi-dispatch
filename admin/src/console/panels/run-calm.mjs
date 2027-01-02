/**
 * A run and a run at work, drawn calm (issue #1713): the WorkRunCalm and WorkRunLiveCalm cards' panels, what a person reads first. An ended
 * run says what came out, how it looks, what pi did, what the review found and what it took; one that has not ended how far it is, what pi
 * does, what it changed so far and what it uses. Everything else is one press away: the last list names each part this run has, and a line
 * opens it (`runs-css.mjs`, `rg-part`). The parts are `run-ended.mjs`'s, `run-live.mjs`'s and `run-actions.mjs`'s, whole.
 *
 * A panel of the other state draws nothing, so a live update takes the page from one to the other. pi's own words are in the transcript
 * alone, never in a panel: where a card draws them (what it said last, the lines it changed) the panel holds an empty place that the
 * page's script fills from the operator's own stream (`fillRunSlots`).
 */
import { handledHere } from "../handled-part.mjs";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { recordedSkillSteps } from "@edgehero/pi-dispatch/skill-steps";
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { artifactPageHref } from "../../artifact-links.mjs";
import { isProgressSnapshot, progressAbsentText } from "../../read-model.mjs";
import { FORGE_LABELS, capitalised, outcomeWord, recordReason, shortRef } from "../../words.mjs";
import { endedBeforeContainer, outcomeBanner, outcomeNote } from "../../loaded-words.mjs";
import { leftNoChange } from "../../outcomes-view.mjs";
import { fromNewerRelease } from "../../newer-release.mjs";
import { stepLine, stepStates } from "../../skill-steps-words.mjs";
import { workItemOfRun, workMergeText } from "../../work-view.mjs";
import { isNoLimit } from "../../no-limit-words.mjs";
import { didBy, planUsedParts, refusedToolsText } from "../../run-agent.mjs";
import { runWhen, toldText } from "../../when-done.mjs";
import { missingHelpersOf } from "../../missing-helpers.mjs";
import { hrefOf } from "../addresses.mjs";
import { backOf } from "../away-rows.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { findingsFor, reviewOfAutomation, verdictOf } from "../review-part.mjs";
import { ageText, canAct, capMicrosOf, count, msOf, plural, runCost, usdText } from "./common.mjs";
import { operatorOf } from "./fleet-parts.mjs";
import { wfCard } from "./frame.mjs";
import { runRefusedHosts } from "./network-parts.mjs";
import { ageWords, hrefTo } from "./overview.mjs";
import { endedCallText } from "@edgehero/pi-dispatch/hung";
import { artifactHref, capChargeMicros, continuedAs, costParts, deliveryClause, endedWord, goesOn, hungHtml, loadedText, missingHelpersHtml, outcomeRows, relatedText, runCould, runEndedOutcome, runEndedProps, runKeptFiles, runNoLimit, runTerminal, tookText } from "./run-ended.mjs";
import { rerunRefusal, forkOffer, runActionsPanel, runInbox, runQuestion, waitsOnRecord } from "./run-actions.mjs";
import { requestOfRun } from "./request.mjs";
import { laterProgress, quietOf, recoveryKey, runAttempt, runCouldRead, runJourney, runLiveFacts, runLiveProgress, runMergeGate, runRecovery, runStateOf, runWorkspace, spentSoFar, standsStill, workingOn } from "./run-live.mjs";
import { COUNCIL_VOTES, councilHrefOf, fixActions, letPiGoOn, queuedChildrenHtml, reasonHtml, recordOf, runEnded, startedNowHtml, stepDuration } from "./run-parts.mjs";
import { runReview, runWork } from "./run.mjs";
import { triggerWords } from "./tasks.mjs";

const small = (text) => html`<p class="wf-sys__l">${text}</p>`;
/** Whether a part of the page draws anything for this run, so that no line leads to an empty one. */
const drawn = (part) => String(part ?? "").trim() !== "";
const overLink = (href, label) => html`<a class="link" href="${href}">${label}</a>`;

// ---- what came out ----------------------------------------------------------------------------------------------------

/** How an ended run ended, in one sentence of its own. */
const ENDED_SAYS = Object.freeze({ completed: "It is done", failed: "It failed", refused: "It was refused", cancelled: "It was cancelled" });

/** The first line of an ended run: where its change stands when it ended well, else how it ended. */
function outSays(view, r, clean) {
  if (r.purpose === "council") return clean ? "The council voted" : endedWord(r, view);
  const clause = clean ? deliveryClause(view) : null;
  // Under a merge grant pi-dispatch may merge it itself, so it is not said to wait for its reader.
  if (clause !== null) return clause === "its pull request waits for a merge" && operatorOf(view) && !view.data?.mergeGate ? "Its pull request waits for your merge" : capitalised(clause);
  if (outcomeNote(r) !== null) return outcomeNote(r);
  if (leftNoChange({ outcome: r.outcome, reason: recordReason(r) }, view.data?.outcome?.change)) return "It changed nothing";
  const { word } = outcomeWord(r.outcome, recordReason(r));
  return Object.hasOwn(ENDED_SAYS, word ?? "") ? ENDED_SAYS[word] : endedWord(r, view);
}

const reviewMark = (text) => (/^approved/.test(text) ? "ready" : /^(?:rejected|changes requested|gave no verdict)/.test(text) ? "fix" : null);

/**
 * What came out (the card's `p-wrnc-out`): where its change stands, or why it ended as it did and what to do, then its checks, its review
 * and whether it merges, a line each, and the one button. A record a newer release wrote has its Outcome here, whole.
 */
export function runOut(view) {
  if (!runEnded(view)) return html``;
  const r = recordOf(view);
  if (fromNewerRelease(r)) return runEndedOutcome(view);
  const operator = operatorOf(view), token = recordReason(r), said = token ? explainReason(token, { why: r.why }) : null, lacked = outcomeBanner(r);
  const clean = r.outcome === "completed" && token === null && lacked === null;
  const { pairs, pull, known, checks, review, after } = outcomeRows(view, r);
  const open = known && pull.pr.state === "open", merges = open ? workMergeText(view.data.work.record) : null;
  const verdict = drawn(runReview(view));
  const t = view.data?.trigger ?? null;
  // An automation with no review says where one is added, where its reader may.
  const add = open && review === "none" && operator && Number.isSafeInteger(t?.index) && reviewOfAutomation(t) === null ? hrefOf("trigger-merging", { index: t.index }) : null;
  const change = pull === null ? pairs.find(([k]) => k === "Change")?.[1] ?? null : null;
  const hosts = view.data?.refusals?.count ?? 0;
  const never = endedBeforeContainer(r), tools = refusedToolsText(r), hungCall = endedCallText(r.limits?.ended), gone = missingHelpersOf(r);
  const lines = ui.lineList([
    checks === null || never ? null : { mark: ui.mark(checks.mark), title: "Checks", small: checks.text, href: "#p-wr-outcome" },
    gone.length === 0 ? null : { mark: ui.mark(), title: `Went without ${gone.length === 1 ? "a helper" : plural(gone.length, "helper")}`, small: html`<span>${missingHelpersHtml(r, view)}</span>`, href: "#p-wr-outcome" },
    review === null || never ? null : { mark: ui.mark(reviewMark(review)), title: "Review", small: add === null ? review : "none: add one", href: add ?? (verdict ? "#p-wr-review" : "#p-wr-outcome") },
    merges === null ? null : { mark: ui.mark(merges === "cleanly" ? "ready" : merges === "a conflict" ? "fix" : null), title: "Merges", small: merges, href: "#p-wr-work" },
    after === null ? null : { mark: ui.mark(), title: "After the merge", small: after, href: "#p-wr-outcome" },
    change === null || never || !clean && r.purpose !== undefined ? null : { mark: ui.mark(), title: "Change", small: change, href: "#p-wr-outcome" },
    hosts > 0 ? { mark: ui.mark("fix"), title: `${plural(hosts, "host")} refused`, small: "by the network proxy", href: "#p-wr-hosts" } : null,
    clean && hungCall !== null ? { mark: ui.mark(), title: "A hung call was stopped", small: html`<span>${ui.withCode(hungCall.short)}</span>`, href: "#p-wr-outcome" } : null,
    tools === null ? null : { mark: ui.mark("fix"), title: `${plural(r.refusedTools.length, "tool")} refused`, small: tools, href: "#p-wr-props" },
  ]);
  const why = clean ? null : html`${lacked === null || token ? html`<p class="ask1__t">${reasonHtml(view, { token, said, word: outcomeWord(r.outcome, token).word })}</p>` : null}${hungHtml(r, "ask1__t")}${lacked === null ? null : lacked.sentences.map((sentence) => html`<p class="ask1__t">${sentence}</p>`)}${said?.known && token !== "recovery-enqueued" ? html`<p class="ask1__t"><b>What to do:</b> ${ui.withCode(said.next)}</p>` : null}`;
  // pi's own last words, from the operator's stream while its transcript is kept: the panel holds the empty place alone.
  const words = clean && operator && view.data?.transcript?.exists ? html`<p class="ask1__t run-said" data-run-said></p>` : null;
  const votes = councilHrefOf(r) === null ? null : ui.btn({ href: councilHrefOf(r), label: COUNCIL_VOTES, kind: "primary", icon: "fleet" });
  const merge = votes ?? (open && pull.pr.draft !== true && pull.href ? ui.outLink({ href: pull.href, label: `Merge ${pull.label} on ${FORGE_LABELS[pull.kind] ?? "its forge"}`, btn: ["sm", "primary"], icon: "pr" }) : null);
  const again = !clean && canAct(view) && localShort(r.target) === null && r.purpose !== "council" && rerunRefusal(r, view) === null ? ui.btn({ href: "#p-actions", label: "Try again", kind: "sm", icon: "rerun" }) : null;
  const toPi = again === null ? null : letPiGoOn(view, r, "sm");
  const acts = operator ? html`<div class="tk__acts">${fixActions(r, view, { token, lacked, after: html`${merge}${again}${toPi}` })}</div>` : null;
  const queueUnread = view.data?.chat?.unreachable ? html`<p class="warn">The queue could not be read, so whether this run is at work again is not known. The next refresh tries again.</p>` : null;
  return wfCard({ title: "What came out", end: overLink("#p-wr-outcome", "In full"), body: html`<p class="pg-say">${outSays(view, r, clean)}</p>${goesOn(r, view) ? html`<p class="ask1__t">This run continues as ${continuedAs(view)}.</p>` : null}${queueUnread}${why}${words}${startedNowHtml(r, view)}${lines}${queuedChildrenHtml(r, view)}${acts}` });
}

// ---- how it looks -----------------------------------------------------------------------------------------------------

/** The most pictures and the most other files the page draws of what a run kept; the rest is its Kept files. */
const LOOK = Object.freeze({ pictures: 2, files: 3 });

/** How it looks (the card's `p-wrnc-look`): the run's first two pictures, or the first files it kept where none is one; nothing for a run that kept none. */
export function runLook(view) {
  const a = view.data?.artifacts, r = recordOf(view);
  if (!runEnded(view) || fromNewerRelease(r) || endedBeforeContainer(r) || a?.state !== "kept") return html``;
  const host = typeof a.host === "string" && a.host !== "" ? a.host : null;
  const files = [...(Array.isArray(a.files) ? a.files : []), ...(operatorOf(view) && Array.isArray(a.requestFiles) ? a.requestFiles : [])];
  if (files.length === 0) return html``;
  const pictures = files.filter((f) => f.type.startsWith("image/")).slice(0, LOOK.pictures);
  const all = overLink("#p-artifacts", plural(files.length, "file"));
  const href = (f) => artifactHref(r.jobId, f.name, host);
  if (pictures.length > 0) return wfCard({ title: "How it looks", end: all, body: html`<div class="ba${pictures.length === 1 ? " ba--1" : ""}">${pictures.map((f) => html`<figure><a href="${href(f)}" target="_blank" rel="noopener noreferrer"><img src="${href(f)}" alt="${f.name}" loading="lazy"></a><figcaption>${f.name}</figcaption></figure>`)}</div>` });
  return wfCard({ title: "What it kept", end: all, body: ui.lineList(files.slice(0, LOOK.files).map((f) => ({ mark: "folder", title: f.name, small: artifactSizeText(f.size), href: f.type === "text/plain" ? artifactPageHref({ id: r.jobId }, f.name, host) : href(f) }))) });
}

// ---- what pi did ------------------------------------------------------------------------------------------------------

const STEP_ICON = Object.freeze({ done: "done", now: "running", last: "flag", next: "clock" });

/** The skill's own steps of a run, or null where it reported none: `[{ name, state, took }]`, `took` in milliseconds or null. */
function reportedSteps(raw, { running = false, completed = false } = {}) {
  const s = recordedSkillSteps(raw);
  if (s === null || s.reported !== true || !Array.isArray(s.reached)) return null;
  const states = stepStates(s, { running, completed });
  return s.steps.map((step, i) => ({ name: step.name, state: states[i], took: s.took?.[i] ?? null, at: i }));
}

/** pi's notes on the steps of an ended run, by step, for an operator while its live key is this attempt's. */
function notesOf(view, r) {
  const g = view.data?.progress;
  const same = operatorOf(view) && isProgressSnapshot(g) && !view.data?.progressContinues && g.ended && g.startedAt >= msOf(r.startedAt) && g.startedAt <= msOf(r.endedAt);
  return { g: same ? g : null, notes: new Map((same ? g.stepNotes ?? [] : []).map(({ step, note }) => [step, note])) };
}

const callsText = (p) => (p === undefined ? null : `${plural(p.steps ?? 0, "tool call")}${p.failed > 0 ? `, ${count(p.failed)} failed` : ""}`);

/**
 * What pi did (the card's `p-wrnc-did`): each step its skill declares with pi's note, when it was at it and how long it took, a bar on one
 * clock. The steps follow each other, so a step starts where the one before it ended. Phases pi named have no time; with neither, how
 * much it did.
 */
export function runDidShort(view) {
  const r = recordOf(view);
  if (!runEnded(view) || fromNewerRelease(r) || endedBeforeContainer(r)) return html``;
  const { g, notes } = notesOf(view, r);
  const steps = reportedSteps(r.skillSteps, { completed: r.outcome === "completed" });
  const link = operatorOf(view) && view.data?.transcript?.exists ? overLink("#transcript", "Transcript") : overLink("#p-wr-did", "In full");
  const card = (body) => wfCard({ title: `What ${didBy(r)} did`, sub: tookText(r), end: link, body });
  if (steps === null) {
    const phases = g !== null && g.skillSteps?.reported !== true ? g.phases : [];
    const calls = callsText(recordedProgress(r.progress));
    const said = small(html`${phases.length > 0 ? null : r.skillSteps ? "Its skill's steps were not recorded. " : "No steps are recorded. "}${calls === null ? "How much it did is not recorded." : `${calls}.`}`);
    return card(html`${phases.length === 0 ? null : html`<ul class="way way--run">${phases.map((name, i) => { const state = phaseState(i, g.phase?.index ?? -1, r); return html`<li><a href="#p-wr-did">${stepMark(state)}<span><b>${name}</b>${stepNote(state)}</span></a></li>`; })}</ul>`}${said}`);
  }
  const total = steps.reduce((sum, s) => sum + (s.took ?? 0), 0);
  // A step starts where the one before it ended, so one whose time is not known leaves every bar after it without a place: then none is drawn.
  const placed = steps.every((s, i) => s.took !== null || steps.slice(i + 1).every((x) => x.took === null));
  let at = 0;
  const rows = steps.map((s) => {
    const from = at;
    at += s.took ?? 0;
    const bar = !placed || s.took === null || total === 0 ? null : html`<svg height="40" aria-hidden="true"><rect class="way-b" x="${ui.svgNum((100 * from) / total, 0, 99, 1)}%" y="14" width="${ui.svgNum((100 * s.took) / total, 1, 100, 1)}%" height="12" rx="6"/></svg>`;
    return html`<li><a href="#p-wr-did">${stepMark(s.state, notes.has(s.at))}<span><b>${s.name}</b>${notes.has(s.at) ? html`<small>${notes.get(s.at)}</small>` : stepNote(s.state)}</span></a>${bar ?? html`<i></i>`}<b class="mn">${s.took !== null ? stepDuration(s.took) : s.state === "next" ? "" : "not known"}</b></li>`;
  });
  return card(html`<ul class="way way--run">${rows}</ul>`);
}
/** A step's mark, with its word for whoever does not see it where no line under its name says it: pi's note stands there in its place. */
const DID_WORD = Object.freeze({ done: "done", now: "now", last: "the last one it said", next: "not reached" });
const stepMark = (state, noted = false) => html`<i class="gl-m${state === "done" ? " gl-m--reached tone-ok" : ""}">${ui.icon(STEP_ICON[state], { size: "sm" })}${state === "done" || noted ? html`<span class="sr">${DID_WORD[state]}</span>` : null}</i>`;
const stepNote = (state) => (state === "done" ? null : html`<small>${DID_WORD[state]}</small>`);
/** A phase pi named, on an ended run: those before the last it reached are done, and that one only where the run completed. */
const phaseState = (i, at, r) => (i < at ? "done" : i > at ? "next" : r.outcome === "completed" ? "done" : "last");

// ---- what the review found ----------------------------------------------------------------------------------------------

const FOUND_FIRST = 3;

/** What the review found (the card's `p-wrnc-review`): the first findings of the second agent, an operator's alone; nothing where it found none or read nothing. */
export function runFound(view) {
  const record = view.data?.work?.record, r = recordOf(view);
  if (!operatorOf(view) || !runEnded(view) || fromNewerRelease(r) || !record) return html``;
  const v = verdictOf(record, { runId: view.data.work.runId ?? r.recoveryOf ?? r.jobId });
  const n = v === null ? 0 : (Number.isSafeInteger(v.count) ? v.count : 0) + (v.yours > 0 ? v.yours : 0);
  if (n === 0) return html``;
  const got = findingsFor(view.data?.workFindings, v);
  const all = [...(got.findings ?? []), ...(got.yours ?? [])];
  const body = all.length === 0 ? small(got.unread ? "What it found could not be read." : "What it found is no longer kept.") : ui.lineList(all.slice(0, FOUND_FIRST).map((f) => ({ mark: "info", title: f.line, small: f.key, href: "#p-wr-review" })), { say: true });
  return wfCard({ title: "What the review found", sub: plural(n, "note"), end: overLink("#p-wr-review", "In full"), body });
}

// ---- what it took -------------------------------------------------------------------------------------------------------

/** A limit and how much of it was used: its name, its bar and both numbers. */
export function limitRow({ label, sub = null, value, max, said, of, hold = null }) {
  return html`<div class="meterrow"><span class="meterrow__l">${label}${sub === null ? null : html`<small>${sub}</small>`}</span>${ui.meter({ value, max, label: `${label}: ${said} of ${of}`, hold })}<span class="meterrow__v">${said} <span>/ ${of}</span></span></div>`;
}

const dollars = (usd, least) => `${least ? "at least " : ""}${usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`}`;

/** What it cost as two amounts apart (issue #1457): what was paid, and what a plan's calls were worth at list price. */
function paidHtml(r, view) {
  const { cost } = costParts(r, view);
  if (cost === null || cost === undefined) return html`<p class="wk__tot"><span>its cost is not metered</span></p>`;
  if (cost.class === "plan-credit") return html`<p class="wk__tot"><span><b>$0.00</b> paid</span><span><b>${dollars(cost.credit ?? 0, false)}</b> of its plan's credit</span></p>`;
  if (cost.class === "agent-plan") {
    // The week alone here, or its 5 hours where the plan has no week that says: In full has each.
    const [part] = planUsedParts(r.planUsed);
    return html`<p class="wk__tot"><span><b>$0.00</b> paid</span>${part === undefined || part.none ? html`<span>on the plan of ${didBy(r)}</span>` : html`<span><b>${part.said}</b> of its ${part.limit}</span>`}</p>`;
  }
  return html`<p class="wk__tot"><span><b>${dollars(cost.usd, cost.floor)}</b> ${cost.class === "estimated" ? "estimated" : "paid"}</span>${cost.notional > 0 ? html`<span><b>${dollars(cost.notional, false)}</b> at list price</span>` : cost.class === "plan" ? html`<span>on a plan</span>` : null}</p>`;
}

/** The bars of a run with a record: its turns, its dollars and its time, each where it had a limit. */
function limitRows(r, view) {
  const operator = operatorOf(view), cap = operator ? capMicrosOf(r) : null, spent = operator ? capChargeMicros(r) : null;
  const started = msOf(r.startedAt), ended = msOf(r.endedAt), minutes = r.limits?.maxMinutes;
  return html`${Number.isSafeInteger(r.maxTurns) && r.maxTurns > 0 && Number.isSafeInteger(r.turns) ? limitRow({ label: "Turns", value: r.turns, max: r.maxTurns, said: count(r.turns), of: count(r.maxTurns), hold: 70 }) : Number.isSafeInteger(r.turns) ? ui.lineList([{ title: "Turns", small: `${count(r.turns)}${isNoLimit(r.maxTurns) ? ", no limit" : ""}` }]) : null}${cap > 0 && spent !== null ? limitRow({ label: "Dollars", value: spent, max: cap, said: usdText(spent), of: usdText(cap), hold: 70 }) : null}${operator && Number.isSafeInteger(minutes) && minutes > 0 && ended >= started ? limitRow({ label: "Time", value: ended - started, max: minutes * 60_000, said: ageText(ended - started), of: ageText(minutes * 60_000) }) : null}`;
}

/**
 * A run that was cut short and went on (issue #1734), in one line: how often, how long its machine was away while that is still known (a day), and for an operator what was paid
 * before and after. Which part of that was work done again is in no record, so the two amounts stand there and no share of them.
 */
function cutHtml(view, r) {
  const mine = Array.isArray(view.data?.recoveryRuns) ? view.data.recoveryRuns : [];
  const at = mine.findIndex((run) => run.jobId === r.jobId), before = at < 1 ? [] : mine.slice(0, at);
  if (typeof r.recoveryOf !== "string" || before.length === 0 || r.recovered == null) return null;
  const host = before.at(-1).host, row = backOf(view.data?.snapshot, host), away = (row?.work ?? []).some((w) => w.runId === r.recoveryOf) ? row.back.at - row.back.from : null;
  const subscriptions = Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [];
  const costs = before.map((run) => runCost(run, subscriptions)), own = runCost(r, subscriptions);
  const paid = !operatorOf(view) ? null : costs.includes(null) ? "What it cost until then was not metered." : own === null ? null : `${dollars(costs.reduce((sum, c) => sum + c.usd, 0), costs.some((c) => c.floor))} was paid until then, and ${dollars(own.usd, own.floor)} after.`;
  return html`<p class="ask1__t">${ui.mark("ready")} <b>It was cut short ${before.length === 1 ? "once" : `${count(before.length)} times`}</b>, and went on from what was kept. ${away === null ? null : `${host} was away for ${ageWords(away)}. `}${paid}</p>`;
}

/** What it took (the card's `p-wrnc-cost`): what it paid apart from list price, and its limits. No money for a viewer. A record a newer release wrote has its core here. */
export function runTook(view) {
  const r = recordOf(view);
  if (!runEnded(view)) return html``;
  if (fromNewerRelease(r)) return runEndedProps(view);
  const operator = operatorOf(view);
  if (endedBeforeContainer(r)) return html``;
  return wfCard({ title: "What it took", end: operator ? overLink("#p-wrnc-money", "In full") : null, body: html`${operator ? paidHtml(r, view) : ui.lineList([{ title: "Time", small: tookText(r) ?? "not known" }])}${cutHtml(view, r)}${limitRows(r, view)}` });
}

// ---- a run that has not ended ---------------------------------------------------------------------------------------------

/** The live key that says how far this run is: its own, or that of the recovery it goes on as; null where there is none. */
function liveKey(view, s) {
  const r = recordOf(view), g = view.data?.progress ?? null;
  const own = r === null ? (isProgressSnapshot(g) ? g : null) : laterProgress(view, r);
  if (own !== null) return own;
  const next = r !== null && s?.id === "recovering" ? recoveryKey(view, r) : null;
  return isProgressSnapshot(next) ? next : null;
}

/**
 * Whether the try this page is about is a later one than its record: the record is there and the run goes on, or its last try ended without its record
 * yet. What only the record says is then the earlier try's, also where no progress key says how far the later one is.
 */
const laterTry = (r, s, g) => r !== null && (g !== null || ["working", "quiet", "working-again", "again-ended"].includes(s.id));

/** The most steps in the line; a skill of more shows those around the one it is on, and the sub line counts them all. */
const STEPS_SHOWN = 6;
const around = (steps, now) => { const from = Math.max(0, Math.min(now - 2, steps.length - STEPS_SHOWN)); return steps.length <= STEPS_SHOWN ? steps : steps.slice(from, from + STEPS_SHOWN); };
const STEP_WORD = Object.freeze({ done: "done", now: "now", last: "the last one it said", next: "to come" });
const stepLineHtml = (steps) => html`<ol class="sp">${steps.map((s) => html`<li class="sp__s sp__s--${s.state === "done" ? "done" : s.state === "next" ? "to" : "now"}"${s.state === "now" ? html` aria-current="step"` : null}><i>${ui.icon(STEP_ICON[s.state], { size: "sm" })}</i><b>${s.name}</b><small>${s.took === null || s.took === undefined ? STEP_WORD[s.state] : stepDuration(s.took)}</small></li>`)}</ol>`;

/** What runs now, in words: the tools that are open and for how long, or that none is. */
function nowText(g, view) {
  if (g.running.length === 0) return `turn ${count(g.turn)}, no tool is running`;
  return `turn ${count(g.turn)}, runs ${g.running.map((x) => `${x.tool}${view.now >= x.since ? `, ${ageText(view.now - x.since)}` : ""}`).join(" and ")}`;
}

/** About when a run at work is done, of what the last ones like it took. None for one that waited for a person before, whose own time this page does not know. */
function runTimeSaid(view) {
  const since = Date.parse(view.data?.activeRun?.startedAt ?? ""), pauses = view.data?.questionPauses ?? null;
  return Number.isFinite(since) && pauses === null ? runWhen({ ran: view.now - since, took: view.data?.runTimes?.took ?? [] }) : null;
}

/**
 * How far it is (the card's `p-wrlc-now`): the step it is on, then its skill's steps or pi's phases, done, now and to come, each with its
 * time. About when it is done leads, where at least five runs like it are over (issue #1699). A phase's name is pi's, an operator's alone. Nothing for a run that did not start.
 */
export function runNow(view) {
  const s = runStateOf(view), r = recordOf(view);
  if (s === null || ["refused", "cancelled", "queued", "queued-again"].includes(s.id)) return html``;
  const g = liveKey(view, s), still = standsStill(s) && s.id !== "waking";
  const live = g !== null && !g.ended && !still;
  const steps = g !== null && g.skillSteps?.reported === true ? reportedSteps(g.skillSteps, { running: live }) : g === null && !laterTry(r, s, g) ? reportedSteps(r?.skillSteps, { completed: false }) : null;
  const progress = view.data?.progress;
  const end = drawn(runLiveProgress(view)) ? overLink("#p-wrl-progress", "In full") : null;
  const card = (title, sub, body) => wfCard({ title: when?.lead ?? title, sub: when?.sub ?? sub, end, body: html`${when?.late && view.data.runTimes.told ? small(toldText(operatorOf(view))) : null}${body}${g !== null && live ? small(quietOf(g, view.now) === null ? html`${capitalised(nowText(g, view))}.` : "What runs now is not known: its worker is silent.") : null}` });
  const when = live && r === null && quietOf(g, view.now) === null ? runTimeSaid(view) : null;
  const top = live || (g === null && ["working", "quiet", "working-again"].includes(s.id)) ? "pi is at work" : "How far it got";
  if (steps !== null) {
    const now = steps.findIndex((x) => x.state === "now" || x.state === "last");
    return card(live && now >= 0 ? steps[now].name : top, now < 0 ? `${count(steps.length)} steps` : `step ${now + 1} of ${steps.length}`, stepLineHtml(around(steps, Math.max(0, now))));
  }
  if (g !== null && (g.phase || g.phases.length > 0)) {
    const at = g.phase?.index ?? -1, all = Math.max(g.phases.length, at + 1);
    const phases = Array.from({ length: all }, (_, i) => ({ name: operatorOf(view) ? g.phases[i] ?? `Phase ${i + 1}` : `Phase ${i + 1}`, state: i < at ? "done" : i === at ? (live ? "now" : "last") : "next", took: null }));
    return card(live && at >= 0 ? phases[at].name : top, at < 0 ? null : `phase ${at + 1} of ${all}${g.phase?.done !== null && g.phase?.done !== undefined ? `, ${count(g.phase.done)}${g.phase.total !== null ? ` of ${count(g.phase.total)}` : ""} done` : ""}`, stepLineHtml(around(phases, Math.max(0, at))));
  }
  if (live) return card(top, null, null);
  // The steps of the try before it are that one's, so none are drawn as this one's.
  if (g === null && laterTry(r, s, g)) return card(top, null, small(progress?.unreachable ? "The run's progress could not be read (is Valkey reachable?)." : "How far this try is, is not known."));
  if (r !== null) return html``;
  if (!["working", "quiet"].includes(s.id)) return html``;
  return card(top, null, small(progress?.unreachable ? "The run's progress could not be read (is Valkey reachable?)." : progress?.invalid ? "The run's progress key is not one this console reads (a newer or older worker?)." : progressAbsentText(null)));
}

/** Changed so far (the card's `p-wrlc-made`): the lines of the last file pi changed and how many in all, filled from the operator's own stream; hidden until there is one. */
export function runMade(view) {
  const s = runStateOf(view);
  if (s === null || !operatorOf(view) || view.data?.transcript?.exists !== true) return html``;
  return html`<div class="wf-card" data-made hidden><div class="wf-card__h"><h2>Changed so far</h2><span class="wf-card__end">${overLink("#transcript", "All of it")}</span></div><div data-made-diff></div><p class="rn-p" data-made-said></p></div>`;
}

/**
 * What a run at work has cost so far, for an operator. Its cap counts what is billed and nothing else (`run-spent.mjs`), so only that has a bar
 * against it. What a plan's calls were worth at list price is a line of its own with no limit, and an amount nobody knows is said, never drawn as none.
 */
export function costSoFar(spent) {
  const { billedMicros, planMicros, atLeast, planAtLeast, capMicros } = spent, credit = spent.credit === true;
  const onPlan = !credit && (planMicros > 0 || planAtLeast), planOnly = onPlan && billedMicros === 0;
  const said = `${atLeast ? "≥" : ""}$${formatMicros(billedMicros)}`;
  const billed = !planOnly ? null : atLeast ? "what was billed is not known" : "nothing billed";
  const worth = planMicros > 0 ? `${planAtLeast ? "≥" : ""}$${formatMicros(planMicros)}` : "price not known";
  return {
    bar: planOnly ? null : limitRow({ label: "Cost", sub: credit ? "of its plan's credit" : null, value: billedMicros, max: capMicros, said, of: `$${formatMicros(capMicros)}`, hold: 70 }),
    line: onPlan ? { title: "At list price, on a plan", small: [worth, billed].filter((x) => x !== null).join(", ") } : null,
  };
}

/**
 * What it uses (the card's `p-wrlc-use`): its turns and its cost against their limits, its model, its machine and its tool calls. A run that goes on
 * after an earlier try has two tries' numbers: the bars and the lines are of the one at work, and what the earlier one paid stands under its own name.
 */
export function runUse(view) {
  const s = runStateOf(view), r = recordOf(view), now = view.data?.activeRun ?? null, facts = r ?? now;
  if (s === null || facts === null || s.id === "refused" || s.id === "cancelled") return html``;
  const operator = operatorOf(view), g = liveKey(view, s), spent = view.data?.runSpent ?? null;
  // The try at work is not the one the record is of: what the record alone holds is the earlier try's, and says so.
  const later = laterTry(r, s, g), mine = later ? now ?? {} : facts;
  // The limit of the try whose turns they are, since two tries of a run can have two.
  const max = mine.maxTurns, turns = g?.turn ?? (later ? null : r?.turns) ?? null;
  const cost = r === null && operator && spent !== null && !spent.unreachable && !spent.absent && spent.capMicros > 0 ? costSoFar(spent) : null;
  const model = [mine.provider, mine.model].filter(Boolean).join(" / "), host = workingOn(view) ?? (typeof mine.host === "string" && mine.host !== "" ? mine.host : null);
  const inLine = r === null && s.id === "queued";
  const calls = g !== null ? callsText(g) : r === null || later ? null : callsText(recordedProgress(r.progress));
  const lines = ui.lineList([
    turns !== null && !Number.isSafeInteger(max) ? { title: "Turns", small: `${count(turns)}${isNoLimit(max) ? ", no limit" : ""}` } : null,
    r === null && operator && cost === null && !inLine ? { title: "Spent", small: spentSoFar(view) } : null,
    cost?.line ?? null,
    later && model === "" ? null : { title: "Model", small: model === "" ? (inLine ? "chosen when it starts" : "not known") : model },
    later && host === null ? null : { title: "Runs on", small: host === null ? (inLine ? "none yet" : "not known") : `${host}${mine.backend ? `, ${mine.backend}` : ""}`, href: host === null ? null : hrefTo(view, "host", { name: host }, "fleet") },
    calls === null ? null : { title: "Tool calls", small: calls.replace(/ tool calls?/, ""), href: "#p-wrl-progress" },
  ]);
  const paid = r === null || !operator ? null : later ? html`${small("The try before this one:")}${paidHtml(r, view)}` : paidHtml(r, view);
  return wfCard({ title: r === null || later ? "What it uses" : "What it used", end: r !== null && operator ? overLink("#p-wrnc-money", "In full") : null, body: html`${later ? null : paid}${turns !== null && Number.isSafeInteger(max) && max > 0 ? limitRow({ label: "Turns", value: turns, max, said: count(turns), of: count(max), hold: 70 }) : null}${cost?.bar ?? null}${lines}${later && g === null ? small("What this try used until now is not known.") : null}${later ? paid : null}` });
}

// ---- the rest of it ---------------------------------------------------------------------------------------------------------

/** The way to a run's automation, with its name; null for a run no automation started, or whose reader has no page of it. */
function automationWay(view, facts) {
  const index = facts.triggerIndex;
  if (!Number.isSafeInteger(index)) return null;
  const t = view.data?.trigger ?? null, words = t === null ? null : triggerWords(t, view.role);
  return { icon: "bolt", title: "Its automation", small: words ?? `row ${index + 1}`, href: hrefTo(view, "trigger", { index }) };
}

/**
 * The rest of it: every part this run has that the page does not draw, by its line. A line is there only where its part draws something,
 * so none opens an empty one. An ended run's (`p-wrnc-rest`) and one's that has not ended (`p-wrlc-rest`) are the same list, each with its own.
 */
function restRows(view) {
  const ended = runEnded(view), r = recordOf(view), facts = r ?? view.data?.activeRun ?? {}, operator = operatorOf(view);
  const s = runStateOf(view), started = r !== null && s?.id !== "refused" && s?.id !== "cancelled";
  const way = (part, row) => (drawn(part) ? row : null);
  // Parts a viewer's page does not draw (`RUN_VIEWER_PANELS`, pages.mjs).
  const mine = operator ? way : () => null;
  const item = workItemOfRun(facts), task = item === null ? null : hrefTo(view, "task", { item });
  const p = started ? recordedProgress(r.progress) : undefined, loaded = started ? loadedText(view) : null, a = view.data?.artifacts ?? null;
  const fork = started && ended ? forkOffer(r, view) : null, actions = runActionsPanel(view);
  const handled = operator && r !== null ? handledHere(view.data?.requestHandled, r.question) : null;
  const about = started ? runAttempt(view) : runLiveFacts(view), related = started ? relatedText(view) : null;
  const size = r?.resources && r?.size?.memMiB > 0 && operator ? `, ${(r.resources.memPeak / 2 ** 30).toFixed(1)} of ${(r.size.memMiB / 1024).toFixed(1)} GiB` : "";
  return [
    ended || task === null ? null : { icon: "issue", title: "Its task", small: shortRef(item), href: task },
    automationWay(view, facts),
    ended ? { icon: "terminal", title: "Tool calls", small: p === undefined ? "not recorded" : `${count(p.steps ?? 0)}${p.failed > 0 ? `, ${count(p.failed)} failed` : ""}`, href: "#p-wr-did" } : null,
    way(runWork(view), { icon: "runs", title: "Every run on its task", small: Array.isArray(view.data?.work?.record?.runs) ? count(view.data.work.record.runs.length) : "not known", href: "#p-wr-work" }),
    ended || !started ? null : way(runEndedOutcome(view), { icon: "git", title: "What it changed", small: "before it asked", href: "#p-wr-outcome" }),
    related === null && !started ? null : { icon: "chain", title: "Related runs", small: related, href: "#p-wrnc-related" },
    way(started ? (ended ? runCould(view) : runCouldRead(view)) : null, { icon: "key", title: "What the agent could read", small: null, href: "#p-wr-could" }),
    loaded === null ? null : { icon: loaded.look ? ui.mark("fix") : "skill", title: "What it loaded", small: loaded.text, href: "#p-wrnc-loaded" },
    started && operator ? { icon: "config", title: "Limits it ran under", small: "turns, dollars, time", href: "#p-wrnc-limits" } : null,
    mine(runNoLimit(view), { icon: "config", title: "A run with No limit", small: "what could still stop it", href: "#p-wr-nolimit" }),
    way(about, started ? { icon: "fleet", title: "Model, machine and memory", small: `${facts.host ?? "not known"}${size}`, href: "#p-wr-props" } : { icon: "info", title: "About this attempt", small: facts.host ?? null, href: "#p-wrl-facts" }),
    way(runWorkspace(view), { icon: "box", title: "Its sandbox", small: s !== null && !started ? "opens when it ends" : facts.backend ?? null, href: "#p-workspace" }),
    a === null && view.data?.artifactsKept !== true || r === null ? null : view.data?.artifactsKept === true || drawn(runKeptFiles(view)) ? { icon: "folder", title: "Kept files", small: Number.isSafeInteger(a?.counts?.kept) ? count(a.counts.kept) : null, href: "#p-artifacts" } : null,
    way(runMergeGate(view), { icon: "pr", title: "Merge gate", small: view.data?.mergeGate?.mode === "shadow" ? "in shadow" : null, href: "#p-run-merge" }),
    way(runReview(view), { icon: "eye", title: "The review", small: null, href: "#p-wr-review" }),
    way(runRefusedHosts(view), { icon: "shield", title: "Hosts it was refused", small: view.data?.refusals === null ? "not known" : count(view.data?.refusals?.count ?? 0), href: "#p-wr-hosts" }),
    way(runInbox(view), { icon: "comment", title: "What pi was told", small: "and when it read it", href: "#p-inbox" }),
    ended ? mine(runAsked(view), { icon: "comment", title: "Its question", small: handled === null ? null : `${{ withdraw: "withdrawn", answer: "answered", report: "reported" }[handled.action]} by ${handled.by}${handled.for === undefined ? "" : ` for ${handled.for}`}`, href: "#p-wrnc-question" }) : null,
    mine(runRecovery(view), { icon: "rerun", title: "Recovery", small: Number.isSafeInteger(facts.attempt) ? `attempt ${facts.attempt}` : null, href: "#p-recovery" }),
    way(runJourney(view), { icon: "chain", title: "What happens next", small: null, href: "#p-wrl-journey" }),
    way(runTerminal(view), { icon: "terminal", title: "Go on in your own terminal", small: null, href: "#p-wrnc-term" }),
    fork === null || !operator ? null : fork.ok && canAct(view) ? { icon: "git", title: "Fork", small: "go on from a turn, another way", href: "#run-fork" } : way(actions, canAct(view) && rerunRefusal(r, view) === null ? { icon: "rerun", title: "Run again", small: "and why it has no Fork", href: "#p-actions" } : { icon: "git", title: "Run again and Fork", small: "not offered, and why", href: "#p-actions" }),
    ended ? null : way(actions, { icon: "rerun", title: "Run again and Fork", small: null, href: "#p-actions" }),
  ];
}

const restCard = (view) => { const list = ui.ways(restRows(view)); return list === null ? html`` : wfCard({ title: ui.REST_TITLE, body: list }); };
export const runRest = (view) => (runEnded(view) && !fromNewerRelease(recordOf(view)) ? restCard(view) : html``);
/** Also where nothing of the run itself could be read: its messages, or its sandbox, are then still parts of it, and are reached from here alone. */
export const runLiveRest = (view) => (runStateOf(view) === null && recordOf(view) !== null ? html`` : restCard(view));

/** Whether a run's question is still to be dealt with: the run has not ended, or its record's request is open. */
const questionLeads = (view) => !runEnded(view) || waitsOnRecord(requestOfRun(view.data));
/** Its question, before everything else while it is open (`p-question`), and behind its line once it is settled (`p-wrnc-question`): never in both places. */
export const runAsksNow = (view) => (questionLeads(view) ? runQuestion(view) : html``);
export const runAsked = (view) => (questionLeads(view) || fromNewerRelease(recordOf(view)) ? html`` : runQuestion(view));
