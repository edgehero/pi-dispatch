import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SAME_CHANGE_GIT_MIN, gitOlderThan, parseGitVersion } from "../src/git-version.mjs";
import { defaultHostGit } from "../src/host-clone.mjs";
import { makeMergeReview, reviewedBy } from "../src/merge-review.mjs";
import { REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, stageReviewKey } from "../src/review-stage.mjs";
import { makeReviewedBefore } from "../src/work-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1568 (REQ-TASK-ROUNDS): a round that only brought the default branch in needs no new review. With real git, since the
// whole claim is git's: the reviewed head and the new base, merged by git alone, are this head to the byte.

// Issue #1654: this host's own git has to be able to say it. One that cannot skips these by name, and never on GitHub.
const GIT = parseGitVersion(execFileSync("git", ["--version"], { encoding: "utf8" }));
const TOO_OLD = GIT !== null && gitOlderThan(GIT, SAME_CHANGE_GIT_MIN);
const needsGit = { skip: TOO_OLD && `needs git ${SAME_CHANGE_GIT_MIN.join(".")} or newer, this host has ${GIT.join(".")}` };
if (TOO_OLD && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`PI_DISPATCH_REQUIRE_WORKER_TESTS is set and git is too old: ${needsGit.skip}`);

const ITEM = "github:acme/web#12";
const IMAGE = ["mergeReview", REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY];
const keyOf = (head, identity = null) => stageReviewKey("github", "acme/web", head, identity);

/** A repository whose pull request was reviewed at `was`, and whose default branch moved on since. */
function repo() {
	const dir = tempDir("pi-same-change-git-");
	const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
	const write = (name, text) => { writeFileSync(join(dir, name), text); git("add", "-A"); };
	const lines = (n) => Array.from({ length: 40 }, (_, i) => `line ${i + 1}${i + 1 === n ? " changed" : ""}`).join("\n") + "\n";
	git("init", "-q", "-b", "main");
	write("a.txt", lines(0));
	git("commit", "-q", "-m", "base");
	const wasBase = git("rev-parse", "HEAD");
	git("checkout", "-q", "-b", "pi/issue-12");
	write("a.txt", lines(30));
	write("b.txt", "mine\n");
	git("commit", "-q", "-m", "work");
	const was = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	write("a.txt", `one more line\n${lines(0)}`);
	git("commit", "-q", "-m", "main moves");
	const base = git("rev-parse", "HEAD");
	git("checkout", "-q", "pi/issue-12");
	return { dir, git, write, wasBase, was, base };
}

function reviewOf({ dir, verdicts, kept = [], stored, settled = [], lines = [], git = defaultHostGit }) {
	const written = new Map(Object.entries(stored));
	const noted = [];
	const fetched = [];
	const logged = [];
	const judged = [];
	const store = { aliasOf: async () => null, read: async () => ({ record: { item: ITEM, verdicts } }), findingsOf: async () => ({ findings: { [ITEM]: kept } }) };
	const runtime = makeMergeReview({
		triggersPath: "/none", now: () => 7, enqueueStep: async () => {}, mint: async () => "tok", materialize: async () => ({ written: [] }),
		store: { reviewOf: async (key) => written.get(key) ?? null, setReview: async ({ runId, review }) => (written.has(runId) ? false : (written.set(runId, review), true)), markReviewMissed: async () => 0 },
		git: (cwd, args, opts) => { if (args.includes("fetch")) fetched.push(args.slice(-2)); return git(cwd, args.includes("fetch") ? ["-c", "protocol.file.allow=always", ...args] : args, opts); },
		remoteUrlFor: () => dir, settledOn: async () => settled, finishOn: async () => ({ lines, digest: lines.length > 0 ? "d".repeat(64) : null, found: [] }),
		reviewedBefore: makeReviewedBefore({ store }), onReview: (note) => void noted.push(note), onJudged: async (seen) => void judged.push(seen), log: (event, fields) => void logged.push([event, fields]),
	});
	const prepare = async (head, base, capabilities = IMAGE) => {
		const subject = { runId: "gh-2", repo: "acme/web", kind: "github", type: "label", target: { type: "issue", number: 12 }, stage: true, head, reviewKey: keyOf(head) };
		const jobDir = join(tempDir("pi-same-change-job-"), "job");
		mkdirSync(jobDir, { recursive: true });
		return runtime.prepare({ kind: "local", purpose: "merge-review", flow: "review", mergeReview: { subject, head, base, pullRequest: 40 } }, { jobDir, capabilities });
	};
	return { prepare, written, noted, fetched, logged, judged };
}

const by = (over = {}) => reviewedBy({ settled: [], lines: [], ...over });
const approved = (r, over = {}) => ({ [keyOf(r.was)]: { v: 1, head: r.was, verdict: "approve", reason: null, at: 1, base: r.wasBase, by: by(), ...over } });
const VERDICT = (r, over = {}) => ({ head: r.was, pr: 40, verdict: "approve", runId: "v1", count: 0, ...over });

test("a head that only brought the default branch in, merged or rebased, takes the verdict of the change it still is, and no container starts", needsGit, async () => {
	for (const how of ["merge", "rebase"]) {
		const r = repo();
		r.git(how, ...(how === "merge" ? ["-q", "--no-edit"] : ["-q"]), "main");
		const head = r.git("rev-parse", "HEAD");
		const h = reviewOf({ dir: r.dir, verdicts: [VERDICT(r)], stored: approved(r) });
		const got = await h.prepare(head, r.base);
		assert.deepEqual([got.outcome, got.reason, got.budgetReserved], ["policy", "merge-review-same-change", false], how);
		assert.deepEqual(h.written.get(keyOf(head)), { v: 1, head, verdict: "approve", reason: null, at: 7, base: r.base, by: by() }, "the head's own, so the next one is asked against it");
		assert.deepEqual(h.noted.map((n) => [n.head, n.verdict, n.findings]), [[head, "approve", []]]);
	}
});

test("a rejection stands for the same change with what it found, and says nothing new", needsGit, async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	const findings = [{ key: "cursor", line: "The cursor is lost." }];
	const lines = ["The cursor stays"];
	const stored = approved(r, { verdict: "reject", by: by({ lines }) });
	const verdicts = [VERDICT(r, { verdict: "reject", count: 1 })];
	const h = reviewOf({ dir: r.dir, verdicts, kept: [{ runId: "v1", head: r.was, findings, holds: { cursor: "1" } }], stored, lines });
	assert.equal((await h.prepare(head, r.base)).reason, "merge-review-same-change");
	assert.deepEqual(h.noted.map((n) => [n.verdict, n.findings, n.judged.holds]), [["reject", findings, { cursor: "1" }]], "the same keys, which a follow-up is never sent for twice");
	assert.deepEqual(h.judged.map((j) => [j.head, j.judged.same]), [[head, r.was]], "issue #1699: and what proved the other lines was read there");
	// The lines it had no room to name are not true here either, and the next one is told the same.
	const long = reviewOf({ dir: r.dir, verdicts, kept: [{ runId: "v1", head: r.was, findings, holds: { cursor: "1" }, bare: [2, 3] }], stored, lines });
	await long.prepare(head, r.base);
	assert.deepEqual([long.noted[0].judged.bare, long.judged[0].judged.bare, "bare" in h.judged[0].judged], [[2, 3], [2, 3], false]);
	const lost = reviewOf({ dir: r.dir, verdicts, stored, lines });
	assert.equal((await lost.prepare(head, r.base)).outcome, undefined, "its findings are gone, so it is asked again");
});

test("issue #1315: so does one that wanted a person to see it, with why", needsGit, async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	const verdicts = [VERDICT(r, { verdict: "reject" })];
	const h = reviewOf({ dir: r.dir, verdicts, stored: approved(r, { verdict: "reject", person: true, note: "It changes what a customer pays." }) });
	assert.equal((await h.prepare(head, r.base)).reason, "merge-review-same-change");
	const kept = h.written.get(keyOf(head));
	assert.deepEqual([kept.verdict, kept.person, kept.note], ["reject", true, "It changes what a customer pays."]);
	assert.equal((await reviewOf({ dir: r.dir, verdicts, stored: approved(r, { verdict: "reject" }) }).prepare(head, r.base)).outcome, undefined, "a rejection with neither is asked again");
});

test("issue #1573: so does one that only a person's test holds back, which is still theirs", needsGit, async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	const yours = [{ key: "button", line: "Press the button." }];
	const verdicts = [VERDICT(r, { verdict: "reject", yours: 1, asked: true })];
	const stored = approved(r, { verdict: "reject" });
	const h = reviewOf({ dir: r.dir, verdicts, kept: [{ runId: "v1", head: r.was, findings: [], yours }], stored });
	assert.equal((await h.prepare(head, r.base)).reason, "merge-review-same-change");
	assert.deepEqual(h.noted.map((n) => [n.verdict, n.findings, n.tests]), [["reject", [], { missing: [], yours, asked: false }]]);
	assert.equal((await reviewOf({ dir: r.dir, verdicts, stored }).prepare(head, r.base)).outcome, undefined, "the words of the test are gone, so it is asked again");
});

test("anything else is reviewed: a hand on the merge, one file more, another list, another review, a verdict from before, a head that is gone, an old git", async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	r.write("c.txt", "one file more\n");
	r.git("commit", "-q", "--amend", "--no-edit");
	const more = r.git("rev-parse", "HEAD");
	const verdicts = [VERDICT(r)];
	const stored = approved(r);
	const cases = {
		"one file more": [more, { verdicts, stored }],
		"another finish line": [head, { verdicts, stored, lines: ["Another line"] }],
		"a question settled since": [head, { verdicts, stored, settled: [{ id: "a", question: "Which?", answer: "This", at: 1, flow: "review" }] }],
		"another review's verdict": [head, { verdicts, stored: { [keyOf(r.was, { flow: "other" })]: stored[keyOf(r.was)] } }],
		"a verdict from before this release": [head, { verdicts, stored: approved(r, { base: undefined, by: undefined }) }],
		"no verdict": [head, { verdicts: [VERDICT(r, { verdict: null })], stored: approved(r, { verdict: null }) }],
		"a head the forge no longer has": [head, { verdicts: [VERDICT(r, { head: "9".repeat(40) })], stored: { [keyOf("9".repeat(40))]: { ...stored[keyOf(r.was)], head: "9".repeat(40) } } }],
		"a git that cannot say": [head, { verdicts, stored, git: (cwd, args, opts) => (args.includes("merge-tree") ? Promise.reject(new Error("unknown option")) : defaultHostGit(cwd, args, opts)) }],
	};
	for (const [what, [at, options]] of Object.entries(cases)) {
		const h = reviewOf({ dir: r.dir, ...options });
		const got = await h.prepare(at, r.base);
		assert.deepEqual([got.outcome, got.sha, h.noted.length], [undefined, at, 0], what);
	}
});

test("a conflict is not git's to resolve, so what someone made of it is read", needsGit, async () => {
	const c = repo();
	c.git("checkout", "-q", "main");
	c.write("b.txt", "theirs\n");
	c.git("commit", "-q", "-m", "theirs");
	const base = c.git("rev-parse", "HEAD");
	c.git("checkout", "-q", "pi/issue-12");
	try { c.git("merge", "-q", "--no-edit", "main"); } catch {}
	c.write("b.txt", "mine\n");
	c.git("commit", "-q", "-m", "resolved");
	const h = reviewOf({ dir: c.dir, verdicts: [VERDICT(c)], stored: approved(c) });
	assert.equal((await h.prepare(c.git("rev-parse", "HEAD"), base)).outcome, undefined);
	assert.equal(h.fetched.length, 2, "one fetch more, and no other");
	assert.deepEqual(h.logged, [], "and a conflict is no fault of git's");
});

/** The host's git, answering `git --version` with `said` and, under 2.38, refusing what such a git does not know. */
const gitSaying = (said, asked = []) => (cwd, args, opts) => {
	asked.push(args.find((a) => ["--version", "fetch", "commit-tree", "merge-tree"].includes(a)) ?? null);
	if (args.includes("--version")) return Promise.resolve(said);
	return args.includes("merge-tree") ? Promise.reject(Object.assign(new Error("usage: git merge-tree"), { code: 129 })) : defaultHostGit(cwd, args, opts);
};

test("issue #1654: a git older than 2.38 is said once, with its version, and every head is reviewed with no fetch for it", async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	const asked = [];
	const h = reviewOf({ dir: r.dir, verdicts: [VERDICT(r)], stored: approved(r), git: gitSaying("git version 2.34.1\n", asked) });
	for (let i = 0; i < 2; i += 1) assert.equal((await h.prepare(head, r.base)).outcome, undefined, "reviewed, as ever");
	assert.deepEqual(h.logged, [["merge_review_git_old", { git: "2.34", needs: "2.38" }]]);
	assert.deepEqual([h.fetched.length, asked.includes("commit-tree")], [2, false], "the change's own fetch each time, and none for a comparison that cannot be made");
	// And nothing is asked of git where no earlier review could stand.
	const none = [];
	assert.equal((await reviewOf({ dir: r.dir, verdicts: [], stored: {}, git: gitSaying("git version 2.34.1\n", none) }).prepare(head, r.base)).outcome, undefined);
	assert.equal(none.includes("--version"), false);
});

test("issue #1654: a git that fails, or does not tell its version, is said without its words, and a conflict is no fault", async () => {
	const r = repo();
	r.git("merge", "-q", "--no-edit", "main");
	const head = r.git("rev-parse", "HEAD");
	for (const said of ["git version 2.39.5 (Apple Git-154)\n", "nothing it knows\n"]) {
		const h = reviewOf({ dir: r.dir, verdicts: [VERDICT(r)], stored: approved(r), git: gitSaying(said) });
		assert.equal((await h.prepare(head, r.base)).outcome, undefined);
		assert.deepEqual(h.logged, [["merge_review_same_change_unread", { runId: "gh-2", step: "merge" }]], said);
	}
	const gone = reviewOf({ dir: r.dir, verdicts: [VERDICT(r, { head: "9".repeat(40) })], stored: { [keyOf("9".repeat(40))]: { ...approved(r)[keyOf(r.was)], head: "9".repeat(40) } }, git: (cwd, args, opts) => (args.includes("--version") ? Promise.resolve("git version 2.47.1") : defaultHostGit(cwd, args, opts)) });
	assert.equal((await gone.prepare(head, r.base)).outcome, undefined);
	assert.deepEqual(gone.logged, [["merge_review_same_change_unread", { runId: "gh-2", step: "fetch" }]]);
	const conflict = reviewOf({ dir: r.dir, verdicts: [VERDICT(r)], stored: approved(r), git: (cwd, args, opts) => (args.includes("--version") ? Promise.resolve("git version 2.47.1") : args.includes("merge-tree") ? Promise.reject(Object.assign(new Error("conflict"), { code: 1 })) : defaultHostGit(cwd, args, opts)) });
	assert.equal((await conflict.prepare(head, r.base)).outcome, undefined);
	assert.deepEqual(conflict.logged, []);
});
