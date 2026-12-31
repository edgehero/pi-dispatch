/**
 * Looks like one you have (issue #1698, `p-wntc-same` of the WorkNewTaskCalm card): under the words of a new task, the tasks of its project that look the
 * same, what became of each, and what a person can do in place of making another.
 *
 * THE SERVER DRAWS IT, from what `same-task-view.mjs` found, as the answer of `/api/same-tasks`; the browser script asks after each pause in the typing and
 * puts it in its place (`sameHold`). WITH NOTHING FOUND IT IS NOT THERE, and it never says that it looked. It never takes the focus, and the field a person
 * is in stays where it is.
 *
 * WHO SEES IT. An operator alone: the titles come from the forge, and one that a stranger wrote is drawn as text and leads to where it stands.
 */
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { SAME_REPOS_MAX } from "@edgehero/pi-dispatch/same-task-asks";
import { forgeLinkOf } from "../../read-model.mjs";
import { shortRef } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefTo } from "./overview.mjs";

/** The part's own words, the card's, exported for the ledger and the tests. */
export const SAME_TASK_WORDS = Object.freeze({
  title: "Looks like one you have",
  not: "Not the same",
  add: "Add this to it",
  open: "Open it",
  recent: "so only the tasks of the last 35 days were looked through",
  notAll: "Not every task was looked through",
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
/** Why it is there: its title says the same, or the file both name, or the words both have. */
const both = ({ files, words, title = false }) => (title ? "It has the same title." : files.length > 0 ? `Both name ${listed(files.slice(0, 2))}.` : `Both say ${listed(words.slice(0, 4))}.`);

function row(t, { env, now, view }) {
  const local = t.ref.startsWith("local:");
  const href = forgeHref(t.ref, env);
  const here = t.known === true || local ? hrefTo(view, "task", { item: t.item }) : null;
  const title = here !== null ? html`<a class="link" href="${here}"><b>${t.title}</b></a>` : href !== null ? ui.outLink({ href, label: html`<b>${t.title}</b>` }) : html`<b>${t.title}</b>`;
  const add = t.state === "open" && !local;
  const open = here !== null ? ui.btn({ kind: ["sm"], label: SAME_TASK_WORDS.open, href: here }) : href !== null ? ui.outLink({ href, label: SAME_TASK_WORDS.open, btn: "sm" }) : null;
  const stands = became(t, now);
  return html`<li>${mark(...((t.state === "open" ? LANE_MARKS[t.lane] : null) ?? MARKS[t.state] ?? ["no", "idle", "issue", "A task"]))}<span>${title}<small>${shortRef(t.ref)}${stands === null ? null : `, ${stands}`}. ${both(t.both)}</small></span>${add ? html`<button class="btn btn--sm" type="submit" form="wn-add" name="ref" value="${t.ref}">${ui.icon("comment", { size: "sm" })}${SAME_TASK_WORDS.add}</button>` : open}</li>`;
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
  const line = (title, sub, body) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub}</summary><div class="wf-fold__b">${body}</div></details>`;
  const drawn = rows.length === 0
    ? html`<div>${short ? line(SAME_TASK_WORDS.notAll, null, note) : note}</div>`
    : html`<section class="wf-card" id="p-wntc-same" aria-label="${SAME_TASK_WORDS.title}">${short
      ? line(SAME_TASK_WORDS.title, html`<span>${rows.length === 1 ? "1 task" : `${rows.length} tasks`}</span>`, html`${list}<div class="tk__acts">${not}</div>`)
      : html`<div class="wf-card__h"><h2>${SAME_TASK_WORDS.title}</h2><span class="wf-card__end">${not}</span></div>${list}`}</section>`;
  return { html: String(drawn), refs: rows.map((t) => t.ref), open: rows.filter((t) => t.state === "open").map((t) => t.ref) };
}

/**
 * Where it stands on the form, empty until something looks the same, and what the form sends of it: the open ones it shows. `short` on a page that says much
 * already (a task on a folder, where a draft stands, what to know of one): there the part is one line, which a person opens, so the page stays one to take in.
 */
export const sameHold = ({ short = false } = {}) => html`<div id="wn-same" data-nt-same${short ? html` data-nt-short` : null} hidden></div><input type="hidden" name="same" data-type="nt-same">`;
/**
 * The form Add this to it sends, apart from the task's own since it makes no task: which one is its button's (`ref`), and the words and pictures are those
 * of the form as they stand there, which the browser script takes along (`nt-field`, `nt-pics`).
 */
export const sameAddForm = (nt) => html`<form id="wn-add" data-action="task-add" data-slot-to="wn-same" hidden><input type="hidden" name="project" value="${nt.project.id}">${["title", "body", "doneWhen"].map((name) => html`<input type="hidden" name="${name}" data-type="nt-field">`)}<input type="hidden" name="pictures" data-type="nt-pics"></form>`;
