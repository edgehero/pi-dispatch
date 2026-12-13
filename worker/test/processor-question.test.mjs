import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { InfraRetry, runJob } from "../src/processor.mjs";
import { PARKED_COMMENT, QUESTION_COMMENTS, QUESTION_OPEN_CHOICE_COMMENT, QUESTION_OPEN_COMMENT, QUESTION_OPEN_DECISION_COMMENT, questionOpenComment } from "../src/comment-tables.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { makeQuestionStore, questionId } from "../src/question-record.mjs";
import { continuationFields, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { approvalActor } from "../src/approval-policy.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #917 through the processor, with the real question runtime and store against the suite's Valkey and a fake
 * container that writes the question file a runner would. Every scenario of REQ-QUESTION-LIFECYCLE's acceptance: a fresh ask is a green
 * completed run with one record and one comment; asking again adds neither; an unrelated run leaves the question open;
 * resume mode keeps `awaiting-input`; a withdrawal counts only on a completed exit; an unsigned line publishes nothing;
 * an answer is a completed run with no container; the continuation carries the question and the answer.
 */

const AT = Date.parse("2026-11-29T12:00:00Z");
const PREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("processor-question tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the question record needs real Valkey";

let redis;
async function client() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	return redis;
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

/**
 * One deployment: a store and runtime of its own prefix, a clock, and the processor's deps with every spend seam
 * recorded. `exit` says what the fake container does: the code, the exit reason, whether its line is signed, and the
 * question file it leaves (`file`, `{ ask?, withdraw }`), whose digest rides only a signed completed line.
 */
async function deployment({ policy = () => ({ ok: true }) } = {}) {
	const valkey = await client();
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; } };
	const store = makeQuestionStore({ redis: valkey, now: clock.now, prefix: `${PREFIX}${randomBytes(4).toString("hex")}:` });
	const enqueued = [];
	const runtime = makeQuestionRuntime({
		store, now: clock.now, host: "host-1", checkPolicy: policy,
		enqueueContinuation: async (record) => { enqueued.push({ jobId: questionContinuationJobId(record), fields: continuationFields(record) }); return { jobId: questionContinuationJobId(record) }; },
	});
	const repo = `org/processor-question-${randomBytes(6).toString("hex")}`;
	const calls = [];
	let exit = { code: 0, reason: null, signed: true, file: null };
	let seen = null;
	const deps = (over = {}) => ({
		redis: { async incr() { return 1; }, async decr() { return 0; }, async incrby() { return 1; }, async decrby() { return 0; }, async expire() {}, async get() { return null; }, async set() { return "OK"; }, async eval() { return [0, 0]; } },
		questionRuntime: runtime,
		queueJobId: `gh-${randomBytes(4).toString("hex")}`,
		queueName: "pi-jobs",
		queuedAt: clock.now(),
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		sessionsDir: "/sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions"] }),
		mintToken: async () => (calls.push(["mint"]), "token"),
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => {
			calls.push(["prepare"]);
			const jobDir = tempDir("processor-question-");
			mkdirSync(join(jobDir, "session"), { recursive: true });
			return { workspaceDir: join(jobDir, "workspace"), workspace: join(jobDir, "workspace"), jobDir, live: { hostDir: join(jobDir, "session") } };
		},
		runContainer: async ({ job, prepared }) => {
			calls.push(["container"]);
			seen = job;
			let askDigest;
			if (exit.file) {
				const text = questionFileText(exit.file);
				writeFileSync(join(prepared.live.hostDir, "question.json"), text);
				if (exit.signed && exit.code === 0) askDigest = askDigestOf(text);
			}
			// An unsigned line from an image given a key is nulled whole by runContainer: no reason, no digest.
			return { code: exit.code, aborted: false, exitAuth: exit.signed ? "verified" : "unverified", exitReason: exit.signed ? exit.reason : null, ...(askDigest ? { askDigest } : {}) };
		},
		promoteSession: (_session, options) => (calls.push(["promote", options.parked]), { promoted: true }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		parkedLabel: async (_job, on) => calls.push(["label", on]),
		releaseParkedWindow: async () => calls.push(["release-window"]),
		takeHeldReplies: async () => (calls.push(["take-held"]), null),
		comment: async (_job, text) => calls.push(["comment", text]),
		recordTouch: async (event) => calls.push(["touch", event.cause, event.runId]),
		now: new Date(clock.now()),
		...over,
	});
	return { store, runtime, clock, repo, calls, enqueued, deps, setExit: (value) => { exit = { code: 0, reason: null, signed: true, file: null, ...value }; }, seen: () => seen };
}

const review = (repo, over = {}) => ({ kind: "github", repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, trigger: { event: "pull_request", action: "synchronize", deliveryId: `pr-${randomBytes(3).toString("hex")}`, sender: { id: 7 }, matched: { index: 0, type: "pull_request" } }, ...over });
const ownerAsk = { ask: { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "The change edits an owner-only path. Merge it?" }, withdraw: [] };
const comments = (calls) => calls.filter(([name]) => name === "comment").map(([, text]) => text);

test("a fresh ask is a completed run with no reason and no label: one record, the window released, one comment", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const out = await runJob(review(d.repo), d.deps());
	assert.equal(out.outcome, "completed");
	assert.equal(out.reason, undefined, "the review's own outcome stays a green completed");
	assert.deepEqual(out.question, { id: questionId({ ...review(d.repo), key: "owner-decision" }), generation: 1, role: "ask", mode: "fresh", cue: "owner-decision" });
	assert.equal(d.calls.some(([name]) => name === "label"), false, "no forge label for a fresh question");
	assert.equal(d.calls.some(([name]) => name === "promote"), false, "no transcript is kept");
	assert.equal(d.calls.some(([name]) => name === "take-held"), false, "no held replies");
	assert.equal(d.calls.filter(([name]) => name === "release-window").length, 1);
	assert.deepEqual(comments(d.calls), [QUESTION_OPEN_DECISION_COMMENT]);
	const record = (await d.store.read(out.question.id)).record;
	assert.equal(record.state, "open");
	assert.equal(record.text, ownerAsk.ask.question);
	assert.equal(JSON.stringify(out).includes("owner-only path"), false, "the question text never reaches the run's result");
});

test("asking again on every push leaves one record, counted, and posts no further comment", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	let last;
	for (let i = 0; i < 3; i++) {
		d.clock.set(AT + i * 60_000);
		last = await runJob(review(d.repo), d.deps());
	}
	const open = await d.store.openOnItem(review(d.repo));
	assert.equal(open.records.length, 1);
	assert.equal(open.records[0].askCount, 3);
	assert.equal(last.question.generation, 3);
	assert.deepEqual(comments(d.calls), [QUESTION_OPEN_DECISION_COMMENT], "one comment for three asks");
});

test("an unrelated run on the item (a label run, a push without an ask, another flow) leaves the question open", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const asked = await runJob(review(d.repo), d.deps());
	d.setExit({ reason: null, file: null });
	d.clock.set(AT + 60_000);
	for (const job of [review(d.repo, { flow: "fix", awaitInput: undefined, trigger: { event: "issues", action: "labeled", deliveryId: "label-1", sender: { id: 9 }, matched: { index: 1, type: "label" } } }), review(d.repo), review(d.repo, { flow: "triage" })]) {
		const out = await runJob(job, d.deps());
		assert.equal(out.outcome, "completed");
		assert.equal(out.question, undefined);
	}
	const record = (await d.store.read(asked.question.id)).record;
	assert.equal(record.state, "open", "only the six writers change a record");
	assert.equal(record.askCount, 1);
});

test("a free-text question opens with its own sentence, and a resume-mode ask keeps awaiting-input beside its record", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "default", cue: "information", options: "free-text", question: "Which bucket?" }, withdraw: [] } });
	await runJob(review(d.repo, { flow: "triage" }), d.deps());
	assert.deepEqual(comments(d.calls), [QUESTION_OPEN_COMMENT]);
	const r = await deployment();
	r.setExit({ reason: "awaiting-input", file: { ask: { key: "default", cue: "input", options: "free-text", question: "Which bucket?" }, withdraw: [] } });
	const resumeJob = review(r.repo, { resume: true });
	const out = await runJob(resumeJob, r.deps({ prepareWorkspace: async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, session: { key: "sess-1", hostDir: join(jobDir, "session"), resume: false } }; }, runContainer: async ({ prepared }) => { const text = questionFileText({ ask: { key: "default", cue: "input", options: "free-text", question: "Which bucket?" }, withdraw: [] }); writeFileSync(join(prepared.session.hostDir, "question.json"), text); return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) }; } }));
	assert.equal(out.reason, "awaiting-input");
	assert.equal(out.question.mode, "resume");
	assert.deepEqual(r.calls.filter(([name]) => name === "promote"), [["promote", true]]);
	assert.equal(r.calls.some(([name, on]) => name === "label" && on === true), true, "resume mode keeps its park");
});

test("a withdrawal counts on a completed exit only, never on a policy or an infrastructure exit", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const asked = await runJob(review(d.repo), d.deps());
	d.clock.set(AT + 60_000);
	d.setExit({ code: 2, reason: null, file: { withdraw: ["owner-decision"] } });
	const refused = await runJob(review(d.repo), d.deps({ now: new Date(AT + 30_000) }));
	assert.equal(refused.outcome, "policy");
	assert.equal(refused.questionsWithdrawn, undefined);
	d.setExit({ code: 1, reason: null, file: { withdraw: ["owner-decision"] } });
	await assert.rejects(runJob(review(d.repo), d.deps({ now: new Date(AT + 30_000) })), (error) => error instanceof InfraRetry);
	assert.equal((await d.store.read(asked.question.id)).record.state, "open");
	d.setExit({ code: 0, reason: null, file: { withdraw: ["owner-decision"] } });
	const done = await runJob(review(d.repo), d.deps({ now: new Date(AT + 30_000) }));
	assert.deepEqual(done.questionsWithdrawn, [asked.question.id]);
	assert.equal((await d.store.read(asked.question.id)).record.state, "withdrawn");
});

test("an unsigned line publishes nothing: no record, no comment, the run's own completed outcome", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", signed: false, file: ownerAsk });
	const out = await runJob(review(d.repo), d.deps());
	assert.equal(out.outcome, "completed");
	assert.equal(out.question, undefined);
	assert.deepEqual(comments(d.calls), []);
	assert.equal((await d.store.openOnItem(review(d.repo))).records.length, 0);
});

test("a reply answers before any spend: completed / question-answered, no container, one continuation, then the continuation runs with the question", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const asked = await runJob(review(d.repo), d.deps());
	d.calls.length = 0;
	d.clock.set(AT + 60_000);
	const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	const answered = await runJob(reply, d.deps({ queuedAt: AT + 60_000 }));
	assert.equal(answered.outcome, "completed");
	assert.equal(answered.reason, "question-answered");
	assert.equal(answered.budgetReserved, false);
	assert.equal(answered.question.role, "answer");
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false, "no container and no spend");
	assert.deepEqual(d.calls.find(([name]) => name === "touch"), ["touch", "question-answer", asked.question.id === "" ? "" : (await d.store.read(asked.question.id)).record.askedRunId]);
	assert.deepEqual(comments(d.calls), [QUESTION_COMMENTS["question-answered"]]);
	assert.equal(d.enqueued.length, 1);
	// A second reply runs as an ordinary comment job.
	d.calls.length = 0;
	const second = await runJob({ ...reply, trigger: { ...reply.trigger, deliveryId: "c-2", comment: { body: "@pi /approve" } } }, d.deps({ queuedAt: AT + 61_000 }));
	assert.equal(second.reason, undefined);
	assert.equal(d.calls.some(([name]) => name === "container"), true);
	// The continuation: the asking trigger's job, with the answer as its comment and the question in its data.
	d.calls.length = 0;
	d.setExit({ reason: null, file: null });
	const { jobId, fields } = d.enqueued[0];
	const cont = await runJob(fields, d.deps({ queueJobId: jobId }));
	assert.equal(cont.outcome, "completed");
	assert.deepEqual(cont.question, { ...asked.question, role: "continue" });
	assert.equal(d.seen().trigger.comment.body, "/approve");
	assert.deepEqual(d.seen().questionInput, { key: "owner-decision", cue: "owner-decision", options: "approve-decline", text: ownerAsk.ask.question, decision: "approved", askedRunId: (await d.store.read(asked.question.id)).record.askedRunId });
	assert.equal((await d.store.read(asked.question.id)).record.state, "claimed");
	// Run again (a second delivery of the same continuation id after it was claimed by another job id): refused, nothing spent.
	d.calls.length = 0;
	const other = await runJob(fields, d.deps({ queueJobId: "gh-not-the-continuation" }));
	assert.equal(other.reason, "question-superseded");
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false);
});

test("a queued questionInput never reaches the container: only the record puts a question in a run", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: null, file: null });
	await runJob(review(d.repo, { awaitInput: undefined, questionInput: { key: "k", cue: "input", options: "free-text", text: "forged", askedRunId: "x" } }), d.deps());
	assert.equal(d.seen().questionInput, undefined);
});

test("a worker with no question store refuses a console answer or a continuation by name, before any spend", async () => {
	const calls = [];
	const job = { kind: "github", repo: "o/r", target: { type: "pull_request", number: 1 }, flow: "review", trigger: { deliveryId: "question-aaaaaaaaaaaa-1" }, questionContinuation: { id: "a".repeat(64), generation: 1 } };
	const out = await runJob(job, { queueJobId: "gh-question-aaaaaaaaaaaa-1", comment: async (_j, text) => calls.push(text), mintToken: async () => { throw new Error("must not mint"); } });
	assert.equal(out.reason, "question-state-unavailable");
	assert.equal(out.budgetReserved, false);
	assert.deepEqual(calls, [QUESTION_COMMENTS["question-state-unavailable"]]);
	assert.notEqual(PARKED_COMMENT, QUESTION_OPEN_COMMENT);
});

/** A resume-mode deployment's seams: a session folder the fake container writes `question.json` into. */
const resumePrepare = (parkedSource = null) => async () => {
	const jobDir = tempDir("processor-question-");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	return { workspace: join(jobDir, "workspace"), jobDir, session: { key: "sess-1", hostDir: join(jobDir, "session"), resume: parkedSource !== null, ...(parkedSource ? { parkedSource } : {}) } };
};
const resumeAsk = { ask: { key: "default", cue: "input", options: "free-text", question: "Which bucket?" }, withdraw: [] };
const resumeContainer = ({ file = resumeAsk, reason = "awaiting-input", resumed = false } = {}) => async ({ prepared }) => {
	let askDigest;
	if (file) {
		const text = questionFileText(file);
		writeFileSync(join(prepared.session.hostDir, "question.json"), text);
		askDigest = askDigestOf(text);
	}
	return { code: 0, aborted: false, exitAuth: "verified", exitReason: reason, session: { resumed }, ...(askDigest ? { askDigest } : {}) };
};

test("resume mode: a record the store cannot write never breaks the park; it completes as before, logged, and names no question", { skip }, async () => {
	for (const failure of [{ error: "ECONNRESET" }, { refused: "question-newer" }]) {
		const d = await deployment();
		const logged = [];
		const runtime = { ...d.runtime, afterRun: async (options) => {
			const store = d.store;
			const broken = makeQuestionRuntime({ store: { ...store, publish: async () => failure }, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
			return broken.afterRun(options);
		} };
		const out = await runJob(review(d.repo, { resume: true }), d.deps({ questionRuntime: runtime, log: (event, fields) => logged.push([event, fields]), prepareWorkspace: resumePrepare(), runContainer: resumeContainer() }));
		assert.equal(out.outcome, "completed", JSON.stringify(failure));
		assert.equal(out.reason, "awaiting-input", "the park finished");
		assert.equal(out.question, undefined, "no question id: the later-run rule judges this park");
		assert.equal(d.calls.some(([name, on]) => name === "label" && on === true), true, "the parked label");
		assert.equal(d.calls.some(([name]) => name === "release-window"), true, "the window released");
		assert.equal(d.calls.some(([name]) => name === "take-held"), true, "held replies taken");
		assert.deepEqual(comments(d.calls).filter((text) => text !== PARKED_COMMENT && !text.startsWith("This run stopped")), [], "no question-state comment");
		assert.equal(comments(d.calls).some((text) => text.startsWith("This run stopped to wait")), true, "the park's own comment");
		assert.ok(logged.some(([event]) => event === "question_record_unsaved"), "the failure is logged");
	}
});

test("fresh mode: an ask whose record cannot be saved is said, recorded question-state-unavailable, never dropped", { skip }, async () => {
	const d = await deployment();
	const broken = makeQuestionRuntime({ store: { ...d.store, publish: async () => ({ error: "ECONNRESET" }) }, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const out = await runJob(review(d.repo), d.deps({ questionRuntime: broken }));
	assert.equal(out.outcome, "policy");
	assert.equal(out.reason, "question-state-unavailable");
	assert.deepEqual(comments(d.calls), [QUESTION_COMMENTS["question-state-unavailable"]]);
});

test("resume mode: the run that resumed the asking run's transcript closes its record (writer 2); an unrelated run does not", { skip }, async () => {
	const d = await deployment();
	const asked = await runJob(review(d.repo, { resume: true }), d.deps({ queueJobId: "gh-ask-1", prepareWorkspace: resumePrepare(), runContainer: resumeContainer() }));
	assert.equal(asked.question.mode, "resume");
	assert.equal((await d.store.read(asked.question.id)).record.state, "open");
	// A run on the item that resumed nothing closes nothing.
	await runJob(review(d.repo, { resume: true }), d.deps({ queueJobId: "gh-other", prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: null, reason: null }) }));
	assert.equal((await d.store.read(asked.question.id)).record.state, "open");
	// The reply resumes the asking run's transcript: its record is claimed by that run.
	const reply = review(d.repo, { resume: true, flow: "review", trigger: { event: "issue_comment", action: "created", deliveryId: "c-9", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi use the staging bucket" } } });
	const told = [];
	await runJob(reply, d.deps({ queueJobId: "gh-resumed-1", replyReceivedAt: AT + 700, councilRuntime: { decided: async (args) => told.push(args) }, prepareWorkspace: resumePrepare({ runId: "gh-ask-1", at: AT }), runContainer: resumeContainer({ file: null, reason: null, resumed: true }) }));
	// Issue #1240: the record never says what the reply chose, so a council is handed the reply itself.
	assert.deepEqual(told, [{ kind: "question", id: asked.question.id, at: AT + 700, reply: "@pi use the staging bucket", phrase: "@pi", who: approvalActor(reply).id }]);
	const record = (await d.store.read(asked.question.id)).record;
	assert.equal(record.state, "claimed");
	assert.equal(record.answer.continuation, "gh-resumed-1");
});

test("a store that does not answer at pickup retries the job: no mint, no container, never a pass", { skip }, async () => {
	const d = await deployment();
	const broken = makeQuestionRuntime({ store: { ...d.store, answeredBy: async () => ({ error: "ECONNRESET" }), openOnItem: async () => ({ error: "ECONNRESET" }) }, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
	const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	await assert.rejects(runJob(reply, d.deps({ questionRuntime: broken })), (error) => error instanceof InfraRetry);
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false);
});

test("a forge answer whose continuation could not be queued: the queue's retry ends question-answered with no mint and no container", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	await runJob(review(d.repo), d.deps());
	d.calls.length = 0;
	d.clock.set(AT + 60_000);
	let fail = true;
	const flaky = makeQuestionRuntime({ store: d.store, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async (record) => {
		if (fail) { fail = false; throw new Error("connection reset"); }
		d.enqueued.push({ jobId: questionContinuationJobId(record), fields: continuationFields(record) });
		return {};
	} });
	const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	const deps = d.deps({ questionRuntime: flaky, queueJobId: "gh-c-1", queuedAt: AT + 30_000 });
	await assert.rejects(runJob(reply, deps));
	const retry = await runJob(reply, deps);
	assert.equal(retry.outcome, "completed");
	assert.equal(retry.reason, "question-answered");
	assert.equal(retry.budgetReserved, false);
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false, "the retry of a bound answer never spends");
	assert.equal(d.enqueued.length, 1, "its continuation queued once");
});

test("a continuation still queued after an operator withdrew its answered question refuses at pickup: no mint, no container", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const asked = await runJob(review(d.repo), d.deps());
	d.clock.set(AT + 60_000);
	const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	assert.equal((await runJob(reply, d.deps({ queuedAt: AT + 60_000 }))).reason, "question-answered");
	const withdrawn = await d.store.withdraw({ id: asked.question.id, cause: "operator", by: "a".repeat(64) });
	assert.equal(withdrawn.record?.state, "withdrawn", JSON.stringify(withdrawn));
	d.calls.length = 0;
	const { jobId, fields } = d.enqueued[0];
	const out = await runJob(fields, d.deps({ queueJobId: jobId }));
	assert.equal(out.outcome, "policy");
	assert.equal(out.reason, "question-superseded");
	assert.equal(out.budgetReserved, false);
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false, "no spend");
	assert.deepEqual(comments(d.calls), [QUESTION_COMMENTS["question-superseded"]]);
});

// Issue #1165: a choice question through the processor: its own opening comment, a `/choose` reply bound before any
// spend, and a continuation whose question carries the choice taken with its label.
test("issue #1165: a choice question opens with its fixed comment, /choose answers it before any spend, and the continuation reads the choice", { skip }, async () => {
	const d = await deployment();
	const choices = [{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "triage", cue: "decision", options: "choice", choices, question: "Fix, review or skip?" }, withdraw: [] } });
	const asked = await runJob(review(d.repo), d.deps());
	assert.equal(asked.outcome, "completed");
	assert.deepEqual(comments(d.calls), [QUESTION_OPEN_CHOICE_COMMENT]);
	assert.equal(questionOpenComment("choice"), QUESTION_OPEN_CHOICE_COMMENT);
	assert.match(QUESTION_OPEN_CHOICE_COMMENT, /\/choose and one of the keys the question names/);
	for (const label of choices.map((c) => c.label)) assert.equal(QUESTION_OPEN_CHOICE_COMMENT.includes(label), false, "the comment names no label");
	assert.equal(JSON.stringify(asked).includes("Fix it now"), false, "a label never reaches the run's result");
	d.calls.length = 0;
	d.clock.set(AT + 60_000);
	const reply = (body, deliveryId) => ({ kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId, sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body } } });
	// `/approve` on a choice question is an ordinary comment job.
	const stray = await runJob(reply("@pi /approve", "c-0"), d.deps({ queuedAt: AT + 60_000 }));
	assert.equal(stray.reason, undefined);
	assert.equal(d.calls.some(([name]) => name === "container"), true);
	d.calls.length = 0;
	const answered = await runJob(reply("@pi /choose review", "c-1"), d.deps({ queuedAt: AT + 60_000 }));
	assert.equal(answered.reason, "question-answered");
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false, "no container and no spend");
	d.calls.length = 0;
	d.setExit({ reason: null, file: null });
	const { jobId, fields } = d.enqueued[0];
	const cont = await runJob(fields, d.deps({ queueJobId: jobId }));
	assert.equal(cont.outcome, "completed");
	assert.equal(d.seen().trigger.comment.body, "/choose review");
	assert.deepEqual(d.seen().questionInput, { key: "triage", cue: "decision", options: "choice", text: "Fix, review or skip?", choice: { key: "review", label: "Ask for a review" }, askedRunId: (await d.store.read(asked.question.id)).record.askedRunId });
});

// Issue #1165: a resume-mode park whose verified ask is a choice question hands its option to the answer rule's park
// step, which passes it without a draft; a free-text park hands its own.
test("issue #1165: a resume-mode park hands the answer rule the option its verified ask named", { skip }, async () => {
	for (const options of ["choice", "free-text"]) {
		const r = await deployment();
		const ask = { key: "triage", cue: "decision", options, ...(options === "choice" ? { choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }] } : {}), question: "Fix it or leave it?" };
		const parks = [];
		const answerDraftRuntime = { afterPark: async (args) => (parks.push(args), null) };
		const out = await runJob(review(r.repo, { resume: true }), r.deps({ answerDraftRuntime, prepareWorkspace: async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, session: { key: "sess-1", hostDir: join(jobDir, "session"), resume: false } }; }, runContainer: async ({ prepared }) => { const text = questionFileText({ ask, withdraw: [] }); writeFileSync(join(prepared.session.hostDir, "question.json"), text); return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) }; } }));
		assert.equal(out.reason, "awaiting-input", options);
		assert.equal(parks.length, 1, options);
		assert.equal(parks[0].options, options);
	}
});

// Issue #1240: a question of either mode goes to the project's council with the run's base, and the answer draft stands back
// where the council takes it; what the person then chose is told the moment this worker knows it.
test("issue #1240: a question goes to the council once its park is done, in the draft job's place, and its answer is told", { skip }, async () => {
	const ask = { key: "limits", cue: "decision", options: "choice", choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }], question: "Fix it or leave it?" };
	const base = "b".repeat(40);
	for (const [mode, takes] of [["resume", true], ["resume", false], ["fresh", true]]) {
		const d = await deployment();
		const seen = [];
		const councilRuntime = {
			afterPark: async (args) => (d.calls.push(["council"]), seen.push(args), takes ? { council: "c".repeat(64) } : null),
			decided: async (args) => (seen.push(args), true),
		};
		const answerDraftRuntime = { afterPark: async () => (d.calls.push(["draft"]), null) };
		const prepareWorkspace = async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, sha: base, live: { hostDir: join(jobDir, "session") }, ...(mode === "resume" ? { session: { hostDir: join(jobDir, "session"), key: "k", resume: true, sessionId: "s" } } : {}) }; };
		d.setExit({ reason: "awaiting-input", file: { ask, withdraw: [] } });
		const job = review(d.repo, mode === "resume" ? { resume: true } : {});
		const out = await runJob(job, d.deps({ councilRuntime, answerDraftRuntime, pickupProject: "api", prepareWorkspace }));
		assert.deepEqual([out.question.mode, out.question.generation], [mode, 1]);
		assert.equal(seen.length, 1, mode);
		assert.deepEqual([seen[0].project, seen[0].baseSha, seen[0].request, seen[0].taken], ["api", base, { kind: "question", id: out.question.id, generation: 1 }, false]);
		assert.deepEqual([seen[0].job.target.title, seen[0].job.target.body], ["t", "b"], "with the item as this run was given it");
		assert.equal(d.calls.some(([name]) => name === "draft"), mode === "resume" && !takes, "a request is never both voted on and drafted for");
		const order = d.calls.map(([name]) => name);
		if (mode === "resume") assert.ok(order.indexOf("council") > order.indexOf("take-held"), "a reply already held is known first");
		if (mode === "resume") continue;
		const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360 }, flow: "review", trigger: { event: "issue_comment", deliveryId: "c-1", sender: { id: 7 }, comment: { body: "@pi /choose skip" }, matched: { type: "comment", index: 2, phrase: "@pi" } } };
		const answered = await runJob(reply, d.deps({ councilRuntime, queuedAt: AT + 60_000, replyReceivedAt: AT + 60_000 }));
		assert.equal(answered.reason, "question-answered");
		assert.deepEqual(seen[1], { kind: "question", id: out.question.id, at: AT + 60_000 });
	}
});

test("issue #1240: a reply that answers nothing, and a run that asks nothing, tell no council anything", { skip }, async () => {
	const d = await deployment();
	const seen = [];
	const councilRuntime = { afterPark: async () => (seen.push("park"), null), decided: async () => (seen.push("decided"), true) };
	d.setExit({ reason: null, file: null });
	assert.equal((await runJob(review(d.repo), d.deps({ councilRuntime }))).outcome, "completed");
	assert.deepEqual(seen, []);
});
