/**
 * A project's Roadmap by goal (issue #1674, the WorkRoadmapCalm card), each state as the whole page, over the goals pages' sample (`goals-goldens.mjs`): what each goal has here, what a move
 * does to it and how each item stands are what the console and the worker's rules make of it.
 */
import { ENDS, GOALS, ID, MAIN, SAMPLE, ago, dayOn, drawGoals, gh, road } from "./goals-goldens.mjs";

const sam = { by: "sam", role: "person", at: ago(20) };
export const PLACED = { now: [131, 158, 159], next: [163, 170], later: [97], blocked: { 163: [131] }, forecast: { 131: [0, 3], 158: [-1, 6], 159: [0, 2], 163: [5, 4], 170: [9, 5], 97: [20, 5] } };
const at = (hours) => new Date(ago(0, hours)).toISOString();
const move = (n, from, to, more = {}) => ({ ref: gh("api", n), from, to, kind: "move", outcome: "applied", ...more });
const LOG = [
  { at: at(2), outcome: "applied", writer: { kind: "roadmap-job", jobId: "cron:1:1765" }, applied: 2, changes: [move(170, "later", "next", { goal: ID.exports }), move(159, "next", "now")] },
  { at: at(4), outcome: "applied", kind: "person-move", ref: gh("api", 97), from: "next", to: "later", writer: { kind: "person", by: "sam" } }, { at: at(30), outcome: "applied", kind: "person-move", ref: gh("api", 131), from: "next", to: "now", writer: { kind: "person", by: "sam" } },
];
const ASK = (n, from, to, why) => ({ kind: to === "now" ? "into-now" : "out-of-now", ref: gh("api", n), from, to, why });
export const PROPOSAL = { basis: null, roadmap: null, at: at(2), changes: [], requests: [ASK(159, "now", "later", "Nothing needs it."), ASK(170, "next", "now", "It ends the goal's path.")] };
const roadmapOf = (placed = PLACED, more = {}) => { const read = road("api", placed); return { ...read, current: { ...read.current, id: "0123456789abcdef", at: at(2), writer: { kind: "roadmap-job", jobId: "cron:1:1765" } }, log: LOG, proposal: PROPOSAL, last: { at: at(2), outcome: "applied", jobId: "cron:1:1765" }, pins: {}, plans: [], asks: [], ...more }; };
const KEPT_BY = { mode: "keep", nowLimit: 5, movesPerUpdate: 5, alone: ["reorder", "next-later"] };
export const sampleOf = ({ placed, read, ...more } = {}) => ({ projects: SAMPLE.projects.map((p) => (p.id === "api" ? { ...p, roadmap: KEPT_BY } : p)), roadmaps: { ...SAMPLE.roadmaps, api: roadmapOf(placed, read) }, ...more });
const draw = (sample = {}, { query = "id=api", ...opts } = {}) => async () => { const got = await drawGoals("project-roadmap", { query, sample: sampleOf(sample), ...opts }); if (got.status !== 200) throw new Error(`HTTP ${got.status}`); return got.html; };
/** `renderPage`'s and `pagePanels`' context of api's Roadmap over the sample, for the drag check, which draws the board again after each move it makes. */
export async function byGoalContext(sample = {}) {
  const got = await drawGoals("project-roadmap", { query: "id=api", sample: sampleOf(sample) });
  return { query: { id: "api" }, session: { name: "ops", role: "operator" }, data: got.data, readOnly: false, theme: null, flash: null, maxStreams: 4 };
}
const goalsWith = (more) => [...GOALS, ...more];
export const extra = (n, words, day, more = {}) => ({ v: 1, id: `g0000000001${String(n).padStart(2, "0")}`, name: words, ...(day !== null && { day: dayOn(day) }), helps: [], projects: ["api"], parts: [], made: sam, ...more });
/** Seven of one goal in one lane, one of a goal that is reached, and one of another project's goal. */
export const FULL = { now: [131, 158], next: [163, 170, 171, 172, 173, 174, 175], later: [97, 98], forecast: { 131: [0, 3], 158: [-1, 6] } };
export const FULL_SET = { ...SAMPLE.set, ...Object.fromEntries([171, 172, 173, 174, 175].map((n) => [gh("api", n), { goal: ID.exports, ...sam }])), [gh("api", 97)]: { goal: ID.checkout, ...sam }, [gh("api", 98)]: { goal: ID.answers, ...sam } };

export const BROKE = { parts: { ...SAMPLE.parts, "api/rate-limits": { state: "broke", since: ago(1), works: null, passed: null } }, kept: { ...SAMPLE.kept, [ID.exports]: { ...SAMPLE.kept[ID.exports], spans: [["work", ago(50)], ["completed", ago(4)], ["work", ago(1)]] } } };
export const UNTESTED = { ...ENDS.untested[1], placed: FULL, set: FULL_SET };

export const ROADMAP_BY_GOAL_DRAW = Object.freeze({
  "roadmap-by-goal.operator": draw(), "roadmap-by-goal.viewer": draw({}, { role: "viewer" }), "roadmap-by-goal-read-only.operator": draw({}, { readOnly: true }),
  "roadmap-by-goal-many.operator": draw({ placed: FULL, set: FULL_SET, goals: goalsWith(Array.from({ length: 9 }, (_, i) => extra(i, `Another goal ${i + 1}`, 40 + i))) }),
  "roadmap-by-goal-all.operator": draw({ placed: FULL, set: FULL_SET }, { query: "id=api&rows=all" }),
  "roadmap-by-goal-none.operator": draw({ goals: [], set: {}, kept: {}, done: {}, read: { proposal: null, log: [] } }), "roadmap-by-goal-one.operator": draw({ goals: [extra(1, "Exports are stable", 16)], set: {}, kept: {}, done: {} }),
  "roadmap-by-goal-several.operator": draw({ goals: [extra(1, "Exports are stable", 16), extra(2, "Billing launch", 37)], set: {}, kept: {}, done: {} }),
  // A part of a goal that was completed broke yesterday; and one whose seven days went by without a passed test of main.
  "roadmap-by-goal-broke.operator": draw(BROKE), "roadmap-by-goal-untested.operator": draw(UNTESTED, { told: { main: MAIN.works } }),
  "roadmap-by-goal-unknown.operator": draw({ placed: { ...PLACED, forecast: { 131: [0, 3], 158: [-1, 6] } } }),
});
/** With the one `panel-goldens.mjs` draws over it: a person's own move, before it is confirmed. */
export const ROADMAP_BY_GOAL_STATES = Object.freeze([...Object.keys(ROADMAP_BY_GOAL_DRAW), "roadmap-by-goal-move.operator"]);
