/**
 * What waits for a person over all projects (issue #1363, the WorkProjectsCalm card's Across projects): Needs you's own items
 * (`needsItemsOf`) and the one number (`needsCountOf`), grouped by the project each belongs to. NO SECOND RULE: what counts, for
 * whom and since when is `needsOf`'s, so this figure, the sidebar's and Needs you's are one for the same data and the same reader.
 */
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { NEED_KINDS } from "./needs-you.mjs";
import { needsCountOf, needsItemsOf, needsOf, projectsByJob } from "./panels/overview.mjs";
import { plural } from "./panels/common.mjs";

const read = new WeakMap();

/**
 * `{ need, number, by, lone, unlisted }`: the rule's own result, the one number (null where the questions were not read), each listed
 * project's items by its id, the items of no project in the list, and how many the number holds that no row could be drawn for
 * (past the rows read), whose project is not known.
 */
export function needsAcross(view) {
  if (read.has(view)) return read.get(view);
  const s = view.data.snapshot;
  const need = needsOf(s, { now: view.now });
  const number = needsCountOf(need);
  const ids = new Set((Array.isArray(s.projects?.projects) ? s.projects.projects : []).map((p) => p?.id));
  const by = new Map();
  const lone = [];
  const items = needsItemsOf(need, view, projectsByJob(s));
  for (const it of items) {
    if (!ids.has(it.project)) lone.push(it);
    else by.set(it.project, [...(by.get(it.project) ?? []), it]);
  }
  const got = { need, number, by, lone, unlisted: number === null ? 0 : Math.max(0, number.count - items.length) };
  read.set(view, got);
  return got;
}

const isRequest = (it) => NEED_KINDS[it.kind]?.request === true;
/** What is to decide and no request, by its kind: each raised task there is a merge or how a task ends, as Home's headline counts them. */
const DECIDE_WORDS = Object.freeze({ roadmap: "roadmap", "workflow-stopped": "workflow" });

/**
 * What `items` are, in few words, in Home's headline's words: `["3 questions", "1 approval", "2 to fix"]`. Whatever has no word of its
 * own is to decide or to fix by its kind (`NEED_KINDS`), so the parts always add up to all of them. `more` counts what no row was drawn
 * for: `{ questions, failed }`.
 */
export function needParts(items, more = { questions: 0, failed: 0 }) {
  const n = (test) => items.filter(test).length;
  const todos = n((it) => isTodo(it.request?.question));
  const approvals = n((it) => it.kind === "approval" && !isTodo(it.request?.question));
  const questions = n(isRequest) - todos - approvals + more.questions;
  const decide = items.filter((it) => !isRequest(it) && NEED_KINDS[it.kind]?.of === "decide");
  const kinds = Object.entries(DECIDE_WORDS).map(([kind, word]) => [decide.filter((it) => it.kind === kind).length, word]);
  const merges = decide.filter((it) => !Object.hasOwn(DECIDE_WORDS, it.kind)).length;
  const failed = n((it) => it.kind === "failed") + more.failed;
  const fix = items.length + more.failed + more.questions - questions - approvals - todos - decide.length - failed;
  return [
    [questions, plural(questions, "question")], [approvals, plural(approvals, "approval")], [todos, plural(todos, "To do")],
    ...kinds.map(([k, word]) => [k, `${plural(k, word)} to decide`]), [merges, `${plural(merges, "merge")} to decide`],
    [failed, plural(failed, "failed job")], [fix, `${fix}${failed > 0 ? " more" : ""} to fix`],
  ].filter(([k]) => k > 0).map(([, words]) => words);
}

/** Why an item belongs to no project, by its kind: a machine, a subscription and an always-on automation are nobody's; the rest is of work. */
const NOBODYS = Object.freeze({ doctor: "a machine", "subscription-sign-in": "a subscription", "subscription-used": "a subscription", "included-credit": "a subscription", resident: "an always-on automation", "resident-question": "an always-on automation", "wait-unclear": "an automation's wait check", "workflow-stopped": "a workflow" });
/** `{ whose, work }`: the things among `items` that are no project's, each named once, and how many are of a repository or folder no project has. */
export function loneOf(items) {
  const whose = [...new Set(items.map((it) => NOBODYS[it.kind]).filter((w) => w !== undefined))];
  return { whose, work: items.filter((it) => NOBODYS[it.kind] === undefined).length };
}
