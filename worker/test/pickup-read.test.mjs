import assert from "node:assert/strict";
import { test } from "node:test";
import { PICKUP_FACTS, PICKUP_OPEN, dependsOnOf, handedOver, pickupCooldownRefs, readModelStep, readModelWorlds } from "../src/pickup-read.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";
import { normalizeClaudeQuota } from "../src/subscription-quota.mjs";

// Issue #1325: the pickup's model step as a read. That its answers are the worker's is admin/test/applies-worker.test.mjs's to
// hold, against the running pickup; here is what the module adds to the worker's own functions: which facts an answer
// needed, the ways a job can still fall, and that nothing is written.

const NOW = Date.UTC(2026, 11, 15, 12, 0);
const HOUR = 3_600_000;
const [KEY, OTHER, PLAN] = ["openrouter/z-ai/glm-5", "openrouter/qwen/qwen3-coder", "anthropic/claude-sonnet-5-5"];
const on = (ref) => ({ provider: ref.slice(0, ref.indexOf("/")), model: ref.slice(ref.indexOf("/") + 1) });
const HOST = { name: "mini1", venue: "local", credProviders: ["openrouter"], reservePercent: null };
const SETTINGS = { provider: "openrouter", model: "qwen/qwen3-coder", maxTurns: 30, maxCostUsd: "8.00" };
const FREE = new Map([KEY, OTHER, PLAN].map((ref) => [ref, null]));
const NONE = new Map([...FREE.keys()].map((ref) => [ref, new Map()]));
const facts = (more = {}) => ({ now: NOW, settings: SETTINGS, limits: [], cooldowns: FREE, loginCooldowns: NONE, spentOf: () => 0, status: { state: "ready", connections: [], hosts: { mini1: { bound: {} } } }, ...more });
const at = (more = {}) => ({ host: HOST, project: null, first: null, slots: true, ...more });
const job = (run = {}) => ({ kind: "github", repo: "acme/web", flow: "fix", maxCostUsd: "2.00", ...run });
const pool = (candidates, more = {}) => job({ models: candidates, modelSelection: { strategy: "random", candidates }, ...more });
const list = job({ ...on(KEY), fallbackModels: [OTHER], models: [KEY, OTHER] });
const QUOTA = { state: "available", observedAt: NOW, fresh: true, windows: [], extraUsage: { enabled: false } };
const bound = (hosts, more = {}) => ({ state: "ready", connections: [{ id: "max", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", active: true, state: "connected", quota: QUOTA, ...more }], hosts: Object.fromEntries(hosts.map((name) => [name, { bound: { anthropic: { id: "max", ownerHost: "mini1" } } }])) });

test("a fact the step needed and nobody read is named, and one it never asked for is not", async () => {
	const missing = async (data, more, where = {}) => { const got = await readModelStep(data, facts(more), at(where)); return got.state === "unread" ? got.missing : got.state; };
	assert.deepEqual(await missing(job(on(KEY)), { settings: null }), ["settings"]);
	assert.deepEqual(await missing(list, { cooldowns: null }), ["cooldowns"]);
	assert.deepEqual(await missing(list, { cooldowns: new Map([[KEY, Number.NaN]]) }), ["cooldowns"], "nor is a value no worker writes");
	assert.equal(await missing(job(on(KEY)), { cooldowns: null }), "go", "a named model's cooldown is not looked up");
	const windowed = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: `model:${KEY}`, dayUsd: "5.00" }] }), "l.json");
	assert.deepEqual(await missing(list, { limits: windowed, spentOf: () => undefined }), ["windows"]);
	assert.deepEqual(await missing(list, { limits: null }), ["windows"], "a limits file nobody read may hold a window");
	assert.deepEqual(await missing(list, {}, { host: { ...HOST, credProviders: null } }), ["keys"]);
	assert.deepEqual(await missing(job({ ...on(PLAN), models: [PLAN] }), { status: { state: "unavailable", connections: [] } }), ["plans"]);
	assert.deepEqual(await missing(list, { overlay: () => { throw Object.assign(new Error("busy"), { code: "EAGAIN" }); } }), ["models-file"]);
	for (const what of ["settings", "cooldowns", "windows", "keys", "plans", "models-file"]) assert.ok(PICKUP_FACTS.includes(what));
	// The chosen model is known where its host says nothing of its keys: that answer alone stays open.
	const silent = await readModelStep(job(on(KEY)), facts(), at({ host: { ...HOST, credProviders: null } }));
	assert.deepEqual([silent.state, silent.ref, silent.keyless], ["go", KEY, null]);
});

test("an overlay pi cannot load refuses as the pickup does, and a fault of this build is thrown, never a quiet unknown", async () => {
	const broken = () => { throw Object.assign(new Error("not JSON"), { piDispatchConfig: true }); };
	assert.deepEqual([(await readModelStep(list, facts({ overlay: broken }), at())).reason, (await readModelStep(pool([KEY, OTHER]), facts({ overlay: broken }), at({ first: KEY }))).reason], ["model-failover-no-candidate", "model-selection-no-candidate"]);
	await assert.rejects(readModelStep(list, facts({ lookup: () => { throw new TypeError("a defect"); } }), at()), /a defect/);
});

test("a pool is asked once for each model it can draw first, its weights kept", async () => {
	const worlds = await readModelWorlds(pool([KEY, OTHER]), facts(), { hosts: [HOST] });
	assert.deepEqual(worlds.map((w) => [w.at.first, w.ref]), [[KEY, KEY], [OTHER, OTHER]]);
	const weighted = pool([KEY, OTHER], { modelSelection: { strategy: "random", candidates: [KEY, OTHER], weights: { [KEY]: 9, [OTHER]: 1 } } });
	assert.deepEqual((await readModelWorlds(weighted, facts(), { hosts: [HOST] })).map((w) => w.ref), [KEY, OTHER]);
	const cooling = await readModelWorlds(pool([KEY, OTHER]), facts({ cooldowns: new Map([[KEY, NOW + HOUR], [OTHER, null]]) }), { hosts: [HOST] });
	assert.deepEqual(cooling.map((w) => w.ref), [OTHER, OTHER], "a limited one is walked past whichever is drawn first");
	assert.deepEqual(cooling[0].left.map((l) => [l.ref, l.reason]), [[KEY, "cooldown"]]);
});

test("issue #1683: a shared pool is asked as it stands in the job's project, and a name nobody has refuses", async () => {
	const named = job({ modelSelection: { strategy: "random", pool: "strong" } });
	const modelPools = { default: { strong: { candidates: [KEY, OTHER] } }, ops: { strong: { candidates: [OTHER] } } };
	const worlds = await readModelWorlds(named, facts({ modelPools }), { hosts: [HOST], projects: [null, "ops"] });
	assert.deepEqual(worlds.map((w) => [w.at.project, w.ref]), [[null, KEY], [null, OTHER], ["ops", OTHER]]);
	const [gone] = await readModelWorlds(named, facts({ modelPools: {} }), { hosts: [HOST] });
	assert.deepEqual([gone.state, gone.reason], ["refuses", "model-pool-unknown"]);
});

test("issue #1843: a model of another agent goes as its machine stands with that agent, and a pool leaves its lines out where it can't", async () => {
	const NEON = "google-ai-ultra/gemini-4-neon", modelAgents = { "google-ai-ultra": "antigravity" }, cooldowns = new Map([[NEON, null], ...FREE]), stands = (state, venue = "local", more = {}) => ({ hosts: [{ ...HOST, credProviders: ["openrouter"], agentJobs: { antigravity: { state, venue } }, ...more }] }), free = { maxCostUsd: undefined };
	const one = async (where, run = {}, more = {}) => (await readModelWorlds(job({ ...on(NEON), ...free, ...run }), facts({ modelAgents, settings: { ...facts().settings, maxCostUsd: null }, ...more }), where))[0];
	const said = ({ state, reason, why, agent }) => [state, reason ?? why ?? agent];
	assert.deepEqual(said(await one(stands("ready"))), ["go", "antigravity"]);
	assert.deepEqual(said(await one(stands("trial-needed"))), ["holds", "agent-trial"]);
	assert.deepEqual(said(await one(stands("trial-failed"))), ["refuses", "agent-trial-failed"]);
	assert.deepEqual(said(await one(stands("signed-out"))), ["refuses", "agent-signed-out"]);
	assert.deepEqual(said(await one(stands("no-venue", null))), ["refuses", "agent-venue-unsupported"]);
	assert.deepEqual(said(await one(stands("ready", "podman"))), ["refuses", "agent-venue-unsupported"], "it was tried in the other runtime");
	for (const run of [{ backend: "openshell" }, { image: "mine:1" }]) assert.deepEqual(said(await one(stands("ready"), run)), ["refuses", "agent-venue-unsupported"]);
	assert.deepEqual((await one({ hosts: [HOST] })).missing, ["agents"], "a machine that says nothing is not known");

	const ready = await one(stands("ready"));
	assert.deepEqual([ready.keyless, ready.plans, ready.reserve.billed, ready.reserve.rows, ready.lacks], [[], [], false, [], []], "it needs no key of the machine, and holds no dollars");
	const asks = (run, more) => one(stands("ready"), run, more).then((w) => w.lacks.map((need) => need.guarantee));
	assert.deepEqual(await asks({ maxCostUsd: "2.00" }), ["costCapPerCall", "childMetering"]);
	assert.deepEqual(await asks({}, { packages: true }), ["piExtensions"]);
	assert.deepEqual(await asks({ packages: false }, { packages: true }), []);
	const pis = await one(stands("signed-out"), { agent: "pi" });
	assert.ok(pis.agent === undefined && !String(pis.reason).startsWith("agent-"), "one that stays with pi hears nothing of it");

	const split = pool([NEON, KEY], { modelSelection: { strategy: "random", candidates: [NEON, KEY], agents: { [NEON]: { antigravity: 3 } } } });
	const worlds = async (state, data = split) => (await readModelWorlds(data, facts({ cooldowns }), stands(state))).map((w) => [w.ref, w.agent, w.left.map((l) => [l.ref, l.reason])]);
	assert.deepEqual(await worlds("ready"), [NEON, KEY].map(() => [KEY, undefined, [[NEON, "agent-guarantee-missing"]]]), "a pool with a key's model has a limit in dollars, which that agent can't stop at");
	const listed = job({ ...on(NEON), ...free, fallbackModels: [KEY], models: [NEON, KEY] });
	assert.deepEqual((await readModelWorlds(listed, facts({ modelAgents, cooldowns }), stands("ready"))).map((w) => [w.ref, w.agent, w.lacks.length]), [[NEON, "antigravity", 2]], "its next model is a key's, which never follows a plan's, so the refusal names what is missing");
	const both = pool([NEON], { ...free, modelSelection: { strategy: "random", candidates: [NEON], agents: { [NEON]: { pi: 1, antigravity: 3 } } } });
	const google = (quota) => ({ state: "ready", connections: [{ id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "mini1", active: true, state: "connected", quota: { ...QUOTA, ...quota } }], hosts: { mini1: { bound: { "google-ai-ultra": { id: "ultra", ownerHost: "mini1" } } } } });
	const drawn = async (quota, state) => (await readModelWorlds(both, facts({ cooldowns, loginCooldowns: new Map([[NEON, new Map()]]), status: google(quota), settings: { ...facts().settings, maxCostUsd: null } }), stands(state))).map((w) => [w.at.agent, w.state === "go" ? w.agent ?? "pi" : w.why ?? w.reason ?? w.missing]);
	assert.deepEqual(await drawn({}, "ready"), [["pi", "pi"], ["antigravity", "antigravity"]], "each of its two agents is drawn once");
	assert.deepEqual(await drawn({ state: "exhausted", until: NOW + HOUR }, "ready"), [["pi", "antigravity"], ["antigravity", "antigravity"]], "pi's plan is full, and the other one's is another");
	assert.deepEqual(await drawn({}, "signed-out"), [["pi", "pi"], ["antigravity", "pi"]]);

	// Work that goes on keeps the agent it had: pi's own walks past a model that is Antigravity's since, and Antigravity's goes to pi only for a model that it can't run.
	const GPT = "openai/gpt-5.6-luna", plans = google({});
	plans.connections.push({ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "mini1", active: true, state: "connected", quota: QUOTA });
	plans.hosts.mini1.bound.openai = { id: "chatgpt", ownerHost: "mini1" };
	const goesOn = (run) => one(stands("ready"), { parkedReply: {}, ...run }, { cooldowns: new Map([[NEON, null], [GPT, null]]), loginCooldowns: new Map([[NEON, new Map()], [GPT, new Map()]]), status: plans }).then((w) => [w.state, w.ref ?? w.reason, w.agent ?? "pi"]);
	assert.deepEqual(await goesOn({ fallbackModels: [GPT], models: [NEON, GPT] }), ["go", GPT, "pi"]);
	assert.deepEqual(await goesOn({ models: [NEON] }), ["go", NEON, "pi"], "with no other model it stays with pi");
	assert.deepEqual(await goesOn({ agent: "antigravity", models: [NEON] }), ["go", NEON, "antigravity"]);
	assert.deepEqual(await goesOn({ agent: "antigravity", ...on(GPT), models: [GPT] }), ["go", GPT, "pi"]);
});

test("a model server that may be full is asked both ways, and a wait for its slot is the run's to ask", async () => {
	const endpoints = [{ id: "gpu", host: "10.0.0.2", port: 8000, slots: 1 }];
	const overlay = () => ({ providers: { gpu: { baseUrl: "http://10.0.0.2:8000/v1", api: "openai-completions", apiKey: "$PI_KEYLESS", models: [{ id: "local-coder", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32_000, maxTokens: 4096 }] } } });
	const host = { ...HOST, credProviders: ["openrouter", "gpu"] };
	const local = "gpu/local-coder";
	const served = facts({ endpoints, overlay, cooldowns: new Map([...FREE, [local, null]]) });
	const walk = await readModelWorlds(job({ ...on(local), fallbackModels: [KEY], models: [local, KEY] }), served, { hosts: [host] });
	assert.deepEqual(walk.map((w) => [w.at.slots, w.ref]), [[true, local], [false, KEY]]);
	assert.deepEqual(dependsOnOf(walk, (w) => w.ref), ["server"]);
	const alone = await readModelWorlds(job({ ...on(local), models: [local] }), served, { hosts: [host] });
	assert.deepEqual(alone.map((w) => [w.state, w.servers]), [["go", ["gpu"]], ["go", ["gpu"]]], "its slot is asked when the run starts");
	const pooled = await readModelWorlds(pool([local]), served, { hosts: [host] });
	assert.deepEqual(pooled.map((w) => w.state), ["go"], "a full server's wait is left out");
});

test("a machine that hands a plan's job to the plan's owner does not hold it while the owner can take it", async () => {
	const claude = job({ ...on(PLAN), models: [PLAN] });
	const hosts = [HOST, { ...HOST, name: "mini2" }];
	const both = await readModelWorlds(claude, facts({ status: bound(["mini1", "mini2"]) }), { hosts });
	assert.deepEqual(both.map((w) => [w.at.host.name, w.state]), [["mini1", "go"], ["mini2", "holds"]], "each machine's own answer is there");
	assert.deepEqual(handedOver(both).map((w) => [w.at.host.name, w.state]), [["mini1", "go"]]);
	const away = await readModelWorlds(claude, facts({ status: bound(["mini1", "mini2"]) }), { hosts: [hosts[1]] });
	assert.deepEqual(handedOver(away).map((w) => [w.state, w.why]), [["holds", "subscription-owner"]], "with no owner among them it waits");
	// Each host reads its own file: one that binds no plan runs the provider on a key, or refuses for having none.
	const apart = await readModelWorlds(claude, facts({ status: { ...bound(["mini1"]), hosts: { mini1: bound(["mini1"]).hosts.mini1, mini2: { bound: {} } } } }), { hosts });
	assert.deepEqual(apart.map((w) => [w.at.host.name, w.plans.length, w.keyless]), [["mini1", 1, []], ["mini2", 0, ["anthropic"]]]);
	assert.deepEqual(dependsOnOf(apart, (w) => w.keyless), ["machine"]);
	const alike = await readModelWorlds(job(on(KEY)), facts({ status: { state: "ready", connections: [], hosts: {} } }), { hosts: [HOST, { ...HOST, name: "mini2" }, { ...HOST, name: "mini3" }] });
	assert.deepEqual(alike.map((w) => w.at.host.names), [["mini1", "mini2", "mini3"]], "machines that answer alike are asked once");
});

test("the models whose cooldown is read are those the step may look up, and no other", () => {
	const roles = { default: { worker: { candidates: [KEY, OTHER] }, judge: PLAN }, web: { worker: KEY } };
	assert.deepEqual(pickupCooldownRefs(job(on(KEY)), { settings: SETTINGS }), []);
	assert.deepEqual(pickupCooldownRefs(pool([KEY, OTHER])), [KEY, OTHER]);
	assert.deepEqual(pickupCooldownRefs(list, { settings: SETTINGS }), [KEY, OTHER]);
	assert.deepEqual(pickupCooldownRefs(job({ model: "role:worker" }), { settings: SETTINGS, modelRoles: roles }).sort(), [PLAN, KEY, OTHER].sort());
	assert.deepEqual(pickupCooldownRefs(job({ model: "role:worker" }), { settings: SETTINGS, modelRoles: { default: { worker: KEY } } }), [], "a role of one is a named model");
});

test("what an answer turns on is said by the way that tells two worlds apart", () => {
	const world = (project, host, first, answer) => ({ at: { project, host: { name: host }, first, slots: true }, answer });
	const turns = (worlds) => dependsOnOf(worlds, (w) => w.answer);
	assert.deepEqual(turns([world(null, "a", KEY, 1), world(null, "a", OTHER, 1)]), []);
	assert.deepEqual(turns([world(null, "a", KEY, 1), world(null, "a", OTHER, 2)]), ["model"]);
	assert.deepEqual(turns([world(null, "a", KEY, 1), world("web", "a", KEY, 2), world(null, "b", KEY, 2)]), ["repository", "machine"]);
	assert.deepEqual([...PICKUP_OPEN], ["repository", "machine", "model", "server"]);
});

test("the step is read for the login the job uses, machine by machine, and never for one its data names (issue #1605)", async () => {
	const claude = job({ ...on(PLAN), models: [PLAN], logins: { anthropic: "queued" } });
	const row = (id, more = {}) => ({ id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", active: false, state: "connected", quota: QUOTA, ...more });
	const status = {
		state: "ready",
		connections: [row("max", { active: true }), row("two", { quota: { ...QUOTA, state: "exhausted", until: NOW + HOUR } }), row("out", { state: "disconnected" })],
		hosts: { mini1: { bound: { anthropic: { id: "max", ownerHost: "mini1" } }, logins: Object.fromEntries(["max", "two", "out"].map((id) => [id, { provider: "anthropic", ownerHost: "mini1" }])) }, mini2: { bound: {}, logins: {} } },
	};
	const read = async (login, project = null) => (await readModelWorlds(claude, facts({ status, jobLogins: (_data, { project: of }) => (login === null || of === "plain" ? null : { anthropic: login }) }), { hosts: [HOST, { ...HOST, name: "mini2", credProviders: ["anthropic"] }], projects: [project] })).map((w) => [w.at.host.names.join(), w.state, w.why ?? w.reason ?? w.plans.map((p) => p.id).join()]);
	assert.deepEqual(await read(null), [["mini1", "go", "max"], ["mini2", "go", ""]], "each machine's default, and a key where it has none");
	assert.deepEqual(await read("two"), [["mini1", "holds", "subscription-quota"], ["mini2", "refuses", "auth-connection-missing"]], "a machine without the login does not run it on its key");
	assert.deepEqual(await read("out"), [["mini1", "holds", "login-signed-out"], ["mini2", "refuses", "auth-connection-missing"]]);
	assert.deepEqual(await read("two", "plain"), [["mini1", "go", "max"], ["mini2", "go", ""]], "and it is asked for each project");
	// A source that answers later is waited for, as the pickup waits for it: in what each machine answers and in which are alike.
	const later = async (hosts) => (await readModelWorlds(claude, facts({ status, jobLogins: async () => ({ anthropic: "two" }) }), { hosts })).map((w) => w.why ?? w.reason ?? w.state);
	assert.deepEqual(await later([HOST, { ...HOST, name: "mini2" }]), ["subscription-quota", "auth-connection-missing"]);
	assert.equal((await readModelStep(claude, facts({ status, jobLogins: async () => ({ anthropic: "two" }) }), at())).why, "subscription-quota");
	// Two machines whose defaults and keys are alike still answer apart where only one of them knows the login.
	const alike = { ...status, hosts: { mini2: { bound: {}, logins: {} }, mini3: { bound: {}, logins: { max: { provider: "anthropic", ownerHost: "mini1" } } } } };
	const apart = await readModelWorlds(claude, facts({ status: alike, jobLogins: async () => ({ anthropic: "max" }) }), { hosts: ["mini2", "mini3"].map((name) => ({ ...HOST, name })) });
	assert.deepEqual(apart.map((w) => [w.at.host.names.join(), w.why ?? w.reason]), [["mini2", "auth-connection-missing"], ["mini3", "subscription-owner"]]);
	// The key that would be missing is the login's to say too, not that of a default which is signed out.
	const outFirst = { ...status, hosts: { mini1: { ...status.hosts.mini1, bound: { anthropic: { id: "out", ownerHost: "mini1" } } } } };
	const signed = await readModelStep(claude, facts({ status: outFirst, jobLogins: () => ({ anthropic: "max" }) }), at());
	assert.deepEqual([signed.state, signed.keyless], ["go", []]);
	// A role goes on to its next plan by the login: the default has room, the job's own login has none.
	const LUNA = "openai/gpt-5.6-luna";
	const both = { ...status, connections: [...status.connections, row("codex", { provider: "openai", adapter: "openai-chatgpt", active: true })], hosts: { mini1: { bound: { ...status.hosts.mini1.bound, openai: { id: "codex", ownerHost: "mini1" } }, logins: { ...status.hosts.mini1.logins, codex: { provider: "openai", ownerHost: "mini1" } } } } };
	let cooling = new Map([PLAN, LUNA].map((ref) => [ref, new Map()]));
	const role = async (login) => (await readModelStep(job({ model: "role:worker" }), facts({ status: both, cooldowns: new Map([...FREE, [LUNA, null]]), loginCooldowns: cooling, modelRoles: { default: { worker: { candidates: [PLAN, LUNA] } } }, jobLogins: () => login }), at())).ref;
	assert.deepEqual([await role(null), await role({ anthropic: "two" })], [PLAN, LUNA]);
	// Where the list of the machine that keeps it says so, a full default's job is read on the next login, and not without the list.
	const lists = (next) => ({ ...status, hosts: { mini1: { ...status.hosts.mini1, bound: { anthropic: { id: "two", ownerHost: "mini1" } }, ...(next && { next: { anthropic: next } }) } } });
	const onNext = async (next, login = null) => { const got = await readModelStep(claude, facts({ status: lists(next), jobLogins: () => login }), at()); return got.plans?.[0]?.id ?? got.why; };
	assert.deepEqual([await onNext(["two", "max"]), await onNext(["two", "out", "max"]), await onNext(null), await onNext(["max", "out"])], ["max", "max", "subscription-quota", "subscription-quota"]);
	// Before paid extra usage of its own login the next one with room is read, also where a model with room there is held by something else.
	const FABLE = "anthropic/claude-fable-5";
	const partly = (spare) => ({ ...lists(["two", "max"]), connections: [row("max", { quota: { ...QUOTA, ...(spare ? {} : full()) } }), row("two", { active: true, extraUsageCreditMicros: 5_000_000, quota: { ...QUOTA, ...full(), extraUsage: { enabled: true } } })] });
	const full = () => ({ state: "exhausted", until: NOW + HOUR, windows: normalizeClaudeQuota({ limits: [{ kind: "weekly_scoped", group: "weekly", scope: { model: { id: null, display_name: "Fable" }, surface: null }, percent: 100, resets_at: new Date(NOW + HOUR).toISOString() }] }, { observedAt: NOW }).windows.map((w) => (w.scope === "scoped" ? { ...w, state: "exhausted" } : w)) });
	const held = new Map([[FABLE, new Map()], [PLAN, new Map([["two", NOW + 6 * HOUR]])]]);
	for (const [spare, login] of [[true, "max"], [false, "two"]]) {
		const got = await readModelStep(job({ model: "role:worker", models: [FABLE, PLAN, "anthropic/claude-opus-4-8", "anthropic/claude-opus-5"] }), facts({ status: partly(spare), cooldowns: new Map([...FREE, [FABLE, null]]), loginCooldowns: held, modelRoles: { default: { worker: { candidates: [FABLE, PLAN] } } } }), at());
		assert.deepEqual([got.state, got.ref, got.plans?.[0]?.id], ["go", FABLE, login], JSON.stringify(got));
	}
	// A cooldown is of the login too: the default's holds the work that chose none, and no other login's does.
	cooling = new Map([[PLAN, new Map([["max", NOW + HOUR]])], [LUNA, new Map()]]);
	assert.deepEqual([await role(null), await role({ anthropic: "max" })], [LUNA, LUNA]);
	cooling = new Map([[PLAN, new Map([["two", NOW + HOUR], ["codex", NOW + HOUR]])], [LUNA, new Map()]]);
	assert.equal(await role(null), PLAN);
});
