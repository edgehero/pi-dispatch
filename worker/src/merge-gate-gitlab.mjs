/**
 * THE ONE FILE THAT MERGES ON GITLAB (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * GitLab's counterpart of merge-gate-github.mjs, held to the same terms: the `no automatic merge` scan exempts this file
 * by name, only start.mjs imports it, and it is asked only after every condition of a grant in `merge` mode held for the
 * exact head commit. BUILT, NOT YET OFFERED: the loader refuses merge mode on a GitLab trigger until this file's calls
 * have been checked against a live GitLab (#1250), so today nothing reaches it. It follows GitLab's documented API v4.
 *
 * What it does, in order, and nothing else:
 *   1. reads the merge request as it stands: still open, not a draft, at the head the gate judged, and the stop read
 *      again here, right before anything is written;
 *   2. approves THAT commit (`POST .../approve` with `sha`, refused by GitLab once the head moved);
 *   3. merges with `sha` set to that commit (`PUT .../merge`), so a push in between is refused by GitLab itself (409),
 *      squashing only where the grant says `squash`. A grant naming `rebase` is left for a person: GitLab rebases in a
 *      call of its own, which this file does not make.
 * Any other refusal (401, 403, 405, 406, 422) is `merge-refused`, a moved head `head-moved`, and anything else `unknown`.
 * An approval the merge did not follow is taken back at once (`POST .../unapprove`); `approval` says whether that
 * worked. It never retries, never throws, and each call has its own deadline.
 */
import { makeGitLabRequest } from "./merge-gate-gitlab-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;

/** The merge identity's request for one GitLab: what start.mjs will hand the gate as `access.request` (#1250). */
export const gitlabMergeRequest = ({ apiUrl, token, fetchFn = fetch }) => makeGitLabRequest({ apiUrl, token, fetchFn, timeoutMs: MERGE_MS });

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. */
export async function mergeGrantedGitLabMergeRequest({ request, repo, number, head, method = null, stopped = () => true }) {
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
	let stop;
	try { stop = await stopped(); } catch { stop = null; }
	if (stop !== false) return { merged: false, reason: "stop-switch" };
	try {
		await request("POST", `${mr}/approve`, { sha: head });
	} catch (error) {
		return { merged: false, reason: refusalOf(error), approval: "none" };
	}
	let refused;
	try {
		const data = await request("PUT", `${mr}/merge`, { sha: head, squash: method === "squash", should_remove_source_branch: false });
		if (data?.state === "merged") {
			const commit = [data.merge_commit_sha, data.squash_commit_sha].find((sha) => SHA.test(sha ?? "")) ?? null;
			return { merged: true, mergeCommit: commit };
		}
		refused = "unknown";
	} catch (error) {
		refused = refusalOf(error);
	}
	let approval;
	try {
		await request("POST", `${mr}/unapprove`);
		approval = "dismissed";
	} catch {
		approval = "standing";
	}
	return { merged: false, reason: refused, approval };
}

/** GitLab's refusal as the gate's word: a moved head, the branch's rules saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if ([401, 403, 405, 406, 422].includes(error?.status)) return "merge-refused";
	return "unknown";
}
