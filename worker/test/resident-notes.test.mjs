import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DAY_MS } from "../src/knowledge.mjs";
import { noteFrom, noteOf, NOTES_LIMITS } from "../src/knowledge-notes.mjs";
import { makeResidentNotes, RESIDENT_NOTE_LOOKS_A_DAY, RESIDENT_NOTE_TRIES, RESIDENT_NOTES_A_DAY, RESIDENT_NOTES_RETRY_MS, residentNotesKey } from "../src/resident-notes.mjs";
import { readResidentNotesFile, RESIDENT_NOTES_REFUSED } from "../src/resident-notes-file.mjs";
import { makeResidentPagesRuntime } from "../src/resident-pages.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1317: the notes a resident proposes, through a file of its own /pages, judged as a run's are.
const NOW = Date.parse("2026-12-24T10:00:00Z");
const [A, B] = ["a", "b"].map((c) => c.repeat(40));
const WEB = "github:acme/web";
const NOTE = { title: "How are the tests run?", text: "npm test", sources: ["package.json"] };

/** One host's judge over a Valkey that outlives it, a project of `members`, and repositories and folders whose files are `tips`. */
function world({ members = [WEB], tips = { [WEB]: { "package.json": A } }, valkey = new Map(), kept = [], clock = { now: NOW } } = {}) {
	const root = tempDir("resident-notes-");
	const [pages, inbox] = ["pages", "inbox"].map((name) => join(root, name));
	for (const dir of [pages, inbox]) mkdirSync(dir);
	const w = { root, pages, inbox, valkey, kept, clock, tips, reads: [], logs: [], held: true, answer: "kept", serves: true, projects: [{ id: "web", members }, { id: "shop", members: ["github:acme/shop"] }] };
	const filesOf = (member, paths) => (w.tips[member] === undefined ? { state: "unread", why: "refused" } : { state: "read", commit: "c", files: new Map(paths.map((path) => [path, w.tips[member][path] ?? null])) });
	w.make = () => makeResidentNotes({
		redis: { get: async (key) => { if (w.down) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); return valkey.get(key) ?? null; }, set: async (key, value, px, ms) => { assert.deepEqual([px, ms > 30 * DAY_MS], ["PX", true]); valkey.set(key, value); } },
		store: { keep: async (note) => { if (w.answer === "kept" && !kept.some((one) => one.id === note.id)) { w.during?.(); kept.push(note); return "kept"; } return w.answer === "kept" ? "known" : w.answer; } },
		projects: () => w.projects, serves: () => w.serves,
		readRepository: async ({ kind, repo, paths, signal }) => { w.reads.push([`${kind}:${repo}`, paths]); await w.slow?.(signal); return filesOf(`${kind}:${repo}`, paths); },
		hasFolder: async (folder) => folder in w.tips, readFolder: async ({ folder, paths }) => { w.reads.push([folder, paths]); return filesOf(folder, paths); },
		now: () => clock.now, log: (event, fields) => w.logs.push([event, fields]),
	});
	w.judge = w.make();
	w.write = (notes) => writeFileSync(join(pages, "notes.json"), typeof notes === "string" ? notes : JSON.stringify({ version: 1, notes }));
	w.pass = (over = {}) => w.judge.sync({ name: "desk", project: "web", file: readResidentNotesFile(pages), inbox, held: () => w.held, ...over });
	w.said = () => JSON.parse(readFileSync(join(inbox, "notes.json"), "utf8"));
	return w;
}

test("a resident's note waits for a person as a run's does: with whose it is, and its file as it is on the default branch now", async () => {
	const w = world();
	w.write([NOTE]);
	assert.deepEqual(await w.pass(), { results: [{ kept: true }] });
	assert.equal(w.kept.length, 1);
	const note = w.kept[0];
	assert.deepEqual([note.project, note.runId, note.repo, note.title, note.text, note.sources], ["web", "resident:desk", WEB, NOTE.title, NOTE.text, [{ repo: WEB, path: "package.json", sha: A }]]);
	assert.notEqual(noteOf(JSON.stringify({ v: 1, ...note, at: NOW }), "web"), null, "the console's reader takes it");
	assert.deepEqual([noteFrom(note.runId), noteFrom("gh-1")], ["resident desk", "run gh-1"]);
	const { at, digest, ...said } = w.said();
	assert.deepEqual(said, { version: 1, about: [WEB], today: { kept: 1, most: 3 }, settled: true, results: [{ kept: true }] });
	assert.equal(digest, readResidentNotesFile(w.pages).digest);
	assert.deepEqual(w.logs, [["resident_notes_judged", { name: "desk", proposed: 1, kept: 1 }]], "counts alone");
});

test("it is held to what a run's note is: nothing hidden, no file that is not there, no credential of its own, and the closed shape", async () => {
	const w = world();
	for (const [over, why] of [[{ text: "npm test\u200b" }, "hidden"], [{ text: `npm test${" ".repeat(9)}and more` }, "gap"], [{ text: `npm test${"\n".repeat(4)}and\u200b more` }, "hidden"], [{ sources: ["package\u{e0041}.json"] }, "hidden"], [{ sources: ["gone.md"] }, "no-source"]]) {
		w.write([{ ...NOTE, ...over }]);
		assert.deepEqual((await w.pass()).results, [{ why }], JSON.stringify(over));
	}
	assert.equal(w.kept.length, 0);
	w.write([{ ...NOTE, text: "use hunter2secret" }]);
	await w.pass({ secretValues: ["hunter2secret"] });
	assert.ok(w.kept.length === 1 && !w.kept[0].text.includes("hunter2"), w.kept[0]?.text);
	for (const bad of ["{", { version: 1 }, [{ ...NOTE, id: "x" }], [{ ...NOTE, about: 4 }], [{ ...NOTE, title: "a\nb" }], [{ ...NOTE, sources: ["../x"] }], Array.from({ length: NOTES_LIMITS.notes + 1 }, () => NOTE), "x".repeat(NOTES_LIMITS.fileBytes + 1)]) {
		w.write(bad);
		assert.deepEqual(await w.pass(), { refused: RESIDENT_NOTES_REFUSED }, JSON.stringify(bad).slice(0, 60));
		assert.equal(w.said().refused, RESIDENT_NOTES_REFUSED);
	}
	const linked = join(w.root, "elsewhere.json");
	writeFileSync(linked, JSON.stringify({ version: 1, notes: [NOTE] }));
	rmSync(join(w.pages, "notes.json"));
	symlinkSync(linked, join(w.pages, "notes.json"));
	assert.deepEqual(readResidentNotesFile(w.pages), { refused: RESIDENT_NOTES_REFUSED }, "never through a link");
	assert.equal(w.kept.length, 1);
});

test("a note says what it is about: a member of its own project, needed where there are more, and nothing of another's is read", async () => {
	const w = world({ members: [WEB, "github:acme/api", "/srv/web"], tips: { [WEB]: { "package.json": A }, "/srv/web": { "package.json": B } } });
	w.write([NOTE, { ...NOTE, about: "github:acme/shop" }, { ...NOTE, about: "GitHub:Acme/Web" }]);
	assert.deepEqual((await w.pass()).results, [{ why: "no-member" }, { why: "no-member" }, { kept: true }]);
	assert.deepEqual([w.kept[0].repo, w.reads], [WEB, [[WEB, ["package.json"]]]], "as the project spells it, and no other repository was asked");
	w.write([{ ...NOTE, about: "/srv/web" }]);
	await w.pass();
	assert.deepEqual(w.kept[1].sources, [{ folder: "/srv/web", path: "package.json", sha: B }], "a folder's at its HEAD here");
	assert.deepEqual(w.said().about, [WEB, "github:acme/api", "/srv/web"]);
});

test("a host that cannot read a note's files says so and guesses nothing: a note without files is kept, one that failed is tried again in an hour", async () => {
	const w = world({ members: ["/srv/other"], tips: {} });
	w.write([NOTE, { title: "Who deploys?", text: "The owner." }]);
	assert.deepEqual((await w.pass()).results, [{ why: "not-here" }, { kept: true }], "a folder that is on another host");
	const far = world();
	far.serves = false;
	far.write([NOTE]);
	assert.deepEqual([(await far.pass()).results, far.reads], [[{ why: "not-here" }], []], "a forge this host has no credential for");
	const flaky = world({ tips: {} });
	flaky.write([NOTE, { ...NOTE, title: "Who?", sources: [] }]);
	assert.deepEqual((await flaky.pass()).results, [{ why: "unread" }, { kept: true }]);
	assert.equal(flaky.said().settled, false);
	flaky.tips[WEB] = { "package.json": B };
	flaky.clock.now += RESIDENT_NOTES_RETRY_MS - 1;
	await flaky.pass();
	assert.equal(flaky.reads.length, 1, "not before");
	flaky.clock.now += 2;
	assert.deepEqual((await flaky.pass()).results, [{ kept: true }, { kept: true }], "the one that was open, and the other as it was");
	assert.deepEqual([flaky.kept.length, flaky.kept[1].sources[0].sha, flaky.said().settled], [2, B, true]);
});

test("a repository that stays unread settles its note after three tries an hour apart: over a restart, another worker, a read cut short and a note written beside it", async () => {
	let w = world({ tips: {} });
	const other = { title: "Who deploys?", text: "The owner.", sources: [] };
	w.write([NOTE]);
	assert.deepEqual((await w.pass()).results, [{ why: "unread" }]);
	// A note beside it makes the file another one: the first is not tried sooner for it, and the second, which rests on no file, is kept.
	w.write([NOTE, other]);
	assert.deepEqual([(await w.pass()).results, w.reads.length], [[{ why: "unread" }, { kept: true }], 1]);
	w.clock.now += RESIDENT_NOTES_RETRY_MS;
	w.judge = w.make();
	w.slow = async () => { w.held = false; };
	assert.deepEqual(await w.pass(), { skipped: true });
	assert.equal(w.reads.length, 2);
	// The next worker has only what Valkey holds: the read the first one could not end was no try.
	w = Object.assign(world({ tips: {}, valkey: w.valkey, kept: w.kept, clock: w.clock }), { reads: [] });
	w.write([NOTE, other]);
	assert.deepEqual((await w.pass()).results[0], { why: "unread" });
	assert.equal(w.said().settled, false);
	w.clock.now += RESIDENT_NOTES_RETRY_MS;
	w.judge = w.make();
	assert.deepEqual((await w.pass()).results[0], { why: "unreadable" }, "the third");
	assert.deepEqual([w.said().settled, w.reads.length, RESIDENT_NOTE_TRIES], [true, 2, 3]);
	// Settled is settled: no later pass, and no other note beside it, asks for it again.
	w.clock.now += DAY_MS;
	await w.pass();
	w.write([NOTE, other, { ...other, title: "Where?" }]);
	assert.deepEqual((await w.pass()).results, [{ why: "unreadable" }, { why: "known" }, { kept: true }]);
	assert.equal(w.reads.length, 2);
	assert.doesNotMatch(JSON.stringify([...w.valkey]), /npm test|How are|package\.json/, "its tries hold no word of it");
	// Another note about the same repository has tries of its own.
	w.write([{ ...NOTE, title: "Another?" }]);
	assert.deepEqual((await w.pass()).results, [{ why: "unread" }]);
});

test("a note without sources asks nobody, so it takes no look and is not held back once the day's looks are gone", async () => {
	const w = world();
	for (let i = 0; i < RESIDENT_NOTE_LOOKS_A_DAY + 5; i++) {
		w.write([{ title: "a gap", text: `${i}${" ".repeat(9)}x` }]);
		await w.pass();
	}
	assert.equal(JSON.parse(w.valkey.get(residentNotesKey("desk"))).looks, 0);
	for (let i = 0; i < RESIDENT_NOTE_LOOKS_A_DAY; i++) {
		w.write([{ ...NOTE, title: `${i}?`, sources: ["gone.md"] }]);
		await w.pass();
	}
	w.write([NOTE, { title: "Who deploys?", text: "The owner." }]);
	assert.deepEqual((await w.pass()).results, [{ why: "limited" }, { kept: true }]);
	assert.equal(w.reads.length, RESIDENT_NOTE_LOOKS_A_DAY);
});

test("at most three notes a UTC day, whatever the resident writes: not with a new file, a restart, another worker or the file taken away", async () => {
	const w = world();
	const one = (i) => ({ title: `Question ${i}?`, text: "x" });
	w.write([one(1), one(2)]);
	await w.pass();
	w.write([one(3), one(4)]);
	assert.deepEqual((await w.pass()).results, [{ kept: true }, { why: "limited" }]);
	assert.deepEqual(w.said().today, { kept: RESIDENT_NOTES_A_DAY, most: RESIDENT_NOTES_A_DAY });
	rmSync(join(w.pages, "notes.json"));
	await w.pass();
	const other = world({ valkey: w.valkey, kept: w.kept, clock: w.clock });
	other.write([one(5)]);
	assert.deepEqual((await other.pass()).results, [{ why: "limited" }], "another worker reads the same count");
	other.judge = other.make();
	assert.deepEqual((await other.pass()).results, [{ why: "limited" }]);
	assert.equal(w.kept.length, 3);
	other.clock.now = Date.parse("2026-12-24T23:59:59Z");
	await other.pass();
	assert.equal(w.kept.length, 3);
	other.clock.now = Date.parse("2026-12-25T00:00:01Z");
	assert.deepEqual((await other.pass()).results, [{ kept: true }], "and there is room again after midnight, for the note that waited");
	assert.deepEqual(other.said().today, { kept: 1, most: 3 });
});

test("a note a person has already, or a full list, takes no place of the day", async () => {
	const w = world();
	for (const why of ["known", "full"]) {
		w.answer = why;
		w.write([{ ...NOTE, title: `${why}?` }]);
		assert.deepEqual((await w.pass()).results, [{ why }]);
		assert.deepEqual([w.said().today.kept, w.said().settled], [0, true]);
	}
});

test("a day's files are bounded as well: a resident that writes a new one at every pass asks its forge no more than so often", async () => {
	const w = world();
	for (let i = 0; i < RESIDENT_NOTE_LOOKS_A_DAY + 5; i++) {
		w.write([{ ...NOTE, title: `Question ${i}?`, sources: ["gone.md"] }]);
		await w.pass();
	}
	assert.equal(w.reads.length, RESIDENT_NOTE_LOOKS_A_DAY);
	assert.deepEqual(w.said().results, [{ why: "limited" }]);
	w.clock.now += DAY_MS;
	await w.pass();
	assert.equal(w.reads.length, RESIDENT_NOTE_LOOKS_A_DAY + 1);
});

test("one file is judged once: read again, after a restart, or by the next worker, it asks nothing", async () => {
	const w = world();
	w.write([NOTE]);
	await w.pass();
	await w.pass();
	w.judge = w.make();
	await w.pass();
	assert.deepEqual([w.reads.length, w.kept.length, w.logs.length], [1, 1, 1]);
	// The same words about another project are another question: the entry was moved to it.
	w.projects[1].members = [WEB];
	await w.pass({ project: "shop" });
	assert.deepEqual([w.kept.length, w.kept[1].project], [2, "shop"]);
	rmSync(w.inbox, { recursive: true });
	mkdirSync(w.inbox);
	await w.pass({ project: "shop" });
	assert.equal(w.said().today.kept, 2, "said again where the folder was made anew");
	// Taken away it is forgotten, but for the day's count: the same file again is a file to judge.
	rmSync(join(w.pages, "notes.json"));
	await w.pass({ project: "shop" });
	assert.deepEqual([w.said().digest, w.said().today.kept], [undefined, 2]);
	w.write([NOTE]);
	await w.pass({ project: "shop" });
	assert.equal(w.reads.length, 3);
});

test("a worker that lost the resident keeps nothing and says nothing, and a crash while a note is kept gives one less, never one more", async () => {
	const w = world();
	w.write([NOTE]);
	w.slow = async () => { w.held = false; };
	assert.deepEqual(await w.pass(), { skipped: true });
	assert.deepEqual([w.kept, existsSync(join(w.inbox, "notes.json"))], [[], false]);
	assert.equal(JSON.parse(w.valkey.get(residentNotesKey("desk"))).looks, 1, "what it asked its forge is counted all the same");
	w.held = true;
	w.slow = undefined;
	w.during = () => { throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); };
	assert.deepEqual(await w.pass(), { failed: "ECONNRESET" });
	assert.equal(JSON.parse(w.valkey.get(residentNotesKey("desk"))).kept, 1, "counted before it was kept");
	w.during = undefined;
	assert.deepEqual((await w.pass()).results, [{ kept: true }], "and the file is judged again");
	assert.equal(w.said().today.kept, 2);
	// What was tried before the crash was tried: the next pass reads nothing sooner for it.
	const far = world({ tips: {} });
	far.write([NOTE, { title: "Who deploys?", text: "The owner." }]);
	far.during = () => { throw new Error("gone"); };
	assert.deepEqual(await far.pass(), { failed: "error" });
	far.during = undefined;
	assert.deepEqual([(await far.pass()).results, far.reads.length], [[{ why: "unread" }, { kept: true }], 1]);
});

test("a slow forge holds one judgment of a resident, no pass waits for it, and a worker that stops lets it go", async () => {
	const w = world();
	w.write([NOTE]);
	let stop;
	w.slow = (signal) => new Promise((resolve) => { stop = resolve; signal.addEventListener("abort", resolve); });
	const first = w.pass();
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(await w.pass(), { skipped: true });
	stop();
	assert.deepEqual((await first).results, [{ kept: true }]);
	w.write([{ ...NOTE, title: "Another?" }]);
	const second = w.pass();
	await new Promise((resolve) => setImmediate(resolve));
	w.judge.close();
	assert.deepEqual(await second, { skipped: true });
	assert.deepEqual([w.kept.length, w.reads.length], [1, 2]);
	assert.deepEqual(await w.pass(), { skipped: true });
});

test("what is not known is not answered: projects this host cannot read, Valkey away, a file being written", async () => {
	const w = world();
	w.write([NOTE]);
	w.projects = null;
	assert.deepEqual(await w.pass(), { skipped: true });
	w.projects = [{ id: "web", members: [WEB] }];
	w.down = true;
	assert.deepEqual(await w.pass(), { failed: "ECONNREFUSED" });
	assert.deepEqual(w.logs.at(-1), ["resident_notes_failed", { name: "desk", code: "ECONNREFUSED" }]);
	w.down = false;
	assert.deepEqual(await w.pass({ file: { changing: true } }), { skipped: true });
	assert.deepEqual(readdirSync(w.inbox), []);
});

test("the file is reserved in /pages: never kept as a page, and read only for an entry with proposeNotes", () => {
	const root = tempDir("resident-notes-");
	const [residentsDir, storeDir] = ["residents", "store"].map((name) => join(root, name));
	const pages = join(residentsDir, "desk", "pages");
	mkdirSync(pages, { recursive: true });
	writeFileSync(join(pages, "notes.json"), JSON.stringify({ version: 1, notes: [NOTE] }));
	writeFileSync(join(pages, "report.md"), "# Report");
	const runtime = makeResidentPagesRuntime({ residentsDir, storeDir, limits: { maxFiles: 10, maxFileMb: 1, maxRunMb: 10 } });
	const entry = { name: "desk", pages: { maxFiles: null, maxFileMb: null }, project: "web" };
	const got = runtime.read({ ...entry, proposeNotes: true });
	assert.deepEqual([got.kept.map((f) => f.name), got.notesFile.notes[0].title], [["report.md"], NOTE.title]);
	assert.equal("notesFile" in runtime.read(entry), false);
	renameSync(join(pages, "notes.json"), join(pages, "other.json"));
	assert.deepEqual(runtime.read({ ...entry, proposeNotes: true }).notesFile, { absent: true });
});
