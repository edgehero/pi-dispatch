/**
 * When a merge grant may merge a class of changes (issue #1315, `REQ-DELEGATED-MERGE`, the bar): `mode` says what a person asked for, and
 * this says whether the class has shown enough for it. A class below the bar stays in shadow whatever the file says, so writing `"merge"`
 * by hand opens nothing by itself.
 *
 * WHAT COUNTS. One row a pull request, however many runs worked on it: one the gate would have merged and a person then merged (`same`) or closed, or one the gate
 * itself merged: `same` where it held for the week that is looked at, not where it was taken back or turned the default branch red.
 * What the gate left never counts, so sending a change to a person can never open or close anything.
 *
 * WHERE IT IS KEPT. Under the grant's own digest without its mode (`grantRecordDigest`), a list for each class, with no end: a grant that
 * runs once a month needs most of a year for ten. A changed grant has another digest and so another record; the old one is found again only by the
 * very same grant.
 *
 * FROM BEFORE THE BAR. A grant that merged when this rule came goes on merging until it is changed or put back in shadow. `adopt` marks those
 * once for a whole deployment, off what the gate itself last recorded under this very grant, wherever its row is now, and never again: a grant
 * that changed since, or was written later, has to meet the bar.
 */
import { GRANT_MODE_CLASSES, classMode, grantMerges, grantRecordDigest, mergeGrantDigest } from "./merge-grant.mjs";
import { shadowBar } from "./shadow-bar.mjs";

/** The rows kept for each class. */
export const MERGE_COMPARED_MAX = 50;

/** Whether a decision's class can count at all: the class it recorded, `normal` for one from before there were classes; null for a person's. */
export const countedClassOf = (decision) => {
	const cls = decision?.facts?.files?.class ?? "normal";
	return GRANT_MODE_CLASSES.includes(cls) ? cls : null;
};

const changeOf = (decision) => (typeof decision.change === "string" ? { change: decision.change } : {});
/** Whether a merge held, by the word its outcome settled on (outcomes.mjs `after`): only one that stayed as it was. */
export const heldAfter = (after) => after === "stable";

/**
 * What a person did with a pull request the gate would have merged, as a row of its class's record, or null where it says nothing: the gate left
 * it, nobody decided yet, it was merged at another head, or its record was written before a grant's record had a digest.
 */
export function comparedRowOf(decision, person) {
	const cls = countedClassOf(decision);
	if (cls === null || typeof decision?.record !== "string" || decision.outcome !== "would-merge" || (person !== "merged" && person !== "closed")) return null;
	return { digest: decision.record, cls, row: { run: decision.runId, at: decision.at, same: person === "merged", ...changeOf(decision) } };
}

/** The same for a pull request the gate merged, once it is known whether that held: `held` true or false. */
export function mergedRowOf(decision, held) {
	const cls = countedClassOf(decision);
	if (cls === null || typeof decision?.record !== "string" || decision.outcome !== "merged" || typeof held !== "boolean") return null;
	return { digest: decision.record, cls, row: { run: decision.runId, at: decision.at, same: held, merged: true, ...changeOf(decision) } };
}

/** `store` is merge-gate-store.mjs's, `entries()` the triggers file's entries as they stand, `keyOf(entry, index)` an entry's journal. */
export function makeMergeBar({ store, entries, keyOf = journalKeyOf }) {
	let adopted = null;
	/** Once a deployment: mark every grant whose newest decision was made in merge mode, and that still asks for it. A failure is tried again. */
	const adopt = () => {
		adopted ??= (async () => {
			if (await store.barStarted()) return;
			const now = entries();
			const newest = new Map();
			for (const [index, entry] of now.entries()) {
				if (entry?.run?.mergeGrant === undefined) continue;
				for (const d of (await store.journal(keyOf(entry, index))).decisions) if (d.mode !== null && typeof d.digest === "string" && !(newest.get(d.digest)?.at >= d.at)) newest.set(d.digest, d);
			}
			await store.startBar(now.filter((entry) => grantMerges(entry?.run?.mergeGrant) && newest.get(mergeGrantDigest(entry))?.mode === "merge").map(grantRecordDigest));
		})().catch((error) => { adopted = null; throw error; });
		return adopted;
	};
	return {
		adopt,
		/**
		 * The mode a change of `cls` is judged in now: `{ mode, bar }`, `bar` `not-met` where the file asks for merging and the class may not yet.
		 * A store that cannot be read throws, so the look is tried again and nothing is merged on a guess.
		 */
		async modeOf(entry, cls) {
			const grant = entry.run.mergeGrant;
			const digest = grantRecordDigest(entry);
			if (!grantMerges(grant)) {
				// Back in shadow, in whatever way that was written: a grant from before the bar is one no longer.
				if (await store.fromBefore(digest)) await store.endBefore(digest);
				return { mode: "shadow" };
			}
			if (classMode(grant, cls) !== "merge") return { mode: "shadow" };
			await adopt();
			if (await store.fromBefore(digest)) return { mode: "merge" };
			return shadowBar(await store.comparedOf(digest, cls)).met ? { mode: "merge" } : { mode: "shadow", bar: "not-met" };
		},
	};
}

/** The journal of a file's entry, as `gateTriggerKey` names a run's: a schedule by its id, every other by its row. */
export const journalKeyOf = (entry, index) => (entry?.on?.type === "cron" ? `cron:${entry.on.id}` : `rule:${index}`);
