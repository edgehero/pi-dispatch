/**
 * What went wrong twice in one place (epic #1327, `REQ-LEARNED-PATTERN`): two or more pull requests of one automation that touched the same
 * folder and were taken back, or left main red, within 30 days. The console says it and proposes one change, that a person reviews that folder
 * before the merge gate does; nothing here changes a thing, and no model is asked.
 *
 * THE FOLDERS come from a repository's paths, so they are kept apart from the outcome record, which names none (`INT-RUN-OUTCOME`): a
 * key of their own for 30 days, for an operator's page alone, as a task's title is. A folder is a file's own directory. Only one that a merge
 * grant could name is kept, so no name of a stranger's making reaches a page or a file, and none that is a person's already
 * (`protectedWord`): there is nothing to propose for it.
 *
 * Pure. `outcome-store.mjs` keeps, `outcome-follow.mjs` hands the paths over, the console draws.
 */
import { fingerprint } from "./fingerprint.mjs";
import { GRANT_LIMITS, classOfChange, globProblem } from "./merge-grant.mjs";
import { pathAllowed, protectedWord } from "./protected-paths.mjs";

const DAY = 86_400_000;
export const LEARNED_WINDOW_MS = 30 * DAY;
export const LEARNED_KEPT_MS = 30 * DAY;
/** From how many pull requests it is a pattern: once is an accident. */
export const LEARNED_MIN = 2;
/** The most folders kept of one change, and the most patterns said at once. */
export const LEARNED_FOLDERS_MAX = 40;
export const LEARNED_MAX = 3;
const WRONG = Object.freeze(["reverted", "checks-failed"]);

/** The path a grant leaves to a person for `folder`. */
export const folderPattern = (folder) => `${folder}/**`;
/** Whether a folder may be kept, said and proposed. */
export const folderOk = (folder) => typeof folder === "string" && !/[*?]/.test(folder) && folder.length <= GRANT_LIMITS.pathLength - 3 && globProblem(folderPattern(folder)) === null && protectedWord(`${folder}/x`) === null;

/** The folders of a change's files, each once and sorted; a file at the root is in none. */
export function changeFolders(paths) {
	const all = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string" && p.includes("/")).map((p) => p.slice(0, p.lastIndexOf("/")));
	return [...new Set(all)].filter(folderOk).sort().slice(0, LEARNED_FOLDERS_MAX);
}

/** When it went wrong: the commit that took it back, else the look at main's checks, else the merge. */
const wrongAt = (o) => Date.parse(o.revertedAt ?? o.afterChecks?.at ?? o.mergedAt ?? o.endedAt);

/**
 * The patterns that stand, the one with the most pull requests first, at most `max`: `[{ id, repo, automation, folder, pulls, of }]`,
 * `pulls` `[{ number, after, at }]` the newest first and `of` how many of that automation's merged pull requests touched the folder in the
 * window. `outcomes` the records, `folders` a map of run id to its change's folders, `automationOf` the key of the automation a run came
 * from (null for none, whose runs are in no pattern).
 *
 * Folders the same pull requests share are one pattern, not several: the one fewest others touched, which says most about where it is.
 */
export function learnedOf({ outcomes, folders, automationOf, nowMs, max = LEARNED_MAX }) {
	const pulls = new Map();
	for (const o of outcomes) {
		const automation = automationOf(o.runId);
		if (o.pullRequest === null || o.mergedAt === null || automation === null) continue;
		const key = `${o.repo}!${o.pullRequest} ${automation}`;
		const p = pulls.get(key) ?? { repo: o.repo, automation, number: o.pullRequest, after: null, at: Date.parse(o.mergedAt), folders: new Set() };
		if (WRONG.includes(o.after) && p.after !== "reverted") [p.after, p.at] = [o.after, wrongAt(o)];
		for (const folder of folders.get(o.runId) ?? []) if (folderOk(folder)) p.folders.add(folder);
		pulls.set(key, p);
	}
	const places = new Map();
	for (const p of pulls.values()) {
		if (!(p.at > nowMs - LEARNED_WINDOW_MS && p.at <= nowMs)) continue;
		for (const folder of p.folders) {
			const key = JSON.stringify([p.repo, p.automation, folder]);
			if (!places.has(key)) places.set(key, { repo: p.repo, automation: p.automation, folder, wrong: [], of: 0 });
			places.get(key).of += 1;
			if (p.after !== null) places.get(key).wrong.push(p);
		}
	}
	const byPulls = new Map();
	for (const place of places.values()) {
		if (place.wrong.length < LEARNED_MIN) continue;
		const same = JSON.stringify([place.repo, place.automation, place.wrong.map((p) => p.number).sort((a, b) => a - b)]);
		const was = byPulls.get(same);
		if (was === undefined || place.of < was.of || (place.of === was.of && (place.folder.length > was.folder.length || (place.folder.length === was.folder.length && place.folder < was.folder)))) byPulls.set(same, place);
	}
	return [...byPulls.values()]
		.map(({ repo, automation, folder, wrong, of }) => ({ id: fingerprint({ repo, automation, folder }), repo, automation, folder, of, pulls: wrong.map(({ number, after, at }) => ({ number, after, at })).sort((a, b) => b.at - a.at) }))
		.sort((a, b) => b.pulls.length - a.pulls.length || b.pulls[0].at - a.pulls[0].at || a.folder.localeCompare(b.folder))
		.slice(0, max);
}

/** Whether a grant's paths reach a file right in `folder`: by a pattern that takes any name there, or one for some names of that folder. */
const reaches = (paths, folder) => (paths ?? []).some((glob) => pathAllowed(`${folder}/x`, [glob]) || (glob.includes("/") && !glob.endsWith("/**") && pathAllowed(folder, [glob.slice(0, glob.lastIndexOf("/"))])));

/**
 * What can be proposed for a pattern, a closed word: `propose`, its automation's merge grant can leave the folder to a person; `person`, it does
 * already, by its classes, the floor or since the grant does not cover it; `no-grant`, a person merges there already, since the automation has none; `full`, the grant's list is; `gone`, no such automation.
 */
export function learnedAnswer(folder, entry, floor = []) {
	if (entry === null || entry === undefined) return "gone";
	const grant = entry.run?.mergeGrant;
	if (grant === null || typeof grant !== "object") return "no-grant";
	if (classOfChange([{ path: `${folder}/x` }], grant, floor).class === "person" || !reaches(grant.paths, folder)) return "person";
	return (grant.classes?.person?.length ?? 0) >= GRANT_LIMITS.classPaths ? "full" : "propose";
}
