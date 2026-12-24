import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPROVAL_OPEN_KEY, approvalChangeJobId, approvalDueKey, approvalTargetKey } from "../src/approval-state.mjs";
import { councilEndOf, makeCouncilStop } from "../src/council-overrule.mjs";
import { continuationFields, makeCheckQuestionPolicy, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { setAnswerOf } from "../src/question-set.mjs";
import { makeQuestionPauseStore } from "../src/question-pause-store.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { questionSetText } from "../src/request-contract.mjs";
import { makeReviewTodo } from "../src/review-todo.mjs";
import { makeSettled, settledEntries } from "../src/settled.mjs";
import { entriesAsWritten, parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { makeWorkStore } from "../src/work-record.mjs";
import { closeCouncils, connectCouncils, decideWorld } from "./helpers/council-decide-world.mjs";
import { hex, NOW, SET, setOutputOf } from "./helpers/council-world.mjs";
import { pickup, questionsOf, skip, until, valkey, valkeyUrl } from "./helpers/pause-pickup.mjs";

/**
 * Issue #1567 beside #1241, #1566 and #1568, on a real Valkey: a run that waits in its sandbox is answered by its project's council, by a person in a set, in words
 * or with a question back, and overruled by a person. The question, the wait, the votes' count and the settle are the real ones.
 */
let redis;
test.before(async () => { if (!skip) redis = await connectCouncils(valkeyUrl()); });
test.after(closeCouncils);

const ASK = { key: "limits", cue: "decision", options: "free-text", question: questionSetText(SET), request: { questions: SET } };
const CHOICES = { key: "limits", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], question: "Per API key, or per account?" };
const four = (picks) => Array(4).fill(picks);

/** One run that waits with `ask`, and the council of its project beside it. The run asks on the issue the council's world knows. */
async function joined({ ask = ASK, questions = SET, job = {}, recover = false, ...over } = {}) {
	const id = `gh-${randomBytes(6).toString("hex")}`;
	const repo = `acme/pause-${randomBytes(6).toString("hex")}`;
	const c = await decideWorld("question", { questions, of: { prefix: questionsOf(id), repo, id: hex("not asked yet") } });
	c.clock.at = NOW;
	const w = await pickup({ id, repo, ask, ahead: NOW - 5_000 - Date.now(), job: { target: { type: "issue", number: 131, ...c.given }, maxCostUsd: "2.00", ...job }, councilBack: (asked) => c.runtime.giveBack(asked), ...over, deps: { councilRuntime: { ...c.runtime, afterPark: async () => null }, ...over.deps } });
	c.id = w.id;
	c.waitsPaused = async (_kind, request) => ["live", "woken"].includes(await w.others.pauses.standing(request.id, request.generation));
	c.told = [];
	c.stops = makeCouncilStop({
		approvals: c.approvals, questions: w.others.store, standing: w.others.pauses.standing, now: () => c.clock.at, sleep: () => new Promise((resolve) => setTimeout(resolve, 20)),
		queues: async () => [{ getJob: async (jobId) => (jobId === id ? { id, data: { ...w.job.data, recover }, finishedOn: NOW, getState: async () => (await c.jobState?.()) ?? (w.done ? "completed" : "active") } : c.runs.has(jobId) ? { id: jobId, data: {}, getState: async () => "delayed" } : null) }],
		remove: async ({ jobId }) => (c.told.push(["remove", jobId]), c.runs.delete(jobId), { ok: true }),
		cancel: async ({ jobId }) => (c.told.push(["cancel", jobId]), c.dead) ? { timedOut: true } : (w.controller.abort("operator-cancel"), w.stopNow?.(), { ack: "h" }),
	});
	void w.result.then(() => (w.done = true), () => (w.done = true));
	/** The run queued for the council's answer, picked up now. */
	const queued = async () => { const record = await w.record(); return w.others.runtime.before({ ...continuationFields(record), questionContinuation: { id: w.id, generation: 1 }, id: questionContinuationJobId({ ...record, answer: { actor: { kind: "council" } } }) }, {}); };
	return { w, c, id, queued };
}
const no = (c, body = "/decline") => c.runtime.personSays({ job: { kind: "github", repo: c.repo, target: { type: "issue", number: 131 }, trigger: { deliveryId: "c-1", sender: { id: 7 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body: `@pi ${body}` } } } });
const misses = async (c) => (await c.held()).proof.filter((row) => row.agreed === false).length;

test("a council settles a whole set of a run that waits in its sandbox, and that run goes on with it once: its comment, its record and its pages name the run that works, and the queued one starts nothing", { skip }, async () => {
	const { w, c, id, queued } = await joined();
	await w.waits();
	await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	await until("it goes on", () => w.end !== undefined);
	assert.deepEqual([w.did, w.heard.length], [["start", "freeze", "thaw"], 1]);
	assert.match(w.heard[0], /No person answered: the project's council did/);
	assert.match(w.heard[0], /1\. Limit: Per API key \(per-key\)\n2\. Start: Bit by bit \(gradual\)/);
	assert.match(c.comments[0], new RegExp(`The run resumes as ${id}\\. To take over, stop it in the console or with \`pi-dispatch cancel ${id}\``));
	assert.deepEqual([c.comments.length, (await c.record()).settled.runId, await c.store.ofRun(id)], [1, id, c.council]);
	await until("it said that it read it", async () => (await w.view()).state === "woken");
	assert.equal((await queued()).woken, true);
	w.end();
	assert.equal((await w.result).outcome, "completed");
	assert.equal(await misses(c), 0);
});

test("one question of the set that its council leaves to a person leaves the sandbox waiting, and the person's answer to all of them wakes it", { skip }, async () => {
	const { w, c } = await joined();
	await w.waits();
	await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET, { row: (i, at) => (at === 1 && i % 2 === 1 ? { choice: "now" } : {}) }));
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.deepEqual([(await w.record()).state, (await w.view()).state, w.did, c.runs.size, c.comments], ["open", "paused", ["start", "freeze"], 0, []]);
	await w.answer(setAnswerOf(SET, [{ key: "limit", choice: "per-account" }, { key: "start", choice: "now" }]).text);
	await until("it goes on", () => w.end !== undefined);
	assert.match(w.heard[0], /what a person decided/);
	w.end();
	await w.result;
});

test("what a council settled goes on in the sandbox only under a dollar cap, and never in a follow-up: the queued run is asked there what it asks", { skip }, async () => {
	for (const [job, why] of [[{ maxCostUsd: undefined }, "budget"], [{ followUp: { try: 1, of: 3, cause: "review", byPerson: true } }, "failed"]]) {
		const { w, c } = await joined({ job, deps: { checkFollowUp: async () => ({ ok: true }), noteFollowUpStart: async () => {} } });
		await w.waits();
		await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		await until(`it closes, ${why}`, () => w.done);
		assert.deepEqual([w.did, (await w.view()).why, (await w.record()).state, c.runs.size], [["start", "freeze", "kill"], why, "answered", 1], why);
	}
});

test("a person's no after a council settled it stops the run that went on, counts once, and is heard as a no and never as a late word", { skip }, async () => {
	const { w, c, id } = await joined();
	await w.waits();
	await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	await until("it goes on", async () => w.end !== undefined && (await w.view()).state === "woken");
	w.stopNow = () => w.end({ code: 137, aborted: true });
	const said = await no(c);
	assert.deepEqual([said.word, /Your no counts against it, and its run stops\./.test(said.text)], ["overruled", true], said.text);
	assert.deepEqual([c.told, w.controller.signal.aborted], [[["cancel", id]], true], "the run that works, and not the queued one that starts nothing");
	assert.deepEqual([(await c.record()).person.ended, await misses(c)], ["declined", 1]);
	await w.result.catch(() => {});
	assert.equal((await no(c)).word, "overruled");
	assert.equal(await misses(c), 1, "said again, it counts no more");
	assert.equal(c.told.length, 1);
});

test("a no while the answer waits its turn takes it back, so neither the sandbox nor the queued run goes on with it", { skip }, async () => {
	const { w, c } = await joined();
	w.fleet = true;
	await w.waits();
	await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	await until("it stands in line", async () => (await w.view()).state === "turn");
	assert.match((await no(c)).text, /its run stops/);
	await w.result;
	assert.deepEqual([w.did, w.heard, (await w.record()).state, c.runs.size, await misses(c)], [["start", "freeze", "kill"], [], "withdrawn", 0, 1]);
});

test("a no in the moment a sandbox starts again, before it read the answer, leaves that answer to nobody", { skip }, async () => {
	const { w, c, queued } = await joined();
	let ends;
	w.second = () => new Promise((resolve) => (ends = () => resolve({ code: 137, aborted: true })));
	await w.waits();
	w.board.wanted({ memMiB: 1 });
	await until("it sleeps", async () => (await w.view())?.state === "asleep");
	await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	await until("its new container starts", () => ends !== undefined);
	assert.equal((await w.record()).state, "claimed");
	w.stopNow = ends;
	assert.match((await no(c)).text, /its run stops/);
	await w.result.catch(() => {});
	assert.deepEqual([w.heard, (await w.record()).state, await misses(c)], [[], "withdrawn", 1]);
	assert.equal((await queued()).refused, "question-superseded", "and the queued run has nothing to go on with");
});

test("a no that no host confirmed is looked at again a minute later, and takes nothing back that a person answered since, when the question of the lost run had opened again", { skip }, async () => {
	for (const ends of ["completed", "follows"]) {
		const { w, c, id } = await joined({ recover: ends === "follows" });
		w.reads = false;
		await w.waits();
		await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		await until("it goes on", () => w.end !== undefined);
		// Its host is dead: nobody hears the cancel, or its job failed already and what may go on from it is not there.
		c.dead = true;
		if (ends === "follows") c.jobState = async () => "failed";
		assert.match((await no(c)).text, /its stop was not confirmed/, ends);
		c.jobState = async () => (ends === "follows" ? "failed" : "completed");
		await w.over();
		assert.deepEqual([await w.others.runtime.reopenLost(await w.record()), (await w.record()).state], [{ reopened: true }, "open"], ends);
		assert.equal((await w.answer(setAnswerOf(SET, [{ key: "limit", choice: "per-account" }, { key: "start", choice: "now" }]).text)).answered.record.generation, 1, "under the same generation");
		c.clock.at += 61_000;
		await c.runtime.tick();
		const record = await w.record();
		assert.deepEqual([record.state, record.answer?.actor.kind, (await c.record()).unstopped, c.told], ["answered", "forge", null, ends === "follows" ? [] : [["cancel", id]]], ends);
		w.end({ code: 137, aborted: true });
		await w.result.catch(() => {});
		const next = await w.queued();
		assert.deepEqual([next.continuation?.record.id, next.continuation?.record.answer.actor.kind], [w.id, "forge"], "and the run it is queued for goes on with it");
	}
});

test("a sandbox that ends unread between the look at its question and the look at its job leaves the refused answer to nobody, and nobody is told that the run had ended", { skip }, async () => {
	for (const ends of ["completed", "follows"]) {
		const { w, c, queued } = await joined({ recover: ends === "follows" });
		w.reads = false;
		await w.waits();
		await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		await until("it goes on", () => w.end !== undefined);
		c.jobState = async () => {
			if (!w.done) {
				w.end({ code: 137, aborted: true });
				await w.result.catch(() => {});
				assert.equal((await w.record()).state, "answered", "it is back with the queued run");
			}
			return ends === "follows" ? "failed" : "completed";
		};
		assert.match((await no(c)).text, /its run stops/, ends);
		assert.deepEqual([w.heard, (await w.record()).state, (await queued()).refused, await misses(c)], [[], "withdrawn", "question-superseded", 1], ends);
	}
});

test("an answer to a sandbox that waits lands once with the task and once with the project, and the run that goes on is told of the project's too, whoever takes the answer", { skip }, async () => {
	const work = makeWorkStore({ redis: valkey, now: () => NOW, prefix: `${questionsOf(randomBytes(6).toString("hex"))}work:` });
	const settled = makeSettled({ store: work, projectOf: () => "api" });
	const { w, c } = await joined({ deps: { settled } });
	const item = `github:${c.repo}#131`;
	await w.waits();
	const words = setAnswerOf(SET, [{ key: "limit", choice: "per-account" }, { key: "start", words: "Bit by bit, one team first." }]).text;
	// As the console's Confirm keeps it, before its answer is picked up, beside one that another task gave.
	const kept = settledEntries(await w.record(), { words, at: NOW, by: "forge" });
	const other = [{ id: `${"a".repeat(16)}-1`, flow: "review", question: "Which licence do new files get?", answer: "MIT", at: NOW - 1_000, by: "operator" }];
	assert.equal((await work.keepForProject("api", [...other, ...kept], { item })).error, undefined);
	await w.answer(words);
	await until("it goes on", () => w.end !== undefined);
	assert.deepEqual((await settled.forReview(item)).map((e) => e.answer), ["Per account (per-account)", "Bit by bit, one team first."]);
	assert.deepEqual(w.settledFor[0].map((e) => [e.question, e.answer, e.for ?? "task"]), [["Which licence do new files get?", "MIT", "project"], [SET[0].question, "Per account (per-account)", "task"], [SET[1].question, "Bit by bit, one team first.", "task"]], "each question once, and what the project keeps is still there");
	const both = () => Promise.all([settled.forReview(item), work.settledForProject("api").then((got) => got.settled)]);
	const once = await both();
	assert.equal(once[1].length, 3);
	// The same answer again, as the queued run would settle it had the sandbox not gone on.
	const again = await w.others.runtime.settles({ job: w.job.data, taken: await w.record() });
	await settled.forRun({ item, scope: w.job.data, answered: again.entries });
	assert.deepEqual(await both(), once);
	w.end();
	await w.result;
});

test("a person's own words on a question with choices reach the run that waits, which is told that they are none of them", { skip }, async () => {
	const { w } = await joined({ ask: CHOICES, questions: null });
	await w.waits();
	await w.answer("Neither: count both.");
	await until("it goes on", () => w.end !== undefined);
	assert.match(w.heard[0], /Neither: count both\./);
	assert.match(w.heard[0], /### Choice\nnone \(the person answered in their own words, above\)/);
	assert.equal((await w.record()).answer.choice, undefined);
	w.end();
	await w.result;
	const chosen = await joined({ ask: CHOICES, questions: null });
	await chosen.w.waits();
	await chosen.w.answer("/choose per-key");
	await until("it goes on", () => chosen.w.end !== undefined);
	assert.match(chosen.w.heard[0], /### Choice\nper-key\n/);
	assert.doesNotMatch(chosen.w.heard[0], /own words/);
	chosen.w.end();
	await chosen.w.result;
});

test("a question back is no answer: the sandbox goes on with it, nothing of it is settled for the task or the project, no council counts it, and a follow-up that takes it had one round", { skip }, async () => {
	const work = makeWorkStore({ redis: valkey, now: () => NOW, prefix: `${questionsOf(randomBytes(6).toString("hex"))}work:` });
	const settled = makeSettled({ store: work, projectOf: () => "api" });
	const rounds = [];
	const { w, c } = await joined({ job: { followUp: { try: 1, of: 3, cause: "review" } }, deps: { settled, checkFollowUp: async () => ({ ok: true }), noteFollowUpStart: async (job) => void rounds.push(job.followUp.try) } });
	const proof = (await c.held()).proof.length;
	await w.waits();
	const words = setAnswerOf(SET, [{ key: "limit", ask: "What does an account hold?" }, { key: "start", ask: "How long is bit by bit?" }]).text;
	assert.deepEqual(settledEntries(await w.record(), { words, at: NOW, by: "operator" }), [], "nothing the console could keep");
	await w.answer(words);
	await until("it goes on", () => w.end !== undefined);
	assert.match(w.heard[0], /What does an account hold\?/);
	assert.deepEqual([await settled.forReview(`github:${c.repo}#131`), (await work.settledForProject("api")).settled, rounds, (await c.held()).proof.length], [[], [], [1], proof]);
	w.end();
	await w.result;
	assert.deepEqual(rounds, [1]);
});

test("the end of a run that waited tells its council what a person did, though something else started it, and a run that may not ask tells none", async () => {
	const at = "2026-12-13T10:00:00.000Z";
	const end = (record, data = { awaitInput: true }) => councilEndOf({ startedAt: at, ...record }, data);
	assert.deepEqual([end({ reason: "operator-cancel" }), end({ reason: "item-closed" }), end({}), end({ startedAt: undefined })], [{ ended: "cancelled" }, { ended: "closed" }, { startedAt: Date.parse(at) }, null]);
	assert.deepEqual([end({ reason: "operator-cancel" }, {}), end({ startedBy: "council", reason: "operator-cancel" }, {})], [null, { ended: "cancelled" }]);
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /const end = councilEndOf\(record, job\?\.data\);\n\t\tif \(end\?\.ended\) void councilOverruled\?\.\(\{ runId: runIdOf\(job\), ended: end\.ended \}\);/);
	assert.match(start, /waitsPaused: async \(kind, request\) => kind === "question" && \["live", "woken"\]\.includes\(await pauseStore\.standing\(request\.id, request\.generation\)\)/);
	assert.match(start, /ackTimeoutMs: 5_000 \}\), standing: pauseStore\.standing, now,/);
});

test("a person who cancels the run that went on, or closes its issue since, overruled the council; one closed before the council settled did not", { skip }, async () => {
	for (const [name, end, want] of [["cancelled", (c, id) => c.runtime.overruled({ runId: id, ended: "cancelled" }), "cancelled"], ["closed since", (c, id) => { c.item = { ...c.item, state: "closed", closedAt: c.clock.at + 5_000, closedBy: "lee" }; return c.runtime.runEnded({ runId: id, startedAt: NOW - 600_000 }); }, "closed"], ["closed before", (c, id) => { c.item = { ...c.item, state: "closed", closedAt: NOW - 60_000, closedBy: "lee" }; return c.runtime.runEnded({ runId: id, startedAt: NOW - 600_000 }); }, undefined]]) {
		const { w, c, id } = await joined();
		await w.waits();
		await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		await until("it goes on", () => w.end !== undefined);
		w.end();
		await w.result;
		await end(c, id);
		assert.deepEqual([(await c.record()).person?.ended, await misses(c)], [want, want === undefined ? 0 : 1], name);
	}
});

test("a test that a review asks of a person is raised with no run behind it: nothing waits paused for it, though its automation's runs may, and its report is taken at once", { skip }, async () => {
	const entry = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", awaitInput: true, pauseHours: 4, review: { flow: "review", maxCostUsd: "0.30" } } };
	const file = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [entry] });
	const tag = randomBytes(6).toString("hex");
	const repo = `acme/tests-${tag}`;
	const store = makeQuestionStore({ redis: valkey, now: () => NOW, prefix: questionsOf(tag) });
	const pauses = makeQuestionPauseStore({ redis: valkey, now: () => NOW });
	const queued = [];
	const runtime = makeQuestionRuntime({
		store, pauses, now: () => NOW, host: "h", readItem: async () => ({ state: "open" }), comment: async () => {}, checkPolicy: makeCheckQuestionPolicy({ triggersPath: "/t.json", parseTriggers, fs: { readFileSync: () => file } }),
		enqueueContinuation: async (record, fields) => (queued.push({ ...fields, id: questionContinuationJobId(record) }), { jobId: questionContinuationJobId(record) }),
	});
	const ask = makeReviewTodo({ entriesNow: () => entriesAsWritten(parseTriggers(file, "/t.json")), readItem: async () => ({ state: "open", title: "t", body: "b" }), publish: (options) => runtime.askForReview(options) });
	const target = { type: "issue", number: 12 };
	assert.equal(await ask({ subject: { v: 1, runId: `gh-${tag}`, type: "label", kind: "github", repo, flow: "fix", target, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } }, stage: true }, head: "a".repeat(40), pullRequest: 40, runId: "merge-review-1", at: NOW, yours: [{ key: "press", line: "Press the reset button." }] }), true);
	const [record] = (await store.openOnItem({ kind: "github", repo, target })).records;
	assert.deepEqual([record.options, await pauses.read(record.id), await pauses.standing(record.id, record.generation)], ["todo", null, null]);
	const reported = await runtime.before({ kind: "github", repo, target, flow: "fix", id: `gh-r-${tag}`, questionAnswer: { id: record.id, generation: record.generation }, todoReport: { outcome: "done", note: "It went green." }, console: { by: "ops" }, trigger: { deliveryId: "console-1", comment: { body: "Done" } } }, {});
	assert.equal(reported.answered?.record.state, "answered");
	assert.equal((await runtime.before(queued[0], {})).continuation.question.report.outcome, "done", "with nothing to look at again first");
});

test("issue #1571: a council answers the run that waits while another run's protected change waits for a person; a bare no is the change's while it waits, and the council's once it is approved, and neither ends the other", { skip }, async () => {
	const { w, c, id } = await joined();
	const requestId = randomBytes(32).toString("hex");
	const asked = { requestId, runId: "gh-other", kind: "github", repo: c.repo, target: { type: "issue", number: 131 }, action: "protected-change", toolCallId: "call-1", configDigest: "d".repeat(64), sessionKey: "s", host: `h-${id}`, createdAt: NOW - 1_000, resumeJob: { kind: "github" }, change: JSON.stringify({ v: 1, step: "ask", files: [] }) };
	const change = async () => { const { request } = await c.approvals.read(requestId); return [request.state, JSON.parse(request.change).step, request.decision?.decisionId]; };
	try {
		assert.equal((await c.approvals.publish(asked)).ok, true);
		await w.waits();
		await c.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		await until("it goes on", async () => w.end !== undefined && (await w.view()).state === "woken");
		assert.deepEqual([(await w.record()).state, await change()], ["claimed", ["pending", "ask", undefined]]);
		assert.equal(await no(c), null, "what waits for a person takes the word, and the change does");
		assert.deepEqual([c.told, await misses(c)], [[], 0]);
		await c.approvals.approveChange({ requestId, actor: { kind: "operator", id: "ops" }, judge: (_, now) => ({ ...now, step: "applying" }) });
		w.stopNow = () => w.end({ code: 137, aborted: true });
		assert.match((await no(c)).text, /Your no counts against it, and its run stops\./);
		await w.result.catch(() => {});
		assert.deepEqual([c.told, await misses(c)], [[["cancel", id]], 1], "the council's run alone");
		assert.deepEqual(await change(), ["decided", "applying", approvalChangeJobId(asked)], "a person approved it, and a no to the council takes nothing of it back");
	} finally {
		await redis.del(`run:approval:request:${requestId}`, approvalTargetKey(asked));
		for (const key of ["run:approval:due", approvalDueKey(asked.host), APPROVAL_OPEN_KEY]) await redis.zrem(key, requestId);
	}
});
