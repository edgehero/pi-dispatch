import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as realFsp from "node:fs/promises";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { applyChange, clearJournal, lookAtChange, recover } from "../src/folder-apply.mjs";
import { changeDigest } from "../src/folder-change.mjs";
import { readFolderTree } from "../src/folder-tree.mjs";
import { came, folderSite, put, until, MASK } from "./helpers/folder-site.mjs";

// Issue #1358, a task with no forge (DES-FOLDER-TASK): its change goes into the person's own folder whole or not at all, over what pi
// found there and nothing else, and no path, link, hook or host that stops halfway makes it otherwise. Real folders throughout.

const ITEM = "local:ops#15";
const read = (root, path) => readFileSync(join(root, path), "utf8");
/** Every file of a folder with its bytes and its run bit, its git directory too. */
const all = async (folder) => [JSON.stringify([...(await readFolderTree(folder)).entries].sort()), readdirSync(join(folder, ".git"), { recursive: true }).sort().join()].join("\n");

/** A folder with a change waiting for it. */
async function waiting(edit, files) {
	const w = folderSite(files ?? { "index.html": "<h1>Home</h1>\n", "img/a.txt": "a\n", "run.sh": "#!/bin/sh\n", ".gitignore": "dist/\n", "swap.txt": "s\n", "docs/one.md": "1\n", "docs/deep/two.md": "2\n", "Case.md": "c\n" });
	const run = await w.clone();
	edit(run.at);
	const got = await w.keep(run);
	w.change = got.change;
	w.look = (over = {}) => lookAtChange({ root: w.store, item: ITEM, folder: w.folder, ...over });
	w.apply = async (over = {}) => came(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: (await w.look()).digest, ...over }));
	return w;
}
/** The files alone, to hold one folder beside another: git's own names in it are its commit's. */
const tree = async (folder) => (await all(folder)).split("\n")[0];
const EVERY = (at) => {
	put(at, "swap.txt/inner.txt", "a file that became a folder\n", undefined, rmSync(join(at, "swap.txt")));
	rmSync(join(at, "docs"), { recursive: true });
	put(at, "docs", "a folder that became a file\n");
	renameSync(join(at, "Case.md"), join(at, "case.md"));
	put(at, "index.html", "<h1>Pi</h1>\n");
	put(at, "about/us.html", "us\n");
	put(at, "bin/tool", "#!/bin/sh\n", 0o755);
	rmSync(join(at, "img/a.txt"));
	chmodSync(join(at, "run.sh"), 0o755);
};

test("a change goes in whole: new, changed, gone and made to run, each as pi left it, and nothing else of the folder is touched", async () => {
	const w = await waiting(EVERY);
	put(w.folder, "mine.txt", "not committed\n");
	const look = await w.look();
	assert.deepEqual([look.misfits, look.change.files.length], [[], 12]);
	assert.deepEqual(await w.apply(), { applied: true });
	assert.deepEqual([read(w.folder, "index.html"), read(w.folder, "about/us.html"), read(w.folder, "mine.txt"), existsSync(join(w.folder, "img"))], ["<h1>Pi</h1>\n", "us\n", "not committed\n", false], "and the folder it emptied is gone with it");
	assert.deepEqual([read(w.folder, "swap.txt/inner.txt"), read(w.folder, "docs"), readdirSync(w.folder).filter((name) => /^case/i.test(name))], ["a file that became a folder\n", "a folder that became a file\n", ["case.md"]]);
	assert.deepEqual(["bin/tool", "run.sh", "index.html"].map((p) => (statSync(join(w.folder, p)).mode & 0o111) !== 0), [true, true, false]);
	assert.equal(readdirSync(w.folder, { recursive: true }).some((name) => String(name).includes("pi-dispatch")), false, "nothing is left beside them");
	// Asked again, it is there already: nothing to write, and no harm.
	assert.deepEqual((await w.look()).misfits, []);
	const said = await recover({ root: w.store, item: ITEM });
	assert.deepEqual([said.applied, said.way, said.digest, said.done], [true, "apply", w.change.digest, undefined]);
	await clearJournal({ root: w.store, item: ITEM });
	assert.equal((await recover({ root: w.store, item: ITEM })).done, true, "a receipt stays, so a record that went back in time is put right");
});

test("a file the person changed since is never written over or mixed: it is named, and nothing of the change goes in", async () => {
	for (const [why, path, change] of [
		["changed", "index.html", (f) => put(f, "index.html", "<h1>Home</h1>\n<!-- mine -->\n")],
		["gone", "index.html", (f) => rmSync(join(f, "index.html"))],
		["there", "about/us.html", (f) => put(f, "about/us.html", "mine\n")],
		["there", "about/us.html", (f) => put(f, "about", "a file where its folder goes\n")],
		["changed", "img/a.txt", (f) => put(f, "img/a.txt", "a, changed\n")],
		["changed", "run.sh", (f) => put(f, "run.sh", "#!/bin/sh\necho mine\n")],
		["folder", "index.html", (f) => { rmSync(join(f, "index.html")); put(f, "index.html/x", "x\n"); }],
	]) {
		const w = await waiting(EVERY);
		const before = await w.look();
		change(w.folder);
		const then = await all(w.folder);
		const look = await w.look();
		assert.deepEqual(look.misfits, [{ path, why }], `${path} ${why}`);
		assert.notEqual(look.digest, before.digest, "another state of the folder is another look");
		for (const expected of [before.digest, look.digest]) assert.deepEqual(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected }), { stale: true, path });
		assert.equal(await all(w.folder), then);
	}
});

test("nothing goes through a link, into a repository inside the folder or out of it, whoever made them and when", async () => {
	const outside = (w) => { mkdirSync(join(w.root, "outside")); put(w.root, "outside/us.html", "theirs\n"); };
	for (const [why, make] of [
		["link", (w) => { outside(w); symlinkSync(join(w.root, "outside"), join(w.folder, "about")); }],
		["git", (w) => { mkdirSync(join(w.folder, "about")); execFileSync("git", ["init", "-q"], { cwd: join(w.folder, "about") }); }],
	]) {
		const w = await waiting((at) => put(at, "about/us.html", "us\n"));
		make(w);
		assert.deepEqual((await w.look()).misfits, [{ path: "about/us.html", why }]);
		assert.deepEqual(await w.apply(), { stale: true, path: "about/us.html" });
		if (why === "link") assert.equal(read(w.root, "outside/us.html"), "theirs\n");
	}
	const target = await waiting((at) => put(at, "index.html", "<h1>Pi</h1>\n"));
	put(target.root, "real.html", "<h1>Home</h1>\n");
	rmSync(join(target.folder, "index.html"));
	symlinkSync(join(target.root, "real.html"), join(target.folder, "index.html"));
	assert.deepEqual((await target.look()).misfits, [{ path: "index.html", why: "link" }], "the same bytes behind a link are not the file");
	// A folder swapped for a link between the look and the write: the write looks again.
	const raced = await waiting((at) => { put(at, "a.txt", "a\n"); put(at, "img/b.txt", "b\n"); });
	outside(raced);
	const then = await raced.look();
	const fs = { ...realFsp, rename: async (from, to) => { if (String(to).endsWith("journal.json") && existsSync(join(raced.folder, "img/a.txt"))) { rmSync(join(raced.folder, "img"), { recursive: true }); symlinkSync(join(raced.root, "outside"), join(raced.folder, "img")); } return realFsp.rename(from, to); } };
	const got = came(await applyChange({ umask: MASK, root: raced.store, item: ITEM, folder: raced.folder, expected: then.digest, fs }));
	assert.deepEqual(got, { undone: { why: "changed", path: "img/b.txt" } });
	assert.deepEqual([readdirSync(join(raced.root, "outside")), existsSync(join(raced.folder, "a.txt"))], [["us.html"], false], "and what had gone in before it is out again");
});

test("a change written by hand into the store leads nowhere: no way up, no root, no git directory, no digest but its own", async () => {
	const w = await waiting((at) => put(at, "index.html", "<h1>Pi</h1>\n"));
	const at = join(w.store, "ops-15/change.json");
	const doc = JSON.parse(readFileSync(at, "utf8"));
	const before = await all(w.folder);
	for (const path of ["../outside.txt", "/tmp/x", ".git/hooks/post-commit", "a/../../x", ".GIT/config", "img/../../x"]) {
		const files = [{ ...doc.files[0], path, how: "added", was: null }];
		writeFileSync(at, JSON.stringify({ ...doc, files, digest: changeDigest(files) }));
		assert.equal(await w.look(), null, path);
		assert.deepEqual(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: "0".repeat(64) }), { stale: true });
	}
	// And one whose kept content is not what it says.
	writeFileSync(at, JSON.stringify(doc));
	writeFileSync(join(w.store, "ops-15/files", doc.files[0].now.sha256), "something else\n");
	assert.deepEqual(await w.apply(), { undone: { why: "write-failed", path: "index.html" } });
	assert.equal(await all(w.folder), before);
});

test("a change that is held back is never written, whatever is confirmed", async () => {
	const w = await waiting((at) => { put(at, "index.html", "<h1>Pi</h1>\n"); symlinkSync("/etc/passwd", join(at, "pw")); });
	const before = await all(w.folder);
	assert.deepEqual([w.change.blocked, await w.apply()], [[{ path: "pw", why: "link" }], { stale: true }]);
	assert.equal(await all(w.folder), before);
});

test("a write that fails at any point puts every file back, and a host that stops at any point does so when it starts", async () => {
	// Every step that changes the disk, in the folder and in this host's store: how many there are, one that fails at each, and one that stops there.
	const CALLS = ["rename", "link", "chmod", "rm", "rmdir", "mkdir", "open"];
	const counting = (w, at, act) => {
		let n = 0;
		const touch = (name) => async (...args) => {
			if (name === "open" && !/^[wa]/.test(String(args[1]))) return realFsp[name](...args);
			if ((n += 1) === at) await act(name, args);
			return realFsp[name](...args);
		};
		return { fs: { ...realFsp, ...Object.fromEntries(CALLS.map((name) => [name, touch(name)])) }, count: () => n };
	};
	const whole = await waiting(EVERY);
	const counted = counting(whole, -1, () => {});
	assert.equal((await whole.apply({ fs: counted.fs })).applied, true);
	assert.ok(counted.count() >= 40, String(counted.count()));
	const after = await tree(whole.folder);
	for (let at = 1; at <= counted.count(); at += 1) {
		const w = await waiting(EVERY);
		const before = await all(w.folder);
		// A disk that is full from here on fails this one call; putting it back needs no more room than there was.
		const broken = counting(w, at, () => { throw Object.assign(new Error("no room"), { code: "ENOSPC" }); });
		const got = await w.apply({ fs: broken.fs });
		if (got.stuck) assert.equal((await recover({ root: w.store, item: ITEM })).stuck, undefined, `call ${at}: tried again, it is put right`);
		const isIn = got.applied || (got.stuck && (await recover({ root: w.store, item: ITEM })).applied);
		assert.equal(isIn ? await tree(w.folder) : await all(w.folder), isIn ? after : before, `call ${at}: ${JSON.stringify(got)}`);
		// The same moment, with the machine gone instead: nothing after it runs.
		const s = await waiting(EVERY);
		const was = await all(s.folder);
		const stop = counting(s, at, () => new Promise(() => {}));
		const hung = s.apply({ fs: stop.fs });
		await Promise.race([hung, new Promise((resolve) => { const t = setInterval(() => { if (stop.count() >= at) { clearInterval(t); setTimeout(resolve, 5); } }, 1); })]);
		const back = await recover({ root: s.store, item: ITEM });
		if (back?.applied === true) assert.equal(await tree(s.folder), after, `${at}: every file was in`);
		else {
			if (back !== null) assert.deepEqual(back.undone, { why: "host-stopped" }, `${at}: ${JSON.stringify(back)}`);
			assert.equal(await all(s.folder), was, `call ${at}: the folder is as it was`);
		}
		assert.deepEqual(await recover({ root: s.store, item: ITEM }), back, "and asked again it says the same");
	}
});

test("a file a person saves while it is being written is theirs, and stays so when the rest is put back", async () => {
	const w = await waiting((at) => { put(at, "a.txt", "a\n"); put(at, "index.html", "<h1>Pi</h1>\n"); put(at, "z.txt", "z\n"); });
	let done = false;
	const fs = { ...realFsp, link: async (from, to) => {
		if (String(to).endsWith("z.txt") && !done) {
			done = true;
			put(w.folder, "index.html", "<h1>Saved just now</h1>\n");
			put(w.folder, "z.txt", "mine\n");
		}
		return realFsp.link(from, to);
	} };
	const { left, ...got } = await w.apply({ fs });
	assert.deepEqual([got, left.files, left.paths, left.late], [{ undone: { why: "changed", path: "z.txt" } }, 1, ["index.html"], undefined], "what the file held before their save is kept, and named");
	assert.deepEqual([read(w.folder, "index.html"), read(w.folder, "z.txt"), existsSync(join(w.folder, "a.txt"))], ["<h1>Saved just now</h1>\n", "mine\n", false]);
});

test("a folder that pi made in a file's place goes when the file comes back: what the disk says is asked again, one that has something in it stays and the file is kept and named, and one that cannot go is no end of it", async () => {
	/** `f` a folder in the change, taken back since another file was saved in right before its turn. */
	const back = async (rmdir) => {
		const w = await waiting((at) => { rmSync(join(at, "f")); put(at, "f/in/deep.txt", "pi\n"); put(at, "z.txt", "pi\n"); }, { f: "f\n", "z.txt": "z\n" });
		w.fs = { ...realFsp,
			rename: async (from, to) => { if (String(from).endsWith("/z.txt")) put(w.folder, "z.txt", "saved just now\n"); return realFsp.rename(from, to); },
			rmdir: async (path) => { const code = rmdir(String(path), w); if (code) throw Object.assign(new Error(code), { code }); return realFsp.rmdir(path); } };
		return w;
	};
	for (const code of ["EIO", "EBUSY"]) for (const name of ["/f", "/f/in"]) {
		let once = false;
		const w = await back((path) => { if (!path.endsWith(name) || once) return null; once = true; return code; });
		assert.deepEqual([await w.apply({ fs: w.fs }), read(w.folder, "f"), read(w.folder, "z.txt")], [{ undone: { why: "changed", path: "z.txt" } }, "f\n", "saved just now\n"], `${code} ${name}`);
	}
	// A disk that goes on refusing: nothing is said to be back, and the next look makes it so.
	const broken = await back((path) => (path.endsWith("/f") ? "EIO" : null));
	assert.equal((await broken.apply({ fs: broken.fs })).stuck, true);
	assert.deepEqual([came(await recover({ root: broken.store, item: ITEM })), read(broken.folder, "f")], [{ undone: { why: "host-stopped" } }, "f\n"]);
	// Something was put in it: that is theirs, and so is what the file held.
	const full = await back((path, w) => { if (path.endsWith("/f/in")) put(w.folder, "f/mine.txt", "mine\n"); return null; });
	const { left, ...got } = await full.apply({ fs: full.fs });
	assert.deepEqual([got, left.paths, left.late, read(full.folder, "f/mine.txt"), read(join(full.store, ".kept/ops-15", left.id), "0")], [{ undone: { why: "changed", path: "z.txt" } }, ["f"], undefined, "mine\n", "f\n"]);
});

test("a file saved right before its turn is never written over, and a folder that becomes a link right then is never written through", async () => {
	const w = await waiting((at) => put(at, "index.html", "<h1>Pi</h1>\n"));
	let saved = 0;
	const saving = { ...realFsp, rename: async (from, to) => {
		// The moment every check is done and noted, and the first file comes next.
		const begins = String(to).endsWith("journal.json") && JSON.parse(readFileSync(from, "utf8")).touched.length > 0;
		await realFsp.rename(from, to);
		if (begins && (saved += 1) === 1) put(w.folder, "index.html", "<h1>Saved just now</h1>\n");
	} };
	assert.deepEqual(await w.apply({ fs: saving }), { undone: { why: "changed", path: "index.html" } });
	assert.equal(read(w.folder, "index.html"), "<h1>Saved just now</h1>\n");

	const l = await waiting((at) => put(at, "img/new.txt", "new\n"));
	const outside = join(l.root, "outside");
	mkdirSync(outside);
	const moving = { ...realFsp, realpath: async (path) => {
		if (path === join(l.folder, "img")) {
			await realFsp.rename(path, join(l.root, "img-was"));
			symlinkSync(outside, path);
		}
		return realFsp.realpath(path);
	} };
	assert.equal((await l.apply({ fs: moving })).applied, undefined);
	assert.deepEqual(readdirSync(outside), [], "nothing is written where the link leads");
});

test("a file that became a folder is the file again where the change does not go in", async () => {
	for (const path of ["a.txt", "run.sh/inner.sh", "z.txt"]) {
		const w = await waiting((at) => { put(at, "a.txt", "a\n"); rmSync(join(at, "run.sh")); put(at, "run.sh/inner.sh", "y\n"); put(at, "z.txt", "z\n"); });
		const before = await all(w.folder);
		const full = (name) => async (from, to) => { if (String(to) === join(w.folder, path)) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp[name](from, to); };
		assert.deepEqual(await w.apply({ fs: { ...realFsp, link: full("link"), rename: full("rename") } }), { undone: { why: "write-failed", path } });
		assert.equal(await all(w.folder), before, path);
	}
});

test("a file that became a folder, and one whose name only changed its case, go in as they are or not at all", async () => {
	const w = await waiting((at) => { rmSync(join(at, "img/a.txt")); rmSync(join(at, "img"), { recursive: true }); put(at, "index.html", "x\n"); rmSync(join(at, "run.sh")); put(at, "run.sh/inner.sh", "y\n"); });
	assert.deepEqual((await w.look()).misfits, []);
	assert.deepEqual(await w.apply(), { applied: true });
	assert.equal(read(w.folder, "run.sh/inner.sh"), "y\n");
});

test("a folder the configuration names through a link is the folder it leads to", async () => {
	const w = await waiting(EVERY);
	const by = join(w.root, "site-link");
	symlinkSync(w.folder, by);
	const look = await lookAtChange({ root: w.store, item: ITEM, folder: by });
	assert.equal(look.folder, w.folder);
	assert.deepEqual(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: by, expected: look.digest }).then(came), { applied: true });
	assert.equal(read(w.folder, "index.html"), "<h1>Pi</h1>\n");
});

// A person's file is never lost and never silently changed: each way one could be, on a real folder.

/** Whether this disk takes two spellings of a name for one file. */
const folds = (() => { const { folder } = folderSite({ "Probe.txt": "x\n" }); return existsSync(join(folder, "PROBE.TXT")); })();
const named = (w, re) => readdirSync(w.folder).filter((name) => re.test(name)).sort();

test("a rename in capitals or in how an accent is written keeps the file, by what the disk itself holds, and one half of it alone is refused", async () => {
	for (const [from, to] of [["README.md", "Readme.md"], ["caf\u00e9.txt", "cafe\u0301.txt"]]) for (const text of ["hello\n", "hello, changed\n"]) {
		const w = await waiting((at) => { rmSync(join(at, from)); put(at, to, text); }, { [from]: "hello\n", "b.txt": "b\n" });
		assert.deepEqual((await w.look()).misfits, [], `${from} to ${to}`);
		assert.deepEqual(await w.apply(), { applied: true });
		assert.deepEqual([named(w, /^(readme|caf)/i), read(w.folder, to)], [[to], text], "there once, under the new name");
	}
	// The person did that rename themselves meanwhile: there is nothing left to do, and nothing goes.
	const did = await waiting((at) => { rmSync(join(at, "README.md")); put(at, "Readme.md", "hello\n"); }, { "README.md": "hello\n" });
	renameSync(join(did.folder, "README.md"), join(did.folder, "Readme.md"));
	assert.deepEqual((await did.look()).misfits, []);
	assert.deepEqual([await did.apply(), named(did, /^readme/i), read(did.folder, "Readme.md")], [{ applied: true }, ["Readme.md"], "hello\n"]);
	if (!folds) return;
	// One name under another spelling of it is another file than was meant, whichever half the change has: a new one, a deleted one, a changed one, a folder on the way.
	for (const [files, edit, mine, path] of [
		[{ "a.txt": "a\n" }, (at) => put(at, "Notes.txt", "pi\n"), (f) => put(f, "notes.txt", "mine\n"), "Notes.txt"],
		[{ "README.md": "hello\n", "a.txt": "a\n" }, (at) => rmSync(join(at, "README.md")), (f) => renameSync(join(f, "README.md"), join(f, "Readme.md")), "README.md"],
		[{ "README.md": "hello\n" }, (at) => put(at, "README.md", "pi\n"), (f) => renameSync(join(f, "README.md"), join(f, "Readme.md")), "README.md"],
		[{ "src/a.txt": "a\n" }, (at) => put(at, "src/b.txt", "pi\n"), (f) => renameSync(join(f, "src"), join(f, "Src")), "src/b.txt"],
	]) {
		const w = await waiting(edit, files);
		mine(w.folder);
		const before = await all(w.folder);
		assert.deepEqual((await w.look()).misfits, [{ path, why: "case" }], path);
		assert.deepEqual(await w.apply(), { stale: true, path });
		assert.equal(await all(w.folder), before, path);
	}
});

test("a folder that became a file goes in where nothing else is in it, and never takes a file of the person's along", async () => {
	const files = { "docs/one.md": "1\n", "docs/deep/two.md": "2\n", "index.html": "h\n" };
	const edit = (at) => { rmSync(join(at, "docs"), { recursive: true }); put(at, "docs", "one file now\n"); };
	const w = await waiting(edit, files);
	assert.deepEqual((await w.look()).misfits, [], "an untouched folder takes it");
	assert.deepEqual([await w.apply(), read(w.folder, "docs")], [{ applied: true }, "one file now\n"]);
	for (const mine of ["docs/mine.txt", "docs/deep/er/mine.txt"]) {
		const own = await waiting(edit, files);
		put(own.folder, mine, "mine\n");
		const before = await all(own.folder);
		assert.deepEqual((await own.look()).misfits, [{ path: "docs", why: "folder" }], mine);
		assert.deepEqual([await own.apply(), await all(own.folder) === before], [{ stale: true, path: "docs" }, true], mine);
	}
	// And a folder of theirs with nothing in it is theirs too.
	const empty = await waiting(edit, files);
	mkdirSync(join(empty.folder, "docs/photos"));
	assert.deepEqual((await empty.look()).misfits, [{ path: "docs", why: "folder" }]);
});

test("a journal that says writing is the truth whatever the record says: the next Apply, its clearing and another run leave it and its copies alone until the folder is put back", async () => {
	const w = await waiting(EVERY);
	const before = await all(w.folder);
	const look = await w.look();
	// The machine goes as the second file has its new name.
	let n = 0;
	const fs = { ...realFsp, link: async (from, to) => { if ((n += 1) === 2) await new Promise(() => {}); return realFsp.link(from, to); } };
	void applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: look.digest, fs });
	await until(() => n >= 2);
	const half = await all(w.folder);
	assert.notEqual(half, before);
	// The record is a second older and says asked: the same press comes again, with the digest it had.
	assert.deepEqual(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: look.digest }), { stuck: true });
	await clearJournal({ root: w.store, item: ITEM });
	const run = await w.clone();
	put(run.at, "other.txt", "x\n");
	assert.equal(run.refused, "folder-copy-unsettled", "a copy of a half written folder is no copy");
	rmSync(join(w.store, "ops-15"), { recursive: true });
	assert.equal(await all(w.folder), half, "and nobody took anything of it");
	assert.deepEqual(came(await recover({ root: w.store, item: ITEM })), { undone: { why: "host-stopped" } }, "put back with the change itself gone");
	assert.equal(await all(w.folder), before);
	// One that does not read is nobody's to clear.
	await clearJournal({ root: w.store, item: ITEM });
	const u = await waiting(EVERY);
	mkdirSync(join(u.store, ".apply/ops-15"), { recursive: true });
	writeFileSync(join(u.store, ".apply/ops-15/journal.json"), "{ half");
	await clearJournal({ root: u.store, item: ITEM });
	assert.deepEqual([await u.apply(), await recover({ root: u.store, item: ITEM }), existsSync(join(u.store, ".apply/ops-15/journal.json"))], [{ stuck: true }, { stuck: true }, true]);
});

test("another folder at the same path is not put back into: an empty mount point gets nothing, and the copies stay for the one that was written in", async () => {
	const w = await waiting(EVERY);
	const before = await all(w.folder);
	const look = await w.look();
	let n = 0;
	const fs = { ...realFsp, link: async (from, to) => { if ((n += 1) === 2) await new Promise(() => {}); return realFsp.link(from, to); } };
	void applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: look.digest, fs });
	await until(() => n >= 2);
	renameSync(w.folder, `${w.folder}-away`);
	mkdirSync(w.folder);
	assert.equal((await recover({ root: w.store, item: ITEM })).stuck, true);
	assert.deepEqual(readdirSync(w.folder), []);
	rmSync(w.folder, { recursive: true });
	renameSync(`${w.folder}-away`, w.folder);
	assert.deepEqual(came(await recover({ root: w.store, item: ITEM })), { undone: { why: "host-stopped" } });
	assert.equal(await all(w.folder), before);
});

test("a save at any moment of the writing is found and stays: before a file's turn, as it is moved aside, as the new one gets its name, through a file that was open, and as the rest is put back", async () => {
	const MINE = "<h1>Saved by me</h1>\n";
	const CALLS = ["rename", "link", "rm", "mkdir", "chmod", "open", "rmdir"];
	/** Save at the `at`th step, in the way an editor does: in place, or with a new file over the old one. */
	const saving = (w, at, how, fail) => {
		let n = 0;
		const touch = (name) => async (...args) => {
			if (name === "open" && !/^[wa]/.test(String(args[1]))) return realFsp[name](...args);
			n += 1;
			if (n === at) {
				if (how === "in place") writeFileSync(join(w.folder, "index.html"), MINE);
				else { writeFileSync(join(w.root, "save.tmp"), MINE); renameSync(join(w.root, "save.tmp"), join(w.folder, "index.html")); }
			}
			if (fail && n > at && args.some((a) => String(a) === join(w.folder, "zz.txt"))) throw Object.assign(new Error("no room"), { code: "ENOSPC" });
			return realFsp[name](...args);
		};
		return { fs: { ...realFsp, ...Object.fromEntries(CALLS.map((name) => [name, touch(name)])) }, count: () => n };
	};
	const edit = (at) => { put(at, "index.html", "<h1>Pi</h1>\n"); put(at, "zz.txt", "pi\n"); };
	const probe = await waiting(edit);
	const counted = saving(probe, -1);
	await probe.apply({ fs: counted.fs });
	for (const fail of [false, true]) for (const how of ["in place", "over it"]) for (let at = 1; at <= counted.count(); at += 1) {
		const w = await waiting(edit);
		const got = await w.apply({ fs: saving(w, at, how, fail).fs });
		const said = `step ${at}, ${how}${fail ? ", and then a disk that is full" : ""}: ${JSON.stringify(got)}`;
		// What they saved stands in the folder, or is kept and named where pi's version came after it: never neither.
		const there = existsSync(join(w.folder, "index.html")) ? read(w.folder, "index.html") : null;
		assert.equal(there, MINE, said);
		// And what the folder held before is git's to bring back, or kept: the old one was committed here.
		assert.equal(readdirSync(w.folder).some((name) => name.startsWith(".pi-dispatch")), false, said);
		if (!got.applied) assert.equal(existsSync(join(w.folder, "zz.txt")), false, said);
	}
});

test("a save through a file that was open all along, after its name went to pi's version, is kept and named", async () => {
	const w = await waiting((at) => { put(at, "index.html", "<h1>Pi</h1>\n"); });
	const editor = await realFsp.open(join(w.folder, "index.html"), "r+");
	let saved = false;
	// After the last look at what was moved aside, as the journal says that all of it is in.
	const fs = { ...realFsp, rename: async (from, to) => {
		const written = String(to).endsWith("journal.json") && JSON.parse(readFileSync(from, "utf8")).state === "written";
		if (written && !saved) { saved = true; await editor.write("<h1>Late</h1>\n", 0); await editor.truncate(14); await editor.close(); }
		return realFsp.rename(from, to);
	} };
	const { left, ...got } = await w.apply({ fs });
	assert.deepEqual([got, left.files, left.paths, left.late], [{ applied: true }, 1, ["index.html"], true], "what they saved last, which is not what stands in the folder");
	assert.equal(read(join(w.store, ".kept/ops-15", left.id), "0"), "<h1>Late</h1>\n");
});
