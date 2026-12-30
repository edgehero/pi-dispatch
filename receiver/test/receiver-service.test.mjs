/** Issue #1762: one service that receives and polls (start.mjs `startReceiverService`). Nothing here listens or asks a forge. */
import assert from "node:assert/strict";
import test from "node:test";
import { startReceiverService } from "../src/start.mjs";

function world(env) {
	const calls = [];
	let end;
	const done = new Promise((resolve, reject) => { end = { resolve, reject }; });
	const poller = { stop: () => { calls.push("stop"); end.resolve(); }, done };
	return {
		calls, end,
		run: () => startReceiverService(env, {
			startReceiverFn: async (_env, opts) => { calls.push(["receive", opts?.closers ?? null]); return "server"; },
			startPollerFn: async (_env, opts) => { calls.push(["poll", opts]); return poller; },
			exit: (code) => calls.push(["exit", code]), log: () => {},
		}),
	};
}
const settle = () => new Promise((r) => setImmediate(r));

test("without the setting it is the receiver alone, as before", async () => {
	for (const env of [{}, { POLL_WITH_RECEIVER: "" }, { POLL_WITH_RECEIVER: "0", GITHUB_INGEST: "poll" }]) {
		const w = world(env);
		assert.equal(await w.run(), "server");
		assert.deepEqual(w.calls, [["receive", null]]);
	}
});

test("with it the poller runs beside it, without handlers of its own, and a stop waits for it", async () => {
	const w = world({ POLL_WITH_RECEIVER: "1", GITHUB_INGEST: "poll" });
	assert.equal(await w.run(), "server");
	const closers = w.calls[0][1];
	assert.deepEqual(w.calls[1], ["poll", { signals: false }]);
	assert.equal(closers.length, 1);
	await closers[0].close();
	await settle();
	assert.deepEqual(w.calls.slice(2), ["stop"], "it ends no process: the receiver's stop does");
});

test("a poller that ends by itself ends the service, with 2 where its settings refuse it", async () => {
	const failed = world({ POLL_WITH_RECEIVER: "1" });
	await failed.run();
	failed.end.reject(new Error("valkey went away"));
	await settle();
	assert.deepEqual(failed.calls.at(-1), ["exit", 1]);
	const refused = world({ POLL_WITH_RECEIVER: "1" });
	await refused.run();
	refused.end.reject(Object.assign(new Error("no"), { piDispatchConfig: true }));
	await settle();
	assert.deepEqual(refused.calls.at(-1), ["exit", 2]);
});
