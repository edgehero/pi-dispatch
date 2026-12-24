/**
 * The decisions a project's goal waits for (issue #1573, `REQ-GOAL-DECISIONS`): on Home above Needs you, the WorkHome card's `p-wh-goal`,
 * and on the project's Roadmap with what was decided, the WorkRoadmap card's `p-wrm-decisions`. One module, so both say one thing.
 *
 * ONE STANDS OPEN, the one that holds up the most, and the others beside it to pick: its question, why it is asked, its choices, what the
 * roadmap suggests and what it unblocks. Four show and the rest unfold. Which stands open is the browser's to change, with no script
 * (`:has`, components/bundle.css), and picking one decides nothing. A SUGGESTION IS NOT AN ANSWER: it is picked as the page opens and counts
 * once a person presses Decide, which opens a preview as every write does.
 *
 * WHOSE WORDS. Questions, reasons, choices and what is suggested are the flow's, read from a repository's own document: a stranger's. They
 * are drawn as text, to an operator alone (REQ-CONSOLE-SECURITY (l)); the choices only where they can be used. A viewer and an agent's page
 * read how many are open. They are never in Needs you's number: a decision holds up a goal, a request holds up a run.
 */
import { DECISION_WORDS_MAX } from "@edgehero/pi-dispatch/roadmap-decisions";
import { WORK_KEPT_MS } from "@edgehero/pi-dispatch/retention";
import { SETTLED_MAX } from "@edgehero/pi-dispatch/settled";
import { hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { shortRef } from "../../words.mjs";
import { canAct, count, plural, timeHtml } from "./common.mjs";

/** How many stand beside the open one before the rest unfold (the card's four), and how many goals Home draws whole. */
export const DECISIONS_SHOWN = 4;
export const DECISION_GOALS_SHOWN = 3;

/** The panels' words, for the ledger and the tests. */
export const DECISION_WORDS = Object.freeze({
  sub: "the one that holds up the most first",
  roadmap: "Roadmap",
  yours: "Yours to decide",
  again: "Asked again",
  suggests: "roadmap suggests",
  own: "Type your own",
  ownNote: "In your own words",
  ownTitle: "Your own answer",
  unblocks: "Unblocks",
  from: "From",
  changed: "What changed",
  whose: "Its words, not pi-dispatch's",
  decide: "Decide",
  after: "Starts no run and spends nothing.",
  readOnly: "This console is read-only: the choices are made on one that takes changes.",
  viewer: "An operator decides these. Only an operator reads what they ask.",
  unread: "The decisions your goals wait for could not be read, so whether one is open is not known. The next refresh tries again.",
  later: "A newer release of pi-dispatch wrote these decisions, or they could not be read back, so what is open is not known.",
  title: "Decisions",
  none: "No decision is open.",
  decided: "Decided",
  decidedNote: `Later runs and reviews of the project get each as a settled answer while its list holds it: ${SETTLED_MAX} answers at most, and none once no run has read them for ${WORK_KEPT_MS / 86_400_000} days. The next roadmap update gets each from here.`,
  noMore: "asked no more",
  askedAgain: "asked again: it stands above, open",
  gone: "Runs no longer get this answer",
  held: "No job gets this answer while the roadmap asks the question otherwise",
  reachUnread: "Whether runs still get each of these could not be read.",
});

const operatorOf = (view) => view?.role === "operator";
const openOf = (row) => (Array.isArray(row?.open) ? row.open : []);
const howMany = (row) => (Array.isArray(row?.open) ? row.open.length : Number.isSafeInteger(row?.open) ? row.open : 0);
const cardHtml = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const line = (words) => html`<p class="wf-sys__l">${words}</p>`;
const roadmapHref = (project) => `${hrefOf("project-roadmap", { id: project })}#p-wrm-decisions`;

/**
 * What a page knows of them, for its reader: `{ rows, unread }`. The operator's words where its load read them (`goalDecisions`), else the
 * snapshot's counts, every role's. `null` where no project keeps a roadmap: nothing is said then.
 */
export function goalDecisionsOf(view) {
  const counted = view?.data?.snapshot?.goalDecisions ?? null;
  const worded = operatorOf(view) ? view?.data?.goalDecisions ?? null : null;
  if (counted === null && worded === null) return null;
  const got = Array.isArray(worded?.rows) ? worded : counted;
  if (got === null || got.unreadable || !Array.isArray(got.rows)) return { rows: [], unread: true };
  return { rows: got.rows.filter((r) => typeof r?.project === "string"), unread: false };
}

/** How many decisions are open over every goal, `{ open, goals, atLeast }`, by the snapshot every role reads; null where none is asked anywhere. */
export function decisionsCount(snapshot) {
  const got = snapshot?.goalDecisions ?? null;
  if (got === null) return null;
  const rows = (Array.isArray(got.rows) ? got.rows : []).filter((r) => typeof r?.project === "string");
  const open = rows.filter((r) => howMany(r) > 0);
  return { open: open.reduce((n, r) => n + howMany(r), 0), goals: open.map((r) => r.project), atLeast: Boolean(got.unreadable) || rows.some((r) => r.unread === true) };
}

/** "web's goal waits for 2 decisions", or for several goals how many between them; null where none is open. */
export function decisionsSentence(got) {
  if (got === null || got.open === 0) return null;
  const n = `${got.atLeast ? "at least " : ""}${plural(got.open, "decision")}`;
  return got.goals.length === 1 ? `${got.goals[0]}'s goal waits for ${n}` : `${count(got.goals.length)} goals wait for ${n}`;
}

/** Whether a goal waits for a decision, or nobody knows: then a list with nothing in it says "nothing else", never "nothing". */
export const decisionsWait = (snapshot) => { const got = decisionsCount(snapshot); return got !== null && (got.open > 0 || got.atLeast); };

/** Needs you's own page, on what it does not count: the decisions the goals wait for, which stand on Home; null where none does. */
export function decisionsNote(view) {
  const got = decisionsCount(view?.data?.snapshot);
  const says = decisionsSentence(got);
  if (says === null) return got?.atLeast === true ? line("Whether a goal waits for a decision could not be read.") : null;
  return line(html`${says}. ${got.open === 1 ? "It stands" : "They stand"} on <a class="link" href="${hrefOf("overview")}#p-wh-goal">Home</a>, not in this count.`);
}

/** How many decisions one project's goal waits for, for every role; 0 where none is, or where that was not read. */
export const decisionsOpenOf = (view, project) => howMany((Array.isArray(view?.data?.snapshot?.goalDecisions?.rows) ? view.data.snapshot.goalDecisions.rows : []).find((r) => r?.project === project) ?? null);

/** What a project's Overview says of them beside its goals (the WorkProject card), or null where none is open. */
export function decisionsLine(view, project) {
  const got = view?.data?.snapshot?.goalDecisions ?? null;
  if (got === null) return null;
  const row = (Array.isArray(got.rows) ? got.rows : []).find((r) => r?.project === project) ?? null;
  if (got.unreadable || row?.unread === true) return html`<p class="muted">Whether its goal waits for a decision could not be read.</p>`;
  const n = howMany(row);
  return n === 0 ? null : html`<p><a class="link" href="${roadmapHref(project)}">Its goal waits for ${plural(n, "decision")}</a></p>`;
}

const suggestedOf = (d) => (Array.isArray(d.choices) ? d.choices : []).find((c) => c.label === d.suggested) ?? null;

/** One of the list: its id, its question and what the roadmap suggests. It picks which stands open, and decides nothing. */
function pickHtml(d, i, name) {
  // A console that takes no change is handed no choice and no suggestion, so it does not say that there is none.
  const says = d.before?.replaces ? DECISION_WORDS.again : !Array.isArray(d.choices) ? null : d.suggested === undefined ? DECISION_WORDS.yours : `Suggested: ${d.suggested}`;
  return html`<label class="wq-opt"><input class="sr" type="radio" name="${name}" value="${String(i + 1)}"${i === 0 ? html` checked` : null}><span class="wq-key wdc-id" title="${d.id}">${d.id}</span><span><b>${d.question}</b>${says === null ? null : html`<small>${says}</small>`}</span></label>`;
}

/** What a decision unblocks: each item's task, with its title where this page read it. */
function unblocksHtml(d, titles) {
  if (d.unblocks.length === 0) return null;
  return html`<div><dt>${DECISION_WORDS.unblocks}</dt><dd>${d.unblocks.map((ref) => {
    const title = titles !== null && typeof titles === "object" && Object.hasOwn(titles, ref.toLowerCase()) ? titles[ref.toLowerCase()] : null;
    return html`<span class="wdc-ref"><a class="link" href="${hrefOf("task", { item: ref.toLowerCase() })}" title="${ref}">${shortRef(ref)}</a>${typeof title === "string" ? html` ${title}` : null}</span>`;
  })}</dd></div>`;
}

/** The one that stands open: what it asks and its answer's own form, or on a console that takes no change what it asks alone. */
function openHtml(d, row, view, id) {
  const words = html`<h3 class="wq-q" id="${id}-q">${d.question}</h3><p>${d.why}</p>${d.changed === undefined ? null : html`<p class="ny__short"><b>${DECISION_WORDS.changed}</b> ${d.changed}</p>`}${d.before ? line(html`It was decided: ${d.before.answer}, by ${d.before.by}, ${timeHtml(d.before.at, view.now)}.${d.before.then === "question" ? html` It was asked then: ${d.before.question}` : d.before.then === "choices" ? " Its choices were others then." : null}`) : null}`;
  const facts = html`<dl>${unblocksHtml(d, view.data?.decisionTitles?.titles ?? null)}<div><dt>${DECISION_WORDS.from}</dt><dd>${row.project}'s roadmap${Number.isFinite(row.at) ? html`, ${timeHtml(row.at, view.now)}` : null}. ${DECISION_WORDS.whose}</dd></div></dl>`;
  const choices = canAct(view) && Array.isArray(d.choices) ? d.choices : [];
  if (choices.length === 0) return html`<div class="wq-why" role="group" aria-labelledby="${id}-q">${words}${facts}${view?.readOnly === true ? line(DECISION_WORDS.readOnly) : null}</div>`;
  const suggested = suggestedOf(d);
  const opt = (value, label, note, { key = null, rec = false } = {}) => html`<label class="wq-opt wdc-ans"><input class="sr" type="radio" name="${id}-a" value="${value}"${key === null ? null : html` data-key="${key}"`}${rec ? html` checked` : null}><span><b>${label}</b>${rec ? html`<em>${DECISION_WORDS.suggests}</em>` : null}${note ? html`<small>${note}</small>` : null}</span></label>`;
  return html`<form class="act wq-why" data-action="decision-answer" autocomplete="off" data-slot-here role="group" aria-labelledby="${id}-q">${ui.hiddenFields([["project", row.project], ["decision", d.id], ["digest", d.digest]])}${words}
<div class="wq-opts" role="radiogroup" aria-labelledby="${id}-q">${choices.map((c, i) => opt(String(i + 1), c.label, c.effect, { key: "choice", rec: c === suggested }))}${opt("_words", DECISION_WORDS.own, DECISION_WORDS.ownNote)}</div>
<div class="field wdc-own" data-with="_words"><label for="${id}-own">${DECISION_WORDS.ownTitle}</label>${ui.textarea({ id: `${id}-own`, name: "text", rows: 3, maxlength: DECISION_WORDS_MAX })}</div>
${facts}<div class="ny__acts">${ui.btn({ type: "submit", kind: ["answer"], icon: "flag", label: DECISION_WORDS.decide, scripted: true })}<span class="ny__after">${DECISION_WORDS.after}</span></div></form>`;
}

/** The open decisions of one goal: the list to pick from, and the one picked. */
function pairHtml(row, view, at) {
  const list = openOf(row);
  const id = `${at}-${row.project}`;
  const picks = list.map((d, i) => pickHtml(d, i, `${id}-d`));
  const rest = picks.length - DECISIONS_SHOWN;
  const opts = (some) => html`<div class="wq-opts" role="radiogroup" aria-label="${`${row.project}'s decisions`}">${some}</div>`;
  // Which one stands open is held against a live update as a filter is (`data-live-hold`); it is sent nowhere.
  return html`<div class="wq-pair wdc"><form class="wdc-list" data-live-hold>${opts(picks.slice(0, DECISIONS_SHOWN))}${rest <= 0 ? null : html`<details class="wdc-more"><summary class="link">Show ${count(rest)} more</summary>${opts(picks.slice(DECISIONS_SHOWN))}</details>`}</form><div class="wdc-whys">${list.map((d, i) => openHtml(d, row, view, `${id}-${i + 1}`))}</div></div>`;
}

const waitsTitle = (row, view) => `${row.project}'s goal waits for ${operatorOf(view) ? "you" : "a person"}`;
const roadmapLink = (row) => html`<a class="link" href="${roadmapHref(row.project)}">${DECISION_WORDS.roadmap}</a>`;

/** `p-wh-goal`: what each goal waits for, above Needs you; not drawn while nothing is open. What could not be read is said, never as none. */
export function homeDecisions(view) {
  const got = goalDecisionsOf(view);
  if (got === null) return html``;
  if (got.unread) return cardHtml({ title: DECISION_WORDS.title, body: line(DECISION_WORDS.unread) });
  const unread = got.rows.filter((r) => r.unread === true);
  // The goal whose decision holds up the most stands first, as its decisions do; a count alone has the most decisions first.
  const weight = (r) => (Array.isArray(r.open) ? r.open[0]?.unblocks?.length ?? 0 : 0);
  const rows = got.rows.filter((r) => howMany(r) > 0).map((r, i) => ({ r, i })).sort((a, b) => weight(b.r) - weight(a.r) || howMany(b.r) - howMany(a.r) || a.i - b.i).map(({ r }) => r);
  if (rows.length === 0 && unread.length === 0) return html``;
  const cards = rows.slice(0, DECISION_GOALS_SHOWN).map((row) => {
    if (!Array.isArray(row.open)) return cardHtml({ title: waitsTitle(row, view), sub: plural(row.open, "decision"), end: roadmapLink(row), body: line(html`${row.project}'s goal waits for ${plural(row.open, "decision")}${Number.isFinite(row.since) ? html`, the oldest asked ${timeHtml(row.since, view.now)}` : null}. ${operatorOf(view) ? "What they ask could not be read just now." : DECISION_WORDS.viewer}`) });
    return cardHtml({ title: waitsTitle(row, view), sub: `${plural(row.open.length, "decision")}${row.open.length > 1 ? `, ${DECISION_WORDS.sub}` : ""}`, end: roadmapLink(row), body: pairHtml(row, view, "goal") });
  });
  const past = rows.slice(DECISION_GOALS_SHOWN);
  const more = past.length === 0 ? null : line(html`${plural(past.length, "more goal")} ${past.length === 1 ? "waits" : "wait"}: ${past.map((r, i) => html`${i > 0 ? ", " : null}<a class="link" href="${roadmapHref(r.project)}">${r.project}</a> (${count(howMany(r))})`)}.`);
  const later = unread.length === 0 ? null : line(html`${unread.map((r) => r.project).join(", ")}: ${DECISION_WORDS.later}`);
  return html`<div class="wf-stack">${cards}${more === null && later === null ? null : cardHtml({ title: DECISION_WORDS.title, body: html`${more}${later}` })}</div>`;
}

/** What a person decided for one goal, newest first: who, when, and Undo. */
function decidedHtml(row, view) {
  const list = Array.isArray(row.decided) ? row.decided : [];
  if (list.length === 0) return null;
  const act = canAct(view);
  const rows = list.map((e) => html`<tr data-slot-here><td>${ui.mark("ready")}</td><td><span class="wt__t"><b title="${e.id}">${e.question}</b>${e.asksNow ? html`<small>${e.id} now asks: ${e.asksNow}</small>` : null}${e.changed === undefined ? null : html`<small>${DECISION_WORDS.changed}: ${e.changed}</small>`}${e.stillAsked || e.asksNow ? null : html`<small>${e.askedAgain ? DECISION_WORDS.askedAgain : DECISION_WORDS.noMore}</small>`}${e.reaches === false ? html`<small>${e.held ? DECISION_WORDS.held : DECISION_WORDS.gone}</small>` : null}</span></td><td>${linesOf(e.answer)}</td><td>${e.by}, ${timeHtml(e.at, view.now)}</td><td>${act ? html`<div class="tk__acts">${ui.actForm({ action: "decision-undo", hidden: [["project", row.project], ["decision", e.id], ["at", String(e.at)]], label: "Undo", kind: ["sm", "ghost"] })}</div>` : null}</td></tr>`);
  return html`<h3 class="wf-h3">${DECISION_WORDS.decided}</h3><div class="wt-wrap" role="region" aria-label="${DECISION_WORDS.decided}" tabindex="0" data-slot-above><table class="wt"><thead><tr><th scope="col" aria-label="What it is"></th><th scope="col">Decision</th><th scope="col">Answer</th><th scope="col">Who and when</th><th scope="col" aria-label="What you can do"></th></tr></thead><tbody>${rows}</tbody></table></div>${line(DECISION_WORDS.decidedNote)}${list.some((e) => e.reaches === null) ? line(DECISION_WORDS.reachUnread) : null}`;
}

/** `p-wrm-decisions`: one project's, on its Roadmap, with what was decided; not drawn where its roadmap has asked none. */
export function roadmapDecisions(view) {
  const got = goalDecisionsOf(view);
  if (got === null) return null;
  if (got.unread) return cardHtml({ title: DECISION_WORDS.title, body: line(DECISION_WORDS.unread) });
  const row = got.rows.find((r) => r.project === view?.query?.id) ?? null;
  if (row === null) return null;
  if (row.unread === true) return cardHtml({ title: DECISION_WORDS.title, body: line(DECISION_WORDS.later) });
  if (!Array.isArray(row.open)) return cardHtml({ title: DECISION_WORDS.title, sub: `${count(row.open)} open`, body: line(`${row.project}'s goal waits for ${plural(row.open, "decision")}. ${operatorOf(view) ? "What they ask could not be read just now." : DECISION_WORDS.viewer}`) });
  if (row.open.length === 0 && row.decided.length === 0) return null;
  return cardHtml({ title: DECISION_WORDS.title, sub: `${count(row.open.length)} open${row.open.length > 1 ? `, ${DECISION_WORDS.sub}` : ""}`, body: html`${row.open.length === 0 ? line(DECISION_WORDS.none) : pairHtml(row, view, "roadmap")}${decidedHtml(row, view)}` });
}
