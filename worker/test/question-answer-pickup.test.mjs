import assert from "node:assert/strict";
import { test } from "node:test";
import { InfraRetry } from "../src/processor.mjs";
import { QUESTION_COMMENTS } from "../src/comment-tables.mjs";
import { parseProjects } from "../src/projects.mjs";
import { answersOnly } from "../src/question-runtime.mjs";

// Issue #1501 through the real pickup: a console answer or a To do's report starts no container, so it is answered before
// every gate of the pickup. Judged by them, a console answer on a deployment whose default model is on a subscription was
// refused as `auth-route-unbounded` before its answer was bound, and its question came straight back. The continuation the
// answer starts still meets every gate.

let makeProcessor;
let importError;
try {
	({ makeProcessor } = await import("../src/index.mjs"));
} catch (error) {
	importError = error;
}
if (!makeProcessor && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`question answer pickup tests are REQUIRED here but the worker could not import.\n${importError}`);
}
const skip = makeProcessor ? false : `worker dependencies unavailable (node ${process.version}); CI runs these`;
const NOW = Date.UTC(2026, 11, 16, 19, 45);
const ID = "a".repeat(64);
const SETTINGS = { provider: "openai", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null };
const ANSWER = {
	kind: "github",
	repo: "acme/web",
	target: { type: "pull_request", number: 12, title: "", body: "" },
	flow: "review",
	questionAnswer: { id: ID, generation: 1 },
	console: { by: "operator" },
	trigger: { event: "issue_comment", action: "created", deliveryId: "console-0123456789abcdef", sender: { id: null }, comment: { body: "/approve" } },
};
const RECORD = { id: ID, generation: 1, mode: "fresh", cue: "owner-decision", options: "approve-decline", askedRunId: "gh-poll-e1", askedAt: NOW - 3_600_000, answer: { at: NOW, decision: "approved" } };

/**
 * The pickup with two of its gates that judge a run wired to say so when they are asked: the pause window holds (unless
 * `pause` is false), and the subscription admission refuses as it refused the console answer of issue #1501. `before` is
 * the question runtime's answer to the job.
 */
function harness({ data = ANSWER, before = async () => ({ answered: { record: RECORD, continuation: "q-cont" } }), pause = true, projects = () => [], pauses = undefined, reopenLost = undefined, answersPaused = async () => false, record = RECORD, mainChecks = undefined } = {}) {
	const ops = [];
	const texts = [];
	const records = [];
	const asked = [];
	const calls = { before: 0 };
	const keys = new Map();
	const controller = new AbortController();
	const redis = {
		// The deferral's reason hash (defer-write.mjs), kept field by field so a test can read what a wait names.
		multi: () => {
			const chain = { del: () => chain, hset: (key, fields) => { keys.set(key, { ...fields }); return chain; }, pexpire: () => chain, exec: async () => [[null, 1], [null, 1], [null, 1]] };
			return chain;
		},
		incr: async () => (ops.push("reserve"), 1),
		decr: async () => (ops.push("release-hold"), 0),
		expire: async () => {},
		get: async (key) => keys.get(key) ?? null,
		set: async (key, value) => (keys.set(key, value), "OK"),
		del: async (key) => (keys.delete(key), 1),
	};
	const job = { id: "gh-console-0123456789abcdef", name: "github", attemptsMade: 0, opts: { attempts: 2 }, timestamp: NOW - 1_000, data, moveToDelayed: async () => ops.push("delay") };
	const processor = makeProcessor({
		redis,
		now: () => NOW,
		cancelJob: (_id, reason) => controller.abort(reason),
		stopContainer: async () => ops.push("stop"),
		getSettings: () => SETTINGS,
		recordRun: (entry) => (ops.push("record"), records.push(entry)),
		pauseHold: () => (asked.push("pause"), pause ? { until: NOW + 3_600_000, window: "night" } : null),
		projects,
		timeoutMs: 100_000,
		deps: {
			now: new Date(NOW),
			mintToken: async () => (ops.push("mint"), "tok"),
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => (ops.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async () => (ops.push("container"), { code: 0, aborted: false, turns: 1 }),
			cleanup: async () => ops.push("cleanup"),
			comment: async (_data, text) => (ops.push("comment"), texts.push(text)),
			log: () => {},
			subscriptionRuntime: { check: async () => (asked.push("subscription"), { ok: false, managed: true, reason: "auth-route-unbounded" }), inspectPolicy: async () => (asked.push("subscription"), { ok: true, managed: true, bindings: {}, classes: {} }) },
			questionRuntime: { before: async (j, opts) => (calls.before++, calls.job = j, calls.opts = opts, before(j, opts)), giveBack: async () => ({ ok: true, say: null }), answersPaused, ...(reopenLost ? { reopenLost } : {}), store: { read: async () => ({ ok: true, record }) } },
			...(mainChecks ? { mainChecks } : {}),
			...(pauses ? { questionPauses: { find: () => null, store: { standing: pauses } } } : {}),
		},
	});
	const run = () => {
		calls.before = 0;
		return processor(job, "lock-token", controller.signal);
	};
	return { job, ops, texts, records, asked, calls, keys, run };
}

test("an answer only answers, a continuation does not", () => {
	assert.equal(answersOnly(ANSWER), true);
	assert.equal(answersOnly({ ...ANSWER, questionAnswer: undefined, todoReport: undefined }), false);
	assert.equal(answersOnly({ ...ANSWER, questionAnswer: undefined, questionContinuation: { id: ID, generation: 1 } }), false);
	// A queued job that names both is a continuation: the question step reads `questionContinuation` first.
	assert.equal(answersOnly({ ...ANSWER, questionContinuation: { id: ID, generation: 1 } }), false);
	assert.equal(answersOnly(null), false);
});

test("a console answer binds before every gate of the pickup: neither the pause window nor the subscription admission is asked, and nothing is spent", { skip }, async () => {
	const h = harness();
	const result = await h.run();
	assert.equal(result.outcome, "completed");
	assert.equal(result.reason, "question-answered");
	assert.equal(result.budgetReserved, false);
	assert.deepEqual(h.asked, [], "no gate that judges a run was asked");
	for (const op of ["mint", "reserve", "prepare", "container", "delay"]) assert.ok(!h.ops.includes(op), `${op} never happens for an answer`);
	assert.equal(h.records.length, 1, "one record");
	assert.equal(h.records[0].result.reason, "question-answered");
	assert.ok(h.texts.includes(QUESTION_COMMENTS["question-answered"]), "the item reads that the answer was received");
	// What the pickup handed the step, handed here too: the queue's id (a retry's own answer is found by it), when the job was
	// queued, and Valkey, by which the console answer's trail on the item is claimed once.
	assert.equal(h.calls.job.id, "gh-console-0123456789abcdef");
	assert.deepEqual(h.calls.opts, { queuedAt: NOW - 1_000 });
	assert.ok(h.keys.has("console:trail:gh-console-0123456789abcdef"), "the console answer's trail is claimed in Valkey");
});

test("a To do's report is answered before the gates too", { skip }, async () => {
	const h = harness({ data: { ...ANSWER, trigger: { ...ANSWER.trigger, comment: { body: "done" } }, todoReport: { outcome: "done" } } });
	const result = await h.run();
	assert.equal(result.reason, "question-answered");
	assert.deepEqual(h.asked, []);
});

test("an answer the question step refuses ends with that step's one comment and its own record, and the refusal net adds nothing", { skip }, async () => {
	const h = harness({ before: async () => ({ refused: "question-superseded", record: RECORD }) });
	const result = await h.run();
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, "question-superseded");
	assert.deepEqual(h.texts, [QUESTION_COMMENTS["question-superseded"]]);
	assert.deepEqual(h.asked, []);
	assert.equal(h.records.length, 1);
});

test("a report whose item another job holds waits as at the pickup, its wait naming the reason and its project, with nothing recorded", { skip }, async () => {
	const rows = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }), "projects.json");
	const h = harness({ before: async () => ({ busy: true }), projects: () => rows });
	await assert.rejects(h.run(), (error) => error?.name === "DelayedError");
	assert.ok(h.ops.includes("delay"));
	const wait = [...h.keys.entries()].find(([key]) => key.startsWith("defer:job:"))?.[1];
	assert.equal(wait?.why, "item-busy");
	assert.equal(wait?.project, "web");
	assert.equal(h.records.length, 0);
	assert.deepEqual(h.asked, []);
});

test("a question store that does not answer: the queue retries it, with nothing recorded, as for the other references answered before the pickup", { skip }, async () => {
	const h = harness({ before: async () => ({ error: "timeout" }) });
	await assert.rejects(h.run(), (error) => error instanceof InfraRetry);
	assert.equal(h.records.length, 0);
	assert.ok(!h.ops.includes("mint") && !h.ops.includes("container"));
});

test("a question record a newer pi-dispatch wrote: the answer waits for this host's upgrade, with nothing recorded", { skip }, async () => {
	const h = harness({ before: async () => ({ newer: true }) });
	await assert.rejects(h.run(), (error) => error?.name === "DelayedError");
	assert.ok(h.ops.includes("delay"));
	assert.equal(h.records.length, 0);
});

test("a queue add that fails after the answer was bound is retried, never failed for good: the retry is its own answer and queues the same run", { skip }, async () => {
	const h = harness({ before: async () => { throw new Error("Connection is closed."); } });
	await assert.rejects(h.run(), (error) => error instanceof InfraRetry && error.reason === "container-never-started");
	assert.equal(h.records.length, 0);
});

test("the checks every job meets first still hold an answer: job data a newer pi-dispatch queued waits, and the step is never asked", { skip }, async () => {
	const h = harness({ data: { ...ANSWER, dataVersion: 9999 } });
	await assert.rejects(h.run(), (error) => error?.name === "DelayedError");
	assert.equal(h.calls.before, 0);
	assert.equal(h.records.length, 0);
});

test("an answer's record names its project from the projects file, and the job it answered for", { skip }, async () => {
	const rows = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }), "projects.json");
	const h = harness({ projects: () => rows });
	await h.run();
	assert.equal(h.records.length, 1);
	assert.equal(h.records[0].project, "web");
	assert.equal(h.records[0].job.id, "gh-console-0123456789abcdef");
});

test("an answer the runtime let through is still never run: it ends at the processor's guard", { skip }, async () => {
	const h = harness({ before: async () => ({ pass: true }) });
	const result = await h.run();
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, "question-state-unavailable");
	assert.deepEqual(h.texts, [QUESTION_COMMENTS["question-state-unavailable"]]);
	for (const op of ["mint", "reserve", "prepare", "container"]) assert.ok(!h.ops.includes(op));
	// A report was given on the console, so neither the guard nor the refusal net says anything on its item.
	const report = harness({ data: { ...ANSWER, todoReport: { outcome: "done" } }, before: async () => ({ pass: true }) });
	assert.equal((await report.run()).reason, "question-state-unavailable");
	assert.deepEqual(report.texts, []);
});

test("the continuation an answer starts still meets every gate: the pause window holds it, and the subscription admission refuses it as before", { skip }, async () => {
	const continuation = { ...ANSWER, questionAnswer: undefined, console: undefined, questionContinuation: { id: ID, generation: 1 }, trigger: { event: "pull_request", action: "labeled", deliveryId: "qcont-1", matched: { index: 0, type: "pull_request", action: "labeled" } } };
	const held = harness({ data: continuation });
	await assert.rejects(held.run(), (error) => error?.name === "DelayedError");
	assert.deepEqual(held.asked, ["pause"]);
	const refused = harness({ data: continuation, pause: false });
	const result = await refused.run();
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, "auth-route-unbounded");
	assert.ok(refused.asked.includes("subscription"));
	for (const op of ["mint", "reserve", "container"]) assert.ok(!refused.ops.includes(op));
});

// Issue #1567: the sandbox that asked may still be there, paused, with room of its own.
const REPLY = { ...ANSWER, questionAnswer: undefined, console: undefined, trigger: { ...ANSWER.trigger, matched: { type: "comment" }, comment: { body: "@pi go left" } } };
const CONTINUES = { ...REPLY, questionContinuation: { id: ID, generation: 1 } };

test("issue #1567: a reply to a sandbox that waits is bound before every gate, so a full host never asks that sandbox for its memory", { skip }, async () => {
	const seen = [];
	const h = harness({ data: REPLY, pauses: async () => "live", answersPaused: async (job, options) => (seen.push([job.id, job.repo, options.queuedAt]), true) });
	const result = await h.run();
	assert.equal(result.reason, "question-answered");
	assert.deepEqual([seen, h.asked], [[["gh-console-0123456789abcdef", "acme/web", NOW - 1_000]], []]);
	assert.ok(!h.ops.includes("container") && !h.ops.includes("reserve"));

	const other = harness({ data: REPLY, pauses: async () => "live" });
	await assert.rejects(other.run(), /delay/i);
	assert.deepEqual([other.calls.before, other.asked], [0, ["pause"]], "one that answers no such sandbox meets the gates of its run");
});

test("issue #1567: the run queued for an answer waits while the sandbox may take it, ends when it did, and runs when it did not", { skip }, async () => {
	for (const standing of ["live", "unread"]) {
		const h = harness({ data: CONTINUES, pauses: async () => standing });
		await assert.rejects(h.run(), /delay/i);
		assert.deepEqual([h.ops, h.asked, h.records, h.calls.before], [["delay"], [], [], 0], `${standing}: above every gate`);
	}
	const seen = [];
	const woken = harness({ data: CONTINUES, pauses: async (...args) => (seen.push(args), "woken") });
	const result = await woken.run();
	assert.deepEqual([result.outcome, result.reason, result.question], ["completed", "question-answered", { id: ID, generation: 1, role: "continue", mode: "fresh", cue: "owner-decision" }]);
	assert.deepEqual([woken.ops, woken.asked, seen], [["record"], [], [[ID, 1]]], "it starts nothing and spends nothing");
	const reopened = [];
	const lost = harness({ data: CONTINUES, pauses: async () => "lost", reopenLost: async (record) => (reopened.push(record.id), { reopened: true }) });
	const ended = await lost.run();
	assert.deepEqual([ended.outcome, ended.reason, lost.ops, lost.asked, reopened], ["policy", "question-superseded", ["record"], [], [ID]], "a pause window holds no question back that has to open again");
	const mute = harness({ data: CONTINUES, pauses: async () => "lost", reopenLost: async () => ({ error: "question-state-unavailable" }) });
	await assert.rejects(mute.run(), /delay/i);
	assert.deepEqual([mute.ops, mute.asked], [["delay"], []], "asked again until it is open");
	const gone = harness({ data: CONTINUES, pauses: async () => "gone" });
	await assert.rejects(gone.run(), /delay/i);
	assert.deepEqual(gone.asked, ["pause"], "and one whose sandbox is gone goes on to the gates of a new run");
});

// Issue #1641: what a person chose about main, where the worker does it itself.
const ABOUT = (choice) => ({ ...RECORD, options: "choice", asker: { flow: "fix", main: "works", mainSince: 900 }, answer: { at: NOW, choice, text: choice } });
function about(choice, { endsHere, answered = async () => true, record = ABOUT(choice), ...more } = {}) {
	const seen = [];
	const h = harness({
		data: CONTINUES, record, before: async () => ({ continuation: { record, jobId: "q-cont", question: { key: "main" }, commentBody: choice } }),
		mainChecks: { endsHere: async (ask) => (seen.push(["reads", ask]), endsHere(ask)), answered: async (ask) => (seen.push(["does", ask]), answered(ask)) }, ...more,
	});
	return { ...h, seen };
}

test("issue #1641: an answer about main that needs no run is done before every gate, and one more try meets them all", { skip }, async () => {
	const ask = { id: "works", choice: "let-go", since: 900 };
	const h = about("let-go", { endsHere: async () => true });
	const result = await h.run();
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["completed", "main-answered", false]);
	assert.deepEqual([h.asked, h.seen], [[], [["reads", ask], ["does", { ...ask, jobId: "gh-console-0123456789abcdef" }]]], "no gate that judges a run was asked, and it was done once");
	for (const op of ["mint", "reserve", "prepare", "container", "delay"]) assert.ok(!h.ops.includes(op), op);
	assert.deepEqual([h.records.length, h.records[0].result.reason], [1, "main-answered"]);

	const round = about("one-more", { endsHere: async () => false, answered: async () => false });
	await assert.rejects(round.run(), /delay/i);
	assert.deepEqual([round.asked, round.calls.before, round.seen.map(([what]) => what)], [["pause"], 0, ["reads"]], "a run it starts is judged as a run, and its round is not counted while it waits");
	const signedOut = about("one-more", { endsHere: async () => false, answered: async () => false, pause: false });
	assert.equal((await signedOut.run()).reason, "auth-route-unbounded");
	assert.ok(signedOut.asked.includes("subscription"));
});

test("issue #1641: what is no such answer goes on to the gates, and a state nobody could read is tried again", { skip }, async () => {
	for (const record of [RECORD, { ...ABOUT("let-go"), generation: 2 }]) {
		const h = about("let-go", { record, endsHere: async () => assert.fail("not asked") });
		await assert.rejects(h.run(), /delay/i);
		assert.deepEqual([h.asked, h.seen], [["pause"], []]);
	}
	for (const over of [{ endsHere: async () => { throw new Error("away"); } }, { endsHere: async () => true, answered: async () => { throw new Error("away"); } }]) {
		const h = about("let-go", over);
		await assert.rejects(h.run(), (error) => error instanceof InfraRetry);
		assert.deepEqual([h.asked, h.records], [[], []], "no gate, and no end on its record");
	}
});
