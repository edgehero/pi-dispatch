import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as gitlab from "../src/merge-gate-gitlab-reads.mjs";
import * as github from "../src/merge-gate-reads.mjs";
import { checksSignature, followUpChecksOf, isFixable, judgeFollowUp } from "../src/follow-up.mjs";
import { applyLookFacts, lookAt } from "../src/pr-look.mjs";
import { withProjectId } from "../src/roadmap-drive-start.mjs";
import { emptyWorkRecord } from "../src/work-record.mjs";

// Issue #1443: the work look's reads on GitLab, over what GitLab CE 19.6.2 really answered (the lab of 2026-12-27).
const LAB = JSON.parse(readFileSync(new URL("./fixtures/work-lab/gitlab.json", import.meta.url), "utf8"));
const repo = "lab/team/app";
const of = (label) => { const found = LAB.calls.filter((c) => c.label === label); assert.ok(found.length > 0, `the lab recorded "${label}"`); return found; };
const answer = (label, ending = "") => of(label).find((c) => c.path.endsWith(ending)).answer;
/** A request that answers what the lab recorded under one label, each path as it was asked, `over` before it, and nothing else. */
const lab = (label, over = {}) => async (method, path) => {
	if (Object.hasOwn(over, path)) return structuredClone(over[path]);
	const found = of(label).find((c) => c.method === method && c.path === `/api/v4${path}`);
	if (found === undefined) throw Object.assign(new Error(`no lab answer for ${path}`), { status: 599 });
	if (found.status !== 200) throw Object.assign(new Error("lab status"), { status: found.status });
	return structuredClone(found.answer);
};
const refused = (status) => async () => { throw Object.assign(new Error("x"), { status }); };
const P = "/projects/lab%2Fteam%2Fapp";
const shaOf = (label) => /sha=([0-9a-f]{40})/.exec(of(label).find((c) => c.path.includes("/pipelines?")).path)[1];
const countsOf = (label, over) => gitlab.checkCountsOf({ request: lab(label, over), repo, sha: shaOf(label) });
const said = (counts) => counts.failing.map((c) => [c.name, c.conclusion]);

test("GitLab measured: each failed check is a job named by its stage and name, with its link; an outside status keeps its own name and note", async () => {
	const got = await countsOf("checks: jobs and outside statuses, some failed");
	assert.deepEqual([got.state, got.passed, got.failed, got.pending], ["failed", 4, 2, 0], "the job that may fail counts as passed whatever it did");
	assert.deepEqual(got.failing, [
		{ name: "test / unit", conclusion: "failure", url: "http://127.0.0.1:3703/lab/team/app/-/jobs/177", summary: null },
		{ name: "outside/scan", conclusion: "failure", url: "https://ci.example.test/1", summary: "2 findings" },
	]);
	assert.deepEqual(Object.keys(got).sort(), ["etags", "failed", "failing", "good", "names", "passed", "pending", "state"]);
	for (const [label, state, failing] of [
		["checks: all passed", "passed", []],
		["checks: a job that may fail did", "passed", []],
		["checks: a job somebody may start", "passed", []],
		["checks: a job somebody must start", "pending", []],
		["checks: no runner takes the job", "pending", []],
		["checks: a job over its time limit", "failed", [["test / slow", "timed_out"]]],
		["checks: a script failed in a later stage", "failed", [["b / two", "failure"]]],
		["checks: a job that starts another pipeline, which failed", "failed", [["down", "failure"]]],
		["checks: no pipeline of the project, one outside status", "failed", [["outside/scan", "failure"]]],
		["checks: cancelled by a person", "failed", [["test / lint", "cancelled"], ["test / unit", "cancelled"], ["build / compile", "cancelled"]]],
		["checks: skipped by the commit's message", "failed", [["pipeline", "skipped"]]],
	]) {
		const counts = await countsOf(label);
		assert.deepEqual([counts.state, said(counts)], [state, failing], label);
		if (failing.some(([, word]) => ["cancelled", "skipped"].includes(word))) assert.equal(isFixable(counts.failing), false, `${label}: a person's, no job is sent for it`);
	}
});

test("GitLab measured: the same failure in the next pipeline, and in the push's and the merge request's, is one check with one signature", async () => {
	const two = await countsOf("checks: a second pipeline of the merge request");
	assert.ok(answer("checks: a second pipeline of the merge request", "&per_page=100&page=1").length >= 2, "more than one pipeline at that head");
	assert.deepEqual(said(two), [["test / unit", "failure"]], "told once");
	assert.deepEqual([two.failed, two.passed], [1, 3]);
	const other = await countsOf("checks: jobs and outside statuses, some failed");
	assert.equal(checksSignature(two.failing), checksSignature(other.failing.filter((c) => c.name === "test / unit")), "another merge request's, another pipeline's number: the same words");
	assert.ok(!JSON.stringify(two.names).match(/\d/), "no name holds a pipeline's number");
});

test("GitLab measured: a pipeline run again takes the place of the one before it, and only of the one of its own ref and source", async () => {
	const label = "checks: all passed";
	const list = `${P}/pipelines?sha=${shaOf(label)}&per_page=100&page=1`;
	const now = answer(label, "/pipelines?sha=" + shaOf(label) + "&per_page=100&page=1");
	const broke = { [`${P}/pipelines/9/jobs?per_page=100&page=1`]: [{ id: 900, stage: "test", name: "unit", status: "failed", allow_failure: false, failure_reason: "script_failure", web_url: "http://x/9" }], [`${P}/pipelines/9/jobs?per_page=100&page=2`]: [] };
	const older = { ...now[0], id: 9, status: "failed" };
	assert.equal((await countsOf(label, { [list]: [...now, older], ...broke })).state, "passed");
	assert.equal((await countsOf(label, { [list]: [older, ...now], ...broke })).state, "passed", "whatever order they are listed in");
	assert.deepEqual(said(await countsOf(label, { [list]: [...now, { ...older, source: "schedule", ref: "pi/issue-36" }], ...broke })), [["test / unit", "failure"]], "a pipeline of another ref stands");
	// A push's pipeline failed, and a person's Run pipeline on the same branch passed: that job is said by the newer, and one it did not run stands.
	const pushed = { ...older, source: "push", ref: now[0].ref };
	assert.equal((await countsOf(label, { [list]: [pushed, ...now], ...broke })).state, "passed");
	const other = { ...broke, [`${P}/pipelines/9/jobs?per_page=100&page=1`]: [{ ...broke[`${P}/pipelines/9/jobs?per_page=100&page=1`][0], name: "slow" }] };
	assert.deepEqual(said(await countsOf(label, { [list]: [pushed, ...now], ...other })), [["test / slow", "failure"]]);
	// The older one failed without a job that says why: only a newer one that passed says that is over.
	const nameless = { ...broke, [`${P}/pipelines/9/jobs?per_page=100&page=1`]: [] };
	assert.equal((await countsOf(label, { [list]: [pushed, ...now], ...nameless })).state, "passed");
	assert.deepEqual(said(await countsOf(label, { [list]: [{ ...pushed, ref: "pi/issue-36" }, ...now], ...nameless, [`${P}/ci/lint?content_ref=${shaOf(label)}`]: null })), [["pipeline", "unknown"]]);
});

test("GitLab: what an outside CI said stays when the pipeline it was said on is run again, and a job's own status does not", async () => {
	const label = "checks: all passed";
	const sha = shaOf(label);
	const list = `${P}/pipelines?sha=${sha}&per_page=100&page=1`;
	const now = answer(label, `/pipelines?sha=${sha}&per_page=100&page=1`);
	const statuses = `${P}/repository/commits/${sha}/statuses?per_page=100&page=1`;
	const older = { ...now[0], id: 9, status: "failed" };
	const outside = { id: 901, pipeline_id: 9, name: "outside/scan", status: "failed", target_url: "https://ci.example.test/1", description: "2 findings", allow_failure: false };
	const job = { id: 900, pipeline_id: 9, name: "unit", status: "failed", target_url: null, description: null, allow_failure: false };
	const over = (more) => ({ [list]: [older, ...now], [statuses]: [...answer(label, "/statuses?per_page=100&page=1"), job, ...more], [`${P}/pipelines/9/jobs?per_page=100&page=1`]: [{ id: 900, stage: "test", name: "unit", status: "failed", allow_failure: false, failure_reason: "script_failure" }], [`${P}/pipelines/9/jobs?per_page=100&page=2`]: [] });
	assert.equal((await countsOf(label, over([]))).state, "passed");
	assert.deepEqual((await countsOf(label, over([outside]))).failing, [{ name: "outside/scan", conclusion: "failure", url: "https://ci.example.test/1", summary: "2 findings" }]);
	assert.equal((await countsOf(label, over([outside, { ...outside, id: 902, pipeline_id: now[0].id, status: "success" }]))).state, "passed", "said again on the newer one");
});

test("GitLab: a merge request's own pipeline counts where no list by its head holds it, for the look and for a start alike", async () => {
	const label = "checks: all passed";
	const own = { id: 9, status: "failed", source: "merge_request_event", ref: "refs/merge-requests/36/merge", web_url: "http://x/9" };
	const jobs = { [`${P}/pipelines/9/jobs?per_page=100&page=1`]: [{ id: 900, stage: "test", name: "unit", status: "failed", allow_failure: false, failure_reason: "script_failure", web_url: "http://x/j" }], [`${P}/pipelines/9/jobs?per_page=100&page=2`]: [] };
	const counts = (pipeline) => gitlab.checkCountsOf({ request: lab(label, jobs), repo, sha: shaOf(label), pipeline });
	assert.deepEqual(said(await counts(own)), [["test / unit", "failure"]]);
	for (const none of [null, undefined, {}, { ...own, id: answer(label, `/pipelines?sha=${shaOf(label)}&per_page=100&page=1`)[0].id }]) assert.equal((await counts(none)).state, "passed", JSON.stringify(none));
	// Only where it tested this head: GitLab keeps the commit before's until a new one exists, and a failure of that one is no failure of this.
	const now = answer("look: merges");
	const [head, older, made] = [now.sha, "e".repeat(40), "d".repeat(40)];
	const look = async (head_pipeline, parents) => (await gitlab.lookPullRequestOf({ request: async (_m, path) => { if (!path.includes("/repository/commits/")) return { ...now, head_pipeline }; if (parents instanceof Error) throw parents; return { parent_ids: parents }; }, repo, number: 1 })).pipeline;
	const ref = `refs/merge-requests/${now.iid}/merge`;
	assert.deepEqual(await look({ ...own, sha: head, user: { id: 1 } }), own);
	assert.equal(await look(null), null);
	for (const at of [`refs/merge-requests/${now.iid}/head`, "pi/issue-36", undefined]) assert.equal(await look({ ...own, sha: older, ref: at }), null, String(at));
	assert.deepEqual(await look({ ...own, ref, sha: made }, [older, head]), { ...own, ref });
	assert.equal(await look({ ...own, ref, sha: made }, [older, "c".repeat(40)]), null, "merged results of the commit before");
	assert.equal(await look({ ...own, ref: "refs/merge-requests/999/merge", sha: made }, [head]), null);
	assert.equal(await look({ ...own, ref, sha: made }, Object.assign(new Error("gone"), { status: 404 })), null);
	for (const file of ["pr-look.mjs", "follow-up-start.mjs"]) assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /checkCountsOf\(\{ request, repo, sha: [a-z.]+, \.\.\.\([a-z. !=]+ && \{ pipeline/, file);
});

test("GitLab: a merge request it has not settled on is read once more, a moment later, and is unknown where it still has not (issue #1443)", async () => {
	const [unchecked, settled] = [answer("look: after main moved into a conflict, unchecked"), answer("look: after main moved into a conflict, cannot_be_merged")];
	const look = async (...answers) => { const waits = []; let reads = 0; const got = await gitlab.lookPullRequestOf({ request: async () => answers[Math.min(reads++, answers.length - 1)], repo, number: 1, wait: async (ms) => void waits.push(ms) }); return [got.mergeable, reads, waits]; };
	assert.deepEqual(await look(unchecked, settled), ["conflict", 2, [gitlab.GITLAB_SETTLE_MS]]);
	assert.deepEqual(await look(unchecked, unchecked), ["unknown", 2, [gitlab.GITLAB_SETTLE_MS]]);
	assert.deepEqual(await look(settled), ["conflict", 1, []]);
	assert.deepEqual(await look({ ...unchecked, state: "closed" }), [null, 1, []]);
});

test("GitLab measured: a CI file it cannot read makes a failed pipeline with no job, and the reason is the file's own check at that commit", async () => {
	const label = "checks: a CI file GitLab cannot read";
	const got = await countsOf(label);
	assert.deepEqual(got.failing, [{ name: "pipeline", conclusion: "startup_failure", url: "http://127.0.0.1:3703/lab/team/app/-/pipelines/55", summary: "job job: chosen stage nope does not exist; available stages are .pre, a, .post" }]);
	assert.equal(isFixable(got.failing), true);
	const lint = `${P}/ci/lint?content_ref=${shaOf(label)}`;
	for (const file of [{ valid: true, errors: [] }, { valid: false, errors: [] }, null, {}]) {
		const other = await countsOf(label, { [lint]: file });
		assert.deepEqual([other.state, said(other), isFixable(other.failing)], ["failed", [["pipeline", "unknown"]], false], `${JSON.stringify(file)}: no reason to name, so a person's`);
	}
});

test("a job that failed for the runner's sake, or a pipeline nobody can explain, is a person's", async () => {
	const label = "checks: a job over its time limit";
	const [job] = answer(label, "/jobs?per_page=100&page=1");
	const at = of(label).find((c) => c.path.endsWith("/jobs?per_page=100&page=1")).path.replace("/api/v4", "");
	for (const [reason, word] of [["runner_system_failure", "runner_system_failure"], ["stuck_or_timeout_failure", "stuck_or_timeout_failure"], ["ci_quota_exceeded", "ci_quota_exceeded"], ["constructor", "unknown"], [null, "unknown"], [undefined, "unknown"]]) {
		const got = await countsOf(label, { [at]: [{ ...job, failure_reason: reason }] });
		assert.equal(got.state, "failed", String(reason));
		assert.equal(isFixable(got.failing), false, String(reason));
		assert.equal(got.failing[0].conclusion, word, String(reason));
	}
	// Its one job passed by the time it was read, and the pipeline says it failed: named by no job, sent to nobody.
	const passed = await countsOf(label, { [at]: [{ ...job, status: "success" }], [`${P}/repository/commits/${shaOf(label)}/statuses?per_page=100&page=1`]: [] });
	assert.deepEqual([passed.state, said(passed)], ["failed", [["pipeline", "unknown"]]]);
	// A status GitLab adds later is no pass.
	const list = `${P}/pipelines?sha=${shaOf(label)}&per_page=100&page=1`;
	const [pipeline] = answer(label, "&per_page=100&page=1");
	for (const status of ["something-new", "constructor", undefined]) assert.equal((await countsOf(label, { [list]: [{ ...pipeline, status }], [at]: [{ ...job, status: "success" }] })).state, "failed", String(status));
	assert.equal((await countsOf(label, { [list]: [{ ...pipeline, status: "running" }], [at]: [{ ...job, status: "success" }] })).state, "pending", "the next stage has not begun");
});

test("GitLab: what is not read whole is unreadable, never the part that was, and no pipeline is no check", async () => {
	const sha = "a".repeat(40);
	assert.equal((await gitlab.checkCountsOf({ request: async () => [], repo, sha })).state, "none");
	for (const bad of [async () => ({}), async () => null, refused(403), refused(404), async () => [{ status: "success" }]]) assert.equal((await gitlab.checkCountsOf({ request: bad, repo, sha })).state, "unreadable");
	const full = Array.from({ length: 3 }, (_, i) => ({ id: i + 1, source: "push", ref: "x", status: "success" }));
	assert.deepEqual([(await gitlab.checkCountsOf({ request: async () => full, repo, sha })).state, (await gitlab.checkCountsOf({ request: async () => full, repo, sha })).tooMany], ["unreadable", true]);
	const label = "checks: all passed";
	const jobs = of(label).find((c) => c.path.endsWith("/jobs?per_page=100&page=2")).path.replace("/api/v4", "");
	assert.equal((await countsOf(label, { [jobs]: { message: "?" } })).state, "unreadable");
	await assert.rejects(gitlab.checkCountsOf({ request: refused(502), repo, sha }), "an outage is tried again");
});

test("GitLab measured: a merge request that cannot merge is a conflict only when GitLab has settled on it", async () => {
	for (const [label, state, draft, mergeable] of [
		["look: merges", "open", false, "clean"],
		["look: a red pipeline", "open", false, "clean"],
		["look: after main moved into a conflict, unchecked", "open", false, "unknown"],
		["look: after main moved into a conflict, checking", "open", false, "unknown"],
		["look: after main moved into a conflict, cannot_be_merged", "open", false, "conflict"],
		["look: still in conflict, after main moved elsewhere, cannot_be_merged_recheck", "open", false, "unknown"],
		["look: closed, a draft", "closed", true, null],
		["look: a merge commit", "merged", false, null],
	]) {
		const got = await gitlab.lookPullRequestOf({ request: lab(label), repo, number: answer(label).iid });
		assert.deepEqual([got.state, got.draft, got.mergeable, got.headRepo, got.base, got.authorId, got.openedBy], [state, draft, mergeable, repo, "main", 2, "pibot"], label);
		assert.equal(got.branch, answer(label).source_branch);
	}
	assert.equal(answer("look: a red pipeline").detailed_merge_status, "ci_must_pass", "a red pipeline is no conflict");
	assert.equal(answer("look: still in conflict, after main moved elsewhere, cannot_be_merged_recheck").detailed_merge_status, "conflict", "why the newer word alone is not taken");
	const settled = answer("look: after main moved into a conflict, cannot_be_merged");
	// Neither half of a conflict alone is one: a status GitLab is checking again, and one that cannot merge for another reason.
	for (const half of [{ merge_status: "cannot_be_merged_recheck", has_conflicts: true }, { merge_status: "cannot_be_merged", has_conflicts: false }]) assert.equal((await gitlab.lookPullRequestOf({ request: async () => ({ ...settled, ...half }), repo, number: settled.iid })).mergeable, "unknown", JSON.stringify(half));
	assert.equal((await gitlab.lookPullRequestOf({ request: async () => ({ ...settled, has_conflicts: false }), repo, number: 28 })).mergeable, "unknown");
	assert.equal(await gitlab.lookPullRequestOf({ request: lab("look: gone"), repo, number: 9999 }), null);
	for (const bad of [null, {}, { ...settled, sha: null }, { ...settled, state: "x" }]) assert.equal(await gitlab.lookPullRequestOf({ request: async () => bad, repo, number: 28 }), null);
	await assert.rejects(gitlab.lookPullRequestOf({ request: refused(500), repo, number: 1 }));
});

test("GitLab measured: a fork's merge request on the job's own branch name is never the job's", async () => {
	const fork = await gitlab.lookPullRequestOf({ request: lab("look: a fork's"), repo, number: 31 });
	assert.deepEqual([fork.branch, fork.authorId, fork.headRepo], ["pi/issue-61", 5, "project 34"]);
	const listed = answer("find: a fork uses the branch name too", "&page=1");
	assert.deepEqual(listed.map((mr) => mr.source_branch), ["pi/issue-61", "pi/issue-61"], "both stand in one list, the fork's first");
	const find = (label, branch, over) => gitlab.findWorkPullRequest({ request: lab(label, over), repo, branch });
	const own = await find("find: a fork uses the branch name too", "pi/issue-61");
	assert.deepEqual([own.number, own.state, own.authorId], [29, "open", 2]);
	const page = `${P}/merge_requests?state=all&source_branch=pi%2Fissue-61&per_page=100&page=1`;
	assert.equal(await find("find: a fork uses the branch name too", "pi/issue-61", { [page]: listed.filter((mr) => mr.iid === 31) }), null);
	const mine = listed.find((mr) => mr.iid === 29);
	const ended = { ...mine, iid: 40, state: "closed" };
	assert.equal((await find("find: a fork uses the branch name too", "pi/issue-61", { [page]: [ended, mine] })).number, 29, "the open one before a newer one that ended");
	assert.equal((await find("find: a fork uses the branch name too", "pi/issue-61", { [page]: [{ ...mine, state: "closed" }, ended] })).number, 40, "else the newest");
	assert.deepEqual(await find("find: a fork uses the branch name too", "pi/issue-61", { [page]: [mine, { ...mine, iid: 41, target_branch: "next" }] }), { ambiguous: true });
	assert.equal(await find("find: none", "pi/issue-999"), null);
	assert.equal((await find("find: closed", "pi/issue-62")).state, "closed");
	assert.deepEqual(await gitlab.findWorkPullRequest({ request: async () => [mine], repo, branch: "pi/issue-61" }), { ambiguous: true }, "a list with no end");
	assert.equal(await gitlab.findWorkPullRequest({ request: refused(403), repo, branch: "x", unread: "said" }), "said");
});

test("GitLab measured: the commit a merge left is the merge commit, the squashed one, or on a fast-forward the head itself", async () => {
	const look = (label) => gitlab.lookPullRequestOf({ request: lab(label), repo, number: answer(label).iid });
	assert.equal((await look("look: a merge commit")).mergeCommit, answer("look: a merge commit").merge_commit_sha);
	assert.ok(answer("look: squashed").squash_commit_sha);
	assert.equal((await look("look: squashed")).mergeCommit, answer("look: squashed").merge_commit_sha);
	const ff = answer("look: merged by a fast-forward");
	assert.deepEqual([ff.merge_commit_sha, ff.squash_commit_sha], [null, null]);
	assert.equal((await look("look: merged by a fast-forward")).mergeCommit, ff.sha);
	assert.equal((await look("look: merged by a fast-forward")).closedAt, Date.parse(ff.merged_at));
	assert.equal((await look("look: merges")).mergeCommit, null);
	// Issue #1699: who merged it. GitLab names it in `merge_user`, and in the older `merged_by` it is replacing.
	const by = async (names) => (await gitlab.lookPullRequestOf({ request: async () => ({ ...ff, merge_user: undefined, merged_by: undefined, ...names }), repo, number: ff.iid })).mergedBy;
	assert.deepEqual([await by({ merge_user: { username: "ops" }, merged_by: { username: "older" } }), await by({ merge_user: null, merged_by: { username: "older" } }), await by({ merge_user: null, merged_by: null }), await by({})], ["ops", "older", null, null]);
	assert.deepEqual([(await look("look: merges")).changedFiles, (await gitlab.lookPullRequestOf({ request: async () => ({ ...answer("look: merges"), changes_count: "1000+" }), repo, number: 28 })).changedFiles], [1, null]);
});

test("GitLab measured: a review counts by the approvals and by who asked for changes, whoever is left out", async () => {
	const none = answer("review: none", "/approvals");
	const asked = answer("review: after requested_changes", "/reviewers");
	const approved = answer("review: approved, then a push", "/approvals");
	assert.deepEqual([asked[0].state, approved.approved_by[0].user.id], ["requested_changes", 5]);
	const read = (approvals, reviewers, exclude) => gitlab.reviewStateOf({ request: async (_m, path) => (path.endsWith("/approvals") ? approvals : reviewers), repo, number: 27, exclude }).then((r) => r?.review ?? null);
	assert.equal(await read(none, []), "none");
	assert.equal(await read(none, answer("review: one asked for", "/reviewers")), "none", "asked, and nothing said yet");
	assert.equal(await read(none, asked), "changes-requested");
	assert.equal(await read(approved, answer("review: approved, then a push", "/reviewers")), "approved", "it stands over a push there");
	assert.equal(await read({ approved_by: [{ user: { id: 3 } }] }, asked), "changes-requested", "one who asks for changes outweighs one who approves");
	assert.equal(await read(approved, [], [5]), "none", "the jobs' own identity is left out");
	for (const [a, r] of [[{}, []], [null, []], [none, {}], [none, null]]) assert.equal(await read(a, r), null);
	assert.equal(await gitlab.reviewStateOf({ request: refused(404), repo, number: 1 }), null);
});

test("GitLab measured: who pushed a head is the newest push event on that branch, at that very commit, and nothing else", async () => {
	const by = (label, branch, head) => gitlab.pushedByOf({ request: lab(label), repo, branch, head });
	const newest = (label) => answer(label)[0];
	const person = newest("pushes: after a person pushed");
	const forced = newest("pushes: after the jobs' forced push");
	const jobs = newest("pushes: right after the jobs pushed a new branch");
	assert.deepEqual([jobs.author_id, person.author_id, forced.author_id], [2, 5, 2]);
	const branch = person.push_data.ref;
	assert.equal(await by("pushes: right after the jobs pushed a new branch", branch, jobs.push_data.commit_to), 2);
	assert.equal(await by("pushes: right after the jobs pushed a new branch", branch, person.push_data.commit_to), null, "made and not in the events yet: not known, never the pusher before");
	assert.equal(await by("pushes: after a person pushed", branch, person.push_data.commit_to), 5);
	assert.equal(await by("pushes: after a person pushed", branch, jobs.push_data.commit_to), null, "the jobs' push is not the newest any more");
	assert.equal(await by("pushes: after the jobs' forced push", branch, forced.push_data.commit_to), 2, "a forced push is one like any");
	let pages = 0;
	const others = async () => { pages += 1; return [{ ...person, push_data: { ...person.push_data, ref: "other" } }]; };
	assert.equal(await gitlab.pushedByOf({ request: others, repo, branch, head: person.push_data.commit_to }), null);
	assert.equal(pages, gitlab.GITLAB_PUSH_PAGES, "events that never name the branch are read that far and no further");
	const tag = { ...person, push_data: { ...person.push_data, ref_type: "tag" } };
	for (const request of [async () => [], async () => ({}), refused(404), async () => [tag], async () => [{ ...person, author_id: null }]]) assert.equal(await gitlab.pushedByOf({ request, repo, branch, head: person.push_data.commit_to }), null);
});

test("GitLab measured: an issue's state, its author, and whether the author may write", async () => {
	const open = await gitlab.itemStateOf({ request: lab("issue: open"), repo, number: 1 });
	assert.deepEqual([open.state, open.closedAt, open.closedAs, open.title, open.openedBy, open.labels], ["open", null, null, "Export to CSV", "person", []]);
	const closed = await gitlab.itemStateOf({ request: lab("issue: closed"), repo, number: 2 });
	assert.deepEqual([closed.state, closed.closedAt, closed.closedAs], ["closed", Date.parse(answer("issue: closed").closed_at), "closed"]);
	assert.equal(await gitlab.itemStateOf({ request: async () => ({ state: "x" }), repo, number: 1 }), null);
	assert.equal(await gitlab.itemStateOf({ request: refused(404), repo, number: 1 }), null);
	assert.equal(await gitlab.issueAuthorIdOf({ request: lab("issue: open"), repo, number: 1 }), 5);
	assert.equal(await gitlab.issueAuthorIdOf({ request: refused(403), repo, number: 1 }), null);
	const member = answer("issue: may its author write");
	assert.equal(member.access_level, 30);
	const request = async (_m, path) => (path.includes("/members/") ? member : answer("issue: open"));
	assert.equal(await gitlab.issueAuthorCanWrite({ request, repo, number: 1 }), true);
});

test("a look at a merge request that went red or into conflict on GitLab is sent back once, and a cancelled one is not", async () => {
	const number = 28;
	const head = answer("look: merges").sha;
	const start = { ...emptyWorkRecord(`gitlab:${repo}#52`, 0), type: "issue", followUps: { made: { repo, flow: "fix", matched: { index: 0, type: "label" } }, pushed: { head, runId: "r", at: 0 } } };
	const look = async (label, checks) => {
		const read = { ...gitlab, defaultBranchOf: async () => "main", branchTipOf: async ({ branch }) => (branch === "main" ? "b".repeat(40) : head), findWorkPullRequest: async () => ({ number, state: "open", draft: false, head, base: "main", authorId: 2 }), lookPullRequestOf: () => gitlab.lookPullRequestOf({ request: lab(label), repo, number }), reviewStateOf: async () => ({ etag: null, review: "none" }), checkCountsOf: () => countsOf(checks), itemStateOf: () => gitlab.itemStateOf({ request: lab("issue: open"), repo, number: 1 }), pushedByOf: async () => 2 };
		const record = applyLookFacts(start, (await lookAt({ record: start, forge: { kind: "gitlab", reads: async () => ({ request: async () => null }), selfId: () => 2, read }, at: 1_000 })).facts, 1_000);
		assert.equal(record.measured, true);
		return judgeFollowUp(record, { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, capMicros: null, maxItemMicros: null }, { at: 1_000 });
	};
	assert.deepEqual([(await look("look: merges", "checks: a second pipeline of the merge request"))?.word, (await look("look: merges", "checks: a second pipeline of the merge request"))?.cause], ["send", "checks"]);
	const conflict = await look("look: after main moved into a conflict, cannot_be_merged", "checks: all passed");
	assert.deepEqual([conflict?.word, conflict?.cause], ["send", "conflict"]);
	for (const [label, checks] of [["look: merges", "checks: all passed"], ["look: merges", "checks: cancelled by a person"], ["look: after main moved into a conflict, checking", "checks: all passed"]]) assert.equal(await look(label, checks), null, `${label}, ${checks}`);
	assert.deepEqual(followUpChecksOf((await countsOf("checks: a second pipeline of the merge request")).failing).map((c) => c.name), ["test / unit"], "and the job is told the check once");
});

test("GitLab's reads answer every read the look and a start ask, as GitHub's do", () => {
	for (const name of ["findWorkPullRequest", "lookPullRequestOf", "reviewStateOf", "checkCountsOf", "itemStateOf", "pushedByOf", "issueAuthorIdOf", "issueAuthorCanWrite", "branchTipOf", "defaultBranchOf"]) assert.deepEqual([typeof github[name], typeof gitlab[name]], ["function", "function"], name);
});

test("a follow-up on GitLab names its project by number, which a work record does not hold: read, said and queued with it, or not at all", async () => {
	const asked = [];
	const numbered = withProjectId(async (path) => { asked.push(path); return path === repo ? 1 : null; });
	const item = { kind: "gitlab", repo, target: { type: "issue", number: 12 } };
	assert.deepEqual(await numbered(item), { ...item, projectId: 1 });
	assert.deepEqual(await numbered({ repo, flow: "fix" }, "gitlab"), { repo, flow: "fix", projectId: 1 }, "a job's fields, whose forge stands beside them");
	assert.deepEqual(asked, [repo, repo]);
	assert.deepEqual(await numbered({ ...item, projectId: 7 }), { ...item, projectId: 7 }, "one that has it is not asked for");
	for (const kind of ["github", "forgejo", "azure"]) assert.deepEqual(await numbered({ ...item, kind }), { ...item, kind });
	assert.equal(asked.length, 2);
	await assert.rejects(numbered({ ...item, repo: "gone/app" }), (error) => error.code === "unread");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const engine = start.slice(start.indexOf("const numbered = "), start.indexOf("const workLook = makeWorkLook({"));
	for (const wired of ["withProjectId((path) => gitlabProjectIdOf(path))", "comment(await numbered(item), text)", "readItemNow(await numbered(item))", "await numbered(fields, kind)"]) assert.ok(engine.includes(wired), wired);
	assert.equal(engine.split("comment: commentOn").length - 1, 2, "the follow-ups' comments and a task's end");
	assert.doesNotMatch(engine, /=> comment\(item, text\)/);
});
