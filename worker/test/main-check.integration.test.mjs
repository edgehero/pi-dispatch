import assert from "node:assert/strict";
import { test } from "node:test";
import { mainAsk, makeMainFixes } from "../src/main-check-fix.mjs";
import { HELD_LOST_MS, MAIN_CHECKS_WAIT_MS, MAIN_LOOK_MS, MAIN_UNREAD_LOOKS, makeMainChecks } from "../src/main-check-start.mjs";
import { MAIN_ROUNDS_MAX } from "../src/main-check.mjs";
import { mainHeldKey, mainLockKey, mainStateKey, makeMainStore } from "../src/main-check-store.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";

// Issue #1581: the worker's look at main against a real Valkey, with a forge, a queue and New task of the test's own.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the tests of main REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";
const sha = (n) => n.toString(16).padStart(40, "0");
const FIXER = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 30 } };
const entryOf = (id, main, over = {}) => ({ on: { type: "after_merge", id, paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", ...(main.proof === "checks" ? {} : { flow: "smoke", task: "Test it." }), main, ...over } });

async function deployment(t, main = { fix: "pi:fix" }) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const id = `t-${Math.random().toString(36).slice(2, 12)}`;
	t.after(async () => { await redis.del(mainStateKey(id), mainHeldKey(id), mainLockKey(id)); redis.disconnect(); });
	const w = { at: 1_000_000, tip: sha(1), files: ["src/a.js"], merged: [], open: [], jobs: new Map(), added: [], woken: [], comments: [], tasks: new Map(), asks: [], opened: [], again: [], statuses: [], pr: null, checks: { state: "none", names: [], failing: [] }, unread: false, logs: [], refuseStatus: false };
	w.file = { triggers: [entryOf(id, main), FIXER] };
	const entriesNow = () => parseTriggersDocument(JSON.stringify({ version: 25, ...w.file }), "t").triggers;
	const store = makeMainStore({ redis });
	const read = {
		defaultBranchOf: async () => "main", branchTipOf: async () => w.tip, findWorkPullRequest: async () => w.pr, checkCountsOf: async () => w.checks,
		readChangeSet: async () => { if (w.unread) throw new Error("gone"); return { changes: w.files.map((path) => ({ path })) }; },
		pullRequestPathsOf: async ({ number }) => ({ paths: [...w.merged, ...w.open].find((p) => p.number === number)?.files ?? [], whole: true }),
	};
	const make = () => makeMainChecks({
		entriesNow, store, now: () => w.at, log: (event, fields) => w.logs.push([event, fields]),
		forges: { github: { reads: async () => ({ request: null, token: "t" }), read } },
		forge: {
			mergedSince: async ({ since }) => w.merged.filter((m) => m.at >= since).map(({ files: _f, ...m }) => ({ sha: null, title: `c${m.number}`, by: "sam", ...m })),
			openInto: async () => w.open, setMainStatus: async (s) => { if (w.refuseStatus) throw Object.assign(new Error("no"), { status: 403 }); w.statuses.push([s.sha, s.state, s.description]); },
			commentOnTask: async ({ number, body }) => w.comments.push([number, body]), setTaskOpen: async ({ number, open }) => { if (w.refuseTask) throw new Error("down"); w.tasks.set(number, open); },
		},
		write: async () => null,
		queue: { add: async (data, jobId) => { w.added.push([jobId, data]); w.jobs.set(jobId, "live"); }, stateOf: async (jobId) => w.jobs.get(jobId) ?? "missing", wake: async (jobId) => w.woken.push(jobId) },
		fixes: { open: async (state, entry) => (w.not ? { not: w.not } : (w.opened.push([state.tested.failed, entry.run.main.fix]), { ask: `ask-${w.opened.length}` })), read: async () => (w.opening ? null : { number: 77, jobId: "job-77" }), again: async (_s, _e, more) => { w.again.push(more.round); return w.later ? { later: true } : { jobId: `again-${more.round}` }; } },
		askPerson: async (state) => { w.asks.push(mainAsk(state)); return true; },
		takeOut: async ({ merge }) => w.takeOut ?? { branch: `pi/take-out-${merge.number}`, pullRequest: 90 },
	});
	w.checks0 = make();
	w.id = id;
	w.store = store;
	w.make = make;
	w.tick = async (n = 1) => { for (let i = 0; i < n; i++) { w.at += MAIN_LOOK_MS; await w.checks0.tick(); } return store.read(id); };
	w.push = (n, merges = [n], files = ["src/a.js"]) => { w.tip = sha(n); w.files = files; for (const number of merges) w.merged.push({ number, at: w.at, files }); };
	/** The test in line runs and says `what` (null passes, undefined says nothing). */
	w.test = async (what) => {
		const [jobId, data] = w.added.at(-1);
		const head = await w.checks0.begin(data, jobId);
		if (head !== null && what !== undefined) await w.checks0.said({ id, jobId, runId: `run-${jobId}`, said: what === null ? { result: "passed", what: [] } : { result: "failed", what } });
		w.jobs.set(jobId, "ended");
		return head;
	};
	w.change = (over = {}) => ({ kind: "github", repo: "Acme/Web", runId: "r1", number: 5, branch: "pi/issue-3", files: async () => ["src/z.js"], ...over });
	return w;
}

test("a merge of a named file starts one test, other files none; three merges during it lead to one more, of the newest commit", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick(2);
	assert.equal(w.added.length, 0, "what was merged before is not tested");
	w.push(2, [2], ["docs/a.md"]);
	await w.tick(2);
	assert.equal(w.added.length, 0);
	w.push(3);
	await w.tick(3);
	assert.equal(w.added.length, 1);
	const [jobId, data] = w.added[0];
	assert.deepEqual([data.cron, data.mainCheck.head, data.trigger.id, data.flow, data.repo], [true, sha(3), w.id, "smoke", "acme/web"]);
	assert.match(jobId, /^main-t-/);
	assert.equal(await w.checks0.begin(data, jobId), sha(3));
	for (const n of [4, 5, 6]) { w.push(n); await w.tick(); }
	assert.equal(w.added.length, 1);
	await w.checks0.said({ id: w.id, jobId, runId: "run-1", said: { result: "passed", what: [] } });
	w.jobs.set(jobId, "ended");
	const state = await w.tick(3);
	assert.deepEqual([state.word, state.tested.sha], ["works", sha(3)]);
	assert.deepEqual(w.added.map(([, d]) => d.mainCheck.head), [sha(3), sha(6)]);
	await w.test(null);
	await w.tick(3);
	assert.equal(w.added.length, 2);
});

test("a test that ended with no word leaves main not tested, and a job that was never added is added again", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	await w.tick();
	w.jobs.clear();
	await w.tick();
	assert.equal(w.added.length, 2);
	assert.equal(w.added[0][0], w.added[1][0], "under the same id");
	await w.test(undefined);
	const state = await w.tick();
	assert.deepEqual([state.word, state.run, state.tries], ["untested", null, 1]);
	assert.equal(w.opened.length, 0);
});

test("a failure holds merges of those files and opens one task; a later one adds to it; the ones that waited go on in the old order", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	assert.equal(await w.checks0.holds(w.change()), null);
	w.push(2);
	await w.tick();
	await w.test(["Export answers 500"]);
	assert.equal((await w.checks0.holds(w.change())).why, "main-fails");
	assert.equal(await w.checks0.holds(w.change({ files: async () => ["docs/a"] })), null);
	assert.equal(await w.checks0.holds(w.change({ repo: "acme/other" })), null);
	await w.tick(3);
	assert.deepEqual(w.opened, [[["Export answers 500"], "pi:fix"]]);
	assert.equal(await w.checks0.holds(w.change({ branch: "pi/issue-77" })), null, "its own fix is not held");
	const jobs = { r1: "gate-r1", r2: "gate-r2", r3: "gate-r3" };
	for (const runId of ["r2", "r1", "r3"]) { w.at += 1000; await w.checks0.hold(w.id, runId, { at: w.at, jobId: jobs[runId] }); }
	w.push(3);
	await w.tick();
	await w.test(["Export answers 500", "Login too"]);
	await w.tick(3);
	assert.equal(w.opened.length, 1, "one task");
	assert.equal(w.comments.length, 1);
	assert.match(w.comments[0][1], /Login too/);
	assert.deepEqual(w.woken, []);
	w.push(4);
	await w.tick();
	await w.test(null);
	await w.tick();
	assert.equal(w.tasks.get(77), false, "somebody fixed it: its task closes");
	assert.match(w.comments.at(-1)[1], /works again/);
	assert.equal(w.woken.at(-1), "gate-r2", "the one that waited longest");
	assert.equal((await w.checks0.holds(w.change({ runId: "r1" }))).why, "main-turn");
	assert.equal(await w.checks0.holds(w.change({ runId: "r2" })), null);
	await w.checks0.released("r2");
	assert.equal(w.woken.at(-1), "gate-r1");
	assert.equal(await w.checks0.holds(w.change({ runId: "r1" })), null);
	assert.equal(await w.checks0.holds(w.change({ runId: "new" })), null, "one that never waited is not behind them");
	w.at += HELD_LOST_MS + 1;
	assert.equal(await w.checks0.holds(w.change({ runId: "r3" })), null, "one whose look was lost holds nobody");
});

const failRound = async (w, n) => {
	w.pr = { number: 200 + n, state: "merged", mergedAt: w.at + 1 };
	w.push(n);
	await w.tick();
	await w.test(["Export answers 500"]);
	return w.tick(2);
};

test("three rounds and then one question; each round opens the task again and queues it once", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	await w.tick();
	await w.test(["Export answers 500"]);
	await w.tick(3);
	w.later = true;
	let state = await failRound(w, 3);
	assert.equal(state.fix.due, 2, "the last round's window still stands");
	w.later = false;
	state = await w.tick();
	assert.deepEqual([state.fix.due, state.fix.round, state.fix.jobId], [undefined, 2, "again-2"]);
	assert.equal(w.tasks.get(77), true);
	state = await failRound(w, 4);
	assert.equal(state.fix.round, MAIN_ROUNDS_MAX);
	assert.equal(w.asks.length, 0);
	state = await failRound(w, 5);
	assert.equal(w.asks.length, 1);
	await w.tick(3);
	assert.equal(w.asks.length, 1, "asked once");
	assert.deepEqual(w.again.filter((r) => r > MAIN_ROUNDS_MAX), []);
	assert.deepEqual(w.asks[0].choices.map((c) => c.key), ["one-more", "let-go"], "a merge with no commit known cannot be taken out");
	// One more round, by the person's word: the run goes on, and the next failure asks again.
	assert.equal(await w.checks0.answered({ id: w.id, choice: "one-more" }), false);
	state = await failRound(w, 6);
	assert.equal(w.asks.length, 2);
	assert.equal(await w.checks0.answered({ id: w.id, choice: "let-go" }), true);
	assert.equal(await w.checks0.holds(w.change()), null);
	assert.equal((await w.store.read(w.id)).word, "fails");
	assert.equal(await w.checks0.answered({ id: w.id, choice: "take-2" }), true);
	assert.match(w.comments.at(-1)[1], /opened #90, which takes #2 out/);
	w.takeOut = { refused: "changed-since" };
	assert.equal(await w.checks0.answered({ id: w.id, choice: "take-2" }), true);
	assert.match(w.comments.at(-1)[1], /could not take #2 out by itself/);
	assert.equal(await w.checks0.answered({ id: "gone", choice: "let-go" }), false);
});

test("the task closes though the forge was away, and though it was still being opened when main worked again", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	await w.tick();
	await w.test(["x"]);
	w.opening = true;
	await w.tick(2);
	w.push(3);
	await w.tick();
	await w.test(null);
	assert.notEqual((await w.tick(2)).fix, null, "not forgotten while it is being opened");
	w.opening = false;
	w.refuseTask = true;
	assert.notEqual((await w.tick(2)).fix, null);
	assert.equal(w.comments.length, 0);
	w.refuseTask = false;
	assert.equal((await w.tick()).fix, null);
	assert.deepEqual([w.tasks.get(77), w.comments.length], [false, 1]);
	await w.tick(2);
	assert.equal(w.comments.length, 1);
});

test("no project, no automation: the page can say why, it is asked again, and nothing is commented", { skip }, async (t) => {
	const w = await deployment(t);
	w.not = "no-project";
	await w.tick();
	w.push(2);
	await w.tick();
	await w.test(["x"]);
	assert.deepEqual((await w.tick(2)).fix, { not: "no-project" });
	w.not = null;
	assert.equal((await w.tick()).fix.ask, "ask-1");
});

test("the repository's own checks as the proof: two looks for a pass, never a pass from none, and no job", { skip }, async (t) => {
	const w = await deployment(t, { proof: "checks" });
	await w.tick();
	w.push(2);
	assert.equal((await w.tick()).word, "untested");
	w.checks = { state: "passed", names: ["test"], failing: [] };
	assert.equal((await w.tick()).word, "untested", "once is not enough");
	assert.equal((await w.tick()).word, "works");
	w.push(3);
	w.checks = { state: "failed", names: ["test"], failing: [{ name: "test" }, { name: "test" }] };
	const state = await w.tick();
	assert.deepEqual([state.word, state.tested.failed], ["fails", ["test"]]);
	w.push(4);
	w.checks = { state: "none", names: [], failing: [] };
	await w.tick();
	w.at += MAIN_CHECKS_WAIT_MS;
	const after = await w.tick();
	assert.deepEqual([after.word, after.want], ["fails", null]);
	assert.equal(w.added.length, 0);
});

test("what changed cannot be read: nothing moves, until it counts as touching everything", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2, [2], ["docs/a.md"]);
	w.unread = true;
	const state = await w.tick(MAIN_UNREAD_LOOKS - 1);
	assert.deepEqual([state.seen.sha, w.added.length], [sha(1), 0]);
	assert.equal((await w.tick()).seen.sha, sha(2));
	assert.equal(w.added.length, 1);
});

test("the word on open pull requests: written where it changed, and a missing right stops nothing else", { skip }, async (t) => {
	const w = await deployment(t, { fix: "pi:fix", status: true });
	w.open = [{ number: 30, head: sha(30), branch: "a", files: ["src/q.js"] }, { number: 31, head: sha(31), branch: "b", files: ["docs/q.md"] }, { number: 32, head: sha(32), branch: "pi/issue-77", files: ["src/q.js"] }];
	await w.tick(3);
	assert.deepEqual(w.statuses.map(([, state]) => state), ["success", "success", "success"], "not tested yet blocks nobody, said once");
	w.push(2);
	await w.tick();
	await w.test(["x"]);
	await w.tick(4);
	const last = new Map(w.statuses.map(([head, state]) => [head, state]));
	assert.deepEqual([last.get(sha(30)), last.get(sha(31)), last.get(sha(32))], ["failure", "success", "success"]);
	w.refuseStatus = true;
	w.push(3);
	await w.tick();
	await w.test(null);
	const state = await w.tick();
	assert.deepEqual([state.word, state.statusLacks], ["works", 403]);
});

test("an automation that is off, changed or gone: its test ends free, and it holds nothing; another repository starts again", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	await w.tick();
	const [jobId, data] = w.added.at(-1);
	assert.equal(await w.checks0.begin(data, "main-other"), null);
	assert.equal(await w.checks0.begin({ ...data, repo: "acme/else" }, jobId), null);
	await w.test(["x"]);
	const file = w.file;
	w.file = { triggers: [FIXER] };
	assert.equal(await w.checks0.holds(w.change()), null);
	assert.equal(await w.checks0.begin(data, jobId), null);
	w.file = { triggers: [entryOf(w.id, { fix: "pi:fix" }, { repository: "acme/new" }), FIXER] };
	assert.equal((await w.tick()).word, "untested");
	w.file = file;
});

test("two workers look at once: one test", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	const other = w.make();
	await Promise.all([w.checks0.tick(), other.tick(), w.checks0.tick()]);
	await Promise.all([other.tick(), w.checks0.tick()]);
	assert.equal(w.added.length, 1);
});

test("the task goes through New task, first in line, and a round is the automation's own job with what still fails", { skip }, async () => {
	const { triggers } = parseTriggersDocument(JSON.stringify({ version: 25, triggers: [entryOf("m", { fix: "pi:fix" }), FIXER] }), "t");
	const asked = [];
	const queued = [];
	const state = { id: "m", kind: "github", repo: "acme/web", branch: "main", merges: [{ number: 4, touches: true, test: "failed", sha: sha(4) }], tested: { sha: sha(9), failed: ["Export @sam closes #3"] }, fix: { number: 77, round: 3 } };
	const make = (projects, entries = triggers) => makeMainFixes({ tasks: { add: async (f) => (asked.push(f), { outcome: "added", ask: { id: "abc" } }), read: async () => ({ state: "started", ref: "github:acme/web#77", jobId: "j" }) }, entriesNow: () => entries, projects: () => projects, readItem: async () => ({ title: "T", body: "B" }), queueFor: async () => "pi-jobs", enqueue: async (...a) => (queued.push(a), { jobId: "j2" }) });
	const fixes = make([{ id: "shop", members: ["github:acme/web"] }]);
	assert.deepEqual(await fixes.open(state, triggers[0]), { ask: "abc" });
	assert.deepEqual([asked[0].first, asked[0].by, asked[0].mode, asked[0].automation.labels, asked[0].project], [true, "pi-dispatch", "start", ["pi:fix"], "shop"]);
	assert.match(asked[0].body, /Merged since it last worked: #4/);
	assert.deepEqual(await fixes.read("abc"), { number: 77, jobId: "j" });
	assert.deepEqual(await fixes.again(state, triggers[0], { round: 2, words: "STILL" }), { jobId: "j2" });
	const [kind, fields, queue, how] = queued[0];
	assert.deepEqual([kind, queue, how, fields.flow, fields.target.body, fields.trigger.deliveryId, fields.trigger.matched.label], ["github", "pi-jobs", { first: true }, "fix", "B\n\nSTILL", "main-m-77-r2", "pi:fix"]);
	assert.deepEqual(await make([]).open(state, triggers[0]), { not: "no-project" });
	assert.deepEqual(await make([{ id: "shop", members: ["github:acme/web"] }], [triggers[0]]).open(state, triggers[0]), { not: "no-automation" });
	assert.deepEqual(mainAsk(state).choices.map((c) => c.key), ["take-4", "one-more", "let-go"]);
});
