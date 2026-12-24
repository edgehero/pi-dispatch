/**
 * What the merge gate reads from Azure DevOps (issue #1231, `DES-DELEGATED-MERGE`), in the shape merge-gate-reads.mjs
 * gives for GitHub, so the gate's rules stay written once. Reads only: no call here writes, votes or completes anything,
 * and the `no automatic merge` scan holds this file to that.
 *
 * Azure grants run in shadow mode on cron runs until a live lab (#1253): these reads follow Azure DevOps' documented
 * REST API 7.1, and the loader refuses merge mode, and label and issue runs, on an Azure trigger until each answer has
 * been measured.
 *   - A repository is `project/repository`, the form every Azure job carries; each half is escaped on its own.
 *   - The run's pull request is the repository's own active one from the run's branch (a fork's carries `forkSource`).
 *   - The merge base is Azure's own (`commits/{head}/mergebases`), against the default branch's tip, computed when asked.
 *   - The checks are the head commit's latest statuses and the pull request's blocking policy evaluations but the
 *     minimum-approvers one (the merge identity's vote is what meets it), the worst counting: a build, an external status,
 *     a linked work item, resolved comments, required approvers, and any type this file does not know. An evaluation of
 *     an earlier push (`isExpired`) waits.
 *   - What the branch requires is read from the project's policy configurations that scope it (`policyProtects`).
 * A list that answers with a continuation token holds more than one page: it is not known, never absent or passed.
 *
 * `request(method, path)` answers the JSON body (with `continuationToken` where Azure sent one) or throws an error
 * carrying the HTTP `status` and nothing of the body. Each read answers a value, or null for "could not be read", and
 * never throws for a 401, 403 or 404; anything else throws, and the gate's job retries.
 */
import { policyProtects } from "./azure-host.mjs";
import { MERGE_GATE_READ_MS, readChangeSet as readGitChangeSet } from "./merge-gate-reads.mjs";

const SHA = /^[0-9a-f]{40}$/;
const unreadable = (error) => error?.status === 401 || error?.status === 403 || error?.status === 404;
const API = "7.1";
const PREVIEW = "7.1-preview.1";
/** Azure's policy type ids (stable across organisations). */
export const AZURE_POLICY = Object.freeze({
	minimumApprovers: "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd",
	requiredApprovers: "fd2167ab-b0be-447a-8ec8-39368250530e",
	build: "0609b952-1397-4640-95ec-e00a01b2c241",
	status: "cbdc66da-9728-4af8-aada-9a5a32e4a226",
});

/** `project/repository` as Azure's two escaped path segments, or null for any other shape. */
export function azureScope(repo) {
	const parts = String(repo ?? "").split("/");
	if (parts.length !== 2 || parts.some((p) => p === "")) return null;
	return { project: encodeURIComponent(parts[0]), repository: encodeURIComponent(parts[1]) };
}
const repoPath = (repo) => {
	const scope = azureScope(repo);
	if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { status: 404 });
	return `/${scope.project}/_apis/git/repositories/${scope.repository}`;
};
const qualify = (branch) => (String(branch).startsWith("refs/") ? String(branch) : `refs/heads/${branch}`);
const strip = (ref) => (typeof ref === "string" ? ref.replace(/^refs\/heads\//, "") : null);
const withVersion = (path, version = API) => `${path}${path.includes("?") ? "&" : "?"}api-version=${version}`;

/**
 * A request against one Azure DevOps organisation (`orgUrl`, `https://dev.azure.com/<org>`) with one PAT, sent as HTTP
 * Basic with an empty user: `request(method, path, body?)` answers the parsed body (null for an empty one), carrying
 * `continuationToken` where Azure sent `x-ms-continuationtoken`, or throws an error carrying `status` alone.
 */
export function makeAzureRequest({ orgUrl, token, fetchFn = fetch, timeoutMs = MERGE_GATE_READ_MS }) {
	const root = String(orgUrl ?? "").replace(/\/+$/, "");
	const auth = `Basic ${Buffer.from(`:${token}`).toString("base64")}`;
	return async function request(method, path, body = undefined, { contentType = "application/json" } = {}) {
		const res = await fetchFn(`${root}${path}`, {
			method,
			headers: { Authorization: auth, Accept: "application/json", ...(body !== undefined && { "Content-Type": contentType }) },
			...(body !== undefined && { body: JSON.stringify(body) }),
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await res.text();
		if (!res.ok) throw Object.assign(new Error(`azure ${method} returned ${res.status}`), { status: res.status });
		if (text.trim() === "") return null;
		const data = JSON.parse(text);
		const continuation = res.headers?.get?.("x-ms-continuationtoken");
		return typeof continuation === "string" && continuation !== "" && data !== null && typeof data === "object" ? { ...data, continuationToken: continuation } : data;
	};
}

/** The `value` list of one answer, or null where Azure says more pages follow. */
const listOf = (data) => (typeof data?.continuationToken === "string" ? null : Array.isArray(data?.value) ? data.value : []);

/** The active pull request from `branch` in the repository itself, in GitHub's read's shape, or null. */
export async function findJobPullRequest({ request, repo, branch }) {
	let list;
	try {
		list = listOf(await request("GET", withVersion(`${repoPath(repo)}/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent(qualify(branch))}&searchCriteria.status=active&$top=100`)));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (list === null || list.length >= 100) return { ambiguous: true };
	const own = list.filter((pr) => pr?.sourceRefName === qualify(branch) && pr?.forkSource === undefined);
	if (own.length !== 1) return own.length === 0 ? null : { ambiguous: true };
	const pr = own[0];
	const head = pr.lastMergeSourceCommit?.commitId;
	if (!Number.isSafeInteger(pr.pullRequestId) || !SHA.test(head ?? "")) return null;
	const author = typeof pr.createdBy?.id === "string" && pr.createdBy.id !== "" ? pr.createdBy.id.toLowerCase() : null;
	return { number: pr.pullRequestId, head, base: strip(pr.targetRefName), authorId: author, draft: pr.isDraft === true };
}

/** The repository's default branch (unqualified), or null. */
export async function defaultBranchOf({ request, repo }) {
	try {
		const data = await request("GET", withVersion(repoPath(repo)));
		const branch = strip(data?.defaultBranch);
		return branch === null || branch === "" ? null : branch;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The tip of `branch` (`objectId` of its exact ref), or null when the branch is gone or cannot be read. */
export async function branchTipOf({ request, repo, branch }) {
	let list;
	try {
		list = listOf(await request("GET", withVersion(`${repoPath(repo)}/refs?filter=${encodeURIComponent(`heads/${branch}`)}`)));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	// The filter is a prefix: `heads/pi/issue-1` also lists `heads/pi/issue-12`, so only the exact name counts.
	const ref = (list ?? []).find((r) => r?.name === qualify(branch));
	return SHA.test(ref?.objectId ?? "") ? ref.objectId : null;
}

/** How many commits came in on the way from commit `from` to commit `to` (issue #1567), or null where the forge does not say. */
export async function commitsBetweenOf({ request, repo, from, to }) {
	const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null);
	try {
		return count((await request("GET", withVersion(`${repoPath(repo)}/diffs/commits?$top=1&baseVersionType=commit&baseVersion=${from}&targetVersionType=commit&targetVersion=${to}`)))?.aheadCount);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The merge base of the default branch's tip and the head, as Azure computes it when asked; null for none or several. */
export async function mergeBaseOf({ request, repo, base, head }) {
	const tip = await branchTipOf({ request, repo, branch: base });
	if (tip === null) return null;
	let list;
	try {
		list = listOf(await request("GET", withVersion(`${repoPath(repo)}/commits/${head}/mergebases?otherCommitId=${tip}`, PREVIEW)));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (list === null || list.length !== 1) return null;
	return SHA.test(list[0]?.commitId ?? "") ? list[0].commitId : null;
}

const STATUS_STATE = Object.freeze({ succeeded: "passed", pending: "pending", notSet: "pending", failed: "failed", error: "failed" });
const EVALUATION_STATE = Object.freeze({ approved: "passed", queued: "pending", running: "pending", rejected: "failed", broken: "failed" });

/**
 * The head's checks: `{ state, names }`. The commit's latest statuses (each name by its worst state should Azure list it
 * twice; `notApplicable` is not a check) and, with `pullRequest`, its blocking policy evaluations but minimum approvers
 * (an expired one, of an earlier push, waits). An unknown state fails. Azure names no required checks by context here,
 * so `required` is never given. The project's id comes from the repository's own answer, so no project scope is needed.
 */
export async function checksStateOf({ request, repo, sha, pullRequest = null }) {
	const seen = new Map();
	const worse = (a, b) => (a === "failed" || b === "failed" ? "failed" : a === "pending" || b === "pending" ? "pending" : "passed");
	const note = (name, state) => seen.set(name, seen.has(name) ? worse(seen.get(name), state) : state);
	try {
		const statuses = listOf(await request("GET", withVersion(`${repoPath(repo)}/commits/${sha}/statuses?latestOnly=true`)));
		if (statuses === null) return { state: "unreadable", names: [] };
		for (const s of statuses) {
			if (s?.state === "notApplicable") continue;
			const name = `status ${s?.context?.genre ? `${s.context.genre}/` : ""}${s?.context?.name ?? "?"}`;
			note(name, Object.hasOwn(STATUS_STATE, s?.state ?? "") ? STATUS_STATE[s.state] : "failed");
		}
		if (Number.isSafeInteger(pullRequest)) {
			const scope = azureScope(repo);
			const projectId = (await request("GET", withVersion(repoPath(repo))))?.project?.id;
			if (typeof projectId !== "string" || projectId === "") return { state: "unreadable", names: [] };
			const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${projectId}/${pullRequest}`);
			const evaluations = listOf(await request("GET", withVersion(`/${scope.project}/_apis/policy/evaluations?artifactId=${artifact}`, PREVIEW)));
			if (evaluations === null) return { state: "unreadable", names: [] };
			for (const e of evaluations) {
				const config = e?.configuration;
				if (config?.isEnabled !== true || config?.isBlocking !== true) continue;
				// The minimum-approvers policy is the one the merge identity's vote meets; every other blocking policy is a
				// condition Azure holds the completion to, so each counts here, a type unknown to this file included.
				if (config?.type?.id === AZURE_POLICY.minimumApprovers) continue;
				if (e?.status === "notApplicable") continue;
				note(`policy ${config.id}`, e?.context?.isExpired === true ? "pending" : Object.hasOwn(EVALUATION_STATE, e?.status ?? "") ? EVALUATION_STATE[e.status] : "failed");
			}
		}
	} catch (error) {
		if (unreadable(error)) return { state: "unreadable", names: [] };
		throw error;
	}
	const names = [...seen.keys()].sort();
	const counted = names.map((name) => seen.get(name));
	const state = counted.length === 0 ? "none" : counted.includes("failed") ? "failed" : counted.includes("pending") ? "pending" : "passed";
	return { state, names };
}

/**
 * An issue author's write access is not read on Azure DevOps yet: a work item names its author by address, and project
 * membership is a graph walk the worker does not make (#1253). The loader refuses label and issue grants there, so the
 * gate never asks; were it asked, the answer is unknown.
 */
export async function issueAuthorCanWrite() {
	return null;
}

/**
 * A pull request's state for the agreement reads: `{ merged, closed, head, mergeCommit, draft }`, or null. `draft` is
 * `isDraft`, as the merge adapter reads it, and null when the answer has no boolean there (issue #1520).
 */
export async function pullRequestStateOf({ request, repo, number }) {
	let data;
	try {
		data = await request("GET", withVersion(`${repoPath(repo)}/pullrequests/${number}`));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const merged = data?.status === "completed";
	const head = data?.lastMergeSourceCommit?.commitId;
	const commit = data?.lastMergeCommit?.commitId;
	return { merged, closed: merged || data?.status === "abandoned", head: SHA.test(head ?? "") ? head : null, mergeCommit: merged && SHA.test(commit ?? "") ? commit : null, draft: typeof data?.isDraft === "boolean" ? data.isDraft : null };
}

/**
 * What the default branch requires, from the project's enabled, blocking policies that scope it: `{ approvals,
 * creatorVotes, resetOnPush, checks }`, null where unread. `approvals` is the largest minimum-approvers count (0 with
 * none), `creatorVotes` whether any such policy counts the creator's own vote, `resetOnPush` whether every one resets
 * votes on a push, `checks` whether a build or status policy is required, `namedApprovers` whether a required-approvers
 * policy names who must approve (the merge identity is not who it names).
 */
export async function branchRequirementsOf({ request, repo, branch }) {
	const scope = azureScope(repo);
	if (scope === null) return null;
	let repository;
	let policies;
	try {
		repository = await request("GET", withVersion(repoPath(repo)));
		policies = listOf(await request("GET", withVersion(`/${scope.project}/_apis/policy/configurations`)));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (policies === null || typeof repository?.id !== "string") return null;
	const applying = policies.filter((p) => policyProtects(p, branch, repository.id));
	const approvers = applying.filter((p) => p?.type?.id === AZURE_POLICY.minimumApprovers);
	const counts = approvers.map((p) => (Number.isSafeInteger(p?.settings?.minimumApproverCount) ? p.settings.minimumApproverCount : 0));
	return {
		approvals: counts.length === 0 ? 0 : Math.max(...counts),
		creatorVotes: approvers.some((p) => p?.settings?.creatorVoteCounts === true),
		resetOnPush: approvers.length > 0 && approvers.every((p) => p?.settings?.resetOnSourcePush === true),
		checks: applying.some((p) => [AZURE_POLICY.build, AZURE_POLICY.status].includes(p?.type?.id)),
		namedApprovers: applying.some((p) => p?.type?.id === AZURE_POLICY.requiredApprovers),
	};
}

/** The change set, read with the host's own git from the Azure clone URL (`remoteUrl`), as on GitHub. */
export const readChangeSet = (args) => readGitChangeSet(args);
