/**
 * A project's main (issue #1719, the WorkAfterMergeCalm card), at `/projects/<id>/main`: whether the default branch works after its merges, what
 * broke it, and what waits. It has one repository open at a time: the one that needs a person, else one that fails, else the first.
 *
 *   p-wamc-ask      the one question, after the rounds of a fix: what each round came to, what can be done, and what happened. Nothing is asked
 *                   while pi still fixes it, so nothing is purple then.
 *   p-wamc-now      how it stands while nothing is asked: it works, it fails and who has it, or it was not tested. Of several repositories also a
 *                   line for each.
 *   p-wamc-merged   the merges of today as a line in time.
 *   p-wamc-how      how pi checks main, off the automation that does; p-wamc-while its three switches.
 *   p-wamc-rest     every merge, the two ways to prove it, what waits and what does not, and the way to the automation and to the fix.
 *
 * The facts are `main-check-view.mjs`'s, the words of a test, a merge's title and a person an operator's alone. The answer is the question's own
 * (`requestParts`), and each switch is the automation's own form (`main-set`) with one box changed, so a press here does what it does there.
 *
 * NEVER "WORKS" FROM SILENCE, as `main-check.mjs` says it.
 */
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { mainFormValues } from "../../main-check-form.mjs";
import { mainGaveUp, mainRowsFor, mainTests, mainTriggersOf } from "../../main-check-view.mjs";
import { listed, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { needCalmHtml, needsGround } from "../needs-calm.mjs";
import { requestsOf } from "../task-board.mjs";
import { changesOffered, clockHtml, count, plural } from "./common.mjs";
import { fixLine, goOn, holdLines, mainBranchOf, mainFactsOf, mergeLi, MAIN_CARD_WORDS, failsBanner, standsHtml, standsMark, standsText, taskRef, testNow, testing } from "./main-check.mjs";
import { projectSlot } from "./overview.mjs";
import { card, line, operatorOf, projectTag, youOf } from "./project-list-parts.mjs";
import { requestParts } from "./request.mjs";
import { forgeOut, pauseOf } from "./task.mjs";

export const PROJECT_MAIN_WORDS = Object.freeze({
  today: "What was merged today", last: "What was merged last", order: "oldest first", every: "Every merge", noMerge: "No merge was seen yet. The worker looks at the branch once a minute.",
  how: "How pi checks main", change: "Change", while: "While main fails",
  hold: "Hold merges of those files", holdWhy: "other merges go on", fix: "Let pi fix it first", nobody: "a person fixes it", choose: "Choose who", status: "Say it on open pull requests", statusWhy: "as a status",
  ways: "Two ways to prove it", rules: "What waits, and what does not", task: "On a task's page", auto: "Its automation", open: "Open the fix",
  none: "Nothing tests main here", noneSays: "No automation of this project tests the default branch after a merge. So nothing here says whether it works, and no merge waits for it.", start: "Set up a test",
  unread: MAIN_CARD_WORDS.unread, rounds: "What each round came to", letGo: "Let merges go on", fails: "What does not work", repos: "Its repositories", now: "How it stands",
});
const W = PROJECT_MAIN_WORDS;

/** Why a person is asked, as the title of the question. */
const TITLES = Object.freeze({
  rounds: (m, f) => `${m} still fails after ${f.round === null ? "every round" : plural(f.round, "round")}. What now?`, "no-word": (m) => `The fix is merged, and its test gave no answer. Does ${m} work?`,
  stopped: (m) => `${m} fails, and the work to fix it was stopped. What now?`, "not-started": (m) => `${m} fails, and no run started to fix it. What now?`,
  refused: (m) => `${m} fails, and that merge can't be taken out by itself. What now?`, taken: (m) => `${m} still fails with that merge taken out. What now?`,
  "take-closed": (m) => `${m} fails, and the pull request that takes the merge out was closed. What now?`, fault: (m) => `${m} fails, and a fault stopped each run to fix it. What now?`,
  closed: (m) => `${m} still fails, though its task was closed. What now?`,
});

const idOf = (view) => (typeof view?.query?.id === "string" ? view.query.id : null);
const projectOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).find((p) => p?.id === idOf(view)) ?? null;
/**
 * The project's repositories that something tests, in its own order; null where that is not known: the facts were not read, or the
 * file that says what tests them or whose they are. Only a file that was read says that nothing does.
 */
function rowsOf(view) {
  const facts = mainFactsOf(view), s = view?.data?.snapshot ?? null, members = projectOf(view)?.members ?? [];
  if (s === null || !Array.isArray(s.projects?.projects)) return null;
  if (facts !== null) return facts.state !== "read" ? null : mainRowsFor(facts, members);
  const named = mainTriggersOf(s);
  return named === null || mainRowsFor({ rows: named }, members).length > 0 ? null : [];
}
const urgency = (r) => (r.off ? 5 : r.word === "fails" ? (["asks", "take-out"].includes(r.fix?.word) ? 0 : 1) : r.word === "unread" ? 2 : r.word === "works" ? 4 : 3);
/** The repository the page has open: the one its address names, else the most pressing one. */
export function mainShown(rows, of = null) {
  const named = typeof of === "string" ? rows.find((r) => r.id === of) ?? null : null;
  return named ?? [...rows].sort((a, b) => urgency(a) - urgency(b))[0] ?? null;
}
const shownOf = (view) => { const rows = rowsOf(view); return rows === null ? null : mainShown(rows, view.query?.of ?? null); };

/** The open question about main that this page has, off the snapshot: its request's row, and the task it is asked on. Another request on that task is no question about main. */
function askOf(view, r) {
  if (r?.fix?.word !== "asks" || r.fix.number === null) return null;
  const item = taskRef(r);
  const p = requestsOf(view.data?.snapshot, item).find((one) => one.question?.main === r.id);
  return p === undefined ? null : { p, item };
}
/** What this page's load reads for it, in the shape Needs you's own list gives (`needsReads`). */
export function mainReads(snapshot, facts, query, now) {
  const view = { role: "viewer", now, query, data: { snapshot, mainChecks: facts } };
  const got = askOf(view, shownOf(view));
  const id = got?.p.question?.id;
  const ids = typeof id === "string" ? [id] : [];
  return { runs: new Set(typeof got?.p.jobId === "string" ? [got.p.jobId] : []), questions: ids, approvals: [], residents: [], choices: ids, picked: got?.p ?? null, item: got?.item ?? null, items: got === null ? [] : [got.item], answered: got === null ? [] : [got.p] };
}

/** What the load marks for the live pill (`PAGE_UNREAD`): whether the page says that something of main could not be read, and whether its question is on it. */
export function mainPageRead(snapshot, facts, query, now) {
  const view = { role: "viewer", now, query, data: { snapshot, mainChecks: facts } }, rows = rowsOf(view), r = rows === null ? null : mainShown(rows, query?.of ?? null);
  return { unread: rows === null || rows.some((one) => !one.off && one.word === "unread"), asks: r?.fix?.word === "asks" && !r.off };
}

// ---- the page's head -------------------------------------------------------------------------------------------------------------

export const projectMainTitle = (view) => { const r = shownOf(view); return `${r === null || r.word === "unread" ? "main" : mainBranchOf(r)} of ${projectOf(view)?.name || idOf(view) || "a project"}`; };
export function projectMainHeadline(view) {
  const rows = rowsOf(view), r = rows === null ? null : shownOf(view);
  const tag = projectTag(idOf(view), view.data?.snapshot ?? null);
  if (r === null) return html`${tag} ${rows === null ? "not known now" : "nothing tests it"}`;
  return html`${tag} ${rows.length > 1 ? html`${r.repo} ` : null}${standsText(r, view)}`;
}
/** `p-wamc-head`: the one press of the page. */
export const mainHead = (view) => { const r = shownOf(view); return r === null || r.word === "unread" ? null : testNow(r, view, undefined, null); };

// ---- what needs a person -----------------------------------------------------------------------------------------------------------

const words = (list) => (list.length === 0 ? null : html`<ul class="ny__list">${list.map((l) => html`<li>${l}</li>`)}</ul>`);
/** What does not work, whole for an operator and in number for everyone else. */
function failedHtml(r, view) {
  const n = r.tested?.count ?? 0;
  const says = `${r.tested?.more ? "At least " : ""}${plural(n, "thing")} ${n === 1 ? "does" : "do"} not work.`;
  return operatorOf(view) && r.failed !== null && r.failed.length > 0 ? html`<h3>${W.fails}</h3>${words(r.failed)}${n > r.failed.length ? html`<p class="ny__s">${says}</p>` : null}` : n > 0 ? html`<p>${says}</p>` : null;
}
/** A table of the rounds that are used up: its pull request, and what its test then said. Null for a fix that kept none. */
function roundsHtml(r, view) {
  const rounds = (r.fix?.rounds ?? []).slice(-4);
  if (rounds.length === 0) return null;
  const then = (one) => (one.count === null ? html`${one.number === null ? "no pull request came" : "its test said nothing"}` : one.count === 0 ? "works" : operatorOf(view) && one.failed?.length > 0 ? html`${one.failed.join("; ")}${one.count > one.failed.length || one.more ? `, and ${one.more ? "more" : `${count(one.count - one.failed.length)} more`}` : null}` : `${one.more ? "at least " : ""}${plural(one.count, "thing")} failed`);
  const short = r.fix.rounds.length > rounds.length || (r.fix.round !== null && rounds[0].n > 1) ? html`<p class="ny__s">Earlier rounds are not listed.</p>` : null;
  return html`<h3>${W.rounds}</h3><table class="rqt"><thead><tr><th scope="col">Round</th><th scope="col">Its pull request</th><th scope="col">Then</th></tr></thead><tbody>${rounds.map((one) => html`<tr><td>${count(one.n)}</td><td>${one.number === null ? "none" : `#${one.number}`}</td><td>${one.runId !== null && one.count !== null ? html`<a class="link" href="${hrefOf("run", { id: one.runId })}">${then(one)}</a>` : then(one)}</td></tr>`)}</tbody></table>${short}`;
}
const orText = (list) => { const names = list.map((n) => `#${n}`); return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`; };
/** What stands over the question: since when, what it came in with, what was tried and what waits. */
function leadText(r, view) {
  const came = [...r.came].sort((a, b) => b - a);
  const hold = r.letGo ? "Merges of the same files go on, since a person let them." : !r.hold ? null : r.waiting === 0 ? "A merge of the same files waits until it works." : `While ${mainBranchOf(r)} fails, ${plural(r.waiting, "merge waits", "merges wait")}.`;
  return html`${r.since === null ? `${mainBranchOf(r)} fails.` : html`${mainBranchOf(r)} fails since ${clockHtml(r.since, view.now)}.`}${came.length === 0 ? null : ` It came in with ${orText(came.slice(0, 4))}${came.length > 4 ? ` or one of ${count(came.length - 4)} more` : ""}.`}${r.fix?.round !== null && r.fix?.why === "rounds" ? ` pi tried to fix it ${r.fix.round === 1 ? "once" : `${count(r.fix.round)} times`}.` : null}${hold === null ? null : ` ${hold}`}`;
}
/** What happened, in order: what was merged into it, when it failed, what pi tried and when it asked. */
function storyOf(r, view, askedAt = null) {
  const at = (ms) => (ms === null || ms === undefined ? null : clockHtml(ms, view.now));
  const operator = operatorOf(view);
  const came = r.merges.filter((m) => r.came.includes(m.number)).slice(0, 3).reverse();
  const n = r.tested?.count ?? 0;
  const rounds = (r.fix?.rounds ?? []).slice(-3);
  return ui.story([
    ...came.map((m) => ({ at: at(m.at), kind: "pr", title: `#${m.number} was merged`, text: operator ? m.title : null })),
    { at: at(r.since), kind: "attention", title: `${mainBranchOf(r)} fails`, text: n === 0 ? null : `${r.tested?.more ? "At least " : ""}${plural(n, "thing")} ${n === 1 ? "does" : "do"} not work.` },
    ...rounds.map((one) => ({ at: at(one.at), kind: "rerun", title: `Round ${count(one.n)} is over`, text: one.number === null ? "No pull request came of it." : one.count === null ? `#${one.number} was merged, and its test said nothing.` : `#${one.number} was merged, and it still fails.` })),
    ...(askedAt === null ? [] : [{ at: at(askedAt), kind: "you", title: operator ? "pi-dispatch asked you" : "pi-dispatch asked a person", text: r.fix.why === "rounds" ? `${plural(MAIN_ROUNDS_MAX, "round")} is the most it does by itself.` : null }]),
  ]);
}
/** What each answer does: pi-dispatch's own question, so its own words, laid beside the choices the record holds. */
function effectOf(key, r) {
  const take = /^take-([1-9][0-9]{0,8})$/.exec(key ?? "");
  const waits = r.waiting === 0 ? "Merges of the same files go on" : `The ${plural(r.waiting, "merge that waits goes", "merges that wait go")} on`;
  if (take) return `pi-dispatch opens a pull request without #${take[1]}. You merge it, and the test runs again.`;
  return { "one-more": "pi gets one more round, with what the last one left.", "let-go": `${waits}, and ${mainBranchOf(r)} stays broken until someone fixes it.`, "test-again": "One more test of the newest commit. No round is used." }[key] ?? null;
}
/** The view with those words beside the question's choices, for the one form that draws them. */
function explained(view, p, r) {
  const id = p.question?.id, texts = view.data?.requestTexts?.texts ?? {}, said = Object.hasOwn(texts, id ?? "") ? texts[id] : null;
  const keys = (view.data?.questionChoices?.choices?.[id] ?? said?.request?.choices ?? []).map((c) => c?.key);
  const effects = Object.fromEntries(keys.map((key) => [key, effectOf(key, r)]).filter(([, does]) => does !== null));
  return said === null || keys.length === 0 ? view : { ...view, data: { ...view.data, requestTexts: { ...view.data.requestTexts, texts: { ...texts, [id]: { ...said, request: { ...(said.request ?? {}), effects } } } } } };
}
/** The merges that wait, as lines: the numbers that are known, then how many more there are. */
function heldList(r, view) {
  if (!r.hold || r.letGo || r.waiting === 0) return null;
  const known = r.waits.filter((w) => w.number !== null).slice(0, 3), left = r.waiting - known.length;
  return ui.lineList([...known.map((w) => ({ mark: "pr", title: html`<b>#${String(w.number)}</b>`, small: w.since === null ? null : html`since ${clockHtml(w.since, view.now)}` })), ...(left > 0 ? [{ mark: "pr", title: known.length > 0 ? `${count(left)} more` : plural(left, "merge") }] : [])]);
}
/** The press that lets the held merges go on, where the question itself is not here to offer it. */
const letThem = (r, view) => (r.hold && !r.letGo ? goOn(r, view, true, W.letGo) : null);
const outRef = (r) => { const href = r.fix?.number ? hrefOf("task", { item: taskRef(r) }) : null; return href === null ? null : html`<a class="link" href="${href}">${shortRef(taskRef(r))}</a>`; };

/** `p-wamc-ask`: the one question about main, or a pull request that only a person merges; nothing while pi has it. */
export function mainAsk(view) {
  const r = shownOf(view);
  if (r === null || r.word !== "fails" || r.off || !["asks", "take-out"].includes(r.fix?.word)) return null;
  const operator = operatorOf(view), branch = mainBranchOf(r), id = idOf(view), s = view.data?.snapshot ?? null;
  const ground = (item, over) => needsGround(operator ? "Needs you" : "Needs a person", needCalmHtml({ project: id, slot: projectSlot(id, s), ref: shortRef(taskRef(r)), refHref: hrefOf("task", { item: taskRef(r) }), why: null, todo: null, ...item }, { now: view.now, viewer: !operator, heading: true, asks: "pi-dispatch asks", out: outRef(r), s, ...over }), { tone: "parked", n: 1 });
  const found = html`${failedHtml(r, view)}${roundsHtml(r, view)}<p class="rq-k">${r.tested?.runId ? html`<a class="link" href="${hrefOf("run", { id: r.tested.runId })}">Its last test</a>` : null}</p>`;
  const holds = heldList(r, view);
  if (r.fix.word === "take-out") {
    const pull = r.fix.pullRequest === null ? "a pull request" : `#${r.fix.pullRequest}`, takes = r.fix.takes === null ? "a merge" : `#${r.fix.takes}`;
    const under = operator ? html`<p>Merge it on its forge to undo that change. pi-dispatch merges nothing itself, and tests ${branch} again after it.</p><div class="ny__acts">${r.fix.pullRequest === null ? null : pullOut(view, r)}${ui.btn({ href: hrefOf("task", { item: taskRef(r) }), label: "Its task" })}${letThem(r, view)}</div>` : html`<p>A person merges it on its forge, or not.</p>`;
    return ground({ kind: "fault", at: r.fix.at, title: `${capital(pull)} takes ${takes} out again. Merge it?`, lead: leadText(r, view) }, { parts: { found }, story: storyOf(r, view), under, holds, named: operator ? "What you can do" : "" });
  }
  const got = askOf(view, r);
  const why = Object.hasOwn(TITLES, r.fix.why ?? "") ? r.fix.why : "rounds";
  const title = TITLES[why](branch, r.fix);
  // The question itself could not be found in the snapshot: it was answered a moment ago, or the list was not read. Its task has it.
  if (got === null) return ground({ kind: "fault", at: r.fix.at, title, lead: leadText(r, view) }, { parts: { found }, story: storyOf(r, view), holds, under: html`<p class="ny__s">${s?.parkedUnreachable ? "The questions could not be read just now, so its form is not here." : "Its question is on its task."}</p><div class="ny__acts">${ui.btn({ href: hrefOf("task", { item: got?.item ?? taskRef(r) }), icon: "chev-r", label: "Open its task" })}${letThem(r, view)}</div>`, named: "" });
  // Who only looks along reads that a person is asked and why, in the page's own words, and none of the question's.
  if (!operator) return ground({ kind: "fault", at: Number.isFinite(got.p.parkedAt) ? got.p.parkedAt : r.fix.at, title, lead: leadText(r, view) }, { parts: { found }, story: storyOf(r, view, got.p.parkedAt ?? r.fix.at), holds, under: html`<p>A person decides this. Only an operator sees the choices.</p>`, named: "" });
  const own = explained(view, got.p, r);
  const at = (over) => `${hrefOf("project-main", { id, ...(r.id === view.query?.of ? { of: r.id } : {}), ...over })}`;
  const parts = requestParts(got.p, own, { id: "ans-1", at, stays: true, facts: { beside: null } });
  const item = { ...parts.item, kind: parts.item.kind, project: id, slot: projectSlot(id, s), quote: false, lead: null, leadWhole: null, title, more: null, asked: { ...(parts.item.asked ?? {}), text: null } };
  return needsGround("Needs you", needCalmHtml(item, { now: view.now, asks: "pi-dispatch asks", out: html`${outRef(r)} ${forgeOut(view, got.item)}`, titleHref: null, task: title, parts: { ...parts.parts, lead: leadText(r, view), found }, story: storyOf(r, view, Number.isFinite(item.at) ? item.at : r.fix.at), holds, holdsLeft: true, under: pauseOf(got.p, view), s }), { tone: "parked", n: 1 });
}
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** The pull request that takes a merge out, where the console knows its forge's address. */
const pullOut = (view, r) => forgeOut(view, `${r.forge}:${r.repo}${r.forge === "gitlab" || r.forge === "azure" ? "!" : "#"}${r.fix.pullRequest}`, { label: `Open #${r.fix.pullRequest}`, btn: "answer" });

// ---- how it stands -----------------------------------------------------------------------------------------------------------------

/** `p-wamc-now`: how it stands while nothing is asked, and of several repositories a line for each. */
export function mainNow(view) {
  const rows = rowsOf(view);
  if (rows === null) return card({ title: W.now, body: line(W.unread) });
  if (rows.length === 0) return card({ title: W.none, body: html`${line(W.noneSays)}${changesOffered(view) ? html`<div class="tk__acts">${ui.btn({ href: hrefOf("trigger-add", { starts: "merge" }), icon: "plus", label: W.start })}</div>` : null}` });
  const r = shownOf(view);
  const asked = r.word === "fails" && !r.off && ["asks", "take-out"].includes(r.fix?.word);
  const each = rows.length < 2 ? null : ui.lineList(rows.map((one) => ({ mark: standsMark(one), title: one === r ? html`<b>${one.repo}</b>` : one.repo, small: standsText(one, view), href: one === r ? null : hrefOf("project-main", { id: idOf(view), of: one.id }) })));
  const letGo = asked && r.letGo ? html`<ul class="wq-lines">${holdLines(r, view)}</ul>` : null;
  const state = asked ? letGo : nowHtml(r, view);
  if (each === null && state === null) return null;
  return card({ title: each === null ? W.now : W.repos, sub: each === null ? null : `${mainBranchOf(r)} of ${r.repo} is open below`, body: html`${each}${state}` });
}
function nowHtml(r, view) {
  if (r.off) return line(MAIN_CARD_WORDS.off);
  if (r.word === "unread") return line(MAIN_CARD_WORDS.unread);
  if (r.word === "new") return line(MAIN_CARD_WORDS.notSeen);
  const lacks = r.lacks === true && r.status ? line(MAIN_CARD_WORDS.lacks) : null;
  const now = testing(r, view);
  if (r.word !== "fails") return html`${standsHtml(r, view)}${now === null ? null : line(now)}${lacks}`;
  const quiet = r.fixes && (r.fix === null || (["opening", "works"].includes(r.fix.word) && r.fix.why === null));
  return html`${failsBanner(r, view)}<ul class="wq-lines">${fixLine(r, view)}${holdLines(r, view)}</ul>${now === null ? null : line(now)}${quiet ? line(`Nothing here needs ${youOf(view)}. ${operatorOf(view) ? MAIN_CARD_WORDS.foot : MAIN_CARD_WORDS.footViewer}`) : null}${lacks}`;
}

// ---- the merges ----------------------------------------------------------------------------------------------------------------------

const LINE_MAX = 6;
const sameDay = (ms, now) => Number.isFinite(ms) && Number.isFinite(now) && new Date(ms).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
/**
 * The steps of the line, oldest first: a merge each, the ones one failed test had in it together as one, then the merges that wait. The merge that broke it
 * is always one of them, however many came after. `unsaid` counts the merges the line has no room for, `more` that older ones of today may be kept unread, `left` the ones that wait and are not on it.
 */
export function mergeSteps(r, now) {
  const newest = r.merges.filter((m) => sameDay(m.at, now)), today = newest.length > 0;
  const shown = today ? newest : r.merges.slice(0, 3);
  // What broke it may be of an earlier day, or older than the merges that are listed: then its number is what is known of it.
  const broken = r.word !== "fails" ? [] : r.came.filter((n) => !shown.some((m) => m.number === n)).sort((a, b) => b - a).map((n) => r.merges.find((m) => m.number === n) ?? { number: n, title: null, at: null, test: "failed" });
  const of = [...shown, ...broken].reverse();
  const steps = [];
  // What one failed test had in it is one step, at the first of them, also where others that need no test landed between them.
  let red = null;
  for (const m of of) {
    if (r.word !== "fails" || !r.came.includes(m.number)) steps.push({ merges: [m], broke: false });
    else if (red === null) steps.push(red = { merges: [m], broke: true });
    else red.merges.push(m);
  }
  const holds = r.word === "fails" && r.hold && !r.letGo, landed = (w) => w.number !== null && r.merges.some((m) => m.number === w.number);
  const held = holds ? r.waits.filter((w) => w.number !== null && !landed(w)).slice(0, 2).map((w) => ({ waits: w.number })) : [];
  const others = steps.filter((s) => !s.broke), free = LINE_MAX - held.length - (red === null ? 0 : 1);
  const kept = new Set([red, ...others.slice(-free)]);
  return { today: today && broken.length === 0, more: newest.length === r.merges.length && r.more > 0, steps: [...steps.filter((s) => kept.has(s)), ...held], unsaid: steps.filter((s) => !kept.has(s)).reduce((n, s) => n + s.merges.length, 0), left: holds ? Math.max(0, r.waiting - held.length - r.waits.filter(landed).length) : 0 };
}
/** How a merge's test ended, as its mark and its words on the line. */
const SAID = Object.freeze({ passed: ["ok", "done", "works"], mended: ["ok", "done", "main failed with it, and works since"], "not-needed": ["no", "minus", "needs no test"], failed: ["bad", "attention", "fails"], waiting: ["to", "clock", "not tested yet"] });
/** The same of one merge now: a test of it may run, or have given up without a word. */
const saidOf = (r, m) => (m.test !== "waiting" ? SAID[m.test] ?? SAID.waiting : mainTests(r, m.number) ? ["to", "running", "is being tested"] : mainGaveUp(r) ? ["no", "minus", "its test gave no answer"] : SAID.waiting);
const TITLE_MAX = 70;
/** What was merged, in few words: one title, or the first and how many more. The whole ones are under Every merge. */
function titlesOf(merges) {
  const titles = merges.map((m) => m.title).filter((t) => t !== null);
  if (titles.length === 0) return null;
  const first = titles[0].length > TITLE_MAX ? `${titles[0].slice(0, TITLE_MAX - 3).trimEnd()}...` : titles[0];
  return titles.length === 1 ? first : `${first}, and ${count(titles.length - 1)} more`;
}
/** `p-wamc-merged`: what was merged, as a line in time. */
export function mainMerged(view) {
  const r = shownOf(view);
  if (r === null || r.off || ["unread", "new"].includes(r.word)) return null;
  const { today, more, steps, unsaid, left } = mergeSteps(r, view.now);
  const operator = operatorOf(view);
  const every = r.merges.length === 0 ? null : html`<a class="link" href="#main-every">${W.every}</a>`;
  const at = (m) => (m.at === null ? null : html`${clockHtml(m.at, view.now)}, `);
  const li = (k, icon, name, what, said, href = null) => html`<li class="mln--${k}"><i>${ui.icon(icon, { size: "sm" })}</i><a${href === null ? null : html` href="${href}"`}><b>${name}</b>${what === null ? null : html`<span>${what}</span>`}</a><small>${said}</small></li>`;
  const drawn = steps.map((s) => {
    if (s.waits !== undefined) return li("to", "clock", `#${s.waits}`, null, "waits");
    const m = s.merges.at(-1), all = s.merges.map((one) => `#${one.number}`), numbers = all.length > 5 ? [...all.slice(0, 4), `${count(all.length - 4)} more`] : all;
    const what = operator ? titlesOf(s.merges) : null;
    if (s.broke) return li("bad", "attention", listed(numbers), what, html`${at(m)}${mainBranchOf(r)} fails${r.since === null ? null : html` since ${clockHtml(r.since, view.now)}`}`);
    const [k, icon, says] = saidOf(r, m);
    return li(k, icon, numbers[0], what, html`${at(m)}${says}`);
  });
  return card({ title: today || steps.length === 0 ? W.today : W.last, sub: drawn.length === 0 ? null : W.order, end: every, body: drawn.length === 0 ? line(W.noMerge) : html`<ol class="mln">${drawn}</ol>${unsaid > 0 ? line(`${more ? "At least " : ""}${count(unsaid)} more ${unsaid === 1 ? "was" : "were"} merged: see ${W.every}.`) : null}${left > 0 ? line(steps.some((s) => s.waits !== undefined) ? `${count(left)} more ${left === 1 ? "merge waits" : "merges wait"}.` : `${plural(left, "merge waits", "merges wait")}.`) : null}` });
}

// ---- how it is checked -----------------------------------------------------------------------------------------------------------------

const triggerOf = (view, r) => (Array.isArray(view.data?.snapshot?.triggers?.triggers) ? view.data.snapshot.triggers.triggers : []).find((t) => t?.type === "after_merge" && t.id === r.id) ?? null;
/** The entry of the file with its digest, where this reader may change it here. */
const entryOf = (view, r) => (changesOffered(view) ? (view.data?.fileForms?.mainTests ?? []).find((m) => m.id === r.id) ?? null : null);
const editHref = (r) => (r.index === null ? null : `${hrefOf("trigger-edit", { index: r.index })}#p-wae-main`);

/** `p-wamc-how`: what asks for a test, what proves it and what one may cost, each line the way to its box. */
export function mainHow(view) {
  const r = shownOf(view), t = r === null ? null : triggerOf(view, r);
  if (t === null) return null;
  const entry = entryOf(view, r), run = entry?.entry?.run ?? null, v = entry === null ? null : mainFormValues(entry.entry);
  const href = entry === null ? null : editHref(r);
  const paths = Array.isArray(t.paths) ? t.paths : [];
  const row = (name, value) => (value === null ? null : { name, value, strong: true, href });
  const rows = [
    row("After a merge into", mainBranchOf(r)), row("That changes", paths.length === 0 ? "any file" : `${paths.slice(0, 2).join(", ")}${paths.length > 2 ? ` and ${count(paths.length - 2)} more` : ""}`),
    r.proof === "checks" ? row("Proved by", "its checks on the forge") : row("With the skill", t.flow ?? "not named"),
    v === null || v.locks === "" ? null : row("One at a time with", v.locks.split(" ").join(", ")),
    run === null || r.proof === "checks" ? null : row("At most", v.maxCostUsd === "" ? "the deployment's limit a run" : isNoLimit(v.maxCostUsd) ? "no limit of its own" : `$${v.maxCostUsd} a run`),
  ];
  return card({ title: W.how, end: href === null ? null : html`<a class="link" href="${href}">${W.change}</a>`, body: ui.setLines(rows) });
}
/** `p-wamc-while`: what follows while it fails, a switch for each. One that starts something needs a choice first, which its form has. */
export function mainWhile(view) {
  const r = shownOf(view), t = r === null ? null : triggerOf(view, r);
  if (t === null) return null;
  const entry = entryOf(view, r), digest = entry?.digest ?? null;
  const flip = (field, on, value, label) => ui.switchHtml({ on, label, ...(digest === null ? {} : { action: "main-set", hidden: [["mainId", r.id], ["entryDigest", digest], value === "" ? { name: field, value, sendsEmpty: true } : [field, value]] }) });
  const line = (label, why, end) => html`<li class="setr"><span><b>${label}</b><small>${why}</small></span>${end}</li>`;
  const label = t.main?.fix ?? null;
  const fixer = label === null ? null : (view.data?.snapshot?.triggers?.triggers ?? []).find((x) => x?.type === "label" && x.off !== true && x.forge === t.forge && (x.any ?? []).includes(label)) ?? null;
  const fixes = label === null ? W.nobody : `with ${typeof fixer?.name === "string" && fixer.name !== "" ? fixer.name : `the label ${label}`}, ${plural(MAIN_ROUNDS_MAX, "round")} at most`;
  return card({ title: W.while, body: html`<ul class="setl">${[
    line(W.hold, r.hold ? W.holdWhy : "no merge waits", flip("hold", r.hold, r.hold ? "no" : "yes", W.hold)),
    line(W.fix, fixes, label === null && digest !== null ? ui.btn({ href: editHref(r), kind: ["sm"], label: W.choose }) : flip("fix", label !== null, "", W.fix)),
    line(W.status, W.statusWhy, flip("status", r.status, r.status ? "no" : "yes", W.status)),
  ]}</ul>` });
}

// ---- the rest --------------------------------------------------------------------------------------------------------------------------

const table = (heads, rows) => html`<table class="rqt"><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows.map((cells) => html`<tr>${cells.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table>`;
/** The two ways a test proves that main works. */
export const PROOF_WAYS = Object.freeze([
  ["Good for", "a deploy, a test stack, a device", "a project whose CI already deploys and tests main"], ["Costs", "one run for each group of merges", "nothing: no run and no model"],
  ["Says it by", "passed or failed for that commit, and what failed", "the result of its checks on the forge"], ["Says nothing", "not tested, never passed", "the same"],
]);
/** What waits while main fails, and what does not. */
export const HOLD_RULES = Object.freeze([
  ["A merge grant wants to merge", "It waits while main fails, if the files are the same."], ["You merge on the forge", "It can't stop you. The pull request says that main fails, where that switch is on."],
  ["More merges land during a test", "One more test after it, of the newest commit, for all of them."], ["The fix is ready", "It never waits for this rule."], ["Someone starts the deploy themselves", "The same lock, so never two at once."],
]);
/** `p-wamc-rest`: what else there is to read or change. */
export function mainRest(view) {
  const r = shownOf(view);
  if (r === null) return null;
  const merges = r.merges ?? [];
  const more = r.more > 0 ? line(`${count(r.more)} older ${r.more === 1 ? "merge is" : "merges are"} kept and not listed.`) : null;
  const t = triggerOf(view, r);
  return card({ title: ui.REST_TITLE, body: ui.ways([
    merges.length === 0 ? null : { icon: "pr", title: W.every, small: `the newest ${count(merges.length)}, with what their test said`, id: "main-every", body: html`<ul class="wq-lines">${merges.map((m) => mergeLi(r, m, view))}</ul>${more}` },
    { icon: "done", title: W.ways, small: "a skill, or the checks on main", id: "main-ways", body: table(["", "A skill", "The checks on main"], PROOF_WAYS) },
    { icon: "info", title: W.rules, small: `${count(HOLD_RULES.length)} cases`, id: "main-rules", body: table(["What happens", "What pi-dispatch does"], HOLD_RULES) },
    { icon: "issue", title: W.task, small: "a sixth step: On main", id: "main-task", body: html`<p class="wf-sys__l">A task here has a sixth step, On main. It is done once main works with its merge, or when none of its files needs a test.</p><p class="wf-sys__l">One that breaks main never opens again: the fix is a task of its own.</p>` },
    r.index === null ? null : { icon: "bolt", title: t?.name || W.auto, small: "the automation that checks main", href: hrefOf("trigger", { index: r.index }) },
    r.fix?.number ? { icon: "runs", title: W.open, small: shortRef(taskRef(r)), href: hrefOf("task", { item: taskRef(r) }) } : null,
  ]) });
}

export const PROJECT_MAIN_PANELS = Object.freeze([["p-wamc-head", mainHead], ["p-wamc-ask", mainAsk], ["p-wamc-now", mainNow], ["p-wamc-merged", mainMerged], ["p-wamc-how", mainHow], ["p-wamc-while", mainWhile], ["p-wamc-rest", mainRest]]);
export const PROJECT_MAIN_LAYOUT = Object.freeze(["p-wamc-ask", "p-wamc-now", "p-wamc-merged", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wamc-how"] }, { cls: "nt-l", items: ["p-wamc-while"] }] }, "p-wamc-rest"]);
