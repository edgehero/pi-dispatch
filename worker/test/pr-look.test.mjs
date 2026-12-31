import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { checksSignature } from "../src/follow-up.mjs";
import { makeItemSaid } from "../src/item-said.mjs";
import * as github from "../src/merge-gate-reads.mjs";
import { WORK_CHECK_NAMES_KEPT, WORK_LOOK_BUSY_MS, WORK_LOOK_IDLE_MS, WORK_LOOK_STOP_MS, WORK_LOOK_UNREADABLE_MS, applyLookFacts, limitedWorkReads, lookAt, makeWorkLook, nextLookOf, parseWorkItem } from "../src/pr-look.mjs";
import { WORK_DUE_MAX, WORK_DUE_PROJECT_MAX, emptyWorkRecord, workFactsOf, makeWorkGateNote, makeWorkStore, parseWorkDueMember, workDueKey, workDueMember, workLabelsKey, workMergerKey, workRecordKey, workSaidKey, workTitleKey } from "../src/work-record.mjs";

const LAB = JSON.parse(readFileSync(new URL("./fixtures/work-lab/github.json", import.meta.url), "utf8"));
const call = (label) => {
	const found = LAB.calls.find((c) => c.label === label);
	assert.ok(found, `the lab recorded "${label}"`);
	return found;
};
/** An Octokit `request` that answers the lab's recorded answer for each route it is asked, with an ETag per label. */
function labRequest(byRoute, { notModified = [] } = {}) {
	const asked = [];
	const request = async (route, params) => {
		asked.push({ route, params });
		const label = byRoute[route];
		if (label === undefined) throw Object.assign(new Error(`no lab answer for ${route}`), { status: 599 });
		const recorded = call(label);
		const etag = `W/"lab-${LAB.calls.indexOf(recorded)}"`;
		if (params?.headers?.["if-none-match"] === etag || notModified.includes(route)) throw Object.assign(new Error("Not Modified"), { status: 304, response: { headers: {} } });
		if (recorded.status !== 200) throw Object.assign(new Error("lab status"), { status: recorded.status, response: { headers: {} } });
		return { status: 200, headers: { etag, "x-ratelimit-remaining": "4000", "x-ratelimit-reset": "1765533600" }, data: recorded.answer };
	};
	return { request, asked };
}
const PULL = "GET /repos/{owner}/{repo}/pulls/{pull_number}";
const PULLS = "GET /repos/{owner}/{repo}/pulls";
const REVIEWS = "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews";
const RUNS = "GET /repos/{owner}/{repo}/commits/{ref}/check-runs";
const STATUS = "GET /repos/{owner}/{repo}/commits/{ref}/status";
const ISSUE = "GET /repos/{owner}/{repo}/issues/{issue_number}";
const REPO = "GET /repos/{owner}/{repo}";
const repo = "edgehero/work-look-lab";

test("issue #1309, GitHub measured: a pull request's mergeability is said of an open one only, and only `dirty` or `false` is a conflict", async () => {
	const cases = [
		["pr1 first read after open", "open", false, "clean"],
		["pr1 right after main moved", "open", false, "unknown"],
		["pr1 in conflict, settled", "open", false, "conflict"],
		["pr2 draft first read", "open", true, "clean"],
		["pr2 draft in conflict", "open", true, "unknown"],
		["pr5 open, statuses failing", "open", false, "clean"],
		["public: open, protected base", "open", false, "clean"],
		["pr3 closed unmerged, with closed_at", "closed", false, null],
		["pr4 merged, with closed_at", "merged", false, null],
	];
	for (const [label, state, draft, mergeable] of cases) {
		const { request } = labRequest({ [PULL]: label });
		const got = await github.lookPullRequestOf({ request, repo, number: call(label).answer.number });
		assert.equal(got.state, state, label);
		assert.equal(got.draft, draft, label);
		assert.equal(got.mergeable, mergeable, label);
		assert.match(got.etag, /^W\/"lab-\d+"$/, label);
	}
	const { request } = labRequest({ [PULL]: "pr4 merged, with closed_at" });
	assert.equal((await github.lookPullRequestOf({ request, repo, number: 4 })).closedAt, Date.parse("2026-12-12T09:29:52Z"), "merged: when it merged");
	const closed = labRequest({ [PULL]: "pr3 closed unmerged, with closed_at" });
	assert.equal((await github.lookPullRequestOf({ request: closed.request, repo, number: 3 })).closedAt, Date.parse("2026-12-12T09:29:49Z"));
});

test("issue #1309, GitHub measured: the gate's open-only find misses a merged pull request; the look's find sees it, and an open one first", async () => {
	const merged = labRequest({ [PULLS]: "find merged, open only (the gate's)" });
	assert.equal(await github.findJobPullRequest({ request: merged.request, repo, branch: "pi/issue-4" }), null, "why the look has a find of its own");
	const all = labRequest({ [PULLS]: "find merged by head, state all" });
	assert.deepEqual(await github.findWorkPullRequest({ request: all.request, repo, branch: "pi/issue-4" }), { number: 4, state: "merged", draft: false, head: call("find merged by head, state all").answer[0].head.sha, base: "main", authorId: 6673123, openedAt: null, mergedAt: Date.parse("2026-12-12T09:29:52Z"), mergeCommit: null, changedFiles: null, said: null }, "this lab kept no opening time and no merge commit, which are then not known");
	assert.equal(all.asked[0].params.state, "all");
	const closed = labRequest({ [PULLS]: "find closed by head, state all" });
	assert.equal((await github.findWorkPullRequest({ request: closed.request, repo, branch: "pi/issue-3" })).state, "closed");
	const open = labRequest({ [PULLS]: "find by head, state all" });
	assert.equal((await github.findWorkPullRequest({ request: open.request, repo, branch: "pi/issue-1" })).state, "open");
	// Measured: GitHub reads the owner in `head=` and in the path without case, so the item's lower case finds it.
	assert.deepEqual(call("find by head with the owner in capitals").answer.map((pr) => pr.number), [1]);
	assert.equal(call("the path with the owner and repository in capitals").answer.number, 1);
	// A fork's pull request of the same branch name, or another branch's, is never the item's.
	const fork = labRequest({ [PULLS]: "find by head, state all" });
	assert.equal(await github.findWorkPullRequest({ request: fork.request, repo: "someone/else", branch: "pi/issue-1" }), null);
});

test("issue #1309, GitHub measured: the review word counts each reviewer's latest decision, and a comment decides nothing", async () => {
	const words = [
		["reviews, none", "none"],
		["pr5 comment review", "none"],
		["public: approved", "approved"],
		["public: changes requested", "changes-requested"],
	];
	for (const [label, review] of words) {
		const { request } = labRequest({ [REVIEWS]: label });
		assert.equal((await github.reviewStateOf({ request, repo, number: 1 })).review, review, label);
	}
	// The rules themselves, beyond what the lab could make (one account; no dismissal found in about 100 public ones).
	assert.equal(github.reviewWordOf([{ by: 1, state: "APPROVED" }, { by: 1, state: "COMMENTED" }]), "approved", "a comment never replaces an approval");
	assert.equal(github.reviewWordOf([{ by: 1, state: "CHANGES_REQUESTED" }, { by: 1, state: "APPROVED" }]), "approved", "the reviewer's latest decision");
	assert.equal(github.reviewWordOf([{ by: 1, state: "APPROVED" }, { by: 2, state: "CHANGES_REQUESTED" }]), "changes-requested", "one request for changes outweighs an approval");
	assert.equal(github.reviewWordOf([{ by: 1, state: "APPROVED" }, { by: 1, state: "DISMISSED" }]), "none", "a dismissal clears it");
	assert.equal(github.reviewWordOf([{ by: 7, state: "APPROVED" }], [7]), "none", "the jobs' own identity is left out");
	assert.equal(github.reviewWordOf([{ by: "7", state: "APPROVED" }]), "none", "a reviewer with no id is no reviewer");
});

test("issue #1309, GitHub measured: the head's checks are counted by name at their worst state, check runs and statuses together", async () => {
	const { request } = labRequest({ [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses" });
	const got = await github.checkCountsOf({ request, repo, sha: "a".repeat(40) });
	assert.deepEqual({ state: got.state, names: got.names, passed: got.passed, failed: got.failed, pending: got.pending }, { state: "failed", names: ["build", "lint", "test"], passed: 1, failed: 1, pending: 1 });
	const actions = labRequest({ [RUNS]: "public: check runs of Actions on a merged head", [STATUS]: "pr5 statuses" });
	const both = await github.checkCountsOf({ request: actions.request, repo, sha: "a".repeat(40) });
	assert.equal(both.passed + both.failed + both.pending, both.names.length);
	// The gate's own read is what it was: the state and the names.
	assert.deepEqual(await github.checksStateOf({ request, repo, sha: "a".repeat(40) }), { state: "failed", names: ["build", "lint", "test"] });
});

test("issue #1309, GitHub measured: an ETag sent back answers 304 and the read says nothing changed; one list changed reads the other in full", async () => {
	const first = labRequest({ [PULL]: "pr1 in conflict, settled", [REVIEWS]: "reviews, none", [ISSUE]: "issue read of a pull request, with closed_at" });
	const pr = await github.lookPullRequestOf({ request: first.request, repo, number: 1 });
	assert.deepEqual(await github.lookPullRequestOf({ request: first.request, repo, number: 1, etag: pr.etag }), { notModified: true });
	const review = await github.reviewStateOf({ request: first.request, repo, number: 1 });
	assert.deepEqual(await github.reviewStateOf({ request: first.request, repo, number: 1, etag: review.etag }), { notModified: true });
	const item = await github.itemStateOf({ request: first.request, repo, number: 4 });
	assert.deepEqual(item.state, "closed");
	assert.deepEqual(await github.itemStateOf({ request: first.request, repo, number: 4, etag: item.etag }), { notModified: true });
	const checks = labRequest({ [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses" });
	const counted = await github.checkCountsOf({ request: checks.request, repo, sha: "a".repeat(40) });
	assert.deepEqual(await github.checkCountsOf({ request: checks.request, repo, sha: "a".repeat(40), etags: counted.etags }), { notModified: true });
	const half = labRequest({ [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses" });
	const again = await github.checkCountsOf({ request: half.request, repo, sha: "a".repeat(40), etags: { runs: counted.etags.runs } });
	assert.equal(again.failed, 1);
	assert.equal(half.asked.length, 3, "the runs answered 304, the statuses changed: the runs are read again in full");
	// The lab's own measure: every conditional read of an unchanged answer was a 304 that left the hour's count alone.
	for (const c of LAB.calls.filter((x) => x.conditional?.status === 304)) assert.equal(c.conditional.used, c.rate.used, c.label);
});

test("issue #1309: a forge that answers 403 or 404 reads as unreadable, never passed; a spent budget is not a 403", async () => {
	const denied = async () => { throw Object.assign(new Error("denied"), { status: 403, response: { headers: { "x-ratelimit-remaining": "4999" } } }); };
	assert.equal(await github.lookPullRequestOf({ request: denied, repo, number: 1 }), null);
	assert.equal(await github.reviewStateOf({ request: denied, repo, number: 1 }), null);
	assert.equal(await github.itemStateOf({ request: denied, repo, number: 1 }), null);
	assert.equal(await github.findWorkPullRequest({ request: denied, repo, branch: "pi/issue-1" }), null);
	assert.equal((await github.checkCountsOf({ request: denied, repo, sha: "a".repeat(40) })).state, "unreadable");
	// The look's request turns a 403 for a spent hour into a 429 the reads do not swallow.
	const spent = async () => { throw Object.assign(new Error("rate"), { status: 403, response: { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1765533600" } } }); };
	const forge = { kind: "github", reads: async () => ({ request: spent }), read: github, selfId: () => 6673123 };
	await assert.rejects(lookAt({ record: { ...emptyWorkRecord("github:edgehero/work-look-lab#1", 0), type: "issue" }, forge, at: 1 }), (error) => error.rateLimited === true);
});

const MAIN_TIP = "c".repeat(40);
function forgeOf(byRoute, opts) {
	const lab = labRequest({ [REPO]: "repo default branch", ...byRoute }, opts);
	return { lab, forge: { kind: "github", reads: async () => ({ request: lab.request }), read: { ...github, defaultBranchOf: async () => "main", branchTipOf: async () => MAIN_TIP }, selfId: () => 6673123 } };
}

test("issue #1309: a look at an issue finds its pull request, judges it ours, and reads its checks, review and the issue's state", async () => {
	const { forge } = forgeOf({ [PULLS]: "find by head, state all", [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "pr5 comment review", [ISSUE]: "issue read of a pull request, with closed_at" });
	const record = { ...emptyWorkRecord("github:edgehero/work-look-lab#1", 0), type: "issue", runs: [{ runId: "r", endedAt: 1 }] };
	const { facts, join, rate } = await lookAt({ record, forge, at: 1000 });
	assert.equal(facts.pr.number, 1);
	assert.equal(facts.pr.ours, true);
	assert.equal(facts.mergeable, "conflict");
	assert.deepEqual({ ...facts.checks, names: facts.checks.names.length }, { state: "failed", unit: "check", passed: 1, failed: 1, pending: 1, names: 3, failing: [{ name: "test", conclusion: "failure" }], fixable: true, signature: checksSignature([{ name: "test", conclusion: "failure" }]) });
	assert.equal(facts.baseTip, MAIN_TIP, "a conflict is said with the commit it does not merge into");
	assert.equal(facts.review, "none");
	assert.equal(join, "github:edgehero/work-look-lab#1");
	assert.equal(rate.remaining, 4000);
	const written = applyLookFacts(record, facts, 1000);
	assert.equal(written.lookedAt, 1000);
	assert.ok(Object.values(written.etags).every((e) => typeof e === "string"));
	// Another identity's pull request on the same branch name is recorded, never joined.
	const other = { ...forge, selfId: () => 42 };
	const notOurs = await lookAt({ record, forge: other, at: 1000 });
	assert.equal(notOurs.facts.pr.ours, false);
	assert.equal(notOurs.join, null);
	// An identity not known yet decides nothing.
	assert.equal((await lookAt({ record, forge: { ...forge, selfId: () => null }, at: 1000 })).facts.pr.ours, null);
});

test("issue #1309: the next look comes soon while something is about to change, and stops 7 days after the end", () => {
	const at = 10 * WORK_LOOK_STOP_MS;
	const open = (over = {}) => ({ runs: [{ endedAt: at - 1 }], pr: { state: "open", closedAt: null }, checks: { state: "passed" }, mergeable: "clean", ...over });
	assert.equal(nextLookOf(open(), at), at + WORK_LOOK_IDLE_MS);
	assert.equal(nextLookOf(open({ checks: { state: "pending" } }), at), at + WORK_LOOK_BUSY_MS);
	assert.equal(nextLookOf(open({ checks: { state: "failed", pending: 1 } }), at), at + WORK_LOOK_BUSY_MS, "one still running beside one that failed");
	assert.equal(nextLookOf(open({ mergeable: "unknown" }), at), at + WORK_LOOK_BUSY_MS);
	assert.equal(nextLookOf(open({ gate: { outcome: "waiting" } }), at), at + WORK_LOOK_BUSY_MS);
	assert.equal(nextLookOf({ runs: [], pr: { state: "merged", closedAt: at - 1000 } }, at), at + WORK_LOOK_IDLE_MS);
	assert.equal(nextLookOf({ runs: [], pr: { state: "merged", closedAt: at - WORK_LOOK_STOP_MS } }, at), null);
	assert.equal(nextLookOf({ runs: [], pr: null, itemState: "closed", closedAt: at - WORK_LOOK_STOP_MS }, at), null);
	assert.equal(nextLookOf({ runs: [{ endedAt: at - WORK_LOOK_STOP_MS }], pr: null }, at), null, "no pull request 7 days after the last run");
	assert.equal(nextLookOf({ runs: [{ endedAt: at - 5 }], pr: null }, at), at + WORK_LOOK_IDLE_MS);
	// An open pull request nobody touched for 7 days (no run, no new head) is not looked at forever.
	assert.equal(nextLookOf(open({ runs: [{ endedAt: at - WORK_LOOK_STOP_MS }], pr: { state: "open", closedAt: null, movedAt: at - WORK_LOOK_STOP_MS } }), at), null);
	assert.equal(nextLookOf(open({ runs: [{ endedAt: at - WORK_LOOK_STOP_MS }], pr: { state: "open", closedAt: null, movedAt: at - 60_000 } }), at), at + WORK_LOOK_IDLE_MS, "a new head moves it");
	assert.equal(nextLookOf(open({ unreadable: true }), at), at + WORK_LOOK_UNREADABLE_MS);
	assert.equal(nextLookOf(open({ runs: [{ endedAt: at - WORK_LOOK_STOP_MS }], unreadable: true, pr: { state: "open", closedAt: null, movedAt: 0 } }), at), null, "an unreadable one stops too");
	// A forge not measured answers `unknown` for good: that is no reason to look every 5 minutes.
	assert.equal(nextLookOf(open({ mergeable: "unknown", measured: false }), at), at + WORK_LOOK_IDLE_MS);
});

test("issue #1309: a look judges a pull request item's ownership on its first look, and a 304 never leaves it unjudged", async () => {
	const { forge, lab } = forgeOf({ [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "pr5 comment review" });
	const record = { ...emptyWorkRecord("github:edgehero/work-look-lab#1", 0), type: "pull_request" };
	const first = await lookAt({ record, forge, at: 10 });
	assert.equal(first.facts.pr.ours, true, "judged on the first look");
	assert.equal(first.join, null, "a pull request item is never joined to itself");
	// Judged before the identity could be read: the next look reads the pull request in full, not a 304 with no author.
	const blind = await lookAt({ record, forge: { ...forge, selfId: () => null }, at: 10 });
	assert.equal(blind.facts.pr.ours, null);
	const written = applyLookFacts(record, blind.facts, 10);
	const before = lab.asked.length;
	const again = await lookAt({ record: written, forge, at: 20 });
	assert.equal(again.facts.pr.ours, true);
	assert.equal(lab.asked.slice(before).find((a) => a.route === PULL).params.headers, undefined, "no If-None-Match while ownership waits");
	// The base is kept as a hash, never as a branch name.
	assert.equal(typeof again.facts.pr.baseHash, "string");
	assert.equal("base" in again.facts.pr, false);
});

test("issue #1309: an unread reviews list drops its ETag, so the next look reads it in full instead of keeping unknown", async () => {
	const { forge } = forgeOf({ [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "public: approved", [ISSUE]: "issue read of a pull request, with closed_at" });
	const record = { ...emptyWorkRecord("github:edgehero/work-look-lab#1", 0), type: "issue", pr: { number: 1, state: "open", draft: false, head: call("pr1 in conflict, settled").answer.head.sha, baseHash: null, ours: true, closedAt: null, movedAt: 0 } };
	const approved = applyLookFacts(record, (await lookAt({ record, forge, at: 1 })).facts, 1);
	assert.equal(approved.review, "approved");
	assert.ok(approved.etags.reviews);
	const failing = { ...forge, read: { ...forge.read, reviewStateOf: async () => null } };
	const unread = applyLookFacts(approved, (await lookAt({ record: approved, forge: failing, at: 2 })).facts, 2);
	assert.equal(unread.review, "unknown");
	assert.equal(unread.etags.reviews, undefined);
	assert.equal(applyLookFacts(unread, (await lookAt({ record: unread, forge, at: 3 })).facts, 3).review, "approved", "read in full again");
});

test("a read of more than 100 check runs says it was too many, and the record keeps that beside unreadable", async () => {
	const ok = (n) => ({ name: `c${n}`, status: "completed", conclusion: "success" });
	const request = async (route) => ({ headers: {}, data: route === RUNS ? { total_count: 101, check_runs: Array.from({ length: 100 }, (_, i) => ok(i)) } : { total_count: 0, statuses: [] } });
	const got = await github.checkCountsOf({ request, repo: "acme/web", sha: "a".repeat(40) });
	assert.deepEqual([got.state, got.tooMany], ["unreadable", true]);
	const forge = { kind: "github", reads: async () => ({ request }), selfId: () => 2, read: { ...github, lookPullRequestOf: async () => ({ notModified: true }), reviewStateOf: async () => ({ notModified: true }), itemStateOf: async () => ({ notModified: true }) } };
	const record = { ...emptyWorkRecord("github:acme/web#12", 0), type: "issue", pr: { number: 40, state: "open", draft: false, head: "a".repeat(40), baseHash: null, ours: true, closedAt: null, movedAt: 0 } };
	assert.deepEqual((await lookAt({ record, forge, at: 1_000 })).facts.checks.tooMany, true);
	const refused = await github.checkCountsOf({ request: async () => { throw Object.assign(new Error("x"), { status: 403 }); }, repo: "acme/web", sha: "a".repeat(40) });
	assert.deepEqual([refused.state, "tooMany" in refused], ["unreadable", false], "a permission withheld is another thing");
});

test("issue #1431: more than 100 commit statuses are not read as all of them, in the look as in the gate", async () => {
	const statuses = (total, failedAt) => Array.from({ length: total }, (_, i) => ({ context: `c${i + 1}`, state: i + 1 === failedAt ? "failure" : "success" }));
	const read = (total, failedAt) => github.checkCountsOf({ request: async (route, params) => ({ headers: {}, data: route === RUNS ? { total_count: 0, check_runs: [] } : { total_count: total, statuses: statuses(total, failedAt).slice(0, params.per_page) } }), repo: "acme/web", sha: "a".repeat(40) });
	const past = await read(130, 121);
	assert.deepEqual([past.state, past.tooMany], ["unreadable", true], "the failed one is on the second page");
	assert.equal((await read(130, 11)).state, "unreadable", "one read already does not make the rest known");
	const whole = await read(100, 100);
	assert.deepEqual([whole.state, whole.passed, whole.failed], ["failed", 99, 1], "100 are read as they were");
	assert.equal((await read(50, null)).state, "passed");
});

test("issue #1309 part 3, GitHub measured with an installation token: who pushed, the branch's tip, a failed job and an author's permission", async () => {
	const ACTIVITY = "GET /repos/{owner}/{repo}/activity";
	const BRANCH = "GET /repos/{owner}/{repo}/branches/{branch}";
	const PERMISSION = "GET /repos/{owner}/{repo}/collaborators/{username}/permission";
	const APP = 41898282;
	for (const [label, kind] of [["who pushed, the jobs' first push", "branch_creation"], ["who pushed, the jobs' second push", "push"], ["who pushed, the jobs' forced push", "force_push"]]) {
		const head = call(label).answer[0].after;
		const by = async (at) => github.pushedByOf({ ...labRequest({ [ACTIVITY]: at }), repo, branch: "pi/issue-101", head });
		assert.equal(call(label).answer[0].activity_type, kind);
		assert.equal(await by(label), APP, label);
		assert.equal(await by(`${label}, read at once`), null, "empty, or still the push before: not known, never ours");
	}
	// The account that opens the jobs' pull request is the one that pushes: ours and by whom are told with one id.
	assert.equal(call("the jobs open their pull request").answer.user.id, APP);
	const theirs = call("who pushed, after a person pushed").answer[0];
	assert.equal(await github.pushedByOf({ ...labRequest({ [ACTIVITY]: "who pushed, after a person pushed" }), repo, branch: "pi/issue-101", head: theirs.after }), 6673123);
	const tip = await github.branchTipOf({ ...labRequest({ [BRANCH]: "the tip of the jobs' branch" }), repo, branch: "pi/issue-101" });
	const first = call("the tip of the jobs' branch, the first read after each of 12 pushes").pushes;
	assert.deepEqual([first.length, first.every((p) => p.tip_is_new), Math.min(...first.map((p) => p.after_ms)), Math.max(...first.map((p) => p.after_ms))], [12, true, 277, 561], "at once, every time");
	const seen = call("the pull request in the first seconds after a push");
	assert.equal(tip, seen.head, "the branch is at the new commit");
	assert.deepEqual(seen.seen.map((s) => [s.head, s.mergeable]), [["old", true], ["old", null], ["new", null], ["new", true]], "and the pull request says so two seconds later, its mergeability last");
	const STATUSLESS = { [RUNS]: "the check runs of a failed Actions workflow", [STATUS]: "a failed commit status of the jobs' own" };
	const checks = await github.checkCountsOf({ ...labRequest(STATUSLESS), repo, sha: theirs.after });
	assert.deepEqual([checks.state, checks.passed, checks.failed], ["failed", 1, 2]);
	assert.deepEqual(checks.failing, [
		{ name: "unit tests", conclusion: "failure", url: "https://github.com/edgehero/work-look-lab/actions/runs/49078763676/job/150968755578", summary: null },
		{ name: "ci/legacy", conclusion: "failure", url: "https://ci.example.invalid/1", summary: "3 of 20 failed" },
	], "an Actions job has no note: its name, its conclusion and its link");
	// An App's own issues are nobody's who may write, so they get no follow-up; a login nobody has is not known.
	const can = (label) => github.issueAuthorCanWrite({ request: async (route, params) => (route === ISSUE ? { data: { user: { login: "author" } } } : labRequest({ [PERMISSION]: label }).request(route, params)), repo, number: 1 });
	assert.deepEqual([await can("an author's permission, the repository's admin"), await can("an author's permission, an App's own account"), await can("an author's permission, someone with no access"), await can("an author's permission, a login nobody has")], [true, false, false, null]);
});

test("issue #1309 part 3: failed checks an earlier release wrote, which name none, are read in full once, whatever their ETags say", async () => {
	const HEAD = "a".repeat(40);
	const asked = [];
	const forge = { kind: "github", reads: async () => ({ request: async () => ({}) }), selfId: () => 2, read: { ...github, lookPullRequestOf: async () => ({ notModified: true }), reviewStateOf: async () => ({ notModified: true }), itemStateOf: async () => ({ notModified: true }), checkCountsOf: async ({ etags }) => { asked.push(etags); return etags.runs !== undefined ? { notModified: true } : { etags: { runs: "r2", statuses: "s2" }, state: "failed", names: ["test"], passed: 0, failed: 1, pending: 0, failing: [{ name: "test", conclusion: "failure" }] }; } } };
	const before = { ...emptyWorkRecord("github:acme/web#12", 0), type: "issue", mergeable: "clean", etags: { pr: "p", runs: "r", statuses: "s" }, pr: { number: 40, state: "open", draft: false, head: HEAD, baseHash: null, ours: true, closedAt: null, movedAt: 0 }, checks: { state: "failed", unit: "check", passed: 0, failed: 1, pending: 0, names: ["test"] } };
	const one = applyLookFacts(before, (await lookAt({ record: before, forge, at: 1_000 })).facts, 1_000);
	assert.deepEqual(asked, [{}]);
	assert.deepEqual([one.checks.signature, one.checks.fixable], [checksSignature([{ name: "test", conclusion: "failure" }]), true]);
	await lookAt({ record: one, forge, at: 2_000 });
	assert.deepEqual(asked[1], { runs: "r2", statuses: "s2" }, "and by their ETags from then on");
});

test("issue #1309: a forge not measured yet answers review and mergeability unknown, never a guess", async () => {
	const gate = {
		findJobPullRequest: async () => ({ number: 7, head: "b".repeat(40), base: "main", authorId: 9, draft: false }),
		pullRequestStateOf: async () => ({ merged: false, closed: false, head: "b".repeat(40), mergeCommit: null }),
		checksStateOf: async () => ({ state: "passed", names: ["pipeline 1"] }),
		defaultBranchOf: async () => "main",
	};
	const read = limitedWorkReads(gate);
	assert.equal(read.measured, false);
	assert.equal((await read.lookPullRequestOf({ number: 7 })).mergeable, "unknown");
	assert.equal((await read.reviewStateOf({})).review, "unknown");
	assert.equal((await read.checkCountsOf({})).passed, null, "no counts the gate's read did not make");
	assert.equal(await read.itemStateOf({}), null);
	const { facts } = await lookAt({ record: { ...emptyWorkRecord("azure:acme/web#7", 0), type: "issue" }, forge: { kind: "azure", reads: async () => ({ request: async () => ({}) }), read, selfId: () => 9 }, at: 1 });
	assert.equal(facts.review, "unknown");
	assert.equal(facts.mergeable, "unknown");
	assert.equal(facts.checks.unit, "policy");
});

test("issue #1520: on a forge not measured yet, a merge request found as a draft and marked ready later reads as ready", async () => {
	let draft = true;
	const head = "b".repeat(40);
	const gate = {
		findJobPullRequest: async () => ({ number: 7, head, base: "main", authorId: 9, draft: true }),
		pullRequestStateOf: async () => ({ merged: false, closed: false, head, mergeCommit: null, draft }),
		checksStateOf: async () => ({ state: "passed", names: [] }),
		defaultBranchOf: async () => "main",
	};
	const read = limitedWorkReads(gate);
	const forge = { kind: "azure", reads: async () => ({ request: async () => ({}) }), read, selfId: () => 9 };
	const first = await lookAt({ record: { ...emptyWorkRecord("azure:acme/web#7", 0), type: "issue" }, forge, at: 1 });
	assert.equal(first.facts.pr.draft, true);
	draft = false;
	const second = await lookAt({ record: { ...emptyWorkRecord("azure:acme/web#7", 0), type: "issue", pr: first.facts.pr }, forge, at: 2 });
	assert.equal(second.facts.pr.draft, false, "the state read's own word, not the first find's");
	draft = null;
	const third = await lookAt({ record: { ...emptyWorkRecord("azure:acme/web#7", 0), type: "issue", pr: { ...first.facts.pr } }, forge, at: 3 });
	assert.equal(third.facts.pr.draft, true, "a forge that says nothing keeps what was known");
});

test("issue #1309: an item's reference parses back to its forge, repository and number", () => {
	assert.deepEqual(parseWorkItem("github:acme/web#12"), { kind: "github", repo: "acme/web", number: 12 });
	assert.deepEqual(parseWorkItem("gitlab:group/sub/project!7"), { kind: "gitlab", repo: "group/sub/project", number: 7 });
	assert.equal(parseWorkItem("nope"), null);
	assert.ok(WORK_CHECK_NAMES_KEPT === 20);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("pr-look tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the due sets need real Valkey";
const PREFIX = `test-look-${randomBytes(6).toString("hex")}`;
let prefixes = 0;
let redis;
async function setup() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	let at = Date.parse("2026-12-12T10:00:00.000Z");
	const clock = { now: () => at, set: (value) => { at = value; } };
	// Each test its own keys: the due sets' bounds are counted across every forge, so one test's items would fill another's.
	const prefix = `${PREFIX}-${++prefixes}:`;
	return { store: makeWorkStore({ redis, now: clock.now, prefix }), clock, prefix };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

test("issue #1309: the due sets hold 500 items across every forge and 200 of a project, and a claim leases what it takes", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const at = clock.now();
	for (let i = 0; i < WORK_DUE_PROJECT_MAX; i++) assert.equal(await store.schedule(`github:acme/p#${i + 1}`, "github", at, "web"), "ok");
	assert.equal(await store.schedule("github:acme/p#9999", "github", at, "web"), "capped", "a project's 201st");
	assert.equal(await store.schedule("github:acme/p#1", "github", at + 5, "web"), "ok", "one already followed only moves");
	for (let i = 0; i < WORK_DUE_MAX - WORK_DUE_PROJECT_MAX; i++) assert.equal(await store.schedule(`forgejo:acme/q#${i + 1}`, "forgejo", at, null), "ok");
	assert.equal(await store.schedule("gitlab:acme/r!1", "gitlab", at, "other"), "capped", "the 501st across every forge");
	const first = await store.claim("github", { limit: 4, leaseMs: 600_000, perMinute: 6, floor: 1000 });
	assert.equal(first.length, 4);
	assert.deepEqual(Object.keys(first[0]).sort(), ["item", "leasedTo", "project"]);
	assert.equal(first[0].project, "web");
	assert.equal(first[0].leasedTo, at + 600_000);
	const second = await store.claim("github", { limit: 4, leaseMs: 600_000, perMinute: 6, floor: 1000 });
	assert.equal(second.length, 2, "six a minute across the fleet");
	assert.ok(second.every((c) => !first.some((f) => f.item === c.item)), "a leased item is not taken twice");
	assert.equal(Number(await redis.zscore(workDueKey("github", prefix), workDueMember(first[0].item, "web"))), at + 600_000);
	// A run that ended while the item was looked at moved its time off the lease: the look's stop leaves it followed.
	await store.schedule(first[1].item, "github", at + 1, "web");
	assert.equal(await store.unschedule(first[1].item, "github", "web", { leasedTo: first[1].leasedTo }), "kept");
	assert.equal(await store.unschedule(first[2].item, "github", "web", { leasedTo: first[2].leasedTo }), "ok");
	assert.equal(await redis.zscore(`${prefix}open:web`, first[2].item), null, "and it leaves its project's set, the project read off the member");
	// The look's own next time never puts off a run's "look now".
	assert.equal(await store.schedule(first[1].item, "github", at + 1_800_000, "web", { leasedTo: first[1].leasedTo }), "kept");
	assert.equal(Number(await redis.zscore(workDueKey("github", prefix), workDueMember(first[1].item, "web"))), at + 1);
	assert.equal(await store.schedule(first[3].item, "github", at + 1_800_000, "web", { leasedTo: first[3].leasedTo }), "ok");
	assert.deepEqual(parseWorkDueMember("- github:acme/x#1"), { item: "github:acme/x#1", project: null });
	assert.equal(parseWorkDueMember("github:acme/x#1"), null);
	clock.set(at + 60_000);
	await store.noteRate("github", 10, at + 3_600_000);
	assert.deepEqual(await store.claim("github", { limit: 4, leaseMs: 600_000, perMinute: 6, floor: 1000 }), [], "under the budget floor no look starts");
	assert.equal((await store.claim("forgejo", { limit: 3, leaseMs: 600_000, perMinute: 6, floor: 1000 })).length, 3, "another forge's budget is its own");
	assert.equal(await store.schedule("github:acme/p#9999", "github", at, "web"), "ok", "a place freed is taken");
});

test("issue #1309: the loop looks at a due item, writes what it read and when to look again, and stops following one whose record is gone", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const item = "github:edgehero/work-look-lab#1";
	const at = clock.now();
	await redis.set(workRecordKey(item, prefix), JSON.stringify({ ...emptyWorkRecord(item, at), gen: 1, type: "issue", runs: [{ runId: "r-1", endedAt: at - 10, settledMicros: 5, attempts: ["1"], final: true }], spentMicros: 5 }));
	await store.schedule(item, "github", at, null);
	const { forge } = forgeOf({ [PULLS]: "find by head, state all", [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "pr5 comment review", [ISSUE]: "issue read of a pull request, with closed_at" });
	const lines = [];
	const look = makeWorkLook({ store, forges: { github: forge }, now: clock.now, log: (event, fields) => lines.push([event, fields]) });
	await look.tick();
	assert.deepEqual(lines, []);
	const { record } = await store.read(item);
	assert.equal(record.pr.number, 1);
	assert.equal(record.mergeable, "conflict");
	assert.equal(record.checks.failed, 1);
	assert.equal(record.lookedAt, at);
	assert.equal(record.runs.length, 1, "the runs are the run hook's; a look leaves them");
	const next = Number(await redis.zscore(workDueKey("github", prefix), workDueMember(item, null)));
	assert.equal(next, at + WORK_LOOK_BUSY_MS, "a check still pending: again in 5 minutes");
	assert.equal(await redis.exists(workTitleKey(item, prefix)), 0, "the lab's answers hold no title");
	// A record that expired is no longer followed.
	await redis.del(workRecordKey(item, prefix));
	clock.set(next + 1);
	await look.tick();
	assert.equal(await redis.zscore(workDueKey("github", prefix), workDueMember(item, null)), null);
});

/** The lab's answers with a title put in (the recorded ones have theirs taken out), and which routes answered in full. */
function titled(forge, titles) {
	const full = [];
	const inner = forge.reads;
	return { full, forge: { ...forge, reads: async (repo) => { const { request } = await inner(repo); return { request: async (route, params) => { const res = await request(route, params); full.push(route); return titles[route] === undefined ? res : { ...res, data: { ...res.data, title: titles[route], user: { ...res.data.user, login: route === ISSUE ? "lee" : "pi-bot" } } }; } }; } } };
}

test("issue #1357: a look writes the item's title to its own key, keeps it over an unchanged answer, and reads in full one it lost", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const item = "github:edgehero/work-look-lab#1";
	const at = clock.now();
	await redis.set(workRecordKey(item, prefix), JSON.stringify({ ...emptyWorkRecord(item, at), gen: 1, type: "issue", runs: [{ runId: "r-1", endedAt: at - 10, settledMicros: 5, attempts: ["1"], final: true }], spentMicros: 5 }));
	await store.schedule(item, "github", at, null);
	const { forge: lab } = forgeOf({ [PULLS]: "find by head, state all", [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "pr5 comment review", [ISSUE]: "issue read of a pull request, with closed_at" });
	const { forge, full } = titled(lab, { [ISSUE]: "Retry <script>exports</script>", [PULL]: "pi: the pull request's own title" });
	const lines = [];
	const look = makeWorkLook({ store, forges: { github: forge }, now: clock.now, log: (event, fields) => lines.push([event, fields]) });
	const key = workTitleKey(item, prefix);
	const again = async () => {
		clock.set(Number(await redis.zscore(workDueKey("github", prefix), workDueMember(item, null))) + 1);
		full.length = 0;
		await look.tick();
	};
	await look.tick();
	assert.equal(await redis.get(key), "Retry <script>exports</script>\nlee", "the issue's and who opened that, never its pull request's");
	assert.ok(!/exports|"lee"/.test(await redis.get(workRecordKey(item, prefix))), "the record holds no title and no login");
	await redis.pexpire(key, 5_000);
	await again();
	assert.ok(!full.includes(ISSUE), "the second look met a 304");
	assert.ok((await redis.pttl(key)) > 60_000, "and kept the title with the record it wrote");
	await redis.del(key);
	await again();
	assert.equal(await redis.exists(key), 0);
	await again();
	assert.ok(full.includes(ISSUE), "an item with no title kept is read in full the look after");
	assert.equal(await redis.get(key), "Retry <script>exports</script>\nlee");
	assert.ok(!/exports|lee/.test(JSON.stringify(lines)), "no log line holds a title or a login");
});

test("issue #1792: a look keeps what was said on an item, costs nothing while nobody writes, and makes good what one before it did not keep", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const item = "github:edgehero/work-look-lab#1";
	const at = clock.now();
	await redis.set(workRecordKey(item, prefix), JSON.stringify({ ...emptyWorkRecord(item, at), gen: 1, type: "issue", runs: [{ runId: "r-1", endedAt: at - 10, settledMicros: 5, attempts: ["1"], final: true }], spentMicros: 5 }));
	await store.schedule(item, "github", at, null);
	const { forge: lab } = forgeOf({ [PULLS]: "find by head, state all", [PULL]: "pr1 in conflict, settled", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "pr5 comment review", [ISSUE]: "issue read of a pull request, with closed_at" });
	// The recorded answers have their counts taken out, as they have their titles.
	const forge = { ...lab, reads: async (repo) => { const { request } = await lab.reads(repo); return { request: async (route, params) => { const res = await request(route, params); return route === ISSUE ? { ...res, data: { ...res.data, title: "Limit it", comments: 1, updated_at: "2026-12-12T09:00:00Z" } } : res; } }; } };
	const lines = [];
	const key = workSaidKey(item, prefix);
	let reads = 0;
	let words = "Per key, please.";
	let down = false;
	const valkey = { get: (k) => redis.get(k), pexpire: (...a) => redis.pexpire(...a), set: async (...a) => { if (down) throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); return redis.set(...a); } };
	const said = makeItemSaid({ redis: valkey, prefix, now: clock.now, read: async () => ((reads += 1), { body: "Limit it.", older: 0, comments: [{ author: "sam", by: 7, at: new Date(at).toISOString(), body: words }] }) });
	const look = makeWorkLook({ store, said, forges: { github: forge }, now: clock.now, log: (event, fields) => lines.push([event, fields]) });
	const again = async () => {
		clock.set(Number(await redis.zscore(workDueKey("github", prefix), workDueMember(item, null))) + 1);
		await look.tick();
	};
	const kept = async () => JSON.parse(await redis.get(key));
	await look.tick();
	assert.deepEqual([(await kept()).replies.map((r) => r.say), reads], [["Per key, please."], 1]);
	const { record } = await store.read(item);
	assert.equal((await kept()).etag, record.etags.item, "it says which version of the item it is of");
	assert.ok(!JSON.stringify(record).includes("Per key"), "and the record holds none of it");
	await again();
	assert.equal(reads, 1, "nobody wrote, so no comment is read");
	// The look before this one read the item and stopped before it kept the replies, or an older worker made it.
	await redis.set(key, JSON.stringify({ ...(await kept()), etag: "W/\"before\"", stamp: "0@1" }));
	words = "Per account after all.";
	await again();
	assert.equal(reads, 1, "that look met a 304, and asks for the whole item");
	await again();
	assert.deepEqual([(await kept()).replies[0].say, reads], ["Per account after all.", 2]);
	// A write that fails is said by its code, and made good by the next look.
	await redis.set(key, JSON.stringify({ ...(await kept()), etag: null, stamp: "0@1" }));
	await again();
	down = true;
	words = "And per team.";
	await again();
	assert.deepEqual(lines.filter(([event]) => event === "work_said_skipped"), [["work_said_skipped", { forge: "github", reason: "valkey-ECONNRESET" }]]);
	down = false;
	await again();
	await again();
	assert.equal((await kept()).replies[0].say, "And per team.");
	assert.ok(!JSON.stringify(lines).includes("per team"), "no log line holds a word of it");
});

test("issue #1357: a look at work that began on a pull request reads that pull request's title; a forge not measured reads none", async () => {
	const { forge: lab } = forgeOf({ [PULL]: "pr1 first read after open", [RUNS]: "pr5 check runs", [STATUS]: "pr5 statuses", [REVIEWS]: "reviews, none" });
	const { forge } = titled(lab, { [PULL]: "Sort exports by date" });
	const record = { ...emptyWorkRecord("github:edgehero/work-look-lab#1", 0), type: "pull_request", runs: [{ runId: "r", endedAt: 1 }] };
	assert.equal((await lookAt({ record, forge, at: 1000 })).title, "Sort exports by date");
	const sha = "a".repeat(40);
	const limited = limitedWorkReads({ defaultBranchOf: async () => "main", findJobPullRequest: async () => null, checksStateOf: async () => ({ state: "none", names: [] }), pullRequestStateOf: async () => ({ head: sha, merged: false, closed: false, title: "never read" }) });
	assert.equal((await lookAt({ record, forge: { kind: "forgejo", reads: async () => ({ request: async () => ({}) }), read: limited, selfId: () => 1 }, at: 1000 })).title, null);
});

test("issue #1309: a pull request joined to its issue folds its own record's runs in, and its later runs go to the issue", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const at = clock.now();
	const issue = "github:acme/fold#5";
	const pr = "github:acme/fold#9";
	const run = (runId, micros) => ({ runId, flow: "fix", triggerIndex: 0, outcome: "completed", reason: "ok", cause: "comment", endedAt: at - micros, settledMicros: micros, attempts: ["1"], final: true });
	await redis.set(workRecordKey(issue, prefix), JSON.stringify({ ...emptyWorkRecord(issue, at), gen: 1, type: "issue", runs: [run("a", 10)], spentMicros: 10 }));
	await redis.set(workRecordKey(pr, prefix), JSON.stringify({ ...emptyWorkRecord(pr, at), gen: 1, type: "pull_request", runs: [run("a", 10), run("b", 20)], spentMicros: 30 }));
	await store.schedule(pr, "github", at, null);
	assert.equal(await store.noteTitle(pr, "pi: the change"), "ok");
	await redis.set(workSaidKey(pr, prefix), "{}");
	assert.equal(await store.noteMerger(pr, { pr: 9, by: "ops" }), "ok");
	assert.equal(await store.joinPullRequest(pr, issue), "ok");
	assert.equal(await store.foldPullRequest(pr, issue, "github"), "ok");
	assert.equal(await redis.exists(workSaidKey(pr, prefix)), 0, "nor is what was said on it (issue #1792)");
	assert.equal(await redis.exists(workMergerKey(pr, prefix)), 0, "nor who merged it: the issue's own look reads that (issue #1699)");
	assert.equal(await redis.exists(workTitleKey(pr, prefix)), 0, "nor is its title: the task is named by its issue (issue #1357)");
	const { record } = await store.read(issue);
	assert.deepEqual(record.runs.map((r) => r.runId).sort(), ["a", "b"], "a run on both is listed once");
	assert.equal(record.spentMicros, 30);
	assert.equal((await store.read(pr)).record, null, "the pull request's own record is gone");
	assert.equal(await redis.zscore(workDueKey("github", prefix), workDueMember(pr, null)), null);
	assert.equal(await store.itemOfRun({ item: pr, pullRequest: pr }), issue);
});

test("issue #1309: the gate's decision word lands on the item's record, never makes one, and an older decision never hides a newer", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const item = "github:acme/gated#3";
	const note = makeWorkGateNote({ store });
	const subject = { type: "label", kind: "github", repo: "Acme/Gated", target: { type: "issue", number: 3 } };
	await note({ subject, decision: { runId: "r-1", at: 10, outcome: "waiting", reason: null, mode: "shadow" }, kept: true });
	assert.equal((await store.read(item)).record, null, "no record made");
	await redis.set(workRecordKey(item, prefix), JSON.stringify({ ...emptyWorkRecord(item, clock.now()), gen: 1, type: "issue" }));
	await note({ subject, decision: { runId: "r-2", at: 20, outcome: "left", reason: "checks-failed", mode: "shadow" }, kept: true });
	await note({ subject, decision: { runId: "r-1", at: 10, outcome: "waiting", reason: null, mode: "shadow" }, kept: true });
	assert.deepEqual((await store.read(item)).record.gate, { runId: "r-2", outcome: "left", reason: "checks-failed", mode: "shadow", at: 20 });
	await note({ subject, decision: { runId: "r-3", at: 30, outcome: "would-merge", reason: "<b>not a word</b>", mode: "shadow" }, kept: false });
	assert.deepEqual((await store.read(item)).record.gate, { runId: "r-3", outcome: "merged", reason: null, mode: "shadow", at: 30 });
	// Issue #1699: and which pull request it was about, since a later one of the task may be merged by somebody else.
	await note({ subject, decision: { runId: "r-4", at: 40, outcome: "merged", reason: null, mode: "merge", pullRequest: 12 }, kept: true });
	const { record } = await store.read(item);
	assert.deepEqual([record.gate.pr, workFactsOf(record).gate], [12, { outcome: "merged", reason: null, mode: "merge", at: 40, pr: 12 }]);
});

test("issue #1309: a spent hour is recorded and ends that forge's looks for the tick; a look that keeps failing waits an hour", async () => {
	const calls = [];
	const records = new Map([["github:acme/a#1", { ...emptyWorkRecord("github:acme/a#1", 0), type: "issue", runs: [{ endedAt: 1_000 }] }], ["github:acme/b#2", { ...emptyWorkRecord("github:acme/b#2", 0), type: "issue", runs: [{ endedAt: 1_000 }] }]]);
	const store = {
		claim: async () => [...records.keys()].map((item) => ({ item, project: null, leasedTo: 99 })),
		read: async (item) => ({ record: records.get(item) ?? null }),
		noteRate: async (...args) => calls.push(["noteRate", ...args]),
		schedule: async (...args) => calls.push(["schedule", ...args]),
		unschedule: async (...args) => (calls.push(["unschedule", ...args]), "ok"),
		update: async () => "ok",
	};
	const spent = async () => { throw Object.assign(new Error("rate"), { status: 403, response: { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1765533600" } } }); };
	const lines = [];
	const look = makeWorkLook({ store, now: () => 2_000, log: (event, fields) => lines.push([event, fields]), forges: { github: { kind: "github", reads: async () => ({ request: spent }), read: github, selfId: () => 1 } } });
	await look.tick();
	assert.deepEqual(calls, [["noteRate", "github", 0, 1765533600000]], "noted once, and the second item was not looked at");
	assert.deepEqual(lines, [["work_look_failed", { forge: "github", reason: "rate-limited" }]]);
	calls.length = 0;
	const broken = async () => { throw Object.assign(new Error("gone"), { status: 422 }); };
	const failing = makeWorkLook({ store, now: () => 2_000, log: () => {}, forges: { github: { kind: "github", reads: async () => { throw Object.assign(new Error("not installed"), { status: 422 }); }, read: github, selfId: () => 1 } } });
	await failing.tick();
	assert.deepEqual(calls.map((c) => [c[0], c[3]]), [["schedule", 2_000 + WORK_LOOK_UNREADABLE_MS], ["schedule", 2_000 + WORK_LOOK_UNREADABLE_MS]], "an hour, not the next lease");
	void broken;
});

test("issue #1308: the look keeps when a pull request was opened and merged and its merge commit, and reads an older record's again in full", async () => {
	const outcome = JSON.parse(readFileSync(new URL("./fixtures/outcome-lab/github.json", import.meta.url), "utf8")).calls;
	const answer = outcome.find((c) => c.label === "merged-squash-at-once").answer;
	const sent = [];
	const request = async (route, params) => {
		if (route === PULL) {
			sent.push(params.headers?.["if-none-match"] ?? null);
			return { headers: { etag: 'W/"new"' }, data: answer };
		}
		if (route === REPO) return { headers: {}, data: { default_branch: "main" } };
		throw Object.assign(new Error(`no answer for ${route}`), { status: 599 });
	};
	const forge = { kind: "github", reads: async () => ({ request }), selfId: () => answer.user.id, read: github };
	const item = `github:edgehero/roadmap-lab-web#${answer.number}`;
	const pr = { number: answer.number, state: "open", draft: false, head: answer.head.sha, baseHash: null, ours: true, closedAt: null, movedAt: 1 };
	const record = { ...emptyWorkRecord(item, 1), type: "pull_request", pr, etags: { pr: 'W/"old"' } };
	const { facts } = await lookAt({ record, forge, at: 5 });
	assert.deepEqual([facts.pr.openedAt, facts.pr.mergedAt, facts.pr.mergeCommit, facts.pr.changedFiles], [Date.parse(answer.created_at), Date.parse(answer.merged_at), answer.merge_commit_sha, answer.changed_files]);
	await lookAt({ record: { ...record, pr: { ...pr, openedAt: 1, mergedAt: null, mergeCommit: null, changedFiles: null } }, forge, at: 6 });
	assert.deepEqual(sent, [null, 'W/"old"'], "a record from before asks without its ETag, once; the next asks with it");
});

test("issue #1699: who merged it stands in a key of its own, a merge from before that was kept is read in full once, and nothing else holds the name", { skip }, async () => {
	const { store, clock, prefix } = await setup();
	const answer = JSON.parse(readFileSync(new URL("./fixtures/outcome-lab/github.json", import.meta.url), "utf8")).calls.find((c) => c.label === "merged-squash-at-once").answer;
	assert.equal(typeof answer.merged_by.id, "number", "the field as GitHub answered it, its login taken out of the recording");
	let by = { ...answer.merged_by, login: "ops" };
	const asked = [];
	const request = async (route, params) => {
		if (route === PULL) {
			asked.push(params.headers?.["if-none-match"] ?? null);
			if (params.headers?.["if-none-match"] === 'W/"same"') throw Object.assign(new Error("not modified"), { status: 304, response: { headers: {} } });
			return { headers: { etag: 'W/"same"' }, data: { ...answer, title: "Limit the exports", merged_by: by } };
		}
		if (route === REPO) return { headers: {}, data: { default_branch: "main" } };
		throw Object.assign(new Error(`no answer for ${route}`), { status: 599 });
	};
	const forge = { kind: "github", reads: async () => ({ request }), selfId: () => answer.user.id, read: github };
	const item = `github:edgehero/roadmap-lab-web#${answer.number}`;
	const at = clock.now();
	const pr = { number: answer.number, state: "open", draft: false, head: answer.head.sha, baseHash: null, ours: true, closedAt: null, movedAt: 1 };
	const record = { ...emptyWorkRecord(item, at), type: "pull_request", pr };
	assert.deepEqual((await lookAt({ record, forge, at: 5 })).merged, { pr: answer.number, by: "ops" });
	for (const none of [null, undefined, {}, { login: 7 }]) { by = none; assert.deepEqual((await lookAt({ record, forge, at: 5 })).merged, { pr: answer.number, by: null }, "nobody named"); }
	by = { login: "ops" };
	// An open one is asked for more than its own read, and nothing here answers that.
	const open = { ...forge, read: { ...github, checkCountsOf: async () => ({ notModified: true }), reviewStateOf: async () => ({ notModified: true }) }, reads: async () => ({ request: async (route, params) => { const res = await request(route, params); return route === PULL ? { ...res, data: { ...res.data, state: "open", merged: false, merged_at: null } } : res; } }) };
	assert.equal((await lookAt({ record, forge: open, at: 5 })).merged, null, "one that is not merged names nobody, whatever its answer holds");

	// The record is of the release before: merged, with the version of the answer it read, and no key.
	const merged = { ...pr, state: "merged", closedAt: at - 1000, openedAt: 1, mergedAt: at - 1000, mergeCommit: answer.merge_commit_sha, changedFiles: 1 };
	await redis.set(workRecordKey(item, prefix), JSON.stringify({ ...record, gen: 1, pr: merged, etags: { pr: 'W/"same"' }, runs: [{ runId: "r-1", endedAt: at - 10, settledMicros: 5, attempts: ["1"], final: true }], spentMicros: 5 }));
	await store.schedule(item, "github", at, null);
	assert.equal(await store.noteTitle(item, "Limit the exports"), "ok");
	assert.equal(await store.noteLabels(item, []), "ok", "its title and its labels are there, so nothing else asks for the whole answer");
	const lines = [];
	const look = makeWorkLook({ store, forges: { github: forge }, now: clock.now, log: (event, fields) => lines.push([event, fields]) });
	const again = async () => { clock.set(Number(await redis.zscore(workDueKey("github", prefix), workDueMember(item, null))) + 1); await look.tick(); };
	asked.length = 0;
	await look.tick();
	assert.deepEqual([asked, await store.mergerOf(item)], [['W/"same"'], null], "unchanged, so nobody is known yet");
	await again();
	assert.deepEqual([asked.at(-1), await store.mergerOf(item)], [null, { pr: answer.number, by: "ops" }], "and the look after asks for the whole answer");
	await redis.pexpire(workMergerKey(item, prefix), 5_000);
	await again();
	assert.equal(asked.at(-1), 'W/"same"', "once");
	assert.ok((await redis.pttl(workMergerKey(item, prefix))) > 60_000, "the name is kept as long as the record");
	// One that is open has no such name, and is not read in full for it.
	const other = await setup(), waits = { ...record, gen: 1, pr: { ...pr, openedAt: 1 }, etags: { pr: 'W/"same"' }, runs: [{ runId: "r-1", endedAt: at - 10, settledMicros: 5, attempts: ["1"], final: true }] };
	await redis.set(workRecordKey(item, other.prefix), JSON.stringify(waits));
	await other.store.schedule(item, "github", at, null);
	await other.store.noteTitle(item, "Limit the exports");
	await other.store.noteLabels(item, []);
	await makeWorkLook({ store: other.store, forges: { github: open }, now: () => at }).tick();
	assert.deepEqual([asked.at(-1), (await other.store.read(item)).record.etags.pr], ['W/"same"', 'W/"same"']);
	assert.ok(!JSON.stringify([(await store.read(item)).record, workFactsOf((await store.read(item)).record), lines]).includes("ops"), "neither the record, its lane facts nor a log line holds it");
});

test("issue #1572: the first merge a look read stays the task's, whatever pull request takes its place", async () => {
	const answer = JSON.parse(readFileSync(new URL("./fixtures/outcome-lab/github.json", import.meta.url), "utf8")).calls.find((c) => c.label === "merged-squash-at-once").answer;
	const request = async (route) => {
		if (route === PULL) return { headers: {}, data: answer };
		if (route === REPO) return { headers: {}, data: { default_branch: "main" } };
		throw Object.assign(new Error(`no answer for ${route}`), { status: 599 });
	};
	const forge = { kind: "github", reads: async () => ({ request }), selfId: () => answer.user.id, read: github };
	const pr = { number: answer.number, state: "open", draft: false, head: answer.head.sha, baseHash: null, ours: true, closedAt: null, movedAt: 1 };
	const record = { ...emptyWorkRecord(`github:edgehero/roadmap-lab-web#${answer.number}`, 1), type: "pull_request", pr };
	const { facts } = await lookAt({ record, forge, at: 5 });
	assert.equal(facts.firstMergedAt, facts.pr.closedAt);
	assert.ok(Number.isSafeInteger(facts.firstMergedAt));
	const again = await lookAt({ record: { ...record, firstMergedAt: 7 }, forge, at: 6 });
	assert.equal(Object.hasOwn(again.facts, "firstMergedAt"), false);
	assert.equal(workFactsOf({ ...record, firstMergedAt: 7 }).firstMergedAt, 7, "and the week reads it");
});

test("issue #1572: an issue its forge refuses is said to be unread until it answers, and a forge whose looks read no issue is not", async () => {
	let status = 403;
	const request = async (route) => {
		if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}" && status === 200) return { headers: {}, data: { state: "open", labels: [] } };
		throw Object.assign(new Error(`no answer for ${route}`), { status: 403 });
	};
	const forge = { kind: "github", reads: async () => ({ request }), selfId: () => 1, read: github };
	const record = { ...emptyWorkRecord("github:acme/web#7", 1), type: "issue", pr: null };
	const refused = applyLookFacts(record, (await lookAt({ record, forge, at: 5 })).facts, 5);
	assert.deepEqual([refused.itemUnread, workFactsOf(refused).itemUnread], [true, true]);
	status = 200;
	const read = applyLookFacts(refused, (await lookAt({ record: refused, forge, at: 6 })).facts, 6);
	assert.deepEqual([read.itemUnread, read.itemState, Object.hasOwn(workFactsOf(read), "itemUnread")], [false, "open", false]);
	const never = await lookAt({ record, forge: { ...forge, read: { ...github, measured: false, itemStateOf: async () => null } }, at: 7 });
	assert.equal(never.facts.itemUnread, false);
});

test("issue #1572: the labels a look read are kept apart from the record, and one that read none keeps the ones there are", { skip }, async () => {
	const { store, prefix } = await setup();
	const [a, b] = ["github:acme/labels#1", "github:acme/labels#2"];
	assert.equal(await store.noteLabels(a, null), "none", "nothing is kept of a look that read none");
	assert.deepEqual(await store.labelsOf([a]), { labels: {} }, "not read is not the same as no label");
	assert.equal(await store.noteLabels(a, ["Customer", "pi"]), "ok");
	assert.equal(await store.noteLabels(b, []), "ok");
	assert.deepEqual(await store.labelsOf([a, b, "nonsense"]), { labels: { [a]: ["customer", "pi"], [b]: [] } });
	await redis.pexpire(workLabelsKey(a, prefix), 1000);
	assert.equal(await store.noteLabels(a, null), "ok");
	assert.ok(await redis.pttl(workLabelsKey(a, prefix)) > 86_400_000, "a 304 carries no label, and they are still the item's");
	assert.deepEqual((await store.labelsOf([a])).labels[a], ["customer", "pi"]);
	assert.deepEqual(await store.noteLabels("nonsense", ["x"]), { error: "item-invalid" });
	assert.equal(JSON.stringify(await store.read?.(a) ?? null).includes("customer"), false);
});
