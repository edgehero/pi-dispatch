import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PROJECT_VIEWS_MAX, PROJECT_VIEW_DEFAULT_ID, PROJECT_VIEW_PROPOSALS_MAX, PROJECT_VIEW_PROPOSAL_MS, judgeProjectView } from "../src/project-view.mjs";
import { PROJECT_VIEWS_GONE_MS, makeProjectViewFiles } from "../src/project-view-files.mjs";
import { projectViewFilesOf, projectViewsInForce } from "../src/project-view-read.mjs";
import { PROJECT_VIEWS_PROJECTS_KEY, makeProjectViewAudit, makeProjectViewStore, projectViewDigest, projectViewKeys } from "../src/project-view-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328: a project's views against a real Valkey: who may write what, over what, and what a proposal can never do.
// Gated on VALKEY_TEST_URL (required in CI).
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("project-view-store.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const P = "views-lab";
const SAM = { kind: "person", name: "sam" };
const BOT = { kind: "agent", name: "planner" };
const spec = (id, over = {}) => ({ id, layout: "table", source: "work", ...over });
const digest = (s) => projectViewDigest(judgeProjectView(s).view);

async function bench(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const clear = () => redis.del(...Object.values(projectViewKeys(P)), ...Object.values(projectViewKeys("other")), PROJECT_VIEWS_PROJECTS_KEY);
	await clear();
	t.after(async () => { await clear(); redis.disconnect(); });
	const logsDir = tempDir("pviews-");
	const clock = { now: Date.parse("2026-12-20T10:00:00Z") };
	const audit = makeProjectViewAudit({ logsDir });
	const store = makeProjectViewStore({ redis, audit, now: () => clock.now });
	const rows = () => (existsSync(audit.dir) ? readdirSync(audit.dir).flatMap((f) => readFileSync(join(audit.dir, f), "utf8").trim().split("\n").map((l) => JSON.parse(l))) : []);
	return { redis, store, clock, audit, rows };
}

test("a view is made, changed over what was seen, and deleted, each with its row first", { skip }, async (t) => {
	const { store, rows } = await bench(t);
	assert.deepEqual(await store.read(P), { views: [], default: null, repository: null, proposals: { list: [] } });
	assert.equal((await store.set(P, spec("a", { title: "Secret title" }), { by: SAM })).outcome, "applied");
	assert.equal((await store.set(P, spec("a", { title: "Secret title" }), { by: SAM, expect: digest(spec("a", { title: "Secret title" })) })).outcome, "unchanged");
	assert.equal((await store.set(P, spec("a", { limit: 5 }), { by: SAM })).outcome, "stale", "a new one never lands on one that is there");
	assert.equal((await store.set(P, spec("a", { limit: 5 }), { by: SAM, expect: digest(spec("a", { title: "Secret title" })) })).outcome, "applied");
	const [held] = (await store.read(P)).views;
	assert.deepEqual([held.id, held.by, held.at, held.spec.limit, held.digest], ["a", SAM, "2026-12-20T10:00:00.000Z", 5, digest(spec("a", { limit: 5 }))]);
	assert.equal((await store.remove(P, "a", { by: SAM, expect: "0".repeat(16) })).outcome, "stale");
	assert.equal((await store.remove(P, "a", { by: SAM, expect: held.digest })).outcome, "applied");
	assert.equal((await store.remove(P, "a", { by: SAM, expect: held.digest })).outcome, "missing");
	assert.deepEqual(rows().map((r) => r.outcome), ["set", "set", "deleted"]);
	assert.doesNotMatch(JSON.stringify(rows()), /Secret/, "a row says which view and never its words");
});

test("a change whose row cannot be written is not made", { skip }, async (t) => {
	const { redis, clock } = await bench(t);
	const store = makeProjectViewStore({ redis, now: () => clock.now, audit: { append: () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } } });
	for (const act of [() => store.set(P, spec("a"), { by: SAM }), () => store.propose(P, spec("a"), { by: BOT }), () => store.setRepository(P, "github:acme/web", { by: SAM })]) await assert.rejects(act, { code: "ENOSPC" });
	assert.deepEqual(await redis.mget(projectViewKeys(P).views, projectViewKeys(P).proposals), [null, null]);
	assert.equal((await redis.exists(projectViewKeys(P).lock)), 0, "and the lock is given back");
});

test("an agent proposes and never adopts: not through set, adopt, dismiss or the repository", { skip }, async (t) => {
	const { store } = await bench(t);
	for (const by of [BOT, { kind: "chat", name: "sam" }, { kind: "job", name: "gh-1" }, { kind: "resident", name: "watcher" }]) {
		assert.equal((await store.set(P, spec("a"), { by })).outcome, "refused");
		assert.equal((await store.setRepository(P, "github:acme/web", { by })).outcome, "refused");
		const got = await store.propose(P, spec(`by-${by.kind}`), { by });
		assert.equal(got.outcome, "applied");
		assert.equal((await store.adopt(P, got.key, { by, digest: got.digest })).outcome, "refused");
		assert.equal((await store.dismiss(P, got.key, { by })).outcome, "refused");
		assert.equal((await store.setDefault(P, `by-${by.kind}`, { by })).outcome, "missing", "nor open the project with what waits");
	}
	assert.equal((await store.propose(P, spec("a"), { by: SAM })).outcome, "refused", "a person makes a view, and proposes none");
	await assert.rejects(store.propose(P, spec("a"), { by: { kind: "root" } }), { code: "invalid" });
	const now = await store.read(P);
	assert.deepEqual([now.views, now.default, now.proposals.list.length], [[], null, 4]);
});

test("a person adopts a proposal in one step, and it says who made it", { skip }, async (t) => {
	const { store, rows } = await bench(t);
	const { key, digest: seen } = await store.propose(P, spec("lanes"), { by: BOT });
	assert.equal((await store.adopt(P, key, { by: SAM, digest: "0".repeat(16) })).outcome, "stale");
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen })).outcome, "applied");
	const now = await store.read(P);
	assert.deepEqual([now.views[0].by, now.views[0].adoptedBy, now.proposals.list], [BOT, SAM, []]);
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen })).outcome, "missing");
	assert.deepEqual(rows().map((r) => r.outcome), ["proposed", "adopted", "taken-off"]);
});

test("a proposal named after a view never overwrites it, unless the person says which one it replaces", { skip }, async (t) => {
	const { store } = await bench(t);
	await store.set(P, spec("a", { limit: 7 }), { by: SAM });
	const { key, digest: seen } = await store.propose(P, spec("a", { limit: 9 }), { by: BOT });
	assert.equal((await store.read(P)).views[0].spec.limit, 7, "asking changes nothing");
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen })).outcome, "taken");
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen, replace: "0".repeat(16) })).outcome, "stale");
	assert.equal((await store.read(P)).views[0].spec.limit, 7);
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen, as: "constructor" })).outcome, "invalid");
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen, as: "a-two" })).outcome, "applied");
	const again = await store.propose(P, spec("a", { limit: 11 }), { by: BOT });
	assert.equal((await store.adopt(P, again.key, { by: SAM, digest: again.digest, replace: digest(spec("a", { limit: 7 })) })).outcome, "applied");
	assert.deepEqual((await store.read(P)).views.map((v) => [v.id, v.spec.limit]), [["a", 11], ["a-two", 9]]);
});

test("twelve views and twenty proposals, one more of either refused, and one author's asks of one id are one", { skip }, async (t) => {
	const { store } = await bench(t);
	for (let i = 0; i < PROJECT_VIEWS_MAX; i++) assert.equal((await store.set(P, spec(`v${i}`), { by: SAM })).outcome, "applied");
	assert.equal((await store.set(P, spec("over"), { by: SAM })).outcome, "full");
	assert.equal((await store.set(P, spec("v0", { limit: 3 }), { by: SAM, expect: digest(spec("v0")) })).outcome, "applied", "one that is there can still change");
	for (let i = 0; i < PROJECT_VIEW_PROPOSALS_MAX; i++) assert.equal((await store.propose(P, spec(`p${i}`), { by: BOT })).outcome, "applied");
	assert.equal((await store.propose(P, spec("over"), { by: BOT })).outcome, "full");
	assert.equal((await store.propose(P, spec("p3"), { by: BOT })).outcome, "unchanged");
	assert.equal((await store.propose(P, spec("p3", { limit: 4 }), { by: BOT })).outcome, "applied", "its own newer ask takes the place of the older");
	const { list } = (await store.read(P)).proposals;
	assert.deepEqual([list.length, list[0].id, list[0].spec.limit], [PROJECT_VIEW_PROPOSALS_MAX, "p3", 4]);
	assert.equal((await store.adopt(P, list[0].key, { by: SAM, digest: list[0].digest })).outcome, "full");
	// A job's runs of every day ask once.
	assert.equal((await store.dismiss(P, list[1].key, { by: SAM })).outcome, "applied");
	await store.propose(P, spec("daily"), { by: { kind: "job", name: "gh-1" } });
	assert.equal((await store.propose(P, spec("daily", { limit: 2 }), { by: { kind: "job", name: "gh-2" } })).outcome, "applied");
	assert.equal((await store.read(P)).proposals.list.filter((r) => r.id === "daily").length, 1);
});

test("a proposal stands for thirty days", { skip }, async (t) => {
	const { store, clock, redis } = await bench(t);
	const { key, digest: seen } = await store.propose(P, spec("a"), { by: BOT });
	assert.ok(await redis.pttl(projectViewKeys(P).proposals) > PROJECT_VIEW_PROPOSAL_MS - 60_000);
	clock.now += PROJECT_VIEW_PROPOSAL_MS - 1;
	assert.equal((await store.read(P)).proposals.list.length, 1);
	clock.now += 1;
	assert.equal((await store.read(P)).proposals.list.length, 0);
	assert.equal((await store.adopt(P, key, { by: SAM, digest: seen })).outcome, "missing");
});

test("a project opens with the built-in board, with a view it adopted, and with that board again once the view is deleted", { skip }, async (t) => {
	const { store } = await bench(t);
	assert.equal((await store.setDefault(P, "a", { by: BOT })).outcome, "missing");
	await store.set(P, spec("a"), { by: SAM });
	assert.equal((await store.setDefault(P, "a", { by: BOT, expect: "b" })).outcome, "stale");
	assert.equal((await store.setDefault(P, "a", { by: BOT })).outcome, "applied");
	assert.equal((await store.setDefault(P, "a", { by: BOT })).outcome, "unchanged");
	assert.equal((await store.read(P)).default, "a");
	const gone = await store.remove(P, "a", { by: SAM, expect: digest(spec("a")) });
	assert.equal(gone.wasDefault, true);
	assert.equal((await store.read(P)).default, null);
	assert.equal((await store.setDefault(P, PROJECT_VIEW_DEFAULT_ID, { by: SAM })).outcome, "unchanged");
	assert.equal((await store.set(P, { ...spec("a"), id: PROJECT_VIEW_DEFAULT_ID }, { by: SAM })).outcome, "invalid", "the built-in one is nobody's to change");
});

test("what does not decode, or is a newer release's, is said and written over by nobody", { skip }, async (t) => {
	const { store, redis } = await bench(t);
	const k = projectViewKeys(P);
	for (const [text, word] of [["{", "corrupt"], ["[]", "corrupt"], ['{"v":0}', "corrupt"], ['{"v":1,"views":5}', "corrupt"], ['{"v":2,"views":{}}', "newer"]]) {
		await redis.set(k.views, text);
		await redis.set(k.proposals, text);
		const now = await store.read(P);
		assert.equal(now[word], true, text);
		assert.equal(now.views, undefined, "never none");
		assert.equal((await store.set(P, spec("a"), { by: SAM })).outcome, word);
		assert.equal((await store.propose(P, spec("a"), { by: BOT })).outcome, word);
		assert.equal(await redis.get(k.views), text);
	}
	// One view this release would refuse is named as broken, and a change beside it keeps it as it was.
	const odd = { spec: { id: "odd", layout: "hologram", source: "work" }, by: SAM, at: "2026-12-01T00:00:00.000Z" };
	await redis.set(k.views, JSON.stringify({ v: 1, views: { odd, __proto__x: odd }, default: "odd", repository: null }));
	const now = await store.read(P);
	assert.deepEqual([now.views.length, now.views[0].spec, now.views[0].broken.field], [1, null, "layout"]);
	assert.equal(projectViewsInForce(now, null).default, null);
	assert.equal(projectViewsInForce(now, null).missingDefault, "odd");
	await store.set(P, spec("a"), { by: SAM });
	assert.deepEqual(JSON.parse(await redis.get(k.views)).views.odd, odd);
});

test("two changes at once: one is made, and the other is told to come back", { skip }, async (t) => {
	const { store, redis } = await bench(t);
	const done = await Promise.all(["a", "b", "c"].map((id) => store.set(P, spec(id), { by: SAM })));
	assert.equal(done.filter((d) => d.outcome === "applied").length >= 1, true);
	assert.equal(done.every((d) => ["applied", "busy"].includes(d.outcome)), true);
	assert.equal((await store.read(P)).views.length, done.filter((d) => d.outcome === "applied").length);
	// A writer whose lock ran out writes nothing.
	const slow = makeProjectViewStore({ redis: new Proxy(redis, { get: (r, k) => (k === "hset" ? async (...a) => { await r.set(projectViewKeys(P).lock, "another"); return r.hset(...a); } : typeof r[k] === "function" ? r[k].bind(r) : r[k]) }), audit: { append() {} } });
	assert.equal((await slow.set(P, spec("late"), { by: SAM })).outcome, "stale");
	assert.equal(await redis.get(projectViewKeys(P).lock), "another", "nor takes the other's lock away");
});

const SHA = "a".repeat(40);
const filesOf = (...ids) => ids.map((id) => { const { view } = judgeProjectView(spec(id)); return { id, spec: view, digest: projectViewDigest(view) }; });
function taker(redis, store, clock, over = {}) {
	const reads = [];
	const files = makeProjectViewFiles({ redis, store, host: "w1", now: () => clock.now, projects: () => [{ id: P, members: ["github:acme/web"] }], serves: (kind) => kind === "github",
		readRepository: async ({ signal: _s, ...ask }) => { reads.push(ask); return { state: "read", commit: SHA, branch: "main", views: filesOf("from-file", "a"), refused: [], more: 0 }; }, ...over });
	return { files, reads };
}

test("a repository's files are read for the choice a person made, by one machine, and never change what a person adopted", { skip }, async (t) => {
	const { store, redis, clock } = await bench(t);
	const { files, reads } = taker(redis, store, clock);
	await files.tick();
	assert.deepEqual(reads, [], "no choice, no read");
	await store.set(P, spec("a", { limit: 7 }), { by: SAM });
	assert.equal((await store.setRepository(P, "github:acme/web", { by: SAM })).outcome, "applied");
	await files.tick();
	await files.tick();
	await taker(redis, store, clock, { host: "w2" }).files.tick();
	assert.deepEqual(reads, [{ kind: "github", repo: "acme/web", known: null }]);
	const now = await store.read(P);
	const kept = projectViewFilesOf(await store.files(P), now.repository.repository);
	const force = projectViewsInForce(now, kept);
	assert.deepEqual(force.views.map((v) => [v.id, v.by.kind, v.spec.limit]), [["a", "person", 7], ["from-file", "repository", 50]]);
	assert.deepEqual([force.covered, force.default], [["a"], null], "nor does a file become the one it opens with");
	assert.equal((await store.setDefault(P, "from-file", { by: BOT, files: kept.views.map((v) => v.id) })).outcome, "applied", "someone may choose it");
	assert.equal(projectViewsInForce(await store.read(P), kept).default, "from-file");
	assert.equal(projectViewsInForce(await store.read(P), { ...kept, views: [] }).missingDefault, "from-file", "and a file that went is said");
});

test("a read that failed keeps the last one, and a choice that changed forgets it", { skip }, async (t) => {
	const { store, redis, clock } = await bench(t);
	await store.setRepository(P, "github:acme/web", { by: SAM });
	let answer = { state: "unread", why: "no-answer" };
	const { files } = taker(redis, store, clock, { readRepository: async () => answer });
	const again = async () => { await redis.del(projectViewKeys(P).reading); clock.now += 60_000; await files.tick(); return projectViewFilesOf(await store.files(P), "github:acme/web"); };
	assert.deepEqual([(await again()).state, (await again()).why], ["unread", "no-answer"], "not known, never none");
	answer = { state: "read", commit: SHA, views: filesOf("x"), refused: [], more: 0 };
	assert.equal((await again()).views.length, 1);
	answer = { state: "unread", why: "refused" };
	const held = await again();
	assert.deepEqual([held.state, held.views.length, held.lastTry.why], ["read", 1, "refused"]);
	answer = { state: "same", commit: SHA };
	assert.deepEqual([(await again()).lastTry, (await again()).views.length], [null, 1]);
	assert.equal(projectViewFilesOf(await store.files(P), "github:acme/api"), null, "of another repository nothing is known");
	await store.setRepository(P, null, { by: SAM });
	assert.equal(await store.files(P), null);
	// A read that was under way when the choice changed writes nothing.
	await store.setRepository(P, "github:acme/web", { by: SAM });
	await taker(redis, store, clock, { readRepository: async () => { await store.setRepository(P, null, { by: SAM }); return { state: "read", commit: SHA, views: filesOf("x"), refused: [], more: 0 }; } }).files.tick();
	assert.equal(await store.files(P), null);
});

test("a member that left the project, or a forge this host has no credential for, is not read", { skip }, async (t) => {
	const { store, redis, clock } = await bench(t);
	await store.setRepository(P, "gitlab:acme/api", { by: SAM });
	const { files, reads } = taker(redis, store, clock);
	await files.tick();
	const other = taker(redis, store, clock, { projects: () => [{ id: P, members: ["gitlab:acme/api"] }] });
	await other.files.tick();
	assert.deepEqual([reads, other.reads, await redis.get(projectViewKeys(P).reading)], [[], [], null]);
});

test("what is left of a project goes a week after no projects file names it, and an Undo keeps it", { skip }, async (t) => {
	const { store, redis, clock } = await bench(t);
	await store.set(P, spec("a"), { by: SAM });
	let listed = [];
	const { files } = taker(redis, store, clock, { projects: () => listed });
	await files.tick();
	clock.now += PROJECT_VIEWS_GONE_MS - 1;
	listed = [{ id: P, members: [] }];
	await files.tick();
	clock.now += 10;
	listed = null;
	await files.tick();
	assert.equal((await store.read(P)).views.length, 1, "a file that does not load is no project gone");
	listed = [];
	await files.tick();
	clock.now += PROJECT_VIEWS_GONE_MS;
	await files.tick();
	assert.deepEqual([await redis.exists(projectViewKeys(P).views), await redis.hget(PROJECT_VIEWS_PROJECTS_KEY, P)], [0, null]);
});
