/**
 * Issue #1108: a model pool check's one call, on a real runner and a real pi session against a loopback provider. The
 * call carries the check's 16-token output cap, nothing loads, and its verdict is the runner's own: an answer exits 0, a
 * refused key exits as the runner reads one, and a model the image does not know is refused before any call.
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { JOB_MODEL, JOB_PROVIDER, chatServer, jobTree, put, runRealJob } from "./helpers/real-job.mjs";
import { MODEL_POOL_CHECK_MAX_TOKENS, MODEL_POOL_CHECK_PROMPT } from "../src/model-pool-check.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a model pool check is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const check = (id = JOB_MODEL) => JSON.stringify({ version: 1, model: { provider: JOB_PROVIDER, id } });

test("a check makes one call with its 16-token cap and the fixed prompt, loads nothing, and an answer exits 0 (issue #1108)", { skip }, async () => {
	const server = await chatServer();
	try {
		const root = jobTree({ base: server.base, cost: 0.000001 });
		put(root, "/job/model-pool-check.json", check());
		const { exit, code, stderr } = await runRealJob(root, { PI_MAX_COST_MICROS: "50000", PI_MAX_TURNS: "1" });
		assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "stop");
		assert.equal(exit.loaded.at, "none", "no extension loader and no session");
		assert.equal(server.calls(), 1, "one call");
		const body = server.bodies()[0];
		assert.equal(body.max_tokens ?? body.max_completion_tokens, MODEL_POOL_CHECK_MAX_TOKENS);
		assert.equal(body.model, JOB_MODEL);
		assert.ok(!Array.isArray(body.tools) || body.tools.length === 0, "no tools");
		assert.ok(JSON.stringify(body.messages).includes(MODEL_POOL_CHECK_PROMPT.systemPrompt));
		assert.equal(exit.tokens.calls, 1);
		assert.equal(exit.toolsStarted, 0);
	} finally {
		await server.close();
	}
});

test("a check whose key the provider refuses ends as the runner reads a refused key, after one call, and is no answer", { skip }, async () => {
	let calls = 0;
	const server = createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			calls++;
			res.writeHead(401, { "content-type": "application/json" });
			res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const root = jobTree({ base: `http://127.0.0.1:${server.address().port}/v1`, cost: 0.000001 });
		put(root, "/job/model-pool-check.json", check());
		const { exit, code, stderr } = await runRealJob(root, { PI_MAX_COST_MICROS: "50000", PI_MAX_TURNS: "1" });
		assert.notEqual(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "provider-auth-refused");
		assert.ok(calls >= 1);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
});

test("a check of a model this image does not know is refused before any call", { skip }, async () => {
	const server = await chatServer();
	try {
		const root = jobTree({ base: server.base, cost: 0.000001 });
		put(root, "/job/model-pool-check.json", check("no-such-model"));
		const { exit, code, stderr } = await runRealJob(root, { PI_MAX_COST_MICROS: "50000", PI_MAX_TURNS: "1" });
		assert.equal(code, 2, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "model-pool-check-refused");
		assert.equal(server.calls(), 0, "a free refusal");
	} finally {
		await server.close();
	}
});

test("a check without a cost cap, or beside another restricted mode, is refused at its start", { skip }, async () => {
	const server = await chatServer();
	try {
		const root = jobTree({ base: server.base, cost: 0.000001 });
		put(root, "/job/model-pool-check.json", check());
		const { exit, code } = await runRealJob(root, { PI_MAX_TURNS: "1" });
		assert.equal(code, 2);
		assert.equal(exit.reason, "model-pool-check-refused");
		assert.equal(server.calls(), 0);
	} finally {
		await server.close();
	}
});
