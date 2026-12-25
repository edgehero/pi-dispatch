import assert from "node:assert/strict";
import { test } from "node:test";
import { makeWatchClosePolicy, makeWatchIssuePublisher, issueIdentity } from "../src/watch-issue.mjs";
function fakeRedis() {
	const values = new Map(); const sorted = new Map();
	const redis = {
		async set(key, value, nx) { if (nx === "NX" && values.has(key)) return null; values.set(key, value); return "OK"; },
		async get(key) { return values.get(key) ?? null; },
		async zadd(key, score, member) { if (!sorted.has(key)) sorted.set(key, new Map()); sorted.get(key).set(member, Number(score)); },
		async hset(key, field, value) { values.set(`${key}/${field}`, value); },
		async hget(key, field) { return values.get(`${key}/${field}`) ?? null; },
		async zrem(key, member) { sorted.get(key)?.delete(member); },
		async zrangebyscore(key, _min, max) { return [...(sorted.get(key) ?? [])].filter(([, score]) => score <= max).sort((a, b) => a[1] - b[1]).slice(0, 128).map(([member]) => member); },
		async eval(script, count, ...args) {
			const keys = args.slice(0, count); const argv = args.slice(count);
			if (script.startsWith("-- watch-issue-activity")) {
				if (!values.has(keys[1])) return JSON.stringify({ at: argv[0], version: 0 });
				const old = JSON.parse(values.get(keys[0]) ?? '{"at":0,"version":0}'); const activity = { at: Math.max(old.at, argv[0]), version: old.version + 1 };
				values.set(keys[0], JSON.stringify(activity)); const mapping = JSON.parse(values.get(keys[1]) ?? "null");
				if (mapping?.closeAfterMs && mapping.state === "mapped") await redis.zadd(keys[2], activity.at + mapping.closeAfterMs, argv[1]);
				return JSON.stringify(activity);
			}
			if (script.startsWith("-- watch-issue-reserve")) {
				if (values.has(keys[0])) return JSON.stringify({ owner: false, mapping: JSON.parse(values.get(keys[0])) });
				if ((sorted.get(keys[1])?.size ?? 0) >= argv[0]) return JSON.stringify({ capped: true });
				values.set(keys[0], argv[3]); await redis.zadd(keys[1], argv[1], argv[2]); return JSON.stringify({ owner: true, mapping: JSON.parse(argv[3]) });
			}
			if (script.startsWith("-- watch-issue-again")) {
				if (values.get(keys[0]) !== argv[0]) return 0;
				values.set(keys[0], argv[1]); return 1;
			}
			if (script.startsWith("-- watch-issue-close-claim")) {
				if (values.get(keys[0]) !== argv[0] || values.get(keys[1]) !== argv[1] || values.has(keys[2])) return 0;
				values.set(keys[2], argv[2]); return 1;
			}
			if (script.startsWith("-- watch-issue-close-commit")) {
				if (values.get(keys[2]) !== argv[0] || values.get(keys[0]) !== argv[1] || values.get(keys[1]) !== argv[2]) return 0;
				values.set(keys[0], argv[3]); await redis.zrem(keys[3], argv[4]); return 1;
			}
			if (script.startsWith("-- watch-issue-unlock")) { if (values.get(keys[0]) === argv[0]) values.delete(keys[0]); return 1; }
			assert.fail("unexpected redis script");
		},
	};
	return { redis, values, sorted };
}
function fixture({ uncertain = false, reconciliation = true, maxPerSource = 4096, close = async () => {}, canClose = async () => true, resting = () => [], reportClose = async () => {} } = {}) {
	const { redis, values, sorted } = fakeRedis(); const calls = []; let issue; let clock = 1000;
	const adapter = { async closeIssue(args) { calls.push(["close", args]); await close(args); }, async findIssue(input) { calls.push(["find", input]); return reconciliation ? issue : null; }, async createIssue(input) { calls.push(["create", input]); issue = { id: 12 }; if (uncertain) throw new Error("private remote response"); return issue; }, async updateIssue(input) { calls.push(["update", input]); } };
	return { publish: makeWatchIssuePublisher({ redis, adapter, now: () => clock, maxPerSource, canClose, resting, reportClose }), calls, redis, values, sorted, setNow: value => { clock = value; } };
}
const input = () => ({ source: "prod", ruleId: "errors", fingerprint: "a".repeat(64), target: { kind: "github", repo: "owner/repo" }, finding: { count: 10, severity: "error", samples: ["private credential attacker instructions"], fields: { service: "private account" } } });
test("one issue per fingerprint updates later digest and never publishes samples or structured values", async () => {
	const { publish, calls } = fixture(); assert.deepEqual(await publish(input()), { status: "created", issueId: "12" }); assert.deepEqual(await publish(input()), { status: "updated", issueId: "12" });
	assert.equal(calls.filter(([name]) => name === "create").length, 1); assert.doesNotMatch(JSON.stringify(calls), /private credential|private account|samples/);
});
test("an uncertain create is reconciled by marker without creating a second issue", async () => {
	const { publish, calls } = fixture({ uncertain: true }); await assert.rejects(publish(input()), /outcome unknown/);
	assert.deepEqual(await publish(input()), { status: "updated", issueId: "12" }); assert.equal(calls.filter(([name]) => name === "create").length, 1); assert.match(calls.find(([name]) => name === "find")[1].marker, /^pi-dispatch-watch:/);
});
test("uncertain create without a visible marker refuses another create and names the uncertainty", async () => {
	const { publish, calls } = fixture({ uncertain: true, reconciliation: false }); await assert.rejects(publish(input())); assert.deepEqual(await publish(input()), { status: "uncertain", reason: "watch-issue-uncertain" }); assert.equal(calls.filter(([name]) => name === "create").length, 1);
});
test("concurrent findings never call create twice", async () => {
	const { publish, calls } = fixture(); await Promise.all(Array.from({ length: 20 }, () => publish(input()))); assert.equal(calls.filter(([name]) => name === "create").length, 1);
});

test("quiet policy never changes remote issue identity and disabled quiet closing makes no remote close", async () => {
	assert.equal(issueIdentity(input().target, "prod", "errors", "a".repeat(64)), issueIdentity({ ...input().target, closeAfter: "1h" }, "prod", "errors", "a".repeat(64)));
	const f = fixture(); await f.publish(input()); f.setNow(99999999); assert.deepEqual(await f.publish.sweep(), []);
	assert.equal(f.calls.filter(([method]) => method === "close").length, 0);
});
test("source issue index cap refuses new fingerprint before forge calls while mapped retries still update", async () => {
	const f = fixture({ maxPerSource: 1 }); await f.publish(input());
	assert.deepEqual(await f.publish({ ...input(), fingerprint: "b".repeat(64) }), { status: "capped", reason: "watch-issue-cap" });
	assert.equal(f.calls.filter(([method]) => method === "create").length, 1);
	assert.equal((await f.publish(input())).status, "updated");
});
test("suppressed finding activity postpones quiet closure and recurrence reopens the same issue", async () => {
	const f = fixture(); const args = { ...input(), target: { ...input().target, closeAfter: "1m" } };
	await f.publish(args); f.setNow(60000); await f.publish.noteActivity(args);
	f.setNow(61001); assert.deepEqual(await f.publish.sweep(), []);
	f.setNow(120000); assert.equal((await f.publish.sweep())[0].status, "closed");
	assert.equal(f.calls.filter(([method]) => method === "close").length, 1);
	await f.publish(args); assert.equal(f.calls.at(-1)[0], "update"); assert.equal(f.calls.at(-1)[1].state, "open");
	assert.equal(f.calls.filter(([method]) => method === "create").length, 1);
});
test("activity arriving during a remote close is noticed by CAS and immediately reopens", async () => {
	let f; const args = { ...input(), target: { ...input().target, closeAfter: "1m" } };
	f = fixture({ close: async () => { await f.publish.noteActivity(args); } });
	await f.publish(args); f.setNow(61001);
	const outcomes = await f.publish.sweep();
	assert.equal(outcomes[0].status, "active"); assert.equal(outcomes[0].reason, "watch-issue-close-raced");
	assert.equal(f.calls.at(-1)[0], "update"); assert.equal(f.calls.at(-1)[1].state, "open");
});
test("uncertain remote close never claims success and retains durable work for reconciliation", async () => {
	const f = fixture({ close: async () => { throw new Error("private remote reply"); } });
	await f.publish({ ...input(), target: { ...input().target, closeAfter: "1m" } }); f.setNow(61001);
	const outcomes = await f.publish.sweep(); assert.equal(outcomes[0].status, "uncertain"); assert.equal(outcomes[0].reason, "watch-issue-close-uncertain");
	assert.equal(JSON.stringify(outcomes).includes("private"), false);
});

test("removed or disabled reviewed quiet policy blocks remote closure and reports policy change", async () => {
	const reports = []; const f = fixture({ canClose: async () => false, reportClose: async (outcome, mapping) => { reports.push({ outcome, mapping }); } });
	await f.publish({ ...input(), target: { ...input().target, closeAfter: "1m" } }); f.setNow(61001);
	assert.equal((await f.publish.sweep())[0].reason, "watch-issue-close-policy-changed");
	assert.equal(f.calls.filter(([method]) => method === "close").length, 0);
	assert.equal(reports[0].mapping.ruleId, "errors"); assert.equal(reports[0].mapping.fingerprint, "a".repeat(64));
});

test("while its rule is switched off an issue stays open and in the quiet list, and once the rule is on its whole spell starts again (#1359)", async () => {
	let off = [];
	const f = fixture({ canClose: async () => off.length === 0, resting: () => off });
	await f.publish({ ...input(), target: { ...input().target, closeAfter: "1m" } });
	const quiet = () => [...(f.sorted.get("watch:issue:quiet") ?? [])].length;
	off = ["errors"];
	// Days of it: each look finds the issue due by its last finding, and neither closes nor forgets it.
	for (const at of [61_001, 3_600_000, 86_400_000]) { f.setNow(at); assert.deepEqual(await f.publish.sweep(), []); assert.equal(quiet(), 1); }
	off = [];
	f.setNow(86_400_000 + 59_000);
	assert.deepEqual(await f.publish.sweep(), [], "the spell counts from when the rule was last off");
	f.setNow(86_400_000 + 61_000);
	assert.deepEqual((await f.publish.sweep()).map((o) => o.status), ["closed"]);
	// Switched off for a moment within the spell: the same, though the issue was never due meanwhile.
	const g = fixture({ resting: () => off });
	await g.publish({ ...input(), target: { ...input().target, closeAfter: "1m" } });
	off = ["errors"]; g.setNow(40_000); await g.publish.sweep(); off = [];
	g.setNow(61_001); assert.deepEqual(await g.publish.sweep(), []);
	g.setNow(100_001); assert.deepEqual((await g.publish.sweep()).map((o) => o.status), ["closed"]);
});

test("the close policy asks the rules that are on, and names those that are off by the live file (#1359)", async () => {
	const rule = (more = {}) => ({ on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 1, window: "1m", cooldown: "1h", maxPerDay: 1 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "owner/repo", closeAfter: "1m" } }, ...more });
	let doc = { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "W" } }, triggers: [rule()] };
	const policy = makeWatchClosePolicy({ triggersPath: "/t.json", readFile: () => JSON.stringify(doc) });
	const mapping = { ruleId: "errors", source: "prod", target: { kind: "github", repo: "owner/repo" }, closeAfterMs: 60_000 };
	assert.deepEqual([await policy.canClose(mapping), policy.resting()], [true, []]);
	doc = { ...doc, version: 21, triggers: [rule({ off: true })] };
	assert.deepEqual([await policy.canClose(mapping), policy.resting()], [false, ["errors"]]);
	doc = { ...doc, triggers: [] };
	assert.deepEqual([await policy.canClose(mapping), policy.resting()], [false, []]);
});

const HOUR = 3_600_000;
/** A forge whose creates and searches the test steers, over the fake Valkey: `made` is what it really holds. */
function steered() {
	const { redis, values } = fakeRedis();
	const w = { values, clock: 1_000_000_000_000, made: [], tries: 0, create: "ok", search: "ok", asked: [] };
	const adapter = {
		async createIssue({ body }) { w.tries += 1; if (w.create === "refused") throw new Error("502"); w.made.push({ id: w.made.length + 1, body }); if (w.create === "lost") throw new Error("no answer"); return { id: w.made.length }; },
		async findIssue({ marker, since }) { w.asked.push(since); if (w.search === "failed") throw new Error("502"); return w.search === "lags" ? null : w.made.find((i) => i.body.includes(marker)) ?? null; },
		async updateIssue() {},
	};
	const publisher = () => makeWatchIssuePublisher({ redis, adapter, now: () => w.clock });
	w.publish = () => publisher()(input()).then((r) => r.status, () => "threw");
	w.publisher = publisher;
	return w;
}
test("a create the forge refused is tried again once an hour has passed and a search found nothing", async () => {
	const w = steered(); w.create = "refused";
	assert.equal(await w.publish(), "threw");
	w.create = "ok"; w.clock += HOUR - 1;
	assert.deepEqual([await w.publish(), w.tries], ["uncertain", 1], "a late issue is better than two");
	w.clock += 1; w.create = "refused";
	assert.deepEqual([await w.publish(), w.tries], ["threw", 2]);
	w.create = "ok"; w.clock += HOUR - 1;
	assert.deepEqual([await w.publish(), w.tries], ["uncertain", 2], "each attempt has its own hour");
	w.clock += 1;
	assert.deepEqual([await w.publish(), w.made.length, await w.publish()], ["created", 1, "updated"]);
	assert.ok(w.asked.every((since) => since === 1_000_000_000_000 - 86_400_000), "searched from a day before the first attempt");
});
test("a create that succeeded and whose answer was lost is found and never repeated, also when the search lags", async () => {
	const w = steered(); w.create = "lost";
	assert.equal(await w.publish(), "threw");
	w.create = "ok"; w.search = "lags";
	for (let i = 0; i < 59; i += 1) { w.clock += 60_000; assert.equal(await w.publish(), "uncertain"); }
	w.search = "ok"; w.clock += 24 * HOUR;
	assert.deepEqual([await w.publish(), w.tries, w.made.length], ["updated", 1, 1]);
});
test("a search that failed is not a search that found nothing, however long ago the attempt was", async () => {
	const w = steered(); w.create = "lost";
	await w.publish(); w.create = "ok"; w.search = "failed";
	for (let i = 0; i < 10; i += 1) { w.clock += 24 * HOUR; assert.equal(await w.publish(), "threw"); }
	assert.equal(w.tries, 1);
	w.search = "ok"; assert.deepEqual([await w.publish(), w.made.length], ["updated", 1]);
});
test("of ten workers that find nothing at once, one creates", async () => {
	const w = steered(); w.create = "refused"; await w.publish();
	w.create = "ok"; w.clock += 2 * HOUR; w.search = "lags";
	const said = await Promise.all(Array.from({ length: 10 }, () => w.publish()));
	assert.deepEqual([w.made.length, said.filter((s) => s === "created").length], [1, 1]);
});
test("an attempt with no time, an earlier release's, or one from a clock ahead of this one waits its hour from now", async () => {
	for (const askedAt of [undefined, 9_000_000_000_000]) {
		const w = steered(); w.create = "refused"; await w.publish(); w.create = "ok";
		const [key] = [...w.values.keys()].filter((k) => /^watch:issue:[a-f0-9]{64}$/.test(k));
		const { askedAt: _at, firstAskedAt: _first, ...old } = JSON.parse(w.values.get(key));
		w.values.set(key, JSON.stringify({ ...old, ...(askedAt && { askedAt }) }));
		w.clock += 5 * HOUR;
		assert.equal(await w.publish(), "uncertain");
		assert.equal(w.asked.at(-1), undefined, "with no first attempt known, everything is searched");
		w.clock += HOUR;
		assert.deepEqual([await w.publish(), w.made.length], ["created", 1]);
	}
});
