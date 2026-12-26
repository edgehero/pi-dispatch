import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gitlabBranchWord, gitlabGateAdapter } from "../src/merge-gate-forges.mjs";
import * as gitlabReads from "../src/merge-gate-gitlab-reads.mjs";
import { accessLevelOf, branchRequirementsOf, branchTipOf, checksStateOf, findJobPullRequest, GITLAB_PAGES, issueAuthorCanWrite, makeGitLabRequest, mergeBaseOf, pullRequestStateOf } from "../src/merge-gate-gitlab-reads.mjs";
import { mergeGrantedGitLabMergeRequest } from "../src/merge-gate-gitlab.mjs";
import { makeMergeGate } from "../src/merge-gate.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1231: merge grants on GitLab, shadow mode until its lab (#1250). The answers faked here follow GitLab's
// documented API v4; nothing here reaches a network.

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
	const at = (head, over = {}) => fakeRequest({ [page("/pipelines", `sha=${SHA}`, 1)]: [{ id: 1, status: "success" }], [page("/pipelines", `sha=${SHA}`, 2)]: [], [`GET ${P}/merge_requests/7`]: mr({ head_pipeline: head, ...over }) });
	assert.deepEqual(await checksStateOf({ request: at({ id: 9, status: "failed" }), repo: REPO, sha: SHA, pullRequest: 7 }), { state: "failed", names: ["pipeline 1", "pipeline 9"] });
	assert.equal((await checksStateOf({ request: at({ id: 9, status: "running" }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "pending");
	assert.deepEqual(await checksStateOf({ request: at({ id: 1, status: "success" }), repo: REPO, sha: SHA, pullRequest: 7 }), { state: "passed", names: ["pipeline 1"] }, "one pipeline counted once");
	assert.equal((await checksStateOf({ request: at(null), repo: REPO, sha: SHA, pullRequest: 7 })).state, "passed");
	assert.equal((await checksStateOf({ request: at({ id: 9, status: "success" }, { sha: "e".repeat(40) }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "unreadable", "a merge request moved since");
	assert.equal((await checksStateOf({ request: at({ status: "success" }), repo: REPO, sha: SHA, pullRequest: 7 })).state, "unreadable");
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
	const at = (rules, project = { only_allow_merge_if_pipeline_succeeds: true }, botLevel = { access_level: 30 }) => fakeRequest({
		[page("/protected_branches", "", 1)]: rules, [page("/protected_branches", "", 2)]: [],
		[`GET ${P}`]: project, [`GET ${P}/members/all/2`]: botLevel,
	});
	const word = async (...args) => gitlabBranchWord(await branchRequirementsOf({ request: at(...args), repo: REPO, branch: "main", selfId: 2 }));
	const rule = (merge, push = [{ access_level: 40 }], name = "main") => ({ name, merge_access_levels: merge, push_access_levels: push });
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

// -- the merging file (built; refused by the loader until #1250) ------------------------------------------------------

function merging({ now = mr(), approve = null, merges = { state: "merged", merge_commit_sha: MERGED }, unapprove = null } = {}) {
	const calls = [];
	const request = fakeRequest({ [`GET ${P}/merge_requests/7`]: now, [`POST ${P}/merge_requests/7/approve`]: approve, [`PUT ${P}/merge_requests/7/merge`]: merges, [`POST ${P}/merge_requests/7/unapprove`]: unapprove }, calls);
	return { calls, request };
}
const ask = (m, over = {}) => mergeGrantedGitLabMergeRequest({ request: m.request, repo: REPO, number: 7, head: SHA, method: null, stopped: () => false, ...over });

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
	let headPipeline = { id: 1, status: "success" };
	const jobs = fakeRequest({
		[`GET ${P}`]: { default_branch: "main", only_allow_merge_if_pipeline_succeeds: true },
		[mrs(1)]: [mr()], [mrs(2)]: [],
		[`GET ${P}/repository/branches/pi%2Fissue-cron-docs`]: { commit: { id: SHA } },
		[`GET ${P}/repository/merge_base?refs[]=main&refs[]=${SHA}`]: { id: BASE },
		[page("/pipelines", `sha=${SHA}`, 1)]: [{ id: 1, status: "success" }], [page("/pipelines", `sha=${SHA}`, 2)]: [],
		[page("/protected_branches", "", 1)]: [{ name: "main", merge_access_levels: [{ access_level: 40 }], push_access_levels: [{ access_level: 40 }] }], [page("/protected_branches", "", 2)]: [],
		[`GET ${P}/members/all/2`]: { access_level: 30 },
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
	headPipeline = { id: 9, status: "failed" };
	assert.deepEqual(await gate.check(queued.at(-1).subject, 2), { outcome: "left", reason: "checks-failed" });
});
