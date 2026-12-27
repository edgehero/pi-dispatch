/**
 * Offline proof of the `dispatcherStarts` capability (issue #1268) against the image's own runner code: a workflow file of
 * version 2 lets `dispatcher_wait` name starts of the reviewed list and propose one schedule. A name off the list, a name twice,
 * a target of the model's own and a proposal outside its bounds are refused; the accepted call is written as the wait file. A
 * version 1 file offers neither.
 *
 * No provider, no credential, no network. Run directly, as the image's conformance script runs it, it prints
 * `dispatcher starts capability holds`; the repository's tests import `dispatcherStartsProof` and judge the same.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDispatcherWait, readWorkflowFile } from "../../src/dispatcher-wait.mjs";

const OLD = { version: 1, minutes: [5, 60], events: [], checkpointMaxBytes: 1024 };
const NEW = { ...OLD, version: 2, starts: [{ name: "deep-look", kind: "investigation" }, { name: "upgrade", kind: "automation" }], propose: true };
const IDEA = { title: "Look an hour later", why: "Errors came late", schedule: "0 16 * * 1-5", task: "Read the errors" };

export async function dispatcherStartsProof({ root = mkdtempSync(join(tmpdir(), "pi-dispatcher-starts-")) } = {}) {
	const armed = (file, name) => {
		const [job, outbox] = [join(root, name, "job"), join(root, name, "outbox")];
		mkdirSync(job, { recursive: true });
		mkdirSync(outbox);
		writeFileSync(join(job, "workflow.json"), JSON.stringify(file));
		const tools = [];
		const wait = createDispatcherWait({ workflow: readWorkflowFile(job), outboxDir: outbox });
		for (const { factory } of wait.factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {} });
		return { tool: tools[0], wait, outbox };
	};
	try {
		const { tool, wait, outbox } = armed(NEW, "new");
		for (const bad of [{ start: ["elsewhere"] }, { start: ["upgrade", "upgrade"] }, { start: [{ name: "upgrade", issue: 7 }] }, { propose: { ...IDEA, model: "a/b" } }, { propose: { ...IDEA, schedule: "often" } }]) {
			const answer = await tool.execute("c", { next: "finish", ...bad });
			assert.equal(answer.isError, true, JSON.stringify(bad));
		}
		assert.equal(wait.state.digest, null, "a refused call writes nothing");
		const call = { next: "finish", start: ["deep-look", "upgrade"], propose: IDEA };
		assert.equal((await tool.execute("c", call)).terminate, true);
		assert.deepEqual(JSON.parse(readFileSync(join(outbox, "wait.json"), "utf8")), call);
		const old = armed(OLD, "old");
		for (const bad of [{ start: ["upgrade"] }, { propose: IDEA }]) assert.equal((await old.tool.execute("c", { next: "finish", ...bad })).isError, true, "a version 1 file offers neither");
		return true;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await dispatcherStartsProof();
	console.log("dispatcher starts capability holds");
}
