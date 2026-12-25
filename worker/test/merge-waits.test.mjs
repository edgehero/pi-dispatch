/**
 * What a merge grant leaves to a person because somebody is still asked, or because work on the task goes on (issues #834 and #1571): a run that ended on
 * a question or a request, a change a person wants back, and whatever else is open right before the merge. The gate is the real one over the
 * real approvals, questions, ledger, git and queue on a real Valkey; the forge answers off that git.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { approvalChangeJobId } from "../src/approval-state.mjs";
import { parseConnection } from "../src/connection.mjs";
import { makeItemBusy, makeItemOpen } from "../src/follow-up-start.mjs";
import { COMPLETED_ENDS, cleanRun, gateSubjectOf, makeMergeGate, MERGE_GATE_REASONS, MERGE_GATE_RECHECK_MS, waitsForSomebody } from "../src/merge-gate.mjs";
import { readChangeSet } from "../src/merge-gate-reads.mjs";
import { makeTaskOpen, TASK_OPEN_REASONS } from "../src/merge-open.mjs";
import { backAskedFor, PROTECTED_TRIES_MAX, protectedBranchKey } from "../src/protected-change-store.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { RUNNER_COMPLETED_REASONS } from "../src/run-history.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";
import { protectedWorld } from "./helpers/protected-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the merge gate's waits REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; what is open is read off a real Valkey";
let redis;
test.before(() => { if (!skip) redis = new Redis(url, { maxRetriesPerRequest: 1 }); });
test.after(() => redis?.disconnect());

const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const LOADED = Object.freeze({ runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } });
const GRANT = { from: ["label"], paths: ["README.md"], maxFiles: 10, maxLines: 300 };
const MERGE = "e".repeat(40);

/**
 * A task whose run proposes a change, and the gate over it. `end(job, over)` is that job's record as the worker hands it to the gate, `look(q)` the queued
 * look `q`, and `settled(over)` the outcome of an earlier run's look, which every other condition lets merge.
 */
const withGate = (use, { mode = "merge" } = {}) => async () => {
	const w = await protectedWorld(redis);
	const base = w.site.head;
	const name = `pi-waits-${randomBytes(6).toString("hex")}`;
	const queue = new Queue(name, { connection: parseConnection(url), skipMetasUpdate: true });
	const questions = makeQuestionStore({ redis, now: () => w.clock.at });
	const opened = [];
	const triggersPath = join(tempDir("pi-waits-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi:ship"] }, run: { kind: "github", flow: "ship", resume: true, gates: ["protected-change"], mergeGrant: { ...GRANT, mode } } }] }));
	const g = Object.assign(w, { queue, queued: [], merges: [], decisions: [], record: null, beforeMerge: async () => {}, checks: { state: "passed", names: ["test"] } });
	const taskOpen = makeTaskOpen({
		itemOpen: makeItemOpen({ questions, approvals: w.approvals }), busy: makeItemBusy({ queues: async () => [queue] }),
		backAsked: (at) => w.changes.backAsked(at), recordOf: async () => g.record,
	});
	const gate = makeMergeGate({
		triggersPath, now: () => w.clock.at, selfId: () => 41, reads: async () => ({ request: null, token: w.site.token }),
		store: { ...barStandIn(), record: async ({ decision }) => (g.decisions.push(decision), true), agreement: async () => {}, reviewOf: async () => null, setReview: async () => true, decisionOf: async () => null },
		enqueue: async (step, subject, { delayMs }) => { g.queued.push({ step: Number(step.replace("check-", "")), subject: JSON.parse(JSON.stringify(subject)), delayMs }); },
		enqueueReview: async () => { throw new Error("this grant has no review"); },
		seenChanges: (at) => w.changes.seen(at), ownCommit: (at) => w.changes.ownCommit(at), backAsked: (at) => w.changes.backAsked(at), taskOpen,
		mergeAccess: async () => ({ request: null }),
		// The forge's own file asks for the stop right before the approval, as merge-gate-github.mjs does.
		merge: async ({ head, stopped }) => { await g.beforeMerge(); if ((await stopped()) !== false) return { merged: false, reason: "stop-switch" }; g.merges.push(head); return { merged: true, mergeCommit: MERGE }; },
		read: {
			issueAuthorCanWrite: async () => true, defaultBranchOf: async () => "main", findJobPullRequest: async () => ({ number: 9, head: g.named ?? w.site.tip(), base: "main", authorId: 41, draft: false }),
			branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }), classicProtectionOf: async () => ({ approvals: 0, dismissStale: false, lastPush: false, checks: null }),
			mergeBaseOf: async () => base, branchTipOf: async () => w.site.tip(), checksStateOf: async () => g.checks, pullRequestStateOf: async () => null,
			readChangeSet: (args) => readChangeSet({ ...args, remoteUrl: w.site.remoteUrl }),
		},
	});
	const record = (job, over) => ({ jobId: job.id, outcome: "completed", endedAt: new Date(w.clock.at).toISOString(), loaded: LOADED, ...over });
	g.jobOf = (n) => { const { id, ...data } = w.job(n); return { id, data: { ...data, trigger: { ...data.trigger, matched: { index: 0, type: "label", label: "pi:ship" } } } }; };
	g.end = async (job, over = {}) => { const got = await gate.afterRun({ job, record: record(job, over) }); return got.queued === true ? g.queued.pop() : got; };
	g.look = ({ step, subject }) => gate.check(subject, step);
	g.settled = async (over = {}) => g.look(await g.end(g.jobOf(5), over));
	g.push = (files) => { w.site.git(w.site.work, ["fetch", "-q", w.site.bare, w.site.branch]); w.site.git(w.site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]); return w.site.commit(files); };
	g.patch = () => w.site.patchOf({ [YML]: NEXT });
	g.ask = async (over = {}) => { const got = await questions.publish({ kind: "github", repo: w.repo, target: { type: "issue", number: 7 }, flow: "ship", mode: "fresh", runId: `run-6-${w.repo.slice(6)}`, at: w.clock.at, continueJob: { kind: "github" }, key: "way", cue: "decision", options: "free-text", text: "Left or right?", ...over }); assert.ok(got.record, JSON.stringify(got)); opened.push(got.record.id); return got.record; };
	g.withdraw = (record) => questions.withdraw({ id: record.id, cause: "operator" });
	g.wait = (ms) => { w.clock.at += ms; };
	// What the run did beside it, on the branch from the start.
	g.push({ "README.md": "done\n" });
	/** The change approved, its checks passed, the run that goes on ended: what is left is the merge. */
	g.approved = async () => {
		const { requestId } = await w.park(g.patch());
		const { commit } = await w.approve(requestId);
		await w.runtime.sweep();
		await w.runtime.sweep();
		const request = await w.request(requestId);
		const id = approvalChangeJobId(request);
		return { requestId, commit, on: { id, data: w.jobs.get(id) }, finish: async () => { await w.approvals.claim({ requestId, jobId: id }); await w.approvals.finish({ requestId, jobId: id }); } };
	};
	try { await use(g); } finally {
		for (const id of opened) await questions.withdraw({ id, cause: "operator" });
		await queue.obliterate({ force: true });
		await queue.close();
		await w.close();
	}
};
const left = (reason) => ({ outcome: "left", reason });
const MERGED = { outcome: "merged", reason: null };

test("every reason a completed run can carry is decided: one more in the runner's set or the worker's source fails here until it is", () => {
	const src = new URL("../src/", import.meta.url);
	const written = readdirSync(src).filter((f) => f.endsWith(".mjs")).flatMap((f) => [...readFileSync(new URL(f, src), "utf8").matchAll(/outcome: "completed", reason: "([a-z0-9-]+)"/g)].map((m) => m[1]));
	assert.ok(written.includes("question-answered"), "the search still finds what it is for");
	assert.deepEqual([...new Set([...RUNNER_COMPLETED_REASONS, ...written])].sort(), Object.keys(COMPLETED_ENDS).sort());
	const record = (over) => ({ outcome: "completed", loaded: LOADED, ...over });
	assert.equal(cleanRun(record({})), true);
	for (const reason of [...Object.keys(COMPLETED_ENDS), "waits-for-the-moon"]) assert.equal(cleanRun(record({ reason })), false, reason);
	// The run asked, and what it asked is a record of its own, which its reason does not say.
	const asked = record({ question: { id: "q", generation: 1, role: "ask", mode: "fresh" } });
	assert.deepEqual([cleanRun(asked), waitsForSomebody(asked)], [false, true]);
	assert.equal(cleanRun(record({ question: { ...asked.question, role: "continue" } })), true, "and one that went on with an answer asked nothing");
	assert.equal(waitsForSomebody(record({ reason: "question-answered" })), false);
});

test("every word for what is open is one of the gate's reasons, named after what the pull request itself lacks", () => {
	for (const word of TASK_OPEN_REASONS) assert.ok(MERGE_GATE_REASONS.includes(word), word);
	const at = (word) => MERGE_GATE_REASONS.indexOf(word);
	assert.ok(at("take-back") < at("floor"), "a person's no goes before the files that need a yes again");
	assert.ok(at("question-open") > at("checks-failed") && at("run-open") < at("stop-switch"));
});

test("a run that ended on its request merges nothing; once the change is approved, checked and the run went on, the grant merges", { skip }, withGate(async (g) => {
	const { requestId } = await g.park(g.patch());
	const asked = await g.end(g.jobOf(1), { reason: "awaiting-approval" });
	assert.deepEqual([asked.subject.clean, asked.subject.waits], [false, true]);
	assert.deepEqual(await g.look(asked), left("run-waits"));
	assert.equal(g.decisions.at(-1).facts.clean, "waits");
	assert.deepEqual(await g.settled(), left("change-open"), "and an earlier run's look meets the open request");
	const { commit } = await g.approve(requestId);
	assert.deepEqual([g.site.tip(), await g.settled()], [commit, left("change-open")], "approved, and the run that goes on is still to come");
	g.checks = { state: "passed", names: ["test"] };
	await g.runtime.sweep();
	await g.runtime.sweep();
	const id = approvalChangeJobId(await g.request(requestId));
	const on = { id, data: g.jobs.get(id) };
	await g.approvals.claim({ requestId, jobId: id });
	assert.deepEqual(await g.settled(), left("change-open"));
	const pushed = g.push({ "README.md": "went on\n" });
	await g.approvals.finish({ requestId, jobId: id });
	const covered = await g.end(on);
	assert.deepEqual([covered.subject.type, covered.subject.head, covered.subject.clean], ["label", pushed, true], "the run that goes on is the automation's own, with a look of its own");
	assert.deepEqual([await g.look(covered), g.merges], [MERGED, [pushed]]);
}));

test("a run that asked a question, a To do, or in a sandbox that closed on it merges nothing, and a job that only carried an answer has no look", { skip }, withGate(async (g) => {
	const role = (role) => ({ question: { id: "a".repeat(64), generation: 1, role, mode: "fresh", cue: "decision" } });
	for (const over of [{ reason: "awaiting-input" }, role("ask"), { reason: "one-we-do-not-know" }]) assert.equal((await g.look(await g.end(g.jobOf(1), over))).outcome, "left", JSON.stringify(over));
	assert.deepEqual(g.decisions.map((d) => d.reason), ["run-waits", "run-waits", "job-not-clean"]);
	assert.deepEqual(await g.end(g.jobOf(1), { reason: "question-answered", ...role("continue") }), { queued: false, why: "not-covered" });
	assert.deepEqual([await g.look(await g.end(g.jobOf(1), role("continue"))), g.merges.length], [MERGED, 1]);
}));

test("a take back holds the merge from the press on: queued, asked, refused, given up and under way, with the files judged before it or not", { skip }, withGate(async (g) => {
	const { requestId, commit, on, finish } = await g.approved();
	await finish();
	g.push({ "README.md": "went on\n" });
	// The checks still run at the first look, which judges the files on the approval and carries that along.
	g.checks = { state: "pending", names: ["test"] };
	const first = await g.end(on);
	assert.deepEqual(await g.look(first), { outcome: "waiting", step: 0 });
	const next = g.queued.pop();
	assert.deepEqual([next.subject.judged.reason, next.subject.judged.facts.approved], [null, 1]);
	g.checks = { state: "passed", names: ["test"] };
	const held = async (what) => { for (const look of [next, first]) assert.deepEqual([await g.look(look), g.merges.length], [left("take-back"), 0], what); };
	const press = { kind: "protected-change", protectedChange: { step: "take-back", requestId, by: "sam", commit, ...g.at } };
	const job = await g.queue.add("protected-change", press, { jobId: "protected-take-back-1" });
	await held("queued, and no worker took it yet");
	await job.remove();
	const asked = () => g.changes.takeBack({ ...g.at, requestId, commit, by: "sam" });
	g.identity = null;
	assert.deepEqual(await asked(), { refused: "identity" });
	const entry = async () => (await g.ledger.list(g.at)).find((c) => c.commit === commit);
	assert.equal(backAskedFor(await entry()), true);
	const files = await entry().then((c) => c.files[0]);
	const seen = async () => (await g.changes.seen({ ...g.at, pr: 9 }))?.(YML, files.before, files.after);
	assert.equal(await seen(), false, "and the lines are no longer approved");
	await held("the forge refused it: their no stands");
	g.identity = g.site.token;
	// A worker that stopped right after the press wrote down who asked, and nothing else.
	await g.ledger.edit(g.at, (list) => list.map(({ last, undo, ...c }) => ({ ...c, back: g.clock.at })));
	await held("asked, and nothing tried yet");
	for (const over of [{ state: "undoing" }, { back: undefined, last: { word: "gave-up", at: 1 } }, { back: undefined, undo: { by: "sam", tries: PROTECTED_TRIES_MAX } }]) {
		await g.ledger.edit(g.at, (list) => list.map((c) => ({ ...c, state: "applied", ...over })));
		await held(JSON.stringify(over));
	}
	await g.ledger.edit(g.at, (list) => list.map(({ undo, back, last, ...c }) => ({ ...c, state: "applied" })));
	assert.equal(await seen(), true);
	assert.deepEqual([await g.look(next), g.merges.length], [MERGED, 1], "and nobody's no: the same look merges");
	// What an earlier look judged on an approval is judged again: with the list of what was approved gone, it stands on nothing.
	await redis.del(protectedBranchKey(g.at));
	assert.deepEqual([await g.look(next), g.merges.length], [left("floor"), 1]);
}));

test("a take back of a change that a later push took off the branch holds nothing, and its lines still need a new yes", { skip }, withGate(async (g) => {
	const { requestId, commit, on, finish } = await g.approved();
	await finish();
	const [{ files: [file] }] = await g.ledger.list(g.at);
	// Somebody pushed over it, with the run's own work left standing.
	g.site.git(g.site.bare, ["update-ref", `refs/heads/${g.site.branch}`, `${commit}^`]);
	g.push({ "README.md": "went on\n" });
	const look = await g.end(on);
	assert.deepEqual(await g.changes.takeBack({ ...g.at, requestId, commit, by: "sam" }), { refused: "dropped" });
	assert.equal((await g.changes.seen({ ...g.at, pr: 9 }))(YML, file.before, file.after), false);
	assert.deepEqual([await g.look(look), g.merges.length], [MERGED, 1]);
	// The same lines on the branch again, pushed by nobody who was asked.
	g.push({ [YML]: NEXT });
	assert.deepEqual([await g.look(await g.end(on)), g.merges.length], [left("floor"), 1]);
}));

test("the press is written down before anything is tried, and stays when the branch is held or the forge says no", { skip }, withGate(async (g) => {
	const { requestId, commit, finish } = await g.approved();
	await finish();
	const entry = async () => (await g.ledger.list(g.at)).find((c) => c.commit === commit);
	const lease = await g.ledger.hold(g.at);
	const at = g.clock.at;
	await assert.rejects(g.changes.takeBack({ ...g.at, requestId, commit, by: "sam" }), /another worker/);
	assert.deepEqual([(await entry()).back, await g.settled()], [at, left("take-back")], "whoever writes to the branch goes first, and the no is known already");
	await lease.release();
}));

test("anything open on the task right before the merge leaves it to a person with its own word, and the clean path merges", { skip }, withGate(async (g) => {
	const holds = async (word) => { assert.deepEqual([await g.settled(), g.merges.length], [left(word), 0], word); assert.equal(g.decisions.at(-1).facts.open, word); };
	const q = await g.ask();
	await holds("question-open");
	await g.withdraw(q);
	const onPull = await g.ask({ target: { type: "pull_request", number: 9 } });
	await holds("question-open");
	await g.withdraw(onPull);
	const todo = await g.ask({ key: "ups", cue: "action", options: "todo", text: "Buy it?", todo: { steps: ["Buy it"] } });
	await holds("todo-open");
	await g.withdraw(todo);
	const pr = { number: 9, state: "open", ours: true, head: g.site.tip() };
	const ended = (over) => ({ type: "issue", pr, runs: [], followUps: { sent: [], off: null, again: null, end: null, state: { word: "stopped", why: "follow-up-cap" }, ...over } });
	g.record = ended();
	await holds("end-open");
	g.record = ended({ end: { choice: "close", pr: 9, head: pr.head, at: g.clock.at } });
	await holds("end-open");
	g.record = ended({ end: { choice: "merge", pr: 9, head: pr.head, at: g.clock.at } });
	assert.deepEqual(await g.settled(), MERGED, "a person who said to merge it asks nothing more");
	g.record = null;
	assert.deepEqual([await g.settled(), g.merges.length], [MERGED, 2]);
}));

test("what cannot be read leaves the merge, and so does what opened between the look and the approval", { skip }, withGate(async (g) => {
	let q;
	g.beforeMerge = async () => { q = await g.ask(); };
	assert.deepEqual([await g.settled(), g.merges.length, g.decisions.at(-1).facts.open, g.decisions.at(-1).facts.merge], [left("question-open"), 0, "question-open", undefined], "its own word, not the switch's");
	await g.withdraw(q);
	g.beforeMerge = async () => {};
	Object.defineProperty(g, "record", { get: () => { throw new Error("newer"); }, configurable: true });
	assert.deepEqual([await g.settled(), g.merges.length, g.decisions.at(-1).facts.open], [left("unknown"), 0, "unknown"]);
}));

test("shadow records none of these as a merge it would have made", { skip }, withGate(async (g) => {
	assert.deepEqual(await g.look(await g.end(g.jobOf(1), { reason: "awaiting-approval" })), left("run-waits"));
	const q = await g.ask();
	assert.deepEqual(await g.settled(), left("question-open"));
	await g.withdraw(q);
	assert.deepEqual([await g.settled(), g.merges], [{ outcome: "would-merge", reason: null }, []]);
}, { mode: "shadow" }));

test("a last question about an earlier commit is waited for until the next look at the pull request", { skip }, withGate(async (g) => {
	g.record = { type: "issue", pr: { number: 9, state: "open", ours: true, head: "0".repeat(40) }, runs: [], followUps: { sent: [], off: null, again: null, end: null, state: { word: "stopped", why: "follow-up-cap" } } };
	assert.equal((await g.settled()).outcome, "waiting", "the run asked again after it pushed since");
	g.record = { ...g.record, pr: { ...g.record.pr, head: g.site.tip() }, followUps: { ...g.record.followUps, state: null } };
	assert.deepEqual(await g.look(g.queued.pop()), MERGED);
}));

test("start gives the gate the readers the follow-ups and the pages go by", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const from = start.indexOf("mergeGate = makeMergeGate({");
	const wired = start.slice(from, start.indexOf("\n\t});", from));
	assert.match(wired, /backAsked: \(at\) => protectedChanges\.backAsked\(at\),\n\t\ttaskOpen: makeTaskOpen\(\{ itemOpen: makeItemOpen\(waitStores\), busy: makeItemBusy\(\{ queues: everyJobQueue \}\), backAsked: \(at\) => protectedChanges\.backAsked\(at\), recordOf: workRecordAt \}\),/);
	assert.match(start, /asked: makeItemAsked\(waitStores\),/);
});

test("the guide's own example of the gate loads, and names what a file without its version is refused for", () => {
	const guide = readFileSync(new URL("../../docs/merge-grant.md", import.meta.url), "utf8");
	const examples = guide.split("```json\n").slice(1).map((part) => part.slice(0, part.indexOf("```"))).filter((text) => text.includes("protected-change"));
	assert.equal(examples.length, 1);
	const triggers = parseTriggers(examples[0], "guide");
	assert.deepEqual(triggers.map((t) => [t.on.type, t.run.gates, t.run.resume]), [["label", ["protected-change"], true], ["comment", ["protected-change"], true]]);
	const { version, ...rest } = JSON.parse(examples[0]);
	assert.equal(version, 24);
	assert.throws(() => parseTriggers(JSON.stringify(rest), "guide"), /version 24/);
});

test("another run of the task is waited for and never for ever, and the run's own job and a schedule's next one hold nothing", { skip }, withGate(async (g) => {
	const other = g.jobOf(6);
	const job = await g.queue.add("forge", other.data, { jobId: other.id });
	const waiting = await g.settled();
	assert.deepEqual([waiting, g.queued.at(-1).delayMs, g.decisions.at(-1).facts.open], [{ outcome: "waiting", step: 0 }, MERGE_GATE_RECHECK_MS, "run-open"]);
	const next = g.queued.pop();
	assert.equal(next.subject.openSince, g.clock.at);
	g.wait(MERGE_GATE_RECHECK_MS);
	assert.equal((await g.look(next)).outcome, "waiting");
	g.wait(120 * 60_000);
	assert.deepEqual([await g.look(g.queued.pop()), g.merges.length], [left("run-open"), 0], "neither waits for the other past the grant's own wait");
	await job.remove();
	assert.deepEqual(await g.look({ ...next, subject: { ...next.subject, openSince: g.clock.at } }), MERGED);
	const own = g.jobOf(5);
	await g.queue.add("forge", own.data, { jobId: own.id });
	assert.deepEqual([await g.settled(), g.merges.length], [MERGED, 2], "the job whose record this is");
}));

test("a schedule's runs share a branch: another one that waits its turn holds the merge, its next tick and another schedule's do not", { skip }, async () => {
	const name = `pi-waits-${randomBytes(6).toString("hex")}`;
	const queue = new Queue(name, { connection: parseConnection(url), skipMetasUpdate: true });
	const data = { kind: "github", repo: "acme/web", flow: "tidy", task: "Tidy.", cron: true, trigger: { id: "docs", event: "cron" } };
	const subject = gateSubjectOf({ id: "repeat:docs:1", data }, { jobId: "repeat:docs:1", outcome: "completed", loaded: LOADED });
	const itemOpen = async ({ number }) => (assert.equal(number, null, "its pull request alone"), { questions: 0, todos: 0, approvals: [] });
	const open = makeTaskOpen({ itemOpen, busy: makeItemBusy({ queues: async () => [queue] }), backAsked: async () => false, recordOf: async () => null });
	const look = () => open(subject, { number: 5, head: MERGE, branch: "pi/issue-cron-docs" });
	try {
		await queue.upsertJobScheduler("docs", { every: 3_600_000, startDate: Date.now() + 3_600_000 }, { name: "cron", data });
		assert.ok((await queue.getDelayed()).length === 1, "a schedule's next run waits on the queue all the time");
		await queue.add("cron", { ...data, trigger: { id: "links" } }, { jobId: "other" });
		assert.equal(await look(), null);
		await queue.add("cron", data, { jobId: "again" });
		assert.equal(await look(), "run-open");
	} finally {
		await queue.obliterate({ force: true });
		await queue.close();
	}
});
