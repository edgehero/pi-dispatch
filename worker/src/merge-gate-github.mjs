/**
 * THE ONE FILE THAT MERGES (issue #834, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * The `no automatic merge` scan exempts this file by name and nothing else, and only start.mjs imports it, to hand the
 * gate its one way to merge (worker/test/no-automatic-merge.test.mjs proves both). Everything that decides whether to
 * merge is the gate's (merge-gate.mjs): this file is asked only after every condition of a grant in `merge` mode held for
 * the exact head commit, and it is handed a request signed by the MERGE IDENTITY, a second GitHub App the worker alone
 * holds. A job never holds it, and the jobs' own App cannot approve.
 *
 * What it does, in order, and nothing else:
 *   1. reads the pull request as it stands: still open, not a draft, at the head the gate judged, and the deployment's
 *      switch still off (read again here, right before anything is written);
 *   2. approves THAT commit (`commit_id`), the one approving review a ready branch requires and the jobs' App never gives;
 *   3. merges with `sha` set to that commit, so a push in between is refused by GitHub itself (409), and with the grant's
 *      method or the repository's default.
 * The branch's protection still decides: a refusal (405, 422, 403) is `merge-refused`, a moved head `head-moved`, and any
 * other answer `unknown`, each leaving the pull request for a person. An answer that never came says nothing of what GitHub did (issue
 * #1665, merge-gate-answers.mjs): after a merge the pull request is read again, and one merged at this head and into this branch is a merge;
 * after an approval this identity's own (`self`) is looked for in the reviews and dismissed. An approval the merge did not follow is DISMISSED
 * at once, so the pull request is never left carrying the one approving review its branch requires for anyone with
 * write access to use; `approval` says whether that worked (`dismissed`, or `standing` when GitHub refused it too). It
 * asks for no approval or merge twice and never throws; the gate marks the merge attempted before calling here, and reads the pull request's
 * state on any later look rather than calling again. Each call has its own deadline.
 */
import { mergedAfterAll, saidNo, takeBackOwn } from "./merge-gate-answers.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;
/** How many reviews a page holds, and how many pages are read for an approval whose answer never came; more is a list that is not whole. */
const PAGE = 100;
export const GITHUB_REVIEW_PAGES = 10;
const METHODS = Object.freeze(["merge", "squash", "rebase"]);

/** The approval's fixed words: no text of the pull request, the run or a model. */
export const MERGE_APPROVAL_BODY = "Approved by the pi-dispatch merge gate: every condition of this trigger's merge grant held at this commit.";

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. `self` the merge identity's user id. */
export async function mergeGrantedPullRequest({ request, self = null, repo, number, head, base, method = null, stopped = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (typeof request !== "function" || !/^[^/\s]+\/[^/\s]+$/.test(String(repo)) || !Number.isSafeInteger(number) || !SHA.test(head ?? "") || typeof base !== "string" || base === "") return { merged: false, reason: "unknown" };
	if (method !== null && !METHODS.includes(method)) return { merged: false, reason: "unknown" };
	const [owner, name] = String(repo).split("/");
	const bounded = () => ({ request: { signal: AbortSignal.timeout(MERGE_MS) } });
	const where = { owner, repo: name, pull_number: number };
	const look = async () => (await request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { ...where, ...bounded() })).data;
	let pr;
	try {
		pr = await look();
	} catch {
		return { merged: false, reason: "unknown" };
	}
	if (pr?.state !== "open" || pr?.merged === true) return { merged: false, reason: "no-pull-request" };
	if (pr?.head?.sha !== head) return { merged: false, reason: "head-moved" };
	if (pr?.base?.ref !== base) return { merged: false, reason: "not-job-pull-request" };
	if (pr?.draft === true) return { merged: false, reason: "draft" };
	let stop;
	try { stop = await stopped(); } catch { stop = null; }
	if (stop !== false) return { merged: false, reason: "stop-switch" };
	let review;
	try {
		({ data: review } = await request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { ...where, commit_id: head, event: "APPROVE", body: MERGE_APPROVAL_BODY, ...bounded() }));
	} catch (error) {
		return { merged: false, reason: refusalOf(error), approval: saidNo(error) ? "none" : await takeBack() };
	}
	let refused;
	let clear = false;
	try {
		const { data } = await request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge", { ...where, sha: head, ...(method !== null && { merge_method: method }), ...bounded() });
		if (data?.merged === true && SHA.test(data?.sha ?? "")) return { merged: true, mergeCommit: data.sha };
		refused = "unknown";
	} catch (error) {
		refused = refusalOf(error);
		clear = saidNo(error);
	}
	const after = clear ? null : await mergedAfterAll({ look, head, base, wait });
	return after ?? { merged: false, reason: refused, approval: Number.isSafeInteger(review?.id) ? await dismiss(review.id) : await takeBack() };

	/** Take back an approval that has no id here: its answer never came, or was cut off. */
	function takeBack() {
		return takeBackOwn({ list: reviews, dismiss, self, head, body: MERGE_APPROVAL_BODY, wait });
	}

	/** Every review of the pull request, or null where there are more than are read. */
	async function reviews() {
		const all = [];
		for (let page = 1; page <= GITHUB_REVIEW_PAGES; page += 1) {
			const { data } = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { ...where, per_page: PAGE, page, ...bounded() });
			if (!Array.isArray(data)) return null;
			all.push(...data);
			if (data.length < PAGE) return all;
		}
		return null;
	}

	/** Take back an approval the merge did not follow: `dismissed`, or `standing` when GitHub would not. */
	async function dismiss(reviewId) {
		try {
			await request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}/dismissals", { ...where, review_id: reviewId, message: MERGE_DISMISS_MESSAGE, event: "DISMISS", ...bounded() });
			return "dismissed";
		} catch {
			return "standing";
		}
	}
}

/** The dismissal's fixed words. */
export const MERGE_DISMISS_MESSAGE = "The pi-dispatch merge gate could not merge at this commit, so its approval is taken back.";

/** GitHub's refusal as the gate's word: a moved head, the branch's protection saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if (error?.status === 405 || error?.status === 422 || error?.status === 403) return "merge-refused";
	return "unknown";
}
