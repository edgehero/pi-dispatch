import * as nodeFs from "node:fs";
import { MODEL_POOL_UNKNOWN } from "./model-pools.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/**
 * The last triggers file that was valid, one copy for the two that fall back to it (issue #1683): the pools a job draws from, and the
 * check that its automation still names the pool. `look()` keeps the file as it stands if it is valid. The worker looks as it starts and
 * at every change of the file, not only when a job names a pool: otherwise a file that breaks would bring back the pools of the last such
 * job, with a model somebody took out since.
 */
export function makeLastValidTriggers({ triggersPath, fs = nodeFs }) {
	let last = null;
	const keep = (text) => {
		const document = parseTriggersDocument(text, triggersPath);
		last = { text, document };
		return document;
	};
	return {
		/** The document of `text`, kept as the last valid one; throws what the loader throws, and then the last one stays. */
		keep,
		last: () => last,
		look() {
			if (!triggersPath) return;
			try { keep(fs.readFileSync(triggersPath, "utf8")); } catch { /* the last valid one stays */ }
		},
	};
}

/**
 * Which agent runs a provider's models (issue #1778), as the file says it now, from the same last valid copy the pools have. With none read yet it throws: a job is looked at again
 * rather than run with pi on a choice nobody could read.
 */
export function makeReadModelAgents({ triggersPath, fs = nodeFs, lastValid = makeLastValidTriggers({ triggersPath, fs }) }) {
	return () => {
		if (!triggersPath) return {};
		try { return lastValid.keep(fs.readFileSync(triggersPath, "utf8")).modelAgents; }
		catch (error) {
			const last = lastValid.last();
			if (last !== null) return last.document.modelAgents;
			if (error?.code === "ENOENT") return {};
			throw new Error("modelAgents could not be read and no validated snapshot exists", { cause: error });
		}
	};
}

/**
 * The live `modelPools`, last good: a broken save keeps the last map that was valid, as `makeReadModelRoles` keeps the roles
 * (issue #1683). With none read yet a job that names a pool is refused as one whose pool is unknown, since that is what it is here.
 */
export function makeReadModelPools({ triggersPath, fs = nodeFs, log = () => {}, lastValid = makeLastValidTriggers({ triggersPath, fs }) }) {
	let failed = false;
	return () => {
		if (!triggersPath) return {};
		try {
			const { modelPools } = lastValid.keep(fs.readFileSync(triggersPath, "utf8"));
			failed = false;
			return modelPools;
		} catch (error) {
			const last = lastValid.last();
			if (error?.code === "ENOENT" && last === null) return {};
			if (!failed) log("model_pools_last_good", { kept: last !== null });
			failed = true;
			if (last !== null) return last.document.modelPools;
			if (error?.piDispatchConfig === true) throw Object.assign(new Error("the triggers file is invalid and no validated modelPools exist"), { piDispatchConfig: true, modelSelectionReason: MODEL_POOL_UNKNOWN });
			throw new Error("modelPools could not be read and no validated snapshot exists");
		}
	};
}
