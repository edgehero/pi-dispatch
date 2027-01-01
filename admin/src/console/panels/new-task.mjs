/**
 * New task (issue #1707, the WorkNewTaskCalm card): the page where a person says in their own words what pi should do, picks its project and
 * creates the task; then, at the same address with its ask, what became of it. And the lines Home and a first run start one from.
 *
 *   p-wntc-words   what pi should do, its project and pi's draft of it;   p-wntc-draft  the task's fields, pi's or the person's own;
 *   p-wntc-next    what happens, and what is set for this one task;       p-wntc-foot   its buttons;
 *   p-wntc-drafts  where the draft stands (live);                         p-wntc-steps  the steps of what happens (live).
 *
 * THE FORM IS DRAWN ONCE AND NEVER SWAPPED. It is no panel of the live stream: nothing a machine does replaces a field under the person
 * typing in it. What moves is `p-wntc-steps`, which holds no field, and `p-wntc-drafts`. A line of what is set opens under itself, and what
 * is typed there is sent whether the line is open or not.
 *
 * WHICH PROJECT, REPOSITORY AND AUTOMATION is the address's (`?project=`, `?repository=`, `?automation=`), so each choice is
 * drawn by the server from the files as they are, with no copy of them in the page. The browser script takes the person's
 * words along when one changes, in this tab's own storage, never in an address.
 *
 * PI'S DRAFT OF THE TASK is asked for under the person's words (task-draft.mjs); the form is filled with it when the page is drawn anew, at
 * the draft's own address (`?draft=`). A PROJECT WITH NO FORGE has the same page on one of its folders (`folder-task.mjs`). A GOAL, AS
 * SEVERAL TASKS, is the page's second tab (`?goal=1`): its form is goal.mjs's, and on a plan's address (`&plan=`) the live panel draws what
 * became of each and the plan's record.
 */
import { titleMaxOf } from "@edgehero/pi-dispatch/roadmap-asks";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { forgeLinkOf } from "../../read-model.mjs";
import { FORGE_WORDS, automationName, goalsForNew } from "../../new-task-view.mjs";
import { poolBoundLine } from "../../pool-cost-words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NO_LIMIT_WORDS, isNoLimit, turnLimitText } from "../../no-limit-words.mjs";
import { RELOAD_TEXT, beatFresh, canAct, changesOffered, moneyHtml, unreadText } from "./common.mjs";
import { hrefTo, projectSlot, slotsOf } from "./overview.mjs";
import { folderBefore, folderForm } from "./folder-task.mjs";
import { TASK_DRAFT_WORDS, draftAsk, draftFields, draftHelp, draftHint, draftNotes, draftOffer, draftPlaced, draftShown, draftTells, tile } from "./task-draft.mjs";
import { PICTURES_HELP, picturesPart } from "./task-pictures.mjs";
import { sameAddForm, sameHold } from "./same-tasks.mjs";
import { todoField } from "../../todo-task-view.mjs";
import { shortRef } from "../../words.mjs";
import { mixBar, mixOfRefs } from "../pool-mix.mjs";
import { poolTitleOf } from "../../pool-names.mjs";
import { goalAfter, goalForm } from "./goal.mjs";

/** The page's own words, the card's, exported for the tests. */
export const NEW_TASK_WORDS = Object.freeze({
  title: "New task",
  one: "One task",
  goal: "A goal, as several tasks",
  noGoalYet: "none yet", noGoal: "it needs none",
  ask: "What should pi do?",
  words: "In your words",
  wordsFor: "What should be different?",
  task: "The task",
  taskSub: "a title is enough",
  titleFor: "One line that says what is then different",
  doneWhen: "Done when",
  doneWhenFor: "One line for each thing that is then true.",
  ownNote: "With a value of its own a task gets no follow-ups, and its merge is yours. The automation keeps its own.",
  modelNote: "A model needs a known price.",
  imageNote: "An image needs its pinned name.",
  next: "What happens",
  now: "What becomes of it",
  start: "Let pi start right away",
  unstartedHint: "With Let pi start right away taken off, or with Only open the issue, the issue is opened with no label and nothing starts.",
  create: "Create task",
  only: "Only open the issue",
  readOnlyTitle: "No task is added here",
  readOnlyText: "An operator adds one on a console that takes changes.",
  noForgeTitle: "Nowhere to work yet",
  noForgeText: "This project has no repository and no folder. Add one to it first.",
  pickFolderTitle: "That folder is not in this project",
  noProjectTitle: "No project yet",
  noProjectText: "A task belongs to a project, and this deployment has none. Add one with its repositories first.",
  projectsUnread: "The projects file could not be read, so where a task may go is not known. Reload to try again.",
  goalsUnread: "The goals could not be read, so none can be picked. The task can be made without one.",
  triggersUnread: "The triggers file could not be read, so which automation would take this task is not known. You can open the issue alone.",
  azureTitle: "Azure DevOps, not tested yet",
  azureText: "If it answers otherwise than its documents say, nothing starts and this page says what it answered (#1253). A label the project does not have yet needs the Create tag definition permission.",
  pickProjectTitle: "That project is not here",
  pickRepositoryTitle: "That repository is not in this project",
  pickText: "The address names one this deployment does not have now. Pick another: your words are kept.",
  noneTitle: "No automation takes it",
  triggersUnreadTitle: "Not known which automation takes it",
  // Issue #1860: a form that is filled from a To do.
  fromTodo: "the To do stays open, and names this task once it is there.",
  todoGone: "That To do does not ask this any more, so no To do names this task.",
  todoUnread: "That To do could not be read, so no To do names this task. Reload to try again.",
  asideTitle: "What you were writing is kept", asideText: "It comes back once this task is made, or when you press Cancel.", asideBack: "Go back to it",
  composer: "What should pi do next?",
  composerFor: "Describe a task in a sentence",
  composerGo: "Write the task",
});

/** Why New task leaves out an automation that starts on a label here, as the rest of a sentence after its name. */
const NOT_OFFERED = Object.freeze({
  off: "is switched off",
  command: "runs a command of pi's, which takes no task's words",
  replicas: "starts several runs at once",
  dated: "starts on a date",
  shadowed: "never gets its label: one above it in the file takes it first",
});

export const code = (text) => html`<code class="wf-mono">${text}</code>`;
const listed = (words) => (words.length < 2 ? html`${words}` : html`${words.slice(0, -1).map((w, i) => html`${i === 0 ? null : ", "}${w}`)} and ${words.at(-1)}`);

/** This page's address with the choices of `over` put over the ones it was asked with. */
function newTaskHref(view, over = {}) {
  const q = view?.query ?? {};
  const kept = { project: q.project ?? null, repository: q.repository ?? null, folder: over.repository === undefined && Number.isSafeInteger(q.folder) ? q.folder + 1 : null, automation: q.automation ?? null, draft: q.draft ?? null, todo: q.todo ?? null, ...over };
  return hrefTo(view, "task-new", { ...kept, automation: Number.isSafeInteger(kept.automation) ? kept.automation + 1 : null }) ?? "/tasks/new";
}
/** The To do the form is filled from (issue #1860), or null. Its words are its own project's: where the person picked another they stay in the tab and are not drawn from here. */
export const todoOn = (nt) => (typeof nt?.todo?.id === "string" ? nt.todo : null);
/** What a form says of it to the browser script, and what it sends. */
export const todoMark = (nt) => (todoOn(nt) !== null ? html` data-nt-todo="${nt.todo.id}" data-nt-todo-at="${String(nt.todo.generation)}" data-nt-todo-from="${String(nt.todo.since ?? nt.todo.generation)}"` : nt?.todo?.unread === true ? html` data-nt-todo-unread` : null);
export const todoInput = (nt) => (todoOn(nt) === null ? null : html`<input type="hidden" name="todo" value="${todoField(nt.todo)}">`);
/** Under the words: which To do they are from and what becomes of it, and what the person was writing before, which the browser script shows. */
function todoNote(nt, view) {
  const t = nt.todo ?? null;
  const said = (text) => html`<p class="wf-sys__l">${text}</p>`;
  const aside = html`<div data-nt-aside hidden>${ui.lineList([{ mark: "edit", title: NEW_TASK_WORDS.asideTitle, small: NEW_TASK_WORDS.asideText, button: html`<button class="btn btn--sm" type="button" data-nt-aside-back>${NEW_TASK_WORDS.asideBack}</button>` }], { say: true })}</div>`;
  if (t === null) return aside;
  if (todoOn(nt) === null) return html`${said(t.gone === true ? NEW_TASK_WORDS.todoGone : NEW_TASK_WORDS.todoUnread)}${aside}`;
  const at = t.item === null ? null : hrefTo(view, "task", { item: t.item });
  return html`${said(html`From ${at === null ? "a To do" : html`<a class="link" href="${at}">${shortRef(t.item)}</a>`}: ${NEW_TASK_WORDS.fromTodo}`)}${aside}`;
}
export const closeHref = (view) => hrefTo(view, "tasks") ?? "/tasks";

/** An issue's page on its forge, and the repository's list of them, or null where this deployment does not know the forge. */
function issueHref(view, member, n = null) {
  const m = memberRepo(member);
  const href = m === null ? null : forgeLinkOf({ kind: m.kind, target: `${m.repo}#${n ?? 1}` }, view.data?.env ?? {});
  return href === null || n !== null ? href : href.replace(/(?:\/edit)?\/1$/, "");
}
/** An issue's short name: its repository's own name and its number, "web#530". */
const shortIssue = (ref) => /([^/:#]+#[0-9]+)$/.exec(String(ref ?? ""))?.[1] ?? String(ref ?? "");
const numberOf = (ref) => Number(/#([1-9][0-9]*)$/.exec(String(ref ?? ""))?.[1]);

export const ptag = (view, id) => {
  const slot = projectSlot(id, view.data?.snapshot ?? null);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${id}</span>`;
};
export const props = (rows) => html`<dl class="wf-props">${rows.map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`)}</dl>`;

// ---- the form --------------------------------------------------------------------------------------------------------------

/** An automation as a list offers it: its name and the labels that start it. */
const automationText = (a) => `${automationName(a)}, ${a.labels.length === 1 ? "label" : "labels"} ${a.labels.length < 2 ? a.labels : `${a.labels.slice(0, -1).join(", ")} and ${a.labels.at(-1)}`}`;

/** What one run of it may spend, what it holds meanwhile, and what today's limit leaves, from the newest read of them. */
export function limitOf(automation, view) {
  const rows = Array.isArray(view.data?.snapshot?.dollars?.rows) ? view.data.snapshot.dollars.rows : [];
  const row = rows.find((r) => r?.ledger === "deployment" && r.window === "day") ?? null;
  const left = row !== null && Number.isSafeInteger(row.capMicros) && Number.isSafeInteger(row.counterMicros) ? Math.max(0, row.capMicros - row.counterMicros) : null;
  const of = (v) => (automation !== null && Number.isSafeInteger(v) ? v : null);
  const pool = automation !== null && view.data?.newTask?.pool ? view.data.newTask.pool : null;
  // Issue #1456: where the automation has No limit, its own dollar cap (the reserve's word) or its turns, Limit says so with what is left.
  const lifted = automation === null ? null : { dollars: view.data?.newTask?.capLifted === true, turns: isNoLimit(automation.run?.maxTurns) };
  return { cap: of(view.data?.newTask?.limitMicros), holds: of(view.data?.newTask?.holdMicros), left, pool, lifted };
}
export function limitHtml({ cap, left, pool = null, lifted = null }) {
  const today = left === null ? null : html`; today has ${moneyHtml(left)} left`;
  if (lifted?.dollars || lifted?.turns) {
    const held = lifted.dollars ? (cap === null ? html`no cap for one run, since this deployment sets none (PI_MAX_COST_USD)` : html`this deployment's cap for one run, ${moneyHtml(cap)} (PI_MAX_COST_USD), which applies wherever it is set`) : cap === null ? "no cap for one run" : html`its own ${moneyHtml(cap)} a run`;
    return html`<span>${lifted.dollars ? "No limit of its own" : "No limit on turns"}${lifted.dollars && lifted.turns ? " and on turns" : null}, and what is left: ${held}; a plan's window; the idle limit; Stop${today}</span>`;
  }
  const run = pool !== null ? poolBoundLine(pool, cap) : cap === null ? "no limit of its own" : html`${moneyHtml(cap)} a run`;
  return html`<span>${run}${today}</span>`;
}

/**
 * Costs at most, as a line of what is set: the most one run may spend and what today's limit leaves. With No limit it says so, and opens on what
 * still stops a run; else it opens on what the run holds meanwhile.
 */
export function costsLine(limit, { when = null } = {}) {
  const { cap, holds, left, pool, lifted } = limit;
  const none = lifted?.dollars === true;
  const today = left === null ? null : html`, of ${moneyHtml(left)} left today`;
  const value = none ? html`No limit${today}` : cap === null ? html`no limit of its own${today}` : html`${moneyHtml(cap)}${today}`;
  const held = pool !== null ? `Its run is ${poolBoundLine(pool, cap)}.` : holds === null ? "Its run has no limit of its own." : html`Creating it is free. Its run holds up to ${moneyHtml(holds)}, and gives back what it did not use.`;
  return { name: "Costs at most", value, when, body: html`<p>${none || lifted?.turns ? html`${limitHtml(limit)}.` : held}</p>` };
}

/** A list in the form; `go` names what the script takes to the address, so it is no field of the body. */
const pick = ({ go, label, options, value, cls = "select", id = null }) => html`<select${cls === null ? null : html` class="${cls}"`}${id === null ? null : html` id="${id}"`} data-new-task-go="${go}" aria-label="${label}">${options.map((o) => html`<option value="${o.value}"${o.value === value ? html` selected` : null}>${o.label}</option>`)}</select>`;
/** A field of a line that opens. */
export const box = ({ name, label, placeholder = null, type = null, mono = false, says = null, value = null }) => html`<input class="${`input${mono ? " input--code" : ""}`}" name="${name}" aria-label="${label}" autocomplete="off" spellcheck="false"${type === "int" ? html` inputmode="numeric" data-type="int"` : type !== null ? html` data-type="${type}"` : null}${says === null ? null : html` data-says="${says}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${value === null ? null : html` value="${value}"`}>`;
/** A field of the task: its name above it. `cls` the wrap's. */
export const area = ({ label, name = null, value = "", rows, cls = "", wide = true, hint = null, attrs = null }) => html`<label class="${`field${wide ? " nt-w" : ""}`}"><span class="field__l">${label}</span><textarea class="${`textarea${cls}`}"${name === null ? null : html` name="${name}"`} rows="${String(rows)}" aria-label="${label}"${hint === null ? null : html` placeholder="${hint}"`}${attrs}>${ui.textareaText(value)}</textarea></label>`;
export const wcard = ({ id, title, help = null, sub = null, end = null, body }) => html`<section class="wf-card" id="${id}" aria-label="${title}"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</section>`;

/** Where a project's tasks are kept, as the project's pill and its list say it. */
export function keptIn(p) {
  const kinds = [...new Set(p.repositories.map((r) => r.kind))];
  const issue = kinds.length === 0 ? null : `${kinds.length === 1 && kinds[0] === "azure" ? "a work item" : "an issue"} on ${kinds.map((k) => FORGE_WORDS[k]).join(" or ")}`;
  return issue ?? (p.folders.length === 0 ? "nothing to work on yet" : "kept here, run on a copy of its folder");
}

/** The automations that start on a label here and are not offered, and why, in one line. */
function leftOut(nt, view) {
  const out = nt.automations.filter((a) => a.not !== null);
  if (out.length === 0) return null;
  return html`<p>Not from here: ${out.map((a, i) => html`${i === 0 ? null : "; "}<a class="link" href="${hrefTo(view, "trigger", { index: a.index })}">${automationName(a)}</a> ${NOT_OFFERED[a.not]}`)}.</p>`;
}

/** Done by: the automation that takes it, or that none is picked, with the others to pick from. */
function doneBy(nt, view) {
  const a = nt.automation;
  const offered = nt.automations.filter((x) => x.not === null);
  if (a === null && nt.unplaced !== true) return null;
  const list = a === null || offered.length > 1 ? pick({ go: "automation", label: "Automation", value: a === null ? "" : String(a.index), options: [...(a === null ? unpicked(null) : []), ...offered.map((x) => ({ value: String(x.index), label: automationText(x) }))] }) : null;
  const open = a === null ? null : html`<p>${a.labels.length === 1 ? "Label" : "Labels"} ${listed(a.labels.map(code))}. <a class="link" href="${hrefTo(view, "trigger", { index: a.index })}">Open this automation</a></p>`;
  return { name: "Done by", value: a === null ? "pick one" : automationName(a), strong: true, when: "start", id: "wntc-by", open: a === null, body: html`${nt.named === true ? html`<p>The automation you came from takes no task of ${nt.project.id}.</p>` : null}${list}${open}${draftPlaced(nt)}${leftOut(nt, view)}` };
}

/** Issue #1674: the goal it is for: the one that fits is chosen, and a person picks another. Null where there is none to pick. */
export function goalLine(view, { project, labels = [] }) {
  if (changesOffered(view) && view.data?.goals?.unreadable !== undefined) return { name: "For the goal", value: "not known now", body: html`<p>${NEW_TASK_WORDS.goalsUnread}</p>` };
  const its = changesOffered(view) && Array.isArray(view.data?.goals?.goals) ? goalsForNew(view.data.goals.goals, { project, labels }) : null;
  if (its === null || its.goals.length === 0) return null;
  const fit = its.goals.find((g) => g.id === its.fit) ?? null;
  const control = html`<select class="select" name="goal" aria-label="Goal">${fit === null ? html`<option value="" selected>${NEW_TASK_WORDS.noGoalYet}</option>` : null}${its.goals.map((g) => html`<option value="${g.id}"${g === fit ? html` selected` : null}>${g.name ?? "a goal"}</option>`)}<option value="none">${NEW_TASK_WORDS.noGoal}</option></select>`;
  return { name: "For the goal", value: fit === null ? NEW_TASK_WORDS.noGoalYet : fit.name ?? "a goal", strong: fit !== null, of: "goal", body: control };
}

/** The model of its runs: a pool by its name with who draws, or one model, which a task may have its own of. */
function modelLine(a) {
  const { run } = a;
  if (run.pool) {
    const mix = run.mix ?? null;
    const name = mix?.name ? poolTitleOf(mix.name) : "its pool";
    const drawn = mix?.candidates ? html`<span class="nt-m">${name}${mixBar(mixOfRefs(mix.candidates, mix.weights))}</span>` : name;
    return { name: "Model", value: drawn, when: "start", body: html`<p>${mix?.name ? html`It is drawn from the shared pool ${name}.` : "It is drawn from the automation's own pool."}${mix?.candidates ? html` ${listed(mix.candidates.map(code))}.` : null} One task has no pool of its own.</p>` };
  }
  const own = run.model === null ? "the deployment's" : run.provider === null ? run.model : `${run.provider}/${run.model}`;
  return { name: "Model", value: own, when: "start", of: "model", body: html`${box({ name: "model", label: "Model, as provider/model", placeholder: own })}<p>${NEW_TASK_WORDS.modelNote} ${NEW_TASK_WORDS.ownNote}</p>` };
}

/** What is set for this one task, a line each, and each opens to change it for this task alone. */
function setsHtml(nt, view) {
  const a = nt.automation;
  const goal = goalLine(view, { project: nt.project, labels: a?.labels ?? [] });
  if (a === null) return ui.setLines([doneBy(nt, view), goal], { attrs: html` data-nt-sets` });
  const { run } = a;
  const turns = run.maxTurns === null ? "the deployment's" : turnLimitText(run.maxTurns);
  const image = run.image ?? "the deployment's";
  return ui.setLines([doneBy(nt, view), goal, costsLine(limitOf(a, view), { when: "start" }), modelLine(a),
    // Issue #1456: No limit beside the number, a word and never 0, for this one task.
    { name: "Turns", value: turns, when: "start", of: "maxTurns", body: html`${box({ name: "maxTurns", label: "Turns at most", placeholder: turns, type: "turns", says: "Turns at most" })}<label class="field__check"><input type="checkbox" name="maxTurns" data-sends="none"> ${NO_LIMIT_WORDS.label}</label><p>${NO_LIMIT_WORDS.task} ${NEW_TASK_WORDS.ownNote}</p>` },
    { name: "Skill", value: a.flow, when: "start", of: "flow", body: html`${box({ name: "flow", label: "Skill", placeholder: a.flow })}<p>${NEW_TASK_WORDS.ownNote}</p>` },
    { name: "Image", value: image, when: "start", of: "image", body: html`${box({ name: "image", label: "Image", placeholder: image, mono: true })}<p>${NEW_TASK_WORDS.imageNote} ${NEW_TASK_WORDS.ownNote}</p>` },
  ], { attrs: html` data-nt-sets` });
}

/** The person's own words, the project they are for, and what pi may do with them. `kept` the words where a draft was made from them. */
export function wordsCard(nt, view) {
  const drafted = draftShown(nt) !== null;
  const first = !drafted && typeof view.query?.draft !== "string";
  const words = area({ label: NEW_TASK_WORDS.words, name: drafted ? null : "body", value: draftFields(nt).words, rows: first ? 4 : 3, hint: NEW_TASK_WORDS.wordsFor, cls: " wf-grow", attrs: html` data-nt-words` });
  const chips = first && todoOn(nt) === null ? html`<div class="gl-pick" role="group" aria-label="Start from" data-nt-starts hidden>${STARTS.map(([, label, text]) => html`<button type="button" class="chip" data-nt-start="${text}">${label}</button>`)}</div>` : null;
  return wcard({ id: "p-wntc-words", title: NEW_TASK_WORDS.ask, help: PICTURES_HELP, body: html`${first ? html`<div class="nt-w--big">${words}</div>` : words}${picturesPart("pictures", nt.drafted?.draft ?? null)}<div class="nt-r">${placePills(nt, view)}${draftOffer(nt, view)}</div>${chips}${draftHint(nt, view)}${todoNote(nt, view)}` });
}

/** The task's own fields: pi's, to change, or empty ones to write it by hand. `titleMax` the longest title its forge takes. */
export function taskCard(nt, titleMax) {
  const drafted = draftShown(nt) !== null;
  const fields = draftFields(nt);
  return wcard({
    id: "p-wntc-draft", title: drafted ? TASK_DRAFT_WORDS.heading : NEW_TASK_WORDS.task, sub: drafted ? TASK_DRAFT_WORDS.sub : NEW_TASK_WORDS.taskSub, help: drafted ? draftHelp(nt) : null,
    body: html`${area({ label: "Title", name: "title", value: fields.title, rows: 1, wide: false, cls: " nt-t wf-grow", hint: NEW_TASK_WORDS.titleFor, attrs: html` required maxlength="${String(titleMax)}" autocomplete="off"` })}${drafted ? area({ label: TASK_DRAFT_WORDS.text, name: "body", value: fields.body, rows: 4, cls: " wf-grow wf-grow--4" }) : null}${area({ label: NEW_TASK_WORDS.doneWhen, name: "doneWhen", value: fields.doneWhen, rows: 3, cls: " wf-grow", hint: NEW_TASK_WORDS.doneWhenFor })}${draftNotes(nt)}`,
  });
}

/** The bar at the page's foot: what is said or chosen before the buttons, then Cancel and them. */
export const footBar = (view, { lead = null, buttons = null }) => html`<div class="nt-foot" id="p-wntc-foot">${lead}<span><a class="btn btn--ghost" href="${closeHref(view)}" data-new-task-drop>Cancel</a>${buttons}</span></div>`;

/** Why nothing would start it, as its tile, or null: where an automation is picked, or one is still to be. */
function noneTile(nt, view) {
  if (nt.automation !== null || nt.unplaced === true) return null;
  const none = nt.automations.length === 0;
  return tile(nt.triggersUnread ? NEW_TASK_WORDS.triggersUnreadTitle : NEW_TASK_WORDS.noneTitle, nt.triggersUnread ? NEW_TASK_WORDS.triggersUnread : `None of ${nt.project.id} ${none ? "starts on a label" : "that starts on a label can be started from here"}. Open the issue alone, or add one.`, { fix: nt.triggersUnread === true, acts: nt.triggersUnread ? null : ui.btn({ kind: ["sm"], icon: "plus", label: "New automation", href: hrefTo(view, "trigger-add") ?? "/automation/triggers/new" }) });
}

/** `steps` is the live panel's section, what happens as the machines are now: it stands above the lines, which are drawn once. */
function formHtml(nt, view, steps) {
  if (nt.folder) return folderForm(nt, view, steps);
  const draft = draftShown(nt);
  const { automation: a, repository: r } = nt;
  const hidden = html`<input type="hidden" name="project" value="${nt.project.id}"><input type="hidden" name="repository" value="${r.member}">${a === null ? null : html`<input type="hidden" name="automation" value="${String(a.index)}" data-type="int"><input type="hidden" name="digest" value="${a.digest}">`}`;
  const start = a === null ? html`<span></span>` : html`<label class="field__check"><input type="checkbox" name="start" checked> ${NEW_TASK_WORDS.start}</label>`;
  const only = ui.btn({ type: "submit", kind: a === null ? "primary" : null, label: NEW_TASK_WORDS.only, name: "only", value: "open" });
  // Enter in a field sends a form's first submit button, which as the card orders them is Only open the issue. So one comes
  // before them all that no one sees, and the script reads it as the form's primary one (`submitterOf`).
  const enter = a === null ? null : html`<button type="submit" data-enter hidden></button>`;
  const azure = r.kind === "azure" ? tile(NEW_TASK_WORDS.azureTitle, NEW_TASK_WORDS.azureText) : null;
  const next = wcard({ id: "p-wntc-next", title: NEW_TASK_WORDS.next, body: html`${steps}${noneTile(nt, view)}${azure}${setsHtml(nt, view)}` });
  return html`<form class="wf-stack" data-action="task-create" data-new-task${draft === null ? null : html` data-nt-draft="${draft.id}"`}${todoMark(nt)} autocomplete="off">${enter}${hidden}${todoInput(nt)}<div class="nt"><div class="nt-l">${wordsCard(nt, view)}${sameHold({ short: draft === null ? typeof view.query?.draft === "string" : draftTells(nt) })}<input type="hidden" name="third">${taskCard(nt, titleMaxOf(r.member))}</div>${next}</div>${footBar(view, { lead: start, buttons: html`${only}${a === null ? null : ui.btn({ type: "submit", kind: "primary", icon: "plus", label: NEW_TASK_WORDS.create })}` })}</form>`;
}

/** A list's first entry where nothing is chosen, so that picking any of them is a change. */
const unpicked = (chosen) => (chosen === null ? [{ value: "", label: "pick one" }] : []);
/** Where in the project: its repositories, and its folders by their place in it (`folder:2`), which the script takes to the address. */
const placeLabel = (nt) => (nt.project.folders.length === 0 ? "Repository" : nt.repositories.length === 0 ? "Folder" : "Repository or folder");
const repositoryPick = (nt, id = null, cls = "select") => pick({ go: "repository", id, cls, label: placeLabel(nt), value: nt.repository?.member ?? (nt.folder ? `folder:${nt.folder.at + 1}` : ""), options: [...unpicked(nt.repository ?? nt.folder ?? null), ...nt.repositories.map((x) => ({ value: x.member, label: x.repo })), ...nt.project.folders.map((f) => ({ value: `folder:${f.at + 1}`, label: `the folder ${f.name}` }))] });
/** The project as the card's pill, with where its tasks are kept, and the list of all of them over it. */
export const projectPick = (nt, view) => ui.choicePill({ shown: nt.project === null ? html`<span>Pick a project</span>` : html`${ptag(view, nt.project.id)}<span>${nt.folder ? "kept here" : keptIn(nt.project)}</span>`, control: pick({ go: "project", label: "Project", cls: null, value: nt.project?.id ?? "", options: [...unpicked(nt.project), ...nt.projects.map((p) => ({ value: p.id, label: `${p.id}, ${keptIn(p)}` }))] }) });
/** The project, and where in it where there is more than one place. */
export const placePills = (nt, view) => html`${projectPick(nt, view)}${nt.repositories.length + (nt.project?.folders.length ?? 0) < 2 ? null : ui.choicePill({ cls: "nt-p--t", shown: html`<span>${nt.folder ? `the folder ${nt.folder.name}` : nt.repository?.repo ?? "pick where"}</span>`, control: repositoryPick(nt, null, null) })}`;

// ---- what happens, before and after --------------------------------------------------------------------------------------------

/** When the run starts, from the machines as the newest read has them. */
export function whenHtml(view) {
  const s = view.data?.snapshot ?? null;
  if ((Array.isArray(s?.queueCounts) ? s.queueCounts : []).find((q) => q?.queue === "pi-jobs")?.paused === true) return "once you resume: pi is paused";
  const hosts = (Array.isArray(s?.hostBudgets) ? s.hostBudgets : []).filter((h) => beatFresh(h));
  if (hosts.length === 0) return "once a machine is free";
  return hosts.some((h) => slotsOf(h).free > 0) ? "in about a minute" : "in its turn: every machine is busy";
}

/** Who merges its pull request, as the last step: by the automation as it is, or by a value of the task's own, which leaves it to the person. */
const MERGES = Object.freeze({ job: ["pr", "pi may merge it", "through the forge's checks"], gate: ["pr", "pi-dispatch may merge it", "once the checks and its merge grant allow it"] });
const mergeStep = (merge, own = false) => {
  const [kind, title, small] = own || merge === null || merge === undefined ? ["you", "You merge it", own && merge ? "it has a value of its own" : null] : MERGES[merge];
  return { kind, title, small };
};
const labelsSaid = (labels) => `with the ${labels.length === 1 ? "label" : "labels"} ${listed(labels)}`;
const openSteps = (repo, issue) => [{ kind: "issue", title: `${issue} in ${repo}`, small: "with no label" }, { kind: "eye", title: "Nothing starts", small: "whoever picks it up there does the rest" }];
const issueWord = (kind) => (kind === "azure" ? "A work item" : "An issue");

function beforeHtml(nt, view) {
  const { automation: a, repository: r } = nt;
  const opens = openSteps(r.repo, issueWord(r.kind));
  if (a === null) return ui.stepList(opens);
  const started = (merge) => [{ kind: "issue", title: `${issueWord(r.kind)} in ${r.repo}`, small: labelsSaid(a.labels) }, { kind: "bolt", title: `${automationName(a)} starts`, small: whenHtml(view) }, { kind: "pr", title: "A pull request", small: "it asks you when it is stuck" }, merge];
  // A value of the task's own leaves its merge to the person, whatever the automation allows, so both readings are on the page.
  const steps = a.merge === null ? ui.stepList(started(mergeStep(null)), { when: "start" }) : html`<div data-nt-when="start"><div data-nt-when="plain">${ui.stepList(started(mergeStep(a.merge)))}</div><div data-nt-when="own" hidden>${ui.stepList(started(mergeStep(a.merge, true)))}</div></div>`;
  return html`${steps}${ui.stepList(opens, { when: "open" })}<noscript><p class="wf-sys__l">${NEW_TASK_WORDS.unstartedHint}</p></noscript>`;
}

/** Why no run started after words were added to an issue, a sentence each. */
const ADDED_WHY = Object.freeze({
  asked: "It waits for a person's answer, and this is none: answer it on its task.",
  busy: "Something works on it already.",
  "not-open": "It was closed meanwhile.",
  moved: "It is in another repository now.",
  "just-ended": "A run of it ended a moment ago.",
  "automation-changed": "Its automation changed after you confirmed it.",
  "automation-off": "Its automation was switched off after you confirmed it.",
});
/** What became of words that were added to an issue that is there (issue #1698, Add this to it): whether they are on it, and whether a run started, in that order. */
function addedHtml(a, view) {
  const { kind, repo } = memberRepo(a.member);
  const forge = FORGE_WORDS[kind], ref = shortIssue(a.ref), at = issueHref(view, a.member, numberOf(a.ref));
  const its = at === null ? html`<b>${ref}</b>` : html`<b>${ui.outLink({ href: at, label: ref })}</b>`;
  const http = Number.isSafeInteger(a.status) ? ` (HTTP ${a.status})` : "";
  const board = ui.btn({ kind: ["sm", "primary"], icon: "layers", label: "Open the task", href: `${hrefTo(view, "tasks", { open: `${a.member}#${numberOf(a.ref)}`.toLowerCase() })}#task-open` });
  const look = at === null ? null : ui.outLink({ href: at, label: html`Look on ${forge}`, btn: ["sm", "primary"] });
  const back = (first = false) => ui.btn({ kind: first ? ["sm", "primary"] : ["sm"], icon: "edit", label: "Back to your words", href: newTaskHref(view, { project: a.project, repository: a.member, automation: null, draft: null, todo: a.todo?.id ?? null }) });
  const [title, text, more = {}] = {
    pending: () => ["Waiting for a machine", html`A machine that holds ${a.project} and reaches ${forge} takes it within 5 minutes, or nothing is added.`],
    taken: () => ["Adding it", html`${a.host} is writing it on ${its}.`],
    made: () => [html`It is on ${its}`, "Its run is being put in line."],
    started: () => [html`It is on ${its}, and its run is in line`, a.theirs ? "A run of it was in line already, so that one goes on." : html`${automationName(a.automation)} starts ${whenHtml(view)}.`, { acts: board }],
    opened: () => [html`It is on ${its}`, "Nothing started from it.", { acts: board }],
    unstarted: () => [html`It is on ${its}, and no run started`, `${ADDED_WHY[a.why] ?? "No machine put its run in line in time."} What you wrote stays on it.`, { fix: true, acts: board }],
    refused: () => ["Not added", html`${{
      "not-open": html`${its} is not open any more.`,
      moved: html`${forge} has ${ref} under another repository's name now: give the project that name, or add your words there.`,
      unread: html`${forge} did not say how ${its} stands${http}.`,
      "no-credential": `${a.host ?? "The machine that took it"} could not sign in on ${forge} for ${repo}.`,
      "forge-refused": html`${forge} did not take the comment${http}: the account on ${a.host ?? "the machine that asked"} may not write on ${its}.`,
      "automation-changed": "The automation that starts on a comment changed after you confirmed it.",
      "automation-off": "The automation that starts on a comment was switched off after you confirmed it.",
      "member-gone": `${repo} is no longer in ${a.project}.`,
    }[a.why] ?? "It was refused."} Nothing was added and nothing started. Your words are kept in this tab.`, { fix: true, acts: back(true) }],
    unknown: () => a.madeAt !== undefined ? [html`It is on ${its}, and whether a run started is not known`, `The machine that put it in line stopped before it said. Look at the task before you add it again: nothing starts twice by itself.`, { fix: true, acts: board }] : [`Not known whether ${forge} took it`, html`${a.why === "host-stopped" ? `${a.host ?? "The machine that took it"} stopped before it said.` : `${forge} gave no answer that says so${http}.`} Look at ${its} before you add it again: it is never written twice by itself, and nothing started.`, { fix: true, acts: html`${look}${back()}` }],
    expired: () => ["No machine took it", html`No machine that holds ${a.project} and reaches ${forge} answered within 5 minutes. Nothing was added. Your words are kept in this tab.`, { fix: true, acts: html`${back(true)}${ui.btn({ kind: ["sm", "ghost"], icon: "fleet", label: "Open Fleet", href: hrefTo(view, "fleet") ?? "/fleet" })}` }],
  }[a.state]();
  return html`<div class="wf-card"${["started", "opened", "unstarted"].includes(a.state) || (a.state === "unknown" && a.madeAt !== undefined) ? html` data-new-task-end="made"` : null}><div class="wf-card__h"><h2>${NEW_TASK_WORDS.now}</h2></div><div class="wf-stack">${tile(title, text, more)}</div></div>`;
}

/**
 * What became of an ask: one tile that says where it stands, the steps as far as they are known, and the one thing to do next.
 * Every end says whether something was made and whether something started, in that order, and nothing is said that no worker
 * said.
 */
function afterHtml(asked, view) {
  const alone = (body) => html`<div class="wf-card">${body}</div>`;
  if (asked?.unreadable) return alone(tile("Not known now", "What became of this task could not be read. The next refresh tries again."));
  const ask = asked?.ask ?? null;
  if (ask === null) return alone(tile("No longer kept", "What became of this task is kept here for a day, and that is over. The issue, if it was made, is on its forge.", { acts: ui.btn({ kind: ["sm"], label: NEW_TASK_WORDS.title, href: newTaskHref(view) }) }));
  // As the read has it, which judged its age by Valkey's clock: this machine's own is never asked whether it is over.
  const a = ask;
  if (a.mode === "add") return addedHtml(a, view);
  const m = memberRepo(a.member);
  const forge = FORGE_WORDS[m.kind];
  const starts = a.mode === "start";
  const made = a.ref === undefined ? null : shortIssue(a.ref);
  const at = made === null ? null : issueHref(view, a.member, numberOf(a.ref));
  const madeHtml = at === null ? html`<b>${made}</b>` : html`<b>${ui.outLink({ href: at, label: made })}</b>`;
  const labels = a.automation?.labels ?? [];
  const named = html`the ${labels.length === 1 ? "label" : "labels"} ${listed(labels.map(code))}`;
  const http = Number.isSafeInteger(a.status) ? ` (HTTP ${a.status})` : "";
  const board = made === null ? null : `${hrefTo(view, "tasks", { open: a.ref.toLowerCase() })}#task-open`;
  // The one thing to do where nothing was made; beside Look on the forge, which comes first where that is not known.
  const again = ui.btn({ kind: a.state === "unknown" ? ["sm"] : ["sm", "primary"], icon: "edit", label: "Edit it and try again", href: newTaskHref(view, { project: a.project, repository: a.member, automation: a.automation?.index ?? null, draft: null, todo: a.todo?.id ?? null }) });
  const another = ui.btn({ kind: ["sm", "ghost"], icon: "plus", label: "Another task", href: newTaskHref(view, { project: a.project, repository: null, automation: null, draft: null, todo: null }) });
  const look = issueHref(view, a.member);
  const lookAt = look === null ? null : ui.outLink({ href: look, label: html`Look on ${forge}`, btn: ["sm", "primary"] });
  const onBoard = board === null ? null : ui.btn({ kind: ["sm", "primary"], icon: "layers", label: "Open the task", href: board });
  const said = {
    pending: () => tile("Waiting for a machine", html`A machine that holds ${a.project} and reaches ${forge} takes it within 5 minutes, or nothing is made.`),
    taken: () => tile("Opening the issue", html`${a.host} is writing it on ${m.repo}.`),
    made: () => tile(html`${madeHtml} is open`, "Its run is being put in line."),
    started: () => tile(html`${madeHtml} is open and its run is in line`, a.theirs ? "Someone put its label on first, so the run they started is the one." : a.why === "label-failed" ? html`${forge} did not take ${named}${http}, so there it looks as if nothing picked it up. The run is in line all the same.` : `It starts ${whenHtml(view)}.`, { fix: a.why === "label-failed", acts: html`${onBoard}${another}` }),
    opened: () => tile(html`${madeHtml} is open`, "Nothing started, and no label is on it.", { acts: html`${at === null ? null : ui.outLink({ href: at, label: html`Open on ${forge}`, btn: ["sm", "primary"] })}${another}` }),
    unstarted: () => tile(html`${madeHtml} is open, and its run was not started`, html`${a.why === "automation-changed" ? "Its automation changed after you confirmed it." : a.why === "automation-off" ? html`${automationName(a.automation)} was switched off after you confirmed it, so nothing starts it. Switch it on first.` : "No machine put its run in line in time."} Put ${named} on it on ${forge} to start it.`, { fix: true, acts: at === null ? another : html`${ui.outLink({ href: at, label: html`Open on ${forge}`, btn: ["sm", "primary"] })}${another}` }),
    refused: () => tile(a.why === "forge-refused" ? "The forge refused it" : a.why === "no-credential" ? `No way to ${forge}` : "Not made", html`${{
      "forge-refused": `${forge} did not open the issue${http}: the account on ${a.host ?? "the machine that asked"} may not write issues in ${m.repo}, or ${forge} does not take one like this.`,
      "no-credential": `${a.host ?? "The machine that took it"} could not sign in on ${forge} for ${m.repo}.`,
      "automation-changed": "The automation you picked changed after you confirmed it.",
      "automation-off": html`${a.automation === undefined ? "The automation you picked" : automationName(a.automation)} was switched off after you confirmed it, so nothing starts it.`,
      "member-gone": `${m.repo} is no longer in ${a.project}.`,
    }[a.why] ?? "It was refused."} Nothing was made and nothing started. Your words are kept in this tab.`, { fix: true, acts: html`${again}${["forge-refused", "no-credential"].includes(a.why) ? ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open Connections", href: hrefTo(view, "connections") ?? "/settings/connections" }) : null}` }),
    unknown: () => tile(`Not known whether ${forge} made it`, html`${a.why === "host-stopped" ? `${a.host ?? "The machine that took it"} stopped before it said.` : `${forge} gave no answer that says so${http}.`} Look there before you ask again: it is never asked twice by itself, and nothing started.`, { fix: true, acts: html`${lookAt}${again}` }),
    expired: () => tile("No machine took it", html`No machine that holds ${a.project} and reaches ${forge} answered within 5 minutes. Nothing was made. Your words are kept in this tab.`, { fix: true, acts: html`${again}${ui.btn({ kind: ["sm", "ghost"], icon: "fleet", label: "Open Fleet", href: hrefTo(view, "fleet") ?? "/fleet" })}` }),
  }[a.state];
  const there = made !== null;
  const inLine = a.state === "started";
  const own = a.theirs !== true && Object.keys(a.options ?? {}).length > 0;
  // The steps go with a task that is on its way or there; one that ended with nothing has none to show.
  const rows = ["refused", "unknown", "expired", "unstarted"].includes(a.state) ? null : [
    { kind: there ? "done" : "issue", title: there ? html`${madeHtml} in ${m.repo}` : `${issueWord(m.kind)} in ${m.repo}`, small: starts ? labelsSaid(labels) : "with no label" },
    ...(starts ? [{ kind: inLine ? "done" : "bolt", title: html`${automationName(a.automation)} ${inLine ? "is in line" : "starts"}`, small: null }, { kind: "pr", title: "A pull request", small: "it asks you when it is stuck" }, mergeStep(a.automation.merge ?? null, own)] : openSteps(m.repo, "").slice(1)),
  ];
  // `data-new-task-end` tells the browser script whether the words kept in the tab are on the forge now, and so may go.
  return html`<div class="wf-card"${["started", "opened", "unstarted"].includes(a.state) ? html` data-new-task-end="made"` : null}><div class="wf-card__h"><h2>${NEW_TASK_WORDS.now}</h2></div><div class="wf-stack">${said()}${rows === null ? null : ui.stepList(rows)}</div></div>`;
}

/** `p-wntc-steps`: what happens when it is created, or what became of the one the address names, as the machines and the ask are now. */
export function newTaskNext(view) {
  const nt = view.data?.newTask ?? null;
  if (!canAct(view)) return html``;
  if (typeof view.query?.ask === "string") return afterHtml(nt?.asked, view);
  // Issue #1310: a goal's plan, as the host writes it, at its own address; before its confirm the form says the rest itself.
  if (view.query?.goal === true) return typeof view.query?.plan === "string" ? goalAfter(view) : html``;
  if (!changesOffered(view)) return html``;
  return nt?.folder ? folderBefore(nt, view) : nt?.repository ? beforeHtml(nt, view) : html``;
}

// ---- the page ------------------------------------------------------------------------------------------------------------------

/** What stands in the form's place where there is no form to fill, or null. */
function insteadOf(view, nt) {
  if (!canAct(view)) return tile(NEW_TASK_WORDS.readOnlyTitle, NEW_TASK_WORDS.readOnlyText);
  // Issue #988's rule: a page that could not read the deployment offers no change.
  if (!changesOffered(view)) return tile("Not known now", unreadText(view, { then: "so no task can be added from here now", retry: RELOAD_TEXT }), { fix: true });
  if (nt === null || nt.projects === null) return tile("Not known now", NEW_TASK_WORDS.projectsUnread, { fix: true });
  if (nt.projects.length === 0) return tile(NEW_TASK_WORDS.noProjectTitle, NEW_TASK_WORDS.noProjectText, { acts: ui.btn({ kind: ["sm", "primary"], icon: "folder", label: "Open Projects", href: hrefTo(view, "projects") ?? "/projects" }) });
  const again = (title, text) => html`<div class="nt-r">${placePills(nt, view)}</div>${tile(title, text)}`;
  if (nt.project === null) return again(NEW_TASK_WORDS.pickProjectTitle, NEW_TASK_WORDS.pickText);
  if (nt.folder) return null;
  if (nt.repository === null && nt.repositories.length + nt.project.folders.length > 0) return html`<div class="nt-r">${projectPick(nt, view)}</div><div class="field"><label for="p-wntc-repository">${placeLabel(nt)}</label>${repositoryPick(nt, "p-wntc-repository")}</div>${tile(nt.folderGone ? NEW_TASK_WORDS.pickFolderTitle : NEW_TASK_WORDS.pickRepositoryTitle, NEW_TASK_WORDS.pickText)}`;
  if (nt.repository === null) return again(NEW_TASK_WORDS.noForgeTitle, NEW_TASK_WORDS.noForgeText);
  return null;
}

/** One task, or a goal as several: the page's two tabs, on a console that takes changes. Not on what became of one. */
export function newTaskTabs(view) {
  if (typeof view.query?.ask === "string" || !canAct(view)) return null;
  const goal = view.query?.goal === true;
  const project = view.query?.project ?? null;
  const one = goal ? hrefTo(view, "task-new", { project }) ?? "/tasks/new" : newTaskHref(view);
  return ui.tabs([{ label: NEW_TASK_WORDS.one, href: one, current: !goal }, { label: NEW_TASK_WORDS.goal, href: hrefTo(view, "task-new", { goal: "1", project }) ?? "/tasks/new?goal=1", current: goal }], { label: "Kind of task" });
}

/** The page under its head. `steps` and `pi` are the live panels' sections; both are always on the page, so the stream finds them. */
export function newTaskPage(view, steps, pi) {
  const nt = view.data?.newTask ?? null;
  if (typeof view.query?.ask === "string" && canAct(view)) return html`${pi}${steps}`;
  // Issue #1310: the goal's form stands in the task's place, on a console that takes changes; its plan's address draws the plan alone.
  if (view.query?.goal === true && canAct(view) && changesOffered(view)) return html`${pi}${typeof view.query?.plan === "string" ? null : goalForm(view)}${steps}`;
  const instead = insteadOf(view, nt);
  if (instead !== null) return html`${pi}<div class="wf-card" id="p-wntc-instead">${instead}</div>${steps}`;
  return html`${pi}${draftAsk(nt, view)}${sameAddForm(nt)}${formHtml(nt, view, steps)}`;
}

// ---- Home's composer --------------------------------------------------------------------------------------------------------------

/** What each Start from chip puts in the box, for the person to go on from. */
const STARTS = Object.freeze([["failed", "Fix a bug", "Fix a bug: "], ["done", "Add tests", "Add tests for "], ["rerun", "Update dependencies", "Update the dependencies of "], ["pr", "Review a pull request", "Review pull request #"], ["edit", "Write docs", "Write docs for "]]);

/**
 * `p-whc-next`, What should pi do next? on Home (issue #1706, the WorkHomeCalm card): one line to type in, taken to New task, where the rest is
 * written, its project among it, and nothing is made before its Confirm. While a person is in it, it offers what to start from. An operator's,
 * on a console that takes changes.
 */
export function homeLine(view) {
  if (!canAct(view)) return html``;
  const go = "/tasks/new";
  return html`<form class="nxt-w" data-new-task-from action="${go}" method="get" data-live-hold><div class="nxt"><span class="wf-pi" aria-hidden="true">pi</span><input type="text" data-nt-said maxlength="4000" autocomplete="off" placeholder="${NEW_TASK_WORDS.composer}" aria-label="${NEW_TASK_WORDS.composer}">${ui.btn({ type: "submit", kind: ["sm"], icon: "edit", label: NEW_TASK_WORDS.composerGo })}</div><div class="nxt-c" aria-label="Start from">${STARTS.map(([, words, text]) => html`<a class="chip" href="${go}" data-new-task-words="${text}">${words}</a>`)}</div></form>`;
}
