/**
 * THE ONE FILE THAT MERGES ON GITLAB (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * GitLab's counterpart of merge-gate-github.mjs, held to the same terms: the `no automatic merge` scan exempts this file
 * by name, only start.mjs imports it, and it is asked only after every condition of a grant in `merge` mode held for the
 * exact head commit. `request` is signed by the MERGE IDENTITY, `GITLAB_MERGE_TOKEN`: a second GitLab account, never the
 * jobs'. Its 200, 401, 405, 409 and 422 were measured on GitLab CE 19.6.2 on 2026-12-27 (issue #1250,
 * worker/test/fixtures/merge-lab/gitlab.json); 403, 406 and an answer that never came are GitLab's documentation's and care's.
 *
 * What it does, in order, and nothing else:
 *   1. reads the merge request as it stands: still open, not a draft, at the head the gate judged and into the branch it judged
 *      (`base`), and the stop read again here, right before anything is written;
 *   2. approves THAT commit (`POST .../approve` with `sha`, 409 once the head moved). GitLab Free keeps an approval over a push,
 *      and answers 401 to a second one of the same account, so an older approval of its own is taken back first and the head is
 *      approved anew;
 *   3. merges with `sha` set to that commit (`PUT .../merge`), so a push in between is refused by GitLab itself (409). A grant
 *      that names no method squashes where GitLab says it would (`squash_on_merge`): a project that always squashes answers 422
 *      to a merge that asks for none. A grant naming `rebase` is left for a person: GitLab rebases in a call of its own, which
 *      this file does not make.
 * GitLab has one 405 for every refusal, and gives it too in the second or so after main or the branch moved, while it works out
 * whether the merge request can merge. Only the merge request's `detailed_merge_status` tells them apart, so after a 405 this waits
 * and reads it: while it says GitLab is still checking, or can merge now, and the head, the branch it goes into and the stop are still
 * as in step 1, the merge is asked again, up to `GITLAB_MERGE_TRIES` times.
 * Any other refusal (401, 403, 405, 406, 422) is `merge-refused`, a moved head `head-moved`, another branch
 * `not-job-pull-request`, and anything else `unknown`. An answer that never came says nothing of what GitLab did: the merge request is
 * read once more, and one merged at this head is a merge.
 * An approval the merge did not follow is taken back at once (`POST .../unapprove`), also one whose answer never came; `approval`
 * says whether that worked. THE ONE GAP: GitLab's merge names the commit and not the branch it goes into, so a target changed between
 * the last read and the merge is not refused. It never throws, and each call has its own deadline.
 */
import { makeGitLabRequest } from "./merge-gate-gitlab-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;
/** How often a merge GitLab was not ready to answer is asked again, and how long between. */
export const GITLAB_MERGE_TRIES = 4;
export const GITLAB_MERGE_WAIT_MS = 3_000;
/** The words after a 405 on which the merge is asked again: GitLab does not know yet whether it can merge, or knows by now that it can. */
const ASK_AGAIN = Object.freeze(["unchecked", "checking", "preparing", "approvals_syncing", "mergeable"]);

/** The merge identity's request for one GitLab: what start.mjs hands the gate as `access.request`. */
export const gitlabMergeRequest = ({ apiUrl, token, fetchFn = fetch }) => makeGitLabRequest({ apiUrl, token, fetchFn, timeoutMs: MERGE_MS });

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. `base` the branch the gate judged. */
export async function mergeGrantedGitLabMergeRequest({ request, repo, number, head, base, method = null, stopped = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (typeof request !== "function" || typeof repo !== "string" || repo === "" || !Number.isSafeInteger(number) || !SHA.test(head ?? "") || typeof base !== "string" || base === "") return { merged: false, reason: "unknown" };
	if (method !== null && method !== "merge" && method !== "squash") return { merged: false, reason: "unknown" };
	const mr = `/projects/${encodeURIComponent(repo)}/merge_requests/${number}`;
	const now = await look();
	if (now === null) return { merged: false, reason: "unknown" };
	if (movedOf(now) !== null) return { merged: false, reason: movedOf(now) };
	if (now.draft === true || now.work_in_progress === true) return { merged: false, reason: "draft" };
	const squash = method === null ? now.squash_on_merge === true : method === "squash";
	if (!(await mayGoOn())) return { merged: false, reason: "stop-switch" };
	let olderUnclear = false;
	try {
		await approve();
	} catch (error) {
		// A clear no leaves no approval of this head. Without an answer GitLab may have taken it, and the Free tier keeps one over any later push.
		return { merged: false, reason: refusalOf(error), approval: saidNo(error) && !olderUnclear ? "none" : await takeBack() };
	}
	let refused = "unknown";
	for (let attempt = 1; ; attempt += 1) {
		let error = null;
		try {
			const data = await request("PUT", `${mr}/merge`, { sha: head, squash, should_remove_source_branch: false });
			if (data?.state === "merged") return { merged: true, mergeCommit: mergeCommitOf(data) };
		} catch (thrown) {
			error = thrown;
		}
		refused = refusalOf(error);
		if (!saidNo(error)) {
			const after = await settled();
			if (after?.state === "merged" && after.sha === head && after.target_branch === base) return { merged: true, mergeCommit: mergeCommitOf(after) };
			break;
		}
		if (error.status !== 405 || attempt === GITLAB_MERGE_TRIES) break;
		await wait(GITLAB_MERGE_WAIT_MS);
		const at = await look();
		if (at === null) break;
		if (movedOf(at) !== null) { refused = movedOf(at); break; }
		if (!ASK_AGAIN.includes(at.detailed_merge_status)) break;
		if (!(await mayGoOn())) { refused = "stop-switch"; break; }
	}
	return { merged: false, reason: refused, approval: await takeBack() };

	/** The merge request as it stands, or null where it did not read. */
	async function look() {
		try { return (await request("GET", mr)) ?? null; } catch { return null; }
	}

	/** Why it is no longer what the gate judged, or null: closed or merged, at another head, or into another branch. */
	function movedOf(at) {
		if (at.state !== "opened") return "no-pull-request";
		if (at.sha !== head) return "head-moved";
		return at.target_branch === base ? null : "not-job-pull-request";
	}

	/** What became of a merge that gave no clear answer: GitLab says `locked` while it still works on one. */
	async function settled() {
		let at = await look();
		for (let again = 1; at?.state === "locked" && again < GITLAB_MERGE_TRIES; again += 1) {
			await wait(GITLAB_MERGE_WAIT_MS);
			at = await look();
		}
		return at;
	}

	/** The stop, and all else the gate holds a merge back for: anything but a clear "not stopped" ends it. */
	async function mayGoOn() {
		try { return (await stopped()) === false; } catch { return false; }
	}

	/** Take back an approval the merge did not follow: `dismissed`, `none` where there is none to take back (404), or `standing`. */
	async function takeBack() {
		try { await request("POST", `${mr}/unapprove`); return "dismissed"; } catch (error) { return error?.status === 404 ? "none" : "standing"; }
	}

	/** The head, approved by this account now: an approval it gave an earlier head is taken back first. */
	async function approve() {
		try {
			await request("POST", `${mr}/approve`, { sha: head });
		} catch (error) {
			if (error?.status !== 401) throw error;
			// 401 is also an account that may not approve: then there is nothing to take back, and the first refusal stands.
			// Without an answer to that, an older one may stand.
			try { await request("POST", `${mr}/unapprove`); } catch (older) { olderUnclear = !saidNo(older); throw error; }
			await request("POST", `${mr}/approve`, { sha: head });
		}
	}
}

/** Whether GitLab clearly said no: an answer that never came, or one of its own faults, says nothing of what it did. */
const saidNo = (error) => error?.status >= 400 && error.status < 500 && error.status !== 408;

/** The commit the default branch stands at after the merge: a merge commit, else the squashed one, else (a fast-forward) the head. */
const mergeCommitOf = (data) => [data.merge_commit_sha, data.squash_commit_sha, data.sha].find((sha) => SHA.test(sha ?? "")) ?? null;

/** GitLab's refusal as the gate's word: a moved head, the branch's rules saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if ([401, 403, 405, 406, 422].includes(error?.status)) return "merge-refused";
	return "unknown";
}
