import { projectEntries, settledEntries } from "../../../worker/src/settled.mjs";
import { questionSetText } from "@edgehero/pi-dispatch/request-contract";
import { ANSWER_TEXT, SET, drawSet } from "./question-set-goldens.mjs";
import { TASKS_NOW } from "./task-goldens.mjs";
import { councilSettingsPage } from "./council-settings-goldens.mjs";
import { ASK, ASK_TEXT, TEXTS, drawTask, gh, taskFleet } from "./task-page-goldens.mjs";

// What is settled on a task (issue #1568, the WorkQuestionsCalm card): the answers a person gave to the card's set and one on the forge
// before it, as the worker keeps them, on the task while pi works; beside a question that is asked again and says what changed;
// what a viewer and a read-only console read; more than the list shows with the longest answer; and one that could not be read.

const HOUR = 3_600_000;
const ago = (ms) => TASKS_NOW - ms;
export const SETTLED_ITEM = gh("web", 520);
const Q = ASK.question.id;
const record = (id, over = {}) => ({ id: id.repeat(32), generation: 1, flow: "fix", key: "limit", options: "free-text", text: "", ...over });

/** The set's three answers, newer than one a person gave in a comment. */
export const SETTLED = Object.freeze([
  ...settledEntries(record("1a", { flow: "plan", key: "page", text: "Does the empty state replace the table, or stand above it?" }), { words: "Replace it. An empty table says nothing.", at: ago(50 * HOUR), by: "forge" }),
  ...settledEntries(record("2b", { request: { questions: SET }, text: questionSetText(SET) }), { words: ANSWER_TEXT, at: ago(3 * HOUR), by: "operator" }),
]);
const MANY = Object.freeze(Array.from({ length: 11 }, (_, i) => settledEntries(record((10 + i).toString(16).padStart(2, "0"), { key: `k${i}`, text: i === 9 ? "W".repeat(200) : `Question ${i + 1} of a long task?` }), { words: i === 10 ? "W".repeat(900) : i === 9 ? "Two lines:\nthe second one." : `Answer ${i + 1}`, at: ago((20 - i) * HOUR), by: "panel" })[0]));

/** `drawTask` with `settled` on the task, `got` in its place for a read that failed. */
const over = (settled, got = { settled }, project = []) => ({ settledAnswers: { read: async () => got, project: async () => ({ settled: project }) } });
const draw = (item, settled, { got, project, ...opts } = {}) => drawTask(item, { fleet: (s) => taskFleet(s, { over: over(settled, got, project) }), ...opts });
/** What a person keeps for the whole project: two answers of the set, and one given on another task before. */
export const PROJECT_SETTLED = Object.freeze([
  ...projectEntries(settledEntries(record("3c", { flow: "plan", key: "wording", text: "Which word do our pages use for a customer: account or client?" }), { words: "Account, everywhere", at: ago(200 * HOUR), by: "operator" }), { source: "answer", item: "github:acme/billing#88" }),
  ...projectEntries(SETTLED.slice(1, 3), { source: "answer", item: "github:acme/billing#131" }),
]);
/** The project's Settings with `got` on its list. */
export const drawProject = (got, opts = {}) => councilSettingsPage({ page: "project-answers", settledAnswers: { project: async () => got }, ...opts });
/** The one question of the task page's card, asked again: the limit was settled per key, and pi says what is new since. */
const CHANGED = "sam wrote on the issue that their team shares its keys, which nobody knew when it was answered.";
const again = (opts = {}) => drawTask(gh("api", 131), { fleet: (s) => taskFleet(s, { texts: { ...TEXTS, [Q]: { ...ASK_TEXT, request: { ...ASK_TEXT.request, changed: CHANGED } } }, over: over([SETTLED[1]]) }), ...opts });

export const SETTLED_DRAW = Object.freeze({
  "task-settled.operator": () => draw(SETTLED_ITEM, SETTLED),
  "task-settled.viewer": () => draw(SETTLED_ITEM, SETTLED, { role: "viewer" }),
  "task-settled-read-only.operator": () => draw(SETTLED_ITEM, SETTLED, { readOnly: true }),
  "task-settled-long.operator": () => draw(SETTLED_ITEM, MANY),
  "task-settled-unread.operator": () => draw(SETTLED_ITEM, [], { got: { unread: true } }),
  // What the project keeps for all its tasks holds on this one too: one line that leads to its Settings, also where the task has none.
  "task-settled-project.operator": () => draw(SETTLED_ITEM, SETTLED, { project: PROJECT_SETTLED }),
  "task-settled-project-only.viewer": () => draw(SETTLED_ITEM, [], { project: PROJECT_SETTLED.slice(0, 1), role: "viewer" }),
  "project-settled.operator": () => drawProject({ settled: PROJECT_SETTLED }),
  // Issue #1745: a rule a person wrote beside a no to a To do, to change or take back.
  "project-settled-rule.operator": () => drawProject({ settled: [...PROJECT_SETTLED, ...projectEntries([{ id: "rule-5e1f0a7c93b2d468", question: "Look on a site before you ask a person to write to somebody.", answer: "Look on a site before you ask a person to write to somebody.\nIf it is closed to you, ask for the site.", at: ago(2 * HOUR), by: "operator" }], { source: "rule", item: "github:acme/billing#131" })] }),
  "project-settled.viewer": () => drawProject({ settled: PROJECT_SETTLED }, { role: "viewer" }),
  "project-settled-none.operator": () => drawProject({ settled: [] }),
  "project-settled-unread.operator": () => drawProject({ unread: true }),
  "task-asked-again.operator": () => again(),
  "task-asked-again.viewer": () => again({ role: "viewer" }),
  "task-set-changed.operator": () => drawSet([{ ...SET[0], changed: CHANGED }, SET[2]], { over: over([SETTLED[1]]) }),
});
export const SETTLED_PANEL_STATES = Object.freeze(Object.keys(SETTLED_DRAW));
