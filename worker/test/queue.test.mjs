import assert from "node:assert/strict";
import { test } from "node:test";
import { chainedJobId, deliveryJobId, localJobId } from "../src/job-id.mjs";
import { VALKEY_COMMAND_TIMEOUT_MS, parseConnection } from "../src/connection.mjs";
import { closeWithin, consoleQueueConnection } from "../src/queue.mjs";

// Issue #842: the connection of every queue the operator console builds, and the close that does not wait for Valkey.
test("consoleQueueConnection is a failFast connection with the command bound, through the caller's seam (#842)", () => {
	const seen = [];
	assert.equal(consoleQueueConnection("redis://h:1/2", (url, options) => (seen.push([url, options]), "conn")), "conn");
	assert.deepEqual(seen, [["redis://h:1/2", { failFast: true, commandTimeoutMs: 5000 }]]);
	assert.equal(VALKEY_COMMAND_TIMEOUT_MS, 5000);
	// The real options: no offline queue, a bound on each command, nothing sent again on a later connection.
	const real = consoleQueueConnection("redis://127.0.0.1:6390", (url, options) => parseConnection(url, { ...options, context: {} }));
	assert.deepEqual([real.enableOfflineQueue, real.commandTimeout, real.autoResendUnfulfilledCommands], [false, 5000, false]);
});

test("closeWithin closes a queue, and drops the connection of one whose close is not answered within its bound; it never throws (#842)", async () => {
	const calls = [];
	await closeWithin({ close: async () => calls.push("close"), disconnect: () => calls.push("disconnect") }, 50);
	assert.deepEqual(calls, ["close"], "a close that answers needs no drop");
	const started = Date.now();
	await closeWithin({ close: () => (calls.push("close"), new Promise(() => {})), disconnect: () => calls.push("disconnect") }, 40);
	assert.deepEqual(calls, ["close", "close", "disconnect"], "a QUIT that is never answered leaves the socket open, so it is dropped");
	assert.ok(Date.now() - started < 1000);
	// A close that throws or rejects, a drop that throws, a queue with no drop at all: never a throw, never a wait.
	await closeWithin({ close() { throw new Error("sync"); } }, 40);
	await closeWithin({ close: async () => { throw new Error("async"); } }, 40);
	await closeWithin({ close: () => new Promise(() => {}), disconnect() { throw new Error("drop"); } }, 20);
	await closeWithin({ close: () => new Promise(() => {}) }, 20);
	// The drop is started and not waited for: BullMQ's disconnect awaits a connection that may not settle for over half a minute.
	let timer;
	const waited = await Promise.race([closeWithin({ close: () => new Promise(() => {}), disconnect: () => new Promise(() => {}) }, 20).then(() => "returned"), new Promise((resolve) => (timer = setTimeout(resolve, 1000, "hung")))]);
	clearTimeout(timer);
	assert.equal(waited, "returned");
	// A drop that rejects (BullMQ's disconnect awaits a connection that then gave up) is nobody's to handle.
	const unhandled = [];
	const note = (err) => unhandled.push(err);
	process.on("unhandledRejection", note);
	try {
		await closeWithin({ close: () => new Promise(() => {}), disconnect: () => Promise.reject(new Error("Connection is closed.")) }, 20);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.deepEqual(unhandled, []);
	} finally {
		process.off("unhandledRejection", note);
	}
});

// localJobId is pure -- runs everywhere. It is the dedup key for local jobs (REQ-DEDUP equivalent).

test("same folder/flow/task/minute -> same jobId (a double-invoke dedups)", () => {
	const a = localJobId({ folder: "/proj", flow: "tidy", task: "dedupe", minute: "2026-07-16T12:00" });
	const b = localJobId({ folder: "/proj", flow: "tidy", task: "dedupe", minute: "2026-07-16T12:00" });
	assert.equal(a, b);
	assert.match(a, /^local-[0-9a-f]{16}$/);
});

test("any field changing changes the id -- a genuinely different run is not swallowed", () => {
	const base = { folder: "/proj", flow: "tidy", task: "dedupe", minute: "2026-07-16T12:00" };
	const id = localJobId(base);
	assert.notEqual(id, localJobId({ ...base, task: "other" }));
	assert.notEqual(id, localJobId({ ...base, folder: "/other" }));
	assert.notEqual(id, localJobId({ ...base, flow: "bug-fix" }));
	assert.notEqual(id, localJobId({ ...base, minute: "2026-07-16T12:01" }), "a minute later is a new run");
});

test("field separation is unambiguous -- concatenation collisions cannot occur", () => {
	// Without a delimiter, {folder:'a', task:'bc'} and {folder:'ab', task:'c'} would collide.
	const x = localJobId({ folder: "a", flow: "", task: "bc", minute: "m" });
	const y = localJobId({ folder: "ab", flow: "", task: "c", minute: "m" });
	assert.notEqual(x, y);
});

test("the model fields are part of the id -- the same task on another model is not swallowed (issue #544)", () => {
	const base = { folder: "/proj", flow: "tidy", task: "dedupe", minute: "2026-07-16T12:00" };
	const plain = localJobId(base);
	// A job that names no model keeps the id it always had: main's formula before issue #544, as a literal.
	assert.equal(plain, "local-7a008793c28bba35");
	assert.equal(localJobId({ ...base, provider: undefined, model: undefined, models: undefined }), "local-7a008793c28bba35");
	// Any one model field moves the id, the provider alone included.
	assert.notEqual(localJobId({ ...base, provider: "local" }), plain, "provider alone");
	assert.notEqual(localJobId({ ...base, model: "a" }), plain, "model alone");
	assert.notEqual(localJobId({ ...base, models: [] }), plain, "models alone");
	const a = localJobId({ ...base, provider: "local", model: "a" });
	assert.notEqual(a, plain);
	assert.notEqual(a, localJobId({ ...base, provider: "local", model: "b" }), "model");
	assert.notEqual(a, localJobId({ ...base, provider: "other", model: "a" }), "provider");
	assert.notEqual(a, localJobId({ ...base, provider: "local", model: "a", models: [{ provider: "local", model: "a" }] }), "models");
	assert.notEqual(
		localJobId({ ...base, models: ["a", "b"] }),
		localJobId({ ...base, models: ["a,b"] }),
		"a list cannot collide with a differently split one",
	);
	assert.equal(a, localJobId({ ...base, provider: "local", model: "a" }), "and a double-invoke still dedups");
});

test("two CLI enqueues differing only in model are both queued (issue #544)", async () => {
	const { enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const queue = dedupFakeQueue();
	const args = { folder: "/proj", flow: "tidy", task: "t", provider: "local", now: new Date("2026-07-16T12:00:00Z") };
	const first = await enqueueLocalJobReporting(queue, { ...args, model: "a" });
	const second = await enqueueLocalJobReporting(queue, { ...args, model: "b" });
	assert.equal(first.existing, null);
	assert.equal(second.existing, null, "the second model's job was swallowed as a duplicate");
	assert.notEqual(first.id, second.id);
	const again = await enqueueLocalJobReporting(queue, { ...args, model: "b" });
	assert.equal(again.id, second.id);
	assert.notEqual(again.existing, null, "the same model twice in a minute still dedups");
});

// deliveryJobId is pure -- runs everywhere. It is the exact-per-delivery dedup key for GitHub jobs
// (REQ-DEDUP-BY-DELIVERY-GUID): the X-GitHub-Delivery GUID, prefixed.

test("deliveryJobId prefixes the GUID -- a redelivery resolves to the same id", () => {
	assert.equal(deliveryJobId("abc"), "gh-abc");
});

test("deliveryJobId throws on a missing/empty GUID -- no random fallback that would defeat dedup", () => {
	assert.throws(() => deliveryJobId(""));
	assert.throws(() => deliveryJobId(undefined));
	assert.throws(() => deliveryJobId(null));
});

// chainedJobId is pure -- runs everywhere. It is the retry-idempotent dedup key for chained (outbox)
// child jobs (INT-OUTBOX-CONTRACT): parent id + content-hash(flow, task), with NO time component.

test("chainedJobId is deterministic and carries no time component -- a retry re-enqueues the same id", () => {
	const args = { parentJobId: "parent-1", flow: "tidy", task: "dedupe" };
	const a = chainedJobId(args);
	const b = chainedJobId(args); // a later collection (retry) of the same parent+request
	assert.equal(a, b, "same parent+flow+task -> same id regardless of when it is computed");
	assert.match(a, /^chain-[0-9a-f]{16}$/);
});

test("chainedJobId binds the parent -- two parents requesting the same flow+task do not collide", () => {
	const base = { flow: "tidy", task: "dedupe" };
	assert.notEqual(chainedJobId({ ...base, parentJobId: "parent-1" }), chainedJobId({ ...base, parentJobId: "parent-2" }));
});

test("chainedJobId changes when flow or task changes -- a genuinely different request is not swallowed", () => {
	const base = { parentJobId: "parent-1", flow: "tidy", task: "dedupe" };
	const id = chainedJobId(base);
	assert.notEqual(id, chainedJobId({ ...base, flow: "bug-fix" }));
	assert.notEqual(id, chainedJobId({ ...base, task: "other" }));
});

test("chainedJobId field separation is unambiguous -- concatenation collisions cannot occur", () => {
	// NUL-delimited so {parentJobId:'a', flow:'bc'} and {parentJobId:'ab', flow:'c'} cannot collide.
	const x = chainedJobId({ parentJobId: "a", flow: "bc", task: "" });
	const y = chainedJobId({ parentJobId: "ab", flow: "c", task: "" });
	assert.notEqual(x, y);
});

// enqueueLocalJob's chain passthrough, verified without a live Valkey: a fake queue captures the
// (name, data, opts) it hands to queue.add. A non-chained job must stay byte-identical to the base shape.
const NON_CHAINED_KEYS = ["kind", "folder", "flow", "task", "provider", "model", "maxTurns"];

test("enqueueLocalJob keeps a non-chained job byte-identical -- no chainDepth/parentJobId keys", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const now = new Date("2026-07-16T12:00:00Z");
	const jobId = await enqueueLocalJob(fakeQueue, { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now });

	assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS);
	assert.equal(jobId, localJobId({ folder: "/proj", flow: "tidy", task: "t", minute: "2026-07-16T12:00", provider: "anthropic", model: "m" }));
	assert.equal(captured.opts.jobId, jobId);
});

test("enqueueLocalJob puts chainDepth/parentJobId on data only when supplied", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	await enqueueLocalJob(fakeQueue, { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, chainDepth: 1, parentJobId: "parent-1", now: new Date("2026-07-16T12:00:00Z") });

	assert.equal(captured.data.chainDepth, 1);
	assert.equal(captured.data.parentJobId, "parent-1");
});

test("enqueueLocalJob uses an explicit jobId override instead of the computed localJobId", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const override = chainedJobId({ parentJobId: "parent-1", flow: "tidy", task: "t" });
	const jobId = await enqueueLocalJob(fakeQueue, { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, jobId: override, now: new Date("2026-07-16T12:00:00Z") });

	assert.equal(jobId, override);
	assert.equal(captured.opts.jobId, override);
	assert.notEqual(captured.opts.jobId, localJobId({ folder: "/proj", flow: "tidy", task: "t", minute: "2026-07-16T12:00" }));
});

// Issue #524: whether the one-minute dedup swallowed this enqueue. The fake keeps BullMQ's shape: the first add of an
// id is stored, a later one is dropped, and every add answers a Job built locally with the SAME timestamp, which is
// what calls inside one millisecond get (PR #528's review measured it). Only the stored nonce can tell them apart.
function dedupFakeQueue({ seeded, state = "completed", getJob, getState } = {}) {
	const store = new Map(seeded ? [[seeded.id, { data: { enqueueNonce: "someone-else" }, timestamp: seeded.timestamp }]] : []);
	return {
		add: async (_name, data, opts) => {
			if (!store.has(opts.jobId)) store.set(opts.jobId, { data, timestamp: 1000 });
			return { id: opts.jobId, timestamp: 1000 };
		},
		getJob:
			getJob ??
			(async (id) => {
				const j = store.get(id);
				return j && { id, data: j.data, timestamp: j.timestamp, getState: getState ?? (async () => state) };
			}),
	};
}

test("enqueueLocalJobReporting: a fresh add reads as created, a swallowed one names the first job's time and state (#524)", async () => {
	const { enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const args = { folder: "/proj", flow: "tidy", task: "t", now: new Date("2026-07-16T12:00:00Z") };
	const id = localJobId({ folder: "/proj", flow: "tidy", task: "t", minute: "2026-07-16T12:00" });
	assert.deepEqual(await enqueueLocalJobReporting(dedupFakeQueue(), args), { id, existing: null });
	assert.deepEqual(await enqueueLocalJobReporting(dedupFakeQueue({ seeded: { id, timestamp: 900 } }), args), { id, existing: { queuedAt: 900, state: "completed" } });
});

test("enqueueLocalJobReporting: two adds sharing one timestamp are told apart by the nonce, sequential or concurrent (PR #528 review)", async () => {
	const { enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const args = { folder: "/proj", flow: "tidy", task: "t", now: new Date("2026-07-16T12:00:00Z") };
	const q = dedupFakeQueue();
	const first = await enqueueLocalJobReporting(q, args);
	const second = await enqueueLocalJobReporting(q, args);
	assert.equal(first.existing, null);
	assert.deepEqual(second.existing, { queuedAt: 1000, state: "completed" }, "same timestamp, still a duplicate");
	const q2 = dedupFakeQueue();
	const all = await Promise.all(Array.from({ length: 5 }, () => enqueueLocalJobReporting(q2, args)));
	assert.equal(all.filter((r) => r.existing === null).length, 1, "exactly one of the concurrent calls made the job");
});

test("enqueueLocalJobReporting: an unreadable state is null (\"already queued or done\"), and a failed read is undefined, never a guess (#524)", async () => {
	const { enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const args = { folder: "/proj", task: "t", now: new Date("2026-07-16T12:00:00Z") };
	const id = localJobId({ folder: "/proj", flow: undefined, task: "t", minute: "2026-07-16T12:00" });
	const thrown = await enqueueLocalJobReporting(dedupFakeQueue({ seeded: { id, timestamp: 900 }, getState: async () => { throw new Error("gone"); } }), args);
	assert.deepEqual(thrown.existing, { queuedAt: 900, state: null });
	const unknown = await enqueueLocalJobReporting(dedupFakeQueue({ seeded: { id, timestamp: 900 }, state: "unknown" }), args);
	assert.deepEqual(unknown.existing, { queuedAt: 900, state: null });
	const vanished = await enqueueLocalJobReporting(dedupFakeQueue({ getJob: async () => undefined }), args);
	assert.equal(vanished.existing, null, "a job removed between the add and the read reads as the add answered: created");
	const unreadable = await enqueueLocalJobReporting(dedupFakeQueue({ getJob: async () => { throw new Error("ECONNRESET"); } }), args);
	assert.equal(unreadable.existing, undefined, "a failed read says nothing either way");
});

test("only enqueueLocalJobReporting marks job data; a plain enqueue's data is unchanged (#524)", async () => {
	const { enqueueLocalJob, enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const args = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };
	const seen = [];
	const q = { add: async (_n, data, opts) => (seen.push(data), { id: opts.jobId }), getJob: async () => undefined };
	await enqueueLocalJob(q, args);
	await enqueueLocalJobReporting(q, args);
	assert.deepEqual(Object.keys(seen[0]), NON_CHAINED_KEYS);
	assert.deepEqual(Object.keys(seen[1]), [...NON_CHAINED_KEYS, "enqueueNonce"]);
	assert.match(seen[1].enqueueNonce, /^[0-9a-f-]{36}$/);
});

test("enqueueLocalJob still answers a bare id and never reads the job back (the outbox and the admin pay one round trip)", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	const q = { add: async (_n, _d, opts) => ({ id: opts.jobId, timestamp: 1 }), getJob: async () => assert.fail("enqueueLocalJob read the job back") };
	assert.equal(typeof (await enqueueLocalJob(q, { folder: "/proj", task: "t", now: new Date("2026-07-16T12:00:00Z") })), "string");
});

// The enqueue contract, verified without a live Valkey: a fake queue captures the (name, data, opts)
// that enqueueGitHubJob hands to queue.add. This asserts the money-path invariants -- exact-per-GUID
// jobId, the additive semantic dedup window, 31d retention, and the absence of a `sha` field.
test("enqueueGitHubJob builds the github data shape and dedup opts (fake queue captures add args)", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = {
		add: (name, data, opts) => {
			captured = { name, data, opts };
			return { id: opts.jobId };
		},
	};

	// The full widened trigger of issue #49 — matched + comment ride along so the deepEqual below
	// proves enqueueGitHubJob passes the whole trigger through verbatim, adding and dropping nothing.
	const trigger = { event: "issues", action: "labeled", deliveryId: "guid-123", sender: { id: 42 }, matched: { index: 2, type: "label", label: "bug" }, comment: { body: "please fix the overflow", author_association: "MEMBER" } };
	const target = { type: "issue", number: 7, title: "Button is misaligned", body: "The submit button overflows on mobile" };
	const jobId = await enqueueGitHubJob(fakeQueue, {
		repo: "owner/repo",
		target,
		flow: "frontend-fix",
		trigger,
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	});

	// The full return-object pin (issue #289): the computed id plus the dedup verdict, closed by
	// deepEqual so a grown key cannot ride in unpinned. The fake answers `{ id: opts.jobId }` -- the
	// same-id case -- which must read as NOT deduplicated (the GUID shield's replays are invisible to
	// the comparison by design).
	assert.deepEqual(jobId, { jobId: "gh-guid-123", deduplicated: false });
	assert.equal(captured.name, "github");

	// Data shape: kind:"github", NO sha, target discriminator + trigger passed through verbatim.
	assert.equal(captured.data.kind, "github");
	assert.equal("sha" in captured.data, false, "no sha -- resolved fresh in prepare (C1)");
	assert.equal("issueNumber" in captured.data, false, "the flat issueNumber field is gone -- target carries the number");
	assert.equal(captured.data.repo, "owner/repo");
	assert.deepEqual(captured.data.target, target);
	assert.equal(captured.data.flow, "frontend-fix");
	assert.deepEqual(captured.data.trigger, trigger);

	// Opts: exact-per-delivery jobId + additive semantic window + 31d retention.
	assert.equal(captured.opts.jobId, `gh-${trigger.deliveryId}`);
	assert.equal(captured.opts.deduplication.id, "owner/repo#7:frontend-fix");
	assert.equal(captured.opts.deduplication.ttl, 10 * 60 * 1000);
	assert.ok(captured.opts.removeOnComplete.age >= 30 * 24 * 3600, "retention >= 30d");
	assert.ok(captured.opts.removeOnFail.age >= 30 * 24 * 3600, "fail retention >= 30d");
});

// The pi-packages opt-in (REQ-GLOBAL-PI-OVERLAY) rides the github path only: the receiver's filter resolves
// it from the matched triggers.json entry and hands it over on the job. It is CONDITIONAL, mirroring
// chainDepth/parentJobId -- an unflagged trigger's data must keep exactly the keys it has today, so the
// absence case asserts the key is not merely undefined but not present at all. The cron path never reaches
// enqueueLocalJob (schedules.mjs writes the scheduler data itself), so NON_CHAINED_KEYS above is unchanged.
test("enqueueGitHubJob puts packages on data only when supplied, and never on an unflagged job", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-pkg", sender: { id: 42 }, matched: { index: 2, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};

	await enqueueGitHubJob(fakeQueue, { ...base, packages: true });
	assert.equal(captured.data.packages, true);
	assert.equal("packages" in captured.data.trigger, false, "an execution knob must not leak into the descriptive trigger");

	await enqueueGitHubJob(fakeQueue, { ...base, packages: false });
	assert.equal(captured.data.packages, false, "an explicit opt-out is carried, never coerced away");

	await enqueueGitHubJob(fakeQueue, base);
	assert.equal("packages" in captured.data, false, "an unflagged job's data keeps exactly today's keys");
	assert.deepEqual(Object.keys(captured.data), ["kind", "repo", "target", "flow", "trigger", "provider", "model", "maxTurns"]);
});

// The per-trigger job image (issue #41) rides BOTH paths, and on both it is CONDITIONAL for the same reason
// packages is: an unflagged trigger's data must keep exactly the keys it has today.
test("enqueueLocalJob puts image on data only when supplied", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };

	await enqueueLocalJob(fakeQueue, { ...base, image: "my-python:1.2.0" });
	assert.equal(captured.data.image, "my-python:1.2.0");

	await enqueueLocalJob(fakeQueue, base);
	assert.equal("image" in captured.data, false, "an imageless job's data keeps exactly today's keys");
	assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS);
});

test("enqueueGitHubJob puts image on data only when supplied, and never inside the descriptive trigger", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-img", sender: { id: 42 }, matched: { index: 2, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};

	await enqueueGitHubJob(fakeQueue, { ...base, image: "node-playwright:1.4.0" });
	assert.equal(captured.data.image, "node-playwright:1.4.0");
	assert.equal("image" in captured.data.trigger, false, "trigger is copied verbatim into /job/event.json -- an execution knob has no business there");

	await enqueueGitHubJob(fakeQueue, base);
	assert.equal("image" in captured.data, false);
	assert.deepEqual(Object.keys(captured.data), ["kind", "repo", "target", "flow", "trigger", "provider", "model", "maxTurns"]);
});

// --- run.command (issue #189): the command rides job data, and both dedup keys stay collision-free ---

test("enqueueLocalJob: a command named X and a flow named X on the same folder produce DIFFERENT ids", async () => {
	// The command fills the flow slot of the dedup key as `cmd:<command>` -- without the prefix a
	// command X would hash identically to a bare flow X and one would silently swallow the other within
	// the minute window. `:` is outside the skill-name charset, so no real flow can spell the prefixed form.
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	const seen = [];
	const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
	const now = new Date("2026-07-16T12:00:00Z");

	const cmdId = await enqueueLocalJob(fakeQueue, { folder: "/proj", command: "wf", provider: "anthropic", model: "m", maxTurns: 5, now });
	const flowId = await enqueueLocalJob(fakeQueue, { folder: "/proj", flow: "wf", provider: "anthropic", model: "m", maxTurns: 5, now });
	assert.notEqual(cmdId, flowId, "a command must never coalesce against a flow spelling the same name");

	// And two DIFFERENT commands on one folder in one minute are two jobs, not one.
	const otherId = await enqueueLocalJob(fakeQueue, { folder: "/proj", command: "wf nightly", provider: "anthropic", model: "m", maxTurns: 5, now });
	assert.notEqual(cmdId, otherId);
	assert.equal(seen[0].data.command, "wf", "the command rides job data");
});

test("enqueueLocalJob puts command on data only when supplied -- a commandless job keeps exactly today's keys", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };

	await enqueueLocalJob(fakeQueue, base);
	assert.equal("command" in captured.data, false, "a flow job's data is byte-identical to before the feature");
	assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS);

	await enqueueLocalJob(fakeQueue, { ...base, flow: undefined, task: undefined, command: "wf run" });
	assert.equal(captured.data.command, "wf run");
});

test("enqueueForgeJob: the dedup key's flow slot becomes cmd:<command> -- command X and flow X never coalesce", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const seen = [];
	const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};

	await enqueueGitHubJob(fakeQueue, { ...base, command: "wf", trigger: { event: "issues", action: "labeled", deliveryId: "guid-cmd", sender: { id: 1 } } });
	await enqueueGitHubJob(fakeQueue, { ...base, flow: "wf", trigger: { event: "issues", action: "labeled", deliveryId: "guid-flow", sender: { id: 1 } } });

	// The `cmd:` prefix is the whole point: without it both keys would read `owner/repo#7:wf` and the
	// second delivery would coalesce into the first's 10-minute window and never run.
	assert.equal(seen[0].opts.deduplication.id, "owner/repo#7:cmd:wf");
	assert.equal(seen[1].opts.deduplication.id, "owner/repo#7:wf");
	assert.notEqual(seen[0].opts.deduplication.id, seen[1].opts.deduplication.id);

	assert.equal(seen[0].data.command, "wf", "the command rides job data");
	assert.equal("command" in seen[0].data.trigger, false, "an execution knob must not leak into the descriptive trigger");
	assert.equal("command" in seen[1].data, false, "a flow job's data keeps exactly today's keys");
});

// --- close-triggered jobs (issue #231): the `closed:` semantic-key discriminant ---

test("a close-triggered issue job leads the semantic key's flow slot with closed:", async () => {
	// Without the discriminant, a label/comment job on the same target and flow inside the 10-minute
	// window would silently swallow the close job -- and a swallowed close job writes no run record,
	// so the once trigger it was meant to spend never disarms: a permanently dead one-shot with
	// nothing in the panel to say why.
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	await enqueueGitHubJob(fakeQueue, {
		repo: "o/r",
		target: { type: "issue", number: 40, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "closed", deliveryId: "guid-close", sender: { id: 42 }, matched: { index: 1, type: "issue", action: "closed", number: 40, once: true } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	});
	assert.equal(captured.opts.deduplication.id, "o/r#40:closed:fix");
	// DERIVED from trigger.matched, never carried: the discriminant is dedup's business, so job data
	// (and with it /job/event.json) keeps exactly the keys a non-close job has.
	assert.deepEqual(Object.keys(captured.data), ["kind", "repo", "target", "flow", "trigger", "provider", "model", "maxTurns"]);
});

test("a gitlab MR close composes the forge separator with the discriminant: grp/proj!5:closed:fix", async () => {
	// Two forge facts must compose, both from tables and neither re-typed: gitlab's close word is
	// `close` (PR_CLOSE_ACTIONS.gitlab -- the matched action this trigger carries), and its merge
	// requests number in their own sequence, so the separator is `!`. A discriminant keyed to the
	// github spelling alone would leave every gitlab close job coalescing against ordinary MR jobs.
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	await enqueueForgeJob(fakeQueue, "gitlab", {
		repo: "grp/proj",
		projectId: 11,
		target: { type: "pull_request", number: 5, title: "t", body: "b" },
		flow: "fix",
		trigger: { deliveryId: "d1", sender: { id: 42 }, matched: { index: 0, type: "pull_request", action: "close" } },
	});
	assert.equal(captured.opts.deduplication.id, "grp/proj!5:closed:fix");
});

test("a close-dispatched command composes discriminant-first: o/r#40:closed:cmd:x", async () => {
	// Outermost discriminant first, then the entry-point prefix -- the composition the queue comment
	// promises. `:` is outside the skill-name charset, so neither prefixed form is spellable by a flow.
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	await enqueueGitHubJob(fakeQueue, {
		repo: "o/r",
		target: { type: "issue", number: 40, title: "t", body: "b" },
		command: "x",
		trigger: { event: "issues", action: "closed", deliveryId: "guid-close-cmd", sender: { id: 42 }, matched: { index: 1, type: "issue", action: "closed", number: 40 } },
	});
	assert.equal(captured.opts.deduplication.id, "o/r#40:closed:cmd:x");
});

test("a close replica suffixes AFTER the discriminant: o/r#40:closed:fix:r2", async () => {
	// The replica suffix stays outermost on the right, as on every other job: replicas must not
	// coalesce against each other, and a re-delivery of THIS replica must still coalesce with itself.
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	await enqueueGitHubJob(fakeQueue, {
		repo: "o/r",
		target: { type: "issue", number: 40, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "closed", deliveryId: "guid-close-rep", sender: { id: 42 }, matched: { index: 1, type: "issue", action: "closed", number: 40 } },
		replica: 2,
		replicas: 2,
	});
	assert.equal(captured.opts.deduplication.id, "o/r#40:closed:fix:r2");
	assert.equal(captured.opts.jobId, "gh-guid-close-rep-r2");
});

test("non-close jobs keep their pre-#231 semantic keys byte-identical (label and PR literals pinned)", async () => {
	// Red if the flowSlot refactor drifts them: these are the EXACT strings enqueued before the close
	// discriminant existed, and every live 10-minute window keyed on them must keep coalescing across
	// a deploy of this change. A matched label rule and a matched non-close PR action are the two
	// shapes the discriminant test must answer "no" for.
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const seen = [];
	const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
	await enqueueGitHubJob(fakeQueue, {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-l", sender: { id: 42 }, matched: { index: 2, type: "label", label: "bug" } },
	});
	await enqueueGitHubJob(fakeQueue, {
		repo: "owner/repo",
		target: { type: "pull_request", number: 12, title: "t", body: "b" },
		flow: "review",
		trigger: { event: "pull_request", action: "labeled", deliveryId: "guid-p", sender: { id: 42 }, matched: { index: 3, type: "pull_request", action: "labeled" } },
	});
	assert.deepEqual(seen.map((s) => s.opts.deduplication.id), ["owner/repo#7:frontend-fix", "owner/repo#12:review"]);
});

// Real BullMQ and real ioredis, and no network: the judge refuses before anything dials. BullMQ's own `jobScheduler` and
// `repeat` getters await the connection inside an async executor, where a rejection has no caller, so on a plain Queue each
// of these never settles and the process ends on an unhandled rejection. node:test fails a test on one of those too.
for (const [what, call] of [
	["getJobSchedulers", (q) => q.getJobSchedulers(0, -1, true)],
	["getJobScheduler", (q) => q.getJobScheduler("nightly")],
	["upsertJobScheduler", (q) => q.upsertJobScheduler("nightly", { pattern: "0 3 * * *" }, { name: "n", data: {} })],
	["removeJobScheduler", (q) => q.removeJobScheduler("nightly")],
	["getRepeatableJobs", (q) => q.getRepeatableJobs(0, -1, true)],
]) {
	test(`a queue whose connection gave up rejects ${what} to its caller, and nothing goes unhandled`, { timeout: 8000 }, async () => {
		const { parseConnection } = await import("../src/connection.mjs");
		const { makeQueue } = await import("../src/queue.mjs");
		const refused = Object.assign(new Error("the judge refused this Valkey"), { valkeyRefused: true });
		const q = makeQueue(parseConnection("redis://127.0.0.1:1", { failFast: true, context: {}, judge: async () => { throw refused; } }), { name: "qtest-gave-up" });
		q.removeAllListeners("error");
		q.on("error", () => {});
		const unhandled = [];
		const note = (err) => unhandled.push(err);
		process.on("unhandledRejection", note);
		try {
			await assert.rejects(call(q), /the judge refused this Valkey/);
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.deepEqual(unhandled, []);
		} finally {
			process.off("unhandledRejection", note);
			await q.close().catch(() => {});
		}
	});
}

// Issue #986 with no Valkey: a loopback listener that answers INFO with a version, a sorted set's range with no members and
// anything else +OK, behind the proxy that holds the bytes both ways. Real BullMQ and real ioredis; the cases against a
// real Valkey are in connection.test.mjs.
test("a queue does not keep a scheduler child whose INFO got no answer within the bound: the same queue reads again once it is answered (#986)", { timeout: 8000 }, async () => {
	const { createServer } = await import("node:net");
	const { freezingProxy } = await import("./helpers/freezing-proxy.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const sockets = new Set();
	const info = "redis_version:7.2.4";
	const listener = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {});
		socket.on("data", (data) => {
			for (const [, word] of String(data).matchAll(/\*\d+\r\n\$\d+\r\n([a-z]+)\r\n/gi)) socket.write(/^info$/i.test(word) ? `$${info.length}\r\n${info}\r\n` : /^z/i.test(word) ? "*0\r\n" : "+OK\r\n");
		});
	});
	await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
	const proxy = await freezingProxy(`redis://127.0.0.1:${listener.address().port}`);
	const q = makeQueue(parseConnection(proxy.url, { failFast: true, commandTimeoutMs: 200, context: {}, judge: async () => ({ host: "127.0.0.1", servername: null, pinned: null }) }), { name: "qtest-child-gave-up" });
	q.removeAllListeners("error");
	q.on("error", () => {});
	try {
		const client = await q.waitUntilReady();
		const listeners = client.listenerCount("error");
		proxy.freeze();
		await assert.rejects(q.getJobSchedulers(0, -1, true), /Command timed out/);
		assert.equal(q._jobScheduler, undefined, "the child is not kept");
		assert.equal(client.listenerCount("error"), listeners, "and was closed");
		proxy.thaw();
		assert.deepEqual(await q.getJobSchedulers(0, -1, true), []);
		assert.equal(client.listenerCount("error"), listeners + 1, "a new child, on the same client");
	} finally {
		proxy.thaw();
		await q.close().catch(() => {});
		proxy.close();
		for (const socket of sockets) socket.destroy();
		listener.close();
	}
});

test("the look for queues says when Valkey answered its scan with an error, by the reply's code, and has none for a scan that failed or ran out of time (#1036)", async () => {
	const { discoverHostQueuesReporting } = await import("../src/queue.mjs");
	const reply = (message) => Object.assign(new Error(message), { name: "ReplyError" });
	const noperm = "NOPERM this user has no permissions to run the 'scan' command";
	assert.deepEqual(await discoverHostQueuesReporting({ scan: () => Promise.reject(reply(noperm)) }, { timeoutMs: 200 }), { names: [], incomplete: noperm, error: "NOPERM" });
	assert.deepEqual(await discoverHostQueuesReporting({ scan: () => Promise.reject(new Error("Connection is closed.")) }, { timeoutMs: 200 }), { names: [], incomplete: "Connection is closed." });
	assert.deepEqual(await discoverHostQueuesReporting({ scan: () => new Promise(() => {}) }, { timeoutMs: 60 }), { names: [], incomplete: "scan timed out" });
	// A scan that answers is as it was.
	assert.deepEqual(await discoverHostQueuesReporting({ scan: async () => ["0", ["bull:pi-jobs@hostb:meta", "bull:pi-jobs:meta"]] }, { timeoutMs: 200 }), { names: ["pi-jobs@hostb"], incomplete: null });
});

test("makeQueue's metaWrite: false builds the queue with BullMQ's skipMetasUpdate, and the default builds it without (#1036)", { timeout: 8000 }, async () => {
	const { makeQueue } = await import("../src/queue.mjs");
	const refused = () => parseConnection("redis://127.0.0.1:1", { failFast: true, context: {}, judge: async () => { throw new Error("no Valkey in this test"); } });
	const built = [makeQueue(refused(), { name: "qtest-meta-off", metaWrite: false }), makeQueue(refused(), { name: "qtest-meta-on" }), makeQueue(refused(), { name: "qtest-meta-true", metaWrite: true })];
	// The sandbox request queue's factory hands the option on, so a read-only reader's request queue is built the same way.
	const { makeSandboxPrepareQueue } = await import("../src/sandbox-prepare-requests.mjs");
	built.push(makeSandboxPrepareQueue(refused(), { host: "mini1", metaWrite: false }), makeSandboxPrepareQueue(refused(), { host: "mini1" }));
	for (const q of built) {
		q.removeAllListeners("error");
		q.on("error", () => {});
	}
	try {
		assert.deepEqual(built.map((q) => q.opts.skipMetasUpdate), [true, undefined, undefined, true, undefined]);
		assert.deepEqual(built.slice(0, 3).map((q) => q.name), ["qtest-meta-off", "qtest-meta-on", "qtest-meta-true"]);
		assert.equal(built[3].name, built[4].name, "the same queue either way");
	} finally {
		for (const q of built) await q.close().catch(() => {});
	}
});

// Integration against a real Valkey. Runs when VALKEY_TEST_URL is set (CI provides a service).
const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set; the queue integration test needs a Valkey";

test("enqueue + dedup against a real Valkey", { skip }, async () => {
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeQueue, enqueueLocalJob } = await import("../src/queue.mjs");
	// A THROWAWAY name, never the literal shared queue (review finding, issue #289's gate): this test
	// used to obliterate `pi-jobs` itself, which destroys whatever a LIVE deployment held the moment
	// someone points VALKEY_TEST_URL at one -- and its enqueued job outlived the run as residue.
	const q = makeQueue(parseConnection(url), { name: `qtest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` });
	try {
		await q.obliterate({ force: true }).catch(() => {});
		const now = new Date("2026-07-16T12:00:00Z");
		const args = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now };
		const id1 = await enqueueLocalJob(q, args);
		const id2 = await enqueueLocalJob(q, args); // same -> dedup
		assert.equal(id1, id2);
		const counts = await q.getJobCounts("waiting");
		assert.equal(counts.waiting, 1, "the duplicate must be ignored");
		const job = await q.getJob(id1);
		assert.equal(job.data.kind, "local");
		assert.equal(job.data.folder, "/proj");
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

test("enqueueLocalJobReporting against a real Valkey: the second identical enqueue in a minute is reported, with the first job's state (#524)", { skip }, async () => {
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeQueue, enqueueLocalJobReporting } = await import("../src/queue.mjs");
	const q = makeQueue(parseConnection(url), { name: `qtest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` });
	try {
		const args = { folder: "/proj", flow: "tidy", task: "t", now: new Date("2026-07-16T12:00:00Z") };
		const first = await enqueueLocalJobReporting(q, args);
		assert.equal(first.existing, null, "the first enqueue made the job");
		const stored = await q.getJob(first.id);
		const second = await enqueueLocalJobReporting(q, args);
		assert.equal(second.id, first.id);
		assert.deepEqual(second.existing, { queuedAt: stored.timestamp, state: "waiting" });
		assert.equal((await q.getJobCounts("waiting")).waiting, 1, "the dedup itself is unchanged");
		// PR #528's review: calls in one millisecond. Exactly one of any concurrent batch may say it made the job.
		for (let round = 0; round < 5; round++) {
			const batch = { ...args, task: `parallel ${round}` };
			const all = await Promise.all(Array.from({ length: 10 }, () => enqueueLocalJobReporting(q, batch)));
			assert.equal(all.filter((r) => r.existing === null).length, 1, `round ${round}`);
		}
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

// Issue #1036, measured against the pinned BullMQ on a real Valkey: what a queue built with `metaWrite: false` writes.
test("against a real Valkey: a queue built with metaWrite: false writes no key by being built or by any read the console makes, and the default writes its meta hash (#1036)", { skip, timeout: 30_000 }, async () => {
	const { parseConnection, makeRedisClient } = await import("../src/connection.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const tag = `qtest-1036-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const direct = makeRedisClient(url);
	direct.on("error", () => {});
	const keysOf = async (name) => (await direct.keys(`bull:${name}:*`)).sort();
	const quiet = makeQueue(parseConnection(url), { name: `${tag}-off`, metaWrite: false });
	const usual = makeQueue(parseConnection(url), { name: `${tag}-on` });
	try {
		await quiet.waitUntilReady();
		await usual.waitUntilReady();
		// The constructor's write goes out once the client is ready; a read on the same connection answers after it.
		assert.equal(await usual.isPaused(), false);
		assert.deepEqual(await keysOf(`${tag}-on`), [`bull:${tag}-on:meta`], "the default writes the meta hash, as before");
		assert.deepEqual(Object.keys(await direct.hgetall(`bull:${tag}-on:meta`)).sort(), ["opts.maxLenEvents", "version"]);
		// Every read the console's reader and its one-shot readers make of a queue.
		const reads = {
			isPaused: () => quiet.isPaused(),
			getJobCounts: () => quiet.getJobCounts("waiting", "active", "paused", "delayed", "failed"),
			getWorkers: () => quiet.getWorkers(),
			getJobSchedulers: () => quiet.getJobSchedulers(0, -1, true),
			getActive: () => quiet.getActive(0, 49),
			getFailed: () => quiet.getFailed(0, 49),
			getFailedCount: () => quiet.getFailedCount(),
			getDelayed: () => quiet.getDelayed(0, 49),
			getWaiting: () => quiet.getWaiting(0, 49),
			getJob: () => quiet.getJob("no-such-job"),
			getJobState: () => quiet.getJobState("no-such-job"),
		};
		for (const [name, read] of Object.entries(reads)) {
			await read();
			assert.deepEqual(await keysOf(`${tag}-off`), [], `${name} wrote nothing`);
		}
	} finally {
		await quiet.close().catch(() => {});
		await usual.close().catch(() => {});
		const left = [...(await keysOf(`${tag}-off`)), ...(await keysOf(`${tag}-on`))];
		if (left.length > 0) await direct.del(...left);
		direct.disconnect();
	}
});

test("against a real Valkey: a pause and a resume through a queue built with metaWrite: false work on a queue with no meta key, and say what they leave there (#1036)", { skip, timeout: 30_000 }, async () => {
	const { parseConnection, makeRedisClient } = await import("../src/connection.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const name = `qtest-1036p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const direct = makeRedisClient(url);
	direct.on("error", () => {});
	const keys = async () => (await direct.keys(`bull:${name}:*`)).map((k) => k.slice(`bull:${name}:`.length)).sort();
	const q = makeQueue(parseConnection(url), { name, metaWrite: false });
	try {
		await q.waitUntilReady();
		assert.deepEqual(await keys(), []);
		// A pause of a queue that has no meta key: the script makes the hash with the one field it needs.
		await q.pause();
		assert.deepEqual([await q.isPaused(), await direct.hgetall(`bull:${name}:meta`), await keys()], [true, { paused: "1" }, ["events", "meta"]]);
		// A resume takes the field away, which removes a hash that held nothing else; each left one entry on the stream.
		await q.resume();
		assert.deepEqual([await q.isPaused(), await direct.exists(`bull:${name}:meta`), await keys(), await direct.xlen(`bull:${name}:events`)], [false, 0, ["events"], 2]);
		// With a job: the add script sets the one field it wants itself, and a pause moves the job between the two lists.
		const job = await q.add("t", { n: 1 });
		assert.deepEqual([await direct.hgetall(`bull:${name}:meta`), (await q.getJobCounts("waiting", "paused")).waiting], [{ "opts.maxLenEvents": "10000" }, 1]);
		await q.pause();
		assert.deepEqual([await q.getJobCounts("waiting", "paused"), await direct.hgetall(`bull:${name}:meta`)], [{ waiting: 0, paused: 1 }, { "opts.maxLenEvents": "10000", paused: "1" }]);
		await q.resume();
		assert.deepEqual([await q.getJobCounts("waiting", "paused"), await direct.hgetall(`bull:${name}:meta`), (await q.getJob(job.id))?.id], [{ waiting: 1, paused: 0 }, { "opts.maxLenEvents": "10000" }, job.id]);
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close().catch(() => {});
		const left = await direct.keys(`bull:${name}:*`);
		if (left.length > 0) await direct.del(...left);
		direct.disconnect();
	}
});

// A uniquely-named queue per run so parallel/repeated Valkey tests cannot see each other's jobs.
async function freshGitHubQueue() {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const name = `pi-jobs-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	return new Queue(name, { connection: parseConnection(url) });
}

test("a queue.add answering a FOREIGN id reads as a semantic swallow; undefined reads as created (the defensive edge)", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-z", sender: { id: 1 } },
	};
	const swallowed = await enqueueGitHubJob({ add: async () => ({ id: "gh-the-survivor" }) }, base);
	assert.deepEqual(swallowed, { jobId: "gh-guid-z", deduplicated: true, survivingJobId: "gh-the-survivor" });
	// A fake (or a future queue wrapper) answering nothing must read as created: not-deduplicated is
	// today's behaviour, and inventing a swallow would 202-deduplicate a delivery that made a job.
	const bare = await enqueueGitHubJob({ add: async () => undefined }, base);
	assert.deepEqual(bare, { jobId: "gh-guid-z", deduplicated: false });
});

test("same delivery GUID twice -> one job (exact redelivery dedup)", { skip }, async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const q = await freshGitHubQueue();
	try {
		const base = { repo: "owner/repo", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "frontend-fix", provider: "anthropic", model: "m", maxTurns: 5 };
		const trigger = { event: "issues", action: "labeled", deliveryId: "guid-same", sender: { id: 1 } };
		const id1 = await enqueueGitHubJob(q, { ...base, trigger });
		const id2 = await enqueueGitHubJob(q, { ...base, trigger }); // redelivery -> same jobId
		assert.equal(id1.jobId, id2.jobId);
		// The GUID layer's silence is a FEATURE, pinned (issue #289): a resend of a delivery that IS queued
		// (a GitHub or GitLab redelivery by hand, or Azure's own resend) deserves the answer "queued", and
		// bullmq's jobId collision hands back the SAME id, so the return comparison cannot and must not flag it.
		assert.equal(id2.deduplicated, false, "a GUID replay is the shield working, never a swallow");
		const counts = await q.getJobCounts("waiting");
		assert.equal(counts.waiting, 1, "the redelivery must be ignored");
		const job = await q.getJob(id1.jobId);
		assert.equal(job.data.kind, "github");
		assert.equal("sha" in job.data, false);
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

test("two different GUIDs on distinct issues -> two jobs", { skip }, async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const q = await freshGitHubQueue();
	try {
		const base = { repo: "owner/repo", flow: "frontend-fix", provider: "anthropic", model: "m", maxTurns: 5 };
		const id1 = await enqueueGitHubJob(q, { ...base, target: { type: "issue", number: 1, title: "t", body: "b" }, trigger: { event: "issues", action: "labeled", deliveryId: "guid-a", sender: { id: 1 } } });
		const id2 = await enqueueGitHubJob(q, { ...base, target: { type: "issue", number: 2, title: "t", body: "b" }, trigger: { event: "issues", action: "labeled", deliveryId: "guid-b", sender: { id: 1 } } });
		assert.notEqual(id1.jobId, id2.jobId);
		assert.equal(id1.deduplicated, false);
		assert.equal(id2.deduplicated, false);
		const counts = await q.getJobCounts("waiting");
		assert.equal(counts.waiting, 2, "distinct deliveries on distinct issues are distinct jobs");
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

test("two different GUIDs, same repo#issue:flow within the window -> one active (semantic coalescing)", { skip }, async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const q = await freshGitHubQueue();
	try {
		const base = { repo: "owner/repo", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "frontend-fix", provider: "anthropic", model: "m", maxTurns: 5 };
		const id1 = await enqueueGitHubJob(q, { ...base, trigger: { event: "issues", action: "labeled", deliveryId: "guid-x", sender: { id: 1 } } });
		const id2 = await enqueueGitHubJob(q, { ...base, trigger: { event: "issues", action: "labeled", deliveryId: "guid-y", sender: { id: 1 } } });
		assert.notEqual(id1.jobId, id2.jobId, "distinct GUIDs -> distinct jobIds");
		// THE detection this whole slice exists for (issue #289), against real bullmq: the semantic
		// window hands back the SURVIVOR's id, and the return says so with it.
		assert.equal(id1.deduplicated, false, "the first delivery created the job");
		assert.equal(id2.deduplicated, true, "the second was swallowed by the window and created nothing");
		assert.equal(id2.survivingJobId, id1.jobId, "the swallow names the job that answered instead");
		const counts = await q.getJobCounts("waiting");
		assert.equal(counts.waiting, 1, "a rapid re-label coalesces within the semantic window");
	} finally {
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

// --- the routed queue and the mark of an add (issue #987) ---
// A producer that must say what it sent within a bound (the operator console) hands the forge enqueue a route and a
// mark. Left out, as every other producer leaves them, the path is the one it was.

const gatedReply = () => ({ repo: "org/repo", target: { type: "issue", number: 649 }, flow: "work", resume: true, gates: ["deploy:staging"], trigger: { deliveryId: "reply-987", comment: { body: "/approve" }, sender: { id: 123 } } });

/** A caller's queue as the forge enqueue sees it, over the REAL approval store: `request` is the target's active one. */
async function approvalSource(request = null, { get = null } = {}) {
	const { approvalTargetKey } = await import("../src/approval-state.mjs");
	const stored = request && {
		version: 1, runId: "requesting-run", kind: "github", repo: "org/repo", target: gatedReply().target,
		action: "deploy:staging", toolCallId: "call-1", configDigest: "digest", sessionKey: "session-key", host: "host-1", createdAt: 123456, state: "pending",
		...request,
	};
	const adds = [];
	const redis = {
		eval() { throw new Error("binding must only read"); },
		get: get ?? (async (key) => (key === approvalTargetKey({ kind: "github", ...gatedReply() }) ? (stored?.requestId ?? null) : stored ? JSON.stringify(stored) : null)),
	};
	return { name: "pi-jobs", adds, client: Promise.resolve(redis), async add(kind, data, options) { adds.push({ kind, data, options }); return { id: options.jobId }; } };
}

/** A routed queue a caller built: it counts what it is asked. */
function ownerQueue(name = "pi-jobs@host-1") {
	const q = { name, adds: [], closed: 0, async add(kind, data, options) { q.adds.push({ kind, data, options }); return { id: options.jobId }; }, async close() { q.closed += 1; } };
	return q;
}

test("a route handed in is asked exactly once, for the owner's queue, takes the add, and is not closed by the enqueue (#987)", async () => {
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	const source = await approvalSource({ requestId: "request-1", hostQueue: "pi-jobs@host-1" });
	const owner = ownerQueue();
	const asked = [];
	const res = await enqueueForgeJob(source, "github", gatedReply(), { routeFn: async (name) => (asked.push(name), owner) });
	assert.deepEqual(asked, ["pi-jobs@host-1"]);
	assert.deepEqual(res, { jobId: "gh-reply-987", deduplicated: false, queue: "pi-jobs@host-1" });
	assert.equal(owner.adds.length, 1);
	assert.equal(owner.adds[0].data.approvalRequestId, "request-1");
	assert.equal(source.adds.length, 0, "the caller's queue never receives this paid continuation");
	assert.equal(owner.closed, 0, "whoever built the routed queue closes it");
	// No route is asked for where nothing is routed: a request with no owner queue, and a caller already on the owner's.
	for (const [request, name] of [[{ requestId: "request-1" }, "pi-jobs"], [{ requestId: "request-1", hostQueue: "pi-jobs@host-1" }, "pi-jobs@host-1"], [null, "pi-jobs"]]) {
		const direct = await approvalSource(request);
		direct.name = name;
		const out = await enqueueForgeJob(direct, "github", gatedReply(), { routeFn: async () => assert.fail("nothing is routed here") });
		assert.equal(out.queue, undefined);
		assert.equal(direct.adds.length, 1);
	}
	// A route that could not be opened throws its own error through, and one that hands back no queue is refused:
	// neither falls through to the caller's queue, whose host cannot consume the decision.
	const unreached = await approvalSource({ requestId: "request-1", hostQueue: "pi-jobs@host-1" });
	const late = Object.assign(new Error("the queue did not connect"), { routeUnreached: true });
	await assert.rejects(enqueueForgeJob(unreached, "github", gatedReply(), { routeFn: async () => { throw late; } }), (err) => err === late);
	await assert.rejects(enqueueForgeJob(unreached, "github", gatedReply(), { routeFn: async () => null }), { name: "TypeError", message: "approval-route-unavailable" });
	assert.equal(unreached.adds.length, 0);
});

test("the mark of an add is called right before each add, each of the semantic repair's too, and never for a throw that comes before the first (#987)", async () => {
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	let marks = 0;
	const onAdd = () => { marks += 1; };
	// The checks that come before any add: a stale binding, an approval state that cannot be read, a builder's refusal
	// and a routed queue that was not reached.
	const stale = await approvalSource(null);
	await assert.rejects(enqueueForgeJob(stale, "github", { ...gatedReply(), approvalRequestId: "request-1" }, { onAdd }), { name: "TypeError", message: "approval-request-stale" });
	const unread = await approvalSource(null, { get() { throw new Error("private payload"); } });
	await assert.rejects(enqueueForgeJob(unread, "github", gatedReply(), { onAdd }), { message: "approval-state-unavailable" });
	const refused = await approvalSource(null);
	await assert.rejects(enqueueForgeJob(refused, "github", { ...gatedReply(), approvalRequestId: "bad/id" }, { onAdd }), { name: "TypeError", message: "approval-request-invalid" });
	const unreached = await approvalSource({ requestId: "request-1", hostQueue: "pi-jobs@host-1" });
	await assert.rejects(enqueueForgeJob(unreached, "github", gatedReply(), { onAdd, routeFn: async () => { throw new Error("not reached"); } }), /not reached/);
	assert.equal(marks, 0, "nothing was sent by any of these");
	assert.deepEqual([stale, unread, refused, unreached].map((q) => q.adds.length), [0, 0, 0, 0]);
	// One add: marked first, on the caller's queue and on a routed one alike.
	const seen = [];
	const plain = { name: "pi-jobs", async add(_kind, _data, options) { seen.push("add"); return { id: options.jobId }; } };
	await enqueueForgeJob(plain, "github", { ...gatedReply(), gates: undefined }, { onAdd: () => seen.push("mark") });
	assert.deepEqual(seen, ["mark", "add"]);
	const routed = await approvalSource({ requestId: "request-1", hostQueue: "pi-jobs@host-1" });
	const owner = ownerQueue();
	const order = [];
	owner.add = async (_kind, _data, options) => (order.push("add"), { id: options.jobId });
	await enqueueForgeJob(routed, "github", gatedReply(), { onAdd: () => order.push("mark"), routeFn: async () => (order.push("route"), owner) });
	assert.deepEqual(order, ["route", "mark", "add"]);
	// The semantic repair: the first add is swallowed against an owner that ended refused, the window is released, and
	// the add is asked again. Each add has its own mark before it, so a throw between them is one after an add started.
	const steps = [];
	let adds = 0;
	const repairing = {
		name: "pi-jobs",
		client: Promise.resolve({ async eval(_script, keys) {
			// Six keys: the owner's four and, since issue #1309, the ask time the same read leaves on a live owner and the delivery's first.
			steps.push(keys === 6 ? "read" : "release");
			return keys === 6 ? ["completed", JSON.stringify({ outcome: "policy", reason: "operator-cancel" }), 1000] : 1;
		} }),
		async add(_kind, _data, options) {
			steps.push("add");
			adds += 1;
			return { id: adds === 1 ? "gh-the-owner" : options.jobId };
		},
	};
	const repaired = await enqueueForgeJob(repairing, "github", { ...gatedReply(), gates: undefined }, { onAdd: () => steps.push("mark") });
	assert.deepEqual(steps, ["mark", "add", "read", "release", "mark", "add"]);
	assert.deepEqual(repaired, { jobId: "gh-reply-987", deduplicated: false });
	// Without a mark the same repair runs as it always did.
	adds = 0;
	steps.length = 0;
	await enqueueForgeJob(repairing, "github", { ...gatedReply(), gates: undefined });
	assert.deepEqual(steps, ["add", "read", "release", "add"]);
});

test("with no route handed in, a routed decision goes through a queue built on the caller's own connection, and the enqueue waits for its close (#987)", { skip }, async () => {
	const { randomBytes } = await import("node:crypto");
	const { Queue } = await import("bullmq");
	const { makeRedisClient, parseConnection } = await import("../src/connection.mjs");
	const { approvalDueKey, approvalTargetKey, makeApprovalStore } = await import("../src/approval-state.mjs");
	const { enqueueForgeJob, makeQueue } = await import("../src/queue.mjs");
	const id = randomBytes(12).toString("hex");
	const host = `route987-${id}`;
	const hostQueue = `pi-jobs@${host}`;
	const source = makeQueue(parseConnection(url), { name: `route987-shared-${id}` });
	const owner = makeQueue(parseConnection(url), { name: hostQueue });
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const input = { ...gatedReply(), repo: `org/${id}` };
	const request = { requestId: id, runId: `run-${id}`, kind: "github", repo: input.repo, target: input.target, action: "deploy:staging", toolCallId: "call-1", configDigest: "digest", sessionKey: "session-1", host, hostQueue, createdAt: 123456 };
	// Every close of a queue in this process, and whether it had settled when it was last looked at: the routed queue is
	// the enqueue's own, so its class's close is the one place a test can see it.
	const closes = [];
	const close = Queue.prototype.close;
	Queue.prototype.close = function observedClose(...args) {
		const seen = { queue: this, settled: false };
		closes.push(seen);
		return close.apply(this, args).finally(() => { seen.settled = true; });
	};
	try {
		assert.equal((await makeApprovalStore({ redis, now: () => 123456 }).publish(request)).ok, true);
		const res = await enqueueForgeJob(source, "github", input);
		// Read in the same turn the answer came back in.
		const atAnswer = closes.map(({ queue, settled }) => ({ name: queue.name, settled, onCallersConnection: queue.opts.connection === source.opts.connection, callersKind: queue.constructor === source.constructor }));
		assert.deepEqual(atAnswer, [{ name: hostQueue, settled: true, onCallersConnection: true, callersKind: true }]);
		assert.equal(res.queue, hostQueue);
		assert.ok(await owner.getJob(res.jobId), "the decision is on its owner's queue");
		assert.equal(await source.getJob(res.jobId), undefined);
	} finally {
		Queue.prototype.close = close;
		await source.obliterate({ force: true }).catch(() => {});
		await owner.obliterate({ force: true }).catch(() => {});
		await Promise.all([source.close(), owner.close()]);
		await redis.del(`run:approval:request:${id}`, approvalTargetKey(request));
		await redis.zrem("run:approval:due", id);
		await redis.zrem(approvalDueKey(host), id);
		await redis.quit();
	}
});

// --- a parked run's window (DES-AWAIT-INPUT-ENDS-THE-JOB) ---

test("releaseSemanticWindow asks the job's own compare-and-delete, fails open with a named line, and skips a job with no key", async () => {
	const { releaseSemanticWindow } = await import("../src/queue.mjs");
	const lines = [];
	const log = (event, fields) => lines.push({ event, ...fields });
	let asked = 0;
	const job = { id: "gh-a", deduplicationId: "o/r#7:fix", removeDeduplicationKey: async () => (asked++, true) };
	assert.equal(await releaseSemanticWindow(job, log), true);
	assert.equal(asked, 1);
	assert.deepEqual(lines, [{ event: "semantic_window_released", jobId: "gh-a", cause: "parked", released: true }], "the id is logged, never the key: it carries the repo");

	lines.length = 0;
	assert.equal(await releaseSemanticWindow({ ...job, removeDeduplicationKey: async () => false }, log), false, "a lapsed window is not an error");
	assert.deepEqual(lines, [{ event: "semantic_window_released", jobId: "gh-a", cause: "parked", released: false }]);

	lines.length = 0;
	const failing = { ...job, removeDeduplicationKey: async () => Promise.reject(Object.assign(new Error("down"), { code: "ECONNREFUSED" })) };
	assert.equal(await releaseSemanticWindow(failing, log), false, "never throws");
	assert.deepEqual(lines, [{ event: "semantic_window_release_failed", jobId: "gh-a", cause: "parked", code: "ECONNREFUSED" }]);

	lines.length = 0;
	assert.equal(await releaseSemanticWindow({ id: "local-1", removeDeduplicationKey: async () => assert.fail("no key to free") }, log), false, "a local job carries no window");
	assert.equal(await releaseSemanticWindow({ id: "x", deduplicationId: "k" }, log), false, "a plain object (a test's fake) is no BullMQ job");
	assert.equal(await releaseSemanticWindow(undefined, log), false);
	assert.deepEqual(lines, []);
});

test("a parked run's window, against a real Valkey: the key outlives completion, and once released the answer is a new job", { skip }, async () => {
	const { Worker } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const { enqueueGitHubJob, releaseSemanticWindow } = await import("../src/queue.mjs");
	const q = await freshGitHubQueue();
	const delivery = (number, id) => ({ repo: "owner/repo", target: { type: "issue", number, title: "t", body: "b" }, flow: "ask", provider: "anthropic", model: "m", maxTurns: 5, resume: true, awaitInput: true, trigger: { event: "issue_comment", action: "created", deliveryId: id, sender: { id: 1 } } });
	// The run releases on the ACTIVE job, as the processor's parked branch does, then completes. Completions are
	// collected from the start, so a job that finishes before its waiter is attached is not missed.
	let release = false;
	const released = [];
	const done = new Set();
	const worker = new Worker(q.name, async (job) => {
		if (release) released.push(await releaseSemanticWindow(job));
		return null;
	}, { connection: parseConnection(url) });
	worker.on("completed", (job) => done.add(job.id));
	const completed = async (jobId) => {
		for (let i = 0; i < 200 && !done.has(jobId); i++) await new Promise((resolve) => setTimeout(resolve, 25));
		assert.ok(done.has(jobId), `${jobId} completed`);
	};
	try {
		// The defect, pinned: a run that finished without releasing still holds its key, and swallows the answer.
		const first = await enqueueGitHubJob(q, delivery(3, "guid-ask-1"));
		await completed(first.jobId);
		const swallowed = await enqueueGitHubJob(q, delivery(3, "guid-reply-1"));
		assert.equal(swallowed.deduplicated, true, "bullmq keeps a ttl-mode key past completion");
		assert.equal(swallowed.survivingJobId, first.jobId);

		// The fix: a parked run releases its own key, and the answer within the window becomes a job.
		release = true;
		const parked = await enqueueGitHubJob(q, delivery(4, "guid-ask-2"));
		await completed(parked.jobId);
		assert.deepEqual(released, [true], "the job freed the key it held");
		const answer = await enqueueGitHubJob(q, delivery(4, "guid-reply-2"));
		assert.equal(answer.deduplicated, false, "the answer is not swallowed against the parked run");
		assert.ok(await q.getJob(answer.jobId), "and it made a job");
	} finally {
		await worker.close();
		await q.obliterate({ force: true }).catch(() => {});
		await q.close();
	}
});

// --- replica runs: two distinct ids on BOTH dedup layers (REQ-REPLICA-RUNS) ---

test("two replicas of one delivery get two jobIds and two dedup ids, and neither suppresses the other", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const seen = [];
	const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-rep", sender: { id: 42 } },
		replicas: 2,
	};

	await enqueueGitHubJob(fakeQueue, { ...base, replica: 1 });
	await enqueueGitHubJob(fakeQueue, { ...base, replica: 2 });

	// Layer one: BullMQ's `EXISTS jobId`. Identical ids would make the second enqueue vanish SILENTLY --
	// duplicate `queue.add` is ignored, not rejected -- so the whole feature would fail with no error.
	assert.deepEqual(seen.map((s) => s.opts.jobId), ["gh-guid-rep-r1", "gh-guid-rep-r2"]);
	// Layer two: the semantic window. Distinct jobIds alone are not enough -- `repo#7:flow` is identical for
	// both replicas, so within the 10-minute TTL the second would coalesce into the first regardless.
	assert.deepEqual(seen.map((s) => s.opts.deduplication.id), ["owner/repo#7:frontend-fix:r1", "owner/repo#7:frontend-fix:r2"]);
	assert.deepEqual(seen.map((s) => s.data.replica), [1, 2]);
	assert.deepEqual(seen.map((s) => s.data.replicas), [2, 2]);
	assert.equal("replica" in seen[0].data.trigger, false, "an execution knob must not leak into the descriptive trigger");
});

test("every forge suffixes BOTH dedup layers, and the pull-request separator rides the semantic key (#187)", async () => {
	// The github test above proves the mechanism; this proves it is not a github mechanism. Two things are
	// forge-specific and both are exercised here: the jobId PREFIX comes from the forge table, and the
	// semantic key's TARGET SEPARATOR does too -- `!` where a forge numbers merge/pull requests in their own
	// sequence, `#` where one sequence serves both. A replica suffix that landed before the separator, or a
	// forge whose prefix was forgotten, would still produce two distinct strings and pass a weaker test.
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	const cases = [
		{ kind: "gitlab", prefix: "gl-", target: { type: "issue", number: 7, title: "t", body: "b" }, key: "owner/repo#7:fix" },
		{ kind: "gitlab", prefix: "gl-", target: { type: "pull_request", number: 5, title: "t", body: "b" }, key: "owner/repo!5:fix" },
		{ kind: "forgejo", prefix: "fj-", target: { type: "pull_request", number: 5, title: "t", body: "b" }, key: "owner/repo#5:fix" },
		{ kind: "azure", prefix: "az-", target: { type: "pull_request", number: 5, title: "t", body: "b" }, key: "owner/repo!5:fix" },
	];

	for (const { kind, prefix, target, key } of cases) {
		const seen = [];
		const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
		const base = { repo: "owner/repo", projectId: 11, target, flow: "fix", trigger: { deliveryId: "d1", sender: { id: 42 } }, replicas: 2 };

		await enqueueForgeJob(fakeQueue, kind, { ...base, replica: 1 });
		await enqueueForgeJob(fakeQueue, kind, { ...base, replica: 2 });

		assert.deepEqual(seen.map((x) => x.opts.jobId), [`${prefix}d1-r1`, `${prefix}d1-r2`], `${kind} ${target.type} jobIds`);
		assert.deepEqual(seen.map((x) => x.opts.deduplication.id), [`${key}:r1`, `${key}:r2`], `${kind} ${target.type} dedup ids`);
		assert.deepEqual(seen.map((x) => x.data.replica), [1, 2], `${kind} ${target.type} replica indices`);
		assert.deepEqual(seen.map((x) => x.data.replicas), [2, 2], `${kind} ${target.type} set size`);
		assert.equal("replica" in seen[0].data.trigger, false, `${kind}: an execution knob must not leak into the trigger`);
	}
});

test("an unflagged forge job on every kind carries NO replica keys -- byte-identical to before the feature", async () => {
	// The other half of the guarantee, and the one a fanout bug breaks silently: spread `replica` in
	// unconditionally and every ordinary job on that forge changes shape, jobId and dedup id at once.
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	for (const kind of ["gitlab", "forgejo", "azure"]) {
		const seen = [];
		const fakeQueue = { add: (name, data, opts) => (seen.push({ data, opts }), { id: opts.jobId }) };
		await enqueueForgeJob(fakeQueue, kind, {
			repo: "owner/repo",
			target: { type: "issue", number: 7, title: "t", body: "b" },
			flow: "fix",
			trigger: { deliveryId: "d1", sender: { id: 42 } },
		});
		assert.equal("replica" in seen[0].data, false, `${kind} must emit no replica key`);
		assert.equal("replicas" in seen[0].data, false, `${kind} must emit no replicas key`);
		assert.equal(seen[0].opts.jobId.endsWith("-r1"), false, `${kind} jobId must not gain a suffix`);
		assert.equal(seen[0].opts.deduplication.id, "owner/repo#7:fix", `${kind} dedup id must be the pre-feature string`);
	}
});

test("a REDELIVERY of one replica still coalesces -- the window dedups re-deliveries, never the replicas", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const seen = [];
	const fakeQueue = { add: (name, data, opts) => (seen.push(opts), { id: opts.jobId }) };
	const job = {
		repo: "owner/repo",
		target: { type: "issue", number: 7 },
		flow: "fix",
		trigger: { deliveryId: "guid-x" },
		replica: 2,
		replicas: 2,
	};
	await enqueueGitHubJob(fakeQueue, job);
	await enqueueGitHubJob(fakeQueue, job);
	assert.equal(seen[0].jobId, seen[1].jobId, "the same delivery, same replica, resolves the same id -- BullMQ rejects the second");
	assert.equal(seen[0].deduplication.id, seen[1].deduplication.id);
});

test("an unflagged job's data keys and dedup id are byte-identical to before the feature", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { data, opts }), { id: opts.jobId }) };
	await enqueueGitHubJob(fakeQueue, {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "frontend-fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-plain", sender: { id: 42 } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	});
	assert.deepEqual(Object.keys(captured.data), ["kind", "repo", "target", "flow", "trigger", "provider", "model", "maxTurns"]);
	assert.equal(captured.opts.jobId, "gh-guid-plain", "no -r suffix on a job that carries no replica");
	assert.equal(captured.opts.deduplication.id, "owner/repo#7:frontend-fix", "no :r suffix either");
});

test("secrets and secretsProfile ride a forge job's data, and an unflagged job's keys are unchanged (#225)", async () => {
	// The Object.keys pins above are the byte-identity guarantee; this is its other half. Conditional
	// spreads mean an unflagged job grows neither key, so those deepEquals stay valid untouched.
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const cap = (q) => ({ add: (name, data, opts) => ((q.got = { name, data, opts }), { id: opts.jobId }) });
	const trigger = { event: "issues", action: "labeled", deliveryId: "guid-secrets", sender: { id: 42 } };
	const target = { type: "issue", number: 7, title: "T", body: "B" };

	const armed = {};
	await enqueueGitHubJob(cap(armed), { repo: "owner/repo", target, flow: "deploy", trigger, secrets: { STRIPE_KEY: "op://ci/stripe/api-key" }, secretsProfile: "prod" });
	assert.deepEqual(armed.got.data.secrets, { STRIPE_KEY: "op://ci/stripe/api-key" });
	assert.equal(armed.got.data.secretsProfile, "prod");
	// A REFERENCE reached the queue, never a value. Job data is durable in Redis, so a resolved credential
	// here would outlive by days the container it was scoped to -- which is why the worker resolves at job
	// start and the receiver, which holds no manager credential at all, never can.
	assert.equal(armed.got.data.secrets.STRIPE_KEY.startsWith("op://"), true);

	const plain = {};
	await enqueueGitHubJob(cap(plain), { repo: "owner/repo", target, flow: "deploy", trigger });
	assert.equal("secrets" in plain.got.data, false);
	assert.equal("secretsProfile" in plain.got.data, false);
});

test("waitFor rides a forge job's data at JOB level, and never inside `trigger` (#230)", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	const cap = (q) => ({ add: (name, data, opts) => ((q.got = { name, data, opts }), { id: opts.jobId }) });
	const trigger = { event: "issues", action: "labeled", deliveryId: "guid-wait", sender: { id: 42 } };
	const target = { type: "issue", number: 7, title: "T", body: "B" };
	const waitFor = [{ after: "2026-09-01T09:00:00Z" }, { profile: "jira" }];

	const armed = {};
	await enqueueGitHubJob(cap(armed), { repo: "owner/repo", target, flow: "deploy", trigger, waitFor });
	assert.deepEqual(armed.got.data.waitFor, waitFor);
	// The placement is a correctness requirement, not a convention: `trigger` is copied VERBATIM into the
	// container's /job/event.json, so a `trigger.waitFor` would hand the agent the operator's own gate.
	assert.equal("waitFor" in armed.got.data.trigger, false);

	// The dedup options are DELIBERATELY untouched by a wait. Widening that window was the obvious move and
	// it is wrong twice: the key carries no trigger identity (so it would suppress an unflagged sibling on
	// the same target and flow) and it outlives completion (so it would go on suppressing after this job
	// finished). Coalescing a held target belongs to the worker's own keyspace instead.
	const plainOpts = {};
	await enqueueGitHubJob(cap(plainOpts), { repo: "owner/repo", target, flow: "deploy", trigger });
	assert.deepEqual(armed.got.opts.deduplication, plainOpts.got.opts.deduplication, "a waiting job's dedup id and ttl are the same ones an unflagged job gets");
	assert.equal(armed.got.opts.attempts, plainOpts.got.opts.attempts);

	assert.equal("waitFor" in plainOpts.got.data, false, "and an unflagged job grows no key");
});

test("queue.mjs stays a pure function of its arguments -- no env read, no config import (#230)", async () => {
	// The wait bounds are config, and the temptation was to reach for one here (a dedup ttl derived from
	// PI_WAIT_MAX_MS). This module has never read `process.env` or imported `config.mjs`, and a NaN arriving
	// from such a read would silently change the dedup branch bullmq takes for EVERY job, flagged or not.
	const { readFileSync } = await import("node:fs");
	const src = readFileSync(new URL("../src/queue.mjs", import.meta.url), "utf8");
	assert.equal(/process\.env/.test(src), false, "queue.mjs must not read the environment");
	assert.equal(/from "\.\/config\.mjs"/.test(src), false, "queue.mjs must not import config.mjs");
});

test("a local (cron) job may carry secrets too -- unlike replicas, which a local job is refused (#225)", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	await enqueueLocalJob(fakeQueue, { folder: "/srv/site", flow: "deploy", task: "ship", secrets: { DEPLOY_KEY: "op://ci/deploy/key" }, secretsProfile: "prod" });
	assert.deepEqual(captured.data.secrets, { DEPLOY_KEY: "op://ci/deploy/key" });
	assert.equal(captured.data.secretsProfile, "prod");
});

test("excludeTools rides local and forge job data only when supplied, and never moves a dedup key (#291)", async () => {
	const { enqueueLocalJob, enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const localBase = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };
	await enqueueLocalJob(fakeQueue, { ...localBase, excludeTools: ["bash"] });
	assert.deepEqual(captured.data.excludeTools, ["bash"]);
	const flaggedLocalId = captured.opts.jobId;
	await enqueueLocalJob(fakeQueue, localBase);
	assert.equal("excludeTools" in captured.data, false, "an unflagged job's data keeps exactly the keys it has today");
	// The exclusion is NOT identity: chainedJobId's own rule, applied here -- a triggers.json edit must
	// coalesce against the unflagged twin, never fan out a duplicate paid job.
	assert.equal(captured.opts.jobId, flaggedLocalId);

	const forgeBase = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-xt", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};
	await enqueueGitHubJob(fakeQueue, { ...forgeBase, excludeTools: ["bash", "edit"] });
	assert.deepEqual(captured.data.excludeTools, ["bash", "edit"]);
	const dedupFlagged = captured.opts.deduplication.id;
	await enqueueGitHubJob(fakeQueue, forgeBase);
	assert.equal("excludeTools" in captured.data, false);
	assert.equal(captured.opts.deduplication.id, dedupFlagged, "the semantic window coalesces flagged and unflagged alike");
});

test("models and maxCostUsd ride local and forge job data, as written, only when supplied, and never move a forge dedup key (#502, #501, #544)", async () => {
	const { enqueueLocalJob, enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };

	const localBase = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };
	await enqueueLocalJob(fakeQueue, { ...localBase, models: ["anthropic/m"], maxCostUsd: 0.25 });
	assert.deepEqual(captured.data.models, ["anthropic/m"]);
	assert.equal(captured.data.maxCostUsd, 0.25, "the outbox child's inherited cap reaches its data");
	const flaggedLocalId = captured.opts.jobId;
	await enqueueLocalJob(fakeQueue, localBase);
	assert.equal("models" in captured.data, false, "an unflagged job's data keeps exactly the keys it has today");
	assert.equal("maxCostUsd" in captured.data, false);
	// Issue #544 reversed this for the minute-windowed local id: the model fields are part of a local run's identity,
	// so a run with a list is not a duplicate of the same run without one. The forge dedup below is unchanged.
	assert.notEqual(captured.opts.jobId, flaggedLocalId, "the list is part of a local job's identity");

	const forgeBase = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-md", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
	};
	await enqueueGitHubJob(fakeQueue, { ...forgeBase, models: ["openai/gpt-x"], maxCostUsd: "2.50" });
	assert.deepEqual(captured.data.models, ["openai/gpt-x"]);
	assert.equal(captured.data.maxCostUsd, "2.50", "a trigger's cap rides forge job data as written (#501)");
	assert.equal("models" in captured.data.trigger, false, "an execution knob never rides /job/event.json");
	assert.equal("maxCostUsd" in captured.data.trigger, false);
	const dedupFlagged = captured.opts.deduplication.id;
	await enqueueGitHubJob(fakeQueue, forgeBase);
	assert.equal("models" in captured.data, false);
	assert.equal("maxCostUsd" in captured.data, false);
	assert.equal(captured.opts.deduplication.id, dedupFlagged);
});

// --- pi-dispatch run --trigger (issue #505) ---

test("manualTriggerJobId is manual:<id>:<millis floored to the minute>, three parts on ':' as BullMQ requires (#505)", async () => {
	const { manualTriggerJobId } = await import("../src/job-id.mjs");
	const at = (iso) => manualTriggerJobId({ triggerId: "pm-weekly", now: new Date(iso) });
	const minute = Date.parse("2026-10-05T06:00:00Z");
	assert.equal(at("2026-10-05T06:00:00.000Z"), `manual:pm-weekly:${minute}`);
	assert.equal(at("2026-10-05T06:00:59.999Z"), `manual:pm-weekly:${minute}`, "the same minute is the same id, so the queue keeps the first");
	assert.equal(at("2026-10-05T06:01:00.000Z"), `manual:pm-weekly:${minute + 60_000}`, "a later minute is a new run");
	assert.equal(at("2026-10-05T06:00:31Z").split(":").length, 3);
	assert.throws(() => manualTriggerJobId({ triggerId: "a:b", now: new Date() }), TypeError);
	assert.throws(() => manualTriggerJobId({ triggerId: "", now: new Date() }), TypeError);
});

test("enqueueTriggerRunReporting passes the schedule's data and options through whole, with only the nonce added (#505)", async () => {
	const { enqueueTriggerRunReporting } = await import("../src/queue.mjs");
	const schedule = {
		schedulerId: "pm-weekly",
		name: "local",
		pattern: "0 6 * * 1",
		data: { kind: "local", folder: "/srv/pm", flow: "pm", task: "plan", provider: "ollama", model: "qwen", maxTurns: 8, github: true, packages: false, image: "img:1", models: ["ollama/qwen"], secrets: { T: "ref" }, resume: false, portfolio: true, trigger: { id: "pm-weekly", pattern: "0 6 * * 1" } },
		opts: { removeOnComplete: { age: 24 * 3600 }, removeOnFail: { age: 7 * 24 * 3600 } },
	};
	const q = dedupFakeQueue();
	const added = [];
	const add = q.add;
	q.add = async (name, data, opts) => (added.push({ name, data, opts }), add(name, data, opts));
	const now = new Date("2026-10-05T06:00:31Z");
	const r = await enqueueTriggerRunReporting(q, schedule, { now });
	const id = `manual:pm-weekly:${Date.parse("2026-10-05T06:00:00Z")}`;
	assert.deepEqual(r, { id, existing: null });
	const { enqueueNonce, ...data } = added[0].data;
	assert.equal(typeof enqueueNonce, "string");
	assert.deepEqual(data, schedule.data, "every field of the schedule, the job-level portfolio flag and trigger included");
	assert.equal(added[0].name, "local");
	assert.deepEqual(added[0].opts, { ...schedule.opts, jobId: id }, "not retried, as a scheduled tick is not: no attempts, no backoff");
	assert.equal("portfolio" in added[0].data.trigger, false, "the flag stays out of the object copied into event.json");

	// A second call inside the same minute is swallowed by the dedup and says so.
	const again = await enqueueTriggerRunReporting(q, schedule, { now: new Date("2026-10-05T06:00:59Z") });
	assert.equal(again.id, id);
	assert.deepEqual(again.existing, { queuedAt: 1000, state: "completed" });
});

test("progress and statusComment ride forge job data only when armed, and never move a dedup key (issue #644)", async () => {
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-pg", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};
	for (const kind of ["github", "gitlab", "forgejo", "azure"]) {
		await enqueueForgeJob(fakeQueue, kind, { ...base, progress: true, statusComment: true });
		assert.equal(captured.data.progress, true, kind);
		assert.equal(captured.data.statusComment, true, kind);
		assert.equal("progress" in captured.data.trigger, false, "an execution knob, never in /job/event.json");
		assert.equal("statusComment" in captured.data.trigger, false);
		const dedup = captured.opts.deduplication.id;
		for (const value of [undefined, false, "true"]) {
			await enqueueForgeJob(fakeQueue, kind, { ...base, progress: value, statusComment: value });
			assert.equal("progress" in captured.data, false, `${kind} ${value}`);
			assert.equal("statusComment" in captured.data, false, `${kind} ${value}`);
			assert.equal(captured.opts.deduplication.id, dedup);
		}
	}
});

test("recover rides forge job data only when armed, never in event.json's trigger, and never moves a dedup key (issue #645)", async () => {
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-rc", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};
	for (const kind of ["github", "gitlab", "forgejo", "azure"]) {
		await enqueueForgeJob(fakeQueue, kind, { ...base, recover: true });
		assert.equal(captured.data.recover, true, kind);
		assert.equal("recover" in captured.data.trigger, false, "an execution knob, never in /job/event.json");
		const dedup = captured.opts.deduplication.id;
		const id = captured.opts.jobId;
		for (const value of [undefined, false, "true"]) {
			await enqueueForgeJob(fakeQueue, kind, { ...base, recover: value });
			assert.equal("recover" in captured.data, false, `${kind} ${value}`);
			assert.equal(captured.opts.deduplication.id, dedup);
			assert.equal(captured.opts.jobId, id);
		}
	}
});

test("recover rides local job data only when armed, and never moves the minute-windowed id (issue #645)", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const fields = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };
	const plainId = await enqueueLocalJob(fakeQueue, fields);
	assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS);
	assert.equal(await enqueueLocalJob(fakeQueue, { ...fields, recover: true }), plainId);
	assert.equal(captured.data.recover, true);
	for (const value of [false, "true", 1]) {
		await enqueueLocalJob(fakeQueue, { ...fields, recover: value });
		assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS, String(value));
	}
});

test("steer rides forge job data only when armed, never in event.json's trigger, and never moves a dedup key (issue #646)", async () => {
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-st", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
	};
	for (const kind of ["github", "gitlab", "forgejo", "azure"]) {
		await enqueueForgeJob(fakeQueue, kind, { ...base, steer: true });
		assert.equal(captured.data.steer, true, kind);
		assert.equal("steer" in captured.data.trigger, false, "an execution knob, never in /job/event.json");
		const dedup = captured.opts.deduplication.id;
		const id = captured.opts.jobId;
		for (const value of [undefined, false, "true"]) {
			await enqueueForgeJob(fakeQueue, kind, { ...base, steer: value });
			assert.equal("steer" in captured.data, false, `${kind} ${value}`);
			assert.equal(captured.opts.deduplication.id, dedup);
			assert.equal(captured.opts.jobId, id);
		}
	}
});

test("steer rides local job data only when armed, and never moves the minute-windowed id (issue #646)", async () => {
	const { enqueueLocalJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const fields = { folder: "/proj", flow: "tidy", task: "t", provider: "anthropic", model: "m", maxTurns: 5, now: new Date("2026-07-16T12:00:00Z") };
	const plainId = await enqueueLocalJob(fakeQueue, fields);
	assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS);
	assert.equal(await enqueueLocalJob(fakeQueue, { ...fields, steer: true }), plainId);
	assert.equal(captured.data.steer, true);
	for (const value of [false, "true", 1]) {
		await enqueueLocalJob(fakeQueue, { ...fields, steer: value });
		assert.deepEqual(Object.keys(captured.data), NON_CHAINED_KEYS, String(value));
	}
});

test("awaitInput rides forge job data only when armed, and never moves a dedup key (issue #625)", async () => {
	const { enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const fakeQueue = { add: (name, data, opts) => ((captured = { name, data, opts }), { id: opts.jobId }) };
	const base = {
		repo: "owner/repo",
		target: { type: "issue", number: 7, title: "t", body: "b" },
		flow: "fix",
		trigger: { event: "issues", action: "labeled", deliveryId: "guid-ai", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } },
		provider: "anthropic",
		model: "m",
		maxTurns: 5,
		resume: true,
	};
	await enqueueGitHubJob(fakeQueue, { ...base, awaitInput: true });
	assert.equal(captured.data.awaitInput, true);
	assert.equal("awaitInput" in captured.data.trigger, false, "an execution knob, never in /job/event.json");
	const dedup = captured.opts.deduplication.id;
	for (const awaitInput of [undefined, false]) {
		await enqueueGitHubJob(fakeQueue, { ...base, awaitInput });
		assert.equal("awaitInput" in captured.data, false);
		assert.equal(captured.opts.deduplication.id, dedup);
	}
});

test("reviewed fallback lists ride local and forge jobs and distinguish local identities (#716)", async () => {
	const { enqueueLocalJob, enqueueGitHubJob } = await import("../src/queue.mjs");
	let captured;
	const queue = { add: (name, data, opts) => ((captured = { data, opts }), { id: opts.jobId }) };
	const fallbackModels = ["anthropic/claude-x", "openai/gpt-x"];
	const base = { folder: "/proj", flow: "tidy", now: new Date("2026-07-16T12:00:00Z") };
	await enqueueLocalJob(queue, { ...base, fallbackModels });
	assert.deepEqual(captured.data.fallbackModels, fallbackModels);
	const first = captured.opts.jobId;
	await enqueueLocalJob(queue, { ...base, fallbackModels: [...fallbackModels].reverse() });
	assert.notEqual(captured.opts.jobId, first);
	await enqueueLocalJob(queue, base);
	assert.notEqual(captured.opts.jobId, first);
	assert.equal("fallbackModels" in captured.data, false);
	const forge = { repo: "owner/repo", target: { type: "issue", number: 7 }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "fallback-test", sender: { id: 42 }, matched: { index: 0, type: "label", label: "bug" } } };
	await enqueueGitHubJob(queue, { ...forge, fallbackModels });
	assert.deepEqual(captured.data.fallbackModels, fallbackModels);
	assert.equal("fallbackModels" in captured.data.trigger, false);
	const dedup = captured.opts.deduplication.id;
	await enqueueGitHubJob(queue, forge);
	assert.equal(captured.opts.deduplication.id, dedup);
	assert.equal("fallbackModels" in captured.data, false);
});

test("a queue closed with a connect in flight does not end the process when that connect then fails", { timeout: 8000 }, async () => {
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	let attempts = 0;
	let inSecond;
	const second = new Promise((resolve) => (inSecond = resolve));
	let failSecond;
	const judge = () => {
		attempts += 1;
		if (attempts === 1) return Promise.reject(new Error("the first attempt failed"));
		inSecond();
		return new Promise((_resolve, reject) => (failSecond = reject));
	};
	const q = makeQueue(parseConnection("redis://127.0.0.1:1", { failFast: true, context: {}, judge }), { name: "qtest-closed-mid-connect" });
	q.removeAllListeners("error");
	q.on("error", () => {});
	const unhandled = [];
	const note = (err) => unhandled.push(err);
	process.on("unhandledRejection", note);
	try {
		await second;
		await q.close();
		failSecond(new Error("the connect in flight failed"));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.deepEqual(unhandled, []);
	} finally {
		process.off("unhandledRejection", note);
	}
});

test("the silence is for a closed queue's error alone: a live queue hears its connection's errors, and other events pass", { timeout: 8000 }, async () => {
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const q = makeQueue(parseConnection("redis://127.0.0.1:1", { failFast: true, context: {}, judge: async () => { throw new Error("refused"); } }), { name: "qtest-live-hears" });
	q.removeAllListeners("error");
	const heard = [];
	q.on("error", (err) => heard.push(err.message));
	try {
		q.connection.emit("error", new Error("a live queue's fault"));
		assert.ok(heard.includes("a live queue's fault"));
		q.connection.removeAllListeners("error");
		let passed = false;
		q.connection.on("an-event", () => { passed = true; });
		q.connection.emit("an-event");
		assert.equal(passed, true);
		assert.equal(q.connection.emit("error", new Error("nobody listens")), false, "and with nobody listening it does not throw");
	} finally {
		await q.close().catch(() => {});
	}
});

test("a queue that gives up says a repeated error once a minute, and one that rides a restart out says each", { timeout: 8000 }, async () => {
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const written = [];
	const write = process.stderr.write;
	process.stderr.write = (line, ...rest) => {
		if (String(line).includes("the quiet test's fault")) {
			written.push(String(line));
			return true;
		}
		return write.call(process.stderr, line, ...rest);
	};
	const judge = async () => { throw new Error("refused"); };
	const quiet = makeQueue(parseConnection("redis://127.0.0.1:1", { failFast: true, context: {}, judge }), { name: "qtest-gives-up" });
	const loud = makeQueue(parseConnection("redis://127.0.0.1:1", { context: {}, judge }), { name: "qtest-rides-out" });
	try {
		for (const queue of [quiet, loud, quiet, loud]) queue.emit("error", new Error("the quiet test's fault"));
		assert.equal(written.filter((line) => line.includes("qtest-gives-up")).length, 1);
		assert.equal(written.filter((line) => line.includes("qtest-rides-out")).length, 2);
	} finally {
		process.stderr.write = write;
		await quiet.close().catch(() => {});
		await loud.close().catch(() => {});
	}
});
