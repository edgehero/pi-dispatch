import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { OBJECT_ALTERED, makeCommitGit } from "../src/git-hardening.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// What a pinned commit names, in git's own words: the same answers as git's, in both of its formats.

const ENV = { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (dir, args, input) => execFileSync("git", ["-C", dir, ...args], { env: ENV, input, stdio: ["pipe", "pipe", "ignore"] });

function repository(format) {
	const dir = tempDir(`pd-commit-reads-${format}-`);
	git(dir, ["init", "-q", `--object-format=${format}`]);
	const put = (path, text, mode) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); if (mode) chmodSync(join(dir, path), mode); };
	put("README.md", "read me\n");
	put(".pi/APPEND_SYSTEM.md", "be kind\n");
	put(".pi/skills/fix/SKILL.md", "---\nai-trigger: allow\n---\nfix it\n");
	put(".pi/skills/fix/scripts/run.sh", "true\n", 0o755);
	put(".pi/skills/fix/a name with spaces \u00e9.md", "x\n");
	put(".pi/skills/empty.md", "");
	put(".pi/agents/reviewer.md", "---\nname: reviewer\ndescription: reads\n---\nread\n");
	put("AGENTS.md", "rules\n");
	put(".agents/skills/one/SKILL.md", "one\n");
	symlinkSync("../README.md", join(dir, ".pi/link.md"));
	git(dir, ["add", "-A"]);
	git(dir, ["update-index", "--add", "--cacheinfo", `160000,${"ab".repeat(format === "sha1" ? 20 : 32)},.pi/module`]);
	git(dir, ["commit", "-q", "-m", "one"]);
	return { dir, sha: git(dir, ["rev-parse", "HEAD"]).toString().trim() };
}

const ASKED = (sha) => [
	["ls-tree", "-z", sha], ["ls-tree", "-r", "-z", sha], ["ls-tree", "-r", "-l", "-z", sha, ".pi/"], ["ls-tree", "-r", "-l", "-z", sha, ".pi/APPEND_SYSTEM.md", ".pi/skills/"],
	["ls-tree", "-z", sha, ".pi/skills/fix/SKILL.md"], ["ls-tree", "-z", sha, ".pi/skills/none/SKILL.md"], ["ls-tree", "-z", sha, "README.md/SKILL.md"], ["ls-tree", "-z", sha, "--", ".pi/"], ["ls-tree", "-z", sha, "--", ".pi"],
	["ls-tree", "-r", "-z", sha, "--", ".pi"], ["ls-tree", "-r", "-z", sha, "--", ".pi/agents"], ["ls-tree", "-r", "-z", sha, "--", ".agents"], ["ls-tree", "-l", "-z", sha, "--", ".pi/"],
];

for (const format of ["sha1", "sha256"]) test(`the reads a job rests on answer as git does, in a ${format} repository, loose and packed`, async () => {
	const { dir, sha } = repository(format);
	assert.equal(sha.length, format === "sha1" ? 40 : 64);
	// Its environment is read at each call, so what the process has by then counts.
	const read = makeCommitGit();
	for (const state of ["loose", "packed"]) {
		if (state === "packed") git(dir, ["repack", "-q", "-a", "-d"]);
		for (const args of ASKED(sha)) assert.deepEqual(await read(dir, args), git(dir, args).toString("utf8"), `${state}: ${args.join(" ")}`);
		for (const record of git(dir, ["ls-tree", "-r", "-z", sha]).toString("utf8").split("\0").filter((r) => / blob /.test(r))) {
			const oid = record.split(/[ \t]/)[2];
			const bytes = await read(dir, ["cat-file", "blob", oid], { raw: true });
			assert.ok(Buffer.isBuffer(bytes) && bytes.equals(git(dir, ["cat-file", "blob", oid])), record);
		}
	}
	assert.equal(await read(dir, ["cat-file", "blob", git(dir, ["rev-parse", "HEAD:README.md"]).toString().trim()]), "read me\n", "text where no bytes are asked for");
});

test("a commit is asked by its whole id and by nothing else, a listing has its bound, and no other command is run", async () => {
	const { dir, sha } = repository("sha1");
	const read = makeCommitGit();
	for (const asked of ["HEAD", sha.slice(0, 12), "main", "--help", "--full-tree", sha.toUpperCase(), undefined, ""]) await assert.rejects(read(dir, ["ls-tree", "-z", asked]), (error) => error.code === 128 || error.code === 129, String(asked));
	for (const args of [["show", `${sha}:README.md`], ["cat-file", "-p", sha], ["cat-file", "tree", sha], ["ls-tree", sha], ["rev-parse", "HEAD"]]) await assert.rejects(read(dir, args), { code: 129 }, args.join(" "));
	// A tree is no commit, and a commit no file.
	const tree = git(dir, ["rev-parse", "HEAD^{tree}"]).toString().trim();
	await assert.rejects(read(dir, ["ls-tree", "-z", tree]), { code: OBJECT_ALTERED });
	await assert.rejects(read(dir, ["cat-file", "blob", sha]), { code: OBJECT_ALTERED });
	await assert.rejects(read(dir, ["ls-tree", "-r", "-z", sha], { maxBuffer: 64 }), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
	await assert.rejects(read(dir, ["cat-file", "blob", git(dir, ["rev-parse", "HEAD:README.md"]).toString().trim()], { maxBuffer: 3 }), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
});

/** An object of `dir`, as git keeps it: one no checkout or commit makes by itself. */
const store = (dir, type, content) => git(dir, ["hash-object", "-t", type, "-w", "--stdin", "--literally"], content).toString().trim();
const entry = (mode, name, oid) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, "hex")]);
const commitOf = (dir, tree) => store(dir, "commit", Buffer.from(`tree ${tree}\nauthor t <t@example.invalid> 1 +0000\ncommitter t <t@example.invalid> 1 +0000\n\nx\n`));
/** A commit whose skills are folders in folders, `levels` deep, each of them `wide` files and its next. */
function nested(levels, wide) {
	const { dir } = repository("sha1");
	const blob = store(dir, "blob", Buffer.from("x"));
	const one = entry("100644", "a", blob);
	const body = Buffer.alloc(one.length * wide);
	for (let i = 0; i < wide; i += 1) one.copy(body, i * one.length);
	let next = store(dir, "tree", entry("100644", "z", blob));
	for (let i = 0; i < levels; i += 1) next = store(dir, "tree", Buffer.concat([entry("40000", "s", next), body]));
	return { dir, sha: commitOf(dir, store(dir, "tree", entry("40000", ".pi", store(dir, "tree", entry("40000", "skills", next))))) };
}

/**
 * A git that answers a reading from `objects` (id to `{ kind, bytes }`), each as `says` has it: { id, kind, size, bytes } for one that is
 * answered otherwise. It stands on the PATH, as any git does.
 */
function answering(objects, says = {}) {
	const bin = tempDir("pd-commit-reads-git-");
	const answers = Object.fromEntries(Object.entries(objects).map(([id, { kind, bytes }]) => { const is = { id, kind, bytes, ...says[id] }; return [id, { head: is.missing ? `${id} missing` : `${is.id} ${is.kind} ${is.size ?? is.bytes.length}`, bytes: is.missing ? null : is.bytes.toString("base64") }]; }));
	writeFileSync(join(bin, "answers.json"), JSON.stringify(answers));
	writeFileSync(join(bin, "git.mjs"), `import { readFileSync } from "node:fs"; import { createInterface } from "node:readline";
const answers = JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8")); const sizes = process.argv.some((arg) => arg.startsWith("--batch-check"));
for await (const id of createInterface({ input: process.stdin })) { const { head, bytes } = answers[id] ?? { head: id + " missing", bytes: null }; process.stdout.write(head + "\\n"); if (!sizes && bytes !== null) { process.stdout.write(Buffer.from(bytes, "base64")); process.stdout.write("\\n"); } }
`);
	writeFileSync(join(bin, "git"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "git.mjs")}" "$@"\n`, { mode: 0o755 });
	return makeCommitGit({ env: () => ({ PATH: `${bin}:${process.env.PATH}` }), timeoutMs: 20_000 });
}
/** One commit with one file in two folders, as objects alone, in either of git's formats. */
function small(format) {
	const objects = {};
	const add = (kind, bytes) => { const id = createHash(format).update(`${kind} ${bytes.length}\0`).update(bytes).digest("hex"); objects[id] = { kind, bytes }; return id; };
	const file = add("blob", Buffer.from("fix it\n"));
	const inner = add("tree", entry("100644", "SKILL.md", file));
	const outer = add("tree", entry("40000", "fix", inner));
	const commit = add("commit", Buffer.from(`tree ${outer}\n\nx\n`));
	return { objects, file, inner, outer, commit };
}

test("a reading answers what the commit names or it ends: whatever git answers in its place, at the commit, at a folder or at a file", { skip: process.platform === "win32" }, async () => {
	for (const format of ["sha1", "sha256"]) {
		const { objects, file, inner, outer, commit } = small(format);
		const read = (says) => answering(objects, says).reading("/", async (git2) => { const listed = await git2("/", ["ls-tree", "-r", "-l", "-z", commit]); return [listed, await git2("/", ["cat-file", "blob", file])]; });
		assert.deepEqual(await read(), [`100644 blob ${file}       7\tfix/SKILL.md\0`, "fix it\n"], format);
		for (const id of [commit, outer, inner, file]) {
			const { kind, bytes } = objects[id];
			const same = Buffer.from(bytes);
			same[same.length - 2] ^= 1;
			for (const [what, says, code] of [
				["other bytes", { bytes: same }, OBJECT_ALTERED],
				["another kind", { kind: kind === "blob" ? "tree" : "blob" }, OBJECT_ALTERED],
				["another kind, longer than any", { kind: kind === "blob" ? "tree" : "blob", size: 2 ** 40 }, OBJECT_ALTERED],
				["another one", { id: commit.replace(/^./, (c) => (c === "0" ? "1" : "0")) }, 128],
				["no length", { size: "x" }, 128],
				["none", { missing: true }, "GIT_OBJECT_MISSING"],
			]) {
				// The listing asks a file's length, so a missing one is said there in git's own word, and another object ends it.
				const listing = () => answering(objects, { [id]: says })("/", ["ls-tree", "-r", "-l", "-z", commit]);
				if (id === file && what === "none") { assert.match(await listing(), /BAD\tfix/); continue; }
				if (id === file && what.startsWith("another")) await assert.rejects(listing(), { code }, `${format}, the listing: ${what}`);
				await assert.rejects(read({ [id]: says }), { code }, `${format}, ${id === commit ? "the commit" : id === file ? "the file" : "a folder"}: ${what}`);
			}
		}
	}
});

test("a listing has a bound on what it goes through, by its length and by its folders, whatever its answer is allowed to be", async () => {
	const past = { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", message: /a listing goes through too much/ };
	const long = nested(3, 250_000);
	await assert.rejects(makeCommitGit()(long.dir, ["ls-tree", "-r", "-z", long.sha], { maxBuffer: 2 ** 30 }), past, "three folders of 7 MB");
	const { dir } = repository("sha1");
	const none = store(dir, "tree", Buffer.alloc(0));
	const sha = commitOf(dir, store(dir, "tree", Buffer.concat(Array.from({ length: 12_000 }, (_, i) => entry("40000", `d${i}`, none)))));
	await assert.rejects(makeCommitGit()(dir, ["ls-tree", "-r", "-z", sha], { maxBuffer: 2 ** 30 }), past, "12,000 folders with nothing in them");
});

test("a reading has one time for all it goes through, however many parts it has", async () => {
	const { dir, sha } = nested(150, 1);
	assert.equal((await makeCommitGit()(dir, ["ls-tree", "-r", "-z", sha])).split("\0").length, 152);
	await assert.rejects(makeCommitGit({ timeoutMs: 5 })(dir, ["ls-tree", "-r", "-z", sha]), { code: "ETIMEDOUT" });
});

test("a name no checkout could make is refused by that, and a listing that holds one is no listing", async () => {
	for (const name of ["a/b", "", ".", "..", ".git", ".GIT"]) {
		const { dir } = repository("sha1");
		const blob = store(dir, "blob", Buffer.from("x"));
		const sha = commitOf(dir, store(dir, "tree", Buffer.concat([entry("100644", "ok", blob), entry("100644", name, blob)])));
		await assert.rejects(makeCommitGit()(dir, ["ls-tree", "-z", sha]), { code: 128, message: /a name that is none/ }, JSON.stringify(name));
	}
});

test("a reading is one git, and one more for a listing's lengths, each at the folder that was named and told to look no further up", { skip: process.platform === "win32" }, async () => {
	const { dir, sha } = repository("sha1");
	const bin = tempDir("pd-commit-reads-bin-");
	const log = join(bin, "log");
	writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*|$GIT_CEILING_DIRECTORIES|$GIT_DIR" >> "${log}"\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
	const git2 = makeCommitGit({ env: () => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_DIR: "/somewhere/else" }) });
	await git2.reading(dir, async (read) => {
		const listed = (await read(dir, ["ls-tree", "-r", "-l", "-z", sha])).split("\0").filter((r) => / blob /.test(r)).map((r) => r.split(/[ \t]/)[2]);
		for (const oid of listed) await read(dir, ["cat-file", "blob", oid], { raw: true });
		assert.ok(listed.length > 6);
	});
	const started = readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("|"));
	assert.deepEqual(started.map(([args]) => args.split(" cat-file ")[1].split("=")[0]), ["--batch", "--batch-check"]);
	for (const [, ceiling, elsewhere] of started) assert.deepEqual([ceiling, elsewhere], [realpathSync.native(dirname(dir)), ""]);
});
