/**
 * An answer kept for the whole project (issue #1568, `REQ-SETTLED-ANSWERS`, the WorkQuestionsCalm card's Check and send): the box beside an answer,
 * off as it is drawn, that a person ticks to give what they answer to every later run and review of the project's automations.
 *
 * A PERSON'S OWN ACT. The console writes the list itself, at the Confirm, once the answer is in line. No worker writes there, so no
 * council, no comment on a forge and no tool can keep one, and a kept page or the fleet chat that asks for it is refused. The box
 * names the project the person read, and an item that is another project's by now is refused rather than kept elsewhere.
 *
 * IT NEVER TAKES ANOTHER'S PLACE WITHOUT A WORD. A list has one answer to a question, by the question's line, and room for so many: what goes for it is
 * named in the preview with its answer, and a list that changed since keeps what it has.
 *
 * WHAT IS KEPT is what the answer settles on its own task (`settledEntries`), under the same ids: a question asked back keeps nothing, a
 * decision is about the one thing it was asked of, and taking the answer back takes it off the project again. The run that asked is kept beside
 * it (issue #1317), so that a standing answer made of it on the project's Knowledge page says where it came from (`knowledge-data.mjs`).
 */
import { createHash } from "node:crypto";
import { parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { isProjectId, projectOf } from "@edgehero/pi-dispatch/projects";
import { todoUnseen } from "@edgehero/pi-dispatch/question-todo";
import { projectEntries, questionWords, replacedBy } from "@edgehero/pi-dispatch/settled";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";

/** The box's words: the card's, for a set and for one question. */
export const keepWords = (project, many) => `Use ${many ? "them" : "it"} for other ${project} tasks too`;
/** The box itself, sent as `keep` with the project it names. */
export const keepBox = (project, many) => html`<label class="wq-keep"><input type="checkbox" name="keep" data-sends="${project}"> ${keepWords(project, many)}</label>`;

const answers = (n) => (n === 1 ? "this answer, and can't ask it again" : `these ${n} answers, and can't ask them again`);
const KNOWLEDGE_PAGE = "the project's Knowledge page";
/** The preview's line that a kept answer can become a standing one: `said` for a dialog that holds words alone, `bar` with its link for the console's own. */
function adoptLine(project, n) {
  const start = `You can then adopt ${n === 1 ? "it as a standing answer" : "them as standing answers"} on `;
  return { said: `${start}${KNOWLEDGE_PAGE}.`, bar: html`${start}<a class="link" href="${hrefOf("project-knowledge", { id: project })}">${KNOWLEDGE_PAGE}</a>.` };
}
/** An answer's preview lines as the console's bar draws them: `{ barLines }` where one of them has a link, else nothing. */
export const keepBar = (summary, kept) => (kept.adopt === undefined ? {} : { barLines: summary.slice(1).map((line) => (line === kept.adopt.said ? kept.adopt.bar : line)) });
const refuse = (refusal, status = 409) => ({ refusal, status });

/** The project a task's own reference is in, or null: compared without case, since a reference is kept in lower case and a member as it was written. */
export function projectOfItem(item, projects) {
  // Issue #1474: a task on a folder is named by its project.
  const own = parseLocalItem(item)?.project;
  if (own !== undefined) return (Array.isArray(projects) ? projects : []).find((p) => p?.id === own)?.id ?? null;
  const scope = String(item).split(/[#!]/)[0].toLowerCase();
  return (Array.isArray(projects) ? projects : []).find((p) => (Array.isArray(p?.members) ? p.members : []).some((m) => String(m).toLowerCase() === scope))?.id ?? null;
}

/** The project `scope` (`{ kind, repo }`) is in now, by the projects file this console reads: an id, null for none, or undefined where it was not read. */
function projectNow(scope, ctx) {
  const got = ctx.a.rm.readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs });
  return Array.isArray(got?.projects) && !got.unreadable && !got.invalid ? (scope.kind === "local" ? projectOfItem(scope.item, got.projects) : projectOf(scope, got.projects)) : undefined;
}

const QUOTED = 160;
export const quoted = (text) => { const chars = [...String(text).replace(/\s+/gu, " ").trim()]; return chars.length <= QUOTED ? chars.join("") : `${chars.slice(0, QUOTED - 1).join("").trimEnd()}…`; };
/** What goes from the project's list for it, a line each: the question, the task it was answered on, and the answer. */
export const goneLine = (project) => ({ entry, why }) => `${why === "same" ? `This replaces project ${project}'s answer` : `Project ${project}'s list is full, so its oldest goes`}: "${quoted(entry.question)}" was answered "${quoted(entry.answer)}"${entry.item === undefined ? "" : ` on ${entry.item.replace(/^[a-z]+:/, "")}`}.`;

/**
 * What a person's tick keeps, for the answer's preview: `{ lines, keep, adopt? }`, the first two empty without one, or a refusal. `adopt` is the line of `lines` that has a link (`keepBar`). `asked` is the project
 * the box named, null where it was not ticked, and `settles` the planner's reading of the answer.
 */
export async function keepAsked(asked, settles, ctx) {
  if (asked === null) return { lines: [], keep: null };
  if (!isProjectId(asked)) return refuse("keep must name the project the answer is kept for", 400);
  if (ctx.asked !== null && ctx.asked !== undefined) return refuse("Only a person keeps an answer for a whole project, on the page that asks the question; nothing was queued", 403);
  if (settles === null || settles === undefined) return refuse("This answer is about one thing, so it cannot be kept for a whole project; answer without that. Nothing was queued");
  const project = projectNow(settles, ctx);
  if (project === undefined) return refuse("The projects file could not be read, so which project this task is in is not known. Nothing was queued", 503);
  if (project !== asked) return refuse(`This task is ${project === null ? "in no project" : `in project ${project}`} now, not in ${asked}; reload the page and answer again. Nothing was queued`);
  const n = settles.entries.length;
  if (n === 0) return { lines: [`Nothing is kept for project ${project}: you ask something back, so nothing is decided yet.`], keep: null };
  const list = await Promise.resolve().then(() => ctx.a.fleet.settledAnswers.project(project)).catch(() => ({ unread: true }));
  if (!Array.isArray(list?.settled)) return refuse(`What project ${project} keeps already could not be read, so what this would replace is not known. Nothing was queued`, 503);
  const gone = replacedBy(list.settled, projectEntries(settles.entries, { source: "answer", item: settles.item }));
  const adopt = adoptLine(project, n);
  return { adopt, lines: [`Kept for the whole project ${project}: later runs and reviews of its other tasks get ${answers(n)}. The project's Settings list what is kept, and take one off.`, adopt.said, ...gone.map(goneLine(project))], keep: { project, item: settles.item, run: settles.run, entries: settles.entries, replaces: gone.map(({ entry }) => entry.id) } };
}

/** The most characters of a rule. */
export const RULE_MAX = 500;

/** A rule's first line as its name, within the 200 a list holds, which counts an emoji as two: none is cut in half. */
const ruleTitle = (line) => (line.length <= 200 ? line : `${line.slice(0, 199).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`);

/** A rule in a person's own words as a project's list keeps it: `{ entry, words }`, or `{ refusal }`. Its id is of its words, so that the same rule stands once. */
export function ruleEntry(text, ctx, none, nothing) {
  const words = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim() : "";
  if (words === "") return refuse(none, 400);
  if ([...words].length > RULE_MAX) return refuse(`A rule takes at most ${RULE_MAX} characters. ${nothing}`, 400);
  const unseen = todoUnseen({ rule: words });
  if (unseen !== null) return refuse(`The rule holds ${unseen.why}. ${nothing}`, 400);
  const line = words.split("\n")[0].trim();
  const entry = { id: `rule-${createHash("sha256").update(questionWords(words)).digest("hex").slice(0, 16)}`, question: ruleTitle(line), answer: words, at: (ctx.now ?? Date.now)(), by: "operator" };
  return { entry, words };
}

/**
 * Do this every time (issue #1745): the rule a person writes beside a no to a To do, `body.rule` for the project that `body.keep` names, in the
 * shape `keepAsked` answers. IT IS NO ANSWER to what the To do asked: every later run of the project reads it as a person's own words, and
 * nothing is refused by it. Its id is its words', so the same rule written twice stands once.
 */
export async function ruleAsked(body, settles, ctx) {
  const asked = body.keep ?? null;
  if (asked === null) return { lines: [], keep: null };
  if (!isProjectId(asked)) return refuse("keep must name the project the rule is for", 400);
  if (ctx.asked !== null && ctx.asked !== undefined) return refuse("Only a person writes a rule for a whole project, on the page of the To do; nothing was queued", 403);
  if (body.outcome === "done") return refuse("A To do that is Done keeps no rule: a rule says what pi has to do in place of asking. Nothing was queued", 400);
  const { entry, words, ...bad } = ruleEntry(body.rule, ctx, "Write what pi has to do every time, or take the tick off. Nothing was queued", "Nothing was queued");
  if (bad.refusal) return bad;
  if (settles === null || settles === undefined) return refuse("This To do is on no task of a project, so a rule has no project to stand in; send it without. Nothing was queued");
  const project = projectNow(settles.repo === undefined ? { kind: "local", item: settles.item } : settles, ctx);
  if (project === undefined) return refuse("The projects file could not be read, so which project this task is in is not known. Nothing was queued", 503);
  if (project !== asked) return refuse(`This task is ${project === null ? "in no project" : `in project ${project}`} now, not in ${asked}; reload the page and answer again. Nothing was queued`);
  const list = await Promise.resolve().then(() => ctx.a.fleet.settledAnswers.project(project)).catch(() => ({ unread: true }));
  if (!Array.isArray(list?.settled)) return refuse(`What project ${project} keeps already could not be read, so what this would replace is not known. Nothing was queued`, 503);
  const gone = replacedBy(list.settled, projectEntries([entry], { source: "rule", item: settles.item }));
  return { lines: [`Project ${project} keeps it as a rule: "${quoted(words)}". Every later run of the project reads it. It stands on ${KNOWLEDGE_PAGE} until a person takes it back there, also where you take this answer back.`, ...gone.map(goneLine(project))], keep: { project, rule: entry, item: settles.item, replaces: gone.map(({ entry: was }) => was.id) } };
}

/** Keep it, once the answer is in line. What stands behind the banner's words where it could not be, or null. */
export async function keepNow(keep, ctx) {
  if (keep === null || keep === undefined) return null;
  const got = await Promise.resolve().then(() => (keep.rule !== undefined ? ctx.a.fleet.settledAnswers.keepRule(keep.project, keep.rule, keep.item, keep.replaces) : ctx.a.fleet.settledAnswers.keepForProject(keep.project, keep.entries, keep.item, keep.replaces, keep.run))).catch(() => ({ error: "error" }));
  return got?.error === undefined ? null : got.error === "newer" ? `it is not kept for project ${keep.project}: a newer release of pi-dispatch wrote its list, so upgrade the console` : got.error === "moved" ? `it is not kept for project ${keep.project}: what it keeps changed since the preview, and this would take off an answer you were not shown` : got.mayStand === true ? `Valkey did not answer keeping it for project ${keep.project}, so it may or may not be kept there: look in the project's Settings` : `it is not kept for project ${keep.project}: its list could not be written`;
}

/**
 * The answers of `project`'s list that an answer taken back put there: `{ project, ids }`, or null for none. A list that could not be
 * read names every id the answer can have had, so that they still go.
 */
export async function keptByAnswer(settles, ctx) {
  const project = settles === null || settles === undefined ? null : projectNow(settles, ctx) ?? null;
  if (project === null || typeof ctx.a.fleet?.settledAnswers?.project !== "function") return null;
  const id = `${settles.id.slice(0, 16)}-${settles.generation}`;
  const ids = [id, ...[1, 2, 3, 4, 5].map((n) => `${id}-${n}`)];
  const got = await ctx.a.fleet.settledAnswers.project(project);
  return got.unread ? { project, ids } : ((found) => (found.length === 0 ? null : { project, ids: found }))(ids.filter((one) => got.settled.some((e) => e.id === one)));
}

/** Take them off again, once the answer is taken back (`keptByAnswer`). What stands behind the banner's words where that failed, or null. */
export async function dropKept(kept, ctx) {
  if (kept === null || kept === undefined) return null;
  const gone = await Promise.resolve().then(() => ctx.a.fleet.settledAnswers.dropForProject(kept.project, kept.ids)).catch(() => ({ error: "error" }));
  return gone?.error === undefined ? null : gone.mayStand === true ? `Valkey did not answer taking it off project ${kept.project}, so it may or may not be kept there: look in the project's Settings` : `project ${kept.project} still keeps it: take it off in the project's Settings`;
}
