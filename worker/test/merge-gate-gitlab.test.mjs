import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gitlabBranchWord, gitlabGateAdapter, secondAccount } from "../src/merge-gate-forges.mjs";
import * as gitlabReads from "../src/merge-gate-gitlab-reads.mjs";
import { accessLevelOf, branchRequirementsOf, branchTipOf, checksStateOf, findJobPullRequest, GITLAB_PAGES, issueAuthorCanWrite, makeGitLabRequest, mergeBaseOf, pullRequestStateOf } from "../src/merge-gate-gitlab-reads.mjs";
import { GITLAB_MERGE_TRIES, GITLAB_MERGE_WAIT_MS, mergeGrantedGitLabMergeRequest } from "../src/merge-gate-gitlab.mjs";
import { makeMergeGate } from "../src/merge-gate.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issues #1231 and #1250: merge grants on GitLab. The answers faked here are shaped as GitLab CE 19.6.2 gave them on 2026-12-27
// (fixtures/merge-lab/gitlab.json); nothing here reaches a network.
const LAB = JSON.parse(readFileSync(new URL("./fixtures/merge-lab/gitlab.json", import.meta.url), "utf8"));
const answered = (label) => { const c = LAB.calls.find((x) => x.label === label); assert.ok(c, `the lab recorded "${label}"`); return c; };

const SHA = "a".repeat(40);
const BASE = "b".repeat(40);
const MERGED = "c".repeat(40);
const REPO = "acme/sub/web";
const P = "/projects/acme%2Fsub%2Fweb";
const refused = (status) => Object.assign(new Error(`gitlab returned ${status}`), { status });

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
const page = (path, query, n) => `GET ${P}${path}?${query === "" ? "" : `${query}&`}per_page=100&page=${n}`;
const mrs = (n) => page("/merge_requests", "state=opened&source_branch=pi%2Fissue-cron-docs", n);
const mr = (over = {}) => ({ iid: 7, state: "opened", sha: SHA, source_branch: "pi/issue-cron-docs", target_branch: "main", source_project_id: 11, target_project_id: 11, author: { id: 2 }, draft: false, ...over });

const rule = (merge, push = [{ access_level: 40 }], name = "main") => ({ name, merge_access_levels: merge, push_access_levels: push });

// -- the reads -------------------------------------------------------------------------------------------------------------

test("the run's merge request is the project's own open one from its branch, its whole path the project's id", async () => {
	const calls = [];
	const fork = mr({ iid: 8, source_project_id: 99 });
	const request = fakeRequest({ [mrs(1)]: [fork, mr()], [mrs(2)]: [] }, calls);
	assert.deepEqual(await findJobPullRequest({ request, repo: REPO, branch: "pi/issue-cron-docs" }), { number: 7, head: SHA, base: "main", authorId: 2, draft: false });
	assert.ok(calls.every((c) => c.path.startsWith(P)), "the path is never split");
	assert.equal((await findJobPullRequest({ request: fakeRequest({ [mrs(1)]: [mr({ work_in_progress: true })], [mrs(2)]: [] }), repo: REPO, branch: "pi/issue-cron-docs" })).draft, true);
	assert.deepEqual(await findJobPullRequest({ request: fakeRequest({ [mrs(1)]: [mr(), mr({ iid: 9 })], [mrs(2)]: [] }), repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true });
	assert.equal(await findJobPullRequest({ request: fakeRequest({ [mrs(1)]: [fork], [mrs(2)]: [] }), repo: REPO, branch: "pi/issue-cron-docs" }), null, "a fork's is never the run's");
	const endless = async () => [mr({ iid: 100, source_branch: "other" })];
	assert.deepEqual(await findJobPullRequest({ request: endless, repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true }, "past the pages read, not known");
	assert.equal(await findJobPullRequest({ request: fakeRequest({ [mrs(1)]: refused(403) }), repo: REPO, branch: "pi/issue-cron-docs" }), null);
	assert.deepEqual(await findJobPullRequest({ request: fakeRequest({ [mrs(1)]: [mr()], [mrs(2)]: { message: "?" } }), repo: REPO, branch: "pi/issue-cron-docs" }), { ambiguous: true }, "a page that is not a list is not the end");
	await assert.rejects(findJobPullRequest({ request: fakeRequest({ [mrs(1)]: refused(500) }), repo: REPO, branch: "pi/issue-cron-docs" }));
});

test("a branch's tip, GitLab's own merge base, and a merge request's state", async () => {
	const request = fakeRequest({
		[`GET ${P}/repository/branches/pi%2Fissue-cron-docs`]: { commit: { id: SHA } },
		[`GET ${P}/repository/merge_base?refs[]=main&refs[]=${SHA}`]: { id: BASE },
		[`GET ${P}/merge_requests/7`]: mr({ state: "merged", squash_commit_sha: MERGED }),
		[`GET ${P}/merge_requests/8`]: mr({ state: "closed" }),
		[`GET ${P}/merge_requests/9`]: mr({ draft: true }),
		[`GET ${P}/merge_requests/10`]: mr({ draft: undefined, work_in_progress: true }),
		[`GET ${P}/merge_requests/11`]: mr({ draft: undefined }),
		[`GET ${P}/merge_requests/12`]: mr({ draft: false, work_in_progress: true }),
		[`GET ${P}/merge_requests/13`]: mr({ draft: undefined, work_in_progress: false }),
	});
	assert.equal(await branchTipOf({ request, repo: REPO, branch: "pi/issue-cron-docs" }), SHA);
	assert.equal(await branchTipOf({ request, repo: REPO, branch: "gone" }), null);
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "main", head: SHA }), BASE);
	assert.equal(await mergeBaseOf({ request, repo: REPO, base: "develop", head: SHA }), null);
	assert.deepEqual(await pullRequestStateOf({ request, repo: REPO, number: 7 }), { merged: true, closed: true, head: SHA, mergeCommit: MERGED, draft: false });
	assert.deepEqual(await pullRequestStateOf({ request, repo: REPO, number: 8 }), { merged: false, closed: true, head: SHA, mergeCommit: null, draft: false });
	// Issue #1520: a draft as the merge adapter reads one, and no word at all is not "ready".
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 9 })).draft, true);
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 10 })).draft, true, "the older work_in_progress");
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 11 })).draft, null, "no boolean in the answer");
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 12 })).draft, true, "either word, as the merge adapter reads them");
	assert.equal((await pullRequestStateOf({ request, repo: REPO, number: 13 })).draft, false, "the older word alone");
});

test("checks: every pipeline of the head, the worst holding; anything still to run waits; an unknown status fails", async () => {
	const at = (...pages) => fakeRequest(Object.fromEntries([...pages, []].map((list, i) => [page("/pipelines", `sha=${SHA}`, i + 1), list])));
	const p = (id, status) => ({ id, status });
	assert.deepEqual(await checksStateOf({ request: at([p(1, "success")]), repo: REPO, sha: SHA }), { state: "passed", names: ["pipeline 1"] });
	assert.equal((await checksStateOf({ request: at([p(1, "success"), p(2, "failed")]), repo: REPO, sha: SHA })).state, "failed", "a failed branch pipeline is not hidden");
	assert.equal((await checksStateOf({ request: at([p(2, "failed"), p(3, "success")]), repo: REPO, sha: SHA })).state, "failed", "nor by a later pass");
	assert.equal((await checksStateOf({ request: at([p(2, "running"), p(3, "success")]), repo: REPO, sha: SHA })).state, "pending", "one still running waits");
	for (const status of ["canceled", "skipped", "something-new"]) assert.equal((await checksStateOf({ request: at([p(1, status)]), repo: REPO, sha: SHA })).state, "failed", status);
	for (const status of ["running", "pending", "created", "manual", "scheduled"]) assert.equal((await checksStateOf({ request: at([p(1, status)]), repo: REPO, sha: SHA })).state, "pending", status);
	assert.equal((await checksStateOf({ request: at([]), repo: REPO, sha: SHA })).state, "none");
	assert.equal((await checksStateOf({ request: at([p(1, "success")], [p(2, "failed")]), repo: REPO, sha: SHA })).state, "failed", "read to an empty page");
	const endless = async () => [p(1, "success")];
	assert.equal((await checksStateOf({ request: endless, repo: REPO, sha: SHA })).state, "unreadable");
	assert.equal((await checksStateOf({ request: at([p(1, "constructor")]), repo: REPO, sha: SHA })).state, "failed", "a status named like an Object key is still unknown");
	assert.equal((await checksStateOf({ request: fakeRequest({ [page("/pipelines", `sha=${SHA}`, 1)]: [p(1, "success")], [page("/pipelines", `sha=${SHA}`, 2)]: null }), repo: REPO, sha: SHA })).state, "unreadable", "a page that is not a list is not the end");
	assert.equal((await checksStateOf({ request: fakeRequest({}), repo: REPO, sha: SHA })).state, "unreadable");
});

test("the merge request's own head pipeline counts too: a merged-results pipeline runs on the merge ref, never listed by the head", async () => {
	const at = (head, over = {}, answers = {}) => fakeRequest({ [page("/pipelines", `sha=${SHA}`, 1)]: [{ id: 1, status: "success" }], [page("/pipelines", `sha=${SHA}`, 2)]: [], [`GET ${P}/merge_requests/7`]: mr({ head_pipeline: head, ...over }), ...answers });
	assert.deepEqual(await checksStateOf({ request: at({ id: 9, sha: SHA, status: "failed" }), repo: REPO, sha: SHA, pullRequest: 7 }), { state: "failed", names: ["pipeline 1", "pipeline 9"] });
	assert.equal((await checksStateOf({ request: at({ id: 9, sha: SHA, status: "running" }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "pending");
	assert.deepEqual(await checksStateOf({ request: at({ id: 1, sha: SHA, status: "success" }), repo: REPO, sha: SHA, pullRequest: 7 }), { state: "passed", names: ["pipeline 1"] }, "one pipeline counted once");
	assert.equal((await checksStateOf({ request: at(null), repo: REPO, sha: SHA, pullRequest: 7 })).state, "passed");
	assert.equal((await checksStateOf({ request: at({ id: 9, status: "success" }, { sha: "e".repeat(40) }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "unreadable", "a merge request moved since");
	assert.equal((await checksStateOf({ request: at({ status: "success" }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "unreadable");
	// It stays the commit before's until a new one exists, which says nothing of this commit: neither that it failed, nor that it passed.
	const older = "e".repeat(40);
	const none = { [page("/pipelines", `sha=${SHA}`, 1)]: [] };
	const state = async (head, answers) => (await checksStateOf({ request: at(head, {}, answers), repo: REPO, sha: SHA, pullRequest: 7 })).state;
	for (const ref of ["refs/merge-requests/7/head", "pi/issue-cron-docs", undefined]) {
		assert.equal(await state({ id: 9, sha: older, ref, status: "failed" }), "passed", String(ref));
		assert.equal(await state({ id: 9, sha: older, ref, status: "success" }, none), "none", String(ref));
	}
	// A merged-results one runs on a commit of the target and the head: it counts for the head that commit was made of.
	const merged = (status) => ({ id: 9, sha: MERGED, ref: "refs/merge-requests/7/merge", status });
	const made = (...parent_ids) => ({ [`GET ${P}/repository/commits/${MERGED}`]: { id: MERGED, parent_ids } });
	assert.equal(await state(merged("failed"), made(BASE, SHA)), "failed");
	assert.equal(await state(merged("success"), { ...none, ...made(BASE, SHA) }), "passed");
	assert.equal(await state(merged("success"), { ...none, ...made(BASE, older) }), "none", "made of the commit before");
	assert.equal(await state(merged("success"), { ...none, [`GET ${P}/repository/commits/${MERGED}`]: refused(404) }), "unreadable");
});

test("an issue author may write as a Developer or above; no member is no write; an unread level is unknown", async () => {
	const member = (answer) => fakeRequest({ [`GET ${P}/issues/3`]: { author: { id: 5 } }, [`GET ${P}/members/all/5`]: answer });
	assert.equal(await issueAuthorCanWrite({ request: member({ access_level: 30 }), repo: REPO, number: 3 }), true);
	assert.equal(await issueAuthorCanWrite({ request: member({ access_level: 50 }), repo: REPO, number: 3 }), true);
	assert.equal(await issueAuthorCanWrite({ request: member({ access_level: 20 }), repo: REPO, number: 3 }), false);
	assert.equal(await issueAuthorCanWrite({ request: member(refused(404)), repo: REPO, number: 3 }), false, "GitLab's answer for no member");
	assert.equal(await issueAuthorCanWrite({ request: member(refused(403)), repo: REPO, number: 3 }), null);
	assert.equal(await accessLevelOf({ request: member({}), repo: REPO, userId: 5 }), null);
});

test("readiness: protected so the jobs' account can neither merge nor push, and pipelines must succeed", async () => {
	const at = (rules, project = { only_allow_merge_if_pipeline_succeeds: true }, botLevel = { access_level: 30 }, now = { protected: true }) => fakeRequest({
		[`GET ${P}/repository/branches/main`]: now,
		[page("/protected_branches", "", 1)]: rules, [page("/protected_branches", "", 2)]: [],
		[`GET ${P}`]: project, [`GET ${P}/members/all/2`]: botLevel,
	});
	const word = async (...args) => gitlabBranchWord(await branchRequirementsOf({ request: at(...args), repo: REPO, branch: "main", selfId: 2 }));
	assert.equal(await word([rule([{ access_level: 40 }])]), "ready");
	assert.equal(await word([rule([{ access_level: 40 }], [{ access_level: 0 }])]), "ready", "no one pushes");
	assert.equal(await word([]), "jobs-can-merge", "unprotected: the jobs' token pushes straight to it");
	assert.equal(await word([rule([{ access_level: 30 }])]), "jobs-can-merge", "Developers merge, and the jobs are one");
	assert.equal(await word([rule([{ access_level: 40 }], [{ access_level: 30 }])]), "jobs-can-merge", "Developers push");
	assert.equal(await word([rule([{ access_level: 40 }, { user_id: 2 }])]), "jobs-can-merge", "the jobs' account by name");
	assert.equal(await word([rule([{ access_level: 40 }]), rule([{ access_level: 30 }], [{ access_level: 40 }], "ma*")]), "jobs-can-merge", "the most permissive matching rule applies");
	assert.equal(await word([rule([{ access_level: 40 }]), rule([{ access_level: 30 }], [{ access_level: 40 }], "release/*")]), "ready", "a rule for other branches does not");
	assert.equal(await word([rule([{ group_id: 9 }])]), "unknown", "a group's members are not read");
	assert.equal(await word([rule([{ access_level: 40 }])], { only_allow_merge_if_pipeline_succeeds: false }), "no-checks");
	assert.equal(await word([rule([{ access_level: 40 }])], {}), "unknown");
	assert.equal(await word([rule([{ access_level: 40 }])], undefined, refused(403)), "unknown", "the jobs' level unread");
	assert.equal(await word([rule([{ user_id: 77 }], [{ access_level: 0 }])], undefined, { access_level: 40 }), "jobs-can-merge", "a Maintainer can change the rules themselves");
	assert.equal(await branchRequirementsOf({ request: fakeRequest({}), repo: REPO, branch: "main", selfId: 2 }), null);
	assert.equal(gitlabBranchWord(null), "unknown");
	// Measured (issue #1250): a rule removed and made again within a second is listed while GitLab goes by the branch having none.
	const stale = answered("the branch under a stale rule, by the jobs' account").answer;
	const listed = answered("the rules at the same moment").answer;
	assert.deepEqual([stale.protected, listed.some((r) => r.name === "main")], [false, true]);
	assert.equal(answered("merge by the jobs' account under a stale rule").answer.state, "merged", "a Developer, into a branch its rule keeps for Maintainers");
	assert.equal(await word(listed, undefined, undefined, stale), "jobs-can-merge", "the branch's own word, not the rules'");
	assert.equal(await word(listed, undefined, undefined, answered("the branch under its rule, by the jobs' account").answer), "ready");
	assert.equal(await word(listed, undefined, undefined, {}), "unknown", "a branch that says neither");
	// Doctor's question: may the merge identity merge there.
	const may = async (rules, level) => (await branchRequirementsOf({ request: async (method, path, body) => (path === `${P}/members/all/3` ? level : at(rules)(method, path, body)), repo: REPO, branch: "main", selfId: 2, mergerId: 3 })).mergerCanMerge;
	assert.equal(await may([rule([{ access_level: 40 }])], { access_level: 40 }), true);
	assert.equal(await may([rule([{ access_level: 40 }])], { access_level: 30 }), false);
	assert.equal(await may([rule([{ access_level: 0 }], [{ access_level: 40 }])], { access_level: 40 }), false, "who may push is not who may merge");
	assert.equal(await may([rule([{ access_level: 40 }])], {}), null, "a level unread");
	assert.equal((await branchRequirementsOf({ request: at([rule([{ access_level: 40 }])]), repo: REPO, branch: "main", selfId: 2 })).mergerCanMerge, undefined);
});

test("GitLab's request: its token in PRIVATE-TOKEN, no redirects, and a refusal carrying its status and nothing of its body", async () => {
	const seen = [];
	const responses = [{ ok: true, status: 200, text: async () => '{"id":1}' }, { ok: false, status: 405, text: async () => '{"message":"secret"}' }];
	const request = makeGitLabRequest({ apiUrl: "https://gitlab.test/", token: "glpat", fetchFn: async (url, init) => (seen.push({ url, init }), responses.shift()) });
	assert.deepEqual(await request("GET", `${P}`), { id: 1 });
	assert.equal(seen[0].url, `https://gitlab.test/api/v4${P}`);
	assert.deepEqual([seen[0].init.headers["PRIVATE-TOKEN"], seen[0].init.redirect], ["glpat", "error"]);
	await assert.rejects(request("PUT", "/x", {}), (e) => e.status === 405 && !e.message.includes("secret"));
});

// -- the merging file ---------------------------------------------------------------------------------------------------

function merging({ now = mr(), approve = null, merges = { state: "merged", merge_commit_sha: MERGED }, unapprove = null } = {}) {
	const calls = [];
	const request = fakeRequest({ [`GET ${P}/merge_requests/7`]: now, [`POST ${P}/merge_requests/7/approve`]: approve, [`PUT ${P}/merge_requests/7/merge`]: merges, [`POST ${P}/merge_requests/7/unapprove`]: unapprove }, calls);
	return { calls, request };
}
const ask = (m, over = {}) => mergeGrantedGitLabMergeRequest({ request: m.request, repo: REPO, number: 7, head: SHA, base: "main", method: null, stopped: () => false, wait: async () => {}, ...over });

test("GitLab's merging file approves the head and merges it at that head, squashing only when asked", async () => {
	const m = merging();
	assert.deepEqual(await ask(m), { merged: true, mergeCommit: MERGED });
	const writes = m.calls.filter((c) => c.method !== "GET");
	assert.deepEqual(writes.map((c) => [c.method, c.path, c.body]), [["POST", `${P}/merge_requests/7/approve`, { sha: SHA }], ["PUT", `${P}/merge_requests/7/merge`, { sha: SHA, squash: false, should_remove_source_branch: false }]]);
	const s = merging({ merges: { state: "merged", squash_commit_sha: MERGED } });
	assert.deepEqual(await ask(s, { method: "squash" }), { merged: true, mergeCommit: MERGED });
	assert.equal(s.calls.at(-1).body.squash, true);
	assert.deepEqual(await ask(merging(), { method: "rebase" }), { merged: false, reason: "unknown" }, "a rebase is left for a person");
});

test("it writes nothing on a merge request that moved, closed, is a draft, or while merging is stopped", async () => {
	for (const [over, reason] of [[{ sha: "e".repeat(40) }, "head-moved"], [{ state: "merged" }, "no-pull-request"], [{ state: "closed" }, "no-pull-request"], [{ draft: true }, "draft"]]) {
		const m = merging({ now: mr(over) });
		assert.deepEqual(await ask(m), { merged: false, reason });
		assert.ok(!m.calls.some((c) => c.method !== "GET"), reason);
	}
	for (const stopped of [() => true, () => { throw new Error("valkey"); }]) {
		const m = merging();
		assert.deepEqual(await ask(m, { stopped }), { merged: false, reason: "stop-switch" });
		assert.ok(!m.calls.some((c) => c.method !== "GET"));
	}
});

test("a refused approval writes nothing more; a refused merge takes the approval back", async () => {
	assert.deepEqual(await ask(merging({ approve: refused(401) })), { merged: false, reason: "merge-refused", approval: "none" });
	for (const [error, reason] of [[refused(409), "head-moved"], [refused(405), "merge-refused"], [refused(406), "merge-refused"], [refused(422), "merge-refused"], [refused(500), "unknown"]]) {
		const m = merging({ merges: error });
		assert.deepEqual(await ask(m), { merged: false, reason, approval: "dismissed" }, reason);
		assert.deepEqual(m.calls.at(-1), { method: "POST", path: `${P}/merge_requests/7/unapprove`, body: undefined });
	}
	assert.deepEqual(await ask(merging({ merges: { state: "opened" } })), { merged: false, reason: "unknown", approval: "dismissed" });
	assert.deepEqual(await ask(merging({ merges: refused(405), unapprove: refused(403) })), { merged: false, reason: "merge-refused", approval: "standing" });
});

test("an approval it gave an earlier head is taken back and the head approved anew: GitLab keeps one over a push and refuses a second (issue #1250)", async () => {
	assert.equal(answered("approve the new head, an older approval standing").status, 401);
	const answers = [refused(401), null];
	const m = merging({ approve: () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; } });
	assert.deepEqual(await ask(m), { merged: true, mergeCommit: MERGED });
	assert.deepEqual(m.calls.filter((c) => c.method !== "GET").map((c) => [c.path.split("/").at(-1), c.body?.sha]), [["approve", SHA], ["unapprove", undefined], ["approve", SHA], ["merge", SHA]]);
	const may = merging({ approve: refused(401), unapprove: refused(404) });
	assert.deepEqual(await ask(may), { merged: false, reason: "merge-refused", approval: "none" }, "an account that may not approve");
	assert.ok(!may.calls.some((c) => c.path.endsWith("/merge")), "nothing is merged unapproved");
	const moved = [refused(401), refused(409)];
	assert.deepEqual(await ask(merging({ approve: () => { throw moved.shift(); } })), { merged: false, reason: "head-moved", approval: "none" });
});

test("a 405 is asked again only while GitLab says it is still checking, at the same head, and a few times (issue #1250)", async () => {
	assert.equal(answered("merge right after main moved").status, 405);
	assert.equal(answered("a merge request right after main moved").answer.detailed_merge_status, "unchecked");
	const tries = async (words, refusals, over = {}) => {
		const waits = [];
		const left = [...refusals];
		let reads = 0;
		const m = merging({ now: () => { reads += 1; return mr(reads === 1 ? {} : { detailed_merge_status: words[Math.min(reads - 2, words.length - 1)], ...over }); }, merges: () => { const e = left.shift(); if (e) throw e; return { state: "merged", merge_commit_sha: MERGED }; } });
		const got = await ask(m, { wait: async (ms) => void waits.push(ms) });
		return [got.merged || got.reason, m.calls.filter((c) => c.path.endsWith("/merge")).length, waits];
	};
	const once = [GITLAB_MERGE_WAIT_MS];
	assert.deepEqual(await tries(["unchecked", "checking"], [refused(405), refused(405)]), [true, 3, [GITLAB_MERGE_WAIT_MS, GITLAB_MERGE_WAIT_MS]]);
	assert.deepEqual(await tries(["mergeable"], [refused(405)]), [true, 2, once], "it knows by now that it can");
	for (const word of ["ci_must_pass", "ci_still_running", "conflict", "draft_status", "discussions_not_resolved", "need_rebase", "not_open", undefined]) assert.deepEqual(await tries([word], [refused(405)]), ["merge-refused", 1, once], String(word));
	for (const word of ["checking", "mergeable"]) assert.deepEqual(await tries([word], Array(9).fill(refused(405))), ["merge-refused", GITLAB_MERGE_TRIES, Array(GITLAB_MERGE_TRIES - 1).fill(GITLAB_MERGE_WAIT_MS)], word);
	assert.deepEqual(await tries(["checking"], [refused(405)], { sha: "e".repeat(40) }), ["head-moved", 1, once], "never at another head");
	assert.deepEqual(await tries(["checking"], [refused(405)], { target_branch: "production" }), ["not-job-pull-request", 1, once], "nor into another branch");
	assert.deepEqual(await tries(["checking"], [refused(405)], { state: "closed" }), ["no-pull-request", 1, once]);
	assert.deepEqual(await tries(["checking"], [refused(422)]), ["merge-refused", 1, []], "only a 405");
});

test("it merges into the branch the gate judged and no other: GitLab's merge names the commit alone (issue #1250)", async () => {
	// Measured: the jobs' account points its own merge request at another branch, and the merge at the same commit goes there.
	assert.deepEqual([answered("the jobs' account points its merge request at another branch").status, answered("merge at the same commit, the target moved").answer.target_branch], [200, "production"]);
	for (const target_branch of ["production", "Main", null, undefined]) {
		const m = merging({ now: mr({ target_branch }) });
		assert.deepEqual(await ask(m), { merged: false, reason: "not-job-pull-request" }, String(target_branch));
		assert.ok(!m.calls.some((c) => c.method !== "GET"));
	}
	for (const base of [undefined, null, ""]) { const m = merging(); assert.deepEqual(await ask(m, { base }), { merged: false, reason: "unknown" }); assert.equal(m.calls.length, 0); }
	assert.equal(answered("merge by an account that may not merge into the branch").status, 401);
	assert.deepEqual(await ask(merging({ merges: refused(401) })), { merged: false, reason: "merge-refused", approval: "dismissed" }, "an account that may not merge there");
});

test("the stop is read again before each new attempt, and ends it with the approval taken back (issue #1250)", async () => {
	for (const late of [async () => true, async () => null, async () => { throw new Error("valkey"); }]) {
		let asked = 0;
		const m = merging({ now: mr({ detailed_merge_status: "checking" }), merges: refused(405) });
		assert.deepEqual(await ask(m, { stopped: async () => { asked += 1; return asked === 1 ? false : late(); } }), { merged: false, reason: "stop-switch", approval: "dismissed" });
		assert.equal(m.calls.filter((c) => c.path.endsWith("/merge")).length, 1, "nothing is asked after it");
	}
});

test("an answer that never came is never taken for a no: an approval is taken back, and a merge that went through is one (issue #1250)", async () => {
	const lost = () => { throw new Error("timed out"); };
	for (const [approve, unapprove, approval] of [[lost, null, "dismissed"], [refused(502), null, "dismissed"], [refused(408), null, "dismissed"], [lost, refused(404), "none"], [lost, refused(500), "standing"], [refused(401), lost, "standing"], [refused(401), refused(502), "standing"], [refused(401), refused(404), "none"]]) {
		const m = merging({ approve, unapprove });
		assert.deepEqual(await ask(m), { merged: false, reason: approve.status === 401 ? "merge-refused" : "unknown", approval });
		assert.ok(!m.calls.some((c) => c.path.endsWith("/merge")));
	}
	const after = async (merges, ...states) => {
		const left = [mr(), ...states];
		const m = merging({ merges, now: () => { const at = left.length > 1 ? left.shift() : left[0]; if (at instanceof Error) throw at; return at; } });
		return [await ask(m), m.calls.filter((c) => c.path.endsWith("/merge")).length];
	};
	const done = mr({ state: "merged", merge_commit_sha: MERGED });
	for (const merges of [lost, refused(502), { state: "locked" }]) assert.deepEqual(await after(merges, done), [{ merged: true, mergeCommit: MERGED }, 1]);
	assert.deepEqual(await after(lost, mr({ state: "locked" }), mr({ state: "locked" }), done), [{ merged: true, mergeCommit: MERGED }, 1], "GitLab still works on it");
	for (const at of [mr(), mr({ state: "locked" }), refused(502), { ...done, sha: "e".repeat(40) }, { ...done, target_branch: "production" }]) assert.deepEqual(await after(lost, at), [{ merged: false, reason: "unknown", approval: "dismissed" }, 1], JSON.stringify(at));
});

test("a jobs' account that administers GitLab makes no branch ready, and neither does one nobody could ask (issue #1250)", async () => {
	assert.equal(answered("the account of an administrator").answer.is_admin, true);
	assert.equal("is_admin" in answered("the account of the jobs").answer, false);
	const ready = {
		[page("/protected_branches", "", 1)]: [rule([{ access_level: 40 }])], [page("/protected_branches", "", 2)]: [], [`GET ${P}`]: { only_allow_merge_if_pipeline_succeeds: true },
		[`GET ${P}/repository/branches/main`]: { protected: true }, [`GET ${P}/members/all/2`]: { access_level: 30 },
	};
	const word = async (user) => (await gitlabGateAdapter({ reads: null, selfId: () => 2, remoteUrl: () => "" }).readiness({ request: fakeRequest({ ...ready, "GET /user": user }), repo: REPO, branch: "main" })).word;
	assert.equal(await word(answered("the account of the jobs").answer), "ready");
	assert.equal(await word({ ...answered("the account of an administrator").answer, id: 2 }), "jobs-can-merge");
	for (const user of [{ id: 9 }, {}, refused(403)]) assert.equal(await word(user), "unknown");
	await assert.rejects(word(refused(502)), "an outage is tried again");
});

test("a grant that names no method follows the project's own squash setting, and a fast-forward's merge commit is the head (issue #1250)", async () => {
	const always = answered("merge naming no squash, the project always squashes");
	assert.deepEqual([always.status, "squash" in always.body], [422, false], "why the setting is read");
	const body = async (over, method) => { const m = merging({ now: mr(over) }); await ask(m, { method }); return m.calls.at(-1).body.squash; };
	assert.equal(await body({ squash_on_merge: true }, null), true);
	assert.equal(await body({ squash_on_merge: false }, null), false);
	assert.equal(await body({}, null), false);
	assert.equal(await body({ squash_on_merge: true }, "merge"), false, "a method the grant names is asked as it stands");
	assert.deepEqual(await ask(merging({ merges: { state: "merged", sha: SHA, merge_commit_sha: null, squash_commit_sha: null } })), { merged: true, mergeCommit: SHA });
	assert.equal(await gitlabReads.pullRequestStateOf({ request: fakeRequest({ [`GET ${P}/merge_requests/7`]: mr({ state: "merged", merge_commit_sha: null, squash_commit_sha: null }) }), repo: REPO, number: 7 }).then((s) => s.mergeCommit), SHA);
});

test("the merge identity is a second account: none while its account is unread, the jobs' own, or not to be told from it (issue #1250)", async () => {
	const answers = [refused(502), { id: 3 }];
	const logged = [];
	let jobs = 2;
	const request = async (method, path) => { assert.deepEqual([method, path], ["GET", "/user"]); const a = answers.shift(); if (a === undefined) throw new Error("read more than once it answered"); if (a instanceof Error) throw a; return a; };
	const access = secondAccount({ forge: "gitlab", request, jobsId: () => jobs, log: (event, fields) => logged.push([event, fields]) });
	assert.equal(await access(), null);
	assert.deepEqual(logged, [["merge_identity_unread", { forge: "gitlab", status: 502 }]]);
	assert.deepEqual(await access(), { request, self: 3 });
	jobs = 3;
	assert.equal(await access(), null, "the jobs' own account");
	for (const none of [null, undefined]) { jobs = none; assert.equal(await access(), null, "the jobs' account not known"); }
	assert.equal(await secondAccount({ forge: "gitlab", request: async () => ({}), jobsId: () => 2 })(), null, "an answer with no id");
});

// -- the gate on GitLab, end to end -----------------------------------------------------------------------------------

const GRANT = { paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "gitlab", repository: REPO, flow: "tidy-docs", task: "Fix broken links in docs/.", mergeGrant: GRANT } };
const record = { jobId: "repeat:docs:1", outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };
const cronJob = { id: "repeat:docs:1", data: { kind: "gitlab", repo: REPO, cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" } } };

test("a GitLab cron run in shadow mode would merge, read with the jobs' token alone, writing nothing", async () => {
	const dir = tempDir("pi-merge-gate-gitlab-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: [CRON] }));
	const calls = [];
	let headPipeline = { id: 1, sha: SHA, status: "success" };
	const jobs = fakeRequest({
		[`GET ${P}`]: { default_branch: "main", only_allow_merge_if_pipeline_succeeds: true },
		[mrs(1)]: [mr()], [mrs(2)]: [],
		[`GET ${P}/repository/branches/pi%2Fissue-cron-docs`]: { commit: { id: SHA } },
		[`GET ${P}/repository/merge_base?refs[]=main&refs[]=${SHA}`]: { id: BASE },
		[page("/pipelines", `sha=${SHA}`, 1)]: [{ id: 1, status: "success" }], [page("/pipelines", `sha=${SHA}`, 2)]: [],
		[page("/protected_branches", "", 1)]: [{ name: "main", merge_access_levels: [{ access_level: 40 }], push_access_levels: [{ access_level: 40 }] }], [page("/protected_branches", "", 2)]: [],
		[`GET ${P}/members/all/2`]: { access_level: 30 },
		[`GET ${P}/repository/branches/main`]: { protected: true },
		"GET /user": { id: 2 },
		[`GET ${P}/merge_requests/7`]: () => mr({ head_pipeline: headPipeline }),
	}, calls);
	const recorded = [];
	const queued = [];
	const fetched = [];
	const gate = makeMergeGate({
		triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
		store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, decisionOf: async () => null },
		enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
		forges: { gitlab: gitlabGateAdapter({ reads: async () => ({ request: jobs, token: "jobs-token" }), read: { ...gitlabReads, readChangeSet: async (args) => (fetched.push(args), { changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }) }, selfId: () => 2, merge: async () => { throw new Error("shadow never merges"); }, remoteUrl: (repo) => `https://gitlab.test/${repo}.git` }) },
	});
	assert.deepEqual(await gate.afterRun({ job: cronJob, record }), { queued: true, pin: "push", head: "a".repeat(40) });
	const subject = queued[0].subject;
	// GitLab names no required checks: a pass counts on a second look that sees the same pipelines passed.
	assert.equal((await gate.check(subject)).outcome, "waiting");
	assert.deepEqual(await gate.check(queued.at(-1).subject, 1), { outcome: "would-merge", reason: null });
	assert.deepEqual([recorded.at(-1).decision.facts.branch, recorded.at(-1).decision.head], ["ready", SHA]);
	assert.deepEqual(fetched.map((a) => [a.remoteUrl, a.base, a.head, a.token]), [["https://gitlab.test/acme/sub/web.git", BASE, SHA, "jobs-token"]]);
	assert.ok(!calls.some((c) => c.method !== "GET"), "shadow writes nothing");
	// The gate hands the merge request on: its failing merged-results pipeline, never listed by the head, leaves it.
	headPipeline = { id: 9, sha: SHA, status: "failed" };
	assert.deepEqual(await gate.check(queued.at(-1).subject, 2), { outcome: "left", reason: "checks-failed" });
});

test("the whole gate on GitLab in merge mode: it merges the judged head into the judged branch as the second account, and leaves what a rule or GitLab holds (issue #1250)", async () => {
	const MERGE_CRON = { ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge" } } };
	const look = async ({ user = { id: 2 }, identity = true, now = {}, merges = { state: "merged", merge_commit_sha: MERGED }, mainCheck = null, stops = [], pipeline = "success" } = {}) => {
		const triggersPath = join(tempDir("pi-merge-gate-gitlab-"), "triggers.json");
		writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: [MERGE_CRON] }));
		const [read, wrote, recorded, queued] = [[], [], [], []];
		const jobs = fakeRequest({
			[`GET ${P}`]: { default_branch: "main", only_allow_merge_if_pipeline_succeeds: true }, [mrs(1)]: [mr()], [mrs(2)]: [],
			[`GET ${P}/repository/branches/pi%2Fissue-cron-docs`]: { commit: { id: SHA } }, [`GET ${P}/repository/merge_base?refs[]=main&refs[]=${SHA}`]: { id: BASE },
			[page("/pipelines", `sha=${SHA}`, 1)]: [{ id: 1, status: pipeline }], [page("/pipelines", `sha=${SHA}`, 2)]: [],
			[page("/protected_branches", "", 1)]: [rule([{ access_level: 40 }])], [page("/protected_branches", "", 2)]: [],
			[`GET ${P}/members/all/2`]: { access_level: 30 }, [`GET ${P}/repository/branches/main`]: { protected: true }, "GET /user": user, [`GET ${P}/merge_requests/7`]: mr(),
		}, read);
		const merger = fakeRequest({ [`GET ${P}/merge_requests/7`]: mr(now), [`POST ${P}/merge_requests/7/approve`]: null, [`POST ${P}/merge_requests/7/unapprove`]: null, [`PUT ${P}/merge_requests/7/merge`]: merges }, wrote);
		const gate = makeMergeGate({
			triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => stops.shift() ?? false, mainCheck,
			store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, decisionOf: async () => null },
			enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
			forges: { gitlab: gitlabGateAdapter({
				reads: async () => ({ request: jobs, token: "jobs-token" }), selfId: () => 2, remoteUrl: (repo) => `https://gitlab.test/${repo}.git`, mergeAccess: async () => (identity ? { request: merger } : null),
				merge: (args) => mergeGrantedGitLabMergeRequest({ ...args, wait: async () => {} }),
				read: { ...gitlabReads, readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 3 }) },
			}) },
		});
		assert.equal((await gate.afterRun({ job: cronJob, record })).queued, true);
		let got = await gate.check(queued[0].subject);
		if (got.outcome === "waiting") got = await gate.check(queued.at(-1).subject, 1);
		assert.ok(!read.some((c) => c.method !== "GET"), "the jobs' token writes nothing");
		return { got, facts: recorded.at(-1).decision.facts, writes: wrote.filter((c) => c.method !== "GET").map((c) => `${c.path.split("/").at(-1)} ${c.body?.sha ?? ""}`.trim()) };
	};
	const both = [`approve ${SHA}`, `merge ${SHA}`];
	assert.deepEqual(await look().then((r) => [r.got, r.facts.merge, r.writes]), [{ outcome: "merged", reason: null }, "merged", both]);
	for (const [world, reason, writes] of [
		[{ pipeline: "failed" }, "checks-failed", []], [{ user: { id: 2, is_admin: true } }, "branch-not-ready", []], [{ identity: false }, "merge-identity-missing", []],
		[{ now: { target_branch: "production" } }, "not-job-pull-request", []], [{ now: { sha: "e".repeat(40) } }, "head-moved", []], [{ merges: refused(401) }, "merge-refused", [...both, "unapprove"]], [{ merges: refused(409) }, "head-moved", [...both, "unapprove"]],
	]) assert.deepEqual(await look(world).then((r) => [r.got, r.writes]), [{ outcome: "left", reason }, writes], reason);
	// Main breaks between two attempts: the approval is taken back, and the merge waits for main as one does that was held before it.
	const asked = [];
	const mainCheck = { holds: async () => (asked.push(1), asked.length < 3 ? null : { id: "m", why: "main-fails" }), hold: async () => Date.parse("2026-12-05T03:12:00Z"), released: async () => {} };
	const late = await look({ now: { detailed_merge_status: "checking" }, merges: refused(405), mainCheck });
	assert.deepEqual([late.got.outcome, late.got.main, late.facts.main, late.facts.merge, late.writes], ["waiting", "fails", "fails", undefined, [...both, "unapprove"]]);
});
