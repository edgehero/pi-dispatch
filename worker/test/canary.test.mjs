import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, readdirSync, existsSync } from "node:fs";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { admittedSources, canaryOptions, selectCanarySources, executeCanary, canaryText } from "../src/canary.mjs";
import { makeCanaryRuns } from "../src/canary-host.mjs";
import { CANARY_ENV_KEYS, runCanary } from "../src/canary-cli.mjs";
import { createCanaryRuntime, canaryProxyPolicy, copyCanaryObjects, CANARY_PROXY_IMAGE } from "../src/canary-runtime.mjs";
import { CanaryRefusal } from "../src/canary-admission.mjs";
import { builtinChatModels } from "../src/model-catalog.mjs";
import { recordedCanary, buildRecord } from "../src/run-history.mjs";
import { acquireCanaryLease, canaryQueueNames, readBusy, CANARY_LOCK_KEY } from "../src/canary-lock.mjs";
import { neverOnCredit } from "../src/plan-credit.mjs";

const instant = Date.parse("2026-10-28T12:00:00Z");
const now = () => instant;
const options = canaryOptions({ role: "editor", model: "anthropic/model", flow: "edit", capUsd: "1", count: 3 });
const original = (id, extra = {}) => ({ jobId: id, flow: "edit", modelRole: "editor", provider: "anthropic", model: "old", outcome: "completed", endedAt: new Date(instant - 1000).toISOString(), tokens: { cost: 0.1 }, ...extra });

test("canary requires explicit valid role, physical candidate, flow and aggregate dollar cap", () => {
	for (const update of [{ capUsd: undefined }, { capUsd: "0" }, { role: "inherit" }, { role: "../editor" }, { model: "role:editor" }, { count: "1.5" }, { count: "11" }, { flow: "../flow" }]) assert.throws(() => canaryOptions({ role: "editor", model: "anthropic/model", flow: "edit", capUsd: "1", ...update }));
});

test("a bound subscription canary refuses before reading an available API key or acquiring resources", async () => {
	const root = tempDir("canary-subscription-");
	const path = join(root, "connections.json");
	writeFileSync(path, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner" }], bindings: { openai: "chatgpt" } }));
	let resources = 0, credentials = 0;
	const env = { PI_AUTH_CONNECTIONS_FILE: path, PI_SETTINGS_FILE: join(root, "settings.json"), PI_AUTH_FROM_PI: "0" };
	Object.defineProperty(env, "OPENAI_API_KEY", { get() { credentials++; return "an-api-key-that-must-not-be-used"; } });
	await assert.rejects(createCanaryRuntime({ env, options: { ...options, model: "openai/gpt-4o" }, now, execCommand: async () => { resources++; }, redisFactory: () => { resources++; }, queueFactory: () => { resources++; }, containerFactory: () => { resources++; } }), /bound subscription connection/);
	assert.equal(credentials, 0);
	assert.equal(resources, 0);
	// Issue #1605: a login that is no default refuses it too, since work may be on it.
	writeFileSync(path, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner" }], bindings: {} }));
	await assert.rejects(createCanaryRuntime({ env, options: { ...options, model: "openai/gpt-4o" }, now }), /bound subscription connection/);
	assert.equal(credentials, 0);
	writeFileSync(path, "invalid");
	await assert.rejects(createCanaryRuntime({ env, options: { ...options, model: "openai/gpt-4o" }, now }), /cannot validate the subscription connection policy/);
	assert.equal(credentials, 0, "a broken policy cannot restore an API-key fallback");
});

test("canary CLI reconciles the service's subscription-policy location before constructing a runtime", async () => {
	const keysRead = [];
	const result = await runCanary(["--role", "editor", "--model", "openai/gpt-4o", "--flow", "edit", "--cap-usd", "1"], { now, deploymentEnv: (env, keys) => { keysRead.push(keys); return { env }; }, runtimeFactory: async () => { throw new Error("stopped before provider"); }, errWrite() {} });
	assert.equal(result, 1);
	assert.ok(keysRead[0].includes("PI_AUTH_CONNECTIONS_FILE"));
});

test("source selection binds flow and main-session role, excludes canaries/future/expired/failures", () => {
	const good = original("one");
	assert.deepEqual(selectCanarySources([good, original("other-role", { modelRole: "planner" }), original("other-flow", { flow: "plan" }), original("canary", { canary: {} }), original("future", { endedAt: new Date(instant + 1).toISOString() }), original("old", { endedAt: new Date(instant - 8 * 86400_000).toISOString() }), original("failed", { outcome: "failed" })], options, { now: instant }), [good]);
});

// Issue #761: a record a newer pi-dispatch wrote keeps only its core fields' meaning, and the role and flow a canary is
// chosen by are not core, so it is never a source; neither is a sandbox a newer pi-dispatch kept.
test("a run record from a newer pi-dispatch is never a canary source", () => {
	const current = original("current", { v: 1 });
	const unversioned = original("unversioned");
	assert.deepEqual(selectCanarySources([original("newer", { v: 2, endedAt: new Date(instant - 10).toISOString() }), current, unversioned], options, { now: instant }).map((r) => r.jobId).sort(), ["current", "unversioned"]);
});

test("a source sandbox a newer pi-dispatch kept refuses before any of its fields is read, and before Docker", async () => {
	const root = tempDir("canary-newer-"), retained = join(root, "sandboxes", "one"), logs = join(root, "logs"), jobs = join(root, "jobs");
	mkdirSync(retained, { recursive: true }); mkdirSync(logs);
	const model = builtinChatModels("anthropic").find((m) => new URL(m.baseUrl).hostname === "api.anthropic.com").id;
	const candidate = `anthropic/${model}`;
	writeFileSync(join(retained, "manifest.json"), JSON.stringify({ version: 2, jobId: "one", backend: "local", baseSha: "a".repeat(40), workspace: join(root, "absent"), createdAt: new Date(instant - 1000).toISOString(), retainUntil: new Date(instant + 86400_000).toISOString() }));
	writeFileSync(join(logs, "one.json"), JSON.stringify(original("one")));
	writeFileSync(join(logs, "newer.json"), JSON.stringify(original("newer", { v: 2 })));
	writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [], modelRoles: { default: { editor: candidate } } }));
	const counters = new Map(), dockerCalls = [];
	const redis = { on() {}, async ping() {}, disconnect() {}, async scan() { return ["0", []]; }, async exists() { return 0; }, async smembers() { return []; }, async set(k, v) { if (counters.has(k)) return null; counters.set(k, v); return "OK"; }, async eval(script, _n, key, token) { if (counters.get(key) !== token) return 0; if (script.includes("DEL")) counters.delete(key); return 1; }, async get(k) { return counters.get(k) ?? null; }, async expire() {} };
	const runtime = await createCanaryRuntime({ env: { PI_LOGS_DIR: logs, PI_JOBS_DIR: jobs, PI_SANDBOX_DIR: join(root, "sandboxes"), PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_SETTINGS_FILE: join(root, "settings.json"), PI_MAX_COST_USD: "1", ANTHROPIC_API_KEY: "provider-only", PI_AUTH_FROM_PI: "0" }, options: { ...options, model: candidate }, now, execCommand: async (_bin, args) => { dockerCalls.push(args); return { stdout: "", stderr: "" }; }, redisFactory: () => redis, queueFactory: () => ({ async getJob() { return undefined; }, async getJobCounts() { return { active: 0 }; }, async isPaused() { return false; }, async close() {} }), imagePreflightFactory: () => async () => ({ ok: true, capabilities: ["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"] }), containerFactory: () => async () => { throw new Error("no container may start"); } });
	try {
		assert.deepEqual(runtime.records.map((r) => r.jobId), ["one"], "the newer record is not read");
		const before = dockerCalls.length;
		await assert.rejects(executeCanary({ ...options, model: candidate }, { ...runtime, now, id: () => "canary-one" }), /kept by a newer pi-dispatch; run the canary with that release/);
		assert.deepEqual(dockerCalls.slice(before).filter((args) => args[0] !== "info"), [], "refused before Docker, but for a read of what the machine has");
	} finally { await runtime.close(); }
});

test("all sources are verified before paying; aggregate cap never recycles an unreported cost", async () => {
	const records = [original("one"), original("two"), original("three")], snapshot = JSON.stringify(records), events = [];
	let next = 0;
	const report = await executeCanary(options, { records, now, deploymentCapUsd: "0.2", id: () => `new-${++next}`, inspectSource: async (r) => { events.push(`inspect:${r.jobId}`); return r; }, execute: async ({ maxCostMicros }) => { events.push("execute"); assert.equal(maxCostMicros, 200000); return { outcome: "completed", tokens: null }; } });
	assert.deepEqual(events.slice(0, 3), ["inspect:one", "inspect:three", "inspect:two"]);
	assert.equal(report.allocatedMicros, 600000);
	assert.equal(JSON.stringify(records), snapshot);
	assert.equal(report.rows[0].sourceJobId, "one");
	assert.match(canaryText(report), /one.*0.100000.*completed.*new-1.*unknown.*completed/);
	assert.match(report.whatIf, /whatif=anthropic%2Fmodel&flow=edit/);
	let paid = 0;
	await assert.rejects(executeCanary(options, { records, now, inspectSource: async () => { throw new Error("expired"); }, execute: async () => { paid++; } }), /expired/);
	assert.equal(paid, 0);
});

test("CLI runs the real orchestration and closes the runtime on success and refusal", async () => {
	let closed = 0, output = "", errors = "";
	const runtimeFactory = async () => ({ records: [original("one")], inspectSource: async (r) => r, execute: async () => ({ outcome: "completed" }), close: async () => closed++ });
	const args = ["--role", "editor", "--model", "anthropic/model", "--flow", "edit", "--cap-usd", "1", "--json"];
	assert.equal(await runCanary(args, { now, runtimeFactory, write: (s) => output += s }), 0);
	assert.equal(JSON.parse(output).rows.length, 1);
	assert.equal(closed, 1);
	assert.equal(await runCanary(args.filter((v) => v !== "--json"), { now, runtimeFactory: async () => ({ ...await runtimeFactory(), inspectSource: async () => { throw new Error("source missing"); } }), errWrite: (s) => errors += s }), 1);
	assert.match(errors, /source missing/);
	assert.equal(closed, 2);
	assert.match(readFileSync(new URL("../src/cli.mjs", import.meta.url), "utf8"), /cmd === "canary"[\s\S]*runCanary\(argv.slice\(1\)/);
});

test("a limit that ends the experiment leaves what was done, names the runs it did not try, and is no success", async () => {
	const records = [original("one"), original("two"), original("three")];
	const go = (stopAt) => { let n = 0; return executeCanary(options, { records, now, inspectSource: async (r) => r, execute: async () => (++n === stopAt ? { stopped: "canary stopped at a limit: full" } : { outcome: "completed" }) }); };
	const report = await go(2);
	assert.deepEqual([report.rows.map((r) => r.sourceJobId), report.stopped, report.notTried, report.allocatedMicros], [["one"], "canary stopped at a limit: full", ["three", "two"], Math.floor(options.capMicros / 3)]);
	assert.match(canaryText(report), /Ended early: canary stopped at a limit: full\.\nNot tried: three, two\./);
	await assert.rejects(go(1), /full; no run was tried/);
	let output = "";
	const args = ["--role", "editor", "--model", "anthropic/model", "--flow", "edit", "--cap-usd", "1", "--json"];
	let n = 0;
	assert.equal(await runCanary(args, { now, write: (s) => { output += s; }, runtimeFactory: async () => ({ records, inspectSource: async (r) => r, execute: async () => (++n === 2 ? { stopped: "full" } : { outcome: "completed" }), close: async () => {} }) }), 2);
	assert.deepEqual(JSON.parse(output).notTried, ["three", "two"]);
	for (const key of ["PI_PROJECTS_FILE", "PI_JOB_MEMORY", "PI_JOB_CPUS"]) assert.ok(CANARY_ENV_KEYS.includes(key), key);
});

test("CLI credential reconciliation never prints either credential or a Valkey password", async () => {
	let output = "", created = false;
	const result = await runCanary(["--role", "editor", "--model", "anthropic/model", "--flow", "edit", "--cap-usd", "1"], { now, deploymentEnv: (env, keys) => keys.includes("ANTHROPIC_API_KEY") ? { problem: "secret-first differs from secret-second at redis://user:password@host" } : { env }, runtimeFactory: async () => { created = true; }, errWrite: (s) => output += s });
	assert.equal(result, 1); assert.equal(created, false);
	assert.match(output, /cannot be reconciled/); assert.doesNotMatch(output, /secret-first|secret-second|password/);
});

test("an unsupported venue refuses before any Docker or provider operation; limits, pause windows and a machine budget do not", async () => {
	const root = tempDir("canary-refusal-");
	let operations = 0;
	const make = (extra) => createCanaryRuntime({ env: { PI_SETTINGS_FILE: join(root, "settings.json"), ...extra }, options, now, execCommand: async () => { operations++; } });
	await assert.rejects(make({ PI_ENVELOPE_FILE: join(root, "envelope.json") }), /budget is split over projects/);
	await assert.rejects(make({ PI_MODEL_ENDPOINTS_FILE: join(root, "endpoints.json") }), /cannot use declared/);
	await assert.rejects(make({ PI_BACKENDS: "podman" }), /local Docker venue/);
	// These go on to the next thing this deployment lacks.
	for (const extra of [{ PI_SCOPED_LIMITS_FILE: join(root, "limits.json") }, { PI_PAUSE_WINDOWS_FILE: join(root, "pause.json") }, { PI_HOST_MEMORY_BUDGET: "8g" }]) await assert.rejects(make(extra), /modelRoles map/);
	assert.equal(operations, 0);
});

test("provider-only policy is exact-host TLS-only and rejects gateways before Docker", () => {
	const policy = canaryProxyPolicy("anthropic");
	assert.match(policy, /dstdomain api\.anthropic\.com\n/);
	assert.match(policy, /http_access allow CONNECT tls provider\nhttp_access deny all/);
	assert.doesNotMatch(policy, /github|gitlab|forgejo|dev\.azure|http_access allow all/);
	assert.throws(() => canaryProxyPolicy("openrouter"), /cannot establish a no-forge boundary/);
	assert.ok(readFileSync(new URL("../../deploy/docker-compose.yml", import.meta.url), "utf8").includes(CANARY_PROXY_IMAGE));
});

test("object copy refuses links and alternates without reading host data", () => {
	const root = tempDir("canary-objects-"), source = join(root, "source"), dest = join(root, "dest");
	mkdirSync(source); mkdirSync(join(source, "info"));
	writeFileSync(join(source, "info", "alternates"), "/private/objects");
	assert.throws(() => copyCanaryObjects(source, dest), /alternate object stores/);
	const linked = join(root, "linked"); mkdirSync(linked);
	writeFileSync(join(root, "secret"), "private"); symlinkSync(join(root, "secret"), join(linked, "object"));
	assert.throws(() => copyCanaryObjects(linked, join(root, "dest-two")), /unsupported/);
	assert.ok(!existsSync(join(root, "dest-two", "object")));
});

test("run lineage is rebuilt and rejects task text, paths and malformed candidates", () => {
	const value = { sourceJobId: "one", role: "editor", candidate: "anthropic/model", task: "private" };
	assert.deepEqual(recordedCanary(value), { sourceJobId: "one", role: "editor", candidate: "anthropic/model" });
	for (const update of [{ sourceJobId: "../secret" }, { role: "inherit" }, { role: true }, { candidate: "unknown" }, { sourceJobId: "x".repeat(201) }]) assert.equal(recordedCanary({ ...value, ...update }), null);
	assert.deepEqual(buildRecord({ job: { id: "canary-one", data: { kind: "local", canary: value } }, result: { outcome: "completed" } }).canary, recordedCanary(value));
	assert.equal(recordedCanary({ ...value, sourceJobId: "repeat:cron:123" }).sourceJobId, "repeat:cron:123");
});

test("canary admission is exclusive and a stale owner cannot erase or renew a successor", async () => {
	let held = null;
	const redis = { async get(key) { assert.equal(key, CANARY_LOCK_KEY); return held; }, async set(_key, token) { if (held) return null; held = token; return "OK"; }, async eval(script, _n, _key, token) { if (held !== token) return 0; if (script.includes("DEL")) held = null; return 1; }, async scan() { return ["0", ["bull:pi-jobs:meta", "bull:pi-jobs@host:meta", "bull:pi-jobs-malformed:meta"]]; } };
	assert.equal(await readBusy(redis), false);
	const first = await acquireCanaryLease(redis, { token: "first" });
	assert.equal(await readBusy(redis), true);
	assert.equal(await acquireCanaryLease(redis, { token: "second" }), null);
	assert.equal(await first.renew(), true);
	held = "second";
	assert.equal(await first.renew(), false);
	assert.equal(await first.release(), false);
	assert.equal(held, "second");
	assert.deepEqual(await canaryQueueNames(redis), ["pi-jobs", "pi-jobs@host"]);
});

test("canary queue discovery takes a queue's meta key only, never a job hash the pattern's star also matched", async () => {
	// `bull:pi-jobs*:meta` matches a job's own hash whose three-part custom id ends in `meta` (`bull:pi-jobs:a:b:meta`),
	// and a key of another prefix or none: only `bull:<queue>:meta` with a queue's name is a queue.
	const keys = ["bull:pi-jobs:meta", "bull:pi-jobs:a:b:meta", "bull:pi-jobs@h1:meta", "bull:pi-jobs@h1:x:meta", "bull::meta", "pi-jobs@h2:meta"];
	assert.deepEqual(await canaryQueueNames({ async scan(cursor, ...args) { assert.deepEqual(args, ["MATCH", "bull:pi-jobs*:meta", "COUNT", 100]); return ["0", keys]; } }), ["pi-jobs", "pi-jobs@h1"]);
});

test("local runtime restores only base objects, passes only provider credentials and reserves through runJob", async () => {
	// Issue #998: once with the key in the host's environment, once from the host's pi login, which the replay's container is
	// handed as its whole environment: its record names the source the key was read from, not the container's view of it,
	// and so does the record of a replay whose container failed after it ran.
	for (const via of [{ env: { ANTHROPIC_API_KEY: "provider-only", PI_AUTH_FROM_PI: "0" }, key: "provider-only", source: "host-env" }, { env: { PI_AUTH_FROM_PI: "1" }, key: "sk-from-pi", source: "pi-login", login: true }, { env: { PI_AUTH_FROM_PI: "1" }, key: "sk-from-pi", source: "pi-login", login: true, fails: true }]) {
		const root = tempDir("canary-runtime-"), workspace = join(root, "original"), retained = join(root, "sandboxes", "one"), logs = join(root, "logs"), jobs = join(root, "jobs");
		mkdirSync(workspace); mkdirSync(retained, { recursive: true }); mkdirSync(logs);
		const git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
		git(["init", "--template=", workspace]); writeFileSync(join(workspace, "file"), "base"); mkdirSync(join(workspace, ".pi", "skills", "edit"), { recursive: true }); writeFileSync(join(workspace, ".pi", "skills", "edit", "SKILL.md"), "---\nname: edit\ndescription: Fixture editing flow\n---\nEdit the repository.\n"); git(["-C", workspace, "add", "."]); git(["-C", workspace, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture"]);
		const sha = git(["-C", workspace, "rev-parse", "HEAD"]);
		git(["-C", workspace, "remote", "add", "origin", "https://forge.invalid/private"]);
		writeFileSync(join(workspace, "file"), "original edits");
		const model = builtinChatModels("anthropic").find((m) => new URL(m.baseUrl).hostname === "api.anthropic.com").id;
		const candidate = `anthropic/${model}`;
		writeFileSync(join(retained, "manifest.json"), JSON.stringify({ jobId: "one", backend: "local", baseSha: sha, workspace, createdAt: new Date(instant - 1000).toISOString(), retainUntil: new Date(instant + 86400_000).toISOString() }));
		writeFileSync(join(retained, "prompt.md"), "Original task, kept private"); writeFileSync(join(retained, "event.json"), "{}"); writeFileSync(join(retained, "model-roles.json"), JSON.stringify({ version: 1, roles: { editor: candidate } }));
		writeFileSync(join(logs, "one.json"), JSON.stringify(original("one", { session: { resumed: false, reason: "disabled", bytes: null } })));
		writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [], modelRoles: { default: { editor: candidate } } }));
		const agentDir = join(root, "agent");
		if (via.login) { mkdirSync(agentDir); writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ anthropic: { type: "api_key", key: via.key } })); }
		const counters = new Map(), dockerCalls = [], factoryOptions = [];
		const redis = { on() {}, async ping() {}, disconnect() {}, async scan() { return ["0", []]; }, async exists() { return 0; }, async smembers() { return []; }, async set(k, v) { if (counters.has(k)) return null; counters.set(k, v); return "OK"; }, async eval(script, _n, key, token) { if (counters.get(key) !== token) return 0; if (script.includes("DEL")) counters.delete(key); return 1; }, async get(k) { return counters.get(k) ?? null; }, async incr(k) { return this.incrby(k, 1); }, async incrby(k, n) { const value = Number(counters.get(k) ?? 0) + Number(n); counters.set(k, value); return value; }, async decr(k) { return this.incrby(k, -1); }, async decrby(k, n) { return this.incrby(k, -n); }, async expire() {} };
		const realExec = promisify(execFile);
		const runtime = await createCanaryRuntime({ env: { PI_LOGS_DIR: logs, PI_JOBS_DIR: jobs, PI_SANDBOX_DIR: join(root, "sandboxes"), PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_SETTINGS_FILE: join(root, "settings.json"), PI_MAX_COST_USD: "1", PI_DAILY_COST_USD: "10", PI_DAILY_TOKEN_CAP: "1000", GITHUB_TOKEN: "never-pass", PI_CODING_AGENT_DIR: agentDir, ...via.env }, options: { ...options, model: candidate }, now, execCommand: async (bin, args, opts) => { if (bin !== "docker") return realExec(bin, args, opts); dockerCalls.push(args); return { stdout: "", stderr: "" }; }, redisFactory: () => redis, queueFactory: () => ({ async getJob() { return undefined; }, async getJobCounts() { return { active: 0 }; }, async isPaused() { return false; }, async close() {} }), imagePreflightFactory: () => async () => ({ ok: true, capabilities: ["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"] }), containerFactory: (opts) => { factoryOptions.push(opts); return async (args) => {
			assert.equal(readFileSync(join(args.prepared.workspace, "file"), "utf8"), "base");
			assert.throws(() => git(["-C", args.prepared.workspace, "remote", "get-url", "origin"]));
			assert.ok(!existsSync(join(args.prepared.workspace, ".git", "hooks")));
			assert.equal(args.home, "/home/pi");
			assert.equal(neverOnCredit(args.job), true, "a plan's included credit pays for no replay");
			assert.equal(args.prepared.outboxDir, undefined); assert.equal(args.token, null); assert.deepEqual(args.secrets, {});
			// What the real container builder answers for a key in its host environment, which is all this container is handed:
			// on its answer, or on the throw of a container that ran and then failed (a copying venue's collect, say).
			if (via.fails) throw Object.assign(new Error("output collection failed"), { mainCredentialSource: { source: "host-env" } });
			return { code: 0, aborted: false, exitLineCode: 0, exitAuth: "verified", tokens: { total: 10, cost: 0.1, metered: 0.1 }, usage: null, mainCredentialSource: { source: "host-env" } };
		}; } });
		try {
			if (via.fails) {
				await assert.rejects(executeCanary({ ...options, model: candidate }, { ...runtime, now, id: () => "canary-one" }), /canary replay failed/);
				assert.deepEqual(JSON.parse(readFileSync(join(logs, "canary-one.json"))).mainCredential, { source: via.source }, "the failed replay's record names the pi login too");
				continue;
			}
			const report = await executeCanary({ ...options, model: candidate }, { ...runtime, now, id: () => "canary-one" });
			assert.equal(report.rows[0].candidate.outcome, "completed");
			assert.ok([...counters.keys()].some((k) => k.startsWith("budget:usd:")), "real dollar reservation executed");
			assert.ok([...counters.keys()].some((k) => /^budget:\d/.test(k)), "real count reservation executed");
			assert.ok([...counters.keys()].some((k) => k.startsWith("budget:t:")), "real token ledger executed");
			assert.deepEqual(factoryOptions[0].hostEnv, { ANTHROPIC_API_KEY: via.key }); assert.equal(factoryOptions[0].globalPiDir, undefined); assert.equal(factoryOptions[0].egress, true);
			assert.equal(readFileSync(join(workspace, "file"), "utf8"), "original edits");
			assert.equal(JSON.parse(readFileSync(join(logs, "canary-one.json"))).canary.sourceJobId, "one");
			assert.deepEqual(JSON.parse(readFileSync(join(logs, "canary-one.json"))).mainCredential, { source: via.source });
			assert.ok(!dockerCalls.some((args) => args.includes("--privileged")));
		} finally { await runtime.close(); }
		assert.deepEqual(readdirSync(jobs), []);
	}
});


test("queue discovery bounds empty SCAN pages as well as matching metadata", async () => {
	let pages = 0;
	await assert.rejects(canaryQueueNames({ scan: async () => { pages++; return ["1", []]; } }), /exceeded its bound/);
	assert.equal(pages, 512);
});

// Issue #978: the proxy's `docker run -d` the 30 s bound killed may still have made the container, and `close()` removed
// the proxy only after a run that answered. It removes it whenever the run was attempted; a name the run never made
// costs one `rm -f`, which exits 0 for a missing name.
test("a canary proxy whose run timed out is removed by name in close(), and it carries the helper label", async () => {
	const root = tempDir("canary-proxy-timeout-"), logs = join(root, "logs"), jobs = join(root, "jobs");
	mkdirSync(logs);
	const model = builtinChatModels("anthropic").find((m) => new URL(m.baseUrl).hostname === "api.anthropic.com").id;
	const candidate = `anthropic/${model}`;
	writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [], modelRoles: { default: { editor: candidate } } }));
	const counters = new Map(), dockerCalls = [];
	const redis = { on() {}, async ping() {}, disconnect() {}, async scan() { return ["0", []]; }, async exists() { return 0; }, async smembers() { return []; }, async set(k, v) { if (counters.has(k)) return null; counters.set(k, v); return "OK"; }, async eval(script, _n, key, token) { if (counters.get(key) !== token) return 0; if (script.includes("DEL")) counters.delete(key); return 1; }, async get(k) { return counters.get(k) ?? null; }, async expire() {} };
	// execFile's answer to a child its `timeout` killed: a rejection, the child gone, whatever the daemon went on to do.
	const execCommand = async (_bin, args) => {
		dockerCalls.push(args);
		if (args[0] === "run") throw Object.assign(new Error("Command failed: docker run"), { killed: true, signal: "SIGTERM", code: null });
		return { stdout: "", stderr: "" };
	};
	const runtime = await createCanaryRuntime({ env: { PI_LOGS_DIR: logs, PI_JOBS_DIR: jobs, PI_SANDBOX_DIR: join(root, "sandboxes"), PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_SETTINGS_FILE: join(root, "settings.json"), PI_MAX_COST_USD: "1", ANTHROPIC_API_KEY: "provider-only", PI_AUTH_FROM_PI: "0" }, options: { ...options, model: candidate }, now, execCommand, redisFactory: () => redis, queueFactory: () => ({ async getJob() { return undefined; }, async getJobCounts() { return { active: 0 }; }, async isPaused() { return false; }, async close() {} }), imagePreflightFactory: () => async () => ({ ok: true, capabilities: ["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"] }), containerFactory: () => async () => { throw new Error("no container may start"); } });
	try {
		await assert.rejects(runtime.execute({ source: {}, original: original("one"), jobId: "canary-one", maxCostMicros: 1 }), /canary Docker operation failed/);
	} finally {
		// In a finally: the runtime holds a renew timer, and an assertion that failed above must not leave it running.
		await runtime.close();
	}
	const proxyRun = dockerCalls.find((args) => args[0] === "run");
	const proxy = proxyRun[proxyRun.indexOf("--name") + 1];
	assert.match(proxy, /^pi-dispatch-canary-[0-9a-f-]{36}-proxy$/);
	assert.equal(proxyRun[proxyRun.indexOf("--label") + 1], "pi.dispatch.helper=canary-proxy");
	assert.deepEqual(dockerCalls.filter((args) => args[0] === "rm"), [["rm", "-f", proxy]], "the proxy the timed-out run may have made, by name");
	assert.ok(dockerCalls.some((args) => args.join(" ") === `network rm ${proxy.replace(/-proxy$/, "-out")}`), "and its network after it");
});

// ---- issue #1293 PR 6c: a canary under a worker stops gracefully ------------------------------------------------------------

/** A retained source and a runtime on fakes, as the replay test above builds them, with an injected signal source. */
async function signalledRuntime({ onContainer = null, onInspect = null, alter = null, env = {}, active = () => [] } = {}) {
	const { EventEmitter } = await import("node:events");
	const root = tempDir("canary-signal-"), workspace = join(root, "original"), retained = join(root, "sandboxes", "one"), logs = join(root, "logs"), jobs = join(root, "jobs");
	mkdirSync(workspace); mkdirSync(retained, { recursive: true }); mkdirSync(logs);
	const git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
	git(["init", "--template=", workspace]); writeFileSync(join(workspace, "file"), "base"); mkdirSync(join(workspace, ".pi", "skills", "edit"), { recursive: true }); writeFileSync(join(workspace, ".pi", "skills", "edit", "SKILL.md"), "---\nname: edit\ndescription: Fixture editing flow\n---\nEdit the repository.\n"); git(["-C", workspace, "add", "."]); git(["-C", workspace, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture"]);
	const sha = git(["-C", workspace, "rev-parse", "HEAD"]);
	alter?.(workspace, (...args) => git(["-C", workspace, ...args]));
	const model = builtinChatModels("anthropic").find((m) => new URL(m.baseUrl).hostname === "api.anthropic.com").id;
	const candidate = `anthropic/${model}`;
	writeFileSync(join(retained, "manifest.json"), JSON.stringify({ jobId: "one", backend: "local", baseSha: sha, workspace, createdAt: new Date(instant - 1000).toISOString(), retainUntil: new Date(instant + 86400_000).toISOString() }));
	writeFileSync(join(retained, "prompt.md"), "task"); writeFileSync(join(retained, "event.json"), "{}"); writeFileSync(join(retained, "model-roles.json"), JSON.stringify({ version: 1, roles: { editor: candidate } }));
	writeFileSync(join(logs, "one.json"), JSON.stringify(original("one", { session: { resumed: false, reason: "disabled", bytes: null } })));
	writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [], modelRoles: { default: { editor: candidate } } }));
	const counters = new Map(), dockerCalls = [];
	let checkouts = 0;
	const redis = { on() {}, async ping() {}, disconnect() {}, async scan() { return ["0", []]; }, async exists() { return 0; }, async smembers() { return []; }, async set(k, v) { if (counters.has(k)) return null; counters.set(k, v); return "OK"; }, async eval(script, _n, key, token) { if (counters.get(key) !== token) return 0; if (script.includes("DEL")) counters.delete(key); return 1; }, async get(k) { return counters.get(k) ?? null; }, async incr(k) { return this.incrby(k, 1); }, async incrby(k, n) { const value = Number(counters.get(k) ?? 0) + Number(n); counters.set(k, value); return value; }, async decr(k) { return this.incrby(k, -1); }, async decrby(k, n) { return this.incrby(k, -n); }, async expire() {} };
	const signals = new EventEmitter();
	const realExec = promisify(execFile);
	const runtime = await createCanaryRuntime({ env: { PI_LOGS_DIR: logs, PI_JOBS_DIR: jobs, PI_SANDBOX_DIR: join(root, "sandboxes"), PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_SETTINGS_FILE: join(root, "settings.json"), PI_MAX_COST_USD: "1", ANTHROPIC_API_KEY: "provider-only", PI_AUTH_FROM_PI: "0", ...env }, options: { ...options, model: candidate, count: 2 }, now, signals, restingLookMs: 1,
		execCommand: async (bin, args, opts) => { if (bin !== "docker") { if (args.includes("checkout")) checkouts++; await onInspect?.(signals); return realExec(bin, args, opts); } dockerCalls.push(args); return { stdout: "", stderr: "" }; },
		redisFactory: () => redis, queueFactory: (_connection, { name }) => {
			let looks = 0;
			const states = () => active(looks);
			const client = Promise.resolve({ get: async (key) => (key.startsWith("run:question:pause:run:") ? JSON.stringify({ question: { id: key.split(":").at(-1).repeat(64) } }) : JSON.stringify({ v: 1, generation: 1, state: states()[Number(key.at(-1))] })) });
			return { name, client, getRanges: async () => states().map((_, i) => String(i)), async getJob() { return undefined; }, async getJobCounts() { looks++; return { active: states().length }; }, async isPaused() { return false; }, async close() {} };
		}, imagePreflightFactory: () => async () => ({ ok: true, capabilities: ["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"] }),
		containerFactory: () => async (args) => {
			await onContainer?.(signals, args);
			await new Promise((resolve) => { if (args.signal.aborted) return resolve(); args.signal.addEventListener("abort", resolve, { once: true }); });
			return { code: 137, aborted: true, exitLineCode: null, exitAuth: null, tokens: null, usage: null };
		} });
	return { runtime, signals, dockerCalls, counters, candidate, records: [original("one"), original("two", { endedAt: new Date(instant - 2000).toISOString() })], gitCheckouts: () => checkouts, sandboxes: join(root, "sandboxes") };
}

test("issue #1567: a canary starts beside jobs that only wait in a paused sandbox, and beside none that works or that began to go on as it took its lease", async () => {
	const { runtime } = await signalledRuntime({ active: () => ["paused", "asleep"] });
	await runtime.close();
	// Issue #1650: with no worker here to say what those hold, a machine with a budget has no room it can be sure of.
	const unsure = await signalledRuntime({ active: () => ["paused"], env: { PI_HOST_MEMORY_BUDGET: "64g" } });
	try { await assert.rejects(unsure.runtime.inspectSource(original("one")), /cannot tell what the paused sandboxes hold/); } finally { await unsure.runtime.close(); }
	for (const active of [() => ["paused", "waking"], (look) => (look === 1 ? ["paused"] : ["waking"])]) await assert.rejects(signalledRuntime({ active }), /canary refused while jobs are active/);
});

test("issue #1662: a run without its sandbox makes room for the next, in the canary and in its preview alike; one whose job alone is gone is said by that", async () => {
	const windows = join(tempDir("canary-gone-"), "windows.json");
	writeFileSync(windows, JSON.stringify({ windows: [{ scope: "github:acme/web", from: "00:00", to: "00:01", tz: "UTC" }] }));
	const beside = await signalledRuntime({ env: { PI_PAUSE_WINDOWS_FILE: windows } }), alone = await signalledRuntime();
	try {
		const refused = (reason) => (e) => e instanceof CanaryRefusal && e.reason === reason;
		await assert.rejects(beside.runtime.inspectSource(original("one")), refused("scope"));
		for (const { runtime } of [beside, alone]) await assert.rejects(runtime.inspectSource(original("two")), refused("sandbox"));
		// A daily flow at the default count: today's run has its sandbox, those before it were swept, were kept too long ago or are another run's.
		const day = 86400_000, daily = ["one", "two", "three", "four", "five"].map((id, i) => original(id, { endedAt: new Date(instant - 1000 - i * day).toISOString() }));
		const keep = (dir, manifest) => { mkdirSync(join(alone.sandboxes, dir)); writeFileSync(join(alone.sandboxes, dir, "manifest.json"), typeof manifest === "string" ? manifest : JSON.stringify({ jobId: dir, backend: "local", ...manifest })); };
		keep("three", { createdAt: new Date(instant - 2 * day).toISOString() });
		keep("four", { jobId: "another", createdAt: new Date(instant - 1000).toISOString() });
		keep("five", "{");
		const asked = { ...options, model: alone.candidate, count: 3 };
		const taken = await admittedSources(daily, asked, { now: instant, judge: alone.runtime.inspectSource });
		const survey = (hours, records = daily) => makeCanaryRuns({ cliPath: "/x", uid: 501, now: () => instant, records: () => records, admissionFor: () => async () => {}, config: { backends: ["local"], defaultBackend: "local", envelopeFile: null, sandboxDir: alone.sandboxes, sandboxRetentionHours: hours } }).survey({ role: "editor", model: alone.candidate, flow: "edit", count: 3, capUsd: "1" });
		assert.deepEqual(taken.map((r) => r.jobId), ["one"]);
		assert.deepEqual(await survey(24), { capMicros: 1_000_000, sources: 1, shareMicros: 1_000_000 }, "the preview names as many runs as the canary then takes");
		assert.deepEqual(await survey(72), { capMicros: 1_000_000, sources: 2, shareMicros: 500_000 });
		assert.deepEqual(await survey(24, daily.slice(1)), { refusal: "canary-sandbox" });
		assert.deepEqual(await survey(0), { refusal: "canary-sandbox" }, "with retention off nothing is kept");
	} finally { await beside.runtime.close(); await alone.runtime.close(); }
});

test("issue #1293 PR 6c: one stop handler holds from before the lease to the end of close; a SIGTERM during a replay stops its container, starts no other, and gives the lease back, and a second one changes nothing", async () => {
	// Whether the replay's docker stop was asked at the signal itself, not a second later by the pause poll.
	let stoppedAtSignal = null;
	const w = await signalledRuntime({ onContainer: (signals) => queueMicrotask(() => { signals.emit("SIGTERM"); stoppedAtSignal = w.dockerCalls.some((a) => a[0] === "stop"); signals.emit("SIGTERM"); }) });
	assert.equal(w.signals.listenerCount("SIGTERM"), 1, "attached while the runtime lives");
	assert.equal(w.signals.listenerCount("SIGINT"), 1);
	assert.equal(w.counters.has(CANARY_LOCK_KEY), true, "the lease is held");
	try {
		// The first replay is stopped by the signal; the second is never started.
		await assert.rejects(executeCanary({ ...options, model: w.candidate, count: 2 }, { ...w.runtime, records: w.records, inspectSource: async (r) => w.runtime.inspectSource({ ...r, jobId: "one" }), now, id: (() => { let n = 0; return () => `canary-${++n}`; })() }), /canary experiment was stopped/);
		assert.equal(stoppedAtSignal, true, "the replay is stopped at the signal");
		assert.equal(w.dockerCalls.filter((a) => a[0] === "stop").length, 1, "one docker stop, for the replay that ran, however many signals");
		assert.deepEqual(w.dockerCalls.find((a) => a[0] === "stop"), ["stop", "-t", "5", "canary-1"]);
		assert.ok(w.dockerCalls.some((a) => a.join(" ") === "rm -f canary-1"), "its container removed");
		assert.equal(w.signals.listenerCount("SIGTERM"), 1, "still attached until close ends");
	} finally {
		await w.runtime.close();
	}
	assert.equal(w.counters.has(CANARY_LOCK_KEY), false, "the lease released");
	assert.ok(w.dockerCalls.some((a) => a[0] === "network" && a[1] === "rm"), "its network removed");
	assert.equal(w.signals.listenerCount("SIGTERM") + w.signals.listenerCount("SIGINT"), 0, "detached once close is done");
});

test("issue #1456: a replay a person asked for runs under the deployment's turns, lifted ones too; its cap and its time hold it", async () => {
	for (const [PI_MAX_TURNS, turns] of [["none", "none"], ["12", 12]]) {
		let handed = null;
		const w = await signalledRuntime({ env: { PI_MAX_TURNS }, onContainer: (signals, args) => { handed = args.job; queueMicrotask(() => signals.emit("SIGTERM")); } });
		try {
			await executeCanary({ ...options, model: w.candidate }, { ...w.runtime, records: w.records.slice(0, 1), now, id: () => "canary-turns" });
			assert.equal(handed?.maxTurns, turns, PI_MAX_TURNS);
		} finally {
			await w.runtime.close();
		}
	}
});

test("issue #1293 PR 6c: a SIGTERM before any replay (choosing its sources) starts none and still gives the lease back", async () => {
	const w = await signalledRuntime({ onInspect: (signals) => signals.emit("SIGTERM") });
	try {
		// Two sources: the signal lands while the first is restored, and the second is never restored.
		await assert.rejects(executeCanary({ ...options, model: w.candidate, count: 2 }, { ...w.runtime, records: w.records, inspectSource: async (r) => w.runtime.inspectSource({ ...r, jobId: "one" }), now }), /canary experiment was stopped/);
		assert.equal(w.gitCheckouts(), 1, "the second source is not restored after the signal");
		assert.equal(w.dockerCalls.filter((a) => a[0] === "run").length, 0, "no proxy and no replay started");
	} finally {
		await w.runtime.close();
	}
	assert.equal(w.counters.has(CANARY_LOCK_KEY), false);
	assert.equal(w.signals.listenerCount("SIGTERM"), 0);
});

test("a replay's repository is fetched from what was retained, so it holds what its base commit names and nothing else of the store", async () => {
	let loose = null;
	const w = await signalledRuntime({ alter: (workspace, git) => { writeFileSync(join(workspace, "left"), "left behind"); loose = git("hash-object", "-w", "left"); } });
	try {
		const { prepared } = await w.runtime.inspectSource({ ...original("one"), jobId: "one" });
		const has = (oid) => { try { execFileSync("git", ["-C", prepared.workspace, "cat-file", "-e", oid], { stdio: "ignore" }); return true; } catch { return false; } };
		assert.equal(readFileSync(join(prepared.workspace, "file"), "utf8"), "base");
		assert.match(readFileSync(join(prepared.jobDir, "pi", "skills", "edit", "SKILL.md"), "utf8"), /Edit the repository/);
		assert.deepEqual([has(prepared.sha), has(loose)], [true, false]);
		assert.deepEqual(readdirSync(prepared.jobDir).sort(), ["event.json", "pi", "prompt.md", "workspace"], "and the store it came from is not beside it");
	} finally { await w.runtime.close(); }
});

test("what a canary says of its base's instructions is which of the two it is: more than a job may have, or not what the commit says", () => {
	// Nothing altered comes this far any more, so the words are held where they are said.
	const source = readFileSync(new URL("../src/canary-runtime.mjs", import.meta.url), "utf8");
	assert.match(source, /materialized\.reason === REPOSITORY_ALTERED \? "canary base repository does not hold what its commit says" : "canary base instructions exceed the materializer limits"/);
});

test("issue #1650: a run whose job is gone makes room for the next, one that cannot be replayed for another reason refuses them all, and with none left the refusal is said", async () => {
	const records = ["a", "b", "c", "d"].map((id, i) => original(id, { endedAt: new Date(instant - 1000 * (i + 1)).toISOString() }));
	const tried = [];
	const go = (why) => executeCanary({ ...options, count: 2 }, { records, now, inspectSource: async (r) => { if (why[r.jobId]) throw new CanaryRefusal(why[r.jobId], `no ${r.jobId}`); return { of: r.jobId }; }, execute: async ({ source, original: o }) => { assert.equal(source.of, o.jobId, "each replay its own source"); tried.push(o.jobId); return { outcome: "completed", tokens: { cost: 0 } }; } });
	const report = await go({ a: "scope", c: "scope" });
	assert.deepEqual([report.rows.map((r) => r.sourceJobId), report.allocatedMicros], [["b", "d"], 1_000_000]);
	await assert.rejects(go({ a: "scope", b: "window" }), /no b/);
	await assert.rejects(go({ a: "scope", b: "scope", c: "scope", d: "scope" }), /no d/);
	assert.deepEqual(tried, ["b", "d"]);
	// Issue #1662: so does a run without its sandbox, and with none left a run that still had one says why.
	assert.deepEqual((await go({ a: "sandbox", c: "scope" })).rows.map((r) => r.sourceJobId), ["b", "d"]);
	await assert.rejects(go({ a: "sandbox", b: "sandbox", c: "sandbox", d: "sandbox" }), /no d/);
	await assert.rejects(go({ a: "sandbox", b: "scope", c: "sandbox", d: "sandbox" }), /no b/);
	await assert.rejects(go({ a: "sandbox", b: "room" }), /no b/);
	const lowered = await executeCanary({ ...options, count: 2 }, { records, now, inspectSource: async (r) => r, execute: async ({ original: o }) => ({ outcome: "completed", tokens: null, ...(o.jobId === "b" ? { capMicros: 200_000 } : {}) }) });
	assert.deepEqual([lowered.rows.map((r) => r.capMicros), lowered.allocatedMicros], [[500_000, 200_000], 700_000]);
});
