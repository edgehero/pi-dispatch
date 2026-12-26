/**
 * A merge grant's mode, switched by a person on its trigger's page (issue #834, owner decision 4: "a person may switch it
 * off any time"): `merge-grant-on` turns shadow off, so the worker merges with the merge identity once every condition
 * holds, and `merge-grant-shadow` puts it back, so the gate records what it would do and merges nothing. Turning on is a
 * person's (`action-policy.mjs`); putting back an agent does too (issue #1315: it only makes the gate merge less), unless a project the grant
 * serves keeps that for a person (`optOut` in projects.json). Each is previewed and confirmed through the console's one pipeline, audited, and written through
 * the triggers file's one funnel (`writeTriggers`) against the bytes the preview read.
 *
 * A TOOL reaches Back to shadow alone (`tool-actions.mjs`): `judge` refuses Turn shadow off to anyone but a person at the console. Of the
 * grant it changes `mode` and nothing else; every other field is written by hand in the reviewed file. A trigger with no
 * grant is refused: a grant is never created here. The page sends the digest of the entry it drew (`pageDigest`), so a
 * file reordered or edited since then is refused rather than switching whatever grant now sits at that position. A tool sends the digest of
 * the grant it read (`grantDigest`), for the same reason.
 *
 * A CLASS AT A TIME (issue #1315). Where a grant sorts its changes, `class` names the one that is switched and the others keep their mode;
 * without it, putting back means the whole grant. A class is turned on only once its record meets the bar, read at the preview and again at
 * the Confirm, and a record that cannot be read is not the bar met. The gate holds a class to the same bar itself, whatever the file says:
 * this refusal is only so that nobody presses a switch that then does nothing. Putting back asks for no record.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { loadedGrantDigest } from "./merge-gate-view.mjs";
import { GRANT_MODE_CLASSES, classMode, modeClassesOf } from "@edgehero/pi-dispatch/merge-grant";
import { mergeShadowKeptBy, parseProjects } from "@edgehero/pi-dispatch/projects";
import { barText } from "@edgehero/pi-dispatch/shadow-bar";
import { dryRunFs } from "./console/actions.mjs";
import { grantDigestOf } from "./grant-digest.mjs";
import { writeInputs } from "./read-model.mjs";
import { rowName, triggerEntryDigest, triggerRowName } from "./trigger-edit-core.mjs";

export const MERGE_GRANT_MODE_ACTIONS = Object.freeze({ "merge-grant-on": "merge", "merge-grant-shadow": "shadow" });

const sha = (text) => createHash("sha256").update(text).digest("hex");
const DIGEST_RE = /^[0-9a-f]{64}$/;

/** The mode as the file has it once `classes` are switched to `mode`: one word where every class then has the same. */
function modeAfter(grant, classes, mode) {
	const after = Object.fromEntries(modeClassesOf(grant).map((cls) => [cls, classes.includes(cls) ? mode : classMode(grant, cls)]));
	const words = [...new Set(Object.values(after))];
	return words.length === 1 ? words[0] : after;
}

/** `{ preview(name, params, who), apply(name, entry, who) }`, for the two actions. `bars` is the console's read of each class's record (merge-gate-view.mjs). */
export function createMergeGrantModeActions({ paths, bars = null, fs = nodeFs, now = Date.now }) {
	const refuse = (refusal, status = 400) => ({ refusal, status });

	/** Which project keeps Back to shadow from an agent for this entry: `{ id }`, `{ unread: true }` for a file that is there and cannot be read, or null. */
	function keptBy(entry) {
		let text = null;
		try { text = fs.readFileSync(paths.projectsFile, "utf8"); } catch (error) { return paths.projectsFile === undefined || error?.code === "ENOENT" ? null : { unread: true }; }
		try { const id = mergeShadowKeptBy(entry, parseProjects(text, paths.projectsFile)); return id === null ? null : { id }; } catch { return { unread: true }; }
	}

	/** The judged change, from ONE read of the file: the row, the modes, the bytes it read and how to write it. Never writes. */
	function judge(name, params, who) {
		const mode = MERGE_GRANT_MODE_ACTIONS[name];
		if (mode === undefined) return refuse(`${name} is not a merge grant action`);
		const person = who?.surface === "console" && who?.role === "operator";
		const agent = !person && mode === "shadow" && (who?.surface === "tool" || who?.role === "agent");
		if (!person && !agent) return refuse(mode === "merge" ? "only a person signed in as an operator turns a merge grant's shadow off, on its trigger's page; nothing was changed" : "only a person signed in as an operator, or an agent, puts a merge grant back in shadow; nothing was changed", 403);
		const index = params?.index;
		if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's position in the triggers file");
		// A page sends the digest of the entry it drew, a tool the digest of the grant it read.
		const read = agent && params?.pageDigest === undefined;
		if (read && !DIGEST_RE.test(params?.grantDigest ?? "")) return refuse("grantDigest must be that automation's own, as the automations are read with it, so another grant is not switched if the rows moved; nothing was changed", 400);
		if (!read && !DIGEST_RE.test(params?.pageDigest ?? "")) return refuse("this switch carries no digest of the trigger its page drew; reload the trigger's page and try again", 400);
		const expect = writeInputs({ paths: [paths.triggersPath], fs });
		const beforeText = expect[0]?.text;
		let doc;
		try { doc = JSON.parse(String(beforeText)); }
		catch { return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503); }
		const entry = Array.isArray(doc?.triggers) ? doc.triggers[index] : undefined;
		if (entry === undefined) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
		const row = triggerRowName(entry, index, "console");
		if (params.pageDigest !== undefined && triggerEntryDigest(entry) !== params.pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
		if (read && grantDigestOf(entry) !== params.grantDigest) return refuse(`${row} changed since you read it, or the file was reordered; read the automations again. Nothing was changed`, 409);
		const grant = entry?.run?.mergeGrant;
		if (grant === null || typeof grant !== "object" || Array.isArray(grant)) return refuse(`${row} holds no merge grant: a grant is written by hand in the reviewed triggers file; nothing was changed`, 404);
		if (agent) {
			const kept = keptBy(entry);
			if (kept !== null) return refuse(kept.unread ? "whether a project keeps this for a person could not be read, so an agent does not do it; nothing was changed" : `project ${kept.id} keeps Back to shadow for a person: only a person does it, on the automation's Merging tab. Stop all merging is open to an agent; nothing was changed`, kept.unread ? 503 : 403);
		}
		const has = modeClassesOf(grant);
		const cls = params.class;
		if (cls !== undefined && (!GRANT_MODE_CLASSES.includes(cls) || !has.includes(cls))) return refuse(`${row}'s merge grant has no class ${GRANT_MODE_CLASSES.includes(cls) ? cls : "of that name"} to switch; nothing was changed`);
		const classes = cls === undefined ? has : [cls];
		// What is said of the change names the class only where the grant has more than one.
		const of = cls !== undefined && has.length > 1 ? `the ${cls} changes of ${row}` : row;
		const written = modeAfter(grant, classes, mode);
		const mutate = (raw) => raw.map((tr, i) => (i === index ? { ...tr, run: { ...tr.run, mergeGrant: { ...tr.run.mergeGrant, mode: written } } } : tr));
		return { index, mode, cls, classes, of, digest: loadedGrantDigest(String(beforeText), paths.triggersPath, index), before: grant.mode ?? "shadow", row, grant, doc, beforeText, expect, mutate, unchanged: classes.every((c) => classMode(grant, c) === mode) };
	}

	/** Why the classes may not merge yet, by their records as they stand, or null (issue #1315). */
	async function belowBar({ classes, digest, of, grant }) {
		for (const cls of classes) {
			if (classMode(grant, cls) === "merge") continue;
			const bar = bars === null || digest === null ? { unread: true } : await bars.barOf(digest, cls);
			if (bar.unread) return refuse(`how often a person agreed with ${of} could not be read, so whether it may merge is not known; nothing was changed: try again`, 503);
			if (!bar.met) return refuse(`${classes.length > 1 ? `the ${cls} changes of ${of}` : of} cannot merge yet: ${barText(bar, "pull request")}. Until then it stays in shadow; nothing was changed`, 409);
		}
		return null;
	}

	return {
		async preview(name, params, who) {
			const judged = judge(name, params, who);
			if (judged.refusal) return judged;
			const { row, of, mode, grant, index, cls } = judged;
			if (judged.unchanged) return { unchanged: `${cls === undefined || of === row ? `${row}'s merge grant is` : `${of} are`} already in ${mode} mode; nothing was changed` };
			const held = mode === "merge" ? await belowBar(judged) : null;
			if (held !== null) return held;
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
					`Turn shadow off for ${of}: when every condition of its merge grant holds for a pull request's exact head commit, the worker approves that commit and merges it with the merge identity`,
					`Its paths (${grant.paths?.join(", ") ?? "none"}), at most ${grant.maxFiles} files and ${grant.maxLines} lines, the floor, the checks${grant.review ? ", a second agent's review" : ""} and the default branch's protection still decide; anything unknown leaves the pull request for a person`,
					"A worker with no merge identity, or whose jobs do not run as a GitHub App, leaves every run merge-identity-missing: pi-dispatch doctor on each worker says whether it has one",
					"A merge cannot be taken back, only reverted",
					`It applies from the gate's next look, ${reach}`,
					...layout,
					"Audited as merge-grant-on",
				]
				: [
					`Back to shadow for ${of}: the gate records what it would do and merges nothing, from its next look, ${reach}`,
					"A pull request already merged stays merged",
					"It merges again only once its record meets the bar: 9 of the last 10 pull requests that count agreed",
					...layout,
					"Audited as merge-grant-shadow",
				];
			return {
				target: paths.triggersPath,
				payload: { index, mode, ...(params.pageDigest !== undefined ? { pageDigest: params.pageDigest } : { grantDigest: params.grantDigest }), ...(cls !== undefined && { class: cls }) },
				expect: judged.expect,
				beforeText: judged.beforeText,
				afterText,
				// What the policy judges an agent's by: that one grant's mode changes, to shadow, and nothing else does (`action-policy.mjs`).
				policyEvidence: { before: judged.doc, after: JSON.parse(afterText) },
				plan: { index, row, of, ...(cls !== undefined && { class: cls }), mode, before: judged.before, inverseDigest: triggerEntryDigest(afterEntry) },
				summary,
				// The file's, for the audit row (INT-CONSOLE-AUDIT-LOG), as the trigger edit's are.
				beforeDigest: sha(judged.beforeText),
				afterDigest: sha(afterText),
			};
		},

		async apply(name, entry, who) {
			const judged = judge(name, entry?.payload ?? {}, who);
			if (judged.refusal) return { invalid: judged.refusal };
			// Switched by someone else since the preview: nothing to write, and nothing this confirm did.
			if (judged.unchanged) return { invalid: `${judged.row}'s merge grant is already in ${judged.mode} mode: it was switched since this preview, and nothing was written` };
			// The preview's snapshot: a file that changed between the two is refused by the funnel, not overwritten. A confirm
			// without one is refused, never written blind.
			if (!Array.isArray(entry?.expect) || entry.expect.length === 0) return { invalid: "this confirm carries no read of the triggers file; preview it again" };
			const held = judged.mode === "merge" ? await belowBar(judged) : null;
			if (held !== null) return { invalid: held.refusal };
			const out = writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect: entry.expect, fs, now });
			// Every class back in shadow: a grant that merged before there was a bar has to meet it from now on.
			if (judged.mode === "shadow" && out?.invalid === undefined && out?.unreadable === undefined && modeAfter(judged.grant, judged.classes, "shadow") === "shadow") await bars?.endBefore(judged.digest);
			return out;
		},
	};
}
