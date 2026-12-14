import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gitDirty, localRepoProblem } from "../src/git-dirty.mjs";
import { gitReadEnv } from "../src/git-hardening.mjs";
import { materializePiDir } from "../src/materialize.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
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

/** The gits that are no such read: each fetches, or works in a repository pi-dispatch just made, under an environment of its own. */
const OWN = {
	"worker/src/host-clone.mjs": "a clone: `hostCloneEnvironment`",
	"worker/src/repository-skills.mjs": "a scratch clone that fetches: `hostCloneEnvironment`",
	"worker/src/workspace-checkpoint.mjs": "the checkpoint store: `storeGitEnv`",
	"worker/src/canary-runtime.mjs": "a repository made for one replay, its configuration git's own and empty",
};

test("every git that is started is one of the reads, with their flags and their environment, or one of the four that keep their own", () => {
	const own = {};
	const wrong = [];
	let reads = 0;
	for (const path of SOURCES.flatMap((dir) => filesUnder(join(ROOT, dir)))) {
		const file = relative(ROOT, path).split(sep).join("/");
		for (const call of gitCalls(readFileSync(path, "utf8"))) {
			if (Object.hasOwn(OWN, file)) own[file] = (own[file] ?? 0) + 1;
			else if (/\bgitReadEnv\(/.test(call) && (/\[\.\.\.GIT_READ_FLAGS,/.test(call) || /"git", hardened,/.test(call))) reads += 1;
			else wrong.push(`${file}: ${call.replace(/\s+/g, " ").slice(0, 120)}`);
		}
	}
	assert.deepEqual(wrong, [], "a git that reads a folder or a workspace is given GIT_READ_FLAGS and gitReadEnv() (git-hardening.mjs)");
	assert.deepEqual(own, Object.fromEntries(Object.keys(OWN).map((file) => [file, 1])), "one git each, and no other file keeps its own");
	assert.equal(reads, 17, "the reads there are: a new one is counted here, so it is looked at");
	// The scan sees what it is meant to, in both spellings and over lines.
	for (const bare of ['exec("git", ["status"], { env })', "spawn('git', args)", 'spawn(win ? "git.exe" : "git", args)', 'exec(\n\t"git",\n\t[...GIT_READ_FLAGS, "-C", folder], { stdio })']) assert.equal(gitCalls(bare).filter((call) => !call.includes("gitReadEnv(")).length, 1, bare);
	assert.deepEqual(gitCalls('({ icon: "git", items })'), []);
});

test("the environment of a read is its own, beside the worker's", () => {
	const given = { PATH: "/bin", GIT_ALLOW_PROTOCOL: "https", GIT_NO_LAZY_FETCH: "0", GIT_NO_REPLACE_OBJECTS: "", OTHER: "kept" };
	const env = gitReadEnv(given);
	assert.deepEqual([env.PATH, env.OTHER, env.GIT_NO_LAZY_FETCH, env.GIT_NO_REPLACE_OBJECTS], ["/bin", "kept", "1", "1"]);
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
	// What git says of a file it does not hold is that, and not that the listing lost its sizes.
	const lost = damaged("HEAD:.pi/skills/deploy/SKILL.md");
	await assert.rejects(materializePiDir({ gitDir: lost.folder, sha: lost.sha, destDir: tempDir("git-reads-dest-") }), { code: "GIT_OBJECT_MISSING", message: /the repository does not hold blob 100644 [0-9a-f]{40}/ });
	assert.match(localRepoProblem(damaged("HEAD").folder), /is not a usable git repository: git could not read it\./);
	assert.equal(gitDirty(damaged("HEAD^{tree}").folder), null);
});
