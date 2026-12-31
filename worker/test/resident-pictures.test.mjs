import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { artifactsManifestOf, askPicturesIdOf } from "../src/artifacts-record.mjs";
import { makeQuestionStore, publicQuestion, questionRequestOf, residentQuestionId } from "../src/question-record.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { judgeResidentPage, residentPageQuestions } from "../src/resident-page.mjs";
import { makeResidentPagesRuntime, readResidentPagesManifest, RESIDENT_PAGES_STORE } from "../src/resident-pages.mjs";
import { ASK_PICTURES_SETTLE_MS, ASK_PICTURE_WAITS, makeResidentPictures } from "../src/resident-pictures.mjs";
import { makeResidentQuestions } from "../src/resident-questions.mjs";
import { makeResidentInboxSeq, residentInboxSeqKey } from "../src/resident-seq.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1704: the pictures an always-on automation shows with a question, from its /pages into a folder of the question's own. The keeper is
 * tested on the disk alone; that a question is published with them, and that they go with it, on the suite's Valkey.
 */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 9)]);
const ID = "a".repeat(64);
const digestOf = (word) => createHash("sha256").update(word).digest("hex");
const request = (...files) => ({ details: [{ title: "How it looks", body: "The board.", images: files.map((file) => ({ file, caption: `What ${file} shows` })) }] });
const MB = 1024 * 1024;

function disk({ limits = {}, ...over } = {}) {
	const residentsDir = tempDir("resident-pictures-");
	const storeDir = join(tempDir("resident-pictures-store-"), "artifacts");
	const dir = join(residentsDir, "fleet-desk", "pages");
	fs.mkdirSync(dir, { recursive: true });
	const logs = [];
	const clock = { at: Date.now() };
	const pictures = makeResidentPictures({ residentsDir, storeDir, limits: { maxFiles: 20, maxFileMb: 1, maxRunMb: 2, ...limits }, host: "mini2", now: () => clock.at, log: (event, fields) => logs.push([event, fields]), ...over });
	const settle = (of, more = {}) => pictures.settle({ name: "fleet-desk", pages: {}, id: ID, digest: digestOf("one"), request: of, ...more });
	const kept = () => (fs.existsSync(join(storeDir, ".asks")) ? fs.readdirSync(join(storeDir, ".asks")).sort() : []);
	return { residentsDir, storeDir, dir, logs, clock, pictures, settle, kept, put: (name, bytes) => fs.writeFileSync(join(dir, name), bytes) };
}

test("a question's picture is copied as it was when it was asked, for an operator alone, and says its size and its machine (issue #1704)", () => {
	const w = disk();
	w.put("ask-board.png", PNG);
	const { request: got } = w.settle(request("ask-board.png"));
	assert.deepEqual(got.details[0].images, [{ file: "ask-board.png", caption: "What ask-board.png shows", size: PNG.length }]);
	assert.equal(got.imagesHost, "mini2");
	const ask = askPicturesIdOf(ID, digestOf("one"));
	assert.deepEqual(w.kept(), [ask]);
	const folder = join(w.storeDir, ".asks", ask);
	const manifest = artifactsManifestOf(fs.readFileSync(join(folder, "manifest.json"), "utf8"));
	assert.deepEqual([manifest.v, manifest.jobId, manifest.keepUntil, manifest.files.map((f) => [f.name, f.type, f.request])], [2, ask, null, [["ask-board.png", "image/png", true]]]);
	assert.equal(fs.statSync(folder).mode & 0o077, 0, "nobody else on the machine reads it");
	// The automation writes its file anew: the question that stands keeps the picture it was asked with.
	w.put("ask-board.png", JPG);
	assert.equal(w.settle(request("ask-board.png"), { standing: true }).request.details[0].images[0].size, PNG.length);
	assert.deepEqual(fs.readFileSync(join(folder, "files", "ask-board.png")), PNG);
	// Asked with other words, it is another ask with today's picture; once that is asked, the earlier one goes.
	assert.equal(w.settle(request("ask-board.png"), { digest: digestOf("two") }).request.details[0].images[0].size, JPG.length);
	assert.equal(w.kept().length, 2);
	assert.equal(w.pictures.drop(ID, digestOf("two")), 1);
	assert.deepEqual(w.kept(), [askPicturesIdOf(ID, digestOf("two"))]);
	assert.equal(w.pictures.drop(ID), 1);
	assert.deepEqual(w.kept(), []);
});

test("a picture that can't be shown says why, and its question is asked all the same (issue #1704)", () => {
	const secret = "resident-secret-0123456789";
	const w = disk();
	w.put("big.png", Buffer.concat([PNG, Buffer.alloc(MB)]));
	w.put("drawing.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
	w.put("notes.png", "only words");
	w.put("leak.png", Buffer.concat([PNG, Buffer.from(secret)]));
	fs.symlinkSync(join(w.residentsDir, "elsewhere.png"), join(w.dir, "link.png"));
	fs.mkdirSync(join(w.dir, "folder.png"));
	const held = (file, more) => w.settle({ details: [{ title: "t", body: "b", images: [{ file, caption: "c" }] }] }, { digest: digestOf(file), secretValues: [secret], ...more }).request;
	for (const [file, word] of [["big.png", "size"], ["drawing.svg", "svg"], ["notes.png", "not-image"], ["leak.png", "leaks"], ["link.png", "not-kept"], ["folder.png", "not-kept"], ["gone.png", "not-kept"]]) {
		const got = held(file);
		assert.deepEqual([got.details[0].images[0].held, got.held.images, got.imagesHost], [word, { [word]: 1 }, undefined], file);
	}
	assert.deepEqual(w.kept(), [], "nothing is kept of a picture nobody is shown");
	// The entry's own limit is the smaller one, and a machine that keeps no files says that.
	w.put("two.png", Buffer.concat([PNG, Buffer.alloc(MB / 2)]));
	assert.equal(disk({ limits: { maxFiles: 0 } }).settle(request("two.png")).request.details[0].images[0].held, "off");
	// All its questions together keep at most what the machine keeps of one run.
	assert.equal(held("two.png", { taken: 2 * MB }).details[0].images[0].held, "full");
	assert.equal(held("two.png", { taken: MB }).details[0].images[0].held, undefined);
	const both = w.settle(request("gone.png", "two.png"), { digest: digestOf("both") }).request;
	assert.deepEqual(both.details[0].images.map((image) => image.held ?? "shown"), ["not-kept", "shown"], "one that is missing takes no other with it");
});

test("a picture that is still being written makes its question wait for the next read, and not for ever (issue #1704)", () => {
	let writes = true;
	const slow = { ...fs, fstatSync: (fd) => { const st = fs.fstatSync(fd); return writes ? Object.assign(Object.create(st), { size: st.size + 1, ino: st.ino, isFile: () => true }) : st; } };
	const w = disk({ fs: slow });
	w.put("ask-board.png", PNG);
	assert.deepEqual(w.settle(request("ask-board.png")), { changing: true });
	assert.deepEqual(w.kept(), []);
	writes = false;
	assert.equal(w.settle(request("ask-board.png")).request.details[0].images[0].size, PNG.length);
	writes = true;
	for (let i = 0; i < ASK_PICTURE_WAITS; i++) assert.deepEqual(w.settle(request("ask-board.png"), { digest: digestOf("two") }), { changing: true });
	assert.equal(w.settle(request("ask-board.png"), { digest: digestOf("two") }).request.details[0].images[0].held, "not-kept");
});

test("the sweep takes the pictures of a question that ended, asks for something else or is gone, and none where the questions can't be read (issue #1704)", async () => {
	const w = disk();
	w.put("ask-board.png", PNG);
	const ids = Object.fromEntries(["open", "claimed", "closed", "asked-anew", "newer", "gone", "young"].map((word) => [word, digestOf(`id-${word}`)]));
	const folder = (word) => askPicturesIdOf(ids[word], digestOf("one"));
	for (const id of Object.values(ids)) w.settle(request("ask-board.png"), { id });
	fs.mkdirSync(join(w.storeDir, ".asks", ".tmp-left"));
	const old = new Date(w.clock.at - ASK_PICTURES_SETTLE_MS - 1000);
	// Each folder's time is written, the young one's too: the file system's own clock is not the one this test holds.
	const just = new Date(w.clock.at);
	for (const name of w.kept()) { const at = name === folder("young") ? just : old; fs.utimesSync(join(w.storeDir, ".asks", name), at, at); }
	const at = (word, state, askedRunId = digestOf("one")) => [ids[word], { id: ids[word], state, askedRunId }];
	const records = new Map([at("open", "open"), at("claimed", "claimed"), at("closed", "closed"), at("asked-anew", "open", digestOf("two")), [ids.newer, { newer: true, id: ids.newer }], [ids.gone, null]]);
	assert.deepEqual(await w.pictures.sweep({ records: async () => ({ error: "question-store-timeout" }) }), { removed: 1 }, "only what a stopped write left");
	assert.equal(w.kept().length, 7);
	const asked = [];
	assert.deepEqual(await w.pictures.sweep({ records: async (list) => (asked.push(...list), { ok: true, records }) }), { removed: 3 });
	assert.deepEqual(w.kept(), ["open", "claimed", "newer", "young"].map(folder).sort());
	assert.equal(asked.includes(ids.young), false, "one just copied may be of a question on its way");
	assert.deepEqual(await disk({ limits: { maxFiles: 0 } }).pictures.sweep({ records: async () => assert.fail("nothing to ask") }), { removed: 0 });
});

test("a picture it calls ask- and more is never one of its pages, whether it asks questions today or not, so a viewer has none of it (issue #1704)", () => {
	const w = disk();
	w.put("ask-board.png", PNG);
	w.put("ask-drawing", PNG);
	w.put("ask-lines.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
	w.put("ask-lines", "<svg xmlns='http://www.w3.org/2000/svg'/>");
	w.put("ask-us.html", "<!doctype html><p>How to ask us</p>");
	w.put("board.png", PNG);
	const names = (pages) => {
		const runtime = makeResidentPagesRuntime({ residentsDir: w.residentsDir, storeDir: w.storeDir, limits: { maxFiles: 20, maxFileMb: 1, maxRunMb: 2 } });
		runtime.read({ name: "fleet-desk", pages });
		return readResidentPagesManifest(w.storeDir, "fleet-desk").manifest.files.map((f) => f.name);
	};
	assert.deepEqual(names({ questions: true }), ["ask-us.html", "board.png"]);
	assert.deepEqual(names({}), ["ask-us.html", "board.png"], "one that stops asking shows nobody what it made for an operator");
});

test("a picture for a question that an earlier worker kept as a page is gone at the next read, not kept for its days (issue #1704)", () => {
	const w = disk();
	w.put("ask-board.png", PNG);
	w.put("overview.html", "<!doctype html><p>All good</p>");
	const limits = { maxFiles: 20, maxFileMb: 1, maxRunMb: 2 };
	const read = () => makeResidentPagesRuntime({ residentsDir: w.residentsDir, storeDir: w.storeDir, limits, retentionDays: 7 }).read({ name: "fleet-desk", pages: {} });
	read();
	// As the release before it left the store: the picture is one of its files.
	const at = join(w.storeDir, RESIDENT_PAGES_STORE, "fleet-desk");
	const manifest = JSON.parse(fs.readFileSync(join(at, "manifest.json"), "utf8"));
	const [page] = manifest.files;
	manifest.files.unshift({ ...page, name: "ask-board.png", size: PNG.length, sha256: createHash("sha256").update(PNG).digest("hex"), type: "image/png" });
	fs.writeFileSync(join(at, "manifest.json"), JSON.stringify(manifest));
	fs.writeFileSync(join(at, "files", "ask-board.png"), PNG);
	assert.equal(readResidentPagesManifest(w.storeDir, "fleet-desk").manifest.files.length, 2);
	read();
	assert.deepEqual(readResidentPagesManifest(w.storeDir, "fleet-desk").manifest.files.map((f) => f.name), ["overview.html"]);
	assert.deepEqual(fs.readdirSync(join(at, "files")), ["overview.html"]);
});

test("a copy that could not be written whole leaves nothing behind, and its question is asked with the reason (issue #1704)", () => {
	let writes = 0;
	const full = { ...fs, writeFileSync: (path, ...rest) => { if (++writes % 2 === 0) throw Object.assign(new Error("full"), { code: "ENOSPC" }); return fs.writeFileSync(path, ...rest); } };
	const w = disk({ fs: full });
	for (const name of ["ask-a.png", "ask-b.png"]) w.put(name, PNG);
	const got = w.settle(request("ask-a.png", "ask-b.png"));
	assert.deepEqual(got.request.details[0].images.map((image) => image.held), ["not-kept", "not-kept"]);
	assert.deepEqual(w.logs.at(-1), ["resident_pictures_not_kept", { name: "fleet-desk", code: "ENOSPC" }]);
	assert.deepEqual(fs.readdirSync(join(w.storeDir, ".asks")), [], "no half of it, on a disk that is full");
});

/** The questions of one resident over a store and a keeper that only remember: what is copied, and what the store takes. */
function asks({ take = () => ({ ok: true, role: "opened" }), records = [] } = {}) {
	const calls = [];
	const kept = new Set();
	const pictures = {
		settle: ({ id, digest, request: of, taken }) => { calls.push(["settle", digest, taken]); const copied = !kept.has(`${id}.${digest}`); kept.add(`${id}.${digest}`); return { copied, request: { ...of, details: of.details.map((d) => ({ ...d, images: d.images.map((image) => ({ ...image, size: 100 })) })) } }; },
		forget: (id, digest) => kept.delete(`${id}.${digest}`),
		drop: () => 0,
		recheck: async () => true,
	};
	const store = { onResident: async () => ({ ok: true, records }), publish: async (ask) => { calls.push(["publish", ask.runId]); const out = take(ask); return out.ok ? { ...out, record: { id: residentQuestionId("desk", ask.key), generation: 1 } } : out; } };
	const questions = makeResidentQuestions({ store, seqs: { take: async () => 1 }, residentsDir: tempDir("resident-pictures-asks-"), pictures });
	const q = (key, pictured = true) => ({ key, digest: digestOf(key), cue: "input", options: "free-text", question: "Which?", ...(pictured ? { request: request("ask-a.png") } : {}) });
	return { calls, kept, q, sync: (...asked) => questions.sync({ name: "desk", lease: { key: "k", value: () => "v" }, worker: "mini2", questions: asked }) };
}

test("each question's pictures are counted against what the others of its automation keep (issue #1704)", async () => {
	const w = asks();
	await w.sync(w.q("one"), w.q("two"), w.q("three"));
	assert.deepEqual(w.calls.filter((c) => c[0] === "settle").map((c) => c[2]), [0, 100, 200]);
});

test("a question the store does not take leaves no copy, and those after the hour's last are not copied at all (issue #1704)", async () => {
	const w = asks({ take: (ask) => (ask.runId === digestOf("one") ? { ok: true, role: "opened" } : { refused: "question-rate" }) });
	const got = await w.sync(w.q("one"), w.q("two"), w.q("three"), w.q("plain", false));
	assert.equal(got.limited, 3);
	assert.deepEqual(w.calls.filter((c) => c[0] === "settle").map((c) => c[1]), [digestOf("one"), digestOf("two")]);
	assert.deepEqual([...w.kept].map((ask) => ask.slice(65)), [digestOf("one")]);
	// One whose question may stand, since the store did not answer, keeps its copy for the next read.
	const unsure = asks({ take: () => ({ error: "ECONNRESET" }) });
	await unsure.sync(unsure.q("one"));
	assert.equal(unsure.kept.size, 1);
	// An open question asked with other words opens nothing, so the hour's last does not hold its pictures back.
	const reworded = asks({ take: (ask) => (ask.runId === digestOf("new") ? { refused: "question-rate" } : { ok: true, role: "re-asked" }), records: [{ id: residentQuestionId("desk", "old"), state: "open", askedRunId: digestOf("before") }] });
	await reworded.sync(reworded.q("new"), reworded.q("old"));
	assert.deepEqual([...reworded.kept].map((ask) => ask.slice(65)), [digestOf("old")]);
});

/** The same questions over the real keeper: `answers(ask)` is what the store says to a publish, `records` what it lists, `many(ids)` what it reads of ids. */
function kept({ answers, records = [], many = () => ({ ok: true, records: new Map() }), limits = {} }) {
	const w = disk({ limits });
	fs.renameSync(join(w.residentsDir, "fleet-desk"), join(w.residentsDir, "desk"));
	const store = {
		onResident: async () => ({ ok: true, records }),
		publish: async (ask) => { const out = answers(ask); return out.ok ? { ...out, record: { id: residentQuestionId("desk", ask.key), generation: 1 } } : out; },
		readMany: async (ids) => many(ids),
	};
	const questions = makeResidentQuestions({ store, seqs: { take: async () => 1 }, residentsDir: w.residentsDir, pictures: w.pictures });
	const q = (key, { words = key, files = ["ask-a.png"] } = {}) => ({ key, digest: digestOf(words), cue: "input", options: "free-text", question: "Which?", request: request(...files) });
	const folder = (key, words = key) => askPicturesIdOf(residentQuestionId("desk", key), digestOf(words));
	const lookAt = (...asked) => questions.sync({ name: "desk", lease: { key: "k", value: () => "v" }, worker: "mini2", questions: asked });
	return { ...w, q, folder, look: lookAt, put: (name, bytes) => fs.writeFileSync(join(w.residentsDir, "desk", "pages", name), bytes) };
}

test("a copy of a question the hour has no room for is gone from the disk, and takes no room from the next (issue #1704)", async () => {
	const big = Buffer.concat([PNG, Buffer.alloc(600 * 1024, 7)]);
	const published = [];
	const w = kept({
		limits: { maxRunMb: 1 },
		answers: (ask) => { published.push(ask); return ask.key === "new" ? { refused: "question-rate" } : { ok: true, role: "re-asked" }; },
		records: [{ id: residentQuestionId("desk", "old"), state: "open", askedRunId: digestOf("before") }, { id: residentQuestionId("desk", "told"), state: "claimed", askedRunId: digestOf("told"), request: request("ask-a.png") }],
	});
	w.put("ask-a.png", big);
	const got = await w.look(w.q("new"), w.q("old"), w.q("told"), w.q("newer"));
	assert.equal(w.kept().includes(w.folder("new")), false, "its copy is gone");
	assert.equal(w.kept().includes(w.folder("newer")), false, "and the next new one was not copied");
	assert.deepEqual(published.find((ask) => ask.key === "old").request.details[0].images, [{ file: "ask-a.png", caption: "What ask-a.png shows", size: big.length }], "the open one has the room of the one that went");
	assert.equal(got.limited, 2, "an answered question that is asked as before waits for nothing");
	assert.ok(published.some((ask) => ask.key === "told"));
});

test("a copy that was there before stays where a later release wrote its question, and what this read copied for it goes (issue #1704)", async () => {
	let later = false;
	const w = kept({ answers: () => (later ? { refused: "question-newer" } : { ok: true, role: "opened" }), many: (ids) => ({ ok: true, records: new Map(ids.map((id) => [id, { id, newer: true }])) }) });
	w.put("ask-a.png", PNG);
	await w.look(w.q("one"));
	later = true;
	await w.look(w.q("one"));
	await w.look();
	assert.deepEqual(w.kept(), [w.folder("one")], "its question still names it");
	for (const words of ["a", "b", "c"]) await w.look(w.q("one", { words }));
	assert.deepEqual(w.kept(), [w.folder("one")], "and other words on every read leave nothing beside it");
	// One of its two files was never there: what is kept of it is a copy all the same.
	later = false;
	const two = w.q("two", { files: ["ask-a.png", "ask-gone.png"] });
	await w.look(two);
	later = true;
	w.put("ask-a.png", JPG);
	await w.look(two);
	const shown = (key) => fs.readFileSync(join(w.storeDir, ".asks", w.folder(key), "files", "ask-a.png"));
	assert.deepEqual(shown("two"), PNG, "never written over with today's file");
	// A list of its files that only a later release reads.
	const list = join(w.storeDir, ".asks", w.folder("one"), "manifest.json");
	fs.writeFileSync(list, JSON.stringify({ ...JSON.parse(fs.readFileSync(list, "utf8")), v: 99 }));
	await w.look(w.q("one"));
	assert.deepEqual([shown("one"), JSON.parse(fs.readFileSync(list, "utf8")).v], [PNG, 99]);
});

test("where the store does not say whether it took a question, its copy stays until the page asks it no more, and goes unless it stands (issue #1704)", async () => {
	let many = (ids) => ({ ok: true, records: new Map(ids.filter((id) => id === residentQuestionId("desk", "took")).map((id) => [id, { id, state: "open", askedRunId: digestOf("took") }])) });
	const w = kept({ answers: () => ({ error: "ECONNRESET" }), many: (ids) => many(ids) });
	w.put("ask-a.png", PNG);
	await w.look(w.q("one"), w.q("took"));
	w.put("ask-a.png", JPG);
	await w.look(w.q("one"), w.q("took"));
	assert.equal(w.kept().length, 2, "both are asked still");
	for (const key of ["one", "took"]) assert.deepEqual(fs.readFileSync(join(w.storeDir, ".asks", w.folder(key), "files", "ask-a.png")), PNG, "with the picture of the moment they were first asked");
	for (let i = 0; i < 5; i += 1) await w.look(w.q(`key-${i}`));
	assert.deepEqual(w.kept(), [w.folder("took"), w.folder("key-4")].sort(), "new keys on every read leave one read's copies, and the one that stands");
	for (let i = 0; i < 5; i += 1) await w.look(w.q("key-4", { words: `words-${i}` }));
	assert.deepEqual(w.kept(), [w.folder("took"), w.folder("key-4", "words-4")].sort(), "and so do other words under one key");
	const answers = many;
	many = () => ({ ok: false, error: "ECONNRESET" });
	await w.look();
	assert.equal(w.kept().length, 2, "where the questions can't be read nothing goes");
	many = answers;
	await w.look();
	assert.deepEqual(w.kept(), [w.folder("took")], "and the next read looks again");
});

test("many copies in doubt are looked up in parts, as a store reads the first of a long list alone (issue #1704)", async () => {
	const w = disk();
	const asks = Array.from({ length: 450 }, (_, i) => ({ id: createHash("sha256").update(`q${i}`).digest("hex"), digest: digestOf(`d${i}`) }));
	for (const { id, digest } of asks) fs.mkdirSync(join(w.storeDir, ".asks", askPicturesIdOf(id, digest)), { recursive: true });
	const read = [];
	const records = async (ids) => { read.push(ids.length); return { ok: true, records: new Map(ids.map((id) => [id, { id, state: "open", askedRunId: asks.find((ask) => ask.id === id).digest }])) }; };
	assert.equal(await w.pictures.recheck(asks, records), true);
	assert.deepEqual([w.kept().length, Math.max(...read) <= 200, read.reduce((a, b) => a + b, 0)], [450, true, 450]);
});

test("the sweep of many folders stops when it is told to, and counts what went before it stopped or before a read gave no answer (issue #1704)", async () => {
	const swept = async ({ stopped, answers = () => true }) => {
		const w = disk();
		for (let i = 0; i < 450; i += 1) fs.mkdirSync(join(w.storeDir, ".asks", askPicturesIdOf(createHash("sha256").update(`q${i}`).digest("hex"), digestOf(`d${i}`))), { recursive: true });
		w.clock.at += ASK_PICTURES_SETTLE_MS + 60_000;
		let reads = 0;
		const records = async () => { reads += 1; return answers(reads) ? { ok: true, records: new Map() } : { ok: false, error: "ECONNRESET" }; };
		const { removed } = await w.pictures.sweep({ records, ...(stopped ? { stopped: () => stopped(reads) } : {}) });
		return [removed, w.kept().length, reads];
	};
	assert.deepEqual(await swept({}), [450, 0, 3], "every part is counted");
	assert.deepEqual(await swept({ stopped: (reads) => reads >= 1 }), [200, 250, 1], "told to stop after the first part");
	assert.deepEqual(await swept({ answers: (read) => read < 3 }), [400, 50, 3], "the parts before a read without an answer went, and count");
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-pictures tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the question store and the lease need real Valkey";
const PREFIX = `run:question-pictures-test-${randomBytes(6).toString("hex")}:`;
let redis;
const residents = [];
test.after(async () => {
	if (!redis) return;
	const found = await redis.keys(`${PREFIX}*`);
	if (found.length) await redis.del(...found);
	for (const name of residents) await redis.del(residentLeaseKey(name), residentGenKey(name), residentInboxSeqKey(name));
	await redis.quit();
});

test("a question is asked with its picture and its table, one that waits for its file is asked at the next read, and the picture goes with the question (issue #1704)", { skip }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	redis ??= makeRedisClient(live.toString());
	redis.on("error", () => {});
	const name = `p${randomBytes(5).toString("hex")}`;
	residents.push(name);
	const store = makeQuestionStore({ redis, prefix: PREFIX });
	const lease = makeResidentLease({ redis, name, host: "mini2" });
	assert.equal((await lease.acquire()).held, true);
	const w = disk();
	const pages = join(w.residentsDir, name, "pages");
	fs.mkdirSync(pages, { recursive: true });
	let changing = false;
	const real = w.pictures;
	const pictures = { ...real, settle: (of) => (changing ? { changing: true } : real.settle(of)) };
	const questions = makeResidentQuestions({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, pictures });
	const table = { columns: ["Issue", "It went to"], rows: [[{ item: "github:acme/web#531" }, "web"], [{ item: "github:acme/web#540" }, "shop"]] };
	const block = (words) => ({ type: "question", key: "split", cue: "decision", options: "approve-decline", question: words, request: { details: [{ title: "The board", body: "As it is now.", images: [{ file: "ask-board.png", caption: "Five lists" }] }, { title: "The last two", table }] } });
	const plain = { type: "question", key: "why", cue: "input", options: "free-text", question: "Why?" };
	const page = (...blocks) => {
		const judged = judgeResidentPage(Buffer.from(JSON.stringify({ version: 4, updatedAt: `${new Date().toISOString().slice(0, 19)}Z`, tone: "attention", summary: "It asks.", blocks })), { questions: true });
		assert.ok(judged.page, JSON.stringify(judged));
		return residentPageQuestions(judged.page);
	};
	const sync = (...blocks) => questions.sync({ name, lease, worker: "mini2", questions: page(...blocks), pages: {} });
	fs.writeFileSync(join(pages, "ask-board.png"), PNG);
	changing = true;
	assert.deepEqual(await sync(block("Split them?"), plain), { opened: 1, asked: 0, withdrawn: 0, closed: 0, failed: 0, waiting: 1 }, "the other question does not wait for it");
	changing = false;
	assert.equal((await sync(block("Split them?"), plain)).opened, 1);
	const id = residentQuestionId(name, "split");
	const { record } = await store.read(id);
	assert.equal(record.version, 8, "an older console would look for the picture among a run's files");
	assert.equal((await store.read(residentQuestionId(name, "why"))).record.version, 2);
	const fields = questionRequestOf(record);
	assert.deepEqual(fields.details[0].images, [{ file: "ask-board.png", caption: "Five lists", size: PNG.length }]);
	assert.deepEqual(fields.details[1].table, table);
	assert.equal(fields.details[1].body, "Issue | It went to\nacme/web#531 | web\nacme/web#540 | shop");
	assert.deepEqual(publicQuestion(record).request, { priority: "normal", blocks: 0, choices: 0, details: 2, links: 0, images: 1 }, "a viewer learns that there is one, and no name");
	assert.equal(/ask-board|Five lists/.test(JSON.stringify(publicQuestion(record))), false);
	assert.deepEqual(w.kept(), [askPicturesIdOf(id, record.askedRunId)]);
	// Read again a minute later, nothing is asked and the picture stays as it was, whatever the file holds now.
	fs.writeFileSync(join(pages, "ask-board.png"), JPG);
	assert.deepEqual(await sync(block("Split them?"), plain), { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0 });
	assert.equal(questionRequestOf((await store.read(id)).record).details[0].images[0].size, PNG.length);
	// Asked with other words: today's picture, and the earlier one goes.
	assert.equal((await sync(block("Split the labels?"), plain)).asked, 1);
	const anew = (await store.read(id)).record;
	assert.equal(questionRequestOf(anew).details[0].images[0].size, JPG.length);
	assert.deepEqual(w.kept(), [askPicturesIdOf(id, anew.askedRunId)]);
	// The block leaves the page, and its picture with it.
	assert.equal((await sync(plain)).withdrawn, 1);
	assert.deepEqual(w.kept(), []);
	// Its entry stops asking: the same.
	assert.equal((await sync(block("Once more?"), plain)).opened, 1);
	assert.equal(w.kept().length, 1);
	assert.equal((await questions.withdrawAll({ name, lease })).withdrawn, 2);
	assert.deepEqual(w.kept(), []);
});
