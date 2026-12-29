import { questionSetText } from "@edgehero/pi-dispatch/request-contract";
import { CONVENTION, COUNCIL_NOW, DECIDING, drawCouncil, ended, LET_GO_ON, opened, voting } from "./council-goldens.mjs";
import { drawSet, SET } from "./question-set-goldens.mjs";
import { TASKS_NOW } from "./task-goldens.mjs";

// A council of a set of questions (issues #1241 and #1566, the WorkCouncilCalm and WorkQuestionsCalm cards): the card's three questions on api#131, voted on one by one,
// on the council's own page and beside each question where a person answers them. Each record is counted by the worker's own rules, as in `council-goldens.mjs`.

const MEMBERS = [0, 1, 2];
const MICROS = [21_000, 12_000, 3000];
const WHY = Object.freeze({
  limit: ["Billing meters per key, so the two cannot disagree.", "The docs say per key.", "Per key is the smaller change."],
  "at-limit": ["A queue hides that the limit was reached.", "The export page shows a queue already.", "Refusing costs nothing to run."],
  start: ["Nothing breaks if it waits for the launch.", "The changelog names the launch.", "One announcement in place of two."],
});
/** The card's three, asked with no "it" in any of them: each says what it is about. */
export const COUNCIL_SET = Object.freeze(SET.map((q) => ({ ...q })));
/** One that only words can answer, beside the first two. */
export const WITH_WORDS = Object.freeze([SET[0], SET[1], { key: "name", name: "Name", question: "What do we call the limit in the docs?" }]);

/**
 * The record of a council on `questions`, asked and counted: `picks` each member's choice on each question in round 2, `null` for one nobody is asked about, and
 * `sure` how sure a member is of one, `(member, question) => word`.
 */
export function setRecord({ questions = COUNCIL_SET, picks = [["per-key", "refuse", "launch"], ["per-key", "queue", "launch"], ["per-key", "refuse", "launch"]], sure = () => "likely", classed = () => CONVENTION, council, flagged = false, at, ...over } = {}) {
  const asked = (i) => picks[0][i] !== null;
  const rows = questions.map((q, i) => ({
    key: q.key, choices: (q.choices ?? []).map((c) => c.key), vote: asked(i), never: null, classable: asked(i) ? "whole" : null, asked: asked(i), classed: asked(i) ? classed(i) : null,
    looks: asked(i) ? MEMBERS.map((member) => ({ member, act: "code", besides: [], language: "en", refers: 0, found: 0, costMicros: 4000, ms: 900 })) : [],
    votes: asked(i) ? [1, 2].flatMap((round) => MEMBERS.map((member) => ({ member, round, choice: round === 1 && member === 2 && i === 0 ? "per-account" : picks[member][i], sure: sure(member, i), enough: true, flagged: flagged && round === 2 && member === 2, costMicros: null, ms: null }))) : [],
    conditions: [], outcomes: [], lean: null, would: null, chose: null,
  }));
  const calls = [1, 2].flatMap((round) => MEMBERS.map((member) => ({ member, round, enough: true, flagged: flagged && round === 2 && member === 2, costMicros: MICROS[member], ms: 21_000 })));
  const settles = rows.every((q) => q.vote);
  return ended(voting({ ...opened({ choices: [], counts: { priority: "blocking", blocks: 1, choices: 0, details: 1, links: 0, questions: questions.length }, ...(council ? { council } : {}), ...(at === undefined ? {} : { at }) }), v: 2, settles, questions: rows }), { votes: calls, looks: [], ...(flagged ? { stop: "flagged" } : {}), ...over });
}
/** Its private half: the questions as pi wrote them, and why each member chose what it chose. */
export const setText = (record, questions = COUNCIL_SET) => ({
  ask: questionSetText(questions), summary: null, choices: [], questions: questions.map((q) => ({ key: q.key, name: q.name, ask: q.question, choices: (q.choices ?? []).map((c) => ({ key: c.key, label: c.label, effect: c.effect ?? null })) })),
  reasons: record.questions.flatMap((q) => q.votes.map((v) => ({ member: v.member, round: v.round, question: q.key, text: WHY[q.key][v.member] }))),
});
const of = (over = {}, questions = over.questions ?? COUNCIL_SET) => { const record = setRecord({ ...over, questions }); return { record, text: setText(record, questions) }; };
const AGREE = [["per-key", "refuse", "launch"], ["per-key", "refuse", "launch"], ["per-key", "refuse", "launch"]];
/** Split on the second question, so all three are the person's, with the votes on the others beside them. */
export const SET_SPLIT = (over = {}) => of(over);
/** All three the same on each. */
export const SET_WOULD = (over = {}) => of({ picks: AGREE, ...over });
/** The third takes words alone, so the set is a person's whatever the members say of the others. */
export const SET_WORDS_ONE = (over = {}) => of({ questions: WITH_WORDS, picks: AGREE.map(([a, b]) => [a, b, null]), ...over });
export const SET_SETTLED = (over = {}) => { const got = SET_WOULD({ council: DECIDING }); return { ...got, record: { ...got.record, outcomes: ["settled"], settled: { at: got.record.endedAt + 2000, runId: LET_GO_ON }, ...over } }; };
/** What the person then answered: `chose` by question, whether they agreed each time. */
export const answeredSet = (got, chose, over = {}) => ({ ...got, record: { ...got.record, questions: got.record.questions.map((q, i) => ({ ...q, chose: chose[i] === null ? null : { choice: chose[i], agreed: q.would === null ? null : chose[i] === q.would } })), person: { choice: null, by: "person", at: COUNCIL_NOW - 9 * 60_000, ended: null, agreed: got.record.questions.every((q) => q.would !== null) ? got.record.questions.every((q, i) => q.would === chose[i]) : null, ...over } } });

/** Asked when its row on the task was, 26 minutes ago. */
const ASKED = Object.freeze({ at: TASKS_NOW - 26 * 60_000 });
const beside = (got, questions = COUNCIL_SET, opts = {}) => drawSet(questions, { ...opts, council: got });
export const COUNCIL_SET_DRAW = Object.freeze({
  "council-set.operator": () => drawCouncil({ councils: [SET_SPLIT()] }),
  "council-set.viewer": () => drawCouncil({ councils: [SET_SPLIT()], role: "viewer" }),
  "council-set-words.operator": () => drawCouncil({ councils: [SET_WORDS_ONE()] }),
  "council-set-settled.operator": () => drawCouncil({ councils: [SET_SETTLED()], council: DECIDING }),
  "council-set-missed.operator": () => drawCouncil({ councils: [answeredSet(SET_WOULD(), ["per-key", "queue", "launch"])] }),
  "council-set-list.operator": () => drawCouncil({ councils: [SET_WOULD()], run: null }),
  // Where a person answers: what the council said stands beside each question, and picks nothing.
  "task-set-council.operator": () => beside(SET_SPLIT(ASKED)),
  "task-set-council.viewer": () => beside(SET_SPLIT(ASKED), COUNCIL_SET, { role: "viewer" }),
  "task-set-council-words.operator": () => beside(SET_WORDS_ONE(ASKED), WITH_WORDS),
});
export const COUNCIL_SET_PANEL_STATES = Object.freeze(Object.keys(COUNCIL_SET_DRAW));
