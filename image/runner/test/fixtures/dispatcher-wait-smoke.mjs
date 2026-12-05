/**
 * Offline proof of the `dispatcherWorkflow` capability (issue #789) against the image's own runner code: a workflow step's
 * `dispatcher_wait` tool, armed from the host's reviewed waits on /job, holds a call to those waits, writes the accepted
 * call as the wait file, ends the run, and hands the runner the file's sha256 for the signed exit line. A malformed or
 * linked workflow file refuses, and the runner reads the file only beside the read-only marker.
 *
 * No provider, no credential, no network. Run directly, as the image's conformance script runs it, it prints
 * `dispatcher workflow capability holds`; the repository's tests import `dispatcherWaitProof` and judge the same.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDispatcherWait, readWorkflowFile, DISPATCHER_WAIT_TOOL } from "../../src/dispatcher-wait.mjs";
import { watchToolOptions } from "../../src/watch.mjs";

const RUN_JOB = fileURLToPath(new URL("../../run-job.mjs", import.meta.url));

export async function dispatcherWaitProof({ root = mkdtempSync(join(tmpdir(), "pi-dispatcher-wait-")) } = {}) {
	try {
		const job = join(root, "job");
		const outbox = join(root, "outbox");
		mkdirSync(job);
		mkdirSync(outbox);
		assert.equal(readWorkflowFile(job), null, "no file: no workflow step");
		writeFileSync(join(job, "workflow.json"), JSON.stringify({ version: 1, minutes: [5, 60], events: ["checkout-errors"], checkpointMaxBytes: 1024 }));
		const workflow = readWorkflowFile(job);
		assert.deepEqual(workflow, { minutes: [5, 60], events: ["checkout-errors"], checkpointMaxBytes: 1024 });
		const tools = [];
		const wait = createDispatcherWait({ workflow, outboxDir: outbox });
		for (const { factory } of wait.factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {} });
		assert.deepEqual(tools.map((t) => t.name), [DISPATCHER_WAIT_TOOL]);
		const [tool] = tools;
		for (const bad of [{ next: "wait", minutes: 4 }, { next: "wait", events: ["elsewhere"] }, { next: "run" }, { next: "finish", checkpoint: { notes: "x".repeat(2000) } }, { next: "wait", url: "http://x" }]) {
			const answer = await tool.execute("c", bad);
			assert.equal(answer.isError, true, JSON.stringify(bad));
			assert.notEqual(answer.terminate, true);
		}
		assert.equal(wait.state.digest, null, "a refused call writes nothing");
		const answer = await tool.execute("c", { next: "wait", minutes: 30, events: ["checkout-errors"], checkpoint: { notes: "p95 is fine", facts: ["deploy 512"] } });
		assert.equal(answer.terminate, true, "the accepted call ends the run");
		const bytes = readFileSync(join(outbox, "wait.json"));
		assert.equal(wait.state.digest, createHash("sha256").update(bytes).digest("hex"), "the digest is of the exact bytes written");
		assert.deepEqual(JSON.parse(bytes), { next: "wait", minutes: 30, events: ["checkout-errors"], checkpoint: { notes: "p95 is fine", facts: ["deploy 512"] } });
		assert.ok(watchToolOptions([], [], wait.names).tools.includes(DISPATCHER_WAIT_TOOL), "the read-only allow list carries the tool");
		writeFileSync(join(job, "workflow.json"), JSON.stringify({ version: 1, minutes: [1, 60], events: [], checkpointMaxBytes: 1024 }));
		assert.throws(() => readWorkflowFile(job), /malformed/, "a wait under five minutes is no reviewed workflow");
		rmSync(join(job, "workflow.json"));
		writeFileSync(join(root, "elsewhere.json"), JSON.stringify({ version: 1, minutes: [5, 60], events: [], checkpointMaxBytes: 1024 }));
		symlinkSync(join(root, "elsewhere.json"), join(job, "workflow.json"));
		assert.throws(() => readWorkflowFile(job), /regular file/, "a linked file refuses");
		const runner = readFileSync(RUN_JOB, "utf8");
		assert.match(runner, /readWorkflowFile\(JOB_DIR\)/, "the runner reads the waits from /job");
		assert.match(runner, /workflowInput && \(!watchReadOnly/, "only beside the read-only marker");
		assert.match(runner, /waitDigest: dispatcherWait\.state\.digest/, "the digest rides the exit line");
		return true;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await dispatcherWaitProof();
	console.log("dispatcher workflow capability holds");
}
