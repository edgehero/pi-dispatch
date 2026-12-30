// Issue #1108: a random pool's candidates checked before a run draws them. The free key read (OpenRouter's), its record
// field, doctor's lines and the one line both doctor and the console say for each candidate.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { collectChecks } from "./helpers/doctor.mjs";
import { defaultReadProviderKey } from "../src/doctor.mjs";
import { poolKeyReadChecks } from "../src/doctor-pool-checks.mjs";
import { buildDoctorRecord, parseDoctorRecord, NAMED_CHECK_IDS } from "../src/doctor-results.mjs";
import { TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { KEY_READ_LIMITS, OPENROUTER_KEY_URL, POOL_CHECK_STATES, keyReadOf, lastRunOn, lastRunsOf, paidResultOf, parseOpenRouterKey, poolCheckLine, readOpenRouterKey, utcWhen } from "../src/model-pool-checks.mjs";

const KEY = "sk-or-v1-never-print-this-key";
const RESET = Date.UTC(2026, 11, 1);
const budget = (over = {}) => ({ data: { label: "sk-or-v1-abc...xyz", limit: null, usage: 50.07, effective_budget: { scope: "workspace", guardrail_id: null, budget_id: "b1", limit_usd: 50, spend_usd: 50.07, remaining_usd: -0.07, reset_interval: "monthly", resets_at: "2026-12-01T00:00:00Z", include_byok: false, ...over } } });
const answer = (status, body) => ({ status, body: (async function* () { yield Buffer.from(typeof body === "string" ? body : JSON.stringify(body)); })() });

test("OpenRouter's key answer reads as the budget that blocks first, in micro-dollars, and nothing else of it (issue #1108)", () => {
	assert.deepEqual(parseOpenRouterKey(budget()), { state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_070_000, remainingMicros: -70_000, resetsAt: RESET });
	assert.deepEqual(parseOpenRouterKey(budget({ scope: "key_limit", remaining_usd: 37.6, spend_usd: 12.4, resets_at: null })), { state: "read", scope: "key_limit", limitMicros: 50_000_000, spendMicros: 12_400_000, remainingMicros: 37_600_000, resetsAt: null });
	assert.deepEqual(parseOpenRouterKey({ data: { effective_budget: null } }), { state: "read", unlimited: true }, "nothing budgeted");
	assert.equal(parseOpenRouterKey(budget({ scope: "a-new-layer" })).scope, "other", "an unknown layer is other, never one of OpenRouter's");
	for (const bad of [null, {}, { data: {} }, { data: { effective_budget: "x" } }, budget({ limit_usd: "50" }), budget({ spend_usd: -1 }), budget({ remaining_usd: Number.NaN }), budget({ resets_at: "soon" })]) {
		assert.deepEqual(parseOpenRouterKey(bad), { state: "read-failed", why: "shape" }, JSON.stringify(bad));
	}
});

test("the free read asks the one fixed address with the key as a bearer, follows no redirect, and never answers with the key", async () => {
	const asked = [];
	const fetch = async (url, init) => { asked.push({ url, init }); return answer(200, budget()); };
	const read = await readOpenRouterKey({ key: KEY, fetch });
	assert.equal(asked.length, 1);
	assert.equal(asked[0].url, OPENROUTER_KEY_URL);
	assert.equal(asked[0].url, "https://openrouter.ai/api/v1/key");
	assert.equal(asked[0].init.method, "GET");
	assert.equal(asked[0].init.redirect, "error", "a redirect is refused, so the key goes to no other host");
	assert.equal(asked[0].init.headers.authorization, `Bearer ${KEY}`);
	assert.ok(asked[0].init.signal instanceof AbortSignal);
	assert.equal(read.state, "read");
	assert.ok(!JSON.stringify(read).includes(KEY));
	assert.deepEqual(KEY_READ_LIMITS, { timeoutMs: 5000, bytes: 65536 });
});

test("the free read's other answers: a refused key, a status, a timeout, no network, an answer too large or of another shape", async () => {
	const cases = [
		[async () => answer(401, { error: { code: 401, message: `invalid key ${KEY}` } }), { state: "key-refused" }],
		[async () => answer(403, "Forbidden"), { state: "key-refused" }],
		[async () => answer(500, { error: { code: 500, message: "Internal Server Error" } }), { state: "read-failed", why: "status", status: 500 }],
		[async () => answer(302, ""), { state: "read-failed", why: "status", status: 302 }],
		[async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }, { state: "read-failed", why: "timeout" }],
		[async () => { throw new TypeError(`fetch failed for ${KEY}`); }, { state: "read-failed", why: "network" }],
		[async () => answer(200, "x".repeat(KEY_READ_LIMITS.bytes + 1)), { state: "read-failed", why: "too-large" }],
		[async () => answer(200, "<html>not json</html>"), { state: "read-failed", why: "shape" }],
	];
	for (const [fetch, want] of cases) {
		const got = await readOpenRouterKey({ key: KEY, fetch });
		assert.deepEqual(got, want, JSON.stringify(want));
		assert.ok(!JSON.stringify(got).includes(KEY));
	}
	let called = false;
	assert.deepEqual(await readOpenRouterKey({ key: "", fetch: async () => { called = true; } }), { state: "read-failed", why: "network" });
	assert.deepEqual(await readOpenRouterKey({ key: "two words", fetch: async () => { called = true; } }), { state: "read-failed", why: "network" });
	assert.equal(called, false, "no request carries a key that is empty or holds a space");
});

test("a published key read comes back through an allowlist: names only, closed states and scopes, bounded amounts", () => {
	const read = { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_070_000, remainingMicros: -70_000, resetsAt: RESET };
	assert.deepEqual(keyReadOf({ ...read, label: "sk-or-v1-abc", extra: 1 }), read, "nothing else is kept");
	assert.deepEqual(keyReadOf({ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", unlimited: true, scope: "x" }), { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", unlimited: true });
	assert.deepEqual(keyReadOf({ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read-failed", why: "status", status: 500 }), { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read-failed", why: "status", status: 500 });
	for (const bad of [{ ...read, provider: "anthropic" }, { ...read, key: KEY }, { ...read, key: "openrouter_api_key" }, { ...read, state: "spent" }, { ...read, scope: "everything" }, { ...read, limitMicros: 1.5 }, { ...read, spendMicros: -1 }, { ...read, resetsAt: "2026-12-01" }, { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read-failed", why: "because" }]) {
		assert.equal(keyReadOf(bad), null, JSON.stringify(bad));
	}
});

test("doctor publishes a key read on its check at any level, and a reader takes it back through the allowlist", () => {
	const keyRead = { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 12_400_000, remainingMicros: 37_600_000, resetsAt: RESET };
	const checks = [{ ok: true, id: "models.key-read", label: "OpenRouter key OPENROUTER_API_KEY: room", keyRead: { ...keyRead, label: "dropped" } }, { ok: false, id: "models.key-read", label: "spent", fix: "raise", keyRead: { ...keyRead, remainingMicros: 0 } }];
	const record = buildDoctorRecord({ checks, ids: ["models.key-read", "models.key-read-2"], at: 1, version: "5.5.2", secrets: [KEY] });
	assert.deepEqual(record.checks[0], { id: "models.key-read", level: "ok", keyRead }, "an ok check keeps its label unsaid, and its read");
	assert.equal(record.checks[1].keyRead.remainingMicros, 0);
	assert.equal(record.checks[1].label, "spent");
	const back = parseDoctorRecord(JSON.stringify(record));
	assert.deepEqual(back.checks[0], { id: "models.key-read", level: "ok", keyRead });
	assert.deepEqual(parseDoctorRecord(JSON.stringify({ ...record, checks: [{ id: "models.key-read", level: "ok", keyRead: { ...keyRead, key: KEY } }] })).checks[0], { id: "models.key-read", level: "ok" }, "a read that does not pass is dropped, its check kept");
	assert.ok(NAMED_CHECK_IDS.includes("models.key-read"));
});

const candidatesOf = (provider) => (provider === "openrouter" ? ["OPENROUTER_API_KEY"] : provider === "anthropic" ? ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"] : []);
const subject = (trigger, id, over = {}) => ({ random: true, trigger, main: { provider: id.split("/")[0], id: id.slice(id.indexOf("/") + 1) }, cap: 2_000_000, secretNames: [], secretFileNames: [], ...over });

test("doctor reads each key the worker holds once, for every pool candidate that uses it, and never a run.secrets key (issue #1108)", async () => {
	const reads = [];
	const read = async (provider, key) => { reads.push([provider, key]); return { state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_000_000, remainingMicros: 0, resetsAt: RESET }; };
	const subjects = [
		subject("label trigger #2", "openrouter/deepseek/deepseek-chat"),
		subject("label trigger #5", "openrouter/qwen/qwen3-coder"),
		subject("label trigger #5", "anthropic/claude-opus-5-5"),
		subject("label trigger #7", "openrouter/deepseek/deepseek-chat", { secretNames: ["OPENROUTER_API_KEY"] }),
		{ ...subject("label trigger #9", "openrouter/x/y"), random: false },
	];
	const all = await poolKeyReadChecks(subjects, { candidatesOf, keyOf: (name) => (name === "OPENROUTER_API_KEY" ? KEY : undefined), read });
	assert.deepEqual(reads, [["openrouter", KEY]], "one read for the one key, none for anthropic, none for the run.secrets pool");
	const checks = all.filter((c) => c.keyRead);
	assert.equal(checks.length, 1);
	assert.deepEqual(all.filter((c) => !c.keyRead).map((c) => [c.ok, c.label]), [[true, "Random pool candidates with no free read: anthropic/claude-opus-5-5. Check them from Models, or here with pi-dispatch doctor --check-pools --cap-usd <amount>, one short paid call each"]]);
	assert.equal(checks[0].ok, false);
	assert.notEqual(checks[0].warn, true, "a candidate that cannot run fails");
	assert.equal(checks[0].label, "label trigger #2 and label trigger #5 pools: openrouter/deepseek/deepseek-chat and openrouter/qwen/qwen3-coder cannot run. OpenRouter says the workspace budget for OPENROUTER_API_KEY is spent: $50.00 of $50.00, resets 1 Dec, 00:00 UTC");
	assert.match(checks[0].fix, /^raise the budget at OpenRouter, or take the candidate out of the pool/);
	assert.deepEqual(checks[0].keyRead, { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_000_000, remainingMicros: 0, resetsAt: RESET });
	assert.ok(!JSON.stringify(checks).includes(KEY));
	// A PI_FORWARD_ENV name is the operator's own host value, so that pool's key is the worker's again.
	reads.length = 0;
	await poolKeyReadChecks([subjects[3]], { candidatesOf, forwardEnv: ["OPENROUTER_API_KEY"], keyOf: () => KEY, read });
	assert.equal(reads.length, 1);
	// No key in the worker's environment, or a seam that made no read: no line.
	assert.deepEqual((await poolKeyReadChecks(subjects, { candidatesOf, keyOf: () => undefined, read })).filter((c) => c.keyRead), []);
	assert.deepEqual((await poolKeyReadChecks(subjects, { candidatesOf, keyOf: () => KEY, read: async () => null })).filter((c) => c.keyRead), []);
});

test("each read's level: refused fails, a short budget or a failed read warns, room is ok", async () => {
	const one = async (result, cap = 2_000_000) => (await poolKeyReadChecks([subject("label trigger #2", "openrouter/deepseek/deepseek-chat", { cap })], { candidatesOf, keyOf: () => KEY, read: async () => result }))[0];
	const refused = await one({ state: "key-refused" });
	assert.equal(refused.ok, false); assert.notEqual(refused.warn, true);
	assert.equal(refused.label, "label trigger #2 pool: openrouter/deepseek/deepseek-chat cannot run. OpenRouter refused OPENROUTER_API_KEY");
	const short = await one({ state: "read", scope: "key_limit", limitMicros: 50_000_000, spendMicros: 48_800_000, remainingMicros: 1_200_000, resetsAt: null });
	assert.equal(short.ok, false); assert.equal(short.warn, true);
	assert.equal(short.label, "OpenRouter says the key's own limit for OPENROUTER_API_KEY has $1.20 of $50.00 left: less than one job cap of label trigger #2 ($2.00)");
	const failed = await one({ state: "read-failed", why: "timeout" });
	assert.equal(failed.ok, false); assert.equal(failed.warn, true);
	assert.match(failed.label, /^Could not read the budget of OPENROUTER_API_KEY from OpenRouter \(timeout\)/);
	assert.match(failed.fix, /reaches openrouter\.ai/);
	const room = await one({ state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 12_400_000, remainingMicros: 37_600_000, resetsAt: RESET });
	assert.equal(room.ok, true);
	assert.equal((await one({ state: "read", unlimited: true })).ok, true);
	assert.equal((await one({ state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 0, remainingMicros: 50_000_000, resetsAt: null }, null)).ok, true, "no cap, nothing to be short of");
});

function missingBinary() {
	const child = new EventEmitter();
	child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough(); child.kill = () => {};
	queueMicrotask(() => child.emit("error", Object.assign(new Error("not installed"), { code: "ENOENT" })));
	return child;
}

test("a doctor run reads an OpenRouter pool candidate's key through its seam, on the models section's named id, and no test reaches the real read", async () => {
	const root = tempDir("doctor-key-read-");
	const path = join(root, "triggers.json");
	const candidates = ["openrouter/deepseek/deepseek-chat", "anthropic/claude-opus-5-5"];
	writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:pool"] }, run: { kind: "github", flow: "deliver", models: candidates, modelSelection: { strategy: "random", candidates } } }] }));
	const asked = [];
	const env = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-opus-5-5", PI_TRIGGERS_FILE: path, OPENROUTER_API_KEY: KEY };
	const checks = await collectChecks(env, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => p === path, probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), modelCatalog: async () => null, readProviderKey: async (provider, key) => { asked.push([provider, key]); return { state: "key-refused" }; } });
	assert.deepEqual(asked, [["openrouter", KEY]]);
	const line = checks.find((c) => c.id === "models.key-read");
	assert.ok(line, "the read's check");
	assert.equal(line.ok, false);
	assert.deepEqual(line.keyRead, { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "key-refused" });
	await assert.rejects(defaultReadProviderKey("openrouter", KEY), /real provider key read in a test/);
});

const read = (over = {}) => ({ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 12_400_000, remainingMicros: 37_600_000, resetsAt: RESET, host: "mini1", at: Date.UTC(2026, 11, 4, 15, 27), stale: false, ...over });

test("each of the eleven states a check line takes, in the words doctor and the Models page share (issue #1108)", () => {
	const worker = { kind: "worker", name: "OPENROUTER_API_KEY" };
	const lines = {
		"can-run": poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read(), capMicros: 2_000_000 }),
		"little-room": poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 48_800_000, remainingMicros: 1_200_000 }), capMicros: 2_000_000 }),
		"budget-spent": poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 50_000_000, remainingMicros: 0 }) }),
		"key-refused": poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ state: "key-refused" }) }),
		answered: poolCheckLine({ provider: "anthropic", keySource: worker, paid: { answered: true, at: Date.UTC(2026, 9, 7, 9, 12), host: "mini1", costMicros: 400, stale: false } }),
		"call-failed": poolCheckLine({ provider: "anthropic", keySource: worker, paid: { answered: false, reason: "provider-auth-refused", at: Date.UTC(2026, 9, 7, 9, 12), host: "mini1", costMicros: 0, stale: false } }),
		"not-checked": poolCheckLine({ provider: "anthropic", keySource: worker }),
		"run-secrets": poolCheckLine({ provider: "openrouter", keySource: { kind: "run-secrets", name: "OPENROUTER_API_KEY" }, keyRead: read() }),
		"old-result": poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ stale: true, at: Date.UTC(2026, 11, 1, 15, 27) }) }),
		worked: poolCheckLine({ provider: "openai", keySource: worker, ran: { workedAt: Date.UTC(2026, 11, 4, 15, 27), host: "mini1", failedAt: null, kind: null } }),
		"run-failed": poolCheckLine({ provider: "openai", keySource: worker, ran: { workedAt: null, host: null, failedAt: Date.UTC(2026, 11, 4, 15, 27), kind: "rate-limit" } }),
	};
	assert.deepEqual(Object.keys(lines).sort(), Object.keys(POOL_CHECK_STATES).sort());
	for (const [state, got] of Object.entries(lines)) {
		assert.equal(got.state, state);
		assert.equal(got.tone, POOL_CHECK_STATES[state]);
	}
	assert.equal(lines["can-run"].text, "Can run: the workspace budget has $37.60 of $50.00 left, resets 1 Dec, 00:00 UTC");
	assert.equal(lines["can-run"].how, "Free key read by doctor on mini1, 4 Dec, 15:27 UTC.");
	assert.equal(lines["little-room"].text, "$1.20 of $50.00 left: less than one job cap ($2.00), resets 1 Dec, 00:00 UTC");
	assert.equal(lines["budget-spent"].text, "Cannot run: the workspace budget is spent, $50.00 of $50.00, resets 1 Dec, 00:00 UTC");
	assert.equal(lines["key-refused"].text, "Cannot run: OpenRouter refused the key");
	assert.equal(lines.answered.text, "Answered one call");
	assert.equal(lines.answered.how, "Paid check on mini1, 7 Oct, 09:12 UTC, $0.0004.");
	assert.equal(lines["call-failed"].text, "Cannot run: the check call ended provider-auth-refused");
	assert.equal(lines["not-checked"].text, "Not checked: anthropic has no free read");
	assert.equal(lines["run-secrets"].text, "Not checked: OPENROUTER_API_KEY comes from run.secrets", "doctor reads only the worker's own keys, whatever a host read");
	assert.deepEqual([lines.worked.text, lines.worked.how], ["Worked 4 Dec, 15:27 UTC", "Its newest completed run, on mini1."]);
	assert.deepEqual([lines["run-failed"].text, lines["run-failed"].how], ["Its provider failed its last run, 4 Dec, 15:27 UTC", "No run of it worked in the last 30 days."]);
	assert.equal(lines["old-result"].text, "Read on 1 Dec, 15:27 UTC, so it may no longer hold");
	// The newer result speaks; a failed free read is no result, and says why the candidate is not checked.
	assert.equal(poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 50_000_000, remainingMicros: 0, at: 10 }), paid: { answered: true, at: 20, host: "mini1", costMicros: 1, stale: false } }).state, "answered");
	assert.equal(poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 50_000_000, remainingMicros: 0, at: 30 }), paid: { answered: true, at: 20, host: "mini1", costMicros: 1, stale: false } }).state, "budget-spent");
	assert.equal(poolCheckLine({ provider: "openrouter", keySource: worker, keyRead: read({ state: "read-failed", why: "timeout" }) }).text, "Not checked: the free key read failed");
	assert.equal(poolCheckLine({ provider: "openrouter", keySource: worker }).text, "Not checked: no free key read yet");
	assert.equal(utcWhen(Date.UTC(2026, 10, 1)), "1 Nov, 00:00 UTC");
});

test("a paid check's record reads as answered or as the reason it names, and a refusal before any call is no result", () => {
	const base = { jobId: "pool-check-1", endedAt: "2026-10-07T09:12:00.000Z", host: "mini1", modelPoolCheck: { index: 5, candidate: "anthropic/claude-opus-5-5" }, tokens: { cost: 0.0004 } };
	assert.deepEqual(paidResultOf({ ...base, outcome: "completed" }), { answered: true, at: Date.UTC(2026, 9, 7, 9, 12), host: "mini1", costMicros: 400 });
	assert.deepEqual(paidResultOf({ ...base, outcome: "failed", reason: "provider-auth-refused" }), { answered: false, reason: "provider-auth-refused", at: Date.UTC(2026, 9, 7, 9, 12), host: "mini1", costMicros: 400 });
	assert.equal(paidResultOf({ ...base, outcome: "policy", reason: "model-pool-check-stale" }), null);
	assert.equal(paidResultOf({ ...base, modelPoolCheck: undefined, outcome: "completed" }), null);
});

const NOW_RUN = Date.parse("2026-12-08T15:42:00Z");
const run = (minutes, over = {}) => ({ provider: "openai", model: "gpt-6.2-sol", host: "mini", outcome: "completed", endedAt: new Date(NOW_RUN - minutes * 60_000).toISOString(), ...over });
test("issue #1746: the newest run of a model is its check, and a failure of its provider since goes first", () => {
	const NOTHING = { provider: "openai", keySource: { kind: "worker", name: "OPENAI_API_KEY" }, keyRead: null, capMicros: null, paid: null };
	const last = (records) => lastRunsOf(records, { now: NOW_RUN }).get("openai/gpt-6.2-sol") ?? null;
	assert.equal(last([run(40), run(4), run(90)]).workedAt, NOW_RUN - 4 * 60_000);
	const failed = { outcome: "failed", reason: "provider-error", providerFailure: { kind: "rate-limit" } };
	assert.deepEqual([last([run(4), run(2, failed)]).failedAt, last([run(4), run(2, failed)]).kind], [NOW_RUN - 2 * 60_000, "rate-limit"]);
	// No word on its model: a check, a run that ended for another reason, one that is not over, and a clock that is ahead.
	assert.equal(last([run(1, { purpose: "model-pool-check" }), run(1, { outcome: "failed", reason: "timeout" }), run(1, { endedAt: undefined }), run(-5)]), null);
	assert.match(poolCheckLine(NOTHING).text, /[Nn]ot (checked|tried)/, "a model that never ran");
	const worked = poolCheckLine({ ...NOTHING, ran: last([run(4)]) }); assert.deepEqual([worked.state, worked.tone, worked.at], ["worked", "ok", NOW_RUN - 4 * 60_000]); assert.doesNotMatch(worked.text, /not checked/i);
	assert.equal(poolCheckLine({ ...NOTHING, ran: last([run(4), run(2, failed)]) }).state, "run-failed");
	assert.equal(poolCheckLine({ ...NOTHING, ran: last([run(9, failed), run(4)]) }).state, "worked", "it worked since");
	// A newer check that says it cannot run wins over a run, and an older one or an old result does not.
	const refused = (at, over = {}) => ({ provider: "openrouter", keySource: { kind: "worker", name: "OPENROUTER_API_KEY" }, keyRead: { state: "key-refused", host: "mini1", at, stale: false, ...over }, ran: last([run(4)]) });
	assert.equal(poolCheckLine(refused(NOW_RUN - 60_000)).state, "key-refused");
	assert.equal(poolCheckLine(refused(NOW_RUN - 9 * 60_000)).state, "worked"); assert.equal(poolCheckLine(refused(NOW_RUN - 60_000, { stale: true })).state, "worked");
});

test("issue #1746: a run speaks for what paid for it: a key's says nothing of a plan, nor one login's of another", () => {
	const on = (id) => ({ logins: [{ provider: "openai", id, why: "default" }] }), ref = "openai/gpt-6.2-sol";
	const runs = lastRunsOf([run(30, on("team")), run(20, on("mine")), run(10), run(5, { ...on("mine"), outcome: "failed", reason: "provider-error" })], { now: NOW_RUN }), at = (logins) => { const row = lastRunOn(runs, ref, logins); return row === null ? null : [row.workedAt, row.failedAt].map((when) => when === null ? null : (NOW_RUN - when) / 60_000); };
	assert.deepEqual([at([]), at(["team"]), at(["mine"]), at(["team", "mine"]), at(["other"]), at(null)], [[10, null], [30, null], [20, 5], [20, 5], null, [10, 5]]);
	assert.equal(lastRunOn(lastRunsOf([run(4, on("mine"))], { now: NOW_RUN }), ref, []), null, "a plan's run is none of the key");
});
