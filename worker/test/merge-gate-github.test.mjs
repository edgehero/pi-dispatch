import assert from "node:assert/strict";
import { test } from "node:test";
import { MERGE_APPROVAL_BODY, mergeGrantedPullRequest } from "../src/merge-gate-github.mjs";
import { classicProtectionOf, strictestRequirements } from "../src/merge-gate-reads.mjs";

// Issue #834: the one file that merges, against a GitHub that records every call and answers as told.
const HEAD = "a".repeat(40);
const MERGED = "d".repeat(40);

function github({ pr = { state: "open", merged: false, draft: false, head: { sha: HEAD }, base: { ref: "main" } }, review = null, merge = null, get = null, dismiss = null } = {}) {
	const calls = [];
	const request = async (route, params) => {
		calls.push({ route, params });
		const fail = (status) => { throw Object.assign(new Error(`status ${status}`), { status }); };
		if (route.startsWith("GET ")) { if (get) fail(get); return { data: pr }; }
		if (route.startsWith("POST ")) { if (review) fail(review); return { data: { id: 31, state: "APPROVED" } }; }
		if (route.endsWith("/dismissals")) { if (dismiss) fail(dismiss); return { data: { id: 31, state: "DISMISSED" } }; }
		if (route.startsWith("PUT ")) { if (merge) fail(merge); return { data: { merged: true, sha: MERGED } }; }
		throw new Error(`unexpected ${route}`);
	};
	return { calls, request };
}
const ask = (gh, over = {}) => mergeGrantedPullRequest({ request: gh.request, repo: "acme/web", number: 5, head: HEAD, base: "main", method: "squash", stopped: () => false, ...over });

test("it reads the pull request, approves that commit, then merges at that commit with the grant's method", async () => {
	const gh = github();
	assert.deepEqual(await ask(gh), { merged: true, mergeCommit: MERGED });
	assert.deepEqual(gh.calls.map((c) => c.route), ["GET /repos/{owner}/{repo}/pulls/{pull_number}", "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", "PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge"]);
	const [, review, merge] = gh.calls;
	assert.deepEqual([review.params.owner, review.params.repo, review.params.pull_number], ["acme", "web", 5]);
	assert.equal(review.params.commit_id, HEAD, "the approval is of the judged commit, never of the branch");
	assert.equal(review.params.event, "APPROVE");
	assert.equal(review.params.body, MERGE_APPROVAL_BODY);
	assert.equal(merge.params.sha, HEAD, "GitHub refuses the merge if the head moved after the approval");
	assert.equal(merge.params.merge_method, "squash");
	const plain = github();
	await ask(plain, { method: null });
	assert.equal(Object.hasOwn(plain.calls[2].params, "merge_method"), false, "no method is the repository's default");
});

test("it approves nothing where the pull request moved, closed, became a draft, or the switch was set since the gate looked", async () => {
	for (const [over, pr, reason] of [
		[{}, { state: "open", merged: false, draft: false, head: { sha: "b".repeat(40) }, base: { ref: "main" } }, "head-moved"],
		[{}, { state: "closed", merged: false, draft: false, head: { sha: HEAD }, base: { ref: "main" } }, "no-pull-request"],
		[{}, { state: "closed", merged: true, draft: false, head: { sha: HEAD }, base: { ref: "main" } }, "no-pull-request"],
		[{}, { state: "open", merged: false, draft: true, head: { sha: HEAD }, base: { ref: "main" } }, "draft"],
		// The pull request was judged into main: one that goes into another branch by now is not what was judged.
		[{}, { state: "open", merged: false, draft: false, head: { sha: HEAD }, base: { ref: "production" } }, "not-job-pull-request"],
		[{}, { state: "open", merged: false, draft: false, head: { sha: HEAD } }, "not-job-pull-request"],
		[{ stopped: () => true }, undefined, "stop-switch"],
		[{ stopped: () => undefined }, undefined, "stop-switch"],
		[{ stopped: async () => { throw new Error("Valkey down"); } }, undefined, "stop-switch"],
		[{ stopped: async () => true }, undefined, "stop-switch"],
	]) {
		const gh = github(pr ? { pr } : {});
		assert.deepEqual(await ask(gh, over), { merged: false, reason }, reason);
		assert.deepEqual(gh.calls.map((c) => c.route.split(" ")[0]), ["GET"], `${reason}: nothing written`);
	}
});

test("no judged branch, no merge: nothing is read or written", async () => {
	for (const base of [undefined, null, ""]) {
		const gh = github();
		assert.deepEqual(await ask(gh, { base }), { merged: false, reason: "unknown" });
		assert.equal(gh.calls.length, 0);
	}
});

test("GitHub's refusals read as the gate's words, it never throws, and it never tries twice", async () => {
	for (const [answers, expected, writes] of [
		[{ merge: 405 }, { reason: "merge-refused", approval: "dismissed" }, 3], [{ merge: 422 }, { reason: "merge-refused", approval: "dismissed" }, 3], [{ merge: 403 }, { reason: "merge-refused", approval: "dismissed" }, 3],
		[{ merge: 409 }, { reason: "head-moved", approval: "dismissed" }, 3], [{ merge: 502 }, { reason: "unknown", approval: "dismissed" }, 3],
		[{ merge: 405, dismiss: 403 }, { reason: "merge-refused", approval: "standing" }, 3],
		[{ review: 422 }, { reason: "merge-refused", approval: "none" }, 1], [{ review: 500 }, { reason: "unknown", approval: "none" }, 1], [{ get: 404 }, { reason: "unknown" }, 0],
	]) {
		const gh = github(answers);
		assert.deepEqual(await ask(gh), { merged: false, ...expected }, JSON.stringify(answers));
		assert.equal(gh.calls.filter((c) => !c.route.startsWith("GET ")).length, writes, JSON.stringify(answers));
		const dismissal = gh.calls.find((c) => c.route.endsWith("/dismissals"));
		if (writes === 3) assert.deepEqual([dismissal.params.review_id, dismissal.params.event], [31, "DISMISS"], "the approval the merge did not follow is taken back");
	}
	const odd = { calls: [], request: async (route) => (route.endsWith("/merge") ? { data: { merged: false } } : route.startsWith("GET ") ? { data: { state: "open", head: { sha: HEAD }, base: { ref: "main" } } } : { data: { id: 31 } }) };
	assert.deepEqual(await ask(odd), { merged: false, reason: "unknown", approval: "dismissed" }, "an answer that does not say merged is no merge");
	const deadlines = github();
	await ask(deadlines);
	assert.equal(new Set(deadlines.calls.map((c) => c.params.request.signal)).size, 3, "each call has its own deadline, so a slow read never cuts off the merge");
	for (const bad of [{ head: "main" }, { number: "5" }, { repo: "acme" }, { method: "fast-forward" }, { request: null }]) {
		const gh = github();
		assert.deepEqual(await ask(gh, bad), { merged: false, reason: "unknown" }, JSON.stringify(bad));
		assert.equal(gh.calls.length, 0);
	}
});

test("a classic protection rule reads as the rulesets' shape, and the stricter of the two holds", async () => {
	const answer = (data, status) => ({ request: async () => { if (status) throw Object.assign(new Error("x"), { status }); return { data }; } });
	assert.deepEqual(await classicProtectionOf({ ...answer({ required_pull_request_reviews: { required_approving_review_count: 2, dismiss_stale_reviews: true, require_last_push_approval: false }, required_status_checks: { contexts: ["lint"], checks: [{ context: "test" }, { context: "lint" }] } }), repo: "acme/web", branch: "main" }), { approvals: 2, dismissStale: true, lastPush: false, codeOwners: false, checks: ["lint", "test"] });
	assert.deepEqual(await classicProtectionOf({ ...answer(null, 404), repo: "acme/web", branch: "main" }), { approvals: 0, dismissStale: false, lastPush: false, codeOwners: false, checks: null }, "no classic rule requires nothing");
	assert.equal(await classicProtectionOf({ ...answer(null, 403), repo: "acme/web", branch: "main" }), null, "unreadable is unknown");
	await assert.rejects(classicProtectionOf({ ...answer(null, 502), repo: "acme/web", branch: "main" }));
	assert.deepEqual(strictestRequirements({ approvals: null, dismissStale: null, lastPush: null, checks: null }, { approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }), { approvals: 1, dismissStale: true, lastPush: false, codeOwners: null, checks: ["test"] });
	assert.deepEqual(strictestRequirements({ approvals: 2, dismissStale: false, lastPush: true, codeOwners: false, checks: ["a"] }, { approvals: 1, dismissStale: true, lastPush: false, codeOwners: true, checks: ["b"] }), { approvals: 2, dismissStale: true, lastPush: true, codeOwners: true, checks: ["a", "b"] });
	assert.deepEqual(strictestRequirements(null, { approvals: 1, dismissStale: true, lastPush: false, checks: null }), { approvals: 1, dismissStale: true, lastPush: false, checks: null });
	assert.equal(strictestRequirements(null, null), null);
});
