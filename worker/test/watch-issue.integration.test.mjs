import assert from "node:assert/strict";
import { test } from "node:test";
import { WATCH_ISSUE_CREATE_AGAIN_MS, issueIdentity, makeWatchIssuePublisher, readWatchIssue } from "../src/watch-issue.mjs";
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("watch-issue.integration REQUIRES VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
test("real Valkey atomically bounds issue mappings, preserves concurrent create identity and notices close races", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs"); const redis = makeRedisClient(url, {});
	const prefix = `watch-issue-test-${Math.random().toString(36).slice(2)}`; let clock = 1000; let created = 0; let closed = 0; let reopened = 0; let race = false; let publish;
	t.after(async () => { const keys = await redis.keys(`${prefix}:*`); if (keys.length) await redis.del(...keys); redis.disconnect(); });
	const args = { source: "prod", ruleId: "errors", fingerprint: "a".repeat(64), target: { kind: "github", repo: "owner/repo", closeAfter: "1m" }, finding: { count: 10, severity: "error" } };
	publish = makeWatchIssuePublisher({ redis, prefix, now: () => clock, maxPerSource: 1, canClose: async () => true, adapter: {
		async findIssue() { return created ? { id: 7 } : null; }, async createIssue() { created++; return { id: 7 }; }, async updateIssue({ state }) { if (state === "open") reopened++; }, async closeIssue() { closed++; if (race) await publish.noteActivity(args); },
	} });
	await Promise.all(Array.from({ length: 20 }, () => publish(args)));
	assert.equal(created, 1);
	assert.equal((await publish({ ...args, fingerprint: "b".repeat(64) })).reason, "watch-issue-cap");
	assert.equal((await redis.keys(`${prefix}:activity:*`)).length, 1, "capped new identities allocate no activity keys");
	clock = 60000; await publish.noteActivity(args); clock = 61001; assert.deepEqual(await publish.sweep(), []);
	clock = 120000; race = true; assert.equal((await publish.sweep())[0].reason, "watch-issue-close-raced"); assert.equal(closed, 1); assert.ok(reopened > 0);
	clock = 180000; race = false; assert.equal((await publish.sweep())[0].status, "closed");
	await publish(args); assert.equal(created, 1);
});
test("the Watch page reads the issue a finding keeps from the publisher's own keys, and writes nothing (issue #1359)", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs"); const redis = makeRedisClient(url, {});
	const prefix = `watch-issue-read-${Math.random().toString(36).slice(2)}`; let clock = 5000;
	t.after(async () => { const keys = await redis.keys(`${prefix}:*`); if (keys.length) await redis.del(...keys); redis.disconnect(); });
	const who = { source: "prod", ruleId: "errors", fingerprint: "c".repeat(64), target: { kind: "github", repo: "owner/repo", closeAfter: "6h" } };
	assert.equal(await readWatchIssue(redis, who, { prefix }), null, "a finding that filed none keeps none");
	const publish = makeWatchIssuePublisher({ redis, prefix, now: () => clock, adapter: { async findIssue() { return null; }, async createIssue() { return { id: 91 }; }, async updateIssue() {}, async closeIssue() {} } });
	await publish({ ...who, finding: { count: 6, severity: "warning" } });
	clock = 9000; await publish.noteActivity(who);
	const before = (await redis.keys(`${prefix}:*`)).sort();
	assert.deepEqual(await readWatchIssue(redis, who, { prefix }), { state: "mapped", issueId: "91", closeAfterMs: 6 * 3600000, lastEventAt: 9000 });
	assert.deepEqual((await redis.keys(`${prefix}:*`)).sort(), before, "a read makes no key");
	await redis.set(`${prefix}:${issueIdentity(who.target, who.source, who.ruleId, who.fingerprint)}`, JSON.stringify({ state: "mapped", issueId: "../1" }));
	assert.equal((await readWatchIssue(redis, who, { prefix })).issueId, null, "a number the publisher would refuse is none");
	await assert.rejects(readWatchIssue(redis, { ...who, fingerprint: "nope" }, { prefix }));
});
test("real Valkey lets one of many publishers create again, an hour after a create that was refused (issue #1316)", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs"); const redis = makeRedisClient(url, {});
	const prefix = `watch-issue-again-${Math.random().toString(36).slice(2)}`; let clock = 1_000_000_000_000; let tries = 0; let up = false;
	t.after(async () => { const keys = await redis.keys(`${prefix}:*`); if (keys.length) await redis.del(...keys); redis.disconnect(); });
	const args = { source: "prod", ruleId: "errors", fingerprint: "d".repeat(64), target: { kind: "github", repo: "owner/repo" }, finding: { count: 1, severity: "error" } };
	const publish = makeWatchIssuePublisher({ redis, prefix, now: () => clock, adapter: { async findIssue() { return null; }, async createIssue() { tries++; if (!up) throw new Error("502"); return { id: 7 }; }, async updateIssue() {} } });
	await assert.rejects(publish(args)); up = true;
	clock += WATCH_ISSUE_CREATE_AGAIN_MS - 1; assert.equal((await publish(args)).status, "uncertain");
	clock += 1; const said = await Promise.all(Array.from({ length: 20 }, () => publish(args)));
	assert.deepEqual([tries, said.filter((s) => s.status === "created").length], [2, 1]);
	const held = JSON.parse(await redis.get(`${prefix}:${issueIdentity(args.target, args.source, args.ruleId, args.fingerprint)}`));
	assert.deepEqual([held.state, held.issueId, held.askedAt], ["mapped", "7", undefined]);
});
