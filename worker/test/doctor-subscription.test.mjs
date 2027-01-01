import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { collectChecks, runDoctor } from "./helpers/doctor.mjs";
import { loadsMadeForPi, doctorSubscriptionCredentials, subscriptionCredentialCheck, listedProviderCredentialChecks, notionalCapChecks, notionalChatgptChecks, smallJobsOnLoginChecks, antigravityChecks, defaultReadAgentStandings, otherAgentChecks, notionalRoute, WORKER_SERVICE_KEYS } from "../src/doctor.mjs";
import { FIELD_SEP } from "../src/image-preflight.mjs";
import { TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

const instant = 1_800_000_000_000;
const now = () => instant;
const env = { PI_PROVIDER: "openai", PI_MODEL: "gpt-5.5", PI_WORKER_NAME: "owner-a", PI_AUTH_CONNECTIONS_FILE: "connections.json", PI_AUTH_STORE_DIR: "private", GITHUB_AUTH_SOURCE: "invalid-forge-value" };
const ready = { ok: true, managed: true, provider: "openai", id: "selected", ownerHost: "owner-a", expiresAt: instant - 1, credential: "never-print-credential", subject: "never-print-subject" };
function missingBinary() {
	const child = new EventEmitter();
	child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough(); child.kill = () => {};
	queueMicrotask(() => child.emit("error", Object.assign(new Error("not installed"), { code: "ENOENT" })));
	return child;
}

test("doctor builds only the local auth subset despite broken forge config, with no renewal or network", async () => {
	const root = tempDir("doctor-sub-auth-");
	let checks = 0;
	const metadata = await doctorSubscriptionCredentials(env, { cwd: root, home: root, now, configure({ config, redis, now: clock }) {
		assert.equal(redis, null);
		assert.equal(clock, now);
		assert.equal(config.authConnectionsFile, join(root, "connections.json"));
		assert.equal(config.authStoreDir, join(root, "private"));
		assert.equal(config.workerName, "owner-a");
		assert.equal(config.github, undefined);
		return { auth: { async check() { checks++; return ready; }, async login() { throw new Error("login forbidden"); }, async prepareSnapshot() { throw new Error("refresh forbidden"); }, async usage() { throw new Error("network forbidden"); } } };
	} });
	assert.equal((await metadata.check("openai")).ok, true);
	assert.equal((await metadata.check("openai")).ok, true);
	assert.equal(checks, 1, "one cached read-only check per provider");
	const line = subscriptionCredentialCheck("openai", ready);
	assert.equal(line.ok, true, "expired access remains renewable, rather than requiring sign-in");
	assert.match(line.label, /owner owner-a/);
	assert.doesNotMatch(JSON.stringify(line), /never-print/);
});

test("doctor keeps one answer a login, so a named one is never answered with the default's (issue #1605)", async () => {
	const root = tempDir("doctor-sub-logins-");
	const asked = [];
	const metadata = await doctorSubscriptionCredentials(env, { cwd: root, home: root, now, configure: () => ({ auth: { async check(provider, options) { asked.push([provider, options]); return { ok: true, managed: true, id: options.login ?? "default" }; } } }) });
	const answers = [];
	for (const login of [undefined, "two", undefined, "two"]) answers.push((await metadata.check("openai", login === undefined ? undefined : { login })).id);
	assert.deepEqual(answers, ["default", "two", "default", "two"]);
	assert.deepEqual(asked, [["openai", { login: undefined, readOnly: true }], ["openai", { login: "two", readOnly: true }]], "each once, and read-only");
	assert.match(subscriptionCredentialCheck("openai", { ok: false, managed: true, reason: "auth-connection-missing" }).label, /is not in this host's connections file for that provider/);
});

test("doctor reports closed subscription states and never recommends an API key for a selected binding", () => {
	for (const reason of ["auth-reauth-required", "auth-refresh-uncertain", "auth-adapter-unpinned", "auth-owner-host", "provider-secret-and-path"]) {
		const line = subscriptionCredentialCheck("openai", { ...ready, ok: false, reason });
		assert.equal(line.ok, false);
		assert.doesNotMatch(JSON.stringify(line), /never-print|provider-secret-and-path|API key|OPENAI_API_KEY/);
		if (reason === "auth-owner-host") assert.equal(line.warn, true);
		if (reason === "auth-reauth-required") assert.match(line.fix, /auth login selected/);
	}
});

test("issue #1397: doctor names a Google AI Ultra row's two refusals by their fields, and a selected connection as any other's", () => {
	for (const [reason, label, fix] of [
		["auth-policy-google-client", /Google AI Ultra connection whose `client` is missing or malformed/, /"pi".*own Google Desktop client/],
		["auth-policy-next-terms", /list of next logins without `acceptsNextLoginTerms: true`/, /terms of the plans.*acceptsNextLoginTerms: true/],
		["auth-policy-unpaid-terms", /without `acceptsGoogleUnpaidServicesTerms: true`/, /Unpaid Services terms.*acceptsGoogleUnpaidServicesTerms: true/],
	]) {
		const line = subscriptionCredentialCheck("google-ai-ultra", { ...ready, provider: "google-ai-ultra", ok: false, reason });
		assert.equal(line.ok, false);
		assert.match(line.label, label, reason);
		assert.match(line.fix, fix, reason);
	}
	// Since the plan's job path the connection's words are every route's: selected and renewed before admitted jobs, and
	// a capability refusal says nothing of a plan that cannot run jobs (it can).
	const selected = subscriptionCredentialCheck("google-ai-ultra", { ...ready, provider: "google-ai-ultra", ok: true });
	assert.equal(selected.ok, true);
	assert.match(selected.label, /^Subscription credential selected \(google-ai-ultra\).*the host renews access before admitted jobs$/);
	for (const provider of ["google-ai-ultra", "openai"]) {
		const line = subscriptionCredentialCheck(provider, { ...ready, provider, ok: false, reason: "auth-capability-unsupported" });
		assert.match(line.label, /has unavailable credential metadata$/, provider);
		assert.doesNotMatch(JSON.stringify(line), /cannot run jobs|Gemini API key/, provider);
	}
});

test("unreadable subscription policy fails loudly while an unset policy preserves ordinary credentials", async () => {
	const ordinary = await doctorSubscriptionCredentials({});
	assert.deepEqual(await ordinary.check("openai"), { ok: true, managed: false });
	const unavailable = await doctorSubscriptionCredentials(env, { configure() { throw new Error("private/path and token"); } });
	assert.deepEqual(await unavailable.check("openai"), { ok: false, managed: true, reason: "auth-policy-invalid" });
});

test("allowed-model credential diagnostics defer managed providers to their explicit subscription verdict", () => {
	const subjects = [{ label: "trigger 1", main: { provider: "anthropic", id: "m" }, list: [{ provider: "anthropic", id: "m" }, { provider: "openai", id: "n" }], secretNames: [] }];
	const options = { candidatesOf: () => ["OPENAI_API_KEY"] };
	assert.equal(listedProviderCredentialChecks(subjects, options).length, 1);
	assert.deepEqual(listedProviderCredentialChecks(subjects, { ...options, subscriptionChecks: new Map([["openai", ready]]) }), []);
	assert.deepEqual(listedProviderCredentialChecks(subjects, { ...options, subscriptionChecks: new Map([["openai", { ok: false, managed: true, reason: "auth-reauth-required" }]]) }), []);
	assert.ok(WORKER_SERVICE_KEYS.includes("PI_AUTH_CONNECTIONS_FILE"));
	assert.ok(WORKER_SERVICE_KEYS.includes("PI_AUTH_STORE_DIR"));
});

test("actual doctor collection selects subscription metadata instead of its legacy API-key failure", async () => {
	const root = tempDir("doctor-sub-collect-");
	const checks = await collectChecks(env, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: () => false, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, subscriptionFactory: () => ({ auth: { async check(provider) { return provider === "openai" ? ready : { ok: true, managed: false }; } } }) });
	const line = checks.find((row) => row.id === "provider.key");
	assert.equal(line.ok, true);
	assert.match(line.label, /Subscription credential selected/);
	assert.doesNotMatch(JSON.stringify(line), /set OPENAI_API_KEY|never-print/);
});

test("issue #1841: doctor names Antigravity where it is on this host and nothing shows its limits, as a hint, and a path that names no program as a warning", async () => {
	const at = (value, found, there = () => false) => antigravityChecks(value === undefined ? {} : { PI_ANTIGRAVITY_BIN: value }, { find: () => found, there });
	assert.deepEqual(at(undefined, null), [], "a host without it has no line more");
	assert.deepEqual(at("", "/home/me/.local/bin/agy"), [{ ok: true, label: "Antigravity is on this host (/home/me/.local/bin/agy), and its limits are not shown yet: to show them, put PI_ANTIGRAVITY_BIN=/home/me/.local/bin/agy in the worker's .env and start the worker again" }]);
	assert.match(at(undefined, "/home/it's me/agy")[0].label, /put PI_ANTIGRAVITY_BIN, with that path, in the worker's \.env/);
	assert.deepEqual(at("/opt/agy", "/home/me/agy", () => true), [], "one that is there is what the page shows");
	const wrong = at("/opt/agy", "/home/me/My Tools/agy")[0];
	assert.deepEqual([wrong.ok, wrong.warn], [false, true]);
	assert.match(wrong.label, /^PI_ANTIGRAVITY_BIN names \/opt\/agy, and no program that this account can run is there/);
	assert.match(wrong.fix, /^put PI_ANTIGRAVITY_BIN='\/home\/me\/My Tools\/agy' in the worker's \.env in its place, and start the worker again/);
	assert.match(at("/opt/agy", null)[0].fix, /^correct it in the worker's \.env, or take it out, and start the worker again/);
	assert.deepEqual(at("agy", "/home/me/agy"), [], "another shape has a line of its own");
	// Wired, and nothing is started for it.
	const started = [], root = tempDir("doctor-agy-");
	const checks = await collectChecks({ PATH: "" }, { cwd: root, home: root, out() {}, spawn: (bin, args) => { started.push(String(bin)); return missingBinary(); }, fileExists: () => false, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, findAntigravity: () => "/home/me/agy" });
	assert.equal(checks.filter((row) => row.label.startsWith("Antigravity is on this host")).length, 1);
	assert.ok(started.every((bin) => !bin.includes("agy")), started.join());
});

test("issue #1843: where the triggers file gives another agent work, doctor says how this host stands with it, and nothing of it anywhere else", async () => {
	const of = (state) => otherAgentChecks([{ agent: "antigravity", state }])[0];
	assert.deepEqual([of("ready").ok, of("trial-needed").ok], [true, true], "one that is tried out first is no fault");
	assert.match(of("trial-needed").label, /before its first job, which waits for that\. It costs nothing/);
	for (const [state, why, reason, fix] of [["signed-out", /^nobody signed in to Antigravity for jobs on this host/, "agent-signed-out", /pi-dispatch agent sign-in antigravity here/], ["trial-failed", /did not pass its trial/, "agent-trial-failed", /pi-dispatch agent try antigravity/], ["address-blocked", /^a blocklist here closes an address that Antigravity needs/, "agent-address-blocked", /take it out of egress-blocklist\.conf or Network/], ["no-venue", /needs Docker or Podman/, "agent-venue-unsupported", /let another host take them/]]) {
		const line = of(state);
		assert.deepEqual([line.ok, line.warn], [false, true], state);
		assert.match(line.label, why); assert.ok(line.label.endsWith(`so a job with it is refused here (${reason})`), line.label); assert.match(line.fix, fix); assert.match(line.fix, /or choose pi for its models on Spend, Models$/);
	}
	// Ready, and still no agent for a job that loads what only pi can (the pickup's own rule).
	const loads = otherAgentChecks([{ agent: "antigravity", state: "ready", loads: true }])[0];
	assert.ok(loads.ok && /refused here \(agent-guarantee-missing\), and "packages": false on its automation leaves them out$/.test(loads.label), loads.label);
	assert.ok(!of("ready").label.includes("packages"));
	const overlay = tempDir("doctor-overlay-"), loaded = (env = {}) => loadsMadeForPi({ PI_GLOBAL_PI_DIR: overlay, ...env });
	assert.deepEqual([loadsMadeForPi({}), loaded()], [false, false]);
	mkdirSync(join(overlay, "extensions")); writeFileSync(join(overlay, "extensions", "guard.ts"), "export default () => {};");
	assert.deepEqual([loaded(), loaded({ PI_GLOBAL_ALLOW_EXTENSIONS: "0" })], [true, false]);
	// Asked only for the agents that the file names, in each of the places it can.
	const google = "google-ai-ultra/gemini-4-neon", rule = (run) => ({ on: { type: "cron", id: "tidy", pattern: "0 9 * * 1" }, run: { kind: "github", repository: "acme/web", flow: "tidy", task: "Tidy it.", provider: "google-ai-ultra", model: "gemini-4-neon", ...run } }), split = { strategy: "random", candidates: [google], agents: { [google]: { pi: 1, antigravity: 1 } } };
	const asked = async (document) => {
		const root = tempDir("doctor-other-agent-"), said = []; writeFileSync(join(root, "triggers.json"), JSON.stringify(document));
		const checks = await collectChecks({ PATH: "" }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: existsSync, probeValkey: async () => true, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, readAgentStandings: async (_url, { agents }) => { said.push(agents); return agents.map((agent) => ({ agent, state: "signed-out" })); } });
		return [said, checks.filter((row) => /Antigravity for jobs/.test(row.label)).length];
	};
	const V = TRIGGERS_FILE_VERSION;
	assert.deepEqual(await asked({ version: V, triggers: [rule({})] }), [[], 0]);
	assert.deepEqual(await asked({ version: V, modelAgents: { "google-ai-ultra": "antigravity" }, triggers: [rule({})] }), [[["antigravity"]], 1]);
	assert.deepEqual(await asked({ version: V, triggers: [rule({ provider: undefined, model: undefined, models: [google], modelSelection: split })] }), [[["antigravity"]], 1]);
	assert.deepEqual(await asked({ version: V, modelPools: { default: { gemini: { candidates: split.candidates, agents: split.agents } } }, triggers: [rule({})] }), [[["antigravity"]], 1]);
	// And with no store that answers, nothing is claimed.
	assert.deepEqual(await defaultReadAgentStandings(null, { env: {}, cwd: "/", home: "/", image: "x", agents: ["antigravity"] }), []);
	assert.deepEqual(await defaultReadAgentStandings("redis://127.0.0.1:1", { env: {}, cwd: "/", home: "/", image: "x", agents: ["antigravity"] }), []);
});

test("issue #1840: with a login as the default, doctor names a job image that makes no small job on it, and says nothing of a new one, of one that is missing, or with an API key", async () => {
	const answering = (caps) => (bin, args) => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: null, kill() {} });
		setImmediate(() => {
			if (caps !== null) child.stdout.emit("data", Buffer.from(`sha256:abc${FIELD_SEP}1.12.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`));
			child.emit("close", caps === null ? 1 : 0);
		});
		return child;
	};
	const ask = (caps, bins = ["docker"]) => smallJobsOnLoginChecks({ provider: "anthropic", image: "pi-job:5.9.1", bins, spawn: answering(caps) });
	assert.deepEqual(await ask("exitAuth,goalsDraft"), [{ ok: false, warn: true, label: "The job image pi-job:5.9.1 makes no small job on a login: with anthropic as the default, a look at the goals and every draft of pi is refused here (job-image-login-alone-unsupported)", fix: "rebuild or pull the job image of this release (docs/job-image.md), or choose a default model that an API key pays for" }]);
	assert.deepEqual(await ask("exitAuth,goalsDraft,loginAlone"), []);
	assert.deepEqual(await ask(null), [], "a missing image has its own line");
	assert.deepEqual(await ask("exitAuth", []), [], "no runtime answers");
	const collect = (managed) => collectChecks({ ...env, OPENAI_API_KEY: "made-up" }, { cwd: tempDir("doctor-small-"), home: tempDir("doctor-small-home-"), out() {}, spawn: answering("exitAuth"), fileExists: () => false, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: "/nowhere", wallClock: now, subscriptionFactory: () => ({ auth: { async check() { return managed ? { ok: true, managed: true, provider: "openai", connectionId: "chatgpt" } : { ok: true, managed: false }; }, async status() { return []; } } }) });
	const named = (checks) => checks.filter((row) => row.label.includes("makes no small job on a login")).length;
	assert.equal(named(await collect(true)), 1);
	assert.equal(named(await collect(false)), 0);
});

test("issue #1057: doctor names each ChatGPT connection this host owns with no extraUsageCreditMicros as notional, as a fact, and says how to keep purchased credits counted", async () => {
	const status = { provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner-a", active: true, state: "connected", extraUsageCreditMicros: null };
	const label = (id) => `ChatGPT connection ${id} sets no extraUsageCreditMicros, so its calls are notional: they leave the job cost cap and every dollar window. If the account has purchased credits, set extraUsageCreditMicros on this connection in the auth connections file to keep its calls counted`;
	const rows = [
		{ ...status, id: "chatgpt-main" },
		{ ...status, id: "chatgpt-paid", extraUsageCreditMicros: 400_000 },
		{ ...status, id: "chatgpt-far", ownerHost: "owner-b", state: "other-host" },
		{ ...status, id: "chatgpt-unstaged", state: "adapter-unavailable" },
		{ ...status, id: "/private/path" },
		{ ...status, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", id: "claude-main" },
		// Issue #1397: a Google AI Ultra row cannot set a credit (the plan sells no extra usage), so it is told nothing.
		{ ...status, provider: "google-ai-ultra", adapter: "google-ai-ultra", id: "ultra-main", quotaWindows: [] },
	];
	const lines = await notionalChatgptChecks(env, { connections: async () => rows });
	assert.deepEqual(lines, [{ ok: true, label: label("chatgpt-main") }, { ok: true, label: label("chatgpt-unstaged") }, { ok: true, label: label("CONNECTION") }]);
	for (const unread of [async () => null, async () => undefined, undefined]) assert.deepEqual(await notionalChatgptChecks(env, { connections: unread }), []);
	assert.deepEqual(await notionalChatgptChecks({ ...env, PI_AUTH_CONNECTIONS_FILE: "" }, { connections: () => assert.fail("not read") }), []);
	// Through the real collection, next to the per-connection lines, from the same read-only status rows.
	const root = tempDir("doctor-sub-chatgpt-");
	const collect = (statusRows, extraEnv = {}) => collectChecks({ ...env, ...extraEnv }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: () => false, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, subscriptionFactory: () => ({ auth: { async check(provider) { return provider === "openai" ? ready : { ok: true, managed: false }; }, async status() { return statusRows; } } }) });
	const named = (checks) => checks.filter((check) => check.label?.startsWith("ChatGPT connection"));
	assert.deepEqual(named(await collect(rows.slice(0, 1))), [{ ok: true, label: label("chatgpt-main") }]);
	assert.deepEqual(named(await collect(rows.slice(1, 3))), [], "a credit, or another host's connection: nothing");
	// Its place: right after the quota reserve's per-connection lines, which read the same rows.
	const placed = await collect([rows[5], rows[0]], { PI_QUOTA_RESERVE_PERCENT: "85" });
	const at = placed.findIndex((check) => check.label === label("chatgpt-main"));
	assert.deepEqual(placed.slice(at - 2, at + 1).map((check) => check.label.split(":")[0]), ["Quota reserve 85% (anthropic claude-main)", "Quota reserve 85% (openai chatgpt-main)", "ChatGPT connection chatgpt-main sets no extraUsageCreditMicros, so its calls are notional"]);
	assert.doesNotMatch(placed[at + 1]?.label ?? "", /^Quota reserve/, "and no reserve line after it");
});

test("real local auth metadata on an absent store remains read-only", async () => {
	const root = tempDir("doctor-sub-absent-");
	const policy = join(root, "connections.json");
	const privateDir = join(root, "private");
	writeFileSync(policy, JSON.stringify({ version: 1, connections: [{ id: "selected", provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner-a" }], bindings: { openai: "selected" } }), { mode: 0o600 });
	const metadata = await doctorSubscriptionCredentials({ PI_AUTH_CONNECTIONS_FILE: policy, PI_AUTH_STORE_DIR: privateDir, PI_WORKER_NAME: "owner-a" }, { cwd: root, home: root, now });
	assert.equal((await metadata.check("openai")).reason, "auth-reauth-required");
	assert.equal(existsSync(privateDir), false);
});

test("doctor entry reads subscription paths from the deployment service env without requiring valid forge setup", async () => {
	const root = tempDir("doctor-sub-service-");
	writeFileSync(join(root, ".env"), `PI_PROVIDER=openai\nPI_MODEL=gpt-5.5\nPI_WORKER_NAME=owner-a\nPI_AUTH_CONNECTIONS_FILE=${join(root, "connections.json")}\nPI_AUTH_STORE_DIR=${join(root, "private")}\nGITHUB_AUTH_SOURCE=invalid-forge-value\n`);
	let captured;
	let text = "";
	await runDoctor({}, { cwd: root, home: root, out(value) { text += value; }, spawn: missingBinary, fileExists: existsSync, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, subscriptionFactory({ config, redis }) { captured = config; assert.equal(redis, null); return { auth: { async check() { return ready; } } }; } });
	assert.equal(captured.authConnectionsFile, join(root, "connections.json"));
	assert.equal(captured.authStoreDir, join(root, "private"));
	assert.match(text, /Subscription credential selected/);
	assert.doesNotMatch(text, /set OPENAI_API_KEY in \.env|never-print/);
});

// Issue #968: a random pool whose candidates fall in both billing classes on this host. anthropic is bound to a connection
// here and openrouter is not, so the pool holds one subscription candidate and one API-key candidate.
const claude = { ok: true, managed: true, provider: "anthropic", id: "claude", connectionId: "claude", ownerHost: "owner-a", extraUsageCreditMicros: null };
const mixedPool = ["anthropic/claude-opus-4-5", "openrouter/deepseek/deepseek-chat"];
const MIXED = /random pool mixes billing classes on this host/;
async function poolChecks(run, { row = claude, shell = {}, candidates = mixedPool } = {}) {
	const root = tempDir("doctor-mixed-pool-");
	const path = join(root, "triggers.json");
	writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:mixed"] }, run: { kind: "github", flow: "deploy", models: candidates, modelSelection: { strategy: "random", candidates }, ...run } }] }));
	// No model catalog: these lines need no pi, so they are said when pi-ai does not load too.
	return collectChecks({ ...env, PI_TRIGGERS_FILE: path, ...shell }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => p === path, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, modelCatalog: async () => null, subscriptionFactory: () => ({ auth: { async check(provider) { return provider === "anthropic" ? row : { ok: true, managed: false }; } } }) });
}

test("doctor fails a random pool mixing billing classes on this host without a cap of its trigger's own, naming the trigger and both classes (issue #968)", async () => {
	// A deployment cap alone does not count, and a connection that cannot authorize now still makes its provider a subscription.
	for (const [shell, row] of [[{}, claude], [{ PI_MAX_COST_USD: "5" }, claude], [{}, { ok: false, managed: true, reason: "auth-reauth-required", provider: "anthropic" }]]) {
		const lines = (await poolChecks({}, { shell, row })).filter((c) => MIXED.test(c.label));
		assert.equal(lines.length, 1, JSON.stringify({ shell, row: row.reason ?? "ready" }));
		assert.equal(lines[0].ok, false);
		assert.notEqual(lines[0].warn, true, "a failure, not a warning: every job of the trigger is refused");
		assert.match(lines[0].label, /^label trigger #1: .*\(subscription: anthropic\/claude-opus-4-5; API key: openrouter\/deepseek\/deepseek-chat\) and the trigger sets no positive run\.maxCostUsd$/);
		assert.match(lines[0].fix, /^set a positive run\.maxCostUsd, or "none" to let this pool spend with no cap of its own, or keep the pool in one billing class/);
		assert.match(lines[0].fix, /auth-route-unbounded/);
	}
});

test("doctor says a capped mixed pool's draws each bill their own class, the cap bounding the billed ones, and warns when a connection's paid usage is below it (issues #968, #1008)", async () => {
	const capped = await poolChecks({ maxCostUsd: "2" });
	const fact = capped.find((c) => MIXED.test(c.label));
	assert.equal(fact.ok, true);
	assert.match(fact.label, /each draw bills its own candidate's class, and the job's \$2\.00 cap bounds the API-key draws and a draw on a connection with paid extra usage/);
	assert.match(fact.label, /a draw on a subscription without paid extra usage is notional: its calls leave the cap and the dollar windows/);
	assert.equal(capped.some((c) => /auth-credit-cap-required/.test(c.label)), false, "no paid usage on the connection, no warning");
	const credit = await poolChecks({ maxCostUsd: "2" }, { row: { ...claude, extraUsageCreditMicros: 1_000_000 } });
	const warning = credit.find((c) => /auth-credit-cap-required/.test(c.label));
	assert.equal(warning.ok, false);
	assert.equal(warning.warn, true);
	assert.match(warning.label, /^label trigger #1: the subscription connection for anthropic allows paid extra usage up to \$1\.00 a job, below this pool's \$2\.00 cap/);
	assert.match(warning.fix, /at most 1\.00/);
	const fits = await poolChecks({ maxCostUsd: "1" }, { row: { ...claude, extraUsageCreditMicros: 1_000_000 } });
	assert.equal(fits.some((c) => /auth-credit-cap-required/.test(c.label)), false, "a cap at the connection's ceiling is admitted");
});

test("doctor says what is left to bound a mixed pool whose trigger lifted its own cap: the deployment's, or nothing in dollars (issue #1456)", async () => {
	const bare = await poolChecks({ maxCostUsd: "none" });
	const fact = bare.find((c) => MIXED.test(c.label));
	assert.equal(fact.ok, true, "the word stands in for the positive cap: no job is refused");
	assert.match(fact.label, /each draw bills its own candidate's class, and no dollar cap bounds its API-key draws, .* since the trigger's run\.maxCostUsd is "none" and the deployment sets none/);
	const under = (await poolChecks({ maxCostUsd: "none" }, { shell: { PI_MAX_COST_USD: "5" } })).find((c) => MIXED.test(c.label));
	assert.match(under.label, /and the deployment's \$5\.00 cap bounds the API-key draws and a draw on a connection with paid extra usage, as the trigger's own run\.maxCostUsd is "none"/);
	// A connection with paid extra usage needs a job cap under its credit, which no cap is not.
	const warning = (await poolChecks({ maxCostUsd: "none" }, { row: { ...claude, extraUsageCreditMicros: 1_000_000 } })).find((c) => /auth-credit-cap-required/.test(c.label));
	assert.equal(warning.warn, true);
	assert.match(warning.label, /allows paid extra usage up to \$1\.00 a job, and this pool has no cap to hold it to that, so on this host every draw passes over/);
	assert.match(warning.fix, /^set the trigger's run\.maxCostUsd to at most 1\.00/);
});

test("doctor's mixed pool line names the trigger's subscription allowance read from the file, or says it sets none (issue #1008)", async () => {
	const fact = async (run) => (await poolChecks(run)).find((c) => MIXED.test(c.label));
	const set = await fact({ maxCostUsd: "2", maxSubscriptionUsd: "12.50" });
	assert.equal(set.ok, true);
	assert.match(set.label, /a draw on a subscription without paid extra usage is notional: its calls leave the cap and the dollar windows, and the trigger's \$12\.50 run\.maxSubscriptionUsd \(its calls' settled list price, checked between calls\), its quota and the job's turn and time limits bound it/);
	assert.match((await fact({ maxCostUsd: "2" })).label, /only its quota and the job's turn and time limits bound it, as the trigger sets no run\.maxSubscriptionUsd/);
	const warning = (await capChecks({ provider: "anthropic", model: "claude-opus-4-5", models: ["anthropic/claude-opus-4-5"], maxCostUsd: "2" })).find((c) => BOUNDS_NOTHING.test(c.label));
	assert.match(warning.fix, /^set run\.maxSubscriptionUsd to give its subscription calls a list-price allowance/);
	assert.match(warning.label, /so its jobs are bounded only by the subscription's quota and their turn and time limits$/);
	// A trigger that sets one is bounded by it, and the line says so rather than "only the quota".
	const allowed = (await capChecks({ provider: "anthropic", model: "claude-opus-4-5", models: ["anthropic/claude-opus-4-5"], maxCostUsd: "2", maxSubscriptionUsd: "12.50" })).find((c) => BOUNDS_NOTHING.test(c.label));
	assert.match(allowed.label, /so its jobs are bounded by its \$12\.50 run\.maxSubscriptionUsd at list price, the subscription's quota and their turn and time limits$/);
	assert.match(allowed.fix, /^limit its turns or minutes/);
});

test("doctor says nothing of a random pool in one billing class on this host, capped or not (issue #968)", async () => {
	assert.equal((await poolChecks({}, { row: { ok: true, managed: false } })).some((c) => MIXED.test(c.label)), false, "nothing bound here: all API keys");
	assert.equal((await poolChecks({}, { candidates: ["anthropic/claude-opus-4-5", "anthropic/claude-haiku-4-5"] })).some((c) => MIXED.test(c.label)), false, "all subscription");
});

// Issue #996: a weighted pool's shares, of the whole pool and in whole percent; grouped by billing class where the pool mixes them.
test("doctor names each candidate's share of a weighted pool, per billing class for a mixed pool, and says nothing new of a pool without weights (issue #996)", async () => {
	const WEIGHTED = /its random pool is weighted/;
	const TAIL = ". A candidate that cannot run at pickup leaves that draw, and the others keep their relative shares";
	const weighted = { strategy: "random", candidates: mixedPool, weights: { [mixedPool[0]]: 3 } };
	const mixedLines = (await poolChecks({ maxCostUsd: "2", modelSelection: weighted })).filter((c) => WEIGHTED.test(c.label));
	assert.deepEqual(mixedLines, [{ ok: true, label: `label trigger #1: its random pool is weighted; each candidate's share of the pool, by billing class on this host: subscription 75% (anthropic/claude-opus-4-5 75%); API key 25% (openrouter/deepseek/deepseek-chat 25%)${TAIL}` }]);
	const oneClass = (await poolChecks({ modelSelection: weighted }, { row: { ok: true, managed: false } })).filter((c) => WEIGHTED.test(c.label));
	assert.deepEqual(oneClass, [{ ok: true, label: `label trigger #1: its random pool is weighted; each candidate's share of the pool: anthropic/claude-opus-4-5 75%, openrouter/deepseek/deepseek-chat 25%${TAIL}` }]);
	const three = ["anthropic/claude-opus-4-5", "anthropic/claude-haiku-4-5", "openrouter/deepseek/deepseek-chat"];
	const tiny = (await poolChecks({ maxCostUsd: "2", modelSelection: { strategy: "random", candidates: three, weights: { [three[0]]: 100, [three[2]]: 100 } } }, { candidates: three })).find((c) => WEIGHTED.test(c.label));
	assert.match(tiny.label, /subscription 50% \(anthropic\/claude-opus-4-5 50%, anthropic\/claude-haiku-4-5 under 1%\); API key 50% \(openrouter\/deepseek\/deepseek-chat 50%\)/);
	for (const run of [{ maxCostUsd: "2" }, {}]) assert.equal((await poolChecks(run)).some((c) => WEIGHTED.test(c.label) || /share/.test(c.label)), false, "a pool without weights says nothing new");
});

// Issue #1008: a trigger whose own run.maxCostUsd bounds nothing on this host, because every model it may call is on a
// subscription connection without paid extra usage, whose calls are notional.
const BOUNDS_NOTHING = /bounds nothing on this host/;
async function capChecks(run, { row = claude } = {}) {
	const root = tempDir("doctor-notional-cap-");
	const path = join(root, "triggers.json");
	writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:sub"] }, run: { kind: "github", flow: "deploy", ...run } }] }));
	return collectChecks({ ...env, PI_TRIGGERS_FILE: path, PI_MAX_COST_USD: "5" }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => p === path, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, modelCatalog: async () => null, subscriptionFactory: () => ({ auth: { async check(provider) { return provider === "anthropic" ? row : { ok: true, managed: false }; } } }) });
}

test("doctor warns when a trigger's own run.maxCostUsd bounds nothing on this host: every model it may call is a notional subscription (issue #1008)", async () => {
	const single = { provider: "anthropic", model: "claude-opus-4-5", models: ["anthropic/claude-opus-4-5"], maxCostUsd: "2" };
	const warning = (await capChecks(single)).find((c) => BOUNDS_NOTHING.test(c.label));
	assert.equal(warning.ok, false);
	assert.equal(warning.warn, true, "a warning: the cap may still be needed");
	assert.match(warning.label, /^label trigger #1: its run\.maxCostUsd \(\$2\.00\) bounds nothing on this host: every model it may call is on a subscription connection without paid extra usage \(anthropic\)/);
	assert.match(warning.fix, /run\.maxTurns, run\.maxMinutes/);
	const pool = { models: ["anthropic/claude-opus-4-5", "anthropic/claude-haiku-4-5"], modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-4-5", "anthropic/claude-haiku-4-5"] }, maxCostUsd: "2" };
	assert.equal((await capChecks(pool)).filter((c) => BOUNDS_NOTHING.test(c.label)).length, 1, "a random pool of notional candidates, one line for the trigger");
	// Each of these leaves the cap something to bound, or no cap of the trigger's own: no line.
	for (const [why, run, row] of [
		["paid extra usage", single, { ...claude, extraUsageCreditMicros: 5_000_000 }],
		["an API-key model in the list", { ...single, models: [...single.models, "openrouter/deepseek/deepseek-chat"] }, claude],
		["an API-key candidate in the pool", { ...pool, models: mixedPool, modelSelection: { strategy: "random", candidates: mixedPool } }, claude],
		["the deployment's cap alone", { ...single, maxCostUsd: undefined }, claude],
		["nothing bound here", single, { ok: true, managed: false }],
	]) assert.equal((await capChecks(run, { row })).some((c) => BOUNDS_NOTHING.test(c.label)), false, why);
});

test("a Google AI Ultra trigger: its run.maxSubscriptionUsd holds the plan's calls at the Gemini API list price, as a ChatGPT or Claude trigger's does, so doctor says what it says for those (#1397)", () => {
	const ref = { provider: "google-ai-ultra", id: "gemini-4-hydrogen" };
	const subject = (extra) => ({ label: "label trigger #0", main: ref, list: [ref], auxiliaryModels: [], decisionModel: null, ...extra });
	const verdictOf = (provider) => (provider === "google-ai-ultra" ? { ok: true, managed: true, extraUsageCreditMicros: null } : { ok: true, managed: false });
	// An allowance alone is no finding: it bounds the plan's calls.
	assert.deepEqual(notionalCapChecks([subject({ allowance: 5_000_000 })], { verdictOf }), []);
	// A cap of the trigger's own bounds nothing on the plan, and the fix offers the allowance, which now counts its calls.
	const [capped] = notionalCapChecks([subject({ triggerCap: 2_000_000 })], { verdictOf });
	assert.deepEqual([capped.ok, capped.warn], [false, true]);
	assert.match(capped.label, /every model it may call is on a subscription connection without paid extra usage \(google-ai-ultra\)/);
	assert.match(capped.fix, /^set run\.maxSubscriptionUsd to give its subscription calls a list-price allowance/);
	const [both] = notionalCapChecks([subject({ triggerCap: 2_000_000, allowance: 5_000_000 })], { verdictOf });
	assert.match(both.label, /bounded by its \$5\.00 run\.maxSubscriptionUsd at list price/);
	assert.doesNotMatch(`${both.label} ${both.fix}`, /prices at \$0|cannot count|auth-allowance-unmeasured/);
});

test("a failed or unreadable subscription check never reads as notional: no false bounds-nothing line (issue #1008)", async () => {
	// Doctor answers `managed: true` for a check that failed, for any provider: such a verdict states no credit, so it
	// proves nothing about whether the connection's calls are billed.
	const subject = { label: "label trigger #0", main: { provider: "anthropic", id: "claude-opus-4-5" }, list: [{ provider: "anthropic", id: "claude-opus-4-5" }], auxiliaryModels: [], decisionModel: null, triggerCap: 2_000_000 };
	for (const [why, verdict] of [
		["another owner host", { ok: false, managed: true, reason: "auth-owner-host", unavailable: false }],
		["sign-in required", { ok: false, managed: true, reason: "auth-reauth-required", unavailable: false }],
		["sign-in required with paid extra usage", { ok: false, managed: true, reason: "auth-reauth-required", extraUsageCreditMicros: 5_000_000 }],
		["an unreadable policy", { ok: false, managed: true, reason: "auth-policy-invalid" }],
		["a failed check that names no credit", { ok: false, managed: true, extraUsageCreditMicros: null }],
		["a check that names no credit", { ok: true, managed: true }],
	]) assert.deepEqual(notionalCapChecks([subject], { verdictOf: () => verdict }), [], why);
	assert.equal(notionalCapChecks([subject], { verdictOf: () => ({ ok: true, managed: true, extraUsageCreditMicros: null }) }).length, 1, "the premise: a successful check with no credit warns");
	const openrouter = { ...subject, main: { provider: "openrouter", id: "deepseek/deepseek-chat" }, list: [{ provider: "openrouter", id: "deepseek/deepseek-chat" }] };
	assert.deepEqual(notionalCapChecks([openrouter], { verdictOf: () => ({ ok: true, managed: true, extraUsageCreditMicros: null }) }), [], "a provider no subscription adapter serves is never notional");
	// Through collection: a connections file that does not load, and a check that throws, on an API-key-only trigger.
	const run = { provider: "openrouter", model: "deepseek/deepseek-chat", models: ["openrouter/deepseek/deepseek-chat"], maxCostUsd: "2" };
	for (const [why, factory] of [["a connections file that does not load", () => { throw new Error("malformed"); }], ["a check that throws", () => ({ auth: { async check() { throw new Error("eio"); } } })]]) {
		const root = tempDir("doctor-notional-failed-");
		const path = join(root, "triggers.json");
		writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:api"] }, run: { kind: "github", flow: "deploy", ...run } }] }));
		const checks = await collectChecks({ ...env, PI_TRIGGERS_FILE: path, PI_MAX_COST_USD: "5" }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => p === path, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, modelCatalog: async () => null, subscriptionFactory: factory });
		assert.equal(checks.some((c) => BOUNDS_NOTHING.test(c.label)), false, why);
	}
});

test("issue #1008: doctor does not judge a model bound here to a subscription without paid extra usage against the cap, as the trigger page does; with paid extra usage it does", async () => {
	const capFit = async (row) => {
		const root = tempDir("doctor-notional-fit-");
		const path = join(root, "triggers.json");
		writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "anthropic", model: "claude-opus-4-5-20251101", models: ["anthropic/claude-opus-4-5-20251101"], maxCostUsd: "1" } }] }));
		const checks = await collectChecks({ ...env, PI_TRIGGERS_FILE: path }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => p === path, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: now, modelCatalog: async () => import("../src/model-catalog.mjs"), subscriptionFactory: () => ({ auth: { async check(provider) { return provider === "anthropic" ? row : { ok: true, managed: false }; } } }) });
		return checks.filter((c) => /needs at least \$1\.6768 a call under a \$1\.00 cap/.test(c.label));
	};
	assert.deepEqual(await capFit(claude), [], "bound here with no paid extra usage: the runner admits its calls with no bound");
	assert.equal((await capFit({ ...claude, extraUsageCreditMicros: 5_000_000 })).length, 1, "paid extra usage: every call counts against the cap");
	assert.equal((await capFit({ ok: false, managed: true, reason: "auth-reauth-required", provider: "anthropic" })).length, 1, "a check that names no credit says nothing of it");
	assert.equal(notionalRoute({ provider: "openrouter", id: "x" }, () => ({ ok: true, managed: true, extraUsageCreditMicros: null })), false, "a provider no subscription adapter serves");
});
