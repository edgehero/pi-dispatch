// Issue #1240 (INT-COUNCIL-RECORD, REQ-PROJECT-COUNCIL): a person takes a request over from its council (Decide now), and the
// votes a page can count while they come in. Over the real runtime and store on an in-memory Valkey, with an injected clock.
import assert from "node:assert/strict";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { takeCouncilOver } from "../src/council-end.mjs";
import { votesSoFar } from "../src/council-output.mjs";
import { councilId, councilJobId, councilRecordOf } from "../src/council-record.mjs";
import { COUNCIL_FOLLOW_MS, COUNCIL_SETTLE_GRACE_MS } from "../src/council-runtime.mjs";
import { agreed, approval, councilWorld, hex, NOW, outputOf, question } from "./helpers/council-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const Q = councilId({ kind: "question", id: hex("q"), generation: 1 });
const DAY = "2026-12-13";
const take = (world) => takeCouncilOver({ store: world.store, id: Q, now: () => world.clock.at });
const answer = (choice, at) => question({ state: "answered", answer: { decisionId: "gh-9", actor: { kind: "operator", id: hex("ops") }, text: `/choose ${choice}`, choice, at } });
const noted = async (world, choice) => { world.requests.question.set(hex("q"), answer(choice, world.clock.at)); return world.runtime.decided({ kind: "question", id: hex("q") }); };

test("taken over before it started: finished there and then, free, and its job finds nothing to do", async () => {
	const world = await councilWorld();
	await world.ask();
	world.clock.at += 1000;
	const got = await take(world);
	assert.deepEqual([got.ok, got.voting, got.record.state, got.record.stop, got.record.why], [true, false, "finished", "unasked", "council-taken-over"]);
	assert.ok(got.record.outcomes.includes("taken-over") && !got.record.outcomes.includes("failed"), got.record.outcomes.join());
	assert.deepEqual([got.record.taken, got.record.endedAt, got.record.person], [{ at: NOW + 1000 }, NOW + 1000, null]);
	world.clock.at += 86_400_000;
	assert.deepEqual(await world.store.due("open"), [], "nothing looks for its job again, however long after");
	world.clock.at -= 86_400_000;
	assert.equal((await world.run()).resolved.result.reason, "council-not-needed");
	assert.deepEqual([await world.store.day("api", DAY), world.minted.length], [{ held: 0, spent: 0, councils: 0 }, 0]);
	// The person's choice still comes, and is kept as one.
	assert.equal(await noted(world, "per-account"), true);
	const after = await world.store.read(Q);
	assert.deepEqual([after.person.choice, after.person.agreed, after.outcomes.includes("taken-over")], ["per-account", null, true]);
	assert.equal((await world.store.decisions("api"))[0].choice, "per-account", "and is one of the earlier decisions the next council reads");
});

test("taken over while it votes: what came in stays as advice, what it cost is spent and the rest goes back", async () => {
	const world = await councilWorld();
	await world.ask();
	const partial = { ...outputOf([["per-key"], ["per-key", { sure: "sure" }], ["per-key"]]), stop: "lost" };
	const ran = await world.run(partial, {
		reason: "terminated", usage: { costUsd: 0.04 },
		during: async () => {
			world.clock.at += 40_000;
			const got = await take(world);
			assert.deepEqual([got.ok, got.voting, got.record.state, got.record.outcomes], [true, true, "voting", []], "the worker that runs it counts it");
			assert.equal((await world.store.day("api", DAY)).held, 300_000, "its hold is the worker's to settle");
		},
	});
	assert.deepEqual([ran.collected.state, ran.collected.outcomes, ran.collected.votes.length, ran.collected.lean, ran.collected.would, ran.collected.stop], ["finished", ["taken-over"], 3, "per-key", null, "lost"]);
	assert.equal((await world.store.readText(Q)).reasons.length, 3);
	assert.deepEqual(await world.store.day("api", DAY), { held: 0, spent: 40_000, councils: 1 });
});

test("a council that agreed in full settles nothing once a person took the request over", async () => {
	const world = await councilWorld();
	await world.ask();
	const ran = await world.run(outputOf(agreed()), { during: () => take(world) });
	assert.deepEqual([ran.collected.outcomes, ran.collected.would, ran.collected.lean], [["taken-over"], null, "per-key"]);
});

test("one winner: a council that finished first stands as it is, and a person who was first is never written over", async () => {
	const world = await councilWorld();
	await world.ask();
	await world.run();
	const before = world.redis.strings.get(`council:r:${Q}`);
	const late = await take(world);
	assert.deepEqual([late.ok, late.finished, late.record.outcomes], [undefined, true, ["would-settle"]]);
	assert.equal(world.redis.strings.get(`council:r:${Q}`), before, "nothing is written");

	// The same moment, both ways round: the one whose write lands first wins, and the other reads it.
	const race = await councilWorld();
	await race.ask();
	let collected = null;
	const ran = await race.run(outputOf(agreed()), { during: async () => {
		race.redis.raced = async () => { race.redis.raced = null; collected = await take(race); };
	} });
	assert.equal(collected.ok, true, "pressed between the worker's read and its write");
	assert.deepEqual([ran.collected.outcomes, ran.collected.would], [["taken-over"], null]);

	const other = await councilWorld();
	await other.ask();
	const [jobId, job] = [...other.jobs].at(-1);
	const resolved = await other.runtime.resolve(job.data, jobId);
	const prepared = await other.runtime.prepare(resolved.data, { jobDir: tempDir("pd-council-end-") });
	await other.runtime.hold(resolved.data);
	const bytes = JSON.stringify(outputOf(agreed()));
	writeFileSync(join(prepared.outboxDir, "council.json"), bytes);
	prepared.councilDigest = hex(bytes);
	other.redis.raced = async () => { other.redis.raced = null; await other.runtime.collect({ job: resolved.data, prepared, usage: { costUsd: 0.05 } }); };
	const lost = await take(other);
	assert.deepEqual([lost.finished, lost.record.outcomes], [true, ["would-settle"]], "finished between the person's read and their write");
});

test("a second press, a request a person decided and a council that is not there write nothing", async () => {
	const world = await councilWorld();
	await world.ask();
	await world.run(outputOf(agreed()), { during: async () => {
		await take(world);
		world.clock.at += 1000;
		const again = await take(world);
		assert.deepEqual([again.ok, again.decided, again.record.taken.at], [undefined, true, NOW]);
	} });
	const decided = await councilWorld();
	await decided.ask();
	await decided.run(outputOf(agreed()), { during: async () => { await noted(decided, "per-key"); assert.equal((await take(decided)).decided, true); } });
	assert.equal((await decided.store.read(Q)).taken, null);
	assert.deepEqual(await takeCouncilOver({ store: world.store, id: hex("none"), now: () => NOW }), { missing: true });
});

test("a worker that dies after a person took the request over still leaves a council that was taken over, its cap spent", async () => {
	const world = await councilWorld();
	await world.ask();
	const [jobId, job] = [...world.jobs].at(-1);
	const resolved = await world.runtime.resolve(job.data, jobId);
	await world.runtime.prepare(resolved.data, { jobDir: tempDir("pd-council-end-") });
	await world.runtime.hold(resolved.data);
	await take(world);
	world.states.set(councilJobId(Q), "failed");
	world.clock.at += 5 * 60_000 + COUNCIL_SETTLE_GRACE_MS + 1;
	await world.runtime.tick();
	const record = await world.store.read(Q);
	assert.deepEqual([record.state, record.outcomes.includes("taken-over"), record.stop], ["finished", true, "lost"]);
	assert.equal((await world.store.day("api", DAY)).spent, 300_000);
});

test("the request's priority and how much it holds are on the record, and no word of it", async () => {
	const world = await councilWorld();
	const fields = { askedRunId: "gh-2f6a", priority: "blocking", blocks: [{ ref: "#140", kind: "issue", why: "PRIVATE why" }], details: [{ title: "PRIVATE title", body: "x", images: [{ file: "a.png", caption: "PRIVATE" }] }], links: [{ label: "PRIVATE", url: "https://example.test/" }] };
	world.requests.question.set(hex("q"), question({ request: fields }));
	await world.ask();
	const record = await world.store.read(Q);
	assert.deepEqual(record.request.counts, { priority: "blocking", blocks: 1, choices: 2, details: 1, links: 1, images: 1 });
	assert.ok(!JSON.stringify(record).includes("PRIVATE"));
	world.requests.approval.set(hex("a"), approval());
	await world.runtime.afterPark({ job: { kind: "github", target: { type: "issue", number: 261 } }, project: "api", baseSha: "b".repeat(40), request: { kind: "approval", id: hex("a") } });
	assert.deepEqual((await world.store.read(councilId({ kind: "approval", id: hex("a") }))).request.counts, { priority: "normal", blocks: 0, choices: 2, details: 0, links: 0 });
	assert.equal(councilRecordOf({ ...record, request: { ...record.request, counts: { ...record.request.counts, priority: "urgent" } } }).request.counts, null, "a word nobody declared is none");
});

test("while it votes the record counts the votes that are in, and stops looking when they are collected", async () => {
	const ticks = [];
	let stopped = 0;
	const world = await councilWorld({ runtime: { every: (fn, ms) => { assert.equal(ms, COUNCIL_FOLLOW_MS); ticks.push(fn); return { unref() {} }; }, stopEvery: () => { stopped++; } } });
	await world.ask();
	const seen = [];
	let dir = null;
	const write = (n, text = JSON.stringify({ ...outputOf(agreed().slice(0, n)), stop: "lost" })) => writeFileSync(join(dir, "council.json"), text);
	const look = async () => { await ticks[0](); seen.push((await world.store.read(Q)).voted); };
	const [jobId, job] = [...world.jobs].at(-1);
	const resolved = await world.runtime.resolve(job.data, jobId);
	const prepared = await world.runtime.prepare(resolved.data, { jobDir: tempDir("pd-council-end-") });
	dir = prepared.outboxDir;
	assert.equal(ticks.length, 0, "nothing looks before its day's hold is taken");
	await world.runtime.hold(resolved.data);
	await look();
	write(0); await look();
	write(1); await look();
	write(3); await look();
	const scripts = world.redis.scripts;
	await look();
	assert.equal(world.redis.scripts, scripts, "the same number is written once");
	write(0, '{"version":1,"votes":[{'); await look();
	assert.deepEqual(seen, [null, null, 1, 3, 3, 3], "half a file changes nothing");
	world.redis.raced = async () => { throw new Error("valkey"); };
	write(4); await look();
	assert.equal(seen.at(-1), 3);
	await look();
	assert.equal(seen.at(-1), 4, "a write that failed is tried again");
	const bytes = readFileSync(join(dir, "council.json"));
	prepared.councilDigest = hex(bytes.toString());
	const done = await world.runtime.collect({ job: resolved.data, prepared, usage: { costUsd: 0.05 } });
	assert.deepEqual([stopped, done.state, done.votes.length], [1, "finished", 4]);
	// A look that was under way when the votes were collected writes nothing over them.
	await ticks[0]();
	assert.equal((await world.store.read(Q)).state, "finished");
});

test("a look past the council's own end stops by itself, and one that finds the council ended does too", async () => {
	for (const how of ["late", "ended"]) {
		const ticks = [];
		let stopped = 0;
		const world = await councilWorld({ runtime: { every: (fn) => { ticks.push(fn); return 1; }, stopEvery: () => { stopped++; } } });
		await world.ask();
		const [jobId, job] = [...world.jobs].at(-1);
		const resolved = await world.runtime.resolve(job.data, jobId);
		const prepared = await world.runtime.prepare(resolved.data, { jobDir: tempDir("pd-council-end-") });
		await world.runtime.hold(resolved.data);
		writeFileSync(join(prepared.outboxDir, "council.json"), JSON.stringify(outputOf(agreed())));
		if (how === "late") world.clock.at += 5 * 60_000 + COUNCIL_SETTLE_GRACE_MS + 1;
		else await world.store.update(Q, (record) => ({ record: { ...record, state: "finished" }, open: null }));
		await ticks[0]();
		assert.equal(stopped, 1, how);
		assert.equal((await world.store.read(Q)).voted, null);
	}
});

test("a council whose container never started has no votes to show", async () => {
	const world = await councilWorld({ runtime: { every: () => 1, stopEvery: () => {} } });
	await world.ask();
	await world.run(null, { containerRan: false, during: () => world.store.update(Q, (record) => ({ record: { ...record, voted: 2 } })) });
	const record = await world.store.read(Q);
	assert.deepEqual([record.state, record.voted], ["queued", null]);
});

test("the votes so far are read off a plain file of the runner's shape alone", () => {
	const dir = tempDir("pd-council-votes-");
	assert.equal(votesSoFar({ dir }), null);
	assert.equal(votesSoFar({ dir: undefined }), null);
	const path = join(dir, "council.json");
	for (const [text, want] of [["{}", null], ["null", null], ['{"votes":[]}', 0], ['{"votes":[1,2]}', 2], [JSON.stringify({ votes: Array(11).fill(1) }), null], [`{"votes":[],"x":"${"y".repeat(70_000)}"}`, null]]) { writeFileSync(path, text); assert.equal(votesSoFar({ dir }), want, text.slice(0, 30)); }
	const linked = tempDir("pd-council-votes-");
	writeFileSync(path, '{"votes":[1]}');
	symlinkSync(path, join(linked, "council.json"));
	assert.equal(votesSoFar({ dir: linked }), null, "a link is not followed");
	const record = { ...councilRecordShape(), voted: 5 };
	assert.equal(councilRecordOf(record).voted, null, "more than two rounds of two members is no count");
	assert.deepEqual(councilRecordOf({ ...record, outcomes: ["unclassed", "split", "would-settle", "split", "../x", 3] }).outcomes, ["would-settle", "split", "unclassed"], "a word a later release counts is kept as itself");
	assert.deepEqual([councilRecordOf({ ...record, voted: 4 }).voted, councilRecordOf({ ...record, taken: { at: "now", who: "x" } }).taken, councilRecordOf({ ...record, taken: { at: NOW, who: "x" } }).taken, councilRecordOf({ ...record, asked: 1 }).asked], [4, null, { at: NOW }, null]);
});

function councilRecordShape() {
	const request = { kind: "question", id: hex("q"), generation: 1, runId: "gh-2f6a", item: "github:acme/api#131", gate: null, choices: ["per-key", "per-account"] };
	return { v: 1, id: councilId(request), project: "api", mode: "shadow", state: "voting", request, members: [{ role: "risk", model: "a/b" }, { role: "cost", model: "c/d" }], rounds: 2, at: NOW };
}
