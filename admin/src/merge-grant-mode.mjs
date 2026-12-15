/**
 * A merge grant's mode, switched by a person on its trigger's page (issue #834, owner decision 4: "a person may switch it
 * off any time"): `merge-grant-on` turns shadow off, so the worker merges with the merge identity once every condition
 * holds, and `merge-grant-shadow` puts it back, so the gate records what it would do and merges nothing. Each is a
 * person's (`action-policy.mjs`), previewed and confirmed through the console's one pipeline, audited, and written through
 * the triggers file's one funnel (`writeTriggers`) against the bytes the preview read.
 *
 * NO TOOL REACHES THIS MODULE: only the console's own `cli.mjs` builds it, and a tool's context never carries it. Of the
 * grant it changes `mode` and nothing else; every other field is written by hand in the reviewed file. A trigger with no
 * grant is refused: a grant is never created here. The page sends the digest of the entry it drew (`pageDigest`), so a
 * file reordered or edited since then is refused rather than switching whatever grant now sits at that position.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { dryRunFs } from "./console/actions.mjs";
import { writeInputs } from "./read-model.mjs";
import { rowName, triggerEntryDigest, triggerRowName } from "./trigger-edit-core.mjs";

export const MERGE_GRANT_MODE_ACTIONS = Object.freeze({ "merge-grant-on": "merge", "merge-grant-shadow": "shadow" });

const sha = (text) => createHash("sha256").update(text).digest("hex");
const DIGEST_RE = /^[0-9a-f]{64}$/;

/** `{ preview(name, params, who), apply(name, entry, who) }`, for the two actions. */
export function createMergeGrantModeActions({ paths, fs = nodeFs, now = Date.now }) {
	const refuse = (refusal, status = 400) => ({ refusal, status });

	/** The judged change, from ONE read of the file: the row, the modes, the bytes it read and how to write it. Never writes. */
	function judge(name, params, who) {
		const mode = MERGE_GRANT_MODE_ACTIONS[name];
		if (mode === undefined) return refuse(`${name} is not a merge grant action`);
		if (who?.surface !== "console" || who?.role !== "operator") return refuse("only a person signed in as an operator switches a merge grant, on its trigger's page; nothing was changed", 403);
		const index = params?.index;
		if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's position in the triggers file");
		if (!DIGEST_RE.test(params?.pageDigest ?? "")) return refuse("this switch carries no digest of the trigger its page drew; reload the trigger's page and try again", 400);
		const expect = writeInputs({ paths: [paths.triggersPath], fs });
		const beforeText = expect[0]?.text;
		let doc;
		try { doc = JSON.parse(String(beforeText)); }
		catch { return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503); }
		const entry = Array.isArray(doc?.triggers) ? doc.triggers[index] : undefined;
		if (entry === undefined) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
		const row = triggerRowName(entry, index, "console");
		if (triggerEntryDigest(entry) !== params.pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
		const grant = entry?.run?.mergeGrant;
		if (grant === null || typeof grant !== "object" || Array.isArray(grant)) return refuse(`${row} holds no merge grant: a grant is written by hand in the reviewed triggers file; nothing was changed`, 404);
		const before = grant.mode ?? "shadow";
		const mutate = (raw) => raw.map((tr, i) => (i === index ? { ...tr, run: { ...tr.run, mergeGrant: { ...tr.run.mergeGrant, mode } } } : tr));
		return { index, mode, before, row, grant, doc, beforeText, expect, mutate, unchanged: before === mode };
	}

	return {
		preview(name, params, who) {
			const judged = judge(name, params, who);
			if (judged.refusal) return judged;
			const { row, mode, grant, index } = judged;
			if (judged.unchanged) return { unchanged: `${row}'s merge grant is already in ${mode} mode; nothing was changed` };
			// The funnel itself against a file system that keeps every write in memory: the bytes the Confirm will write, or the
			// loader's own refusal in its words.
			const dry = dryRunFs(fs);
			let result;
			try { result = writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect: judged.expect, fs: dry, now }); }
			catch (error) { return refuse(`the change could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`, 500); }
			if (result?.unreadable) return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503);
			if (result?.invalid) return refuse(`rejected: ${result.invalid}`, result.newer ? 409 : 400);
			const afterText = dry.files.get(paths.triggersPath);
			const afterEntry = JSON.parse(afterText).triggers[index];
			const keepsLayout = `${JSON.stringify(judged.doc, null, 2)}\n` === judged.beforeText;
			const layout = keepsLayout ? [] : ["This file is not in the writer's layout, so this write also rewrites all of it: spacing and line breaks move in lines this change does not touch, as the diff shows"];
			const reach = "on each host whose worker reads this triggers file; a fleet whose hosts keep their own copies needs the switch on each";
			const summary = mode === "merge"
				? [
					`Turn shadow off for ${row}: when every condition of its merge grant holds for a pull request's exact head commit, the worker approves that commit and merges it with the merge identity`,
					`Its paths (${grant.paths?.join(", ") ?? "none"}), at most ${grant.maxFiles} files and ${grant.maxLines} lines, the floor, the checks${grant.review ? ", a second agent's review" : ""} and the default branch's protection still decide; anything unknown leaves the pull request for a person`,
					"A worker with no merge identity, or whose jobs do not run as a GitHub App, leaves every run merge-identity-missing: pi-dispatch doctor on each worker says whether it has one",
					"A merge cannot be taken back, only reverted",
					`It applies from the gate's next look, ${reach}`,
					...layout,
					"Audited as merge-grant-on",
				]
				: [
					`Back to shadow for ${row}: the gate records what it would do and merges nothing, from its next look, ${reach}`,
					"A pull request already merged stays merged",
					...layout,
					"Audited as merge-grant-shadow",
				];
			return {
				target: paths.triggersPath,
				payload: { index, mode, pageDigest: params.pageDigest },
				expect: judged.expect,
				beforeText: judged.beforeText,
				afterText,
				plan: { row, mode, before: judged.before, inverseDigest: triggerEntryDigest(afterEntry) },
				summary,
				// The file's, for the audit row (INT-CONSOLE-AUDIT-LOG), as the trigger edit's are.
				beforeDigest: sha(judged.beforeText),
				afterDigest: sha(afterText),
			};
		},

		apply(name, entry, who) {
			const judged = judge(name, entry?.payload ?? {}, who);
			if (judged.refusal) return { invalid: judged.refusal };
			// Switched by someone else since the preview: nothing to write, and nothing this confirm did.
			if (judged.unchanged) return { invalid: `${judged.row}'s merge grant is already in ${judged.mode} mode: it was switched since this preview, and nothing was written` };
			// The preview's snapshot: a file that changed between the two is refused by the funnel, not overwritten. A confirm
			// without one is refused, never written blind.
			if (!Array.isArray(entry?.expect) || entry.expect.length === 0) return { invalid: "this confirm carries no read of the triggers file; preview it again" };
			return writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect: entry.expect, fs, now });
		},
	};
}
