/**
 * What a provider's token answer says beside the tokens (issue #1756): when the sign-in ends, and whose it is. pi's own sign-in code keeps
 * the tokens of an answer and drops the rest, so the transport under it notes these two, and the adapter that got the credential takes
 * them by its access token. By the token, since a sign-in and a renewal of another login may run in one process.
 *
 * Held in memory alone, under a hash of the token, a few at most, and gone once taken. The account's id leaves through `accountMark` only.
 */
import { createHash } from "node:crypto";

const KEPT = 16;
/** No provider's sign-in lasts longer than this: a number past it is no day. */
const LONGEST_S = 400 * 24 * 3600;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const account = (value) => (typeof value === "string" && value.length > 0 && value.length <= 512 ? value : null);

export function makeSignInFacts({ now = () => Date.now() } = {}) {
	const kept = new Map();
	return {
		/** `endsIn` in seconds, as an OAuth answer counts. What is not of its shape is left out, and never fails a sign-in. */
		note(access, { endsIn, accountId } = {}) {
			if (typeof access !== "string" || access === "") return;
			const endsAt = typeof endsIn === "number" && Number.isFinite(endsIn) && endsIn > 0 && endsIn <= LONGEST_S ? Math.floor(now() + endsIn * 1000) : null;
			const id = account(accountId);
			if (endsAt === null && id === null) return;
			kept.set(digest(access), { ...(endsAt === null ? {} : { endsAt }), ...(id === null ? {} : { accountId: id }) });
			while (kept.size > KEPT) kept.delete(kept.keys().next().value);
		},
		/** `{ endsAt?, accountId? }` of the credential with this access token, once. */
		take(access) {
			if (typeof access !== "string") return {};
			const key = digest(access), facts = kept.get(key) ?? {};
			kept.delete(key);
			return facts;
		},
	};
}

/** What a store keeps of an account: a mark that only this login's own store can compare (`hostId` is random and private), never the id. */
export const accountMark = (provider, hostId, accountId) => digest(JSON.stringify(["account", provider, hostId, accountId]));

/** The `sub` of an ID token that pi's code checked, or null. It came straight from the token endpoint over TLS, so it is read as pi reads it. */
export function subjectOf(idToken) {
	try { return account(JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8"))?.sub); } catch { return null; }
}
