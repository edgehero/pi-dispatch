import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { readModelCooldown } from "../src/model-failover.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { limitMayRepeatTools } from "../src/subscription-limit.mjs";
import { makeSubscriptionRuntime } from "../src/subscription-runtime.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

// Issue #1592: a job that met its subscription's limit after it used its tools is never started again from the beginning.
// Since issue #1845 not where a fresh reading of the plan shows room either, or where another session than the root used them. Through the worker's own processor and the real runtime's `observe`; the
// provider's answers, the credential store and Valkey are fakes, and no container and no network is used.

const NOW = 1_800_000_000_000;
const claude = { connectionId: "claude", provider: "anthropic", ownerHost: "h", accountGroup: "g", generation: 2, adapter: "anthropic-claude" };
const chatgpt = { ...claude, connectionId: "chatgpt", provider: "openai", adapter: "openai-chatgpt" };
const tokens = { input: 10, output: 5, cost: 0.25, metered: true, calls: 1, sessions: 1 };
const refused = (patch = {}, failure = {}) => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true, replaySafe: false, turns: 3, tokens, providerFailure: { kind: "rate-limited", subscriptionProvider: "anthropic", ...failure }, ...patch });

/** The plan's reading: a state, or a fault of the read, of the write that voids the old reading, or of the credential. */
function world({ snapshot = claude, plan = "exhausted", fail = null, answer = refused(), data = {}, deps = {}, id = "gh-1", redis = modelSelectionRedis() } = {}) {
	const said = [], logs = [], records = [], delayed = [];
	let starts = 0;
	const real = makeSubscriptionRuntime({
		now: () => NOW,
		lookup: () => ({ api: "anthropic-messages", baseUrl: "https://api.anthropic.com" }),
		auth: {
			check: async (provider) => (provider === snapshot.provider ? { ok: true, managed: true, ...snapshot } : { ok: true, managed: false }),
			status: async () => [{ ...snapshot, id: snapshot.connectionId, active: true }],
			usage: async () => {
				if (fail === "read") throw Object.assign(new Error("usage"), { code: "auth-usage-unavailable", transient: true });
				return { kind: "observation", ...snapshot, payload: {}, observedAt: NOW };
			},
		},
		quota: {
			invalidate: async () => { if (fail === "record") throw new Error("ECONNRESET"); return { ok: true }; },
			read: async () => ({ version: 1 }),
			record: async () => ({ ok: true, status: { state: plan, windows: [], bindingValid: true } }),
		},
	});
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: snapshot.provider, model: "m", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (record) => records.push(record),
		deps: {
			imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover"] }), now: new Date(NOW), mintToken: async () => "token", isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async (_job, text) => said.push(text), log: (event, fields) => logs.push([event, fields]),
			runContainer: async () => { starts++; return answer; },
			subscriptionRuntime: { inspectPolicy: async () => ({ ok: true }), check: async () => ({ ok: true, managed: [] }), prepare: async () => ({ ok: true, managed: true, snapshots: [snapshot] }), validate: async () => true, observe: real.observe },
			...deps,
		},
	});
	const queued = { queueName: "github", id, timestamp: NOW, attemptsMade: 0, name: "github", opts: { attempts: 2 }, data: { kind: "github", repo: "org/repo", provider: snapshot.provider, model: "m", models: [`${snapshot.provider}/m`], target: { type: "issue", number: 1 }, ...data }, moveToDelayed: async (until) => delayed.push(until) };
	return {
		redis, said, logs, delayed, once: () => processor(queued, "lock", new AbortController().signal), starts: () => starts, record: () => buildRecord(records.at(-1)),
		/** The queue's own rule: a job whose attempt threw is run again, once here; a returned result is its end. */
		async run() {
			for (let attempt = 0; attempt < 2; attempt++) {
				queued.attemptsMade = attempt;
				try { return { result: await processor(queued, "lock", new AbortController().signal) }; }
				catch (error) { if (attempt === 1) return { error }; }
			}
		},
	};
}

const ENDS = [
	["the read confirms the limit", { plan: "exhausted" }],
	["the read fails", { fail: "read" }],
	["the refusal cannot be recorded", { fail: "record" }],
	["the reading names no state", { plan: "unknown" }],
	["the read shows room", { plan: "available" }],
	["another session than the root may have used tools", { answer: refused({ toolsStarted: false }) }],
	["the image does not say whether tools ran", { answer: refused({ toolsStarted: undefined }) }],
	["a ChatGPT plan's coded refusal", { snapshot: chatgpt, answer: refused({}, { kind: "quota-exhausted", subscriptionProvider: "openai", subscriptionCode: "usage_limit_reached", resetAt: NOW + 120_000 }) }],
	["a ChatGPT throttle that names no connection", { snapshot: chatgpt, answer: refused({}, { subscriptionProvider: undefined }) }],
	["a ChatGPT refusal with no code this worker knows", { snapshot: chatgpt, answer: refused({}, { kind: "quota-exhausted", subscriptionProvider: undefined }) }],
];
for (const [name, setup] of ENDS) test(`a limit after tools ends the job, once, with its cost: ${name}`, async () => {
	const w = world(setup);
	const { result } = await w.run();
	assert.equal(w.starts(), 1, "one container");
	assert.deepEqual([result?.outcome, result?.reason], ["failed", "subscription-limit-after-tools"]);
	const record = w.record();
	assert.deepEqual([record.outcome, record.reason, record.budgetReserved, record.tokens.cost, record.turns], ["failed", "subscription-limit-after-tools", true, 0.25, 3], "the record keeps what the run cost");
	assert.equal(w.said.length, 1, "one comment");
	assert.match(w.said[0], /not started again from the beginning/);
	assert.notEqual(await readModelCooldown(w.redis, `${(setup.snapshot ?? claude).provider}/m`, { now: () => NOW }), null, "the model cools down for the jobs after it");
});

const AGAIN = [
	["no tool was used", { answer: refused({ toolsStarted: false, replaySafe: true }) }],
	["no tool was used and the plan shows room", { plan: "available", answer: refused({ toolsStarted: false, replaySafe: true }) }],
	["no tool was used and the read fails", { fail: "read", answer: refused({ toolsStarted: false, replaySafe: true }) }],
	["the limit is another provider's, which this job pays with a key", { answer: refused({}, { subscriptionProvider: "openai" }) }],
	["the line is not verified", { answer: refused({ exitAuth: "unverified" }) }],
	["the line names another exit than the container's", { answer: refused({ exitLineCode: 2 }) }],
	["a fault that is no limit", { answer: refused({}, { kind: "unavailable" }) }],
];
for (const [name, setup] of AGAIN) test(`today's retry stays: ${name}`, async () => {
	const w = world(setup);
	const { result, error } = await w.run();
	assert.equal(result, undefined);
	assert.ok(["InfraRetry", "DelayedError"].includes(error.name), error.name);
	assert.deepEqual(w.said, [], "an attempt that is run again says nothing");
	assert.notEqual(w.record().reason, "subscription-limit-after-tools");
});

test("a step that fails beside a limit takes none of the others with it, also where the plan shows room", async () => {
	const redis = modelSelectionRedis();
	const eval_ = redis.eval;
	redis.eval = async (script, count, key, ...rest) => { if (key.startsWith("dispatch:model-cooldown:")) throw Object.assign(new Error("reset"), { code: "ECONNRESET" }); return eval_(script, count, key, ...rest); };
	const stands = world({ redis });
	assert.equal((await stands.run()).result?.reason, "subscription-limit-after-tools", "a cooldown that cannot be written does not start the job again");
	assert.deepEqual(stands.logs.filter(([event]) => event === "provider_failure_unrecorded"), [["provider_failure_unrecorded", { jobId: "gh-1", reason: "error" }]], "a fixed word, never the error's own");
	const room = world({ redis, plan: "available" });
	assert.equal((await room.run()).result?.reason, "subscription-limit-after-tools", "what the tools did stands, whatever the plan shows (issue #1845)");
});

test("a recovery that starts while the plan is still full waits for free, and its one attempt is still there after", async () => {
	for (const stage of ["check", "prepare"]) {
		let full = true;
		const wait = { ok: false, managed: true, wait: "subscription-quota", until: NOW + 3_600_000, connection: "claude" };
		const w = world({
			id: "gh-1.r1",
			answer: { code: 0, aborted: false },
			data: { recover: true, recoveryOf: "gh-1", recovery: 1, trigger: { deliveryId: "d1" } },
			deps: {
				hostName: "h1",
				imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["recover", "exitAuth", "modelPolicy", "modelFailover"] }),
				workspaceCheckpointer: {
					readManifest: async () => ({ ok: true, manifest: { v: 1, runId: "gh-1", seq: 4, attempt: 1, host: "h1", kind: "exit", workspace: { commit: "c".repeat(40), baseSha: "b".repeat(40), objectFormat: "sha1" }, piVersion: "1.2.0", venue: "local", provider: "anthropic", model: "m" }, transcriptPath: "/s/t.jsonl" }),
					restore: async () => ({ written: 1, removed: 0 }), remove: async () => ({ removed: true }), baseSourceUrl: () => "file:///s/repo.git",
				},
				runBudgetLedger: { claimSlot: async () => "carried", nextSeq: async () => 2, settleCrashed: async () => ({ settled: [] }), remove: async () => ({ ok: true }) },
				readCheckpointPointer: async () => ({ v: 1, host: "h1", seq: 4, attempt: 1, at: 1, jobDir: "j" }), removeCheckpointPointer: async () => true, enqueueRecovery: async () => ({ enqueued: false, reason: "cap" }),
				stageRecovered: async () => ({ hostDir: "/j/session", key: null, resume: true, reason: "recovered", bytes: 1 }), resetTrustPaths: async () => ({ deleted: 0, written: 0 }), baseHasExtensions: async () => false,
				prepareWorkspace: async () => ({ workspace: "/w", workspaceDir: "/w", jobDir: "/j", sha: "b".repeat(40) }),
				subscriptionRuntime: { inspectPolicy: async () => ({ ok: true }), check: async () => (full && stage === "check" ? wait : { ok: true, managed: [] }), prepare: async () => (full ? wait : { ok: true, managed: true, snapshots: [claude] }), validate: async () => true, observe: async () => undefined },
			},
		});
		for (let i = 0; i < 3; i++) await assert.rejects(w.once(), { name: "DelayedError" }, `${stage}: a wait, never a failed attempt`);
		assert.deepEqual([w.starts(), w.delayed.length, w.said], [0, 3, []], stage);
		full = false;
		const result = await w.once();
		assert.equal(result.outcome, "completed", `${stage}: ${JSON.stringify(result)}`);
		assert.equal(w.starts(), 1);
	}
});

test("a job whose container runs no agent session has no tools to repeat, whatever its line leaves out", () => {
	const line = refused({ toolsStarted: undefined });
	assert.equal(limitMayRepeatTools({ kind: "github" }, line), true);
	for (const field of ["council", "taskDraft", "fixDraft", "modelPoolCheck"]) assert.equal(limitMayRepeatTools({ kind: "local", [field]: {} }, line), false, field);
	assert.equal(limitMayRepeatTools({}, { ...line, toolsStarted: false, replaySafe: true }), false);
	assert.equal(limitMayRepeatTools({}, { ...line, toolsStarted: false }), true, "a session beside the root may have used tools (issue #1845)");
	for (const field of ["council", "taskDraft"]) assert.equal(limitMayRepeatTools({ kind: "local", [field]: {} }, { ...line, toolsStarted: false }), false, field);
	assert.equal(limitMayRepeatTools({}, { ...line, providerFailure: { kind: "unavailable" } }), false);
	assert.equal(limitMayRepeatTools({}, { ...line, providerFailure: null }), false);
});
