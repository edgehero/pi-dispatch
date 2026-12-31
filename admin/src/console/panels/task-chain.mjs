/**
 * Where a task is, on its own page (issue #1568, the WorkTaskCalm card's `p-wkc-done`): the five steps, one sentence that says why it came
 * back or what it waits for, with what it cost, and the rounds folded. It stands first, in place of the line about its lane; a request it
 * has stands right under it.
 *
 * `task-chain.mjs` judges the steps; this gathers what it asks for from the board's card, the task's record and the snapshot, and draws the
 * answer. A viewer and an agent's page read the same steps, counts and amounts, and no finding.
 */
import { FOLLOW_UP_TRIES } from "@edgehero/pi-dispatch/follow-up";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { isOver } from "@edgehero/pi-dispatch/needs-done";
import { endedOf } from "@edgehero/pi-dispatch/work-lanes";
import { followUpDoingText, isAsked } from "../../follow-up-words.mjs";
import { isProtectedChange } from "../../protected-change-view.mjs";
import { CHAIN_NAMES, cameBackText, taskChain, wentWrongText } from "../../task-chain.mjs";
import { turnOf } from "../../when-done.mjs";
import { FORGE_LABELS } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { mainStandsWith, mainStepOf, mainTriggersOf } from "../../main-check-view.mjs";
import { rejectionStays, reviewOfAutomation, testsSaid } from "../review-part.mjs";
import { cardQuestions, raisedKindOf } from "../task-board.mjs";
import { waitContextOf, waitMoreHtml } from "../wait-words.mjs";
import { ageText, clockHtml, count, moneyHtml, plural, withCreditHtml } from "./common.mjs";
import { acts } from "./fleet-parts.mjs";
import { mainFactsOf } from "./main-check.mjs";
import { hrefTo } from "./overview.mjs";
import { TASK_WORDS, activeRow, automationRowFor, currentVerdict, doingWords, endedHtml, itemParts, mergeActs, progressOf, pullRequestOf, stepLead, stepWords, taskStepOf, waitLine } from "./tasks.mjs";

export const CHAIN_WORDS = Object.freeze({
  title: "Where it is",
  why: "Why it came back",
  yours: "It waits for you.",
  theirs: "It waits for a person.",
  noRound: "It uses no round.",
  stays: "The reviewer said no, and it stays here.",
  notDone: "Merged, and not done yet.",
  notDoneText: "The task is done once main works with it.",
  openText: "Its issue is still open.",
  broke: "Main fails with it.",
  brokeText: "The fix is a task of its own, so this one never opens again.",
});

/** What each step is, behind the ? of the card's head (`p-wtc-words`). */
export const CHAIN_HELP = Object.freeze({
  what: CHAIN_WORDS.title,
  body: "Build: pi changes the code, and each time it goes back here is a round. Test: the repository's checks on the newest commit. Review: a second agent judges the change by Done means. You: only what a person must decide. Merge: you merge on the forge, or its merge grant does. A dashed step is not needed.",
  docs: "docs/console.md#where-a-task-is",
});

/** The same where main is tested after a merge (issue #1581), which adds the sixth step. */
export const CHAIN_HELP_MAIN = Object.freeze({ ...CHAIN_HELP, body: CHAIN_HELP.body.replace(" A dashed step", " On main: main is tested after the merge, and the task is done once it works. A dashed step") });

/** What a wait costs and when it ends, behind the "?" of the part that says it. */
export const waitHelp = (waits) => ({ what: "While it waits", body: waits.help, docs: waits.docs });
/** A wait in one sentence with its buttons (issue #1792): under the steps, or in a folder task's own part. */
export const waitHtml = (waits) => html`<p class="pg-say">${waits.say}</p><p class="ask1__t">${waits.text}</p>${acts(waits.acts)}`;

/** Each state's glyph, its tone and what a screen reader hears before its words. */
const DRAWN = Object.freeze({ done: ["done", "ok", "done"], now: ["running", "running", "now"], you: ["parked", "parked", "waits for you"], back: ["rerun", "attention", "sent it back"], wait: ["clock", "attention", "waits"], later: ["", "idle", "later"], skip: ["", "idle", "not needed"] });

/** The steps as the card draws them: five, or six where main is tested after a merge (issue #1581). */
export function chainHtml(steps, { now, viewer = false, label = CHAIN_WORDS.title } = {}) {
  return html`<ol class="${steps.length > 5 ? "tc tc--6" : "tc"}" aria-label="${label}">${steps.map(({ step, state, text, since = null, when = null }) => {
    const [glyph, tone, word] = DRAWN[state];
    const age = Number.isSafeInteger(since) && Number.isFinite(now) && now >= since ? `, ${ageText(now - since)}` : "";
    return html`<li class="tc__s tc__s--${state} tone-${tone}"${["now", "you", "wait"].includes(state) ? html` aria-current="step"` : null}><span class="tc__m">${glyph === "" ? null : ui.icon(glyph, { size: "sm" })}</span><b>${CHAIN_NAMES[step]}</b><span class="sr">${state === "you" && viewer ? "waits for a person" : word}:</span><small>${text}${age}${Number.isSafeInteger(when) ? html`, ${clockHtml(when, now)}` : null}</small></li>`;
  })}</ol>`;
}

/** A review of the pull request's newest commit that runs or waits: its job names no task, and its id ends with the commit it reads. */
function reviewingOf(s, pr) {
  const head = typeof pr?.head === "string" ? pr.head.slice(0, 12) : null;
  if (head === null) return null;
  const mine = (row) => new RegExp(`^merge-review-[0-9a-f]{32}-${head}$`).test(row?.jobId ?? "");
  const run = (Array.isArray(s?.active) ? s.active : []).find(mine) ?? null;
  if (run !== null) return { running: true, since: Number.isSafeInteger(run.startedAt) ? run.startedAt : Date.parse(run.startedAt ?? "") || null };
  const wait = (Array.isArray(s?.waiting?.rows) ? s.waiting.rows : []).find(mine) ?? null;
  return wait === null ? null : { running: false, since: Number.isSafeInteger(wait.queuedAt) ? wait.queuedAt : null };
}

/** What its open requests are, for the step they came from: a question first, for one that asks two things. */
function askOf(requests, card, view) {
  const open = requests.filter((p) => typeof p.answering !== "string" && todoHeld(p.question, view.now) === null);
  const asked = cardQuestions(card).length;
  if (open.length === 0) return asked === 0 ? null : { kind: "question", n: asked };
  const approvals = open.filter((p) => p.reason === "awaiting-approval");
  const todos = open.filter((p) => isTodo(p.question));
  const questions = open.filter((p) => !approvals.includes(p) && !todos.includes(p));
  if (questions.length > 0 || asked > 0) return { kind: "question", n: asked + questions.reduce((sum, p) => sum + Math.max(1, p.request?.questions ?? 0), 0) };
  if (approvals.length > 0) return { kind: "approval", n: approvals.length, guarded: approvals.every(isProtectedChange) };
  return { kind: todos.every((p) => p.question?.review === true) ? "review" : "todo", n: todos.length };
}

/** Whose To do a person holds until a day: a review's test, or pi's own. */
function heldFrom(requests, view) {
  const held = requests.filter((p) => todoHeld(p.question, view.now) !== null);
  return held.length > 0 && held.every((p) => p.question?.review === true) ? "review" : "pi";
}

/** The round a task is in or about to start: the running job's own, or the one its follow-ups hold. */
function roundOf(card, view) {
  const running = card.lane === "work" ? activeRow(view, card.jobs[0])?.followUp ?? null : null;
  if (running !== null) return { cause: running.cause ?? null, found: (running.cause === "review" ? running.findings : running.checks) ?? null, n: running.try ?? null, of: running.of ?? null, last: running.end === true || typeof running.end === "string", ahead: false };
  const f = card.followUp;
  if (f === null || f === undefined) return null;
  const found = f.cause === "review" ? card.verdict?.count ?? null : f.cause === "checks" ? card.checks?.failed ?? null : null;
  if (card.lane === "line" && f.word === "held") return { cause: f.cause, found, n: f.try ?? null, of: f.of ?? null, last: f.end?.sent === true, ahead: f.why !== "in-flight" };
  if (card.lane === "line" && isAsked(f)) return { cause: f.cause, found, n: null, of: null, ahead: true };
  return null;
}

/**
 * Whether the merge grant merged `pr` (issue #1699). Its word stands on the task until it decides again, so it can be about an earlier pull request of
 * the same task: it names which. One from before it did is this one's where the task (`record`) never had another.
 */
export const grantMerged = (gate, pr, record) => gate?.outcome === "merged" && (Number.isSafeInteger(gate.pr) ? gate.pr === pr?.number : (record?.prs ?? []).length === 0);

/** What `taskChain` takes of a task (`taskOf`'s parts), or null for one that has no such steps: a folder's, or one nothing is known of. */
export function chainInput({ s, item, card, record, requests }, view) {
  if (localShort(item) !== null || (card === null && !(Array.isArray(record?.runs) && record.runs.length > 0))) return null;
  // On no lane while it asks: a request the lanes were not read with.
  const at = card ?? { item, type: record.type, lane: requests.length > 0 ? "you" : null, jobs: [], waits: [], asks: [], pr: record.pr, checks: record.checks, mergeable: record.mergeable, verdict: (record.verdicts ?? []).at(-1) ?? null, gate: record.gate, followUp: record.followUps, last: record.runs[0] };
  const pr = at.pr ?? null;
  const row = automationRowFor(at, view);
  const p = at.lane === "work" ? progressOf(view, at.jobs[0]) : null;
  const step = taskStepOf(p, view.role === "operator");
  const ask = at.lane === "you" ? askOf(requests, card, view) : null;
  return {
    // Where the board or what is asked was not read whole, a task on no lane may still wait for a person.
    unplaced: at.lane === null && (s?.work?.read !== "whole" || Boolean(s?.parkedUnreachable)),
    lane: at.lane, ask, need: at.lane === "you" && ask === null && at.asks.length === 0 ? raisedKindOf(at) : null,
    working: step?.at ? stepWords(step) : null, since: at.since ?? null,
    held: at.lane === "line" && (at.holds ?? []).length > 0 && at.waits.length === 0 ? heldFrom(requests, view) : null, queued: at.waits.length > 0,
    reviewing: reviewingOf(s, record?.pr ?? pr), round: at.lane === null ? null : roundOf(at, view), rounds: record?.rounds ?? [],
    runs: at.runs ?? (Array.isArray(record?.runs) ? record.runs.length : null), pr, checks: at.checks ?? null, verdict: pr?.state === "open" ? currentVerdict(at) : at.verdict ?? null,
    forgeReview: at.review ?? record?.review ?? null, mergeable: pr?.state === "open" ? at.mergeable ?? null : null, measured: (at.measured ?? record?.measured) !== false, gate: at.gate ?? null, granted: grantMerged(at.gate, record?.pr ?? pr, record),
    // What the gate said of this change is of its own class (issue #1315): one in shadow is a person's, whatever another class of the grant does.
    grant: row?.mergeGrant?.mode === "merge" && at.gate?.mode !== "shadow",
    reviews: row === null ? null : reviewOfAutomation(row) !== null, end: at.followUp?.word === "stopped" ? at.followUp.end ?? null : null, itemState: at.itemState ?? record?.itemState ?? null,
    main: mainStepOf(mainFactsOf(view), { repo: `${itemParts(item)?.kind}:${itemParts(item)?.repo}`, pr: record?.pr ?? pr, now: view.now }),
    of: at.followUp?.of ?? (row === null ? null : row.followUp?.maxTries ?? FOLLOW_UP_TRIES), viewer: view.role !== "operator", forge: FORGE_LABELS[itemParts(item)?.kind] ?? "its forge",
  };
}

/** What the sentence under the steps says where no round does: whom it waits for, what for, or that a rejection goes nowhere. */
function standsText(task, t, steps, view) {
  const { card } = task;
  const operator = view.role === "operator";
  // Merged, and not done: also for one that left the board, which has its record alone.
  const main = steps.find((x) => x.step === "main")?.state, over = overFactsOf(task);
  if (card === null || card.lane === "done") {
    if (main === "now") return { lead: CHAIN_WORDS.notDone, text: CHAIN_WORDS.notDoneText };
    if (main === "back") return { lead: CHAIN_WORDS.broke, text: CHAIN_WORDS.brokeText };
    if (over.pr?.state === "merged" && over.itemState === "open") return { lead: CHAIN_WORDS.notDone, text: CHAIN_WORDS.openText };
  }
  if (card === null) return null;
  const row = automationRowFor(card, view);
  const stays = card.lane === "review" ? rejectionStays(currentVerdict(card), card.followUp, row) : null;
  if (stays !== null) return { lead: CHAIN_WORDS.stays, text: `${capitalised([...testsSaid(currentVerdict(card), card.followUp ?? null), stays].join("; "))}.` };
  if (card.lane === "review" && t.verdict?.yours > 0) return { lead: CHAIN_WORDS[operator ? "yours" : "theirs"], text: `${capitalised(testsSaid(t.verdict, card.followUp ?? null).join("; "))}.` };
  if (card.lane === "line") {
    const wait = waitLine(card, view);
    const more = wait.row === null ? null : waitMoreHtml(wait.row, { ctx: waitContextOf(task.s, view.role, view.now, view.data?.loginText), href: (name, query) => hrefTo(view, name, query), operator, drop: (l) => l.page === "run" });
    return { lead: wait.text, text: null, more };
  }
  if (card.lane === "work") {
    const p = progressOf(view, card.jobs[0]);
    const step = taskStepOf(p, operator);
    const lead = step?.name ? stepLead(step) : operator ? doingWords(p, step) : null;
    return lead === null || lead === "Working" ? null : { lead, text: null };
  }
  if (card.lane === "done") return { lead: endedHtml(card, view, true), text: null };
  const stands = steps.find((x) => x.state === "you");
  if (card.lane !== "you" || stands === undefined) return card.lane === "merge" && card.followUp?.end?.choice === "merge" ? { lead: capitalised(TASK_WORDS.asItIs), text: null } : null;
  const floor = stands.step === "you" && t.need === "merge-left" && t.gate?.reason === "floor";
  return { lead: CHAIN_WORDS[operator ? "yours" : "theirs"], text: floor ? `A change to a protected file needs a person. ${CHAIN_WORDS.noRound}` : t.ask !== null ? CHAIN_WORDS.noRound : null };
}
const capitalised = (text) => (text === "" ? "" : `${text.charAt(0).toUpperCase()}${text.slice(1)}`);

/** What says whether a task is over: its pull request, and its issue as the board has it, else its record. */
const overFactsOf = ({ card, record }) => ({ pr: record?.pr ?? card?.pr ?? null, itemState: card?.itemState ?? record?.itemState ?? null, closedAt: card?.closedAt ?? record?.closedAt ?? null });

/** The rounds it had, oldest first, what each went back for and what it cost; under a review's, an operator reads what that review found. */
function roundsFold(rounds, kept) {
  if (rounds.length === 0) return null;
  const foundOf = (r) => (r.cause !== "review" ? null : [...kept].reverse().find((k) => k.at <= r.at && k.findings.length === r.n) ?? null);
  const rows = rounds.map((r, i) => {
    const found = foundOf(r);
    return html`<li><time>Round ${String(i + 1)}</time><span><b>${wentWrongText(r)}.</b>${found === null ? null : ` ${found.findings.map((f) => f.line).join(" ")}`}${Number.isSafeInteger(r.micros) && r.micros > 0 ? html` ${moneyHtml(r.micros)}` : null}</span></li>`;
  });
  return foldHtml(CHAIN_WORDS.why, html`<ol class="wq-rounds">${rows}</ol>`, { sub: plural(rounds.length, "round") });
}

/**
 * When a task was done (issue #1699), `{ at, pr, main, closedAs }`: `pr` the merged pull request, or null for an issue that closed with none, `closedAs`
 * then its forge's word for how (`completed`, or `closed` where it keeps no reason), `main` whether main was tested with it. Null for one that is not
 * done, that was dropped, whose issue is open, also after its merge, that closed and nobody read how, and whose moment nobody knows: a test of
 * main from before that was kept. In a project that tests main it is done once main works, and at its merge where that test was not needed.
 */
export function doneOf({ card, record, item }, view) {
  if (localShort(item) !== null || (card !== null && card.lane !== "done")) return null;
  const facts = overFactsOf({ card, record }), { pr } = facts;
  const ended = isOver(facts) ? endedOf(facts) : null;
  const closedAs = card?.closedAs ?? record?.closedAs ?? null;
  if (ended === null || (ended.how !== "merged" && (pr !== null || !["completed", "closed"].includes(closedAs)))) return null;
  if (pr === null) return { at: ended.at, pr: null, main: false, closedAs };
  const main = mainStandsWith(mainFactsOf(view), mainTriggersOf(view.data?.snapshot), { repo: `${itemParts(item)?.kind}:${itemParts(item)?.repo}`, pr, now: view.now });
  if (main.word === "none") return { at: ended.at, pr, main: false };
  return main.word === "works" && Number.isSafeInteger(main.at) ? { at: Math.max(main.at, ended.at), pr, main: true } : null;
}

/**
 * Where the task is, for `p-wkc-done`: `{ sub, body, help, facts }`, or null for a task that has no such steps. `task` is the page's own (`taskOf`),
 * so the two cannot differ. `turn` is whose turn it is (`turnOf`), for the time it takes from here. `waits` is what it waits for where one sentence and its buttons say all of it (`waitSaid`, task.mjs). `asksEnd` where the request over it draws the rounds itself; `facts` its rounds and what it cost, each `[term, value]`.
 */
export function chainParts(task, view, { asksEnd = false, waits = null } = {}) {
  const input = chainInput(task, view);
  if (input === null) return null;
  const t = { ...input, waits: waits?.step ?? null };
  const { card, record, item } = task;
  const steps = taskChain(t);
  const back = t.lane === null || t.lane === "done" ? null : cameBackText(t);
  const stands = waits === null ? standsText(task, t, steps, view) : null;
  // What it waits for in line, whom it waits for, and a rejection that goes nowhere come before why it came back.
  const first = asksEnd || (stands !== null && (["you", "line"].includes(t.lane) || stands.lead === CHAIN_WORDS.stays));
  const said = back !== null && !first ? back : stands;
  const doing = t.lane === "work" && t.round !== null && back === null ? { lead: `${followUpDoingText({ cause: t.round.cause, checks: t.round.found, findings: t.round.found })}.`, text: null } : null;
  const why = waits === null ? doing ?? said : null;
  // Beside what it waits for: how often it came back, and why where the wait is not for that itself.
  const also = why !== null && why === stands && back !== null && t.lane === "line" && t.round?.ahead !== true && t.end === null ? { lead: back.lead, text: t.round === null ? back.text : null } : null;
  const micros = record?.spentMicros ?? card?.spentMicros ?? null;
  const credit = record?.creditMicros ?? card?.creditMicros ?? 0;
  const limit = card?.followUp?.limit;
  const facts = [
    ...(t.of === null ? [] : [["Rounds", t.rounds.length > t.of ? `${count(t.of)} of ${count(t.of)}, and ${count(t.rounds.length - t.of)} a person asked for` : `${count(t.rounds.length)} of ${count(t.of)}`]]),
    ...(!(micros > 0) && !(credit > 0) ? [] : [["Cost, at list price", html`<span>${withCreditHtml(micros ?? 0, credit)}${Number.isSafeInteger(limit) ? html` of ${moneyHtml(limit)}` : null}</span>`]]),
  ];
  const kept = view.role === "operator" ? view.data?.boardFindings?.byItem?.[item] ?? [] : [];
  const pr = card === null ? null : pullRequestOf(card, view);
  // What holds it goes on from the sentence, with its own full stop between (`waitMoreHtml`).
  const lead = why === null ? null : why.more ? why.lead : typeof why.lead === "string" ? why.lead.replace(/([^.?!…])$/u, "$1.") : html`${why.lead}.`;
  const text = why === null ? null : html`<p class="tc-why">${lead === null ? null : html`<b>${lead}</b>`}${why.more ? html`${why.more}.` : null}${why.text ? ` ${why.text}` : null}${also === null ? null : ` ${also.lead}${also.text === null ? "" : ` ${also.text}`}`}</p>`;
  return {
    turn: turnOf(steps, t.lane), main: t.main !== null, rounds: roundsFold(t.rounds, kept), micros, credit,
    sub: waits !== null ? waits.sub : view.role === "operator" && pr !== null ? (pr.href === null ? pr.label : ui.outLink({ href: pr.href, label: pr.label })) : null, facts, help: waits !== null ? waitHelp(waits) : steps.length > 5 ? CHAIN_HELP_MAIN : CHAIN_HELP,
    body: html`${chainHtml(steps, { now: view.now, viewer: view.role !== "operator" })}${waits === null ? text : waitHtml(waits)}${asksEnd ? null : roundsFold(t.rounds, kept)}${card?.lane === "merge" ? mergeActs(card, view) : null}`,
  };
}
