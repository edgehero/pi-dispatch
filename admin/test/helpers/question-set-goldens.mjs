import { questionSetText } from "@edgehero/pi-dispatch/request-contract";
import { setAnswerOf } from "@edgehero/pi-dispatch/question-set";
import { ANSWER_WITHDRAW_REFUSALS } from "../../src/job-actions.mjs";
import { drawNeeds, needsFleet } from "./needs-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";
import { ANSWER_JOB, ASK, PLAN, TEXTS, drawTask, gh, inLine, taskFleet } from "./task-page-goldens.mjs";

// A set of questions (issue #1566, the WorkQuestionsCalm card): the card's three questions on api#131, on its task in every state it
// draws, on the board and in Needs you; one question alone, five of them with the longest words the contract lets through, a set
// asked again, one with images, one answered, one its console cannot answer, and what a read-only console and a viewer read.

const MIN = 60_000;
const API131 = gh("api", 131);
const Q = ASK.question.id;

/** The card's questions. */
export const SET = Object.freeze([
  {
    key: "limit", name: "Limit", question: "What does the export limit count?", text: "The issue asks for 60 exports a minute, once per key and once per account. pi can build either.",
    details: [{ title: "What pi checked", body: "It read the issue, the limiter and the billing meter. The limiter counts requests per key today." }],
    choices: [
      { key: "per-key", label: "Per API key", note: "Each key has its own limit", why: "The issue's example counts per key, and billing meters per key. A team can split its work over keys.", effect: "Adds the limit to the key check, with a test for two keys of one account", undo: "One setting changes it to per account. Nothing is stored per key" },
      { key: "per-account", label: "Per account", note: "All keys of a team share one", why: "sam asked for it on the issue: their team shares its keys.", effect: "Adds the limit to the account, and a migration that merges its counters", undo: "The migration stays; the limit moves back to the key" },
      { key: "both", label: "Both", note: "Whichever comes first" },
    ],
    suggested: "per-key",
  },
  {
    key: "at-limit", name: "At the limit", question: "What happens at the limit?",
    choices: [{ key: "refuse", label: "Refuse and say when", note: "The answer says when to try again", why: "The export page can show the time, so nobody has to guess.", effect: "Answers 429 with the seconds left", undo: "One line turns it into a queue" }, { key: "queue", label: "Queue the export", note: "It starts by itself, later" }],
    suggested: "refuse",
  },
  { key: "start", name: "Start", question: "When does the limit start?", choices: [{ key: "launch", label: "With the billing launch", note: "15 Jan, for everyone at once" }, { key: "at-once", label: "At once", note: "As soon as it merges" }] },
]);
const W = (n) => "W".repeat(n);
/** Five questions at the contract's bounds, with nowhere to break. */
const LONGEST = Object.freeze(Array.from({ length: 5 }, (_, i) => ({ key: `q${i}`, name: W(20), question: W(200), text: W(600), details: [{ title: W(60), body: W(1500) }, { title: W(60), body: W(1500) }], choices: Array.from({ length: 4 }, (_x, k) => ({ key: `c${k}`, label: W(40), note: W(60), why: W(280), effect: W(140), undo: W(140) })), suggested: "c1" })));
const PICTURED = Object.freeze([{ ...SET[0], details: [{ ...SET[0].details[0], images: [{ file: "limit.png", caption: "One team with 3 keys, at 60 exports a minute", size: 86_016 }, { file: "limit.svg", caption: "The same as a drawing", held: "svg" }] }] }, SET[1], SET[2]]);

const requestOf = (questions, over = {}) => ({ summary: "The export limit needs three decisions before pi can build it.", questions, blocks: [{ ref: "api#140", kind: "issue", why: "its fix waits for the limit" }], ...over });
const textsOf = (questions, over) => ({ ...TEXTS, [Q]: { text: questionSetText(questions), request: requestOf(questions, over) } });
const row = (questions, over = {}) => ({ ...ASK, question: { ...ASK.question, options: "free-text", choiceKeys: undefined, ...over.question }, request: { priority: "blocking", blocks: 1, choices: 0, details: 0, links: 0, questions: questions.length, ...over.request } });

/** The task's own page with `questions` asked on it; `opts` are `drawTask`'s, `asked` the question's own facts, `council` what its project's council made of it, `{ record, text }`. */
export const drawSet = async (questions, { asked = {}, request = {}, counts = {}, over = {}, checks = {}, council = null, ...opts } = {}) => drawTask(API131, { parked: [{ ...row(questions, { question: asked, request: counts }), ...(council === null ? {} : { council: council.record }) }], fleet: (s) => taskFleet(s, { texts: textsOf(questions, request), checks, over: { ...(council === null ? {} : { councils: { textsOf: async () => ({ [council.record.id]: council.text }), settledOn: async () => [] } }), ...over } }), ...opts });
const board = async (questions, { role = "operator", readOnly = false, query = "" } = {}) => {
  const snapshot = await tasksSnapshot({ parked: [row(questions)] });
  return drawTasks({ snapshot, role, readOnly, query, fleet: { ...tasksFleet(snapshot), requestTexts: async () => ({ texts: textsOf(questions) }) } });
};
const needs = async (questions, { role = "operator", readOnly = false } = {}) => {
  const snapshot = await tasksSnapshot({ parked: [row(questions)] });
  return drawNeeds({ snapshot, role, readOnly, fleet: { ...needsFleet(snapshot), requestTexts: async () => ({ texts: textsOf(questions) }) } });
};
/** What a person sent: every answer, or a question back; as the withdraw planner reads it off the job in line. */
export const ANSWERS = Object.freeze([{ key: "limit", choice: "per-key" }, { key: "at-limit", choice: "refuse" }, { key: "start", words: "On 1 Feb, with a mail to customers first" }]);
export const ASKS_BACK = Object.freeze([{ key: "limit", choice: "per-key" }, { key: "start", ask: "What do customers see on the first day?" }]);
const said = (set) => ({ ...PLAN, said: { decision: null, label: null, words: null, set } });
const answered = async (plan) => { const { snapshot } = await inLine({}, { ...row(SET), answering: ANSWER_JOB }); return drawTask(API131, { snapshot, fleet: (s) => taskFleet(s, { texts: textsOf(SET), over: { answerBackCheck: async () => plan } }) }); };

export const QUESTION_SET_DRAW = Object.freeze({
  "task-set.operator": () => drawSet(SET),
  "task-set.viewer": () => drawSet(SET, { role: "viewer" }),
  "task-set-read-only.operator": () => drawSet(SET, { readOnly: true }),
  "task-set-one.operator": () => drawSet([SET[0]]),
  "task-set-words.operator": () => drawSet([SET[2], { key: "name", name: "Name", question: "What do we call the limit in the docs?" }]),
  "task-set-again.operator": () => drawSet([{ ...SET[2], text: "You asked what customers see on the first day: a line on the export page, from a week before." }], { asked: { generation: 2, askCount: 2 } }),
  "task-set-images.operator": () => drawSet(PICTURED, { request: { imagesHost: "mini2", held: { secrets: 0, links: 0, images: { svg: 1 } } }, counts: { images: 1 }, over: { requestImages: async () => ({ "gh-2f6a": { state: "kept", files: { "limit.png": { type: "image/png", size: 86_016 } } } }) } }),
  "task-set-fresh.operator": () => drawSet(SET, { asked: { mode: "fresh" } }),
  "task-set-elsewhere.operator": () => drawSet(SET, { checks: { "gh-2f6a": { refusal: "gh-2f6a parked on a pull request, whose reply must carry the trigger phrase (the receiver's rule: its key needs the head branch); answer on the forge" } } }),
  "task-set-long.operator": () => drawSet(LONGEST),
  "task-set-answered.operator": () => answered({ plan: said({ asks: false, questions: 3 }), auditSeq: 45 }),
  "task-set-asked-back.operator": () => answered({ plan: said({ asks: true, questions: null }), auditSeq: 46 }),
  "task-set-taken.operator": () => answered({ refusal: ANSWER_WITHDRAW_REFUSALS.taken, why: "taken", answer: { what: "answer", by: "ops", at: TASKS_NOW - 4 * MIN, target: "acme/api#131", said: { decision: null, label: null, words: null, set: { asks: false, questions: 3 } } }, auditSeq: 45 }),
  "tasks-set.operator": () => board(SET),
  "tasks-set.viewer": () => board(SET, { role: "viewer" }),
  "tasks-set-open.operator": () => board(SET, { query: `open=${encodeURIComponent(API131)}` }),
  "needs-set.operator": () => needs(SET),
  "needs-set.viewer": () => needs(SET, { role: "viewer" }),
  "needs-set-read-only.operator": () => needs(SET, { readOnly: true }),
});
export const QUESTION_SET_PANEL_STATES = Object.freeze(Object.keys(QUESTION_SET_DRAW));
/** The one text those answers are sent as. */
export const ANSWER_TEXT = setAnswerOf(SET, ANSWERS).text;
