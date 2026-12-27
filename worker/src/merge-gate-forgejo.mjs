/**
 * THE ONE FILE THAT MERGES ON FORGEJO (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * Forgejo's counterpart of merge-gate-github.mjs, and held to the same terms: the `no automatic merge` scan exempts this
 * file by name, only start.mjs imports it, and it is asked only after every condition of a grant in `merge` mode held
 * for the exact head commit. `request` is signed by the MERGE IDENTITY, `FORGEJO_MERGE_TOKEN`: a second Forgejo account,
 * an admin of the repository, whose token the worker alone holds. A job never holds it, and the jobs' account cannot
 * approve its own pull request (Forgejo answers 422).
 *
 * What it does, in order, and nothing else (each answer as measured on Forgejo 14.0.5):
 *   1. reads the pull request as it stands: still open, not a draft, at the head and into the branch (`base`) the gate
 *      judged, and the stop read again here, right before anything is written;
 *   2. approves THAT commit (`event: "APPROVED"`, `commit_id`), the one approving review a ready branch requires;
 *   3. merges with `head_commit_id` set to that commit, so a push in between is refused by Forgejo itself (409 "head out
 *      of date"), with the grant's method or the repository's `default_merge_style`. It never asks Forgejo to force a
 *      merge: an admin's merge still waits on the branch's approvals and checks (405).
 * Forgejo answers 405 "Please try again later" while it still checks whether the pull request can merge: that one
 * answer is asked again, a few seconds apart, a bounded number of times, and the pull request and the stop are read before each. Any other refusal (405, 422, 403) is
 * `merge-refused`, a moved head `head-moved`, and anything else `unknown`. An answer that never came says nothing of what Forgejo did
 * (issue #1665, merge-gate-answers.mjs): after a merge the pull request is read again, and one merged at this head and into this branch is a
 * merge; after an approval this account's own (`self`) is looked for in the reviews and dismissed. An approval the merge did not follow is
 * DISMISSED at once; `approval` says whether that worked. It never throws, and each call has its own deadline.
 */
import { mergedAfterAll, saidNo, takeBackOwn } from "./merge-gate-answers.mjs";
import { makeForgejoRequest } from "./merge-gate-forgejo-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;
/** How many reviews a page holds, and how many pages are read for an approval whose answer never came; more is a list that is not whole. */
const PAGE = 50;
export const FORGEJO_REVIEWS_READ_PAGES = 20;
/** The grant's methods as Forgejo's `Do`, and the repository defaults it may name (never `manually-merged`). */
const METHODS = Object.freeze({ merge: "merge", squash: "squash", rebase: "rebase" });
const DEFAULT_STYLES = Object.freeze(["merge", "rebase", "rebase-merge", "squash", "fast-forward-only"]);
/** How often a "try again later" is asked again, and how long between. */
export const FORGEJO_MERGE_TRIES = 4;
export const FORGEJO_MERGE_WAIT_MS = 3_000;

/** The approval's and the dismissal's fixed words: no text of the pull request, the run or a model. */
export const FORGEJO_APPROVAL_BODY = "Approved by the pi-dispatch merge gate: every condition of this trigger's merge grant held at this commit.";
export const FORGEJO_DISMISS_MESSAGE = "The pi-dispatch merge gate could not merge at this commit, so its approval is taken back.";

/** The merge identity's request for one Forgejo instance: what start.mjs hands the gate as `access.request`. */
export const forgejoMergeRequest = ({ apiUrl, token, fetchFn = fetch }) => makeForgejoRequest({ apiUrl, token, fetchFn, timeoutMs: MERGE_MS });

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. `self` the merge identity's user id. */
export async function mergeGrantedForgejoPullRequest({ request, self = null, repo, number, head, base, method = null, stopped = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (typeof request !== "function" || !/^[^/\s]+\/[^/\s]+$/.test(String(repo)) || !Number.isSafeInteger(number) || !SHA.test(head ?? "") || typeof base !== "string" || base === "") return { merged: false, reason: "unknown" };
	if (method !== null && !Object.hasOwn(METHODS, method)) return { merged: false, reason: "unknown" };
	const [owner, name] = String(repo).split("/");
	const where = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
	const pull = `${where}/pulls/${number}`;
	const before = await notAsJudged();
	if (before !== null) return { merged: false, reason: before };
	let style = method === null ? null : METHODS[method];
	if (style === null) {
		try {
			const data = await request("GET", where);
			style = DEFAULT_STYLES.includes(data?.default_merge_style) ? data.default_merge_style : null;
		} catch {
			style = null;
		}
		if (style === null) return { merged: false, reason: "unknown" };
	}
	if (!(await mayGoOn())) return { merged: false, reason: "stop-switch" };
	let review;
	try {
		review = await request("POST", `${pull}/reviews`, { event: "APPROVED", commit_id: head, body: FORGEJO_APPROVAL_BODY });
	} catch (error) {
		return { merged: false, reason: refusalOf(error), approval: saidNo(error) ? "none" : await takeBack() };
	}
	let refused = "unknown";
	for (let attempt = 1; attempt <= FORGEJO_MERGE_TRIES; attempt += 1) {
		try {
			await request("POST", `${pull}/merge`, { Do: style, head_commit_id: head });
			return { merged: true, mergeCommit: await mergeCommitOf() };
		} catch (error) {
			refused = refusalOf(error);
			if (!saidNo(error)) {
				const after = await mergedAfterAll({ look: () => request("GET", pull), head, base, wait });
				if (after !== null) return after;
				break;
			}
			if (error?.status !== 405 || error?.tryLater !== true || attempt === FORGEJO_MERGE_TRIES) break;
			await wait(FORGEJO_MERGE_WAIT_MS);
			const now = await notAsJudged();
			if (now !== null) { refused = now; break; }
			if (!(await mayGoOn())) { refused = "stop-switch"; break; }
		}
	}
	return { merged: false, reason: refused, approval: Number.isSafeInteger(review?.id) ? await dismiss(review.id) : await takeBack() };

	/** Why the pull request is not as the gate judged it, or null: closed, at another head, into another branch, a draft, or not read. */
	async function notAsJudged() {
		let pr;
		try { pr = await request("GET", pull); } catch { return "unknown"; }
		if (pr?.state !== "open" || pr?.merged === true) return "no-pull-request";
		if (pr?.head?.sha !== head) return "head-moved";
		if (pr?.base?.ref !== base) return "not-job-pull-request";
		return pr?.draft === true ? "draft" : null;
	}

	/** The stop, and all else the gate holds a merge back for: anything but a clear "not stopped" ends it. */
	async function mayGoOn() {
		try { return (await stopped()) === false; } catch { return false; }
	}

	/** The merge commit Forgejo recorded, or null when that read failed (the merge itself happened). */
	async function mergeCommitOf() {
		try {
			const data = await request("GET", pull);
			return data?.merged === true && SHA.test(data?.merge_commit_sha ?? "") ? data.merge_commit_sha : null;
		} catch {
			return null;
		}
	}

	/** Take back an approval that has no id here: its answer never came, or was cut off. */
	function takeBack() {
		return takeBackOwn({ list: reviews, dismiss, self, head, body: FORGEJO_APPROVAL_BODY, wait });
	}

	/** Every review of the pull request, or null where there are more than are read: Forgejo's list ends at an empty page. */
	async function reviews() {
		const all = [];
		for (let page = 1; page <= FORGEJO_REVIEWS_READ_PAGES; page += 1) {
			const data = await request("GET", `${pull}/reviews?limit=${PAGE}&page=${page}`);
			if (!Array.isArray(data)) return null;
			if (data.length === 0) return all;
			all.push(...data);
		}
		return null;
	}

	/** Take back an approval the merge did not follow: `dismissed`, or `standing` when Forgejo would not. */
	async function dismiss(reviewId) {
		try {
			await request("POST", `${pull}/reviews/${reviewId}/dismissals`, { message: FORGEJO_DISMISS_MESSAGE });
			return "dismissed";
		} catch {
			return "standing";
		}
	}
}

/** Forgejo's refusal as the gate's word: a moved head, the branch's protection saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if (error?.status === 405 || error?.status === 422 || error?.status === 403) return "merge-refused";
	return "unknown";
}
