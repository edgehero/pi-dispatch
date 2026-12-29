/**
 * New task (issue #1358, the WorkNewTask card): the dialog over the board where a person writes a task, picks its project and
 * the automation that takes it up, and creates it; then, in the same dialog, what became of it. And Home's composer (the
 * WorkHomeCalm card's), which opens the dialog with the sentence already in it.
 *
 * THE FORM IS DRAWN ONCE AND NEVER SWAPPED. It is no panel of the live stream: nothing a machine does replaces a field under
 * the person typing in it. What moves is `p-wn-next`, what happens when the task is created, which holds no field: before,
 * the four steps with what the machines are free for now; after, the same four with how far each is.
 *
 * WHICH PROJECT, REPOSITORY AND AUTOMATION is the address's (`?project=`, `?repository=`, `?automation=`), so each choice is
 * drawn by the server from the files as they are, with no copy of them in the page. The browser script takes the person's
 * words along when one changes, in this tab's own storage, never in an address.
 *
 * PI'S DRAFT OF THE TASK is asked for under the person's words and stands in a live panel of its own (`p-wn-pi`,
 * task-draft.mjs); the form is filled with it when the page is drawn anew, at the draft's own address (`?draft=`).
 *
 * A PROJECT WITH NO FORGE has the same dialog on one of its folders (`folder-task.mjs`).
 *
 * A GOAL, AS SEVERAL TASKS (issue #1310, the WorkGoal card), is the dialog's second tab (`?goal=1`): its form is goal.mjs's, and on
 * a plan's address (`&plan=`) the live panel draws what became of each and the plan's record.
 */
import { titleMaxOf } from "@edgehero/pi-dispatch/roadmap-asks";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { forgeLinkOf } from "../../read-model.mjs";
import { FORGE_WORDS, TASK_MERGE_WORDS, automationName, goalsForNew, taskMergeWords } from "../../new-task-view.mjs";
import { poolBoundLine } from "../../pool-cost-words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NO_LIMIT_WORDS, isNoLimit, turnLimitText } from "../../no-limit-words.mjs";
import { RELOAD_TEXT, beatFresh, canAct, changesOffered, moneyHtml, plural, unreadText } from "./common.mjs";
import { hrefTo, projectSlot, slotsOf } from "./overview.mjs";
import { folderBefore, folderForm } from "./folder-task.mjs";
import { TASK_DRAFT_WORDS, draftAsk, draftFields, draftNotes, draftOffer, draftPlaced, draftShown, tile } from "./task-draft.mjs";
import { tasksBoard, tasksHeadline, tasksTools } from "./tasks.mjs";
import { goalAfter, goalForm } from "./goal.mjs";

/** The page's own words, the card's, exported for the tests. */
export const NEW_TASK_WORDS = Object.freeze({
  title: "New task",
  one: "One task",
  goal: "A goal, as several tasks",
  noGoalYet: "none yet", noGoal: "it needs none",
  words: "1 · In your words",
  wordsFor: "Say what should happen, in a sentence or a few.",
  kept: "Where the task is kept follows its project",
  keptNote: "Forgejo works as GitHub does. Azure DevOps too, but it is not tested yet. With no forge, the change waits in In review, and applying it to the folder is yours.",
  task: "2 · The task",
  doneWhen: "Done when",
  doneWhenFor: "One line for each thing that is then true.",
  options: "Options for this one task",
  optionsSub: "model, turns, skill, image",
  optionsNote: "Empty means the automation's own. A model needs a known price, an image its pinned name. With any of its own, a task gets no follow-ups and its merge is yours.",
  next: "3 · What happens when you create it",
  now: "What happens now",
  start: "Let pi start right away",
  nothing: "Nothing starts. Whoever picks it up there does the rest.",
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
  triggersUnread: "The triggers file could not be read, so which automation would take this task is not known. You can open the issue alone.",
  azureTitle: "Azure DevOps, not tested yet",
  azureText: "The work item is made from the documented API, which no test here has met. If it answers otherwise, nothing starts and this page says what it answered (#1253). A label the project does not have yet needs the Create tag definition permission.",
  pickProjectTitle: "That project is not here",
  pickRepositoryTitle: "That repository is not in this project",
  pickText: "The address names one this deployment does not have now. Pick another: your words are kept.",
  noneTitle: "No automation takes it",
  triggersUnreadTitle: "Not known which automation takes it",
  composer: "What should pi do next?",
  composerFor: "Describe a task in a sentence. pi drafts the issue from it, or you write it. You confirm it.",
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
  const kept = { project: q.project ?? null, repository: q.repository ?? null, folder: over.repository === undefined && Number.isSafeInteger(q.folder) ? q.folder + 1 : null, automation: q.automation ?? null, draft: q.draft ?? null, ...over };
  return hrefTo(view, "task-new", { ...kept, automation: Number.isSafeInteger(kept.automation) ? kept.automation + 1 : null }) ?? "/tasks/new";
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

/** A list in the form, as the card's box; `go` names what the script takes to the address, so it is no field of the body. */
const pick = ({ go, label, options, value, cls = "select", id = null }) => html`<select class="${cls}"${id === null ? null : html` id="${id}"`} data-new-task-go="${go}" aria-label="${label}">${options.map((o) => html`<option value="${o.value}"${o.value === value ? html` selected` : null}>${o.label}</option>`)}</select>`;
export const box = ({ name, label, placeholder = null, type = null, mono = false, says = null, value = null }) => html`<input class="${`wf-box wf-box--field${mono ? " wf-mono" : ""}`}" name="${name}" aria-label="${label}" autocomplete="off" spellcheck="false"${type === "int" ? html` inputmode="numeric" data-type="int"` : type !== null ? html` data-type="${type}"` : null}${says === null ? null : html` data-says="${says}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${value === null ? null : html` value="${value}"`}>`;

/** Where each project's tasks are kept: the one chosen first, then the rest, five at most. */
const KEPT_SHOWN = 5;
export function keptHtml(nt, view) {
  const rows = [...nt.projects].sort((a, b) => Number(b.id === nt.project?.id) - Number(a.id === nt.project?.id)).slice(0, KEPT_SHOWN);
  const where = (p) => {
    const kinds = [...new Set(p.repositories.map((r) => FORGE_WORDS[r.kind]))];
    const here = p.folders.length === 0 ? null : `kept here, run on a copy of its ${p.folders.length === 1 ? "folder" : "folders"}`;
    return kinds.length === 0 ? here ?? "nothing to work on yet" : html`an issue on ${listed(kinds)}${here === null ? null : `; on a folder, ${here}`}`;
  };
  return html`<div class="wf-kept" id="p-wn-kept" aria-label="Where the task is kept"><h4 class="wf-h4">${NEW_TASK_WORDS.kept}</h4><ul>${rows.map((p) => html`<li${p.id === nt.project?.id ? html` class="wf-kept--on"` : null}>${ui.icon(p.repositories.length === 0 ? "folder" : "git", { size: "sm" })}<span><b>${p.id}</b> ${where(p)}</span></li>`)}</ul>${nt.projects.length > rows.length ? html`<p class="wf-hint">And ${plural(nt.projects.length - rows.length, "more project")}.</p>` : null}<p class="wf-hint">${NEW_TASK_WORDS.keptNote}</p></div>`;
}

/** The automations that start on a label here and are not offered, and why, in one line. */
function leftOut(nt, view) {
  const out = nt.automations.filter((a) => a.not !== null);
  if (out.length === 0) return null;
  return html`<p class="wf-hint">Not from here: ${out.map((a, i) => html`${i === 0 ? null : "; "}<a class="link" href="${hrefTo(view, "trigger", { index: a.index })}">${automationName(a)}</a> ${NOT_OFFERED[a.not]}`)}.</p>`;
}

function taskSection(nt, view) {
  const { repository: r, repositories, automation: a } = nt;
  const shown = draftShown(nt) !== null;
  const fields = draftFields(nt);
  const forge = FORGE_WORDS[r.kind];
  const offered = nt.automations.filter((x) => x.not === null);
  const where = repositories.length + nt.project.folders.length === 1 ? html`<span>${r.repo}</span>` : repositoryPick(nt);
  const rows = [
    ["Title", html`<textarea class="wf-box wf-title" name="title" rows="1" aria-label="Title" required maxlength="${String(titleMaxOf(r.member))}" autocomplete="off" placeholder="One line that says what is then different">${ui.textareaText(fields.title)}</textarea>`],
    ["Project", html`${ptag(view, nt.project.id)} ${where}`],
    ["Kept as", r.kind === "azure" ? `a work item on Azure DevOps, in ${r.repo.split("/")[0]}` : `an issue on ${forge}, in ${r.repo}`],
  ];
  if (a !== null) {
    const trigger = html`<a class="link" href="${hrefTo(view, "trigger", { index: a.index })}">${automationName(a)}</a>`;
    rows.push(["Picked up by", html`${offered.length === 1 ? html`<span>${trigger}, ${a.labels.length === 1 ? "label" : "labels"} ${listed(a.labels.map(code))}</span>` : html`${pick({ go: "automation", label: "Automation", value: String(a.index), options: offered.map((x) => ({ value: String(x.index), label: automationText(x) })) })} <a class="link" href="${hrefTo(view, "trigger", { index: a.index })}">Open this automation</a>`}${draftPlaced(nt)}`]);
    rows.push(["Limit", limitHtml(limitOf(a, view))]);
  } else if (nt.unplaced === true) {
    rows.push(["Picked up by", html`${pick({ go: "automation", label: "Automation", value: "", options: [...unpicked(null), ...offered.map((x) => ({ value: String(x.index), label: automationText(x) }))] })}${draftPlaced(nt)}`]);
  }
  // Issue #1674: the goal it is for: the one that fits is chosen, and a person picks another.
  const its = changesOffered(view) && Array.isArray(view.data?.goals?.goals) ? goalsForNew(view.data.goals.goals, { project: nt.project, labels: a?.labels ?? [] }) : null;
  if (its !== null && its.goals.length > 0) rows.push(["Goal", html`<select class="select" name="goal" aria-label="Goal">${its.fit === null ? html`<option value="" selected>${NEW_TASK_WORDS.noGoalYet}</option>` : null}${its.goals.map((g) => html`<option value="${g.id}"${g.id === its.fit ? html` selected` : null}>${g.name ?? "a goal"}</option>`)}<option value="none">${NEW_TASK_WORDS.noGoal}</option></select>`]);
  const run = a?.run ?? null;
  const own = (value, none) => (value === null ? none : String(value));
  const model = run === null ? null : run.pool ? "drawn from its pool" : run.model === null ? "the deployment's" : run.provider === null ? run.model : `${run.provider}/${run.model}`;
  const options = a === null ? null : html`<details class="wf-fold" open><summary>${ui.icon("chev-r", { size: "sm" })}<b>${NEW_TASK_WORDS.options}</b><span>${NEW_TASK_WORDS.optionsSub}</span></summary><div class="wf-fold__b">${props([
    ["Model", run.pool ? html`<span>${model}</span>` : box({ name: "model", label: "Model, as provider/model", placeholder: model })],
    // Issue #1456: No limit beside the number, a word and never 0, for this one task.
    ["Turns at most", html`<span class="ae-lim">${box({ name: "maxTurns", label: "Turns at most", placeholder: run.maxTurns === null ? "the deployment's" : turnLimitText(run.maxTurns), type: "turns", says: "Turns at most" })}<label class="wf-check"><input type="checkbox" name="maxTurns" data-sends="none"> ${NO_LIMIT_WORDS.label}</label></span>`],
    ["Skill", box({ name: "flow", label: "Skill", placeholder: a.flow })],
    ["Image", box({ name: "image", label: "Image", placeholder: own(run.image, "the deployment's"), mono: true })],
  ])}<p class="wf-hint">${NEW_TASK_WORDS.optionsNote}</p><p class="wf-hint">${NO_LIMIT_WORDS.task}</p></div></details>`;
  const none = a !== null || nt.unplaced === true ? null : tile(nt.triggersUnread ? NEW_TASK_WORDS.triggersUnreadTitle : NEW_TASK_WORDS.noneTitle, nt.triggersUnread ? NEW_TASK_WORDS.triggersUnread : `${nt.automations.length === 0 ? `No automation of ${nt.project.id} starts on a label.` : `No automation of ${nt.project.id} that starts on a label can be started from here.`} Open the issue alone, or add an automation first.`, { fix: nt.triggersUnread === true, acts: nt.triggersUnread ? null : ui.btn({ kind: ["sm", "ghost"], icon: "plus", label: "New automation", href: hrefTo(view, "trigger-add") ?? "/automation/triggers/new" }) });
  return html`<section class="wf-dlg__draft" id="p-wn-draft" aria-label="${shown ? "pi's draft" : "The task"}"><h3 class="wf-h3">${shown ? html`${TASK_DRAFT_WORDS.heading} <span class="wf-pi wf-pi--sm" aria-hidden="true">pi</span>` : NEW_TASK_WORDS.task}</h3>${props(rows)}${none}${leftOut(nt, view)}${r.kind === "azure" ? tile(NEW_TASK_WORDS.azureTitle, NEW_TASK_WORDS.azureText) : null}${shown ? html`<div><h4 class="wf-h4">${TASK_DRAFT_WORDS.text}</h4><textarea class="wf-compose__t wf-box wf-grow wf-grow--4" name="body" rows="4" aria-label="${TASK_DRAFT_WORDS.text}">${ui.textareaText(fields.body)}</textarea></div>` : null}<div><h4 class="wf-h4">${NEW_TASK_WORDS.doneWhen}</h4><textarea class="wf-compose__t wf-box wf-grow wf-grow--3" name="doneWhen" rows="3" aria-label="${NEW_TASK_WORDS.doneWhen}" placeholder="${NEW_TASK_WORDS.doneWhenFor}">${ui.textareaText(fields.doneWhen)}</textarea></div>${draftNotes(nt)}${options}</section>`;
}

function formHtml(nt, view, next) {
  if (nt.folder) return folderForm(nt, view, next);
  const draft = draftShown(nt);
  const a = nt.automation;
  const { holds, cap, pool } = limitOf(a, view);
  const hidden = html`<input type="hidden" name="project" value="${nt.project.id}"><input type="hidden" name="repository" value="${nt.repository.member}">${a === null ? null : html`<input type="hidden" name="automation" value="${String(a.index)}" data-type="int"><input type="hidden" name="digest" value="${a.digest}">`}`;
  const start = a === null ? null : html`<label class="wf-check"><input type="checkbox" name="start" checked> ${NEW_TASK_WORDS.start}</label><span class="muted" data-nt-when="start">Creating it is free; its run ${pool !== null ? `is ${poolBoundLine(pool, cap)}` : holds === null ? "has no limit of its own" : html`holds up to ${moneyHtml(holds)}`}.</span>`;
  const only = ui.btn({ type: "submit", kind: a === null ? "primary" : "sm", label: NEW_TASK_WORDS.only, name: "only", value: "open" });
  // Enter in a field sends a form's first submit button, which as the card orders them is Only open the issue. So one comes
  // before them all that no one sees, and the script reads it as the form's primary one (`submitterOf`).
  const enter = a === null ? null : html`<button type="submit" data-enter hidden></button>`;
  const foot = html`<div class="wf-dlg__f">${start}<a class="btn btn--sm btn--ghost" href="${closeHref(view)}" data-new-task-drop>Cancel</a>${only}${a === null ? null : ui.btn({ type: "submit", kind: "primary", icon: "plus", label: NEW_TASK_WORDS.create })}</div>`;
  return html`<form class="wf-dlg__form" data-action="task-create" data-new-task${draft === null ? null : html` data-nt-draft="${draft.id}"`} autocomplete="off">${enter}${hidden}<div class="wf-dlg__cols${draft === null ? "" : " wf-dlg__cols--drafted"}"><section class="wf-dlg__in" aria-label="Your words"><h3 class="wf-h3">${NEW_TASK_WORDS.words}</h3><textarea class="wf-compose__t wf-box"${draft === null ? html` name="body"` : null} rows="5" aria-label="${draft === null ? "The task" : "Your words"}" placeholder="${NEW_TASK_WORDS.wordsFor}" data-nt-words>${ui.textareaText(draftFields(nt).words)}</textarea>${projectPick(nt)}${draftOffer(nt, view)}${keptHtml(nt, view)}</section>${taskSection(nt, view)}</div>${next}${foot}</form>`;
}

/** A list's first entry where nothing is chosen, so that picking any of them is a change. */
const unpicked = (chosen) => (chosen === null ? [{ value: "", label: "pick one" }] : []);
/** Where in the project: its repositories, and its folders by their place in it (`folder:2`), which the script takes to the address. */
const placeLabel = (nt) => (nt.project.folders.length === 0 ? "Repository" : nt.repositories.length === 0 ? "Folder" : "Repository or folder");
const repositoryPick = (nt, id = null) => pick({ go: "repository", id, label: placeLabel(nt), value: nt.repository?.member ?? (nt.folder ? `folder:${nt.folder.at + 1}` : ""), options: [...unpicked(nt.repository ?? nt.folder ?? null), ...nt.repositories.map((x) => ({ value: x.member, label: x.repo })), ...nt.project.folders.map((f) => ({ value: `folder:${f.at + 1}`, label: `the folder ${f.name}` }))] });
export const placePick = repositoryPick;
/** The project as the card's pill, with its list inside. */
export const projectPick = (nt) => html`<label class="wf-pick">${ui.icon("folder", { size: "sm" })}Project ${pick({ go: "project", label: "Project", cls: "wf-pick__s", value: nt.project?.id ?? "", options: [...unpicked(nt.project), ...nt.projects.map((p) => ({ value: p.id, label: p.id }))] })}${ui.icon("chev", { size: "sm" })}</label>`;

// ---- what happens, before and after --------------------------------------------------------------------------------------------

/** When the run starts, from the machines as the newest read has them. */
export function whenHtml(view) {
  const s = view.data?.snapshot ?? null;
  if ((Array.isArray(s?.queueCounts) ? s.queueCounts : []).find((q) => q?.queue === "pi-jobs")?.paused === true) return "pi is paused, so it waits in line until you resume.";
  const hosts = (Array.isArray(s?.hostBudgets) ? s.hostBudgets : []).filter((h) => beatFresh(h));
  if (hosts.length === 0) return "It starts when a machine is free.";
  return hosts.some((h) => slotsOf(h).free > 0) ? "A machine is free, so it starts in about a minute." : "Every machine is busy, so it waits its turn in line.";
}

export const step = (n, icon, text, done = false) => html`<li><span class="wf-n">${n}</span>${ui.icon(done ? "done" : icon, { size: "sm" })}<span>${text}</span></li>`;
const steps = (title, rows) => html`<div class="wf-next2"><h3 class="wf-h3">${title}</h3>${flow(rows)}</div>`;
/**
 * A reading of the form that holds only as it stands: `when` is `start` or `open` (Let pi start right away), `plain` or `own`
 * (an option of the task's own). The script shows the one that holds at every change; with no script the form is as it was
 * drawn, started and with no option, and a `<noscript>` line beside it says the other.
 */
export const flow = (rows, when = null) => html`<ol class="wf-flow"${when === null ? null : html` data-nt-when="${when}"`}${when === "open" ? html` hidden` : null}>${rows}</ol>`;
/** Step 4: where the pull request goes, and who merges it: by the automation as it is, and by the options the person gives. */
const mergeStep = (merge, own = null) => step(4, "pr", html`Its pull request lands in <b>In review</b>. ${own !== null || merge === null
  ? taskMergeWords(merge, own)
  : html`<span data-nt-when="plain">${TASK_MERGE_WORDS[merge]}</span><span data-nt-when="own" hidden>${TASK_MERGE_WORDS.own}</span><noscript> With an option of its own, merging stays yours.</noscript>`}`);
const openSteps = (repo) => html`${step(1, "issue", html`pi-dispatch opens <b>the issue</b> on ${repo}, with no label.`)}${step(2, "eye", NEW_TASK_WORDS.nothing)}`;

function beforeHtml(nt, view) {
  const a = nt.automation;
  const { repo } = nt.repository;
  if (a === null) return steps(NEW_TASK_WORDS.next, openSteps(repo));
  const started = html`${step(1, "issue", html`pi-dispatch opens <b>the issue</b> on ${repo}, with the ${a.labels.length === 1 ? "label" : "labels"} ${listed(a.labels)}.`)}${step(2, "bolt", html`Your Create task starts <b>${automationName(a)}</b> on it. ${whenHtml(view)}`)}${step(3, "running", html`You see it under <b>Working</b>, with what pi does in words. If it gets stuck, it asks you.`)}${mergeStep(a.merge)}`;
  return html`<div class="wf-next2"><h3 class="wf-h3">${NEW_TASK_WORDS.next}</h3>${flow(started, "start")}${flow(openSteps(repo), "open")}<noscript><p class="wf-hint">${NEW_TASK_WORDS.unstartedHint}</p></noscript></div>`;
}

/**
 * What became of an ask: one tile that says where it stands, the steps as far as they are known, and the one thing to do next.
 * Every end says whether something was made and whether something started, in that order, and nothing is said that no worker
 * said.
 */
function afterHtml(asked, view) {
  if (asked?.unreadable) return tile("Not known now", "What became of this task could not be read. The next refresh tries again.");
  const ask = asked?.ask ?? null;
  if (ask === null) return tile("No longer kept", "What became of this task is kept here for a day, and that is over. The issue, if it was made, is on its forge.", { acts: ui.btn({ kind: ["sm"], label: NEW_TASK_WORDS.title, href: newTaskHref(view) }) });
  // As the read has it, which judged its age by Valkey's clock: this machine's own is never asked whether it is over.
  const a = ask;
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
  const again = ui.btn({ kind: a.state === "unknown" ? ["sm"] : ["sm", "primary"], icon: "edit", label: "Edit it and try again", href: newTaskHref(view, { project: a.project, repository: a.member, automation: a.automation?.index ?? null, draft: null }) });
  const another = ui.btn({ kind: ["sm", "ghost"], icon: "plus", label: "Another task", href: newTaskHref(view, { project: a.project, repository: null, automation: null, draft: null }) });
  const look = issueHref(view, a.member);
  const lookAt = look === null ? null : ui.outLink({ href: look, label: html`Look on ${forge}`, btn: ["sm", "primary"] });
  const onBoard = board === null ? null : ui.btn({ kind: ["sm", "primary"], icon: "layers", label: "Open the task", href: board });
  const said = {
    pending: () => tile("Waiting for a machine", html`A machine that holds ${a.project} and reaches ${forge} takes it within 5 minutes, or nothing is made.`),
    taken: () => tile("Opening the issue", html`${a.host} is writing it on ${m.repo}.`),
    made: () => tile(html`${madeHtml} is open`, "Its run is being put in line."),
    started: () => tile(html`${madeHtml} is open and its run is in line`, a.theirs ? "Someone put its label on first, so the run they started is the one." : a.why === "label-failed" ? html`${forge} did not take ${named}${http}, so there it looks as if nothing picked it up. The run is in line all the same.` : whenHtml(view), { fix: a.why === "label-failed", acts: html`${onBoard}${another}` }),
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
  // The steps go with a task that is on its way or there; one that ended with nothing has none to show.
  const rows = ["refused", "unknown", "expired", "unstarted"].includes(a.state) ? null : starts
    ? html`${step(1, "issue", there ? html`pi-dispatch opened ${madeHtml} on ${m.repo}.` : html`pi-dispatch opens <b>the issue</b> on ${m.repo}.`, there)}${step(2, "bolt", inLine ? html`Its run is in line: ${automationName(a.automation)}.` : html`Its run is put in line: ${automationName(a.automation)}.`, inLine)}${step(3, "running", html`You see it under <b>Working</b>, with what pi does in words. If it gets stuck, it asks you.`)}${mergeStep(a.automation.merge ?? null, a.theirs !== true && Object.keys(a.options ?? {}).length > 0)}`
    : html`${step(1, "issue", there ? html`pi-dispatch opened ${madeHtml} on ${m.repo}, with no label.` : html`pi-dispatch opens <b>the issue</b> on ${m.repo}, with no label.`, there)}${step(2, "eye", NEW_TASK_WORDS.nothing)}`;
  // `data-new-task-end` tells the browser script whether the words kept in the tab are on the forge now, and so may go.
  return html`<div class="wf-stack"${["started", "opened", "unstarted"].includes(a.state) ? html` data-new-task-end="made"` : null}>${said()}${rows === null ? null : steps(NEW_TASK_WORDS.now, rows)}</div>`;
}

/** `p-wn-next`: what happens when it is created, or what became of the one the address names. The page's one live panel. */
export function newTaskNext(view) {
  const nt = view.data?.newTask ?? null;
  if (!canAct(view)) return html``;
  if (typeof view.query?.ask === "string") return afterHtml(nt?.asked, view);
  // Issue #1310: a goal's plan, as the host writes it, at its own address; before its confirm the form says the rest itself.
  if (view.query?.goal === true) return typeof view.query?.plan === "string" ? goalAfter(view) : html``;
  if (!changesOffered(view)) return html``;
  return nt?.folder ? folderBefore(nt, view) : nt?.repository ? beforeHtml(nt, view) : html``;
}

// ---- the dialog ----------------------------------------------------------------------------------------------------------------

/** What stands in the form's place where there is no form to fill. */
function insteadOf(view, nt) {
  if (!canAct(view)) return tile(NEW_TASK_WORDS.readOnlyTitle, NEW_TASK_WORDS.readOnlyText);
  // Issue #1310: the goal's form stands in the task's place, on a console that takes changes.
  if (view.query?.goal === true && changesOffered(view)) return typeof view.query?.plan === "string" ? html`` : goalForm(view);
  // Issue #988's rule: a page that could not read the deployment offers no change.
  if (!changesOffered(view)) return tile("Not known now", unreadText(view, { then: "so no task can be added from here now", retry: RELOAD_TEXT }), { fix: true });
  if (nt === null || nt.projects === null) return tile("Not known now", NEW_TASK_WORDS.projectsUnread, { fix: true });
  if (nt.projects.length === 0) return tile(NEW_TASK_WORDS.noProjectTitle, NEW_TASK_WORDS.noProjectText, { acts: ui.btn({ kind: ["sm", "primary"], icon: "folder", label: "Open Projects", href: hrefTo(view, "projects") ?? "/projects" }) });
  if (nt.project === null) return html`${projectPick(nt)}${tile(NEW_TASK_WORDS.pickProjectTitle, NEW_TASK_WORDS.pickText)}`;
  if (nt.folder) return null;
  if (nt.repository === null && nt.repositories.length + nt.project.folders.length > 0) return html`${projectPick(nt)}<div class="wf-dlg__cols"><div class="field"><label for="p-wn-repository">${placeLabel(nt)}</label>${repositoryPick(nt, "p-wn-repository")}</div></div>${tile(nt.folderGone ? NEW_TASK_WORDS.pickFolderTitle : NEW_TASK_WORDS.pickRepositoryTitle, NEW_TASK_WORDS.pickText)}`;
  if (nt.repository === null) return html`${projectPick(nt)}${tile(NEW_TASK_WORDS.noForgeTitle, NEW_TASK_WORDS.noForgeText)}`;
  return null;
}

/**
 * The page under its top line: the board behind, dimmed and out of reach, and the dialog over it. `next` and `pi` are the live
 * panels' sections: the form takes `next` in before its buttons, as the card has it, and `pi` stands above the form. `said` is
 * the shell's own banners, drawn under its title.
 */
export function newTaskDialog(view, next, pi, said = null) {
  const nt = view.data?.newTask ?? null;
  const asked = typeof view.query?.ask === "string" && canAct(view);
  const goal = view.query?.goal === true;
  const instead = asked ? null : insteadOf(view, nt);
  // The live panel is always on the page, where it has nothing to say too, so the stream finds it.
  const body = asked ? html`${pi}${next}` : instead === null ? html`${pi}${draftAsk(nt, view)}${formHtml(nt, view, next)}` : html`${pi}${instead}${next}`;
  const one = goal ? hrefTo(view, "task-new", { project: view.query?.project ?? null }) ?? "/tasks/new" : newTaskHref(view);
  const seg = asked || !canAct(view) ? null : ui.seg([{ label: NEW_TASK_WORDS.one, href: one, on: !goal }, { label: NEW_TASK_WORDS.goal, href: hrefTo(view, "task-new", { goal: "1", project: view.query?.project ?? null }) ?? "/tasks/new?goal=1", on: goal }], { label: "What to add" });
  return html`<div class="wf-scrim"><div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wf-dlg-t" id="${goal ? "p-wg-dialog" : "p-wn-dialog"}"><div class="wf-dlg__h"><h2 id="wf-dlg-t">${NEW_TASK_WORDS.title}</h2>${seg}<a class="roundbtn wf-x" href="${closeHref(view)}" aria-label="Close" data-new-task-close>${ui.icon("failed", { size: "sm" })}</a></div>${said}${body}</div></div>`;
}

/** The board behind the dialog, as the Tasks page draws it with no filter: to look at, not to use. */
export function newTaskUnder(view) {
  const board = { ...view, query: {} };
  return html`<div class="wf-head"><div class="wf-head__lead"><h1>Tasks</h1><p class="wf-sub">${tasksHeadline(board)}</p></div>${canAct(view) ? html`<div class="wf-head__end">${ui.btn({ kind: "primary", icon: "plus", label: NEW_TASK_WORDS.title, href: "/tasks/new" })}</div>` : null}</div>${tasksTools(board)}<div id="p-wn-board">${tasksBoard(board)}</div>`;
}

// ---- Home's composer --------------------------------------------------------------------------------------------------------------

/** What each Start from chip puts in the box, for the person to go on from. */
const STARTS = Object.freeze([["failed", "Fix a bug", "Fix a bug: "], ["done", "Add tests", "Add tests for "], ["rerun", "Update dependencies", "Update the dependencies of "], ["pr", "Review a pull request", "Review pull request #"], ["edit", "Write docs", "Write docs for "]]);

/** The label that starts a project's first label automation, as the triggers file orders them, or null: by its repositories' forges. */
function projectLabel(project, triggers) {
  const members = (Array.isArray(project.members) ? project.members : []).map((member) => memberRepo(member)).filter((m) => m !== null);
  return (Array.isArray(triggers) ? triggers : []).find((t) => t?.type === "label" && typeof t.flow === "string" && Array.isArray(t.any) && typeof t.any[0] === "string" && members.some((m) => m.kind === t.forge))?.any[0] ?? null;
}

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

/**
 * What should pi do next? on a first run (the WorkFirstRun card's composer): the sentence and its project, taken to New task, where
 * the rest is written and nothing is made before its Confirm. An operator's, on a console that takes changes.
 */
export function homeComposer(view, { id, big = true } = {}) {
  if (!canAct(view)) return html``;
  const s = view.data?.snapshot ?? null;
  const projects = (Array.isArray(s?.projects?.projects) ? s.projects.projects : []).filter((p) => typeof p?.id === "string");
  const go = "/tasks/new";
  const project = projects.length === 0 ? null : html`<label class="wf-pick">${ui.icon("folder", { size: "sm" })}Project <select class="wf-pick__s" name="project" aria-label="Project">${projects.map(({ id }) => html`<option value="${id}">${id}</option>`)}</select>${ui.icon("chev", { size: "sm" })}</label>`;
  // The label that starts an automation of the project chosen, which the script follows as another is picked; none for a project
  // with no such automation, and none at all without a script where the projects' labels differ, since it could not follow.
  const labels = projects.map((p) => [p.id, projectLabel(p, s?.triggers?.triggers)]);
  const same = new Set(labels.map(([, label]) => label)).size === 1;
  const hint = labels.map(([id, label], i) => (label === null ? null : html`<span class="wf-compose__hint" data-nt-of="${id}"${same && i === 0 ? null : html` hidden`}>or add the label <code>${label}</code> on the forge, as before</span>`));
  return html`<form class="wf-compose${big ? " wf-compose--big" : ""}" data-new-task-from action="${go}" method="get" data-live-hold><label class="wf-compose__l" for="${id}"><span class="wf-pi" aria-label="pi">pi</span><span>${NEW_TASK_WORDS.composer}</span></label><textarea class="wf-compose__t" id="${id}" data-nt-said rows="2" maxlength="4000" placeholder="${NEW_TASK_WORDS.composerFor}"></textarea><div class="wf-compose__row">${project}${hint}${ui.btn({ type: "submit", kind: "primary", icon: "edit", label: NEW_TASK_WORDS.composerGo })}</div><div class="wf-chips" aria-label="Start from">${STARTS.map(([icon, words, text]) => html`<a class="wf-chip" href="${go}" data-new-task-words="${text}">${ui.icon(icon, { size: "sm" })}${words}</a>`)}</div></form>`;
}
