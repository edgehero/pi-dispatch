import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import * as realFs from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GIT_READ_FLAGS } from "../src/git-hardening.mjs";
import { PI_LIMITS } from "../src/materialize.mjs";
import { LOCAL_FOLDER_ESCAPED, LOCAL_FOLDER_HOLDS_ENVELOPE, LOCAL_FOLDER_NO_COMMIT, LOCAL_FOLDER_NOT_A_REPO, LOCAL_FOLDER_UNREADABLE_REPO, prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { readLocalWorkspaceIdentity } from "../src/local-workspace.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #504 part B: prepare resolves the folder (realpathSync.native) before anything else, so a fake `fs` that invents a
// folder at a path that does not exist must resolve it too. These fakes resolve every path to itself.
const asResolved = Object.assign((p) => p, { native: (p) => p });

function git(dir, args) {
	return execFileSync("git", ["-C", dir, ...args], {
		encoding: "utf8",
		env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
	});
}

/** A local git repo with a .pi/ persona and skill, plus a working-tree file to "edit". */
function localRepo() {
	const dir = tempDir("pi-local-");
	git(dir, ["init", "-q"]);
	git(dir, ["config", "core.autocrlf", "false"]);
	const blob = (c) => execFileSync("git", ["-C", dir, "hash-object", "-w", "--stdin"], { input: c, encoding: "utf8" }).trim();
	git(dir, ["update-index", "--add", "--cacheinfo", `100644,${blob("LOCAL-PERSONA-SENTINEL")},.pi/APPEND_SYSTEM.md`]);
	git(dir, [
		"update-index",
		"--add",
		"--cacheinfo",
		`100644,${blob("---\nname: tidy\ndescription: tidy up\n---\nsteps\n")},.pi/skills/tidy/SKILL.md`,
	]);
	// a hostile symlink object, to prove the local path is as safe as the GitHub path
	git(dir, ["update-index", "--add", "--cacheinfo", `120000,${blob("/etc/passwd")},.pi/EVIL.md`]);
	git(dir, ["commit", "-qm", "x"]);
	return dir;
}

test("prepares a local git folder: materialises .pi/ from HEAD, writes the task, folder is /workspace", async () => {
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	const result = await prepareLocalWorkspace({ folder, task: "please tidy the imports", jobDir });

	// Issue #504 part B: the RESOLVED folder, deliberately (on macOS a temp dir under /var is /private/var): the path the
	// container mounts is the one prepare judged, never the raw string a link could redirect afterwards.
	assert.equal(result.workspace, realFs.realpathSync.native(folder), "the folder itself is the workspace (edited in place), resolved");
	assert.equal(readFileSync(join(jobDir, "prompt.md"), "utf8"), "please tidy the imports");
	assert.equal(readFileSync(join(jobDir, "pi/APPEND_SYSTEM.md"), "utf8"), "LOCAL-PERSONA-SENTINEL");
	assert.ok(result.materialised.includes("pi/skills/tidy/SKILL.md"));
	// the symlink is NOT materialised -- the local path inherits the git materialiser's safety
	assert.ok(!result.materialised.some((p) => p.includes("EVIL")), "a hostile symlink must not materialise locally either");
});

test("a .pi/ over a materialiser cap refuses the local job, writing no prompt.md (issue #60)", async () => {
	// Driven with a real oversized blob rather than a fake, because prepareLocalWorkspace calls the
	// materialiser directly and has no seam for it. One file past maxFileBytes is the cheapest breach.
	const dir = tempDir("pi-local-big-");
	git(dir, ["init", "-q"]);
	git(dir, ["config", "core.autocrlf", "false"]);
	const blob = (c) => execFileSync("git", ["-C", dir, "hash-object", "-w", "--stdin"], { input: c, encoding: "utf8" }).trim();
	git(dir, ["update-index", "--add", "--cacheinfo", `100644,${blob("---\nname: tidy\n---\nsteps\n")},.pi/skills/tidy/SKILL.md`]);
	git(dir, ["update-index", "--add", "--cacheinfo", `100644,${blob("x".repeat(PI_LIMITS.maxFileBytes + 1))},.pi/skills/tidy/huge.md`]);
	git(dir, ["commit", "-qm", "x"]);

	const jobDir = tempDir("pi-job-");
	const result = await prepareLocalWorkspace({ folder: dir, task: "tidy", jobDir });

	assert.deepEqual(result, { outcome: "policy", reason: "pi-file-too-large" });
	assert.equal(existsSync(join(jobDir, "prompt.md")), false, "prompt.md was written despite the refusal");
	assert.equal(existsSync(join(jobDir, "event.json")), false, "event.json was written despite the refusal");
	assert.equal(existsSync(join(jobDir, "pi")), false, "a partial /job/pi was written despite the refusal");
});

test("creates a writable /outbox host dir and returns its path (the container's chain-request channel)", async () => {
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	const result = await prepareLocalWorkspace({ folder, task: "x", jobDir });
	assert.equal(result.outboxDir, join(jobDir, "outbox"), "outboxDir is <jobDir>/outbox");
	assert.ok(existsSync(result.outboxDir), "the outbox dir must exist on disk for the bind mount");
});

test("no GitHub anything: a local job needs no token, no repo, no network", async () => {
	// This test passing at all -- with no octokit, no token, no clone URL -- IS the assertion.
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	const result = await prepareLocalWorkspace({ folder, task: "x", jobDir });
	assert.ok(result.sha.match(/^[0-9a-f]{40}$/), "resolved HEAD locally, offline");
});

test("writes /job/event.json unconditionally: read-only, parseable, defaulting to the manual shape", async () => {
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	const result = await prepareLocalWorkspace({ folder, task: "x", jobDir });

	const path = join(jobDir, "event.json");
	assert.ok(existsSync(path), "event.json exists even when no event was passed");
	assert.equal(statSync(path).mode & 0o777, 0o444, "read-only, like prompt.md");

	const parsed = JSON.parse(readFileSync(path, "utf8"));
	assert.deepEqual(parsed, { source: "manual", folder: basename(folder), sha: result.sha }, "exactly the frozen manual shape");
	assert.deepEqual(Object.keys(parsed), ["source", "folder", "sha"], "frozen key order");
	assert.ok(parsed.sha.match(/^[0-9a-f]{40}$/), "sha is the resolved HEAD");
});

test("event.json carries the folder BASENAME only -- the full path (OS account name) never lands in /job", async () => {
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	await prepareLocalWorkspace({ folder, task: "x", jobDir });

	const bytes = readFileSync(join(jobDir, "event.json"), "utf8");
	assert.ok(!bytes.includes(folder), "the full tmp folder path must not appear in the file bytes");
	assert.ok(bytes.includes(basename(folder)), "the basename identifies the folder");
});

test("a cron-shaped event lands as the full frozen cron shape with nulls preserved", async () => {
	const folder = localRepo();
	const jobDir = tempDir("pi-job-");
	const trigger = { id: "nightly-tidy", pattern: "0 3 * * *" };
	const result = await prepareLocalWorkspace({
		folder,
		task: "x",
		jobDir,
		event: { source: "cron", trigger, scheduledFor: null, previousRunAt: null },
	});

	const parsed = JSON.parse(readFileSync(join(jobDir, "event.json"), "utf8"));
	assert.deepEqual(parsed, {
		source: "cron",
		trigger,
		folder: basename(folder),
		sha: result.sha,
		scheduledFor: null,
		previousRunAt: null,
	});
	assert.deepEqual(
		Object.keys(parsed),
		["source", "trigger", "folder", "sha", "scheduledFor", "previousRunAt"],
		"frozen key order for the cron shape",
	);
});

test("event-local input rebuilds the forge provenance instead of copying event text (#911)", async () => {
	const folder = localRepo();
	const jobDir = tempDir("event-local-");
	const untrusted = "ATTACKER-TEXT";
	const result = await prepareLocalWorkspace({ folder, task: "/reconcile", jobDir, event: { source: "forge", forge: "github", trigger: { id: "reconcile", body: untrusted }, title: untrusted, label: untrusted, number: 3 } });
	assert.deepEqual(JSON.parse(readFileSync(join(jobDir, "event.json"), "utf8")), { source: "forge", trigger: { id: "reconcile" }, forge: "github", folder: basename(folder), sha: result.sha });
	assert.equal(readFileSync(join(jobDir, "prompt.md"), "utf8"), "/reconcile");
	for (const invalid of [{ source: "forge", forge: "github", trigger: { id: ["reconcile"] } }, { source: "forge", forge: "attacker", trigger: { id: "reconcile" } }]) {
		const refusedDir = join(tempDir("event-local-invalid-"), "job");
		assert.deepEqual(await prepareLocalWorkspace({ folder, task: "/reconcile", jobDir: refusedDir, event: invalid, git: () => assert.fail("invalid provenance reached git") }), { outcome: "policy", reason: "local-event-invalid" });
		assert.equal(existsSync(refusedDir), false);
	}
});

test("a workspace identity taken at pickup is rechecked before preparing or mounting (#911)", async () => {
	const folder = localRepo();
	const localWorkspace = readLocalWorkspaceIdentity(folder);
	const jobDir = tempDir("workspace-identity-");
	assert.equal((await prepareLocalWorkspace({ folder, task: "x", jobDir, localWorkspace })).workspace, localWorkspace.folder);
	const refusedDir = join(tempDir("workspace-changed-"), "job");
	assert.deepEqual(await prepareLocalWorkspace({ folder, task: "x", jobDir: refusedDir, localWorkspace: { ...localWorkspace, key: "local-workspace:0:0" }, git: () => assert.fail("git must not run after the directory changed") }), { outcome: "policy", reason: "local-folder-changed" });
	assert.equal(existsSync(refusedDir), false);
});

test("a non-git folder is refused by its own reason, RETURNED, before anything is written (#524)", async () => {
	// It was a config THROW, which the processor can only report as `config-refused` ("this deployment is
	// misconfigured"), about a folder `git init` fixes. Returned, it is a prepare-stage policy refusal like sha-gone.
	const plain = tempDir("pi-plain-");
	const jobDir = join(tempDir("j-"), "job");
	const result = await prepareLocalWorkspace({ folder: plain, task: "x", jobDir, git: async () => assert.fail("git ran on a folder with no .git") });
	assert.deepEqual(result, { outcome: "policy", reason: LOCAL_FOLDER_NOT_A_REPO });
	assert.equal(LOCAL_FOLDER_NOT_A_REPO, "local-folder-not-a-repo");
	assert.equal(existsSync(jobDir), false, "nothing is written for a refused folder");
});

test("a repository with no commit is refused by its own reason, RETURNED, writing nothing (#524)", async () => {
	// It used to escape `rev-parse HEAD` as an untagged throw: a failed job with no reason, behind the hint `git init`.
	const empty = tempDir("pi-empty-");
	git(empty, ["init", "-q"]);
	const jobDir = join(tempDir("j-"), "job");
	const result = await prepareLocalWorkspace({ folder: empty, task: "x", jobDir });
	assert.deepEqual(result, { outcome: "policy", reason: LOCAL_FOLDER_NO_COMMIT });
	assert.equal(LOCAL_FOLDER_NO_COMMIT, "local-folder-no-commit");
	assert.equal(existsSync(jobDir), false, "nothing is written for a refused folder");
});

test("git's exit codes decide only with the follow-ups: unborn is no-commit, any other 1 or 128 is unreadable-repo, anything else throws (#524)", async () => {
	const fs = { ...realFs, realpathSync: asResolved, statSync: () => ({ isDirectory: () => true }) };
	const code = (c) => Object.assign(new Error(`git failed: ${c}`), { code: c });
	// A scripted git: the answer per subcommand, so each branch of the decision is driven on its own.
	const scripted = (answers) => {
		const said = [];
		const git = async (_d, args) => {
			said.push(args);
			const key = args.join(" ");
			if (!(key in answers) || answers[key] === 0) return "deadbeef\n";
			throw code(answers[key]);
		};
		return { git, said };
	};
	const run = (git) => prepareLocalWorkspace({ folder: "/mnt/project", task: "x", jobDir: "/tmp/x", fs, git });
	const unborn = scripted({ "rev-parse --verify --quiet HEAD^{commit}": 1, "rev-parse --verify --quiet HEAD": 1, "symbolic-ref -q HEAD": 0 });
	assert.deepEqual(await run(unborn.git), { outcome: "policy", reason: LOCAL_FOLDER_NO_COMMIT });
	assert.deepEqual(unborn.said, [["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], ["rev-parse", "--verify", "--quiet", "HEAD"], ["symbolic-ref", "-q", "HEAD"]]);
	// HEAD names an object that is not a reachable commit: not "commit once".
	assert.deepEqual(await run(scripted({ "rev-parse --verify --quiet HEAD^{commit}": 1, "rev-parse --verify --quiet HEAD": 0 }).git), { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO });
	// A branch ref git cannot read: symbolic-ref fails (measured: 128 for a garbage ref and an EACCES refs/heads).
	assert.deepEqual(await run(scripted({ "rev-parse --verify --quiet HEAD^{commit}": 1, "rev-parse --verify --quiet HEAD": 1, "symbolic-ref -q HEAD": 128 }).git), { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO });
	assert.deepEqual(await run(scripted({ "rev-parse --verify --quiet HEAD^{commit}": 128 }).git), { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO });
	for (const c of [129, "ENOENT", undefined]) {
		await assert.rejects(() => run(scripted({ "rev-parse --verify --quiet HEAD^{commit}": c }).git), /git failed/, String(c));
	}
});

function committedRepo(prefix) {
	const dir = tempDir(prefix);
	git(dir, ["init", "-q"]);
	git(dir, ["commit", "-q", "--allow-empty", "-m", "x"]);
	return dir;
}
const asRoot = process.getuid?.() === 0 ? "root ignores file modes" : false;

test("a garbage branch ref and a missing commit object are unreadable-repo, never no-commit (PR #528 review, round 2)", async () => {
	for (const [label, content] of [["garbage", "zzzz-not-a-sha\n"], ["missing object", `${"1".repeat(40)}\n`]]) {
		const folder = committedRepo("pi-badref-");
		const branch = git(folder, ["symbolic-ref", "HEAD"]).trim();
		realFs.writeFileSync(join(folder, ".git", branch), content);
		const result = await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") });
		assert.deepEqual(result, { outcome: "policy", reason: "local-folder-unreadable-repo" }, label);
	}
});

test("an empty .git directory is unreadable-repo: git's 128 and nothing transient behind it (PR #528 review, round 2)", async () => {
	const folder = tempDir("pi-emptygit-");
	realFs.mkdirSync(join(folder, ".git"));
	assert.deepEqual(await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") }), { outcome: "policy", reason: "local-folder-unreadable-repo" });
});

test("an unreadable .git/HEAD is retried, never refused for good: git says 128 for it as for an empty .git (PR #528 review, round 2)", { skip: asRoot }, async () => {
	const folder = committedRepo("pi-eacces-");
	const head = join(folder, ".git", "HEAD");
	realFs.chmodSync(head, 0o000);
	try {
		await assert.rejects(
			() => prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") }),
			(e) => e.piDispatchRetry === true && /EACCES/.test(e.message) && !e.message.includes(folder),
		);
	} finally {
		realFs.chmodSync(head, 0o644);
	}
});

test("where the instructions do not read, a file of git's that the disk does not answer for now is retried too, and refused for good only where it does", async () => {
	const folder = committedRepo("pi-instructions-");
	realFs.mkdirSync(join(folder, ".pi", "skills", "deploy"), { recursive: true });
	realFs.writeFileSync(join(folder, ".pi", "skills", "deploy", "SKILL.md"), "---\nname: deploy\n---\n");
	git(folder, ["add", "."]);
	git(folder, ["commit", "-qm", "two"]);
	const oid = git(folder, ["rev-parse", "HEAD:.pi/skills/deploy/SKILL.md"]).trim();
	realFs.renameSync(join(folder, ".git", "objects", oid.slice(0, 2), oid.slice(2)), join(tempDir("j-"), "object"));
	assert.deepEqual(await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") }), { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO });
	// The disk answers while git is asked for HEAD, and not any more once the instructions did not read.
	let after = false;
	const fs = { ...realFs, mkdirSync: (...args) => { after = true; return realFs.mkdirSync(...args); }, openSync: (path, ...args) => { if (after && String(path).endsWith("HEAD")) throw Object.assign(new Error("EIO"), { code: "EIO" }); return realFs.openSync(path, ...args); } };
	await assert.rejects(prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job"), fs }), (e) => e.piDispatchRetry === true && /EIO/.test(e.message));
});

test("an unreadable refs/heads is retried too: git says exit 1 for it as for an unborn HEAD (PR #528 review, round 2)", { skip: asRoot }, async () => {
	const folder = committedRepo("pi-eaccesref-");
	const heads = join(folder, ".git", "refs", "heads");
	realFs.chmodSync(heads, 0o000);
	try {
		await assert.rejects(() => prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") }), (e) => e.piDispatchRetry === true);
	} finally {
		realFs.chmodSync(heads, 0o755);
	}
});

test("a .git git refuses (exit 128) is refused as local-folder-unreadable-repo, writing nothing (PR #528 review)", async () => {
	// A worktree whose gitdir is gone: `.git` is there, so the not-a-repo check passes, and git exits 128 on every
	// retry. It used to throw untagged, a failed job with no reason. Ownership (`safe.directory`) is the other
	// common 128; it is not built here because GIT_TEST_ASSUME_DIFFERENT_OWNER did not make git refuse on CI's runner.
	const folder = tempDir("pi-orphan-");
	realFs.writeFileSync(join(folder, ".git"), `gitdir: ${join(folder, "gone")}\n`);
	const jobDir = join(tempDir("j-"), "job");
	const result = await prepareLocalWorkspace({ folder, task: "x", jobDir });
	assert.deepEqual(result, { outcome: "policy", reason: "local-folder-unreadable-repo" });
	assert.equal(existsSync(jobDir), false, "nothing is written for a refused folder");
});

test("every determinate absence of .git is the not-a-repo refusal; the folder's own absence stays a config error (#524)", async () => {
	for (const code of ["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG"]) {
		const fs = {
			...realFs,
			realpathSync: asResolved,
			statSync: (p) => {
				if (String(p).endsWith(".git")) throw Object.assign(new Error(`${code}: simulated`), { code });
				return { isDirectory: () => true };
			},
		};
		const result = await prepareLocalWorkspace({ folder: "/mnt/project", task: "x", jobDir: "/tmp/x", fs });
		assert.deepEqual(result, { outcome: "policy", reason: "local-folder-not-a-repo" }, code);
	}
});

test("a missing folder is a clear config error", async () => {
	await assert.rejects(
		() => prepareLocalWorkspace({ folder: "/does/not/exist/anywhere", task: "x", jobDir: "/tmp/x" }),
		(e) => e.piDispatchConfig === true,
	);
});

test("a folder that cannot be STATTED is retryable, not 'does not exist'", async () => {
	// Issue #316. `existsSync` returns false for every stat error, not only ENOENT, so EACCES on a parent
	// directory, EIO on a failing disk and a hung or not-yet-mounted autofs path all reported "local folder
	// does not exist". Since #310 that verdict refunds the reserve, never retries the delivery, and posts a
	// public comment telling the issue author the operator's deployment is misconfigured, about a folder
	// that is right there.
	//
	// The `fs` seam exists because a chmod cannot express this: root ignores permissions, Windows differs,
	// and EIO has no filesystem you can build in a test at all.
	for (const code of ["EACCES", "EIO", "ETIMEDOUT", "ESTALE", "EMFILE", "EAGAIN"]) {
		const fs = { ...realFs, realpathSync: asResolved, statSync: () => { throw Object.assign(new Error(`${code}: simulated`), { code }); } };
		await assert.rejects(
			() => prepareLocalWorkspace({ folder: "/mnt/project", task: "x", jobDir: "/tmp/x", fs }),
			(e) => e.piDispatchRetry === true && e.piDispatchConfig === undefined,
			`${code} means the folder is out of reach, never that it is absent`,
		);
	}
});

test("ENOENT and ENOTDIR still refuse determinately, and still name which check failed", async () => {
	// The bound on the test above: absence is genuinely determinate, and the two messages must stay
	// distinguishable or an operator cannot tell "wrong path" from "not a git repository".
	// ELOOP and ENAMETOOLONG join absence: a symlink cycle and an over-long name resolve identically
	// forever, so retrying either is paying to be told so twice.
	for (const code of ["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG"]) {
		const fs = { ...realFs, realpathSync: asResolved, statSync: () => { throw Object.assign(new Error(`${code}: simulated`), { code }); } };
		await assert.rejects(
			() => prepareLocalWorkspace({ folder: "/mnt/project", task: "x", jobDir: "/tmp/x", fs }),
			(e) => e.piDispatchConfig === true && /local folder does not exist/.test(e.message),
			`${code} is absence`,
		);
	}
});

test("a transient fault on .git alone is retryable, and does not read as 'not a git repository'", async () => {
	// The second check has the same hazard as the first and a worse message: telling an operator their
	// repository is not a repository, because one stat of `.git` hit EACCES.
	const fs = {
		...realFs,
		realpathSync: asResolved,
		statSync: (p) => {
			if (String(p).endsWith(".git")) throw Object.assign(new Error("EACCES: simulated"), { code: "EACCES" });
			return { isDirectory: () => true };
		},
	};
	await assert.rejects(
		() => prepareLocalWorkspace({ folder: "/mnt/project", task: "x", jobDir: "/tmp/x", fs }),
		(e) => e.piDispatchRetry === true && !/not a git repository/.test(e.message),
	);
});

test("the transient-fault message carries the BASENAME, never the absolute path (issue #289)", async () => {
	// An InfraRetry survives retries and its message becomes the queue's failedReason and the job_failed
	// line -- and a full host path there carries an OS account name, buildRecord's own reason for
	// reducing folders to basenames. The FAILED panel section renders exactly this string.
	const fs = {
		...realFs,
		realpathSync: asResolved,
		statSync: () => {
			throw Object.assign(new Error("EIO: simulated"), { code: "EIO" });
		},
	};
	await assert.rejects(
		() => prepareLocalWorkspace({ folder: "/Users/some-account/secret-client-project", task: "x", jobDir: "/tmp/x", fs }),
		(e) => e.piDispatchRetry === true && e.message.includes("secret-client-project") && !e.message.includes("/Users/") && !e.message.includes("some-account"),
		"the basename is diagnostic; the account name above it is not the queue's to keep for 7 days",
	);
});

test("a worktree's .git is a FILE, and statSync accepts it exactly as existsSync did", async () => {
	// The reason this check uses `statSync` rather than a directory test: `.git` is a FILE in a worktree
	// and in a submodule, and both are ordinary things to point a local job at.
	const seen = [];
	const fs = {
		...realFs,
		realpathSync: asResolved,
		statSync: (p) => {
			seen.push(String(p));
			return { isDirectory: () => false, isFile: () => true };
		},
	};
	// Fails later, at the git call, which is past both existence checks: reaching that proves neither
	// refused, and reaching it is the whole assertion.
	await assert.rejects(
		() => prepareLocalWorkspace({ folder: "/mnt/wt", task: "x", jobDir: "/tmp/x", fs, git: async () => { throw new Error("past the checks"); } }),
		(e) => /past the checks/.test(e.message),
	);
	assert.deepEqual(seen, ["/mnt/wt", "/mnt/wt/.git", "/mnt/wt/.git"], "both paths are statted, in order, and a file is accepted; its own files are looked at once more before git is");
});

// ── The host-side git argv (issue #286's sweep) ─────────────────────────────────────────────────
//
// `prepare-local`'s own git was the one copy of seven missing `core.fsmonitor=false`. The existing tests
// here drive the REAL default git against a temp repo, so they exercise the flags and can never see them
// -- which is how the omission survived, and why the guard below reads SOURCE rather than behaviour.
test("prepare-local's host-side git spreads the shared hardening, not a copy of it", () => {
	// Asserted against the SOURCE, deliberately. `prepareLocalWorkspace` takes an injected `git` that
	// replaces `defaultGit` wholesale, so the flags are structurally invisible through the seam: a test
	// driving the seam and then asserting GIT_READ_FLAGS' own contents proves only that the constant is
	// what it is, and stays green with the fix reverted. That test was written first and it was hollow.
	const src = readFileSync(fileURLToPath(new URL("../src/prepare-local.mjs", import.meta.url)), "utf8");
	assert.match(src, /exec\("git", \[\.\.\.GIT_READ_FLAGS,/, "prepare-local must spread the shared constant into its git argv");
});

/**
 * EVERY host-side `git` invocation carries the hardening -- a COVERAGE scan, not a copy detector.
 *
 * The first version of this guard grepped for the flag names as quoted argv tokens, which finds a file
 * that spells them out and misses the two failure modes that actually happened. It could be evaded by
 * writing the same literals in single quotes -- verified, the original defect reinstated that way shipped
 * green -- and, worse, it was blind by construction to a site carrying NO flags at all. That is exactly
 * how `git-dirty.mjs` was missed: the census that found "seven sites" grepped for flags that were
 * PRESENT, and the one running `git status` on an agent-writable folder had none.
 *
 * So this enumerates the call sites instead and requires each argv to begin with the shared constant.
 * `receiver/` and `image/runner` are deliberately not scanned: neither invokes git at all, checked.
 */
test("every host-side git invocation begins with the shared hardening flags", () => {
	const offenders = [];
	for (const root of ["worker/src", "admin/src", "gateway/src"]) {
		const dir = fileURLToPath(new URL(`../../${root}`, import.meta.url));
		for (const name of readdirSync(dir)) {
			if (!/\.(mjs|ts)$/.test(name) || name === "git-hardening.mjs") continue;
			const src = readFileSync(join(dir, name), "utf8");
			// Both call shapes in the tree: `exec("git", [ ... ])` and `runCmd(spawn, "git", [ ... ])`.
			for (const m of src.matchAll(/["'`]git["'`],\s*\[([^\]]*)/g)) {
				const argv = m[1].trimStart();
				if (!argv.startsWith("...GIT_READ_FLAGS") && !argv.startsWith("...GIT_SAFE_CONFIG") && !argv.startsWith("...HARDEN_FLAGS") && !argv.startsWith("...STORE_GIT_FLAGS") && !argv.startsWith("...hardened")) {
					offenders.push(`${root}/${name}: git ${argv.split("\n")[0].trim().slice(0, 60)}`);
				}
			}
		}
	}
	assert.deepEqual(
		offenders,
		[],
		"every host-side git argv must start by spreading worker/src/git-hardening.mjs's constants -- a hostile repo config runs code on the HOST, outside any container, and `git status`/`check-ignore` really do invoke core.fsmonitor",
	);
});

// ── issue #504 part B: the folder is resolved at prepare, mounted resolved, and judged where it now lies ───────────────

test("a link below a run root swapped after the check is never followed out of the root: refused, and a link inside mounts its target (#504)", async () => {
	// Real files, real links: the swap is the thing under test. `root` is a run root, `inside` a repo in it, `outside` a
	// repo elsewhere (an operator's home, say). `root/link` is what dispatch_run was given while it pointed inside.
	const root = realFs.realpathSync.native(tempDir("pi-root-"));
	const inside = join(root, "proj");
	realFs.mkdirSync(inside);
	git(inside, ["init", "-q"]);
	git(inside, ["commit", "-q", "--allow-empty", "-m", "x"]);
	const outside = realFs.realpathSync.native(committedRepo("pi-outside-"));
	const link = join(root, "link");
	realFs.symlinkSync(inside, link);
	const jobPaths = { runRoots: [root], cronFolders: [] };

	const ok = await prepareLocalWorkspace({ folder: link, task: "x", jobDir: join(tempDir("j-"), "job"), jobPaths });
	assert.equal(ok.workspace, inside, "the RESOLVED folder is the workspace, so the mount is the folder that was judged");
	assert.notEqual(ok.workspace, link, "never the raw string a link could redirect later");

	// A job with the root mounted swaps the link to a folder outside every job path.
	realFs.unlinkSync(link);
	realFs.symlinkSync(outside, link);
	const jobDir = join(tempDir("j-"), "job");
	const swapped = await prepareLocalWorkspace({ folder: link, task: "x", jobDir, jobPaths });
	assert.deepEqual(swapped, { outcome: "policy", reason: LOCAL_FOLDER_ESCAPED });
	assert.equal(existsSync(jobDir), false, "refused before anything was written");

	// The same link named by an operator outside every job path is not held to them: nothing there is a job's.
	const own = await prepareLocalWorkspace({ folder: link, task: "x", jobDir: join(tempDir("j-"), "job"), jobPaths: { runRoots: [], cronFolders: [] } });
	assert.equal(own.workspace, outside);
});

test("a cron folder is a job path too: a link planted below it cannot carry a folder out of it (#504)", async () => {
	const cron = realFs.realpathSync.native(committedRepo("pi-cron-"));
	const outside = realFs.realpathSync.native(committedRepo("pi-outside-"));
	realFs.symlinkSync(outside, join(cron, "away"));
	const jobPaths = { runRoots: [], cronFolders: [cron] };
	assert.deepEqual(await prepareLocalWorkspace({ folder: join(cron, "away"), task: "x", jobDir: join(tempDir("j-"), "job"), jobPaths }), { outcome: "policy", reason: LOCAL_FOLDER_ESCAPED });
	// The cron folder itself, named as it is, resolves to itself.
	const self = await prepareLocalWorkspace({ folder: cron, task: "x", jobDir: join(tempDir("j-"), "job"), jobPaths });
	assert.equal(self.workspace, cron);
});

test("a folder that resolves to the envelope's folder or above it is refused, whatever it was called (#504)", async () => {
	const dir = realFs.realpathSync.native(committedRepo("pi-envdir-"));
	const envelopeFile = join(dir, "envelope.json");
	realFs.writeFileSync(envelopeFile, "{}");
	const elsewhere = realFs.realpathSync.native(tempDir("pi-elsewhere-"));
	realFs.symlinkSync(dir, join(elsewhere, "innocent"));
	assert.deepEqual(await prepareLocalWorkspace({ folder: join(elsewhere, "innocent"), task: "x", jobDir: join(tempDir("j-"), "job"), envelopeFile }), { outcome: "policy", reason: LOCAL_FOLDER_HOLDS_ENVELOPE });
	// A sibling folder is fine.
	const sibling = realFs.realpathSync.native(committedRepo("pi-sibling-"));
	const ok = await prepareLocalWorkspace({ folder: sibling, task: "x", jobDir: join(tempDir("j-"), "job"), envelopeFile });
	assert.equal(ok.workspace, sibling);
});

test("'named inside' is judged by identity: a case variant of a run root on a case-insensitive volume is still inside it (#504)", async (t) => {
	const root = realFs.realpathSync.native(tempDir("pi-caseroot-"));
	const upper = join(root.slice(0, root.lastIndexOf("/")), basename(root).toUpperCase());
	if (upper === root || !existsSync(upper)) return t.skip("this volume is case-sensitive, so the variant names another folder");
	const outside = realFs.realpathSync.native(committedRepo("pi-outside-"));
	realFs.symlinkSync(outside, join(root, "away"));
	const result = await prepareLocalWorkspace({ folder: join(upper, "away"), task: "x", jobDir: join(tempDir("j-"), "job"), jobPaths: { runRoots: [root], cronFolders: [] } });
	assert.deepEqual(result, { outcome: "policy", reason: LOCAL_FOLDER_ESCAPED });
});

test("a portfolio snapshot lands at /job/portfolio.json read-only beside event.json; a refusal writes nothing; null writes no file (#505)", async () => {
	const folder = localRepo();
	const body = '{\n  "version": 1\n}';
	const jobDir = tempDir("pi-job-");
	const written = await prepareLocalWorkspace({ folder, task: "plan", jobDir, event: { source: "cron", trigger: { id: "pm" } }, portfolio: async () => ({ body }) });
	assert.equal(written.portfolio, true, "prepare says it agreed: the collector requires it");
	const path = join(jobDir, "portfolio.json");
	assert.equal(readFileSync(path, "utf8"), body);
	assert.equal(statSync(path).mode & 0o777, 0o444);

	const refusedDir = join(tempDir("pi-job-parent-"), "job");
	const r = await prepareLocalWorkspace({ folder, task: "plan", jobDir: refusedDir, portfolio: async () => ({ outcome: "policy", reason: "portfolio-snapshot-oversize" }) });
	assert.deepEqual(r, { outcome: "policy", reason: "portfolio-snapshot-oversize" });
	assert.equal(existsSync(refusedDir), false, "refused before anything is written");

	const plainDir = tempDir("pi-job-");
	const plain = await prepareLocalWorkspace({ folder, task: "plan", jobDir: plainDir, portfolio: async () => null });
	assert.equal("portfolio" in plain, false, "no snapshot, no agreement");
	assert.equal(existsSync(join(plainDir, "portfolio.json")), false, "the live file no longer flags it: no snapshot");
	assert.ok(existsSync(join(plainDir, "event.json")));
	const unwired = tempDir("pi-job-");
	await prepareLocalWorkspace({ folder, task: "plan", jobDir: unwired });
	assert.deepEqual(readdirSync(unwired).sort(), readdirSync(plainDir).sort(), "no option, no difference");
});

test("a roadmap snapshot lands at /job/roadmap.json read-only beside event.json and prepare names its project; a refusal writes nothing (#1254)", async () => {
	const folder = localRepo();
	const body = '{"version":1,"project":"web"}';
	const jobDir = tempDir("pi-job-");
	const written = await prepareLocalWorkspace({ folder, task: "keep", jobDir, event: { source: "cron", trigger: { id: "roadmap-web" } }, roadmap: { project: "web", build: async () => ({ body }) } });
	assert.equal(written.roadmap, "web", "prepare says which project's snapshot it wrote: the collector requires it");
	const path = join(jobDir, "roadmap.json");
	assert.equal(readFileSync(path, "utf8"), body);
	assert.equal(statSync(path).mode & 0o777, 0o444);
	const refusedDir = join(tempDir("pi-job-parent-"), "job");
	const r = await prepareLocalWorkspace({ folder, task: "keep", jobDir: refusedDir, roadmap: { project: "web", build: async () => ({ outcome: "policy", reason: "roadmap-off" }) } });
	assert.deepEqual(r, { outcome: "policy", reason: "roadmap-off" });
	assert.equal(existsSync(refusedDir), false, "refused before anything is written");
	const plainDir = tempDir("pi-job-");
	const plain = await prepareLocalWorkspace({ folder, task: "keep", jobDir: plainDir });
	assert.equal("roadmap" in plain, false);
	assert.equal(existsSync(join(plainDir, "roadmap.json")), false);
});

test("a folder whose HEAD, settings or branch is no plain file is refused for good before git is asked, and only a HEAD's first line counts", async () => {
	const folder = committedRepo("pi-plain-");
	const branch = git(folder, ["symbolic-ref", "HEAD"]).trim();
	const refused = { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO };
	for (const name of ["HEAD", "config", branch]) {
		const asked = [];
		const opened = new Map();
		const fs = { ...realFs, openSync: (path, ...args) => { const fd = realFs.openSync(path, ...args); opened.set(fd, String(path)); return fd; }, fstatSync: (fd, ...args) => (opened.get(fd) === join(realFs.realpathSync.native(folder), ".git", name) ? { isFile: () => false, size: 0 } : realFs.fstatSync(fd, ...args)) };
		assert.deepEqual(await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job"), fs, git: async (...args) => { asked.push(args); return "x"; } }), refused, name);
		assert.deepEqual(asked, [], `${name}: git was not asked`);
	}
	const opened = [];
	const sha = git(folder, ["rev-parse", "HEAD"]).trim();
	realFs.writeFileSync(join(folder, ".git", "HEAD"), `${sha}\nref: refs/heads/other\n`);
	await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job"), fs: { ...realFs, openSync: (path, ...args) => { opened.push(String(path)); return realFs.openSync(path, ...args); } } });
	assert.equal(opened.some((path) => path.endsWith("other")), false);
});

test("the repository a job's commit is read from is held to be the folder's own", () => {
	// The seam takes the place of the real git whole, so this is read in the source, as the hardening is above.
	const src = readFileSync(fileURLToPath(new URL("../src/prepare-local.mjs", import.meta.url)), "utf8");
	assert.match(src, /if \(git === defaultGit && !isOwnGitDir\(folder, \(await git\(folder, \["rev-parse", "--absolute-git-dir"\]\)\)[^\n]* return \{ outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO \};/);
});

test("a branch that git keeps in its packed ones is there, whatever empty folder git left at its place", async () => {
	const folder = committedRepo("pi-packed-");
	const sha = git(folder, ["rev-parse", "HEAD"]).trim();
	const branch = git(folder, ["symbolic-ref", "HEAD"]).trim();
	git(folder, ["pack-refs", "--all"]);
	realFs.mkdirSync(join(folder, ".git", branch));
	assert.equal(git(folder, ["status", "--porcelain"]), "", "git has nothing against it");
	assert.equal((await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job") })).sha, sha);
	// At the place of its settings or its HEAD it is no repository, and no git is asked.
	for (const name of ["config", "HEAD"]) {
		realFs.renameSync(join(folder, ".git", name), join(folder, ".git", `${name}-away`));
		realFs.mkdirSync(join(folder, ".git", name));
		let asked = 0;
		assert.deepEqual(await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("j-"), "job"), git: async () => { asked += 1; return ""; } }), { outcome: "policy", reason: LOCAL_FOLDER_UNREADABLE_REPO }, name);
		assert.equal(asked, 0, name);
	}
});
