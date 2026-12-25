import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeResidentNotes, RESIDENT_NOTES_A_DAY } from "../../../worker/src/resident-notes.mjs";
import { readResidentNotesFile } from "../../../worker/src/resident-notes-file.mjs";
import { createDeskCommand, deskPrompt, notesFromAnswer, summarizeFeed } from "../src/desk.mjs";
import { NOTE_PROPOSE_TOOL, noteProposeShadow, NOTES_MAX } from "../src/note-propose.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { createResidentNotes, NOTE_WHY_WORDS, notesAnswerWords, proposeResidentNote, readNotesAnswer, residentNoteProblem } from "../src/resident-notes.mjs";
import { readResidentMode } from "../src/resident.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1317: a resident proposes notes too, by its own tool or its desk, through /pages/notes.json. The worker's own judge answers here.
const NOW = Date.parse("2026-12-24T10:00:00Z");
const NOTE = { title: "How are the tests run?", text: "npm test", sources: ["package.json"] };

function resident({ members = ["github:acme/web"], unread = false } = {}) {
	const root = tempDir("resident-notes-");
	const [pagesDir, inboxDir] = ["pages", "inbox"].map((name) => join(root, name));
	for (const dir of [pagesDir, inboxDir]) mkdirSync(dir);
	const seen = { tools: [], handlers: {} };
	createResidentNotes({ pagesDir, inboxDir }).factories[0].factory({ registerTool: (tool) => seen.tools.push(tool), on: (event, fn) => { seen.handlers[event] = fn; }, getAllTools: () => seen.all ?? [] });
	const valkey = new Map();
	const kept = [];
	const clock = { now: NOW };
	const worker = makeResidentNotes({
		redis: { get: async (key) => valkey.get(key) ?? null, set: async (key, value) => void valkey.set(key, value) }, store: { keep: async (note) => (kept.some((one) => one.id === note.id) ? "known" : (kept.push(note), "kept")) },
		projects: () => [{ id: "web", members }], serves: () => true, readRepository: async ({ paths }) => (unread ? { state: "unread", why: "refused" } : { state: "read", files: new Map(paths.map((path) => [path, "a".repeat(40)])) }), now: () => clock.now,
	});
	return { root, pagesDir, inboxDir, seen, kept, clock, call: async (args) => { const got = await seen.tools[0].execute("id", args); return { error: got.isError === true, text: got.content[0].text }; }, pass: () => worker.sync({ name: "desk", project: "web", file: readResidentNotesFile(pagesDir), inbox: inboxDir }), file: () => JSON.parse(readFileSync(join(pagesDir, "notes.json"), "utf8")).notes };
}

test("PI_RESIDENT_PROPOSE_NOTES: \"1\" or unset, and the tool is armed by it alone", () => {
	const env = { PI_RESIDENT: "1", PI_RESIDENT_NAME: "triage", PI_RESIDENT_SEGMENT_END_MS: "1767225600000" };
	assert.deepEqual([readResidentMode(env).proposeNotes, readResidentMode({ ...env, PI_RESIDENT_PROPOSE_NOTES: "1" }).proposeNotes], [false, true]);
	for (const bad of ["", "0", "true"]) assert.throws(() => readResidentMode({ ...env, PI_RESIDENT_PROPOSE_NOTES: bad }), (error) => error.piDispatchExit === EXIT_POLICY, bad);
	assert.throws(() => readResidentMode({ ...env, PI_PROPOSE_NOTES: "1" }), /takes no job input/, "a job's flag is none of a resident's");
	const runJob = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(runJob, /const notePropose = resident\?\.proposeNotes === true \? createResidentNotes\(\) : cfg\.proposeNotes \? createNotePropose\(\) : null;/);
	assert.match(runJob, /notes: resident\.proposeNotes === true,/);
	assert.equal(createResidentNotes({ pagesDir: join(tempDir("resident-notes-"), "none") }), null, "no pages folder, no tool");
});

test("a session that never ends uses its file again: notes stand beside the ones that wait, and once its worker settled them the next starts a new file", async () => {
	const r = resident();
	const first = await r.call(NOTE);
	assert.deepEqual([first.error, /only one that waits.*said nothing/.test(first.text)], [false, true], first.text);
	await r.call({ title: "Who deploys?", text: "The owner." });
	assert.deepEqual(r.file(), [NOTE, { title: "Who deploys?", text: "The owner." }]);
	await r.pass();
	assert.equal(r.kept.length, 2);
	assert.match((await r.call({})).text, /^Kept today: 2 of 3\. Your project holds: github:acme\/web\. Note 1 of your last ones: kept, for a person to read\./);
	await r.call({ title: "Which port?", text: "8080" });
	assert.equal(r.file().length, 1, "a new file");
	await r.pass();
	await r.call({ title: "Which host?", text: "one" });
	await r.pass();
	assert.equal(r.kept.length, RESIDENT_NOTES_A_DAY);
	for (const title of ["Two?", "Three?"]) assert.equal((await r.call({ title, text: "x" })).error, false);
	const over = await r.call({ title: "Four?", text: "x" });
	assert.deepEqual([over.error, r.file().length, /3 notes wait/.test(over.text)], [true, NOTES_MAX, true], over.text);
	r.clock.now += 86_400_000;
	await r.pass();
	assert.equal(r.kept.length, 6, "the three that waited, a day later");
});

test("a note its worker cannot read the files of holds its place for three tries and no longer, and one that has its answer holds none", async () => {
	const r = resident({ unread: true });
	for (const title of ["One?", "Two?", "Three?"]) await r.call({ ...NOTE, title });
	await r.pass();
	assert.match((await r.call({ title: "Good?", text: "x" })).text, /3 notes wait for your worker already/);
	for (let i = 0; i < 2; i++) { r.clock.now += 3_600_000; await r.pass(); }
	assert.match((await r.call({})).text, /could not be read in three tries.*without sources/);
	assert.equal((await r.call({ title: "Good?", text: "x" })).error, false);
	await r.call({ ...NOTE, title: "Four?" });
	await r.pass();
	assert.deepEqual([r.kept.map((n) => n.title), r.file().length], [["Good?"], 2]);
	await r.call({ title: "Fine?", text: "x" });
	assert.deepEqual(r.file().map((n) => n.title), ["Four?", "Fine?"], "the kept one gave its place up, though the other waits still");
});

test("what its worker would refuse is refused here with a word, and what its worker said is said again", async () => {
	const r = resident({ members: ["github:acme/web", "github:acme/api"] });
	for (const [args, word] of [[{ ...NOTE, text: "a\u200bb" }, /U\+200B/], [{ ...NOTE, about: "" }, /about must be/], [{ ...NOTE, about: 3 }, /about must be/], [{ ...NOTE, id: "x" }, /a note is/], [{ title: "x" }, /text must be/], [null, /a note is/]]) {
		const got = await r.call(args);
		assert.ok(got.error && word.test(got.text), got.text);
	}
	assert.equal(fs.existsSync(join(r.pagesDir, "notes.json")), false);
	await r.call(NOTE);
	await r.pass();
	assert.match((await r.call({})).text, /not kept: say in `about` which repository or folder/);
	await r.call({ ...NOTE, about: "github:acme/api" });
	await r.pass();
	assert.equal(r.kept[0].repo, "github:acme/api");
	assert.equal((await r.call({ ...NOTE, about: "github:acme/api" })).error, false);
	assert.deepEqual((await r.pass()).results, [{ kept: true }], "the same note again is the same file, judged once");
	fs.rmSync(join(r.inboxDir, "notes.json"));
	writeFileSync(join(r.inboxDir, "notes.json"), JSON.stringify({ version: 1, at: "x", refused: "no" }));
	assert.match((await r.call({})).text, /refused your last notes\.json: no/);
	for (const why of ["hidden", "gap", "no-member", "no-source", "not-here", "unread", "unreadable", "limited", "known", "full", "invalid"]) assert.ok(NOTE_WHY_WORDS[why], why);
	assert.match(notesAnswerWords({ about: [], today: null, results: [{ why: "constructor" }] }), /not kept: refused/);
});

test("another extension's note_propose is no resident's tool either", () => {
	const r = resident();
	const other = { name: NOTE_PROPOSE_TOOL, sourceInfo: { path: "/x.mjs" } };
	assert.equal(noteProposeShadow([other]), NOTE_PROPOSE_TOOL);
	r.seen.all = [other];
	assert.equal(r.seen.handlers.tool_call({ toolName: NOTE_PROPOSE_TOOL }).block, true);
});

test("a desk proposes through the same file: offered where its entry says so, told what became of the last ones, and not while the day is full", async () => {
	const r = resident();
	const facts = { summary: summarizeFeed([], NOW), lines: [], answers: [], questions: false };
	assert.doesNotMatch(deskPrompt(facts), /notes/);
	assert.match(deskPrompt({ ...facts, notes: "Kept today: 0 of 3." }), /"notes": \[\{"title"[\s\S]*Kept today: 0 of 3\./);
	assert.deepEqual(notesFromAnswer(JSON.stringify({ notes: [NOTE, { title: 3 }, { ...NOTE, text: "a\u200bb" }, ...Array.from({ length: 5 }, (_, i) => ({ title: `${i}?`, text: "x" }))] })).map((n) => n.title), [NOTE.title, "0?", "1?"]);
	for (const none of [null, "no json", "{}", "[]", JSON.stringify({ notes: {} })]) assert.deepEqual(notesFromAnswer(none), []);

	const dirs = { skillRoot: join(r.root, "skill"), stateDir: join(r.root, "state"), feedDir: join(r.root, "feed"), pagesDir: r.pagesDir, inboxDir: r.inboxDir };
	mkdirSync(join(dirs.skillRoot, "board"), { recursive: true });
	writeFileSync(join(dirs.skillRoot, "board", "SKILL.md"), "# Board");
	const run = async (notes, answers) => {
		const prompts = [];
		const logs = [];
		let clock = NOW;
		let handler;
		const openDurable = async () => ({ turn: async (prompt) => { prompts.push(prompt); return { text: JSON.stringify({ tone: "ok", summary: "x", blocks: [{ type: "text", text: "x" }], notes: answers[prompts.length - 1] }), status: "done" }; }, close: async () => {} });
		createDeskCommand({ modelRuntime: "rt", meter: { covers: () => true }, model: "a/b", notes, dirs, now: () => clock, openDurable, log: (event, fields) => logs.push([event, fields]), wait: async (ms) => { clock += ms; await r.pass(); }, stopped: () => prompts.length >= answers.length && clock > NOW + (answers.length * 10 - 1) * 60_000 })
			.factories[0].factory({ registerCommand: (_name, spec) => { handler = spec.handler; } });
		await handler("board every=10");
		return { prompts, logs };
	};
	const off = await run(false, [[NOTE]]);
	assert.deepEqual([fs.existsSync(join(r.pagesDir, "notes.json")), /notes/.test(off.prompts[0])], [false, false], "an entry without the switch writes none, whatever its model says");
	const { prompts, logs } = await run(true, [[NOTE], [NOTE, { title: "Who?", text: "Us." }, { title: "Where?", text: "Here." }], [{ title: "More?", text: "x" }]]);
	assert.match(prompts[0], /Kept today: 0 of 3\. Your project holds: github:acme\/web\./);
	assert.match(prompts[1], /Kept today: 1 of 3\..*Note 1 of your last ones: kept/);
	assert.doesNotMatch(prompts[2], /"notes"/, "three were kept: none is asked for");
	assert.deepEqual(r.kept.map((n) => n.title), [NOTE.title, "Who?", "Where?"], "one of them again is one a person has, and the fourth was not asked for");
	assert.deepEqual(logs.filter(([event]) => event === "desk_notes"), [["desk_notes", { proposed: 1, waiting: 0 }], ["desk_notes", { proposed: 3, waiting: 0 }]]);
});

test("the digest the tool compares is the worker's own, of the file's bytes", async () => {
	const r = resident();
	assert.deepEqual([proposeResidentNote(NOTE, r), proposeResidentNote(NOTE, r)], [{ waiting: 1 }, { waiting: 1 }], "one note, said twice");
	await r.pass();
	const text = readFileSync(join(r.pagesDir, "notes.json"), "utf8");
	assert.equal(readNotesAnswer(r.inboxDir).digest, createHash("sha256").update(text).digest("hex"));
	assert.equal(residentNoteProblem(JSON.parse(text).notes[0]), null);
});
