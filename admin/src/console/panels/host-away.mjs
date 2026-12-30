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
import { WAIT_COSTS } from "./login-wait.mjs";
import { ask, nameOf } from "./machine-parts.mjs";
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

/** What becomes of one job, in a line's few words. `now` is the reader's clock, `back` whether its machine answers again. */
function becomes(work, name, now, back) {
  const once = back ? `now that ${name} is back` : `once ${name} is back`;
  switch (work.what) {
    case "kept": return html`goes on from ${work.keptAt === null ? "where it was kept" : clockHtml(work.keptAt, now)}, ${once}`;
    case "again": return `runs again from its start, ${once}`;
    case "line": return work.moves === false ? `only ${name} may run it, so it waits` : `waits for ${name} alone`;
    case "taken": return `${work.by ?? "another machine"} took it over`;
    case "any": return "in line for any machine that can run it";
    case "cut": return "cut short with nothing kept, so it does not run again by itself";
    case "left": return `somebody took it out of the line of ${name} since`;
    case "ended": return "it ended, and its run says how";
    case "on": return "goes on";
    default: return "what becomes of it is known a minute after it stopped";
  }
}
/** The card's two marks: in line until the machine is back, and at work now, here or on another one. */
const IN_LINE = html`<i class="gl-m gl-m--line tone-idle" role="img" aria-label="In line" title="In line">${ui.icon("hourglass", { size: "sm" })}</i>`;
const AT_WORK = html`<i class="gl-m gl-m--work tone-running" role="img" aria-label="Being worked on" title="Being worked on">${ui.icon("running", { size: "sm" })}</i>`;
/** What a button calls a job by: its title where that is short, else its number. */
const NAME_MAX = 40;
function called(view, work) {
  const title = jobTitle(view, { item: work.item, jobId: work.runId });
  return typeof title === "string" && title.length <= NAME_MAX ? title : work.item === null ? "its run" : shortRef(work.item);
}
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

const HELP_DOCS = "docs/multi-host.md#a-machine-that-does-not-answer";
/** Whether another machine answers now, or it is not known just now which do. */
const another = (s, name) => Boolean(s?.queue?.fleetDegraded) || list(s?.hostBudgets).some((h) => typeof h?.name === "string" && h.name !== name);
/** Start again on another machine, for a run whose recovery waits in that machine's own line; null for anything else, for who may not, and where no other machine answers. */
const elsewhere = (view, work, name) => (another(view.data?.snapshot, name) && work.what === "kept" && /\.r\d+$/.test(work.jobId) && canAct(view)
  ? ui.actForm({ action: START_ELSEWHERE_ACTION, hidden: [["jobId", work.runId], ["host", name]], label: "Start again on another machine", icon: "rerun", kind: ["sm", "ghost"] }) : null);

/**
 * Give what waits in this machine's line to the others (`host-jobs-move`, #1715), without retiring it: `{ row, under }`, the button on the one job it is about, or
 * under the list where it takes more. Its preview says which jobs may go and which only this machine may run, and this counts by the same rule (`moves`); it gives no
 * number where more waits than was looked up, since one of those may go too. Neither where no other machine can be given any of it, for who may not, and where no
 * other machine answers.
 */
function moveOn(view, row, name) {
  const line = list(row.work).filter((w) => w.what === "line" && w.moves === true), stay = list(row.work).some((w) => w.what === "line" && w.moves !== true);
  if ((line.length === 0 && !(row.cut === true && stay)) || !canAct(view) || !another(view.data?.snapshot, name)) return { row: null, under: null };
  const form = (label) => ui.actForm({ action: "host-jobs-move", hidden: [["host", name]], label, icon: "chev-r", kind: ["sm", "ghost"] });
  if (row.cut !== true && line.length === 1) return { row: { work: line[0], button: form("Move it") }, under: null };
  return { row: null, under: form(row.cut === true ? "Move those that may go" : `Move the ${count(line.length)} that ${stay ? "may go" : "wait"}`) };
}

/** The wait of a task whose machine does not answer, as its steps say it (the WorkTaskCalm card's `p-wkc-mach`): `{ step, sub, say, text, acts, help }`. */
export function awayWaitSaid(view, { row, work }, drop = null) {
  const { name } = row, back = "Once it is back,";
  return {
    step: `for ${name}`, sub: "it waits for its machine",
    say: html`${name} has not answered since ${clockHtml(row.at, view.now)}`,
    text: { kept: html`${back} pi goes on from ${work.keptAt === null ? "where it was kept" : clockHtml(work.keptAt, view.now)} by itself.`, again: `${back} it runs again from its start.`, line: `${back} it starts. It is in line for ${name} alone.` }[work.what] ?? "What becomes of it is not known yet. A minute after it stopped, it is.",
    acts: [ui.btn({ label: `Open ${name}`, icon: "fleet", href: hrefOf("host", { name }), kind: ["sm"] }), elsewhere(view, work, name), drop],
    docs: HELP_DOCS, help: !["kept", "again", "line"].includes(work.what) ? "It costs nothing while it waits." : `${WAIT_COSTS}${work.what !== "kept" ? "" : ` If ${name} stays away, it ends 6 hours after it stopped, and says so.`}`,
  };
}

/** `p-wkc-ask`: on a task's page, once its run was cut short with nothing kept. Any machine that can run it takes it when somebody tries it again. */
export function taskCut(view, { row, work, at }) {
  return wfCard({
    title: "It was cut short",
    body: html`<p class="pg-say">${row.name} stopped answering at ${clockHtml(at, view.now)}, while pi worked on it</p>
<p class="ask1__t">Nothing of it was kept, so it does not run again by itself.</p>
${work.over === false && canAct(view) ? note("It can be tried again once another machine has a free slot.") : null}
${acts([canAct(view) && work.over !== false ? ui.actForm({ action: "retry-failed", hidden: [["jobId", work.jobId], ["queue", QUEUE]], label: "Try again", icon: "rerun", kind: ["sm"] }) : null, ui.btn({ label: `Open ${row.name}`, icon: "fleet", href: hrefOf("host", { name: row.name }), kind: ["sm", "ghost"] })])}`,
  });
}

/** The rows in view, the rest behind their number: a machine may have had twenty. */
const ROWS = 8;
const rowsList = (rows) => (rows.length <= ROWS ? ui.lineList(rows, { say: true }) : html`${ui.lineList(rows.slice(0, ROWS), { say: true })}<details class="mrow-more" data-live-fold><summary class="cl-more">${count(rows.length - ROWS)} more</summary>${ui.lineList(rows.slice(ROWS), { say: true })}</details>`);

/** One thing to do by hand: what, where, and the command to copy. */
const step = ({ what, icon, where, command = null, after = null }) => html`<li class="do-s do-s--no"><p class="do-t"><b>${what}</b></p><p class="do-w">${ui.icon(icon, { size: "sm" })}<span>${where}</span></p>${command === null ? null : html`<div class="do-c do-c--1" data-do-command><pre tabindex="0" role="region" aria-label="${what}: the command"><span>${command}</span></pre><button class="btn btn--sm" type="button" data-do-copy>${ui.icon("layers", { size: "sm" })}<span>Copy</span><span class="sr"> the command: ${what}</span></button></div>`}${after === null ? null : html`<p class="do-n">${after}</p>`}</li>`;
/** What to try at the machine itself: the one that mostly helps, and the rest one press away. */
function tries(name) {
  const there = { icon: "terminal", where: `On ${name}, in Terminal` };
  return html`<ol class="do">${step({ what: "Start its worker again", ...there, command: "pi-dispatch service restart" })}</ol>
<details class="mrow-more" data-live-fold><summary class="cl-more">2 more things to try</summary><ol class="do">${step({ what: "See that it is on, and on your network", icon: "box", where: `At ${name}` })}${step({ what: "Look at its worker", ...there, command: "pi-dispatch service status", after: "It says whether it runs, and which file starts it." })}</ol></details>`;
}

/** `p-whc-away`: it leads the machine's page while it does not answer. */
export function hostAway(view) {
  const name = nameOf(view), row = awayOf(view.data?.snapshot, name);
  if (row === null) return null;
  const operator = operatorOf(view), move = moveOn(view, row, name);
  const work = rowsList(list(row.work).map((w) => workRow(view, w, name, { button: w === move.row?.work ? move.row.button : elsewhere(view, w, name) })));
  return wfCard({
    title: `${name} does not answer`, help: { what: `While ${name} is away`, body: `Waiting costs nothing. What was kept of a run is on ${name} alone, so no other machine can go on from there; after 6 hours it ends, and says so. This page says it within a minute once ${name} is back.`, docs: HELP_DOCS },
    body: html`<p class="pg-say">${ui.mark("fix")} No sign of ${name} since ${clockHtml(row.at, view.now)}</p>
${work === null ? note("Nothing was on it, and nothing waits for it.") : html`${work}${row.cut === true ? note(`More waits for ${name} than is listed here.`) : null}`}
${operator ? tries(name) : view.role === "viewer" ? note(`What to do is for ${allAnswerers(view) ?? "a person who changes things"}.`) : null}
${acts([move.under, operator ? ui.btn({ label: "It is gone for good", icon: "cancel", href: hrefOf("host-retire", { name }), kind: ["sm", "ghost"] }) : null])}`,
  });
}

/** `p-whc-back`: for a day after it came back. What went on is one sentence; what did not has a line each. */
export function hostBack(view) {
  const name = nameOf(view), row = backOf(view.data?.snapshot, name);
  if (row === null) return null;
  const work = list(row.work).filter((w) => w.was === true);
  const goes = work.filter((w) => ["on", "kept", "again"].includes(w.what)), rest = work.filter((w) => !goes.includes(w));
  const again = work.filter((w) => w.keptAt !== null && w.keptAt < row.back.from).map((w) => row.back.from - w.keptAt);
  const hrefTo = (w) => (w.item === null ? runHref(w.runId) : hrefOf("task", { item: w.item }));
  const first = goes.find((w) => hrefTo(w) !== null) ?? null, away = ageWords(row.back.at - row.back.from);
  const went = work.length === 0 ? "It ran nothing then." : goes.length === 0 ? null : `${work.length === 1 ? "Its task goes" : goes.length === work.length ? `Its ${count(work.length)} tasks go` : `${count(goes.length)} of its ${count(work.length)} tasks ${goes.length === 1 ? "goes" : "go"}`} on.`;
  const said = [row.back.all === true ? "No machine was heard from then, so it may have been Valkey that was away." : null, went, again.length === 0 ? null : `About ${ageWords(Math.max(...again))} of work is done again.`].filter((w) => w !== null);
  return wfCard({
    title: `${name} is back`, help: { what: `While ${name} was away`, body: `${row.back.all === true ? `No machine was heard from for ${away}.` : `It was away for ${away}.`} A run goes on from what was last kept of it, so what came after that is done again.`, docs: HELP_DOCS },
    body: html`<p class="pg-say">${ui.mark("ready")} ${name} is back since ${clockHtml(row.back.at, view.now)}</p>
${said.length === 0 ? null : html`<p class="ask1__t">${said.join(" ")}</p>`}
${rowsList(rest.map((w) => workRow(view, w, name, { back: true })))}
${acts([first === null ? null : ui.btn({ label: `Open ${called(view, first)}`, icon: "chev-r", href: hrefTo(first), kind: ["sm"] }), ask(view, "host-doctor", "Run doctor", { icon: "doctor", kind: "ghost" })])}`,
  });
}
