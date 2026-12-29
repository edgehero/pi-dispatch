import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_TOOLS, FLEET_CHAT_INSTRUCTIONS, STATUS_COUNT_WORDS } from "../src/chat-service.mjs";
import { systemQueues } from "../src/console/panels/system.mjs";

// Issue #1297: the fleet chat said "0 waiting" and guessed "cron" beside an Overview that showed 8 jobs waiting to start,
// all under Time or check. It now reads the Overview's own waiting read (`dispatch_waiting`), so its numbers are the
// card's, and each job says what holds it and what the person can do; `dispatch_status` says what its counts are.

const NOW = Date.UTC(2026, 11, 8, 6, 8);
const M = 60_000;
const held = Array.from({ length: 8 }, (_, i) => ({ jobId: `gh-h${i}`, queue: "pi-jobs", state: "delayed", bucket: "check", why: "wait-hold", known: true, untilAt: NOW + 5 * M, dueAt: NOW + 5 * M, queuedAt: NOW - (8 * 60 + 24) * M + i * M, trigger: 2, attemptsMade: 0, stalled: 0 }));
const cron = Array.from({ length: 8 }, (_, i) => ({ jobId: `repeat:sync-${i}:${NOW + 3_600_000}`, queue: "pi-jobs", schedulerId: `sync-${i}`, dueAt: NOW + 3_600_000 }));
// A row whose queue's paused flag was not read is counted where the card counts it (`waitBucketOf`), not by its raw bucket.
const unsure = { jobId: "gh-p0", queue: "pi-jobs@mini2", state: "waiting", bucket: "unknown", pausedUnknown: true, why: null, known: false, queuedAt: NOW - M, attemptsMade: 0, stalled: 0 };
const waiting = { at: NOW, rows: held, scheduled: cron, byBucket: { check: 8 }, byQueue: [{ queue: "pi-jobs", inLine: 8, scheduled: 8, truncated: false }], truncated: false, queuesCut: 0 };
const tool = (name) => CHAT_TOOLS.find((t) => t.name === name);

test("dispatch_waiting reads what System's In line reads: the same total, the same reason, cron schedules apart", async () => {
	const fleet = { snapshot: async (opts) => (assert.deepEqual(opts, { waiting: true }), { waiting, queue: {}, triggers: { triggers: [{ index: 2, id: "after-ci", type: "label" }] } }), dispose: async () => assert.fail("a provided reader is the caller's to dispose") };
	const read = await tool("dispatch_waiting").read({}, { paths: { valkeyUrl: "redis://unused" }, env: {}, fleet });
	// Issue #1340: the longest wait too, as the card's chip counts it (the oldest queued instant against the clock).
	assert.deepEqual(read.inLine, { total: 8, byBucket: [{ bucket: "check", words: "Time or check", count: 8 }], oldestQueuedAt: NOW - (8 * 60 + 24) * M, longestMs: (8 * 60 + 24) * M });
	// The same counting as the card's: a paused-flag-unread row lands in the card's own bucket, never its raw one.
	const mixed = await tool("dispatch_waiting").read({}, { paths: { valkeyUrl: "redis://unused" }, env: {}, fleet: { snapshot: async () => ({ waiting: { ...waiting, rows: [...held, unsure] }, queue: {} }) } });
	assert.deepEqual(mixed.inLine.byBucket.map((b) => [b.bucket, b.count]), [["check", 8], ["slot-or-pause", 1]]);
	const mixedCard = String(systemQueues({ role: "operator", now: NOW, data: { snapshot: { waiting: { ...waiting, rows: [...held, unsure] } } } }));
	assert.match(mixedCard, /<span class="wf-card__sub">9 jobs<\/span>/);
	assert.equal(read.scheduled, 8, "the eight cron schedules' next runs wait for their time and are not in line");
	assert.equal(read.jobs.length, 8);
	for (const job of read.jobs) {
		assert.equal(job.says, "Held on its wait check; asks again at 2026-12-08 06:13 UTC");
		assert.equal(job.selfClears, true);
		// Issue #1336: Start now is a person's, on the job's own page, which the agent names; the trigger's page after it.
		assert.deepEqual(job.canDo, [{ label: "Open its run", page: `/run?id=${job.jobId ?? "gh-h0"}` }, { label: "Edit its trigger", page: "/automation/triggers/3/edit" }]);
		assert.equal(job.holds, null, "an agent reads no trigger id where a person would");
	}
	// The card draws the same total from the same rows.
	const card = String(systemQueues({ role: "operator", now: NOW, data: { snapshot: { waiting } } }));
	assert.match(card, /<h2>In line, by reason, and what each queue holds<\/h2><span class="wf-card__sub">8 jobs<\/span>/);
	assert.match(card, /<b>Waiting on a time or a check<\/b><span>8<\/span>/);
});

test("dispatch_status says what its counts are, and the instructions send a question about waiting to dispatch_waiting", async () => {
	const d = { paths: { valkeyUrl: "redis://unused" }, rm: { readQueueState: async () => ({ counts: { waiting: 0, delayed: 16, failed: 2 }, cronNext: 8 }), readBudget: async () => ({}) } };
	const status = await tool("dispatch_status").read({}, d);
	assert.deepEqual(status.words, STATUS_COUNT_WORDS);
	assert.match(STATUS_COUNT_WORDS.waiting, /Not the console's In line, which dispatch_waiting reads/);
	assert.match(STATUS_COUNT_WORDS.failed, /of any age/);
	assert.match(tool("dispatch_status").description, /for what waits to start and why, read dispatch_waiting/);
	assert.match(FLEET_CHAT_INSTRUCTIONS, /To say what waits or why, read dispatch_waiting/);
	assert.match(FLEET_CHAT_INSTRUCTIONS, /Never infer a reason from dispatch_status' counts/);
	assert.equal(tool("dispatch_waiting").kind, "read");
});
