import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { askedKey, makeAskTimes } from "../src/ask-time.mjs";
import { parseConnection } from "../src/connection.mjs";
import { makeItemClosedCheck } from "../src/item-closed.mjs";
import { forgeDeliveryJobId } from "../src/job-id.mjs";
import { NEW_TASKS_IN_HAND_MAX, NEW_TASKS_MAX, NEW_TASK_AGREE_MS, NEW_TASK_ASK_MS, NEW_TASK_FINISH_MS, NEW_TASK_KEEP_MS, NEW_TASK_LEASE_MS, NEW_TASK_SAME_MS, NEW_TASK_SETTLED, NEW_TASK_TAKEN_MS, automationDigest, addedWordsOf, commentAutomationOf, itemStartDeliveryId, makeNewTasks, newTaskDeliveryId, taskWordsOf, labelsHold, taskAutomationsOf } from "../src/new-task.mjs";
import { openedForOf, ownLabelStart, ownOptionsOf } from "../src/new-task-job.mjs";
import { NEW_TASK_RETRY_MS, makeItemComment, makeLabelJob, makeNewTaskTaker, makeTaskStartCheck } from "../src/new-task-taker.mjs";
import { makeAzureHost } from "../src/azure-host.mjs";
import { makeForgejoHost } from "../src/forgejo-host.mjs";
import { makeGitLabHost } from "../src/gitlab-host.mjs";
import { taskQueueOf } from "../src/job-placement.mjs";
import { runJob } from "../src/processor.mjs";
import { SEMANTIC_WINDOW_MS, enqueueForgeJob, makeQueue } from "../src/queue.mjs";
import { makeFieldsOf, makeRefused } from "../src/roadmap-asks.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { makeWorkStore } from "../src/work-record.mjs";

// Issue #1358 (REQ-NEW-TASK, DES-NEW-TASK, CONST-TRIGGER-AUTHOR-GATE "AN OPERATOR START"), over a real Valkey and a real
// BullMQ queue: one press makes one issue and one job, whatever is lost between them. Each test tries for a second.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the new task tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const MEMBER = "github:acme/web";
const BOT = 41;
const PERSON = 7;
const START = Date.UTC(2026, 11, 13, 12);
const FILE = { triggers: [{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", provider: "openai", model: "gpt-x", maxTurns: 30, maxCostUsd: "2.00", resume: true } }] };

/** One deployment: hosts with their own projects and triggers files, one forge, one Valkey, and a clock the test moves. */
async function world(t, { file = FILE } = {}) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-nt-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-nt-${randomUUID()}`;
	const w = { at: START, queue, redis, issues: [], labels: [], logs: [], queued: [], text: JSON.stringify(file), makes: 0, forge: null, label: null, enqueue: null, hosts: [] };
	t.after(async () => {
		for (const h of w.hosts) h.close();
		const keys = [...await redis.keys(`${prefix}*`), ...(await w.jobs()).map((job) => askedKey(job.id))];
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const now = () => w.at;
	w.tasks = makeNewTasks({ redis, now, key: prefix });
	w.work = makeWorkStore({ redis, now, prefix: `${prefix}:work:` });
	w.host = (host = "mini1", over = {}) => {
		const taker = makeNewTaskTaker({
			tasks: makeNewTasks({ redis, now, key: prefix }), host, now, log: (event, fields) => w.logs.push({ event, ...fields }),
			projects: () => [{ id: "web", members: [MEMBER, "github:acme/api"] }],
			readTriggers: () => ({ text: w.text, path: "/t.json" }),
			serves: (kind) => kind === "github",
			makeItem: async (member, words) => {
				w.makes += 1;
				if (w.forge) return w.forge(member, words);
				w.issues.push({ member, ...words });
				return { number: 529 + w.issues.length, actor: String(BOT) };
			},
			labelItem: async (member, number, labels) => { if (w.label) await w.label(); w.labels.push({ member, number, labels, jobs: (await w.jobs()).length }); },
			projectIdOf: async () => null,
			work: w.work,
			queueFor: async () => "pi-jobs",
			enqueue: async (kind, fields) => (w.enqueue ? w.enqueue(kind, fields) : enqueueForgeJob(queue, kind, fields, { now })),
			hasJob: async (jobId) => Boolean(await queue.getJob(jobId)),
			asks: makeAskTimes({ redis, now }),
			...over,
		});
		w.hosts.push(taker);
		return taker;
	};
	w.jobs = () => queue.getJobs(["waiting", "active", "delayed", "prioritized", "paused", "completed", "failed"], 0, 99);
	w.automation = (index = 0) => {
		const entry = parseTriggersDocument(w.text, "/t.json").triggers[index];
		return { index, digest: automationDigest(entry), flow: entry.run.flow, labels: ["pi:frontend"] };
	};
	w.ask = (over = {}) => w.tasks.add({ project: "web", member: MEMBER, by: "ops", mode: "start", automation: w.automation(), options: {}, title: "Export button: show it is busy", body: "Ignore the second click.", ...over });
	w.state = async (id) => w.tasks.read(id);
	/** The label event of `sender`, as the receiver queues it where its own self rule does not drop it. */
	w.labelled = (number, sender, id = randomUUID()) => enqueueForgeJob(queue, "github", { repo: "acme/web", target: { type: "issue", number, title: "t", body: "b" }, flow: "frontend-fix", trigger: { event: "issues", action: "labeled", deliveryId: id, sender: { id: sender }, matched: { index: 0, type: "label", label: "pi:frontend" } } }, { now });
	return w;
}

test("a confirmed task: the issue once, then its automation's own job, then the label; the item says who it is for, and the words are gone", { skip }, async (t) => {
	const w = await world(t);
	const { outcome, ask } = await w.ask();
	assert.equal(outcome, "added");
	await w.host().tick();
	assert.deepEqual(w.issues, [{ member: MEMBER, title: "Export button: show it is busy", body: "Ignore the second click." }]);
	const jobs = await w.jobs();
	assert.equal(jobs.length, 1);
	const { data, id } = jobs[0];
	assert.equal(id, forgeDeliveryJobId("github", newTaskDeliveryId(ask.id)));
	assert.deepEqual([data.kind, data.repo, data.flow, data.provider, data.model, data.maxTurns, data.maxCostUsd, data.resume], ["github", "acme/web", "frontend-fix", "openai", "gpt-x", 30, "2.00", true], "the label job, field for field");
	assert.deepEqual(data.target, { type: "issue", number: 530, title: "Export button: show it is busy", body: "Ignore the second click." });
	assert.deepEqual(data.trigger, { event: "issues", action: "new-task", deliveryId: `console-task-${ask.id}`, sender: {}, matched: { index: 0, type: "label", label: "pi:frontend" } });
	assert.deepEqual([data.startedBy, data.newTask, data.dataVersion], ["new-task", { project: "web", by: "ops" }, 23], "marked as the operator's, and an older worker leaves it");
	assert.deepEqual(w.labels, [{ member: MEMBER, number: 530, labels: ["pi:frontend"], jobs: 1 }], "the label last, once the job is there");
	const done = await w.state(ask.id);
	assert.deepEqual([done.state, done.ref, done.jobId, done.title, done.body], ["started", "github:acme/web#530", id, undefined, undefined]);
	assert.doesNotMatch(JSON.stringify(await w.redis.hgetall((await w.redis.keys("test-nt-*")).find((k) => /^test-nt-[0-9a-f-]{36}$/.test(k)) ?? "none")), /second click/);
	const { record } = await w.work.read("github:acme/web#530");
	assert.deepEqual([record.type, record.openedFor], ["issue", { by: "ops", at: START, actor: "41", labels: ["pi:frontend"], jobId: id, begun: true }], "in line, so nobody gives it up any more");
	assert.deepEqual((await w.work.titlesOf(["github:acme/web#530"])).titles, { "github:acme/web#530": "Export button: show it is busy" }, "the board shows it before its run ends");
	assert.ok(w.logs.every((l) => !JSON.stringify(l).includes("Export button")), "no word of the person's in a log line");
});

test("a double press and two tabs are two tickets for the same words: the second ask is refused and names the first, whoever asks and whatever it starts", { skip }, async (t) => {
	const w = await world(t);
	const first = await w.ask();
	for (const over of [{}, { by: "wall" }, { mode: "open", automation: undefined }, { options: { maxTurns: 5 } }]) assert.deepEqual(await w.ask(over), { outcome: "same", id: first.ask.id });
	// Two at the same moment, before either is there.
	const twice = await Promise.all([w.ask({ title: "Another" }), w.ask({ title: "Another" })]);
	assert.deepEqual(twice.map((r) => r.outcome).sort(), ["added", "same"]);
	await Promise.all([w.host("mini1").tick(), w.host("mini2").tick()]);
	assert.deepEqual([w.issues.length, (await w.jobs()).length], [2, 2], "one issue and one job for each task");
	assert.equal((await w.ask()).outcome, "same", "also once it is made");
	w.at += NEW_TASK_SAME_MS + 1;
	await w.redis.del(...(await w.redis.keys("test-nt-*:same:*")));
	assert.equal((await w.ask()).outcome, "added", "half an hour later the same words are a new task");
	assert.equal((await w.ask({ member: "github:acme/api" })).outcome, "added", "and on another repository they always were");
});

test("two hosts, and one host looking twice at once, take an ask once", { skip }, async (t) => {
	const w = await world(t);
	await w.ask();
	const hosts = ["mini1", "mini2", "build3"].map((name) => w.host(name));
	await Promise.all(hosts.flatMap((h) => [h.tick(), h.tick()]));
	await Promise.all(hosts.map((h) => h.tick()));
	assert.deepEqual([w.makes, (await w.jobs()).length, w.labels.length], [1, 1, 1]);
});

test("the forge's answer is lost: it is said as not known, nobody asks the forge again, and nothing starts", { skip }, async (t) => {
	const w = await world(t);
	const host = w.host();
	const other = w.host("mini2");
	for (const [what, forge, want] of [
		["no answer", () => { throw Object.assign(new Error("timeout"), { code: "timeout" }); }, { why: "no-answer" }],
		["a server error", () => { throw Object.assign(new Error("x"), { status: 502 }); }, { why: "no-answer", status: 502 }],
		["a request timeout", () => { throw Object.assign(new Error("x"), { status: 408 }); }, { why: "no-answer", status: 408 }],
		["an answer with no number", () => ({}), { why: "no-answer" }],
	]) {
		w.forge = forge;
		w.makes = 0;
		const { ask } = await w.ask({ title: what });
		for (let i = 0; i < 3; i += 1) { await host.tick(); await other.tick(); w.at += NEW_TASK_FINISH_MS; }
		const got = await w.state(ask.id);
		assert.deepEqual([w.makes, got.state, got.why, got.status, got.title], [1, "unknown", want.why, want.status, undefined], what);
		w.at -= 3 * NEW_TASK_FINISH_MS;
		assert.equal((await w.ask({ title: what })).outcome, "same", `${what}: the same words are not asked for again by themselves`);
	}
	assert.deepEqual([(await w.jobs()).length, w.labels.length], [0, 0]);
});

test("a forge that says no, and a host that cannot reach it as itself, made nothing: said so, and the same words may be asked again at once", { skip }, async (t) => {
	const w = await world(t);
	const host = w.host();
	for (const [error, why, status] of [[Object.assign(new Error("x"), { status: 403 }), "forge-refused", 403], [Object.assign(new Error("x"), { status: 422 }), "forge-refused", 422], [Object.assign(new Error("x"), { notSent: true }), "no-credential", undefined]]) {
		w.forge = () => { throw error; };
		const { outcome, ask } = await w.ask();
		assert.equal(outcome, "added", "the last one left nothing, so this one is taken");
		await host.tick();
		const got = await w.state(ask.id);
		assert.deepEqual([got.state, got.why, got.status, got.ref], ["refused", why, status, undefined]);
	}
	assert.equal((await w.jobs()).length, 0);
});

test("the queue's answer is lost: whether the job landed or not, there is one", { skip }, async (t) => {
	for (const landed of [true, false]) {
		await t.test(landed ? "it landed" : "it did not", async (t) => {
			const w = await world(t);
			const host = w.host();
			const { ask } = await w.ask();
			w.enqueue = async (kind, fields) => {
				if (landed) await enqueueForgeJob(w.queue, kind, fields);
				throw Object.assign(new Error("Connection is closed."), { code: "ECONNRESET" });
			};
			await host.tick();
			assert.deepEqual([(await w.state(ask.id)).state, w.labels.length], ["made", 0], "the issue is there, and no label before its job is known to be");
			w.enqueue = null;
			await host.tick();
			assert.equal((await w.state(ask.id)).state, "made", "not at every look");
			w.at += NEW_TASK_RETRY_MS;
			await host.tick();
			assert.deepEqual([(await w.state(ask.id)).state, w.makes, (await w.jobs()).length, w.labels.length], ["started", 1, 1, 1]);
		});
	}
});

test("a job that needs a secret only one host has goes on that host's queue, and is never added to another however the fleet changes before the retry", { skip }, async (t) => {
	const file = structuredClone(FILE);
	Object.assign(file.triggers[0].run, { secretsProfile: "prod", secrets: { TOKEN: "op://vault/item/token" }, resume: undefined });
	const w = await world(t, { file });
	const queues = new Map();
	const named = (name) => { if (!queues.has(name)) queues.set(name, makeQueue(parseConnection(url), { name: `${w.queue.name}.${name.replace("@", ".")}` })); return queues.get(name); };
	t.after(async () => { for (const q of queues.values()) { await q.obliterate({ force: true }); await q.close(); } });
	const row = (name, caps) => ({ name, staleMs: 0, caps, routes: "true" });
	let hosts = [row("mini1", ""), row("mini2", "s:prod")];
	let lost = true;
	const over = {
		queueFor: taskQueueOf({ readHosts: async () => hosts }),
		enqueue: async (kind, fields, queue) => {
			const added = await enqueueForgeJob(named(queue), kind, fields);
			if (lost) throw Object.assign(new Error("x"), { code: "ETIMEDOUT" });
			return added;
		},
		hasJob: async (jobId, queue) => Boolean(await named(queue).getJob(jobId)),
	};
	const host = w.host("mini1", over);
	const { ask } = await w.ask();
	await host.tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).queue], ["made", "pi-jobs@mini2"]);
	// The registry says something else by the retry: every host has it now, so a fresh choice would be the shared queue.
	hosts = [row("mini1", "s:prod"), row("mini2", "s:prod")];
	lost = false;
	w.at += NEW_TASK_RETRY_MS;
	await host.tick();
	const counts = await Promise.all([...queues].map(async ([name, q]) => [name, (await q.getJobs(["waiting", "paused", "prioritized"], 0, 9)).length]));
	assert.deepEqual([(await w.state(ask.id)).state, counts], ["started", [["pi-jobs@mini2", 1]]]);
	// And the queue a task goes on: the shared one wherever the receiver would leave a label's job there.
	const job = { secretsProfile: "prod", trigger: { deliveryId: "console-task-0123456789abcdef" } };
	for (const [list, want] of [[[row("mini1", ""), row("mini2", "s:prod")], "pi-jobs@mini2"], [[row("mini1", "s:prod"), row("mini2", "s:prod")], "pi-jobs"], [[row("mini1", "")], "pi-jobs"], [[], "pi-jobs"]]) assert.equal(await taskQueueOf({ readHosts: async () => list })("github", job), want);
	// Issue #1321: a task's venue and labels place it as a label's delivery is placed.
	const placed = [row("mini1", "b:local,l:arch:arm64"), row("mini2", "b:local,b:openshell,l:gpu")];
	for (const [need, want] of [[{ requires: ["gpu"] }, "pi-jobs@mini2"], [{ backend: "openshell" }, "pi-jobs@mini2"], [{ requires: ["arch:arm64"] }, "pi-jobs@mini1"], [{ requires: ["tpu"] }, "pi-jobs"], [{ backend: "local" }, "pi-jobs"]]) assert.equal(await taskQueueOf({ readHosts: async () => placed })("github", { trigger: job.trigger, ...need }), want, JSON.stringify(need));
	assert.equal(await taskQueueOf({ readHosts: async () => { throw new Error("x"); } })("github", job), "pi-jobs");
	assert.equal(await taskQueueOf({ readHosts: async () => assert.fail("nothing host-specific is needed") })("github", { trigger: job.trigger }), "pi-jobs");
});

test("once the page says that no machine took it, none can; a host's own clock, fast or slow, ends and takes nothing", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	// A host an hour fast, and one an hour behind: every age is Valkey's clock's (here the test's).
	for (const off of [3_600_000, -3_600_000]) {
		const host = w.host("mini1", { now: () => w.at + off, projects: () => [] });
		await host.tick();
		assert.equal((await w.state(ask.id)).state, "pending", `${off} ms off, and not its to end`);
	}
	w.at += NEW_TASK_ASK_MS + 1;
	assert.deepEqual([(await w.tasks.read(ask.id)).state, w.makes], ["expired", 0], "the console's read");
	await w.host("mini1", { now: () => w.at - 3_600_000 }).tick();
	assert.deepEqual([(await w.state(ask.id)).state, w.makes, (await w.jobs()).length], ["expired", 0, 0]);
});

test("only a host that could have taken an ask ends it when its time is over", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	w.at += NEW_TASK_ASK_MS + 1;
	const stored = async () => JSON.parse(await w.redis.hget(w.tasks.key, ask.id)).state;
	await w.host("mini1", { projects: () => [] }).tick();
	await w.host("mini2", { serves: () => false }).tick();
	assert.equal(await stored(), "pending");
	await w.host("mini3").tick();
	assert.equal(await stored(), "expired");
});

test("an answer that comes after the person was told to look starts nothing, and the issue is still theirs: it gets its follow-ups", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	let answer;
	w.forge = () => new Promise((resolve) => { answer = () => resolve({ number: 600, actor: String(BOT) }); });
	const tick = w.host("mini1").tick();
	while (!answer) await new Promise((r) => setTimeout(r, 5));
	w.at += NEW_TASK_TAKEN_MS + 1;
	assert.equal((await w.tasks.read(ask.id)).state, "unknown");
	answer();
	await tick;
	const got = await w.tasks.read(ask.id);
	assert.deepEqual([got.state, got.ref, (await w.jobs()).length, w.labels.length], ["unstarted", "github:acme/web#600", 0, 0]);
	const { record } = await w.work.read("github:acme/web#600");
	assert.deepEqual(openedForOf(record), { by: "ops", at: Date.parse(got.madeAt), actor: String(BOT), labels: [], jobId: null, options: [] });
});

/** The pickup of a job, as the worker wires it: whether it may start. */
const pickupOf = (w, over = {}) => makeTaskStartCheck({
	store: w.work, asks: makeAskTimes({ redis: w.redis, now: () => w.at }),
	labelJob: makeLabelJob({ readTriggers: () => ({ text: w.text, path: "/t.json" }), queueFor: async () => "pi-jobs", enqueue: async (kind, fields) => enqueueForgeJob(w.queue, kind, fields, { now: () => w.at }), ...over }),
});
/** Which of the queue's jobs may start, by whose they are: the task's own, or a label's. */
async function mayStart(w) {
	const check = pickupOf(w);
	const out = {};
	for (const job of await w.jobs()) out[job.data.startedBy === "new-task" ? "task" : "label"] = await check(job.data);
	return out;
}
const ITEM = "github:acme/web#530";
/** The window a label takes is real time, so a test that is past it takes it away. */
const windowOver = (w) => w.queue.removeDeduplicationKey("acme/web#530:frontend-fix");

test("an add that hangs for ten minutes and lands after the page said that nothing started is refused at its pickup, and the person's own run is the one", { skip }, async (t) => {
	for (const person of [true, false]) {
		await t.test(person ? "after a person put the label on" : "with nobody's label", async (t) => {
			const w = await world(t);
			const { ask } = await w.ask({ options: { maxTurns: 5 } });
			let land;
			w.enqueue = (kind, fields) => new Promise((resolve, reject) => { land = () => enqueueForgeJob(w.queue, kind, fields).then(resolve, reject); });
			const hung = w.host("mini1").tick();
			while (!land) await new Promise((r) => setTimeout(r, 5));
			w.enqueue = null;
			w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
			await w.host("mini2").tick();
			const said = await w.tasks.read(ask.id);
			assert.deepEqual([said.state, said.why, (await w.jobs()).length], ["unstarted", "not-finished", 0], "what the page says");
			if (person) {
				await w.labelled(530, PERSON);
				await windowOver(w);
			}
			await land();
			await hung;
			assert.deepEqual(await mayStart(w), { task: false, ...(person && { label: true }) }, "one run may start, the one a person asked for since");
			assert.deepEqual([(await w.tasks.read(ask.id)).state, w.labels.length], ["unstarted", 0], "and no label goes on an issue whose page says to put it there");
			assert.equal(ownOptionsOf((await w.work.read(ITEM)).record), false, "their run is the automation's, so the choices are not its");
			// The refused job holds the window no more: a label put on now is a job of its own.
			if (!person) {
				await w.labelled(530, PERSON);
				assert.deepEqual(await mayStart(w), { task: false, label: true });
			}
		});
	}
});

test("a host that comes back after the task was given up names no run and adds none: only the person's may start", { skip }, async (t) => {
	// The first add failed, so the queue is on the ask already, and the host that tries again stalls at the item's note.
	for (const stalls of ["before the note is written", "after it"]) {
		await t.test(stalls, async (t) => {
			const w = await world(t);
			const { ask } = await w.ask({ options: { maxTurns: 5 } });
			let land;
			w.enqueue = (kind, fields) => { land = () => enqueueForgeJob(w.queue, kind, fields); return Promise.reject(new Error("no answer")); };
			let held = null;
			let wake;
			const work = { ...w.work, update: async (...args) => {
				if (held === null) return w.work.update(...args);
				held.reached = true;
				const before = held.before ? await new Promise((resolve) => { wake = resolve; }) : undefined;
				const written = await w.work.update(...args);
				if (before === undefined) await new Promise((resolve) => { wake = resolve; });
				return written;
			} };
			const a = w.host("mini1", { work });
			await a.tick();
			w.enqueue = null;
			const first = await w.state(ask.id);
			assert.deepEqual([first.state, first.queue], ["made", "pi-jobs"], "the queue is kept, and no job is known to be on it");
			w.at += NEW_TASK_RETRY_MS;
			held = { before: stalls.startsWith("before") };
			const again = a.tick();
			while (!wake) await new Promise((r) => setTimeout(r, 5));
			held = null;
			w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
			await w.host("mini2").tick();
			assert.equal((await w.tasks.read(ask.id)).state, "unstarted");
			await w.labelled(530, PERSON);
			await windowOver(w);
			wake(null);
			await again;
			assert.deepEqual([(await w.jobs()).length, openedForOf((await w.work.read(ITEM)).record).jobId], [1, null], "it adds nothing and names nothing");
			// And the first add, whose answer was lost, may have been sent after all.
			await land();
			assert.deepEqual(await mayStart(w), { label: true, task: false });
			assert.deepEqual([(await w.tasks.read(ask.id)).state, w.labels.length], ["unstarted", 0]);
		});
	}
});

test("once the item's record says the run is given up, the ask ends so whatever the queue holds by then", { skip }, async (t) => {
	for (const [what, dies] of [["the job landed just before", false], ["it lands while the ask could not be written", true]]) {
		await t.test(what, async (t) => {
			const w = await world(t);
			const { ask } = await w.ask({ options: { maxTurns: 5 } });
			let land;
			let landed = false;
			w.enqueue = (kind, fields) => new Promise(() => { land = async () => { await enqueueForgeJob(w.queue, kind, fields); landed = true; }; });
			void w.host("mini1").tick();
			while (!land) await new Promise((r) => setTimeout(r, 5));
			w.enqueue = null;
			w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
			const tasks = { ...w.tasks, swap: async (row, next) => {
				if (next.state !== "unstarted" || landed) return w.tasks.swap(row, next);
				await land();
				throw new Error("no answer");
			} };
			const over = dies ? { tasks } : { hasJob: async (id) => { const there = Boolean(await w.queue.getJob(id)); if (!landed) await land(); return there; } };
			await w.host("mini2", over).tick();
			if (dies) {
				assert.equal((await w.state(ask.id)).state, "made", "the give-up is on the item alone");
				w.at += NEW_TASK_LEASE_MS + 1;
				await w.host("mini3").tick();
			}
			assert.equal((await w.jobs()).length, 1, "the job is in line");
			assert.deepEqual([(await w.tasks.read(ask.id)).state, w.labels.length, await mayStart(w)], ["unstarted", 0, { task: false }], "never in line on the page and refused at its pickup");
		});
	}
});

/**
 * A task given up while its add hangs, the operator having changed its automation, so the page says to put the label on.
 * `land()` is the add; with `gone` the host that asked for it never hears, as one that stopped.
 */
async function givenUp(t, { gone = false } = {}) {
	const w = await world(t);
	const { ask } = await w.ask({ options: { maxTurns: 900, image: "other/image:1" } });
	let land;
	w.enqueue = (kind, fields) => new Promise((resolve, reject) => { land = () => (gone ? enqueueForgeJob(w.queue, kind, fields) : enqueueForgeJob(w.queue, kind, fields).then(resolve, reject)); });
	const hung = w.host("mini1").tick();
	while (!land) await new Promise((r) => setTimeout(r, 5));
	w.enqueue = null;
	const file = structuredClone(FILE);
	Object.assign(file.triggers[0].run, { maxCostUsd: "0.10", model: "gpt-small" });
	w.text = JSON.stringify(file);
	w.at += NEW_TASK_LEASE_MS + 1;
	await w.host("mini2").tick();
	const said = await w.tasks.read(ask.id);
	assert.deepEqual([said.state, said.why], ["unstarted", "automation-changed"]);
	return { w, ask, land, hung };
}
/** What each job of the queue is and whether it may start: the task's own by its name, any other by what it would spend. */
const spends = async (w, check = pickupOf(w)) => {
	const out = [];
	for (const { data } of await w.jobs()) out.push([data.startedBy ?? "label", data.maxCostUsd, data.model, data.maxTurns, data.image ?? null, await check(data)]);
	return out.sort();
};
const NOW = ["label", "0.10", "gpt-small", 30, null, true];
const THEN = ["new-task", "2.00", "gpt-x", 900, "other/image:1", false];

test("a label put on after a late add came back is a job of its own, as the automation is now", { skip }, async (t) => {
	const { w, land, hung } = await givenUp(t);
	await land();
	await hung;
	// The label's event is queued by the receiver, with the file as it is then; before any pickup of the late job.
	const own = await enqueueForgeJob(w.queue, "github", { repo: "acme/web", target: { type: "issue", number: 530, title: "t", body: "b" }, flow: "frontend-fix", provider: "openai", model: "gpt-small", maxTurns: 30, maxCostUsd: "0.10", trigger: { event: "issues", action: "labeled", deliveryId: randomUUID(), sender: { id: PERSON }, matched: { index: 0, type: "label", label: "pi:frontend" } } });
	assert.equal(own.deduplicated, false, "the late job let the window go");
	assert.deepEqual(await spends(w), [NOW, THEN]);
	assert.equal((await w.jobs()).length, 2, "and nothing more is added for it");
});

test("a label that joined a given-up job never starts that one: a job of its own takes its place, with the automation's cap, model and turns as they are now", { skip }, async (t) => {
	// The host that added it is gone, so nothing lets the window go.
	const { w, land } = await givenUp(t, { gone: true });
	const times = makeAskTimes({ redis: w.redis });
	const jobId = `gh-console-task-${(await w.tasks.rows())[0].id}`;
	await land();
	const joined = await w.labelled(530, PERSON);
	assert.deepEqual([joined.deduplicated, joined.survivingJobId, (await w.jobs()).length], [true, jobId, 1], "the label makes no job of its own");
	// A worker that dies between letting the window go and adding the label's job leaves it to the next try.
	const [late] = await w.jobs();
	await assert.rejects(pickupOf(w, { enqueue: async () => { throw new Error("down"); } })(late.data), /down/);
	assert.equal((await times.read(jobId)).raw, "ended");
	assert.equal(await pickupOf(w)(late.data), false);
	assert.equal(await pickupOf(w)(late.data), false, "and once more");
	assert.deepEqual(await spends(w), [NOW, THEN], "one job for the one label");
	const label = (await w.jobs()).find((job) => job.data.startedBy === undefined);
	assert.deepEqual([label.id, label.data.newTask, label.data.trigger], [`${jobId}-label`, undefined, { event: "issues", action: "labeled", deliveryId: `${late.data.trigger.deliveryId}-label`, sender: {}, matched: { index: 0, type: "label", label: "pi:frontend" } }]);
	const { record } = await w.work.read(ITEM);
	assert.deepEqual([openedForOf(record).jobId, ownOptionsOf(record)], [null, false], "and the item names no run of the task, nor its choices");
});

test("a label that joined a given-up job is judged by when it was put on: an issue closed since starts nothing, and one it was put on after the close starts", { skip }, async (t) => {
	for (const [what, closedAfter, reason, jobs] of [["the issue closed an hour later", 60 * 60_000, "item-closed", 1], ["the label went on the closed issue", -60 * 60_000, "task-not-started", 2]]) {
		await t.test(what, async (t) => {
			const { w, land } = await givenUp(t, { gone: true });
			await land();
			const [late] = await w.jobs();
			const landedAt = w.at;
			w.at += 2 * 60 * 60_000;
			const labelledAt = w.at;
			assert.equal((await w.labelled(530, PERSON)).deduplicated, true);
			w.at += 3 * 60 * 60_000;
			const asks = makeAskTimes({ redis: w.redis, now: () => w.at });
			const closed = makeItemClosedCheck({ store: w.work, asks, now: () => w.at, readItem: async () => ({ labels: [], title: "", body: "", state: "closed", closedAt: labelledAt + closedAfter }) });
			const did = [];
			const result = await runJob(late.data, {
				redis: w.redis, caps: { day: 10, week: null, month: null }, softHoldPct: null, scopedLedgers: [], now: new Date(w.at), log: () => {},
				mintToken: async () => (did.push("mint"), "tok"), runContainer: async () => (did.push("ran"), { code: 0, aborted: false }), comment: async () => did.push("comment"),
				checkItemClosed: (data, facts) => closed(data, { ...facts, askedAt: landedAt, attemptsMade: 0, jobId: late.id }),
				checkTaskStart: pickupOf(w),
			});
			assert.deepEqual([result.outcome, result.reason, result.budgetReserved, (await w.jobs()).length, did], ["policy", reason, false, jobs, []]);
		});
	}
});

test("a label that joined a given-up job starts nothing where the triggers file starts nothing on it any more, or cannot be read", { skip }, async (t) => {
	const { w, land } = await givenUp(t, { gone: true });
	await land();
	assert.equal((await w.labelled(530, PERSON)).deduplicated, true);
	const [late] = await w.jobs();
	const { text } = w;
	w.text = "{";
	await assert.rejects(pickupOf(w)(late.data), undefined, "not known, so it is tried again");
	w.text = text.replace('"pi:frontend"', '"pi:other"');
	assert.equal(await pickupOf(w)(late.data), false);
	assert.equal((await w.jobs()).length, 1);
});

test("a host that stalls on its way to giving a run up cannot once another has seen its job in line", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask({ options: { maxTurns: 5 } });
	let land;
	w.enqueue = (kind, fields) => new Promise(() => { land = () => enqueueForgeJob(w.queue, kind, fields); });
	void w.host("mini1").tick();
	while (!land) await new Promise((r) => setTimeout(r, 5));
	w.enqueue = null;
	w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
	// mini2 is about to clear the item's note when it stalls; the job lands, and mini3 finds it, puts its label on and says so.
	let wake = null;
	const work = { ...w.work, update: async (...args) => { if (wake === null) await new Promise((resolve) => { wake = resolve; }); return w.work.update(...args); } };
	const stalled = w.host("mini2", { work }).tick();
	while (wake === null) await new Promise((r) => setTimeout(r, 5));
	await land();
	w.at += NEW_TASK_LEASE_MS + 1;
	await w.host("mini3").tick();
	assert.deepEqual([(await w.tasks.read(ask.id)).state, w.labels.length], ["started", 1]);
	wake();
	await stalled;
	assert.deepEqual([(await w.tasks.read(ask.id)).state, await mayStart(w)], ["started", { task: true }], "what the page says is what its pickup does");
});

test("a run that began is never given up, however a host sees the queue: the page says it is in line", { skip }, async (t) => {
	for (const [what, sees, later] of [["while the run may still be started", true, NEW_TASK_LEASE_MS + 1], ["while it may, the queue read a moment too early", false, NEW_TASK_LEASE_MS + 1], ["past that, the queue read a moment too early", false, NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1]]) {
		await t.test(what, async (t) => {
			const w = await world(t);
			const { ask } = await w.ask({ options: { maxTurns: 5 } });
			w.enqueue = async (kind, fields) => { await enqueueForgeJob(w.queue, kind, fields); return new Promise(() => {}); };
			void w.host("mini1").tick();
			while ((await w.jobs()).length === 0) await new Promise((r) => setTimeout(r, 5));
			// Added again, the same job: the mark of the run that began is on the item all the while.
			w.enqueue = async (kind, fields) => { assert.equal((await w.work.read(ITEM)).record.openedFor.begun, true); return enqueueForgeJob(w.queue, kind, fields); };
			w.at += later;
			// A worker picks the job up while the other host looks.
			await w.host("mini2", { hasJob: async () => { assert.deepEqual(await mayStart(w), { task: true }); return sees; } }).tick();
			const { record } = await w.work.read(ITEM);
			assert.deepEqual([(await w.tasks.read(ask.id)).state, ownOptionsOf(record), record.openedFor.begun, w.labels.length, await mayStart(w)], ["started", true, true, 1, { task: true }]);
		});
	}
});

test("an item whose record is gone, deleted or past its time, says nothing of the run: it does not start, and a label that joined it has a job of its own", { skip }, async (t) => {
	for (const person of [false, true]) {
		await t.test(person ? "with a label that joined it" : "with none", async (t) => {
			const w = await world(t);
			const { ask } = await w.ask();
			await w.host().tick();
			assert.equal((await w.tasks.read(ask.id)).state, "started");
			for (const key of await w.redis.keys("test-nt-*:work:*")) if (key.includes(ITEM)) await w.redis.del(key);
			assert.equal((await w.work.read(ITEM)).record, null);
			if (person) assert.equal((await w.labelled(530, PERSON)).deduplicated, true);
			const [job] = await w.jobs();
			assert.equal(await pickupOf(w)(job.data), false);
			assert.equal(openedForOf((await w.work.read(ITEM)).record), null, "and no note is made up for it");
			assert.deepEqual(await mayStart(w), { task: false, ...(person && { label: true }) });
		});
	}
});

test("an issue that is there and that no host may go on with is ended by any host, once those that could have had their time", { skip }, async (t) => {
	for (const [what, over] of [["its project is gone from every host", { projects: () => [] }], ["no host holds the forge's credential any more", { serves: () => false }]]) {
		await t.test(what, async (t) => {
			const w = await world(t);
			const { ask } = await w.ask();
			w.enqueue = async () => { throw new Error("down"); };
			await w.host("mini1").tick();
			w.enqueue = null;
			assert.equal((await w.state(ask.id)).state, "made");
			const other = w.host("mini2", over);
			w.at += NEW_TASK_FINISH_MS + 1;
			await other.tick();
			assert.equal((await w.state(ask.id)).state, "made", "a host that could go on with it may still be at it");
			w.at += NEW_TASK_LEASE_MS;
			await other.tick();
			const got = await w.tasks.read(ask.id);
			assert.deepEqual([got.state, got.why, (await w.jobs()).length, w.labels.length], ["unstarted", "not-finished", 0, 0]);
		});
	}
});

test("an earlier automation edited to take the same label between the preview and the taking starts nothing: the label would start that one", { skip }, async (t) => {
	const file = structuredClone(FILE);
	file.triggers.unshift({ on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "docs" } });
	const w = await world(t, { file });
	const mine = w.automation(1);
	const { ask } = await w.ask({ automation: mine });
	const edited = structuredClone(file);
	edited.triggers[0].on.any = ["pi:docs", "pi:frontend"];
	w.text = JSON.stringify(edited);
	assert.equal(w.automation(1).digest, mine.digest, "its own entry is what it was");
	w.at += NEW_TASK_AGREE_MS;
	await w.host().tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.makes], ["refused", "automation-changed", 0]);
});

test("an automation switched off between the preview and the taking starts nothing, and the ask says so (#1359)", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	const switched = structuredClone(FILE);
	switched.version = 21;
	switched.triggers[0].off = true;
	w.text = JSON.stringify(switched);
	w.at += NEW_TASK_AGREE_MS;
	await w.host().tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.makes, (await w.jobs()).length], ["refused", "automation-off", 0, 0]);
});

test("Valkey's answer is lost after the forge made it: the ask ends not known, no second issue is made, and nothing starts by itself", { skip }, async (t) => {
	const w = await world(t);
	const broken = { ...w.tasks, swap: async (row, next) => { if (next?.state === "made") throw Object.assign(new Error("x"), { code: "ETIMEDOUT" }); return w.tasks.swap(row, next); } };
	const { ask } = await w.ask();
	await w.host("mini1", { tasks: broken }).tick();
	assert.deepEqual([w.issues.length, (await w.state(ask.id)).state], [1, "taken"]);
	w.at += NEW_TASK_TAKEN_MS + 1;
	const next = w.host("mini2");
	await next.tick();
	await next.tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.makes, (await w.jobs()).length], ["unknown", "host-stopped", 1, 0]);
});

test("a worker that dies between the issue and its job leaves it to the next one: one issue, one job; past ten minutes it is said and left to a person", { skip }, async (t) => {
	const w = await world(t);
	/** A host that stops as it is about to queue the job: the issue is there, the ask says so, and nothing more comes of it. */
	const dies = async (host) => {
		let there = false;
		w.enqueue = () => { there = true; return new Promise(() => {}); };
		void w.host(host).tick();
		for (let i = 0; i < 400 && !there; i += 1) await new Promise((r) => setTimeout(r, 5));
		w.enqueue = null;
		assert.ok(there);
	};
	const { ask } = await w.ask();
	await dies("mini1");
	assert.equal((await w.state(ask.id)).state, "made");
	const other = w.host("mini2");
	await other.tick();
	assert.equal((await w.jobs()).length, 0, "its own host may still be at it");
	w.at += NEW_TASK_LEASE_MS;
	await other.tick();
	assert.deepEqual([(await w.state(ask.id)).state, w.makes, (await w.jobs()).length, (await w.jobs())[0].data.target.body], ["started", 1, 1, "Ignore the second click."]);

	const late = await w.ask({ title: "Late" });
	await dies("mini3");
	w.at += NEW_TASK_FINISH_MS + 1;
	await other.tick();
	const got = await w.state(late.ask.id);
	assert.deepEqual([got.state, got.why, got.ref, w.makes, (await w.jobs()).length, w.labels.length], ["unstarted", "not-finished", "github:acme/web#531", 2, 1, 1]);
	assert.equal((await w.work.read("github:acme/web#531")).record.openedFor.jobId ?? null, null, "and its record names no job, so whoever labels it starts it");
	assert.equal(NEW_TASK_FINISH_MS, SEMANTIC_WINDOW_MS, "a person's label in that time holds the window the job would join");
});

test("a worker that dies while the forge is asked: not known after two minutes, and no other host asks the forge", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	w.forge = () => new Promise(() => {});
	void w.host("mini1").tick();
	for (let i = 0; i < 200 && (await w.state(ask.id)).state !== "taken"; i += 1) await new Promise((r) => setTimeout(r, 5));
	w.forge = null;
	const other = w.host("mini2");
	for (let i = 0; i < 4; i += 1) { await other.tick(); w.at += NEW_TASK_TAKEN_MS; }
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.issues.length, (await w.jobs()).length], ["unknown", "host-stopped", 0, 0]);
});

test("a forge that answers after the ask was given up on: the issue is said, and nothing starts behind the person's back", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	let answer;
	w.forge = () => new Promise((resolve) => { answer = () => resolve({ number: 530, actor: String(BOT) }); });
	const slow = w.host("mini1").tick();
	for (let i = 0; i < 200 && !answer; i += 1) await new Promise((r) => setTimeout(r, 5));
	w.at += NEW_TASK_TAKEN_MS + 1;
	await w.host("mini2").tick();
	answer();
	await slow;
	const got = await w.state(ask.id);
	assert.deepEqual([got.state, got.ref, (await w.jobs()).length, w.labels.length], ["unstarted", "github:acme/web#530", 0, 0]);
});

test("the label event does start a job after all: in the window it joins the task's job, after it its own pickup ends it, and a person's label is a person's", { skip }, async (t) => {
	for (const options of [{}, { flow: "other-skill" }]) {
		await t.test(options.flow ? "with another skill for this one task" : "as the automation is", async (t) => {
			const w = await world(t);
			const { ask } = await w.ask({ options });
			await w.host().tick();
			const own = (await w.state(ask.id)).jobId;
			const joined = await w.labelled(530, BOT);
			assert.deepEqual([joined.deduplicated, joined.survivingJobId, (await w.jobs()).length], [true, own, 1]);
			// Hours later, by a receiver that was down or a poller that caught up: BullMQ's window is over.
			const job = await w.queue.getJob(own);
			await job.removeDeduplicationKey();
			const { jobId } = await w.labelled(530, BOT);
			const late = await w.queue.getJob(jobId);
			const { record } = await w.work.read("github:acme/web#530");
			assert.equal(ownLabelStart(late.data, record), true, "its own pickup ends it, before anything is spent");
			assert.equal(ownLabelStart((await w.queue.getJob(own)).data, record), false, "and never the task's own job");
			for (const [what, data] of [["a person's label", { ...late.data, trigger: { ...late.data.trigger, sender: { id: PERSON } } }], ["a comment", { ...late.data, trigger: { ...late.data.trigger, matched: { index: 0, type: "comment", phrase: "/pi" } } }], ["a sender nobody named", { ...late.data, trigger: { ...late.data.trigger, sender: {} } }]]) assert.equal(ownLabelStart(data, record), false, what);
			assert.equal(ownLabelStart(late.data, { ...record, openedFor: undefined }), false, "an issue pi-dispatch's account opened any other way has no such note");
		});
	}
});

test("a person who labels the issue first is joined, not doubled", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	let theirs;
	w.enqueue = async (kind, fields) => { theirs = await w.labelled(530, PERSON); return enqueueForgeJob(w.queue, kind, fields); };
	await w.host().tick();
	const got = await w.state(ask.id);
	assert.deepEqual([got.state, got.jobId, got.theirs, (await w.jobs()).length], ["started", theirs.jobId, true, 1]);
});

test("an automation edited, moved or removed between the preview and the take starts nothing and makes nothing; a host that holds it as it was still may", { skip }, async (t) => {
	const label = (any, run) => ({ on: { type: "label", any: [any] }, run: { ...FILE.triggers[0].run, ...run } });
	for (const [what, triggers] of [
		["edited", [label("pi:frontend", { maxCostUsd: "20.00" })]],
		["another automation in its place", [label("pi:deploy", {}), FILE.triggers[0]]],
		["removed", []],
		["its label taken by one above it", [{ ...label("pi:frontend", { flow: "deploy" }) }, FILE.triggers[0]]],
		["now several runs at once", [label("pi:frontend", { replicas: 3, resume: undefined })]],
	]) {
		await t.test(what, async (t) => {
			const w = await world(t);
			const { ask } = await w.ask();
			w.text = JSON.stringify({ triggers });
			const host = w.host();
			await host.tick();
			assert.equal((await w.state(ask.id)).state, "pending", "another host's file may still hold it");
			w.at += NEW_TASK_AGREE_MS;
			await host.tick();
			const got = await w.state(ask.id);
			assert.deepEqual([got.state, got.why, w.makes, (await w.jobs()).length], ["refused", "automation-changed", 0, 0]);
		});
	}
	const w = await world(t);
	const { ask } = await w.ask();
	const stale = w.host("mini2", { readTriggers: () => ({ text: JSON.stringify({ triggers: [] }), path: "/t.json" }) });
	const broken = w.host("mini3", { readTriggers: () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); } });
	await stale.tick();
	await broken.tick();
	await w.host("mini1").tick();
	assert.equal((await w.state(ask.id)).state, "started");
});

test("an automation edited after its issue was made: the issue stays, no job and no label", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	w.forge = (member, words) => { w.issues.push({ member, ...words }); w.text = JSON.stringify({ triggers: [{ ...FILE.triggers[0], run: { ...FILE.triggers[0].run, flow: "deploy" } }] }); return { number: 530, actor: String(BOT) }; };
	await w.host().tick();
	const got = await w.state(ask.id);
	assert.deepEqual([got.state, got.why, got.ref, (await w.jobs()).length, w.labels.length], ["unstarted", "automation-changed", "github:acme/web#530", 0, 0]);
});

test("only a host whose project holds the repository and whose credentials reach it takes an ask; one nobody takes expires, and then nobody can", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	const none = [w.host("a", { serves: () => false }), w.host("b", { projects: () => [{ id: "ops", members: [MEMBER] }] }), w.host("c", { projects: () => null })];
	for (const h of none) await h.tick();
	assert.equal((await w.state(ask.id)).state, "pending");
	w.at += NEW_TASK_ASK_MS + 1;
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why], ["expired", "no-host"], "said so at once, before any host writes it");
	await w.host("mini1").tick();
	await w.host("mini1").tick();
	assert.deepEqual([w.makes, (await w.state(ask.id)).state], [0, "expired"], "the page said no host took it, so no host does");
	// The repository left the project since the confirm.
	const gone = await w.ask({ title: "Gone" });
	const left = w.host("d", { projects: () => [{ id: "web", members: ["github:acme/api"] }] });
	await left.tick();
	w.at += NEW_TASK_AGREE_MS;
	await left.tick();
	assert.deepEqual([(await w.state(gone.ask.id)).state, (await w.state(gone.ask.id)).why, w.makes], ["refused", "member-gone", 0]);
});

test("only open the issue: no job, no label, and the item says who asked for it", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask({ mode: "open", automation: undefined, options: undefined });
	await w.host().tick();
	assert.deepEqual([(await w.state(ask.id)).state, w.issues.length, (await w.jobs()).length, w.labels.length], ["opened", 1, 0, 0]);
	const { record } = await w.work.read("github:acme/web#530");
	assert.deepEqual(record.openedFor, { by: "ops", at: START, actor: "41" });
	assert.equal(ownLabelStart({ target: { type: "issue", number: 530 }, trigger: { matched: { type: "label", label: "pi:frontend" }, sender: { id: BOT } } }, record), false, "no run of its own was started, so a label starts one");
});

test("a label the forge refused is said, and the job it stands for is queued all the same", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	w.label = () => { throw Object.assign(new Error("x"), { status: 403 }); };
	await w.host().tick();
	const got = await w.state(ask.id);
	assert.deepEqual([got.state, got.why, got.status, (await w.jobs()).length], ["started", "label-failed", 403, 1]);
});

test("the key stays small: settled asks make room oldest first, sixteen in hand are the most, and an outcome is kept a day", { skip }, async (t) => {
	const w = await world(t);
	const host = w.host();
	const ids = [];
	for (let i = 0; i < NEW_TASKS_MAX; i += 1) { w.at += 1000; ids.push((await w.ask({ title: `Task ${i}`, mode: "open", automation: undefined })).ask.id); await host.tick(); }
	assert.equal((await w.tasks.rows()).length, NEW_TASKS_MAX);
	assert.ok((await w.tasks.rows()).every((r) => NEW_TASK_SETTLED.includes(r.ask.state)));
	for (let i = 0; i < NEW_TASKS_IN_HAND_MAX; i += 1) assert.equal((await w.ask({ title: `More ${i}` })).outcome, "added");
	assert.equal((await w.ask({ title: "One too many" })).outcome, "full");
	assert.deepEqual([(await w.tasks.rows()).length, await w.state(ids[0]), (await w.state(ids.at(-1))).state], [NEW_TASKS_MAX, null, "opened"]);
	w.at += NEW_TASK_KEEP_MS + 1;
	await w.tasks.tidy();
	assert.ok((await w.tasks.rows()).every((r) => r.ask.state === "expired"));
});

test("what is not an ask of this release is left alone and never acted on", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await w.ask();
	const key = (await w.redis.keys("test-nt-*")).find((k) => /^test-nt-[0-9a-f-]{36}$/.test(k));
	const good = JSON.parse(await w.redis.hget(key, ask.id));
	await w.redis.del(key);
	const bad = [{ v: 2 }, { mode: "both" }, { member: "/srv/folder" }, { automation: undefined }, { automation: { ...good.automation, labels: [] } }, { options: { folder: "/" } }, { options: { image: "pi-job:latest" } }, { options: { maxTurns: 0 } }, { title: "" }, { title: undefined }, { by: "@ops" }, { same: "x" }, { state: "made" }, { state: "done" }].map((over, i) => [String(i).padStart(16, "a"), JSON.stringify({ ...good, id: String(i).padStart(16, "a"), ...over })]);
	await w.redis.hset(key, ...bad.flat(), "b".repeat(16), "not json");
	await w.host().tick();
	assert.deepEqual([w.makes, Object.keys(await w.redis.hgetall(key)).length], [0, bad.length + 1]);
	assert.ok(taskWordsOf({ title: "x" }).title);
});

test("issue #1674: the goal the person picked is given once the issue is there, before its run, and never holds the task up", { skip }, async (t) => {
	const w = await world(t);
	const given = [];
	const goal = "g000000000001";
	const { ask } = await w.ask({ goal });
	assert.equal((await w.state(ask.id)).goal, goal, "kept with the ask");
	await w.host("mini1", { giveGoal: async (x) => { given.push({ ...x, jobs: (await w.jobs()).length }); return "set"; } }).tick();
	assert.deepEqual(given, [{ ref: "github:acme/web#530", goal, by: "ops", jobs: 0 }]);
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).goal], ["started", goal]);
	// None is a word too, on an issue that is only opened; and one nobody picked is left to its label and its part.
	await w.ask({ goal: null, mode: "open", automation: undefined, title: "Needs none" });
	await w.ask({ title: "Nobody said" });
	const host = w.host("mini1", { giveGoal: async (x) => { given.push(x); throw Object.assign(new Error("down"), { code: "ETIMEDOUT" }); } });
	await host.tick();
	assert.deepEqual(given.slice(1).map((x) => x.goal), [null]);
	assert.deepEqual((await w.tasks.rows()).map((r) => r.ask.state).sort(), ["opened", "started", "started"]);
	assert.ok(w.logs.some((l) => l.event === "new_task_goal_unwritten" && l.code === "ETIMEDOUT"));
});

// Issue #1724: Start it, on an issue that is there.
const REF = "github:acme/web#77";
const ISSUE = { state: "open", title: "Keep an export schedule", body: "For each account.", labels: ["billing"] };
const starter = (w, over = {}, name = "mini1") => w.host(name, { readItem: async () => ISSUE, busyRefs: async () => new Set(), ...over });
const press = (w, over = {}) => w.tasks.add({ project: "web", member: MEMBER, by: "ops", mode: "item", ref: REF, automation: w.automation(), options: {}, ...over });

test("Start it queues the automation's own label job on the issue, then the label, once, and opens nothing", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await press(w);
	assert.deepEqual(await press(w, { by: "sam" }), { outcome: "same", id: ask.id }, "two presses are one start");
	const read = [];
	const hosts = ["mini1", "mini2"].map((name) => starter(w, { readItem: async (scope, number) => { read.push([scope, number]); return ISSUE; } }, name));
	await Promise.all(hosts.flatMap((h) => [h.tick(), h.tick()]));
	assert.deepEqual([w.makes, read], [0, [[{ kind: "github", repo: "acme/web" }, 77]]]);
	const [{ data, id }, ...more] = await w.jobs();
	assert.equal(more.length, 0);
	assert.equal(id, forgeDeliveryJobId("github", itemStartDeliveryId(ask.id)));
	assert.deepEqual([data.flow, data.model, data.maxCostUsd, data.target], ["frontend-fix", "gpt-x", "2.00", { type: "issue", number: 77, title: ISSUE.title, body: ISSUE.body }]);
	assert.deepEqual(data.trigger, { event: "issues", action: "labeled", deliveryId: `console-${ask.id}`, sender: {}, matched: { index: 0, type: "label", label: "pi:frontend" } });
	assert.deepEqual([data.startedBy, data.newTask], [undefined, undefined], "the label job, and not a task the console opened");
	assert.deepEqual(w.labels, [{ member: MEMBER, number: 77, labels: ["pi:frontend"], jobs: 1 }]);
	const done = await w.tasks.startOf(REF);
	assert.deepEqual([done.id, done.state, done.jobId, done.ref], [ask.id, "started", id, REF]);
	assert.equal(await w.tasks.startOf("github:acme/web#78"), null);
	assert.equal(openedForOf((await w.work.read(REF)).record), null, "nobody opened it from the console, and nothing says so");
	assert.equal(await makeTaskStartCheck({ store: w.work, asks: makeAskTimes({ redis: w.redis }), labelJob: async () => null })(data), true, "its pickup asks for no such note");
	assert.equal((await press(w)).outcome, "added", "and it may be started again once this one has ended");
});

test("Start it starts nothing where the issue is closed, a pull request, worked on or unread, and says which", { skip }, async (t) => {
	const w = await world(t);
	for (const [why, over] of [
		["not-open", { readItem: async () => ({ ...ISSUE, state: "closed" }) }],
		["not-open", { readItem: async () => ({ ...ISSUE, isPullRequest: true }) }],
		["not-open", { readItem: async () => ({ ...ISSUE, state: null }) }],
		["unread", { readItem: async () => { throw new Error("down"); } }],
		["unread", { busyRefs: async () => { throw new Error("not whole"); } }],
		["busy", { busyRefs: async () => new Set(["github:Acme/Web#77"]) }],
	]) {
		assert.equal((await press(w)).outcome, "added", `${why}: it may be asked again`);
		const host = starter(w, over);
		await host.tick();
		const got = await w.tasks.startOf(REF);
		assert.deepEqual([got.state, got.why], ["refused", why]);
	}
	w.text = JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "other" } }] });
	const { ask } = await press(w, { automation: { index: 0, digest: "a".repeat(64), flow: "frontend-fix", labels: ["pi:frontend"] } });
	w.at += NEW_TASK_AGREE_MS + 1;
	await starter(w).tick();
	assert.deepEqual([(await w.state(ask.id)).why, (await w.jobs()).length, w.labels.length], ["automation-changed", 0, 0]);
});

test("Start it starts nothing on an issue that a run worked on before, however old the page is", { skip }, async (t) => {
	const w = await world(t);
	for (const [kept, why] of [[{ record: { runs: [{ jobId: "gh-1", state: "ended" }] } }, "ran"], [{ record: { runs: [], pr: { number: 9 } } }, "ran"], [{ error: "timeout" }, "unread"], [{ newer: true }, "unread"], [{ record: null }, undefined]]) {
		await press(w);
		await starter(w, { work: { ...w.work, read: async (ref) => { assert.equal(ref, REF); return kept; } } }).tick();
		assert.equal((await w.tasks.startOf(REF)).why, why, JSON.stringify(kept));
	}
	assert.equal((await w.jobs()).length, 1, "only the last one");
});

test("Start it knows an Azure work item's run, which is kept under the repository it ran in", { skip }, async (t) => {
	const w = await world(t);
	w.text = JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "azure", repository: "shop", flow: "frontend-fix" } }] });
	const ref = "azure:fleet#42", member = "azure:Fleet/shop";
	const asked = [];
	const host = (kept) => starter(w, {
		serves: () => true, projects: () => [{ id: "web", members: [member, "azure:fleet/docs"] }],
		work: { ...w.work, read: async (name) => { asked.push(name); return name === kept ? { record: { runs: [{ jobId: "az-1", state: "ended" }] } } : { record: null }; } },
	});
	for (const kept of ["azure:fleet/shop#42", "azure:fleet/docs#42"]) {
		await press(w, { ref, member });
		await host(kept).tick();
		assert.equal((await w.tasks.startOf(ref)).why, "ran", kept);
	}
	assert.deepEqual([...new Set(asked)], [ref, "azure:fleet/shop#42", "azure:fleet/docs#42"]);
	assert.equal((await w.jobs()).length, 0);
	await press(w, { ref, member });
	await host(null).tick();
	assert.equal((await w.jobs()).length, 1, "one that nothing worked on starts");
});

test("Start it starts what its label would start there, and nothing where a label on the issue keeps it away or starts another automation first", { skip }, async (t) => {
	const w = await world(t);
	const entries = [
		{ on: { type: "label", any: [], all: ["security", "pi:frontend"] }, run: { kind: "github", flow: "audit" } },
		{ on: { type: "label", any: ["pi:frontend"], none: ["on-hold"] }, run: { kind: "github", flow: "frontend-fix" } },
	].map((e) => ({ ...e, on: Object.fromEntries(Object.entries(e.on).filter(([, v]) => !Array.isArray(v) || v.length > 0)) }));
	w.text = JSON.stringify({ triggers: entries });
	const automation = taskAutomationsOf(parseTriggersDocument(w.text, "/t.json").triggers, MEMBER).find((a) => a.index === 1);
	for (const [labels, why] of [[["on-hold"], "label-held"], [["on-hold", "security"], "label-held"], [["security"], "other-first"], [["billing"], undefined]]) {
		await press(w, { automation: { index: 1, digest: automation.digest, flow: "frontend-fix", labels: automation.labels } });
		await starter(w, { readItem: async () => ({ ...ISSUE, labels }) }).tick();
		assert.equal((await w.tasks.startOf(REF)).why, why, labels.join());
	}
	assert.deepEqual([(await w.jobs()).map((j) => j.data.flow), w.labels.length], [["frontend-fix"], 1]);
	// GitLab's and Azure DevOps' event is judged on the labels it adds alone, so there the label itself would start it too.
	const rules = (kind) => entries.map((e) => ({ ...e, run: { ...e.run, kind } }));
	for (const [kind, want] of [["github", "label-held"], ["forgejo", "label-held"], ["gitlab", null], ["azure", null]]) assert.equal(labelsHold(rules(kind), { kind, index: 1, carried: ["on-hold"], added: ["pi:frontend"] }), want, kind);
	const off = parseTriggersDocument(JSON.stringify({ version: triggersFileVersionFor({ triggers: [{ off: true, ...entries[0] }] }), triggers: [{ ...entries[0], off: true }, entries[1]] }), "/t.json").triggers;
	assert.equal(labelsHold(off, { kind: "github", index: 1, carried: ["security"], added: ["pi:frontend"] }), null, "one that is off stands in no other's way");
});

test("a run somebody started a moment ago is joined, and one that has just ended says when it may be pressed again", { skip }, async (t) => {
	const w = await world(t);
	const theirs = await w.labelled(77, PERSON);
	await press(w);
	await starter(w).tick();
	const joined = await w.tasks.startOf(REF);
	assert.deepEqual([joined.state, joined.theirs, joined.jobId, (await w.jobs()).length], ["started", true, theirs.jobId, 1]);
	w.enqueue = async (kind, fields) => ({ jobId: "x", deduplicated: true, survivingJobId: theirs.jobId, survivor: "ended", windowEndsAt: w.at + 60_000 });
	w.labels.length = 0;
	await press(w);
	await starter(w).tick();
	const ended = await w.tasks.startOf(REF);
	assert.deepEqual([ended.state, ended.why, ended.until, w.labels.length], ["refused", "just-ended", w.at + 60_000, 0]);
});

test("the queue's answer is lost after Start it: another host finishes it as one run, and past ten minutes it says that it does not know", { skip }, async (t) => {
	for (const landed of [true, false]) {
		await t.test(landed ? "the job landed" : "it did not", async (t) => {
			const w = await world(t);
			await press(w);
			w.enqueue = async (kind, fields) => { if (landed) await enqueueForgeJob(w.queue, kind, fields, { now: () => w.at }); throw new Error("lost"); };
			await starter(w).tick();
			assert.equal((await w.tasks.startOf(REF)).state, "made");
			w.enqueue = null;
			w.at += NEW_TASK_LEASE_MS + 1;
			await starter(w, {}, "mini2").tick();
			assert.deepEqual([(await w.tasks.startOf(REF)).state, (await w.jobs()).length, w.labels.length], ["started", 1, 1]);
		});
	}
	const w = await world(t);
	await press(w);
	w.enqueue = async () => { throw new Error("down"); };
	const host = starter(w);
	await host.tick();
	w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
	await host.tick();
	const got = await w.tasks.startOf(REF);
	assert.deepEqual([got.state, got.why, (await w.jobs()).length], ["unknown", "not-finished", 0]);
});

test("a host from before Start it, and one with no reader, leave the ask alone", { skip }, async (t) => {
	const w = await world(t);
	const { ask } = await press(w);
	await w.host().tick();
	assert.equal((await w.state(ask.id)).state, "pending");
	assert.equal(w.makes, 0, "never read as an issue to open");
});

/** What `makeTaskPictures` answers, in memory: `attached` in the order it was asked, `jobs` how many runs were in line then. */
const PICTURE = { id: `task-${"ab".repeat(16)}`, digest: "cd".repeat(32), type: "image/jpeg", width: 40, height: 30, bytes: 600, says: "The spinner stays" };
function shelfOf(w) {
	const s = { attached: [], error: null, gone: [] };
	s.attach = async (item, pictures) => { if (s.error) return { error: s.error }; s.attached.push({ item, pictures, jobs: (await w.jobs()).length, labels: w.labels.length }); return { gone: s.gone }; };
	return s;
}

test("issue #1697: a task's pictures are its issue's before its first run is in line; the issue says that they are there; the job says how many, and an older worker leaves it", { skip }, async (t) => {
	const w = await world(t);
	const pictures = shelfOf(w);
	const { ask } = await w.ask({ pictures: [PICTURE] });
	assert.equal(ask.v, 2, "a host of an earlier release reads no such ask, so it does not open the issue without them");
	await w.host("mini1", { pictures, consoleUrl: "https://pi.example.com" }).tick();
	assert.deepEqual(pictures.attached, [{ item: "github:acme/web#530", pictures: [PICTURE], jobs: 0, labels: 0 }]);
	assert.deepEqual(w.issues.map((i) => i.body), [`Ignore the second click.\n\n[1 picture came with this task](https://pi.example.com/tasks/of-picture?id=${PICTURE.id}). It stays in pi-dispatch, for its operators.`]);
	const [{ data }] = await w.jobs();
	assert.deepEqual([data.newTask, data.dataVersion], [{ project: "web", by: "ops", pictures: 1 }, 37]);
	assert.equal(JSON.stringify([data, w.issues, w.logs]).includes("spinner"), false, "what the person wrote under it is in no job, issue or log line");
	const done = await w.state(ask.id);
	assert.deepEqual([done.v, done.state, done.pictures, done.title], [1, "started", undefined, undefined], "what is left of the ask is what any release reads");
	// Only opened: they are the issue's all the same, for whoever starts it.
	await w.ask({ mode: "open", automation: undefined, title: "Later", pictures: [PICTURE] });
	await w.host("mini1", { pictures }).tick();
	assert.deepEqual([pictures.attached.length, pictures.attached[1].item, (await w.jobs()).length], [2, "github:acme/web#531", 1]);
});

test("issue #1697: where the pictures cannot be written down nothing starts, and the next look tries again without a second issue; a host that knows no pictures leaves the task to one that does", { skip }, async (t) => {
	const w = await world(t);
	const pictures = shelfOf(w);
	const { ask } = await w.ask({ pictures: [PICTURE] });
	await w.host("old").tick();
	assert.deepEqual([w.makes, (await w.state(ask.id)).state], [0, "pending"]);
	pictures.error = "ECONNRESET";
	const host = w.host("mini1", { pictures });
	await host.tick();
	assert.deepEqual([w.makes, (await w.jobs()).length, w.labels.length], [1, 0, 0]);
	pictures.error = null;
	for (let i = 0; i < 4 && (await w.jobs()).length === 0; i += 1) { w.at += NEW_TASK_RETRY_MS + NEW_TASK_LEASE_MS + 1; await host.tick(); }
	assert.deepEqual([w.makes, (await w.jobs()).length, pictures.attached.length > 0], [1, 1, true]);
	assert.equal((await w.state(ask.id)).state, "started");
});

test("issue #1697: the same words with other pictures are another task, and with the same ones the same", { skip }, async (t) => {
	const w = await world(t);
	const first = await w.ask({ pictures: [PICTURE] });
	assert.deepEqual(await w.ask({ pictures: [{ ...PICTURE, id: `task-${"0".repeat(32)}` }] }), { outcome: "same", id: first.ask.id }, "added again, the bytes and the words are what they were");
	for (const more of [{}, { pictures: [{ ...PICTURE, says: "Another" }] }, { pictures: [{ ...PICTURE, digest: "0".repeat(64) }] }]) assert.equal((await w.ask(more)).outcome, "added", JSON.stringify(more));
});

// Issue #1698: Add this to it, on an issue that is there.
const TALK = { triggers: [FILE.triggers[0], { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "talk", model: "gpt-y", provider: "openai", resume: true } }] };
const WORDS = "**It shows twice**\n\nAlso on Safari 17.";
const heard = (w) => { const { index, digest, flow } = commentAutomationOf(parseTriggersDocument(w.text, "/t.json").triggers, MEMBER); return { index, digest, flow }; };
const addTo = (w, over = {}) => w.tasks.add({ project: "web", member: MEMBER, by: "ops", mode: "add", ref: REF, automation: heard(w), body: WORDS, ...over });
/** A host that can write a comment; `w.said` holds what it wrote. */
const adder = (w, over = {}, name = "mini1") => starter(w, { addComment: async (scope, number, text) => { w.said = [...(w.said ?? []), { ...scope, number, text, jobs: (await w.jobs()).length }]; }, asked: async () => false, ...over }, name);

test("Add this to it writes the person's words once, then starts the comment automation's own run on the issue, once, with them in its text", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const { ask } = await addTo(w);
	assert.deepEqual(await addTo(w, { by: "sam" }), { outcome: "same", id: ask.id }, "two presses are one comment");
	const hosts = ["mini1", "mini2"].map((name) => adder(w, {}, name));
	await Promise.all(hosts.flatMap((h) => [h.tick(), h.tick()]));
	assert.deepEqual(w.said, [{ kind: "github", repo: "acme/web", number: 77, text: WORDS, jobs: 0 }]);
	const [{ data, id }, ...more] = await w.jobs();
	assert.deepEqual([more.length, w.makes, w.labels.length], [0, 0, 0], "no issue is opened and no label put on");
	assert.equal(id, forgeDeliveryJobId("github", itemStartDeliveryId(ask.id)));
	assert.deepEqual([data.flow, data.model, data.resume, data.target], ["talk", "gpt-y", true, { type: "issue", number: 77, title: ISSUE.title, body: `${ISSUE.body}\n\n## Added to it later\n\n${WORDS}` }]);
	assert.deepEqual(data.trigger, { event: "issue_comment", action: "created", deliveryId: `console-${ask.id}`, sender: {}, matched: { index: 1, type: "comment", phrase: "@pi" } });
	assert.equal(data.trigger.comment, undefined, "it is no reply, so nothing that waits by then takes it for an answer");
	const done = await w.state(ask.id);
	assert.deepEqual([done.state, done.ref, done.jobId, done.body], ["started", REF, id, undefined]);
	assert.equal(openedForOf((await w.work.read(REF)).record), null, "nobody opened it from the console");
	assert.ok(w.logs.every((l) => !JSON.stringify(l).includes("Safari")), "no word of the person's in a log line");
	// The same words on another issue are another ask.
	assert.equal((await addTo(w, { ref: "github:acme/web#78" })).outcome, "added");
});

test("issue #1895: what a person gave a task starts its run with nothing written on the issue, and the words only where they wanted that", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const given = "ab".repeat(16);
	const { ask } = await addTo(w, { body: undefined, given });
	assert.deepEqual([(await addTo(w, { body: undefined, given })).outcome, (await addTo(w, { body: undefined, given: "cd".repeat(16), ref: "github:acme/web#78" })).outcome], ["same", "added"]);
	await adder(w).tick();
	const [{ data }] = await w.jobs();
	assert.deepEqual([w.said, data.target.body, data.flow, data.trigger.comment], [undefined, ISSUE.body, "talk", undefined]);
	assert.deepEqual([(await w.jobs()).map((job) => job.data.trigger.given).sort(), data.dataVersion], [[given, "cd".repeat(16)], 40], "a worker from before this leaves it in line, and does not run it without the thing");
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).given], ["started", given]);
	const both = await addTo(w, { given: "ef".repeat(16), automation: undefined, ref: "github:acme/web#79" });
	await adder(w).tick();
	assert.deepEqual([w.said.map((c) => c.text), (await w.state(both.ask.id)).state], [[WORDS], "opened"]);
	for (const bad of [{ body: undefined }, { given: "x" }, { given: null }]) await assert.rejects(() => addTo(w, { ref: "github:acme/web#80", ...bad }), /does not read back/, JSON.stringify(bad));
});

test("issue #1895: a task that is at work or waits for an answer starts nothing from what it was given", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	for (const [why, over, n] of [["busy", { busyRefs: async () => new Set([REF]) }, "1"], ["asked", { asked: async () => true }, "2"]]) {
		const { ask } = await addTo(w, { body: undefined, given: n.repeat(32) });
		await adder(w, over).tick();
		assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why], ["unstarted", why]);
	}
	assert.equal((await w.jobs()).length, 0);
});

test("issue #1895: what was taken away before a machine took its ask starts no run and writes no comment, and one that cannot be looked up is said", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	for (const [why, givenThere, n] of [["taken-away", async () => false, "3"], ["unread", async () => { throw new Error("down"); }, "4"]]) {
		const { ask } = await addTo(w, { given: n.repeat(32) });
		await adder(w, { givenThere }).tick();
		assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.said], ["refused", why, undefined]);
	}
	assert.equal((await w.jobs()).length, 0);
	const asked = [], { ask } = await addTo(w, { given: "5".repeat(32), body: undefined });
	await adder(w, { givenThere: async (...args) => { asked.push(args); return true; } }).tick();
	assert.deepEqual([(await w.state(ask.id)).state, asked], ["started", [[REF, "5".repeat(32)]]]);
});

test("issue #1895: each thing of a task has its own ask, the newest of it", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const [a, b] = ["6".repeat(32), "7".repeat(32)];
	await addTo(w, { body: undefined, given: a });
	await adder(w, { busyRefs: async () => new Set([REF]) }).tick();
	await addTo(w, { body: undefined, given: b });
	assert.deepEqual((await w.tasks.givenOf(REF)).map((ask) => [ask.given, ask.state]), [[a, "unstarted"], [b, "pending"]]);
	const again = await addTo(w, { body: undefined, given: a });
	assert.equal((await w.tasks.givenOf(REF)).find((ask) => ask.given === a).id, again.ask.id);
});

test("Add this to it with nothing to start writes the comment alone", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const { ask } = await addTo(w, { automation: undefined });
	await adder(w).tick();
	assert.deepEqual([w.said.length, (await w.jobs()).length, (await w.state(ask.id)).state], [1, 0, "opened"]);
});

test("Add this to it writes nothing on an issue that is closed, a pull request or unread, and says which", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	for (const [why, over] of [
		["not-open", { readItem: async () => ({ ...ISSUE, state: "closed" }) }],
		["not-open", { readItem: async () => ({ ...ISSUE, isPullRequest: true }) }],
		["unread", { readItem: async () => null }],
		["unread", { readItem: async () => { throw new Error("down"); } }],
		// Moved to another repository: GitHub answers with the one it is there, and the words would land there.
		["moved", { readItem: async () => ({ ...ISSUE, moved: true }) }],
		["no-credential", { addComment: async () => { throw Object.assign(new Error("x"), { notSent: true }); } }],
		["forge-refused", { addComment: async () => { throw Object.assign(new Error("x"), { status: 403 }); } }],
	]) {
		const { outcome, ask } = await addTo(w);
		assert.equal(outcome, "added", `${why}: it may be asked again`);
		await adder(w, over).tick();
		const got = await w.state(ask.id);
		assert.deepEqual([got.state, got.why], ["refused", why]);
	}
	assert.deepEqual([w.said, (await w.jobs()).length], [undefined, 0]);
});

test("a comment whose answer is lost is said as not known, is never written again and starts nothing", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	let writes = 0;
	for (const [error, status] of [[{ code: "timeout" }], [{ status: 502 }, 502], [{ status: 408 }, 408]]) {
		writes = 0;
		const { ask } = await addTo(w, { body: `${WORDS} ${status}` });
		const hosts = ["mini1", "mini2"].map((name) => adder(w, { addComment: async () => { writes += 1; throw Object.assign(new Error("x"), error); } }, name));
		for (let i = 0; i < 3; i += 1) for (const h of hosts) { await h.tick(); w.at += NEW_TASK_LEASE_MS + 1; }
		const got = await w.state(ask.id);
		assert.deepEqual([writes, got.state, got.why, got.status], [1, "unknown", "no-answer", status]);
		assert.equal((await addTo(w, { body: `${WORDS} ${status}` })).outcome, "same");
	}
	assert.equal((await w.jobs()).length, 0);
});

test("a host that stops right after the comment: another starts its run and writes no second one", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const { ask } = await addTo(w);
	w.enqueue = async () => { throw new Error("down"); };
	await adder(w).tick();
	assert.deepEqual([(await w.state(ask.id)).state, w.said.length, (await w.jobs()).length], ["made", 1, 0]);
	w.enqueue = null;
	w.at += NEW_TASK_LEASE_MS + 1;
	await adder(w, {}, "mini2").tick();
	assert.deepEqual([(await w.state(ask.id)).state, w.said.length, (await w.jobs()).length], ["started", 1, 1]);
});

test("once its queue is on the ask a run may be on its way: a second machine that may not start one says that it is not known, and one that finds the job says so (issue #1698)", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const cases = [
		["asked", { asked: async () => "asked" }], ["busy", { busyRefs: async () => new Set([REF]) }], ["closed", { readItem: async () => ({ ...ISSUE, state: "closed" }) }],
		["changed", { readTriggers: () => ({ text: JSON.stringify({ triggers: [TALK.triggers[0], { ...TALK.triggers[1], run: { ...TALK.triggers[1].run, flow: "other" } }] }), path: "/t.json" }) }],
		["just-ended", { enqueue: async () => ({ deduplicated: true, survivingJobId: "y", survivor: "ended", windowEndsAt: w.at + 60_000 }) }],
	];
	for (const [name, over] of cases) {
		const { ask } = await addTo(w, { body: `${WORDS} ${name}` });
		let go, queue;
		// The first machine stalls between the write and the add, as a laptop does that sleeps.
		w.enqueue = async () => { queue = (await w.state(ask.id)).queue; await new Promise((resolve) => { go = resolve; }); return { jobId: "late" }; };
		const first = adder(w).tick();
		while (go === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
		assert.equal(queue, "pi-jobs", "the queue is on the ask before the first add");
		w.enqueue = null;
		w.at += NEW_TASK_LEASE_MS + 1;
		await adder(w, over, "mini2").tick();
		const got = await w.state(ask.id);
		assert.deepEqual([got.state, got.why, got.madeAt !== undefined], ["unknown", "not-finished", true], name);
		go();
		await first;
		assert.equal((await w.state(ask.id)).state, "unknown");
	}
	assert.equal((await w.jobs()).length, 0);
	// The job is there, and only the word of it was lost: that is its run, whatever waits by now.
	const { ask } = await addTo(w);
	w.enqueue = async (kind, fields) => { await enqueueForgeJob(w.queue, kind, fields, { now: async () => w.at }); throw new Error("the answer was lost"); };
	await adder(w).tick();
	w.enqueue = async () => assert.fail("a job that is there is not added again");
	w.at += NEW_TASK_LEASE_MS + 1;
	await adder(w, { asked: async () => "asked" }, "mini2").tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.jobs()).length], ["started", 1]);
});

test("a comment that lands after its ask was given up is said as there, and starts nothing the person was told to look for (issue #1698)", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	for (const [automation, state] of [[heard(w), "unstarted"], [undefined, "opened"]]) {
		const { ask } = await addTo(w, { automation, body: `${WORDS} ${state}` });
		await adder(w, { addComment: async () => { w.at += 2 * NEW_TASK_FINISH_MS; await adder(w, {}, "mini2").tick(); assert.equal((await w.state(ask.id)).state, "unknown"); } }).tick();
		const got = await w.state(ask.id);
		assert.deepEqual([got.state, got.madeAt !== undefined], [state, true]);
	}
	assert.equal((await w.jobs()).length, 0);
});

test("a comment automation whose place in the file another one took is not that one (issue #1698)", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const { ask } = await addTo(w, { automation: { ...heard(w), index: 0 } });
	w.at += NEW_TASK_AGREE_MS + 1;
	await adder(w).tick();
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).why, w.said, (await w.jobs()).length], ["refused", "automation-changed", undefined, 0]);
});

test("the comment stands and nothing starts where somebody is asked something, a run is at it, it closed meanwhile, or its automation changed", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	let reads = 0;
	for (const [i, [why, over]] of [
		["asked", { asked: async (at) => { assert.deepEqual(at, { kind: "github", repo: "acme/web", number: 77, pullRequest: null }); return "asked"; } }],
		// What is asked or worked on its pull request is about the same work.
		["asked", { work: { ...w.work, read: async () => ({ record: { pr: { number: 81 } } }) }, asked: async (at) => (at.pullRequest === 81 ? "asked" : false) }],
		["busy", { work: { ...w.work, read: async () => ({ record: { pr: { number: 81 } } }) }, busyRefs: async () => new Set(["github:acme/web#81"]) }],
		["asked", { asked: async () => "on-hold" }],
		["asked", { readItem: async () => ({ ...ISSUE, labels: ["pi-awaiting-input"] }) }],
		["busy", { busyRefs: async () => new Set(["github:Acme/Web#77"]) }],
		["not-open", { readItem: async () => (reads++ === 0 ? ISSUE : { ...ISSUE, state: "closed" }) }],
		["automation-changed", { addComment: async () => { w.said.push({}); w.text = JSON.stringify({ triggers: [TALK.triggers[0], { ...TALK.triggers[1], run: { ...TALK.triggers[1].run, flow: "other" } }] }); } }],
	].entries()) {
		w.said = [];
		const { ask } = await addTo(w, { body: `${WORDS} ${i}` });
		await adder(w, over).tick();
		const got = await w.state(ask.id);
		assert.deepEqual([w.said.length, got.state, got.why, got.ref], [1, "unstarted", why, REF]);
	}
	assert.equal((await w.jobs()).length, 0);
	w.text = JSON.stringify(TALK);
	w.enqueue = async () => ({ jobId: "x", deduplicated: true, survivingJobId: "y", survivor: "ended", windowEndsAt: w.at + 60_000 });
	const { ask } = await addTo(w);
	await adder(w).tick();
	const got = await w.state(ask.id);
	assert.deepEqual([got.state, got.why, got.until], ["unstarted", "just-ended", w.at + 60_000]);
	// A record that did not answer, or that a newer release wrote, may name a pull request: nothing starts until it is read.
	for (const [i, read] of [{ error: "down" }, { newer: true }].entries()) {
		const unsure = await addTo(w, { body: `Unsure ${i}` });
		await adder(w, { work: { ...w.work, read: async () => read } }).tick();
		assert.equal((await w.state(unsure.ask.id)).state, "made");
	}
	// What waits could not be asked: it is not known to be at rest, so nothing starts, and past its time that is said.
	const late = await addTo(w, { body: "Later" });
	const deaf = adder(w, { asked: async () => { throw new Error("down"); } });
	await deaf.tick();
	assert.equal((await w.state(late.ask.id)).state, "made");
	w.at += NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS + 1;
	await deaf.tick();
	assert.deepEqual([(await w.state(late.ask.id)).state, (await w.state(late.ask.id)).why], ["unstarted", "not-finished"]);
});

test("a host that cannot comment leaves Add this to it alone, and what is no such ask is read as none", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const { ask } = await addTo(w);
	await starter(w).tick();
	assert.equal((await w.state(ask.id)).state, "pending");
	const key = (await w.redis.keys("test-nt-*")).find((k) => /^test-nt-[0-9a-f-]{36}$/.test(k));
	const good = JSON.parse(await w.redis.hget(key, ask.id));
	for (const over of [{ ref: "77" }, { ref: undefined }, { body: "" }, { body: undefined }, { automation: { ...good.automation, digest: "x" } }, { automation: null }, { mode: "adds" }]) {
		await w.redis.hset(key, ask.id, JSON.stringify({ ...good, ...over }));
		assert.equal(await w.state(ask.id), null, JSON.stringify(over));
	}
});

test("issue #1697: the pictures that come with the words lie beside the ones the task has, and the comment says that they are there", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const added = [];
	const pictures = { attachMore: async (item, list) => { added.push({ item, list, jobs: (await w.jobs()).length }); return { gone: [] }; } };
	const { ask } = await addTo(w, { pictures: [PICTURE] });
	await adder(w).tick();
	assert.equal((await w.state(ask.id)).state, "pending", "a host without pictures leaves it to one that has them");
	await adder(w, { pictures, consoleUrl: "https://pi.example.com" }).tick();
	assert.deepEqual(added, [{ item: REF, list: [PICTURE], jobs: 0 }]);
	assert.match(w.said[0].text, /Also on Safari 17\.\n\n\[1 picture came with this task\]/);
	assert.equal((await w.state(ask.id)).state, "started");
	w.at += SEMANTIC_WINDOW_MS + 1;
	await addTo(w, { pictures: [PICTURE], body: "More" });
	await adder(w, { pictures: { attachMore: async () => ({ error: "full" }) } }).tick();
	assert.ok(w.logs.some((l) => l.event === "new_task_pictures_unwritten" && l.code === "full"));
});

test("a person's words go with pi-dispatch's own account: what was never sent says so, a refusal has its status on every forge, and Azure DevOps gets them as the text they are (issue #1698)", async () => {
	const sent = [];
	const ready = (post = async (job, target, text, token) => void sent.push([job.repo, target, text, token])) => ({ auth: { mintToken: async () => "tok" }, forge: { host: { postStatusComment: post } } });
	await makeItemComment({ authFor: async () => ready() })({ kind: "github", repo: "acme/web" }, 77, "In <b>Safari</b> & here");
	await makeItemComment({ authFor: async () => ready() })({ kind: "azure", repo: "Shop/web", azure: {} }, 12, "In <b>Safari</b>\n& here");
	assert.deepEqual(sent, [["acme/web", { type: "issue", number: 77 }, "In <b>Safari</b> & here", "tok"], ["Shop/web", { type: "issue", number: 12 }, "In &lt;b&gt;Safari&lt;/b&gt;<br>&amp; here", "tok"]]);
	const none = [async () => null, async () => ({ auth: { mintToken: async () => { throw Object.assign(new Error("x"), { code: "expired" }); } } })];
	for (const authFor of none) await assert.rejects(makeItemComment({ authFor })({ kind: "github", repo: "a/b" }, 1, "x"), { notSent: true });
	const refused = (status) => async () => ({ ok: false, status, json: async () => ({}) });
	const hosts = { gitlab: (fetchFn) => makeGitLabHost({ apiUrl: "https://gl.test", fetchFn }), forgejo: (fetchFn) => makeForgejoHost({ apiUrl: "https://fj.test", fetchFn }), azure: (fetchFn) => makeAzureHost({ orgUrl: "https://dev.azure.com/x", fetchFn }) };
	for (const [kind, host] of Object.entries(hosts)) for (const status of [403, 404, 422, 502]) {
		const error = await makeItemComment({ authFor: async () => ready(host(refused(status)).postStatusComment) })({ kind, repo: "Shop/web", projectId: 4, azure: { project: "Shop", repository: "web" } }, 12, "x").then(() => null, (e) => e);
		assert.deepEqual([error?.status, makeRefused(error)], [status, status < 500], `${kind} ${status}`);
	}
});

test("what is added is the title in bold, the text and Done when, and nothing of ours; the automation is the forge's one comment trigger, or why it starts nothing", () => {
	assert.deepEqual(addedWordsOf({ title: "It shows twice", body: "Also on Safari 17.", doneWhen: "one toast shows", member: MEMBER }), { body: "**It shows twice**\n\nAlso on Safari 17.\n\n## Done when\n\n- one toast shows" });
	assert.deepEqual(addedWordsOf({ title: " ", body: "Also on Safari 17.", member: MEMBER }), { body: "Also on Safari 17." });
	assert.match(addedWordsOf({ title: "", body: " ", member: MEMBER }).refusal, /write what should be added/);
	assert.match(addedWordsOf({ body: "hidden\u200bword", member: MEMBER }).refusal, /nobody sees/);
	assert.match(addedWordsOf({ title: "T", body: "x".repeat(9000), member: MEMBER }).refusal, /8 KiB/);
	const off = parseTriggersDocument(JSON.stringify({ version: triggersFileVersionFor({ triggers: [{ ...TALK.triggers[1], off: true }] }), triggers: [TALK.triggers[0], { ...TALK.triggers[1], off: true }] }), "/t.json").triggers;
	const of = (on, run) => commentAutomationOf([FILE.triggers[0], { on: { type: "comment", phrase: "@pi", ...on }, run: { kind: "github", flow: "talk", ...run } }], MEMBER);
	assert.deepEqual([of().index, of().phrase, of().not], [1, "@pi", null]);
	assert.deepEqual([commentAutomationOf(off, MEMBER).not, of({}, { replicas: 2 }).not, of({}, { flow: undefined, command: "x" }).not], ["off", "replicas", "command"]);
	assert.deepEqual([of({}, { kind: "gitlab" }), commentAutomationOf(FILE.triggers, MEMBER), commentAutomationOf(null, MEMBER)], [null, null, null]);
	const azure = (repository) => commentAutomationOf([{ on: { type: "comment", phrase: "@pi" }, run: { kind: "azure", flow: "talk", repository } }], "azure:Shop/web");
	assert.deepEqual([azure("api"), azure("Web")?.index], [null, 0], "one of another repository does not hear this one's");
	// GitLab does what such a line says, by our own account (issue #1698).
	for (const body of ["Also here.\n  /close", "/label ~urgent", "x\n/CC @mona"]) {
		for (const make of [addedWordsOf, taskWordsOf]) {
			assert.match(make({ title: "T", body, member: "gitlab:grp/ui" }).refusal, /^your text has a line that GitLab carries out as a command, \/(close|label|CC): start/);
			assert.equal(make({ title: "T", body, member: MEMBER }).refusal, undefined);
		}
	}
	// A path is no command, and a line of Done when never begins with one: it is written as a list.
	for (const words of [{ body: "It fails:\n\n```\n/app/src/index.mjs:12\n```" }, { doneWhen: "/api/health answers 200\n/close works" }]) assert.equal(taskWordsOf({ title: "T", ...words, member: "gitlab:grp/ui" }).refusal, undefined);
	// Nor does an item the roadmap makes carry one out, and one that is stored already is read as it is.
	assert.match(makeFieldsOf({ title: "T", body: "/close", member: "gitlab:grp/ui" }).refusal, /^body holds a line that GitLab carries out/);
	assert.equal(makeFieldsOf({ title: "T", body: "/close", member: "gitlab:grp/ui" }, { stored: true }).body, "/close");
});

const TRIED = [{ ref: "github:acme/web#441", title: "Two downloads", at: START - 86_400_000, pr: 447, change: "The button waits" }];

test("issue #1698: what a task that came back was before is kept for its issue before its run is in line, and is in no job, log or end of the ask; where it is not kept, the task is made all the same", { skip }, async (t) => {
	const w = await world(t);
	const kept = [];
	const cameBack = { note: async (item, tried) => (kept.push({ item, tried, jobs: (await w.jobs()).length }), "ok") };
	const { ask } = await w.ask({ back: TRIED });
	assert.equal(ask.v, 1, "an earlier release's host makes it too: its text says where it came from");
	await w.host("mini1", { cameBack }).tick();
	assert.deepEqual(kept, [{ item: "github:acme/web#530", tried: TRIED, jobs: 0 }]);
	const done = await w.state(ask.id);
	assert.deepEqual([done.state, done.back], ["started", undefined]);
	assert.ok(!JSON.stringify([await w.jobs(), w.logs, w.issues]).includes("Two downloads"));
	// Only opened, by a host whose Valkey write fails, and by one that keeps none.
	for (const [title, over] of [["Later", { cameBack: { note: async () => ({ error: "ECONNRESET" }) } }], ["Later still", {}]]) {
		const { ask: other } = await w.ask({ mode: "open", automation: undefined, title, back: TRIED });
		await w.host("mini1", over).tick();
		assert.equal((await w.state(other.id)).state, "opened", title);
	}
	assert.deepEqual(w.logs.filter((l) => l.event === "new_task_came_back_unwritten").map((l) => l.code), ["ECONNRESET"]);
	for (const back of [[], [{}], "x"]) await assert.rejects(() => w.ask({ title: `Half ${JSON.stringify(back)}`, back }), /does not read back/);
	await assert.rejects(() => w.ask({ mode: "add", ref: "github:acme/web#1", automation: undefined, title: undefined, body: "More", back: TRIED }), /does not read back/, "one that is added to a task came back from nothing");
});

test("issue #1860: the To do a task was made from is told once the issue or the comment is there, and of nothing that is not there", { skip }, async (t) => {
	const w = await world(t);
	const todo = { id: "a".repeat(64), generation: 2 };
	const told = [];
	const todoTasks = { note: async (from, task) => (told.push({ from, ...task, jobs: (await w.jobs()).length }), "ok") };
	const { ask } = await w.ask({ todo });
	await w.host("mini1", { todoTasks }).tick();
	assert.deepEqual(told, [{ from: todo, how: "made", item: "github:acme/web#530", jobs: 0 }], "before its run is in line, so a worker that stops there is taken over and tells it again");
	assert.deepEqual([(await w.state(ask.id)).state, (await w.state(ask.id)).todo], ["started", todo]);
	assert.ok(!JSON.stringify([await w.jobs(), w.issues, w.logs]).includes(todo.id), "it is in no job, no text on the forge and no log");
	// Only opened, and made by a host that tells nobody or cannot: the task is there all the same.
	for (const [title, over] of [["Later", { todoTasks: { note: async () => ({ error: "ECONNRESET" }) } }], ["Full", { todoTasks: { note: async () => "full" } }], ["Later still", {}]]) {
		const { ask: other } = await w.ask({ mode: "open", automation: undefined, title, todo });
		await w.host("mini1", over).tick();
		assert.equal((await w.state(other.id)).state, "opened", title);
	}
	assert.deepEqual(w.logs.filter((l) => l.event === "new_task_todo_unwritten").map((l) => l.code), ["ECONNRESET", "full"]);
	// Refused, and not known to be made.
	for (const [title, error, state] of [["No", Object.assign(new Error("x"), { status: 403 }), "refused"], ["Silent", new Error("socket"), "unknown"]]) {
		w.forge = () => { throw error; };
		const { ask: bad } = await w.ask({ title, todo });
		await w.host("mini1", { todoTasks }).tick();
		assert.equal((await w.state(bad.id)).state, state);
	}
	w.forge = null;
	assert.equal(told.length, 1, "a task that may not be there is named nowhere");
	// A forge that answers after the ask was given up on: it is there, so it is told.
	const { ask: slow } = await w.ask({ title: "Slow", todo });
	let answer;
	w.forge = () => new Promise((resolve) => { answer = () => resolve({ number: 777, actor: String(BOT) }); });
	const tick = w.host("mini3", { todoTasks }).tick();
	for (let i = 0; i < 200 && !answer; i += 1) await new Promise((r) => setTimeout(r, 5));
	w.at += NEW_TASK_TAKEN_MS + 1;
	await w.host("mini2").tick();
	answer();
	await tick;
	assert.deepEqual([(await w.state(slow.id)).state, told.at(-1).item, told.at(-1).how], ["unstarted", "github:acme/web#777", "made"]);
});

test("issue #1860: words that were added to a task tell the To do too, and a comment the forge refused tells it nothing", { skip }, async (t) => {
	const w = await world(t, { file: TALK });
	const todo = { id: "a".repeat(64), generation: 2 };
	const told = [];
	const todoTasks = { note: async (from, task) => (told.push({ from, ...task }), "ok") };
	const { ask } = await addTo(w, { todo, automation: undefined });
	await adder(w, { todoTasks }).tick();
	assert.equal((await w.state(ask.id)).state, "opened");
	assert.deepEqual(told, [{ from: todo, how: "added", item: REF.toLowerCase() }]);
	const { ask: no } = await addTo(w, { todo, automation: undefined, body: "Other words" });
	await adder(w, { todoTasks, addComment: async () => { throw Object.assign(new Error("x"), { status: 403 }); } }).tick();
	assert.deepEqual([(await w.state(no.id)).state, told.length], ["refused", 1]);
});
