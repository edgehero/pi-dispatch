import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { runAuth } from "../src/auth-cli.mjs";
import { createAuthService } from "../src/auth-connections.mjs";
import { authError, createAuthStore } from "../src/auth-store.mjs";
import { makeCredentialRefresher } from "../src/credential-refresh.mjs";
import { subscriptionAuthValue } from "../src/env-allowlist.mjs";
import { makeProcessor } from "../src/index.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { makeSubscriptionQuotaStore } from "../src/subscription-quota.mjs";
import { makeSubscriptionRuntime, subscriptionIdentity } from "../src/subscription-runtime.mjs";
import { publishSubscriptionStatus } from "../src/subscription-status.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1592: another sign-in on a connection while a job runs. The generation rises for it as it does for a renewal, and
// the account group stays, so the sign-in's own id says which it was. The real sign-in store, quota store, runtime and
// processor; the vendor's answers, Valkey and the container are fakes, and no network is used.

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const policy = {
	version: 1,
	connections: [{ id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "h", root: "/opt/claude", digest: "a".repeat(64) }, { id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "h" }],
	bindings: { anthropic: "claude", openai: "chatgpt" },
};
const API = { anthropic: { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" }, openai: { api: "openai-responses", baseUrl: "https://api.openai.com/v1" } };
const MODEL = { anthropic: "claude-opus-5-5", openai: "gpt-6.1-sol" };
const plan = (used) => ({ five_hour: { utilization: used, resets_at: new Date(NOW + 5 * HOUR).toISOString() }, seven_day: { utilization: 10, resets_at: new Date(NOW + 90 * HOUR).toISOString() }, extra_usage: { is_enabled: false } });

/** `account`: who a sign-in at this moment signs in as. Each account has a plan of its own, and a bearer that names it. */
function world() {
	const store = createAuthStore({ dir: join(tempDir("sign-in-"), "private") });
	const vendor = { account: "a", used: { a: 20, b: 20 }, minted: 0, clock: NOW };
	const mint = (provider, account) => ({ access: `${provider === "anthropic" ? "sk-ant-oat01-" : ""}${account}-token-${++vendor.minted}`, refresh: `${account}-refresh-${vendor.minted}`, expires: vendor.clock + 3 * HOUR });
	const adapter = {
		async validate() {},
		async login({ connection }) { return mint(connection.provider, vendor.account); },
		async refresh({ credential, connection }) { if (vendor.refuses) throw authError("auth-provider-refused"); return mint(connection.provider, credential.refresh.split("-")[0]); },
		async usage({ access }) { return plan(vendor.used[access.replace("sk-ant-oat01-", "").split("-")[0]]); },
	};
	const now = () => vendor.clock;
	const auth = createAuthService({ policy, host: "h", now, store, adapters: { "openai-chatgpt": adapter, "pi-anthropic-oauth@0.3.6": adapter } });
	const redis = modelSelectionRedis();
	const quota = makeSubscriptionQuotaStore({ redis, now });
	const runtime = makeSubscriptionRuntime({ auth, quota, now, lookup: (provider) => API[provider], packageRootFor: () => ({ root: "/opt/claude", digest: "a".repeat(64) }) });
	/** One job whose container answers `refusal` after `during`, run as the queue does: again while its attempts throw. */
	async function run(provider, { during, refusal }) {
		const said = [], logs = [], records = [], handed = [];
		let starts = 0;
		const processor = makeProcessor({
			redis, cancelJob: () => {}, stopContainer: () => {}, now, recordRun: (record) => records.push(record),
			getSettings: () => ({ provider, model: MODEL[provider], maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
			modelEndpoints: () => [], overlayModels: () => null,
			deps: {
				imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "subscriptionAuth"] }), now: new Date(NOW), mintToken: async () => "token", isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async (_job, text) => said.push(text), log: (event, fields) => logs.push([event, fields]),
				runContainer: async (args) => { starts++; handed.push(args); if (starts === 1) await during(); return { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true, turns: 2, tokens: { input: 1, output: 1, cost: 0.1, metered: true, calls: 1, sessions: 1 }, providerFailure: { subscriptionProvider: provider, ...refusal } }; },
				subscriptionRuntime: runtime,
			},
		});
		const job = { queueName: "github", id: "gh-1", timestamp: NOW, attemptsMade: 0, name: "github", opts: { attempts: 2 }, data: { kind: "github", repo: "org/repo", provider, model: MODEL[provider], models: [`${provider}/${MODEL[provider]}`], target: { type: "issue", number: 1 } }, moveToDelayed: async () => {}, updateData: async (next) => { job.data = next; } };
		let end;
		for (; job.attemptsMade < 2; job.attemptsMade++) {
			end = await processor(job, "lock", new AbortController().signal).catch((error) => error);
			if (!(end instanceof Error)) break;
		}
		return { starts, end, said, logs, records, handed };
	}
	const row = async (provider) => auth.check(provider, {});
	return { store, vendor, auth, quota, redis, runtime, run, row, status: async (provider) => quota.read(subscriptionIdentity(await row(provider))) };
}
/** What a throttle of a Claude attempt that started under `snapshot` says: nothing where its plan was read and has room. */
const throttled = (w, snapshot) => w.runtime.observe({ provider: "anthropic", model: MODEL.anthropic, models: [`anthropic/${MODEL.anthropic}`] }, { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: { kind: "rate-limited", subscriptionProvider: "anthropic" } }, [{ ...snapshot, ownerHost: "h" }]);
const CLAUDE = { kind: "rate-limited" };
const CHATGPT = { kind: "quota-exhausted", subscriptionCode: "usage_limit_reached", resetAt: NOW + 5 * HOUR };

test("another account signed in while a job runs: its room is not the first account's, so one container, and it stays open", async () => {
	for (const [provider, id, refusal] of [["anthropic", "claude", CLAUDE], ["openai", "chatgpt", CHATGPT]]) {
		const w = world();
		await w.auth.login(id);
		const before = await w.row(provider);
		const ran = await w.run(provider, { refusal, during: async () => { w.vendor.used.a = 100; w.vendor.account = "b"; await w.auth.login(id); } });
		assert.equal(ran.starts, 1, `${provider}: one container`);
		assert.deepEqual([ran.end.outcome, ran.end.reason], ["failed", "subscription-limit-after-tools"], provider);
		const after = await w.row(provider);
		assert.equal(after.accountGroup, before.accountGroup, "the quota's key stays, so nothing else tells the two apart");
		assert.notEqual(after.signInId, before.signInId);
		assert.equal((await w.status(provider)).state === "exhausted", false, `${provider}: the refusal is not the second account's`);
		assert.equal((await w.runtime.prepare({ provider, model: MODEL[provider], models: [`${provider}/${MODEL[provider]}`] }, { deadlineAt: NOW + HOUR, attemptId: "next:0:0" })).ok, true, `${provider}: it takes the next job`);
	}
});

test("the same account signed in again while a job runs cannot be told from another one, so the job ends", async () => {
	const w = world();
	await w.auth.login("claude");
	const ran = await w.run("anthropic", { refusal: CLAUDE, during: () => w.auth.login("claude") });
	assert.deepEqual([ran.starts, ran.end.reason], [1, "subscription-limit-after-tools"]);
});

test("a token renewed while a job runs is the same sign-in: the plan is read under it, and the job ends whatever it shows", async () => {
	// Since issue #1845 room in the plan starts it no second time: the tools ran.
	for (const used of [20, 100]) {
		const w = world();
		await w.auth.login("claude");
		const before = await w.row("anthropic");
		const ran = await w.run("anthropic", { refusal: CLAUDE, during: async () => {
			w.vendor.used.a = used;
			w.vendor.clock += 2.5 * HOUR;
			assert.equal((await w.auth.prepareSnapshot("anthropic", { deadlineAt: w.vendor.clock + HOUR })).ok, true);
		} });
		const after = await w.row("anthropic");
		assert.deepEqual([after.signInId, after.generation], [before.signInId, before.generation + 1], "renewed, and the same sign-in");
		assert.deepEqual([ran.starts, ran.end.reason], [1, "subscription-limit-after-tools"], `${used}% used`);
	}
});

test("a running job is handed a renewed token, and goes on after a new sign-in", async () => {
	const w = world();
	await w.auth.login("claude");
	const at = { deadlineAt: NOW + HOUR };
	const started = (await w.runtime.prepare({ provider: "anthropic", model: MODEL.anthropic, models: [`anthropic/${MODEL.anthropic}`] }, { ...at, attemptId: "a:0:0" })).snapshots[0];
	assert.equal(await w.runtime.validate([started]), true);
	// A sibling renews it: `current` hands that on, and `extend` moves the deadline under it.
	await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + 2.95 * HOUR });
	const next = await w.runtime.current(started);
	assert.equal(next.generation, started.generation + 1);
	assert.equal((await w.runtime.extend(started, { deadlineAt: NOW + 1.5 * HOUR })).deadlineAt, NOW + 1.5 * HOUR);
	w.vendor.account = "b";
	await w.auth.login("claude");
	assert.equal(await w.runtime.validate([next]), false, "the start's own check compares the generation, which is stricter");
	const after = await w.runtime.current(next);
	assert.equal(after.generation, next.generation + 1);
	assert.match(Object.values(after.env)[0], /b-token/, "whoever signed in: nothing tells it from the same account");
	assert.equal((await w.runtime.extend(next, { deadlineAt: NOW + 1.5 * HOUR })).deadlineAt, NOW + 1.5 * HOUR);
	// Its next limit is judged against the sign-in the attempt started under: not ruled out, and not recorded.
	assert.deepEqual(await throttled(w, started), { limitStands: true });
	assert.equal((await w.status("anthropic")).probeRequired, false);
});

test("a run goes on after the sign-in that mends a refused renewal", async () => {
	const w = world();
	await w.auth.login("claude");
	const started = (await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + HOUR })).snapshot;
	w.vendor.refuses = true;
	w.vendor.clock += 2.5 * HOUR;
	const lease = { ...started, deadlineAt: w.vendor.clock + 10 * 60_000 };
	const until = { deadlineAt: w.vendor.clock + HOUR };
	assert.equal(await w.runtime.extend(lease, until), null);
	assert.equal((await w.auth.status())[0].state, "reauth-required");
	await w.auth.login("claude");
	const next = await w.runtime.extend(lease, until);
	assert.deepEqual([next.deadlineAt, next.generation > started.generation], [until.deadlineAt, true]);
});

test("a sign-in of an older release has no id: the same on both sides, and another one beside a sign-in of this release", async () => {
	const w = world();
	await w.auth.login("claude");
	const strip = () => w.store.transaction("claude", async ({ signIn, ...saved }, write) => write(saved));
	await strip();
	const started = (await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + HOUR })).snapshot;
	assert.equal(started.signInId, null);
	await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + 2.95 * HOUR });
	const renewed = await w.row("anthropic");
	assert.deepEqual([renewed.generation, renewed.signInId], [started.generation + 1, null], "a renewal makes no id up");
	assert.equal(await throttled(w, started), undefined, "none on either side: the plan is read");
	await w.auth.login("claude");
	assert.deepEqual(await throttled(w, started), { limitStands: true }, "an id on one side alone");
	const named = (await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + HOUR })).snapshot;
	assert.equal(await throttled(w, named), undefined);
	await strip();
	assert.deepEqual(await throttled(w, named), { limitStands: true }, "and on the other");
});

test("an older worker keeps the field as it is when it signs in or renews: the id then names nothing", async () => {
	const w = world();
	await w.auth.login("claude");
	const first = await w.row("anthropic");
	assert.match(first.signInId, /^[a-f0-9-]{36}$/);
	// Its login and its renewal both spread the saved row, write a credential and raise the generation.
	await w.store.transaction("claude", async (saved, write) => write({ ...saved, generation: saved.generation + 1, credential: { ...saved.credential, access: "sk-ant-oat01-b-token-9" } }));
	assert.equal((await w.row("anthropic")).signInId, null);
	// The next renewal here does not bring it back, nor does an edited one pass.
	await w.auth.prepareSnapshot("anthropic", { deadlineAt: NOW + 2.95 * HOUR });
	assert.equal((await w.row("anthropic")).signInId, null);
	await w.store.transaction("claude", async (saved, write) => write({ ...saved, signIn: { id: "person@example.com", generation: saved.generation } }));
	assert.equal((await w.row("anthropic")).signInId, null);
	// A sign-out takes it, and the next sign-in has one of its own.
	await w.auth.logout("claude");
	assert.equal((await w.auth.status())[0].signInId, null);
	await w.auth.login("claude");
	assert.notEqual((await w.row("anthropic")).signInId, first.signInId);
});

test("a retest's trial is settled under a renewed token, and not after another sign-in", async () => {
	for (const [change, expected] of [["renewed", [{ provider: "openai", trial: "cleared" }]], ["signed in", []]]) {
		const w = world();
		const job = { provider: "openai", model: MODEL.openai, models: [`openai/${MODEL.openai}`] };
		await w.auth.login("chatgpt");
		const { snapshots } = await w.runtime.prepare(job, { deadlineAt: NOW + HOUR, attemptId: "a:0:0" });
		assert.deepEqual(await w.runtime.observe(job, { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: { kind: "quota-exhausted", subscriptionProvider: "openai", subscriptionCode: "usage_limit_reached" } }, snapshots), { quotaExhausted: true });
		w.vendor.clock += 6 * HOUR;
		const retest = await w.runtime.prepare(job, { deadlineAt: w.vendor.clock + HOUR, attemptId: "a:1:0" });
		assert.equal(retest.ok, true);
		if (change === "renewed") { w.vendor.clock += 2.5 * HOUR; await w.auth.prepareSnapshot("openai", { deadlineAt: w.vendor.clock + HOUR }); }
		else { w.vendor.account = "b"; await w.auth.login("chatgpt"); }
		assert.deepEqual(await w.runtime.settleTrial(job, { code: 0, exitLineCode: 0, exitAuth: "verified", tokens: { metered: true, calls: 1 }, usage: { v: 1, truncated: 0, models: [{ provider: "openai", model: MODEL.openai, calls: 1, output: 5 }] } }, retest.snapshots, { attemptId: "a:1:0" }), expected, change);
	}
});

test("the id stays in the worker: not in the published status, the CLI, a record, a comment, a log line, Valkey, the container or its drop", async () => {
	const w = world();
	await w.auth.login("claude");
	const ids = [(await w.row("anthropic")).signInId];
	const ran = await w.run("anthropic", { refusal: CLAUDE, during: async () => { await w.auth.login("claude"); ids.push((await w.row("anthropic")).signInId); } });
	const snapshots = ran.handed[0].subscriptionAuth;
	assert.equal(snapshots[0].signInId, ids[0], "the worker itself holds it");
	await publishSubscriptionStatus(w.redis, "h", w.runtime);
	const printed = [];
	const options = { write: (text) => printed.push(text), writeErr: (text) => printed.push(text), configure: () => ({ auth: w.auth, runtime: w.runtime, quota: w.quota }), configFn: () => ({ authConnectionsFile: "/policy.json", valkeyUrl: "redis://localhost", workerName: "h" }), redisFn: () => ({ quit: async () => {} }), interaction: { prompt() {}, notify() {} } };
	for (const args of [["status"], ["login", "claude"], ["usage", "claude"]]) assert.equal(await runAuth(args, options), 0, args[0]);
	ids.push((await w.row("anthropic")).signInId);
	const drops = [];
	const refresher = makeCredentialRefresher({ dir: "/drop", subscriptions: snapshots, extend: async (lease) => ({ ...lease, deadlineAt: lease.deadlineAt + 30 * 60_000 }), now: () => snapshots[0].deadlineAt - 3 * 60_000, write: (...args) => { drops.push(args); return true; } });
	await refresher.check();
	refresher.stop();
	assert.ok(drops.length > 0, "a drop was written");
	const out = { records: ran.records.map((record) => buildRecord(record)), said: ran.said, logs: ran.logs, valkey: [...w.redis.store], printed, container: subscriptionAuthValue(snapshots), drops };
	assert.equal(ids.filter(Boolean).length, 3);
	for (const [where, value] of Object.entries(out)) {
		const text = JSON.stringify(value);
		assert.ok(text.length > 20, where);
		for (const id of ids) assert.equal(text.includes(id), false, where);
		assert.doesNotMatch(text, /signIn/, where);
	}
});
