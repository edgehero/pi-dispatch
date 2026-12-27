import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { forgejoBranchWord, forgejoGateAdapter } from "../src/merge-gate-forges.mjs";
import * as forgejoReads from "../src/merge-gate-forgejo-reads.mjs";
import { branchRequirementsOf, branchTipOf, checksStateOf, findJobPullRequest, FORGEJO_PULL_PAGES, issueAuthorCanWrite, makeForgejoRequest, mergeBaseOf, pullRequestStateOf } from "../src/merge-gate-forgejo-reads.mjs";
import { SETTLE_LOOKS } from "../src/merge-gate-answers.mjs";
import { FORGEJO_APPROVAL_BODY, FORGEJO_MERGE_TRIES, mergeGrantedForgejoPullRequest } from "../src/merge-gate-forgejo.mjs";
import { gateSubjectOf, makeMergeGate } from "../src/merge-gate.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1231: merge grants on Forgejo. Every answer faked here is one measured on Forgejo 14.0.5 (INT-MERGE-GATE-STATE,
// "Forgejo's fields"); nothing here reaches a network.

const SHA = "a".repeat(40);
const BASE = "b".repeat(40);
const MERGED = "c".repeat(40);
const REPO = "acme/web";
const refused = (status, tryLater = false) => Object.assign(new Error(`forgejo returned ${status}`), { status, tryLater });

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

const pr = (over = {}) => ({ number: 5, state: "open", merged: false, draft: false, user: { id: 2, login: "pibot" }, head: { ref: "pi/issue-cron-docs", sha: SHA, repo: { full_name: REPO } }, base: { ref: "main" }, merge_base: BASE, ...over });

// -- the reads -----------------------------------------------------------------------------------------------------------

test("the run's pull request is found in the open list by head branch and repository, never by the base/head lookup", async () => {
	const calls = [];
	const fork = pr({ number: 6, head: { ref: "pi/issue-cron-docs", sha: SHA, repo: { full_name: "mallory/web" } } });
	const other = pr({ number: 7, head: { ref: "pi/issue-9", sha: SHA, repo: { full_name: REPO } } });
	const request = fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": [fork, other, pr()], "GET /repos/acme/web/pulls?state=open&limit=50&page=2": [] }, calls);
	assert.deepEqual(await findJobPullRequest({ request, repo: REPO, branch: "pi/issue-cron-docs" }), { number: 5, head: SHA, base: "main", authorId: 2, draft: false });
	assert.ok(calls.every((c) => !c.path.includes("/pulls/main/")), "the base/head lookup answers an older merged pull request");
	assert.equal(await findJobPullRequest({ request, repo: REPO, branch: "pi/issue-1" }), null);
	// Two open pull requests of one branch, or a list longer than the pages read with none found: not known.
	const twice = fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": [pr(), pr({ number: 8 })], "GET /repos/acme/web/pulls?state=open&limit=50&page=2": [] });
	assert.deepEqual(await findJobPullRequest({ request: twice, repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true });
	const full = Array.from({ length: 50 }, (_, i) => other && pr({ number: 100 + i, head: { ref: `pi/issue-${i}`, sha: SHA, repo: { full_name: REPO } } }));
	const pages = [];
	const endless = async (method, path) => (pages.push(path), full);
	assert.deepEqual(await findJobPullRequest({ request: endless, repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true });
	assert.equal(pages.length, FORGEJO_PULL_PAGES);
	// Found on a later page.
	const later = fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": full, "GET /repos/acme/web/pulls?state=open&limit=50&page=2": [pr()], "GET /repos/acme/web/pulls?state=open&limit=50&page=3": [] });
	assert.equal((await findJobPullRequest({ request: later, repo: REPO, branch: "pi/issue-cron-docs" })).number, 5);
	// An instance paging below the 50 asked for: a short page is not the end, only an empty one is.
	const short = fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": [other], "GET /repos/acme/web/pulls?state=open&limit=50&page=2": [pr()], "GET /repos/acme/web/pulls?state=open&limit=50&page=3": [] });
	assert.equal((await findJobPullRequest({ request: short, repo: REPO, branch: "pi/issue-cron-docs" })).number, 5);
	// A page that is not a list is not the end of the list.
	assert.deepEqual(await findJobPullRequest({ request: fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": [other], "GET /repos/acme/web/pulls?state=open&limit=50&page=2": null }), repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true });
	assert.equal(await findJobPullRequest({ request: fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": refused(403) }), repo: REPO, branch: "x" }), null);
	await assert.rejects(findJobPullRequest({ request: fakeRequest({ "GET /repos/acme/web/pulls?state=open&limit=50&page=1": refused(500) }), repo: REPO, branch: "x" }));
});

test("a branch's tip is its commit.id, and the merge base is the pull request's own while it stands at the head and agrees with a live compare", async () => {
	const compare = (stored, live = 1) => ({ [`GET /repos/acme/web/compare/main...${SHA}`]: { total_commits: live }, [`GET /repos/acme/web/compare/${BASE}...${SHA}`]: { total_commits: stored } });
	const request = fakeRequest({ "GET /repos/acme/web/branches/pi/issue-cron-docs": { commit: { id: SHA, sha: "f".repeat(40) } }, "GET /repos/acme/web/pulls/5": pr(), ...compare(1) });
	assert.equal(await branchTipOf({ request, repo: REPO, branch: "pi/issue-cron-docs" }), SHA);
	assert.equal(await branchTipOf({ request, repo: REPO, branch: "gone" }), null);
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "main", head: SHA, pullRequest: 5 }), BASE);
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "main", head: "e".repeat(40), pullRequest: 5 }), null, "a moved head has no base here");
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "develop", head: SHA, pullRequest: 5 }), null);
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "main", head: SHA }), null);
	// Right after a push Forgejo may still hold the base before it: more commits from it than from the default branch.
	const stale = fakeRequest({ "GET /repos/acme/web/pulls/5": pr(), ...compare(3) });
	assert.equal(await mergeBaseOf({ request: stale, repo: REPO, base: "main", head: SHA, pullRequest: 5 }), null);
	const unread = fakeRequest({ "GET /repos/acme/web/pulls/5": pr() });
	assert.equal(await mergeBaseOf({ request: unread, repo: REPO, base: "main", head: SHA, pullRequest: 5 }), null);
});

test("checks: success passes, pending waits, failure, error and warning fail, read page by page to an empty one", async () => {
	const at = (statuses, ...more) => fakeRequest(Object.fromEntries([statuses, ...more, null].map((page, i) => [`GET /repos/acme/web/commits/${SHA}/status?limit=50&page=${i + 1}`, { statuses: page, total_count: page?.length ?? 0 }])));
	const ok = { context: "test", status: "success" };
	assert.deepEqual(await checksStateOf({ request: at([ok]), repo: REPO, sha: SHA }), { state: "passed", names: ["test"] });
	for (const status of ["failure", "error", "warning"]) assert.equal((await checksStateOf({ request: at([ok, { context: "lint", status }]), repo: REPO, sha: SHA })).state, "failed", status);
	assert.equal((await checksStateOf({ request: at([{ context: "test", status: "pending" }]), repo: REPO, sha: SHA })).state, "pending");
	// total_count counts the page, so a failure on a later page is read there; a list past the pages read is unreadable.
	assert.equal((await checksStateOf({ request: at([ok], [{ context: "late", status: "failure" }]), repo: REPO, sha: SHA })).state, "failed");
	assert.equal((await checksStateOf({ request: fakeRequest({ [`GET /repos/acme/web/commits/${SHA}/status?limit=50&page=1`]: { statuses: [ok] }, [`GET /repos/acme/web/commits/${SHA}/status?limit=50&page=2`]: {} }), repo: REPO, sha: SHA })).state, "unreadable", "a page of another shape is not the end");
	const endless = async () => ({ statuses: [ok], total_count: 1 });
	assert.equal((await checksStateOf({ request: endless, repo: REPO, sha: SHA })).state, "unreadable");
	assert.equal((await checksStateOf({ request: at([]), repo: REPO, sha: SHA })).state, "none");
	assert.equal((await checksStateOf({ request: at([ok]), repo: REPO, sha: SHA, required: ["test", "build"] })).state, "pending", "a required check not reported yet waits");
	assert.equal((await checksStateOf({ request: fakeRequest({}), repo: REPO, sha: SHA })).state, "unreadable");
});

test("an issue author's permission is read with the admin alone: owner, admin and write may write", async () => {
	const jobs = fakeRequest({ "GET /repos/acme/web/issues/3": { user: { login: "dev" } } });
	const admin = (permission) => fakeRequest({ "GET /repos/acme/web/collaborators/dev/permission": permission instanceof Error ? permission : { permission } });
	assert.equal(await issueAuthorCanWrite({ request: jobs, repo: REPO, number: 3 }), null, "no admin: Forgejo answers this to a repository admin only");
	for (const p of ["owner", "admin", "write"]) assert.equal(await issueAuthorCanWrite({ request: jobs, admin: admin(p), repo: REPO, number: 3 }), true, p);
	assert.equal(await issueAuthorCanWrite({ request: jobs, admin: admin("read"), repo: REPO, number: 3 }), false);
	assert.equal(await issueAuthorCanWrite({ request: jobs, admin: admin(refused(403)), repo: REPO, number: 3 }), null);
});

test("what the branch requires: the branch object, and with an admin, whether its rule dismisses or ignores stale approvals", async () => {
	const branch = { protected: true, required_approvals: 1, enable_status_check: true, status_check_contexts: ["test"], effective_branch_protection_name: "" };
	const jobs = fakeRequest({ "GET /repos/acme/web/branches/main": branch });
	const admin = (rule) => fakeRequest({ "GET /repos/acme/web/branches/main": { ...branch, effective_branch_protection_name: "main" }, "GET /repos/acme/web/branch_protections/main": rule });
	const shadow = await branchRequirementsOf({ request: jobs, repo: REPO, branch: "main" });
	assert.deepEqual([shadow.approvals, shadow.dismissStale, shadow.checks], [1, null, ["test"]]);
	assert.equal(forgejoBranchWord(shadow), "unknown", "unread is never ready");
	assert.equal(forgejoBranchWord(await branchRequirementsOf({ request: jobs, admin: admin({ dismiss_stale_approvals: true }), repo: REPO, branch: "main" })), "ready");
	assert.equal(forgejoBranchWord(await branchRequirementsOf({ request: jobs, admin: admin({ ignore_stale_approvals: true }), repo: REPO, branch: "main" })), "ready");
	assert.equal(forgejoBranchWord(await branchRequirementsOf({ request: jobs, admin: admin({}), repo: REPO, branch: "main" })), "stale-kept");
	assert.equal(forgejoBranchWord(await branchRequirementsOf({ request: jobs, admin: admin(refused(403)), repo: REPO, branch: "main" })), "unknown");
	const word = async (over) => forgejoBranchWord(await branchRequirementsOf({ request: fakeRequest({ "GET /repos/acme/web/branches/main": { ...branch, ...over } }), admin: admin({ dismiss_stale_approvals: true }), repo: REPO, branch: "main" }));
	assert.equal(await word({ protected: false }), "no-review");
	assert.equal(await word({ required_approvals: 0 }), "no-review");
	assert.equal(await word({ enable_status_check: false }), "no-checks");
	assert.equal(await word({ status_check_contexts: [] }), "no-checks");
	// A rule naming its checks as patterns requires checks, but not by name: every reported check counts.
	const patterned = await branchRequirementsOf({ request: fakeRequest({ "GET /repos/acme/web/branches/main": { ...branch, status_check_contexts: ["ci/*"] } }), repo: REPO, branch: "main" });
	assert.deepEqual([patterned.checks, patterned.statusChecks], [null, true]);
	assert.equal(await branchRequirementsOf({ request: fakeRequest({}), repo: REPO, branch: "main" }), null);
});

test("a pull request's state for the agreement reads", async () => {
	const request = fakeRequest({ "GET /repos/acme/web/pulls/5": pr({ merged: true, state: "closed", merge_commit_sha: MERGED }) });
	assert.deepEqual(await pullRequestStateOf({ request, repo: REPO, number: 5 }), { merged: true, closed: true, head: SHA, mergeCommit: MERGED });
	assert.equal(await pullRequestStateOf({ request, repo: REPO, number: 6 }), null);
});

test("Forgejo's request: its token, a JSON body, no redirects, and a refusal carrying its status and nothing of its body", async () => {
	const seen = [];
	const answer = (status, body) => ({ ok: status < 300, status, text: async () => body });
	const responses = [answer(200, '{"id":9}'), answer(200, ""), answer(405, '{"message":"Please try again later","token":"secret"}'), answer(405, '{"message":"not allowed to merge"}')];
	const request = makeForgejoRequest({ apiUrl: "http://forgejo.test/", token: "t0k", fetchFn: async (url, init) => (seen.push({ url, init }), responses.shift()) });
	assert.deepEqual(await request("POST", "/repos/acme/web/pulls/5/reviews", { event: "APPROVED" }), { id: 9 });
	assert.equal(seen[0].url, "http://forgejo.test/api/v1/repos/acme/web/pulls/5/reviews");
	assert.deepEqual([seen[0].init.method, seen[0].init.headers.Authorization, seen[0].init.redirect, seen[0].init.body], ["POST", "token t0k", "error", '{"event":"APPROVED"}']);
	assert.equal(await request("POST", "/x"), null);
	await assert.rejects(request("POST", "/x"), (e) => e.status === 405 && e.tryLater === true && !e.message.includes("secret"));
	await assert.rejects(request("POST", "/x"), (e) => e.status === 405 && e.tryLater === false);
});

// -- the merging file ------------------------------------------------------------------------------------------------------

function merging({ prNow = pr(), repo = { default_merge_style: "squash" }, review = { id: 9 }, merges = [null], dismissal = null } = {}) {
	const calls = [];
	const queue = [...merges];
	const answers = {
		"GET /repos/acme/web/pulls/5": () => (calls.some((c) => c.path.endsWith("/merge")) && queue.length === 0 ? { ...prNow, merged: true, merge_commit_sha: MERGED } : prNow),
		"GET /repos/acme/web": repo,
		"POST /repos/acme/web/pulls/5/reviews": review,
		"POST /repos/acme/web/pulls/5/merge": () => queue.shift() ?? null,
		"POST /repos/acme/web/pulls/5/reviews/9/dismissals": dismissal,
	};
	return { calls, request: fakeRequest(answers, calls) };
}
const ask = (m, over = {}) => mergeGrantedForgejoPullRequest({ request: m.request, repo: REPO, number: 5, head: SHA, base: "main", method: "squash", stopped: () => false, wait: async () => {}, ...over });

test("Forgejo's merging file merges into the judged branch alone, and reads the stop again before each new attempt", async () => {
	for (const base of ["production", undefined, null, ""]) {
		const m = merging();
		const got = await ask(m, { base });
		assert.deepEqual(got, { merged: false, reason: base === "production" ? "not-job-pull-request" : "unknown" });
		assert.ok(!m.calls.some((c) => c.method !== "GET"));
	}
	let asked = 0;
	const m = merging({ merges: [refused(405, true), refused(405, true)] });
	assert.deepEqual(await ask(m, { stopped: async () => (asked += 1) > 1 }), { merged: false, reason: "stop-switch", approval: "dismissed" });
	assert.equal(m.calls.filter((c) => c.path.endsWith("/merge")).length, 1);
	// Pointed at another branch, pushed to or closed while Forgejo still checked it: nothing more is asked.
	for (const [now, reason] of [[pr({ base: { ref: "production" } }), "not-job-pull-request"], [pr({ head: { sha: "e".repeat(40) } }), "head-moved"], [pr({ state: "closed" }), "no-pull-request"]]) {
		const calls = [];
		const later = merging({ merges: [refused(405, true), null] });
		const request = async (method, path, body) => { calls.push(path); return method === "GET" && path.endsWith("/pulls/5") && calls.some((c) => c.endsWith("/merge")) ? now : later.request(method, path, body); };
		assert.deepEqual(await ask({ request }), { merged: false, reason, approval: "dismissed" });
		assert.equal(calls.filter((c) => c.endsWith("/merge")).length, 1, reason);
	}
});

test("Forgejo's merging file approves the head and merges it at that head, with the grant's method", async () => {
	const m = merging();
	assert.deepEqual(await ask(m), { merged: true, mergeCommit: MERGED });
	const writes = m.calls.filter((c) => c.method === "POST");
	assert.deepEqual(writes.map((c) => c.path), ["/repos/acme/web/pulls/5/reviews", "/repos/acme/web/pulls/5/merge"]);
	assert.deepEqual(writes[0].body, { event: "APPROVED", commit_id: SHA, body: FORGEJO_APPROVAL_BODY });
	assert.deepEqual(writes[1].body, { Do: "squash", head_commit_id: SHA }, "never a forced merge");
	// No method: the repository's default style, and never a manual one.
	const d = merging({ repo: { default_merge_style: "rebase-merge" } });
	await ask(d, { method: null });
	assert.equal(d.calls.find((c) => c.path.endsWith("/merge")).body.Do, "rebase-merge");
	const manual = merging({ repo: { default_merge_style: "manually-merged" } });
	assert.deepEqual(await ask(manual, { method: null }), { merged: false, reason: "unknown" });
	assert.ok(!manual.calls.some((c) => c.method === "POST"));
});

test("it writes nothing on a pull request that moved, closed, is a draft, or while merging is stopped", async () => {
	for (const [over, reason] of [[{ head: { ...pr().head, sha: "e".repeat(40) } }, "head-moved"], [{ state: "closed" }, "no-pull-request"], [{ merged: true }, "no-pull-request"], [{ draft: true }, "draft"]]) {
		const m = merging({ prNow: pr(over) });
		assert.deepEqual(await ask(m), { merged: false, reason });
		assert.ok(!m.calls.some((c) => c.method === "POST"), reason);
	}
	for (const stopped of [() => true, () => { throw new Error("valkey"); }, () => null]) {
		const m = merging();
		assert.deepEqual(await ask(m, { stopped }), { merged: false, reason: "stop-switch" });
		assert.ok(!m.calls.some((c) => c.method === "POST"));
	}
	assert.deepEqual(await ask(merging(), { method: "octopus" }), { merged: false, reason: "unknown" });
	assert.deepEqual(await ask(merging(), { head: "short" }), { merged: false, reason: "unknown" });
});

test("a refused approval is merge-refused with nothing to take back; a refused merge takes its approval back", async () => {
	assert.deepEqual(await ask(merging({ review: refused(422) })), { merged: false, reason: "merge-refused", approval: "none" });
	for (const [error, reason] of [[refused(409), "head-moved"], [refused(405), "merge-refused"], [refused(422), "merge-refused"], [refused(403), "merge-refused"], [refused(404), "unknown"]]) {
		const m = merging({ merges: [error] });
		assert.deepEqual(await ask(m), { merged: false, reason, approval: "dismissed" }, reason);
		assert.equal(m.calls.filter((c) => c.path.endsWith("/merge")).length, 1, "only a try-again-later is asked again");
		assert.equal(m.calls.filter((c) => c.method === "GET").length, 1, "a clear no is not read after");
		assert.deepEqual(m.calls.at(-1), { method: "POST", path: "/repos/acme/web/pulls/5/reviews/9/dismissals", body: { message: m.calls.at(-1).body.message } });
	}
	assert.deepEqual(await ask(merging({ merges: [refused(405)], dismissal: refused(403) })), { merged: false, reason: "merge-refused", approval: "standing" });
	assert.deepEqual(await ask(merging({ merges: [refused(405)], review: {} })), { merged: false, reason: "merge-refused", approval: "standing" });
});

// Issue #1665: an answer that never came. `then` is what the pull request reads as after the merge was asked, the last one from there on.
const SELF = 3;
const done = pr({ state: "closed", merged: true, merge_commit_sha: MERGED });
const lost = new Error("socket hang up");
const own = (over = {}) => ({ id: 9, user: { id: SELF }, commit_id: SHA, state: "APPROVED", dismissed: false, body: FORGEJO_APPROVAL_BODY, ...over });

function losing({ approve = { id: 9 }, merges = [null], then = [pr()], lists = [[]], dismiss = () => null } = {}) {
	const calls = [];
	const queue = [...merges];
	const left = [...then];
	const pages = [...lists];
	const next = (some) => (some.length > 1 ? some.shift() : some[0]);
	const said = (answer) => { if (answer instanceof Error) throw answer; return answer; };
	const request = async (method, path, body) => {
		calls.push({ method, path, body });
		if (path.endsWith("/merge")) return said(queue.shift());
		const taken = /reviews\/(\d+)\/dismissals$/.exec(path);
		if (taken) return said(dismiss(Number(taken[1])));
		if (method === "POST") return said(approve);
		const page = /reviews\?limit=50&page=(\d+)$/.exec(path);
		if (page) { const list = page[1] === "1" ? (pages.now = next(pages)) : pages.now; return said(typeof list === "function" ? list(Number(page[1])) : page[1] === "1" || !Array.isArray(list) ? list : []); }
		return said(calls.some((c) => c.path.endsWith("/merge")) && queue.length === 0 ? next(left) : pr());
	};
	const count = (end) => calls.filter((c) => c.path.endsWith(end)).length;
	return { calls, request, count, dismissed: () => calls.flatMap((c) => /reviews\/(\d+)\/dismissals$/.exec(c.path)?.[1] ?? []).map(Number) };
}

test("a merge Forgejo made without its answer arriving is a merge, and is never asked for twice (issue #1665)", async () => {
	for (const error of [lost, refused(502), refused(408)]) {
		const m = losing({ merges: [error], then: [done] });
		assert.deepEqual(await ask(m, { self: SELF }), { merged: true, mergeCommit: MERGED });
		assert.deepEqual([m.count("/merge"), m.count("/dismissals")], [1, 0]);
	}
	const slow = losing({ merges: [lost], then: [refused(502), pr(), done] });
	assert.deepEqual(await ask(slow), { merged: true, mergeCommit: MERGED }, "Forgejo still at it");
	assert.equal(slow.count("/merge"), 1);
	const second = losing({ merges: [refused(405, true), lost], then: [done] });
	assert.deepEqual([await ask(second), second.count("/merge")], [{ merged: true, mergeCommit: MERGED }, 2], "lost on the try after a try-again-later");
	for (const [at, looks] of [[pr(), SETTLE_LOOKS], [refused(502), SETTLE_LOOKS], [pr({ state: "closed" }), SETTLE_LOOKS], [{ ...done, head: { sha: "e".repeat(40) } }, 1], [{ ...done, base: { ref: "production" } }, 1]]) {
		const m = losing({ merges: [lost, null], then: [at] });
		// Nothing left in the queue but a merge that must never be asked for.
		const got = await ask({ request: async (method, path, body) => (method === "GET" && path.endsWith("/pulls/5") && m.count("/merge") > 0 ? (m.calls.push({ method, path }), at instanceof Error ? Promise.reject(at) : at) : m.request(method, path, body)) }, { self: SELF });
		assert.deepEqual(got, { merged: false, reason: "unknown", approval: "dismissed" }, JSON.stringify(at));
		assert.deepEqual([m.count("/merge"), m.count("/pulls/5"), m.dismissed()], [1, 1 + looks, [9]]);
	}
});

test("an approval without an answer is looked for, and only the merge identity's own is taken back (issue #1665)", async () => {
	const others = [own({ id: 1, user: { id: 5 } }), own({ id: 2, commit_id: "e".repeat(40) }), own({ id: 3, dismissed: true }), own({ id: 4, state: "REQUEST_CHANGES" }), own({ id: 5, body: "Looks good to me" })];
	for (const [lists, over, approval, taken] of [
		[[[...others, own()]], {}, "dismissed", [9]],
		[[[own()]], { dismiss: () => refused(403) }, "standing", [9]],
		[[others], {}, "none", []],
		[[[], lost, [own()]], {}, "dismissed", [9]],
		[[(page) => (page === 1 ? others : page === 2 ? [own()] : [])], {}, "dismissed", [9]],
		[[lost], {}, "standing", []],
		[[null], {}, "standing", []],
		[[() => others], {}, "standing", []],
	]) {
		for (const approve of [lost, refused(502), refused(408)]) {
			const m = losing({ approve, lists: [...lists], ...over });
			assert.deepEqual(await ask(m, { self: SELF }), { merged: false, reason: "unknown", approval });
			assert.deepEqual([m.dismissed(), m.count("/merge"), m.count("/pulls/5/reviews")], [taken, 0, 1]);
		}
	}
	// An answer without an id, and a merge that is refused after it.
	const empty = losing({ approve: null, merges: [refused(405)], lists: [[...others, own()]] });
	assert.deepEqual(await ask(empty, { self: SELF }), { merged: false, reason: "merge-refused", approval: "dismissed" });
	assert.deepEqual([empty.dismissed(), empty.count("/merge")], [[9], 1]);
	const nobody = losing({ approve: lost, lists: [[own()]] });
	assert.deepEqual(await ask(nobody), { merged: false, reason: "unknown", approval: "standing" }, "an account that does not know itself touches nothing");
	assert.deepEqual(nobody.dismissed(), []);
});

test("Forgejo's try-again-later is asked again a bounded number of times, a wait apart", async () => {
	const waits = [];
	const m = merging({ merges: [refused(405, true), refused(405, true), null] });
	assert.deepEqual(await ask(m, { wait: async (ms) => waits.push(ms) }), { merged: true, mergeCommit: MERGED });
	assert.equal(waits.length, 2);
	const never = merging({ merges: Array.from({ length: 10 }, () => refused(405, true)) });
	const waited = [];
	assert.deepEqual(await ask(never, { wait: async (ms) => waited.push(ms) }), { merged: false, reason: "merge-refused", approval: "dismissed" });
	assert.equal(never.calls.filter((c) => c.path.endsWith("/merge")).length, FORGEJO_MERGE_TRIES);
	assert.equal(waited.length, FORGEJO_MERGE_TRIES - 1, "no wait after the last try");
});

// -- the gate on Forgejo, end to end ------------------------------------------------------------------------------------

const GRANT = { paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "forgejo", repository: REPO, flow: "tidy-docs", task: "Fix broken links in docs/.", mergeGrant: GRANT } };
const LABEL = { on: { type: "label", any: ["pi:docs"] }, run: { kind: "forgejo", flow: "tidy-docs", mergeGrant: { ...GRANT, from: ["label"] } } };
const record = { jobId: "repeat:docs:1", outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };
const cronJob = { id: "repeat:docs:1", data: { kind: "forgejo", repo: REPO, cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" } } };

/** A Forgejo with the lab's repository: the jobs' token reads, the merge identity's (an admin) reads the rule and writes. */
function forgejo() {
	const calls = [];
	const state = { merged: false };
	const branch = (admin) => ({ protected: true, required_approvals: 1, enable_status_check: true, status_check_contexts: ["test"], effective_branch_protection_name: admin ? "main" : "" });
	const as = (who) => async (method, path, body) => {
		calls.push({ who, method, path, body });
		const key = `${method} ${path}`;
		const answers = {
			"GET /repos/acme/web": { default_branch: "main", default_merge_style: "merge" },
			"GET /repos/acme/web/pulls?state=open&limit=50&page=1": state.merged ? [] : [pr()],
			"GET /repos/acme/web/pulls?state=open&limit=50&page=2": [],
			[`GET /repos/acme/web/compare/main...${SHA}`]: { total_commits: 1 },
			[`GET /repos/acme/web/compare/${BASE}...${SHA}`]: { total_commits: 1 },
			"GET /repos/acme/web/branches/pi/issue-cron-docs": { commit: { id: SHA } },
			"GET /repos/acme/web/branches/main": branch(who === "merge"),
			"GET /repos/acme/web/pulls/5": { ...pr(), ...(state.merged && { merged: true, state: "closed", merge_commit_sha: MERGED }) },
			[`GET /repos/acme/web/commits/${SHA}/status?limit=50&page=1`]: { statuses: [{ context: "test", status: "success" }], total_count: 1 },
			[`GET /repos/acme/web/commits/${SHA}/status?limit=50&page=2`]: { statuses: null, total_count: 0 },
			"GET /repos/acme/web/issues/3": { user: { login: "dev" } },
		};
		const admin = {
			"GET /repos/acme/web/branch_protections/main": { dismiss_stale_approvals: true },
			"GET /repos/acme/web/collaborators/dev/permission": { permission: "write" },
			"POST /repos/acme/web/pulls/5/reviews": { id: 9 },
			"POST /repos/acme/web/pulls/5/merge": () => { state.merged = true; return null; },
		};
		if (Object.hasOwn(answers, key)) return answers[key];
		if (who === "merge" && Object.hasOwn(admin, key)) return typeof admin[key] === "function" ? admin[key]() : admin[key];
		throw refused(who === "merge" ? 404 : 403);
	};
	return { calls, jobs: as("jobs"), merge: as("merge") };
}

function gateOn({ entries = [CRON], identity = true } = {}) {
	const dir = tempDir("pi-merge-gate-forgejo-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: entries }));
	const f = forgejo();
	const recorded = [];
	const queued = [];
	const fetched = [];
	const read = { ...forgejoReads, readChangeSet: async (args) => (fetched.push(args), { changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }) };
	const github = { reads: async () => { throw new Error("GitHub is never asked about a Forgejo run"); } };
	const gate = makeMergeGate({
		triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
		store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, decisionOf: async () => null },
		enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
		forges: {
			github,
			forgejo: forgejoGateAdapter({ reads: async () => ({ request: f.jobs, token: "jobs-token" }), read, selfId: () => 2, admin: async () => (identity ? { request: f.merge } : null), merge: mergeGrantedForgejoPullRequest, remoteUrl: (repo) => `http://forgejo.test/${repo}.git` }),
		},
	});
	return { gate, f, recorded, queued, fetched };
}

test("a Forgejo cron run in shadow mode would merge, read with the jobs' token and the identity's admin reads, writing nothing", async () => {
	const h = gateOn();
	assert.deepEqual(await h.gate.afterRun({ job: cronJob, record }), { queued: true, pin: "push", head: "a".repeat(40) });
	const subject = h.queued[0].subject;
	assert.equal(subject.kind, "forgejo");
	assert.deepEqual(await h.gate.check(subject), { outcome: "would-merge", reason: null });
	const decision = h.recorded.at(-1).decision;
	assert.equal(decision.facts.branch, "ready");
	assert.equal(decision.head, SHA);
	assert.deepEqual(h.fetched.map((a) => [a.remoteUrl, a.base, a.head, a.token]), [["http://forgejo.test/acme/web.git", BASE, SHA, "jobs-token"]]);
	assert.ok(!h.f.calls.some((c) => c.method !== "GET"), "shadow writes nothing");
	assert.ok(h.f.calls.filter((c) => c.who === "merge").every((c) => c.path.includes("/branch_protections/") || c.path === "/repos/acme/web/branches/main"), "the identity reads only what an admin alone may");
	// Without the identity, the rule cannot be read: the branch is unknown, and shadow still decides on the rest.
	const bare = gateOn({ identity: false });
	await bare.gate.afterRun({ job: cronJob, record });
	assert.deepEqual(await bare.gate.check(bare.queued[0].subject), { outcome: "would-merge", reason: null });
	assert.equal(bare.recorded.at(-1).decision.facts.branch, "unknown");
});

test("a Forgejo cron run in merge mode is approved and merged at its head by the identity alone", async () => {
	const h = gateOn({ entries: [{ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge", method: "squash" } } }] });
	await h.gate.afterRun({ job: cronJob, record });
	assert.deepEqual(await h.gate.check(h.queued[0].subject), { outcome: "merged", reason: null });
	assert.equal(h.recorded.at(-1).decision.mergeCommit, MERGED);
	const writes = h.f.calls.filter((c) => c.method === "POST");
	assert.deepEqual(writes.map((c) => [c.who, c.path]), [["merge", "/repos/acme/web/pulls/5/reviews"], ["merge", "/repos/acme/web/pulls/5/merge"]]);
	assert.deepEqual(writes[1].body, { Do: "squash", head_commit_id: SHA });
	// No identity: left, nothing written.
	const bare = gateOn({ identity: false, entries: [{ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge" } } }] });
	await bare.gate.afterRun({ job: cronJob, record });
	assert.deepEqual(await bare.gate.check(bare.queued[0].subject), { outcome: "left", reason: "merge-identity-missing" });
	assert.ok(!bare.f.calls.some((c) => c.method !== "GET"));
});

test("a Forgejo label run's author is read with the identity, and unknown without it", async () => {
	const labelJob = { id: "forgejo:3:1", data: { kind: "forgejo", repo: REPO, flow: "tidy-docs", target: { type: "issue", number: 3 }, trigger: { event: "issues", action: "label_updated", matched: { index: 0, type: "label", label: "pi:docs" } } } };
	const subject = gateSubjectOf(labelJob, { ...record, jobId: "forgejo:3:1" });
	assert.equal(subject?.type, "label", "a Forgejo label run is a gate subject");
	const branchOf = { "GET /repos/acme/web/pulls?state=open&limit=50&page=1": [pr({ head: { ref: "pi/issue-3", sha: SHA, repo: { full_name: REPO } } })] };
	for (const [identity, author] of [[true, "writer"], [false, "unknown"]]) {
		const h = gateOn({ entries: [LABEL], identity });
		const jobs = h.f.jobs;
		const gate = makeMergeGate({
			triggersPath: (() => { const p = join(tempDir("pi-merge-gate-forgejo-"), "t.json"); writeFileSync(p, JSON.stringify({ version: 17, triggers: [LABEL] })); return p; })(),
			now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
			store: { ...barStandIn(), record: async (r) => (h.recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, decisionOf: async () => null },
			enqueue: async () => {},
			forges: { forgejo: forgejoGateAdapter({ reads: async () => ({ request: async (m, p, b) => (Object.hasOwn(branchOf, `${m} ${p}`) ? branchOf[`${m} ${p}`] : jobs(m, p, b)), token: "t" }), read: { ...forgejoReads, readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 1 }) }, selfId: () => 2, admin: async () => (identity ? { request: h.f.merge } : null), remoteUrl: () => "http://forgejo.test/x.git" }) },
		});
		await gate.check({ ...subject, pin: "push", head: SHA });
		assert.equal(h.recorded.at(-1).decision.facts.author, author, String(identity));
	}
});
