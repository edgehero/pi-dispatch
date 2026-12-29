// Issue #1674: the goals as one read has them (goal-read.mjs), for the tests of what happens to them and of what pi may do to them.
import { DAY_MS } from "../../src/goal-read.mjs";
import { partKey } from "../../src/goal-state.mjs";
import { goalRecordOf, goalsOf } from "../../src/goals.mjs";

// 21 December 2026, 15:00.
export const NOW = Date.UTC(2026, 11, 21, 15);
export const TODAY = Math.floor(NOW / DAY_MS);
export const day = (n) => new Date((TODAY + n) * DAY_MS).toISOString().slice(0, 10);
export const id = (n) => `g${String(n).padStart(12, "0")}`;
export const ref = (n) => `github:acme/api#${n}`;
export const OPS = { at: NOW + 1, by: "sam", role: "person" };
export const goal = (n, more = {}) => goalRecordOf({ v: 1, id: id(n), name: `Goal ${n}`, helps: [], projects: ["api"], parts: [], made: { at: 1, by: "ops", role: "person" }, ...more });
export const PROJECTS = [{ id: "api", members: ["github:acme/api"], roadmap: { mode: "propose" }, progress: { parts: [{ id: "exports", name: "Exports", label: "area:exports" }] } }];
export const PLAN = { id: "0123456789abcdef", project: "api", state: "open", goal: "Refunds are right", by: null, at: "2026-12-10T00:00:00.000Z", who: { by: "ops", via: "console" }, tasks: [{ n: 1, state: "made", ref: ref(20) }] };

/** A part as goal-read.mjs has it: one that works does so since a moment ago, and a proven one for 8 days, with a test that passed since. */
export const partIs = (state, { since = NOW - 500, works = state === "proven" ? NOW - 8 * DAY_MS : state === "works" ? since : null, passed = state === "proven" ? NOW - DAY_MS : null } = {}) => ({ state, since, works, passed });

/**
 * One read as goal-read.mjs gives it. `tasks` `{ n: { lane, start, days, by, labels, goal } }`, `parts` a part's state, or `partIs`: each open, on its lane, with its forecast from `start` days from now.
 */
export function readOf({ goals = [], tasks = {}, done = [], parts = {}, holds = [], work = {}, kept = new Map(), was = {}, plans = [], cut = false, at = NOW, set = new Map(), projects = PROJECTS, unread = [], sorted = new Map() } = {}) {
	const lanes = { now: [], next: [], later: [], notPlanned: [] };
	const forecast = {};
	for (const [n, t] of Object.entries(tasks)) {
		lanes[t.lane ?? "now"].push(ref(n));
		if (t.days !== undefined) forecast[ref(n)] = { start: day(t.start ?? 0), days: t.days };
	}
	const items = Object.entries(tasks).map(([n, t]) => ({ ref: ref(n), kind: "issue", member: "github:acme/api", blockedBy: (t.by ?? []).map(ref), blocks: [], closes: [], children: [], labels: t.labels ?? [] }));
	const all = goalsOf({ stored: goals, projects, plans });
	for (const g of unread) all.delete(g);
	return {
		at, today: Math.floor(at / DAY_MS), rev: "4", unread, sorted, stored: new Map(goals.map((g) => [g.id, g])), goals: all,
		set: new Map([...Object.entries(tasks).filter(([, t]) => t.goal !== undefined).map(([n, t]) => [ref(n), { goal: t.goal === null ? null : id(t.goal), by: "sam", role: "person", at: 1 }]), ...set]),
		kept, done: new Map(Object.entries(was)), projects, plans,
		reads: [{ id: "api", roadmap: { lanes, forecast }, facts: { cut, items, done: done.map((n) => ({ ref: ref(n), closedAt: NOW - 1000, reason: "completed" })), repos: [{ member: "github:acme/api", state: "read", ...(cut && { cut }) }] } }],
		parts: new Map(Object.entries(parts).map(([part, state]) => [partKey("api", part), typeof state === "string" ? partIs(state) : state])), work: new Map(Object.entries(work).map(([n, f]) => [ref(n), f])), paths: new Map(), holds, ran: new Set(Object.keys(work).filter((n) => work[n].runs > 0).map(ref)),
	};
}
