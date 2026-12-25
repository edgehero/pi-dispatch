import assert from "node:assert/strict";
import * as realFsp from "node:fs/promises";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { applyChange, clearJournal, lookAtChange, lookAtKept, putKeptBack, wouldKeep } from "../src/folder-apply.mjs";
import { changeDigest } from "../src/folder-change.mjs";
import { headOf } from "../src/folder-git.mjs";
import { keepFiles, keepFrom, keptDirOf, keptOfText, notCommitted, readKept, sweepKept } from "../src/folder-kept.mjs";
import { FOLDER_KEPT_MS } from "../src/folder-tasks.mjs";
import { came, folderSite, git, put, MASK } from "./helpers/folder-site.mjs";

// Issue #1358, a task with no forge (REQ-FOLDER-TASK): Apply never makes work disappear that was not committed. What git has no copy of is
// kept first, with its mode and its time, or nothing is written; and a person has it put back, whole, where the folder is still as Apply
// left it. Real folders and a real git throughout.

const ITEM = "local:ops#15";
const T0 = Date.UTC(2026, 11, 14, 9);
const DAY = 24 * 60 * 60_000;
const read = (root, path) => readFileSync(join(root, path), "utf8");
/** A file as a person has it: its bytes, its mode and its time to the millisecond, or null. */
const of = (root, path) => { const s = statSync(join(root, path), { throwIfNoEntry: false }); return s ? [read(root, path), (s.mode & 0o777).toString(8), Math.round(s.mtimeMs)] : null; };
const FILES = { "index.html": "<h1>Home</h1>\n", "img/a.txt": "a\n", "run.sh": "#!/bin/sh\n", "clean.txt": "clean\n", ".gitignore": "dist/\n" };
/** Put a file there as of `at`, a time of its own. */
const own = (w, path, text, mode, at) => { put(w.folder, path, text, mode); utimesSync(join(w.folder, path), at / 1000, at / 1000); };

/** A folder with a person's uncommitted work in it, and the change a run over all of that made. */
async function site({ mine = () => {}, edit, files = FILES, uncommitted = true } = {}) {
	const w = folderSite(files);
	mine(w);
	const run = await w.clone({ uncommitted });
	edit(run.at);
	const got = await w.keep(run);
	assert.deepEqual(got.change.blocked, []);
	w.look = () => lookAtChange({ root: w.store, item: ITEM, folder: w.folder });
	// As its machine does it: what it came to is written down in the task's record, and then its journal goes.
	const told = async (got) => { await clearJournal({ root: w.store, item: ITEM }); return came(got); };
	w.apply = async (over = {}) => told(await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: (await w.look()).digest, now: T0, ...over }));
	w.back = async (id, over = {}) => told(await putKeptBack({ umask: MASK, root: w.store, item: ITEM, id, folder: w.folder, expected: (await lookAtKept({ root: w.store, item: ITEM, id, folder: w.folder })).digest, ...over }));
	w.sets = () => (existsSync(join(w.store, ".kept/ops-15")) ? readdirSync(join(w.store, ".kept/ops-15")) : []);
	return w;
}
/** Work of every kind that git has no copy of, and what pi makes of it. */
const MINE = (w) => {
	own(w, "index.html", "<h1>Mine</h1>\n", 0o640, T0 - 3 * DAY);
	own(w, "new.txt", "never added\n", 0o600, T0 - 2 * DAY);
	own(w, "gone.txt", "never added either\n", 0o644, T0 - DAY);
	own(w, "staged.txt", "added, not committed\n", 0o644, T0 - DAY);
	git(w.folder, "add", "staged.txt");
	own(w, "run.sh", "#!/bin/sh\n", 0o755, T0 - 5 * DAY);
	own(w, "quiet.txt", "pi leaves this alone\n", 0o644, T0 - DAY);
};
const PI = (at) => {
	put(at, "index.html", "<h1>Pi</h1>\n");
	put(at, "new.txt", "pi\n");
	rmSync(join(at, "gone.txt"));
	put(at, "staged.txt", "pi\n");
	chmodSync(join(at, "run.sh"), 0o644);
	put(at, "clean.txt", "pi\n");
	rmSync(join(at, "img/a.txt"));
	put(at, "added/by-pi.txt", "pi\n");
};
const KEPT = ["gone.txt", "index.html", "new.txt", "run.sh", "staged.txt"];

test("what Apply writes over and git has no copy of is kept first: its bytes, its mode and its time, and nothing that was committed", async () => {
	const w = await site({ mine: MINE, edit: PI });
	const before = Object.fromEntries(KEPT.map((path) => [path, of(w.folder, path)]));
	assert.deepEqual(await wouldKeep(await w.look()), { files: 5, paths: KEPT, bytes: KEPT.reduce((sum, path) => sum + before[path][0].length, 0), over: false, added: 1 });
	const got = await w.apply();
	assert.deepEqual([got.applied, got.kept.files, got.kept.added, [...got.kept.paths].sort()], [true, 5, 1, KEPT]);
	assert.equal(got.kept.bytes, (await readKept(w.store, ITEM, got.kept.id)).files.reduce((sum, f) => sum + (f.was?.size ?? 0), 0), "the bytes of all that was copied, the committed ones too");
	assert.deepEqual([read(w.folder, "index.html"), existsSync(join(w.folder, "gone.txt")), read(w.folder, "clean.txt"), existsSync(join(w.folder, "img"))], ["<h1>Pi</h1>\n", false, "pi\n", false]);
	const kept = await readKept(w.store, ITEM, got.kept.id);
	const rows = (which) => kept.files.filter(which).map((f) => f.path).sort();
	assert.deepEqual([kept.at, rows((f) => f.was !== null && !f.git), rows((f) => f.git), rows((f) => f.was === null)], [T0, KEPT, ["clean.txt", "img/a.txt"], ["added/by-pi.txt"]], "theirs, and beside them all that the way back needs");
	const dir = keptDirOf(w.store, ITEM, got.kept.id);
	for (const [i, f] of kept.files.entries()) {
		if (!KEPT.includes(f.path)) continue;
		assert.deepEqual([read(dir, String(i)), f.mode.toString(8), Math.round(f.mtimeMs)], before[f.path], f.path);
		assert.equal((statSync(join(dir, String(i))).mode & 0o777).toString(8), "600", "for the worker's account alone");
		assert.equal(Math.round(statSync(join(dir, String(i))).mtimeMs), before[f.path][2], "a copy made by hand has its time too");
	}
	assert.equal(readdirSync(w.folder).some((name) => name.startsWith(".pi-dispatch")), false, "and nothing of it is in the folder");
});

test("put back, the folder is as it was before the Apply, whole: theirs with their modes and times, the committed ones, and none of the new ones; asked again there is nothing left to do", async () => {
	const w = await site({ mine: (f) => { MINE(f); mkdirSync(join(f.folder, "empty")); chmodSync(join(f.folder, "img"), 0o700); }, edit: PI });
	const paths = [...KEPT, "quiet.txt", "clean.txt", "img/a.txt"];
	const before = Object.fromEntries(paths.map((path) => [path, of(w.folder, path)]));
	const names = () => readdirSync(w.folder, { recursive: true }).filter((name) => !name.startsWith(".git")).sort();
	const all = names();
	const { kept } = await w.apply();
	assert.notDeepEqual(names(), all);
	assert.deepEqual(await w.back(kept.id), { applied: true });
	for (const path of paths) assert.deepEqual(of(w.folder, path), before[path], path);
	assert.deepEqual([names(), (statSync(join(w.folder, "img")).mode & 0o777).toString(8)], [all, "700"], "no file too many, no folder too few, and theirs as private as it was");
	assert.equal(git(w.folder, "status", "--porcelain", "staged.txt"), "A  staged.txt", "the index is as it was all along");
	assert.deepEqual((await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder })).misfits, []);
	assert.deepEqual(await w.back(kept.id), { applied: true });
	for (const path of paths) assert.deepEqual(of(w.folder, path), before[path], path);
	// Where the committed ones have no room beside them, they are git's to bring back, and the rest goes back.
	const small = await site({ mine: MINE, edit: PI });
	const was = of(small.folder, "index.html");
	const bytes = (await wouldKeep(await small.look())).bytes;
	const some = await small.apply({ limits: { bytes } });
	assert.deepEqual([await small.back(some.kept.id), of(small.folder, "index.html"), read(small.folder, "clean.txt"), existsSync(join(small.folder, "added"))], [{ applied: true }, was, "pi\n", false]);
});

test("a file that changed since Apply is never written over: it is named, nothing is put back, and the copies stay", async () => {
	for (const [path, why, change] of [
		["index.html", "changed", (f) => put(f, "index.html", "<h1>After pi</h1>\n")],
		["gone.txt", "there", (f) => put(f, "gone.txt", "a new one\n")],
		["clean.txt", "gone", (f) => rmSync(join(f, "clean.txt"))],
		["new.txt", "link", (f) => { renameSync(join(f, "new.txt"), join(f, "..", "real.txt")); symlinkSync(join(f, "..", "real.txt"), join(f, "new.txt")); }],
		["clean.txt", "changed", (f) => put(f, "clean.txt", "after pi\n")],
		["staged.txt", "folder", (f) => { rmSync(join(f, "staged.txt")); put(f, "staged.txt/x", "x\n"); }],
	]) {
		const w = await site({ mine: MINE, edit: PI });
		const { kept } = await w.apply();
		const shown = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
		change(w.folder);
		const then = git(w.folder, "status", "--porcelain", "-uall") + KEPT.map((p) => { try { return read(w.folder, p); } catch { return "-"; } }).join("|");
		const look = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
		assert.deepEqual(look.misfits, [{ path, why }]);
		for (const expected of [shown.digest, look.digest]) assert.deepEqual(await w.back(kept.id, { expected }), { stale: true, path });
		assert.equal(git(w.folder, "status", "--porcelain", "-uall") + KEPT.map((p) => { try { return read(w.folder, p); } catch { return "-"; } }).join("|"), then);
		assert.equal((await readKept(w.store, ITEM, kept.id)).files.length, 8);
	}
	// And one saved between the last look and its turn.
	const w = await site({ mine: MINE, edit: PI });
	const { kept } = await w.apply();
	let saved = false;
	const fs = { ...realFsp, rename: async (from, to) => {
		const begins = String(to).endsWith("journal.json") && JSON.parse(readFileSync(from, "utf8")).touched.length > 0;
		await realFsp.rename(from, to);
		if (begins && !saved) { saved = true; put(w.folder, "index.html", "<h1>Saved just now</h1>\n"); }
	} };
	assert.deepEqual(await w.back(kept.id, { fs }), { undone: { why: "changed", path: "index.html" } });
	assert.deepEqual([read(w.folder, "index.html"), read(w.folder, "new.txt"), existsSync(join(w.folder, "gone.txt"))], ["<h1>Saved just now</h1>\n", "pi\n", false]);
});

test("after a person took pi's part out with git, what was theirs still goes back: a file that is as the last commit has it is git's to bring back, and one they went on in is not", async () => {
	// Bytes and modes: a file that git wrote back since has the time of that.
	const own = (w) => [...KEPT, "clean.txt"].map((path) => of(w.folder, path).slice(0, 2));
	for (const [what, act] of [
		["git checkout .", (f) => git(f, "checkout", "-q", "--", ".")],
		["one that only they had, deleted by hand", (f) => rmSync(join(f, "new.txt"))],
		["git checkout of one file", (f) => git(f, "checkout", "-q", "--", "index.html")],
		["all of it stashed", (f) => git(f, "stash", "-q", "-u")],
		["pi's part committed, and then taken out", (f) => { git(f, "add", "-A"); git(f, "commit", "-q", "-m", "pi"); git(f, "revert", "--no-edit", "HEAD"); }],
	]) {
		const w = await site({ mine: MINE, edit: PI });
		const before = own(w);
		const { kept } = await w.apply();
		act(w.folder);
		const look = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
		assert.deepEqual([look.misfits, look.stays], [[], []], what);
		for (const path of look.commits) assert.equal(read(w.folder, path).trimEnd(), git(w.folder, "show", `HEAD:${path}`), `${what}: ${path} is there, as the last commit has it`);
		assert.deepEqual(await w.back(kept.id), { applied: true }, what);
		assert.deepEqual([own(w), existsSync(join(w.folder, "added"))], [before, false], what);
	}
	// One that a person went on in beside it is named, and none is written over; and the committed ones are as they were where a write fails.
	const w = await site({ mine: MINE, edit: PI });
	const { kept } = await w.apply();
	git(w.folder, "checkout", "-q", "--", ".");
	put(w.folder, "clean.txt", "after pi\n");
	const shown = git(w.folder, "status", "--porcelain", "-uall");
	assert.deepEqual((await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder })).misfits, [{ path: "clean.txt", why: "changed" }]);
	assert.deepEqual([await w.back(kept.id), git(w.folder, "status", "--porcelain", "-uall")], [{ stale: true, path: "clean.txt" }, shown]);
	git(w.folder, "checkout", "-q", "--", "clean.txt");
	const clean = git(w.folder, "status", "--porcelain", "-uall");
	const full = { ...realFsp, link: async (from, to) => { if (String(to) === join(w.folder, "index.html") && String(from).endsWith(".new")) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp.link(from, to); } };
	assert.deepEqual([await w.back(kept.id, { fs: full }), git(w.folder, "status", "--porcelain", "-uall")], [{ undone: { why: "write-failed", path: "index.html" } }, clean], "what git has is what an undoing gives back");
	// A commit made between the preview and the Confirm is another state of the folder than was shown.
	const before = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
	put(w.folder, "index.html", "<h1>Committed since</h1>\n");
	git(w.folder, "commit", "-q", "-m", "since", "index.html");
	assert.deepEqual(await w.back(kept.id, { expected: before.digest }), { stale: true });
	// It may hold what they wrote after the Apply, so it is named before it is written over, and git has it after.
	const look = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
	assert.deepEqual([look.misfits, look.stays, look.commits], [[], [], ["index.html"]], "not the ones that hold already what goes back");
	assert.deepEqual([await w.back(kept.id), read(w.folder, "index.html"), git(w.folder, "show", "HEAD:index.html")], [{ applied: true }, "<h1>Mine</h1>\n", "<h1>Committed since</h1>"]);
	const fresh = await site({ mine: MINE, edit: PI });
	const one = await fresh.apply();
	assert.deepEqual((await lookAtKept({ root: fresh.store, item: ITEM, id: one.kept.id, folder: fresh.folder })).commits, [], "and none right after the Apply");
});

test("the names of what is kept are the first twelve of the person's own, in the preview and in the record, and past them it is a count", async () => {
	const NAMES = Array.from({ length: 15 }, (_, i) => `n${String(i).padStart(2, "0")}.txt`);
	const w = await site({ mine: (f) => { for (const name of NAMES) put(f.folder, name, "mine\n"); }, edit: (at) => { for (const name of NAMES) put(at, name, "pi\n"); put(at, "clean.txt", "pi\n"); } });
	const would = await wouldKeep(await w.look());
	assert.deepEqual([would.files, would.paths], [15, NAMES.slice(0, 12)]);
	const { kept } = await w.apply();
	assert.deepEqual([kept.files, kept.paths, kept.bytes], [15, NAMES.slice(0, 12), 15 * 5 + 6], "the committed one was copied beside them, and is in the size");
});

test("a new file of the Apply's goes back out only while it is as the Apply left it: one the person went on in, made runnable or swapped is theirs, stays and is named, and the rest goes back", async () => {
	const two = (at) => { PI(at); put(at, "added/too.txt", "pi\n"); };
	for (const [what, change] of [
		["edited", (f) => put(f, "added/by-pi.txt", "pi\nand I went on\n")],
		["made runnable", (f) => chmodSync(join(f, "added/by-pi.txt"), 0o755)],
		["a link now", (f) => { renameSync(join(f, "added/by-pi.txt"), join(f, "..", "moved.txt")); symlinkSync(join(f, "..", "moved.txt"), join(f, "added/by-pi.txt")); }],
		["a folder now", (f) => { rmSync(join(f, "added/by-pi.txt")); put(f, "added/by-pi.txt/mine.txt", "mine\n"); }],
	]) {
		const w = await site({ mine: MINE, edit: two });
		const before = of(w.folder, "index.html");
		const { kept } = await w.apply();
		const shown = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
		change(w.folder);
		const theirs = () => { const s = lstatSync(join(w.folder, "added/by-pi.txt")); return [s.isSymbolicLink(), s.isDirectory(), s.mode, s.mtimeMs, s.isFile() ? read(w.folder, "added/by-pi.txt") : null]; };
		const was = theirs();
		const look = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
		assert.deepEqual([look.misfits, look.stays], [[], ["added/by-pi.txt"]], what);
		assert.deepEqual(await w.back(kept.id, { expected: shown.digest }), { stale: true }, `${what}: what was shown before it is another state of the folder`);
		assert.deepEqual(await w.back(kept.id), { applied: true, stays: { files: 1, paths: ["added/by-pi.txt"] } }, what);
		assert.deepEqual([theirs(), of(w.folder, "index.html"), existsSync(join(w.folder, "added/too.txt"))], [was, before, false], what);
	}
	// One that they deleted is gone already, and one whose place a file of theirs needs holds that back by name: neither is written over.
	const gone = await site({ mine: MINE, edit: two });
	const first = await gone.apply();
	rmSync(join(gone.folder, "added"), { recursive: true });
	assert.deepEqual([await gone.back(first.kept.id), existsSync(join(gone.folder, "added"))], [{ applied: true }, false]);
	const place = await site({ mine: MINE, edit: (at) => { PI(at); rmSync(join(at, "staged.txt")); put(at, "staged.txt/inner.txt", "pi\n"); } });
	const { kept } = await place.apply();
	put(place.folder, "staged.txt/inner.txt", "I went on\n");
	assert.deepEqual(await place.back(kept.id), { stale: true, path: "staged.txt" });
	assert.equal(read(place.folder, "staged.txt/inner.txt"), "I went on\n");
});

test("no copy, no Apply: more than may be kept, a disk with no room at any point of the copying, and not one file of the folder is touched", async () => {
	const w = await site({ mine: MINE, edit: PI });
	const files = [...KEPT, "clean.txt", "img/a.txt", "quiet.txt"];
	const before = files.map((path) => of(w.folder, path));
	const same = (what) => assert.deepEqual([files.map((path) => of(w.folder, path)), existsSync(join(w.folder, "added"))], [before, false], what);
	const need = (await wouldKeep(await w.look())).bytes;
	assert.equal((await wouldKeep(await w.look(), { limits: { bytes: need - 1 } })).over, true);
	assert.deepEqual(await w.apply({ limits: { bytes: need - 1 } }), { undone: { why: "not-kept" } });
	same("too much");
	// A disk that fills at each write of the copies, the journal's own among them.
	let calls = 0;
	const failing = (at) => { calls = 0; const touch = (name) => async (...args) => { if ((name !== "open" || /^[wa]/.test(String(args[1]))) && String(args[0]).startsWith(w.store) && (calls += 1) === at) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp[name](...args); }; return { ...realFsp, open: touch("open"), mkdir: touch("mkdir"), rename: touch("rename") }; };
	// How many of them there are until the folder itself is written in.
	let begun = null;
	const counting = failing(-1);
	const counted = await site({ mine: MINE, edit: PI });
	const real = counting.rename;
	const start = w.store;
	w.store = counted.store;
	await counted.apply({ fs: { ...counting, rename: async (from, to) => { if (begun === null && String(to).startsWith(counted.folder)) begun = calls; return real(from, to); } } });
	w.store = start;
	assert.ok(begun >= 15, String(begun));
	for (let at = 1; at <= begun; at += 1) {
		const sets = new Set(w.sets());
		const raw = await applyChange({ umask: MASK, root: w.store, item: ITEM, folder: w.folder, expected: (await w.look()).digest, now: T0, fs: failing(at) });
		await clearJournal({ root: w.store, item: ITEM });
		const got = came(raw);
		for (const id of w.sets()) if (!sets.has(id)) assert.equal(raw.id, id, `write ${at} says which copies it made`);
		assert.deepEqual(got, { undone: { why: "not-kept" } }, `write ${at}`);
		same(`write ${at}`);
		// Half a set is gone at once; one that was whole before the last write failed stays its days, as every set does.
		for (const id of w.sets()) assert.notEqual(await readKept(w.store, ITEM, id), null, `write ${at} leaves no half of a set behind`);
	}
	assert.equal((await w.apply()).applied, true, "and with room it goes in");
});

test("what was committed is not kept, by its bytes and its run bit, whatever its name; what git does not say is", async () => {
	const NAMES = ["-z.txt", "[a].txt", "a b.txt", "été.txt", "deep/er/:x.txt"];
	const w = folderSite({ ...FILES, ...Object.fromEntries(NAMES.map((name) => [name, `${name}\n`])) });
	const files = [...NAMES, "run.sh"].map((path) => ({ path, was: { exec: false } }));
	const mine = async () => (await notCommitted({ folder: w.folder, files })).map((f) => f.path);
	assert.deepEqual(await mine(), []);
	put(w.folder, "-z.txt", "another\n");
	assert.deepEqual(await mine(), ["-z.txt"]);
	git(w.folder, "add", "-A");
	assert.deepEqual(await mine(), ["-z.txt"], "what is only staged can still be lost");
	git(w.folder, "commit", "-q", "-m", "two");
	assert.deepEqual(await mine(), [], "committed since, so git has it");
	assert.deepEqual((await notCommitted({ folder: w.folder, files: [{ path: "run.sh", was: { exec: true } }] })).length, 1, "a run bit that was not committed");
	const all = [...NAMES, "run.sh"];
	renameSync(join(w.folder, ".git/HEAD"), join(w.folder, ".git/HEAD.gone"));
	assert.deepEqual(await mine(), all, "a git that does not answer");
	const bare = folderSite();
	rmSync(join(bare.folder, ".git"), { recursive: true });
	assert.equal((await notCommitted({ folder: bare.folder, files: [{ path: "run.sh", was: { exec: false } }] })).length, 1);
});

test("a file the last commit names and git does not give is the person's own: it is kept before an Apply, with all the others where the folder itself is not there, and on the way back it is never written over", async () => {
	/** Take the object `name` out of the folder's repository. */
	const lose = (w, name) => {
		const oid = git(w.folder, "rev-parse", name);
		renameSync(join(w.folder, ".git/objects", oid.slice(0, 2), oid.slice(2)), join(w.root, `lost-${oid.slice(0, 8)}`));
	};
	for (const [name, kept] of [["HEAD:clean.txt", [...KEPT, "clean.txt"]], ["HEAD:img/a.txt", [...KEPT, "img/a.txt"]], ["HEAD:img", [...KEPT, "clean.txt", "img/a.txt"]], ["HEAD^{tree}", [...KEPT, "clean.txt", "img/a.txt"]], ["HEAD", [...KEPT, "clean.txt", "img/a.txt"]]]) {
		const w = await site({ mine: MINE, edit: PI });
		const before = [...KEPT, "clean.txt", "img/a.txt"].map((path) => of(w.folder, path));
		lose(w, name);
		assert.deepEqual([...(await wouldKeep(await w.look())).paths].sort(), kept.sort(), name);
		const got = await w.apply();
		assert.deepEqual([got.applied, got.kept.files], [true, kept.length], name);
		assert.deepEqual(await w.back(got.kept.id), { applied: true }, name);
		assert.deepEqual([...KEPT, "clean.txt", "img/a.txt"].map((path) => of(w.folder, path)), before, name);
	}
	const w = await site({ mine: MINE, edit: PI });
	const { kept } = await w.apply();
	put(w.folder, "index.html", "<h1>Committed since</h1>\n");
	git(w.folder, "commit", "-q", "-m", "since", "index.html");
	lose(w, "HEAD:index.html");
	const look = await lookAtKept({ root: w.store, item: ITEM, id: kept.id, folder: w.folder });
	assert.deepEqual([look.misfits, look.commits], [[{ path: "index.html", why: "changed" }], []]);
	assert.deepEqual([await w.back(kept.id), read(w.folder, "index.html")], [{ stale: true, path: "index.html" }, "<h1>Committed since</h1>\n"]);
});

test("a git that does not answer is waited for a few seconds and no longer: every file is then the person's own", { timeout: 60_000 }, async () => {
	const w = await site({ mine: MINE, edit: PI });
	const bin = join(w.root, "bin");
	put(bin, "git", "#!/bin/sh\nexec sleep 50\n", 0o755);
	const path = process.env.PATH;
	process.env.PATH = `${bin}:${path}`;
	try {
		assert.equal(await headOf(w.folder), null);
		assert.equal((await wouldKeep(await w.look())).files, 7, "the committed ones too");
	} finally {
		process.env.PATH = path;
	}
	assert.equal((await wouldKeep(await w.look())).files, 5);
});

test("a person who saves while an Apply fails keeps what they saved, and what they had before it is kept as well", async () => {
	const w = await site({ mine: MINE, edit: (at) => { put(at, "index.html", "<h1>Pi</h1>\n"); put(at, "new.txt", "pi\n"); put(at, "zz.txt", "pi\n"); } });
	const before = of(w.folder, "new.txt");
	const fs = { ...realFsp, link: async (from, to) => {
		if (!String(to).endsWith("zz.txt")) return realFsp.link(from, to);
		put(w.folder, "index.html", "<h1>Over pi's</h1>\n");
		throw Object.assign(new Error("no room"), { code: "ENOSPC" });
	}, rename: async (from, to) => { if (String(to).endsWith("zz.txt")) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp.rename(from, to); }, lstat: realFsp.lstat };
	const { left, ...got } = await w.apply({ fs });
	assert.deepEqual([got, left.files, left.paths], [{ undone: { why: "write-failed", path: "zz.txt" } }, 1, ["index.html"]]);
	assert.deepEqual([read(w.folder, "index.html"), of(w.folder, "new.txt"), existsSync(join(w.folder, "zz.txt"))], ["<h1>Over pi's</h1>\n", before, false], "the other file is back, with its time");
	const { id } = left;
	const all = w.sets().sort();
	assert.deepEqual([all.length, all.includes(id)], [2, true], "and the set of the Apply itself, though the folder holds that again");
	const kept = await readKept(w.store, ITEM, id);
	assert.equal(await lookAtKept({ root: w.store, item: ITEM, id, folder: w.folder }), null, "nothing puts that back over what they saved");
	assert.equal(read(keptDirOf(w.store, ITEM, id), String(kept.files.findIndex((f) => f.path === "index.html"))), "<h1>Mine</h1>\n");
	// Another run in its place, and the change it leaves, take nothing of that along.
	const again = await w.clone({ uncommitted: true });
	put(again.at, "index.html", "<h1>Pi, again</h1>\n");
	await w.keep(again);
	assert.deepEqual(w.sets().sort(), all);
	// Nor does an Apply that did not go in, where nobody saved.
	const q = await site({ mine: MINE, edit: PI });
	const full = { ...realFsp, link: async (from, to) => { if (String(to) === join(q.folder, "new.txt") && String(from).endsWith(".new")) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp.link(from, to); } };
	assert.deepEqual(await q.apply({ fs: full }), { undone: { why: "write-failed", path: "new.txt" } });
	assert.equal(q.sets().length, 1);
});

test("a set is read back through its own rules: no way out of the folder, no mode or time that is none, no digest but its own", async () => {
	const w = await site({ mine: MINE, edit: PI });
	const { kept } = await w.apply();
	const at = join(keptDirOf(w.store, ITEM, kept.id), "kept.json");
	const doc = JSON.parse(readFileSync(at, "utf8"));
	assert.ok(keptOfText(JSON.stringify(doc)));
	const i = doc.files.findIndex((f) => f.path === "index.html");
	for (const over of [{ path: "../out.txt" }, { path: "/etc/x" }, { path: ".git/hooks/post-commit" }, { how: "added" }, { how: "added", was: null }, { how: "deleted" }, { mode: 0o4755 }, { mode: "644" }, { mode: 0o755 }, { mtimeMs: null }, { was: null }, { now: null }]) {
		const files = doc.files.map((f, n) => (n === i ? { ...f, ...over } : f));
		assert.equal(keptOfText(JSON.stringify({ ...doc, files, digest: over.was === null ? doc.digest : changeDigest(files) })), null, JSON.stringify(over));
	}
	for (const over of [{ digest: "0".repeat(64) }, { files: [] }, { files: [doc.files[0], doc.files[0]] }, { id: "../x" }, { v: 2 }]) assert.equal(keptOfText(JSON.stringify({ ...doc, ...over })), null, JSON.stringify(over).slice(0, 40));
	assert.deepEqual([keptDirOf(w.store, ITEM, "../../x"), keptDirOf(w.store, "local:../x#1", kept.id), await readKept(w.store, "local:ops#16", kept.id)], [null, null, null]);
	// A kept file that is another by now goes nowhere.
	writeFileSync(join(keptDirOf(w.store, ITEM, kept.id), String(i)), "not what it was\n");
	assert.deepEqual(await w.back(kept.id), { undone: { why: "write-failed", path: "index.html" } });
	assert.deepEqual([read(w.folder, "index.html"), read(w.folder, "new.txt")], ["<h1>Pi</h1>\n", "pi\n"]);
	await assert.rejects(keepFiles({ root: w.store, item: ITEM, id: "x", at: T0, files: [] }), { code: "invalid" });
});

test("a set goes after its seven days and for no other reason: no record of a task is asked, and one being put back this moment waits for the next look", async () => {
	const w = await site({ mine: MINE, edit: PI });
	const { kept } = await w.apply();
	const sweep = (after, busy) => sweepKept({ root: w.store, now: T0 + after, ...(busy && { busy }) });
	for (const after of [0, DAY, FOLDER_KEPT_MS, FOLDER_KEPT_MS + 30 * 60_000]) assert.deepEqual(await sweep(after), []);
	assert.deepEqual(await sweep(FOLDER_KEPT_MS + DAY, (item, id) => item === ITEM && id === kept.id), []);
	// A record that counts from later holds it, and one that counts from sooner takes nothing: the later of the two.
	const told = (at) => sweepKept({ root: w.store, now: T0 + FOLDER_KEPT_MS + DAY, told: (item, id) => (item === ITEM && id === kept.id ? at : 0) });
	assert.deepEqual(await told(T0 + DAY), []);
	assert.equal(w.sets().length, 1);
	// Its days begin anew from when a person is told, and never sooner than they did.
	for (const at of [T0 + 2 * DAY, T0 + DAY, T0 - DAY]) await keepFrom(w.store, ITEM, kept.id, at);
	const set = await readKept(w.store, ITEM, kept.id);
	assert.deepEqual([set.at, set.files.length, await sweep(FOLDER_KEPT_MS + 2 * DAY)], [T0 + 2 * DAY, 8, []]);
	await keepFrom(w.store, ITEM, "0".repeat(16), T0);
	await assert.rejects(keepFrom(w.store, ITEM, kept.id, T0 + 3 * DAY, { fs: { ...realFsp, rename: async () => { throw Object.assign(new Error("no room"), { code: "ENOSPC" }); } } }), { code: "ENOSPC" });
	assert.equal((await readKept(w.store, ITEM, kept.id)).at, T0 + 2 * DAY, "half of that leaves the set as it was");
	assert.deepEqual(await sweep(FOLDER_KEPT_MS + 3 * DAY), [ITEM]);
	assert.equal(existsSync(join(w.store, ".kept/ops-15")), false);
	const d = await site({ mine: MINE, edit: PI });
	// What a worker that stopped left half made goes after a day, and a name this host did not write never.
	mkdirSync(join(d.store, ".kept/ops-15/.new-0123456789abcdef"), { recursive: true });
	mkdirSync(join(d.store, ".kept/ops-15/photos"), { recursive: true });
	mkdirSync(join(d.store, ".kept/photos"), { recursive: true });
	// Its age is the disk's own word for it, whatever this host's clock says.
	const made = statSync(join(d.store, ".kept/ops-15/.new-0123456789abcdef")).mtimeMs;
	await sweepKept({ root: d.store, now: made + DAY / 2 });
	assert.deepEqual(readdirSync(join(d.store, ".kept/ops-15")).sort(), [".new-0123456789abcdef", "photos"]);
	await sweepKept({ root: d.store, now: made + 60 * DAY });
	assert.deepEqual([readdirSync(join(d.store, ".kept/ops-15")), existsSync(join(d.store, ".kept/photos"))], [["photos"], true]);
});
