import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as forgejo from "../src/merge-gate-forgejo-reads.mjs";
import * as github from "../src/merge-gate-reads.mjs";
import { checksSignature, isFixable, judgeFollowUp } from "../src/follow-up.mjs";
import { WORK_REFUSED_SETTLE_MS, applyLookFacts, lookAt, mergeableSettled } from "../src/pr-look.mjs";
import { emptyWorkRecord } from "../src/work-record.mjs";

// Issue #1309 part 3: the work look's reads on Forgejo, over what Forgejo 14.0.5 really answered (the lab of 2026-12-13).
const LAB = JSON.parse(readFileSync(new URL("./fixtures/work-lab/forgejo.json", import.meta.url), "utf8"));
const call = (label) => {
	const found = LAB.calls.find((c) => c.label === label);
	assert.ok(found, `the lab recorded "${label}"`);
	return found;
};
const repo = "labowner/work-look-lab";
/** A request that answers the named calls for the paths asked, in order, and nothing else. */
function lab(...labels) {
	const left = labels.map(call);
	const asked = [];
	const request = async (method, path) => {
		asked.push(path);
		const at = left.findIndex((c) => c.path === `/api/v1${path}`);
		if (at === -1) throw Object.assign(new Error(`no lab answer for ${path}`), { status: 599 });
		const [found] = left.splice(at, 1);
		if (found.status !== 200) throw Object.assign(new Error("lab status"), { status: found.status });
		return structuredClone(found.answer);
	};
	return { request, asked };
}
const PR = call("pr1 settled, clean").answer;
const MAIN = call("default branch tip").answer.commit.id;

test("Forgejo measured: mergeable is clean or refused, never a conflict from one answer, and a draft says nothing", async () => {
	for (const [label, state, draft, mergeable] of [
		["pr1 settled, clean", "open", false, "clean"],
		["pr1 while Forgejo checks it after an unrelated move of main, no conflict", "open", false, "refused"],
		["pr1 after that check, clean", "open", false, "clean"],
		["pr3 in conflict, settled", "open", false, "refused"],
		["pr4 a draft, no conflict", "open", true, "unknown"],
		["pr1 under a protected base, approvals and checks missing", "open", false, "clean"],
		["pr4 closed unmerged", "closed", true, null],
		["pr5 merged", "merged", false, null],
	]) {
		const { number } = call(label).answer;
		const got = await forgejo.lookPullRequestOf({ ...lab(label), repo, number });
		assert.deepEqual([got.state, got.draft, got.mergeable], [state, draft, mergeable], label);
		assert.deepEqual([got.authorId, got.headRepo, got.base, got.branch], [2, repo, "main", call(label).answer.head.ref], label);
	}
	assert.equal((await forgejo.lookPullRequestOf({ ...lab("pr5 merged"), repo, number: 11 })).closedAt, Date.parse(call("pr5 merged").answer.merged_at));
	// Issue #1699: who merged it, from the field Forgejo answered in the lab, whose recording has its login taken out.
	const outcome = JSON.parse(readFileSync(new URL("./fixtures/outcome-lab/forgejo.json", import.meta.url), "utf8")).calls.find((c) => c.label === "merged-squash").answer;
	assert.equal(typeof outcome.merged_by.id, "number");
	const by = async (merged_by) => (await forgejo.lookPullRequestOf({ request: async () => ({ ...call("pr5 merged").answer, merged_by }), repo, number: 11 })).mergedBy;
	assert.deepEqual([await by({ ...outcome.merged_by, login: "ops" }), await by(null), await by(undefined)], ["ops", null, null]);
	const gone = lab("the pull request is gone");
	assert.equal(await forgejo.lookPullRequestOf({ request: gone.request, repo, number: 999 }), null);
	const fork = await forgejo.lookPullRequestOf({ ...lab("a fork's pull request on the same branch name"), repo, number: call("a fork's pull request on the same branch name").answer.number });
	assert.deepEqual([fork.headRepo, fork.branch, fork.authorId], ["stranger/work-look-lab", "pi/issue-6", 4], "the branch name alone says nothing");
});

test("a refusal is a conflict once two looks a minute apart saw it at one head and one base, and not before", () => {
	const at = 1_000_000;
	const first = mergeableSettled({ head: "h", tip: "t", at });
	assert.deepEqual(first, { mergeable: "unknown", seen: { head: "h", tip: "t", at } });
	assert.equal(mergeableSettled({ seen: first.seen, head: "h", tip: "t", at: at + WORK_REFUSED_SETTLE_MS - 1 }).mergeable, "unknown", "Forgejo may still be checking");
	assert.deepEqual(mergeableSettled({ seen: first.seen, head: "h", tip: "t", at: at + WORK_REFUSED_SETTLE_MS }), { mergeable: "conflict", seen: first.seen });
	assert.equal(mergeableSettled({ seen: first.seen, head: "h2", tip: "t", at: at + 600_000 }).mergeable, "unknown", "a new head is checked anew");
	assert.equal(mergeableSettled({ seen: first.seen, head: "h", tip: "t2", at: at + 600_000 }).mergeable, "unknown", "so is a new base");
	assert.deepEqual(mergeableSettled({ seen: first.seen, head: "h", tip: null, at: at + 600_000 }), { mergeable: "unknown", seen: null }, "a base not read settles nothing");
});

test("Forgejo measured: a pull request is found open first, then as it ended, and never a fork's", async () => {
	const open = lab("open pull requests");
	const listed = call("open pull requests").answer;
	const n = listed.find((p) => p.head.ref === "pi/issue-1");
	const found = await forgejo.findWorkPullRequest({ request: async (m, path) => (path.includes("page=2") ? [] : open.request(m, path)), repo, branch: "pi/issue-1" });
	assert.deepEqual(found, { number: n.number, state: "open", draft: false, head: n.head.sha, base: "main", authorId: 2, openedAt: null, mergedAt: null, mergeCommit: null, changedFiles: null, said: null }, "this lab kept neither its opening time nor its count of files");
	for (const [label, branch, state] of [["find merged by base and head", "pi/issue-5", "merged"], ["find closed by base and head", "pi/issue-4", "closed"], ["find by base and head, none", "pi/issue-6", null]]) {
		const ended = lab("repo default branch", label);
		const got = await forgejo.findWorkPullRequest({ request: async (m, path) => (path.includes("/pulls?state=") ? [] : ended.request(m, path)), repo, branch });
		assert.equal(got === null ? null : got.state, state, label);
	}
	assert.equal(call("find by base and head, an older merged one and a new open one").answer.merged, true, "why the open list is asked first");
	const other = lab("repo default branch", "find merged by base and head");
	assert.equal(await forgejo.findWorkPullRequest({ request: async (m, path) => (path.includes("/pulls?state=open") ? [] : other.request(m, path.replace("stranger/web", repo))), repo: "stranger/web", branch: "pi/issue-5" }), null, "another repository's");
});

// Issue #1738: what Forgejo 15.0.13 answered for branches with two pull requests that both ended (the lab of 2026-12-30).
const ENDED = JSON.parse(readFileSync(new URL("./fixtures/work-lab/forgejo-ended.json", import.meta.url), "utf8"));
const endedLab = ({ closed = null } = {}) => {
	const asked = [];
	const request = async (_method, path) => {
		asked.push(path);
		if (path.includes("/pulls?state=open")) return [];
		if (closed !== null && path.includes("/pulls?state=closed")) return closed(Number(/[?&]page=(\d+)/.exec(path)[1]));
		if (path === `/repos/${ENDED.repository.split(",")[0]}`) return { default_branch: "main" };
		const found = ENDED.calls.find((c) => c.path === `/api/v1${path}`);
		if (!found) throw Object.assign(new Error(`no lab answer for ${path}`), { status: 599 });
		if (found.status !== 200) throw Object.assign(new Error("lab status"), { status: found.status });
		return structuredClone(found.answer);
	};
	return { asked, request, find: (branch) => forgejo.findWorkPullRequest({ request, repo: "human/web", branch }) };
};
const closedList = ENDED.calls.find((c) => c.label === "closed, no sort").answer;

test("issue #1738, measured: of two that ended the newest is found, however each ended", async () => {
	for (const [branch, oldest, newest, state] of [["pi/issue-13", 1, 2, "merged"], ["pi/issue-20", 3, 4, "closed"], ["pi/issue-30", 5, 6, "merged"]]) {
		const w = endedLab();
		assert.equal(ENDED.calls.find((c) => c.path.endsWith(`/pulls/main/${branch}`)).answer.number, oldest, "what the lookup alone answers");
		const got = await w.find(branch);
		assert.deepEqual([got.number, got.state], [newest, state], branch);
		assert.equal(w.asked.filter((p) => p.includes("state=closed")).length, 1, "one request more");
	}
	const none = endedLab();
	assert.equal(await none.find("pi/issue-99"), null);
	assert.equal(none.asked.some((p) => p.includes("state=closed")), false, "a branch without one asks for no list");
});

test("issue #1738: a fork's branch of the same name is passed over, a list in another order is read whole, and one that does not say is no answer", async () => {
	const fork = closedList.map((p) => (p.number === 2 ? { ...p, head: { ...p.head, repo: { full_name: "stranger/web" } } } : p));
	assert.equal((await endedLab({ closed: (n) => (n === 1 ? fork : []) }).find("pi/issue-13")).number, 1);
	const turned = [...closedList].reverse();
	assert.equal((await endedLab({ closed: (n) => [turned.slice(0, 3), turned.slice(3)][n - 1] ?? [] }).find("pi/issue-20")).number, 4, "oldest first: the page that ends at the one known ends nothing");
	const three = [{ ...closedList.find((p) => p.number === 2), number: 9 }, ...closedList];
	assert.equal((await endedLab({ closed: (n) => (n === 1 ? three : []) }).find("pi/issue-13")).number, 9, "of three the highest number");
	// Each page newer than the one known, and none of the branch: the pages run out.
	const busy = endedLab({ closed: (n) => Array.from({ length: 50 }, (_, i) => ({ ...closedList[0], number: 9000 - (n - 1) * 50 - i })) });
	assert.deepEqual(await busy.find("pi/issue-13"), { ambiguous: true });
	assert.equal(busy.asked.filter((p) => p.includes("state=closed")).length, forgejo.FORGEJO_PULL_PAGES);
	// The one known is the newest: one request, whatever the closed ones before it.
	const quiet = endedLab({ closed: () => closedList.filter((p) => p.number !== 2) });
	assert.equal((await quiet.find("pi/issue-13")).number, 1);
	assert.equal(quiet.asked.filter((p) => p.includes("state=closed")).length, 1);
	// A list this account may not read is unread, and neither "none" nor the older one.
	const closed = endedLab({ closed: () => { throw Object.assign(new Error("x"), { status: 403 }); } });
	assert.equal(await forgejo.findWorkPullRequest({ request: closed.request, repo: "human/web", branch: "pi/issue-13", unread: "unread" }), "unread");
	const opened = endedLab();
	assert.deepEqual([(await forgejo.findWorkPullRequest({ request: async (m, path) => { const got = await opened.request(m, path); return got.number === 1 ? { ...got, state: "open", merged: false } : got; }, repo: "human/web", branch: "pi/issue-13" })).number, opened.asked.some((p) => p.includes("state=closed"))], [1, false], "one opened again since the open list was read is the answer");
	assert.deepEqual(await endedLab({ closed: () => ({ message: "odd" }) }).find("pi/issue-13"), { ambiguous: true });
	assert.deepEqual(await endedLab({ closed: () => [{ number: "2" }] }).find("pi/issue-13"), { ambiguous: true });
});

test("Forgejo measured: each failed check comes with its word, its note and its link; a name lasts from run to run", async () => {
	const none = async (m, path, request) => (path.includes("page=2") ? call("pr1 statuses, the page past the last").answer : request(m, path));
	const read = async (label) => { const { request } = lab(label); return forgejo.checkCountsOf({ request: (m, path) => none(m, path, request), repo, sha: PR.head.sha }); };
	const actions = await read("pr1 statuses from Forgejo Actions");
	assert.deepEqual([actions.state, actions.passed, actions.failed, actions.pending], ["failed", 2, 1, 0], "a skipped job passes");
	assert.deepEqual(actions.failing, [{ name: "ci / test (pull_request)", conclusion: "failure", url: "/labowner/work-look-lab/actions/runs/1/jobs/0", summary: "Failing after 0s" }]);
	const every = await read("pr1 statuses of every word");
	assert.deepEqual([every.state, every.passed, every.failed, every.pending], ["failed", 3, 4, 1]);
	assert.deepEqual(every.failing.map((c) => [c.name, c.conclusion]), [["ci / test (pull_request)", "failure"], ["lab/unit", "failure"], ["lab/scan", "error"], ["lab/size", "warning"]]);
	assert.equal(every.names.includes("lab/build"), true, "a context that failed and then passed counts by its latest");
	assert.equal(isFixable(every.failing), true);
	// The gate's own read of the same answer is what it was.
	const { request } = lab("pr1 statuses of every word");
	assert.equal((await forgejo.checksStateOf({ request: (m, path) => none(m, path, request), repo, sha: PR.head.sha })).state, "failed");
	// A list longer than is read is unreadable, never the part that was.
	const { request: full } = lab("pr1 statuses of every word");
	const page = await full("GET", `/repos/${repo}/commits/${PR.head.sha}/status?limit=50&page=1`);
	assert.equal((await forgejo.checkCountsOf({ request: async () => page, repo, sha: PR.head.sha })).state, "unreadable");
	for (const bad of [async () => ({ statuses: {} }), async () => null, async () => { throw Object.assign(new Error("x"), { status: 403 }); }]) assert.equal((await forgejo.checkCountsOf({ request: bad, repo, sha: PR.head.sha })).state, "unreadable");
});

test("Forgejo measured: a review counts by each reviewer's last decision, a dismissal clears it, a comment and an ask decide nothing", async () => {
	for (const [label, review] of [["reviews, none", "none"], ["reviews, one asked for", "none"], ["reviews, a comment", "none"], ["reviews, changes requested", "changes-requested"], ["reviews, changes requested then dismissed", "none"], ["reviews, approved", "approved"], ["reviews, approved then a comment", "approved"], ["reviews, approved and then a push", "approved"]]) {
		const { request } = lab(label);
		const read = (exclude) => forgejo.reviewStateOf({ request: async (m, path) => (path.includes("page=1") && call(label).answer.length > 0 ? request(m, path) : call("reviews, the page past the last").answer), repo, number: PR.number, exclude });
		assert.equal((await read([])).review, review, label);
	}
	const { request } = lab("reviews, approved");
	assert.equal((await forgejo.reviewStateOf({ request: async (m, path) => (path.includes("page=1") ? request(m, path) : []), repo, number: PR.number, exclude: [3] })).review, "none", "the jobs' own identity is left out");
	assert.equal((await forgejo.reviewStateOf({ request: async () => call("reviews, approved").answer, repo, number: PR.number })).review, "unknown", "more pages than are read");
	assert.equal(await forgejo.reviewStateOf({ request: async () => { throw Object.assign(new Error("x"), { status: 404 }); }, repo, number: 1 }), null);
});

test("Forgejo measured: who pushed a head is the feed's newest push on that branch, at that very commit, and nothing else", async () => {
	const by = (label, branch, head) => { const { request } = lab(label); return forgejo.pushedByOf({ request, repo, branch, head }); };
	const tip = call("job branch tip").answer.commit.id;
	const heads = (label) => call(label).answer.filter((a) => a.op_type === "commit_repo" && a.ref_name === "refs/heads/pi/issue-1" && a.content !== "").map((a) => [JSON.parse(a.content).HeadCommit.Sha1, a.act_user.id]);
	const [[person, personId]] = heads("pushes, after a person pushed");
	const [[forced, forcedId]] = heads("pushes, after the jobs' forced push");
	assert.deepEqual([personId, forcedId], [3, 2]);
	assert.equal(await by("pushes, right after a person pushed", "pi/issue-1", tip), 2, "the entry of the jobs' own push");
	assert.equal(await by("pushes, right after a person pushed", "pi/issue-1", person), null, "the push is made and not in the feed yet: not known, never the pusher before");
	assert.equal(await by("pushes, after a person pushed", "pi/issue-1", person), 3);
	assert.equal(await by("pushes, after a person pushed", "pi/issue-1", tip), null, "the jobs' push is not the newest any more");
	assert.equal(await by("pushes, after the jobs' forced push", "pi/issue-1", forced), 2, "a forced push is one like any");
	// The timeline files the person's push under the account that opened the pull request: why it is not read for this.
	const label = "pushes, the jobs opened a pull request on a branch a person pushed";
	const theirs = JSON.parse(call(label).answer.find((a) => a.ref_name === "refs/heads/pi/issue-2" && a.content !== "").content).HeadCommit.Sha1;
	assert.equal(call("timeline, the jobs opened it on a branch a person pushed").answer.find((e) => e.type === "pull_push").user.id, 2);
	assert.equal(await by(label, "pi/issue-2", theirs), 3);
	let pages = 0;
	assert.equal(await forgejo.pushedByOf({ request: async () => { pages += 1; return [{ op_type: "create_issue" }]; }, repo, branch: "pi/issue-1", head: tip }), null);
	assert.equal(pages, forgejo.FORGEJO_ACTIVITY_PAGES, "a feed that never names the branch is read that far and no further");
	for (const request of [async () => [], async () => ({}), async () => { throw Object.assign(new Error("x"), { status: 404 }); }, async () => [{ op_type: "commit_repo", ref_name: "refs/heads/pi/issue-1", content: "", act_user: { id: 2 } }]]) assert.equal(await forgejo.pushedByOf({ request, repo, branch: "pi/issue-1", head: tip }), null);
});

/** The real read over a recorded status answer, whole or only the checks `keep` takes. */
const countsOf = (label, keep = () => true) => forgejo.checkCountsOf({ request: async (_m, path) => (path.includes("page=2") ? { statuses: [] } : { ...call(label).answer, statuses: call(label).answer.statuses.filter(keep) }), repo, sha: /commits\/([0-9a-f]+)\//.exec(call(label).path)[1] });

test("Forgejo measured: a cancelled run reads failure there and is told apart by its note alone", async () => {
	const before = await countsOf("statuses while runs wait, run and are blocked");
	assert.deepEqual([before.state, before.failed, before.pending], ["failed", 1, 5], "waiting, running and blocked are all still going");
	const after = await countsOf("statuses after a person cancelled the runs");
	assert.deepEqual([after.state, after.failed, after.pending], ["failed", 6, 0], "cancelled is not passed: the merge gate still waits for a person");
	assert.deepEqual(after.failing.map((c) => [c.name, c.conclusion]), [
		["ci / long (pull_request)", "cancelled"], ["ci / nobody (pull_request)", "cancelled"], ["ci / second (pull_request)", "cancelled"],
		["matrix / test (1) (pull_request)", "cancelled"], ["matrix / test (2) (pull_request)", "failure"], ["matrix / test (3) (pull_request)", "cancelled"],
	]);
});

test("a cancelled run on Forgejo starts nothing, and beside a check that failed it moves no signature", async () => {
	const before = await countsOf("statuses while runs wait, run and are blocked");
	const after = await countsOf("statuses after a person cancelled the runs");
	assert.equal(checksSignature(after.failing), checksSignature(before.failing), "the one that failed, whatever became of the others");
	const only = await countsOf("statuses after a person cancelled the runs", (s) => s.context.startsWith("ci /"));
	assert.deepEqual([only.state, isFixable(only.failing)], ["failed", false]);
	// The whole way: a look at a pull request whose run somebody cancelled finds nothing to send.
	const number = 9;
	const head = PR.head.sha;
	const start = { ...emptyWorkRecord("forgejo:labowner/work-look-lab#1", 0), type: "issue", followUps: { made: { repo, flow: "fix", matched: { index: 0, type: "label" } }, pushed: { head, runId: "r", at: 0 } } };
	const look = async (checks) => {
		const forge = { kind: "forgejo", reads: async () => ({ request: async () => null }), selfId: () => 2, read: { ...forgejo, findWorkPullRequest: async () => ({ number, state: "open", draft: false, head, base: "main", authorId: 2 }), lookPullRequestOf: async () => ({ etag: null, number, state: "open", draft: false, head, branch: "pi/issue-1", base: "main", authorId: 2, headRepo: repo, mergeable: "clean", closedAt: null }), defaultBranchOf: async () => "main", reviewStateOf: async () => ({ etag: null, review: "none" }), itemStateOf: async () => ({ etag: null, state: "open", closedAt: null }), checkCountsOf: async () => checks } };
		const record = applyLookFacts(start, (await lookAt({ record: start, forge, at: 1_000 })).facts, 1_000);
		return judgeFollowUp(record, { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, capMicros: null, maxItemMicros: null }, { at: 1_000 });
	};
	assert.equal(await look(only), null);
	assert.equal((await look(after)).word, "send", "the matrix job that did fail is sent back");
});

test("Forgejo measured: an issue author's permission is an admin's to read: the jobs' own account gets no answer, never a yes", async () => {
	const read = (label, as = "admin") => { const jobs = lab("issue 1"); const { request } = lab(label); return forgejo.issueAuthorCanWrite({ request: jobs.request, admin: as === "admin" ? request : null, repo, number: 1 }); };
	// The issue read is trimmed to the author's id in the lab; the route needs a login.
	const issue = call("issue 1");
	issue.answer.user.login = "reviewer";
	assert.equal(await read("an author's permission, asked by the jobs' identity"), null, "403");
	assert.equal(await read("an author's permission, asked by a jobs' identity that is an admin"), true);
	assert.equal(await read("the same, asked by an admin of the repository"), true);
	assert.equal(await read("the same, asked by an admin of the repository", "nobody"), null);
	// The list of who may be assigned is open to the jobs' account and names an organisation's readers: not a stand-in.
	assert.equal(call("an organisation's repository: who may be assigned, a team's reader among them").answer.some((u) => u.id === 3), true);
	assert.equal(call("that reader's permission, asked by an admin of the repository").answer.permission, "read");
	issue.answer.user.login = "stranger";
	assert.equal(await read("a read-only collaborator's permission, asked by an admin of the repository"), false);
});

test("a look on Forgejo reads all of it: ours, red with its failed check, and a conflict only on the second look", async () => {
	const { number } = PR;
	const read = (pr) => ({ ...forgejo, findWorkPullRequest: async () => ({ number, state: "open", draft: false, head: PR.head.sha, base: "main", authorId: 2 }), lookPullRequestOf: async () => ({ ...(await forgejo.lookPullRequestOf({ ...lab(pr), repo, number: call(pr).answer.number })), number, head: PR.head.sha, branch: "pi/issue-1" }), defaultBranchOf: async () => "main", branchTipOf: async () => MAIN, reviewStateOf: async () => ({ etag: null, review: "none" }), itemStateOf: async () => ({ etag: null, state: "open", closedAt: null }), checkCountsOf: async () => { const { request } = lab("pr1 statuses from Forgejo Actions"); return forgejo.checkCountsOf({ request: async (m, path) => (path.includes("page=2") ? { statuses: null } : request(m, path)), repo, sha: PR.head.sha }); } });
	const forge = (pr) => ({ kind: "forgejo", reads: async () => ({ request: async () => null }), read: read(pr), selfId: () => 2 });
	const start = { ...emptyWorkRecord("forgejo:labowner/work-look-lab#1", 0), type: "issue" };
	const one = applyLookFacts(start, (await lookAt({ record: start, forge: forge("pr3 in conflict, settled"), at: 1_000 })).facts, 1_000);
	assert.deepEqual([one.pr.ours, one.mergeable, one.measured], [true, "unknown", true]);
	assert.deepEqual(one.checks.failing, [{ name: "ci / test (pull_request)", conclusion: "failure" }], "the name and the word, and neither the note nor the link");
	assert.deepEqual([one.checks.fixable, one.checks.signature], [true, checksSignature([{ name: "ci / test (pull_request)", conclusion: "failure" }])]);
	const two = applyLookFacts(one, (await lookAt({ record: one, forge: forge("pr3 in conflict, settled"), at: 400_000 })).facts, 400_000);
	assert.deepEqual([two.mergeable, two.baseTip], ["conflict", MAIN]);
	const clean = applyLookFacts(two, (await lookAt({ record: two, forge: forge("pr1 settled, clean"), at: 800_000 })).facts, 800_000);
	assert.deepEqual([clean.mergeable, clean.baseTip, clean.refusedSeen], ["clean", null, null]);
	// A person's pull request settles the same way, so it is not looked at every five minutes for a word that never comes.
	const theirs = { ...emptyWorkRecord("forgejo:labowner/work-look-lab#9", 0), type: "pull_request", pr: { number, state: "open", draft: false, head: PR.head.sha, baseHash: null, ours: false, closedAt: null, movedAt: 0 } };
	const seen = applyLookFacts(theirs, (await lookAt({ record: theirs, forge: forge("pr3 in conflict, settled"), at: 1_000 })).facts, 1_000);
	assert.equal(applyLookFacts(seen, (await lookAt({ record: seen, forge: forge("pr3 in conflict, settled"), at: 400_000 })).facts, 400_000).mergeable, "conflict");
	// A single false between two clean answers is Forgejo's check, not a conflict.
	const check = applyLookFacts(clean, (await lookAt({ record: clean, forge: forge("pr1 while Forgejo checks it after an unrelated move of main, no conflict"), at: 900_000 })).facts, 900_000);
	assert.equal(check.mergeable, "unknown");
});

test("GitHub: each failed check run and status with its conclusion, link and note, one entry per run; and who pushed, by the activity's newest entry", async () => {
	const runs = { total_count: 4, check_runs: [
		{ name: "test", status: "completed", conclusion: "failure", details_url: "https://ci/1", output: { title: "2 failed", summary: "a\nb" } },
		{ name: "test", status: "completed", conclusion: "timed_out", html_url: "https://gh/2", output: { title: null, summary: null } },
		{ name: "ok", status: "completed", conclusion: "success" }, { name: "wait", status: "in_progress", conclusion: null },
	] };
	const tally = github.tallyChecks(runs, { statuses: [{ context: "ext", state: "error", description: "crashed", target_url: "https://x" }, { context: "fine", state: "success" }] });
	assert.deepEqual([tally.state, tally.failed, tally.pending], ["failed", 2, 1]);
	assert.deepEqual(tally.failing, [
		{ name: "test", conclusion: "failure", url: "https://ci/1", summary: "2 failed\na\nb" }, { name: "test", conclusion: "timed_out", url: "https://gh/2", summary: null }, { name: "ext", conclusion: "error", url: "https://x", summary: "crashed" },
	]);
	assert.deepEqual(github.tallyChecks({ total_count: 200, check_runs: [] }, null).failing, []);
	const head = "a".repeat(40);
	const ref = "refs/heads/pi/issue-1";
	const by = (data) => github.pushedByOf({ request: async (route, params) => { assert.deepEqual([route, params.ref], ["GET /repos/{owner}/{repo}/activity", ref]); return { data }; }, repo: "acme/web", branch: "pi/issue-1", head });
	assert.equal(await by([{ ref, after: head, activity_type: "push", actor: { id: 9 } }]), 9);
	assert.equal(await by([{ ref, after: "b".repeat(40), actor: { id: 9 } }]), null, "a newer push, or one not written yet");
	assert.equal(await by([{ ref: "refs/heads/main", after: head, actor: { id: 9 } }]), null);
	assert.equal(await by([]), null);
	assert.equal(await by([{ ref, after: head, actor: null }]), null);
	assert.equal(await github.pushedByOf({ request: async () => { throw Object.assign(new Error("x"), { status: 403 }); }, repo: "acme/web", branch: "b", head }), null);
});

test("issue #1357: a look on Forgejo reads the issue's own title, and the pull request's for work that began on one", async () => {
	// The lab's answers had their titles taken out, so one is put in: Forgejo gives both in the answer a look reads anyway.
	const answers = (titles) => ({ request: async (_method, path) => ({ ...structuredClone(call(path.includes("/pulls/") ? "pr1 settled, clean" : "issue 1").answer), ...titles }), repo, number: 1 });
	assert.equal((await forgejo.lookPullRequestOf(answers({ title: "Sort exports by date" }))).title, "Sort exports by date");
	assert.deepEqual(await forgejo.itemStateOf(answers({ state: "open", title: "Exports <b>sorted</b>" })), { etag: null, state: "open", closedAt: null, title: "Exports <b>sorted</b>", openedBy: "stranger", labels: null, closedAs: null, openedAt: null, said: null }, "with who opened it, in the same answer");
	assert.equal((await forgejo.itemStateOf(answers({ state: "open", title: "x", user: { login: "a b" } }))).openedBy, null, "a name that is no login is nobody's");
	// Issue #1572: what a task was for is read from its labels, and one that was closed is finished: Forgejo says no more than that it is.
	const closed = await forgejo.itemStateOf(answers({ state: "closed", title: "x", labels: [{ name: "customer" }, { name: "" }, { id: 4 }, null, { name: "area/api" }] }));
	assert.deepEqual([closed.labels, closed.closedAs], [["customer", "area/api"], "closed"]);
	assert.deepEqual((await forgejo.lookPullRequestOf(answers({ labels: [{ name: "customer" }] }))).labels, ["customer"]);
	assert.equal((await forgejo.lookPullRequestOf(answers({ title: "x", user: { id: 4, login: "sam" } }))).openedBy, "sam");
	assert.equal((await forgejo.itemStateOf(answers({ state: "open", title: 7 }))).title, null, "anything but a string is no title");
	assert.equal((await forgejo.lookPullRequestOf(answers({ title: 7 }))).title, null);
	const read = { ...forgejo, findWorkPullRequest: async () => null, defaultBranchOf: async () => "main", itemStateOf: async () => ({ etag: null, state: "open", closedAt: null, title: "Exports sorted", openedBy: "lee" }) };
	const record = { ...emptyWorkRecord("forgejo:labowner/work-look-lab#1", 0), type: "issue" };
	const looked = await lookAt({ record, forge: { kind: "forgejo", reads: async () => ({ request: async () => null }), selfId: () => 2, read }, at: 1_000 });
	assert.deepEqual([looked.title, looked.openedBy], ["Exports sorted", "lee"]);
	// Issue #1308: a search that could not see every open pull request leaves the look as one that found none.
	const unsure = await lookAt({ record, forge: { kind: "forgejo", reads: async () => ({ request: async () => null }), selfId: () => 2, read: { ...read, findWorkPullRequest: async () => ({ ambiguous: true }) } }, at: 1_000 });
	assert.deepEqual(unsure.facts, looked.facts);
});
