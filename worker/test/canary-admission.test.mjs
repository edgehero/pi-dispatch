import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CanaryRefusal, canaryDaemonFacts, limitWords, makeCanaryAdmission, sandboxOf } from "../src/canary-admission.mjs";
import { ALLOC_PLAN_KEY } from "../src/allocation.mjs";
import { hostBudgetSettings } from "../src/host-budget.mjs";
import { jobSizeDefaults } from "../src/job-size.mjs";
import { parseLiveJobs } from "../src/live-jobs.mjs";
import { scopeDollarKeyPrefix, scopeKeyPrefix } from "../src/scoped-limits.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const at = (text) => Date.parse(text);
const NOON = at("2026-12-28T12:00:00Z");
const REPO = { kind: "github", repo: "acme/web", flow: "deep-dive", trigger: { matched: { index: 0, type: "label", label: "pi" } } };
const SHOP = { id: "shop", name: "Shop", members: ["github:acme/web"] };
const run = { jobId: "one" };

/** A row's jobs as `readLiveHosts` hands them over: written with `w: 1`, read back as `w: true`. A row the reader drops would prove nothing. */
const listedJobs = (jobs) => { const got = parseLiveJobs(JSON.stringify(jobs)); assert.deepEqual([got.jobs?.length, got.dropped], [jobs.length, 0]); return got.jobs; };
/** One machine and its files. `row` is the worker's own registry row, null where it does not run. */
function world({ limits = null, projects = null, windows = null, triggers = [], env = {}, job = REPO, row = null, rows = null, plan = 0, residents = null, facts = null, resting = 0, now = NOON, envelope = null } = {}) {
	const dir = tempDir("canary-admission-");
	const file = (name, body) => { if (body === null) return null; const path = join(dir, name); writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body)); return path; };
	const config = {
		workerName: "here", envelopeFile: envelope, triggersFile: file("triggers.json", { version: 24, triggers }),
		scopedLimitsFile: file("limits.json", limits === null ? null : { version: 3, limits }), projectsFile: file("projects.json", projects === null ? null : { version: 1, projects }), pauseWindowsFile: file("windows.json", windows === null ? null : { windows }),
		hostBudget: hostBudgetSettings(env, jobSizeDefaults(env)), jobSize: jobSizeDefaults(env),
	};
	const state = { reads: 0, slept: 0, now };
	const listed = rows ?? [row];
	const admissionOf = makeCanaryAdmission({
		config, env, residents, now: () => state.now, resting: async () => resting, readFacts: async () => facts,
		redis: { async exists(key) { assert.equal(key, ALLOC_PLAN_KEY); return plan; } },
		jobOf: async (id) => { assert.equal(id, "one"); return job; },
		readHosts: async (_redis, { prune }) => { assert.equal(prune, false); const own = listed[Math.min(state.reads, listed.length - 1)]; state.reads += 1; return own?.unreachable || own?.unreadHosts ? { hosts: [], ...own } : { hosts: [{ name: "other", budgetMemMiB: "1", budgetCpuCenti: "1" }, ...(own ? [{ name: "here", ...own, ...(own.jobs ? { jobs: listedJobs(own.jobs) } : {}) }] : [])] }; },
		sleep: async (ms) => { state.slept += ms; },
	});
	return { admissionOf, state, dir, config, file };
}
const refused = async (promise, reason, words) => assert.rejects(promise, (e) => { assert.ok(e instanceof CanaryRefusal, String(e)); assert.equal(e.reason, reason); if (words) assert.match(e.message, words); return true; });

test("a replay counts under the original run's repository, project and models, and at the size its own job would have", async () => {
	const limits = [{ scope: "acme/web", day: 3, weekUsd: "4" }, { scope: "github:acme/other", day: 1 }, { scope: "project:shop", dayUsd: "2", memory: "2g", cpus: "1" }, { scope: "model:openai/a", dayUsd: "1" }, { scope: "model:openai/b", dayUsd: "1" }];
	const w = world({ limits, projects: [SHOP] });
	const got = await w.admissionOf(run);
	assert.deepEqual([got.project, got.size], ["shop", { memMiB: 2048, cpuCenti: 100, source: "project" }]);
	const { scopedLedgers, scopedDollars, projectDollars, modelDollars } = got.ledgers(["openai/a"]);
	assert.deepEqual(scopedLedgers, [{ scope: "acme/web", keyPrefix: scopeKeyPrefix("acme/web"), caps: { day: 3, week: null, month: null }, reason: "scope-cap" }]);
	assert.deepEqual(scopedDollars, { scope: "acme/web", keyPrefix: scopeDollarKeyPrefix("acme/web"), caps: { day: null, week: 4_000_000, month: null } });
	assert.deepEqual(projectDollars, { scope: "project:shop", keyPrefix: scopeDollarKeyPrefix("project:shop"), caps: { day: 2_000_000, week: null, month: null } });
	assert.deepEqual(modelDollars.map((m) => m.ref), ["openai/a"]);
	// The comparison of a question: the project's and the models', as the worker's own grouping job, and no repository's.
	const small = await w.admissionOf(run, { grouping: true });
	assert.equal(small.project, "shop");
	const theirs = small.ledgers(["openai/b"]);
	assert.deepEqual([theirs.scopedLedgers, theirs.scopedDollars, theirs.projectDollars, theirs.modelDollars.map((m) => m.ref)], [[], null, projectDollars, ["openai/b"]]);
	// The files are read again each time.
	w.file("limits.json", { version: 3, limits: [] });
	assert.deepEqual((await w.admissionOf(run)).ledgers([]).scopedLedgers, []);
});

test("a trigger's own size wins, as at a pickup, and never for the comparison", async () => {
	const w = world({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "deep-dive", memory: "1g" } }] });
	assert.deepEqual((await w.admissionOf(run)).size, { memMiB: 1024, cpuCenti: 200, source: "trigger" });
	assert.deepEqual((await w.admissionOf(run, { grouping: true })).size, { memMiB: 4096, cpuCenti: 200, source: "default" });
});

test("a run whose job is gone is refused where a limit or a window may be its own, and counted under none where there is none", async () => {
	for (const job of [null, { kind: "github" }, { kind: "local" }]) {
		await refused(world({ job, limits: [{ scope: "acme/web", day: 3 }] }).admissionOf(run), "scope");
		await refused(world({ job, windows: [{ scope: "*", from: "00:00", to: "00:01", tz: "UTC" }] }).admissionOf(run), "scope");
		const got = await world({ job, limits: [{ scope: "model:openai/a", dayUsd: "1" }] }).admissionOf(run);
		assert.deepEqual([got.project, got.ledgers(["openai/a"]).modelDollars.length], [null, 1]);
	}
	// Its record still says which project it was, where that project still stands, and the size its trigger gave it.
	const size = { memMiB: 1024, cpuCenti: 50, source: "trigger" };
	const recorded = (over, how) => world({ job: null, projects: [SHOP] }).admissionOf({ ...run, project: "shop", size, ...over }, how);
	const plain = { memMiB: 4096, cpuCenti: 200, source: "default" };
	assert.deepEqual([(await recorded()).project, (await recorded()).size], ["shop", size]);
	assert.deepEqual([(await recorded({ project: "gone" })).project, (await recorded({ size: { ...size, source: "project" } })).size, (await recorded({ size: { ...size, memMiB: "x" } })).size, (await recorded({}, { grouping: true })).size], [null, plain, plain, plain]);
});

test("a pause window refuses from its first minute to its last, and says until when", async () => {
	const windows = [{ scope: "github:acme/web", from: "10:00", to: "12:00", tz: "UTC" }];
	for (const [now, on] of [["2026-12-28T09:59:59Z", false], ["2026-12-28T10:00:00Z", true], ["2026-12-28T11:59:58Z", true], ["2026-12-28T12:00:00Z", false]]) {
		const w = world({ windows, now: at(now) });
		if (on) await refused(w.admissionOf(run), "window", /until 2026-12-28 12:00 UTC/);
		else await w.admissionOf(run);
	}
	const during = at("2026-12-28T11:00:00Z");
	await world({ windows, now: during, job: { ...REPO, repo: "acme/other" } }).admissionOf(run);
	// The comparison runs on no repository: a window over everything holds it, and the repository's does not.
	await world({ windows, now: during }).admissionOf(run, { grouping: true });
	await refused(world({ windows: [{ ...windows[0], scope: "*" }], now: during }).admissionOf(run, { grouping: true }), "window");
});

test("a budget split over projects is refused, on this machine or in the fleet; files that do not read are too", async () => {
	await refused(world({ envelope: "/x" }).admissionOf(run), "envelope");
	await refused(world({ plan: 1 }).admissionOf(run), "envelope");
	await refused(world({ limits: [{ scope: "project:gone", day: 1 }], projects: [SHOP] }).admissionOf(run), "limits");
	await refused(world({ limits: [{ scope: "acme/web", day: -1 }] }).admissionOf(run), "limits");
	const w = world({ windows: [] }); w.file("windows.json", "{");
	await refused(w.admissionOf(run), "limits");
});

test("the machine's room: exactly enough runs, one MiB or one hundredth of a CPU less does not", async () => {
	for (const [row, ok] of [[{ budgetMemMiB: "4096", budgetCpuCenti: "200" }, true], [{ budgetMemMiB: "4095", budgetCpuCenti: "200" }, false], [{ budgetMemMiB: "4096", budgetCpuCenti: "199" }, false], [{ budgetMemMiB: "off", budgetCpuCenti: "off" }, true], [{}, true]]) {
		const w = world({ row });
		if (ok) assert.equal((await w.admissionOf(run)).cpuBudgetCenti, row.budgetCpuCenti === "200" ? 200 : undefined);
		else await refused(w.admissionOf(run), "room", /always-on automations leave/);
		assert.equal(w.state.slept, 0, "a size that never fits is not waited for");
	}
	// A project's share of it.
	const share = (hostShare) => world({ limits: [{ scope: "project:shop", hostShare }], projects: [SHOP], row: { budgetMemMiB: "8192", budgetCpuCenti: "400" } });
	await share(50).admissionOf(run);
	await refused(share(49).admissionOf(run), "room", /project's share/);
});

test("paused sandboxes hold their memory, a job that just ended is waited out for a beat, and a preview counts only what stays", async () => {
	const row = (over) => ({ budgetMemMiB: "8192", budgetCpuCenti: "400", ...over });
	const paused = (m) => ({ id: "p", m, at: 1, w: 1 });
	await world({ row: row({ jobs: [paused(4096)], usedMemMiB: "4096", usedCpuCenti: "0" }) }).admissionOf(run);
	const full = world({ row: row({ jobs: [paused(4097)], usedMemMiB: "4097" }) });
	await refused(full.admissionOf(run), "room", /paused sandboxes/);
	assert.ok(full.state.slept >= 15_000, "longer than one beat");
	const gone = world({ rows: [row({ jobs: [{ id: "x", m: 8192, c: 400, at: 1 }], usedMemMiB: "8192", usedCpuCenti: "400" }), row({ jobs: [], usedMemMiB: "0" })] });
	await gone.admissionOf(run);
	assert.equal(gone.state.reads, 2);
	// What the row counts without listing it holds room as well.
	await refused(world({ row: row({ jobs: [], usedMemMiB: "4097" }) }).admissionOf(run), "room");
	const running = { id: "x", m: 8192, c: 400, at: 1 };
	await world({ row: row({ jobs: [running], usedMemMiB: "8192" }) }).admissionOf(run, { alone: false });
	const preview = world({ row: row({ jobs: [running, paused(4097)] }) });
	await refused(preview.admissionOf(run, { alone: false }), "room");
	assert.equal(preview.state.slept, 0);
	await refused(world({ row: row({ jobs: [{ id: "o", m: 4097, at: 1, o: 1 }] }) }).admissionOf(run, { alone: false }), "room");
});

test("without its worker a machine is judged by what Docker says, less its always-on automations; a registry that does not answer refuses", async () => {
	const facts = (memTotalMiB) => ({ memTotalMiB, hostCpus: 8 });
	const env = { PI_HOST_RESERVE_MEMORY: "1g" };
	await world({ env, facts: facts(5120) }).admissionOf(run);
	await world({ env, facts: null }).admissionOf(run);
	const residents = { chat: { worker: "here", memMiB: 1024, cpuCenti: 50 }, other: { worker: "there", memMiB: 9999, cpuCenti: 50 } };
	await world({ env, facts: facts(6144), residents }).admissionOf(run);
	await refused(world({ env, facts: facts(6143), residents }).admissionOf(run), "room");
	await refused(world({ env, facts: facts(9000), resting: 1 }).admissionOf(run), "room", /worker is not running/);
	await refused(world({ row: { unreachable: "down" } }).admissionOf(run), "room", /check Valkey/);
	await refused(world({ row: { unreadHosts: ["here"] } }).admissionOf(run), "room", /check Valkey/);
	assert.equal(await canaryDaemonFacts(async () => { throw new Error("no"); }), null);
	assert.equal(await canaryDaemonFacts(async () => ({ stdout: "" })), null);
});

test("a limit that refuses is named from the worker's own log lines, with its window and its amount", () => {
	const said = (event, fields) => { const it = limitWords(); it.log("other", {}); it.log(event, fields); return it.words(); };
	assert.equal(said("other", {}), null);
	assert.equal(said("over_scope_budget", { ledger: "project", window: "day", cap: 1 }), "the project's day limit of 1 run is full");
	assert.equal(said("over_scope_budget", { window: "week", cap: 3 }), "the repository's or folder's week limit of 3 runs is full");
	assert.equal(said("over_budget", { window: "month", cap: 9 }), "the deployment's month limit of 9 runs is full");
	assert.match(said("soft_hold", { window: "day", cap: 9 }), /nearly full/);
	assert.match(said("over_token_budget", { cap: 5 }), /5 tokens/);
	assert.equal(said("over_dollar_budget", { ledger: "project", window: "day", capMicros: 2_000_000, amountMicros: 500_000 }), "the project's day limit of $2.00 has no room for a replay of up to $0.50");
	assert.match(said("over_dollar_budget", { ledger: "model", model: "openai/a", window: "day", capMicros: 1, amountMicros: 2 }), /^the model openai\/a's day limit/);
});

test("every way a canary refuses at its limits is one a Models page has words for", async () => {
	const { canaryEnding } = await import("../src/host-operations.mjs");
	const { CANARY_ENDING_REASONS } = await import("../src/setup-contract.mjs");
	const messageOf = async (options) => { try { await world(options).admissionOf(run); } catch (e) { return e.message; } return assert.fail("not refused"); };
	const windows = [{ scope: "*", from: "10:00", to: "23:00", tz: "UTC" }];
	const cases = [["window", { windows }], ["scope", { job: null, windows }], ["envelope", { plan: 1 }], ["limits", { limits: "{" }], ["room", { row: { budgetMemMiB: "1", budgetCpuCenti: "off" } }], ["room", { row: { budgetMemMiB: "4096", budgetCpuCenti: "off", jobs: [{ id: "p", m: 1, at: 1, w: 1 }] } }], ["room", { row: { unreachable: "x" } }], ["room", { resting: 1 }]];
	for (const [reason, options] of cases) {
		const said = canaryEnding({ code: 1, stderr: `error: ${await messageOf(options)}; no run was tried\n` });
		assert.deepEqual(said, { state: "refused", reason: { envelope: "venue", scope: "source" }[reason] ?? reason });
		assert.ok(CANARY_ENDING_REASONS.includes(said.reason));
	}
	// Issue #1662: the sandboxes went between the preview and the canary.
	assert.throws(() => sandboxOf(run, { sandboxDir: null, sandboxRetentionHours: 24 }, 0), (e) => e.reason === "sandbox" && /PI_SANDBOX_RETENTION_HOURS/.test(e.message) && canaryEnding({ code: 1, stderr: `error: ${e.message}\n` }).reason === "source");
	assert.equal(canaryEnding({ code: 1, stderr: "error: canary stopped at a limit: the project's day limit of $2.00 has no room for a replay of up to $1.00; no run was tried" }).reason, "limit");
});
