/**
 * A job's forge tokens end with it (issue #1311, `DES-FORGE-TOKEN-END`): every GitHub App installation token one attempt
 * was handed, the first and each renewal, is revoked when the attempt ends, and when its sandbox goes to wait on a
 * question. A token somebody copied out of the job is dead then, and not an hour later.
 *
 * Only what the worker minted for this attempt. A PAT, a `gh` login and a GitLab, Forgejo or Azure token are the
 * operator's own and outlive every job: `not-revocable`. Comments, checks and merges are written with tokens of their
 * own, minted apart from the job's, so ending the job's takes nothing from them.
 *
 * NOTHING HERE HOLDS UP A JOB'S END OR CHANGES IT. A revocation is bounded (FORGE_TOKEN_REVOKE_MS), never throws, and
 * one that failed is recorded as such: that token then dies on its own hour, as every token did before.
 */

/** How long a job's end waits for its tokens to be revoked, all of them at once. */
export const FORGE_TOKEN_REVOKE_MS = 2_000;

/**
 * How a job's forge tokens ended, as its record says it: GitHub took the revocation; it no longer took the token (revoked
 * already, or run out), which is as dead; no answer that says either; or a token pi-dispatch did not mint.
 */
export const FORGE_TOKEN_ENDS = Object.freeze(["revoked", "rejected", "revoke-failed", "not-revocable"]);

/**
 * One attempt's forge tokens.
 *
 *   - `revoke(token)`   resolves `{ ok, status }` (`revokeInstallationToken`), or null for a token that is not pi-dispatch's
 *     to revoke. Without one, nothing is kept, revoked or recorded.
 *   - `hold(token, expiresAt)` keeps a token the attempt was handed.
 *   - `renewing(mint)`  wraps the mint of a renewal: `{ token, expiresAt }`, held as it arrives. One that arrives after the
 *     attempt ended, or after a pause that began meanwhile, is revoked at once and refused, since nothing would end it.
 *   - `release()`       revokes every token held now. The attempt goes on, with a new one: for a pause.
 *   - `end()`           the same for good, and waits for a `release()` still under way. Resolves the record's word, or null.
 *   - `word`            that word so far.
 */
export function makeForgeTokens({ revoke = null, now = () => Date.now(), boundMs = FORGE_TOKEN_REVOKE_MS, log = () => {} } = {}) {
	const held = new Map();
	const seen = new Set();
	let ended = false;
	let round = 0;
	let releasing = Promise.resolve();

	const revokeOne = async (token) => {
		let timer;
		const late = new Promise((resolve) => (timer = setTimeout(() => resolve({ ok: false, why: "timeout" }), boundMs)));
		const answer = await Promise.race([Promise.resolve().then(() => revoke(token)).catch(() => ({ ok: false, why: "failed" })), late]);
		clearTimeout(timer);
		if (answer === null) {
			held.delete(token);
			return seen.add("not-revocable");
		}
		if (answer?.ok === true) {
			held.delete(token);
			return seen.add(answer.status === 401 ? "rejected" : "revoked");
		}
		// Kept, so the attempt's end asks once more for one that a pause could not revoke.
		log("forge_token_revoke_failed", { status: Number.isInteger(answer?.status) ? answer.status : null, ...(typeof answer?.why === "string" ? { reason: answer.why } : {}) });
	};
	const release = () => {
		round += 1;
		// The ones held at this moment: a thaw may mint the next one before the slowest of these is answered.
		return (releasing = Promise.all([releasing, ...[...held.keys()].map(revokeOne)]).then(() => {}));
	};
	const hold = (token, expiresAt = null) => {
		if (revoke === null || typeof token !== "string" || token.trim() === "") return;
		// A run of days renews its token many times over: one that ran out has nothing left to revoke.
		for (const [old, ends] of held) if (ends !== null && ends <= now()) held.delete(old);
		held.set(token, Number.isSafeInteger(expiresAt) ? expiresAt : null);
	};
	const word = () => (ended && held.size > 0 ? "revoke-failed" : (["revoked", "rejected", "not-revocable"].find((end) => seen.has(end)) ?? null));
	return {
		hold,
		renewing: (mint) => async (...args) => {
			const from = round;
			const minted = await mint(...args);
			hold(minted?.token, minted?.expiresAt);
			if (from === round) return minted;
			if (held.has(minted?.token)) await revokeOne(minted.token);
			throw new Error("the forge token was renewed after its job stopped using it");
		},
		release,
		async end() {
			if (!ended) {
				ended = true;
				await release();
			} else await releasing;
			return word();
		},
		get word() {
			return word();
		},
	};
}
