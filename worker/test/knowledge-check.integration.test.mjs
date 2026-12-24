import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, freshnessOf, sourceKey } from "../src/knowledge.mjs";
import { KNOWLEDGE_READS_A_DAY, makeKnowledgeCheck, RETRY_MS } from "../src/knowledge-check.mjs";
import { KNOWLEDGE_ASK_MS, KNOWLEDGE_HOSTS_A_SOURCE, KNOWLEDGE_LOOKS_KEY, KNOWLEDGE_LOOKS_MAX, KNOWLEDGE_UNWANTED_MS, knowledgeClaimKey, knowledgeReadsKey, makeKnowledgeLooks } from "../src/knowledge-looks.mjs";

// Issue #1317: the daily check against a real Valkey: which host reads what, how often, and what a failure leaves standing.
// Gated on VALKEY_TEST_URL (required in CI).
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("knowledge-check.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const [A, B, C1, C2] = ["a", "b", "1", "2"].map((x) => x.repeat(40));
const WEB = { repo: "github:acme/web", path: "package.json" };
const API = { repo: "gitlab:acme/api", path: "README.md" };
const SHOP = { folder: "/srv/shop", path: "run.md" };
const PROJECTS = [{ id: "web", members: ["github:acme/web", "gitlab:acme/api", "/srv/shop"] }];

async function bench(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const clear = async () => {
		const keys = await redis.keys("knowledge:*");
		if (keys.length > 0) await redis.del(...keys);
	};
	await clear();
	t.after(async () => { await clear(); redis.disconnect(); });
	const clock = { now: Date.parse("2026-12-10T10:00:00Z") };
	const now = () => clock.now;
	const looks = makeKnowledgeLooks({ redis, now });
	const world = { sources: [WEB], tip: { "github:acme/web": { commit: C1, files: { "package.json": A } }, "gitlab:acme/api": { commit: C1, files: { "README.md": A } } }, folders: { "/srv/shop": { commit: C1, files: { "run.md": A } } } };
	const answers = () => world.sources.map((s, i) => ({ id: `a${i}`, projects: ["web"], sources: [{ ...s, sha: A }], adopted: { at: "2026-12-01T10:00:00.000Z", by: "sam" } }));
	const host = (name, { serves = ["github"], folders = [], over = {} } = {}) => {
		const reads = [];
		const said = [];
		const check = makeKnowledgeCheck({
			looks, host: name, answers, projects: () => PROJECTS, serves: (kind) => serves.includes(kind), hasFolder: async (folder) => folders.includes(folder), now, log: (...x) => said.push(x),
			readRepository: async ({ kind, repo, paths, known }) => {
				reads.push([`${kind}:${repo}`, paths, known]);
				const tip = world.tip[`${kind}:${repo}`];
				if (tip.throws) throw tip.throws;
				if (tip.why) return { state: "unread", why: tip.why };
				return tip.commit === known ? { state: "same", commit: known } : { state: "read", commit: tip.commit, files: new Map(paths.map((p) => [p, tip.files[p] ?? null])) };
			},
			readFolder: async ({ folder, paths }) => { reads.push([folder, paths]); const f = (world.copies?.[name] ?? world.folders)[folder]; return { state: "read", commit: f.commit, files: new Map(paths.map((p) => [p, f.files[p] ?? null])) }; },
			...over,
		});
		return { ...check, reads, said };
	};
	const stands = async (source = WEB) => freshnessOf(answers().find((a) => sourceKey(a.sources[0]) === sourceKey(source)), await looks.read(), { now: clock.now });
	return { redis, looks, world, host, clock, stands };
}
const opts = { skip, timeout: 30_000 };

test("one host reads a repository once a day, and a changed file makes its answer stale until it is put back (live Valkey)", opts, async (t) => {
	const { world, host, clock, stands } = await bench(t);
	const [one, two] = [host("mini1"), host("mini2")];
	await Promise.all([one.sweep(), two.sweep()]);
	assert.equal(one.reads.length + two.reads.length, 1, "two hosts at once: one reads");
	assert.deepEqual([(await stands()).stale, (await stands()).sources[0].state], [false, "same"]);
	clock.now += DAY_MS - 1;
	assert.equal(await one.sweep() + await two.sweep(), 0, "not twice a day");
	clock.now += 1;
	world.tip["github:acme/web"] = { commit: C2, files: { "package.json": B } };
	await one.sweep();
	assert.deepEqual((await stands()).why, ["changed"]);
	clock.now += DAY_MS;
	world.tip["github:acme/web"] = { commit: C1, files: { "package.json": A } };
	await one.sweep();
	assert.equal((await stands()).stale, false);
	clock.now += DAY_MS;
	await one.sweep();
	assert.equal(one.reads.at(-1)[2], C1, "the tip it read last is named, so an unmoved one is not fetched");
	assert.deepEqual([(await stands()).stale, (await stands()).sources[0].at], [false, clock.now]);
});

test("a host with nothing to read claims nothing, and one that cannot read a repository does not answer for the one that can (live Valkey)", opts, async (t) => {
	const { redis, world, host, clock, stands } = await bench(t);
	world.sources = [WEB, SHOP];
	const none = host("none", { serves: [] });
	await none.sweep();
	assert.deepEqual([none.reads, await redis.keys("knowledge:*")], [[], []]);
	// A worker whose credential covers another repository of the same forge sweeps first.
	const wrong = host("wrong", { over: { readRepository: async () => { throw Object.assign(new Error("no"), { status: 404 }); } } });
	await wrong.sweep();
	assert.deepEqual([(await stands()).stale, (await stands()).sources[0].state], [false, "unread"]);
	const right = host("right", { folders: ["/srv/shop"] });
	world.tip["github:acme/web"].files["package.json"] = B;
	await right.sweep();
	assert.deepEqual(right.reads.map((r) => r[0]), ["github:acme/web", "/srv/shop"]);
	assert.deepEqual([(await stands()).why, (await stands(SHOP)).stale], [["changed"], false]);
	clock.now += RETRY_MS;
	await wrong.sweep();
	assert.deepEqual((await stands()).why, ["changed"], "its own failure changes nothing");
});

test("a read that fails keeps what was read and is tried again after six hours, and the answer says since when (live Valkey)", opts, async (t) => {
	const { world, host, clock, stands } = await bench(t);
	const one = host("mini1");
	world.tip["github:acme/web"].files["package.json"] = B;
	await one.sweep();
	const read = clock.now;
	world.tip["github:acme/web"] = { why: "no-answer" };
	for (let i = 0; i < 12; i++) { clock.now += RETRY_MS; await one.sweep(); }
	const got = await stands();
	assert.deepEqual([got.why, got.unreadSince, got.sources[0].at, got.sources[0].why], [["changed"], read, read, "no-answer"]);
	const tries = one.reads.length;
	clock.now += RETRY_MS - 1;
	await one.sweep();
	assert.equal(one.reads.length, tries);
});

test("a day reads 300 sources of a lane, the longest not looked at first, and one lane never waits for another (live Valkey)", opts, async (t) => {
	const { redis, world, host, clock, looks } = await bench(t);
	world.sources = [...Array.from({ length: 320 }, (_, i) => ({ ...WEB, path: `f${i}` })), API, SHOP];
	const all = host("mini1", { serves: ["github", "gitlab"], folders: ["/srv/shop"] });
	assert.equal(await all.sweep(), KNOWLEDGE_READS_A_DAY + 2);
	const first = new Set(all.reads.filter((r) => r[0] === "github:acme/web").flatMap((r) => r[1]));
	assert.equal(first.size, 300);
	clock.now += 60_000;
	assert.equal(await all.sweep(), 0, "the day's count is used");
	await redis.del(knowledgeReadsKey("github"));
	all.reads.length = 0;
	assert.equal(await all.sweep(), 20);
	assert.ok(all.reads.flatMap((r) => r[1]).every((path) => !first.has(path)));
	assert.equal((await looks.read()).size, 322);
	assert.ok(Number(await redis.pttl(knowledgeReadsKey("github"))) > DAY_MS - 60_000);
});

test("sources nobody can read go to the back of the line (live Valkey)", opts, async (t) => {
	const { redis, world, host, clock } = await bench(t);
	world.sources = [...Array.from({ length: 300 }, (_, i) => ({ ...WEB, path: `f${i}` })), API];
	world.tip["github:acme/web"] = { why: "refused" };
	const one = host("mini1", { serves: ["github"] });
	await one.sweep();
	await redis.del(knowledgeReadsKey("github"));
	clock.now += DAY_MS;
	world.sources.push({ ...WEB, path: "new" });
	one.reads.length = 0;
	await one.sweep();
	assert.ok(one.reads.flatMap((r) => r[1]).includes("new"), "a new source is read the day it is named");
});

test("a claim is let go with the sweep and ends with its worker, and a stopped read keeps nothing (live Valkey)", opts, async (t) => {
	const { redis, looks, host } = await bench(t);
	const one = host("mini1");
	const release = await looks.claim("github");
	assert.equal(await looks.claim("github"), null);
	await one.sweep();
	assert.equal(one.reads.length, 0);
	assert.ok(Number(await redis.pttl(knowledgeClaimKey("github"))) > 0);
	await release();
	let stop;
	const stopping = host("mini2", { over: { readRepository: async () => { stop(); return { state: "read", commit: C1, files: new Map([["package.json", B]]) }; } } });
	stop = () => stopping.close();
	await stopping.sweep();
	assert.equal((await looks.read()).size, 0);
	assert.equal(await redis.exists(knowledgeClaimKey("github")), 0);
});

test("two copies of a folder: the one that differs holds the answer back (live Valkey)", opts, async (t) => {
	const { world, host, stands } = await bench(t);
	world.sources = [SHOP];
	world.copies = { mini2: { "/srv/shop": { commit: C2, files: { "run.md": B } } } };
	await host("mini1", { folders: ["/srv/shop"] }).sweep();
	assert.equal((await stands(SHOP)).stale, false);
	await host("mini2", { folders: ["/srv/shop"] }).sweep();
	const got = await stands(SHOP);
	assert.deepEqual([got.why, got.sources[0].host], [["changed"], "mini2"]);
});

test("an ask is answered by a host that can, of a project's own member alone, outside the day's count (live Valkey)", opts, async (t) => {
	const { redis, looks, world, host, clock } = await bench(t);
	const one = host("mini1", { folders: ["/srv/shop"] });
	const other = host("mini2", { serves: ["gitlab"] });
	const id = await looks.ask([WEB, SHOP, { repo: "github:other/secret", path: "x" }]);
	assert.equal(await other.answerAsks(), 0);
	assert.equal(await one.answerAsks(), 2);
	assert.deepEqual(one.reads.map((r) => r[0]), ["github:acme/web", "/srv/shop"], "never the repository of no project");
	const row = (await looks.read()).get(sourceKey(WEB))[0];
	assert.deepEqual([row.ask, row.sha, row.commit, row.host], [id, A, C1, "mini1"]);
	assert.equal(await one.answerAsks(), 0, "once");
	assert.equal(await redis.exists(knowledgeReadsKey("github")), 0);
	world.tip["github:acme/web"].files["package.json"] = B;
	await looks.ask([WEB]);
	await one.answerAsks();
	assert.equal((await looks.read()).get(sourceKey(WEB))[0].sha, B, "an ask reads the same tip again");
	await looks.ask([WEB]);
	clock.now += KNOWLEDGE_ASK_MS + 2 * 60_000 + 1;
	assert.equal(await one.answerAsks(), 0, "an old ask is nobody's");
	await redis.hset("knowledge:asks", sourceKey(API), JSON.stringify({ id, at: clock.now, ...WEB }));
	assert.deepEqual(await looks.asks().then((a) => a.map((x) => x.key)).then((keys) => keys.includes(sourceKey(API))), false, "an ask filed under another source");
});

test("the looks stay bounded: nothing nobody names for a week, eight hosts a source, and no new row past the most (live Valkey)", opts, async (t) => {
	const { redis, looks, clock } = await bench(t);
	const row = (over = {}) => ({ at: clock.now, triedAt: clock.now, sha: A, commit: C1, ...over });
	for (let i = 0; i < KNOWLEDGE_HOSTS_A_SOURCE + 2; i++) await looks.keep(`h${i}`, [[sourceKey(WEB), row({ at: clock.now + i })]]);
	await looks.keep("h0", [[sourceKey(API), row()]]);
	await looks.prune(new Set([sourceKey(WEB)]));
	assert.deepEqual((await looks.read()).get(sourceKey(WEB)).map((r) => r.host).sort(), ["h2", "h3", "h4", "h5", "h6", "h7", "h8", "h9"]);
	assert.equal((await looks.read()).has(sourceKey(API)), true, "read for an answer that is being written");
	clock.now += KNOWLEDGE_UNWANTED_MS + 1;
	await looks.prune(new Set([sourceKey(WEB)]));
	assert.deepEqual([...(await looks.read()).keys()], [sourceKey(WEB)], "what is named stays, however old");
	await redis.eval(`for i=1,tonumber(ARGV[1]) do redis.call("HSET",KEYS[1],"x"..i,"1") end; return 1`, 1, KNOWLEDGE_LOOKS_KEY, String(KNOWLEDGE_LOOKS_MAX));
	assert.equal(await looks.keep("new", [[sourceKey(API), row()]]), 0);
	assert.equal(await looks.keep("h9", [[sourceKey(WEB), row()]]), 1, "a row that is there is still renewed");
	assert.equal((await looks.read()).get(sourceKey(WEB)).length, 8, "and a field that is none is passed over");
});
