import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { HELPER_MISSING_TEXT } from "../src/usage-meter.mjs";
import { JOB_MODEL, JOB_PROVIDER, jobTree, put, runRealJob } from "./helpers/real-job.mjs";

// Issue #1847, end to end: the real run-job.mjs with the real pi. An extension asks a model the worker left out of the run, in this
// process, and the run goes on to its end; without the worker's word it ends as `model-not-allowed`, as it always did. Gated as loader.test.mjs is.
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the missing helper is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

async function runWith(env) {
	const asked = [];
	const server = createServer((req, res) => {
		const body = [];
		req.on("data", (part) => body.push(part));
		req.on("end", () => {
			asked.push(JSON.parse(Buffer.concat(body).toString("utf8")).model);
			const chunk = (payload) => res.write(`data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 0, model: JOB_MODEL, ...payload })}\n\n`);
			res.writeHead(200, { "content-type": "text/event-stream" });
			chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "done" }, finish_reason: null }] });
			chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } });
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const base = `http://127.0.0.1:${server.address().port}/v1`;
		const root = jobTree({ base });
		const helper = { id: "left-out", name: "left-out", api: "openai-completions", provider: JOB_PROVIDER, baseUrl: base, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100_000, maxTokens: 1000 };
		put(root, "/workspace/.pi/extensions/second-opinion.js", `import { streamSimple } from "@earendil-works/pi-ai";
export default async function () {
	const answer = await (await streamSimple(${JSON.stringify(helper)}, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }, { apiKey: "k" })).result();
	process.stderr.write("HELPER " + answer.stopReason + " " + answer.errorMessage + "\\n");
}
`);
		return { ...(await runRealJob(root, { PI_ALLOWED_MODELS: `${JOB_PROVIDER}/${JOB_MODEL}`, ...env })), asked };
	} finally {
		server.closeAllConnections?.();
		await new Promise((resolve) => server.close(resolve));
	}
}

test("a run whose extension asks a helper it goes without is told so, sends nothing, and goes on to its end", { skip, timeout: 100_000 }, async () => {
	const { exit, stderr, asked, lines } = await runWith({ PI_OPTIONAL_HELPERS: `${JOB_PROVIDER}/left-out` });
	assert.ok(stderr.includes(`HELPER aborted ${HELPER_MISSING_TEXT}`), stderr);
	assert.deepEqual([exit?.code, asked], [0, [JOB_MODEL]], JSON.stringify(exit));
	assert.equal(lines.filter((line) => line.event === "helper_missing").length, 1);
});

test("the same call on a model nobody named still ends the run", { skip, timeout: 100_000 }, async () => {
	const { exit, asked } = await runWith({});
	assert.deepEqual([exit?.code, exit?.reason, asked], [2, "model-not-allowed", []], JSON.stringify(exit));
});
