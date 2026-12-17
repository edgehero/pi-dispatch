import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Real-Valkey check of the read the working marker's removal asks (issue #1508, working-label.mjs): `makeItemBusy` with
 * `states: ["active"]` over a real BullMQ queue, with a job held active by a real worker. The asking job is left out by its
 * queue id, another active job of the same issue is found, a job of another issue is not, and a running approval-deadline
 * job counts as a run while a waiting one does not. Each test uses a queue of its own and obliterates it. Skips cleanly
 * without VALKEY_TEST_URL, and refuses to skip when CI requires the worker's integration tests.
 */

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error("working-label.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
}
const skip = url ? false : "VALKEY_TEST_URL not set; working-label integration skipped locally";

const tail = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const issue = (number, over = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number }, ...over });

test("the removal's read finds another active job of the issue, never the asking one, on a real queue", { skip }, async () => {
	const { Queue, Worker } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeItemBusy } = await import("../src/follow-up-start.mjs");
	const connection = parseConnection(url, { failFast: true });
	const name = `wl-it-${tail()}`;
	const queue = new Queue(name, { connection });
	const releases = [];
	const started = [];
	const worker = new Worker(name, async (job) => {
		started.push(job.id);
		await new Promise((resolve) => releases.push(resolve));
	}, { connection, concurrency: 3 });
	try {
		await queue.add("github", issue(12), { jobId: "asking" });
		await queue.add("github", issue(12, { trigger: { deliveryId: "expiry-abc" } }), { jobId: "deadline" });
		await queue.add("github", issue(13), { jobId: "other-issue" });
		for (let i = 0; i < 200 && started.length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 25));
		assert.equal(started.length, 3, "all three held active");
		const running = makeItemBusy({ queues: async () => [queue], states: ["active"] });
		const item = new Set(["github:acme/web#12"]);
		assert.equal(await running(item, { except: "nobody" }), true, "an active job of the issue is found");
		assert.equal(await running(new Set(["github:acme/web#14"]), { except: null }), false, "no job of another issue counts");
		// Leave out the asking job: the running deadline job still counts, as a run of the issue.
		assert.equal(await running(item, { except: "asking" }), true, "a running approval-deadline job is a run of the issue");
		// End the deadline job: the asking job alone is left, and it is left out.
		releases[started.indexOf("deadline")]();
		for (let i = 0; i < 200 && (await queue.getJobState("deadline")) === "active"; i++) await new Promise((resolve) => setTimeout(resolve, 25));
		assert.equal(await running(item, { except: "asking" }), false, "the asking job is never its own other job");
		assert.equal(await running(item, { except: null }), true, "and is found when not left out");
	} finally {
		for (const release of releases) release();
		await worker.close();
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});

test("a waiting approval-deadline job is no run of the issue", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const { makeItemBusy } = await import("../src/follow-up-start.mjs");
	const connection = parseConnection(url, { failFast: true });
	const name = `wl-it-${tail()}`;
	const queue = new Queue(name, { connection });
	try {
		await queue.add("github", issue(12, { trigger: { deliveryId: "expiry-abc" } }), { jobId: "deadline", delay: 60_000 });
		const waiting = makeItemBusy({ queues: async () => [queue] });
		assert.equal(await waiting(new Set(["github:acme/web#12"])), false, "the deadline job waiting for days holds nothing up");
	} finally {
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});
