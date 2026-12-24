/**
 * What a health target adds to the issue the watch publisher keeps for it (issue #1316): fixed words made of ids, numbers and
 * times, and the moment its quiet spell counts from. No label, no repository, no probe's name or path, and nothing a probe
 * printed: the issue may stand in a repository that others read.
 */
import { readFileSync } from "node:fs";
import { coveredMs } from "./health-state.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { isHealthSource } from "./watch-contract.mjs";

const MEASURE_WORDS = Object.freeze({
	"ci-red-hours": "hours since the checks of the default branch first failed",
	"open-items": "open issues and pull requests with the target's label",
	"oldest-open-days": "age in days of the oldest open issue or pull request with the target's label",
	probe: "the number the target's own probe answers",
});

export function makeHealthIssues({ triggersPath, store, readFile = readFileSync, now = Date.now }) {
	const declaredOf = (source, id) => {
		const declared = parseTriggersDocument(readFile(triggersPath, "utf8"), triggersPath).watchSources?.[source];
		return isHealthSource(declared) ? { declared, target: declared.health.targets.find((t) => t.id === id) ?? null } : null;
	};
	return {
		/** `{ target, title, body }` of a health source's finding, or null for any other source. */
		async describe({ source, finding }) {
			const id = finding?.fields?.target;
			const found = declaredOf(source, id);
			if (found === null || typeof id !== "string") return null;
			const state = found.target === null ? null : (await store.read(source)).get(id) ?? null;
			const off = state?.state === "off";
			const value = off ? `${state.atLeast ? "at least " : ""}${state.value}` : String(finding.fields.value).replace(/^>=/, "at least ");
			const limit = String(finding.fields.bound).replace(/^max /, "at most ").replace(/^min /, "at least ");
			return {
				target: id,
				title: `[health] ${source} ${id}`,
				body: [
					`Target: ${id}`,
					...(found.target === null ? [] : [`Measures: ${MEASURE_WORDS[found.target.measure]}`]),
					`Value: ${value}`,
					`Limit: ${limit}`,
					...(off && Number.isFinite(state.offSince) ? [`Off since: ${new Date(state.offSince).toISOString()}`] : []),
				].join("\n"),
			};
		},
		/** The moment the unbroken run of met measurements counts from: now where the target is not met, or no longer measured. */
		async quietFrom(mapping) {
			const found = declaredOf(mapping.source, mapping.health);
			if (found === null || found.target === null) return 0;
			const at = now();
			return at - coveredMs((await store.read(mapping.source)).get(mapping.health) ?? null, { now: at, intervalMinutes: found.declared.health.intervalMinutes });
		},
	};
}
