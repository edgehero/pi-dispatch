import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { councilRequestOf } from "../src/council-request.mjs";
import { TODO_GIVEN_BACK_COMMENT } from "../src/comment-tables.mjs";
import { exposedQuestion, makeQuestionStore, publicQuestion, QUESTION_EXPIRY_MS, questionId, questionKeys, questionRequestOf, questionTodoOf } from "../src/question-record.mjs";
import { askerRunDigest, continuationFields, decideQuestionPickup, makeCheckQuestionPolicy, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { driveRunFields } from "../src/roadmap-drive-start.mjs";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { isTodo, normalizeTodoReport, parseTodoInput, TODO_HOLD_MAX_MS, todoCameBack, todoDayMs, todoDayOf, todoFactsOf, todoHeld, todoHoldProblem, todoPriority, todoRecordHeld, todoReportText, todoTrailComment, todoUnseen, todoWayLine } from "../src/question-todo.mjs";

/**
 * Issue #1470: a To do between asked and reported. The record's moves drive the real script against the suite's Valkey, on an
 * injected clock: a hold of 45 days, the sweep during it, and a report against a tick at the same moment. A key prefix of its
 * own for each test, since a sweep reads its store's whole indexes.
 */
const PREFIX = `run:question-todo-${randomBytes(6).toString("hex")}:`;
const DAY = 86_400_000;
const AT = Date.parse("2026-12-15T10:00:00Z");
const STEPS = ["Buy 2 batteries, 12 V 7 Ah", "Swap them with the UPS on", "Say they are in"];
const TODO = { steps: STEPS, neededBy: { date: "2026-12-20", why: "mini1 has 4 minutes on battery until then" }, outsideCost: { amount: "38", currency: "EUR", basis: "estimate" }, report: { reference: "the order number", date: true }, for: "Ada from ops" };
const ask = (repo, over = {}) => {
	const { request = {}, ...rest } = over;
	return { kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", key: "ups-battery", cue: "action", options: "todo", mode: "fresh", runId: "run-1", at: AT, text: "Can someone buy two batteries and swap them?", triggerIndex: 0, configDigest: "c".repeat(64), continueJob: { kind: "github", repo, flow: "triage", awaitInput: true, target: { type: "issue", number: 16, title: "t", body: "b" }, trigger: { deliveryId: "d-1" } }, queue: "pi-jobs", request: { priority: "normal", links: [{ label: "Shop", url: "https://batteries.example/12v" }], todo: TODO, ...request }, ...rest };
};
const resumeAsk = (repo, over = {}) => ask(repo, { mode: "resume", sessionKey: "a".repeat(32), host: "mini1", continueJob: { kind: "github", repo, flow: "triage", awaitInput: true, resume: true, trigger: { deliveryId: "d-1" } }, sessionUntil: AT + 14 * DAY, ...over });
const operator = { kind: "operator", id: "h".repeat(64) };

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("question-todo tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; atomic transitions need real Valkey";
let redis;
async function setup({ policy = () => ({ ok: true }), readItem = async () => ({ state: "open" }) } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const live = new URL(url);
		live.pathname = "/0";
		redis = makeRedisClient(live.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (value) => { at = value; } };
	const prefix = `${PREFIX}${randomBytes(4).toString("hex")}:`;
	const store = makeQuestionStore({ redis, now: clock.now, prefix });
	const queued = [];
	const comments = [];
	const runtime = makeQuestionRuntime({ store, checkPolicy: policy, now: clock.now, host: "mini1", enqueueContinuation: async (_record, fields) => void queued.push(fields), readItem, comment: async (_job, text) => void comments.push(text) });
	return { store, keys: questionKeys(prefix), clock, runtime, queued, comments, repo: `org/todo-test-${randomBytes(8).toString("hex")}` };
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

test("a day is that day's 00:00 UTC, and a hold is refused by its own reason", () => {
	assert.equal(todoDayMs("2026-12-20"), Date.parse("2026-12-20T00:00:00Z"));
	assert.equal(todoDayOf(todoDayMs("2026-12-20")), "2026-12-20");
	for (const bad of ["2026-02-30", "20 Dec", "2026-12-20T00:00:00Z", "", null, 5]) assert.equal(todoDayMs(bad), null, String(bad));
	const hold = (over) => todoHoldProblem({ kind: "ordered", until: AT + DAY, now: AT, ...over });
	assert.equal(hold({}), null);
	assert.equal(hold({ kind: "snooze" }), "question-hold-invalid");
	assert.equal(hold({ note: "n".repeat(281) }), "question-hold-invalid");
	assert.equal(hold({ until: AT }), "question-hold-past");
	assert.equal(hold({ until: AT + TODO_HOLD_MAX_MS }), null, "60 days ahead is allowed");
	assert.equal(hold({ until: AT + TODO_HOLD_MAX_MS + 1 }), "question-hold-beyond");
	assert.equal(hold({ until: AT + 15 * DAY, sessionUntil: AT + 14 * DAY }), "question-hold-session");
});

test("a report is done with what was asked back, or cannot with words, each within its bounds", () => {
	assert.deepEqual(normalizeTodoReport({ outcome: "done" }), { outcome: "done" });
	assert.deepEqual(normalizeTodoReport({ outcome: "done", reference: " AB-1234 ", date: "2026-12-19", note: "Two boxes.\r\nBoth fine." }), { outcome: "done", reference: "AB-1234", date: "2026-12-19", note: "Two boxes.\nBoth fine." });
	assert.deepEqual(normalizeTodoReport({ outcome: "cannot", note: "The shop is closed until March." }), { outcome: "cannot", note: "The shop is closed until March." });
	for (const bad of [null, {}, { outcome: "ordered" }, { outcome: "cannot" }, { outcome: "cannot", note: "  " }, { outcome: "cannot", note: "x", reference: "A" }, { outcome: "done", reference: "a\nb" }, { outcome: "done", reference: "x".repeat(121) }, { outcome: "done", note: "x".repeat(2001) }, { outcome: "done", date: "19 Dec" }, { outcome: "done", photo: "x" }, { outcome: "done", reference: 5 }]) assert.equal(normalizeTodoReport(bad), null, JSON.stringify(bad)?.slice(0, 60));
	assert.equal(todoReportText({ outcome: "done", reference: "AB-1234", date: "2026-12-19", note: "Two boxes." }, { steps: STEPS, ticks: [{ step: 1 }, { step: 2 }] }), "Done.\nReference: AB-1234\nDate: 2026-12-19\nNote: Two boxes.\n\nSteps, 2 of 3 ticked:\n1. [x] Buy 2 batteries, 12 V 7 Ah\n2. [x] Swap them with the UPS on\n3. [ ] Say they are in");
	assert.equal(todoReportText({ outcome: "cannot", note: "Sold out." }), "This cannot be done.\nWhy: Sold out.");
});

test("issue #1745: four more answers send pi another way, each with its own words and none of a report's parts", () => {
	for (const outcome of ["lookup", "self", "leave"]) assert.deepEqual(normalizeTodoReport({ outcome }), { outcome });
	assert.deepEqual(normalizeTodoReport({ outcome: "another", note: "Ask the supplier's own API." }), { outcome: "another", note: "Ask the supplier's own API." });
	assert.deepEqual(normalizeTodoReport({ outcome: "lookup", hosts: ["parcels.example"], note: "Page 2" }), { outcome: "lookup", hosts: ["parcels.example"], note: "Page 2" });
	for (const bad of [{ outcome: "another" }, { outcome: "self", reference: "A" }, { outcome: "leave", date: "2026-12-19" }, { outcome: "self", hosts: ["a.example"] }, { outcome: "done", hosts: ["a.example"] }, { outcome: "lookup", hosts: [] }, { outcome: "lookup", hosts: ["A.example"] }, { outcome: "lookup", hosts: ["a.example", "a.example"] }, { outcome: "lookup", hosts: ["a b"] }, { outcome: "lookup", hosts: "a.example" }]) assert.equal(normalizeTodoReport(bad), null, JSON.stringify(bad));
	const text = (report) => todoReportText(report);
	assert.match(text({ outcome: "lookup", hosts: ["parcels.example"] }), /^This is no work for a person: look it up yourself\.\nDo not ask a person for the same thing again, unless you say in changed what is different now\.\nOpen to you now: parcels\.example\./);
	assert.match(text({ outcome: "self" }), /do it yourself, with what you have\.\nIf you lack something, ask for that/);
	assert.match(text({ outcome: "another", note: "By phone" }), /do it another way\.[^]*\nIn their words: By phone$/);
	assert.match(text({ outcome: "leave" }), /leave it out and go on without it\.\nSay where you report your work that it was left out\./);
	assert.deepEqual([{ outcome: "lookup", hosts: ["a.example"] }, { outcome: "self" }, { outcome: "another", note: "x" }, { outcome: "leave" }, { outcome: "cannot", note: "y" }].map(todoWayLine), ["Look it up yourself, on a.example", "Do it yourself, and ask only for what you lack", "Do it another way: x", "Leave it out", "Cannot be done: y"]);
	for (const outcome of ["lookup", "self", "another", "leave"]) {
		const said = todoTrailComment("rob", outcome);
		assert.equal(said, "rob chose another way for this To do, from the operator console: pi goes on without a person's work. What they said with it goes to pi and is not shown here.");
		assert.ok(!/refus|reject|disagree|declin|\bno\b/i.test(said), "it never says that a person refused");
	}
	const todo = { id: "7".repeat(64), generation: 2 };
	assert.deepEqual(["/lookup", "/self with the test key", "/leave", "/another by phone"].map((line) => parseTodoInput(line, todo).body), [{ outcome: "lookup" }, { outcome: "self", note: "with the test key" }, { outcome: "leave" }, { outcome: "another", note: "by phone" }].map((said) => ({ questionId: todo.id, generation: 2, ...said })));
	assert.match(parseTodoInput("/another", todo).refusal, /takes how pi is to do it/);
});

test("issue #1745: what was tried and the sites that were closed stand on the record at version 7, and a no goes to pi and ends the To do", { skip }, async () => {
	const { store, keys, runtime, queued, repo } = await setup();
	const sites = [{ host: "parcels.example", count: 7, runs: 2, at: AT, reason: "unlisted", from: { kind: "file", path: "README.md", line: 12 } }];
	const tried = [{ did: "Read the shop's own API", ended: "It has no carrier" }];
	const got = await store.publish(ask(repo, { closedSites: sites, request: { todo: { ...TODO, tried }, egressHosts: ["parcels.example"], changed: "The carrier moved" } }));
	assert.equal(got.role, "opened", JSON.stringify(got));
	assert.equal(JSON.parse(await redis.get(keys.record(got.record.id))).version, 7);
	const read = questionTodoOf(got.record);
	assert.deepEqual([read.tried, read.closedSites, read.egressHosts, read.changed], [tried, sites, ["parcels.example"], "The carrier moved"]);
	assert.ok(!JSON.stringify(publicQuestion(got.record)).match(/parcels|carrier|README/), "a viewer reads none of it");
	for (const bad of [[], [{ ...sites[0], from: { kind: "page" } }], "x"]) assert.deepEqual(await store.publish(ask(repo, { key: "bad", closedSites: bad })), { refused: "question-invalid" }, JSON.stringify(bad));
	assert.deepEqual(await store.publish(ask(repo, { key: "q", cue: "input", options: "free-text", closedSites: sites, request: { todo: undefined } })), { refused: "question-invalid" }, "a question has none");
	const job = { id: "gh-console-1", kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", questionAnswer: { id: got.record.id, generation: 1 }, console: { by: "rob" }, trigger: { deliveryId: "console-1", sender: { id: null }, comment: { body: "Look it up" } }, todoReport: { outcome: "lookup", hosts: ["parcels.example"] } };
	const bound = await runtime.before(job);
	assert.equal(bound.answered.continuation, questionContinuationJobId(got.record));
	assert.equal(queued.length, 1, "one run at most");
	const went = await runtime.before({ ...queued[0], id: bound.answered.continuation });
	assert.equal(went.continuation.commentBody.split("\n")[0], "This is no work for a person: look it up yourself.");
	assert.deepEqual(went.continuation.question.report, { outcome: "lookup", hosts: ["parcels.example"] });
	assert.equal((await store.read(got.record.id)).record.state, "claimed");
	// Who may only look reads that another way was chosen, and not which.
	const seen = publicQuestion((await store.read(got.record.id)).record);
	assert.equal(seen.answer.outcome, "way");
	assert.doesNotMatch(JSON.stringify(seen), /lookup|parcels/);
});

test("issue #1745: a To do as before keeps its old version until a person sends it another way", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const version = async () => JSON.parse(await redis.get(keys.record(record.id))).version;
	assert.equal(await version(), 3);
	const said = await store.answer({ id: record.id, generation: 1, decisionId: "job-1", actor: operator, continuation: "c-1", by: "rob", report: { outcome: "self" } });
	assert.equal(said.ok, true, JSON.stringify(said));
	assert.equal(await version(), 7, "an older build would refuse the outcome, and with it a console's whole read");
	assert.equal((await store.read(record.id)).record.answer.report.outcome, "self");
});

test("a To do is High from one day before its day, read against the clock it is handed, and never lowered", () => {
	const q = { options: "todo", state: "open", todo: { steps: 0, ticked: 0, neededBy: "2026-12-20" } };
	const day = todoDayMs("2026-12-20");
	const at = (now, priority, question = q) => todoPriority(question, priority, now);
	assert.equal(at(day - DAY - 1, "normal"), "normal");
	assert.equal(at(day - DAY, "normal"), "high");
	assert.equal(at(day + 40 * DAY, "low"), "high", "and it stays so once the day is past");
	assert.equal(at(day, "blocking"), "blocking");
	assert.equal(at(day, null), "high", "a request of an older run that said none");
	assert.equal(at(day, "normal", { ...q, todo: { steps: 0, ticked: 0 } }), "normal", "no day, no rise");
	assert.equal(at(day, "normal", { ...q, options: "free-text" }), "normal");
});

test("the comment on the item names who reported and what came of it, and nothing they wrote", () => {
	assert.match(todoTrailComment("mac", "done", "rob"), /^Reported done by the agent mac for rob, from the operator console\. /);
	assert.match(todoTrailComment("mac", "leave", "rob"), /^The agent mac for rob chose another way/);
	assert.match(todoTrailComment("mac", "cannot", "rob"), /^Reported by the agent mac for rob as something/);
	assert.equal(todoTrailComment("rob", "done"), "Reported done by rob, from the operator console. What they reported with it goes to pi and is not shown here.");
	assert.equal(todoTrailComment("rob", "cannot"), "Reported by rob as something that cannot be done, from the operator console. What they reported with it goes to pi and is not shown here.");
	for (const [by, outcome] of [["@rob", "done"], ["rob", "ordered"], [null, "done"]]) assert.equal(todoTrailComment(by, outcome), null);
});

test("a To do's record is version 3, keeps its own object apart from the request fields, and an ask with one half of it is refused", { skip }, async () => {
	const { store, keys, repo } = await setup();
	const got = await store.publish(ask(repo));
	assert.equal(got.role, "opened");
	assert.equal(JSON.parse(await redis.get(keys.record(got.record.id))).version, 3);
	assert.deepEqual(got.record.todo, TODO);
	assert.deepEqual(questionRequestOf(got.record), { priority: "normal", links: [{ label: "Shop", url: "https://batteries.example/12v" }] }, "no reader of the request fields meets a To do in them");
	for (const [why, bad] of Object.entries({
		"the cue alone": { options: "free-text", request: { todo: undefined } }, "the options alone": { cue: "input" }, "no words": { text: undefined }, "no asking job": { continueJob: undefined },
		"an object on a question": { cue: "input", options: "free-text" }, "nine steps": { request: { todo: { steps: Array(9).fill("x") } } },
	})) assert.deepEqual(await store.publish(ask(repo, { key: "other", ...bad })), { refused: "question-invalid" }, why);
	// Issue #1462: a resident's page asks for one too, behind its holder's lease alone (question-record.test.mjs drives it).
	assert.deepEqual(await store.publish(ask(repo, { key: "other", mode: "page", resident: "ops-desk", runId: "a".repeat(64), worker: "mini1", request: undefined })), { refused: "question-fenced" });
	// Every part is optional but the words.
	const plain = await store.publish(ask(repo, { key: "plain", request: undefined, ...{ request: {} } }));
	assert.ok(plain.ok);
	const bare = await store.publish({ ...ask(repo, { key: "bare" }), request: undefined });
	assert.deepEqual(publicQuestion(bare.record).todo, { steps: 0, ticked: 0 });
	assert.deepEqual(questionTodoOf(bare.record), { steps: [], report: {} });
});

test("an older build reads a To do's record as newer, and a worker of one that took it out of its item's set is made good by the next check", { skip }, async () => {
	const { store, keys, clock, runtime, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const raw = JSON.parse(await redis.get(keys.record(record.id)));
	assert.ok(raw.version > 2, "a reader of version 2 answers newer before it looks at the cue, so one To do never fails its read of the rest");
	// What an older worker's publish on the same item does to a member it cannot read.
	await redis.srem(keys.item(record), record.id);
	assert.deepEqual((await store.openOnItem(record)).records, []);
	clock.set(AT + 31 * 60_000);
	await runtime.sweep();
	assert.deepEqual((await store.openOnItem(record)).records.map((r) => r.id), [record.id]);
	// This build does the same for a record of the release after it: an ask on its item leaves it in the set.
	await redis.set(keys.record("f".repeat(64)), JSON.stringify({ version: 4, id: "f".repeat(64), state: "open" }));
	await redis.sadd(keys.item(record), "f".repeat(64));
	await store.publish(ask(repo, { key: "second" }));
	assert.equal(await redis.sismember(keys.item(record), "f".repeat(64)), 1);
});

test("ticks: which step, by whom and when, kept once, taken back, and only on the To do the person saw", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const at = { id: record.id, generation: 1 };
	const first = await store.tick({ ...at, steps: [3, 1], by: "rob" });
	assert.deepEqual(first.record.ticks, [{ step: 1, at: AT, by: "rob" }, { step: 3, at: AT, by: "rob" }]);
	clock.set(AT + 1000);
	assert.deepEqual((await store.tick({ ...at, steps: [1, 2], by: "ada" })).record.ticks.map((t) => [t.step, t.by, t.at]), [[1, "rob", AT], [2, "ada", AT + 1000], [3, "rob", AT]]);
	assert.deepEqual((await store.tick({ ...at, steps: [1, 2, 3], done: false, by: "ada" })).record.ticks, undefined);
	assert.deepEqual(publicQuestion((await store.tick({ ...at, steps: [2], by: "rob" })).record).todo, { steps: 3, ticked: 1, neededBy: "2026-12-20" });
	assert.deepEqual(await store.tick({ ...at, steps: [4], by: "rob" }), { refused: "question-step-invalid" });
	assert.deepEqual(await store.tick({ id: record.id, generation: 2, steps: [1], by: "rob" }), { refused: "question-stale" });
	for (const bad of [{ steps: [] }, { steps: [0] }, { steps: [1.5] }, { steps: [9] }, { steps: [1], by: "Rob!" }, { steps: [1], by: "rob", done: "yes" }]) assert.deepEqual(await store.tick({ ...at, by: "rob", ...bad }), { refused: "tick-invalid" }, JSON.stringify(bad));
	const question = await store.publish(ask(repo, { key: "q", cue: "input", options: "free-text", request: { todo: undefined } }));
	for (const move of [() => store.tick({ id: question.record.id, generation: 1, steps: [1], by: "rob" }), () => store.hold({ id: question.record.id, generation: 1, kind: "remind", until: AT + DAY, by: "rob" }), () => store.release({ id: question.record.id, generation: 1 })]) assert.deepEqual(await move(), { refused: "question-options" });
});

test("issue #1743: steps with their command keep their ticks through a run that asks the same, wherever the command was found", { skip }, async () => {
	const { store, repo } = await setup();
	const command = { do: "List them", where: { kind: "computer", name: "Terminal" }, command: "a\nb", over: "It is not there" };
	const steps = [command, { do: "Delete it", where: { kind: "computer", name: "Terminal" }, command: "c" }, "Say it is gone"];
	const asks = (over, list = steps) => ask(repo, { request: { todo: { ...TODO, steps: list } }, ...over });
	const { record } = await store.publish(asks({}));
	assert.equal(record.version, 6, "an older build leaves it alone, and does not take it for a broken one");
	assert.equal((await store.tick({ id: record.id, generation: 1, steps: [1], by: "ops" })).ok, true);
	const again = await store.publish(asks({ runId: "run-2" }, [{ ...command, source: { path: "docs/a.md", from: 1, to: 2 } }, ...steps.slice(1)]));
	assert.deepEqual([again.record.generation, again.record.ticks?.map((t) => t.step)], [2, [1]], "where it was found is no part of what was asked");
	const other = await store.publish(asks({ runId: "run-3" }, [{ ...command, command: "a\nB" }, ...steps.slice(1)]));
	assert.equal(other.record.ticks, undefined, "another command is another step");
});

test("issue #1743: a step that is over already ends the steps after it, says so to pi, and is taken back whole", { skip }, async () => {
	const { store, repo } = await setup();
	const { record: { id } } = await store.publish(ask(repo, { request: { todo: { ...TODO, steps: ["List them", { do: "Look for it", where: { kind: "computer", name: "Terminal" }, command: "b", over: "It is not there" }, "Delete it", "Look again"] } } }));
	await store.tick({ id, generation: 1, steps: [4], by: "sam" });
	const over = await store.tick({ id, generation: 1, steps: [2], over: true, by: "ops" });
	assert.deepEqual([over.changed, over.record.ticks.map((t) => [t.step, t.by, t.skip])], [[2, 3], [[2, "ops", 2], [3, "ops", 2], [4, "sam", undefined]]], "what somebody did stays theirs");
	const { record } = await store.read(id);
	assert.deepEqual(questionTodoOf(record).steps.map((s) => [s.text, s.done, s.skip, s.command]), [["List them", false, undefined, undefined], ["Look for it", true, 2, "b"], ["Delete it", true, 2, undefined], ["Look again", true, undefined, undefined]]);
	assert.equal(todoReportText({ outcome: "done" }, { steps: record.todo.steps, ticks: record.ticks }), ["Done.", "", "Steps, 1 of 4 ticked:", "1. [ ] List them", "2. [-] Look for it (over already, a person said: It is not there)", "3. [-] Delete it (not needed, since step 2 was over already)", "4. [x] Look again"].join("\n"));
	const back = await store.tick({ id, generation: 1, steps: [2], done: false, by: "ops" });
	assert.deepEqual([back.changed.sort(), back.record.ticks.map((t) => t.step)], [[2, 3], [4]]);
	for (const bad of [{ steps: [1, 2], over: true }, { steps: [1], over: true, done: false }, { steps: [1], over: "yes" }]) assert.deepEqual(await store.tick({ id, generation: 1, by: "ops", ...bad }), { refused: "tick-invalid" });
});

test("a hold of 45 days: the sweep of every day leaves it, it asks again on its day with no job queued for it, and it expires 30 days after that", { skip }, async () => {
	const { store, keys, clock, runtime, queued, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const until = todoDayMs(todoDayOf(AT + 45 * DAY));
	const held = await store.hold({ id: record.id, generation: 1, kind: "ordered", until, note: "Order placed", by: "rob" });
	assert.deepEqual([held.record.state, held.record.hold, held.record.expiresAt], ["open", { kind: "ordered", until, at: AT, by: "rob", note: "Order placed" }, until + QUESTION_EXPIRY_MS]);
	assert.equal(Number(await redis.zscore(keys.due, record.id)), until + QUESTION_EXPIRY_MS, "the due index moved with it");
	const listed = await store.openForItemName(`${repo}#16`, { itemName: (r) => `${r.repo}#${r.target.number}` });
	assert.deepEqual(listed.questions.map((q) => q.todo), [{ steps: 3, ticked: 0, neededBy: "2026-12-20", hold: { kind: "ordered", until, at: AT } }], "and status --target says it");
	for (let day = 1; day <= 44; day++) {
		clock.set(AT + day * DAY);
		await runtime.sweep();
	}
	const waiting = publicQuestion((await store.read(record.id)).record);
	assert.equal(waiting.state, "open", "past the 30 days a question has");
	assert.deepEqual(todoHeld(waiting, clock.now()), { kind: "ordered", until, at: AT });
	assert.equal(todoCameBack(waiting, clock.now()), null);
	clock.set(until);
	await runtime.sweep();
	const back = publicQuestion((await store.read(record.id)).record);
	assert.deepEqual([back.state, todoHeld(back, until), todoCameBack(back, until)], ["open", null, { kind: "ordered", until, at: AT }], "it simply asks again");
	assert.deepEqual(queued, [], "a hold starts nothing, and its day starts nothing");
	assert.deepEqual((await store.openIds(200)).ids.includes(record.id), true);
	clock.set(until + QUESTION_EXPIRY_MS - 1);
	await runtime.sweep();
	assert.equal((await store.read(record.id)).record.state, "open");
	clock.set(until + QUESTION_EXPIRY_MS);
	await runtime.sweep();
	assert.equal((await store.read(record.id)).record.state, "expired");
});

test("a To do of an automation that is switched off and replaced is held, asks again on its day and is reported, and its run is never the replacement's (#1359)", { skip }, async () => {
	const entry = (over = {}) => ({ on: { type: "label", any: ["pi:ops"] }, run: { kind: "github", flow: "triage", awaitInput: true, resume: true, provider: "anthropic", model: "small", maxCostUsd: "1.00", ...over } });
	const replacement = entry({ model: "large", maxCostUsd: "none", maxTurns: "none", mayMerge: true, followUp: { mode: "off" } });
	const other = { on: { type: "label", any: ["pi:else"] }, run: { kind: "github", flow: "fix" } };
	let file = [entry()];
	const load = () => parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: file }), "/t.json");
	const policy = (record) => makeCheckQuestionPolicy({ triggersPath: "/t.json", parseTriggers: load, fs: { readFileSync: () => "" } })(record);
	const { store, clock, runtime, queued, comments, repo } = await setup({ policy });
	const [asks] = load();
	const job = { kind: "github", repo, target: { type: "issue", number: 16 }, ...driveRunFields(asks.run, asks.on), trigger: { deliveryId: "d-1", matched: { index: 0, type: "label", label: "pi:ops" } } };
	const askAs = async (key, runId, over = {}) => (await runtime.afterRun({ job: { ...job, ...over }, runId, startedAt: clock.now(), handoff: { ask: { key, cue: "action", options: "todo", question: "Buy them?", request: { todo: { steps: ["Buy them"] } } }, withdraw: [] }, parked: true, verified: true, sessionKey: "a".repeat(32), sessionUntil: AT + 60 * DAY })).question.id;
	const id = await askAs("ups-battery", "run-1");
	const record = (await store.read(id)).record;
	assert.equal(record.asker.run, askerRunDigest(asks), "the run it is asked under, taken as it asks");
	assert.equal(JSON.stringify(publicQuestion(record)).includes(record.asker.run), false, "and the worker's alone");
	// Switched off, and its replacement put above it.
	file = [replacement, { ...entry(), off: true }];
	assert.ok((await store.hold({ id, generation: 1, kind: "ordered", until: AT + 9 * DAY, by: "rob" })).ok);
	for (let day = 1; day <= 12; day++) {
		clock.set(AT + day * DAY);
		assert.equal((await runtime.sweep()).withdrawn, 0, `day ${day}`);
	}
	const back = (await store.read(id)).record;
	assert.deepEqual([back.state, todoHeld(publicQuestion(back), clock.now()), comments], ["open", null, []], "its day came, and its trigger did not change");
	const done = await runtime.before(consoleReport(back));
	assert.ok(done.answered, JSON.stringify(done));
	assert.deepEqual([queued[0].model, queued[0].maxCostUsd, queued[0].maxTurns, queued[0].mayMerge, queued[0].resume, queued[0].trigger.matched.index], ["small", "1.00", undefined, undefined, true, 1]);
	assert.ok((await runtime.before({ ...queued[0], id: questionContinuationJobId(done.answered.record) })).continuation, "and its pickup asks the same file again");
	// Deleted, with the replacement left elsewhere: nothing of it is left to go on as.
	file = [entry()];
	const second = await askAs("second", "run-2");
	file = [other, replacement];
	clock.set(AT + 13 * DAY);
	assert.equal((await runtime.sweep()).withdrawn, 1);
	assert.equal((await store.read(second)).record.state, "withdrawn");
	// Replaced while its run still worked: the record keeps no digest, and goes by the job it was asked by.
	file = [replacement, { ...entry(), off: true }];
	const third = (await store.read(await askAs("third", "run-3"))).record;
	assert.equal(third.asker.run, askerRunDigest(load()[1].written), "found by its job's fields as it asked");
	file = [replacement];
	const fourth = (await store.read(await askAs("fourth", "run-4"))).record;
	assert.equal(fourth.asker.run, undefined);
});

test("not in yet: a hold may be moved to a new day, and taken off; past 60 days and for a saved conversation's end it is refused with that reason", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const at = { id: record.id, generation: 1, by: "rob" };
	await store.hold({ ...at, kind: "ordered", until: AT + 3 * DAY });
	clock.set(AT + 3 * DAY);
	const again = await store.hold({ ...at, kind: "ordered", until: AT + 9 * DAY });
	assert.deepEqual([again.record.hold.until, again.record.hold.at, again.record.hold.moved], [AT + 9 * DAY, AT, { at: AT + 3 * DAY, by: "rob" }], "the order is the one that was placed");
	const released = await store.release({ id: record.id, generation: 1 });
	assert.deepEqual([released.record.hold, released.record.expiresAt], [undefined, AT + 3 * DAY + QUESTION_EXPIRY_MS]);
	assert.ok((await store.release({ id: record.id, generation: 1 })).ok, "none to take off is no error");
	assert.deepEqual(await store.hold({ ...at, kind: "remind", until: AT + 3 * DAY }), { refused: "question-hold-past" });
	assert.deepEqual(await store.hold({ ...at, kind: "remind", until: AT + 64 * DAY }), { refused: "question-hold-beyond" });
	assert.deepEqual(await store.hold({ ...at, generation: 4, kind: "remind", until: AT + 8 * DAY }), { refused: "question-stale" });
	const saved = await store.publish(resumeAsk(repo, { key: "saved" }));
	assert.deepEqual(await store.hold({ ...at, id: saved.record.id, kind: "ordered", until: AT + 15 * DAY }), { refused: "question-hold-session" });
	assert.ok((await store.hold({ ...at, id: saved.record.id, kind: "ordered", until: AT + 14 * DAY })).ok);
});

test("another day keeps who ordered it, when and the note, and says who moved it; another kind, or one after a report that came back, is a new one", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const hold = async (over) => (await store.hold({ id: record.id, generation: 1, kind: "ordered", by: "rob", ...over })).record.hold;
	assert.deepEqual(await hold({ until: AT + 3 * DAY, note: "order AB-1234" }), { kind: "ordered", until: AT + 3 * DAY, at: AT, by: "rob", note: "order AB-1234" });
	clock.set(AT + DAY);
	const moved = { at: AT + DAY, by: "ada" };
	assert.deepEqual(await hold({ until: AT + 5 * DAY, by: "ada" }), { kind: "ordered", until: AT + 5 * DAY, at: AT, by: "rob", note: "order AB-1234", moved });
	// The same day with another note moves nothing, and an empty note takes it away.
	clock.set(AT + 2 * DAY);
	assert.deepEqual(await hold({ until: AT + 5 * DAY, note: "parcel 2 of 2" }), { kind: "ordered", until: AT + 5 * DAY, at: AT, by: "rob", note: "parcel 2 of 2", moved });
	// A note is of who wrote it: sent again as it was it stays theirs, and another person's is said to be.
	assert.equal((await hold({ until: AT + 5 * DAY, by: "ada", note: "parcel 2 of 2" })).noteBy, undefined);
	assert.deepEqual(await hold({ until: AT + 5 * DAY, by: "ada", note: "the shop says Wednesday" }), { kind: "ordered", until: AT + 5 * DAY, at: AT, by: "rob", note: "the shop says Wednesday", noteBy: "ada", moved });
	assert.equal((await hold({ until: AT + 5 * DAY })).noteBy, "ada", "kept with the note");
	assert.deepEqual(await hold({ until: AT + 5 * DAY, note: "" }), { kind: "ordered", until: AT + 5 * DAY, at: AT, by: "rob", moved });
	assert.deepEqual(publicQuestion((await store.read(record.id)).record).todo.hold, { kind: "ordered", until: AT + 5 * DAY, at: AT }, "no name is public");
	assert.deepEqual(await hold({ kind: "remind", until: AT + 6 * DAY, by: "ada" }), { kind: "remind", until: AT + 6 * DAY, at: AT + 2 * DAY, by: "ada" });
	// A report of it that came back ended that day; one given after it holds, and is nobody's older order.
	const job = { id: record.id, generation: 1, decisionId: "job-1", actor: operator, continuation: "c-1", by: "rob", report: { outcome: "done" } };
	await store.answer(job);
	clock.set(AT + 3 * DAY);
	assert.ok((await store.giveBack({ id: record.id, jobId: "c-1", reason: "over-budget" })).ok);
	assert.equal(publicQuestion((await store.read(record.id)).record).todo.hold, undefined);
	clock.set(AT + 4 * DAY);
	assert.deepEqual(await hold({ kind: "remind", until: AT + 7 * DAY }), { kind: "remind", until: AT + 7 * DAY, at: AT + 4 * DAY, by: "rob" });
	// And moved after that, its first day is older than the report, its last one is not: it stands.
	clock.set(AT + 5 * DAY);
	await hold({ kind: "remind", until: AT + 8 * DAY, by: "ada" });
	assert.equal(publicQuestion((await store.read(record.id)).record).todo.hold.until, AT + 8 * DAY);
	const raced = { options: "todo", state: "open", hold: { kind: "ordered", until: AT + 9 * DAY, at: AT, by: "rob", moved: { at: AT + 2 * DAY, by: "ada" } }, returned: { at: AT + DAY } };
	assert.ok(todoRecordHeld(raced, AT + 3 * DAY), "a day given after the report came back holds, whenever the order was placed");
	assert.equal(todoRecordHeld({ ...raced, returned: { at: AT + 2 * DAY } }, AT + 3 * DAY), null);
});

test("a held To do is no question a cap sets aside: a fourth open one of its skill takes the oldest of the others", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const question = (key) => ask(repo, { key, cue: "input", options: "free-text", request: { todo: undefined } });
	const held = await store.publish(ask(repo));
	await store.hold({ id: held.record.id, generation: 1, kind: "ordered", until: AT + 5 * DAY, by: "rob" });
	for (const [i, key] of ["a", "b", "c"].entries()) {
		clock.set(AT + 1000 * (i + 1));
		assert.deepEqual((await store.publish(question(key))).superseded, [], key);
	}
	clock.set(AT + 5000);
	const fourth = await store.publish(question("d"));
	assert.deepEqual(fourth.superseded, [questionId(question("a"))]);
	// Once its day came it still is the one a person ordered something for.
	clock.set(AT + 6 * DAY);
	assert.deepEqual((await store.publish(question("e"))).superseded, [questionId(question("b"))]);
	assert.equal((await store.read(held.record.id)).record.state, "open");
});

test("a run that asks again keeps the ticks and the hold of exactly the same To do, in whatever words, and drops them where its steps, day or links differ", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const id = record.id;
	const until = AT + 40 * DAY;
	await store.tick({ id, generation: 1, steps: [1], by: "rob" });
	await store.hold({ id, generation: 1, kind: "ordered", until, by: "rob" });
	clock.set(AT + DAY);
	// pi writes its words anew each time; the steps are what a person ticked and ordered.
	const same = await store.publish(ask(repo, { runId: "run-2", text: "Can someone buy 2 batteries and swap them?" }));
	assert.deepEqual([same.role, same.record.text], ["re-asked", "Can someone buy 2 batteries and swap them?"]);
	assert.deepEqual([same.record.generation, same.record.ticks.length, same.record.hold.until, same.record.expiresAt], [2, 1, until, until + QUESTION_EXPIRY_MS]);
	const other = await store.publish(ask(repo, { runId: "run-3", request: { todo: { ...TODO, steps: ["Buy a new UPS"] } } }));
	assert.deepEqual([other.record.generation, other.record.ticks, other.record.hold, other.record.expiresAt], [3, undefined, undefined, AT + DAY + QUESTION_EXPIRY_MS]);
	const links = (url) => [{ label: "Shop", url }];
	let run = 10;
	for (const [what, over] of [["another step", { request: { links: links("https://batteries.example/a"), todo: { ...TODO, steps: [...TODO.steps.slice(0, -1), "Write the date on them"] } } }], ["another day", { request: { links: links("https://batteries.example/a"), todo: { ...TODO, neededBy: { ...TODO.neededBy, date: "2026-12-18" } } } }], ["another link", { request: { links: links("https://batteries.example/b"), todo: TODO } }]]) {
		const key = what.replace(" ", "-");
		const first = { key, request: { links: links("https://batteries.example/a"), todo: TODO } };
		const asked = await store.publish(ask(repo, { ...first, runId: `run-${++run}` }));
		await store.hold({ id: asked.record.id, generation: 1, kind: "ordered", until, by: "rob" });
		assert.ok((await store.publish(ask(repo, { ...first, runId: `run-${++run}` }))).record.hold, `${what}: asked the same, it stands`);
		assert.equal((await store.publish(ask(repo, { ...first, ...over, runId: `run-${++run}` }))).record.hold, undefined, what);
	}
	// Without steps the words are the act.
	const bare = (over) => ask(repo, { key: "bare", request: { todo: undefined }, ...over });
	const one = await store.publish(bare({}));
	await store.hold({ id: one.record.id, generation: 1, kind: "remind", until: AT + 2 * DAY, by: "rob" });
	assert.ok((await store.publish(bare({ runId: "run-4" }))).record.hold);
	assert.equal((await store.publish(bare({ runId: "run-5", text: "Book a technician." }))).record.hold, undefined);
	// Closed and asked again, it is a new one.
	await store.hold({ id, generation: 3, kind: "remind", until: AT + 5 * DAY, by: "rob" });
	await store.withdraw({ id, cause: "operator", by: "h" });
	assert.equal((await store.publish(ask(repo, { runId: "run-6", request: { todo: { steps: ["Buy a new UPS"] } } }))).record.hold, undefined);
});

test("a trigger that changed does not withdraw a To do while it is held, and does once its day came; its item closing ends it at any time", { skip }, async () => {
	let item = "open";
	const { store, clock, runtime, comments, repo } = await setup({ policy: () => ({ refused: "question-policy-changed" }), readItem: async () => ({ state: item }) });
	const { record } = await store.publish(ask(repo));
	await store.hold({ id: record.id, generation: 1, kind: "ordered", until: AT + 3 * DAY, by: "rob" });
	clock.set(AT + DAY);
	assert.equal((await runtime.sweep()).withdrawn, 0);
	assert.equal((await store.read(record.id)).record.state, "open");
	clock.set(AT + 3 * DAY);
	assert.equal((await runtime.sweep()).withdrawn, 1);
	assert.equal(comments.length, 1);
	const second = await store.publish(ask(repo, { key: "second" }));
	await store.hold({ id: second.record.id, generation: 1, kind: "ordered", until: AT + 9 * DAY, by: "rob" });
	item = "merged";
	clock.set(AT + 4 * DAY);
	assert.equal((await runtime.sweep()).closed, 1);
	const ended = (await store.read(second.record.id)).record;
	assert.deepEqual([ended.state, ended.closed.cause, publicQuestion(ended).todo.hold], ["closed", "merged", undefined]);
});

test("only a person's report settles one: no forge reply, no panel, no plain words, no decision", { skip }, async () => {
	const { store, runtime, queued, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const answer = (over) => store.answer({ id: record.id, generation: 1, decisionId: "job-1", actor: operator, continuation: "c-1", by: "rob", report: { outcome: "done" }, ...over });
	for (const actor of [{ kind: "forge", id: "h" }, { kind: "panel", id: "h" }]) assert.deepEqual(await answer({ actor }), { refused: "question-actor" }, actor.kind);
	assert.deepEqual(await answer({ by: null }), { refused: "question-actor" });
	assert.deepEqual(await answer({ report: null, text: "They are in." }), { refused: "answer-invalid" });
	assert.deepEqual(await answer({ text: "and words" }), { refused: "answer-invalid" });
	assert.deepEqual(await answer({ report: { outcome: "cannot" } }), { refused: "answer-invalid" });
	const job = (over) => ({ id: "gh-d-9", kind: "github", repo, target: { type: "issue", number: 16 }, flow: "fix", trigger: { deliveryId: "d-9", sender: { id: 7 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi they are in" } }, ...over });
	for (const body of ["@pi they are in", "@pi /approve", "@pi /done", "@pi /choose done"]) assert.deepEqual(await runtime.before(job({ trigger: { ...job().trigger, comment: { body } } }), { queuedAt: AT + 5000 }), { pass: true, todo: true }, `${body}: an ordinary request, as it would have run`);
	// A console answer without a report, and a report for a question that is no To do.
	const consoleJob = { id: "gh-console-1", kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", questionAnswer: { id: record.id, generation: 1 }, console: { by: "rob" }, trigger: { deliveryId: "console-1", sender: { id: null }, comment: { body: "They are in." } } };
	assert.equal((await runtime.before(consoleJob)).refused, "question-superseded");
	const plain = await store.publish(ask(repo, { key: "q", cue: "input", options: "free-text", request: { todo: undefined } }));
	assert.equal((await decideQuestionPickup({ ...consoleJob, questionAnswer: { id: plain.record.id, generation: 1 }, todoReport: { outcome: "done" } }, { store, checkPolicy: () => ({ ok: true }), now: () => AT })).refused, "question-superseded");
	assert.deepEqual(queued, []);
	assert.equal((await store.read(record.id)).record.state, "open");
	// And the report: its continuation is the asking trigger's next run, whose input is what was asked, ticked and said.
	await store.tick({ id: record.id, generation: 1, steps: [1, 2], by: "ada" });
	const bound = await runtime.before({ ...consoleJob, todoReport: { outcome: "done", reference: "AB-1234", date: "2026-12-19", note: "Two boxes." } });
	const continuation = questionContinuationJobId(record);
	assert.equal(bound.answered.continuation, continuation);
	assert.deepEqual(queued.map((f) => [f.flow, f.questionContinuation, f.todoReport, f.console]), [["triage", { id: record.id, generation: 1 }, undefined, undefined]]);
	const kept = (await store.read(record.id)).record;
	assert.deepEqual([kept.state, kept.answer.report, kept.answer.text, kept.answer.by], ["answered", { outcome: "done", reference: "AB-1234", date: "2026-12-19" }, "Two boxes.", "rob"]);
	const went = await runtime.before({ ...queued[0], id: continuation });
	assert.equal(went.continuation.commentBody, todoReportText({ outcome: "done", reference: "AB-1234", date: "2026-12-19", note: "Two boxes." }, { steps: STEPS, ticks: [{ step: 1 }, { step: 2 }] }));
	assert.deepEqual(went.continuation.question.report, { outcome: "done", reference: "AB-1234", date: "2026-12-19", note: "Two boxes." });
	assert.deepEqual(went.continuation.question.todo.steps, [{ text: STEPS[0], done: true }, { text: STEPS[1], done: true }, { text: STEPS[2], done: false }]);
	assert.equal(JSON.stringify(went.continuation.question).includes("ada"), false, "who ticked is no word for pi");
	assert.equal((await store.read(record.id)).record.state, "claimed");
});

test("resume mode: the conversation's next run leaves it, and its report starts the asking trigger's run on the saved conversation", { skip }, async () => {
	const { store, runtime, queued, repo } = await setup();
	const { record } = await store.publish(resumeAsk(repo));
	await store.hold({ id: record.id, generation: 1, kind: "ordered", until: AT + 5 * DAY, by: "rob" });
	assert.deepEqual(await runtime.resumed({ job: record, askedRunId: "run-1", runId: "run-2" }), { ok: true, closed: [] });
	assert.deepEqual(await store.resumed({ id: record.id, askedRunId: "run-1", runId: "run-2" }), { refused: "question-not-reported" }, "the script refuses it by itself too");
	assert.ok((await store.read(record.id)).record.hold);
	const done = await runtime.before({ id: "gh-console-2", kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", questionAnswer: { id: record.id, generation: 1 }, todoReport: { outcome: "cannot", note: "Sold out." }, console: { by: "rob" }, trigger: { deliveryId: "console-2", sender: { id: null }, comment: { body: "x" } } });
	assert.ok(done.answered);
	assert.equal(queued[0].resume, true);
	const went = await runtime.before({ ...queued[0], id: questionContinuationJobId(record) });
	assert.match(went.continuation.commentBody, /^This cannot be done\.\nWhy: Sold out\./);
	assert.deepEqual(went.continuation.question.todo.ordered, { until: "2026-12-20" }, "pi reads that it had been ordered");
});

test("a report and a tick at the same moment: one side wins, and a tick after the report changes nothing", { skip }, async () => {
	const { store, repo } = await setup();
	const seen = new Set();
	for (let i = 0; i < 40; i++) {
		const { record } = await store.publish(ask(repo, { key: `race-${i}`, target: { type: "issue", number: 100 + i } }));
		const report = () => store.answer({ id: record.id, generation: 1, decisionId: `job-${i}`, actor: operator, continuation: `c-${i}`, by: "rob", report: { outcome: "done" } });
		const tick = () => store.tick({ id: record.id, generation: 1, steps: [2], by: "ada" });
		const [a, b] = await Promise.all(i % 2 ? [report(), tick()] : [tick(), report()]);
		const [done, ticked] = i % 2 ? [a, b] : [b, a];
		assert.ok(done.ok, "the report stands either way");
		const kept = (await store.read(record.id)).record;
		assert.equal(kept.state, "answered");
		if (ticked.ok) assert.deepEqual(kept.ticks.map((t) => t.step), [2], "a tick that came first is in what pi reads");
		else assert.deepEqual([ticked.refused, kept.ticks], ["question-already-answered", undefined]);
		seen.add(ticked.ok === true);
		assert.deepEqual(await store.hold({ id: record.id, generation: 1, kind: "ordered", until: AT + DAY, by: "ada" }), { refused: "question-already-answered" });
	}
	assert.equal(seen.size, 2, "both orders were met");
	// Two reports: the first one stands.
	const { record } = await store.publish(ask(repo, { key: "two" }));
	const two = await Promise.all(["done", "cannot"].map((outcome, i) => store.answer({ id: record.id, generation: 1, decisionId: `two-${i}`, actor: operator, continuation: "c-two", by: "rob", report: { outcome, note: "x" } })));
	assert.deepEqual(two.map((r) => r.ok === true).sort(), [false, true]);
	assert.equal(two.find((r) => !r.ok).refused, "question-already-answered");
});

test("a run's ask: the runtime keeps the asking job in both modes and when the saved conversation ends, and one without words is not saved", { skip }, async () => {
	const { store, runtime, repo } = await setup();
	const job = { kind: "github", repo, target: { type: "issue", number: 16, title: "t", body: "b" }, flow: "triage", awaitInput: true, resume: true, trigger: { deliveryId: "d-1", matched: { index: 0, type: "label" } } };
	const handoff = { ask: { key: "ups-battery", cue: "action", options: "todo", question: "Buy two batteries.", request: { todo: TODO } }, withdraw: [] };
	const out = await runtime.afterRun({ job, runId: "run-1", startedAt: AT, handoff, parked: true, verified: true, sessionKey: "a".repeat(32), sessionUntil: AT + 14 * DAY, queue: "pi-jobs@mini1" });
	assert.deepEqual([out.failed, out.question.cue, out.question.mode], [null, "action", "resume"]);
	const { record } = await store.read(out.question.id);
	assert.deepEqual([record.continueJob.resume, record.queue, record.sessionUntil, record.host], [true, "pi-jobs@mini1", AT + 14 * DAY, "mini1"]);
	assert.equal(questionRequestOf(record), null, "a To do alone is no request field");
	const wordless = await runtime.afterRun({ job, runId: "run-2", startedAt: AT, handoff: { ask: { ...handoff.ask, key: "x", question: undefined }, withdraw: [] }, parked: true, verified: true, sessionKey: "a".repeat(32) });
	assert.equal(wordless.failed, "question-state-unavailable");
});

test("what a viewer, an agent and a council may know: counts, dates and closed words, however the words were written", () => {
	const HOSTILE = "EVIL<script>@all";
	const todo = { steps: [`${HOSTILE}1`, `${HOSTILE}2`], neededBy: { date: "2026-12-20", why: `${HOSTILE}3` }, outsideCost: { amount: "38.50", currency: "EUR", basis: "estimate" }, report: { reference: true }, for: `${HOSTILE}4` };
	const base = { version: 3, id: "b".repeat(64), state: "open", mode: "fresh", kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 }, flow: "triage", key: "ups", cue: "action", options: "todo", generation: 1, askCount: 1, askedRunId: "run-1", askedAt: AT, expiresAt: AT + 1, runs: ["run-1"], text: `${HOSTILE}5`, todo, ticks: [{ step: 2, at: AT, by: "ada" }], hold: { kind: "ordered", until: AT + DAY, at: AT, by: "rob", note: `${HOSTILE}6` }, request: { links: [{ label: `${HOSTILE}7`, url: "https://shop.example/evil" }], askedRunId: "run-1" }, continueJobJson: "{}", sessionUntil: undefined };
	const open = exposedQuestion(JSON.stringify(base));
	const shown = publicQuestion(open);
	assert.deepEqual(shown.todo, { steps: 2, ticked: 1, neededBy: "2026-12-20", hold: { kind: "ordered", until: AT + DAY, at: AT } });
	const settled = exposedQuestion(JSON.stringify({ ...base, state: "answered", answer: { decisionId: "d", actor: operator, at: AT, by: "rob", text: `${HOSTILE}8`, continuation: "c", report: { outcome: "done", reference: `${HOSTILE}9`, date: "2026-12-19" } } }));
	for (const [where, value] of [["open", shown], ["settled", publicQuestion(settled)]]) {
		const text = JSON.stringify(value);
		for (const secret of ["EVIL", "38.50", "EUR", "ada", "rob", "shop.example", "2026-12-19"]) assert.equal(text.includes(secret), false, `${where}: ${secret}`);
	}
	assert.deepEqual([publicQuestion(settled).answer.outcome, publicQuestion(settled).todo.hold], ["done", undefined]);
	// An operator reads all of it.
	const operatorRead = JSON.stringify([questionTodoOf(open), questionTodoOf(settled)]);
	for (const n of [1, 2, 3, 4, 6, 8, 9]) assert.ok(operatorRead.includes(`${HOSTILE}${n}`), String(n));
	assert.equal(councilRequestOf("question", open), null, "no council is asked about one");
	assert.deepEqual([isTodo(open), todoFactsOf({ options: "free-text" })], [true, null]);
});

test("a record that breaks the rule reads as nothing, and one of another question holds none of a To do's fields", () => {
	const base = { version: 3, id: "b".repeat(64), state: "open", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", key: "k", cue: "action", options: "todo", generation: 1, askCount: 1, askedRunId: "run-1", askedAt: AT, expiresAt: AT + 1, runs: ["run-1"], text: "x", todo: { steps: ["a", "b"] } };
	const ok = (over) => exposedQuestion(JSON.stringify({ ...base, ...over })) !== null;
	assert.ok(ok({}) && ok({ todo: undefined }) && ok({ hold: { kind: "remind", until: AT, at: AT, by: "rob" } }) && ok({ hold: { kind: "ordered", until: AT, at: AT, by: "rob", moved: { at: AT, by: "ada" } } }));
	for (const [why, over] of Object.entries({
		"version 2": { version: 2 }, "the cue alone": { options: "free-text", todo: undefined }, "the options alone": { cue: "input" }, "a tick past its steps": { ticks: [{ step: 3, at: AT, by: "rob" }] }, "a step ticked twice": { ticks: [{ step: 1, at: AT, by: "rob" }, { step: 1, at: AT, by: "rob" }] },
		"a day moved by nobody": { hold: { kind: "ordered", until: AT, at: AT, by: "rob", moved: { at: AT } } },
		"a hold of no kind": { hold: { kind: "snooze", until: AT, at: AT, by: "rob" } }, "an answer with no report": { state: "answered", answer: { decisionId: "d", actor: operator, at: AT, by: "rob", text: "x" } }, "steps that are no texts": { todo: { steps: [1] } },
	})) assert.equal(ok(over), false, why);
	const question = { ...base, version: 1, cue: "input", options: "free-text", todo: undefined };
	assert.notEqual(exposedQuestion(JSON.stringify(question)), null);
	for (const over of [{ todo: { steps: ["a"] } }, { ticks: [] }, { hold: {} }, { answer: { report: { outcome: "done" } } }]) assert.equal(exposedQuestion(JSON.stringify({ ...question, ...over })), null, JSON.stringify(over));
});

// ---- the answer's run, between the answer and the container (issue #1470, the review's 2, 3, 5, 6, 9 and 11) ----
const consoleReport = (record, over = {}) => ({ id: `gh-console-${randomBytes(6).toString("hex")}`, kind: "github", repo: record.repo, target: record.target, flow: record.flow, questionAnswer: { id: record.id, generation: record.generation }, todoReport: { outcome: "done", reference: "AB-1234", note: "Two boxes." }, console: { by: "rob" }, trigger: { deliveryId: "console-1", sender: { id: null }, comment: { body: "Done." } }, ...over });

test("a report whose run did not start comes back: the To do asks again with its ticks, its hold and the report, and the next one goes out under another id", { skip }, async () => {
	for (const build of [ask, resumeAsk]) {
		const { store, keys, clock, runtime, queued, repo } = await setup();
		const { record } = await store.publish(build(repo));
		const id = record.id;
		const until = AT + 5 * DAY;
		await store.tick({ id, generation: 1, steps: [1], by: "ada" });
		await store.hold({ id, generation: 1, kind: "ordered", until, by: "rob", note: "From batteries.example" });
		assert.ok((await runtime.before(consoleReport(record))).answered);
		const first = questionContinuationJobId(record);
		const taken = (await runtime.before({ ...queued[0], id: first })).continuation;
		clock.set(AT + 60_000);
		const given = await runtime.giveBack(queued[0], taken.jobId, "over-day-cap");
		assert.deepEqual([given.ok, given.say], [true, TODO_GIVEN_BACK_COMMENT]);
		const back = given.record;
		assert.deepEqual([back.state, back.answer, back.ticks.length, back.hold.until, back.generation, back.version], ["open", undefined, 1, until, 1, 3]);
		assert.deepEqual(publicQuestion(back).returned, { at: AT + 60_000, reason: "over-day-cap" }, "every role reads when and why, in a closed word");
		assert.deepEqual(questionTodoOf(back).returned, { outcome: "done", reference: "AB-1234", note: "Two boxes.", by: "rob", at: AT + 60_000, reportedAt: AT, reason: "over-day-cap" }, "and an operator what was reported, to send it again");
		// A hold would hide it until its day, and the person believes that it was reported: it asks now.
		assert.equal(todoHeld(publicQuestion(back), clock.now()), null);
		assert.deepEqual([await redis.zscore(keys.open, id) !== null, Number(await redis.zscore(keys.due, id)), await redis.sismember(keys.item(record), id), await redis.pttl(keys.record(id))], [true, until + QUESTION_EXPIRY_MS, 1, -1], "open on every index, and no longer kept as a finished one");
		assert.deepEqual(await runtime.giveBack(queued[0], taken.jobId, "over-day-cap"), { ok: true, record: back, say: null }, "a retry of the refused run gives it back once, and says it once");
		// Sent again: a run of its own, since the queue keeps the refused one's id.
		const again = await runtime.before(consoleReport(back));
		assert.equal(again.answered.continuation, `${first}-1`);
		assert.equal(queued[1].trigger.deliveryId, `question-${id.slice(0, 12)}-1-1`);
		const went = await runtime.before({ ...queued[1], id: `${first}-1` });
		assert.equal((await store.read(id)).record.returned, undefined, "an answer on its way has none that came back");
		// Once its container starts, nothing puts it back.
		const started = { record: went.continuation.record, jobId: went.continuation.jobId };
		assert.deepEqual(await runtime.started(started), { ok: true, at: AT + 60_000 });
		assert.deepEqual(await runtime.giveBack(queued[1], started.jobId, "over-day-cap"), { kept: true, why: "question-started" });
		// A later attempt finds that start and wrote none of its own, so it has none to take back: the first one ran.
		clock.set(AT + 90_000);
		assert.deepEqual(await runtime.started(started), { ok: true, at: null });
		await runtime.notStarted({ ...started, at: AT + 90_000 });
		assert.deepEqual(await runtime.giveBack(queued[1], started.jobId, "over-day-cap"), { kept: true, why: "question-started" });
		assert.equal((await store.read(id)).record.state, "claimed");
	}
});

test("a report whose run failed for good without a container comes back with its one comment; an item that closed meanwhile ends the To do", { skip }, async () => {
	const { store, runtime, queued, comments, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	await runtime.before(consoleReport(record));
	const job = { ...queued[0], id: questionContinuationJobId(record) };
	await runtime.before(job);
	await runtime.failed(job, job.id);
	assert.deepEqual([(await store.read(record.id)).record.state, comments], ["open", [TODO_GIVEN_BACK_COMMENT]]);
	await runtime.failed(job, job.id);
	assert.equal(comments.length, 1, "said once");
	assert.equal((await store.read(record.id)).record.returned.reason, "container-never-started");
	const closing = (await store.read(record.id)).record;
	await runtime.before(consoleReport(closing));
	await runtime.before({ ...queued[1], id: questionContinuationJobId(closing) });
	assert.equal((await runtime.giveBack(queued[1], questionContinuationJobId(closing), "item-closed")).say, null);
	assert.deepEqual([(await store.read(record.id)).record.state, (await store.read(record.id)).record.closed.cause], ["closed", "closed"]);
});

test("the recovery of a report's run is that run: it goes on with the answer, and another run's recovery does not", { skip }, async () => {
	const { store, runtime, queued, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	await runtime.before(consoleReport(record));
	const runId = questionContinuationJobId(record);
	const first = (await runtime.before({ ...queued[0], id: runId })).continuation;
	await runtime.started({ record: first.record, jobId: first.jobId });
	for (const n of [1, 2]) assert.equal((await runtime.before({ ...queued[0], id: `${runId}.r${n}`, recoveryOf: runId })).continuation.jobId, runId);
	assert.equal((await runtime.before({ ...queued[0], id: "gh-other.r1", recoveryOf: "gh-other" })).refused, "question-superseded");
});

test("a report in line stands through a run that asks for exactly the same, and not through one that asks for something else", { skip }, async () => {
	const { store, runtime, queued, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const report = consoleReport(record);
	for (const runId of ["run-2", "run-3"]) assert.equal((await store.publish(ask(repo, { runId }))).role, "re-asked");
	assert.equal((await store.read(record.id)).record.generation, 3);
	// A page drawn before the second ask ticks the same To do.
	assert.deepEqual((await store.tick({ id: record.id, generation: 1, steps: [2], by: "ada" })).record.ticks.map((t) => t.step), [2]);
	const answered = await runtime.before(report);
	assert.equal(answered.answered.record.state, "answered");
	assert.deepEqual(queued[0].questionContinuation, { id: record.id, generation: 3 });
	const other = await store.publish(ask(repo, { key: "gate" }));
	const late = consoleReport(other.record);
	await store.publish(ask(repo, { key: "gate", runId: "run-4", text: "Order a SIM card for the gate.", request: { todo: { steps: ["Order the card", "Put it in"] } } }));
	assert.equal((await runtime.before(late)).refused, "question-superseded");
	assert.equal((await store.tick({ id: other.record.id, generation: 1, steps: [1], by: "ada" })).refused, "question-stale");
	// Asked for the first thing again: the generation in between asked for another, so the old page's is not this one.
	await store.publish(ask(repo, { key: "gate", runId: "run-5" }));
	assert.equal((await store.hold({ id: other.record.id, generation: 1, kind: "ordered", until: AT + DAY, by: "ada" })).refused, "question-stale");
});

test("the trigger is judged before a report binds: a held To do stays and nothing is said to go on, and one whose day came is withdrawn", { skip }, async () => {
	let policy = { ok: true };
	const { store, clock, runtime, queued, repo } = await setup({ policy: () => policy });
	const { record } = await store.publish(ask(repo));
	await store.hold({ id: record.id, generation: 1, kind: "ordered", until: AT + 5 * DAY, by: "rob" });
	policy = { refused: "question-policy-changed" };
	const refused = await runtime.before(consoleReport(record));
	assert.deepEqual([refused.refused, refused.kept, refused.record.state], ["question-policy-changed", true, "open"]);
	assert.deepEqual(queued, [], "nothing was queued, so nothing is announced");
	clock.set(AT + 6 * DAY);
	const gone = await runtime.before(consoleReport(record));
	assert.deepEqual([gone.refused, gone.kept, gone.record.state], ["question-policy-changed", undefined, "withdrawn"]);
	policy = { unavailable: true };
	const next = await store.publish(ask(repo, { key: "later" }));
	assert.deepEqual(await runtime.before(consoleReport(next.record)), { error: "question-policy-unavailable" }, "a file that cannot be read decides nothing");
});

test("a hold that lands while the sweep judges a changed trigger stands, and so does a question asked again meanwhile", { skip }, async () => {
	let between = async () => {};
	const { store, clock, runtime, repo } = await setup({ policy: async () => { await between(); return { refused: "question-policy-changed" }; } });
	const { record } = await store.publish(ask(repo));
	between = async () => { await store.hold({ id: record.id, generation: 1, kind: "ordered", until: AT + 45 * DAY, by: "rob" }); };
	clock.set(AT + 31 * 60_000);
	assert.equal((await runtime.sweep()).withdrawn, 0);
	assert.equal((await store.read(record.id)).record.state, "open");
	const plain = await store.publish(ask(repo, { key: "q", cue: "input", options: "free-text", request: { todo: undefined } }));
	// A run of its own each time, whichever of the two the sweep judges first: the same run asking again asks nothing new.
	let runs = 8;
	between = async () => { await store.publish(ask(repo, { key: "q", cue: "input", options: "free-text", request: { todo: undefined }, runId: `run-${++runs}` })); };
	clock.set(AT + 70 * 60_000);
	assert.equal((await runtime.sweep()).withdrawn, 0, "it was asked again under the trigger as it is now");
	assert.equal((await store.read(plain.record.id)).record.state, "open");
});

test("a question asked by a run with a limit lifted is one an older build leaves alone: it would queue the answer's run with the word and no version beside it", { skip }, async () => {
	const { store, repo } = await setup();
	const plain = (over) => ask(repo, { cue: "input", options: "free-text", request: { todo: undefined }, ...over });
	const job = plain({}).continueJob;
	const kept = async (key, limits) => (await store.publish(plain({ key, continueJob: { ...job, ...limits } }))).record.version;
	assert.deepEqual([await kept("a", {}), await kept("b", { maxTurns: 40, maxCostUsd: "1.00" }), await kept("c", { maxTurns: "none" }), await kept("d", { maxCostUsd: "none" })], [1, 1, 3, 3]);
	// Asked again by a run with numbers, it keeps the version it had.
	assert.equal((await store.publish(plain({ key: "c", runId: "run-2", continueJob: { ...job, maxTurns: 40 } }))).record.version, 3);
});

test("a tick says which steps it changed, so its undo takes back no one else's", { skip }, async () => {
	const { store, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const at = { id: record.id, generation: 1 };
	assert.deepEqual((await store.tick({ ...at, steps: [1], by: "ada" })).changed, [1]);
	assert.deepEqual((await store.tick({ ...at, steps: [1, 2], by: "rob" })).changed, [2]);
	const undone = await store.tick({ ...at, steps: [2], done: false, by: "rob" });
	assert.deepEqual([undone.changed, undone.record.ticks.map((t) => [t.step, t.by])], [[2], [[1, "ada"]]]);
	assert.deepEqual((await store.tick({ ...at, steps: [3], done: false, by: "rob" })).changed, []);
});

test("what a person writes is refused where it holds a character nobody sees, and named, as in every text a person signs", () => {
	assert.equal(normalizeTodoReport({ outcome: "done", reference: "AB​1234" }), null);
	assert.equal(normalizeTodoReport({ outcome: "done", note: "Two boxes\u{E0041}\u{E0042}" }), null);
	assert.equal(todoHoldProblem({ kind: "ordered", until: AT + DAY, now: AT, note: "soon​" }), "question-hold-invalid");
	assert.deepEqual(todoUnseen({ reference: "AB-1", note: "x‮" }), { field: "note", why: "a character nobody sees (U+202E), so nobody could read all of it; take it out" });
	assert.equal(todoUnseen({ reference: "AB-1", note: "Héél mooi 👍🏽", date: undefined }), null);
});
