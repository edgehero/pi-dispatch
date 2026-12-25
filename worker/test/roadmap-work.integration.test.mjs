import assert from "node:assert/strict";
import { test } from "node:test";
import { driveCandidate, jobItemRefOf, makeWorkReader } from "../src/roadmap-drive.mjs";
import { applyRoadmapPlan, emptyRoadmap } from "../src/roadmap-plan.mjs";

// Issue #1363: what is being worked, over three real BullMQ queues: the shared one, this host's and another host's, where a job
// waits that needs a secret only that host has. The job on the third held neither drive nor an update back while each host read
// its own two. Gated on VALKEY_TEST_URL (required in CI); the host names are this run's own.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("roadmap-work.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const R = (n) => `github:acme/work-it#${n}`;
const job = (number) => ({ kind: "github", repo: "acme/work-it", target: { type: "issue", number } });

test("a job on another host's queue holds drive and an update back, and a queue that does not answer leaves both without an answer", { skip }, async () => {
	const { makeRedisClient, parseConnection } = await import("../src/connection.mjs");
	const { QUEUE, discoverHostQueuesReporting, hostQueueName, makeEveryJobQueue, makeQueue } = await import("../src/queue.mjs");
	const tail = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const hosts = [`here-${tail}`, `there-${tail}`].map(hostQueueName);
	const redis = makeRedisClient(url);
	const open = new Map([QUEUE, ...hosts].map((name) => [name, makeQueue(parseConnection(url, { failFast: true }), { name })]));
	const added = [];
	try {
		for (const [n, name] of [QUEUE, ...hosts].entries()) added.push(await open.get(name).add("github", job(n + 1), { delay: 3_600_000 }));
		// The real listing, less the queues other tests left in this Valkey.
		const discover = async (client) => { const found = await discoverHostQueuesReporting(client); return { ...found, names: found.names.filter((name) => hosts.includes(name)) }; };
		const read = (queueOf) => makeWorkReader({ queues: makeEveryJobQueue({ redis, queueOf, discover }), questions: () => ({ openIds: async () => ({ ids: [], total: 0 }) }), refOf: jobItemRefOf });
		const working = await read((name) => open.get(name))();
		for (const n of [1, 2, 3]) assert.ok(working.has(R(n)), `the job on queue ${n}`);
		assert.equal(working.has(R(4)), false);
		// Drive passes the third by, and an update asks before it drops it; the fourth, on no queue, is free for both.
		const current = { ...emptyRoadmap("web"), lanes: { now: [R(3), R(4)], next: [], later: [], notPlanned: [] } };
		const items = [3, 4].map((n) => ({ ref: R(n), member: "github:acme/work-it", kind: "issue", state: "open", blockedBy: [], blocks: [], closes: [] }));
		assert.equal(driveCandidate({ roadmap: current, facts: { items, repos: [] }, busy: working, servedMembers: new Set(["github:acme/work-it"]), persons: new Set([R(3), R(4)]) }).would, R(4));
		const plan = { roadmap: { ...emptyRoadmap("web"), lanes: { now: [], next: [], later: [], notPlanned: [3, 4].map((n) => ({ ref: R(n), why: "no" })) } }, goalsProposal: null };
		const applied = applyRoadmapPlan({ plan, current, items, settings: { mode: "keep", alone: ["out-of-now", "into-now", "drop"], working } });
		assert.deepEqual(applied.requests.map((r) => [r.ref, r.because]), [[R(3), "in-work"]]);
		assert.deepEqual(applied.roadmap.lanes.now, [R(3)]);
		// One host's queue gone quiet: no answer, never a short one.
		await assert.rejects(read((name) => (name === hosts[1] ? { getJobs: async () => { throw new Error("no answer"); } } : open.get(name)))(), /no answer/);
	} finally {
		await Promise.all(added.map((j) => j.remove().catch(() => {})));
		for (const name of hosts) await open.get(name).obliterate({ force: true }).catch(() => {});
		for (const queue of open.values()) await queue.close();
		redis.disconnect();
	}
});
