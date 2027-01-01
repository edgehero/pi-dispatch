import { OBJECT_ALTERED } from "../src/git-hardening.mjs";
import { sessionKeyFor } from "../src/session-key.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { forgeDeliveryJobId } from "../src/job-id.mjs";
import { InfraRetry, NewerReleaseHold, RECOVERY_CAP, RECOVERY_COMMENTS, RECOVERY_ENQUEUED, RECOVERY_RETRY_WAIT_MS, RecoveryWaitHold, runJob } from "../src/processor.mjs";
import { makeRunningJobs } from "../src/index.mjs";
import { FAILED_COMMENT_BY_REASON, SUBSCRIPTION_LIMIT_AFTER_TOOLS, TERMINAL_COMMENTS } from "../src/comment-tables.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { dollarWindowPlan } from "../src/dollar-budget.mjs";
import { RUN_BUDGET_MAX_KEYS, makeRunBudgetLedger } from "../src/run-budget-ledger.mjs";

// Issue #645, durable runs (wave 2, part B2a): the processor's half. Every collaborator is a hand-rolled fake: the
// checkpoint store, the run budget ledger (with the compare-and-set semantics of run-budget-ledger.mjs), the pointer and
// the enqueuer. The money half runs through the real dollar-budget.mjs over a keyed fake Valkey.

const USD = 1_000_000;
const NOW = new Date("2026-10-07T12:00:00Z");
const DAY = "budget:usd:2026-10-07";
const BASE = "b".repeat(40);
const PI = "1.2.0";
const HOST = "h1";

/** A keyed fake: the job-count INCR/DECR and the dollar INCRBY/DECRBY on one store (processor-dollars.test.mjs's). */
function keyedRedis() {
	const store = new Map();
	const ops = [];
	const at = (k) => store.get(k) ?? 0;
	return {
		store,
		ops,
		async incr(k) {
			ops.push(["incr", k]);
			store.set(k, at(k) + 1);
			return at(k);
		},
		async decr(k) {
			ops.push(["decr", k]);
			store.set(k, at(k) - 1);
			return at(k);
		},
		async incrby(k, n) {
			ops.push(["incrby", k, n]);
			store.set(k, at(k) + n);
			return at(k);
		},
		async decrby(k, n) {
			ops.push(["decrby", k, n]);
			store.set(k, at(k) - n);
			return at(k);
		},
		async eval(_script, _n, k, arg) {
			const d = Number(arg);
			ops.push(["settle", k, d]);
			if (!store.has(k)) return [1, 0];
			store.set(k, Math.max(0, at(k) + d));
			return [0, at(k)];
		},
		async expire() {},
		async get() {
			return null;
		},
		async del(k) {
			ops.push(["del", k]);
			store.delete(k);
			return 1;
		},
	};
}

/**
 * The run budget ledger, in memory, with run-budget-ledger.mjs's transitions: every move only FROM `held`. Its
 * `reserveHold` (issue #1149) reserves in the keyed fake's own windows (`deps` binds them) and records in one step, as the
 * ledger's script does in Valkey, with the window plan of dollar-budget.mjs. `fail.reserveHold`: "unsent" answers an error
 * with nothing done, "lost" does the whole step and then answers an error, as a reply lost on the way back. Its
 * `releaseHold` and `settleHold` (issue #1156) move the hold and its windows in one step the same way, each key by its own
 * delta under the per-key rule (a missing key skipped, a result below 0 clamped, a delta of 0 nothing); `fail` takes
 * `true` (unsent) or "lost" for them too.
 */
function fakeLedger({ fail = {} } = {}) {
	const runs = new Map();
	const calls = [];
	let windows = null;
	const run = (id) => {
		if (!runs.has(id)) runs.set(id, { slot: null, seq: 0, holds: new Map() });
		return runs.get(id);
	};
	const moveHold = (op, id, seq, to, hold, deltas) => {
		calls.push([op, id, seq, deltas]);
		if (fail[op] === true) return { error: "valkey" };
		const h = run(id).holds.get(seq);
		if (!h || h.state !== "held") return "not-held";
		h.state = to;
		const statuses = hold.keys.map((key, i) => {
			if (deltas[i] === 0) return 0;
			if (!windows.store.has(key)) return 1;
			windows.ops.push(["settle", key, deltas[i]]);
			const total = windows.store.get(key) + deltas[i];
			windows.store.set(key, Math.max(0, total));
			return total < 0 ? 2 : 0;
		});
		return fail[op] === "lost" ? { error: "ETIMEDOUT" } : { moved: true, statuses };
	};
	return {
		runs,
		calls,
		fail,
		async claimSlot(id) {
			calls.push(["claimSlot", id]);
			if (fail.claimSlot) return { error: "valkey" };
			const r = run(id);
			if (r.slot) return "carried";
			r.slot = "held";
			return "new";
		},
		async nextSeq(id) {
			calls.push(["nextSeq", id]);
			if (fail.nextSeq) return { error: "valkey" };
			return ++run(id).seq;
		},
		bind(redis) {
			windows ??= redis;
		},
		async reserveHold(id, seq, { ledgers, amountMicros, now }) {
			calls.push(["reserveHold", id, seq]);
			const plan = dollarWindowPlan({ ledgers, amountMicros, now });
			if (fail.reserveHold === "unsent") return { error: "valkey", hold: plan.hold };
			const r = run(id);
			if (r.holds.has(seq)) return { error: "exists" };
			const at = (k) => windows.store.get(k) ?? 0;
			for (const w of plan.windows) if (at(w.key) + amountMicros > w.cap) return { allowed: false, reason: "dollar-cap", ledger: w.ledger, window: w.window, reservedMicros: at(w.key) + amountMicros, capMicros: w.cap, stranded: 0 };
			for (const w of plan.windows) {
				windows.ops.push(["incrby", w.key, amountMicros]);
				windows.store.set(w.key, at(w.key) + amountMicros);
			}
			r.holds.set(seq, { state: "held", amountMicros });
			if (fail.reserveHold === "lost") return { error: "ETIMEDOUT", hold: plan.hold };
			return { allowed: true, hold: plan.hold };
		},
		releaseHold: async (id, seq, hold) => moveHold("releaseHold", id, seq, "released", hold, hold.keys.map(() => -hold.amountMicros)),
		settleHold: async (id, seq, hold, { deltas }) => moveHold("settleHold", id, seq, "settled", hold, deltas),
		async settleCrashed(id, below) {
			calls.push(["settleCrashed", id, below]);
			const settled = [];
			for (const [seq, h] of run(id).holds) if (h.state === "held" && seq < below) (h.state = "settled-crashed"), settled.push(seq);
			return { settled };
		},
		async remove(id) {
			calls.push(["remove", id]);
			runs.delete(id);
			return { ok: true };
		},
	};
}

const MANIFEST = { v: 1, runId: "x", seq: 4, attempt: 1, host: HOST, kind: "live", quiesced: "frozen", at: 1, transcript: { bytes: 1, sha256: "0".repeat(64) }, workspace: { commit: "c".repeat(40), baseSha: BASE, objectFormat: "sha1", partial: false, ignoredDropped: false, counts: {}, git: {} }, piVersion: PI, imageDigest: null, venue: "local", provider: "anthropic", model: "m" };

function fakeCheckpointer(calls, { manifest = MANIFEST, restore = { written: 2, removed: 0 }, prime = { ok: true } } = {}) {
	const stores = new Set();
	return {
		stores,
		async primeBase(args) {
			calls.push(["primeBase", args.runId, args.baseSha, args.objectFormat]);
			stores.add(args.runId);
			return prime;
		},
		async readManifest(runId) {
			calls.push(["readManifest", runId]);
			return manifest === null ? { absent: true } : { ok: true, manifest, transcriptPath: "/store/cp-4/transcript.jsonl" };
		},
		async restore(args) {
			calls.push(["restore", args.runId, args.intoWorkspace]);
			return restore;
		},
		baseSourceUrl: (runId) => `file:///store/${runId}/repo.git`,
		async remove(runId) {
			calls.push(["store-remove", runId]);
			stores.delete(runId);
			return { removed: true };
		},
	};
}

const job = { kind: "github", repo: "org/repo", provider: "anthropic", model: "m", maxTurns: 20, recover: true, trigger: { deliveryId: "d1" } };
const RUN = forgeDeliveryJobId("github", "d1");
const recoveryJob = (n = 1) => ({ ...job, recoveryOf: RUN, recovery: n });

function deps(overrides = {}) {
	const calls = [];
	const logs = [];
	const redis = overrides.redis ?? keyedRedis();
	const pointers = new Map([[RUN, { v: 1, host: HOST, hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" }]]);
	const base = {
		redis,
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		imagePreflight: async () => ({ ok: true, piVersion: PI, capabilities: ["recover"], imageDigest: "sha256:" + "d".repeat(64) }),
		mintToken: async () => (calls.push(["mint"]), "tok"),
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async (_j, _t, opts) => (calls.push(["prepare", opts?.pin ?? null]), { workspace: "/j/workspace", jobDir: "/j", sha: BASE }),
		runContainer: async (ctx) => (calls.push(["run-container", { recover: ctx.recover ?? false, recovering: ctx.recovering ?? false, checkpoint: ctx.checkpoint ?? null }]), { code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => calls.push(["cleanup"]),
		comment: async (_j, t) => calls.push(["comment", t]),
		log: (event, fields) => logs.push([event, fields]),
		now: NOW,
		hostName: HOST,
		runBudgetLedger: fakeLedger(),
		readCheckpointPointer: async ({ runId }) => (calls.push(["readPointer", runId]), pointers.get(runId) ?? null),
		removeCheckpointPointer: async ({ runId }) => (calls.push(["pointer-remove", runId]), pointers.delete(runId)),
		enqueueRecovery: async ({ cause }) => (calls.push(["enqueue", cause]), { enqueued: true, jobId: `${RUN}.r1`, n: 1 }),
		stageRecovered: async (args) => (calls.push(["stageRecovered", args.jobDir, args.transcriptPath]), { hostDir: "/j/session", key: null, resume: true, reason: "recovered", bytes: 1 }),
		resetTrustPaths: async (args) => (calls.push(["resetTrustPaths", args.workspace, args.baseSha]), { deleted: 1, written: 1 }),
		baseHasExtensions: async (args) => (calls.push(["baseHasExtensions", args.baseSha]), false),
	};
	const d = { ...base, ...overrides, redis };
	d.runBudgetLedger?.bind?.(redis);
	if (!Object.hasOwn(overrides, "workspaceCheckpointer")) d.workspaceCheckpointer = fakeCheckpointer(calls);
	return { deps: d, calls, logs, redis, pointers, ledger: d.runBudgetLedger };
}

const names = (calls) => calls.map((c) => c[0]);

// ── gate order ──────────────────────────────────────────────────────────────────────────────────────────────────

test("every new refusal comes before the mint, the claim and every reserve", async () => {
	const cases = [
		["recover-store-unset", job, { workspaceCheckpointer: null }],
		["recovery-cap", recoveryJob(RECOVERY_CAP + 1), {}],
		["recovery-cap", recoveryJob(0), {}],
		["recovery-checkpoint-absent", recoveryJob(1), { workspaceCheckpointer: fakeCheckpointer([], { manifest: null }) }],
		["recovery-checkpoint-absent", recoveryJob(1), { workspaceCheckpointer: fakeCheckpointer([], { manifest: { ...MANIFEST, piVersion: "1.1.0" } }) }],
		["recovery-checkpoint-absent", recoveryJob(1), { workspaceCheckpointer: fakeCheckpointer([], { manifest: { ...MANIFEST, venue: "podman" } }) }],
		["recovery-checkpoint-absent", recoveryJob(1), { workspaceCheckpointer: fakeCheckpointer([], { manifest: { ...MANIFEST, host: "elsewhere" } }) }],
	];
	for (const [reason, j, over] of cases) {
		const { deps: d, calls, redis, ledger } = deps(over);
		const r = await runJob(j, d);
		assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", reason, false], reason);
		assert.ok(!names(calls).includes("mint"), `${reason}: before the mint`);
		assert.ok(!names(calls).includes("prepare"), `${reason}: before the clone`);
		assert.equal(redis.ops.filter((o) => o[0] === "incr" || o[0] === "incrby").length, 0, `${reason}: nothing reserved`);
		assert.ok(!ledger.calls.some((c) => c[0] === "claimSlot" || c[0] === "nextSeq"), `${reason}: no claim`);
		assert.ok(calls.some((c) => c[0] === "comment" && c[1] === RECOVERY_COMMENTS[reason]), `${reason}: its fixed comment`);
	}
});

test("a recovery stopped as idle before it began never says that there is no partial work: the run before it may have left some (#1864)", async () => {
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 137, aborted: true, abortReason: "idle", unbegun: true }) });
	assert.equal((await runJob(recoveryJob(1), d)).reason, "idle");
	assert.deepEqual(calls.filter((c) => c[0] === "comment").map((c) => c[1]), [TERMINAL_COMMENTS.idle]);
});

test("a superseded recovery (its run's pointer AND store are gone) is refused silently, before the mint, and cleans up nothing", async () => {
	const { deps: d, calls, pointers } = deps({ workspaceCheckpointer: fakeCheckpointer([], { manifest: null }) });
	pointers.clear();
	const r = await runJob(recoveryJob(1), d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "recovery-superseded"]);
	assert.ok(!names(calls).includes("comment"), "no comment");
	assert.ok(!names(calls).includes("mint"));
	assert.ok(!names(calls).includes("store-remove"), "an empty pointer read never deletes a store");
	assert.ok(!names(calls).includes("pointer-remove"));
	assert.ok(!d.runBudgetLedger.calls.some((c) => c[0] === "remove"));
});

test("a recovery whose base still runs here is HELD (no attempt), before the mint", async () => {
	const { deps: d, calls } = deps({ runningJobs: { list: () => [{ id: RUN }] } });
	await assert.rejects(runJob(recoveryJob(1), d), (e) => e instanceof RecoveryWaitHold && e.reason === "container-never-started" && e.recoveryWaitMs > 0 && e.recoveryRetry === false, "a wait for the running attempt, not a retry of its own start (issue #1298)");
	assert.ok(!names(calls).includes("mint"));
});

test("a missing pointer beside a store that is still there (a Valkey blip reads as null) is retried, never superseded", async () => {
	const { deps: d, calls, pointers } = deps();
	pointers.clear();
	await assert.rejects(runJob(recoveryJob(1), d), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
	assert.ok(!names(calls).includes("mint"));
	assert.ok(!names(calls).includes("store-remove"));
});

test("a checkpoint a newer release wrote is waited on, never refused: a NewerReleaseHold before the mint, no comment, the store, the pointer and the run budget left in place (issue #761)", async () => {
	const NEWER = { invalid: true, reason: "field:newer", newer: true };
	// Read through the pointer, and with the pointer gone beside a store that is still there (unreadable HERE, so neither
	// superseded nor a blip to retry in a minute).
	for (const pointerGone of [false, true]) {
		const label = pointerGone ? "no pointer" : "a pointer";
		const store = [];
		const newerStore = { ...fakeCheckpointer(store), readManifest: async (runId) => (store.push(["readManifest", runId]), NEWER) };
		const { deps: d, calls, pointers, ledger, redis } = deps({ workspaceCheckpointer: newerStore });
		if (pointerGone) pointers.clear();
		await assert.rejects(runJob(recoveryJob(1), d), (e) => {
			assert.ok(e instanceof NewerReleaseHold && e instanceof InfraRetry, `${label}: a hold any path that does not know it still retries`);
			assert.deepEqual([e.newerRelease, e.what], [true, "the run's checkpoint"], label);
			// Not converted into a recovery wait (that conversion takes `container-never-started` only): index.mjs defers
			// it `newer-release` by its `newerRelease` flag, without spending the recovery's one attempt.
			assert.ok(!(e instanceof RecoveryWaitHold) && e.reason !== "container-never-started", label);
			return true;
		});
		assert.ok(!names(calls).includes("comment"), `${label}: no comment`);
		assert.ok(!names(calls).includes("mint") && !names(calls).includes("prepare"), `${label}: before the mint and the clone`);
		assert.ok(!names(store).includes("store-remove") && !names(store).includes("restore"), `${label}: the store is neither removed nor restored`);
		assert.ok(!names(calls).includes("pointer-remove"), `${label}: no pointer delete`);
		assert.equal(pointers.has(RUN), !pointerGone);
		assert.ok(!ledger.calls.some((c) => ["claimSlot", "nextSeq", "settleCrashed", "remove"].includes(c[0])), `${label}: the run budget ledger untouched`);
		assert.equal(redis.ops.filter((o) => o[0] === "incr" || o[0] === "incrby").length, 0, `${label}: nothing reserved`);
	}
});

test("a pointer read that throws is retried, never read as superseded", async () => {
	const { deps: d } = deps({ readCheckpointPointer: async () => Promise.reject(new Error("ECONNRESET")) });
	await assert.rejects(runJob(recoveryJob(1), d), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
});

test("an armed job on a wiring with a store but no ledger is config-refused before the mint", async () => {
	const { deps: d, calls } = deps({ runBudgetLedger: null });
	const r = await runJob(job, d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "config-refused"]);
	assert.ok(!names(calls).includes("mint"));
});

// ── recovery job ────────────────────────────────────────────────────────────────────────────────────────────────

test("a recovery job clones from the store (pin), then restore, trust reset and stageRecovered, and runs recovering", async () => {
	const { deps: d, calls, ledger } = deps();
	const r = await runJob(recoveryJob(1), d);
	assert.equal(r.outcome, "completed");
	const prep = calls.filter((c) => c[0] === "prepare");
	assert.equal(prep.length, 1, "one prepare");
	assert.deepEqual(prep[0][1], { sha: BASE, from: `file:///store/${RUN}/repo.git` }, "the clone path is the store's, at the checkpoint's base");
	const order = names(calls).filter((n) => ["prepare", "restore", "resetTrustPaths", "stageRecovered", "run-container"].includes(n));
	assert.deepEqual(order, ["prepare", "restore", "resetTrustPaths", "stageRecovered", "run-container"]);
	assert.deepEqual(calls.find((c) => c[0] === "resetTrustPaths").slice(1), ["/j/workspace", BASE]);
	assert.ok(!names(calls).includes("primeBase"), "a recovery never re-primes");
	const run = calls.find((c) => c[0] === "run-container")[1];
	assert.equal(run.recover, true);
	assert.equal(run.recovering, true);
	assert.equal(run.checkpoint.runId, RUN);
	assert.equal(run.checkpoint.baseSha, BASE);
	assert.equal(run.checkpoint.attempt, 1, "the container number from the ledger");
	assert.deepEqual(run.checkpoint.secretValues, ["tok"]);
	assert.deepEqual(r.recovered, { from: "live", n: 1, fromAttempt: 1, checkpointSeq: 4, orphans: null, replayed: null, interrupted: null, notStarted: null });
	assert.equal(ledger.calls.filter((c) => c[0] === "settleCrashed").length, 1);
});

test("settleCrashed is called once, at recovery start, with this container's number, and settles the crashed hold", async () => {
	const ledger = fakeLedger();
	// The base: seq 1, a recorded hold the crash left `held`.
	await ledger.claimSlot(RUN);
	await ledger.nextSeq(RUN);
	await ledger.reserveHold(RUN, 1, { ledgers: [], amountMicros: 2 * USD, now: new Date(NOW) });
	ledger.calls.length = 0;
	const { deps: d } = deps({ runBudgetLedger: ledger });
	await runJob(recoveryJob(1), d);
	const sc = ledger.calls.filter((c) => c[0] === "settleCrashed");
	assert.deepEqual(sc, [["settleCrashed", RUN, 2]]);
	assert.ok(ledger.calls.findIndex((c) => c[0] === "settleCrashed") < ledger.calls.findIndex((c) => c[0] === "remove"));
	// settled-crashed, never released: the completed recovery then removed the ledger at the run's final outcome.
	assert.equal(ledger.runs.has(RUN), false);
});

test("a restore the store refuses is recovery-checkpoint-absent, before any reserve; one it skipped is a never-started retry", async () => {
	const a = deps({ workspaceCheckpointer: fakeCheckpointer([], { restore: { refused: "tampered" } }) });
	const r = await runJob(recoveryJob(1), a.deps);
	assert.deepEqual([r.outcome, r.reason], ["policy", "recovery-checkpoint-absent"]);
	assert.equal(a.redis.ops.filter((o) => o[0] === "incr").length, 0);
	const b = deps({ workspaceCheckpointer: fakeCheckpointer([], { restore: { skipped: "locked" } }) });
	await assert.rejects(runJob(recoveryJob(1), b.deps), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
	assert.ok(!names(b.calls).includes("run-container"));
});

test("a trust reset that fails, or a transcript that cannot be staged, never starts the recovered container", async () => {
	for (const over of [{ resetTrustPaths: async () => Promise.reject(Object.assign(new Error("x"), { code: "GIT_DIR" })) }, { stageRecovered: async () => null }]) {
		const { deps: d, calls } = deps(over);
		await assert.rejects(runJob(recoveryJob(1), d), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
		assert.ok(!names(calls).includes("run-container"));
	}
});

test("a recovery whose base commit holds something else than it says ends once, free, by that name, wherever it is found", async () => {
	const altered = async () => Promise.reject(Object.assign(new Error("altered"), { code: OBJECT_ALTERED }));
	for (const over of [{ baseHasExtensions: altered }, { resetTrustPaths: altered }]) {
		const { deps: d, calls, redis } = deps(over);
		const r = await runJob(recoveryJob(1), d);
		assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", "repository-altered", false], Object.keys(over)[0]);
		assert.ok(!names(calls).includes("run-container"));
		assert.equal(redis.ops.filter((o) => o[0] === "incr").length, 0);
	}
	// One that only asks whether it may be recovered later runs as it did, and the log says why it is not.
	const logs = [];
	const { deps: d } = deps({ baseHasExtensions: altered, log: (event, fields) => logs.push([event, fields]) });
	const r = await runJob(job, d);
	assert.deepEqual([r.outcome, r.recoverSkipped], ["completed", "base-unprimed"]);
	assert.deepEqual(logs.find(([event]) => event === "recover_not_armed")?.[1], { reason: "base-unprimed", why: "repository-altered" });
});

// ── fresh armed job ─────────────────────────────────────────────────────────────────────────────────────────────

test("a fresh armed forge job primes the store from its clone before the container, and passes the checkpoint args", async () => {
	const { deps: d, calls } = deps();
	const r = await runJob(job, d);
	assert.equal(r.outcome, "completed");
	const i = names(calls).indexOf("primeBase");
	assert.ok(i >= 0 && i < names(calls).indexOf("run-container"));
	assert.deepEqual(calls[i].slice(1), [RUN, BASE, "sha1"]);
	assert.deepEqual(calls.find((c) => c[0] === "prepare")[1], null, "no pin: an ordinary clone");
	const run = calls.find((c) => c[0] === "run-container")[1];
	assert.deepEqual([run.recover, run.recovering], [true, false]);
	assert.deepEqual(run.checkpoint.meta, { piVersion: PI, imageDigest: "sha256:" + "d".repeat(64), venue: "local", provider: "anthropic", model: "m" });
});

test("a base the store could not take: the run goes on, recoverSkipped base-unprimed in the record", async () => {
	const { deps: d } = deps({ workspaceCheckpointer: fakeCheckpointer([], { prime: { skipped: "base-too-large" } }) });
	const r = await runJob(job, d);
	assert.equal(r.outcome, "completed");
	assert.equal(r.recoverSkipped, "base-unprimed");
	assert.equal(buildRecord({ job: { id: RUN, data: job }, result: r }).recoverSkipped, "base-unprimed");
});

test("claimSlot 'carried' skips reserveLedgers; 'new' reserves exactly as before", async () => {
	const ledger = fakeLedger();
	await ledger.claimSlot(RUN);
	const carried = deps({ runBudgetLedger: ledger });
	const r = await runJob(job, carried.deps);
	assert.equal(r.outcome, "completed");
	assert.equal(carried.redis.ops.filter((o) => o[0] === "incr").length, 0, "no job-count INCR for a carried slot");
	assert.equal(r.budgetReserved, true, "the carried slot is still held, by the run");
	const fresh = deps();
	await runJob(job, fresh.deps);
	assert.deepEqual(fresh.redis.ops.filter((o) => o[0] === "incr").map((o) => o[1]), ["budget:2026-10-07"]);
});

test("a claim the ledger could not answer reserves nothing and is a never-started retry", async () => {
	const { deps: d, redis, calls } = deps({ runBudgetLedger: fakeLedger({ fail: { claimSlot: true } }) });
	await assert.rejects(runJob(job, d), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
	assert.equal(redis.ops.length, 0);
	assert.ok(!names(calls).includes("run-container"));
});

test("issue #1149: a reserve that does not answer is a never-started retry, and its windows come out even whether or not it ran", async () => {
	const caps = { day: 10 * USD, week: null, month: null };
	// The step ran whole and its reply was lost: the release moves the hold and gives the windows back in one step.
	const lost = deps({ dollarCaps: caps, runBudgetLedger: fakeLedger({ fail: { reserveHold: "lost" } }) });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, lost.deps), (e) => e instanceof InfraRetry && e.reason === "container-never-started" && e.dollars?.basis === "refunded" && e.dollars.reservedIn?.day === undefined);
	assert.ok(!names(lost.calls).includes("run-container"));
	assert.equal(lost.redis.store.get(DAY), 0, "reserved by the step, given back on moved");
	assert.equal(lost.ledger.runs.get(RUN).holds.get(1).state, "released");
	assert.ok(lost.logs.some(([event]) => event === "run_budget_reserve_unanswered"));
	// The step never ran: the release finds no hold, nothing is given back, and the record says nothing was reserved.
	const unsent = deps({ dollarCaps: caps, runBudgetLedger: fakeLedger({ fail: { reserveHold: "unsent" } }) });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, unsent.deps), (e) => e instanceof InfraRetry && e.reason === "container-never-started" && e.dollars?.basis === "refunded" && e.dollars.settledMicros === 0 && e.dollars.reservedIn === undefined);
	assert.equal(unsent.redis.store.get(DAY) ?? 0, 0);
	assert.deepEqual(unsent.redis.ops.filter((o) => o[1] === DAY), [], "no window key touched either way");
	// Neither answered: whether the step ran is unknown, so the hold stays, at the floor, and the record names no window.
	const neither = fakeLedger({ fail: { reserveHold: "lost", releaseHold: true } });
	const n = deps({ dollarCaps: caps, runBudgetLedger: neither });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, n.deps), (e) => e instanceof InfraRetry && e.dollars?.basis === "floor" && e.dollars.settledMicros === 2 * USD && e.dollars.reservedIn === undefined);
	assert.equal(n.redis.store.get(DAY), 2 * USD, "never given back without a moved release");
	// A definite refusal of the step (a taken container number) reserved nothing: no release, nothing given back.
	const taken = fakeLedger();
	taken.reserveHold = async () => ({ error: "exists" });
	const t = deps({ dollarCaps: caps, runBudgetLedger: taken });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, t.deps), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
	assert.ok(!taken.calls.some((c) => c[0] === "releaseHold"), "never released: the record under that number is not this attempt's");
	assert.ok(t.logs.some(([event, fields]) => event === "run_budget_hold_unrecorded" && fields.code === "exists"));
});

test("issue #1163: an armed run whose hold would cover more windows than its record carries is refused as configuration, named in the log, with nothing reserved and no retry", async () => {
	// The ledger's own reserveHold, which answers before Valkey is asked; the rest of the ledger is the fake's.
	const ledger = fakeLedger();
	ledger.reserveHold = makeRunBudgetLedger({ redis: { eval: async () => assert.fail("never asked") }, now: () => NOW.getTime() }).reserveHold;
	const every = { day: 10 * USD, week: 10 * USD, month: 10 * USD };
	// A job with no model list reserves in every model row: twenty rows, three windows each, beside the deployment's three.
	const modelDollars = Array.from({ length: 20 }, (_, i) => ({ ref: `anthropic/m${i}`, keyPrefix: `budget:usd:mdl:${String(i).padStart(16, "0")}`, caps: every }));
	const { deps: d, calls, logs, redis } = deps({ dollarCaps: every, modelDollars, runBudgetLedger: ledger });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "config-refused"], "returned, never thrown: a retry would meet the same windows");
	assert.ok(!names(calls).includes("run-container"));
	assert.deepEqual(logs.find(([event]) => event === "run_budget_too_many_windows")?.[1], { windows: 63, max: RUN_BUDGET_MAX_KEYS });
	assert.equal(logs.some(([event]) => event === "run_budget_hold_unrecorded"), false, "not read as a hold that could not be recorded");
	assert.deepEqual(redis.ops.filter((o) => o[0] === "incrby"), [], "no dollar window moved");
	assert.ok(!ledger.calls.some((c) => c[0] === "releaseHold"), "nothing to release");
});

test("issue #1149: an armed run's refused reserve wrote nothing and gives nothing back; an unarmed run still reserves through reserveDollars", async () => {
	const full = keyedRedis();
	full.store.set(DAY, 9 * USD);
	const refused = deps({ redis: full, dollarCaps: { day: 10 * USD, week: null, month: null } });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, refused.deps);
	assert.deepEqual([r.outcome, r.reason, r.dollars.basis], ["policy", "dollar-cap", "refunded"]);
	assert.equal(full.store.get(DAY), 9 * USD);
	assert.deepEqual(full.ops.filter((o) => o[1] === DAY), [], "checked before any window moved, so nothing to give back");
	assert.deepEqual(refused.ledger.calls.filter((c) => ["reserveHold", "releaseHold"].includes(c[0])).map((c) => c[0]), ["reserveHold"], "one step, and nothing to release");
	const plain = deps({ dollarCaps: { day: 10 * USD, week: null, month: null }, runBudgetLedger: null, workspaceCheckpointer: null });
	await runJob({ kind: "github", repo: "org/repo", provider: "anthropic", model: "m", maxTurns: 20, trigger: { deliveryId: "d2" }, maxCostMicros: 2 * USD }, plain.deps);
	assert.deepEqual(plain.redis.ops.filter((o) => o[1] === DAY).map((o) => o[0]), ["incrby"], "reserveDollars' own INCRBY");
});

test("issue #1149: an armed run stopped at any step before its container leaves the windows holding exactly what its held records name", async () => {
	// A worker that dies between two steps is a step that never returns: unsent (it never reached Valkey) or lost (it ran
	// and its reply never came). Each step before the container in turn, both ways. What the step leaves is what a later
	// recovery finds, and every settle path starts from a held record, so a window holding more than the held records
	// name is money nothing gives back until the window expires.
	let stops = 0;
	for (let k = 1, end = false; !end; k++) {
		for (const how of ["unsent", "lost"]) {
			const redis = keyedRedis();
			const ledger = fakeLedger();
			let n = 0;
			let started = false;
			let stop;
			const stopped = new Promise((resolve) => (stop = resolve));
			const step = (fn) => async (...args) => {
				if (started || ++n !== k) return fn(...args);
				if (how === "lost") await fn(...args);
				stop(true);
				return new Promise(() => {});
			};
			for (const m of ["incr", "decr", "incrby", "decrby", "eval", "expire"]) redis[m] = step(redis[m]);
			for (const m of ["claimSlot", "nextSeq", "reserveHold", "releaseHold", "settleHold"]) if (typeof ledger[m] === "function") ledger[m] = step(ledger[m]);
			const { deps: d } = deps({ redis, runBudgetLedger: ledger, dollarCaps: { day: 10 * USD, week: null, month: null }, runContainer: async () => ((started = true), { code: 0, aborted: false }) });
			const finished = runJob({ ...job, maxCostMicros: 2 * USD }, d).then(() => false, () => false);
			if (!(await Promise.race([stopped, finished]))) {
				end = true;
				break;
			}
			stops++;
			const held = [...(ledger.runs.get(RUN)?.holds.values() ?? [])].filter((h) => h.state === "held").reduce((sum, h) => sum + h.amountMicros, 0);
			assert.equal(redis.store.get(DAY) ?? 0, held, `stopped at step ${k}, ${how}`);
		}
	}
	assert.ok(stops >= 6, `only ${stops} stops before the container`);
});

test("issue #1156: an armed run stopped at any step after its container leaves its window holding what its hold's state says: the reservation while held, the settled cost once settled, nothing once released", async () => {
	const tokens = { input: 1, output: 1, total: 2, cost: 0.5, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
	const usage = { v: 1, piAi: null, truncated: 0, models: [{ provider: "anthropic", model: "m", calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost: 0.5, unpriced: 0 }] };
	const caps = { day: 10 * USD, week: null, month: null };
	// A settle (the container exited 0 with its line) and a release (it never started), each stopped at every step from
	// the container on, unsent or lost: what the hold's state says is what every later reader trusts, a recovery's floor
	// included, and nothing settles a window a second time.
	for (const [exit, end] of [[{ code: 0, aborted: false, exitLineCode: 0, tokens, usage }, "settled"], [{ code: 125, aborted: false, tokens: null }, "released"]]) {
		const whole = deps({ dollarCaps: caps, runContainer: async () => exit });
		const settledMicros = await runJob({ ...job, maxCostMicros: 2 * USD }, whole.deps).then((r) => r.dollars.settledMicros, (e) => e.dollars.settledMicros);
		assert.equal(whole.redis.store.get(DAY), end === "settled" ? settledMicros : 0);
		const holds = { held: 2 * USD, settled: settledMicros, released: 0 };
		let stops = 0;
		for (let k = 1, done = false; !done; k++) {
			for (const how of ["unsent", "lost"]) {
				const redis = keyedRedis();
				const ledger = fakeLedger();
				let n = 0;
				let started = false;
				let stop;
				const stopped = new Promise((resolve) => (stop = resolve));
				const step = (fn) => async (...args) => {
					if (!started || ++n !== k) return fn(...args);
					if (how === "lost") await fn(...args);
					stop(true);
					return new Promise(() => {});
				};
				for (const m of ["incr", "decr", "incrby", "decrby", "eval", "expire"]) redis[m] = step(redis[m]);
				for (const m of ["claimSlot", "nextSeq", "reserveHold", "releaseHold", "settleHold", "settleCrashed", "remove"]) if (typeof ledger[m] === "function") ledger[m] = step(ledger[m]);
				const { deps: d } = deps({ redis, runBudgetLedger: ledger, dollarCaps: caps, runContainer: async () => ((started = true), exit) });
				const finished = runJob({ ...job, maxCostMicros: 2 * USD }, d).then(() => false, () => false);
				if (!(await Promise.race([stopped, finished]))) {
					done = true;
					break;
				}
				stops++;
				// A ledger removed at the run's end held a hold that finished.
				const state = ledger.runs.get(RUN)?.holds.get(1)?.state ?? end;
				assert.equal(redis.store.get(DAY) ?? 0, holds[state], `${end}: stopped at step ${k} after the container, ${how}, the hold ${state}`);
			}
		}
		assert.ok(stops >= 2, `${end}: only ${stops} stops after the container`);
	}
});

test("a recorded hold is settled through the ledger; a 'not-held' answer leaves the floor", async () => {
	const tokens = { input: 1, output: 1, total: 2, cost: 0.5, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
	const usage = { v: 1, piAi: null, truncated: 0, models: [{ provider: "anthropic", model: "m", calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost: 0.5, unpriced: 0 }] };
	const runContainer = async () => ({ code: 0, aborted: false, exitLineCode: 0, tokens, usage });
	const ok = deps({ dollarCaps: { day: 10 * USD, week: null, month: null }, runContainer });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, ok.deps);
	assert.equal(r.dollars.basis, "metered");
	assert.ok(ok.ledger.calls.some((c) => c[0] === "settleHold"));
	assert.equal(ok.redis.store.get(DAY), r.dollars.settledMicros, "settled in the same step as the hold");
	const ledger = fakeLedger();
	ledger.settleHold = async () => "not-held";
	const floor = deps({ dollarCaps: { day: 10 * USD, week: null, month: null }, runContainer, runBudgetLedger: ledger });
	const f = await runJob({ ...job, maxCostMicros: 2 * USD }, floor.deps);
	assert.equal(f.dollars.basis, "floor");
	assert.equal(floor.redis.store.get(DAY), 2 * USD, "no window key moved");
});

test("issue #1156: an armed run's settle moves each window to its own share in the one script: the deployment's to the job's cost, each model row to its own usage row", async () => {
	const tokens = { input: 2, output: 2, total: 4, cost: 1.75, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
	const row = (provider, model, cost) => ({ provider, model, calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost, unpriced: 0 });
	const usage = { v: 1, piAi: null, truncated: 0, models: [row("anthropic", "m", 1.5), row("openai", "gpt-x", 0.25)] };
	const caps = { day: 10 * USD, week: null, month: null };
	// A job with no model list reserves in every model row; each row's key is a hash per ledger.
	const modelDollars = [{ ref: "anthropic/m", keyPrefix: `budget:usd:mdl:${"a".repeat(16)}`, caps }, { ref: "openai/gpt-x", keyPrefix: `budget:usd:mdl:${"b".repeat(16)}`, caps }];
	const { deps: d, redis, ledger } = deps({ dollarCaps: caps, modelDollars, runContainer: async () => ({ code: 0, aborted: false, exitLineCode: 0, tokens, usage }) });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, d);
	assert.deepEqual(r.dollars, { reservedMicros: 2 * USD, settledMicros: 1_750_000, basis: "metered", modelBasis: "metered" });
	assert.equal(redis.store.get(DAY), 1_750_000, "the deployment window: the job's cost");
	assert.equal(redis.store.get(`${modelDollars[0].keyPrefix}:2026-10-07`), 1_500_000, "anthropic/m: its own row, never the job's total");
	assert.equal(redis.store.get(`${modelDollars[1].keyPrefix}:2026-10-07`), 250_000, "openai/gpt-x: its own row");
	assert.deepEqual(ledger.calls.find((c) => c[0] === "settleHold")?.[3], [-250_000, -500_000, -1_750_000], "one settle, a delta per window");
});

test("issue #1156: a settle or a release the ledger did not answer may have run whole, so the record keeps the floor and names no window", async () => {
	const tokens = { input: 1, output: 1, total: 2, cost: 0.5, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
	const usage = { v: 1, piAi: null, truncated: 0, models: [{ provider: "anthropic", model: "m", calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost: 0.5, unpriced: 0 }] };
	const valkeyTag = "0123456789abcdef";
	const caps = { day: 10 * USD, week: null, month: null };
	for (const how of [true, "lost"]) {
		// The settle: unsent leaves the window at the reservation, lost at the cost; either way the record says the floor.
		const s = deps({ dollarCaps: caps, valkeyTag, runContainer: async () => ({ code: 0, aborted: false, exitLineCode: 0, tokens, usage }), runBudgetLedger: fakeLedger({ fail: { settleHold: how } }) });
		const r = await runJob({ ...job, maxCostMicros: 2 * USD }, s.deps);
		assert.deepEqual(r.dollars, { reservedMicros: 2 * USD, settledMicros: 2 * USD, basis: "floor", modelBasis: null }, `settle ${how}: no reservedIn`);
		assert.equal(s.redis.store.get(DAY), how === "lost" ? 500_000 : 2 * USD, `settle ${how}`);
		// The release of a never-started container, after a reserve that answered.
		const n = deps({ dollarCaps: caps, valkeyTag, runContainer: async () => ({ code: 125, aborted: false, tokens: null }), runBudgetLedger: fakeLedger({ fail: { releaseHold: how } }) });
		await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, n.deps), (e) => e instanceof InfraRetry && e.dollars?.basis === "floor" && e.dollars.settledMicros === 2 * USD && e.dollars.reservedIn === undefined);
		assert.equal(n.redis.store.get(DAY), how === "lost" ? 0 : 2 * USD, `release ${how}`);
	}
});

test("issue #761: a hold the ledger did not move (settle or release) keeps every key at the floor, and reservedIn names them", async () => {
	const tokens = { input: 1, output: 1, total: 2, cost: 0.5, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
	const usage = { v: 1, piAi: null, truncated: 0, models: [{ provider: "anthropic", model: "m", calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost: 0.5, unpriced: 0 }] };
	const valkeyTag = "0123456789abcdef";
	const settled = fakeLedger();
	settled.settleHold = async () => "not-held";
	const s = deps({ dollarCaps: { day: 10 * USD, week: null, month: null }, valkeyTag, runContainer: async () => ({ code: 0, aborted: false, exitLineCode: 0, tokens, usage }), runBudgetLedger: settled });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, s.deps);
	assert.deepEqual(r.dollars, { reservedMicros: 2 * USD, settledMicros: 2 * USD, basis: "floor", modelBasis: null, reservedIn: { day: "2026-10-07", valkey: valkeyTag } });
	assert.equal(s.redis.store.get(DAY), 2 * USD);
	const released = fakeLedger();
	released.releaseHold = async () => "not-held";
	const n = deps({ dollarCaps: { day: 10 * USD, week: null, month: null }, valkeyTag, runContainer: async () => ({ code: 125, aborted: false, tokens: null }), runBudgetLedger: released });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, n.deps), (e) => e instanceof InfraRetry && e.dollars?.basis === "floor" && e.dollars.reservedIn?.day === "2026-10-07");
	assert.equal(n.redis.store.get(DAY), 2 * USD, "not given back: someone else finished the hold");
});

// ── exits ───────────────────────────────────────────────────────────────────────────────────────────────────────

function checkpointHandle(calls, { exit = { seq: 5 }, close = { written: 3, failed: 1, skipped: 2, lastSeq: 5 } } = {}) {
	return {
		exit: async (opts) => (calls.push(["cp-exit", opts?.kind ?? null]), exit),
		close: async () => (calls.push(["cp-close"]), close),
		stats: () => ({ written: 0, failed: 0, skipped: 0 }),
	};
}

test("an infra exit of an armed job takes exit(), then enqueues a recovery, and RETURNS (no InfraRetry), keeping its checkpoint", async () => {
	const holder = { calls: null };
	const { deps: d, calls, ledger } = deps({ runContainer: async () => ({ code: 1, aborted: false, checkpoint: checkpointHandle(holder.calls) }) });
	holder.calls = calls;
	const r = await runJob(job, d);
	assert.deepEqual([r.outcome, r.reason, r.exitCode, r.budgetReserved], ["failed", RECOVERY_ENQUEUED, 1, true]);
	const order = names(calls).filter((n) => ["cp-exit", "cp-close", "enqueue", "cleanup"].includes(n));
	assert.deepEqual(order, ["cp-exit", "cp-close", "enqueue", "cleanup"]);
	assert.deepEqual(calls.find((c) => c[0] === "cp-exit"), ["cp-exit", "exit"], "an exit-kind checkpoint");
	assert.deepEqual(r.checkpoints, { written: 3, failed: 1, skipped: 2 });
	assert.ok(!names(calls).includes("store-remove"), "the checkpoint stays for the recovery");
	assert.ok(!names(calls).includes("pointer-remove"));
	assert.ok(!ledger.calls.some((c) => c[0] === "remove"));
	const rec = buildRecord({ job: { id: RUN, data: job }, result: r });
	assert.deepEqual([rec.outcome, rec.reason, rec.checkpoints], ["failed", RECOVERY_ENQUEUED, { written: 3, failed: 1, skipped: 2 }]);
});

test("an infra exit not enqueued (the enqueuer refused, or no checkpoint) throws today's InfraRetry", async () => {
	const a = deps({ runContainer: async () => ({ code: 1, aborted: false, checkpoint: checkpointHandle([]) }), enqueueRecovery: async () => ({ enqueued: false, reason: "cap" }) });
	await assert.rejects(runJob(job, a.deps), (e) => e instanceof InfraRetry && e.exitCode === 1 && e.checkpoints?.written === 3);
	const b = deps({ runContainer: async () => ({ code: 1, aborted: false }) });
	b.pointers.clear();
	await assert.rejects(runJob(job, b.deps), (e) => e instanceof InfraRetry);
	assert.ok(!names(b.calls).includes("enqueue"), "no pointer, no enqueue");
});

test("an unknown exit and a detached container of an armed job recover too; a never-started exit does not", async () => {
	for (const over of [{ code: 7 }, { code: 125, detached: true }]) {
		const { deps: d } = deps({ runContainer: async () => ({ aborted: false, checkpoint: checkpointHandle([]), ...over }) });
		const r = await runJob(job, d);
		assert.equal(r.reason, RECOVERY_ENQUEUED, JSON.stringify(over));
	}
	const holder = { calls: null };
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 125, aborted: false, checkpoint: checkpointHandle(holder.calls) }) });
	holder.calls = calls;
	await assert.rejects(runJob(job, d), (e) => e instanceof InfraRetry && e.reason === "container-never-started");
	assert.ok(names(calls).includes("cp-close"), "the handle WAS consulted (closed), so the no-exit assertion below is not vacuous");
	assert.ok(!names(calls).includes("enqueue"));
	assert.ok(!names(calls).includes("cp-exit"));
});

test("completed and policy exits never enqueue, and remove the store entry, the pointer and the ledger", async () => {
	for (const code of [0, 2]) {
		const holder = [];
		const { deps: d, calls, ledger, pointers } = deps({ runContainer: async () => ({ code, aborted: false, checkpoint: checkpointHandle(holder) }) });
		const r = await runJob(job, d);
		assert.equal(r.outcome, code === 0 ? "completed" : "policy");
		assert.ok(!names(calls).includes("enqueue"));
		assert.ok(!holder.some((c) => c[0] === "cp-exit"), "no exit checkpoint");
		assert.ok(holder.some((c) => c[0] === "cp-close"), "closed");
		assert.ok(calls.some((c) => c[0] === "store-remove" && c[1] === RUN));
		assert.ok(calls.some((c) => c[0] === "pointer-remove" && c[1] === RUN));
		assert.equal(pointers.has(RUN), false);
		assert.ok(ledger.calls.some((c) => c[0] === "remove" && c[1] === RUN));
	}
});

test("a worker abort of an armed job is policy: no exit checkpoint, no enqueue", async () => {
	const holder = [];
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 137, aborted: true, checkpoint: checkpointHandle(holder) }) });
	const r = await runJob(job, d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "worker-abort"]);
	assert.ok(!holder.some((c) => c[0] === "cp-exit"));
	assert.ok(!names(calls).includes("enqueue"));
});

// Issue #686 part 3, review round 2 of #714: a venue whose box was not confirmed gone after the run (`lingering`).
test("a lingering box: no exit checkpoint on any exit; a forge infra exit still recovers, from the last committed checkpoint", async () => {
	const holder = [];
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 1, aborted: false, lingering: true, checkpoint: checkpointHandle(holder) }) });
	const r = await runJob(job, d);
	assert.equal(r.reason, RECOVERY_ENQUEUED, "infrastructure as before: the retry or recovery gets a fresh tree");
	assert.ok(!holder.some((c) => c[0] === "cp-exit"), "no snapshot of a tree something may still write");
	assert.ok(holder.some((c) => c[0] === "cp-close"), "the handle WAS consulted, so the no-exit assertion is not vacuous");
	assert.ok(names(calls).includes("enqueue"));
});

test("a lingering box (CONST-RETRY-INFRA-ONLY): a completed run and a folder job's infra exit RETURN the named result; exit 2 keeps its own", async () => {
	const { OPENSHELL_BIND_LINGERING } = await import("../src/backends.mjs");
	for (const [code, kindJob] of [[0, job], [1, { ...job, kind: "local", recover: false }], [7, { ...job, kind: "local", recover: false }]]) {
		const holder = [];
		const { deps: d, calls } = deps({ runContainer: async () => ({ code, aborted: false, lingering: true, checkpoint: checkpointHandle(holder) }) });
		const r = await runJob(kindJob, d);
		assert.deepEqual([r.outcome, r.reason, r.exitCode, r.budgetReserved], ["policy", OPENSHELL_BIND_LINGERING.reason, code, true], `exit ${code} on ${kindJob.kind}`);
		assert.ok(calls.some((c) => c[0] === "comment" && c[1] === OPENSHELL_BIND_LINGERING.comment), "its fixed comment");
		assert.ok(!names(calls).includes("enqueue"), "never a second agent on that tree");
		assert.ok(!holder.some((c) => c[0] === "cp-exit"));
	}
	const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, lingering: true }) });
	const r = await runJob(job, d);
	assert.equal(r.outcome, "policy");
	assert.notEqual(r.reason, OPENSHELL_BIND_LINGERING.reason, "a determinate refusal keeps its own reason");
	const stopped = deps({ runContainer: async () => ({ code: 137, aborted: true, lingering: true }) });
	assert.equal((await runJob(job, stopped.deps)).reason, "worker-abort", "a stop stays a stop");
});

test("a container the checkpointer stopped (it could not unpause it) is an infra exit: exit checkpoint, recovery queued", async () => {
	const holder = [];
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 137, aborted: false, checkpointStopped: true, checkpoint: checkpointHandle(holder) }) });
	const r = await runJob(job, d);
	assert.equal(r.reason, RECOVERY_ENQUEUED);
	assert.ok(holder.some((c) => c[0] === "cp-exit"));
	assert.ok(names(calls).includes("enqueue"));
});

test("close() that answers nothing falls back to the handle's stats() function", async () => {
	const handle = { exit: async () => ({ seq: 1 }), close: async () => null, stats: () => ({ written: 7, failed: 0, skipped: 1 }) };
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, checkpoint: handle }) });
	assert.deepEqual((await runJob(job, d)).checkpoints, { written: 7, failed: 0, skipped: 1 });
});

test("a handle that throws, or none at all, is no exit checkpoint and no failure", async () => {
	const bad = { exit: async () => Promise.reject(new Error("x")), close: async () => Promise.reject(new Error("y")) };
	const a = deps({ runContainer: async () => ({ code: 1, aborted: false, checkpoint: bad }) });
	assert.equal((await runJob(job, a.deps)).reason, RECOVERY_ENQUEUED);
	const b = deps({ runContainer: async () => ({ code: 1, aborted: false }) });
	assert.equal((await runJob(job, b.deps)).reason, RECOVERY_ENQUEUED, "the pointer of a live checkpoint is enough");
});

test("the runner's recovery counts reach the record's recovered, rebuilt", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, recovery: { orphans: 3, replayed: 1, interrupted: 1, notStarted: 1, path: "/etc/passwd" } }) });
	const r = await runJob(recoveryJob(2), d);
	const rec = buildRecord({ job: { id: `${RUN}.r2`, data: recoveryJob(2) }, result: r });
	assert.equal(rec.recoveryOf, RUN);
	assert.deepEqual(rec.recovered, { from: "live", n: 2, fromAttempt: 1, checkpointSeq: 4, orphans: 3, replayed: 1, interrupted: 1, notStarted: 1, countsFrom: "exit-line" });
});

test("a recovery with no exit line takes its counts from the transcript, labelled transcript, never into progress (#662)", async () => {
	const progress = { turns: 2, steps: 3, interrupted: 3, replayed: 2, recoveryInterrupted: 2, recoveryNotStarted: 1 };
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, progress }) });
	const r = await runJob(recoveryJob(2), d);
	const rec = buildRecord({ job: { id: `${RUN}.r2`, data: recoveryJob(2) }, result: r });
	assert.deepEqual(rec.recovered, { from: "live", n: 2, fromAttempt: 1, checkpointSeq: 4, orphans: 5, replayed: 2, interrupted: 2, notStarted: 1, countsFrom: "transcript" });
	assert.deepEqual(rec.progress, { turns: 2, steps: 3, interrupted: 3, replayed: 2 }, "the reducer's recovery keys never reach progress");
});

test("the exit line wins over the transcript's counts; a transcript with no mark leaves the counts null (#662)", async () => {
	const progress = { replayed: 9, recoveryInterrupted: 9, recoveryNotStarted: 9 };
	const a = deps({ runContainer: async () => ({ code: 0, aborted: false, progress, recovery: { orphans: 1, replayed: 1, interrupted: 0, notStarted: 0 } }) });
	const ra = buildRecord({ job: { id: `${RUN}.r1`, data: recoveryJob(1) }, result: await runJob(recoveryJob(1), a.deps) });
	assert.deepEqual([ra.recovered.orphans, ra.recovered.replayed, ra.recovered.countsFrom], [1, 1, "exit-line"]);
	const b = deps({ runContainer: async () => ({ code: 0, aborted: false, progress: { turns: 4, steps: 2 } }) });
	const rb = buildRecord({ job: { id: `${RUN}.r1`, data: recoveryJob(1) }, result: await runJob(recoveryJob(1), b.deps) });
	assert.deepEqual(rb.recovered, { from: "live", n: 1, fromAttempt: 1, checkpointSeq: 4, orphans: null, replayed: null, interrupted: null, notStarted: null });
});

// ── local ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("a local job with run.recover is not armed: recoverSkipped local, no ledger, no store, today's run", async () => {
	const { deps: d, calls, ledger } = deps({ prepareWorkspace: async () => ({ workspace: "/f", jobDir: "/j" }) });
	const r = await runJob({ kind: "local", folder: "/f", task: "t", provider: "anthropic", model: "m", recover: true }, d);
	assert.equal(r.outcome, "completed");
	assert.equal(r.recoverSkipped, "local");
	assert.deepEqual(ledger.calls, []);
	assert.ok(!names(calls).includes("primeBase"));
	assert.deepEqual(calls.find((c) => c[0] === "run-container")[1], { recover: false, recovering: false, checkpoint: null });
	assert.equal(buildRecord({ job: { id: "local-1", data: { kind: "local", recover: true } }, result: r }).recoverSkipped, "local");
});

test("a job that never armed run.recover touches none of it and its result has no new key", async () => {
	const { deps: d, ledger, calls } = deps();
	const r = await runJob({ ...job, recover: undefined }, d);
	assert.deepEqual(ledger.calls, []);
	assert.ok(!names(calls).includes("primeBase"));
	for (const k of ["recoverSkipped", "recovered", "checkpoints"]) assert.equal(Object.hasOwn(r, k), false, k);
});

// ── the money property ──────────────────────────────────────────────────────────────────────────────────────────

/** A small seeded PRNG, so a failure names its seed and replays. */
function prng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

test("PROPERTY: over random crash points, the dollar keys never exceed (containers started) x cap", async () => {
	const CAP = 2 * USD;
	const steps = ["complete", "policy", "infra", "crash", "reserveUnsent", "reserveLost", "seqFail", "neverStarted"];
	// The property must not pass vacuously: enough trials have to reach a recovery and settle a crashed hold.
	let recoveries = 0;
	let crashedSettled = 0;
	for (let seed = 1; seed <= 300; seed++) {
		const rand = prng(seed);
		const redis = keyedRedis();
		const ledger = fakeLedger();
		const store = { alive: true };
		const pointers = new Map();
		let containers = 0;
		let next = { j: { ...job, maxCostMicros: CAP } };
		const trail = [];
		while (next) {
			const current = next;
			next = null;
			const step = steps[Math.floor(rand() * steps.length)];
			trail.push(step);
			const n = current.j.recovery ?? 0;
			ledger.fail.reserveHold = step === "reserveUnsent" ? "unsent" : step === "reserveLost" ? "lost" : undefined;
			const realSeq = ledger._seq ?? (ledger._seq = ledger.nextSeq);
			ledger.nextSeq = step === "seqFail" ? async () => ({ error: "valkey" }) : realSeq;
			const tokens = { input: 1, output: 1, total: 2, cost: rand() * 2, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: CAP, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
			const runContainer = async () => {
				containers++;
				pointers.set(RUN, { v: 1, host: HOST, hostQueue: null, seq: containers, attempt: containers, at: 1, jobDir: "job-x" });
				if (step === "crash") throw new Error("the worker died mid-run");
				if (step === "neverStarted") return { code: 125, aborted: false };
				const code = step === "complete" ? 0 : step === "policy" ? 2 : 1;
				return { code, aborted: false, exitLineCode: code, tokens };
			};
			const enqueueRecovery = async () => (n + 1 <= RECOVERY_CAP ? ((next = { j: { ...job, maxCostMicros: CAP, recoveryOf: RUN, recovery: n + 1 } }), { enqueued: true, jobId: `${RUN}.r${n + 1}`, n: n + 1 }) : { enqueued: false, reason: "cap" });
			const { deps: d } = deps({
				redis,
				dollarCaps: { day: 1000 * USD, week: null, month: null },
				runBudgetLedger: ledger,
				runContainer,
				enqueueRecovery,
				readCheckpointPointer: async ({ runId }) => pointers.get(runId) ?? null,
				removeCheckpointPointer: async ({ runId }) => pointers.delete(runId),
				workspaceCheckpointer: { ...fakeCheckpointer([]), readManifest: async () => (store.alive ? { ok: true, manifest: MANIFEST, transcriptPath: "/t" } : { absent: true }), remove: async () => ((store.alive = false), { removed: true }) },
			});
			if (current.j.recoveryOf) recoveries++;
			const settleCrashed = ledger.settleCrashed;
			ledger.settleCrashed = async (...a) => {
				const r = await settleCrashed(...a);
				crashedSettled += r.settled.length;
				return r;
			};
			try {
				await runJob(current.j, d);
			} catch {
				// A crash (the worker died) is continued by the stall path's recovery, as start.mjs would enqueue it; a
				// never-started or ledger fault is BullMQ's retry of the same attempt.
				if (step === "crash" && n + 1 <= RECOVERY_CAP && pointers.has(RUN)) next = { j: { ...job, maxCostMicros: CAP, recoveryOf: RUN, recovery: n + 1 } };
				else if (["reserveUnsent", "reserveLost", "seqFail", "neverStarted"].includes(step) && trail.length < 8) next = current;
			}
			const total = redis.store.get(DAY) ?? 0;
			assert.ok(total >= 0, `seed ${seed}: a negative window (${trail.join(",")})`);
			assert.ok(total <= containers * CAP, `seed ${seed}: ${total} > ${containers} x ${CAP} after ${trail.join(",")}`);
			ledger.settleCrashed = settleCrashed;
		}
	}
	assert.ok(recoveries > 50, `only ${recoveries} recoveries ran`);
	assert.ok(crashedSettled > 10, `only ${crashedSettled} crashed holds settled`);
});

test("a recovery asks for a salvage checkpoint after the pointer read and before the manifest read; a failing one is not fatal", async () => {
	const { deps: d, calls } = deps({ salvageCheckpoint: async (args) => (calls.push(["salvage", args.runId, args.attempt, args.pointer.jobDir]), { seq: 5 }) });
	const r = await runJob(recoveryJob(1), d);
	assert.equal(r.outcome, "completed");
	const order = names(calls).filter((n) => ["readPointer", "salvage", "readManifest"].includes(n));
	assert.deepEqual(order, ["readPointer", "salvage", "readManifest"]);
	assert.deepEqual(calls.find((c) => c[0] === "salvage").slice(1), [RUN, 1, "job-abc"]);
	const bad = deps({ salvageCheckpoint: async () => Promise.reject(new Error("x")) });
	assert.equal((await runJob(recoveryJob(1), bad.deps)).outcome, "completed");
	const fresh = deps({ salvageCheckpoint: async () => (calls.push(["salvage-fresh"]), { seq: 1 }) });
	await runJob(job, fresh.deps);
	assert.ok(!names(calls).includes("salvage-fresh"), "a fresh run never salvages");
});

// ── review round 1 ──────────────────────────────────────────────────────────────────────────────────────────────

test("the base-running check excludes the recovery's own entry, with the REAL running-jobs list", async () => {
	const ran = async (current, held) => {
		const runningJobs = makeRunningJobs();
		for (const id of held) runningJobs.add({ id });
		const { deps: d, calls } = deps({ runningJobs });
		try {
			await runJob(recoveryJob(current), d);
			return names(calls).includes("run-container") ? "ran" : "other";
		} catch (e) {
			return e instanceof RecoveryWaitHold ? "waits" : "threw";
		}
	};
	assert.equal(await ran(1, [`${RUN}.r1`]), "ran", "only itself: proceeds");
	assert.equal(await ran(1, [`${RUN}.r1`, RUN]), "waits", "the base is running here");
	assert.equal(await ran(2, [`${RUN}.r2`, `${RUN}.r1`]), "waits", "an earlier recovery is still running here");
	assert.equal(await ran(2, [`${RUN}.r2`, "other-job"]), "ran");
});

test("a fresh run whose base holds .pi/extensions is not armed: no ledger, no prime, no checkpoint args, recoverSkipped workspace-extensions", async () => {
	const { deps: d, calls, ledger } = deps({ baseHasExtensions: async () => true });
	const r = await runJob(job, d);
	assert.equal(r.outcome, "completed");
	assert.equal(r.recoverSkipped, "workspace-extensions");
	assert.deepEqual(ledger.calls, []);
	assert.ok(!names(calls).includes("primeBase"));
	assert.deepEqual(calls.find((c) => c[0] === "run-container")[1], { recover: false, recovering: false, checkpoint: null });
	assert.ok(!names(calls).includes("store-remove"), "not armed: no durable cleanup either");
	assert.equal(buildRecord({ job: { id: RUN, data: job }, result: r }).recoverSkipped, "workspace-extensions");
	// An infra exit of such a run is today's retry, never a recovery.
	const b = deps({ baseHasExtensions: async () => true, runContainer: async () => ({ code: 1, aborted: false }) });
	await assert.rejects(runJob(job, b.deps), (e) => e instanceof InfraRetry && e.recoverSkipped === "workspace-extensions");
	assert.ok(!names(b.calls).includes("enqueue"));
	// A base that could not be read is not armed either (fail closed), and says base-unprimed.
	const c = deps({ baseHasExtensions: async () => Promise.reject(new Error("x")) });
	const rc = await runJob(job, c.deps);
	assert.equal(rc.recoverSkipped, "base-unprimed");
	assert.deepEqual(c.ledger.calls, []);
});

test("a recovery of a base with .pi/extensions is refused as recovery-unsafe-extensions, before the restore and any reserve", async () => {
	const { deps: d, calls, redis } = deps({ baseHasExtensions: async () => true });
	const r = await runJob(recoveryJob(1), d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "recovery-unsafe-extensions"]);
	assert.ok(calls.some((c) => c[0] === "comment" && c[1] === RECOVERY_COMMENTS["recovery-unsafe-extensions"]));
	assert.ok(!names(calls).includes("restore"));
	assert.equal(redis.ops.filter((o) => o[0] === "incr").length, 0);
});

// Issue #800: a recovery's record names the base its workspace was restored to, the one the checkpoint's arguments take.
test("a recovery's base commit is its checkpoint's, and a refusal after the prepare names none", async () => {
	const imaged = { imagePreflight: async () => ({ ok: true, image: "pi-job:4.3.1", piVersion: PI, capabilities: ["recover"], imageDigest: `sha256:${"d".repeat(64)}` }) };
	const moved = "e".repeat(40);
	const recovered = deps({ ...imaged, prepareWorkspace: async () => ({ workspace: "/j/workspace", jobDir: "/j", sha: moved }) });
	assert.equal((await runJob(recoveryJob(1), recovered.deps)).loaded.baseSha, BASE, "the manifest's, whatever the preparer returned");
	const fresh = deps(imaged);
	assert.equal((await runJob(job, fresh.deps)).loaded.baseSha, BASE, "a fresh run's is what it prepared");
	const unsafe = deps({ ...imaged, baseHasExtensions: async () => true });
	const refused = await runJob(recoveryJob(1), unsafe.deps);
	assert.equal(refused.reason, "recovery-unsafe-extensions");
	assert.equal(refused.loaded.image, "pi-job:4.3.1");
	assert.equal(Object.hasOwn(refused.loaded, "baseSha"), false, "it loaded nothing, so it has nothing to point at, and its record is what it was");
});

test("every never-started fault of a RECOVERY job becomes a 60 s wait hold, never a spent attempt", async () => {
	const cases = {
		"pointer read throws": { readCheckpointPointer: async () => Promise.reject(new Error("x")) },
		"claimSlot error": { runBudgetLedger: fakeLedger({ fail: { claimSlot: true } }) },
		"nextSeq error, no dollar windows": { runBudgetLedger: fakeLedger({ fail: { nextSeq: true } }) },
		"reserveHold unanswered": { runBudgetLedger: fakeLedger({ fail: { reserveHold: "lost" } }), dollarCaps: { day: 10 * USD, week: null, month: null } },
		"restore skipped": { workspaceCheckpointer: fakeCheckpointer([], { restore: { skipped: "locked" } }) },
		"trust reset failed": { resetTrustPaths: async () => Promise.reject(new Error("x")) },
		"staging failed": { stageRecovered: async () => null },
		"store fetch failed": { prepareWorkspace: async () => Promise.reject(new InfraRetry("prepare-github: the checkpoint store's base commit could not be fetched", { reason: "container-never-started" })) },
		"extensions unreadable": { baseHasExtensions: async () => Promise.reject(new Error("x")) },
		"exit 125": { runContainer: async () => ({ code: 125, aborted: false }) },
	};
	for (const [name, over] of Object.entries(cases)) {
		const { deps: d } = deps(over);
		await assert.rejects(runJob({ ...recoveryJob(1), maxCostMicros: 2 * USD }, d), (e) => e instanceof RecoveryWaitHold && e.recoveryWaitMs === RECOVERY_RETRY_WAIT_MS && e.reason === "container-never-started", name);
	}
	// The pointer missing beside a store still there, too.
	const m = deps();
	m.pointers.clear();
	await assert.rejects(runJob(recoveryJob(1), m.deps), (e) => e instanceof RecoveryWaitHold && e.recoveryWaitMs === RECOVERY_RETRY_WAIT_MS && e.recoveryRetry === true, "its own start failed: a retry, not a wait for a running attempt (issue #1298)");
	// A FRESH job's never-started fault stays an ordinary retry: it has its attempts.
	const f = deps({ runBudgetLedger: fakeLedger({ fail: { nextSeq: true } }) });
	await assert.rejects(runJob(job, f.deps), (e) => e instanceof InfraRetry && !(e instanceof RecoveryWaitHold) && e.reason === "container-never-started");
});

test("a pointer read that THROWS with the store absent is a wait hold, never recovery-superseded", async () => {
	const { deps: d, calls } = deps({ readCheckpointPointer: async () => Promise.reject(new Error("x")), workspaceCheckpointer: fakeCheckpointer([], { manifest: null }) });
	await assert.rejects(runJob(recoveryJob(1), d), (e) => e instanceof RecoveryWaitHold);
	assert.ok(!names(calls).includes("comment"));
});

test("a recovery whose container ran and ended infra, with no further recovery queued, RETURNS recovery-failed with its comment", async () => {
	// The pointer is there for the gates, and gone after the exit (nothing to continue from).
	let reads = 0;
	const pointerOnce = async () => (reads++ === 0 ? { v: 1, host: HOST, hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" } : null);
	for (const over of [{ enqueueRecovery: async () => ({ enqueued: false, reason: "cap" }) }, { readCheckpointPointer: pointerOnce }]) {
		const { deps: d, calls } = deps({ runContainer: async () => ({ code: 1, aborted: false }), ...over });
		const r = await runJob(recoveryJob(2), d);
		assert.deepEqual([r.outcome, r.reason, r.exitCode], ["failed", "recovery-failed", 1]);
		assert.ok(calls.some((c) => c[0] === "comment" && c[1] === RECOVERY_COMMENTS["recovery-failed"]));
		assert.ok(names(calls).includes("store-remove"), "the run's final outcome cleans up");
	}
	// One that WAS queued returns recovery-enqueued as the base does.
	const q = deps({ runContainer: async () => ({ code: 1, aborted: false }) });
	assert.equal((await runJob(recoveryJob(1), q.deps)).reason, RECOVERY_ENQUEUED);
});

test("a limit after tools: an armed run goes on from its checkpoint, one with none ends without a throw, and a recovery keeps its own end (issue #1592)", async () => {
	const infra = { runContainer: async () => ({ code: 1, aborted: false, tokens: { metered: true, cost: 0.25 } }), limitAfterTools: () => true };
	const goesOn = deps(infra);
	const first = await runJob(job, goesOn.deps);
	assert.deepEqual([first.outcome, first.reason], ["failed", RECOVERY_ENQUEUED]);
	assert.ok(goesOn.calls.some((c) => c[0] === "enqueue"));
	assert.ok(!names(goesOn.calls).includes("comment"), "the run goes on, so nobody is told that it ended");
	const said = FAILED_COMMENT_BY_REASON[SUBSCRIPTION_LIMIT_AFTER_TOOLS];
	for (const [name, over] of [["the enqueuer refused", { enqueueRecovery: async () => ({ enqueued: false, reason: "cap" }) }], ["no checkpoint", { readCheckpointPointer: async () => null }]]) {
		const { deps: d, calls } = deps({ ...infra, ...over });
		const r = await runJob(job, d);
		assert.deepEqual([r.outcome, r.reason, r.exitCode, r.budgetReserved, r.tokens.cost], ["failed", SUBSCRIPTION_LIMIT_AFTER_TOOLS, 1, true, 0.25], name);
		assert.deepEqual(calls.filter((c) => c[0] === "comment").map((c) => c[1]), [said], `${name}: said once, by the processor`);
		assert.ok(names(calls).includes("store-remove"), `${name}: the run is over, so its checkpoint goes`);
	}
	// A job that takes no checkpoints at all.
	const plain = deps(infra);
	const r = await runJob({ ...job, recover: false }, plain.deps);
	assert.deepEqual([r.outcome, r.reason], ["failed", SUBSCRIPTION_LIMIT_AFTER_TOOLS]);
	// A recovery's own container that met the limit, with no further recovery to queue.
	const again = deps({ ...infra, enqueueRecovery: async () => ({ enqueued: false, reason: "cap" }) });
	assert.equal((await runJob(recoveryJob(2), again.deps)).reason, "recovery-failed");
});

test("only this host's own reading of the limit ends a job: a field of the container's answer is not it (issue #1592)", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 1, aborted: false, limitAfterTools: true, limitStands: true, quotaExhausted: true }) });
	await assert.rejects(runJob({ ...job, recover: false }, d), (e) => e instanceof InfraRetry && e.reason === "container-infra-exit");
});

test("a settled base record supersedes a recovery FIRST, before the pointer and store logic, silently and without cleanup", async () => {
	const seen = [];
	const readRecord = async (id) => (seen.push(id), id === RUN ? { jobId: RUN, outcome: "completed" } : null);
	// The half-failed cleanup: pointer deleted, store still there.
	const { deps: d, calls, pointers } = deps({ readRecord });
	pointers.clear();
	const r = await runJob(recoveryJob(2), d);
	assert.deepEqual([r.outcome, r.reason], ["policy", "recovery-superseded"]);
	assert.ok(!names(calls).includes("readPointer"), "decided before the pointer");
	assert.ok(!names(calls).includes("comment"));
	assert.ok(!names(calls).some((n) => n === "store-remove" || n === "pointer-remove"));
	assert.deepEqual(seen, [RUN]);
	// An earlier recovery's settled record counts too; a failed (recovery-enqueued) one does not.
	const r1 = deps({ readRecord: async (id) => (id === `${RUN}.r1` ? { jobId: id, outcome: "policy" } : id === RUN ? { jobId: RUN, outcome: "failed", reason: RECOVERY_ENQUEUED } : null) });
	assert.equal((await runJob(recoveryJob(2), r1.deps)).reason, "recovery-superseded");
	const notYet = deps({ readRecord: async (id) => (id === RUN ? { jobId: RUN, outcome: "failed", reason: RECOVERY_ENQUEUED } : null) });
	assert.equal((await runJob(recoveryJob(1), notYet.deps)).outcome, "completed");
	// A record under another id (sanitised names collide) is not this run's.
	const other = deps({ readRecord: async () => ({ jobId: "someone-else", outcome: "completed" }) });
	assert.equal((await runJob(recoveryJob(1), other.deps)).outcome, "completed");
});

// Issue #811: ids come back after a lost queue and a hand redelivery, while records stay for the retention window. The
// recovery's data carries the base run's creation time (`recoveryOfCreatedAt`), and a settled record from before it, less
// the clock skew, is an older job's and settles nothing: the lost run is continued, never ended as superseded in silence.
test("a recovery is superseded only by its own run's settled record: an older job's under the same id settles nothing", async () => {
	const createdAt = NOW.getTime() - 3_600_000;
	const at = (ms) => new Date(ms).toISOString();
	const older = (id, outcome = "completed") => ({ jobId: id, outcome, startedAt: at(createdAt - 20 * 86_400_000), endedAt: at(createdAt - 20 * 86_400_000 + 600_000) });
	const timed = (n) => ({ ...recoveryJob(n), recoveryOfCreatedAt: createdAt });
	for (const [label, n, records] of [
		["an older job's completed record under the run id", 1, { [RUN]: older(RUN) }],
		["an older job's policy record under the run id", 1, { [RUN]: older(RUN, "policy") }],
		["an older job's completed record under an earlier recovery's id", 2, { [RUN]: { jobId: RUN, outcome: "failed", reason: RECOVERY_ENQUEUED, startedAt: at(createdAt + 1000), endedAt: at(createdAt + 60_000) }, [`${RUN}.r1`]: older(`${RUN}.r1`) }],
		// A record with no start is judged by its end: one long before the run is another job's.
		["no start, an end long before the run", 1, { [RUN]: { ...older(RUN), startedAt: null } }],
	]) {
		const { deps: d, calls } = deps({ readRecord: async (id) => records[id] ?? null });
		const r = await runJob(timed(n), d);
		assert.equal(r.outcome, "completed", `${label}: ${JSON.stringify(r)}`);
		assert.ok(names(calls).includes("restore"), `${label}: continued from its checkpoint`);
	}
	// Its own run's settled record still supersedes it: started after the run was created, or within the clock skew before.
	for (const [label, rec] of [
		["started after the run was created", { jobId: RUN, outcome: "completed", startedAt: at(createdAt + 1000), endedAt: at(createdAt + 60_000) }],
		["started within the clock skew before it", { jobId: RUN, outcome: "policy", startedAt: at(createdAt - 4 * 60_000), endedAt: at(createdAt + 60_000) }],
		["no start, an end after it", { jobId: RUN, outcome: "completed", startedAt: null, endedAt: at(createdAt + 60_000) }],
		// A time that does not parse is not taken for another job's: re-running a run that may have completed pays twice.
		["no time that parses", { jobId: RUN, outcome: "completed", startedAt: "not a time", endedAt: null }],
	]) {
		const { deps: d, calls } = deps({ readRecord: async (id) => (id === RUN ? rec : null) });
		const r = await runJob(timed(1), d);
		assert.deepEqual([r.outcome, r.reason], ["policy", "recovery-superseded"], label);
		assert.ok(!names(calls).includes("comment"), `${label}: silent`);
	}
	// A recovery queued without the time (a build from before it) keeps the check without an age.
	const untimed = deps({ readRecord: async (id) => (id === RUN ? older(RUN) : null) });
	assert.equal((await runJob(recoveryJob(1), untimed.deps)).reason, "recovery-superseded");
	// The reader is handed the rule, so it can pass over a stale record on this host and ask the fleet's copy.
	const own = { jobId: RUN, outcome: "completed", startedAt: at(createdAt + 1000), endedAt: at(createdAt + 60_000) };
	const asked = [];
	const twoSides = deps({ readRecord: async (id, { keep } = {}) => (asked.push(typeof keep), id === RUN ? [older(RUN), own].find((rec) => keep(rec)) ?? null : null) });
	assert.equal((await runJob(timed(1), twoSides.deps)).reason, "recovery-superseded");
	assert.deepEqual(asked, ["function"]);
});

test("a fresh or retried armed attempt never calls settleCrashed", async () => {
	const ledger = fakeLedger();
	for (let i = 0; i < 2; i++) {
		const { deps: d } = deps({ runBudgetLedger: ledger });
		await runJob(job, d).catch(() => {});
	}
	assert.ok(ledger.calls.some((c) => c[0] === "nextSeq"));
	assert.ok(!ledger.calls.some((c) => c[0] === "settleCrashed"));
});

test("a never-started throw whose ledger release answers 'not-held' gives nothing back: the floor", async () => {
	const ledger = fakeLedger();
	ledger.releaseHold = async () => "not-held";
	const { deps: d, redis } = deps({ runBudgetLedger: ledger, dollarCaps: { day: 10 * USD, week: null, month: null }, runContainer: async () => ({ code: 125, aborted: false }) });
	await assert.rejects(runJob({ ...job, maxCostMicros: 2 * USD }, d), (e) => e instanceof InfraRetry && e.dollars?.basis === "floor");
	assert.equal(redis.store.get(DAY), 2 * USD, "no window key moved back");
	assert.ok(!redis.ops.some((o) => o[1] === DAY && o[0] !== "incrby"), "no release op on the window key");
});

test("an OOM-killed armed exit takes no exit checkpoint and queues nothing", async () => {
	const holder = { calls: null };
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 137, aborted: false, exitOomKilled: true, exitAuth: "verified", memoryLimit: 100, resources: { memPeak: 95, oomKills: 1 }, checkpoint: checkpointHandle(holder.calls) }) });
	holder.calls = calls;
	const r = await runJob(job, d);
	assert.equal(r.outcome, "policy");
	assert.ok(names(calls).includes("cp-close"));
	assert.ok(!names(calls).includes("cp-exit"));
	assert.ok(!names(calls).includes("enqueue"));
});

test("recovered.from is the manifest's kind: exit and salvage", async () => {
	for (const kind of ["exit", "salvage"]) {
		const { deps: d } = deps({ workspaceCheckpointer: fakeCheckpointer([], { manifest: { ...MANIFEST, kind, seq: 7, attempt: 3 } }) });
		const r = await runJob(recoveryJob(1), d);
		assert.deepEqual([r.recovered.from, r.recovered.checkpointSeq, r.recovered.fromAttempt], [kind, 7, 3]);
	}
});

test("a refusal after a carried slot reports budgetReserved true", async () => {
	const ledger = fakeLedger();
	await ledger.claimSlot(RUN);
	const { deps: d } = deps({ runBudgetLedger: ledger, dollarCaps: { day: 1 * USD, week: null, month: null } });
	const r = await runJob({ ...job, maxCostMicros: 2 * USD }, d);
	assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", "dollar-cap", true]);
});


test("a recovered managed fork resumes its own checkpoint and namespace without reopening its parent source", async () => {
	const target = { type: "issue", number: 7 };
	const rootKey = sessionKeyFor({ ...job, target });
	const fork = { id: "a".repeat(32), rootKey, fromJob: "gh-parent", fromEntry: "1234abcd", position: "at", sourceDigest: "b".repeat(64) };
	for (const resume of [true, false, undefined]) {
		const j = { ...recoveryJob(), target, fork, forkReserveMicros: null, forkPolicy: "c".repeat(64), resume };
		const { deps: d, calls } = deps({
			sessionsDir: "/sessions", checkForkPolicy: async () => ({ ok: true }),
			forkStore: { readPoint: async () => { throw new Error("must not reopen original source"); } },
			stageRecovered: async (args) => { assert.equal(args.job.fork.id, fork.id); assert.equal(args.job.resume, resume); return { hostDir: "/j/session", key: `${rootKey}.${fork.id}`, resume: true, reason: "recovered" }; },
			runContainer: async (ctx) => { assert.equal(ctx.recovering, true); assert.equal(ctx.prepared.session.key, `${rootKey}.${fork.id}`); assert.deepEqual(ctx.job.fork, fork); return { code: 0, aborted: false }; },
		});
		const result = await runJob(j, d);
		assert.equal(result.outcome, "completed");
		assert.equal(result.recovered.n, 1);
		assert.equal(names(calls).includes("restore"), true);
	}
});

const RANDOM_BINDING = { ref: "anthropic/m", billing: "subscription", binding: "a".repeat(64) };
const randomRecovery = () => ({ ...recoveryJob(1), modelSelection: { strategy: "random", candidates: [RANDOM_BINDING.ref] }, models: [RANDOM_BINDING.ref], modelSelectionRecovery: RANDOM_BINDING, modelSelectionBilling: RANDOM_BINDING.billing, modelSelectionBinding: RANDOM_BINDING.binding });
const randomImage = async () => ({ ok: true, piVersion: PI, capabilities: ["recover", "exitAuth", "modelFailover", "modelPolicy"] });

test("random recovery rechecks the saved model/account annotation before mint, clone or reservations", async () => {
	for (const modelSelection of [undefined, { invalid: true }, { ...RANDOM_BINDING, binding: "b".repeat(64) }, { ...RANDOM_BINDING, billing: "api", binding: null }]) {
		const store = fakeCheckpointer([]);
		store.readManifest = async () => ({ ok: true, manifest: MANIFEST, transcriptPath: "/t", ...(modelSelection ? { modelSelection } : {}) });
		const { deps: d, calls, ledger, redis } = deps({ imagePreflight: randomImage, workspaceCheckpointer: store });
		const result = await runJob(randomRecovery(), d);
		assert.equal(result.reason, "model-selection-continuation-unavailable");
		assert.equal(result.budgetReserved, false);
		assert.ok(!names(calls).includes("mint") && !names(calls).includes("prepare") && !names(calls).includes("run-container"));
		assert.ok(!ledger.calls.some((c) => ["claimSlot", "nextSeq"].includes(c[0])));
		assert.equal(redis.ops.filter((o) => ["incr", "incrby"].includes(o[0])).length, 0);
	}
});

test("random recovery holds newer annotations and retries transient reads without removing the checkpoint", async () => {
	for (const modelSelection of [{ newer: true }, { unavailable: "EIO" }]) {
		const storeCalls = [];
		const store = fakeCheckpointer(storeCalls);
		store.readManifest = async () => ({ ok: true, manifest: MANIFEST, transcriptPath: "/t", modelSelection });
		const { deps: d, calls, pointers, ledger, redis } = deps({ imagePreflight: randomImage, workspaceCheckpointer: store });
		await assert.rejects(runJob(randomRecovery(), d), (error) => modelSelection.newer ? error instanceof NewerReleaseHold : error instanceof InfraRetry);
		assert.ok(!names(calls).includes("mint") && !names(calls).includes("prepare"));
		assert.ok(!names(storeCalls).includes("store-remove") && !names(calls).includes("pointer-remove"));
		assert.equal(pointers.has(RUN), true);
		assert.ok(!ledger.calls.some((c) => ["claimSlot", "nextSeq", "remove"].includes(c[0])));
		assert.equal(redis.ops.filter((o) => ["incr", "incrby"].includes(o[0])).length, 0);
	}
});

test("random recovery passes its locked account to salvage and writes it into every new checkpoint", async () => {
	let salvage;
	const store = fakeCheckpointer([]);
	store.readManifest = async () => ({ ok: true, manifest: MANIFEST, transcriptPath: "/t", modelSelection: RANDOM_BINDING });
	const { deps: d, calls } = deps({ imagePreflight: randomImage, workspaceCheckpointer: store, salvageCheckpoint: async (args) => (salvage = args, { skipped: "test" }) });
	assert.equal((await runJob(randomRecovery(), d)).outcome, "completed");
	assert.deepEqual(salvage.modelSelection, RANDOM_BINDING);
	assert.deepEqual(calls.find((c) => c[0] === "run-container")[1].checkpoint.meta.modelSelection, RANDOM_BINDING);
});
