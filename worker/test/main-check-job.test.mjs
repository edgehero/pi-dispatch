import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1581: a test of main through the real pickup, prepare and processor: which commit it gets, what it is told, with which token, and what becomes of its word.
let mods;
let importError;
try {
	const [{ makeProcessor }, { prepareGithubWorkspace }, { enqueueMainCheckJob, enqueueForgeJob, makeQueue }] = await Promise.all([import("../src/index.mjs"), import("../src/prepare-github.mjs"), import("../src/queue.mjs")]);
	mods = { makeProcessor, prepareGithubWorkspace, enqueueMainCheckJob, enqueueForgeJob, makeQueue };
} catch (error) { importError = error; }
if (!mods && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`the job of a test of main is REQUIRED here but the worker could not import.\n${importError}`);
const skip = mods ? false : `worker dependencies unavailable (node ${process.version}); CI runs these`;
const NOW = Date.UTC(2026, 11, 25, 12);
const [ASKED, NEWEST] = ["a".repeat(40), "b".repeat(40)];
const JOB = { kind: "github", repo: "acme/web", cron: true, flow: "smoke", task: "Test the login.", trigger: { id: "works" }, mainCheck: { head: ASKED }, provider: "openai", model: "m", maxTurns: 30 };

async function pickUp({ head = NEWEST, file = { v: 1, head: NEWEST, result: "failed", what: ["Export answers 500"] }, digest = undefined, code = 0, parts = null, capabilities = null } = {}) {
	const jobDir = tempDir("pi-main-job-");
	const seen = { ops: [], minted: [], said: [], logs: [], records: [], begun: [] };
	const redis = { incr: async () => 1, decr: async () => 0, expire: async () => {}, get: async () => null, set: async () => "OK", del: async () => 1 };
	const job = { id: "main-works-aaaaaaa-x", name: "github", attemptsMade: 0, opts: { attempts: 1 }, timestamp: NOW, data: structuredClone(JOB), moveToDelayed: async () => seen.ops.push("delay") };
	const result = await mods.makeProcessor({
		redis, now: () => NOW, cancelJob: () => {}, stopContainer: async () => {}, projects: () => [], timeoutMs: 100_000, pauseHold: () => null, recordRun: (entry) => seen.records.push(entry),
		getSettings: () => ({ provider: "openai", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		deps: {
			now: new Date(NOW), log: (event) => seen.logs.push(event), comment: async () => seen.ops.push("comment"), cleanup: async () => {}, isDefaultBranchProtected: async () => true,
			mintToken: async (ask) => (seen.minted.push(ask.permissions), "tok"),
			mainChecks: { begin: async (data, id) => (seen.begun.push([data.mainCheck.head, id]), head), said: async (word) => seen.said.push(word), ...(parts !== null && { partsFor: () => parts }) },
			...(capabilities !== null && { imagePreflight: async () => ({ ok: true, piVersion: "1.12.0", capabilities }) }),
			prepareWorkspace: async (data) => {
				const out = await mods.prepareGithubWorkspace(data, "tok", { jobDir, git: async () => "", resolveDefaultBranchSha: async () => assert.fail("the commit is the state's"), materialize: async () => ({ written: [], skipped: 0 }) });
				mkdirSync(join(jobDir, "session"), { recursive: true });
				return { ...out, live: { hostDir: join(jobDir, "session") } };
			},
			runContainer: async ({ prepared } = {}) => {
				seen.ops.push("container");
				seen.parts = prepared?.mainParts;
				const text = `${JSON.stringify(file)}\n`;
				if (file !== null) writeFileSync(join(jobDir, "session", "main-verdict.json"), text);
				return { code, aborted: false, turns: 1, exitAuth: "verified", exitReason: null, ...(file !== null && { mainVerdictDigest: digest ?? createHash("sha256").update(text).digest("hex") }) };
			},
		},
	})(job, "lock-token", new AbortController().signal);
	return { result, jobDir, ...seen };
}

test("it tests the newest commit seen, with a token that reads, and its word reaches the look at main", { skip }, async () => {
	const w = await pickUp();
	assert.equal(w.result.outcome, "completed", JSON.stringify(w.result));
	assert.deepEqual(w.begun, [[ASKED, "main-works-aaaaaaa-x"]]);
	assert.deepEqual(w.minted[0], { contents: "read", metadata: "read" });
	const prompt = readFileSync(join(w.jobDir, "prompt.md"), "utf8");
	assert.match(prompt, new RegExp(`commit ${NEWEST}[\\s\\S]*Test the login\\.[\\s\\S]*main_verdict[\\s\\S]*Use the "smoke" skill`));
	assert.doesNotMatch(prompt, /pi\/issue-cron|open a pull request/i);
	assert.deepEqual(JSON.parse(readFileSync(join(w.jobDir, "event.json"), "utf8")), { event: "after_merge", repository: { full_name: "acme/web" }, main: { id: "works", head: NEWEST } });
	assert.equal(w.said.length, 1);
	assert.deepEqual([w.said[0].id, w.said[0].jobId, w.said[0].said], ["works", "main-works-aaaaaaa-x", { result: "failed", what: ["Export answers 500"] }]);
});

test("one that is no longer asked for ends free, with its own reason", { skip }, async () => {
	const w = await pickUp({ head: null });
	assert.deepEqual([w.result.outcome, w.result.reason, w.result.budgetReserved], ["policy", "main-check-not-needed", false]);
	assert.deepEqual([w.ops, w.minted, w.said], [[], [], []]);
	assert.equal(w.records.length, 1);
});

test("no word, a file of another commit and one that is not the digest's say nothing", { skip }, async () => {
	assert.deepEqual((await pickUp({ file: null })).said, []);
	for (const over of [{ digest: "0".repeat(64) }, { file: { v: 1, head: ASKED, result: "passed", what: [] } }]) {
		const w = await pickUp(over);
		assert.deepEqual([w.said, w.logs.includes("main_verdict_file_refused")], [[], true], JSON.stringify(over));
	}
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the queue of a test of main REQUIRES VALKEY_TEST_URL");
test("its job is added once and never retried, and the job of the task that fixes main goes before the ones that wait", { skip: skip || (url ? false : "VALKEY_TEST_URL not set") }, async (t) => {
	const { parseConnection } = await import("../src/connection.mjs");
	const queue = mods.makeQueue(parseConnection(url, { failFast: true }), { name: `pi-main-${randomBytes(5).toString("hex")}` });
	t.after(async () => { await queue.obliterate({ force: true }).catch(() => {}); await queue.close(); });
	const id = `main-works-aaaaaaa-${NOW.toString(36)}`;
	await mods.enqueueMainCheckJob(queue, JOB, id);
	await mods.enqueueMainCheckJob(queue, JOB, id);
	const [job, ...more] = await queue.getJobs(["waiting"]);
	assert.deepEqual([job.id, job.opts.attempts, more.length], [id, 1, 0]);
	for (const bad of [{ ...JOB, mainCheck: { head: "main" } }, { ...JOB, cron: undefined }]) await assert.rejects(mods.enqueueMainCheckJob(queue, bad, id), /invalid test of main/);
	const label = (number) => ({ repo: "acme/web", target: { type: "issue", number, title: "t", body: "b" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: `d-${number}`, sender: {}, matched: { index: 0, type: "label", label: "pi:fix" } } });
	await mods.enqueueForgeJob(queue, "github", label(1));
	await mods.enqueueForgeJob(queue, "github", label(2), { first: true });
	assert.deepEqual((await queue.getWaiting()).map((j) => j.data.target?.number ?? "main"), [2, "main", 1]);
});

const PARTS = [{ id: "checkout", name: "Checkout", test: "order something and pay" }, { id: "exports", name: "Exports" }];
const CAPS = ["mainVerdict", "exitAuth", "transcriptStderr"];
test("issue #1668: an image that can is asked about each part, and its words reach the look at main", { skip }, async () => {
	const rows = [{ id: "checkout", result: "broke", what: "pay answers 500" }, { id: "exports", result: "not-tested" }];
	const file = { v: 1, head: NEWEST, result: "failed", what: ["Pay answers 500"], parts: rows };
	const w = await pickUp({ parts: PARTS, capabilities: [...CAPS, "mainParts"], file });
	assert.match(readFileSync(join(w.jobDir, "prompt.md"), "utf8"), /- Checkout: order something and pay\n- Exports\n[\s\S]*not-tested/);
	assert.deepEqual(w.said[0].said, { result: "failed", what: ["Pay answers 500"], parts: rows });
	const lost = await pickUp({ parts: PARTS, capabilities: [...CAPS, "mainParts"], file: { v: 1, head: NEWEST, result: "passed", what: [] } });
	assert.deepEqual([lost.said, lost.logs.includes("main_verdict_file_refused")], [[], true], "a file with no word of the parts it was asked about is not taken for one");
});

test("issue #1668: an older image tests as it always did, and the look at main hears that nobody asked it", { skip }, async () => {
	const w = await pickUp({ parts: PARTS, capabilities: CAPS });
	assert.equal(w.result.outcome, "completed", JSON.stringify(w.result));
	assert.doesNotMatch(readFileSync(join(w.jobDir, "prompt.md"), "utf8"), /Checkout|not-tested/);
	assert.deepEqual(w.said[0].said, { result: "failed", what: ["Export answers 500"], partless: true });
	assert.deepEqual((await pickUp({ parts: [], capabilities: CAPS })).said[0].said, { result: "failed", what: ["Export answers 500"] }, "a project without parts is told nothing");
});
