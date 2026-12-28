/**
 * New task, as a goal (issue #1310, the WorkGoal card): the goal in a person's words for one project, its tasks in order with each
 * text to read, where each goes on the roadmap and what happens, all in the New task dialog's second tab (`/tasks/new?goal=1`);
 * then, at the same address with its plan (`&plan=`), what became of each and the plan's record, with Close plan. And the plan in
 * short on the project's Roadmap (WorkRoadmapCalm `p-wrm-plan`), with the mark "from a plan" on each item it placed.
 *
 *   p-wg-dialog   the dialog, its two tabs;              p-wg-place   where its tasks go, under the goal;
 *   p-wg-plan     its tasks, in order, as a form;        p-wg-review  what happens when you create them;
 *   p-wg-confirm  the preview (the console's own);       p-wg-making  what became of each, as the host goes;
 *   p-wg-record   the plan's record, with Close plan;    p-wg-viewer  the plan as a viewer reads it, on the Roadmap;
 *   p-wg-refused  what stands in the form's place, and the states beside it.
 *
 * THE FORM IS DRAWN ONCE AND NEVER SWAPPED, as New task's is: nothing a machine does replaces a field a person is writing in. Its
 * eight task rows are all drawn, those past the ones shown hidden and left out of what is sent, so Add a task and Take out are the
 * browser script's; with no script, Add a task is an address that draws one more row.
 *
 * WHAT THE PAGE SAYS IS THE PLAN'S, as the host wrote it: the console reaches no forge, so it never says an issue was made that
 * the plan does not hold. A viewer reads a plan as its state, its counts and its references with their lanes, never the goal's
 * words, its date, a title or a text, and no button. An agent's read of the Roadmap holds no plan's words either.
 */
import { followUpTriesText } from "../../follow-up-words.mjs";
import { PLAN_ENDED, PLAN_TASKS_MAX, PLAN_TEXT_MAX, PLAN_TITLE_MAX, planCounts, planIssues, planUntil, tidiedPlan } from "@edgehero/pi-dispatch/goal-plan";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { workItemOf } from "@edgehero/pi-dispatch/work-record";
import { GOAL_REFUSALS, automationName, goalLanesOf, needsMayBeText, numbersWords } from "../../goal-view.mjs";
import { FORGE_WORDS } from "../../new-task-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, exactTimeHtml } from "./common.mjs";
import { hrefTo } from "./overview.mjs";
import { tile } from "./task-draft.mjs";

/** The card's own words, for the ledger, the docs and the tests. */
export const GOAL_WORDS = Object.freeze({
  goalHead: "1 · The goal",
  goalFor: "What should be true when it is done, in a sentence or a few.",
  by: "By, if it has a date",
  assistant: "Draft its tasks with the Assistant",
  assistantLead: "Plan this goal as up to 8 tasks for New task, each with its title, its repository, what it needs first and its text: ",
  hintAssistant: (p) => `Or write them yourself, beside this: that is free. The Assistant reads your words and ${p}, and answers in the chat with a card of the same plan, each task's text on it, which you confirm there in your own session. A goal is for one project: its issues go to that project's repositories and its places are on that project's roadmap.`,
  hintHand: "Write them yourself, beside this: that is free. A goal is for one project: its issues go to that project's repositories and its places are on that project's roadmap.",
  placeTitle: "Where its tasks go",
  tasksHead: "2 · Its tasks, in order",
  needs: "Needs, first",
  nothingBefore: "nothing before it",
  text: "Its text",
  textSub: "read it before you create",
  textHint: "It opens as the issue's text, as it stands here. Up to 4,000 characters.",
  add: "Add a task",
  reviewHead: "3 · What happens when you create them",
  ownHint: "These four are the automation's own and hold for every task it takes. A goal has no switch of its own for them: change them on the automation.",
  footFree: "Creating them is free, and nothing starts by itself here. Each run holds its own limit when it starts.",
  makingTitle: "What became of each",
  makingSay: "They are made one after the other, in order, and each is claimed before its forge is asked: a second press, a second tab or a machine that stopped halfway makes none twice. A refused one can be tried again, after its own preview. The page draws this as it goes, and you can leave it: the plan is on the project's Roadmap.",
  recordTitle: "Its plan",
  rmTitle: "A plan",
  rmSub: "made in New task; the goals above are the project's own",
  rmFoot: "Close plan shows a preview first. It moves nothing back, closes no issue and stops no run: from then on the moves are yours. A plan whose issues have all closed says Done; a closed one says by whom and when.",
  viewerFoot: "Never the plan's words, its date, a title or a text, and no buttons. New task itself is an operator's, on a console that takes changes.",
  fromPlan: "from a plan",
  fromPlanTitle: "Placed by a plan a person confirmed",
  fromPlanFoot: "from a plan: a person confirmed it in New task, and the plan moves its next one into Now when one of it closes.",
  fullTitle: "Now is full",
  fullText: "Every task goes into Next, in order. The first goes into Now once there is room.",
  textTitle: "Where a need stands in its text",
  textText: "Which task waits on which stands in the issue's own text, \"Needs #12\": on GitLab and Azure DevOps until their labs have measured their links (#1661, #1253), on GitHub for an issue of another repository until the GitHub App's token is measured there, and always between two forges. In one GitHub repository, and on Forgejo, it is a blocked-by link. Drive reads both.",
  driveTitle: "Where drive starts by itself",
  noneTitle: "No automation for it",
  noneText: "No automation here starts on a label. The issues are made and placed all the same, and each says that no automation takes it yet.",
});

const STATE_WORDS = Object.freeze({ asked: "Waiting for a machine", making: "Being made", open: "Open", done: "Done", closed: "Closed", expired: "No machine took it" });
const STATE_TONES = Object.freeze({ asked: "idle", making: "running", open: "running", done: "ok", closed: "idle", expired: "attention" });

const short = (ref) => /([^/:#!]+[#!][0-9]+)$/.exec(String(ref ?? ""))?.[1] ?? String(ref ?? "");
const dayWords = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayTime = (ms) => `${dayWords(ms)}, ${new Date(ms).toISOString().slice(11, 16)}`;
const issuesHref = (view, member, n = null) => {
  const m = memberRepo(member);
  const href = m === null ? null : forgeLinkOf({ kind: m.kind, target: `${m.repo}#${n ?? 1}` }, view.data?.env ?? {});
  return href === null || n !== null ? href : href.replace(/(?:\/edit)?\/1$/, "");
};
const refLink = (view, ref) => {
  const m = /^(github|gitlab|forgejo|azure):(.+)[#!]([0-9]+)$/.exec(ref);
  const href = m === null ? null : forgeLinkOf({ kind: m[1], target: `${m[2]}#${m[3]}` }, view.data?.env ?? {});
  return href === null ? html`<span class="tk__ref">${short(ref)}</span>` : ui.outLink({ href, label: short(ref) });
};
const itemOf = (ref) => {
  const m = /^(github|gitlab|forgejo|azure):(.+)#([0-9]+)$/.exec(ref);
  return m === null ? null : workItemOf(m[1], m[2], { type: "issue", number: Number(m[3]) });
};
const pbar = (done, of) => {
  const words = `${done} of ${of} done`;
  return html`<div class="tk__prog"><svg class="pbar tone-ok" height="8" role="img" aria-label="${words}"><rect class="pbar__bed" width="100%" height="8" rx="4.0"/>${done === 0 ? null : html`<rect class="pbar__fill" width="${(Math.min(1, done / Math.max(1, of)) * 100).toFixed(1)}%" height="8" rx="4.0"/>`}</svg><small>${words}</small></div>`;
};
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const step = (n, icon, text) => html`<li><span class="wf-n">${n}</span>${ui.icon(icon, { size: "sm" })}<span>${text}</span></li>`;
const tasksWord = (ns) => `${ns.length === 1 ? "task" : "tasks"} ${numbersWords(ns)}`;

// ---- the form ------------------------------------------------------------------------------------------------------------------

/** How many rows the form shows at first: the address's `tasks`, else 3, at most 8. */
const rowsShown = (view) => Math.min(PLAN_TASKS_MAX, Math.max(1, Number.isSafeInteger(view.query?.tasks) ? view.query.tasks : 3));

/** Where its tasks go (`p-wg-place`), for `count` tasks and the roadmap's Now. The script says it again as rows come and go. */
function placeHtml(g, count) {
  const lanes = goalLanesOf(count, g.now);
  const into = (lane) => lanes.map((l, i) => (l === lane ? i + 1 : null)).filter((n) => n !== null);
  const now = into("now");
  const next = into("next");
  const room = g.now.count === null ? null : Math.max(0, g.now.limit - g.now.count);
  const limit = g.now.set ? `${g.project.id}'s own limit` : `its limit of ${g.now.limit}`;
  const nowLine = room === 0 ? html`<b>Now</b> none: it holds ${g.now.count} of its ${g.now.limit}` : html`<b>Now</b> <span data-goal-now>${tasksWord(now)}</span>: ${g.now.count === null ? "how full it is is not known" : `it holds ${g.now.count} of its ${g.now.limit}, so there is room for ${room}`}`;
  const later = next.length === 0 ? "" : `, and for ${numbersWords(next)} when the plan moves them into Now later`;
  return html`<div class="wf-kept" id="p-wg-place" aria-label="${GOAL_WORDS.placeTitle}" data-goal-place data-now-count="${String(g.now.count ?? 0)}" data-now-limit="${String(g.now.limit)}"><h4 class="wf-h4">${GOAL_WORDS.placeTitle}</h4><ul><li class="wf-kept--on">${ui.icon("flag", { size: "sm" })}<span>${nowLine}</span></li><li>${ui.icon("hourglass", { size: "sm" })}<span><b>Next</b> <span data-goal-next>${next.length === 0 ? "none" : `${tasksWord(next)}, in this order, after what is there`}</span></span></li></ul><p class="wf-hint">The first ones go into Now while it has room, up to ${limit}. Your Confirm is the say-so for these moves<span data-goal-later>${later}</span>. ${g.project.id}'s own goals stay as they are.</p></div>`;
}

/** One task's row of the form, task `n`: shown, or hidden and left out of what is sent until Add a task shows it. */
function taskRow(g, n, shown, lane) {
  const members = g.members;
  const dis = shown ? null : html` disabled`;
  const fold = n === 1 ? html` open` : null;
  const needs = n === 1 ? html`<span class="muted">${GOAL_WORDS.nothingBefore}</span>` : Array.from({ length: n - 1 }, (_, i) => html`<label class="wf-check"><input type="checkbox" name="${`needs${n}-${i + 1}`}" aria-label="${`Task ${n} needs task ${i + 1}`}"${dis}> ${i + 1}</label>`);
  const moves = html`<button class="btn btn--sm btn--ghost" type="button" data-goal-op="up" hidden>Up</button><button class="btn btn--sm btn--ghost" type="button" data-goal-op="down" hidden>Down</button><button class="btn btn--sm btn--ghost" type="button" data-goal-op="out" hidden>Take out</button>`;
  return html`<li class="gp" data-goal-task="${String(n)}"${shown ? null : html` hidden`}><div class="gp__h"><span class="wf-n">${String(n)}</span><span class="wf-tag" data-goal-lane>${lane === "now" ? "Now" : "Next"}</span>${moves}</div><textarea class="wf-box wf-title" name="${`title${n}`}" rows="1" aria-label="${`The title of task ${n}`}" maxlength="${String(PLAN_TITLE_MAX)}" autocomplete="off" placeholder="One line that says what is then different"${dis}></textarea><div class="gp__f"><div><label for="${`wg-r${n}`}">Repository</label><select class="select" id="${`wg-r${n}`}" name="${`repository${n}`}"${dis}>${members.map((m, i) => html`<option value="${m}"${i === 0 ? html` selected` : null}>${memberRepo(m).repo}</option>`)}</select></div><div><span>${GOAL_WORDS.needs}</span><span class="gp__n" role="group" aria-label="${`What task ${n} needs`}">${needs}</span></div></div><details class="wf-fold"${fold}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${GOAL_WORDS.text}</b><span>${GOAL_WORDS.textSub}</span></summary><div class="wf-fold__b"><textarea class="wf-compose__t wf-box wf-grow wf-grow--4" name="${`text${n}`}" rows="5" aria-label="${`The text of task ${n}`}" maxlength="${String(PLAN_TEXT_MAX)}"${dis}></textarea><p class="wf-hint">${GOAL_WORDS.textHint}</p></div></details></li>`;
}

/** What the automation that works on them has set: who, its review, its follow-ups and who merges. */
function ownHtml(g, view) {
  const a = g.automation;
  if (a === null) return null;
  const who = html`<span><a class="link" href="${hrefTo(view, "trigger", { index: a.index }) ?? "#"}">${automationName(a)}</a>, ${a.drives ? `the automation ${g.project.id}'s drive would start` : `the automation its label ${a.labels.join(" or ")} starts`}</span>`;
  const review = a.review === null ? "none: no second agent reads the change" : `${a.review.flow ?? "review"}, ${a.grant?.mode === "merge" ? "before it merges" : "under its merge grant"}${a.review.maxCostUsd ? `, up to $${a.review.maxCostUsd} each` : ""}`;
  const follow = a.follow === null ? "none: it keeps no session" : a.follow.mode === "on" ? `on, at most ${a.follow.maxItemMicros === null ? followUpTriesText(a.follow.maxTries) : followUpTriesText(a.follow.maxTries).replace(/ a task$/, ` and $${(a.follow.maxItemMicros / 1e6).toFixed(2)} a task`)}` : a.follow.mode === "shadow" ? "in shadow: what they would send is recorded" : "off";
  const merging = a.merge === "gate" ? "its merge grant's, once every condition holds" : a.merge === "job" ? "its agent may merge, through the forge's checks" : a.grant !== null ? "a person's: its merge grant is in shadow" : "a person's: it holds no merge grant";
  return html`${props([["Who works on each, once started", who], ["Its review", review], ["Its follow-ups", follow], ["Merging", merging]])}<p class="wf-hint">${GOAL_WORDS.ownHint}</p>`;
}

/** Which of a goal's tasks go into Now by themselves later, in the card's words; the script says the same as rows come and go. */
const movingWords = (next) => (next.length === 0 ? "the next of the plan goes into Now by itself" : next.length === 1 ? `${next[0]} goes into Now by itself` : `${next.slice(0, -1).join(", ")} and then ${next.at(-1)} go into Now by themselves`);

/** What happens when they are created (`p-wg-review`), for `count` tasks. */
function reviewHtml(g, view, count) {
  const lanes = goalLanesOf(count, g.now);
  const now = lanes.map((l, i) => (l === "now" ? i + 1 : null)).filter(Boolean);
  const next = lanes.map((l, i) => (l === "next" ? i + 1 : null)).filter(Boolean);
  const until = dayWords(g.at + 30 * 86_400_000);
  const a = g.automation;
  const starts = g.drive
    ? html`<b>Drive starts each by itself</b> once it is in Now and what it needs has closed, one at each update of the roadmap, with ${automationName(a)}. No label is added.`
    : a === null
      ? html`<b>Nothing starts by itself:</b> no automation here starts on a label, so each says that none takes it yet.`
      : html`<b>Nothing starts by itself:</b> ${g.project.id}'s drive is ${g.project.roadmap?.mode === "drive" ? "in shadow" : "not on"}. Each task says how to start it: with its label, ${a.labels.join(" or ")}.`;
  return html`<section class="wf-next2" id="p-wg-review" aria-label="What happens when you create them"><h3 class="wf-h3">${GOAL_WORDS.reviewHead}</h3><ol class="wf-flow">${step(1, "issue", html`pi-dispatch opens <b><span data-goal-count>${String(count)}</span> issues</b> with the texts you read here, one after the other, and links what waits on what.`)}${step(2, "flag", now.length === 0 ? html`Every task goes into <b>Next</b>, in order: Now is full, as your own moves.` : html`<span data-goal-into-now>${now.length === 1 ? "Task" : "Tasks"} ${numbersWords(now)} ${now.length === 1 ? "goes" : "go"}</span> into <b>Now</b><span data-goal-into-next${next.length === 0 ? html` hidden` : null}>, <span data-goal-into-next-n>${numbersWords(next)}</span> into <b>Next</b></span>, as your own moves.`)}${step(3, "bolt", starts)}${step(4, "chev-r", html`When one closes and Now has room, <b><span data-goal-moving>${movingWords(next)}</span></b>: until ${until}, or until you close the plan.`)}</ol>${ownHtml(g, view)}</section>`;
}

/** What stands in the form's place, where a goal cannot be made for the project, or null where it can. */
function goalInstead(g, view) {
  const p = g.project.id;
  const settings = html`${ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: `Open ${p}'s Settings`, href: hrefTo(view, "project", { id: p }) ?? `/projects/${encodeURIComponent(p)}/settings` })}`;
  if (g.members.length === 0) return tile("Nowhere to open an issue", `${p} has no repository on a forge. A goal's issues go to its repositories: add one to it first, or add one task at a time on a folder.`, { fix: true, acts: settings });
  if (g.keeper === "off") return tile("The project has no roadmap", GOAL_REFUSALS.off(p).replace(/^./, (c) => c.toUpperCase()), { fix: true, acts: settings });
  if (g.keeper === "none" || g.keeper === "switched-off" || g.keeper === "unread") {
    const keeperAt = g.keeperIndex === null || g.keeperIndex === undefined ? null : hrefTo(view, "trigger", { index: g.keeperIndex });
    return tile("No machine keeps its roadmap", GOAL_REFUSALS[g.keeper](p).replace(/^./, (c) => c.toUpperCase()), { fix: true, acts: keeperAt === null ? null : ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open the automation", href: keeperAt }) });
  }
  if (g.grant) return tile("Its merge grant would leave every task to you", html`${GOAL_REFUSALS.grant(automationName(g.automation)).replace(/author-not-writer/, "")}`, { fix: true, acts: ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open its Merging", href: hrefTo(view, "trigger-merging", { index: g.automation.index }) ?? "#" }) });
  return null;
}

/**
 * The goal's form inside New task's dialog, or what stands in its place. `pick` is New task's project pill, `instead` what New task
 * draws where there is no form for a task either (a read-only console, no project).
 */
export function goalForm(view, { pick = goalPick(view) } = {}) {
  const g = view.data?.goal ?? null;
  if (g === null || g.unread) return tile("Not known now", "Where a goal may go could not be read. Reload to try again.", { fix: true });
  if (g.project === null) return html`${pick}${tile("Pick a project", "A goal is for one project with a roadmap: its issues go to that project's repositories and its places are on that project's roadmap.")}`;
  const instead = goalInstead(g, view);
  if (instead !== null) return html`${pick}${instead}`;
  const count = rowsShown(view);
  const lanes = goalLanesOf(PLAN_TASKS_MAX, g.now);
  const rows = Array.from({ length: PLAN_TASKS_MAX }, (_, i) => taskRow(g, i + 1, i < count, lanes[i]));
  const assistant = g.chat ? html`<div class="tk__acts"><a class="btn btn--sm" href="${hrefTo(view, "chat") ?? "/chat"}" data-chat-say="${`${GOAL_WORDS.assistantLead}project ${g.project.id}. `}" data-chat-say-field="wg-goal">${ui.icon("comment", { size: "sm" })}${GOAL_WORDS.assistant}</a></div>` : null;
  const more = count >= PLAN_TASKS_MAX ? null : hrefTo(view, "task-new", { goal: "1", project: g.project.id, tasks: String(count + 1) });
  const states = [
    g.now.count !== null && g.now.count >= g.now.limit ? tile(GOAL_WORDS.fullTitle, GOAL_WORDS.fullText) : null,
    needsMayBeText(g.members) ? tile(GOAL_WORDS.textTitle, GOAL_WORDS.textText) : null,
    g.automation === null ? tile(GOAL_WORDS.noneTitle, GOAL_WORDS.noneText, { acts: ui.btn({ kind: ["sm", "ghost"], icon: "plus", label: "New automation", href: hrefTo(view, "trigger-add") ?? "/automation/triggers/new" }) }) : null,
    g.drive ? tile(GOAL_WORDS.driveTitle, `With ${g.project.id}'s real starts on, drive starts each task once it is in Now and what it needs has closed, one at each update of the roadmap, the later ones too. A task in Now that still waits says for what. Its preview says up to how much.`, { run: true }) : null,
  ].filter(Boolean);
  const foot = g.drive ? "Creating them is free; drive then starts each once it is in Now and what it needs has closed. Its preview names up to how much." : GOAL_WORDS.footFree;
  return html`<form class="wf-dlg__form" data-action="plan-create" data-goal autocomplete="off"><button type="submit" data-enter hidden></button><input type="hidden" name="project" value="${g.project.id}"><div class="wf-dlg__cols"><section class="wf-dlg__in" aria-label="The goal"><h3 class="wf-h3">${GOAL_WORDS.goalHead}</h3><textarea class="wf-compose__t wf-box" id="wg-goal" name="goal" rows="4" aria-label="The goal" maxlength="600" placeholder="${GOAL_WORDS.goalFor}"></textarea>${pick}<div class="field"><label for="wg-by">${GOAL_WORDS.by}</label><input class="input" id="wg-by" name="by" type="date"></div>${assistant}<p class="wf-hint">${g.chat ? GOAL_WORDS.hintAssistant(g.project.id) : GOAL_WORDS.hintHand}</p>${placeHtml(g, count)}</section><section class="wf-dlg__draft" id="p-wg-plan" aria-label="Its tasks"><h3 class="wf-h3">${GOAL_WORDS.tasksHead}</h3>${states}<ol class="gps">${rows}</ol><div class="tk__acts">${more === null ? null : html`<a class="btn btn--sm" href="${more}" data-goal-op="add">${ui.icon("plus", { size: "sm" })}${GOAL_WORDS.add}</a>`}<span class="tk__note"><span data-goal-count>${String(count)}</span> of ${String(PLAN_TASKS_MAX)} at most</span></div></section></div>${reviewHtml(g, view, count)}<div class="wf-dlg__f"><span class="muted">${foot}</span><a class="btn btn--sm btn--ghost" href="${hrefTo(view, "tasks") ?? "/tasks"}" data-new-task-drop>Cancel</a><button class="btn btn--primary" type="submit">${ui.icon("plus", { size: "sm" })}<span>Create <span data-goal-count>${String(count)}</span> issues</span></button></div></form>`;
}

/** The project as the card's pill, with its list inside: another one draws the form for it (the script keeps the words). */
export function goalPick(view) {
  const g = view.data?.goal ?? null;
  const projects = Array.isArray(g?.projects) ? g.projects : [];
  const chosen = g?.project?.id ?? "";
  return html`<label class="wf-pick">${ui.icon("folder", { size: "sm" })}Project <select class="wf-pick__s" data-goal-go="project" aria-label="Project">${chosen === "" ? html`<option value="" selected>pick one</option>` : null}${projects.map((p) => html`<option value="${p.id}"${p.id === chosen ? html` selected` : null}>${p.id}</option>`)}</select>${ui.icon("chev", { size: "sm" })}</label>`;
}

// ---- after Confirm: what became of each, and the plan's record ------------------------------------------------------------

/** A task's line of what became of it, its mark and what may follow it. */
function taskOutcome(view, plan, t, g) {
  const forge = FORGE_WORDS[memberRepo(t.member).kind];
  const repo = memberRepo(t.member).repo;
  const unknownNeed = (t.texted ?? []).some((k) => plan.tasks[k - 1]?.state !== "made");
  if (t.state === "made") {
    const where = t.lane === "now" ? "in Now" : t.lane === "next" ? "in Next" : "not placed: add it on the Roadmap by its number";
    const said = [unknownNeed ? `Its text names ${numbersWords(t.texted.filter((k) => plan.tasks[k - 1]?.state !== "made").map((k) => `task ${k}`))} by its title, since no link can name an issue nobody knows.` : null, (t.unlinked ?? []).length > 0 ? `Its link to ${numbersWords(t.unlinked.map((u) => `task ${u.n}`))} was not written${Number.isSafeInteger(t.unlinked[0].status) ? ` (${forge} answered ${t.unlinked[0].status})` : ""}: add it on ${forge}.` : null].filter(Boolean);
    return { mark: ui.mark("ready"), what: html`${refLink(view, t.ref)}, ${where}${said.length === 0 ? null : html`. ${said.join(" ")}`}`, acts: null };
  }
  if (t.state === "unknown") {
    const look = issuesHref(view, t.member);
    return {
      mark: ui.mark("fix"),
      what: html`<b>Not known whether it was made.</b> ${t.why === "host-stopped" ? "The machine that took it stopped before it said." : `${forge} did not answer in time${Number.isSafeInteger(t.status) ? ` (HTTP ${t.status})` : ""}.`} It is never asked again, so there are never two of one task.`,
      acts: html`${look === null ? null : ui.outLink({ href: look, label: html`Look on ${forge}`, btn: ["sm"] })}${ui.btn({ kind: ["sm", "ghost"], label: "Add it by its number", href: `${hrefTo(view, "project-roadmap", { id: plan.project }) ?? `/projects/${plan.project}/roadmap`}#rm-add-item` })}`,
    };
  }
  if (t.state === "refused") {
    const why = { "forge-refused": `the account may not open issues in ${repo}${Number.isSafeInteger(t.status) ? ` (HTTP ${t.status})` : ""}`, "no-credential": `the machine could not sign in on ${forge} for ${repo}`, "member-gone": `${repo} is no longer in ${plan.project}`, unrecorded: "the roadmap's audit file could not be written" }[t.why] ?? "it was refused";
    const again = canAct(view) && changesOffered(view) && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-task-again", hidden: [["project", plan.project], ["plan", plan.id], ["task", t.n, "int"]], label: "Try this one again", icon: "rerun" }) : null;
    return { mark: ui.mark("fix"), what: html`<b>Refused:</b> ${why}. Nothing was made.`, acts: again };
  }
  return { mark: ui.mark("run"), what: t.state === "taken" ? `Being opened on ${repo}` : `Waits its turn, after the one before it`, acts: null };
}

/** `p-wg-making`: what became of each task, as the plan holds it. */
function makingHtml(view, plan, g) {
  const titles = g?.titles ?? {};
  const counts = { made: 0, unknown: 0, refused: 0, waiting: 0 };
  for (const t of plan.tasks) counts[t.state === "made" ? "made" : t.state === "unknown" ? "unknown" : t.state === "refused" ? "refused" : "waiting"] += 1;
  const n = plan.tasks.length;
  const parts = [counts.unknown > 0 ? `${counts.unknown} not known` : null, counts.refused > 0 ? `${counts.refused} refused` : null, counts.waiting > 0 ? `${counts.waiting} to make` : null].filter(Boolean);
  const say = html`<b>${counts.made} of ${n} made</b>${parts.length === 0 ? "." : html`, ${parts.join(", ")}.`}${plan.state === "open" && counts.made > 0 && counts.made < n ? html` The plan is open with the ${counts.made === 1 ? "one" : counts.made === 2 ? "two" : String(counts.made)} it has.` : null}`;
  const rows = plan.tasks.map((t) => {
    const o = taskOutcome(view, plan, t, g);
    const title = t.title ?? (t.ref ? titles[itemOf(t.ref)] : null) ?? (t.ref ? short(t.ref) : `Task ${t.n}`);
    return html`<tr><td>${o.mark}</td><td><span class="wt__t">${String(t.n)}. ${title}<small>${memberRepo(t.member).repo}</small></span></td><td>${o.what}</td><td>${o.acts}</td></tr>`;
  });
  return html`<div class="wf-card" id="p-wg-making"><div class="wf-card__h"><h2>${GOAL_WORDS.makingTitle}</h2><span class="wf-card__sub">${STATE_WORDS[plan.state]}</span></div><p class="wf-say"><span>${say}</span></p><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Task</th><th scope="col">What became of it</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table></div><p class="wf-sys__l">${GOAL_WORDS.makingSay}</p></div>`;
}

/** Where a plan's issue stands and what comes of it now, for the record's table. */
function whereNow(view, plan, t, ctx) {
  const lane = ctx.lanes.get(t.ref) ?? null;
  const tag = (word) => html`<span class="wf-tag">${word}</span>`;
  const needs = t.needs.map((k) => plan.tasks[k - 1]).filter((need) => need?.state === "made" && !need.closedAt).map((need) => short(need.ref));
  const needsWords = needs.length === 0 ? "" : ` It needs ${numbersWords(needs)}, which ${needs.length === 1 ? "is" : "are"} not closed.`;
  if (t.closedAt) return { where: ui.badge("ok", "Done", { icon: "done" }), now: `closed ${dayTime(Date.parse(t.closedAt))}` };
  // Read before it is said not to be started: a task a person or drive started is said as started, with its pull request.
  const work = ctx.work?.[t.ref];
  if (work?.unread) return { where: tag(lane === "now" ? "Now" : lane === "next" ? "Next" : "Off the lanes"), now: "Not known whether it started: its record could not be read." };
  const record = work?.record ?? null;
  const runs = Array.isArray(record?.runs) ? record.runs.length : 0;
  if (runs > 0 || record?.pr) {
    const pr = record?.pr ? `its pull request #${record.pr.number} is ${record.pr.state === "merged" ? "merged" : record.pr.state === "closed" ? "closed" : "open"}` : null;
    return { where: tag(lane === "now" ? "Now" : lane === "next" ? "Next" : "Off the lanes"), now: `Started: ${runs === 1 ? "1 run" : `${runs} runs`}${pr === null ? "" : `, and ${pr}`}.` };
  }
  if (lane === "now") return { where: tag("Now"), now: ctx.drive ? `Drive starts it once what it needs has closed.${needsWords}` : `${needs.length === 0 ? "Not started." : `Not started.${needsWords} Once ${needs.length === 1 ? "it has" : "they have"} closed,`} ${needs.length === 0 ? "Start" : "start"} it with the label ${ctx.label ?? "of the automation that takes it"}.` };
  if (lane === "next") return { where: tag("Next"), now: plan.state === "open" ? `Goes into Now by itself when the next one of the plan closes.${needsWords}` : `In Next: moving it is yours.${needsWords}` };
  if (lane === "later" || lane === "notPlanned") return { where: tag(lane === "later" ? "Later" : "Not planned"), now: "A person moved it there, so the plan passes it over." };
  return { where: tag("Off the lanes"), now: "Not on the roadmap: add it there by its number." };
}

/** `p-wg-record`: the plan's record, as an operator reads it, with Close plan. */
export function planRecordHtml(view, plan, { g = null, lanes = new Map(), drive = false, label = null, id = "p-wg-record", title = GOAL_WORDS.recordTitle, sub = null, roadmapLink = true } = {}) {
  const c = planCounts(plan);
  const at = Date.parse(plan.at);
  const titles = g?.titles ?? view.data?.workTitles?.titles ?? {};
  const state = ui.badge(STATE_TONES[plan.state], plan.state === "closed" && plan.closedBy === null ? "Closed by itself" : STATE_WORDS[plan.state], { icon: plan.state === "done" ? "done" : plan.state === "open" ? "running" : null });
  const moved = plan.moved.length === 0 ? null : plan.moved.map((m) => `${short(m.ref)} into Now, ${dayTime(Date.parse(m.at))}`).join("; ");
  const ended = plan.state === "closed" ? (plan.closedBy ? `by ${plan.closedBy}, ${dayTime(Date.parse(plan.endedAt))}` : `by itself after 30 days, ${dayWords(Date.parse(plan.endedAt))}`) : plan.state === "done" ? `every issue of it closed, the last ${dayWords(Date.parse(plan.endedAt))}` : null;
  const rows = plan.tasks.filter((t) => t.state === "made").map((t) => {
    const w = whereNow(view, plan, t, { lanes, drive, label, work: g?.work ?? null });
    const title = titles[itemOf(t.ref)] ?? null;
    const open = issuesHref(view, t.member, Number(/#([0-9]+)$/.exec(t.ref)?.[1]));
    const forge = FORGE_WORDS[memberRepo(t.member).kind];
    return html`<tr><td>${t.closedAt ? ui.mark("ready") : ui.mark()}</td><td><span class="wt__t">${refLink(view, t.ref)}${title === null ? null : html` ${title}`}</span></td><td>${w.where}</td><td>${w.now}</td><td>${!t.closedAt && lanes.get(t.ref) === "now" && !drive && open !== null ? ui.outLink({ href: open, label: html`Open it on ${forge}`, btn: ["sm", "ghost"] }) : null}</td></tr>`;
  });
  const act = canAct(view) && changesOffered(view);
  const acts = html`<div class="tk__acts">${roadmapLink ? ui.btn({ kind: ["sm"], icon: "flag", label: `Open ${plan.project}'s roadmap`, href: hrefTo(view, "project-roadmap", { id: plan.project }) ?? `/projects/${plan.project}/roadmap` }) : ui.btn({ kind: ["sm"], icon: "chev-r", label: "Open the plan", href: hrefTo(view, "task-new", { goal: "1", project: plan.project, plan: plan.id }) ?? `/tasks/new?goal=1&project=${plan.project}&plan=${plan.id}` })}${act && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-close", hidden: [["project", plan.project], ["plan", plan.id]], label: "Close plan", kind: ["sm", "ghost"] }) : null}</div>`;
  return html`<div class="wf-card" id="${id}"><div class="wf-card__h"><h2>${title}</h2><span class="wf-card__sub">${sub ?? `on ${plan.project}'s Roadmap, and here`}</span></div><p class="gps__goal">${plan.goal}</p>${pbar(c.done, c.tasks)}${props([["State", state], ["Project", ui.ptag(plan.project)], plan.by ? ["By", dayWords(Date.parse(plan.by))] : null, ["Confirmed", html`by ${plan.who.by}, ${exactTimeHtml(at)}${plan.who.via === "chat" ? ", through the Assistant" : ""}`], plan.state === "open" ? ["Keeps moving", `until ${dayWords(planUntil(plan))} at the latest`] : null, ended === null ? null : [plan.state === "done" ? "Done" : "Closed", ended], moved === null ? null : ["Moved by itself", moved]])}${rows.length === 0 ? null : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Task</th><th scope="col">Where it is</th><th scope="col">What now</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table></div>`}${acts}</div>`;
}

/** Lanes of the roadmap's read, by reference. */
export const lanesOf = (read) => {
  const out = new Map();
  for (const [lane, list] of Object.entries(read?.current?.roadmap?.lanes ?? {})) for (const e of Array.isArray(list) ? list : []) out.set(typeof e === "string" ? e : e?.ref, lane);
  return out;
};

/**
 * The page's one live panel on a plan's address (`p-wn-next`): what became of each task while it is made, and the plan's record,
 * as the host has written them. A plan this read did not find says so, never that nothing was made.
 */
export function goalAfter(view) {
  const g = view.data?.goal ?? null;
  if (g === null || g.planUnread) return tile("Not known now", "What became of this plan could not be read. The next refresh tries again.", { fix: true });
  if (g.plan === null) return tile("No such plan", "This project keeps no plan by that name now: a plan is kept 30 days after it ended. Its issues, if any were made, are on their forge and on the Roadmap.", { acts: ui.btn({ kind: ["sm"], label: "New goal", href: hrefTo(view, "task-new", { goal: "1", project: g.project?.id ?? null }) ?? "/tasks/new?goal=1" }) });
  const plan = tidiedPlan(g.plan, g.at) ?? g.plan;
  if (plan.state === "asked") return tile("Waiting for a machine", html`The machine that keeps ${plan.project}'s roadmap takes it within 15 minutes, or nothing is made. Nothing is made before then.`, { run: true });
  if (plan.state === "expired") return tile("No machine took it", html`No machine that keeps ${plan.project}'s roadmap answered within 15 minutes. Nothing was made. Its words are not kept: write the goal again once that machine runs.`, { fix: true, acts: ui.btn({ kind: ["sm", "ghost"], icon: "fleet", label: "Open Fleet", href: hrefTo(view, "fleet") ?? "/fleet" }) });
  const settled = plan.tasks.every((t) => t.state === "made");
  const label = g.automation === null ? null : g.automation.labels.join(" or ");
  return html`<div class="wf-stack">${settled && plan.state !== "making" ? null : makingHtml(view, plan, g)}${plan.state === "making" ? null : planRecordHtml(view, plan, { g, lanes: g.lanes ?? new Map(), drive: g.drive, label })}</div>`;
}

// ---- on the Roadmap ----------------------------------------------------------------------------------------------------------

/** The plans a Roadmap draws: the open ones and those that ended in the last 30 days, newest first. */
const shownPlans = (m) => (Array.isArray(m?.read?.plans) ? m.read.plans : []).filter((p) => !["asked", "expired"].includes(p.state));

/** Whether `ref` was placed by a plan the Roadmap read holds: its mark, "from a plan", for every role. */
export function fromPlanTag(read, ref) {
  const plans = Array.isArray(read?.plans) ? read.plans : [];
  if (!plans.some((p) => !PLAN_ENDED.includes(p.state) && p.tasks.some((t) => t.ref === ref))) return null;
  return html`<span class="wf-tag" title="${GOAL_WORDS.fromPlanTitle}">${ui.icon("layers", { size: "sm" })}${GOAL_WORDS.fromPlan}</span>`;
}

/** A viewer's plan (`p-wg-viewer`): its state, its counts and its references with their lanes; never a word of it. */
function viewerPlanHtml(plan, lanes) {
  const c = planCounts(plan);
  const said = plan.state === "open" ? `A plan of ${plan.project} is open:` : plan.state === "done" ? `A plan of ${plan.project} is done:` : `A plan of ${plan.project} is closed:`;
  const items = planIssues(plan).map((i) => html`<li><span class="tk__ref">${short(i.ref)}</span><span>${i.closedAt ? "Done" : { now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" }[lanes.get(i.ref)] ?? "Off the lanes"}</span></li>`);
  return html`<p class="wf-say"><span><b>${said}</b> ${c.done} of its ${c.tasks} tasks ${c.done === 1 ? "is" : "are"} done.</span></p><ul class="wf-att">${items}</ul>`;
}

/**
 * `p-wrm-plan`, the WorkRoadmapCalm card's: each plan of the project in short, the newest first, for an operator its words and
 * Close plan, for a viewer and an agent its state, counts and references alone. Nothing where the project has none.
 */
export function roadmapPlans(view, m) {
  const plans = shownPlans(m);
  if (plans.length === 0) return null;
  const lanes = lanesOf(m.read);
  const operator = view.role === "operator";
  const drive = m.settings?.mode === "drive" && m.read?.drive?.real?.on === true && !m.read?.drive?.stopped;
  return html`${plans.map((plan) => {
    if (!operator) return html`<div class="wf-card" id="${`p-wg-viewer-${plan.id}`}"><div class="wf-card__h"><h2>${GOAL_WORDS.rmTitle}</h2><span class="wf-card__sub">${STATE_WORDS[plan.state]}</span></div>${viewerPlanHtml(plan, lanes)}<p class="wf-sys__l">${GOAL_WORDS.viewerFoot}</p></div>`;
    const issues = planIssues(plan).filter((i) => !i.closedAt);
    const inNow = issues.filter((i) => lanes.get(i.ref) === "now").map((i) => short(i.ref));
    const next = issues.filter((i) => lanes.get(i.ref) === "next").map((i) => short(i.ref));
    const c = planCounts(plan);
    const started = drive ? "Drive starts each once it is in Now and what it needs has closed." : m.settings?.mode === "drive" ? "Drive is in shadow, so start one with its label." : "Nothing of it starts by itself: start one with its label.";
    const acts = html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: "Open the plan", href: hrefTo(view, "task-new", { goal: "1", project: plan.project, plan: plan.id }) ?? `/tasks/new?goal=1&project=${plan.project}&plan=${plan.id}` })}${canAct(view) && changesOffered(view) && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-close", hidden: [["project", plan.project], ["plan", plan.id]], label: "Close plan", kind: ["sm", "ghost"] }) : null}</div>`;
    return html`<div class="wf-card" id="${`p-wrm-plan-${plan.id}`}"><div class="wf-card__h"><h2>${GOAL_WORDS.rmTitle}</h2><span class="wf-card__sub">${GOAL_WORDS.rmSub}</span></div><p class="gps__goal">${plan.goal}</p>${pbar(c.done, c.tasks)}${props([["State", ui.badge(STATE_TONES[plan.state], STATE_WORDS[plan.state], { icon: plan.state === "done" ? "done" : plan.state === "open" ? "running" : null })], ["Confirmed", html`by ${plan.who.by}, ${exactTimeHtml(Date.parse(plan.at))}`], plan.by ? ["By", dayWords(Date.parse(plan.by))] : null, plan.state === "open" ? ["Keeps moving", `until ${dayWords(planUntil(plan))} at the latest`] : null, inNow.length === 0 ? null : ["In Now", inNow.join(", ")], next.length === 0 || plan.state !== "open" ? null : ["Moves into Now next", `${next.join(", then ")}, as one of the plan closes`]])}${plan.state === "open" ? html`<p class="wf-say"><span>${c.done === 0 ? html`<b>Nothing of it has closed.</b> ` : null}${started}</span></p>` : null}${acts}<p class="wf-sys__l">${GOAL_WORDS.rmFoot}</p></div>`;
  })}`;
}
