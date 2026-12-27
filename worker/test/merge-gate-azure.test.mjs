import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { azureBranchWord, azureGateAdapter } from "../src/merge-gate-forges.mjs";
import * as azureReads from "../src/merge-gate-azure-reads.mjs";
import { AZURE_POLICY, azureScope, branchRequirementsOf, branchTipOf, checksStateOf, defaultBranchOf, findJobPullRequest, issueAuthorCanWrite, makeAzureRequest, mergeBaseOf, pullRequestStateOf } from "../src/merge-gate-azure-reads.mjs";
import { mergeGrantedAzurePullRequest } from "../src/merge-gate-azure.mjs";
import { makeMergeGate } from "../src/merge-gate.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1231: merge grants on Azure DevOps, shadow mode on cron runs until its lab (#1253). The answers faked here
// follow the REST API 7.1; nothing here reaches a network.

const SHA = "a".repeat(40);
const BASE = "b".repeat(40);
const TIP = "d".repeat(40);
const MERGED = "c".repeat(40);
const REPO = "Acme Co/web";
const R = "/Acme%20Co/_apis/git/repositories/web";
const JOBS = "1a2b3c4d-0000-0000-0000-000000000001";
const SELF = "9f8e7d6c-0000-0000-0000-000000000002";
const refused = (status) => Object.assign(new Error(`azure returned ${status}`), { status });

/** A request answering by `METHOD path`, recording each call; a function answer is called, an Error thrown. */
function fakeRequest(answers, calls = []) {
	return async (method, path, body) => {
		calls.push({ method, path, body });
		const key = `${method} ${path}`;
		if (!Object.hasOwn(answers, key)) throw refused(404);
		const answer = typeof answers[key] === "function" ? answers[key](body) : answers[key];
		if (answer instanceof Error) throw answer;
		return answer;
	};
}
const PRS = `GET ${R}/pullrequests?searchCriteria.sourceRefName=refs%2Fheads%2Fpi%2Fissue-cron-docs&searchCriteria.status=active&$top=100&api-version=7.1`;
const pr = (over = {}) => ({ pullRequestId: 12, status: "active", sourceRefName: "refs/heads/pi/issue-cron-docs", targetRefName: "refs/heads/main", lastMergeSourceCommit: { commitId: SHA }, createdBy: { id: JOBS.toUpperCase() }, isDraft: false, ...over });
const refs = (branch, list) => [`GET ${R}/refs?filter=${encodeURIComponent(`heads/${branch}`)}&api-version=7.1`, { value: list }];

// -- the reads -------------------------------------------------------------------------------------------------------------

test("a repository is project/repository, each half escaped; any other shape reads as nothing", () => {
	assert.deepEqual(azureScope(REPO), { project: "Acme%20Co", repository: "web" });
	for (const bad of ["web", "a/b/c", "/web", ""]) assert.equal(azureScope(bad), null, bad);
});

test("the run's pull request is the repository's own active one from its branch; a fork's never counts", async () => {
	const request = fakeRequest({ [PRS]: { value: [pr({ pullRequestId: 13, forkSource: { repository: {} } }), pr()] } });
	assert.deepEqual(await findJobPullRequest({ request, repo: REPO, branch: "pi/issue-cron-docs" }), { number: 12, head: SHA, base: "main", authorId: JOBS, draft: false });
	assert.deepEqual(await findJobPullRequest({ request: fakeRequest({ [PRS]: { value: [pr(), pr({ pullRequestId: 14 })] } }), repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true });
	assert.deepEqual(await findJobPullRequest({ request: fakeRequest({ [PRS]: { value: [pr()], continuationToken: "x" } }), repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true }, "more than one page is not known");
	assert.equal(await findJobPullRequest({ request: fakeRequest({ [PRS]: { value: [] } }), repo: REPO, branch: "pi/issue-cron-docs" }), null);
	assert.equal(await findJobPullRequest({ request: fakeRequest({ [PRS]: refused(401) }), repo: REPO, branch: "pi/issue-cron-docs" }), null);
	await assert.rejects(findJobPullRequest({ request: fakeRequest({ [PRS]: refused(500) }), repo: REPO, branch: "pi/issue-cron-docs" }));
	assert.equal(await findJobPullRequest({ request: fakeRequest({}), repo: "web", branch: "x" }), null, "not an azure repository");
});

test("the default branch, a tip by its exact ref, Azure's own merge base, and a pull request's state", async () => {
	const request = fakeRequest({
		[`GET ${R}?api-version=7.1`]: { id: "repo-guid", defaultBranch: "refs/heads/main" },
		[refs("pi/issue-1", [{ name: "refs/heads/pi/issue-12", objectId: TIP }, { name: "refs/heads/pi/issue-1", objectId: SHA }])[0]]: refs("pi/issue-1", [{ name: "refs/heads/pi/issue-12", objectId: TIP }, { name: "refs/heads/pi/issue-1", objectId: SHA }])[1],
		[refs("main", [])[0]]: { value: [{ name: "refs/heads/main", objectId: TIP }] },
		[`GET ${R}/commits/${SHA}/mergebases?otherCommitId=${TIP}&api-version=7.1-preview.1`]: { value: [{ commitId: BASE }] },
		[`GET ${R}/pullrequests/12?api-version=7.1`]: pr({ status: "completed", lastMergeCommit: { commitId: MERGED } }),
		[`GET ${R}/pullrequests/13?api-version=7.1`]: pr({ status: "abandoned" }),
		[`GET ${R}/pullrequests/14?api-version=7.1`]: pr({ isDraft: true }),
		[`GET ${R}/pullrequests/15?api-version=7.1`]: pr({ isDraft: undefined }),
	});
	assert.equal(await defaultBranchOf({ request, repo: REPO }), "main");
	assert.equal(await branchTipOf({ request, repo: REPO, branch: "pi/issue-1" }), SHA, "the filter is a prefix: only the exact ref counts");
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "main", head: SHA }), BASE);
	assert.deepEqual(await pullRequestStateOf({ request, repo: REPO, number: 12 }), { merged: true, closed: true, head: SHA, mergeCommit: MERGED, draft: false });
	assert.deepEqual(await pullRequestStateOf({ request, repo: REPO, number: 13 }), { merged: false, closed: true, head: SHA, mergeCommit: null, draft: false });
	// Issue #1520: isDraft, and no word at all is not "ready".
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 14 })).draft, true);
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 15 })).draft, null);
	const twoBases = fakeRequest({ [refs("main", [])[0]]: { value: [{ name: "refs/heads/main", objectId: TIP }] }, [`GET ${R}/commits/${SHA}/mergebases?otherCommitId=${TIP}&api-version=7.1-preview.1`]: { value: [{ commitId: BASE }, { commitId: MERGED }] } });
	assert.equal(await mergeBaseOf({ request: twoBases, repo: REPO, base: "main", head: SHA }), null, "several merge bases: not one base to diff against");
	assert.equal(await issueAuthorCanWrite(), null, "not read on Azure yet; the loader keeps label and issue grants away");
});

const PROJECT = [`GET ${R}?api-version=7.1`, { id: "repo-guid", defaultBranch: "refs/heads/main", project: { id: "proj-guid" } }];
const EVALS = `GET /Acme%20Co/_apis/policy/evaluations?artifactId=${encodeURIComponent("vstfs:///CodeReview/CodeReviewId/proj-guid/12")}&api-version=7.1-preview.1`;
const STATUSES = `GET ${R}/commits/${SHA}/statuses?latestOnly=true&api-version=7.1`;
const evaluation = (status, over = {}) => ({ status, configuration: { id: 7, isEnabled: true, isBlocking: true, type: { id: AZURE_POLICY.build } }, context: {}, ...over });

test("checks: the head's statuses and the pull request's blocking build and status evaluations, the worst counting", async () => {
	const at = (statuses, evaluations = []) => fakeRequest({ [STATUSES]: { value: statuses }, [PROJECT[0]]: PROJECT[1], [EVALS]: { value: evaluations } });
	const status = (state, name = "ci") => ({ state, context: { genre: "ext", name } });
	assert.deepEqual(await checksStateOf({ request: at([status("succeeded")], [evaluation("approved")]), repo: REPO, sha: SHA, pullRequest: 12 }), { state: "passed", names: ["policy 7", "status ext/ci"] });
	assert.equal((await checksStateOf({ request: at([status("succeeded")], [evaluation("rejected")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed");
	assert.equal((await checksStateOf({ request: at([status("succeeded")], [evaluation("approved", { context: { isExpired: true } })]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "pending", "an earlier push's build waits");
	assert.equal((await checksStateOf({ request: at([status("succeeded"), status("failed")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed", "a name by its worst state");
	assert.equal((await checksStateOf({ request: at([status("failed"), status("succeeded")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed", "never hidden by a later pass");
	assert.equal((await checksStateOf({ request: at([status("pending")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "pending");
	assert.equal((await checksStateOf({ request: at([status("weird")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed");
	assert.equal((await checksStateOf({ request: at([status("notApplicable")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "none");
	// The minimum-approvers policy (the merge identity's vote meets it), an advisory build, and a disabled one are no checks.
	const notChecks = [evaluation("rejected", { configuration: { id: 8, isEnabled: true, isBlocking: true, type: { id: AZURE_POLICY.minimumApprovers } } }), evaluation("rejected", { configuration: { id: 9, isEnabled: true, isBlocking: false, type: { id: AZURE_POLICY.build } } }), evaluation("rejected", { configuration: { id: 10, isEnabled: false, isBlocking: true, type: { id: AZURE_POLICY.build } } })];
	assert.equal((await checksStateOf({ request: at([status("succeeded")], notChecks), repo: REPO, sha: SHA, pullRequest: 12 })).state, "passed");
	// Every other blocking policy is a condition Azure holds the completion to: a linked work item, named approvers, a type
	// this file does not know.
	for (const type of ["40e92b44-2fe1-4dd6-b3d8-74a708c4c4f6", AZURE_POLICY.requiredApprovers, "00000000-0000-0000-0000-00000000beef"]) {
		assert.equal((await checksStateOf({ request: at([status("succeeded")], [evaluation("rejected", { configuration: { id: 12, isEnabled: true, isBlocking: true, type: { id: type } } })]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed", type);
	}
	assert.equal((await checksStateOf({ request: at([status("constructor")]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "failed", "a state named like an Object key is still unknown");
	assert.equal((await checksStateOf({ request: at([status("succeeded")], [evaluation("approved", { configuration: { id: 11, isEnabled: true, isBlocking: true, type: { id: AZURE_POLICY.status } } })]), repo: REPO, sha: SHA, pullRequest: 12 })).state, "passed");
	assert.equal((await checksStateOf({ request: fakeRequest({ [STATUSES]: { value: [], continuationToken: "x" } }), repo: REPO, sha: SHA })).state, "unreadable");
	assert.equal((await checksStateOf({ request: fakeRequest({ [STATUSES]: { value: [] }, [PROJECT[0]]: PROJECT[1], [EVALS]: refused(403) }), repo: REPO, sha: SHA, pullRequest: 12 })).state, "unreadable");
});

test("readiness: a blocking minimum of one approver, the creator's vote not counted, votes reset on a push, and a build or status policy", async () => {
	const policy = (type, settings = {}, over = {}) => ({ isEnabled: true, isBlocking: true, type: { id: type }, settings: { scope: [{ refName: "refs/heads/main", matchKind: "Exact", repositoryId: null }], ...settings }, ...over });
	const approvers = (settings = {}) => policy(AZURE_POLICY.minimumApprovers, { minimumApproverCount: 1, creatorVoteCounts: false, resetOnSourcePush: true, ...settings });
	const at = (policies) => fakeRequest({ [`GET ${R}?api-version=7.1`]: { id: "repo-guid" }, ["GET /Acme%20Co/_apis/policy/configurations?api-version=7.1"]: { value: policies } });
	const word = async (policies) => azureBranchWord(await branchRequirementsOf({ request: at(policies), repo: REPO, branch: "main" }));
	assert.equal(await word([approvers(), policy(AZURE_POLICY.build)]), "ready");
	assert.equal(await word([approvers(), policy(AZURE_POLICY.status)]), "ready");
	assert.equal(await word([policy(AZURE_POLICY.build)]), "no-review");
	assert.equal(await word([approvers({ minimumApproverCount: 0 }), policy(AZURE_POLICY.build)]), "no-review");
	assert.equal(await word([approvers({ creatorVoteCounts: true }), policy(AZURE_POLICY.build)]), "creator-votes", "the jobs created it");
	assert.equal(await word([approvers({ resetOnSourcePush: false }), policy(AZURE_POLICY.build)]), "stale-kept");
	assert.equal(await word([approvers()]), "no-checks");
	assert.equal(await word([approvers(), policy(AZURE_POLICY.build, {}, { isBlocking: false })]), "no-checks", "an advisory build is no requirement");
	assert.equal(await word([approvers(), policy(AZURE_POLICY.build, { scope: [{ refName: "refs/heads/release", matchKind: "Prefix" }] })]), "no-checks", "a policy scoping other branches");
	assert.equal(await word([approvers(), policy(AZURE_POLICY.build, { scope: [{ refName: "refs/heads/main", repositoryId: "other-repo" }] })]), "no-checks", "another repository's");
	assert.equal(await word([approvers(), policy(AZURE_POLICY.build), policy(AZURE_POLICY.requiredApprovers)]), "code-owners", "named approvers are never the merge identity");
	const paged = fakeRequest({ [`GET ${R}?api-version=7.1`]: { id: "repo-guid" }, ["GET /Acme%20Co/_apis/policy/configurations?api-version=7.1"]: { value: [approvers(), policy(AZURE_POLICY.build)], continuationToken: "x" } });
	assert.equal(azureBranchWord(await branchRequirementsOf({ request: paged, repo: REPO, branch: "main" })), "unknown", "more than one page is not known");
	assert.equal(azureBranchWord(await branchRequirementsOf({ request: fakeRequest({}), repo: REPO, branch: "main" })), "unknown");
});

test("Azure's request: its PAT as Basic with an empty user, no redirects, a continuation token kept, a refusal carrying its status alone", async () => {
	const seen = [];
	const responses = [
		{ ok: true, status: 200, headers: new Headers({ "x-ms-continuationtoken": "next" }), text: async () => '{"value":[1]}' },
		{ ok: false, status: 409, headers: new Headers(), text: async () => '{"message":"secret"}' },
	];
	const request = makeAzureRequest({ orgUrl: "https://dev.azure.com/acme/", token: "pat", fetchFn: async (url, init) => (seen.push({ url, init }), responses.shift()) });
	assert.deepEqual(await request("GET", "/x"), { value: [1], continuationToken: "next" });
	assert.equal(seen[0].url, "https://dev.azure.com/acme/x");
	assert.deepEqual([seen[0].init.headers.Authorization, seen[0].init.redirect], [`Basic ${Buffer.from(":pat").toString("base64")}`, "error"]);
	await assert.rejects(request("PATCH", "/x", {}), (e) => e.status === 409 && !e.message.includes("secret"));
});

// -- the merging file (built; refused by the loader until #1253) ------------------------------------------------------

const PULL = `${R}/pullrequests/12`;
function merging({ now = pr(), self = { authenticatedUser: { id: SELF } }, vote = null, complete = { status: "completed", lastMergeCommit: { commitId: MERGED } }, reset = null } = {}) {
	const calls = [];
	const request = fakeRequest({
		[`GET ${PULL}?api-version=7.1`]: now, "GET /_apis/connectionData": self,
		[`PUT ${PULL}/reviewers/${SELF}?api-version=7.1`]: (body) => (body.vote === 10 ? vote : reset),
		[`PATCH ${PULL}?api-version=7.1`]: complete,
	}, calls);
	return { calls, request };
}
const ask = (m, over = {}) => mergeGrantedAzurePullRequest({ request: m.request, repo: REPO, number: 12, head: SHA, base: "main", method: null, stopped: () => false, ...over });

test("Azure's merging file completes into the judged branch alone", async () => {
	for (const base of ["production", undefined, ""]) assert.deepEqual(await ask(merging(), { base }), { merged: false, reason: base === "production" ? "not-job-pull-request" : "unknown" });
});

test("Azure's merging file votes as its own identity and completes at the judged head, never bypassing a policy", async () => {
	const m = merging();
	assert.deepEqual(await ask(m), { merged: true, mergeCommit: MERGED });
	const writes = m.calls.filter((c) => c.method !== "GET");
	assert.deepEqual(writes.map((c) => [c.method, c.body]), [["PUT", { vote: 10 }], ["PATCH", { status: "completed", lastMergeSourceCommit: { commitId: SHA }, completionOptions: { mergeStrategy: "noFastForward", deleteSourceBranch: false, bypassPolicy: false } }]]);
	for (const [method, strategy] of [["squash", "squash"], ["rebase", "rebase"], ["merge", "noFastForward"]]) {
		const s = merging();
		await ask(s, { method });
		assert.equal(s.calls.at(-1).body.completionOptions.mergeStrategy, strategy, method);
	}
	assert.deepEqual(await ask(merging(), { method: "octopus" }), { merged: false, reason: "unknown" });
});

test("it writes nothing on a pull request that moved, ended, is a draft, an identity it cannot read, or while merging is stopped", async () => {
	for (const [over, reason] of [[{ lastMergeSourceCommit: { commitId: "e".repeat(40) } }, "head-moved"], [{ status: "completed" }, "no-pull-request"], [{ status: "abandoned" }, "no-pull-request"], [{ isDraft: true }, "draft"]]) {
		const m = merging({ now: pr(over) });
		assert.deepEqual(await ask(m), { merged: false, reason });
		assert.ok(!m.calls.some((c) => c.method !== "GET"), reason);
	}
	const anon = merging({ self: {} });
	assert.deepEqual(await ask(anon), { merged: false, reason: "unknown" });
	assert.ok(!anon.calls.some((c) => c.method !== "GET"));
	for (const stopped of [() => true, () => { throw new Error("valkey"); }]) {
		const m = merging();
		assert.deepEqual(await ask(m, { stopped }), { merged: false, reason: "stop-switch" });
		assert.ok(!m.calls.some((c) => c.method !== "GET"));
	}
});

test("a completion Azure only queued is read again; still queued, its vote stands, since resetting it could stop the merge", async () => {
	const waits = [];
	const later = merging({ complete: { status: "active", mergeStatus: "queued" } });
	let reads = 0;
	const request = async (method, path, body) => (method === "GET" && path.startsWith(`${PULL}?`) && ++reads > 1 ? { ...pr(), status: "completed", lastMergeCommit: { commitId: MERGED } } : later.request(method, path, body));
	assert.deepEqual(await mergeGrantedAzurePullRequest({ request, repo: REPO, number: 12, head: SHA, base: "main", method: null, stopped: () => false, wait: async (ms) => waits.push(ms) }), { merged: true, mergeCommit: MERGED });
	assert.equal(waits.length, 1);
	const stuck = merging({ complete: { status: "active", mergeStatus: "queued" }, now: { ...pr(), mergeStatus: "queued" } });
	assert.deepEqual(await ask(stuck, { wait: async () => {} }), { merged: false, reason: "unknown", approval: "standing" });
	assert.ok(!stuck.calls.some((c) => c.method === "PUT" && c.body?.vote === 0), "the vote is never reset under a queued completion");
});

test("a refused vote writes nothing more; a refused completion resets the vote", async () => {
	assert.deepEqual(await ask(merging({ vote: refused(403) })), { merged: false, reason: "merge-refused", approval: "none" });
	for (const [answer, reason] of [[refused(409), "head-moved"], [refused(400), "merge-refused"], [refused(403), "merge-refused"], [refused(500), "unknown"], [{ status: "active", mergeStatus: "conflicts" }, "unknown"]]) {
		const m = merging({ complete: answer });
		assert.deepEqual(await ask(m), { merged: false, reason, approval: "dismissed" }, reason);
		assert.deepEqual([m.calls.at(-1).method, m.calls.at(-1).body], ["PUT", { vote: 0 }]);
	}
	assert.deepEqual(await ask(merging({ complete: refused(400), reset: refused(403) })), { merged: false, reason: "merge-refused", approval: "standing" });
});

// -- the gate on Azure DevOps, end to end -----------------------------------------------------------------------------

const GRANT = { paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "azure", repository: REPO, flow: "tidy-docs", task: "Fix broken links in docs/.", mergeGrant: GRANT } };
const record = { jobId: "repeat:docs:1", outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };
const cronJob = { id: "repeat:docs:1", data: { kind: "azure", repo: REPO, cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" }, azure: { project: "Acme Co", repository: "web" } } };

test("an Azure cron run in shadow mode would merge, read with the jobs' PAT alone, writing nothing", async () => {
	const dir = tempDir("pi-merge-gate-azure-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: [CRON] }));
	const calls = [];
	const policy = (type, settings = {}) => ({ isEnabled: true, isBlocking: true, type: { id: type }, settings: { scope: [{ refName: "refs/heads/main", matchKind: "Exact", repositoryId: null }], ...settings } });
	const jobs = fakeRequest({
		[PROJECT[0]]: PROJECT[1],
		[PRS]: { value: [pr()] },
		[refs("pi/issue-cron-docs", [])[0]]: { value: [{ name: "refs/heads/pi/issue-cron-docs", objectId: SHA }] },
		[refs("main", [])[0]]: { value: [{ name: "refs/heads/main", objectId: TIP }] },
		[`GET ${R}/commits/${SHA}/mergebases?otherCommitId=${TIP}&api-version=7.1-preview.1`]: { value: [{ commitId: BASE }] },
		[STATUSES]: { value: [] }, [EVALS]: { value: [evaluation("approved")] },
		["GET /Acme%20Co/_apis/policy/configurations?api-version=7.1"]: { value: [policy(AZURE_POLICY.minimumApprovers, { minimumApproverCount: 1, creatorVoteCounts: false, resetOnSourcePush: true }), policy(AZURE_POLICY.build)] },
	}, calls);
	const recorded = [];
	const queued = [];
	const fetched = [];
	const gate = makeMergeGate({
		triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
		store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, decisionOf: async () => null },
		enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
		forges: { azure: azureGateAdapter({ reads: async () => ({ request: jobs, token: "jobs-pat" }), read: { ...azureReads, readChangeSet: async (args) => (fetched.push(args), { changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }) }, selfId: () => JOBS.toUpperCase(), merge: async () => { throw new Error("shadow never merges"); }, remoteUrl: () => "https://dev.azure.com/acme/Acme%20Co/_git/web" }) },
	});
	assert.deepEqual(await gate.afterRun({ job: cronJob, record }), { queued: true, pin: "push", head: "a".repeat(40) });
	assert.equal((await gate.check(queued[0].subject)).outcome, "waiting", "no required check names: a pass counts on a second look");
	assert.deepEqual(await gate.check(queued.at(-1).subject, 1), { outcome: "would-merge", reason: null });
	const decision = recorded.at(-1).decision;
	assert.deepEqual([decision.facts.branch, decision.facts.pullRequest, decision.head], ["ready", "job", SHA], "the creator's GUID compared case-blind");
	assert.deepEqual(fetched.map((a) => [a.remoteUrl, a.base, a.head, a.token]), [["https://dev.azure.com/acme/Acme%20Co/_git/web", BASE, SHA, "jobs-pat"]]);
	assert.ok(!calls.some((c) => c.method !== "GET"), "shadow writes nothing");
});
