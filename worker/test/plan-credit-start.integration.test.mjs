import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { creditOf, creditSaid } from "../src/plan-credit.mjs";
import { publishedCredits } from "../src/plan-credit-runtime.mjs";
import { loginPinKey } from "../src/login-pins.mjs";
import { makeCreditSpend } from "../src/plan-credit-start.mjs";
import { planCreditKey } from "../src/plan-credit-counter.mjs";
import { M, SLOT, credited as creditedOn, ranFor } from "./helpers/credited-host.mjs";
import { boom, delivery, entry, heldTo, inProject } from "./helpers/login-host.mjs";
import { CHATGPT, CLAUDE, HOUR, MODEL, NOW, refOf } from "./helpers/login-world.mjs";
import { deploymentSecretValues, makeRedactor } from "../src/redact-secrets.mjs";
import { makeModelRelayGate, relayPlan } from "../src/model-relay-job.mjs";
import { makeRunContainer } from "../src/run-container.mjs";
import { buildRecord, makeLogSink } from "../src/run-history.mjs";
import { isFinalOutcome } from "../src/inbox-settle.mjs";
import { neverBegan } from "../src/setup-reasons.mjs";
import { emptyWorkRecord, mergeWorkRun, workRunOf } from "../src/work-record.mjs";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { readModelCooldown } from "../src/model-cooldowns.mjs";
import { markModelCooldown } from "../src/model-failover.mjs";
import { normalizeSubscriptionQuotaError } from "../src/subscription-quota.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1606: a job whose plan is full, through the worker's own processor and login parts, with the count on a real Valkey and in a real
// private folder. The provider's answers and the container are stand-ins on this machine; the keys are made up here.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("plan-credit-start.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const it = (name, fn) => test(name, { skip: url ? false : "needs VALKEY_TEST_URL" }, fn);
const valkey = url ? new Redis(url) : null;
const used = [];
after(async () => { if (valkey) { if (used.length > 0) await valkey.del(used.map(planCreditKey)); valkey.disconnect(); } });
const credited = (more = {}) => creditedOn({ valkey, used, ...more });

const VARIABLE = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };
/** A job of the marked automation, for the parts that are asked without a processor. */
const markedJob = (w) => ({ kind: "github", repo: "org/repo", loginsRow: w.loginsRow, ...delivery() });
/** The provider was too busy before any tool ran: the one end of a run on the credit after which it may be started again on it. */
/** What the image says of a run whose one call the provider refused, as measured: the cost guard counts that as a call with no answer. */
const unanswered = (more = {}) => ({ tokens: { input: 0, output: 0, total: 0, cost: 0, metered: true, calls: 1, sessions: 1, unresolved: 0, unpriced: 0, unmeteredChildren: 0, costUnreported: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 1, costRefused: 0, costCapMicros: 3 * M, ...more }, usage: { models: [{ provider: "openai", model: "gpt-6.1-sol", calls: 1, input: 0, output: 0, cost: 0 }] } });
const overloaded = ranFor(0, 3, { code: 1, exitLineCode: 1, toolsStarted: false, replaySafe: true, providerFailure: { kind: "overloaded" } });
const CYCLE = { start: Date.parse("2027-01-10"), end: Date.parse("2027-02-10") };

for (const provider of ["openai", "anthropic"]) it(`a full ${provider} plan: the job runs on the credit's key, with no sign-in of the plan beside it, and is counted once`, async () => {
	const w = await credited({ provider });
	// A Claude plan's reading is taken as the job starts: the one that finds it full sends the job round once, and at once.
	if (provider === "anthropic") { const first = await w.start(); assert.deepEqual([first.end?.name, Number(first.deferred.until) - NOW, first.handed.length], ["DelayedError", 1_000, 0]); }
	const out = await w.start({ container: async (args) => { assert.deepEqual(await w.view(), { spent: 0, reserved: 3, left: 17, closed: null }, "set aside before the container"); return ranFor(1.25)(args); } });
	assert.equal(out.end?.outcome, "completed", JSON.stringify([out.end, out.end?.message, out.deferred, out.logs, w.logs]));
	const [args] = out.handed;
	assert.deepEqual([args.mainCredential, args.planCredit, args.secrets, args.subscriptionAuth], [VARIABLE[provider], w.id, { [VARIABLE[provider]]: w.key }, undefined]);
	assert.deepEqual(await w.view(), { spent: 1.25, reserved: 0, left: 18.75, closed: null });
	const record = buildRecord(out.records.at(-1));
	assert.deepEqual([record.planCredit, record.dollars], [{ login: w.id, ...CYCLE, reservedMicros: 3 * M, settledMicros: 1.25 * M, basis: "metered" }, null]);
	assert.equal(JSON.stringify([out.records, out.logs, w.logs, out.said, [...w.redis.store]]).includes(w.key), false, "the key is in no record, log, comment or Valkey value");
});

it("the model relay is asked for the credit's key too, before that key is read, and the job then holds a token in its place (#1311)", async () => {
	for (const provider of ["openai", "anthropic"]) {
		const cwd = tempDir("pi-credit-relay-");
		const gate = makeModelRelayGate({ cwd, setting: "count", port: 7791, egress: true, proxy: "p", hostEnv: {}, binOf: () => "docker", ask: async () => ({ up: true }) });
		const answers = [];
		const w = await credited({ provider });
		const deps = {
			modelRelay: async (...asked) => { answers.push(await gate(...asked)); return answers.at(-1); },
			imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap", "modelRelay"] }),
		};
		if (provider === "anthropic") await w.start();
		const out = await w.start({ deps, container: ranFor(1) });
		assert.equal(out.end?.outcome, "completed", JSON.stringify([out.end, out.logs]));
		assert.deepEqual([answers, out.handed[0].modelRelay], [[{ relay: true, mode: "count" }], { mode: "count" }]);
		// What the container's start makes of it: the key goes to the grant, and to nothing else.
		const env = { ...out.handed[0].secrets };
		assert.deepEqual(relayPlan({ env, job: { ...out.job.data, provider, model: MODEL[provider] } }).providers[provider].key, w.key);
	}
});

/** The wait of a job the credit does not pay for: no attempt, no container, nothing set aside, no slot of the day kept. */
const waitsFor = (out, why, id) => { assert.equal(out.end?.name, "DelayedError", JSON.stringify([out.end?.message, out.end, out.logs])); assert.deepEqual([out.deferred.why, out.deferred.credit, out.deferred.connection, out.job.attemptsMade, out.handed.length], ["subscription-quota", why, id, 0, 0]); };
const slotsHeld = (w) => [...w.redis.store].filter(([key]) => /^budget:/.test(key)).map(([, value]) => Number(value)).filter((n) => n !== 0);

it("each reason a full plan's job waits for the plan and does not take the credit is said, and takes nothing", async () => {
	const rows = [
		["none", { usd: null }], ["not-marked", { run: { maxCostUsd: 3 } }], ["no-limit", { usedBy: "every", run: {} }], ["no-price", { overlay: { providers: { openai: { models: [{ id: "gpt-6.1-sol" }] } } } }], ["no-price", { overlay: { providers: { openai: { modelOverrides: { "gpt-6.1-sol": { cost: { output: 0 } } } } } } }],
		["count-unknown", { setUp: false }], ["key-missing", { env: "OTHER=1\n" }],
		["key-shared", { env: `${SLOT}=one-key\nOPENAI_API_KEY=one-key\n` }], ["used-up", { spent: 20 }], ["too-little-left", { spent: 17.5 }],
	];
	for (const [why, made] of rows) {
		const w = await credited(made.usd === null ? {} : made);
		if (why === "none") delete w.policy.connections[0].credit;
		const out = await w.start({ options: { getSettings: () => ({ provider: "openai", model: "gpt-6.1-sol", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null, maxCostUsd: 50 }) } });
		assert.equal(out.end?.name, "DelayedError", why);
		waitsFor(out, why, w.id);
		assert.deepEqual([out.minted, slotsHeld(w)], [0, []], why);
	}
	// A Claude plan is found full only as the job starts, which was asked as a job on the plan: the same reasons, and not that it is held to it.
	const claude = (made) => ({ ...made, provider: "anthropic", ...(made.overlay ? { overlay: JSON.parse(JSON.stringify(made.overlay).replace("openai", "anthropic").replace("gpt-6.1-sol", MODEL.anthropic)) } : {}), ...(made.env?.includes("OPENAI") ? { env: made.env.replace("OPENAI", "ANTHROPIC") } : {}) });
	for (const [why, made] of rows) {
		const w = await credited(made.usd === null ? { provider: "anthropic" } : claude(made));
		if (why === "none") delete w.policy.connections[0].credit;
		const out = await w.start();
		waitsFor(out, why, w.id);
		assert.equal(out.moved.at(-1) - w.clock.at <= (why === "none" ? 5 * HOUR : 5 * 60_000), true, `${why}: looked at again before the plan has room`);
		assert.deepEqual(slotsHeld(w), [], why);
	}
});

it("a plan with room pays: the credit is not touched", async () => {
	const w = await credited({ full: false });
	const out = await w.start({ container: ranFor(1) });
	assert.deepEqual([out.end?.outcome, out.logins, out.handed[0].planCredit], ["completed", [[w.id]], undefined], JSON.stringify(out.end));
	assert.deepEqual(await w.view(), { spent: 0, reserved: 0, left: 20, closed: null });
	assert.equal(buildRecord(out.records.at(-1)).planCredit, undefined);
});

it("another run took what was left between the look and the start: this one gives everything back and waits, at no attempt", async () => {
	let taken = false;
	const w = await credited({ spent: 15, counter: (counter) => ({ ...counter, reserve: async (id, credit, asked) => { if (!taken) { taken = true; await counter.reserve(id, credit, { ...asked, hold: "the-other", micros: 3 * M }); } return counter.reserve(id, credit, asked); } }) });
	const out = await w.start({ container: ranFor(1) });
	waitsFor(out, "too-little-left", w.id);
	assert.deepEqual([await w.view(), slotsHeld(w)], [{ spent: 15, reserved: 3, left: 2, closed: null }, []], "only the other's is set aside");
	assert.deepEqual((await w.pinned())?.payers ?? {}, {}, "it is held to nothing: the plan is asked first again");
});

it("a person takes the credit away, changes its key or lowers it after the money was set aside: no container starts, and it goes back", async () => {
	for (const [change, why] of [
		[(w) => { delete w.policy.connections[0].credit; }, undefined], [(w) => w.unmark(), "not-marked"], [(w) => w.unmark(false), "turned-off"], [(w) => { w.policy.connections[0].credit.usd = 2; }, "too-little-left"],
		[(w) => fs.writeFileSync(join(w.dir, ".env"), `${SLOT}=another-key\n`, { mode: 0o600 }), "key-missing"], [(w) => fs.writeFileSync(join(w.dir, ".env"), "", { mode: 0o600 }), "key-missing"],
	]) {
		let w;
		w = await credited({ counter: (counter) => ({ ...counter, reserve: async (...args) => { const got = await counter.reserve(...args); if (got.ok) change(w); return got; } }) });
		const credit = creditOf(w.credit);
		const out = await w.start({ container: ranFor(1) });
		assert.deepEqual([out.end?.name, out.handed.length, out.job.attemptsMade], ["DelayedError", 0, 0], `${why}: ${JSON.stringify([out.end?.message, out.logs])}`);
		if (why !== undefined) assert.equal(out.deferred.credit, why);
		assert.equal((await w.counter().read(w.id, credit)).reserved, 0, "all of it back");
		assert.deepEqual(slotsHeld(w), []);
	}
});

it("a container that never started costs the credit nothing; one whose cost nobody can say keeps the whole limit", async () => {
	const w = await credited();
	const never = await w.start({ container: boom, attempts: 1 });
	assert.equal(never.end?.reason, "container-never-started");
	assert.deepEqual(await w.view(), { spent: 0, reserved: 0, left: 20, closed: null });
	assert.deepEqual((await w.pinned())?.payers ?? {}, {}, "and what pays is open again");
	const lost = await credited();
	const out = await lost.start({ container: async () => { throw new Error("the runtime went away"); }, attempts: 1 });
	assert.ok(out.end instanceof Error);
	assert.deepEqual(await lost.view(), { spent: 3, reserved: 0, left: 17, closed: null });
	assert.deepEqual(buildRecord(out.records.at(-1)).planCredit, { login: lost.id, ...CYCLE, reservedMicros: 3 * M, settledMicros: 3 * M, basis: "floor" });
	const forged = await credited();
	await forged.start({ container: ranFor(0, 3, { code: 137, aborted: true }), attempts: 1 });
	assert.equal((await forged.view()).spent, 3, "a stopped run's own word is not believed");
	assert.deepEqual((await forged.pinned())?.payers, { openai: "credit" }, "it stays what it started on");
});

it("a worker that went away with a run going: the next one counts what was set aside as spent, once, before it takes any itself", async () => {
	const w = await credited();
	const hold = await w.planCredits.take({ job: { ...markedJob(w), maxCostUsd: 3, maxCostMicros: 3 * M }, provider: "openai", routes: [{ provider: "openai", id: "gpt-6.1-sol" }], id: w.id, hold: randomUUID() });
	assert.equal(hold.ok, true);
	const next = w.restarted();
	const ask = (hold) => next.take({ job: { ...markedJob(w), maxCostUsd: 2, maxCostMicros: 2 * M }, provider: "openai", routes: [{ provider: "openai", id: "gpt-6.1-sol" }], id: w.id, hold });
	const both = await Promise.all([ask(randomUUID()), ask(randomUUID())]);
	assert.deepEqual(both.map((one) => one.ok), [true, true]);
	assert.deepEqual(await w.view(), { spent: 3, reserved: 4, left: 13, closed: null }, "its own two runs are not taken for the lost one's");
});

it("a run held to a credit that only a person opens ends after seven days of looks, and one that opens in between starts and counts anew", async () => {
	const DAYS = 7 * 24 * HOUR;
	for (const [name, act, why] of [
		["the mark is taken away", (w) => w.write([entry({ provider: "openai", maxCostUsd: 3 })]), "not-marked"],
		["the count is lost", async (w) => { await valkey.del(planCreditKey(w.id)); fs.unlinkSync(join(w.dir, "plan-credit", `${w.id}.json`)); }, "count-unknown"],
	]) {
		const w = await credited();
		await w.start({ container: overloaded, attempts: 1 });
		await act(w);
		let out, data = {}, waited = 0;
		for (let look = 0; look < 1_200; look++) {
			out = await w.start({ container: ranFor(1), attemptsMade: 1, data });
			if (out.end?.name !== "DelayedError") break;
			assert.deepEqual([out.deferred.credit, out.deferred.payer], [why, "credit"], name);
			({ data } = out.job);
			assert.equal(Number(out.deferred.giveUpAt), w.clock.at + DAYS - data.loginSignInHeldMs, `${name}: the day it ends`);
			// The first few looks as they come, so the count is seen to grow, and then almost to the end.
			if (look === 2) { assert.equal(data.loginSignInHeldMs, 20 * 60_000, name); data = { ...data, loginSignInHeldMs: DAYS - 35 * 60_000 }; waited = 0; }
			w.clock.at += 10 * 60_000;
			waited += 1;
		}
		assert.deepEqual([out.end.name, out.end.reason, out.handed.length, waited], ["UnrecoverableError", "plan-credit-closed", 0, 4], name);
	}
	const w = await credited();
	await w.start({ container: overloaded, attempts: 1 });
	const [entryNow] = [entry({ provider: "openai", planCredit: true, maxCostUsd: 3 })];
	w.write([entry({ provider: "openai", maxCostUsd: 3 })]);
	const held = await w.start({ container: ranFor(1), attemptsMade: 1, data: { loginSignInHeldMs: DAYS - 35 * 60_000, loginSignInLastMs: NOW } });
	assert.equal(held.end.name, "DelayedError");
	w.write([entryNow]);
	const open = await w.start({ container: ranFor(1), attemptsMade: 1, data: held.job.data });
	assert.deepEqual([open.end.outcome, open.job.data.loginSignInHeldMs], ["completed", undefined]);
});

it("a run whose try ran on the credit and that then waited its time out did begin: it used its round, and its spend stays", async () => {
	const w = await credited();
	let work = emptyWorkRecord("github:org/repo#1", NOW);
	const recordRun = (args) => { work = mergeWorkRun(work, workRunOf({ job: args.job, record: buildRecord(args), final: isFinalOutcome(args), runId: "gh-1" }), w.clock.at); };
	const ran = await w.start({ options: { recordRun }, container: async (args) => {
		w.write([entry({ provider: "openai", maxCostUsd: 3 })]);
		return ranFor(0.5, 3, { code: 1, exitLineCode: 1, toolsStarted: false, replaySafe: true, providerFailure: { kind: "overloaded" } })(args);
	} });
	assert.deepEqual([ran.end?.name, ran.handed.length, ran.deferred.credit], ["DelayedError", 1, "not-marked"]);
	assert.deepEqual([work.runs[0].ran, work.runs[0].final], [true, false]);
	const out = await w.start({ options: { recordRun }, container: ranFor(1), attemptsMade: 1, data: { loginSignInHeldMs: 7 * 24 * HOUR - 60_000, loginSignInLastMs: w.clock.at - 60_000 } });
	assert.deepEqual([out.end?.reason, out.handed.length], ["plan-credit-closed", 0]);
	const [run] = work.runs;
	assert.deepEqual([run.outcome, run.reason, run.final, run.creditMicros, neverBegan(run)], ["failed", "plan-credit-closed", true, 0.5 * M, false]);
	// A run that never got so far as a container is told from it by the same record.
	const never = await credited();
	work = emptyWorkRecord("github:org/repo#1", NOW);
	await never.start({ options: { recordRun }, container: boom, attempts: 1 });
	assert.equal(work.runs[0].ran, false, JSON.stringify(work.runs[0]));
});

it("the provider says the credit is used up: it closes until its next cycle with our count, and the run waits for it and never goes to the plan", async () => {
	const w = await credited({ spent: 5 });
	const refusal = { code: 1, exitLineCode: 1, toolsStarted: false, providerFailure: { kind: "quota-exhausted" }, providerRefusal: "balance-exhausted" };
	const out = await w.start({ container: ranFor(0.5, 3, refusal), attempts: 2 });
	assert.equal(out.end?.name, "DelayedError", JSON.stringify([out.end?.message, out.logs]));
	assert.deepEqual([out.handed.length, out.deferred.credit, Number(out.deferred.resetAt)], [1, "provider-closed", CYCLE.end]);
	const seen = await w.planCredits.view(w.id);
	assert.deepEqual([seen.closed, seen.counted], ["provider-closed", 5.5 * M]);
	w.clock.at += 6 * HOUR;
	const again = await w.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([again.end?.name, again.handed.length, again.deferred.credit], ["DelayedError", 0, "provider-closed"], "the plan has room again, and the run is held to the credit");
	w.clock.at = CYCLE.end + 48 * HOUR;
	const later = await w.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([later.end?.outcome, later.handed[0]?.planCredit], ["completed", w.id], JSON.stringify([later.end?.message, later.logs]));
	assert.equal((await w.view()).spent, 1, "of the new cycle");
});

it("a job that only the old cycle keeps from the credit waits for hour 48 of the new one, says so, and goes on then", async () => {
	const w = await credited({ spent: 19 });
	const full = async () => { await w.quota.record(await w.identity("openai", w.id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + 5 * HOUR }, { observedAt: w.clock.at })); };
	w.clock.at = CYCLE.end + HOUR;
	await full();
	const sure = CYCLE.end + 48 * HOUR;
	const out = await w.start({ container: ranFor(1) });
	assert.deepEqual([out.end?.name, out.handed.length, out.deferred.credit, out.job.attemptsMade], ["DelayedError", 0, "renewal-pending", 0], "new work, which goes on sooner where its plan does");
	const said = await w.planCredits.view(w.id);
	assert.deepEqual([said.left, said.before, said.sure], [M, 19 * M, sure], "what everybody reads is what the reserve goes by");
	assert.deepEqual(creditSaid(JSON.parse(JSON.stringify(said))), said);
	const { look } = publishedCredits({ viewOf: () => said, marked: async () => true });
	const { why, until } = await look({ job: { maxCostUsd: 3, maxCostMicros: 3 * M }, provider: "openai", routes: [{ provider: "openai" }], id: w.id });
	assert.deepEqual([why, until], ["renewal-pending", sure], "another machine says the same");
	w.clock.at = sure;
	await full();
	assert.deepEqual((await w.start({ container: ranFor(1) })).handed.map((one) => one.planCredit), [w.id]);
	// A run that is held to the credit has only that moment to wait for.
	const held = await credited({ spent: 19 });
	held.clock.at = CYCLE.end + HOUR;
	await held.pin("gh-1", { openai: held.id }, { payers: { openai: "credit" } });
	const waits = await held.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([waits.handed.length, waits.deferred.credit, Number(waits.deferred.resetAt)], [0, "renewal-pending", sure]);
});

it("a run on the credit whose tools ran is not started again after any limit, and a throttle that passes closes nothing", async () => {
	for (const [kind, closed] of [["quota-exhausted", "refused-for-now"], ["rate-limited", null]]) {
		const w = await credited();
		const out = await w.start({ container: ranFor(1, 3, { code: 1, exitLineCode: 1, toolsStarted: true, providerFailure: { kind, ...(closed ? {} : { resetAt: NOW + 60_000 }) } }) });
		assert.deepEqual([out.end?.outcome, out.end?.reason, out.handed.length], ["failed", "subscription-limit-after-tools", 1], JSON.stringify([kind, out.end, out.logs]));
		assert.deepEqual(await w.view(), { spent: 1, reserved: 0, left: 19, closed });
	}
	const w = await credited();
	const passing = await w.start({ container: ranFor(1, 3, { code: 1, exitLineCode: 1, toolsStarted: false, providerFailure: { kind: "rate-limited", resetAt: NOW + 60_000 } }), attempts: 1 });
	assert.ok(passing.end instanceof Error);
	assert.equal((await w.view()).closed, null);
});

it("a run on the credit that may have used its tools is never started again on it, whatever it failed of, and says why", async () => {
	const failed = (more) => ranFor(1, 3, { code: 1, exitLineCode: 1, ...more });
	for (const [name, container, ended] of [
		["too busy, after its tools", failed({ toolsStarted: true, providerFailure: { kind: "overloaded" } }), "returned"],
		["a timeout, after its tools", failed({ toolsStarted: true }), "returned"],
		["an image that does not say", failed({ providerFailure: { kind: "overloaded" } }), "returned"],
		["a line nobody signed", failed({ toolsStarted: false, exitAuth: "unverified" }), "returned"],
		["an unknown exit", failed({ code: 139, toolsStarted: false }), "returned"],
		["a container whose end was not seen", async () => { throw new Error("the runtime went away"); }, "thrown"],
	]) {
		const w = await credited();
		const out = await w.start({ container, attempts: 1 });
		if (ended === "returned") { assert.deepEqual([out.end?.outcome, out.end?.reason, out.said.length], ["failed", "plan-credit-after-tools", 1], JSON.stringify([name, out.end?.message ?? out.end, out.logs])); continue; }
		const before = await w.view();
		const again = await w.start({ container: ranFor(1), attemptsMade: 1 });
		assert.deepEqual([again.end?.name, again.end?.reason, again.handed.length], ["UnrecoverableError", "plan-credit-after-tools", 0], JSON.stringify([name, again.end?.message, again.logs]));
		assert.deepEqual(await w.view(), before, "nothing set aside for it");
		// A person's Retry is a new start, still on the credit.
		const retried = await w.start({ container: ranFor(1), attemptsMade: 1 });
		assert.deepEqual([retried.end?.outcome, retried.handed[0]?.planCredit], ["completed", w.id], JSON.stringify([retried.end?.message, retried.logs]));
	}
	// Before any tool it is started again, on the credit.
	const w = await credited();
	const free = await w.start({ container: overloaded, attempts: 1 });
	assert.ok(free.end instanceof Error);
	assert.deepEqual((await w.start({ container: ranFor(1), attemptsMade: 1 })).handed.map((one) => one.planCredit), [w.id]);
	// One that never started has no end to speak of.
	const never = await credited();
	await never.start({ container: boom, attempts: 1 });
	assert.equal((await never.start({ container: ranFor(1), attemptsMade: 1 })).end?.outcome, "completed");
});

it("with `run.recover` a run on the credit that failed after its tools goes on from its checkpoint, also where nobody saw it end", async () => {
	const run = { planCredit: true, maxCostUsd: 3, recover: true };
	const pointer = { v: 1, host: "h", hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" };
	const w = await credited({ run });
	const asked = [];
	const deps = { readCheckpointPointer: async () => pointer, enqueueRecovery: async ({ pointer: at, cause }) => { asked.push([at.seq, cause]); return { enqueued: true, n: 1 }; } };
	w.redis.store.set(loginPinKey("gh-1"), JSON.stringify({ v: 1, runId: "gh-1", queuedAt: NOW, logins: { openai: w.id }, why: { openai: "default" }, chosen: {}, host: "h", payers: { openai: "credit" }, ran: true }));
	const out = await w.start({ container: ranFor(1), attemptsMade: 1, data: { recover: true }, deps });
	assert.deepEqual([out.end?.outcome, out.end?.reason, out.handed.length, asked, out.said], ["failed", "recovery-enqueued", 0, [[4, "infra"]], []], JSON.stringify([out.end?.message, out.logs]));
	const none = await w.start({ container: ranFor(1), attemptsMade: 1, data: { recover: true }, deps: { ...deps, readCheckpointPointer: async () => null } });
	assert.deepEqual([none.end?.reason, none.handed.length], ["plan-credit-after-tools", 0]);
});

it("a refusal that may pass: the job waits for the credit at no attempt, says when it opens, and goes on by itself; an older image's end reads so too", async () => {
	const failed = { ...unanswered(), code: 1, exitLineCode: 1, toolsStarted: false };
	const refused = { ...unanswered(), code: 2, exitLineCode: 2, exitReason: "provider-auth-refused", toolsStarted: false };
	for (const [name, refusal] of [
		["used up, with no code", { ...failed, providerFailure: { kind: "quota-exhausted" } }],
		["a 403", { ...refused, providerRefusal: "access-refused" }],
		["an older image's refused credential", refused],
	]) for (const provider of ["openai", "anthropic"]) {
		const w = await credited({ provider });
		// A Claude plan is found full only as the job starts, and the next look is the credit's.
		if (provider === "anthropic") await w.start();
		const out = await w.start({ container: ranFor(0, 3, refusal) });
		assert.deepEqual([out.end?.name, out.handed.length, out.job.attemptsMade, out.said], ["DelayedError", 1, 0, []], JSON.stringify([name, out.end?.message ?? out.end, out.logs]));
		assert.deepEqual([out.deferred.credit, Number(out.deferred.resetAt)], ["refused-for-now", w.clock.at + 15 * 60_000], name);
		assert.deepEqual([await w.view(), (await w.planCredits.view(w.id)).opens, (await w.pinned())?.payers, (await w.pinned())?.ran], [{ spent: 0, reserved: 0, left: 20, closed: "refused-for-now" }, w.clock.at + 15 * 60_000, { [provider]: "credit" }, undefined], name);
		// It never ends as one that waits for a person: this opens by itself.
		const soon = await w.start({ container: ranFor(1), data: out.job.data });
		assert.deepEqual([soon.end?.name, soon.handed.length, soon.deferred.credit, soon.job.data.loginSignInHeldMs], ["DelayedError", 0, "refused-for-now", undefined], name);
		w.clock.at += 15 * 60_000;
		const again = await w.start({ container: ranFor(0, 3, refusal), data: soon.job.data });
		assert.equal(Number(again.deferred.resetAt), w.clock.at + 30 * 60_000, name);
		w.clock.at += 30 * 60_000;
		const open = await w.start({ container: ranFor(1), data: again.job.data });
		assert.deepEqual([open.end?.outcome, open.handed[0]?.planCredit], ["completed", w.id], JSON.stringify([name, open.end?.message, open.logs]));
		if (provider === "anthropic") await w.start({ id: "gh-2" });
		assert.equal((await w.start({ container: ranFor(0, 3, refusal), id: "gh-2" })).deferred.resetAt - w.clock.at, 15 * 60_000, "a run it took begins the count of refusals again");
	}
	// One that cost something fails as any other, and one that used its tools ends.
	const paid = await credited();
	const out = await paid.start({ container: ranFor(1, 3, { code: 1, exitLineCode: 1, toolsStarted: false, providerFailure: { kind: "quota-exhausted" } }), attempts: 1 });
	assert.notEqual(out.end?.name, "DelayedError");
	assert.equal((await paid.view()).closed, "refused-for-now");
	// pi sends some of them again, and the image counts those that were refused whole: free where that is every call, whatever the refusal was.
	const thrice = (refusedCalls, failure) => ({ ...unanswered({ calls: 3, costUnanswered: 3 }), code: 1, exitLineCode: 1, toolsStarted: false, refusedCalls, providerFailure: failure });
	for (const [refusedCalls, failure, spent, ended] of [[3, { kind: "quota-exhausted" }, 0, "DelayedError"], [2, { kind: "quota-exhausted" }, 3, null], [3, { kind: "rate-limited", resetAt: NOW + HOUR }, 0, null], [0, { kind: "quota-exhausted" }, 3, null]]) {
		const w = await credited();
		const got = await w.start({ container: ranFor(0, 3, thrice(refusedCalls, failure)), attempts: 1 });
		assert.deepEqual([(await w.view()).spent, (await w.view()).reserved, got.handed.length], [spent, 0, 1], JSON.stringify([refusedCalls, failure]));
		assert.equal(got.end?.name === "DelayedError", ended !== null, JSON.stringify([refusedCalls, failure, got.end?.message]));
	}
	// An older image says no such number: only one call that this refusal answered is known to be free. A second one, or an end that is no refusal, takes the whole limit as anywhere.
	for (const [more, name] of [[{ ...unanswered({ calls: 2, costUnanswered: 2 }), providerFailure: { kind: "quota-exhausted" } }, "two"], [{ ...unanswered(), providerFailure: { kind: "overloaded" } }, "a lost answer"], [{ ...unanswered(), exitAuth: "missing", providerFailure: { kind: "quota-exhausted" } }, "an exit nobody verified"]]) {
		const w = await credited();
		await w.start({ container: ranFor(0, 3, { code: 1, exitLineCode: 1, toolsStarted: false, ...more }), attempts: 1 });
		assert.deepEqual([(await w.view()).spent, (await w.view()).reserved], [3, 0], name);
	}
	const tools = await credited();
	assert.equal((await tools.start({ container: ranFor(0, 3, { ...failed, toolsStarted: true, providerFailure: { kind: "quota-exhausted" } }) })).end?.outcome, "failed");
});

it("jobs that are refused at no cost take no place of the day, however often, and after each pause one of them tries for all", async () => {
	const w = await credited();
	const no = ranFor(0, 3, { ...unanswered(), code: 1, exitLineCode: 1, toolsStarted: false, providerFailure: { kind: "quota-exhausted" } });
	const full = async () => w.quota.record(await w.identity("openai", w.id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + 5 * HOUR }, { observedAt: w.clock.at }));
	const data = {};
	const from = (id) => delivery({ trigger: { ...delivery().trigger, deliveryId: id } });
	/** All four at once; a container goes on once `after` of them ended. */
	const all = async (container, after) => {
		let ended = 0, open;
		const gate = new Promise((go) => { open = go; });
		const held = async (args) => { if (after > 0) await Promise.race([gate, new Promise((go) => { setTimeout(go, 3_000); })]); else await new Promise((go) => { setTimeout(go, 80); }); return container(args); };
		const outs = await Promise.all(["a", "b", "c", "d"].map((id) => w.start({ id, data: { ...from(id), ...data[id] }, container: held }).finally(() => { if (++ended === after) open(); })));
		for (const [i, out] of outs.entries()) data[["a", "b", "c", "d"][i]] = out.job.data;
		return outs;
	};
	const first = await all(no, 0);
	assert.ok(first.reduce((n, out) => n + out.handed.length, 0) > 1, "before the first refusal nobody knows");
	for (let round = 0; round < 3; round++) {
		assert.deepEqual(slotsHeld(w), [], "no place of the day is kept");
		w.clock.at = (await w.planCredits.view(w.id)).opens;
		await full();
		const outs = await all(no, 3);
		assert.deepEqual([outs.reduce((n, out) => n + out.handed.length, 0), outs.every((out) => out.end?.name === "DelayedError" && out.deferred.credit === "refused-for-now" && out.job.attemptsMade === 0)], [1, true], JSON.stringify(outs.map((out) => [out.end?.message, out.deferred])));
	}
	w.clock.at = (await w.planCredits.view(w.id)).opens;
	await full();
	assert.equal((await all(ranFor(1), 3)).filter((out) => out.end?.outcome === "completed").length, 1);
	assert.equal(slotsHeld(w).length, 1, "a run that was taken has its place");
	// The provider took that one, so the rest go at their next look.
	await full();
	assert.equal((await w.start({ id: "z", data: from("z"), container: ranFor(1) })).handed.length, 1);
});

it("a refusal that closes the credit cools no model down; any other cools it for the credit alone, never for the plan, and the other way round", async () => {
	const models = [refOf("openai"), "openai/gpt-6-sol"];
	const run = { planCredit: true, maxCostUsd: 3 };
	const data = { models, fallbackModels: [models[1]] };
	const failed = (kind) => ranFor(0, 3, { code: 1, exitLineCode: 1, toolsStarted: false, replaySafe: true, providerFailure: { kind } });
	const cools = async (w, login) => (await readModelCooldown(w.redis, models[0], { now: () => w.clock.at, login })) !== null;
	const w = await credited({ run });
	const closed = await w.start({ data, container: failed("quota-exhausted") });
	assert.deepEqual([closed.handed.length, closed.deferred.credit, await cools(w, `credit:${w.id}`)], [1, "refused-for-now", false], JSON.stringify([closed.end?.message, closed.logs]));
	const busy = await credited({ run });
	const out = await busy.start({ data, container: failed("overloaded"), attempts: 1 });
	assert.deepEqual([out.handed.length, await cools(busy, `credit:${busy.id}`), await cools(busy, busy.id), await cools(busy, null)], [1, true, false, false], JSON.stringify([out.end?.message, out.logs]));
	// The next one on the credit takes the list's other model; one on the plan, once it has room, the first.
	const next = await busy.start({ data, id: "gh-2", container: ranFor(0.1) });
	assert.deepEqual(next.handed.map((one) => [one.job.model, one.planCredit]), [["gpt-6-sol", busy.id]], JSON.stringify([next.end?.message, next.deferred, next.logs]));
	const plan = await credited({ run, full: false });
	await markModelCooldown(plan.redis, models[0], { kind: "overloaded" }, { now: () => plan.clock.at, login: `credit:${plan.id}` });
	const room = await plan.start({ data, container: ranFor(0) });
	assert.deepEqual(room.handed.map((one) => [one.job.model, one.planCredit]), [[MODEL.openai, undefined]]);
	const full = await credited({ run });
	await markModelCooldown(full.redis, models[0], { kind: "overloaded" }, { now: () => full.clock.at, login: full.id });
	const onCredit = await full.start({ data, container: ranFor(0.1) });
	assert.deepEqual(onCredit.handed.map((one) => [one.job.model, one.planCredit]), [[MODEL.openai, full.id]], JSON.stringify([onCredit.end?.message, onCredit.deferred, onCredit.logs]));
});

it("an auxiliary model is one the run may call: it needs a price and the same provider", async () => {
	const second = "openai/gpt-6-sol";
	const asks = (auxiliaryModels) => ({ run: { planCredit: true, maxCostUsd: 3, models: [refOf("openai"), ...auxiliaryModels], auxiliaryModels }, data: { auxiliaryModels, models: [refOf("openai"), ...auxiliaryModels] } });
	for (const [auxiliary, overlay, why] of [
		[second, null, undefined], ["anthropic/claude-haiku-4-5", null, "other-provider"],
		[second, { providers: { openai: { modelOverrides: { "gpt-6-sol": { cost: { output: 0 } } } } } }, "no-price"],
	]) {
		const { run, data } = asks([auxiliary]);
		const w = await credited({ run, overlay });
		const out = await w.start({ data, container: ranFor(1) });
		assert.deepEqual([out.handed.map((one) => one.planCredit), out.deferred.credit], why === undefined ? [[w.id], undefined] : [[], why], JSON.stringify([auxiliary, out.end?.message, out.logs]));
	}
});

it("a price list that cannot be read prices nothing: the job waits, and nothing is set aside", async () => {
	const w = await credited({ overlay: () => { throw new Error("models.json cannot be read"); } });
	waitsFor(await w.start({ container: ranFor(1) }), "no-price", w.id);
	assert.deepEqual(await w.view(), { spent: 0, reserved: 0, left: 20, closed: null });
});

it("a plan found full only at the start: its credit pays, and its paid extra usage once that is used up (issue #1751)", async () => {
	const w = await credited({ provider: "anthropic", spent: 17 });
	w.policy.connections[0].extraUsageCreditMicros = 5_000_000;
	const usage = w.auth.usage;
	w.auth.usage = async (...args) => { const read = await usage(...args); return { ...read, payload: { ...read.payload, extra_usage: { is_enabled: true, monthly_limit: 5_000, used_credits: 0, utilization: 0 } } }; };
	const first = await w.start({ container: ranFor(1) });
	assert.deepEqual([first.end?.name, first.handed.length, Number(first.deferred.until) - NOW], ["DelayedError", 0, 1_000], "nobody knew: it is asked for once more, at once");
	w.clock.at += 1_000;
	const paying = await w.start({ container: ranFor(1) });
	assert.deepEqual([paying.handed.map((one) => one.planCredit), await w.view()], [[w.id], { spent: 18, reserved: 0, left: 2, closed: null }], JSON.stringify([paying.end?.message, paying.deferred, paying.logs]));
	w.clock.at += HOUR;
	const out = await w.start({ id: "gh-2", container: ranFor(1) });
	assert.deepEqual([out.end?.outcome, out.handed.map((one) => [one.planCredit, one.subscriptionAuth?.length])], ["completed", [[undefined, 1]]], JSON.stringify([out.end?.message, out.deferred, out.logs]));
	assert.deepEqual([await w.view(), (await w.pinned("gh-2")).extra], [{ spent: 18, reserved: 0, left: 2, closed: null }, ["anthropic"]]);
	// With no credit to go on it is asked for as soon.
	const none = await credited({ provider: "anthropic", spent: 20 });
	none.policy.connections[0].extraUsageCreditMicros = 5_000_000;
	const read = none.auth.usage;
	none.auth.usage = async (...args) => { const got = await read(...args); return { ...got, payload: { ...got.payload, extra_usage: { is_enabled: true, monthly_limit: 5_000, used_credits: 0, utilization: 0 } } }; };
	const round = await none.start({ container: ranFor(1) });
	assert.deepEqual([round.handed.length, Number(round.deferred.until) - NOW], [0, 1_000]);
	none.clock.at += 1_000;
	assert.equal((await none.start({ container: ranFor(1) })).handed.length, 1);
});

it("a key the provider refuses closes the credit until the key is another one", async () => {
	const w = await credited();
	const out = await w.start({ container: ranFor(0, 3, { ...unanswered(), code: 2, exitLineCode: 2, exitReason: "provider-auth-refused", toolsStarted: false, providerRefusal: "key-refused" }) });
	assert.deepEqual([out.end?.outcome, out.end?.reason], ["policy", "provider-auth-refused"], JSON.stringify([out.end, out.logs]));
	assert.equal((await w.view()).closed, "key-refused");
	const other = await w.start({ data: { trigger: { deliveryId: "d2", receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } } }, container: ranFor(1) });
	assert.deepEqual([other.end?.name, other.deferred.credit], ["DelayedError", "key-refused"]);
	fs.writeFileSync(join(w.dir, ".env"), `${SLOT}=made-up-key-new\n`, { mode: 0o600 });
	const fresh = await w.start({ container: ranFor(1) });
	assert.deepEqual([fresh.end?.outcome, fresh.handed[0].secrets], ["completed", { OPENAI_API_KEY: "made-up-key-new" }], JSON.stringify([fresh.end?.message, fresh.logs]));
});

it("a sign-in in the credit's slot is no key: the job is refused as a wrong setting and nothing stays set aside", async () => {
	const w = await credited({ provider: "anthropic", env: `${SLOT}=sk-ant-oat01-made-up\n` });
	const { buildContainerEnvAndSource } = await import("../src/env-allowlist.mjs");
	const out = await w.start({ container: async (args) => { buildContainerEnvAndSource({ ...args, provider: args.job.provider, model: args.job.model, maxTurns: 5, jobId: "x", hostEnv: { HOME: "/root" }, planCredit: true, agentDir: "/agent" }); return ranFor(1)(); }, attempts: 1 });
	assert.notEqual(out.end?.outcome, "completed");
	assert.equal(JSON.stringify([out.end?.message, out.said, out.logs]).includes("sk-ant-oat01-made-up"), false);
});

it("a run that waits in its sandbox settles what it cost and takes only the rest of its limit when it goes on", async () => {
	const w = await credited();
	const spend = makeCreditSpend({ credits: w.planCredits, hold: randomUUID(), job: { ...markedJob(w), provider: "openai", model: "gpt-6.1-sol", maxCostUsd: 3, maxCostMicros: 3 * M }, login: { provider: "openai", connectionId: w.id } });
	const tokens = async (usd) => { const { tokens, usage } = await ranFor(usd)(); return { tokens, usage, trusted: true }; };
	assert.equal((await spend.take()).ok, true);
	await spend.settle(await tokens(1));
	assert.deepEqual([spend.standing, spend.paidMicros, await w.view()], [false, M, { spent: 1, reserved: 0, left: 19, closed: null }]);
	assert.equal((await spend.take(2 * M)).key, w.key);
	assert.deepEqual(await w.view(), { spent: 1, reserved: 2, left: 17, closed: null });
	await spend.settle(await tokens(2.5));
	assert.deepEqual([await w.view(), spend.record().settledMicros], [{ spent: 2.5, reserved: 0, left: 17.5, closed: null }, 2.5 * M]);
	assert.equal((await spend.take(0.5 * M)).ok, true);
	await spend.release();
	assert.deepEqual([(await w.view()).left, spend.record()], [17.5, { login: w.id, ...CYCLE, reservedMicros: 3 * M, settledMicros: 2.5 * M, basis: "metered" }]);
});

/** The provider says this ChatGPT login's plan is full, until `hours` from now. */
const fill = async (w, id, hours = 5) => w.quota.record(await w.identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + hours * HOUR }, { observedAt: w.clock.at }));

it("a job whose start failed on the credit keeps its place in line, gives its money back once and stands no further for a wait on the credit", async () => {
	const { dueInLineMs } = await import("../src/run-history.mjs");
	const w = await credited({ spent: 15 });
	const failed = await w.start({ container: boom, attempts: 1 });
	assert.equal(failed.end?.reason, "container-never-started");
	assert.deepEqual(await w.view(), { spent: 15, reserved: 0, left: 5, closed: null });
	const other = await w.counter().reserve(w.id, creditOf(w.credit), { hold: "the-other", micros: 3 * M });
	assert.equal(other.ok, true);
	const waited = await w.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([waited.end?.name, waited.deferred.credit, waited.job.attemptsMade], ["DelayedError", "too-little-left", 1], "the wait costs no attempt");
	assert.deepEqual([failed.job, waited.job].map(dueInLineMs), [NOW, NOW]);
});

/** What a fork of a run needs of its host, over the login parts of `credited`. */
const forkOf = async (more = {}) => {
	const { sessionKeyFor } = await import("../src/session-key.mjs");
	const job = { kind: "github", repo: "org/repo", target: { type: "issue", number: 1 }, flow: "fix", provider: "openai", model: "gpt-6.1-sol", resume: true, trigger: { deliveryId: "d1", receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } } };
	const sha = "a".repeat(40), fork = { id: "b".repeat(32), rootKey: sessionKeyFor(job), fromJob: "gh-original", fromEntry: "aabbccdd", position: "at", sourceDigest: "c".repeat(64) };
	const source = { ok: true, point: { seq: 1 }, manifest: { sessionKey: fork.rootKey, baseSha: sha, piVersion: "1.2.0", venue: "local", host: "h" }, transcriptPath: "/private/transcript.jsonl" };
	return {
		data: { resume: true, fork, forkPolicy: "d".repeat(64), forkReserveMicros: 0, ...more },
		deps: {
			sessionsDir: "/sessions", hostName: "h", checkForkPolicy: async () => ({ ok: true }), baseHasExtensions: async () => false, resetTrustPaths: async () => {},
			imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap"] }),
			forkStore: { readPoint: async () => source, restorePoint: async () => ({ ok: true, written: 1 }), baseSourceUrl: () => "/private/base.git", primeBase: async () => ({ ok: true }), publish: () => ({ ok: true }) },
			prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", sha }), stageRecovered: async () => ({ hostDir: "/j/session", key: `${fork.rootKey}.${fork.id}`, resume: true }), promoteSession: () => ({ promoted: true }),
		},
	};
};

it("a fork is new work: on its own login's credit where that is for every automation, though its preview held nothing of a full plan's, and never by the mark or the payer of the run it copies", async () => {
	const every = await credited({ usedBy: "every", run: { maxCostUsd: 3 } });
	const out = await every.start({ ...(await forkOf()), container: ranFor(1) });
	assert.deepEqual([out.end?.outcome, out.end?.reason, out.handed[0]?.planCredit], ["completed", undefined, every.id], JSON.stringify([out.end?.message, out.deferred, out.logs]));
	assert.deepEqual([(await every.view()).spent, buildRecord(out.records.at(-1)).dollars], [1, null]);
	const marked = await credited();
	await marked.pin("gh-original", { openai: marked.id }, { payers: { openai: "credit" } });
	const held = await marked.start({ ...(await forkOf()), container: ranFor(1) });
	waitsFor(held, "not-marked", marked.id);
	const room = await credited({ full: false, usedBy: "every", run: { maxCostUsd: 3 } });
	await room.pin("gh-original", { openai: room.id }, { payers: { openai: "credit" } });
	const plan = await room.start({ ...(await forkOf()), container: ranFor(1) });
	assert.deepEqual([plan.end?.outcome, plan.logins, plan.handed[0]?.planCredit], ["completed", [[room.id]], undefined], JSON.stringify([plan.end?.message, plan.logs]));
});

/**
 * The work that is no automation's own, each as its runtime resolves it at the pickup: what its data is, the runtime that resolves it, and
 * what that runtime was told. `models` replaces the models it may call.
 */
const ownWork = (kind, { cap = "2.00", models = ["openai/gpt-6.1-sol"] } = {}) => {
	const told = [];
	const base = { provider: "openai", model: "gpt-6.1-sol", models, packages: false, ...(cap === null ? {} : { maxCostUsd: cap }) };
	const mine = {
		council: { council: { id: "c1", project: "shop" }, kind: "local", purpose: "council", maxTurns: 1, maxMinutes: 10, github: false, secretBundle: false, ...(models.length > 1 ? { auxiliaryModels: models.slice(1) } : {}) },
		"answer-draft": { answerDraft: { runId: "r1", ruleId: "one" }, kind: "github", purpose: "answer-draft", repo: "org/repo", target: { type: "issue", number: 1, title: "", body: "" }, flow: "answer", maxTurns: 8, secretBundle: false, resume: false, awaitInput: false, steer: false, progress: false, statusComment: false, recover: false },
		"merge-review": { mergeReview: { subject: { kind: "github", repo: "org/repo", runId: "r1" }, head: "a".repeat(40), base: "b".repeat(40), pullRequest: 7 }, kind: "local", purpose: "merge-review", flow: "review", maxTurns: 5, github: false },
		"zero-touch-grouping": { questionGrouping: { runId: "r1", digest: "d", project: null }, kind: "local", purpose: "zero-touch-grouping", maxTurns: 1, github: false },
	}[kind];
	const data = { ...base, ...mine, trigger: undefined };
	const says = (word) => async (...args) => { told.push([word, args[0]?.completed ?? args[0]?.containerRan]); return {}; };
	const runtime = { resolve: async () => ({ data: structuredClone(data) }), hold: says("hold"), collect: says("collect"), refused: says("refused") };
	const deps = { councilRuntime: runtime, answerDraftRuntime: runtime, mergeReview: runtime, questionGroupRuntime: runtime, prepareWorkspace: async () => ({ workspace: "/w", workspaceDir: "/w", jobDir: "/j", outboxDir: "/j/outbox", sha: "a".repeat(40) }) };
	return { told, start: (w, more = {}) => w.start({ data: structuredClone(data), deps, options: { projects: () => [{ id: "shop", name: null, members: ["github:org/repo"] }] }, container: ranFor(0.5, Number(cap)), ...more }) };
};
const OWN_WORK = ["council", "answer-draft", "merge-review", "zero-touch-grouping"];

for (const kind of OWN_WORK) it(`a ${kind} of a full plan runs on the credit under its own limit where that is for every automation, and only there`, async () => {
	const w = await credited({ usedBy: "every" });
	const { told, start } = ownWork(kind);
	const out = await start(w);
	assert.deepEqual([out.end?.outcome, out.handed[0]?.planCredit, out.handed[0]?.subscriptionAuth], ["completed", w.id, undefined], JSON.stringify([out.end, out.end?.message, out.deferred, out.logs]));
	assert.deepEqual(await w.view(), { spent: 0.5, reserved: 0, left: 19.5, closed: null });
	assert.equal(buildRecord(out.records.at(-1)).planCredit.reservedMicros, 2 * M, "its own limit, and not its automation's");
	assert.ok(told.some(([word, done]) => word === "collect" && done === true));
	const marked = await credited();
	waitsFor(await ownWork(kind).start(marked), "not-marked", marked.id);
	const none = await credited({ usedBy: "every" });
	waitsFor(await ownWork(kind, { cap: null }).start(none, { options: { projects: () => [{ id: "shop", name: null, members: ["github:org/repo"] }], getSettings: () => ({ provider: "openai", model: "gpt-6.1-sol", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null, maxCostUsd: 50 }) } }), "no-limit", none.id);
});

it("a council whose members ask two providers never goes on one login's credit", async () => {
	const w = await credited({ usedBy: "every" });
	const out = await ownWork("council", { models: ["openai/gpt-6.1-sol", "openrouter/some-model"] }).start(w);
	assert.deepEqual([out.handed.length, (await w.view()).spent, out.deferred.credit], [0, 0, "other-provider"], JSON.stringify([out.end?.message, out.logs]));
});

for (const kind of OWN_WORK) it(`a ${kind} that found the credit gone at its start waits, and is over for nobody`, async () => {
	let taken = false;
	const w = await credited({ usedBy: "every", spent: 17, counter: (counter) => ({ ...counter, reserve: async (id, credit, asked) => { if (!taken) { taken = true; await counter.reserve(id, credit, { ...asked, hold: "the-other", micros: 2 * M }); } return counter.reserve(id, credit, asked); } }) });
	const { told, start } = ownWork(kind);
	waitsFor(await start(w), "too-little-left", w.id);
	// A council and a draft of an answer take a collect without a container as a job that is still to come; the other two as their end.
	assert.deepEqual(told.filter(([word]) => word === "refused"), []);
	if (["merge-review", "zero-touch-grouping"].includes(kind)) assert.deepEqual(told, [], "neither its verdict nor its group is given up");
	await w.counter().release(w.id, "the-other");
	assert.equal((await start(w)).end?.outcome, "completed");
});

/** Another worker process of `w`'s host (helpers/credit-worker.mjs), its temp folder inside this one's, since a killed one removes none, and what it says: `said(key)` is its line with that key. */
const workerOf = (w, options, more = {}) => {
	const child = spawn(process.execPath, [fileURLToPath(new URL("./helpers/credit-worker.mjs", import.meta.url)), JSON.stringify({ at: { dir: w.dir, id: w.id, key: w.key }, options, usd: 1, holdMs: 20, ...more })], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, NODE_TEST_CONTEXT: undefined, TMPDIR: tempDir("credit-worker-") } });
	const lines = [], waiting = [];
	let rest = "", errors = "", gone = false;
	const look = () => { for (const one of [...waiting]) { const line = lines.find((said) => Object.hasOwn(said, one.key)); if (line || gone) { waiting.splice(waiting.indexOf(one), 1); line ? one.go(line) : one.stop(new Error(`the worker ended without "${one.key}": ${errors}`)); } } };
	child.stdout.on("data", (chunk) => { rest += chunk; const cut = rest.lastIndexOf("\n"); if (cut === -1) return; lines.push(...rest.slice(0, cut).split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line))); rest = rest.slice(cut + 1); look(); });
	child.stderr.on("data", (chunk) => { errors += chunk; });
	const closed = new Promise((go) => { child.on("close", () => { gone = true; look(); go(); }); });
	return { child, closed, go: () => child.stdin.write("go"), said: (key) => new Promise((go, stop) => { waiting.push({ key, go, stop }); look(); }) };
};

it("two worker processes with room for one: one container starts, what really ran never passes the amount, and the count never says less than ran", async () => {
	const w = await credited({ usd: 4 });
	const both = ["d1", "d2"].map((deliveryId) => workerOf(w, { usd: 4 }, { usd: 2.5, holdMs: 400, job: { trigger: { deliveryId, receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } } } }));
	await Promise.all(both.map((one) => one.said("ready")));
	for (const one of both) one.go();
	const ends = await Promise.all(both.map((one) => one.said("ended")));
	await Promise.all(both.map((one) => one.closed));
	assert.deepEqual(ends.map((one) => one.started).sort(), [0, 1], JSON.stringify(ends));
	assert.deepEqual(ends.map((one) => one.ended).sort(), ["DelayedError", "completed"], JSON.stringify(ends));
	const { spent, reserved } = await w.view();
	assert.ok(spent >= 2.5 && reserved === 0, JSON.stringify([spent, reserved]));
});

it("a worker is killed with a `run.recover` run on the credit at work: its limit is spent whole, and its recovery goes on with the credit alone", async () => {
	const run = { planCredit: true, maxCostUsd: 3, recover: true }, HOURS = 6 * HOUR;
	for (const [usd, want] of [[20, { ended: "completed", started: 1, spent: 4 }], [5, { ended: "DelayedError", started: 0, spent: 3 }]]) {
		const w = await credited({ usd, run });
		const first = workerOf(w, { usd, run }, { holdMs: 60_000 });
		await first.said("ready");
		first.go();
		const { started, store } = await first.said("started");
		assert.deepEqual([started, await w.view()], [w.id, { spent: 0, reserved: 3, left: usd - 3, closed: null }]);
		first.child.kill("SIGKILL");
		await first.closed;
		// The plan has room again by then, and the run is the credit's all the same.
		const second = workerOf(w, { usd, run, full: false }, { recovering: true, store, clock: HOURS, job: { recoveryOf: "gh-1", recovery: 1 } });
		await second.said("ready");
		second.go();
		const end = await second.said("ended");
		await second.closed;
		assert.deepEqual([end.ended, end.started], [want.ended, want.started], JSON.stringify(end));
		if (want.started === 1) { const again = await second.said("started"); assert.deepEqual([again.started, again.recovering, again.logins], [w.id, true, []]); }
		else assert.deepEqual([end.why, end.credit], ["subscription-quota", "too-little-left"], JSON.stringify(end));
		assert.deepEqual([(await w.view()).spent, (await w.view()).reserved], [want.spent, 0], JSON.stringify(end));
	}
});

it("a recovery whose own first attempt ran on the credit goes on from its checkpoint at the next one, as only a run that is no recovery ends there", async () => {
	const run = { planCredit: true, maxCostUsd: 3, recover: true };
	const next = async (more) => { const w = await credited({ run }); const one = workerOf(w, { run }, { tried: 1, ...more }); await one.said("ready"); one.go(); const end = await one.said("ended"); await one.closed; return [end, await one.said("started").catch(() => null)]; };
	const [end, started] = await next({ recovering: true, pins: ["gh-1", "gh-1.r1"], job: { recoveryOf: "gh-1", recovery: 1 } });
	assert.deepEqual([end.ended, end.started, started?.recovering], ["completed", 1, true], JSON.stringify(end));
	const [ended] = await next({ pins: ["gh-1"] });
	assert.deepEqual([ended.reason, ended.started], ["plan-credit-after-tools", 0], JSON.stringify(ended));
});

it("two jobs at once with room for one: one container starts, the other waits with nothing of its own set aside", async () => {
	const w = await credited({ usd: 4 });
	const deliveries = ["d1", "d2"].map((deliveryId) => ({ trigger: { deliveryId, receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } } }));
	const both = await Promise.all(deliveries.map((data) => w.start({ data, container: async (args) => { await new Promise((go) => setTimeout(go, 50)); return ranFor(2.5)(args); } })));
	assert.deepEqual(both.map((out) => out.handed.length).sort(), [0, 1], JSON.stringify(both.map((out) => [out.end?.message, out.logs])));
	assert.deepEqual(await w.view(), { spent: 2.5, reserved: 0, left: 1.5, closed: null });
	assert.deepEqual(both.map((out) => out.end?.name ?? out.end?.outcome).sort(), ["DelayedError", "completed"]);
});

it("a later attempt of a run that began on the credit stays on it, though the plan has room again, and pays its limit anew", async () => {
	const w = await credited();
	const first = await w.start({ container: overloaded, attempts: 1 });
	assert.equal(first.handed[0].planCredit, w.id);
	w.clock.at += 6 * HOUR;
	const second = await w.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([second.end?.outcome, second.handed[0]?.planCredit, second.handed[0]?.subscriptionAuth], ["completed", w.id, undefined], JSON.stringify([second.end?.message, second.logs]));
	assert.deepEqual(await w.view(), { spent: 1, reserved: 0, left: 19, closed: null });
	// And one that began on the plan never goes to the credit, however full the plan is by then.
	const plan = await credited({ full: false });
	const began = await plan.start({ container: async () => { throw new Error("the runtime went away"); }, attempts: 1 });
	assert.deepEqual([began.logins, began.handed[0].planCredit], [[[plan.id]], undefined]);
	await fill(plan, plan.id);
	const held = await plan.start({ container: ranFor(1), attemptsMade: 1 });
	assert.deepEqual([held.end?.name, held.handed.length, held.deferred.why, held.deferred.credit], ["DelayedError", 0, "subscription-quota", "held-to-plan"]);
	assert.equal((await plan.view()).spent, 0);
});

it("a list of logins: the credit of the job's own login goes before the plan of the next, and a next login brings its own (issue #1751)", async () => {
	const other = `chatgpt-${randomUUID().slice(0, 8)}`;
	used.push(other);
	const made = async (more = {}) => { const w = await credited({ more: [{ id: other, ...CHATGPT, ...more }] }); w.policy.version = 2; w.policy.next = { openai: { logins: [w.id, other], acceptsNextLoginTerms: true } }; return w; };
	const w = await made();
	const first = await w.start({ container: ranFor(1) });
	assert.deepEqual([first.handed[0]?.planCredit, (await w.view()).spent], [w.id, 1], JSON.stringify([first.end?.message, first.logs]));
	const off = await made();
	off.unmark(false);
	const moved = await off.start({ container: ranFor(1) });
	assert.deepEqual([moved.logins, moved.handed[0]?.planCredit, (await off.view()).spent], [[[other]], undefined, 0], "an automation that turned it off goes on with the next login's plan");
	const both = await made();
	await fill(both, other);
	const own = await both.start({ container: ranFor(1) });
	assert.deepEqual([own.handed[0]?.planCredit, (await both.view()).spent], [both.id, 1], JSON.stringify([own.end?.message, own.deferred, own.logs]));
	// The job's own login has no credit, the other one has: the job is that login's, and so is the money.
	const next = await made({ credit: { usd: 10, renews: "monthly", nextBilling: "2027-02-10", key: `${SLOT}B`, usedBy: "marked", confirmsNoPaidCredits: true } });
	delete next.policy.connections[0].credit;
	fs.writeFileSync(join(next.dir, ".env"), `${SLOT}=${next.key}\n${SLOT}B=the-other-login-key\n`, { mode: 0o600 });
	await next.counter().setUp(other, creditOf(next.policy.connections[1].credit), { spent: 0 });
	await fill(next, other);
	const theirs = await next.start({ container: ranFor(1) });
	assert.deepEqual(theirs.handed[0]?.secrets, { OPENAI_API_KEY: "the-other-login-key" }, JSON.stringify([theirs.end?.message, theirs.deferred, theirs.logs]));
	assert.deepEqual([theirs.handed[0]?.planCredit, buildRecord(theirs.records.at(-1)).planCredit?.login], [other, other], JSON.stringify([theirs.end?.message, theirs.deferred, theirs.logs]));
	assert.equal((await next.counter().read(other, creditOf(next.policy.connections[1].credit))).spent, M);
});

/** Two Claude logins on one list, the first the job's own: each may have a credit, and its owner lets a job of the first go on past its plan on paid extra usage. */
async function twoClaudes({ extra = true, spent = 0, theirs = 0, ...more } = {}) {
	const b = `claude-${randomUUID().slice(0, 8)}`;
	used.push(b);
	const credit = { usd: 20, renews: "monthly", nextBilling: "2027-02-10", key: `${SLOT}B`, usedBy: "every", confirmsNoPaidCredits: true };
	const w = await credited({ provider: "anthropic", usedBy: "every", run: { maxCostUsd: 3 }, spent, more: [{ id: b, ...CLAUDE, root: "/opt/claude-b", digest: "b".repeat(64), credit, extraUsageCreditMicros: 5 * M }], ...more });
	Object.assign(w.policy, { version: 2, next: { anthropic: { logins: [w.id, b], acceptsNextLoginTerms: true } } });
	w.policy.connections[0].extraUsageCreditMicros = 5 * M;
	fs.writeFileSync(join(w.dir, ".env"), `${SLOT}=${w.key}\n${SLOT}B=the-other-login-key\n`, { mode: 0o600 });
	await w.counter().setUp(b, creditOf(credit), { spent: theirs * M });
	const on = { is_enabled: extra, ...(extra ? { monthly_limit: 5_000, used_credits: 0, utilization: 0 } : {}) };
	const usage = w.auth.usage;
	w.auth.usage = async (id, options) => { const read = await usage(id, options); return { ...read, payload: { ...read.payload, extra_usage: on } }; };
	const fill = async (...ids) => { for (const id of [w.id, b]) { w.used[id] = ids.includes(id) ? 100 : 20; await w.runtime.usage(id); } };
	/** What paid for a start: `[login, "plan" | "credit"]`, or the wait it ended in. */
	const paidBy = async (options = {}) => {
		const out = await w.start({ container: ranFor(1), ...options });
		return out.handed.length === 0 ? [out.end?.name, out.deferred.why, out.deferred.credit, out.deferred.connection, Number(out.deferred.until) - w.clock.at] : out.handed[0].planCredit === undefined ? [out.handed[0].subscriptionAuth.map((one) => one.connectionId).join(), "plan"] : [out.handed[0].planCredit, "credit"];
	};
	return { w, b, fill, paidBy };
}

it("the order, step by step with a list of two logins: plan, its credit, the next login and its credit, paid extra usage of its own, wait (issue #1751)", async () => {
	const steps = [
		["its own plan", {}, () => [], (w) => [w.id, "plan"]],
		["the credit that came with it", {}, (w) => [w.id], (w) => [w.id, "credit"]],
		["the plan of the next login", { spent: 20 }, (w) => [w.id], (_w, b) => [b, "plan"]],
		["the credit of the next login", { spent: 20 }, (w, b) => [w.id, b], (_w, b) => [b, "credit"]],
		["paid extra usage, of its own login alone", { spent: 20, theirs: 20 }, (w, b) => [w.id, b], (w) => [w.id, "plan"]],
	];
	for (const [what, made, full, pays] of steps) {
		const { w, b, fill, paidBy } = await twoClaudes(made);
		await fill(...full(w, b));
		assert.deepEqual(await paidBy(), pays(w, b), what);
	}
	const { w, b, fill, paidBy } = await twoClaudes({ extra: false, spent: 20, theirs: 20 });
	await fill(w.id, b);
	const [name, why, credit] = await paidBy();
	assert.deepEqual([name, why, credit], ["DelayedError", "subscription-quota", "used-up"], "and then it waits");
});

it("a start never takes paid extra usage while the credit or a next login can carry the job, also where the plan filled up after the pickup looked (issue #1751)", async () => {
	for (const [what, made, then] of [["the credit", {}, (w) => [w.id, "credit"]], ["the next login", { spent: 20 }, (_w, b) => [b, "plan"]]]) {
		const { w, fill, paidBy } = await twoClaudes(made);
		await fill();
		// The pickup reads a plan with room; the reading the start takes finds it full.
		w.clock.at += HOUR;
		w.used[w.id] = 100;
		const read = [];
		for (let tries = 0; tries < 3 && read.at(-1)?.length !== 2; tries += 1) read.push(await paidBy());
		assert.deepEqual(read.at(-1), then(w, Object.keys(w.used).find((id) => id !== w.id)), `${what}: ${JSON.stringify(read)}`);
		assert.equal(read.some(([id, how]) => id === w.id && how === "plan"), false, `${what}: ${JSON.stringify(read)}`);
	}
	// Nothing else has room: it does not go round, and starts on the money its owner allowed.
	const { w, b, fill, paidBy } = await twoClaudes({ spent: 20, theirs: 20 });
	// What a run that goes on is held to is asked with what this start was let in on.
	const settled = [];
	await fill(w.id, b);
	assert.deepEqual(await paidBy({ deps: { settleLogins: async (_job, source) => { settled.push(source.extra); return false; } } }), [w.id, "plan"]);
	assert.deepEqual(settled, [["anthropic"]]);
	w.redis.store.delete(loginPinKey("gh-1"));
	w.clock.at += 6 * HOUR;
	await fill(b);
	w.clock.at += HOUR;
	w.used[w.id] = 100;
	assert.deepEqual(await paidBy(), [w.id, "plan"]);
});

it("a run that goes on keeps what paid for it: one that began on its plan waits for that, and one that began on paid extra usage goes on with it (issue #1751)", async () => {
	for (const [what, full, then] of [["on its plan", [], (w) => ["DelayedError", "subscription-quota", "held-to-plan", w.id]], ["on paid extra usage", [0, 1], (w) => [w.id, "plan"]]]) {
		const { w, b, fill, paidBy } = await twoClaudes({ spent: 20, theirs: 20 });
		await fill(...full.map((i) => [w.id, b][i]));
		assert.deepEqual(await paidBy({ container: overloaded }), [w.id, "plan"], what);
		assert.deepEqual((await w.pinned()).extra, full.length === 0 ? undefined : ["anthropic"], what);
		await fill(w.id);
		w.clock.at += HOUR;
		assert.deepEqual((await paidBy({ attempts: 1 })).slice(0, 4), then(w), what);
	}
});

const TWO = ["anthropic/claude-fable-5-2", "anthropic/claude-opus-5-6"];
const LISTED = { provider: "anthropic", model: "claude-fable-5-2", models: TWO, fallbackModels: [TWO[1]] };
const POOL = { provider: undefined, model: undefined, models: TWO, modelSelection: { strategy: "random", candidates: TWO }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
/** `twoClaudes` with every credit used up and the Fable limit of the first login full, of both with `both`. */
async function fableFull({ both = false, ...more } = {}) {
	const made = await twoClaudes({ full: false, spent: 20, theirs: 20, ...more });
	const { w, fill } = made, usage = w.auth.usage;
	const week = new Date(NOW + 72 * HOUR).toISOString();
	w.auth.usage = async (id, options) => { const read = await usage(id, options); return { ...read, payload: { ...read.payload, limits: [{ kind: "weekly_scoped", group: "weekly", scope: { model: { id: null, display_name: "Fable" }, surface: null }, percent: both || id === w.id ? 100 : 10, resets_at: week }] } }; };
	await fill();
	/** The model and the login of a start whose draw is the first of the pool, or the wait. */
	const ran = async (data, options = {}) => { const out = await w.start({ data, container: ranFor(1), ...options, deps: { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null, ...options.deps } }); return out.handed.length === 0 ? [out.end?.name, out.deferred.why, Number(out.deferred.until) - w.clock.at] : [out.handed[0].job.model, out.handed[0].planCredit ?? out.handed[0].subscriptionAuth[0].connectionId]; };
	return { ...made, ran };
}

it("a pool and a fallback list take paid extra usage last: another model of theirs with room goes before it (issue #1751)", async () => {
	for (const [what, data] of [["a fallback list", LISTED], ["a pool that draws the full model", POOL]]) {
		const { w, ran } = await fableFull();
		assert.deepEqual(await ran(data), ["claude-opus-5-6", w.id], what);
		const alone = await fableFull({ both: true });
		assert.deepEqual(await alone.ran(data, { deps: { checkFailoverCandidate: async ({ model }) => (model === "claude-opus-5-6" ? "model-unpriced" : null) } }), ["claude-fable-5-2", alone.w.id], `${what}: nothing else is left, on either login`);
	}
});

const ROLE = { provider: undefined, model: "role:strong", models: TWO };
const ROLES = { default: { strong: { candidates: TWO } } };
it("what is full here goes to a next login before paid extra usage, also where the job's own login has room for a model that something else holds (issue #1751)", async () => {
	const holds = {
		"a cooldown of six hours": async (w) => { await markModelCooldown(w.redis, TWO[1], { kind: "quota-exhausted", resetAt: w.clock.at + 6 * HOUR }, { now: () => w.clock.at, login: w.id }); return {}; },
		"no price": async () => ({ deps: { checkFailoverCandidate: async ({ model }) => (model === "claude-opus-5-6" ? "model-unpriced" : null) } }),
	};
	for (const [what, data] of [["a list", LISTED], ["a pool", POOL], ["a role", ROLE]]) for (const [why, hold] of Object.entries(holds)) {
		if (what === "a role" && why === "no price") continue;
		for (const [where, theirs, both] of [["its plan", 20, false], ["its credit", 0, true]]) {
			const { w, b, ran } = await fableFull({ theirs, both });
			const options = await hold(w);
			if (what === "a role") Object.assign(options, { options: { readModelRoles: () => ROLES }, deps: { ...options.deps, stageModelRoleInputs: async () => {} } });
			const at = `${what}, ${why}, ${where}`;
			const [name, wait, until] = await ran(data, options);
			assert.deepEqual([name, wait, until], ["DelayedError", "login-choice", 1_000], at);
			assert.deepEqual((await w.pinned()).moved, { anthropic: { from: w.id, why: "default", ...(both ? { credit: true } : {}), part: true } }, at);
			assert.deepEqual(await ran(data, options), ["claude-fable-5-2", b], `${at}: it does not go round`);
		}
		// Neither login has room for it, so the money its owner allowed is what is left, at the first look.
		const alone = await fableFull({ both: true });
		const options = await hold(alone.w);
		if (what === "a role") Object.assign(options, { options: { readModelRoles: () => ROLES }, deps: { ...options.deps, stageModelRoleInputs: async () => {} } });
		assert.deepEqual(await alone.ran(data, options), ["claude-fable-5-2", alone.w.id], `${what}, ${why}`);
	}
	// It was moved for a part of its models, and before it started its own login had room for all of them again.
	const { w, b, fill, ran } = await twoClaudesThatDraw();
	await fill(w.id);
	await ran(LISTED, { deps: { imagePreflight: boom } });
	const row = JSON.parse(w.redis.store.get(loginPinKey("gh-1")));
	assert.equal(row.logins.anthropic, b);
	w.redis.store.set(loginPinKey("gh-1"), JSON.stringify({ ...row, moved: { anthropic: { ...row.moved.anthropic, part: true } } }));
	w.clock.at += 80 * HOUR;
	await fill();
	assert.deepEqual(await ran(LISTED), ["claude-fable-5-2", w.id]);
});

it("work that is held to some logins takes a full model's next step inside them alone, also where that is said while it is prepared (issues #1751 and #1778)", async () => {
	/** Fable is full on the job's own login and something else holds its other model: only another login or paid extra usage can go on. */
	const held = async (logins) => {
		const made = await fableFull(), { w, b } = made;
		await markModelCooldown(w.redis, TWO[1], { kind: "quota-exhausted", resetAt: w.clock.at + 6 * HOUR }, { now: () => w.clock.at, login: w.id });
		made.hold = (ids) => { w.write([entry({ provider: "anthropic", maxCostUsd: 3 })], 28, { loginGroups: { some: { provider: "anthropic", logins: ids } } }); w.projects = [heldTo({ anthropic: "some" })]; };
		if (logins !== undefined) made.hold(logins(w.id, b));
		return made;
	};
	const free = await held();
	assert.deepEqual([(await free.ran(LISTED))[1], await free.ran(LISTED)], ["login-choice", ["claude-fable-5-2", free.b]], "held to nothing, it goes to the next login");
	const both = await held((own, next) => [own, next]);
	assert.deepEqual([(await both.ran(LISTED))[1], await both.ran(LISTED)], ["login-choice", ["claude-fable-5-2", both.b]], "a group with both does too");
	const one = await held((own) => [own]);
	assert.deepEqual(await one.ran(LISTED), ["claude-fable-5-2", one.w.id], "a group of its own login pays with that login's extra usage");
	assert.equal(await one.w.pinned().then((pin) => pin?.moved ?? null), null);
	// The limit comes between the choice of the next login and the container: on the project it is in, or by putting its repository in such a project.
	for (const [what, projects] of [["its project is held", [inProject(null)]], ["its repository is put in a held project", []]]) {
		const late = await held();
		late.w.projects = projects;
		assert.equal((await late.ran(LISTED))[1], "login-choice", what);
		const out = await late.w.start({ data: LISTED, container: ranFor(1), attempts: 1, deps: { checkFailoverCandidate: async () => null, mintToken: async () => (late.hold([late.w.id]), "token") } });
		assert.deepEqual([out.handed.length, out.end?.reason, slotsHeld(late.w)], [0, "container-never-started", []], `${what}: no container, and nothing stays set aside`);
		assert.deepEqual(await late.ran(LISTED), ["claude-fable-5-2", late.w.id], `${what}: the next look keeps to it`);
	}
});

it("a role that names models of two providers holds to the order: no credit can pay for it, so its next model on the plan goes before paid extra usage (issue #1751)", async () => {
	const three = [...TWO, "openai/gpt-6.1-sol"], roles = { readModelRoles: () => ({ default: { strong: { candidates: three } } }) };
	for (const [what, models, allowed] of [["the automation's own list", three, null], ["the machine's list", undefined, three]]) {
		// Its credit is whole, which is what made each model look paid for.
		const { w, ran } = await fableFull({ both: true, spent: 0, theirs: 0 });
		w.policy.connections.push({ id: "chatgpt-of-it", ...CHATGPT });
		w.policy.bindings.openai = "chatgpt-of-it";
		await w.auth.login("chatgpt-of-it");
		assert.deepEqual(await ran({ provider: undefined, model: "role:strong", models }, { options: roles, deps: { allowedModels: allowed, stageModelRoleInputs: async () => {} } }), ["claude-opus-5-6", w.id], what);
	}
	// Another role of the scope brings its model along, whatever the job's own list says.
	const scope = { readModelRoles: () => ({ default: { strong: { candidates: TWO }, cheap: { candidates: ["openai/gpt-6.1-sol"] } } }) };
	for (const [what, models] of [["no list", undefined], ["a list that names Claude alone", TWO]]) {
		const { w, ran } = await fableFull({ both: true, spent: 0, theirs: 0 });
		w.policy.connections.push({ id: "chatgpt-of-it", ...CHATGPT });
		w.policy.bindings.openai = "chatgpt-of-it";
		await w.auth.login("chatgpt-of-it");
		assert.deepEqual(await ran({ provider: undefined, model: "role:strong", models }, { options: scope, deps: { stageModelRoleInputs: async () => {} } }), ["claude-opus-5-6", w.id], `a second role, ${what}`);
	}
	const { w, ran } = await fableFull({ both: true, spent: 0, theirs: 0 });
	assert.deepEqual(await ran(ROLE, { options: { readModelRoles: () => ROLES }, deps: { stageModelRoleInputs: async () => {} } }), ["claude-fable-5-2", w.id], "one provider: the credit pays, for the model it wants most");
	assert.equal((await w.pinned()).payers?.anthropic, "credit");
});

it("a job that was moved for a part of its models stays where it has room, whatever its own login says since, but for room of its own (issue #1751)", async () => {
	const since = {
		"its paid extra usage turned off": (w) => { delete w.policy.connections[0].extraUsageCreditMicros; },
		"the limit of that under the job's": (w) => { w.policy.connections[0].extraUsageCreditMicros = M; },
		"signed out": (w) => w.auth.logout(w.id),
	};
	for (const [what, data] of [["a list", LISTED], ["a pool", POOL], ["a role", ROLE]]) for (const [why, change] of Object.entries(since)) {
		const { w, b, ran } = await fableFull();
		await markModelCooldown(w.redis, TWO[1], { kind: "quota-exhausted", resetAt: w.clock.at + 6 * HOUR }, { now: () => w.clock.at, login: w.id });
		const options = what === "a role" ? { options: { readModelRoles: () => ROLES }, deps: { stageModelRoleInputs: async () => {} } } : {};
		assert.equal((await ran(data, options))[1], "login-choice");
		await change(w);
		assert.deepEqual(await ran(data, options), ["claude-fable-5-2", b], `${what}, ${why}`);
	}
});

it("a later attempt of a job that began on paid extra usage is not moved to a next login that has room since (issue #1751)", async () => {
	const { w, ran } = await fableFull({ both: true });
	const only = { provider: "anthropic", model: "claude-fable-5-2", models: [TWO[0]] };
	assert.deepEqual(await ran(only, { container: overloaded }), ["claude-fable-5-2", w.id]);
	const usage = w.auth.usage;
	w.auth.usage = async (id, options) => { const read = await usage(id, options); return id === w.id ? read : { ...read, payload: { ...read.payload, limits: read.payload.limits.map((one) => ({ ...one, percent: 10 })) } }; };
	w.clock.at += HOUR;
	for (const id of Object.keys(w.used)) await w.runtime.usage(id);
	assert.deepEqual(await ran(only, { attempts: 1 }), ["claude-fable-5-2", w.id]);
	assert.equal((await w.pinned()).moved ?? null, null);
});

it("a pool that drew a model before its login filled up is moved to the next login, not to paid extra usage (issue #1751)", async () => {
	const { w, b, fill, ran } = await twoClaudesThatDraw();
	assert.equal((await ran(POOL, { deps: { imagePreflight: boom } }))[0], "InfraRetry");
	await fill(w.id);
	assert.deepEqual(await ran(POOL), ["claude-fable-5-2", b]);
});
const twoClaudesThatDraw = async () => { const made = await fableFull(); const usage = made.w.auth.usage; made.w.auth.usage = async (id, options) => { const read = await usage(id, options); return { ...read, payload: { ...read.payload, limits: [] } }; }; await made.fill(); return made; };

it("an automation that turned the credit off keeps it off for the jobs it queued before it was changed or deleted (issue #1751)", async () => {
	const run = { planCredit: false, maxCostUsd: 3 };
	const own = entry({ provider: "openai", ...run });
	for (const [what, list, data] of [
		["as it was", [own]], ["its turns changed", [{ ...own, run: { ...own.run, maxTurns: 9 } }]], ["its label changed", [{ ...own, on: { ...own.on, any: ["pi2"] } }]],
		["deleted", []], ["a job that says no row", [own], { loginsRow: undefined }], ["a broken file", "{ no"],
	]) {
		const w = await credited({ usedBy: "every", run });
		w.write(list);
		const out = await w.start({ data, container: ranFor(1) });
		assert.deepEqual([out.handed.length, out.end?.name, (await w.view()).spent], [0, "DelayedError", 0], what);
	}
});

it("a full Fable limit: another Claude model stays on the plan, and a Fable job takes the credit and then waits, with the plan's day and the credit's (issue #1751)", async () => {
	const week = NOW + 3 * 24 * HOUR;
	const fable = (w) => { const usage = w.auth.usage; w.auth.usage = async (id, options) => { const read = await usage(id, options); return { ...read, payload: { ...read.payload, limits: [{ kind: "weekly_scoped", group: "weekly", scope: { model: { id: null, display_name: "Fable" }, surface: null }, percent: 100, resets_at: new Date(week).toISOString() }] } }; }; return w; };
	const run = (model) => ({ data: { model, models: [`anthropic/${model}`] }, container: ranFor(1) });
	const made = async (more = {}) => { const w = fable(await credited({ provider: "anthropic", usedBy: "every", run: { maxCostUsd: 3 }, full: false, ...more })); await w.runtime.usage(w.id); return w; };
	for (const model of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"]) { const w = await made(); const out = await w.start(run(model)); assert.deepEqual([out.handed.length, out.handed[0]?.planCredit], [1, undefined], `${model}: ${JSON.stringify([out.end?.message, out.deferred])}`); }
	const w = await made();
	const paid = await w.start(run("claude-fable-5-2"));
	assert.equal(paid.handed[0]?.planCredit, w.id, JSON.stringify([paid.end?.message, paid.deferred, paid.logs]));
	const none = await made({ spent: 20 });
	const out = await none.start(run("claude-fable-5-2"));
	assert.deepEqual([out.handed.length, out.deferred.why, out.deferred.credit, Number(out.deferred.resetAt)], [0, "subscription-quota", "used-up", week]);
	assert.equal((await none.planCredits.view(none.id)).end, Date.parse("2027-02-10"), "and the credit's own day is in what the machine says of it");
});

it("a random pool draws a full plan's model while its credit could pay, and its stored class is one no build before this reads as a key or a plan", async () => {
	const w = await credited();
	const pool = ["openai/gpt-6.1-sol", "openai/gpt-5.6-luna"];
	const data = { provider: undefined, model: undefined, models: pool, modelSelection: { strategy: "random", candidates: pool }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	let stored = null;
	const out = await w.start({ data, deps: { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null }, container: async (args) => { stored = [...w.redis.store].filter(([key]) => /model-selection/.test(key)).map(([, value]) => JSON.parse(value)); return ranFor(1)(args); } });
	assert.deepEqual([out.end?.outcome, out.handed[0]?.planCredit], ["completed", w.id], JSON.stringify([out.end?.message, out.deferred, out.logs]));
	assert.deepEqual(stored.map((row) => row.billing), ["credit"]);
	assert.equal(stored[0].binding.length, 64);
});

it("the key is in one container's environment by its provider's name, and in no argument, file, record, log, comment or Valkey key", async () => {
	const w = await credited();
	const spawned = [];
	const spawnFn = (command, args, options) => { spawned.push({ command, args, env: options?.env ?? {} }); const child = new EventEmitter(); Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4242, kill: () => true }); setImmediate(() => { child.stdout.end(); child.stderr.end(); child.emit("close", 0, null); }); return child; };
	const jobDir = fs.realpathSync(tempDir("credit-job-"));
	fs.mkdirSync(join(jobDir, "work"));
	const real = makeRunContainer({ image: "pi-job:x", hostEnv: { HOME: "/home/x", PATH: "/usr/bin", OPENAI_API_KEY: "the-paid-key" }, forwardEnv: [], authFromPi: false, spawnFn, collectRun: async () => ranFor(1)() });
	const out = await w.start({ container: real, deps: { prepareWorkspace: async () => ({ workspace: join(jobDir, "work"), jobDir }) } });
	assert.equal(out.end?.outcome, "completed", JSON.stringify([out.end, out.end?.message, out.logs]));
	assert.equal(spawned.length, 1);
	const [{ args, env }] = spawned;
	assert.deepEqual([env.OPENAI_API_KEY, args.includes("OPENAI_API_KEY"), Object.entries(env).filter(([, value]) => String(value).includes(w.key)).map(([name]) => name)], [w.key, true, ["OPENAI_API_KEY"]], "the credit's key, and not the paid one");
	assert.equal(JSON.stringify(args).includes(w.key) || JSON.stringify(args).includes(SLOT), false, "no process list shows it");
	const record = buildRecord(out.records.at(-1));
	assert.deepEqual([record.mainCredential, record.planCredit.settledMicros], [{ source: "plan-credit" }, M]);
	const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name));
	const holding = [w.dir, jobDir].flatMap(files).filter((file) => fs.readFileSync(file, "utf8").includes(w.key));
	assert.deepEqual(holding, [join(w.dir, ".env")]);
	assert.equal(JSON.stringify([record, out.records, out.logs, w.logs, out.said, [...w.redis.store], await valkey.get(planCreditKey(w.id))]).includes(w.key), false);
});

it("the key in the provider's own answer, on a line the container signed, reaches no log, record or Valkey key, and that refusal closes the credit", async () => {
	const w = await credited();
	const jobDir = fs.realpathSync(tempDir("credit-job-"));
	fs.mkdirSync(join(jobDir, "work"));
	const minted = "a".repeat(64);
	let jobId;
	const spawnFn = () => {
		const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4242, kill: () => true });
		createExitWriter({ key: minted, jobId, write: (text) => child.stdout.write(text), exit() {} }).writeExit({ code: 2, reason: "provider-auth-refused", message: `401: Incorrect API key provided: ${w.key}.`, providerRefusal: "key-refused", toolsStarted: false, replaySafe: true });
		child.stdout.end(); child.stderr.end();
		child.stdout.on("end", () => setImmediate(() => child.emit("close", 2, null)));
		return child;
	};
	const real = makeRunContainer({ image: "pi-job:x", hostEnv: { HOME: "/home/x", PATH: "/usr/bin" }, forwardEnv: [], authFromPi: false, spawnFn, mintExitKey: () => minted, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: jobDir, enabled: true }) });
	const out = await w.start({
		container: (args) => { jobId = args.name; return real({ ...args, exitAuth: true }); },
		deps: { prepareWorkspace: async () => ({ workspace: join(jobDir, "work"), jobDir }) },
	});
	const said = out.logs.find(([event]) => event === "provider_error")?.[1];
	assert.match(said?.message ?? "", /Incorrect API key provided: \[redacted\]/, JSON.stringify([out.end, out.end?.message, out.logs]));
	assert.equal((await w.view()).closed, "key-refused");
	assert.equal(JSON.stringify([out.end, out.records.map(buildRecord), out.records, out.logs, w.logs, out.said, [...w.redis.store], await valkey.get(planCreditKey(w.id))]).includes(w.key), false);
	const files = fs.readdirSync(jobDir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name));
	// The raw log is what the container printed, on its own host. The console takes the values of the deployment's .env out of it before a page has it.
	const holding = files.filter((file) => fs.readFileSync(file, "utf8").includes(w.key));
	assert.equal(holding.every((file) => file.endsWith(".log")), true, holding.join());
	assert.equal(makeRedactor({ values: deploymentSecretValues([[SLOT, w.key]]) })(fs.readFileSync(holding[0], "utf8")).includes(w.key), false);
});

it("whoever writes the queue does not choose the payer: a job that says it is on the credit is asked as any other", async () => {
	const { effectiveJobOf } = await import("../src/effective-job.mjs");
	assert.equal(Object.hasOwn(effectiveJobOf({ provider: "openai", model: "gpt-6.1-sol", payers: { openai: "credit" }, planCredit: true }, { provider: "openai", model: "gpt-6.1-sol", maxTurns: 5 }), "payers"), false);
	const w = await credited({ full: false });
	const room = await w.start({ data: { payers: { openai: "credit" }, planCredit: true }, container: ranFor(1) });
	assert.deepEqual([room.logins, room.handed[0]?.planCredit, (await w.view()).spent], [[[w.id]], undefined, 0], JSON.stringify([room.end?.message, room.logs]));
	const full = await credited({ run: { maxCostUsd: 3 } });
	waitsFor(await full.start({ data: { payers: { openai: "credit" }, planCredit: true }, container: ranFor(1) }), "not-marked", full.id);
});

it("a conversation goes on with what paid for it: found out before anything is spent, and the job put back to start on that", async () => {
	const reply = (w, runId, more = {}) => w.start({ data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, container: ranFor(1), deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { resume: true, ...(runId === null ? {} : { parkedSource: { runId, at: NOW - 60_000 } }) } }) }, ...more });
	// The plan has room, and the conversation was on the credit.
	const w = await credited({ full: false });
	await w.pin("first", { openai: w.id }, { payers: { openai: "credit" } });
	const back = await reply(w, "first");
	assert.deepEqual([back.end?.name, back.handed.length, back.job.attemptsMade, (await w.pinned()).payers.openai, (await w.view()).reserved], ["DelayedError", 0, 0, "credit", 0], JSON.stringify([back.end?.message, back.logs]));
	const on = await reply(w, "first");
	assert.deepEqual([on.end?.outcome, on.handed[0]?.planCredit, on.logins], ["completed", w.id, [[]]], JSON.stringify([on.end?.message, on.logs]));
	// The plan is full, and the conversation was on the plan, or nobody can say what it was on: it waits for the plan.
	for (const runId of ["first", null]) {
		const plan = await credited();
		if (runId) await plan.pin(runId, { openai: plan.id }, { payers: { openai: "plan" } });
		const put = await reply(plan, runId);
		assert.deepEqual([put.end?.name, put.handed.length, (await plan.pinned()).payers.openai], ["DelayedError", 0, "plan"], JSON.stringify([runId, put.end?.message, put.logs]));
		waitsFor(await reply(plan, runId), "held-to-plan", plan.id);
		assert.deepEqual(await plan.view(), { spent: 0, reserved: 0, left: 20, closed: null });
	}
});
