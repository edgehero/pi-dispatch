/**
 * What happened to a goal (issue #1674, `REQ-GOALS`, `INT-GOALS` "events"): the lines of its story, and what is kept of a goal between two looks so that the next
 * one can tell what changed. Pure. Every line comes from the record: a person's change, or a difference between two looks. No model writes one.
 *
 *   made, ended, again     somebody made the goal, ended it, or went on with an ended one
 *   reached, back          it is reached, or it is not any more
 *   part                   a part of it is proven (`to` `proven`) or broke (`broke`)
 *   late, intime           its last forecast ends after its day now, or no longer does
 *   day                    its day moved, `from` and `to`
 *   waits, waited          a request began to hold up its next task, or no longer does, `ms` how long
 *   slack                  its slack is another, and `ref` the task that did it
 *   done                   a task of it was finished
 *   helps, unhelps, words  it helps a goal more or one less (`on`), or its name, its sentence or what belongs to it was changed
 *
 * ONE THING, ONE LINE. A part that breaks and takes its goal back is the goal's `back`, `on` that part, and no second line. What it did to the slack stands on it as
 * `slack`, `[before, after]`, and what it did to each goal it helps in `above`: that one's slack, and how many of its subgoals are reached now (`count`). The helped goal has
 * its own line in its own story, `under` the goal that did it, and the page Goals leaves that one out. A slack is a number of days, late ones below 0, or one
 * of `GOAL_SLACKS`' words where it is no number (`slackMark`).
 */
import { goalsAbove, isGoalId } from "./goals.mjs";
import { GOAL_SLACKS, GOAL_STATES, partKey } from "./goal-state.mjs";

export const GOAL_EVENTS = Object.freeze(["made", "ended", "again", "reached", "back", "part", "late", "intime", "day", "waits", "waited", "slack", "done", "helps", "unhelps", "words"]);
/** The ones the page Goals lists for all of them: the issue's own five. The others stand on the goal's page. */
export const GOAL_NEWS = Object.freeze(["made", "ended", "again", "reached", "back", "part", "late", "intime", "day", "waits", "waited"]);
export const GOAL_EVENTS_KEPT = 200;
export const GOAL_NEWS_KEPT = 1000;
export const GOAL_SPANS_MAX = 120;
export const GOAL_LINE_MAX = 200;
export const GOAL_SLACK_DAYS = 400;
const PULLS_MAX = 5;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const text = (v, max) => typeof v === "string" && v !== "" && v.length <= max && !/[\p{Cc}]/u.test(v);
export const slackMark = ({ word, days }) => days ?? word;
const isMark = (v) => Number.isSafeInteger(v) || GOAL_SLACKS.includes(v);
const isPair = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => x === null || isMark(x));
const DAY = /^20\d{2}-\d{2}-\d{2}$/;
const PART = /^[a-z0-9-]{1,32}\/[a-z0-9-]{1,32}$/;

const FIELDS = Object.freeze({
	by: (v) => text(v, 64), role: (v) => text(v, 16), ref: (v) => text(v, 300), line: (v) => text(v, GOAL_LINE_MAX), ms: count,
	on: (v) => isGoalId(v) || (typeof v === "string" && PART.test(v)), from: (v) => v === null || (typeof v === "string" && DAY.test(v)), to: (v) => v === null || (typeof v === "string" && (DAY.test(v) || ["proven", "broke"].includes(v))),
	pulls: (v) => Array.isArray(v) && v.length <= PULLS_MAX && v.every((n) => text(n, 300)), slack: isPair,
	above: (v) => Array.isArray(v) && v.every((x) => plain(x) && isGoalId(x.goal) && (x.slack !== undefined || x.count !== undefined) && (x.slack === undefined || isPair(x.slack)) && (x.count === undefined || (Array.isArray(x.count) && x.count.length === 2 && x.count.every(count)))),
	under: isGoalId,
});
/** One line as it is stored, rebuilt from its known fields, or null. */
export function goalEventOf(raw) {
	let v = raw;
	if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return null; } }
	if (!plain(v) || !count(v.at) || !isGoalId(v.goal) || !GOAL_EVENTS.includes(v.k)) return null;
	return { at: v.at, goal: v.goal, k: v.k, ...Object.fromEntries(Object.entries(FIELDS).filter(([key, fits]) => v[key] !== undefined && fits(v[key])).map(([key]) => [key, v[key]])) };
}

/** What is kept of a goal between two looks, rebuilt, or null. */
export function keptGoalOf(raw) {
	let v = raw;
	if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return null; } }
	if (!plain(v) || v.v !== 1 || !count(v.at) || !GOAL_STATES.includes(v.state) || !count(v.since) || !isMark(v.slack)) return null;
	return {
		v: 1, at: v.at, state: v.state, since: v.since, slack: v.slack, began: v.began === true, day: typeof v.day === "string" && DAY.test(v.day) ? v.day : null,
		spans: (Array.isArray(v.spans) ? v.spans : []).filter((s) => Array.isArray(s) && GOAL_STATES.includes(s[0]) && count(s[1])),
		parts: plain(v.parts) ? v.parts : {}, holds: (Array.isArray(v.holds) ? v.holds : []).filter((h) => plain(h) && text(h.id, 200) && count(h.at)),
		path: plain(v.path) ? v.path : {}, own: plain(v.own) ? v.own : {}, lates: v.lates === true,
	};
}

const isLate = (mark) => typeof mark === "number" && mark < 0;
/**
 * What to keep of a goal as `row` (`goalsNow`) has it at `at`, after `was`. `under` how its subgoals stand: a request on a task of one is that one's to say, so it is not kept here. `asked`
 * the ids of every request that still waits for somebody: one whose line was written stays kept until it does not, also while its task stands behind another or is not on the path. Not once
 * the task is another goal's or for none: that goal says then that it waits. `tasks` which goal each open task is for (`goalsNow`).
 */
export function keptNext(row, was, { at, parts = new Map(), goal, under = [], asked = new Set(), tasks = new Map() }) {
	const theirs = new Set(under.flatMap((r) => r.holds.map((h) => h.id)));
	const had = new Set((was?.holds ?? []).map((h) => h.id));
	const left = (h) => { const to = tasks.get(h.ref); return to !== undefined && (to.goal !== null || to.by !== undefined) && to.goal !== goal.id && !row.holds.some((x) => x.id === h.id); };
	const spans = was === null ? [[row.state, at]] : was.state === row.state ? was.spans : [...was.spans, [row.state, at]];
	const slack = slackMark(row.slack);
	return {
		v: 1, at, state: row.state, since: was !== null && was.state === row.state ? was.since : at, slack, began: row.began, day: row.day,
		// The first stays: it says when the goal's bar begins.
		spans: spans.length <= GOAL_SPANS_MAX ? spans : [spans[0], ...spans.slice(-(GOAL_SPANS_MAX - 1))],
		parts: Object.fromEntries(goal.parts.map((p) => [partKey(p.project, p.part), parts.get(partKey(p.project, p.part))?.state ?? was?.parts[partKey(p.project, p.part)] ?? null]).filter(([, s]) => s !== null)),
		holds: [...(was?.holds ?? []).filter((h) => asked.has(h.id) && !theirs.has(h.id) && !left(h)), ...row.holds.filter((h) => h.next && !had.has(h.id) && !theirs.has(h.id)).map(({ id, ref, at: since, line }) => ({ id, ref, at: since, ...(text(line, GOAL_LINE_MAX) && { line }) }))],
		path: Object.fromEntries(row.path.map((p) => [p.ref, p.end])), own: Object.fromEntries(row.own.map((t) => [t.ref, t.project])),
		// Whether it is late as far as is known: a slack nobody can read for a while makes a late goal neither in time nor late anew.
		lates: isLate(slack) ? true : typeof slack === "number" || ["none", "idle", "reached"].includes(slack) ? false : was?.lates === true,
	};
}

/** The task that made a path end later or sooner, or that keeps its slack unknown: the one whose forecast is the last, before or after. */
function movedBy(row, was) {
	if (typeof was.slack === "number" && row.slack.days === null) return row.later[0] ?? row.missing[0]?.ref ?? null;
	const now = Object.fromEntries(row.path.map((p) => [p.ref, p.end]));
	const last = (path) => Object.entries(path).filter(([, end]) => Number.isSafeInteger(end)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
	const [before, after] = [last(was.path), last(now)];
	// Later: what ends last now. Sooner: what ended last before, and is over or ends sooner.
	const later = after !== null && (before === null || now[after] > was.path[before]);
	const ref = later ? after : before !== null && now[before] !== was.path[before] ? before : after;
	if (ref !== null && now[ref] !== was.path[ref]) return ref;
	// Where nothing about that one changed: the task whose forecast was missing. Else what is known did (a read that left items out, or holds them again), and no task did that.
	return typeof was.slack === "number" ? null : last(Object.fromEntries(Object.entries(now).filter(([on]) => !Number.isSafeInteger(was.path[on]))));
}

/**
 * What the time between two looks did to one goal, as lines without what they did to the goals above it. `was` what was kept, `row` how it stands, `done` the tasks of it
 * that were finished since `[{ ref, pull? }]`, `under` how its subgoals stand (rows),
 * and `asked` the ids of every request that still waits for somebody.
 */
export function goalChanges({ goal, was, row, at, parts = new Map(), done = [], under = [], asked = new Set() }) {
	const out = [];
	const line = (k, more = {}, when = at) => out.push({ at: when, goal: goal.id, k, ...more });
	const slack = [was.slack, slackMark(row.slack)];
	const moved = slack[0] !== slack[1];
	const effect = moved ? { slack } : {};
	for (const t of done) line("done", { ref: t.ref, ...(t.pull && { pulls: [t.pull] }) }, t.at ?? at);
	const turned = goal.parts.flatMap((p) => {
		const key = partKey(p.project, p.part);
		const [before, now] = [was.parts[key], parts.get(key)];
		return before === undefined || !now || before === now.state || !["proven", "broke"].includes(now.state) ? [] : [{ on: key, to: now.state, at: Math.min(Math.max(now.since ?? at, was.at), at) }];
	});
	const [gets, loses] = [row.state === "reached" && was.state !== "reached", was.state === "reached" && row.state !== "reached"];
	// The part that did it says so on the goal's own line; any other has one of its own.
	const did = gets ? turned.findLast((p) => p.to === "proven") : loses ? turned.findLast((p) => p.to === "broke") : undefined;
	for (const p of turned) if (p !== did) line("part", { on: p.on, to: p.to }, p.at);
	if (gets) {
		const pulls = done.flatMap((t) => (t.pull ? [t.pull] : [])).slice(-PULLS_MAX);
		line("reached", { ...(did !== undefined && { on: did.on }), ...(pulls.length > 0 && { pulls }), ...effect }, did?.at ?? at);
	} else if (loses) {
		const on = did?.on ?? under.find((r) => r.state !== "reached")?.id;
		line("back", { ...(on !== undefined && { on }), ...effect }, did?.at ?? at);
	} else {
		const ref = moved ? movedBy(row, was) : null;
		const by = ref === null ? {} : { ref };
		const lateNow = isLate(slack[1]);
		// What makes it late is what ends last, whatever changed.
		const ends = row.path.filter((p) => Number.isSafeInteger(p.end)).sort((a, b) => b.end - a.end)[0]?.ref;
		if (lateNow && !was.lates) line("late", { ...(ends !== undefined ? { ref: ends } : by), ...effect });
		else if (was.lates && typeof slack[1] === "number" && !lateNow) line("intime", { ...by, ...effect });
		else if (moved) line("slack", { ...by, ...effect });
	}
	// A request of a subgoal is the subgoal's line: it stands on this goal as what holds it up, and not twice in the news.
	const theirs = new Set(under.flatMap((r) => r.holds.map((h) => h.id)));
	const had = new Set(was.holds.map((h) => h.id));
	for (const h of row.holds) if (h.next && !had.has(h.id) && !theirs.has(h.id)) line("waits", { ref: h.ref, ...(text(h.line, GOAL_LINE_MAX) && { line: h.line }) }, Math.min(Math.max(h.at, was.at), at));
	// Answered, withdrawn or gone. One that only stands behind another task now, or on another goal's, still waits.
	for (const h of was.holds) if (!asked.has(h.id)) line("waited", { ref: h.ref, ms: Math.max(0, at - h.at), ...(h.line !== undefined && { line: h.line }) });
	return out;
}

/** The kinds of a line that can carry what it did to other goals, the ones a person or a task did before the ones that follow from them. */
const CARRIES = Object.freeze(["day", "ended", "again", "helps", "unhelps", "words", "reached", "back", "late", "intime", "slack", "made", "part"]);
const FOLLOWS = Object.freeze(["back", "late", "intime", "slack", "reached"]);
/**
 * `events` with what each did to the goals above it. `was` and `now` Maps of a goal to `{ slack, reached, of }`: its slack's mark, and how many of its subgoals are reached.
 * Where several goals under one moved at once nobody can say which of them did it, so the change stands on the one that has no other that moved under it, and on
 * none where two are left.
 */
export function withEffects(events, { goals, was, now }) {
	const carries = new Map();
	for (const k of CARRIES) for (const e of events) if (e.k === k && !carries.has(e.goal)) carries.set(e.goal, e);
	for (const [id, before] of was) {
		const after = now.get(id);
		if (after === undefined) continue;
		const moved = before.slack !== after.slack;
		const counted = after.of > 0 && (before.reached !== after.reached || before.of !== after.of);
		if (!moved && !counted) continue;
		const from = [...carries.values()].filter((e) => goalsAbove(goals, e.goal).some((g) => g.id === id) || (e.k === "unhelps" && e.on === id));
		const nearest = from.filter((e) => !from.some((o) => o !== e && goalsAbove(goals, o.goal).some((g) => g.id === e.goal)));
		if (nearest.length !== 1) continue;
		const [e] = nearest;
		e.above = [...(e.above ?? []), { goal: id, ...(moved && { slack: [before.slack, after.slack] }), ...(counted && { count: [after.reached, after.of] }) }];
		// That a goal is reached is news by itself, whoever did it, and says which subgoal was the last.
		if (e.k === "reached") for (const own of events) if (own.goal === id && own.k === "reached" && own.on === undefined && own.by === undefined) own.on = e.goal;
		for (const own of events) if (own.goal === id && own.k !== "reached" && FOLLOWS.includes(own.k)) own.under = e.goal;
	}
	return events;
}
