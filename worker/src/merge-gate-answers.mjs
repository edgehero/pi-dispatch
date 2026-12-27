/**
 * What the merging files of GitHub and Forgejo do with an answer that never came (issue #1665), written once: both forges say how a pull
 * request and its reviews stand in the same shape. This module calls no forge itself. Each merging file hands in its own reads and its own way to
 * take an approval back, so the `no automatic merge` scan covers this file as any other.
 *
 * Only a clear no (`saidNo`) says that nothing happened. After anything else (a timeout, a dropped connection, a 5xx) the forge may have
 * done what it was asked, or may still be doing it, so it is read a bounded number of times, a wait apart. Nothing is asked of it twice.
 */
const SHA = /^[0-9a-f]{40}$/;
/** How often the forge is read after an answer that never came, and how long between. */
export const SETTLE_LOOKS = 3;
export const SETTLE_WAIT_MS = 3_000;

/** Whether a forge clearly said no: an answer that never came, or one of its own faults, says nothing of what it did. */
export const saidNo = (error) => error?.status >= 400 && error.status < 500 && error.status !== 408;

/**
 * What became of a merge without a clear answer: `{ merged: true, mergeCommit }` where the pull request is merged at the judged head and into
 * the judged branch, else null. `look()` reads the pull request; one that does not read is read again.
 */
export async function mergedAfterAll({ look, head, base, wait }) {
	for (let n = 1; ; n += 1) {
		let at = null;
		try { at = await look(); } catch { /* not read: the next look may */ }
		if (at?.merged === true) return at.head?.sha === head && at.base?.ref === base ? { merged: true, mergeCommit: SHA.test(at.merge_commit_sha ?? "") ? at.merge_commit_sha : null } : null;
		if (n === SETTLE_LOOKS) return null;
		await wait(SETTLE_WAIT_MS);
	}
}

/**
 * Take back an approval without a clear answer, where it stands: `dismissed`, `none` where the whole list of reviews does not hold it, or
 * `standing`, also where that could not be read, so a person looks. `list()` answers every review of the pull request, or null where it is not
 * whole; `dismiss(id)` answers `dismissed` or `standing`. Only this account's own (`self`, its user id) approval of this head with this
 * gate's fixed words (`body`) is touched: one a person gave stays.
 */
export async function takeBackOwn({ list, dismiss, self, head, body, wait }) {
	if (!Number.isSafeInteger(self)) return "standing";
	for (let n = 1; ; n += 1) {
		let all = null;
		try { all = await list(); } catch { /* not read: the next look may */ }
		const own = (all ?? []).filter((r) => r?.user?.id === self && r.commit_id === head && r.state === "APPROVED" && r.dismissed !== true && r.body === body);
		if (own.length > 0) {
			const said = [];
			for (const review of own) said.push(await dismiss(review.id));
			return said.every((word) => word === "dismissed") ? "dismissed" : "standing";
		}
		if (n === SETTLE_LOOKS) return all === null ? "standing" : "none";
		await wait(SETTLE_WAIT_MS);
	}
}
