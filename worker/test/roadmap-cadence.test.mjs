import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_DUE_KEY, ROADMAP_DUE_STALE_MS, ROADMAP_EVENT_DELAY_MS, ROADMAP_POLL_MS, dailyDueOf, makeRoadmapCadence, roadmapDueJobId } from "../src/roadmap-cadence.mjs";
import { cronRunOf, cronRunPrefixes } from "../src/bullmq-internals.mjs";
import { makeRestingRoadmaps, offRoadmapsOf } from "../src/schedules.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";

// Issue #1254, the cadence: daily at a project's hour and 15 minutes after an event, each due fired once.

const R = (n) => `github:acme/web#${n}`;
const T0 = Date.parse("2026-12-07T05:50:00Z");

/** The few sorted-set and hash commands the cadence uses, in memory, as Valkey answers them. */
function memoryRedis() {
	const z = new Map();
	const h = new Map();
	return {
		z, h,
		async zadd(key, nx, score, member) { if (z.has(member)) return 0; z.set(member, Number(score)); return 1; },
		async zrangebyscore(key, min, max, withScores) { return [...z].filter(([, s]) => s <= Number(max)).sort((a, b) => a[1] - b[1]).flatMap(([m, s]) => [m, String(s)]); },
		async eval(script, n, key, member, score) { if (z.get(member) === Number(score)) { z.delete(member); return 1; } return 0; },
		async zrem(key, member) { return z.delete(member) ? 1 : 0; },
		async hget(key, field) { return h.get(`${key}/${field}`) ?? null; },
		async hset(key, field, value) { h.set(`${key}/${field}`, value); return 1; },
	};
}

function setup({ mode = "keep", hour = undefined, servedHere = true, enqueueFails = false, pending = async () => false, readItems = null, redis = memoryRedis() } = {}) {
	let at = T0;
	const schedule = { schedulerId: "roadmap-web", data: { kind: "local", roadmap: { project: "web" } } };
	const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [], notPlanned: [{ ref: R(3), why: "no" }] } };
	const store = { s: { last: null, facts: { cut: false, repos: [], items: [1, 2, 3].map((n) => ({ ref: R(n) })) } },
		current: async () => ({ id: roadmapId(roadmap), roadmap }), items: async () => store.s.facts, last: async () => store.s.last, setItems: async (p, f) => { store.s.facts = f; } };
	let read = { items: [1, 2, 3].map((n) => ({ ref: R(n) })), repos: [{ member: "github:acme/web", state: "read" }], cut: false };
	const fired = [];
	// Issue #1359: whether the trigger's entry is switched off in the file, which takes its schedule out of `served` too.
	const trigger = { off: false };
	const projects = [{ id: "web", members: ["github:acme/web"], roadmap: { mode, nowLimit: 2, movesPerUpdate: 3, ...(hour !== undefined && { hour }) } }];
	const cadence = makeRoadmapCadence({
		// On a fleet a host that does not serve the trigger holds it as `{ schedulerId, unserved }`, with no data.
		redis, projects: () => projects, resting: () => (trigger.off ? { here: servedHere ? ["web"] : [], all: ["web"] } : { here: [], all: [] }),
		served: () => (trigger.off ? [] : servedHere ? [schedule] : [{ schedulerId: schedule.schedulerId, unserved: "another-host" }]), store, pending,
		readItems: readItems ?? (async () => read), enqueue: async (s, jobId) => { if (enqueueFails) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); fired.push(jobId); }, now: () => at,
	});
	return { redis, cadence, trigger, fired, store, projects, setRead: (r) => { read = r; }, advance: (ms) => { at += ms; }, now: () => at };
}

test("an event makes the roadmap due 15 minutes later, and a later one never pushes it back; only an on roadmap a trigger keeps", async () => {
	const { redis, cadence, advance, projects } = setup();
	assert.equal(await cadence.noteEvent("web", "run-failed"), true);
	assert.equal(redis.z.get("web"), T0 + ROADMAP_EVENT_DELAY_MS);
	advance(5 * 60_000);
	assert.equal(await cadence.noteEvent("web", "run-parked"), false);
	assert.equal(redis.z.get("web"), T0 + ROADMAP_EVENT_DELAY_MS, "the first event's due stands");
	assert.equal(await cadence.noteEvent("other", "run-failed"), false, "no such project");
	// The run may have ended on a host that does not serve the trigger: its event still counts, for the serving host.
	const elsewhere = setup({ servedHere: false });
	assert.equal(await elsewhere.cadence.noteEvent("web", "run-failed"), true);
	assert.equal(await cadence.noteEvent("web", "something-else"), false, "not an event");
	projects[0].roadmap.mode = "off";
	redis.z.clear();
	assert.equal(await cadence.noteEvent("web", "run-failed"), false, "a roadmap that is off is never due");
});

test("a due fires once, through the trigger, with a job id of the trigger and the due time; another host's due stays; a failed fire stays due", async () => {
	const { redis, cadence, fired, advance } = setup();
	await cadence.noteEvent("web", "run-failed");
	await cadence.tick();
	assert.deepEqual(fired, [], "not due yet");
	advance(ROADMAP_EVENT_DELAY_MS);
	await cadence.tick();
	assert.deepEqual(fired, [roadmapDueJobId("roadmap-web", T0 + ROADMAP_EVENT_DELAY_MS)]);
	assert.equal(redis.z.has("web"), false);
	await cadence.tick();
	assert.equal(fired.length, 1, "fired once");
	const elsewhere = setup({ servedHere: false });
	await elsewhere.cadence.noteEvent("web", "run-failed");
	elsewhere.advance(ROADMAP_EVENT_DELAY_MS);
	await elsewhere.cadence.tick();
	assert.deepEqual(elsewhere.fired, []);
	assert.equal(elsewhere.redis.z.has("web"), true, "left for the host that serves it, never dropped here");
	elsewhere.advance(ROADMAP_DUE_STALE_MS + 1);
	await elsewhere.cadence.tick();
	assert.equal(elsewhere.redis.z.has("web"), false, "a due no host fired in a day goes");
	const failing = setup({ enqueueFails: true });
	await failing.cadence.noteEvent("web", "run-failed");
	failing.advance(ROADMAP_EVENT_DELAY_MS);
	await failing.cadence.tick();
	assert.equal(failing.redis.z.has("web"), true, "a due that could not be fired stays due");
	// A due whose roadmap was turned off since is dropped, never fired.
	const off = setup();
	await off.cadence.noteEvent("web", "run-failed");
	off.projects[0].roadmap.mode = "off";
	off.advance(ROADMAP_EVENT_DELAY_MS);
	await off.cadence.tick();
	assert.deepEqual(off.fired, []);
	assert.equal(off.redis.z.has("web"), false);
	assert.throws(() => roadmapDueJobId("a:b", 1), /names its cron trigger/);
	// It is a cron run of its trigger, so a re-run, the trigger's pages and the supersession see it as one.
	assert.deepEqual(cronRunOf(roadmapDueJobId("roadmap-web", 1765000000000)), { kind: "roadmap-due", id: "roadmap-web", ms: 1765000000000 });
	assert.ok(cronRunPrefixes("roadmap-web").includes("roadmap-due:roadmap-web:"));
});

test("daily at the project's hour, once a day, also when the update it fired was refused before it was kept", async () => {
	const { cadence, fired, advance, store } = setup({ hour: 6 });
	await cadence.tick();
	assert.deepEqual(fired, [], "before 06:00");
	advance(10 * 60_000 + ROADMAP_POLL_MS);
	await cadence.tick();
	assert.deepEqual(fired, [roadmapDueJobId("roadmap-web", dailyDueOf(T0, 6))]);
	advance(60_000);
	await cadence.tick();
	assert.equal(fired.length, 1, "the update was refused and left last as it was: still not fired again today");
	// The next day, an update kept after 06:00 that day already: nothing to do. A refused one (`at` alone) is no update.
	advance(24 * 3_600_000);
	const after = new Date(dailyDueOf(T0 + 24 * 3_600_000, 6) + 60_000).toISOString();
	store.s.last = { at: after, outcome: "applied", keptAt: after };
	await cadence.tick();
	assert.equal(fired.length, 1);
	advance(24 * 3_600_000);
	store.s.last = { ...store.s.last, at: new Date(dailyDueOf(T0 + 48 * 3_600_000, 6) + 60_000).toISOString(), outcome: "refused" };
	await cadence.tick();
	assert.equal(fired.length, 2, "and the day after, again: a refusal since the hour kept nothing");
});

test("an item on the lanes closed on the forge is an event; an incomplete read is not; the read's facts are kept without the mirror", async () => {
	const { redis, cadence, store, setRead } = setup();
	store.s.last = { at: "2026-12-07T00:00:00Z", outcome: "applied", mirror: { ref: R(9), outcome: "written" } };
	setRead({ items: [R(1), R(9)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	assert.equal(await cadence.poll("web"), true, "#2 on Next closed");
	assert.equal(redis.z.has("web"), true);
	assert.deepEqual(store.s.facts.items.map((i) => i.ref), [R(1)], "the mirror is no fact");
	redis.z.clear();
	assert.equal(await cadence.poll("web"), false, "already noticed: the facts no longer hold it");
	// Not Planned closing is no event; a read that missed a repository says nothing closed.
	const other = setup();
	other.setRead({ items: [R(1), R(2)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	assert.equal(await other.cadence.poll("web"), false, "#3 is Not planned");
	const cut = setup();
	cut.setRead({ items: [R(1)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "unread" }], cut: false });
	assert.equal(await cut.cadence.poll("web"), false);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("roadmap-cadence REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");

test("against a live Valkey: ZADD NX keeps the first due, and a fired due is removed only while it is still the one fired", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const project = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	t.after(async () => { await redis.zrem(ROADMAP_DUE_KEY, project); redis.disconnect(); });
	let fired = 0;
	const schedule = { schedulerId: "roadmap-live", data: { kind: "local", roadmap: { project } } };
	let at = T0;
	const cadence = makeRoadmapCadence({ redis, projects: () => [{ id: project, members: [], roadmap: { mode: "keep" } }], schedules: () => [schedule], served: () => [schedule], store: { last: async () => null, current: async () => null, items: async () => null, setItems: async () => {} }, readItems: async () => ({ items: [], repos: [], cut: true }), enqueue: async () => {
		fired += 1;
		// While the fire is under way a new due cannot replace the pending one (NX), so the remove still matches it.
		assert.equal(await cadence.noteEvent(project, "run-failed"), false);
	}, now: () => at });
	assert.equal(await cadence.noteEvent(project, "run-failed"), true);
	assert.equal(Number(await redis.zscore(ROADMAP_DUE_KEY, project)), T0 + ROADMAP_EVENT_DELAY_MS);
	at += ROADMAP_EVENT_DELAY_MS;
	await cadence.tick();
	assert.equal(fired, 1);
	assert.equal(await redis.zscore(ROADMAP_DUE_KEY, project), null);
	// A due added after the fire is never removed by an older fire's remove.
	await cadence.noteEvent(project, "run-failed");
	const fresh = Number(await redis.zscore(ROADMAP_DUE_KEY, project));
	await redis.eval("local s = redis.call('ZSCORE', KEYS[1], ARGV[1]) if s and tonumber(s) == tonumber(ARGV[2]) then return redis.call('ZREM', KEYS[1], ARGV[1]) end return 0", 1, ROADMAP_DUE_KEY, project, String(T0));
	assert.equal(Number(await redis.zscore(ROADMAP_DUE_KEY, project)), fresh);
});

test("a due an update already answered is dropped, and one that a queued or running run will answer waits for it, never a second paid run", async () => {
	// An update kept after the event (the trigger's own run, at 06:03 for an event at 05:50): the 06:05 due is dropped.
	const kept = setup();
	await kept.cadence.noteEvent("web", "run-failed");
	kept.store.s.last = { at: new Date(T0 + 13 * 60_000).toISOString(), outcome: "applied", keptAt: new Date(T0 + 13 * 60_000).toISOString() };
	kept.advance(ROADMAP_EVENT_DELAY_MS);
	await kept.cadence.tick();
	assert.deepEqual(kept.fired, []);
	assert.equal(kept.redis.z.has("web"), false);
	// A run of the trigger is waiting (a pause, full slots): the due waits too, then goes once that run is kept.
	let waiting = true;
	const queued = setup({ pending: async () => waiting });
	await queued.cadence.noteEvent("web", "run-failed");
	queued.advance(ROADMAP_EVENT_DELAY_MS);
	await queued.cadence.tick();
	assert.deepEqual(queued.fired, []);
	assert.equal(queued.redis.z.has("web"), true);
	waiting = false;
	queued.store.s.last = { at: new Date(queued.now()).toISOString(), outcome: "applied", keptAt: new Date(queued.now()).toISOString() };
	queued.advance(60_000);
	await queued.cadence.tick();
	assert.deepEqual(queued.fired, [], "answered by the run that was waiting");
	assert.equal(queued.redis.z.has("web"), false);
	// A queue that cannot be read: the due waits rather than risk a second run.
	const unread = setup({ pending: async () => { throw Object.assign(new Error("down"), { code: "ETIMEDOUT" }); } });
	await unread.cadence.noteEvent("web", "run-failed");
	unread.advance(ROADMAP_EVENT_DELAY_MS);
	await unread.cadence.tick();
	assert.deepEqual(unread.fired, []);
	assert.equal(unread.redis.z.has("web"), true);
});

test("while the roadmap's schedule is switched off nothing makes it due, and switching it on starts nothing that was missed (#1359)", async () => {
	const tick = 60_000;
	const { redis, cadence, trigger, fired, store, setRead, advance } = setup({ hour: 6 });
	store.s.facts = { ...store.s.facts, at: new Date(T0 - 3_600_000).toISOString() };
	await cadence.noteEvent("web", "run-failed");
	trigger.off = true;
	await cadence.tick();
	assert.equal(redis.z.has("web"), false, "a due from before the switch goes");
	assert.equal(await cadence.noteEvent("web", "run-failed"), false, "and an event adds none");
	// 06:00 passes and #2 is closed while it is off; then it is on again, by a worker that started since.
	advance(3 * 3_600_000);
	await cadence.tick();
	setRead({ items: [R(1)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	const on = setup({ hour: 6, redis });
	on.store.s = store.s;
	on.setRead({ items: [R(1)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	on.advance(3 * 3_600_000 + tick);
	await on.cadence.tick();
	assert.equal(redis.z.has("web"), false, "neither the hour nor the closing");
	on.advance(ROADMAP_EVENT_DELAY_MS + tick);
	await on.cadence.tick();
	assert.deepEqual([...fired, ...on.fired], []);
	assert.deepEqual(store.s.facts.items.map((i) => i.ref), [R(1)], "what closed is read, so the next closing is seen");
	// From then on it works as before: a closing is an event, and the next day's hour is due.
	on.setRead({ items: [], repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	assert.equal(await on.cadence.poll("web"), true);
	redis.z.clear();
	on.advance(24 * 3_600_000);
	await on.cadence.tick();
	assert.deepEqual(on.fired, [roadmapDueJobId("roadmap-web", dailyDueOf(T0 + 24 * 3_600_000, 6))]);
});

test("a host that does not serve the schedule that is off drops nothing, and one whose schedule is on in another entry rests nothing (#1359)", async () => {
	const { redis, cadence, trigger } = setup({ servedHere: false });
	await cadence.noteEvent("web", "run-failed");
	trigger.off = true;
	await cadence.tick();
	assert.equal(redis.z.has("web"), true, "the host that serves it answers for it");
	assert.equal(await cadence.noteEvent("web", "run-failed"), false);
	const keeper = (id, folder, more = {}) => ({ ...more, on: { type: "cron", id, pattern: "0 6 * * *" }, run: { kind: "local", folder, flow: "roadmap", task: "t", roadmap: { project: "web" } } });
	const of = (triggers, more = {}) => offRoadmapsOf({ triggersFile: "/t.json", workerName: "mini1", workerNameDeclared: true }, { readFileSync: () => JSON.stringify({ version: 21, triggers }), existsSync: (p) => p !== "/elsewhere", fleet: true, ...more });
	assert.deepEqual(of([keeper("a", "/srv/web", { off: true })]), { here: ["web"], all: ["web"] });
	assert.deepEqual(of([keeper("a", "/elsewhere", { off: true })]), { here: [], all: ["web"] }, "another machine's folder");
	assert.deepEqual(of([keeper("a", "/elsewhere", { off: true })], { fleet: false }), { here: ["web"], all: ["web"] }, "alone, its folder gone is still this host's to answer");
	assert.deepEqual(of([keeper("a", "/srv/web", { off: true }), keeper("b", "/srv/web")]), { here: [], all: [] });
	assert.deepEqual(of([keeper("a", "/srv/web")]), { here: [], all: [] });
	// A file that does not load keeps the last answer, as the schedules are kept.
	let text = JSON.stringify({ version: 21, triggers: [keeper("a", "/srv/web", { off: true })] });
	const resting = makeRestingRoadmaps({ triggersFile: "/t.json" }, { readFileSync: () => text, existsSync: () => true });
	resting();
	text = "{";
	assert.deepEqual(resting(), { here: ["web"], all: ["web"] });
});

test("a closure after an incomplete read is still seen, and a slow forge never holds a due back or runs two ticks at once", async () => {
	const { redis, cadence, store, setRead } = setup();
	// The last facts came from a read that missed a repository: "was open" is every item on the lanes.
	store.s.facts = { cut: false, repos: [{ member: "github:acme/web", state: "unread" }], items: [] };
	setRead({ items: [R(1)].map((ref) => ({ ref })), repos: [{ member: "github:acme/web", state: "read" }], cut: false });
	assert.equal(await cadence.poll("web"), true, "#2 on Next is gone from a whole read");
	assert.equal(redis.z.has("web"), true);
	// An incomplete poll keeps the last whole facts as they are.
	const before = store.s.facts;
	setRead({ items: [], repos: [{ member: "github:acme/web", state: "unread" }], cut: false });
	assert.equal(await cadence.poll("web"), false);
	assert.equal(store.s.facts, before);
	// Links alone went unread (#1688): it holds every open item, so it takes the place of facts that do not, and of no others. No event.
	const links = { items: [R(1)].map((ref) => ({ ref })), repos: [{ member: "gitlab:acme/web", state: "read", cut: true, itemsWhole: true }], cut: true };
	redis.z.clear();
	setRead(links);
	assert.equal(await cadence.poll("web"), false);
	assert.equal(store.s.facts, before, "whole facts stay");
	store.s.facts = { cut: true, repos: [{ member: "gitlab:acme/web", state: "read", cut: true }], items: [] };
	assert.equal(await cadence.poll("web"), false);
	assert.deepEqual([store.s.facts.items.map((i) => i.ref), store.s.facts.repos[0].itemsWhole, redis.z.has("web")], [[R(1)], true, false]);
	const short = { cut: true, repos: [{ member: "gitlab:acme/web", state: "read", cut: true }], items: [] };
	store.s.facts = short;
	setRead({ ...links, repos: [{ member: "gitlab:acme/web", state: "read", cut: true }] });
	assert.equal(await cadence.poll("web"), false);
	assert.equal(store.s.facts, short, "a read that left items out never does");
	// A forge that does not answer: the due fires first, and a second tick while the first waits does nothing.
	let release;
	const slow = setup({ readItems: () => new Promise((resolve) => { release = () => resolve({ items: [], repos: [], cut: true }); }) });
	await slow.cadence.noteEvent("web", "run-failed");
	slow.advance(ROADMAP_EVENT_DELAY_MS);
	const first = slow.cadence.tick();
	for (let i = 0; i < 20 && slow.fired.length === 0; i++) await new Promise((r) => setImmediate(r));
	assert.equal(slow.fired.length, 1, "fired before the forge read");
	await slow.cadence.noteEvent("web", "run-parked");
	slow.advance(ROADMAP_EVENT_DELAY_MS);
	await slow.cadence.tick();
	assert.equal(slow.fired.length, 1, "no second tick while the first is under way");
	release();
	await first;
});
