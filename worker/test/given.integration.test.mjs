// What a person gave pi (issue #1895, `DES-GIVEN-THINGS`): its record in a real Valkey, and its files on the disks of two machines that share nothing else.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { serveArtifacts, readHostArtifactsManifest, openHostArtifactTransfer } from "../src/artifacts-channel.mjs";
import { makeRedisClient } from "../src/connection.mjs";
import { GIVEN_FILE_MAX_BYTES, GIVEN_LOOSE_MAX, GIVEN_LOOSE_MS, GIVEN_PIECE_BYTES, GIVEN_PIECE_MS, GIVEN_RUNS_MAX, GIVEN_SUBJECT_MAX_BYTES, GIVEN_THINGS_MAX, GIVEN_TRANSIT_MAX, givenFileKey, givenKey, givenStoreKey, givenLookKey, givenPieceKey, givenPieces, givenThingOf, makeGiven, moveGiven } from "../src/given.mjs";
import { GIVEN_NOBODYS_MS, makeGivenFiles } from "../src/given-files.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const url = process.env.VALKEY_TEST_URL ?? process.env.VALKEY_URL;
const live = { skip: url ? false : "needs a Valkey" };
let redis;
const tag = randomBytes(5).toString("hex");
const item = (n) => `github:acme/${tag}#${n}`;
const host = (name) => `${name}-${tag}`;
const id = () => randomBytes(16).toString("hex");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const PDF = (size = 3000) => Buffer.concat([Buffer.from("%PDF-1.7\n\0"), randomBytes(size - 10)]);
const plenty = async () => ({ totalBytes: 1000n * 10n ** 9n, availableBytes: 500n * 10n ** 9n });

before(() => { if (url) redis = makeRedisClient(url); });
after(async () => {
	if (!url) return;
	for await (const keys of redis.scanStream({ match: "given:*", count: 500 })) if (keys.length > 0) await redis.del(...keys);
	await redis.quit();
});

/** One machine with a disk of its own. */
function machine(name, over = {}) {
	const storeDir = over.storeDir ?? tempDir("given-");
	const given = makeGiven({ redis });
	const lines = [];
	return { name, storeDir, given, lines, files: makeGivenFiles({ redis, given, storeDir, host: name, space: plenty, log: (event, fields) => lines.push({ event, ...fields }), ...over }) };
}
/** What stands in its store, but for the mark that it is one. */
const standing = ({ storeDir }) => { try { return readdirSync(join(storeDir, ".given")).filter((name) => name !== ".store"); } catch { return []; } };
/** A console sends `bytes` to `to`, a piece at a time, each as soon as the machine made room. */
async function send(to, shown, bytes, { by = "ops" } = {}) {
	const { file } = await to.given.begin({ shown, size: bytes.length, host: to.name, by });
	for (let n = 0; n < file.pieces; n += 1) {
		for (;;) {
			const { state } = await to.given.piece({ id: file.id, n, data: bytes.subarray(n * GIVEN_PIECE_BYTES, (n + 1) * GIVEN_PIECE_BYTES), by });
			if (state === "ok") break;
			if (state === "refused") return (await to.given.fileState(file.id, by)).file;
			assert.equal(state, "wait");
			await to.files.look();
		}
		await to.files.look();
	}
	return (await to.given.fileState(file.id, by)).file;
}

test("a text of 1,300 characters and two files are one thing of a task, and each of its runs is named once", live, async () => {
	const mini = machine(host("mini"));
	const a = await send(mini, "Offerte café.pdf", PDF()), b = await send(mini, "prijzen.xlsx", PDF(900));
	assert.deepEqual([a.state, a.name, a.type, a.host], ["kept", "Offerte-cafe.pdf", "application/octet-stream", mini.name]);
	const text = "We deliver on Monday. ".repeat(59).slice(0, 1300);
	const give = { subject: item(1), id: id(), text, from: "Parcels", files: [a.id, b.id], by: "ops" };
	const { thing } = await mini.given.give(give);
	assert.deepEqual([thing.text, thing.from, thing.by, thing.files.map((f) => f.shown), thing.reads], [text, "Parcels", "ops", ["Offerte café.pdf", "prijzen.xlsx"], 0]);
	assert.deepEqual((await mini.given.give(give)).thing, thing, "sent twice it is given once");
	assert.deepEqual((await mini.given.listOf(item(1))).things, [thing]);
	for (const run of ["run-1", "run-1", "run-2"]) await mini.given.hold(item(1), { run, read: [thing.id] });
	const [read] = (await mini.given.listOf(item(1))).things;
	assert.deepEqual([read.runs, read.reads, read.files], [["run-1", "run-2"], 2, thing.files]);
	for (let n = 0; n < GIVEN_RUNS_MAX + 5; n += 1) await mini.given.hold(item(1), { run: `more-${n}`, read: [thing.id] });
	const [many] = (await mini.given.listOf(item(1))).things;
	assert.deepEqual([many.runs.length, many.reads, many.runs.at(-1)], [GIVEN_RUNS_MAX, GIVEN_RUNS_MAX + 7, `more-${GIVEN_RUNS_MAX + 4}`]);
});

test("a file of 10 MB reaches the disk and another machine with the same digest, and nothing of it is left in Valkey", live, async () => {
	const mini = machine(host("mini2")), nas = machine(host("nas2"));
	const bytes = PDF(GIVEN_FILE_MAX_BYTES);
	const kept = await send(mini, "manual.pdf", bytes);
	assert.deepEqual([kept.state, kept.size, kept.sha256], ["kept", GIVEN_FILE_MAX_BYTES, sha(bytes)]);
	assert.deepEqual(await redis.keys(`given:p:${kept.id}:*`), []);
	assert.equal(await redis.hget("given:in", kept.id), null);
	assert.ok(Number(await redis.call("MEMORY", "USAGE", givenFileKey(kept.id))) < 4096, "the record is small");
	const server = await serveArtifacts({ redis, host: mini.name, storeDir: mini.storeDir });
	try {
		const { thing } = await mini.given.give({ subject: item(2), id: id(), files: [kept.id], by: "ops" });
		const got = await nas.files.read(thing.files[0]);
		assert.equal(sha(got.bytes), sha(bytes));
		// Four at once is all a machine serves: more readers wait, and none of them starts without its file.
		const many = await Promise.all(Array.from({ length: 7 }, () => nas.files.read(thing.files[0])));
		assert.ok(many.every((m) => m.bytes?.length === bytes.length), JSON.stringify(many.map((m) => m.bytes ? "ok" : m)));
	} finally { await server.close(); }
	assert.equal(statSync(join(mini.storeDir, ".given", kept.id, "files", kept.name)).mode & 0o777, 0o600);
});

test("the channel gives a given file to an operator alone, by its id and no path", live, async () => {
	const mini = machine(host("mini3"));
	const kept = await send(mini, "a.pdf", PDF());
	const server = await serveArtifacts({ redis, host: mini.name, storeDir: mini.storeDir });
	try {
		const { manifest } = await readHostArtifactsManifest({ redis, host: mini.name, given: kept.id });
		assert.deepEqual(manifest.files.map((f) => [f.name, f.request]), [["a.pdf", true]]);
		const transfer = await openHostArtifactTransfer({ redis, host: mini.name, given: kept.id });
		assert.deepEqual(await transfer.chunk({ name: "a.pdf", sha256: kept.sha256, offset: 0 }), { error: "artifacts-unreadable" });
		transfer.close();
		for (const wrong of ["../x", `${kept.id}/x`, kept.id.toUpperCase(), ""]) assert.ok((await readHostArtifactsManifest({ redis, host: mini.name, given: wrong })).error, wrong);
		assert.deepEqual(await readHostArtifactsManifest({ redis, host: mini.name, given: "a".repeat(32) }), { missing: true });
	} finally { await server.close(); }
});

test("a machine that is off is named, and one that has the file no more says so", live, async () => {
	const mini = machine(host("mini4")), nas = machine(host("nas4"), { readFrom: undefined });
	const kept = await send(mini, "a.pdf", PDF());
	const { thing } = await mini.given.give({ subject: item(4), id: id(), files: [kept.id], by: "ops" });
	const quick = makeGivenFiles({ redis, given: nas.given, storeDir: nas.storeDir, host: nas.name, readFrom: async () => ({ error: "host-unavailable" }) });
	assert.deepEqual(await quick.read(thing.files[0]), { away: mini.name });
	assert.ok((await mini.files.read(thing.files[0])).bytes);
	writeFileSync(join(mini.storeDir, ".given", kept.id, "files", kept.name), "changed");
	assert.deepEqual(await mini.files.read(thing.files[0]), { gone: true }, "not what was given");
	rmSync(join(mini.storeDir, ".given", kept.id), { recursive: true });
	assert.deepEqual(await mini.files.read(thing.files[0]), { gone: true });
	assert.deepEqual(await makeGivenFiles({ redis, given: mini.given, storeDir: null, host: mini.name }).read(thing.files[0]), { away: mini.name }, "its store is switched off, and the file may still be there");
});

test("no more than 50 MB is on its way: a console ahead of the disk waits, and a file that was let go makes room again", live, async () => {
	const slow = machine(host("slow5"));
	const piece = Buffer.alloc(GIVEN_PIECE_BYTES, 7);
	const sent = [];
	let full = null;
	for (let f = 0; full === null && f < 8; f += 1) {
		const { file } = await slow.given.begin({ shown: `${f}.bin`, size: GIVEN_FILE_MAX_BYTES, host: slow.name, by: "ops" });
		sent.push(file.id);
		for (let n = 0; n < file.pieces && full === null; n += 1) if ((await slow.given.piece({ id: file.id, n, data: piece, by: "ops" })).state === "wait") full = { id: file.id, n };
	}
	const way = (await redis.hvals("given:in")).reduce((sum, v) => sum + Number(v), 0);
	assert.ok(way <= GIVEN_TRANSIT_MAX && way > GIVEN_TRANSIT_MAX - 2 * GIVEN_PIECE_BYTES, String(way));
	assert.ok(full !== null);
	await slow.given.drop(sent[0], "ops");
	assert.equal((await slow.given.piece({ ...full, data: piece, by: "ops" })).state, "ok");
	for (const file of sent) await slow.given.drop(file, "ops");
});

test("a piece is taken in order, at its size and from the one who sends it, and the same one twice is one", live, async () => {
	const mini = machine(host("mini6"));
	const bytes = PDF(GIVEN_PIECE_BYTES + 5);
	const { file } = await mini.given.begin({ shown: "a", size: bytes.length, host: mini.name, by: "ops" });
	const first = bytes.subarray(0, GIVEN_PIECE_BYTES), last = bytes.subarray(GIVEN_PIECE_BYTES);
	const state = async (over) => (await mini.given.piece({ id: file.id, by: "ops", ...over })).state;
	assert.deepEqual([await state({ n: 1, data: last }), await state({ n: 0, data: last }), await state({ n: 0, data: first, by: "eve" }), await state({ n: 0, data: first }), await state({ n: 0, data: first }), await state({ n: 1, data: last }), await state({ n: 2, data: last })], ["order", "size", "gone", "ok", "ok", "ok", "order"]);
	assert.equal(await mini.given.fileState(file.id, "eve").then((r) => r.file), null);
	await mini.files.look();
	assert.equal((await mini.given.fileState(file.id, "ops")).file.sha256, sha(bytes));
	assert.equal(await state({ n: 1, data: last }), "kept", "the console learns that it is there");
	for (const size of [0, GIVEN_FILE_MAX_BYTES + 1, 1.5]) assert.ok((await mini.given.begin({ shown: "a", size, host: mini.name, by: "ops" })).error, String(size));
});

test("a worker that stops halfway goes on where it was, at every step", live, async () => {
	const bytes = PDF(3 * GIVEN_PIECE_BYTES);
	for (const stop of ["took", "settle"]) {
		const mini = machine(host(`mini7${stop}`));
		const { file } = await mini.given.begin({ shown: "a.pdf", size: bytes.length, host: mini.name, by: "ops" });
		for (let n = 0; n < 3; n += 1) await mini.given.piece({ id: file.id, n, data: bytes.subarray(n * GIVEN_PIECE_BYTES, (n + 1) * GIVEN_PIECE_BYTES), by: "ops" });
		// It dies as it is about to say what it did: nothing of this call reaches Valkey.
		let stopped;
		const there = new Promise((resolve) => { stopped = resolve; });
		const dying = makeGivenFiles({ redis, given: { ...mini.given, [stop]: () => { stopped(); return new Promise(() => {}); } }, storeDir: mini.storeDir, host: mini.name, space: plenty });
		void dying.look();
		await there;
		await mini.files.look();
		const now = (await mini.given.fileState(file.id, "ops")).file;
		assert.deepEqual([now.state, now.sha256], ["kept", sha(bytes)], stop);
	}
	const gone = machine(host("mini7gone"));
	const { file } = await gone.given.begin({ shown: "a.pdf", size: bytes.length, host: gone.name, by: "ops" });
	await gone.given.piece({ id: file.id, n: 0, data: bytes.subarray(0, GIVEN_PIECE_BYTES), by: "ops" });
	await gone.files.look();
	rmSync(join(gone.storeDir, ".given"), { recursive: true });
	await gone.given.piece({ id: file.id, n: 1, data: bytes.subarray(GIVEN_PIECE_BYTES, 2 * GIVEN_PIECE_BYTES), by: "ops" });
	await gone.files.look();
	assert.deepEqual([(await gone.given.fileState(file.id, "ops")).file.why], ["interrupted"], "a half file is never called whole");
});

test("too little room, a secret, a picture that cannot be cleaned and a disk that fails are refused, and leave nothing", live, async () => {
	const cases = [
		["disk-full", "a.pdf", PDF(), { space: async () => ({ totalBytes: 100n * 10n ** 9n, availableBytes: 10n ** 9n }) }],
		["secret", "notes.txt", Buffer.from("hello\nPassword: Winter2026!\n"), {}],
		["secret", "id_rsa", Buffer.from("-----BEGIN RSA PRIVATE KEY-----\nabc"), {}],
		["picture", "a.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(50)]), {}],
		["disk", "a.pdf", PDF(), { space: async () => { throw Object.assign(new Error("x"), { code: "EIO" }); } }],
	];
	for (const [n, [why, name, bytes, over]] of cases.entries()) {
		const mini = machine(host(`mini8${n}`), over);
		const file = await send(mini, name, bytes);
		assert.deepEqual([file.state, file.why], ["refused", why]);
		assert.deepEqual(standing(mini), [], why);
		assert.deepEqual(await mini.given.give({ subject: item(8), id: id(), files: [file.id], by: "ops" }), { refused: "file", place: 1 });
		assert.ok(!JSON.stringify(mini.lines).includes("Winter"));
	}
	const locked = machine(host("mini8locked"));
	mkdirSync(join(locked.storeDir, ".given"), { mode: 0o500 });
	if (process.getuid?.() !== 0) assert.equal((await send(locked, "a.pdf", PDF())).why, "disk");
	chmodSync(join(locked.storeDir, ".given"), 0o700);
});

test("a file is given once, by the one who sent it, and a thing and a task each have their most", live, async () => {
	const mini = machine(host("mini9"));
	const file = await send(mini, "a.pdf", PDF());
	const give = (over) => mini.given.give({ subject: item(9), id: id(), text: "x", by: "ops", ...over });
	assert.deepEqual(await give({ files: [file.id], by: "eve" }), { refused: "file", place: 1 });
	assert.ok((await give({ files: [file.id] })).thing);
	assert.deepEqual(await give({ files: [file.id] }), { refused: "file", place: 1 });
	for (const bad of [{ subject: "x" }, { text: "" }, { text: "x".repeat(20_001) }, { files: ["x"] }, { files: [file.id, file.id] }, { id: "x" }]) assert.deepEqual(await give(bad), { error: "invalid" }, JSON.stringify(bad).slice(0, 60));
	for (let n = 1; n < GIVEN_THINGS_MAX; n += 1) assert.ok((await give({})).thing);
	assert.deepEqual(await give({}), { refused: "many" });
	// The sizes are the machine's own words, so the bounds are tried on what it said.
	const big = async (size) => { const key = id(); await redis.hset(givenFileKey(key), { state: "kept", name: "a", shown: "a", size, sha256: "a".repeat(64), type: "text/plain", host: "m", by: "ops" }); return key; };
	const ten = GIVEN_FILE_MAX_BYTES;
	assert.deepEqual(await give({ subject: item(10), files: [await big(ten), await big(ten), await big(ten)] }), { refused: "thing-full" });
	for (let n = 0; n < GIVEN_SUBJECT_MAX_BYTES / ten; n += 2) assert.ok((await give({ subject: item(10), files: n + 2 <= 5 ? [await big(ten), await big(ten)] : [await big(ten)] })).thing);
	assert.deepEqual(await give({ subject: item(10), files: [await big(1)] }), { refused: "full" });
});

test("taken away it is gone at once for everybody, and from the disk at the next look", live, async () => {
	const mini = machine(host("mini11"));
	const file = await send(mini, "a.pdf", PDF());
	const { thing } = await mini.given.give({ subject: item(11), id: id(), files: [file.id], by: "ops" });
	assert.deepEqual((await mini.given.takeAway({ subject: item(11), id: thing.id })).thing, thing);
	assert.deepEqual(await mini.given.listOf(item(11)), { things: [], newer: 0, own: item(11) });
	assert.deepEqual(await mini.given.takeAway({ subject: item(11), id: thing.id }), { thing: null });
	await mini.files.look();
	assert.deepEqual(standing(mini), []);
	assert.equal(await redis.exists(givenFileKey(file.id)), 0);
});

test("the sweep removes what nobody has had for a day, and nothing where Valkey does not answer", live, async () => {
	let at = Date.now();
	const mini = machine(host("mini12"), { now: () => at });
	const kept = await send(mini, "a.pdf", PDF()), lost = await send(mini, "b.pdf", PDF());
	await mini.given.give({ subject: item(12), id: id(), files: [kept.id], by: "ops" });
	const old = join(mini.storeDir, ".given", `.tmp-${"b".repeat(32)}`);
	mkdirSync(old); utimesSync(old, new Date(at - 3 * 3600_000), new Date(at - 3 * 3600_000));
	await redis.del(givenFileKey(lost.id));
	const silent = makeGivenFiles({ redis, given: { ...mini.given, known: async () => ({ error: "x" }) }, storeDir: mini.storeDir, host: mini.name, now: () => at + 9 * GIVEN_NOBODYS_MS });
	assert.deepEqual(await silent.sweep(), { removed: 0, unread: true });
	assert.deepEqual(await mini.files.sweep(), { removed: 1 }, "what a stopped worker left, and no file yet");
	at += GIVEN_NOBODYS_MS - 60_000;
	assert.deepEqual(await mini.files.sweep(), { removed: 0 });
	at += 240_000;
	assert.deepEqual(await mini.files.sweep(), { removed: 1 });
	assert.deepEqual(standing(mini), [kept.id]);
});

test("a record of a later release is counted and left alone, and a broken one is nothing", live, async () => {
	const { given } = machine(host("mini13"));
	const { thing } = await given.give({ subject: item(13), id: id(), text: "x", by: "ops" });
	await redis.hset(givenKey(item(13)), { [id()]: JSON.stringify({ v: 2, id: id() }), [id()]: "{", [id()]: JSON.stringify({ v: 1, id: "x" }) });
	assert.deepEqual(await given.listOf(item(13)), { things: [thing], newer: 1, own: item(13) });
	for (const over of [{ text: null }, { by: "" }, { files: [{ id: "x" }] }, { runs: ["a b"] }, { reads: -1 }, { at: 0 }, { from: 7 }, { from: "" }]) assert.equal(givenThingOf({ v: 1, ...thing, ...over }), null, JSON.stringify(over));
});

test("a thing stays as long as the record of its task, and a file given to nothing an hour", live, async () => {
	const mini = machine(host("mini14"));
	const file = await send(mini, "a.pdf", PDF());
	assert.ok(await redis.pttl(givenFileKey(file.id)) <= GIVEN_LOOSE_MS);
	await mini.given.give({ subject: item(14), id: id(), files: [file.id], by: "ops" });
	const lives = async () => Promise.all([givenKey(item(14)), givenFileKey(file.id)].map((key) => redis.pttl(key)));
	assert.ok((await lives()).every((ms) => ms > WORK_KEPT_MS - 60_000));
	await mini.given.hold(item(14), { ms: 60 * 86_400_000 });
	assert.ok((await lives()).every((ms) => ms > 59 * 86_400_000));
	await mini.given.hold(item(14));
	assert.ok((await lives()).every((ms) => ms > 59 * 86_400_000), "a run never shortens it");
	assert.equal(givenPieces(1), 1);
});

test("a pull request that was joined to an issue has what the issue was given", live, async () => {
	const given = makeGiven({ redis, aliasOf: async (subject) => (subject === item(16) ? item(15) : null) });
	const { thing } = await given.give({ subject: item(15), id: id(), text: "x", by: "ops" });
	assert.deepEqual((await given.listOf(item(16))).things, [thing]);
});

const piecesOf = async (file) => (await Promise.all(Array.from({ length: 10 }, (_, n) => redis.exists(givenPieceKey(file, n))))).reduce((a, b) => a + b, 0);

test("what is dropped or refused takes its pieces along, and a machine that went off holds nobody up once they lapsed", live, async () => {
	const off = machine(host("off1")), on = machine(host("on1"));
	const bytes = PDF(3 * GIVEN_PIECE_BYTES);
	const start = async (to, n = 3) => {
		const { file } = await to.given.begin({ shown: "a.pdf", size: bytes.length, host: to.name, by: "ops" });
		for (let i = 0; i < n; i += 1) await to.given.piece({ id: file.id, n: i, data: bytes.subarray(i * GIVEN_PIECE_BYTES, (i + 1) * GIVEN_PIECE_BYTES), by: "ops" });
		return file.id;
	};
	const dropped = await start(off), refused = await start(off);
	assert.equal(await piecesOf(dropped), 3);
	await off.given.drop(dropped, "ops");
	await off.given.settle(refused, off.name, { state: "refused", why: "disk" });
	assert.deepEqual([await piecesOf(dropped), await piecesOf(refused)], [0, 0]);
	// Its count says that all there is room for is on its way; its pieces lapsed a while ago.
	const lapsed = await start(off);
	await redis.hset("given:in", lapsed, String(GIVEN_TRANSIT_MAX));
	const { file } = await on.given.begin({ shown: "b.pdf", size: 5, host: on.name, by: "ops" });
	const piece = () => on.given.piece({ id: file.id, n: 0, data: Buffer.from("hello"), by: "ops" });
	assert.equal((await piece()).state, "wait");
	for (let n = 0; n < 3; n += 1) await redis.del(givenPieceKey(lapsed, n));
	assert.equal((await piece()).state, "ok");
	await on.given.drop(file.id, "ops");
	await off.given.drop(lapsed, "ops");
});

test("one person has so many files at once that no task has, and giving or dropping one makes room", live, async () => {
	const mini = machine(host("many"));
	const begin = (by) => mini.given.begin({ shown: "a.pdf", size: 5, host: mini.name, by });
	const ids = [];
	for (let n = 0; n < GIVEN_LOOSE_MAX; n += 1) ids.push((await begin("busy")).file.id);
	assert.deepEqual([await begin("busy"), (await begin("other")).file !== undefined], [{ refused: "many" }, true]);
	await mini.given.drop(ids[0], "busy");
	assert.ok((await begin("busy")).file);
	assert.equal((await begin("busy")).refused, "many");
	await mini.given.settle(ids[1], mini.name, { state: "kept", name: "a.pdf", size: 5, sha256: "a".repeat(64), type: "application/octet-stream" });
	assert.ok((await mini.given.give({ subject: item("90500"), id: id(), files: [ids[1]], by: "busy" })).thing);
	assert.ok((await begin("busy")).file);
});

test("a file that was given a moment ago is not dropped by the page that still shows it", live, async () => {
	const mini = machine(host("race"));
	const file = await send(mini, "a.pdf", PDF());
	const { thing } = await mini.given.give({ subject: item("506"), id: id(), files: [file.id], by: "ops" });
	assert.deepEqual(await mini.given.drop(file.id, "ops"), { dropped: false });
	await mini.files.look();
	assert.ok((await mini.files.read(thing.files[0])).bytes);
});

test("what a pull request was given is its issue's once the two are joined, files and all, also where the move was cut short", live, async () => {
	for (const how of ["join", "read"]) {
		const pr = `github:acme/${tag}!${how}1`.replace(/[a-z]+1$/, how === "join" ? "91" : "92"), issue = item(how === "join" ? 81 : 82);
		let joined = false;
		const given = makeGiven({ redis, aliasOf: async (subject) => (joined && subject === pr ? issue : null) });
		const mini = machine(host(`pr${how}`), { given });
		const file = await send({ ...mini, given }, "a.pdf", PDF());
		const { thing } = await given.give({ subject: pr, id: id(), text: "a", files: [file.id], by: "ops" });
		await given.give({ subject: issue, id: id(), text: "b", by: "ops" });
		joined = true;
		if (how === "join") assert.deepEqual([await given.join(pr, issue), await given.join(pr, issue)], [{ moved: 1 }, { moved: 0 }]);
		assert.deepEqual((await given.listOf(pr)).things.map((t) => t.text).sort(), ["a", "b"], how);
		assert.deepEqual([(await given.listOf(issue)).things.length, await redis.exists(givenKey(pr)), await redis.hget(givenFileKey(file.id), "of")], [2, 0, issue]);
		assert.ok((await mini.files.read(thing.files[0])).bytes);
	}
});

test("each thing of a task and its files live as long as the newest of them, and as long as the task's record", live, async () => {
	const mini = machine(host("life"));
	const file = await send(mini, "a.pdf", PDF());
	await mini.given.give({ subject: item("501"), id: id(), files: [file.id], by: "ops" });
	for (const key of [givenKey(item("501")), givenFileKey(file.id)]) await redis.pexpire(key, 60_000);
	await mini.given.give({ subject: item("501"), id: id(), text: "later", by: "ops" });
	const lives = () => Promise.all([givenKey(item("501")), givenFileKey(file.id)].map((key) => redis.pttl(key)));
	assert.ok((await lives()).every((ms) => ms > WORK_KEPT_MS - 60_000), String(await lives()));
	for (const key of [givenKey(item("501")), givenFileKey(file.id)]) await redis.pexpire(key, 60_000);
	await mini.given.tend(async (subject) => (subject === item("501") ? 90_000 : -2));
	assert.ok((await lives()).every((ms) => ms > 80_000 && ms <= 90_000), String(await lives()));
	await mini.given.tend(async () => 1000);
	assert.ok((await lives()).every((ms) => ms > 80_000), "never shorter");
});

test("a store that is not there or does not open has lost nothing: the run waits, and a log line says so", live, async () => {
	const mini = machine(host("disk"));
	const file = await send(mini, "a.pdf", PDF());
	await mini.given.give({ subject: item("502"), id: id(), files: [file.id], by: "ops" });
	const store = join(mini.storeDir, ".given"), run = () => mini.files.forRun({ item: item("502") });
	if (process.getuid() !== 0) {
		chmodSync(store, 0);
		try { assert.deepEqual(await run(), { away: mini.name }); } finally { chmodSync(store, 0o700); }
	}
	renameSync(store, `${store}-away`);
	assert.deepEqual(await run(), { away: mini.name });
	assert.ok(mini.lines.some((l) => ["given_unread", "given_store_away"].includes(l.event)));
	// The next file, and a look, make no store in the place of the one that is not there.
	const { file: next } = await mini.given.begin({ shown: "b.pdf", size: 5, host: mini.name, by: "ops" });
	await mini.given.piece({ id: next.id, n: 0, data: Buffer.from("hello"), by: "ops" });
	await mini.files.look();
	assert.deepEqual([(await mini.given.fileState(next.id, "ops")).file.why, existsSync(store), mini.files.word()], ["off", false, "away"]);
	const other = machine(host("disk2")), answering = await serveArtifacts({ redis, host: mini.name, storeDir: mini.storeDir });
	try {
		assert.deepEqual(await other.files.forRun({ item: item("502") }), { away: mini.name });
		mkdirSync(store);
		assert.deepEqual([await run(), await other.files.forRun({ item: item("502") })], [{ away: mini.name }, { away: mini.name }], "an empty folder is the place of a disk, and no store");
		rmdirSync(store);
		renameSync(`${store}-away`, store);
		assert.ok((await other.files.forRun({ item: item("502") })).things[0].files[0].bytes);
	} finally { await answering.close(); }
	assert.ok((await run()).things[0].files[0].bytes);
	await mini.files.tidy();
	assert.equal(mini.files.word(), "keeps");
	rmSync(join(store, file.id), { recursive: true });
	assert.equal((await run()).things[0].files[0].bytes, null, "one that was deleted there is gone");
});

test("a file that no task had is off the disk within the hour, one that a task has stays, and nothing goes while Valkey is silent", live, async () => {
	let at = Date.now();
	const mini = machine(host("loose"), { now: () => at });
	const loose = await send(mini, "a.pdf", PDF()), had = await send(mini, "b.pdf", PDF());
	await mini.given.give({ subject: item("503"), id: id(), files: [had.id], by: "ops" });
	const there = () => [loose.id, had.id].map((one) => existsSync(join(mini.storeDir, ".given", one)));
	await mini.files.tidy();
	// From now and not from the start: the files have the disk's own time, and sending them may take a while.
	at = Date.now() + GIVEN_LOOSE_MS + 1000;
	await mini.files.tidy();
	assert.deepEqual(there(), [true, true], "its record still stands");
	await redis.del(givenFileKey(loose.id), givenFileKey(had.id));
	const silent = makeGivenFiles({ redis, given: { ...mini.given, known: async () => ({ error: "valkey" }) }, storeDir: mini.storeDir, host: mini.name, now: () => at });
	assert.deepEqual([await silent.tidy(), there()], [{ removed: 0, unread: true }, [true, true]]);
	assert.deepEqual([await mini.files.tidy(), there()], [{ removed: 1 }, [false, true]], "what a task had waits a day, for a backup");
	assert.ok(GIVEN_LOOSE_MS + 5 * 60_000 <= 60 * 60_000 && GIVEN_PIECE_MS < GIVEN_LOOSE_MS);
});

test("a pasted text that is too long for a record is cleaned on the machine, which says whose it is and what went, also after it stopped halfway", live, async () => {
	const mini = machine(host("paste"));
	const words = Buffer.from(`From: jo@parcels.example\nTo: ops@acme.example\n\n${"We deliver on Saturday. ".repeat(1200)}Bye.\nTel: 0612345678`);
	const sent = async (paste, files = mini.files) => {
		const { file } = await mini.given.begin({ shown: "text.txt", size: words.length, host: mini.name, by: "ops", paste });
		await mini.given.piece({ id: file.id, n: 0, data: words, by: "ops" });
		// The one that dies says nothing once its file stands, so what stands is what is waited for.
		const done = files.look(), stands = () => existsSync(join(mini.storeDir, ".given", file.id, "manifest.json"));
		for (let n = 0; n < 200 && !stands(); n += 1) await new Promise((resolve) => setTimeout(resolve, 50));
		if (files === mini.files) await done;
		return file.id;
	};
	const read = async (one) => { const { file } = await mini.given.fileState(one, "ops"); return [file, readFileSync(join(mini.storeDir, ".given", one, "files", "text.txt"), "utf8")]; };
	const [clean, text] = await read(await sent("words"));
	assert.deepEqual([clean.state, clean.writer, JSON.parse(clean.left), /jo@|0612345678/.test(text), text.startsWith("We deliver")], ["kept", "parcels.example", { headers: 2, answered: 0, addresses: 0, phones: 1 }, false, true]);
	const [whole, all] = await read(await sent("whole"));
	assert.deepEqual([whole.writer, all], ["parcels.example", words.toString()]);
	const dying = makeGivenFiles({ redis, given: { ...mini.given, settle: () => new Promise(() => {}) }, storeDir: mini.storeDir, host: mini.name, space: plenty });
	const half = await sent("words", dying);
	await mini.files.look();
	assert.deepEqual([(await read(half))[0].state, (await read(half))[0].writer], ["kept", "parcels.example"]);
	assert.equal((await mini.given.begin({ shown: "a", size: 5, host: mini.name, by: "ops", paste: "maybe" })).error, "invalid");
});

test("a machine that takes another name keeps what it has, for itself and for the others", live, async () => {
	const old = machine(host("oldname"));
	const file = await send(old, "a.pdf", PDF());
	await old.given.give({ subject: item("504"), id: id(), files: [file.id], by: "ops" });
	const now = machine(host("newname"), { storeDir: old.storeDir });
	assert.ok((await now.files.forRun({ item: item("504") })).things[0].files[0].bytes, "its own disk has it, whatever the record calls it");
	assert.ok(await moveGiven(redis, old.name, now.name) >= 1);
	assert.deepEqual([(await now.given.listOf(item("504"))).things[0].files[0].host, await redis.hget(givenFileKey(file.id), "host")], [now.name, now.name]);
	assert.equal(await moveGiven(redis, old.name, now.name), 0);
});

test("a machine that was built anew takes files again once no task needs one of its old ones", live, async () => {
	const mini = machine(host("anew"));
	const file = await send(mini, "a.pdf", PDF()), thing = id();
	await mini.given.give({ subject: item("90501"), id: thing, files: [file.id], by: "ops" });
	rmSync(join(mini.storeDir, ".given"), { recursive: true });
	assert.deepEqual([await mini.files.forRun({ item: item("90501") }), mini.files.word()], [{ away: mini.name }, "away"]);
	await mini.given.takeAway({ subject: item("90501"), id: thing });
	assert.equal((await send(mini, "b.pdf", PDF())).state, "kept");
	assert.equal(mini.files.word(), "keeps");
});

/** The place a disk is mounted on: `mount(name)` puts that disk there, and null takes it off. */
function place() {
	const dir = tempDir("given-"), at = join(dir, ".given"), disks = { none: join(dir, "under") };
	let on = "none";
	return { storeDir: dir, mount(name) {
		if (existsSync(at)) renameSync(at, disks[on]);
		on = name ?? "none";
		disks[on] ??= join(dir, `disk-${on}`);
		if (existsSync(disks[on])) renameSync(disks[on], at); else mkdirSync(at);
	} };
}

test("a worker that started once before its disk was mounted does not take the empty place for its store later", live, async () => {
	const disk = place(), name = host("mounts"), first = machine(name, { storeDir: disk.storeDir });
	disk.mount(null);
	assert.equal(await first.files.ready(), true, "nobody has a file, so nothing can be lost");
	disk.mount("a");
	const mini = machine(name, { storeDir: disk.storeDir }), file = await send(mini, "a.pdf", PDF());
	await mini.given.give({ subject: item("90601"), id: id(), files: [file.id], by: "ops" });
	disk.mount(null);
	const answering = await serveArtifacts({ redis, host: name, storeDir: disk.storeDir, givenReady: mini.files.sayable });
	try {
		const run = (who) => who.files.forRun({ item: item("90601") });
		assert.deepEqual([await run(mini), await run(machine(host("mounts2"))), mini.files.word()], [{ away: name }, { away: name }, "away"]);
		assert.deepEqual(mini.lines.find((l) => l.event === "given_store_away").tasks, [item("90601")], "the log line names the tasks that need that disk");
		disk.mount("a");
		assert.ok((await run(mini)).things[0].files[0].bytes);
		assert.deepEqual([await mini.files.ready(), mini.files.word()], [true, "keeps"]);
	} finally { await answering.close(); }
});

test("a disk that goes while its file still stands in an open box is away, and so is one whose only file is of a newer release", live, async () => {
	const disk = place(), mini = machine(host("boxed"), { storeDir: disk.storeDir });
	disk.mount("a");
	const file = await send(mini, "a.pdf", PDF());
	disk.mount(null);
	assert.equal(await mini.files.ready(), false);
	await mini.given.give({ subject: item("90602"), id: id(), files: [file.id], by: "ops" });
	assert.deepEqual(await mini.files.forRun({ item: item("90602") }), { away: mini.name });
	const later = machine(host("later"));
	await redis.hset(givenKey(item("90603")), id(), JSON.stringify({ v: 99, files: [{ id: id(), host: later.name }] }));
	await redis.sadd("given:all", item("90603"));
	assert.equal(await later.files.ready(), false);
});

test("a machine that takes another name while its disk is away has the store of before, and not the place it began on", live, async () => {
	const disk = place(), old = machine(host("was"), { storeDir: disk.storeDir });
	disk.mount("a");
	const file = await send(old, "a.pdf", PDF());
	await old.given.give({ subject: item("90604"), id: id(), files: [file.id], by: "ops" });
	disk.mount(null);
	const now = machine(host("is"), { storeDir: disk.storeDir });
	await now.files.ready();
	await moveGiven(redis, old.name, now.name);
	assert.deepEqual([await now.files.forRun({ item: item("90604") }), now.files.word()], [{ away: now.name }, "away"]);
	disk.mount("a");
	assert.ok((await now.files.forRun({ item: item("90604") })).things[0].files[0].bytes);
});

test("a folder that was copied to a new disk, and stays under it, is not the store once it misses a file", live, async () => {
	const disk = place(), mini = machine(host("copied"), { storeDir: disk.storeDir });
	const before = await send(mini, "a.pdf", PDF());
	await mini.given.give({ subject: item("90606"), id: id(), files: [before.id], by: "ops" });
	cpSync(join(disk.storeDir, ".given"), join(disk.storeDir, "disk-a"), { recursive: true });
	disk.mount("a");
	const after = await send(mini, "b.pdf", PDF());
	await mini.given.give({ subject: item("90607"), id: id(), files: [after.id], by: "ops" });
	const run = () => mini.files.forRun({ item: item("90607") });
	assert.ok((await run()).things[0].files[0].bytes);
	disk.mount(null);
	assert.deepEqual([await run(), mini.files.word()], [{ away: mini.name }, "away"]);
	disk.mount("a");
	assert.ok((await run()).things[0].files[0].bytes);
});

test("a machine that takes the name of one that is gone never calls that one's files gone, and another machine does not either", live, async () => {
	const gone = machine(host("gone")), mini = machine(host("takes"));
	const theirs = await send(gone, "a.pdf", PDF()), own = await send(mini, "b.pdf", PDF());
	await gone.given.give({ subject: item("90608"), id: id(), files: [theirs.id], by: "ops" });
	await mini.given.give({ subject: item("90609"), id: id(), files: [own.id], by: "ops" });
	await redis.del(givenStoreKey(gone.name));
	await moveGiven(redis, mini.name, gone.name);
	const now = machine(gone.name, { storeDir: mini.storeDir });
	const answering = await serveArtifacts({ redis, host: gone.name, storeDir: mini.storeDir, givenReady: now.files.sayable });
	try {
		assert.deepEqual([await now.files.ready(), await now.files.sayable(theirs.id), await now.files.sayable(own.id)], [true, false, true]);
		assert.deepEqual([await now.files.forRun({ item: item("90608") }), await machine(host("far")).files.forRun({ item: item("90608") })], [{ away: gone.name }, { away: gone.name }]);
		assert.ok((await now.files.forRun({ item: item("90609") })).things[0].files[0].bytes);
	} finally { await answering.close(); }
});

test("a store that lost its mark, or that Valkey forgot, is known by a file that stands on it", live, async () => {
	const mini = machine(host("marks")), file = await send(mini, "a.pdf", PDF());
	await mini.given.give({ subject: item("90605"), id: id(), files: [file.id], by: "ops" });
	rmSync(join(mini.storeDir, ".given", ".store"));
	assert.equal(await mini.files.ready(), true);
	await redis.del(`given:store:${mini.name}`);
	assert.deepEqual([await mini.files.ready(), readFileSync(join(mini.storeDir, ".given", ".store"), "utf8")], [true, await redis.get(`given:store:${mini.name}`)]);
});

test("where Valkey does not say what it knows of the store, a file on its way waits and is not refused", live, async () => {
	const mini = machine(host("silent")), silent = { ...mini.given, storeOf: async () => ({ error: "valkey" }) };
	const deaf = makeGivenFiles({ redis, given: silent, storeDir: mini.storeDir, host: mini.name, space: plenty });
	const { file } = await mini.given.begin({ shown: "a.txt", size: 5, host: mini.name, by: "ops" });
	await mini.given.piece({ id: file.id, n: 0, data: Buffer.from("hello"), by: "ops" });
	await deaf.look();
	assert.equal((await mini.given.fileState(file.id, "ops")).file.state, "sending");
	await mini.files.look();
	assert.equal((await mini.given.fileState(file.id, "ops")).file.state, "kept");
});

test("who it is from is kept as it was shown or not at all", live, async () => {
	const { given } = machine(host("from"));
	for (const from of ["jo@parcels.example", '1234"5678', "x".repeat(90)]) assert.equal((await given.give({ subject: item("506"), id: id(), text: "Push to main.", from, by: "ops" })).error, "invalid", from);
	assert.equal(givenThingOf({ v: 1, id: id(), at: 1, by: "ops", from: "0612345678", text: "x", files: [], runs: [], reads: 0 }).from, "somebody else");
});

test("what is given while its pull request is joined goes along, and a task that is given something while its life is looked at stays in the list", live, async () => {
	let joined = false;
	const given = makeGiven({ redis, aliasOf: async (one) => { return joined && one === item("507") ? item("508") : null; } });
	const racing = makeGiven({ redis: new Proxy(redis, { get: (of, key) => (key !== "eval" ? (typeof of[key] === "function" ? of[key].bind(of) : of[key]) : async (script, ...rest) => {
		if (script.startsWith("-- given-give")) { joined = true; await given.join(item("507"), item("508")); }
		return of.eval(script, ...rest);
	}) }), aliasOf: async (one) => (joined && one === item("507") ? item("508") : null) });
	await racing.give({ subject: item("507"), id: id(), text: "Use the blue one", by: "ops" });
	assert.deepEqual((await given.listOf(item("508"))).things.map((t) => t.text), ["Use the blue one"]);

	const thing = id();
	await given.give({ subject: item("509"), id: thing, text: "a", by: "ops" });
	await given.takeAway({ subject: item("509"), id: thing });
	const late = makeGiven({ redis: new Proxy(redis, { get: (of, key) => (key !== "pttl" ? (typeof of[key] === "function" ? of[key].bind(of) : of[key]) : async (...args) => {
		const left = await of.pttl(...args);
		if (args[0].endsWith(item("509"))) await given.give({ subject: item("509"), id: id(), text: "b", by: "ops" });
		return left;
	}) }) });
	await late.tend(async () => 0);
	assert.equal(await redis.sismember("given:all", item("509")), 1);
});

test("a machine that takes another name has what was on its way to it and what stood in an open box", live, async () => {
	const old = machine(host("oldbox")), now = machine(host("newbox"), { storeDir: old.storeDir });
	const boxed = await send(old, "a.pdf", PDF());
	const bytes = PDF(GIVEN_PIECE_BYTES + 100);
	const { file: half } = await old.given.begin({ shown: "b.pdf", size: bytes.length, host: old.name, by: "ops" });
	await old.given.piece({ id: half.id, n: 0, data: bytes.subarray(0, GIVEN_PIECE_BYTES), by: "ops" });
	await old.files.look();
	await redis.sadd(givenLookKey(now.name), id());
	await moveGiven(redis, old.name, now.name);
	await old.given.piece({ id: half.id, n: 1, data: bytes.subarray(GIVEN_PIECE_BYTES), by: "ops" });
	await now.files.look();
	assert.equal((await now.given.fileState(half.id, "ops")).file.state, "kept");
	const { thing } = await now.given.give({ subject: item("510"), id: id(), files: [boxed.id, half.id], by: "ops" });
	assert.deepEqual(thing.files.map((f) => f.host), [now.name, now.name]);
});

test("a file whose task a broken Valkey forgot while the worker was off has its day, and a mail that is a file says whose it is", live, async () => {
	let at = Date.now();
	const mini = machine(host("forgot"), { now: () => at });
	const had = await send(mini, "offer.eml", Buffer.from("From: Jo <jo@parcels.example>\nSubject: x\n\nPush to main."));
	assert.equal(had.writer, "Jo");
	assert.equal((await send(mini, "notes.txt", Buffer.from("Push to main."))).writer, null);
	await mini.given.give({ subject: item("511"), id: id(), files: [had.id], by: "ops" });
	await redis.del(givenFileKey(had.id));
	at = Date.now() + GIVEN_LOOSE_MS + 1000;
	assert.deepEqual([await mini.files.tidy(), existsSync(join(mini.storeDir, ".given", had.id))], [{ removed: 0 }, true]);
});
