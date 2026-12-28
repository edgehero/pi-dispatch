import * as nodeFs from "node:fs";
import { isTransientOverlayRead } from "./model-catalog.mjs";
import { authoredSelectionProblem, modelSelectionProblem, modelListProblem, modelOnList, namedPoolOf, splitModelEntry } from "./model-ref.mjs";
import { makeLastValidTriggers } from "./model-pools-file.mjs";
import { DISARMED_TYPE, entriesAsWritten, parseTriggersDocument } from "./triggers.mjs";
import { cronJobId, isCronTriggerOf, isForgeTriggerOf } from "./trigger-identity.mjs";

const changed = () => ({ refused: "model-selection-policy-changed" });
const samePool = (a, b) => a.length === b.length && a.every((ref) => b.includes(ref));

/**
 * Re-read reviewed random policy at pickup. A changed pool refuses; it never grants a different draw.
 *
 * A shared pool (issue #1683) is judged by its name alone: the automation still draws from the pool the job was queued with. Which
 * models that is now is the pool's to say, so a change of the pool refuses nothing here, and no list has to permit its models. A
 * broken save keeps the last file that was valid for such a job, as the pools themselves are kept (model-pools-file.mjs).
 */
export function makeCheckModelSelectionPolicy({ triggersPath, allowedModels = null, fs = nodeFs, lastValid = makeLastValidTriggers({ triggersPath, fs }) } = {}) {
	return function checkModelSelectionPolicy(job, { queueJobId } = {}) {
		if (job?.modelSelection === undefined) return { ok: true };
		if (authoredSelectionProblem(job.modelSelection) !== null) return changed();
		const shared = namedPoolOf(job.modelSelection);
		const matched = job.trigger?.matched;
		const hasMatched = matched !== undefined;
		const cronId = cronJobId(job);
		// CLI and outbox children have no live trigger identity. Their producer's reviewed policy is
		// immutable job input; candidate admission still enforces its effective ceiling before spending.
		if (!hasMatched && cronId === null) return { ok: true };
		if (hasMatched && (!Number.isSafeInteger(matched?.index) || matched.index < 0 || typeof matched.type !== "string")) return changed();
		if (typeof triggersPath !== "string" || !triggersPath) return changed();
		let text;
		try { text = fs.readFileSync(triggersPath, "utf8"); }
		catch (error) {
			if (isTransientOverlayRead(error?.code) || !error?.code) throw new Error("the reviewed random model policy could not be read", { cause: error });
			return changed();
		}
		// As the file has them, on or off (issue #1359): the job was queued before its automation was switched off, and goes on.
		let entries;
		try {
			entries = entriesAsWritten(lastValid.keep(text).triggers);
		} catch (error) {
			if (error?.newer === true) return { newer: true };
			const last = lastValid.last();
			if (shared === null || last === null) return changed();
			text = last.text;
			entries = entriesAsWritten(last.document.triggers);
		}
		if (hasMatched && entries[matched.index]?.on?.type === DISARMED_TYPE && typeof queueJobId === "string") {
			// A one-shot's own retry keeps the same authority. A foreign disarm revokes it.
			const raw = JSON.parse(text);
			if (raw.triggers[matched.index]?.on?.disarmed?.jobId === queueJobId) {
				delete raw.triggers[matched.index].on.disarmed;
				try { entries = entriesAsWritten(parseTriggersDocument(JSON.stringify(raw), triggersPath).triggers); }
				catch { return changed(); }
			}
		}
		let entry;
		if (hasMatched) {
			entry = entries[matched.index];
			// The identity every pre-spend check shares (issue #933). A reviewed comment rule permits a flow override, but
			// only to a flow the receiver could have routed it to (a forge trigger's in the file), no longer to any flow.
			if (!isForgeTriggerOf(entries, entry, job)) return changed();
		} else {
			entry = entries.find((candidate) => isCronTriggerOf(candidate, job));
		}
		if (shared !== null) return namedPoolOf(entry?.run?.modelSelection) === shared ? { ok: true } : changed();
		if (modelSelectionProblem(entry?.run?.modelSelection) !== null || !samePool(entry.run.modelSelection.candidates, job.modelSelection.candidates)) return changed();
		const ceiling = entry.run.models ?? allowedModels;
		if (modelListProblem(ceiling) !== null) return changed();
		return job.modelSelection.candidates.every((ref) => {
			const { provider, model } = splitModelEntry(ref);
			return modelOnList(ceiling, provider, model);
		}) ? { ok: true } : changed();
	};
}
