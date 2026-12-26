import assert from "node:assert/strict";
import { test } from "node:test";
import { makeWatchStore } from "../src/watch-store.mjs";
import { normalizeWatchRule } from "../src/watch-contract.mjs";
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("watch-store.integration REQUIRES VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const CLOCK = Date.parse("2026-01-01T00:00:00Z");
const rule = () => normalizeWatchRule({ type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 });
const finding = (service = "checkout") => ({ fields: { service }, severity: "error", count: 1, firstSeen: "2026-01-01T00:00:00Z", lastSeen: "2026-01-01T00:00:00Z", samples: ["private evidence"] });
async function fixture(t) {
	const { makeRedisClient } = await import("../src/connection.mjs"); const redis = makeRedisClient(url, {});
	const prefix = `watch-test-${Math.random().toString(36).slice(2)}`; let clock = CLOCK;
	t.after(async () => { const keys = await redis.keys(`${prefix}:*`); if (keys.length) await redis.del(...keys); redis.disconnect(); });
	return { redis, prefix, store: makeWatchStore(redis, { prefix, now: () => clock }), setNow: value => { clock = value; } };
}
test("watch atomic digest folds concurrent deliveries once and replay recovers the same enqueue id", { skip }, async t => {
	const { store } = await fixture(t); const input = { source: "prod", rule: rule(), finding: finding() };
	const results = await Promise.all(Array.from({ length: 20 }, (_, i) => store.ingest({ ...input, delivery: `delivery-${i}` })));
	assert.equal(new Set(results.map(x => x.id)).size, 1);
	const held = results[0]; const f = await store.readFinding(held.id, { private: true }); assert.equal(f.count, 20); assert.equal(f.samples.length, 8);
	assert.deepEqual(await store.ingest({ ...input, delivery: "delivery-0" }), { ...held, replayed: true });
	assert.equal((await store.readFinding(held.id, { private: true })).count, 20);
	assert.equal((await store.readFinding(held.id)).samples, undefined); assert.equal((await store.readFinding(held.id)).fields, undefined);
	assert.equal((await store.listFindings("errors")).length, 1); assert.equal((await store.listRules()).length, 1);
});
test("watch cooldown, rule daily cap, source cap, cardinality and expiry use injected clock", { skip }, async t => {
	const { store, setNow } = await fixture(t); const r = { ...rule(), maxPerDay: 1, maxFingerprints: 1 };
	const input = { source: "prod", rule: r, finding: finding(), delivery: "one" };
	const first = await store.ingest(input); setNow(first.dueAt + 1);
	assert.equal((await store.ingest({ ...input, delivery: "two" })).status, "suppressed");
	assert.equal((await store.ingest({ ...input, finding: finding("other"), delivery: "three" })).status, "capped");
	setNow(CLOCK + 86400000); assert.equal((await store.ingest({ ...input, delivery: "four" })).status, "held");
	assert.equal((await store.ingest({ ...input, delivery: "five", sourceMaxPerDay: 1 })).status, "capped");
});
test("alerts past the 100 of one delivery are counted by source, and forgotten with the rest (issue #1323)", { skip }, async t => {
	const { redis, prefix, store, setNow } = await fixture(t);
	assert.deepEqual(await store.leftOut(), {});
	await store.recordLeftOut("alerts", 50); await store.recordLeftOut("alerts", 7); await store.recordLeftOut("errors", 1);
	for (const none of [0, -3, 1.5, "9"]) await store.recordLeftOut("errors", none);
	assert.deepEqual(await store.leftOut(), { alerts: 57, errors: 1 });
	assert.ok(await redis.pttl(`${prefix}:left-out:${new Date(CLOCK).toISOString().slice(0, 10)}`) > 6 * 86400000);
	// A source that goes on every day is counted over its last seven days, not since it began.
	for (let day = 1; day <= 8; day++) { setNow(CLOCK + day * 86400000); await store.recordLeftOut("alerts", 1); }
	assert.deepEqual(await store.leftOut(), { alerts: 7 });
	await store.recordLeftOut("huge", Number.MAX_SAFE_INTEGER); await store.recordLeftOut("huge", 1);
	assert.equal((await store.leftOut()).huge, 1_000_001, "one huge count does not hide the day");
	await assert.rejects(store.recordLeftOut("a b", 1));
});
test("a sender that repeats what goes on: a held alert is known again, a suppressed or capped one is judged anew (issue #1323)", { skip }, async t => {
	const { store, setNow } = await fixture(t); const r = { ...rule(), maxPerDay: 1 };
	const send = (delivery, service = "checkout", repeats = true) => store.ingest({ source: "prod", rule: r, finding: finding(service), delivery, repeats });
	const first = await send("a"); assert.equal(first.status, "held");
	assert.deepEqual(await send("a"), { ...first, replayed: true });
	setNow(first.dueAt + 1); assert.equal((await send("b")).status, "suppressed"); assert.equal((await send("c", "other")).status, "capped");
	// The next day and past the cooldown it still fires: the same delivery, and now a job.
	setNow(CLOCK + 86400000); assert.equal((await send("b")).status, "held");
	// Said again every five minutes for a day, a suppressed alert is one of the source's day and one verdict, so a new alert still gets in.
	const many = await fixture(t); const say = (delivery, service = "checkout", over = {}) => many.store.ingest({ source: "prod", rule: { ...rule(), ...over }, finding: finding(service), delivery, repeats: true, sourceMaxPerDay: 3 });
	const one = await say("a"); many.setNow(one.dueAt + 1);
	const said = []; for (let i = 0; i < 50; i++) said.push(await say("b"));
	assert.deepEqual([said[0].status, said[0].repeated, said.slice(1).every((s) => s.status === "suppressed" && s.repeated === true)], ["suppressed", undefined, true]);
	assert.equal((await say("c", "new")).status, "held", "the third of the day");
	assert.deepEqual([(await say("d", "late")).status, (await say("d", "late")).repeated], ["capped", true], "the source's day is full, and that is said once");
	assert.equal((await say("b")).status, "suppressed", "what was counted today is not turned away by the cap");
	many.setNow(CLOCK + 86400000); assert.equal((await say("d", "late")).status, "held");
	// A collector's own finding keeps its first answer: it is sent once, and a second time is a retry.
	const two = await fixture(t); const once = (delivery) => two.store.ingest({ source: "prod", rule: r, finding: finding(), delivery });
	const held = await once("a"); two.setNow(held.dueAt + 1); await once("b"); two.setNow(CLOCK + 86400000);
	assert.deepEqual([(await once("b")).status, (await once("b")).replayed], ["suppressed", true]);
});
test("watch trace public projection and board CAS preserve private state and frozen versions", { skip }, async t => {
	const { store } = await fixture(t);
	await store.appendTrace("finding", { id: "trace-1", kind: "decide", state: { secret: "private" }, option: "ignore", probabilities: { ignore: 0.9 }, query: "private query" });
	assert.equal((await store.readTrace("finding"))[0].state, undefined); assert.equal((await store.readTrace("finding"))[0].query, undefined);
	assert.deepEqual((await store.readTrace("finding", { private: true }))[0].state, { secret: "private" });
	const proposal = await store.proposeBoard("errors", { version: 1, blocks: [{ id: "note-1", type: "note", traceId: "trace-1", text: "investigation" }] }, "run-1");
	assert.equal((await store.readBoard("errors")).blocks.length, 0);
	assert.equal((await store.mutateBoard("errors", { action: "adopt", proposalId: proposal.id }, 0)).ok, true);
	assert.equal((await store.mutateBoard("errors", { action: "clear" }, 0)).reason, "board-conflict");
	assert.equal((await store.mutateBoard("errors", { action: "freeze", frozen: true }, 1)).ok, true);
	assert.equal((await store.mutateBoard("errors", { action: "adopt", proposalId: proposal.id }, 2)).reason, "board-frozen");
	assert.equal((await store.mutateBoard("errors", { action: "clear" }, 2)).ok, true);
	assert.equal((await store.mutateBoard("errors", { action: "revert", version: 1 }, 3)).board.blocks[0].text, "investigation");
});

test("trace trimming is bounded and explicitly reports the entries that no longer remain", { skip }, async t => {
	const { store } = await fixture(t);
	for (let i = 0; i < 1002; i++) await store.appendTrace("finding", { id: `trace-${i}`, kind: "rule", status: "held" });
	const visible = await store.readTrace("finding");
	assert.equal(visible.length, 1001);
	assert.equal(visible[0].status, "trace-trimmed"); assert.equal(visible[0].count, 2);
	assert.equal(visible[1].id, "trace-2");
});
test("watch take freezes evidence at due and retries return the same snapshot; threshold never runs early", { skip }, async t => {
	const { store, setNow } = await fixture(t); const input = { source: "prod", rule: rule(), finding: finding(), delivery: "one" };
	const first = await store.ingest(input); assert.equal((await store.takeFinding(first.id)).status, "held");
	setNow(first.dueAt); const snapshot = await store.takeFinding(first.id); assert.equal(snapshot.status, "below-threshold"); assert.equal(snapshot.finding.count, 1);
	assert.equal((await store.ingest({ ...input, delivery: "late" })).status, "suppressed"); assert.deepEqual(await store.takeFinding(first.id), snapshot);
});
test("cap and unmatched summaries remain visible without storing attacker evidence", { skip }, async t => {
	const { store, setNow } = await fixture(t);
	await store.recordVerdict("errors", "prod", "capped"); await store.recordVerdict("errors", "prod", "unmatched");
	const [row] = await store.listRules(); assert.equal(row.summary.capped, "1"); assert.equal(row.summary.unmatched, "1"); assert.equal(Number(row.summary.lastDeliveryAt), CLOCK);
	assert.deepEqual(await store.listFindings("errors"), []);
	setNow(CLOCK + 60_000); await store.recordVerdict("errors", "prod", "again");
	const { summary } = (await store.listRules())[0]; assert.equal(Number(summary.lastDeliveryAt), CLOCK + 60_000, "said again, it did arrive"); assert.deepEqual([summary.capped, summary.unmatched, summary.held], ["1", "1", "0"], "and counts nowhere twice");
});
test("the Watch page's counts of a rule are the ingest's own keys, read on the injected clock (issue #1359)", { skip }, async t => {
	const { store, setNow } = await fixture(t); const r = rule();
	assert.deepEqual(await store.ruleCounts("prod", "errors"), { today: 0, cooling: 0, coolingUntil: null });
	const first = await store.ingest({ source: "prod", rule: r, finding: finding(), delivery: "one" });
	setNow(CLOCK + 60000); await store.ingest({ source: "prod", rule: r, finding: finding("search"), delivery: "two" });
	await store.ingest({ source: "prod", rule: r, finding: finding(), delivery: "three" });
	const until = CLOCK + 60000 + r.windowMs + r.cooldownMs;
	assert.deepEqual(await store.ruleCounts("prod", "errors"), { today: 2, cooling: 2, coolingUntil: until }, "a held delivery is no new finding, and the latest end is the second fingerprint's");
	setNow(first.dueAt + r.cooldownMs + 1); assert.deepEqual(await store.ruleCounts("prod", "errors"), { today: 2, cooling: 1, coolingUntil: until }, "a cooldown that ended is no longer counted, before any delivery prunes it");
	setNow(Date.parse("2026-01-02T00:00:00Z")); assert.equal((await store.ruleCounts("prod", "errors")).today, 0, "today is the cap's own UTC day");
	await assert.rejects(store.ruleCounts("prod", "../x"));
});

test("over the queue's own client, as the receiver has it, a rule's name, its counts and an action are stored whole, and what an earlier release left among the rules is passed by", { skip }, async t => {
	const { redis, prefix } = await fixture(t);
	const { makeQueue } = await import("../src/queue.mjs"); const { parseConnection } = await import("../src/connection.mjs");
	const queue = makeQueue(parseConnection(url), { name: `${prefix}-q` }); t.after(() => queue.close());
	const store = makeWatchStore(await queue.client, { prefix, now: () => CLOCK });
	await store.recordVerdict("errors", "prod", "held");
	assert.deepEqual(await redis.hgetall(`${prefix}:rules`), { errors: JSON.stringify({ id: "errors", source: "prod" }) });
	assert.equal((await redis.hgetall(`${prefix}:summary:errors`)).lastDeliveryAt, String(CLOCK));
	await store.recordIssueOutcome("errors", { status: "closed" });
	await store.scheduleAction("a1", "errors", CLOCK - 1);
	assert.deepEqual((await store.pendingActions()).map((row) => row.ruleId), ["errors"]);
	await redis.hset(`${prefix}:rules`, "0", "e", "1", "r");
	assert.deepEqual((await store.listRules()).map((r) => [r.id, r.summary.lastIssueStatus]), [["errors", "closed"]]);
});
