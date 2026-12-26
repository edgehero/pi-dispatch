/**
 * *Add to the floor* on an automation's Merging tab (issue #1315): one path pattern added to `mergeFloor`, this deployment's own list of files
 * every merge grant leaves to a person and every job proposes a change to instead of making it. Add only: taking one off widens every grant
 * at once, so that is a change of the reviewed file by hand. A person's alone, previewed and audited, through the triggers file's one funnel.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { GRANT_LIMITS, floorWord, globProblem } from "@edgehero/pi-dispatch/merge-grant";
import { dryRunFs } from "./console/actions.mjs";
import { writeInputs } from "./read-model.mjs";

export const MERGE_FLOOR_ACTION = "merge-floor-add";
const sha = (text) => createHash("sha256").update(text).digest("hex");

export function createMergeFloorActions({ paths, fs = nodeFs, now = Date.now }) {
	const refuse = (refusal, status = 400) => ({ refusal, status });
	const adding = (path) => (doc) => ({ ...doc, mergeFloor: [...(Array.isArray(doc.mergeFloor) ? doc.mergeFloor : []), path] });

	function judge(path, who) {
		if (who?.surface !== "console" || who?.role !== "operator") return refuse("only a person signed in as an operator adds to the floor; nothing was changed", 403);
		const problem = typeof path !== "string" || path === "" ? "it is empty" : globProblem(path);
		if (problem) return refuse(`this path cannot be on the floor: ${problem}. Write it from the repository's root, such as infra/**; nothing was changed`);
		if (floorWord(path, { allowManifests: true }) !== null) return { unchanged: `${path} is on pi-dispatch's own floor already; nothing was changed` };
		const expect = writeInputs({ paths: [paths.triggersPath], fs });
		let doc;
		try { doc = JSON.parse(String(expect[0]?.text)); }
		catch { return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503); }
		const floor = Array.isArray(doc?.mergeFloor) ? doc.mergeFloor : [];
		if (floor.includes(path)) return { unchanged: `${path} is on the floor already; nothing was changed` };
		if (floor.length >= GRANT_LIMITS.floorPaths) return refuse(`the floor holds ${GRANT_LIMITS.floorPaths} paths, the most it may; nothing was changed`);
		return { path, doc, expect, count: floor.length + 1 };
	}

	return {
		async preview(_name, { path }, who) {
			const judged = judge(path, who);
			if (judged.refusal || judged.unchanged) return judged;
			const dry = dryRunFs(fs);
			let result;
			try { result = writeTriggers({ triggersPath: paths.triggersPath, mutate: (raw) => raw, mutateDocument: adding(path), expect: judged.expect, fs: dry, now }); }
			catch (error) { return refuse(`the change could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`, 500); }
			if (result?.unreadable) return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503);
			if (result?.invalid) return refuse(`rejected: ${result.invalid}`, result.newer ? 409 : 400);
			const beforeText = judged.expect[0].text;
			const afterText = dry.files.get(paths.triggersPath);
			return {
				target: paths.triggersPath,
				payload: { path },
				expect: judged.expect,
				beforeText,
				afterText,
				plan: { path },
				summary: [
					`Add ${path} to this deployment's floor (${judged.count} of ${GRANT_LIMITS.floorPaths})`,
					"Every merge grant leaves a change to it to a person, from the gate's next look, on each host whose worker reads this triggers file",
					"A job no longer changes it by itself either: it proposes the change, and a person approves it",
					"No class takes it off, and no record starts again. Only a change of the file by hand takes it off",
					`Audited as ${MERGE_FLOOR_ACTION}`,
				],
				beforeDigest: sha(beforeText),
				afterDigest: sha(afterText),
			};
		},
		async apply(_name, entry, who) {
			const judged = judge(entry?.payload?.path, who);
			if (judged.refusal) return { invalid: judged.refusal };
			if (judged.unchanged) return { invalid: `${judged.unchanged}: it was added since this preview` };
			if (!Array.isArray(entry?.expect) || entry.expect.length === 0) return { invalid: "this confirm carries no read of the triggers file; preview it again" };
			return writeTriggers({ triggersPath: paths.triggersPath, mutate: (raw) => raw, mutateDocument: adding(judged.path), expect: entry.expect, fs, now });
		},
	};
}
