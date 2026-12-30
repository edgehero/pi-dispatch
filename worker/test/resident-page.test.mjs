import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { FORGE_KINDS } from "../src/forges.mjs";
import { QUESTION_CAP_PER_FLOW, QUESTION_CAP_PER_RESIDENT, QUESTION_RESIDENT_READ_MAX } from "../src/question-record.mjs";
import { RESIDENT_PAGE_BLOCKS, RESIDENT_PAGE_CAPS, RESIDENT_PAGE_FORGES, RESIDENT_PAGE_MAX_BYTES, RESIDENT_PAGE_QUESTION_BYTES, RESIDENT_PAGE_QUESTIONS_MAX, RESIDENT_PAGE_REFUSALS, RESIDENT_PAGE_TODO_VERSION, RESIDENT_PAGE_TONES, RESIDENT_PAGE_VERSION, RESIDENT_PAGE_VERSIONS, judgeResidentPage, residentRequestForge, residentPageCounts, residentPageItemOf, residentPageMaxBytes, residentPageQuestions } from "../src/resident-page.mjs";

// A resident's living page (issue #1164): page.json judged against the format, version 1, every rule refusing the whole
// page, a question block named apart, the strings cleaned of the resident's secrets, and the design's example taken.

const KEY = "sk-or-test-0123456789abcdef";
const PAGE = Object.freeze({
	version: 1,
	updatedAt: "2026-11-30T09:00:00Z",
	tone: "ok",
	summary: "Sorted 18 issues today.",
	blocks: [
		{ type: "numbers", items: [{ label: "Sorted today", value: 18 }, { label: "Waiting", value: 1, tone: "attention" }] },
		{ type: "table", title: "Latest", columns: ["Issue", "As", "When", "State", "Count"], rows: [[{ item: "github:acme/api#145" }, "bug", { time: "2026-11-30T08:59:00Z" }, { status: "ok", text: "taken" }, 3], [{ job: "gh-03a9" }, "fix", { time: "2026-11-30T08:00:00Z" }, { status: "idle" }, -1]] },
		{ type: "list", title: "How it sorts", items: ["A stack trace makes a bug."] },
		{ type: "text", text: "Two paragraphs.\nThe second one." },
	],
});
const judge = (page, opts) => judgeResidentPage(Buffer.from(typeof page === "string" ? page : JSON.stringify(page)), opts);
const withBlock = (block) => ({ ...PAGE, blocks: [block] });
const refuses = (page, reason, why) => assert.deepEqual(judge(page), { refused: reason }, why ?? JSON.stringify(page).slice(0, 120));

test("a page in the format is taken, frozen, with its head: tone, summary, its own time and the counts per kind (#1164)", () => {
	const got = judge(PAGE);
	assert.deepEqual(got.page, PAGE);
	assert.ok(Object.isFrozen(got.page) && Object.isFrozen(got.page.blocks[1].rows[0]));
	assert.deepEqual(got.head, { tone: "ok", summary: "Sorted 18 issues today.", updatedAt: "2026-11-30T09:00:00Z", counts: { blocks: 4, numbers: 1, tables: 1, rows: 2, lists: 1, texts: 1, questions: 0 } });
	assert.deepEqual(residentPageCounts({ blocks: [] }), { blocks: 0, numbers: 0, tables: 0, rows: 0, lists: 0, texts: 0, questions: 0 });
	assert.deepEqual([...RESIDENT_PAGE_TONES], ["ok", "attention", "failed", "idle"]);
	assert.deepEqual([...RESIDENT_PAGE_BLOCKS], ["numbers", "table", "list", "text", "question"]);
	assert.deepEqual([...RESIDENT_PAGE_REFUSALS], ["page-too-big", "page-invalid", "page-question-unsupported", "page-questions-too-many"]);
	assert.equal(RESIDENT_PAGE_MAX_BYTES, 65536);
	assert.deepEqual(RESIDENT_PAGE_FORGES, FORGE_KINDS, "an item names one of the forges the worker runs jobs on");
});

test("the file: at most 64 KiB (page-too-big), valid UTF-8 JSON of one object, else page-invalid (#1164)", () => {
	const filler = "x".repeat(1900);
	const big = { ...PAGE, blocks: Array.from({ length: 20 }, () => ({ type: "list", title: "t", items: Array(2).fill(filler) })) };
	assert.ok(JSON.stringify(big).length > RESIDENT_PAGE_MAX_BYTES, "the premise");
	refuses(big, "page-too-big");
	assert.deepEqual(judgeResidentPage(Buffer.alloc(RESIDENT_PAGE_MAX_BYTES + 1, 0x20)), { refused: "page-too-big" });
	refuses("{ not json", "page-invalid");
	refuses("[]", "page-invalid");
	refuses("null", "page-invalid");
	assert.deepEqual(judgeResidentPage(Buffer.from([0x7b, 0xff, 0x7d])), { refused: "page-invalid" }, "not UTF-8");
	assert.deepEqual(judgeResidentPage("{}"), { refused: "page-invalid" }, "bytes only");
});

test("the top level: version 1 to 5, a UTC time to the second, a tone, one line of at most 200 characters, at most 20 blocks (#1164, #1462, #1743)", () => {
	for (const [over, why] of [
		[{ version: 6 }, "a newer version"],
		[{ version: 0 }, "no version there is"],
		[{ version: "1" }, "a string version"],
		[{ updatedAt: "2026-11-30T09:00:00.000Z" }, "fractional seconds"],
		[{ updatedAt: "2026-11-30T09:00:00+00:00" }, "an offset, not Z"],
		[{ updatedAt: "2026-02-30T09:00:00Z" }, "a date that does not exist"],
		[{ tone: "warning" }, "a tone outside the four"],
		[{ summary: "one\ntwo" }, "a summary of two lines"],
		[{ summary: "x".repeat(201) }, "201 characters"],
		[{ summary: 7 }, "not a string"],
		[{ blocks: Array(21).fill({ type: "text", text: "x" }) }, "21 blocks"],
		[{ blocks: {} }, "blocks not a list"],
		[{ extra: true }, "a field the page does not hold"],
	]) refuses({ ...PAGE, ...over }, "page-invalid", why);
	const { summary, ...noSummary } = PAGE;
	refuses(noSummary, "page-invalid", "a missing field");
	assert.ok(judge({ ...PAGE, summary: "é".repeat(200) }).page, "200 characters, counted as characters");
	assert.ok(judge({ ...PAGE, blocks: [] }).page, "no block at all is a page");
});

test("each block held to its rule: numbers, a table and its cells, a list, a text; anything else refuses the page (#1164)", () => {
	const C = RESIDENT_PAGE_CAPS;
	const table = (rows, over = {}) => ({ type: "table", title: "t", columns: ["a"], rows, ...over });
	for (const [block, why] of [
		[{ type: "numbers", items: [] }, "no number"],
		[{ type: "numbers", items: Array(C.numbers + 1).fill({ label: "n", value: 1 }) }, "seven numbers"],
		[{ type: "numbers", items: [{ label: "x".repeat(41), value: 1 }] }, "a label of 41"],
		[{ type: "numbers", items: [{ label: "n", value: 1.5 }] }, "a value that is no integer"],
		[{ type: "numbers", items: [{ label: "n", value: 1, tone: "red" }] }, "a number's tone"],
		[{ type: "numbers", items: [{ label: "n", value: 1, href: "x" }] }, "a number's field it does not hold"],
		[table([], { columns: [] }), "no column"],
		[table([], { columns: Array(7).fill("c") }), "seven columns"],
		[table(Array(51).fill(["x"])), "51 rows"],
		[table([["a", "b"]]), "a row longer than the columns"],
		[table([["x".repeat(81)]]), "a text cell of 81"],
		[table([[true]]), "a boolean cell"],
		[table([[null]]), "a null cell"],
		[table([[{ item: "github:acme/api" }]]), "an item with no number"],
		[table([[{ item: "gitea:acme/api#1" }]]), "an item on a forge the worker does not run"],
		[table([[{ item: "github:acme/api#1", job: "x" }]]), "two kinds in one cell"],
		[table([[{ job: "-x" }]]), "a run id that is none"],
		[table([[{ time: "2026-11-30T09:00:00.5Z" }]]), "a time with a fraction"],
		[table([[{ status: "ok", text: "x".repeat(41) }]]), "a status text of 41"],
		[table([[{ status: "green" }]]), "a status that is no tone"],
		[table([[{ link: "https://x" }]]), "a kind of cell the page does not hold"],
		[table([["a\tb"]]), "a control character"],
		[{ type: "table", title: "x".repeat(81), columns: ["a"], rows: [] }, "a title of 81"],
		[{ type: "list", title: "t", items: Array(21).fill("x") }, "21 items"],
		[{ type: "list", title: "t", items: ["x".repeat(2001)] }, "an item of 2,001"],
		[{ type: "text", text: "x".repeat(2001) }, "a text of 2,001"],
		[{ type: "text", text: "a\u0000b" }, "a NUL in a text"],
		[{ type: "chart", data: [] }, "a block type the page does not hold"],
		[{ text: "no type" }, "no type"],
	]) refuses(withBlock(block), "page-invalid", why);
	assert.ok(judge(withBlock(table([[{ item: "gitlab:group/sub/project#12" }]]))).page, "a GitLab item in a subgroup");
	assert.ok(judge(withBlock(table([[{ item: "forgejo:acme/api#1" }], [{ item: "azure:acme/api#2" }]]))).page);
});

test("a question block is refused by its own word, wherever it is and whatever else the page holds, where the entry asks no questions (#1164, #1166)", () => {
	const ask = { type: "question", key: "route", cue: "decision", options: "approve-decline", question: "Ship it?" };
	refuses({ ...PAGE, blocks: [...PAGE.blocks, ask] }, "page-question-unsupported");
	refuses({ ...PAGE, blocks: [ask, { type: "chart" }] }, "page-question-unsupported", "named first, beside another problem");
	assert.deepEqual(judge({ ...PAGE, blocks: [...PAGE.blocks, ask] }, { questions: false }), { refused: "page-question-unsupported" });
	assert.ok(judge({ ...PAGE, blocks: [...PAGE.blocks, ask] }, { questions: true }).page, "taken where its entry says pages.questions");
});

// Issue #1166: questions on the living page, taken where the entry asks questions.
const ASK = Object.freeze({ type: "question", key: "api-140-route", cue: "decision", options: "choice", item: "github:acme/api#140", question: "acme/api#140 reads as both a bug and a feature request. Which queue should it go to?", choices: [{ key: "fix", label: "Queue a fix" }, { key: "review", label: "Queue a review" }, { key: "skip", label: "Leave it" }] });
const asking = (...blocks) => judge({ ...PAGE, blocks: [...PAGE.blocks, ...blocks] }, { questions: true });

test("a question block holds a key, a skill's cue and options (choice with its choices), up to 4,000 characters and an optional item, each refusing the page when it is not one (#1166)", () => {
	const got = asking(ASK, { type: "question", key: "needs-repro", cue: "owner-decision", options: "approve-decline", question: "Label issues that have no steps to reproduce as needs-repro?" }, { type: "question", key: "why", cue: "input", options: "free-text", question: "x".repeat(4000) });
	assert.ok(got.page, JSON.stringify(got));
	assert.equal(got.head.counts.questions, 3);
	for (const [block, why] of [
		[{ ...ASK, key: "Route" }, "a key outside the question key's pattern"],
		[{ ...ASK, cue: "urgent" }, "a cue the closed list does not hold"],
		[{ ...ASK, options: "ranked" }, "an option the closed list does not hold"],
		[{ ...ASK, cue: "action", options: "todo", choices: undefined }, "a To do on a version 1 page, which an older worker reads the same way (issue #1462)"],
		[{ ...ASK, cue: "action" }, "a To do's cue alone"],
		[{ ...ASK, options: "todo", choices: undefined }, "a To do's options alone"],
		[{ ...ASK, choices: undefined }, "choice without its choices"],
		[{ ...ASK, options: "free-text" }, "choices without choice"],
		[{ ...ASK, choices: [{ key: "fix", label: "Queue a fix" }] }, "one choice"],
		[{ ...ASK, choices: [...ASK.choices, { key: "a", label: "A" }, { key: "b", label: "B" }] }, "five choices"],
		[{ ...ASK, choices: [{ key: "fix", label: "x" }, { key: "fix", label: "y" }] }, "two choices of one key"],
		[{ ...ASK, question: "" }, "no question"],
		[{ ...ASK, question: "x".repeat(4001) }, "a question past 4,000 characters"],
		[{ ...ASK, item: "github:acme#1" }, "an item that is not one"],
		[{ ...ASK, title: "extra" }, "a field no question block holds"],
		[{ ...ASK, question: "a\u0000b" }, "a control character in the question"],
	]) assert.deepEqual(asking(block), { refused: "page-invalid" }, why);
	assert.deepEqual(asking(ASK, { ...ASK, question: "Again?" }), { refused: "page-invalid" }, "two blocks of one key would ask one record twice");
});

/** `n` distinct question blocks, each `bytes` long or about it: a key of its index, its text padded to the size. */
const questions = (n, { bytes = 200, from = 0 } = {}) => Array.from({ length: n }, (_, i) => {
	const key = `q-${from + i}`;
	const block = { type: "question", key, cue: "owner-decision", options: "approve-decline", question: "" };
	return { ...block, question: `Question ${from + i}: ${"x".repeat(Math.max(1, bytes - JSON.stringify(block).length - 14))}` };
});

test("a page asks up to RESIDENT_PAGE_QUESTIONS_MAX (50) questions, one more refusing it by its own word before any one block is judged; the store's per-resident cap is the page's (#1166)", () => {
	assert.equal(RESIDENT_PAGE_QUESTIONS_MAX, 50, "the resident that needed more waits on about 30");
	assert.equal(QUESTION_CAP_PER_RESIDENT, RESIDENT_PAGE_QUESTIONS_MAX, "a page's questions never supersede one another in the store, and the store keeps no more open than a page asks");
	assert.ok(QUESTION_RESIDENT_READ_MAX >= 2 * RESIDENT_PAGE_QUESTIONS_MAX, "the holder's read finds every record of a page's blocks and of the blocks that just left it");
	assert.equal(QUESTION_CAP_PER_FLOW, 3, "a skill's questions keep their caps");
	const four = asking(...questions(4));
	assert.ok(four.page, "four are taken, where three were the most");
	assert.equal(four.head.counts.questions, 4);
	const most = asking(...questions(RESIDENT_PAGE_QUESTIONS_MAX));
	assert.ok(most.page, JSON.stringify(most).slice(0, 200));
	assert.equal(residentPageQuestions(most.page).length, RESIDENT_PAGE_QUESTIONS_MAX);
	assert.deepEqual(asking(...questions(RESIDENT_PAGE_QUESTIONS_MAX + 1)), { refused: "page-questions-too-many" });
	assert.deepEqual(asking(...questions(RESIDENT_PAGE_QUESTIONS_MAX), { ...questions(1, { from: 999 })[0], cue: "nope" }), { refused: "page-questions-too-many" }, "named before any one block is judged");
	assert.deepEqual(judge({ ...PAGE, blocks: [...PAGE.blocks, ...questions(4)] }), { refused: "page-question-unsupported" }, "an entry that asks no questions still takes none");
});

test("question blocks count toward their own cap, never toward the other blocks' 20: 30 questions beside 20 other blocks are taken, a 21st other block is not (#1166)", () => {
	const others = Array.from({ length: RESIDENT_PAGE_CAPS.blocks }, (_, i) => ({ type: "text", text: `Block ${i}.` }));
	const got = judge({ ...PAGE, blocks: [...others, ...questions(30)] }, { questions: true });
	assert.ok(got.page, JSON.stringify(got));
	assert.deepEqual(got.head.counts, { blocks: 50, numbers: 0, tables: 0, rows: 0, lists: 0, texts: 20, questions: 30 });
	assert.deepEqual(judge({ ...PAGE, blocks: [...others, { type: "text", text: "One too many." }, ...questions(30)] }, { questions: true }), { refused: "page-invalid" });
	assert.deepEqual(judge({ ...PAGE, blocks: [...others, { type: "question", key: "q" }] }), { refused: "page-question-unsupported" }, "named by its own word where the entry asks none, no longer a 21st block");
});

test("a page that asks has 64 KiB and 8 KiB more for each question block it holds: 30 questions of about 1.5 KB beside a full page fit, the longest questions fit at the most, and a page past its own count's room is page-too-big (#1166)", () => {
	assert.equal(RESIDENT_PAGE_QUESTION_BYTES, 8192);
	assert.equal(residentPageMaxBytes(), RESIDENT_PAGE_MAX_BYTES, "an entry that asks no questions reads 64 KiB, as before");
	assert.equal(residentPageMaxBytes({ questions: true }), RESIDENT_PAGE_MAX_BYTES + RESIDENT_PAGE_QUESTIONS_MAX * RESIDENT_PAGE_QUESTION_BYTES);
	assert.equal(residentPageMaxBytes({ questions: true }), 475_136, "the hard bound: 464 KiB");
	assert.deepEqual(judgeResidentPage(Buffer.alloc(residentPageMaxBytes({ questions: true }) + 1, 0x20), { questions: true }), { refused: "page-too-big" }, "past the bound, unread");
	// A page of 20 other blocks that fills most of its own 64 KiB, and 30 questions of about 1.5 KB each.
	const filler = "y".repeat(1500);
	const full = Array.from({ length: RESIDENT_PAGE_CAPS.blocks }, () => ({ type: "list", title: "t", items: [filler, filler] }));
	const text = JSON.stringify({ ...PAGE, blocks: [...full, ...questions(30, { bytes: 1500 })] });
	const bytes = Buffer.byteLength(text);
	assert.ok(bytes > RESIDENT_PAGE_MAX_BYTES && JSON.stringify(full).length > 60_000, `the premise: ${bytes} bytes, its other blocks near 64 KiB`);
	assert.ok(judge(text, { questions: true }).page, "taken: 30 questions are never starved by the other blocks");
	assert.deepEqual(judge(text), { refused: "page-too-big" }, "an entry that asks none reads 64 KiB");
	// The room is exact: 64 KiB and 8 KiB for each of the page's own 30 question blocks, not for the most a page may ask.
	const padded = (body, n) => Buffer.from(body + " ".repeat(n - Buffer.byteLength(body)));
	const room = RESIDENT_PAGE_MAX_BYTES + 30 * RESIDENT_PAGE_QUESTION_BYTES;
	assert.ok(judgeResidentPage(padded(text, room), { questions: true }).page);
	assert.deepEqual(judgeResidentPage(padded(text, room + 1), { questions: true }), { refused: "page-too-big" });
	const plain = JSON.stringify({ ...PAGE, blocks: full });
	assert.ok(judge(plain, { questions: true }).page);
	assert.deepEqual(judgeResidentPage(padded(plain, RESIDENT_PAGE_MAX_BYTES + 1), { questions: true }), { refused: "page-too-big" }, "a page that asks no question keeps 64 KiB where its entry asks");
	// Its other blocks keep their own 64 KiB, written compactly: the room its questions bring is never theirs, since a
	// console draws them whole. Exactly at it they are taken, one byte past it refused, the file well inside its room.
	const othersAt = (n) => {
		const lists = Array.from({ length: RESIDENT_PAGE_CAPS.blocks }, () => ({ type: "list", title: "t", items: ["v".repeat(1600), "v".repeat(1600)] }));
		// The bytes left, spread over the lists' second items, none past a list item's own 2,000 characters.
		let left = n - Buffer.byteLength(JSON.stringify({ ...PAGE, blocks: lists }));
		for (const list of lists) {
			const add = Math.min(left, 400);
			list.items[1] = "v".repeat(1600 + add);
			left -= add;
		}
		return { ...PAGE, blocks: [...lists, ...questions(2, { bytes: 150 })] };
	};
	for (const [n, taken] of [[RESIDENT_PAGE_MAX_BYTES, true], [RESIDENT_PAGE_MAX_BYTES + 1, false]]) {
		const page = othersAt(n);
		assert.equal(Buffer.byteLength(JSON.stringify({ ...page, blocks: page.blocks.filter((b) => b.type !== "question") })), n, "the premise: the other blocks' own size");
		assert.ok(Buffer.byteLength(JSON.stringify(page)) <= RESIDENT_PAGE_MAX_BYTES + 2 * RESIDENT_PAGE_QUESTION_BYTES, "the premise: the file inside its two questions' room");
		if (taken) assert.ok(judge(page, { questions: true }).page, "the other blocks at their 64 KiB");
		else assert.deepEqual(judge(page, { questions: true }), { refused: "page-too-big" }, "the other blocks one byte past their 64 KiB");
	}
	// The longest plain-text question, with four choices and an item, at the most a page asks.
	const longest = Array.from({ length: RESIDENT_PAGE_QUESTIONS_MAX }, (_, i) => ({ type: "question", key: `k${String(i).padStart(47, "0")}`, cue: "owner-decision", options: "choice", choices: ["a", "b", "c", "d"].map((c) => ({ key: `${c}${"0".repeat(23)}`, label: "L".repeat(40) })), item: `github:acme/api#${1_000_000_000 + i}`, question: `"${"q".repeat(3998)}"` }));
	const most = { ...PAGE, blocks: [...PAGE.blocks, ...longest] };
	assert.ok(Buffer.byteLength(JSON.stringify(most)) <= residentPageMaxBytes({ questions: true }), "the premise");
	assert.ok(judge(most, { questions: true }).page);
});

test("each question's digest is the same for the same block and changes with any field it asks by; the text is cleaned of the resident's secrets before it is digested (#1166)", () => {
	const [q] = residentPageQuestions(asking(ASK).page);
	assert.deepEqual(Object.keys(q), ["key", "cue", "options", "choices", "question", "item", "digest"]);
	assert.match(q.digest, /^[a-f0-9]{64}$/);
	assert.equal(residentPageQuestions(asking({ ...ASK }).page)[0].digest, q.digest, "a page read again asks nothing new");
	assert.equal(residentPageQuestions(asking({ ...ASK, choices: ASK.choices.map((c) => ({ ...c, label: `  ${c.label} ` })) }).page)[0].digest, q.digest, "a label is trimmed as the store trims it");
	for (const over of [{ cue: "owner-decision" }, { question: "Which queue now?" }, { item: "github:acme/api#141" }, { item: undefined }, { choices: ASK.choices.slice(0, 2) }, { choices: [...ASK.choices].reverse() }]) assert.notEqual(residentPageQuestions(asking({ ...ASK, ...over }).page)[0].digest, q.digest, JSON.stringify(over));
	const secret = residentPageQuestions(judge({ ...PAGE, blocks: [{ ...ASK, question: `Use ${KEY}?` }] }, { questions: true, secretValues: [KEY] }).page)[0];
	assert.doesNotMatch(JSON.stringify(secret), new RegExp(KEY));
	assert.deepEqual(residentPageQuestions(judge(PAGE).page), []);
});

test("hostile pages: HTML in a cell is kept as text, a key's value in the text is cleaned, a repository it does not read is kept raw for the console to judge; a secret in a structured field refuses (#1164)", () => {
	const hostile = withBlock({ type: "table", title: `<img src=x onerror=alert(1)> ${KEY}`, columns: ["a", "b"], rows: [["<script>alert(1)</script>", { item: "github:evil/elsewhere#1" }]] });
	const got = judge({ ...hostile, summary: `token ${KEY} leaked` }, { secretValues: [KEY] });
	assert.equal(got.page.blocks[0].rows[0][0], "<script>alert(1)</script>", "kept as text: the console draws it escaped");
	assert.doesNotMatch(JSON.stringify(got), new RegExp(KEY), "the value appears nowhere");
	assert.doesNotMatch(got.head.summary, new RegExp(KEY));
	assert.deepEqual(got.page.blocks[0].rows[0][1], { item: "github:evil/elsewhere#1" }, "the raw id, linked or not when drawn");
	assert.ok(judge(withBlock({ type: "table", title: "t", columns: ["a"], rows: [[{ job: `gh-${KEY}` }]] })).page, "the premise: a run id of that shape is one, when it is no secret of the resident's");
	assert.deepEqual(judge(withBlock({ type: "table", title: "t", columns: ["a"], rows: [[{ job: `gh-${KEY}` }]] }), { secretValues: [KEY] }), { refused: "page-invalid" }, "a secret in a run id cannot be cleaned out of its shape");
});

test("a key split by a character nobody sees is cleaned out of a question, a choice and every other text of a page, and a page with none is kept as written (#1238)", () => {
	const ant = `sk-ant-${"aB3dE6gH9-".repeat(9)}`;
	for (const z of ["\u200b", "\u200d", "\u2060", "\ufe0f", "\u{e0041}", "\u070f", "\ufffc"]) {
		for (const [key, at] of [[KEY, 12], [ant, 26]]) {
			const split = `${key.slice(0, at)}${z}${key.slice(at)}`;
			const page = { ...PAGE, summary: `s ${split}`, blocks: [{ ...ASK, question: `Use ${split}?\nYes`, choices: [{ key: "a", label: `A ${split}`.slice(0, 60) }, { key: "b", label: "B" }] }, { type: "text", text: `t ${split}` }, { type: "table", title: `u ${split}`.slice(0, 70), columns: ["a"], rows: [[`v ${split}`.slice(0, 70)]] }] };
			const got = judge(page, { questions: true, secretValues: [KEY] });
			assert.equal(got.refused, undefined, JSON.stringify(z));
			const [q] = residentPageQuestions(got.page);
			assert.deepEqual([q.question, q.choices[0].label, got.head.summary, got.page.blocks[1].text], ["Use [redacted]?\nYes", "A [redacted]", "s [redacted]", "t [redacted]"], JSON.stringify(z));
			assert.equal(JSON.stringify(got.page).includes(key.slice(-8)), false);
		}
	}
	const word = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 \u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}";
	const kept = { ...PAGE, summary: word, blocks: [{ ...ASK, question: word, choices: [{ key: "a", label: word }, { key: "b", label: "B" }] }] };
	assert.deepEqual(judge(kept, { questions: true, secretValues: [KEY] }).page, kept);
	// The page's own rules still judge what was written: a control character or a direction mark is not cleaned away first.
	for (const over of [{ question: `Use\u0007 ${KEY}?` }, { choices: [{ key: "a", label: "A\u202e" }, { key: "b", label: "B" }] }, { item: "github:acme/api\u200b#140" }]) assert.deepEqual(judge({ ...PAGE, blocks: [{ ...ASK, ...over }] }, { questions: true, secretValues: [KEY] }), { refused: "page-invalid" }, JSON.stringify(over));
});

test("an item cell names its forge, its repository as reads names one, and its number (#1164)", () => {
	assert.deepEqual(residentPageItemOf("github:acme/api#140"), { forge: "github", repo: "github:acme/api", number: 140 });
	assert.deepEqual(residentPageItemOf("gitlab:g/s/p#3"), { forge: "gitlab", repo: "gitlab:g/s/p", number: 3 });
	for (const bad of ["github:acme#1", "github:acme/api#0", "hub:acme/api#1", 7, null]) assert.equal(residentPageItemOf(bad), null, String(bad));
});

test("the design's example page is taken once its question blocks are set aside, and refused by name with them (#1164)", { skip: designExample() === null && "the design's example is neither in this tree nor on its branch here" }, () => {
	const example = JSON.parse(designExample());
	assert.deepEqual(judge(example), { refused: "page-question-unsupported" });
	const without = { ...example, blocks: example.blocks.filter((b) => b.type !== "question") };
	const got = judge(without);
	assert.ok(got.page, JSON.stringify(got));
	assert.deepEqual(got.head.counts, { blocks: 3, numbers: 1, tables: 1, rows: 6, lists: 1, texts: 0, questions: 0 });
	// Issue #1166: with questions, the example is taken whole.
	const whole = judge(example, { questions: true });
	assert.ok(whole.page, JSON.stringify(whole));
	assert.equal(whole.head.counts.questions, 2);
});

test("the tracking issue's example page is taken whole where the entry asks questions, its two questions asked as written (#1166)", () => {
	const example = { version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "attention", summary: "Sorting stopped at 14:52: today's model money is spent. 18 issues sorted today, 2 questions wait on you.", blocks: [
		{ type: "numbers", items: [{ label: "Sorted today", value: 18 }, { label: "Sent to labeler", value: 17 }, { label: "Labeler has not taken", value: 1, tone: "attention" }, { label: "Waiting for 00:00 UTC", value: 1, tone: "attention" }] },
		ASK,
		{ type: "question", key: "needs-repro", cue: "owner-decision", options: "approve-decline", question: "Label issues that have no steps to reproduce as needs-repro? 4 open issues would get it today." },
		{ type: "list", title: "How it sorts", items: ["A stack trace or a failing test makes a bug: queue fix.", "Anything it is unsure of becomes a question here."] },
	] };
	assert.deepEqual(judge(example), { refused: "page-question-unsupported" });
	const got = judge(example, { questions: true });
	assert.ok(got.page, JSON.stringify(got));
	assert.deepEqual(residentPageQuestions(got.page).map((q) => [q.key, q.cue, q.options, q.choices?.map((c) => c.key) ?? null, q.item ?? null]), [["api-140-route", "decision", "choice", ["fix", "review", "skip"], "github:acme/api#140"], ["needs-repro", "owner-decision", "approve-decline", null, null]]);
});

/**
 * The design's example (`design/examples/resident-page.triage.json`): from this tree once the design is merged, else from
 * the design's branch where this clone has it (read-only `git show`), else null.
 */
function designExample() {
	const inTree = new URL("../../design/examples/resident-page.triage.json", import.meta.url);
	if (existsSync(inTree)) return readFileSync(inTree, "utf8");
	try {
		return execFileSync("git", ["show", "origin/design/resident-living-page:design/examples/resident-page.triage.json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	} catch {
		return null;
	}
}

// ---- issue #1495: a question block's request fields ------------------------------------------------------------------------

const REQUEST = Object.freeze({
	summary: "Two reports name the export page.\nOne reads as a bug, one as a wish.",
	priority: "high",
	blocks: [{ ref: "#141", why: "it waits for the same queue" }, { ref: "https://github.com/acme/api/pull/150", why: "its fix waits for the label" }],
	effects: { fix: "A fix job starts on it tonight.", review: "A review job reads it first." },
	recommendation: { choice: "fix", sure: "likely", why: "The report has a stack trace.", change: "A second report says it works." },
	details: [{ title: "The two reports", body: "#140: the export fails.\n#141: the export is slow." }],
	links: [{ label: "The export page", url: "https://example.org/export" }],
});

test("issue #1495: a question block may carry a job's request fields, judged by their contract against its item's forge, and its digest moves with them", () => {
	const ok = asking({ ...ASK, request: REQUEST });
	assert.equal(ok.refused, undefined, JSON.stringify(ok));
	const [q] = residentPageQuestions(ok.page);
	assert.deepEqual(q.request, REQUEST, "kept as the page wrote it");
	assert.notEqual(q.digest, residentPageQuestions(asking(ASK).page)[0].digest, "a request asks again");
	assert.notEqual(q.digest, residentPageQuestions(asking({ ...ASK, request: { ...REQUEST, priority: "low" } }).page)[0].digest);
	// A block without one digests as it did before this release, so an upgrade asks none of them again.
	const plain = residentPageQuestions(asking(ASK).page)[0];
	const before = createHash("sha256").update(JSON.stringify([plain.key, plain.cue, plain.options, plain.choices, plain.question, plain.item])).digest("hex");
	assert.equal(plain.digest, before);
	assert.equal("request" in plain, false);
	// Each bound refuses the page, as every rule does: the contract's own, the item's forge, no image, no To do, no key it lacks.
	for (const [over, why] of [
		[{ priority: "urgent" }, "a priority outside the four"],
		[{ blocks: [{ ref: "gitlab.example/acme/api!3", why: "x" }] }, "a ref not on the item's forge"],
		[{ effects: { nope: "x" } }, "an effect for no choice"],
		[{ recommendation: { choice: "nope", sure: "sure", why: "x" } }, "a recommendation of no choice"],
		[{ details: [{ title: "x", body: "y", images: [{ file: "a.png", caption: "z" }] }] }, "an image"],
		[{ links: [{ label: "x", url: "http://example.org/" }] }, "a link that is not https"],
		[{ todo: { steps: ["buy it"] } }, "a To do"],
		[{ extra: 1 }, "a key the wire form lacks"],
		[{ egressHosts: ["registry.example.com"] }, "hosts to reach (issue #1416)"],
		[{ read: [{ path: "docs/a.md", found: "x" }] }, "what it rests on (issue #1706)"],
	]) assert.deepEqual(asking({ ...ASK, request: { ...REQUEST, ...over } }), { refused: "page-invalid" }, why);
	// Its one form is a free-text question, which the contract itself would take from a job.
	const { choices: _choices, ...words } = ASK;
	assert.deepEqual(asking({ ...words, options: "free-text", request: { priority: "low", egressHosts: ["registry.example.com"] } }), { refused: "page-invalid" });
	assert.equal(asking({ ...words, options: "free-text", request: { priority: "low" } }).refused, undefined);
	for (const bad of [{}, [], null, "high"]) assert.deepEqual(asking({ ...ASK, request: bad }), { refused: "page-invalid" }, JSON.stringify(bad));
	// Without an item a block names nothing on a forge, so `blocks` refuse it; the rest is taken.
	const { item, ...noItem } = ASK;
	assert.deepEqual(asking({ ...noItem, request: REQUEST }), { refused: "page-invalid" });
	const { blocks, ...unblocked } = REQUEST;
	assert.equal(asking({ ...noItem, request: unblocked }).refused, undefined);
	// Another forge's item is judged against the instance this worker is configured with, and refused without one.
	const lab = { ...ASK, item: "forgejo:acme/api#140", request: { ...REQUEST, blocks: [{ ref: "#141", why: "x" }] } };
	assert.deepEqual(asking(lab), { refused: "page-invalid" }, "no instance configured");
	assert.equal(judge({ ...PAGE, blocks: [lab] }, { questions: true, forgeHosts: { forgejo: "https://git.example.org" } }).refused, undefined);
	// Free text names no choice: no effects, no recommendation; approve and decline may be recommended where it asks them.
	const free = { ...ASK, options: "free-text", choices: undefined };
	const { effects, recommendation, ...said } = REQUEST;
	assert.equal(asking({ ...free, request: said }).refused, undefined);
	assert.deepEqual(asking({ ...free, request: REQUEST }), { refused: "page-invalid" });
	assert.equal(asking({ ...ASK, options: "approve-decline", choices: undefined, request: { ...said, recommendation: { choice: "approve", sure: "sure", why: "x" } } }).refused, undefined);
	// A secret value is cleaned out of the request before it is judged, as out of every text of the page.
	const secret = judge({ ...PAGE, blocks: [{ ...ASK, request: { ...REQUEST, summary: `Rotate ${KEY} first.` } }] }, { questions: true, secretValues: [KEY] });
	assert.doesNotMatch(JSON.stringify(secret.page), new RegExp(KEY));
});

test("issue #1495: a link or a block a secret stood in is held back when the question is stored, and counted", async () => {
	const { storedPageRequest } = await import("../src/resident-questions.mjs");
	const page = judge({ ...PAGE, blocks: [{ ...ASK, request: { ...REQUEST, links: [{ label: "Export", url: `https://example.org/x?token=${KEY}` }, { label: "Page", url: "https://example.org/y" }], blocks: [{ ref: "#141", why: "it waits" }] } }] }, { questions: true, secretValues: [KEY] });
	assert.equal(page.refused, undefined, JSON.stringify(page));
	const [q] = residentPageQuestions(page.page);
	const stored = storedPageRequest(q.request, residentRequestForge(q.item, {}));
	assert.deepEqual(stored.links, [{ label: "Page", url: "https://example.org/y" }], "the link that held a secret is held back");
	assert.deepEqual(stored.held, { secrets: 1, links: 1 });
	assert.doesNotMatch(JSON.stringify(stored), new RegExp(KEY));
	assert.deepEqual(stored.blocks.map((b) => [b.ref, b.kind]), [["#141", "item"]]);
});

test("issue #1495: a page its worker stored is read back by a reader that does not know its item's forge: a GitLab block's ref and a Forgejo http link are held to their shape there", () => {
	const lab = { ...ASK, item: "gitlab:acme/api#140", request: { summary: "s", blocks: [{ ref: "!12", why: "its merge request" }], links: [{ label: "x", url: "http://git.example.org/acme/api/-/issues/140" }] } };
	assert.deepEqual(judge({ ...PAGE, blocks: [lab] }, { questions: true }), { refused: "page-invalid" }, "where the worker knows no GitLab");
	assert.equal(judge({ ...PAGE, blocks: [lab] }, { questions: true, forgeHosts: { gitlab: "http://git.example.org" } }).refused, undefined, "its worker took it");
	assert.equal(judge({ ...PAGE, blocks: [lab] }, { questions: true, stored: true }).refused, undefined, "a reader of the stored page takes it");
	assert.deepEqual(judge({ ...PAGE, blocks: [{ ...lab, request: { ...lab.request, blocks: [{ ref: "a b", why: "w" }] } }] }, { questions: true, stored: true }), { refused: "page-invalid" }, "and still holds a block to its shape");
	assert.deepEqual(judge({ ...PAGE, blocks: [{ ...lab, request: { ...lab.request, links: [{ label: "x", url: "javascript:alert(1)" }] } }] }, { questions: true, stored: true }), { refused: "page-invalid" }, "and a link to http or https");
});

test("issue #1495: a stored page's link is read as its worker took it: an `@` in a path, an upper-case scheme and a query keep the page, a user or password or another scheme does not", () => {
	const page = (url) => judge({ ...PAGE, blocks: [{ ...ASK, item: "gitlab:acme/api#140", request: { summary: "s", links: [{ label: "x", url }] } }] }, { questions: true, stored: true });
	for (const url of ["https://www.npmjs.com/package/@acme/tool", "HTTPS://example.org/a", "https://example.org/?q=a@b.org", "http://git.example.org/acme"]) assert.equal(page(url).refused, undefined, url);
	for (const url of ["https://user:pw@example.org/", "ftp://example.org/", "javascript:alert(1)", "https://exa mple.org/"]) assert.deepEqual(page(url), { refused: "page-invalid" }, url);
});

// Issue #1462: a To do on a resident's page, on a page of version 2 alone, with a job's To do's fields.
const TODO = Object.freeze({
	type: "question",
	key: "web-app-access",
	cue: "action",
	options: "todo",
	question: "labeler's GitHub App cannot see acme/web, so my labels for it wait. Can an owner of acme add the repository to it?",
	request: {
		priority: "high",
		todo: {
			steps: ["Open acme's installed Apps on GitHub and choose acme-labeler", "Add acme/web to its repositories"],
			neededBy: { date: "2026-12-10", why: "3 issues wait for a label" },
			outsideCost: { amount: "0", currency: "USD", note: "nothing, an App setting" },
			report: { reference: "the App's name", date: true, note: true },
			for: "anyone who owns acme",
			effects: { done: "It asks labeler for the 3 labels again.", cannot: "It leaves acme/web out, and says so on its page." },
		},
		links: [{ label: "acme's installed Apps", url: "https://github.com/organizations/acme/settings/installations" }],
	},
});
const V2 = Object.freeze({ ...PAGE, version: 2 });

test("issue #1462: a page of version 2 may ask for a To do with a job's fields, and version 1 still refuses one", () => {
	assert.equal(RESIDENT_PAGE_VERSION, 5);
	assert.deepEqual([...RESIDENT_PAGE_VERSIONS], [1, 2, 3, 4, 5]);
	assert.equal(RESIDENT_PAGE_TODO_VERSION, 2);
	const got = judge({ ...V2, blocks: [...PAGE.blocks, TODO, ASK] }, { questions: true });
	assert.equal(got.refused, undefined, JSON.stringify(got));
	assert.equal(got.head.counts.questions, 2);
	const [asked] = residentPageQuestions(got.page);
	assert.equal(asked.options, "todo");
	// The cost outside as the wire form carries it: a page that left the word out has it filled in, so the store keeps it as a job's.
	assert.deepEqual(asked.request.todo.outsideCost, { amount: "0", currency: "USD", note: "nothing, an App setting", basis: "estimate" });
	assert.deepEqual(asked.request.todo.steps, TODO.request.todo.steps);
	// The same page as version 1 is refused whole, as on the worker before this one; and so is a version 2 page without questions.
	assert.deepEqual(judge({ ...PAGE, blocks: [TODO] }, { questions: true }), { refused: "page-invalid" });
	assert.deepEqual(judge({ ...V2, blocks: [TODO] }), { refused: "page-question-unsupported" });
	// A version 2 page of what version 1 holds is the same page.
	assert.deepEqual(judge(V2).page, V2);
	for (const [block, why] of [
		[{ ...TODO, cue: "input" }, "a To do's options with another cue"],
		[{ ...TODO, options: "free-text" }, "a To do's cue with other options"],
		[{ ...TODO, choices: ASK.choices }, "a To do with choices"],
		[{ ...ASK, request: { todo: { steps: ["buy it"] } } }, "a To do's object on a question that is no To do"],
		[{ ...TODO, request: { todo: { steps: [] } } }, "no step in a list of steps"],
		[{ ...TODO, request: { todo: { steps: Array(9).fill("x") } } }, "nine steps"],
		[{ ...TODO, request: { todo: { neededBy: { date: "10 Dec", why: "x" } } } }, "a day that is not one"],
		[{ ...TODO, request: { todo: { outsideCost: { amount: "1.234", currency: "USD" } } } }, "three decimals"],
		[{ ...TODO, request: { todo: { outsideCost: { amount: "1", currency: "USD", basis: "quote" } } } }, "a basis other than an estimate"],
		[{ ...TODO, request: { todo: { report: { order: true } } } }, "a report part a To do has not"],
		[{ ...TODO, request: { recommendation: { choice: "done", sure: "sure", why: "x" } } }, "a recommendation, which a To do has no choice for"],
	]) assert.deepEqual(judge({ ...V2, blocks: [block] }, { questions: true }), { refused: "page-invalid" }, why);
	// Only its words are a To do's must; the rest is optional, as a job's.
	const { request, ...bare } = TODO;
	assert.equal(judge({ ...V2, blocks: [bare] }, { questions: true }).refused, undefined);
	// A stored page is read back as its worker judged it, the basis it filled in kept.
	assert.equal(judgeResidentPage(Buffer.from(JSON.stringify(got.page)), { questions: true, stored: true }).refused, undefined);
});

test("issue #1745: a To do says what was tried, names a site and says what changed on a page of version 3 alone, and a site only where it is about an item", async () => {
	const page = (version, request, over = {}) => judgeResidentPage(Buffer.from(JSON.stringify({ version, updatedAt: "2026-12-29T09:00:00Z", tone: "attention", summary: "A To do waits.", blocks: [{ type: "question", key: "days", cue: "action", options: "todo", item: "github:acme/web#556", question: "Can someone ask Parcels for the days?", request: { todo: { steps: ["Mail them"] }, ...request }, ...over }] })), { questions: true });
	const parts = { tried: { todo: { steps: ["Mail them"], tried: [{ did: "It searched the web", ended: "The newest list is from 2024" }] } }, site: { egressHosts: ["parcels.example"] }, changed: { changed: "They have another address now." } };
	for (const [what, part] of Object.entries(parts)) {
		assert.ok(page(3, part).page, `${what} on version 3`);
		assert.equal(page(2, part).refused, "page-invalid", `${what} on version 2, which an earlier worker reads`);
	}
	assert.equal(page(3, parts.site, { item: undefined }).refused, "page-invalid", "no item, no automation to open it for");
	assert.equal(page(3, { todo: undefined, ...parts.site }, { cue: "input", options: "free-text" }).refused, "page-invalid", "a question names no host");
});

test("issue #1704: a question on a page of version 4 may show pictures and hold a table, and an earlier version still refuses both", () => {
	const image = { file: "ask-board.png", caption: "Five lists" };
	const table = { columns: ["Issue", "Labels", "It went to"], rows: [[{ item: "github:acme/web#531" }, "bug, styling", { status: "ok", text: "web" }], ["", 12, { time: "2026-12-30T08:00:00Z" }]] };
	const shown = { details: [{ title: "The board", body: "As it is.", images: [image] }] };
	const compared = { details: [{ title: "The last five", table }] };
	const at = (version, request, over = {}) => judge({ ...PAGE, version, blocks: [{ ...ASK, request, ...over }] }, { questions: true });
	for (const [what, request] of [["a picture", shown], ["a table", compared], ["both in one detail", { details: [{ title: "Both", table, images: [image] }] }]]) {
		const got = at(4, request);
		assert.deepEqual(residentPageQuestions(got.page)[0].request, request, what);
		assert.equal(judgeResidentPage(Buffer.from(JSON.stringify(got.page)), { questions: true, stored: true }).refused, undefined, `${what}, read back by a console`);
		for (const version of [1, 2, 3]) assert.deepEqual(at(version, request), { refused: "page-invalid" }, `${what} on version ${version}, which an earlier worker reads`);
		assert.deepEqual(judge({ ...PAGE, version: 4, blocks: [{ ...ASK, request }] }, { questions: true, reads: 3 }), { refused: "page-invalid" }, "the worker before this one keeps the last good page");
	}
	// A To do shows them as well, and still sends no files with a message.
	const todo = { ...TODO, request: { ...TODO.request, ...shown } };
	assert.equal(judge({ ...PAGE, version: 4, blocks: [todo] }, { questions: true }).refused, undefined);
	const step = { do: "Tell them", where: { kind: "message", name: "Slack" }, message: { to: "acme", text: "Hello", files: ["a.csv"] } };
	assert.deepEqual(judge({ ...PAGE, version: 4, blocks: [{ ...TODO, request: { todo: { steps: [step] } } }] }, { questions: true }), { refused: "page-invalid" });
	for (const [request, why] of [
		[{ details: [{ title: "t", body: "b", images: [{ file: "../secret.png", caption: "c" }] }] }, "a path"],
		[{ details: [{ title: "t", body: "b", images: [{ file: "https://acme.dev/a.png", caption: "c" }] }] }, "an address"],
		[{ details: [{ title: "t", body: "b", images: [image, image, image] }] }, "three in one detail"],
		[{ details: [{ title: "t", body: "b", table }] }, "a text and a table"],
		[{ details: [{ title: "t", table: { ...table, rows: [["one cell"]] } }] }, "a row of another width"],
	]) assert.deepEqual(at(4, request), { refused: "page-invalid" }, why);
});

test("issue #1743: a page of version 3 may hold a step's command, page or message, and version 2 still refuses one", async () => {
	const { storedPageRequest } = await import("../src/resident-questions.mjs");
	const steps = [{ do: "Let acme-labeler see acme/web", where: { kind: "page", name: "github.com" }, open: { url: "https://github.com/organizations/acme/settings/installations", label: "Open the Apps of acme" }, then: "acme/web is in the list" }, { do: "Set its key", where: { kind: "computer", name: "Terminal" }, command: "op read op://Shop/labeler |\n  gh secret set KEY --repo acme/web" }, { do: "Tell them", where: { kind: "message", name: "your own mail" }, message: { to: "ops@acme.example", text: "It is on." } }, "Say it is done"];
	const block = (list) => ({ ...TODO, request: { ...TODO.request, todo: { ...TODO.request.todo, steps: list } } });
	const at = (version, list, over = {}) => judge({ ...PAGE, version, blocks: [block(list)] }, { questions: true, ...over });
	const got = at(3, steps);
	assert.deepEqual(residentPageQuestions(got.page)[0].request.todo.steps, steps);
	assert.equal(judgeResidentPage(Buffer.from(JSON.stringify(got.page)), { questions: true, stored: true }).refused, undefined, "and a console reads it back");
	assert.deepEqual([at(2, steps), at(1, steps)], [{ refused: "page-invalid" }, { refused: "page-invalid" }]);
	assert.deepEqual(at(3, steps, { reads: 2 }), { refused: "page-invalid" }, "the worker before this one keeps the last good page");
	assert.equal(at(3, ["Run the command from docs/live-test.md"]).refused, undefined, "one that only names a file is asked, and logged");
	assert.deepEqual(at(3, [{ ...steps[2], message: { ...steps[2].message, files: ["a.csv"] } }]), { refused: "page-invalid" }, "it keeps no files");
	for (const own of [{ lost: "command" }, { source: "pi" }]) assert.deepEqual(at(3, [{ ...steps[1], ...own }]), { refused: "page-invalid" }, "what the worker says of a step is not the page's to say");
	// A secret of its own in a command: the mark stands there, and nobody can copy it.
	const secret = "resident-secret-0123456789";
	const leaked = at(3, [{ ...steps[1], command: `curl -H "x: ${secret}" y` }], { secretValues: [secret] });
	const kept = storedPageRequest(residentPageQuestions(leaked.page)[0].request, null).todo.steps[0];
	assert.deepEqual([kept.command, kept.lost], ['curl -H "x: [redacted]" y', "command"]);
});

test("issue #1462: a worker of an earlier release reads version 1 alone, refuses a version 2 page whole and keeps the last good page", () => {
	// `reads: 1` is the earlier worker's rule (`page.version !== 1` refused it as page-invalid): the same answer for every page.
	const older = (page) => judge(page, { questions: true, reads: 1 });
	assert.deepEqual(older({ ...V2, blocks: [...PAGE.blocks, TODO] }), { refused: "page-invalid" }, "a page asking for a To do");
	assert.deepEqual(older(V2), { refused: "page-invalid" }, "a version 2 page with nothing of version 2 in it is refused there too");
	// A version 1 page reads the same on both, To do and all.
	for (const page of [PAGE, { ...PAGE, blocks: [...PAGE.blocks, ASK] }, { ...PAGE, blocks: [TODO] }]) assert.deepEqual(older(page), judge(page, { questions: true }));
	// So its worker tells it which versions it reads: the newest, beside the questions' flag (resident-container.mjs).
	const source = readFileSync(new URL("../src/resident-container.mjs", import.meta.url), "utf8");
	assert.match(source, /PI_RESIDENT_QUESTIONS: "1", PI_RESIDENT_PAGE_VERSION: String\(RESIDENT_PAGE_VERSION\)/);
});

test("whatever a page holds is a refusal and never a throw, since it is read while its automation is being stopped (issue #1704)", () => {
	const page = (cell, version = 4) => Buffer.from(`{"version":${version},"updatedAt":"2026-12-30T10:00:00Z","tone":"ok","summary":"s","blocks":[{"type":"question","key":"k","cue":"input","options":"free-text","question":"Which?","request":{"details":[{"title":"t","table":{"columns":["a"],"rows":[[${cell}]]}}]}}]}`);
	assert.ok(judgeResidentPage(page('"one"'), { questions: true }).page);
	const deep = `${"[".repeat(20_000)}${"]".repeat(20_000)}`;
	for (const cell of ['{"item":{"toString":1,"valueOf":1}}', '{"toString":1}', '{"status":{"toString":1}}', '{"job":[{"toString":1}]}', "null", "true", deep]) for (const version of [1, 4]) {
		assert.deepEqual(judgeResidentPage(page(cell, version), { questions: true }), { refused: "page-invalid" }, `${version}: ${cell.slice(0, 40)}`);
	}
	for (const table of ['{"columns":[{"toString":1}],"rows":[["a"]]}', '{"columns":["a"],"rows":[{"toString":1}]}', '{"columns":["a"],"rows":{"toString":1}}', '{"toString":1}', "7"]) {
		assert.deepEqual(judgeResidentPage(Buffer.from(String(page('"one"')).replace('{"columns":["a"],"rows":[["one"]]}', table)), { questions: true }), { refused: "page-invalid" }, table);
	}
});
