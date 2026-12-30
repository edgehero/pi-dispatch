import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFERRED_START_INVALID_COMMENT, deferredStartWakeData } from "../src/deferred-start.mjs";
import { DATED_JOINED_ACTIVE_MAX, DEFERRED_START_REASONS, deferredLeaseKey, liveUndatedJob } from "../src/deferred-gate.mjs";
import { hostBudgetSettings, makeHostBudget } from "../src/host-budget.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { datedLeaseKey, itemIndexKey, jobKey, makeWaitState, startNowKey, startNowValue } from "../src/wait-state.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";

// index.mjs imports bullmq; skip below the node floor / without deps, hard-fail in CI (mirrors wait-gate).
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`deferred-start gate tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const NOW = Date.UTC(2026, 10, 28, 12, 0); // 2026-11-28 12:00 UTC
const DAY = 24 * 3600 * 1000;
const DEC1 = Date.UTC(2026, 11, 1);
const iso = (ms) => new Date(ms).toISOString();

/** The hash, set and string ops wait state uses, plus PTTL and HDEL for the dated keys. */
function fakeRedis() {
	const store = new Map();
	const hashes = new Map();
	const sets = new Map();
	const ttls = new Map();
	const r = { store, hashes, sets, ttls, incrCalls: 0 };
	r.incr = async () => (r.incrCalls++, 1);
	r.decr = async () => 0;
	r.expire = async () => {};
	r.pexpire = async (k, ms) => (ttls.set(k, ms), 1);
	r.pttl = async (k) => (ttls.has(k) ? ttls.get(k) : -1);
	r.hsetnx = async (k, f, v) => {
		const h = hashes.get(k) ?? new Map();
		hashes.set(k, h);
		if (h.has(f)) return 0;
		h.set(f, v);
		return 1;
	};
	r.hset = async (k, ...kv) => {
		const h = hashes.get(k) ?? new Map();
		hashes.set(k, h);
		for (let i = 0; i < kv.length; i += 2) h.set(kv[i], kv[i + 1]);
		return 1;
	};
	r.hget = async (k, f) => hashes.get(k)?.get(f) ?? null;
	r.hgetall = async (k) => Object.fromEntries(hashes.get(k) ?? []);
	r.hdel = async (k, f) => (hashes.get(k)?.delete(f), 1);
	r.hincrby = async (k, f, by) => {
		const h = hashes.get(k) ?? new Map();
		hashes.set(k, h);
		const next = (Number(h.get(f)) || 0) + by;
		h.set(f, String(next));
		return next;
	};
	r.sadd = async (k, v) => (sets.set(k, (sets.get(k) ?? new Set()).add(v)), 1);
	r.srem = async (k, v) => (sets.get(k)?.delete(v), 1);
	r.del = async (k) => (store.delete(k), hashes.delete(k), 1);
	r.get = async (k) => store.get(k) ?? null;
	r.set = async (k, v, ...opts) => {
		if (opts.includes("NX") && store.has(k)) return null;
		store.set(k, v);
		return "OK";
	};
	return withDeferRecords(r);
}

/** A BullMQ-shaped job recording where it was deferred to, and what its data was updated to. */
function spyJob(data, { id = "gh-1", deduplicationId = "acme/web#7:fix", timestamp = NOW - 3600_000, queueName = "pi-jobs" } = {}) {
	const moves = [];
	const updates = [];
	const job = { id, attemptsMade: 0, name: data.kind, data, deduplicationId, timestamp, queueName, moveToDelayed: async (ts, tok) => moves.push({ ts, tok }), updateData: async (d) => updates.push(d) };
	return { job, moves, updates };
}

function harness({ redis = fakeRedis(), deps = {}, deferredStartMaxMs, now = () => NOW, options = {} } = {}) {
	const seen = { containerCalls: 0, records: [], logs: [], comments: [], promoted: [], reads: 0, prepared: [] };
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		now,
		recordRun: (r) => seen.records.push(r),
		timeoutMs: 100000,
		waitState: makeWaitState({ redis, now }),
		...(deferredStartMaxMs ? { deferredStartMaxMs } : {}),
		...options,
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async (job) => (seen.prepared.push(structuredClone(job)), { workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async () => (seen.containerCalls++, { code: 0, aborted: false, turns: 3 }),
			cleanup: async () => {},
			comment: async (_j, text) => seen.comments.push(text),
			log: (e, f) => seen.logs.push({ e, f }),
			isJobLive: async () => true,
			promoteHeld: async (entry) => (seen.promoted.push(entry), "promoted"),
			...deps,
		},
	});
	return { processor, seen, redis };
}

const DATE_LABEL = "pi:after:2026-12-01";
const labelJob = (deferredStart, extra = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7, title: "old title", body: "old body" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "d", sender: { id: 1 }, matched: { index: 0, type: "label", label: "pi-fix" } }, ...(deferredStart !== undefined && { deferredStart }), ...extra });
const dated = (at = DEC1, label = DATE_LABEL) => ({ at, source: "label", label });
const run = (processor, job) => processor(job, "the-token", new AbortController().signal);
const isDelayed = (e) => e?.name === "DelayedError";

test("a date in the past when the request came runs now, with no read and no hold", { skip }, async () => {
	const { job, moves } = spyJob(labelJob(dated(NOW - 7 * DAY)));
	const { processor, seen } = harness({ deps: { readItem: async () => (seen.reads++, { labels: [] }) } });
	const result = await run(processor, job);
	assert.equal(result.outcome, "completed");
	assert.equal(moves.length, 0);
	assert.equal(seen.reads, 0, "the delivery is the item as it is now");
	assert.equal(seen.containerCalls, 1);
});

test("an invalid date is refused with the grammar comment, as a policy outcome that spent nothing", { skip }, async () => {
	for (const deferredStart of [{ invalid: true, source: "label" }, { invalid: true, source: "comment" }, { at: "2026-12-01", source: "label" }]) {
		const { job, moves } = spyJob(labelJob(deferredStart));
		const { processor, seen, redis } = harness();
		const result = await run(processor, job);
		assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "deferred-start-invalid", false], JSON.stringify(deferredStart));
		assert.deepEqual(seen.comments, [DEFERRED_START_INVALID_COMMENT]);
		assert.equal(seen.records.at(-1).result.reason, "deferred-start-invalid");
		assert.equal(moves.length, 0);
		assert.equal(seen.containerCalls, 0);
		assert.equal(redis.incrCalls, 0);
	}
});

test("issue #1737: a dated hold says the queue its job is on, empty for the shared one", { skip }, async () => {
	for (const [queueName, held] of [["pi-jobs@mini-1", "pi-jobs@mini-1"], ["pi-jobs", ""]]) {
		const { job } = spyJob(labelJob(dated()), { queueName });
		const { processor, redis } = harness();
		await assert.rejects(run(processor, job), isDelayed);
		assert.equal((redis.hashes.get(jobKey("gh-1")) ?? new Map()).get("leaseQueue"), held);
	}
});

test("a date beyond the horizon is refused at first pickup, with a comment naming the days; the horizon is its own variable", { skip }, async () => {
	const { job } = spyJob(labelJob(dated(NOW + 61 * DAY)));
	const { processor, seen } = harness();
	const result = await run(processor, job);
	assert.equal(result.reason, "deferred-start-beyond-max");
	assert.match(seen.comments[0], /more than 60 days from now/);
	assert.equal(seen.containerCalls, 0);

	const short = spyJob(labelJob(dated(NOW + 3 * DAY)));
	const h = harness({ deferredStartMaxMs: () => 2 * DAY });
	assert.equal((await run(h.processor, short.job)).reason, "deferred-start-beyond-max");
	assert.match(h.seen.comments[0], /more than 2 days/);
});

test("a future date holds to the EXACT instant: a hold record with its source, an index entry, the deferred-start reason", { skip }, async () => {
	const { job, moves } = spyJob(labelJob(dated()));
	const { processor, seen, redis } = harness();
	await assert.rejects(() => run(processor, job), isDelayed);
	assert.equal(moves.length, 1);
	assert.equal(moves[0].ts, DEC1);
	assert.equal(seen.records.length, 0, "a hold is not a run");
	assert.equal(seen.containerCalls, 0);
	assert.equal(redis.incrCalls, 0);
	const hold = Object.fromEntries(redis.hashes.get(jobKey("gh-1")));
	assert.equal(hold.after, String(DEC1));
	assert.equal(hold.source, "label");
	assert.equal(hold.dateLabel, DATE_LABEL);
	assert.equal(redis.store.get(datedLeaseKey("acme/web#7:fix#0")), `${DEC1} pi-jobs gh-1`);
	assert.deepEqual(Object.fromEntries(redis.hashes.get(itemIndexKey("acme/web#7"))), { "gh-1": "pi-jobs acme/web#7:fix#0" });
	assert.equal(deferRecordOf(redis, "gh-1").why, "deferred-start");
	assert.equal(deferRecordOf(redis, "gh-1").until, DEC1);
});

test("the later of the trigger's own `after` and the date wins, either way round", { skip }, async () => {
	for (const [after, at, expected] of [[DEC1 + DAY, DEC1, DEC1 + DAY], [DEC1, DEC1 + DAY, DEC1 + DAY]]) {
		const { job, moves } = spyJob(labelJob(dated(at), { waitFor: [{ after: iso(after) }] }));
		const { processor } = harness();
		await assert.rejects(() => run(processor, job), isDelayed);
		assert.equal(moves[0].ts, expected, `after ${iso(after)}, date ${iso(at)}`);
	}
});

test("one hold per item and flow: the same date ends a newcomer as a duplicate, silently; replicas each hold", { skip }, async () => {
	const redis = fakeRedis();
	const first = spyJob(labelJob(dated()), { id: "gh-1", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	const { processor, seen } = harness({ redis });
	await assert.rejects(() => run(processor, first.job), isDelayed);
	const second = spyJob(labelJob(dated()), { id: "gh-2", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	const result = await run(processor, second.job);
	assert.deepEqual([result.outcome, result.reason], ["policy", "deferred-start-duplicate"]);
	assert.deepEqual(seen.comments, [], "a re-fired label is not news");
	assert.equal(redis.store.get(datedLeaseKey("acme/web#7:fix#0")), `${DEC1} pi-jobs gh-1`, "the first keeps its hold");
	for (const r of [1, 2]) {
		const replica = spyJob(labelJob(dated(), { replica: r, replicas: 2 }), { id: `gh-r${r}`, deduplicationId: `acme/web#7:fix:after:${DEC1}:r${r}` });
		await assert.rejects(() => run(processor, replica.job), isDelayed, `replica ${r} holds`);
	}
	assert.equal(redis.store.get(datedLeaseKey("acme/web#7:fix:r2#0")), `${DEC1} pi-jobs gh-r2`);
});

test("a new date takes the lease and wakes the old holder, which then ends replaced without reading the item", { skip }, async () => {
	const redis = fakeRedis();
	const { processor, seen } = harness({ redis, deps: { readItem: async () => (seen.reads++, { labels: ["pi-fix", DATE_LABEL] }) } });
	const old = spyJob(labelJob(dated(DEC1)), { id: "gh-old", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	await assert.rejects(() => run(processor, old.job), isDelayed);
	const moved = spyJob(labelJob(dated(DEC1 + 2 * DAY, "pi:after:2026-12-03")), { id: "gh-new", deduplicationId: `acme/web#7:fix:after:${DEC1 + 2 * DAY}`, queueName: "pi-jobs" });
	await assert.rejects(() => run(processor, moved.job), isDelayed);
	assert.deepEqual(seen.promoted, [{ jobId: "gh-old", queueName: "pi-jobs" }], "the old holder is woken on its own queue");
	// The old holder, promoted: its hold record is still there, so this pickup is a wake.
	const result = await run(processor, old.job);
	assert.deepEqual([result.outcome, result.reason], ["policy", "deferred-start-replaced"]);
	assert.equal(seen.reads, 0);
	assert.deepEqual(seen.comments, []);
	assert.equal(redis.store.get(datedLeaseKey("acme/web#7:fix#0")), `${DEC1 + 2 * DAY} pi-jobs gh-new`);
});

test("an undated label job while a dated hold waits ends pending, wakes the hold, and posts nothing", { skip }, async () => {
	const redis = fakeRedis();
	const { processor, seen } = harness({ redis });
	const held = spyJob(labelJob(dated()), { id: "gh-held", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	await assert.rejects(() => run(processor, held.job), isDelayed);
	const refired = spyJob(labelJob(undefined), { id: "gh-refire", deduplicationId: "acme/web#7:fix" });
	const result = await run(processor, refired.job);
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "deferred-start-pending", false]);
	assert.deepEqual(seen.promoted, [{ jobId: "gh-held", queueName: "pi-jobs" }]);
	assert.equal(redis.hashes.get(jobKey("gh-held"))?.has("wakeAt"), true, "marked woken, so its early pickup reads the item");
	assert.deepEqual(seen.comments, []);
	assert.equal(seen.containerCalls, 0);
	// Another flow on the same item is not held by it, and a comment job is its own request.
	assert.equal((await run(processor, spyJob(labelJob(undefined, { flow: "deploy" }), { id: "gh-other", deduplicationId: "acme/web#7:deploy" }).job)).outcome, "completed");
	assert.equal((await run(processor, spyJob(labelJob(undefined, { trigger: { deliveryId: "c", sender: { id: 1 }, matched: { index: 1, type: "comment", phrase: "/pi" } } }), { id: "gh-comment", deduplicationId: "acme/web#7:fix" }).job)).outcome, "completed");
});

/** A held job woken at its date, with the item's fresh labels `labels`, or a read that throws `error`. */
async function wokenAt({ labels = ["pi-fix", DATE_LABEL], error = null, at = DEC1 + 1000, deferredStart = dated(), data = {}, deps = {}, redis = fakeRedis(), id = "gh-1", woken = false } = {}) {
	const read = { count: 0 };
	const seed = harness({ redis });
	const job = spyJob(labelJob(deferredStart, data), { id, deduplicationId: `acme/web#7:fix:after:${deferredStart.at ?? "x"}` });
	await assert.rejects(() => run(seed.processor, job.job), isDelayed);
	job.moves.length = 0;
	// A wake notice, a re-fired job label or a newer date marks the hold before it promotes it (`noteWake`).
	if (woken) await makeWaitState({ redis, now: () => at }).noteWake(id);
	const later = harness({ redis, now: () => at, deps: { readItem: async () => { read.count++; if (error) throw error; return { labels, title: "fresh title", body: "fresh body" }; }, ...deps } });
	let result;
	let thrown = null;
	try {
		result = await run(later.processor, job.job);
	} catch (e) {
		thrown = e;
	}
	return { result, thrown, seen: later.seen, read, job, redis };
}

test("at its date the job reads the item once and starts against its fresh title and body; a pull request's head is dropped", { skip }, async () => {
	const { result, seen, read, job, redis } = await wokenAt({ data: { target: { type: "pull_request", number: 7, title: "old", body: "old", head: { ref: "f", sha: "a".repeat(40) }, base: { ref: "main" } } } });
	assert.equal(result.outcome, "completed");
	assert.equal(read.count, 1);
	assert.deepEqual(seen.prepared[0].target, { type: "pull_request", number: 7, title: "fresh title", body: "fresh body" }, "what prepare writes into event.json");
	assert.equal(job.updates.length, 1, "the read is kept on the job, so a later deferral does not read again");
	assert.equal(job.updates[0].deferredStart.read, DEC1 + 1000);
	assert.equal(redis.store.has(datedLeaseKey("acme/web#7:fix#0")), false, "the lease is given back");
	assert.equal(redis.hashes.get(itemIndexKey("acme/web#7"))?.has("gh-1") ?? false, false, "and the index entry");
});

test("the fresh read ends the request when its job label or its date label is gone, silently", { skip }, async () => {
	const gone = await wokenAt({ labels: [DATE_LABEL] });
	assert.deepEqual([gone.result.outcome, gone.result.reason], ["policy", "deferred-start-label-removed"]);
	const cancelled = await wokenAt({ labels: ["pi-fix"] });
	assert.deepEqual([cancelled.result.outcome, cancelled.result.reason], ["policy", "deferred-start-cancelled"]);
	for (const { seen } of [gone, cancelled]) {
		assert.deepEqual(seen.comments, []);
		assert.equal(seen.containerCalls, 0);
	}
});

test("a date moved later holds again until it; an early wake with the date unchanged holds again, never runs", { skip }, async () => {
	const moved = await wokenAt({ labels: ["pi-fix", "pi:after:2026-12-05"] });
	assert.ok(isDelayed(moved.thrown));
	assert.equal(moved.job.moves[0].ts, Date.UTC(2026, 11, 5));
	assert.equal(moved.seen.containerCalls, 0);
	const early = await wokenAt({ at: NOW + 1000, woken: true });
	assert.ok(isDelayed(early.thrown));
	assert.equal(early.job.moves[0].ts, DEC1, "back to the same date");
	assert.equal(early.read.count, 1, "a wake reads the item early, to see a cancel");
	assert.equal(early.seen.containerCalls, 0);
});

test("a read that fails re-defers and backs off, a 404 ends the request, and a day of failures refuses it with a comment", { skip }, async () => {
	const blip = await wokenAt({ error: Object.assign(new Error("502"), { status: 502 }) });
	assert.ok(isDelayed(blip.thrown));
	assert.equal(blip.job.moves[0].ts, DEC1 + 1000 + 60_000, "a minute first");
	assert.equal(deferRecordOf(blip.redis, "gh-1").why, "deferred-start-reread");
	assert.equal(blip.seen.containerCalls, 0);
	// The next pickup reads fine and runs: one failure is not a verdict.
	const after = harness({ redis: blip.redis, now: () => DEC1 + 61_000, deps: { readItem: async () => ({ labels: ["pi-fix", DATE_LABEL], title: "t", body: "b" }) } });
	assert.equal((await run(after.processor, blip.job.job)).outcome, "completed");

	const gone = await wokenAt({ error: Object.assign(new Error("404"), { status: 404 }) });
	assert.deepEqual([gone.result.reason, gone.seen.comments.length], ["deferred-start-item-gone", 0]);

	// A day after the first failure: refused, with a comment.
	const redis = fakeRedis();
	const first = await wokenAt({ redis, error: new Error("down") });
	assert.ok(isDelayed(first.thrown));
	const late = harness({ redis, now: () => DEC1 + 1000 + DAY, deps: { readItem: async () => { throw new Error("down"); } } });
	const result = await run(late.processor, first.job.job);
	assert.equal(result.reason, "deferred-start-unreadable");
	assert.match(late.seen.comments[0], /could not be read for a day/);
	assert.equal(late.seen.containerCalls, 0);
});

test("at its date a live undated job for the item and flow takes the request: joined, with one comment naming that job", { skip }, async () => {
	const { result, seen } = await wokenAt({ deps: { liveWindowOwner: async (_job, dedupId) => (dedupId === "acme/web#7:fix" ? "gh-live" : null) } });
	assert.deepEqual([result.outcome, result.reason], ["policy", "deferred-start-joined"]);
	assert.equal(seen.comments.length, 1);
	assert.match(seen.comments[0], /job `gh-live` for the same flow on this item was already queued or running/);
	assert.equal(seen.containerCalls, 0);
});

test("a comment's date checks no label: at its date it starts whatever the labels say", { skip }, async () => {
	const { result, read } = await wokenAt({ labels: [], deferredStart: { at: DEC1, source: "comment" }, data: { trigger: { deliveryId: "c", sender: { id: 1 }, matched: { index: 1, type: "comment", phrase: "/pi" }, comment: { body: "/pi after 2026-12-01" } } } });
	assert.equal(result.outcome, "completed");
	assert.equal(read.count, 1, "still the item as it is now");
});

test("a cron trigger fired with --after reads its trigger again, and ends trigger-gone when the file no longer has it", { skip }, async () => {
	const cron = (extra = {}) => ({ kind: "local", folder: "/srv/site", flow: "tidy", task: "old task", trigger: { id: "nightly", pattern: "0 3 * * *" }, deferredStart: { at: DEC1, source: "cli" }, ...extra });
	for (const [fresh, expected] of [[null, "deferred-start-trigger-gone"], [{ kind: "local", folder: "/srv/site", flow: "tidy", task: "new task", trigger: { id: "nightly", pattern: "0 3 * * *" } }, "completed"]]) {
		const redis = fakeRedis();
		const job = spyJob(cron(), { id: "manual:nightly:1", deduplicationId: null });
		await assert.rejects(() => run(harness({ redis }).processor, job.job), isDelayed);
		assert.equal(redis.store.get(datedLeaseKey("cron:nightly")), `${DEC1} pi-jobs manual:nightly:1`, "a second --after moves this one");
		const { processor, seen } = harness({ redis, now: () => DEC1 + 1000, deps: { freshSchedule: (id) => (id === "nightly" ? fresh : undefined) } });
		const result = await run(processor, job.job);
		assert.equal(result.reason ?? result.outcome, expected);
		if (fresh) assert.equal(seen.prepared[0].task, "new task", "the trigger as the file has it now");
	}
});

test("a console date on a cron fire reads the trigger again too, never a forge item it does not have", { skip }, async () => {
	const redis = fakeRedis();
	const data = { kind: "local", folder: "/srv/site", flow: "tidy", task: "old task", trigger: { id: "nightly", pattern: "0 3 * * *" }, deferredStart: { at: DEC1, source: "console" } };
	const job = spyJob(data, { id: "manual:nightly:2", deduplicationId: null });
	await assert.rejects(() => run(harness({ redis }).processor, job.job), isDelayed);
	let itemReads = 0;
	const { processor, seen } = harness({ redis, now: () => DEC1 + 1000, deps: { readItem: async () => { itemReads++; throw new Error("no forge item"); }, freshSchedule: () => ({ kind: "local", folder: "/srv/site", flow: "tidy", task: "new task", trigger: { id: "nightly", pattern: "0 3 * * *" } }) } });
	assert.equal((await run(processor, job.job)).outcome, "completed");
	assert.equal(itemReads, 0);
	assert.equal(seen.prepared[0].task, "new task");
});

test("every end of a dated request is a policy outcome that reserved nothing, and the gate's reasons are the catalog's", { skip }, async () => {
	const { REASONS } = await import("../src/reason-catalog.mjs");
	for (const reason of DEFERRED_START_REASONS) assert.ok(Object.hasOwn(REASONS, reason), reason);
	const ends = [await wokenAt({ labels: ["pi-fix"] }), await wokenAt({ labels: [DATE_LABEL] }), await wokenAt({ error: Object.assign(new Error("gone"), { status: 410 }) })];
	for (const { result } of ends) assert.deepEqual([result.outcome, result.budgetReserved], ["policy", false], result.reason);
});

test("the wake notice promotes exactly its item's held jobs, on their own queues, writes no record, and an older worker defers it", { skip }, async () => {
	const redis = fakeRedis();
	await redis.hset(itemIndexKey("acme/web#7"), "gh-1", "pi-jobs acme/web#7:fix#0", "gh-2", "pi-jobs@host-b acme/web#7:deploy#1");
	await redis.hset(itemIndexKey("acme/web#8"), "gh-9", "pi-jobs acme/web#8:fix#0");
	const notice = withJobDataVersion(deferredStartWakeData({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { event: "issues", action: "unlabeled", deliveryId: "d-w", sender: { id: 1 } } }));
	const { job } = spyJob(notice, { id: "gh-d-w-wake", deduplicationId: null });
	const { processor, seen } = harness({ redis });
	const result = await run(processor, job);
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, null, "no reason: the refusal net posts nothing");
	assert.deepEqual(seen.promoted, [{ jobId: "gh-1", queueName: "pi-jobs" }, { jobId: "gh-2", queueName: "pi-jobs@host-b" }]);
	assert.equal(seen.records.length, 0);
	assert.deepEqual(seen.comments, []);
	assert.equal(seen.containerCalls, 0);
	assert.deepEqual(jobDataNewer(notice, { supported: 13 }), { version: 14 }, "a worker that reads 13 defers it");
});

test("the lease key: a forge job's dedup id without its date, with its trigger; a cron fire's trigger id; else the job id", () => {
	assert.equal(deferredLeaseKey({ id: "x", deduplicationId: `acme/web#7:fix:after:${DEC1}:r2`, data: { trigger: { matched: { index: 3 } } } }), "acme/web#7:fix:r2#3");
	assert.equal(deferredLeaseKey({ id: "manual:n:1", data: { kind: "local", folder: "/srv", trigger: { id: "n" } } }), "cron:n");
	assert.equal(deferredLeaseKey({ id: "console-1", data: {} }), "job:console-1");
});

/** A pull request label job (GitHub `labeled`, Forgejo `label_updated`): its `matched` names no label, only the action. */
const prLabelData = (kind, action) => ({ kind, target: { type: "pull_request", number: 7, title: "old", body: "old" }, trigger: { event: "pull_request", action, deliveryId: "d", sender: { id: 1 }, matched: { index: 0, type: "pull_request", action } } });

test("the read ends the request when the labels stop matching the rule that fired it, whichever of its labels went (`requires`)", { skip }, async () => {
	const withRule = (requires, label = DATE_LABEL) => ({ ...dated(DEC1, label), requires });
	// A GitHub pull request label job and a Forgejo `label_updated` one: the job label went, the date label stayed.
	for (const [kind, action] of [["github", "labeled"], ["forgejo", "label_updated"]]) {
		const gone = await wokenAt({ labels: [DATE_LABEL], deferredStart: withRule({ any: ["pi-fix"] }), data: prLabelData(kind, action) });
		assert.deepEqual([gone.result?.outcome, gone.result?.reason], ["policy", "deferred-start-label-removed"], `${kind} ${action}`);
		assert.deepEqual(gone.seen.comments, []);
		assert.equal(gone.seen.containerCalls, 0);
		// And one queued before `requires` existed: no label on `matched`, so the floor every label rule has decides.
		const old = await wokenAt({ labels: [DATE_LABEL], data: prLabelData(kind, action) });
		assert.equal(old.result?.reason, "deferred-start-label-removed", `${kind} ${action}, no requires`);
	}
	// `all: [a, b]` losing b; a `none` label added before the date.
	const lostAll = await wokenAt({ labels: ["a", DATE_LABEL], deferredStart: withRule({ all: ["a", "b"] }), data: { trigger: { ...labelJob().trigger, matched: { index: 0, type: "label", label: "a" } } } });
	assert.equal(lostAll.result?.reason, "deferred-start-label-removed");
	const excluded = await wokenAt({ labels: ["pi-fix", "blocked", DATE_LABEL], deferredStart: withRule({ any: ["pi-fix"], none: ["blocked"] }) });
	assert.equal(excluded.result?.reason, "deferred-start-label-removed");
	// The rule still matching runs, and the rule rides on with the date the read found.
	const still = await wokenAt({ labels: ["a", "b", DATE_LABEL], deferredStart: withRule({ all: ["a", "b"], none: ["blocked"] }), data: { trigger: { ...labelJob().trigger, matched: { index: 0, type: "label", label: "a" } } } });
	assert.equal(still.result?.outcome, "completed");
	assert.deepEqual(still.job.updates[0].deferredStart.requires, { all: ["a", "b"], none: ["blocked"] });
});

test("a malformed `requires` is refused as invalid at first pickup, never read as no requirement", { skip }, async () => {
	for (const requires of [{}, { any: [] }, { any: "pi-fix" }, { some: ["pi-fix"] }, { none: [""] }, { all: ["a\u0007"] }, { any: Array.from({ length: 257 }, (_, i) => `l${i}`) }, { none: ["t".repeat(401)] }, null]) {
		const { job, moves } = spyJob(labelJob({ ...dated(), requires }));
		const { processor, seen } = harness();
		const result = await run(processor, job);
		assert.deepEqual([result.outcome, result.reason], ["policy", "deferred-start-invalid"], JSON.stringify(requires));
		assert.equal(moves.length, 0);
		assert.equal(seen.containerCalls, 0);
	}
});

test("a hold its labels ended leaves its moment: an undated label job queued before it ends pending; one queued after it runs", { skip }, async () => {
	for (const [labels, reason] of [[["pi-fix"], "deferred-start-cancelled"], [[DATE_LABEL], "deferred-start-label-removed"]]) {
		const ended = await wokenAt({ labels });
		assert.equal(ended.result.reason, reason);
		const endedAt = DEC1 + 1000;
		assert.equal(ended.redis.store.get("wait:ended:acme/web#7:fix"), String(endedAt), "the item and flow, without the date or the rule index");
		assert.equal(ended.redis.ttls.get("wait:ended:acme/web#7:fix") ?? null, null, "a PX set, not a later expire");
		// A re-fire the canary deferred while the wake ended the hold: queued before the end, picked a minute after it.
		const later = harness({ redis: ended.redis, now: () => endedAt + 60_000 });
		const refire = spyJob(labelJob(undefined), { id: "gh-refire", deduplicationId: "acme/web#7:fix", timestamp: endedAt - 2000 });
		const pending = await run(later.processor, refire.job);
		assert.deepEqual([pending.outcome, pending.reason], ["policy", "deferred-start-pending"], reason);
		assert.equal(later.seen.containerCalls, 0);
		assert.deepEqual(later.seen.promoted, [], "no hold left to wake");
		// Within the skew margin still counts as before; the job label added again after it runs.
		const skewed = spyJob(labelJob(undefined), { id: "gh-skew", deduplicationId: "acme/web#7:fix", timestamp: endedAt + 4000 });
		assert.equal((await run(later.processor, skewed.job)).reason, "deferred-start-pending");
		const readded = spyJob(labelJob(undefined), { id: "gh-again", deduplicationId: "acme/web#7:fix", timestamp: endedAt + 30_000 });
		assert.equal((await run(later.processor, readded.job)).outcome, "completed");
		// Another flow on the item is not ended by it.
		const other = spyJob(labelJob(undefined, { flow: "deploy" }), { id: "gh-deploy", deduplicationId: "acme/web#7:deploy", timestamp: endedAt - 2000 });
		assert.equal((await run(later.processor, other.job)).outcome, "completed");
	}
	// Every other end leaves no moment: a date that ran, a replaced one.
	const ran = await wokenAt();
	assert.equal(ran.result.outcome, "completed");
	assert.equal(ran.redis.store.has("wait:ended:acme/web#7:fix"), false);
});

test("a job armed by its date alone never writes or reads the satisfied key; a re-request with the same past date runs", { skip }, async () => {
	const ran = await wokenAt();
	assert.equal(ran.result.outcome, "completed");
	assert.deepEqual([...ran.redis.store.keys()].filter((k) => k.startsWith("wait:done:")), []);
	// A sibling's satisfied key on the same lease key does not refuse a date-only job: it has no conditions it shares.
	const redis = fakeRedis();
	await redis.set("wait:done:acme/web#7:fix#0", "gh-earlier");
	const again = spyJob(labelJob(dated(NOW - 60_000)), { id: "gh-again", deduplicationId: `acme/web#7:fix:after:${NOW - 60_000}`, timestamp: NOW - 1000 });
	const { processor, seen } = harness({ redis });
	assert.equal((await run(processor, again.job)).outcome, "completed");
	assert.equal(seen.containerCalls, 1);
});

test("never before the date: a pickup a few milliseconds early holds to the instant itself, and the pickup at it runs", { skip }, async () => {
	const { job, moves } = spyJob(labelJob(dated()));
	const first = harness({ now: () => DEC1 - 400 });
	await assert.rejects(() => run(first.processor, job), isDelayed);
	assert.equal(moves[0].ts, DEC1, "a first pickup 400 ms early holds, to the instant");
	let reads = 0;
	const readItem = async () => (reads++, { labels: ["pi-fix", DATE_LABEL], title: "t", body: "b" });
	// A promote landing 5 ms early defers past the date by as much (the promoting clock's date), never to now.
	const early = harness({ redis: first.redis, now: () => DEC1 - 5, deps: { readItem } });
	moves.length = 0;
	await assert.rejects(() => run(early.processor, job), isDelayed);
	assert.deepEqual(moves.map((m) => m.ts), [DEC1 + 5]);
	assert.equal(early.seen.containerCalls, 0);
	const at = harness({ redis: first.redis, now: () => DEC1, deps: { readItem } });
	assert.equal((await run(at.processor, job)).outcome, "completed");
	assert.equal(reads, 1, "one read, at the date");
});

test("a clock behind the promoting host's: an early pickup nothing woke holds to the instant with no read and no lease write; a wake still reads", { skip }, async () => {
	const redis = fakeRedis();
	const { job, moves } = spyJob(labelJob(dated()));
	await assert.rejects(() => run(harness({ redis }).processor, job), isDelayed);
	const lease = datedLeaseKey("acme/web#7:fix#0");
	const leaseBefore = redis.store.get(lease);
	let reads = 0;
	const readItem = async () => (reads++, { labels: ["pi-fix", DATE_LABEL], title: "t", body: "b" });
	// Promoted at the date by a host ahead of this one: back to the date as that host counts it (as far past the date as
	// the pickup came before it, at most 30 s), unread, so the next pickup lands at this clock's date.
	for (const [skew, until] of [[3000, DEC1 + 3000], [500, DEC1 + 500], [1, DEC1 + 1], [3_600_000, DEC1 + 30_000]]) {
		moves.length = 0;
		const behind = harness({ redis, now: () => DEC1 - skew, deps: { readItem } });
		await assert.rejects(() => run(behind.processor, job), isDelayed);
		assert.deepEqual(moves.map((m) => m.ts), [until], `${skew} ms behind`);
		assert.equal(behind.seen.logs.some((l) => l.e === "deferred_start_held"), false, "no new hold: the lease and the index stay as they were");
	}
	assert.equal(reads, 0);
	assert.equal(redis.store.get(lease), leaseBefore);
	// A wake (a label changed) 3 s before the date reads the item, to see a cancel; within the last second it does not.
	await makeWaitState({ redis, now: () => DEC1 - 3000 }).noteWake("gh-1");
	moves.length = 0;
	await assert.rejects(() => run(harness({ redis, now: () => DEC1 - 3000, deps: { readItem } }).processor, job), isDelayed);
	assert.equal(reads, 1);
	await makeWaitState({ redis, now: () => DEC1 - 500 }).noteWake("gh-1");
	await assert.rejects(() => run(harness({ redis, now: () => DEC1 - 500, deps: { readItem } }).processor, job), isDelayed);
	assert.equal(reads, 1, "within a second of the date, a wake waits for the date's read");
	assert.equal((await run(harness({ redis, now: () => DEC1, deps: { readItem } }).processor, job)).outcome, "completed");
	assert.equal(reads, 2);
});

test("the read finds a date the gate refuses: an invalid label or one beyond the horizon ends the request, never runs", { skip }, async () => {
	const invalid = await wokenAt({ labels: ["pi-fix", DATE_LABEL, "pi:after:2026-02-31"] });
	assert.deepEqual([invalid.result?.reason, invalid.seen.comments], ["deferred-start-invalid", [DEFERRED_START_INVALID_COMMENT]]);
	const far = await wokenAt({ labels: ["pi-fix", "pi:after:2027-06-01"] });
	assert.equal(far.result?.reason, "deferred-start-beyond-max");
	for (const { seen } of [invalid, far]) assert.equal(seen.containerCalls, 0);
});

test("a job that already read its item at its date does not read it again on a later pickup", { skip }, async () => {
	const { job } = spyJob(labelJob({ ...dated(), read: DEC1 + 1000 }));
	let reads = 0;
	const { processor, seen } = harness({ now: () => DEC1 + 120_000, deps: { readItem: async () => (reads++, { labels: [] }) } });
	assert.equal((await run(processor, job)).outcome, "completed");
	assert.equal(reads, 0, "the labels as they are now (none) would have ended it");
	assert.equal(seen.containerCalls, 1);
});

test("an undated Forgejo pull request `label_updated` job while a dated hold waits ends pending too", { skip }, async () => {
	const redis = fakeRedis();
	const { processor, seen } = harness({ redis });
	const held = spyJob({ ...labelJob(dated()), ...prLabelData("forgejo", "label_updated") }, { id: "fj-held", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	await assert.rejects(() => run(processor, held.job), isDelayed);
	const refired = spyJob({ ...labelJob(undefined), ...prLabelData("forgejo", "label_updated") }, { id: "fj-refire", deduplicationId: "acme/web#7:fix" });
	assert.equal((await run(processor, refired.job)).reason, "deferred-start-pending");
	assert.deepEqual(seen.promoted, [{ jobId: "fj-held", queueName: "pi-jobs" }]);
	assert.equal(seen.containerCalls, 0);
});

test("a dated cron fire keeps what its enqueue added to the trigger: the nonce, the data version, a random pool's generation", { skip }, async () => {
	const { identityForModelSelection, readModelSelection } = await import("../src/model-selection-state.mjs");
	const schedule = { kind: "local", folder: "/srv/site", flow: "tidy", task: "new task", trigger: { id: "nightly", pattern: "0 3 * * *" }, models: ["openai/a", "openai/b"], modelSelection: { strategy: "random", candidates: ["openai/a", "openai/b"] }, maxCostMicros: 100 };
	const generation = "12345678-1234-4234-8234-123456789abc";
	const redis = fakeRedis();
	const job = spyJob({ ...schedule, task: "old task", deferredStart: { at: DEC1, source: "cli" }, enqueueNonce: "n-1", modelSelectionGeneration: generation, dataVersion: 14 }, { id: "manual:nightly:3", deduplicationId: null });
	await assert.rejects(() => run(harness({ redis }).processor, job.job), isDelayed);
	// The draw's compare-and-set, as model-selection-redis.mjs fakes it, on this store.
	redis.eval = async (_script, _count, key, expected, next) => ((redis.store.get(key) ?? "") !== expected ? 0 : (redis.store.set(key, next), 1));
	// The draw's seams as model-selection-index.test.mjs wires them: no endpoints, no overlay, the last candidate drawn.
	const { processor } = harness({ redis, now: () => DEC1 + 1000, options: { modelEndpoints: () => [], overlayModels: () => null }, deps: { freshSchedule: () => structuredClone(schedule), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover"] }), checkFailoverCandidate: async () => null, randomInt: (max) => max - 1 } });
	const result = await run(processor, job.job);
	const data = job.updates[0];
	assert.deepEqual([data.task, data.enqueueNonce, data.modelSelectionGeneration, data.dataVersion], ["new task", "n-1", generation, 14]);
	const id = identityForModelSelection({ ...job.job, data });
	assert.notEqual(id, null, "the random pool's durable identity: without it the run is refused before its draw");
	assert.notEqual(result.reason, "model-selection-state-unavailable", JSON.stringify(result));
	assert.equal(result.outcome, "completed", JSON.stringify(result));
	assert.ok(["a", "b"].includes(result.model), "a candidate drawn");
	assert.equal((await readModelSelection(redis, id))?.ref, `openai/${result.model}`, "the draw is kept under the job's identity");
});

test("the live undated job at a date: the window's owner while it is live, else a running job of the queue with the same id", async () => {
	const fakeQueue = ({ owner = null, states = {}, active = [] } = {}) => {
		const reads = [];
		const store = new Map(owner ? [["bull:pi-jobs:de:acme/web#7:fix", owner]] : []);
		return { reads, name: "pi-jobs", toKey: (type) => `bull:pi-jobs:${type}`, client: Promise.resolve({ get: async (k) => store.get(k) ?? null, smembers: async () => [] }), getJob: async (id) => (states[id] ? { id, getState: async () => states[id] } : undefined), getJobs: async (types, start, end) => (reads.push([types, start, end]), active) };
	};
	const job = { id: "gh-dated" };
	const dedupId = "acme/web#7:fix";
	assert.equal(await liveUndatedJob({ queue: fakeQueue({ owner: "gh-live", states: { "gh-live": "active" } }), job, dedupId }), "gh-live");
	// The window expired (a run longer than ten minutes): a running job with the same semantic id still carries it.
	const expired = fakeQueue({ active: [{ id: "gh-other", deduplicationId: "acme/web#8:fix" }, { id: "gh-long", deduplicationId: dedupId }] });
	assert.equal(await liveUndatedJob({ queue: expired, job, dedupId }), "gh-long");
	assert.deepEqual(expired.reads, [[["active"], 0, DATED_JOINED_ACTIVE_MAX - 1]], "one bounded read of the running jobs");
	// An owner that finished, no running job with the id, or only the dated job itself: nothing to join.
	assert.equal(await liveUndatedJob({ queue: fakeQueue({ owner: "gh-done", states: { "gh-done": "completed" }, active: [{ id: "gh-x", deduplicationId: "acme/web#7:deploy" }] }), job, dedupId }), null);
	assert.equal(await liveUndatedJob({ queue: fakeQueue({ owner: "gh-dated", active: [{ id: "gh-dated", deduplicationId: dedupId }] }), job, dedupId }), null);
});

test("a wake notice marks the holds it promotes, so their pickup before the date reads the item and sees the cancel", { skip }, async () => {
	const redis = fakeRedis();
	const held = spyJob(labelJob(dated()), { id: "gh-held", deduplicationId: `acme/web#7:fix:after:${DEC1}` });
	await assert.rejects(() => run(harness({ redis }).processor, held.job), isDelayed);
	const notice = withJobDataVersion(deferredStartWakeData({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { event: "issues", action: "unlabeled", deliveryId: "d-w2", sender: { id: 1 } } }));
	const { processor, seen } = harness({ redis });
	await run(processor, spyJob(notice, { id: "gh-d-w2-wake", deduplicationId: null }).job);
	assert.deepEqual(seen.promoted, [{ jobId: "gh-held", queueName: "pi-jobs" }]);
	let reads = 0;
	const later = harness({ redis, now: () => NOW + 2000, deps: { readItem: async () => (reads++, { labels: ["pi-fix"], title: "t", body: "b" }) } });
	const result = await run(later.processor, held.job);
	assert.deepEqual([reads, result.reason], [1, "deferred-start-cancelled"]);
});

test("a first hold that lands after its item's wake notice (answered first, nothing to promote) is woken and reads at once", { skip }, async () => {
	const redis = fakeRedis();
	// The polling cycle queued the dated job and the removal's notice together; the notice was answered first.
	const notice = withJobDataVersion(deferredStartWakeData({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { event: "issues", action: "unlabeled", deliveryId: "d-w3", sender: { id: 1 } } }));
	const first = harness({ redis });
	await run(first.processor, spyJob(notice, { id: "gh-d-w3-wake", deduplicationId: null }).job);
	assert.deepEqual(first.seen.promoted, [], "nothing held yet");
	const held = spyJob(labelJob(dated()), { id: "gh-late", deduplicationId: `acme/web#7:fix:after:${DEC1}`, timestamp: NOW - 50 });
	await assert.rejects(() => run(harness({ redis }).processor, held.job), isDelayed);
	assert.deepEqual(held.moves.map((m) => m.ts), [NOW], "back at once, not at the date");
	let reads = 0;
	const next = harness({ redis, now: () => NOW + 20, deps: { readItem: async () => (reads++, { labels: ["pi-fix"], title: "t", body: "b" }) } });
	assert.deepEqual([(await run(next.processor, held.job)).reason, reads], ["deferred-start-cancelled", 1]);
	// A dated job queued well after an old wake holds to its date as usual.
	const fresh = spyJob(labelJob(dated()), { id: "gh-fresh", deduplicationId: `acme/web#7:fix:after:${DEC1}`, timestamp: NOW + 60_000 });
	await assert.rejects(() => run(harness({ redis, now: () => NOW + 61_000 }).processor, fresh.job), isDelayed);
	assert.deepEqual(fresh.moves.map((m) => m.ts), [DEC1]);
});

// ── Issue #1336: Start now ───────────────────────────────────────────────────────────────────────────────────────────

test("a person's Start now skips the date: the next pickup reads the item and runs, and the record names who (#1336)", { skip }, async () => {
	const redis = fakeRedis();
	const { job, moves } = spyJob(labelJob(dated()));
	const SIZE = { memMiB: 1024, cpuCenti: 100 };
	const budget = makeHostBudget({ settings: hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: "4g", PI_HOST_CPU_BUDGET: "4" }, SIZE), jobDefault: SIZE, countLimit: () => 1 });
	await budget.ready;
	const due = [];
	const hostBudget = { ...budget, gate: (ask) => (due.push(ask.dueAt), budget.gate(ask)) };
	const { processor, seen } = harness({ redis, options: { hostBudget }, deps: { readItem: async () => (seen.reads++, { labels: ["pi-fix", DATE_LABEL], title: "new title", body: "new body" }) } });
	await assert.rejects(() => run(processor, job), isDelayed);
	assert.equal(moves.at(-1).ts, DEC1, "held to its date first");
	// The console's mark: the date is skipped, and the job promoted (here: picked again at once, well before the date).
	redis.store.set(startNowKey("gh-1"), startNowValue({ skip: "date", atMs: NOW, by: "rob" }));
	const result = await run(processor, job);
	assert.equal(result.outcome, "completed");
	assert.equal(seen.containerCalls, 1);
	assert.equal(seen.reads, 1, "the date's own read of the item still happens: its labels and title decide as at the date");
	assert.equal(seen.prepared.at(-1).target.title, "new title");
	assert.deepEqual(seen.records.at(-1).startedNow, { skipped: "date", by: "rob" });
	assert.ok(seen.logs.some((l) => l.e === "wait_started_now" && l.f.skipped === "date"));
	assert.equal(redis.store.has(startNowKey("gh-1")), true, "read, never taken: a later pickup still skips it until it expires");
	assert.deepEqual(due, [NOW], "issue #1617: in line for its room since the person pressed it, and not since a date to come");
	assert.equal(job.data.deferredStart.read, NOW, "which the job says itself once the mark is gone");
});

test("Start now skips only the date: the item's own answer still ends the request, and a check mark skips no date (#1336)", { skip }, async () => {
	const redis = fakeRedis();
	const { job } = spyJob(labelJob(dated()));
	const { processor, seen } = harness({ redis, deps: { readItem: async () => ({ labels: ["pi-fix"], title: "t", body: "b" }) } });
	await assert.rejects(() => run(processor, job), isDelayed);
	redis.store.set(startNowKey("gh-1"), startNowValue({ skip: "date", atMs: NOW, by: "rob" }));
	const ended = await run(processor, job);
	assert.equal(ended.reason, "deferred-start-cancelled", "its date label came off: the request is gone, a person's start included");
	assert.equal(seen.containerCalls, 0);

	const other = fakeRedis();
	const second = spyJob(labelJob(dated()), { id: "gh-2" });
	// Its item would let it run if read: a mark for the check must not read it before its date.
	const h = harness({ redis: other, deps: { readItem: async () => (h.seen.reads++, { labels: ["pi-fix", DATE_LABEL], title: "t", body: "b" }) } });
	await assert.rejects(() => run(h.processor, second.job), isDelayed);
	other.store.set(startNowKey("gh-2"), startNowValue({ skip: "check", atMs: NOW, by: "rob" }));
	await assert.rejects(() => run(h.processor, second.job), isDelayed, "a mark for the check is no start for a date");
	assert.ok(second.moves.at(-1).ts >= DEC1, "back to its date, unread");
	assert.equal(h.seen.reads, 0);
	assert.equal(h.seen.containerCalls, 0);
});
