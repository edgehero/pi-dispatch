import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTLE_LOOKS, SETTLE_WAIT_MS } from "../src/merge-gate-answers.mjs";
import { GITHUB_REVIEW_PAGES, MERGE_APPROVAL_BODY, mergeGrantedPullRequest } from "../src/merge-gate-github.mjs";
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
const ask = (gh, over = {}) => mergeGrantedPullRequest({ request: gh.request, repo: "acme/web", number: 5, head: HEAD, base: "main", method: "squash", stopped: () => false, wait: async () => {}, ...over });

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
		[{ merge: 409 }, { reason: "head-moved", approval: "dismissed" }, 3], [{ merge: 404 }, { reason: "unknown", approval: "dismissed" }, 3],
		[{ merge: 405, dismiss: 403 }, { reason: "merge-refused", approval: "standing" }, 3],
		[{ review: 422 }, { reason: "merge-refused", approval: "none" }, 1], [{ review: 404 }, { reason: "unknown", approval: "none" }, 1], [{ get: 404 }, { reason: "unknown" }, 0],
	]) {
		const gh = github(answers);
		assert.deepEqual(await ask(gh), { merged: false, ...expected }, JSON.stringify(answers));
		assert.equal(gh.calls.filter((c) => !c.route.startsWith("GET ")).length, writes, JSON.stringify(answers));
		assert.equal(gh.calls.filter((c) => c.route.startsWith("GET ")).length, 1, "a clear no is not read after");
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

// Issue #1665: an answer that never came. `then` is what the pull request reads as after the merge was asked, the last one from there on.
const SELF = 77;
const open = { state: "open", merged: false, draft: false, head: { sha: HEAD }, base: { ref: "main" } };
const done = { ...open, state: "closed", merged: true, merge_commit_sha: MERGED };
const lost = () => { throw new Error("socket hang up"); };
const status = (code) => () => { throw Object.assign(new Error(`status ${code}`), { status: code }); };
const own = (over = {}) => ({ id: 31, user: { id: SELF }, commit_id: HEAD, state: "APPROVED", body: MERGE_APPROVAL_BODY, ...over });

function losing({ approve = () => ({ id: 31 }), merge = () => ({ merged: true, sha: MERGED }), then = [open], lists = [() => []], dismiss = () => ({}) } = {}) {
	const calls = [];
	const left = [...then];
	const pages = [...lists];
	const next = (queue) => (queue.length > 1 ? queue.shift() : queue[0]);
	const request = async (route, params) => {
		calls.push({ route, params });
		if (route.endsWith("/merge")) return { data: merge() };
		if (route.endsWith("/dismissals")) return { data: dismiss(params.review_id) };
		if (route.startsWith("POST ")) return { data: approve() };
		if (route.endsWith("/reviews")) return { data: (params.page === 1 ? next(pages) : pages[0])(params.page) };
		const at = calls.some((c) => c.route.endsWith("/merge")) ? next(left) : open;
		return { data: typeof at === "function" ? at() : at };
	};
	const count = (end) => calls.filter((c) => c.route.endsWith(end)).length;
	return { calls, request, count, dismissed: () => calls.filter((c) => c.route.endsWith("/dismissals")).map((c) => c.params.review_id) };
}

test("a merge GitHub made without its answer arriving is a merge, and is never asked for twice (issue #1665)", async () => {
	for (const merge of [lost, status(502), status(408), () => ({}), () => ({ merged: true })]) {
		const gh = losing({ merge, then: [done] });
		assert.deepEqual(await ask(gh, { self: SELF }), { merged: true, mergeCommit: MERGED });
		assert.deepEqual([gh.count("/merge"), gh.count("/dismissals")], [1, 0]);
	}
	// GitHub still at it, or not read at first: the next look says.
	const waits = [];
	const slow = losing({ merge: lost, then: [status(502), open, done] });
	assert.deepEqual(await ask(slow, { wait: async (ms) => waits.push(ms) }), { merged: true, mergeCommit: MERGED });
	assert.deepEqual([slow.count("/merge"), waits], [1, [SETTLE_WAIT_MS, SETTLE_WAIT_MS]]);
	assert.deepEqual(await ask(losing({ merge: lost, then: [{ ...done, merge_commit_sha: null }] })), { merged: true, mergeCommit: null });
	// Not merged, not read, or merged as something nobody judged: unknown, and the approval is taken back.
	for (const [at, looks] of [[open, SETTLE_LOOKS], [lost, SETTLE_LOOKS], [{ ...open, state: "closed" }, SETTLE_LOOKS], [{ ...done, head: { sha: "e".repeat(40) } }, 1], [{ ...done, base: { ref: "production" } }, 1]]) {
		const gh = losing({ merge: lost, then: [at] });
		assert.deepEqual(await ask(gh, { self: SELF }), { merged: false, reason: "unknown", approval: "dismissed" }, JSON.stringify(at));
		assert.deepEqual([gh.count("/merge"), gh.count("pulls/{pull_number}"), gh.dismissed()], [1, 1 + looks, [31]]);
	}
});

test("an approval without an answer is looked for, and only the merge identity's own is taken back (issue #1665)", async () => {
	const others = [own({ id: 1, user: { id: 5 } }), own({ id: 2, commit_id: "e".repeat(40) }), own({ id: 3, state: "DISMISSED" }), own({ id: 4, state: "CHANGES_REQUESTED" }), own({ id: 5, body: "Looks good to me" })];
	const full = (page) => (page === 1 ? Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, user: { id: 5 } })) : [own()]);
	for (const [lists, over, approval, taken] of [
		[[() => [...others, own()]], {}, "dismissed", [31]],
		[[() => [own()]], { dismiss: status(403) }, "standing", [31]],
		[[() => [own(), own({ id: 32 })]], { dismiss: (id) => (id === 32 ? {} : status(500)()) }, "standing", [31, 32]],
		[[() => others], {}, "none", []],
		[[() => [], lost, () => [own()]], {}, "dismissed", [31]],
		[[full], {}, "dismissed", [31]],
		[[lost], {}, "standing", []],
		[[() => ({ message: "no list" })], {}, "standing", []],
		[[(page) => full(1).map((r) => ({ ...r, id: r.id * page }))], {}, "standing", []],
	]) {
		for (const approve of [lost, status(502), status(408)]) {
			const gh = losing({ approve, lists: [...lists], ...over });
			assert.deepEqual(await ask(gh, { self: SELF }), { merged: false, reason: "unknown", approval });
			assert.deepEqual([gh.dismissed(), gh.count("/merge"), gh.calls.filter((c) => c.route.startsWith("POST ")).length], [taken, 0, 1]);
			assert.ok(gh.count("/reviews") <= 1 + SETTLE_LOOKS * GITHUB_REVIEW_PAGES);
		}
	}
	// GitHub's answer was cut off: an approval with no id, and a merge that is refused after it.
	const cut = losing({ approve: () => '{"id":3', merge: status(405), lists: [() => [...others, own()]] });
	assert.deepEqual(await ask(cut, { self: SELF }), { merged: false, reason: "merge-refused", approval: "dismissed" });
	assert.deepEqual([cut.dismissed(), cut.count("/merge")], [[31], 1]);
	const nobody = losing({ approve: lost, lists: [() => [own()]] });
	assert.deepEqual(await ask(nobody), { merged: false, reason: "unknown", approval: "standing" }, "an identity that does not know itself touches nothing");
	assert.deepEqual(nobody.dismissed(), []);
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
