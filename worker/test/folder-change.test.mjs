import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import * as realFsp from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { changeDigest, changeOfText, compareTrees, readChange } from "../src/folder-change.mjs";
import { readFolderTree } from "../src/folder-tree.mjs";
import { folderSite, git, put } from "./helpers/folder-site.mjs";

// Issue #1358, a task with no forge (DES-FOLDER-TASK): the copy a run works on and the change it leaves, over real folders and a real
// git. What the agent may leave is tried whole: a link, a hook, a submodule, a device, a huge one. Applying one is
// folder-apply.test.mjs'.

const ITEM = "local:ops#15";
const read = (root, path) => readFileSync(join(root, path), "utf8");
const site = folderSite;

test("the copy is the folder's last commit in a repository of its own, with no word of where it came from, and the folder is as it was", async () => {
	const w = site();
	put(w.folder, "index.html", "<h1>Mine</h1>\n");
	put(w.folder, "new.txt", "new\n");
	const before = git(w.folder, "status", "--porcelain");
	const run = await w.clone();
	assert.deepEqual([read(run.at, "index.html"), existsSync(join(run.at, "new.txt")), run.copied], ["<h1>Home</h1>\n", false, 0], "the last commit, and nothing the person has not committed");
	assert.deepEqual([git(run.at, "rev-parse", "HEAD"), git(run.at, "symbolic-ref", "--short", "HEAD"), git(run.at, "status", "--porcelain"), git(run.at, "remote")], [w.sha, "pi/ops-15", "", ""]);
	const told = readdirSync(join(run.at, ".git"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && readFileSync(join(e.parentPath, e.name)).includes("folder-task-"));
	assert.deepEqual(told, [], "no path of this machine");
	assert.equal(git(w.folder, "status", "--porcelain"), before);
});

test("uncommitted work comes along where it was asked for: what is changed, new and gone, not what is ignored, and no link", async () => {
	const w = site();
	put(w.folder, "index.html", "<h1>Mine</h1>\n");
	put(w.folder, "deep/er/new.txt", "new\n");
	put(w.folder, "dist/out.js", "built\n");
	put(w.folder, "secret.local", "no\n");
	mkdirSync(join(w.folder, ".git/info"), { recursive: true });
	writeFileSync(join(w.folder, ".git/info/exclude"), "*.local\n");
	chmodSync(join(w.folder, "run.sh"), 0o755);
	rmSync(join(w.folder, "img/a.txt"));
	symlinkSync("/etc/hosts", join(w.folder, "hosts"));
	mkdirSync(join(w.folder, "other"));
	git(join(w.folder, "other"), "init", "-q");
	put(w.folder, "other/theirs.txt", "x\n");
	const run = await w.clone({ uncommitted: true });
	assert.deepEqual([read(run.at, "index.html"), read(run.at, "deep/er/new.txt"), existsSync(join(run.at, "img/a.txt")), (statSync(join(run.at, "run.sh")).mode & 0o111) !== 0], ["<h1>Mine</h1>\n", "new\n", false, true]);
	for (const not of ["dist", "secret.local", "hosts", "other/theirs.txt"]) assert.equal(existsSync(join(run.at, not)), false, not);
	assert.equal(run.copied, 4);
	// What it starts from is the folder as it is, so a run that does nothing has changed nothing.
	assert.deepEqual(await w.keep(run), { none: true });
});

test("a folder someone writes in while it is copied, or that gets another commit, is refused and not half copied", async () => {
	const w = site();
	put(w.folder, "notes.txt", "one\n");
	const path = join(w.folder, "notes.txt");
	const fs = { ...realFsp, open: async (...args) => {
		const handle = await realFsp.open(...args);
		if (args[0] !== path) return handle;
		const close = handle.close.bind(handle);
		handle.close = async () => { await close(); writeFileSync(path, "two\n"); };
		return handle;
	} };
	assert.deepEqual(await w.clone({ uncommitted: true, fs }), { refused: "folder-copy-unsettled", at: join(w.root, "job-1/workspace"), job: join(w.root, "job-1") });
	assert.equal((await w.clone({ sha: "a".repeat(40) })).refused, "folder-copy-unsettled", "the instructions were read at another commit");
});

test("a config, a filter, a hook or a monitor of the folder runs nothing on the host", async () => {
	const w = site();
	const bad = join(w.root, "ran");
	const script = join(w.root, "bad.sh");
	put(w.root, "bad.sh", `#!/bin/sh\ntouch ${bad}\ncat\n`, 0o755);
	for (const [key, value] of [["filter.x.clean", script], ["filter.x.smudge", script], ["filter.x.process", script], ["core.fsmonitor", script], ["diff.external", script], ["diff.x.textconv", script], ["core.pager", script], ["uploadpack.packObjectsHook", script], ["core.sshCommand", script], ["gpg.program", script], ["core.hooksPath", w.root], ["alias.status", `!${script}`]]) git(w.folder, "config", key, value);
	put(w.folder, ".gitattributes", "* filter=x diff=x\n");
	put(w.root, "post-checkout", `#!/bin/sh\ntouch ${bad}\n`, 0o755);
	put(w.folder, "index.html", "<h1>Mine</h1>\n");
	const run = await w.clone({ uncommitted: true });
	put(run.at, "index.html", "<h1>Pi</h1>\n");
	// And nothing of the copy's, which is the agent's to write.
	for (const [key, value] of [["filter.x.clean", script], ["core.fsmonitor", script], ["diff.external", script], ["core.hooksPath", w.root]]) git(run.at, "config", key, value);
	const { change } = await w.keep(run);
	assert.deepEqual([change.files, change.list, existsSync(bad)], [1, [{ path: "index.html", how: "changed" }], false]);
});

test("what a run did is named file by file: new, changed, gone and made to run, text or not, and never what is ignored", async () => {
	const w = site();
	const run = await w.clone();
	put(run.at, "index.html", "<h1>Home</h1>\n<p>Hello</p>\n");
	put(run.at, "about/us.html", "us\n");
	put(run.at, "logo.bin", Buffer.from([0, 1, 2, 255]));
	put(run.at, "dist/out.js", "built\n");
	rmSync(join(run.at, "img/a.txt"));
	chmodSync(join(run.at, "run.sh"), 0o755);
	const { change } = await w.keep(run);
	assert.deepEqual([change.state, change.files, change.added, change.removed, change.blocked], ["waiting", 5, 2, 1, []]);
	assert.deepEqual(change.list, [{ path: "about/us.html", how: "added" }, { path: "img/a.txt", how: "deleted" }, { path: "index.html", how: "changed" }, { path: "logo.bin", how: "added" }, { path: "run.sh", how: "mode" }]);
	const kept = await readChange(w.store, ITEM);
	assert.deepEqual([kept.digest, kept.files.length, kept.blocked], [change.digest, 5, []]);
	assert.equal(readdirSync(join(kept.dir, "files")).length, 3, "each new content once, and none for what is gone");
	const view = JSON.parse(readFileSync(join(kept.dir, "view.json"), "utf8")).files;
	const of = (path) => view.find((f) => f.path === path);
	assert.deepEqual(of("index.html").lines, [["at", "@@ -1 +1,2 @@"], ["same", "<h1>Home</h1>"], ["add", "<p>Hello</p>"]]);
	assert.deepEqual([of("logo.bin").binary, of("logo.bin").now, of("run.sh").exec, of("img/a.txt").lines.length], [true, 4, true, 2]);
	assert.ok(readdirSync(w.store).every((name) => name === "ops-15"), "nothing half made is left");
});

test("what a line hides is shown: a direction mark, a zero width space and a control character by their numbers", async () => {
	const w = site();
	const run = await w.clone();
	put(run.at, "index.html", "if (a‮) {​\u0007\n");
	put(run.at, "na‮me.txt", "x\n");
	await w.keep(run);
	const view = JSON.parse(readFileSync(join(w.store, "ops-15/view.json"), "utf8")).files;
	assert.ok(view.find((f) => f.path === "index.html").lines.some(([, text]) => text === "if (a\\u{202e}) {\\u{200b}\\u{7}"));
	assert.ok(view.some((f) => f.path === "na\\u{202e}me.txt"));
});

test("what no folder should get holds the change back, named: a link, one in a file's place, a repository inside it, a hook, a device, two names that are one", async () => {
	const blockedBy = async (leave, files) => {
		const w = site(files);
		const run = await w.clone();
		put(run.at, "index.html", "<h1>Pi</h1>\n");
		leave(run.at, w);
		const got = await w.keep(run);
		return got.change?.blocked ?? got;
	};
	assert.deepEqual(await blockedBy((at) => symlinkSync("/etc/passwd", join(at, "pw"))), [{ path: "pw", why: "link" }]);
	assert.deepEqual(await blockedBy((at) => { rmSync(join(at, "img"), { recursive: true }); symlinkSync("/etc", join(at, "img")); }), [{ path: "img", why: "link" }], "a folder made a link: what it leads to is read by nobody");
	assert.deepEqual(await blockedBy((at) => { mkdirSync(join(at, "lib")); git(join(at, "lib"), "init", "-q"); put(at, "lib/x.js", "x\n"); put(at, "lib/.git/hooks/pre-commit", "#!/bin/sh\n", 0o755); }), [{ path: "lib", why: "git" }, { path: "lib/x.js", why: "git" }]);
	assert.deepEqual(await blockedBy((at) => put(at, "a/.GIT/config", "x")).then((b) => b.map((x) => x.why)), ["git"]);
	assert.deepEqual(await blockedBy((at) => execFileSync("mkfifo", [join(at, "pipe")])), [{ path: "pipe", why: "special" }]);
	assert.deepEqual(await blockedBy((at) => put(at, "bad\nname", "x")).then((b) => b.map((x) => x.why)), ["name"]);
	// The copy's own git directory is the run's to do with as it likes, and is no part of the change.
	assert.deepEqual(await blockedBy((at) => { put(at, ".git/hooks/post-checkout", "#!/bin/sh\n", 0o755); git(at, "config", "core.fsmonitor", "x"); }), []);
	const link = (at) => ({ kind: "link", to: at });
	const file = (sha256) => ({ kind: "file", sha256, size: 1, exec: false });
	assert.deepEqual(compareTrees(new Map(), new Map([["A.txt", file("a")], ["a.txt", file("b")]])).blocked.map((b) => b.why), ["case", "case"]);
	assert.deepEqual(compareTrees(new Map([["l", link("x")]]), new Map()).blocked, [{ path: "l", why: "link" }], "a link of the folder's taken away");
	assert.deepEqual(compareTrees(new Map([["sub/x", file("a")]]), new Map([["sub/x", file("b")], ["sub/y", file("c")]]), { gitlinks: ["sub"] }).blocked, [{ path: "sub/x", why: "git" }, { path: "sub/y", why: "git" }], "a submodule's files are its own");
	for (const path of ["../x", "/etc/x", "a//b", "a/../b", ".git/hooks/x", "a/.git/config", "x/.Git/y", "g‌it/../x"]) assert.deepEqual(compareTrees(new Map(), new Map([[path, file("a")]])).files, [], path);
});

test("what is too much to apply is kept as far as it goes, to look at and to go on from, and what is not is named: too many files, one that is huge, and all of them together", async () => {
	const w = site();
	const run = await w.clone();
	for (let i = 0; i < 30; i += 1) put(run.at, `many/${String(i).padStart(2, "0")}.txt`, `x ${i}\n`);
	const { change } = await w.keep(run, { limits: { files: 20, fileBytes: 1e6, bytes: 1e6 } });
	assert.deepEqual([change.files, change.blocked], [30, [{ path: ".", why: "too-many" }, ...Array.from({ length: 10 }, (_, i) => ({ path: `many/${i + 20}.txt`, why: "too-many" }))]], "and each that is not kept is named");
	const kept = await readChange(w.store, ITEM);
	assert.deepEqual([kept.files.length, kept.digest, existsSync(join(kept.dir, "files", kept.files[19].now.sha256))], [20, change.digest, true]);
	// Another run on top of it starts with what there is, and is not refused for what there is not.
	const on = await w.clone({ onto: w.store });
	assert.deepEqual([on.refused, readdirSync(join(on.at, "many")).length, on.without], [undefined, 20, 0]);

	const one = await w.clone();
	put(one.at, "big.bin", Buffer.alloc(5000));
	put(one.at, "small.txt", "s\n");
	const big = await w.keep(one, { limits: { files: 20, fileBytes: 4000, bytes: 1e6 } });
	assert.deepEqual([big.change.files, big.change.blocked], [2, [{ path: "big.bin", why: "too-large" }]]);
	const view = JSON.parse(read(w.store, "ops-15/view.json"));
	assert.deepEqual(view.files.map((f) => [f.path, f.now, f.unkept === true, f.lines?.length ?? null]), [["big.bin", 5000, true, null], ["small.txt", 2, false, 2]]);
	const again = await w.clone({ onto: w.store });
	assert.deepEqual([again.refused, again.without, existsSync(join(again.at, "big.bin")), read(again.at, "small.txt")], [undefined, 1, false, "s\n"]);

	const all = await w.clone();
	for (const name of ["a", "b", "c"]) put(all.at, `${name}.bin`, Buffer.alloc(1500, name));
	assert.deepEqual((await w.keep(all, { limits: { files: 20, fileBytes: 4000, bytes: 3200 } })).change.blocked, [{ path: "c.bin", why: "too-large" }]);
});

test("a run that is paid for keeps its change whatever it built beside it, whatever a file is called, and however much text it took away", async () => {
	const w = site();
	for (let i = 0; i < 70; i += 1) put(w.folder, `old/${i}.txt`, `${`line of ${i}\n`.repeat(100_000)}`.slice(0, 1_000_000));
	git(w.folder, "add", "-A");
	git(w.folder, "commit", "-q", "-m", "old");
	const run = await w.clone();
	put(run.at, ".gitignore", "dist/\nnode_modules/\n*.log\n");
	// What is ignored is neither counted nor read: more files and more bytes than a tree may have, and a name nobody could.
	for (let i = 0; i < 400; i += 1) put(run.at, `node_modules/p${i}/index.js`, "x".repeat(200));
	put(run.at, "packages/a/node_modules/b/index.js", "x\n");
	put(run.at, ":(x)y.log", "ignored\n");
	put(run.at, ":(x)y", "a name that means something to git\n");
	put(run.at, "packages/a/index.js", "a\n");
	rmSync(join(run.at, "old"), { recursive: true });
	const { change } = await w.keep(run, { tree: { files: 200, bytes: 50_000 } });
	assert.deepEqual([change.files, change.blocked, change.list.filter((f) => f.how !== "deleted").map((f) => f.path)], [73, [], [".gitignore", ":(x)y", "packages/a/index.js"]]);
	// Seventy megabytes of text went: what is past the compared part says that it was cut, and nothing is lost of the change itself.
	const view = JSON.parse(read(w.store, "ops-15/view.json"));
	const gone = view.files.filter((f) => f.how === "deleted");
	assert.ok(gone.every((f) => f.lines.length > 0 || f.cut === true), "none says that it is empty");
	assert.equal((await readChange(w.store, ITEM)).files.length, 73);
	// And a tree that is too much for all that is ignored is said, not lost in silence.
	const much = await w.clone();
	for (let i = 0; i < 30; i += 1) put(much.at, `many/${i}.txt`, "x\n");
	put(much.at, "index.html", "<h1>One line</h1>\n");
	rmSync(join(much.at, "run.sh"));
	const names = await w.keep(much, { tree: { files: 20, bytes: 1e9 } });
	assert.deepEqual([names.change.blocked, names.change.list], [[{ path: ".", why: "too-many" }], [{ path: "index.html", how: "changed" }, { path: "run.sh", how: "deleted" }]], "what became of the person's own files is kept all the same");
	assert.equal(read((await readChange(w.store, ITEM)).dir, `files/${(await readChange(w.store, ITEM)).files[0].now.sha256}`), "<h1>One line</h1>\n");
	// A tracked file in a folder that is ignored since is the folder's own.
	const t = site();
	put(t.folder, "dist/keep.js", "1\n");
	git(t.folder, "add", "-f", "dist/keep.js");
	git(t.folder, "commit", "-q", "-m", "kept");
	const own = await t.clone();
	put(own.at, "dist/keep.js", "2\n");
	put(own.at, "dist/other.js", "left out\n");
	assert.deepEqual((await t.keep(own)).change.list, [{ path: "dist/keep.js", how: "changed" }]);
});

test("one huge file that nothing ignores costs neither the edit beside it nor the time to read it; the person's own files go before new ones, and the smallest first", async () => {
	const w = site({ "index.html": "<h1>Home</h1>\n", "notes.txt": "n\n", "data.csv": `${"1,2,3\n".repeat(400)}` });
	const run = await w.clone();
	const huge = (path, bytes) => { put(run.at, path, ""); truncateSync(join(run.at, path), bytes); };
	// Larger than any disk here: reading one of them would never end.
	huge("out.bin", 2 ** 42);
	huge("notes.txt", 2 ** 41);
	put(run.at, "index.html", "<h1>One line</h1>\n");
	put(run.at, "data.csv", `${"1,2,4\n".repeat(400)}`);
	const { change } = await w.keep(run);
	assert.deepEqual([change.files, change.blocked.sort((a, b) => (a.path < b.path ? -1 : 1))], [4, [{ path: "notes.txt", why: "too-large" }, { path: "out.bin", why: "too-large" }]]);
	const kept = await readChange(w.store, ITEM);
	const held = (path) => { const f = kept.files.find((x) => x.path === path); return f.now.sha256 === null ? null : read(kept.dir, `files/${f.now.sha256}`); };
	assert.deepEqual([held("index.html"), held("data.csv").slice(0, 6), held("out.bin"), held("notes.txt")], ["<h1>One line</h1>\n", "1,2,4\n", null, null]);
	const view = JSON.parse(read(w.store, "ops-15/view.json"));
	assert.deepEqual(view.files.map((f) => [f.path, f.unkept === true, f.lines?.length > 0]), [["data.csv", false, true], ["index.html", false, true], ["notes.txt", true, false], ["out.bin", true, false]]);
	// It is shown and gone on from, and never applied: a digest that is none is no file's.
	assert.equal(changeOfText(JSON.stringify({ v: 1, item: ITEM, n: 1, digest: change.digest, files: kept.files, blocked: [] })), null, "without its word for why it does not read");
	const again = await w.clone({ onto: w.store });
	assert.deepEqual([again.refused, again.without, read(again.at, "index.html"), read(again.at, "notes.txt"), existsSync(join(again.at, "out.bin"))], [undefined, 2, "<h1>One line</h1>\n", "n\n", false]);
	// With room for three files and few bytes: theirs first, then the smaller of the new ones.
	const few = await w.clone();
	for (const [path, size] of [["a-new.bin", 300], ["b-new.txt", 10], ["c-new.txt", 5]]) put(few.at, path, "x".repeat(size));
	put(few.at, "index.html", `<h1>${"y".repeat(600)}</h1>\n`);
	const some = await w.keep(few, { limits: { files: 3, fileBytes: 4000, bytes: 1000 } });
	assert.deepEqual([some.change.blocked, (await readChange(w.store, ITEM)).files.map((f) => f.path)], [[{ path: ".", why: "too-many" }, { path: "a-new.bin", why: "too-many" }], ["b-new.txt", "c-new.txt", "index.html"]]);
});

test("another run goes on from the change, and what it leaves is against the folder, whole", async () => {
	const w = site();
	const one = await w.clone();
	put(one.at, "index.html", "<h1>One</h1>\n");
	put(one.at, "extra.txt", "extra\n");
	rmSync(join(one.at, "img/a.txt"));
	await w.keep(one);
	const two = await w.clone({ onto: w.store });
	assert.deepEqual([read(two.at, "index.html"), read(two.at, "extra.txt"), existsSync(join(two.at, "img/a.txt"))], ["<h1>One</h1>\n", "extra\n", false]);
	rmSync(join(two.at, "extra.txt"));
	const { change } = await w.keep(two);
	assert.deepEqual(change.list, [{ path: "img/a.txt", how: "deleted" }, { path: "index.html", how: "changed" }]);
	// The folder moved under it: the change is not put on something else.
	put(w.folder, "index.html", "<h1>Person</h1>\n");
	git(w.folder, "commit", "-aqm", "two");
	assert.deepEqual((await w.clone({ onto: w.store })).refused, "folder-change-misfit");
	assert.equal((await w.clone()).refused, undefined);
});

test("a kept change is read back through its own rules, and one that was written over is none", async () => {
	const w = site();
	const run = await w.clone();
	put(run.at, "index.html", "<h1>Pi</h1>\n");
	await w.keep(run);
	const at = join(w.store, "ops-15/change.json");
	const text = readFileSync(at, "utf8");
	assert.ok(changeOfText(text));
	const doc = JSON.parse(text);
	const other = (files) => JSON.stringify({ ...doc, files, digest: changeDigest(files) });
	for (const path of ["../../.ssh/authorized_keys", "/etc/passwd", ".git/config", "a/.git/hooks/x"]) assert.equal(changeOfText(other([{ ...doc.files[0], path }])), null, path);
	assert.equal(changeOfText(JSON.stringify({ ...doc, files: [{ ...doc.files[0], path: "b.html" }] })), null, "its digest names every file");
	for (const bad of ["", "{", "[]", JSON.stringify({ ...doc, v: 2 }), other([{ ...doc.files[0], how: "renamed" }]), other([{ ...doc.files[0], was: null }])]) assert.equal(changeOfText(bad), null);
	// A link in its place is not followed.
	renameSync(at, join(w.root, "moved.json"));
	symlinkSync(join(w.root, "moved.json"), at);
	assert.equal(await readChange(w.store, ITEM), null);
	assert.ok(lstatSync(at).isSymbolicLink());
});

test("the same tree read twice is the same, whatever its times", async () => {
	const w = site();
	const [a, b] = [await readFolderTree(w.folder), await readFolderTree(w.folder)];
	assert.deepEqual([...a.entries], [...b.entries]);
	assert.deepEqual(await readFolderTree(w.folder, { limits: { files: 2, bytes: 1e9 } }), { over: "too-many" });
	assert.deepEqual(await readFolderTree(w.folder, { limits: { files: 100, bytes: 3 } }), { over: "too-large" });
});
