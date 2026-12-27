import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RELAY_TOKEN_RE, emptyRelayCounts } from "../src/model-relay-contract.mjs";
import { makeRelayFolders, readRelayCounts, readRelayGrant, relayFolders, relayPlace, writeRelayCounts } from "../src/model-relay-files.mjs";
import { RELAY_AFTER_LIMIT_MS, RELAY_LEASE_MS, RELAY_RENEW_MS, askRelay, clearRelayFiles, makeModelRelayGate, openRelayGrant, relayForJob, relayPlan } from "../src/model-relay-job.mjs";
import { relayProven, setRelayProven } from "../src/model-relay-files.mjs";
import { RELAY_STAYS } from "../src/model-relay-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const KEY = "sk-ant-api03-the-real-one";
const job = (more = {}) => ({ provider: "anthropic", model: "claude-haiku-5-5", ...more });

test("the keys of the job's own providers go, each other key says why it stays, and a key a person forwards for a tool is left alone", () => {
	const env = { ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: "sk-openai-forwarded", MISTRAL_API_KEY: "m" };
	assert.deepEqual(relayPlan({ env, job: job() }), { providers: { anthropic: { key: KEY, models: null } }, stays: {} });
	assert.deepEqual(Object.keys(relayPlan({ env, job: job({ auxiliaryModels: ["openai/gpt-5.5", "mistral/x"] }) }).providers), ["anthropic", "openai"]);
	assert.deepEqual(Object.keys(relayPlan({ env, job: job({ watch: { stage: "decision" }, watchDecisionModel: { provider: "openai", model: "gpt-5.5" } }) }).providers), ["anthropic", "openai"]);
	const stays = (more) => { const plan = relayPlan({ env, job: job(), ...more }); assert.deepEqual(plan.providers, {}); return plan.stays; };
	assert.deepEqual(stays({ job: job({ provider: "mistral", model: "x" }) }), { mistral: "not-served" });
	assert.deepEqual(stays({ subscriptionAuth: [{ provider: "anthropic" }] }), { anthropic: "subscription" });
	assert.deepEqual(stays({ env: { ANTHROPIC_API_KEY: "sk-ant-oat01-x" } }), { anthropic: "sign-in-token" });
	assert.deepEqual(stays({ env: { ANTHROPIC_AUTH_TOKEN: "x" } }), { anthropic: "sign-in-token" });
	assert.deepEqual(stays({ env: { PI_DISPATCH_KEYLESS: "1" }, job: job({ provider: "ollama", model: "q" }) }), { ollama: "no-key" });
	assert.deepEqual(stays({ env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_AUTH_TOKEN: "x" } }), { anthropic: "sign-in-token" }, "pi would send the bearer, not the key");
	assert.deepEqual(stays({ env: { ANTHROPIC_API_KEY: KEY, MY_TOOL: `Bearer ${KEY}` } }), { anthropic: "given-twice" });
	for (const entry of [{ baseUrl: "https://gateway.example" }, { models: [{ id: "a", baseUrl: "https://gateway.example" }] }]) assert.deepEqual(stays({ overlayModels: { providers: { anthropic: entry } } }), { anthropic: "own-address" });
	assert.deepEqual(stays({ env: {}, job: job({ provider: "constructor" }) }), { constructor: "not-served" });
	for (const word of ["not-served", "subscription", "sign-in-token", "own-address", "no-key", "given-twice"]) assert.ok(Object.hasOwn(RELAY_STAYS, word));
});

test("a job with a model list may use those and what it was given to decide with, and a price the overlay sets goes along", () => {
	const plan = relayPlan({ env: { ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: "sk-openai-real" }, job: job({ models: ["anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-5"], auxiliaryModels: ["openai/gpt-5.5"] }), overlayModels: { providers: { anthropic: { modelOverrides: { "claude-haiku-5-5": { cost: { input: 9 } } } } } } });
	assert.deepEqual(plan.providers.anthropic.models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
	assert.deepEqual(plan.providers.openai.models, ["gpt-5.5"]);
	assert.equal(plan.providers.anthropic.costs["claude-haiku-5-5"].input, 9);
	assert.equal(plan.providers.openai.costs, undefined);
});

const open = (cwd, more = {}) => {
	const env = { ANTHROPIC_API_KEY: KEY, OTHER: "x" };
	const ticks = [];
	const timers = { setInterval: (run, ms) => { ticks.push({ run, ms }); return { unref() {} }; }, clearInterval: () => { ticks.length = 0; } };
	const grant = openRelayGrant({ cwd, env, plan: relayPlan({ env, job: job() }), job: "gh-1", port: 7791, mode: "count", capMicros: 500, now: () => 1_000_000, timers, ...more });
	return { env, grant, ticks, folders: relayFolders(cwd) };
};

test("an attempt's grant: the key leaves the environment for the token, a wait ends the token, going on makes another with the same counts, and the end takes everything away", async () => {
	const cwd = tempDir("pd-relay-job-");
	const { env, grant, ticks, folders } = open(cwd);
	const first = env.ANTHROPIC_API_KEY;
	assert.match(first, RELAY_TOKEN_RE);
	assert.ok(!JSON.stringify(env).includes(KEY));
	assert.deepEqual(JSON.parse(env.PI_JOB_MODEL_RELAY), { url: "http://host.docker.internal:7791", providers: ["anthropic"] });
	const held = readRelayGrant(folders, first);
	assert.deepEqual([held.job, held.expiresAt, held.capMicros, held.providers.anthropic.key], ["gh-1", 1_000_000 + RELAY_LEASE_MS, null, KEY], "count mode judges no cap, so its grant holds none");
	assert.equal(ticks[0].ms, RELAY_RENEW_MS);
	grant.withdraw();
	assert.equal(readRelayGrant(folders, first), null);
	ticks[0].run();
	assert.deepEqual(readdirSync(folders.grants), [], "a renewal while the sandbox waits brings no token back");
	const second = grant.reissue();
	assert.notEqual(second, first);
	assert.equal(readRelayGrant(folders, second).id, grant.id);
	assert.equal(readRelayGrant(folders, first), null);
	assert.deepEqual(grant.tokens(), [first, second]);
	writeRelayCounts(folders, { ...emptyRelayCounts(grant.id), calls: 2, open: 1, costMicros: 70 });
	const counts = await grant.close({ sleep: async () => writeRelayCounts(folders, { ...emptyRelayCounts(grant.id), calls: 2, costMicros: 90 }) });
	assert.deepEqual([counts.calls, counts.open, counts.costMicros], [2, 0, 90], "the last call's cost is waited for");
	assert.deepEqual([readdirSync(folders.grants), readdirSync(folders.counts), ticks.length], [[], [], 0]);
});

test("a job with a time limit has a token that ends five minutes after it; enforce mode's grant holds the cap; podman's address is its own", () => {
	const cwd = tempDir("pd-relay-job-");
	const { env, folders } = open(cwd, { leftMs: () => 60_000, mode: "enforce", bin: "podman" });
	const held = readRelayGrant(folders, env.ANTHROPIC_API_KEY);
	assert.deepEqual([held.expiresAt, held.capMicros], [1_000_000 + 60_000 + RELAY_AFTER_LIMIT_MS, 500]);
	assert.match(env.PI_JOB_MODEL_RELAY, /host\.containers\.internal/);
});

test("a run that made no call counted nothing, counts nobody can read are not known, and a relay that never finishes is not waited for long", async () => {
	const cwd = tempDir("pd-relay-job-");
	assert.equal((await open(cwd).grant.close()).calls, 0);
	const unread = open(cwd);
	writeFileSync(join(unread.folders.counts, `${unread.grant.id}.json`), "{");
	assert.equal(await unread.grant.close(), null);
	const stuck = open(cwd);
	writeRelayCounts(stuck.folders, { ...emptyRelayCounts(stuck.grant.id), calls: 1, open: 1 });
	let slept = 0;
	assert.equal((await stuck.grant.close({ sleep: async (ms) => { slept += ms; } })).unread, 1, "a call that never ended is one nobody could read");
	assert.equal(slept, 1_000);
});

test("nothing to relay opens nothing, and a grant that cannot be written changes no environment", () => {
	const cwd = tempDir("pd-relay-job-");
	assert.equal(openRelayGrant({ cwd, env: {}, plan: { providers: {}, stays: {} }, job: "a", port: 1, mode: "count" }), null);
	assert.equal(existsSync(join(cwd, "model-relay")), false);
	const env = { ANTHROPIC_API_KEY: "short" };
	assert.throws(() => openRelayGrant({ cwd, env, plan: relayPlan({ env, job: job() }), job: "a", port: 1, mode: "count" }));
	assert.deepEqual(env, { ANTHROPIC_API_KEY: "short" });
});

test("the relay is asked through the proxy the way a job would, and each way it can fail has its word", async () => {
	const said = '{"relay":"pi-dispatch","version":1}';
	const ok = `HTTP/1.1 200 Connection established\nHTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n${said}`;
	const asked = [];
	const ask = (stdout, code) => askRelay({ bin: "podman", proxy: "p", port: 7791, run: async (...args) => { asked.push(args[2]); return { code, stdout }; } });
	assert.deepEqual(await ask(ok, 0), { up: true });
	assert.deepEqual([asked[0][0], asked[0][1], asked[0].at(-1)], ["exec", "p", "host.containers.internal:7791"]);
	assert.deepEqual(await ask("HTTP/1.1 403 Forbidden\n", 9), { up: false, why: "rules" });
	assert.deepEqual(await ask("HTTP/1.1 503 Service Unavailable\n", 9), { up: false, why: "down" });
	assert.deepEqual(await ask("", 125), { up: false, why: "unread" });
	assert.deepEqual(await ask(ok.replace(said, '{"relay":"pi-dispatch","version":2}'), 0), { up: false, why: "other" });
	assert.deepEqual(await ask(ok.replace(said, "<html>"), 0), { up: false, why: "down" });
	const from = (place, mine) => askRelay({ proxy: "p", port: 7791, place: mine, run: async () => ({ code: 0, stdout: ok.replace(said, JSON.stringify({ relay: "pi-dispatch", version: 1, place })) }) });
	assert.deepEqual(await from("a", "a"), { up: true });
	assert.deepEqual([await from("a", "b"), await from(undefined, "b"), await from("a", null)], Array(3).fill({ up: false, why: "other" }), "another folder's relay knows none of this one's grants");
});

test("an upgrade alone changes no job; once a job reached the relay here a silent one holds the jobs; and a machine that asked for it waits from the first", async () => {
	const cwd = tempDir("pd-relay-job-");
	let up = false;
	const go = (more) => relayForJob({ setting: "auto", bin: "docker", armed: true, cwd, ask: async () => (up ? { up: true } : { up: false, why: "down" }), ...more });
	assert.deepEqual(await go(), { relay: false, why: "not-set-up" });
	assert.deepEqual(await go({ setting: "count" }), { wait: "down" });
	assert.equal(relayProven(cwd), false);
	up = true;
	assert.deepEqual(await go(), { relay: true, mode: "count" });
	assert.equal(relayProven(cwd), true);
	assert.deepEqual(await go({ enforced: () => true }), { relay: true, mode: "enforce" });
	assert.deepEqual(await go({ setting: "count", enforced: () => true }), { relay: true, mode: "count" });
	up = false;
	assert.deepEqual(await go(), { wait: "down" });
	const never = async () => assert.fail("asked for a job that does not use it");
	for (const [more, why] of [[{ setting: "off" }, "off"], [{ optedOut: true }, "project"], [{ bin: "openshell" }, "venue"], [{ bin: undefined }, "venue"], [{ armed: false }, "no-egress"]]) assert.deepEqual(await go({ ...more, ask: never }), { relay: false, why });
	setRelayProven(cwd, false);
	assert.deepEqual(await go(), { relay: false, why: "not-set-up" });
});

test("a worker clears at its start what one that died left", () => {
	const cwd = tempDir("pd-relay-job-");
	open(cwd, { now: () => Date.now() });
	const logs = [];
	assert.deepEqual(clearRelayFiles(cwd), { removed: 0, failed: 0 }, "this very worker's");
	assert.deepEqual(clearRelayFiles(cwd, { identity: () => ({ alive: false, start: null }), log: (...line) => logs.push(line) }), { removed: 1, failed: 0 });
	assert.deepEqual(readdirSync(makeRelayFolders(cwd).grants), []);
	assert.equal(logs.length, 1);
	assert.deepEqual(clearRelayFiles(tempDir("pd-relay-none-")), { removed: 0, failed: 0 });
});

test("a relay of another folder holds the job, and proves nothing about this one", async () => {
	const cwd = tempDir("pd-relay-job-");
	const mine = relayPlace(makeRelayFolders(cwd));
	assert.match(mine, /^[0-9a-f]{32}$/);
	assert.equal(relayPlace(relayFolders(cwd)), mine, "it keeps its name");
	assert.equal(relayPlace(relayFolders(tempDir("pd-relay-none-"))), null);
	let answers = "another";
	const gate = makeModelRelayGate({ cwd, setting: "count", port: 1, egress: true, proxy: "p", hostEnv: {}, binOf: () => "docker", build: () => ({ ANTHROPIC_API_KEY: KEY }), ask: async ({ place }) => (place === answers ? { up: true } : { up: false, why: "other" }) });
	assert.deepEqual(await gate(job()), { wait: "other" });
	assert.equal(relayProven(cwd), false);
	answers = mine;
	assert.deepEqual(await gate(job()), { relay: true, mode: "count" });
});

test("the question before a job reads the names that job would get: none for a kind that gets none", async () => {
	const names = [];
	const gate = makeModelRelayGate({ cwd: tempDir("pd-relay-job-"), setting: "count", port: 1, egress: true, proxy: "p", hostEnv: {}, forwardEnv: ["OTHER"], binOf: () => "docker", build: ({ forwardEnv }) => (names.push(forwardEnv), { ANTHROPIC_API_KEY: KEY, ...(forwardEnv.length > 0 ? { OTHER: KEY } : {}) }), ask: async () => ({ up: true }) });
	assert.deepEqual((await gate(job())).stays, { anthropic: "given-twice" });
	for (const more of [{ council: {} }, { watch: {} }, { answerDraft: {} }, { taskDraft: {} }, { purpose: "merge-review" }]) assert.equal((await gate(job(more))).relay, true, JSON.stringify(more));
	assert.deepEqual(names, [["OTHER"], [], [], [], [], []]);
});

test("a grant is written again before it runs out, and its end is one answer however often it is asked", async () => {
	const cwd = tempDir("pd-relay-job-");
	let clock = 1_000_000;
	let tick = null;
	const env = { ANTHROPIC_API_KEY: KEY };
	const grant = openRelayGrant({ cwd, env, plan: relayPlan({ env, job: job() }), job: "a", port: 1, mode: "count", now: () => clock, timers: { setInterval: (run, ms) => { assert.equal(ms, RELAY_RENEW_MS); tick = run; }, clearInterval: () => { tick = null; } } });
	const ends = () => readRelayGrant(relayFolders(cwd), grant.tokens()[0])?.expiresAt;
	const first = ends();
	clock += RELAY_RENEW_MS;
	tick();
	assert.equal(ends(), first + RELAY_RENEW_MS);
	assert.equal(grant.tokens().length, 1, "the same token");
	writeRelayCounts(relayFolders(cwd), { ...emptyRelayCounts(grant.id), calls: 3, open: 1, unread: 1 });
	const [one, two] = await Promise.all([grant.close({ settleMs: 0 }), grant.close()]);
	assert.equal(one, two);
	assert.deepEqual([one.calls, one.unread, one.open], [3, 2, 0], "a call that never ended did not say what it used");
	assert.deepEqual([tick, ends(), readRelayCounts(relayFolders(cwd), grant.id)], [null, undefined, null]);
});
