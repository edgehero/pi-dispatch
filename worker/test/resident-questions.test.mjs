import assert from "node:assert/strict";
import { makeResidentInboxSeq, residentInboxSeqKey } from "../src/resident-seq.mjs";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { INBOX_FILE_MAX_BYTES, INBOX_FILE_PATTERN } from "../../image/runner/src/inbox.mjs";
import { ANSWER_TEXT_MAX_BYTES } from "../src/console-answer.mjs";
import { makeQuestionStore, publicQuestion, questionRequestOf, QUESTION_CAP_PER_RESIDENT, QUESTION_FINISHED_TTL_MS, QUESTION_RESIDENT_DROPPED_TTL_MS, QUESTION_RESIDENT_OPENS_MAX, QUESTION_RESIDENT_OPENS_WINDOW_MS, QUESTION_RESIDENT_READ_MAX, questionKeys, questionSubjectKey, residentQuestionId } from "../src/question-record.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { makeCheckResidentQuestionPolicy } from "../src/question-runtime.mjs";
import { judgeResidentPage, residentPageQuestions } from "../src/resident-page.mjs";
import { makeResidentQuestions, RESIDENT_ANSWER_FILE_RE, RESIDENT_ANSWERS_FULL_PASS_MS, residentAnswerFile, residentAnswerFileName, residentAnswerId, residentAnswerOf, residentInboxNextSeq } from "../src/resident-questions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1166: a resident's questions, from its page's question blocks to their records and from a person's answer to a
 * file in its read-only /inbox, by the resident's lease holder. The store and the lease are the real scripts on the
 * suite's Valkey; the folder is a temporary one.
 */

const PREFIX = `run:question-resident-test-${randomBytes(6).toString("hex")}:`;
const AT = Date.parse("2026-12-01T09:00:00Z");
const page = (...blocks) => {
	const judged = judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-12-01T09:00:00Z", tone: "attention", summary: "Questions wait.", blocks })), { questions: true });
	assert.ok(judged.page, JSON.stringify(judged));
	return residentPageQuestions(judged.page);
};
const ROUTE = { type: "question", key: "route", cue: "owner-decision", options: "approve-decline", question: "Label issues with no steps to reproduce as needs-repro?" };
const QUEUE = { type: "question", key: "queue", cue: "decision", options: "choice", item: "github:acme/api#140", question: "Which queue should acme/api#140 go to?", choices: [{ key: "fix", label: "Queue a fix" }, { key: "review", label: "Queue a review" }] };
const WHY = { type: "question", key: "why", cue: "input", options: "free-text", question: "Why did the labeler not take #144?" };

test("an answer's file: the job inbox's name rule, one id per record and generation, and the answer by the question's options, cleaned and never cut (#1166)", () => {
	const id = residentAnswerId("a".repeat(64), AT, 2);
	assert.match(id, /^[0-9a-f]{32}$/);
	assert.notEqual(residentAnswerId("a".repeat(64), AT, 3), id);
	assert.notEqual(residentAnswerId("a".repeat(64), AT + 1, 2), id, "another life of the same record, at the same generation");
	assert.equal(residentAnswerId("a".repeat(64), undefined, 2), null);
	assert.equal(residentAnswerFileName(7, id), `000007-${id}.json`);
	assert.match(residentAnswerFileName(7, id), INBOX_FILE_PATTERN, "the job inbox's own pattern");
	assert.match(residentAnswerFileName(999_999, id), RESIDENT_ANSWER_FILE_RE);
	const rec = (options, answer) => ({ id: "b".repeat(64), key: "k", generation: 1, firstAskedAt: AT, options, answer });
	assert.deepEqual(residentAnswerOf(rec("choice", { choice: "fix" })), { choice: "fix" });
	assert.deepEqual(residentAnswerOf(rec("approve-decline", { decision: "approved", text: "" })), { approve: true });
	assert.deepEqual(residentAnswerOf(rec("approve-decline", { decision: "declined", text: "  not now\u0007 " })), { decline: "not now" });
	assert.deepEqual(residentAnswerOf(rec("approve-decline", { decision: "declined", text: "" })), { decline: "" });
	assert.deepEqual(residentAnswerOf(rec("free-text", { text: "line one\r\nline‮two" })), { text: "line one\nlinetwo" });
	assert.equal(residentAnswerOf(rec("free-text", { text: "x".repeat(ANSWER_TEXT_MAX_BYTES + 1) })), null, "refused, never cut");
	assert.equal(residentAnswerOf(rec("free-text", { text: "  " })), null);
	assert.equal(residentAnswerOf(rec("approve-decline", {})), null);
	assert.equal(residentAnswerOf(rec("choice", undefined)), null);
	const file = residentAnswerFile(rec("free-text", { text: "\"".repeat(ANSWER_TEXT_MAX_BYTES) }));
	assert.deepEqual(JSON.parse(file.text), { v: 1, id: residentAnswerId("b".repeat(64), AT, 1), mode: "answer", source: "console", content: { key: "k", generation: 1, answer: { text: "\"".repeat(ANSWER_TEXT_MAX_BYTES) } } });
	assert.ok(Buffer.byteLength(file.text) < 2 * INBOX_FILE_MAX_BYTES, "the largest answer's file, every character escaped, stays bounded");
});

test("issue #1462: a reported To do's file carries its report, the steps a person ticked and an order that stands, never a reminder's note", () => {
	const todo = (answer, over = {}) => ({ id: "c".repeat(64), key: "web-access", generation: 2, firstAskedAt: AT, options: "todo", cue: "action", todo: { steps: ["one", "two", "three"] }, answer, ...over });
	const done = { report: { outcome: "done", reference: "acme-labeler" }, text: " added\u0007 ", by: "rob", at: AT };
	assert.deepEqual(residentAnswerOf(todo(done, { ticks: [{ step: 3, at: AT, by: "rob" }, { step: 1, at: AT, by: "ann" }] })), { report: { outcome: "done", reference: "acme-labeler", note: "added" }, ticked: [1, 3] });
	// Ordered until a day before it was reported: the day and its note go with the report, as a job's run reads them.
	const ordered = { kind: "ordered", until: Date.parse("2026-12-12T00:00:00Z"), at: AT, by: "rob", note: "from the shop" };
	assert.deepEqual(residentAnswerOf(todo(done, { hold: ordered })).ordered, { day: "2026-12-12", note: "from the shop" });
	assert.equal(residentAnswerOf(todo(done, { hold: { ...ordered, kind: "remind", note: "mine" } })).ordered, undefined, "a reminder is the person's own");
	assert.deepEqual(residentAnswerOf(todo({ report: { outcome: "cannot" }, text: "No owner is around", by: "rob", at: AT })), { report: { outcome: "cannot", note: "No owner is around" }, ticked: [] });
	assert.equal(residentAnswerOf(todo({ report: { outcome: "cannot" }, text: "", by: "rob", at: AT })), null, "cannot without why is no report");
	assert.equal(residentAnswerOf(todo({ text: "x", by: "rob", at: AT })), null, "no report, no file: never its note taken for a text answer");
	const file = JSON.parse(residentAnswerFile(todo(done)).text);
	assert.deepEqual(file.content, { key: "web-access", generation: 2, answer: { report: { outcome: "done", reference: "acme-labeler", note: "added" }, ticked: [] } });
	// Issue #1743: steps pi wrote anew are not the page's, so the file says what each number means, and never what a command was.
	const steps = ["Open the Apps", { do: "Add acme/web", where: { kind: "computer", name: "Terminal" }, command: "gh api /secret-path" }];
	const anew = residentAnswerOf(todo(done, { todo: { steps }, restepped: { at: AT, generation: 2 }, ticks: [{ step: 1, at: AT, by: "rob" }, { step: 2, at: AT, by: "rob", skip: 1 }] }));
	assert.deepEqual([anew.ticked, anew.over, anew.steps], [[1], 1, ["Open the Apps", "Add acme/web"]]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-questions tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the question store and the lease need real Valkey";
let redis;
const names = [];
async function world({ closedSites } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; } };
	const name = `q${randomBytes(5).toString("hex")}`;
	names.push(name);
	const store = makeQuestionStore({ redis, now: clock.now, prefix: PREFIX });
	const lease = makeResidentLease({ redis, name, host: "mini2", now: clock.now });
	assert.equal((await lease.acquire()).held, true);
	const residentsDir = tempDir("resident-questions-");
	const logs = [];
	const asked = [];
	const opened = [];
	const questions = makeResidentQuestions({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir, ...(closedSites ? { closedSites } : {}), onAsked: (rows) => { asked.push(clock.now()); opened.push(...rows); }, now: clock.now, log: (event, fields) => logs.push([event, fields]) });
	const inbox = join(residentsDir, name, "inbox");
	const files = () => (fs.existsSync(inbox) ? fs.readdirSync(inbox).sort() : []);
	const read = (file) => JSON.parse(fs.readFileSync(join(inbox, file), "utf8"));
	const answer = (key, fields, generation = 1, decisionId = `console-${randomBytes(4).toString("hex")}`) => store.answer({ id: residentQuestionId(name, key), generation, decisionId, actor: { kind: "operator", id: "h-op" }, by: "rob", ...fields });
	// The id of a key's answer file, from its record as it stands now.
	const fileId = async (key) => {
		const { record } = await store.read(residentQuestionId(name, key));
		return residentAnswerId(record.id, record.firstAskedAt, record.generation);
	};
	return { store, lease, clock, name, residentsDir, inbox, files, read, answer, fileId, questions, logs, asked, opened };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	for (const name of names) await redis.del(residentLeaseKey(name), residentGenKey(name), residentInboxSeqKey(name));
	await redis.quit();
});

test("a page's questions open their records; a page read again changes nothing; a block that changed asks again; one that left goes first, open withdrawn and answered closed (#1166)", { skip }, async () => {
	const w = await world();
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, QUEUE) }), { opened: 2, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	assert.equal(w.asked.length, 1, "a question asked arms the question sweep");
	// Issue #1326: and the ones that opened, for the operator's script: no words of the page.
	assert.deepEqual(w.opened, [["route", "owner-decision", "approve-decline"], ["queue", "decision", "choice"]].map(([key, cue, options]) => ({ name: w.name, id: residentQuestionId(w.name, key), generation: 1, cue, options, priority: null })));
	w.clock.set(AT + 60_000);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, QUEUE) }), { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 }, "read every minute, nothing changes");
	assert.equal(w.asked.length, 1);
	assert.equal((await w.store.read(residentQuestionId(w.name, "route"))).record.askedAt, AT);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page({ ...ROUTE, question: "Label them needs-repro now?" }, QUEUE) }), { opened: 0, asked: 1, withdrawn: 0, closed: 0, failed: 0 });
	assert.equal((await w.store.read(residentQuestionId(w.name, "route"))).record.generation, 2);
	assert.equal((await w.answer("queue", { choice: "fix" })).ok, true);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(WHY) }), { opened: 1, asked: 0, withdrawn: 1, closed: 1, failed: 0 });
	const [route, queue] = await Promise.all(["route", "queue"].map(async (key) => (await w.store.read(residentQuestionId(w.name, key))).record));
	assert.deepEqual([route.state, route.closed.cause, queue.state, queue.closed.cause, queue.answer.choice], ["withdrawn", "page", "closed", "page", "fix"]);
	assert.deepEqual((await w.store.onResident(w.name)).records.map((r) => r.key), ["why"]);
	// Behind the lease: one that lapsed writes nothing.
	await redis.set(residentLeaseKey(w.name), "9:mini3:another");
	assert.equal((await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) })).fenced, true);
	assert.deepEqual((await w.store.onResident(w.name)).records.map((r) => r.key), ["why"], "nothing changed");
});

test("an answer reaches the /inbox once: a file of the contract's shape, mode 0444, numbered by a counter beside the folder, then the record claimed; a closed question's file goes, and no number is ever used twice (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, QUEUE, WHY) });
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 0 }, "nothing answered, nothing written");
	assert.deepEqual(w.files(), []);
	await w.answer("route", { decision: "approved" });
	w.clock.set(AT + 1000);
	await w.answer("queue", { choice: "review" });
	w.clock.set(AT + 2000);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 2, removed: 0, failed: 0 });
	const routeId = await w.fileId("route");
	const queueId = await w.fileId("queue");
	assert.deepEqual(w.files(), [`000001-${routeId}.json`, `000002-${queueId}.json`]);
	for (const file of w.files()) {
		assert.match(file, INBOX_FILE_PATTERN);
		assert.equal(fs.statSync(join(w.inbox, file)).mode & 0o777, 0o444, "read-only to everyone, the resident included");
	}
	assert.deepEqual(w.read(w.files()[0]), { v: 1, id: routeId, mode: "answer", source: "console", content: { key: "route", generation: 1, answer: { approve: true } } });
	assert.deepEqual(w.read(w.files()[1]).content, { key: "queue", generation: 1, answer: { choice: "review" } });
	assert.equal(fs.readFileSync(join(w.residentsDir, w.name, "inbox.seq"), "utf8"), "2\n", "the counter beside the folder, never inside it");
	const claimed = (await w.store.read(residentQuestionId(w.name, "queue"))).record;
	assert.deepEqual([claimed.state, claimed.answer.delivered], ["claimed", { seq: 2, at: AT + 2000 }]);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 0 }, "delivered once");
	assert.deepEqual(await w.answer("queue", { choice: "fix" }), { refused: "question-already-answered" }, "a replayed answer is refused");
	assert.equal(w.files().length, 2);
	// The resident drops the question it was answered: closed, and its file goes at the next pass.
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, WHY) });
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 1, failed: 0 });
	assert.deepEqual(w.files(), [`000001-${routeId}.json`]);
	await w.answer("why", { text: "Its token ran out." });
	await w.questions.deliver({ name: w.name, lease: w.lease });
	assert.deepEqual(w.files().map((f) => f.slice(0, 6)), ["000001", "000003"], "number 2 was used and removed: never used again");
	assert.deepEqual(w.read(w.files()[1]).content.answer, { text: "Its token ran out." });
});

test("the questions pass removes only top-level files named as an answer is: a message in inbox/messages and the outbox's answer in inbox/outbox.json survive it (#1266)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	const messages = join(w.inbox, "messages");
	fs.mkdirSync(messages, { recursive: true });
	const message = `000001-${"c".repeat(32)}.json`;
	fs.writeFileSync(join(messages, message), "{}", { mode: 0o444 });
	fs.writeFileSync(join(w.inbox, "outbox.json"), "{}", { mode: 0o444 });
	fs.writeFileSync(join(w.inbox, `000009-${"d".repeat(32)}.json`), "{}");
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease, force: true })).removed, 1, "a stray answer at the top goes");
	assert.deepEqual(fs.readdirSync(messages), [message], "a message's file, a folder below, stays");
	assert.ok(fs.existsSync(join(w.inbox, "outbox.json")), "and the outbox's answer, a name no answer takes");
});

test("the questions pass never deletes inbox/items or an item's file in it, even one named as an answer is (#1263)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	const items = join(w.inbox, "items");
	fs.mkdirSync(items, { recursive: true });
	fs.writeFileSync(join(items, "i-0a1b2c3d4e5f.json"), "{}", { mode: 0o444 });
	fs.writeFileSync(join(items, `000002-${"e".repeat(32)}.json`), "{}", { mode: 0o444 });
	await w.questions.deliver({ name: w.name, lease: w.lease, force: true });
	await w.questions.deliver({ name: w.name, lease: w.lease, force: true });
	assert.ok(fs.statSync(items).isDirectory(), "the folder stays");
	assert.deepEqual(fs.readdirSync(items).sort(), [`000002-${"e".repeat(32)}.json`, "i-0a1b2c3d4e5f.json"], "and every file in it");
});

test("a crash between the file and the claim, or a claim the lease refused: the file found by its id counts as written and only the claim runs, so the same host never writes it twice; a lost lease never delivers; a counter that is not one stops delivery (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, WHY) });
	await w.answer("route", { decision: "declined", text: "Not before the release." });
	// The claim fails once, after the file was renamed into place.
	let fail = true;
	const flaky = { ...w.store, deliver: async (args) => (fail ? ((fail = false), { error: "ECONNRESET" }) : w.store.deliver(args)) };
	const crashing = makeResidentQuestions({ store: flaky, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, now: w.clock.now });
	assert.deepEqual(await crashing.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 1 });
	const [written] = w.files();
	assert.match(written, /^000001-/);
	assert.equal((await w.store.read(residentQuestionId(w.name, "route"))).record.state, "answered", "not claimed: the claim did not land");
	assert.deepEqual(await crashing.deliver({ name: w.name, lease: w.lease }), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual(w.files(), [written], "no second file");
	assert.equal(fs.readFileSync(join(w.residentsDir, w.name, "inbox.seq"), "utf8"), "1\n", "no number taken again");
	assert.deepEqual((await w.store.read(residentQuestionId(w.name, "route"))).record.answer.delivered.seq, 1);
	assert.deepEqual(w.read(written).content.answer, { decline: "Not before the release." });
	// A holder whose lease lapsed writes no file, and its claim is refused.
	await w.answer("why", { text: "Because." });
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease, held: () => false }), { fenced: true });
	assert.deepEqual(w.files(), [written]);
	let asked = 0;
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease, held: () => asked++ === 0 }), { delivered: 0, removed: 0, failed: 0, fenced: true }, "a lease that lapses during the pass writes the next file no more");
	assert.deepEqual(w.files(), [written]);
	// The lease lapses between the check and the claim (a stalled worker): the file stays, since the resident may have read
	// it already, and the record waits for its holder.
	await redis.set(residentLeaseKey(w.name), "9:mini3:another");
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 0, fenced: true });
	const why = `000002-${await w.fileId("why")}.json`;
	assert.deepEqual(w.files(), [written, why], "the file a refused claim was written for stays");
	assert.equal((await w.store.read(residentQuestionId(w.name, "why"))).record.state, "answered", "still waiting for its holder");
	// The same host takes the lease back: its next holder finds that file by its id and only claims it, so the resident
	// never reads the same answer twice under two numbers.
	await redis.del(residentLeaseKey(w.name));
	const again = makeResidentLease({ redis, name: w.name, host: "mini2", now: w.clock.now });
	assert.equal((await again.acquire()).held, true);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: again }), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual(w.files(), [written, why], "no second file");
	assert.equal(fs.readFileSync(join(w.residentsDir, w.name, "inbox.seq"), "utf8"), "2\n");
	assert.equal((await w.store.read(residentQuestionId(w.name, "why"))).record.answer.delivered.seq, 2);
	// A counter file that is not a number: a person looks, and nothing is numbered on a guess.
	await w.questions.sync({ name: w.name, lease: again, worker: "mini2", questions: page(ROUTE, WHY, QUEUE) });
	await w.answer("queue", { choice: "fix" });
	fs.writeFileSync(join(w.residentsDir, w.name, "inbox.seq"), "lost\n");
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: again }), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual(w.logs.filter(([event]) => event === "resident_answer_unwritable").map(([, f]) => f.code), ["counter-invalid"]);
	fs.writeFileSync(join(w.residentsDir, w.name, "inbox.seq"), "2\n");
	assert.equal((await w.questions.deliver({ name: w.name, lease: again })).delivered, 1);
	assert.deepEqual(w.files().map((f) => f.slice(0, 6)), ["000001", "000002", "000003"]);
});

test("a block asked again after its record's life ended writes a new file, even with the earlier life's file still in /inbox: an id never repeats across a record's lives, and the earlier file goes (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	await w.answer("route", { decision: "approved" });
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease })).delivered, 1);
	const [earlier] = w.files();
	// The delivered record is kept its time, then goes, its block still on the page and its file still in the folder. The
	// block then asks again as a new record, whose generation starts at 1 again.
	w.clock.set(AT + QUESTION_FINISHED_TTL_MS + 60_000);
	await redis.del(`${PREFIX}q:${residentQuestionId(w.name, "route")}`);
	assert.equal((await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) })).opened, 1);
	assert.equal((await w.store.read(residentQuestionId(w.name, "route"))).record.generation, 1);
	await w.answer("route", { decision: "declined", text: "Not this time." });
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 1, removed: 1, failed: 0 });
	const later = `000002-${await w.fileId("route")}.json`;
	assert.notEqual(later.slice(7), earlier.slice(7), "a new id");
	assert.deepEqual(w.files(), [later], "the new answer's own file, numbered after the earlier one, which goes");
	assert.deepEqual(w.read(later).content, { key: "route", generation: 1, answer: { decline: "Not this time." } });
});

test("the counter's temporary name is never left beside it: a failed rename removes its own, and one a crash left goes at the first pass; nothing else in the resident's folder is touched (#1166)", { skip }, async () => {
	const w = await world();
	const dir = join(w.residentsDir, w.name);
	const leftovers = () => fs.readdirSync(dir).filter((n) => n.startsWith(".inbox.seq."));
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	await w.answer("route", { decision: "approved" });
	const full = makeResidentQuestions({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, now: w.clock.now, fs: { ...fs, renameSync: (from, to) => (to.endsWith("inbox.seq") ? (() => { throw Object.assign(new Error("no room"), { code: "ENOSPC" }); })() : fs.renameSync(from, to)) } });
	assert.deepEqual(await full.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual(leftovers(), [], "a rename that failed takes its temporary name with it");
	// A crash between the counter's write and its rename: the next process's first pass removes what it left.
	fs.writeFileSync(join(dir, ".inbox.seq.0a1b2c3d4e5f"), "1\n");
	fs.writeFileSync(join(dir, ".inbox.seq.kept"), "");
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual(leftovers(), [".inbox.seq.kept"], "only the counter's own temporary names go");
	assert.equal(fs.readFileSync(join(dir, "inbox.seq"), "utf8"), "2\n", "the failed pass had taken 1 in Valkey: a gap, never a number twice (#1761)");
	assert.deepEqual(w.files().map((f) => f.slice(0, 6)), ["000002"]);
});

test("on a full disk an answer keeps the number it took, however often it is tried, and one that somebody went past is not used", { skip }, async () => {
	const w = await world();
	const counter = join(w.residentsDir, w.name, "inbox.seq");
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	await w.answer("route", { decision: "approved" });
	const seqs = makeResidentInboxSeq({ redis });
	let full = "";
	const holder = () => makeResidentQuestions({ store: w.store, seqs, residentsDir: w.residentsDir, now: w.clock.now, fs: { ...fs, renameSync: (from, to) => { if (full !== "" && to.endsWith(full)) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return fs.renameSync(from, to); } } });
	const taken = async () => Number(await redis.hget(residentInboxSeqKey(w.name), "answers"));
	const deliver = (questions) => questions.deliver({ name: w.name, lease: w.lease, force: true });
	const one = holder();
	for (const end of ["inbox.seq", ".json"]) {
		full = end;
		for (let i = 0; i < 5; i += 1) assert.deepEqual(await deliver(one), { delivered: 0, removed: 0, failed: 1 });
		assert.equal(await taken(), 1, `five tries where ${end} could not be written`);
	}
	// Somebody else took one meanwhile: this holder's own is behind it, and stays unused.
	const max = 999_999;
	assert.equal(await seqs.take({ name: w.name, kind: "answers", floor: 0, max }), 2);
	full = "";
	assert.deepEqual(await deliver(one), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual([w.files().map((f) => Number(f.slice(0, 6))), await taken(), fs.readFileSync(counter, "utf8")], [[3], 3, "3\n"]);
	// A number is used up once its file is written, also after the file is gone; and one behind what the host knows is never asked for again.
	const unused = new Map([[w.name, 3]]);
	const next = (files, delivered = []) => residentInboxNextSeq(counter, files, { seqs, name: w.name, kind: "answers", delivered, unused, fs });
	assert.equal(await next(new Map(), [3]), 4, "its record says that 3 was delivered");
	assert.equal(await next(new Map([["x", { seq: 4 }]])), 5, "a file has 4");
	assert.equal(await next(new Map()), 5, "nothing was written with it yet");
	unused.delete(w.name);
	assert.equal(await next(new Map()), 6);
	// One restored from an older backup: Valkey's number is behind, so what the counter file says goes on.
	await redis.hset(residentInboxSeqKey(w.name), "answers", "2");
	assert.equal(await next(new Map()), 7);
	assert.equal(await taken(), 7);
	// And one that stands at exactly the number this holder did not use, where the counter file is further: the file goes on.
	fs.writeFileSync(counter, "9\n");
	assert.equal(await next(new Map()), 10);
});

test("a pass that could not read every id of the resident's set removes no file: a delivered answer past the read's bound keeps its file (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	await w.answer("route", { decision: "approved" });
	await w.questions.deliver({ name: w.name, lease: w.lease });
	assert.equal(w.files().length, 1);
	// More ids than one read takes, each sorted before the real one: the delivered record is past the bound.
	const set = questionSubjectKey({ mode: "page", resident: w.name }, PREFIX);
	const filler = Array.from({ length: QUESTION_RESIDENT_READ_MAX + 8 }, (_, i) => `0${String(i).padStart(63, "0")}`);
	await redis.sadd(set, ...filler);
	assert.equal((await w.store.onResident(w.name)).complete, false);
	// Read whole (`force`): the filler moved no record, so the resident's `v` alone would let the pass rest.
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease, force: true }), { delivered: 0, removed: 0, failed: 0 });
	assert.equal(w.files().length, 1, "kept: this pass did not see its record");
	await redis.srem(set, ...filler);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease, force: true }), { delivered: 0, removed: 0, failed: 0 });
	assert.equal(w.files().length, 1);
});

test("an answer given by a console on another host, another process writing the same Valkey, is delivered by the resident's holder here (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(QUEUE) });
	const id = residentQuestionId(w.name, "queue");
	const script = `import { makeRedisClient } from ${JSON.stringify(new URL("../src/connection.mjs", import.meta.url).href)};
import { makeQuestionStore } from ${JSON.stringify(new URL("../src/question-record.mjs", import.meta.url).href)};
const u = new URL(process.env.VALKEY_TEST_URL); u.pathname = "/0";
const redis = makeRedisClient(u.toString()); redis.on("error", () => {});
const out = await makeQuestionStore({ redis, prefix: process.argv[1] }).answer({ id: process.argv[2], generation: 1, decisionId: "console-elsewhere", actor: { kind: "operator", id: "h-ann" }, by: "ann", choice: "fix" });
process.stdout.write(JSON.stringify({ ok: out.ok === true, state: out.record?.state ?? null, refused: out.refused ?? null }));
await redis.quit();`;
	const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, PREFIX, id], { env: process.env, timeout: 20_000 });
	assert.deepEqual(JSON.parse(stdout), { ok: true, state: "answered", refused: null });
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease })).delivered, 1);
	assert.deepEqual(w.read(w.files()[0]).content, { key: "queue", generation: 1, answer: { choice: "fix" } });
	assert.equal((await w.store.read(id)).record.answer.by, "ann", "who answered is kept for an operator's read");
});

test("a resident moved to another worker: its holder there publishes the same blocks as unchanged and the records name that worker, their time to live kept, so the sweep of the worker it left never withdraws them (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, QUEUE) });
	await w.answer("queue", { choice: "fix" });
	await w.questions.deliver({ name: w.name, lease: w.lease });
	const recordKey = (key) => `${PREFIX}q:${residentQuestionId(w.name, key)}`;
	const ttl = await redis.pttl(recordKey("queue"));
	assert.ok(ttl > 0, "a delivered record is kept its time");
	// The entry now names mini3: mini2 gives the lease up, and mini3's holder reads the same page.
	await w.lease.release();
	const moved = makeResidentLease({ redis, name: w.name, host: "mini3", now: w.clock.now });
	assert.equal((await moved.acquire()).held, true);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: moved, worker: "mini3", questions: page(ROUTE, QUEUE) }), { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	const [route, queue] = await Promise.all(["route", "queue"].map(async (key) => (await w.store.read(residentQuestionId(w.name, key))).record));
	assert.deepEqual([route.state, route.worker, route.generation, queue.state, queue.worker], ["open", "mini3", 1, "claimed", "mini3"]);
	assert.equal(await redis.pttl(recordKey("route")), -1, "an open record still has no expiry");
	const left = await redis.pttl(recordKey("queue"));
	assert.ok(left > 0 && left <= ttl, "the delivered record keeps its time to live");
	// mini2's file no longer names the resident: its sweep leaves both records to mini3.
	const checkOnMini2 = makeCheckResidentQuestionPolicy({ entries: () => ({}), workerName: "mini2" });
	assert.deepEqual([checkOnMini2(route), checkOnMini2(queue)], [{ ok: true }, { ok: true }]);
	const checkOnMini3 = makeCheckResidentQuestionPolicy({ entries: () => ({}), workerName: "mini3" });
	assert.deepEqual(checkOnMini3(route), { refused: "question-policy-changed" }, "the worker it moved to judges it");
	await moved.release();
});

test("an entry that stops asking withdraws its open and answered questions; a delivered one stays, with its file (#1166)", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, QUEUE, WHY) });
	await w.answer("route", { decision: "approved" });
	await w.questions.deliver({ name: w.name, lease: w.lease });
	await w.answer("queue", { choice: "fix" });
	assert.deepEqual(await w.questions.withdrawAll({ name: w.name, lease: w.lease }), { withdrawn: 2, failed: 0 });
	const states = await Promise.all(["route", "queue", "why"].map(async (key) => (await w.store.read(residentQuestionId(w.name, key))).record));
	assert.deepEqual(states.map((r) => [r.state, r.closed?.cause ?? null]), [["claimed", null], ["withdrawn", "policy"], ["withdrawn", "policy"]]);
	assert.equal(w.files().length, 1);
	assert.deepEqual(await w.questions.withdrawAll({ name: w.name, lease: w.lease }), { withdrawn: 0, failed: 0 }, "asked again, nothing more");
});

/** `n` free-text question blocks of keys `q-<from + i>`, each asking its own question. */
const many = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ type: "question", key: `q-${from + i}`, cue: "owner-decision", options: "free-text", question: `Item ${from + i} waits for the owner: what should happen to it?` }));

test("a page of 30 questions, far past the three it once held: each opens its own record and none sets another aside, the holder reads them all, every answer reaches /inbox, and a block that leaves goes alone (#1166)", { skip }, async () => {
	const w = await world();
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(30)) }), { opened: 30, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	const listed = await w.store.onResident(w.name);
	assert.equal(listed.complete, true);
	assert.deepEqual(listed.records.map((r) => r.state), Array(30).fill("open"), "thirty open, none superseded");
	w.clock.set(AT + 3_600_000);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(30)) }), { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 }, "the hourly sync of the same page writes nothing");
	for (let i = 0; i < 30; i++) assert.equal((await w.answer(`q-${i}`, { text: `Answer ${i}.` })).ok, true);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 30, removed: 0, failed: 0 });
	assert.equal(w.files().length, 30);
	assert.deepEqual(w.files().map((f) => w.read(f).content.answer.text).sort(), Array.from({ length: 30 }, (_, i) => `Answer ${i}.`).sort());
	// Five blocks leave the page: their questions close and their files go; the other 25 stay as they are.
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(25, 5)) }), { opened: 0, asked: 0, withdrawn: 0, closed: 5, failed: 0 });
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 5, failed: 0 });
	assert.equal(w.files().length, 25);
	assert.deepEqual((await w.store.onResident(w.name)).records.map((r) => r.state), Array(25).fill("claimed"));
});

test("the store holds at most QUESTION_CAP_PER_RESIDENT open questions of one resident: one more (a block that left the page whose withdraw failed) sets the oldest aside, which its page asks again at the next sync (#1166)", { skip }, async () => {
	const w = await world();
	const blocks = many(QUESTION_CAP_PER_RESIDENT);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...blocks) }), { opened: QUESTION_CAP_PER_RESIDENT, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	// A block the page no longer holds, its record still open as a failed withdraw leaves it: one past the cap.
	w.clock.set(AT + 60_000);
	const [left] = page({ type: "question", key: "left-the-page", cue: "input", options: "free-text", question: "Still open?" });
	const out = await w.store.publish({ resident: w.name, key: left.key, cue: left.cue, options: left.options, text: left.question, mode: "page", runId: left.digest, at: w.clock.now(), worker: "mini2" }, { fence: { key: w.lease.key, value: w.lease.value() } });
	assert.equal(out.role, "opened");
	assert.equal(out.superseded.length, 1, "the oldest open one is set aside, and only it");
	const aside = (await w.store.read(out.superseded[0])).record;
	assert.deepEqual([aside.state, aside.closed.cause], ["superseded", "cap"]);
	const asideTtl = await redis.pttl(`${PREFIX}q:${aside.id}`);
	assert.ok(asideTtl > 0 && asideTtl <= QUESTION_RESIDENT_DROPPED_TTL_MS, "set aside unanswered: kept a day, not 32");
	const listed = await w.store.onResident(w.name);
	assert.equal(listed.records.length, QUESTION_CAP_PER_RESIDENT, "never more open than the cap");
	assert.equal(listed.complete, true);
	// The next sync withdraws the block that left first, then asks the one set aside again, at once.
	w.clock.set(AT + 120_000);
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...blocks) }), { opened: 1, asked: 0, withdrawn: 1, closed: 0, failed: 0 });
	const back = (await w.store.read(aside.id)).record;
	assert.deepEqual([back.state, back.generation], ["open", 2]);
	const after = await w.store.onResident(w.name);
	assert.deepEqual([after.records.length, after.records.every((r) => r.state === "open" && r.key !== "left-the-page")], [QUESTION_CAP_PER_RESIDENT, true]);
});

test("a resident opens at most QUESTION_RESIDENT_OPENS_MAX questions an hour: a page that names new keys on every read is held to it, says so, and asks the rest once the window lets it; a block that left unanswered is kept a day (#1166)", { skip }, async () => {
	const w = await world();
	const n = QUESTION_CAP_PER_RESIDENT;
	assert.equal(QUESTION_RESIDENT_OPENS_MAX, 2 * n);
	const sync = (from) => w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(n, from)) });
	assert.deepEqual(await sync(0), { opened: n, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	w.clock.set(AT + 60_000);
	assert.deepEqual(await sync(1000), { opened: n, asked: 0, withdrawn: n, closed: 0, failed: 0 });
	const left = await redis.pttl(`${PREFIX}q:${residentQuestionId(w.name, "q-0")}`);
	assert.ok(left > 0 && left <= QUESTION_RESIDENT_DROPPED_TTL_MS, `a block that left unanswered is kept a day, not 32: ${left}`);
	// The hour's opens are spent: the next page's blocks wait, and the pass says how many.
	w.clock.set(AT + 120_000);
	assert.deepEqual(await sync(2000), { opened: 0, asked: 0, withdrawn: n, closed: 0, failed: 0, limited: n });
	assert.deepEqual(w.logs.filter(([event]) => event === "resident_questions_limited"), [["resident_questions_limited", { name: w.name, waiting: n }]]);
	assert.equal((await w.store.onResident(w.name)).records.length, 0, "nothing open, nothing made");
	// A page that keeps its keys asks nothing new and meets no bound: its records are written once.
	w.clock.set(AT + QUESTION_RESIDENT_OPENS_WINDOW_MS);
	assert.deepEqual(await sync(2000), { opened: n, asked: 0, withdrawn: 0, closed: 0, failed: 0 }, "the window passed: asked");
	w.clock.set(AT + QUESTION_RESIDENT_OPENS_WINDOW_MS + 60_000);
	assert.deepEqual(await sync(2000), { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	// An entry that stops asking: its open ones withdrawn by policy keep the 32 days, as before.
	await w.questions.withdrawAll({ name: w.name, lease: w.lease });
	const policy = await redis.pttl(`${PREFIX}q:${residentQuestionId(w.name, "q-2000")}`);
	assert.ok(policy > QUESTION_RESIDENT_DROPPED_TTL_MS && policy <= QUESTION_FINISHED_TTL_MS, `withdrawn by its policy: kept 32 days (${policy})`);
});

test("the holder's delivery pass reads the resident's records only when one moved (its `v`), at least every RESIDENT_ANSWERS_FULL_PASS_MS, and whole before a start (#1166)", { skip }, async () => {
	const w = await world();
	let reads = 0;
	const counted = { ...w.store, onResident: (...a) => (reads++, w.store.onResident(...a)) };
	const holder = makeResidentQuestions({ store: counted, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, now: w.clock.now });
	await holder.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(30)) });
	const pass = () => holder.deliver({ name: w.name, lease: w.lease });
	reads = 0;
	await pass();
	await pass();
	assert.equal(reads, 1, "the first pass reads; the next, with nothing moved, reads only `v`");
	assert.equal((await w.store.residentVersion(w.name)).ok, true);
	await w.answer("q-7", { text: "Ship it." });
	reads = 0;
	assert.deepEqual(await pass(), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual(await pass(), { delivered: 0, removed: 0, failed: 0 }, "its own delivery moved `v`: one more read");
	assert.deepEqual(await pass(), { delivered: 0, removed: 0, failed: 0 });
	assert.equal(reads, 2);
	assert.equal(w.files().length, 1);
	reads = 0;
	w.clock.set(AT + RESIDENT_ANSWERS_FULL_PASS_MS);
	await pass();
	assert.equal(reads, 1, "read again once the last full pass is that old, for an answer bound without moving `v`");
	await holder.deliver({ name: w.name, lease: w.lease, force: true });
	assert.equal(reads, 2, "whole before a start");
	// A page change moves `v` too: the block that left goes, and its file with it at the next pass.
	await holder.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(7)) });
	assert.deepEqual(await pass(), { delivered: 0, removed: 1, failed: 0 });
});

test("the residents' open questions have their own index, and the console's read takes them and the skills' each to its own bound (#1166)", { skip }, async () => {
	const w = await world();
	const keys = questionKeys(PREFIX);
	const residentOpen = () => redis.zrange(keys.residentOpen, 0, -1);
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(12)) });
	const ids = (n) => Array.from({ length: n }, (_, i) => residentQuestionId(w.name, `q-${i}`));
	assert.deepEqual((await residentOpen()).filter((id) => ids(12).includes(id)).sort(), ids(12).sort());
	await w.answer("q-0", { text: "Done." });
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(11)) });
	const after = new Set(await residentOpen());
	assert.ok(!after.has(ids(1)[0]), "answered: not open");
	assert.ok(!after.has(residentQuestionId(w.name, "q-11")), "withdrawn: not open");
	// A skill's question in the shared index beside them: each side read to its own bound, its total its own.
	const skill = "f".repeat(64);
	await redis.zadd(keys.open, AT + 1, skill);
	try {
		const split = await w.store.openIdsByKind({ skills: 5, residents: 3 });
		assert.ok(split.ok);
		assert.ok(split.skills.ids.includes(skill) && !split.skills.ids.some((id) => after.has(id)), "the skills' read holds no resident's question");
		assert.equal(split.residents.ids.length, 3);
		assert.ok(split.residents.ids.every((id) => after.has(id)));
		assert.ok(split.residents.total >= 10);
	} finally {
		await redis.zrem(keys.open, skill);
	}
});

test("past the hourly bound, a block it would open waits but the pass goes on: a later block that rewords an open question is asked again at once, never answered on its old words (#1166)", { skip }, async () => {
	const w = await world();
	const n = QUESTION_CAP_PER_RESIDENT;
	const sync = (...blocks) => w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...blocks) });
	assert.equal((await sync(...many(n))).opened, n);
	w.clock.set(AT + 60_000);
	assert.equal((await sync(...many(n, 1000))).opened, n, "the hour's opens spent");
	// A new block first, then the open ones (one of them left, for room on the page), one of them reworded.
	const kept = many(n - 1, 1001).map((b) => (b.key === "q-1007" ? { ...b, question: "Reworded: ship item 1007 today?" } : b));
	w.clock.set(AT + 120_000);
	assert.deepEqual(await sync({ type: "question", key: "brand-new", cue: "input", options: "free-text", question: "New?" }, ...kept), { opened: 0, asked: 1, withdrawn: 1, closed: 0, failed: 0, limited: 1 });
	const reworded = (await w.store.read(residentQuestionId(w.name, "q-1007"))).record;
	assert.deepEqual([reworded.state, reworded.generation, reworded.text], ["open", 2, "Reworded: ship item 1007 today?"], "asked again on its new words, whatever the bound");
	assert.equal((await w.store.read(residentQuestionId(w.name, "brand-new"))).record, null, "the new one waits");
	assert.deepEqual(w.logs.filter(([event]) => event === "resident_questions_limited").at(-1), ["resident_questions_limited", { name: w.name, waiting: 1 }]);
});

test("a resident's question an earlier release ended stays in the residents' index (its scripts keep `open` only): the console's read skips it, and the sweep's prune removes it (#1166)", { skip }, async () => {
	const w = await world();
	const keys = questionKeys(PREFIX);
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(...many(3)) });
	const dead = residentQuestionId(w.name, "q-0");
	// What an earlier release's expiry leaves: gone from `open`, still in the residents' index.
	await redis.zrem(keys.open, dead);
	assert.notEqual(await redis.zscore(keys.residentOpen, dead), null, "the premise");
	// The whole bound: the file's earlier tests leave newer open questions under the same prefix.
	const before = await w.store.openIdsByKind({ skills: 1, residents: 1000 });
	assert.ok(!before.residents.ids.includes(dead), "never read: it takes no resident's place");
	assert.ok(before.residents.ids.includes(residentQuestionId(w.name, "q-1")));
	const pruned = await w.store.pruneResidentOpen();
	assert.ok(pruned.ok && pruned.removed >= 1);
	assert.equal(await redis.zscore(keys.residentOpen, dead), null, "removed from the index");
	assert.notEqual(await redis.zscore(keys.residentOpen, residentQuestionId(w.name, "q-1")), null, "a live one stays");
});

test("issue #1495: a block's request reaches its record as a job's does, scrubbed, each block with its kind, read for this block's words alone; every reader learns its priority and counts, and a block without one clears it", { skip }, async () => {
	const w = await world();
	const request = {
		summary: "The labeler waits on this.\nIt has two reports.",
		priority: "high",
		blocks: [{ ref: "#141", why: "it waits for the same queue" }, { ref: "https://github.com/acme/api/pull/150", why: "its fix waits" }],
		effects: { fix: "A fix job starts tonight." },
		recommendation: { choice: "fix", sure: "likely", why: "A stack trace." },
		details: [{ title: "Reports", body: "#140: fails.\n#141: slow." }],
		links: [{ label: "Export", url: "https://example.org/export" }],
	};
	const asked = { ...QUEUE, request };
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(asked) }), { opened: 1, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	const { record } = await w.store.read(residentQuestionId(w.name, "queue"));
	assert.equal(record.request.askedRunId, record.askedRunId, "the block's digest wrote it");
	assert.deepEqual(record.request.blocks.map((b) => b.kind), ["item", "pull"], "each block with the kind its ref names on the item's forge");
	const fields = questionRequestOf(record);
	assert.deepEqual([fields.summary, fields.priority, fields.effects, fields.recommendation.choice, fields.details[0].body, fields.links[0].url], [request.summary, "high", request.effects, "fix", request.details[0].body, "https://example.org/export"]);
	// What every role reads of it: the priority and the counts, never a word, a ref or an address.
	const view = publicQuestion(record);
	assert.deepEqual(view.request, { priority: "high", blocks: 2, choices: 2, details: 1, links: 1 });
	for (const word of ["labeler", "#141", "example.org", "stack trace"]) assert.equal(JSON.stringify(view).includes(word), false, word);
	// The same block without its request asks again and clears it: nothing of the earlier ask is read for the new words.
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(QUEUE) }), { opened: 0, asked: 1, withdrawn: 0, closed: 0, failed: 0 });
	const { record: plain } = await w.store.read(residentQuestionId(w.name, "queue"));
	assert.equal(questionRequestOf(plain), null);
	assert.equal(publicQuestion(plain).request, undefined);
});

test("issue #1745: an always-on automation's To do about an item has the sites that were closed to that item's runs, looked up once a block, and no to it reaches its inbox", { skip }, async () => {
	const site = { host: "parcels.example", count: 4, runs: 2, at: AT - 60_000, reason: "unlisted", from: { kind: "issue", by: "sam", writes: true } };
	const looked = [];
	const w = await world({ closedSites: async (about) => (looked.push(about), [site]) });
	const TODO = { type: "question", key: "delivery-days", cue: "action", options: "todo", item: "github:Acme/web#556", question: "Can someone ask Parcels for the days?", request: { todo: { steps: ["Mail them"] } } };
	const v2 = (...blocks) => {
		const judged = judgeResidentPage(Buffer.from(JSON.stringify({ version: 2, updatedAt: "2026-12-01T09:00:00Z", tone: "attention", summary: "A To do waits.", blocks })), { questions: true });
		assert.ok(judged.page, JSON.stringify(judged));
		return residentPageQuestions(judged.page);
	};
	const bare = { ...TODO, key: "no-item" };
	delete bare.item;
	const sync = () => w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: v2(TODO, bare, ROUTE) });
	assert.equal((await sync()).opened, 3);
	await sync();
	assert.deepEqual(looked, [{ item: "github:acme/web#556", named: [] }], "once, and not for a block without an item or a question");
	const read = async (key) => (await w.store.read(residentQuestionId(w.name, key))).record;
	assert.deepEqual([(await read("delivery-days")).closedSites, (await read("delivery-days")).version, (await read("no-item")).closedSites], [[site], 7, undefined]);
	assert.equal((await w.answer("delivery-days", { report: { outcome: "lookup", hosts: ["parcels.example"], note: "Page 2" } })).ok, true);
	w.clock.set(AT + 1000);
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease })).delivered, 1);
	assert.deepEqual(w.read(w.files().at(-1)).content.answer.report, { outcome: "lookup", hosts: ["parcels.example"], note: "Page 2" });
});

test("issue #1462: a To do on a version 2 page opens its record, a person's tick and report reach the /inbox as one file once, and its entry stopping leaves a held one", { skip }, async () => {
	const w = await world();
	const TODO = { type: "question", key: "web-access", cue: "action", options: "todo", question: "Add acme/web to labeler's App?", request: { todo: { steps: ["Open acme's installed Apps", "Add acme/web"], report: { reference: "the App's name" } } } };
	const v2 = (...blocks) => {
		const judged = judgeResidentPage(Buffer.from(JSON.stringify({ version: 2, updatedAt: "2026-12-01T09:00:00Z", tone: "attention", summary: "A To do waits.", blocks })), { questions: true });
		assert.ok(judged.page, JSON.stringify(judged));
		return residentPageQuestions(judged.page);
	};
	assert.deepEqual(await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: v2(TODO, ROUTE) }), { opened: 2, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	const id = residentQuestionId(w.name, "web-access");
	const { record } = await w.store.read(id);
	assert.deepEqual([record.version, record.options, record.todo.steps.length], [4, "todo", 2]);
	assert.equal((await w.store.tick({ id, generation: 1, steps: [2], by: "rob" })).ok, true);
	assert.equal((await w.answer("web-access", { report: { outcome: "done", reference: "acme-labeler" } })).ok, true);
	w.clock.set(AT + 1000);
	assert.deepEqual(await w.questions.deliver({ name: w.name, lease: w.lease }), { delivered: 1, removed: 0, failed: 0 });
	const [file] = w.files();
	assert.deepEqual(w.read(file).content, { key: "web-access", generation: 1, answer: { report: { outcome: "done", reference: "acme-labeler" }, ticked: [2] } });
	assert.equal((await w.store.read(id)).record.state, "claimed");
	// A held one stays when its entry stops asking, until its day; the other goes.
	const hold = { kind: "remind", until: AT + 3 * 86_400_000 };
	const other = { ...TODO, key: "other-access" };
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: v2(TODO, other, ROUTE) });
	assert.equal((await w.store.hold({ id: residentQuestionId(w.name, "other-access"), generation: 1, ...hold, by: "rob" })).ok, true);
	assert.deepEqual(await w.questions.withdrawAll({ name: w.name, lease: w.lease }), { withdrawn: 1, failed: 0, held: 1 });
});

test("issue #1761: a residents' folder that was emptied, or is another worker's, does not start the numbers again, and a deployment from before the key goes on from its file", { skip }, async () => {
	const w = await world();
	const dir = join(w.residentsDir, w.name);
	const give = async (key) => {
		await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE, WHY, QUEUE) });
		await w.answer(key, { route: { decision: "approved" }, why: { text: "Because." }, queue: { choice: "fix" } }[key]);
		assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease, force: true })).delivered, 1);
		return w.files().map((f) => Number(f.slice(0, 6))).at(-1);
	};
	// The counter of a release from before the key: 41 taken, nothing in Valkey.
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(join(dir, "inbox.seq"), "41\n");
	assert.equal(await give("route"), 42);
	assert.equal(await redis.hget(residentInboxSeqKey(w.name), "answers"), "42");
	assert.equal(await redis.ttl(residentInboxSeqKey(w.name)), -1, "it outlives any time a resident stands still");
	fs.rmSync(dir, { recursive: true });
	assert.equal(await give("why"), 43, "the resident acted on 42, so 1 would be an answer it never reads");
	// Valkey back from an older backup: the file is ahead, then the record of the last one delivered is.
	await redis.del(residentInboxSeqKey(w.name));
	fs.rmSync(dir, { recursive: true });
	assert.equal(await give("queue"), 44);
});

test("issue #1761: without Valkey's number, or with one that is none, no answer is written, and the next pass does", { skip }, async () => {
	const w = await world();
	await w.questions.sync({ name: w.name, lease: w.lease, worker: "mini2", questions: page(ROUTE) });
	await w.answer("route", { decision: "approved" });
	const logs = [];
	const down = makeResidentQuestions({ store: w.store, seqs: { take: async () => { throw Object.assign(new Error("down"), { code: "ECONNRESET" }); } }, residentsDir: w.residentsDir, now: w.clock.now, log: (event, f) => logs.push([event, f.code]) });
	assert.deepEqual(await down.deliver({ name: w.name, lease: w.lease }), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual([w.files(), fs.existsSync(join(w.residentsDir, w.name, "inbox.seq")), logs], [[], false, [["resident_answer_unwritable", "ECONNRESET"]]]);
	await redis.hset(residentInboxSeqKey(w.name), "answers", "x1");
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease, force: true })).failed, 1);
	assert.deepEqual([w.files(), w.logs.at(-1)[1].code], [[], "counter-invalid"]);
	await redis.del(residentInboxSeqKey(w.name));
	// The lease lapses while Valkey is asked: a number is lost, and no file of a worker that is no longer the holder is written.
	let held = true;
	const lapsing = makeResidentQuestions({ store: w.store, seqs: { take: async (a) => { held = false; return makeResidentInboxSeq({ redis }).take(a); } }, residentsDir: w.residentsDir, now: w.clock.now });
	assert.equal((await lapsing.deliver({ name: w.name, lease: w.lease, held: () => held })).fenced, true);
	assert.deepEqual(w.files(), []);
	assert.equal((await w.questions.deliver({ name: w.name, lease: w.lease, force: true })).delivered, 1);
});

test("issue #1761: numbers are taken once each, two workers at a time too, answers and messages apart", { skip }, async () => {
	const name = `q${randomBytes(5).toString("hex")}`;
	names.push(name);
	const seqs = [makeResidentInboxSeq({ redis }), makeResidentInboxSeq({ redis })];
	const got = await Promise.all(Array.from({ length: 40 }, (_, i) => seqs[i % 2].take({ name, kind: "answers", floor: 0, max: 999_999 })));
	assert.deepEqual(got.sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i + 1));
	assert.equal(await seqs[0].take({ name, kind: "messages", floor: 0, max: 999_999 }), 1);
	await assert.rejects(seqs[0].take({ name, kind: "messages", floor: 999_999, max: 999_999 }), { code: "counter-full" });
	assert.equal(await seqs[0].take({ name, kind: "messages", floor: 0, max: 999_999 }), 2, "a full one takes nothing");
	await assert.rejects(seqs[0].take({ name, kind: "pages", floor: 0, max: 9 }), TypeError);
});
