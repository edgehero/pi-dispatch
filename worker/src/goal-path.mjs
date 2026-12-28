/**
 * The path to a goal and its slack (issue #1363, `INT-ROADMAP-CONTRACT` "The path to a goal"), worked out from what the roadmap
 * store holds and nothing else: no network, no store, no clock of its own.
 *
 * WHAT A GOAL NEEDS. No item names a goal, so a goal needs what its projects are working on: every open item on Now and Next of
 * the projects that share it, and every open item one of those waits for by the forge's "blocked by", followed all the way up,
 * wherever it stands. Later and Not planned are not of it unless something on Now or Next waits for them. The order is the one
 * the links give; where they say nothing, the projects' and their lanes' own.
 *
 * SLACK is the days between the last forecast on the path and the goal's date, by a FORECAST the roadmap holds and never by the
 * days a timeline draws an item without one (`ROADMAP_ESTIMATE_DAYS`). One item without a usable forecast, or one whose links or
 * blockers the last read could not judge, and the slack is not known: `missing` names each, so a page says what it waits for
 * rather than a number that leaves it out. A forecast that has ended while its item is still open is no forecast any more.
 *
 * DAYS ARE CALENDAR DAYS, counted by their numbers since 1970 (`dayNumberOf`), so no clock change makes one longer. A goal is due
 * BY its day, that day included: work whose last day is the goal's own is in time with no slack left, work to the 8th and a goal
 * on the 15th leave 7 days, and work that runs one day past it is one day late.
 *
 * A READ THAT LEFT ITEMS OUT MAKES THE SLACK UNKNOWN (issue #1688), also with items on the path: one it left out stands on no lane and
 * is named by nobody, so the days would come from a part of the work and change with each read.
 *
 * AN EMPTY PATH IS NOT AN END. Nothing is left only where every repository of the goal's projects was read whole and holds nothing
 * open. Something open outside Now and Next is `idle`: nobody said the goal needs it, nor that it does not. A repository not read
 * whole may hold anything.
 */
import { dayNumberOf } from "./project-goal.mjs";
import { blockersIn } from "./roadmap-drive.mjs";
import { ROADMAP_FORECAST_DAYS_MAX } from "./roadmap-plan.mjs";

/**
 * Why an item on the path keeps the slack unknown: no forecast; one that ended with the item still open; the item itself not in
 * a repository read whole; its links not read whole; and a blocker no read of the goal's projects can judge (`on` names them).
 */
export const GOAL_PATH_MISSING = Object.freeze(["no-forecast", "forecast-passed", "item-unread", "links-unread", "blocker-unread"]);
/**
 * Why a project of the goal keeps it unknown: its roadmap did not read, it keeps none, or its open items were not read whole. Where
 * something is on the path that is `leftOut`, where nothing is it is what `readWhole` is not.
 */
export const GOAL_PROJECT_MISSING = Object.freeze(["unread", "none", "items-unread"]);
export const GOAL_PATH_STATES = Object.freeze(["reached", "idle", "slack", "late", "past", "unknown", "dates"]);

const listOf = (v) => (Array.isArray(v) ? v : []);
const memberOf = (ref) => /^([a-z]+:.+)[#!][1-9][0-9]{0,9}$/.exec(ref)?.[1] ?? null;

/** The day after a forecast's last, by its number, or null for one that is none (the plan's own bounds). */
export function forecastEnd(forecast) {
	const start = dayNumberOf(forecast?.start);
	return start === null || !Number.isSafeInteger(forecast.days) || forecast.days < 1 || forecast.days > ROADMAP_FORECAST_DAYS_MAX ? null : start + forecast.days;
}

/** Whether a project's facts hold every open item: read at all, and each of its repositories whole. */
export const readWhole = (facts) => {
	const repos = listOf(facts?.repos);
	return repos.length > 0 && facts.cut !== true && repos.every((r) => r?.state === "read" && r.cut !== true);
};

/**
 * Whether open items of a project may be missing from its facts: no read at all, a repository that did not read, was passed over or has no reader here, or one
 * whose items were cut. Links alone that went unread leave no item out (the item says so itself), and a folder has none a forge could answer.
 */
const shortRow = (r) => (r?.state === "read" ? r.cut === true && r.itemsWhole !== true : r?.state !== "not-a-repository");
export const leftOut = (facts) => {
	const repos = listOf(facts?.repos);
	return repos.length === 0 || repos.some(shortRow) || (facts.cut === true && repos.every((r) => r?.state === "read" && r.cut !== true));
};

/** Whether open items of the repository `ref` is in may be missing from a project's facts. An Azure work item is its project's, whichever repository read it. */
export const leftOutOf = (facts, ref) => {
	const of = memberOf(ref)?.toLowerCase();
	return of !== undefined && listOf(facts?.repos).some((r) => shortRow(r) && typeof r?.member === "string" && (r.member.toLowerCase() === of || (of.startsWith("azure:") && r.member.toLowerCase().startsWith(`${of}/`))));
};

/** The projects whose roadmap says something, and the ones it is not known of, with why. */
export function heldOf(projects) {
	const [held, without] = [[], []];
	for (const p of listOf(projects)) {
		if (p.unread === true) without.push({ id: p.id, why: "unread" });
		else if (p.roadmap === null || typeof p.roadmap !== "object") without.push({ id: p.id, why: "none" });
		else held.push(p);
	}
	return { held, without };
}

/**
 * What the roadmaps of `projects` hold, looked up once for every path over them: an item one of them sees open, or its repository whole, is known for them
 * all. `open` each open item's fact by its reference, `closed(ref)` whether it is known to be closed, `blockers(ref)` what blocks it (`blockersOf`), `projectOf(ref)`
 * the project that holds it, and `end(ref)` the day after its last forecast's last: held by two projects the later one, so the slack never comes from
 * the kinder.
 */
export function pathIndex(projects) {
	const { held } = heldOf(projects);
	const facts = { items: [], done: [], repos: [] };
	const [open, holder, ends] = [new Map(), new Map(), new Map()];
	for (const p of held) {
		for (const key of Object.keys(facts)) facts[key].push(...listOf(p.facts?.[key]));
		for (const item of listOf(p.facts?.items)) if (typeof item?.ref === "string" && !open.has(item.ref)) { open.set(item.ref, item); holder.set(item.ref, p.id); }
		for (const [ref, forecast] of Object.entries(p.roadmap.forecast ?? {})) {
			const end = forecastEnd(forecast);
			if (end !== null) ends.set(ref, Math.max(end, ends.get(ref) ?? end));
		}
	}
	const done = new Set(facts.done.map((d) => d?.ref));
	const whole = new Set(facts.repos.filter((r) => r?.state === "read" && r.cut !== true).map((r) => r.member));
	const known = new Map();
	const blockers = blockersIn(facts);
	return {
		open,
		closed: (ref) => !open.has(ref) && (done.has(ref) || whole.has(memberOf(ref))),
		// Asked once for an item, whichever goals it is on the path of.
		blockers: (ref) => known.get(ref) ?? known.set(ref, blockers(ref)).get(ref),
		projectOf: (ref) => holder.get(ref) ?? null,
		end: (ref) => ends.get(ref) ?? null,
	};
}

/**
 * The path that begins at `seeds` (`[{ ref, project }]`): every one that is open, and every open item one of those waits for, all the way up. `{ path, missing }`
 * as `goalPath` answers them.
 */
export function pathFrom(index, seeds, today) {
	const needed = new Map();
	const missing = [];
	const add = (ref, project) => {
		if (typeof ref !== "string" || needed.has(ref) || index.closed(ref)) return;
		const row = { ref, project, after: [] };
		needed.set(ref, row);
		const fact = index.open.get(ref);
		if (fact === undefined) {
			missing.push({ ref, why: "item-unread" });
			return;
		}
		const b = index.blockers(ref);
		if (fact.linksUnread === true || b.many) missing.push({ ref, why: "links-unread" });
		if (b.unknown.length > 0) missing.push({ ref, why: "blocker-unread", on: b.unknown });
		row.after = b.open;
		for (const on of b.open) add(on, index.projectOf(on) ?? project);
	};
	for (const { ref, project } of seeds) add(ref, project);

	// The order its links give: the first item left whose blockers are all behind it. A ring of links has none, so its first goes.
	const path = [];
	const placed = new Set();
	const left = [...needed.values()];
	while (left.length > 0) {
		const at = Math.max(0, left.findIndex((row) => row.after.every((on) => placed.has(on))));
		const [row] = left.splice(at, 1);
		placed.add(row.ref);
		const end = index.end(row.ref);
		if (end === null) missing.push({ ref: row.ref, why: "no-forecast" });
		else if (end <= today) missing.push({ ref: row.ref, why: "forecast-passed" });
		path.push({ ref: row.ref, project: row.project, end, after: row.after });
	}
	const order = new Map(path.map((row, i) => [row.ref, i]));
	missing.sort((a, b) => order.get(a.ref) - order.get(b.ref));
	return { path, missing };
}

/**
 * The path to one goal. `dates` every day its projects say (`sharedGoals`), `today` the day's number, and `projects` its projects
 * in order, `{ id, roadmap, facts, unread? }`: the roadmap in force and the last read's facts as the store holds them, or null.
 *
 * Answers `{ state, days, date, path, missing, projects, open }`:
 *   - `state`: `reached` (nothing open is left in any of its projects), `idle` (nothing on Now or Next, with `open` items open
 *     elsewhere in them), `slack` (`days` 0 or more), `late` (the last forecast's last day is `days` after the date),
 *     `past` (the date went by `days` ago with something still open), `unknown`, or `dates` (its projects say more than one);
 *   - `path`: `[{ ref, project, end, after }]` in order, `end` the day after its forecast's last by its number, or null, and `after`
 *     the items of the path it waits for;
 *   - `missing`: `[{ ref, why, on? }]` (`GOAL_PATH_MISSING`), and `projects`: `[{ id, why }]` (`GOAL_PROJECT_MISSING`).
 * A date gone by with an item still open is late whatever is missing: that much is known.
 */
export function goalPath({ dates, today, projects }) {
	const { held, without } = heldOf(projects);
	const index = pathIndex(projects);
	const { path, missing } = pathFrom(index, ["now", "next"].flatMap((lane) => held.flatMap((p) => listOf(p.roadmap.lanes?.[lane]).map((ref) => ({ ref, project: p.id })))), today);

	const days = [...new Set(listOf(dates).map(dayNumberOf))].filter((d) => d !== null);
	for (const p of held) if (path.length === 0 ? !readWhole(p.facts) : leftOut(p.facts)) without.push({ id: p.id, why: "items-unread" });
	const says = (state, count = null) => ({ state, days: count, date: days.length === 1 ? days[0] : null, path, missing, projects: without, open: index.open.size });
	if (days.length !== 1) return says(days.length === 0 ? "unknown" : "dates");
	const [date] = days;
	if (today > date && path.length > 0) return says("past", today - date);
	if (missing.length > 0 || without.length > 0) return says("unknown");
	if (path.length === 0) return says(index.open.size === 0 ? "reached" : "idle");
	// `end` is the day after the last day of work, so a last day that is the goal's own leaves none and is not late.
	const slack = date + 1 - Math.max(...path.map((row) => row.end));
	return slack < 0 ? says("late", -slack) : says("slack", slack);
}
