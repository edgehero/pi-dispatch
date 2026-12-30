import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { runSetupHost } from "../src/setup-host.mjs";
import { defaultWorkerName, loadConfig } from "../src/config.mjs";
import { planEnvChange, writeEnvChange } from "../src/host-env-ops.mjs";
import { HOST_CHILD_OPERATIONS, HOST_OPERATIONS, SETUP_ENV_OPERATIONS, SETUP_OPERATIONS, hostInputOf, validHostResult, validSetupResult } from "../src/setup-contract.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";

// Issue #1293 (PR 4, INT-HOST-REQUESTS env-set, env-unset, overlay-set, overlay-unset; INT-ENV-REGISTRY): a host's own
// `.env` and settings.json, changed through its worker when a person asked, in a real temporary deployment folder.

const instant = 1_800_000_000_000;
const valid = (op, phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got });

function deployment(text = "PI_CONCURRENCY=3\nPI_EGRESS=1\n# PI_UPDATES_LOOK=\n", { settings = null } = {}) {
	const dir = fs.realpathSync(tempDir("host-env-"));
	fs.writeFileSync(join(dir, ".env"), text, { mode: 0o600 });
	const settingsPath = join(dir, "settings.json");
	if (settings !== null) fs.writeFileSync(settingsPath, settings);
	return { dir, settingsPath, envPath: join(dir, ".env") };
}

function harness({ text, settings, managed = true, processEnv = {}, receiver = null, jobs = [], settingsUnder = null } = {}) {
	const d = deployment(text, { settings });
	const scheduled = [];
	const restart = { underWay: () => false, schedule: (asked) => { scheduled.push(asked); return true; } };
	const ops = makeHostOperations({ host: "worker-a", managed, platform: "linux", restart, receiver, runningJobs: () => jobs, now: () => instant, bootId: "b".repeat(32), envFile: { dir: d.dir, fs, uid: process.getuid(), platform: "linux", processEnv, bootCheck: (env) => loadConfig(env, { fileExists: () => true }) }, settingsPath: () => d.settingsPath, ...(settingsUnder ? { settingsUnder } : {}) });
	return { ...d, ops, scheduled, read: () => fs.readFileSync(d.envPath, "utf8") };
}

test("the vocabulary: four settings operations, each with its closed input, and the child's two for a local key", () => {
	for (const op of ["env-set", "env-unset", "overlay-set", "overlay-unset"]) assert.ok(HOST_OPERATIONS.includes(op), op);
	assert.deepEqual(SETUP_ENV_OPERATIONS, ["setup-env-set", "setup-env-unset"]);
	for (const op of SETUP_ENV_OPERATIONS) assert.ok(SETUP_OPERATIONS.includes(op), op);
	assert.equal(HOST_CHILD_OPERATIONS["env-set"], "setup-env-set");
	assert.deepEqual(hostInputOf("env-set", { key: "PI_EGRESS", value: "0", restart: "later" }), { key: "PI_EGRESS", value: "0", restart: "later" });
	for (const bad of [{ key: "PI_EGRESS", value: "0" }, { key: "pi_egress", value: "0", restart: "later" }, { key: "PI_EGRESS", value: "", restart: "later" }, { key: "PI_EGRESS", value: "a\nb", restart: "later" }, { key: "PI_EGRESS", value: "0", restart: "soon" }, { key: "PI_EGRESS", value: "0", restart: "later", path: "/x" }, { key: "PI_EGRESS", value: ["0"], restart: "later" }]) assert.equal(hostInputOf("env-set", bad), null, JSON.stringify(bad));
	assert.deepEqual(hostInputOf("env-unset", { key: "PI_EGRESS", restart: "now" }), { key: "PI_EGRESS", restart: "now" });
	assert.equal(hostInputOf("env-unset", { key: "PI_EGRESS", value: "1", restart: "now" }), null, "an unset carries no value");
	assert.deepEqual(hostInputOf("overlay-set", { key: "concurrency", value: "4" }), { key: "concurrency", value: "4" });
	assert.equal(hostInputOf("overlay-set", { key: "concurrency", value: "4", restart: "now" }), null);
	assert.deepEqual(hostInputOf("overlay-unset", { key: "concurrency" }), { key: "concurrency" });
	assert.equal(hostInputOf("overlay-unset", { key: "PI_CONCURRENCY" }), null, "an overlay key is the overlay's spelling");
});

test("env-set: the plan shows the value now and after, the drained restart, and binds the file; the apply writes it 0600 and schedules the restart", async () => {
	const h = harness();
	const plan = await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "5", restart: "drained" });
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { key: "PI_CONCURRENCY", before: { set: true, value: "3" }, after: { set: true, value: "5" }, widens: true, restart: { services: ["worker"], mode: "drained", deadlineMin: 30, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0 });
	assert.equal(valid("env-set", "plan", plan), true);
	assert.equal(h.read(), "PI_CONCURRENCY=3\nPI_EGRESS=1\n# PI_UPDATES_LOOK=\n", "a plan writes nothing");
	assert.deepEqual(await h.ops.apply("env-set", { key: "PI_CONCURRENCY", value: "5", restart: "drained" }, "c".repeat(64)), { state: "refused", reason: "plan-stale" });
	const applied = await h.ops.apply("env-set", { key: "PI_CONCURRENCY", value: "5", restart: "drained" }, plan.digest);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["write-env", "restart-scheduled"] });
	assert.equal(valid("env-set", "apply", applied), true);
	assert.equal(h.read(), "PI_CONCURRENCY=5\nPI_EGRESS=1\n# PI_UPDATES_LOOK=\n");
	assert.equal(fs.statSync(h.envPath).mode & 0o777, 0o600);
	assert.deepEqual(h.scheduled, [{ mode: "drained", deadlineMs: 30 * 60_000 }]);
	assert.deepEqual(await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "5", restart: "drained" }), { state: "unchanged", reason: "ready", plan: { ...plan.plan, before: { set: true, value: "5" }, widens: false } }, "the same value again changes nothing");
});

test("env-set: now lists and binds the jobs it interrupts; later restarts nothing; a key read live needs no restart", async () => {
	const jobs = [{ id: "job-1", at: instant - 60_000 }];
	const h = harness({ jobs });
	const now = await h.ops.plan("env-set", { key: "PI_UPDATES_LOOK", value: "1", restart: "now" });
	assert.deepEqual(now.plan.restart, { services: ["worker"], mode: "now", deadlineMin: null, managed: true, manager: "systemd" });
	assert.deepEqual(now.plan.jobs, [{ id: "job-1", ageSec: 60 }]);
	jobs.push({ id: "job-2", at: instant });
	assert.deepEqual(await h.ops.apply("env-set", { key: "PI_UPDATES_LOOK", value: "1", restart: "now" }, now.digest), { state: "refused", reason: "plan-stale" }, "a job that started since the preview stales a restart now");
	const later = await h.ops.plan("env-set", { key: "PI_UPDATES_LOOK", value: "1", restart: "later" });
	assert.deepEqual(later.plan.restart, { services: ["worker"], mode: "later", deadlineMin: null, managed: true, manager: "systemd" });
	assert.deepEqual(await h.ops.apply("env-set", { key: "PI_UPDATES_LOOK", value: "1", restart: "later" }, later.digest), { state: "applied", reason: "ready", effects: ["write-env"] });
	assert.deepEqual(h.scheduled, [], "later schedules nothing");
	assert.match(h.read(), /^PI_UPDATES_LOOK=1$/m, "the commented line is filled in place");
	const live = await h.ops.plan("env-set", { key: "PI_DISPATCH_ASCII", value: "1", restart: "now" });
	assert.deepEqual(live.plan.restart, { services: [], mode: "live", deadlineMin: null, managed: true, manager: "systemd" });
});

test("env-set: a worker no service manager runs refuses a restart, with its plan, and still takes later", async () => {
	const h = harness({ managed: false });
	const got = await h.ops.plan("env-set", { key: "PI_EGRESS", value: "0", restart: "drained" });
	assert.equal(got.state, "refused");
	assert.equal(got.reason, "not-managed");
	assert.equal(got.plan.widens, true, "egress turned off widens");
	assert.equal((await h.ops.plan("env-set", { key: "PI_EGRESS", value: "0", restart: "later" })).state, "planned");
});

test("env-set: a receiver key restarts the receiver at once, through its own path", async () => {
	const calls = [];
	const receiver = { plan: async () => ({ active: true, unit: "receiver" }), apply: async (planned) => { calls.push(planned); return { state: "applied", reason: "ready" }; } };
	const h = harness({ receiver });
	const plan = await h.ops.plan("env-set", { key: "POLL_INTERVAL_SECONDS", value: "120", restart: "drained" });
	assert.deepEqual(plan.plan.restart.services, ["receiver"]);
	assert.deepEqual(await h.ops.apply("env-set", { key: "POLL_INTERVAL_SECONDS", value: "120", restart: "drained" }, plan.digest), { state: "applied", reason: "ready", effects: ["write-env", "restart-receiver"] });
	assert.equal(calls.length, 1);
	assert.deepEqual(h.scheduled, [], "the worker is not restarted for a receiver key");
	const none = harness({ receiver: { plan: async () => ({ refusal: "missing-service" }), apply: async () => assert.fail("never applied") } });
	const refused = await none.ops.plan("env-set", { key: "POLL_INTERVAL_SECONDS", value: "120", restart: "now" });
	assert.equal(refused.reason, "missing-service");
	assert.equal((await none.ops.plan("env-set", { key: "POLL_INTERVAL_SECONDS", value: "120", restart: "later" })).state, "planned", "later needs no receiver service");
});

test("refusals, each closed and none carrying a value: never, local on the queue, a secret, an unknown key, a bad value, a value the worker would refuse at boot", async () => {
	const h = harness();
	const refusal = async (input) => (await h.ops.plan("env-set", { restart: "later", ...input })).reason;
	assert.equal(await refusal({ key: "PI_HOST_REQUESTS", value: "0" }), "key-never");
	assert.equal(await refusal({ key: "VALKEY_URL", value: "redis://127.0.0.1:6380" }), "key-never");
	assert.equal(await refusal({ key: "PI_SECRET_RESOLVER_ROOTS", value: "/srv/resolvers" }), "key-local");
	assert.equal(await refusal({ key: "PI_JOB_IMAGE", value: "evil:latest" }), "key-local");
	assert.equal(await refusal({ key: "ANTHROPIC_API_KEY", value: "sk-not-sent" }), "key-secret");
	assert.equal(await refusal({ key: "NOT_A_KEY", value: "1" }), "key-unknown");
	// The registry's own parse, where the worker's boot judgement says nothing: a receiver key (the worker does not read
	// it), and a switch the worker reads as "1 or anything else", narrowed to 0 or 1.
	assert.equal(await refusal({ key: "POLL_INTERVAL_SECONDS", value: "soon" }), "invalid-value");
	assert.equal(await refusal({ key: "PI_UPDATES_LOOK", value: "yes" }), "invalid-value");
	const bad = await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "lots", restart: "later" });
	assert.deepEqual(bad, { state: "refused", reason: "invalid-value" });
	assert.ok(!JSON.stringify(bad).includes("lots"), "the value is never echoed");
	// A value the registry's parse takes that the worker's whole-environment boot judgement refuses: a dollar window with no
	// per-job cap.
	assert.equal(await refusal({ key: "PI_DAILY_COST_USD", value: "5" }), "invalid-value");
	const capped = harness({ processEnv: { PI_MAX_COST_USD: "1" } });
	assert.equal((await capped.ops.plan("env-set", { key: "PI_DAILY_COST_USD", value: "5", restart: "later" })).state, "planned");
	assert.equal(h.read(), "PI_CONCURRENCY=3\nPI_EGRESS=1\n# PI_UPDATES_LOOK=\n", "nothing was written by any refusal");
	for (const reason of ["key-never", "key-local", "key-secret", "key-unknown", "invalid-value"]) assert.equal(valid("env-set", "plan", { state: "refused", reason }), true, reason);
});

test("an .env another account could change, or a looser mode, is never written: env-unsafe", async () => {
	const h = harness();
	fs.chmodSync(h.envPath, 0o644);
	assert.equal((await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "4", restart: "later" })).reason, "env-unsafe");
	// Readable by the group alone: the services may read it, and this writer still keeps to the owner's own file.
	fs.chmodSync(h.envPath, 0o640);
	assert.equal((await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "4", restart: "later" })).reason, "env-unsafe");
});

test("env-set over a file that changed since the preview is plan-stale, and writes nothing", async () => {
	const h = harness();
	const plan = await h.ops.plan("env-set", { key: "PI_CONCURRENCY", value: "4", restart: "later" });
	fs.writeFileSync(h.envPath, "PI_CONCURRENCY=3\nPI_EGRESS=0\n# PI_UPDATES_LOOK=\n", { mode: 0o600 });
	assert.deepEqual(await h.ops.apply("env-set", { key: "PI_CONCURRENCY", value: "4", restart: "later" }, plan.digest), { state: "refused", reason: "plan-stale" });
	assert.equal(h.read(), "PI_CONCURRENCY=3\nPI_EGRESS=0\n# PI_UPDATES_LOOK=\n");
});

test("env-unset: the key's line becomes a bare comment, its value gone, and the key reads unset", async () => {
	const h = harness({ text: "# How many jobs\nPI_CONCURRENCY=6\nPI_EGRESS=1\n" });
	const plan = await h.ops.plan("env-unset", { key: "PI_CONCURRENCY", restart: "later" });
	assert.deepEqual(plan.plan.before, { set: true, value: "6" });
	assert.deepEqual(plan.plan.after, { set: false, value: null });
	assert.equal(valid("env-unset", "plan", plan), true);
	assert.deepEqual(await h.ops.apply("env-unset", { key: "PI_CONCURRENCY", restart: "later" }, plan.digest), { state: "applied", reason: "ready", effects: ["write-env"] });
	assert.equal(h.read(), "# How many jobs\n# PI_CONCURRENCY=\nPI_EGRESS=1\n");
	assert.equal((await h.ops.plan("env-unset", { key: "PI_CONCURRENCY", restart: "later" })).state, "unchanged", "unset twice changes nothing");
});

test("overlay-set and overlay-unset write this host's settings.json through its writer, read at the next job's start", async () => {
	const h = harness({ settings: JSON.stringify({ version: 1, maxTurns: 20 }) });
	const plan = await h.ops.plan("overlay-set", { key: "concurrency", value: "4" });
	assert.deepEqual(plan.plan, { key: "concurrency", before: { set: false, value: null }, after: { set: true, value: "4" } });
	assert.equal(valid("overlay-set", "plan", plan), true);
	assert.deepEqual(await h.ops.apply("overlay-set", { key: "concurrency", value: "4" }, plan.digest), { state: "applied", reason: "ready", effects: ["write-settings"] });
	const keysOf = () => { const { version: _v, ...rest } = JSON.parse(fs.readFileSync(h.settingsPath, "utf8")); return rest; };
	assert.deepEqual(keysOf(), { maxTurns: 20, concurrency: 4 });
	const unset = await h.ops.plan("overlay-unset", { key: "maxTurns" });
	assert.deepEqual(unset.plan.before, { set: true, value: "20" });
	assert.deepEqual(await h.ops.apply("overlay-unset", { key: "maxTurns" }, unset.digest), { state: "applied", reason: "ready", effects: ["write-settings"] });
	assert.deepEqual(keysOf(), { concurrency: 4 });
	assert.deepEqual(h.scheduled, [], "no restart");
	assert.deepEqual(await h.ops.plan("overlay-set", { key: "concurrency", value: "11" }), { state: "refused", reason: "invalid-value" });
	assert.deepEqual(await h.ops.plan("overlay-set", { key: "secretProfiles", value: "x" }), { state: "refused", reason: "key-unknown" }, "an operator-only key is not one of KNOWN_KEYS");
	const stale = await h.ops.plan("overlay-set", { key: "dailyCap", value: "9" });
	fs.writeFileSync(h.settingsPath, JSON.stringify({ version: 1, concurrency: 5 }));
	assert.deepEqual(await h.ops.apply("overlay-set", { key: "dailyCap", value: "9" }, stale.digest), { state: "refused", reason: "plan-stale" });
	const broken = harness({ settings: "{ not json" });
	assert.deepEqual(await broken.ops.plan("overlay-set", { key: "concurrency", value: "4" }), { state: "refused", reason: "settings-invalid" });
	assert.equal(fs.readFileSync(broken.settingsPath, "utf8"), "{ not json", "a file the reader refuses is never written over");
});

test("a person gives a machine its labels and its line through the same two operations, and an arch: label or a second line is refused (#1321)", async () => {
	const h = harness({ settings: JSON.stringify({ version: 1, maxTurns: 20 }) });
	const set = async (key, value) => {
		const plan = await h.ops.plan("overlay-set", { key, value });
		assert.equal(valid("overlay-set", "plan", plan), true, JSON.stringify(plan));
		assert.equal((await h.ops.apply("overlay-set", { key, value }, plan.digest)).state, "applied");
		return plan.plan;
	};
	assert.deepEqual(await set("hostLabels", "gpu, rack-2"), { key: "hostLabels", before: { set: false, value: null }, after: { set: true, value: "gpu, rack-2" } });
	assert.deepEqual((await set("hostLabels", "gpu big")).before, { set: true, value: "gpu, rack-2" });
	await set("hostDescription", "The Mac mini under the stairs, it hums");
	const { version: _v, ...held } = JSON.parse(fs.readFileSync(h.settingsPath, "utf8"));
	assert.deepEqual(held, { maxTurns: 20, hostLabels: ["gpu", "big"], hostDescription: "The Mac mini under the stairs, it hums" });
	assert.deepEqual(h.scheduled, [], "no restart: the next beat says it");
	// Eight labels of 32 characters, the longest there is, fit the request.
	await set("hostLabels", Array.from({ length: 8 }, (_, i) => `${i}`.padEnd(32, "x")).join(", "));
	for (const [key, value] of [["hostLabels", "arch:arm64"], ["hostLabels", "GPU"], ["hostLabels", "a b c d e f g h i"], ["hostLabels", "gpu gpu"], ["hostDescription", "a\nb"], ["hostDescription", "x".repeat(81)], ["hostDescription", "a\u202eb"], ["maxCostUsd", "1".repeat(129)]]) assert.deepEqual(await h.ops.plan("overlay-set", { key, value }), { state: "refused", reason: "invalid-value" }, `${key} ${value.slice(0, 12)}`);
	const gone = await h.ops.plan("overlay-unset", { key: "hostDescription" });
	assert.equal((await h.ops.apply("overlay-unset", { key: "hostDescription" }, gone.digest)).state, "applied");
	assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(h.settingsPath, "utf8")), "hostDescription"), false);
});

test("overlay-unset says what applies after it where that lifts the turn limit, and no other plan carries more than its three fields (#1456)", async () => {
	const under = { maxTurns: "none", dailyCap: 25, weeklyCap: null, concurrency: 3 };
	const h = harness({ settings: JSON.stringify({ maxTurns: 20, dailyCap: 5, weeklyCap: 40, concurrency: 4 }), settingsUnder: () => under });
	const plan = async (op, input) => { const got = await h.ops.plan(op, input); assert.equal(valid(op, "plan", got), true, JSON.stringify(got)); return got.plan; };
	assert.deepEqual((await plan("overlay-unset", { key: "maxTurns" })).applies, { before: "20", after: "none" }, "the .env lifts it, which the file's two sides do not show");
	// An older console reads exactly three fields and answers any more as a host that did not answer, so an ordinary change never
	// has them: a cap that rises, one that goes, one set over a lower .env, the word itself, which the sides show.
	for (const [op, input] of [["overlay-unset", { key: "dailyCap" }], ["overlay-unset", { key: "weeklyCap" }], ["overlay-set", { key: "dailyCap", value: "50" }], ["overlay-unset", { key: "concurrency" }], ["overlay-set", { key: "maxTurns", value: "none" }], ["overlay-set", { key: "maxTokens", value: "9" }]]) assert.deepEqual(Object.keys(await plan(op, input)), ["key", "before", "after"], JSON.stringify(input));
	const limited = harness({ settings: JSON.stringify({ maxTurns: 20 }), settingsUnder: () => ({ maxTurns: 60 }) });
	assert.deepEqual(Object.keys((await limited.ops.plan("overlay-unset", { key: "maxTurns" })).plan), ["key", "before", "after"], "a higher number is still a limit");
	for (const applies of [{ before: "20" }, { before: 20, after: null }, { before: "20", after: null, more: 1 }]) assert.equal(valid("overlay-unset", "plan", { state: "planned", reason: "ready", digest: "c".repeat(64), plan: { key: "maxTurns", before: { set: true, value: "20" }, after: { set: false, value: null }, applies } }), false, JSON.stringify(applies));
});

test("the setup child changes a local key on the console's own host, and still refuses never and secret keys", async () => {
	const d = deployment("PI_ARTIFACTS_RENDER_HTML=1\n");
	const deps = { cwd: d.dir, home: d.dir, env: {}, platform: "linux", uid: process.getuid(), account: "operator", hostname: () => "host1", resolveEntry: () => ({ entry: "/opt/worker/src/cli.mjs", version: "4.3.1" }) };
	const request = (phase, input, rest = {}) => ({ version: 1, id: "a".repeat(32), phase, operation: "setup-env-set", input, ...rest });
	const plan = await runSetupHost(request("plan", { key: "PI_ARTIFACTS_SCRIPTS", value: "1" }), deps);
	assert.equal(plan.state, "planned");
	assert.equal(validSetupResult(plan), true);
	assert.deepEqual({ key: plan.plan.key, before: plan.plan.before, after: plan.plan.after, widens: plan.plan.widens, effects: plan.plan.effects }, { key: "PI_ARTIFACTS_SCRIPTS", before: { set: false, value: null }, after: { set: true, value: "1" }, widens: true, effects: ["write-env"] });
	const applied = await runSetupHost(request("apply", { key: "PI_ARTIFACTS_SCRIPTS", value: "1" }, { expected: plan.plan.digest }), deps);
	assert.equal(applied.state, "applied");
	assert.equal(fs.readFileSync(d.envPath, "utf8"), "PI_ARTIFACTS_RENDER_HTML=1\nPI_ARTIFACTS_SCRIPTS=1\n");
	assert.equal((await runSetupHost(request("plan", { key: "PI_CONSOLE_READ_ONLY", value: "0" }), deps)).reason, "key-never");
	assert.equal((await runSetupHost(request("plan", { key: "WEBHOOK_SECRET", value: "x" }), deps)).reason, "key-secret");
	// Issue #1316: a health target's probe script is declared this way, and one the worker could not start with is refused.
	const probe = await runSetupHost(request("plan", { key: "PI_HEALTH_PROBES", value: "coverage:/opt/pi/coverage.sh" }), deps);
	assert.deepEqual([probe.state, probe.plan?.after], ["planned", { set: true, value: "coverage:/opt/pi/coverage.sh" }]);
	assert.notEqual((await runSetupHost(request("plan", { key: "PI_HEALTH_PROBES", value: "coverage:relative.sh" }), deps)).state, "planned");
	const unset = await runSetupHost({ version: 1, id: "a".repeat(32), phase: "plan", operation: "setup-env-unset", input: { key: "PI_ARTIFACTS_SCRIPTS" } }, deps);
	assert.equal(unset.state, "planned");
	assert.deepEqual(unset.plan.after, { set: false, value: null });
});

// ---- a secret's env-set, sealed to this host's key (issue #1293 PR 5, INT-HOST-SEAL-KEY) ------------------------------------

const VALUE = "whsec-canary-0b5e8c1f";
function sealedHarness({ text = "WEBHOOK_SECRET=\nPI_CONCURRENCY=3\n", app = null, receiverApply = async () => ({ state: "applied", reason: "ready" }) } = {}) {
	const d = deployment(text);
	const key = loadHostSealKey({ dir: d.dir }).key;
	const scheduled = [];
	const received = [];
	const receiver = { plan: async () => ({ active: true }), apply: async (p) => (received.push(p), receiverApply(p)) };
	// One worker process's operations over this folder; `boot(seal)` is the same host started again with another key.
	const boot = (seal) => makeHostOperations({ host: "worker-a", managed: true, platform: "linux", restart: { underWay: () => false, schedule: (a) => (scheduled.push(a), true) }, receiver, runningJobs: () => [], now: () => instant, bootId: "b".repeat(32), envFile: { dir: d.dir, fs, uid: process.getuid(), platform: "linux", processEnv: {}, bootCheck: (env) => loadConfig(env, { fileExists: () => true }) }, settingsPath: () => d.settingsPath, seal, githubApp: app });
	const ops = boot(hostSealOpener(key));
	const sealed = (value = VALUE, over = {}) => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { id: "c".repeat(32), host: "worker-a", key: "WEBHOOK_SECRET", op: "env-set", requestedAt: instant, ...over }, value });
	return { ...d, ops, boot, key, sealed, scheduled, received, read: () => fs.readFileSync(d.envPath, "utf8") };
}
const META = { id: "c".repeat(32), host: "worker-a", requestedAt: instant };

test("a secret's plan reads its slot alone, Add or Replace, never a value; the apply opens the seal for its own request and writes it 0600 (#1293 PR 5)", async () => {
	const h = sealedHarness();
	const input = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
	const plan = await h.ops.plan("env-set", input);
	assert.equal(plan.state, "planned", JSON.stringify(plan));
	assert.deepEqual(plan.plan, { key: "WEBHOOK_SECRET", before: { set: false, value: null }, after: { set: true, value: null }, widens: false, restart: { services: ["receiver"], mode: "now", deadlineMin: null, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0, secret: true, mode: "add", appHook: false });
	assert.equal(valid("env-set", "plan", plan), true);
	// A secret's plan never carries a value: an answer that does, on either side, is no answer.
	for (const side of ["before", "after"]) assert.equal(valid("env-set", "plan", { ...plan, plan: { ...plan.plan, [side]: { set: true, value: "leaked" } } }), false, `a value in ${side}`);
	assert.equal(valid("env-set", "plan", { ...plan, plan: { ...plan.plan, after: { set: false, value: null } } }), false, "a secret's set leaves it set");
	assert.equal(valid("env-set", "plan", { ...plan, plan: { ...plan.plan, mode: "replace" } }), false, "Replace on a slot the plan saw empty");
	assert.deepEqual(await h.ops.apply("env-set", input, plan.digest, META), { state: "refused", reason: "invalid-request" }, "an apply of a secret with no sealed value");
	const applied = await h.ops.apply("env-set", { ...input, sealed: h.sealed() }, plan.digest, META);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["write-env", "restart-receiver"] });
	assert.equal(valid("env-set", "apply", applied), true);
	assert.equal(h.read(), `WEBHOOK_SECRET=${VALUE}\nPI_CONCURRENCY=3\n`);
	assert.equal(fs.statSync(h.envPath).mode & 0o777, 0o600);
	assert.equal(h.received.length, 1, "the receiver restarted at once");
	for (const got of [plan, applied]) assert.ok(!JSON.stringify(got).includes(VALUE), "never a value in an answer");
	// Now set: Add refuses, Replace plans with the slot set and its danger, and writes the new value over it.
	assert.deepEqual(await h.ops.plan("env-set", input), { state: "refused", reason: "key-present" });
	const replace = await h.ops.plan("env-set", { ...input, mode: "replace" });
	assert.deepEqual([replace.plan.before, replace.plan.mode], [{ set: true, value: null }, "replace"]);
	assert.deepEqual(await h.ops.apply("env-set", { ...input, mode: "replace", sealed: h.sealed("whsec-second") }, replace.digest, META), { state: "applied", reason: "ready", effects: ["write-env", "restart-receiver"] });
	assert.equal(h.read(), "WEBHOOK_SECRET=whsec-second\nPI_CONCURRENCY=3\n");
	const empty = sealedHarness({ text: "PI_CONCURRENCY=3\n" });
	assert.deepEqual(await empty.ops.plan("env-set", { ...input, mode: "replace" }), { state: "refused", reason: "key-missing" });
});

test("a sealed value opens only for its own request, host, key and operation, and only with this host's key: anything else is seal-invalid and nothing is written (#1293 PR 5)", async () => {
	const h = sealedHarness();
	const input = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
	const plan = await h.ops.plan("env-set", input);
	const before = h.read();
	for (const [what, sealed, meta] of [
		["another request's id", h.sealed(VALUE, { id: "d".repeat(32) }), META],
		["another host", h.sealed(VALUE, { host: "worker-b" }), META],
		["another key", h.sealed(VALUE, { key: "GITLAB_TOKEN" }), META],
		["another operation", h.sealed(VALUE, { op: "env-unset" }), META],
		["the request's own id, another meta", h.sealed(), { ...META, id: "e".repeat(32) }],
	]) {
		assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed }, plan.digest, meta), { state: "refused", reason: "seal-invalid" }, what);
		assert.equal(h.read(), before, `${what}: nothing written`);
	}
	const flipped = h.sealed();
	const ct = Buffer.from(flipped.ct, "base64url");
	ct[0] ^= 1;
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: { ...flipped, ct: ct.toString("base64url") } }, plan.digest, META), { state: "refused", reason: "seal-invalid" }, "a flipped byte");
	const other = loadHostSealKey({ dir: deployment().dir }).key;
	const toOther = sealForHost({ sealKey: other.sealKey, sealKeyId: other.keyId, binding: { id: META.id, host: "worker-a", key: "WEBHOOK_SECRET", op: "env-set", requestedAt: instant }, value: VALUE });
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: toOther }, plan.digest, META), { state: "refused", reason: "seal-invalid" }, "another host's key id");
	assert.equal(h.read(), before);
	// The key rotated between the plan and the apply (its file deleted, the worker started again): the plan bound the key
	// id, so even a value sealed to the new key is stale against it.
	assert.deepEqual(await h.boot(hostSealOpener(other)).apply("env-set", { ...input, sealed: toOther }, plan.digest, META), { state: "refused", reason: "plan-stale" });
	assert.deepEqual(await h.boot(null).plan("env-set", input), { state: "refused", reason: "no-seal-key" }, "a host that refused its key file takes no secret");
	assert.equal(h.read(), before);
});

test("a copied sealed request put back later is refused: its stamp is in the seal, so a fresh stamp does not open it and the old one is expired (#1293 PR 5)", async () => {
	const h = sealedHarness();
	const input = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
	const plan = await h.ops.plan("env-set", input);
	const before = h.read();
	const old = h.sealed(VALUE, { requestedAt: instant - 30 * 86_400_000 });
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: old }, plan.digest, { ...META, requestedAt: instant - 30 * 86_400_000 }), { state: "refused", reason: "expired" }, "the stamp it was sealed under, weeks old");
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: old }, plan.digest, META), { state: "refused", reason: "seal-invalid" }, "a fresh stamp put on it: the tag does not verify");
	const ahead = h.sealed(VALUE, { requestedAt: instant + 60_000 });
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: ahead }, plan.digest, { ...META, requestedAt: instant + 60_000 }), { state: "refused", reason: "expired" }, "a stamp past the clock's skew");
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: h.sealed() }, plan.digest, { id: META.id, host: META.host }), { state: "refused", reason: "expired" }, "no stamp at all");
	assert.equal(h.read(), before, "nothing written by any of them");
	assert.equal((await h.ops.apply("env-set", { ...input, sealed: h.sealed(VALUE, { requestedAt: instant - 60_000 }) }, plan.digest, { ...META, requestedAt: instant - 60_000 })).state, "applied", "a minute old is still fresh");
});

test("a plain value for a secret key and a sealed one for a key that is none are refused; a provider's API key slot is a secret too (#1293 PR 5)", async () => {
	const h = sealedHarness({ text: "PI_CONCURRENCY=3\n" });
	assert.deepEqual(await h.ops.plan("env-set", { key: "WEBHOOK_SECRET", value: "plain", restart: "now" }), { state: "refused", reason: "key-secret" });
	assert.deepEqual(await h.ops.plan("env-set", { key: "PI_CONCURRENCY", mode: "add", restart: "now" }), { state: "refused", reason: "key-not-secret" });
	assert.deepEqual(await h.ops.plan("env-set", { key: "VALKEY_PASSWORD", mode: "add", restart: "now" }), { state: "refused", reason: "key-never" });
	assert.deepEqual(await h.ops.plan("env-set", { key: "OPENAI_API_KEY", value: "sk-plain", restart: "later" }), { state: "refused", reason: "key-unknown" }, "a provider slot never takes a plain value");
	const slot = await h.ops.plan("env-set", { key: "OPENAI_API_KEY", mode: "add", restart: "later" });
	assert.equal(slot.state, "planned", JSON.stringify(slot));
	assert.deepEqual(slot.plan.restart.services, ["worker"]);
	const sealed = sealForHost({ sealKey: h.key.sealKey, sealKeyId: h.key.keyId, binding: { ...META, key: "OPENAI_API_KEY", op: "env-set" }, value: "sk-sealed-canary" });
	assert.deepEqual(await h.ops.apply("env-set", { key: "OPENAI_API_KEY", mode: "add", restart: "later", sealed }, slot.digest, META), { state: "applied", reason: "ready", effects: ["write-env"] });
	assert.match(h.read(), /^OPENAI_API_KEY=sk-sealed-canary$/m);
	// A value the .env cannot carry is refused at the apply, after the seal opened, and nothing is written.
	const quoted = sealForHost({ sealKey: h.key.sealKey, sealKeyId: h.key.keyId, binding: { ...META, key: "OPENAI_API_KEY", op: "env-set" }, value: "it's\nbroken" });
	const replace = await h.ops.plan("env-set", { key: "OPENAI_API_KEY", mode: "replace", restart: "later" });
	const text = h.read();
	assert.deepEqual(await h.ops.apply("env-set", { key: "OPENAI_API_KEY", mode: "replace", restart: "later", sealed: quoted }, replace.digest, META), { state: "refused", reason: "invalid-value" });
	assert.equal(h.read(), text);
});

test("WEBHOOK_SECRET where this host holds its GitHub App: the App's webhook secret is set to the same value; where GitHub refuses, the answer is partial and the receiver keeps its secret (#1293 PR 5)", async () => {
	const told = [];
	let ok = true;
	const app = { held: () => true, setHookSecret: async (value) => (told.push(value), ok) };
	const h = sealedHarness({ app });
	const input = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
	const plan = await h.ops.plan("env-set", input);
	assert.equal(plan.plan.appHook, true);
	assert.deepEqual(await h.ops.apply("env-set", { ...input, sealed: h.sealed(), appHook: true }, plan.digest, META), { state: "applied", reason: "ready", effects: ["write-env", "set-app-hook", "restart-receiver"] });
	assert.deepEqual(told, [VALUE], "the App gets the value written");
	ok = false;
	const again = await h.ops.plan("env-set", { ...input, mode: "replace" });
	const failed = await h.ops.apply("env-set", { ...input, mode: "replace", sealed: h.sealed("whsec-next"), appHook: true }, again.digest, META);
	assert.deepEqual(failed, { state: "partial", reason: "app-hook-failed", effects: ["write-env"] });
	assert.equal(valid("env-set", "apply", failed), true);
	assert.equal(h.received.length, 1, "no restart after GitHub refused: the receiver goes on with the secret GitHub signs with");
	assert.ok(!JSON.stringify(failed).includes("whsec-next"));
	// A host that holds no App plans none, and an apply asking for it is refused.
	const bare = sealedHarness();
	const p = await bare.ops.plan("env-set", input);
	assert.equal(p.plan.appHook, false);
	assert.deepEqual(await bare.ops.apply("env-set", { ...input, sealed: bare.sealed(), appHook: true }, p.digest, META), { state: "refused", reason: "invalid-request" });
});

test("the setup child gives a machine with no name the one it goes by, and no other name, and no machine that has one (#1361)", async () => {
	const deps = (d, env = {}) => ({ cwd: d.dir, home: d.dir, env, platform: "linux", uid: process.getuid(), account: "operator", hostname: () => "host1", resolveEntry: () => ({ entry: "/opt/worker/src/cli.mjs", version: "4.3.1" }) });
	const request = (phase, value, rest = {}) => ({ version: 1, id: "a".repeat(32), phase, operation: "setup-env-set", input: { key: "PI_WORKER_NAME", value }, ...rest });
	const own = defaultWorkerName();
	const d = deployment("PI_MAX_TURNS=20\n");
	assert.equal((await runSetupHost(request("plan", "another"), deps(d))).reason, "invalid-value");
	assert.equal((await runSetupHost(request("plan", own), deps(d, { PI_WORKER_NAME: "shell" }))).reason, "key-never");
	const plan = await runSetupHost(request("plan", own), deps(d));
	assert.equal(plan.state, "planned", plan.reason);
	assert.equal((await runSetupHost(request("apply", own, { expected: plan.plan.digest }), deps(d))).state, "applied");
	assert.equal(fs.readFileSync(d.envPath, "utf8"), `PI_MAX_TURNS=20\nPI_WORKER_NAME=${own}\n`);
	assert.equal((await runSetupHost(request("plan", own), deps(d))).reason, "key-never", "a name is changed by a rename alone");
	assert.equal((await runSetupHost({ version: 1, id: "a".repeat(32), phase: "plan", operation: "setup-env-unset", input: { key: "PI_WORKER_NAME" } }, deps(d))).reason, "key-never");
	assert.equal(planEnvChange({ op: "env-set", key: "PI_WORKER_NAME", value: own, dir: deployment("").dir, origin: "queue" }).refusal, "key-never");
});

test("a write that failed is refused only where the file is as it was, and else not known", () => {
	const dir = tempDir("env-failed-"), path = join(dir, ".env"), before = "PI_DAILY_CAP=5\n";
	const go = (renameSync) => {
		fs.writeFileSync(path, before, { mode: 0o600 });
		const uid = process.geteuid?.(), plan = planEnvChange({ dir, uid, platform: process.platform, processEnv: {}, bootCheck: null, op: "env-set", key: "PI_DAILY_CAP", value: "6" });
		assert.equal(plan.refusal, undefined, plan.refusal);
		return writeEnvChange(plan, { dir, uid, fs: { ...fs, renameSync } });
	};
	assert.deepEqual(go(() => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); }), { state: "refused", reason: "process-failed" });
	assert.equal(fs.readFileSync(path, "utf8"), before);
	// It landed, and what followed failed: whoever asked may not take that for no change.
	assert.deepEqual(go((from, to) => { fs.renameSync(from, to); throw Object.assign(new Error("gone"), { code: "EIO" }); }), { state: "unknown", reason: "process-failed" });
});
