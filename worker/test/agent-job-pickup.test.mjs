import assert from "node:assert/strict";
import { test } from "node:test";
import { DelayedError } from "bullmq";
import { agentBinding } from "../src/agents.mjs";
import { markModelCooldown, modelAttemptKey, modelCooldownKey } from "../src/model-failover.mjs";
import { buildRecord, planUsedWith } from "../src/run-history.mjs";
import { deployment } from "./helpers/agent-deployment.mjs";

const NOW = 1_800_000_000_000, HOUR = 3_600_000, NEON = "google-ai-ultra/gemini-4-neon", SONNET = "anthropic/claude-sonnet-5-5", CHOICE = { "google-ai-ultra": "antigravity" };
const YES = { ok: true, managed: [], rootManaged: true, agent: "antigravity", binding: agentBinding("antigravity") };
const no = (more) => ({ ok: false, managed: true, agent: "antigravity", ...more });
const list = (...refs) => { const [first, ...rest] = refs; return { provider: first.split("/")[0], model: first.split("/")[1], ...(rest.length > 0 ? { fallbackModels: rest } : {}), models: refs }; };

const STARTS = { ok: true, managed: [], snapshots: [] };
/** pi's logins: a plan for each of these providers, and a key for every other one. */
const plans = (...providers) => ({
	check: async (job) => (providers.includes(job.provider) ? { ok: true, managed: [{ provider: job.provider }], rootManaged: true, binding: "b".repeat(64) } : { ok: true, managed: [], rootManaged: false }),
	inspectPolicy: async ({ models }) => ({ ok: true, managed: true, classes: Object.fromEntries(models.map((ref) => [ref, providers.includes(ref.split("/")[0]) ? "subscription" : "api"])), bindings: Object.fromEntries(models.map((ref) => [ref, providers.includes(ref.split("/")[0]) ? "b".repeat(64) : null])) }), prepare: async () => STARTS, observe: async () => ({ confirmed: false }), settleTrial: async () => {}, releaseUnstartedTrial: async () => {},
});

/** The real pickup, with a stand-in for the agent's own door (`agent-runtime.mjs`) and for the container. */
function pickup({ run = list(NEON), check = () => YES, prepare = () => STARTS, result = { code: 0, aborted: false }, modelAgents = CHOICE, deps = {}, ...more } = {}) {
	const calls = [], starts = [], written = [];
	const agentRuntime = {
		check: async (job) => { calls.push(`check ${job.model}`); return check(job); },
		prepare: async (job, { attemptId }) => { calls.push(`prepare ${attemptId}`); return prepare(job); },
		release: (id) => calls.push(`release ${id}`), startOf: () => ({ agent: "antigravity", image: "trial:1", signIn: "S" }),
		refused: () => calls.push("refused"), renewed: (_id, signIn) => calls.push(`renewed ${signIn}`), used: async () => { calls.push("used"); return [{ window: "five-hour", used: 3, after: 40 }]; },
	};
	// No limit in dollars: that is one of the things Antigravity can't keep to (the test below that names it).
	const d = deployment({ modelAgents, run: { maxCostUsd: "none", ...run }, ...more, deps: { agentRuntime, runContainer: async (ctx) => { starts.push(ctx); return typeof result === "function" ? result(ctx) : result; }, ...deps } });
	const go = (id, data = {}, extra = {}) => d.go(id, data, { updateData: async (next) => void written.push(next), ...extra });
	return { ...d, go, calls, starts, written, agentRuntime };
}
const work = (d) => d.starts.map(({ job }) => `${job.provider}/${job.model} ${job.agent ?? "pi"}`);

test("a job whose model a person gave to another agent runs with it: asked at that agent's own door, marked before it works, and given back at its end (issue #1843)", async () => {
	const d = pickup();
	await d.go("j1");
	assert.deepEqual(work(d), [`${NEON} antigravity`]);
	const [{ agentStart }] = d.starts;
	assert.deepEqual([agentStart.agent, agentStart.image, agentStart.signIn, agentStart.talk], ["antigravity", "trial:1", "S", null]);
	agentStart.onSignIn("NEXT");
	assert.equal(d.calls.at(-1), "renewed NEXT");
	assert.deepEqual(d.written.map(({ agent, dataVersion, v }) => [agent, dataVersion ?? v]).length, 1);
	assert.equal(d.written[0].agent, "antigravity");
	const [prepared] = d.calls.filter((one) => one.startsWith("prepare ")), id = prepared.slice("prepare ".length);
	assert.deepEqual(d.calls.slice(d.calls.indexOf(prepared)).slice(0, 3), [prepared, "used", `release ${id}`]);
	assert.deepEqual([d.records.at(-1).agent, d.records.at(-1).result.planUsed], ["antigravity", [{ window: "five-hour", used: 3, after: 40 }]]);
});

test("its door refuses or lets it wait before anything is spent, by name", async () => {
	for (const reason of ["agent-signed-out", "agent-trial-failed", "agent-venue-unsupported", "agent-address-blocked"]) {
		const d = pickup({ check: () => no({ reason }) }), got = await d.go("j1");
		assert.deepEqual([got.reason ?? d.records.at(-1)?.reason, d.starts.length, d.written.length], [reason, 0, 0]);
	}
	for (const at of ["check", "prepare"]) for (const wait of ["agent-limit", "agent-busy", "agent-trial"]) {
		const moved = [], d = pickup({ [at]: () => no({ wait, until: NOW + 60_000, resetAt: wait === "agent-limit" ? NOW + 3 * HOUR : null }) });
		await assert.rejects(d.go("j1", {}, { moveToDelayed: async (until) => void moved.push(until) }), DelayedError, `${at} ${wait}`);
		assert.deepEqual([moved, d.starts.length, d.written.length], [[NOW + 60_000], 0, 0], `${at} ${wait}`);
		assert.equal(d.calls.some((one) => one.startsWith("release")), false, "what it never held it does not give back");
	}
});

test("pi never takes such a job over, and a list a person made goes on with its next model, with pi", async () => {
	const full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	const alone = pickup({ check: full });
	await assert.rejects(alone.go("j1"), DelayedError);
	assert.deepEqual(work(alone), []);
	const keyed = pickup({ run: list(NEON, SONNET), check: full, deps: { subscriptionRuntime: plans() } });
	await assert.rejects(keyed.go("j1"), DelayedError);
	assert.deepEqual(work(keyed), [], "and never with a key, where the list began on a plan");
	const d = pickup({ run: list(NEON, SONNET), check: full, deps: { subscriptionRuntime: plans("anthropic") } });
	await d.go("j1");
	assert.deepEqual(work(d), [`${SONNET} pi`]);
	assert.deepEqual([d.written.length, "agentStart" in d.starts[0]], [0, false]);
});

test("what its automation needs and that agent can't do ends the job by name, before its door is asked to start it", async () => {
	const d = pickup({ run: { ...list(NEON), maxCostUsd: "2" } }), got = await d.go("j1");
	assert.deepEqual([got.reason, got.lacksGuarantees, d.starts.length, d.calls.filter((one) => one.startsWith("prepare"))], ["agent-guarantee-missing", ["costCapPerCall", "childMetering"], 0, []]);
	const next = pickup({ run: { ...list(NEON, SONNET), maxCostUsd: "2" }, deps: { subscriptionRuntime: plans("anthropic") } });
	await next.go("j1");
	assert.deepEqual(work(next), [`${SONNET} pi`], "a list goes on with its next model, as it does where a model can't run");
	const [ref, agents] = [NEON, { antigravity: 35, pi: 10 }], made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	for (let i = 0; i < 8; i++) {
		const d = pickup({ run: { modelSelection: { strategy: "random", pool: "strong" }, maxCostUsd: "2" }, modelPools: { default: { strong: { candidates: [ref], agents: { [ref]: agents } } } }, modelAgents: null, deps: { subscriptionRuntime: plans("google-ai-ultra") } });
		await d.go("j1", made);
		assert.deepEqual(work(d), [`${NEON} pi`], "and a pool with pi's line");
	}
});

test("a pool draws the agent with its model, and one without room leaves its line to the others", async () => {
	const pool = { run: { modelSelection: { strategy: "random", pool: "strong" } }, modelPools: { default: { strong: { candidates: [NEON], agents: { [NEON]: { antigravity: 35, pi: 10 } } } } }, modelAgents: null, deps: { subscriptionRuntime: plans("google-ai-ultra") } };
	const made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	const seen = new Set();
	for (let i = 0; i < 60 && seen.size < 2; i++) { const d = pickup(pool); await d.go("j1", made); seen.add(work(d)[0]); }
	assert.deepEqual([...seen].sort(), [`${NEON} antigravity`, `${NEON} pi`]);
	for (let i = 0; i < 8; i++) {
		const d = pickup({ ...pool, check: full });
		await d.go("j1", made);
		assert.deepEqual(work(d), [`${NEON} pi`], "pi has a share of its own there, which a person gave it");
	}
	const alone = pickup({ ...pool, check: full, modelPools: { default: { strong: { candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } } } } });
	await assert.rejects(alone.go("j1", made), DelayedError);
	assert.deepEqual(work(alone), [], "and where it has none, the job waits for the other agent's plan");
});

test("work goes on with the agent that began it: after an answer, an approval or a second try, whatever is chosen since", async () => {
	const back = pickup({ modelAgents: null });
	await back.go("j1", { agent: "antigravity" }, { attemptsMade: 1 });
	assert.deepEqual([work(back), back.written.length], [[`${NEON} antigravity`], 0], "it is marked already");
	const pis = pickup({ processor: { talkAgent: () => "pi" }, deps: { subscriptionRuntime: plans("google-ai-ultra") } });
	await pis.go("j1");
	assert.deepEqual(work(pis), [`${NEON} pi`], "a talk with pi goes on with pi");
	const its = pickup({ modelAgents: null, processor: { talkAgent: () => "antigravity" } });
	await its.go("j1");
	assert.deepEqual(work(its), [`${NEON} antigravity`], "and one with Antigravity with that one");
});

test("what a plan was to pay for stays on a plan where Antigravity has no room as the job begins, and never goes to a key (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	const pool = (...candidates) => ({ run: { modelSelection: { strategy: "random", pool: "strong" } }, modelPools: { default: { strong: { candidates } } }, deps: { subscriptionRuntime: plans("anthropic", "google-ai-ultra"), randomInt: (n) => n - 1 } });
	const begun = async (more, room) => {
		let later = false;
		const d = pickup({ ...more, check: () => (later && room ? full() : YES), prepare: full });
		await assert.rejects(d.go("j1", made), DelayedError);
		later = true;
		return d;
	};
	assert.deepEqual(work(await begun(pool(NEON, KEY), false)), []);
	const d = await begun(pool(NEON, KEY), true);
	for (let i = 0; i < 3; i++) await assert.rejects(d.go("j1", made), DelayedError);
	assert.deepEqual(work(d), [], "it waits for that plan");
	const two = await begun(pool(NEON, KEY, SONNET), true);
	await two.go("j1", made);
	assert.deepEqual(work(two), [`${SONNET} pi`], "and goes on with another plan where there is one");
});

test("who runs a model may change under a job in line, and that alone moves no work of a plan to a key (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	for (const own of [false, true]) for (const split of own ? [false] : [false, true]) for (const [from, to, piFull, agentFull] of [["antigravity", "pi", true, false], ["antigravity", "pi", false, false], ["pi", "antigravity", false, false], ["pi", "antigravity", false, true]]) for (const last of [false, true]) {
		const what = `${own ? "its own pool" : split ? "split in a shared pool" : "a shared pool"}, ${from} to ${to}, pi ${piFull ? "full" : "open"}, Antigravity ${agentFull ? "full" : "open"}`;
		let later = false;
		const google = plans("google-ai-ultra"), waits = { ok: false, managed: [{ provider: "google-ai-ultra" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + HOUR, bindingValid: true }, binding: "b".repeat(64) };
		const logins = { ...google, check: async (job) => (later && piFull && job.provider === "google-ai-ultra" ? waits : google.check(job)), prepare: async (job) => (later || job.provider === "openai" ? STARTS : { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000, resetAt: NOW + HOUR, connection: "ultra" }) };
		const pool = (agent) => ({ default: { strong: { candidates: [NEON, KEY], ...(split ? { agents: { [NEON]: { [agent]: 1 } } } : {}) } } }), choice = (agent) => (split || agent === "pi" ? null : CHOICE);
		const d = pickup({ run: own ? { modelSelection: { strategy: "random", candidates: [NEON, KEY] }, models: [NEON, KEY] } : { modelSelection: { strategy: "random", pool: "strong" } }, ...(own ? {} : { modelPools: pool(from) }), modelAgents: choice(from), check: () => (later && agentFull ? full() : YES), prepare: () => (later ? STARTS : full()), deps: { subscriptionRuntime: logins, randomInt: (n) => ((later ? last : !split) ? n - 1 : 0) } });
		// It is drawn for the plan, which is full as it begins. Then a person changes who runs that model.
		await assert.rejects(d.go("j1", made), DelayedError, what);
		later = true;
		d.write(choice(to), {}, own ? undefined : pool(to));
		const waiting = to === "pi" ? piFull : agentFull;
		for (let i = 0; i < 2 && d.starts.length === 0; i++) await d.go("j1", made).catch((error) => assert.ok(error instanceof DelayedError, `${what}: ${error.stack}`));
		assert.deepEqual(work(d), waiting ? [] : [`${NEON} ${to}`], what);
	}
});

test("nor where its shares change along, with weights or without, in a pool where the key has a share of its own (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	const went = new Set();
	for (const from of [null, { pi: 3 }]) for (const to of [{ antigravity: 3 }, { antigravity: 1 }, { pi: 3, antigravity: 1 }, null]) for (const pick of [0, 1, 2, 3]) {
		let later = false;
		const google = plans("google-ai-ultra"), exhausted = { ok: false, managed: [{ provider: "google-ai-ultra" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + HOUR, bindingValid: true }, binding: "b".repeat(64) };
		const logins = { ...google, check: async (job) => (later && job.provider === "google-ai-ultra" ? exhausted : google.check(job)), prepare: async (job) => (later || job.provider === "openai" ? STARTS : { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000, resetAt: NOW + HOUR, connection: "ultra" }) };
		// `null`: only the key's own weight is another, which is a choice about the key itself.
		const pool = (agents, key = 1) => ({ default: { strong: { candidates: [NEON, KEY], ...(agents === null ? { weights: { [NEON]: 3, [KEY]: key } } : { agents: { [NEON]: agents } }) } } });
		const d = pickup({ run: { modelSelection: { strategy: "random", pool: "strong" } }, modelPools: pool(to === null ? null : from), modelAgents: null, check: full, prepare: full, deps: { subscriptionRuntime: logins, randomInt: (n) => (later ? Math.min(pick, n - 1) : 0) } });
		await assert.rejects(d.go("j1", made), DelayedError, JSON.stringify(to));
		later = true;
		d.write(null, {}, pool(to, to === null ? 2 : 1));
		for (let i = 0; i < 3 && d.starts.length === 0; i++) await d.go("j1", made).catch((error) => assert.ok(error instanceof DelayedError, error.stack));
		if (to === null) went.add(work(d).join()); else assert.deepEqual(work(d), [], `${JSON.stringify(from)} to ${JSON.stringify(to)}, ${pick}`);
	}
	assert.ok(went.has(`${KEY} pi`), "a person who gives the key another share is followed, as before");
});

test("a talk with pi waits for no login that a person has to sign in to again where a key of its pool can go on with it (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, talk = { processor: { talkAgent: () => "pi" } };
	const go = async (candidates, out, wait = "login-signed-out") => {
		const on = plans("google-ai-ultra", "anthropic"), away = { ok: false, managed: [{ provider: "x" }], rootManaged: true, wait, until: NOW + 60_000, binding: "b".repeat(64), ...(wait === "subscription-quota" ? { status: { state: "exhausted", until: NOW + HOUR, bindingValid: true } } : {}) };
		const d = pickup({ run: { modelSelection: { strategy: "random", pool: "strong" } }, modelPools: { default: { strong: { candidates } } }, ...talk, deps: { subscriptionRuntime: { ...on, check: async (job) => (out.includes(job.provider) ? away : on.check(job)) } } });
		await d.go("j1", made).catch((error) => assert.ok(error instanceof DelayedError, error.stack));
		return work(d);
	};
	for (let i = 0; i < 6; i++) {
		assert.deepEqual(await go([NEON, KEY], ["google-ai-ultra"]), [`${KEY} pi`]);
		assert.deepEqual(await go([NEON, SONNET, KEY], ["google-ai-ultra"]), [`${SONNET} pi`]);
		assert.deepEqual(await go([NEON, SONNET, KEY], ["anthropic"]), [`${NEON} pi`], "first pi's own part of the given model");
		assert.deepEqual(await go([NEON, SONNET, KEY], ["anthropic", "google-ai-ultra"]), [`${KEY} pi`]);
		assert.deepEqual(await go([NEON, SONNET], ["anthropic", "google-ai-ultra"]), [], "with no key it waits for the sign-in");
		assert.deepEqual(await go([NEON, KEY], ["google-ai-ultra"], "subscription-quota"), [], "a plan that is only full is waited for");
	}
});

test("a talk with pi goes on with pi's plan too where its pool gives that model to Antigravity alone, and never with a key while that plan is only full (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, alone = { agents: { [NEON]: { antigravity: 2 } } };
	const pool = (candidates, more = {}) => ({ default: { strong: { candidates, ...more } } }), run = { modelSelection: { strategy: "random", pool: "strong" } }, talk = { processor: { talkAgent: () => "pi" } };
	const world = (candidates, from, ...on) => {
		const first = plans(...on), none = plans(), w = { state: "open" }, logins = new Proxy(first, { get: (_t, name) => (w.gone ? none : first)[name] }), out = { full: { wait: "subscription-quota", status: { state: "exhausted", until: NOW + HOUR, bindingValid: true } }, out: { wait: "login-signed-out", until: NOW + 60_000 } };
		w.d = pickup({ run, modelPools: pool(candidates, from), modelAgents: null, ...talk, deps: { subscriptionRuntime: { ...Object.fromEntries(Object.keys(first).map((name) => [name, (...args) => logins[name](...args)])), check: async (job) => (job.provider === "google-ai-ultra" && out[w.state] ? { ok: false, managed: [{ provider: "google-ai-ultra" }], rootManaged: true, binding: "b".repeat(64), ...out[w.state] } : logins.check(job)), prepare: async (job) => (w.begins === false && job.provider === "google-ai-ultra" ? { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000, resetAt: NOW + HOUR, connection: "ultra" } : STARTS) } } });
		w.go = async () => { const r = await w.d.go("j1", made).catch((error) => (assert.ok(error instanceof DelayedError, error.stack), { waits: true })); return r.waits ? "waits" : r.reason ?? work(w.d).at(-1); };
		return w;
	};
	for (let i = 0; i < 8; i++) for (const candidates of [[NEON, KEY], [NEON]]) {
		const key = candidates.length > 1, w = world(candidates, alone, "google-ai-ultra");
		assert.equal(await w.go(), `${NEON} pi`);
		const full = world(candidates, alone, "google-ai-ultra");
		full.state = "full";
		assert.equal(await full.go(), "waits");
		full.state = "open";
		assert.equal(await full.go(), `${NEON} pi`);
		const out = world(candidates, alone, "google-ai-ultra");
		out.state = "out";
		assert.equal(await out.go(), key ? `${KEY} pi` : "waits");
		// It was drawn for pi's plan, which is full as it begins. Then the pool gives that model to Antigravity alone.
		let moved;
		do { moved = world(candidates, {}, "google-ai-ultra"); moved.begins = false; } while ((await moved.go()) !== "waits");
		moved.d.write(null, {}, pool(candidates, alone));
		for (const state of ["full", "out"]) { moved.state = state; assert.equal(await moved.go(), "waits", `${state}: what a plan was to pay for waits for it`); }
		Object.assign(moved, { state: "open", begins: true });
		assert.equal(await moved.go(), `${NEON} pi`);
		// And where pi has no plan any more it follows the pool, as a new one does.
		assert.equal(await world(candidates, alone).go(), key ? `${KEY} pi` : `${NEON} pi`);
		let gone;
		do { gone = world(candidates, {}, "google-ai-ultra"); gone.begins = false; } while ((await gone.go()) !== "waits");
		gone.d.write(null, {}, pool(candidates, alone));
		Object.assign(gone, { gone: true, begins: true });
		assert.equal(await gone.go(), key ? `${KEY} pi` : `${NEON} pi`);
	}
});

test("where no plan pays for any model of its pool since, a job in line follows the choice as every new one does (issue #1843)", async () => {
	let later = false;
	const d = pickup({ run: { modelSelection: { strategy: "random", candidates: [NEON] }, models: [NEON] }, prepare: () => (later ? STARTS : no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR })), deps: { subscriptionRuntime: plans() } }), made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	await assert.rejects(d.go("j1", made), DelayedError);
	later = true;
	d.write(null);
	await d.go("j1", made);
	assert.deepEqual(work(d), [`${NEON} pi`]);
});

test("a talk with pi goes on with pi, in a list and in a pool, also where its first model is Antigravity's since (issue #1843)", async () => {
	const talk = { processor: { talkAgent: () => "pi" } }, made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, KEY = "openai/gpt-5";
	const lists = async (refs, ...on) => { const d = pickup({ run: list(...refs), ...talk, deps: { subscriptionRuntime: plans(...on) } }); await d.go("j1").catch(() => {}); return work(d); };
	assert.deepEqual(await lists([NEON, SONNET], "google-ai-ultra", "anthropic"), [`${SONNET} pi`], "the next model that a plan pays for");
	assert.deepEqual(await lists([NEON, SONNET, KEY], "google-ai-ultra", "anthropic"), [`${SONNET} pi`]);
	assert.deepEqual(await lists([NEON, KEY], "google-ai-ultra"), [`${NEON} pi`], "where none does, its first stays with pi");
	const said = { before: async () => ({ ok: true }), finish: async () => {}, after: async () => ({}), afterRun: async () => ({}) };
	const approved = pickup({ run: list(NEON, SONNET), deps: { subscriptionRuntime: plans("google-ai-ultra", "anthropic"), approvalRuntime: said } });
	await approved.go("j1", { approvalRequestId: "r1" });
	assert.deepEqual([work(approved), approved.calls], [[`${SONNET} pi`], []], "after an approval too");
	const pools = async (...candidates) => { const d = pickup({ run: { modelSelection: { strategy: "random", pool: "strong" } }, modelPools: { default: { strong: { candidates } } }, ...talk, deps: { subscriptionRuntime: plans("google-ai-ultra", "anthropic") } }); await d.go("j1", made); return work(d); };
	assert.deepEqual(await pools(NEON), [`${NEON} pi`]);
	for (let i = 0; i < 8; i++) assert.deepEqual(await pools(NEON, SONNET), [`${SONNET} pi`]);
	for (let i = 0; i < 12; i++) assert.deepEqual([await pools(NEON, KEY), await pools(NEON, SONNET, KEY)], [[`${NEON} pi`], [`${SONNET} pi`]], "and no key comes in its place");
});

test("what Google told pi says nothing of Antigravity's own limits (issue #1843)", async () => {
	const KEY = "openai/gpt-5", made = { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	for (const on of [[], ["google-ai-ultra", "anthropic"]]) for (const run of [list(NEON), list(NEON, SONNET), { modelSelection: { strategy: "random", candidates: [NEON] }, models: [NEON] }]) {
		const d = pickup({ run, deps: { subscriptionRuntime: plans(...on) } });
		await markModelCooldown(d.redis, NEON, { kind: "quota-exhausted" }, { now: () => NOW });
		await d.go("j1", made);
		assert.deepEqual(work(d), [`${NEON} antigravity`], JSON.stringify(run));
	}
	const two = pickup({ run: { modelSelection: { strategy: "random", candidates: [NEON, KEY] }, models: [NEON, KEY] }, modelAgents: null, deps: { subscriptionRuntime: plans("google-ai-ultra") } });
	await markModelCooldown(two.redis, NEON, { kind: "quota-exhausted" }, { now: () => NOW });
	await two.go("j1", made);
	assert.deepEqual(work(two), [`${KEY} pi`], "pi is held by it as it always was");
});

test("a list whose plan was full before anything was done takes its turn again once that plan has room, where no other model may take over (issue #1843)", async () => {
	const KEY = "openai/gpt-5", full = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted" } };
	for (const [modelAgents, on, refs, next] of [[CHOICE, [], [NEON, KEY], `${NEON} antigravity`], [CHOICE, ["anthropic"], [NEON, SONNET], `${SONNET} pi`], [null, ["google-ai-ultra"], [NEON, KEY], `${NEON} pi`]]) {
		let result = full;
		const d = pickup({ run: list(...refs), modelAgents, result: () => result, deps: { subscriptionRuntime: { ...plans(...on), observe: async () => ({ quotaExhausted: true }) } } });
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
		result = { code: 0, aborted: false };
		for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual(work(d).slice(1), [next], `${refs} ${JSON.stringify(modelAgents)}`);
	}
	// A cooldown that outlasts the plan's own limit is waited for, and its turn comes then. Nor does it wait for the next model's plan, which may be full for days.
	for (const [modelAgents, refs] of [[null, [NEON, KEY]], [null, [NEON, SONNET]], [CHOICE, [NEON, SONNET]]]) {
		let result = full;
		const on = plans("google-ai-ultra", "anthropic"), busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 90 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
		const d = pickup({ run: list(...refs), modelAgents, result: () => result, deps: { subscriptionRuntime: { ...on, observe: async () => ({ quotaExhausted: true }), check: async (job) => (job.provider === "anthropic" ? busy : on.check(job)) } } });
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
		result = { code: 0, aborted: false };
		for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		if (modelAgents === null) {
			await markModelCooldown(d.redis, NEON, { kind: "quota-exhausted" }, { now: () => NOW });
			await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError, `${refs}`);
			for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		}
		await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual(work(d).slice(1), [`${NEON} ${modelAgents === null ? "pi" : "antigravity"}`], `${refs}`);
	}
	// Where the next model can go within the hour it is waited for: Google may refuse the job again though its numbers say that there is room.
	for (const [hours, waits] of [[0.9, true], [2, false], [null, false]]) {
		let result = full, now = NOW;
		const on = plans("anthropic"), busy = () => ({ ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, binding: "b".repeat(64), ...(hours === null ? { wait: "login-signed-out", until: NOW + 60_000 } : { wait: "subscription-quota", status: { state: "exhausted", until: NOW + hours * HOUR, bindingValid: true } }) });
		const d = pickup({ run: list(NEON, SONNET), modelAgents: CHOICE, result: () => result, deps: { subscriptionRuntime: { ...on, check: async (job) => (job.provider === "anthropic" && now === NOW ? busy() : on.check(job)) } } });
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
		result = { code: 0, aborted: false };
		for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		if (waits) { await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError); now += HOUR; }
		await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual(work(d).slice(1), [waits ? `${SONNET} pi` : `${NEON} antigravity`], `${hours}`);
	}
	// The next model is picked and turns out to be full as it is asked to start. It ran nothing, so the job is not held to it, and the first one goes on once its plan has room.
	for (const [modelAgents, next] of [[CHOICE, "google-ai-ultra"], [null, "google-ai-ultra"]]) {
		let result = full, room = false;
		const on = plans("google-ai-ultra", "anthropic"), busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 2 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
		const d = pickup({ run: list(SONNET, NEON), modelAgents, result: () => result, prepare: () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + 50 * HOUR }), check: () => (room ? no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + 50 * HOUR }) : YES), deps: { subscriptionRuntime: { ...on, observe: async () => ({ quotaExhausted: true }),
			check: async (job) => (job.provider === "anthropic" && result !== full && !room ? busy : job.provider === next && room ? { ...busy, status: { ...busy.status, until: NOW + 50 * HOUR } } : on.check(job)),
			prepare: async (job) => (job.provider === next ? { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000, resetAt: NOW + 50 * HOUR, connection: "ultra" } : STARTS) } } });
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
		result = { code: 0, aborted: false };
		for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError);
		room = true;
		await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual(work(d), [`${SONNET} pi`, `${SONNET} pi`], JSON.stringify(modelAgents));
	}
	// A key that is out of money has no day on which it has room again, so its list ends as it did.
	let result = full;
	const d = pickup({ run: list(KEY, "openai/gpt-5-mini"), modelAgents: null, result: () => result, deps: { subscriptionRuntime: plans() } });
	await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
	result = { code: 0, aborted: false };
	for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
	await d.redis.set(modelCooldownKey("openai/gpt-5-mini"), JSON.stringify({ kind: "quota-exhausted", until: NOW + HOUR }));
	await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError);
	d.redis.store.delete(modelCooldownKey("openai/gpt-5-mini"));
	await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
	assert.deepEqual(work(d), [`${KEY} pi`, "openai/gpt-5-mini pi"], "and its next model takes over, never itself");
	const alone = pickup({ run: list(KEY, NEON), modelAgents: CHOICE, check: () => no({ reason: "agent-signed-out" }), result: () => full, deps: { subscriptionRuntime: plans() } });
	await assert.rejects(alone.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
	for (const key of [...alone.redis.store.keys()].filter((key) => /cooldown/i.test(key))) alone.redis.store.delete(key);
	const ended = await alone.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
	assert.deepEqual([ended.reason, work(alone)], ["model-failover-no-candidate", [`${KEY} pi`]]);
});

test("a list that began on a plan goes on with no key where who runs or pays for its first model changed between two tries (issue #1869)", async () => {
	const KEY = "openai/gpt-5", failed = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false }, safe = { ...failed, toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted" } };
	const cold = (d) => { for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key); }, full = () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR });
	const busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 90 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
	// The list is Neon and then Claude. Antigravity is full, so its first try runs on Claude's plan. Then Neon is given back to pi, on a machine with only a key for Google.
	for (const [name, result, later, ends, next] of [
		["Claude's plan has room", failed, plans("anthropic"), null, [`${SONNET} pi`]],
		["Claude's plan is full", safe, { ...plans("anthropic"), check: async (job) => (job.provider === "anthropic" ? busy : plans().check(job)) }, "waits", []],
		["Claude did not answer", { ...safe, providerFailure: { kind: "overloaded" } }, plans("anthropic"), "auth-mixed-billing", []],
		["Claude is a key's too, and nobody knows what it did", failed, plans(), "auth-mixed-billing", []],
		["Claude is a key's too, and it did nothing", safe, plans(), "auth-mixed-billing", []],
	]) {
		let logins = plans("anthropic"), now = result;
		const d = pickup({ run: list(NEON, SONNET), check: full, result: () => now, deps: { subscriptionRuntime: { ...logins, observe: async () => ({ quotaExhausted: true }), check: (job) => logins.check(job) } } });
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" }, name);
		assert.deepEqual(work(d), [`${SONNET} pi`], name);
		now = { code: 0, aborted: false }; logins = later; cold(d); d.write(null);
		const again = d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		if (ends === "waits") await assert.rejects(again, DelayedError, name); else assert.equal((await again).reason ?? null, ends, name);
		assert.deepEqual(work(d).slice(1), next, name);
	}
	// A third try knows it too. It is written as the model is chosen, as its container starts and as that fails, since a worker can stop after each.
	let now = failed;
	const d = pickup({ run: list(NEON, SONNET, KEY), check: full, result: () => now, deps: { subscriptionRuntime: plans("anthropic") } }), written = [], { set } = d.redis;
	d.redis.set = function (key, value, ...more) { if (key === modelAttemptKey("github:j1")) written.push([JSON.parse(value).onPlan, JSON.parse(value).worked === true]); return set.call(this, key, value, ...more); };
	await assert.rejects(d.go("j1", {}, { opts: { attempts: 4 } }), { name: "InfraRetry" });
	d.write(null);
	now = safe;
	await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 4 } }), { name: "InfraRetry" });
	cold(d); now = { code: 0, aborted: false };
	await d.go("j1", {}, { attemptsMade: 2, opts: { attempts: 4 } });
	assert.deepEqual(work(d), Array(3).fill(`${SONNET} pi`));
	// And from the second try on, that an earlier one may have done some of the work.
	assert.deepEqual(written, [[true, false], ...Array(5).fill([true, true])]);
});

test("a job that goes on after an answer or an approval goes from a plan to no key either, where Antigravity has its first model (issue #1869)", async () => {
	const KEY = "openai/gpt-5", said = { before: async () => ({ ok: true }), finish: async () => {}, after: async () => ({}), afterRun: async () => ({}) };
	const safe = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted" } };
	const busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 90 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
	const plan = { ...plans("anthropic"), observe: async () => ({ quotaExhausted: true }) }, full = { ...plan, check: async (job) => (job.provider === "anthropic" ? busy : plans().check(job)) };
	for (const [name, data, more] of [["approved", { approvalRequestId: "r1" }, { approvalRuntime: said }], ["answered", { questionContinuation: { id: "a".repeat(64), generation: 1 } }, { questionRuntime: { before: async () => ({ ok: true }), after: async () => ({}), afterRun: async () => ({}), finish: async () => {}, giveBack: async () => ({}), store: { read: async () => null } } }]]) {
		// pi has no sign-in with Google here. Nobody changes anything: Claude's plan is full by the second try, or before the first.
		let logins = plan, now = safe;
		const d = pickup({ run: list(NEON, SONNET, KEY), result: () => now, deps: { ...more, subscriptionRuntime: { ...plan, check: (job) => logins.check(job) } } });
		await assert.rejects(d.go("j1", data, { opts: { attempts: 3 } }), { name: "InfraRetry" }, name);
		assert.deepEqual([work(d), JSON.parse(await d.redis.get(modelAttemptKey("github:j1"))).onPlan], [[`${SONNET} pi`], true], name);
		now = { code: 0, aborted: false }; logins = full;
		for (const key of [...d.redis.store.keys()].filter((key) => /cooldown/i.test(key))) d.redis.store.delete(key);
		await assert.rejects(d.go("j1", data, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError, name);
		const first = pickup({ run: list(NEON, SONNET, KEY), deps: { ...more, subscriptionRuntime: full } });
		await assert.rejects(first.go("j1", data), DelayedError, name);
		assert.deepEqual([work(d).length, work(first)], [1, []], name);
	}
});

test("what an earlier try may have done is not done again by another model after a try that never began (issue #1869)", async () => {
	const GPT = "openai/gpt-5", failed = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true };
	const busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 90 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
	const record = (attempt, more) => ({ schemaVersion: 1, jobId: "j1", attempt, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), outcome: "failed", ...more });
	const never = (attempt) => record(attempt, { reason: "container-never-started", budgetReserved: false, exitCode: null });
	for (const first of ["worked", "never began"]) {
		let logins = plans("anthropic", "openai"), prior = null, now = failed;
		const d = pickup({ run: list(NEON, SONNET, GPT), check: () => no({ wait: "agent-limit", until: NOW + 60_000, resetAt: NOW + HOUR }), result: () => now, processor: { previousRecord: async () => prior }, deps: { subscriptionRuntime: { ...logins, check: (job) => logins.check(job) } } });
		if (first !== "worked") now = { code: 125, aborted: false };
		await assert.rejects(d.go("j1", {}, { opts: { attempts: 5 } }), first);
		prior = first === "worked" ? record(1, { reason: "exit-1", budgetReserved: true, exitCode: 1 }) : never(1);
		now = { code: 125, aborted: false };
		await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 5 } }), first);
		prior = never(2); now = { code: 0, aborted: false };
		const before = d.starts.length;
		// Neon is given back to pi, which has only a key for it, and Claude's plan is full.
		d.write(null);
		logins = { ...logins, check: async (job) => (job.provider === "anthropic" ? busy : plans("openai").check(job)) };
		const third = d.go("j1", {}, { attemptsMade: 2, opts: { attempts: 5 } });
		if (first === "worked") await assert.rejects(third, DelayedError); else await third;
		assert.deepEqual(work(d).slice(before), first === "worked" ? [] : [`${GPT} pi`], first);
	}
});

test("a list that names a key's model on purpose goes on with it, and so does one whose try never began and that has no plan left (issue #1869)", async () => {
	const KEY = "openai/gpt-5", safe = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "overloaded" } };
	// Its first model is a key's. The plan that had a try after it changes nothing of that.
	let now = safe;
	const d = pickup({ run: list(KEY, SONNET, "openai/gpt-5-mini"), modelAgents: null, result: () => now, deps: { subscriptionRuntime: plans("anthropic") } });
	await assert.rejects(d.go("j1", {}, { opts: { attempts: 4 } }), { name: "InfraRetry" });
	await assert.rejects(d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 4 } }), { name: "InfraRetry" });
	now = { code: 0, aborted: false };
	await d.go("j1", {}, { attemptsMade: 2, opts: { attempts: 4 } });
	assert.deepEqual(work(d), [`${KEY} pi`, `${SONNET} pi`, "openai/gpt-5-mini pi"]);
	// No container of the first try started, and a person took the plans away since.
	for (const [on, next] of [[[], `${NEON} pi`], [["anthropic"], `${SONNET} pi`]]) {
		const never = { schemaVersion: 1, jobId: "j1", attempt: 1, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), outcome: "failed", reason: "container-never-started", budgetReserved: false, exitCode: null };
		const idle = pickup({ run: list(NEON, SONNET), modelAgents: null, processor: { previousRecord: async () => never }, deps: { subscriptionRuntime: plans(...on) } });
		await idle.redis.set(modelAttemptKey("github:j1"), JSON.stringify({ ref: NEON, safe: false, failure: null, modelWhy: "primary", onPlan: true }));
		await idle.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual(work(idle), [next], next);
	}
	// Where a plan of its list is only full, it waits for that one.
	const never = { schemaVersion: 1, jobId: "j1", attempt: 1, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), outcome: "failed", reason: "container-never-started", budgetReserved: false, exitCode: null };
	const busy = { ok: false, managed: [{ provider: "anthropic" }], rootManaged: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 90 * HOUR, bindingValid: true }, binding: "b".repeat(64) };
	const idle = pickup({ run: list(NEON, SONNET, KEY), modelAgents: null, processor: { previousRecord: async () => never }, deps: { subscriptionRuntime: { ...plans(), check: async (job) => (job.provider === "anthropic" ? busy : plans().check(job)) } } });
	await idle.redis.set(modelAttemptKey("github:j1"), JSON.stringify({ ref: NEON, safe: false, failure: null, modelWhy: "primary", onPlan: true }));
	await assert.rejects(idle.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } }), DelayedError);
	assert.deepEqual(work(idle), []);
});

test("work that Antigravity began goes on with pi where its automation has a model since that Antigravity can't run (issue #1843)", async () => {
	for (const [more, data] of [[{ processor: { talkAgent: () => "antigravity" } }, {}], [{}, { agent: "antigravity" }]]) for (const provider of ["anthropic", "openai"]) {
		const ref = provider === "anthropic" ? SONNET : "openai/gpt-5", d = pickup({ run: list(ref), ...more, deps: { subscriptionRuntime: plans("anthropic") } });
		await d.go("j1", data);
		assert.deepEqual([work(d), d.calls, "agentStart" in d.starts[0]], [[`${ref} pi`], [], false], `${ref} ${JSON.stringify(data)}`);
	}
});

test("a run that met a full limit after it did something ends there, and one that did nothing is tried again and waits (issue #1843)", async () => {
	const said = (more) => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true, replaySafe: false, providerFailure: { kind: "quota-exhausted" }, providerMessage: "You have exhausted your capacity", ...more });
	const observed = [], logins = { ...plans("google-ai-ultra"), observe: async () => { observed.push(1); return { quotaExhausted: false }; } };
	const worked = pickup({ result: said(), deps: { subscriptionRuntime: logins } }), got = await worked.go("j1", {}, { opts: { attempts: 3 } });
	assert.deepEqual([got.outcome, got.reason], ["failed", "subscription-limit-after-tools"]);
	assert.deepEqual([worked.records.at(-1).result.providerMessage, worked.calls.filter((one) => one === "refused")], ["You have exhausted your capacity", ["refused"]]);
	assert.deepEqual([observed, [...worked.redis.store.keys()].filter((key) => /cooldown/i.test(key))], [[], []], "pi's login and pi's turn with that model are not judged by it");
	const idle = pickup({ result: said({ toolsStarted: false, replaySafe: true }) });
	await assert.rejects(idle.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
	const broke = pickup({ result: said({ providerFailure: null }) });
	await assert.rejects(broke.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" }, "any other failure is tried again, as pi's is");
	assert.equal(broke.calls.includes("refused"), false);
});

test("a later try's record holds what its earlier ones took of the plan too (issue #1843)", async () => {
	const at = (ms) => new Date(NOW + ms).toISOString(), before = { v: 1, jobId: "j1", attempt: 1, outcome: "failed", reason: "container-infra-exit", agent: "antigravity", planUsed: [{ window: "five-hour", used: 90, after: 100 }, { window: "seven-day", used: 4, after: 30 }], startedAt: at(1000), endedAt: at(2000) };
	const d = pickup({ processor: { previousRecord: async () => before } });
	await d.go("j1", { agent: "antigravity" }, { attemptsMade: 1 });
	assert.deepEqual(d.records.at(-1).result.planUsed, [{ window: "five-hour", used: 93, after: 40 }, { window: "seven-day", used: 4, after: 30 }]);
	assert.deepEqual(planUsedWith([{ window: "five-hour", used: 60, after: 60 }], [{ window: "five-hour", used: 70, after: 70 }]), [{ window: "five-hour", used: 100, after: 70 }], "a record holds a share of one limit");
	assert.deepEqual([planUsedWith(null, null), planUsedWith("x", undefined)], [null, null]);
	assert.deepEqual(d.records.at(-1).planUsed, [{ window: "five-hour", used: 3, after: 40 }], "and the task's record gets what this try took alone");
	// A later try that pi did, or that was refused, keeps what the earlier one took, and whose it was.
	const kept = (one) => { const { planUsed, planUsedBy, agent } = buildRecord({ defaultBackend: "local", ...one }); return [planUsed, planUsedBy, agent]; };
	let room = true;
	const pis = pickup({ run: list(NEON, SONNET), check: () => (room ? YES : no({ wait: "agent-limit", until: NOW + 60_000, resetAt: null })), result: () => (room ? { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted" } } : { code: 0, aborted: false }), processor: { previousRecord: async () => (room ? null : before) }, deps: { subscriptionRuntime: plans("anthropic") } });
	await assert.rejects(pis.go("j1", {}, { opts: { attempts: 3 } }), { name: "InfraRetry" });
	room = false;
	await pis.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
	assert.deepEqual(work(pis), [`${NEON} antigravity`, `${SONNET} pi`]);
	assert.deepEqual([kept(pis.records.at(-1)), Object.hasOwn(pis.records.at(-1), "planUsed")], [[before.planUsed, "antigravity", undefined], false]);
	const out = pickup({ check: () => no({ reason: "agent-signed-out" }), processor: { previousRecord: async () => before } });
	await out.go("j1", { agent: "antigravity" }, { attemptsMade: 1 });
	const [used, by, its] = kept(out.records.at(-1));
	assert.deepEqual([used, by ?? its], [before.planUsed, "antigravity"]);
});

test("a worker with nothing to run it refuses it as it did, and pi's own jobs ask no such door", async () => {
	const none = pickup({ deps: { agentRuntime: undefined } });
	assert.equal((await none.go("j1")).reason, "agent-not-allowed");
	const pis = pickup({ modelAgents: null });
	await pis.go("j1");
	assert.deepEqual([work(pis), pis.calls, pis.written.length, "agentStart" in pis.starts[0], pis.records.at(-1).agent, "planUsed" in pis.records.at(-1).result], [[`${NEON} pi`], [], 0, false, undefined, false]);
});

test("issue #1850: what a run waited on as its idle limit ended it reaches its record through the real pickup", async () => {
	const hung = { tools: ["bash"], openS: 1200, programs: [["cat", "pipe"]] };
	for (const [more, kept, ended] of [[{ hung }, hung], [{ ended: hung }, undefined, hung], [{}, undefined]]) {
		const d = pickup({ run: list(SONNET), deps: { subscriptionRuntime: plans("anthropic") }, result: { code: 2, exitLineCode: 2, exitReason: "idle", exitAuth: "verified", aborted: false, ...more } });
		await d.go("j1");
		const { job, result, limits } = d.records.at(-1), at = new Date(NOW).toISOString();
		const record = buildRecord({ job, result, limits, startedAt: at, endedAt: at });
		assert.deepEqual([record.limits.hung, record.limits.ended], [kept, ended]);
	}
});
