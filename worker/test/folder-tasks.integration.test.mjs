import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { FOLDER_KEPT_MS, FOLDER_SIZE_SAID_BYTES, FOLDER_WRITING_MS, askPutBackStep, folderTaskPending, keptStaysStep, putBackStep, puttingBackStep, FOLDER_NOTE_BYTES, FOLDER_TASKS_PROJECT_MAX, FOLDER_TASK_SAME_MS, FOLDER_APPLY_ASK_MS, FOLDER_TASK_ASK_MS, againStep, appliedStep, applyingStep, askApplyStep, changeStep, dropStep, endedStep, folderNoteOf, folderTaskCountKey, folderRunEnd, folderTaskFacts, folderTaskFields, folderTaskJobId, folderTaskOf, folderTaskOfJob, folderTaskState, makeFolderTasks, queuedStep, undoneStep , answeredStep, folderPauseOf, folderTaskAsks, questionOverStep, questionStep } from "../src/folder-tasks.mjs";
import { LOCAL_ITEM_RE, localItemOf, localShort, parseLocalItem } from "../src/local-item.mjs";
import { makeQueue } from "../src/queue.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";

// Issue #1358, a task with no forge (INT-FOLDER-TASKS), over a real Valkey: its number, its words, and each step once.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the folder task tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const START = Date.UTC(2026, 11, 13, 12);
const DIGEST = "d".repeat(64);
const EXPECTED = "e".repeat(64);
const FIELDS = { project: "ops", folder: "/srv/site", by: "ops", title: "Shrink the images", body: "On the home page.", flow: "tidy", uncommitted: true };
const CHANGE = { state: "waiting", n: 1, host: "mini1", at: new Date(START).toISOString(), digest: DIGEST, files: 2, added: 1, removed: 0, bytes: 100, was: 900, list: [{ path: "img/a.png", how: "changed" }, { path: "b.txt", how: "added" }], blocked: [] };

async function world(t) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-ft-${randomUUID()}` });
	const redis = await queue.client;
	const key = `test-ft-${randomUUID()}`;
	t.after(async () => {
		const keys = await redis.keys(`${key}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.close();
	});
	const w = { at: START, redis, key };
	const make = () => makeFolderTasks({ redis, now: () => w.at, key });
	Object.assign(w, { tasks: make(), other: make() });
	/** A task whose run ended with a change that waits. */
	w.waiting = async (over = {}, change = {}) => {
		const { item } = await w.tasks.add({ ...FIELDS, title: `T ${randomUUID()}`, ...over });
		await w.tasks.step(item, (task, at) => queuedStep(task, { host: "mini1", jobId: folderTaskJobId(item, 1), at }));
		await w.tasks.step(item, (task) => changeStep(task, 1, { change: { ...CHANGE, ...change }, said: "I shrank them." }));
		await w.tasks.step(item, (task, at) => endedStep(task, 1, { at, outcome: "completed", reason: "stop", ran: true, changed: true }));
		return item;
	};
	return w;
}

test("a reference is a project's and its number, and no folder's run or forge item reads as one", () => {
	assert.deepEqual([localItemOf("ops", 15), localShort("local:ops#15"), parseLocalItem("local:ops#15")], ["local:ops#15", "ops-15", { project: "ops", number: 15 }]);
	for (const not of ["local:ops", "local:Ops#1", "local:ops#0", "local:ops#01", "local:my site#1", "github:acme/web#1", "ops-15", "local:ops#15 ", "local:ops#15\n", "local:../x#1", null, 7]) assert.ok(!LOCAL_ITEM_RE.test(String(not)) && parseLocalItem(not) === null, String(not));
	assert.deepEqual([localItemOf("a b", 1), localItemOf("ops", 1.5), localItemOf("ops", -1), localShort("x")], [null, null, null, null]);
	assert.equal(folderTaskJobId("local:ops#15", 2), "folder-task-ops-15-2");
	assert.deepEqual([folderTaskOfJob({ kind: "local", folderTask: { item: "local:ops#15", n: 2 } }), folderTaskOfJob({ kind: "github", folderTask: { item: "local:ops#15", n: 2 } }), folderTaskOfJob({ kind: "local", folderTask: { item: "x", n: 2 } }), folderTaskOfJob({ kind: "local" })], [{ item: "local:ops#15", n: 2 }, null, null, null]);
});

test("a task with no turn limit is a record of version 2, so an older release leaves it alone instead of dropping its options (#1456)", { skip }, async (t) => {
	const w = await world(t);
	const options = { provider: "anthropic", model: "claude-haiku-5-5", image: "pi-job:5.6.0" };
	const stored = async (item) => JSON.parse(await w.redis.hget(w.key, item));
	const { item } = await w.tasks.add({ ...FIELDS, options: { ...options, maxTurns: "none" } });
	assert.equal((await stored(item)).v, 2, "a reader of 1 takes the word for an option it cannot read, and the task for one with no options at all");
	assert.deepEqual((await w.tasks.read(item)).options, { ...options, maxTurns: "none" });
	await w.tasks.step(item, (task, at) => queuedStep(task, { host: "mini1", jobId: folderTaskJobId(item, 1), at }));
	assert.deepEqual([(await stored(item)).v, (await stored(item)).options], [2, { ...options, maxTurns: "none" }], "and every later write keeps both");
	const { item: number } = await w.tasks.add({ ...FIELDS, title: "Another", options: { ...options, maxTurns: 40 } });
	assert.equal((await stored(number)).v, 1, "a number stays what every release reads");
	assert.equal(folderTaskOf(JSON.stringify({ ...(await stored(number)), v: 5 })), null, "a later release's is nobody's here");
});

test("what a person asks for is judged: words, a skill's name, and options of this task alone", () => {
	const of = (over) => folderTaskFields({ ...FIELDS, doneWhen: "It is smaller", ...over });
	assert.deepEqual(of({}).fields, { project: "ops", folder: "/srv/site", by: "ops", title: "Shrink the images", body: "On the home page.\n\n## Done when\n\n- It is smaller", flow: "tidy", uncommitted: true });
	assert.deepEqual(of({ provider: "anthropic", model: "claude-haiku-5-5", maxTurns: 12, image: "pi-job:5.6.0" }).fields.options, { provider: "anthropic", model: "claude-haiku-5-5", maxTurns: 12, image: "pi-job:5.6.0" });
	for (const bad of [{ title: "" }, { title: "a\nb" }, { flow: "../x" }, { flow: undefined }, { maxTurns: 0 }, { model: "x" }, { image: "a b" }, { body: "x".repeat(70_000) }]) assert.equal(typeof of(bad).refusal, "string", JSON.stringify(bad).slice(0, 60));
	assert.equal(of({ uncommitted: "yes" }).fields.uncommitted, undefined);
	assert.deepEqual([folderNoteOf(undefined), folderNoteOf("  one\r\ntwo "), folderNoteOf("")], [{ note: null }, { note: "one\ntwo" }, { note: null }]);
	for (const bad of ["x".repeat(FOLDER_NOTE_BYTES + 1), "a\u0007", 7]) assert.ok(folderNoteOf(bad).refusal);
	// Issue #1242: what nobody sees is refused where it is typed, in each of a person's words, and named.
	for (const [over, field] of [[{ title: "Shrink\u200b" }, "Title"], [{ body: "a\u202eb" }, "Your text"], [{ doneWhen: "smaller\u2060" }, "Done when"]]) assert.match(of(over).refusal, new RegExp(`^${field} holds a character nobody sees \\(U\\+`), field);
	assert.match(folderNoteOf("Smaller\u200b still").refusal, /^what you tell pi holds a character nobody sees \(U\+200B\)/);
	assert.deepEqual(folderNoteOf("Smaller\u200b still", { stored: true }), { note: "Smaller\u200b still" }, "and one that was taken before that is read as it is");
});

test("the number never goes back and is never given twice: twenty at once, after one is gone, and after an older copy of the counter", { skip }, async (t) => {
	const w = await world(t);
	const got = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? w.tasks : w.other).add({ ...FIELDS, title: `Task ${i}` })));
	assert.deepEqual(got.map((g) => parseLocalItem(g.item).number).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
	await w.redis.hdel(w.key, "local:ops#20");
	assert.equal((await w.tasks.add({ ...FIELDS, title: "Next" })).item, "local:ops#21", "a number that is free again is not given again");
	assert.equal((await w.tasks.add({ ...FIELDS, project: "op", folder: "/srv/other", title: "Other" })).item, "local:op#1", "each project its own");
	await w.redis.hset(folderTaskCountKey(w.key), "ops", 3);
	assert.equal((await w.tasks.add({ ...FIELDS, title: "After a restore" })).item, "local:ops#20");
	assert.equal((await w.tasks.add({ ...FIELDS, title: "And again" })).item, "local:ops#22", "no task is written over");
});

test("the same words on the same folder are one task while it is open, for half an hour; another folder, other words or a closed one are not", { skip }, async (t) => {
	const w = await world(t);
	const both = await Promise.all([w.tasks.add(FIELDS), w.other.add({ ...FIELDS, by: "kim" })]);
	assert.deepEqual(both.map((b) => b.outcome).sort(), ["added", "same"]);
	assert.equal(both[0].item, both[1].item);
	assert.equal(await w.tasks.sameAs(FIELDS), both[0].item);
	assert.equal((await w.tasks.add({ ...FIELDS, folder: "/srv/b" })).outcome, "added");
	assert.equal((await w.tasks.add({ ...FIELDS, body: "Other" })).outcome, "added");
	// Issue #1697: and so is one with other pictures, or with other words under the same one.
	const pictures = [{ id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600 }];
	for (const [given, outcome] of [[pictures, "added"], [[{ ...pictures[0], id: `task-${"12".repeat(16)}` }], "same"], [[{ ...pictures[0], says: "The old page" }], "added"], [[{ ...pictures[0], digest: "ef".repeat(32) }], "added"]]) assert.equal((await w.tasks.add({ ...FIELDS, pictures: given })).outcome, outcome);
	await w.tasks.step(both[0].item, (task, at) => endedStep(task, 1, { at, why: "no-host" }));
	await w.tasks.step(both[0].item, (task, at) => dropStep(task, { by: "ops", at }));
	assert.equal(await w.tasks.sameAs(FIELDS), null);
	assert.equal((await w.tasks.add(FIELDS)).outcome, "added");
	w.at += FOLDER_TASK_SAME_MS;
	assert.ok(Number(await w.redis.pttl((await w.redis.keys(`${w.key}:same:*`))[0])) <= FOLDER_TASK_SAME_MS);
});

test("so many open and no more, of one project and of all; a closed one makes room, and goes as a work record does", { skip }, async (t) => {
	const w = await world(t);
	const items = [];
	for (let i = 0; i < FOLDER_TASKS_PROJECT_MAX; i += 1) items.push((await w.tasks.add({ ...FIELDS, title: `T${i}` })).item);
	assert.deepEqual(await w.tasks.add({ ...FIELDS, title: "One more" }), { outcome: "project-full" });
	assert.equal((await w.tasks.add({ ...FIELDS, project: "web", title: "Other" })).outcome, "added");
	await w.tasks.step(items[0], (task, at) => endedStep(task, 1, { at, why: "no-host" }));
	await w.tasks.step(items[0], (task, at) => dropStep(task, { by: "ops", at }));
	assert.equal((await w.tasks.add({ ...FIELDS, title: "One more" })).outcome, "added");
	w.at += WORK_KEPT_MS + 1;
	await w.tasks.tidy();
	const left = (await w.tasks.rows()).map((r) => r.item);
	assert.ok(!left.includes(items[0]) && left.includes(items[1]), "an open one is kept however old");
});

test("one Apply, whoever presses: two at once, another change than the one shown, one that is held back, and a run on its way", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.waiting();
	const press = (tasks, over = {}) => tasks.step(item, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at, ...over }));
	assert.equal(await press(w.tasks, { digest: "e".repeat(64) }), null, "what was shown is another change");
	const both = await Promise.all([press(w.tasks), press(w.other)]);
	assert.equal(both.filter((b) => b !== null).length, 1);
	assert.deepEqual([both.find(Boolean).change.state, both.find(Boolean).change.expected], ["asked", EXPECTED]);
	const begin = (tasks) => tasks.step(item, (task, at) => applyingStep(task, { digest: DIGEST, at }));
	assert.equal((await Promise.all([begin(w.tasks), begin(w.other)])).filter((b) => b !== null).length, 1, "one host begins it, once");
	assert.equal(await w.tasks.step(item, (task, at) => dropStep(task, { by: "ops", at })), null, "nor is it dropped while it is written");
	assert.equal(await w.tasks.step(item, (task, at) => againStep(task, 1, { by: "ops", on: "folder", at })), null, "nor run again");
	const undone = await w.tasks.step(item, (task, at) => undoneStep(task, { digest: DIGEST, at, why: "changed", path: "img/a.png" }));
	assert.deepEqual([undone.change.state, undone.change.undone.why, folderTaskState(undone)], ["waiting", "changed", "change"]);
	assert.equal(undone.change.expected, undefined);
	const again = await press(w.other);
	assert.equal(again.change.undone, undefined);
	// Its host does not come: from then on nothing is written any more, and a person may say it again.
	w.at += FOLDER_APPLY_ASK_MS + 1;
	const called = await w.tasks.read(item);
	assert.deepEqual([called.change.state, called.change.undone.why], ["waiting", "no-answer"]);
	assert.equal(await begin(w.other), null, "a host that comes late begins nothing");
	assert.equal((await press(w.tasks)).change.state, "asked");
	await begin(w.other);
	const done = await w.tasks.step(item, (task, at) => appliedStep(task, { digest: DIGEST, at }));
	assert.deepEqual([done.change.state, done.closed.how, done.closed.by, folderTaskState(done)], ["applied", "applied", "ops", "closed"]);
	assert.equal(await press(w.tasks), null, "and never twice");
	const held = await w.waiting({}, { blocked: [{ path: "x", why: "link" }] });
	assert.equal(await w.tasks.step(held, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at })), null);
	const busy = await w.waiting();
	await w.tasks.step(busy, (task, at) => againStep(task, 1, { by: "ops", on: "change", note: "Smaller still", at }));
	assert.equal(await w.tasks.step(busy, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at })), null);
});

test("one run at a time, each by its own number: asked again by two, a job that comes back late, and one nobody took", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.waiting();
	const ask = (tasks, n = 1, over = {}) => tasks.step(item, (task, at) => againStep(task, n, { by: "ops", on: "folder", at, ...over }));
	const both = await Promise.all([ask(w.tasks), ask(w.other)]);
	assert.equal(both.filter((b) => b !== null).length, 1, "two that saw run 1 end ask for one run 2");
	const task = await w.tasks.read(item);
	assert.deepEqual([task.run.n, task.run.state, task.change.state], [2, "asked", "waiting"], "with what run 1 made still there");
	assert.equal(await w.tasks.step(item, (x) => changeStep(x, 1, { change: { ...CHANGE, files: 9 } })), null, "run 1 says nothing any more");
	const [one, two] = await Promise.all(["mini1", "mini2"].map((host) => w.tasks.step(item, (x, at) => queuedStep(x, { host, jobId: folderTaskJobId(item, 2), at }))));
	assert.equal([one, two].filter((x) => x !== null).length, 1, "one machine takes it");
	await w.tasks.step(item, (x, at) => endedStep(x, 2, { at, why: "gone" }));
	assert.equal(folderTaskState(await w.tasks.read(item)), "change");
	const none = (await w.tasks.add({ ...FIELDS, title: "Nobody" })).item;
	await w.tasks.step(none, (x, at) => endedStep(x, 1, { at, why: "no-host" }));
	assert.equal(await w.tasks.step(none, (x, at) => againStep(x, 1, { by: "ops", on: "change", at })), null, "there is no change to go on from");
	const late = (await w.tasks.add({ ...FIELDS, title: "Late" })).item;
	w.at += FOLDER_TASK_ASK_MS + 1;
	assert.deepEqual([(await w.tasks.read(late)).run.state, (await w.tasks.read(late)).run.why], ["ended", "no-host"], "whoever reads it");
	assert.equal(await w.tasks.step(late, (x, at) => queuedStep(x, { host: "mini1", jobId: "j", at })), null);
	assert.equal((await ask(w.tasks, 1, {})) ?? (await w.tasks.step(late, (x, at) => againStep(x, 1, { by: "ops", on: "folder", at }))).run.n, 2);
	assert.equal(folderTaskState(await w.tasks.read(none)), "stopped");
});

test("what an Apply kept is put back once, by whoever asks first, while its seven days last; what it left to the person is named beside it, each time once", { skip }, async (t) => {
	const w = await world(t);
	const ID = "0123456789abcdef";
	const LEFT = { id: "a".repeat(16), files: 1, paths: ["index.html"] };
	const applied = async (kept = { id: ID, files: 4, added: 3 }) => {
		const item = await w.waiting();
		await w.tasks.step(item, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at }));
		await w.tasks.step(item, (task, at) => applyingStep(task, { digest: DIGEST, at }));
		await w.tasks.step(item, (task, at) => appliedStep(task, { digest: DIGEST, at, kept }));
		return item;
	};
	const item = await applied();
	const press = (tasks, of = item) => tasks.step(of, (task, at) => askPutBackStep(task, { expected: EXPECTED, by: "kim", at }));
	assert.deepEqual((await w.tasks.read(item)).kept, { id: ID, files: 4, added: 3, at: new Date(w.at).toISOString(), state: "kept" });
	assert.equal((await Promise.all([press(w.tasks), press(w.other)])).filter((b) => b !== null).length, 1, "two people ask once");
	assert.equal(folderTaskPending(await w.tasks.read(item)), "back");
	// Its machine does not begin, and then it begins and is not heard of again: a person may ask again, and it says which of the two it was.
	w.at += FOLDER_APPLY_ASK_MS + 1;
	assert.deepEqual((({ state, undone }) => [state, undone.why])((await w.tasks.read(item)).kept), ["kept", "no-answer"]);
	await press(w.tasks);
	await w.tasks.step(item, (task, at) => puttingBackStep(task, { id: ID, at }));
	assert.equal(await w.tasks.step(item, (task, at) => puttingBackStep(task, { id: ID, at })), null, "begun once");
	w.at += FOLDER_WRITING_MS + 1;
	assert.deepEqual((({ state, undone }) => [state, undone.why])((await w.tasks.read(item)).kept), ["kept", "host-lost"]);
	const stays = await w.tasks.step(item, (task, at) => keptStaysStep(task, { id: ID, at, why: "changed", path: "b.txt", left: LEFT }));
	assert.deepEqual([stays.kept.undone.path, stays.left], ["b.txt", [{ ...LEFT, at: new Date(w.at).toISOString() }]]);
	await press(w.tasks);
	// The machine's own disk says it is back, whatever the record has of it by now.
	const back = await w.tasks.step(item, (task, at) => putBackStep(task, { id: ID, at }));
	assert.deepEqual([back.kept.state, back.kept.by, back.kept.undone, back.kept.expected], ["back", "kim", undefined, undefined]);
	assert.equal(await press(w.tasks), null, "and never twice");
	assert.equal(await w.tasks.step(item, (task, at) => putBackStep(task, { id: ID, at })), null);
	const facts = folderTaskFacts(await w.tasks.read(item));
	assert.deepEqual([facts.kept, facts.back], [1, { files: 4, at: w.at }], "what went back, and what is kept still: counts and a time are all that anyone else reads of it");
	assert.ok(!JSON.stringify(folderTaskFacts(await w.tasks.read(item))).includes("index.html"));

	// What an Apply that did not go in had copied first is named each set once, and goes with its days: the folder lost nothing of it.
	const many = await w.waiting();
	const undone = async (id) => {
		await w.tasks.step(many, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at }));
		return (await w.tasks.step(many, (task, at) => undoneStep(task, { digest: DIGEST, at, why: "write-failed", copies: id && { id, files: 2, bytes: FOLDER_SIZE_SAID_BYTES + 1 } }))).copies;
	};
	assert.equal(await undone(), undefined);
	const said = { id: "c".repeat(16), files: 2, bytes: FOLDER_SIZE_SAID_BYTES + 1, at: new Date(w.at).toISOString() };
	assert.deepEqual([await undone(said.id), await undone(said.id)], [[said], [said]]);
	w.at += FOLDER_KEPT_MS - 1;
	assert.deepEqual((await w.tasks.read(many)).copies, [said]);
	w.at += 2;
	assert.deepEqual([(await w.tasks.read(many)).copies, folderTaskState(await w.tasks.read(many))], [undefined, "change"]);

	// Past seven days it is gone for every reader, what was left as well, and nobody can ask for it.
	const late = await applied();
	await w.tasks.step(late, (task) => ({ ...task, left: [{ ...LEFT, at: new Date(w.at).toISOString() }] }));
	w.at += FOLDER_KEPT_MS;
	assert.equal((await w.tasks.read(late)).kept.state, "kept");
	w.at += 1;
	assert.deepEqual([(await w.tasks.read(late)).kept.state, (await w.tasks.read(late)).left.map((l) => [l.files, l.gone]), await press(w.tasks, late)], ["gone", [[1, true]], null], "and it says so");
	assert.equal(folderTaskFacts(await w.tasks.read(late)).kept, 4, "what was left is counted while it is there");

	// An Apply that was begun and not heard of: the person goes on, and its machine, once back, says what is in, even of a task dropped since.
	const lost = await w.waiting();
	await w.tasks.step(lost, (task, at) => askApplyStep(task, { digest: DIGEST, expected: EXPECTED, by: "ops", at }));
	await w.tasks.step(lost, (task, at) => applyingStep(task, { digest: DIGEST, at }));
	w.at += FOLDER_WRITING_MS;
	assert.equal((await w.tasks.read(lost)).change.state, "applying");
	w.at += 1;
	assert.deepEqual((({ state, undone }) => [state, undone.why])((await w.tasks.read(lost)).change), ["waiting", "host-lost"]);
	for (const left of [LEFT, LEFT, { ...LEFT, id: "b".repeat(16) }]) await w.tasks.step(lost, (task, at) => undoneStep(task, { digest: DIGEST, at, why: "host-stopped", left }));
	assert.deepEqual((await w.tasks.read(lost)).left.map((l) => l.id[0]), ["b", "a"], "a set that is told of twice is one set");
	await w.tasks.step(lost, (task, at) => dropStep(task, { by: "ops", at }));
	assert.equal(await w.tasks.step(lost, (task, at) => undoneStep(task, { digest: DIGEST, at, why: "host-stopped" })), null);
	// What was left to them is named on a dropped task too, which stays dropped; and on one that has another change by now.
	const named = await w.tasks.step(lost, (task, at) => undoneStep(task, { digest: "f".repeat(64), at, why: "host-stopped", left: { ...LEFT, id: "c".repeat(16) } }));
	assert.deepEqual([named.closed.how, named.change.state, named.left.map((l) => l.id[0])], ["dropped", "dropped", ["c", "b", "a"]]);
	const isIn = await w.tasks.step(lost, (task, at) => appliedStep(task, { digest: DIGEST, at, by: "kim", kept: { id: ID, files: 1, added: 0 } }));
	assert.deepEqual([isIn.closed.by, isIn.left.length], ["kim", 3], "by who said Apply, not by who dropped it since");
	assert.deepEqual([isIn.closed.how, isIn.change.state, isIn.change.undone, isIn.kept.files], ["applied", "applied", undefined, 1]);
	assert.equal(await w.tasks.step(lost, (task, at) => appliedStep(task, { digest: "f".repeat(64), at })), null, "of this change, and no other");
	for (const over of [{ kept: { id: "../x", files: 1, at: new Date(START).toISOString(), state: "kept" } }, { kept: { id: ID, files: 0, at: new Date(START).toISOString(), state: "kept" } }, { kept: { id: ID, files: 1, at: new Date(START).toISOString(), state: "sold" } }]) {
		assert.equal(folderTaskOf(JSON.stringify({ ...isIn, ...over })), null, JSON.stringify(over));
	}
	assert.equal(folderTaskOf(JSON.stringify({ ...isIn, left: [{ ...LEFT, at: "x" }, { ...LEFT, paths: ["a\nb", "ok"], at: new Date(START).toISOString() }] })).left[0].paths[0], "ok");
});

test("what anyone may read of a task holds no word of the person's or of pi's, no path and no name", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.waiting({ title: "Secret title" }, { blocked: [{ path: "hidden.txt", why: "link" }] });
	const facts = folderTaskFacts(await w.tasks.read(item));
	const ended = (run, change = null) => ({ run: { n: 1, state: "ended", ...run }, change, closed: null });
	assert.deepEqual([{ outcome: "completed", ran: true }, { outcome: "completed", ran: true, unkept: true }, { outcome: "failed", ran: true }, { outcome: "policy" }, { why: "no-host" }, { state: "queued" }].map((run) => folderRunEnd(ended(run))), ["unchanged", "unkept", "unfinished", "unstarted", "unstarted", null]);
	assert.equal(folderRunEnd(ended({ outcome: "failed", ran: true }, CHANGE)), null, "one that left a change says that, and not how it ended");
	assert.deepEqual(Object.keys(facts).sort(), ["asks", "at", "back", "change", "closed", "end", "jobId", "kept", "n", "since", "state", "why"]);
	assert.deepEqual(facts.change, { state: "waiting", blocked: true, partial: false, undone: false });
	assert.ok(!/Secret|srv|img|hidden|shrank|tidy/.test(JSON.stringify(facts)));
});

test("a stored task is rebuilt from its own fields, and one out of shape is acted on by nobody", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.waiting();
	const raw = JSON.parse(await w.redis.hget(w.key, item));
	const back = (over) => folderTaskOf(JSON.stringify({ ...raw, ...over }));
	assert.deepEqual(back({ extra: 1 }), folderTaskOf(JSON.stringify(raw)));
	for (const over of [{ v: 5 }, { question: { id: "x", generation: 1 } }, { pauseHours: 25 }, { run: { ...raw.run, question: { id: DIGEST, generation: 0 } } }, { item: "github:acme/web#1" }, { project: "web" }, { folder: "srv" }, { folder: "/a\nb" }, { title: "" }, { flow: "a b" }, { run: null }, { run: { ...raw.run, state: "done" } }, { change: { ...CHANGE, digest: "x" } }, { change: { ...CHANGE, host: "a b" } }, { closed: { how: "sold", at: raw.at } }]) assert.equal(back(over), null, JSON.stringify(over).slice(0, 80));
	// Words taken by a release that let a hidden character in are still a task, with its words and its run's.
	const old = back({ title: "Shrink\u200b", body: "a\u2060b", run: { ...raw.run, note: "still\u200b" } });
	assert.deepEqual([old.title, old.body, old.run.note], ["Shrink\u200b", "a\u2060b", "still\u200b"]);
	// What was kept: its names are at most twelve and one line each, and a set of copies out of shape is not said.
	const closed = { how: "applied", at: raw.at, by: "ops" };
	const kept = { id: "0123456789abcdef", files: 20, at: raw.at, state: "kept", bytes: 7, paths: ["a\nb", ...Array.from({ length: 14 }, (_, i) => `f${i}`)] };
	assert.deepEqual((({ bytes, paths }) => [bytes, paths])(back({ closed, kept }).kept), [7, Array.from({ length: 11 }, (_, i) => `f${i}`)]);
	assert.deepEqual((({ bytes, paths }) => [bytes, paths])(back({ closed, kept: { ...kept, bytes: -1, paths: "x" } }).kept), [undefined, undefined]);
	const copy = { id: "0123456789abcdef", files: 2, bytes: 9, at: raw.at };
	assert.deepEqual(back({ copies: [copy, { ...copy, id: "x" }, { ...copy, bytes: 0 }, null] }).copies, [copy]);
	assert.equal(back({ copies: "x" }).copies, undefined);
	assert.deepEqual(back({ change: { ...raw.change, list: [{ path: "a\nb", how: "added" }, { path: "ok", how: "added" }, { path: "x", how: "sold" }] } }).change.list, [{ path: "ok", how: "added" }]);
	await w.redis.hset(w.key, item, "{");
	assert.equal(await w.tasks.read(item), null);
	assert.equal(await w.tasks.step(item, () => assert.fail("never asked")), null);
});

// Issue #1474: a task waits on a question, and its answer makes one run.
const Q = { id: "a".repeat(64), generation: 1 };
const FROM = { on: "change", uncommitted: false };

test("a task with a wait or a question is a record of version 3, which an older release leaves alone, and is a plain one again once neither is on it (#1474)", { skip }, async (t) => {
	const w = await world(t);
	const version = async (item) => JSON.parse(await w.redis.hget(w.key, item)).v;
	const { item } = await w.tasks.add({ ...FIELDS, pauseHours: 1 });
	assert.deepEqual([await version(item), (await w.tasks.read(item)).pauseHours], [3, 1]);
	const plain = await w.waiting();
	assert.equal(await version(plain), 1, "a task that asks nothing is what every release reads");
	await w.tasks.step(plain, (task) => questionStep(task, 1, Q));
	assert.deepEqual([await version(plain), (await w.tasks.read(plain)).question], [3, Q]);
	assert.equal(await w.tasks.step(plain, (task) => questionStep(task, 1, Q)), null, "said twice is one word");
	await w.tasks.step(plain, (task) => questionOverStep(task, Q));
	assert.deepEqual([await version(plain), folderTaskState(await w.tasks.read(plain))], [1, "change"]);
	await w.redis.hset(w.key, "local:ops#9", JSON.stringify({ v: 5, item: "local:ops#9" }));
	assert.deepEqual([await w.tasks.look("local:ops#9"), await w.tasks.look("local:ops#8"), (await w.tasks.look(plain)).task.item], [{ newer: true }, { task: null }, plain]);
});

test("how long its sandbox waits is 1 to 24 whole hours, or not at all", () => {
	for (const none of [undefined, null, "", 0, "0"]) assert.deepEqual(folderPauseOf(none), { hours: null });
	for (const [raw, hours] of [[1, 1], ["24", 24]]) assert.deepEqual(folderPauseOf(raw), { hours });
	for (const bad of [25, "25", -1, 1.5, "1.5", "x", true, {}]) assert.match(folderPauseOf(bad).refusal ?? "", /from 1 to 24, or not at all/, String(bad));
	assert.equal(folderTaskFields({ ...FIELDS, pauseHours: "2" }).fields.pauseHours, 2);
	assert.equal("pauseHours" in folderTaskFields(FIELDS).fields, false);
});

test("while a question waits nothing else is done with the task but its Drop, and the answer makes one run however many look (#1474)", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.waiting();
	await w.tasks.step(item, (task) => questionStep(task, 1, Q));
	const waits = await w.tasks.read(item);
	assert.deepEqual([folderTaskState(waits), folderTaskAsks(waits), folderTaskFacts(waits).asks], ["question", Q, true]);
	const at = w.at;
	assert.ok(!againStep(waits, 1, { by: "ops", on: "folder", at }), "Run it again");
	assert.ok(!askApplyStep(waits, { digest: DIGEST, expected: EXPECTED, by: "ops", at }), "Apply");
	assert.ok(againStep(waits, 1, { by: "ops", on: "folder", over: Q, at }), "a question its reader knows to be over holds nothing back");
	assert.ok(dropStep(waits, { by: "ops", at }).closed);
	const answer = (tasks) => tasks.step(item, (task, now) => answeredStep(task, 1, { question: Q, base: FROM, by: "kim", at: now }));
	const both = await Promise.all([answer(w.tasks), answer(w.other)]);
	assert.equal(both.filter((b) => b !== null).length, 1);
	const next = await w.tasks.read(item);
	assert.deepEqual([next.run.n, next.run.state, next.run.by, next.run.on, next.run.question, folderTaskState(next), folderTaskAsks(next)], [2, "asked", "kim", "change", Q, "asked", null]);
	// It never started: the task waits on the question as before. It ran: nothing waits.
	const ended = (over) => ({ ...next, run: { ...next.run, state: "ended", ...over } });
	assert.deepEqual([folderTaskAsks(ended({ why: "no-host" })), folderTaskAsks(ended({ outcome: "completed", ran: true }))], [Q, null]);
	assert.equal(answeredStep(waits, 1, { question: { ...Q, generation: 2 }, base: FROM, by: "kim", at }), undefined, "another ask than the one answered");
	// Answered while the sandbox still waited, "what it changed" was not known: a run that ended well and changed nothing goes on from the folder, and one whose change was lost starts nothing.
	assert.equal(answeredStep({ ...waits, change: null }, 1, { question: Q, base: FROM, by: "kim", at }).run.on, "folder");
	for (const lost of [{ outcome: "failed" }, { unkept: true }]) assert.equal(answeredStep({ ...waits, change: null, run: { ...waits.run, ...lost } }, 1, { question: Q, base: FROM, by: "kim", at }), undefined, "on a change that is lost");
	// Paused in its sandbox its run is still in line, and a Drop ends it too.
	const paused = { ...waits, change: null, run: { ...waits.run, state: "queued" } };
	assert.ok(dropStep(paused, { by: "ops", at })?.closed);
	assert.ok(!dropStep({ ...paused, question: undefined }, { by: "ops", at }), "a run that works is not dropped");
});
