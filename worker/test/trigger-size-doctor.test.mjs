import assert from "node:assert/strict";
import { test } from "node:test";
import { doctorHostBudget, fleetBudgetChecks, hostBudgetChecks, sizeSuggestionChecks } from "../src/doctor.mjs";
import { parseProjects } from "../src/projects.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";
import { projectFlows, projectsOfTrigger, sizedTriggers } from "../src/trigger-projects.mjs";
import { largestProjectSize, noTriggersFileSizeChecks, triggerFleetSizeChecks, triggerSizeFacts } from "../src/trigger-size-doctor.mjs";
import { entriesAsWritten, parseTriggers } from "../src/triggers.mjs";

// Issue #1610: what doctor says of the triggers that set a job size of their own. The clock is injected (`nowMs`).

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const MIN = 60_000;
const MIB = 1024 * 1024;
const limitsOf = (rows) => parseScopedLimits(JSON.stringify({ version: 3, limits: rows }), "sl.json");
const labels = (checks) => checks.map((c) => `${c.ok ? "ok" : c.warn ? "warn" : "FAIL"}: ${c.label}${c.ok ? "" : ` -> ${c.fix}`}`);
const PROJECTS = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web", "/srv/shop"] }, { id: "api", members: ["github:acme/api", "gitlab:acme/api"] }, { id: "azur", members: ["azure:Fabrikam/widgets"] }] }), "p.json");
const label = (flow, run = {}, on = {}) => ({ on: { type: "label", any: [`pi:${flow}`], ...on }, run: { kind: "github", flow, ...run } });
const cron = (id, folder, run = {}) => ({ on: { type: "cron", id, pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: id, task: "t", ...run } });
const cronForge = (id, repository, run = {}) => ({ on: { type: "cron", id, pattern: "0 3 * * *" }, run: { kind: "github", repository, flow: id, task: "t", ...run } });
const load = (entries) => entriesAsWritten(parseTriggers(JSON.stringify({ version: 24, triggers: entries }), "/t.json"));
const WATCH = { on: { type: "watch", id: "errors" }, run: { kind: "local", folder: "/srv/shop", flow: "nightly" } };

test("a trigger may run for its folder's or its repository's project, and a webhook trigger for every project on its forge", () => {
	const of = (entry) => projectsOfTrigger(entry, PROJECTS);
	assert.deepEqual(of(label("build")), ["shop", "api"]);
	assert.deepEqual(of({ on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "x" } }), ["api"]);
	assert.deepEqual(of(label("x", { kind: "forgejo" })), []);
	assert.deepEqual([of(cron("n", "/srv/shop/")), of(cron("n", "/srv/other"))], [["shop"], []]);
	assert.deepEqual([of(cronForge("n", "acme/api")), of(cronForge("n", "acme/none"))], [["api"], []]);
	assert.deepEqual([of(label("x", { kind: "azure", repository: "widgets" })), of(label("x", { kind: "azure", repository: "other" }))], [["azur"], []]);
	for (const none of [null, {}, { on: {}, run: {} }, { run: { kind: "local" } }]) assert.deepEqual(of(none), []);
	assert.deepEqual(projectsOfTrigger(label("build"), []), []);
});

test("the sized triggers and a project's flows come off the entries as written, off and spent ones marked", () => {
	const entries = [label("build", { memory: "10240m" }), { ...label("review", { cpus: 1 }), off: true }, label("deploy"), cron("nightly", "/srv/shop", { memory: "1g" }), WATCH];
	assert.deepEqual(sizedTriggers(entries, PROJECTS).map(({ entry, ...t }) => t), [
		{ index: 0, size: { memory: "10g" }, idle: false, projects: ["shop", "api"] },
		{ index: 1, size: { cpus: 1 }, idle: true, projects: ["shop", "api"] },
		{ index: 3, size: { memory: "1g" }, idle: false, projects: ["shop"] },
	]);
	assert.deepEqual(projectFlows(entries, PROJECTS, "shop"), [
		{ flow: "build", triggers: [{ index: 0, memory: "10g", projects: ["shop", "api"] }] },
		{ flow: "deploy", triggers: [{ index: 2, projects: ["shop", "api"] }] },
		{ flow: "nightly", triggers: [{ index: 3, memory: "1g", projects: ["shop"] }, { index: 4, watch: true, projects: ["shop"] }] },
	]);
	const spent = { on: { type: "issue", action: ["closed"], number: 1, once: true, disarmed: { at: "2026-12-10T10:00:00.000Z" } }, run: { kind: "github", flow: "x", memory: "1g" } };
	assert.deepEqual([projectFlows([spent], PROJECTS, "shop"), sizedTriggers([spent], PROJECTS)[0].idle], [[], true]);
});

const LIMITS = limitsOf([{ scope: "project:shop", memory: "4g", cpus: 2, hostShare: 50, minJobs: 2 }, { scope: "project:api", memory: "8g", cpus: 4 }]);
const factsOf = (entries, rows = undefined, limits = LIMITS) => triggerSizeFacts({ entries, rows: rows ?? load(entries).map((t, i) => ({ label: `trigger #${i + 1}`, served: true, own: null })), projects: PROJECTS, limits, env: {} });
const VIEW = doctorHostBudget({ PI_HOST_MEMORY_BUDGET: "32g", PI_HOST_CPU_BUDGET: "8" }, {});
const sizeLines = (checks) => labels(checks).filter((l) => /trigger #|minJobs/.test(l));

test("each trigger is listed with the size its jobs get, and one that can never fit the budget or a project's share of it is a warning", () => {
	const facts = factsOf([label("build", { memory: "20g" }), label("huge", { memory: "40g", cpus: 1 }), label("small", { cpus: 1 }), { ...label("old", { memory: "40g" }), off: true }]);
	const lines = sizeLines(hostBudgetChecks(VIEW, { limits: LIMITS, env: { PI_WORKER_NAME: "mini1" }, triggerSizes: facts }));
	assert.deepEqual(lines, [
		"ok: trigger #1 sets its own job size: memory 20g, with its project's CPUs (its jobs run at 20g, 2 CPUs for shop; 20g, 4 CPUs for api)",
		"warn: trigger #1: its job size (20g, 2 CPUs) is larger than the hostShare of this host's budget that shop (50%) may use, so a job of it on this host's own queue is refused before anything is spent (job-size-exceeds-share), and one on the shared queue waits for a host it fits on -> lower run.memory or run.cpus on that trigger, or raise the project's hostShare in scoped-limits.json",
		"ok: trigger #2 sets its own job size: memory 40g and 1 CPU (its jobs run at 40g, 1 CPU for shop and api)",
		"warn: trigger #2: its job size (40g, 1 CPU) is larger than this host's budget, so a job of it on this host's own queue is refused before anything is spent (job-size-exceeds-host), and one on the shared queue waits for a host it fits on -> lower run.memory or run.cpus on that trigger, or raise this host's budget",
		"ok: trigger #3 sets its own job size: 1 CPU, with its project's memory (its jobs run at 4g, 1 CPU for shop; 8g, 1 CPU for api)",
		"ok: trigger #4 sets its own job size: memory 40g, with its project's CPUs (its jobs run at 40g, 2 CPUs for shop; 40g, 4 CPUs for api), and is off or spent, so only its jobs still in line take it",
	]);
	const alone = sizeLines(hostBudgetChecks(VIEW, { limits: LIMITS, triggerSizes: facts.slice(1, 2) }));
	assert.match(alone[1], /so every such job is refused before anything is spent \(job-size-exceeds-host\) ->/);
	// Another host's trigger is listed and never judged; a budget that is off or unknown refuses nothing.
	assert.deepEqual(sizeLines(hostBudgetChecks(VIEW, { limits: LIMITS, triggerSizes: factsOf([label("huge", { memory: "40g" })], [{ label: "trigger #1", served: false, own: "big" }]) })).map((l) => l.slice(0, 4)), ["ok: "]);
	const off = doctorHostBudget({ PI_HOST_MEMORY_BUDGET: "off", PI_HOST_CPU_BUDGET: "off" }, {});
	assert.equal(sizeLines(hostBudgetChecks(off, { limits: LIMITS, triggerSizes: facts })).some((l) => l.startsWith("warn")), false);
	assert.deepEqual(hostBudgetChecks(VIEW, { limits: LIMITS }), hostBudgetChecks(VIEW, { limits: LIMITS, triggerSizes: factsOf([label("build")]) }), "a file that sets no size changes no line");
});

test("a project's minimum is held against the largest size its jobs can have", () => {
	assert.deepEqual(sizeLines(hostBudgetChecks(VIEW, { limits: LIMITS })), [], "2 x 4g is inside half of 32g");
	const facts = factsOf([label("build", { memory: "10g" }), { ...label("off", { memory: "15g" }), off: true }]);
	assert.deepEqual(largestProjectSize("shop", { memMiB: 4096, cpuCenti: 200 }, facts, VIEW), { size: { memMiB: 10240, cpuCenti: 200 }, by: ["trigger #1"] });
	assert.deepEqual(largestProjectSize("shop", { memMiB: 4096, cpuCenti: 200 }, factsOf([label("build", { memory: "17g" })]), VIEW).by, [], "above its share it never starts, so no room is kept for it");
	assert.deepEqual(largestProjectSize("shop", { memMiB: 4096, cpuCenti: 200 }, factsOf([label("tiny", { memory: "1g" })]), VIEW), { size: { memMiB: 4096, cpuCenti: 200 }, by: [] }, "a smaller one is never the most");
	const lines = sizeLines(hostBudgetChecks(VIEW, { limits: LIMITS, triggerSizes: facts }));
	assert.equal(lines[0], "warn: project shop: minJobs 2 of the largest size its jobs can have (10g, 2 CPUs, with trigger #1) is more than its hostShare (50%) of this host's budget, so this host can never keep room for all of them at once -> lower project:shop's minJobs or size, or raise its hostShare or this host's budget");
	const all = limitsOf([{ scope: "project:shop", memory: "4g", cpus: 2, minJobs: 4 }]);
	const together = labels(hostBudgetChecks(VIEW, { limits: all, triggerSizes: factsOf([label("build", { memory: "10g" })], undefined, all) }));
	assert.match(together.at(-1), /^warn: the projects' minJobs together \(40g, 8 CPUs\) are more than this host's budget/);
	const fleet = [{ name: "mini1", budgetMemMiB: "32768", budgetCpuCenti: "800" }, { name: "mini2", budgetMemMiB: "32768", budgetCpuCenti: "800" }];
	const pinned = factsOf([label("build", { memory: "10g" })], [{ label: "trigger #1", served: false, own: "mini2" }], all);
	assert.deepEqual(labels(fleetBudgetChecks(fleet, { limits: all, triggerSizes: pinned })).filter((l) => l.includes("minJobs")).map((l) => l.slice(0, 16)), ["warn: Host mini2"], "a trigger another host runs counts on that host alone");
});

test("a trigger whose size fits no live host is a warning, judged on its own host where it has one, and nothing is guessed of a host not known here", () => {
	const rows = [{ name: "mini1", budgetMemMiB: "16384", budgetCpuCenti: "800" }, { name: "big", budgetMemMiB: "65536", budgetCpuCenti: "1600" }];
	const said = (entries, rowFacts) => labels(fleetBudgetChecks(rows, { limits: LIMITS, triggerSizes: factsOf(entries, rowFacts) })).filter((l) => l.includes("trigger #"));
	assert.deepEqual(said([label("build", { memory: "20g" })]), [], "big holds it for both projects");
	assert.deepEqual(said([label("build", { memory: "40g" })]), ["warn: trigger #1 (40g, 2 CPUs, for shop) fits on no live host (its budget, or the project's hostShare of it), so its jobs on the shared queue wait (they are never refused for it) until a host it fits on is live -> if a host it fits on is restarting, wait for it; else lower run.memory or run.cpus on that trigger, or raise a host's budget or the project's hostShare"], "above shop's half of big, inside api's whole");
	const own = (host) => [{ label: "trigger #1", served: host === "mini1", own: host }];
	assert.match(said([label("build", { memory: "20g" })], own("mini1"))[0], /^warn: trigger #1 \(20g, 2 CPUs and 20g, 4 CPUs, for shop and api\) does not fit the budget of mini1, the host its jobs run on, or a project's share of it, so they are refused before anything is spent -> lower run\.memory/);
	assert.deepEqual(said([label("build", { memory: "20g" })], own("big")), []);
	assert.deepEqual(said([label("build", { memory: "99g" })], own(undefined)), []);
	assert.deepEqual(said([{ ...label("build", { memory: "99g" }), off: true }]), []);
	assert.deepEqual(triggerFleetSizeChecks(factsOf([label("build", { memory: "99g" })]), []), [], "no host publishes a budget");
});

test("a fleet worker with projects and no triggers file says it applies no trigger's size; any other says nothing", () => {
	const said = (over) => noTriggersFileSizeChecks({ workerName: "mini2", triggersFile: false, projects: PROJECTS, ...over });
	assert.equal(said({}).length, 1);
	assert.deepEqual([said({})[0].warn, /applies no trigger's own job size/.test(said({})[0].label)], [true, true]);
	for (const over of [{ workerName: "" }, { workerName: undefined }, { triggersFile: true }, { projects: [] }]) assert.deepEqual(said(over), [], JSON.stringify(over));
});

// ── Suggestions per flow, as doctor says them ─────────────────────────────────────────────────────────────────────────

const rec = (i, { project = "shop", flow = "build", memMiB = 4096, cpuCenti = 200, source = "project", peakMiB = 1000, reason = null } = {}) => ({ jobId: `${project}-${flow}-${i}`, project, flow, reason, startedAt: new Date(NOW - (i + 11) * MIN).toISOString(), endedAt: new Date(NOW - (i + 1) * MIN).toISOString(), resources: { memPeak: peakMiB * MIB, cpuUsec: 60_000_000 * 10 }, size: { memMiB, cpuCenti, source } });
const many = (n, over) => Array.from({ length: n }, (_, i) => rec(i, over));
const ROOMY = { memMiB: 65536, cpuCenti: 3200 };
const suggest = (entries, records, projects = [PROJECTS[0]]) => labels(sizeSuggestionChecks({ projects, limits: limitsOf([{ scope: "project:shop", memory: "4g", cpus: 2 }]), env: {}, budget: ROOMY, records, entries, nowMs: NOW }));

test("one flow per project and no trigger sizes: doctor's suggestion is word for word what it was", () => {
	for (const over of [{ peakMiB: 3500 }, { peakMiB: 500 }, { reason: "oom-killed", peakMiB: 4096 }]) {
		const records = many(12, over);
		assert.deepEqual(suggest([label("build"), label("unused")], records), suggest([], records));
	}
});

test("a flow with its trigger's own size has its own line and its own call, and its runs leave the project's", () => {
	const entries = [label("build", { memory: "10g" }), cron("review", "/srv/shop", { memory: "6g" })];
	const lines = suggest(entries, [...many(12, { flow: "plan", peakMiB: 3500 }), ...many(12, { flow: "review", memMiB: 6144, source: "trigger", peakMiB: 1500 })]);
	assert.equal(lines.length, 3);
	assert.match(lines[0], /^ok: project shop: size 4g, 2 CPUs fits its runs \(memory: p95 peak 3500m, largest 3500m, over 12 runs/);
	assert.match(lines[1], /^ok: project shop, flow build: size 10g, 2 CPUs: not enough runs to suggest a size yet \(0 of the 10 runs/);
	assert.match(lines[2], /^ok: project shop, flow review: size 6g, 2 CPUs; its runs in the last 30 days suggest memory 2g \(oversized: .*\); apply it in the admin panel with dispatch_trigger_edit \{"index":1,"memory":"2g"\}/);
	const oom = suggest(entries, [rec(0, { flow: "review", memMiB: 6144, source: "trigger", peakMiB: 6144, reason: "oom-killed" })]);
	assert.match(oom[2], /^warn: project shop, flow review: .*suggest memory 9g .* -> apply it in the admin panel with dispatch_trigger_edit \{"index":1,"memory":"9g"\}/);
});

test("where one call cannot set a flow's size, the line says in words what to set", () => {
	const records = many(12, { flow: "build", memMiB: 6144, source: "trigger", peakMiB: 1500 });
	const two = suggest([cron("a", "/srv/shop", { flow: "build", memory: "6g" }), cron("b", "/srv/shop", { flow: "build", memory: "6g" })], records);
	assert.match(two[1], /; trigger #1 and trigger #2 run it, so set memory 2g on each$/);
	assert.doesNotMatch(two[1], /dispatch_/);
	const shared = suggest([label("build", { memory: "6g" })], [...records, rec(0, { project: "api", flow: "build", memMiB: 6144, source: "trigger", peakMiB: 6000 })], PROJECTS);
	assert.match(shared[1], /; set memory 2g on trigger #1, which ran it for api too: read what that project's runs of it suggest first, since one size serves them all$/);
	assert.doesNotMatch(shared[1], /dispatch_/);
	// The loader refuses a size on a watch rule, so no line sends anyone there.
	const watched = { ...WATCH, run: { ...WATCH.run, flow: "build" } };
	const own = many(12, { flow: "build", memMiB: 4096, source: "project", peakMiB: 500 });
	const alone = suggest([watched, cron("plan", "/srv/shop")], [...own, ...many(12, { flow: "plan", peakMiB: 3500 })]).find((line) => line.includes("flow build"));
	assert.match(alone, /; trigger #1 is a watch rule, whose jobs take the project's size, so none can be set for this flow alone$/);
	assert.doesNotMatch(alone, /dispatch_/);
	const beside = suggest([cron("a", "/srv/shop", { flow: "build", memory: "6g" }), watched], records).find((line) => line.includes("flow build"));
	assert.match(beside, /; set memory 2g on trigger #1; the jobs of trigger #2, a watch rule, keep the project's size$/);
	assert.doesNotMatch(beside, /dispatch_/);
});
