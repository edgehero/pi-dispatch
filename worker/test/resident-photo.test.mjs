// A photo in the report of an always-on automation's To do (issue #1653): asked for on a page of version 5, added by a person as for a task,
// and handed over as a file beside the answer, which names its path. The store and the lease need real Valkey.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { exposedQuestion, makeQuestionStore, publicQuestion, questionRecordVersionFor, residentQuestionId } from "../src/question-record.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { judgeResidentPage, residentPageQuestions } from "../src/resident-page.mjs";
import { makeResidentQuestions, residentAnswerFile, residentAnswerPhotoName } from "../src/resident-questions.mjs";
import { makeResidentInboxSeq, residentInboxSeqKey } from "../src/resident-seq.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, 7)]);
const photoOf = (bytes = JPG, type = "image/jpeg") => ({ digest: createHash("sha256").update(bytes).digest("hex"), type, width: 40, height: 30, bytes });
const block = (over = {}, request = {}) => ({ type: "question", key: "meter", cue: "action", options: "todo", question: "Read the meter in the hall", request: { todo: { steps: ["Take a photo of the meter"], report: { photo: "The meter, with its number", note: true }, ...over }, ...request } });
const pageOf = (version, ...blocks) => Buffer.from(JSON.stringify({ version, updatedAt: `${new Date().toISOString().slice(0, 19)}Z`, tone: "attention", summary: "It asks.", blocks }));

test("a To do on a page of version 5 may ask for a photo, and on an earlier one it is refused as before (issue #1653)", () => {
	const got = judgeResidentPage(pageOf(5, block()), { questions: true });
	assert.equal(residentPageQuestions(got.page)[0].request.todo.report.photo, "The meter, with its number");
	for (const version of [2, 3, 4]) assert.deepEqual(judgeResidentPage(pageOf(version, block()), { questions: true }), { refused: "page-invalid" }, `version ${version}`);
	assert.ok(judgeResidentPage(pageOf(4, block({ report: { note: true } })), { questions: true }).page, "and version 4 takes what it took");
	assert.deepEqual(judgeResidentPage(pageOf(5, block()), { questions: true, reads: 4 }), { refused: "page-invalid" }, "a worker of before refuses the page whole");
});

test("a record of such a To do is one that an earlier release leaves alone, so none hands over a report without its photo (issue #1653)", () => {
	const todo = { report: { photo: true } };
	assert.equal(questionRecordVersionFor({ options: "todo", resident: "desk", todo }), 9);
	assert.equal(questionRecordVersionFor({ options: "todo", resident: "desk", todo: { report: { note: true } } }), 4, "one that asks for none is as it was");
	assert.equal(questionRecordVersionFor({ options: "todo", kind: "github", todo }), 5, "and a task's is as it was");
});

test("the answer names the file of its photo, or that it is gone, and never its digest (issue #1653)", () => {
	const record = { id: "a".repeat(64), key: "meter", options: "todo", firstAskedAt: 1, generation: 1, answer: { report: { outcome: "done", photo: "b".repeat(64) }, text: "" } };
	const report = (over) => JSON.parse(residentAnswerFile(record, over).text).content.answer.report;
	assert.deepEqual(report({ photo: "/inbox/000001-c.jpg" }), { outcome: "done", photo: "/inbox/000001-c.jpg" });
	assert.deepEqual(report(), { outcome: "done", photo: null });
	assert.deepEqual(JSON.parse(residentAnswerFile({ ...record, answer: { report: { outcome: "done" }, text: "" } }).text).content.answer.report, { outcome: "done" }, "one without a photo says nothing of it");
	assert.equal(residentAnswerPhotoName(7, "c".repeat(32), "image/webp"), `000007-${"c".repeat(32)}.webp`);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-photo tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the question store and the lease need real Valkey";
const PREFIX = `run:question-photo-test-${randomBytes(6).toString("hex")}:`;
let redis;
const residents = [];
test.after(async () => {
	if (!redis) return;
	const found = await redis.keys(`${PREFIX}*`);
	if (found.length) await redis.del(...found);
	for (const name of residents) await redis.del(residentLeaseKey(name), residentGenKey(name), residentInboxSeqKey(name));
	await redis.quit();
});

/** A resident whose page asked for a photo: its store, its questions and its `/inbox`. `store` over the real one breaks a step of it. */
async function world({ over = () => ({}), blocks = [block()] } = {}) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	if (!redis) {
		redis = makeRedisClient(live.toString());
		redis.on("error", () => {});
	}
	const name = `f${randomBytes(5).toString("hex")}`;
	residents.push(name);
	const real = makeQuestionStore({ redis, prefix: PREFIX });
	const store = { ...real, ...over(real) };
	const lease = makeResidentLease({ redis, name, host: "mini2" });
	assert.equal((await lease.acquire()).held, true);
	const residentsDir = tempDir("resident-photo-");
	const logs = [];
	const again = (more = {}) => ({ questions: makeResidentQuestions({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir, log: (event, said) => logs.push([event, said.code]), ...more }) });
	const { questions } = again();
	const sync = (...asked) => questions.sync({ name, lease, worker: "mini2", questions: residentPageQuestions(judgeResidentPage(pageOf(5, ...asked), { questions: true }).page) });
	assert.equal((await sync(...blocks)).opened, blocks.length);
	const inbox = join(residentsDir, name, "inbox");
	const id = residentQuestionId(name, "meter");
	const report = async (photo, { note = "It reads 4711." } = {}) => {
		if (photo) assert.equal((await real.addPhoto({ id, generation: 1, photo, by: "ops" })).ok, true);
		const out = await real.answer({ id, generation: 1, decisionId: `console-${randomBytes(4).toString("hex")}`, actor: { kind: "operator", id: "h-op" }, by: "ops", report: { outcome: "done", note, ...(photo ? { photo: photo.digest } : {}) } });
		assert.equal(out.ok, true, JSON.stringify(out));
	};
	const files = () => { try { return fs.readdirSync(inbox).sort(); } catch { return []; } };
	return { name, id, lease, again, store: real, questions, sync, report, inbox, files, logs, deliver: (more = {}) => questions.deliver({ name, lease, force: true, ...more }), read: (file) => JSON.parse(fs.readFileSync(join(inbox, file), "utf8")), record: async () => (await real.read(id)).record };
}

test("a person's photo reaches the automation as a file it can only read, beside the answer that names it, and both go together (issue #1653)", { skip }, async () => {
	const w = await world();
	assert.equal((await w.record()).version, 9);
	const photo = photoOf();
	await w.report(photo);
	assert.deepEqual(await w.deliver(), { delivered: 1, removed: 0, failed: 0 });
	const [first, second] = w.files();
	assert.match(first, /^000001-[0-9a-f]{32}\.jpg$/);
	assert.equal(second, first.replace(".jpg", ".json"));
	assert.deepEqual(fs.readFileSync(join(w.inbox, first)), photo.bytes);
	for (const file of w.files()) assert.equal(fs.statSync(join(w.inbox, file)).mode & 0o777, 0o444);
	const { answer } = w.read(second).content;
	assert.deepEqual(answer.report, { outcome: "done", photo: `/inbox/${first}`, note: "It reads 4711." });
	assert.equal(JSON.stringify(w.read(second)).includes(photo.digest), false);
	// Who looks along reads that there was one, and nothing of it.
	const seen = JSON.stringify(publicQuestion(await w.record()));
	assert.equal(seen.includes(photo.digest) || seen.includes("The meter"), false);
	// It is handed over once, and stays while the question stands on the page.
	assert.deepEqual(await w.deliver(), { delivered: 0, removed: 0, failed: 0 });
	assert.equal(w.files().length, 2);
	assert.equal((await w.store.photo(w.id)).photo.digest, photo.digest, "an operator still opens it");
	// The question leaves the page: the answer goes, and its photo with it.
	await w.sync();
	assert.deepEqual(await w.deliver(), { delivered: 0, removed: 1, failed: 0 });
	assert.deepEqual(w.files(), []);
});

test("a photo that is gone is said as gone, and one that cannot be read makes the report wait and lose nothing (issue #1653)", { skip }, async () => {
	let away = true;
	const w = await world({ over: (real) => ({ photo: (id) => (away ? Promise.resolve({ error: "ECONNRESET" }) : real.photo(id)) }) });
	await w.report(photoOf());
	assert.deepEqual(await w.deliver(), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual(w.files(), [], "no answer that names a file that is not there");
	assert.deepEqual(w.logs.at(-1), ["resident_answer_unwritable", "photo-unread"]);
	assert.equal((await w.record()).state, "answered");
	away = false;
	await redis.del(`${PREFIX}photo:${w.id}`);
	assert.deepEqual(await w.deliver(), { delivered: 1, removed: 0, failed: 0 });
	assert.equal(w.files().length, 1);
	assert.deepEqual(w.read(w.files()[0]).content.answer.report, { outcome: "done", photo: null, note: "It reads 4711." });
});

test("a photo that is not the one the report was sent with is never handed over (issue #1653)", { skip }, async () => {
	const w = await world({ over: (real) => ({ photo: async (id) => { const got = await real.photo(id); return { ...got, photo: { ...got.photo, digest: "0".repeat(64) } }; } }) });
	await w.report(photoOf());
	assert.deepEqual(await w.deliver(), { delivered: 1, removed: 0, failed: 0 });
	assert.deepEqual([w.files().length, w.read(w.files()[0]).content.answer.report.photo], [1, null]);
});

test("a stop between the photo and its answer leaves one photo at most, under the number of its answer (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(photoOf());
	// As a stop leaves it: the photo is there under the number that was taken for it, and no answer.
	const { residentAnswerId } = await import("../src/resident-questions.mjs");
	const record = await w.record();
	const id = residentAnswerId(record.id, record.firstAskedAt, record.generation);
	fs.mkdirSync(w.inbox, { recursive: true });
	fs.writeFileSync(join(w.inbox, `000001-${id}.jpg`), "half");
	fs.writeFileSync(join(w.inbox, "..", "inbox.seq"), "1\n");
	fs.writeFileSync(join(w.inbox, "own-notes.jpg"), "not of an answer");
	assert.equal((await w.deliver()).delivered, 1);
	assert.deepEqual(w.files(), [`000002-${id}.jpg`, `000002-${id}.json`, "own-notes.jpg"]);
	assert.equal(w.read(`000002-${id}.json`).content.answer.report.photo, `/inbox/000002-${id}.jpg`);
	// A holder that lost its lease writes neither.
	const late = await world();
	await late.report(photoOf());
	let asked = 0;
	assert.equal((await late.deliver({ held: () => asked++ < 1 })).fenced, true);
	assert.deepEqual(late.files(), []);
});

test("a report without the photo it was asked for goes as it is, and an earlier release leaves the question alone (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(null);
	assert.equal((await w.deliver()).delivered, 1);
	assert.equal(w.files().length, 1);
	assert.deepEqual(w.read(w.files()[0]).content.answer.report, { outcome: "done", note: "It reads 4711." });
	const raw = await redis.get(`${PREFIX}q:${w.id}`);
	assert.equal(exposedQuestion(raw, 8).newer ?? exposedQuestion(raw, 8).record?.newer, true, JSON.stringify(exposedQuestion(raw, 8)).slice(0, 200));
});

test("the photo is written before the answer that names it, so a stop between the two never leaves an answer without its file (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(photoOf());
	const failing = (end) => w.again({ fs: { ...fs, renameSync: (from, to) => { if (to.endsWith(end)) throw Object.assign(new Error("full"), { code: "ENOSPC" }); return fs.renameSync(from, to); } } }).questions.deliver({ name: w.name, lease: w.lease, force: true });
	// The disk is full at the photo: no answer that names it either. At the answer: the photo alone is there.
	assert.deepEqual(await failing(".jpg"), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual(w.files(), []);
	assert.deepEqual(await failing(".json"), { delivered: 0, removed: 0, failed: 1 });
	assert.deepEqual(w.files().filter((file) => file.endsWith(".json")), []);
	assert.equal((await w.record()).state, "answered", "it is not handed over yet");
	assert.equal((await w.deliver()).delivered, 1, "and the next look hands over both");
	const [photo, answer] = w.files();
	assert.deepEqual([w.files().length, w.read(answer).content.answer.report.photo], [2, `/inbox/${photo}`]);
});

test("the photo goes with an automation that is removed, and with its question where it stops asking (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(photoOf());
	assert.equal((await w.deliver()).delivered, 1);
	fs.mkdirSync(join(w.inbox, "messages"));
	fs.writeFileSync(join(w.inbox, "messages", "1.json"), "{}");
	fs.writeFileSync(join(w.inbox, "pins.json"), "{}");
	fs.writeFileSync(join(w.inbox, ".half.tmp"), "half a photo");
	// It stops asking: one it was given stays as long as its question, since it may ask again.
	assert.equal((await w.questions.withdrawAll({ name: w.name, lease: w.lease })).failed, 0);
	assert.equal(w.files().filter((file) => /^\d{6}-/.test(file)).length, 2);
	assert.equal(w.files().includes(".half.tmp"), false);
	assert.equal((await w.store.close({ id: w.id, cause: "page", fence: { key: w.lease.key, value: w.lease.value() } })).ok, true);
	assert.equal((await w.questions.withdrawAll({ name: w.name, lease: w.lease })).failed, 0);
	assert.deepEqual(w.files(), ["messages", "pins.json"], "its question is over");
	// Removed: all at once, and nothing that is not an answer's.
	const gone = await world();
	await gone.report(photoOf());
	assert.equal((await gone.deliver()).delivered, 1);
	fs.writeFileSync(join(gone.inbox, "own-notes.jpg"), "not of an answer");
	const held = gone.files();
	assert.deepEqual(await gone.questions.withdrawAll({ name: gone.name, lease: null, gone: true }), { fenced: true });
	assert.deepEqual(gone.files(), held, "nothing goes without the lease");
	assert.deepEqual(await gone.questions.withdrawAll({ name: gone.name, lease: gone.lease, gone: true }), { withdrawn: 0, failed: 0, closed: 1 });
	assert.deepEqual(gone.files(), ["own-notes.jpg"]);
	// Put back with the block it had: it may never have read that report, so the person is asked again and it is not lost without a word.
	assert.equal((await gone.sync(block())).opened, 1);
	assert.deepEqual([(await gone.record()).state, (await gone.store.photo(gone.id)).photo], ["open", null]);
	const never = await world({ blocks: [] });
	await never.questions.withdrawAll({ name: never.name, lease: never.lease, gone: true });
	assert.deepEqual(never.logs, [], "an automation that never had an inbox is no fault");
});

test("a file stays where its question could not be read or ended, so nothing given is removed on a guess (issue #1653)", { skip }, async () => {
	const broken = { onResident: null, close: null };
	const w = await world({ over: (real) => ({
		onResident: async (name) => ({ ...(await real.onResident(name)), ...broken.onResident }),
		close: async (arg) => broken.close ?? real.close(arg),
	}) });
	await w.report(photoOf());
	assert.equal((await w.deliver()).delivered, 1);
	const held = w.files();
	const end = () => w.questions.withdrawAll({ name: w.name, lease: w.lease, gone: true });
	// A later release wrote its record, or there are more than one read takes: which files are whose is not known.
	for (const said of [{ records: [], unreadable: 1 }, { records: [], complete: false }]) {
		broken.onResident = said;
		await end();
		assert.deepEqual(w.files(), held, JSON.stringify(said));
	}
	broken.onResident = null;
	broken.close = { error: "ECONNRESET" };
	assert.equal((await end()).failed, 1);
	assert.deepEqual(w.files(), held, "Valkey went away in between");
	broken.close = null;
	await end();
	assert.deepEqual(w.files(), []);
});

test("a report nobody handed over yet goes with an automation that stops asking, and its half written photo too (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(photoOf());
	const { residentAnswerId } = await import("../src/resident-questions.mjs");
	const record = await w.record();
	const id = residentAnswerId(record.id, record.firstAskedAt, record.generation);
	fs.mkdirSync(w.inbox, { recursive: true });
	fs.writeFileSync(join(w.inbox, `000001-${id}.jpg`), "half");
	assert.equal((await w.questions.withdrawAll({ name: w.name, lease: w.lease })).withdrawn, 1);
	assert.deepEqual(w.files(), []);
});

test("what all photos take together stays known for as long as the last of them is kept (issue #1653)", { skip }, async () => {
	const w = await world();
	await w.report(photoOf());
	const left = async (key) => redis.pttl(`${PREFIX}${key}`);
	// As two quiet months leave it: nobody added a photo since, and this one is handed over only now.
	await redis.pexpire(`${PREFIX}photos`, 60_000);
	assert.equal((await w.deliver()).delivered, 1);
	assert.ok((await left("photos")) >= (await left(`photo:${w.id}`)) - 1000 && (await left("photos")) > 60_000, "handed over");
	await redis.pexpire(`${PREFIX}photos`, 60_000);
	await w.sync();
	assert.ok((await left("photos")) >= (await left(`photo:${w.id}`)) - 1000 && (await left("photos")) > 60_000, "and over");
	assert.ok((await left(`photo:${w.id}`)) > 0);
});
