/**
 * The keys of included credits, read from this deployment's private `.env` (issue #1606, `REQ-PLAN-CREDIT`). Apart from
 * plan-credit-runtime.mjs because the console's read model takes that module's published look, and nothing it loads may read a key.
 */
import * as nodeFs from "node:fs";
import { decodeEnvFile } from "./env-file.mjs";
import { isCreditKeyName } from "./plan-credit.mjs";
import { deploymentServiceEnv, serviceEnvLoader } from "./service-env.mjs";
import { privateEnv } from "./setup-host.mjs";

const ASSIGNED = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/;
/**
 * The credit slots of this deployment's `.env`: `read(slot)` answers `{ state: "ok", value }`, or `missing`, or `shared` where another
 * variable of the file holds the same value, since then two would spend one credit. A file that others can read, or a line the service's
 * own loader reads in another way, gives no key. `holds(slot, value)` says whether another variable has `value` already.
 */
export function makeCreditKeys({ dir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	function values() {
		const read = privateEnv(dir, { fs, uid });
		if (read.refusal) return null;
		const names = [...new Set(decodeEnvFile(read.bytes, { loader: serviceEnvLoader(platform) }).text.split("\n").map((line) => ASSIGNED.exec(line)?.[1]).filter(Boolean))];
		const got = deploymentServiceEnv({ env: {}, dir, keys: names, fs, uid, platform });
		return got.untrusted || got.unreadable ? null : got.env;
	}
	const others = (env, slot, value) => Object.entries(env).some(([name, other]) => name !== slot && other === value);
	return {
		read(slot) {
			let env = null;
			if (isCreditKeyName(slot)) try { env = values(); } catch { env = null; }
			const value = env?.[slot];
			if (typeof value !== "string" || value.trim() === "") return { state: "missing" };
			return others(env, slot, value) ? { state: "shared" } : { state: "ok", value };
		},
		holds(slot, value) {
			try { const env = values(); return env === null || others(env, slot, value); } catch { return true; }
		},
	};
}
