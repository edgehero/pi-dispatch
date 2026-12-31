import assert from "node:assert/strict";
import { test } from "node:test";
import { mainAsk, makeMainFixes } from "../src/main-check-fix.mjs";
import { HELD_LOST_MS, MAIN_CHECKS_WAIT_MS, MAIN_LOOK_MS, MAIN_UNREAD_LOOKS, makeMainChecks, makeTestState } from "../src/main-check-start.mjs";
import { MAIN_ASKS, MAIN_ROUNDS_MAX, mergesGo, suspectsOf } from "../src/main-check.mjs";
import { tallyChecks } from "../src/merge-gate-reads.mjs";
import { QUESTION_CHOICES_MAX, QUESTION_CHOICES_MIN } from "../src/question-contract.mjs";
import { mainHeldKey, mainLockKey, mainStateKey, makeMainStore } from "../src/main-check-store.mjs";
import { DIED, runOfTries } from "./helpers/run-tries.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";

// Issue #1581: the worker's look at main against a real Valkey, with a forge, a queue and New task of the test's own.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the tests of main REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";
const sha = (n) => n.toString(16).padStart(40, "0");
const FIXER = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 30 } };
const entryOf = (id, main, over = {}) => ({ on: { type: "after_merge", id, paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", ...(main.proof === "checks" ? {} : { flow: "smoke", task: "Test it." }), main, ...over } });

async function deployment(t, main = { fix: "pi:fix" }, parts = null) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const id = `t-${Math.random().toString(36).slice(2, 12)}`;
	t.after(async () => { await redis.del(mainStateKey(id), mainHeldKey(id), mainLockKey(id)); redis.disconnect(); });
	const w = { at: 1_000_000, tip: sha(1), files: ["src/a.js"], merged: [], open: [], jobs: new Map(), added: [], woken: [], comments: [], tasks: new Map(), asks: [], told: [], opened: [], again: [], statuses: [], pr: null, take: null, end: null, checks: { state: "none", names: [], failing: [] }, unread: false, logs: [], refuseStatus: false };
	w.file = { triggers: [entryOf(id, main), FIXER] };
	const entriesNow = () => parseTriggersDocument(JSON.stringify({ version: 25, ...w.file }), "t").triggers;
	const store = makeMainStore({ redis });
	const read = {
		defaultBranchOf: async () => "main", branchTipOf: async () => w.tip, findWorkPullRequest: async ({ branch }) => (branch.startsWith("pi/take-out-") ? w.take : w.pr), checkCountsOf: async () => w.checks,
		readChangeSet: async () => { if (w.unread) throw new Error("gone"); return { changes: w.files.map((path) => ({ path })) }; },
		pullRequestPathsOf: async ({ number }) => ({ paths: [...w.merged, ...w.open].find((p) => p.number === number)?.files ?? [], whole: true }),
	};
	const make = () => makeMainChecks({
		entriesNow, store, parts, now: () => w.at, log: (event, fields) => w.logs.push([event, fields]),
		forges: { github: { reads: async () => ({ request: null, token: "t" }), read } },
		forge: {
			mergedSince: async ({ since }) => w.merged.filter((m) => m.at >= since).map(({ files: _f, ...m }) => ({ sha: null, title: `c${m.number}`, by: "sam", ...m })),
			openInto: async () => w.open.map((p) => ({ own: true, ...p })), setMainStatus: async (s) => { if (w.refuseStatus) throw Object.assign(new Error("no"), { status: 403 }); w.statuses.push([s.sha, s.state, s.description]); },
			commentOnTask: async ({ number, body }) => { if (w.refuseComment) throw Object.assign(new Error("bad gateway"), { status: 502 }); w.comments.push([number, body]); },
			setTaskOpen: async ({ number, open }) => { if (w.refuseTask) throw typeof w.refuseTask === "number" ? Object.assign(new Error("no"), { status: w.refuseTask }) : new Error("down"); w.tasks.set(number, open); },
		},
		write: async () => null,
		queue: { add: async (data, jobId) => { w.added.push([jobId, data]); w.jobs.set(jobId, "live"); }, stateOf: async (jobId) => w.jobs.get(jobId) ?? "missing", wake: async (jobId) => w.woken.push(jobId) },
		fixes: { open: async (state, entry) => (w.not ? { not: w.not } : (w.opened.push([state.tested.failed, entry.run.main.fix]), { ask: `ask-${w.opened.length}` })), read: async () => (w.opening ? null : w.refusedAsk ?? { number: 77, jobId: "job-77" }), closedAt: async () => w.closedAt ?? null, again: async (_s, _e, more) => { w.again.push(more.round); if (more.fault > 0) (w.faults ??= []).push(more.fault); if (w.later) return { later: true }; w.jobs.set(`again-${more.round}`, "live"); return { jobId: `again-${more.round}` }; }, lastEnd: async () => (typeof w.end === "string" ? { word: w.end, reason: w.reason ?? null } : w.end ?? { word: "none" }), atWork: async () => w.atWork === true, asked: async () => w.asked ?? "stands" },
		askPerson: async (state, _entry, why) => { if (w.refuseAsk) return false; w.asks.push({ why, ...mainAsk(state, why) }); return true; },
		takeOut: async ({ merge }) => w.takeOut ?? { branch: `pi/take-out-${merge.number}`, pullRequest: 90 },
		onTakenOut: (...said) => { w.told.push(said); throw new Error("a script"); },
	});
	w.jobs.set("job-77", "live");
	w.checks0 = make();
	w.id = id;
	w.store = store;
	w.make = make;
	// An answer to the question as it stands: about the failure of now, unless a test says another.
	w.answered = async (answer) => w.checks0.answered({ since: (await store.read(id))?.since, ...answer });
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
	// The worker stopped between the state and the queue: the job was never added.
	w.jobs.clear();
	await w.store.update(w.id, ({ run: { added: _a, ...run }, ...rest }) => ({ ...rest, run }));
	await w.tick();
	assert.equal(w.added.length, 2);
	assert.equal(w.added[0][0], w.added[1][0], "under the same id");
	await w.test(undefined);
	const state = await w.tick();
	assert.deepEqual([state.word, state.run, state.tries], ["untested", null, 1]);
	assert.equal(w.opened.length, 0);
});

test("a test that a fault stopped goes back in line, so it is no test that said nothing (#1580)", async () => {
	const job = (state, returnvalue = null) => ({ getState: async () => state, returnvalue });
	const jobs = { a: job("failed"), b: job("completed", { reason: "job-image-missing" }), c: job("completed", { reason: "operator-cancel" }), d: job("delayed") };
	const stateOf = (owed) => makeTestState({ queues: async () => [{ getJob: async () => undefined }, { getJob: async (id) => jobs[id] }], owes: async (id) => owed.includes(id) });
	const all = (of) => Promise.all(["a", "b", "c", "d", "e"].map(of));
	assert.deepEqual(await all(stateOf([])), ["ended", "ended", "cancelled", "live", "missing"]);
	assert.deepEqual(await all(stateOf(["a", "b"])), ["live", "live", "cancelled", "live", "missing"]);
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
	for (const runId of ["r2", "r1", "r3"]) { w.at += 1000; await w.checks0.hold(w.id, runId, { at: w.at, jobId: jobs[runId], number: 7 }); }
	assert.deepEqual((await w.store.held(w.id)).map((row) => [row.runId, row.number]), [["r2", 7], ["r1", 7], ["r3", 7]], "a page names the pull requests that wait");
	// Its fix looked before its pull request was known here, so it stands in their line. They wait for main, and main waits for it.
	await w.checks0.hold(w.id, "fix-run", { at: w.at + 1, jobId: "gate-fix", number: 78 });
	assert.equal(await w.checks0.holds(w.change({ runId: "fix-run", branch: "pi/issue-77" })), null, "the fix never waits its turn while main fails");
	assert.equal((await w.checks0.holds(w.change({ runId: "r3" }))).why, "main-fails");
	assert.equal(await w.store.letGo(w.id, "fix-run"), true);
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
	w.pr = { number: n, state: "merged", mergedAt: w.at + 1 };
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
	assert.deepEqual(w.asks[0].choices.map((c) => c.key), ["test-again", "one-more", "let-go"], "a merge with no commit known cannot be taken out");
	// One more round, by the person's word: the run goes on, and the next failure asks again.
	assert.equal(await w.answered({ id: w.id, choice: "one-more", jobId: "answer-1" }), false);
	w.jobs.set("answer-1", "live");
	assert.equal((await w.tick(2)).fix.jobId, "answer-1", "its own run is the round");
	state = await failRound(w, 6);
	assert.equal(w.asks.length, 2);
	const { since } = await w.store.read(w.id);
	const stood = [await w.store.read(w.id), w.comments.length];
	// Issue #1641: the pickup asks first, before the gates of a run, and writes nothing by it.
	const ends = (choice, over = {}) => w.checks0.endsHere({ id: w.id, choice, since, ...over });
	assert.deepEqual(await Promise.all(["let-go", "take-2", "test-again", "one-more", null, "take-2x"].map((choice) => ends(choice))), [true, true, true, false, false, false]);
	assert.deepEqual([await ends("one-more", { since: since - 1 }), await ends("one-more", { id: "gone" }), await ends("let-go", { id: "gone" })], [true, false, true]);
	for (const other of [since - 1, undefined]) for (const choice of ["let-go", "take-2", "test-again", "one-more"]) assert.equal(await w.answered({ id: w.id, choice, since: other }), true, "nothing runs for it either");
	assert.deepEqual([await w.store.read(w.id), w.comments.length], stood);
	assert.equal((await w.checks0.holds(w.change()))?.why, "main-fails", "an answer about an earlier failure lets nothing go on");
	assert.equal(await w.answered({ id: w.id, choice: "let-go" }), true);
	assert.equal(await w.checks0.holds(w.change()), null);
	assert.equal((await w.store.read(w.id)).word, "fails");
	assert.equal(await w.answered({ id: w.id, choice: "take-2" }), true);
	assert.match(w.comments.at(-1)[1], /opened #90, which takes #2 out/);
	w.takeOut = { refused: "changed-since" };
	assert.equal(await w.answered({ id: w.id, choice: "take-2" }), true);
	assert.match(w.comments.at(-1)[1], /could not take #2 out by itself/);
	assert.deepEqual(w.told, [[w.id, 90]], "a phone hears of the pull request that waits, not of one that never came (issue #1326)");
	assert.equal(await w.answered({ id: "gone", choice: "let-go" }), true, "nothing to let go, and nothing to run");
	assert.equal(await w.answered({ id: "gone", choice: "one-more" }), false);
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
	w.checks = { state: "failed", names: ["test"], failing: [{ name: "test", conclusion: "failure" }, { name: "test", conclusion: "failure" }, { name: "lint", conclusion: "cancelled" }] };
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
	await fixes.again(state, triggers[0], { round: 2, fault: 1, words: "STILL" });
	assert.equal(queued[1][1].trigger.deliveryId, "main-m-77-r2-f1", "the same round once more is another job");
	assert.deepEqual(await make([]).open(state, triggers[0]), { not: "no-project" });
	// Issue #1835: it was fixed before and fails again.
	const back = [{ ref: "github:acme/web#61", title: "main does not work: Export @sam closes #3", at: Date.parse("2026-12-01T10:00:00Z"), pr: 62 }];
	const looked = [];
	const again = makeMainFixes({ tasks: { add: async (f) => (asked.push(f), { outcome: "added", ask: { id: "abd" } }) }, entriesNow: () => triggers, projects: () => [{ id: "shop", members: ["github:acme/web"] }], triedBefore: async (...a) => (looked.push(a), back) });
	assert.deepEqual(await again.open(state, triggers[0]), { ask: "abd" });
	assert.deepEqual(looked, [["github:acme/web", asked[0].title]]);
	assert.deepEqual([asked[0].back, asked.at(-1).back, asked.at(-1).title], [undefined, back, asked[0].title]);
	assert.ok(asked.at(-1).body.startsWith(asked[0].body) && /## It came back\n\n[^\n]+\n\n- #61, closed on 1 Dec 2026 with pull request #62$/.test(asked.at(-1).body), asked.at(-1).body);
	assert.deepEqual(await make([{ id: "shop", members: ["github:acme/web"] }], [triggers[0]]).open(state, triggers[0]), { not: "no-automation" });
	assert.deepEqual(mainAsk(state).choices.map((c) => c.key), ["take-4", "test-again", "one-more", "let-go"]);
});

/** A deployment whose main fails since #2, with its task open and its fix at work. */
async function broken(t, main) {
	const w = await deployment(t, main);
	await w.tick();
	w.push(2);
	await w.tick();
	await w.test(["Export answers 500"]);
	w.state = await w.tick(3);
	assert.deepEqual([w.state.word, w.state.fix.number, w.state.fix.round], ["fails", 77, 1]);
	return w;
}
const whys = (w) => w.asks.map((a) => a.why);

test("a fix whose run ends with no pull request uses its round, and after the last one a person is asked", { skip }, async (t) => {
	const w = await broken(t);
	// It asked a person something, and waits: that is no round.
	w.jobs.set("job-77", "ended");
	w.end = "ended";
	w.atWork = true;
	assert.equal((await w.tick(60)).fix.round, 1);
	w.atWork = false;
	for (const round of [2, 3]) {
		const state = await w.tick(4);
		assert.deepEqual([state.fix.round, state.fix.jobId, state.fix.due], [round, `again-${round}`, undefined]);
		w.jobs.set(`again-${round}`, "ended");
	}
	await w.tick(4);
	assert.deepEqual([whys(w), w.again], [["rounds"], [2, 3]]);
	assert.equal((await w.tick(500)).fix.asked, "rounds");
	assert.equal(w.asks.length, 1, "asked once");
});

test("a fix a person stopped, or a pull request they closed, is not tried again: a person is asked", { skip }, async (t) => {
	for (const [name, set] of [
		["cancelled at work", (w) => { w.jobs.set("job-77", "cancelled"); w.end = "cancelled"; }],
		["taken out of line, so without a record", (w) => { w.jobs.delete("job-77"); }],
		["stopped between two tries, so its last record is not the end", (w) => { w.jobs.delete("job-77"); w.end = "open"; }],
		["its pull request closed", (w) => { w.pr = { number: 9, state: "closed", mergedAt: null }; }],
	]) {
		const w = await broken(t);
		set(w);
		await w.tick(35);
		assert.deepEqual([whys(w), w.again], [["stopped"], []], name);
	}
	// A run that just ended may not have its record yet, and a record nobody can read says nothing.
	const w = await broken(t);
	w.jobs.set("job-77", "ended");
	assert.equal((await w.tick(5)).fix.question, undefined);
	w.end = "unread";
	await w.tick(500);
	assert.deepEqual(w.asks, []);
});

test("a fix that is merged and whose test says nothing three times: a person is asked, and may have it tested again", { skip }, async (t) => {
	const w = await broken(t);
	w.pr = { number: 3, state: "merged", mergedAt: w.at + 1 };
	w.push(3);
	for (let i = 0; i < 3; i++) { await w.tick(35); await w.test(undefined); }
	let state = await w.tick(60);
	assert.deepEqual([state.word, whys(w), state.fix.round], ["fails", ["no-word"], 1]);
	assert.deepEqual(w.asks[0].choices.map((c) => c.key), ["test-again", "one-more", "let-go"]);
	const before = w.added.length;
	assert.equal(await w.answered({ id: w.id, choice: "test-again" }), true);
	await w.tick(2);
	assert.equal(w.added.length, before + 1);
	await w.test(null);
	state = await w.tick(2);
	assert.deepEqual([state.word, state.fix, w.tasks.get(77)], ["works", null, false]);
});

test("a fix that touched no file the automation names is tested all the same, once", { skip }, async (t) => {
	const w = await broken(t);
	const before = w.added.length;
	w.pr = { number: 3, state: "merged", mergedAt: w.at + 1 };
	w.push(3, [3], ["config/a.yml"]);
	await w.tick(8);
	assert.equal(w.added.length, before + 1);
	await w.test(["Export answers 500"]);
	const state = await w.tick(3);
	assert.deepEqual([state.fix.round, w.added.length], [2, before + 1]);
});

test("a round is used by a test that had the fix in it, never by one that began before it was merged", { skip }, async (t) => {
	const w = await broken(t);
	w.push(3);
	await w.tick();
	const [jobId, data] = w.added.at(-1);
	assert.equal(await w.checks0.begin(data, jobId), sha(3));
	w.pr = { number: 4, state: "merged", mergedAt: w.at + 1 };
	w.push(4);
	await w.tick();
	await w.checks0.said({ id: w.id, jobId, runId: "r", said: { result: "failed", what: ["Still"] } });
	w.jobs.set(jobId, "ended");
	assert.equal((await w.tick(2)).fix.round, 1, "4 is not tested yet");
	await w.test(["Still"]);
	const { fix } = await w.tick(2);
	assert.equal(fix.round, 2);
	assert.deepEqual([fix.rounds.length, fix.rounds[0].number, fix.rounds[0].count, fix.rounds[0].failed], [1, 4, 1, ["Still"]], "and what it came to is kept: its pull request and what its test then said");
});

test("a call that fails loses neither the question nor the open task", { skip }, async (t) => {
	const w = await broken(t);
	w.refuseComment = true;
	w.refuseTask = true;
	await failRound(w, 3);
	let state = await w.tick(5);
	assert.deepEqual([state.fix.round, state.fix.due, state.fix.open, w.again], [2, 2, true, []], "its job waits until the task is open");
	w.refuseTask = false;
	state = await w.tick();
	assert.deepEqual([state.fix.due, w.again, w.tasks.get(77)], [undefined, [2], true]);
	await failRound(w, 4);
	w.refuseAsk = true;
	await failRound(w, 5);
	state = await w.tick(5);
	assert.deepEqual([state.fix.question, w.asks.length], ["rounds", 0]);
	w.refuseAsk = false;
	await w.tick(20);
	assert.deepEqual(whys(w), ["rounds"]);
});

test("a merge that could not be taken out: the question comes back without it; one that was taken out in vain does too", { skip }, async (t) => {
	const w = await broken(t);
	w.merged[0].sha = sha(2);
	await w.store.update(w.id, (s) => ({ ...s, merges: s.merges.map((m) => ({ ...m, sha: sha(m.number) })) }));
	w.jobs.set("job-77", "cancelled");
	w.end = "cancelled";
	await w.tick(2);
	assert.deepEqual(w.asks[0].choices.map((c) => c.key), ["take-2", "test-again", "one-more", "let-go"]);
	w.takeOut = { refused: "changed-since" };
	assert.equal(await w.answered({ id: w.id, choice: "take-2" }), true);
	await w.tick(3);
	assert.deepEqual([whys(w), w.asks[1].choices.map((c) => c.key)], [["stopped", "refused"], ["test-again", "one-more", "let-go"]]);
	// Another one goes out, its pull request is merged, and main still fails.
	w.push(3);
	await w.tick();
	await w.test(["Export answers 500"]);
	w.takeOut = null;
	assert.equal(await w.answered({ id: w.id, choice: "take-3" }), true);
	w.take = { number: 90, state: "open", mergedAt: null };
	await w.tick(100);
	assert.equal(w.asks.length, 2, "a person has it");
	w.take = { number: 90, state: "merged", mergedAt: w.at + 1 };
	w.push(90);
	await w.tick();
	await w.test(["Export answers 500"]);
	await w.tick(3);
	assert.deepEqual(whys(w), ["stopped", "refused", "taken"]);
});

test("a pass clears what failed before it, so a later failure names only what came since", { skip }, async (t) => {
	const w = await broken(t);
	w.push(3);
	await w.tick();
	await w.test(null);
	await w.tick(2);
	w.push(4);
	await w.tick();
	await w.test(["Login"]);
	const state = await w.tick(2);
	assert.deepEqual(suspectsOf(state).map((m) => m.number), [4]);
	// One that came in after it broke, such as its own fix, is no cause of it and is never offered to be taken out.
	const later = { ...state, merges: [{ ...state.merges.find((m) => m.number === 4), number: 9, at: state.since + 1 }, ...state.merges] };
	assert.deepEqual(suspectsOf(later).map((m) => m.number), [4]);
});

test("a test that a person takes out of line, or stops, is not started again by itself", { skip }, async (t) => {
	for (const stands of [undefined, "cancelled"]) {
		const w = await deployment(t);
		await w.tick();
		w.push(2);
		await w.tick();
		if (stands === undefined) w.jobs.clear();
		else w.jobs.set(w.added[0][0], stands);
		const state = await w.tick(120);
		assert.deepEqual([w.added.length, state.run, state.word], [1, null, "untested"]);
		w.push(3);
		await w.tick();
		assert.equal(w.added.length, 2, "the next merge asks again");
	}
});

test("a test that is refused before it begins is tried like one that said nothing: three times, half an hour apart", { skip }, async (t) => {
	const w = await deployment(t);
	await w.tick();
	w.push(2);
	await w.tick();
	w.jobs.set(w.added[0][0], "ended");
	await w.tick(20);
	assert.equal(w.added.length, 1);
	for (let i = 0; i < 200; i++) { await w.tick(); w.jobs.set(w.added.at(-1)[0], "ended"); }
	assert.equal(w.added.length, 3);
});

test("checks that judge nothing decide nothing, and a run of them again on the same commit is seen", { skip }, async (t) => {
	const w = await deployment(t, { proof: "checks", fix: "pi:fix" });
	await w.tick();
	w.push(2);
	const says = (runs) => { w.checks = tallyChecks({ check_runs: runs.map(([name, conclusion]) => ({ name, status: "completed", conclusion })) }, null); };
	for (const conclusion of ["cancelled", "action_required", "skipped", "neutral", "stale"]) {
		says([["test", conclusion]]);
		assert.equal((await w.tick(3)).word, "untested", conclusion);
	}
	assert.equal(w.opened.length, 0);
	says([["test", "failure"], ["lint", "cancelled"]]);
	let state = await w.tick(3);
	assert.deepEqual([state.word, state.tested.failed, w.opened.length], ["fails", ["test"], 1]);
	const heard = state.tested.at;
	assert.equal((await w.tick(5)).tested.at, heard, "the same failure is one failure");
	says([["test", "success"], ["lint", "skipped"]]);
	assert.equal((await w.tick()).word, "fails", "two looks, here too");
	state = await w.tick(2);
	assert.deepEqual([state.word, state.fix], ["works", null]);
});

test("a task that is gone is closed, and one that is gone while main fails is opened anew", { skip }, async (t) => {
	const w = await broken(t);
	w.push(3);
	await w.tick();
	await w.test(null);
	w.refuseTask = 410;
	assert.equal((await w.tick(2)).fix, null);
	w.refuseTask = false;
	w.push(4);
	await w.tick();
	await w.test(["Login"]);
	await w.tick(2);
	assert.equal(w.opened.length, 2);
	w.jobs.set("job-77", "ended");
	w.end = "ended";
	w.refuseTask = 404;
	await w.tick(4);
	w.refuseTask = false;
	w.jobs.set("job-77", "live");
	await w.tick(2);
	assert.equal(w.opened.length, 3);
});

test("an answer that comes when main works again starts nothing, whatever it says", { skip }, async (t) => {
	const w = await broken(t);
	w.push(3);
	await w.tick();
	await w.test(null);
	await w.tick(2);
	for (const choice of ["let-go", "take-2", "test-again", "one-more", null]) assert.equal(await w.answered({ id: w.id, choice }), true, String(choice));
	assert.equal(await w.checks0.endsHere({ id: w.id, choice: "one-more", since: 1 }), true, "main works again: nothing runs for it");
	assert.equal((await w.store.read(w.id)).letGo, false);
});

// Issue #1668: what a test says of the project's parts is handed on before main's own state is written, with where the failure can come from.
function heard(over = {}) {
	const said = [];
	const note = (call) => async (...args) => { said.push([call, ...args]); };
	return { said, of: (call) => said.filter(([c]) => c === call).map(([, args]) => args), partsFor: () => [{ id: "checkout", name: "Checkout" }], tested: note("tested"), checked: note("checked"), looked: note("looked"), mends: note("mends"), ...over };
}

test("a test's word of each part goes on with its run, its suspects and, once main is put right, its fix", { skip }, async (t) => {
	const parts = heard();
	const w = await deployment(t, { fix: "pi:fix" }, parts);
	const say = async (result, rows, files = []) => {
		const [jobId, data] = w.added.at(-1);
		await w.checks0.begin(data, jobId);
		await w.checks0.said({ id: w.id, jobId, runId: `run-${jobId}`, said: { result, what: result === "failed" ? ["Pay answers 500"] : [], ...(rows && { parts: rows }) }, files });
		w.jobs.set(jobId, "ended");
		return [data, jobId];
	};
	await w.tick();
	w.push(2);
	await w.tick();
	const rows = [{ id: "checkout", result: "broke", what: "pay answers 500" }];
	const [data, jobId] = await say("failed", rows, [{ name: "screen.png" }]);
	assert.deepEqual(w.checks0.partsFor(data), [{ id: "checkout", name: "Checkout" }]);
	const [first] = parts.of("tested");
	assert.deepEqual([first.kind, first.repo, first.automation, first.sha, first.runId, first.rows, first.suspects.map((m) => m.number), first.fix], ["github", "acme/web", w.id, sha(2), `run-${jobId}`, rows, [2], null]);
	assert.deepEqual(parts.of("looked")[0], { kind: "github", repo: "acme/web", jobId, files: [{ name: "screen.png" }], what: w.id });
	await w.checks0.said({ id: w.id, jobId, runId: "late", said: { result: "passed", what: [], parts: [] } });
	assert.equal(parts.of("tested").length, 1, "a test that is over says nothing more");
	await w.tick(2);
	assert.deepEqual(parts.of("mends")[0], { kind: "github", repo: "acme/web", number: 77 }, "the task that puts main right is repair");
	w.push(3);
	await w.tick();
	await say("passed", [{ id: "checkout", result: "works" }]);
	assert.deepEqual([parts.of("tested")[1].suspects, parts.of("tested")[1].fix.number], [[], 77]);
	w.push(4);
	await w.tick();
	await say("passed");
	assert.equal(parts.of("tested").length, 2, "an image that says nothing of parts leaves them as they were");
	const old = await w.store.read(w.id);
	assert.equal(Object.hasOwn(old.tested, "partless"), false);
});

test("the repository's checks go on by name, those that failed and those that passed apart", { skip }, async (t) => {
	const parts = heard();
	const w = await deployment(t, { proof: "checks" }, parts);
	const tally = (runs) => tallyChecks({ check_runs: runs.map(([name, conclusion]) => ({ name, status: "completed", conclusion })) }, null);
	await w.tick();
	w.push(2);
	w.checks = tally([["build", "success"], ["e2e", "failure"]]);
	await w.tick(2);
	const [got] = parts.of("checked");
	assert.deepEqual([got.sha, got.passed, got.failed, got.suspects.map((m) => m.number)], [sha(2), ["build"], ["e2e"], [2]]);
	const told = parts.of("checked").length;
	assert.deepEqual(parts.of("checked").map((c) => c.failed.join()), Array(told).fill("e2e"));
	w.checks = tally([["build", "success"], ["e2e", "success"]]);
	await w.tick();
	assert.equal(parts.of("checked").length, told, "a pass is only told once a second look saw it");
	await w.tick();
	assert.deepEqual([parts.of("checked").length, parts.of("checked").at(-1).passed, parts.of("checked").at(-1).failed], [told + 1, ["build", "e2e"], []]);
});

test("beside a check that failed, only a check that did pass is good for its part, and one that ends later is told while main goes on failing", { skip }, async (t) => {
	const parts = heard();
	const w = await deployment(t, { proof: "checks" }, parts);
	const tally = (runs) => tallyChecks({ check_runs: runs.map(([name, conclusion]) => ({ name, status: conclusion === null ? "in_progress" : "completed", conclusion })) }, null);
	const said = () => { const got = parts.of("checked").at(-1); return [got.passed, got.failed, got.waiting]; };
	await w.tick();
	w.push(2);
	w.checks = tally([["build", "success"], ["lint", "failure"], ["e2e", null], ["docs", "skipped"]]);
	await w.tick(2);
	assert.deepEqual(said(), [["build"], ["lint"], ["e2e"]], "running is not passed, and neither is skipped");
	assert.equal(parts.of("checked")[0].fix, null);
	w.checks = tally([["build", "success"], ["lint", "failure"], ["e2e", "failure"], ["docs", "skipped"]]);
	await w.tick();
	assert.deepEqual(said(), [["build"], ["lint", "e2e"], []], "its break is told, though main failed already");
	assert.deepEqual(parts.of("checked").at(-1).suspects.map((m) => m.number), [2]);
	assert.equal(Number.isSafeInteger(parts.of("checked").at(-1).seenAt), true);
	w.checks = tally([["build", "success"], ["lint", "failure"], ["e2e", "success"], ["docs", "skipped"]]);
	await w.tick();
	assert.deepEqual(said(), [["build", "e2e"], ["lint"], []]);
	w.push(3, [3], ["docs/a.md"]);
	w.checks = tally([["e2e", "success"]]);
	await w.tick(3);
	assert.equal((await w.store.read(w.id)).word, "fails", "a later commit without the check that failed does not say that main works");
	assert.deepEqual([parts.of("checked").at(-1).sha, ...said()], [sha(3), ["e2e"], [], []], "a part's own check that passed there does say it of the part");
});

test("a repository has one test of main, so no two of them hold each other's fix back", () => {
	const load = (...triggers) => parseTriggersDocument(JSON.stringify({ version: 25, triggers }), "t").triggers;
	assert.throws(() => load(entryOf("a", {}), entryOf("b", {}, { repository: "Acme/Web" })), /after_merge trigger "b": "a" tests Acme\/Web already/);
	assert.equal(load(entryOf("a", {}), entryOf("b", {}, { repository: "acme/api" })).length, 2);
	assert.equal(load(entryOf("a", {}), { ...entryOf("b", {}), off: true }).length, 2, "one that is off tests nothing");
});

test("a question never offers more than one may hold, whatever it is about and however many merges it may be", () => {
	for (const why of MAIN_ASKS) for (let n = 0; n < 6; n++) {
		const merges = Array.from({ length: n }, (_, i) => ({ number: 40 - i, touches: true, test: "failed", sha: sha(40 - i) }));
		const keys = mainAsk({ branch: "main", merges, tested: { sha: sha(9), failed: ["x"] }, fix: { round: 3, fault: { reason: "job-image-missing" } } }, why).choices.map((c) => c.key);
		assert.ok(keys.length >= QUESTION_CHOICES_MIN && keys.length <= QUESTION_CHOICES_MAX, `${why}, ${n}: ${keys}`);
		assert.deepEqual([keys.at(-2), keys.at(-1), n === 0 || keys.includes("take-40")], ["one-more", "let-go", true]);
		assert.equal(keys.includes("test-again"), why === "no-word" || n < 2, `${why}, ${n}`);
	}
	assert.match(mainAsk({ branch: "main", merges: [], tested: { sha: sha(9), failed: ["x"] }, fix: { round: 2, fault: { reason: "job-image-missing" } } }, "fault").text, /each run to fix it was stopped before it could: `job-image-missing`/);
});

test("an open pull request of the fix, and one that could not be read, use no round", { skip }, async (t) => {
	const w = await broken(t);
	Object.assign(w, { end: "ended", pr: { unread: true } });
	w.jobs.set("job-77", "ended");
	assert.deepEqual([(await w.tick(60)).fix.round, w.again], [1, []], "a read that was refused is no read of none");
	// A person closed it, said one more, and the run opened it again.
	w.pr = { number: 9, state: "closed", mergedAt: null };
	await w.tick(3);
	assert.deepEqual(whys(w), ["stopped"]);
	assert.equal(await w.answered({ id: w.id, choice: "one-more", jobId: "answer-1" }), false);
	assert.equal(await w.answered({ id: w.id, choice: "one-more", jobId: "answer-1" }), false);
	assert.equal((await w.store.read(w.id)).fix.round, 2, "the same answer, picked up twice, is one round");
	w.jobs.set("answer-1", "live");
	await w.tick(2);
	w.pr = { number: 9, state: "open", mergedAt: null };
	w.jobs.set("answer-1", "ended");
	assert.deepEqual([(await w.tick(60)).fix.round, w.again], [2, []]);
	w.pr = { number: 9, state: "closed", mergedAt: null };
	await w.tick(3);
	assert.deepEqual([whys(w), w.again], [["stopped", "stopped"], []], "closed once more, it is a person's no once more");
});

test("a run that ends long after it started has the same time for its record", { skip }, async (t) => {
	const w = await broken(t);
	await w.tick(45);
	w.jobs.set("job-77", "ended");
	await w.tick(2);
	assert.deepEqual([whys(w), w.again], [[], []]);
	w.end = "ended";
	await w.tick(4);
	assert.deepEqual([whys(w), w.again], [[], [2]]);
});

for (const reason of ["job-image-missing", "login-sign-in-expired", "plan-credit-closed"]) test(`a fault is no try: the same round goes in line an hour later, and the third time a person is asked (${reason})`, { skip }, async (t) => {
	const w = await broken(t);
	// The word is the one the task's own record gives for a run that never began.
	const run = { runId: "r", endedAt: 20, outcome: reason === "job-image-missing" ? "policy" : "failed", reason, ran: false, final: true };
	const { word } = await makeMainFixes({ entriesNow: () => [], projects: () => [], runsOf: async () => [run] }).lastEnd({ id: "m", kind: "github", repo: "acme/web", fix: { number: 77 } }, 10);
	Object.assign(w, { end: word, reason });
	w.jobs.set("job-77", "ended");
	await w.tick(30);
	assert.deepEqual([whys(w), w.again], [[], []]);
	let state = await w.tick(40);
	assert.deepEqual([state.fix.round, w.again, w.faults], [1, [1], [1]]);
	w.jobs.set("again-1", "ended");
	state = await w.tick(70);
	assert.deepEqual([state.fix.round, w.again, w.faults], [1, [1, 1], [1, 2]]);
	w.jobs.set("again-1", "ended");
	await w.tick(5);
	assert.deepEqual([whys(w), (await w.store.read(w.id)).fix.round], [["fault"], 1]);
	assert.equal(await w.answered({ id: w.id, choice: "one-more", jobId: "answer-1" }), false);
	assert.equal((await w.store.read(w.id)).fix.fault, undefined, "a new round has its own");
});

test("a person closed the task, or took the question back: nothing opens or asks again until main works", { skip }, async (t) => {
	for (const [name, end, asked] of [["closed while its run waited", "closed", null], ["the question taken back", "cancelled", "left"], ["the task closed with its question", "cancelled", "closed"]]) {
		const w = await broken(t);
		w.end = end;
		w.jobs.set("job-77", "ended");
		await w.tick(3);
		assert.equal(w.asks.length, asked === null ? 0 : 1, name);
		if (asked !== null) w.asked = asked;
		await w.tick(2);
		w.tasks.clear();
		if (asked === null) w.pr = { number: 9, state: "closed", mergedAt: null };
		w.push(3);
		await w.tick();
		await w.test(["Export answers 500"]);
		const state = await w.tick(600);
		assert.deepEqual([state.fix.left, w.asks.length, w.again, [...w.tasks]], [asked === "left" ? "withdrawn" : "closed", asked === null ? 0 : 1, [], []], name);
		assert.equal(w.comments.length, 1, `${name}: it hears of the later failure`);
		w.push(4);
		await w.tick();
		await w.test(null);
		assert.equal((await w.tick(2)).fix, null, name);
	}
});

test("a question that ended with no answer is asked again", { skip }, async (t) => {
	const w = await broken(t);
	w.end = "cancelled";
	w.jobs.set("job-77", "ended");
	await w.tick(3);
	w.asked = "gone";
	await w.tick(1);
	w.asked = "stands";
	const state = await w.tick(100);
	assert.deepEqual([whys(w), state.fix.asked, state.fix.question], [["stopped", "stopped"], "stopped", undefined]);
});

test("a task that was refused, or that may have been made, is asked for again an hour later; the last, after three, once a day", { skip }, async (t) => {
	for (const [unsure, times] of [[true, 3], [false, 7]]) {
		const w = await deployment(t);
		w.refusedAsk = { over: unsure ? "no-answer" : "not-allowed", ...(unsure && { unsure: true }) };
		await w.tick();
		w.push(2);
		await w.tick();
		await w.test(["x"]);
		let state = await w.tick(40);
		assert.deepEqual([w.opened.length, state.fix.why], [1, w.refusedAsk.over]);
		state = await w.tick(360);
		assert.deepEqual([w.opened.length, state.fix.why], [times, w.refusedAsk.over]);
		if (unsure) { state = await w.tick(24 * 60); assert.deepEqual([w.opened.length, state.fix.why], [4, w.refusedAsk.over]); }
		// The forge answered after all: that task is taken over.
		w.refusedAsk = null;
		state = await w.tick(2);
		assert.deepEqual([w.opened.length, state.fix.number], [unsure ? 4 : times, 77]);
	}
});

const stopped = async (t) => {
	const w = await broken(t);
	w.end = "cancelled";
	w.jobs.set("job-77", "ended");
	await w.tick(3);
	assert.deepEqual(whys(w), ["stopped"]);
	return w;
};

test("a test that a person asked for: nothing follows while it runs, and no word or a failure brings their question back", { skip }, async (t) => {
	for (const said of [undefined, ["Export answers 500"]]) for (const pr of [null, { number: 9, state: "closed", mergedAt: null }]) {
		const w = await stopped(t);
		w.pr = pr;
		w.end = "ended";
		assert.equal(await w.answered({ id: w.id, choice: "test-again", jobId: "a1" }), true);
		await w.tick(40);
		assert.deepEqual([whys(w), w.again], [["stopped"], []], "its test is at work");
		for (let i = 0; i < (said === undefined ? 3 : 1); i++) { await w.test(said); await w.tick(35); }
		const state = await w.tick(5);
		assert.deepEqual([whys(w), w.again, state.fix.round, state.fix.retest], [["stopped", "stopped"], [], 1, undefined]);
	}
});

test("let merges go on ends the question; once they wait again it stands again", { skip }, async (t) => {
	const w = await stopped(t);
	assert.equal(await w.answered({ id: w.id, choice: "let-go", jobId: "a1" }), true);
	w.asked = "gone";
	let state = await w.tick(200);
	assert.deepEqual([state.letGo, state.fix.left, whys(w)], [true, "let-go", ["stopped"]]);
	assert.equal(await w.checks0.holds(w.change()), null);
	await w.store.update(w.id, (s) => mergesGo(s, { on: false }));
	await w.tick(1);
	w.asked = "stands";
	state = await w.tick(3);
	assert.deepEqual([state.letGo, state.fix.left, whys(w)], [false, undefined, ["stopped", "stopped"]]);
});

test("a merge that closed the task is no person who said no: its test decides, and a failure is asked about", { skip }, async (t) => {
	for (const files of [["src/a.js"], ["docs/a.md"]]) {
		const w = await stopped(t);
		w.push(3, [3], files);
		w.closedAt = w.at + 5_000;
		w.asked = "closed";
		const before = w.added.length;
		let state = await w.tick(8);
		assert.deepEqual([state.fix.left, whys(w), w.added.length], ["closed", ["stopped"], before + 1]);
		await w.test(["Export answers 500"]);
		w.asked = "stands";
		w.tasks.clear();
		state = await w.tick(3);
		assert.deepEqual([whys(w), state.fix.left, w.tasks.get(77), w.again], [["stopped", "closed"], undefined, true, []]);
	}
	// A commit pushed straight to main, of a named file or not, with a later merge on top.
	for (const files of [["src/a.js"], ["docs/a.md"]]) {
		const w = await stopped(t);
		w.push(3, [], files);
		w.closedAt = w.at + 5_000;
		w.asked = "closed";
		const before = w.added.length;
		await w.tick(3);
		w.push(4, [4], ["docs/b.md"]);
		await w.tick(6);
		assert.deepEqual([whys(w), w.added.length], [["stopped"], before + 1]);
		await w.test(["Export answers 500"]);
		w.asked = "stands";
		await w.tick(3);
		assert.deepEqual([whys(w), w.again], [["stopped", "closed"], []]);
	}
	// Merged long before or after it, it is a person's close.
	const w = await stopped(t);
	w.push(3);
	w.closedAt = w.at + 10 * 60_000;
	w.asked = "closed";
	await w.tick(8);
	await w.test(["Export answers 500"]);
	assert.deepEqual([(await w.tick(30)).fix.left, whys(w)], ["closed", ["stopped"]]);
});

test("one more try after a take-out with no word leaves that take-out behind, and it is not offered again", { skip }, async (t) => {
	const w = await stopped(t);
	await w.store.update(w.id, (s) => ({ ...s, merges: s.merges.map((m) => ({ ...m, sha: sha(m.number) })) }));
	assert.equal(await w.answered({ id: w.id, choice: "take-2", jobId: "a1" }), true);
	w.take = { number: 90, state: "merged", mergedAt: w.at + 1 };
	w.push(3, [90]);
	for (let i = 0; i < 3; i++) { await w.tick(35); await w.test(undefined); }
	await w.tick(5);
	assert.deepEqual([whys(w), w.asks[1].choices.map((c) => c.key)], [["stopped", "no-word"], ["test-again", "one-more", "let-go"]]);
	assert.equal(await w.answered({ id: w.id, choice: "one-more", jobId: "a2" }), false);
	w.jobs.set("a2", "live");
	const state = await w.tick(5);
	assert.deepEqual([whys(w), state.fix.takeOut, state.fix.taken], [["stopped", "no-word"], undefined, [2]]);
});

test("checks of a later commit that touched no named file end the failure, where the ones that failed passed there", { skip }, async (t) => {
	const w = await deployment(t, { proof: "checks" });
	await w.tick();
	w.push(2);
	const says = (runs) => { w.checks = tallyChecks({ check_runs: runs.map(([name, conclusion]) => ({ name, status: "completed", conclusion })) }, null); };
	says([["e2e", "failure"], ["lint", "success"]]);
	assert.equal((await w.tick(2)).word, "fails");
	w.push(3, [3], ["docs/a.md"]);
	for (const runs of [[["lint", "success"]], [["lint", "success"], ["e2e", "skipped"]], [["e2e", "failure"]]]) { says(runs); assert.equal((await w.tick(4)).word, "fails", JSON.stringify(runs)); }
	says([["lint", "success"], ["e2e", "success"]]);
	const state = await w.tick(3);
	assert.deepEqual([state.word, state.tested.sha], ["works", sha(3)]);
	// More failed than are kept by name: a later commit that ran the kept ones alone says nothing of the rest.
	const many = Array.from({ length: 12 }, (_, i) => `e2e ${i}`);
	w.push(4);
	says(many.map((name) => [name, "failure"]));
	assert.equal((await w.tick(2)).word, "fails");
	w.push(5, [5], ["docs/a.md"]);
	says(many.slice(0, 10).map((name) => [name, "success"]));
	assert.equal((await w.tick(4)).word, "fails");
});

test("a branch of a fork with the fix's name is no fix of ours", { skip }, async (t) => {
	const w = await broken(t, { fix: "pi:fix", status: true });
	w.open = [{ number: 666, head: sha(66), branch: w.state.fix.branch, own: false, files: ["src/a.js"] }, { number: 667, head: sha(67), branch: w.state.fix.branch, files: ["src/a.js"] }];
	await w.tick(2);
	assert.deepEqual(w.statuses.filter(([at]) => [sha(66), sha(67)].includes(at)).map(([at, word]) => [at, word]), [[sha(66), "failure"], [sha(67), "success"]]);
});

test("how the fix's last run ended, from the task's own record", async () => {
	const { triggers } = parseTriggersDocument(JSON.stringify({ version: 25, triggers: [entryOf("m", { fix: "pi:fix" }), FIXER] }), "t");
	const state = { id: "m", kind: "github", repo: "acme/web", fix: { number: 77 } };
	const run = (over) => ({ runId: "r", endedAt: 20, outcome: "completed", reason: null, ran: true, final: true, ...over });
	const at = async (...runs) => (await makeMainFixes({ entriesNow: () => triggers, projects: () => [], runsOf: async () => runs }).lastEnd(state, 10)).word;
	assert.equal(await at(run({})), "ended");
	assert.equal(await at(run({ outcome: "failed", reason: "max-minutes", ran: false })), "ended", "it ran, and used its round");
	assert.equal(await at(run({ outcome: "policy", reason: "over-budget", ran: false })), "fault");
	assert.equal(await at(run({ outcome: "policy", reason: "job-image-missing", ran: false })), "fault");
	for (const reason of ["login-sign-in-expired", "plan-credit-closed"]) {
		assert.equal(await at(runOfTries([{ outcome: "failed", reason, budgetReserved: false }], { at: 20 })), "fault", `${reason}: it waited for its login until the time was up, and never began`);
		assert.equal(await at(runOfTries([DIED, { outcome: "failed", reason, budgetReserved: false }], { at: 20 })), "ended", `${reason}, after a try of it ran`);
	}
	assert.equal(await at(runOfTries([DIED, { outcome: "policy", reason: "over-budget", budgetReserved: true }], { at: 20 })), "ended", "a limit refused its second try");
	assert.equal(await at(run({ outcome: "policy", reason: "item-closed", ran: false })), "closed");
	assert.equal(await at(run({ outcome: "policy", reason: "operator-cancel" })), "cancelled");
	assert.equal(await at(run({ outcome: "failed", final: false })), "open");
	assert.equal(await at(run({ outcome: "policy", reason: "awaiting-input" })), "open");
	assert.equal(await at(run({ endedAt: 5 })), "none", "one of before this round");
	assert.equal(await at(run({ reason: "operator-cancel" }), run({ endedAt: 30, reason: "main-answered", ran: false })), "cancelled", "an answer that needed no run is no run of the fix");
	assert.equal(await at(run({}), run({ endedAt: 30, reason: "operator-cancel", reviewOf: 9 })), "ended", "a review of its change is no run of the fix");
	assert.equal((await makeMainFixes({ entriesNow: () => triggers, projects: () => [], runsOf: async () => null }).lastEnd(state, 10)).word, "unread");
	// The question on the task, an approval and a job of the task or of its pull request each keep the round open.
	const items = [];
	const fixes = (over) => makeMainFixes({ entriesNow: () => triggers, projects: () => [], waits: async () => false, busy: async (set) => (items.push([...set]), false), ...over });
	assert.equal(await fixes({}).atWork(state, 9), false);
	assert.deepEqual(items, [["github:acme/web#77", "github:acme/web#9"]]);
	assert.equal(await fixes({ waits: async () => "asked" }).atWork(state), true);
	assert.equal(await fixes({ busy: async () => true }).atWork(state), true);
	await assert.rejects(fixes({ busy: async () => { throw new Error("a queue holds more"); } }).atWork(state), /a queue holds more/);
});
