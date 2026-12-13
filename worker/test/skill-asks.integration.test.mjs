import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSkillAskTaker, SKILL_READS_A_TICK } from "../src/skill-ask-taker.mjs";
import { HOST_SKILLS_ASK, hostSkillsKey, makeSkillReads, repositorySkillsKey, SKILL_ASK_MS, SKILL_ASKS_KEY, SKILL_TAKEN_MS, SKILLS_FRESH_MS, SKILLS_KEEP_MS, SKILLS_UNREAD_FRESH_MS } from "../src/skill-asks.mjs";

// Issue #1355: the asks and the answers of a project's Skills page against a real Valkey: who may have a repository read, how
// often, by how many hosts. Gated on VALKEY_TEST_URL (required in CI).
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("skill-asks.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const WEB = "github:acme/web";
const API = "gitlab:acme/api";
const SHA = "a".repeat(40);
const READ = { state: "read", commit: SHA, branch: "main", skills: [{ name: "fix", file: "fix/SKILL.md", state: "loads", ai: false }], more: 0, unnamed: 0 };

/** A console and worker hosts on one clean keyspace and one clock. */
async function bench(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const clear = async () => {
		const keys = await redis.keys("skills:*");
		if (keys.length > 0) await redis.del(...keys);
	};
	await clear();
	t.after(async () => {
		await clear();
		redis.disconnect();
	});
	const clock = { now: Date.parse("2026-12-13T10:00:00Z") };
	const now = () => clock.now;
	const page = makeSkillReads({ redis, now });
	const worker = (host, over = {}) => {
		const reads = [];
		const said = [];
		const taker = makeSkillAskTaker({
			redis, host, now, members: () => [WEB, API], serves: (kind) => kind === "github", hostPlaces: () => [{ source: "overlay", skills: [], more: 0, unnamed: 0 }],
			readRepository: async ({ signal, ...ask }) => { reads.push(ask); return READ; }, log: (event, fields) => said.push([event, fields]), ...over,
		});
		return { ...taker, reads, said };
	};
	/** Later, for this clock and for Valkey's, which counts an answer's age itself. */
	const later = async (ms) => {
		clock.now += ms;
		for (const key of await redis.keys("skills:repo:*")) await redis.pexpire(key, Math.max(1, Number(await redis.pttl(key)) - ms));
	};
	return { redis, page, worker, later, clock };
}

test("a page asks once, one host reads, and every page after it gets the answer until it is old (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { redis, page, worker, later } = await bench(t);
	const ask = () => page.read({ members: [WEB], ask: true });
	const first = await ask();
	assert.deepEqual([first.repositories.get(WEB), first.asks.get(WEB).state], [null, "waiting"]);
	const [mini1, mini2] = [worker("mini1"), worker("mini2")];
	await Promise.all([mini1.tick(), mini2.tick()]);
	assert.equal(mini1.reads.length + mini2.reads.length, 1, "two hosts that look at once: one has it");
	assert.deepEqual(mini1.reads[0] ?? mini2.reads[0], { kind: "github", repo: "acme/web", known: null });
	const got = await ask();
	assert.equal(got.repositories.get(WEB).skills[0].name, "fix");
	assert.equal(got.asks.has(WEB), false);
	assert.ok(Number(await redis.pttl(repositorySkillsKey(WEB))) <= SKILLS_KEEP_MS);
	await later(SKILLS_FRESH_MS + 1000);
	const again = await ask();
	assert.equal(again.repositories.get(WEB).commit, SHA, "an old answer stands while another is asked for");
	assert.equal(again.asks.get(WEB).state, "waiting");
	const same = worker("mini1", { readRepository: async ({ known }) => ({ state: "same", commit: known, branch: "trunk" }) });
	await same.tick();
	const renewed = (await ask()).repositories.get(WEB);
	assert.deepEqual([renewed.skills[0].name, renewed.branch, renewed.at], ["fix", "trunk", "2026-12-13T10:05:01.000Z"]);
});

test("whoever writes an ask, a host reads a repository only when it is its own projects' and its answer is old (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { redis, worker, clock } = await bench(t);
	const put = (field, value = `p:${clock.now}`) => redis.hset(SKILL_ASKS_KEY, field, value);
	for (const field of ["github:other/secret", "github:../x", "acme/web", "", API, "github:acme/web\nx"]) await put(field);
	await put(WEB, `p:${clock.now - SKILL_ASK_MS - 120_000}`);
	const host = worker("mini1");
	await host.tick();
	assert.deepEqual(host.reads, [], "another's repository, no repository, a forge it holds no credential for, an ask long past");
	await put(WEB);
	await host.tick();
	assert.equal(host.reads.length, 1);
	for (let i = 0; i < 3; i++) {
		await put(WEB);
		await host.tick();
	}
	assert.equal(host.reads.length, 1, "an answer still fresh is not read again, however often it is asked for");
	clock.now += 3_600_000;
	await put(WEB);
	await host.tick();
	assert.equal(host.reads.length, 1, "nor by a clock that ran ahead: its age is Valkey's count");
	assert.deepEqual(Object.keys(await redis.hgetall(SKILL_ASKS_KEY)).includes(WEB), false);
	for (let i = 0; i < SKILL_READS_A_TICK + 3; i++) await put(`github:acme/r${i}`);
	const many = worker("mini2", { members: () => Array.from({ length: 9 }, (_, i) => `github:acme/r${i}`) });
	await many.tick();
	assert.equal(many.reads.length, SKILL_READS_A_TICK, "a look reads a few and leaves the rest for the next one, or another host");
});

test("a repository that did not answer says why, keeps what was read before it, and is tried again sooner (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { page, worker, later } = await bench(t);
	const ask = () => page.read({ members: [WEB], ask: true });
	await ask();
	await worker("mini1", { readRepository: async () => { throw Object.assign(new Error("no key"), { piDispatchConfig: true }); } }).tick();
	const none = await ask();
	assert.deepEqual([none.repositories.get(WEB).state, none.repositories.get(WEB).why], ["unread", "no-credential"]);
	assert.equal(none.asks.has(WEB), false, "not asked again at once");
	await later(SKILLS_UNREAD_FRESH_MS + 1000);
	await ask();
	await worker("mini1").tick();
	assert.equal((await ask()).repositories.get(WEB).state, "read");
	await later(SKILLS_FRESH_MS + 1000);
	await ask();
	const down = worker("mini1", { readRepository: async () => ({ state: "unread", why: "timeout" }) });
	await down.tick();
	const kept = (await ask()).repositories.get(WEB);
	assert.deepEqual([kept.state, kept.skills.length, kept.lastTry.why, kept.at], ["read", 1, "timeout", "2026-12-13T10:01:01.000Z"]);
	assert.deepEqual(down.said, [["repository_skills_read", { kind: "github", state: "unread", why: "timeout" }]], "the log names the forge and the reason, never the repository");
	// A repository whose jobs are refused is an answer too, kept past a read that failed, and asked again as soon.
	await later(SKILLS_FRESH_MS + 1000);
	await ask();
	await worker("mini1", { readRepository: async () => ({ state: "over", commit: "b".repeat(40), reason: "pi-too-large" }) }).tick();
	await later(SKILLS_FRESH_MS + 1000);
	await ask();
	await down.tick();
	const over = (await ask()).repositories.get(WEB);
	assert.deepEqual([over.state, over.reason, over.lastTry.why], ["over", "pi-too-large", "timeout"]);
	await later(SKILLS_UNREAD_FRESH_MS + 1000);
	await ask();
	assert.equal((await page.read({ members: [WEB] })).asks.get(WEB)?.state, "waiting");
});

test("a list the host had no time for is asked for again in a minute and read whole, though the branch has not moved (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { page, worker, later } = await bench(t);
	const ask = () => page.read({ members: [WEB], ask: true });
	const known = [];
	const commit = "c".repeat(40);
	const skill = { name: "fix", file: "fix/SKILL.md", ai: false };
	let busy = true;
	const host = worker("mini1", { readRepository: async (asked) => {
		known.push(asked.known);
		return asked.known === commit ? { state: "same", commit } : { state: "read", commit, skills: [{ ...skill, state: busy ? "busy" : "loads" }], more: 0, unnamed: 0, ...(busy ? { unknown: "busy" } : {}) };
	} });
	await ask();
	await host.tick();
	assert.deepEqual((await ask()).repositories.get(WEB).skills.map(({ state }) => state), ["busy"]);
	busy = false;
	await later(SKILLS_UNREAD_FRESH_MS + 1000);
	await ask();
	await host.tick();
	assert.deepEqual((await ask()).repositories.get(WEB).skills.map(({ state }) => state), ["loads"]);
	await later(SKILLS_FRESH_MS + 1000);
	await ask();
	await host.tick();
	assert.deepEqual(known, [null, null, commit]);
});

test("every host answers for its own overlay and packages, once for one ask (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { redis, page, worker, later } = await bench(t);
	const ask = () => page.read({ hosts: ["mini1", "mini2", "gone"], ask: true });
	await ask();
	let looks = 0;
	const mini1 = worker("mini1", { hostPlaces: () => { looks++; return [{ source: "overlay", skills: READ.skills, more: 0, unnamed: 0 }]; } });
	await mini1.tick();
	await mini1.tick();
	await worker("mini2").tick();
	assert.equal(looks, 1);
	const got = await ask();
	assert.deepEqual([...got.hosts].map(([name, answer]) => [name, answer?.places[0].skills.length ?? null]), [["mini1", 1], ["mini2", 0], ["gone", null]]);
	assert.equal(got.asks.get(HOST_SKILLS_ASK).state, "waiting", "the ask stands for a host that has not looked yet");
	assert.ok(Number(await redis.pttl(hostSkillsKey("mini1"))) > 0);
	await later(SKILL_ASK_MS + 1000);
	const huge = worker("mini1", { hostPlaces: () => Array.from({ length: 6 }, () => ({ source: "overlay", skills: [], more: 0, unnamed: 0, pad: "x".repeat(300_000) })) });
	await ask();
	await huge.tick();
	const cut = (await ask()).hosts.get("mini1");
	assert.deepEqual([cut.places.length, cut.cut], [3, true], "an answer past its bytes says it was cut");
});

test("an ask nobody took and one whose host stopped lapse, the key holds a bounded number, and a refused ask is said (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { redis, page, later, clock } = await bench(t);
	await page.read({ members: [WEB], ask: true });
	await later(SKILL_ASK_MS + 1000);
	assert.equal((await page.read({ members: [WEB] })).asks.get(WEB).at, clock.now - SKILL_ASK_MS - 1000, "a page reads how long it has waited");
	assert.equal((await page.read({ members: [WEB], ask: true })).asks.get(WEB).at, clock.now, "and one past its time is asked again");
	await redis.hset(SKILL_ASKS_KEY, WEB, `t:${clock.now}:mini1`);
	assert.deepEqual((await page.read({ members: [WEB], ask: true })).asks.get(WEB), { state: "taken", at: clock.now, host: "mini1" });
	await later(SKILL_TAKEN_MS + 1000);
	assert.equal((await page.read({ members: [WEB], ask: true })).asks.get(WEB).state, "waiting");
	for (let i = 0; i < 5; i++) await page.read({ members: Array.from({ length: 20 }, (_, n) => `github:acme/r${i}-${n}`), ask: true });
	assert.equal(await redis.hlen(SKILL_ASKS_KEY), 64);
	const refusing = new Proxy(redis, { get: (target, key) => (key === "eval" ? async () => { throw new Error("NOPERM"); } : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
	const denied = await makeSkillReads({ redis: refusing }).read({ members: [WEB], ask: true });
	assert.equal(denied.askFailed, true);
});

test("a worker that stops ends the read it has under way, keeps nothing of it and looks no more (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { redis, page, worker } = await bench(t);
	await page.read({ members: [WEB], ask: true });
	let began;
	const started = new Promise((resolve) => { began = resolve; });
	const host = worker("mini1", { readRepository: ({ signal }) => new Promise((resolve) => { signal.addEventListener("abort", () => resolve({ state: "unread", why: "timeout" })); began(); }) });
	const look = host.tick();
	await started;
	host.close();
	await look;
	assert.equal(await redis.exists(repositorySkillsKey(WEB)), 0);
	assert.deepEqual(host.said, []);
	await host.tick();
});
