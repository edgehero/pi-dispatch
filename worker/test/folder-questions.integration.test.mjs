import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { lookAtFolder } from "../src/folder-look.mjs";
import { FOLDER_TASK_AGREE_MS, FOLDER_TASK_LOGIN_MS, folderTaskJobFields, makeFolderTaskTaker } from "../src/folder-task-taker.mjs";
import { makeFolderQuestionPolicy, makeFolderTaskRuntime } from "../src/folder-task-runtime.mjs";
import { FOLDER_TASK_ASK_MS, againStep, answeredStep, changeSetAside, dropStep, folderTaskAsks, folderTaskJobId, folderTaskState, makeFolderTasks } from "../src/folder-tasks.mjs";
import { finishLoginPin, loginPinKey, writeLoginPin } from "../src/login-pins.mjs";
import { makeFolderLoginHere, makeLoginDeps } from "../src/login-runs.mjs";
import { makeLoginUses } from "../src/login-uses.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { makeEndLostPause } from "../src/question-pause-ends.mjs";
import { makeQuestionPauseStore } from "../src/question-pause-store.mjs";
import { makeQuestionStore, QUESTION_CHECK_INTERVAL_MS, questionReturnedOf } from "../src/question-record.mjs";
import { makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { enqueueFolderTaskJob, makeQueue } from "../src/queue.mjs";
import { requestForgeOf } from "../src/request-fields.mjs";
import { makeFindQuestionPause } from "../src/triggers-file.mjs";
import { readTodoPhoto } from "../src/todo-photo.mjs";
import { folderSite, put } from "./helpers/folder-site.mjs";
import { at as machine } from "./helpers/login-host.mjs";

// Issue #1474, a question of a task on a folder: from pi's ask to the run that goes on with the answer, over a real Valkey, a real git and real files.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the folder question tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const SKILL = "---\nname: tidy\ndescription: Tidy the site.\nai-trigger: allow\n---\nTidy it.\n";
const FILES = { "index.html": "<h1>Home</h1>\n", ".gitignore": "node_modules/\n", ".pi/skills/tidy/SKILL.md": SKILL };
const ME = { kind: "operator", id: "host-1:console" };
const FROM = { on: "change", uncommitted: false };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function world(t) {
	const name = `pi-jobs-fq-${randomUUID()}`;
	const queue = makeQueue(parseConnection(url), { name });
	const redis = await queue.client;
	const key = `test-fq-${randomUUID()}`;
	const site = folderSite(FILES);
	const w = { at: Date.UTC(2026, 11, 14, 9), queue, redis, site, logs: [], posted: [], projects: [{ id: "ops", members: [site.folder] }], roots: [site.root], pins: [] };
	t.after(async () => {
		const keys = [...await redis.keys(`${key}*`), ...w.pins];
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const log = (event, fields) => w.logs.push([event, fields]);
	w.tasks = makeFolderTasks({ redis, now: () => w.at, key });
	w.raw = (item) => redis.hget(key, item);
	w.folder = makeFolderTaskRuntime({ tasks: w.tasks, changesDir: site.store, host: "mini1", now: () => w.at, log });
	w.store = makeQuestionStore({ redis, now: () => w.at, prefix: `${key}:q:` });
	w.told = (asked) => w.folder.asked(asked);
	w.questions = makeQuestionRuntime({
		store: w.store, now: () => w.at, host: "mini1", checkPolicy: makeFolderQuestionPolicy({ tasks: w.tasks }), onAsked: (asked) => w.told(asked), onRead: (read) => w.folder.read(read), log,
		enqueueContinuation: async () => assert.fail("a folder's next run is its task's to make"), readItem: async () => assert.fail("no forge is asked"), comment: async (...args) => w.posted.push(args),
	});
	w.takerOf = (over = {}) => makeFolderTaskTaker({
		tasks: w.tasks, host: "mini1", projects: () => w.projects, roots: w.roots, perHour: 9, count: async () => 1, queueName: name, changesDir: site.store, now: () => w.at, log,
		enqueue: (_queue, fields, jobId) => enqueueFolderTaskJob(queue, fields, jobId), jobOf: async (_queue, jobId) => ((await queue.getJob(jobId)) ? { state: "waiting" } : null),
		questions: () => ({ read: (id) => w.store.read(id), giveBack: (...args) => w.questions.giveBack(...args) }), ...over,
	});
	const prepare = makePrepareWorkspace({ jobsDir: join(site.root, "jobs"), folderTasks: w.folder, prepareLocal: prepareLocalWorkspace, log, stageLive: null });
	w.add = async (over = {}) => (await w.tasks.add({ project: "ops", folder: site.folder, by: "ops", title: `Shrink ${randomUUID()}`, body: "On the home page.", flow: "tidy", ...over })).item;
	w.jobOf = async (item) => w.queue.getJob((await w.tasks.read(item)).run.jobId);
	/** The run of `item` that is in line, up to its container, as the processor takes it: `{ job, prepared, taken }`. */
	w.start = async (item) => {
		const job = await w.jobOf(item);
		assert.equal(await w.folder.stands(job.data), true);
		let data = { ...job.data, awaitInput: true };
		let taken = null;
		if (data.questionContinuation) {
			const asked = await w.questions.before({ ...data, id: job.id }, {});
			assert.ok(asked.continuation, JSON.stringify(asked));
			taken = asked.continuation;
			data = { ...data, questionInput: taken.question };
		}
		const prepared = await prepare(data, null, { queueJobId: job.id, ...(taken && { answerWords: taken.commentBody, photo: taken.photo ?? null }) });
		if (taken && !prepared.outcome) await w.questions.started({ record: taken.record, jobId: taken.jobId });
		return { job: { ...job, id: job.id, data }, prepared, taken };
	};
	/** Its end: `ask` is what pi asked last of all, or nothing. */
	w.end = async (item, { job, prepared }, { ask = null, waits = false, outcome = "completed", collected = true } = {}) => {
		const facts = ask === null ? null : await w.questions.afterRun({ job: job.data, runId: job.id, startedAt: w.at - 1000, handoff: { ask, withdraw: [] }, parked: true, verified: true, waits, queue: name });
		if (facts !== null) assert.equal(facts.failed, null);
		if (collected) await w.folder.collect({ job: job.data, prepared, containerRan: true, completed: outcome === "completed" });
		await w.folder.ended({ job, record: { outcome, reason: "stop", exitCode: outcome === "completed" ? 0 : 1, ...(facts?.question && { question: facts.question }) }, final: true });
		return facts?.question ?? null;
	};
	/** A first run that changed the page, installed something git ignores, and asked `ask`. */
	w.asked = async (ask, over = {}) => {
		const item = await w.add(over);
		await w.takerOf().tick();
		const run = await w.start(item);
		put(run.prepared.workspace, "index.html", "<h1>Half</h1>\n");
		put(run.prepared.workspace, "node_modules/x.js", "x\n");
		return { item, run, question: await w.end(item, run, { ask }) };
	};
	w.answer = async (item, over = {}) => {
		const task = await w.tasks.read(item);
		const { record } = await w.store.read(task.question.id);
		return w.store.answer({ id: record.id, generation: record.generation, decisionId: `console-${randomUUID()}`, actor: ME, by: "kim", base: task.run.state === "ended" && task.change ? { ...FROM, of: task.change.n } : FROM, continuation: folderTaskJobId(item, task.run.n + 1), text: "The left one", ...over });
	};
	return w;
}

const SET = { key: "which", cue: "input", options: "free-text", question: "Which battery is in it?" };
const TODO = { key: "battery", cue: "action", options: "todo", question: "Buy the battery and put it in.", request: { todo: { steps: ["Order it", "Put it in"], report: { reference: true, photo: "the label on the old battery" } } } };

test("pi asks, a person answers twice, and one more run goes on in a new copy with the first run's change and the answer", { skip }, async (t) => {
	const w = await world(t);
	const { item, run } = await w.asked(SET);
	const first = readFileSync(join(run.prepared.jobDir, "prompt.md"), "utf8");
	assert.match(first, /ask with await_human_input/);
	assert.doesNotMatch(first, /stop and write there what you need to know/);
	const waits = await w.tasks.read(item);
	assert.deepEqual([folderTaskState(waits), waits.change.state, w.posted], ["question", "waiting", []]);
	await w.takerOf().tick();
	assert.equal((await w.tasks.read(item)).run.n, 1, "an open question starts nothing");

	const both = await Promise.all([w.answer(item), w.answer(item, { text: "The right one" })]);
	assert.equal(both.filter((b) => b.ok).length, 1);
	await Promise.all([w.takerOf().tick(), w.takerOf({ host: "mini2" }).tick(), w.takerOf().tick()]);
	await w.takerOf().tick();
	const next = await w.tasks.read(item);
	assert.deepEqual([next.run.n, next.run.state, next.run.on, next.run.by, folderTaskAsks(next)], [2, "queued", "change", "kim", null]);
	assert.equal((await w.queue.getJobs(["waiting", "delayed", "prioritized"])).filter((j) => j.id.endsWith("-2")).length, 1);

	const second = await w.start(item);
	assert.equal(readFileSync(join(second.prepared.workspace, "index.html"), "utf8"), "<h1>Half</h1>\n", "what the first run changed is in it");
	assert.equal(existsSync(join(second.prepared.workspace, "node_modules")), false);
	const prompt = readFileSync(join(second.prepared.jobDir, "prompt.md"), "utf8");
	const said = both.find((b) => b.ok).record.answer.text;
	assert.match(prompt, /What git ignores, such as installed packages, is not in it/);
	assert.match(prompt, new RegExp(`## The question this run continues[^]*Which battery is in it\\?[^]*### Answer\\n\`\`\`text\\n${said}`));
	assert.doesNotMatch(prompt.slice(prompt.indexOf("## The question")), /comment|issue|this flow/);
	assert.deepEqual((({ key, text }) => [key, text])(JSON.parse(readFileSync(join(second.prepared.jobDir, "event.json"), "utf8")).question), ["which", "Which battery is in it?"]);
	assert.equal(readFileSync(join(w.site.folder, "index.html"), "utf8"), FILES["index.html"], "the folder itself is written by no run");
	assert.equal(JSON.stringify(w.logs).includes("left one") || JSON.stringify(w.logs).includes("battery"), false, "no log holds a word of either");
	await w.end(item, second);
	await w.takerOf().tick();
	const done = await w.tasks.read(item);
	assert.deepEqual([folderTaskState(done), done.question], ["change", undefined], "and it is an ordinary change again");
});

test("an answer is never lost: its run that cannot start gives it back, whatever stopped it, and it can be sent again", { skip }, async (t) => {
	for (const [name, stop] of Object.entries({
		"its folder's machine is away": async (w) => { w.projects = []; await w.takerOf().tick(); await w.takerOf().tick(); w.at += FOLDER_TASK_ASK_MS + 1; },
		"its hosts may start no run there": async (w) => { w.roots = []; await w.takerOf().tick(); await w.takerOf().tick(); w.at += FOLDER_TASK_AGREE_MS + 1; },
	})) await t.test(name, async (st) => {
		const w = await world(st);
		const { item } = await w.asked(SET);
		assert.equal((await w.answer(item)).ok, true);
		await stop(w);
		for (let i = 0; i < 3; i += 1) await w.takerOf().tick();
		const task = await w.tasks.read(item);
		const { record } = await w.store.read(task.question.id);
		assert.deepEqual([record.state, record.returned?.said?.text, folderTaskState(task)], ["open", "The left one", "question"]);
		Object.assign(w, { projects: [{ id: "ops", members: [w.site.folder] }], roots: [w.site.root] });
		assert.equal((await w.answer(item)).ok, true);
		for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
		const again = await w.tasks.read(item);
		assert.deepEqual([again.run.state, again.run.jobId], ["queued", folderTaskJobId(item, again.run.n)]);
		assert.match(readFileSync(join((await w.start(item)).prepared.jobDir, "prompt.md"), "utf8"), /The left one/);
	});
});

test("an answer whose run's container the runtime never started is unused, whatever exit code that left: it comes back and starts another", { skip }, async (t) => {
	const w = await world(t);
	const { item } = await w.asked(SET);
	assert.equal((await w.answer(item)).ok, true);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	const { id } = (await w.tasks.read(item)).question;
	const next = { questionContinuation: { id, generation: 1 } };
	assert.equal((await w.questions.giveBack(next, folderTaskJobId(item, 2), "container-never-started")).ok, true);
	await w.folder.ended({ job: { data: { ...(await w.queue.getJob(folderTaskJobId(item, 2))).data } }, record: { outcome: "failed", reason: "container-never-started", exitCode: 125 }, final: true });
	const task = await w.tasks.read(item);
	assert.deepEqual([task.run.n, task.run.ran, folderTaskState(task)], [2, undefined, "question"]);
	assert.equal((await w.answer(item)).ok, true);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	assert.deepEqual([(await w.tasks.read(item)).run.n, (await w.tasks.read(item)).run.state], [3, "queued"]);
});

test("a host that stops between any two steps loses nothing: a run nobody made, a question its task was never told of, an answer of a run that lost its change", { skip }, async (t) => {
	const w = await world(t);
	// Told of nothing: neither at the ask, nor at the end. The question's own check says it.
	w.told = async () => { throw new Error("Valkey went away"); };
	const item = await w.add();
	await w.takerOf().tick();
	const run = await w.start(item);
	const facts = await w.questions.afterRun({ job: run.job.data, runId: run.job.id, startedAt: w.at - 1000, handoff: { ask: SET, withdraw: [] }, parked: true, verified: true, queue: "q" });
	await w.folder.collect({ job: run.job.data, prepared: run.prepared, containerRan: true, completed: true });
	await w.folder.ended({ job: run.job, record: { outcome: "completed", exitCode: 0 }, final: true });
	assert.equal((await w.tasks.read(item)).question, undefined);
	w.at += QUESTION_CHECK_INTERVAL_MS + 1;
	await w.questions.sweep();
	assert.deepEqual([(await w.tasks.read(item)).question, (await w.store.read(facts.question.id)).record.state], [{ id: facts.question.id, generation: 1 }, "open"]);

	// Its run lost what it changed: an answer to go on from that starts nothing on a guess, and comes back.
	const lost = await w.add();
	await w.takerOf().tick();
	const cut = await w.start(lost);
	w.told = (asked) => w.folder.asked(asked);
	await w.end(lost, cut, { ask: SET, outcome: "failed", collected: false });
	assert.equal((await w.answer(lost)).ok, true);
	await w.takerOf().tick();
	const task = await w.tasks.read(lost);
	assert.deepEqual([task.run.n, (await w.store.read(task.question.id)).record.state], [1, "open"]);
	assert.equal((await w.answer(lost, { base: { on: "folder", uncommitted: false } })).ok, true);
	await w.takerOf().tick();
	assert.equal((await w.tasks.read(lost)).run.n, 2);
});

test("a change a person left out stays left out through an answer whose run never started, and the answer comes back with where it was to start", { skip }, async (t) => {
	const w = await world(t);
	const { item } = await w.asked(SET);
	const FOLDER = { on: "folder", uncommitted: false };
	assert.equal((await w.answer(item, { base: FOLDER })).ok, true);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	// The answer's run begins from the folder, changes nothing and asks again.
	await w.end(item, await w.start(item), { ask: { ...SET, key: "again" } });
	const asked = await w.tasks.read(item);
	assert.deepEqual([asked.run.n, asked.change.n, asked.question.left, changeSetAside(asked)], [2, 1, 1, true]);
	for (const n of [3, 4]) {
		assert.equal((await w.answer(item, { base: FOLDER })).ok, true);
		w.projects = [];
		for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
		const made = await w.tasks.read(item);
		assert.deepEqual([made.run.n, made.run.on, made.question.left], [n, "folder", 1], "the machine's own step keeps whose change was left out");
		w.at += FOLDER_TASK_ASK_MS + 1;
		for (let i = 0; i < 3; i += 1) await w.takerOf().tick();
		const back = await w.tasks.read(item);
		const { record } = await w.store.read(back.question.id);
		assert.deepEqual([folderTaskState(back), record.state, changeSetAside(back), record.returned.base, questionReturnedOf(record).start], ["question", "open", true, FOLDER, { folder: true, earlier: false, uncommitted: false }]);
		w.projects = [{ id: "ops", members: [w.site.folder] }];
	}
	// They may pick it after all.
	assert.equal((await w.answer(item)).ok, true);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	assert.equal(readFileSync(join((await w.start(item)).prepared.workspace, "index.html"), "utf8"), "<h1>Half</h1>\n");
});

/** A run of `item` that asked and waits in its paused sandbox. */
const paused = async (w, item) => {
	await w.takerOf().tick();
	const run = await w.start(item);
	put(run.prepared.workspace, "index.html", "<h1>Newer</h1>\n");
	const { question } = await w.questions.afterRun({ job: run.job.data, runId: run.job.id, startedAt: w.at - 1000, handoff: { ask: SET, withdraw: [] }, parked: true, verified: true, waits: true, queue: w.queue.name });
	return { run, question };
};
/** Its worker dies there, and what finds it ends its run. */
const died = async (w, { run, question }) => {
	const store = makeQuestionPauseStore({ redis: w.redis, now: () => w.at });
	const startedAt = new Date(w.at).toISOString();
	assert.equal(await store.mark(w.queue.name, run.job.id, { question, exitCode: 0, budgetReserved: true, turns: 3, tokens: null, startedAt }), true);
	let told = null;
	const end = makeEndLostPause({ store, questions: w.store, runtime: w.questions, lost: (job) => w.folder.lost(job), now: () => w.at, recordRun: ({ job, result }) => { told = w.folder.ended({ job, record: { outcome: result.outcome, exitCode: result.exitCode, question: result.question }, final: true }); } });
	assert.equal(await end({ job: run.job, queue: w.queue.name }), true);
	await told;
};

test("a worker that dies while the sandbox waits loses what pi changed, and nobody is given something else for it: not the folder, not an older change", { skip }, async (t) => {
	for (const older of [false, true]) {
		const w = await world(t);
		const item = await w.add({ pauseHours: 1 });
		if (older) {
			await w.takerOf().tick();
			const one = await w.start(item);
			put(one.prepared.workspace, "index.html", "<h1>One</h1>\n");
			await w.end(item, one);
			assert.ok(await w.tasks.step(item, (x, at) => againStep(x, 1, { by: "kim", on: "change", at })));
		}
		const wait = await paused(w, item);
		assert.equal((await w.answer(item)).ok, true, "answered while it waited, from what it changed so far");
		await died(w, wait);
		const n = older ? 2 : 1;
		for (let i = 0; i < 3; i += 1) await w.takerOf().tick();
		const task = await w.tasks.read(item);
		const { record } = await w.store.read(wait.question.id);
		assert.deepEqual([task.run.n, task.run.unkept, folderTaskState(task), record.state, record.returned.reason], [n, true, "question", "open", "folder-change-misfit"], "back with why: that change is no longer kept");
		// Told that, a person may still take the older one, or the folder.
		assert.equal((await w.answer(item, older ? {} : { base: { on: "folder", uncommitted: false } })).ok, true);
		await w.takerOf().tick();
		const next = await w.tasks.read(item);
		assert.deepEqual([next.run.n, next.run.on], [n + 1, older ? "change" : "folder"]);
	}
});

test("once its paused run read the answer, the task waits on nothing: it is not to be dropped under a run that works", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.add({ pauseHours: 1 });
	const { run, question } = await paused(w, item);
	assert.equal((await w.answer(item)).ok, true);
	const claim = await w.questions.wake({ record: (await w.store.read(question.id)).record, runId: run.job.id });
	assert.equal(await claim.goes("k"), true);
	await claim.read();
	assert.equal(folderTaskAsks(await w.tasks.read(item)), null);
	assert.equal(await w.tasks.step(item, (task, at) => dropStep(task, { by: "ops", at })), null);
});

test("a task that is dropped takes its question with it, and an answer that comes after says so", { skip }, async (t) => {
	const w = await world(t);
	const { item, question } = await w.asked(SET);
	assert.ok(await w.tasks.step(item, (task, at) => dropStep(task, { by: "ops", at })));
	w.at += QUESTION_CHECK_INTERVAL_MS + 1;
	await w.questions.sweep();
	assert.equal((await w.store.read(question.id)).record.state, "withdrawn");
	assert.equal((await w.answer(item)).ok, undefined);
});

test("an answer that names a change takes that one or none", () => {
	const question = { id: "a".repeat(64), generation: 1 };
	const waits = { run: { n: 2, state: "ended", outcome: "completed" }, change: { n: 2, state: "waiting" }, question };
	const next = (task, base) => answeredStep(task, 2, { question, base: { on: "change", uncommitted: false, ...base }, by: "kim", at: 1 });
	assert.equal(next(waits, { of: 2 }).run.on, "change");
	assert.equal(next({ ...waits, change: { n: 1, state: "waiting" } }, { of: 2 }), undefined, "an older one is not what they were shown");
	assert.equal(next({ ...waits, change: null }, { of: 2 }), undefined);
	assert.equal(next({ ...waits, change: null }, {}).run.on, "folder", "none was named, and there is none: the folder is where it stands");
});

test("a To do of a folder's task: its report's run finds the photo as a file it cannot change, and one nobody added is not named", { skip }, async (t) => {
	const w = await world(t);
	for (const photo of [readTodoPhoto(PNG).photo, null]) {
		const { item, question } = await w.asked({ ...TODO, key: photo ? "battery" : "other" });
		if (photo) assert.equal((await w.store.addPhoto({ id: question.id, generation: 1, photo, by: "kim" })).ok, true);
		const report = { outcome: "done", reference: "4711", ...(photo && { photo: photo.digest }), note: "It fits." };
		assert.equal((await w.answer(item, { text: "", report })).ok, true);
		await w.takerOf().tick();
		await w.takerOf().tick();
		const { prepared } = await w.start(item);
		const at = join(prepared.jobDir, "todo-photo.png");
		const prompt = readFileSync(join(prepared.jobDir, "prompt.md"), "utf8");
		assert.match(prompt, /It fits\./);
		assert.equal(existsSync(at), photo !== null);
		assert.equal(prompt.includes("/job/todo-photo.png"), photo !== null);
		if (photo) assert.deepEqual([readFileSync(at).equals(photo.bytes), statSync(at).mode & 0o222], [true, 0]);
	}
});

test("the job says how long its sandbox may wait and never that it may ask, and a run's request is judged by its project", () => {
	const task = { item: "local:ops#3", project: "ops", folder: "/srv/site", flow: "tidy", pauseHours: 2, run: { n: 2, question: { id: "a".repeat(64), generation: 1 } } };
	const job = folderTaskJobFields(task);
	assert.deepEqual([job.pauseHours, job.questionContinuation, "awaitInput" in job], [2, { id: "a".repeat(64), generation: 1 }, false], "an older worker would offer the tool and lose the question");
	const find = makeFindQuestionPause({ triggersPath: "/nowhere/triggers.json" });
	assert.deepEqual(find(job), { hours: 2, locks: [] });
	for (const pauseHours of [undefined, 0, 25, "2"]) assert.equal(find({ ...job, pauseHours }), null);
	assert.equal(find({ kind: "local", folder: "/srv/site", pauseHours: 2 }), null, "a schedule's run asks nobody");
	assert.deepEqual(requestForgeOf(job), { kind: "local", base: null, repo: "ops" });
	assert.equal(requestForgeOf({ kind: "local", folder: "/srv/site" }), null);
	assert.equal(questionContinuationJobId({ kind: "local", repo: "ops", target: { type: "task", number: 3 }, askedRunId: "folder-task-ops-3-2" }), "folder-task-ops-3-3");
});

test("a run that waits paused is no run in line: it holds its question, its own answer starts none beside it, and once it went on nothing is owed", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.add({ pauseHours: 1 });
	await w.takerOf().tick();
	const run = await w.start(item);
	const { question } = await w.questions.afterRun({ job: run.job.data, runId: run.job.id, startedAt: w.at - 1000, handoff: { ask: SET, withdraw: [] }, parked: true, verified: true, waits: true, queue: "q" });
	const paused = await w.tasks.read(item);
	assert.deepEqual([folderTaskState(paused), folderTaskAsks(paused)], ["queued", { id: question.id, generation: 1 }]);
	assert.equal((await w.answer(item)).ok, true);
	await w.takerOf().tick();
	assert.equal((await w.tasks.read(item)).run.n, 1, "while the sandbox that asked is there, no other run is made");
	const { record } = await w.store.read(question.id);
	assert.equal((await w.questions.mayWake(record)).ok, true);
	assert.notEqual(await w.questions.wake({ record, runId: run.job.id }), null);
	put(run.prepared.workspace, "index.html", "<h1>Whole</h1>\n");
	await w.end(item, run);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	const done = await w.tasks.read(item);
	assert.deepEqual([done.run.n, folderTaskState(done), done.question], [1, "change", undefined]);
});

/** The login parts of the machine `host`, which keeps the ChatGPT logins `kept`; the first of them is its default. */
function loginsOf(w, host, kept, others = []) {
	const deps = makeLoginDeps({
		redis: w.redis, host, triggersPath: "/nowhere/triggers.json", projects: () => w.projects, now: () => w.at, log: () => {}, questions: w.store, readParkedInfo: () => null,
		readFleet: async () => ({ hosts: others.map(([name, ids]) => machine(name, { logins: ids.map((id) => ({ provider: "openai", id })) })) }),
		auth: { defaults: async () => ({ openai: kept[0] }), next: async () => ({}), kept: async () => kept, ownerOf: async (_provider, id) => (kept.includes(id) ? host : null) },
	});
	return { ...deps, loginHere: makeFolderLoginHere({ ...deps, projects: () => w.projects, getSettings: () => ({ provider: "openai", model: "gpt-6.1-sol", maxTurns: 5 }) }) };
}

test("the run that goes on with an answer keeps the login and the payer of the run that asked, on the machine that has both", { skip }, async (t) => {
	for (const paid of ["credit", "plan"]) await t.test(paid, async (st) => {
		const w = await world(st);
		const { item, run } = await w.asked(SET);
		await writeLoginPin(w.redis, { runId: run.job.id, queuedAt: w.at, logins: { openai: "gpt-b", anthropic: null }, host: "mini1", payers: { openai: paid }, ran: true });
		w.pins.push(loginPinKey(run.job.id));
		// Meanwhile a person gave the project another login: new work takes it, and this run does not.
		w.projects = [{ id: "ops", members: [w.site.folder], logins: { openai: "gpt-a" } }];
		const uses = async () => (await makeLoginUses({ redis: w.redis, queues: async () => [], machines: async () => [], questions: () => w.store, folderTasks: () => w.tasks })({ provider: "openai", id: "gpt-b" }, { bindings: {} })).uses;
		const held = [{ kind: "run", name: run.job.id }];
		assert.deepEqual(await uses(), held, "a login a question waits on is not taken away");
		assert.equal((await w.answer(item)).ok, true);
		assert.deepEqual(await uses(), held, "nor while its answer waits for a machine");
		const [here, there] = [loginsOf(w, "mini1", ["gpt-a", "gpt-b"], [["mini2", ["gpt-a"]]]), loginsOf(w, "mini2", ["gpt-a"], [["mini1", ["gpt-a", "gpt-b"]]])];
		for (let i = 0; i < 3; i += 1) await w.takerOf({ host: "mini2", loginHere: there.loginHere }).tick();
		assert.deepEqual([(await w.tasks.read(item)).run.state, await uses()], ["asked", held], "the machine that has the folder alone leaves it");
		await w.takerOf({ loginHere: here.loginHere }).tick();
		const { run: next, host } = await w.tasks.read(item);
		assert.deepEqual([next.state, next.n, host], ["queued", 2, "mini1"]);
		const job = await w.jobOf(item);
		const got = await here.loginSource(job, { project: "ops" });
		assert.deepEqual([got.logins, got.payers, got.pinned, got.from, got.ran], [{ openai: "gpt-b", anthropic: null }, { openai: paid }, true, run.job.id, undefined]);
	});
});

test("a task's question is answered after more than a month: the run goes on with the login and the payer of the run that asked, which is in use all that time", { skip }, async (t) => {
	const DAY = 86_400_000;
	for (const paid of ["credit", "plan"]) for (const late of ["put off", "sent back"]) await t.test(`${late}, on the ${paid}`, async (st) => {
		const w = await world(st);
		const item = await w.add();
		await w.takerOf().tick();
		// As its queue has it, which is what the worker is told of once it finished: nothing there says that the run may ask.
		const queued = await w.jobOf(item);
		const run = await w.start(item);
		put(run.prepared.workspace, "index.html", "<h1>Half</h1>\n");
		await writeLoginPin(w.redis, { runId: queued.id, queuedAt: w.at, logins: { openai: "gpt-b" }, host: "mini1", payers: { openai: paid }, ran: true });
		w.pins.push(loginPinKey(queued.id));
		await w.end(item, run, { ask: late === "put off" ? TODO : SET });
		await finishLoginPin(w.redis, { id: queued.id, data: queued.data });
		w.projects = [{ id: "ops", members: [w.site.folder], logins: { openai: "gpt-a" } }];
		const later = async (days) => {
			w.at += days * DAY;
			const left = (await w.redis.pttl(w.pins[0])) - days * DAY;
			await (left > 0 ? w.redis.pexpire(w.pins[0], left) : w.redis.del(w.pins[0]));
		};
		const inUse = async (when) => assert.deepEqual((await makeLoginUses({ redis: w.redis, now: () => w.at, queues: async () => [], machines: async () => [], questions: () => w.store, folderTasks: () => w.tasks })({ provider: "openai", id: "gpt-b" }, { bindings: {} })).uses, [{ kind: "run", name: queued.id }], when);
		const here = loginsOf(w, "mini1", ["gpt-a", "gpt-b"]);
		const goesOn = async (n) => {
			for (let i = 0; i < 2; i += 1) await w.takerOf({ loginHere: here.loginHere }).tick();
			const got = await here.loginSource(await w.jobOf(item), { project: "ops" });
			assert.deepEqual([(await w.tasks.read(item)).run.n, got.logins, got.payers, got.pinned, got.from], [n, { openai: "gpt-b" }, { openai: paid }, true, queued.id]);
		};
		if (late === "put off") {
			const { record } = await w.store.read((await w.tasks.read(item)).question.id);
			assert.ok((await w.store.hold({ id: record.id, generation: record.generation, kind: "ordered", until: w.at + 38 * DAY, by: "kim" })).ok);
			await later(40);
			await inUse("day 40");
			assert.equal((await w.answer(item, { text: "", report: { outcome: "done", reference: "A-1" } })).ok, true);
			await goesOn(2);
			return;
		}
		await later(29);
		assert.equal((await w.answer(item)).ok, true);
		await goesOn(2);
		await w.folder.ended({ job: await w.jobOf(item), record: { outcome: "policy", reason: "folder-copy-unsettled", exitCode: null }, final: true });
		await w.takerOf().tick();
		assert.equal(folderTaskState(await w.tasks.read(item)), "question", "sent back");
		await later(6);
		await inUse("day 35");
		assert.equal((await w.answer(item)).ok, true);
		await goesOn(3);
	});
});

test("a run that goes on from a change is its machine's alone: where that one has not the login, or is away, it is over with why, and an answer comes back", { skip }, async (t) => {
	const w = await world(t);
	w.projects = [{ id: "ops", members: [w.site.folder], logins: { openai: "gpt-b" } }];
	const here = () => w.takerOf({ loginHere: loginsOf(w, "mini1", ["gpt-a"], [["mini2", ["gpt-b"]]]).loginHere });
	const there = () => w.takerOf({ host: "mini2", loginHere: loginsOf(w, "mini2", ["gpt-b"], [["mini1", ["gpt-a"]]]).loginHere });
	const runOf = async (item) => (({ n, state, why, ran }) => [n, state, why, ran])((await w.tasks.read(item)).run);
	const { item, run } = await w.asked(SET);
	await writeLoginPin(w.redis, { runId: run.job.id, queuedAt: w.at, logins: { openai: "gpt-b" }, host: "mini1", payers: { openai: "plan" } });
	w.pins.push(loginPinKey(run.job.id));
	assert.equal((await w.answer(item)).ok, true);
	const both = async () => { await there().tick(); await here().tick(); };
	await both();
	await both();
	w.at += FOLDER_TASK_LOGIN_MS - 1000;
	await both();
	assert.deepEqual(await runOf(item), [2, "asked", undefined, undefined], "the machine with the login has not the change, and one that restarts has the time any machine has");
	w.at += 1000;
	await both();
	assert.deepEqual(await runOf(item), [2, "ended", "change-login", undefined]);
	await there().tick();
	const back = async () => { const task = await w.tasks.read(item); const { record } = await w.store.read(task.question.id); return [record.state, record.returned?.said.text, record.returned?.reason, folderTaskState(task)]; };
	assert.deepEqual(await back(), ["open", "The left one", "auth-connection-missing", "question"]);
	// Its machine is away: the other one takes it neither early nor late.
	assert.equal((await w.answer(item)).ok, true);
	await there().tick();
	w.at += FOLDER_TASK_ASK_MS;
	await there().tick();
	assert.deepEqual(await runOf(item), [3, "asked", undefined, undefined]);
	w.at += 1;
	await there().tick();
	assert.deepEqual([await runOf(item), await back()], [[3, "ended", "change", undefined], ["open", "The left one", "no-host", "question"]]);
	// From the folder as it is, any machine with both may take it.
	assert.equal((await w.answer(item, { base: { on: "folder", uncommitted: false } })).ok, true);
	await there().tick();
	await there().tick();
	assert.deepEqual([await runOf(item), (await w.tasks.read(item)).host], [[4, "queued", undefined, undefined], "mini2"]);
});

test("a person's own next run from a change goes to its machine too, whichever looks first", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.add();
	await w.takerOf().tick();
	const run = await w.start(item);
	put(run.prepared.workspace, "index.html", "<h1>One</h1>\n");
	await w.end(item, run);
	assert.ok(await w.tasks.step(item, (x, at) => againStep(x, 1, { by: "kim", on: "change", at })));
	await w.takerOf({ host: "mini2" }).tick();
	assert.equal((await w.tasks.read(item)).run.state, "asked");
	await w.takerOf().tick();
	assert.deepEqual((({ host, run: { n, state } }) => [host, n, state])(await w.tasks.read(item)), ["mini1", 2, "queued"]);
});

test("where no machine has the folder and the login, new work is over with why, and what nobody chose goes to any machine", { skip }, async (t) => {
	const w = await world(t);
	const taker = w.takerOf({ host: "mini2", loginHere: loginsOf(w, "mini2", ["gpt-a"], [["mini1", ["gpt-b"]]]).loginHere });
	w.projects = [{ id: "ops", members: [w.site.folder], logins: { openai: "gpt-b" } }];
	const [chosen, other] = [await w.add(), await w.add()];
	w.at += FOLDER_TASK_LOGIN_MS - 1000;
	await taker.tick();
	assert.equal((await w.tasks.read(chosen)).run.state, "asked");
	w.at += 1000;
	w.projects = [{ id: "ops", members: [w.site.folder] }];
	await taker.tick();
	assert.equal((await w.tasks.read(other)).run.state, "queued");
	w.projects = [{ id: "ops", members: [w.site.folder], logins: { openai: "gpt-b" } }];
	const last = await w.add();
	w.at += FOLDER_TASK_LOGIN_MS;
	await taker.tick();
	assert.deepEqual((({ state, why }) => [state, why])((await w.tasks.read(last)).run), ["ended", "login"]);
});

test("a run whose first try ran and whose second never started did start: its answer was read, and the task says it did not finish", { skip }, async (t) => {
	const w = await world(t);
	const { item } = await w.asked(SET);
	assert.equal((await w.answer(item)).ok, true);
	for (let i = 0; i < 2; i += 1) await w.takerOf().tick();
	const { job } = await w.start(item);
	await w.folder.ended({ job, record: { outcome: "failed", reason: "container-never-started", exitCode: 125 }, final: false });
	assert.equal((await w.tasks.read(item)).run.ran, undefined);
	await w.folder.ended({ job, record: { outcome: "failed", reason: "container-infra-exit", exitCode: 1 }, final: false });
	assert.deepEqual((({ state, ran }) => [state, ran])((await w.tasks.read(item)).run), ["queued", true]);
	await w.folder.ended({ job, record: { outcome: "failed", reason: "plan-credit-closed", exitCode: null }, final: true });
	const task = await w.tasks.read(item);
	assert.deepEqual([task.run.state, task.run.reason, task.run.ran, folderTaskAsks(task)], ["ended", "plan-credit-closed", true, null]);
});

test("issue #1697: a folder's task keeps its pictures from before its first run, and a taker that knows none leaves it", { skip }, async (t) => {
	const w = await world(t);
	const picture = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/png", width: 40, height: 30, bytes: 600, says: "The old page" };
	const attached = [];
	let error = "ECONNRESET";
	const pictures = { attach: async (item, list) => { if (error) return { error }; attached.push([item, list, (await w.tasks.read(item)).run?.jobId ?? null]); return { gone: [] }; } };
	const item = await w.add({ pictures: [picture] });
	assert.equal(JSON.parse(await w.raw(item)).v, 4, "an earlier release reads no such task, so it runs none without them");
	await w.takerOf().tick();
	await w.takerOf({ pictures }).tick();
	assert.deepEqual([(await w.tasks.read(item)).run.state, attached], ["asked", []], "nothing starts before they are kept");
	error = null;
	await w.takerOf({ pictures }).tick();
	assert.deepEqual(attached, [[item, [picture], null]]);
	assert.ok((await w.jobOf(item)).id);
	assert.deepEqual((await w.tasks.read(item)).pictures, [picture], "and the record names them still");
});
