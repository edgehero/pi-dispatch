/**
 * The preview of an answer to what a task on a folder asked, and of a To do's report there (issue #1474): `question-answer` and `todo-report` are
 * the actions, as for a forge's, and this is what is true of a folder's. Nothing is posted anywhere, the answer is read by its machine, and what a new run
 * starts from is said before the person confirms it: what goes along, what does not, and where the folder and pi's change are at odds.
 */
import { createHash } from "node:crypto";
import { changeSetAside } from "@edgehero/pi-dispatch/folder-tasks";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { todoWay } from "@edgehero/pi-dispatch/question-todo";
import { MISFIT_WORDS, changeUnseen } from "../folder-task-view.mjs";
import { reportShown } from "../job-actions.mjs";
import { textHtml } from "./confirm-view.mjs";
import { runLines, workLines } from "./folder-task-actions.mjs";
import { html } from "./html.mjs";
import { todoReportTitle, todoWayLines } from "./todo-ways.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const line = (text, bar = text) => ({ text, bar });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The most files a preview names that both the person and pi changed. */
const CLASHES = 6;

/** What is said of taking one back. */
export const FOLDER_ANSWER_UNDO = "pi goes on with it. Cancelling its run on its task ends the question too: nobody is asked again.";

/** The folder's fields of an answer, off a posted body. */
export const folderOf = (body, ctx) => ({ tasks: ctx.a.folderTasks, fromFolder: body.fromFolder === true, fromEarlier: body.fromEarlier === true, uncommitted: body.uncommitted === true });

/** Files the folder and pi's change both have another version of, each by its name, and what becomes of them. */
function clashLines(seen, host) {
  if (seen === null) return [];
  if (seen.error) return [line(`Whether you changed one of the same files is not known: ${changeUnseen(seen.error, host)}`)];
  const { misfits, misfitsMore } = seen.change;
  if (misfits.length === 0) return [];
  const shown = misfits.slice(0, CLASHES);
  const more = misfits.length + misfitsMore - shown.length;
  const words = (m) => MISFIT_WORDS[m.why] ?? "is not as pi found it";
  return [
    line(`pi changed ${misfits.length + misfitsMore === 1 ? "a file" : "files"} that you changed too: ${shown.map((m) => `${m.path} ${words(m)}`).join(", ")}${more > 0 ? `, and ${more} more` : ""}`, html`pi changed ${misfits.length + misfitsMore === 1 ? "a file" : "files"} that you changed too: ${shown.map((m, i) => html`${i === 0 ? null : ", "}<span class="code">${m.path}</span> ${words(m)}`)}${more > 0 ? `, and ${more} more` : null}`),
    line("Its copy has pi's version of them. To have yours, tick Start from the folder as it is, and its uncommitted work: pi then does its part again"),
  ];
}

/** Where the run that goes on starts, once the sandbox that asked is closed. */
function startLines({ task, look, seen }, plan) {
  const { base } = plan;
  const host = task.change?.host ?? task.host ?? "its machine";
  const aside = plan.over && changeSetAside(task);
  const copy = base.on === "change" ? `on a new copy of the folder, with what ${aside ? `run ${task.change.n}` : "pi"} changed${aside ? "" : " so far"} on top`
    : `on a new copy of the folder as it is${task.change === null && plan.over ? "" : aside ? `, without what run ${task.change.n} changed` : ", without what pi changed so far"}`;
  return [
    ...(plan.waits ? [line("The run that asked still waits in its sandbox, so it goes on with this in the same conversation and the same copy"), line(`If that sandbox closes first, a new run starts ${copy}`)] : [line(`A new run starts ${copy}, with the question and what you say`)]),
    ...(plan.lost === "unkept" ? [line(`What the last run changed could not be kept on ${host}, so it is not in the new copy`)] : plan.lost === "unknown" ? [line("The last run did not end well, so whether it changed anything is not known: nothing of it is in the new copy")] : []),
    ...(plan.over && base.on === "folder" && task.change !== null ? [line(`What run ${task.change.n} changed stays kept until this one has something in its place`)] : []),
    ...(base.on === "change" ? [line("What git ignores, such as installed packages, and a file too large to keep are not in a new copy: pi is told")] : []),
    ...(look === null ? [] : workLines(look)),
    ...clashLines(seen, host),
  ];
}

const preview = (plan, { ask, folder, title, lead = [], more = [], keep = null, text, by, name }, ctx) => {
  const lines = [...lead, ...startLines(folder, plan), runLines(folder.task, ctx), ...more, line("Your folder itself is not changed, and nothing is posted anywhere"), line(`Audited as ${name}, with your name, ${by}`)];
  return { target: plan.id, payload: { plan, keep }, about: typeof ask === "string" && ask !== "" ? `pi asked on ${localShort(plan.target)}: “${ask}”` : null, reserve: plan.reserve ?? null, holds: [{ data: { ...folder.task.options, kind: "local", folder: folder.task.folder, flow: folder.task.flow }, reserve: plan.reserve ?? null }], afterDigest: sha256(text), summary: [title, ...lines.map((l) => l.text)], barLines: lines.map((l) => l.bar), diff: textHtml(text) };
};

/** An answer: a choice, a yes or a no, a set's answers or words, or the one that came back, sent as it was. */
export function folderAnswerPreview({ plan, ask, folder }, kept, ctx) {
  const name = localShort(plan.target);
  const said = plan.said?.set;
  const title = plan.again ? `Send your answer on ${name} again` : said?.asks ? `Ask pi something first on ${name}` : said ? `Answer ${said.questions === 1 ? name : `all ${said.questions} questions on ${name}`}` : plan.choice ? `Answer ${name}: ${plan.choice.label}` : plan.decision === "approved" ? `Say yes on ${name}` : plan.decision === "declined" ? `Say no on ${name}` : `Answer ${name}`;
  const text = plan.choice ? plan.choice.label : plan.decision === "approved" ? "Yes" : plan.decision === "declined" ? `No${plan.text === "" ? "" : `: ${plan.text}`}` : plan.text;
  return preview(plan, { ask, folder, title, text, by: ctx.session.name, name: "question-answer", keep: kept.keep, more: kept.lines.map((l) => line(l)), lead: said?.asks ? [line("pi answers your question first and then asks again what is still open. What you answered already goes with it and stands")] : [] }, ctx);
}

/** A To do's report, with what the person keeps of it for the whole project (`ruleAsked`). */
export function folderReportPreview({ plan, ask, folder }, ctx, kept = { lines: [], keep: null }) {
  const name = localShort(plan.target);
  const unticked = plan.report.outcome === "done" && plan.ticked < plan.steps;
  return preview(plan, {
    ask, folder, title: todoReportTitle(plan.report.outcome, `the To do on ${name}`), text: reportShown(plan.report), by: ctx.session.name, name: "todo-report", keep: kept.keep, more: kept.lines.map((l) => line(l)),
    lead: [
      ...(todoWay(plan.report.outcome) ? todoWayLines(plan.report.outcome).map((l) => line(l.replace(/\.$/, ""))) : [line("pi-dispatch cannot check it: pi goes on with your word")]),
      ...(plan.leftOut.length > 0 ? [line(`pi asked to have back: ${plan.leftOut.join(", ")}. Your report has none, and goes as it is`)] : []),
      ...(unticked ? [line(`${plan.ticked} of its ${plural(plan.steps, "step")} ${plan.ticked === 1 ? "is" : "are"} ticked; pi reads which`)] : []),
    ],
  }, ctx);
}
