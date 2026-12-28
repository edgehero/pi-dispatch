// What the console's goals read answers over a sample (issue #1674): the worker's own rules over the projects and roadmaps a test or a golden has, so no sample says something of a
// goal that a deployment never would. `roadmaps` a project's id to what the roadmap's read gives (`{ current: { roadmap }, facts }`), an object or a function.
import { goalsOf } from "@edgehero/pi-dispatch/goals";
import { goalDetail, goalsShown, movedOver } from "../../src/goals-service.mjs";

const DAY = 86_400_000;
const held = (p, read) => {
  if (!p.roadmap || p.roadmap.mode === "off") return { id: p.id, roadmap: null, facts: null };
  if (!read || read.unreadable || read.current?.corrupt) return { id: p.id, unread: true, roadmap: null, facts: null };
  return { id: p.id, roadmap: read.current?.roadmap ?? null, facts: read.facts && !read.facts.corrupt ? read.facts : null };
};
export function goalRead({ projects = [], roadmaps = {}, now, goals = [], plans = [], set = {}, kept = {}, done = {}, parts = {}, work = {}, holds = [], unread = [] }) {
  const readOf = typeof roadmaps === "function" ? roadmaps : Array.isArray(roadmaps?.rows) ? (id) => roadmaps.rows.find((r) => r.project === id)?.read : (id) => roadmaps?.[id];
  const map = (o) => new Map(Object.entries(o).map(([k, v]) => [k, v]));
  return {
    at: now, today: Math.floor(now / DAY), rev: "1", unread, sorted: new Map(), stored: new Map(goals.map((g) => [g.id, g])), goals: goalsOf({ stored: goals, projects, plans }), set: map(set), kept: map(kept), done: map(done),
    projects, reads: projects.map((p) => held(p, readOf(p.id))), plans, parts: map(parts), work: map(work), paths: new Map(), holds, ran: new Set(Object.entries(work).filter(([, f]) => (f.runs ?? 0) > 0).map(([ref]) => ref)),
  };
}
/** `data.goals` for an operator, or for anybody else. */
export const goalsData = (sample, operator = true) => goalsShown(goalRead(sample), { operator });
/** `deps.goals`: the console's reads over `sample`, `events` what happened (`{ at, goal, k, ... }`, the newest first) and `slack` a goal's days of it. */
export const goalsDeps = (sample, { events = [], slack = {} } = {}) => {
  const read = goalRead(sample);
  const shown = (e, operator) => { if (operator) return e; const { by, line, ...rest } = e; return rest; };
  return {
    moved: async (move) => movedOver(read, move), over: async (fn) => fn(read),
    shown: async ({ operator = false } = {}) => goalsShown(read, { operator }), detail: async (id) => (read.goals.has(id) ? goalDetail(read, id) : null),
    news: async ({ operator = false } = {}) => ({ events: events.map((e) => shown(e, operator)) }), story: async (id, { operator = false } = {}) => ({ events: events.filter((e) => e.goal === id).map((e) => shown(e, operator)), slack: slack[id] ?? [] }),
  };
};
