/**
 * What pi may change about the goals (issue #1674, `REQ-GOALS`, `INT-GOALS-DRAFTS`), as a list of changes, and what a list of them makes of the goals. Pure: the look that writes such a list is
 * goals-draft.mjs, what a list does to each goal's state and slack is goal-turn.mjs' `heldChange`.
 *
 * SIX KINDS AND NO OTHER: a task gets a goal or needs none (`task`), a goal helps another (`help`), a goal is made (`new`), becomes part of another (`join`), or gets another name or day
 * (`name`, `day`). That a goal is completed and that one is over are a person's to say, so there is no change that says so. A goal that becomes part of another ends with it, for nothing is left of it.
 *
 * WHAT PI MAY DO ALONE is a person's to say, a switch for each row of the page (`GOAL_SWITCHES`): a change whose switch is off is proposed. Three things are asked whatever the switches say: another goal for
 * a task that a person gave one, also where the whole goal becomes part of another; what completes a goal (goals-draft-runtime.mjs `settle`); and what hangs on a change that is asked itself.
 */
import { randomBytes } from "node:crypto";
import { standing } from "./goal-read.mjs";
import { GOAL_HELPS_MAX, GOAL_PARTS_MAX, GOAL_PROJECTS_MAX, goalNameProblem, goalWhyProblem, isEnded, isGoalId, linksProblem, storedGoalOf } from "./goals.mjs";
import { dayNumberOf, goalKeyOf } from "./project-goal.mjs";
import { isProjectId } from "./project-id.mjs";
import { taskLabelProblem } from "./task-kinds.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";

export const GOAL_CHANGES_MAX = 100;
/** The most goals one look makes. */
export const GOAL_MADE_MAX = 8;
export const GOAL_REASON_MAX = 200;
/** What pi may do alone: `look` whether it looks by itself, `task`, `link`, `shape` and `words` the four rows that are a change. As a deployment has them that never said. */
export const GOAL_SWITCHES = Object.freeze({ look: true, task: true, link: false, shape: false, words: false });
export const newGoalId = () => `g${randomBytes(6).toString("hex")}`;

const lower = (v) => String(v).toLowerCase();
const uniq = (list) => [...new Set(list)];
const reasonOf = (v) => (v === null ? null : typeof v === "string" && v !== "" && v.length <= GOAL_REASON_MAX && !/\p{Cc}/u.test(v) ? v : undefined);

/** What a goal that is made says beside its name, `{ for?, day?, label?, projects? }` (issue #1912), or null where one of them is none a goal may have. pi makes goals with a name alone. */
function saidOfNew(v) {
	const { for: text, day, label, projects } = v;
	if ((text !== undefined && goalWhyProblem(text) !== null) || (day !== undefined && dayNumberOf(day) === null) || (label !== undefined && taskLabelProblem(label) !== null)) return null;
	if (projects !== undefined && !(Array.isArray(projects) && projects.length > 0 && projects.length <= GOAL_PROJECTS_MAX && uniq(projects).length === projects.length && projects.every((id) => isProjectId(id)))) return null;
	return { ...(text !== undefined && { for: text }), ...(day !== undefined && { day }), ...(label !== undefined && { label }), ...(projects !== undefined && { projects: [...projects] }) };
}

/** A stored change rebuilt from its fields, or null. `why` its reason in one line, null for none. */
export function goalChangeOf(v) {
	const why = reasonOf(v?.why ?? null);
	if (why === undefined) return null;
	if (v?.k === "task") return typeof v.ref === "string" && WORK_ITEM_RE.test(lower(v.ref)) && (v.goal === null || isGoalId(v.goal)) ? { k: "task", ref: v.ref, goal: v.goal, why } : null;
	if (v?.k === "help" || v?.k === "join") return isGoalId(v.goal) && isGoalId(v.on) && v.goal !== v.on ? { k: v.k, goal: v.goal, on: v.on, why } : null;
	if (v?.k === "new") {
		const said = isGoalId(v.goal) && goalNameProblem(v.name) === null ? saidOfNew(v) : null;
		return said === null ? null : { k: "new", goal: v.goal, name: v.name, ...said, why };
	}
	if (v?.k === "name") return isGoalId(v.goal) && goalNameProblem(v.name) === null ? { k: "name", goal: v.goal, name: v.name, why } : null;
	if (v?.k === "day") return isGoalId(v.goal) && dayNumberOf(v.day) !== null ? { k: "day", goal: v.goal, day: v.day, why } : null;
	return null;
}

/** What makes two changes the same wish, whatever their reasons: what a person did not want is not proposed again. `names` the goals that are only made with it, whose ids say nothing the next time. */
export function goalChangeKey(c, names = new Map()) {
	const on = (id) => (names.has(id) ? `new:${goalKeyOf(names.get(id))}` : id);
	return { task: () => `task:${lower(c.ref)}>${c.goal === null ? "none" : on(c.goal)}`, help: () => `help:${on(c.goal)}>${on(c.on)}`, join: () => `join:${c.goal}>${c.on}`, new: () => `new:${goalKeyOf(c.name)}`, name: () => `name:${c.goal}`, day: () => `day:${c.goal}` }[c.k]();
}
export const madeNames = (changes) => new Map(changes.filter((c) => c.k === "new").map((c) => [c.goal, c.name]));
/** The goals and the tasks a list of changes is about, the ones it makes left out. */
export function aboutOf(changes) {
	const made = madeNames(changes);
	return { goals: uniq(changes.flatMap((c) => [c.goal, c.on].filter((id) => typeof id === "string" && !made.has(id)))), tasks: uniq(changes.filter((c) => c.k === "task").map((c) => c.ref)) };
}

/** The audit rows of a list of changes, one each: the goal and the task by their ids, and none of their words. */
export const changeRows = (changes, more) => changes.map((c) => ({ goal: c.goal ?? null, change: c.k, ...(c.on !== undefined && { on: c.on }), ...(c.ref !== undefined && { ref: c.ref }), ...more }));

const ORDER = Object.freeze(["new", "join", "name", "day", "help", "task"]);
/**
 * What `changes` make of the goals `read` has, as goal-turn.mjs `heldChange` takes it: `{ goals, gone, set, taken, left }`, `taken` the changes that can be made, in the order they were given, and
 * `left` the ones that cannot, or that say what is so already. Each is held to the goals with the ones before it: goals first, then links, then tasks. `who` `{ at, by, role }`.
 */
export function changesOver(read, changes, who) {
	const now = standing(read);
	const goals = new Map(read.goals);
	const touched = new Set();
	const set = new Map();
	const taken = new Set();
	const joined = new Map();
	const [named, dated] = [new Set(), new Set()];
	const live = (id) => goals.has(id) && !isEnded(goals.get(id)) && (now.goals.get(id)?.steps ?? null) === null;
	const sameName = (name, but = null) => [...goals.values()].some((g) => g.id !== but && !isEnded(g) && goalKeyOf(g.name) === goalKeyOf(name));
	/** The records in `next` in place of the ones there are, unless something can not be so. */
	const put = (next) => {
		const with_ = new Map([...goals, ...next.map((g) => [g.id, g])]);
		if (next.some((g) => g.helps.length > GOAL_HELPS_MAX || g.parts.length > GOAL_PARTS_MAX || g.projects.length > GOAL_PROJECTS_MAX) || linksProblem(with_, next.map((g) => g.id)) !== null) return false;
		for (const g of next) { goals.set(g.id, g); touched.add(g.id); }
		return true;
	};
	const as = (id, fields) => ({ ...storedGoalOf(goals.get(id)), ...fields });
	const taskAt = new Map([...now.tasks].map(([ref, at]) => [lower(ref), { ref, at }]));
	const make = {
		new: (c) => !goals.has(c.goal) && !sameName(c.name) && (c.day === undefined || dayNumberOf(c.day) >= read.today)
			&& put([{ v: 1, id: c.goal, name: c.name, ...(c.for !== undefined && { why: c.for }), ...(c.day !== undefined && { day: c.day }), helps: [], projects: c.projects ?? [], parts: [], ...(c.label !== undefined && { label: c.label }), made: who }]),
		join(c) {
			if (!live(c.goal) || !live(c.on)) return false;
			const [from, into] = [goals.get(c.goal), goals.get(c.on)];
			const [day, label, why] = [into.day ?? from.day, into.label ?? from.label, into.why ?? from.why];
			const parts = [...into.parts, ...from.parts.filter((p) => !into.parts.some((x) => x.project === p.project && x.part === p.part))];
			const next = [
				as(c.on, { helps: uniq([...into.helps, ...from.helps]).filter((id) => id !== c.goal && id !== c.on), projects: uniq([...into.projects, ...from.projects]), parts, ...(day !== undefined && { day }), ...(label !== undefined && { label }), ...(why !== undefined && { why }) }),
				as(c.goal, { ended: who }),
				...[...goals.values()].filter((g) => ![c.goal, c.on].includes(g.id) && g.helps.includes(c.goal)).map((g) => as(g.id, { helps: uniq(g.helps.map((id) => (id === c.goal ? c.on : id))) })),
			];
			if (!put(next)) return false;
			joined.set(c.goal, c.on);
			const its = [...[...taskAt.values()].filter(({ at }) => at.goal === c.goal).map(({ ref }) => lower(ref)), ...[...read.done].filter(([, d]) => d.goal === c.goal).map(([ref]) => ref)];
			for (const ref of its) set.set(ref, { goal: c.on, ...who });
			for (const [ref, v] of set) if (v.goal === c.goal) set.set(ref, { ...v, goal: c.on });
			return true;
		},
		name: (c) => live(c.goal) && !named.has(c.goal) && goals.get(c.goal).name !== c.name && !sameName(c.name, c.goal) && put([as(c.goal, { name: c.name })]) && Boolean(named.add(c.goal)),
		day: (c) => live(c.goal) && !dated.has(c.goal) && goals.get(c.goal).day !== c.day && dayNumberOf(c.day) >= read.today && put([as(c.goal, { day: c.day })]) && Boolean(dated.add(c.goal)),
		help: (c) => live(c.goal) && live(c.on) && !goals.get(c.goal).helps.includes(c.on) && put([as(c.goal, { helps: [...goals.get(c.goal).helps, c.on] })]),
		task(c) {
			const task = taskAt.get(lower(c.ref));
			const goal = joined.get(c.goal) ?? c.goal;
			if (task === undefined || given.has(lower(c.ref)) || (goal !== null && !live(goal))) return false;
			// That a task needs none says nothing of one that two goals fit: one of the two has to be named.
			if (goal === null ? task.at.goal !== null || task.at.two !== undefined || read.set.get(lower(c.ref))?.goal === null || (task.at.by !== undefined && task.at.over === undefined) : task.at.goal === goal) return false;
			given.add(lower(c.ref));
			set.set(lower(c.ref), { goal, ...who });
			return true;
		},
	};
	const given = new Set();
	for (const k of ORDER) for (const c of changes) if (c.k === k && make[k](c)) taken.add(c);
	const made = [...touched].map((id) => goals.get(id)).map(({ from, fileDay, days, ...g }) => g);
	return { goals: made, gone: [], set, taken: changes.filter((c) => taken.has(c)), left: changes.filter((c) => !taken.has(c)) };
}

/** `changes` without a goal that is made for nothing: one that no task is for and that no other goal helps or is helped by. */
export function withoutEmpty(changes) {
	const used = new Set(changes.flatMap((c) => (c.k === "task" ? [c.goal] : c.k === "help" ? [c.goal, c.on] : [])));
	return changes.filter((c) => c.k !== "new" || used.has(c.goal));
}
/** `changes` without what hangs on a goal of `all` that is not made with them. */
export function whole(changes, all = changes) {
	const [has, made] = [madeNames(changes), madeNames(all)];
	return changes.filter((c) => [c.goal, c.on].every((id) => typeof id !== "string" || !made.has(id) || has.has(id)));
}

/** Whether what is said of a task was said by a person. */
const byPerson = (entry) => entry !== undefined && !["pi", "plan"].includes(entry.role);
/** Which switch lets pi make a change alone, or null for one that is always asked. */
export function switchOf(c, read) {
	if (c.k === "join" && [...read.set.values()].some((v) => v.goal === c.goal && byPerson(v))) return null;
	if (c.k !== "task") return { help: "link", new: "shape", join: "shape", name: "words", day: "words" }[c.k];
	const at = [...standing(read).tasks].find(([ref]) => lower(ref) === lower(c.ref))?.[1];
	if (byPerson(read.set.get(lower(c.ref)))) return null;
	return at?.goal === null || at === undefined ? "task" : "shape";
}
/** `changes` as pi may make them: `{ alone, asks }`. */
export function byDoor(changes, read, switches) {
	const alone = whole(changes.filter((c) => { const door = switchOf(c, read); return door !== null && switches[door] === true; }), changes);
	// A goal that goes here is one nothing names, so nothing hangs on it.
	const kept = withoutEmpty(alone);
	return { alone: kept, asks: changes.filter((c) => !kept.includes(c)) };
}

// ---- taking it back -------------------------------------------------------------------------------------------------------------

/** What a goal says, apart from who made it and when it was completed. */
export const wordsOfGoal = (g) => (g === undefined || g === null ? null : JSON.stringify([g.name, g.why ?? null, g.day ?? null, [...g.helps].sort(), [...g.projects].sort(), g.parts.map((p) => `${p.project}/${p.part}`).sort(), g.label ?? null, isEnded(g)]));
/** What somebody said of a task, as a word that can be put back: a goal's id, `none`, or null where nobody said anything. */
export const wordOfTask = (entry) => (entry === undefined || entry === null || entry.role === "plan" ? null : entry.goal ?? "none");

/** What an Undo of `change` (`{ goals, set }`, as it was written over `read`) needs: `{ goals: [[id, before, after]], set: [[ref, before, after]] }`, `before` null for a goal it made. */
export function backOf(read, { goals, set }) {
	return {
		goals: goals.map((g) => [g.id, read.goals.has(g.id) ? storedGoalOf(read.goals.get(g.id)) : null, storedGoalOf(g)]),
		set: [...set].map(([ref, v]) => [ref, wordOfTask(read.set.get(ref)), wordOfTask(v)]),
	};
}
/**
 * `back` over the goals as they are now, as `heldChange` takes it, with `kept` how many of its goals and tasks stay because somebody changed them since: nobody's change is taken back with pi's.
 */
export function undoOver(read, back, who) {
	const goals = [];
	const gone = [];
	let kept = 0;
	const set = new Map();
	for (const [ref, before, after] of back.set) {
		if (wordOfTask(read.set.get(ref)) !== after) { kept += 1; continue; }
		if (before !== after) set.set(ref, before === null ? null : { goal: before === "none" ? null : before, ...who });
	}
	const same = (id, after) => wordsOfGoal(read.goals.get(id)) === wordsOfGoal(after);
	/** A goal as it was, with what a person has said since of whether it is completed: that is no word of pi's to take back. */
	const asWas = ({ reached, notYet, ...before }, now) => ({ ...before, ...(now.reached !== undefined && { reached: now.reached }), ...(now.notYet !== undefined && { notYet: now.notYet }) });
	for (const [id, before, after] of back.goals) {
		if (!read.goals.has(id) || !same(id, after)) kept += 1;
		else if (before === null) gone.push(id);
		else if (wordsOfGoal(before) !== wordsOfGoal(after)) goals.push(asWas(before, read.goals.get(id)));
	}
	// One that something was given to since stays, and so does what hangs on it.
	for (let again = true; again;) {
		again = false;
		const next = new Map([...read.goals, ...goals.map((g) => [g.id, g])]);
		for (const id of [...gone]) {
			const held = [...next.values()].some((g) => !gone.includes(g.id) && g.helps.includes(id)) || [...read.set].some(([ref, v]) => v.goal === id && !set.has(ref)) || [...read.done].some(([ref, d]) => d.goal === id && !set.has(ref));
			if (held) { gone.splice(gone.indexOf(id), 1); kept += 1; again = true; }
		}
	}
	return { goals, gone, set, kept };
}
