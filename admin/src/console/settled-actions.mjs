/**
 * What a person does about an answer that stands on a task, or for a whole project (issue #1568, `REQ-SETTLED-ANSWERS`, the
 * WorkQuestionsCalm card's What is settled and the WorkProjectSettingsCalm card's What pi does not ask again): lets pi ask it again. Acts of
 * the console's one table, a person's alone (`action-policy.mjs`), each of which takes the one answer off its list and writes nothing else.
 *
 *   settled-drop           Let pi ask again: later runs and reviews no longer get the answer, and a run may ask the question again.
 *   settled-project-drop   The same for one a person kept for every run of a project; the task it was given on keeps it.
 *   settled-rule-change    A rule a person wrote for every run of a project (issue #1745), in other words: one write, so it is never on the list twice or not at all.
 *
 * It starts nothing, changes no answer a run already has, and says nothing on the forge. The preview shows the question and its
 * answer to the operator who asked for it; the audit row names the task or the project alone, since an answer is a person's words.
 */
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { PROJECT_SETTLED_SOURCES, projectEntries, replacedBy } from "@edgehero/pi-dispatch/settled";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { writeUnanswered } from "../job-actions.mjs";
import { shortRef } from "../words.mjs";
import { goneLine, projectOfItem, ruleEntry } from "./project-keep.mjs";

export const SETTLED_ACTION_NAMES = Object.freeze(["settled-drop", "settled-project-drop", "settled-rule-change"]);
/** An answer's id on its task, as the worker writes it: the question's id cut short, its generation and its place in a set. */
const ID_RE = /^[0-9a-f]{16}-[1-9][0-9]{0,8}(?:-[1-5])?$/;
const SHOWN_MAX = 280;

const UNREAD = "What is settled on this task could not be read, so nothing was changed. Try again in a moment.";
const GONE = "This answer is settled on the task no more: someone took it off, or a newer answer took its place. Read the task again.";
const PROJECT_UNREAD = "What is settled for this project could not be read, so nothing was changed. Try again in a moment.";
const PROJECT_GONE = "This answer is settled for the project no more: someone took it off, or a newer answer took its place. Read the list again.";
const FAILED = Object.freeze({
  newer: "A newer release of pi-dispatch wrote these settled answers, so this console cannot change them. Upgrade the console.",
  contended: "Other writes to these settled answers kept winning, so nothing was changed. Try again.",
});
/** An answer whose taking off was sent and not answered (issue #1614). */
const UNANSWERED = Object.freeze({ what: "The answer", done: "taken off", asked: "taking it off", next: "Read the list again before you try once more." });
const refuse = (refusal, status = 409) => ({ refusal, status });
const cut = (words) => { const line = words.replace(/\s+/g, " ").trim(); return line.length > SHOWN_MAX ? `${line.slice(0, SHOWN_MAX - 1).trimEnd()}…` : line; };

/** The project that keeps `entry` of `item` for all its runs too, or null: taken off the task alone, it would still stand here. */
async function alsoWide(item, entry, ctx) {
  const read = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
  const project = projectOfItem(item, read?.projects);
  if (project === null || typeof ctx.a.fleet.settledAnswers.project !== "function") return null;
  const got = await ctx.a.fleet.settledAnswers.project(project);
  return !got.unread && got.settled.some((e) => e.id === entry.id) ? project : null;
}

const drop = {
  name: "settled-drop", kind: "settled-drop", paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const { item, id } = body ?? {};
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    if (typeof id !== "string" || !ID_RE.test(id)) return refuse("id must name an answer that is settled on the task", 400);
    const got = await ctx.a.fleet.settledAnswers.read(item);
    if (got.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
    const entry = got.settled.find((e) => e.id === id);
    if (entry === undefined) return refuse(GONE, 404);
    const ref = shortRef(item);
    const wide = await alsoWide(item, entry, ctx);
    return {
      target: item,
      payload: { item, id },
      plan: { ref },
      summary: [`Let pi ask again on ${ref}`, `Asked: ${cut(entry.question)}`, `Answered: ${cut(entry.answer)}`, ...(wide === null ? ["Later runs and reviews no longer get this answer, and one of them may ask the question again"] : [`Project ${wide} keeps this answer too, so its runs still get it, on this task as well: take it off in the project's Settings to let pi ask again`]), "A run that works now keeps the answers it started with"],
    };
  },
  async apply(entry, ctx) {
    const got = await ctx.a.fleet.settledAnswers.drop(entry.payload?.item, entry.payload?.id);
    if (got.error !== undefined) return FAILED[got.error] === undefined ? writeUnanswered(got, UNANSWERED) : { invalid: FAILED[got.error] };
    return got.dropped === null ? { invalid: GONE } : { ok: true };
  },
};

const projectDrop = {
  name: "settled-project-drop", kind: "settled-project-drop", paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const { project, id } = body ?? {};
    if (!isProjectId(project)) return refuse("project must name a project", 400);
    if (typeof id !== "string" || !Object.values(PROJECT_SETTLED_SOURCES).some((re) => re.test(id))) return refuse("id must name an answer that is settled for the project", 400);
    const got = await ctx.a.fleet.settledAnswers.project(project);
    if (got.unread) return { ...refuse(PROJECT_UNREAD, 503), state: "valkey" };
    const entry = got.settled.find((e) => e.id === id);
    if (entry === undefined) return refuse(PROJECT_GONE, 404);
    if (entry.source === "rule") return { target: project, payload: { project, id }, plan: { project, rule: entry.answer }, summary: [`Take the rule back in project ${project}`, `The rule: ${cut(entry.answer)}`, "Later runs of the project no longer read it. A run that works now has it still"] };
    return {
      target: project,
      payload: { project, id },
      plan: { project },
      summary: [`Let pi ask again in project ${project}`, `Asked: ${cut(entry.question)}`, `Answered: ${cut(entry.answer)}`, "Later runs and reviews of the project no longer get this answer, and one of them may ask the question again", ...(entry.item === undefined ? [] : [`${shortRef(entry.item)}, where it was given, keeps it`]), ...(entry.source === "goal" ? ["The project's Roadmap still says that it is decided: take the answer back there to be asked again"] : []), "A run that works now keeps the answers it started with"],
    };
  },
  async apply(entry, ctx) {
    const got = await ctx.a.fleet.settledAnswers.dropForProject(entry.payload?.project, [entry.payload?.id]);
    if (got.error !== undefined) return FAILED[got.error] === undefined ? writeUnanswered(got, UNANSWERED) : { invalid: FAILED[got.error] };
    return got.dropped.length === 0 ? { invalid: PROJECT_GONE } : { ok: true };
  },
};

const RULE_GONE = "This rule is not the project's any more: someone changed it or took it back. Read the list again.";
const ruleChange = {
  name: "settled-rule-change", kind: "settled-rule-change", paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const { project, id, rule } = body ?? {};
    if (!isProjectId(project)) return refuse("project must name a project", 400);
    if (typeof id !== "string" || !PROJECT_SETTLED_SOURCES.rule.test(id)) return refuse("id must name a rule of the project", 400);
    const { entry, words, ...bad } = ruleEntry(rule, ctx, "Write what pi has to do every time. To have no rule, take it back", "Nothing was changed.");
    if (bad.refusal) return bad;
    const got = await ctx.a.fleet.settledAnswers.project(project);
    if (got.unread) return { ...refuse(PROJECT_UNREAD, 503), state: "valkey" };
    const was = got.settled.find((e) => e.id === id);
    if (was === undefined) return refuse(RULE_GONE, 404);
    if (was.answer === words) return refuse("These are the rule's words already. Nothing was changed.", 400);
    const others = got.settled.filter((e) => e.id !== id);
    if (others.some((e) => e.id === entry.id)) return refuse("The project has a rule with these words already. Take this one back in place of changing it.");
    const gone = replacedBy(others, projectEntries([entry], { source: "rule", item: was.item }));
    return {
      target: project,
      payload: { project, id, entry, item: was.item, replaces: gone.map(({ entry: one }) => one.id) },
      plan: { project, id: entry.id, was: was.answer },
      summary: [`Change a rule of project ${project}`, `It was: ${cut(was.answer)}`, `It becomes: ${cut(words)}`, "Every later run of the project reads it in these words. A run that works now has the old ones still", ...gone.map(goneLine(project))],
    };
  },
  async apply(entry, ctx) {
    const { project, id, entry: rule, item, replaces } = entry.payload ?? {};
    const got = await ctx.a.fleet.settledAnswers.keepRule(project, rule, item, replaces, id);
    if (got.error === "moved") return { invalid: RULE_GONE };
    if (got.error !== undefined) return FAILED[got.error] === undefined ? writeUnanswered(got, { what: "The rule", done: "changed", asked: "changing it", next: "Read the list again before you try once more." }) : { invalid: FAILED[got.error] };
    return { ok: true };
  },
};

export const SETTLED_ACTIONS = [drop, projectDrop, ruleChange];

export const SETTLED_WRITE_RULES = Object.freeze({
  "settled-drop": {
    fields: ["item", "id"], danger: false,
    undo: () => "The next answer to the question settles it again.",
    inverse: () => null,
    confirmLabel: () => "Let pi ask again",
    done: (out) => `pi may ask again on ${out.plan.ref}`,
  },
  "settled-project-drop": {
    fields: ["project", "id"], danger: false,
    undo: (out) => (out?.plan?.rule === undefined ? "Answer the question again, with the box for the whole project ticked." : "Write it again beside an answer to a To do, with the box for every time ticked."),
    inverse: () => null,
    confirmLabel: (out) => (out?.plan?.rule === undefined ? "Let pi ask again" : "Take it back"),
    done: (out) => (out.plan.rule === undefined ? `pi may ask again in project ${out.plan.project}` : `project ${out.plan.project} has this rule no more`),
  },
  "settled-rule-change": {
    fields: ["project", "id", "rule"], danger: false,
    undo: () => "Change it back to the words it had.",
    inverse: (out) => ({ action: "settled-rule-change", body: { project: out.plan.project, id: out.plan.id, rule: out.plan.was } }),
    confirmLabel: () => "Change the rule",
    done: (out) => `a rule of project ${out.plan.project} has other words now`,
  },
});
