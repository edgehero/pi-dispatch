import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { entryTypeMatches } from "./trigger-identity.mjs";
import { asWritten, parseTriggersDocument } from "./triggers.mjs";

/** Re-read rather than cache: a queued fork cannot retain authority withdrawn after confirmation. */
export function forkPolicyDigest({ triggersPath, job, fs = nodeFs } = {}) {
	try {
		const index = job?.trigger?.matched?.index;
		if (!Number.isInteger(index) || index < 0 || !triggersPath) return { refused: "fork-trigger-unavailable" };
		const { triggers } = parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath);
		// As the file has it, on or off (issue #1359): a fork goes on from a run that already ran.
		const entry = asWritten(triggers[index]);
		if (!entry || entry.run?.kind !== job.kind || !entryTypeMatches(entry, job) || entry.on?.disarmed || entry.on?.type === "disarmed" || entry.run?.command !== undefined || (entry.on.type !== "comment" && entry.run.flow !== job.flow)) return { refused: "fork-trigger-changed" };
		// Without its name: the console that made the fork may be of a release that knows none, and a new name changes nothing it does.
		const { name: _name, ...judged } = entry;
		return { ok: true, digest: createHash("sha256").update(JSON.stringify(judged)).digest("hex") };
	} catch { return { refused: "fork-trigger-unavailable" }; }
}

export function makeCheckForkPolicy({ triggersPath, fs = nodeFs } = {}) {
	return (job) => {
		const read = forkPolicyDigest({ triggersPath, job, fs });
		if (!read.ok) return read;
		return typeof job.forkPolicy === "string" && job.forkPolicy === read.digest ? { ok: true } : { refused: "fork-trigger-changed" };
	};
}
