/**
 * Issues #1241 and #1568: a council that decides beside what a person said on the task: the answers they settled, the question one of those is asked again with, and how the
 * task ends. Each of them is a person's, and nothing a council did is ever taken for one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { councilApprovalFields } from "../src/approval-runtime.mjs";
import { councilRequestOf } from "../src/council-request.mjs";
import { taskEnding } from "../src/follow-up.mjs";
import { runJob } from "../src/processor.mjs";
import { continuationFields, makeQuestionRuntime } from "../src/question-runtime.mjs";
import { agreeOn, closeCouncils, connectCouncils, decideWorld } from "./helpers/council-decide-world.mjs";
import { approval, councilWorld, hex, NOW, question } from "./helpers/council-world.mjs";
import { ask, reviewedWorld } from "./helpers/task-end-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-settled tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a settle needs a real Valkey";
let redis;
test.before(async () => { if (!skip) redis = await connectCouncils(url); });
test.after(closeCouncils);

const itemOf = (w) => `github:${w.repo}#131`;
const settledOn = (w) => w.settledAnswers.forReview(itemOf(w));
const says = (w, body, deliveryId = "c-1") => w.runtime.personSays({ job: { kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, trigger: { deliveryId, sender: { id: 7 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body } } } });
/** Rewrites the stored question, as no store here does. */
const rewrite = async (w, over) => { const key = `${w.prefix}q:${w.id}`; await redis.set(key, JSON.stringify({ ...JSON.parse(await redis.get(key)), ...over })); };
const floorOf = (record) => record.conditions.find((c) => c.name === "floor").why;

test("what a council settled is on no list of what a person answered, and what a person says of it afterwards is", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	assert.equal(await w.by(), "council");
	// The run that goes on by it takes that answer, and settles nothing with it.
	const runtime = makeQuestionRuntime({ store: w.questions, now: () => w.clock.at, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) });
	const taken = await runtime.settles({ job: { kind: "github" }, taken: await w.request() });
	assert.deepEqual([taken.own, taken.entries], [{ id: w.id, generation: 1 }, []]);
	assert.deepEqual(await w.settledAnswers.forRun({ item: itemOf(w), answered: taken.entries }), [], "so nothing refuses the question later");
	// The person's no is their answer to that question, once, however often it is heard.
	w.clock.at += 60_000;
	assert.equal((await says(w, "@pi /choose per-account")).word, "overruled");
	const entry = { id: `${w.id.slice(0, 16)}-1`, flow: "triage", key: "limits", question: (await w.request()).text.split("\n")[0], answer: "Per account (per-account)", at: w.clock.at, by: "forge" };
	assert.deepEqual(await settledOn(w), [entry]);
	w.clock.at += 60_000;
	await says(w, "@pi /choose per-account");
	assert.deepEqual(await settledOn(w), [entry]);
	// And so is a person's yes to what the council chose.
	const same = await decideWorld("question");
	await same.decide();
	assert.equal((await says(same, "@pi /choose per-key")).word, "same");
	assert.deepEqual((await settledOn(same)).map((e) => [e.answer, e.by]), [["Per API key (per-key)", "forge"]]);
	// A raise is about one action of one run, whoever decided it.
	const raise = await decideWorld("approval");
	await raise.decide();
	assert.equal((await says(raise, "@pi /decline")).word, "overruled");
	assert.deepEqual(await settledOn(raise), []);
	// An answer that could not be kept costs a question asked twice, and not the no.
	const deaf = await decideWorld("question");
	await deaf.decide();
	deaf.settledAnswers.forRun = async () => { throw new Error("down"); };
	assert.equal((await says(deaf, "@pi /choose per-account")).word, "overruled");
	assert.equal(deaf.stopped.length, 1);
});

test("a question that says what changed since a person answered is that person's: no deciding council is asked, none counts, and one that says so while it votes settles nothing", { skip }, async () => {
	const w = await decideWorld("question");
	await rewrite(w, { request: { changed: "The partner API went away." } });
	const proof = (await w.held()).proof.length;
	const { council } = await w.ask();
	const record = await w.store.read(council);
	assert.deepEqual([record.state, record.why, record.settles, record.outcomes.includes("floor"), floorOf(record), record.votes, w.jobs.size], ["finished", "floor", false, true, "settled-answer", [], 0]);
	await w.person();
	await w.runtime.decided({ kind: "question", id: w.id });
	assert.equal((await w.held()).proof.length, proof, "it proves nothing for or against the council");
	assert.deepEqual([await w.by(), w.runs.size, w.comments], ["operator", 0, []]);
	const late = await decideWorld("question");
	late.beforeRead = () => rewrite(late, { request: { changed: "The partner API went away." } });
	await late.decide();
	assert.deepEqual([await late.by(), late.runs.size, (await late.record()).outcomes], [null, 0, ["would-settle"]]);
	// Also where a later run asked it under another id, whose other fields are read as nothing.
	assert.equal(councilRequestOf("question", question({ request: { changed: "x" }, requestRunId: "gh-other" })).never, "settled-answer");
});

test("how a task ends is a person's: what its last round asks, and all that is asked while pi-dispatch asks how it should end or after a person said it, is no council's to judge, count or settle", { skip }, async () => {
	const task = await reviewedWorld();
	assert.equal(task.state(), "stopped follow-up-cap", "How should this task end? is asked now");
	assert.equal(taskEnding(task.record()), true);
	const untouched = async (w, what) => {
		const { council } = await w.ask();
		const record = await w.store.read(council);
		assert.deepEqual([record.state, record.why, record.settles, floorOf(record), record.votes, w.jobs.size, await w.by(), w.runs.size], ["finished", "floor", false, "task-end", [], 0, null, 0], what);
	};
	for (const kind of ["question", "approval"]) {
		const asked = await decideWorld(kind);
		asked.ends = () => taskEnding(task.record());
		await untouched(asked, `${kind}, while it is asked`);
		assert.deepEqual(asked.endsAsked.target, { type: "issue", number: 131 });
		// Asked, or said, between the votes and the settle.
		const late = await decideWorld(kind);
		late.beforeRead = () => { late.ends = () => taskEnding(task.record()); };
		await late.decide();
		assert.deepEqual([await late.by(), late.runs.size, (await late.record()).why], [null, 0, "kept-ending"], kind);
		// Nobody knows: a council is not asked at all, and one that voted settles nothing.
		const unread = await decideWorld(kind);
		unread.ends = new Error("down");
		assert.equal(await unread.ask(), null);
		const deaf = await decideWorld(kind);
		deaf.beforeRead = () => { deaf.ends = new Error("down"); };
		await deaf.decide();
		assert.deepEqual([await deaf.by(), (await deaf.record()).why], [null, "kept-unread"], kind);
	}
	// "Make it smaller": its round shows the person the split and asks. That job, as main queues it, is what its question is asked by.
	assert.deepEqual(await ask(task, "smaller"), { ok: true });
	await task.look();
	const { data } = task.queued.at(-1);
	assert.deepEqual([data.followUp.end, taskEnding(task.record())], ["smaller", true]);
	const job = { ...data, followUp: { ...data.followUp, byPerson: true } };
	assert.deepEqual([councilRequestOf("question", question({ continueJob: job })).never, councilRequestOf("approval", approval({ resumeJob: job })).never], ["task-end", "task-end"]);
	const w = await decideWorld("question");
	await rewrite(w, { continueJobJson: JSON.stringify(job) });
	await untouched(w, "its last round's own question");
	// The label put on again starts the task anew: its runs ask a council again.
	const anew = { ...task.record(), pr: { ...task.record().pr, number: 41 }, runs: [...task.record().runs, { runId: "gh-new", cause: "start", outcome: "completed", endedAt: task.at + 1 }] };
	assert.equal(taskEnding(anew), false);
	assert.equal(taskEnding(null), false);
});

test("a follow-up a council let go on does not start where a person has said since how the task ends", { skip }, async () => {
	const task = await reviewedWorld();
	const { data } = task.queued.at(-1);
	const pickup = () => task.engine.checkPickup(data, { jobId: "gh-council", byCouncil: true, capMicros: 1_000_000 });
	assert.deepEqual(await pickup(), { ok: true });
	assert.deepEqual(await ask(task, "close"), { ok: true });
	assert.deepEqual(await pickup(), { refused: "follow-up-off" });
});

test("a council's members are handed neither what a review found nor what the task is done by", async () => {
	const w = await councilWorld();
	const findings = [{ key: "cursor", line: "The cursor is lost when the list is filtered" }];
	w.requests.question.set(hex("q"), { ...question(), continueJob: { kind: "github", followUp: { cause: "review", try: 1, of: 3, pullRequest: 40, head: "a".repeat(40), checks: [], findings, byPerson: true } } });
	await w.ask();
	let input = null;
	await w.run((given) => { input = given; return agreeOn("question"); });
	assert.ok(input !== null && JSON.stringify(input).includes("Rate limits"));
	assert.doesNotMatch(JSON.stringify(input), /cursor is lost|findings|doneMeans|Done means/i);
	assert.equal(w.clock.at, NOW);
});

test("the run a council lets go on gets what people settled on the task before, as any run does, and nothing of the council's among it", { skip }, async () => {
	for (const kind of ["question", "approval"]) {
		const w = await decideWorld(kind);
		const earlier = { id: `${"a".repeat(16)}-1`, flow: "fix", key: "bucket", question: "Which bucket should the export use?", answer: "The archive one", at: NOW - 60_000, by: "forge" };
		await w.settledAnswers.forRun({ item: itemOf(w), answered: [earlier] });
		await w.decide();
		const request = await w.request();
		const got = [];
		const council = { ok: true, request, decision: { requestId: request.requestId, action: request.action, toolCallId: "call-1", decision: "approved", text: "" }, audit: {} };
		const questionRuntime = {
			before: async () => ({ continuation: { record: request, jobId: "gh-council-1", commentBody: request.answer?.text ?? "", question: {} } }),
			settles: (args) => makeQuestionRuntime({ store: w.questions, now: () => w.clock.at, host: "host-1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async () => ({}) }).settles(args),
		};
		const fields = kind === "approval" ? councilApprovalFields(request) : continuationFields(request);
		await runJob({ provider: "anthropic", model: "m", maxTurns: 5, maxCostUsd: "2.00", maxCostMicros: 2_000_000, ...fields }, {
			redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, expire: async () => {}, get: async () => null, set: async () => "OK", eval: async () => [0, 0] },
			queueJobId: "gh-council-1", caps: { day: 10, week: null, month: null }, softHoldPct: null, sessionsDir: "/sessions", settled: w.settledAnswers, questionRuntime,
			approvalRuntime: { before: async () => (kind === "approval" ? council : { ok: true }), finish: async () => ({ ok: true }) },
			imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["exitAuth", "approvalGates", "costCap", "awaitInput", "questions"] }), mintToken: async () => "token", isDefaultBranchProtected: async () => true,
			prepareWorkspace: async (job, _token, { settledFor }) => { got.push(job.byCouncil, (await settledFor({ resume: true, parkedSource: { runId: "gh-x" } })).settled); throw new Error("read enough"); },
			cleanup: async () => {}, comment: async () => {}, log: () => {},
		}).catch(() => {});
		assert.deepEqual(got, [true, [earlier]], kind);
	}
});
