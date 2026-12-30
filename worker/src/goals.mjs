/**
 * Goals (issue #1674, `REQ-GOALS`, `INT-GOALS`): what a goal is, which goals help which, and which goal a task is for. Pure: no store, no
 * clock, no network. The store is goal-store.mjs, the state and the slack goal-state.mjs.
 *
 * A GOAL STANDS BY ITSELF: `{ id, name, why?, day?, helps, projects, parts, label?, made, reached?, notYet?, ended? }`. It helps any number of other goals,
 * and is the same goal under each of them. Three levels at most, `GOAL_SUBGOALS_MAX` subgoals under one goal, and no circles; an ended goal
 * holds nobody up, so it counts for none of the three.
 *
 * WHERE GOALS COME FROM. A person or pi makes one, kept in the store. The `goal` a project has in projects.json is one too (`fileGoalsOf`), and so
 * is a plan a person confirmed in New task (`planGoalsOf`). Both have an id that is worked out from what they are, so the first change of one
 * is stored under the id its pages had already, and from then on the stored record is the goal (`goalsOf`). The file is never written.
 *
 * A TASK IS FOR ONE GOAL (`goalOfTask`), by the first of these that fits: what a person or pi said, the plan that made it, a label, a part. Where two
 * goals fit at the same step it has none, and `two` names them: nobody guesses which.
 *
 * A name and a sentence are a person's words, or pi's that a person confirmed: for operators, and in no log line and no refusal.
 */
import { isOver } from "./goal-steps.mjs";
import { createHash } from "node:crypto";
import { GOAL_ID_RE, isGoalId } from "./goal-id.mjs";
import { PLAN_ENDED } from "./goal-plan.mjs";
import { isProjectId } from "./project-id.mjs";
import { GOAL_NAME_MAX, dayNumberOf, goalKeyOf, sharedGoals } from "./project-goal.mjs";
import { PART_ID_RE, partsOf } from "./project-parts.mjs";
import { taskFits } from "./progress-record.mjs";
import { taskLabelProblem } from "./task-kinds.mjs";
import { outOfSight } from "./unseen.mjs";
import { workLabelOf } from "./work-record.mjs";

export const GOAL_VERSION = 1;
export { GOAL_NAME_MAX };
/** What a goal is for, at most: a plan's own words are its goal's, so as long as those. */
export const GOAL_WHY_MAX = 600;
export const GOAL_LEVELS_MAX = 3;
export const GOAL_SUBGOALS_MAX = 8;
/** The most goals one goal helps, and the most parts and projects one names. */
export const GOAL_HELPS_MAX = 20;
export const GOAL_PARTS_MAX = 20;
export const GOAL_PROJECTS_MAX = 50;
export { GOAL_ID_RE, isGoalId };
export const GOAL_ROLES = Object.freeze(["person", "pi", "agent"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const hex = (text, n) => createHash("sha256").update(text).digest("hex").slice(0, n);
const lower = (v) => String(v).toLowerCase();
const WRITER_RE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,64}$/u;

export const fileGoalId = (name) => `f${hex(goalKeyOf(name), 12)}`;
export const planGoalId = (plan) => `p${plan}`;

// ---- what a goal holds ----------------------------------------------------------------------------------------------------------

/** What is wrong with a goal's name, or with what it is for, as the end of a sentence, or null. Never the words themselves. */
export function goalNameProblem(value) {
	if (typeof value !== "string" || value.trim() === "" || value.trim().length > GOAL_NAME_MAX) return `must be 1 to ${GOAL_NAME_MAX} characters`;
	if (/[\p{Cc}\u2028\u2029]/u.test(value)) return "must be on one line";
	const unseen = outOfSight(value);
	return unseen === null ? null : `holds ${unseen}`;
}
export function goalWhyProblem(value) {
	if (typeof value !== "string" || value.trim() === "" || value.trim().length > GOAL_WHY_MAX) return `must be 1 to ${GOAL_WHY_MAX} characters`;
	if (/\p{Cc}/u.test(value.replace(/[\n\t]/g, ""))) return "holds a control character";
	const unseen = outOfSight(value);
	return unseen === null ? null : `holds ${unseen}`;
}
export const goalDayProblem = (value) => (dayNumberOf(value) === null ? "must be a real day from 2000 to 2099, such as 2027-01-15" : null);

const stampOf = (v) => (plain(v) && count(v.at) && typeof v.by === "string" && WRITER_RE.test(v.by) ? { at: v.at, by: v.by, ...(GOAL_ROLES.includes(v.role) && { role: v.role }) } : null);
const uniq = (list) => [...new Set(list)];

/**
 * A stored goal rebuilt from its known fields, or null for one that does not read or that a newer release wrote: it is left alone and never written over.
 */
export function goalRecordOf(raw) {
	let v = raw;
	if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return null; } }
	if (!plain(v) || v.v !== GOAL_VERSION || !isGoalId(v.id) || goalNameProblem(v.name) !== null) return null;
	const made = stampOf(v.made);
	if ((v.made !== undefined && made === null) || (v.day !== undefined && dayNumberOf(v.day) === null)) return null;
	// `reached`: that a person said it is completed. The field keeps the name it was written by before #1723, so a release of then reads it too.
	const [reached, notYet, ended] = [stampOf(v.reached), stampOf(v.notYet), stampOf(v.ended)];
	const list = (value, fits, max) => (Array.isArray(value) ? value.filter(fits).slice(0, max) : []);
	return {
		v: GOAL_VERSION, id: v.id, name: v.name,
		...(typeof v.why === "string" && goalWhyProblem(v.why) === null && { why: v.why }),
		...(v.day !== undefined && { day: v.day }),
		helps: uniq(list(v.helps, (id) => isGoalId(id) && id !== v.id, GOAL_HELPS_MAX)),
		projects: uniq(list(v.projects, isProjectId, GOAL_PROJECTS_MAX)),
		parts: list(v.parts, (p) => plain(p) && isProjectId(p.project) && typeof p.part === "string" && PART_ID_RE.test(p.part), GOAL_PARTS_MAX).map(({ project, part }) => ({ project, part })),
		...(typeof v.label === "string" && taskLabelProblem(v.label) === null && { label: v.label.trim() }),
		...(made !== null && { made }), ...(reached !== null && { reached }), ...(notYet !== null && { notYet }), ...(ended !== null && { ended }),
	};
}

/**
 * A goal as a person or pi wants it, held to its bounds: `{ goal }` with the fields that were given, or `{ refusal }`, a sentence that names the field and
 * repeats no word of it. `projects` the parsed projects.json: a goal names only parts and projects that are there.
 */
export function goalFieldsOf(raw, { projects = [] } = {}) {
	const out = {};
	const nameWhy = goalNameProblem(raw.name);
	if (nameWhy !== null) return { refusal: `A goal's name ${nameWhy}` };
	out.name = raw.name.trim();
	if (raw.why !== undefined && raw.why !== null && raw.why !== "") {
		const why = goalWhyProblem(raw.why);
		if (why !== null) return { refusal: `What a goal is for ${why}` };
		out.why = raw.why.replace(/\r\n?/g, "\n").trim();
	}
	if (raw.day !== undefined && raw.day !== null && raw.day !== "") {
		const why = goalDayProblem(raw.day);
		if (why !== null) return { refusal: `A goal's day ${why}` };
		out.day = raw.day;
	}
	const byId = new Map(projects.map((p) => [p.id, p]));
	const named = uniq(Array.isArray(raw.projects) ? raw.projects : []);
	if (named.length > GOAL_PROJECTS_MAX) return { refusal: `A goal names at most ${GOAL_PROJECTS_MAX} projects` };
	if (named.some((id) => !byId.has(id))) return { refusal: "A goal names only projects that projects.json has" };
	out.projects = named;
	const parts = Array.isArray(raw.parts) ? raw.parts : [];
	if (parts.length > GOAL_PARTS_MAX) return { refusal: `A goal is about at most ${GOAL_PARTS_MAX} parts` };
	if (parts.some((p) => !plain(p) || !partsOf(byId.get(p.project)).some((x) => x.id === p.part))) return { refusal: "A goal is about parts its projects have (a project's Progress tab names them)" };
	out.parts = parts.map(({ project, part }) => ({ project, part })).filter((p, i, all) => all.findIndex((x) => x.project === p.project && x.part === p.part) === i);
	if (raw.label !== undefined && raw.label !== null && raw.label !== "") {
		const why = taskLabelProblem(raw.label);
		if (why !== null) return { refusal: `A goal's label ${why}` };
		out.label = raw.label.trim();
	}
	return { goal: out };
}

// ---- where goals come from ------------------------------------------------------------------------------------------------------

/** The goals projects.json has, in the file's order. Two projects that give one name two days have no day together: `days` holds them both. */
export const fileGoalsOf = (projects) => sharedGoals(projects).map((g) => ({
	v: GOAL_VERSION, id: fileGoalId(g.name), name: g.name, ...(g.date !== null && { day: g.date }), ...(g.dates.length > 1 && { days: g.dates }), helps: [], projects: g.projects, parts: [], made: null, from: "file",
}));

/** A plan's words as a goal's name: their first line, or as much of it as a name holds. */
export function planGoalName(words) {
	const line = words.split("\n").map((s) => s.trim()).find((s) => s !== "") ?? "";
	const sentence = /^(.{1,120}?[.!?])(?:\s|$)/su.exec(line)?.[1].replace(/\.$/, "") ?? line;
	return sentence.length <= GOAL_NAME_MAX ? sentence : `${[...sentence].slice(0, 100).join("").trimEnd()}…`;
}
/** The goals of `plans` (stored plans of any project, as `planOf` reads them): one for each that opened its issues, or is opening them, and was not made for a goal there is (`aim`). */
export const planGoalsOf = (plans) => plans.filter((p) => p !== null && !["asked", "expired"].includes(p.state) && p.aim === undefined).flatMap((p) => {
	const name = planGoalName(p.goal);
	return goalNameProblem(name) !== null ? [] : [{
		v: GOAL_VERSION, id: planGoalId(p.id), name, ...(p.goal.trim() !== name && { why: p.goal }), ...(p.by !== null && { day: p.by }), helps: p.helps === undefined ? [] : [p.helps], projects: [p.project], parts: [],
		made: { at: Date.parse(p.at), by: p.who.by, role: "person" }, from: "plan",
	}];
});

/**
 * Every goal there is, a Map by id: the stored ones, then those of projects.json and of plans that no stored record stands for. `stored` the store's
 * records. A stored goal whose name still stands in the file with another day says so in `fileDay`; the file changes nothing of it.
 */
export function goalsOf({ stored = [], projects = [], plans = [] }) {
	const out = new Map(stored.map((g) => [g.id, { ...g, from: "store" }]));
	for (const g of [...fileGoalsOf(projects), ...planGoalsOf(plans)]) {
		const has = out.get(g.id);
		if (has === undefined) out.set(g.id, g);
		else if (has.from === "store" && g.from === "file" && g.day !== undefined && g.day !== has.day) out.set(g.id, { ...has, fileDay: g.day });
	}
	return out;
}
/**
 * The goal the roadmap of project `id` is kept for, `{ name, day }`, or null: of the ones that name it or a part of it and are not over, the one with the first day. `kept` what the last look
 * kept of each: whether it is completed. Where the projects of a goal of projects.json say two days, it is the project's own.
 */
export function goalOfProject(goals, id, { kept = new Map(), projects = [] } = {}) {
	const own = projects.find((p) => p.id === id)?.goal ?? null;
	const over = (g) => isEnded(g) || (kept.has(g.id) ? isOver(kept.get(g.id).state) : g.reached !== undefined);
	return [...goals.values()].filter((g) => !over(g) && (g.projects.includes(id) || g.parts.some((p) => p.project === id)))
		.map((g) => ({ name: g.name, day: g.days !== undefined && own !== null && fileGoalId(own.name) === g.id ? own.date : g.day })).filter((g) => g.day !== undefined).sort((a, b) => a.day.localeCompare(b.day))[0] ?? null;
}
/** A goal as it is stored: without what only a read adds. One of projects.json has no `made`: nobody knows who made it, and whoever first changes it did not. */
export function storedGoalOf(goal) {
	const { from, fileDay, days, made, ...kept } = goal;
	return goalRecordOf({ ...kept, ...(made && { made }) });
}

// ---- which goals help which -----------------------------------------------------------------------------------------------------

export const isEnded = (goal) => goal?.ended !== undefined;
/** The goals `goal` helps that are there and not ended, in its own order. */
export const helpedBy = (goals, goal) => (goal?.helps ?? []).map((id) => goals.get(id)).filter((g) => g !== undefined && !isEnded(g));
/** A Map of each goal's id to its subgoals that are not ended: built once for a page, since each look over all goals costs as many steps as there are goals. */
export function subgoalMap(goals) {
	const out = new Map([...goals.keys()].map((id) => [id, []]));
	for (const g of goals.values()) if (!isEnded(g)) for (const on of g.helps) out.get(on)?.push(g);
	return out;
}
/** Every goal under `id`, each once, nearest first. A circle written straight into Valkey ends where it began. */
export function goalsUnder(subs, id) {
	const seen = new Set([id]);
	const out = [];
	for (let at = [id]; at.length > 0;) {
		const next = at.flatMap((x) => subs.get(x) ?? []).filter((g) => !seen.has(g.id) && seen.add(g.id));
		out.push(...next);
		at = next.map((g) => g.id);
	}
	return out;
}
/** Every goal that `id` helps, through others too, each once, nearest first. */
export function goalsAbove(goals, id) {
	const seen = new Set([id]);
	const out = [];
	for (let at = [goals.get(id)]; at.length > 0;) {
		const next = at.flatMap((g) => helpedBy(goals, g)).filter((g) => !seen.has(g.id) && seen.add(g.id));
		out.push(...next);
		at = next;
	}
	return out;
}
/** How many goals deep `next` goes from `id`, itself counted, never past `max` (a circle would have no end). */
function depth(id, next, max) {
	let deep = 0;
	for (let at = [id]; at.length > 0 && deep < max; deep++) at = uniq(at.flatMap(next));
	return deep;
}
/** The way from `from` up to `to` along what helps what, as ids, or null. */
function wayUp(goals, from, to) {
	const queue = [[from]];
	const seen = new Set([from]);
	while (queue.length > 0) {
		const way = queue.shift();
		for (const g of helpedBy(goals, goals.get(way.at(-1)))) {
			if (g.id === to) return [...way, to];
			if (!seen.has(g.id)) { seen.add(g.id); queue.push([...way, g.id]); }
		}
	}
	return null;
}

/**
 * Why `goals` (a Map, with every change in it) can not be, or null: the first of a goal that helps one that is not there (`gone`), a circle (`circle`, `ids`
 * the goals in it, in order), a fourth level (`deep`) and a ninth subgoal (`many`), each with the `id` it is about. `ids`, where given, are the goals that
 * changed: what was wrong before and nobody touched stops nobody.
 */
export function linksProblem(goals, ids = [...goals.keys()]) {
	const subs = subgoalMap(goals);
	const up = (id) => helpedBy(goals, goals.get(id)).map((g) => g.id);
	const down = (id) => (subs.get(id) ?? []).map((g) => g.id);
	for (const id of ids) {
		const goal = goals.get(id);
		if (goal === undefined || isEnded(goal)) continue;
		const gone = goal.helps.find((on) => !goals.has(on));
		if (gone !== undefined) return { why: "gone", id, on: gone };
		const circle = wayUp(goals, id, id);
		if (circle !== null) return { why: "circle", id, ids: circle.slice(0, -1) };
	}
	for (const id of ids) {
		const goal = goals.get(id);
		if (goal === undefined || isEnded(goal)) continue;
		const most = GOAL_LEVELS_MAX + 2;
		if (depth(id, up, most) + depth(id, down, most) - 1 > GOAL_LEVELS_MAX) return { why: "deep", id };
		for (const on of [id, ...up(id)]) if ((subs.get(on) ?? []).length > GOAL_SUBGOALS_MAX) return { why: "many", id: on };
	}
	return null;
}
/** The goals `id` helps whose day is before its own: a warning, never a refusal. */
export const laterThan = (goals, id) => {
	const goal = goals.get(id);
	return goal?.day === undefined ? [] : helpedBy(goals, goal).filter((g) => g.day !== undefined && g.day < goal.day);
};
/** The day a goal is measured by: its own, else that of the first goal it helps that has one. `{ day, of }`, `of` the goal whose day it is, or null for none. */
export function dayOfGoal(goals, id) {
	const goal = goals.get(id);
	if (goal?.day !== undefined) return { day: goal.day, of: id };
	const lent = goalsAbove(goals, id).find((g) => g.day !== undefined);
	return lent === undefined ? { day: null, of: null } : { day: lent.day, of: lent.id };
}

// ---- which goal a task is for ---------------------------------------------------------------------------------------------------

/** By what a task is for a goal, the strongest first: a person's or pi's word (`set`), its plan, its label, its part. */
export const TASK_GOAL_BY = Object.freeze(["set", "plan", "label", "part"]);

/**
 * `makeTaskGoals({ goals, set, plans, projects })` -> `of(ref, facts)`: which goal task `ref` is for. `set` a Map of a task to `{ goal }`, `goal` null where somebody
 * said that it is for none; `plans` the stored plans. `facts` `{ labels, paths, whole }` what is known of it: `labels` null where nobody read them.
 *
 * Answers `{ goal, by }`, `{ goal: null, by: "set" }` for one said to be for none (`idle` where pi alone said so), `{ goal: null, two: [ids] }`, or `{ goal: null }`. A task of a goal
 * that ended is for none, with that goal in `over`: the steps after the one that told are not asked, or ending a goal would hand its tasks to another without a word. At
 * one step a goal that goes on stands before one that ended, so a new one can take over an old one's label.
 */
export function makeTaskGoals({ goals, set = new Map(), plans = [], projects = [] }) {
	const all = [...goals.values()];
	const byPlan = new Map(plans.filter((p) => p !== null).flatMap((p) => p.tasks.filter((t) => typeof t.ref === "string").map((t) => [lower(t.ref), p.aim ?? planGoalId(p.id)])));
	const byLabel = new Map();
	for (const g of all) if (g.label !== undefined) byLabel.set(workLabelOf(g.label), [...(byLabel.get(workLabelOf(g.label)) ?? []), g]);
	const parts = all.flatMap((goal) => goal.parts.map((p) => ({ goal, project: p.project, part: partsOf(projects.find((x) => x.id === p.project)).find((x) => x.id === p.part) }))).filter((p) => p.part !== undefined);
	const members = new Map(projects.map((p) => [p.id, new Set((p.members ?? []).map(lower))]));
	const one = (found, by) => {
		const ids = uniq(found.filter((g) => !isEnded(g)).map((g) => g.id));
		if (ids.length === 0) return found.length === 0 ? null : { goal: null, by, over: found[0].id };
		return ids.length === 1 ? { goal: ids[0], by } : { goal: null, two: ids };
	};
	const stands = (id, by) => (goals.has(id) && !isEnded(goals.get(id)) ? { goal: id, by } : { goal: null, by, over: id });
	return (ref, { labels = null, paths = null, whole = false } = {}) => {
		const key = lower(ref);
		const said = set.get(key);
		// What a look kept of a plan's tasks (goal-turn.mjs) is the plan's word, once the plan is gone too.
		if (said !== undefined && said.goal !== null) return stands(said.goal, said.role === "plan" ? "plan" : "set");
		// A person's word that it is for none is the last one. pi's only says that it saw no goal for it: a plan, a label or a part that speaks of it later is heard.
		const idle = said?.role === "pi";
		if (said !== undefined && !idle) return { goal: null, by: "set" };
		if (byPlan.has(key) && goals.has(byPlan.get(key))) return stands(byPlan.get(key), "plan");
		const label = one((labels ?? []).flatMap((l) => byLabel.get(workLabelOf(l)) ?? []), "label");
		if (label !== null) return label;
		const known = { labels: new Map(labels === null ? [] : [[ref, labels]]), paths: new Map(paths === null ? [] : [[ref, { paths, whole }]]) };
		const at = lower(ref).replace(/[#!]\d+$/, "");
		const fits = parts.filter((p) => members.get(p.project)?.has(at) && taskFits(p.part, ref, known) === true);
		return one(fits.map((p) => p.goal), "part") ?? (idle ? { goal: null, by: "set", idle: true } : { goal: null });
	};
}

export { PLAN_ENDED };
