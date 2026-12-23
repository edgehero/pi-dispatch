import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { LISTED_STATES, enqueueHostRequest, listHostRequests, makeHostRequestsQueue, startHostRequestsWorker, waitHostRequest } from "../src/host-requests.mjs";

// Issue #1361: the last requests of one machine, on a real Valkey.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the request list tests require VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";

test("each request is listed by where it stands, newest first, and nothing of what it carried", { skip }, async () => {
	const host = `list-${process.pid}`;
	const queue = makeHostRequestsQueue(parseConnection(url), { host });
	const redis = makeRedisClient(url);
	let at = Date.now() - 10_000;
	const ask = async (op, input, phase = "plan", more = {}) => (await enqueueHostRequest(queue, { host, by: "alice", op, phase, input, ...more }, { now: () => (at += 1000) })).id;
	const release = [];
	const operations = {
		plan: async (op) => op === "rename" ? { state: "refused", reason: "holds-valkey" } : { state: "planned", reason: "ready", digest: "d".repeat(64), plan: { proxies: ["docker"] } },
		apply: () => new Promise((resolve) => release.push(() => resolve({ state: "applied", reason: "ready" }))),
	};
	const worker = startHostRequestsWorker({ connection: parseConnection(url), host, operations });
	try {
		const done = await ask("proxy-reload", {});
		const no = await ask("rename", { to: "secret-plan-name" });
		for (const id of [done, no]) assert.equal((await waitHostRequest(queue, id, { timeoutMs: 5_000 })).state, "done");
		const taken = await ask("proxy-reload", { confirm: { at, name: host } }, "apply", { expected: "d".repeat(64) });
		const sent = await ask("proxy-rules", {});
		for (let i = 0; i < 200 && release.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
		const read = async (opts) => (await listHostRequests(queue, opts)).rows.map((r) => [r.id, r.op, r.state, r.reason]);
		assert.deepEqual(await read(), [[sent, "proxy-rules", "sent", null], [taken, "proxy-reload", "taken", null], [no, "rename", "refused", "holds-valkey"], [done, "proxy-reload", "done", "ready"]]);
		assert.equal((await read({ now: () => at + 200_000 }))[0][2], "no-answer", "past its two minutes nobody takes it any more");
		assert.ok(!JSON.stringify(await listHostRequests(queue)).includes("secret-plan-name"));
		assert.deepEqual((({ rows, more }) => [rows.length, more])(await listHostRequests(queue, { limit: 2 })), [2, true]);
		assert.ok((await listHostRequests(queue)).rows.every((r) => LISTED_STATES.includes(r.state) && r.by === "alice"));
		release[0]();
		assert.equal((await waitHostRequest(queue, sent, { timeoutMs: 5_000 })).state, "done");
	} finally {
		release.forEach((end) => end());
		await worker.close();
		await queue.obliterate({ force: true });
		await queue.close();
		redis.disconnect();
	}
	await assert.rejects(listHostRequests({ getJobs: async () => { throw new Error("no"); } }));
});
