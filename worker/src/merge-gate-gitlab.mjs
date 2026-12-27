/**
 * THE ONE FILE THAT MERGES ON GITLAB (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * GitLab's counterpart of merge-gate-github.mjs, held to the same terms: the `no automatic merge` scan exempts this file
 * by name, only start.mjs imports it, and it is asked only after every condition of a grant in `merge` mode held for the
 * exact head commit. `request` is signed by the MERGE IDENTITY, `GITLAB_MERGE_TOKEN`: a second GitLab account, never the
 * jobs'. Every answer named here was measured on GitLab CE 19.6.2 on 2026-12-27 (issue #1250, worker/test/fixtures/merge-lab/gitlab.json).
 *
 * What it does, in order, and nothing else:
 *   1. reads the merge request as it stands: still open, not a draft, at the head the gate judged, and the stop read
 *      again here, right before anything is written;
 *   2. approves THAT commit (`POST .../approve` with `sha`, 409 once the head moved). GitLab Free keeps an approval over a push,
 *      and answers 401 to a second one of the same account, so an older approval of its own is taken back first and the head is
 *      approved anew;
 *   3. merges with `sha` set to that commit (`PUT .../merge`), so a push in between is refused by GitLab itself (409). A grant
 *      that names no method squashes where GitLab says it would (`squash_on_merge`): a project that always squashes answers 422
 *      to a merge that asks for none. A grant naming `rebase` is left for a person: GitLab rebases in a call of its own, which
 *      this file does not make.
 * GitLab has one 405 for every refusal, and gives it too in the second or so after main or the branch moved, while it works out
 * whether the merge request can merge. Only the merge request's `detailed_merge_status` tells them apart, so after a 405 it is
 * read: while it says GitLab is still checking, the merge is asked again, up to `GITLAB_MERGE_TRIES` times.
 * Any other refusal (401, 403, 405, 406, 422) is `merge-refused`, a moved head `head-moved`, and anything else `unknown`.
 * An approval the merge did not follow is taken back at once (`POST .../unapprove`); `approval` says whether that
 * worked. It never throws, and each call has its own deadline.
 */
import { makeGitLabRequest } from "./merge-gate-gitlab-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;
/** How often a merge GitLab was not ready to answer is asked again, and how long between. */
export const GITLAB_MERGE_TRIES = 4;
export const GITLAB_MERGE_WAIT_MS = 3_000;
/** The words in which GitLab says it does not know yet whether a merge request can merge. */
const CHECKING = Object.freeze(["unchecked", "checking", "preparing", "approvals_syncing"]);

/** The merge identity's request for one GitLab: what start.mjs hands the gate as `access.request`. */
export const gitlabMergeRequest = ({ apiUrl, token, fetchFn = fetch }) => makeGitLabRequest({ apiUrl, token, fetchFn, timeoutMs: MERGE_MS });

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. */
export async function mergeGrantedGitLabMergeRequest({ request, repo, number, head, method = null, stopped = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (typeof request !== "function" || typeof repo !== "string" || repo === "" || !Number.isSafeInteger(number) || !SHA.test(head ?? "")) return { merged: false, reason: "unknown" };
	if (method !== null && method !== "merge" && method !== "squash") return { merged: false, reason: "unknown" };
	const mr = `/projects/${encodeURIComponent(repo)}/merge_requests/${number}`;
	let now;
	try {
		now = await request("GET", mr);
	} catch {
		return { merged: false, reason: "unknown" };
	}
	if (now?.state !== "opened") return { merged: false, reason: "no-pull-request" };
	if (now?.sha !== head) return { merged: false, reason: "head-moved" };
	if (now?.draft === true || now?.work_in_progress === true) return { merged: false, reason: "draft" };
	const squash = method === null ? now?.squash_on_merge === true : method === "squash";
	let stop;
	try { stop = await stopped(); } catch { stop = null; }
	if (stop !== false) return { merged: false, reason: "stop-switch" };
	try {
		await approve();
	} catch (error) {
		return { merged: false, reason: refusalOf(error), approval: "none" };
	}
	let refused = "unknown";
	for (let attempt = 1; attempt <= GITLAB_MERGE_TRIES; attempt += 1) {
		try {
			const data = await request("PUT", `${mr}/merge`, { sha: head, squash, should_remove_source_branch: false });
			if (data?.state === "merged") return { merged: true, mergeCommit: mergeCommitOf(data) };
			refused = "unknown";
			break;
		} catch (error) {
			refused = refusalOf(error);
			if (error?.status !== 405 || attempt === GITLAB_MERGE_TRIES || !(await stillChecking())) break;
			await wait(GITLAB_MERGE_WAIT_MS);
		}
	}
	let approval;
	try {
		await request("POST", `${mr}/unapprove`);
		approval = "dismissed";
	} catch {
		approval = "standing";
	}
	return { merged: false, reason: refused, approval };

	/** The head, approved by this account now: an approval it gave an earlier head is taken back first. */
	async function approve() {
		try {
			await request("POST", `${mr}/approve`, { sha: head });
		} catch (error) {
			if (error?.status !== 401) throw error;
			// 401 is also an account that may not approve: then there is nothing to take back, and the first refusal stands.
			try { await request("POST", `${mr}/unapprove`); } catch { throw error; }
			await request("POST", `${mr}/approve`, { sha: head });
		}
	}

	/** Whether the 405 was GitLab still working it out, at the same head. A read that fails is not. */
	async function stillChecking() {
		try {
			const at = await request("GET", mr);
			return at?.state === "opened" && at?.sha === head && CHECKING.includes(at?.detailed_merge_status);
		} catch {
			return false;
		}
	}
}

/** The commit the default branch stands at after the merge: a merge commit, else the squashed one, else (a fast-forward) the head. */
const mergeCommitOf = (data) => [data.merge_commit_sha, data.squash_commit_sha, data.sha].find((sha) => SHA.test(sha ?? "")) ?? null;

/** GitLab's refusal as the gate's word: a moved head, the branch's rules saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if ([401, 403, 405, 406, 422].includes(error?.status)) return "merge-refused";
	return "unknown";
}
