import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readDoneMeans } from "../../../worker/src/finish-line.mjs";
import { parseExitDoneMeansDigest } from "../../../worker/src/run-history.mjs";
import { chatServer, jobTree, runRealJob } from "./helpers/real-job.mjs";

/**
 * Issue #1568, end to end: the real run-job.mjs with the real pi, whose model calls `done_means`; what the worker then reads off the
 * exit line and the file is what pi wrote down. Gated like loaded.integration.test.mjs.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`done_means is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const LINES = ["A key gets 60 exports a minute", "At the limit the answer says when to try again"];
/** The job's tree with its session file, which the worker stages before a container starts. */
const tree = (server) => { const root = jobTree({ base: server.base }); writeFileSync(join(root, "session", "current.jsonl"), ""); return root; };
const call = (lines) => ({ toolCall: { name: "done_means", arguments: { lines } } });

test("pi writes down when its task is done, and a completed run hands over the first list alone, on its exit line", { skip }, async () => {
	const server = await chatServer({ replies: [call(LINES), call(["something easier"]), { content: "done" }] });
	try {
		const root = tree(server);
		const { exit, lines, stderr, code } = await runRealJob(root, { PI_DONE_MEANS: "1", PI_SESSION_FILE: "/session/current.jsonl" });
		assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
		assert.deepEqual(exit.loaded.tools.job, ["done_means"], "named as the job's own tool");
		const digest = parseExitDoneMeansDigest(lines.map((line) => JSON.stringify(line)).join("\n"));
		assert.equal(digest, exit.doneMeansDigest);
		assert.deepEqual(readDoneMeans({ dir: join(root, "session"), digest }), { lines: LINES });
	} finally {
		await server.close();
	}
});

test("a job that was not asked for one has no such tool and hands over nothing", { skip }, async () => {
	const server = await chatServer({ replies: [{ content: "done" }] });
	try {
		const root = tree(server);
		for (const env of [{ PI_SESSION_FILE: "/session/current.jsonl" }, { PI_DONE_MEANS: "1" }]) {
			const { exit, code, stderr } = await runRealJob(root, env);
			assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
			assert.deepEqual([exit.loaded.tools.job, Object.hasOwn(exit, "doneMeansDigest")], [[], false], JSON.stringify(env));
		}
		assert.equal(existsSync(join(root, "session", "done-means.json")), false);
	} finally {
		await server.close();
	}
});
