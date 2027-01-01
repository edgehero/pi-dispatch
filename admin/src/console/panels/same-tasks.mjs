/**
 * Looks like one you have (issue #1698, `p-wntc-same` of the WorkNewTaskCalm card): under the words of a new task, the tasks of its project that look the
 * same, what became of each, and what a person can do in place of making another.
 *
 * THE SERVER DRAWS IT, from what `same-task-view.mjs` found, as the answer of `/api/same-tasks`; the browser script asks after each pause in the typing and
 * puts it in its place (`sameHold`). WITH NOTHING FOUND IT IS NOT THERE, and it never says that it looked. It never takes the focus, and the field a person
 * is in stays where it is.
 *
 * IT CAME BACK (`p-wntc-back`), on one that was fixed or applied, opens in the same place: what was tried, and what goes along with the new task. Use this puts it on
 * the form, where a line says so with a way back (`backAnswer`). The titles stand here for the person, and never go in the task's text (`came-back.mjs`).
 *
 * ON A GOAL (`p-wgn-same` of the WorkGoalTasksCalm card) it is one part for all its tasks: each task is looked at by itself, so the server answers with its lines
 * (`goalSameAnswer`) and the browser script puts the closest of each in the part (`goalSameHold`), with the number a task has now. There a task can also be used:
 * it takes the place of the one it looks like, which then opens no issue.
 *
 * WHO SEES IT. An operator alone: the titles come from the forge, and one that a stranger wrote is drawn as text and leads to where it stands.
 */
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { CAUSE_FIRST } from "@edgehero/pi-dispatch/came-back";
import { SAME_REPOS_MAX } from "@edgehero/pi-dispatch/same-task-asks";
import { forgeLinkOf } from "../../read-model.mjs";
import { cameBackSaid } from "../../same-task-view.mjs";
import { todoField } from "../../todo-task-view.mjs";
import { shortRef } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { dayText } from "../when.mjs";
import { hrefTo } from "./overview.mjs";

/** The part's own words, the card's, exported for the ledger and the tests. */
export const SAME_TASK_WORDS = Object.freeze({
  title: "Looks like one you have",
  not: "Not the same",
  add: "Add this to it",
  open: "Open it",
  back: "It came back",
  use: "Use this",
  without: "Make it without",
  tried: "What was tried",
  now: "What pi gets now",
  again: "You see it again",
  proof: "One more line under Done when",
  recent: "so only the tasks of the last 35 days were looked through",
  notAll: "Not every task was looked through",
});
/** What the part of a goal says, by how many of its tasks something looks like. */
export const GOAL_SAME_WORDS = Object.freeze({
  alone: "It looks like a task you have",
  one: "One of them looks like a task you have",
  some: "Some of them look like tasks you have",
  chosen: "What you chose",
  used: "Used, it takes the place of a task: your text goes to it as a comment.",
  makeNew: "Make it new",
});

const DAY = 86_400_000;
/** How long ago, as a sentence says it: "today", "18 days ago", "3 months ago". */
export function agoText(at, now) {
  const days = Math.floor((now - at) / DAY);
  if (days < 1) return "today";
  if (days < 60) return days === 1 ? "yesterday" : `${days} days ago`;
  return days < 730 ? `${Math.floor(days / 30)} months ago` : `${Math.floor(days / 365)} years ago`;
}
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const mark = (kind, tone, glyph, word) => html`<i class="${`gl-m gl-m--${kind} tone-${tone}`}" role="img" aria-label="${word}" title="${word}">${ui.icon(glyph, { size: "sm" })}</i>`;
const MARKS = { open: ["no", "idle", "issue", "Open"], fixed: ["reached", "ok", "done", "Fixed"], applied: ["reached", "ok", "done", "Applied"], "not-planned": ["no", "idle", "cancel", "Not planned"], closed: ["no", "idle", "cancel", "Closed"] };
/** An open one by where it stands, as its own page marks it. */
const LANE_MARKS = { work: ["work", "running", "running", "Being worked on"], line: ["line", "idle", "hourglass", "In line"], you: ["you", "parked", "comment", "Waits for you"] };
const LANE_WORDS = { work: "and pi works on it", line: "and it is in line", you: "and it waits for you" };

/** The issue on its forge, or null where this console does not know the forge. */
function forgeHref(ref, env) {
  const at = ref.lastIndexOf("#");
  const m = memberRepo(ref.slice(0, at));
  return m === null ? null : forgeLinkOf({ kind: m.kind, target: `${m.repo}${ref.slice(at)}` }, env);
}

/** What became of it: "fixed 18 days ago in pull request #503". Null where nobody knows. */
function became(t, now) {
  const when = Number.isSafeInteger(t.at) ? ` ${agoText(t.at, now)}` : "";
  if (t.state === "open") return `open${LANE_WORDS[t.lane] === undefined ? "" : `, ${LANE_WORDS[t.lane]}`}`;
  if (t.state === "fixed") return `fixed${when}${t.pr === undefined ? "" : ` in pull request #${t.pr}`}`;
  if (t.state === "applied") return `applied${when}`;
  if (t.state === "not-planned") return `closed as not planned${t.by === undefined ? "" : ` by ${t.by}`}${when}${t.why === undefined ? "" : `: “${t.why.replace(/[.\s]+$/, "")}”`}`;
  return t.state === "closed" ? `closed${t.by === undefined ? "" : ` by ${t.by}`}${when}` : null;
}
/** "Task 3", its number put in by the browser script: a task that moves keeps what was found. */
const ofTask = html`Task <span data-goal-no></span>`;
/** Why it is there: its title says the same, or the file both name, or the words both have. */
const both = ({ files, words, title = false }, goal = false) => (goal ? html`${ofTask} ${title ? "has the same title" : files.length > 0 ? `names ${listed(files.slice(0, 2))} too` : `says ${listed(words.slice(0, 3))} too`}.` : title ? "It has the same title." : files.length > 0 ? `Both name ${listed(files.slice(0, 2))}.` : `Both say ${listed(words.slice(0, 4))}.`);

function row(t, { env, now, view, member = null }) {
  const local = t.ref.startsWith("local:");
  const href = forgeHref(t.ref, env);
  const here = t.known === true || local ? hrefTo(view, "task", { item: t.item }) : null;
  const title = here !== null ? html`<a class="link" href="${here}"><b>${t.title}</b></a>` : href !== null ? ui.outLink({ href, label: html`<b>${t.title}</b>` }) : html`<b>${t.title}</b>`;
  const add = member === null && t.state === "open" && !local;
  const use = member !== null && t.state === "open" && t.ref.slice(0, t.ref.lastIndexOf("#")).toLowerCase() === member.toLowerCase() ? html`<button type="button" class="btn btn--sm" data-goal-use="${t.ref}">${ui.icon("comment", { size: "sm" })}Use ${shortRef(t.ref)}</button>` : null;
  const open = here !== null ? ui.btn({ kind: ["sm"], label: SAME_TASK_WORDS.open, href: here }) : href !== null ? ui.outLink({ href, label: SAME_TASK_WORDS.open, btn: "sm" }) : null;
  const stands = became(t, now);
  const back = t.state === "fixed" || t.state === "applied" ? html`<button type="button" class="btn btn--sm" ${member === null ? "data-nt-back" : "data-goal-back"}="${JSON.stringify({ ref: t.ref, title: t.title, ...(Number.isSafeInteger(t.at) && { at: t.at }), ...(t.pr !== undefined && { pr: t.pr }), ...(t.change !== undefined && { change: t.change }) })}">${ui.icon("rerun", { size: "sm" })}${SAME_TASK_WORDS.back}</button>` : null;
  return html`<li>${mark(...((t.state === "open" ? LANE_MARKS[t.lane] : null) ?? MARKS[t.state] ?? ["no", "idle", "issue", "A task"]))}<span>${title}<small>${shortRef(t.ref)}${stands === null ? null : `, ${stands}`}. ${both(t.both, member !== null)}</small></span>${use ?? (add ? html`<button class="btn btn--sm" type="submit" form="wn-add" name="ref" value="${t.ref}">${ui.icon("comment", { size: "sm" })}${SAME_TASK_WORDS.add}</button>` : back ?? open)}</li>`;
}

const FORGES = { github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo" };
/** What was not looked through, one sentence or none. A forge that was asked enough this minute is only slow, so of that nothing is said. */
function unreadSaid({ rows, unread, azure, left = 0 }) {
  const named = (low) => [...new Set(unread.filter((u) => u.why !== "rate" && (u.why === "low") === low).map((u) => FORGES[memberRepo(u.member)?.kind]).filter((name) => name !== undefined))];
  const away = named(false), low = named(true);
  if (away.length > 0) return `${listed(away)} could not be asked, ${SAME_TASK_WORDS.recent}.`;
  if (low.length > 0) return `${listed(low)} takes few more questions this hour and was not asked, ${SAME_TASK_WORDS.recent}.`;
  if (left > 0 && rows.length > 0) return `${left === 1 ? "1 repository of this project was" : `${left} repositories of this project were`} not asked, since ${SAME_REPOS_MAX} are at once: there ${SAME_TASK_WORDS.recent.replace(/^so /, "")}.`;
  return azure && rows.length > 0 ? `Azure DevOps is not asked yet, ${SAME_TASK_WORDS.recent}.` : null;
}

/** A part as one line that opens. `attrs` of its line. */
const line = (title, sub, body, attrs = null) => html`<details class="wf-fold"><summary${attrs}>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub}</summary><div class="wf-fold__b">${body}</div></details>`;
/**
 * The answer of `/api/same-tasks`: `{ html, refs, open }`, `html` empty where the part is not there. `refs` what it shows, which Not the same takes away, and
 * `open` those of them that are open, which Create task's preview names. `short` where the page says much already (`sameHold`): then it is one line that opens.
 */
export function sameTasksAnswer(got, { env = {}, now, pages = undefined, short = false }) {
  const view = pages === undefined ? {} : { pages };
  if (got === null) return { html: "", refs: [], open: [] };
  const { rows } = got;
  const said = unreadSaid(got);
  const note = said === null ? null : html`<p class="wf-sys__l">${said}</p>`;
  if (rows.length === 0 && note === null) return { html: "", refs: [], open: [] };
  const not = html`<button type="button" class="btn btn--sm btn--ghost" data-nt-not>${SAME_TASK_WORDS.not}</button>`;
  const list = html`<ul class="sm-l">${rows.map((t) => row(t, { env, now, view }))}</ul>${note}`;
  const drawn = rows.length === 0
    ? html`<div>${short ? line(SAME_TASK_WORDS.notAll, null, note) : note}</div>`
    : html`<section class="wf-card" id="p-wntc-same" aria-label="${SAME_TASK_WORDS.title}">${short
      ? line(SAME_TASK_WORDS.title, html`<span>${rows.length === 1 ? "1 task" : `${rows.length} tasks`}</span>`, html`${list}<div class="tk__acts">${not}</div>`)
      : html`<div class="wf-card__h"><h2>${SAME_TASK_WORDS.title}</h2><span class="wf-card__end">${not}</span></div>${list}`}</section>`;
  return { html: String(drawn), refs: rows.map((t) => t.ref), open: rows.filter((t) => t.state === "open").map((t) => t.ref) };
}

/**
 * The answer for one task of a goal: `{ rows, note }`, each row `{ ref, html, score, open }`, the closest first, for the browser script to put in the part with
 * those of the other tasks. `member` is the task's own repository: an open one of another cannot take its place, and is only led to.
 */
export function goalSameAnswer(got, { env = {}, now, member, pages = undefined }) {
  if (got === null) return { rows: [], note: null };
  const view = pages === undefined ? {} : { pages };
  return { rows: got.rows.map((t) => ({ ref: t.ref, html: String(row(t, { env, now, view, member })), score: t.both.score, open: t.state === "open" })), note: unreadSaid(got) };
}
/** The line of a task that something was chosen for, its title put in by the browser script as it stands on the form. */
const chosen = (word, said, off, words) => ({ rows: [{ html: String(html`<li>${mark(...word)}<span><b data-goal-called></b><small>${said}</small></span><button type="button" class="btn btn--sm" ${off}>${words}</button></li>`) }], note: null });
/** The answer for one that `ref`, an issue of its repository, takes the place of. */
export const goalUseAnswer = (ref) => chosen(["line", "idle", "comment", "Goes to one you have"], html`${ofTask} goes to ${shortRef(ref)} as a comment, and no issue opens for it.`, "data-goal-new", GOAL_SAME_WORDS.makeNew);
/** The answer for one that came back, once what was `tried` goes along with it. */
export const goalBackAnswer = (tried, { now }) => chosen(["reached", "ok", "done", "It goes along"], html`${ofTask} ${cameBackSaid(tried, now).replace(/^C/, "c")}. What was tried goes along${tried.length < CAUSE_FIRST ? "" : ", and pi looks for the cause first"}.`, "data-goal-new", SAME_TASK_WORDS.without);

/** Where it stands on the form of a goal, out of sight until something looks the same or was chosen. */
export const goalSameHold = () => html`<section class="wf-card" id="p-wgn-same" data-goal-same aria-labelledby="wgn-same-h" hidden><div class="wf-card__h" data-goal-same-head><h2 id="wgn-same-h" tabindex="-1" data-goal-same-title></h2><span class="wf-card__end"><button type="button" class="btn btn--sm btn--ghost" data-goal-not>${SAME_TASK_WORDS.not}</button></span></div><ul class="sm-l" data-goal-same-rows></ul><p class="wf-sys__l" data-goal-same-note></p></section><input type="hidden" name="same" data-type="goal-same">`;

/** What of the old ones goes along: "Both old tasks go along". */
const alongSaid = (tried) => `${tried.length === 1 ? "The old task goes" : tried.length === 2 ? "Both old tasks go" : `All ${tried.length} old tasks go`} along${tried.length < CAUSE_FIRST ? ", and pi reads what was changed first" : ", and pi looks for the cause first"}`;
/** What was done about one, in one sentence. */
function doneAbout({ ref, pr, change }) {
  if (ref.startsWith("local:")) return "Applied to the folder.";
  if (pr === undefined) return "Closed by a change.";
  const said = `Fixed in ${/^(gitlab|azure):/.test(ref) ? "!" : "#"}${pr}`;
  return change === undefined ? `${said}.` : `${said}: ${change}${/[.!?]$/.test(change) ? "" : "."}`;
}
/**
 * The answer of `/api/same-tasks` for one that came back: `{ html, refs, open, back }`. `tried` is what was tried, oldest first; `used` once the person chose to take
 * it along, and then the part says that and has the way back: as one line that opens where the page says much already (`short`, `sameHold`). What was tried stands whole
 * there too, since the person opened it.
 */
export function backAnswer(tried, { used = false, now, short = false }) {
  const without = (cls) => html`<button type="button" class="btn ${cls}" data-nt-back-off>${SAME_TASK_WORDS.without}</button>`;
  const prs = tried.filter((t) => t.pr !== undefined).length;
  const last = tried.at(-1);
  const goes = used ? html`<ul class="sm-l"><li>${mark(...MARKS.fixed.slice(0, 3), "It goes along")}<span><b>${last.title}</b><small>${cameBackSaid(tried, now)}. ${alongSaid(tried)}.</small></span>${without("btn--sm")}</li></ul><p class="wf-sys__l">Done when got one line more: a test fails without the fix.</p>` : null;
  const drawn = used
    ? html`<section class="wf-card" id="p-wntc-same" aria-label="${SAME_TASK_WORDS.back}">${short ? line(SAME_TASK_WORDS.back, html`<span>goes along</span>`, goes, html` data-nt-head`) : html`<div class="wf-card__h"><h2 tabindex="-1">${SAME_TASK_WORDS.back}</h2></div>${goes}`}</section>`
    : html`<section class="wf-card" id="p-wntc-back" aria-label="${SAME_TASK_WORDS.back}"><div class="wf-card__h"><h2 tabindex="-1">${SAME_TASK_WORDS.back}</h2></div><div class="ew-k ew-k--2"><div><h3 class="wf-h3">${SAME_TASK_WORDS.tried}</h3>${ui.story([
      ...tried.map((t, i) => ({ at: html`<time>${t.at === null ? "" : dayText(t.at, now)}</time>`, kind: i === 0 ? "issue" : "rerun", title: `${shortRef(t.ref)}: ${t.title}`, text: doneAbout(t) })),
      { at: html`<time>Today</time>`, kind: "you", title: SAME_TASK_WORDS.again },
    ])}</div><div><h3 class="wf-h3">${SAME_TASK_WORDS.now}</h3>${ui.lineList([
      { mark: "flag", title: cameBackSaid(tried, now), small: tried.length < CAUSE_FIRST ? "so pi reads first what was changed then" : "so pi looks for the cause first" },
      { mark: prs > 0 ? "git" : "issue", title: `${tried.length === 1 ? "The old task" : tried.length === 2 ? "Both old tasks" : `All ${tried.length} old tasks`}${prs === 0 ? "" : tried.length === 1 ? " and its pull request" : ` and ${prs === 1 ? "a pull request" : "their pull requests"}`}`, small: "as links in the new one" },
      { mark: "done", title: SAME_TASK_WORDS.proof, small: "a test fails without the fix" },
    ], { say: true })}<div class="tk__acts"><button type="button" class="btn btn--sm btn--primary" data-nt-back-use>${SAME_TASK_WORDS.use}</button>${without("btn--sm btn--ghost")}</div></div></div></section>`;
  return { html: String(drawn), refs: [], open: [], back: true };
}

/**
 * Where it stands on the form, empty until something looks the same, and what the form sends of it: the open ones it shows, and the one that came back. `short` on
 * a page that says much already (a task on a folder, where a draft stands, what to know of one): there the part is one line, which a person opens, so the page
 * stays one to take in.
 */
export const sameHold = ({ short = false } = {}) => html`<div id="wn-same" data-nt-same${short ? html` data-nt-short` : null} hidden></div><input type="hidden" name="same" data-type="nt-same"><input type="hidden" name="back" data-type="nt-back">`;
/**
 * The form Add this to it sends, apart from the task's own since it makes no task: which one is its button's (`ref`), and the words and pictures are those
 * of the form as they stand there, which the browser script takes along (`nt-field`, `nt-pics`).
 */
export const sameAddForm = (nt) => html`<form id="wn-add" data-action="task-add" data-slot-to="wn-same" hidden><input type="hidden" name="project" value="${nt.project.id}">${["title", "body", "doneWhen"].map((name) => html`<input type="hidden" name="${name}" data-type="nt-field">`)}<input type="hidden" name="pictures" data-type="nt-pics">${typeof nt.todo?.id === "string" ? html`<input type="hidden" name="todo" value="${todoField(nt.todo)}">` : null}</form>`;
