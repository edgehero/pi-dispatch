import * as nodeFs from "node:fs";
import { MODEL_POOL_UNKNOWN } from "./model-pools.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/**
 * The live `modelPools`, last good: a broken save keeps the last map that was valid, as `makeReadModelRoles` keeps the roles
 * (issue #1683). With none read yet a job that names a pool is refused as one whose pool is unknown, since that is what it is here.
 */
export function makeReadModelPools({ triggersPath, fs = nodeFs, log = () => {} }) {
	let last = null;
	let failed = false;
	return () => {
		if (!triggersPath) return {};
		try {
			last = parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath).modelPools;
			failed = false;
			return last;
		} catch (error) {
			if (error?.code === "ENOENT" && last === null) return {};
			if (!failed) log("model_pools_last_good", { kept: last !== null });
			failed = true;
			if (last !== null) return last;
			if (error?.piDispatchConfig === true) throw Object.assign(new Error("the triggers file is invalid and no validated modelPools exist"), { piDispatchConfig: true, modelSelectionReason: MODEL_POOL_UNKNOWN });
			throw new Error("modelPools could not be read and no validated snapshot exists");
		}
	};
}
