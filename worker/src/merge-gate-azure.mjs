/**
 * THE ONE FILE THAT MERGES ON AZURE DEVOPS (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception).
 *
 * Azure's counterpart of merge-gate-github.mjs, held to the same terms: the `no automatic merge` scan exempts this file
 * by name, only start.mjs imports it, and it is asked only after every condition of a grant in `merge` mode held for the
 * exact head commit. BUILT, NOT YET OFFERED: the loader refuses merge mode on an Azure trigger until this file's calls
 * have been checked against a live Azure DevOps (#1253), so today nothing reaches it. It follows the REST API 7.1.
 *
 * What it does, in order, and nothing else:
 *   1. reads the pull request as it stands: still active, not a draft, at the head the gate judged, and the stop read
 *      again here, right before anything is written;
 *   2. learns its own identity (`connectionData`) and votes 10, approve, as that identity;
 *   3. completes the pull request with `lastMergeSourceCommit` set to that commit, so a push in between is refused by
 *      Azure itself, never bypassing a policy, with the grant's method (`merge` no fast-forward, `squash` or `rebase`).
 * Only a pull request Azure says is `completed` is merged. Azure may answer the completion as queued and finish it
 * after: the pull request is read again a few times, seconds apart, and a completion still queued is `unknown` with its
 * vote left standing, since resetting it could stop a merge Azure is making (#1253 settles this). A refusal (400, 403,
 * 422) is `merge-refused`, 409 a moved head, anything else `unknown`, and a vote a refused completion did not follow is
 * reset to 0 at once; `approval` says whether that worked. It never throws, and each call has its own deadline.
 */
import { azureScope, makeAzureRequest } from "./merge-gate-azure-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MERGE_MS = 30_000;
const STRATEGIES = Object.freeze({ merge: "noFastForward", squash: "squash", rebase: "rebase" });
/** How often, and how far apart, a completion Azure only queued is read again. */
export const AZURE_COMPLETION_LOOKS = 5;
export const AZURE_COMPLETION_WAIT_MS = 2_000;

/** The merge identity's request for one organisation: what start.mjs will hand the gate as `access.request` (#1253). */
export const azureMergeRequest = ({ orgUrl, token, fetchFn = fetch }) => makeAzureRequest({ orgUrl, token, fetchFn, timeoutMs: MERGE_MS });

/** `{ merged: true, mergeCommit }` or `{ merged: false, reason }`, `reason` one of the gate's words. Never throws. */
export async function mergeGrantedAzurePullRequest({ request, repo, number, head, base, method = null, stopped = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const scope = azureScope(repo);
	if (typeof request !== "function" || scope === null || !Number.isSafeInteger(number) || !SHA.test(head ?? "") || typeof base !== "string" || base === "") return { merged: false, reason: "unknown" };
	if (method !== null && !Object.hasOwn(STRATEGIES, method)) return { merged: false, reason: "unknown" };
	const pull = `/${scope.project}/_apis/git/repositories/${scope.repository}/pullrequests/${number}`;
	const version = "api-version=7.1";
	let pr;
	let self;
	try {
		pr = await request("GET", `${pull}?${version}`);
		self = (await request("GET", "/_apis/connectionData"))?.authenticatedUser?.id;
	} catch {
		return { merged: false, reason: "unknown" };
	}
	if (pr?.status !== "active") return { merged: false, reason: "no-pull-request" };
	if (pr?.lastMergeSourceCommit?.commitId !== head) return { merged: false, reason: "head-moved" };
	if (pr?.targetRefName !== `refs/heads/${base}`) return { merged: false, reason: "not-job-pull-request" };
	if (pr?.isDraft === true) return { merged: false, reason: "draft" };
	if (typeof self !== "string" || !/^[0-9a-f-]{36}$/i.test(self)) return { merged: false, reason: "unknown" };
	let stop;
	try { stop = await stopped(); } catch { stop = null; }
	if (stop !== false) return { merged: false, reason: "stop-switch" };
	const vote = `${pull}/reviewers/${self}?${version}`;
	try {
		await request("PUT", vote, { vote: 10 });
	} catch (error) {
		return { merged: false, reason: refusalOf(error), approval: "none" };
	}
	let refused;
	try {
		let data = await request("PATCH", `${pull}?${version}`, { status: "completed", lastMergeSourceCommit: { commitId: head }, completionOptions: { mergeStrategy: STRATEGIES[method ?? "merge"], deleteSourceBranch: false, bypassPolicy: false } });
		for (let look = 0; data?.status === "active" && data?.mergeStatus === "queued" && look < AZURE_COMPLETION_LOOKS; look += 1) {
			await wait(AZURE_COMPLETION_WAIT_MS);
			try { data = await request("GET", `${pull}?${version}`); } catch { break; }
		}
		if (data?.status === "completed") return { merged: true, mergeCommit: SHA.test(data?.lastMergeCommit?.commitId ?? "") ? data.lastMergeCommit.commitId : null };
		// Still queued: Azure may yet complete it, so the vote stays; the gate's next look reads what became of it.
		if (data?.status === "active" && data?.mergeStatus === "queued") return { merged: false, reason: "unknown", approval: "standing" };
		refused = "unknown";
	} catch (error) {
		refused = refusalOf(error);
	}
	let approval;
	try {
		await request("PUT", vote, { vote: 0 });
		approval = "dismissed";
	} catch {
		approval = "standing";
	}
	return { merged: false, reason: refused, approval };
}

/** Azure's refusal as the gate's word: a moved head, a policy saying no, or unknown. */
function refusalOf(error) {
	if (error?.status === 409) return "head-moved";
	if ([400, 403, 422].includes(error?.status)) return "merge-refused";
	return "unknown";
}
