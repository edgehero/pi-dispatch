/**
 * How every goal stands (issue #1674, `REQ-GOALS`): its state, its slack, the path of tasks it still needs, what holds it up and who works toward it.
 * One pass over all goals from what the pages and the worker read once, so forty goals cost as many reads as four. Pure: no store, no clock.
 *
 * SIX STATES (`GOAL_STATES`), and one at a time:
 *   proven    it was completed and held for 7 days since, and
 *   completed its work is done: both by goal-steps.mjs, which has the days too. A part that breaks after that takes both back;
 *   waits     a request holds up a task of its path that nothing else is before;
 *   late      its last forecast ends after its day, or its day went by with a task still open;
 *   work      a task of it runs or ran, or a subgoal has been under way;
 *   none      none of that.
 * A goal that waits for a person and is late too says that it waits: that is what somebody can do now, and its slack beside it still says how late it is.
 *
 * ITS PATH is its own open tasks, those of its subgoals that are not completed, and what any of them waits for, all the way up. A task on Not planned is not of
 * it. For a project a goal names where nobody sorted a task yet, by a word, a label or a part, everything on Now and Next counts, as it did before goals
 * had tasks. A plan's tasks do not end that: the plan says only which tasks are its own.
 *
 * ITS SLACK (`GOAL_SLACKS`) is a number only where every task on the path has a forecast, and no open item of its projects was left out of the last read. A task of its own in Later has no turn yet, so a goal with
 * a day is not reached in time while one stands there (`later`): that is known, whatever else is missing.
 */
import { goalsUnder, isEnded, dayOfGoal, subgoalMap } from "./goals.mjs";
import { heldOf, leftOut, leftOutOf, pathFrom, pathIndex, readWhole } from "./goal-path.mjs";
import { parseLocalItem } from "./local-item.mjs";
import { leafSteps, overSteps } from "./goal-steps.mjs";
import { dayNumberOf } from "./project-goal.mjs";

export const GOAL_STATES = Object.freeze(["none", "work", "waits", "late", "completed", "proven"]);
/**
 * What the slack says: `slack` (days, 0 or more), `late` (the last forecast ends `-days` after the day), `past` (the day went by `-days` ago), `later` (a task of it
 * stands in Later), `unknown` (`missing` and `without` say why), `idle` (nothing of it is open), `none` (it has no day), `dates` (its projects say two days in
 * projects.json), `completed`, also once it is proven.
 */
export const GOAL_SLACKS = Object.freeze(["slack", "late", "past", "later", "unknown", "idle", "none", "dates", "completed"]);

const LANES = Object.freeze(["now", "next", "later", "notPlanned"]);
const lower = (v) => String(v).toLowerCase();
const listOf = (v) => (Array.isArray(v) ? v : []);
export const partKey = (project, part) => `${project}/${part}`;

/** Where each item of the roadmaps stands: a Map of the reference to its lane. */
export function lanesOf(held) {
	const out = new Map();
	for (const p of held) for (const lane of LANES) for (const e of listOf(p.roadmap.lanes?.[lane])) {
		const ref = typeof e === "string" ? e : e?.ref;
		if (typeof ref === "string" && !out.has(ref)) out.set(ref, lane);
	}
	return out;
}

/** The open issue that pull request `item` closes, whose work it is, or null. */
export const issueOfPull = (item, open) => (item?.kind === "pr" ? listOf(item.closes).find((on) => open.has(on)) ?? null : null);

/** The open tasks of the projects, `[{ ref, project, labels }]`: every open item but a pull request that closes an open issue, which is that issue's work. */
export function openTasks(index) {
	const out = [];
	for (const [ref, item] of index.open) {
		if (issueOfPull(item, index.open) !== null) continue;
		out.push({ ref, project: index.projectOf(ref), labels: Array.isArray(item.labels) ? item.labels : null });
	}
	return out;
}

/** The slack of one path against `day` (a day's number, or null), as `{ word, days }`. */
function slackOf({ day, dates, path, missing, without, later, today }) {
	if (dates) return { word: "dates", days: null };
	if (day === null) return { word: "none", days: null };
	if (today > day && path.length > 0) return { word: "past", days: day - today };
	if (later.length > 0) return { word: "later", days: null };
	if (missing.length > 0 || without.length > 0) return { word: "unknown", days: null };
	if (path.length === 0) return { word: "idle", days: null };
	// `end` is the day after the last day of work: one that is the goal's own leaves none, and is not late.
	const days = day + 1 - Math.max(...path.map((row) => row.end));
	return { word: days < 0 ? "late" : "slack", days };
}

/**
 * Whether a part of `goal` broke since `said`, also where it works again already. `kept` what the last look kept of the goal: a part it got since did not break for it, however late that part began to work or
 * whatever it is now. One that was seen working (`seen`, the time of the last look that read it so) and works since a later moment broke in between, whatever could not be read meanwhile.
 */
export function brokeSince(goal, said, parts, kept) {
	return goal.parts.some((p) => {
		const key = partKey(p.project, p.part);
		const now = parts.get(key);
		const had = kept?.at === undefined || kept.seen?.[key] !== undefined;
		if (!had || !now) return false;
		if (now.state === "broke") return now.since > said && (kept?.parts?.[key] !== "broke" || now.since > kept.at);
		return Number.isSafeInteger(now.works) && now.works > said && kept?.seen?.[key] > 0 && now.works > kept.seen[key];
	});
}

/**
 * Every goal of `goals` (a Map, `goalsOf`) as it stands today: a Map of its id to
 *
 *   `{ id, state, slack: { word, days }, day, dayOf, path, missing, without, later, own, holds, subgoals, began, projects, steps, alone?, asks? }`
 *
 * `path`, `missing` and `without` as goal-path.mjs has them; `later` its own tasks in Later; `own` its own open tasks `[{ ref, project, lane, end, by }]`; `holds` the requests
 * that hold up its path, the longest first, `next` true for one that nothing else is before; `projects` the ids of the ones that work toward it. An ended goal is in no
 * other's path and has the state it would have. `steps` when it was completed and proven (goal-steps.mjs), null where it is not; `alone` the steps of a goal with subgoals without them; `asks` that all its tasks are done, that it has no part and that nobody said yet whether it is completed.
 *
 * `reads` `[{ id, roadmap, facts, unread? }]` of every project; `folders` `[{ ref, project }]` the open tasks on a folder that somebody gave a goal: a goal's own, `folder` true,
 * which no roadmap has, so they are on no path and say nothing of the slack; `goalOf(ref, known)` `makeTaskGoals`'; `paths` a Map of a task to `{ paths, whole }`; `ran` the tasks
 * a run was on, in small letters; `parts` a Map of `partKey` to `{ state, since }`, or null for one nobody could read; `holds` `[{ id, item, at, line? }]` what waits for a
 * person, by task or pull request; `kept` a Map of a goal to what was kept of it (`{ began, done: [{ ref, project, at }], at?, parts?, seen?, steps?, alone?, reachedAt? }`); `begun` a Map of a
 * project where somebody sorted a task to that task (`said`, a Map of a goal to the tasks known to be its and not to be over, tells which of them a read left out): it counts once the task is not open any more, and until then as the task itself stands; `today` the day's number, `at` the moment.
 */
export function goalsNow({ goals, projects = [], reads = [], folders = [], goalOf = () => ({ goal: null }), paths = new Map(), ran = new Set(), parts = new Map(), holds = [], kept = new Map(), begun = new Map(), said = new Map(), today, at }) {
	const { held, without } = heldOf(reads);
	const index = pathIndex(reads);
	const lanes = lanesOf(held);
	const subs = subgoalMap(goals);
	const wholeOf = new Map(held.map((p) => [p.id, readWhole(p.facts)]));
	const short = new Set(held.filter((p) => leftOut(p.facts)).map((p) => p.id));

	// Which goal each open task is for, and which projects have begun to say so.
	const tasks = openTasks(index);
	const own = new Map([...goals.keys()].map((id) => [id, []]));
	const taskGoal = new Map();
	const openNow = new Set(tasks.map((t) => lower(t.ref)));
	const sorted = new Map([...begun].filter(([, ref]) => !openNow.has(ref)));
	for (const t of tasks) {
		const known = paths.get(lower(t.ref));
		const at = goalOf(t.ref, { labels: t.labels, paths: known?.paths ?? null, whole: known?.whole === true });
		taskGoal.set(t.ref, at);
		// Also one that is for none, or whose goal ended: somebody sorts this project's tasks, and what has no goal there is for none.
		// (pi's word that one is upkeep sorts nothing.)
		if (at.two !== undefined || (at.by !== undefined && at.by !== "plan" && at.idle !== true)) { if (!sorted.has(t.project) || begun.get(t.project) === lower(t.ref)) sorted.set(t.project, lower(t.ref)); }
		if (at.goal === null || !own.has(at.goal)) continue;
		if (lanes.get(t.ref) === "notPlanned") continue;
		own.get(at.goal).push({ ref: t.ref, project: t.project, lane: lanes.get(t.ref) ?? null, end: index.end(t.ref), by: at.by });
	}
	for (const t of folders) {
		const at = goalOf(t.ref);
		taskGoal.set(t.ref, at);
		if (own.has(at.goal)) own.get(at.goal).push({ ref: t.ref, project: t.project, lane: null, end: null, by: at.by, folder: true });
	}
	// A task known to be a goal's that is not among the open items, in a repository of which some were left out: it may be open, so its projects count as the goal's (#1688).
	const dropped = new Set([...lanes].filter(([, lane]) => lane === "notPlanned").map(([ref]) => lower(ref)));
	const overNow = new Set(held.flatMap((p) => listOf(p.facts?.done)).map((d) => lower(d?.ref)));
	const unseen = (id) => listOf(said.get(id)).filter((ref) => !openNow.has(lower(ref)) && !overNow.has(lower(ref)) && !dropped.has(lower(ref))).flatMap((ref) => held.filter((p) => leftOutOf(p.facts, ref)).map((p) => p.id));
	const laneOrder = (row) => { const n = LANES.indexOf(row.lane); return n === -1 ? LANES.length : n; };
	for (const rows of own.values()) rows.sort((a, b) => laneOrder(a) - laneOrder(b));
	/** The projects of which a goal still counts everything on Now and Next. */
	const counted = (goal) => goal.projects.filter((id) => !sorted.has(id));

	// A request is about a task, or about the pull request of one.
	const issueOf = new Map([...index.open].filter(([, i]) => i.kind === "pr").flatMap(([ref, i]) => { const on = listOf(i.closes).find((x) => index.open.has(x)); return on === undefined ? [] : [[lower(ref), on]]; }));
	const holding = new Map();
	for (const h of holds) {
		const ref = lower(issueOf.get(lower(h.item)) ?? h.item);
		holding.set(ref, [...(holding.get(ref) ?? []), h]);
	}

	const known = new Map();
	const onNow = (goal) => ["now", "next"].flatMap((lane) => counted(goal).flatMap((id) => listOf(held.find((p) => p.id === id)?.roadmap.lanes?.[lane]).map((ref) => ({ ref, project: id }))));
	/** The projects of `family` of which a read may have left out a task of theirs, whoever sorted it (issue #1688); `none` that nothing of theirs is known to be open. */
	const cutOf = (family, none) => [...new Set(family.flatMap((g) => [...g.projects, ...g.parts.map((p) => p.project), ...own.get(g.id).map((t) => t.project), ...unseen(g.id)]))]
		.filter((id) => short.has(id) || (none && wholeOf.get(id) === false && family.some((g) => counted(g).includes(id))));
	/** Whether a task of `goal` itself is open, or may be: what was not read is not known to be done. */
	const isOpen = (goal) => own.get(goal.id).length > 0 || pathFrom(index, onNow(goal), today).path.length > 0 || without.some((w) => goal.projects.includes(w.id)) || cutOf([goal], true).length > 0;
	/** The steps of a goal (goal-steps.mjs), null where it is not completed. A circle, which no preview lets through, never is. */
	const alone = new Map();
	const stepsOf = (id, seen = new Set()) => {
		if (known.has(id)) return known.get(id);
		if (seen.has(id)) return null;
		const goal = goals.get(id);
		const under = subs.get(id) ?? [];
		const old = kept.get(id);
		const before = { was: old?.steps, since: old?.at ?? 0, at };
		// What a goal is by itself is worked out beside what its subgoals make of it, and kept (`alone`): without them it is that again.
		let steps, by = null;
		if (under.length > 0) steps = overSteps({ under: under.map((g) => ({ id: g.id, steps: stepsOf(g.id, new Set([...seen, id])) })), ...before });
		{
			const mine = goal.parts.map((p) => { const key = partKey(p.project, p.part); return { key, now: parts.get(key), fresh: old !== undefined && !(old.seen?.[key] > 0) }; });
			// Said by a person, it stands until a part of it breaks; what was broken when they said it, they knew.
			const word = goal.reached !== undefined && !brokeSince(goal, goal.reached.at, parts, old) ? goal.reached : null;
			// One that stood broken at the last look, and did not end this because another could not be read then, did break.
			const broke = old !== undefined && (brokeSince(goal, 0, parts, old) || mine.some((p) => old.parts?.[p.key] === "broke" && Number.isSafeInteger(p.now?.works)));
			// What an earlier release found of a goal with subgoals was theirs.
			by = leafSteps({ broke, old: under.length === 0 && old?.reachedAt !== undefined && goal.reached === undefined ? old.reachedAt : null, parts: mine, open: mine.length > 0 && isOpen(goal), done: listOf(old?.done), word, made: goal.made?.at ?? 0, ...before, ...(old?.alone !== undefined && { was: old.alone }) });
			if (under.length === 0) steps = by;
			else if (seen.size === 0) alone.set(id, by);
		}
		if (seen.size === 0) known.set(id, steps);
		return steps;
	};
	const isDone = (id) => stepsOf(id) !== null;

	const out = new Map();
	const rowOf = (goal) => {
		if (out.has(goal.id)) return out.get(goal.id);
		const subgoals = subs.get(goal.id) ?? [];
		const steps = stepsOf(goal.id);
		const isIt = steps !== null;
		const family = [goal, ...goalsUnder(subs, goal.id).filter((g) => !isDone(g.id))];
		const seeds = isIt ? [] : family.flatMap((g) => [
			...own.get(g.id).filter((t) => t.folder !== true),
			...onNow(g),
		]);
		const { path, missing } = pathFrom(index, seeds, today);
		const later = isIt ? [] : family.flatMap((g) => own.get(g.id)).filter((t) => t.lane === "later").map((t) => t.ref);
		// A project without a roadmap, or whose roadmap did not read, counts only where the goal names it.
		const named = [...new Set(family.flatMap((g) => g.projects))];
		const gaps = isIt ? [] : [
			...without.filter((w) => named.includes(w.id)),
			...cutOf(family, path.length === 0).map((id) => ({ id, why: "items-unread" })),
		];
		const { day, of } = dayOfGoal(goals, goal.id);
		const slack = isIt ? { word: "completed", days: null } : slackOf({ day: dayNumberOf(day), dates: goal.days !== undefined, path, missing, without: gaps, later, today });
		const asked = path.flatMap((row) => (holding.get(lower(row.ref)) ?? []).map((h) => ({ ...h, ref: row.ref, next: row.after.length === 0 }))).sort((a, b) => a.at - b.at);
		const was = kept.get(goal.id);
		const began = was?.began === true || [...path, ...own.get(goal.id).filter((t) => t.folder === true)].some((row) => ran.has(lower(row.ref))) || goal.reached !== undefined || listOf(was?.done).length > 0
			|| goal.parts.some((p) => ["building", "works", "proven", "broke"].includes(parts.get(partKey(p.project, p.part))?.state))
			|| subgoals.some((g) => rowOf(g).state !== "none");
		const state = isIt ? (steps.proven !== null ? "proven" : "completed") : asked.some((h) => h.next) ? "waits" : slack.days !== null && slack.days < 0 ? "late" : began ? "work" : "none";
		const asks = !isIt && subgoals.length === 0 && goal.parts.length === 0 && goal.notYet === undefined && listOf(was?.done).length > 0 && path.length === 0 && later.length === 0 && gaps.length === 0;
		const row = {
			id: goal.id, state, steps, ...(alone.has(goal.id) && { alone: alone.get(goal.id) }), ...(asks && { asks }), slack, day, dayOf: of, path, missing, without: gaps, later, own: own.get(goal.id), holds: asked, subgoals: subgoals.map((g) => g.id), began,
			projects: [...new Set([...goal.projects, ...goal.parts.map((p) => p.project), ...own.get(goal.id).map((t) => t.project), ...listOf(was?.done).map((t) => t.project), ...subgoals.flatMap((g) => rowOf(g).projects)])].filter((id) => typeof id === "string"),
		};
		out.set(goal.id, row);
		return row;
	};
	// The deepest first where the links allow it: `rowOf` asks its subgoals, and a circle written straight into Valkey would ask for ever.
	const order = [...goals.values()].sort((a, b) => goalsUnder(subs, a.id).length - goalsUnder(subs, b.id).length);
	const inCircle = new Set(order.filter((g) => goalsUnder(subs, g.id).some((x) => goalsUnder(subs, x.id).some((y) => y.id === g.id))).map((g) => g.id));
	for (const id of inCircle) out.set(id, { id, state: "none", steps: null, slack: { word: "unknown", days: null }, day: goals.get(id).day ?? null, dayOf: id, path: [], missing: [], without: [], later: [], own: own.get(id), holds: [], subgoals: subs.get(id).map((g) => g.id), began: false, projects: goals.get(id).projects, circle: true });
	for (const goal of order) rowOf(goal);
	return { goals: out, tasks: taskGoal, sorted, index, lanes };
}

/** The open tasks that have no goal, `[{ ref, project, two? }]`, those of an ended goal with them, without the ones somebody said are for none. */
export const tasksWithoutGoal = (now) => [...now.tasks].filter(([ref, at]) => at.goal === null && (at.by === undefined || at.over !== undefined) && now.lanes.get(ref) !== "notPlanned").map(([ref, at]) => ({ ref, project: now.index.projectOf(ref) ?? parseLocalItem(ref)?.project ?? null, ...(at.two && { two: at.two }) }));

/** What comes first of goals: the ones that wait for a person, then the late ones, then by their day, a goal without one after them, and what is completed, proven or ended last, in that order. */
export function goalOrder(goals, now) {
	const rank = (id) => (isEnded(goals.get(id)) ? 6 : { waits: 0, late: 1, completed: 4, proven: 5 }[now.get(id)?.state] ?? 2);
	return [...goals.keys()].sort((a, b) => rank(a) - rank(b)
		|| (now.get(a)?.day ?? "9999").localeCompare(now.get(b)?.day ?? "9999")
		|| (now.get(a)?.slack.days ?? 1e6) - (now.get(b)?.slack.days ?? 1e6)
		|| goals.get(a).name.localeCompare(goals.get(b).name));
}

/** How many goals each request holds up and the least slack among them: a Map of the request's id to `{ goals: [ids], slack }`, for the order of what needs a person. */
export function heldUp(now) {
	const out = new Map();
	for (const row of now.values()) for (const h of row.holds) {
		const at = out.get(h.id) ?? { goals: [], slack: null };
		at.goals.push(row.id);
		if (row.slack.days !== null) at.slack = at.slack === null ? row.slack.days : Math.min(at.slack, row.slack.days);
		out.set(h.id, at);
	}
	return out;
}
