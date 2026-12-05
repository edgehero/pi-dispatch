import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DESK_EVERY_DEFAULT, assertMeteredRuntime, createDeskCommand, deskPrompt, fallbackPage, openPiDurable, pageFromAnswer, parseDeskArgs, readDeskSkill, readFeedSince, readInboxAnswers, summarizeFeed } from "../src/desk.mjs";
import { deskCycle } from "./fixtures/desk-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-05T12:00:00Z");
const DAY = "2026-12-05";
const line = (over) => JSON.stringify({ v: 1, ts: `${DAY}T10:00:00.000Z`, writer: "worker", host: "mini1", ...over });
const target = (number) => ({ repo: "github:acme/web", type: "issue", number });

test("a desk's command is /desk <skill> [every=<10 to 1440 minutes>]", () => {
	assert.deepEqual(parseDeskArgs("triage-board"), { skill: "triage-board", everyMin: DESK_EVERY_DEFAULT });
	assert.deepEqual(parseDeskArgs("board every=30"), { skill: "board", everyMin: 30 });
	for (const bad of ["", "../etc", "board every=5", "board every=2000", "board; rm", "Board"]) assert.throws(() => parseDeskArgs(bad), /desk/, bad);
});

test("a desk's instructions are its starter's desk/<skill>/SKILL.md, a regular file within its bound, frontmatter dropped", () => {
	const root = tempDir("desk-skill-");
	fs.mkdirSync(join(root, "board"));
	fs.writeFileSync(join(root, "board", "SKILL.md"), "---\nname: board\ndescription: d\n---\n\n# Board\nShow numbers.\n");
	assert.equal(readDeskSkill("board", { root }), "# Board\nShow numbers.");
	assert.throws(() => readDeskSkill("missing", { root }), /not in its starter's desk/);
	fs.mkdirSync(join(root, "linked"));
	fs.symlinkSync("/etc/hosts", join(root, "linked", "SKILL.md"));
	assert.throws(() => readDeskSkill("linked", { root }), /not a file/);
});

test("the feed is read after its cursor across day files, a cut last line kept for the next read, and the inbox once per answer", () => {
	const dir = tempDir("desk-feed-");
	fs.writeFileSync(join(dir, "2026-12-04.jsonl"), `${line({ event: "started", ts: "2026-12-04T09:00:00Z" })}\n`);
	fs.writeFileSync(join(dir, `${DAY}.jsonl`), `${line({ event: "started", target: target(1) })}\nnot json\n${line({ event: "ended", outcome: "completed", target: target(1) })}\n{"cut`);
	const first = readFeedSince(dir, null);
	assert.equal(first.lines.length, 3);
	assert.deepEqual(readFeedSince(dir, first.cursor).lines, [], "nothing new");
	fs.appendFileSync(join(dir, `${DAY}.jsonl`), `":1}\n${line({ event: "ended", outcome: "failed", reason: "test-failed", target: target(2) })}\n`);
	const next = readFeedSince(dir, first.cursor);
	assert.deepEqual(next.lines.map((l) => l.event ?? "cut"), ["cut", "ended"], "the finished line, then the new one");
	const inbox = tempDir("desk-inbox-");
	fs.writeFileSync(join(inbox, `000001-${"a".repeat(32)}.json`), JSON.stringify({ v: 1, id: "a", mode: "answer", source: "console", content: { key: "retry", generation: 1, answer: { choice: "leave" } } }));
	const read = readInboxAnswers(inbox, []);
	assert.deepEqual(read.answers, [{ key: "retry", answer: { choice: "leave" } }]);
	assert.deepEqual(readInboxAnswers(inbox, read.seen).answers, [], "an answer is read once");
});

test("the feed's facts: today's runs, what finished, what needs a look and the spend; the fallback page says only those", () => {
	const lines = [
		{ ts: `${DAY}T09:00:00Z`, event: "started", target: target(1) },
		{ ts: `${DAY}T09:30:00Z`, event: "ended", outcome: "completed", costMicros: 100000, settledMicros: 120000, target: target(1) },
		{ ts: `${DAY}T10:00:00Z`, event: "ended", outcome: "failed", reason: "test-failed", costMicros: 50000, target: target(2) },
		{ ts: `${DAY}T10:05:00Z`, event: "parked", target: target(3) },
		{ ts: "2026-12-04T10:00:00Z", event: "ended", outcome: "completed", costMicros: 999999, target: target(9) },
	];
	const s = summarizeFeed(lines, NOW);
	assert.deepEqual([s.runs, s.completed, s.needsLook, s.parked, s.spentMicros], [1, 1, 1, 1, 170000]);
	const page = fallbackPage(s, "2026-12-05T12:00:00.000Z");
	assert.equal(page.tone, "attention");
	assert.deepEqual(page.blocks[0].items.map((i) => i.value), [1, 1, 2, "$0.17"]);
	assert.deepEqual(page.blocks[1].rows.map((r) => r[0]), ["github:acme/web#3", "github:acme/web#2"]);
	assert.equal(fallbackPage(summarizeFeed([], NOW), "x").summary, "All quiet today.");
	const prompt = deskPrompt({ summary: s, lines, answers: [{ key: "retry", answer: { choice: "leave" } }], questions: false });
	assert.match(prompt, /Answer with one JSON object/);
	assert.match(prompt, /"item":"github:acme\/web#2"/);
	assert.doesNotMatch(prompt, /question \{key/, "no question block offered without questions");
});

test("the model's page is held to the page's caps: unknown blocks dropped, words cut, questions only where asked and three at most", () => {
	const text = "Here it is:\n```json\n" + JSON.stringify({ tone: "ok", summary: "x".repeat(300), blocks: [{ type: "numbers", items: [{ label: "Runs", value: 3, tone: "attention" }] }, { type: "html", html: "<script>" }, { type: "text", text: "y".repeat(3000) }, ...[1, 2, 3, 4].map((n) => ({ type: "question", key: `q${n}`, cue: "decision", options: "choice", question: "Leave it?", choices: [{ key: "yes", label: "Yes" }, { key: "no", label: "No" }] }))] }) + "\n```";
	const page = pageFromAnswer(text, { questions: true, nowIso: "t" });
	assert.equal(page.summary.length, 200);
	assert.deepEqual(page.blocks.map((b) => b.type), ["numbers", "text", "question", "question", "question"]);
	assert.equal(page.blocks[1].text.length, 2000);
	assert.deepEqual(pageFromAnswer(text, { questions: false, nowIso: "t" }).blocks.map((b) => b.type), ["numbers", "text"]);
	for (const bad of [null, "no json here", "{\"blocks\": 3}", "{\"blocks\": [{\"type\": \"html\"}]}"]) assert.equal(pageFromAnswer(bad, { nowIso: "t" }), null, String(bad));
});

test("a desk reaches its model only through the meter the runner installed", () => {
	const runtime = {};
	assert.throws(() => assertMeteredRuntime(null, runtime), /desk-unmetered|meter/);
	assert.throws(() => assertMeteredRuntime({ covers: () => false }, runtime), /not one it covers/);
	assert.doesNotThrow(() => assertMeteredRuntime({ covers: (r) => r === runtime }, runtime));
});

test("the /desk command: one turn per cycle under the cycle's id, the page written whole, its state kept, a refused turn still writing the feed's page", async () => {
	const root = tempDir("desk-command-");
	const dirs = { skillRoot: join(root, "starter"), stateDir: join(root, "state"), feedDir: join(root, "feed"), pagesDir: join(root, "pages"), inboxDir: join(root, "inbox") };
	for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
	fs.mkdirSync(join(dirs.skillRoot, "board"));
	fs.writeFileSync(join(dirs.skillRoot, "board", "SKILL.md"), "# Board\n");
	fs.writeFileSync(join(dirs.feedDir, `${DAY}.jsonl`), `${line({ event: "started", target: target(1) })}\n`);
	const turns = [];
	let opened = null;
	const answers = [JSON.stringify({ summary: "First page.", blocks: [{ type: "text", text: "one" }] }), new Error("refused")];
	const openDurable = async (args) => {
		opened = args;
		return { turn: async (content, requestId) => { turns.push({ requestId, content }); const a = answers.shift(); if (a instanceof Error) throw a; return { text: a, status: "done" }; }, close: async () => {} };
	};
	let cycles = 0;
	let clock = NOW;
	let handler = null;
	const pages = [];
	const realRename = fs.renameSync;
	const watchPage = { ...fs, renameSync: (a, b) => { realRename(a, b); if (b.endsWith("page.json")) { pages.push(JSON.parse(fs.readFileSync(b, "utf8"))); cycles += 1; } } };
	// The wait between cycles moves the clock, so ten minutes pass in two polls' worth of steps.
	const wired = createDeskCommand({ modelRuntime: "rt", meter: { covers: (r) => r === "rt" }, model: "openrouter/qwen/qwen3-coder", dirs, fs: watchPage, now: () => clock, openDurable, wait: async (ms) => { clock += ms; }, stopped: () => cycles >= 2 });
	wired.factories[0].factory({ registerCommand: (name, spec) => { assert.equal(name, "desk"); handler = spec.handler; } });
	await handler("board every=10");
	assert.equal(opened.path, join(dirs.stateDir, "durable.sqlite"));
	assert.equal(opened.instructions, "# Board");
	assert.deepEqual(turns.map((t) => t.requestId), ["cycle-0", "cycle-1"]);
	assert.deepEqual(pages.map((p) => p.summary), ["First page.", "All quiet today."], "a refused turn writes the feed's page");
	assert.equal(JSON.parse(fs.readFileSync(join(dirs.stateDir, "desk.json"), "utf8")).cycle, 2);
	let keylessOpened = 0;
	let keylessPages = 0;
	const keylessFs = { ...fs, renameSync: (a, b) => { realRename(a, b); if (b.endsWith("page.json")) keylessPages += 1; } };
	const keyless = createDeskCommand({ modelRuntime: "rt", meter: { covers: (r) => r === "rt" }, model: undefined, dirs, fs: keylessFs, openDurable: async () => { keylessOpened += 1; return null; }, now: () => clock, wait: async (ms) => { clock += ms; }, stopped: () => keylessPages >= 1 });
	keyless.factories[0].factory({ registerCommand: (name, spec) => { handler = spec.handler; } });
	await handler("board");
	assert.deepEqual([keylessOpened, keylessPages], [0, 1], "the keyless rest of a spent day: the feed's page, no model opened");
	const refused = createDeskCommand({ modelRuntime: "rt", meter: { covers: () => false }, model: "a/b", dirs, openDurable });
	refused.factories[0].factory({ registerCommand: (name, spec) => { handler = spec.handler; } });
	await assert.rejects(handler("board"), /desk-unmetered|meter/);
});

test("pi-durable as pinned: a turn kept over SQLite is rejoined after a reopen under the same id without a second call, and each answer starts the context afresh", async () => {
	const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
	const dir = tempDir("desk-durable-");
	const calls = [];
	const model = { provider: "stub", id: "m1", api: "openai-completions", name: "m1", input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 1000, reasoning: false };
	const models = {
		getModel: (p, id) => (p === "stub" && id === "m1" ? model : undefined),
		getAuth: async () => undefined,
		streamSimple: (m, context) => {
			calls.push(context.messages.length);
			const s = createAssistantMessageEventStream();
			const msg = { role: "assistant", content: [{ type: "text", text: `answer ${calls.length}` }], api: m.api, provider: m.provider, model: m.id, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 };
			queueMicrotask(() => { s.push({ type: "start", partial: msg }); s.push({ type: "done", reason: "stop", message: msg }); s.end(msg); });
			return s;
		},
	};
	const path = join(dir, "durable.sqlite");
	const first = await openPiDurable({ path, models, model: "stub/m1", instructions: "Be a desk." });
	assert.deepEqual(await first.turn("cycle 0", "cycle-0"), { text: "answer 1", status: "done" });
	assert.deepEqual(await first.turn("cycle 1", "cycle-1"), { text: "answer 2", status: "done" });
	await first.close();
	const reopened = await openPiDurable({ path, models, model: "stub/m1", instructions: "Be a desk." });
	assert.deepEqual(await reopened.turn("cycle 1", "cycle-1"), { text: "answer 2", status: "done" }, "the same id finds the kept answer");
	await reopened.close();
	assert.deepEqual(calls, [2, 2], "two calls in all, each with the same short context");
});

test("the desk capability's own proof: metered and priced under the cap, refused before a request at a cap of 0 and for a model off the list (issue #1193)", async () => {
	const pi = await import("@earendil-works/pi-coding-agent");
	const ok = await deskCycle({ pi });
	try {
		assert.deepEqual(ok.errors, []);
		assert.equal(ok.seen.length, 1);
		assert.equal(ok.page.summary, "One fix finished well today.");
		assert.ok(ok.meter.usageSnapshot().models.find((m) => m.model === "m1").cost > 0);
	} finally {
		fs.rmSync(ok.root, { recursive: true, force: true });
	}
	for (const over of [{ maxCostMicros: 0 }, { allowedModels: [{ provider: "openai", model: "gpt-5.5" }] }]) {
		const r = await deskCycle({ pi, ...over });
		try {
			assert.equal(r.seen.length, 0, JSON.stringify(over));
			assert.equal(r.page.blocks[0].type, "numbers");
		} finally {
			fs.rmSync(r.root, { recursive: true, force: true });
		}
	}
});
