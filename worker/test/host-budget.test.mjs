import assert from "node:assert/strict";
import { test } from "node:test";
import {
	BUDGET_RECHECK_MS,
	HOLD_DROP_ON_ERROR_MS,
	HOLD_STATE_READ_BOUND_MS,
	HOLD_VERIFY_AFTER_MS,
	NEVER_FITS_RECHECK_MS,
	RESERVE_MEMORY_MAX_MIB,
	RESERVE_MEMORY_MIN_MIB,
	admit,
	budgetField,
	computeHostBudget,
	hostBudgetSettings,
	largestFit,
	makeHostBudget,
	misfitOf,
	neverFits,
	parseCpuMax,
	parseMemoryMax,
	pessimisticSize,
	projectBudgetRow,
	publishedBudget,
	rankHolds,
	readUserServiceLimits,
	userServiceCgroupDirs,
} from "../src/host-budget.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";
import { HOST_BEAT_MS } from "../src/host-registry.mjs";
import { memoryMiB, parseDaemonFacts } from "../src/daemon-facts.mjs";

/** No count bound: `countLimit` is required, and these tests judge memory and CPU alone. */
const NO_COUNT = () => null;

const DEFAULT = { memMiB: 4096, cpuCenti: 200 };
const AUTO = hostBudgetSettings({}, DEFAULT);
const settingsOf = (env) => hostBudgetSettings(env, DEFAULT);

// ---------------------------------------------------------------------------------------------------------------------
// Settings.

test("the four settings: unset, empty and auto are auto; off switches a budget off; a value is parsed to integers", () => {
	assert.deepEqual(AUTO, { memory: { mode: "auto" }, cpus: { mode: "auto" }, reserveMemory: { mode: "auto" }, reserveCpus: { mode: "auto" } });
	assert.deepEqual(settingsOf({ PI_HOST_MEMORY_BUDGET: "", PI_HOST_CPU_BUDGET: " auto " }), AUTO);
	const set = settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "3.5", PI_HOST_RESERVE_MEMORY: "1536m", PI_HOST_RESERVE_CPUS: "0.25" });
	assert.deepEqual(set, { memory: { mode: "value", memMiB: 65536 }, cpus: { mode: "value", cpuCenti: 350 }, reserveMemory: { mode: "value", memMiB: 1536 }, reserveCpus: { mode: "value", cpuCenti: 25 } });
	assert.deepEqual(settingsOf({ PI_HOST_MEMORY_BUDGET: "off", PI_HOST_CPU_BUDGET: "off" }).memory, { mode: "off" });
	assert.deepEqual(settingsOf({ PI_HOST_MEMORY_BUDGET: "off", PI_HOST_CPU_BUDGET: "off" }).cpus, { mode: "off" });
	// A reserve may be none at all; a budget may not.
	assert.deepEqual(settingsOf({ PI_HOST_RESERVE_MEMORY: "0", PI_HOST_RESERVE_CPUS: "0" }).reserveMemory, { mode: "value", memMiB: 0 });
	assert.deepEqual(settingsOf({ PI_HOST_RESERVE_MEMORY: "0", PI_HOST_RESERVE_CPUS: "0" }).reserveCpus, { mode: "value", cpuCenti: 0 });
});

test("a bad value is refused naming the key and the rule, and a reserve cannot be off", () => {
	const cases = [
		["PI_HOST_MEMORY_BUDGET", "64G", /PI_HOST_MEMORY_BUDGET: a memory amount/],
		["PI_HOST_MEMORY_BUDGET", "0", /PI_HOST_MEMORY_BUDGET: a memory amount/],
		["PI_HOST_MEMORY_BUDGET", "1.5g", /PI_HOST_MEMORY_BUDGET: a memory amount/],
		["PI_HOST_MEMORY_BUDGET", "65537g", /at most 65536g/],
		["PI_HOST_CPU_BUDGET", "0", /PI_HOST_CPU_BUDGET: a CPU amount must be above 0/],
		["PI_HOST_CPU_BUDGET", "1.255", /PI_HOST_CPU_BUDGET: a CPU amount is a number/],
		["PI_HOST_CPU_BUDGET", "4097", /at most 4096/],
		["PI_HOST_RESERVE_MEMORY", "off", /PI_HOST_RESERVE_MEMORY: a memory amount/],
		["PI_HOST_RESERVE_CPUS", "off", /PI_HOST_RESERVE_CPUS: a CPU amount/],
		["PI_HOST_RESERVE_CPUS", "-1", /PI_HOST_RESERVE_CPUS/],
	];
	for (const [key, value, rule] of cases) assert.throws(() => settingsOf({ [key]: value }), rule, `${key}=${value}`);
});

test("a budget VALUE below one job of the default size is refused at boot, naming both sizes", () => {
	assert.throws(() => settingsOf({ PI_HOST_MEMORY_BUDGET: "2g" }), /PI_HOST_MEMORY_BUDGET: 2g is below one job of the default size \(4g, PI_JOB_MEMORY\)/);
	assert.throws(() => settingsOf({ PI_HOST_CPU_BUDGET: "1.5" }), /PI_HOST_CPU_BUDGET: 1\.5 is below one job of the default size \(2 CPUs, PI_JOB_CPUS\)/);
	// Exactly one job is enough, and the default is the deployment's, not the built-in one.
	assert.equal(settingsOf({ PI_HOST_MEMORY_BUDGET: "4g" }).memory.memMiB, 4096);
	assert.equal(hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: "1g" }, { memMiB: 1024, cpuCenti: 50 }).memory.memMiB, 1024);
});

// ---------------------------------------------------------------------------------------------------------------------
// The budget from facts.

test("auto memory is the host's memory minus 10% of it, the reserve clamped to 1g..4g, never below one default job", () => {
	// Hand-derived rows: total, reserve, budget.
	const rows = [
		[8192, 1024, 7168], // 10% is 819, clamped up to the 1g floor
		[32768, 3276, 29492], // 10% stands
		[65536, 4096, 61440], // 10% is 6553, clamped down to the 4g ceiling
		[4096, 1024, 4096], // 4g minus 1g is 3g, raised to one 4g job (floored)
	];
	for (const [total, reserve, budget] of rows) {
		const b = computeHostBudget(AUTO, { memTotalMiB: total, hostCpus: 8 }, DEFAULT);
		assert.equal(b.detail.memReserveMiB, reserve, `reserve of ${total}`);
		assert.equal(b.memMiB, budget, `budget of ${total}`);
		assert.equal(b.detail.memFloored, total - reserve < DEFAULT.memMiB);
	}
	assert.equal(RESERVE_MEMORY_MIN_MIB, 1024);
	assert.equal(RESERVE_MEMORY_MAX_MIB, 4096);
});

test("auto CPUs are the host's count minus one when it has four or more, else none, never below one default job", () => {
	const rows = [
		[2, 0, 200],
		[3, 0, 300],
		[4, 100, 300],
		[16, 100, 1500],
		[1, 0, 200], // one CPU, raised to one default job of 2 (floored)
	];
	for (const [cpus, reserve, budget] of rows) {
		const b = computeHostBudget(AUTO, { memTotalMiB: 32768, hostCpus: cpus }, DEFAULT);
		assert.equal(b.detail.cpuReserveCenti, reserve, `reserve of ${cpus}`);
		assert.equal(b.cpuCenti, budget, `budget of ${cpus}`);
	}
});

test("auto takes the smaller of the runtime's numbers and a rootless user service's own limits; a set reserve replaces the auto one", () => {
	const b = computeHostBudget(AUTO, { memTotalMiB: 32768, hostCpus: 8, userMemMiB: 16384, userCpuCenti: 350 }, DEFAULT);
	assert.equal(b.detail.memTotalMiB, 16384);
	assert.equal(b.memMiB, 16384 - 1638);
	assert.equal(b.detail.cpuTotalCenti, 350, "3.5 CPUs of cpu.max, below the host's 8");
	assert.equal(b.cpuCenti, 350, "under four CPUs: no reserve");
	const reserved = computeHostBudget(settingsOf({ PI_HOST_RESERVE_MEMORY: "0", PI_HOST_RESERVE_CPUS: "2" }), { memTotalMiB: 32768, hostCpus: 8 }, DEFAULT);
	assert.equal(reserved.memMiB, 32768);
	assert.equal(reserved.cpuCenti, 600);
});

test("a value is the budget whatever the host says; off is Infinity; auto without a fact is null (unknown, fails open)", () => {
	const fixed = computeHostBudget(settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "12" }), {}, DEFAULT);
	assert.deepEqual([fixed.memMiB, fixed.cpuCenti], [65536, 1200]);
	const off = computeHostBudget(settingsOf({ PI_HOST_MEMORY_BUDGET: "off", PI_HOST_CPU_BUDGET: "off" }), { memTotalMiB: 1024, hostCpus: 1 }, DEFAULT);
	assert.deepEqual([off.memMiB, off.cpuCenti], [Infinity, Infinity]);
	const unknown = computeHostBudget(AUTO, {}, DEFAULT);
	assert.deepEqual([unknown.memMiB, unknown.cpuCenti], [null, null]);
});

test("the runtime's memory: docker's MemTotal and podman's host.memTotal in whole MiB, a nonsense value no fact", () => {
	const docker = parseDaemonFacts(JSON.stringify({ ServerVersion: "27.5.1", OperatingSystem: "Ubuntu", NCPU: 4, MemTotal: 8_323_072_000 }));
	assert.equal(docker.facts.memTotalMiB, 7937);
	const podman = parseDaemonFacts(JSON.stringify({ host: { cpus: 4, memTotal: 16 * 1048576 * 1024 }, version: { Version: "5.8.1" } }));
	assert.equal(podman.facts.memTotalMiB, 16384);
	// Issue #1321: and the processor, in each runtime's own word for it. Docker gives the kernel's, Podman Go's.
	const archIn = (body) => parseDaemonFacts(JSON.stringify(body)).facts.arch;
	assert.equal(archIn({ ServerVersion: "27.4.0", OperatingSystem: "Docker Desktop", Architecture: "aarch64" }), "arm64");
	assert.equal(archIn({ ServerVersion: "27.5.1", OperatingSystem: "Ubuntu", Architecture: "x86_64" }), "amd64");
	assert.equal(archIn({ host: { arch: "arm64" }, version: { Version: "5.3.2" } }), "arm64");
	assert.equal(archIn({ ServerVersion: "27.5.1", OperatingSystem: "Ubuntu", Architecture: "armv7l" }), null);
	for (const bad of [undefined, "8g", -1, 1.5, 63 * 1048576, 2 ** 53]) assert.equal(memoryMiB(bad), null, String(bad));
	assert.equal(memoryMiB(64 * 1048576), 64);
});

test("a rootless account's limits: the smaller of its slice's and its user service's memory.max and cpu.max, max is no bound", () => {
	assert.deepEqual(userServiceCgroupDirs(1234), ["/sys/fs/cgroup/user.slice/user-1234.slice", "/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service"]);
	assert.equal(parseMemoryMax("max\n"), null);
	assert.equal(parseMemoryMax("17179869184\n"), 16384);
	assert.equal(parseMemoryMax("garbage"), null);
	assert.equal(parseCpuMax("max 100000\n"), null);
	assert.equal(parseCpuMax("350000 100000\n"), 350);
	assert.equal(parseCpuMax("50000 100000"), 50);
	assert.equal(parseCpuMax("0 100000"), null);
	const files = {
		"/sys/fs/cgroup/user.slice/user-1234.slice/memory.max": "8589934592\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/cpu.max": "max 100000\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/memory.max": "17179869184\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/cpu.max": "400000 100000\n",
	};
	const readFile = (path) => {
		if (!(path in files)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
		return files[path];
	};
	// The slice's 8g is below the service's 16g, and the service's 4 CPUs below the slice's none: the smaller of each.
	assert.deepEqual(readUserServiceLimits({ uid: 1234, readFile }), { userMemMiB: 8192, userCpuCenti: 400 });
	assert.deepEqual(readUserServiceLimits({ uid: 99, readFile }), { userMemMiB: null, userCpuCenti: null }, "unreadable is no bound, never an error");
	assert.deepEqual(readUserServiceLimits({ uid: undefined, readFile }), { userMemMiB: null, userCpuCenti: null });
});

// ---------------------------------------------------------------------------------------------------------------------
// The pure rules.

const w = (id, project, memMiB, cpuCenti, firstAt, suspended = false) => ({ id, project, memMiB, cpuCenti, firstAt, suspended });
const run = (id, project, memMiB, cpuCenti) => ({ id, project, memMiB, cpuCenti, orphan: null });

test("rankHolds: tier 1 (each project below its minJobs, its oldest waiter), then tier 2 (the oldest of all); suspended holds nothing", () => {
	const minJobs = { med: 1, light: 2 };
	const waiters = [w("l1", "light", 2048, 100, 5), w("h1", "heavy", 20480, 400, 1), w("m1", "med", 8192, 200, 3), w("m2", "med", 8192, 200, 2), w("l0", "light", 2048, 100, 4, true)];
	const ledger = [run("lr", "light", 2048, 100)];
	const holds = rankHolds(waiters, ledger, (p) => minJobs[p] ?? 0);
	// med runs 0 < 1: its OLDEST (m2) holds; light runs 1 < 2: its oldest UNSUSPENDED (l1) holds; heavy has no minimum
	// but is the oldest of all, so it holds in tier 2, after tier 1.
	assert.deepEqual(holds.map((h) => h.id), ["m2", "l1", "h1"]);
	// When the oldest is already in tier 1 it is not listed twice.
	assert.deepEqual(rankHolds([w("m1", "med", 1, 1, 1), w("x", "other", 1, 1, 2)], [], (p) => minJobs[p] ?? 0).map((h) => h.id), ["m1"]);
	// A project at its minimum holds nothing in tier 1.
	assert.deepEqual(rankHolds([w("m1", "med", 1, 1, 2), w("x", "other", 1, 1, 1)], [run("mr", "med", 1, 1)], (p) => minJobs[p] ?? 0).map((h) => h.id), ["x"]);
	assert.deepEqual(rankHolds([], [], () => 0), []);
});

test("admit: what runs plus the ask plus every hold ranked above it, in BOTH memory and CPU; the share is judged first", () => {
	const budget = { memMiB: 32768, cpuCenti: 800 };
	const ledger = [run("a", "light", 8192, 200), run("b", "light", 8192, 200)];
	const holds = [w("h", "heavy", 16384, 200, 1)];
	// 16g + 2g + 16g held > 32g: a newcomer waits behind the hold.
	assert.deepEqual(admit({ budget, ledger, holds, ask: { id: "n", project: "light", memMiB: 2048, cpuCenti: 100 } }), { ok: false, why: "memory" });
	// The hold itself has nothing above it: 16g + 16g fits.
	assert.deepEqual(admit({ budget, ledger, holds, ask: { id: "h", project: "heavy", memMiB: 16384, cpuCenti: 200 } }), { ok: true });
	// CPU binds alone: memory fits, 4 + 2 + 2 held + 1 > 8.
	assert.deepEqual(admit({ budget, ledger, holds, ask: { id: "n", project: "x", memMiB: 0, cpuCenti: 300 } }), { ok: false, why: "cpu" });
	// hostShare 50: light already holds 16g of 32g, so another light is a share stop even with no hold anywhere.
	assert.deepEqual(admit({ budget, ledger, holds: [], ask: { id: "n", project: "light", memMiB: 1024, cpuCenti: 25 }, shareOf: (p) => (p === "light" ? 50 : null) }), { ok: false, why: "share" });
	// Off and unknown budgets never refuse.
	assert.deepEqual(admit({ budget: { memMiB: Infinity, cpuCenti: null }, ledger, holds, ask: { id: "n", project: null, memMiB: 1e6, cpuCenti: 1e6 } }), { ok: true });
});

test("admit: the job COUNT is the third dimension: every running job, the ask and every hold above it is one", () => {
	const budget = { memMiB: 65536, cpuCenti: 1600, count: 3 };
	const ledger = [run("a", null, 1024, 25), run("b", null, 1024, 25)];
	const holds = [w("big", "big", 20480, 200, 1)];
	// Memory and CPU are plentiful; 2 running + the ask + the hold above it = 4 > 3.
	assert.deepEqual(admit({ budget, ledger, holds, ask: { id: "n", project: null, memMiB: 1024, cpuCenti: 25 } }), { ok: false, why: "count" });
	// The hold itself has nothing above it: 2 + 1 = 3.
	assert.deepEqual(admit({ budget, ledger, holds, ask: { id: "big", project: "big", memMiB: 20480, cpuCenti: 200 } }), { ok: true });
	// Exactly at the count is admitted; one over is not; no count is no bound.
	assert.deepEqual(admit({ budget: { ...budget, count: 4 }, ledger, holds, ask: { id: "n", project: null, memMiB: 1024, cpuCenti: 25 } }), { ok: true });
	assert.deepEqual(admit({ budget: { ...budget, count: null }, ledger: [...ledger, run("c", null, 1, 1), run("d", null, 1, 1)], holds, ask: { id: "n", project: null, memMiB: 1, cpuCenti: 1 } }), { ok: true });
	// hostShare is a share of memory and CPU only: a project at half the count is not share-stopped by it.
	assert.deepEqual(admit({ budget: { ...budget, count: 2 }, ledger: [run("p1", "p", 1024, 25)], holds: [], ask: { id: "p2", project: "p", memMiB: 1024, cpuCenti: 25 }, shareOf: () => 50 }), { ok: true });
});

test("neverFits: host, then share; an off or unknown budget never refuses; the registry's budget fields", () => {
	const budget = { memMiB: 16384, cpuCenti: 400 };
	assert.equal(neverFits({ memMiB: 20480, cpuCenti: 400 }, budget), "host");
	assert.equal(neverFits({ memMiB: 8192, cpuCenti: 500 }, budget), "host");
	assert.equal(neverFits({ memMiB: 12288, cpuCenti: 200 }, budget, 50), "share");
	assert.equal(neverFits({ memMiB: 8192, cpuCenti: 200 }, budget, 50), null);
	assert.equal(neverFits({ memMiB: 1e6, cpuCenti: 1e6 }, { memMiB: null, cpuCenti: Infinity }), null);
	assert.deepEqual([budgetField(Infinity), budgetField(null), budgetField(4096)], ["off", "", "4096"]);
	assert.deepEqual(publishedBudget({ budgetMemMiB: "off", budgetCpuCenti: "x" }), { memMiB: Infinity, cpuCenti: null });
	assert.deepEqual(largestFit({ memMiB: 32768, cpuCenti: 800 }, 25), { memMiB: 8192, cpuCenti: 200 });
});

test("projectBudgetRow reads a project row's hostShare and minJobs from a parsed limits file", () => {
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "2g", cpus: 1, hostShare: 40, minJobs: 2 }] }), "sl.json");
	assert.deepEqual(projectBudgetRow(limits, "shop"), { hostShare: 40, minJobs: 2 });
	assert.deepEqual(projectBudgetRow(limits, "other"), { hostShare: null, minJobs: 0 });
	assert.deepEqual(projectBudgetRow(null, "shop"), { hostShare: null, minJobs: 0 });
});

// ---------------------------------------------------------------------------------------------------------------------
// The stateful budget.

function budgetWith({ facts = { memTotalMiB: 36864, hostCpus: 9 }, limits = [], clock = { t: 1_000_000 }, gone = async () => null, settings = settingsOf({ PI_HOST_RESERVE_MEMORY: "0", PI_HOST_RESERVE_CPUS: "1" }), count = null, ...more } = {}) {
	const logs = [];
	const b = makeHostBudget({ settings, jobDefault: { memMiB: 512, cpuCenti: 25 }, readFacts: async () => facts, scopedLimits: () => limits, countLimit: () => count, containerGone: gone, now: () => clock.t, log: (event, fields) => logs.push({ event, fields }), ...more });
	return { b, logs, clock };
}

// Issue #1136 (DES-HOST-BUDGET): the residents' reservations come off the budget in refresh(), so every door sees what
// is left; a resident is never a ledger entry and never counts against PI_CONCURRENCY.
test("the residents' reservations come off the budget in refresh: gate, neverFits, snapshot and onRefresh all see what is left (#1136)", async () => {
	let reserved = { memMiB: 0, cpuCenti: 0, count: 0 };
	const refreshed = [];
	const { b } = budgetWith({ residentReservations: () => reserved, onRefresh: (budget) => refreshed.push(budget) });
	await b.ready;
	assert.deepEqual(b.current(), { memMiB: 36864, cpuCenti: 800 });
	reserved = { memMiB: 4096, cpuCenti: 150, count: 3 };
	await b.refresh();
	assert.deepEqual(b.current(), { memMiB: 32768, cpuCenti: 650 }, "36g less 4g, 8 CPUs less 1.5");
	assert.deepEqual(refreshed.at(-1), { memMiB: 32768, cpuCenti: 650 }, "onRefresh, and so the jobs' parent slice, gets the lowered budget");
	assert.equal(b.neverFits({ memMiB: 34816, cpuCenti: 100 }, null), "host", "a job that fit the whole host no longer fits beside the residents");
	assert.equal(b.neverFits({ memMiB: 32768, cpuCenti: 650 }, null), null);
	assert.deepEqual(b.gate({ id: "big", size: { memMiB: 32769, cpuCenti: 100 } }), { admitted: false, why: "memory", rank: 0 });
	b.forget("big"); // its hold would keep the room for it
	assert.deepEqual(b.gate({ id: "fits", size: { memMiB: 32768, cpuCenti: 650 } }), { admitted: true });
	const snap = b.snapshot();
	assert.deepEqual([snap.memMiB, snap.cpuCenti, snap.running, snap.usedMemMiB], [32768, 650, 1, 32768]);
	assert.deepEqual(snap.residents, { memMiB: 4096, cpuCenti: 150, count: 3 });
	assert.deepEqual(b.entries().map((e) => e.id), ["fits"], "a resident is never a ledger entry");
	// An off budget stays off, an unknown one unknown: there is no number to subtract from.
	const off = budgetWith({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "off", PI_HOST_CPU_BUDGET: "off" }), residentReservations: () => reserved });
	await off.b.ready;
	assert.deepEqual(off.b.current(), { memMiB: Infinity, cpuCenti: Infinity });
	const unknown = budgetWith({ facts: {}, residentReservations: () => reserved });
	await unknown.b.ready;
	assert.deepEqual(unknown.b.current(), { memMiB: null, cpuCenti: null });
	// More reserved than the host has reads 0, never a negative budget.
	reserved = { memMiB: 40000, cpuCenti: 900, count: 9 };
	await b.refresh();
	assert.deepEqual(b.current(), { memMiB: 0, cpuCenti: 0 });
});

test("a resident never counts against PI_CONCURRENCY: three reserving residents leave every job slot (#1136)", async () => {
	const { b } = budgetWith({ count: 2, residentReservations: () => ({ memMiB: 3072, cpuCenti: 150, count: 3 }) });
	await b.ready;
	assert.deepEqual(b.gate({ id: "j1", size: { memMiB: 512, cpuCenti: 25 } }), { admitted: true });
	assert.deepEqual(b.gate({ id: "j2", size: { memMiB: 512, cpuCenti: 25 } }), { admitted: true }, "both slots are the jobs'");
	assert.equal(b.gate({ id: "j3", size: { memMiB: 512, cpuCenti: 25 } }).why, "count", "and the third job waits on the count alone");
});

test("residentFits: the host less every reservation, read now, must still fit one default job; unknown fails open, said once (#1136)", async () => {
	let reserved = { memMiB: 0, cpuCenti: 0, count: 0 };
	const { b, logs } = budgetWith({ facts: { memTotalMiB: 4096, hostCpus: 2 }, residentReservations: () => reserved, settings: settingsOf({ PI_HOST_RESERVE_MEMORY: "0", PI_HOST_RESERVE_CPUS: "0" }) });
	await b.ready;
	// 4g and 2 CPUs; the default job here is 512m and 0.25.
	assert.deepEqual(b.residentFits({ memMiB: 1024, cpuCenti: 50 }), { fits: true }, "a first resident, not counted yet");
	reserved = { memMiB: 3584, cpuCenti: 50, count: 2 };
	assert.deepEqual(b.residentFits(), { fits: true }, "counted residents pass nothing: 512m and 1.5 CPUs left, one default job");
	assert.deepEqual(b.residentFits({ memMiB: 1, cpuCenti: 0 }), { fits: false, why: "memory" }, "one MiB more and no default job fits");
	reserved = { memMiB: 1024, cpuCenti: 180, count: 2 };
	assert.deepEqual(b.residentFits(), { fits: false, why: "cpu" }, "read now, without waiting for a refresh");
	const unknown = budgetWith({ facts: {}, residentReservations: () => ({ memMiB: 99999, cpuCenti: 9999, count: 1 }) });
	await unknown.b.ready;
	assert.deepEqual(unknown.b.residentFits(), { fits: true, unknown: ["memory", "cpus"] });
	unknown.b.residentFits();
	assert.equal(unknown.logs.filter((l) => l.event === "host_budget_resident_unknown").length, 1, "said once per change");
	assert.equal(logs.filter((l) => l.event === "host_budget_resident_unknown").length, 0);
});

test("an answer that is not three counts keeps the last good reservations, said once (#1136)", async () => {
	let answer = { memMiB: 1024, cpuCenti: 50, count: 1 };
	const { b, logs } = budgetWith({ residentReservations: () => (typeof answer === "function" ? answer() : answer) });
	await b.ready;
	assert.deepEqual(b.current(), { memMiB: 35840, cpuCenti: 750 });
	for (const bad of [{ memMiB: -1, cpuCenti: 0, count: 0 }, null, () => { throw new Error("defect"); }, { memMiB: 1.5, cpuCenti: 0, count: 1 }]) {
		answer = bad;
		await b.refresh();
		assert.deepEqual(b.current(), { memMiB: 35840, cpuCenti: 750 }, JSON.stringify(bad));
	}
	assert.equal(logs.filter((l) => l.event === "host_budget_reservations_unread").length, 1);
	answer = { memMiB: 0, cpuCenti: 0, count: 0 };
	await b.refresh();
	assert.deepEqual(b.current(), { memMiB: 36864, cpuCenti: 800 });
});

test("the gate: a hold is taken synchronously, release is idempotent, and a job that does not fit becomes a waiter", async () => {
	const { b } = budgetWith();
	await b.ready;
	assert.deepEqual(b.current(), { memMiB: 36864, cpuCenti: 800 });
	assert.deepEqual(b.gate({ id: "a", project: "p", size: { memMiB: 32768, cpuCenti: 400 } }), { admitted: true });
	const no = b.gate({ id: "b", project: "p", size: { memMiB: 8192, cpuCenti: 100 } });
	assert.deepEqual(no, { admitted: false, why: "memory", rank: 0 });
	assert.equal(b.waiting().length, 1);
	assert.equal(b.release("a"), true);
	assert.equal(b.release("a"), false, "a second release gives back nothing");
	assert.equal(b.release("never"), false);
	assert.deepEqual(b.gate({ id: "b", project: "p", size: { memMiB: 8192, cpuCenti: 100 } }), { admitted: true });
	assert.equal(b.waiting().length, 0, "admitted: no longer a waiter");
	assert.deepEqual(b.snapshot(), { memMiB: 36864, cpuCenti: 800, usedMemMiB: 8192, usedCpuCenti: 100, heldMemMiB: 0, heldCpuCenti: 0, running: 1, orphans: 0, holds: 0, waiters: 0, seeded: true, unseeded: [], residents: { memMiB: 0, cpuCenti: 0, count: 0 } });
	// A job its own project's share stops is a waiter that HOLDS NOTHING: the budget is not its obstacle.
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:q", memory: "1g", cpus: 1, hostShare: 10 }] }), "sl.json");
	b.gate({ id: "q1", project: "q", size: { memMiB: 1024, cpuCenti: 50 }, limits });
	assert.deepEqual(b.gate({ id: "q2", project: "q", size: { memMiB: 4096, cpuCenti: 50 }, limits }), { admitted: false, why: "share", rank: 0 });
	assert.equal(b.waiting().find((x) => x.id === "q2").suspended, true, "share-stopped: suspended, so it keeps no room");
	b.forget("q2");
});

test("an orphan keeps its hold until the runtime says its container is gone; an unanswered check keeps it too", async () => {
	let answer = null;
	const { b, logs } = budgetWith({ gone: async () => answer });
	await b.ready;
	b.gate({ id: "a", project: null, size: { memMiB: 30000, cpuCenti: 100 } });
	assert.equal(b.orphan("a", { name: "pi-job-a", venue: { kind: "github" } }), true);
	assert.equal(b.release("a"), false, "an orphan is never released by a job path");
	assert.equal(b.gate({ id: "b", project: null, size: { memMiB: 8192, cpuCenti: 100 } }).admitted, false, "its room stays taken");
	await b.sweep();
	assert.equal(b.entries().length, 1, "null: could not ask, so the hold stays");
	answer = false;
	await b.sweep();
	assert.equal(b.entries().length, 1, "false: it still runs");
	answer = true;
	await b.sweep();
	assert.equal(b.entries().length, 0, "true: gone, so the hold is given back");
	assert.ok(logs.some((l) => l.event === "host_budget_orphan_released"));
	assert.equal(b.gate({ id: "b", project: null, size: { memMiB: 8192, cpuCenti: 100 } }).admitted, true);
});

test("an orphan's workspace stays excluded across venues and elapsed time until positive gone evidence (#911)", async () => {
	let answer = null;
	const clock = { t: 0 };
	const { b } = budgetWith({ clock, gone: async () => answer });
	await b.ready;
	const size = { memMiB: 512, cpuCenti: 25 };
	assert.equal(b.gate({ id: "a", size, workspaceKey: "local-workspace:1:2", venue: "local" }).admitted, true);
	b.orphan("a", { name: "pi-job-a", venue: { backend: "local" } });
	assert.deepEqual(b.gate({ id: "b", size, workspaceKey: "local-workspace:1:2", venue: "podman" }), { admitted: false, why: "workspace-orphan", rank: -1 });
	assert.equal(b.waiting().length, 0, "the blocked folder reserves no budget headroom");
	assert.equal(b.gate({ id: "c", size, workspaceKey: "local-workspace:1:3", venue: "podman" }).admitted, true);
	clock.t += 10 * 24 * 3600 * 1000;
	await b.sweep();
	assert.equal(b.workspaceBlocker("local-workspace:1:2"), "workspace-orphan", "elapsed time and an unanswered runtime do not release the folder");
	answer = false;
	await b.sweep();
	assert.equal(b.workspaceBlocker("local-workspace:1:2"), "workspace-orphan");
	answer = true;
	await b.sweep();
	assert.equal(b.workspaceBlocker("local-workspace:1:2"), null);
	assert.equal(b.gate({ id: "b", size, workspaceKey: "local-workspace:1:2" }).admitted, true);
});

test("a boot survivor of unknown workspace holds every local folder, including beside an unread other venue (#911)", async () => {
	let podman = () => { throw new Error("unread"); };
	let gone = null;
	const clock = { t: 1000 };
	const b = makeHostBudget({
		settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), countLimit: NO_COUNT,
		survivors: { local: async () => [{ name: "pi-job-survivor", memMiB: 512, cpuCenti: 25 }], podman: async () => podman() },
		containerGone: async () => gone, now: () => clock.t,
	});
	await b.ready;
	const request = { id: "new-local", size: { memMiB: 512, cpuCenti: 25 }, workspaceKey: "local-workspace:1:2", venue: "local" };
	assert.deepEqual(b.gate(request), { admitted: false, why: "workspace-unseeded", rank: -1 });
	assert.equal(b.gate({ id: "forge", size: request.size, venue: "local" }).admitted, true, "forge execution keeps its existing per-venue admission");
	podman = () => [];
	await b.seed();
	assert.deepEqual(b.gate(request), { admitted: false, why: "workspace-orphan", rank: -1 });
	clock.t += 10 * 24 * 3600 * 1000;
	await b.sweep();
	assert.equal(b.workspaceBlocker(request.workspaceKey), "workspace-orphan");
	gone = true;
	await b.sweep();
	assert.equal(b.gate(request).admitted, true);
});

test("same-named boot survivors on two venues each require their own positive gone answer (#911)", async () => {
	const gone = new Set();
	const clock = { t: 0 };
	const survivor = (backend) => [{ name: "pi-job-shared-name", memMiB: 512, cpuCenti: 25, venue: { backend } }];
	const b = makeHostBudget({
		settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), countLimit: NO_COUNT,
		survivors: { local: async () => survivor("local"), podman: async () => survivor("podman") },
		containerGone: async (_name, venue) => gone.has(venue.backend), now: () => clock.t,
	});
	await b.ready;
	assert.equal(b.entries().length, 2);
	gone.add("local");
	await b.sweep();
	assert.equal(b.entries().length, 1);
	assert.equal(b.workspaceBlocker("local-workspace:1:2"), "workspace-orphan");
	gone.add("podman");
	await b.sweep();
	assert.equal(b.workspaceBlocker("local-workspace:1:2"), null);
});

test("a stale hold is verified after 15 s: dropped when finished, gone or active elsewhere, kept while waiting; a Valkey error drops it after 120 s", async () => {
	const clock = { t: 0 };
	const { b } = budgetWith({ clock });
	await b.ready;
	b.gate({ id: "run", project: null, size: { memMiB: 36864, cpuCenti: 100 } });
	const states = { w1: "delayed", w2: "completed", w3: "active", w4: "active", w5: "unknown", w6: "failed" };
	for (const id of Object.keys(states)) b.gate({ id, project: null, size: { memMiB: 1024, cpuCenti: 25 }, getState: async () => states[id] });
	let errors = 0;
	b.gate({ id: "err", project: null, size: { memMiB: 1024, cpuCenti: 25 }, getState: async () => (errors++, Promise.reject(new Error("valkey down"))) });
	b.enter("w4"); // w4 is inside one of this host's processors right now
	clock.t = HOLD_VERIFY_AFTER_MS - 1;
	await b.verify();
	assert.equal(b.waiting().length, 7, "nothing is checked before 15 s");
	clock.t = HOLD_VERIFY_AFTER_MS;
	await b.verify();
	assert.deepEqual(b.waiting().map((x) => x.id).sort(), ["err", "w1", "w4"]);
	assert.equal(errors, 1);
	clock.t = HOLD_DROP_ON_ERROR_MS - 1;
	await b.verify();
	assert.ok(b.waiting().some((x) => x.id === "err"), "an unverifiable hold is kept until its job has been away 120 s");
	clock.t = HOLD_DROP_ON_ERROR_MS;
	await b.verify();
	assert.deepEqual(b.waiting().map((x) => x.id).sort(), ["w1", "w4"]);
});

test("suspend keeps a waiter's age and stops its hold counting; forget drops it", async () => {
	const clock = { t: 0 };
	const { b } = budgetWith({ clock });
	await b.ready;
	b.gate({ id: "run", project: null, size: { memMiB: 30000, cpuCenti: 100 } });
	assert.equal(b.gate({ id: "big", project: null, size: { memMiB: 16384, cpuCenti: 100 } }).admitted, false);
	clock.t = 10;
	assert.equal(b.gate({ id: "small", project: null, size: { memMiB: 4096, cpuCenti: 100 } }).admitted, false, "the older big waiter holds its room");
	b.suspend("big");
	assert.equal(b.gate({ id: "small", project: null, size: { memMiB: 4096, cpuCenti: 100 } }).admitted, true, "suspended, it holds nothing");
	assert.equal(b.waiting().find((x) => x.id === "big").firstAt, 0, "and keeps its age");
	b.forget("big");
	assert.equal(b.waiting().length, 0);
});

test("issue #1617: a waiter is as old as its job says, whenever it asks: forgotten or refused first here, it stands by when it was due", async () => {
	const clock = { t: 100 };
	const { b } = budgetWith({ clock });
	await b.ready;
	const size = { memMiB: 16384, cpuCenti: 100 };
	b.gate({ id: "run", project: null, size: { memMiB: 36864, cpuCenti: 100 } });
	const rankOf = (id, dueAt) => b.gate({ id, project: null, size, dueAt }).rank;
	assert.equal(rankOf("old", 10), 0);
	b.forget("old");
	clock.t = 200;
	assert.equal(rankOf("young", 50), 0, "nothing older waits while it is away");
	clock.t = 300;
	assert.equal(rankOf("old", 10), 0, "back, it is the oldest again");
	assert.equal(rankOf("young", 50), -1);
	assert.equal(rankOf("silent"), -1);
	assert.equal(rankOf("future", 9_999), -1);
	const ages = () => Object.fromEntries(b.waiting().map((w) => [w.id, w.firstAt]));
	assert.deepEqual(ages(), { old: 10, young: 50, silent: 300, future: 300 }, "with no moment, or one still to come, its first refusal");
	clock.t = 400;
	rankOf("silent");
	rankOf("future", 9_999);
	assert.deepEqual(ages(), { old: 10, young: 50, silent: 300, future: 300 }, "which it keeps");
});

test("ONE PICKUP, ONE TICKET: a job id the ledger holds is deferred running-here, and only its own ticket gives it back", async () => {
	const { b } = budgetWith();
	await b.ready;
	const first = b.enter("repeat");
	assert.deepEqual(b.gate({ id: "repeat", ticket: first, project: null, size: { memMiB: 20480, cpuCenti: 200 } }), { admitted: true });
	// The stalled scheduled job handed back while attempt 1 still runs: a second pickup of the same id.
	const second = b.enter("repeat");
	assert.notEqual(second, first);
	assert.deepEqual(b.gate({ id: "repeat", ticket: second, project: null, size: { memMiB: 20480, cpuCenti: 200 } }), { admitted: false, why: "running-here", rank: -1 });
	assert.equal(b.waiting().length, 0, "running-here makes no waiter: it holds nothing");
	assert.equal(b.release("repeat", { ticket: second }), false, "attempt 2 gives back nothing of attempt 1's hold");
	assert.equal(b.orphan("repeat", { name: "pi-job-repeat", ticket: second }), false, "nor orphans it");
	assert.equal(b.release("repeat"), false, "nor does a release with no ticket");
	assert.equal(b.snapshot().usedMemMiB, 20480, "attempt 1 still holds its room");
	b.leave("repeat");
	assert.equal(b.release("repeat", { ticket: first }), true, "attempt 1's own release gives it back");
	b.leave("repeat");
	// C3: an ORPHAN's id is deferred too, and its entry is never overwritten.
	const t = b.enter("o");
	b.gate({ id: "o", ticket: t, project: null, size: { memMiB: 8192, cpuCenti: 100 } });
	assert.equal(b.orphan("o", { name: "pi-job-o", ticket: t }), true);
	assert.equal(b.gate({ id: "o", ticket: b.enter("o"), project: null, size: { memMiB: 1024, cpuCenti: 25 } }).why, "running-here");
	assert.equal(b.entries().find((e) => e.id === "o").orphan.name, "pi-job-o", "the orphan entry is untouched");
});

test("a job being handled by two pickups at once is still handled after one of them leaves (verify does not mistake it for elsewhere)", async () => {
	const clock = { t: 0 };
	const { b } = budgetWith({ clock });
	await b.ready;
	b.gate({ id: "run", project: null, size: { memMiB: 36864, cpuCenti: 100 } });
	b.gate({ id: "w", project: null, size: { memMiB: 1024, cpuCenti: 25 }, getState: async () => "active" });
	b.enter("w");
	b.enter("w");
	b.leave("w");
	clock.t = HOLD_VERIFY_AFTER_MS;
	await b.verify();
	assert.deepEqual(b.waiting().map((x) => x.id), ["w"], "one pickup still handles it: active HERE, kept");
	b.leave("w");
	clock.t = 2 * HOLD_VERIFY_AFTER_MS;
	await b.verify();
	assert.deepEqual(b.waiting(), [], "no pickup handles it: active elsewhere, dropped");
});

test("the count dimension in the gate: the live limit is read per gate, and the oldest waiter's hold keeps a job slot", async () => {
	let limit = 2;
	const clock = { t: 0 };
	const logs = [];
	const b = makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, countLimit: () => limit, now: () => clock.t, log: (event, fields) => logs.push({ event, fields }) });
	await b.ready;
	const small = { memMiB: 1024, cpuCenti: 25 };
	assert.equal(b.gate({ id: "s1", project: null, size: small }).admitted, true);
	assert.equal(b.gate({ id: "s2", project: null, size: small }).admitted, true);
	clock.t = 1;
	assert.deepEqual(b.gate({ id: "big", project: null, size: { memMiB: 20480, cpuCenti: 200 } }), { admitted: false, why: "count", rank: 0 }, "the count binds, not the memory");
	b.release("s1");
	clock.t = 2;
	assert.equal(b.gate({ id: "s3", project: null, size: small }).admitted, false, "the freed slot is the head waiter's");
	assert.equal(b.gate({ id: "big", project: null, size: { memMiB: 20480, cpuCenti: 200 } }).admitted, true);
	limit = 4;
	assert.equal(b.gate({ id: "s3", project: null, size: small }).admitted, true, "a raised PI_CONCURRENCY applies at the next gate");
	limit = () => {};
	const throwing = makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, countLimit: () => {
		throw new Error("x");
	} });
	await throwing.ready;
	assert.equal(throwing.gate({ id: "a", project: null, size: small }).admitted, true, "a count that cannot be read is no count bound (the memory and CPU still are)");
});

test("SEEDED AT BOOT: the surviving job containers are orphans from their labels; unlisted, nothing is admitted", async () => {
	let answer = () => {
		throw new Error("daemon down");
	};
	let gone = false;
	const logs = [];
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:ml", memory: "24g", cpus: 6 }, { scope: "acme/web", concurrent: 2 }] }), "sl.json");
	const b = makeHostBudget({ countLimit: NO_COUNT, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 4096, cpuCenti: 200 }, scopedLimits: () => limits, survivors: async () => answer(), containerGone: async () => gone, log: (event, fields) => logs.push({ event, fields }) });
	await b.ready;
	assert.equal(b.snapshot().seeded, false);
	assert.deepEqual(b.gate({ id: "j", project: null, size: { memMiB: 1024, cpuCenti: 25 } }), { admitted: false, why: "unseeded", rank: -1 }, "fail closed");
	assert.equal(b.waiting().length, 0, "and no waiter");
	assert.equal(logs.filter((l) => l.event === "host_budget_seed_unread").length, 1);
	await b.tick();
	assert.equal(logs.filter((l) => l.event === "host_budget_seed_unread").length, 1, "said once per streak");
	answer = () => [
		{ name: "pi-job-a", venue: { backend: "local" }, memMiB: 8192, cpuCenti: 200 },
		{ name: "pi-job-old", venue: { backend: "podman" }, memMiB: null, cpuCenti: null },
		{ name: "pi-job-half", venue: { backend: "local" }, memMiB: 2048, cpuCenti: null },
	];
	await b.tick();
	assert.equal(b.snapshot().seeded, true);
	assert.ok(logs.some((l) => l.event === "host_budget_seed_read"));
	const entries = b.entries();
	assert.deepEqual(entries.map((e) => [e.id, e.memMiB, e.cpuCenti, e.orphan.name, e.orphan.venue.backend]), [
		["container:pi-job-a", 8192, 200, "pi-job-a", "local"],
		["container:pi-job-old", 24576, 600, "pi-job-old", "podman"],
		["container:pi-job-half", 24576, 600, "pi-job-half", "local"],
	], "labelled as labelled; unlabelled (or half labelled) at the largest size any project could have started it at");
	assert.equal(b.gate({ id: "j", project: null, size: { memMiB: 9216, cpuCenti: 100 } }).admitted, false, "8g + 24g + 24g seeded + 9g > 64g");
	b.forget("j");
	gone = true;
	await b.tick();
	assert.equal(b.entries().length, 0, "the sweep gives each back once the runtime says it is gone");
	assert.equal(b.gate({ id: "j", project: null, size: { memMiB: 9216, cpuCenti: 100 } }).admitted, true);
	// No lister wired: nothing to seed, admitted from the start.
	const plain = makeHostBudget({ countLimit: NO_COUNT, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 4096, cpuCenti: 200 } });
	await plain.ready;
	assert.equal(plain.snapshot().seeded, true);
	// A listing that is not an array is not a listing.
	const oddLogs = [];
	const odd = makeHostBudget({ countLimit: NO_COUNT, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 4096, cpuCenti: 200 }, survivors: async () => null, log: (event) => oddLogs.push(event) });
	await odd.ready;
	assert.equal(odd.snapshot().seeded, false);
	assert.deepEqual(oddLogs.filter((e) => e.startsWith("host_budget_seed")), ["host_budget_seed_unread"], "and said, as an unread listing is");
	assert.deepEqual(pessimisticSize([], { memMiB: 4096, cpuCenti: 200 }), { memMiB: 4096, cpuCenti: 200 });
	assert.deepEqual(pessimisticSize([{ scope: "project:x", memory: "2g", cpus: 8 }, { scope: "acme/web", memory: "99g" }], { memMiB: 4096, cpuCenti: 200 }), { memMiB: 4096, cpuCenti: 800 }, "only project rows size a job");
});

test("verify bounds every queue read: a read that never settles is the error branch, and the hold is dropped at 120 s", async () => {
	const clock = { t: 0 };
	const logs = [];
	const b = makeHostBudget({ countLimit: NO_COUNT, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "36g", PI_HOST_CPU_BUDGET: "8" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, now: () => clock.t, log: (event, fields) => logs.push({ event, fields }), stateReadBoundMs: 5 });
	await b.ready;
	b.gate({ id: "run", project: null, size: { memMiB: 36864, cpuCenti: 100 } });
	let reads = 0;
	b.gate({ id: "hung", project: null, size: { memMiB: 1024, cpuCenti: 25 }, getState: () => (reads++, new Promise(() => {})) });
	clock.t = HOLD_VERIFY_AFTER_MS;
	await b.verify();
	assert.equal(reads, 1, "it was asked");
	assert.equal(b.waiting().length, 1, "an unanswered read before 120 s keeps the hold");
	clock.t = HOLD_DROP_ON_ERROR_MS;
	await b.verify();
	assert.deepEqual(b.waiting(), [], "the verify RETURNED and dropped it");
	assert.deepEqual(logs.filter((l) => l.event === "host_budget_hold_dropped").map((l) => l.fields.because), ["unverifiable"]);
});

test("verify judges the 120 s drop at the clock AFTER the bounded read, since the read itself takes time", async () => {
	const clock = { t: 0 };
	const b = makeHostBudget({ countLimit: NO_COUNT, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "36g", PI_HOST_CPU_BUDGET: "8" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, now: () => clock.t, stateReadBoundMs: 5 });
	await b.ready;
	b.gate({ id: "run", project: null, size: { memMiB: 36864, cpuCenti: 100 } });
	// The read hangs until its bound, and the clock passes the drop line while it does.
	b.gate({ id: "slow", project: null, size: { memMiB: 1024, cpuCenti: 25 }, getState: () => ((clock.t = HOLD_DROP_ON_ERROR_MS), new Promise(() => {})) });
	clock.t = HOLD_DROP_ON_ERROR_MS - 1;
	await b.verify();
	assert.deepEqual(b.waiting(), [], "away 120 s by the time the read gave up: dropped now, not a tick later");
});

test("tick: one of each piece in flight, and the sweep never waits on a verify, a facts read or a boot listing", async () => {
	const clock = { t: 0 };
	let factsReads = 0;
	let releaseFacts;
	let goneAsks = 0;
	const b = makeHostBudget({ countLimit: NO_COUNT,
		settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "36g", PI_HOST_CPU_BUDGET: "8" }),
		jobDefault: { memMiB: 512, cpuCenti: 25 },
		now: () => clock.t,
		readFacts: () => (factsReads++, factsReads === 1 ? Promise.resolve({}) : new Promise((r) => (releaseFacts = r))),
		containerGone: async () => (goneAsks++, true),
		stateReadBoundMs: 200,
	});
	await b.ready;
	const t = b.enter("o");
	b.gate({ id: "o", ticket: t, project: null, size: { memMiB: 30000, cpuCenti: 100 } });
	b.orphan("o", { name: "pi-job-o", ticket: t });
	let stateReads = 0;
	b.gate({ id: "w", project: null, size: { memMiB: 8192, cpuCenti: 25 }, getState: () => (stateReads++, new Promise(() => {})) });
	clock.t = HOLD_VERIFY_AFTER_MS;
	const first = b.tick();
	const second = b.tick();
	for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
	assert.equal(stateReads, 1, "the second tick did not start a second verify while the first still waits");
	assert.equal(factsReads, 2, "nor a second facts read");
	assert.equal(goneAsks, 1, "the sweep ran beside the hung verify");
	assert.equal(b.entries().some((e) => e.id === "o"), false, "and gave the orphan's room back");
	releaseFacts({});
	void first;
	void second;
});

// ---------------------------------------------------------------------------------------------------------------------
// Properties, seeded and deterministic.

/** mulberry32: a small seeded PRNG, so every run of a property test walks the same sequences. */
function prng(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const SIZES = [
	{ memMiB: 512, cpuCenti: 25 },
	{ memMiB: 2048, cpuCenti: 100 },
	{ memMiB: 8192, cpuCenti: 200 },
	{ memMiB: 20480, cpuCenti: 400 },
	{ memMiB: 4096, cpuCenti: 50 },
];

test("PROPERTY: after any sequence of gate, release, orphan, sweep, suspend, forget and verify, the sum held never exceeds the budget in memory, CPU and count", async () => {
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:p0", memory: "2g", cpus: 1, minJobs: 2, hostShare: 60 }, { scope: "project:p1", memory: "8g", cpus: 2, minJobs: 1 }] }), "sl.json");
	for (let seed = 1; seed <= 60; seed++) {
		const rand = prng(seed);
		const clock = { t: 0 };
		let goneAnswer = false;
		// The count dimension: from 1 to 6 jobs, or none, per seed.
		const count = seed % 7 === 0 ? null : 1 + (seed % 6);
		const { b } = budgetWith({ clock, limits, gone: async () => goneAnswer, count });
		await b.ready;
		const budget = b.current();
		let next = 0;
		const ids = [];
		for (let step = 0; step < 400; step++) {
			clock.t += Math.floor(rand() * 5000);
			const roll = rand();
			const pick = () => ids[Math.floor(rand() * ids.length)];
			if (roll < 0.45) {
				const id = rand() < 0.3 && ids.length > 0 ? pick() : `j${next++}`;
				if (!ids.includes(id)) ids.push(id);
				const project = ["p0", "p1", "p2", null][Math.floor(rand() * 4)];
				b.gate({ id, project, size: SIZES[Math.floor(rand() * SIZES.length)], getState: async () => ["delayed", "completed", "active"][Math.floor(rand() * 3)], limits });
			} else if (roll < 0.7) {
				b.release(pick());
			} else if (roll < 0.78) {
				b.orphan(pick(), { name: "pi-job-x", venue: null });
			} else if (roll < 0.84) {
				goneAnswer = rand() < 0.5;
				await b.sweep();
			} else if (roll < 0.9) {
				b.suspend(pick());
			} else if (roll < 0.95) {
				b.forget(pick());
			} else {
				await b.verify();
			}
			const used = b.entries().reduce((s, e) => ({ memMiB: s.memMiB + e.memMiB, cpuCenti: s.cpuCenti + e.cpuCenti }), { memMiB: 0, cpuCenti: 0 });
			assert.ok(used.memMiB <= budget.memMiB && used.cpuCenti <= budget.cpuCenti, `seed ${seed} step ${step}: ${JSON.stringify(used)} over ${JSON.stringify(budget)}`);
			assert.ok(count === null || b.entries().length <= count, `seed ${seed} step ${step}: ${b.entries().length} jobs over a count of ${count}`);
			// The project with hostShare 60 never holds more than 60% of either dimension.
			const p0 = b.entries().filter((e) => e.project === "p0").reduce((s, e) => ({ memMiB: s.memMiB + e.memMiB, cpuCenti: s.cpuCenti + e.cpuCenti }), { memMiB: 0, cpuCenti: 0 });
			assert.ok(p0.memMiB * 100 <= 60 * budget.memMiB && p0.cpuCenti * 100 <= 60 * budget.cpuCenti, `seed ${seed} step ${step}: p0 over its share`);
		}
	}
});

test("PROPERTY: release is idempotent: a second release of any id changes nothing, whatever came before", async () => {
	for (let seed = 1; seed <= 30; seed++) {
		const rand = prng(1000 + seed);
		const { b } = budgetWith();
		await b.ready;
		const ids = [];
		for (let i = 0; i < 60; i++) {
			const id = `j${i}`;
			ids.push(id);
			b.gate({ id, project: null, size: SIZES[Math.floor(rand() * SIZES.length)] });
			if (rand() < 0.4) b.release(ids[Math.floor(rand() * ids.length)]);
		}
		for (const id of ids) {
			b.release(id);
			const before = JSON.stringify(b.entries());
			assert.equal(b.release(id), false, `seed ${seed}: ${id}`);
			assert.equal(JSON.stringify(b.entries()), before);
		}
	}
});

test("PROPERTY: the head waiter is admitted within as many releases as there were jobs running when it became the head, with and without a count", async () => {
	// No minJobs, so the head is the tier 2 hold, the oldest waiter. Each step either a fresh job asks (asking FIRST,
	// the adversarial order) or one running job ends and every waiter asks again, oldest first. Seeds above 60 add the
	// count dimension, 2 to 4 jobs: the head's hold keeps a count slot as well, so the bound is unchanged.
	for (let seed = 1; seed <= 120; seed++) {
		const rand = prng(5000 + seed);
		const clock = { t: 0 };
		const { b } = budgetWith({ clock, count: seed > 60 ? 2 + (seed % 3) : null });
		await b.ready;
		let next = 0;
		const running = new Set();
		let head = null;
		let headBound = 0;
		let releasesSince = 0;
		for (let step = 0; step < 500; step++) {
			clock.t += 1000;
			if (rand() < 0.55 || running.size === 0) {
				const id = `j${next++}`;
				if (b.gate({ id, project: null, size: SIZES[Math.floor(rand() * SIZES.length)] }).admitted) running.add(id);
			} else {
				const done = [...running][Math.floor(rand() * running.size)];
				running.delete(done);
				b.release(done);
				if (head !== null) releasesSince++;
				for (const waiter of b.waiting().sort((x, y) => x.firstAt - y.firstAt)) {
					if (b.gate({ id: waiter.id, project: null, size: waiter }).admitted) running.add(waiter.id);
				}
			}
			const oldest = b.waiting().sort((x, y) => x.firstAt - y.firstAt || (x.id < y.id ? -1 : 1))[0]?.id ?? null;
			if (head !== null && !b.waiting().some((x) => x.id === head)) {
				assert.ok(releasesSince <= headBound, `seed ${seed}: the head waited ${releasesSince} releases, bound ${headBound}`);
				head = null;
			}
			if (head === null && oldest !== null) {
				head = oldest;
				headBound = running.size;
				releasesSince = 0;
			}
			if (head !== null) assert.ok(releasesSince <= headBound, `seed ${seed} step ${step}: head ${head} waited ${releasesSince} releases, bound ${headBound}`);
		}
	}
});

// ---------------------------------------------------------------------------------------------------------------------
// The three worked scenarios: heavy 20g/4, medium 8g/2 (minJobs 1), light 2g/1, flooding a 32g/8 budget.

const HEAVY = { memMiB: 20480, cpuCenti: 400 };
const MEDIUM = { memMiB: 8192, cpuCenti: 200 };
const LIGHT = { memMiB: 2048, cpuCenti: 100 };
const DURATION = 8; // ticks every job runs

/**
 * A tick-driven host: each tick, the jobs whose time is up release; then a fresh LIGHT job asks for every free CPU (the
 * flood, asking FIRST, which is the order that starves a big job when nothing holds room); then every waiter asks
 * again, oldest first. `admitFn` decides: the real budget, or a control without holds.
 */
async function floodScenario({ withHolds = true, arrivals = {}, ticks = 80 }) {
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:heavy", memory: "20g", cpus: 4 }, { scope: "project:medium", memory: "8g", cpus: 2, minJobs: 1 }, { scope: "project:light", memory: "2g", cpus: 1 }] }), "sl.json");
	const clock = { t: 0 };
	const { b } = budgetWith({ clock, limits, settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "32g", PI_HOST_CPU_BUDGET: "8" }) });
	await b.ready;
	const ends = new Map();
	const started = {};
	const asked = {};
	let next = 0;
	let maxUsed = { memMiB: 0, cpuCenti: 0 };
	const ask = (id, project, size, t) => {
		const ok = withHolds ? b.gate({ id, project, size, limits }).admitted : admit({ budget: b.current(), ledger: b.entries(), holds: [], ask: { id, project, ...size } }).ok && b.gate({ id, project, size, limits: [] }).admitted;
		if (!withHolds && !ok) b.forget(id);
		if (ok) {
			ends.set(id, t + DURATION);
			started[id] ??= t;
		}
		return ok;
	};
	const waiting = new Map();
	for (let t = 0; t < ticks; t++) {
		clock.t = t * 1000;
		for (const [id, end] of [...ends]) {
			if (end <= t) {
				ends.delete(id);
				b.release(id);
			}
		}
		// The flood: fresh light jobs while any CPU looks free, each asking once.
		for (let i = 0; i < 8; i++) {
			const id = `light-${next++}`;
			if (!ask(id, "light", LIGHT, t)) {
				b.forget(id);
				break;
			}
		}
		for (const [id, a] of Object.entries(arrivals)) {
			if (a.at === t) {
				asked[id] = t;
				waiting.set(id, a);
			}
		}
		for (const [id, a] of [...waiting]) if (ask(id, a.project, a.size, t)) waiting.delete(id);
		const used = b.entries().reduce((s, e) => ({ memMiB: s.memMiB + e.memMiB, cpuCenti: s.cpuCenti + e.cpuCenti }), { memMiB: 0, cpuCenti: 0 });
		assert.ok(used.memMiB <= 32768 && used.cpuCenti <= 800, `tick ${t}: over budget ${JSON.stringify(used)}`);
		maxUsed = { memMiB: Math.max(maxUsed.memMiB, used.memMiB), cpuCenti: Math.max(maxUsed.cpuCenti, used.cpuCenti) };
	}
	return { started, asked, maxUsed };
}

test("SCENARIO: a heavy job (20g, 4) waiting while light jobs flood starts within one job duration", async () => {
	const { started, asked, maxUsed } = await floodScenario({ arrivals: { heavy: { at: 10, project: "heavy", size: HEAVY } } });
	assert.ok(Number.isInteger(started.heavy), "it started");
	assert.ok(started.heavy - asked.heavy <= DURATION, `waited ${started.heavy - asked.heavy} ticks, one job runs ${DURATION}`);
	assert.equal(maxUsed.cpuCenti, 800, "the flood really filled the host");
	// THE CONTROL, so this scenario is not vacuous: without holds, the flood takes every freed CPU first and the heavy
	// job never starts in the same 80 ticks.
	const control = await floodScenario({ withHolds: false, arrivals: { heavy: { at: 10, project: "heavy", size: HEAVY } } });
	assert.equal(control.started.heavy, undefined, "without a hold the heavy job starves");
});

test("SCENARIO: a medium job (8g, 2, minJobs 1) behind an older waiting heavy job starts first, and both start within their bound", async () => {
	const { started, asked } = await floodScenario({ arrivals: { heavy: { at: 10, project: "heavy", size: HEAVY }, medium: { at: 12, project: "medium", size: MEDIUM } } });
	// The medium project runs none of its minimum, so its waiter is a tier 1 hold and ranks above the heavy (tier 2).
	assert.ok(started.medium <= started.heavy, `medium at ${started.medium}, heavy at ${started.heavy}`);
	assert.ok(started.medium - asked.medium <= DURATION, `medium waited ${started.medium - asked.medium}`);
	assert.ok(started.heavy - asked.heavy <= 2 * DURATION, `heavy waited ${started.heavy - asked.heavy}: one duration for the medium's room, one for its own`);
});

test("SCENARIO: light jobs alone flood without starving one another, and the budget's ceiling is the CPU of 8 lights", async () => {
	const { maxUsed } = await floodScenario({ ticks: 40 });
	assert.deepEqual(maxUsed, { memMiB: 8 * 2048, cpuCenti: 800 });
});

test("the cadences: a never-fits deferral outlasts a host beat and the budget's own re-check, and every re-check differs from the others", () => {
	assert.ok(NEVER_FITS_RECHECK_MS > HOST_BEAT_MS && NEVER_FITS_RECHECK_MS > BUDGET_RECHECK_MS);
	assert.ok(HOLD_STATE_READ_BOUND_MS < HOLD_DROP_ON_ERROR_MS, "a bounded read leaves the 120 s drop reachable");
	assert.ok(HOLD_VERIFY_AFTER_MS > BUDGET_RECHECK_MS, "a waiter that is still asking is never verified");
});

test("issue #596, phase 2: onRefresh gets every refreshed budget and its facts, unawaited, and a hook that throws or rejects breaks nothing", async () => {
	const seen = [];
	const facts = { memTotalMiB: 16384, hostCpus: 4, reserveVenues: [{ venue: "podman", facts: { rootless: true } }] };
	let release;
	const slow = new Promise((r) => (release = r));
	const budget = makeHostBudget({ countLimit: NO_COUNT, settings: AUTO, jobDefault: DEFAULT, readFacts: async () => facts, onRefresh: (b, f) => {
		seen.push([b, f]);
		return slow;
	} });
	// Resolves while the hook's promise is still pending: the refresh never waits for the reserve.
	await budget.ready;
	assert.deepEqual(seen, [[{ memMiB: 14746, cpuCenti: 300 }, facts]]);
	seen[0][0].cpuCenti = 1;
	assert.equal(budget.current().cpuCenti, 300, "the hook gets a copy, never the live budget");
	release();
	for (const onRefresh of [() => {
		throw new Error("sync");
	}, () => Promise.reject(new Error("async"))]) {
		const b = makeHostBudget({ countLimit: NO_COUNT, settings: AUTO, jobDefault: DEFAULT, readFacts: async () => facts, onRefresh });
		assert.deepEqual(await b.ready, { memMiB: 14746, cpuCenti: 300 });
		assert.deepEqual(await b.refresh(), { memMiB: 14746, cpuCenti: 300 });
	}
});

test("countLimit is REQUIRED: a wiring that forgets it is refused at construction, never run without a count bound", () => {
	assert.throws(() => makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: DEFAULT }), /countLimit is required/);
	assert.throws(() => makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: DEFAULT, countLimit: 3 }), /countLimit is required/, "a number is not the live reader");
});

test("SEEDED PER VENUE: an unread venue stops only its own jobs, the default venue stands for a job that names none", async () => {
	let podman = () => {
		throw new Error("podman: command not answering");
	};
	const logs = [];
	const b = makeHostBudget({
		settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }),
		jobDefault: { memMiB: 512, cpuCenti: 25 },
		countLimit: NO_COUNT,
		survivors: { local: async () => [], podman: async () => podman() },
		defaultVenue: "local",
		log: (event, fields) => logs.push({ event, fields }),
	});
	await b.ready;
	const size = { memMiB: 1024, cpuCenti: 25 };
	assert.deepEqual(b.gate({ id: "p", size, venue: "podman" }), { admitted: false, why: "unseeded", rank: -1 }, "podman's own job waits");
	assert.deepEqual(b.gate({ id: "l", size, venue: "local" }), { admitted: true }, "a docker job runs beside an unread podman");
	assert.deepEqual(b.gate({ id: "d", size }), { admitted: true }, "a job naming no venue is the default venue's");
	assert.deepEqual(b.snapshot().unseeded, ["podman"]);
	assert.equal(b.snapshot().seeded, false);
	assert.deepEqual(logs.filter((l) => l.event === "host_budget_seed_unread").map((l) => l.fields.venue), ["podman"], "named, once");
	await b.tick();
	assert.equal(logs.filter((l) => l.event === "host_budget_seed_unread").length, 1, "once per streak");
	podman = () => [{ name: "pi-job-old", venue: { backend: "podman" }, memMiB: 2048, cpuCenti: 50 }];
	await b.tick();
	assert.deepEqual(b.snapshot().unseeded, []);
	assert.equal(b.snapshot().seeded, true);
	assert.deepEqual(logs.find((l) => l.event === "host_budget_seed_read").fields, { venue: "podman", seeded: 1 });
	assert.deepEqual(b.gate({ id: "p", size, venue: "podman" }), { admitted: true });
	assert.equal(b.entries().find((e) => e.id === "container:pi-job-old").memMiB, 2048);
	// Without a default venue a job that names none cannot be placed, so ANY unread venue stops it.
	const blind = makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, countLimit: NO_COUNT, survivors: { local: async () => [], podman: async () => podman() } });
	podman = () => {
		throw new Error("x");
	};
	await blind.ready;
	assert.equal(blind.gate({ id: "n", size }).why, "unseeded");
	assert.equal(blind.gate({ id: "m", size, venue: "local" }).admitted, true);
	// A whole-host function still stops every venue while it is unread.
	const whole = makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, countLimit: NO_COUNT, survivors: async () => podman(), defaultVenue: "local" });
	await whole.ready;
	assert.equal(whole.gate({ id: "w", size, venue: "local" }).why, "unseeded");
	assert.deepEqual(whole.snapshot().unseeded, ["*"]);
	// A direct `seed` and the tick's share ONE read in flight: a venue is never listed (and seeded) twice at once.
	let calls = 0;
	let answer;
	const once = makeHostBudget({ settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }), jobDefault: { memMiB: 512, cpuCenti: 25 }, countLimit: NO_COUNT, survivors: { local: () => (calls++, calls === 1 ? Promise.reject(new Error("x")) : new Promise((r) => (answer = r))) }, defaultVenue: "local" });
	await once.ready;
	const ticked = once.tick();
	const direct = once.seed();
	await new Promise((r) => setImmediate(r));
	answer([]);
	assert.deepEqual(await Promise.all([ticked, direct]), [undefined, true]);
	assert.equal(calls, 2, "the boot read, then ONE re-read for both callers");
});

test("A SURVIVOR'S NAME IS TAKEN: the job whose container a seeded survivor carries waits running-here, and the sweep never asks about a live job's name", async () => {
	const asked = [];
	let gone = false;
	let podman = () => {
		throw new Error("down");
	};
	const b = makeHostBudget({
		settings: settingsOf({ PI_HOST_MEMORY_BUDGET: "64g", PI_HOST_CPU_BUDGET: "16" }),
		jobDefault: { memMiB: 512, cpuCenti: 25 },
		countLimit: NO_COUNT,
		survivors: { local: async () => [{ name: "pi-job-X", venue: { backend: "local" }, memMiB: 1024, cpuCenti: 50 }], podman: async () => podman() },
		defaultVenue: "local",
		containerGone: async (name) => (asked.push(name), gone),
	});
	await b.ready;
	const size = { memMiB: 512, cpuCenti: 25 };
	assert.deepEqual(b.gate({ id: "X", ticket: b.enter("X"), size, name: "pi-job-X" }), { admitted: false, why: "running-here", rank: -1 }, "its old container still holds the name");
	assert.equal(b.waiting().length, 0, "and no waiter");
	assert.deepEqual(b.gate({ id: "Y", ticket: b.enter("Y"), size, name: "pi-job-Y" }), { admitted: true }, "another name is admitted");
	gone = true;
	await b.sweep();
	assert.deepEqual(asked, ["pi-job-X"]);
	const tx = b.enter("X");
	assert.deepEqual(b.gate({ id: "X", ticket: tx, size, name: "pi-job-X" }), { admitted: true }, "once the survivor is gone, the job runs");
	// A podman listing read only now names a container the live local job X also carries: the sweep must not ask about
	// it (asking removes a container not yet started, which may be the live job's own).
	podman = () => [{ name: "pi-job-X", venue: { backend: "podman" }, memMiB: 1024, cpuCenti: 50 }];
	await b.seed();
	asked.length = 0;
	await b.sweep();
	assert.deepEqual(asked, [], "a name a live entry carries is never asked about");
	assert.ok(b.entries().some((e) => e.id === "container:pi-job-X"), "and its room stays held");
	assert.equal(b.release("X", { ticket: tx }), true);
	await b.sweep();
	assert.deepEqual(asked, ["pi-job-X"], "asked once the live job is gone");
	assert.equal(b.entries().length, 1, "Y alone");
	// An orphan whose name is not known is not "a live job's name" just because a live entry has none either.
	const ta = b.enter("A");
	b.gate({ id: "A", ticket: ta, size });
	const tn = b.enter("N");
	b.gate({ id: "N", ticket: tn, size });
	b.orphan("N", { name: null, ticket: tn });
	asked.length = 0;
	await b.sweep();
	assert.deepEqual(asked, [null], "asked (the runtime's answer decides), not skipped forever");
});

test("an unlabelled survivor's guessed size is CAPPED at the budget", async () => {
	assert.deepEqual(pessimisticSize([{ scope: "project:giant", memory: "128g", cpus: 64 }], { memMiB: 4096, cpuCenti: 200 }, { memMiB: 65536, cpuCenti: 1600 }), { memMiB: 65536, cpuCenti: 1600 });
	assert.deepEqual(pessimisticSize([{ scope: "project:giant", memory: "128g", cpus: 64 }], { memMiB: 4096, cpuCenti: 200 }, { memMiB: Infinity, cpuCenti: null }), { memMiB: 131072, cpuCenti: 6400 }, "an off or unknown budget caps nothing");
	assert.deepEqual(pessimisticSize([{ scope: "project:a", memory: "8g", cpus: 2 }], { memMiB: 4096, cpuCenti: 200 }, { memMiB: 65536, cpuCenti: 1600 }), { memMiB: 8192, cpuCenti: 200 }, "below the budget, unchanged");
	// Seeded after the first refresh, so the cap is the budget in force, also with an auto budget read from facts.
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:giant", memory: "128g", cpus: 64 }] }), "sl.json");
	// The facts answer AFTER the listing would (a timer against a microtask), so a seed that did not wait for the first
	// refresh would size the survivor against no budget at all.
	const b = makeHostBudget({ settings: settingsOf({}), jobDefault: DEFAULT, readFacts: () => new Promise((resolve) => setTimeout(() => resolve({ memTotalMiB: 32768, hostCpus: 8 }), 5)), scopedLimits: () => limits, countLimit: NO_COUNT, survivors: { local: async () => [{ name: "pi-job-old", memMiB: null, cpuCenti: null }] }, defaultVenue: "local" });
	await b.ready;
	const budget = b.current();
	assert.deepEqual(b.entries().map((e) => [e.memMiB, e.cpuCenti]), [[budget.memMiB, budget.cpuCenti]], "the whole budget, never more");
	assert.ok(b.snapshot().usedMemMiB <= budget.memMiB);
});

test("a guessed survivor seeded BEFORE the first refresh is capped by that refresh, and re-capped by every later one", async () => {
	const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:giant", memory: "128g", cpus: 64 }] }), "sl.json");
	let facts = { memTotalMiB: 32768, hostCpus: 8 };
	let release;
	const first = new Promise((resolve) => (release = resolve));
	let reads = 0;
	const readFacts = () => (++reads === 1 ? first.then(() => facts) : facts);
	const b = makeHostBudget({ settings: settingsOf({}), jobDefault: DEFAULT, readFacts, scopedLimits: () => limits, countLimit: NO_COUNT, survivors: { local: async () => [{ name: "pi-job-old", memMiB: null, cpuCenti: null }, { name: "pi-job-new", memMiB: 1024, cpuCenti: 50 }] }, defaultVenue: "local" });
	// The tick lists while the boot refresh still waits on the facts: no budget yet, so the guess is uncapped.
	assert.equal(await b.seed(), true);
	assert.deepEqual(b.entries().map((e) => [e.memMiB, e.cpuCenti]), [[131072, 6400], [1024, 50]]);
	release();
	const budget = await b.ready;
	assert.ok(Number.isSafeInteger(budget.memMiB) && Number.isSafeInteger(budget.cpuCenti));
	assert.deepEqual(b.entries().map((e) => [e.memMiB, e.cpuCenti]), [[budget.memMiB, budget.cpuCenti], [1024, 50]], "capped at the budget, the labelled one untouched");
	assert.equal(b.snapshot().usedMemMiB, budget.memMiB + 1024);
	// A smaller host, then a larger one: the cap follows the budget in force, never past the guess.
	facts = { memTotalMiB: 16384, hostCpus: 4 };
	const smaller = await b.refresh();
	assert.deepEqual(b.entries()[0].memMiB, smaller.memMiB);
	assert.deepEqual(b.entries()[0].cpuCenti, smaller.cpuCenti);
	facts = { memTotalMiB: 262144, hostCpus: 128 };
	await b.refresh();
	assert.deepEqual(b.entries().map((e) => [e.memMiB, e.cpuCenti]), [[131072, 6400], [1024, 50]], "back to the guess itself");
	// Seeded AFTER a refresh (capped at once), the entry still keeps the guess itself, so a larger budget uncaps it.
	facts = { memTotalMiB: 32768, hostCpus: 8 };
	const later = makeHostBudget({ settings: settingsOf({}), jobDefault: DEFAULT, readFacts: () => facts, scopedLimits: () => limits, countLimit: NO_COUNT, survivors: { local: async () => [{ name: "pi-job-old", memMiB: null, cpuCenti: null }] }, defaultVenue: "local" });
	const capped = await later.ready;
	assert.deepEqual(later.entries().map((e) => [e.memMiB, e.cpuCenti]), [[capped.memMiB, capped.cpuCenti]]);
	facts = { memTotalMiB: 262144, hostCpus: 128 };
	await later.refresh();
	assert.deepEqual(later.entries().map((e) => [e.memMiB, e.cpuCenti]), [[131072, 6400]]);
});

test("budget explanations select memory then CPU then count without changing share precedence (#748)", () => {
	const ask = { id: "ask", project: "shop", memMiB: 2, cpuCenti: 2 };
	const base = { ledger: [], holds: [], ask };
	assert.deepEqual(admit({ ...base, budget: { memMiB: 1, cpuCenti: 1, count: 0 } }), { ok: false, why: "memory" });
	assert.deepEqual(admit({ ...base, budget: { memMiB: 2, cpuCenti: 1, count: 0 } }), { ok: false, why: "cpu" });
	assert.deepEqual(admit({ ...base, budget: { memMiB: 2, cpuCenti: 2, count: 0 } }), { ok: false, why: "count" });
	assert.deepEqual(admit({ ...base, budget: { memMiB: 2, cpuCenti: 2, count: 0 }, shareOf: () => 50 }), { ok: false, why: "share" });
});

test("issue #1104: a killed client's orphan is asked with force, given back once the runtime has answered and removed it, and its retry waits running-here meanwhile", async () => {
	const asked = [];
	let answer = null;
	const { b, logs } = budgetWith({ gone: async (name, venue, ...rest) => (asked.push([name, ...rest]), answer) });
	await b.ready;
	const size = { memMiB: 512, cpuCenti: 25 };
	const t1 = b.enter("j");
	assert.deepEqual(b.gate({ id: "j", ticket: t1, size, name: "pi-job-j" }), { admitted: true });
	b.leave("j");
	assert.equal(b.orphan("j", { name: "pi-job-j", venue: { backend: "local" }, ticket: t1, killedClient: true }), true);
	assert.deepEqual(logs.find((l) => l.event === "host_budget_orphan").fields, { jobId: "j", memMiB: 512, cpuCenti: 25, killedClient: true });
	// The retry: the same id and the same container name, deferred and holding nothing while the old container may start.
	const retry = () => b.gate({ id: "j", ticket: b.enter("j"), size, name: "pi-job-j" });
	assert.deepEqual(retry(), { admitted: false, why: "running-here", rank: -1 });
	assert.equal(b.waiting().length, 0, "no waiter: it holds no room of its own");
	await b.sweep();
	assert.deepEqual(asked, [["pi-job-j", { force: true }]], "asked to remove it whatever its state");
	assert.equal(b.entries().length, 1, "an unanswered runtime keeps the hold");
	assert.deepEqual(retry(), { admitted: false, why: "running-here", rank: -1 });
	answer = true;
	await b.sweep();
	assert.equal(b.entries().length, 0, "removed, then given back");
	assert.ok(logs.some((l) => l.event === "host_budget_orphan_released"));
	assert.deepEqual(retry(), { admitted: true }, "and only then does the retry start");
	// An ordinary orphan is asked as before, with no option.
	asked.length = 0;
	answer = null;
	const t2 = b.enter("o");
	b.gate({ id: "o", ticket: t2, size, name: "pi-job-o" });
	b.orphan("o", { name: "pi-job-o", venue: null, ticket: t2 });
	await b.sweep();
	assert.deepEqual(asked, [["pi-job-o"]]);
	assert.equal(Object.hasOwn(logs.findLast((l) => l.event === "host_budget_orphan").fields, "killedClient"), false);
});

test("issue #1104: the sweep never asks to remove a killed client's container while a live entry carries its name", async () => {
	const asked = [];
	const { b } = budgetWith({ gone: async (name, venue, ...rest) => (asked.push([name, ...rest]), true) });
	await b.ready;
	const size = { memMiB: 512, cpuCenti: 25 };
	// Two pickups carrying one name (the gate refuses a name only once an orphan carries it), then the first one's client
	// is killed: its orphan now shares a name with a live entry, whose container the runtime's answer would be.
	const ta = b.enter("a");
	assert.deepEqual(b.gate({ id: "a", ticket: ta, size, name: "pi-job-n" }), { admitted: true });
	const tl = b.enter("live");
	assert.deepEqual(b.gate({ id: "live", ticket: tl, size, name: "pi-job-n" }), { admitted: true });
	b.orphan("a", { name: "pi-job-n", venue: null, ticket: ta, killedClient: true });
	await b.sweep();
	assert.deepEqual(asked, [], "never asked, so never removed: it may be the live job's container");
	assert.equal(b.entries().length, 2, "and the orphan's room stays held");
	assert.equal(b.release("live", { ticket: tl }), true);
	await b.sweep();
	assert.deepEqual(asked, [["pi-job-n", { force: true }]], "asked once the live entry is gone");
	assert.equal(b.entries().length, 0);
});

test("issue #1136: residentReservationsOf sums the sizes of the residents assigned to the worker that count, and budgetLessReservations takes them off a budget by refresh's rule", async () => {
	const { budgetLessReservations, residentReservationsOf } = await import("../src/host-budget.mjs");
	const entries = { triage: { worker: "mini2", memMiB: 1024, cpuCenti: 50 }, labeler: { worker: "mini2", memMiB: 512, cpuCenti: 25 }, other: { worker: "mini3", memMiB: 4096, cpuCenti: 200 } };
	assert.deepEqual(residentReservationsOf({ entries, workerName: "mini2" }), { memMiB: 1536, cpuCenti: 75, count: 2, names: ["triage", "labeler"] });
	assert.deepEqual(residentReservationsOf({ entries, workerName: "mini2", counts: (name) => name !== "labeler" }), { memMiB: 1024, cpuCenti: 50, count: 1, names: ["triage"] });
	assert.deepEqual(residentReservationsOf({ entries: null, workerName: "mini2" }), { memMiB: 0, cpuCenti: 0, count: 0, names: [] });
	assert.deepEqual(budgetLessReservations({ memMiB: 8192, cpuCenti: 400 }, { memMiB: 1024, cpuCenti: 50 }), { memMiB: 7168, cpuCenti: 350 });
	assert.deepEqual(budgetLessReservations({ memMiB: null, cpuCenti: Infinity }, { memMiB: 1024, cpuCenti: 50 }), { memMiB: null, cpuCenti: Infinity }, "unknown stays unknown, off stays off");
	assert.deepEqual(budgetLessReservations({ memMiB: 512, cpuCenti: 25 }, { memMiB: 1024, cpuCenti: 50 }), { memMiB: 0, cpuCenti: 0 }, "never below 0");
});

test("misfitOf: the dimension that does not fit and its limit, from the same judgement as neverFits (#1338)", () => {
	const budget = { memMiB: 16384, cpuCenti: 400 };
	// Larger than the budget: memory before CPU, as admission judges them, and the budget itself as the limit.
	assert.deepEqual(misfitOf({ memMiB: 20480, cpuCenti: 800 }, budget), { fitBy: "host", fit: "memory", fitLimit: 16384 });
	assert.deepEqual(misfitOf({ memMiB: 8192, cpuCenti: 500 }, budget), { fitBy: "host", fit: "cpu", fitLimit: 400 });
	// Within the budget, past its project's share: the share's part of it, rounded down.
	assert.deepEqual(misfitOf({ memMiB: 12288, cpuCenti: 200 }, budget, 50), { fitBy: "share", fit: "memory", fitLimit: 8192 });
	assert.deepEqual(misfitOf({ memMiB: 4096, cpuCenti: 300 }, budget, 33), { fitBy: "share", fit: "cpu", fitLimit: 132 });
	// A size that fits, an off budget and an unknown one: nothing to say, exactly where neverFits refuses nothing.
	assert.equal(misfitOf({ memMiB: 8192, cpuCenti: 200 }, budget, 50), null);
	assert.equal(misfitOf({ memMiB: 1e6, cpuCenti: 1e4 }, { memMiB: Infinity, cpuCenti: Infinity }), null);
	assert.equal(misfitOf({ memMiB: 1e6, cpuCenti: 1e4 }, { memMiB: null, cpuCenti: null }), null);
	for (const [size, share] of [[{ memMiB: 20480, cpuCenti: 100 }, null], [{ memMiB: 100, cpuCenti: 900 }, null], [{ memMiB: 9000, cpuCenti: 100 }, 50], [{ memMiB: 100, cpuCenti: 300 }, 50]]) {
		assert.equal(misfitOf(size, budget, share)?.fitBy ?? null, neverFits(size, budget, share), JSON.stringify(size));
	}
});

// Issue #1567 (DES-QUESTION-PAUSE): a sandbox that waits paused keeps its memory here, and nothing else.
test("issue #1567: a paused job keeps its memory, gives back its CPU and its place in the count, and takes all three again only through the gate", async () => {
	const { b } = budgetWith({ count: 1, facts: { memTotalMiB: 4096, hostCpus: 3 } });
	await b.ready;
	const size = { memMiB: 2048, cpuCenti: 200 };
	const ticket = {};
	assert.deepEqual(b.gate({ id: "waits", size, ticket }), { admitted: true });
	assert.equal(b.gate({ id: "next", size }).why, "cpu");
	assert.equal(b.pause("waits", { ticket: {} }), false, "another attempt's ticket pauses nothing");
	assert.equal(b.sleep("waits", { ticket }), false, "only what waits can sleep");
	assert.equal(b.pause("waits", { ticket }), true);
	assert.deepEqual([b.snapshot().usedMemMiB, b.snapshot().usedCpuCenti, b.snapshot().running, b.snapshot().paused], [2048, 0, 0, 1]);
	assert.deepEqual(b.gate({ id: "next", size }), { admitted: true });
	assert.deepEqual(b.wake({ id: "waits", ticket, dueAt: 1, size }).admitted, false, "two sandboxes and one slot");
	assert.deepEqual([b.snapshot().usedMemMiB, b.snapshot().paused], [4096, 1], "refused, it still holds what it held");
	assert.equal(b.wake({ id: "waits", ticket: {}, dueAt: 1, size }).admitted, false);
	b.release("next");
	assert.equal(b.wake({ id: "waits", ticket, dueAt: 1, size }).admitted, true);
	assert.deepEqual([b.snapshot().running, b.snapshot().paused, b.snapshot().usedCpuCenti], [1, undefined, 200]);
	assert.equal(b.wake({ id: "waits", ticket, dueAt: 1, size }).admitted, false, "one that runs is not woken again");
});

test("issue #1617: a sleeping job that wakes stands by when it was due too, before one that has waited here for longer", async () => {
	const { b, clock } = budgetWith({ count: null, facts: { memTotalMiB: 4096, hostCpus: 9 } });
	await b.ready;
	const size = { memMiB: 3072, cpuCenti: 100 };
	clock.t = 1_000;
	b.gate({ id: "run", size });
	assert.equal(b.gate({ id: "waits", size, dueAt: 500 }).rank, 0);
	clock.t = 2_000;
	const woken = b.wake({ id: "sleeper", size, dueAt: 400 });
	assert.deepEqual([woken.admitted, woken.rank], [false, 0]);
	assert.equal(b.gate({ id: "waits", size, dueAt: 500 }).rank, -1);
});

test("issue #1567: a job refused for memory that waiting sandboxes hold asks for as much as it lacks, once it would help, and stands behind the ones that came first", async () => {
	const wanted = [];
	const { b, clock } = budgetWith({ count: null, facts: { memTotalMiB: 4096, hostCpus: 9 }, memoryWanted: (x) => wanted.push(x.memMiB) });
	await b.ready;
	const ticket = {};
	b.gate({ id: "waits", size: { memMiB: 3072, cpuCenti: 100 }, ticket });
	assert.equal(b.gate({ id: "next", size: { memMiB: 2048, cpuCenti: 100 } }).why, "memory");
	assert.deepEqual(wanted, [], "a running job is asked for nothing");
	b.pause("waits", { ticket });
	b.gate({ id: "next", size: { memMiB: 2048, cpuCenti: 100 } });
	assert.deepEqual(wanted, [1024]);
	assert.equal(b.sleep("waits", { ticket }), true);
	assert.equal(b.snapshot().usedMemMiB, 0);
	assert.equal(b.gate({ id: "next", size: { memMiB: 2048, cpuCenti: 100 } }).admitted, true);
	clock.t += 1000;
	assert.equal(b.gate({ id: "later", size: { memMiB: 2048, cpuCenti: 100 } }).admitted, true);
	assert.equal(b.wake({ id: "waits", dueAt: 1, size: { memMiB: 3072, cpuCenti: 100 } }).admitted, false);
	b.release("later");
	assert.equal(b.gate({ id: "newer", size: { memMiB: 1024, cpuCenti: 100 } }).admitted, false, "the room that comes free is the sleeper's, which came first");
	b.release("next");
	assert.equal(b.wake({ id: "waits", dueAt: 1, size: { memMiB: 3072, cpuCenti: 100 } }).admitted, true);
	const hopeless = [];
	const full = budgetWith({ count: null, facts: { memTotalMiB: 4096, hostCpus: 9 }, memoryWanted: (x) => hopeless.push(x) }).b;
	await full.ready;
	full.gate({ id: "small", size: { memMiB: 512, cpuCenti: 100 }, ticket });
	full.pause("small", { ticket });
	full.gate({ id: "runs", size: { memMiB: 3072, cpuCenti: 100 } });
	full.gate({ id: "next", size: { memMiB: 2048, cpuCenti: 100 } });
	assert.deepEqual(hopeless, [], "a sandbox loses its place for no job that would wait all the same");
});

test("issue #1567: a job its project's share stops asks that project's waiting sandboxes, and no other's, for what its share lacks", async () => {
	const asked = async (projects, lacks = 1024) => {
		const wanted = [];
		const { b } = budgetWith({ count: null, facts: { memTotalMiB: 4096, hostCpus: 9 }, memoryWanted: (x) => wanted.push(x), limits: [{ scope: "project:a", hostShare: 50 }] });
		await b.ready;
		const size = { memMiB: 1024, cpuCenti: 100 };
		for (const [i, project] of projects.entries()) {
			const ticket = {};
			assert.equal(b.gate({ id: `waits-${i}`, project, size, ticket }).admitted, true);
			b.pause(`waits-${i}`, { ticket });
		}
		b.gate({ id: "runs", project: "a", size });
		const got = b.gate({ id: "next", project: "a", size: { memMiB: lacks, cpuCenti: 100 } });
		return [got.why ?? "admitted", wanted];
	};
	assert.deepEqual(await asked(["a"]), ["share", [{ memMiB: 1024, project: "a" }]], "the machine has room, and the share does not");
	assert.deepEqual(await asked(["b"]), ["admitted", []], "another project's sandbox is no part of it");
	assert.deepEqual(await asked(["a", "b"], 1536), ["share", []], "nor counted as if it could help");
});

test("issue #1567: an answered sandbox in line is in the count of what stands before a job once: its memory is there already", async () => {
	const wanted = [];
	const { b } = budgetWith({ count: 1, facts: { memTotalMiB: 4096, hostCpus: 9 }, memoryWanted: (x) => wanted.push(x) });
	await b.ready;
	const ticket = {};
	b.gate({ id: "waits", size: { memMiB: 2048, cpuCenti: 100 }, ticket });
	b.pause("waits", { ticket });
	b.gate({ id: "runs", size: { memMiB: 1024, cpuCenti: 100 } });
	assert.equal(b.wake({ id: "waits", ticket, dueAt: 1, size: { memMiB: 2048, cpuCenti: 100 } }).why, "count");
	assert.equal(b.gate({ id: "next", size: { memMiB: 1024, cpuCenti: 100 } }).why, "count", "there is memory for it");
	assert.deepEqual(wanted, [], "so nothing is put to sleep for it");
	assert.equal(b.snapshot().heldMemMiB ?? 0, 0, "and a page counts its memory once");
});

test("issue #1567: a paused container nobody could end counts whole", async () => {
	const { b } = budgetWith({ count: 1 });
	await b.ready;
	const ticket = {};
	b.gate({ id: "waits", size: { memMiB: 512, cpuCenti: 100 }, ticket });
	b.pause("waits", { ticket });
	b.orphan("waits", { name: "pi-job-waits", ticket });
	assert.deepEqual([b.snapshot().running, b.snapshot().usedCpuCenti], [1, 100]);
	assert.equal(b.wake({ id: "waits", ticket, dueAt: 1, size: { memMiB: 512, cpuCenti: 100 } }).admitted, false);
});
