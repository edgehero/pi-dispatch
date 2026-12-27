import assert from "node:assert/strict";
import { test } from "node:test";
import * as github from "../src/merge-gate-reads.mjs";
import * as forgejo from "../src/merge-gate-forgejo-reads.mjs";
import { OUTCOME_AFTER_MEASURED, changeOf, outcomeSubjectOf, revertsCommit, subjectOk } from "../src/outcome-follow.mjs";
import { OUTCOME_LOOKS_MAX, OUTCOME_REQUESTS_MAX } from "../src/outcome-record.mjs";
import { DAY, MINUTE, T0, finishedRun, lab, outcomeWorld, sha } from "./helpers/outcome-world.mjs";

const HEAD = sha("a");
const BASE = sha("b");
const MERGE = sha("c");
const REVERT = sha("d");
const openPr = (over = {}) => ({ number: 9, state: "open", head: HEAD, branch: "pi/issue-5", openedAt: T0 + 5 * MINUTE, ...over });
const merged = (over = {}) => openPr({ state: "merged", mergedAt: T0 + 30 * MINUTE, mergeCommit: MERGE, ...over });
const passing = { [HEAD]: [["test", "success"], ["lint", "success"]], [MERGE]: [["test", "success"]] };
const mergeCommit = (parents, message = "Merge pull request #9") => ({ sha: MERGE, parents, message, at: T0 + 30 * MINUTE });

test("#1308 a run that opened a pull request: the tip it started from and left, its pull request, and its checks within 2 hours", async () => {
	for (const kind of ["github", "forgejo"]) {
		const world = outcomeWorld({ kind, facts: { tip: HEAD, pr: openPr(), files: ["src/a.mjs"], checks: passing } });
		assert.deepEqual(await finishedRun(world, { tipBefore: BASE }), { followed: true });
		const got = await world.run(T0 + 2 * 60 * MINUTE);
		const { looks, requests, ...rest } = got;
		assert.deepEqual(rest, {
			v: 1, runId: "run-1", repo: `${kind}:acme/web`, kind, branch: "issue", endedAt: "2026-12-01T10:10:00.000Z", before: BASE, head: HEAD, change: "pushed", pullRequest: 9, openedAt: "2026-12-01T10:05:00.000Z",
			checks: { state: "passed", passed: 2, failed: 0, pending: 0, at: "2026-12-01T10:25:00.000Z" }, checksEditable: false, review: "none", delivery: "open", mergedAt: null, mergeSeenAt: null, mergeCommit: null, mergedBy: null, firstPass: null, after: null, afterChecks: null, revertedAt: null,
		});
		assert.deepEqual(looks.map((l) => [l.step, l.read]), [["look-0", true], ["checks-0", true]], "the checks stop at the first look that is not pending");
		assert.equal(requests, world.asked.length);
	}
});

test("#1308 a run that pushed nothing is `none` after one look; one whose start nobody read is `unknown`, never `none`", async () => {
	for (const [tip, tipBefore] of [[null, null], [BASE, BASE]]) {
		const world = outcomeWorld({ facts: { tip, pr: null } });
		await finishedRun(world, { tipBefore });
		const got = await world.run(T0 + 14 * DAY);
		assert.deepEqual([got.change, got.delivery, got.pullRequest, got.looks.length], ["none", "none", null, 1]);
	}
	const unread = outcomeWorld({ facts: { tip: BASE, pr: null } });
	await finishedRun(unread, { tipBefore: 403 });
	const got = await unread.run(T0 + 14 * DAY);
	assert.deepEqual([got.before, got.change], [null, "unknown"]);
	const table = (before, tip, head, more = {}) => changeOf({ before: { read: before, tip: before === "tip" ? BASE : null }, tip, head, ...more });
	assert.equal(table("absent", "tip", HEAD), "pushed");
	assert.equal(table("unread", "tip", HEAD, { openedDuring: true }), "pushed");
	assert.equal(table("tip", "absent", null), "unknown", "a branch somebody took away says nothing of the run");
	assert.equal(table("absent", "absent", null, { listed: false }), "unknown", "a 404 from a repository that does not answer is no absent branch");
	assert.equal(table("absent", "unread", null), "unknown");
});

test("#1308 merged by a person: first pass at the run's own head, and not when another push came after", async () => {
	const own = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: passing, commits: [mergeCommit(1)] } });
	await finishedRun(own, { tipBefore: null });
	await own.run(T0 + 60 * MINUTE);
	own.facts.pr = merged();
	const got = await own.run(T0 + 1.5 * DAY);
	assert.deepEqual([got.delivery, got.mergedBy, got.firstPass, got.mergedAt, got.mergeCommit, got.after], ["merged", "other", true, "2026-12-01T10:30:00.000Z", MERGE, "watching"]);
	const other = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: passing, commits: [mergeCommit(1)] } });
	await finishedRun(other, { tipBefore: null });
	await other.run(T0 + 60 * MINUTE);
	other.facts.pr = merged({ head: sha("e") });
	const moved = await other.run(T0 + 1.5 * DAY);
	assert.deepEqual([moved.delivery, moved.firstPass], ["moved", false]);
});

test("#1308 the merge gate's own facts are copied: its pinned tip, its merge and its review, and nothing is asked for them", async () => {
	const decision = { outcome: "merged", pullRequest: 9, facts: { review: "approve" } };
	const gates = { decisionOf: async () => decision, reviewOf: async () => ({ v: 1, head: HEAD, verdict: "approve" }), mergedBy: async () => false };
	const world = outcomeWorld({ gates, facts: { tip: HEAD, pr: merged(), files: [], checks: passing, commits: [mergeCommit(1)] } });
	await finishedRun(world, { gate: Promise.resolve({ queued: true, pin: "push", head: HEAD }) });
	assert.equal(world.asked.filter((r) => r.includes("/branches/")).length, 1, "the start's read alone: the tip it left is the gate's");
	const got = await world.run(T0 + 60 * MINUTE);
	assert.deepEqual([got.review, got.mergedBy, got.delivery], ["approve", "grant", "merged"]);
	assert.ok(world.asked.every((r) => !/reviews/.test(r)), "a review is never read from the forge");
	const waiting = outcomeWorld({ gates: { decisionOf: async () => ({ outcome: "waiting", facts: { review: "requested" } }), reviewOf: async () => null, mergedBy: async () => false }, facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(waiting, { gate: Promise.resolve({ queued: true, head: HEAD }) });
	assert.equal((await waiting.run(T0 + 2 * DAY)).review, null, "not in yet");
	assert.equal((await waiting.run(T0 + 8 * DAY)).review, "missing", "never came");
});

test("#1308 the shared look's result is copied, not read again, while it is of this pull request and this head", async () => {
	const shared = (over = {}, pr = {}) => ({ lookedAt: T0 + 11 * MINUTE, unreadable: false, runs: [{ id: "run-1" }], checks: { state: "passed", passed: 3, failed: 0, pending: 0, names: ["a name"] }, pr: { number: 9, state: "open", ours: true, head: HEAD, openedAt: T0 + 5 * MINUTE, closedAt: null, mergedAt: null, mergeCommit: null, changedFiles: 1, ...pr }, ...over });
	const world = (record) => outcomeWorld({ work: { aliasOf: async () => null, read: async () => ({ record: record() }) }, facts: { tip: HEAD, pr: openPr(), files: ["Jenkinsfile"], checks: passing } });
	let at = T0 + 11 * MINUTE;
	const one = world(() => shared({ lookedAt: at }));
	await finishedRun(one, { tipBefore: null });
	await one.run(T0 + 13 * MINUTE);
	at = T0 + 22 * MINUTE;
	const got = await one.run(T0 + 30 * MINUTE);
	assert.deepEqual([got.pullRequest, got.checks.passed, got.checks.at, got.checksEditable], [9, 3, "2026-12-01T10:22:00.000Z", true]);
	assert.deepEqual(one.asked.map((r) => r.replace(/^.*\{repo\}/, "")), ["/branches/{branch}", "/branches/{branch}", "/pulls/{pull_number}/files"], "only the two tips and the file list were asked of the forge");
	for (const [why, record] of [["another head", () => shared({ lookedAt: at }, { head: sha("e") })], ["too old", () => shared({ lookedAt: T0 - 11 * MINUTE })], ["unread", () => shared({ lookedAt: at, unreadable: true })]]) {
		const two = world(record);
		await finishedRun(two, { tipBefore: null });
		assert.equal((await two.run(T0 + 30 * MINUTE)).checks.passed, 2, `${why}: its checks are read from the forge`);
	}
	const theirs = world(() => shared({ lookedAt: at }, { ours: null, number: 77 }));
	await finishedRun(theirs, { tipBefore: null });
	assert.equal((await theirs.run(T0 + 30 * MINUTE)).pullRequest, 9, "one the look could not judge is found and judged here");
	const replica = world(() => shared({ lookedAt: at }));
	await finishedRun(replica, { tipBefore: null, job: { replica: 2 } });
	replica.facts.pr = openPr({ branch: "pi/issue-5-r2", number: 12 });
	assert.equal((await replica.run(T0 + 30 * MINUTE)).pullRequest, 12, "a replica's branch is its own, which the shared look never reads");
});

test("#1308 a failed read leaves the field unknown and says so, and a later look fills it", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: 403, files: [], checks: passing } });
	await finishedRun(world, { tipBefore: BASE });
	const got = await world.run(T0 + 11 * MINUTE);
	assert.deepEqual([got.delivery, got.pullRequest, got.looks.at(-1).read, got.change], ["unknown", null, false, "pushed"], "a list nobody could read is never no pull request");
	world.facts.pr = openPr();
	assert.deepEqual([(await world.run(T0 + 30 * MINUTE)).delivery, world.store.records.get("run-1").pullRequest], ["open", 9]);
	const checks = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: { [HEAD]: 403 } } });
	await finishedRun(checks, { tipBefore: BASE });
	const unread = await checks.run(T0 + 5 * 60 * MINUTE);
	assert.deepEqual([unread.checks.state, unread.checks.passed, unread.looks.filter((l) => l.step.startsWith("checks")).map((l) => l.read)], ["unreadable", null, [false, false, false]]);
	const who = outcomeWorld({ self: null, facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(who, { tipBefore: BASE });
	assert.equal((await who.run(T0 + 11 * MINUTE)).delivery, "unknown", "without its own identity the worker cannot say whose pull request it is");
});

test("#1308 a pull request is the run's only when the jobs' identity opened it to the default branch, and an old ended one is not", async () => {
	for (const [why, pr] of [["another author", { by: 8 }], ["another base", { base: "release" }], ["merged before the run began", { state: "merged", head: sha("e"), openedAt: T0 - 2 * DAY, mergedAt: T0 - DAY, mergeCommit: MERGE }]]) {
		const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr(pr), files: [], checks: passing } });
		await finishedRun(world, { tipBefore: BASE });
		const got = await world.run(T0 + 20 * MINUTE);
		assert.deepEqual([got.pullRequest, got.delivery], [null, "none"], why);
	}
	const theirs = outcomeWorld({ facts: { tip: null, pr: openPr({ by: 8, branch: "theirs" }), files: [], checks: passing } });
	await finishedRun(theirs, { job: { target: { type: "pull_request", number: 9 } } });
	const got = await theirs.run(T0 + 14 * DAY);
	assert.deepEqual([got.branch, got.before, got.head, got.delivery, got.looks.length], ["pull-request", HEAD, HEAD, "none", 1], "a run on somebody's own pull request");
	const cron = outcomeWorld({ facts: { tip: HEAD, pr: openPr({ branch: "pi/issue-cron-nightly" }), files: [], checks: passing } });
	await finishedRun(cron, { job: { target: undefined, cron: true, trigger: { id: "nightly" } } });
	assert.deepEqual([(await cron.run(T0 + 20 * MINUTE)).branch, cron.store.records.get("run-1").pullRequest], ["schedule", 9]);
	const fork = outcomeWorld({ facts: { tip: HEAD, pr: openPr({ branch: `pi/issue-5-fork-${"1".repeat(32)}` }), files: [], checks: passing } });
	await finishedRun(fork, { job: { fork: { id: "1".repeat(32) } } });
	assert.equal((await fork.run(T0 + 20 * MINUTE)).pullRequest, 9);
});

test("#1308 whether the change touched CI or review rules: from one page of its files, and null when that is not all of them", async () => {
	const many = Array.from({ length: 101 }, (_, i) => `src/${i}.mjs`);
	for (const kind of ["github", "forgejo"]) for (const [files, want] of [[["src/a.mjs", ".github/workflows/ci.yml"], true], [["CODEOWNERS"], true], [["docs/x.md"], false], [[{ filename: "ci.md", previous_filename: ".gitlab-ci.yml" }], true], [many, null], [[".github/x", ...many], true]]) {
		const world = outcomeWorld({ kind, facts: { tip: HEAD, pr: openPr(), files, checks: passing } });
		await finishedRun(world, { tipBefore: null });
		assert.equal((await world.run(T0 + 12 * MINUTE)).checksEditable, want, `${kind} ${JSON.stringify(files).slice(0, 60)}`);
	}
});

const followedMerge = async (kind, { parents = 1, commits = [], checks = passing, mergeSha = MERGE, facts = {}, store = null, onAfter } = {}) => {
	const world = outcomeWorld({ kind, onAfter, ...(store ? { store } : {}), facts: { tip: HEAD, pr: merged({ mergeCommit: mergeSha }), files: [], checks, commits: [...commits, { ...mergeCommit(parents), sha: mergeSha }], ...facts } });
	await finishedRun(world, { tipBefore: null });
	return { world, got: await world.run(T0 + 14 * DAY) };
};

test("#1308 after the merge: stable only for a shape the lab measured, and only when the page still holds the merge", async () => {
	assert.deepEqual(OUTCOME_AFTER_MEASURED, { github: ["one-parent", "merge-commit"], forgejo: ["merge-commit", "fast-forward"], gitlab: [], azure: [] });
	const word = async (...args) => (await followedMerge(...args)).got.after;
	assert.equal(await word("github", { parents: 1 }), "stable");
	assert.equal(await word("github", { parents: 2 }), "stable", "no commit names it and its timeline names no revert");
	assert.equal(await word("forgejo", { parents: 2 }), "stable");
	assert.equal(await word("forgejo", { parents: 1 }), "unknown");
	assert.equal(await word("forgejo", { parents: 1, mergeSha: HEAD, checks: { [HEAD]: [["test", "success"]] } }), "stable", "a fast-forward");
	assert.equal(await word("github", { facts: { commits: [{ sha: REVERT, parents: 1, message: "Later", at: T0 + DAY }] } }), "unknown", "a page that no longer reaches the merge");
	assert.equal(await word("github", { facts: { commits: 403 } }), "unknown");
	assert.equal(await word("github", { checks: { ...passing, [MERGE]: 403 } }), "unknown", "checks nobody could read are not checks that did not fail");
	assert.equal(await word("github", { checks: { ...passing, [MERGE]: [["test", "failure"]] } }), "checks-failed");
	assert.equal(await word("github", { checks: { ...passing, [MERGE]: [] } }), "stable", "a repository with no checks at the merge has none that failed");
});

test("#1308 a revert is a later commit naming the merge commit in full, wins over failed checks, and ends the looks", async () => {
	const failing = { ...passing, [MERGE]: [["test", "failure"]] };
	for (const kind of ["github", "forgejo"]) for (const parents of [1, 2]) {
		const { got } = await followedMerge(kind, { parents, checks: failing, commits: [{ sha: REVERT, parents: 1, message: `Revert "x"\n\nThis reverts commit ${MERGE}.`, at: T0 + 2 * 60 * MINUTE }] });
		assert.deepEqual([got.after, got.revertedAt, got.afterChecks.state, got.looks.filter((l) => l.step.startsWith("after")).length], ["reverted", "2026-12-01T12:00:00.000Z", "failed", 1]);
	}
	assert.equal(revertsCommit(`This reverts commit ${MERGE.slice(0, 12)}`, MERGE, "github"), false, "a short id is no match");
	assert.equal(revertsCommit(`revert ${MERGE}`, MERGE, "forgejo"), true);
	assert.equal(revertsCommit(`revert ${MERGE}`, MERGE, "github"), false, "that subject is Forgejo's own");
	assert.equal(revertsCommit(`Do not revert ${MERGE}`, MERGE, "forgejo"), false);
	const itself = await followedMerge("github", { facts: { commits: [{ ...mergeCommit(1), message: `This reverts commit ${MERGE}` }] } });
	assert.equal(itself.got.after, "stable", "the merge commit never takes itself back");
});

test("#1668 what came after a merge is told with the run's subject and its record, so the parts it touched can go back; a listener that throws costs no look", async () => {
	const told = [];
	const { got } = await followedMerge("github", { commits: [{ sha: REVERT, parents: 1, message: `Revert "x"\n\nThis reverts commit ${MERGE}.`, at: T0 + 2 * 60 * MINUTE }], onAfter: async (one) => { told.push(one); throw new Error("away"); } });
	const last = told.at(-1);
	assert.deepEqual([got.after, last.runId, last.after, last.record.mergeCommit, last.subject.repo], ["reverted", "run-1", "reverted", MERGE, "acme/web"]);
});

test("#1308 the lab's own answers: every revert it made is matched, or is the one shape the switch leaves out", async () => {
	for (const kind of ["github", "forgejo"]) {
		const { merges, calls } = lab(kind);
		const commits = (await (kind === "github" ? github : forgejo).defaultBranchCommitsOf({ repo: "a/b", since: 0, request: async () => (kind === "github" ? { data: calls.find((c) => c.label === "commits-since-all").answer } : calls.find((c) => c.label === "commits-after-hand").answer) }));
		assert.equal(merges.length, 7);
		for (const m of merges) {
			const own = commits.find((c) => c.sha === m.mergeCommit);
			const found = commits.some((c) => c.sha !== m.mergeCommit && revertsCommit(c.message, m.mergeCommit, kind));
			assert.equal(found, m.namesTheMergeCommit, `${kind} #${m.pr} ${m.style}`);
			const shape = own.parents >= 2 ? "merge-commit" : m.style === "fast-forward-only" ? "fast-forward" : "one-parent";
			// GitHub's Revert of a merge commit is seen on the merged pull request's timeline (the next test), not in a commit.
			if (!found && !(kind === "github" && shape === "merge-commit")) assert.ok(!OUTCOME_AFTER_MEASURED[kind].includes(shape), `${kind} #${m.pr}: a revert nobody can see must not read as stable`);
		}
	}
	const at = (kind, label) => lab(kind).calls.find((c) => c.label === label).answer;
	for (const style of ["merge", "squash", "rebase"]) {
		const g = await github.lookPullRequestOf({ repo: "a/b", number: 1, request: async () => ({ headers: {}, data: at("github", `merged-${style}-at-once`) }) });
		assert.deepEqual([g.state, g.mergeCommit, g.mergedAt === null, g.openedAt === null], ["merged", at("github", `merged-${style}-at-once`).merge_commit_sha, false, false]);
	}
	const trial = await github.lookPullRequestOf({ repo: "a/b", number: 1, request: async () => ({ headers: {}, data: at("github", "open-pr") }) });
	assert.deepEqual([typeof at("github", "open-pr").merge_commit_sha, trial.mergeCommit], ["string", null], "an open pull request's trial merge is no merge commit");
	const ff = await forgejo.lookPullRequestOf({ repo: "a/b", number: 1, request: async () => at("forgejo", "merged-fast-forward-only") });
	assert.equal(ff.mergeCommit, ff.head);
});

/** A merged pull request's timeline and the revert it names, as GitHub answers them: number 9 taken back by number 12. */
const revertPr = (over = {}) => ({ number: 12, state: "closed", merged: true, merged_at: new Date(T0 + 3 * 60 * MINUTE).toISOString(), base: { ref: "main" }, head: { ref: "revert-9-pi/issue-5", repo: { full_name: "acme/web" } }, ...over });
const crossed = (over = {}, number = 12) => ({ event: "cross-referenced", source: { type: "issue", issue: { number, repository: { full_name: "Acme/Web" }, pull_request: { merged_at: new Date(T0 + 3 * 60 * MINUTE).toISOString() }, ...over } } });

test("#1308 GitHub's own Revert of a merge commit is read from the timeline: the lab's two, and nothing of the branch is kept", async () => {
	const { merges, calls } = lab("github");
	const at = (label) => calls.find((c) => c.label === label).answer;
	const REPO = "edgehero/roadmap-lab-web";
	const request = (timeline) => async (route, params) => {
		if (route.endsWith("/timeline")) return { headers: {}, data: at(timeline) };
		if (route === "GET /repos/{owner}/{repo}") return { data: { default_branch: "main" } };
		return { headers: {}, data: at(params.pull_number === 23 ? "revert-pr-A" : params.pull_number === 33 ? "revert-pr-G" : "none") };
	};
	const read = (number, timeline) => github.revertPullRequestOf({ repo: REPO, number, mergedAt: Date.parse(at(timeline).find((e) => e.event === "merged").created_at), request: request(timeline) });
	const unnamed = merges.filter((m) => !m.namesTheMergeCommit).map((m) => m.pr);
	assert.deepEqual(unnamed, [20, 29], "the two no commit names");
	assert.deepEqual(await read(20, "timeline-A"), { at: Date.parse("2026-12-23T14:31:52Z") }, "merged by a merge commit");
	assert.deepEqual(await read(29, "timeline-G"), { at: Date.parse("2026-12-23T14:31:21Z") }, "merged by a rebase");
	assert.deepEqual(await read(27, "timeline-E"), { at: null }, "taken back by hand: the timeline has no such event, and the commit names it");
	const { world, got } = await followedMerge("github", { parents: 2, facts: { timeline: [crossed()], others: { 12: revertPr() } } });
	assert.deepEqual([got.after, got.revertedAt, got.looks.filter((l) => l.step.startsWith("after")).length], ["reverted", "2026-12-01T13:00:00.000Z", 1]);
	assert.ok(!/revert-9|"12"|:12[,}]/.test(JSON.stringify([got, world.lines])), "neither the branch nor the other pull request's number is on the record");
	const failing = await followedMerge("github", { parents: 2, checks: { ...passing, [MERGE]: [["test", "failure"]] }, facts: { timeline: [crossed()], others: { 12: revertPr() } } });
	assert.equal(failing.got.after, "reverted", "it wins over failed checks, as a named commit does");
	const squash = await followedMerge("github", { parents: 1, facts: { timeline: 500 } });
	assert.deepEqual([squash.got.after, squash.world.asked.some((r) => r.includes("timeline"))], ["stable", false], "asked only where no commit could have named the merge");
});

test("#1308 a cross-reference is a revert only from the same repository, merged later to the default branch, from the branch the button makes", async () => {
	const after = async (timeline, others = {}) => (await followedMerge("github", { parents: 2, facts: { timeline, others } })).got.after;
	const early = new Date(T0 + 10 * MINUTE).toISOString();
	for (const [why, timeline, pr] of [
		["another number", [crossed()], revertPr({ head: { ref: "revert-90-x", repo: { full_name: "acme/web" } } })],
		["a number that only begins so", [crossed()], revertPr({ head: { ref: "revert-9", repo: { full_name: "acme/web" } } })],
		["a branch of somebody's own", [crossed()], revertPr({ head: { ref: "my-revert-9-x", repo: { full_name: "acme/web" } } })],
		["another repository's", [crossed({ repository: { full_name: "acme/api" } })], revertPr()],
		["a fork's branch", [crossed()], revertPr({ head: { ref: "revert-9-x", repo: { full_name: "someone/web" } } })],
		["not merged", [crossed({ pull_request: { merged_at: null } })], revertPr()],
		["merged before", [crossed({ pull_request: { merged_at: early } })], revertPr({ merged_at: early })],
		["merged elsewhere", [crossed()], revertPr({ base: { ref: "release" } })],
		["an issue", [crossed({ pull_request: undefined })], revertPr()],
		["another event", [{ ...crossed(), event: "mentioned" }], revertPr()],
	]) assert.equal(await after(timeline, { 12: pr }), "stable", why);
	for (const [why, timeline, others] of [
		["the timeline was refused", 403, {}],
		["it goes on past the page", Array.from({ length: 101 }, () => ({ event: "commented" })), {}],
		["the other pull request was refused", [crossed()], { 12: 404 }],
		["more of them than are asked for", Array.from({ length: 6 }, (_, i) => crossed({}, 20 + i)), Object.fromEntries(Array.from({ length: 6 }, (_, i) => [20 + i, revertPr({ number: 20 + i, head: { ref: "x", repo: { full_name: "acme/web" } } })]))],
	]) assert.equal(await after(timeline, others), "unknown", `${why}: not known, never stable`);
	const read = (n) => github.revertPullRequestOf({ repo: "acme/web", number: 9, mergedAt: T0, request: async (route) => ({ headers: {}, data: route.endsWith("/timeline") ? Array.from({ length: n }, (_, i) => crossed({}, 20 + i)) : revertPr({ head: { ref: "x", repo: { full_name: "acme/web" } } }) }) });
	assert.deepEqual([await read(github.GITHUB_REVERTS_READ), await read(github.GITHUB_REVERTS_READ + 1)], [{ at: null }, null]);
});

test("#1308 bounds: at most 8 looks and 24 forge requests a run, retries and both branch reads counted, and past them nothing is asked", async () => {
	for (const kind of ["github", "forgejo"]) {
		const pending = { [HEAD]: [["test", null]], [MERGE]: [["test", null]] };
		const world = outcomeWorld({ kind, facts: { tip: HEAD, pr: openPr(), files: ["a"], checks: pending, commits: [mergeCommit(1)] } });
		await finishedRun(world, { tipBefore: BASE });
		await world.run(T0 + 6 * DAY);
		world.facts.pr = merged();
		const got = await world.run(T0 + 30 * DAY);
		assert.equal(got.looks.length, OUTCOME_LOOKS_MAX, "every step was taken");
		assert.ok(world.asked.length <= OUTCOME_REQUESTS_MAX, `${kind} asked ${world.asked.length}`);
		assert.equal(got.requests, world.asked.length, "and the record says how many");
	}
	const crowded = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: ["a"], checks: { [HEAD]: [["test", null]], [MERGE]: [["test", null]] }, commits: [mergeCommit(2)], timeline: Array.from({ length: 6 }, (_, i) => crossed({}, 20 + i)), others: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [20 + i, revertPr({ head: { ref: "x", repo: { full_name: "acme/web" } } })])) } });
	await finishedRun(crowded, { tipBefore: BASE });
	await crowded.run(T0 + 6 * DAY);
	crowded.facts.pr = merged();
	assert.equal((await crowded.run(T0 + 30 * DAY)).after, "unknown");
	assert.ok(crowded.asked.length <= OUTCOME_REQUESTS_MAX, `a timeline that names many asked ${crowded.asked.length}`);
	// Every first attempt fails on the network: the second asks again, on the same budget.
	const flaky = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: ["a"], checks: { [HEAD]: [["test", null]] } } });
	await finishedRun(flaky, { tipBefore: BASE });
	let failures = 0;
	for (let i = 0; i < 40 && flaky.store.due.size > 0; i += 1) {
		flaky.clock.at = Math.max(flaky.clock.at, Math.min(...flaky.store.due.values()));
		await flaky.follower.sweep();
		for (const one of flaky.queued.splice(0)) {
			const pr = flaky.facts.pr;
			const checks = flaky.facts.checks;
			flaky.facts.pr = one.step.startsWith("checks") ? pr : new Error("socket closed");
			flaky.facts.checks = { [HEAD]: new Error("socket closed") };
			await assert.rejects(flaky.follower.step(one, { last: false }));
			failures += 1;
			Object.assign(flaky.facts, { pr, checks });
			await flaky.follower.step(one, { last: true });
		}
	}
	assert.ok(failures >= 5);
	assert.ok(flaky.asked.length <= OUTCOME_REQUESTS_MAX, `asked ${flaky.asked.length}`);
	const spent = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: ["a"], checks: passing } });
	await finishedRun(spent, { tipBefore: BASE });
	await spent.store.update("run-1", (r) => ({ ...r, requests: OUTCOME_REQUESTS_MAX }));
	const before = spent.asked.length;
	const got = await spent.run(T0 + 14 * DAY);
	assert.equal(spent.asked.length, before);
	assert.deepEqual([got.delivery, got.checks.state, got.looks.every((l) => !l.read)], ["unknown", "unreadable", true]);
});

test("#1308 which runs are followed: every final end of a forge run whose container started, and no internal purpose", async () => {
	const facts = { tip: HEAD, pr: openPr(), files: [], checks: passing };
	for (const outcome of ["completed", "policy", "failed"]) assert.deepEqual(await finishedRun(outcomeWorld({ facts }), { record: { outcome, exitCode: null } }), { followed: true }, "the mark of its start is enough");
	const never = outcomeWorld({ facts });
	assert.deepEqual(await never.follower.afterRun({ job: never.job(), record: never.record({ exitCode: null }) }), { followed: false, why: "not-started" });
	assert.deepEqual(await never.follower.afterRun({ job: never.job(), record: never.record({ exitCode: 1 }) }), { followed: true }, "an exit code says a container ran");
	for (const over of [{ purpose: "merge-review" }, { purpose: "answer-draft" }, { purpose: "council" }, { kind: "gitlab" }, { kind: "local" }, { target: undefined }, { repo: "a b/c" }]) assert.equal(outcomeSubjectOf(outcomeWorld({ facts }).job(over)), null, JSON.stringify(over));
	const twice = outcomeWorld({ facts });
	await finishedRun(twice);
	assert.deepEqual(await twice.follower.afterRun({ job: twice.job(), record: twice.record() }), { followed: false, why: "kept" });
});

test("#1308 a retried attempt and a recovery keep the tip the first one started from", async () => {
	const world = outcomeWorld({ facts: { tip: BASE, pr: openPr(), files: [], checks: passing } });
	await world.follower.noteStart(world.job());
	world.facts.tip = HEAD;
	await world.follower.noteStart(world.job());
	await world.follower.noteStart(world.job({ recoveryOf: "run-1" }, "run-1.r1"));
	world.clock.at += 10 * MINUTE;
	await world.follower.afterRun({ job: world.job({ recoveryOf: "run-1" }, "run-1.r1"), record: world.record({ jobId: "run-1.r1" }) });
	const got = world.store.records.get("run-1.r1");
	assert.deepEqual([got.before, got.head], [BASE, HEAD]);
	assert.equal(world.asked.length, 2);
});

test("#1308 PI_OUTCOMES=0 marks nothing, keeps no record and queues no look; looks already asked for are still made", async () => {
	const off = outcomeWorld({ enabled: false, facts: { tip: HEAD, pr: openPr() } });
	assert.deepEqual(await finishedRun(off), { followed: false, why: "off" });
	await off.follower.sweep();
	assert.deepEqual([off.store.records.size, off.store.before.size, off.store.due.size, off.queued.length, off.asked.length], [0, 0, 0, 0, 0]);
	const on = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(on);
	const other = outcomeWorld({ enabled: false, store: on.store, facts: on.facts });
	other.clock.at = on.clock.at;
	assert.equal((await other.run(T0 + 12 * MINUTE)).pullRequest, 9);
});

test("#1308 a look past the record's own retention is never asked for, and a merge nobody will look at again is not `watching`", async () => {
	const world = outcomeWorld({ retentionDays: 3, facts: { tip: HEAD, pr: merged(), files: [], checks: passing, commits: [mergeCommit(1)] } });
	await finishedRun(world, { tipBefore: null });
	const got = await world.run(T0 + 30 * DAY);
	assert.deepEqual([got.looks.map((l) => l.step), got.after], [["look-0", "checks-0", "after-1d"], "unknown"]);
});

test("#1308 a second run on the same merge takes the first one's look after it, and asks the forge for nothing", async () => {
	const work = { aliasOf: async () => null, read: async () => ({ record: { runs: [{ id: "run-0" }, { id: "run-1" }], pr: null } }) };
	const world = outcomeWorld({ work, facts: { tip: HEAD, pr: merged(), files: [], checks: passing, commits: [mergeCommit(1)] } });
	await finishedRun(world, { tipBefore: null });
	await world.run(T0 + 60 * MINUTE);
	const one = world.store.records.get("run-1");
	world.store.records.set("run-0", { ...one, runId: "run-0", after: "watching", afterChecks: { state: "failed", passed: 0, failed: 1, pending: 0, at: "2026-12-02T10:00:00.000Z" }, looks: [{ step: "after-1d", at: "2026-12-02T10:00:00.000Z", read: true }] });
	const before = world.asked.length;
	const got = await world.run(T0 + 1.5 * DAY);
	assert.deepEqual([got.afterChecks.state, world.asked.length - before], ["failed", 0]);
});

test("#1308 a step nobody can take is dropped, and one of a later release waits", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr() } });
	const subject = outcomeSubjectOf(world.job());
	assert.equal(subjectOk(subject), true);
	for (const bad of [null, {}, { ...subject, from: { type: "issue", number: 0 } }, { ...subject, from: { type: "schedule", id: "../x" } }, { ...subject, repo: "x" }, { ...subject, runId: "a b" }]) assert.equal(subjectOk(bad), false, JSON.stringify(bad));
	assert.deepEqual(await world.follower.step({ step: "look-9", subject }), { why: "invalid" });
	assert.deepEqual(await world.follower.step({ step: "look-0", subject }), { why: "gone" });
	await world.store.addDue({ step: "look-9", subject }, T0);
	await world.store.addDue({ step: "look-0", subject: { ...subject, v: 2 } }, T0);
	await world.follower.sweep();
	assert.deepEqual([world.queued.length, world.store.due.size], [0, 1]);
});

test("#1308 a paused queue is given no look; the look is taken once it runs again", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(world);
	world.paused = true;
	world.clock.at += DAY;
	assert.equal(await world.follower.sweep(), 0);
	assert.deepEqual([world.queued.length, world.store.due.size], [0, 1]);
	world.paused = false;
	assert.equal(await world.follower.sweep(), 1);
	assert.deepEqual([world.queued.length, world.store.due.size], [1, 1]);
});

test("#1308 a look whose job was lost with its worker is asked for again an hour later, and a taken one is not", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(world);
	world.clock.at += 5 * MINUTE;
	await world.follower.sweep();
	const [lost] = world.queued.splice(0);
	world.clock.at += 59 * MINUTE;
	assert.equal(await world.follower.sweep(), 0, "it may still be in line");
	world.clock.at += MINUTE;
	await world.follower.sweep();
	assert.deepEqual(world.queued, [lost]);
	await world.follower.step(world.queued.splice(0)[0]);
	assert.deepEqual([...world.store.due.keys()].map((m) => JSON.parse(m).step), ["checks-0"], "and only its next look waits");
	await world.follower.sweep();
	world.store.records.clear();
	assert.deepEqual(await world.follower.step(world.queued.splice(0)[0]), { why: "gone" });
	assert.equal(world.store.due.size, 0, "nothing is asked for a record that is gone");
});

test("#1308 the follower reads only: every request it can make is a GET", async () => {
	for (const kind of ["github", "forgejo"]) {
		const { world } = await followedMerge(kind);
		assert.ok(world.asked.length > 0 && world.asked.every((r) => r.startsWith("GET ")));
	}
});

/** The item's work record as the shared look left it. */
const workOf = (pr, over = {}) => ({ aliasOf: async () => null, read: async () => ({ record: { lookedAt: T0 - DAY, unreadable: false, runs: [], checks: null, pr: { number: 4, state: "merged", ours: true, head: sha("d"), openedAt: T0 - 3 * DAY, closedAt: T0 - 2 * DAY, mergedAt: T0 - 2 * DAY, mergeCommit: sha("f"), changedFiles: 1, ...pr }, ...over } }) });

test("#1308 an older pull request the work record still names never hides the run's own", async () => {
	for (const [why, pr] of [["merged two days ago", {}], ["merged while the run worked", { closedAt: T0 + 5 * MINUTE, mergedAt: T0 + 5 * MINUTE }]]) {
		const world = outcomeWorld({ work: workOf(pr, { lookedAt: pr.mergedAt ? T0 + 6 * MINUTE : T0 - DAY }), facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
		await finishedRun(world, { tipBefore: null });
		const got = await world.run(T0 + 20 * MINUTE);
		assert.deepEqual([got.pullRequest, got.delivery], [9, "open"], why);
	}
	const gone = outcomeWorld({ work: workOf({ closedAt: T0 + 5 * MINUTE, mergedAt: T0 + 5 * MINUTE }, { lookedAt: T0 + 6 * MINUTE }), facts: { tip: null, pr: merged({ openedAt: T0 + 7 * MINUTE, mergedAt: T0 + 9 * MINUTE }), files: [], checks: passing } });
	await finishedRun(gone, { tipBefore: BASE });
	assert.equal((await gone.run(T0 + 20 * MINUTE)).pullRequest, 9, "and where the branch is gone, so the head it left is not known");
	// One it saw merge is copied however long ago it looked: that is final.
	const own = outcomeWorld({ work: workOf({ number: 9, head: HEAD, openedAt: T0 + 5 * MINUTE, closedAt: T0 + 9 * MINUTE, mergedAt: T0 + 9 * MINUTE, mergeCommit: MERGE }, { lookedAt: T0 + 9.5 * MINUTE }), facts: { tip: HEAD, pr: 500, files: [], checks: passing } });
	await finishedRun(own, { tipBefore: null });
	const got = await own.run(T0 + 60 * MINUTE);
	assert.deepEqual([got.pullRequest, got.delivery, got.firstPass], [9, "merged", true]);
});

test("#1308 a record that names its pull request takes nothing from a work record that has moved on to another", async () => {
	let shared = workOf({ number: 9, state: "open", head: HEAD, openedAt: T0 + 5 * MINUTE, closedAt: null, mergedAt: null, mergeCommit: null }, { lookedAt: T0 + 11 * MINUTE });
	const world = outcomeWorld({ work: { aliasOf: async () => null, read: async () => shared.read() }, facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
	await finishedRun(world, { tipBefore: null });
	assert.equal((await world.run(T0 + 30 * MINUTE)).pullRequest, 9);
	shared = workOf({ number: 14, state: "merged", head: sha("e"), openedAt: T0 + 60 * MINUTE, closedAt: T0 + 90 * MINUTE, mergedAt: T0 + 90 * MINUTE }, { lookedAt: T0 + DAY });
	const got = await world.run(T0 + 1.5 * DAY);
	assert.deepEqual([got.pullRequest, got.delivery, got.mergedAt], [9, "open", null]);
});

test("#1308 a pull request whose author the forge does not say is not known to be the run's, and not known to be nobody's", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr({ by: "ghost" }), files: [], checks: passing } });
	await finishedRun(world, { tipBefore: BASE });
	const got = await world.run(T0 + 11 * MINUTE);
	assert.deepEqual([got.delivery, got.pullRequest, got.looks.at(-1).read], ["unknown", null, false]);
});

test("#1308 a pull request opened after the run ended says nothing of what the run pushed", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: null, files: [], checks: passing } });
	await finishedRun(world, { tipBefore: 403 });
	await world.run(T0 + 60 * MINUTE);
	const later = { head: sha("e"), openedAt: T0 + 6 * 60 * MINUTE };
	world.facts.pr = openPr(later);
	await world.run(T0 + 1.5 * DAY);
	world.facts.pr = merged({ ...later, mergedAt: T0 + 3 * DAY });
	const got = await world.run(T0 + 8 * DAY);
	assert.deepEqual([got.change, got.firstPass], ["unknown", null]);
	const during = outcomeWorld({ facts: { tip: HEAD, pr: openPr({ openedAt: T0 + 10 * MINUTE }), files: [], checks: passing } });
	await finishedRun(during, { tipBefore: 403 });
	assert.equal((await during.run(T0 + 11 * MINUTE)).change, "pushed", "one opened by the moment it ended is its own");
	const gone = outcomeWorld({ facts: { tip: null, pr: null } });
	await finishedRun(gone, { tipBefore: 403 });
	assert.equal((await gone.run(T0 + 14 * DAY)).change, "unknown", "a branch nobody read at the start and gone at the end");
});

test("#1308 Forgejo: a run's pull request that is on no page read is not known, never none", async () => {
	const other = [{ number: 1, head: { ref: "other", sha: sha("e"), repo: { full_name: "acme/web" } } }];
	for (const [why, openPage] of [["more pages than are read", other], ["a page that is no list", { message: "busy" }]]) {
		const world = outcomeWorld({ kind: "forgejo", facts: { tip: HEAD, pr: openPr(), files: [], checks: passing, openPage } });
		await finishedRun(world, { tipBefore: BASE });
		const got = await world.run(T0 + 14 * DAY);
		assert.deepEqual([got.delivery, got.pullRequest, got.looks.some((l) => !l.step.startsWith("checks") && l.read)], ["unknown", null, false], why);
		assert.ok(world.asked.length <= OUTCOME_REQUESTS_MAX);
	}
});

test("#1308 whether the change touched CI is asked again while it is not known, and only of the run's own head", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: 403, checks: passing } });
	await finishedRun(world, { tipBefore: BASE });
	assert.deepEqual([(await world.run(T0 + 11 * MINUTE)).checksEditable, world.store.records.get("run-1").looks[0].read], [null, false]);
	world.facts.files = [".github/workflows/ci.yml"];
	assert.equal((await world.run(T0 + 1.5 * DAY)).checksEditable, true);
	const files = () => world.asked.filter((r) => r.endsWith("/files")).length;
	const asked = files();
	await world.run(T0 + 14 * DAY);
	assert.equal(files(), asked, "and never again once it is known");
	const moved = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: 403, checks: passing } });
	await finishedRun(moved, { tipBefore: BASE });
	await moved.run(T0 + 11 * MINUTE);
	Object.assign(moved.facts, { pr: openPr({ head: sha("e") }), files: [".github/workflows/ci.yml"] });
	assert.equal((await moved.run(T0 + 14 * DAY)).checksEditable, null, "a later push answers for somebody else's change");
});

test("#1308 checks the shared look saw settle at the same head are copied at that look's own slower pace", async () => {
	const pr = { number: 9, state: "open", head: HEAD, openedAt: T0 + 5 * MINUTE, closedAt: null, mergedAt: null, mergeCommit: null };
	const read = async (state) => {
		const world = outcomeWorld({ work: workOf(pr, { lookedAt: T0 + 13 * MINUTE, checks: { state, passed: 3, failed: 0, pending: state === "pending" ? 1 : 0 } }), facts: { tip: HEAD, pr: openPr(), files: [], checks: passing } });
		await finishedRun(world, { tipBefore: BASE });
		const got = await world.run(T0 + 26 * MINUTE);
		return [got.checks.passed, world.asked.some((r) => r.endsWith("/check-runs"))];
	};
	assert.deepEqual(await read("passed"), [3, false]);
	assert.deepEqual(await read("pending"), [2, true], "one still running is read again");
});

test("#1308 a merge another worker recorded while this look waited is never taken back", async () => {
	const world = outcomeWorld({ facts: { tip: HEAD, pr: openPr(), files: [], checks: { [HEAD]: [["test", null]] }, commits: [mergeCommit(1)] } });
	await finishedRun(world, { tipBefore: BASE });
	await world.run(T0 + 5 * 60 * MINUTE);
	let moved = null;
	world.facts.pr = () => {
		const now = world.store.records.get("run-1");
		moved = { ...now, delivery: "merged", mergedAt: "2026-12-02T10:00:00.000Z", mergeSeenAt: "2026-12-02T10:05:00.000Z", mergeCommit: MERGE, mergedBy: "other", firstPass: true, after: "watching", looks: [...now.looks, { step: "delivery-7d", at: "2026-12-02T10:05:00.000Z", read: true }] };
		world.store.records.set("run-1", moved);
		return openPr();
	};
	const [one] = [...world.store.due.keys()].map((m) => JSON.parse(m));
	assert.equal(one.step, "delivery-1d");
	world.clock.at = T0 + 1.5 * DAY;
	await world.follower.step(one, { last: true });
	const { looks, requests, ...rest } = world.store.records.get("run-1");
	const { looks: theirs, requests: _requests, ...kept } = moved;
	assert.deepEqual([rest, looks.length], [kept, theirs.length + 1]);
	assert.ok(requests > moved.requests);
});

test("#1327 the folders a change touched are kept beside its record, which names no path, and a store that fails keeps no look back", async () => {
	const facts = { tip: HEAD, pr: openPr(), files: ["db/migrations/7.sql", ".github/workflows/x.yml", "README.md"], checks: passing };
	const world = outcomeWorld({ facts });
	await finishedRun(world, { tipBefore: null });
	const got = await world.run(T0 + 30 * MINUTE);
	assert.deepEqual([...world.store.folders], [["run-1", ["db/migrations"]]]);
	assert.doesNotMatch(JSON.stringify(got), /migrations/);
	const broken = outcomeWorld({ facts });
	broken.store.keepFolders = async () => { throw new Error("down"); };
	await finishedRun(broken, { tipBefore: null });
	assert.deepEqual([(await broken.run(T0 + 30 * MINUTE)).pullRequest, got.pullRequest], [9, 9]);
});
