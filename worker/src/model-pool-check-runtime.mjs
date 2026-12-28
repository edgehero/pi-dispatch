/**
 * A paid model pool check at pickup (issue #1108, INT-MODEL-POOL-CHECK-JOB): the queued reference names one candidate of one
 * trigger row's random pool, and this rebuilds, from the triggers file as it stands now, the smallest job that reaches
 * that candidate the way a job of that trigger would on this host: the trigger's job image and venue, and its provider key
 * fields only (`run.secrets` and its profile for that provider, else the worker's own key, as a job resolves them). The job
 * has an empty workspace, one turn, no packages, no forge, no tools, and the reference's cap; the runner makes one call
 * (`image/runner/src/model-pool-check.mjs`) and its record carries the reference, which is how the Models page and
 * doctor read the result. A check informs: its failure writes no cooldown (index.mjs).
 *
 * Queue data is references only, as for a grouping job: a deferral can persist the resolved local wrapper, so it is
 * rebuilt from the narrow reference on every pickup, and nothing resolved here is trusted from the queue.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { entriesAsWritten, parseTriggersDocument } from "./triggers.mjs";
import { declaredKeyFields } from "./answerer-runtime.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { formatMicros } from "./money.mjs";
import { isModelPoolCheck, modelPoolCheckRefOf, poolCandidatesOf, poolRowDigest } from "./model-pool-checks.mjs";
export { isModelPoolCheck, modelPoolCheckRefOf } from "./model-pool-checks.mjs";

/** The worker's refusals of a check before it starts: no runtime wired, or the row it names is not the row it was asked of. */
export const MODEL_POOL_CHECK_REASONS = Object.freeze(["model-pool-check-unavailable", "model-pool-check-stale"]);
const policy = (reason) => ({ outcome: "policy", reason, budgetReserved: false });

/** `providerKeyNames(provider)` is pi's variable list for a provider (`providerKeyCandidates`): which declared keys the job receives. */
export function makeModelPoolCheckRuntime({ triggersPath, providerKeyNames = () => [], readFile = nodeFs.readFileSync, log = () => {} } = {}) {
	return {
		async resolve(data) {
			const ref = modelPoolCheckRefOf(data?.modelPoolCheck);
			if (!isModelPoolCheck(data) || ref === null) return { result: policy("model-pool-check-stale") };
			let text;
			let entries;
			let modelPools;
			try {
				text = readFile(triggersPath, "utf8");
				// As the file has it, on or off (issue #1359): a person asks whether a pool's models answer before switching it on.
				const document = parseTriggersDocument(text, triggersPath);
				entries = entriesAsWritten(document.triggers);
				modelPools = document.modelPools;
			} catch (error) {
				// Issue #761: a file a newer pi-dispatch wrote waits for this host's upgrade; the check is not refused.
				if (error?.newer === true) return { newer: "the triggers file" };
				return { result: policy("model-pool-check-stale") };
			}
			let row;
			try { row = JSON.parse(text)?.triggers?.[ref.index]; } catch { row = undefined; }
			const entry = entries?.[ref.index];
			const asked = entry?.run ? poolCandidatesOf(entry.run, modelPools) : { work: [], review: [] };
			if (row === undefined || poolRowDigest(row) !== ref.rowDigest || (!asked.work.includes(ref.candidate) && !asked.review.includes(ref.candidate))) return { result: policy("model-pool-check-stale") };
			const { provider, model } = splitModelEntry(ref.candidate);
			// Only the candidate's provider's declared key: the trigger's other secrets are for its jobs, not for this call. A model of the
			// review's pool alone (issue #1683) is asked on the worker's own key, as a review is.
			const declared = !asked.work.includes(ref.candidate) ? { withheld: [], fields: {} } : declaredKeyFields(entry.run, [provider], providerKeyNames);
			if (declared.withheld.length > 0) log("declared_key_withheld", { modelPoolCheck: true, names: declared.withheld });
			const check = { ...ref };
			Object.defineProperty(check, "input", { value: { version: 1, model: { provider, id: model } } });
			const venue = Object.fromEntries(["image", "backend"].filter((key) => typeof entry.run[key] === "string" && entry.run[key] !== "").map((key) => [key, entry.run[key]]));
			return { data: { kind: "local", purpose: "model-pool-check", provider, model, models: [ref.candidate], maxCostUsd: formatMicros(ref.capMicros), maxTurns: 1, packages: false, github: false, ...venue, ...declared.fields, modelPoolCheck: check } };
		},
	};
}

/** A check needs no repository tree: an empty read-only workspace, the input in /job, and an /outbox nothing writes to. */
export function prepareModelPoolCheck(job, { jobDir, fs = nodeFs } = {}) {
	const input = job?.modelPoolCheck?.input;
	if (!input) return policy("model-pool-check-stale");
	const workspace = join(jobDir, "workspace");
	const outboxDir = join(jobDir, "outbox");
	fs.mkdirSync(workspace, { recursive: true });
	fs.mkdirSync(outboxDir, { recursive: true });
	fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
	fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: "model-pool-check" }), { mode: 0o444 });
	fs.writeFileSync(join(jobDir, "model-pool-check.json"), JSON.stringify(input), { mode: 0o444 });
	return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
}
