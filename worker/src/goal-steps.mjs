/**
 * The two steps a goal ends in (issue #1723, `REQ-GOALS`): COMPLETED, its work is done, and PROVEN, it held for `PROVEN_AFTER_MS`, the same number of days as a part's.
 * Pure: no clock, no store.
 *
 * COMPLETED. A goal without subgoals: every part of it works and none of its tasks is open, or a person said so. One with subgoals: every subgoal is, and its own parts and a person's
 * word say nothing. What was completed stays so when a task is given to it later. A part that stops working takes it back, and it is completed anew only by the same rule.
 *
 * PROVEN. A goal without subgoals: its parts worked for those days since (`from`), and each passed a test after that moment. One that was in time without a passed test waits for it, and is
 * proven the moment it passes. A person's word alone (`from` null) never leads there: nothing tests it. One with subgoals: every subgoal is.
 *
 * WHAT IS NOT KNOWN CHANGES NOTHING. A part whose record nobody could read leaves the steps as they were at the last look, and open items that were left out of a read complete no goal.
 *
 * THE DAYS A WORD STARTED END WITH IT. Who says a goal is completed while a task of it is open starts its days (`word`). Taken back with that task still open, it is as it was before. Once
 * nothing is open the goal is completed without the word, and the days are its own.
 *
 * `{ completed: { at, on?, ref?, by?, role? }, from, tested, proven: { at, on? } | null, word?, again? }`, or null for a goal that is not completed. `on` the subgoal or the part (`project/part`) that was the last,
 * `ref` the task; `from` since when it is held to its proof, null where nothing tests it; `tested` when a test of every part of it had passed since; `again` that it went back and was completed anew since the last look.
 */
import { PROVEN_AFTER_MS } from "./part-state.mjs";

export { PROVEN_AFTER_MS };
/** The states in which a goal needs nothing more of anybody. */
export const GOAL_OVER = Object.freeze(["completed", "proven"]);
export const isOver = (state) => GOAL_OVER.includes(state);
export const PROVEN_DAYS = PROVEN_AFTER_MS / 86_400_000;

/** Steps that stand without the word they had. */
const ownOf = ({ word, ...steps }, completed) => ({ ...steps, completed });
const last = (rows) => rows.reduce((a, b) => (b.at > a.at ? b : a));

/**
 * The steps of a goal without subgoals. `parts` `[{ key, now, fresh? }]`, `fresh` for one that no look saw working for this goal yet, `now` `{ works, passed }` of the part (`partHolds`), null where nobody could read it and undefined where it is not there; `open` whether a task of it
 * is open, or may be; `done` `[{ ref, at }]` its finished tasks; `word` a person's word that still stands, or null; `was` what was kept of its steps, null where it was not completed, undefined where nobody looked by this rule yet; `since` the time of
 * the last look, or 0; `made` when it was made; `old` when an earlier release found that all of its parts were proven, or null: it is proven since then, whatever is open; `at` now.
 */
export function leafSteps({ parts, open, done, broke = false, word = null, was, since = 0, made = 0, old = null, at }) {
	// Unread: as it was, also where an earlier release had it. What a person said, or took back, counts all the same.
	if (parts.some((p) => p.now === null)) {
		if (was) return was.completed.by === undefined || word !== null ? was : was.from === null || (was.word === true && open) ? null : ownOf(was, { at: was.from });
		if (was === undefined && old !== null) return { completed: { at: old }, from: old, tested: old, proven: { at: old } };
	}
	const works = parts.length > 0 && parts.every((p) => Number.isSafeInteger(p.now?.works));
	const newest = works ? Math.max(...parts.map((p) => p.now.works)) : null;
	// What an earlier release found is over where a part broke and was put right since.
	if (old !== null && newest !== null && newest > old) old = null;
	// Held to its proof: since before, or from now on.
	const held = works && was && was.from !== null && !broke && !(was.word === true && open && word === null);
	let mine = null;
	// A part it got since then: it was completed all the while, and its days begin where that part began to work.
	if (held && newest > was.from) mine = { ...was, from: newest, tested: null, proven: null };
	// Or one that worked for longer: that needs a passed test of its own since then.
	else if (held) mine = parts.some((p) => p.fresh && !(p.now.passed > was.from)) ? { ...was, tested: null, proven: null } : was;
	// Who says that it is completed says that what is open is not needed for it: its days start once its parts work.
	else if (works && (!open || old !== null || word !== null)) {
		const what = last([...(open && word !== null ? [{ at: word.at }] : []), ...done.map((t) => ({ at: t.at, ref: t.ref })), ...parts.map((p) => ({ at: p.now.works, on: p.key }))]);
		// Found at this look, so it did not happen before the last one: that one had it open. Where nobody looked by this rule yet, it is the day it was.
		const from = Math.min(Math.max(what.at, made, was === undefined ? 0 : since), old ?? at);
		mine = { completed: { ...what, at: from }, from, tested: old, proven: old === null ? null : { at: old }, ...(was && was.from !== null && { again: true }) };
	}
	if (mine === null) return word === null ? null : { completed: { ...word }, from: null, tested: null, proven: null };
	const { from } = mine;
	const passed = parts.every((p) => Number.isSafeInteger(p.now.passed) && p.now.passed > from) ? Math.max(...parts.map((p) => p.now.passed)) : null;
	const tested = mine.tested ?? passed;
	const due = from + PROVEN_AFTER_MS;
	// Proven by the new part as well: nothing changed, so the day stays.
	const proven = mine.proven ?? (tested !== null && at >= due ? (held && was.proven) || { at: Math.max(due, tested) } : null);
	// Said before its parts could say it: the day stays the one of the word.
	const own = mine.completed.by !== undefined && word === null ? { at: from } : mine.completed;
	const first = word !== null && word.at <= own.at ? word : own;
	// Its days stand on the word alone for as long as a task has been open since.
	const only = word !== null && open && (held ? was.word === true : old === null);
	return { completed: { ...first }, from, tested, proven, ...(only && { word: true }), ...(mine.again && { again: true }) };
}

/** The steps of a goal over `under`, `[{ id, steps }]` of its subgoals; `was` and `since` as above. */
export function overSteps({ under, was, since = 0, at }) {
	if (under.some((g) => g.steps === null)) return null;
	const step = (pick, before, fresh) => {
		const what = last(under.map((g) => ({ at: pick(g.steps).at, on: g.id })));
		// Its last open subgoal went, or it got one that had been ready for longer: the day it was, and else the day of this look.
		const mine = Math.min(Math.max(what.at, before?.at ?? (fresh ? 0 : since)), at);
		return { at: mine, ...(mine === what.at ? { on: what.on } : before?.at === mine && before.on !== undefined ? { on: before.on } : {}) };
	};
	const fresh = was === undefined;
	const open = under.filter((g) => g.steps.proven === null);
	const from = open.some((g) => g.steps.from === null) ? null : Math.max(...(open.length > 0 ? open : under).map((g) => g.steps.from ?? g.steps.proven.at));
	const tested = open.some((g) => g.steps.tested === null) ? null : Math.max(...(open.length > 0 ? open : under).map((g) => g.steps.tested ?? g.steps.proven.at));
	const again = Boolean(was) && under.some((g) => g.steps.again === true);
	return {
		completed: step((s) => s.completed, again ? null : was?.completed, fresh || again), from, tested,
		proven: open.length > 0 ? null : step((s) => s.proven, again ? null : was?.proven, fresh || again), ...(again && { again: true }),
	};
}

/**
 * How far the proof of a completed goal is at `at`: `{ days, of, due, tested }`, `days` whole days on the calendar (UTC) of the `of` it takes, `due` the moment it can be proven; null where it is proven already, or where nothing
 * tests it.
 */
export function proofOf(steps, at) {
	if (!steps || steps.proven !== null || steps.from === null) return null;
	const day = (ms) => Math.floor(ms / 86_400_000);
	return { days: Math.min(PROVEN_DAYS, Math.max(0, day(at) - day(steps.from))), of: PROVEN_DAYS, due: steps.from + PROVEN_AFTER_MS, tested: steps.tested };
}

const time = (v) => Number.isSafeInteger(v) && v >= 0;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const word = (v) => typeof v === "string" && v !== "" && v.length <= 300;
const stepOf = (v) => (!plain(v) || !time(v.at) ? null : { at: v.at, ...Object.fromEntries(["on", "ref", "by", "role"].filter((k) => word(v[k])).map((k) => [k, v[k]])) });
/** The steps as they are kept (`goals:now`), rebuilt: null for none. */
export function keptSteps(v) {
	const completed = plain(v) ? stepOf(v.completed) : null;
	if (completed === null) return null;
	const from = time(v.from) ? v.from : null;
	return { completed, from, tested: time(v.tested) ? v.tested : null, proven: stepOf(v.proven), ...(v.word === true && { word: true }) };
}
