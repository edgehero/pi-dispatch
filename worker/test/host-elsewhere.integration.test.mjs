import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { enqueueHostRequest, hostRequestResultKey, hostRequestSlotKey, makeHostRequestsQueue, startHostRequestsWorker, waitHostRequest } from "../src/host-requests.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { makeResidentLog, makeTriggersCopy } from "../src/host-elsewhere.mjs";
import { residentLogPath } from "../src/resident-records.mjs";
import { HOST_LIMITS } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1359 (row 11, INT-HOST-REQUESTS) against a real Valkey: a copy of a triggers file and a log's read asked on a host's
// queue and answered by that host's own consumer over the real operations, the plan's job kept as every other, the apply's taken
// off the queue once answered with its answer kept apart for the console to read: the copy's text and the log's lines are not
// left in Valkey past their two minutes.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("work on other machines integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; work on other machines integration skipped locally";
const sha = (text) => createHash("sha256").update(text).digest("hex");

test("a copy and a log's read through a host's own consumer: the plan kept, the apply's text and lines taken off the queue and answered apart", { skip, timeout: 60_000 }, async (t) => {
	const host = `elsewhere-${randomBytes(6).toString("hex")}`;
	const connection = parseConnection(url);
	const queue = makeHostRequestsQueue(connection, { host });
	const redis = makeRedisClient(url);
	const dir = tempDir("elsewhere-int-");
	const triggersPath = join(dir, "triggers.json");
	const mine = `${JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }] }, null, 2)}\n`;
	nodeFs.writeFileSync(triggersPath, mine);
	nodeFs.mkdirSync(join(dir, "residents"), { recursive: true });
	nodeFs.writeFileSync(residentLogPath(dir, "triage", 3), "first\nLOG-LINE-CANARY\n");
	const operations = makeHostOperations({ host, elsewhere: { "triggers-copy": makeTriggersCopy({ host, triggersPath: () => triggersPath, tz: "UTC", supported: 23 }), "resident-log": makeResidentLog({ host, logsDir: () => dir }) } });
	const worker = startHostRequestsWorker({ connection, host, operations });
	t.after(async () => {
		await worker.close(true).catch(() => {});
		await queue.obliterate({ force: true }).catch(() => {});
		for (let i = 0; i < HOST_LIMITS.pendingMax; i++) await redis.del(hostRequestSlotKey(host, i));
		await queue.close().catch(() => {});
		redis.disconnect();
	});
	const ask = async (raw, timeoutMs) => {
		const id = randomBytes(16).toString("hex");
		assert.equal((await enqueueHostRequest(queue, { id, host, by: "alice", ...raw })).state, "pending");
		return { id, got: await waitHostRequest(queue, id, { timeoutMs, host, op: raw.op }) };
	};

	// The copy: its plan carries the facts, never the text, and its job stays as every plan's does.
	const theirs = `{"triggers":[{"on":{"type":"label","any":["pi"]},"run":{"kind":"github","flow":"fix"}},{"on":{"type":"label","any":["docs"]},"run":{"kind":"github","flow":"docs"}}]}\n`;
	const facts = { digest: sha(theirs), bytes: Buffer.byteLength(theirs), version: 1 };
	const plan = await ask({ op: "triggers-copy", phase: "plan", input: facts }, HOST_LIMITS.planWaitMs);
	assert.equal(plan.got.state, "done", JSON.stringify(plan.got));
	assert.equal(plan.got.result.state, "planned");
	assert.ok(await queue.getJob(plan.id), "a plan's job is kept, as every plan's");
	const applied = await ask({ op: "triggers-copy", phase: "apply", input: { ...facts, text: theirs }, expected: plan.got.result.digest }, HOST_LIMITS.applyWaitMs);
	assert.equal(applied.got.state, "done", JSON.stringify(applied.got));
	assert.equal(applied.got.result.state, "applied");
	assert.equal(nodeFs.readFileSync(triggersPath, "utf8"), theirs, "written byte for byte");
	assert.equal(await queue.getJob(applied.id), undefined, "the apply's job, which held the file's text, is gone");
	assert.ok((await redis.pttl(hostRequestResultKey(host, applied.id))) > 0, "its answer is kept apart, for its two minutes");
	assert.doesNotMatch(String(await redis.get(hostRequestResultKey(host, applied.id))), /docs/, "and holds no text of the file");

	// The log: its lines come back in the apply's answer, kept apart, and its job is gone.
	const listed = await ask({ op: "resident-log", phase: "plan", input: { name: "triage", segment: null } }, HOST_LIMITS.planWaitMs);
	assert.equal(listed.got.result.plan.current, 3);
	const read = await ask({ op: "resident-log", phase: "apply", input: { name: "triage", segment: null }, expected: listed.got.result.digest }, HOST_LIMITS.applyWaitMs);
	assert.deepEqual(read.got.result.plan.shown.lines, ["first", "LOG-LINE-CANARY"]);
	assert.equal(await queue.getJob(read.id), undefined, "the read's job, whose answer held the lines, is gone");
	assert.ok((await redis.pttl(hostRequestResultKey(host, read.id))) <= HOST_LIMITS.requestTtlMs, "its lines live no longer than the request");
	// BullMQ copies what a job returns into the queue's events stream, which outlives the job: none of the lines is there.
	const events = await redis.xrange(queue.keys.events, "-", "+");
	assert.ok(events.length > 0, "the stream the queue writes was read");
	assert.doesNotMatch(JSON.stringify(events), /LOG-LINE-CANARY/, "no log line in the events stream");
	assert.doesNotMatch(JSON.stringify(events), /"docs"/, "nor the copy's text");
});
