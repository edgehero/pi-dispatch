// Issue #1508 (REQ-WORKING-MARKER, DES-WORKING-MARKER): the issue's working marker. The processor asks for it on as the
// container starts and off when the run ends; the adapter (working-label.mjs) writes it, issues only, never throwing, and
// keeps it while another job of the issue runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runJob } from "../src/processor.mjs";
import { WORKING_LABEL } from "../src/parked.mjs";
import { forgeStatusOf, makeWorkingLabel } from "../src/working-label.mjs";

function fakeRedis() {
	let n = 0;
	const redis = { incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, ++n);
	redis.decr = async () => --n;
	redis.expire = async () => {};
	redis.get = async () => null;
	return redis;
}

/** The processor's deps with every call in one ordered list, the marker's included. */
function deps(overrides = {}) {
	const calls = [];
	const base = {
		redis: fakeRedis(),
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		mintToken: async () => (calls.push("mint"), "tok"),
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => (calls.push("run-container"), { code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		comment: async () => {},
		workingLabel: async (_job, on, { queueJobId, ran }) => calls.push(`working:${on}:${queueJobId}${on ? "" : `:${ran}`}`),
		queueJobId: "41",
		now: new Date("2026-07-16T10:00:00Z"),
	};
	return { deps: { ...base, ...overrides }, calls };
}

const issueJob = { kind: "github", repo: "acme/web", provider: "anthropic", model: "m", maxTurns: 20, target: { type: "issue", number: 12 } };

test("the marker goes on just before the container and comes off after the run, with the job's queue id", async () => {
	const { deps: d, calls } = deps();
	const r = await runJob(issueJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(calls.filter((c) => c !== "mint"), ["working:true:41", "run-container", "working:false:41:true"]);
});

test("it comes off on every way a run that started ends: a refusal after the start, a cancel, an infrastructure retry", async () => {
	for (const [name, exit, rejects] of [
		["policy exit", { code: 2, aborted: false, turns: 1, tokens: null }, false],
		["cancel", { code: null, aborted: true, abortReason: "operator-cancel", turns: 1, tokens: null }, false],
		["infrastructure exit", { code: 1, aborted: false, turns: 1, tokens: null }, true],
	]) {
		const { deps: d, calls } = deps({ runContainer: async () => (calls.push("run-container"), exit) });
		if (rejects) await assert.rejects(() => runJob(issueJob, d), undefined, name);
		else await runJob(issueJob, d);
		assert.deepEqual(calls.filter((c) => c.startsWith("working") || c === "run-container"), ["working:true:41", "run-container", "working:false:41:true"], name);
	}
});

test("a job refused before its container never puts it on, and still asks for it off as it ends", async () => {
	// Over the day's job cap: refused at the reserve, before the container.
	const { deps: d, calls } = deps({ caps: { day: 0, week: null, month: null } });
	const r = await runJob(issueJob, d);
	assert.notEqual(r.outcome, "completed");
	assert.equal(calls.includes("run-container"), false);
	assert.deepEqual(calls.filter((c) => c.startsWith("working")), ["working:false:41:false"], "the last job of the issue to end takes it off, a refused one too");
});

test("a throw before the container (a hold or a retry the pickup waits out) asks nothing of the marker", async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const { deps: d, calls } = deps({ prepareWorkspace: async () => { throw new InfraRetry("clone failed", { reason: "container-never-started" }); } });
	await assert.rejects(() => runJob(issueJob, d));
	assert.deepEqual(calls.filter((c) => c.startsWith("working")), []);
});

test("a park puts the parked marker on, then the working one comes off", async () => {
	const order = [];
	const { deps: d } = deps({
		prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }),
		promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1 }),
		parkedLabel: async (_j, on) => order.push(`parked:${on}`),
		workingLabel: async (_j, on) => order.push(`working:${on}`),
		sessionsDir: "/srv/pi-sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason: "awaiting-input" }),
	});
	const r = await runJob({ ...issueJob, resume: true, awaitInput: true }, d);
	assert.equal(r.reason, "awaiting-input");
	assert.deepEqual(order, ["working:true", "parked:true", "working:false"]);
});

test("a pull request, a local job and a job with no target get no marker call at all", async () => {
	for (const job of [{ ...issueJob, target: { type: "pull_request", number: 7 } }, { ...issueJob, kind: "local", target: undefined }]) {
		const { deps: d, calls } = deps();
		await runJob(job, d);
		assert.deepEqual(calls.filter((c) => c.startsWith("working")), [], JSON.stringify(job.target));
	}
});

test("a marker that throws or never answers changes nothing about the run", async () => {
	const thrown = deps({ workingLabel: async () => { throw new Error("forge down"); } });
	assert.equal((await runJob(issueJob, thrown.deps)).outcome, "completed");
	const hung = deps({ workingLabel: () => new Promise(() => {}), workingLabelBoundMs: 20 });
	const started = Date.now();
	assert.equal((await runJob(issueJob, hung.deps)).outcome, "completed");
	assert.ok(Date.now() - started < 5_000, "bounded: neither the start nor the end waits on a forge that does not answer");
});

// -- the adapter ------------------------------------------------------------------------------------------------------

function adapter({ running = async () => false, host = {}, auth, log = [], draft = async () => true } = {}) {
	const writes = [];
	const setParkedLabel = host.setParkedLabel ?? (async (_job, target, on, token, label) => writes.push({ number: target.number, on, token, label }));
	const forgeHost = { setParkedLabel, ...(host.readItem ? { readItem: host.readItem } : {}) };
	const working = makeWorkingLabel({
		forgeFor: (job) => (job?.kind === "github" ? { host: forgeHost } : null),
		ensureAuth: async () => auth ?? { mintToken: async () => "tok" },
		draftReplyMayPost: draft,
		itemRunning: running,
		log: (event, fields) => log.push([event, fields]),
		readBoundMs: 30,
	});
	return { working, writes, log };
}

test("the adapter writes pi-working by name on an issue, on and off", async () => {
	const { working, writes } = adapter();
	await working(issueJob, true, { queueJobId: "41" });
	await working(issueJob, false, { queueJobId: "41" });
	assert.equal(WORKING_LABEL, "pi-working");
	assert.deepEqual(writes, [{ number: 12, on: true, token: "tok", label: "pi-working" }, { number: 12, on: false, token: "tok", label: "pi-working" }]);
});

test("it stays on while another job of the issue runs, asked by the issue's work item with the asking job left out", async () => {
	const asked = [];
	const { working, writes, log } = adapter({ running: async (items, { except }) => (asked.push([[...items], except]), true) });
	await working(issueJob, false, { queueJobId: "41" });
	assert.deepEqual(asked, [[["github:acme/web#12"], "41"]]);
	assert.deepEqual(writes, [], "kept");
	assert.deepEqual(log, [["working_label_kept", { jobId: "41" }]]);
	// The add never asks.
	await working(issueJob, true, { queueJobId: "41" });
	assert.equal(asked.length, 1);
	assert.equal(writes.length, 1);
});

test("a read of the running jobs that fails or does not answer takes the marker off, and says which", async () => {
	for (const [running, code] of [[async () => { throw Object.assign(new Error("x"), { code: "queues-unread" }); }, "queues-unread"], [() => new Promise(() => {}), "timeout"]]) {
		const { working, writes, log } = adapter({ running });
		await working(issueJob, false, { queueJobId: "41" });
		assert.deepEqual(writes.map((w) => w.on), [false], code);
		assert.deepEqual(log, [["working_label_read_failed", { jobId: "41", code }]]);
	}
});

test("a forge that refuses the write is logged by its status alone, and the adapter never throws", async () => {
	const secret = "token ghs_should_never_be_logged";
	const { working, log } = adapter({ host: { setParkedLabel: async () => { throw Object.assign(new Error(secret), { status: 403 }); } } });
	await working(issueJob, true, { queueJobId: "41" });
	assert.deepEqual(log, [["working_label_failed", { jobId: "41", on: true, forge: "github", status: 403 }]]);
	assert.equal(JSON.stringify(log).includes("ghs_"), false);
	assert.equal(forgeStatusOf(new Error("forgejo-host: POST /x returned 422")), 422);
	assert.equal(forgeStatusOf(new Error("no status here")), null);
	const mintFails = adapter({ auth: { mintToken: async () => { throw new Error("mint"); } } });
	await mintFails.working(issueJob, true);
	assert.equal(mintFails.log[0][0], "working_label_failed");
	const lookupThrows = makeWorkingLabel({ forgeFor: () => { throw new Error("boom"); }, ensureAuth: async () => null, itemRunning: async () => false });
	await lookupThrows(issueJob, true);
});

test("no write for a pull request, a forge with no host, an answer draft, a task draft or a draft whose source changed", async () => {
	const { working, writes } = adapter({ draft: async (job) => job.console === undefined });
	await working({ ...issueJob, target: { type: "pull_request", number: 7 } }, true);
	await working({ ...issueJob, kind: "local" }, true);
	await working({ ...issueJob, answerDraft: true }, true);
	await working({ ...issueJob, purpose: "answer-draft" }, true);
	await working({ ...issueJob, console: { draftRunId: "d" } }, true);
	assert.deepEqual(writes, []);
});

test("a job that never put the marker on reads the issue first and writes only where the marker is", async () => {
	for (const [readItem, expected, why] of [
		[async () => ({ labels: ["pi:fix"] }), [], "no marker: no write"],
		[async () => ({ labels: ["pi:fix", "pi-working"] }), [false], "a marker another job left: off"],
		[async () => { throw new Error("read failed"); }, [false], "a read that fails writes"],
	]) {
		const { working, writes } = adapter({ host: { readItem } });
		await working(issueJob, false, { queueJobId: "41", ran: false });
		assert.deepEqual(writes.map((w) => w.on), expected, why);
	}
	// A job that put it on removes without reading.
	const { working, writes } = adapter({ host: { readItem: async () => { throw new Error("must not read"); } } });
	await working(issueJob, false, { queueJobId: "41", ran: true });
	assert.deepEqual(writes.map((w) => w.on), [false]);
});
