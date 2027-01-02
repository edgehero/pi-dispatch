// Issue #1605: the real sign-in store, quota store, runtime and processor over two logins of each provider, signed in on one host. The
// vendor's answers, Valkey and the container are fakes, and no network is used. Shared by job-logins and login-choice-pickup.
import { join } from "node:path";
import { createAuthService } from "../../src/auth-connections.mjs";
import { createAuthStore } from "../../src/auth-store.mjs";
import { makeProcessor } from "../../src/index.mjs";
import { loginOf, loginsAtPickup, withLogins } from "../../src/job-logins.mjs";
import { makeSubscriptionQuotaStore, normalizeSubscriptionQuotaError } from "../../src/subscription-quota.mjs";
import { boundSubscriptionProviders, makeSubscriptionRuntime, subscriptionIdentity } from "../../src/subscription-runtime.mjs";
import { modelSelectionRedis } from "./model-selection-redis.mjs";
import { tempDir } from "./temp-dir.mjs";

export const NOW = 1_800_000_000_000;
export const HOUR = 3_600_000;
export const CLAUDE = { provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "h" };
export const CHATGPT = { provider: "openai", adapter: "openai-chatgpt", ownerHost: "h" };
export const ROWS = [
	{ id: "claude-a", ...CLAUDE, root: "/opt/claude-a", digest: "a".repeat(64) }, { id: "claude-b", ...CLAUDE, root: "/opt/claude-b", digest: "b".repeat(64) },
	{ id: "chatgpt-a", ...CHATGPT }, { id: "chatgpt-b", ...CHATGPT },
];
export const DEFAULTS = { anthropic: "claude-a", openai: "chatgpt-a" };
export const TWO = [["anthropic", "claude-a", "claude-b"], ["openai", "chatgpt-a", "chatgpt-b"]];
export const API = { anthropic: { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" }, openai: { api: "openai-responses", baseUrl: "https://api.openai.com/v1" } };
export const MODEL = { anthropic: "claude-opus-5-5", openai: "gpt-6.1-sol" };
export const refOf = (provider) => `${provider}/${MODEL[provider]}`;
export const plan = (used, extra = false) => ({ five_hour: { utilization: used, resets_at: new Date(NOW + 5 * HOUR).toISOString() }, seven_day: { utilization: 10, resets_at: new Date(NOW + 90 * HOUR).toISOString() }, extra_usage: { is_enabled: extra } });
export const jobOf = (provider, logins) => withLogins({ provider, model: MODEL[provider], models: [refOf(provider)] }, logins);
export const refused = (provider) => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, turns: 1, tokens: { input: 1, output: 0, cost: 0, metered: true, calls: 1, sessions: 1 }, providerFailure: { kind: "quota-exhausted", subscriptionProvider: provider, ...(provider === "openai" ? { subscriptionCode: "usage_limit_reached", resetAt: NOW + 5 * HOUR } : {}) } });

export async function world({ rows = ROWS, bindings = DEFAULTS, host = "h", signIn = rows.filter((row) => row.ownerHost === host).map((row) => row.id), reserve = null, redis = modelSelectionRedis(), credits = null, optionalModels = null, optionalNamed = () => null } = {}) {
	/** What the world is made of; `afterRead`, when set, runs after each read of the connections file. */
	const made = {};
	const policy = { version: rows.some((row) => row.credit) ? 2 : 1, connections: rows, bindings: { ...bindings } };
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
		async usage({ access }) { return note(idIn(access), plan(used[idIn(access)] ?? 20, made.extra === idIn(access))); },
	};
	const auth = createAuthService({ readPolicy: () => { const read = structuredClone(policy); made.afterRead?.(); return read; }, host, now, store, adapters: { "openai-chatgpt": adapter, "pi-anthropic-oauth@0.3.6": adapter } });
	for (const id of signIn) await auth.login(id);
	const quota = makeSubscriptionQuotaStore({ redis, now });
	const watched = Object.fromEntries(Object.entries(quota).map(([name, fn]) => [name, (identity, ...rest) => note(identity.connectionId, fn(identity, ...rest))]));
	// Issue #1606: the credits of these logins, made over this world's sign-in service (plan-credit-runtime.mjs), or none.
	const planCredits = credits === null ? null : credits({ auth, now });
	const runtime = makeSubscriptionRuntime({ auth, quota: watched, ...(planCredits ? { credits: planCredits } : {}), now, quotaReservePercent: reserve, optionalModels, optionalNamed, lookup: (provider) => API[provider], packageRootFor: (_adapter, login) => note(login, policy.connections.filter((row) => row.id === login).map(({ root, digest }) => ({ root, digest }))[0] ?? null) });
	/** The logins `step` read or wrote anything of. */
	const touched = async (step) => { seen.clear(); const answer = await step(); return { answer, ids: [...seen].sort() }; };
	const identity = async (provider, id) => subscriptionIdentity(await auth.check(provider, { login: id }));
	/** A refusal with no reset, six hours old: the next job on that login claims its one retest. */
	const blocked = async (id) => quota.record(await identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429 }, { observedAt: clock.at - 6 * HOUR }));
	const trialOf = async (id) => JSON.parse([...redis.store].find(([, value]) => value.includes(`"${id}"`))?.[1] ?? "null")?.trial ?? null;
	return Object.assign(made, { policy, auth, store: kept, quota, runtime, planCredits, redis, clock, used, touched, identity, blocked, trialOf });
}

/** One job through the worker's own processor, run as the queue does: again while its attempts throw. */
export async function run(w, provider, { logins, data = {}, deps = {}, container = async () => ({ code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false }), attempts = 2, options = {}, queueName = "github", attemptsMade = 0, id = "gh-1" } = {}) {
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
			subscriptionRuntime: w.runtime, ...(w.planCredits ? { planCredits: w.planCredits } : {}),
			...(logins === undefined ? {} : { loginSource: async () => ({ logins: loginsAtPickup(logins, await w.runtime.defaults()), why: {}, chosen: {}, pinned: false, from: null }) }),
			...deps,
		},
	});
	const job = { queueName, id, timestamp: NOW, attemptsMade, name: "github", opts: { attempts }, data: { kind: "github", repo: "org/repo", provider, model: MODEL[provider], models: [refOf(provider)], target: { type: "issue", number: 1 }, ...data }, moveToDelayed: async (until) => out.moved.push(until), updateData: async (next) => { job.data = next; } };
	for (; job.attemptsMade < attempts; job.attemptsMade++) {
		out.end = await processor(job, "lock", new AbortController().signal).catch((error) => error);
		if (!(out.end instanceof Error) || out.end.name === "DelayedError") break;
	}
	return { ...out, job, logins: out.handed.map((args) => (args.subscriptionAuth ?? []).map((snapshot) => snapshot.connectionId)) };
}
