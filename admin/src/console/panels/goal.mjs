/**
 * New task, as a goal (issue #1707, the WorkGoalTasksCalm card): the goal in a person's words for one project, its tasks in order, and what happens, all on the page's second tab
 * (`/tasks/new?goal=1`); then, at the same address with its plan (`&plan=`), what became of each and the plan's record, with Close plan. And the plan in short on the project's Roadmap
 * (WorkRoadmapCalm `p-wrm-plan`), with the mark "from a plan" on each item it placed.
 *
 *   p-wgn-goal   the goal, its project, its day and pi's draft of its tasks;   p-wgn-tasks  its tasks: the order as it follows from what needs what, and a line each;
 *   p-wgn-next   what happens, and what is set for them;                       p-wgn-foot   its buttons;
 *   p-wgn-making  what became of each, as the host goes;                        p-wgn-record  the plan's record, with Close plan;
 *   p-wgn-viewer  the plan as a viewer reads it, on the Roadmap.
 *
 * THE FORM IS DRAWN ONCE AND NEVER SWAPPED, as New task's is: nothing a machine does replaces a field a person is writing in. Its eight task rows are all drawn, those past the ones shown
 * hidden and left out of what is sent, so Add a task and Take out are the browser script's; with no script, a task's pencil still opens its fields, and Add a task is an address that draws one
 * more row. What the form says of its tasks is one function's (goal-said.mjs), here and in the script.
 *
 * WHAT THE PAGE SAYS IS THE PLAN'S, as the host wrote it: the console reaches no forge, so it never says an issue was made that the plan does not hold. A viewer reads a plan as its state, its
 * counts and its references with their lanes, never the goal's words, its date, a title or a text, and no button. An agent's read of the Roadmap holds no plan's words either.
 */
import { followUpTriesText } from "../../follow-up-words.mjs";
import { capitalised, stopped } from "../../words.mjs";
import { PLAN_ENDED, PLAN_GOAL_MAX, PLAN_MOVING_MS, PLAN_TASKS_MAX, PLAN_TEXT_MAX, PLAN_TITLE_MAX, planCounts, planIssues, planUntil, tidiedPlan } from "@edgehero/pi-dispatch/goal-plan";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { workItemOf } from "@edgehero/pi-dispatch/work-record";
import { GOAL_REFUSALS, automationName, goalTaskMostMicros, needsMayBeText, numbersWords } from "../../goal-view.mjs";
import { FORGE_WORDS, goalsForNew } from "../../new-task-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { GOAL_UNTITLED, goalSaid } from "../goal-said.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { startButton } from "../task-start-part.mjs";
import { canAct, changesOffered, exactTimeHtml } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { hrefTo } from "./overview.mjs";
import { area, ptag, wcard } from "./new-task.mjs";
import { planDraftAskForm, planDraftHint, planDraftNotes, planDraftOffer, planDraftShown } from "./plan-draft.mjs";
import { tile } from "./task-draft.mjs";
import { goalSameHold } from "./same-tasks.mjs";
import { picturesPart } from "./task-pictures.mjs";

/** The card's own words, for the ledger, the docs and the tests. */
export const GOAL_WORDS = Object.freeze({
  goalHead: "What should be true at the end?",
  ofGone: "The goal you came from is not there any more, so these tasks are for none.",
  goalFor: "What should be true when it is done, in a sentence or a few.",
  by: "By",
  pick: "A goal is for one project with a roadmap: its issues go to that project's repositories, and its places are on that project's roadmap.",
  tasksHead: "Its tasks", order: "In which order", titleFor: "One line that says what is then different",
  needs: "Needs, first",
  nothingBefore: "nothing before it",
  text: "Its text",
  textHint: "It opens as the issue's text, as it stands here.",
  add: "Add a task",
  next: "What happens",
  newGoal: "a new one", aimHint: "Pick one of your goals, and these tasks belong to it: no new goal is made.",
  noHelp: "no other goal", helpsHint: "This goal is then one of the things that goal still needs.",
  ownHint: "Its review, its follow-ups and its merging are the automation's own, and hold for every task it takes: change them there.",
  footFree: "Making them costs nothing.",
  footDrive: "Making them costs nothing. What starts by itself does.",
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
  textTitle: "What waits on what",
  textText: "Which task waits on which stands in the issue's own text, \"Needs #12\": on GitLab and Azure DevOps until their labs have measured their links (#1661, #1253), on GitHub for an issue of another repository until the GitHub App's token is measured there, and always between two forges. In one GitHub repository, and on Forgejo, it is a blocked-by link. Drive reads both.",
  noneTitle: "No automation for it",
  noneText: "No automation here starts on a label. The issues are made and placed all the same, and each says that no automation takes it yet.",
});

const STATE_WORDS = Object.freeze({ asked: "Waiting for a machine", making: "Being made", open: "Open", done: "Done", closed: "Closed", expired: "No machine took it" });
const STATE_TONES = Object.freeze({ asked: "idle", making: "running", open: "running", done: "ok", closed: "idle", expired: "attention" });

const short = (ref) => /([^/:#!]+[#!][0-9]+)$/.exec(String(ref ?? ""))?.[1] ?? String(ref ?? "");
const dayWords = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayTime = (ms) => `${dayWords(ms)}, ${new Date(ms).toISOString().slice(11, 16)} UTC`;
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

// ---- the form ------------------------------------------------------------------------------------------------------------------

/** How many rows the form shows at first: pi's, else the address's `tasks`, else one, at most 8. */
const rowsShown = (view, drafted) => Math.min(PLAN_TASKS_MAX, Math.max(1, drafted?.tasks.length ?? 1, Number.isSafeInteger(view.query?.tasks) ? view.query.tasks : 1));
const repoOf = (member) => memberRepo(member).repo;
const roomIn = (now) => Math.max(0, now.limit - (now.count ?? 0));

/** What the words of the form follow from and no person changes there (goal-said.mjs), for the server and the browser script alike. */
export const goalFacts = (g) => ({ room: roomIn(g.now), now: g.now.count ?? undefined, limit: g.now.limit, today: new Date(g.at).toISOString().slice(0, 10), drive: g.drive && g.automation !== null, labels: g.automation?.labels, review: Boolean(g.automation?.review), merge: g.automation?.merge ?? undefined, most: goalTaskMostMicros(g.automation) ?? undefined });

/** The order as it follows from what needs what: tasks above each other can run at the same time, and it ends at the day. The browser script draws it again as they change. */
const orderHtml = (order) => html`<ol class="ord" aria-label="${GOAL_WORDS.order}" data-goal-order${order === null ? html` hidden` : null}>${order === null ? null : html`${order.columns.map((column) => html`<li>${column.map((t) => html`<span><b>${String(t.n)}</b>${t.title}</span>`)}</li>`)}${order.end === null ? null : html`<li class="${order.end.late ? "ord-e ord-e--late" : "ord-e"}"><span>${ui.icon("flag", { size: "sm" })}<b>${order.end.day}</b>${order.end.say}</span></li>`}`}</ol>`;

/** One task of the form: its line, and its fields, which its pencil opens. One past those shown is hidden and left out of what is sent until Add a task shows it. */
function taskRow(g, n, task, said, open) {
  const dis = task === null ? html` disabled` : null;
  const members = g.members;
  const title = task?.title ?? "";
  const called = title === "" ? GOAL_UNTITLED : title;
  const id = (what) => `wgn-${what}${n}`;
  const needs = n === 1 ? html`<span class="muted">${GOAL_WORDS.nothingBefore}</span>` : Array.from({ length: n - 1 }, (_, i) => html`<label class="field__check"><input type="checkbox" name="${`needs${n}-${i + 1}`}" aria-label="${`Task ${n} needs task ${i + 1}`}"${task?.needs?.includes(i + 1) ? html` checked` : null}${dis}> ${i + 1}</label>`);
  const move = (op, word) => html`<button type="button"${op === "up" ? html` class="gtk-up"` : null} data-goal-op="${op}" aria-label="${`${word}: task ${n}`}" title="${word}" hidden>${ui.icon("chev", { size: "sm" })}</button>`;
  return html`<li data-goal-task="${String(n)}"${task?.days === undefined ? null : html` data-days="${String(task.days)}"`}${task === null ? html` hidden` : null}><div class="gtk-r"><span class="gtk-n">${String(n)}</span><span class="gtk-t"><b data-goal-title>${called}</b><small data-goal-small>${said?.small ?? repoOf(members[0])}</small></span><span class="gtk-p" data-goal-lane>${said?.lane ?? "Next"}</span><span class="gtk-b">${move("up", "Up")}${move("down", "Down")}</span></div><details class="gtk-d"${open ? html` open` : null}><summary aria-label="${`Read and change task ${n}`}" title="Read and change">${ui.icon("edit", { size: "sm" })}</summary><div class="gtk-e">${area({ label: "Title", name: `title${n}`, value: title, rows: 1, wide: false, cls: " nt-t wf-grow", hint: GOAL_WORDS.titleFor, attrs: html` maxlength="${String(PLAN_TITLE_MAX)}" autocomplete="off"${dis}` })}<div class="field"><label for="${id("repository")}">Repository</label><select class="select" id="${id("repository")}" name="${`repository${n}`}"${dis}>${members.map((m, i) => html`<option value="${m}"${(task?.member ?? members[0]) === m ? html` selected` : null}>${repoOf(m)}</option>`)}</select></div>${area({ label: GOAL_WORDS.text, name: `text${n}`, value: task?.text ?? "", rows: 4, cls: " wf-grow wf-grow--4", hint: GOAL_WORDS.textHint, attrs: html` maxlength="${String(PLAN_TEXT_MAX)}"${dis}` })}${picturesPart(`pictures${n}`)}${["use", "back"].map((what) => html`<input type="hidden" name="${`${what}${n}`}" data-type="${`goal-${what}`}"${dis}>`)}<div class="field"><span>${GOAL_WORDS.needs}</span><div class="nt-r" role="group" aria-label="${`What task ${n} needs`}">${needs}</div></div><div class="tk__acts"><button class="btn btn--sm" type="button" data-goal-op="done" hidden>Done</button><button class="btn btn--sm btn--ghost" type="button" data-goal-op="out" hidden>${ui.icon("cancel", { size: "sm" })}Take out</button></div></div></details></li>`;
}

/** What is set for its tasks, a line each that opens on the rest of it. The goal lines are fields; the others are the automation's own, or the roadmap's. */
function setsHtml(g, view) {
  const { automation: a, project: { id: p } } = g;
  const until = dayWords(g.at + PLAN_MOVING_MS);
  const its = Array.isArray(view.data?.goals?.goals) ? goalsForNew(view.data.goals.goals, { project: g.project, labels: a?.labels ?? [] }) : null;
  const goals = its?.goals ?? [];
  const fit = goals.find((x) => x.id === its?.fit) ?? null;
  const nameOf = (x) => x.name ?? "a goal";
  // Issue #1724: the form that Plan its tasks opens has its goal picked, which a person may still change.
  const from = goals.find((x) => x.id === goalOfForm(view)?.id) ?? null;
  const pick = (name, label, first, value) => html`<select class="select" name="${name}" aria-label="${label}">${html`<option value="${first[0]}"${value === null ? html` selected` : null}>${first[1]}</option>`}${goals.map((x) => html`<option value="${x.id}"${x === value ? html` selected` : null}>${nameOf(x)}</option>`)}</select>`;
  const say = (...words) => html`${words.filter((w) => w !== null).map((w) => html`<p>${w}</p>`)}`;
  const works = a === null ? null : { name: "Who works on each", value: automationName(a), strong: true, body: say(
    html`<a class="link" href="${hrefTo(view, "trigger", { index: a.index }) ?? "#"}">Open this automation</a>: ${a.drives ? `the one ${p}'s drive would start` : `its label ${a.labels.join(" or ")} starts it`}.`,
    g.drive ? `With ${p}'s real starts on, drive starts each task once it is in Now and what it needs has closed, one at each update of the roadmap, the later ones too. A task in Now that still waits says for what.` : null, GOAL_WORDS.ownHint) };
  const review = a === null ? null : { name: "Its review", value: a.review === null ? "none" : a.review.maxCostUsd ? `up to $${a.review.maxCostUsd} each` : a.review.flow ?? "on", body: say(a.review === null ? "No second agent reads the change." : `${a.review.flow ?? "A review"} reads the change ${a.grant?.mode === "merge" ? "before it merges" : "under its merge grant"}.`) };
  const rounds = (n) => `${n} ${n === 1 ? "round" : "rounds"}`;
  const follow = a === null ? null : { name: "Its follow-ups", value: a.follow === null ? "none" : a.follow.mode === "on" ? `${rounds(a.follow.maxTries)}${a.follow.maxItemMicros === null ? "" : `, $${(a.follow.maxItemMicros / 1e6).toFixed(2)} a task`}` : a.follow.mode === "shadow" ? "in shadow" : "off", body: say(a.follow === null ? "It keeps no session, so nothing goes on in it." : a.follow.mode === "on" ? `At most ${followUpTriesText(a.follow.maxTries)}.` : a.follow.mode === "shadow" ? "What they would send is recorded, and nothing is sent." : "They are off.") };
  const merging = a === null ? null : { name: "Merging", value: a.merge === "gate" ? "by its merge grant" : a.merge === "job" ? "its agent may" : "yours", body: say(a.merge === "gate" ? "Its merge grant merges once every condition holds." : a.merge === "job" ? "Its agent may merge, through the forge's checks." : a.grant !== null ? "A person merges: its merge grant is in shadow." : "A person merges: it holds no merge grant.") };
  const room = { name: "Room in Now", value: g.now.count === null ? "not known" : roomIn(g.now) === 0 ? "full" : `${g.now.count} of ${g.now.limit} taken`, strong: g.now.count !== null && roomIn(g.now) === 0, body: say(`The first tasks go into Now while it has room, up to ${g.now.set ? `${p}'s own limit` : "its limit"} of ${g.now.limit}, and the rest into Next, in order, after what is there. Your Confirm is the say-so for these moves.`) };
  const waits = !needsMayBeText(g.members) ? null : { name: GOAL_WORDS.textTitle, value: "a link, or its text", body: say(GOAL_WORDS.textText) };
  return ui.setLines([works,
    goals.length === 0 ? null : { name: "Its goal", value: from === null ? GOAL_WORDS.newGoal : nameOf(from), strong: from !== null, of: "aim", body: html`${pick("aim", "Its goal", ["", GOAL_WORDS.newGoal], from)}<p>${GOAL_WORDS.aimHint}</p>` },
    goals.length === 0 ? null : { name: "Helps", value: fit === null ? GOAL_WORDS.noHelp : nameOf(fit), strong: fit !== null, of: "helps", when: "new-goal", body: html`${pick("helps", "Helps", ["none", GOAL_WORDS.noHelp], fit)}<p>${GOAL_WORDS.helpsHint}</p>` },
    review, follow, merging, room, waits,
    { name: "Keeps moving", value: `until ${until}`, body: say(`When one closes and Now has room, the next goes into Now by itself: until ${until}, or until you close the plan.`) },
  ]);
}

/** What stands in the form's place, where a goal cannot be made for the project, or null where it can. */
function goalInstead(g, view) {
  const p = g.project.id;
  const settings = html`${ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: `Open ${p}'s Settings`, href: hrefTo(view, "project", { id: p }) ?? `/projects/${encodeURIComponent(p)}/settings` })}`;
  if (g.members.length === 0) return tile("Nowhere to open an issue", `${p} has no repository on a forge. A goal's issues go to its repositories: add one to it first, or add one task at a time on a folder.`, { fix: true, acts: settings });
  if (g.keeper === "off") return tile("The project has no roadmap", stopped(GOAL_REFUSALS.off(p)), { fix: true, acts: settings });
  if (g.keeper === "none" || g.keeper === "switched-off" || g.keeper === "unread") {
    const keeperAt = g.keeperIndex === null || g.keeperIndex === undefined ? null : hrefTo(view, "trigger", { index: g.keeperIndex });
    // Issue #1724: with no automation to open, the way on is the roadmap's own page, which says how one is kept, or a task alone.
    const alone = html`${ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open its roadmap", href: hrefOf("project-roadmap", { id: p }) })}${ui.btn({ kind: ["sm", "ghost"], icon: "issue", label: "Add one task", href: hrefOf("task-new", { project: p }) })}`;
    return tile("No machine keeps its roadmap", capitalised(stopped(GOAL_REFUSALS[g.keeper](p))), { fix: true, acts: keeperAt === null ? alone : ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open the automation", href: keeperAt }) });
  }
  if (g.grant) return tile("Its merge grant would leave every task to you", stopped(GOAL_REFUSALS.grant(automationName(g.automation))), { fix: true, acts: ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open its Merging", href: hrefTo(view, "trigger-merging", { index: g.automation.index }) ?? "#" }) });
  return null;
}

/**
 * The goal's form on New task's page (the WorkGoalTasksCalm card), or what stands in its place. Every field of it is sent whether its line is open or not; the words that follow from them
 * are `goalSaid`'s, which the browser script says again as they change.
 */
/** The goal the form was opened from (issue #1724, Plan its tasks): its tasks are for it. Null for none, and for one that is gone. */
const goalOfForm = (view) => (typeof view.query?.of !== "string" || !Array.isArray(view.data?.goals?.goals) ? null : view.data.goals.goals.find((x) => x.id === view.query.of && x.ended === undefined && x.name !== null) ?? null);

export function goalForm(view) {
  const g = view.data?.goal ?? null;
  const alone = (body) => html`<div class="wf-card" id="p-wntc-instead">${body}</div>`;
  if (g === null || g.unread) return alone(tile("Not known now", "Where a goal may go could not be read. Reload to try again.", { fix: true }));
  if (g.project === null) return alone(html`<div class="nt-r">${goalPick(view)}</div>${tile("Pick a project", GOAL_WORDS.pick)}`);
  const instead = goalInstead(g, view);
  if (instead !== null) return alone(html`<div class="nt-r">${goalPick(view)}</div>${instead}`);
  const d = g.drafted?.draft?.project === g.project.id ? g.drafted.draft : null;
  const drafted = planDraftShown(g);
  const count = rowsShown(view, drafted);
  const tasks = Array.from({ length: count }, (_, i) => drafted?.tasks[i] ?? { title: "", member: g.members[0], needs: [], text: "" });
  const from = goalOfForm(view);
  const facts = goalFacts(g);
  const said = goalSaid(facts, tasks.map((t) => ({ title: t.title, repo: repoOf(t.member), needs: t.needs, days: t.days ?? null })), d?.day ?? from?.day ?? "");
  const rows = Array.from({ length: PLAN_TASKS_MAX }, (_, i) => taskRow(g, i + 1, tasks[i] ?? null, said.rows[i], drafted === null && (tasks[i] === undefined || i === 0)));
  const more = count >= PLAN_TASKS_MAX ? null : hrefTo(view, "task-new", { goal: "1", project: g.project.id, ...(from !== null && { of: from.id }), tasks: String(count + 1) });
  const day = html`<label class="nt-p nt-p--t">${ui.icon("clock", { size: "sm" })}<span>${GOAL_WORDS.by}</span><input type="date" name="by" min="${facts.today}" value="${d?.day ?? from?.day ?? ""}"></label>`;
  const goal = wcard({ id: "p-wgn-goal", title: GOAL_WORDS.goalHead, body: html`${area({ label: "The goal", name: "goal", value: d?.goal ?? from?.name ?? "", rows: 2, cls: " wf-grow", hint: GOAL_WORDS.goalFor, attrs: html` maxlength="${String(PLAN_GOAL_MAX)}"` })}<div class="nt-r">${goalPick(view)}${day}${planDraftOffer(g, view)}</div>${typeof view.query?.of === "string" && from === null ? html`<p class="wf-hint">${GOAL_WORDS.ofGone}</p>` : null}${planDraftHint(g, view)}` });
  const list = wcard({
    id: "p-wgn-tasks", title: GOAL_WORDS.tasksHead, sub: html`<span data-goal-count>${said.count}</span>`, end: html`<button class="link" type="button" data-goal-op="all" hidden>${said.texts}</button>`,
    body: html`${orderHtml(said.order)}<template data-goal-flag>${ui.icon("flag", { size: "sm" })}</template><ol class="gtk">${rows}</ol><p class="wf-sys__l" role="status" data-goal-tell hidden></p>${planDraftNotes(g)}<div class="tk__acts">${more === null ? null : html`<a class="btn btn--sm" href="${more}" data-goal-op="add">${ui.icon("plus", { size: "sm" })}${GOAL_WORDS.add}</a>`}</div>`,
  });
  const none = g.automation === null ? tile(GOAL_WORDS.noneTitle, GOAL_WORDS.noneText, { acts: ui.btn({ kind: ["sm"], icon: "plus", label: "New automation", href: hrefTo(view, "trigger-add") ?? "/automation/triggers/new" }) }) : null;
  const next = wcard({ id: "p-wgn-next", title: GOAL_WORDS.next, body: html`<div data-goal-steps>${ui.stepList(said.steps)}</div>${none}${setsHtml(g, view)}` });
  return html`${planDraftAskForm(g, view)}<form class="wf-stack" data-action="plan-create" data-goal${from === null ? null : html` data-goal-of="${from.id}"`} data-goal-facts="${JSON.stringify(facts)}"${drafted === null ? null : html` data-goal-draft="${drafted.id}"`} autocomplete="off"><button type="submit" data-enter hidden></button><input type="hidden" name="project" value="${g.project.id}"><div class="nt"><div class="nt-l">${goal}${list}${goalSameHold()}</div>${next}</div><div class="nt-foot" id="p-wgn-foot"><span class="nt-f">${facts.drive ? GOAL_WORDS.footDrive : GOAL_WORDS.footFree}</span><span><a class="btn btn--ghost" href="${hrefTo(view, "tasks") ?? "/tasks"}" data-new-task-drop>Cancel</a><button class="btn btn--primary" type="submit">${ui.icon("plus", { size: "sm" })}<span data-goal-create>${said.create}</span></button></span></div></form>`;
}

/** The project as a pill, with its list over it: another one draws the form for it (the script keeps the words). */
export function goalPick(view) {
  const g = view.data?.goal ?? null;
  const projects = Array.isArray(g?.projects) ? g.projects : [];
  const chosen = g?.project?.id ?? "";
  return ui.choicePill({ shown: chosen === "" ? html`<span>Pick a project</span>` : html`${ptag(view, chosen)}<span>its roadmap</span>`, control: html`<select data-goal-go="project"${typeof view.query?.of === "string" ? html` data-goal-of="${view.query.of}"` : null} aria-label="Project">${chosen === "" ? html`<option value="" selected>pick one</option>` : null}${projects.map((p) => html`<option value="${p.id}"${p.id === chosen ? html` selected` : null}>${p.id}</option>`)}</select>` });
}

// ---- after Confirm: what became of each, and the plan's record ------------------------------------------------------------

/** A task's line of what became of it, its mark and what may follow it. */
function taskOutcome(view, plan, t, g) {
  const forge = FORGE_WORDS[memberRepo(t.member).kind];
  const repo = memberRepo(t.member).repo;
  const unknownNeed = (t.texted ?? []).some((k) => plan.tasks[k - 1]?.state !== "made");
  if (t.state === "made") {
    const where = t.lane === "now" ? "in Now" : t.lane === "next" ? "in Next" : "not placed: add it on the Roadmap by its number";
    const said = [unknownNeed ? `Its text names ${numbersWords(t.texted.filter((k) => plan.tasks[k - 1]?.state !== "made").map((k) => `task ${k}`))} by its title, since no link can name an issue nobody knows.` : null, (t.unlinked ?? []).length > 0 ? `Its link to ${numbersWords(t.unlinked.map((u) => `task ${u.n}`))} was not written${Number.isSafeInteger(t.unlinked[0].status) ? ` (${forge} answered ${t.unlinked[0].status})` : ""}: add it on ${forge}.` : null,
      // Issue #1698: an issue that took the place of this one, and whether its words are there.
      t.use === undefined ? null : t.unsaid === true ? `It takes the place of this task. Not known whether its words are there as a comment: look on ${forge}.` : "It takes the place of this task, whose words are there as a comment."].filter(Boolean);
    return { mark: ui.mark("ready"), what: html`${refLink(view, t.ref)}, ${where}${said.length === 0 ? null : html`. ${said.join(" ")}`}`, acts: null };
  }
  if (t.state === "unknown") {
    const look = issuesHref(view, t.member);
    return {
      mark: ui.mark("fix"),
      what: html`<b>Not known whether ${t.use === undefined ? "it was made" : `its words went to ${short(t.use)}`}.</b> ${t.why === "host-stopped" ? "The machine that took it stopped before it said." : `${forge} did not answer in time${Number.isSafeInteger(t.status) ? ` (HTTP ${t.status})` : ""}.`} It is never asked again, so there are never two of one task.`,
      acts: html`${look === null ? null : ui.outLink({ href: look, label: html`Look on ${forge}`, btn: ["sm"] })}${ui.btn({ kind: ["sm", "ghost"], label: "Add it by its number", href: `${hrefTo(view, "project-roadmap", { id: plan.project }) ?? `/projects/${plan.project}/roadmap`}#rm-add-item` })}`,
    };
  }
  if (t.state === "refused") {
    const why = { "forge-refused": `the account may not ${t.use === undefined ? "open issues" : "comment"} in ${repo}${Number.isSafeInteger(t.status) ? ` (HTTP ${t.status})` : ""}`, "no-credential": `the machine could not sign in on ${forge} for ${repo}`, "member-gone": `${repo} is no longer in ${plan.project}`, unrecorded: "the roadmap's audit file could not be written", "not-open": `${short(t.use)} is closed`, moved: `${short(t.use)} was moved to another repository`, unread: `${short(t.use)} could not be read` }[t.why] ?? "it was refused";
    const again = canAct(view) && changesOffered(view) && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-task-again", hidden: [["project", plan.project], ["plan", plan.id], ["task", t.n, "int"]], label: "Try this one again", icon: "rerun" }) : null;
    return { mark: ui.mark("fix"), what: html`<b>Refused:</b> ${why}. Nothing was ${t.use === undefined ? "made" : "added"}.`, acts: again };
  }
  return { mark: ui.mark("run"), what: t.state === "taken" ? (t.use === undefined ? `Being opened on ${repo}` : `Being added to ${short(t.use)}`) : `Waits its turn, after the one before it`, acts: null };
}

/** `p-wgn-making`: what became of each task, as the plan holds it. */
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
  return html`<div class="wf-card" id="p-wgn-making"><div class="wf-card__h"><h2>${GOAL_WORDS.makingTitle}</h2><span class="wf-card__sub">${STATE_WORDS[plan.state]}</span></div><p class="wf-say"><span>${say}</span></p><div class="wt-wrap"><table class="wt wt--plan"><thead><tr><th scope="col"></th><th scope="col">Task</th><th scope="col">What became of it</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table></div><p class="wf-sys__l">${GOAL_WORDS.makingSay}</p></div>`;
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

/** `p-wgn-record`: the plan's record, as an operator reads it, with Close plan. */
export function planRecordHtml(view, plan, { g = null, lanes = new Map(), drive = false, label = null, id = "p-wgn-record", title = GOAL_WORDS.recordTitle, sub = null, roadmapLink = true } = {}) {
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
    return html`<tr><td>${t.closedAt ? ui.mark("ready") : ui.mark()}</td><td><span class="wt__t">${refLink(view, t.ref)}${title === null ? null : html` ${title}`}</span></td><td>${w.where}</td><td>${w.now}</td><td>${startButton(view, g?.starts?.[t.ref], t.ref.toLowerCase()) ?? (!t.closedAt && lanes.get(t.ref) === "now" && !drive && open !== null ? ui.outLink({ href: open, label: html`Open it on ${forge}`, btn: ["sm", "ghost"] }) : null)}</td></tr>`;
  });
  const act = canAct(view) && changesOffered(view);
  const acts = html`<div class="tk__acts">${roadmapLink ? ui.btn({ kind: ["sm"], icon: "flag", label: `Open ${plan.project}'s roadmap`, href: hrefTo(view, "project-roadmap", { id: plan.project }) ?? `/projects/${plan.project}/roadmap` }) : ui.btn({ kind: ["sm"], icon: "chev-r", label: "Open the plan", href: hrefTo(view, "task-new", { goal: "1", project: plan.project, plan: plan.id }) ?? `/tasks/new?goal=1&project=${plan.project}&plan=${plan.id}` })}${act && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-close", hidden: [["project", plan.project], ["plan", plan.id]], label: "Close plan", kind: ["sm", "ghost"] }) : null}</div>`;
  return html`<div class="wf-card" id="${id}"><div class="wf-card__h"><h2>${title}</h2><span class="wf-card__sub">${sub ?? `on ${plan.project}'s Roadmap, and here`}</span></div><p class="gps__goal">${plan.goal}</p>${pbar(c.done, c.tasks)}${props([["State", state], ["Project", ui.ptag(plan.project)], plan.by ? ["By", dayWords(Date.parse(plan.by))] : null, ["Confirmed", html`by ${plan.who.by}, ${exactTimeHtml(at)}${plan.who.via === "chat" ? ", through the Assistant" : ""}`], plan.state === "open" ? ["Keeps moving", `until ${dayWords(planUntil(plan))} at the latest`] : null, ended === null ? null : [plan.state === "done" ? "Done" : "Closed", ended], moved === null ? null : ["Moved by itself", moved]])}${rows.length === 0 ? null : html`<div class="wt-wrap"><table class="wt wt--plan"><thead><tr><th scope="col"></th><th scope="col">Task</th><th scope="col">Where it is</th><th scope="col">What now</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table></div>`}${acts}</div>`;
}

/** Lanes of the roadmap's read, by reference. */
export const lanesOf = (read) => {
  const out = new Map();
  for (const [lane, list] of Object.entries(read?.current?.roadmap?.lanes ?? {})) for (const e of Array.isArray(list) ? list : []) out.set(typeof e === "string" ? e : e?.ref, lane);
  return out;
};

/**
 * The page's one live panel on a plan's address (`p-wntc-steps`): what became of each task while it is made, and the plan's record,
 * as the host has written them. A plan this read did not find says so, never that nothing was made.
 */
export function goalAfter(view) {
  const g = view.data?.goal ?? null;
  const alone = (...said) => html`<div class="wf-card">${tile(...said)}</div>`;
  if (g === null || g.planUnread) return alone("Not known now", "What became of this plan could not be read. The next refresh tries again.", { fix: true });
  if (g.plan === null) return alone("No such plan", "This project keeps no plan by that name now: a plan is kept 30 days after it ended. Its issues, if any were made, are on their forge and on the Roadmap.", { acts: ui.btn({ kind: ["sm"], label: "New goal", href: hrefTo(view, "task-new", { goal: "1", project: g.project?.id ?? null }) ?? "/tasks/new?goal=1" }) });
  const plan = tidiedPlan(g.plan, g.at) ?? g.plan;
  if (plan.state === "asked") return alone("Waiting for a machine", html`The machine that keeps ${plan.project}'s roadmap takes it within 15 minutes, or nothing is made. Nothing is made before then.`, { run: true });
  if (plan.state === "expired") return alone("No machine took it", html`No machine that keeps ${plan.project}'s roadmap answered within 15 minutes. Nothing was made. Its words are not kept: write the goal again once that machine runs.`, { fix: true, acts: ui.btn({ kind: ["sm", "ghost"], icon: "fleet", label: "Open Fleet", href: hrefTo(view, "fleet") ?? "/fleet" }) });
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

/** A viewer's plan (`p-wgn-viewer`): its state, its counts and its references with their lanes; never a word of it. */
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
    if (!operator) return html`<div class="wf-card" id="${`p-wgn-viewer-${plan.id}`}"><div class="wf-card__h"><h2>${GOAL_WORDS.rmTitle}</h2><span class="wf-card__sub">${STATE_WORDS[plan.state]}</span></div>${viewerPlanHtml(plan, lanes)}<p class="wf-sys__l">${GOAL_WORDS.viewerFoot}</p></div>`;
    const issues = planIssues(plan).filter((i) => !i.closedAt);
    const inNow = issues.filter((i) => lanes.get(i.ref) === "now").map((i) => short(i.ref));
    const next = issues.filter((i) => lanes.get(i.ref) === "next").map((i) => short(i.ref));
    const c = planCounts(plan);
    const started = drive ? "Drive starts each once it is in Now and what it needs has closed." : m.settings?.mode === "drive" ? "Drive is in shadow, so start one with Start it, on its page." : "Nothing of it starts by itself: start one with Start it, on its page.";
    const acts = html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: "Open the plan", href: hrefTo(view, "task-new", { goal: "1", project: plan.project, plan: plan.id }) ?? `/tasks/new?goal=1&project=${plan.project}&plan=${plan.id}` })}${canAct(view) && changesOffered(view) && !PLAN_ENDED.includes(plan.state) ? ui.actForm({ action: "plan-close", hidden: [["project", plan.project], ["plan", plan.id]], label: "Close plan", kind: ["sm", "ghost"] }) : null}</div>`;
    return html`<div class="wf-card" id="${`p-wrm-plan-${plan.id}`}"><div class="wf-card__h"><h2>${GOAL_WORDS.rmTitle}</h2><span class="wf-card__sub">${GOAL_WORDS.rmSub}</span></div><p class="gps__goal">${plan.goal}</p>${pbar(c.done, c.tasks)}${props([["State", ui.badge(STATE_TONES[plan.state], STATE_WORDS[plan.state], { icon: plan.state === "done" ? "done" : plan.state === "open" ? "running" : null })], ["Confirmed", html`by ${plan.who.by}, ${exactTimeHtml(Date.parse(plan.at))}`], plan.by ? ["By", dayWords(Date.parse(plan.by))] : null, plan.state === "open" ? ["Keeps moving", `until ${dayWords(planUntil(plan))} at the latest`] : null, inNow.length === 0 ? null : ["In Now", inNow.join(", ")], next.length === 0 || plan.state !== "open" ? null : ["Moves into Now next", `${next.join(", then ")}, as one of the plan closes`]])}${plan.state === "open" ? html`<p class="wf-say"><span>${c.done === 0 ? html`<b>Nothing of it has closed.</b> ` : null}${started}</span></p>` : null}${acts}<p class="wf-sys__l">${GOAL_WORDS.rmFoot}</p></div>`;
  })}`;
}
