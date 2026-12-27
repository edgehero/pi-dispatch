import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRedisClient } from "../src/connection.mjs";
import { WEEK_KEPT, makeWeekCloser, makeWeekReader, makeWeekStore, weekKey } from "../src/week-store.mjs";
import { makeProgressStore, progressKeys } from "../src/progress-store.mjs";
import { weekAfter, weekOf } from "../src/week-record.mjs";
import { workAliasKey, workFactsKey } from "../src/work-record.mjs";
import { BY_HAND, FOLDER_ROWS, NOW, PROJECT, REF, REPO, ROWS, RULES, RUNS, WEEKS, ZONE, historyOf, issue, run, writeWeekWorld } from "./helpers/week-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the week's tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const project = { id: PROJECT, members: [`github:${REPO}`], taskKinds: RULES };

async function world(t, week = 2) {
	const redis = makeRedisClient(url, {});
	// No file starts a console on 11: a console says its own time zone, which is the week's (`week:zone`).
	await redis.select(11);
	const clear = await writeWeekWorld(redis, week);
	t.after(async () => { await clear(); if (w.keys.length > 0) await redis.del(...w.keys); redis.disconnect(); });
	const w = { redis, keys: [], clock: NOW, logs: [], reads: 0, records: historyOf(), projects: [project], store: makeWeekStore({ redis }) };
	w.closer = (more = {}) => makeWeekCloser({
		reader: makeWeekReader({ redis, logsDir: "/nowhere", localHost: "mini1", now: () => w.clock, automations: () => ROWS, liveHosts: async () => new Set(["mini1"]), readRecords: async (...a) => { w.reads += 1; return w.records(...a); }, folder: { rows: async () => FOLDER_ROWS } }),
		projects: () => w.projects, zone: ZONE, now: () => w.clock, log: (event, fields) => w.logs.push({ event, ...fields }), ...more,
	});
	return w;
}
const shown = (r) => ({ finished: r.finished, paid: r.paid.micros, plan: r.plan.micros, runs: r.runs });

test("issue #1572: two workers close the weeks that are over once, and they are the count by hand", { skip }, async (t) => {
	const w = await world(t);
	const [a, b] = [w.closer(), w.closer()];
	await Promise.all([a.tick(), b.tick()]);
	const kept = await w.store.read(PROJECT, WEEKS);
	// #1 is another pull request's by now, so its first week no longer shows it: that week was not closed in its time here.
	assert.deepEqual(kept.slice(1).map(shown), BY_HAND.slice(1).map((h, i) => (i === 1 ? { ...h, finished: { ...h.finished, product: 2 } } : h)));
	assert.equal(w.logs.filter((l) => l.event === "weeks_closed").length, 1, "one worker did");
	const reads = w.reads;
	await a.tick();
	assert.equal(w.reads, reads, "with every week closed, the run history is not read again");
	w.records = historyOf([]);
	await w.redis.del("week:claim");
	await b.tick();
	assert.deepEqual(await w.store.read(PROJECT, WEEKS), kept, "a closed week is never written again");
});

test("issue #1572: closed in its own time, #1's second pull request counts in no later week", { skip }, async (t) => {
	const w = await world(t, 0);
	w.clock = Date.parse("2026-10-18T22:59:00Z");
	await w.closer().tick();
	assert.deepEqual(await w.store.read(PROJECT, [WEEKS[0]]), [null], "an hour is left for the last merges to be seen");
	w.clock = Date.parse("2026-10-18T23:01:00Z");
	await w.closer().tick();
	assert.deepEqual(shown((await w.store.read(PROJECT, [WEEKS[0]]))[0]), BY_HAND[0]);
	const clear = await writeWeekWorld(w.redis, 2);
	w.clock = NOW;
	await w.closer().tick();
	assert.deepEqual((await w.store.read(PROJECT, WEEKS)).map(shown), BY_HAND);
	await clear();
});

test("issue #1572: a merge no look has seen yet holds its week open for a day at most, and one that is seen in time is counted", { skip }, async (t) => {
	const nine = (more) => JSON.stringify(issue(9, { lastRunAt: Date.parse("2026-10-17T08:00:00Z"), ...more }));
	for (const seen of [true, false]) {
		const w = await world(t, 0);
		await w.redis.set(workFactsKey(REF(9)), nine({ lookedAt: Date.parse("2026-10-17T09:00:00Z") }), "PX", 600_000);
		w.clock = Date.parse("2026-10-18T23:01:00Z");
		const closer = w.closer();
		await closer.tick();
		assert.deepEqual(await w.store.read(PROJECT, [WEEKS[0]]), [null], "its machine was off: nobody says yet what became of #9");
		if (seen) await w.redis.set(workFactsKey(REF(9)), nine({ itemState: "closed", closedAt: Date.parse("2026-10-18T20:00:00Z"), pr: { number: 109, state: "merged", closedAt: Date.parse("2026-10-18T20:00:00Z") }, lookedAt: Date.parse("2026-10-19T06:00:00Z") }), "PX", 600_000);
		w.clock = Date.parse(seen ? "2026-10-19T06:10:00Z" : "2026-10-19T22:01:00Z");
		await w.redis.del("week:claim");
		await closer.tick();
		const [first] = await w.store.read(PROJECT, [WEEKS[0]]);
		assert.deepEqual([first.finished.product, first.short], seen ? [3, []] : [2, ["tasks-unread"]], seen ? "in its own week" : "and it never waits for ever");
		await w.redis.del(weekKey(PROJECT));
	}
	// Back after a day and a half: the looks get an hour of this worker's own, and a machine that was off for longer than a week does not hold it.
	const w = await world(t, 0);
	await w.redis.set(workFactsKey(REF(9)), nine({ lookedAt: Date.parse("2026-10-17T09:00:00Z") }), "PX", 600_000);
	const shownAt = async (closer, iso) => { w.clock = Date.parse(iso); await w.redis.del("week:claim"); await closer.tick(); return (await w.store.read(PROJECT, [WEEKS[0]]))[0]?.short ?? null; };
	w.clock = Date.parse("2026-10-20T07:00:00Z");
	const back = w.closer();
	assert.deepEqual([await shownAt(back, "2026-10-20T07:00:01Z"), await shownAt(back, "2026-10-20T08:00:01Z")], [null, ["tasks-unread"]]);
	await w.redis.del(weekKey(PROJECT));
	w.clock = Date.parse("2026-10-25T23:30:00Z");
	assert.deepEqual(await shownAt(w.closer(), "2026-10-25T23:30:01Z"), ["tasks-unread"]);
});

test("issue #1572: a pull request's runs are its issue's task by the alias kept of it, and a task of half a year ago counts no second time", { skip }, async (t) => {
	const w = await world(t, 0);
	await w.redis.set(workAliasKey(REF(101)), REF(1), "PX", 600_000);
	t.after(() => w.redis.del(workAliasKey(REF(101)), weekKey(PROJECT)).catch(() => {}));
	w.records = historyOf([run(101, "2026-10-13T09:30:00Z", 0.25)]);
	w.clock = Date.parse("2026-10-18T23:01:00Z");
	const old = weekAfter(WEEKS[0], -26);
	await w.closer().tick();
	const [first] = await w.store.read(PROJECT, [WEEKS[0]]);
	assert.deepEqual(first.tasks.map((x) => x.ref).filter((ref) => !ref.startsWith("local:")), [REF(1)]);
	await w.redis.del(weekKey(PROJECT), "week:claim");
	await w.store.keep(PROJECT, old, { ...first, week: old });
	await w.closer().tick();
	assert.deepEqual((await w.store.read(PROJECT, [WEEKS[0]]))[0].tasks.filter((x) => x.ref === REF(1)), []);
});

test("issue #1668: a week of a project with parts closes with their states, its repair, what a person was asked and its picture; one from before them has none", { skip }, async (t) => {
	const w = await world(t);
	const progress = makeProgressStore({ redis: w.redis, now: () => w.clock });
	const keys = [progressKeys.part(PROJECT, "sign-in"), progressKeys.part(PROJECT, "docs"), progressKeys.asked(PROJECT), progressKeys.repair(PROJECT), progressKeys.pictures(PROJECT)];
	w.keys.push(...keys);
	await w.redis.del(...keys);
	w.projects = [{ ...project, progress: { parts: [{ id: "sign-in", name: "Sign in", label: "Feature" }, { id: "docs", name: "Docs", label: "docs" }], repair: ["bug"] } }];
	const [, second, third] = WEEKS.map((week) => weekOf(week, ZONE));
	const note = (part, at, fact) => { const was = w.clock; w.clock = at; return progress.note(PROJECT, part, { at, ...fact }).finally(() => { w.clock = was; }); };
	await note("sign-in", second.fromMs + 1000, { k: "work", word: "building" });
	await note("docs", second.fromMs + 1000, { k: "work", word: "planned" });
	await note("sign-in", second.fromMs + 2000, { k: "passed", sha: "a".repeat(40), run: "main-1" });
	await note("sign-in", third.fromMs + 5000, { k: "failed", sha: "b".repeat(40), run: "main-2", line: "the page stays empty" });
	await progress.asked(PROJECT, "q1", third.fromMs + 10);
	await progress.asked(PROJECT, "q2", third.toMs - 1);
	await progress.asked(PROJECT, "q3", third.toMs);
	await progress.repairs(PROJECT, REF(8), third.fromMs + 20);
	await progress.keepPicture(PROJECT, third.week, { host: "mini1", name: "screen.png", type: "image/png", size: 9, sha256: "c".repeat(64), at: third.fromMs + 30, what: "main" });
	await w.closer().tick();
	const [a, b, c] = await w.store.read(PROJECT, WEEKS);
	assert.equal(a.progress, undefined, "nobody had named them yet: not known, never Not started");
	assert.deepEqual(b.progress.parts.map((p) => [p.id, p.name, p.state]), [["sign-in", "Sign in", "works"], ["docs", "Docs", "planned"]]);
	assert.deepEqual(c.progress.parts.map((p) => [p.state, p.done, p.broke?.line]), [["broke", 2, "the page stays empty"], ["planned", 0, undefined]]);
	assert.deepEqual([c.progress.asked, c.progress.picture.name, c.finished.product, c.progress.repair], [2, "screen.png", 2, { product: 1, none: 0 }], "the task that a failed test opened is repair, whatever its label");
	// #1 is another pull request's by now, as in the first test of this file.
	assert.deepEqual([b, c].map((r) => r.finished), [BY_HAND[1].finished, { ...BY_HAND[2].finished, product: 2 }], "and the week's own counts are what they were");
});

test("issue #1572: the console's zone is the week's, and a week nobody knows anything of is not one where nothing happened", { skip }, async (t) => {
	const w = await world(t);
	await w.store.sayZone("Mars/Olympus");
	assert.equal(await w.store.zone(), null, "a zone this build does not know is not said");
	await w.store.sayZone("America/New_York");
	w.projects = [project, { id: "fresh", members: ["github:acme/fresh"] }];
	w.records = historyOf(RUNS, { fromMs: Date.parse("2026-10-20T12:00:00Z") });
	w.clock = Date.parse("2026-11-02T06:30:00Z");
	await w.closer().tick();
	const [first, second, third] = await w.store.read(PROJECT, WEEKS);
	assert.deepEqual([second.zone, second.days], ["America/New_York", ["2026-10-19", "2026-10-20"]]);
	assert.deepEqual(first.short.slice(0, 2), ["days-gone", "earlier-runs-gone"], "runs of it are kept all the same, so it is partial and not unknown");
	assert.equal(third.finished.self, 3);
	assert.deepEqual(await w.store.read("fresh", WEEKS.slice(0, 1)), [null]);
	assert.equal(await w.redis.hget(weekKey("fresh"), WEEKS[0]), "-", "and it is not asked for again");
	assert.deepEqual((await w.store.read("fresh", [WEEKS[2]]))[0].finished, { product: 0, upkeep: 0, self: 0, none: 0 }, "a week whose every run was read and held none is one");
});

test("issue #1572: a read that failed closes nothing, says so by a code, and leaves the claim to the next", { skip }, async (t) => {
	const w = await world(t);
	w.records = historyOf(RUNS, { state: "unreachable (timeout)" });
	assert.equal(await w.closer().tick(), 0);
	assert.deepEqual([w.logs, await w.redis.exists("week:claim")], [[{ event: "week_not_closed", project: null, reason: "error" }], 0]);
	w.records = historyOf();
	assert.ok((await w.closer().tick()) >= 3);
});

test("issue #1572: a year of weeks is kept, and the oldest goes first", { skip }, async (t) => {
	const w = await world(t);
	const mondays = Array.from({ length: WEEK_KEPT + 2 }, (_, i) => weekAfter("2025-10-13", i));
	for (const week of mondays) assert.equal(await w.store.keep("fresh", week, null), true);
	assert.equal(await w.store.keep("fresh", mondays.at(-1), { any: 1 }), false, "one that is kept stays");
	assert.deepEqual((await w.redis.hkeys(weekKey("fresh"))).sort(), mondays.slice(2));
	assert.ok(await w.redis.pttl(weekKey("fresh")) > 300 * 86_400_000);
});
