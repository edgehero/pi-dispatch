import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { entryTypeMatches } from "./trigger-identity.mjs";
import { asWritten, parseTriggersDocument } from "./triggers.mjs";

/** Re-read rather than cache: a queued fork cannot retain authority withdrawn after confirmation. */
export function forkPolicyDigest(ask = {}) {
	const { entry: _entry, ...read } = forkEntry(ask);
	return read;
}

function forkEntry({ triggersPath, job, fs = nodeFs }) {
	try {
		const index = job?.trigger?.matched?.index;
		if (!Number.isInteger(index) || index < 0 || !triggersPath) return { refused: "fork-trigger-unavailable" };
		const { triggers } = parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath);
		// As the file has it, on or off (issue #1359): a fork goes on from a run that already ran.
		const entry = asWritten(triggers[index]);
		if (!entry || entry.run?.kind !== job.kind || !entryTypeMatches(entry, job) || entry.on?.disarmed || entry.on?.type === "disarmed" || entry.run?.command !== undefined || (entry.on.type !== "comment" && entry.run.flow !== job.flow)) return { refused: "fork-trigger-changed" };
		// Without its name: the console that made the fork may be of a release that knows none, and a new name changes nothing it does.
		const { name: _name, ...judged } = entry;
		return { ok: true, digest: createHash("sha256").update(JSON.stringify(judged)).digest("hex"), entry };
	} catch { return { refused: "fork-trigger-unavailable" }; }
}

/**
 * `allowedModels` is this worker's own list (`PI_ALLOWED_MODELS`), or null for none. A fork of a pool run carries a list of its own, the
 * models a draw's job may use (issue #1619, `drawnModels`), which stands in for that list where the trigger has none. So the list is held here,
 * as the pool's own check holds it (model-selection-policy.mjs): it may be narrower than the one the console previewed with. A shared
 * pool allows its own models (issue #1683), so nothing is held there: the fork runs on the model its run drew, whatever the pool holds now.
 */
export function makeCheckForkPolicy({ triggersPath, allowedModels = null, fs = nodeFs } = {}) {
	return (job) => {
		const read = forkEntry({ triggersPath, job, fs });
		if (!read.ok) return read;
		if (typeof job.forkPolicy !== "string" || job.forkPolicy !== read.digest) return { refused: "fork-trigger-changed" };
		const { modelSelection, models } = read.entry.run;
		if (modelSelection === undefined || modelSelection.pool !== undefined || models !== undefined || !Array.isArray(allowedModels)) return { ok: true };
		return [`${job.provider}/${job.model}`, ...(job.models ?? [])].every((ref) => allowedModels.includes(ref)) ? { ok: true } : { refused: "model-not-allowed" };
	};
}
