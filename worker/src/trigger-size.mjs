/**
 * A trigger's own job size (issue #1610, `REQ-TRIGGER-JOB-SIZE`): `run.memory` and `run.cpus` in the triggers file, in the
 * forms a project's row takes them (`scoped-limits.json`), read here once for everything that asks: the loader, the pickup,
 * doctor, `triggers check` and the console.
 *
 * Both functions take the entries AS THE FILE HAS THEM. The loader judges the two fields and hands on neither, the way it
 * treats every field the worker reads live (`run.quotaReserve`), so no receiver, poller or job builder can copy a size into
 * a job, and nothing queued can choose its own.
 *
 * A LEAF beside `job-size.mjs`: it imports the size parsers and nothing else.
 */
import { formatCpus, formatMemory, parseCpus, parseMemory } from "./job-size.mjs";

/** The two `run` fields a size is written in. */
export const TRIGGER_SIZE_FIELDS = Object.freeze(["memory", "cpus"]);

/**
 * The size a `run` block sets, `{ memory?, cpus? }` in the one stored spelling (`"6144m"` is `"6g"`, `"2.0"` is `2`), or null
 * when it sets neither. Throws an Error naming the field and the rule for a value a project's row would be refused for too.
 */
export function triggerSizeOf(run) {
	const size = {};
	const read = (field, parse, store) => {
		const value = run?.[field];
		if (value === undefined) return;
		try {
			size[field] = store(parse(value));
		} catch (error) {
			throw new Error(`run.${field}: ${error.message}`);
		}
	};
	read("memory", parseMemory, formatMemory);
	read("cpus", parseCpus, (centi) => Number(formatCpus(centi)));
	return Object.keys(size).length === 0 ? null : size;
}
