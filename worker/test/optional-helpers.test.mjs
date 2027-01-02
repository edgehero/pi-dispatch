import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig, optionalModelsFrom } from "../src/config.mjs";
import { configuredSubscriptions } from "../src/subscription-config.mjs";
import { makeCredentialRefresher, renewedForStart, CREDENTIAL_STOP_BEFORE_MS } from "../src/credential-refresh.mjs";
import { missingHelperWhy, optionalHelpersOf, optionalModelsProblem, recordedMissingHelpers, withoutHelpers } from "../src/optional-helpers.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { makeFindOptionalModels } from "../src/triggers-file.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { HOUR, MODEL, NOW, refOf, ROWS, run, world } from "./helpers/login-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1847: a job goes on without a helper a person named, before its start and while it runs. Through the real sign-in service, quota
// store and subscription runtime, and the worker's own pickup, with one plan of the helper's that is full.

const OWN = "openai", HELPER = "anthropic", helper = refOf(HELPER);
const data = { models: [refOf(OWN), helper], auxiliaryModels: [helper], maxCostUsd: "1" };
const job = { kind: "github", provider: OWN, model: MODEL[OWN], models: [refOf(OWN), helper], auxiliaryModels: [helper], maxCostMicros: 1_000_000 };
/** A world whose helper's plan reads `used` percent, with a runtime that has these lists. */
async function setup({ used = 100, optionalModels = [helper], named = null, reserve = null, ...more } = {}) {
	const w = await world({ optionalModels, optionalNamed: () => named, reserve, ...more });
	w.used["claude-a"] = used;
	await w.runtime.usage("claude-a");
	return w;
}

test("a job starts without an optional helper whose plan is full, and the record says which and why", async () => {
	const w = await setup();
	const got = await run(w, OWN, { data });
	assert.equal(got.end?.outcome, "completed", JSON.stringify(got.moved));
	const [handed] = got.handed;
	assert.deepEqual([handed.job.models, handed.job.auxiliaryModels], [[refOf(OWN)], undefined], "the container does not know the helper");
	assert.deepEqual(got.logins, [["chatgpt-a"]], "and gets no sign-in for it");
	assert.deepEqual(got.records.at(-1).result.helpersMissing, [{ model: helper, why: "full" }]);
	const kept = buildRecord({ job: got.job, result: got.records.at(-1).result, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString() });
	assert.deepEqual(kept.helpersMissing, [{ model: helper, why: "full" }], "and the record that is written");
	assert.deepEqual(got.logs.filter(([event]) => event === "auxiliary_model_omitted").map(([, f]) => [f.model, f.why]), [[helper, "full"]]);
});

test("without the setting, and where its automation needs every helper, the job waits as it always did", async () => {
	for (const lists of [{ optionalModels: null }, { optionalModels: [helper], named: [] }, { optionalModels: ["anthropic/claude-haiku-5-5"] }]) {
		const w = await setup(lists);
		const answer = await w.runtime.check(job);
		assert.deepEqual([answer.ok, answer.wait, answer.auxiliary], [false, "subscription-quota", true], JSON.stringify(lists));
	}
	const w = await setup({ optionalModels: null, named: [helper] });
	assert.deepEqual((await w.runtime.check(job)).omitted, [{ model: helper, why: "full" }], "the automation's own list");
});

test("a helper with room is there, at its reserve it is not, and signed out it is not", async () => {
	const room = await setup({ used: 20 });
	const all = await room.runtime.check(job);
	assert.deepEqual([all.ok, all.omitted, all.managed.map((row) => row.provider).sort()], [true, undefined, [HELPER, OWN].sort()]);
	const reserve = await setup({ used: 90, reserve: 85 });
	assert.deepEqual((await reserve.runtime.check(job)).omitted, [{ model: helper, why: "reserve" }]);
	const out = await setup({ used: 20 });
	await out.auth.logout("claude-a");
	assert.deepEqual((await out.runtime.check(job)).omitted, [{ model: helper, why: "signed-out" }]);
});

test("what the job itself runs on is never left out: its model, its fallbacks, its pool, its decisions and a council", async () => {
	const w = await setup({ optionalModels: [refOf(OWN), helper] });
	const waits = async (more) => { const got = await w.runtime.check({ ...job, ...more }); return [got.ok, got.wait, got.omitted]; };
	const held = [false, "subscription-quota", undefined];
	assert.deepEqual(await waits({ provider: HELPER, model: MODEL[HELPER], auxiliaryModels: [refOf(OWN), helper] }), held);
	assert.deepEqual(await waits({ fallbackModels: [helper] }), held);
	assert.deepEqual(await waits({ answerDecisionModel: { provider: HELPER, id: MODEL[HELPER] } }), held);
	assert.deepEqual(await waits({ purpose: "council" }), held);
});

test("a helper that fills between the pickup and the lease puts the job back for a second; the next pickup goes without it", async () => {
	const w = await setup({ used: 20 });
	const early = await w.runtime.check(job);
	assert.equal(early.omitted, undefined);
	w.used["claude-a"] = 100;
	await w.runtime.usage("claude-a");
	const got = await w.runtime.prepare(job, { deadlineAt: NOW + HOUR, attemptId: "a" });
	assert.deepEqual([got.ok, got.wait, got.until], [false, "subscription-quota", NOW + 1_000]);
	assert.equal((await w.runtime.prepare(withoutHelpers(job, [{ model: helper }]), { deadlineAt: NOW + HOUR, attemptId: "a" })).ok, true);
});

test("a lease is optional only where nothing but such helpers uses its login", async () => {
	const w = await setup({ used: 20 });
	const optional = async (more) => Object.fromEntries((await w.runtime.prepare({ ...job, ...more }, { deadlineAt: NOW + HOUR, attemptId: "a" })).snapshots.map((s) => [s.provider, s.optional]));
	assert.deepEqual(await optional({}), { [OWN]: undefined, [HELPER]: true });
	const other = "anthropic/claude-haiku-5-5";
	assert.deepEqual(await optional({ models: [...job.models, other], auxiliaryModels: [helper, other] }), { [OWN]: undefined, [HELPER]: undefined }, "another helper of that login is needed");
});

const lease = (provider, more = {}) => ({ provider, connectionId: `${provider}-a`, generation: 1, deadlineAt: NOW + HOUR, expiresAt: NOW + 2 * HOUR, env: { OPENAI_API_KEY: "token.openai.1", ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-token" }, ...more });

test("a running job goes on when an optional helper's sign-in ends, and ends when its own does", async () => {
	const at = { now: NOW }, drops = [], ended = [], stops = [], asked = [];
	const refresher = makeCredentialRefresher({
		subscriptions: [lease(OWN), lease(HELPER, { optional: true })], now: () => at.now, write: (drop) => drops.push(drop),
		extend: async (one, { deadlineAt }) => { asked.push(one.provider); return one.provider === OWN && at.now < NOW + 3 * HOUR ? { ...one, deadlineAt, expiresAt: deadlineAt + HOUR } : null; },
		onExpired: (kind) => stops.push(kind), onHelperEnded: (provider) => ended.push(provider),
	});
	at.now = NOW + HOUR - 5 * 60_000;
	await refresher.check();
	assert.deepEqual([ended, stops], [[], []], "both are good for some minutes");
	at.now = NOW + HOUR - CREDENTIAL_STOP_BEFORE_MS;
	await refresher.check();
	assert.deepEqual([ended, stops], [[HELPER], []], "the helper's ended, and the job goes on");
	asked.length = 0;
	at.now = NOW + HOUR + 20 * 60_000;
	await refresher.check();
	assert.deepEqual([asked, ended, stops], [[OWN], [HELPER], []], "said once, and not asked for again");
	assert.deepEqual(drops.at(-1).subscriptions.map((row) => row.provider), [OWN], "the lease that is over goes out of the drop");
	at.now = NOW + 4 * HOUR;
	await refresher.check();
	assert.deepEqual(stops, ["subscription"], "its own sign-in still ends it");
});

test("a run that slept goes on without an optional helper that is not to be had, and not without its own", async () => {
	const ask = (subscriptions) => renewedForStart({ subscriptions, extend: async (one, { deadlineAt }) => (one.provider === OWN ? { ...one, deadlineAt, expiresAt: deadlineAt + HOUR } : null) }, { now: () => NOW + HOUR });
	const got = await ask([lease(OWN), lease(HELPER, { optional: true })]);
	assert.deepEqual([got.ended, got.refresh.subscriptions.map((row) => row.provider)], [[HELPER], [OWN]]);
	await assert.rejects(ask([lease(OWN), lease(HELPER)]), /no usable lease/);
});

test("the automation's list is read from its live file, and a doubt needs every helper", () => {
	const path = join(tempDir("optional-helpers-"), "triggers.json");
	const entry = (own) => ({ on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", models: data.models, auxiliaryModels: data.auxiliaryModels, maxCostUsd: "1", ...own } });
	const of = (own) => { writeFileSync(path, JSON.stringify({ version: 9, triggers: [entry(own)] })); return makeFindOptionalModels({ triggersPath: path })({ kind: "github", repo: "org/repo", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "go" } } }); };
	assert.deepEqual(of({ optionalModels: [helper] }), [helper]);
	assert.deepEqual(of({ optionalModels: [] }), []);
	assert.equal(of({}), null, "it says nothing: the machine's list counts");
	assert.equal(makeFindOptionalModels({ triggersPath: path })({ kind: "local" }), null, "a job of no automation");
	assert.deepEqual(makeFindOptionalModels({ triggersPath: join(path, "gone") })({ kind: "github", trigger: { matched: { index: 0 } } }), [], "a file nobody can read");
	assert.throws(() => parseTriggers(JSON.stringify({ version: 9, triggers: [entry({ optionalModels: [refOf(OWN)] })] }), "f"), /run\.optionalModels has an entry that is not in run\.auxiliaryModels/);
	assert.throws(() => parseTriggers(JSON.stringify({ version: 9, triggers: [entry({ optional_models: [helper] })] }), "f"), /did you mean run\.optionalModels/);
});

test("the machine's list has the grammar of the allowed models, and a bad one refuses the start", () => {
	assert.equal(optionalModelsFrom({}), null);
	assert.deepEqual(optionalModelsFrom({ PI_OPTIONAL_MODELS: "a/b,c/d" }), ["a/b", "c/d"]);
	for (const bad of ["a/b, c/d", "a/b,", "b", "a/b,a/b"]) assert.throws(() => optionalModelsFrom({ PI_OPTIONAL_MODELS: bad }), /invalid PI_OPTIONAL_MODELS/);
	assert.deepEqual(loadConfig({ PI_OPTIONAL_MODELS: "a/b" }).optionalModels, ["a/b"]);
});

test("the small parts: which waits count, the list's own rules, the job without them and what a record keeps", () => {
	assert.deepEqual(["subscription-quota", "subscription-reserve", "login-signed-out", "subscription-owner", "subscription-usage"].map((wait) => missingHelperWhy({ ok: false, wait })), ["full", "reserve", "signed-out", null, null]);
	assert.equal(missingHelperWhy({ ok: false, reason: "auth-connection-missing" }), null);
	assert.deepEqual([optionalModelsProblem([], undefined), optionalModelsProblem("x", []), optionalModelsProblem(["A/B"], ["a/b"])], [null, "must be an array of provider/model strings", null]);
	assert.deepEqual(optionalHelpersOf({ auxiliaryModels: ["a/b", "c/d"] }, ["A/B", "x/y"], () => true), ["a/b"]);
	assert.deepEqual(withoutHelpers({ models: ["o/m", "a/b", "c/d"], auxiliaryModels: ["a/b", "c/d"], modelRoles: { strong: "a/b", fast: "o/m" } }, [{ model: "a/b" }]), { models: ["o/m", "c/d"], auxiliaryModels: ["c/d"], modelRoles: { fast: "o/m" } });
	assert.deepEqual(recordedMissingHelpers([{ model: "a/b", why: "ended", at: 5, secret: "x" }, { model: "a/b", why: "full" }, { model: "nope", why: "full" }, { model: "c/d", why: "because" }, { model: "e/f", why: "full", at: 9 }]), [{ model: "a/b", why: "ended", at: 5 }, { model: "e/f", why: "full" }]);
	assert.equal(recordedMissingHelpers("x"), null);
});

// ── where the job's own model goes past its plan ───────────────────────────────────────────────────────────────────

const PAID = ROWS.map((row) => (row.id === "claude-a" ? { ...row, extraUsageCreditMicros: 5_000_000 } : row));
const claudeJob = { kind: "github", provider: HELPER, model: MODEL[HELPER], models: [helper, refOf(OWN)], auxiliaryModels: [refOf(OWN)], maxCostMicros: 1_000_000 };
/** The job's own Claude plan is full and its owner turned paid extra usage on. */
async function pastPlan({ extra = "claude-a", ...more } = {}) {
	const w = await world({ rows: PAID, optionalModels: [refOf(OWN)], ...more });
	w.extra = extra;
	w.used["claude-a"] = 100;
	await w.runtime.usage("claude-a");
	return w;
}

test("a job that goes on with paid extra usage leaves out a helper without a login too, and keeps one that has room", async () => {
	const w = await pastPlan();
	const kept = await w.runtime.check(claudeJob);
	assert.deepEqual([kept.ok, kept.omitted, kept.managed.map((row) => [row.provider, row.onExtraUsage === true])], [true, undefined, [[HELPER, true], [OWN, false]]]);
	await w.auth.logout("chatgpt-a");
	const without = await w.runtime.check(claudeJob);
	assert.deepEqual([without.ok, without.omitted, without.mayMiss], [true, [{ model: refOf(OWN), why: "signed-out" }], [refOf(OWN)]], JSON.stringify(without));
	const needed = await (await pastPlan({ optionalModels: null })).runtime.check(claudeJob);
	assert.equal(needed.ok, true, "a needed helper with room");
});

test("extra usage is never what pays for a helper: on the job's own full login it is left out", async () => {
	const other = "anthropic/claude-haiku-5-5";
	const shared = { ...claudeJob, models: [helper, other], auxiliaryModels: [other] };
	const w = await pastPlan({ optionalModels: [other] });
	const answer = await w.runtime.check(shared);
	assert.deepEqual([answer.ok, answer.omitted, answer.managed[0].onExtraUsage], [true, [{ model: other, why: "full" }], true], JSON.stringify(answer));
});

test("on the credit of a plan none of that login's helpers comes along, and the credit is asked for the job without them", async () => {
	const other = "anthropic/claude-haiku-5-5", asked = [];
	const w = await pastPlan({ extra: null, rows: ROWS, optionalModels: [other, refOf(OWN)], credits: () => ({ look: async ({ routes }) => (asked.push(routes.map((ref) => `${ref.provider}/${ref.id}`)), { ok: true }) }) });
	await w.auth.logout("chatgpt-a");
	const answer = await w.runtime.check({ ...claudeJob, payers: {}, models: [helper, other, refOf(OWN)], auxiliaryModels: [other, refOf(OWN)] });
	assert.equal(answer.ok, true, JSON.stringify(answer));
	assert.deepEqual(answer.omitted.map(({ model, why }) => [model, why]).sort(), [[other, "credit"], [refOf(OWN), "signed-out"]].sort());
	assert.equal(answer.managed[0].onCredit, true);
	assert.ok(asked.length > 0 && asked.every((refs) => !refs.includes(other)), JSON.stringify(asked));
});

test("a retest the job's own login just claimed goes back where a helper puts the job back", async () => {
	const w = await setup({ used: 20 });
	await w.blocked("chatgpt-a");
	// The helper's plan fills right as the lease is made: after the first look of `prepare`, before its second.
	assert.equal((await w.runtime.check(job)).ok, true);
	w.used["claude-a"] = 100;
	w.clock.at += 10 * 60_000;
	const got = await w.runtime.prepare({ ...job }, { deadlineAt: w.clock.at + HOUR, attemptId: "b" });
	assert.deepEqual([got.ok, got.wait, got.until], [false, "subscription-quota", w.clock.at + 1_000], JSON.stringify(got));
	assert.equal((await w.trialOf("chatgpt-a"))?.attemptId ?? null, null, "not kept for hours");
	const next = await w.runtime.check(job);
	assert.deepEqual(next.omitted, [{ model: helper, why: "full" }]);
	assert.equal((await w.runtime.prepare(withoutHelpers(job, next.omitted), { deadlineAt: w.clock.at + HOUR, attemptId: "c" })).ok, true);
});

// ── the wiring: what each part hands the next ──────────────────────────────────────────────────────────────────────

test("the worker's own setting reaches the runtime and what this host publishes", async () => {
	const w = await world();
	const root = tempDir("optional-helpers-config-");
	const policy = join(root, "connections.json");
	writeFileSync(policy, JSON.stringify({ version: 1, connections: [{ id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner" }], bindings: { openai: "chatgpt-main" } }), { mode: 0o600 });
	const config = { authConnectionsFile: policy, authStoreDir: join(root, "auth"), settingsFile: join(root, "settings.json"), workerName: "owner", globalPiDir: join(root, "overlay"), jobsDir: join(root, "jobs"), sandboxDir: join(root, "sandboxes") };
	const published = async (optionalModels) => (await configuredSubscriptions({ config: { ...config, optionalModels }, redis: w.redis, now: () => NOW }).runtime.status()).connections.map((row) => row.optionalModels);
	assert.deepEqual(await published([helper]), [[helper]]);
	assert.deepEqual(await published(null), [undefined]);
});

test("a helper whose sign-in ends while the container runs is in the record, with when, and its runner was told which it may miss", async () => {
	const w = await setup({ used: 20 });
	const got = await run(w, OWN, { data, options: { activityLimits: { idleMinutes: 30, stallMinutes: 0 } }, deps: {
		activityLimits: { idleMinutes: 30, stallMinutes: 0 }, imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap", "idleWatch", "credentialRefresh"] }),
		extendSubscriptionAuth: async () => null,
	}, container: async (args) => {
		assert.deepEqual(args.job.mayMiss, [helper]);
		args.credentialRefresh.onHelperEnded(HELPER);
		args.credentialRefresh.onHelperEnded(HELPER);
		return { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false };
	} });
	assert.equal(got.end?.outcome, "completed", String(got.end?.stack ?? got.end));
	assert.deepEqual(got.records.at(-1).result.helpersMissing, [{ model: helper, why: "ended", at: NOW }]);
});

test("a frozen job is woken though an optional helper's lease is over, and a renewal that comes late does not bring it back", async () => {
	const at = { now: NOW }, drops = [], late = [];
	const refresher = makeCredentialRefresher({
		subscriptions: [lease(OWN, { deadlineAt: NOW + 3 * HOUR, expiresAt: NOW + 4 * HOUR }), lease(HELPER, { optional: true })], now: () => at.now, write: (drop) => drops.push(drop),
		extend: (one, { deadlineAt }) => new Promise((resolve) => late.push(() => resolve({ ...one, deadlineAt, expiresAt: deadlineAt + HOUR }))), onExpired: () => assert.fail("it goes on"),
	});
	at.now = NOW + HOUR - 5 * 60_000;
	const ticks = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
	const check = refresher.check();
	await ticks();
	assert.equal(late.length, 1, "asked, and not answered yet");
	at.now = NOW + HOUR - CREDENTIAL_STOP_BEFORE_MS;
	void refresher.check();
	await ticks();
	late[0]();
	await check;
	await ticks();
	assert.deepEqual(drops, [], "its late renewal is written nowhere");
	assert.equal(await refresher.resume(), true);
});
