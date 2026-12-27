import assert from "node:assert/strict";
import { parsePauseWindows, pauseHoldOfEverything, pauseWindowDigest } from "../src/pause-windows.mjs";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { DISPATCHER_STATE_LIMITS, dispatcherEventId, makeDispatcherStore, utcDay } from "../src/dispatcher-store.mjs";
import { DISPATCHER_RECONCILE_GRACE_MS, makeDispatcherRuntime, prepareDispatcherDecision } from "../src/dispatcher-runtime.mjs";
import { makeWatchRuntime } from "../src/watch-runtime.mjs";
import { neverOnCredit } from "../src/plan-credit.mjs";
import { readWatchDecision } from "../../image/runner/src/watch-decision.mjs";
import { readWatchMode } from "../../image/runner/src/watch.mjs";

// Issue #1097: the dispatcher engine against a real Valkey: its admission, day holds, settles, refusals and the boot
// reconciliation, and the shadow decision's path through the watch runtime and the job folder.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("dispatcher engine integration requires VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set";
const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2030, 0, 15, 23, 59, 0);

async function valkey(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `test-dispatcher-${randomBytes(8).toString("hex")}`;
	t.after(async () => {
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500);
			cursor = next;
			for (const key of keys) await redis.del(key);
		} while (cursor !== "0");
		await redis.quit();
	});
	return { redis, prefix };
}

function triggersFile({ mode = "shadow", inputs = [{ watchRule: "checkout-errors" }], limits = { decisionsPerDay: 2, maxUsdPerDay: "0.003" }, act = { investigate: 0.7, ignore: 0.9 } } = {}) {
	const dir = tempDir("pi-dispatcher-engine-");
	const path = join(dir, "triggers.json");
	const doc = {
		watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } },
		triggers: [{ on: { type: "watch", id: "checkout-errors", source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder: dir, flow: "triage", task: "Investigate", maxCostUsd: "0.40" } }],
		dispatchers: { "infra-dispatch": { purpose: "Decide each admitted prod event; journal only.", mode, inputs, decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "Worth a look.", ignore: "Noise." } } }, act, fields: ["service"] }, would: { investigate: "start triage-incident, read-only" }, limits } },
	};
	writeFileSync(path, JSON.stringify(doc));
	return { dir, path, doc, write: (next) => writeFileSync(path, JSON.stringify(next)) };
}

const watched = { ruleId: "checkout-errors", source: "prod", severity: "error", count: 37, firstSeen: "2030-01-15T23:50:00Z", lastSeen: "2030-01-15T23:58:00Z", fields: { service: "checkout" }, samples: ["private-hostile-sample"] };
const rule = { on: { type: "watch", id: "checkout-errors", source: "prod", window: "10m" } };

async function engine(t, options = {}) {
	const { redis, prefix } = await valkey(t);
	let clock = options.now ?? T0;
	const store = makeDispatcherStore(redis, { prefix, now: () => clock });
	const file = triggersFile(options.file);
	const queued = [];
	const logs = [];
	const runtime = makeDispatcherRuntime({ store, triggersPath: file.path, now: () => clock, ...(options.windows ? { pauseHold: (at) => pauseHoldOfEverything(options.windows, at) } : {}), enqueue: async (fields) => queued.push(fields), getSettings: () => ({ provider: "anthropic", model: "claude-haiku-4-5" }), log: (event, fields) => logs.push({ event, fields }) });
	const doc = (await import("../src/triggers.mjs")).parseTriggersDocument(readFileSync(file.path, "utf8"), file.path);
	return { redis, prefix, store, runtime, file, queued, logs, doc, tick: (ms) => { clock += ms; }, at: () => clock };
}

const decisionOutput = (choice, probabilities, { responseId = "gen-1733-abc" } = {}) => JSON.stringify({ version: 1, stopReason: "stop", answers: { act: { type: "choice", choice, probabilities, confidence: probabilities[choice] } }, ...(responseId ? { responseId } : {}) });

/** A pickup as the worker makes it: resolve at the pickup, then the processor's hold after prepare. */
async function pickup(e, ref, runId) {
	const got = await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: ref }, runId);
	if (!got.data) return got;
	const held = await e.runtime.hold(got.data);
	return held.result ? { result: held.result } : got;
}

async function collectWith(e, data, output, { completed = true, costUsd = 0.0004 } = {}) {
	const jobDir = tempDir("pi-dispatcher-job-");
	const prepared = prepareDispatcherDecision(data, { jobDir });
	if (output !== null) writeFileSync(join(prepared.outboxDir, "decision.json"), output);
	return e.runtime.collect({ job: data, prepared, completed, usage: { costUsd } });
}

test("issue #1097: each event a watch rule admits is journaled once and queued once, and a replay buys nothing", { skip }, async (t) => {
	const e = await engine(t);
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "f".repeat(64), finding: watched });
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "f".repeat(64), finding: watched });
	const eventId = dispatcherEventId("infra-dispatch", "f".repeat(64));
	assert.deepEqual(e.queued, [{ dispatcherId: "infra-dispatch", eventId }], "one reference queued for two admissions of the same event");
	const event = await e.store.read("infra-dispatch", eventId);
	assert.equal(event.phase, "admitted");
	// Issue #1359: the event names the finding it came from, so the dispatchers' page tells one several of them took.
	assert.equal(event.findingId, "f".repeat(64));
	assert.deepEqual(event.state, { severity: "error", count: 37, firstSeen: "2030-01-15T23:50:00Z", lastSeen: "2030-01-15T23:58:00Z", window: "10m", service: "checkout" }, "the bounded projection, never a sample");
	assert.ok(!JSON.stringify(event).includes("private-hostile-sample"));
	assert.equal((await e.store.day("infra-dispatch")).admitted, 1);
	// A rule no dispatcher names admits nothing.
	await e.runtime.admitEvents({ doc: e.doc, rule: { on: { ...rule.on, id: "billing-oom" } }, findingId: "e".repeat(64), finding: watched });
	assert.equal(e.queued.length, 1);
	// A store that fails never reaches the caller.
	const broken = makeDispatcherRuntime({ store: { admit: async () => { throw new Error("valkey down"); } }, triggersPath: e.file.path, now: () => T0, enqueue: async () => assert.fail("nothing queued"), log: (event) => e.logs.push({ event }) });
	await broken.admitEvents({ doc: e.doc, rule, findingId: "d".repeat(64), finding: watched });
	assert.ok(e.logs.some((row) => row.event === "dispatcher_admit_unavailable"));
});

test("issue #1097: pickup builds a decision job that carries no event value and holds nothing; the processor's hold takes one decision and its cap on the dispatcher's own day", { skip }, async (t) => {
	const e = await engine(t);
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "1".repeat(64), finding: watched });
	const [ref] = e.queued;
	const got = await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: ref }, "job-1");
	assert.equal((await e.store.read("infra-dispatch", ref.eventId)).phase, "admitted", "the pickup holds nothing: a gate after it may still defer the job");
	assert.equal((await e.store.day("infra-dispatch")).decisions, 0);
	// A deferral that persisted the resolved data (kind local) is resolved again from its reference.
	const again = await e.runtime.resolve(JSON.parse(JSON.stringify(got.data)), "job-1");
	assert.equal(again.data?.purpose, "dispatcher-decision");
	assert.deepEqual(await e.runtime.hold(got.data), {});
	assert.equal(got.data.kind, "local");
	assert.equal(got.data.purpose, "dispatcher-decision");
	assert.equal(neverOnCredit(got.data), true, "a plan's included credit pays for no decision");
	assert.equal(got.data.maxCostUsd, "0.001");
	assert.equal(got.data.github, false);
	assert.equal(got.data.packages, false);
	assert.equal(got.data.maxTurns, 1);
	assert.deepEqual(got.data.models, ["anthropic/claude-haiku-4-5", "openrouter/typesafe/jev-1.13"]);
	assert.deepEqual(got.data.dispatcherDecisionModel, { provider: "openrouter", id: "typesafe/jev-1.13" });
	assert.equal(got.data.dispatcherDecision.gate.state.service, "checkout");
	const serialized = JSON.stringify(got.data);
	assert.ok(!serialized.includes("checkout") && !serialized.includes("Worth a look"), "a deferral that persists job.data writes no event value and no policy");
	assert.deepEqual(JSON.parse(serialized).dispatcherDecision, ref);
	const event = await e.store.read("infra-dispatch", ref.eventId);
	assert.deepEqual([event.phase, event.day, event.holdMicros], ["dispatching", utcDay(T0), 1000]);
	const day = await e.store.day("infra-dispatch");
	assert.deepEqual([day.decisions, day.heldMicros, day.settledMicros], [1, 1000, 0]);
	// A second pickup of the same reference buys nothing, and a hold taken twice holds once.
	assert.equal((await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: ref }, "job-1")).result.reason, "dispatcher-replay");
	assert.equal((await e.runtime.hold(got.data)).result.reason, "dispatcher-replay");
	assert.equal((await e.store.day("infra-dispatch")).decisions, 1);
	// A job resolved by a build with no hold of its own carries no limits, and is refused rather than run unheld.
	assert.equal((await e.runtime.hold({ dispatcherDecision: { ...ref } })).result.reason, "dispatcher-reference-invalid");
	// The job folder: the runner's watch decision path reads it as it reads a watch rule's gate.
	const jobDir = tempDir("pi-dispatcher-folder-");
	const prepared = prepareDispatcherDecision(got.data, { jobDir });
	assert.equal(prepared.workspaceReadOnly, true);
	assert.ok(existsSync(join(jobDir, "workspace")) && existsSync(prepared.outboxDir));
	assert.equal(readWatchMode({ path: join(jobDir, "watch.json") }), true);
	const gate = readWatchDecision({ path: join(jobDir, "watch-decision.json") });
	assert.deepEqual(gate.model, { provider: "openrouter", id: "typesafe/jev-1.13" });
	assert.equal(gate.state.service, "checkout");
	assert.deepEqual(JSON.parse(readFileSync(join(jobDir, "event.json"), "utf8")), { source: "dispatcher" });
});

test("issue #1586: a pause window over everything holds a decision until it ends, with nothing held or spent; one over a repository or a folder does not", { skip }, async (t) => {
	const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
	const over = (scope) => parsePauseWindows(JSON.stringify({ windows: [{ scope, from: hhmm(T0 - 3_600_000), to: hhmm(T0 + 3_600_000) }] }), "pause-windows.json");
	const e = await engine(t, { windows: over("*") });
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "a".repeat(64), finding: watched });
	const [ref] = e.queued;
	const pick = () => e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: ref }, "job-1");
	const until = Date.parse(`${new Date(T0 + 3_600_000).toISOString().slice(0, 16)}Z`);
	assert.deepEqual(await pick(), { deferUntil: until, window: pauseWindowDigest(over("*")[0]) });
	assert.equal((await e.store.read("infra-dispatch", ref.eventId)).phase, "admitted", "the event waits as it was");
	assert.equal((await e.store.day("infra-dispatch")).decisions, 0);
	e.tick(until - T0);
	assert.equal((await pick()).data?.purpose, "dispatcher-decision", "and is decided once the window ends");
	for (const scope of ["acme/web", "/srv/site"]) {
		const other = await engine(t, { windows: over(scope) });
		await other.runtime.admitEvents({ doc: other.doc, rule, findingId: "b".repeat(64), finding: watched });
		assert.equal((await other.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: other.queued[0] }, "job-2")).data?.purpose, "dispatcher-decision", scope);
	}
});

test("issue #1097: an answered decision settles at its metered cost, an unproven one keeps its whole hold, and shadow mode queues nothing after either", { skip }, async (t) => {
	const e = await engine(t, { file: { limits: { decisionsPerDay: 10, maxUsdPerDay: "0.01" } } });
	const decide = async (findingId) => {
		await e.runtime.admitEvents({ doc: e.doc, rule, findingId, finding: watched });
		return (await pickup(e, e.queued.at(-1), `job-${findingId.slice(0, 4)}`)).data;
	};
	const answered = await decide("2".repeat(64));
	await collectWith(e, answered, decisionOutput("investigate", { investigate: 0.8, ignore: 0.2 }));
	let event = await e.store.read("infra-dispatch", answered.dispatcherDecision.eventId);
	assert.deepEqual([event.phase, event.would, event.proof, event.responseId, event.chargeMicros], ["answered", "investigate", "answered", "gen-1733-abc", 400]);
	const unproven = await decide("3".repeat(64));
	await collectWith(e, unproven, decisionOutput("investigate", { investigate: 0.8, ignore: 0.2 }, { responseId: null }));
	event = await e.store.read("infra-dispatch", unproven.dispatcherDecision.eventId);
	assert.deepEqual([event.phase, event.proof, event.chargeMicros, event.would], ["uncertain", "uncertain", 1000, "investigate"], "no proof: the whole hold stays spent, whatever the answer says");
	const low = await decide("4".repeat(64));
	await collectWith(e, low, decisionOutput("investigate", { investigate: 0.6, ignore: 0.4 }));
	event = await e.store.read("infra-dispatch", low.dispatcherDecision.eventId);
	assert.deepEqual([event.phase, event.reason, event.would, event.chargeMicros], ["review-needed", "decision-below-threshold", undefined, 400]);
	const broken = await decide("5".repeat(64));
	await collectWith(e, broken, "not json");
	event = await e.store.read("infra-dispatch", broken.dispatcherDecision.eventId);
	assert.deepEqual([event.phase, event.proof, event.chargeMicros], ["uncertain", "uncertain", 1000]);
	const failed = await decide("6".repeat(64));
	await collectWith(e, failed, decisionOutput("ignore", { investigate: 0.05, ignore: 0.95 }), { completed: false });
	event = await e.store.read("infra-dispatch", failed.dispatcherDecision.eventId);
	assert.deepEqual([event.phase, event.reason, event.chargeMicros], ["review-needed", "decide-unanswered", 400], "a job that did not complete never counts as an answer, proven or not");
	const day = await e.store.day("infra-dispatch");
	assert.deepEqual([day.decisions, day.heldMicros, day.settledMicros, day.answered, day.uncertain, day.reviewNeeded], [5, 0, 400 + 1000 + 400 + 1000 + 400, 1, 2, 2]);
	assert.deepEqual(day.would, { investigate: 1 }, "only a proven answer counts as what it would have done");
	assert.equal(e.queued.length, 5, "shadow mode: nothing queued after a decision, only the five admissions");
	// Settled once: a second collect changes nothing.
	await collectWith(e, answered, decisionOutput("ignore", { investigate: 0.05, ignore: 0.95 }));
	assert.equal((await e.store.read("infra-dispatch", answered.dispatcherDecision.eventId)).would, "investigate");
});

test("issue #1097: the day limits hold under a race, a hold settles on the day it was taken, and midnight frees no unresolved hold", { skip }, async (t) => {
	const e = await engine(t, { file: { limits: { decisionsPerDay: 1, maxUsdPerDay: "0.01" } } });
	for (const id of ["7", "8"]) await e.runtime.admitEvents({ doc: e.doc, rule, findingId: id.repeat(64), finding: watched });
	const [a, b] = e.queued;
	const results = await Promise.all([a, b].map((ref, i) => pickup(e, ref, `race-${i}`)));
	assert.deepEqual(results.map((r) => r.data ? "held" : r.result.reason).sort(), ["dispatcher-day-limit", "held"], "two pickups at the last slot: exactly one holds");
	const capped = [a, b][results.findIndex((r) => !r.data)];
	assert.equal((await e.store.read("infra-dispatch", capped.eventId)).phase, "capped");
	const held = results.find((r) => r.data).data;
	// Past UTC midnight: the hold settles on the day it was taken, and the new day starts with nothing held or spent.
	e.tick(2 * 60 * 1000);
	assert.notEqual(utcDay(e.at()), utcDay(T0));
	await collectWith(e, held, decisionOutput("investigate", { investigate: 0.8, ignore: 0.2 }, { responseId: null }));
	const before = await e.store.day("infra-dispatch", utcDay(T0));
	assert.deepEqual([before.decisions, before.heldMicros, before.settledMicros, before.uncertain], [1, 0, 1000, 1]);
	const today = await e.store.day("infra-dispatch");
	assert.deepEqual([today.decisions, today.heldMicros, today.settledMicros], [0, 0, 0]);
	// The dollar limit races the same way: two events at 0.001 each under a 0.0015 limit.
	const d = await engine(t, { file: { limits: { decisionsPerDay: 10, maxUsdPerDay: "0.0015" } } });
	for (const id of ["9", "a"]) await d.runtime.admitEvents({ doc: d.doc, rule, findingId: id.repeat(64), finding: watched });
	const dollars = await Promise.all(d.queued.map((ref, i) => pickup(d, ref, `dollar-${i}`)));
	assert.deepEqual(dollars.map((r) => r.data ? "held" : r.result.reason).sort(), ["dispatcher-day-limit", "held"]);
});

test("issue #1097: a pause stops admission, pickup and the hold, a changed file refuses before any hold, and a way out before a container gives the hold back whole", { skip }, async (t) => {
	const e = await engine(t, { file: { limits: { decisionsPerDay: 10, maxUsdPerDay: "0.01" } } });
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "b".repeat(64), finding: watched });
	await e.store.setPause("infra-dispatch", { by: "rob" });
	assert.equal((await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: e.queued[0] }, "p-1")).result.reason, "dispatcher-paused", "paused after it was queued: refused at pickup");
	assert.equal((await e.store.read("infra-dispatch", e.queued[0].eventId)).phase, "paused");
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "c".repeat(64), finding: watched });
	assert.equal(e.queued.length, 1, "paused: journaled, nothing queued");
	assert.equal((await e.store.read("infra-dispatch", dispatcherEventId("infra-dispatch", "c".repeat(64)))).phase, "paused");
	// Issue #1359: the console's pause writes over no other pause, and its resume clears only the one it previewed.
	assert.equal(await e.store.setPause("infra-dispatch", { by: "ann", onlyIfNone: true }), false, "a pause stored since the preview is kept");
	const seen = await e.store.pauseRaw("infra-dispatch");
	assert.equal(seen.row.by, "rob");
	assert.equal(await e.store.clearPause("infra-dispatch", { expect: seen.raw.replace("rob", "ann") }), false, "another pause is not cleared");
	assert.equal((await e.store.pause("infra-dispatch")).by, "rob");
	assert.equal(await e.store.clearPause("infra-dispatch", { expect: seen.raw }), true);
	assert.equal(await e.store.setPause("infra-dispatch", { by: "ann", onlyIfNone: true }), true);
	assert.equal(await e.store.clearPause("infra-dispatch"), true);
	assert.equal((await e.store.day("infra-dispatch")).paused, 2);
	// The file changed after the event was queued: the dispatcher no longer names the rule.
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "d".repeat(64), finding: watched });
	const changed = structuredClone(e.file.doc);
	changed.triggers.push({ ...changed.triggers[0], on: { ...changed.triggers[0].on, id: "billing-oom" } });
	changed.dispatchers["infra-dispatch"].inputs = [{ watchRule: "billing-oom" }];
	e.file.write(changed);
	const refused = await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: e.queued[1] }, "c-1");
	assert.equal(refused.result.reason, "dispatcher-config-changed");
	assert.equal((await e.store.read("infra-dispatch", e.queued[1].eventId)).phase, "refused");
	assert.equal((await e.store.day("infra-dispatch")).decisions, 0, "nothing held for either");
	// A pause set between the pickup and the hold refuses at the hold.
	e.file.write(e.file.doc);
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "9".repeat(64), finding: watched });
	const late = (await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: e.queued.at(-1) }, "late")).data;
	await e.store.setPause("infra-dispatch", { by: "rob" });
	assert.equal((await e.runtime.hold(late)).result.reason, "dispatcher-paused");
	await e.store.clearPause("infra-dispatch");
	// A refusal at a pickup gate, before any hold, closes the event; one after a container exit leaves it to collect.
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "e".repeat(64), finding: watched });
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "0".repeat(64), finding: watched });
	await e.runtime.admitEvents({ doc: e.doc, rule, findingId: "8".repeat(64), finding: watched });
	const [first, second, third] = e.queued.slice(-3);
	const one = (await e.runtime.resolve({ kind: "dispatcher-decision", dispatcherDecision: first }, "r-1")).data;
	await e.runtime.refused(one, { outcome: "policy", reason: "host-image-missing", exitCode: null });
	const closed = await e.store.read("infra-dispatch", first.eventId);
	assert.deepEqual([closed.phase, closed.reason, closed.chargeMicros], ["refused", "host-image-missing", undefined], "closed before its hold: nothing was held");
	// From the hold to the container, any way out that starts no container (a budget refusal, a throw) gives the hold
	// back whole, its decision included: collect is told the container never ran.
	const two = (await pickup(e, second, "r-2")).data;
	await e.runtime.refused(two, { outcome: "policy", reason: "over-budget", exitCode: null });
	assert.equal((await e.store.read("infra-dispatch", second.eventId)).phase, "dispatching", "a held event is collect's, which knows whether the container ran");
	await e.runtime.collect({ job: two, prepared: prepareDispatcherDecision(two, { jobDir: tempDir("pi-dispatcher-nostart-") }), completed: false, containerRan: false });
	const released = await e.store.read("infra-dispatch", second.eventId);
	assert.deepEqual([released.phase, released.reason, released.chargeMicros], ["refused", "dispatcher-not-started", 0]);
	// A container that exited may have made the call: the refusal hook leaves it, and collect keeps the hold uncertain.
	const three = (await pickup(e, third, "r-3")).data;
	await e.runtime.refused(three, { outcome: "failed", reason: "container-infra-exit", exitCode: 1 });
	assert.equal((await e.store.read("infra-dispatch", third.eventId)).phase, "dispatching");
	await collectWith(e, three, null, { completed: false });
	assert.deepEqual([(await e.store.read("infra-dispatch", third.eventId)).phase, (await e.store.read("infra-dispatch", third.eventId)).chargeMicros], ["uncertain", 1000]);
	const day = await e.store.day("infra-dispatch");
	assert.deepEqual([day.decisions, day.heldMicros, day.settledMicros, day.refused], [1, 0, 1000, 3], "the released hold gave its decision back; only the one that ran counts");
});

test("issue #1097: at boot an open event with no job settles, admitted as lost and dispatching as uncertain with its hold kept; a live job is left alone", { skip }, async (t) => {
	const e = await engine(t, { file: { limits: { decisionsPerDay: 10, maxUsdPerDay: "0.01" } } });
	for (const id of ["1", "2", "3"]) await e.runtime.admitEvents({ doc: e.doc, rule, findingId: id.repeat(64), finding: watched });
	const [admittedOnly, dispatching, live] = e.queued;
	await pickup(e, dispatching, "b-1");
	await pickup(e, live, "b-2");
	const states = { [admittedOnly.eventId]: "missing", [dispatching.eventId]: "failed", [live.eventId]: "active" };
	// Within the grace, another worker may be between its admission and its enqueue: nothing is settled yet.
	assert.deepEqual(await e.runtime.reconcile({ jobState: async (eventId) => states[eventId] }), { reconciled: 0 });
	e.tick(DISPATCHER_RECONCILE_GRACE_MS);
	assert.deepEqual(await e.runtime.reconcile({ jobState: async (eventId) => states[eventId] }), { reconciled: 2 });
	assert.equal((await e.store.read("infra-dispatch", admittedOnly.eventId)).phase, "lost");
	const uncertain = await e.store.read("infra-dispatch", dispatching.eventId);
	assert.deepEqual([uncertain.phase, uncertain.proof, uncertain.chargeMicros], ["uncertain", "uncertain", 1000]);
	assert.equal((await e.store.read("infra-dispatch", live.eventId)).phase, "dispatching");
	assert.deepEqual(await e.store.open("infra-dispatch"), [live.eventId]);
	// An open event whose key expired leaves the open set, so it cannot hold a place in the bound for good.
	await e.redis.del(`${e.prefix}:event:infra-dispatch:${live.eventId}`);
	await e.runtime.reconcile({ jobState: async () => "active" });
	assert.deepEqual(await e.store.open("infra-dispatch"), []);
});

test("issue #1097: the open bound refuses admission rather than evicting work, and the journal keeps the newest", { skip }, async (t) => {
	const e = await engine(t);
	const { open } = DISPATCHER_STATE_LIMITS;
	for (let i = 0; i < open + 1; i += 1) await e.runtime.admitEvents({ doc: e.doc, rule, findingId: i.toString(16).padStart(64, "0"), finding: watched });
	assert.equal(e.queued.length, open);
	assert.equal(await e.store.openCount("infra-dispatch"), open);
	const last = await e.store.read("infra-dispatch", dispatcherEventId("infra-dispatch", open.toString(16).padStart(64, "0")));
	assert.deepEqual([last.phase, last.reason], ["refused", "dispatcher-backlog-full"]);
	const journal = await e.store.journal("infra-dispatch", { limit: 3 });
	assert.equal(journal.length, 3);
	assert.ok(journal[0].at >= journal[2].at, "newest first");
});

test("issue #1097: the watch runtime hands the dispatchers the event at its dispatch take only, and a failing dispatcher never fails the rule", async () => {
	const dir = tempDir("pi-dispatcher-watch-");
	mkdirSync(join(dir, "outbox"));
	const file = triggersFile();
	const findingId = "a".repeat(64);
	const seen = [];
	const store = { async scheduleAction() {}, async pendingActions() { return []; }, async acknowledgeAction() {}, async takeFinding() { return { status: "ready", finding: { id: findingId, ...watched, minCount: 5 } }; }, async readFinding() { return { status: "ready" }; }, async updateFinding() {}, async appendTrace() {}, async readBoard() { return { blocks: [] }; } };
	const watch = (dispatchers) => makeWatchRuntime({ store, triggersPath: file.path, enqueue: async () => {}, getSettings: () => ({ provider: "anthropic", model: "claude-haiku-4-5" }), now: () => T0, dispatchers });
	const ref = { kind: "watch", watch: { findingId, ruleId: "checkout-errors", phase: "dispatch" } };
	const got = await watch({ admitEvents: async (args) => seen.push(args) }).resolve(ref, "w-1");
	assert.equal(got.data?.kind, "local", "the rule's own run goes on");
	assert.equal(seen.length, 1);
	assert.deepEqual([seen[0].rule.on.id, seen[0].findingId, seen[0].finding.count, Object.keys(seen[0].doc.dispatchers)], ["checkout-errors", findingId, 37, ["infra-dispatch"]]);
	await watch({ admitEvents: async (args) => seen.push(args) }).resolve({ kind: "watch", watch: { ...ref.watch, phase: "action" } }, "w-2");
	assert.equal(seen.length, 1, "the action phase admits nothing");
	const still = await watch({ admitEvents: async () => { throw new Error("dispatcher store down"); } }).resolve(ref, "w-3");
	assert.equal(still.data?.kind, "local", "a dispatcher that throws leaves the rule's run alone");
});

test("issue #1097: a decision reference that is not one refuses before anything is read", async () => {
	const runtime = makeDispatcherRuntime({ store: { read: async () => assert.fail("no read"), hold: async () => assert.fail("no hold") }, triggersPath: "/nonexistent", enqueue: async () => {} });
	for (const data of [{ kind: "dispatcher-decision" }, { kind: "dispatcher-decision", dispatcherDecision: { dispatcherId: "Bad", eventId: "a".repeat(64) } }, { kind: "dispatcher-decision", dispatcherDecision: { dispatcherId: "ok", eventId: "short" } }, { kind: "dispatcher-decision", dispatcherDecision: { dispatcherId: "ok", eventId: "a".repeat(64), extra: 1 } }]) {
		assert.equal((await runtime.resolve(data, "x")).result.reason, "dispatcher-reference-invalid", JSON.stringify(data));
	}
	assert.deepEqual(prepareDispatcherDecision({ dispatcherDecision: {} }, { jobDir: tempDir("pi-dispatcher-none-") }), { outcome: "policy", reason: "dispatcher-reference-invalid", budgetReserved: false }, "prepare runs before the reservation");
	assert.ok(DAY_MS > 0);
});
