import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS } from "../src/knowledge.mjs";
import { makeKnowledgeNotes, NOTE_KEEP_MS, noteIdOf, NOTES_LIMITS, openNotesKey } from "../src/knowledge-notes.mjs";

// Issue #1317: the notes that wait for a person, against a real Valkey. Gated on VALKEY_TEST_URL (required in CI).
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("knowledge-notes.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";
const said = (n, over = {}) => { const note = { project: "notes-a", runId: `run-${n}`, repo: "github:acme/web", title: `Question ${n}?`, text: "npm test", sources: [], ...over }; return { id: noteIdOf(note), ...note }; };

async function bench(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const clear = async () => { for (const project of ["notes-a", "notes-b"]) for (const pattern of [`knowledge:note:${project}:*`, `knowledge:notes:${project}`, `knowledge:seen:${project}`]) { const keys = await redis.keys(pattern); if (keys.length > 0) await redis.del(...keys); } };
	await clear();
	t.after(async () => { await clear(); redis.disconnect(); });
	const clock = { now: Date.now() };
	return { redis, clock, notes: makeKnowledgeNotes({ redis, now: () => clock.now }) };
}

test("a note waits for a person in its own project alone, the newest first, and goes when one settles it", { skip }, async (t) => {
	const { notes, clock } = await bench(t);
	const [one, two] = [said(1), said(2)];
	assert.equal(await notes.keep(one), "kept");
	clock.now += 1000;
	assert.equal(await notes.keep(two), "kept");
	assert.deepEqual((await notes.open("notes-a")).notes.map((n) => [n.title, n.runId]), [["Question 2?", "run-2"], ["Question 1?", "run-1"]]);
	assert.deepEqual((await notes.open("notes-b")).notes, []);
	assert.equal(await notes.one("notes-b", one.id), null);
	assert.equal(await notes.settle("notes-b", one.id), false);
	assert.equal((await notes.one("notes-a", one.id)).text, "npm test");
	assert.equal(await notes.settle("notes-a", one.id), true);
	assert.equal(await notes.settle("notes-a", one.id), false, "once");
	assert.equal(await notes.one("notes-a", one.id), null);
	assert.deepEqual((await notes.open("notes-a")).notes.map((n) => n.title), ["Question 2?"]);
});

test("the same note is asked about once: not again while it is open, nor for 30 days after a person settled it", { skip }, async (t) => {
	const { notes, clock } = await bench(t);
	assert.equal(await notes.keep(said(1)), "kept");
	assert.equal(await notes.keep(said(1, { runId: "run-9" })), "known");
	await notes.settle("notes-a", said(1).id);
	clock.now += NOTE_KEEP_MS - DAY_MS;
	assert.equal(await notes.keep(said(1)), "known");
	clock.now += 2 * DAY_MS;
	assert.equal(await notes.keep(said(1)), "kept");
});

test("a project holds at most 100 open notes: the next is refused and none is put out, until one is settled or a month old", { skip }, async (t) => {
	const { notes, clock, redis } = await bench(t);
	for (let i = 0; i < NOTES_LIMITS.open; i++) assert.equal(await notes.keep(said(i)), "kept");
	assert.equal(await notes.keep(said("next")), "full");
	assert.equal((await notes.open("notes-a")).notes.length, NOTES_LIMITS.open);
	assert.equal(await notes.keep(said("b", { project: "notes-b" })), "kept", "another project's list is its own");
	await notes.settle("notes-a", said(5).id);
	assert.equal(await notes.keep(said("next")), "kept");
	const ttl = await redis.pttl(openNotesKey("notes-a"));
	assert.ok(ttl > 0 && ttl <= NOTE_KEEP_MS);
	clock.now += NOTE_KEEP_MS + 1;
	assert.deepEqual(await notes.open("notes-a"), { notes: [], unreadable: 0 });
	assert.equal(await notes.keep(said("later")), "kept");
});

test("a note this release does not read is counted, never dropped: it takes one of the 100, and one whose key went does not", { skip }, async (t) => {
	const { notes, redis } = await bench(t);
	for (let i = 0; i < NOTES_LIMITS.open; i++) assert.equal(await notes.keep(said(i)), "kept");
	const key = (i) => `knowledge:note:notes-a:${said(i).id}`;
	// As a later release might write it, and one that is broken.
	await redis.set(key(1), JSON.stringify({ ...said(1), v: 2 }), "KEEPTTL");
	await redis.set(key(2), "{", "KEEPTTL");
	const got = await notes.open("notes-a");
	assert.deepEqual([got.notes.length, got.unreadable], [NOTES_LIMITS.open - 2, 2]);
	assert.equal(await notes.keep(said("next")), "full", "the two still take their place");
	await redis.del(key(3));
	assert.deepEqual([(await notes.open("notes-a")).notes.length, (await notes.open("notes-a")).unreadable], [NOTES_LIMITS.open - 3, 2]);
});
