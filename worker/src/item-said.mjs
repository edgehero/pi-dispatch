/**
 * What people said on an item (issue #1792, `INT-WORK-SAID`): when it was opened with the first sentence of its text, and
 * who replied with the first sentence of each, for the story a task's own page tells an operator. A task's record knew its
 * runs and its questions alone, so its page began in the middle: with nothing of who asked for it, or what they wanted.
 *
 * READ ON THE LOOK THAT IS MADE ANYWAY (pr-look.mjs). An item's own answer says how many comments it has and when it last
 * changed, so nothing more is read of one nobody wrote on since: on GitHub an unchanged item answers 304 and costs nothing
 * at all. One that answers in full, and one whose comments were refused, are read again after `ITEM_SAID_AGAIN_MS` all the same. *Rejected:* a read as the page opens. A page would wait on a forge, and each view would spend the jobs' budget.
 *
 * OTHER PEOPLE'S WORDS, so they are in neither the record nor its lane facts, as a title is not. They have a key of their
 * own with one reader, an operator's page. The whole text goes through the redactor before anything is cut, so no cut can
 * leave half of a value that it would have taken out. What pi-dispatch writes there itself is left out: a status is no reply,
 * and an answer given on the console has its own line in the story. A forge whose looks read no issue has no key, and a
 * comments list that could not be read is `replies: null`, never an empty list.
 */
import { isOwnComment } from "./own-comments.mjs";
import { ITEM_SAID_REPLIES, ITEM_SAID_VERSION, firstWordsOf, itemSaidOf, itemSaidReader } from "./item-said-kept.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { isTransientStatus, octokitHeaderReader } from "./transient.mjs";
import { WORK_FORGE_ITEM_RE, WORK_PREFIX, workLoginOf, workSaidKey } from "./work-record.mjs";

export { ITEM_SAID_MAX, ITEM_SAID_REPLIES, ITEM_SAID_VERSION, firstWordsOf, itemSaidOf } from "./item-said-kept.mjs";

/** After how long the comments are read again though nothing says that one changed: on Forgejo an edited comment leaves its item as it was. */
export const ITEM_SAID_AGAIN_MS = 6 * 3_600_000;
/** How long the comments may take to read. */
export const ITEM_SAID_READ_MS = 20_000;

/** The trail of an answer given on the console (`answerTrailComment`), whose words are a person's and which the story tells of itself. */
const TRAIL_RE = /^Answered from (?:the operator console by [A-Za-z0-9._-]{1,64}|an operator's \/dispatch panel):\n/;

/** A forge's comments (`commentOf`, oldest first) as `{ replies, more }`: the newest people wrote, and how many older ones there are, pi-dispatch's own among them, null where nobody said. */
export function repliesOf({ comments, older }, { selfId = null, redact = makeRedactor() } = {}) {
	const own = (c) => selfId !== null && String(c.by ?? "").toLowerCase() === String(selfId).toLowerCase() && (isOwnComment(c.body) || TRAIL_RE.test(c.body));
	const theirs = (Array.isArray(comments) ? comments : []).filter((c) => c !== null && typeof c === "object" && typeof c.body === "string" && Number.isFinite(Date.parse(c.at ?? "")) && !own(c));
	const kept = theirs.slice(-ITEM_SAID_REPLIES);
	return {
		replies: kept.map((c) => ({ by: workLoginOf(c.author), at: Date.parse(c.at), say: firstWordsOf(c.body, redact) })),
		more: Number.isSafeInteger(older) ? older + theirs.length - kept.length : null,
	};
}

/**
 * The keys and what fills them. `read({ kind, repo, type, number, signal })` is the worker's item reader (`makeResidentForgeReader`:
 * the item and its newest comments with this worker's own credential). A console only reads the keys, by
 * item-said-kept.mjs, which reaches none of what a comment is told apart with.
 */
export function makeItemSaid({ redis, read = null, prefix = WORK_PREFIX, redact = makeRedactor(), now = Date.now }) {
	const keyOf = (item) => workSaidKey(item, prefix);
	return {
		of: itemSaidReader({ redis, prefix, redact }),
		/**
		 * What a look saw of `item`, `seen` `{ openedAt, stamp }`, null for one that did not change, or "unread" for one the forge did not
		 * show or whose comments it does not count: "ok"; "none" where the next look has to read it in full, since nothing is kept of it as it is now or its comments could not be
		 * read this time; or `{ error }`. `etag` is the item's as the record has it: what is kept says which one it is of, so a look that
		 * stopped halfway, or one an older worker made, is made good by the next. A forge that refuses the list (403, 404) is asked again once
		 * the item changed or some hours went by, and not by every look; one that is busy is asked again. What an item said that is no longer shown is not kept longer.
		 */
		async look({ item, kind, repo, type, number, seen, etag = null, selfId = null }) {
			if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item) || read === null || seen === "unread") return "ok";
			try {
				const kept = itemSaidOf(await redis.get(keyOf(item)), redact);
				// One read on a clock that is ahead of this one is of no known age, so it is read again.
				const age = kept?.readAt ? now() - kept.readAt : -1;
				const fresh = age >= 0 && age < ITEM_SAID_AGAIN_MS;
				if (seen === null && (kept === null || kept.etag !== etag || (kept.replies === null && !fresh))) return "none";
				const same = seen === null || (fresh && kept.stamp !== null && kept.stamp === seen.stamp);
				// A forge may name the same item by another ETag: what is kept is of that one too, and no comment is read for it.
				if (same && kept.etag !== etag) {
					await redis.set(keyOf(item), JSON.stringify({ v: ITEM_SAID_VERSION, ...kept, etag }), "PX", WORK_KEPT_MS);
					return "ok";
				}
				if (same) return Number(await redis.pexpire(keyOf(item), WORK_KEPT_MS)) === 1 ? "ok" : "none";
				let next = { say: kept?.say ?? null, replies: null, more: null };
				try {
					const got = await read({ kind, repo, type, number, signal: AbortSignal.timeout(ITEM_SAID_READ_MS) });
					next = { say: firstWordsOf(got?.body, redact), ...repliesOf(got ?? {}, { selfId, redact }) };
				} catch (error) {
					// A rate limit is a 403 too, and is over in a while: kept as a refusal, the replies would be gone until somebody wrote again.
					if ((error?.status !== 403 && error?.status !== 404) || isTransientStatus(error.status, octokitHeaderReader(error), error?.message)) return "none";
				}
				await redis.set(keyOf(item), JSON.stringify({ v: ITEM_SAID_VERSION, stamp: seen.stamp, etag, readAt: now(), openedAt: seen.openedAt, ...next }), "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
	};
}
