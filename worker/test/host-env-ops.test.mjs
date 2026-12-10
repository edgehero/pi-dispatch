import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { runSetupHost } from "../src/setup-host.mjs";
import { loadConfig } from "../src/config.mjs";
import { HOST_CHILD_OPERATIONS, HOST_OPERATIONS, SETUP_ENV_OPERATIONS, SETUP_OPERATIONS, hostInputOf, validHostResult, validSetupResult } from "../src/setup-contract.mjs";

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

function harness({ text, settings, managed = true, processEnv = {}, receiver = null, jobs = [] } = {}) {
	const d = deployment(text, { settings });
	const scheduled = [];
	const restart = { underWay: () => false, schedule: (asked) => { scheduled.push(asked); return true; } };
	const ops = makeHostOperations({ host: "worker-a", managed, platform: "linux", restart, receiver, runningJobs: () => jobs, now: () => instant, bootId: "b".repeat(32), envFile: { dir: d.dir, fs, uid: process.getuid(), platform: "linux", processEnv, bootCheck: (env) => loadConfig(env, { fileExists: () => true }) }, settingsPath: () => d.settingsPath });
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
	const unset = await runSetupHost({ version: 1, id: "a".repeat(32), phase: "plan", operation: "setup-env-unset", input: { key: "PI_ARTIFACTS_SCRIPTS" } }, deps);
	assert.equal(unset.state, "planned");
	assert.deepEqual(unset.plan.after, { set: false, value: null });
});
