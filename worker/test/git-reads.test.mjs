import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gitDirty, localRepoProblem } from "../src/git-dirty.mjs";
import { gitFolderEnv, gitReadEnv } from "../src/git-hardening.mjs";
import { materializePiDir } from "../src/materialize.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { explainReason } from "../src/reason-catalog.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A git that only reads a repository answers from what that repository holds, and what it does not hold is missing.

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SOURCES = ["worker/src", "worker/bin", "admin/src", "receiver/src", "receiver/bin", "gateway/src", "image/runner", "deploy"];
function filesUnder(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name === "test" || entry.name === "dist") return [];
		const path = join(dir, entry.name);
		return entry.isDirectory() ? filesUnder(path) : /\.(?:mjs|cjs|js|ts)$/.test(entry.name) ? [path] : [];
	});
}

/** Every place in `source` that hands a process the word git as its program, each with the whole call it stands in. A value of a field (`icon: "git"`) is none. */
function gitCalls(source) {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
	return [...code.matchAll(/(?<![\w$]:\s*)(["'`])git\1\s*,\s*(?=\[|[A-Za-z_$])/g)].map((m) => {
		let open = m.index;
		for (let depth = 0; open > 0; open -= 1) { if (code[open] === ")") depth += 1; else if (code[open] === "(") { if (depth === 0) break; depth -= 1; } }
		let end = open;
		for (let depth = 0; end < code.length; end += 1) { if (code[end] === "(") depth += 1; else if (code[end] === ")") { depth -= 1; if (depth === 0) break; } }
		return code.slice(open, end + 1);
	});
}

/** Each place that takes its program from `gitProgram` (issues #1812, #1823): on a Mac git itself, elsewhere the word, so it hands a process a git as well. */
const foundGits = (source) => [...source.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\bgitProgram\(|= gitProgram\b(?!\()/g)].map(() => "gitProgram");

/** The gits that are no such read: each fetches, or works in a repository pi-dispatch just made, under an environment of its own. */
const OWN = {
	"worker/src/host-clone.mjs": "a clone: `hostCloneEnvironment`",
	"worker/src/repository-skills.mjs": "a scratch clone that fetches: `hostCloneEnvironment`",
	"worker/src/workspace-checkpoint.mjs": "the checkpoint store: `storeGitEnv`",
	"worker/src/canary-runtime.mjs": "a repository made for one replay, its configuration git's own and empty",
	"worker/src/folder-change.mjs": "repositories this host makes itself: `storeGitEnv`. A look's has the folder's own objects beside it, for a list a person reads; the copy makes that list over the commit as it was fetched, and where the two are not one it is not made",
	"worker/src/protected-patch.mjs": "a scratch repository that fetches the job's branch and pushes one commit: `hostCloneEnvironment`, `hardenedCloneArgs` and two minutes a command",
};

/** How each read is ended when it does not end itself: by its own limits, by doctor's two runners, or by the reading it is a part of. */
const ENDS = [/\bgitReadLimits\(/, /\.\.\.limits(?:\(\)|,| )/, /^worker\/src\/doctor\.mjs: \(spawn, "git"/, /^worker\/src\/git-hardening\.mjs: \("git"/];

test("every git that is started is one of the reads, with their flags, their environment and a time to end in, or one of the six that keep their own", () => {
	const own = {};
	const wrong = [];
	let reads = 0;
	for (const path of SOURCES.flatMap((dir) => filesUnder(join(ROOT, dir)))) {
		const file = relative(ROOT, path).split(sep).join("/");
		const source = readFileSync(path, "utf8");
		for (const call of [...gitCalls(source), ...foundGits(source)]) {
			if (Object.hasOwn(OWN, file)) own[file] = (own[file] ?? 0) + 1;
			else if (/\bgit(?:Read|Folder)Env\(/.test(call) && /\[\.\.\.GIT_READ_FLAGS,/.test(call) && ENDS.some((end) => end.test(`${file}: ${call}`))) reads += 1;
			else wrong.push(`${file}: ${call.replace(/\s+/g, " ").slice(0, 120)}`);
		}
	}
	assert.deepEqual(wrong, [], "a git that reads a folder or a workspace is given GIT_READ_FLAGS, gitReadEnv() or gitFolderEnv() and gitReadLimits() (git-hardening.mjs)");
	assert.deepEqual(own, Object.fromEntries(Object.keys(OWN).map((file) => [file, 1])), "one git each, and no other file keeps its own");
	// Each of these has a home folder of its own, so on a Mac the word git would add a line to Apple's list with every run (issue #1823).
	for (const file of Object.keys(OWN)) assert.equal(foundGits(readFileSync(join(ROOT, file), "utf8")).length, 1, `${file} runs the git that gitProgram() finds`);
	assert.equal(reads, 16, "the reads there are: a new one is counted here, so it is looked at");
	// The scan sees what it is meant to, in both spellings and over lines.
	for (const bare of ['exec("git", ["status"], { env })', "spawn('git', args)", 'spawn(win ? "git.exe" : "git", args)', 'exec(\n\t"git",\n\t[...GIT_READ_FLAGS, "-C", folder], { stdio })']) assert.equal(gitCalls(bare).filter((call) => !call.includes("gitReadEnv(")).length, 1, bare);
	assert.deepEqual(gitCalls('({ icon: "git", items })'), []);
	assert.equal(foundGits("/** `gitProgram()` */\nimport { gitProgram } from \"./git-program.mjs\";\nconst git = await gitProgram(path);").length, 1);
	assert.equal(foundGits("function run({ program: find = gitProgram }) {}").length, 1);
});

/**
 * Every file that asks git what a commit, a tree or a file holds: `ids` where it reads through `makeCommitGit`, since the answer decides
 * something about a job, else why git's own commands do.
 */
const OBJECT_READERS = {
	"worker/src/git-hardening.mjs": "ids",
	"worker/src/flow-gate.mjs": "ids",
	"worker/src/materialize.mjs": "ids",
	"worker/src/trust-paths.mjs": "ids",
	"worker/src/agent-snapshot.mjs": "ids",
	"worker/src/folder-kept.mjs": "ids",
	"worker/src/folder-clone.mjs": "the repository a folder task's copy was just fetched into, whose objects git itself named",
	"worker/src/folder-task-runtime.mjs": "the same repository, for lines a person reads, each file held to the digest it had at the start",
	"worker/src/folder-look.mjs": "names for a list a person reads; whether one of them may be started is the gate's to say",
	"worker/src/repository-skills.mjs": "a clone this worker just made, for a list a person reads",
	"worker/src/parts-draft-read.mjs": "the same clone, for the names of folders a person reads in a form before anything uses them",
	"worker/src/project-view-files.mjs": "the same clone, for how a page is drawn: a file there starts and allows nothing",
	"worker/src/council-runtime.mjs": "a clone this worker just made, for what a council reads",
	"worker/src/knowledge-git.mjs": "which blob id a path has, held against an id a person agreed to: it starts no job, and a folder whose objects were altered is one whose files could be changed as well",
	"worker/src/command-source.mjs": "ids",
	"worker/src/steps-draft-read.mjs": "a clone this worker just made, for the files a To do's steps name, handed to a run that only writes text for a person",
	"worker/src/commit-files.mjs": "the same of a job's commit, before its container starts, for a note a person reads before anything uses it",
	"worker/src/workspace-checkpoint.mjs": "the worker's own store, whose objects carry a digest of their own",
	"worker/src/protected-patch.mjs": "a scratch repository of this worker's own, whose objects git itself named as it fetched them; what is shown is rebuilt and compared with the blob it stands for",
	"worker/src/protected-apply.mjs": "the same scratch repository: a file's blob and mode on the branch, compared with the approved ones",
	"worker/src/doctor.mjs": "a warning a person reads",
	"admin/src/read-model.mjs": "a list a person reads; whether a flow may start another is the gate's to say",
};

test("who reads what a commit holds: where the answer decides something through the one reader, and a new reader says which it is", () => {
	const found = {};
	for (const path of SOURCES.flatMap((dir) => filesUnder(join(ROOT, dir)))) {
		const source = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
		if (/["'`](?:cat-file|ls-tree)["'`]/.test(source)) found[relative(ROOT, path).split(sep).join("/")] = /\bmakeCommitGit\(/.test(source) ? "ids" : "word";
	}
	assert.deepEqual(Object.keys(found).sort(), Object.keys(OBJECT_READERS).sort());
	for (const [file, by] of Object.entries(OBJECT_READERS)) assert.equal(found[file], by === "ids" ? "ids" : "word", file);
});

/**
 * The files that read, by its name there, something in a folder a job writes in, and how each is kept from what is no plain file. A new
 * one takes `readJobFile` (job-file.mjs), or says here why it need not. A file read by a name that was made before is not seen by this.
 */
const JOB_FILE_READS = {
	"worker/src/live-probes.mjs": "doctor's own probe, in a folder it just made",
	"worker/src/session-store.mjs": "a checkpoint's own copy in the worker's store, looked at first and held to what that saw",
};

test("who reads a file a job may have written: through the one reader that takes plain files of a length, or with its reason here", () => {
	const PLACE = /outbox|\.git\b|gitDir|dotGit|workspace|sessionDir|hostDir|WAIT_FILE|jobDir|artifactsDir|transcript/i;
	const plain = (source) => {
		const code = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
		return [...code.matchAll(/\b(?:readFileSync|readFile|createReadStream|openSync)\(/g)].map((m) => {
			let end = m.index + m[0].length - 1;
			for (let depth = 0; end < code.length; end += 1) { if (code[end] === "(") depth += 1; else if (code[end] === ")") { depth -= 1; if (depth === 0) break; } }
			return code.slice(m.index, end + 1);
		}).filter((call) => PLACE.test(call) && !/^openSync\([^]*,\s*["'](?:wx|w|a)["']/.test(call));
	};
	const found = new Set();
	for (const path of SOURCES.flatMap((dir) => filesUnder(join(ROOT, dir)))) if (plain(readFileSync(path, "utf8")).length > 0 && !path.startsWith(join(ROOT, "image"))) found.add(relative(ROOT, path).split(sep).join("/"));
	assert.deepEqual([...found].sort(), Object.keys(JOB_FILE_READS).sort());
	for (const bare of ['fs.readFileSync(join(prepared.outboxDir, "a"))', 'readFileSync(join(folder, ".git", "HEAD"), "utf8")', 'fs.openSync(join(workspace, name), "r")']) assert.equal(plain(bare).length, 1, bare);
	assert.equal(plain('readJobFile(join(outboxDir, "a"), { maxBytes: 1 })').length, 0);
});

test("the environment of a read is its own, beside the worker's", () => {
	const given = { PATH: "/bin", GIT_ALLOW_PROTOCOL: "https", GIT_NO_LAZY_FETCH: "0", GIT_NO_REPLACE_OBJECTS: "", OTHER: "kept" };
	const env = gitReadEnv(given);
	assert.deepEqual([env.PATH, env.OTHER, env.GIT_NO_LAZY_FETCH, env.GIT_NO_REPLACE_OBJECTS, env.GIT_ALLOC_LIMIT], ["/bin", "kept", "1", "1", String(256 * 1024 * 1024)]);
	assert.match(env.GIT_ALLOW_PROTOCOL, /^none-[0-9a-f]{32}$/);
	assert.equal(given.GIT_ALLOW_PROTOCOL, "https", "the one given is not written to");
	const other = execFileSync(process.execPath, ["--input-type=module", "-e", `import { gitReadEnv } from ${JSON.stringify(new URL("../src/git-hardening.mjs", import.meta.url).href)}; process.stdout.write(gitReadEnv({}).GIT_ALLOW_PROTOCOL);`], { encoding: "utf8" });
	assert.match(other, /^none-[0-9a-f]{32}$/);
	assert.notEqual(other, env.GIT_ALLOW_PROTOCOL);
});

// ---- an object the repository does not hold ------------------------------------------------------------------------------------

const git = (folder, ...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdio: ["ignore", "pipe", "pipe"] }).trim();
/** A repository with one skill, of which the object `missing` names is not there. */
function damaged(missing) {
	const folder = tempDir("git-reads-");
	git(folder, "init", "-q", "-b", "main");
	mkdirSync(join(folder, ".pi", "skills", "deploy"), { recursive: true });
	writeFileSync(join(folder, ".pi", "skills", "deploy", "SKILL.md"), "---\nname: deploy\nai-trigger: allow\n---\n# deploy\n");
	mkdirSync(join(folder, ".pi", "extensions"));
	writeFileSync(join(folder, ".pi", "extensions", "x.ts"), "export {}\n");
	writeFileSync(join(folder, "README.md"), "read me\n");
	git(folder, "add", ".");
	git(folder, "-c", "user.name=t", "-c", "user.email=t@t.t", "commit", "-qm", "one");
	const sha = git(folder, "rev-parse", "HEAD");
	if (missing !== null) {
		const oid = git(folder, "rev-parse", missing);
		renameSync(join(folder, ".git", "objects", oid.slice(0, 2), oid.slice(2)), join(tempDir("git-reads-kept-"), "object"));
	}
	return { folder, sha };
}

test("a local job whose repository does not hold an object of its commit is refused as an unreadable repository, whichever object it is", async () => {
	for (const missing of ["HEAD", "HEAD^{tree}", "HEAD:.pi", "HEAD:.pi/skills/deploy", "HEAD:.pi/skills/deploy/SKILL.md"]) {
		const { folder } = damaged(missing);
		const got = await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("git-reads-job-"), "job") });
		assert.deepEqual(got, { outcome: "policy", reason: "local-folder-unreadable-repo" }, missing);
	}
	const { folder, sha } = damaged(null);
	assert.equal((await prepareLocalWorkspace({ folder, task: "x", jobDir: join(tempDir("git-reads-job-"), "job") })).sha, sha, "a whole one is read");
	const job = join(tempDir("git-reads-job-"), "job");
	assert.deepEqual((await prepareLocalWorkspace({ folder, task: "x", jobDir: job })).materialised, ["pi/skills/deploy/SKILL.md"]);
	assert.match(readFileSync(join(job, "pi", "skills", "deploy", "SKILL.md"), "utf8"), /# deploy/);
	// What no job reads is not missed: the commit's other files, and one under `.pi/` that is no persona and no skill.
	for (const path of ["README.md", ".pi/extensions/x.ts"]) {
		const lacks = damaged(`HEAD:${path}`);
		assert.deepEqual((await prepareLocalWorkspace({ folder: lacks.folder, task: "x", jobDir: join(tempDir("git-reads-job-"), "job") })).materialised, ["pi/skills/deploy/SKILL.md"], path);
	}
	assert.match(explainReason("local-folder-unreadable-repo").next, /git sparse-checkout add \.pi/);
	// What git says of a file it does not hold is that, and not that the listing lost its sizes.
	const lost = damaged("HEAD:.pi/skills/deploy/SKILL.md");
	await assert.rejects(materializePiDir({ gitDir: lost.folder, sha: lost.sha, destDir: tempDir("git-reads-dest-") }), { code: "GIT_OBJECT_MISSING", message: /the repository does not hold blob 100644 [0-9a-f]{40}/ });
	assert.match(localRepoProblem(damaged("HEAD").folder), /is not a usable git repository: git could not read it\./);
	assert.equal(await gitDirty(damaged("HEAD^{tree}").folder), null);
});

test("a folder with a .git is read as its own repository and one without as a part of the one it lies in, by its name alone", () => {
	const { folder } = damaged(null);
	const real = realpathSync.native(folder);
	const above = { GIT_CEILING_DIRECTORIES: dirname(real) };
	const given = { PATH: "/bin", GIT_DIR: "/a", GIT_WORK_TREE: "/b", GIT_INDEX_FILE: "/c", GIT_OBJECT_DIRECTORY: "/d", GIT_ALTERNATE_OBJECT_DIRECTORIES: "/e", GIT_COMMON_DIR: "/f", OTHER: "kept" };
	const read = gitReadEnv({ PATH: "/bin", OTHER: "kept" });
	assert.deepEqual(gitFolderEnv(folder, given), { ...read, ...above });
	assert.deepEqual(gitFolderEnv(join(folder, ".pi"), given), read, "no repository of its own");
	if (process.platform !== "win32") {
		const link = join(tempDir("git-reads-link-"), "to");
		symlinkSync(folder, link);
		assert.deepEqual(gitFolderEnv(link, given), { ...read, ...above }, "where it is, and not where its name is");
	}
	// The reads that ask about the repository around a path, or about none: doctor's two questions about an ignored file and git's
	// version, and the dirty check's own scratch repository and its question which repository a folder is in. Every other one is of a folder.
	const around = {};
	for (const path of SOURCES.flatMap((dir) => filesUnder(join(ROOT, dir)))) for (const call of gitCalls(readFileSync(path, "utf8"))) if (/\bgitReadEnv\(/.test(call)) { const file = relative(ROOT, path).split(sep).join("/"); around[file] = (around[file] ?? 0) + 1; }
	assert.deepEqual(around, { "worker/src/doctor.mjs": 3, "worker/src/git-dirty.mjs": 2, "worker/src/git-hardening.mjs": 1 });
});
