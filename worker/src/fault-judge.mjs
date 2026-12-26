import { aboutFault } from "./fault-reasons.mjs";

/**
 * When several stopped runs are one fault (issue #1580, DES-ONE-FAULT-ONE-REQUEST), as steps over one plain value. No store, no clock and
 * no queue: `fault-store.mjs` keeps the value and lets one writer at a time take a step, so that two workers never open one fault twice.
 *
 * The value is `{ v, ends, faults }`. An END is one job's last attempt: `{ at, startedAt, run, job, queue, task, fault, reason, good, facts, began,
 * cost, said, flow }`, `fault` what `faultOf` says of it, `good` true where the run got past everything it needed, `facts` what it used
 * (`{ machine, payer, automation, ... }`), `began` whether its container ran, `cost` in millionths of a dollar and `said` the words it ended with.
 * A FAULT is what stopped runs of one group have in common (`shared`): a job is held where it uses all of it, so a job that needs less goes on
 * and shows which part is broken.
 */

export const FAULT_LIMITS = Object.freeze({ ends: 200, faults: 20, runs: 100, tries: 60 });
/** Stops further apart than this are not in a row, and a fault that closed longer ago is another one when it comes back. */
export const FAULT_WINDOW_MS = 24 * 3600_000;
/** `PI_FAULT_RUNS`, `PI_FAULT_FIRST_TRY_MINUTES` and `PI_FAULT_TRY_EVERY_MINUTES`, where nobody set them. */
export const FAULT_RUNS_DEFAULT = 3, FAULT_FIRST_TRY_MINUTES_DEFAULT = 30, FAULT_TRY_EVERY_MINUTES_DEFAULT = 60;
/** From a day on it is tried this seldom: whoever has to mend it has been asked for a day. */
export const FAULT_SLOW_TRY_MS = 6 * 3600_000;

export const emptyFaults = () => ({ v: 1, ends: [], faults: [] });

const dims = (facts) => Object.entries(facts ?? {}).filter(([, value]) => typeof value === "string" && value !== "");
const only = (facts, keep) => Object.fromEntries(dims(facts).filter(([dim, value]) => keep(dim, value)));
const both = (a, b) => only(a, (dim, value) => b?.[dim] === value);
const without = (a, b) => only(a, (dim, value) => b?.[dim] !== value);
const none = (facts) => dims(facts).length === 0;
const last = (list, most) => list.slice(-most);

/** Whether a job of these facts needs all that the fault's runs shared. A fact nobody knows yet is no match: such a job goes on. */
export const needsAll = (fault, facts) => !none(fault.shared) && none(without(fault.shared, aboutFault(fault, facts)));
/** The machine a fault is of, or null where it is no one machine's. */
export const faultHost = ({ shared }) => shared.machine ?? ["venue", "image", "secrets", "bundle", "automationHere", "providerHere", "forgeHere"].map((dim) => shared[dim]).find((value) => value !== undefined)?.split("|")[0] ?? null;

export const openFaults = (state) => state.faults.filter((fault) => fault.closedAt === null);
/** The open fault that holds a job of these facts: the one open longest. */
export const faultOfJob = (state, facts) => openFaults(state).filter((fault) => needsAll(fault, facts)).sort((a, b) => a.openedAt - b.openedAt)[0] ?? null;

/** What the stops in a row up to the newest have in common, walked back in time. A good run between two of them clears whatever it used, and one before the first says nothing. */
function streak(ends, newest) {
	const possible = (end) => aboutFault(newest.fault, end.facts);
	let shared = possible(newest);
	const runs = [newest];
	let left = shared;
	for (const end of ends.slice(0, ends.indexOf(newest)).reverse()) {
		if (newest.at - end.at > FAULT_WINDOW_MS) break;
		if (end.good) left = without(left, possible(end));
		if (none(left)) break;
		if (end.fault?.group !== newest.fault.group || end.of !== undefined || runs.some((run) => run.run === end.run)) continue;
		// One that shares nothing with these is of another fault, and no word about this one.
		const less = both(left, possible(end));
		if (none(less)) continue;
		shared = left = less;
		runs.push(end);
	}
	return { shared, runs: runs.reverse() };
}

/**
 * A stopped run as its fault keeps it: `backAt` once it is in line again; `says` and `comment`, what its item reads now (`held` or `over`) and
 * where, which outlive a try that failed; `first`, when it first stopped for this fault, and `times`, how often, since a try takes its
 * job's place here (a run's id is its job's); and `quiet` where its end was seen as this fault's at once, so that nothing an end does was done.
 */
const runOf = ({ run, job, queue, task, at, reason, began, cost, goes, born, attempts, work }, before = [], { quiet = false, joins = false } = {}) => {
	const was = before.find((one) => one.run === run) ?? {};
	const { says, comment } = was;
	return { run, job, queue, task, at, reason, began, cost, goes, born, attempts, work: work ?? null, first: (joins && was.first) || at, times: joins ? (was.times ?? 0) + 1 : 1, ...(quiet && goes && { quiet }), ...(says && { says }), ...(comment && { comment }), backAt: null };
};
/** What a fault's runs were and cost, its tries among them, which outlive the ends that say so. */
const spentOf = (ends, was) => ({ runs: (was?.runs ?? 0) + ends.length, micros: ends.reduce((sum, { cost }) => sum + (Number.isSafeInteger(cost) && cost > 0 ? cost : 0), was?.micros ?? 0) });
/** Whether `end` is a later run of the same work as the stopped `run`: its task, and all that `work` says was asked (fault-hold.mjs). */
export const laterRun = (run, end) => end.task === run.task && end.run !== run.run && end.at > run.at && end.work === run.work;
const saidOf = (end, before = null) => (typeof end.said === "string" && end.said !== "" ? { text: end.said, at: end.at } : before);
/** When it is tried next, `from` the last try or the opening. */
const nextTry = (fault, from, { everyMs }) => from + (from - fault.openedAt >= FAULT_WINDOW_MS ? Math.max(everyMs, FAULT_SLOW_TRY_MS) : everyMs);
const closed = (fault, at, by) => ({ ...fault, closedAt: at, closedBy: by, trying: null });

/**
 * One run's end. Answers the next value and what it did: `opened` and `closed` name the fault, `joined` the open one that this run was
 * stopped by too. `newId` names a new fault. With `runs` 0 nothing is judged and nothing is kept.
 */
export function noteEnd(state, end, { runs: least, firstMs, everyMs, newId }) {
	const did = { opened: null, closed: null, joined: null };
	if (!(least > 0) || state.ends.some((seen) => seen.run === end.run && seen.at === end.at)) return { state, did };
	let faults = state.faults;
	const swap = (fault) => (faults = faults.map((one) => (one.id === fault.id ? fault : one)));
	// A try that ended says so, whatever it ended as.
	const tried = openFaults(state).find((fault) => fault.trying?.run === end.run) ?? null;
	if (tried !== null) {
		const said = end.fault?.group === tried.group ? "fault" : end.good ? "good" : "unclear";
		swap({ ...tried, trying: null, tries: last([...tried.tries, { run: end.run, at: tried.trying.at, endedAt: end.at, said }], FAULT_LIMITS.tries), nextTryAt: nextTry(tried, end.at, { everyMs }), idleSince: null });
	}
	const ends = last([...state.ends, end], FAULT_LIMITS.ends);
	if (end.good) {
		for (const fault of openFaults({ faults })) {
			// Only what began after the fault opened says that it is over: one under way at the time may have been past what broke.
			if (end.startedAt < fault.openedAt) continue;
			const used = both(fault.shared, aboutFault(fault, end.facts));
			if (needsAll(fault, end.facts)) {
				swap(closed(fault, end.at, { why: "run", run: end.run }));
				did.closed = fault.id;
			} else swap({ ...fault, shared: without(fault.shared, used), cleared: { ...fault.cleared, ...used } });
		}
	} else if (end.fault !== null) {
		for (const fault of openFaults({ faults }).filter((one) => one.group === end.fault.group)) {
			const shared = both(fault.shared, aboutFault(fault, end.facts));
			if (none(shared)) continue;
			swap({ ...fault, shared, spent: spentOf([end], fault.spent), said: saidOf(end, fault.said), runs: last([...fault.runs.filter((run) => run.run !== end.run), runOf(end, fault.runs, { quiet: true, joins: true })], FAULT_LIMITS.runs), idleSince: null });
			end.of = did.joined = fault.id;
			break;
		}
		if (did.joined === null) {
			const { shared, runs } = streak(ends, end);
			if (runs.length >= least && new Set(runs.map((run) => run.task)).size >= 2) {
				const before = faults.filter((one) => one.closedAt !== null && one.group === end.fault.group && end.at - one.closedAt <= FAULT_WINDOW_MS && !none(both(one.shared, shared))).at(-1) ?? null;
				const fault = {
					id: before?.id ?? newId(), group: end.fault.group, cause: end.fault.cause, shared, cleared: {}, since: runs[0].at, openedAt: end.at, again: before === null ? 0 : before.again + 1,
					goodAt: ends.filter((one) => one.good && one.at < runs[0].at && !none(both(one.facts, shared))).at(-1)?.at ?? null,
					firsts: last(runs.map((run) => run.at), FAULT_LIMITS.runs), spent: spentOf(runs), said: runs.reduce((said, run) => saidOf(run, said), null), runs: runs.map((run) => runOf(run, before?.runs, { quiet: run === end })), tries: [], trying: null, idleSince: null, checking: null, checkedAt: 0, doctor: null, nextTryAt: end.at + firstMs, closedAt: null, closedBy: null,
				};
				faults = last([...faults.filter((one) => one.id !== fault.id), fault], FAULT_LIMITS.faults);
				for (const run of runs) run.of = fault.id;
				did.opened = fault.id;
			}
		}
	}
	// A try that ended any other way than by this fault was paid for too.
	const paid = tried === null || end.of === tried.id ? undefined : faults.find((fault) => fault.id === tried.id);
	if (paid !== undefined) swap({ ...paid, spent: spentOf([end], paid.spent) });
	return { state: { ...state, ends, faults }, did };
}

/**
 * The one try: `run` may start although its fault is open. One at a time, and `now` for a person's press whatever the hour. Where it may not,
 * the answer is null. A try whose worker died is over at `until`, and the same run asking again is the same try.
 */
export function takeTry(state, id, { run, at, untilMs, now = false }) {
	const fault = openFaults(state).find((one) => one.id === id) ?? null;
	if (fault === null || typeof run !== "string") return null;
	if (fault.trying !== null && fault.trying.run !== run && at < fault.trying.until) return null;
	if (fault.trying?.run !== run && !now && at < fault.nextTryAt) return null;
	const trying = { run, at: fault.trying?.run === run ? fault.trying.at : at, until: at + untilMs };
	return { ...state, faults: state.faults.map((one) => (one.id === id ? { ...one, trying } : one)) };
}

/** A try that did not start, or a round the doctor answered: the next one is at its usual time. `said` is `waited` or `doctor`. */
export function endTry(state, id, { run = null, at, said, everyMs }) {
	const fault = openFaults(state).find((one) => one.id === id) ?? null;
	if (fault === null || (fault.trying?.run ?? null) !== run) return null;
	return { ...state, faults: state.faults.map((one) => (one.id === id ? { ...one, trying: null, tries: last([...one.tries, { run, at: one.trying?.at ?? at, endedAt: at, said }], FAULT_LIMITS.tries), nextTryAt: nextTry(one, at, { everyMs }) } : one)) };
}

/** Its jobs go on without a run that got through: a person says so, its machine is `gone`, the setting is `off`, or nothing has waited for it for a day (`idle`). */
export function letGo(state, id, { at, by = null, why = "person" }) {
	if (!openFaults(state).some((one) => one.id === id)) return null;
	return { ...state, faults: state.faults.map((one) => (one.id === id ? closed(one, at, { why, by }) : one)) };
}
