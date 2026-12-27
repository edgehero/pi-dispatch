/**
 * What a job says of the learning automation that started it (issue #1268), a leaf so that the queue, the run record and the starter
 * hold it to one shape: `startedBy: "dispatcher"` with `dispatcherStart`, the learning automation, its workflow, the step that asked
 * and the start's own record. Names from the triggers file and ids, never an event's words or a model's.
 */
export const DISPATCHER_STARTED_BY = "dispatcher";

/** `dispatcherStart` in its closed shape, or null for anything else. */
export function dispatcherStartOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== "dispatcher,id,step,workflow") return null;
	const { dispatcher, workflow, step, id } = value;
	if (!/^[a-z][a-z0-9-]{0,47}$/.test(dispatcher ?? "") || ![workflow, id].every((x) => typeof x === "string" && /^[a-f0-9]{32}$/.test(x)) || !Number.isSafeInteger(step) || step < 1) return null;
	return { dispatcher, workflow, step, id };
}

/** The start a run's job data names, or null: a forge job's `dispatcherStart`, or the reference an investigation's watch job carries (its step is on the start's record). */
export function startOfRun(data) {
	if (data?.startedBy === DISPATCHER_STARTED_BY) return dispatcherStartOf(data.dispatcherStart);
	const { dispatcher, workflow, id } = data?.watch?.start ?? {};
	return dispatcherStartOf({ dispatcher, workflow, step: 1, id }) === null ? null : { dispatcher, workflow, id };
}

/**
 * How a started run ended, for its workflow's hold: `{ ran, ok, costMicros }`. `ran` false only where no container was started for it;
 * `costMicros` null where nobody metered it, and its whole cap then counts as spent.
 */
export function startEndOf(record) {
	const ran = Number.isInteger(record?.exitCode) || (record?.outcome !== "policy" && record?.reason !== "container-never-started");
	const cost = record?.tokens?.metered === true && Number.isFinite(record.tokens.cost) && record.tokens.cost >= 0 ? Math.ceil(record.tokens.cost * 1e6) : null;
	return { ran, ok: record?.outcome === "completed", costMicros: cost, reason: typeof record?.reason === "string" ? record.reason : null };
}
