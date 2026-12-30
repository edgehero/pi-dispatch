import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { exposedQuestion, makeQuestionStore, QUESTION_EXPIRY_MS, QUESTION_FINISHED_TTL_MS, questionKeys, questionTodoOf } from "../src/question-record.mjs";
import { normalizeTodoReport, todoReportText } from "../src/question-todo.mjs";
import { readTodoPhoto, TODO_PHOTO_MAX_BYTES, TODO_PHOTO_REFUSALS, TODO_PHOTO_UNREPORTED_MS, TODO_PHOTOS_TOTAL_MAX } from "../src/todo-photo.mjs";

/**
 * Issue #1475: the photo in a To do's report. The files below are 8 by 6 pixels and each holds a place, a device and a comment
 * ("SECRET...") where its kind allows one, and says it lies on its side. The record's half drives the real script.
 */
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/4QA6RXhpZgAATU0AKgAAAAgAAgEQAAIAAAAMAAAAJgESAAMAAAABAAYAAAAAAABTRUNSRVRNT0RFTAD//gAPU0VDUkVUQ09NTUVOVP/bAEMADQkKCwoIDQsKCw4ODQ8TIBUTEhITJxweFyAuKTEwLiktLDM6Sj4zNkY3LC1AV0FGTE5SU1IyPlphWlBgSlFST//bAEMBDg4OExETJhUVJk81LTVPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT//AABEIAAYACAMBIgACEQEDEQH/xAAVAAEBAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAFBv/EABcRAQADAAAAAAAAAAAAAAAAAAEAAhH/2gAMAwEAAhEDEQA/AIQA9VdZXlSpgT//2Q==", "base64");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEXRFWHRBdXRob3IAU0VDUkVUVEVYVDbCnVUAAAAyZVhJZk1NACoAAAAIAAIBEAACAAAADAAAACYBEgADAAAAAQAGAAAAAAAAU0VDUkVUTU9ERUwAiNkGBQAAACFJREFUeJxjPCEnx4ANMIpEnYBzthwJQ0jg0sGEVZQsCQBbcQUWEbi2JAAAAABJRU5ErkJggg==", "base64");
const WEBP = Buffer.from("UklGRqAAAABXRUJQVlA4WAoAAAAMAAAABwAABQAAVlA4IDYAAACQAQCdASoIAAYAAoBCJbACdLoAA5gA/u7/n7d3IXI4Bljt/+hx679adOKuf9Wh/6gz9PAAAABFWElGMgAAAE1NACoAAAAIAAIBEAACAAAADAAAACYBEgADAAAAAQAGAAAAAAAAU0VDUkVUTU9ERUwAWE1QIAkAAABTRUNSRVRYTVAA", "base64");
const ALL = { "image/jpeg": JPEG, "image/png": PNG, "image/webp": WEBP };
const chunk = (type, body) => { const out = Buffer.alloc(body.length + 12); out.writeUInt32BE(body.length, 0); out.write(type, 4, "latin1"); body.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8); return out; };
const png = ({ width = 8, height = 6, data, more = [] }) => { const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2; return Buffer.concat([PNG.subarray(0, 8), chunk("IHDR", head), ...more, chunk("IDAT", data ?? deflateSync(Buffer.alloc(height * (1 + width * 3)))), chunk("IEND", Buffer.alloc(0))]); };

test("a photo is built again from what draws it: no place, device, comment or trailing data stays, and which way up it goes does", () => {
	for (const [type, bytes] of Object.entries(ALL)) {
		assert.ok(bytes.includes("SECRET"), `${type}: the fixture hides something`);
		for (const given of [bytes, Buffer.concat([bytes, Buffer.from("SECRETTRAIL")])]) {
			const { ok, photo } = readTodoPhoto(given);
			assert.equal(ok, true, type);
			assert.deepEqual([photo.type, photo.width, photo.height], [type, 8, 6]);
			assert.equal(photo.bytes.includes("SECRET"), false, `${type}: nothing hidden stays`);
			assert.ok(photo.bytes.includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])), `${type}: it still lies on its side`);
			assert.match(photo.digest, /^[a-f0-9]{64}$/);
			assert.equal(readTodoPhoto(photo.bytes).photo.digest, photo.digest, `${type}: built again it is the same`);
		}
	}
	const inside = readTodoPhoto(png({ data: Buffer.concat([deflateSync(Buffer.alloc(150)), Buffer.from("SECRETINSIDE")]) }));
	assert.equal(inside.ok, true);
	assert.equal(inside.photo.bytes.includes("SECRET"), false, "nor what stands behind the packed picture");
});

test("what is no photo is refused by its bytes, with a sentence, whatever it is called", () => {
	const refused = (bytes) => readTodoPhoto(bytes).refused;
	assert.equal(refused(Buffer.alloc(0)), "photo-empty");
	assert.equal(refused(Buffer.concat([JPEG, Buffer.alloc(TODO_PHOTO_MAX_BYTES)])), "photo-too-large");
	assert.equal(refused(Buffer.from("just words, named photo.jpg")), "photo-type");
	assert.equal(refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), "photo-type");
	assert.equal(refused(Buffer.from("GIF89a, a picture of another kind")), "photo-type");
	assert.equal(refused(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic, from a phone")])), "photo-heic");
	assert.equal(refused(png({ width: 60000, height: 60000, data: deflateSync(Buffer.alloc(50)) })), "photo-too-wide", "read in the header, before anything is unpacked");
	assert.equal(refused(png({ data: deflateSync(Buffer.alloc(5_000_000)) })), "photo-damaged", "it unpacks to its own size and no further");
	assert.equal(refused(png({ more: [chunk("acTL", Buffer.alloc(8))] })), "photo-moving");
	for (const [type, bytes] of Object.entries(ALL)) for (let cut = 3; cut < readTodoPhoto(bytes).photo.bytes.length - 1; cut += 5) assert.ok(refused(readTodoPhoto(bytes).photo.bytes.subarray(0, cut)), `${type} cut off at ${cut}`);
	for (const sentence of Object.values(TODO_PHOTO_REFUSALS)) assert.match(sentence, /^[A-Z].*\.$/);
});

test("a broken file is refused or read, and never throws or leaks", () => {
	for (const bytes of Object.values(ALL)) {
		for (let i = 0; i < bytes.length; i++) {
			const broken = Buffer.from(bytes);
			broken[i] ^= 0xff;
			const read = readTodoPhoto(broken);
			assert.ok(read.ok ? !read.photo.bytes.includes("SECRETGPS") && !read.photo.bytes.includes("SECRETMODEL") : Object.hasOwn(TODO_PHOTO_REFUSALS, read.refused), `byte ${i}`);
		}
	}
});

test("a table with something of its own in it is no photo's: a JPEG's three, and a PNG's transparency beside its colour type", () => {
	const more = Buffer.from("SECRETBYTES");
	// Each table segment before the picture data, made longer by what no reader looks at.
	let tried = 0;
	for (let at = 2; JPEG[at + 1] !== 0xda; at += 2 + JPEG.readUInt16BE(at + 2)) {
		if (![0xdb, 0xc4].includes(JPEG[at + 1])) continue;
		const [length, head] = [JPEG.readUInt16BE(at + 2), Buffer.from(JPEG.subarray(at, at + 4))];
		head.writeUInt16BE(length + more.length, 2);
		assert.equal(readTodoPhoto(Buffer.concat([JPEG.subarray(0, at), head, JPEG.subarray(at + 4, at + 2 + length), more, JPEG.subarray(at + 2 + length)])).ok, undefined);
		tried += 1;
	}
	assert.ok(tried >= 2);
	const restart = (body) => { const head = Buffer.from([0xff, 0xdd, 0, 2 + body.length]); return readTodoPhoto(Buffer.concat([JPEG.subarray(0, 2), head, body, JPEG.subarray(2)])); };
	assert.deepEqual([restart(Buffer.from([0, 0])).ok, restart(more).ok], [true, undefined]);
	const data = deflateSync(Buffer.alloc(6 * 25));
	assert.deepEqual([[0, 0, 0, 1, 0, 2], [...more]].map((body) => readTodoPhoto(png({ data, more: [chunk("tRNS", Buffer.from(body))] })).ok), [true, undefined]);
});

test("only the tables and colours a picture is drawn with are kept, each once, where the scan that needs it finds it", () => {
	const segment = (marker, ...parts) => { const body = Buffer.concat(parts.map((p) => Buffer.from(p))); const head = Buffer.from([0xff, marker, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
	const secret = (length) => Buffer.concat([Buffer.from("SECRETBYTES"), Buffer.alloc(length - 11, 1)]);
	const start = (more) => readTodoPhoto(Buffer.concat([JPEG.subarray(0, 2), more, JPEG.subarray(2)]));
	const plain = readTodoPhoto(JPEG).photo;
	const values = Buffer.alloc(16);
	values[15] = 11;
	for (const [name, more] of Object.entries({
		"a table no part has": segment(0xdb, [3], secret(64)), "one the next takes the place of": segment(0xdb, [0], secret(64)),
		"thousands of them": Buffer.concat(Array.from({ length: 9000 }, () => segment(0xdb, [3], secret(64)))), "a Huffman table no scan names": segment(0xc4, [0x13], values, "SECRETBYTES"),
	})) assert.equal(start(more).photo?.digest, plain.digest, name);
	// The same picture in two scans, each with the table that stood before it: the second one's stays, in its own place.
	const scan = JPEG.indexOf(Buffer.from([0xff, 0xda]));
	const twice = readTodoPhoto(Buffer.concat([JPEG.subarray(0, JPEG.length - 2), segment(0xdb, [0], Buffer.alloc(64, 7)), JPEG.subarray(scan)])).photo.bytes;
	assert.equal(twice.indexOf(segment(0xdb, [0], Buffer.alloc(64, 7))) > twice.indexOf(Buffer.from([0xff, 0xda])), true);
	// A scan of a picture that is not progressive holds all of it, whatever it says; a reader looks for both of its tables all the same.
	const says = Buffer.from(JPEG);
	says[scan + 2 + says.readUInt16BE(scan + 2) - 2] = 0;
	const tables = (bytes) => bytes.length - bytes.subarray(bytes.indexOf(Buffer.from([0xff, 0xda]))).length;
	assert.equal(tables(readTodoPhoto(says).photo.bytes), tables(plain.bytes));
	const data = deflateSync(Buffer.alloc(6 * 25));
	assert.equal(readTodoPhoto(png({ data, more: [chunk("PLTE", secret(12))] })).photo.digest, readTodoPhoto(png({ data })).photo.digest, "a true colour PNG has no use for one");
});

test("a photo that is too large once it is written anew is refused as that, and one with more scans than any camera makes as damaged", () => {
	let at = 2;
	while (JPEG[at + 1] !== 0xda) at += 2 + JPEG.readUInt16BE(at + 2);
	const scan = JPEG.subarray(at, JPEG.length - 2);
	const scans = (n) => readTodoPhoto(Buffer.concat([JPEG.subarray(0, at), ...Array.from({ length: n }, () => scan), JPEG.subarray(-2)]));
	assert.equal(scans(100).ok, true);
	assert.equal(scans(101).refused, "photo-damaged");
	// All its Huffman tables in one segment: written anew each has a segment of its own, four bytes more.
	const plain = readTodoPhoto(JPEG).photo.bytes;
	const parts = [];
	for (at = 2; plain[at + 1] !== 0xda; at += 2 + plain.readUInt16BE(at + 2)) parts.push([plain[at + 1], plain.subarray(at, at + 2 + plain.readUInt16BE(at + 2))]);
	const bodies = parts.filter(([marker]) => marker === 0xc4).map(([, part]) => part.subarray(4));
	assert.ok(bodies.length > 1);
	const one = Buffer.concat([Buffer.from([0xff, 0xc4, 0, 0]), ...bodies]);
	one.writeUInt16BE(one.length - 2, 2);
	const head = Buffer.concat([JPEG.subarray(0, 2), ...parts.filter(([marker]) => marker !== 0xc4).map(([, part]) => part), one, plain.subarray(at, plain.length - 2)]);
	const grown = readTodoPhoto(Buffer.concat([head, Buffer.alloc(TODO_PHOTO_MAX_BYTES - head.length - 2, 1), JPEG.subarray(-2)]));
	assert.equal(grown.refused, "photo-too-large");
	assert.equal(readTodoPhoto(Buffer.concat([head, Buffer.alloc(TODO_PHOTO_MAX_BYTES - head.length - 200, 1), JPEG.subarray(-2)])).ok, true);
});

test("a report names a photo by its digest, only when done, and its text tells the run where it is", () => {
	const photo = "a".repeat(64);
	assert.deepEqual(normalizeTodoReport({ outcome: "done", photo }), { outcome: "done", photo });
	assert.equal(normalizeTodoReport({ outcome: "cannot", note: "Closed.", photo }), null);
	assert.equal(normalizeTodoReport({ outcome: "done", photo: "/etc/passwd" }), null);
	assert.match(todoReportText({ outcome: "done", photo }, { photo: "/job/photo.jpg" }), /^Done\.\nPhoto: \/job\/photo\.jpg\. Open it with the read tool\. If you cannot see images, say so/);
	assert.match(todoReportText({ outcome: "done", photo }), /^Done\.\nPhoto: a person added one, and it is no longer kept\./);
});

const PREFIX = `run:todo-photo-${randomBytes(6).toString("hex")}:`;
const AT = Date.parse("2026-12-26T10:00:00Z");
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("todo-photo tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; atomic transitions need real Valkey";
let redis;
async function setup() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	let at = AT;
	const prefix = `${PREFIX}${randomBytes(4).toString("hex")}:`;
	return { store: makeQuestionStore({ redis, now: () => at, prefix }), keys: questionKeys(prefix), prefix, repo: `org/photo-${randomBytes(6).toString("hex")}`, set: (value) => { at = value; } };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});
const ask = (repo, over = {}) => ({ kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", key: "ups-battery", cue: "action", options: "todo", mode: "fresh", runId: "run-1", at: AT, text: "Can someone swap the batteries?", continueJob: { kind: "github", repo, flow: "triage" }, queue: "pi-jobs", request: { todo: { steps: ["Buy them", "Swap them"], report: { reference: true, photo: "the label on the old battery" } } }, ...over });
const photo = readTodoPhoto(JPEG).ok ? readTodoPhoto(JPEG).photo : null;
const other = readTodoPhoto(PNG).photo;
const report = (id, over = {}) => ({ id, generation: 1, decisionId: `d-${randomBytes(4).toString("hex")}`, actor: { kind: "operator", id: "h".repeat(64) }, by: "ada", report: { outcome: "done", photo: photo.digest }, continuation: "c-1", ...over });

test("a photo is kept for an open To do that asks for one, an hour unless its report names it, then as long as the record", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	assert.equal(record.version, 5, "a build that knows no photo leaves the record alone");
	assert.deepEqual(questionTodoOf(record).report, { reference: true, photo: "the label on the old battery" });
	assert.deepEqual(await store.photo(record.id), { ok: true, photo: null });
	assert.equal((await store.answer(report(record.id))).refused, "question-photo-missing", "a report names no photo nobody added");
	assert.equal((await store.addPhoto({ id: record.id, generation: 1, photo: other, by: "bo" })).ok, true);
	assert.equal((await store.addPhoto({ id: record.id, generation: 1, photo, by: "ada" })).ok, true, "a second one takes the first one's place");
	const kept = await store.photo(record.id);
	assert.deepEqual({ ...kept.photo, bytes: null }, { type: "image/jpeg", width: 8, height: 6, digest: photo.digest, bytes: null, by: "ada", at: AT });
	assert.ok(kept.photo.bytes.equals(photo.bytes), "byte for byte");
	const left = await redis.pttl(keys.photo(record.id));
	assert.ok(left > TODO_PHOTO_UNREPORTED_MS - 60_000 && left <= TODO_PHOTO_UNREPORTED_MS);
	const answered = await store.answer(report(record.id));
	assert.equal(answered.ok, true);
	assert.equal(answered.record.answer.report.photo, photo.digest);
	assert.ok(await redis.pttl(keys.photo(record.id)) > QUESTION_EXPIRY_MS);
	assert.equal((await store.addPhoto({ id: record.id, generation: 1, photo: other, by: "bo" })).refused, "question-already-answered", "one that was reported is not replaced");
	assert.equal((await store.claim({ id: record.id, generation: 1, jobId: "c-1" })).ok, true);
	const [a, b] = [await redis.pttl(keys.photo(record.id)), await redis.pttl(keys.record(record.id))];
	assert.ok(Math.abs(a - b) < 60_000 && a <= QUESTION_FINISHED_TTL_MS, "it goes when its record does");
});

test("a report that came back keeps its photo with the question, and another one or none may be sent", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const { record: { id } } = await store.publish(ask(repo));
	await store.addPhoto({ id, generation: 1, photo, by: "ada" });
	await store.answer(report(id));
	await store.claim({ id, generation: 1, jobId: "c-1" });
	// What all photos take together stays known for as long as this one may stay, whatever was left of that, and never for less than it was.
	const known = QUESTION_EXPIRY_MS + QUESTION_FINISHED_TTL_MS;
	await redis.pexpire(keys.photos, 60_000);
	const back = await store.giveBack({ id, jobId: "c-1", reason: "over-budget" });
	assert.equal(back.ok, true);
	assert.equal(questionTodoOf(back.record).returned.photo, photo.digest);
	assert.equal(await redis.pttl(keys.photo(id)), -1, "as long as the open question");
	assert.ok(await redis.pttl(keys.photos) > known - 60_000);
	await redis.pexpire(keys.photos, 60_000);
	await store.addPhoto({ id, generation: 1, photo: other, by: "ada" });
	assert.equal(await redis.pttl(keys.photo(id)), -1);
	assert.ok(await redis.pttl(keys.photos) > known - 60_000, "a new photo says so too");
	await redis.pexpire(keys.photos, known + 3_600_000);
	await store.addPhoto({ id, generation: 1, photo: other, by: "ada" });
	assert.ok(await redis.pttl(keys.photos) > known);
	assert.equal((await store.answer(report(id, { continuation: "c-2" }))).refused, "question-photo-missing", "the first one was replaced");
	assert.equal((await store.answer(report(id, { continuation: "c-2", report: { outcome: "done" } }))).ok, true);
	assert.equal((await store.photo(id)).photo, null, "a report without it keeps none");
});

test("a photo goes with a To do that ends unreported or asks for something else, and none is taken where none was asked", { skip }, async () => {
	const { store, repo } = await setup();
	const { record: { id } } = await store.publish(ask(repo));
	await store.addPhoto({ id, generation: 1, photo, by: "ada" });
	const same = await store.publish(ask(repo, { runId: "run-2" }));
	assert.equal(same.record.generation, 2);
	assert.notEqual((await store.photo(id)).photo, null, "the same To do asked again keeps it");
	await store.publish(ask(repo, { runId: "run-3", request: { todo: { steps: ["Something else"], report: { photo: true } } } }));
	assert.equal((await store.photo(id)).photo, null);
	await store.addPhoto({ id, generation: 3, photo, by: "ada" });
	assert.equal((await store.addPhoto({ id, generation: 2, photo: other, by: "ada" })).refused, "question-stale");
	assert.equal((await store.withdraw({ id, cause: "operator", by: "ada" })).ok, true);
	assert.equal((await store.photo(id)).photo, null);
	assert.equal((await store.addPhoto({ id, generation: 3, photo, by: "ada" })).refused, "question-closed", "one that was just closed takes none");
	const plain = await store.publish(ask(repo, { key: "plain", request: { todo: { report: { reference: true } } } }));
	assert.equal(plain.record.version, 3, "without a photo it stays at the version it had");
	assert.equal((await store.addPhoto({ id: plain.record.id, generation: 1, photo, by: "ada" })).refused, "question-photo-unasked");
	assert.equal((await store.answer(report(plain.record.id))).refused, "answer-invalid");
	const question = await store.publish(ask(repo, { key: "words", cue: "input", options: "free-text", request: undefined }));
	assert.equal((await store.addPhoto({ id: question.record.id, generation: 1, photo, by: "ada" })).refused, "question-options");
});

test("all photos together take a bounded part of the store, and one that lapsed counts no more", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const { record: { id } } = await store.publish(ask(repo));
	await redis.hset(keys.photos, "e".repeat(64), String(TODO_PHOTOS_TOTAL_MAX));
	await redis.hset(keys.photo("e".repeat(64)), "digest", "x");
	assert.equal((await store.addPhoto({ id, generation: 1, photo, by: "ada" })).refused, "question-photos-full");
	assert.equal((await store.photo(id)).photo, null, "nothing of it is kept");
	await redis.del(keys.photo("e".repeat(64)));
	assert.equal((await store.addPhoto({ id, generation: 1, photo, by: "ada" })).ok, true);
	assert.deepEqual(await redis.hkeys(keys.photos), [id]);
});

test("a photo that is not the one its report named is told as gone, and a build that knows none skips its record", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const { record: { id } } = await store.publish(ask(repo));
	await store.addPhoto({ id, generation: 1, photo, by: "ada" });
	const raw = await redis.get(keys.record(id));
	assert.deepEqual(exposedQuestion(raw, 4), { newer: true, id });
	assert.equal(raw.includes(photo.bytes.toString("base64").slice(0, 40)), false, "the record itself never holds it");
	await redis.hset(keys.photo(id), "data", "changed");
	assert.deepEqual(await store.photo(id), { ok: true, photo: null });
});

test("the run that takes a report has its photo as bytes and its place in the words, one that lapsed is said as gone, and a silent store is asked again", { skip }, async () => {
	const { makeQuestionRuntime, questionContinuationJobId } = await import("../src/question-runtime.mjs");
	for (const now of ["kept", "lapsed", "unread"]) {
		const { store, keys, repo, set } = await setup();
		let queued = null;
		const over = now === "unread" ? { ...store, photo: async () => ({ ok: false, error: "question-state-unavailable" }) } : store;
		const runtime = makeQuestionRuntime({ store: over, checkPolicy: () => ({ ok: true }), now: () => AT + 1000, host: "mini1", enqueueContinuation: async (_record, fields) => { queued = fields; }, readItem: async () => ({ state: "open" }), comment: async () => {} });
		const { record } = await store.publish(ask(repo));
		const { id } = record;
		await store.addPhoto({ id, generation: 1, photo, by: "ada" });
		set(AT + 1000);
		const job = { id: "gh-console-1", kind: "github", repo, target: record.target, flow: record.flow, questionAnswer: { id, generation: 1 }, todoReport: { outcome: "done", photo: photo.digest }, console: { by: "ada" }, trigger: { deliveryId: "console-1", sender: { id: null }, comment: { body: "Done." } } };
		const done = await runtime.before(job);
		assert.equal(done.answered.record.answer.report.photo, photo.digest);
		if (now === "lapsed") await redis.del(keys.photo(id));
		const got = await runtime.before({ ...queued, id: questionContinuationJobId(done.answered.record) });
		if (now === "unread") { assert.deepEqual(got, { error: "question-state-unavailable" }); continue; }
		const { continuation } = got;
		assert.equal(JSON.stringify(continuation.question).includes(photo.digest), false, "its digest is of no use to pi");
		if (now === "kept") {
			assert.deepEqual([continuation.photo.type, continuation.photo.bytes.equals(photo.bytes), continuation.question.report.photo], ["image/jpeg", true, "/job/todo-photo.jpg"]);
			assert.match(continuation.commentBody, /Photo: \/job\/todo-photo\.jpg\. Open it with the read tool/);
		} else {
			assert.deepEqual([continuation.photo, continuation.question.report.photo], [undefined, undefined]);
			assert.match(continuation.commentBody, /Photo: a person added one, and it is no longer kept/);
		}
	}
});
