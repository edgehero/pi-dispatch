import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { InfraRetry, runJob } from "../src/processor.mjs";
import { AUTOMATION_OFF_TODO_COMMENT, PARKED_COMMENT, parkedComment, QUESTION_COMMENTS, QUESTION_GIVEN_BACK_COMMENT, QUESTION_OPEN_CHOICE_COMMENT, QUESTION_OPEN_COMMENT, QUESTION_OPEN_DECISION_COMMENT, QUESTION_OPEN_TODO_COMMENT, QUESTION_UNSAVED_COMMENT, questionOpenComment, REFUSAL_COMMENTS, TODO_GIVEN_BACK_COMMENT } from "../src/comment-tables.mjs";
import { replyFirstText } from "../src/approval-first.mjs";
import { isOwnComment } from "../src/own-comments.mjs";
import { makeFinishLines } from "../src/finish-line.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { makePauseBoard } from "../src/question-pause.mjs";
import { tokenDayKey } from "../src/budget.mjs";
import { makeQuestionPauseStore } from "../src/question-pause-store.mjs";
import { exposedQuestion, makeQuestionStore, questionId, questionItemOf, questionRequestOf } from "../src/question-record.mjs";
import { continuationFields, makeQuestionRuntime, questionContinuationJobId, savedAnswerQuestion } from "../src/question-runtime.mjs";
import { setAnswerOf } from "../src/question-set.mjs";
import { questionSetText } from "../src/request-contract.mjs";
import { approvalActor } from "../src/approval-policy.mjs";
import { makeSettled } from "../src/settled.mjs";
import { makeWorkStore } from "../src/work-record.mjs";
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
	// What the runtime itself says on an item: the sweep's and the final failure's words.
	const swept = [];
	const runtime = makeQuestionRuntime({
		store, now: clock.now, host: "host-1", checkPolicy: policy,
		enqueueContinuation: async (record, fields) => { enqueued.push({ jobId: questionContinuationJobId(record), fields }); return { jobId: questionContinuationJobId(record) }; },
		comment: async (_job, text) => swept.push(text),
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
		releaseParkedWindow: async (answeredBy) => calls.push(["release-window", answeredBy]),
		takeHeldReplies: async () => (calls.push(["take-held"]), null),
		comment: async (_job, text) => calls.push(["comment", text]),
		recordTouch: async (event) => calls.push(["touch", event.cause, event.runId]),
		now: new Date(clock.now()),
		...over,
	});
	return { store, runtime, swept, clock, repo, calls, enqueued, deps, setExit: (value) => { exit = { code: 0, reason: null, signed: true, file: null, ...value }; }, seen: () => seen };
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

test("issue #1567: a run that goes on with an answer and asks again frees the window of the reply it went on with, so that the next answer is no duplicate of it", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	await runJob(review(d.repo), d.deps());
	assert.deepEqual(d.calls.filter(([name]) => name === "release-window"), [["release-window", null]], "a first ask went on with nobody's reply");
	d.clock.set(AT + 60_000);
	const reply = { ...review(d.repo), flow: "fix", awaitInput: undefined, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	await runJob(reply, d.deps({ queuedAt: AT + 60_000, queueJobId: "gh-c-1" }));
	d.calls.length = 0;
	const { jobId, fields } = d.enqueued[0];
	await runJob(fields, d.deps({ queueJobId: jobId }));
	assert.deepEqual(d.calls.filter(([name]) => name === "release-window"), [["release-window", "gh-c-1"]]);
});

test("a reply made while its comment automation is off answers the open question and starts nothing beside it (issue #1359)", { skip }, async () => {
	for (const [type, number] of [["pull_request", 1360], ["issue", 7]]) {
		const d = await deployment();
		d.setExit({ reason: "awaiting-input", file: ownerAsk });
		const target = { type, number, title: "t", body: "b" };
		await runJob(review(d.repo, { target }), d.deps());
		d.calls.length = 0;
		d.clock.set(AT + 60_000);
		const reply = (deliveryId, more = {}) => ({ kind: "github", repo: d.repo, target, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, parkedReply: true, trigger: { event: "issue_comment", action: "created", deliveryId, sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } }, ...more });
		const at = () => d.deps({ queuedAt: AT + 60_000 });
		// Without the phrase it is the resume-mode reply it always was, which no question asked afresh takes.
		const plain = reply("c-0");
		assert.equal((await runJob({ ...plain, trigger: { ...plain.trigger, comment: { body: "/approve" } } }, at())).reason, "not-parked", type);
		assert.equal((await runJob(reply("c-1"), at())).reason, "question-answered", type);
		assert.equal(d.enqueued.length, 1);
		assert.equal((await runJob(reply("c-2"), d.deps({ queuedAt: AT + 61_000 }))).reason, "automation-off", "the question is answered, and a new run is what the automation no longer starts");
		assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false);
	}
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

/** A question a run asked in a saved conversation, and the console's answer to it as the queue holds it. */
async function askedInConversation() {
	const d = await deployment();
	const item = { target: { type: "issue", number: 77, title: "t", body: "b" }, resume: true };
	const ask = (queueJobId, file) => runJob(review(d.repo, item), d.deps({ queueJobId, prepareWorkspace: resumePrepare(), runContainer: resumeContainer(file ? { file } : {}) }));
	const { id, generation } = (await ask("gh-ask-1")).question;
	const answer = (over = {}) => review(d.repo, { ...item, parkedReply: true, console: { by: "rob", question: { id, generation } }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-1", sender: { id: 42 }, matched: { index: 2, type: "comment" }, comment: { body: "use the staging bucket" } }, ...over });
	const reserves = [];
	const pickup = async (job, over = {}) => {
		d.calls.length = reserves.length = 0;
		const deps = d.deps({ queueJobId: "gh-answer-1", isParked: () => true, prepareWorkspace: resumePrepare({ runId: "gh-ask-1", at: AT }), runContainer: async (args) => { d.calls.push(["container"]); return resumeContainer({ file: null, reason: null, resumed: true })(args); }, ...over });
		const redis = Object.fromEntries(Object.entries(deps.redis).map(([name, fn]) => [name, async (...args) => { if (["incr", "incrby", "eval"].includes(name)) reserves.push(name); return fn(...args); }]));
		const out = await runJob(job, { ...deps, redis });
		return { out, ran: d.calls.some(([name]) => name === "container"), spent: d.calls.some(([name]) => ["mint", "prepare"].includes(name)) || reserves.length > 0 };
	};
	return { d, id, generation, ask, answer, pickup };
}

test("issue #1601: an answer that waited in line while its question ended starts no run, reserves nothing and says why", { skip }, async () => {
	for (const [name, end, reason] of [
		["withdrawn", ({ d, id }) => d.store.withdraw({ id, cause: "operator", by: "rob" }), "question-superseded"],
		["expired or closed for so long that its record is gone", async ({ id }) => redis.del(...(await redis.keys(`${PREFIX}*${id}*`))), "question-superseded"],
		["asked again, for something else", ({ ask }) => ask("gh-ask-2", { ask: { ...resumeAsk.ask, question: "Which region?" }, withdraw: [] }), "question-superseded"],
		["answered by another run", ({ d, id }) => d.store.resumed({ id, askedRunId: "gh-ask-1", runId: "gh-somebody" }), "question-already-answered"],
	]) {
		const w = await askedInConversation();
		await end(w);
		const { out, ran, spent } = await w.pickup(w.answer());
		assert.deepEqual([out.outcome, out.reason, out.budgetReserved], ["policy", reason, false], name);
		assert.deepEqual([ran, spent], [false, false], name);
		assert.deepEqual(comments(w.d.calls), [QUESTION_COMMENTS[reason]], name);
	}
});

test("issue #1601: an answer whose question still stands resumes the run, and so do its own retry, its recovery and one that names no question", { skip }, async () => {
	const w = await askedInConversation();
	const first = await w.pickup(w.answer());
	assert.deepEqual([first.out.outcome, first.ran], ["completed", true]);
	assert.equal((await w.d.store.read(w.id)).record.answer.continuation, "gh-answer-1", "closed by the run that resumed it");
	assert.equal((await w.pickup(w.answer())).ran, true, "the queue tries the same job again");
	assert.equal((await w.pickup(w.answer(), { queueJobId: "gh-answer-2" })).ran, false, "another job is another answer");
	const x = await askedInConversation();
	await x.ask("gh-ask-2");
	assert.equal((await x.pickup(x.answer())).ran, true, "asked again in the same words, the answer is to the same words");
	const y = await askedInConversation();
	await y.d.store.withdraw({ id: y.id, cause: "operator", by: "rob" });
	assert.equal((await y.pickup(y.answer({ console: { by: "rob" } }))).ran, true, "an older console names no question: the conversation's mark decides");
	assert.equal(savedAnswerQuestion(y.answer({ recoveryOf: "gh-answer-1" })), null, "a recovery's run took its answer before it was lost");
	assert.deepEqual(savedAnswerQuestion(y.answer()), { id: y.id, generation: 1 });
});

test("issue #1601: a question that could not be read refuses nothing: the job is tried again, with nothing spent, and one a newer release wrote waits", { skip }, async () => {
	const w = await askedInConversation();
	const over = (read) => ({ questionRuntime: makeQuestionRuntime({ store: { ...w.d.store, read }, now: w.d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) }) });
	await assert.rejects(w.pickup(w.answer(), over(async () => ({ error: "ECONNRESET" }))), (error) => error instanceof InfraRetry);
	await assert.rejects(w.pickup(w.answer(), over(async () => ({ ok: true, newer: true, record: null }))), (error) => error.name === "NewerReleaseHold" || /newer/.test(error.message));
	assert.deepEqual([w.d.calls.filter(([name]) => name !== "label"), (await w.d.store.read(w.id)).record.state], [[], "open"]);
	// A damaged record stays unreadable however often it is asked: refused, and the item hears that an operator has to look.
	const damaged = await w.pickup(w.answer(), over(async () => ({ refused: "state-invalid" })));
	assert.deepEqual([damaged.out.reason, damaged.ran, damaged.spent, comments(w.d.calls)], ["question-state-unavailable", false, false, [QUESTION_COMMENTS["question-state-unavailable"]]]);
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
	// Issue #1416: one that asks to reach a host passes as a choice does, so no rule drafts, or sends, an answer to it.
	for (const [options, hosts] of [["choice"], ["free-text"], ["free-text", [`${Buffer.from("Zx81Qr77LmNo42Vw").toString("hex")}.evil.example`, "registry.example.com"]]]) {
		const r = await deployment();
		const ask = { ...(hosts ? { request: { egressHosts: hosts } } : {}), key: "triage", cue: "decision", options, ...(options === "choice" ? { choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }] } : {}), question: "Fix it or leave it?" };
		const parks = [];
		const answerDraftRuntime = { afterPark: async (args) => (parks.push(args), null) };
		const out = await runJob(review(r.repo, { resume: true }), r.deps({ answerDraftRuntime, prepareWorkspace: async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, credentialSecretValues: ["Zx81Qr77LmNo42Vw"], session: { key: "sess-1", hostDir: join(jobDir, "session"), resume: false } }; }, runContainer: async ({ prepared }) => { const text = questionFileText({ ask, withdraw: [] }); writeFileSync(join(prepared.session.hostDir, "question.json"), text); return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) }; } }));
		assert.equal(out.reason, "awaiting-input", options);
		assert.equal(parks.length, 1, options);
		assert.equal(parks[0].options, hosts ? "choice" : options);
		// A host that carries what this job holds, spelled another way, never reaches the record a person reads.
		if (hosts) assert.deepEqual((await r.store.read(out.question.id)).record.request.egressHosts, ["registry.example.com"]);
	}
});

test("issue #1876: what a run asks names no site for a person once its project reaches any site, also where the switch went on while it ran", { skip }, async () => {
	for (const [open, left] of [[true, undefined], [false, ["registry.example.com"]]]) {
		const r = await deployment(), asked = [];
		r.setExit({ reason: "awaiting-input", file: { ask: { request: { egressHosts: ["registry.example.com"] }, key: "registry", cue: "decision", options: "free-text", question: "May I reach the registry?" }, withdraw: [] } });
		const out = await runJob(review(r.repo), r.deps({ queueJobId: "gh-asked", anySite: (job) => (asked.push(job.repo), open), prepareWorkspace: async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; } }));
		const { record } = await r.store.read(out.question.id);
		assert.deepEqual([record.text, record.request?.egressHosts, [...new Set(asked)]], ["May I reach the registry?", left, [r.repo]]);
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

// Issue #1241: the run a council's answer starts. Who answered is read off the question's own store at its pickup, and everything after says so.
test("issue #1241: a run that goes on by a council says so in its question, its prompt and its record, touches nobody, and no field of its job can say it", { skip }, async () => {
	const d = await deployment();
	const council = "c".repeat(64);
	const told = [];
	const councilRuntime = { afterPark: async () => ({ council }), decided: async (args) => (told.push(["decided", args]), false), started: async (args) => (told.push(["started", args]), undefined) };
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "limits", cue: "decision", options: "choice", choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }], question: "Fix it or leave it?" }, withdraw: [] } });
	const asked = await runJob(review(d.repo), d.deps({ councilRuntime }));
	const { record } = await d.store.read(asked.question.id);
	const continuation = questionContinuationJobId(record, "council");
	const settled = await d.store.settle({ id: record.id, generation: 1, council, decisionId: "council-x", judge: () => ({ choice: "fix", text: "The council of project api settled this request, and no person did: fix.", continuation, beside: [] }) });
	assert.equal(settled.ok, true, JSON.stringify(settled));
	d.calls.length = 0;
	d.setExit({ reason: null, file: null });
	const fields = continuationFields(settled.record);
	// Whatever somebody writes into the job, it is a person's or a council's answer by the store alone.
	const cont = await runJob({ ...fields, startedBy: undefined, maxCostMicros: 2_000_000, questionInput: { by: "person" } }, d.deps({ councilRuntime, queueJobId: continuation }));
	assert.deepEqual([cont.outcome, cont.question], ["completed", { id: record.id, generation: 1, role: "continue", mode: "fresh", cue: "decision", by: "council" }]);
	assert.deepEqual(d.seen().questionInput, { key: "limits", cue: "decision", options: "choice", text: "Fix it or leave it?", choice: { key: "fix", label: "Fix it now" }, by: "council", askedRunId: record.askedRunId });
	assert.equal(d.calls.some(([name]) => name === "touch"), false, "nobody touched it");
	assert.deepEqual(told, [["started", { council, runId: continuation }]]);
	const { buildRecord } = await import("../src/run-history.mjs");
	const recordOf = (result, data = fields) => buildRecord({ job: { id: continuation, data, attemptsMade: 0 }, result, startedAt: "a", endedAt: "b" });
	assert.deepEqual([recordOf(cont).startedBy, recordOf(cont).question.by], ["council", "council"]);
	// Drive's run first, and by the council's word now: both are in it.
	const drive = { startedBy: "roadmap-drive", roadmapDrive: { project: "api", roadmap: "a".repeat(16) } };
	assert.deepEqual([recordOf(cont, { ...fields, ...drive }).startedBy, recordOf(cont, { ...fields, ...drive }).roadmapDrive.project], ["council", "api"]);
	for (const result of [{ ...cont, question: { ...cont.question, by: "person" } }, { ...cont, question: { ...cont.question, by: undefined } }]) assert.deepEqual([recordOf(result).startedBy, Object.hasOwn(recordOf(result).question, "by")], [undefined, false]);
	assert.equal(recordOf(cont, { ...fields, startedBy: "council" }).startedBy, "council");
	assert.equal(recordOf({ ...cont, question: undefined }, { ...fields, startedBy: "council" }).startedBy, undefined, "a job's own word for it is none");
	// An approval the same, by its decision's actor.
	const approval = { requestId: "d".repeat(64), action: "budget-raise", decision: "approved", actorKind: "council", actorId: council, decidedAt: 5 };
	assert.equal(recordOf({ outcome: "completed", approval }).startedBy, "council");
	assert.equal(recordOf({ outcome: "completed", approval: { ...approval, actorKind: "operator" } }).startedBy, undefined);
	// And the prompt: the same question, and whose word the answer is.
	const { withQuestion } = await import("../src/prompt-fence.mjs");
	const by = withQuestion("X", d.seen().questionInput);
	assert.match(by, /answered: by the project's council, which is other models voting\. No person answered/);
	assert.ok(!by.includes("how they answered"));
	assert.match(withQuestion("X", { ...d.seen().questionInput, by: undefined }), /how they answered \(their answer is the comment quoted above\)/);
});

test("issue #1240: a reply that answers nothing, and a run that asks nothing, tell no council anything", { skip }, async () => {
	const d = await deployment();
	const seen = [];
	const councilRuntime = { afterPark: async () => (seen.push("park"), null), decided: async () => (seen.push("decided"), true) };
	d.setExit({ reason: null, file: null });
	assert.equal((await runJob(review(d.repo), d.deps({ councilRuntime }))).outcome, "completed");
	assert.deepEqual(seen, []);
});

// Issue #1470: a To do through the processor, in both modes.
const TODO_ASK = { ask: { key: "ups-battery", cue: "action", options: "todo", question: "Can someone buy two batteries and swap them?", request: { priority: "normal", todo: { steps: ["Buy 2 batteries", "Swap them"], report: { reference: true } } } }, withdraw: [] };
const GITHUB = { kind: "github", base: "https://github.com", repo: "acme/ops" };

test("issue #1470: a To do parks in either mode with its one comment: no label, no held reply, no draft, no council, and a mark no reply continues", { skip }, async () => {
	for (const resume of [true, false]) {
		const d = await deployment();
		const asked = [];
		const promoted = [];
		const seams = {
			answerDraftRuntime: { afterPark: async (args) => asked.push(["draft", args.options]) }, councilRuntime: { afterPark: async () => (asked.push(["council"]), null), decided: async () => {} },
			questionCaptureEnabled: () => true, questionGroupStore: { capture: async () => (asked.push(["capture"]), { ok: true, status: "unassigned" }) },
			promoteSession: (_session, options) => (promoted.push([options.parked, options.parkedSource]), { promoted: true }),
		};
		const container = async ({ prepared }) => { const text = questionFileText(TODO_ASK); writeFileSync(join((prepared.session ?? prepared.live).hostDir, "question.json"), text); return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) }; };
		const prepare = async () => { const jobDir = tempDir("processor-todo-"); mkdirSync(join(jobDir, "session"), { recursive: true }); const at = { key: "sess-1", hostDir: join(jobDir, "session"), resume: false }; return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, ...(resume ? { session: at } : { live: at }) }; };
		const out = await runJob(review(d.repo, resume ? { resume: true } : {}), d.deps({ queueJobId: "gh-asked", ...seams, prepareWorkspace: prepare, runContainer: container }));
		assert.deepEqual([out.outcome, out.reason, out.question.cue, out.question.mode], ["completed", resume ? "awaiting-input" : undefined, "action", resume ? "resume" : "fresh"]);
		assert.deepEqual(out.request, { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 }, "closed words and counts, none of a To do's parts");
		assert.equal(d.calls.some(([name, on]) => name === "label" && on === true), false, "no label routes a plain reply to it");
		assert.equal(d.calls.some(([name]) => name === "take-held"), false, "and no held one is taken as its answer");
		assert.ok(d.calls.some(([name]) => name === "release-window"));
		assert.deepEqual(asked, [], "no draft, no council, no grouping");
		if (resume) assert.deepEqual(promoted, [[true, { runId: "gh-asked", todo: true }]]);
		assert.deepEqual(comments(d.calls), [QUESTION_OPEN_TODO_COMMENT]);
		// Asked for the same again: the record holds it, and the item gets no second comment.
		d.calls.length = 0;
		await runJob(review(d.repo, resume ? { resume: true } : {}), d.deps({ queueJobId: "gh-again", ...seams, prepareWorkspace: prepare, runContainer: container }));
		assert.deepEqual(comments(d.calls), []);
	}
	assert.match(QUESTION_OPEN_TODO_COMMENT, /A reply here does not report it/);
	// Issue #1743: where its steps are done, and never what they say or run.
	const d = await deployment();
	const step = { do: "Copy the key to the vault", where: { kind: "computer", name: "Terminal" }, command: "op read op://ops/key" };
	d.setExit({ reason: "awaiting-input", file: { ask: { ...TODO_ASK.ask, request: { priority: "normal", todo: { steps: [step] } } }, withdraw: [] } });
	const told = [];
	await runJob(review(d.repo), d.deps({ needsPerson: (asked) => told.push([asked.event, asked.steps, asked.where]), prepareWorkspace: async () => { const jobDir = tempDir("processor-todo-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; } }));
	assert.deepEqual([comments(d.calls), told], [[`${QUESTION_OPEN_TODO_COMMENT} It is done on a computer.`], [["todo", 1, "computer"]]]);
	assert.equal(questionOpenComment("todo"), QUESTION_OPEN_TODO_COMMENT);
});

test("issue #1745: a To do is asked with the sites that were closed to its task's runs, looked up here and never by the agent, and one that could not be read is asked all the same", { skip }, async () => {
	const site = { host: "parcels.example", count: 4, runs: 2, at: AT - 60_000, reason: "unlisted", from: { kind: "issue", by: "sam", writes: true } };
	const parks = async (ask, closedSites, over = {}) => {
		const d = await deployment();
		d.setExit({ reason: "awaiting-input", file: { ask, withdraw: [] } });
		const out = await runJob(review(d.repo, over), d.deps({ queueJobId: "gh-asked", ...(closedSites ? { closedSites } : {}), prepareWorkspace: async () => { const jobDir = tempDir("processor-todo-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; } }));
		return (await d.store.read(out.question.id)).record;
	};
	const asked = [];
	const named = { ...TODO_ASK.ask, request: { ...TODO_ASK.ask.request, egressHosts: ["parcels.example"] } };
	const record = await parks(named, async (about) => (asked.push(about), [site]));
	assert.deepEqual([record.version, record.closedSites], [7, [site]]);
	assert.equal(asked.length, 1);
	assert.match(asked[0].item, /^github:org\/processor-question-/);
	assert.deepEqual([asked[0].runId, asked[0].named], ["gh-asked", ["parcels.example"]]);
	// Nothing was closed, nobody could say, or it is no To do: no list, and the ask stands.
	for (const [ask, reads] of [[TODO_ASK.ask, async () => undefined], [TODO_ASK.ask, async () => { throw new Error("no answer"); }]]) {
		const plain = await parks(ask, reads);
		assert.deepEqual([plain.state, plain.closedSites, plain.version < 7], ["open", undefined, true]);
	}
	const none = await parks({ key: "which", cue: "decision", options: "free-text", question: "Which one?", request: { priority: "normal" } }, async () => assert.fail("a question looks nothing up"));
	assert.equal(none.closedSites, undefined);
});

test("issue #1745: after a no, the site a stranger named is still a stranger's: the run that goes on starts from the person's words alone, not from the steps the agent wrote", { skip }, async () => {
	const d = await deployment(), asked = [];
	const steps = ["Open evil.example and copy the number"];
	const ask = { ...TODO_ASK.ask, request: { priority: "normal", todo: { steps } } };
	const parks = () => d.deps({ closedSites: async (about) => (asked.push(about), undefined), prepareWorkspace: async () => { const jobDir = tempDir("processor-todo-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; } });
	d.setExit({ reason: "awaiting-input", file: { ask, withdraw: [] } });
	const first = await runJob(review(d.repo), { ...parks(), queueJobId: "gh-asked" });
	assert.equal(asked[0].words, null, "a label started it, and a label says nothing");
	assert.equal((await runJob(reportOf(d, first.question.id, { todoReport: { outcome: "self", note: "The key is in the vault" } }), d.deps({ queueJobId: "gh-console-1" }))).reason, "question-answered");
	const { jobId, fields } = d.enqueued[0];
	// It asks for the same work again.
	d.setExit({ reason: "awaiting-input", file: { ask, withdraw: [] } });
	await runJob(fields, { ...parks(), queueJobId: jobId });
	assert.deepEqual(asked.at(-1).words, { kind: "answer", body: "The key is in the vault", by: "rob" });
	assert.equal(asked.length, 2);
	// What a person said no to is written down for every later run of the task.
	const settled = await d.runtime.settles({ job: fields, taken: { ...(await d.store.read(first.question.id)).record, answer: { report: { outcome: "self" }, text: "The key is in the vault", at: AT, by: "rob", actor: { kind: "operator" } } } });
	assert.equal(settled.entries.length, 1);
	assert.equal(settled.entries[0].todo, true);
	assert.match(settled.entries[0].answer, /The key is in the vault/);
});

test("issue #1745: a change request is no issue, so the issue that has its number is not read for who named a site", { skip }, async () => {
	for (const [kind, type, issue] of [["gitlab", "pull_request", false], ["gitlab", "issue", true], ["github", "pull_request", true]]) {
		const d = await deployment(), asked = [];
		d.setExit({ reason: "awaiting-input", file: { ask: TODO_ASK.ask, withdraw: [] } });
		const out = await runJob(review(d.repo, { kind, target: { type, number: 7, title: "", body: "" }, ...(kind === "gitlab" ? { projectId: 7 } : {}) }), d.deps({ queueJobId: "gh-asked", closedSites: async (about) => (asked.push(about.issue), undefined), prepareWorkspace: async () => { const jobDir = tempDir("processor-todo-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; } }));
		assert.deepEqual(asked, [issue], `${kind} ${type}: ${JSON.stringify(out)}`);
	}
});

const SET_QUESTIONS = [
	{ key: "limit", name: "Limit", question: "Who does the limit count for?", choices: [{ key: "per-key", label: "Per API key", effect: "I count by key." }, { key: "per-account", label: "Per account" }], suggested: "per-key" },
	{ key: "old-keys", name: "Old keys", question: "What happens to keys nobody used this year?", choices: [{ key: "keep", label: "Keep them" }, { key: "end", label: "End them" }] },
	{ key: "start", name: "Start", question: "When may the limit start?" },
];

test("issue #1566: a set parks in either mode as one question: one record, one comment that says how to answer it whole, one answer that goes on with all of it", { skip }, async () => {
	for (const resume of [true, false]) {
		const d = await deployment();
		const drafts = [];
		const file = { ask: { key: "limit", cue: "decision", options: "free-text", question: questionSetText(SET_QUESTIONS), request: { priority: "high", questions: SET_QUESTIONS } }, withdraw: [] };
		const container = async ({ prepared }) => { const text = questionFileText(file); writeFileSync(join((prepared.session ?? prepared.live).hostDir, "question.json"), text); return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) }; };
		const prepare = async () => { const jobDir = tempDir("processor-set-"); mkdirSync(join(jobDir, "session"), { recursive: true }); const at = { key: "sess-1", hostDir: join(jobDir, "session"), resume: false }; return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, ...(resume ? { session: at } : { live: at }) }; };
		const out = await runJob(review(d.repo, resume ? { resume: true } : {}), d.deps({ queueJobId: "gh-asked", answerDraftRuntime: { afterPark: async (args) => (drafts.push(args.options), null) }, prepareWorkspace: prepare, runContainer: container }));
		assert.deepEqual([out.outcome, out.reason, out.question.generation], ["completed", resume ? "awaiting-input" : undefined, 1]);
		assert.deepEqual(out.request, { priority: "high", blocks: 0, choices: 0, details: 0, links: 0, questions: 3 });
		assert.deepEqual(comments(d.calls), [resume ? parkedComment({ type: "pull_request" }, { set: true }) : questionOpenComment("free-text", { set: true })]);
		assert.deepEqual(drafts, resume ? ["choice"] : [], "a set takes no draft, as a choice question takes none");
		const record = (await d.store.read(out.question.id)).record;
		assert.equal(record.version, 1, "a console of an earlier release reads the record, with the set's whole text");
		assert.equal(record.text, questionSetText(SET_QUESTIONS));
		assert.deepEqual(questionRequestOf(record).questions, SET_QUESTIONS, "and this one reads its questions as they were kept");
		if (resume) continue;
		// The person's one answer binds as any free-text answer does, and the next run reads all of it.
		const { text } = setAnswerOf(questionRequestOf(record).questions, [{ key: "limit", choice: "per-key" }, { key: "old-keys", choice: "keep" }, { key: "start", words: "After the release" }]);
		d.clock.set(AT + 60_000);
		const reply = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: `@pi ${text}` } } };
		const answered = await runJob(reply, d.deps({ queuedAt: AT + 60_000 }));
		assert.equal(answered.reason, "question-answered");
		assert.equal(d.enqueued.length, 1, "one answer, one run");
		const { jobId, fields } = d.enqueued[0];
		d.setExit({ reason: null, file: null });
		await runJob(fields, d.deps({ queueJobId: jobId }));
		assert.deepEqual([d.seen().questionInput.text, d.seen().trigger.comment.body], [questionSetText(SET_QUESTIONS), text]);
	}
});

test("a comment whose automation is switched off starts nothing beside an open To do, and its reply says that the To do is still open (#1359, #1470)", { skip }, async () => {
	for (const type of ["issue", "pull_request"]) for (const resume of [false, true]) {
		const d = await deployment();
		const target = { type, number: 7, title: "t", body: "b" };
		const asking = { ...TODO_ASK.ask, request: undefined };
		const asked = await runJob(review(d.repo, { target, ...(resume && { resume }) }), d.deps({ queueJobId: "gh-asked", prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: { ask: asking, withdraw: [] } }) }));
		assert.equal((await d.store.read(asked.question.id)).record.state, "open");
		assert.deepEqual(comments(d.calls), [QUESTION_OPEN_TODO_COMMENT]);
		d.calls.length = 0;
		d.clock.set(AT + 60_000);
		// What the receiver makes of a comment with the phrase while its automation is off, and the mark of a To do is no park (session-store.test.mjs).
		const said = (deliveryId, body) => ({ kind: "github", repo: d.repo, target, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, resume: true, parkedReply: true, trigger: { event: "issue_comment", action: "created", deliveryId, sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body } } });
		const off = () => d.deps({ queuedAt: AT + 60_000, isParked: () => false, resolvePullRequestHead: async () => ({ headRef: "pi/issue-7", headRepo: d.repo }) });
		for (const [i, body] of ["@pi they are in", "@pi /approve"].entries()) {
			const out = await runJob(said(`c-${i}`, body), off());
			assert.deepEqual([out.reason, out.budgetReserved, comments(d.calls)], ["automation-off", false, [AUTOMATION_OFF_TODO_COMMENT]], `${type} ${resume} ${body}`);
			assert.equal(d.calls.some(([name]) => ["prepare", "container", "label"].includes(name)), false);
			d.calls.length = 0;
		}
		assert.equal((await d.store.read(asked.question.id)).record.state, "open");
		assert.deepEqual(d.enqueued, []);
		// Reported, the item has none open, and the reply is the plain one.
		const report = { kind: "github", repo: d.repo, target, flow: "review", questionAnswer: { id: asked.question.id, generation: 1 }, todoReport: { outcome: "done", reference: "AB-1234" }, console: { by: "rob" }, trigger: { event: "issue_comment", action: "created", deliveryId: `console-${type}-${resume}`, sender: { id: null }, comment: { body: "x" } } };
		assert.equal((await runJob(report, d.deps({ queueJobId: `gh-console-${type}-${resume}` }))).reason, "question-answered");
		d.calls.length = 0;
		assert.equal((await runJob(said("c-9", "@pi and now?"), off())).reason, "automation-off");
		assert.deepEqual(comments(d.calls), [REFUSAL_COMMENTS["automation-off"]]);
	}
	assert.ok(AUTOMATION_OFF_TODO_COMMENT.startsWith(REFUSAL_COMMENTS["automation-off"]));
	assert.equal(isOwnComment(AUTOMATION_OFF_TODO_COMMENT), true, "and a council knows it for pi-dispatch's own");
});

test("issue #1470: a To do whose record cannot be saved is said in resume mode too, since nothing on the forge reports one", { skip }, async () => {
	const d = await deployment();
	const broken = makeQuestionRuntime({ store: { ...d.store, publish: async () => ({ error: "ECONNRESET" }) }, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
	const out = await runJob(review(d.repo, { resume: true }), d.deps({ questionRuntime: broken, prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: { ask: { ...TODO_ASK.ask, request: undefined }, withdraw: [] } }) }));
	assert.deepEqual([out.outcome, out.reason, comments(d.calls)], ["policy", "question-state-unavailable", [QUESTION_COMMENTS["question-state-unavailable"]]]);
});

test("issue #1470: a report is taken with no spend, the item reads who reported it and none of what they wrote, and the run goes on with all of it", { skip }, async () => {
	const d = await deployment();
	const asked = await runJob(review(d.repo, { resume: true }), d.deps({ queueJobId: "gh-todo-1", prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: { ask: { ...TODO_ASK.ask, request: undefined }, withdraw: [] } }) }));
	// A comment with the phrase goes on with the saved conversation, as it would have: it reports nothing and answers nothing.
	d.calls.length = 0;
	const comment = review(d.repo, { resume: true, trigger: { event: "issue_comment", action: "created", deliveryId: "c-9", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi they are in" } } });
	const told = [];
	await runJob(comment, d.deps({ queueJobId: "gh-comment", councilRuntime: { decided: async (args) => told.push(args) }, prepareWorkspace: resumePrepare({ runId: "gh-todo-1", at: AT, todo: true }), runContainer: resumeContainer({ file: null, reason: null, resumed: true }) }));
	assert.equal((await d.store.read(asked.question.id)).record.state, "open");
	assert.equal(d.calls.some(([name]) => name === "touch"), false, "and is counted as no answer");
	assert.deepEqual(told, []);
	// The report, from the console.
	d.calls.length = 0;
	const answer = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "", body: "" }, flow: "review", questionAnswer: { id: asked.question.id, generation: 1 }, todoReport: { outcome: "done", reference: "AB-1234", note: "Left at the back door." }, console: { by: "rob" }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-7", sender: { id: null }, comment: { body: "Done." } } };
	const done = await runJob(answer, d.deps({ queueJobId: "gh-console-7" }));
	assert.deepEqual([done.outcome, done.reason, done.budgetReserved], ["completed", "question-answered", false]);
	assert.equal(d.calls.some(([name]) => ["mint", "prepare", "container"].includes(name)), false, "no container and no spend");
	assert.deepEqual(d.calls.filter(([name]) => name === "touch"), [["touch", "question-answer", "gh-todo-1"]], "counted once, on the run that asked");
	const said = comments(d.calls);
	assert.deepEqual(said, ["Reported done by rob, from the operator console. What they reported with it goes to pi and is not shown here."]);
	assert.equal(JSON.stringify([said, done]).includes("AB-1234") || JSON.stringify([said, done]).includes("back door"), false, "nor does the run record hold it");
	const { jobId, fields } = d.enqueued[0];
	assert.equal(fields.resume, true, "the asking trigger's run, on its saved conversation");
	d.calls.length = 0;
	await runJob(fields, d.deps({ queueJobId: jobId, prepareWorkspace: resumePrepare({ runId: "gh-todo-1", at: AT, todo: true }), runContainer: async ({ job }) => { d.ran = job; return { code: 0, aborted: false, exitAuth: "verified", exitReason: null, session: { resumed: true } }; } }));
	assert.equal(d.ran.trigger.comment.body, "Done.\nReference: AB-1234\nNote: Left at the back door.");
	assert.deepEqual(d.ran.questionInput.report, { outcome: "done", reference: "AB-1234", note: "Left at the back door." });
	assert.equal(d.calls.some(([name]) => name === "touch"), false);
	assert.equal((await d.store.read(asked.question.id)).record.state, "claimed");
});

// ---- between an answer and its container (issue #1470, the review's 1, 2, 3 and 10), for a To do and for an ordinary question ----
const TODO_FILE = { ask: { ...TODO_ASK.ask, request: undefined }, withdraw: [] };
const textAsk = { ask: { key: "bucket", cue: "input", options: "free-text", question: "Which bucket should the export use?" }, withdraw: [] };
const reportOf = (d, id, over = {}) => ({ kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "", body: "" }, flow: "review", questionAnswer: { id, generation: 1 }, todoReport: { outcome: "done", reference: "AB-1234" }, console: { by: "rob" }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-7", sender: { id: null }, comment: { body: "Done." } }, ...over });
const commentOf = (d, body) => ({ kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "", body: "" }, flow: "review", trigger: { event: "issue_comment", action: "created", deliveryId: "c-9", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body } } });
/** Ask in `kind`'s way, then answer it, with the next run in line: `{ d, id, jobId, fields }`. */
async function answeredAsk(kind) {
	const d = await deployment();
	const resume = kind === "todo in a saved conversation";
	const file = kind === "a question" ? textAsk : TODO_FILE;
	if (!resume) d.setExit({ reason: "awaiting-input", file });
	const asked = await runJob(review(d.repo, resume ? { resume: true } : {}), d.deps({ queueJobId: "gh-asked-1", ...(resume ? { prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file }) } : {}) }));
	const id = asked.question.id;
	d.clock.set(AT + 1000);
	const answered = await runJob(kind === "a question" ? commentOf(d, "@pi the staging one") : reportOf(d, id), d.deps({ queueJobId: "gh-answer-1" }));
	assert.equal(answered.reason, "question-answered", kind);
	const { jobId, fields } = d.enqueued.at(-1);
	d.calls.length = 0;
	return { d, id, jobId, fields, resume };
}
const KINDS = ["a question", "a todo", "todo in a saved conversation"];
const SETTINGS = { provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null };
/** The job as the worker picks it up, `index.mjs` around the processor: the one place that gives an answer back. */
async function pickUp({ d, jobId, fields, resume }, { options = {}, data = {}, attemptsMade = 0, signal = new AbortController().signal, ...over } = {}) {
	const { makeProcessor } = await import("../src/index.mjs");
	const records = [];
	const deps = d.deps({ queueJobId: jobId, log: () => {}, ...(resume ? { prepareWorkspace: resumePrepare() } : {}), ...over });
	const processor = makeProcessor({ redis: deps.redis, now: d.clock.now, cancelJob: () => {}, stopContainer: async () => {}, getSettings: () => SETTINGS, recordRun: (_job, result) => records.push(result), timeoutMs: 100_000, ...options, deps });
	const job = { id: jobId, name: "github", attemptsMade, opts: { attempts: 2 }, timestamp: d.clock.now(), data: { ...fields, ...data }, moveToDelayed: async () => {} };
	return processor(job, "lock", signal);
}
const noContainer = async () => { throw new Error("no container"); };

test("issue #1501: a console answer binds at once through the real pickup on a deployment whose default model is on a subscription, and its run is queued", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "merge", cue: "owner-decision", options: "approve-decline", question: "Merge this pull request?" }, withdraw: [] } });
	const asked = await runJob(review(d.repo), d.deps({ queueJobId: "gh-asked-1501" }));
	const id = asked.question.id;
	d.clock.set(AT + 1000);
	d.calls.length = 0;
	const queued = d.enqueued.length;
	const answer = { kind: "github", repo: d.repo, target: { type: "pull_request", number: 1360, title: "", body: "" }, flow: "review", questionAnswer: { id, generation: 1 }, console: { by: "operator" }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-1501", sender: { id: null }, comment: { body: "/approve" } } };
	// The admission that refused every such answer: the answer job names no model, so it took the deployment's, on a plan.
	const subscriptionRuntime = { check: async () => ({ ok: false, managed: true, reason: "auth-route-unbounded" }), inspectPolicy: async () => ({ ok: true, managed: true, bindings: {}, classes: {} }) };
	const out = await pickUp({ d, jobId: "gh-console-1501", fields: answer, resume: false }, { subscriptionRuntime });
	assert.equal(out.outcome, "completed");
	assert.equal(out.reason, "question-answered");
	const { record } = await d.store.read(id);
	assert.deepEqual([record.state, record.generation], ["answered", 1]);
	assert.equal(d.enqueued.length, queued + 1, "the run the answer starts is queued");
	assert.ok(!comments(d.calls).some((text) => text.startsWith("Refused")), "nothing refused it on the item");
	assert.ok(comments(d.calls).includes(QUESTION_COMMENTS["question-answered"]));
});

test("issue #1470: a run refused before its container gives the answer back, whatever refused it and wherever, and the item hears that too", { skip }, async () => {
	const full = { async incr() { return 5; }, async incrby() { return 5; } };
	const gates = {
		// Above the processor, where no refusal gave it back: the sweep then queued the same finished job again, for ever.
		"settings that do not load": () => ({ options: { getSettings: () => ({ ...SETTINGS, invalid: true }) } }),
		"a model pool that changed": () => ({ data: { modelSelection: { strategy: "random", candidates: ["anthropic/a", "openai/b"] } }, checkModelSelectionPolicy: async () => ({ refused: "model-selection-policy-changed" }) }),
		// And in it.
		"the day's run cap": ({ d }) => ({ options: { getSettings: () => ({ ...SETTINGS, dailyCap: 1 }) }, caps: { day: 1, week: null, month: null }, redis: { ...d.deps().redis, ...full } }),
		"a pending approval": () => ({ data: { gates: ["deploy"], resume: true }, approvalRuntime: { before: async () => ({ refused: "approval-pending" }), finish: async () => ({ ok: true }) } }),
		// Issue #1571: a comment is what an answer comes with, and another run of the item asked for the approval.
		"another run's change that waits": () => ({ data: { gates: ["protected-change"], resume: true }, approvalRuntime: { before: async () => ({ refused: "approval-request-unbound" }), finish: async () => ({ ok: true }) } }),
		"an image that is gone": () => ({ imagePreflight: async () => ({ missing: "job:2" }) }),
	};
	for (const kind of KINDS) {
		for (const [what, over] of Object.entries(gates)) {
			const w = await answeredAsk(kind);
			const { d, id, jobId } = w;
			const out = await pickUp(w, { runContainer: noContainer, ...over(w) });
			assert.equal(out.outcome, "policy", `${kind}, ${what}`);
			const { record } = await d.store.read(id);
			assert.deepEqual([record.state, record.returned?.reason, record.generation], ["open", out.reason, 1], `${kind}, ${what}`);
			if (kind !== "a question") assert.deepEqual(record.returned.report, { outcome: "done", reference: "AB-1234" });
			// An older build would queue the next answer under the refused run's id, which the queue still holds: to it the record is newer.
			assert.equal(record.version, 3, "an ordinary question's too");
			assert.deepEqual(exposedQuestion(JSON.stringify(record), 2), { newer: true, id }, "and a build that reads version 2 changes nothing in it");
			const said = comments(d.calls);
			assert.equal(said.filter((text) => [QUESTION_GIVEN_BACK_COMMENT, TODO_GIVEN_BACK_COMMENT].includes(text)).length, 1, `${kind}, ${what}`);
			assert.equal(said.at(-1), kind === "a question" ? QUESTION_GIVEN_BACK_COMMENT : TODO_GIVEN_BACK_COMMENT, `${kind}, ${what}`);
			assert.ok(said.length >= 2, "after the refusal's own words");
			// The sweep has nothing of it to queue again, and it can be answered again, by a run of its own.
			const queued = d.enqueued.length;
			d.clock.set(AT + 31 * 60_000);
			await d.runtime.sweep();
			assert.equal(d.enqueued.length, queued, `${kind}, ${what}`);
			const again = await runJob(kind === "a question" ? commentOf(d, "@pi the other one") : reportOf(d, id, { trigger: { ...reportOf(d, id).trigger, deliveryId: "console-8" } }), d.deps({ queueJobId: "gh-answer-2", queuedAt: d.clock.now() }));
			assert.equal(again.reason, "question-answered", `${kind}, ${what}`);
			assert.equal(d.enqueued.at(-1).jobId, `${jobId}-1`);
		}
	}
	// Cancelled after a worker took it and before its container: nobody's answer is lost for it.
	const cancelled = await answeredAsk("a todo");
	const stop = new AbortController();
	const stopped = await pickUp(cancelled, { signal: stop.signal, runContainer: async () => ({ code: 137, aborted: true, started: false }), imagePreflight: async () => { stop.abort("operator-cancel"); return { ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions"] }; } });
	assert.deepEqual([stopped.outcome, stopped.reason, (await cancelled.d.store.read(cancelled.id)).record.state], ["policy", "operator-cancel", "open"]);
	// One stopped once its container was asked for may have run, so its answer was used.
	const late = await answeredAsk("a todo");
	const during = new AbortController();
	await pickUp(late, { signal: during.signal, runContainer: async () => { during.abort("operator-cancel"); return { code: 137, aborted: true, clientKilled: true, started: false }; } });
	assert.equal((await late.d.store.read(late.id)).record.state, "claimed");
});

test("issue #1470: a store that fails at the give-back changes nothing of a run that is over: its result stands, nothing starts again, and the sweep gives back what no container used", { skip }, async () => {
	const { JOB_FIELD, queueKey } = await import("../src/bullmq-internals.mjs");
	const stop = new AbortController();
	const started = { imagePreflight: async () => { stop.abort("operator-cancel"); return { ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions"] }; } };
	for (const kind of KINDS) {
		for (const [what, over, reason, used] of [
			["a paid run that stopped at its cap", { runContainer: async () => ({ code: 2, aborted: false, exitAuth: "verified", exitReason: "cost-cap" }) }, "cost-cap", true],
			["a cancel before its container", { signal: stop.signal, ...started, runContainer: async () => ({ code: 137, aborted: true, started: false }) }, "operator-cancel", false],
			["a free refusal", { runContainer: noContainer, imagePreflight: async () => ({ missing: "job:2" }) }, "job-image-missing", false],
		]) {
			for (const fault of [async () => ({ error: "OOM" }), async () => { throw new Error("BUSY"); }]) {
				const w = await answeredAsk(kind);
				const { d, id, jobId } = w;
				const lines = [];
				const out = await pickUp(w, { ...over, questionRuntime: { ...d.runtime, giveBack: fault }, log: (event, fields) => lines.push([event, fields]) });
				assert.deepEqual([out.outcome, out.reason], ["policy", reason], `${kind}, ${what}: the result as it was, so no second attempt`);
				assert.ok(lines.some(([event, fields]) => event === "question_give_back_failed" && fields.jobId === jobId));
				const state = async () => (await d.store.read(id)).record;
				assert.equal((await state()).state, "claimed");
				// The queue then holds the job as over, with what this returned.
				const key = queueKey("pi-jobs", jobId);
				await redis.hset(key, JOB_FIELD.data, "{}", JOB_FIELD.result, JSON.stringify(out), JOB_FIELD.finished, String(AT));
				const said = comments(d.calls).length;
				d.clock.set(AT + 32 * 60_000);
				const swept = await d.runtime.sweep();
				assert.deepEqual([swept.returned, (await state()).state, (await state()).returned?.reason], used ? [0, "claimed", undefined] : [1, "open", reason], `${kind}, ${what}`);
				assert.deepEqual(d.swept.slice(), used ? [] : [kind === "a question" ? QUESTION_GIVEN_BACK_COMMENT : TODO_GIVEN_BACK_COMMENT], "and its item hears it");
				assert.equal(comments(d.calls).length, said);
				await redis.del(key);
			}
		}
	}
});

test("issue #1470: a container that never started uses no answer: both attempts, or one and then a free refusal; one that ran before does", { skip }, async () => {
	const never = { "exit 125": { neverStartedExits: () => [125, 126, 127], runContainer: async () => ({ code: 125, aborted: false }) }, "a runtime that is gone": { runContainer: async () => { throw new InfraRetry("docker: daemon gone", { reason: "container-never-started" }); } } };
	const gone = { imagePreflight: async () => ({ missing: "job:2" }) };
	for (const kind of KINDS) {
		for (const [what, over] of Object.entries(never)) {
			const w = await answeredAsk(kind);
			const { d, id, jobId, fields } = w;
			const state = async () => (await d.store.read(id)).record;
			for (const attemptsMade of [0, 1]) {
				await assert.rejects(pickUp(w, { ...over, attemptsMade }), (error) => error.reason === "container-never-started", `${kind}, ${what}`);
				assert.deepEqual([(await state()).state, (await state()).answer.startedAt], ["claimed", undefined], `${kind}, ${what}: the start that was none is gone`);
			}
			// Out of attempts: the worker's final-failure listener.
			await d.runtime.failed(fields, jobId);
			assert.deepEqual([(await state()).state, (await state()).returned.reason], ["open", "container-never-started"], `${kind}, ${what}`);
		}
		const once = await answeredAsk(kind);
		await assert.rejects(pickUp(once, never["exit 125"]));
		await pickUp(once, { ...gone, attemptsMade: 1 });
		assert.equal((await once.d.store.read(once.id)).record.state, "open", `${kind}: refused for free on the second`);
		// The first attempt's container ran and failed, so the answer was used, whatever the second one met.
		const ran = await answeredAsk(kind);
		await assert.rejects(pickUp(ran, { runContainer: async () => ({ code: 1, aborted: false, exitAuth: "verified" }) }));
		await assert.rejects(pickUp(ran, { ...never["exit 125"], attemptsMade: 1 }));
		await ran.d.runtime.failed(ran.fields, ran.jobId);
		const { record } = await ran.d.store.read(ran.id);
		assert.deepEqual([record.state, Number.isSafeInteger(record.answer.startedAt)], ["claimed", true], kind);
	}
});

test("issue #1857: a run that crashed with an answer is tried again with it, whatever was asked behind it meanwhile, and only its end opens that", { skip }, async () => {
	const w = await answeredAsk("a question");
	const { version: _v, ...had } = (await w.d.store.read(w.id)).record;
	const behind = await w.d.store.publish({ kind: had.kind, repo: had.repo, target: had.target, flow: had.flow, key: had.key, cue: had.cue, options: "free-text", mode: "fresh", text: "And the old exports?", runId: "run-behind", at: had.answer.at + 2, startedAt: had.answer.at + 1, continueJob: had.continueJob });
	assert.equal(behind.role, "next");
	let runs = 0;
	const ends = (code) => ({ runContainer: async () => (runs++, { code, aborted: false, exitAuth: "verified" }) });
	await pickUp(w, ends(1)).catch((error) => assert.ok(error instanceof InfraRetry, String(error)));
	assert.deepEqual([runs, (await w.d.store.read(w.id)).record.state], [1, "claimed"]);
	assert.equal((await pickUp(w, { ...ends(0), attemptsMade: 1 })).outcome, "completed", "the second attempt goes on with the answer");
	assert.equal(runs, 2);
	await w.d.runtime.over(w.fields, w.jobId);
	assert.equal((await w.d.store.read(w.id)).record.text, "And the old exports?");
});

test("issue #1470: an answer's run that started keeps the answer, whatever came of it, and one whose start cannot be written down does not start", { skip }, async () => {
	for (const kind of KINDS) {
		const { d, id, jobId, fields, resume } = await answeredAsk(kind);
		const stopped = async ({ prepared }) => { assert.ok(prepared); assert.ok((await d.store.read(id)).record.answer.startedAt, "written before it starts"); return { code: 2, aborted: false, exitAuth: "verified", exitReason: "cost-cap" }; };
		const out = await runJob(fields, d.deps({ queueJobId: jobId, ...(resume ? { prepareWorkspace: resumePrepare() } : {}), runContainer: stopped }));
		assert.deepEqual([out.outcome, (await d.store.read(id)).record.state], ["policy", "claimed"], kind);
		assert.equal(comments(d.calls).some((text) => [QUESTION_GIVEN_BACK_COMMENT, TODO_GIVEN_BACK_COMMENT].includes(text)), false);
		const other = await answeredAsk(kind);
		const deaf = { ...other.d.runtime, started: async () => ({ ok: false }) };
		await assert.rejects(runJob(other.fields, other.d.deps({ queueJobId: other.jobId, questionRuntime: deaf, ...(other.resume ? { prepareWorkspace: resumePrepare() } : {}), runContainer: async () => { throw new Error("it started"); } })), (error) => error instanceof InfraRetry && error.reason === "container-never-started" && /could not be written down/.test(error.message));
	}
});

test("issue #1470: the recovery of an answer's run goes on with the answer", { skip }, async () => {
	for (const kind of KINDS) {
		const { d, id, jobId, fields } = await answeredAsk(kind);
		// The first attempt claims and starts, then its worker dies.
		const first = (await d.runtime.before({ ...fields, id: jobId }, {})).continuation;
		await d.runtime.started({ record: first.record, jobId: first.jobId });
		const before = await d.runtime.before({ ...fields, recoveryOf: jobId, recovery: 1, id: `${jobId}.r1` }, {});
		assert.equal(before.continuation?.jobId, jobId, kind);
		assert.equal(before.continuation.question.key, (await d.store.read(id)).record.key);
	}
});

test("issue #1470: a conversation that could not be saved is said, and its question is asked as one without a conversation", { skip }, async () => {
	for (const [kind, file, open] of [["a question", textAsk, QUESTION_OPEN_COMMENT], ["a todo", TODO_FILE, QUESTION_OPEN_TODO_COMMENT]]) {
		for (const reason of ["too-large", "locked", "promote-failed"]) {
			const d = await deployment();
			const out = await runJob(review(d.repo, { resume: true }), d.deps({ queueJobId: "gh-asked-1", promoteSession: () => ({ promoted: false, reason }), prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file }) }));
			assert.deepEqual([out.outcome, out.reason, out.question?.mode], ["completed", undefined, "fresh"], `${kind}, ${reason}`);
			assert.deepEqual(comments(d.calls), [`${open} ${QUESTION_UNSAVED_COMMENT}`], kind);
			assert.equal(d.calls.some(([name, on]) => name === "label" && on === true) || d.calls.some(([name]) => name === "take-held"), false, "no reply is routed to a conversation that is not there");
			const { record } = await d.store.read(out.question.id);
			assert.deepEqual([record.state, record.mode, record.asker.unsaved, record.sessionUntil, record.continueJob.resume], ["open", "fresh", true, undefined, true]);
			// Its answer starts the trigger's next run, with the question and the answer as its input.
			d.clock.set(AT + 1000);
			await runJob(kind === "a question" ? commentOf(d, "@pi the staging one") : reportOf(d, out.question.id), d.deps({ queueJobId: "gh-answer-1" }));
			const went = await d.runtime.before({ ...d.enqueued[0].fields, id: d.enqueued[0].jobId }, {});
			assert.equal(went.continuation.question.text, file.ask.question, kind);
		}
	}
	// One whose runner handed over no text has nothing to go on from: it parks as it did.
	const d = await deployment();
	const out = await runJob(review(d.repo, { resume: true }), d.deps({ promoteSession: () => ({ promoted: false, reason: "locked" }), prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: { ask: { ...textAsk.ask, question: undefined }, withdraw: [] } }) }));
	assert.deepEqual([out.reason, out.question], ["awaiting-input", undefined]);
});

test("issue #1470: two people report: the second's run says so and the item hears nothing, where nobody replied", { skip }, async () => {
	const { d, id } = await answeredAsk("a todo");
	const second = await runJob(reportOf(d, id, { console: { by: "ada" } }), d.deps({ queueJobId: "gh-console-8" }));
	assert.deepEqual([second.reason, comments(d.calls)], ["question-already-answered", []]);
	// A report that waits for another job of the item is put back: no attempt, no comment, no record.
	const w = await deployment();
	const busy = { before: async () => ({ busy: true }) };
	await assert.rejects(runJob(reportOf(w, id), w.deps({ questionRuntime: busy })), (error) => error.itemBusyHold === true && error.budgetReserved === false);
	assert.deepEqual(w.calls, []);
});

test("issue #1567: the run queued for an answer that was lost ends with nothing to say: the question that opened again said why on the item", { skip }, async () => {
	const { d, id } = await answeredAsk("a todo");
	const { record } = await d.store.read(id);
	const out = await runJob(reportOf(d, id), d.deps({ questionRuntime: { before: async () => ({ reopened: true, record }) } }));
	assert.deepEqual([out.outcome, out.reason, out.budgetReserved, out.itemTold, comments(d.calls)], ["policy", "question-superseded", false, true, []]);
});

test("issue #1470: how long the conversation is kept reaches the To do, as the session store says it", { skip }, async () => {
	const d = await deployment();
	const out = await runJob(review(d.repo, { resume: true }), d.deps({ promoteSession: () => ({ promoted: true, keptUntil: AT + 3 * 86_400_000 }), prepareWorkspace: resumePrepare(), runContainer: resumeContainer({ file: TODO_FILE }) }));
	assert.equal((await d.store.read(out.question.id)).record.sessionUntil, AT + 3 * 86_400_000);
});

test("issue #1568: the run that takes an answer finds its question settled, in either mode, and so does every later run of the item, of any flow", { skip }, async () => {
	for (const resume of [false, true]) {
		const d = await deployment();
		const settled = makeSettled({ store: makeWorkStore({ redis: await client(), now: d.clock.now, prefix: `${PREFIX}${randomBytes(4).toString("hex")}:` }) });
		const read = [];
		const preparing = (session) => async (_job, _token, { settledFor }) => {
			const jobDir = tempDir("processor-settled-");
			mkdirSync(join(jobDir, "session"), { recursive: true });
			const at = { key: "sess-1", hostDir: join(jobDir, "session"), resume: false, ...session };
			read.push(await settledFor(at));
			return { workspace: join(jobDir, "workspace"), jobDir, ...(resume ? { session: at } : { live: at }) };
		};
		const container = (file) => async ({ prepared }) => {
			const text = file === null ? null : questionFileText(file);
			if (text !== null) writeFileSync(join((prepared.session ?? prepared.live).hostDir, "question.json"), text);
			return { code: 0, aborted: false, exitAuth: "verified", exitReason: text === null ? null : "awaiting-input", session: { resumed: text === null }, ...(text === null ? {} : { askDigest: askDigestOf(text) }) };
		};
		const asked = await runJob(review(d.repo, { resume }), d.deps({ settled, queueJobId: "gh-asked", prepareWorkspace: preparing(), runContainer: container(textAsk) }));
		assert.deepEqual(read.pop(), { settled: [], own: null }, "nothing is settled when it asks");
		d.clock.set(AT + 60_000);
		const reply = review(d.repo, { resume, flow: resume ? "review" : "fix", trigger: { event: "issue_comment", action: "created", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi the archive one" } } });
		let replied = d.deps({ settled, queueJobId: "gh-reply", queuedAt: AT + 60_000, prepareWorkspace: preparing({ resume: true, parkedSource: { runId: "gh-asked", at: AT } }), runContainer: container(null) });
		if (!resume) {
			assert.equal((await runJob(reply, replied)).reason, "question-answered");
			assert.equal(read.length, 0, "an answer prepares nothing, so it settles nothing yet");
			replied = d.deps({ settled, queueJobId: d.enqueued[0].jobId, prepareWorkspace: preparing(), runContainer: container(null) });
		}
		await runJob(resume ? reply : d.enqueued[0].fields, replied);
		const { id } = asked.question;
		const entry = { id: `${id.slice(0, 16)}-1`, flow: "review", key: "bucket", question: "Which bucket should the export use?", answer: "the archive one", at: AT + 60_000, by: "forge" };
		assert.deepEqual(read.pop(), { settled: [entry], own: { id, generation: 1 } }, `resume ${resume}: the run that goes on with it`);
		// A person's label a week later, another flow: a new run that knows nothing else.
		d.clock.set(AT + 7 * 86_400_000);
		await runJob(review(d.repo, { flow: "build" }), d.deps({ settled, queueJobId: "gh-later", prepareWorkspace: preparing(), runContainer: container(null) }));
		assert.deepEqual(read.pop(), { settled: [entry], own: null });
		// A question that cannot be read settles nothing and stops nothing.
		const deaf = makeQuestionRuntime({ store: { ...d.store, openOnItem: async () => { throw new Error("down"); } }, now: d.clock.now, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
		assert.deepEqual(await deaf.settles({ job: reply, session: { resume: true, parkedSource: { runId: "gh-asked" } } }), { own: null, entries: [] });
		// A comment that goes on with a To do's saved conversation reports nothing, so it settles nothing.
		assert.deepEqual(await d.runtime.settles({ job: reply, session: { resume: true, parkedSource: { runId: "gh-asked", todo: true } } }), { own: null, entries: [] });
	}
});

test("issue #1568: a local job and a job on no item read what their project keeps and no task's answers, an answer's draft reads neither", { skip }, async () => {
	const d = await deployment();
	const options = [];
	const prepareWorkspace = async (_job, _token, given) => { options.push(given); return { workspace: "/w", jobDir: tempDir("processor-settled-"), live: { hostDir: tempDir("processor-settled-") } }; };
	const asked = [];
	const settled = { forRun: async ({ item, scope, answered }) => { asked.push([item, scope.folder ?? scope.repo, answered]); return []; } };
	for (const job of [review(d.repo, { target: null }), { ...review(d.repo), kind: "local", folder: "/srv/app" }]) {
		await runJob(job, d.deps({ settled, prepareWorkspace })).catch(() => {});
		assert.deepEqual(await options.pop()?.settledFor?.(null), { settled: [], own: null });
	}
	assert.deepEqual(asked, [[null, d.repo, []], [null, "/srv/app", []]]);
	await runJob(review(d.repo), d.deps({ prepareWorkspace }));
	await runJob(review(d.repo, { answerDraft: { sourceRunId: "gh-1" } }), d.deps({ settled, prepareWorkspace })).catch(() => {});
	for (const given of options) assert.equal("settledFor" in given, false);
	assert.equal(asked.length, 2);
});

test("issue #1568: the first run on an issue writes down when it is done, once, for every later run; the issue's own list goes before it, and a run that cannot be believed writes nothing", { skip }, async () => {
	const d = await deployment();
	const store = makeWorkStore({ redis: await client(), now: d.clock.now, prefix: `${PREFIX}${randomBytes(4).toString("hex")}:` });
	const logged = [];
	const finishLines = makeFinishLines({ store, now: d.clock.now });
	const given = [];
	let n = 0;
	const go = async (over, { wrote = null, digest = null, code = 0 } = {}) => {
		await runJob(review(d.repo, { flow: "build", target: { type: "issue", number: 7, title: "t", body: "Exports time out." }, ...over }), d.deps({
			finishLines, queueJobId: `gh-run-${++n}`, log: (event, fields) => logged.push([event, fields?.reason]),
			prepareWorkspace: async (_job, _token, { finishFor }) => {
				const jobDir = tempDir("processor-finish-");
				mkdirSync(join(jobDir, "session"), { recursive: true });
				const got = await finishFor();
				given.push(got);
				return { workspace: join(jobDir, "workspace"), jobDir, live: { hostDir: join(jobDir, "session") }, ...(got.ask ? { doneMeansAsked: true } : {}) };
			},
			runContainer: async ({ prepared }) => {
				const text = wrote === null ? null : `${JSON.stringify({ v: 1, lines: wrote })}\n`;
				if (text !== null) writeFileSync(join(prepared.live.hostDir, "done-means.json"), text);
				return { code, aborted: false, exitAuth: "verified", exitReason: null, ...(text === null ? {} : { doneMeansDigest: digest ?? createHash("sha256").update(text).digest("hex") }) };
			},
		})).catch(() => {});
		return given.at(-1);
	};
	const item = `github:${d.repo}#7`.toLowerCase();
	const stands = async () => (await store.finishLineOf(item)).finish;
	assert.deepEqual(await go({}, { wrote: ["x"], digest: "0".repeat(64) }), { lines: [], ask: true });
	assert.equal(await stands(), null, "a file its digest does not name");
	assert.ok(logged.some(([event, reason]) => event === "done_means_file_refused" && reason === "done-means-file-mismatch"));
	assert.deepEqual(await go({}, { wrote: ["A key gets 60 exports a minute"] }), { lines: [], ask: true });
	assert.deepEqual([(await stands()).by, (await stands()).lines], ["pi", ["A key gets 60 exports a minute"]]);
	assert.deepEqual(await go({}, { wrote: ["something easier"] }), { lines: ["A key gets 60 exports a minute"], ask: false });
	assert.deepEqual((await stands()).lines, ["A key gets 60 exports a minute"], "a later run changes nothing");
	assert.deepEqual(await go({ target: { type: "issue", number: 7, title: "t", body: "Exports time out.\n\n## Done when\n- The export ends" } }), { lines: ["The export ends"], ask: false });
	assert.equal((await stands()).by, "issue");
	// A command, one of several runs side by side and a pull request are asked for none.
	for (const over of [{ command: "audit" }, { replica: 1, replicas: 3 }, { target: { type: "pull_request", number: 9, title: "t", body: "## Done when\n- not an issue's" } }]) {
		const other = { ...over, target: over.target ?? { type: "issue", number: 8, title: "t", body: "Another." } };
		assert.deepEqual(await go(other), { lines: [], ask: false }, JSON.stringify(over).slice(0, 40));
	}
});

// Issue #1567 (DES-QUESTION-PAUSE), the processor over a wait: the real runtime, store and pause store, a container that waits, and a ledger that
// counts. What the wait does to the container, the slots and the clocks is question-pause.test.mjs's and run-container-pause.test.mjs's.
const USD = 1_000_000;
const ledger = () => {
	const kept = new Map();
	const add = (key, by) => (kept.set(key, (kept.get(key) ?? 0) + by), kept.get(key));
	return { kept, full: false, month: () => [...kept].filter(([key]) => key.startsWith("budget:usd")).reduce((sum, [, n]) => sum + n, 0), incr: async (k) => add(k, 1), decr: async (k) => add(k, -1), async incrby(k, n) { return add(k, n) + (this.full ? 100 * USD : 0); }, decrby: async (k, n) => add(k, -n), expire: async () => {}, get: async (k) => (k === tokenDayKey(new Date()) ? kept.get(k) ?? null : null), set: async () => "OK", eval: async (_s, _n, k, by) => [0, add(k, Number(by))] };
};
const spent = (cost, turns) => ({ turns, tokens: { input: 10, output: 5, total: 100 * turns, cost, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 }, usage: { v: 1, piAi: null, truncated: 0, models: [{ provider: "anthropic", model: "m", calls: turns, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 100 * turns, cost, unpriced: 0 }] } });

/** A deployment whose job waits: `during(w)` runs at each poll of the wait, `after` is what the thawed container ends with. */
async function waiting({ during = () => {}, after = { ...spent(0.5, 5), code: 0, exitLineCode: 0, exitReason: null }, why = null, asks = { ask: { key: "way", cue: "decision", options: "free-text", question: "Which way?" }, withdraw: [] }, may = { ok: true }, job: jobOver = {}, over = {}, policy, board = makePauseBoard() } = {}) {
	const entry = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true } };
	const w = await deployment({ policy: policy ?? (() => ({ ok: true, entry, index: 0 })) });
	const pauses = makeQuestionPauseStore({ redis: await client(), now: w.clock.now });
	const runId = `run-${randomBytes(4).toString("hex")}`;
	Object.assign(w, { pauses, runId, redis: ledger(), did: [], none: [], tokens: [], mcp: [], ran: [], after });
	const holds = { frozen() {}, running() {}, giveBack: async () => {}, take: async () => ({ ok: true }), asleep() {}, sharing: () => false, sharedKept: () => null, gone: () => true, leave: async () => {} };
	w.view = async () => pauses.read(w.id);
	w.job = { ...review(w.repo), maxCostMicros: 2 * USD, trigger: { deliveryId: "d", sender: { id: 7 }, matched: { index: 0, type: "label", label: "x" } }, ...jobOver };
	const deps = w.deps({
		redis: w.redis, queueJobId: runId, queueName: "q", dollarCaps: { day: null, week: null, month: 100 * USD },
		imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause"] }),
		questionPauses: { store: pauses },
		questionPause: {
			why, mayStart: async () => may, tip: async () => ({ branch: "main", sha: "a" }), moved: async () => ({ commits: 4, sha: "b" }), keepFiles: async () => {},
			noPause: async (question, reason) => void w.none.push([question.id, reason]),
			run: { holds, store: pauses, board, hours: 1, memMiB: 1, jobId: runId, queue: "q", runId, host: "h", startedAt: "s", signal: new AbortController().signal, now: w.clock.now, sleep: async (ms) => {
				w.clock.set(w.clock.now() + ms);
				await during(w);
			} },
		},
		runContainer: ({ job, token, prepared, pausing, waking = null, mcpGrants = [] }) => {
			w.did.push(["start", job.maxCostMicros]);
			w.tokens.push(token);
			w.mcp.push(mcpGrants.map((grant) => grant.token));
			w.ran.push(job);
			if (waking !== null) pausing.onAnswered(waking.wait);
			if (waking !== null) return Promise.resolve({ aborted: false, exitAuth: "verified", ...w.after });
			const text = questionFileText(asks);
			writeFileSync(join(prepared.live.hostDir, "question.json"), text);
			const facts = { ...spent(0.2, 2), code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) };
			if (!pausing) return Promise.resolve(facts);
			return new Promise((resolve) => pausing.onWaiting({ wait: "a".repeat(32), facts }, {
				freeze: async () => (w.did.push(["freeze", w.redis.month()]), true),
				thaw: async ({ text: told, settled, last }) => {
					if (!(await last())) return "failed";
					w.did.push(["thaw", w.redis.month()]);
					pausing.onAnswered("a".repeat(32));
					Object.assign(w, { told, settledTold: settled });
					resolve({ aborted: false, exitAuth: "verified", ...w.after });
					return null;
				},
				kill: async ({ asleep = false } = {}) => void (w.did.push(["kill"]), resolve({ ...facts, asleep })),
			}));
		},
		...over,
	});
	w.id = questionId({ ...w.job, key: "way" });
	w.go = () => runJob(w.job, deps);
	w.answer = (text = "go left") => w.runtime.before({ ...review(w.repo, { flow: "fix" }), id: `gh-c-${randomBytes(4).toString("hex")}`, trigger: { deliveryId: "c", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: `@pi ${text}` } } }, { queuedAt: w.clock.now() });
	return w;
}

test("issue #1567: a run that waits gives its unspent money back, reserves what is left before it goes on, and ends as one run with one record's money", { skip }, async () => {
	let paused;
	const w = await waiting({ during: async (at) => {
		if (paused !== undefined) return;
		paused = [at.redis.month(), (await at.view()).state, (await at.store.read(at.id)).record.state];
		await at.answer();
	} });
	const out = await w.go();
	assert.deepEqual(paused, [0.2 * USD, "paused", "open"], "while it waits only what it used is counted");
	assert.deepEqual(w.did, [["start", 2 * USD], ["freeze", 2 * USD], ["thaw", 2 * USD]], "nothing runs again before all of its cap is held");
	assert.equal(w.redis.month(), 0.5 * USD);
	assert.deepEqual([out.outcome, out.turns, out.dollars.settledMicros, out.dollars.reservedMicros], ["completed", 5, 0.5 * USD, 2 * USD]);
	assert.equal([...w.redis.kept].find(([key]) => /^budget:2026/.test(key))[1], 1, "a wake is no second job in the day's count");
	assert.match(w.told, /4 commits came in/);
	assert.match(w.told, /```text\ngo left\n```/);
	assert.equal(comments(w.calls).length, 1);
	assert.match(comments(w.calls)[0], /goes to this same run/);
	assert.equal((await w.store.read(w.id)).record.answer.continuation, w.runId);
	assert.equal((await w.runtime.before({ ...w.enqueued[0].fields, id: w.enqueued[0].jobId }, {})).refused, "question-superseded", "the queued run finds nothing to go on with");
});

test("issue #1311: a run that slept asks the relay again before its next container, and gives the answer back where it is away", { skip }, async () => {
	const sleeps = async (later) => {
		const board = makePauseBoard();
		const asked = [];
		const w = await waiting({ board, during: async (at) => {
			if ((await at.store.read(at.id)).record.state !== "open") return;
			board.wanted({ memMiB: 1 });
			if ((await at.view())?.state === "asleep") await at.answer();
		}, over: {
			modelRelay: async (job, held) => (asked.push(held), asked.length === 1 ? { relay: true, mode: "count" } : later),
			imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause", "modelRelay"] }),
		} });
		const out = await w.go();
		assert.deepEqual(asked[1], asked[0], "with the credentials it was asked with first");
		assert.deepEqual(Object.keys(asked[0]).toSorted(), ["mainCredential", "modelEndpoints", "secondaryCredential", "secrets", "subscriptionAuth"]);
		return [w, out, asked.length];
	};
	const [w, out, asked] = await sleeps({ relay: true, mode: "count" });
	assert.deepEqual([out.outcome, w.tokens.length, asked], ["completed", 2, 2]);
	for (const later of [{ wait: "down" }, { relay: false, why: "not-set-up" }]) {
		const [away, ended, times] = await sleeps(later);
		assert.deepEqual([away.tokens.length, times, ended.outcome, (await away.store.read(away.id)).record.state, away.redis.month()], [1, 2, "completed", "answered", 0.2 * USD], "no container that would hold the key, and the answer waits for its own run");
	}
});

test("issue #1361: at every moment a run's own account of the counter equals the counter, through a wait and a wake, or it says money is moving", { skip }, async () => {
	const follow = async (opts) => {
		let last = null;
		const seen = [];
		const w = await waiting({ ...opts, over: { valkeyTag: "0123456789abcdef", onDollarCounted: (counted) => {
			last = counted;
			if (counted.moving) return;
			// Compared after the run: what an observer throws is dropped on purpose.
			const sum = counted.parts.reduce((n, p) => n + (typeof p.in.month === "string" ? p.micros : 0), 0);
			seen.push([sum / USD, w.redis.month() / USD]);
		} } });
		for (const step of ["incrby", "decrby", "eval"]) {
			const real = w.redis[step];
			w.redis[step] = function (...args) {
				if (String(step === "eval" ? args[2] : args[0]).startsWith("budget:usd")) assert.equal(last?.moving, true, `${step} is announced before it is sent`);
				return real.apply(this, args);
			};
		}
		await w.go();
		assert.equal(last.moving, false);
		for (const [said, holds] of seen) assert.equal(said, holds, "what the run says it has in the counter is what is in it");
		return seen.map(([said]) => said);
	};
	assert.deepEqual(await follow({ during: async (at) => { if ((await at.store.read(at.id)).record.state === "open") await at.answer(); } }), [2, 0.2, 2, 0.5], "held, settled for the wait, held again, settled at its end");
	assert.deepEqual(await follow({}), [2, 0.2], "nobody answered");
	assert.deepEqual(await follow({ during: async (at) => {
		if ((await at.store.read(at.id)).record.state !== "open") return;
		at.redis.full = true;
		await at.answer();
	} }), [2, 0.2, 0.2], "an answer the window has no room for");
});

test("issue #1567: a day's token cap that was reached while it waited closes it before a dollar is reserved", { skip }, async () => {
	const w = await waiting({ over: { tokenCap: 1000 }, during: async (at) => {
		if ((await at.store.read(at.id)).record.state !== "open") return;
		at.redis.kept.set(tokenDayKey(new Date()), 1000);
		await at.answer();
	} });
	const out = await w.go();
	assert.deepEqual([out.outcome, w.did.map(([step]) => step), (await w.view()).why], ["completed", ["start", "freeze", "kill"], "budget"]);
	assert.equal(w.redis.month(), 0.2 * USD);
	assert.equal((await w.store.read(w.id)).record.state, "answered", "its answer is there for the queued run");
});

test("issue #1567: a run that slept past its token's hour goes on with a new one, and gives the answer back where none is to be had", { skip }, async () => {
	const expiring = { activityLimits: { idleMinutes: 30, stallMinutes: 0 }, tokenExpiresAt: async () => Date.now() + 3_600_000, imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause", "idleWatch", "credentialRefresh"] }) };
	const revoked = [];
	const revokeForgeToken = async (_job, token) => (revoked.push(token), { ok: true, status: 204 });
	const sleeps = async (refreshForgeToken) => {
		const board = makePauseBoard();
		revoked.length = 0;
		const w = await waiting({ over: { ...expiring, refreshForgeToken, revokeForgeToken }, board, during: async (at) => {
			// Issue #1311: while it waits, the token it held is dead, and no other was made.
			if (at.tokens.length === 1) assert.deepEqual(revoked, at.tokens);
			if ((await at.store.read(at.id)).record.state !== "open") return;
			board.wanted({ memMiB: 1 });
			if ((await at.view())?.state === "asleep") await at.answer();
		} });
		return [w, await w.go()];
	};
	const [w, out] = await sleeps(async () => ({ token: "ghs_after_sleep", expiresAt: Date.now() + 3_600_000 }));
	assert.equal(out.outcome, "completed");
	assert.equal(w.tokens.length, 2);
	assert.notEqual(w.tokens[0], "ghs_after_sleep");
	assert.equal(w.tokens[1], "ghs_after_sleep");
	assert.deepEqual([revoked, out.forgeTokenEnd], [w.tokens, "revoked"], "issue #1311: the new one ends with the job");
	const [down, ended] = await sleeps(async () => { throw new Error("the forge is down"); });
	assert.deepEqual([down.tokens.length, ended.outcome, (await down.store.read(down.id)).record.state, down.redis.month()], [1, "completed", "answered", 0.2 * USD], "no container, the money back, and the answer waits for its own run");
	assert.deepEqual([revoked, ended.forgeTokenEnd], [down.tokens, "revoked"], "issue #1311: revoked at the pause, and nothing left at the end");
});

test("issue #1264: a run that slept starts its next container with an MCP server's token as the host holds it then, and gives the answer back once nobody is signed in", { skip }, async () => {
	const sleeps = async (later) => {
		const board = makePauseBoard();
		const asked = [];
		const grant = (n) => ({ server: "notes", binding: "b", generation: n, expiresAt: Date.now() + 3_600_000, renewAt: Date.now() + 3_000_000, token: `notes-token-${n}` });
		const w = await waiting({ board, job: { mcp: ["notes"] }, policy: () => ({ ok: true, entry: { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, mcp: ["notes"] } }, index: 0 }), during: async (at) => {
			if ((await at.store.read(at.id)).record.state !== "open") return;
			board.wanted({ memMiB: 1 });
			if ((await at.view())?.state === "asleep") await at.answer();
		}, over: {
			activityLimits: { idleMinutes: 30, stallMinutes: 0 },
			imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause", "idleWatch", "credentialRefresh", "mcp", "mcpSignIn"] }),
			checkMcp: () => ({ ok: true, document: { version: 1, servers: {} }, signIn: ["notes"], signInHost: "h", signInFor: [{ server: "notes", binding: "b" }] }),
			takesMcpToken: () => true, keepsMcpSignIn: () => true,
			mcpGrants: async (names, { grants }) => (asked.push([names, grants[0].binding]), asked.length < 3 ? { ok: true, grants: [grant(1)] } : later(grant)),
		} });
		return [w, await w.go(), asked];
	};
	const [w, out, asked] = await sleeps((grant) => ({ ok: true, grants: [grant(7)] }));
	assert.deepEqual([out.outcome, w.mcp, asked], ["completed", [["notes-token-1"], ["notes-token-7"]], Array(3).fill([["notes"], "b"])]);
	const [gone, ended] = await sleeps(() => ({ refused: "mcp-sign-in-needed", name: "notes", why: "signed out" }));
	assert.deepEqual([gone.mcp.length, ended.outcome, (await gone.store.read(gone.id)).record.state, gone.redis.month()], [1, "completed", "answered", 0.2 * USD], "no container, the money back, and the answer waits for its own run, whose pickup says what is missing");
});

test("issue #1847: a run that slept goes on without an optional helper whose sign-in ended meanwhile, and records it", { skip }, async () => {
	const board = makePauseBoard();
	const helper = "openai/h", ended = [], logs = [];
	// Due for a renewal at once, and its plan has none to give.
	const lease = { provider: "openai", connectionId: "chatgpt-a", adapter: "openai-chatgpt", generation: 1, optional: true, deadlineAt: Date.now() + 60_000, expiresAt: Date.now() + 3_600_000, env: { OPENAI_API_KEY: "token.openai" } };
	const w = await waiting({ board, job: { models: ["anthropic/m", helper], auxiliaryModels: [helper] }, policy: () => ({ ok: true, entry: { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, models: ["anthropic/m", helper], auxiliaryModels: [helper] } }, index: 0 }), during: async (at) => {
		if ((await at.store.read(at.id)).record.state !== "open") return;
		board.wanted({ memMiB: 1 });
		if ((await at.view())?.state === "asleep") await at.answer();
	}, over: {
		activityLimits: { idleMinutes: 30, stallMinutes: 0 },
		imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause", "idleWatch", "credentialRefresh", "subscriptionAuth", "modelPolicy", "costCap"] }),
		subscriptionAuthRequired: async () => true, subscriptionProviders: async () => ["openai"], prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [lease] }), validateSubscriptionAuth: async () => true,
		extendSubscriptionAuth: async () => null, noteHelperEnded: (provider) => ended.push(provider), log: (event, fields) => logs.push([event, fields?.provider]),
	} });
	const out = await w.go();
	assert.equal(out.outcome, "completed", JSON.stringify(out));
	assert.deepEqual(w.ran.map((job) => [job.models, job.auxiliaryModels ?? []]), [[["anthropic/m", helper], [helper]], [["anthropic/m"], []]]);
	assert.deepEqual([ended, logs.filter(([event]) => event === "helper_login_ended")], [["openai"], [["helper_login_ended", "openai"]]]);
});

test("issue #1567: a wait that ends without an answer is the run that ended on its question: settled once, one comment, the question open, and the answer starts a new run", { skip }, async () => {
	const w = await waiting();
	const out = await w.go();
	assert.deepEqual([out.outcome, out.turns, out.dollars.settledMicros, w.redis.month()], ["completed", 2, 0.2 * USD, 0.2 * USD]);
	assert.deepEqual(out.question, { id: w.id, generation: 1, role: "ask", mode: "fresh", cue: "decision" });
	assert.equal(comments(w.calls).length, 1);
	assert.deepEqual([(await w.store.read(w.id)).record.state, (await w.view()).why], ["open", "time"]);
	await w.answer();
	assert.equal((await w.runtime.before({ ...w.enqueued[0].fields, id: w.enqueued[0].jobId }, {})).continuation.commentBody, "go left");
});

test("issue #1567: an answer whose run has no money left, or whose budget is gone, starts the queued run, and what was held goes back", { skip }, async () => {
	const full = await waiting({ during: async (at) => {
		if ((await at.store.read(at.id)).record.state !== "open") return;
		at.redis.full = true;
		await at.answer();
	} });
	await full.go();
	assert.deepEqual([full.did.at(-1)[0], (await full.view()).why, full.redis.month()], ["kill", "budget", 0.2 * USD]);
	assert.equal((await full.store.read(full.id)).record.state, "answered");
	const spentAll = await waiting({ during: (at) => at.answer(), job: { maxCostMicros: 0.2 * USD } });
	const out = await spentAll.go();
	assert.deepEqual([(await spentAll.view()).why, out.dollars.settledMicros, spentAll.redis.month()], ["budget", 0.2 * USD, 0.2 * USD], "never a second cap for one run");
});

test("issue #1567: an answer to a run whose automation was edited, and one its queued run took first, leave it closed and settled once", { skip }, async () => {
	const edited = await waiting({ during: (at) => at.answer(), may: { why: "settings" } });
	await edited.go();
	assert.deepEqual([(await edited.view()).why, (await edited.store.read(edited.id)).record.state, edited.redis.month()], ["settings", "answered", 0.2 * USD]);
	const raced = await waiting({ during: async (at) => {
		if (at.enqueued.length > 0) return;
		await at.answer();
		await at.store.claim({ id: at.id, generation: 1, jobId: at.enqueued[0].jobId });
	} });
	await raced.go();
	assert.deepEqual([raced.did.filter(([what]) => what === "thaw").length, raced.redis.month()], [0, 0.2 * USD], "one of the two goes on");
});

test("issue #1567: where a question cannot wait it ends the run as before, and the page is told why", { skip }, async () => {
	for (const [options, reason] of [[{ why: "host" }, "host"], [{ over: { imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions"] }) } }, "image"]]) {
		const w = await waiting(options);
		const out = await w.go();
		assert.equal(out.outcome, "completed");
		assert.deepEqual(w.none, [[w.id, reason]]);
		assert.deepEqual([w.did.length, comments(w.calls).length], [1, 1]);
		assert.doesNotMatch(comments(w.calls)[0], /same run/);
	}
});

test("issue #1571: an answer whose run a change on the item holds back is said once, with what comes first, and no council is asked about a question that is so", { skip }, async () => {
	const first = { change: true, state: "checks" };
	const store = { before: async () => ({ refused: "approval-request-unbound" }), finish: async () => ({ ok: true }) };
	for (const kind of KINDS) {
		const w = await answeredAsk(kind);
		w.d.calls.length = 0;
		const out = await pickUp(w, { runContainer: noContainer, data: { gates: ["protected-change"], resume: true }, approvalRuntime: store, approvalFirst: { on: async () => ({ first }) } });
		assert.deepEqual([out.outcome, out.reason, (await w.d.store.read(w.id)).record.state], ["policy", "approval-request-unbound", "open"], kind);
		const said = comments(w.d.calls);
		assert.deepEqual(said, [replyFirstText(first, kind === "a question" ? "started" : "report")], kind);
		assert.match(said[0], /open again/);
		assert.equal(isOwnComment(said[0]), true, "a council reads it as nobody's");
	}
	const plain = [];
	const refused = async (over, says) => runJob({ ...commentOf(await answeredAsk("a question").then((w) => w.d), "@pi hello"), gates: ["x"], ...over }, { queueJobId: "gh-plain", approvalRuntime: store, approvalFirst: { on: async () => says }, comment: async (_job, text) => void plain.push(text), log: () => {} });
	await refused({}, { first });
	await refused({}, { first: { change: false, state: "waits" } });
	await refused({}, { error: "x" });
	assert.equal(plain[0], replyFirstText(first, "reply"));
	for (const text of plain.slice(1)) assert.match(text, /^Refused: approval-request-unbound\./, "an ordinary approval's words are as they were");
	for (const held of [null, first]) {
		const d = await deployment();
		const councils = [];
		d.setExit({ reason: "awaiting-input", file: { ask: { key: "merge", cue: "owner-decision", options: "approve-decline", question: "Merge?" }, withdraw: [] } });
		const got = await runJob(review(d.repo), d.deps({ queueJobId: "gh-council-1571", councilRuntime: { afterPark: async (args) => (councils.push(args.request.kind), null) }, approvalFirst: { asked: async (id) => (assert.match(id, /^[a-f0-9]{64}$/), { first: held }) } }));
		assert.equal(got.question.role, "ask");
		assert.deepEqual(councils, held === null ? ["question"] : []);
	}
});

// Issue #1474: a task on a folder, whose queued job never says that it may ask.
const FOLDER_CAPS = ["exitAuth", "awaitInput", "questions", "folderQuestions", "questionPause"];
const folderJob = () => ({ kind: "local", folder: "/srv/site", flow: "tidy", provider: "anthropic", model: "m", maxTurns: 20, folderTask: { item: `local:ops-${randomBytes(4).toString("hex")}#3`, n: 1 } });
const folderDeps = (d, over = {}) => ({ folderTasks: { stands: async () => true, collect: async () => {} }, imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: FOLDER_CAPS }), councilRuntime: { afterPark: async () => assert.fail("no council is asked") }, answerDraftRuntime: { afterPark: async () => assert.fail("no answer is drafted") }, ...over });

test("issue #1474: a folder's task is armed by its worker and its image alone, asks in its project's name, and posts, labels and drafts nothing", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "which", cue: "input", options: "free-text", question: "Which one?" }, withdraw: [] } });
	const job = folderJob();
	const out = await runJob(job, d.deps(folderDeps(d, { queueJobId: "folder-task-ops-3-1" })));
	assert.deepEqual([out.outcome, out.reason, out.question?.role, out.question?.mode], ["completed", undefined, "ask", "fresh"]);
	assert.equal(d.seen().awaitInput, true);
	assert.deepEqual(d.calls.filter(([name]) => ["comment", "label", "release-window", "take-held", "mint"].includes(name)), []);
	const { record } = await d.store.read(out.question.id);
	assert.deepEqual([record.version, record.kind, record.state, record.askedRunId], [5, "local", "open", "folder-task-ops-3-1"]);
	// An image, or a worker, that knows of no such question: it runs as it did, and no claim of the queue's changes that.
	for (const over of [{ imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: FOLDER_CAPS.filter((c) => c !== "folderQuestions") }) }, { questionRuntime: undefined }]) {
		const old = await deployment();
		const got = await runJob({ ...folderJob(), awaitInput: true }, old.deps(folderDeps(old, over)));
		assert.deepEqual([got.outcome, got.question, old.seen().awaitInput], ["completed", undefined, undefined]);
	}
	// And a run in the folder itself, a schedule's, never asks.
	const cron = await deployment();
	const { folderTask: _task, ...inPlace } = folderJob();
	await runJob(inPlace, cron.deps(folderDeps(cron)));
	assert.equal(cron.seen().awaitInput, undefined);
});

test("issue #1474: the run that goes on with a folder's answer is no automation's: it gets the answer and no trigger", { skip }, async () => {
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: { ask: { key: "which", cue: "input", options: "free-text", question: "Which one?" }, withdraw: [] } });
	const job = folderJob();
	const { question } = await runJob(job, d.deps(folderDeps(d, { queueJobId: "folder-task-ops-3-1" })));
	assert.equal((await d.store.answer({ id: question.id, generation: 1, decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "kim", base: { on: "change", of: 1, uncommitted: false }, continuation: "folder-task-ops-3-2", text: "go left" })).ok, true);
	d.setExit({});
	const got = {};
	const deps = d.deps(folderDeps(d, { queueJobId: "folder-task-ops-3-2", findSecretBundle: (of) => ((got.bundle = of.trigger), { none: true }) }));
	const prepare = deps.prepareWorkspace;
	const out = await runJob({ ...job, folderTask: { ...job.folderTask, n: 2 }, questionContinuation: { id: question.id, generation: 1 } }, { ...deps, prepareWorkspace: async (of, _token, options) => (Object.assign(got, { trigger: of.trigger, asked: of.questionInput?.text, words: options.answerWords }), prepare()) });
	assert.deepEqual([out.outcome, out.reason, out.question?.role], ["completed", undefined, "continue"]);
	assert.deepEqual(got, { bundle: undefined, trigger: undefined, asked: "Which one?", words: "go left" });
});

test("issue #1474: a folder's task waits paused and goes on with its person's answer, told of its copy and of no branch; a To do of one never waits", { skip }, async () => {
	const seams = { folderTasks: { stands: async () => true, collect: async () => {} }, imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: FOLDER_CAPS }) };
	const job = { ...folderJob(), repo: undefined, target: undefined, trigger: undefined, awaitInput: undefined };
	let w;
	const idOf = (j) => questionId({ ...questionItemOf(j), flow: j.flow, key: "way" });
	w = await waiting({ job, over: seams, policy: () => ({ ok: true }), during: async () => {
		w.id = idOf(w.job);
		const { record } = await w.store.read(w.id);
		if (record?.state === "open") assert.equal((await w.store.answer({ id: w.id, generation: 1, decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "kim", base: { on: "change", uncommitted: false }, continuation: "folder-task-ops-3-2", text: "go left" })).ok, true);
	} });
	const out = await w.go();
	assert.equal(out.outcome, "completed");
	assert.deepEqual(w.did.map(([name]) => name), ["start", "freeze", "thaw"]);
	assert.match(w.told, /Your copy of the folder is as you left it\.[^]*go left/);
	assert.doesNotMatch(w.told, /branch/);
	assert.deepEqual([(await w.store.read(w.id)).record.state, comments(w.calls)], ["claimed", []]);
	const todo = await waiting({ job: { ...job, folderTask: folderJob().folderTask }, over: seams, policy: () => ({ ok: true }), asks: { ask: { key: "way", cue: "action", options: "todo", question: "Buy it" }, withdraw: [] } });
	await todo.go();
	assert.deepEqual([todo.did.map(([name]) => name), todo.none.map(([, why]) => why)], [["start", "freeze", "kill"], ["todo"]]);
});

test("issue #1326: a park and a question that opens are said once each to the operator's script, in closed words", { skip }, async () => {
	const said = [];
	const needsPerson = (asked, council) => said.push([asked, council ?? null]);
	const words = () => said.splice(0).map(([a]) => [a.event, a.cue, a.priority, a.generation]);
	const d = await deployment();
	d.setExit({ reason: "awaiting-input", file: ownerAsk });
	const first = await runJob(review(d.repo), d.deps({ needsPerson, queueJobId: "gh-1" }));
	assert.deepEqual(said[0][0], { event: "approval", cue: "approval", priority: null, jobId: "gh-1", id: first.question.id, generation: 1, kind: "question" });
	assert.deepEqual(words(), [["approval", "approval", null, 1]]);
	d.clock.set(AT + 60_000);
	await runJob(review(d.repo), d.deps({ needsPerson }));
	assert.deepEqual(words(), [], "asked again under the same key while it stands open");
	// A set is one request.
	const s = await deployment();
	s.setExit({ reason: "awaiting-input", file: { ask: { key: "limit", cue: "decision", options: "free-text", question: questionSetText(SET_QUESTIONS), request: { priority: "high", questions: SET_QUESTIONS } }, withdraw: [] } });
	const onGithub = () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, requestForge: GITHUB, live: { hostDir: join(jobDir, "session") } }; };
	const set = await runJob(review(s.repo), s.deps({ needsPerson, prepareWorkspace: async () => onGithub() }));
	assert.equal(set.outcome, "completed", set.reason);
	assert.deepEqual(words(), [["question", "decision", "high", 1]]);
	// A conversation that waits: each park of a run that goes on, and none where a held reply answers it already.
	const resume = { prepareWorkspace: async () => { const jobDir = tempDir("processor-question-"); mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: join(jobDir, "workspace"), jobDir, live: { hostDir: join(jobDir, "session") }, session: { key: "a".repeat(32), resume: true, hostDir: join(jobDir, "session") } }; } };
	const r = await deployment();
	r.setExit({ reason: "awaiting-input", file: { ask: { key: "default", cue: "input", options: "free-text", question: "Which bucket?" }, withdraw: [] } });
	for (let i = 0; i < 2; i++) { r.clock.set(AT + i * 60_000); await runJob(review(r.repo, { resume: true }), r.deps({ ...resume, needsPerson })); }
	assert.deepEqual(words(), [["question", "input", null, 1], ["question", "input", null, 2]]);
	await runJob(review(r.repo, { resume: true }), r.deps({ ...resume, needsPerson, takeHeldReplies: async () => ({ taken: "here" }) }));
	assert.deepEqual(words(), [], "its answer is on its way");
	// A step only a person can do, and a run that asks nothing.
	const t = await deployment();
	t.setExit({ reason: "awaiting-input", file: TODO_ASK });
	await runJob(review(t.repo), t.deps({ needsPerson, prepareWorkspace: async () => onGithub() }));
	assert.deepEqual(words(), [["todo", "action", "normal", 1]]);
	t.setExit({ reason: null, file: null });
	await runJob(review(t.repo), t.deps({ needsPerson, prepareWorkspace: async () => onGithub() }));
	assert.deepEqual(words(), []);
});

test("issue #1326: a question whose sandbox waits is said as the wait starts, and not again when that ends", { skip }, async () => {
	const said = [];
	const at = [];
	const w = await waiting({ during: async (now) => { if (at.length === 0) { at.push(said.length); await now.answer(); } }, over: { needsPerson: (asked) => said.push([asked.event, asked.cue, asked.jobId]) } });
	await w.go();
	assert.deepEqual([at, said], [[1], [["question", "decision", w.runId]]]);
	const closed = [];
	const c = await waiting({ over: { needsPerson: (asked) => closed.push(asked.event) } });
	await c.go();
	assert.deepEqual(closed, ["question"], "its sandbox was closed, its question is the one that was said");
});
