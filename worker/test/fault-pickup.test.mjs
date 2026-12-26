// Issue #1580 (DES-ONE-FAULT-ONE-REQUEST): what a pickup asks of the hold, and what it does with the answer. The hold itself is proved on a real
// queue in fault-hold.integration.test.mjs; here it is a stand-in, so that each of the pickup's own questions is seen.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FAULT_TRY_LEASE_MS } from "../src/fault-hold.mjs";
import { CLAIM_REFRESH_MS, makeProcessor } from "../src/index.mjs";
import { ForgeRetry, InfraRetry } from "../src/processor.mjs";
import { attemptComment } from "../src/refusal-net.mjs";
import { withCutOff } from "../src/prompt-fence.mjs";
import { SUBSCRIPTION_USAGE_WAIT } from "../src/subscription-usage-wait.mjs";
import { SubscriptionWait } from "../src/subscription-wait.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

const NOW = 1_800_000_000_000;
const FAULT = { id: "0123456789abcdef", cause: "provider" };
const pool = ["openai/a", "anthropic/b"];

/** One github job. `holds(facts)` answers the fault that a job with these facts would hit, `back` what an end becomes. */
function fixture({ holds = () => null, back = null, container = async () => ({ code: 0, aborted: false }), data = {}, deps = {}, options = {}, attemptsMade = 0, attempts = 2, isTry = false } = {}) {
	const b = { ran: [], asked: [], ended: [], records: [], delayed: [], said: [], waited: 0, renewed: 0, looked: [], discarded: 0 };
	const faults = {
		facts: (_job, effective = null) => ({ machine: "m1", ...(effective ? { provider: effective.provider } : {}) }),
		isTry: () => isTry,
		holds: async (_job, facts, { look = false } = {}) => { b.asked.push(facts.provider ?? null); if (look) b.looked.push(facts.provider); const fault = holds(facts, b.asked.length); return fault ? { fault, until: NOW + 60_000 } : null; },
		ended: async (end) => { b.ended.push(end); return back; }, waited: async () => { b.waited += 1; }, renew: async () => { b.renewed += 1; },
	};
	const redis = modelSelectionRedis();
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: "openai", model: "default", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (record) => b.records.push(record),
		deps: {
			faults, imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover"] }), now: new Date(NOW), checkFailoverCandidate: async () => null, randomInt: () => 0,
			mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ jobDir: "/x", workspace: "/x" }), cleanup: async () => {}, log: () => {}, comment: async (_job, text) => void b.said.push(text),
			runContainer: async (ctx) => { b.ran.push(ctx.job.provider); return container(ctx, b); }, ...deps,
		},
		...options,
	});
	const queued = {
		queueName: "github", id: "f1", timestamp: NOW, attemptsMade, opts: { attempts }, name: "github", moveToDelayed: async (until) => void b.delayed.push(until), discard: () => void (b.discarded += 1),
		data: { kind: "github", repo: "org/repo", flow: "fix", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "x" } }, ...data },
	};
	const stop = new AbortController();
	b.cancel = (reason) => stop.abort(reason);
	b.run = () => processor(queued, "lock", stop.signal);
	return b;
}
const waits = (b) => assert.rejects(b.run, { name: "DelayedError" });

test("a job behind a fault waits before anything is chosen, taken or spent, and a try that has to wait gives its turn away", async () => {
	const b = fixture({ holds: () => FAULT });
	await waits(b);
	assert.deepEqual([b.delayed, b.asked, b.ran, b.records, b.said], [[NOW + 60_000], [null], [], [], []]);
	assert.equal(b.waited, 1);
	const refused = fixture({ options: { getSettings: () => ({ invalid: true, concurrency: 3 }) } });
	await refused.run();
	assert.equal(refused.waited, 1, "however it leaves: one that ends before anything was tried keeps no turn");
});

test("a fault of who pays holds a job once its model is known, and a job of another provider runs", async () => {
	const holds = ({ provider }) => (provider === "openai" ? FAULT : null);
	const held = fixture({ holds });
	await waits(held);
	assert.deepEqual([held.asked, held.ran], [[null, "openai"], []]);
	const free = fixture({ holds, data: { provider: "anthropic", model: "b" } });
	assert.equal((await free.run()).outcome, "completed");
	assert.deepEqual([free.ran, free.ended.length, free.ended[0].facts.provider], [["anthropic"], 1, "anthropic"], "its end is told with what it used");
});

test("a pool draws a model that no fault holds, and waits rather than end where none is left", async () => {
	const data = { models: pool, modelSelection: { strategy: "random", candidates: pool }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	// Whichever the draw would take first.
	for (const [held, drawn] of [["openai", "b"], ["anthropic", "a"]]) for (const randomInt of [() => 0, (max) => max - 1]) {
		const one = fixture({ holds: ({ provider }) => (provider === held ? FAULT : null), data, deps: { randomInt } });
		assert.equal((await one.run()).model, drawn, held);
		assert.equal(one.ran.length, 1);
		assert.deepEqual([[...new Set(one.looked)].sort(), one.asked.at(-1)], [["anthropic", "openai"].filter((name) => one.looked.includes(name)), one.ran[0]], "it only looked at each, and asked for the try with the one it drew");
		assert.ok(one.looked.includes(held) || one.looked.length === 1);
	}
	const none = fixture({ holds: ({ provider }) => (provider ? FAULT : null), data });
	await waits(none);
	assert.deepEqual([none.ran, none.delayed, none.records], [[], [NOW + 60_000], []]);
});

test("a run that a fault stopped ends for the queue alone: the mark is on what it answers or throws, and its item hears no refusal", async () => {
	const back = { id: FAULT.id, opened: true };
	const stopped = async () => { throw new InfraRetry("gone", { reason: "container-exit-unknown", budgetReserved: true }); };
	const last = fixture({ back, container: stopped, attemptsMade: 1 });
	await assert.rejects(last.run, (error) => error.name === "InfraRetry" && error.faultWait === back);
	assert.equal(last.ended.length, 1);
	const first = fixture({ back, container: stopped });
	await assert.rejects(first.run, (error) => error.name === "InfraRetry" && error.faultWait === undefined, "an attempt the queue tries again is no end");
	assert.equal(first.ended.length, 0);

	const tried = fixture({ back, container: stopped, isTry: true });
	await assert.rejects(tried.run, (error) => error.faultWait === back);
	assert.deepEqual([tried.ended.length, tried.discarded], [1, 1], "a try is one run: its first attempt is its answer, and the queue runs no second");
	const noFault = fixture({ container: stopped, isTry: true });
	await assert.rejects(noFault.run, (error) => error.name === "InfraRetry" && error.faultWait === undefined);
	assert.equal(noFault.discarded, 0, "one that no fault stopped goes on as ever");

	const bug = fixture({ back, container: async () => { throw new TypeError("no word for this"); } });
	await assert.rejects(bug.run, (error) => error.name === "UnrecoverableError" && error.faultWait === back, "the queue gets another error, with the same mark");

	const refused = fixture({ back, deps: { imagePreflight: async () => ({ missing: "img" }) } });
	const result = await refused.run();
	assert.deepEqual([result.outcome, result.faultWait, refused.said, refused.ran], ["policy", back, [], []]);
	const alone = fixture({ deps: { imagePreflight: async () => ({ missing: "img" }) } });
	assert.equal((await alone.run()).faultWait, undefined);
	assert.equal(alone.said.length, 1, "a refusal that is no fault's is said as ever");
});

test("every way a picked up job ends is told, with what it used, before anything that an end does", async (t) => {
	const back = { id: FAULT.id, opened: true };
	const cases = {
		"settings-overlay-invalid": { options: { getSettings: () => ({ invalid: true, concurrency: 3 }) } },
		"auth-reauth-required": { provider: "openai", deps: { subscriptionRuntime: { check: async () => ({ ok: false, reason: "auth-reauth-required" }) } } },
		"operator-cancel": { provider: "openai", container: async (_ctx, b) => { b.cancel("operator-cancel"); throw new InfraRetry("gone", { reason: "container-exit-unknown", budgetReserved: true }); } },
		"podman-service-restart-hold-expired": { provider: "openai", data: { podmanRestartHoldSinceMs: NOW - 5 * 3600_000, podmanRestartHoldLastMs: NOW - 1 }, container: async () => { throw Object.assign(new InfraRetry("no", { reason: "container-never-started" }), { holdUntilRestart: true }); } },
		"netns-keeper-crash-loop": { provider: "openai", attemptsMade: 1, data: { netnsKeeperLoopSeen: [NOW - 1] }, container: async () => { throw new InfraRetry("no", { reason: "netns-keeper-not-holding" }); } },
		"subscription-usage-unread": { provider: "openai", data: { subscriptionUsageHeldMs: 7 * 3600_000, subscriptionUsageLastMs: NOW - 1 }, container: async () => { throw new SubscriptionWait({ wait: SUBSCRIPTION_USAGE_WAIT, until: NOW + 1, connection: "c" }); } },
	};
	for (const [reason, { provider = null, ...options }] of Object.entries(cases)) await t.test(reason, async () => {
		// A cancel is no fault, so the hold never answers it so.
		if (reason === "operator-cancel") {
			const b = fixture(options);
			assert.equal((await b.run()).reason, reason);
			assert.deepEqual([b.ended.length, b.ended[0].result.reason, b.said.length], [1, reason, 1]);
			return;
		}
		const b = fixture({ back, ...options });
		const said = await b.run().then((result) => result, (error) => error);
		assert.deepEqual([said.faultWait, b.ended.length], [back, 1]);
		assert.deepEqual([(b.ended[0].result ?? b.ended[0].error).reason, b.ended[0].facts.provider ?? null], [reason, provider]);
		assert.deepEqual([b.said, (b.records[0].result ?? b.records[0].error).faultWait], [[], back], "its item hears nothing, and its record is the one of a run that goes again");
	});
});

test("a job that is refused for its sign-in waits for the fault once there is one, and is not refused anew", async () => {
	const b = fixture({ holds: ({ provider }) => (provider ? FAULT : null), deps: { subscriptionRuntime: { check: async () => ({ ok: false, reason: "auth-reauth-required" }) } } });
	await waits(b);
	assert.deepEqual([b.delayed.length, b.ended, b.records], [1, [], []]);
});

test("a run renews its try while it works", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const b = fixture({ container: async () => { t.mock.timers.tick(CLAIM_REFRESH_MS); return { code: 0, aborted: false }; } });
	await b.run();
	assert.equal(b.renewed, 1);
	assert.ok(CLAIM_REFRESH_MS * 3 < FAULT_TRY_LEASE_MS, "well inside its lease");
});

test("with the setting off a pickup asks nothing and every comment goes at once", async () => {
	const b = fixture({ deps: { faults: { facts: () => null, holds: assert.fail, ended: assert.fail, renew: assert.fail, waited: async () => {} } } });
	assert.equal((await b.run()).outcome, "completed");
});

test("what an attempt says before its container is kept in order, said once it starts, or never", async () => {
	const said = [], post = async (_job, text) => { if (text === "bad") throw new Error("down"); said.push(text); };
	const kept = attemptComment(post, { wait: true });
	kept.comment({}, "one"); kept.comment({}, "bad"); kept.comment({}, "two");
	assert.deepEqual([said, kept.posted()], [[], 3]);
	await kept.go();
	await kept.comment({}, "three");
	await kept.go();
	assert.deepEqual(said, ["one", "two", "three"]);
	const dropped = attemptComment(post, { wait: true });
	dropped.comment({}, "four");
	dropped.drop();
	await dropped.go();
	assert.equal(said.length, 3);
	assert.equal(attemptComment(null, { wait: true }).comment, null);
});

test("a run that goes on after a fault is told so, one that never began is not, and a forge that failed names itself", () => {
	assert.equal(withCutOff("Do it", undefined), "Do it");
	assert.equal(withCutOff("Do it", { began: false }), "Do it");
	assert.match(withCutOff("Do it", { began: true }), /^An earlier run of this task was cut off .* its branch on the remote.*\n\nDo it$/);
	assert.match(withCutOff("Do it", { began: true }, { folder: true }), /what it left in this folder first/);
	const error = new ForgeRetry("503", { reason: "container-never-started" });
	assert.deepEqual([error.name, error instanceof InfraRetry, error.faultCause], ["InfraRetry", true, "forge"]);
});

test("what the provider said is told to the fault, and never in the error's own words", async () => {
	const said = "401: this key was revoked", line = { exitAuth: "verified", aborted: false, providerMessage: said, turns: 1 };
	const refused = fixture({ container: async () => ({ ...line, code: 2, exitLineCode: 2, reason: "provider-auth-refused", exitReason: "provider-auth-refused" }) });
	await refused.run();
	assert.equal(refused.ended[0].providerSaid, said);
	const failed = fixture({ attempts: 1, container: async () => ({ ...line, code: 1, exitLineCode: 1 }) });
	const error = await failed.run().then(() => null, (thrown) => thrown);
	assert.deepEqual([failed.ended[0].providerSaid, `${error?.message}`.includes("revoked")], [said, false]);
	const unsigned = fixture({ container: async () => ({ ...line, exitAuth: "missing", code: 2, exitLineCode: 2 }) });
	await unsigned.run().catch(() => {});
	assert.equal(unsigned.ended[0].providerSaid, null, "a line that nobody signed says nothing");
});
