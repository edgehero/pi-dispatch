/**
 * What a move does to the forecasts of a roadmap (issue #1674, `INT-ROADMAP-STATE`), so what a goal's slack says after a person moved something is what the preview said it
 * would be. The flow's next update makes its own forecasts again.
 *
 *   into Now     it starts today, or once what blocks it ends. One that has begun already keeps the day it began.
 *   into Next    it starts after the last forecast in Now, and after what blocks it.
 *   elsewhere    its forecast stays as it is: a task in Later has no turn yet, which the slack says by itself.
 *
 * An item takes as many days as its forecast said, and one without a forecast gets none. What waits for a moved item starts no sooner than that one ends, all the way down; it is
 * never moved forward, for nobody said that it could begin sooner.
 *
 * THE UNDO puts back the forecasts that were there. The roadmap keeps them itself (`shifts`, the newest `SHIFTS_KEPT` moves between lanes), so no request carries a forecast. An
 * entry says which lanes its items went between, and is undone by the move the other way alone: an Undo of a move that changed no forecast never takes an older one's. An update of
 * the flow writes a roadmap without them. An Undo is a move too: it leaves the same entry the other way round, so its own Undo makes the move again as it was.
 *
 * Pure: no store, no clock.
 */
import { forecastEnd, pathIndex } from "./goal-path.mjs";
import { dayNumberOf } from "./project-goal.mjs";
import { positionsOf } from "./roadmap-plan.mjs";

export const SHIFTS_KEPT = 10;
const DAY_MS = 86_400_000;

const listOf = (v) => (Array.isArray(v) ? v : []);
const dayString = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const same = (a, b) => a?.start === b?.start && a?.days === b?.days;
/** The items of a move with their lanes, as one word; `back` for the move that undoes it. */
const moveKey = (moves, back = false) => moves.map((m) => [m.ref, m[back ? "to" : "from"] ?? "", m[back ? "from" : "to"] ?? ""].join(" ")).sort().join("\n");

const bare = (moves) => moves.map(({ ref, from, to }) => ({ ref, from, to }));

/** `roadmap` with `forecast` and `shifts` in place of its own; no `shifts` at all where there is none. */
function withForecast(roadmap, forecast, shifts) {
	const { shifts: _, ...rest } = roadmap;
	return { ...rest, forecast, ...(shifts.length > 0 && { shifts }) };
}

/**
 * `planned` (the roadmap a move makes) with the forecasts it leads to. `reads` `[{ id, roadmap, facts }]` of every project, `project` whose roadmap this is, `moves`
 * `[{ ref, from, to }]`, `back` whether this is an Undo, `today` the day's number.
 */
export function shiftForecasts({ planned, project, reads, moves, back = false, today }) {
	const forecast = { ...(planned.forecast ?? {}) };
	const kept = listOf(planned.shifts);
	const refs = moves.map((m) => m.ref);
	/** Whether a move that changes no forecast goes unkept. */
	const unkept = kept.length === 0 || moves.every((m) => m.from === m.to);
	if (back) {
		const at = kept.findIndex((s) => moveKey(listOf(s.moves)) === moveKey(moves, true));
		if (at === -1 && unkept) return planned;
		const again = {};
		// One the flow, or a later move, forecast again since keeps that.
		for (const [ref, { was, now }] of Object.entries(kept[at]?.forecast ?? {})) if (same(forecast[ref], now)) { forecast[ref] = was; again[ref] = { was: now, now: was }; }
		return withForecast(planned, forecast, [{ moves: bare(moves), forecast: again }, ...kept.filter((_, n) => n !== at)].slice(0, SHIFTS_KEPT));
	}
	const into = moves.filter((m) => m.from !== m.to && (m.to === "now" || m.to === "next"));
	const lanes = positionsOf(planned);
	const others = listOf(reads).filter((r) => r.id !== project);
	const own = listOf(reads).find((r) => r.id === project);
	const index = pathIndex([{ id: project, roadmap: { ...planned, forecast }, facts: own?.facts ?? null }, ...others]);
	const endOf = (ref) => (forecast[ref] === undefined ? index.end(ref) : forecastEnd(forecast[ref]));
	/** The day after what blocks `ref` ends, as far as that has a forecast. */
	const freeAt = (ref) => Math.max(today, ...index.blockers(ref).open.map(endOf).filter((end) => end !== null));
	const put = (ref, start) => { forecast[ref] = { ...forecast[ref], start: dayString(start) }; };

	const moving = new Set(into.map((m) => m.ref));
	const placed = new Set();
	/** An item after the ones that move with it and block it; a ring of links is taken as it comes. */
	const place = ({ ref, to }) => {
		if (placed.has(ref)) return;
		placed.add(ref);
		for (const on of index.blockers(ref).open) if (moving.has(on)) place(into.find((m) => m.ref === on));
		const end = endOf(ref);
		if (end === null || forecast[ref] === undefined) return;
		if (to === "now") {
			const start = freeAt(ref);
			const begun = dayNumberOf(forecast[ref].start) <= today && end > today && start === today;
			if (!begun) put(ref, start);
			return;
		}
		const ends = [...lanes].filter(([, at]) => at.lane === "now").map(([other]) => endOf(other)).filter((n) => n !== null);
		put(ref, Math.max(freeAt(ref), ...ends));
	};
	for (const lane of ["now", "next"]) for (const m of into.filter((x) => x.to === lane)) place(m);

	// What waits for one that ends later now, and what waits for that. What was before its blocker's end already stays there: this move did not do that. As it stood before the
	// move, each start is after the end it waited for, so no ring of links keeps this going.
	const was = planned.forecast ?? {};
	let line = refs.filter((ref) => !same(was[ref], forecast[ref]));
	while (line.length > 0) {
		const next = [];
		for (const ref of Object.keys(forecast)) {
			if (moving.has(ref) || endOf(ref) === null || !index.open.has(ref)) continue;
			const ends = index.blockers(ref).open.filter((x) => line.includes(x) && forecastEnd(was[x]) <= dayNumberOf(was[ref].start)).map(endOf);
			if (!ends.some((end) => end > dayNumberOf(forecast[ref].start))) continue;
			put(ref, Math.max(...ends));
			next.push(ref);
		}
		line = next;
	}
	const changed = Object.keys(forecast).filter((ref) => !same(was[ref], forecast[ref]));
	// A move that changed none is kept beside the ones that did, so the newest of two alike is the one an Undo finds.
	if (changed.length === 0 && unkept) return planned;
	return withForecast(planned, forecast, [{ moves: bare(moves), forecast: Object.fromEntries(changed.map((ref) => [ref, { was: was[ref], now: forecast[ref] }])) }, ...kept].slice(0, SHIFTS_KEPT));
}

/** The reads with `roadmap` in place of the one `project` has. */
export const readsWith = (reads, { project, roadmap }) => reads.map((r) => (r.id === project ? { ...r, roadmap } : r));
