import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createAuthService } from "../src/auth-connections.mjs";
import { createAuthStore } from "../src/auth-store.mjs";
import { effectiveJobOf } from "../src/effective-job.mjs";
import { makeProcessor } from "../src/index.mjs";
import { loginsAtPickup, loginOf, pinLogins, snapshotLogin, withLogins } from "../src/job-logins.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { makeSubscriptionQuotaStore, normalizeSubscriptionQuotaError } from "../src/subscription-quota.mjs";
import { boundSubscriptionProviders, makeSubscriptionRuntime, subscriptionIdentity } from "../src/subscription-runtime.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1605: every step of a job follows the job's own login. The real sign-in store, quota store, runtime and processor;
// the vendor's answers, Valkey and the container are fakes, and no network is used. Two logins of each provider are signed
// in on one host. Whatever a step reads or writes is noted by login, so a step that asks "the login of this provider" shows.

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const CLAUDE = { provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "h" };
const CHATGPT = { provider: "openai", adapter: "openai-chatgpt", ownerHost: "h" };
const ROWS = [
	{ id: "claude-a", ...CLAUDE, root: "/opt/claude-a", digest: "a".repeat(64) }, { id: "claude-b", ...CLAUDE, root: "/opt/claude-b", digest: "b".repeat(64) },
	{ id: "chatgpt-a", ...CHATGPT }, { id: "chatgpt-b", ...CHATGPT },
];
const DEFAULTS = { anthropic: "claude-a", openai: "chatgpt-a" };
const TWO = [["anthropic", "claude-a", "claude-b"], ["openai", "chatgpt-a", "chatgpt-b"]];
const API = { anthropic: { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" }, openai: { api: "openai-responses", baseUrl: "https://api.openai.com/v1" } };
const MODEL = { anthropic: "claude-opus-5-5", openai: "gpt-6.1-sol" };
const refOf = (provider) => `${provider}/${MODEL[provider]}`;
const plan = (used) => ({ five_hour: { utilization: used, resets_at: new Date(NOW + 5 * HOUR).toISOString() }, seven_day: { utilization: 10, resets_at: new Date(NOW + 90 * HOUR).toISOString() }, extra_usage: { is_enabled: false } });
const jobOf = (provider, logins) => withLogins({ provider, model: MODEL[provider], models: [refOf(provider)] }, logins);
const refused = (provider) => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, turns: 1, tokens: { input: 1, output: 0, cost: 0, metered: true, calls: 1, sessions: 1 }, providerFailure: { kind: "quota-exhausted", subscriptionProvider: provider, ...(provider === "openai" ? { subscriptionCode: "usage_limit_reached", resetAt: NOW + 5 * HOUR } : {}) } });

async function world({ rows = ROWS, bindings = DEFAULTS, host = "h", signIn = rows.filter((row) => row.ownerHost === host).map((row) => row.id) } = {}) {
	/** What the world is made of; `afterRead`, when set, runs after each read of the connections file. */
	const made = {};
	const policy = { version: 1, connections: rows, bindings: { ...bindings } };
	const kept = createAuthStore({ dir: join(tempDir("job-logins-"), "private") });
	const seen = new Set();
	const note = (id, value) => (seen.add(id), value);
	const store = { ...kept, read: (id) => note(id, kept.read(id)), transaction: (id, ...rest) => note(id, kept.transaction(id, ...rest)) };
	const clock = { at: NOW };
	const now = () => clock.at;
	const used = {};
	let minted = 0;
	const mint = (provider, id) => ({ access: `${provider === "anthropic" ? "sk-ant-oat01-" : ""}token.${id}.${++minted}`, refresh: `refresh.${id}`, expires: clock.at + 3 * HOUR });
	const idIn = (access) => access.split(".")[1];
	const adapter = {
		async validate() {},
		async login({ connection }) { return mint(connection.provider, connection.id); },
		async refresh({ credential, connection }) { return note(idIn(`x.${credential.refresh.split(".")[1]}`), mint(connection.provider, connection.id)); },
		async usage({ access }) { return note(idIn(access), plan(used[idIn(access)] ?? 20)); },
	};
	const auth = createAuthService({ readPolicy: () => { const read = structuredClone(policy); made.afterRead?.(); return read; }, host, now, store, adapters: { "openai-chatgpt": adapter, "pi-anthropic-oauth@0.3.6": adapter } });
	for (const id of signIn) await auth.login(id);
	const redis = modelSelectionRedis();
	const quota = makeSubscriptionQuotaStore({ redis, now });
	const watched = Object.fromEntries(Object.entries(quota).map(([name, fn]) => [name, (identity, ...rest) => note(identity.connectionId, fn(identity, ...rest))]));
	const runtime = makeSubscriptionRuntime({ auth, quota: watched, now, lookup: (provider) => API[provider], packageRootFor: (_adapter, login) => note(login, policy.connections.filter((row) => row.id === login).map(({ root, digest }) => ({ root, digest }))[0] ?? null) });
	/** The logins `step` read or wrote anything of. */
	const touched = async (step) => { seen.clear(); const answer = await step(); return { answer, ids: [...seen].sort() }; };
	const identity = async (provider, id) => subscriptionIdentity(await auth.check(provider, { login: id }));
	/** A refusal with no reset, six hours old: the next job on that login claims its one retest. */
	const blocked = async (id) => quota.record(await identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429 }, { observedAt: clock.at - 6 * HOUR }));
	const trialOf = async (id) => JSON.parse([...redis.store].find(([, value]) => value.includes(`"${id}"`))?.[1] ?? "null")?.trial ?? null;
	return Object.assign(made, { policy, auth, store: kept, quota, runtime, redis, clock, used, touched, identity, blocked, trialOf });
}

test("a job's login is its own map's, else the host's default, and a map that is not one names a login no host has", () => {
	assert.equal(loginOf({ logins: { openai: "work" } }, "openai"), "work");
	for (const job of [undefined, {}, { logins: null }, { logins: {} }, { logins: { anthropic: "x" } }, { logins: Object.assign(Object.create(null), { anthropic: "x" }) }]) assert.equal(loginOf(job, "openai"), undefined);
	for (const logins of [[], "work", 7, true, { openai: null }, { openai: 7 }, { openai: undefined }, { openai: { id: "work" } }, Promise.resolve({ openai: "work" }), new Map([["openai", "work"]]), Object.create({ openai: "inherited" })]) assert.equal(loginOf({ logins }, "openai"), "", JSON.stringify(logins));
	assert.equal(snapshotLogin({ connectionId: "work" }), "work");
	for (const snapshot of [undefined, null, {}, { connectionId: null }]) assert.equal(snapshotLogin(snapshot), "");
	const plain = { provider: "openai" };
	assert.equal(withLogins(plain), plain, "a job with none is the same object");
	assert.equal(pinLogins(plain, []), plain);
	assert.deepEqual(withLogins({ ...plain, logins: { openai: "queued" } }), plain, "and a map it came with is dropped");
	assert.deepEqual(pinLogins({ logins: { anthropic: "a" } }, [{ provider: "openai", connectionId: "b" }, { provider: "x" }]), { logins: { anthropic: "a", openai: "b" } });
	assert.equal(Object.hasOwn(effectiveJobOf({ provider: "openai", model: "m", logins: { openai: "queued" } }, {}), "logins"), false, "queued data chooses no login");
});

for (const [provider, first, second] of TWO) test(`every step of a ${provider} job on one login touches nothing of the other, whichever is the default`, async () => {
	for (const own of [first, second]) for (const byDefault of [first, second]) {
		const w = await world({ bindings: { ...DEFAULTS, [provider]: byDefault } });
		const job = jobOf(provider, { [provider]: own });
		const only = async (what, step) => { const { answer, ids } = await w.touched(step); assert.deepEqual(ids, [own], `${what}: ${own}, default ${byDefault}`); return answer; };
		assert.equal((await only("the classes", () => w.runtime.inspectPolicy(job))).managed, true);
		assert.equal((await only("the check", () => w.runtime.check(job))).managed[0].connectionId, own);
		assert.deepEqual(await only("the image gate", () => boundSubscriptionProviders(job, w.auth.check)), [provider]);
		const prepared = await only("the snapshot", () => w.runtime.prepare(job, { deadlineAt: NOW + HOUR, attemptId: "j:0:0", renewable: true }));
		assert.equal(prepared.ok, true, JSON.stringify(prepared));
		const [snapshot] = prepared.snapshots;
		assert.equal(snapshot.connectionId, own);
		assert.match(Object.values(snapshot.env)[0], new RegExp(`token\\.${own}\\.`), "the token is that login's");
		if (provider === "anthropic") assert.equal(snapshot.root, `/opt/${own}`, "and so is the package");
		assert.equal(await only("the last look before the container", () => w.runtime.validate(prepared.snapshots)), true);
		w.clock.at += 2.5 * HOUR;
		const renewed = await only("a renewal", () => w.runtime.extend(snapshot, { deadlineAt: w.clock.at + HOUR }));
		assert.equal(renewed.connectionId, own);
		assert.equal(renewed.generation, snapshot.generation + 1);
		const sibling = await only("a sibling's renewal", () => w.runtime.current({ ...snapshot, deadlineAt: w.clock.at + 60_000 }));
		assert.equal(sibling.connectionId, own);
		if (provider === "anthropic") assert.equal((await only("the usage", () => w.runtime.usage(own))).kind, "observation");
		w.used[own] = 100;
		const observed = await only("a refusal", () => w.runtime.observe(job, { ...refused(provider), ...(provider === "anthropic" ? { providerFailure: { kind: "rate-limited", subscriptionProvider: provider } } : {}) }, [renewed]));
		assert.deepEqual(observed, { quotaExhausted: true });
		assert.equal((await w.quota.read(await w.identity(provider, own))).state, "exhausted");
		const other = own === first ? second : first;
		assert.notEqual((await w.quota.read(await w.identity(provider, other))).state, "exhausted", "the other login still has room");
		assert.equal((await w.runtime.check(jobOf(provider, { [provider]: other }))).ok, true);
		assert.equal((await w.runtime.check(job)).wait, "subscription-quota");
		assert.equal((await w.runtime.check(job)).connection, own, "and the wait names the job's own");
	}
});

test("a retest is claimed, settled and given back on the job's own login, whichever is the default", async () => {
	for (const own of ["chatgpt-a", "chatgpt-b"]) for (const byDefault of ["chatgpt-a", "chatgpt-b"]) {
		const other = own === "chatgpt-a" ? "chatgpt-b" : "chatgpt-a";
		const job = jobOf("openai", { openai: own });
		const claimed = async () => {
			const w = await world({ bindings: { ...DEFAULTS, openai: byDefault } });
			await w.blocked(own);
			await w.blocked(other);
			const named = [];
			const { answer, ids } = await w.touched(() => w.runtime.prepare(job, { deadlineAt: NOW + HOUR, attemptId: "j:0:0", onLogin: (login) => named.push(login) }));
			assert.equal(answer.ok, true, JSON.stringify(answer));
			assert.deepEqual([ids, named], [[own], [{ provider: "openai", connectionId: own }]]);
			assert.notEqual((await w.trialOf(own)).usedBy, null);
			assert.equal(await w.trialOf(other), null);
			return { ...w, snapshots: answer.snapshots };
		};
		const settled = await claimed();
		const clean = { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false, tokens: { metered: true, calls: 1 }, usage: { truncated: 0, models: [{ provider: "openai", model: MODEL.openai, calls: 1, output: 5 }] } };
		const { answer, ids } = await settled.touched(() => settled.runtime.settleTrial(job, clean, settled.snapshots, { attemptId: "j:0:0" }));
		assert.deepEqual([answer, ids], [[{ provider: "openai", trial: "cleared" }], [own]]);
		assert.equal((await settled.quota.read(await settled.identity("openai", other))).state, "exhausted", "the other login is as it was");
		const back = await claimed();
		const released = await back.touched(() => back.runtime.releaseUnstartedTrial(job, { attemptId: "j:0:0" }));
		assert.deepEqual([released.answer, released.ids], [[{ provider: "openai", trial: "released" }], [own]]);
		assert.equal(await back.trialOf(own), null);
	}
});

test("a default that moves between two routes, two looks or two reads of one admission keeps the job on one login", async () => {
	const second = "openai/gpt-5.6-luna";
	const job = { ...jobOf("openai"), models: [refOf("openai"), second], auxiliaryModels: [second], maxCostMicros: 1_000 };
	const w = await world();
	// The default moves right after the first look at it, the worst a person can do.
	const read = w.auth.check;
	let looks = 0;
	const moving = { ...w.auth, check: async (...args) => { const answer = await read(...args); looks++; w.policy.bindings.openai = "chatgpt-b"; return answer; } };
	const quotaOf = [];
	const quota = { ...w.quota, admit: (identity, options) => (quotaOf.push(identity.connectionId), w.quota.admit(identity, options)) };
	const runtime = makeSubscriptionRuntime({ auth: moving, quota, now: () => NOW, lookup: (provider) => API[provider] });
	const prepared = await runtime.prepare(job, { deadlineAt: NOW + HOUR, attemptId: "j:0:0" });
	assert.equal(prepared.ok, true, JSON.stringify(prepared));
	assert.ok(looks >= 4, "it was asked again after that");
	assert.deepEqual([...new Set([...quotaOf, ...prepared.snapshots.map((snapshot) => snapshot.connectionId)])], ["chatgpt-a"]);
	w.policy.bindings.openai = "chatgpt-a";
	const { bindings } = await runtime.inspectPolicy(job);
	assert.equal(new Set(Object.values(bindings)).size, 1);
});

/** One job through the worker's own processor, run as the queue does: again while its attempts throw. */
async function run(w, provider, { logins, data = {}, deps = {}, container = async () => ({ code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false }), attempts = 2, options = {} } = {}) {
	const out = { handed: [], logs: [], records: [], moved: [], said: [], minted: 0, prepared: [] };
	const processor = makeProcessor({
		redis: w.redis, cancelJob: () => {}, stopContainer: () => {}, now: () => w.clock.at, recordRun: (record) => out.records.push(record),
		getSettings: () => ({ provider, model: MODEL[provider], maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, ...options,
		deps: {
			imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap"] }), now: new Date(NOW), mintToken: async () => (out.minted++, "token"), isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async (_job, text) => out.said.push(text), log: (event, fields) => out.logs.push([event, fields]),
			// The key a login's place would be taken by: this host has one for every provider.
			checkProviderCredential: async (job) => { const checked = await w.auth.check(job.provider, { login: loginOf(job, job.provider) }); return checked.managed ? checked : { ok: true, key: true }; },
			subscriptionAuthRequired: async (job) => (await boundSubscriptionProviders(job, w.auth.check)).length > 0,
			subscriptionProviders: async (job) => boundSubscriptionProviders(job, w.auth.check),
			runContainer: async (args) => { out.handed.push(args); return container(args, out.handed.length); },
			subscriptionRuntime: w.runtime,
			...(logins === undefined ? {} : { jobLogins: async () => logins }),
			...deps,
		},
	});
	const job = { queueName: "github", id: "gh-1", timestamp: NOW, attemptsMade: 0, name: "github", opts: { attempts }, data: { kind: "github", repo: "org/repo", provider, model: MODEL[provider], models: [refOf(provider)], target: { type: "issue", number: 1 }, ...data }, moveToDelayed: async (until) => out.moved.push(until), updateData: async (next) => { job.data = next; } };
	for (; job.attemptsMade < attempts; job.attemptsMade++) {
		out.end = await processor(job, "lock", new AbortController().signal).catch((error) => error);
		if (!(out.end instanceof Error) || out.end.name === "DelayedError") break;
	}
	return { ...out, job, logins: out.handed.map((args) => (args.subscriptionAuth ?? []).map((snapshot) => snapshot.connectionId)) };
}

test("a job runs on the login its worker named, and never on one its queued data names", async () => {
	for (const [provider, first, second] of TWO) {
		assert.deepEqual((await run(await world(), provider, { logins: { [provider]: second } })).logins, [[second]]);
		const queued = await run(await world(), provider, { data: { logins: { [provider]: second } } });
		assert.deepEqual(queued.logins, [[first]], "the default: whoever writes the queue chooses no login");
	}
});

test("a default moved, or taken away, between a job's admission and its token changes nothing for that job", async () => {
	for (const [provider, first, second] of TWO) for (const to of [second, undefined]) {
		const w = await world();
		const moved = await run(w, provider, { deps: { imagePreflight: async () => {
			if (to === undefined) delete w.policy.bindings[provider]; else w.policy.bindings[provider] = to;
			return { ok: true, capabilities: ["exitAuth", "modelPolicy", "subscriptionAuth"] };
		} } });
		assert.equal(moved.end.outcome, "completed", JSON.stringify([moved.end, moved.logs]));
		assert.deepEqual(moved.logins, [[first]], `${provider} to ${to}`);
	}
});

test("a default moved while a job works: its token renews and its limit is recorded on its own login, and its next attempt takes the new default", async () => {
	for (const [provider, first, second] of TWO) {
		const w = await world();
		const ran = await run(w, provider, { container: async ({ subscriptionAuth: [snapshot] }, start) => {
			if (start > 1) return { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false };
			w.policy.bindings[provider] = second;
			w.clock.at += 2.5 * HOUR;
			const renewed = await w.runtime.extend(snapshot, { deadlineAt: w.clock.at + HOUR });
			assert.deepEqual([renewed.connectionId, renewed.generation], [first, snapshot.generation + 1]);
			w.used[first] = 100;
			return { ...refused(provider), toolsStarted: false, replaySafe: true, ...(provider === "anthropic" ? { providerFailure: { kind: "rate-limited", subscriptionProvider: provider } } : {}) };
		} });
		assert.equal((await w.quota.read(await w.identity(provider, first))).state, "exhausted");
		assert.notEqual((await w.quota.read(await w.identity(provider, second))).state, "exhausted");
		assert.deepEqual(ran.logins[0], [first]);
		assert.deepEqual(ran.logins.slice(1).flat().filter((id) => id !== second), [], "never back on the first by itself");
	}
});

test("between two attempts the default may move, and each attempt is on one login whole", async () => {
	const w = await world();
	const ran = await run(w, "openai", { container: async (_args, start) => {
		if (start > 1) return { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false };
		w.policy.bindings.openai = "chatgpt-b";
		throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false });
	} });
	assert.deepEqual(ran.logins, [["chatgpt-a"], ["chatgpt-b"]]);
});

test("a retest claimed before the default moved is given back on the login that claimed it", async () => {
	const w = await world();
	await w.blocked("chatgpt-a");
	const ran = await run(w, "openai", { attempts: 1, container: async () => {
		assert.notEqual((await w.trialOf("chatgpt-a")).usedBy, null, "claimed");
		w.policy.bindings.openai = "chatgpt-b";
		throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false });
	} });
	assert.deepEqual(ran.logins, [["chatgpt-a"]]);
	assert.equal(await w.trialOf("chatgpt-a"), null, "and given back");
	// A caller that named none before the claim: what `prepare` says it claimed is what is given back.
	const bare = await world();
	await bare.blocked("chatgpt-a");
	const prepare = bare.runtime.prepare;
	const late = await run({ ...bare, runtime: { ...bare.runtime, check: async () => ({ ok: true, managed: [] }), prepare: async (...args) => { const answer = await prepare(...args); bare.policy.bindings.openai = "chatgpt-b"; return answer; } } }, "openai", { attempts: 1, container: async () => { throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false }); } });
	assert.deepEqual(late.logins, [["chatgpt-a"]]);
	assert.equal(await bare.trialOf("chatgpt-a"), null);
});

test("a login taken away, changed or signed out while a job works ends its renewals, as before", async () => {
	for (const [provider, first] of TWO) for (const [what, change] of [
		["its row removed", async (w) => { w.policy.connections = w.policy.connections.filter((row) => row.id !== first); delete w.policy.bindings[provider]; }],
		["what signs it in changed", async (w) => { w.policy.connections = w.policy.connections.map((row) => (row.id === first ? { ...row, quotaWindows: ["seven-day"] } : row)); }],
		["signed out", (w) => w.auth.logout(first)],
	]) {
		const w = await world();
		const { snapshots } = await w.runtime.prepare(jobOf(provider), { deadlineAt: NOW + HOUR, attemptId: "j:0:0" });
		w.clock.at += 2.5 * HOUR;
		await change(w);
		const { answer, ids } = await w.touched(() => w.runtime.extend(snapshots[0], { deadlineAt: w.clock.at + HOUR }));
		assert.equal(answer, null, what);
		assert.deepEqual(ids.filter((id) => id !== first), [], `${what}: never the other login`);
		assert.equal(await w.runtime.validate(snapshots), false, what);
		assert.equal(await w.runtime.current({ ...snapshots[0], deadlineAt: w.clock.at + 60_000 }), null, what);
	}
});

test("a named login that cannot be used refuses the job by its own reason: never the default, never a key", async () => {
	const elsewhere = { ...ROWS[3], id: "chatgpt-far", ownerHost: "other" };
	for (const [named, reason] of [["gone", "auth-connection-missing"], ["claude-a", "auth-connection-missing"], ["", "auth-connection-missing"], [7, "auth-connection-missing"], ["__proto__", "auth-connection-missing"], ["chatgpt-b", "auth-reauth-required"]]) {
		const w = await world({ rows: [...ROWS, elsewhere], signIn: ["claude-a", "claude-b", "chatgpt-a"] });
		const { answer, ids } = await w.touched(() => run(w, "openai", { logins: { openai: named } }));
		assert.deepEqual([answer.end.outcome, answer.end.reason], ["policy", reason], String(named));
		assert.deepEqual([answer.handed.length, answer.minted], [0, 0], "no container, nothing spent");
		assert.equal(ids.includes("chatgpt-a"), false, "the default was not asked");
		assert.equal(ids.includes("claude-a"), false);
	}
	const w = await world({ rows: [...ROWS, elsewhere] });
	const far = await run(w, "openai", { logins: { openai: "chatgpt-far" } });
	assert.equal(far.end.name, "DelayedError", "another host's login waits for that host, as a default of one does");
	assert.equal(far.handed.length, 0);
	assert.deepEqual(await w.auth.check("openai", { login: "chatgpt-far" }), { ok: false, managed: true, reason: "auth-owner-host", unavailable: false });
	const unread = await run(await world(), "openai", { logins: "chatgpt-b" });
	assert.equal(unread.end.reason, "auth-connection-missing", "nor is a map that is not one read as none");
	// A provider no plan carries: a login named for it is still a login that is not there.
	assert.equal((await w.auth.check("openrouter", { login: "chatgpt-a" })).managed, true);
	assert.deepEqual(await w.auth.check("openrouter"), { ok: true, managed: false });
});

test("a login that goes away between admission and the token stops the attempt, also where the host has a key", async () => {
	const w = await world();
	const ran = await run(w, "openai", { logins: { openai: "chatgpt-b" }, attempts: 1, deps: { imagePreflight: async () => {
		w.policy.connections = w.policy.connections.filter((row) => row.id !== "chatgpt-b");
		return { ok: true, capabilities: ["exitAuth", "modelPolicy", "subscriptionAuth"] };
	} } });
	assert.deepEqual([ran.handed.length, ran.minted], [0, 0]);
	assert.notEqual(ran.end.outcome, "completed");
});

const POOL = [refOf("openai"), refOf("anthropic")];
/** A job for each of the model's three pickers, over the two providers. */
const PICKERS = [
	["a random pool", { data: { provider: undefined, model: undefined, models: POOL, modelSelection: { strategy: "random", candidates: POOL }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, deps: { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null } }],
	["a fallback list", { data: { models: POOL, fallbackModels: [refOf("anthropic")] }, deps: { checkFailoverCandidate: async () => null } }],
	["a role of candidates", { data: { provider: undefined, model: undefined, models: undefined, modelRole: "big" }, options: { readModelRoles: () => ({ default: { big: { candidates: POOL } } }) }, deps: { stageModelRoleInputs: async () => {} } }],
];

test("the model's three pickers judge every candidate by the job's login", async () => {
	const logins = { openai: "chatgpt-b", anthropic: "claude-b" };
	for (const [what, extra] of PICKERS) {
		const w = await world();
		const { answer, ids } = await w.touched(() => run(w, "openai", { logins, ...extra }));
		assert.equal(answer.end.outcome, "completed", `${what}: ${answer.end?.stack} ${JSON.stringify([answer.end, answer.logs])}`);
		assert.equal(answer.logins.length, 1);
		assert.ok(ids.includes("chatgpt-b"), what);
		assert.deepEqual(ids.filter((id) => !Object.values(logins).includes(id)), [], `${what}: no default was asked`);
		assert.ok(Object.values(logins).includes(answer.logins[0][0]), what);
	}
});

test("a pickup starts from the named logins, then the host's defaults, and a map that is not one is never filled in", () => {
	assert.deepEqual(loginsAtPickup({ openai: "b" }, { openai: "a", anthropic: "c" }), { openai: "b", anthropic: "c" });
	assert.deepEqual(loginsAtPickup(undefined, { openai: "a" }), { openai: "a" });
	assert.deepEqual([loginsAtPickup(null, {}), loginsAtPickup(undefined, null), loginsAtPickup({}, undefined)], [null, null, null], "nothing to say");
	const unread = Promise.resolve({ openai: "b" });
	assert.equal(loginsAtPickup(unread, { openai: "a" }), unread);
	assert.equal(loginOf({ logins: loginsAtPickup(unread, { openai: "a" }) }, "openai"), "");
	assert.equal(loginsAtPickup("chatgpt-b", { openai: "a" }), "chatgpt-b");
});

test("a default that moves right after a pickup first reads it leaves that whole attempt on the login it had, whoever picks the model", async () => {
	for (const [what, extra] of [["a named model", {}], ...PICKERS]) for (const to of ["b", null]) {
		const w = await world();
		// The worst moment: the first read of the file in the pickup is the last that has the old default.
		w.afterRead = () => { w.policy.bindings = to === null ? {} : { openai: "chatgpt-b", anthropic: "claude-b" }; };
		const { answer, ids } = await w.touched(() => run(w, "openai", { ...extra, attempts: 1 }));
		assert.equal(answer.end.outcome, "completed", `${what}: ${JSON.stringify([answer.end, answer.logs])}`);
		assert.deepEqual(ids.filter((id) => !Object.values(DEFAULTS).includes(id)), [], `${what}: nothing of the new default`);
		assert.equal(answer.logins[0].length, 1, `${what}: on a plan, not on a key`);
	}
});

test("a random pool job whose default moves between two attempts ends by its own reason, on neither login", async () => {
	const [, extra] = PICKERS[0];
	const w = await world();
	const ran = await run(w, "openai", { ...extra, container: async () => {
		w.policy.bindings = { openai: "chatgpt-b", anthropic: "claude-b" };
		throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false });
	} });
	assert.deepEqual([ran.handed.length, ran.end.outcome, ran.end.reason], [1, "policy", "auth-binding-changed"]);
});

test("a provider with no default stays off every plan, and a file that cannot be read refuses as it did", async () => {
	const none = await run(await world({ bindings: { anthropic: "claude-a" } }), "openai");
	assert.deepEqual([none.end.outcome, none.logins], ["completed", [[]]], "on its key, with another provider's default in the job");
	assert.equal(none.handed[0].job?.logins?.openai, undefined);
	const w = await world();
	w.policy.version = 3;
	const unread = await run(w, "openai");
	assert.deepEqual([unread.end.outcome, unread.end.reason, unread.handed.length], ["policy", "auth-policy-invalid", 0]);
	w.policy.version = 1;
	const transient = await run({ ...w, runtime: { ...w.runtime, defaults: async () => null } }, "openai");
	assert.deepEqual(transient.logins, [["chatgpt-a"]], "one that is there again a moment later is read then");
});

test("a deployment with only defaults writes and hands over what it did before a pickup read them", async () => {
	const left = async (strip) => {
		const w = await world();
		const { defaults: _defaults, ...rest } = w.runtime;
		const ran = await run(strip ? { ...w, runtime: rest } : w, "openai");
		// Another in every world, so taken out of both: the account group, the sign-in, what is made of them, and the wall clock.
		const plain = (value) => JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "uuid").replace(/[0-9a-f]{64}/g, "hash").replace(/"(startedAt|endedAt)":"[^"]+"/g, '"$1":"then"');
		return { records: plain(ran.records), logs: plain(ran.logs), said: plain(ran.said), snapshots: plain(ran.handed.map((args) => args.subscriptionAuth)), redis: plain([...w.redis.store].sort()), data: plain(ran.job.data) };
	};
	const now = await left(false);
	assert.deepEqual(now, await left(true));
	assert.equal(JSON.stringify(now).includes("logins"), false, "and no map of logins is in any of it");
});
