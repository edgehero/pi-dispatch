import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, freshnessOf, sourceKey } from "../src/knowledge.mjs";
import { KNOWLEDGE_READS_A_DAY, makeKnowledgeCheck, RETRY_MS } from "../src/knowledge-check.mjs";
import { KNOWLEDGE_ASK_MS, KNOWLEDGE_ASKS_KEY, KNOWLEDGE_CLAIM_MS, KNOWLEDGE_HOSTS_A_SOURCE, KNOWLEDGE_LOOKS_KEY, KNOWLEDGE_LOOKS_MAX, KNOWLEDGE_UNWANTED_MS, knowledgeClaimKey, knowledgeReadsKey, makeKnowledgeLooks } from "../src/knowledge-looks.mjs";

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

const OWN_KEYS = [KNOWLEDGE_LOOKS_KEY, KNOWLEDGE_ASKS_KEY, knowledgeClaimKey("*"), knowledgeReadsKey("*")];

async function bench(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const clear = async () => {
		// The check's own keys alone: the notes of a project (knowledge-notes.integration) stand beside them in one Valkey.
		const keys = (await Promise.all(OWN_KEYS.map((pattern) => redis.keys(pattern)))).flat();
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
	const stands = async (source = WEB) => freshnessOf(answers().find((a) => sourceKey(a.sources[0]) === sourceKey(source)), await looks.read(), { now: clock.now, projects: PROJECTS });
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
	assert.deepEqual([none.reads, (await Promise.all(OWN_KEYS.map((pattern) => redis.keys(pattern)))).flat()], [[], []]);
	// A worker whose credential covers another repository of the same forge sweeps first.
	const wrong = host("wrong", { over: { readRepository: async () => { throw Object.assign(new Error("no"), { status: 404 }); } } });
	await wrong.sweep();
	assert.deepEqual([(await stands()).stale, (await stands()).sources[0].state], [false, "unread"]);
	const right = host("right", { folders: ["/srv/shop"] });
	world.tip["github:acme/web"].files["package.json"] = B;
	await right.sweep();
	assert.deepEqual(right.reads.map((r) => r[0]).sort().reverse(), ["github:acme/web", "/srv/shop"]);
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
	const claim = await looks.claim("github");
	assert.equal(await looks.claim("github"), null);
	await one.sweep();
	assert.equal(one.reads.length, 0);
	assert.ok(Number(await redis.pttl(knowledgeClaimKey("github"))) > 0);
	await claim.release();
	let stop;
	const stopping = host("mini2", { over: { readRepository: async () => { stop(); return { state: "read", commit: C1, files: new Map([["package.json", B]]) }; } } });
	stop = () => stopping.close();
	await stopping.sweep();
	assert.equal((await looks.read()).size, 0);
	assert.equal(await redis.exists(knowledgeClaimKey("github")), 0);
});

test("a forge that hangs delays its own lane alone: the others are read, its claim is renewed, and the next sweep does not wait for it (live Valkey)", opts, async (t) => {
	const { redis, world, host, clock, looks } = await bench(t);
	world.sources = [WEB, { ...WEB, repo: "github:acme/web2" }, API, SHOP];
	let answer;
	const hung = new Promise((resolve) => { answer = resolve; });
	const read = [];
	const gone = new Promise(() => {});
	const slow = host("mini1", { serves: ["github", "gitlab"], over: {
		projects: () => [{ id: "web", members: ["github:acme/web", "github:acme/web2", "gitlab:acme/api", "/srv/shop", "/mnt/gone"] }], renewMs: 20,
		hasFolder: async () => true,
		readRepository: async ({ kind, repo, paths }) => { read.push(`${kind}:${repo}`); if (kind === "github") await hung; return { state: "read", commit: C1, files: new Map(paths.map((p) => [p, A])) }; },
	} });
	const rowOf = async (source) => (await looks.read()).get(sourceKey(source))?.length ?? 0;
	const until = async (what) => { for (let i = 0; i < 200 && !(await what()); i++) await new Promise((resolve) => setTimeout(resolve, 10)); assert.ok(await what(), String(what)); };
	const sweep = slow.sweep();
	await until(async () => (await rowOf(API)) === 1 && (await rowOf(SHOP)) === 1);
	// The claim of the lane that hangs: about to end, and kept by its own worker. It ends within what `until` waits, and not before a busy machine
	// comes round to the renewal.
	await redis.pexpire(knowledgeClaimKey("github"), 1_000);
	await until(async () => Number(await redis.pttl(knowledgeClaimKey("github"))) > KNOWLEDGE_CLAIM_MS - 5_000);
	await new Promise((resolve) => setTimeout(resolve, 100));
	const other = host("mini2");
	assert.equal(await other.sweep(), 0, "nobody else takes the lane under it");
	clock.now += DAY_MS;
	assert.equal(await slow.sweep(), 2, "the next sweep reads the other lanes and leaves that one");
	assert.deepEqual(read.filter((r) => r.startsWith("github")), ["github:acme/web"]);
	// Lost all the same (a worker that slept past its claim): it stops at its next repository.
	await redis.set(knowledgeClaimKey("github"), "another worker's", "PX", 5_000);
	await new Promise((resolve) => setTimeout(resolve, 60));
	answer();
	await sweep;
	assert.deepEqual(read.filter((r) => r.startsWith("github")), ["github:acme/web"]);
	assert.equal(await redis.get(knowledgeClaimKey("github")), "another worker's");
	// A folder on a disk that hangs keeps no forge waiting, in a sweep or in an ask.
	const disk = host("mini3", { over: { projects: () => [{ id: "web", members: ["github:acme/web", "/mnt/gone"] }], hasFolder: () => gone } });
	await redis.del(knowledgeClaimKey("github"), KNOWLEDGE_LOOKS_KEY);
	world.sources = [{ folder: "/mnt/gone", path: "x" }, WEB];
	let asked = 0;
	const dead = host("mini4", { over: { projects: () => [{ id: "web", members: ["github:acme/web", "/mnt/gone"] }], hasFolder: () => { asked += 1; return gone; } } });
	void disk.sweep();
	await until(async () => (await rowOf(WEB)) === 1);
	// The disk is asked once, however many sweeps go by, and the lane beside it is read each day all the same.
	for (let day = 1; day <= 6; day++) {
		clock.now += DAY_MS;
		void dead.sweep();
		await until(async () => dead.reads.length === day);
		// A read is counted before its lane gives the claim back: a next sweep that starts in between leaves the lane alone, and that day has no read.
		await until(async () => (await redis.get(knowledgeClaimKey("github"))) === null);
	}
	assert.equal(asked, 1);
});

test("asks are read side by side: one repository that hangs keeps a person waiting for its own files alone (live Valkey)", opts, async (t) => {
	const { host, looks } = await bench(t);
	const read = [];
	const one = host("mini1", { serves: ["github"], over: {
		projects: () => [{ id: "web", members: ["github:acme/web", "github:acme/hangs"] }],
		readRepository: async ({ repo, paths }) => { read.push(repo); if (repo === "acme/hangs") await new Promise(() => {}); return { state: "read", commit: C1, files: new Map(paths.map((p) => [p, A])) }; },
	} });
	const id = await looks.ask([{ ...WEB, repo: "github:acme/hangs" }, WEB]);
	void one.answerAsks();
	const row = async () => (await looks.read()).get(sourceKey(WEB))?.[0];
	for (let i = 0; i < 200 && !(await row()); i++) await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal((await row())?.ask, id);
	const next = await looks.ask([WEB]);
	assert.equal(await one.answerAsks(), 1, "the next tick answers the next ask, and asks the one that hangs nothing twice");
	assert.equal((await row()).ask, next);
	assert.equal(read.filter((repo) => repo === "acme/hangs").length, 1);
});

test("an answer nobody can read whole is named once by its id, and again after it was mended and broken (live Valkey)", opts, async (t) => {
	const { host } = await bench(t);
	const held = [{ id: "byhand", title: "Tests?", text: "npm test\u{e0041}", projects: ["web"] }, { id: "fine", title: "Port?", text: "8080", projects: ["web"] }];
	const one = host("mini1", { over: { answers: () => held } });
	await one.sweep();
	await one.sweep();
	assert.deepEqual(one.said, [["standing_answer_hidden_character", { id: "byhand", character: "U+E0041" }]]);
	held[0] = { ...held[0], text: "npm test" };
	await one.sweep();
	held[0] = { ...held[0], title: "Tests\u200b?" };
	await one.sweep();
	assert.deepEqual(one.said.at(-1), ["standing_answer_hidden_character", { id: "byhand", character: "U+200B" }]);
	assert.equal(one.said.length, 2);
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
