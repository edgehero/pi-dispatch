import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMainVerdict } from "../../../worker/src/main-check.mjs";
import { parseExitMainVerdictDigest } from "../../../worker/src/run-history.mjs";
import { chatServer, jobTree, runRealJob } from "./helpers/real-job.mjs";

/**
 * Issue #1581, end to end: the real run-job.mjs with the real pi, whose model calls `main_verdict`; what the worker then reads off the
 * exit line and the file is what the test said of its commit. Gated like loaded.integration.test.mjs.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`main_verdict is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const HEAD = "0123456789abcdef0123456789abcdef01234567";
/** The job's tree with its session file, which the worker stages before a container starts. */
const tree = (server) => { const root = jobTree({ base: server.base }); writeFileSync(join(root, "session", "current.jsonl"), ""); return root; };
const call = (args) => ({ toolCall: { name: "main_verdict", arguments: args } });

test("a test of main says its result once, and a completed run hands over the first word, on its exit line", { skip }, async () => {
	const server = await chatServer({ replies: [call({ result: "failed", what: ["Export answers 500"] }), call({ result: "passed" }), { content: "done" }] });
	try {
		const root = tree(server);
		const { exit, lines, stderr, code } = await runRealJob(root, { PI_MAIN_CHECK: HEAD, PI_SESSION_FILE: "/session/current.jsonl" });
		assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
		assert.deepEqual(exit.loaded.tools.job, ["main_verdict"], "named as the job's own tool");
		const digest = parseExitMainVerdictDigest(lines.map((line) => JSON.stringify(line)).join("\n"));
		assert.equal(digest, exit.mainVerdictDigest);
		assert.deepEqual(readMainVerdict({ dir: join(root, "session"), digest, head: HEAD }), { result: "failed", what: ["Export answers 500"] });
	} finally {
		await server.close();
	}
});

test("a test that never says it hands over nothing, and a job that is no such test has no such tool", { skip }, async () => {
	const server = await chatServer({ replies: [{ content: "I could not deploy" }] });
	try {
		const root = tree(server);
		for (const [env, tools] of [[{ PI_MAIN_CHECK: HEAD, PI_SESSION_FILE: "/session/current.jsonl" }, ["main_verdict"]], [{ PI_SESSION_FILE: "/session/current.jsonl" }, []]]) {
			const { exit, code, stderr } = await runRealJob(root, env);
			assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
			assert.deepEqual([exit.loaded.tools.job, Object.hasOwn(exit, "mainVerdictDigest")], [tools, false], JSON.stringify(env));
		}
		assert.equal(existsSync(join(root, "session", "main-verdict.json")), false);
	} finally {
		await server.close();
	}
});
