import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { TOKEN_KEYS } from "../../../worker/src/run-history.mjs";
import { createChildWatch } from "../src/child-watch.mjs";
import { NO_MODELS, parseRunnerEnv } from "../src/config.mjs";
import { createCredentialRefresher, CREDENTIAL_FILE, readCredentialDrop } from "../src/credential-refresh.mjs";
import { createExitWriter } from "../src/exit-line.mjs";
import { COST_CAP, EXIT_INFRA, EXIT_POLICY, MODEL_NOT_ALLOWED, OVER_CAP_CAUSE } from "../src/outcome.mjs";
import { hideSessionModelChoice, RESIDENT_HOLD_SPENT, RESIDENT_HOLD_SPENT_WHYS, RESIDENT_MODEL_UNLISTED, RESIDENT_TURNS_SPENT, residentExitFields } from "../src/resident.mjs";
import { callCostBound, childLedger, createCostGuard, createModelGuard, createPolicyGuard, createUsageMeter, foldChildLedgers, ledgerInflightMatched, ledgerUnansweredBound, makeHardStopStream, parseChildLedger, wrapModelRuntime, writeChildLedger } from "../src/usage-meter.mjs";
import { DREX_MAX } from "./helpers/catalog-models.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1136, spend in segments (INT-RUNNER-EXIT-CODE-PROTOCOL, INT-RESIDENT-RUNTIME-CONTRACT): the runner's side, PURE.
 * What a resident's line carries for its segment to settle by (the two bounds), how the stops that end a segment are
 * named, the model list a resident is held to when it lists none, and a writer's token withdrawn. The same paths through
 * the real run-job.mjs and a loopback provider are resident-spend.integration.test.mjs's.
 */

class FakeStream {
	constructor() {
		this.settled = new Promise((resolve, reject) => {
			this.settle = resolve;
			this.fail = reject;
		});
		this.settled.catch(() => {});
	}
	push() {}
	end(message) {
		this.settle(message);
	}
	result() {
		return this.settled;
	}
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const FLAT = Object.freeze({ id: "flat", api: "openai-completions", provider: "local", baseUrl: "http://127.0.0.1:1", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 1000, compat: { maxTokensField: "max_tokens" } });
const call = (model = FLAT, method = "streamSimple") => ({ method, model, args: [{}, {}] });
const failed = ({ input = 0, cost = 0 } = {}) => ({ role: "assistant", stopReason: "error", content: [], usage: { input, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: cost } } });
const answered = (cost) => ({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: cost } } });

// ── The two bounds, in the cost guard ─────────────────────────────────────────────────────────────────────

test("a failed call that never started owes the rest of its bound above its metered charge; a job's snapshot is as it was", async () => {
	let unresolved = 0;
	const resident = createCostGuard({ capMicros: 100_000, bound: () => 1000, bounds: { unresolved: () => unresolved } });
	const job = createCostGuard({ capMicros: 100_000, bound: () => 1000 });
	for (const guard of [resident, job]) {
		const stream = new FakeStream();
		assert.equal(guard.admit(call()), null);
		guard.bind(stream);
		stream.end(failed({ input: 500, cost: 0.0002 }));
	}
	await flush();
	// Charged its metered 200 (C); it owes the other 800 of its 1000 bound (U), so it totals its bound across the two.
	assert.deepEqual(resident.snapshot(), { costCapMicros: 100_000, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 1, unansweredBoundMicros: 800, inflightBoundMicros: 0 });
	assert.equal(resident.charges().spentMicros + resident.snapshot().unansweredBoundMicros, 1000);
	assert.deepEqual(job.snapshot(), { costCapMicros: 100_000, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 1 }, "without `bounds` the line keeps its six keys");
	assert.deepEqual(job.bounds(), { unansweredBoundMicros: 800, inflightCalls: 0 }, "kept for every guard, for a child's ledger");
});

test("a dispatch that answered nothing is already charged its whole bound, so it owes nothing more; a withheld request owes nothing", async () => {
	const guard = createCostGuard({ capMicros: 100_000, bound: () => 1000, bounds: { unresolved: () => 0 } });
	assert.equal(guard.admit(call()), null);
	guard.bind(undefined);
	assert.deepEqual([guard.snapshot().costUnanswered, guard.snapshot().unansweredBoundMicros, guard.charges().spentMicros], [1, 0, 1000]);
	// A request whose onPayload threw was never sent: not counted, nothing owed.
	// The bound of the request as finally built cannot be put (Infinity), so the guard's onPayload refuses it unsent.
	const withheld = createCostGuard({ capMicros: 100_000, bound: (...args) => (args[5] === undefined ? 1000 : Infinity), bounds: { unresolved: () => 0 } });
	assert.equal(withheld.admit(call()), null);
	const args = withheld.prepare({ ...call(), stop() {} });
	await assert.rejects(args[1].onPayload.call({}, { model: "flat", messages: [], max_tokens: 10 }, FLAT));
	const stream = new FakeStream();
	withheld.bind(stream);
	stream.end(failed());
	await flush();
	assert.deepEqual([withheld.snapshot().costUnanswered, withheld.snapshot().unansweredBoundMicros], [0, 0]);
});

test("the bounds held in flight are on the snapshot while the call is out, and leave it when it settles", async () => {
	let unresolved = 0;
	const guard = createCostGuard({ capMicros: 100_000, bound: () => 1000, bounds: { unresolved: () => unresolved } });
	const one = new FakeStream();
	const two = new FakeStream();
	assert.equal(guard.admit(call()), null);
	guard.bind(one);
	assert.equal(guard.admit(call()), null);
	guard.bind(two);
	unresolved = 2;
	assert.equal(guard.snapshot().inflightBoundMicros, 2000, "a SIGTERM now cuts two calls of bound 1000");
	assert.deepEqual(guard.bounds(), { unansweredBoundMicros: 0, inflightCalls: 2 });
	one.end(answered(0.0001));
	await flush();
	unresolved = 1;
	assert.deepEqual([guard.snapshot().inflightBoundMicros, guard.charges().spentMicros], [1000, 100]);
	two.end(answered(0.0001));
	await flush();
	unresolved = 0;
	assert.equal(guard.snapshot().inflightBoundMicros, 0);
});

test("a call the meter counts in flight with no ticket here leaves inflightBoundMicros out, as does a count that cannot be read", () => {
	let unresolved = 1;
	const guard = createCostGuard({ capMicros: 100_000, bound: () => 1000, bounds: { unresolved: () => unresolved } });
	assert.equal(Object.hasOwn(guard.snapshot(), "inflightBoundMicros"), false, "one in flight, no ticket: its bound is unknown");
	assert.equal(guard.snapshot().unansweredBoundMicros, 0, "the other bound is still known");
	for (const reader of [() => Number.NaN, () => -1, () => 1.5, () => { throw new Error("no count"); }]) {
		const broken = createCostGuard({ capMicros: 100_000, bound: () => 1000, bounds: { unresolved: reader } });
		assert.equal(Object.hasOwn(broken.snapshot(), "inflightBoundMicros"), false);
	}
	unresolved = 0;
	assert.equal(guard.snapshot().inflightBoundMicros, 0);
	assert.throws(() => createCostGuard({ capMicros: 1, bounds: {} }), /bounds must be/);
});

test("the two bounds follow costUnanswered, the worker's TOKEN_KEYS order, through the policy guard; bounds() is zeros without a cap", () => {
	const guard = createPolicyGuard({ maxCostMicros: 5, allowedModels: [{ provider: "local", model: "flat" }], bounds: { unresolved: () => 0 } });
	const keys = Object.keys(guard.snapshot());
	assert.deepEqual(keys.slice(keys.indexOf("costUnanswered")), ["costUnanswered", "unansweredBoundMicros", "inflightBoundMicros", "modelRefused"]);
	assert.deepEqual(TOKEN_KEYS.slice(TOKEN_KEYS.indexOf("costUnanswered"), TOKEN_KEYS.indexOf("modelRefused") + 1), ["costUnanswered", "unansweredBoundMicros", "inflightBoundMicros", "modelRefused"]);
	assert.deepEqual(createPolicyGuard({ allowedModels: [{ provider: "local", model: "flat" }] }).bounds(), { unansweredBoundMicros: 0, inflightCalls: 0 });
	assert.deepEqual(Object.keys(createPolicyGuard({ maxCostMicros: 5 }).snapshot()), ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"], "a job's guard: as before");
});

// ── The children's bounds ─────────────────────────────────────────────────────────────────────────────────

/** A child ledger the way a child writes it: one unanswered call of bound 1000 (charged 200), and `inflight` calls out. */
async function childText({ inflight = 0 } = {}) {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 100_000, rootSessionId: "c" });
	const guard = createPolicyGuard({ maxCostMicros: 100_000, log: () => {} });
	guard.cost.state.unanswered = 1;
	guard.cost.state.unansweredBound = 800;
	guard.cost.state.tickets = inflight;
	guard.cost.state.inflight = inflight * 1000;
	meter.state.unresolved = inflight;
	meter.state.calls = inflight;
	return JSON.stringify(childLedger({ state: "running", meter, guard }));
}

test("a child ledger carries what its unanswered calls owe and its tickets in flight; a ledger without them reads unknown, not 0", async () => {
	const text = await childText({ inflight: 1 });
	const parsed = parseChildLedger(text);
	assert.deepEqual([parsed.unansweredBoundMicros, parsed.inflightCalls, parsed.costUnanswered, parsed.inflightMicros], [800, 1, 1, 1000]);
	assert.deepEqual([ledgerUnansweredBound(parsed), ledgerInflightMatched(parsed)], [800, true]);
	const bare = JSON.parse(text);
	delete bare.unansweredBoundMicros;
	delete bare.inflightCalls;
	const old = parseChildLedger(JSON.stringify(bare));
	assert.notEqual(old, null, "the file is still read whole");
	assert.deepEqual([ledgerUnansweredBound(old), ledgerInflightMatched(old)], [null, false], "one unanswered call and one call in flight it cannot account for");
	const idle = parseChildLedger(JSON.stringify({ ...bare, costUnanswered: 0, totals: { ...bare.totals, unresolved: 0, calls: 0 } }));
	assert.deepEqual([ledgerUnansweredBound(idle), ledgerInflightMatched(idle)], [0, true], "nothing unanswered and nothing in flight: nothing unknown");
	for (const bad of [-1, 1.5, "800"]) assert.equal(parseChildLedger(JSON.stringify({ ...JSON.parse(text), unansweredBoundMicros: bad })).unansweredBoundMicros, null);
});

test("the fold sums the children's unanswered bounds and says whether every call they count in flight holds a ticket", async () => {
	const dir = tempDir("resident-spend-fold-");
	writeChildLedger({ dir, name: "101.0123456789abcdef.json", text: await childText({ inflight: 1 }) });
	writeChildLedger({ dir, name: "202.fedcba9876543210.json", text: await childText() });
	const both = foldChildLedgers({ dir });
	assert.deepEqual([both.unansweredBoundMicros, both.inflightMatched, both.inflightMicros], [1600, true, 1000]);
	const bare = JSON.parse(await childText({ inflight: 1 }));
	delete bare.inflightCalls;
	delete bare.unansweredBoundMicros;
	writeChildLedger({ dir, name: "303.00000000000000aa.json", text: JSON.stringify(bare) });
	const unknown = foldChildLedgers({ dir });
	assert.deepEqual([unknown.unansweredBoundMicros, unknown.inflightMatched], [null, false]);
});

test("a ledger that said what its unanswered calls owe may not take it back: a fall or an omission is a shrink, and the child unmetered", async () => {
	const dir = tempDir("resident-spend-shrink-");
	const name = "101.0123456789abcdef.json";
	const first = JSON.parse(await childText());
	writeChildLedger({ dir, name, text: JSON.stringify(first) });
	const prev = foldChildLedgers({ dir });
	assert.equal(prev.unmetered, 0);
	writeChildLedger({ dir, name, text: JSON.stringify({ ...first, unansweredBoundMicros: 100, totals: { ...first.totals } }) });
	const fell = foldChildLedgers({ dir, prev });
	assert.equal(fell.unmetered, 1, "800 fell to 100");
	assert.equal(fell.unansweredBoundMicros, 800, "the mark keeps what it reached");
});

test("guardFields adds the children's bounds to a resident's, and leaves a bound out when a child's part is unknown", async () => {
	const dir = tempDir("resident-spend-watch-");
	writeChildLedger({ dir, name: "101.0123456789abcdef.json", text: await childText({ inflight: 1 }) });
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 100_000, rootSessionId: "root" });
	const guard = createPolicyGuard({ maxCostMicros: 100_000, log: () => {}, bounds: { unresolved: () => 0 } });
	const hook = createChildWatch({ dir, meter, guard: () => guard, log: () => {}, proc: null });
	hook.sample();
	const fields = hook.guardFields(guard.snapshot());
	assert.deepEqual([fields.unansweredBoundMicros, fields.inflightBoundMicros, fields.costUnanswered], [800, 1000, 1]);
	assert.deepEqual(Object.keys(hook.guardFields(createPolicyGuard({ maxCostMicros: 5 }).snapshot())), ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"], "a job's line gains nothing");
	const bare = JSON.parse(await childText({ inflight: 1 }));
	delete bare.inflightCalls;
	delete bare.unansweredBoundMicros;
	writeChildLedger({ dir, name: "202.fedcba9876543210.json", text: JSON.stringify(bare) });
	hook.sample();
	const unknown = hook.guardFields(guard.snapshot());
	assert.deepEqual([Object.hasOwn(unknown, "unansweredBoundMicros"), Object.hasOwn(unknown, "inflightBoundMicros"), unknown.costUnanswered], [false, false, 2]);
});

test("the children's settled spend past the cap stops the job with the cause that says the cap had no room", async () => {
	const dir = tempDir("resident-spend-cause-");
	const ledger = JSON.parse(await childText());
	ledger.spentMicros = 5000;
	writeChildLedger({ dir, name: "101.0123456789abcdef.json", text: JSON.stringify(ledger) });
	const stops = [];
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1000, rootSessionId: "root", onStop: (reason, detail) => stops.push([reason, detail]) });
	const guard = createPolicyGuard({ maxCostMicros: 1000, log: () => {} });
	createChildWatch({ dir, meter, guard: () => guard, log: () => {}, proc: null }).sample();
	assert.deepEqual(stops, [[COST_CAP, { cause: OVER_CAP_CAUSE }]]);
});

// ── The stops that end a segment ──────────────────────────────────────────────────────────────────────────

test("residentExitFields: the cap with no room is resident-hold-spent, an unlisted model resident-model-unlisted, the turn budget resident-turns-spent", () => {
	const numbers = { spentMicros: 1, inflightMicros: 2, externalMicros: 0, boundMicros: 3 };
	for (const why of RESIDENT_HOLD_SPENT_WHYS) {
		assert.deepEqual(residentExitFields({ code: 2, reason: COST_CAP, why, costRefusal: numbers, tokens: { total: 1 } }), { code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT, why, costRefusal: numbers, tokens: { total: 1 } }, why);
	}
	assert.deepEqual(RESIDENT_HOLD_SPENT_WHYS, ["over-cap", "final-payload"]);
	assert.deepEqual(residentExitFields({ code: 2, reason: COST_CAP }, { stopCause: OVER_CAP_CAUSE }), { code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT }, "the settled spend past the cap, with no refusal of its own");
	for (const why of ["unboundable", "external", "turn"]) assert.deepEqual(residentExitFields({ code: 2, reason: COST_CAP, why }, { stopCause: OVER_CAP_CAUSE }), { code: 2, reason: COST_CAP, why }, `${why} keeps its meaning`);
	for (const cause of [null, "unmetered-child", "children-hook"]) assert.deepEqual(residentExitFields({ code: 2, reason: COST_CAP }, { stopCause: cause }), { code: 2, reason: COST_CAP }, `${cause}: no room was spent`);
	assert.deepEqual(residentExitFields({ code: 2, reason: MODEL_NOT_ALLOWED, tokens: {} }), { code: EXIT_POLICY, reason: RESIDENT_MODEL_UNLISTED, tokens: {} });
	assert.deepEqual(residentExitFields({ code: 2, reason: "turn_budget", turns: 4 }), { code: EXIT_INFRA, reason: RESIDENT_TURNS_SPENT, turns: 4 }, "a restart, never an exit-2 stop");
	for (const fields of [{ code: 143, reason: "terminated" }, { code: 0, reason: "command-completed" }, { code: 2, reason: "command-unregistered" }, { code: 0, reason: "resident-segment-backstop" }, { code: 2, reason: "token_budget" }]) {
		assert.equal(residentExitFields(fields), fields, fields.reason);
	}
	assert.deepEqual([RESIDENT_HOLD_SPENT, RESIDENT_MODEL_UNLISTED, RESIDENT_TURNS_SPENT], ["resident-hold-spent", "resident-model-unlisted", "resident-turns-spent"]);
});

test("the exit writer shapes every line before it reads the code, and exits with the shaped line's code", () => {
	const out = [];
	const exits = [];
	const writer = createExitWriter({ key: null, jobId: "pi-resident-triage", write: (line) => out.push(line), exit: (code) => exits.push(code), shape: (fields) => residentExitFields(fields), resources: () => null });
	assert.equal(writer.exitCode(), 1, "no line yet");
	writer.writeExit({ code: 2, reason: "turn_budget" });
	assert.deepEqual(JSON.parse(out[0]), { event: "exit", jobId: "pi-resident-triage", code: 1, reason: RESIDENT_TURNS_SPENT });
	assert.equal(writer.exitCode(), 1);
	writer.terminate({});
	assert.deepEqual([out.length, exits], [1, [1]], "a SIGTERM after it writes nothing and exits with the line's code");
	const plain = [];
	createExitWriter({ key: null, jobId: "j", write: (line) => plain.push(line), exit: () => {}, resources: () => null }).writeExit({ code: 2, reason: "turn_budget" });
	assert.deepEqual(JSON.parse(plain[0]).reason, "turn_budget", "a job's writer shapes nothing");
});

// ── The model list of a resident that lists none ──────────────────────────────────────────────────────────

test("a resident with no PI_ALLOWED_MODELS is held to no model at all; with one, to it; a job with none stays unrestricted", () => {
	const base = { PI_MAX_TURNS: "3", PI_COMMAND: "serve", PI_MAX_COST_MICROS: "0" };
	assert.equal(parseRunnerEnv(base, { resident: true }).allowedModels, NO_MODELS);
	assert.deepEqual(parseRunnerEnv({ ...base, PI_ALLOWED_MODELS: "openrouter/nace-ai/drex-max-v2" }, { resident: true }).allowedModels, [{ provider: "openrouter", model: "nace-ai/drex-max-v2" }]);
	assert.equal(parseRunnerEnv({ ...base, PI_PROVIDER: "local", PI_MODEL: "flat" }).allowedModels, null);
	assert.throws(() => parseRunnerEnv({ ...base, PI_ALLOWED_MODELS: "" }, { resident: true }), /invalid PI_ALLOWED_MODELS/, "the worker never writes an empty list");
	assert.throws(() => createModelGuard({ allowedModels: [] }), /invalid PI_ALLOWED_MODELS/, "only the one empty list is taken");
	assert.throws(() => createUsageMeter({ allowedModels: [] }), /invalid PI_ALLOWED_MODELS/);
});

test("with no model listed, every one of the five runtime methods is refused before it reaches a provider", async () => {
	const calls = [];
	class FakeRuntime {
		streamSimple(model) {
			calls.push(`streamSimple:${model.id}`);
			return new FakeStream();
		}
		stream(model) {
			calls.push(`stream:${model.id}`);
			return new FakeStream();
		}
		streamDeferred(model) {
			calls.push(`streamDeferred:${model.id}`);
			return new FakeStream();
		}
		async classify(model) {
			calls.push(`classify:${model.id}`);
			return { answers: {}, usage: { cost: { total: 0 } } };
		}
		async generateImages(model) {
			calls.push(`generateImages:${model.id}`);
			return { output: [], usage: { cost: { total: 0 } } };
		}
	}
	const zeroRated = { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
	for (const method of ["streamSimple", "stream", "streamDeferred", "classify", "generateImages"]) {
		const stops = [];
		const meter = createUsageMeter({ maxCostMicros: 0, allowedModels: NO_MODELS, onStop: (reason) => stops.push(reason) });
		const guard = createPolicyGuard({ maxCostMicros: 0, allowedModels: NO_MODELS, log: () => {}, env: {} });
		const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop: makeHardStopStream({ createStream: () => new FakeStream() }), guard });
		try {
			const runtime = new FakeRuntime();
			const refused = method === "classify" || method === "generateImages" ? await runtime[method](zeroRated, {}, {}) : await runtime[method](zeroRated, {}, {}).result?.();
			if (refused) assert.equal(refused.errorMessage, "pi-dispatch: model not allowed", method);
			assert.deepEqual([calls, stops, guard.snapshot().modelRefused], [[], [MODEL_NOT_ALLOWED], 1], `${method}: a zero-rated model, which a cap of 0 would admit, is refused by the list`);
		} finally {
			layer.restore();
		}
	}
});

test("hideSessionModelChoice hides every model from the one choice and gives the runtime back as it was", () => {
	class Runtime {
		getAvailableSnapshot() {
			return ["a", "b"];
		}
	}
	const runtime = new Runtime();
	const restore = hideSessionModelChoice(runtime);
	assert.deepEqual(runtime.getAvailableSnapshot(), []);
	restore();
	assert.deepEqual([runtime.getAvailableSnapshot(), Object.hasOwn(runtime, "getAvailableSnapshot")], [["a", "b"], false]);
	const own = { getAvailableSnapshot: () => ["own"] };
	hideSessionModelChoice(own)();
	assert.deepEqual(own.getAvailableSnapshot(), ["own"], "an own method is put back");
	assert.throws(() => hideSessionModelChoice({}), TypeError);
});

// ── A writer's token, withdrawn ───────────────────────────────────────────────────────────────────────────

test("a resident's drop whose forge is null at a higher seq takes GH_TOKEN and GITHUB_TOKEN out; a job's leaves them", () => {
	const dir = tempDir("resident-spend-drop-");
	const write = (fields) => writeFileSync(join(dir, CREDENTIAL_FILE), JSON.stringify({ v: 1, subscriptions: [], ...fields }));
	const timers = { setInterval: () => null, clearInterval: () => {} };
	const env = { GH_TOKEN: "ghs_first_token_1", GITHUB_TOKEN: "ghs_first_token_1", OTHER: "kept" };
	const jobEnv = { ...env };
	const lines = [];
	const resident = createCredentialRefresher({ read: () => readCredentialDrop(dir), env, log: (event, fields) => lines.push({ event, ...fields }), timers, withdraw: true });
	const job = createCredentialRefresher({ read: () => readCredentialDrop(dir), env: jobEnv, timers });
	write({ seq: 1, forge: { token: "ghs_renewed_token_2" } });
	resident.start();
	job.start();
	assert.deepEqual([env.GH_TOKEN, env.GITHUB_TOKEN], ["ghs_renewed_token_2", "ghs_renewed_token_2"]);
	write({ seq: 2, forge: null });
	assert.equal(resident.apply(), true);
	assert.equal(job.apply(), true);
	assert.deepEqual(env, { OTHER: "kept" }, "withdrawn: no tool started from now on gets a token");
	assert.deepEqual([jobEnv.GH_TOKEN, jobEnv.GITHUB_TOKEN], ["ghs_renewed_token_2", "ghs_renewed_token_2"], "a job's drop with no forge token renews nothing and takes nothing");
	assert.deepEqual(lines.find((line) => line.event === "credential_withdrawn"), { event: "credential_withdrawn", seq: 2, names: ["GH_TOKEN", "GITHUB_TOKEN"] });
	assert.ok(!JSON.stringify(lines).includes("ghs_"), "names only, never a value");
	write({ seq: 2, forge: null });
	assert.equal(resident.apply(), false, "the same seq again changes nothing");
});

// ── A classifier's bound, and where a resident's models come from ───────────────────────────────────────────

test("drex max as pinned in pi's catalog (drex-max-v2 since pi 1.11.0: a classifier on typesafe-system-one, output rate 0) is bounded on its input alone", () => {
	assert.deepEqual([DREX_MAX.api, DREX_MAX.provider, DREX_MAX.id, DREX_MAX.cost.output], ["typesafe-system-one", "openrouter", "nace-ai/drex-max-v2", 0], "the pinned entry (generated from the catalog, held to it by the worker's pi-derived test)");
	const context = { state: { text: "x".repeat(1000) }, questions: { ok: { type: "bool", instructions: "Is it positive?", criteria: { true: "yes", false: "no" } } } };
	const bytes = Buffer.byteLength(JSON.stringify(context));
	// The dearest input-side rate (input and cacheRead are both $0.06 per million, 0.06 micro-dollars a token) on the
	// context's bytes plus the 8192-token overhead, rounded up; no output term at all.
	assert.equal(callCostBound("classify", DREX_MAX, context, {}, {}), Math.ceil((bytes + 8192) * 0.06));
	assert.equal(callCostBound("classify", { ...DREX_MAX, cost: { ...DREX_MAX.cost, output: 0.1 } }, context, {}, {}), Infinity, "a classifier with any output rate has no bound pi exposes");
});

test("run-job.mjs holds a resident's models.json, wherever it is read from, outside the resident's own mounts, before the runtime reads it", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const chosen = src.indexOf("const modelsPath = existsSync(GLOBAL_MODELS) ? GLOBAL_MODELS : `${agentDir}/models.json`;");
	const checked = src.indexOf("if (resident) assertOutsideResidentMounts([modelsPath]);");
	const read = src.indexOf("const modelRuntime = await createJobModelRuntime(");
	assert.ok(chosen > 0 && checked > chosen && read > checked, "chosen, then checked, then read");
});

test("run-job.mjs hands a resident's credential refresher the withdrawal, and only a resident's", () => {
	// The drop is mounted at /run/pi-dispatch/credentials, which no harness outside a container can mount, so the wiring
	// is read here; what the refresher does with it is the withdrawal test above.
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const at = src.indexOf("? createCredentialRefresher({");
	assert.ok(at > 0 && src.indexOf("withdraw: resident !== null,", at) > at && src.indexOf("withdraw: resident !== null,", at) < src.indexOf("credentialRefresher?.start();"), "beside the refresher's own options");
});

test("a subscription session's allowance reached is its day hold spent (issue #1218): the segment ends as resident-hold-spent, as a paid one's cap does", async () => {
	const { residentExitFields, RESIDENT_HOLD_SPENT } = await import("../src/resident.mjs");
	const { EXIT_POLICY, SUBSCRIPTION_ALLOWANCE } = await import("../src/outcome.mjs");
	assert.deepEqual(residentExitFields({ code: 3, reason: SUBSCRIPTION_ALLOWANCE, message: "allowance" }), { code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT, message: "allowance" });
});
