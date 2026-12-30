/**
 * A machine that does not answer (issue #1734, REQ-HOST-AWAY-IS-SAID, the WorkHostCalm card's `p-whc-away` and `p-whc-back`): since when, what was on
 * it with what becomes of each, and what to try there. Once it is back, how long it was away and what goes on. The one place that turns
 * `snapshot.away` (`away-reads.mjs`) into words, for the machine's page, System, Home and a task's page.
 *
 * NOTHING IS PROMISED THAT pi-dispatch CAN'T DO: a run goes on only on the machine that holds its checkpoint, so none is said to go to another
 * one. And a word is said only of where a job is now: what nothing says yet is said as that.
 *
 * A VIEWER reads the same page: a task by its number, and no command and no button.
 */
import { QUEUE } from "@edgehero/pi-dispatch/queue";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { allAnswerers } from "./looks-along.mjs";
import { canAct, clockHtml, count, plural } from "./common.mjs";
import { START_ELSEWHERE_ACTION } from "../start-elsewhere-name.mjs";
import { acts, jobTitle, list, note, operatorOf } from "./fleet-parts.mjs";
import { nameOf } from "./machine-parts.mjs";
import { shortRef } from "../../words.mjs";
import { ageWords, projectId, runHref } from "./overview.mjs";
import { projectTag } from "./project-list-parts.mjs";
import { WAITS, awayOf, awayProblems, backOf, cutOn, waitsOn } from "../away-rows.mjs";

/** How many tasks stopped at work and how many wait in line for it, in one sentence, or null where nothing does. */
export function awayWaitsText(row) {
  const waits = waitsOn(row);
  const own = waits.filter((w) => w.was === true).length, line = waits.length - own, stopped = own + cutOn(row).length;
  if (stopped + line === 0) return null;
  const at = `${plural(stopped, "task")} stopped at work`;
  return line === 0 ? `${at}.` : stopped === 0 ? `${plural(line, "task waits", "tasks wait")} for it.` : `${at}, and ${count(line)} ${line === 1 ? "waits" : "wait"} for it.`;
}

/**
 * Home's own sentence for the machines that are a problem now (the WorkHomeCalm card), or null: "build3 is away since 14:20, and 2 tasks wait for it."
 */
export function awayLead(view) {
  const rows = awayProblems(view.data?.snapshot);
  if (rows.length === 0) return null;
  const one = rows.length === 1, them = one ? "it" : "them";
  const waits = rows.flatMap(waitsOn).length, cut = rows.flatMap(cutOn).length;
  const then = waits > 0 ? `, and ${plural(waits, "task waits", "tasks wait")} for ${them}` : cut > 0 ? `, and ${plural(cut, "task was", "tasks were")} cut short` : "";
  return html`${one ? html`${rows[0].name} is away since ${clockHtml(rows[0].at, view.now)}` : `${rows.length === 2 ? `${rows[0].name} and ${rows[1].name}` : `${count(rows.length)} machines`} are away`}${then}.`;
}

/** What becomes of one job, a sentence or two. `now` is the reader's clock, `back` whether its machine answers again. */
function becomes(work, name, now, back) {
  const once = back ? `now that ${name} is back` : `once ${name} is back`;
  const was = work.was === true ? "It was at work. " : "";
  switch (work.what) {
    case "kept": return html`${was}It goes on by itself${work.keptAt === null ? " from where it was kept" : html` from ${clockHtml(work.keptAt, now)}`}, ${once}.`;
    case "again": return `${was}It runs again from its start, ${once}.`;
    case "line": return work.moves === false ? `Only ${name} may run it. It waits.` : `In line for ${name} alone. It waits.`;
    case "taken": return `${work.was === true ? was : "In line for any machine. "}${work.by ?? "Another machine"} took it over.`;
    case "any": return `${was}In line for any machine that can run it.`;
    case "cut": return `${was}It was cut short and nothing of it was kept, so it does not run again by itself.`;
    case "left": return `${was}Somebody took it out of the line of ${name} since. Its task says where it stands.`;
    case "ended": return `${was}It ended. Its run says how.`;
    case "on": return "It goes on.";
    default: return `${was}What becomes of it is not known yet. A minute after it stopped, it is.`;
  }
}
/** The card's two marks: in line until the machine is back, and at work now, here or on another one. */
const IN_LINE = html`<i class="gl-m gl-m--line tone-idle" role="img" aria-label="In line" title="In line">${ui.icon("hourglass", { size: "sm" })}</i>`;
const AT_WORK = html`<i class="gl-m gl-m--work tone-running" role="img" aria-label="Being worked on" title="Being worked on">${ui.icon("running", { size: "sm" })}</i>`;
/** Neither: a place as wide, so that every row begins on one line. */
const NO_MARK = html`<i class="gl-m wha-none" aria-hidden="true"></i>`;
/** One job's row: its project, its task by title for an operator and by number for anyone else, and what becomes of it. */
function workRow(view, work, name, { button = null, back = false } = {}) {
  const project = projectId(work.project);
  const s = view.data.snapshot;
  const ended = work.what === "unknown" && [...list(s?.runs), ...list(s?.runsDay?.runs)].some((run) => run?.jobId === work.runId);
  return {
    mark: WAITS.includes(work.what) || work.what === "any" ? IN_LINE : work.what === "taken" || work.what === "on" ? AT_WORK : NO_MARK,
    title: html`${project === null ? null : html`${projectTag(project, s)} `}${jobTitle(view, { item: work.item, jobId: work.runId })}`,
    small: becomes(ended ? { ...work, what: "ended" } : work, name, view.now, back),
    href: work.item === null ? runHref(work.runId) : hrefOf("task", { item: work.item }), button,
  };
}

/** Whether another machine answers now, or it is not known just now which do. */
const another = (s, name) => Boolean(s?.queue?.fleetDegraded) || list(s?.hostBudgets).some((h) => typeof h?.name === "string" && h.name !== name);
/** Start again on another machine, for a run whose recovery waits in that machine's own line; null for anything else, for who may not, and where no other machine answers. */
const elsewhere = (view, work, name) => (another(view.data?.snapshot, name) && work.what === "kept" && /\.r\d+$/.test(work.jobId) && canAct(view)
  ? ui.actForm({ action: START_ELSEWHERE_ACTION, hidden: [["jobId", work.runId], ["host", name]], label: "Start again on another machine", icon: "rerun", kind: ["sm", "ghost"] }) : null);

/** What a button calls a job by: its title where that is short, else its number. */
const NAME_MAX = 40;
/**
 * Give what waits in this machine's line to the others (`host-jobs-move`, #1715), without retiring it. Its preview says which jobs may go and which only this
 * machine may run, and this counts by the same rule (`moves`); it gives no number where more waits than was looked up, since one of those may go too. Null where no other machine can be given
 * any of it, for who may not, and where no other machine answers.
 */
function moveOn(view, row, name) {
  const line = list(row.work).filter((w) => w.what === "line" && w.moves === true), stay = list(row.work).some((w) => w.what === "line" && w.moves !== true);
  if ((line.length === 0 && !(row.cut === true && stay)) || !canAct(view) || !another(view.data?.snapshot, name)) return null;
  const [first = null] = line, title = first === null ? null : jobTitle(view, { item: first.item, jobId: first.runId });
  const called = first === null ? null : typeof title === "string" && title.length <= NAME_MAX ? title : first.item === null ? "it" : shortRef(first.item);
  return ui.actForm({ action: "host-jobs-move", hidden: [["host", name]], label: row.cut === true ? "Move those that may go" : line.length === 1 ? `Move ${called}` : `Move the ${count(line.length)} that ${stay ? "may go" : "wait"}`, icon: "chev-r", kind: ["sm", "ghost"] });
}

/** `p-wkc-mach`: on a task's page, while the machine it waits for does not answer. */
export function taskAway(view, { row, work }) {
  const { name } = row, again = elsewhere(view, work, name);
  const stays = { kept: html`What it did until ${work.keptAt === null ? "then" : clockHtml(work.keptAt, view.now)} is kept on ${name}. pi goes on from there by itself, once ${name} is back.`, again: `It runs again from its start, once ${name} is back.`, line: `It is in line for ${name} alone, and starts once that is back.` }[work.what] ?? "What becomes of it is not known yet. A minute after it stopped, it is.";
  return wfCard({
    title: "It waits for its machine",
    body: html`<p class="pg-say">${name} has not answered since ${clockHtml(row.at, view.now)}</p>
<p class="wf-say">${stays} Waiting costs nothing.</p>
${acts([ui.btn({ label: `Open ${name}`, icon: "fleet", href: hrefOf("host", { name }), kind: ["sm"] }), again])}
${work.what !== "kept" ? null : note(`${again === null ? "" : "Starting again begins from the start, and drops what was kept. "}If ${name} stays away, the task ends 6 hours after it stopped, and says so.`)}`,
  });
}

/** `p-wkc-ask`: on a task's page, once its run was cut short with nothing kept. Any machine that can run it takes it when somebody tries it again. */
export function taskCut(view, { row, work, at }) {
  return wfCard({
    title: "It was cut short",
    body: html`<p class="pg-say">${row.name} stopped answering at ${clockHtml(at, view.now)}, while pi worked on it</p>
<p class="wf-say">Nothing of it was kept, so it does not run again by itself.</p>
${work.over === false && canAct(view) ? note("It can be tried again once another machine has a free slot.") : null}
${acts([canAct(view) && work.over !== false ? ui.actForm({ action: "retry-failed", hidden: [["jobId", work.jobId], ["queue", QUEUE]], label: "Try again", icon: "rerun", kind: ["sm"] }) : null, ui.btn({ label: `Open ${row.name}`, icon: "fleet", href: hrefOf("host", { name: row.name }), kind: ["sm", "ghost"] })])}`,
  });
}

/** The rows in view, the rest behind their number: a machine may have had twenty. */
const ROWS = 8;
const rowsList = (rows) => (rows.length <= ROWS ? ui.lineList(rows, { say: true }) : html`${ui.lineList(rows.slice(0, ROWS), { say: true })}<details class="mrow-more" data-live-fold><summary class="cl-more">${count(rows.length - ROWS)} more</summary>${ui.lineList(rows.slice(ROWS), { say: true })}</details>`);

/** `p-whc-away`: it leads the machine's page while it does not answer. */
export function hostAway(view) {
  const name = nameOf(view), row = awayOf(view.data?.snapshot, name);
  if (row === null) return null;
  const operator = operatorOf(view);
  const work = rowsList(list(row.work).map((w) => workRow(view, w, name, { button: elsewhere(view, w, name) })));
  const step = (words, argv, after) => html`<p class="wf-say"><b>${words}</b>${after === null ? null : ` ${after}`}</p>${argv === null ? null : ui.cmd(argv)}`;
  return wfCard({
    title: html`${ui.mark("fix")} No sign of ${name} since ${clockHtml(row.at, view.now)}`,
    body: html`${work === null ? note("Nothing was on it, and nothing waits for it.") : html`<p class="wf-say">What was on it:</p>${work}${row.cut === true ? note(`More waits for ${name} than is listed here.`) : null}`}
${operator ? html`<h3 class="wf-h3">What to try, on ${name} itself</h3>${step("See that it is on, and on your network.", null, null)}${step("Look at its worker.", ["pi-dispatch", "service", "status"], "It says whether it runs, and which file starts it.")}${step("Start it again.", ["pi-dispatch", "service", "restart"], "This page says so within a minute.")}` : view.role === "viewer" ? note(`What to do is for ${allAnswerers(view) ?? "a person who changes things"}.`) : null}
${acts([ui.btn({ label: "Look again", icon: "rerun", href: hrefOf("host", { name }), kind: ["sm"] }), moveOn(view, row, name), operator ? ui.btn({ label: "It is gone for good", icon: "cancel", href: hrefOf("host-retire", { name }), kind: ["sm", "ghost"] }) : null])}`,
  });
}

/** `p-whc-back`: for a day after it came back. */
export function hostBack(view) {
  const name = nameOf(view), row = backOf(view.data?.snapshot, name);
  if (row === null) return null;
  const work = list(row.work).filter((w) => w.was === true);
  const goes = work.filter((w) => ["on", "kept", "again"].includes(w.what));
  const again = work.filter((w) => w.keptAt !== null && w.keptAt < row.back.from).map((w) => row.back.from - w.keptAt);
  return wfCard({
    title: html`${ui.mark("ready")} ${name} is back since ${clockHtml(row.back.at, view.now)}`,
    body: html`<p class="wf-say">${row.back.all === true ? `For ${ageWords(row.back.at - row.back.from)} no machine was heard from, so it may have been Valkey that was away.` : `It was away for ${ageWords(row.back.at - row.back.from)}.`}${work.length === 0 ? " It ran nothing then." : goes.length === 0 ? null : ` ${work.length === 1 ? "Its task goes" : goes.length === work.length ? `Its ${count(work.length)} tasks go` : `${count(goes.length)} of its ${count(work.length)} tasks ${goes.length === 1 ? "goes" : "go"}`} on.`}${again.length === 0 ? null : ` About ${ageWords(Math.max(...again))} of work is done again.`}</p>
${rowsList(work.map((w) => workRow(view, w, name, { back: true })))}`,
  });
}
