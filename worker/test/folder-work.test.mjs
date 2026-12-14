import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import * as image from "../../image/runner/src/repository-secrets.mjs";
import { lookAtFolder } from "../src/folder-look.mjs";
import { ownGit } from "../src/folder-change.mjs";
import { FOLDER_WORK_NAMED, workOf, workSaid, workSaidOf } from "../src/folder-work.mjs";
import * as own from "../src/repository-secrets.mjs";
import { folderSite, git, put } from "./helpers/folder-site.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1358 (REQ-FOLDER-TASK): what of a person's uncommitted work reaches a container, and what never does, whatever list of git's it is on
// and whatever its name; and the form says by name exactly what the copy then holds. Real folders and a real git.

/** A home of a person's own, with what git reads there, for as long as `fn` runs. */
async function atHome(files, fn) {
	const home = tempDir("folder-work-home-");
	for (const [path, text] of Object.entries(files)) put(home, path, text);
	const was = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
	process.env.HOME = home;
	delete process.env.XDG_CONFIG_HOME;
	delete process.env.GIT_CONFIG_GLOBAL;
	try {
		return await fn(home);
	} finally {
		for (const [key, value] of Object.entries(was)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
}
const said = async (w, folder = w.folder) => (await lookAtFolder(folder, { roots: [w.root], perHour: 3, scratchRoot: join(w.root, "look"), exact: true })).work;
const names = (list) => list.map((f) => f.path).sort();
/** What a copy with the uncommitted work in it holds, and what the form said of it: the same files. */
async function both(w, folder = w.folder) {
	const work = await said(w, folder);
	const run = await w.clone({ folder, sha: git(folder, "rev-parse", "HEAD"), uncommitted: true, work: work.digest });
	assert.equal(run.refused, undefined, run.refused);
	const there = readdirSync(run.at, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name).slice(run.at.length + 1)).filter((path) => !/^\.git\//.test(path)).sort();
	assert.equal(run.copied, work.count);
	for (const f of work.files) assert.equal(there.includes(f.path), f.gone !== true, f.path);
	for (const l of work.left.filter((x) => existsSync(join(folder, x.path)))) assert.equal(there.includes(l.path) && readFileSync(join(run.at, l.path), "utf8") === readFileSync(join(folder, l.path), "utf8"), false, `${l.path} stays`);
	return { work, there, at: run.at };
}

test("what a person's git leaves out stays out of the container, by every list git goes by: the folder's, its repository's, and their own", async () => {
	for (const [files, set] of [
		[{ ".config/git/ignore": "my-notes/\n*.secret\n" }, () => {}],
		[{ ".gitconfig": "[core]\n\texcludesFile = ~/leave-out\n", "leave-out": "my-notes/\n*.secret\n" }, () => {}],
		[{ elsewhere: "my-notes/\n*.secret\n" }, (w, home) => git(w.folder, "config", "core.excludesFile", join(home, "elsewhere"))],
		// A list a person keeps with their other settings, and links to.
		[{ "dotfiles/ignore": "my-notes/\n*.secret\n" }, (w, home) => { mkdirSync(join(home, ".config/git"), { recursive: true }); symlinkSync(join(home, "dotfiles/ignore"), join(home, ".config/git/ignore")); }],
	]) await atHome(files, async (home) => {
		const w = folderSite();
		set(w, home);
		writeFileSync(join(w.folder, ".git/info/exclude"), "only-here.txt\n!keep.secret\n");
		for (const path of ["my-notes/plan.md", "db.secret", "only-here.txt", "dist/out.js", "keep.secret", "work.txt"]) put(w.folder, path, `${path}\n`);
		const { work, there } = await both(w);
		assert.deepEqual([names(work.files), work.left], [["keep.secret", "work.txt"], []], "the repository's own list has the last word, as with git");
		for (const path of ["my-notes/plan.md", "db.secret", "only-here.txt", "dist/out.js"]) assert.ok(!there.includes(path), path);
	});
	// A linked worktree goes by its repository's list, and has no .git folder to look in.
	await atHome({}, async () => {
		const w = folderSite();
		writeFileSync(join(w.folder, ".git/info/exclude"), "only-here.txt\n");
		const tree = join(w.root, "linked");
		git(w.folder, "worktree", "add", "-q", tree, "-b", "other");
		put(tree, "only-here.txt", "no\n");
		put(tree, "work.txt", "yes\n");
		const { work, there } = await both(w, tree);
		assert.deepEqual([names(work.files), there.includes("only-here.txt")], [["work.txt"], false]);
	});
});

test("a list in the folder that is no file is no empty one either: the copy is not made, at once, and the form says it does not know", { timeout: 60_000, skip: spawnSync("mkfifo", ["--help"]).error ? "mkfifo is not available here" : false }, async () => {
	const w = folderSite();
	put(w.folder, "new.txt", "mine\n");
	renameSync(join(w.folder, ".gitignore"), join(w.root, "away"));
	execFileSync("mkfifo", [join(w.folder, ".gitignore")]);
	await assert.rejects(w.clone({ uncommitted: true, work: "0".repeat(64) }), { code: "uncommitted" });
	const look = await lookAtFolder(w.folder, { roots: [w.root], perHour: 1, scratchRoot: join(w.root, "look") });
	assert.deepEqual([look.git, look.work], ["ok", null]);
});

test("a list that is there and cannot be read is no empty list: nothing is copied, and the form says it does not know", async () => {
	for (const spoil of [(home) => chmodSync(join(home, "ignore"), 0), (home) => writeFileSync(join(home, "ignore"), "x\n".repeat(600_000)), (home) => { rmSync(join(home, "ignore")); mkdirSync(join(home, "ignore")); }]) {
		await atHome({ ignore: "*.secret\n" }, async (home) => {
			const w = folderSite();
			git(w.folder, "config", "core.excludesFile", join(home, "ignore"));
			put(w.folder, "db.secret", "no\n");
			spoil(home);
			if (process.getuid?.() === 0) return;
			assert.equal(await said(w), null);
			await assert.rejects(w.clone({ uncommitted: true }), /could not be listed/);
		});
	}
});

test("a list that begins with a byte order mark hides what it says from its first line on, and so does one whose capitals are another's, where the person's git takes them for one", async () => {
	await atHome({ ".config/git/ignore": "\uFEFFhome-first.txt\r\nhome-second.txt\r\n" }, async () => {
		const w = folderSite();
		writeFileSync(join(w.folder, ".git/info/exclude"), "\uFEFFfirst.txt\nsecond.txt\n");
		for (const path of ["first.txt", "second.txt", "home-first.txt", "home-second.txt", "work.txt"]) put(w.folder, path, "x\n");
		assert.deepEqual([names((await both(w)).work.files), git(w.folder, "status", "--porcelain", "-uall")], [["work.txt"], "?? work.txt"]);
	});
	await atHome({}, async () => {
		const w = folderSite({ "index.html": "h\n", ".gitignore": "Passwords.txt\n" });
		git(w.folder, "config", "core.ignoreCase", "true");
		put(w.folder, "passwords.txt", "hunter2\n");
		assert.equal(git(w.folder, "status", "--porcelain", "-uall"), "", "their git hides it");
		// This worker's own git as it is made on a disk that tells capitals apart, whatever the folder's does.
		const scratch = join(w.root, "apart");
		const own = await ownGit(join(scratch, "own"), { sha: w.sha });
		await own(["config", "core.ignoreCase", "false"]);
		await own(["fetch", "-q", "--no-write-fetch-head", pathToFileURL(w.folder).href, "+HEAD:refs/x/head"], { more: ["-c", "protocol.file.allow=always"] });
		assert.deepEqual(await workOf({ git: own, folder: w.folder, sha: w.sha, scratch }), { files: [], left: [] });
		assert.deepEqual((await both(w)).work.files, []);
	});
});

test("a file the person told git not to look at stays out with what they wrote in it, is named as that, and the copy has the committed one", async () => {
	await atHome({}, async () => {
		const w = folderSite({ "index.html": "h\n", "settings.php": "pass = none\n", "db.yml": "x\n", "gone.yml": "g\n", "quiet.txt": "q\n" });
		git(w.folder, "update-index", "--skip-worktree", "settings.php");
		git(w.folder, "update-index", "--assume-unchanged", "db.yml", "gone.yml", "quiet.txt");
		put(w.folder, "settings.php", "pass = hunter2\n");
		put(w.folder, "db.yml", "password: s3cret\n");
		rmSync(join(w.folder, "gone.yml"));
		put(w.folder, "index.html", "mine\n");
		const { work, at } = await both(w);
		assert.equal(git(w.folder, "status", "--porcelain"), "M index.html", "their git says nothing of the others");
		assert.deepEqual([names(work.files), work.left.sort((a, b) => (a.path < b.path ? -1 : 1))], [["index.html"], ["db.yml", "gone.yml", "settings.php"].map((path) => ({ path, why: "hidden", committed: true }))]);
		assert.deepEqual(["settings.php", "db.yml", "gone.yml"].map((path) => readFileSync(join(at, path), "utf8")), ["pass = none\n", "x\n", "g\n"]);
	});
});

test("what goes into the copy is what was shown, to the byte: a file that came, changed, went or may be run since is not taken, and nothing is", async () => {
	await atHome({}, async () => {
		const mine = { "draft.txt": "one\n", "deep/plan.md": "plan\n" };
		const start = () => { const w = folderSite({ "index.html": "h\n", "run.sh": "#!/bin/sh\n", ".gitignore": "dist/\n" }); for (const [path, text] of Object.entries(mine)) put(w.folder, path, text); rmSync(join(w.folder, "run.sh")); return w; };
		for (const [what, change, same] of [
			["a new file", (f) => put(f, "passwords to move.txt", "hunter2\n")],
			["other bytes of the same length and time", (f) => { const at = join(f, "draft.txt"); const { atimeMs, mtimeMs } = statSync(at); writeFileSync(at, "two\n"); utimesSync(at, atimeMs / 1000, mtimeMs / 1000); }],
			["its run bit", (f) => chmodSync(join(f, "draft.txt"), 0o755)],
			["one that went", (f) => rmSync(join(f, "draft.txt"))],
			["a committed one, edited", (f) => put(f, "index.html", "mine\n")],
			["a deleted one that is there again", (f) => put(f, "run.sh", "#!/bin/sh\n")],
			["one that was to stay out, committed", (f) => { put(f, "id_rsa", "KEY, changed since\n"); git(f, "add", "-f", "id_rsa"); git(f, "commit", "-q", "-m", "two", "id_rsa"); }],
			["one that was to go along, committed as it was", (f) => { git(f, "add", "draft.txt"); git(f, "commit", "-q", "-m", "two", "draft.txt"); }],
			["another name for the same bytes", (f) => renameSync(join(f, "draft.txt"), join(f, "draft2.txt"))],
			["only its time", (f) => utimesSync(join(f, "draft.txt"), 1, 1), true],
			["one that git ignores", (f) => put(f, "dist/out.js", "x\n"), true],
			["one that holds secrets by its name", (f) => put(f, ".env", "KEY=mine\n"), true],
		]) {
			const w = start();
			const work = await said(w);
			change(w.folder);
			const run = await w.clone({ uncommitted: true, work: work.digest });
			assert.deepEqual([run.refused, run.copied], same ? [undefined, 3] : ["folder-work-changed", undefined], what);
		}
		// The digest is of all of it, not of the fifty names a form shows; and there is none where it is more than a copy takes.
		const w = start();
		for (let i = 0; i < FOLDER_WORK_NAMED + 3; i += 1) put(w.folder, `new/${String(i).padStart(3, "0")}.txt`, "x\n");
		const work = await said(w);
		put(w.folder, "new/052.txt", "y\n");
		assert.equal((await w.clone({ uncommitted: true, work: work.digest })).refused, "folder-work-changed");
		assert.deepEqual([workSaid({ files: [{ path: "a", size: 5 }], left: [] }, { files: 0, bytes: 9 }).digest, (await lookAtFolder(w.folder, { roots: [w.root], perHour: 3, scratchRoot: join(w.root, "look") })).work.digest], [undefined, undefined]);
	});
});

test("a file that holds secrets by its name stays out though nothing ignores it, and is named beside what goes along", async () => {
	await atHome({}, async () => {
		const w = folderSite({ "index.html": "h\n", ".env.example": "KEY=\n", ".env.local": "KEY=committed\n" });
		const SECRET = [".env", ".env.production", "prod.env", "certs/server.PEM", "id_ed25519", "deploy/credentials.json", ".npmrc", "store.p12", ".envrc", ".env-prod", "AuthKey.p8", "infra/terraform.tfvars", "terraform.tfstate"];
		for (const path of [...SECRET, "id_ed25519.pub", "keys.md", ".env.example"]) put(w.folder, path, `${path}, mine\n`);
		put(w.folder, ".env.local", "KEY=mine, not committed\n");
		const { work, at } = await both(w);
		assert.deepEqual(work.left.filter((l) => l.why === "secret").map((l) => l.path).sort(), [...SECRET, ".env.local"].sort());
		assert.deepEqual(work.left.filter((l) => l.committed).map((l) => l.path), [".env.local"], "the one the copy has as it was committed is said as that");
		assert.deepEqual(names(work.files), [".env.example", "id_ed25519.pub", "keys.md"]);
		assert.equal(readFileSync(join(at, ".env.local"), "utf8"), "KEY=committed\n", "what is committed is the repository's, and what they wrote over it is not in it");
		// One they deleted takes nothing along.
		rmSync(join(w.folder, ".env.local"));
		assert.deepEqual((await both(w)).work.files.find((f) => f.path === ".env.local"), { path: ".env.local", gone: true });
	});
	assert.deepEqual(own.SECRET_FILE_NAMES.map(String), image.SECRET_FILE_NAMES.map(String), "one list with what a draft's provider never gets");
	for (const path of [".env", "a/.env.example", "id_rsa.pub", "x/Credentials", "keys.txt"]) assert.equal(own.holdsSecretsByName(path), image.holdsSecretsByName(path), path);
});

test("what is no file to hand over is named and stays: a link, a repository inside, and a name in another spelling; a sparse checkout deletes nothing", async () => {
	await atHome({}, async () => {
		const w = folderSite({ "index.html": "h\n", "README.md": "r\n", "docs/one.md": "1\n", "src/a.js": "a\n" });
		symlinkSync("/etc/hosts", join(w.folder, "hosts"));
		mkdirSync(join(w.folder, "other"));
		git(join(w.folder, "other"), "init", "-q");
		put(w.folder, "other/theirs.txt", "x\n");
		const { work } = await both(w);
		assert.deepEqual(work.left.map((l) => [l.path, l.why]).sort(), [["hosts", "link"], ["other/", "git"]]);
		assert.deepEqual(work.files, []);
		// Their own rename in capitals, with more in it: where the disk takes both names for one file the copy would not have what they wrote, and says so.
		renameSync(join(w.folder, "README.md"), join(w.folder, "Readme.md"));
		writeFileSync(join(w.folder, "Readme.md"), "r, mine\n");
		const renamed = (await both(w)).work;
		const folds = existsSync(join(w.folder, "README.md"));
		if (folds) assert.deepEqual([renamed.files, renamed.left.filter((l) => l.why === "case").map((l) => l.path)], [[], ["README.md"]]);
		else assert.deepEqual(names(renamed.files), ["README.md", "Readme.md"]);

		const s = folderSite({ "index.html": "h\n", "docs/one.md": "1\n", "src/a.js": "a\n" });
		git(s.folder, "sparse-checkout", "set", "--no-cone", "/*", "!/docs/");
		assert.equal(existsSync(join(s.folder, "docs")), false);
		rmSync(join(s.folder, "src/a.js"));
		const sparse = await both(s);
		assert.deepEqual(sparse.work.files, [{ path: "src/a.js", gone: true }], "the one they deleted, and not the one that was never checked out");
		assert.ok(sparse.there.includes("docs/one.md"));
	});
});

test("past fifty names a form counts, a name never breaks its line, and an answer out of shape says nothing", async () => {
	await atHome({}, async () => {
		const w = folderSite();
		for (let i = 0; i < FOLDER_WORK_NAMED + 7; i += 1) put(w.folder, `new/${String(i).padStart(3, "0")}.txt`, "x\n");
		put(w.folder, "a‮b.txt", "x\n");
		const work = await said(w);
		assert.deepEqual([work.count, work.files.length, work.filesMore, work.over], [FOLDER_WORK_NAMED + 8, FOLDER_WORK_NAMED, 8, false]);
		assert.equal(work.files[0].path, "a\\u{202e}b.txt");
		assert.deepEqual(workSaidOf(JSON.parse(JSON.stringify(work))), work);
		for (const over of [{ count: -1 }, { files: [{ path: "a\nb" }] }, { files: [{}] }, { left: [{ path: "a", why: "sold" }] }, { files: null }]) assert.equal(workSaidOf({ ...work, ...over }), null, JSON.stringify(over));
		assert.equal(workSaidOf(null), null);
	});
});
