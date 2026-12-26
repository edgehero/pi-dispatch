/**
 * `run.onlyWhenOff` (issue #1626, `REQ-ONLY-WHEN-OFF`): a schedule that runs only while one of the file's own health targets is
 * off, `{ "source": "web-health", "target": "main-green" }`. A morning that would only write "all green" then calls no model.
 *
 * ONLY A MET TARGET STOPS A RUN. "Not known" is not met: a forge that did not answer, a worker that was off, a target nothing
 * measured yet, a store that cannot be read. Each of those runs, so an unread target never hides a problem.
 *
 * JUDGED AT PICKUP, from the live file and the target's state then, before anything is spent, and never when the run was
 * queued: BullMQ queues a schedule's run as the one before it starts, a day too early to know. Nothing of it is on the job.
 * Only what the schedule itself fires is judged. A person who presses "Run now" gets their run, met or not.
 */
import { readHealthState } from "./health-state.mjs";
import { isHealthSource } from "./watch-contract.mjs";

const FIELDS = Object.freeze(["source", "target"]);

/**
 * `run.onlyWhenOff` as written, or undefined. Refused on anything but a schedule, whose hour is a reason of its own; every other
 * start is something that happened, which a target says nothing about. The source and the target have to be in the same file: a
 * condition on a target that is not there would read as saving money while the run goes on every day.
 */
export function validateOnlyWhenOff(run, onType, watchSources, fail) {
	const cond = run.onlyWhenOff;
	if (cond === undefined) return undefined;
	if (onType !== "cron") fail("run.onlyWhenOff is only available on a cron trigger: it leaves out a run a schedule would start while a health target is met");
	if (cond === null || typeof cond !== "object" || Array.isArray(cond) || Object.keys(cond).some((k) => !FIELDS.includes(k)) || FIELDS.some((k) => typeof cond[k] !== "string")) fail('run.onlyWhenOff must be { "source": "<health source>", "target": "<its target>" }');
	const source = watchSources !== undefined && Object.hasOwn(watchSources, cond.source) ? watchSources[cond.source] : undefined;
	if (!isHealthSource(source)) fail(`run.onlyWhenOff names the source ${JSON.stringify(cond.source)}, which is not a health source of this file's watchSources`);
	if (!source.health.targets.some((t) => t.id === cond.target)) fail(`run.onlyWhenOff names the target ${JSON.stringify(cond.target)}, which the source ${cond.source} does not have`);
	return { source: cond.source, target: cond.target };
}

/**
 * What a condition says of a run now: `{ met: true }`, or `{ met: false, state, reason }` with `off` or `unknown`. `states` is the
 * source's kept states by target (`makeHealthStore().read`), or null where they could not be read.
 */
export function judgeOnlyWhenOff(cond, { watchSources, states, now }) {
	const source = watchSources?.[cond.source];
	const target = isHealthSource(source) ? source.health.targets.find((t) => t.id === cond.target) ?? null : null;
	if (target === null) return { met: false, state: "unknown", reason: "not-measured" };
	if (states === null) return { met: false, state: "unknown", reason: "store-unreadable" };
	const read = readHealthState(states.get(target.id) ?? null, target, { now, intervalMinutes: source.health.intervalMinutes });
	return read.state === "met" ? { met: true } : { met: false, state: read.state, reason: read.reason };
}
