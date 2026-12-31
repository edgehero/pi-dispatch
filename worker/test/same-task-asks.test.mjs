import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { Redis } from "ioredis";
import { publishRedactor } from "../src/doctor-results.mjs";
import { WORK_LOOK_LIMITS } from "../src/pr-look.mjs";
import { SAME_ASKS_A_MINUTE, SAME_ASK_MS, SAME_BUDGET_FLOOR, SAME_FORGES, SAME_KEEP_MS, makeSameAsks, sameAnswerKey, sameAnswerOf, sameAskOf, sameCountKey, sameLeftKey } from "../src/same-task-asks.mjs";
import { SAME_SEARCHERS } from "../src/same-task-forges.mjs";
import { SAME_ASKS_AT_ONCE, makeSameTaskTaker } from "../src/same-task-taker.mjs";
import { saidLists, taskSaid } from "../src/same-task.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { WORK_TITLES_LISTED, makeWorkStore, readTitlesIn, workRateKey, workTitleKey, workTitlesKey } from "../src/work-record.mjs";

const VALKEY_TEST_URL = process.env.VALKEY_TEST_URL;
if (process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1" && !VALKEY_TEST_URL) throw new Error("PI_DISPATCH_REQUIRE_WORKER_TESTS=1 but VALKEY_TEST_URL is not set: these tests would silently skip");
const skip = VALKEY_TEST_URL ? false : "VALKEY_TEST_URL is not set";

const KEY = `test:same:${randomBytes(4).toString("hex")}`;
const redis = skip ? null : new Redis(VALKEY_TEST_URL, { db: 2, maxRetriesPerRequest: 1 });
after(async () => {
	if (redis === null) return;
	const keys = await redis.keys(`${KEY}*`);
	if (keys.length > 0) await redis.del(...keys);
	redis.disconnect();
});

const said = taskSaid({ body: "The export button does nothing in Safari. Clicking it should download the file." });
const found = (n, more = {}) => ({ ref: `github:acme/web#${n}`, title: "Export button dead in Safari", state: "open", at: 1_000, both: { files: [], words: ["export", "button"], score: 4 }, ...more });
const textOf = (more = {}) => JSON.stringify({ v: 1, id: "0123456789abcdef", at: 5, project: "web", member: "github:acme/web", not: ["3"], said: saidLists(said), ...more });

test("an ask is read back whole, and anything else is no ask", () => {
	assert.deepEqual(sameAskOf(textOf()).not, ["3"]);
	for (const bad of ["", "{", "null", "[]", textOf({ v: 2 }), textOf({ id: "x" }), textOf({ at: "5" }), textOf({ project: "../x" }), textOf({ member: "/srv/files" }), textOf({ not: ["x"] }), textOf({ said: null }),
		textOf({ said: { ...saidLists(said), words: ["a sentence of theirs"] } }), textOf({ said: { ...saidLists(said), files: ["a b.ts"] } }), textOf({ said: { title: [], words: [], files: [], common: [] } }), textOf({ said: { ...saidLists(said), words: Array(41).fill("word") } })]) assert.equal(sameAskOf(bad), null, bad);
});

test("an answer is judged again as it is read: another repository's task, an unknown word, a text that is no title", () => {
	const read = (rows, more = {}) => sameAnswerOf(JSON.stringify({ v: 1, found: rows, ...more }), "github:acme/web");
	assert.equal(read([found(1), found(2, { ref: "github:other/web#2" }), found(3, { state: "gone" }), ]).found.length, 1);
	assert.equal(read([found(1), found(2), found(3), found(4)]), null, "more than are shown is no answer of this release");
	const closed = read([found(1, { state: "not-planned", by: "Jan de Vries <jan@example.invalid>", why: `Too old.\u202e ghp_${"a".repeat(36)}`, pr: 7 })]).found[0];
	assert.ok(!("by" in closed) && !("pr" in closed) && !closed.why.includes("ghp_") && !closed.why.includes("\u202e"));
	assert.deepEqual([read([found(1, { state: "fixed", change: "no number" })]).found[0].change, read([found(1, { state: "fixed", pr: 7, change: "It waits" })]).found[0].change, read([found(1, { pr: 7, change: "It waits" })]).found[0].change], [undefined, "It waits", undefined], "what was changed stands with its pull request alone");
	assert.deepEqual([read([found(1, { state: "fixed", pr: 7, by: "octo" })]).found[0].pr, read([found(1, { by: "octo", why: "x" })]).found[0].by], [7, undefined], "nobody closed an open one");
	assert.deepEqual(sameAnswerOf(JSON.stringify({ v: 1, unread: "rate" }), "github:acme/web"), { unread: "rate" });
	for (const bad of ["{", "null", JSON.stringify({ v: 1 }), JSON.stringify({ v: 1, unread: "because" }), JSON.stringify({ v: 2, found: [] })]) assert.equal(sameAnswerOf(bad, "github:acme/web"), null);
});

test("the forges that are asked are those with a search here, and one is left alone where the looks at pull requests leave it", () => {
	assert.deepEqual(Object.keys(SAME_SEARCHERS), [...SAME_FORGES]);
	assert.equal(SAME_BUDGET_FLOOR, WORK_LOOK_LIMITS.floor);
});

/** A worker over a fake forge: `answers` a repository's rows, or an error to throw. */
function worker({ name, answers = {}, calls = [], logs = [], members = Object.keys(answers), serves = () => true, tell = async () => null, redact = undefined, budget = null }) {
	const searcher = ({ left }) => ({ find: async (repo, asked) => { calls.push({ repo, asked }); if (budget !== null) await left(...budget); const got = answers[`github:${repo}`]; if (got instanceof Error) throw got; return typeof got === "function" ? got() : got; }, tell });
	return makeSameTaskTaker({ redis, asks: makeSameAsks({ redis, key: name }), members: () => members, serves, requestFor: async () => null, redact, searchers: { github: searcher, gitlab: searcher, forgejo: searcher }, log: (event, fields) => logs.push([event, fields]) });
}
/** Ticks `takers` until `asked` answers. */
async function while_(asked, ...takers) {
	let done = false;
	const got = asked.finally(() => { done = true; });
	while (!done) { await Promise.all(takers.map((t) => t.tick())); await new Promise((r) => setTimeout(r, 20)); }
	return got;
}
const issue = (number, more = {}) => ({ number, title: "Export button dead in Safari", body: "SECRET BODY", state: "open", at: 1_000, ...more });

test("a console asks, one worker answers, and nothing of either stays: the title, what became of it and the shared words, never the issue's text", { skip }, async () => {
	const name = `${KEY}:a`;
	const calls = [];
	const answers = { "github:acme/web": [issue(1), issue(2, { state: "closed", at: 2_000 }), issue(3, { title: "Dark mode" }), issue(4, { state: "not-planned", by: "octo", why: "Too old." })], "github:acme/api": Object.assign(new Error("no"), { status: 502 }) };
	const both = [worker({ name, answers, calls, tell: async (_r, n) => (n === 2 ? { state: "fixed", pr: 9, change: "The button\u202e waits 1 second\nghp_" + "a".repeat(36), by: "octo" } : null) }), worker({ name, answers, calls })];
	const raw = [];
	const spy = { ...Object.fromEntries(["hgetall", "eval", "mget", "hdel", "del", "set"].map((m) => [m, (...a) => redis[m](...a)])), set: (...a) => { raw.push(a); return redis.set(...a); }, time: () => redis.time() };
	const started = Date.now();
	const got = await while_(makeSameAsks({ redis: spy, key: name }).ask({ project: "web", members: ["github:acme/web", "github:acme/api"], said, not: ["github:acme/web#1", "github:other/x#4"] }), ...both);
	assert.ok(Date.now() - started < SAME_ASK_MS);
	assert.deepEqual(got.found.map((f) => [f.ref, f.state, f.pr, f.by, f.why]).sort(), [["github:acme/web#2", got.found.find((f) => f.ref.endsWith("#2")).state, got.found.find((f) => f.ref.endsWith("#2")).pr, got.found.find((f) => f.ref.endsWith("#2")).by, undefined], ["github:acme/web#4", "not-planned", undefined, "octo", "Too old."]].sort());
	assert.ok(["fixed", "closed"].includes(got.found.find((f) => f.ref.endsWith("#2")).state));
	assert.deepEqual(got.unread, [{ member: "github:acme/api", why: "no-answer" }]);
	assert.equal(calls.filter((c) => c.repo === "acme/web").length, 1, "one worker of the two");
	assert.ok(!JSON.stringify(got).includes("SECRET"));
	assert.deepEqual(await redis.keys(`${name}`), []);
	assert.deepEqual(await redis.keys(`${name}:a:*`), []);
	// What a stranger wrote is a title and a reason, and neither carries a key of this deployment.
	const keys = { "github:acme/web": [issue(5, { state: "not-planned", title: "Export button dead in Safari with hunter2hunter2", why: "It is hunter2hunter2." })] };
	const clean = await while_(makeSameAsks({ redis, key: name }).ask({ project: "web", members: ["github:acme/web"], said }), worker({ name, answers: keys, redact: publishRedactor(["hunter2hunter2"]) }));
	assert.equal(clean.found.length, 1);
	assert.ok(!JSON.stringify(clean).includes("hunter2"), JSON.stringify(clean));
});

test("nobody serves it: the page waits no longer than it says, and the ask is taken back", { skip }, async () => {
	const name = `${KEY}:b`;
	const calls = [];
	const other = worker({ name, answers: { "github:acme/web": [issue(1)] }, calls, members: ["github:acme/other"] });
	const without = worker({ name, answers: { "github:acme/web": [issue(1)] }, calls, serves: () => false });
	const started = Date.now();
	const got = await while_(makeSameAsks({ redis, key: name }).ask({ project: "web", members: ["github:acme/web"], said }), other, without);
	assert.deepEqual(got, { found: [], unread: [{ member: "github:acme/web", why: "no-host" }] });
	assert.ok(Date.now() - started >= SAME_ASK_MS - 50);
	assert.deepEqual([calls, await redis.exists(name)], [[], 0]);
});

test("a page that went on ends its ask at once, and an old ask is answered by nobody", { skip }, async () => {
	const name = `${KEY}:c`;
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 150);
	const started = Date.now();
	const got = await makeSameAsks({ redis, key: name }).ask({ project: "web", members: ["github:acme/web"], said, signal: stop.signal });
	assert.ok(Date.now() - started < 1_500);
	assert.deepEqual([got.unread[0].why, await redis.exists(name)], ["no-host", 0]);
	const [seconds] = await redis.time();
	await redis.hset(name, "0123456789abcdef", textOf({ at: Number(seconds) * 1000 - SAME_ASK_MS - 1_500 }), "0123456789abcdee", "{ not an ask");
	const calls = [];
	await worker({ name, answers: { "github:acme/web": [] }, calls }).tick();
	assert.deepEqual(calls, []);
});

test("a forge is asked so often a minute and no more, over every worker, and never with its hour nearly used", { skip }, async () => {
	const name = `${KEY}:d`;
	const now = async () => 120_000;
	const asks = makeSameAsks({ redis, key: name, now });
	const row = async () => { const raw = textOf({ at: 119_000 }); await redis.hset(name, "0123456789abcdef", raw); return { raw, ask: sameAskOf(raw) }; };
	await redis.set(sameCountKey("github", 2, name), String(SAME_ASKS_A_MINUTE - 1), "PX", 5_000);
	assert.equal(await asks.take(await row()), "mine");
	assert.equal(await asks.take(await row()), "rate");
	const taken = await row();
	await redis.hdel(name, "0123456789abcdef");
	assert.equal(await asks.take(taken), null, "another had it");
	const rate = workRateKey("gitlab");
	const before = await redis.get(rate);
	try {
		await redis.set(rate, String(SAME_BUDGET_FLOOR - 1), "PX", 5_000);
		const raw = textOf({ at: 119_000, member: "gitlab:acme/web" });
		await redis.hset(name, "0123456789abcdef", raw);
		assert.equal(await asks.take({ raw, ask: sameAskOf(raw) }), "low");
	} finally {
		if (before === null) await redis.del(rate); else await redis.set(rate, before, "PX", 60_000);
	}
	// GitHub counts a search with its GraphQL calls, which the looks at pull requests are none of: by its own word, until that hour is over.
	await redis.set(sameCountKey("github", 2, name), "0", "PX", 5_000);
	await asks.left("github", SAME_BUDGET_FLOOR - 1, 120_000 + 30_000);
	assert.equal(await asks.take(await row()), "low");
	assert.deepEqual(["github", "gitlab", "forgejo"].map((kind) => sameLeftKey(kind)), ["tasks:same:left:github", "work:rate:gitlab", "work:rate:forgejo"], "GitHub counts a search apart from the looks at pull requests");
	const left = await redis.pttl(sameLeftKey("github", name));
	assert.ok(left > 25_000 && left <= 30_000, String(left));
	for (const reset of [null, 1, 120_000 + 90 * 60_000]) { await asks.left("github", SAME_BUDGET_FLOOR, reset); assert.ok(await redis.pttl(sameLeftKey("github", name)) <= SAME_KEEP_MS, String(reset)); }
	assert.equal(await asks.take(await row()), "mine");
	const answers = { "github:acme/web": Object.assign(new Error("secondary limit"), { status: 403 }) };
	const logs = [];
	const got = await while_(makeSameAsks({ redis, key: `${KEY}:e` }).ask({ project: "web", members: ["github:acme/web"], said }), worker({ name: `${KEY}:e`, answers, logs }));
	assert.deepEqual(got.unread, [{ member: "github:acme/web", why: "rate" }]);
	assert.deepEqual(logs, [["same_task_unread", { kind: "github", code: 403 }]], "and no log line holds a word of it");
	// What the forge says is left, on the way of a search, is what the next ask goes by.
	const low = `${KEY}:left`;
	await while_(makeSameAsks({ redis, key: low }).ask({ project: "web", members: ["github:acme/web"], said }), worker({ name: low, answers: { "github:acme/web": [] }, budget: [SAME_BUDGET_FLOOR - 1, Date.now() + 60_000] }));
	assert.equal(await redis.get(sameLeftKey("github", low)), String(SAME_BUDGET_FLOOR - 1));
});

test("more asks than stand at once are not put there, and what stands goes by itself", { skip }, async () => {
	const name = `${KEY}:f`;
	await redis.hset(name, ...Array.from({ length: 40 }, (_, i) => [`${i}`.padStart(16, "0"), "x"]).flat());
	assert.deepEqual((await makeSameAsks({ redis, key: name }).ask({ project: "web", members: ["github:acme/web"], said })).unread, [{ member: "github:acme/web", why: "rate" }]);
	await redis.del(name);
	const stop = new AbortController();
	const asked = makeSameAsks({ redis, key: name }).ask({ project: "web", members: ["github:acme/web"], said, signal: stop.signal });
	await new Promise((r) => setTimeout(r, 60));
	const left = await redis.pttl(name);
	assert.ok(left > 0 && left <= SAME_KEEP_MS, String(left));
	stop.abort();
	await asked;
	assert.deepEqual(await makeSameAsks({ redis, key: name }).ask({ project: "web", members: [], said }), { found: [], unread: [] });
	assert.equal(await redis.exists(sameAnswerKey("0123456789abcdef", name)), 0);
});

test("one worker answers no more than four at once, and a slow forge holds up nobody else's", { skip }, async () => {
	const name = `${KEY}:g`;
	let open = 0;
	let most = 0;
	const answers = { "github:acme/web": async () => { open++; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 120)); open--; return []; } };
	const asks = makeSameAsks({ redis, key: name });
	const taker = worker({ name, answers });
	const timer = setInterval(() => void taker.tick(), 25);
	try {
		const all = await Promise.all(Array.from({ length: 7 }, () => asks.ask({ project: "web", members: ["github:acme/web"], said })));
		assert.ok(all.every((got) => got.unread.length === 0));
		assert.ok(most <= SAME_ASKS_AT_ONCE && most >= 2, String(most));
	} finally {
		clearInterval(timer);
		taker.close();
	}
});

test("every title that is kept is on its repository's list, newest first, a closed task's too; one that went is not read", { skip }, async () => {
	const prefix = `${KEY}:work:`;
	let at = Date.now();
	const store = makeWorkStore({ redis, prefix, now: () => at });
	assert.equal(await store.noteTitle("github:acme/web#1", "Export button dead", { openedBy: "octo" }), "ok");
	at += 10;
	await store.noteTitle("github:acme/web#2", "Dark mode");
	await store.noteTitle("github:acme/api#3", "A call that hangs");
	await store.noteTitle("gitlab:acme/web!4", "A change of theirs");
	at += 10;
	assert.equal(await store.keepTitle("github:acme/web#1"), "ok");
	assert.deepEqual(await readTitlesIn(redis, ["github:Acme/Web", "github:acme/api"], { prefix }), [{ item: "github:acme/web#1", title: "Export button dead" }, { item: "github:acme/web#2", title: "Dark mode" }, { item: "github:acme/api#3", title: "A call that hangs" }]);
	assert.deepEqual(await readTitlesIn(redis, ["gitlab:acme/web"], { prefix }), [{ item: "gitlab:acme/web!4", title: "A change of theirs" }]);
	assert.deepEqual(await readTitlesIn(redis, ["github:acme/none"], { prefix }), []);
	await redis.del(workTitleKey("github:acme/web#1", prefix));
	assert.deepEqual((await readTitlesIn(redis, ["github:acme/web"], { prefix })).map((r) => r.item), ["github:acme/web#2"]);
	assert.equal(await store.keepTitle("github:acme/web#1"), "none");
	const list = workTitlesKey("github:acme/web", prefix);
	const ttl = await redis.pttl(list);
	assert.ok(ttl > WORK_KEPT_MS - 60_000 && ttl <= WORK_KEPT_MS);
	// Past a title's own life, and past the most that are listed, the oldest go.
	at += WORK_KEPT_MS + 1_000;
	await store.noteTitle("github:acme/web#5", "Much later");
	assert.deepEqual(await redis.zrange(list, 0, -1), ["github:acme/web#5"]);
	await redis.zadd(list, ...Array.from({ length: WORK_TITLES_LISTED + 5 }, (_, i) => [at + i, `github:acme/web#${100 + i}`]).flat());
	at += 10_000;
	await store.noteTitle("github:acme/web#6", "And one more");
	assert.deepEqual([await redis.zcard(list), await redis.zscore(list, "github:acme/web#5")], [WORK_TITLES_LISTED, null]);
});

test("the recorded answers hold nobody's address", () => {
	for (const name of ["github", "gitlab", "forgejo"]) assert.doesNotMatch(readFileSync(new URL(`./fixtures/same-task-lab/${name}.json`, import.meta.url), "utf8").replaceAll("drill@example.invalid", ""), /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, name);
});
