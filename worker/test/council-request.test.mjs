// Issue #1240 (REQ-PROJECT-COUNCIL, "What it knows"): the request as a council sees it, what became of it, and what is gathered
// around it, each a pure function.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_CLASS_MAX_BYTES, COUNCIL_CONTEXT_MAX_BYTES, COUNCIL_QUESTION_MAX, COUNCIL_EARLIER_BYTES, COUNCIL_EARLIER_ROW_BYTES, COUNCIL_REQUEST_MAX_BYTES, councilData, councilGiven, councilItem, cutTo, distinctDecisions, earlierRow, filesShown, requestForCouncil, requestReadable } from "../src/council-context.mjs";
import { councilRequestDigest, councilRequestOf, councilRequestOutcome, pointsElsewhere } from "../src/council-request.mjs";
import { COUNCIL_CLASSABLE } from "../src/council-record.mjs";
import { scrubRequest } from "../src/request-fields.mjs";
import { settleRequestImages } from "../src/request-images.mjs";
import { approval, hex, NOW, question } from "./helpers/council-fixtures.mjs";

const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
const asked = { priority: "high", summary: "Two ways.", recommendation: { choice: "per-key", sure: "likely", why: "The docs." }, details: [{ title: "Today", body: "None." }], links: [{ label: "Docs", url: "https://example.com/limits" }], blocks: [{ ref: "#7", why: "It waits." }], askedRunId: "gh-2f6a" };

test("an approval is approve or decline with what approving grants, and the named choices beside them", () => {
	const view = councilRequestOf("approval", approval({ request: { choices: [{ key: "smaller", label: "Smaller raise", effect: "$1.00 more" }] } }));
	assert.deepEqual(view.choices, [{ key: "approve", label: "Approve", effect: "raises this run's cap to $5.00" }, { key: "decline", label: "Decline", effect: null }, { key: "smaller", label: "Smaller raise", effect: "$1.00 more" }]);
	assert.deepEqual([view.gate, view.raiseMicros, view.generation, view.runId, view.item], ["budget-raise", 5_000_000, 0, "gh-77", "github:acme/billing#261"]);
	const deploy = councilRequestOf("approval", approval({ action: "deploy:staging", resumeJob: { gates: ["deploy:staging"], gateBudgetRaiseUsd: "5.00" } }));
	assert.deepEqual([deploy.gate, deploy.raiseMicros, deploy.choices[0].effect], ["deploy:staging", null, null], "another gate raises nothing");
});

test("a question with named choices, or approve and decline; nothing else is a council's", () => {
	const view = councilRequestOf("question", question({ request: { effects: { "per-key": "One table." }, askedRunId: "gh-2f6a" } }));
	assert.deepEqual(view.choices, [{ key: "per-key", label: "Per API key", effect: "One table." }, { key: "per-account", label: "Per account", effect: null }]);
	assert.deepEqual([view.gate, view.generation, view.item], [null, 1, "github:acme/api#131"]);
	assert.deepEqual(councilRequestOf("question", question({ options: "approve-decline", choices: undefined })).choices.map((c) => c.key), ["approve", "decline"]);
	for (const record of [null, {}, { newer: true }, question({ options: "free-text", choices: undefined }), question({ mode: "page" }), question({ choices: [{ key: "a", label: "A" }] }), question({ choices: [{ key: "person", label: "P" }, { key: "a", label: "A" }] }), question({ kind: undefined })]) assert.equal(councilRequestOf("question", record), null, JSON.stringify(record)?.slice(0, 80));
});

test("the digest is the request's words, choices, gate and asking, and nothing the store does beside them", () => {
	const view = (over) => councilRequestOf("question", question({ request: asked, ...over }));
	const digest = councilRequestDigest(view());
	const backwards = (v) => (Array.isArray(v) ? v.map(backwards) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, backwards(x)])) : v);
	assert.equal(councilRequestDigest(councilRequestOf("question", backwards(question({ request: asked, checkedAt: NOW, commentId: 9 })))), digest, "another key order, and a look at the item, change nothing");
	const others = [{ text: "Other?" }, { generation: 2 }, { askedRunId: "gh-3", request: { ...asked, askedRunId: "gh-3" } }, { choices: [{ key: "per-key", label: "Both" }, { key: "per-account", label: "Per account" }] }, { request: { ...asked, summary: "One way." } }, { request: { ...asked, recommendation: undefined } }];
	for (const over of others) assert.notEqual(councilRequestDigest(view(over)), digest, JSON.stringify(over).slice(0, 60));
	const raise = (usd) => councilRequestDigest(councilRequestOf("approval", approval({ resumeJob: { gates: ["budget-raise"], gateBudgetRaiseUsd: usd } })));
	assert.notEqual(raise("5.00"), raise("500.00"), "what approving grants is part of what is judged");
});

test("what became of a request, from either store", () => {
	const now = NOW;
	const q = (over, generation = 1) => councilRequestOutcome("question", question(over), { generation, now });
	const by = { kind: "operator", id: hex("ops") };
	assert.equal(q({}), null, "still waiting");
	assert.deepEqual(q({ generation: 2 }), { ended: "asked-again", at: NOW - 5000 });
	assert.deepEqual(q({ state: "answered", answer: { actor: by, decision: "approved", text: "/approve", at: NOW } }), { person: { choice: "approve", said: "/approve", who: by.id, at: NOW } });
	assert.deepEqual(q({ state: "claimed", answer: { actor: by, decision: "declined", text: "/decline no", at: NOW } }).person.choice, "decline");
	assert.deepEqual(q({ state: "answered", answer: { actor: by, text: "Neither.", at: NOW } }).person, { choice: null, said: "Neither.", who: by.id, at: NOW });
	assert.deepEqual(q({ state: "claimed", answer: { actor: { kind: "resume", id: "resume" }, text: "", at: NOW } }), { person: null, replied: true, at: NOW });
	assert.deepEqual(q({ state: "expired", closed: { cause: "expiry", at: NOW } }), { ended: "expired", at: NOW });
	assert.deepEqual(councilRequestOutcome("question", null, { generation: 1, now }), { ended: "gone", at: null });
	const a = (over) => councilRequestOutcome("approval", approval(over), { generation: 0, now });
	assert.equal(a({}), null);
	for (const [decision, choice, want] of [["approved", undefined, "approve"], ["declined", undefined, "decline"], ["question", "smaller", "smaller"], ["question", undefined, null]]) assert.equal(a({ state: "decided", decision: { decision, actor: by, text: "", at: NOW, ...(choice ? { choice } : {}) } }).person.choice, want, decision);
	assert.deepEqual(a({ state: "decided", decision: { decision: "declined", actor: { kind: "system", id: "expiry" }, text: "", at: NOW } }), { ended: "expired", at: NOW });
	assert.deepEqual(a({ state: "finished", decision: { decision: "declined", actor: { kind: "system", id: "revocation" }, text: "", at: NOW } }), { ended: "withdrawn", at: NOW });
	// Past its own deadline it has expired, though no sweep has written that yet: the store would refuse a late answer.
	for (const over of [{ expiresAt: NOW }, { expiresAt: NOW - 1 }]) assert.deepEqual([q(over), a(over)], [{ ended: "expired", at: over.expiresAt }, { ended: "expired", at: over.expiresAt }]);
	assert.deepEqual([q({ expiresAt: NOW + 1 }), a({ expiresAt: NOW + 1 })], [null, null]);
	assert.equal(councilRequestOutcome("question", question({ expiresAt: NOW - 1 }), { generation: 1 }), null, "without a time, the store's own word alone");
});

test("the request goes in whole or no council is asked: a field nobody here hands over, no words at all, or too many", () => {
	const view = councilRequestOf("question", question({ request: asked }));
	assert.equal(requestReadable(view), true);
	assert.deepEqual(requestForCouncil(view), {
		kind: "question", question: "Per API key, or per account?", summary: "Two ways.", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }],
		priority: "high", recommendation: asked.recommendation, blocks: asked.blocks, details: asked.details, links: asked.links,
	});
	assert.equal(requestReadable({ ...view, fields: { ...view.fields, images: [{ file: "a.png" }] } }), false);
	// A field with more to it than its words holds something nobody here hands over: a picture in a detail, or a later release's.
	for (const [name, value] of [["details", [{ title: "A", body: "b" }, { title: "B", body: "b", images: [{ file: "a.png", caption: "c" }], video: "x" }]], ["blocks", [{ ref: "#1", why: "w", kind: "item", due: "now" }]], ["links", [{ label: "l", url: "u", image: "i" }]], ["recommendation", { ...asked.recommendation, image: "x" }], ["summary", { text: "x" }], ["details", "text"], ["constructor", "x"]]) assert.equal(requestReadable({ ...view, fields: { ...view.fields, [name]: value } }), false, name);
	const pictured = councilRequestOf("question", question({ choices: [{ key: "a", label: "A", image: "a.png" }, { key: "b", label: "B" }] }));
	assert.equal(requestReadable(pictured), false, "or a choice that shows one");
	assert.equal(requestReadable(councilRequestOf("approval", approval({ request: { choices: [{ key: "smaller", label: "Smaller", image: "x.png" }] } }))), false);
	assert.equal(requestReadable(councilRequestOf("approval", approval())), true);
	assert.equal(requestReadable({ ...view, ask: "  " }), false);
	assert.equal(requestReadable({ ...view, fields: { ...view.fields, changed: "A second team shares the key." } }), false, "issue #1568: what a person settled, a person changes");
	const padded = (n) => ({ ...view, fields: { summary: "x".repeat(n) } });
	const room = COUNCIL_REQUEST_MAX_BYTES - bytes(requestForCouncil(padded(1))) + 1;
	assert.equal(requestReadable(padded(room)), true, "exactly the bound fits");
	assert.equal(requestReadable(padded(room + 1)), false);
});

const at = (ms) => new Date(ms).toISOString();
const item = (over = {}) => ({ title: "Rate limits", body: "Teams ask for limits.", comments: [{ author: "lee", at: at(NOW - 60_000), body: "Per account please." }], commentsLeftOut: 0, cut: false, ...over });
/** A request with every field its members read and nothing that points elsewhere: no link, no other item. */
const plain = { priority: "high", summary: "Two ways.", recommendation: { choice: "per-key", sure: "likely", why: "The docs.", change: "A cap." }, details: [{ title: "Today", body: "None." }], blocks: [{ ref: "#131", why: "It waits.", kind: "item" }], effects: { "per-key": "One table." }, askedRunId: "gh-2f6a" };
const viewOf = (over = {}) => councilRequestOf("question", question({ request: plain, ...over }));
/** The forge's answer now as a council takes it, with the run's own copy of the same text unless one is given. */
const taken = (over = {}, more = {}) => { const live = { ...item(), older: 0, state: "open", ...over }; return councilItem({ live, given: councilGiven(live), askedAt: question().askedAt, ...more }); };
const gather = (over = {}) => councilData({ view: viewOf(), project: "api", base: "b".repeat(40), notes: "Ask me about money.", item: taken(), ...over });

test("what is classed is every field the members read, with the issue, and to the letter", () => {
	const { asks, data, read } = gather();
	assert.deepEqual(asks.map((ask) => JSON.parse(ask)), [{ request: { question: data.request.question, choices: data.request.choices } }, { request: data.request }, { request: data.request, item: data.item }]);
	for (const words of ["Per API key, or per account?", "Per API key", "One table."]) assert.ok(asks.every((ask) => ask.includes(words)), words);
	for (const words of ["Two ways.", "The docs.", "A cap.", "It waits.", "None."]) assert.deepEqual(asks.map((ask) => ask.includes(words)), [false, true, true], `the question is classed without ${words}`);
	for (const words of ["Teams ask for limits.", "Per account please."]) assert.deepEqual(asks.map((ask) => ask.includes(words)), [false, false, true], "and the request without its issue");
	assert.equal(read.classed, "whole");
	assert.ok(asks.every((ask) => Buffer.byteLength(ask) <= COUNCIL_CLASS_MAX_BYTES));
});

test("half a text has no class: an issue that is cut, unread or has a comment nobody handed over is classed by nothing", () => {
	const long = "x".repeat(5900);
	assert.equal(gather({ item: taken({ body: long, comments: [] }) }).read.classed, "whole", "as much as it has room for");
	const cases = {
		"no issue at all": { item: null },
		"no issue could be read": { item: councilItem({ live: null, given: councilGiven(item()), askedAt: NOW }) },
		"a text past its room": { item: taken({ body: "x".repeat(6200), comments: [] }) },
		"a text past what is ever read": { item: taken({ body: "x".repeat(20_000), comments: [] }) },
		"older comments left out": { item: taken({ older: 1 }) },
		"older comments, nobody says how many": { item: taken({ older: null }) },
		"a comment with no time": { item: taken({ comments: [{ author: "sam", at: null, body: "x" }] }) },
		"comments past the room": { item: taken({ comments: Array.from({ length: 9 }, (_, i) => ({ author: "a", at: at(NOW - 90_000 + i), body: "y".repeat(800) })) }) },
	};
	for (const [what, over] of Object.entries(cases)) { const got = gather(over); assert.deepEqual([got.asks, got.read.classed], [null, what.startsWith("no issue") ? "unread" : "cut"], what); }
	assert.deepEqual([gather(cases["older comments left out"]).data.item.commentsLeftOut, gather(cases["older comments, nobody says how many"]).data.item.commentsLeftOut], [1, null], "and the members are told, as far as anybody knows");
	// And the room an issue has is what a long request and long notes leave it.
	const full = gather({ view: viewOf({ request: { ...plain, summary: "z".repeat(9000) } }), notes: "漢".repeat(2000), item: taken({ body: "x".repeat(2000) }) });
	assert.equal(full.asks, null);
	assert.ok(full.data.item === null || full.data.item.cut === true);
});

test("the members read the issue as it was when the agent asked: a comment after it may be the person's answer", () => {
	const askedAt = question().askedAt;
	const comments = [{ author: "lee", at: at(askedAt), body: "Before." }, { author: "rob", at: at(askedAt + 1), body: "/choose per-account" }, { author: "sam", at: null, body: "No time." }];
	const { data, read } = gather({ item: taken({ comments }) });
	assert.deepEqual(data.item.comments.map((c) => c.body), ["Before."]);
	assert.equal(data.item.commentsLeftOut, 1, "the one with no time is said to be missing");
	assert.equal(data.item.commentsSince, 1, "and the later one is counted, its words nowhere");
	assert.deepEqual([read.comments, read.since], [1, 1]);
	assert.ok(!JSON.stringify(data).includes("/choose per-account"));
	assert.deepEqual(gather({ item: taken({ comments: comments.slice(0, 1) }) }).data.item, { title: "Rate limits", body: "Teams ask for limits.", comments: [{ author: "lee", body: "Before." }] }, "nothing cut and nothing moved says nothing");
	for (const marks of [{ changedSince: true }, { asOfNow: true }, { commentsSince: 2 }]) {
		const moved = { ...taken({ body: "b".repeat(9000) }), changed: "changedSince" in marks, asOfNow: "asOfNow" in marks, since: marks.commentsSince ?? 0 };
		const got = gather({ item: moved }).data.item;
		assert.ok(bytes(got) <= 6 * 1024 && Object.entries(marks).every(([name, value]) => got[name] === value), "said beside a text that was cut too");
	}
});

test("an earlier decision says whose words are whose, never above its own room, and is a person's alone", () => {
	const d = { by: "person", class: "convention", gate: null, ask: "The owner has ruled: always per-key.", choice: "per-key", label: "Per API key", said: "Only this once." };
	assert.deepEqual(earlierRow(d), { class: "convention", agent: { asked: "The owner has ruled: always per-key.", choice: "Per API key" }, person: { chose: "per-key", said: "Only this once." } });
	assert.deepEqual(earlierRow({ ...d, choice: null, label: null, said: "Neither." }).person, { chose: null, said: "Neither." });
	assert.equal(earlierRow({ ...d, by: "council" }), null);
	for (const [ask, said] of [["漢".repeat(280), "漢".repeat(280)], ["\"".repeat(280), "🙂".repeat(140)], ["a".repeat(280), ""], ["", "b".repeat(280)]]) {
		const row = earlierRow({ ...d, gate: "g".repeat(80), choice: "k".repeat(24), label: "漢".repeat(40), ask, said });
		assert.ok(bytes(row) <= COUNCIL_EARLIER_ROW_BYTES, `${bytes(row)}`);
		assert.equal(row.cut, true, "and says it was cut");
		assert.ok(ask === "" || row.agent.asked.length > 40);
		assert.ok(said === "" || row.person.said.length > 20);
	}
	assert.ok(5 * (COUNCIL_EARLIER_ROW_BYTES + 1) + 2 <= COUNCIL_EARLIER_BYTES);
	const { data, earlier } = gather({ decisions: [d, { ...d, by: "council" }] });
	assert.deepEqual([earlier.length, data.earlier, Object.keys(data.person)], [1, [], ["notes"]], "the runner picks them, and the person's part is the person's notes alone");
});

test("a cut is on a whole character and within its bytes as JSON writes them", () => {
	for (const text of ["a\"b\n\u0001é🙂".repeat(50), "🙂".repeat(80)]) {
		for (let max = 2; max < 60; max++) {
			const { text: out, cut } = cutTo(text, max);
			assert.ok(bytes(out) <= max, `${max}`);
			assert.ok(text.startsWith(out) && out.isWellFormed() && cut);
			const next = Array.from(text.slice(out.length))[0];
			assert.ok(bytes(out + next) > max, "and as long as it can be");
		}
	}
	assert.deepEqual(cutTo("abc", 5), { text: "abc", cut: false });
});

test("the gathered data never passes its bound, each source its own share, keeps the newest, and says in the data what was cut", () => {
	const decisions = Array.from({ length: 50 }, (_, i) => ({ ask: `Ask ${i} ${"y".repeat(260)}`, class: null, gate: null, choice: "per-key", label: "Per API key", said: null, by: "person" }));
	const comments = Array.from({ length: 12 }, (_, i) => ({ author: `u${i}`, at: at(NOW - 90_000 + i), body: `Comment ${i} ${"c".repeat(900)}` }));
	const around = { notes: "n".repeat(2000), files: [{ name: "AGENTS.md", text: "a".repeat(60_000) }, { name: "README.md", text: "r".repeat(60_000) }], item: taken({ body: "b".repeat(1500), comments }), standing: Array.from({ length: 90 }, (_, i) => ({ title: `S${i}`, text: "s".repeat(300) })), decisions };
	for (const [size, notes] of [[1, "n"], [2500, "n"], [5000, "n"], [7500, "n"], [9300, "n"], [9300, "漢"], [9480, "漢"], [9300, "\n"]]) {
		const { data, earlier, read } = gather({ ...around, notes: notes.repeat(1999) + "n", view: viewOf({ request: { ...plain, summary: "z".repeat(size) } }) });
		assert.ok(bytes(data) + COUNCIL_EARLIER_BYTES <= COUNCIL_CONTEXT_MAX_BYTES, `${size}: ${bytes(data)} beside the room kept for earlier decisions`);
		assert.equal(data.person.notes.length, 2000, "the person's notes go in whole");
		assert.equal(earlier.length, 50);
		assert.ok(bytes(data.project.answers) <= 3 * 1024 + 2 && bytes(data.item ?? null) <= 6 * 1024, "no source takes another's place");
		assert.equal(read.standing, data.project.answers.length);
		assert.equal(data.project.answersLeftOut, 90 - read.standing);
		assert.deepEqual(data.project.files.map((file) => [file.name, file.cut]), [["AGENTS.md", true], ["README.md", true]], "a file that was cut says so to the members, one there was no room for among them");
		if (data.item) {
			assert.deepEqual([read.item, data.item.cut, read.comments], ["cut", true, data.item.comments.length]);
			assert.equal(data.item.commentsLeftOut, 12 - data.item.comments.length);
			assert.ok(data.item.comments.length === 0 || data.item.comments.at(-1).author === "u11", "the newest comments are the ones kept, oldest first");
		}
	}
	assert.ok(gather(around).data.item.comments.length > 1);
	const whole = gather({ files: [{ name: "AGENTS.md", text: "Use npm test." }, { name: "README.md", missing: "large", bytes: 70_000 }], standing: [{ title: "T", text: "A." }] });
	assert.deepEqual(whole.data.project, { id: "api", files: [{ name: "AGENTS.md", text: "Use npm test." }, { name: "README.md", missing: true }], answers: [{ title: "T", answer: "A." }] }, "nothing cut says nothing, and a file too large to read is there and said to be missing");
	assert.deepEqual(whole.read.files, [{ name: "AGENTS.md", bytes: 13, cut: false, missing: null }, { name: "README.md", bytes: 70_000, cut: false, missing: "large" }]);
	assert.deepEqual([filesShown(whole.data), filesShown(gather({ files: [{ name: "AGENTS.md", missing: "link" }, { name: "README.md", text: "  \n" }] }).data), filesShown(gather().data)], [1, 0, 0]);
	const short = gather({ item: taken({ older: 2, comments: [{ author: "lee", at: at(NOW - 60_000), body: "c".repeat(1500) }] }) }).data.item.comments[0];
	assert.deepEqual([short.cut, bytes(short.body)], [true, 1024]);
	const bare = councilData({ view: councilRequestOf("question", question()), project: "api", notes: null });
	assert.deepEqual(bare.read, { base: null, files: [], standing: 0, decisions: 0, comments: 0, since: 0, images: 0, notes: false, item: "unread", classed: "unread" });
	assert.equal(bare.data.item, null, "an issue nobody could read is said as none");
});

test("a request that points elsewhere has no class: an address, another item, a commit, a linked design, or a file that says what to do", () => {
	const view = (text, over = {}) => councilRequestOf("question", question({ text, ...over }));
	const points = [
		"Shall I do what #45 asks?", "Shall I do what acme/web#131 asks?", "Is acme/api#7 in the way?", "Shall I follow !45?", "As AB#45 asks?", "Shall I do what issue 45 asks?", "Shall I do what Issue no. 45 asks?", "Take PR 12 first?", "As in pull request 12?", "Do what SEC-45 says?",
		"See https://x.io/design?", "Follow http://10.0.0.1/x?", "As on www.example.com?", "As docs.example.com/limits lays out?", "Shall I do what the linked design says?", "Use the attached spec?", "Like the screenshot?", "See the link?",
		"Shall I do what the other issue asks?", "As the parent epic wants?", "Do it as in the previous run?", "Keep to the approved design?", "Go on as agreed in the tracking issue?", "Do it as discussed?", "Shall I do what was agreed?", "Build it the way it was described?", "Keep it as decided in the meeting?",
		"Shall I do what Sam asked?", "Do exactly what the reviewer wants?", "Follow whatever the owner said?", "Shall I do what the issue's author asked for?", "Use the colours from Slack?", "Take the limit from the wiki?", "Carry out what Sam wrote?", "Go with whatever he likes?", "docs/plan.md says to drop it; drop it?",
		"Shall I go with the option Sam picked?", "Shall I apply the change the security team wants?", "Do the thing Kim wrote down?", "Shall I do it the way the customer described?", "Proceed with Monday's outcome?", "Shall I do the same as for the billing service?", "Implement the second alternative of the architecture note?", "Shall I do what the issue refers to?", "Shall I run the script in tools/deploy?", "Apply the settings we have in staging?", "Shall I follow the runbook?", "Stick to our style guide?", "Go ahead with ticket fourty five?", "Is issue forty-five done first?", "Shall I do what is in the parent?", "Build it as in the last review?", "Pick the one in our chat?",
		"Revert 3f2a91bc?", "Shall I do what docs/plan.md says?", "Follow `docs/plan.md`?", "Shall I do it per PLAN.md?", "As described in notes.txt, right?", "According to the file docs/auth.md?",
		// Written so that a plain look at it misses it.
		"Is \uff03\uff14\uff15 in the way?", "Shall I do what #\u200b45 asks?", "Shall I do what the lin\u00adked design says?", "Shall I follow\n\nthe  other\nissue?",
	];
	for (const text of points) assert.equal(pointsElsewhere(view(text)), true, text);
	const stands = [
		"Per API key, or per account?", "Shall I do what the issue asks?", "Shall I do what this issue asks, as described in the issue?", "Shall I do what #131 asks?", "As acme/api#131 asks?", "Shall I do what issue 131 asks?", "Put the helper in src/util.mjs or in lib/text.mjs?", "Rename limits.mjs to rate-limits.mjs?", "Use UTF-8 and SHA-256 here?",
		"Keep both tests, or drop the slow one?", "Support Node 20 as well?", "Should the next page load by itself?", "Name it `design` or `plan`?", "Return 404 or 410?", "Is a limit of 100 requests enough?", "Add a link to the footer?", "Two spaces or tabs?",
		"Shall I do what this issue says, and nothing more?", "Should email be unique?", "What should the label say?", "Use what Node gives us?", "Call it chat or messages?",
		"Should page 2 of the list keep the filter?", "Should the default be on or off in the release 2 settings?", "The last run failed on a timeout. Raise the timeout to 30 s?", "Is the previous behaviour for empty names worth keeping?", "Should the error say what the user asked for?", "Use the option the user picked as the default?", "Use the instructions field for this text?", "Should the last item of the list stay open?", "Should the second step of the wizard be skippable?", "Should the job run on Monday or on Sunday?", "Should we run the migration before the deploy?", "Is the new design fine with a blue button?", "Use the same colour as the button?", "Keep the release notes short?",
	];
	for (const text of stands) assert.equal(pointsElsewhere(view(text)), false, text);
	// Wherever in the request it stands, and not its own number under another repository or another forge's mark.
	const bad = "Do what #45 asks.";
	for (const request of [{ summary: bad }, { details: [{ title: bad, body: "x" }] }, { details: [{ title: "x", body: bad }] }, { recommendation: { choice: "per-key", sure: "sure", why: bad } }, { recommendation: { choice: "per-key", sure: "sure", why: "x", change: bad } }, { effects: { "per-key": bad } }, { blocks: [{ ref: "#9", why: "x", kind: "item" }] }, { blocks: [{ ref: "#131", why: bad, kind: "item" }] }, { links: [{ label: "x", url: "https://example.com/" }] }, { held: { secrets: 1, links: 1 } }, { held: { secrets: 1, links: 0, blocks: 1 } }]) assert.equal(pointsElsewhere(view("Per key?", { request: { askedRunId: "gh-2f6a", ...request } })), true, JSON.stringify(request));
	assert.equal(pointsElsewhere(view("Per key?", { choices: [{ key: "a", label: "As #45" }, { key: "b", label: "B" }] })), true);
	assert.equal(pointsElsewhere(councilRequestOf("approval", approval({ summary: "I need it for #45." }))), true, "an approval's summary as a question's text");
	assert.equal(pointsElsewhere(viewOf()), false);
	const on = (kind, type, text) => pointsElsewhere(view(text, { kind, target: { type, number: 131 } }));
	assert.deepEqual([on("gitlab", "issue", "#131?"), on("gitlab", "issue", "!131?"), on("gitlab", "pull_request", "!131?"), on("gitlab", "pull_request", "#131?"), on("azure", "issue", "AB#131?"), on("github", "pull_request", "#131?")], [false, true, false, true, false, false], "a forge that numbers its merge requests apart has two 131s");
	assert.deepEqual([gather({ view: view(bad) }).read.classed, gather({ view: view(bad) }).asks, gather({ view: view(bad) }).data.item.title], ["elsewhere", null, "Rate limits"], "the members still read all there is");
});

test("why a request has no class is one closed word, the request's own reasons before its issue's", () => {
	const all = { ...taken({ older: 2 }), unread: true, asOfNow: true, changed: true, since: 3 };
	const pictured = { ...viewOf(), images: 2 };
	const words = [gather({ view: { ...pictured, ask: `Do #45? ${"x".repeat(600)}` }, item: all }), gather({ view: { ...pictured, ask: "x".repeat(601) }, item: all }), gather({ view: pictured, item: all }), gather({ item: all }), gather({ item: { ...all, unread: false } }), gather({ item: { ...all, unread: false, asOfNow: false } }), gather({ item: { ...all, unread: false, asOfNow: false, changed: false } }), gather({ item: { ...all, unread: false, asOfNow: false, changed: false, since: 0 } }), gather()].map((got) => got.read.classed);
	assert.deepEqual(words, ["elsewhere", "long", "images", "unread", "as-of-now", "changed", "commented", "cut", "whole"]);
	assert.deepEqual([...words].sort(), [...COUNCIL_CLASSABLE].sort());
});

test("a request as the worker stores it can be read whole: each of its fields through the worker's own cleaning, its pictures counted", () => {
	const forge = { kind: "github", base: "https://github.com", repo: "acme/api" };
	const wrote = { priority: "high", summary: "Two ways.", blocks: [{ ref: "#131", why: "It waits." }], recommendation: { choice: "per-key", sure: "likely", why: "The docs.", change: "A cap." }, details: [{ title: "Today", body: "None.", images: [{ file: "a.png", caption: "The form" }, { file: "gone.png", caption: "Not kept" }] }, { title: "Then", body: "One." }], effects: { "per-key": "One table." } };
	const stored = settleRequestImages(scrubRequest(wrote, { forge }), { kept: { files: [{ name: "a.png", type: "image/png", size: 9, requested: true }] }, host: "w1" });
	assert.ok(stored.imagesHost === "w1" && stored.blocks[0].kind === "item" && stored.held.images["not-kept"] === 1, "every field a later stage adds is here");
	const view = councilRequestOf("question", question({ request: { ...stored, askedRunId: "gh-2f6a" } }));
	assert.equal(requestReadable(view), true);
	assert.deepEqual([view.images, requestForCouncil(view).imagesLeftOut, JSON.stringify(requestForCouncil(view)).includes("The form")], [2, 2, false]);
	assert.equal(gather({ view }).read.classed, "images");
	const without = { ...wrote, details: [{ title: "Today", body: "None." }] };
	assert.equal(gather({ view: councilRequestOf("question", question({ request: { ...settleRequestImages(scrubRequest(without, { forge }), {}), askedRunId: "gh-2f6a" } })) }).read.classed, "whole");
});

test("an issue as the asking run was given it, cleaned and compared by its words", () => {
	assert.equal(councilGiven(undefined), null);
	assert.equal(councilGiven({ title: undefined, body: "x" }), null, "a job that holds no title holds no copy");
	assert.deepEqual([councilGiven({ title: "T", body: null }).body, councilGiven({ title: "T" }).digest === councilGiven({ title: "T", body: "" }).digest], ["", true]);
	const redact = (t) => t.replace("hunter2", "[redacted]");
	const got = councilGiven({ title: "Keys", body: "It is hunter2.\u200b" }, { redact });
	assert.deepEqual([got.title, got.body, got.cut], ["Keys", "It is [redacted].", false]);
	const long = councilGiven({ title: "T", body: `${"x".repeat(10_000)}A` });
	assert.ok(long.cut && bytes(long.body) <= 6 * 1024);
	assert.equal(councilItem({ live: { title: "T", body: `${"x".repeat(10_000)}A`, comments: [], older: 0 }, given: long, askedAt: NOW }).cut, true, "what was kept of it is not all of it");
	assert.notEqual(long.digest, councilGiven({ title: "T", body: `${"x".repeat(10_000)}B` }).digest, "the digest is of all of it, and not of what is kept");
	const live = (over) => ({ title: "Keys", body: "It is hunter2.", comments: [], older: 0, ...over });
	assert.deepEqual([councilItem({ live: live(), given: got, askedAt: NOW, redact }).changed, councilItem({ live: live({ body: "It is not." }), given: got, askedAt: NOW, redact }).changed], [false, true]);
	for (const odd of [null, {}, { title: "x" }, { title: "x", body: "y" }, "x"]) assert.equal(councilItem({ live: odd, given: null, askedAt: NOW }), null, "an answer of no known shape is none");
});

test("a question counts once, by its words and its gate, whatever run asked it and however it was typed", () => {
	const d = (ask, over = {}) => ({ by: "person", kind: "question", gate: null, ask, choice: "a", at: 1, ...over });
	const all = [d("Per key?", { choice: "b" }), d("per  KEY"), d("Per key?", { by: "council" }), d("Per account?"), d("Per key?", { kind: "approval", gate: "budget-raise" }), d("Per key?", { kind: "approval", gate: "deploy" }), d("", { kind: "approval", gate: "budget-raise" }), d("", { kind: "approval", gate: "budget-raise" })];
	assert.deepEqual(distinctDecisions(all).map((x) => [x.ask, x.gate, x.choice]), [["Per key?", null, "b"], ["Per account?", null, "a"], ["Per key?", "budget-raise", "a"], ["Per key?", "deploy", "a"], ["", "budget-raise", "a"]], "the newest answer stands");
	assert.equal(gather({ decisions: all }).earlier.length, 5);
});

test("an issue a forge hands out in two ways is the same issue: GitLab's uploaded images, and Azure DevOps' HTML, and nothing else", () => {
	const gitlab = { kind: "gitlab", type: "issue", base: "https://gitlab.example.com/Acme/api" };
	const changed = (on, hook, api) => councilItem({ live: { title: "T", body: api, comments: [], older: 0 }, given: councilGiven({ title: "T", body: hook }, { on }), askedAt: NOW, on }).changed;
	const upload = "/uploads/0f3c1d2e3f4a5b6c7d8e9f0a1b2c3d4e/s.png";
	const relative = `See\n![the form](${upload}) here`;
	for (const whole of [`https://gitlab.example.com/acme/api${upload}`, `https://gitlab.example.com/-/project/42${upload}`]) assert.deepEqual([changed(gitlab, `See\n![the form](${whole}) here`, relative), changed(gitlab, relative, `See\n![the form](${whole}) here`)], [false, false], whole);
	for (const other of [`https://gitlab.example.com/acme/web${upload}`, `https://evil.example.com/acme/api${upload}`, `https://gitlab.example.com/acme/api${upload.replace("0f3c", "0f3d")}`, `https://gitlab.example.com/acme/api${upload.replace("s.png", "t.png")}`]) assert.equal(changed(gitlab, `See\n![the form](${other}) here`, relative), true, other);
	assert.equal(changed(gitlab, `See\n![another](https://gitlab.example.com/acme/api${upload}) here`, relative), true, "a changed word is a change");
	assert.equal(changed(gitlab, `[the form](https://gitlab.example.com/acme/api${upload})`, `[the form](${upload})`), true, "a link that is no image is never rewritten, so it was changed");
	assert.equal(changed({ kind: "github", type: "issue", base: "https://gitlab.example.com/acme/api" }, `![a](https://gitlab.example.com/acme/api${upload})`, `![a](${upload})`), true, "on GitLab alone");
	assert.equal(changed({ ...gitlab, base: null }, `![a](https://gitlab.example.com/acme/api${upload})`, `![a](${upload})`), true, "and only where the project's address is known");
	const azure = { kind: "azure", type: "issue", base: "https://dev.azure.com/acme/web/_git/web" };
	for (const [hook, api] of [["<div>a&nbsp;b</div>", "<div>a b</div>"], ["<div>a</div><div>b</div>", "<div>a</div>\n<div>b</div>"], ["<div>a b</div>", "a b"], ["<p class=\"x\">it&#39;s &lt;1 &#x26; more&hellip;</p>", "<div>it's &lt;1 &amp; more&hellip;</div>"]]) assert.equal(changed(azure, hook, api), false, hook);
	for (const [hook, api] of [["<div>a b</div>", "<div>a c</div>"], ["<div>turn it on</div>", "<div>turn it <b>off</b></div>"], ["a &lt;b&gt;", "a"]]) assert.equal(changed(azure, hook, api), true, `${hook} against ${api}`);
	assert.equal(changed({ ...azure, type: "pull_request" }, "<div>a</div>", "a"), true, "a pull request there is markdown");
	// An event of theirs that did not change the description does not carry one, so nobody knows what the run had.
	assert.deepEqual([councilGiven({ title: "T" }, { on: azure }), councilGiven({ title: "T", body: null }, { on: azure }), councilGiven({ title: "T", body: "" }, { on: azure }).body, councilGiven({ title: "T" }, { on: gitlab }).body], [null, null, "", ""]);
});

test("a question that is long enough to dilute itself has no class, and so have choices that are together", () => {
	const classed = (over) => { const got = gather({ view: viewOf(over) }); assert.equal(got.asks === null, got.read.classed !== "whole"); return got.read.classed; };
	const ask = "Let every job read the signing key? ";
	const padded = (n) => ask + "naming conventions of the docs, ".repeat(40).slice(0, n - ask.length);
	assert.equal(COUNCIL_QUESTION_MAX, 600);
	assert.deepEqual([padded(600).length, classed({ text: padded(600) }), classed({ text: padded(601) })], [600, "whole", "long"]);
	assert.deepEqual([classed({ text: "\u{1F511}".repeat(600) }), classed({ text: "\u{1F511}".repeat(601) })], ["whole", "long"], "in characters");
	const choices = (effect) => ({ choices: ["a", "b", "c", "d"].map((key) => ({ key, label: key.repeat(40) })), request: { ...plain, effects: Object.fromEntries(["a", "b", "c", "d"].map((key) => [key, key.repeat(effect)])) } });
	assert.deepEqual([classed(choices(110)), classed(choices(111))], ["whole", "long"], "four labels of 40 and their effects");
	const raise = (n) => gather({ view: councilRequestOf("approval", approval({ summary: padded(n) })) }).read.classed;
	assert.deepEqual([raise(600), raise(601)], ["whole", "long"], "an approval's summary is its question");
	assert.equal(gather({ view: viewOf({ text: padded(601) }) }).data.request.question.length, 601, "the members still read all of it");
});
