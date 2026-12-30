/**
 * What the time since the last look did to the goals, and what a person's or pi's change does to them (issue #1674, `REQ-GOALS`). Pure: each answers one write of goal-store.mjs.
 *
 * `turnOf(read)` is the look: it keeps how every goal stands, writes a line for what is another than it was, remembers a finished task with its goal and its cost, and stores a
 * plan's goal before its plan goes. `changeOf(read, change)` is a change: THE LOOK FIRST, then the change on top of it, in one write. So what happened in the minutes before is never
 * said to be the change's doing, and nothing of it is lost.
 *
 * NOTHING IS FORGOTTEN BECAUSE A GOAL IS NOT THERE. Its name changed in projects.json, or a newer release wrote its record: what was finished for it stays, and is its again once it is back.
 */
import { pullOf, standing } from "./goal-read.mjs";
import { GOAL_DONE_KEPT_MS } from "./goal-store.mjs";
import { goalChanges, keptNext, slackMark, withEffects } from "./goal-story.mjs";
import { brokeSince } from "./goal-state.mjs";
import { isEnded, linksProblem, planGoalId, storedGoalOf } from "./goals.mjs";
import { LOCAL_ITEM_RE } from "./local-item.mjs";

const lower = (v) => String(v).toLowerCase();
const dayText = (at) => new Date(at).toISOString().slice(0, 10);
const without = (map, keys) => { const next = new Map(map); for (const key of keys) next.delete(key); return next; };

/** How a goal counts for the ones it helps: its slack, and how many of its subgoals are completed and proven. `steps(id)` a goal's own. */
const marksOf = (now, steps = (id) => now.get(id)?.steps ?? null, slackOf = (id) => slackMark(now.get(id).slack)) => new Map([...now].map(([id, row]) => {
	const under = row.subgoals.map(steps);
	return [id, { slack: slackOf(id), completed: under.filter((s) => s !== null).length, proven: under.filter((s) => s !== null && s.proven !== null).length, of: under.length }];
}));

/** The tasks a plan made. */
const madeBy = (p) => p.tasks.filter((t) => typeof t.ref === "string");
/**
 * The goals of plans that no record stands for yet, and the tasks of every plan with the goal they are for, its own or the one it was made for (`aim`): kept from now on, since a plan goes
 * 30 days after it ended. A goal of projects.json that a plan was made for, or helps, gets its record too: under another name in the file it would be gone, and the plan's tasks or its link with it.
 * One with two days there gets none: a record holds one day, and only a person's change, whose preview says it, lets both go.
 * A plan's word that names another goal than the plan does is one an earlier release kept, which read no `aim`.
 */
function adopted(read) {
	const pointed = new Set(read.plans.flatMap((p) => (p.aim !== undefined ? (madeBy(p).length > 0 ? [p.aim] : []) : p.helps !== undefined && read.goals.has(planGoalId(p.id)) ? [p.helps] : [])));
	const goals = [...read.goals.values()].filter((g) => g.from === "plan" || (g.from === "file" && g.days === undefined && pointed.has(g.id))).map((g) => storedGoalOf(g)).filter((g) => g !== null);
	const set = new Map(read.plans.flatMap((p) => {
		const goal = p.aim ?? planGoalId(p.id);
		if (!read.goals.has(goal)) return [];
		return madeBy(p).filter((t) => { const said = read.set.get(lower(t.ref)); return said === undefined || (said.role === "plan" && said.goal !== goal); }).map((t) => [lower(t.ref), { goal, by: p.who.by, role: "plan", at: Date.parse(p.at) }]);
	}));
	return { goals, set };
}

/** Goals a person said are completed (`reached`, goals.mjs), of which a part broke after that: the word is over, or the part's repair would bring it back. (With subgoals it says nothing, and stands again without them.) */
const overtaken = (read) => [...read.goals.values()].filter((g) => g.reached !== undefined && !isEnded(g) && brokeSince(g, g.reached.at, read.parts, read.kept.get(g.id)))
	.map((g) => { const { reached, ...rest } = storedGoalOf(g); return rest; });

/** What was said of tasks that are known to be closed, `GOAL_DONE_KEPT_MS` ago: gone, so the list has an end. What a plan that is still there says of its own stays. */
function forgotten(read, index) {
	const spelled = new Map(read.projects.flatMap((p) => (p.members ?? []).map((m) => [lower(m), m])));
	const open = new Set([...index.open.keys()].map(lower));
	const planned = new Set(read.plans.flatMap((p) => madeBy(p).map((t) => lower(t.ref))));
	return [...read.set].filter(([item, v]) => {
		if (read.at - v.at <= GOAL_DONE_KEPT_MS || open.has(item) || (v.role === "plan" && planned.has(item))) return false;
		if (LOCAL_ITEM_RE.test(item)) return !(read.folders ?? []).some((t) => t.ref === item);
		const [, member, number] = /^(.*)([#!]\d+)$/.exec(item) ?? [];
		return v.shut === true || index.closed(`${spelled.get(member) ?? member}${number}`);
	}).map(([item]) => [item, null]);
}

/**
 * What was said of a task that a read sees closed as nothing anybody will do, with `shut`: that finishes nothing, so no list of finished tasks says it is over once the read has
 * forgotten it, and in a repository of which open items are left out it would look like one of those for good (#1688). Open again, it goes.
 */
function shutSince(read, set, index) {
	const open = new Set([...index.open.keys()].map(lower));
	const dropped = new Set(read.reads.flatMap((p) => (Array.isArray(p.facts?.done) ? p.facts.done : []).filter((d) => d?.reason === "not-planned").map((d) => lower(d.ref))));
	return [...set].flatMap(([item, v]) => {
		if (v.shut === true) { if (!open.has(item)) return []; const { shut, ...rest } = v; return [[item, rest]]; }
		return dropped.has(item) && !open.has(item) ? [[item, { ...v, shut: true }]] : [];
	});
}

/** What `was` had of a goal that no read can say anything of now is still the goal's: it may be finished once it is read again. */
function carried(next, was, { done, set, index }) {
	for (const [ref, project] of Object.entries(was?.own ?? {})) if (!LOCAL_ITEM_RE.test(ref) && next.own[ref] === undefined && !done.has(lower(ref)) && !index.open.has(ref) && !index.closed(ref) && set.get(lower(ref)) === undefined) next.own[ref] = project;
	return next;
}

/** What is another than `was` in which projects are sorted, null for one that is not any more: its only sorted task lost its goal while it was open. */
const sortedSince = (was, now) => new Map([...[...now].filter(([project, ref]) => was.get(project) !== ref), ...[...was.keys()].filter((project) => !now.has(project)).map((project) => [project, null])]);

/** The tasks that were finished since, by goal, and what is kept of finished ones: `{ done, fresh }`, `done` a Map of a task to its entry, or null for one to forget. */
function finished(read, now, { goals, set }) {
	const { index } = now;
	const open = new Set([...index.open.keys()].map(lower));
	const out = new Map();
	const fresh = new Map();
	const known = new Map(read.reads.flatMap((p) => (Array.isArray(p.facts?.done) ? p.facts.done : []).map((d) => [lower(d.ref), { ...d, project: p.id }])));
	const was = new Map([...read.kept].flatMap(([goal, k]) => Object.entries(k.own).map(([ref, project]) => [lower(ref), { goal, project, ref }])));
	const live = (id) => id !== null && id !== undefined && goals.has(id);
	for (const item of new Set([...known.keys(), ...was.keys(), ...set.keys(), ...read.done.keys()])) {
		const kept = read.done.get(item);
		const f = read.work.get(item);
		if (open.has(item)) { if (kept !== undefined) out.set(item, null); continue; }
		const seen = known.get(item);
		const spent = Math.max(kept?.micros ?? 0, f?.spentMicros ?? 0);
		const said = set.get(item);
		if (kept !== undefined) {
			const goal = said === undefined || said.role === "plan" ? kept.goal : said.goal;
			// One that a person says is for none keeps its line, so the word can be taken back.
			if (read.at - kept.at > GOAL_DONE_KEPT_MS || (goal === null && said === undefined)) out.set(item, null);
			else if (spent !== kept.micros || goal !== kept.goal) out.set(item, { ...kept, goal, micros: spent });
			continue;
		}
		const goal = said !== undefined ? said.goal : was.get(item)?.goal ?? null;
		if (!(live(goal) || (goal === null && live(said?.before))) || (seen === undefined && f?.itemState !== "closed" && f?.pr?.state !== "merged")) continue;
		// Closed because nobody will do it: that finished nothing.
		if (seen?.reason === "not-planned" || (f?.closedAs === "not-planned" && f?.pr?.state !== "merged")) continue;
		const at = Math.min(seen?.closedAt ?? f?.closedAt ?? f?.pr?.closedAt ?? read.at, read.at);
		const pull = f?.pr?.state === "merged" ? pullOf(item, f) : null;
		out.set(item, { goal, project: seen?.project ?? was.get(item)?.project ?? f?.project ?? null, at, micros: spent, ...(pull !== null && { pull }) });
		if (goal !== null && was.has(item)) fresh.set(goal, [...(fresh.get(goal) ?? []), { ref: was.get(item).ref, at, ...(pull !== null && { pull }) }]);
	}
	return { done: out, fresh };
}
const applied = (map, changes) => { const next = new Map(map); for (const [key, value] of changes) if (value === null) next.delete(key); else next.set(key, value); return next; };

/**
 * The look: `{ write, after, read }`, `write` what goal-store.mjs `write` takes (its `rev` with it), `after` how the goals stand (`goalsNow`), and `read` with what the look adds to it.
 */
export function turnOf(read) {
	const own = adopted(read);
	own.goals.push(...overtaken(read));
	const goals = applied(read.goals, own.goals.map((g) => [g.id, { ...g, from: "store" }]));
	const first = standing(read, { goals, set: applied(read.set, own.set) });
	for (const [item, gone] of forgotten(read, first.index)) own.set.set(item, gone);
	for (const [item, v] of shutSince(read, applied(read.set, own.set), first.index)) own.set.set(item, v);
	const set = applied(read.set, own.set);
	const { done, fresh } = finished(read, first, { goals, set });
	const all = applied(read.done, done);
	const after = standing(read, { goals, set, done: all });
	const events = [];
	const kept = new Map();
	const asked = new Set(read.holds.map((h) => h.id));
	for (const [id, row] of after.goals) {
		const goal = goals.get(id);
		const was = read.kept.get(id) ?? null;
		if (isEnded(goal)) continue;
		const next = keptNext(row, was, { at: read.at, parts: read.parts, goal, asked, tasks: after.tasks, under: row.subgoals.map((s) => after.goals.get(s)) });
		kept.set(id, carried(next, was, { done, set, index: after.index }));
		if (was !== null) events.push(...goalChanges({ goal, was, row, at: read.at, parts: read.parts, done: fresh.get(id) ?? [], asked, under: row.subgoals.map((s) => after.goals.get(s)) }));
		else if (goal.made && own.goals.some((g) => g.id === id)) events.push({ at: goal.made.at, goal: id, k: "made", by: goal.made.by, role: "person" }, ...(row.steps === null ? [] : [{ at: Math.min(row.steps.completed.at, read.at), goal: id, k: "completed", ...(row.steps.completed.on !== undefined && { on: row.steps.completed.on }) }]));
	}
	const now = marksOf(after.goals);
	// What an earlier release kept has no steps: its count of then is the one of now, where it was reached then.
	const then = (id) => { const k = read.kept.get(id); return k === undefined ? null : k.steps !== undefined ? k.steps : k.reachedAt !== undefined ? after.goals.get(id)?.steps ?? null : null; };
	const was = new Map([...marksOf(after.goals, then, (id) => read.kept.get(id)?.slack ?? null)].filter(([id]) => read.kept.has(id)));
	withEffects(events, { goals, was, now });
	events.sort((a, b) => a.at - b.at);
	return {
		write: { rev: read.rev, goals: own.goals, set: own.set, done, kept, events, sorted: sortedSince(read.sorted, after.sorted), day: dayText(read.at) }, after,
		read: { ...read, goals, set, done: all, kept: applied(read.kept, kept), sorted: after.sorted },
	};
}

/** Whether a look has anything to write: a goal that stands otherwise, a line, a task, or a day that has no slack yet. */
export function turnSays({ write }, read) {
	const same = ([id, next]) => { const was = read.kept.get(id); return was !== undefined && JSON.stringify({ ...was, at: 0 }) === JSON.stringify({ ...next, at: 0 }); };
	return write.events.length > 0 || write.goals.length > 0 || write.set.size > 0 || write.done.size > 0 || write.sorted.size > 0 || [...write.kept].some((e) => !same(e)) || [...write.kept.keys()].some((id) => dayText(read.kept.get(id)?.at ?? 0) !== write.day);
}

/** The lines a change of one goal's record is, each by whoever made it. */
function saidOf(before, after, who) {
	const line = (k, more = {}) => ({ at: who.at, goal: after.id, k, by: who.by, role: who.role, ...more });
	if (before === undefined) return [line("made")];
	if (isEnded(after) !== isEnded(before)) return [line(isEnded(after) ? "ended" : "again")];
	const out = [];
	if (after.day !== before.day) out.push(line("day", { from: before.day ?? null, to: after.day ?? null }));
	for (const on of after.helps) if (!before.helps.includes(on)) out.push(line("helps", { on }));
	for (const on of before.helps) if (!after.helps.includes(on)) out.push(line("unhelps", { on }));
	const words = (g) => JSON.stringify([g.name, g.why ?? null, g.projects, g.parts, g.label ?? null]);
	if (words(after) !== words(before)) out.push(line("words"));
	return out;
}

/**
 * A change over `read`: `goals` the records as they are to be, `gone` the ids that are taken away (the Undo of making one), `set` a Map of a task to its goal, null to take the word back. `who`
 * `{ at, by, role }`. Answers `{ write, before, after, goals, events }`: `before` and `after` how the goals stand (`goalsNow`), for a preview; `events` the change's own lines.
 */
export function changeOf(read, { goals: given = [], gone = [], set: words = new Map(), who }) {
	const turn = turnOf(read);
	const was = turn.read;
	// Made from what was read: a word that the look just ended does not come back with the change.
	const goals = given.map((g) => { if (g.reached === undefined || was.goals.get(g.id)?.reached !== undefined || read.goals.get(g.id)?.reached?.at !== g.reached.at) return g; const { reached, ...rest } = g; return rest; });
	// What the task was for by itself, its plan's goal or a label's, stays beside a person's word, and counts again once that is taken back.
	const set = new Map([...words].map(([ref, v]) => {
		const old = was.set.get(ref);
		const plan = (old?.role === "plan" ? old.goal : old?.plan) ?? null;
		const itself = (old === undefined ? was.done.get(ref)?.goal ?? before(turn, ref) : old.before) ?? null;
		const shut = old?.shut === true ? { shut: true } : {};
		if (v === null) return [ref, plan === null ? null : { goal: plan, at: who.at, by: who.by, role: "plan", ...shut }];
		return [ref, { ...v, ...shut, ...(plan !== null && { plan }), ...(itself !== null && { before: itself }) }];
	}));
	// Of a finished task, whose labels nobody reads any more: the goal it was for, or gone where it was for none.
	const back = (ref) => (set.get(ref) !== null ? set.get(ref).goal : was.set.get(ref)?.before ?? null);
	const asked = new Set(read.holds.map((h) => h.id));
	const next = without(applied(was.goals, goals.map((g) => [g.id, { ...g, from: "store" }])), gone);
	const said = applied(was.set, set);
	const moved = new Map([...was.done].filter(([ref, d]) => set.has(ref) && back(ref) !== d.goal).map(([ref, d]) => [ref, back(ref) === null && set.get(ref) === null ? null : { ...d, goal: back(ref) }]));
	const sorted = new Map([...was.sorted].filter(([, ref]) => words.get(ref) !== null));
	const done = applied(was.done, moved);
	// What only a look knew to be a goal's was so by its label or a part: where that is another now, nothing says it of a task no read holds.
	const other = (g) => { const old = was.goals.get(g.id); return old !== undefined && ((old.label ?? null) !== (g.label ?? null) || old.parts.some((p) => !g.parts.some((q) => q.project === p.project && q.part === p.part))); };
	const looked = applied(was.kept, goals.filter((g) => other(g) && was.kept.has(g.id)).map((g) => [g.id, { ...was.kept.get(g.id), own: {} }]));
	const after = standing(was, { goals: next, set: said, done, sorted, kept: looked });
	const events = goals.flatMap((g) => saidOf(was.goals.get(g.id), g, who));
	const kept = new Map();
	for (const [id, row] of after.goals) {
		const goal = next.get(id);
		const old = looked.get(id) ?? null;
		if (isEnded(goal)) continue;
		kept.set(id, carried(keptNext(row, old, { at: who.at, parts: was.parts, goal, asked, tasks: after.tasks, under: row.subgoals.map((s) => after.goals.get(s)) }), old, { done, set: said, index: after.index }));
		if (old === null) {
			// Made of what works already: its story says that it is completed too, on the day its page says.
			if (!was.goals.has(id) && row.steps !== null) events.push({ at: Math.max(row.steps.completed.at, goal.made?.at ?? 0), goal: id, k: "completed", ...(row.steps.completed.on !== undefined && { on: row.steps.completed.on }) });
			continue;
		}
		const own = events.find((e) => e.goal === id);
		const lines = goalChanges({ goal, was: { ...old, parts: {} }, row, at: who.at, parts: was.parts, asked, under: row.subgoals.map((s) => after.goals.get(s)) }).filter((e) => ["completed", "proven", "back", "late", "intime", "slack", "waits"].includes(e.k));
		for (const e of lines) {
			// That its new task has a question is nobody's doing who gave it the task.
			if (e.k === "waits") { events.push(e); continue; }
			// The change's own line says what it did to the slack. That it completed the goal, or took that back, is one of its own.
			if (own !== undefined && !["completed", "proven", "back"].includes(e.k)) { own.slack = e.slack; continue; }
			const tasks = [...set].filter(([ref, s]) => s?.goal === id || was.set.get(ref)?.goal === id || before(turn, ref) === id).map(([ref]) => ref);
			const whose = tasks.length > 0 || goal.reached?.at !== was.goals.get(id)?.reached?.at ? { by: who.by, role: who.role } : {};
			events.push({ ...e, ...whose, ...(tasks.length === 1 && { ref: tasks[0] }) });
		}
	}
	const [then, now] = [marksOf(turn.after.goals), marksOf(after.goals)];
	withEffects(events, { goals: new Map([...was.goals, ...next]), was: then, now });
	const w = turn.write;
	return {
		before: turn.after, after, goals: next, events,
		write: {
			rev: w.rev, day: w.day, goals: [...w.goals.filter((g) => !goals.some((x) => x.id === g.id) && !gone.includes(g.id)), ...goals], gone, set: new Map([...w.set, ...set]), done: new Map([...w.done, ...moved]), sorted: sortedSince(read.sorted, after.sorted),
			kept: without(new Map([...w.kept, ...kept]), gone), events: [...w.events.filter((e) => !gone.includes(e.goal)), ...events.filter((e) => !gone.includes(e.goal))],
		},
	};
}
/**
 * A change held to the rules of what helps what (`linksProblem`), for the console's preview and for what pi does alone: `{ change, got }`, `change` with the records it writes beside its own and `got`
 * `changeOf`'s answer, or `{ problem, goals }`. A goal of projects.json gets its record with the first change that points at it: under another name in the file it would be gone, and the task or
 * the link with it.
 */
export function heldChange(read, { goals: made = [], gone = [], set = new Map() }, who) {
	const first = new Set([...made.flatMap((g) => g.helps), ...[...set.values()].map((v) => v?.goal)].filter((id) => read.goals.get(id)?.from === "file" && !made.some((g) => g.id === id)));
	const goals = [...made, ...[...first].map((id) => storedGoalOf(read.goals.get(id)))];
	const next = without(new Map([...read.goals, ...goals.map((g) => [g.id, g])]), gone);
	const problem = linksProblem(next, goals.map((g) => g.id));
	return problem !== null ? { problem, goals: next } : { change: { goals, gone, set }, got: changeOf(read, { goals, gone, set, who }) };
}
/** The goal an open task was for before a change. */
const before = (turn, item) => [...turn.after.tasks].find(([ref]) => lower(ref) === item)?.[1].goal ?? null;
