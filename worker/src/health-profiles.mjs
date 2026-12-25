/**
 * What `PI_HEALTH_PROBES` declares (issue #1316): the scripts a health target of the measure `probe` may name, in
 * `PI_WAIT_PROFILES`' grammar and declared on each worker's host. Pure, with no file system and no process, since config.mjs
 * and the console read it; `health-probe.mjs` is what runs one. `configError` is a copy for `wait-for.mjs`' reason.
 */
import { isAbsolute } from "node:path";
import { HEALTH_PROBE_RE } from "./watch-contract.mjs";

function configError(message) {
	const error = new Error(message);
	error.piDispatchConfig = true;
	return error;
}

/**
 * Parse `PI_HEALTH_PROBES`: `{ [name]: path }`, with no prototype (`parseWaitProfiles`' reason), empty when unset. Throws
 * on anything malformed, by the entry's place or name and never its path: a probe's path is shown to operators alone.
 */
export function parseHealthProbes(raw) {
	const probes = Object.create(null);
	if (raw === undefined || raw === null || String(raw).trim() === "") return probes;
	for (const [i, entry] of String(raw).split(",").entries()) {
		const text = entry.trim();
		if (text === "") continue;
		const cut = text.indexOf(":");
		const name = cut <= 0 ? "" : text.slice(0, cut).trim();
		const path = cut <= 0 ? "" : text.slice(cut + 1).trim();
		if (cut <= 0) throw configError(`PI_HEALTH_PROBES entry ${i + 1} must be name:/absolute/path`);
		if (!HEALTH_PROBE_RE.test(name)) throw configError(`PI_HEALTH_PROBES entry ${i + 1}: a probe's name is 1 to 64 letters, digits, dots, dashes and underscores, starting with a letter or digit`);
		if (name in probes) throw configError(`PI_HEALTH_PROBES declares ${JSON.stringify(name)} twice`);
		if (path === "" || !(isAbsolute(path) || /^([A-Za-z]:[\\/]|\\\\)/.test(path))) throw configError(`PI_HEALTH_PROBES probe ${JSON.stringify(name)} needs an ABSOLUTE path to its script`);
		probes[name] = path;
	}
	return probes;
}
