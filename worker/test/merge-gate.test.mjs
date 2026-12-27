import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { changeFloor, floorWord, globProblem, grantRecordDigest, mergeGrantDigest, pathAllowed, validateMergeGrant } from "../src/merge-grant.mjs";
import { branchWord, cleanRun, gateSubjectOf, grantEntryOf, judgeFiles, makeMergeGate, MERGE_GATE_AGREEMENT_DELAYS_MS, MERGE_GATE_REASONS, MERGE_GATE_RECHECK_MS, MERGE_MAIN_LOOK_MS, MERGE_MAIN_WAIT_MS, MERGE_REVIEW_DEADLINE_MS, MERGE_SET_LOOK_MS, mergeGateJobId, reviewStepOf } from "../src/merge-gate.mjs";
import { branchRequirementsOf, branchTipOf, checksStateOf, findJobPullRequest, parseNumstat, parseRawDiff, readChangeSet } from "../src/merge-gate-reads.mjs";
import { agreementWord, countsOf, makeMergeGateStore, readMergeGateDecision, readMergeGateJournal } from "../src/merge-gate-store.mjs";
import { mergeGateSwitch } from "../src/config.mjs";
import { jobDataVersionFor } from "../src/job-data-version.mjs";
import { parseTriggers, parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { defaultHostGit } from "../src/host-clone.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #834: the merge grant (run.mergeGrant) and the gate that records, in shadow mode, whether it would merge the pull
// request a granted run opened, or why it leaves it for a person. Nothing here merges or writes to a forge.

const GRANT = { paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links in docs/.", mergeGrant: GRANT } };
const LABEL = { on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "tidy-docs", mergeGrant: { ...GRANT, from: ["label"] } } };
const fileOf = (entries) => JSON.stringify({ version: 25, triggers: entries });
const isConfigError = (e) => e?.piDispatchConfig === true;

// -- the grant ---------------------------------------------------------------------------------------------------------

test("a grant loads on a cron run on a repository with shadow and cron as its defaults", () => {
	const [t] = parseTriggers(fileOf([CRON]), "t");
	assert.deepEqual(t.run.mergeGrant, { mode: "shadow", from: ["cron"], paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: false, checksWaitMinutes: 120 });
	const [l] = parseTriggers(fileOf([LABEL]), "t");
	assert.deepEqual(l.run.mergeGrant.from, ["label"]);
	const issue = { on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "fix", mergeGrant: { ...GRANT, from: ["issue"], method: "squash", allowManifests: true, checksWaitMinutes: 30 } } };
	assert.deepEqual(parseTriggers(fileOf([issue]), "t")[0].run.mergeGrant, { mode: "shadow", from: ["issue"], paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: true, method: "squash", checksWaitMinutes: 30 });
});

test("a grant is refused where no person chose its run type, beside mayMerge, and in a mode it does not know", () => {
	const refuse = (entry, words) => assert.throws(() => parseTriggers(fileOf([entry]), "t"), (e) => isConfigError(e) && e.message.includes(words), words);
	refuse({ ...LABEL, run: { ...LABEL.run, mergeGrant: GRANT } }, "must name this trigger's type, label");
	refuse({ ...LABEL, run: { ...LABEL.run, mergeGrant: { ...GRANT, from: ["label", "cron"] } } }, "names cron, which this label trigger never runs");
	refuse({ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix", mergeGrant: { ...GRANT, from: ["label"] } } }, "comment and pull_request runs never qualify");
	refuse({ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review", mergeGrant: GRANT } }, "comment and pull_request runs never qualify");
	// A cron run on another forge's repository loads (issue #834, every forge), and a grant on it is refused.
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind: "gitlab", repository: "acme/web", mergeGrant: undefined } }]), "t")[0].run.kind, "gitlab");
	// Issue #1231: a grant on a Forgejo repository loads, in either mode.
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind: "forgejo", repository: "acme/web", mergeGrant: { ...GRANT, mode: "merge" } } }]), "t")[0].run.mergeGrant.mode, "merge");
	assert.deepEqual(parseTriggers(fileOf([{ ...LABEL, run: { ...LABEL.run, kind: "forgejo" } }]), "t")[0].run.mergeGrant.from, ["label"]);
	// GitLab loads in either mode since its lab (#1250), and never with a rebase, which its merging file does not make.
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind: "gitlab", repository: "acme/web" } }]), "t")[0].run.mergeGrant.mode, "shadow");
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind: "gitlab", repository: "acme/web", mergeGrant: { ...GRANT, mode: "merge", method: "squash" } } }]), "t")[0].run.mergeGrant.mode, "merge");
	const rebased = (mode) => ({ ...CRON, run: { ...CRON.run, kind: "gitlab", repository: "acme/web", mergeGrant: { ...GRANT, ...mode, method: "rebase" } } });
	for (const mode of ["merge", { normal: "merge" }]) refuse(rebased({ mode }), "method rebase is not offered on gitlab in mode merge");
	for (const mode of [{}, { mode: "shadow" }, { mode: { normal: "shadow" } }]) assert.equal(parseTriggers(fileOf([rebased(mode)]), "t")[0].run.mergeGrant.method, "rebase", "a file that loaded in shadow before still loads");
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, method: "rebase" } } }]), "t")[0].run.mergeGrant.method, "rebase", "GitHub's own");
	// Azure DevOps: shadow mode on cron runs loads; merge mode, and label or issue runs, are refused until its lab (#1253).
	assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind: "azure", repository: "Acme/web" } }]), "t")[0].run.mergeGrant.mode, "shadow");
	refuse({ ...CRON, run: { ...CRON.run, kind: "azure", repository: "Acme/web", mergeGrant: { ...GRANT, mode: "merge" } } }, "not offered on azure yet");
	refuse({ ...LABEL, run: { ...LABEL.run, mayMerge: true } }, "never on one trigger");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "land" } } }, "mode must be shadow or merge");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, review: { flow: "Bad Flow" } } } }, "review.flow must name a skill");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, review: { flow: "review", model: "x" } } } }, "review.model is not a field");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, review: { flow: "review", maxCostUsd: "0" } } } }, "review.maxCostUsd must be");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, review: "review" } } }, "review must be an object");
	refuse({ ...CRON, run: { ...CRON.run, maxCostUsd: "0.20", mergeGrant: { ...GRANT, review: { flow: "review", maxCostUsd: "0.30" } } } }, "review.maxCostUsd must be at most run.maxCostUsd");
	refuse({ on: CRON.on, run: { kind: "local", folder: "/p", flow: "f", task: "t", mergeGrant: GRANT } }, "GitHub, Forgejo, GitLab and Azure DevOps only");
	refuse({ on: { type: "label", any: ["x"] }, run: { kind: "azure", flow: "f", mergeGrant: { ...GRANT, from: ["label"] } } }, "covers cron runs only on azure");
	refuse({ ...LABEL, run: { ...LABEL.run, command: "x", flow: undefined } }, "run.command");
	refuse({ ...LABEL, run: { ...LABEL.run, replicas: 2 } }, "run.replicas");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, extra: 1 } } }, "run.mergeGrant.extra is not a field");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, maxFiles: 0 } } }, "maxFiles");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, maxLines: 5001 } } }, "maxLines");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, paths: [] } } }, "1 to 32");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, checksWaitMinutes: 4 } } }, "checksWaitMinutes");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, method: "fast-forward" } } }, "method");
	refuse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, allowManifests: "yes" } } }, "allowManifests");
});

test("grant paths: relative globs, no dot segment, ** alone in its segment", () => {
	for (const glob of ["/docs/**", "../x", "docs/../x", "docs/./x", "docs/", "a**/b", "docs\\x", "", "x".repeat(201), "a\nb"]) assert.notEqual(globProblem(glob), null, JSON.stringify(glob));
	for (const glob of ["docs/**", "**", "*.md", "docs/*.md", "site/**/index.html", "README.md", "a?c"]) assert.equal(globProblem(glob), null, glob);
	assert.equal(pathAllowed("docs/a/b.md", ["docs/**"]), true);
	assert.equal(pathAllowed("docs", ["docs/**"]), false, "the directory itself is not a file under it");
	assert.equal(pathAllowed("docsx/a.md", ["docs/**"]), false);
	assert.equal(pathAllowed("a/b.md", ["*.md"]), false, "* stays inside its segment");
	assert.equal(pathAllowed("b.md", ["*.md"]), true);
	assert.equal(pathAllowed("site/x/y/index.html", ["site/**/index.html"]), true);
	assert.equal(pathAllowed("site/index.html", ["site/**/index.html"]), true, "** matches no directory too");
	assert.equal(pathAllowed("Docs/a.md", ["docs/**"]), false, "case-sensitive, as git is");
});

test("the floor: trust roots, CI and review rules, manifests unless lifted; never lifted for trust roots or CI", () => {
	for (const p of [".pi/skills/x/SKILL.md", ".agents/skills/x.md", "AGENTS.md", "agents.md", "CLAUDE.md", "AGENTS.override.md", "src/.pi/settings.json", "deep/.agents/a"]) assert.equal(floorWord(p), "trust-root", p);
	assert.equal(floorWord("docs/AGENTS.md"), null, "a nested context file is ordinary work, as the trust reset holds");
	for (const p of [".github/workflows/ci.yml", ".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", ".gitlab-ci.yml", ".forgejo/workflows/x.yml", "azure-pipelines.yml", ".gitmodules", ".gitattributes", "docs/.gitattributes", ".husky/pre-commit"]) {
		assert.equal(floorWord(p), "ci", p);
		assert.equal(floorWord(p, { allowManifests: true }), "ci", `${p} with allowManifests`);
	}
	for (const p of ["package.json", "web/package-lock.json", "requirements-dev.txt", "x.gemspec", "go.sum", "Cargo.lock", "app/app.csproj"]) {
		assert.equal(floorWord(p), "manifest", p);
		assert.equal(floorWord(p, { allowManifests: true }), null, `${p} lifted`);
	}
	assert.equal(floorWord(".pi/x", { allowManifests: true }), "trust-root");
	assert.equal(floorWord("docs/index.md"), null);
	assert.equal(changeFloor({ status: "R", path: "docs/b.md", from: "docs/a.md", srcMode: "100644", dstMode: "100644" }), "rename");
	assert.equal(changeFloor({ status: "C", path: "docs/b.md", from: "docs/a.md", srcMode: "100644", dstMode: "100644" }), "copy");
	assert.equal(changeFloor({ status: "A", path: "docs/l", srcMode: "000000", dstMode: "120000" }), "symlink");
	assert.equal(changeFloor({ status: "M", path: "docs/l", srcMode: "120000", dstMode: "100644" }), "symlink", "a link turned into a file");
	assert.equal(changeFloor({ status: "A", path: "vendor/x", srcMode: "000000", dstMode: "160000" }), "submodule");
	assert.equal(changeFloor({ status: "M", path: "docs/a.md", srcMode: "100644", dstMode: "100755" }), null);
	assert.equal(changeFloor({ status: "D", path: "package.json", srcMode: "100644", dstMode: "000000" }), "manifest", "deleting a manifest is still on the floor");
});

// -- the reads ---------------------------------------------------------------------------------------------------------

test("the diff parsers read git's -z streams: renames with both paths, binary lines as none", () => {
	const raw = ":100644 100644 aaaa bbbb M\0docs/a.md\0:100644 100644 cccc dddd R087\0docs/old.md\0docs/new.md\0:000000 120000 0000 eeee A\0docs/link\0";
	assert.deepEqual(parseRawDiff(raw), [
		{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" },
		{ status: "R", srcMode: "100644", dstMode: "100644", from: "docs/old.md", path: "docs/new.md" },
		{ status: "A", srcMode: "000000", dstMode: "120000", path: "docs/link" },
	]);
	assert.deepEqual(parseNumstat("3\t1\tdocs/a.md\0" + "2\t2\t\0docs/old.md\0docs/new.md\0" + "-\t-\tdocs/logo.png\0"), { lines: 8, binary: 1 });
	assert.throws(() => parseRawDiff("garbage\0"), (e) => e.code === "DIFF_PARSE");
});

function gitRepo() {
	const dir = tempDir("pi-merge-gate-git-");
	const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
	git("init", "-q", "-b", "main");
	mkdirSync(join(dir, "docs"));
	writeFileSync(join(dir, "docs/a.md"), "one\ntwo\n");
	writeFileSync(join(dir, "docs/old.md"), "x\n".repeat(20));
	git("add", "-A"); git("commit", "-q", "-m", "base");
	const base = git("rev-parse", "HEAD");
	writeFileSync(join(dir, "docs/a.md"), "one\ntwo\nthree\n");
	git("mv", "docs/old.md", "docs/new.md");
	symlinkSync("a.md", join(dir, "docs/link"));
	git("add", "-A"); git("commit", "-q", "-m", "head");
	return { dir, base, head: git("rev-parse", "HEAD") };
}

test("readChangeSet fetches the two commits into a scratch repository and reads modes, renames and lines", async () => {
	const { dir, base, head } = gitRepo();
	const tmp = tempDir("pi-merge-gate-tmp-");
	// The real remote is https; a local one needs the file transport, which the host clone's env turns off, so this one
	// fetch re-enables it at its call site, as the checkpoint store's fetch does.
	const git = (cwd, args, opts) => defaultHostGit(cwd, args.includes("fetch") ? ["-c", "protocol.file.allow=always", ...args] : args, opts);
	const set = await readChangeSet({ repo: "acme/web", base, head, token: "t", remoteUrl: dir, tmp, git, env: { PATH: process.env.PATH } });
	const byPath = Object.fromEntries(set.changes.map((c) => [c.path, c]));
	assert.equal(byPath["docs/a.md"].status, "M");
	assert.equal(byPath["docs/new.md"].status, "R");
	assert.equal(byPath["docs/new.md"].from, "docs/old.md");
	assert.equal(byPath["docs/link"].dstMode, "120000");
	assert.equal(set.lines, 2, "one line added to a.md, and the link's one line; the rename moved none");
	const judged = judgeFiles(set, { paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: false });
	assert.ok(["rename", "symlink"].includes(judged.reason), judged.reason);
	await assert.rejects(readChangeSet({ repo: "acme/web", base: "main", head, token: "t", remoteUrl: dir, tmp }), /two full commit ids/);
});

test("findJobPullRequest takes the one open pull request of the run's own repository, never a fork's", async () => {
	const sha = "a".repeat(40);
	const pr = (over) => ({ number: 5, head: { ref: "pi/cron-docs", sha, repo: { full_name: "acme/web" } }, base: { ref: "main" }, user: { id: 42 }, ...over });
	const answer = (data) => ({ request: async () => ({ data }) });
	assert.deepEqual(await findJobPullRequest({ ...answer([pr()]), repo: "acme/web", branch: "pi/cron-docs" }), { number: 5, head: sha, base: "main", authorId: 42, draft: false });
	assert.equal(await findJobPullRequest({ ...answer([pr({ head: { ref: "pi/cron-docs", sha, repo: { full_name: "fork/web" } } })]), repo: "acme/web", branch: "pi/cron-docs" }), null);
	assert.deepEqual(await findJobPullRequest({ ...answer([pr(), pr({ number: 6 })]), repo: "acme/web", branch: "pi/cron-docs" }), { ambiguous: true });
	assert.equal(await findJobPullRequest({ request: async () => { throw Object.assign(new Error("no"), { status: 404 }); }, repo: "acme/web", branch: "b" }), null);
	await assert.rejects(findJobPullRequest({ request: async () => { throw Object.assign(new Error("boom"), { status: 502 }); }, repo: "acme/web", branch: "b" }), /boom/);
});

test("checks: required contexts only when a ruleset names them, one not reported is pending, a 403 is unreadable", async () => {
	const answer = (runs, statuses) => ({ request: async (route) => ({ data: route.includes("check-runs") ? { check_runs: runs } : { statuses } }) });
	const sha = "b".repeat(40);
	const ok = { name: "test", status: "completed", conclusion: "success" };
	const state = async (args) => (await checksStateOf(args)).state;
	assert.deepEqual(await checksStateOf({ ...answer([ok], []), repo: "a/b", sha }), { state: "passed", names: ["test"] });
	assert.equal(await state({ ...answer([ok, { name: "lint", status: "in_progress" }], []), repo: "a/b", sha }), "pending");
	assert.equal(await state({ ...answer([ok, { name: "lint", status: "completed", conclusion: "failure" }], []), repo: "a/b", sha }), "failed");
	assert.equal(await state({ ...answer([], []), repo: "a/b", sha }), "none");
	assert.equal(await state({ ...answer([ok], []), repo: "a/b", sha, required: ["test", "build"] }), "pending", "build was never reported");
	assert.equal(await state({ ...answer([ok, { name: "lint", status: "completed", conclusion: "failure" }], []), repo: "a/b", sha, required: ["test"] }), "passed", "a check the ruleset does not require does not count");
	assert.equal(await state({ ...answer([], [{ context: "ci/legacy", state: "pending" }]), repo: "a/b", sha }), "pending");
	assert.equal(await state({ request: async () => { throw Object.assign(new Error("no"), { status: 403 }); }, repo: "a/b", sha }), "unreadable");
	// Two runs of one name: the worst of them, whichever came last.
	assert.equal(await state({ ...answer([{ name: "test", status: "completed", conclusion: "failure" }, ok], []), repo: "a/b", sha }), "failed");
	assert.equal(await state({ ...answer([ok, { name: "test", status: "queued" }], []), repo: "a/b", sha }), "pending");
	// A page short of every check run is unreadable, never passed.
	assert.equal(await state({ request: async (route) => ({ data: route.includes("check-runs") ? { total_count: 101, check_runs: [ok] } : { statuses: [] } }), repo: "a/b", sha }), "unreadable");
	// Nor is a page short of every commit status (issue #1431): the failed one on the second page read as passed, which a grant in merge mode merges.
	const statuses = (total, failedAt) => async (route, params) => ({ data: route.includes("check-runs") ? { total_count: 1, check_runs: [ok] } : { total_count: total, statuses: Array.from({ length: total }, (_, i) => ({ context: `c${i + 1}`, state: i + 1 === failedAt ? "failure" : "success" })).slice(0, params.per_page) } });
	assert.equal(await state({ request: statuses(130, 121), repo: "a/b", sha }), "unreadable");
	assert.equal(await state({ request: statuses(130, 121), repo: "a/b", sha, required: ["c1"] }), "unreadable", "with the branch's required checks too, as for check runs");
	assert.equal(await state({ request: statuses(100, null), repo: "a/b", sha }), "passed", "100 are every one of them");
	assert.equal(await state({ request: statuses(100, 100), repo: "a/b", sha }), "failed");
});

test("branch requirements come from active rulesets; a classic rule reads as unknown", async () => {
	const answer = (data) => ({ request: async () => ({ data }) });
	const got = await branchRequirementsOf({ ...answer([{ type: "pull_request", parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true } }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }]), repo: "a/b", branch: "main" });
	assert.deepEqual(got, { approvals: 1, dismissStale: true, lastPush: false, codeOwners: false, checks: ["test"] });
	assert.equal(branchWord(got), "ready");
	assert.equal(branchWord(await branchRequirementsOf({ ...answer([]), repo: "a/b", branch: "main" })), "unknown");
	assert.equal(branchWord({ approvals: 0, dismissStale: true, checks: ["t"] }), "no-review");
	assert.equal(branchWord({ approvals: 1, dismissStale: false, checks: ["t"] }), "stale-kept");
	assert.equal(branchWord({ approvals: 1, dismissStale: true, checks: null }), "no-checks");
	// Issue #834, merging for real: a ruleset requiring a code owner's review is one the merge identity cannot satisfy.
	const owners = await branchRequirementsOf({ ...answer([{ type: "pull_request", parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true, require_code_owner_review: true } }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }]), repo: "a/b", branch: "main" });
	assert.equal(owners.codeOwners, true);
	assert.equal(branchWord(owners), "code-owners");
});

// -- the gate ----------------------------------------------------------------------------------------------------------

const SHA = "c".repeat(40);
const BASE = "d".repeat(40);
const LOADED = Object.freeze({ runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } });
const record = (over = {}) => ({ jobId: "repeat:docs:1764900000000", outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: LOADED, ...over });
const cronJob = { id: "repeat:docs:1764900000000", data: { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" } } };

function harness({ entries = [CRON], reads = {}, heldUntil = undefined, stopped = false, now = Date.parse("2026-12-05T03:12:00Z"), review = null, decision = null, access = null, merged = { merged: true, mergeCommit: "c".repeat(40) }, keepsMerged = false, onDecision = undefined, mainCheck = undefined, workSets = undefined, seenChanges = undefined, ownCommit = undefined } = {}) {
	const dir = tempDir("pi-merge-gate-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileOf(entries));
	const recorded = [];
	const queued = [];
	const agreements = [];
	const reviews = [];
	const stored = { review };
	const read = {
		issueAuthorCanWrite: async () => true,
		defaultBranchOf: async () => "main",
		findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: false }),
		branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }),
		mergeBaseOf: async () => BASE,
		readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }),
		checksStateOf: async () => ({ state: "passed", names: ["test"] }),
		pullRequestStateOf: async () => ({ merged: true, closed: true }),
		classicProtectionOf: async () => ({ approvals: 0, dismissStale: false, lastPush: false, checks: null }),
		branchTipOf: async () => SHA,
		...reads,
	};
	const merges = [];
	const accessed = [];
	const gate = makeMergeGate({
		triggersPath, read, now: () => now, selfId: () => 42, stopped: typeof stopped === "function" ? stopped : () => stopped,
		reads: async () => ({ request: async () => { throw new Error("the reads are faked"); }, token: "t" }),
		store: {
			...barStandIn(),
			// `keepsMerged`: the store holds a merged decision already and refuses the write, as its script does.
			record: async (r) => (recorded.push(r), keepsMerged ? false : true), agreement: async (a) => agreements.push(a), reviewOf: async () => stored.review,
			// The first write wins, as the store's SET NX does.
			setReview: async ({ review: r }) => stored.review === null ? ((stored.review = r), true) : false,
			decisionOf: async () => decision,
		},
		enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
		enqueueReview: async (reference) => reviews.push(reference),
		...(onDecision !== undefined && { onDecision }),
		...(seenChanges !== undefined && { seenChanges }),
		...(ownCommit !== undefined && { ownCommit }),
		...(mainCheck !== undefined && { mainCheck }),
		...(workSets !== undefined && { workSets }),
		...(heldUntil !== undefined && { reviewHeldUntil: heldUntil }),
		mergeAccess: async (repo) => (accessed.push(repo), access),
		merge: async (args) => (merges.push({ ...args, stoppedNow: await args.stopped() }), merged),
	});
	return { gate, recorded, queued, agreements, reviews, stored, merges, accessed, triggersPath };
}

test("an author or a jobs' identity that could not be read is never the run's own: null equal to null is unknown (#1231)", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), pin: "push", head: SHA };
	const h = harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: null, draft: false }) } });
	assert.deepEqual(await h.gate.check(subject), { outcome: "left", reason: "unknown" });
	assert.equal(h.recorded.at(-1).decision.facts.pullRequest, "unknown");
});

test("every decision the gate records is handed on after its own store has it, and a handler that throws or rejects changes nothing (issue #1309)", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), pin: "push", head: SHA };
	const handed = [];
	const h = harness({ onDecision: (d) => { handed.push(d); throw new Error("a work record that cannot be written"); } });
	const outcome = await h.gate.check(subject);
	assert.equal(handed.length, h.recorded.length);
	assert.ok(handed.length >= 1);
	assert.deepEqual(handed.map((d) => d.decision), h.recorded.map((r) => r.decision));
	assert.equal(handed[0].subject.runId, subject.runId);
	assert.equal(handed[0].kept, true);
	const rejecting = harness({ onDecision: async () => { throw new Error("rejected"); } });
	assert.deepEqual(await rejecting.gate.check(subject), outcome, "the step's outcome is the gate's alone");
	const kept = harness({ keepsMerged: true, onDecision: (d) => handed.push(d) });
	await kept.gate.check(subject);
	assert.equal(handed.at(-1).kept, false, "a merged decision the store kept is said so");
});

test("a granted cron run is queued for its gate; an ungranted, local or failed run is not", async () => {
	const h = harness();
	assert.deepEqual(await h.gate.afterRun({ job: cronJob, record: record() }), { queued: true, pin: "push", head: "c".repeat(40) });
	// Issue #1359: a run that ends after its automation was switched off is judged under its grant all the same.
	assert.deepEqual(await harness({ entries: [{ ...CRON, off: true }] }).gate.afterRun({ job: cronJob, record: record() }), { queued: true, pin: "push", head: "c".repeat(40) });
	assert.equal(h.queued[0].step, "check-0");
	assert.deepEqual([h.queued[0].subject.head, h.queued[0].subject.pin], [SHA, "push"], "pinned at what the run pushed, read after its container exited");
	assert.equal(h.queued[0].subject.clean, true);
	assert.equal("title" in (h.queued[0].subject.target ?? {}), false);
	assert.equal((await harness({ entries: [{ ...CRON, run: { ...CRON.run, mergeGrant: undefined } }] }).gate.afterRun({ job: cronJob, record: record() })).why, "no-grant");
	assert.equal((await h.gate.afterRun({ job: { id: "x", data: { kind: "local", folder: "/p", trigger: { id: "docs" } } }, record: record() })).why, "not-covered");
	assert.equal((await harness({ stopped: true }).gate.afterRun({ job: cronJob, record: record() })).queued, true, "a stopped gate still queues the look that records the stop (issue #1228)");
	assert.equal((await h.gate.afterRun({ job: { ...cronJob, data: { ...cronJob.data, fork: { source: "repeat:docs:1", entry: "a1" } } }, record: record() })).why, "not-covered", "a fork pushes to a branch of its own and is no run of the grant");
	const changed = harness({ entries: [{ ...CRON, run: { ...CRON.run, task: "another task" } }] });
	assert.equal((await changed.gate.afterRun({ job: cronJob, record: record() })).why, "no-grant", "the entry is not the run's any more");
	// Issue #1228: a tip that cannot be read pins at the gate's first look, never fails the queueing.
	for (const branchTipOf of [async () => null, async () => { throw Object.assign(new Error("502"), { status: 502 }); }]) {
		const unread = harness({ reads: { branchTipOf } });
		assert.deepEqual(await unread.gate.afterRun({ job: cronJob, record: record() }), { queued: true, pin: "first-look", head: null });
		assert.equal(unread.queued[0].subject.pin, "first-look");
		assert.equal("head" in unread.queued[0].subject, false);
	}
	const asked = [];
	await harness({ reads: { branchTipOf: async (args) => (asked.push(args.branch), SHA) } }).gate.afterRun({ job: cronJob, record: record() });
	assert.deepEqual(asked, ["pi/issue-cron-docs"], "the branch the run pushed to");
});

test("a protected file is off the floor only as the very blobs and mode a person approved, and an approval nobody can read lets nothing through (issue #1571)", async () => {
	const [was, now_] = ["a".repeat(40), "b".repeat(40)];
	const yml = { status: "M", srcMode: "100644", dstMode: "100644", srcBlob: was, dstBlob: now_, path: ".github/workflows/test.yml" };
	const doc = { status: "M", srcMode: "100644", dstMode: "100644", srcBlob: was, dstBlob: now_, path: "docs/a.md" };
	const asked = [];
	const looks = async (changes, seen) => {
		const h = harness({ reads: { readChangeSet: async () => ({ changes, lines: 4 }) }, seenChanges: async (at) => (asked.push(at), seen()) });
		const { reason } = await h.gate.check(gateSubjectOf(cronJob, record()));
		return [reason, h.recorded.at(-1).decision.facts.files];
	};
	const exactly = () => (path, before, after) => path === yml.path && before.blob === was && after.blob === now_ && after.mode === "100644";
	assert.deepEqual(await looks([yml, doc], exactly), [null, { state: "read", files: 2, lines: 4, approved: 1 }], "off the grant's paths too: a person looked at it");
	assert.deepEqual(asked[0], { kind: "github", repo: "acme/web", branch: "pi/issue-cron-docs", pr: 5 });
	for (const other of [{ dstBlob: "e".repeat(40) }, { dstMode: "100755" }, { srcBlob: "e".repeat(40) }, { path: ".github/workflows/other.yml" }, { dstBlob: undefined }]) assert.equal((await looks([{ ...yml, ...other }, doc], exactly))[0], "floor", JSON.stringify(other));
	assert.equal((await looks([{ ...yml, status: "R", from: ".github/workflows/x.yml" }, doc], () => () => true))[0], "rename");
	assert.equal((await looks([{ ...doc, path: "package.json" }], () => () => true))[0], "floor", "a manifest is no protected file: nothing a person approved here lifts it");
	assert.equal((await looks([{ ...doc, path: "src/a.js" }], () => () => true))[0], "file-off-paths");
	for (const seen of [() => null, () => { throw new Error("Valkey is down"); }]) assert.equal((await looks([yml, doc], seen))[0], "floor");
});

test("a branch that wants its last push approved by another leaves the worker's own commit to a person, and no other (issue #1571)", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), pin: "push", head: SHA };
	const branch = async (lastPush, own, access = { request: async () => {} }) => {
		const asked = [];
		const h = harness({ entries: [MERGING], access, ownCommit: async (at) => (asked.push(at), own), reads: { branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush, codeOwners: false, checks: ["test"] }) } });
		const out = await h.gate.check(subject);
		return { out, word: h.recorded.at(-1).decision.facts.branch, asked };
	};
	const held = await branch(true, true);
	assert.deepEqual([held.word, held.out.reason, held.asked], ["last-push", "branch-not-ready", [{ kind: "github", repo: "acme/web", branch: "pi/issue-cron-docs", head: SHA }]]);
	assert.equal((await branch(true, false)).word, "ready", "a commit pi pushed is not the merge identity's");
	assert.equal((await branch(false, true)).word, "ready");
});

test("every condition holding: would merge, recorded with its facts, and the agreement reads queued", async () => {
	const h = harness();
	const subject = gateSubjectOf(cronJob, record());
	assert.deepEqual(await h.gate.check(subject), { outcome: "would-merge", reason: null });
	const [r] = h.recorded;
	assert.equal(r.key, "cron:docs");
	assert.equal(r.decision.outcome, "would-merge");
	assert.equal(r.decision.head, SHA);
	assert.equal(r.decision.pullRequest, 5);
	assert.equal(r.decision.mode, "shadow");
	assert.equal(r.decision.digest, mergeGrantDigest(parseTriggersDocument(fileOf([CRON]), "t").triggers[0]));
	assert.deepEqual(r.decision.facts, { grant: "held", author: "file", clean: "clean", pullRequest: "job", branch: "ready", files: { state: "read", files: 1, lines: 4 }, review: "none", checks: "passed", stop: "clear", pin: "first-look" });
	assert.deepEqual(h.queued.map((q) => [q.step, q.delayMs]), [["agreement-0", MERGE_GATE_AGREEMENT_DELAYS_MS[0]], ["agreement-1", MERGE_GATE_AGREEMENT_DELAYS_MS[1]]]);
	assert.doesNotMatch(JSON.stringify(r), /Fix broken links|docs\/a\.md/, "no task text and no path in a decision");
});

test("each condition that fails leaves the pull request for a person, naming it", async () => {
	const subject = gateSubjectOf(cronJob, record());
	const leaves = async (over, reason, harnessOver = {}) => {
		const h = harness({ reads: over, ...harnessOver });
		const got = await h.gate.check(harnessOver.subject ?? subject);
		assert.deepEqual(got, { outcome: "left", reason }, reason);
		return h.recorded.at(-1).decision;
	};
	await leaves({}, "grant-changed", { entries: [{ ...CRON, run: { ...CRON.run, mergeGrant: undefined } }] });
	await leaves({}, "job-not-clean", { subject: gateSubjectOf(cronJob, record({ loaded: { ...LOADED, flow: { tier: "none" } } })) });
	await leaves({}, "unknown", { subject: gateSubjectOf(cronJob, record({ loaded: null })) });
	await leaves({ findJobPullRequest: async () => null }, "no-pull-request");
	await leaves({ findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 7 }) }, "not-job-pull-request");
	await leaves({ findJobPullRequest: async () => ({ number: 5, head: SHA, base: "release", authorId: 42 }) }, "not-job-pull-request");
	await leaves({ findJobPullRequest: async () => ({ ambiguous: true }) }, "unknown");
	await leaves({ readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "package.json" }], lines: 1 }) }, "floor");
	await leaves({ readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "src/x.js" }], lines: 1 }) }, "file-off-paths");
	await leaves({ readChangeSet: async () => ({ changes: Array.from({ length: 11 }, (_, i) => ({ status: "M", srcMode: "100644", dstMode: "100644", path: `docs/${i}.md` })), lines: 11 }) }, "too-many-files");
	await leaves({ readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 301 }) }, "too-many-lines");
	await leaves({ mergeBaseOf: async () => null }, "unknown");
	await leaves({ checksStateOf: async () => ({ state: "failed", names: ["test"] }) }, "checks-failed");
	await leaves({ checksStateOf: async () => ({ state: "none", names: [] }) }, "checks-none");
	await leaves({ checksStateOf: async () => ({ state: "unreadable", names: [] }) }, "unknown");
	await leaves({}, "stop-switch", { stopped: true });
	// A failing earlier condition names itself even when a later one fails too.
	const both = await leaves({ findJobPullRequest: async () => null }, "job-not-clean", { subject: gateSubjectOf(cronJob, record({ loaded: { ...LOADED, flow: { tier: "none" } } })) });
	assert.equal(both.facts.pullRequest, "none");
	assert.deepEqual(MERGE_GATE_REASONS.slice(0, 3), ["grant-changed", "author-not-writer", "job-not-clean"]);
});

test("shadow mode records what the default branch requires and is not held by it", async () => {
	const h = harness({ reads: { branchRequirementsOf: async () => null } });
	// No ruleset names the checks, so this is the second look at the same passed checks.
	assert.equal((await h.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test" })).outcome, "would-merge");
	assert.equal(h.recorded[0].decision.facts.branch, "unknown");
});

test("checks still running: recorded as waiting and looked at again, until the grant's wait ends", async () => {
	const subject = gateSubjectOf(cronJob, record());
	const early = harness({ reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	assert.deepEqual(await early.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	assert.equal(early.recorded[0].decision.outcome, "waiting");
	assert.deepEqual(early.queued.map((q) => [q.step, q.delayMs]), [["check-1", MERGE_GATE_RECHECK_MS]]);
	const late = harness({ reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) }, now: Date.parse("2026-12-05T05:10:00Z") });
	assert.deepEqual(await late.gate.check(subject, 24), { outcome: "left", reason: "checks-pending" });
});

test("a label run's issue must be written by someone with write access", async () => {
	const job = { id: "guid-1", data: { kind: "github", repo: "acme/web", flow: "tidy-docs", target: { type: "issue", number: 7, title: "t", body: "b" }, trigger: { matched: { index: 0, type: "label", label: "pi:docs" } } } };
	const h = harness({ entries: [LABEL], reads: { issueAuthorCanWrite: async () => false } });
	assert.equal((await h.gate.afterRun({ job, record: record({ jobId: "guid-1" }) })).queued, true);
	const subject = h.queued[0].subject;
	assert.equal(subject.type, "label");
	assert.deepEqual(subject.target, { type: "issue", number: 7 }, "the issue's number, never its title or body");
	assert.deepEqual(await h.gate.check(subject), { outcome: "left", reason: "author-not-writer" });
	assert.equal(h.recorded[0].key, "rule:0");
	const unread = harness({ entries: [LABEL], reads: { issueAuthorCanWrite: async () => null } });
	assert.deepEqual(await unread.gate.check(subject), { outcome: "left", reason: "unknown" });
	// A label rule that moved row is not this run's trigger any more.
	const moved = harness({ entries: [CRON, LABEL] });
	assert.deepEqual(await moved.gate.check(subject), { outcome: "left", reason: "grant-changed" });
	// Nor is another label rule that took its row, though it grants label runs too: the identity is the run's trigger's.
	const other = { on: { type: "label", any: ["pi:other"] }, run: { kind: "github", flow: "fix", mergeGrant: { ...GRANT, from: ["label"] } } };
	const taken = harness({ entries: [other, LABEL] });
	assert.deepEqual(await taken.gate.check(subject), { outcome: "left", reason: "grant-changed" });
});

test("a person's verdict is read back and weighed against the gate's", async () => {
	const h = harness();
	const subject = { ...gateSubjectOf(cronJob, record()), pullRequest: 5 };
	assert.deepEqual(await h.gate.agreement(subject), { read: true, person: "merged" });
	assert.equal(h.agreements[0].person, "merged");
	assert.equal(agreementWord({ outcome: "would-merge", agreement: { person: "merged" } }), "agreed");
	assert.equal(agreementWord({ outcome: "would-merge", agreement: { person: "closed" } }), "disagreed");
	assert.equal(agreementWord({ outcome: "left", agreement: { person: "merged" } }), "disagreed");
	assert.equal(agreementWord({ outcome: "left", agreement: { person: "closed" } }), "agreed");
	assert.equal(agreementWord({ outcome: "left", agreement: { person: "open" } }), "pending");
	assert.deepEqual(countsOf([{ outcome: "would-merge", agreement: { person: "merged" } }, { outcome: "left" }, { outcome: "waiting" }]), { wouldMerge: 1, merged: 0, left: 1, waiting: 1, agreed: 1, disagreed: 0, pending: 1 });
});

test("cleanRun reads the runner's own report, and says unknown without one", () => {
	assert.equal(cleanRun(record()), true);
	assert.equal(cleanRun(record({ outcome: "failed" })), false);
	assert.equal(cleanRun(record({ loaded: { ...LOADED, flow: { tier: "none" } } })), false);
	assert.equal(cleanRun(record({ loaded: { ...LOADED, problems: { failed: 1 } } })), false);
	assert.equal(cleanRun(record({ loaded: { ...LOADED, problems: null, sources: [{ failed: 2 }] } })), false);
	assert.equal(cleanRun(record({ loaded: null })), null);
	assert.equal(cleanRun(record({ loaded: { runner: "unreported" } })), null);
	// A report that stopped before the loader said what loaded is never clean.
	for (const at of ["start", "none"]) assert.equal(cleanRun(record({ loaded: { runner: "reported", at, flow: null, problems: null, sources: [] } })), null, at);
	assert.equal(cleanRun(record({ loaded: { ...LOADED, flow: null } })), null);
});

test("the gate's job ids are the run's and the step's; its jobs are stamped for a worker that runs them", () => {
	assert.equal(mergeGateJobId("repeat:docs:1", "check-0"), mergeGateJobId("repeat:docs:1", "check-0"));
	assert.notEqual(mergeGateJobId("repeat:docs:1", "check-0"), mergeGateJobId("repeat:docs:1", "check-1"));
	assert.match(mergeGateJobId("repeat:docs:1", "agreement-0"), /^merge-gate-[0-9a-f]{32}-agreement-0$/);
	assert.equal(jobDataVersionFor({ kind: "merge-gate", mergeGate: {} }), 17);
	assert.equal(jobDataVersionFor({ kind: "github" }), 1);
});

test("PI_MERGE_GATE: absent or on is on, off is off, anything else refuses the start", () => {
	for (const raw of [undefined, "", "on"]) assert.equal(mergeGateSwitch(raw), true);
	assert.equal(mergeGateSwitch("off"), false);
	for (const raw of ["0", "false", "OFF", "no"]) assert.throws(() => mergeGateSwitch(raw), isConfigError, raw);
});

test("grantEntryOf finds the run's trigger in the file now, and only while it still grants that run", () => {
	const subject = gateSubjectOf(cronJob, record());
	const entries = parseTriggersDocument(fileOf([CRON]), "t").triggers;
	assert.equal(grantEntryOf(entries, subject).grant.mode, "shadow");
	assert.equal(validateMergeGrant(CRON.run, "cron").from[0], "cron");
});

// -- the store, against Valkey -----------------------------------------------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the merge gate store test requires VALKEY_TEST_URL");

test("the store keeps one decision per run, the trigger's newest 200, and adds a person's verdict", { skip: url ? false : "VALKEY_TEST_URL not set" }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `test-merge-gate-${randomBytes(8).toString("hex")}`;
	t.after(async () => {
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500);
			cursor = next;
			for (const key of keys) await redis.del(key);
		} while (cursor !== "0");
		await redis.quit();
	});
	const store = makeMergeGateStore({ redis, prefix });
	for (let i = 0; i < 203; i++) await store.record({ key: "cron:docs", runId: `repeat:docs:${1000 + i}`, decision: { v: 1, runId: `repeat:docs:${1000 + i}`, at: 1000 + i, outcome: i % 2 ? "left" : "would-merge", reason: i % 2 ? "floor" : null, facts: {} } });
	const journal = await readMergeGateJournal(redis, "cron:docs", { prefix });
	assert.equal(journal.decisions.length, 200);
	assert.equal(journal.decisions[0].runId, "repeat:docs:1202", "newest first");
	assert.equal(await redis.zcard(`${prefix}:trigger:cron:docs`), 200);
	assert.equal(await store.agreement({ runId: "repeat:docs:1202", person: "merged", at: 5 }), true);
	assert.equal((await readMergeGateDecision(redis, "repeat:docs:1202", { prefix })).agreement.person, "merged");
	assert.equal(await store.agreement({ runId: "repeat:docs:1", person: "merged", at: 5 }), false, "a decision that expired takes no verdict");
	assert.ok(await redis.pttl(`${prefix}:run:repeat:docs:1202`) > 30 * 24 * 3_600_000, "the verdict keeps the decision's expiry");
	await assert.rejects(store.record({ key: "../x", runId: "r", decision: { at: 1 } }), TypeError);
	// The stop every worker reads (issue #1228): set, read back with who and when, cleared; a value in any shape stops.
	assert.equal(await store.stopOf(), null);
	assert.equal(await store.setStop({ by: "ops", at: 7 }), true);
	assert.deepEqual(await store.stopOf(), { by: "ops", at: 7 });
	assert.equal(await redis.pttl(`${prefix}:stop`), -1, "a stop has no expiry: it holds until a person resumes");
	await redis.set(`${prefix}:stop`, "not json");
	assert.deepEqual(await store.stopOf(), { by: "unknown", at: null }, "a value in another shape still stops");
	assert.equal(await store.clearStop(), true);
	assert.equal(await store.stopOf(), null);
	// A merged decision is final (issue #834, merging for real): no later write replaces it.
	assert.equal(await store.record({ key: "cron:docs", runId: "repeat:docs:9", decision: { v: 1, runId: "repeat:docs:9", at: 9, outcome: "merged", reason: null, facts: {}, mergeCommit: "c".repeat(40) } }), true);
	assert.equal(await store.record({ key: "cron:docs", runId: "repeat:docs:9", decision: { v: 1, runId: "repeat:docs:9", at: 10, outcome: "left", reason: "no-pull-request", facts: {} } }), false);
	assert.equal((await store.decisionOf("repeat:docs:9")).outcome, "merged");
	assert.equal(await store.record({ key: "cron:docs", runId: "repeat:docs:8", decision: { v: 1, runId: "repeat:docs:8", at: 8, outcome: "waiting", reason: null, facts: {} } }), true);
	assert.equal(await store.record({ key: "cron:docs", runId: "repeat:docs:8", decision: { v: 1, runId: "repeat:docs:8", at: 9, outcome: "merged", reason: null, facts: {} } }), true, "anything else is replaced, by a merge too");
	// The review (issue #834): the first write for a run wins, so a later settle never changes what the gate read.
	const head = "a".repeat(40);
	assert.equal(await store.setReview({ runId: "repeat:docs:1", review: { v: 1, head, verdict: "approve", reason: null, at: 1 } }), true);
	assert.equal(await store.setReview({ runId: "repeat:docs:1", review: { v: 1, head, verdict: null, reason: "refused", at: 2 } }), false);
	assert.equal((await store.reviewOf("repeat:docs:1")).verdict, "approve");
	assert.ok(await redis.pttl(`${prefix}:review:repeat:docs:1`) > 0, "a review expires");
	assert.equal(await store.reviewOf("repeat:docs:2"), null);
	await assert.rejects(store.setReview({ runId: "repeat:docs:1", review: { v: 1, head, verdict: "maybe" } }), TypeError);
});

test("the head is pinned at the first look: a later push leaves the run, and a draft or an empty pull request is left", async () => {
	const subject = gateSubjectOf(cronJob, record());
	const waits = harness({ reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	await waits.gate.check(subject, 0);
	const pinned = waits.queued[0].subject;
	assert.equal(pinned.head, SHA, "the next look carries the head it judged");
	assert.equal(pinned.judged.head, SHA, "and its files' judgement, read once");
	const OTHER = "f".repeat(40);
	const moved = harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: OTHER, base: "main", authorId: 42, draft: false }), readChangeSet: async () => { throw new Error("a moved head is never read"); } } });
	assert.deepEqual(await moved.gate.check(pinned, 1), { outcome: "left", reason: "head-moved" });
	assert.equal(moved.recorded[0].decision.facts.pullRequest, "moved");
	// Issue #1571: pinned at the run's own push, whose pull request does not name it yet: the branch says so, and nothing is judged until it does.
	const push = { ...subject, head: SHA, pin: "push" };
	const late = (tip) => harness({ reads: { branchTipOf: async () => tip, findJobPullRequest: async () => ({ number: 5, head: OTHER, base: "main", authorId: 42, draft: false }), readChangeSet: async () => { throw new Error("the commit before is never read"); } } });
	const behind = late(SHA);
	assert.deepEqual(await behind.gate.check(push, 0), { outcome: "waiting", step: 0 });
	assert.deepEqual([behind.queued.length, behind.queued[0].step, behind.queued[0].subject.head, behind.queued[0].subject.judged], [1, "check-1", SHA, undefined]);
	assert.deepEqual(await late(OTHER).gate.check(push, 0), { outcome: "left", reason: "head-moved" }, "somebody pushed after it");
	assert.deepEqual(await late(null).gate.check(push, 0), { outcome: "left", reason: "head-moved" }, "a branch nobody can read is no reason to wait");
	assert.deepEqual(await late(SHA).gate.check({ ...push, endedAt: 1 }, 9), { outcome: "left", reason: "head-moved" }, "nor for ever");
	let reads = 0;
	const reuse = harness({ reads: { readChangeSet: async () => { reads += 1; return { changes: [], lines: 0, binary: 0 }; } } });
	assert.deepEqual(await reuse.gate.check(pinned, 1), { outcome: "would-merge", reason: null });
	assert.equal(reads, 0, "a look at the same head reuses the files it judged");
	assert.deepEqual(await harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: true }) } }).gate.check(subject), { outcome: "left", reason: "draft" });
	assert.deepEqual(await harness({ reads: { readChangeSet: async () => ({ changes: [], lines: 0, binary: 0 }) } }).gate.check(subject), { outcome: "left", reason: "no-change" });
	assert.deepEqual(await harness({ reads: { readChangeSet: async () => ({ changes: [{ status: "A", srcMode: "000000", dstMode: "100644", path: "docs/logo.png" }], lines: 0, binary: 1 }) } }).gate.check(subject), { outcome: "left", reason: "binary" });
});

test("with no ruleset naming the required checks, a pass counts only when a second look sees the same checks passed", async () => {
	const subject = gateSubjectOf(cronJob, record());
	const unruled = { branchRequirementsOf: async () => null, checksStateOf: async () => ({ state: "passed", names: ["test"] }) };
	const first = harness({ reads: unruled });
	assert.deepEqual(await first.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	assert.equal(first.recorded[0].decision.facts.checks, "passed-once");
	const again = first.queued[0].subject;
	assert.equal(again.checksSeen, "test");
	assert.deepEqual(await harness({ reads: unruled }).gate.check(again, 1), { outcome: "would-merge", reason: null });
	// A check that registered between the looks is not the same set: it looks again.
	const grew = harness({ reads: { ...unruled, checksStateOf: async () => ({ state: "passed", names: ["deploy", "test"] }) } });
	assert.deepEqual(await grew.gate.check(again, 1), { outcome: "waiting", step: 1 });
});

test("a check step that fails on its last attempt is recorded unknown; an agreement step records nothing", async () => {
	const h = harness();
	const subject = { ...gateSubjectOf(cronJob, record()), head: SHA };
	assert.deepEqual(await h.gate.giveUp(subject, "check-3"), { outcome: "left", reason: "unknown" });
	assert.equal(h.recorded[0].decision.facts.stage, "unavailable");
	assert.deepEqual(await h.gate.giveUp(subject, "agreement-0"), { outcome: null });
	assert.equal(h.recorded.length, 1);
	// A run already decided keeps its decision; one that waits is ended (issue #834, the review's deadline step).
	const decided = harness({ decision: { outcome: "would-merge", facts: {} } });
	assert.deepEqual(await decided.gate.giveUp(subject, "check-deadline"), { outcome: null });
	assert.equal(decided.recorded.length, 0);
	const waiting = harness({ decision: { outcome: "waiting", facts: { review: "requested" } } });
	assert.deepEqual(await waiting.gate.giveUp(subject, "check-deadline"), { outcome: "left", reason: "unknown" });
});

test("a pull request merged at another head than the one judged is no verdict on that decision", async () => {
	const later = harness({ reads: { pullRequestStateOf: async () => ({ merged: true, closed: true, head: "f".repeat(40) }) } });
	const subject = { ...gateSubjectOf(cronJob, record()), pullRequest: 5, head: SHA };
	assert.deepEqual(await later.gate.agreement(subject), { read: true, person: "moved" });
	assert.equal(agreementWord({ outcome: "would-merge", agreement: { person: "moved" } }), "pending");
	const same = harness({ reads: { pullRequestStateOf: async () => ({ merged: true, closed: true, head: SHA }) } });
	assert.deepEqual(await same.gate.agreement(subject), { read: true, person: "merged" });
});

// -- the review (issue #834, PR 3) --------------------------------------------------------------------------------------

const REVIEWED = { ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, review: { flow: "review", maxCostUsd: "0.30" } } } };

test("a grant's review loads with its flow and cap, and a grant without one records none", async () => {
	assert.deepEqual(parseTriggers(fileOf([REVIEWED]), "t")[0].run.mergeGrant.review, { flow: "review", maxCostUsd: "0.30" });
	const plain = harness();
	await plain.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test" });
	assert.equal(plain.recorded[0].decision.facts.review, "none");
	assert.equal(plain.reviews.length, 0);
});

test("the review is asked once per head, only when every condition before it holds, and the gate waits for it", async () => {
	const subject = gateSubjectOf(cronJob, record());
	const h = harness({ entries: [REVIEWED] });
	assert.deepEqual(await h.gate.check(subject, 0), { outcome: "waiting", step: 0, review: "requested" });
	assert.equal(h.reviews.length, 1);
	assert.equal(h.reviews[0].head, SHA);
	assert.equal(h.reviews[0].base, BASE);
	assert.equal(h.reviews[0].pullRequest, 5);
	assert.equal(h.reviews[0].subject.head, SHA, "the review carries the pinned subject the gate's next look starts from");
	assert.equal(h.recorded[0].decision.facts.review, "requested");
	assert.equal(h.reviews[0].subject.reviewStep, 0, "the verdict's look starts again from the look that asked");
	assert.deepEqual(h.queued.map((q) => [q.step, q.delayMs, q.subject.reviewStep, q.subject.head]), [["check-deadline", MERGE_REVIEW_DEADLINE_MS, 0, SHA]], "only the deadline is queued: the review's verdict queues the next look");
	const later = harness({ entries: [REVIEWED] });
	await later.gate.check({ ...subject, head: SHA }, 3);
	assert.equal(later.reviews[0].subject.reviewStep, 3);
	assert.equal(later.queued[0].subject.reviewStep, 3);
	const floored = harness({ entries: [REVIEWED], reads: { readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "package.json" }], lines: 1, binary: 0 }) } });
	assert.deepEqual(await floored.gate.check(subject), { outcome: "left", reason: "floor" });
	assert.equal(floored.reviews.length, 0, "nothing is spent on a change the floor already leaves");
});

test("the review's verdict for this head decides its condition; one for another head asks again", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test" };
	const at = (verdict, head = SHA) => harness({ entries: [REVIEWED], review: { v: 1, head, verdict, reason: null, at: 1 } });
	assert.deepEqual(await at("approve").gate.check(subject), { outcome: "would-merge", reason: null });
	const rejected = at("reject");
	assert.deepEqual(await rejected.gate.check(subject), { outcome: "left", reason: "review-rejected" });
	assert.equal(rejected.recorded[0].decision.facts.review, "reject");
	assert.deepEqual(await at(null).gate.check(subject), { outcome: "left", reason: "review-missing" });
	const other = at("approve", "e".repeat(40));
	assert.deepEqual(await other.gate.check(subject), { outcome: "waiting", step: 0, review: "requested" });
	assert.equal(other.reviews.length, 1);
});

test("a switched-off gate asks for no review and leaves the run stop-switch", async () => {
	const h = harness({ entries: [REVIEWED], stopped: true });
	assert.deepEqual(await h.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test" }), { outcome: "left", reason: "stop-switch" });
	assert.equal(h.reviews.length, 0, "nothing is spent while the switch is set");
	assert.equal(h.queued.filter((q) => q.step === "check-deadline").length, 0);
});

test("a review a pause window over everything held has its hours from the window's end, and one that settled or was never held has none more (issue #1604)", async () => {
	const at = Date.parse("2026-12-05T08:00:00Z");
	const end = Date.parse("2026-12-05T07:00:00Z");
	const subject = { ...gateSubjectOf(cronJob, record()), head: SHA, reviewStep: 0, checksSeen: "test" };
	const held = harness({ entries: [REVIEWED], now: at, heldUntil: async () => end });
	assert.deepEqual(await held.gate.reviewDeadline(subject), { outcome: null, lookAgainAt: end + MERGE_REVIEW_DEADLINE_MS });
	assert.equal(held.stored.review, null, "no verdict is stored for it");
	// The window is still on at the look: its end is ahead, and the hours start there.
	const inside = harness({ entries: [REVIEWED], now: end - 60_000, heldUntil: async () => end });
	assert.equal((await inside.gate.reviewDeadline({ ...subject, stage: true })).lookAgainAt, end + MERGE_REVIEW_DEADLINE_MS, "an automation's own review too");
	const over = harness({ entries: [REVIEWED], now: end + MERGE_REVIEW_DEADLINE_MS, heldUntil: async () => end });
	assert.deepEqual(await over.gate.reviewDeadline(subject), { outcome: "left", reason: "review-missing" });
	const decided = harness({ entries: [REVIEWED], now: at, heldUntil: async () => end, review: { v: 1, head: SHA, verdict: "approve", reason: null, at: 1 }, decision: { outcome: "would-merge", facts: { review: "approve" } } });
	assert.deepEqual(await decided.gate.reviewDeadline(subject), { outcome: null });
	const unread = harness({ entries: [REVIEWED], now: at, heldUntil: async () => { throw new Error("valkey"); } });
	await assert.rejects(unread.gate.reviewDeadline(subject), /valkey/, "the look is tried again, and nothing is given up on a mark nobody read");
	assert.equal(unread.stored.review, null);
});

test("the review's deadline: none settled stores no verdict and leaves the run; one settled is its own look's unless the run still waits", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), head: SHA, reviewStep: 0, checksSeen: "test" };
	const lost = harness({ entries: [REVIEWED] });
	assert.deepEqual(await lost.gate.reviewDeadline(subject), { outcome: "left", reason: "review-missing" });
	assert.deepEqual([lost.stored.review.verdict, lost.stored.review.reason, lost.stored.review.head], [null, "timed-out", SHA]);
	assert.equal(lost.reviews.length, 0, "the deadline never asks again");
	const approve = { v: 1, head: SHA, verdict: "approve", reason: null, at: 1 };
	const decided = harness({ entries: [REVIEWED], review: approve, decision: { outcome: "would-merge", facts: { review: "approve" } } });
	assert.deepEqual(await decided.gate.reviewDeadline(subject), { outcome: null });
	assert.equal(decided.recorded.length, 0, "a decided run is never judged again");
	const unqueued = harness({ entries: [REVIEWED], review: approve, decision: { outcome: "waiting", facts: { review: "requested" } } });
	assert.deepEqual(await unqueued.gate.reviewDeadline(subject), { outcome: "would-merge", reason: null }, "a stored verdict whose look was never queued is read");
	const checking = harness({ entries: [REVIEWED], review: approve, decision: { outcome: "waiting", facts: { review: "approve", checks: "pending" } } });
	assert.deepEqual(await checking.gate.reviewDeadline(subject), { outcome: null }, "a run waiting on its checks has its own next look");
	assert.equal(reviewStepOf({ reviewStep: 4 }), 4);
	for (const bad of [{}, { reviewStep: -1 }, { reviewStep: 1000 }, { reviewStep: "2" }, null]) assert.equal(reviewStepOf(bad), 0, JSON.stringify(bad));
});

test("the store's review read throws on a Valkey error, so the step retries rather than reading no review", async () => {
	const store = makeMergeGateStore({ redis: { get: async () => { throw new Error("connection lost"); } } });
	await assert.rejects(store.reviewOf("repeat:docs:1"), /connection lost/);
	await assert.rejects(store.decisionOf("repeat:docs:1"), /connection lost/);
	assert.equal(await makeMergeGateStore({ redis: { get: async () => "{" } }).reviewOf("repeat:docs:1"), null, "a value that is not one is no review");
});

// -- merging for real (issue #834, PR 4) -------------------------------------------------------------------------------

const MERGING = { ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge", method: "squash" } } };
const IDENTITY = { request: async () => { throw new Error("the identity's reads are faked"); }, self: 77 };

test("merge mode loads; shadow never asks for the merge identity and never merges", async () => {
	assert.equal(parseTriggers(fileOf([MERGING]), "t")[0].run.mergeGrant.mode, "merge");
	const shadow = harness({ access: IDENTITY });
	assert.deepEqual(await shadow.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" }), { outcome: "would-merge", reason: null });
	assert.deepEqual([shadow.accessed.length, shadow.merges.length], [0, 0]);
});

test("merge mode merges the judged head with the grant's method once every condition held, and reads no person's verdict after", async () => {
	const h = harness({ entries: [MERGING], access: IDENTITY });
	assert.deepEqual(await h.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" }), { outcome: "merged", reason: null });
	assert.equal(h.merges.length, 1);
	assert.deepEqual([h.merges[0].repo, h.merges[0].number, h.merges[0].head, h.merges[0].method, h.merges[0].request, h.merges[0].self, h.merges[0].stoppedNow], ["acme/web", 5, SHA, "squash", IDENTITY.request, IDENTITY.self, false]);
	assert.equal(h.recorded.at(-1).decision.outcome, "merged");
	assert.equal(h.recorded.at(-1).decision.mergeCommit, "c".repeat(40));
	assert.equal(h.recorded.at(-1).decision.facts.identity, "held");
	assert.equal(h.recorded.at(-1).decision.facts.merge, "merged");
	assert.equal(h.queued.filter((q) => q.step.startsWith("agreement-")).length, 0, "nothing is left for a person to merge or close");
	const noMethod = harness({ entries: [{ ...MERGING, run: { ...MERGING.run, mergeGrant: { ...GRANT, mode: "merge" } } }], access: IDENTITY });
	await noMethod.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" });
	assert.equal(noMethod.merges[0].method, null, "the repository's default");
});

test("merge mode leaves the run where the deployment or the branch could not merge, before any review is bought", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	const REVIEWED_MERGE = { ...MERGING, run: { ...MERGING.run, mergeGrant: { ...MERGING.run.mergeGrant, review: { flow: "review" } } } };
	const none = harness({ entries: [REVIEWED_MERGE] });
	assert.deepEqual(await none.gate.check(subject), { outcome: "left", reason: "merge-identity-missing" });
	assert.deepEqual([none.merges.length, none.reviews.length], [0, 0]);
	for (const [requirements, word] of [[{ approvals: 0, dismissStale: true, lastPush: false, checks: ["test"] }, "no-review"], [{ approvals: 1, dismissStale: false, lastPush: false, checks: ["test"] }, "stale-kept"], [{ approvals: 1, dismissStale: true, lastPush: false, checks: null }, "no-checks"]]) {
		const h = harness({ entries: [REVIEWED_MERGE], access: IDENTITY, reads: { branchRequirementsOf: async () => requirements } });
		assert.deepEqual(await h.gate.check(subject), { outcome: "left", reason: "branch-not-ready" }, word);
		assert.equal(h.recorded.at(-1).decision.facts.branch, word);
		assert.deepEqual([h.merges.length, h.reviews.length], [0, 0], word);
	}
	// A classic rule, read with the identity, counts with the rulesets: the stricter of the two.
	const classic = harness({ entries: [MERGING], access: IDENTITY, reads: { branchRequirementsOf: async () => ({ approvals: null, dismissStale: null, lastPush: null, checks: null }), classicProtectionOf: async ({ request }) => (assert.equal(request, IDENTITY.request), { approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }) } });
	assert.deepEqual(await classic.gate.check(subject), { outcome: "merged", reason: null });
	const unread = harness({ entries: [MERGING], access: IDENTITY, reads: { branchRequirementsOf: async () => null, classicProtectionOf: async () => null } });
	assert.deepEqual(await unread.gate.check(subject), { outcome: "left", reason: "unknown" }, "a branch nothing could read is never ready");
});

test("merge mode: the merge's own refusal is the reason, a merged run is never judged again, and the switch reaches the merge", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	for (const reason of ["merge-refused", "head-moved", "stop-switch", "no-pull-request", "unknown"]) {
		const h = harness({ entries: [MERGING], access: IDENTITY, merged: { merged: false, reason } });
		assert.deepEqual(await h.gate.check(subject), { outcome: "left", reason }, reason);
		assert.equal(h.recorded.at(-1).decision.facts.merge, reason);
	}
	const odd = harness({ entries: [MERGING], access: IDENTITY, merged: { merged: false, reason: "something-else" } });
	assert.deepEqual(await odd.gate.check(subject), { outcome: "left", reason: "unknown" });
	const replay = harness({ entries: [MERGING], access: IDENTITY, decision: { outcome: "merged", facts: {} } });
	assert.deepEqual(await replay.gate.check(subject), { outcome: "merged", reason: null });
	assert.deepEqual([replay.recorded.length, replay.merges.length, replay.accessed.length], [0, 0, 0]);
	const stopped = harness({ entries: [MERGING], access: IDENTITY, stopped: true });
	assert.deepEqual(await stopped.gate.check(subject), { outcome: "left", reason: "stop-switch" });
	assert.equal(stopped.merges.length, 0);
	assert.deepEqual(countsOf([{ outcome: "merged" }, { outcome: "would-merge", agreement: { person: "merged" } }, { outcome: "left" }]), { wouldMerge: 1, merged: 1, left: 1, waiting: 0, agreed: 1, disagreed: 0, pending: 1 });
});

test("merge mode marks the merge attempted before asking GitHub, and a later look reads GitHub's answer rather than asking again", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	const h = harness({ entries: [MERGING], access: IDENTITY });
	await h.gate.check(subject);
	const [attempt, done] = h.recorded.slice(-2).map((r) => r.decision);
	assert.deepEqual([attempt.outcome, attempt.facts.merge, attempt.head, attempt.pullRequest], ["waiting", "attempted", SHA, 5]);
	assert.equal(done.outcome, "merged");
	const attempted = { outcome: "waiting", head: SHA, pullRequest: 5, facts: { merge: "attempted", identity: "held" } };
	const landed = harness({ entries: [MERGING], access: IDENTITY, decision: attempted, reads: { pullRequestStateOf: async () => ({ merged: true, closed: true, head: SHA, mergeCommit: "e".repeat(40) }) } });
	assert.deepEqual(await landed.gate.check(subject), { outcome: "merged", reason: null });
	assert.equal(landed.merges.length, 0, "GitHub is not asked twice");
	assert.deepEqual([landed.recorded.at(-1).decision.outcome, landed.recorded.at(-1).decision.mergeCommit], ["merged", "e".repeat(40)]);
	for (const state of [{ merged: false, closed: false, head: SHA, mergeCommit: null }, { merged: true, closed: true, head: "f".repeat(40), mergeCommit: "e".repeat(40) }, null]) {
		const notLanded = harness({ entries: [MERGING], access: IDENTITY, decision: attempted, reads: { pullRequestStateOf: async () => state } });
		assert.deepEqual(await notLanded.gate.check(subject), { outcome: "left", reason: "unknown" }, JSON.stringify(state));
		assert.equal(notLanded.merges.length, 0, "an attempt whose answer is unknown is a person's to finish");
	}
});

test("merge mode: a store that holds a merged decision wins over a racing look, an unlisted reason word still leaves, and a failed merge says what became of its approval", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	const raced = harness({ entries: [MERGING], access: IDENTITY, merged: { merged: false, reason: "merge-refused", approval: "dismissed" }, keepsMerged: true });
	assert.deepEqual(await raced.gate.check(subject), { outcome: "merged", reason: null });
	assert.equal(raced.queued.filter((q) => q.step.startsWith("agreement-")).length, 0);
	const odd = harness({ entries: [MERGING], access: IDENTITY });
	const look = harness({ entries: [MERGING], access: IDENTITY, reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	await look.gate.check(subject);
	const { judged } = look.queued.at(-1).subject;
	assert.deepEqual(await odd.gate.check({ ...subject, judged: { ...judged, reason: "a-word-from-another-version" } }), { outcome: "left", reason: "unknown" });
	assert.equal(odd.merges.length, 0, "a reason the list does not know never reads as no reason");
	for (const approval of ["dismissed", "standing"]) {
		const h = harness({ entries: [MERGING], access: IDENTITY, merged: { merged: false, reason: "merge-refused", approval } });
		await h.gate.check(subject);
		assert.equal(h.recorded.at(-1).decision.facts.approval, approval);
	}
});

test("merge mode counts every check on the head, required or not, and a branch requiring a code owner's review is not ready", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	const both = (requiredState, everyState) => async ({ required }) => (required === null ? { state: everyState, names: ["scan", "test"] } : { state: requiredState, names: ["test"] });
	const failing = harness({ entries: [MERGING], access: IDENTITY, reads: { checksStateOf: both("passed", "failed") } });
	assert.deepEqual(await failing.gate.check(subject), { outcome: "left", reason: "checks-failed" }, "a failing scan the branch does not require still stops a merge");
	const running = harness({ entries: [MERGING], access: IDENTITY, reads: { checksStateOf: both("passed", "pending") } });
	assert.deepEqual(await running.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	const shadow = harness({ reads: { checksStateOf: both("passed", "failed") } });
	assert.deepEqual(await shadow.gate.check(subject), { outcome: "would-merge", reason: null }, "shadow keeps counting the required checks alone");
	const owners = harness({ entries: [MERGING], access: IDENTITY, reads: { branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, codeOwners: true, checks: ["test"] }) } });
	assert.deepEqual(await owners.gate.check(subject), { outcome: "left", reason: "branch-not-ready" });
	assert.equal(owners.recorded.at(-1).decision.facts.branch, "code-owners");
	assert.equal(owners.merges.length, 0);
});

// -- the pin (issue #1228) ---------------------------------------------------------------------------------------------

test("merge mode merges only a head pinned at the run's push; shadow says where its head was pinned", async () => {
	const first = harness({ entries: [MERGING], access: IDENTITY });
	assert.deepEqual(await first.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", pin: "first-look" }), { outcome: "left", reason: "unknown" });
	assert.equal(first.merges.length, 0, "a head pinned at the first look is never merged");
	assert.equal(first.recorded.at(-1).decision.facts.pin, "first-look");
	const pushed = harness({ entries: [MERGING], access: IDENTITY });
	assert.deepEqual(await pushed.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" }), { outcome: "merged", reason: null });
	assert.equal(pushed.recorded.at(-1).decision.facts.pin, "push");
	const moved = harness({ entries: [MERGING], access: IDENTITY });
	assert.deepEqual(await moved.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: "e".repeat(40), pin: "push" }), { outcome: "left", reason: "head-moved" }, "a push after the run's own is never judged as its work");
	const shadow = harness();
	assert.deepEqual(await shadow.gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test", pin: "first-look" }), { outcome: "would-merge", reason: null });
	assert.equal(shadow.recorded.at(-1).decision.facts.pin, "first-look");
});

test("the branch tip reads GitHub's branch, null when it is gone or unreadable", async () => {
	const answer = (data, status) => ({ request: async (route, params) => { if (status) throw Object.assign(new Error("x"), { status }); assert.equal(route, "GET /repos/{owner}/{repo}/branches/{branch}"); assert.equal(params.branch, "pi/issue-cron-docs"); return { data }; } });
	assert.equal(await branchTipOf({ ...answer({ commit: { sha: SHA } }), repo: "acme/web", branch: "pi/issue-cron-docs" }), SHA);
	assert.equal(await branchTipOf({ ...answer(null, 404), repo: "acme/web", branch: "pi/issue-cron-docs" }), null);
	assert.equal(await branchTipOf({ ...answer({ commit: { sha: "main" } }), repo: "acme/web", branch: "pi/issue-cron-docs" }), null);
	await assert.rejects(branchTipOf({ ...answer(null, 502), repo: "acme/web", branch: "pi/issue-cron-docs" }));
});

// -- the stop every worker reads (issue #1228) ---------------------------------------------------------------------------

test("the stop: set, nothing merges and no review is bought; unreadable, the run is left unknown; read once more right before the merge", async () => {
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test", head: SHA, pin: "push" };
	const REVIEWED_MERGE = { ...MERGING, run: { ...MERGING.run, mergeGrant: { ...MERGING.run.mergeGrant, review: { flow: "review" } } } };
	const set = harness({ entries: [REVIEWED_MERGE], access: IDENTITY, stopped: async () => true });
	assert.deepEqual(await set.gate.check(subject), { outcome: "left", reason: "stop-switch" });
	assert.deepEqual([set.merges.length, set.reviews.length], [0, 0]);
	assert.equal(set.recorded.at(-1).decision.facts.stop, "set");
	const unread = harness({ entries: [REVIEWED_MERGE], access: IDENTITY, stopped: async () => { throw new Error("Valkey down"); } });
	assert.deepEqual(await unread.gate.check(subject), { outcome: "left", reason: "unknown" }, "an unreadable stop is never read as clear");
	assert.deepEqual([unread.merges.length, unread.reviews.length], [0, 0]);
	assert.equal(unread.recorded.at(-1).decision.facts.stop, "unknown");
	// Clear at the look, set by the time the merge asks: the merge's own read stops it.
	let calls = 0;
	const late = harness({ entries: [MERGING], access: IDENTITY, stopped: async () => ++calls > 1 });
	await late.gate.check(subject);
	assert.equal(late.merges[0].stoppedNow, true, "the merge reads the stop again, right before the approval");
	// afterRun queues whatever the stop says: the look records it, so a run that ends while merging is stopped has its decision.
	for (const stoppedNow of [async () => true, async () => { throw new Error("down"); }]) assert.equal((await harness({ stopped: stoppedNow }).gate.afterRun({ job: cronJob, record: record() })).queued, true);
});

// -- forge adapters (issue #1231) ----------------------------------------------------------------------------------------

test("the gate asks the subject's forge's adapter for every read, and never judges a forge it has no adapter for", async () => {
	const { githubGateAdapter, branchWord: forgesBranchWord } = await import("../src/merge-gate-forges.mjs");
	assert.equal(forgesBranchWord, branchWord, "one readiness word, re-exported where its callers read it");
	const asked = [];
	const base = harness();
	const trace = (name, fn) => async (...args) => (asked.push(name), fn(...args));
	const read = {
		issueAuthorCanWrite: trace("author", async () => true),
		defaultBranchOf: trace("default", async () => "main"),
		findJobPullRequest: trace("pr", async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: false })),
		branchRequirementsOf: trace("rules", async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] })),
		classicProtectionOf: trace("classic", async () => ({ approvals: 0, dismissStale: false, lastPush: false, checks: null })),
		mergeBaseOf: trace("base", async () => BASE),
		readChangeSet: trace("files", async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 })),
		checksStateOf: trace("checks", async () => ({ state: "passed", names: ["test"] })),
		pullRequestStateOf: trace("state", async () => ({ merged: false, closed: false, head: SHA })),
		branchTipOf: trace("tip", async () => SHA),
	};
	const github = githubGateAdapter({ reads: async () => ({ request: async () => { throw new Error("faked"); }, token: "t" }), read, selfId: () => 42 });
	const dir = tempDir("pi-merge-gate-forges-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileOf([CRON]));
	const recorded = [];
	const gate = makeMergeGate({
		triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
		store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, setReview: async () => true, decisionOf: async () => null },
		enqueue: async () => {}, forges: { github },
	});
	assert.deepEqual(await gate.check({ ...gateSubjectOf(cronJob, record()), checksSeen: "test" }), { outcome: "would-merge", reason: null });
	assert.deepEqual(asked.sort(), ["base", "checks", "default", "files", "pr", "rules"], "shadow on GitHub: its reads, no classic rule without the merge identity");
	asked.length = 0;
	// Another forge's subject is never read through GitHub's adapter.
	assert.deepEqual(await gate.agreement({ ...gateSubjectOf(cronJob, record()), kind: "forgejo", pullRequest: 5 }), { read: false });
	assert.deepEqual(asked, [], "GitHub's reads are GitHub's subjects' alone");
	// A gate built without the subject's forge never judges it, and asks nothing.
	const bare = makeMergeGate({
		triggersPath, now: () => Date.parse("2026-12-05T03:12:00Z"), stopped: () => false,
		store: { ...barStandIn(), record: async (r) => (recorded.push(r), true), agreement: async () => {}, reviewOf: async () => null, setReview: async () => true, decisionOf: async () => null },
		enqueue: async () => {}, forges: {},
	});
	const subject = { ...gateSubjectOf(cronJob, record()), checksSeen: "test" };
	assert.deepEqual(await bare.check(subject), { outcome: "left", reason: "unknown" });
	assert.equal(recorded.at(-1).decision.facts.forge, "unknown");
	assert.deepEqual(asked, [], "a forge with no adapter is asked nothing");
	assert.deepEqual(await bare.agreement({ ...subject, pullRequest: 5 }), { read: false });
	assert.equal(base.gate !== undefined, true);
});

test("issue #1310: a head's miss is marked by one script, moved on by a miss of the job asked under it, and never once the head has a verdict", { skip: url ? false : "VALKEY_TEST_URL not set" }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `test-merge-gate-${randomBytes(8).toString("hex")}`;
	t.after(async () => {
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500);
			cursor = next;
			for (const k of keys) await redis.del(k);
		} while (cursor !== "0");
		await redis.quit();
	});
	const store = makeMergeGateStore({ redis, prefix });
	const key = `stage-${"0".repeat(16)}-${"c".repeat(40)}`;
	const miss = (reason, at) => ({ v: 1, head: "c".repeat(40), verdict: null, reason, at });
	assert.equal(await store.markReviewMissed({ key, after: 0, review: miss("refused", 1_765_000_000_000) }), 1);
	assert.deepEqual(await store.reviewOf(`${key}:missed`), { ...miss("refused", 1_765_000_000_000), n: 1 });
	assert.equal(await store.markReviewMissed({ key, after: 0, review: miss("timed-out", 2) }), 0, "a miss of a job asked before the last miss moves nothing");
	assert.equal(await store.markReviewMissed({ key, after: 1, review: miss("stopped", 3) }), 2, "a miss of the job asked under it moves it on");
	assert.deepEqual([(await store.reviewOf(`${key}:missed`)).reason, (await store.reviewOf(`${key}:missed`)).n], ["stopped", 2]);
	assert.ok(await redis.pttl(`${prefix}:review:${key}:missed`) > 30 * 24 * 3_600_000);
	assert.equal(await store.setReview({ runId: key, review: { v: 1, head: "c".repeat(40), verdict: "approve", reason: null, at: 4 } }), true);
	assert.equal(await store.markReviewMissed({ key, after: 2, review: miss("refused", 5) }), 0, "a head with a verdict is marked no more");
	await assert.rejects(store.markReviewMissed({ key, after: 0, review: { ...miss("x", 6), verdict: "approve" } }), /out of range/);
});

// -- main after a merge (issue #1581) ------------------------------------------------------------------------------------

const MAIN_MERGING = { entries: [{ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge" } } }], access: { request: async () => {} } };
/** What the look at main answers, one answer a question, the last one for good. */
function mainStub(...answers) {
	const calls = { asked: [], held: [], released: [] };
	return { calls, holds: async (change) => { calls.asked.push({ ...change, files: await change.files() }); return answers.length > 1 ? answers.shift() : answers[0]; }, hold: async (id, runId, at) => { calls.held.push([id, runId, at]); return calls.since ?? at.at; }, released: async (runId) => calls.released.push(runId) };
}
const MAIN_PATHS = { lookPullRequestOf: async () => ({ changedFiles: 1 }), pullRequestPathsOf: async ({ changedFiles }) => ({ paths: ["docs/a.md"], whole: changedFiles === 1 }) };
const pushedSubject = (h) => h.gate.afterRun({ job: cronJob, record: record() }).then(() => h.queued.shift().subject);

test("while main fails a merge of the same files waits, looks again by itself, and merges once main lets it", async () => {
	const main = mainStub({ why: "main-fails", id: "works" }, { why: "main-turn", id: "works" }, null);
	const h = harness({ ...MAIN_MERGING, reads: MAIN_PATHS, mainCheck: main });
	const subject = await pushedSubject(h);
	assert.deepEqual(await h.gate.check(subject, 0), { outcome: "waiting", step: 0, main: "fails" });
	assert.deepEqual([main.calls.asked[0].repo, main.calls.asked[0].number, main.calls.asked[0].branch, main.calls.asked[0].files], ["acme/web", 5, "pi/issue-cron-docs", ["docs/a.md"]]);
	assert.deepEqual(h.merges, []);
	const [next] = h.queued.splice(0);
	assert.deepEqual([next.step, next.delayMs], ["check-1", MERGE_MAIN_LOOK_MS]);
	assert.equal(main.calls.held[0][2].jobId, mergeGateJobId(subject.runId, "check-1"), "the job to wake is the next look's");
	assert.equal(main.calls.held[0][2].number, 5);
	assert.deepEqual([h.recorded.at(-1).decision.outcome, h.recorded.at(-1).decision.facts.main, h.recorded.at(-1).decision.reason], ["waiting", "fails", null]);
	assert.equal((await h.gate.check(next.subject, 1)).main, "turn");
	assert.deepEqual(main.calls.released, []);
	assert.equal((await h.gate.check(h.queued.splice(0)[0].subject, 2)).outcome, "merged");
	assert.equal(h.merges.length, 1);
	assert.deepEqual(main.calls.released, [subject.runId], "the next one may go");
});

test("main that breaks between the look and the merge holds it, with nothing approved", async () => {
	const main = mainStub(null, { why: "main-fails", id: "works" });
	const h = harness({ ...MAIN_MERGING, reads: MAIN_PATHS, mainCheck: main, merged: { merged: false, reason: "stop-switch" } });
	const subject = await pushedSubject(h);
	assert.equal((await h.gate.check(subject, 0)).main, "fails");
	assert.equal(h.merges[0].stoppedNow, true);
	assert.notEqual(h.recorded.at(-1).decision.facts.merge, "attempted");
});

test("a read of main that fails right before the merge holds it, and the look is tried again as one that merged nothing", async () => {
	let asked = 0;
	const h = harness({ ...MAIN_MERGING, reads: MAIN_PATHS, merged: { merged: false, reason: "stop-switch" }, mainCheck: { ...mainStub(null), holds: async () => { asked += 1; if (asked === 2) throw new Error("no Valkey"); return null; } } });
	const subject = await pushedSubject(h);
	await assert.rejects(h.gate.check(subject, 0), /no Valkey/);
	assert.equal(h.merges[0].stoppedNow, true);
	const { decision } = h.recorded.at(-1);
	assert.deepEqual([decision.outcome, decision.facts.merge], ["waiting", undefined]);
});

test("a wait for main ends after a week as a person's to merge; another reason is said first; shadow mode never asks", async () => {
	const main = mainStub({ why: "main-fails", id: "works" });
	main.calls.since = Date.parse("2026-12-05T03:12:00Z") - MERGE_MAIN_WAIT_MS - 1;
	const h = harness({ ...MAIN_MERGING, reads: MAIN_PATHS, mainCheck: main });
	assert.deepEqual(await h.gate.check(await pushedSubject(h), 0), { outcome: "left", reason: "main-fails" });
	const red = harness({ ...MAIN_MERGING, reads: { ...MAIN_PATHS, checksStateOf: async () => ({ state: "failed", names: ["test"] }) }, mainCheck: mainStub({ why: "main-fails", id: "works" }) });
	assert.equal((await red.gate.check(await pushedSubject(red), 0)).reason, "checks-failed");
	const shadow = mainStub({ why: "main-fails", id: "works" });
	const s = harness({ reads: MAIN_PATHS, mainCheck: shadow });
	assert.equal((await s.gate.check(await pushedSubject(s), 0)).outcome, "would-merge");
	assert.deepEqual(shadow.calls.asked, []);
	const broken = harness({ ...MAIN_MERGING, reads: MAIN_PATHS, mainCheck: { ...mainStub(null), holds: async () => { throw new Error("no Valkey"); } } });
	await assert.rejects(broken.gate.check(await pushedSubject(broken), 0), /no Valkey/, "unread is never clear: the step is tried again");
	assert.deepEqual(broken.merges, []);
});

test("a test of main is no run a grant covers", () => {
	assert.equal(gateSubjectOf({ ...cronJob, data: { ...cronJob.data, mainCheck: { head: SHA } } }, record()), null);
	assert.notEqual(gateSubjectOf(cronJob, record()), null);
});

// -- the parts of a set (issue #1319; with real gates and a real Valkey in work-set-start.integration.test.mjs) ----------

const TOGETHER = { on: { type: "label", any: ["pi:docs"] }, run: { ...CRON.run, repository: undefined, task: undefined, mergeGrant: { ...GRANT, from: ["label"], mode: "merge", together: true } } };
const setStub = (...answers) => {
	const calls = [];
	const next = (list) => (list.length > 1 ? list.shift() : list[0]);
	return { calls, look: async (change) => { calls.push(["look", change]); return next(answers); }, still: async () => { calls.push(["still"]); return calls.still ?? true; }, waits: async () => { calls.push(["waits"]); }, ended: async (_c, how) => { calls.push(["ended", how]); return calls.stops ?? null; } };
};
const labelled = async (h) => {
	const job = { id: "guid-1", data: { kind: "github", repo: "acme/web", flow: "tidy-docs", target: { type: "issue", number: 7, title: "t", body: "b" }, trigger: { matched: { index: 0, type: "label", label: "pi:docs" } } } };
	await h.gate.afterRun({ job, record: { ...record(), jobId: "guid-1", trigger: undefined } });
	return h.queued.shift().subject;
};
const setHarness = (over) => harness({ entries: [JSON.parse(JSON.stringify(TOGETHER))], access: { request: async () => {} }, ...over, reads: { ...MAIN_PATHS, ...over.reads } });
const named = (sets) => sets.calls.map(([call]) => call);

test("the stop is said before main, main before the rest of the set, and each asks nothing of what comes after it", async () => {
	const go = { go: true, id: "s", order: ["a", "b"] };
	const run = async (over, sets = setStub(go), main = mainStub(null)) => {
		const h = setHarness({ ...over, workSets: sets, mainCheck: main });
		return [await h.gate.check(await labelled(h), 0), named(sets), main.calls.asked.length, h];
	};
	const [stopped, sets1, main1] = await run({ stopped: true });
	assert.deepEqual([stopped.reason, sets1, main1], ["stop-switch", [], 0]);
	const [held, sets2] = await run({}, setStub(go), mainStub({ why: "main-fails", id: "works" }));
	assert.deepEqual([held.main, sets2], ["fails", []]);
	const [waits, sets3, main3, h3] = await run({}, setStub({ hold: "parts", id: "s", since: 1, waits: [{ ref: "github:acme/api#2", word: "checks" }] }));
	assert.deepEqual([waits.reason, sets3, main3], ["parts-not-ready", ["look", "ended"], 1], "since long ago, so it is left");
	assert.deepEqual(h3.recorded.at(-1).decision.facts.set, { word: "parts", waits: [{ ref: "github:acme/api#2", word: "checks" }] });
	const [merged, sets4] = await run({});
	assert.deepEqual([merged.outcome, sets4], ["merged", ["look", "still", "ended"]]);
	const [red, sets5] = await run({ reads: { checksStateOf: async () => ({ state: "failed", names: ["test"] }) } });
	assert.deepEqual([red.reason, sets5], ["checks-failed", []], "its own reason is said, and nothing is asked of the set");
});

test("a part that waits for its set waits for main no longer, and one that main holds is not ready for its set", async () => {
	const main = mainStub(null, { why: "main-fails", id: "works" });
	const sets = setStub({ hold: "turn", id: "s", next: "github:acme/api#2" });
	const h = setHarness({ workSets: sets, mainCheck: main });
	const subject = await labelled(h);
	assert.deepEqual(await h.gate.check(subject, 0), { outcome: "waiting", step: 0, set: "turn" });
	assert.deepEqual([main.calls.released, h.recorded.at(-1).decision.reason, sets.calls[0][1].jobId, sets.calls[0][1].merges], [["guid-1"], "parts-not-ready", mergeGateJobId("guid-1", "check-1"), true]);
	const next = h.queued.shift();
	assert.deepEqual([next.delayMs, next.subject.inSet], [MERGE_SET_LOOK_MS, true]);
	assert.equal((await h.gate.check(next.subject, 1)).main, "fails");
	assert.equal(named(sets).at(-1), "waits");
	assert.equal(h.recorded.at(-1).decision.facts.set, undefined);
});

test("a set that changed right before the merge holds it, and a set that can not be read is tried again", async () => {
	const sets = setStub({ go: true, id: "s", order: ["a"] });
	sets.calls.still = false;
	const h = setHarness({ workSets: sets, merged: { merged: false, reason: "stop-switch" } });
	assert.deepEqual(await h.gate.check(await labelled(h), 0), { outcome: "waiting", step: 0, set: "parts" });
	assert.equal(h.merges[0].stoppedNow, true);
	const broken = setHarness({ workSets: { ...setStub(null), look: async () => { throw new Error("no Valkey"); } } });
	await assert.rejects(broken.gate.check(await labelled(broken), 0), /no Valkey/);
	assert.deepEqual(broken.merges, []);
});

test("together is true or false, for issues alone, needs a version that knows it, and leaves the record of the class as it was", () => {
	const parse = (entry, version) => parseTriggersDocument(JSON.stringify({ ...(version && { version }), triggers: [entry] }), "t");
	const own = JSON.parse(JSON.stringify(TOGETHER));
	assert.equal(parse(own, 25).triggers[0].run.mergeGrant.together, true);
	const without = (together) => { const e = JSON.parse(JSON.stringify(TOGETHER)); if (together === undefined) delete e.run.mergeGrant.together; else e.run.mergeGrant.together = together; return e; };
	assert.equal(parse(without(false), 25).triggers[0].run.mergeGrant.together, undefined);
	assert.throws(() => parse(without("yes"), 25), /together must be true or false/);
	assert.throws(() => parse({ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, together: true } } }, 25), /together is not accepted on a cron trigger/);
	assert.equal(triggersFileVersionFor({ triggers: [own] }), 25);
	const [a, b] = [own, without(undefined)].map((e) => parse(e, 25).triggers[0]);
	assert.equal(grantRecordDigest(a), grantRecordDigest(b));
	assert.notEqual(mergeGrantDigest(a), mergeGrantDigest(b));
});
