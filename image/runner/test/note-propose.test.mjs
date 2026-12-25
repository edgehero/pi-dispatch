import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NOTES_LIMITS, parseNotes } from "../../../worker/src/knowledge-notes.mjs";
import * as worker from "../../../worker/src/unseen.mjs";
import { parseRunnerEnv } from "../src/config.mjs";
import { createNotePropose, NOTE_PATH_BYTES, NOTE_PROPOSE_TOOL, NOTE_SOURCES_MAX, NOTE_TEXT_BYTES, NOTE_TITLE_BYTES, noteProblem, noteProposeShadow, NOTES_MAX } from "../src/note-propose.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { RESIDENT_REFUSED_ENV } from "../src/resident.mjs";
import * as ours from "../src/unseen.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1317: the tool a run proposes a note about its project with. The worker's own reader is what its file has to pass.
const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "m", PI_MAX_TURNS: "5", PI_MAX_TOKENS: "1000" };

function session() {
	const root = tempDir("note-propose-");
	for (const dir of ["outbox", "workspace/docs"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "workspace/docs/testing.md"), "x");
	symlinkSync("/etc/hosts", join(root, "workspace/link.md"));
	const seen = { tools: [], handlers: {} };
	const { factories } = createNotePropose({ outbox: join(root, "outbox"), workspace: join(root, "workspace") });
	factories[0].factory({ registerTool: (tool) => seen.tools.push(tool), on: (event, fn) => { seen.handlers[event] = fn; }, getAllTools: () => seen.all ?? [] });
	const call = (args) => seen.tools[0].execute("id", args);
	return { seen, call, file: () => readFileSync(join(root, "outbox/notes.json"), "utf8"), outbox: join(root, "outbox") };
}
const NOTE = { title: "How are the tests run?", text: "npm test", sources: ["docs/testing.md"] };

test("PI_PROPOSE_NOTES: absent or empty is off, \"1\" is on, \"only\" too for a forge job, anything else is a config error", () => {
	assert.equal(parseRunnerEnv(BASE).proposeNotes, null);
	assert.equal(parseRunnerEnv({ ...BASE, PI_PROPOSE_NOTES: "" }).proposeNotes, null);
	for (const on of ["1", "only"]) assert.equal(parseRunnerEnv({ ...BASE, PI_PROPOSE_NOTES: on }).proposeNotes, on);
	for (const bad of ["0", "true", "2"]) assert.throws(() => parseRunnerEnv({ ...BASE, PI_PROPOSE_NOTES: bad }), (error) => error.piDispatchExit === EXIT_POLICY, bad);
});

test("the session has the tool only where the worker armed it, and a resident handed the flag is refused", () => {
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_PROPOSE_NOTES"));
	const runJob = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(runJob, /cfg\.proposeNotes \? createNotePropose\(\) : null;/);
	assert.match(runJob, /noteProposeShadow\(session\.getAllTools\(\)\)/);
});

test("the tool's bounds are the worker's", () => {
	assert.deepEqual([NOTES_MAX, NOTE_TITLE_BYTES, NOTE_TEXT_BYTES, NOTE_SOURCES_MAX, NOTE_PATH_BYTES], [NOTES_LIMITS.notes, NOTES_LIMITS.titleBytes, NOTES_LIMITS.textBytes, NOTES_LIMITS.sources, 512]);
});

test("three notes are written as the worker reads them, and a fourth is refused and changes nothing", async (t) => {
	const s = session();
	for (let i = 1; i <= NOTES_MAX; i++) {
		const got = await s.call({ ...NOTE, title: `Question ${i}?`, ...(i === 2 && { sources: undefined }) });
		assert.equal(got.isError, undefined, got.content[0].text);
		assert.equal(parseNotes(s.file()).length, i);
	}
	assert.deepEqual(parseNotes(s.file())[0], { title: "Question 1?", text: "npm test", sources: ["docs/testing.md"] });
	const before = s.file();
	assert.equal((await s.call(NOTE)).isError, true);
	assert.equal(s.file(), before);
});

test("what the worker would refuse is refused here with a word for the model, and no file is written", async (t) => {
	const s = session();
	for (const [what, over] of Object.entries({
		"no title": { title: " " }, "two lines": { title: "a\nb" }, "a long title": { title: "x".repeat(NOTE_TITLE_BYTES + 1) }, "a long text": { text: "ü".repeat(NOTE_TEXT_BYTES / 2 + 1) }, "hidden text": { text: "a\u202eb" }, "text in tag characters": { text: "npm test\u{e0041}" }, "a title with a joiner": { title: "a\u200db" }, "a path with a filler": { sources: ["docs/testing.md\u3164"] }, "words out of sight": { text: `a${"\n".repeat(6)}b` },
		"a path outside": { sources: ["../x"] }, "an absolute path": { sources: ["/etc/hosts"] }, "git's own": { sources: [".git/config"] }, "one twice": { sources: ["docs/testing.md", "docs/testing.md"] }, "five": { sources: ["a", "b", "c", "d", "e"] },
		"a project": { project: "shop" }, "a file that is not there": { sources: ["docs/none.md"] }, "a link": { sources: ["link.md"] }, "a folder": { sources: ["docs"] },
	})) {
		const got = await s.call({ ...NOTE, ...over });
		assert.equal(got.isError, true, what);
		assert.match(got.content[0].text, /^not proposed: /, what);
	}
	assert.throws(() => s.file(), /ENOENT/);
	assert.equal(noteProblem(NOTE), null);
});

test("what nobody sees is judged as the worker judges it: the same code, and the same answer for every character", () => {
	const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
	const code = (text, from, to) => text.slice(text.indexOf(from), to === null ? undefined : text.indexOf(to)).trim();
	assert.equal(code(source("../src/unseen.mjs"), "/**\n * The three flags", null), code(source("../../../worker/src/unseen.mjs"), "/**\n * The three flags", "const SEEN_OR_HIDDEN_RE"));
	for (let point = 0; point <= 0x10ffff; point += 1) {
		const text = `a${String.fromCodePoint(point)}b`;
		if (ours.outOfSight(text) !== worker.outOfSight(text)) assert.fail(`U+${point.toString(16)}`);
	}
	assert.equal(noteProblem({ ...NOTE, text: "npm test\r\n\tnode 22 👩‍💻" }), null, "a tab, a form's line ends and an emoji are fine");
	assert.match(noteProblem({ ...NOTE, text: "npm test\u{e0041}" }), /^text has a character nobody sees \(U\+E0041\)/);
});

test("another extension's tool of the name is refused its call, and found before the prompt", (t) => {
	const s = session();
	const ours = { name: NOTE_PROPOSE_TOOL, sourceInfo: { path: "<inline:job-note-propose>" } };
	const theirs = { name: NOTE_PROPOSE_TOOL, sourceInfo: { path: "/workspace/x.ts" } };
	assert.equal(noteProposeShadow([ours]), null);
	assert.equal(noteProposeShadow([ours, theirs]), NOTE_PROPOSE_TOOL);
	s.seen.all = [theirs];
	assert.equal(s.seen.handlers.tool_call({ toolName: NOTE_PROPOSE_TOOL }).block, true);
	s.seen.all = [ours];
	assert.equal(s.seen.handlers.tool_call({ toolName: NOTE_PROPOSE_TOOL }), undefined);
	assert.equal(s.seen.handlers.tool_call({ toolName: "bash" }), undefined);
});
