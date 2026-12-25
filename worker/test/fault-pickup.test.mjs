// Issue #1580 (DES-ONE-FAULT-ONE-REQUEST): what a pickup asks of the hold, and what it does with the answer. The hold itself is proved on a real
// queue in fault-hold.integration.test.mjs; here it is a stand-in, so that each of the pickup's own questions is seen.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FAULT_TRY_LEASE_MS } from "../src/fault-hold.mjs";
import { CLAIM_REFRESH_MS, makeProcessor } from "../src/index.mjs";
import { ForgeRetry, InfraRetry } from "../src/processor.mjs";
import { attemptComment } from "../src/refusal-net.mjs";
import { withCutOff } from "../src/prompt-fence.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

const NOW = 1_800_000_000_000;
const FAULT = { id: "0123456789abcdef", cause: "provider" };
const pool = ["openai/a", "anthropic/b"];

/** One github job. `holds(facts)` answers the fault that a job with these facts would hit, `back` what an end becomes. */
function fixture({ holds = () => null, back = null, container = async () => ({ code: 0, aborted: false }), data = {}, deps = {}, options = {}, attemptsMade = 0, attempts = 2 } = {}) {
	const b = { ran: [], asked: [], ended: [], records: [], delayed: [], said: [], waited: 0, renewed: 0 };
	const faults = {
		facts: (_job, effective = null) => ({ machine: "m1", ...(effective ? { provider: effective.provider } : {}) }),
		holds: async (_job, facts) => { b.asked.push(facts.provider ?? null); const fault = holds(facts, b.asked.length); return fault ? { fault, until: NOW + 60_000 } : null; },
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
		queueName: "github", id: "f1", timestamp: NOW, attemptsMade, opts: { attempts }, name: "github", moveToDelayed: async (until) => void b.delayed.push(until), discard: () => {},
		data: { kind: "github", repo: "org/repo", flow: "fix", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "x" } }, ...data },
	};
	b.run = () => processor(queued, "lock", new AbortController().signal);
	return b;
}
const waits = (b) => assert.rejects(b.run, { name: "DelayedError" });

test("a job behind a fault waits before anything is chosen, taken or spent, and a try that has to wait gives its turn away", async () => {
	const b = fixture({ holds: () => FAULT });
	await waits(b);
	assert.deepEqual([b.delayed, b.asked, b.ran, b.records, b.said], [[NOW + 60_000], [null], [], [], []]);
	assert.equal(b.waited, 1);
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

	const bug = fixture({ back, container: async () => { throw new TypeError("no word for this"); } });
	await assert.rejects(bug.run, (error) => error.name === "UnrecoverableError" && error.faultWait === back, "the queue gets another error, with the same mark");

	const refused = fixture({ back, deps: { imagePreflight: async () => ({ missing: "img" }) } });
	const result = await refused.run();
	assert.deepEqual([result.outcome, result.faultWait, refused.said, refused.ran], ["policy", back, [], []]);
	const alone = fixture({ deps: { imagePreflight: async () => ({ missing: "img" }) } });
	assert.equal((await alone.run()).faultWait, undefined);
	assert.equal(alone.said.length, 1, "a refusal that is no fault's is said as ever");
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
