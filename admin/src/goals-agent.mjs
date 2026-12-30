/**
 * An agent's copy of the goals (issue #1674, `REQ-CONSOLE-SECURITY`): the days, the states, the slack, the counts, the goals' ids and the tasks' references, each rebuilt from a shape
 * this file knows. A part's id is made from its name (`partIdOf`), so a part is said by its project alone. A goal's name, its sentence and its label, a part's name, a task's title, what a request asks and who did something are a person's words, and are in none of it.
 */
import { GOAL_SLACKS, GOAL_STATES } from "@edgehero/pi-dispatch/goal-state";
import { PROVEN_DAYS } from "@edgehero/pi-dispatch/goal-steps";
import { goalEventOf } from "@edgehero/pi-dispatch/goal-story";
import { isGoalId } from "@edgehero/pi-dispatch/goals";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { PART_STATES } from "@edgehero/pi-dispatch/part-state";
import { GOAL_PATH_MISSING, GOAL_PROJECT_MISSING } from "@edgehero/pi-dispatch/goal-path";
import { PART_ID_RE } from "@edgehero/pi-dispatch/project-parts";
import { ROADMAP_LANES, ROADMAP_REF_RE } from "@edgehero/pi-dispatch/roadmap-plan";

const MAX = 500;
const PROJECT = /^[a-z0-9-]{1,32}$/;
const plain = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v, fn) => (Array.isArray(v) ? v : []).slice(0, MAX).map(fn).filter((x) => x !== null && x !== undefined);
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const day = (v) => (dayNumberOf(v) === null ? null : v);
const ref = (v) => (typeof v === "string" && ROADMAP_REF_RE.test(v) ? v : null);
const goal = (v) => (isGoalId(v) ? v : null);
const project = (v) => (typeof v === "string" && PROJECT.test(v) ? v : null);
const oneOf = (words, v) => (words.includes(v) ? v : null);
const slack = (v) => ({ word: oneOf(GOAL_SLACKS, v?.word) ?? "unknown", days: int(v?.days) });
const hold = (h) => (ref(h?.ref) === null ? null : { id: `${oneOf(["question", "approval", "todo", "task"], h.kind) ?? "task"} ${h.ref}`, kind: oneOf(["question", "approval", "todo", "task"], h.kind) ?? "task", ref: h.ref, at: count(h.at), next: h.next === true });
const at = (v) => (count(v?.at) === null ? undefined : { at: v.at });

/** The two steps a goal ends in (issue #1723): their moments, the goal or the task that was the last, and that a person said it. Who that was is in none of it. */
const step = (v) => (count(v?.at) === null ? null : { at: v.at, ...(isGoalId(v.on) && { on: v.on }), ...(ref(v.ref) !== null && { ref: v.ref }), ...(v.said === true && { said: true }) });
const steps = (v) => (step(v?.completed) === null ? null : { completed: step(v.completed), tested: count(v.tested), proven: step(v.proven), tests: v.tests === true });
const proof = (v) => (count(v?.days) === null || count(v.due) === null ? null : { days: Math.min(v.days, PROVEN_DAYS), of: PROVEN_DAYS, due: v.due, tested: count(v.tested) });

function goalRow(g) {
  if (goal(g?.id) === null) return null;
  const marks = Object.fromEntries(["said", "ended"].map((key) => [key, at(g[key])]).filter(([, v]) => v !== undefined));
  return {
    id: g.id, name: null, made: at(g.made) ?? null, ...marks, from: oneOf(["store", "file", "plan"], g.from), ...(day(g.own) !== null && { own: g.own }), ...(Array.isArray(g.days) && { days: list(g.days, day) }), ...(day(g.fileDay) !== null && { fileDay: g.fileDay }),
    day: day(g.day), dayOf: goal(g.dayOf), state: oneOf(GOAL_STATES, g.state) ?? "none", since: count(g.since), spans: list(g.spans, (s) => (Array.isArray(s) && GOAL_STATES.includes(s[0]) && count(s[1]) !== null ? [s[0], s[1]] : null)), slack: slack(g.slack),
    steps: steps(g.steps), proof: proof(g.proof), ...(g.asks === true && { asks: true }),
    path: list(g.path, (t) => (ref(t?.ref) === null ? null : { ref: t.ref, project: project(t.project), end: int(t.end), after: list(t.after, ref) })), missing: list(g.missing, (m) => (ref(m?.ref) === null ? null : { ref: m.ref, project: project(m.project), why: oneOf(GOAL_PATH_MISSING, m.why), ...(Array.isArray(m.on) && { on: list(m.on, ref) }) })),
    without: list(g.without, (w) => (project(w?.id) === null ? null : { id: w.id, why: oneOf(GOAL_PROJECT_MISSING, w.why) })),
    later: list(g.later, ref), tasks: list(g.tasks, (t) => (ref(t?.ref) === null ? null : { ref: t.ref, project: project(t.project), lane: oneOf(ROADMAP_LANES, t.lane), end: int(t.end) })), helps: list(g.helps, goal), subgoals: list(g.subgoals, goal),
    circle: g.circle === true, holds: list(g.holds, hold), projects: list(g.projects, project), named: list(g.named, project), done: count(g.done) ?? 0,
    parts: list(g.parts, (p) => (project(p?.project) === null || !PART_ID_RE.test(p.part) ? null : { project: p.project, part: null, name: null, state: oneOf(PART_STATES, p.state), since: count(p.since) })),
  };
}
const unread = (v) => (plain(v).unreadable ? { unreadable: "unread" } : null);
export const agentGoals = (v) => (unread(v) ?? (Array.isArray(v?.goals) ? {
  at: count(v.at), today: count(v.today), newer: count(v.newer) ?? 0, goals: list(v.goals, goalRow), free: list(v.free, (t) => (ref(t?.ref) === null ? null : { ref: t.ref, project: project(t.project), ...(Array.isArray(t.two) && { two: list(t.two, goal) }) })),
} : undefined));
export const agentGoalDetail = (v) => unread(v) ?? (v === null || !Array.isArray(v?.needs) ? undefined : {
  needs: list(v.needs, (t) => (ref(t?.ref) === null ? null : { ref: t.ref, project: project(t.project), lane: oneOf(ROADMAP_LANES, t.lane), start: int(t.start), end: int(t.end), after: list(t.after, ref), mine: t.mine === true, state: oneOf(["you", "work", "line"], t.state) ?? "line" })),
  done: list(v.done, (d) => (ref(d?.ref) === null ? null : { ref: d.ref, project: project(d.project), at: count(d.at) })), micros: count(v.micros) ?? 0,
});
/** `goalNews` and `goalStory`. */
export const agentGoalStory = (v) => unread(v) ?? (!Array.isArray(v?.events) ? undefined : {
  events: v.events.slice(0, 1000).map(goalEventOf).filter((e) => e !== null).map(({ by, line, role, pulls, ref: r, on, ...e }) => ({ ...e, ...(on !== undefined && { on: isGoalId(on) ? on : `${on.split("/")[0]}/part` }), ...(["plan", "person"].includes(role) && { role }), ...(ref(r) !== null && { ref: r }), ...(pulls !== undefined && { pulls: pulls.filter((p) => /^[a-z]+:[A-Za-z0-9._/-]{1,200}[#!]\d{1,12}$/.test(p)) }) })),
  ...(Array.isArray(v.slack) && { slack: list(v.slack, (s) => (day(s?.day) !== null && (int(s.slack) !== null || GOAL_SLACKS.includes(s.slack)) ? { day: s.day, slack: s.slack } : null)) }),
});
