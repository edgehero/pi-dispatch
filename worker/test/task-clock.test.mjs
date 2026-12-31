import assert from "node:assert/strict";
import { test } from "node:test";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { DEFER_WHYS } from "../src/defer-reasons.mjs";
import { makeNeedsAbout } from "../src/needs-about.mjs";
import { makeNeedsPerson } from "../src/needs-person.mjs";
import { FOLLOW_UP_HELD } from "../src/follow-up.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { FOLLOW_UP_STILL, HELD_WHYS, LATE_SURE_MS, LATE_TELL_MS, MAIN_UNSEEN_MS, TASK_CLOCK_LOOK_KEY, clockStep, mainOf, makeLateTell, makeTaskClock, standsAt, wasDone } from "../src/task-clock.mjs";
import { NEEDS_LATE_KEY, clockOf, taskClockKey, tookKey, tookOf } from "../src/task-times.mjs";
import { automationMark, queuedByOf } from "../src/trigger-identity.mjs";
import { workAliasKey } from "../src/work-record.mjs";
import { HOUR, MIN, RAW, T0, clockWorld } from "./helpers/clock-world.mjs";

// Issue #1699: how long a task is worked on, measured by looking once a minute.

const ITEM = "github:acme/api#131";
const [FIX, SORT] = RAW.map(automationMark);
const pr = (over = {}) => ({ number: 7, state: "open", draft: false, ours: true, closedAt: null, movedAt: T0, ...over });
const ran = { runs: 1, lastRunAt: T0, last: { runId: "gh-131-0", flow: "fix", triggerIndex: 0, outcome: "completed", final: true, ran: true } };
const checked = (state) => ({ state, unit: "check", passed: 1, failed: 0, pending: 0 });
const tookNow = async (w, mark = FIX) => tookOf(await w.redis.hgetall(tookKey(mark)));
/** Five tasks of the automation that took `minutes`. */
const five = async (w, minutes, mark = FIX) => { for (const n of [1, 2, 3, 4, 5]) await w.redis.hset(tookKey(mark), `github:acme/api#${n}`, JSON.stringify({ v: 1, took: minutes * MIN, at: {}, end: T0 - n })); };

test("a task from its line to its merge: its run and its checks count, what it waited in line first and for a person does not", async () => {
	const w = clockWorld();
	const id = w.job(131, "waiting");
	await w.minutes(10);
	assert.deepEqual([w.clockOf(ITEM).counted, w.clockOf(ITEM).goes, w.clockOf(ITEM).autos], [0, false, [{ mark: FIX, from: null, at: {} }]]);
	w.job(131, "active");
	await w.minutes(30);
	w.done(id);
	w.facts(ITEM, { ...ran, pr: pr(), checks: checked("pending") });
	await w.minutes(10);
	w.facts(ITEM, { ...ran, pr: pr(), checks: checked("passed") });
	await w.minutes(5 * 60);
	const before = w.clockOf(ITEM);
	assert.deepEqual([before.counted, before.goes, before.step, before.autos], [40 * MIN, false, "merge", [{ mark: FIX, from: 0, at: { test: 30 * MIN, review: 40 * MIN, merge: 40 * MIN } }]]);
	const merged = w.clock.now;
	w.facts(ITEM, { ...ran, pr: pr({ state: "merged", closedAt: merged }), checks: checked("passed") });
	await w.minutes(3);
	assert.deepEqual(await tookNow(w), [{ item: ITEM, took: 40 * MIN, at: { test: 30 * MIN, review: 40 * MIN, merge: 40 * MIN }, end: merged }]);
	assert.equal(w.clockOf(ITEM).ended, merged);
	assert.deepEqual(w.lines, []);
	// While it stood still nothing was written, five hours long: a clock is written where it moves.
	assert.ok(w.redis.writes.length < 50, String(w.redis.writes.length));
});

test("what a person or a known time holds up does not count: a question, quiet hours, a paused queue; another run in the folder does", async () => {
	for (const why of HELD_WHYS) assert.ok(Object.hasOwn(DEFER_WHYS, why), why);
	const w = clockWorld();
	w.job(131, "active");
	await w.minutes(10);
	const counted = async (n) => { const from = w.clockOf(ITEM).counted; await w.minutes(1); const at = w.clockOf(ITEM).counted; await w.minutes(n); return [at - from, w.clockOf(ITEM).counted - at]; };
	// The minute before is still of what it was at then.
	w.job(131, "delayed", { why: "pause-window" });
	assert.deepEqual(await counted(20), [MIN, 0]);
	w.job(131, "paused");
	assert.deepEqual(await counted(20), [0, 0]);
	w.job(131, "delayed", { why: "scope-folder" });
	assert.deepEqual(await counted(20), [0, 20 * MIN]);
	w.states.asked = async (at) => (assert.deepEqual(at, { kind: "github", repo: "acme/api", number: 131, pullRequest: null }), "asked");
	assert.deepEqual(await counted(20), [MIN, 0]);
	w.states.asked = async () => { throw Object.assign(new Error("down"), { code: "ETIMEDOUT" }); };
	assert.deepEqual(await counted(20), [0, 0], "who could not be asked counts as asking");
	assert.deepEqual(new Set(w.lines.map((l) => `${l.event} ${l.what} ${l.code}`)), new Set(["task_clock_unavailable asked ETIMEDOUT"]));
});

test("longer than the longest of the last ones is late, once: not again after a run, a second machine, a restart, an end and a task opened again", async () => {
	const w = clockWorld();
	await five(w, 30);
	// All but one were over much sooner: past those is nothing to tell of.
	for (const n of [2, 3, 4, 5]) await w.redis.hset(tookKey(FIX), `github:acme/api#${n}`, JSON.stringify({ v: 1, took: 10 * MIN, at: {}, end: T0 - n }));
	w.job(131, "active", { id: "gh-first" });
	await w.minutes(31);
	assert.deepEqual([w.clockOf(ITEM).counted, w.clockOf(ITEM).late, await w.redis.hgetall(NEEDS_LATE_KEY)], [30 * MIN, undefined, {}], "as long as the longest is not longer");
	await w.minutes(1);
	const late = { at: T0 + 31 * MIN, took: 31 * MIN, low: 10 * MIN, high: 10 * MIN };
	assert.deepEqual(w.clockOf(ITEM).late, late);
	assert.deepEqual(JSON.parse(await w.redis.hget(NEEDS_LATE_KEY, ITEM)), { v: 1, at: late.at, step: "build", job: "gh-first" });
	// The message is out, the run ends and another begins, and another machine looks.
	await w.redis.hdel(NEEDS_LATE_KEY, ITEM);
	w.done("gh-first"); w.job(131, "active", { id: "gh-second" });
	await w.minutes(5);
	const other = w.make();
	await other.look();
	assert.deepEqual([w.clockOf(ITEM).late, await w.redis.hgetall(NEEDS_LATE_KEY)], [late, {}]);
	w.done("gh-second");
	w.facts(ITEM, { ...ran, runs: 2, pr: pr({ state: "merged", closedAt: w.clock.now }) });
	await w.minutes(2);
	w.job(131, "active", { id: "gh-third" });
	await w.minutes(90);
	assert.deepEqual([w.clockOf(ITEM).late, w.clockOf(ITEM).ended, await w.redis.hgetall(NEEDS_LATE_KEY)], [late, undefined, {}]);
});

test("under five finished tasks nothing is late, and a task that ends leaves the late ones", async () => {
	const w = clockWorld();
	await five(w, 1);
	await w.redis.hdel(tookKey(FIX), "github:acme/api#5");
	w.job(131, "active");
	await w.minutes(60);
	assert.equal(w.clockOf(ITEM).late, undefined);
	await five(w, 1);
	await w.minutes(1);
	assert.notEqual(await w.redis.hget(NEEDS_LATE_KEY, ITEM), null);
	w.done("gh-131-0");
	w.facts(ITEM, { ...ran, itemState: "closed", closedAt: w.clock.now });
	await w.minutes(1);
	assert.deepEqual(await w.redis.hgetall(NEEDS_LATE_KEY), {});
	assert.equal((await tookNow(w))[0].item, ITEM);
});

test("one machine looks in a minute, and a night with every machine off counts for nobody", async () => {
	const w = clockWorld(), other = w.make();
	w.job(131, "active");
	assert.deepEqual([await w.it.tick(), await other.tick()], [true, false]);
	assert.notEqual(await w.redis.get(TASK_CLOCK_LOOK_KEY), null);
	w.clock.now += MIN;
	assert.deepEqual([await other.tick(), await w.it.tick()], [true, false]);
	assert.equal(w.clockOf(ITEM).counted, MIN);
	w.clock.now += 9 * HOUR;
	await w.it.tick();
	assert.equal(w.clockOf(ITEM).counted, MIN);
	w.clock.now += 4 * MIN;
	await w.it.tick();
	assert.equal(w.clockOf(ITEM).counted, 5 * MIN);
	// A machine whose clock is behind takes nothing off.
	w.clock.now -= 2 * MIN;
	await w.it.look();
	assert.equal(w.clockOf(ITEM).counted, 5 * MIN);
});

test("a task that was there at the upgrade has a start nobody saw: a time, never late, and in no list", async () => {
	const w = clockWorld();
	await five(w, 10);
	w.facts(ITEM, { ...ran, since: T0 - 9 * HOUR, pr: pr(), checks: checked("pending") });
	await w.minutes(60);
	assert.deepEqual(w.clockOf(ITEM).autos, [{ mark: FIX, from: 0, at: { test: 0 }, part: true }]);
	assert.deepEqual([w.clockOf(ITEM).late, await w.redis.hgetall(NEEDS_LATE_KEY)], [undefined, {}]);
	w.facts(ITEM, { ...ran, since: T0 - 9 * HOUR, pr: pr({ state: "merged", closedAt: w.clock.now }) });
	await w.minutes(2);
	assert.equal((await tookNow(w)).some((row) => row.item === ITEM), false);
	// One whose first run was over between two looks began now.
	const short = "github:acme/api#132";
	w.facts(short, { ...ran, pr: pr({ number: 8 }), checks: checked("pending") });
	await w.minutes(2);
	assert.deepEqual(w.clockOf(short).autos, [{ mark: FIX, from: 0, at: { test: 0 } }]);
});

test("each automation that worked on a task is measured from its own first run, and the task goes by the one that began last", async () => {
	const w = clockWorld();
	await five(w, 60, SORT);
	w.job(131, "active", { row: 1 });
	await w.minutes(5);
	w.done("gh-131-1");
	w.facts(ITEM, { ...ran, last: { ...ran.last, flow: "sort", triggerIndex: 1 } });
	await w.minutes(100);
	w.job(131, "active");
	await w.minutes(70);
	assert.deepEqual(w.clockOf(ITEM).autos.map((a) => [a.mark, a.from]), [[SORT, 0], [FIX, 5 * MIN]]);
	assert.equal(w.clockOf(ITEM).late, undefined, "75 minutes is longer than any that was sorted, and fixing one has no five yet");
	w.done("gh-131-0");
	w.facts(ITEM, { ...ran, itemState: "closed", closedAt: w.clock.now, closedAs: "completed" });
	await w.minutes(1);
	assert.deepEqual([(await tookNow(w, SORT))[0].took, (await tookNow(w, FIX))[0].took], [75 * MIN, 70 * MIN]);
});

test("a task that was dropped says nothing of how long one takes, and one opened again counts as one, with both its parts", async () => {
	for (const over of [{ pr: pr({ state: "closed", closedAt: T0 }) }, { itemState: "closed", closedAt: T0, closedAs: "not-planned" }]) {
		const w = clockWorld();
		w.job(131, "active"); await w.minutes(10); w.done("gh-131-0");
		w.facts(ITEM, { ...ran, ...over });
		await w.minutes(2);
		assert.deepEqual([await tookNow(w), w.clockOf(ITEM).ended], [[], T0]);
	}
	const w = clockWorld();
	const again = async (minutes) => { w.job(131, "active"); await w.minutes(minutes); w.done("gh-131-0"); w.facts(ITEM, { ...ran, itemState: "closed", closedAt: w.clock.now }); await w.minutes(2); };
	await again(10);
	await again(20);
	assert.deepEqual((await tookNow(w)).map((r) => [r.item, r.took]), [[ITEM, 30 * MIN]]);
});

test("a list keeps the last twenty", async () => {
	const w = clockWorld();
	for (let n = 1; n <= 20; n++) await w.redis.hset(tookKey(FIX), `github:acme/api#${n}`, JSON.stringify({ v: 1, took: MIN, at: {}, end: T0 - (30 - n) * HOUR }));
	w.job(131, "active"); await w.minutes(3); w.done("gh-131-0");
	w.facts(ITEM, { ...ran, itemState: "closed", closedAt: w.clock.now });
	await w.minutes(1);
	const kept = Object.keys(await w.redis.hgetall(tookKey(FIX)));
	assert.deepEqual([kept.length, kept.includes(ITEM), kept.includes("github:acme/api#1"), w.redis.ttl.get(tookKey(FIX)) / 86_400_000], [20, true, false, 180]);
});

test("a clock of a newer release, a file that was not read and a job whose automation is gone: nothing is written over or made up", async () => {
	const w = clockWorld();
	w.redis.strings.set(`work:c:${ITEM}`, { v: '{"v":2,"new":true}', until: null });
	w.job(131, "active");
	await w.minutes(3);
	assert.deepEqual(w.clockOf(ITEM), { v: 2, new: true });
	const gone = clockWorld({ entries: () => { throw Object.assign(new Error("no file"), { code: "ENOENT" }); } });
	gone.job(131, "active");
	await gone.minutes(3);
	assert.deepEqual([gone.clockOf(ITEM), gone.lines[0]], [null, { event: "task_clock_unavailable", what: "triggers", code: "ENOENT" }]);
	const other = clockWorld();
	other.job(131, "active", { over: { queuedBy: undefined } });
	await other.minutes(3);
	assert.equal(other.clockOf(ITEM), null);
	// One task that cannot be written keeps no other from its look.
	const two = clockWorld(), write = two.redis.eval;
	two.redis.eval = async function (script, n, key, ...rest) { if (key.endsWith("#131")) throw new Error("down"); return write.call(this, script, n, key, ...rest); };
	two.job(131, "active"); two.job(132, "active");
	await two.minutes(2);
	assert.equal(two.clockOf("github:acme/api#132").counted, MIN);
});

test("where a task stands: its step, and whether something goes on by itself there", () => {
	const at = (facts, live) => { const { step, goes, over } = standsAt(facts === null ? null : { item: ITEM, pr: null, checks: null, measured: true, itemState: "open", gate: null, ...facts }, live, T0); return over ? "over" : `${step} ${goes ? "goes" : "waits"}`; };
	const open = { pr: pr(), checks: checked("passed") };
	assert.equal(at(null), "null waits");
	assert.equal(at(null, { running: true, held: true, queued: true }), "build goes");
	assert.equal(at(null, { queued: true }), "build goes");
	assert.equal(at(null, { queued: true, held: true }), "build waits");
	assert.equal(at({ pr: pr(), checks: checked("pending") }), "test goes");
	assert.equal(at({ pr: pr() }), "test goes", "its checks were not looked at yet");
	assert.equal(at({ pr: pr(), measured: false }), "merge waits", "a forge that says nothing of them");
	assert.equal(at({ pr: pr({ draft: true }), checks: checked("pending") }), "merge waits");
	assert.equal(at({ pr: pr(), checks: checked("pending"), look: "stopped" }), "null waits");
	assert.equal(at(open), "merge waits");
	assert.equal(at(open, { reviewing: true }), "review goes");
	assert.equal(at(open, { reviewing: true, reviewHeld: true }), "review waits");
	assert.equal(at({ ...open, gate: { mode: "merge", outcome: "waiting", at: T0 } }), "merge goes");
	assert.equal(at({ ...open, gate: { mode: "shadow", outcome: "would-merge", at: T0 } }), "merge waits");
	assert.equal(at({ ...open, gate: { mode: "merge", outcome: "left", reason: "floor", at: T0 } }), "null waits", "a person's");
	assert.equal(at({ pr: pr(), checks: checked("failed"), followUp: { word: "held", cause: "checks" } }), "build goes", "it goes back to pi by itself");
	assert.equal(at({ pr: pr(), checks: checked("failed") }), "null waits");
	assert.equal(at({ pr: pr(), checks: checked("failed"), followUp: { word: "stopped", end: { choice: "close", at: T0 } } }), "merge goes");
	assert.equal(at({ pr: pr({ state: "merged", closedAt: T0 }) }), "over");
	assert.equal(at({ pr: pr({ state: "merged", closedAt: T0 }) }, { main: "waits" }), "main goes");
	assert.equal(at({ pr: pr({ state: "merged", closedAt: T0 }) }, { main: "fails" }), "main waits");
	for (const [state, said] of [["asked", "build goes"], ["queued", "build goes"], ["change", "merge waits"], ["question", "null waits"], ["stopped", "null waits"]]) assert.equal(at({ folder: { state, closed: null } }), said, state);
	assert.equal(at({ folder: { state: "closed", closed: { how: "applied", at: T0 } } }), "over");
	assert.deepEqual([wasDone({ folder: { closed: { how: "applied" }, back: null } }), wasDone({ folder: { closed: { how: "applied" }, back: { files: 1 } } }), wasDone({ folder: { closed: { how: "dropped" } } })], [true, false, false]);
});

test("a merge that main is tested after is done once that test answered, and one that nobody lists is", async () => {
	const state = (over) => ({ seen: { sha: "a", at: T0 }, merges: [], tries: 0, run: null, want: null, ...over });
	const merged = pr({ state: "merged", closedAt: T0 + MIN });
	const at = (s, p = merged, now = T0 + 2 * MIN) => mainOf(s, p, now);
	assert.deepEqual([at(null), at({ unread: true }), at(state({ seen: null })), at(state(), pr())], [null, null, null, null]);
	assert.deepEqual([at(state()), at(state(), merged, T0 + MIN + MAIN_UNSEEN_MS + 1), at(state(), { ...merged, closedAt: T0 - 1 })], ["waits", null, null]);
	const said = (test, over = {}) => at(state({ merges: [{ number: 7, test }], ...over }));
	assert.deepEqual(["waiting", "passed", "mended", "not-needed", "failed"].map((t) => said(t)), ["waits", null, null, null, "fails"]);
	assert.equal(said("waiting", { tries: 3 }), null, "no test comes any more");
	let word = "waiting";
	const w = clockWorld({ mainState: async (id) => (assert.equal(id, "main-api"), state({ merges: [{ number: 7, test: word }] })) });
	w.job(131, "active"); await w.minutes(10); w.done("gh-131-0");
	w.facts(ITEM, { ...ran, pr: pr({ state: "merged", closedAt: w.clock.now }) });
	await w.minutes(20);
	assert.deepEqual([w.clockOf(ITEM).step, w.clockOf(ITEM).counted, await tookNow(w)], ["main", 29 * MIN, []]);
	word = "passed";
	await w.minutes(1);
	assert.deepEqual((await tookNow(w)).map((r) => [r.took, r.at.main]), [[30 * MIN, 10 * MIN]]);
});

test("a task in a folder is measured with those of its project and its skill", async () => {
	const local = "local:site#4", task = (over) => ({ v: 1, item: local, project: "site", at: new Date(T0).toISOString(), run: { n: 1, state: "queued", at: new Date(T0).toISOString(), jobId: "f-1" }, change: null, closed: null, ...over });
	let now = task();
	const w = clockWorld({ folderTasks: async () => [{ item: local, task: now }] });
	w.jobs.set("f-1", { id: "f-1", state: "active", data: { kind: "local", flow: "tidy", folderTask: { item: local, n: 1 } } });
	await w.minutes(8);
	w.jobs.clear();
	now = task({ closed: { how: "applied", at: new Date(w.clock.now).toISOString() } });
	await w.minutes(2);
	const { mark } = w.clockOf(local).autos[0];
	assert.deepEqual((await tookNow(w, mark)).map((r) => [r.item, r.took]), [[local, 8 * MIN]]);
	// One whose run came and went between two looks goes by its last run, whose project and skill are the same.
	const quick = "local:site#5";
	now = { ...task(), item: quick };
	w.states.folderTasks = async () => [{ item: quick, task: now }];
	w.jobs.set("f-2", { id: "f-2", state: "waiting", data: { kind: "local", flow: "tidy", folderTask: { item: quick, n: 1 } } });
	await w.minutes(2);
	assert.equal(w.clockOf(quick).autos[0].from, null);
	w.jobs.clear();
	w.facts(quick, { runs: 1, last: { runId: "f-2", flow: "tidy", triggerIndex: null, outcome: "completed", final: true, ran: true } });
	now = { ...task({ run: { n: 1, state: "ended", at: new Date(w.clock.now).toISOString(), jobId: "f-2" }, change: { state: "waiting", blocked: [], blockedMore: 0, at: new Date(w.clock.now).toISOString() } }), item: quick };
	await w.minutes(2);
	assert.deepEqual(w.clockOf(quick).autos.map((a) => [a.mark, a.from]), [[mark, 0]]);
});

test("a clock's own steps: what it reaches it keeps, and what it passed on the way was reached with it", () => {
	const first = clockStep(null, { item: ITEM, at: { step: "build", goes: true }, marks: [{ mark: FIX, begun: true }], now: T0 });
	assert.deepEqual(first, { item: ITEM, late: undefined, seen: T0, goes: true, step: "build", counted: 0, autos: [{ mark: FIX, from: 0, at: {} }] });
	const third = clockStep(first, { item: ITEM, at: { step: "review", goes: true }, now: T0 + MIN });
	assert.deepEqual(third.autos[0].at, { test: MIN, review: MIN });
	const back = clockStep(third, { item: ITEM, at: { step: "build", goes: true }, now: T0 + 2 * MIN });
	assert.deepEqual([back.step, clockStep(back, { item: ITEM, at: { step: "test", goes: true }, now: T0 + 3 * MIN }).autos[0].at], ["build", { test: MIN, review: MIN }]);
	const asked = clockStep(back, { item: ITEM, at: { step: null, goes: false }, now: T0 + 3 * MIN });
	assert.deepEqual([asked.step, asked.goes, asked.counted], ["build", false, 3 * MIN]);
});

test("the message goes out once from two machines, with the job and no word of the task, and never with its switch off or a day late", async () => {
	const w = clockWorld(), said = [];
	const about = makeNeedsAbout({ questions: { read: async () => assert.fail("a late task is no request") }, approvals: {}, projects: () => [], goals: async () => assert.fail("and holds no goal up"), itemProject: async () => "api" });
	let off = false;
	const machine = () => makeLateTell({ redis: w.redis, now: () => w.clock.now, off: async () => off, tell: makeNeedsPerson({ redis: w.redis, fire: (f) => said.push(f), about }).say });
	const [a, b] = [machine(), machine()];
	const put = (n, over = {}) => w.redis.hset(NEEDS_LATE_KEY, `github:acme/api#${n}`, JSON.stringify({ v: 1, at: w.clock.now, step: "review", job: "gh-1", ...over }));
	const kept = async (n) => { const { said: s, off: o } = JSON.parse(await w.redis.hget(NEEDS_LATE_KEY, `github:acme/api#${n}`)); return s !== undefined ? "said" : o !== undefined ? "off" : "open"; };
	await put(131);
	await Promise.all([a.look(), b.look()]);
	await machine().look();
	assert.deepEqual(said, [{ jobId: "gh-1", event: "late", cue: "review", priority: null, project: "api", goals: null, address: "/tasks/github%3Aacme%2Fapi%23131#p-wkc-done" }]);
	assert.equal(await kept(131), "said");
	off = true;
	await put(132);
	await a.look();
	off = false;
	await a.look();
	await put(133, { at: w.clock.now - LATE_TELL_MS - 1 });
	await w.redis.hset(NEEDS_LATE_KEY, "github:acme/api#134", '{"v":2}');
	await a.look();
	assert.deepEqual([said.length, await kept(132), await kept(133), await w.redis.hget(NEEDS_LATE_KEY, "github:acme/api#134")], [1, "off", "off", '{"v":2}']);
});

test("a follow-up that waits for a person or a known time does not count, and one that waits for its machine or another run does", async () => {
	for (const why of FOLLOW_UP_STILL) assert.ok(FOLLOW_UP_HELD.includes(why), why);
	const took = {};
	for (const why of ["paused", "asked", "on-hold", "item-closed", "machine-away", "busy", "in-flight"]) {
		const w = clockWorld();
		await five(w, 30);
		const id = w.job(131, "active");
		await w.minutes(10);
		w.done(id);
		w.facts(ITEM, { ...ran, pr: pr(), checks: { state: "failed", unit: "check", passed: 0, failed: 1, pending: 0 }, followUp: { word: "held", why, cause: "checks", try: 1, of: 3 } });
		await w.minutes(60);
		took[why] = [w.clockOf(ITEM).counted / MIN, await w.redis.hget(NEEDS_LATE_KEY, ITEM) !== null];
	}
	assert.deepEqual(took, { paused: [10, false], asked: [10, false], "on-hold": [10, false], "item-closed": [10, false], "machine-away": [69, true], busy: [69, true], "in-flight": [69, true] });
});

test("a run that was refused before it began is no work: its task is in no list, and an automation that only stood in line has no time", async () => {
	const refused = { ...ran, last: { ...ran.last, outcome: "policy", reason: "budget-exhausted", ran: false } };
	const w = clockWorld();
	// Refused between two looks, seen in line first, and seen at its pickup; each issue is then closed as done by a person.
	for (const [n, state] of [[1, null], [2, "waiting"], [3, "active"]]) {
		const id = state === null ? null : w.job(n, state);
		await w.minutes(1);
		if (id !== null) w.done(id);
		w.facts(`github:acme/api#${n}`, refused);
		await w.minutes(2);
		w.facts(`github:acme/api#${n}`, { ...refused, itemState: "closed", closedAt: w.clock.now, closedAs: "completed" });
		await w.minutes(2);
	}
	assert.deepEqual(await tookNow(w), []);
	// Refused three times, each seen at its pickup, a few seconds after a machine took it.
	const often = "github:acme/api#4";
	for (const runs of [1, 2, 3]) {
		const id = w.job(4, "active");
		w.jobs.get(id).processedOn = w.clock.now - 5_000;
		await w.minutes(1);
		w.done(id);
		w.facts(often, { ...refused, runs });
		await w.minutes(2);
	}
	assert.deepEqual(w.clockOf(often).autos.map((a) => a.from), [null]);
	w.facts(often, { ...refused, runs: 3, itemState: "closed", closedAt: w.clock.now, closedAs: "completed" });
	await w.minutes(2);
	assert.deepEqual(await tookNow(w), []);
	// Sorted for 20 minutes; the automation that fixes stood in line for it and was taken out.
	const sorted = { ...ran, last: { ...ran.last, flow: "sort", triggerIndex: 1 } };
	const sort = w.job(131, "active", { row: 1 });
	await w.minutes(20);
	w.done(sort);
	w.facts(ITEM, sorted);
	await w.minutes(5);
	const fix = w.job(131, "waiting");
	await w.minutes(5);
	w.done(fix);
	await w.minutes(5);
	assert.deepEqual(w.clockOf(ITEM).autos.map((a) => [a.mark === FIX ? "fix" : "sort", a.from]), [["sort", 0], ["fix", null]]);
	w.facts(ITEM, { ...sorted, itemState: "closed", closedAt: w.clock.now, closedAs: "completed" });
	await w.minutes(2);
	assert.deepEqual([(await tookNow(w)).length, (await tookNow(w, SORT)).map((row) => row.took / MIN)], [0, [25]]);
	// The same where that second one was refused, and not taken out: the last run is its own, and it never began.
	const both = "github:acme/api#133", first = w.job(133, "active", { row: 1 });
	await w.minutes(5);
	w.done(first);
	w.facts(both, sorted);
	const second = w.job(133, "waiting");
	await w.minutes(3);
	w.done(second);
	w.facts(both, { ...refused, runs: 2 });
	await w.minutes(3);
	assert.deepEqual(w.clockOf(both).autos.map((a) => [a.mark === FIX ? "fix" : "sort", a.from]), [["sort", 0], ["fix", null]]);
	// The one that did run between two looks has its time.
	const other = "github:acme/api#132", id = w.job(132, "waiting");
	await w.minutes(3);
	w.done(id);
	w.facts(other, { ...ran, pr: pr(), checks: checked("pending") });
	await w.minutes(3);
	assert.deepEqual(w.clockOf(other).autos, [{ mark: FIX, from: 0, at: { test: 0 } }]);
});

test("one that no job is of goes by its last run, where the file still has that run's row and its skill there", async () => {
	for (const [last, want] of [[ran.last, [FIX]], [{ ...ran.last, flow: "fix-old" }, []], [{ ...ran.last, triggerIndex: 9 }, []], [{ ...ran.last, ran: null }, [FIX]]]) {
		const w = clockWorld();
		w.facts(ITEM, { ...ran, last, pr: pr(), checks: checked("pending") });
		await w.minutes(1);
		assert.deepEqual((w.clockOf(ITEM)?.autos ?? []).map((a) => a.mark), want, JSON.stringify(last));
	}
});

test("a run that was at work before anybody looked has a beginning that nobody saw", async () => {
	for (const [ago, part] of [[2 * MIN, undefined], [3 * MIN, true], [2 * HOUR, true]]) {
		const w = clockWorld(), id = w.job(131, "active");
		w.jobs.get(id).processedOn = w.clock.now - ago;
		await w.minutes(2);
		assert.equal(w.clockOf(ITEM).autos[0].part, part, `${ago / MIN} minutes`);
	}
});

test("work on a pull request counts for its issue, a review does while it runs, and the deadline of a request is no run", async () => {
	const w = clockWorld(), pull = "github:acme/api#7";
	w.redis.strings.set(workAliasKey(pull), { v: ITEM, until: null });
	const id = w.job(7, "active", { over: { target: { type: "pull_request", number: 7 } } });
	await w.minutes(5);
	assert.deepEqual([w.clockOf(pull), w.clockOf(ITEM).counted / MIN], [null, 4]);
	w.done(id);
	w.facts(ITEM, { ...ran, pr: pr(), checks: checked("passed") });
	await w.minutes(3);
	assert.deepEqual([w.clockOf(ITEM).step, w.clockOf(ITEM).counted / MIN], ["merge", 5]);
	const review = w.job(7, "active", { id: "gh-review", over: { kind: "local", purpose: "merge-review", flow: "review", mergeReview: { subject: { kind: "github", repo: "acme/api", target: { type: "issue", number: 131 } }, pullRequest: 7 } } });
	await w.minutes(4);
	assert.deepEqual([w.clockOf(ITEM).step, w.clockOf(ITEM).counted / MIN], ["review", 8]);
	w.done(review);
	await w.minutes(1);
	w.job(131, "delayed", { id: "gh-expiry", over: { trigger: { deliveryId: "expiry-1", matched: { type: "label", index: 0, label: "fix" } } } });
	await w.minutes(10);
	assert.deepEqual([w.clockOf(ITEM).step, w.clockOf(ITEM).counted / MIN], ["merge", 9]);
});

test("a look that took too long writes over nothing, one that stops between the two writes is made good, and a machine whose clock is behind counts nothing twice", async () => {
	const w = clockWorld();
	await five(w, 3);
	w.job(131, "active");
	await w.minutes(2);
	// Another machine wrote while this one read.
	const real = w.redis.eval;
	const theirs = JSON.stringify({ v: 1, item: ITEM, seen: w.clock.now, goes: true, step: "build", counted: 2 * MIN, autos: [{ mark: FIX, from: 0, at: {} }] });
	w.redis.eval = function (...args) { w.redis.strings.set(taskClockKey(ITEM), { v: theirs, until: null }); w.redis.eval = real; return real.apply(this, args); };
	await w.it.look();
	assert.equal(w.redis.strings.get(taskClockKey(ITEM)).v, theirs);
	// Late, and this machine stops after it asked for the message: the clock does not say late before the message is asked for.
	await w.minutes(2);
	const wrote = [];
	w.redis.eval = async () => { wrote.push(await w.redis.hget(NEEDS_LATE_KEY, ITEM)); throw new Error("it stopped"); };
	await w.minutes(1);
	w.redis.eval = real;
	assert.ok(wrote[0] !== null, "the message was asked for first");
	assert.equal(w.clockOf(ITEM).late, undefined);
	await w.minutes(1);
	assert.ok(w.clockOf(ITEM).late !== undefined);
	assert.equal(JSON.parse(await w.redis.hget(NEEDS_LATE_KEY, ITEM)).at, JSON.parse(wrote[0]).at, "asked for once");
	// Two machines in turn, one three minutes ahead.
	const two = clockWorld();
	two.job(131, "active");
	const ahead = makeTaskClock({ redis: two.redis, queues: async () => [{ name: "pi-jobs", getJobs: async ([state]) => [...two.jobs.values()].filter((j) => j.state === state) }], entries: () => ({ loaded: two.loaded, raw: two.raw }), asked: async () => false, now: () => two.clock.now + 3 * MIN });
	for (let i = 0; i <= 60; i++) { await (i % 2 === 0 ? two.it : ahead).look(); two.clock.now += MIN; }
	assert.ok(Math.abs(two.clockOf(ITEM).counted / MIN - 60) <= 3, String(two.clockOf(ITEM).counted / MIN));
	// The machine that runs it is 20 minutes ahead: its run began all the same.
	const runner = clockWorld();
	runner.jobs.get(runner.job(131, "active")).processedOn = runner.clock.now + 20 * MIN;
	await runner.minutes(2);
	assert.equal(runner.clockOf(ITEM).autos[0].from, 0);
	// One an hour ahead that stopped: the time goes on, and does not stand still until that hour came.
	const far = clockWorld();
	far.job(131, "active");
	await far.minutes(3);
	await makeTaskClock({ redis: far.redis, queues: async () => [{ name: "pi-jobs", getJobs: async ([state]) => [...far.jobs.values()].filter((j) => j.state === state) }], entries: () => ({ loaded: far.loaded, raw: far.raw }), asked: async () => false, now: () => far.clock.now + HOUR }).look();
	const from = far.clockOf(ITEM).counted;
	await far.minutes(11);
	assert.equal((far.clockOf(ITEM).counted - from) / MIN, 10);
});

test("a task that stands still keeps its clock as long as its record, and a late one that nothing touched for as long goes", async () => {
	const w = clockWorld(), id = w.job(131, "active");
	await w.minutes(2);
	w.done(id);
	w.facts(ITEM, { ...ran, pr: pr(), checks: checked("passed") });
	await w.minutes(3);
	const writes = w.redis.writes.length, stood = w.clockOf(ITEM);
	for (let day = 0; day < 40; day++) { w.clock.now += 24 * HOUR; await w.minutes(3); }
	assert.deepEqual([w.clockOf(ITEM).counted, w.clockOf(ITEM).autos], [stood.counted, stood.autos], "forty days on it is the same one, and not one begun anew");
	assert.ok(w.redis.writes.length - writes <= 41, `${w.redis.writes.length - writes} writes`);
	const late = (n, value) => w.redis.hset(NEEDS_LATE_KEY, `github:acme/api#${n}`, value);
	const entry = (at) => JSON.stringify({ v: 1, at, step: "build", job: "gh-1" });
	await late(140, entry(w.clock.now - WORK_KEPT_MS - MIN));
	await late(141, entry(w.clock.now - WORK_KEPT_MS + HOUR));
	await late(142, '{"v":2,"at":1}');
	await late(143, "not json");
	await w.minutes(1);
	assert.deepEqual(Object.keys(await w.redis.hgetall(NEEDS_LATE_KEY)).sort(), ["github:acme/api#141", "github:acme/api#142"], "a newer release's stays that one's");
});

test("a Valkey that stops halfway ends the look with one line, and one key that is wrong costs its own task alone", async () => {
	for (const [error, lines, tried] of [[Object.assign(new Error("x"), { code: "ETIMEDOUT" }), [{ event: "task_clock_unavailable", what: "look", code: "ETIMEDOUT" }], 1], [new Error("Connection is closed."), [{ event: "task_clock_unavailable", what: "look", code: "error" }], 1], [Object.assign(new Error("WRONGTYPE"), { name: "ReplyError" }), Array(6).fill({ event: "task_clock_unavailable", what: "task", code: "error" }), 6]]) {
		const w = clockWorld();
		for (let n = 1; n <= 6; n++) w.job(n, "active");
		await w.minutes(2);
		let asked = 0;
		w.redis.eval = async () => { asked += 1; throw error; };
		await w.it.tick();
		assert.deepEqual([w.lines, asked], [lines, tried], error.message);
	}
});

test("a message is said to have gone out only by the machine that sent it, once it did", async () => {
	const w = clockWorld(), kept = async () => { const { said, off } = JSON.parse(await w.redis.hget(NEEDS_LATE_KEY, ITEM)); return said !== undefined ? "said" : off !== undefined ? "off" : "open"; };
	const put = () => w.redis.hset(NEEDS_LATE_KEY, ITEM, JSON.stringify({ v: 1, at: w.clock.now, step: "review", job: "gh-1" }));
	await put();
	let sent;
	const tell = () => new Promise((yes) => { sent = yes; });
	const look = makeLateTell({ redis: w.redis, now: () => w.clock.now, tell }).look();
	await new Promise((go) => setImmediate(go));
	assert.equal(await kept(), "open", "nothing is written while it is being sent");
	sent(true);
	await look;
	assert.equal(await kept(), "said");
	// The machine that claimed it stopped before it ran the script: nobody can say that a message went out.
	await put();
	const other = makeLateTell({ redis: w.redis, now: () => w.clock.now, tell: async () => false });
	// It became late long before a machine with the script came: what counts is how long that one has it.
	w.clock.now += LATE_SURE_MS + HOUR;
	await other.look();
	assert.equal(await kept(), "open", "the one that has it may be at it still");
	w.clock.now += LATE_SURE_MS;
	await other.look();
	assert.equal(await kept(), "open");
	w.clock.now += 1;
	await other.look();
	assert.equal(await kept(), "off");
});

const url = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/14" }).href : null;
if (url === null && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("task-clock tests REQUIRE VALKEY_TEST_URL");

test("on Valkey and BullMQ: two machines, a run and the one after it, and one message", { skip: url === null ? "VALKEY_TEST_URL not set; CI requires it" : false }, async (t) => {
	const redis = new Redis(url, { maxRetriesPerRequest: 1 }), name = `clock-${process.pid}-${Date.now().toString(36)}`, item = `github:acme/${name}#131`;
	const connection = { ...redis.options, maxRetriesPerRequest: null }, queue = new Queue(name, { connection });
	const ends = [], begun = [];
	const worker = new Worker(name, () => { begun.shift()?.(); return new Promise((done) => ends.push(done)); }, { connection });
	const other = new Redis(url, { maxRetriesPerRequest: 1 });
	t.after(async () => {
		for (const done of ends) done();
		await worker.close(); await queue.obliterate({ force: true }).catch(() => {}); await queue.close();
		await redis.del(tookKey(FIX), taskClockKey(item), TASK_CLOCK_LOOK_KEY, NEEDS_LATE_KEY, ...(await redis.keys(`*${name}*`)));
		redis.disconnect(); other.disconnect();
	});
	const { loaded, raw } = clockWorld();
	// The clock stands still but for the minutes below: a few real milliseconds would make three minutes longer than three.
	const began = Date.now();
	let shift = 0;
	const now = () => began + shift;
	const machine = (client) => {
		const told = [];
		const about = makeNeedsAbout({ questions: {}, approvals: {}, projects: () => [], itemProject: async () => "api" });
		return { told, clock: makeTaskClock({ redis: client, queues: async () => [queue], entries: () => ({ loaded, raw }), asked: async () => false, now, log: (event, more) => assert.fail(JSON.stringify([event, more])) }), late: makeLateTell({ redis: client, now, tell: makeNeedsPerson({ redis: client, fire: (f) => told.push(f), about }).say }) };
	};
	for (const n of [1, 2, 3, 4, 5]) await redis.hset(tookKey(FIX), `github:acme/api#${n}`, JSON.stringify({ v: 1, took: 3 * MIN, at: {}, end: n }));
	const run = async (jobId) => { const starts = new Promise((yes) => begun.push(yes)); await queue.add("github", { kind: "github", repo: `acme/${name}`, target: { type: "issue", number: 131 }, flow: "fix", trigger: { matched: { type: "label", index: 0, label: "fix" } }, queuedBy: queuedByOf(loaded[0]) }, { jobId }); await starts; };
	const machines = [machine(redis), machine(other)];
	const minutes = async (n, at = machines) => { for (let i = 0; i < n; i++) { shift += MIN; await redis.del(TASK_CLOCK_LOOK_KEY); const looked = await Promise.all(at.map((m) => m.clock.tick())); assert.equal(looked.filter(Boolean).length, 1); await Promise.all(at.map((m) => m.late.look())); } };
	await run("gh-one");
	await minutes(4);
	assert.deepEqual(machines.map((m) => m.told.length), [0, 0], "three minutes and as long as the others");
	await minutes(2);
	assert.equal(machines.flatMap((m) => m.told).length, 1);
	assert.deepEqual(machines.flatMap((m) => m.told)[0], { jobId: "gh-one", event: "late", cue: "build", priority: null, project: "api", goals: null, address: `/tasks/${encodeURIComponent(item)}#p-wkc-done` });
	// The run ends, another begins, and both machines start again.
	ends.shift()();
	await run("gh-two");
	const again = [machine(redis), machine(other)];
	await minutes(6, again);
	assert.deepEqual([again.flatMap((m) => m.told), clockOf(await redis.get(taskClockKey(item))).autos.length], [[], 1]);
	assert.ok(await redis.pttl(taskClockKey(item)) > 0);
});

test("on BullMQ: a job of a paused queue is there once, and its time stands still", { skip: url === null ? "VALKEY_TEST_URL not set; CI requires it" : false }, async (t) => {
	const redis = new Redis(url, { maxRetriesPerRequest: 1 }), name = `clock-paused-${process.pid}-${Date.now().toString(36)}`, item = `github:acme/${name}#131`;
	const queue = new Queue(name, { connection: { ...redis.options, maxRetriesPerRequest: null } });
	t.after(async () => {
		await queue.resume().catch(() => {}); await queue.obliterate({ force: true }).catch(() => {}); await queue.close();
		await redis.del(tookKey(FIX), taskClockKey(item), ...(await redis.keys(`*${name}*`))); await redis.hdel(NEEDS_LATE_KEY, item);
		redis.disconnect();
	});
	const { loaded, raw } = clockWorld();
	let at = Date.now();
	const clock = makeTaskClock({ redis, queues: async () => [queue], entries: () => ({ loaded, raw }), asked: async () => false, now: () => at, log: (event, more) => assert.fail(JSON.stringify([event, more])) });
	for (const n of [1, 2, 3, 4, 5]) await redis.hset(tookKey(FIX), `github:acme/api#${n}`, JSON.stringify({ v: 1, took: 10 * MIN, at: {}, end: n }));
	await redis.set(taskClockKey(item), JSON.stringify({ v: 1, item, seen: at, goes: true, step: "build", counted: 3 * MIN, autos: [{ mark: FIX, from: 0, at: {} }] }));
	await queue.pause();
	await queue.add("github", { kind: "github", repo: `acme/${name}`, target: { type: "issue", number: 131 }, flow: "fix", trigger: { matched: { type: "label", index: 0, label: "fix" } }, queuedBy: queuedByOf(loaded[0]) }, { jobId: "gh-paused" });
	assert.deepEqual([(await queue.getJobs(["paused"])).length, (await queue.getJobs(["waiting"])).length], [1, 1], "it answers both with the same job");
	const minutes = async (n) => { for (let i = 0; i < n; i++) { await clock.look(); at += MIN; } return clockOf(await redis.get(taskClockKey(item))).counted / MIN; };
	assert.equal(await minutes(20), 3);
	assert.equal(await redis.hget(NEEDS_LATE_KEY, item), null);
	await queue.resume();
	assert.equal(await minutes(5), 7, "resumed, it is in line and counts");
});

test("on Valkey: a look that another machine's write overtook writes nothing, and a message that was written down meanwhile stays as it is", { skip: url === null ? "VALKEY_TEST_URL not set; CI requires it" : false }, async (t) => {
	const redis = new Redis(url, { maxRetriesPerRequest: 1 }), item = `github:acme/clock-swap-${process.pid}#131`;
	t.after(async () => { await redis.del(taskClockKey(item)); await redis.hdel(NEEDS_LATE_KEY, item); redis.disconnect(); });
	const { loaded, raw } = clockWorld();
	let at = Date.now();
	const clockText = (counted) => JSON.stringify({ v: 1, item, seen: at, goes: true, step: "build", counted, autos: [{ mark: FIX, from: 0, at: {} }] });
	const queue = { name: "none", getJobs: async ([state]) => (state === "active" ? [{ id: "gh-swap", data: { kind: "github", repo: item.slice(7, -4), target: { type: "issue", number: 131 }, flow: "fix", trigger: { matched: { type: "label", index: 0, label: "fix" } }, queuedBy: queuedByOf(loaded[0]) } }] : []) };
	// Between what a look read and what it writes, `meanwhile` happens.
	let meanwhile = async () => {};
	const slow = new Proxy(redis, { get: (of, name) => (name === "eval" ? async (...args) => { await meanwhile(); return redis.eval(...args); } : typeof of[name] === "function" ? of[name].bind(of) : of[name]) });
	const clock = makeTaskClock({ redis: slow, queues: async () => [queue], entries: () => ({ loaded, raw }), asked: async () => false, now: () => at, log: (event, more) => assert.fail(JSON.stringify([event, more])) });
	await redis.set(taskClockKey(item), clockText(MIN));
	at += MIN;
	await clock.look();
	assert.equal(clockOf(await redis.get(taskClockKey(item))).counted, 2 * MIN, "nobody else wrote");
	meanwhile = () => redis.set(taskClockKey(item), clockText(9 * MIN));
	at += MIN;
	await clock.look();
	assert.equal(clockOf(await redis.get(taskClockKey(item))).counted, 9 * MIN);
	const entry = (more) => JSON.stringify({ v: 1, at, step: "build", job: "gh-swap", ...more });
	await redis.hset(NEEDS_LATE_KEY, item, entry());
	meanwhile = () => redis.hset(NEEDS_LATE_KEY, item, entry({ off: at }));
	await makeLateTell({ redis: slow, now: () => at, tell: async () => true }).look();
	assert.deepEqual(JSON.parse(await redis.hget(NEEDS_LATE_KEY, item)), JSON.parse(entry({ off: at })));
});
