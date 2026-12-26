import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeWorkflowStore, workflowIdOf } from "../src/dispatcher-workflow-store.mjs";
import { controlWorkflow, makeWorkflowRuntime, prepareWorkflowStep } from "../src/dispatcher-workflow-runtime.mjs";
import { makeStartStore, startBar, startIdOf, PROPOSALS_WAITING_MAX } from "../src/dispatcher-start-store.mjs";
import { makeDispatcherStarter, makeProposer, makeStartAudit, startDigestOf } from "../src/dispatcher-start.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { forgeDeliveryJobId } from "../src/queue.mjs";

// Issue #1268: what a workflow's step may start, against a real Valkey: the model names one of a person's list, and everything else is
// the host's. The hostile asks, the crashes between two writes and the switches turned in between are each a test of their own.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("dispatcher start integration requires VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set";
const T0 = Date.UTC(2030, 0, 15, 12, 0, 0);
const ID = "release-watch";
const FP = "f".repeat(64);
const EVENT = "a".repeat(64);
const REF = "github:acme/web#7";

async function world(t, { workflow = {}, file: change = (doc) => doc, ...over } = {}) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `test-start-${randomBytes(8).toString("hex")}`;
	t.after(async () => {
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500);
			cursor = next;
			for (const key of keys) await redis.del(key);
		} while (cursor !== "0");
		await redis.quit();
	});
	const dir = tempDir("pi-dispatcher-start-");
	const path = join(dir, "triggers.json");
	const watch = (id, extra = {}) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10 }, run: { kind: "local", mode: "investigate", folder: dir, flow: "triage", task: "Investigate", maxCostUsd: "0.40", ...extra } });
	const base = {
		version: 26,
		watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } },
		triggers: [
			watch("deploys", { issue: { kind: "github", repo: "acme/web" } }),
			watch("deep-look"),
			{ name: "fix-it", on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", model: "openrouter/typesafe/jev-1.13", maxCostUsd: "2.00", maxTurns: 40 } },
			{ name: "not-listed", on: { type: "label", any: ["other"] }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00" } },
		],
		dispatchers: { [ID]: { purpose: "Follow a deployment until it settles.", mode: "workflow", inputs: [{ watchRule: "deploys" }], workflow: {
			step: { task: "Decide what the deployment needs.", model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10", maxTurns: 6, maxMinutes: 10 },
			wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"] },
			starts: [{ watchRule: "deep-look" }, { automation: "fix-it" }],
			proposes: true,
			limits: { maxUsdPerWorkflow: "1.00" },
			...workflow,
		} } },
	};
	const put = (doc) => writeFileSync(path, JSON.stringify(doc));
	put(change(base));
	let clock = T0;
	const w = {
		redis, prefix, path, base, put, dir, queued: [], jobs: new Set(), steps: [], logs: [], notes: [], states: new Map(), findings: new Set([EVENT]),
		issue: { state: "mapped", issueId: "7" }, item: { state: "open", title: "Checkout fails", body: "private body", labels: [] }, busy: new Set(), read: { items: [], repos: [{ member: "github:acme/web", state: "read" }] },
		paused: new Set(), queuePaused: false, hold: false, asked: [],
		tick: (ms) => { clock += ms; }, now: () => clock,
	};
	w.store = makeStartStore({ redis, now: w.now, prefix });
	w.workflows = makeWorkflowStore({ redis, now: w.now, prefix });
	w.auditDir = join(dir, "logs");
	w.deps = {
		store: w.store, workflows: w.workflows, triggersPath: path,
		readWatchIssue: async (args) => { w.asked.push(args); return w.issue; }, readFinding: async (id) => (w.findings.has(id) ? { id } : null),
		readItem: async (scope, number) => { w.itemRead = { scope, number }; return w.item; }, projectIdOf: async () => 12, closedBy: async () => w.read, busyRefs: async () => w.busy,
		queuePaused: async () => w.queuePaused, pauseHold: () => w.hold, isPaused: async (id) => w.paused.has(id),
		enqueueForge: async (kind, fields) => { w.queued.push({ kind, fields }); const jobId = forgeDeliveryJobId(kind, fields.trigger.deliveryId); w.jobs.add(jobId); return { jobId }; },
		enqueueInvestigation: async (fields) => { w.queued.push({ kind: "watch", fields }); w.jobs.add(`watch-start-${fields.start.id}`); return `watch-start-${fields.start.id}`; },
		jobState: async (id) => w.states.get(id) ?? (w.jobs.has(id) ? "active" : "missing"), audit: makeStartAudit({ logsDir: w.auditDir }), note: async (_scope, number, text) => w.notes.push({ number, text }), now: w.now, log: (event, fields) => w.logs.push({ event, ...fields }),
		...over,
	};
	w.starts = makeDispatcherStarter(w.deps);
	w.runtime = makeWorkflowRuntime({ store: w.workflows, triggersPath: path, enqueue: async (ref) => w.steps.push(ref), now: w.now, log: w.deps.log, starts: { ask: (...a) => w.starts.ask(...a), go: (...a) => w.starts.go(...a), refusedByWorkflow: (...a) => w.starts.refusedByWorkflow(...a) }, propose: makeProposer({ store: w.store }) });
	w.doc = () => parseTriggersDocument(readFileSync(path, "utf8"), path);
	w.digest = () => { const doc = w.doc(); return startDigestOf(doc, doc.dispatchers[ID], "fix-it"); };
	w.on = () => w.store.turnOn(ID, "fix-it", { by: "rob", digest: w.digest() });
	return w;
}
const eventOf = (id = EVENT, extra = {}) => ({ id, ruleId: "deploys", source: "prod", fingerprint: FP, severity: "error", count: 7, fields: { service: "checkout" }, ...extra });
async function admit(w, id = EVENT, extra = {}) {
	const doc = w.doc();
	await w.runtime.admitEvents({ doc, rule: doc.triggers.find((r) => r.on.id === "deploys"), findingId: id, finding: eventOf(id, extra) });
	return workflowIdOf(ID, id);
}
async function step(w, wfId, wait, n = 1, { costUsd = 0.03 } = {}) {
	const resolved = await w.runtime.resolve({ kind: "dispatcher-step", workflowStep: { dispatcherId: ID, wfId, step: n, attempt: 0 } }, `run-${n}`);
	assert.ok(resolved.data, JSON.stringify(resolved.result));
	const job = resolved.data;
	const jobDir = join(w.dir, `job-${n}-${randomBytes(3).toString("hex")}`);
	mkdirSync(jobDir, { recursive: true });
	const prepared = prepareWorkflowStep(job, { jobDir });
	const held = await w.runtime.hold(job);
	assert.equal(held.result, undefined, JSON.stringify(held));
	const bytes = Buffer.from(JSON.stringify(wait));
	writeFileSync(join(prepared.outboxDir, "wait.json"), bytes);
	const settle = () => w.runtime.collect({ job, prepared, completed: true, usage: { costUsd }, exitFields: { waitDigest: createHash("sha256").update(bytes).digest("hex") } });
	return { job, jobDir, prepared, settle, prompt: readFileSync(join(jobDir, "prompt.md"), "utf8"), file: JSON.parse(readFileSync(join(jobDir, "workflow.json"), "utf8")) };
}
const waits = (start, extra = {}) => ({ next: "wait", minutes: 30, events: ["deploys"], ...(start ? { start } : {}), ...extra });
const one = async (w, wfId, name = "fix-it", n = 1) => w.store.read(ID, startIdOf({ dispatcherId: ID, wfId, step: n, name }));
const kids = async (w, wfId) => (await w.workflows.read(ID, wfId)).children;

test("issue #1268: an automation that changes code is written down in shadow, and nothing is started", { skip }, async (t) => {
	const w = await world(t);
	const wfId = await admit(w);
	const s = await step(w, wfId, waits(["fix-it"]));
	assert.deepEqual([s.file.version, s.file.starts, s.file.propose], [2, [{ name: "deep-look", kind: "investigation" }, { name: "fix-it", kind: "automation" }], true]);
	assert.match(s.prompt, /What a start works on is fixed by the event/);
	assert.equal(s.prompt.includes(FP), false, "the event's fingerprint is the host's");
	assert.deepEqual(await s.settle(), { phase: "waiting" });
	const record = await one(w, wfId);
	assert.deepEqual([record.phase, record.ref, record.step, record.digest], ["would", REF, 1, w.digest()]);
	assert.deepEqual(w.asked[0], { target: { kind: "github", repo: "acme/web" }, source: "prod", ruleId: "deploys", fingerprint: FP });
	assert.deepEqual([w.queued, w.notes, existsSync(join(w.auditDir, "dispatcher-starts"))], [[], [], false], "no job, no comment, no row");
	assert.deepEqual((await kids(w, wfId)).map((c) => c.state), ["would"]);
	assert.equal((await w.store.open()).length, 0, "a start in shadow is settled");
	assert.equal(JSON.stringify(record).includes("private body"), false);
});

test("issue #1268: once a person let it, the start is on the issue its rule keeps, says who started it, and happens once", { skip }, async (t) => {
	const w = await world(t);
	await w.on();
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["fix-it"]))).settle();
	assert.equal(w.queued.length, 1);
	const { kind, fields } = w.queued[0];
	const id = startIdOf({ dispatcherId: ID, wfId, step: 1, name: "fix-it" });
	assert.deepEqual([kind, fields.repo, fields.target.number, fields.flow, fields.startedBy, fields.dispatcherStart, fields.trigger.deliveryId], ["github", "acme/web", 7, "fix", "dispatcher", { dispatcher: ID, workflow: wfId, step: 1, id }, `dispatcher-${id}`]);
	const { forgeJobOf } = await import("../src/queue.mjs");
	if (forgeJobOf) assert.equal(forgeJobOf("github", fields).data.dataVersion, 29, "an older worker leaves it for one that asks whether it may still start");
	const rows = readFileSync(join(w.auditDir, "dispatcher-starts", "2030-01.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
	assert.deepEqual(rows.map((r) => [r.outcome, r.name, r.ref, r.start]), [["dispatcher-start", "fix-it", REF, id]]);
	assert.equal(w.notes.length, 1);
	assert.match(w.notes[0].text, /learning automation release-watch started a run/);
	assert.equal(await w.starts.checkStart({ dispatcherStart: fields.dispatcherStart }), true);
	assert.deepEqual(await w.starts.go(ID, id), { outcome: "settled" }, "the same start again is nothing");

	// The next step asks for it again: the issue has had its one start in this workflow.
	w.tick(10 * 60_000);
	await admit(w, "b".repeat(64));
	w.findings.add("b".repeat(64));
	const again = await step(w, wfId, waits(["fix-it"]), 2);
	assert.match(again.prompt, /"name":"fix-it","step":1,"state":"on"/, "the next step reads what became of the last one's");
	await again.settle();
	assert.equal(w.queued.length, 1);
	assert.deepEqual([(await one(w, wfId, "fix-it", 2)).phase, (await one(w, wfId, "fix-it", 2)).reason], ["not", "already-asked"]);
});

test("issue #1268: a model that names another issue, an automation off the list, or itself starts nothing", { skip }, async (t) => {
	for (const hostile of [["not-listed"], [ID], ["deploys"], ["github:acme/web#8"]]) {
		const w = await world(t);
		await w.on();
		const wfId = await admit(w);
		assert.deepEqual(await (await step(w, wfId, waits(hostile))).settle(), { phase: "waiting" });
		assert.deepEqual([w.queued, (await one(w, wfId, hostile[0])).reason], [[], "not-listed"], hostile[0]);
	}
	for (const start of [[{ name: "fix-it", issue: 8 }], "fix-it", ["fix-it", "fix-it"], [""], Array(9).fill(0).map((_, i) => `n${i}`)]) {
		const w = await world(t);
		await w.on();
		const wfId = await admit(w);
		assert.deepEqual(await (await step(w, wfId, waits(start))).settle(), { phase: "review" }, JSON.stringify(start));
		assert.equal(w.queued.length, 0);
	}
	const plain = await world(t, { workflow: { starts: undefined, proposes: undefined } });
	const wfId = await admit(plain);
	const s = await step(plain, wfId, waits(["fix-it"]));
	assert.deepEqual([s.file.version, Object.hasOwn(s.file, "starts")], [1, false]);
	assert.deepEqual(await s.settle(), { phase: "review" }, "a workflow with no list takes no start at all");
});

test("issue #1268: each check before a start says why not, and nothing is queued or claimed", { skip }, async (t) => {
	const cases = {
		stopped: (w) => w.store.stop("rob", "admin"),
		"dispatcher-paused": (w) => w.paused.add(ID),
		paused: (w) => { w.queuePaused = true; },
		"no-issue": (w) => { w.issue = { state: "unmapped" }; },
		"not-open": (w) => { w.item = { ...w.item, state: "closed" }; },
		busy: (w) => w.busy.add(REF),
		"open-pull-request": (w) => { w.read = { ...w.read, items: [{ kind: "pr", closes: [REF] }] }; },
		unread: (w) => { w.read = { items: [], repos: [{ member: "github:acme/web", state: "read", cut: true }] }; },
	};
	for (const [reason, arrange] of Object.entries(cases)) {
		const w = await world(t);
		await w.on();
		const wfId = await admit(w);
		await arrange(w);
		await (await step(w, wfId, waits(["fix-it"]))).settle();
		assert.deepEqual([(await one(w, wfId)).phase, (await one(w, wfId)).reason, w.queued.length], ["not", reason, 0], reason);
		assert.deepEqual((await kids(w, wfId)).map((c) => [c.state, c.reason]), [["not", reason]], reason);
	}
	const w = await world(t);
	await w.on();
	w.hold = true;
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["fix-it"]))).settle();
	assert.equal((await one(w, wfId)).reason, "paused", "a pause window over the repository");
});

test("issue #1268: a start that cannot be recorded does not happen", { skip }, async (t) => {
	const w = await world(t, { audit: { append: () => { throw new Error("ENOSPC"); } } });
	await w.on();
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["fix-it"]))).settle();
	assert.deepEqual([(await one(w, wfId)).reason, w.queued.length], ["unrecorded", 0]);

	const lost = await world(t);
	await lost.on();
	const id = await admit(lost);
	const real = lost.starts;
	lost.starts = { ...real, ask: async () => { throw new Error("connection lost"); } };
	assert.deepEqual(await (await step(lost, id, waits(["fix-it"]))).settle(), { phase: "waiting" }, "the workflow goes on");
	assert.deepEqual([await kids(lost, id), lost.queued.length], [undefined, 0]);
});

test("issue #1268: a worker that stops between two writes leaves a start the next one finishes, once", { skip }, async (t) => {
	// Written down, and the worker stopped before the workflow's record named it: it never happens.
	const w = await world(t);
	await w.on();
	const wfId = await admit(w);
	const s = await step(w, wfId, waits(["fix-it"]));
	await w.starts.ask({ doc: w.doc(), dispatcher: w.doc().dispatchers[ID], wfId, step: 1, asked: ["fix-it"], event: (await w.workflows.read(ID, wfId)).event });
	w.tick(5 * 60_000);
	await w.starts.sweep();
	assert.deepEqual([(await one(w, wfId)).reason, w.queued.length], ["not-asked", 0]);
	void s;

	// The workflow names it, and the worker stopped before it looked: the sweep starts it.
	const b = await world(t);
	await b.on();
	const wb = await admit(b);
	const real = b.starts;
	b.starts = { ...real, go: async () => ({ outcome: "later" }) };
	await (await step(b, wb, waits(["fix-it"]))).settle();
	assert.deepEqual([(await one(b, wb)).phase, b.queued.length], ["asked", 0]);
	await real.sweep();
	assert.equal(b.queued.length, 0, "not while another worker may still be at it");
	b.tick(5 * 60_000);
	await real.sweep();
	assert.deepEqual([(await one(b, wb)).phase, b.queued.length], ["started", 1]);

	// Recorded as starting, and the worker stopped before or after the queue took it: the same job by the same id.
	const c = await world(t, { enqueueForge: async (kind, fields) => { c.queued.push({ kind, fields }); if (c.queued.length === 1) throw new Error("connection lost"); return { jobId: "job-c" }; } });
	await c.on();
	const wc = await admit(c);
	await (await step(c, wc, waits(["fix-it"]))).settle();
	assert.equal((await one(c, wc)).phase, "starting");
	c.tick(5 * 60_000);
	await c.starts.sweep();
	assert.equal((await one(c, wc)).phase, "started");
	assert.deepEqual(c.queued.map((q) => q.fields.trigger.deliveryId), Array(2).fill(c.queued[0].fields.trigger.deliveryId), "one delivery, so one job id");

	// Two workers at one start: the second reads the issue as busy, because the first just started it, and must not write it off.
	const r = await world(t);
	await r.on();
	const wr = await admit(r);
	const mine = r.starts;
	r.starts = { ...mine, go: async () => ({ outcome: "later" }) };
	await (await step(r, wr, waits(["fix-it"]))).settle();
	const rid = startIdOf({ dispatcherId: ID, wfId: wr, step: 1, name: "fix-it" });
	const late = makeDispatcherStarter({ ...r.deps, busyRefs: async () => new Set([REF]), store: { ...r.store, turn: async (...a) => { await mine.go(ID, rid); return r.store.turn(...a); } } });
	await late.go(ID, rid);
	assert.deepEqual([(await one(r, wr)).phase, (await kids(r, wr))[0].state, r.queued.length], ["started", "on", 1]);

	// The queue took it and the worker stopped before it said so. Its job is there, so it was started, whatever stands in the way by now.
	const q = await world(t, { enqueueForge: async (kind, fields) => { q.queued.push({ kind, fields }); q.jobs.add(forgeDeliveryJobId(kind, fields.trigger.deliveryId)); throw new Error("connection lost"); } });
	await q.on();
	const wq = await admit(q);
	await (await step(q, wq, waits(["fix-it"]))).settle();
	q.tick(5 * 60_000);
	q.queuePaused = true;
	q.busy = new Set([REF]);
	await q.store.turnOff(ID, "fix-it");
	q.states.set([...q.jobs][0], "unknown");
	await q.starts.sweep();
	assert.equal((await one(q, wq)).phase, "starting", "a queue that does not answer settles nothing");
	q.states.clear();
	await q.starts.sweep();
	assert.deepEqual([(await one(q, wq)).phase, (await one(q, wq)).jobId, q.queued.length], ["started", [...q.jobs][0], 1]);

	// Taken off the list after it was asked for: the sweep says so.
	const l = await world(t);
	await l.on();
	const wl = await admit(l);
	const went = l.starts;
	l.starts = { ...went, go: async () => ({ outcome: "later" }) };
	await (await step(l, wl, waits(["fix-it"]))).settle();
	l.put({ ...l.base, dispatchers: { [ID]: { ...l.base.dispatchers[ID], workflow: { ...l.base.dispatchers[ID].workflow, starts: [{ watchRule: "deep-look" }] } } } });
	l.tick(5 * 60_000);
	await went.sweep();
	assert.deepEqual([(await one(l, wl)).reason, l.queued.length], ["not-listed", 0]);

	// And one that is switched off in between is not started by the sweep.
	const d = await world(t, { enqueueForge: async () => { throw new Error("connection lost"); } });
	await d.on();
	const wd = await admit(d);
	await (await step(d, wd, waits(["fix-it"]))).settle();
	await d.store.turnOff(ID, "fix-it");
	d.tick(5 * 60_000);
	await d.starts.sweep();
	assert.equal((await one(d, wd)).reason, "switched-off");
});

test("issue #1268: a read-only job that ran is never refused after the fact, and its cost is settled once", { skip }, async (t) => {
	const w = await world(t, { enqueueInvestigation: async (fields) => { w.queued.push(fields); w.jobs.add(`watch-start-${fields.start.id}`); throw new Error("connection lost"); } });
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["deep-look"]))).settle();
	const id = startIdOf({ dispatcherId: ID, wfId, step: 1, name: "deep-look" });
	assert.equal((await one(w, wfId, "deep-look")).phase, "starting");
	// Paused by now, and its job has ended with a cost.
	w.queuePaused = true;
	w.tick(5 * 60_000);
	await w.starts.ended({ dispatcher: ID, id }, { ran: true, ok: true, costMicros: 120_000 });
	await w.starts.sweep();
	let r = await w.workflows.read(ID, wfId);
	assert.deepEqual([(await one(w, wfId, "deep-look")).phase, r.heldMicros, r.spentMicros], ["ended", 0, 150_000]);

	// Nobody can say for a day what became of one that may have run: the whole cap is spent, never nothing.
	const u = await world(t, { enqueueInvestigation: async () => { throw new Error("connection lost"); }, jobState: async () => "unknown" });
	const wu = await admit(u);
	await (await step(u, wu, waits(["deep-look"]))).settle();
	u.tick(25 * 60 * 60_000);
	await u.starts.sweep();
	r = await u.workflows.read(ID, wu);
	assert.deepEqual([(await one(u, wu, "deep-look")).phase, r.heldMicros, r.spentMicros], ["ended", 0, 430_000]);

	// The rule may cost more than the workflow set aside for it.
	const c = await world(t);
	const wc = await admit(c);
	const real = c.starts;
	c.starts = { ...real, go: async () => ({ outcome: "later" }) };
	await (await step(c, wc, waits(["deep-look"]))).settle();
	c.put({ ...c.base, triggers: c.base.triggers.map((x) => (x.on.id === "deep-look" ? { ...x, run: { ...x.run, maxCostUsd: "0.90" } } : x)) });
	await real.go(ID, startIdOf({ dispatcherId: ID, wfId: wc, step: 1, name: "deep-look" }));
	r = await c.workflows.read(ID, wc);
	assert.deepEqual([(await one(c, wc, "deep-look")).reason, c.queued.length, r.heldMicros, r.spentMicros], ["cap-changed", 0, 0, 30_000]);
});

test("issue #1268: a refusal that was cut off halfway stays one, a limit raised while a job is in line stops it there, and a start counts on the day it goes", { skip }, async (t) => {
	// Written down as starting with no job, then refused by a pause, and the worker stopped after the workflow had its hold back.
	let lost = true;
	const w = await world(t, { enqueueInvestigation: async (fields) => { if (lost) throw new Error("connection lost"); w.queued.push(fields); return `watch-start-${fields.start.id}`; } });
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["deep-look"]))).settle();
	const id = startIdOf({ dispatcherId: ID, wfId, step: 1, name: "deep-look" });
	w.queuePaused = true;
	const stops = makeDispatcherStarter({ ...w.deps, now: w.now, store: { ...w.store, update: async () => { throw new Error("stopped"); } } });
	await stops.go(ID, id);
	assert.deepEqual([(await one(w, wfId, "deep-look")).phase, (await kids(w, wfId))[0].state], ["starting", "not"]);
	w.queuePaused = false;
	lost = false;
	w.tick(5 * 60_000);
	await w.starts.sweep();
	const after = await w.workflows.read(ID, wfId);
	assert.deepEqual([(await one(w, wfId, "deep-look")).phase, (await one(w, wfId, "deep-look")).reason, w.queued.length, after.heldMicros, after.spentMicros], ["not", "paused", 0, 0, 30_000]);

	const c = await world(t);
	const wc = await admit(c);
	await (await step(c, wc, waits(["deep-look"]))).settle();
	const job = { watch: { start: { dispatcher: ID, workflow: wc, id: startIdOf({ dispatcherId: ID, wfId: wc, step: 1, name: "deep-look" }) } } };
	const costing = (maxCostUsd) => c.put({ ...c.base, triggers: c.base.triggers.map((x) => (x.on.id === "deep-look" ? { ...x, run: { ...x.run, maxCostUsd } } : x)) });
	costing("0.30");
	assert.equal(await c.starts.checkStart(job), true, "one that may cost less now fits what is held");
	costing("0.95");
	assert.equal(await c.starts.checkStart(job), false);

	const d = await world(t, { enqueueForge: async (kind, fields) => { d.queued.push({ kind, fields }); if (d.queued.length === 1) throw new Error("connection lost"); return { jobId: "job-d" }; } });
	await d.on();
	const wd = await admit(d);
	await (await step(d, wd, waits(["fix-it"]))).settle();
	d.tick(13 * 60 * 60_000);
	await d.starts.sweep();
	const next = await one(d, wd);
	assert.deepEqual([next.phase, new Date(next.judgedAt).toISOString().slice(0, 10)], ["started", "2030-01-16"]);
});

test("issue #1268: two starts of one moment are not both the day's last, a day counts from when it was started, and an old Resume leaves a newer stop", { skip }, async (t) => {
	const w = await world(t, { workflow: { starts: [{ automation: "fix-it", maxPerDay: 1 }], limits: { maxUsdPerWorkflow: "1.00", maxActive: 4 }, wake: { minMinutes: 5, maxMinutes: 60, events: [] } }, readWatchIssue: async ({ fingerprint }) => ({ state: "mapped", issueId: fingerprint === FP ? "7" : "8" }) });
	await w.on();
	const real = w.starts;
	w.starts = { ...real, go: async () => ({ outcome: "later" }) };
	const ids = [];
	for (const [event, fingerprint] of [[EVENT, FP], ["b".repeat(64), "e".repeat(64)]]) {
		const wf = await admit(w, event, { fingerprint });
		await (await step(w, wf, { next: "finish", start: ["fix-it"] })).settle();
		ids.push(startIdOf({ dispatcherId: ID, wfId: wf, step: 1, name: "fix-it" }));
	}
	// Asked for at 12:00 on the 15th and judged on the 16th.
	w.tick(20 * 60 * 60_000);
	const got = await Promise.all(ids.map((id) => real.go(ID, id)));
	assert.deepEqual(got.map((g) => g.reason ?? g.outcome).sort(), ["later", "started"]);
	w.tick(5 * 60_000);
	await real.sweep();
	const after = await Promise.all(ids.map((id) => w.store.read(ID, id)));
	assert.deepEqual([after.map((a) => a.reason ?? a.phase).sort(), w.queued.length], [["day-limit", "started"], 1]);

	await w.store.stop("rob", "admin");
	const read = (await w.store.stopped()).seen;
	await w.store.resume(read);
	assert.equal(await w.store.stopped(), null);
	await w.store.stop("eve", "admin");
	await w.store.resume(read);
	assert.equal((await w.store.stopped()).by, "eve", "what a person saw is what they take off");
});

test("issue #1268: a switch, a stop or a change between the start and the pickup ends it there", { skip }, async (t) => {
	const changes = {
		"switched off": (w) => w.store.turnOff(ID, "fix-it"),
		"every start stopped": (w) => w.store.stop("rob", "admin"),
		"another instruction for the step": (w) => w.put({ ...w.base, dispatchers: { [ID]: { ...w.base.dispatchers[ID], workflow: { ...w.base.dispatchers[ID].workflow, step: { ...w.base.dispatchers[ID].workflow.step, task: "Fix everything." } } } } }),
		"another model for the automation": (w) => w.put({ ...w.base, triggers: w.base.triggers.map((x) => (x.name === "fix-it" ? { ...x, run: { ...x.run, model: "openrouter/typesafe/other-1" } } : x)) }),
		"another list": (w) => w.put({ ...w.base, dispatchers: { [ID]: { ...w.base.dispatchers[ID], workflow: { ...w.base.dispatchers[ID].workflow, starts: [{ automation: "fix-it" }] } } } }),
		"no dispatcher": (w) => { const { dispatchers: _gone, ...doc } = w.base; w.put(doc); },
	};
	for (const [what, change] of Object.entries(changes)) {
		const w = await world(t);
		await w.on();
		const wfId = await admit(w);
		await (await step(w, wfId, waits(["fix-it"]))).settle();
		const ref = w.queued[0].fields.dispatcherStart;
		assert.equal(await w.starts.checkStart({ dispatcherStart: ref }), true);
		await change(w);
		assert.equal(await w.starts.checkStart({ dispatcherStart: ref }), false, what);
		await w.starts.ended(ref, { ran: false, reason: "dispatcher-start-off" });
		assert.deepEqual([(await one(w, wfId)).phase, (await one(w, wfId)).reason], ["not", "switched-off"], what);
	}
	const w = await world(t);
	assert.equal(await w.starts.checkStart({ dispatcherStart: { dispatcher: ID, workflow: "0".repeat(32), step: 1, id: "1".repeat(32) } }), false, "a job that names a start nobody wrote down");
	assert.equal(await w.starts.checkStart({}), false);
});

test("issue #1268: the shadow bar is nine right of the newest ten, by a person, under what is set now", { skip }, async (t) => {
	const w = await world(t);
	const digest = w.digest();
	const mark = async (n, right, at = digest) => {
		const id = startIdOf({ dispatcherId: ID, wfId: "0".repeat(32), step: n, name: "fix-it" });
		w.tick(1000);
		await w.store.ask(ID, id, { wf: "0".repeat(32), step: n, name: "fix-it", kind: "automation" });
		await w.store.update(ID, id, (r) => ({ ...r, phase: "would", digest: at, ...(right === null ? {} : { mark: { right, by: "rob" } }) }));
	};
	for (let n = 1; n <= 9; n += 1) await mark(n, true);
	assert.equal(startBar(await w.store.recent(ID), "fix-it", digest).met, false, "nine are not ten");
	await mark(10, null);
	assert.equal(startBar(await w.store.recent(ID), "fix-it", digest).met, false, "one nobody judged counts for nothing");
	await mark(11, false);
	assert.equal(startBar(await w.store.recent(ID), "fix-it", digest).met, true);
	await mark(12, false);
	assert.equal(startBar(await w.store.recent(ID), "fix-it", digest).met, false);
	assert.equal(startBar(await w.store.recent(ID), "fix-it", "0".repeat(64)).met, false, "under another instruction none of them counts");
});

test("issue #1268: an investigation is real at once, its cap held in the workflow's own limit and settled at its cost", { skip }, async (t) => {
	const w = await world(t);
	const wfId = await admit(w);
	await (await step(w, wfId, waits(["deep-look"]))).settle();
	const id = startIdOf({ dispatcherId: ID, wfId, step: 1, name: "deep-look" });
	assert.deepEqual(w.queued, [{ kind: "watch", fields: { findingId: EVENT, ruleId: "deep-look", start: { dispatcher: ID, workflow: wfId, id } } }]);
	let r = await w.workflows.read(ID, wfId);
	assert.deepEqual([r.heldMicros, r.spentMicros], [400_000, 30_000]);
	await w.starts.ended({ dispatcher: ID, id }, { ran: true, ok: true, costMicros: 120_000 });
	r = await w.workflows.read(ID, wfId);
	assert.deepEqual([r.heldMicros, r.spentMicros, r.children[0].state], [0, 150_000, "ended"]);
	await w.starts.ended({ dispatcher: ID, id }, { ran: true, ok: true, costMicros: 120_000 });
	assert.equal((await w.workflows.read(ID, wfId)).spentMicros, 150_000, "a settlement counts once");
	await w.store.update(ID, id, (x) => ({ ...x, phase: "started" }));
	await w.starts.ended({ dispatcher: ID, id }, { ran: true });
	assert.equal((await w.workflows.read(ID, wfId)).spentMicros, 150_000, "also where the worker stopped between the money and the start's own record");

	// 0.15 spent, and 0.40 once more fits a dollar; the one after does not.
	for (const [n, event, want] of [[2, "b", "started"], [3, "c", "workflow-limit"]]) {
		w.tick(10 * 60_000);
		w.findings.add(event.repeat(64));
		await admit(w, event.repeat(64));
		await (await step(w, wfId, waits(["deep-look"]), n, { costUsd: 0.09 })).settle();
		const is = await one(w, wfId, "deep-look", n);
		assert.equal(is.reason ?? is.phase, want);
	}
	// Its job is gone and nobody metered it: the whole cap is spent, never nothing.
	const second = await one(w, wfId, "deep-look", 2);
	w.states.set(second.jobId, "missing");
	w.tick(10 * 60_000);
	await w.starts.sweep();
	r = await w.workflows.read(ID, wfId);
	assert.deepEqual([r.heldMicros, r.spentMicros], [0, 150_000 + 90_000 + 90_000 + 400_000]);

	const refused = await world(t);
	const wr = await admit(refused);
	await (await step(refused, wr, waits(["deep-look"]))).settle();
	await refused.starts.ended({ dispatcher: ID, id: startIdOf({ dispatcherId: ID, wfId: wr, step: 1, name: "deep-look" }) }, { ran: false, reason: "budget" });
	r = await refused.workflows.read(ID, wr);
	assert.deepEqual([r.heldMicros, r.spentMicros], [0, 30_000], "one refused before its container gives its hold back");
});

test("issue #1268: two learning automations on one event, and one event sent twice, start one run on the issue", { skip }, async (t) => {
	const w = await world(t, { file: (doc) => ({ ...doc, dispatchers: { ...doc.dispatchers, second: doc.dispatchers[ID] } }) });
	const doc = w.doc();
	const wfs = [];
	for (const id of [ID, "second"]) {
		await w.store.turnOn(id, "fix-it", { by: "rob", digest: startDigestOf(doc, doc.dispatchers[id], "fix-it") });
		const wf = String(wfs.length + 1).repeat(32);
		wfs.push([id, wf]);
	}
	const event = { ruleId: "deploys", source: "prod", findingId: EVENT, fingerprint: FP };
	const ids = [];
	for (const [id, wf] of wfs) ids.push([id, (await w.starts.ask({ doc, dispatcher: doc.dispatchers[id], wfId: wf, step: 1, asked: ["fix-it"], event }))[0].id]);
	const out = await Promise.all(ids.map(([id, start]) => w.starts.go(id, start)));
	assert.deepEqual(out.map((o) => o.reason ?? o.outcome).sort(), ["busy", "started"]);
	assert.equal(w.queued.length, 1);

	const twice = await world(t);
	await twice.on();
	const a = await admit(twice);
	assert.equal(await admit(twice), a);
	assert.equal(twice.steps.length, 1);
	const s = await step(twice, a, waits(["fix-it"]));
	await Promise.all([s.settle(), s.settle()]);
	assert.equal(twice.queued.length, 1, "a step settled twice asks once");
});

test("issue #1268: the day's limit, and a workflow a person cancelled", { skip }, async (t) => {
	const w = await world(t, { workflow: { starts: [{ automation: "fix-it", maxPerDay: 1 }], limits: { maxUsdPerWorkflow: "1.00", maxActive: 4 }, wake: { minMinutes: 5, maxMinutes: 60, events: [] } } });
	await w.on();
	const first = await admit(w);
	await (await step(w, first, { next: "finish", start: ["fix-it"] })).settle();
	assert.equal((await one(w, first)).phase, "started", "a step that finishes may start its last one");
	w.tick(10 * 60_000);
	w.issue = { state: "mapped", issueId: "8" };
	const other = "b".repeat(64);
	const second = await admit(w, other, { fingerprint: "e".repeat(64) });
	await (await step(w, second, { next: "finish", start: ["fix-it"] })).settle();
	assert.equal((await one(w, second)).reason, "day-limit");

	const c = await world(t);
	await c.on();
	const wfId = await admit(c);
	const real = c.starts;
	c.starts = { ...real, go: async () => ({ outcome: "later" }) };
	await (await step(c, wfId, waits(["fix-it"]))).settle();
	assert.equal((await controlWorkflow(c.workflows, { dispatcher: c.doc().dispatchers[ID], wfId, action: "cancel", now: c.now })).ok, true);
	c.tick(5 * 60_000);
	await real.sweep();
	assert.deepEqual([(await one(c, wfId)).phase, c.queued.length], ["not", 0]);
});

test("issue #1268: wake.sameFields wakes a workflow for its own event only", { skip }, async (t) => {
	const w = await world(t, { workflow: { wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"], sameFields: ["service"] }, limits: { maxUsdPerWorkflow: "1.00", maxActive: 4 } } });
	const checkout = await admit(w, "a".repeat(64), { fields: { service: "checkout" } });
	await (await step(w, checkout, waits())).settle();
	const search = await admit(w, "b".repeat(64), { fields: { service: "search" }, fingerprint: "e".repeat(64) });
	assert.notEqual(search, checkout);
	assert.equal((await w.workflows.read(ID, checkout)).phase, "waiting", "another service's event does not wake it");
	assert.deepEqual([(await w.workflows.read(ID, search)).phase, w.steps.at(-1).wfId, w.steps.at(-1).step], ["starting", search, 1], "it starts a workflow of its own");
	const count = w.steps.length;
	await admit(w, "c".repeat(64), { fields: { service: "checkout" } });
	assert.deepEqual([w.steps.length, w.steps.at(-1).wfId, w.steps.at(-1).step], [count + 1, checkout, 2]);
	await admit(w, "d".repeat(64), { fields: {} });
	assert.equal((await w.workflows.read(ID, checkout)).pending.length, 1);
	assert.equal(w.steps.at(-1).wfId, workflowIdOf(ID, "d".repeat(64)), "an event without the field matches none");
	await (await step(w, workflowIdOf(ID, "d".repeat(64)), waits())).settle();
	await admit(w, "1".repeat(64), { fields: {} });
	assert.equal(w.steps.at(-1).wfId, workflowIdOf(ID, "1".repeat(64)), "not even a workflow whose own event had none");
});

test("issue #1268: a proposal waits for a person, bounded and redacted, and nothing is made of it", { skip }, async (t) => {
	const w = await world(t);
	const wfId = await admit(w);
	const before = readFileSync(w.path, "utf8");
	const propose = { title: "Weekly dependency check", why: "Three deployments failed on old packages.", schedule: "0 6 * * 1", task: "List the packages that are behind.", maxTurns: 20 };
	const s = await step(w, wfId, waits(undefined, { propose }));
	s.prepared.watchRedact = (text) => text.replace("old packages", "[redacted]");
	await s.settle();
	const [kept] = await w.store.proposals(ID);
	assert.deepEqual([kept.title, kept.why, kept.pattern, kept.task, kept.maxTurns, kept.from], [propose.title, "Three deployments failed on [redacted].", "0 6 * * 1", propose.task, 20, { wf: wfId, step: 1 }]);
	assert.deepEqual([readFileSync(w.path, "utf8"), w.queued.length], [before, 0]);
	assert.equal((await w.store.propose(ID, { ...kept, why: "again" })).verdict, "known");
	assert.equal(await w.store.dismiss(ID, kept.id, "rob"), true);
	assert.deepEqual(await w.store.proposals(ID), []);
	assert.equal((await w.store.propose(ID, kept)).verdict, "dismissed", "a person said no to it");
	for (let n = 0; n < PROPOSALS_WAITING_MAX; n += 1) assert.equal((await w.store.propose(ID, { ...kept, task: `task ${n}` })).verdict, "kept");
	assert.equal((await w.store.propose(ID, { ...kept, task: "one more" })).verdict, "full");

	const hidden = makeProposer({ store: w.store });
	assert.equal(await hidden({ dispatcherId: ID, wfId, step: 1, proposal: { ...propose, task: "List\u200b them." } }), "refused");
	for (const bad of [{ ...propose, folder: "/etc" }, { ...propose, schedule: "every day" }, { ...propose, title: "x".repeat(81) }, { ...propose, maxTurns: 1000 }, { title: "x" }]) {
		const b = await world(t);
		const id = await admit(b);
		assert.deepEqual(await (await step(b, id, waits(undefined, { propose: bad }))).settle(), { phase: "review" });
		assert.deepEqual(await b.store.proposals(ID), []);
	}
});
