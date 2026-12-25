import assert from "node:assert/strict";
import { readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hostBudgetSettings, makeHostBudget } from "../src/host-budget.mjs";
import { JOB_DATA_FIELD_VERSIONS } from "../src/job-data-version.mjs";
import { DEFAULT_JOB_SIZE } from "../src/job-size.mjs";
import { buildLocalEventJob } from "../src/local-event.mjs";
import { localRunData } from "../src/local-job.mjs";
import { parseProjects } from "../src/projects.mjs";
import { planSandboxPreparation } from "../src/sandbox-prepare.mjs";
import { cronForgeRunData, loadSchedules } from "../src/schedules.mjs";
import { makeInFlight, parseScopedLimits } from "../src/scoped-limits.mjs";
import { triggerSizeOf } from "../src/trigger-size.mjs";
import { LOCK_EXEMPT_FIELDS, makeFindTriggerSize, TRIGGER_SIZE_SKIPPED_REASONS } from "../src/triggers-file.mjs";
import { parseTriggers, parseTriggersDocument, TRIGGER_RUN_FIELD_VERSIONS, TRIGGERS_FILE_VERSION, triggerSizeNearMiss, triggersFileVersionFor } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1610: a trigger can carry its own job size. The worker reads it at pickup from its own live triggers file, field
// by field over the project's, and never from the job. index.mjs imports bullmq, so the pickup tests skip below the node
// floor and hard-fail where CI requires the worker tests.
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`trigger size pickup tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const doc = (triggers, version = TRIGGERS_FILE_VERSION, extra = {}) => JSON.stringify({ version, ...extra, triggers });
const load = (entry, version) => parseTriggers(doc([entry], version), "/triggers.json")[0];
const LABEL = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build" } };
const CRON = { on: { type: "cron", id: "bench", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/bench", flow: "bench", task: "run the bench" } };
const CRON_FORGE = { on: { type: "cron", id: "nightly", pattern: "0 2 * * *" }, run: { kind: "github", repository: "acme/web", flow: "deploy", task: "deploy main" } };
const LOCAL_EVENT = { on: { type: "issue", action: ["closed"], forge: "github", id: "sync" }, run: { kind: "local", folder: "/srv/app", command: "sync", worker: "mini1" } };
const WATCH = { on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/w", flow: "triage", task: "Investigate", maxCostUsd: "0.40" } };
const SOURCES = { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } };
const sized = (entry, size) => ({ ...entry, run: { ...entry.run, ...size } });

// ── The field ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("run.memory and run.cpus load on every kind that starts a container job, either alone, and need triggers file version 24", () => {
	assert.deepEqual([TRIGGER_RUN_FIELD_VERSIONS.memory, TRIGGER_RUN_FIELD_VERSIONS.cpus], [24, 24]);
	const entries = [LABEL, CRON, CRON_FORGE, LOCAL_EVENT, sized(CRON, { flow: undefined, task: undefined, command: "make bench" }), { on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "x" } }, { on: { type: "pull_request", action: ["opened"] }, run: { kind: "forgejo", flow: "x" } }, { on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "x" } }, { on: { type: "label", any: ["x"] }, run: { kind: "azure", flow: "x", repository: "repo" } }].map((e) => JSON.parse(JSON.stringify(e)));
	for (const entry of entries) {
		for (const size of [{ memory: "6g" }, { cpus: 1.5 }, { memory: "512m", cpus: "0.25" }]) {
			const said = `${entry.on.type} ${entry.run.kind} ${JSON.stringify(size)}`;
			assert.doesNotThrow(() => load(sized(entry, size)), said);
			assert.equal(triggersFileVersionFor({ triggers: [sized(entry, size)] }), 24, said);
			assert.throws(() => load(sized(entry, size), 23), /run\.(memory|cpus) needs triggers file version 24, and the file declares 23/, said);
			assert.throws(() => parseTriggersDocument(doc([sized(entry, size)]), "/t.json", { supported: 23 }), (error) => error.newer === true, `${said}: a release before it calls the file newer`);
		}
	}
	assert.equal(triggersFileVersionFor({ triggers: [LABEL] }), 1, "a file without either keeps its version");
});

test("a size takes the forms and bounds of a project's row, and has one stored spelling", () => {
	assert.deepEqual(triggerSizeOf({ memory: "6144m", cpus: "2.0" }), { memory: "6g", cpus: 2 });
	assert.deepEqual(triggerSizeOf({ memory: "1536m" }), { memory: "1536m" });
	assert.deepEqual(triggerSizeOf({ cpus: 0.5 }), { cpus: 0.5 });
	for (const none of [{}, null, undefined, { flow: "x" }]) assert.equal(triggerSizeOf(none), null);
	const limits = (row) => parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", ...row }] }), "sl.json")[0];
	for (const good of [{ memory: "6144m" }, { memory: "512m" }, { cpus: "1.25" }, { cpus: 256 }]) {
		const row = limits(good);
		assert.deepEqual(triggerSizeOf(good), { ...(row.memory !== null ? { memory: row.memory } : {}), ...(row.cpus !== null ? { cpus: row.cpus } : {}) }, "spelled as the project's row stores it");
	}
	for (const bad of [{ memory: "6" }, { memory: "6gb" }, { memory: 6144 }, { memory: "511m" }, { memory: "99999g" }, { memory: "" }, { memory: null }, { cpus: 0 }, { cpus: 0.1 }, { cpus: 0.125 }, { cpus: 257 }, { cpus: "two" }, { cpus: null }, { cpus: [2] }]) {
		const field = Object.keys(bad)[0];
		const rule = { memory: /trigger row 1 \(index 0\): run\.memory: a memory size/, cpus: /trigger row 1 \(index 0\): run\.cpus: a CPU size/ }[field];
		assert.throws(() => load(sized(LABEL, bad)), rule, JSON.stringify(bad));
		// A row reads null as "not set"; a trigger has a simpler way to say that, so null is refused here.
		if (bad[field] !== null) assert.throws(() => limits(bad), undefined, `${JSON.stringify(bad)}: refused on a row too`);
	}
});

test("a watch rule takes neither, and says where its jobs' size comes from", () => {
	assert.doesNotThrow(() => parseTriggers(doc([WATCH], 24, SOURCES), "/t.json"), "the rule itself loads");
	assert.throws(() => parseTriggers(doc([sized(WATCH, { memory: "6g", cpus: 2 })], 24, SOURCES), "/t.json"), /trigger row 1 \(index 0\): run\.memory and run\.cpus are not available on a watch rule: a job it starts runs at its project's size/);
});

test("a near miss is refused by name rather than dropped, on run and on on", () => {
	for (const [key, meant] of [["mem", "run.memory"], ["Memory", "run.memory"], ["memory_limit", "run.memory"], ["memoryMb", "run.memory"], ["PI_JOB_MEMORY", "run.memory"], ["cpu", "run.cpus"], ["CPUs", "run.cpus"], ["cores", "run.cpus"], ["size", "run.memory and run.cpus"], ["jobSize", "run.memory and run.cpus"]]) {
		assert.throws(() => load(sized(LABEL, { [key]: "6g" })), (error) => error.message.includes(`run.${key} is not a field -- did you mean ${meant}?`), key);
		assert.throws(() => load({ on: { ...LABEL.on, [key]: "6g" }, run: LABEL.run }), (error) => error.message.includes(`on.${key} is not a field`), `on.${key}`);
	}
	for (const key of ["memory", "cpus"]) assert.throws(() => load({ on: { ...LABEL.on, [key]: "6g" }, run: LABEL.run }), new RegExp(`on\\.${key} is not a field -- did you mean run\\.${key}\\?`));
	assert.throws(() => load(sized(LABEL, { "m\u0435mory": "6g" })), /is not a field: a key outside plain ASCII/, "a Cyrillic e");
	for (const key of ["memory", "cpus", "flow", "resume", "maxTurns", "model"]) assert.equal(triggerSizeNearMiss(key), null, key);
});

// ── Never on a job ────────────────────────────────────────────────────────────────────────────────────────────────────

test("no loader output, schedule or job builder carries a size, and no job data field is one", () => {
	const size = { memory: "6g", cpus: 2 };
	for (const entry of [LABEL, CRON, CRON_FORGE, LOCAL_EVENT]) {
		const run = load(sized(entry, size)).run;
		assert.deepEqual([run.memory, run.cpus], [undefined, undefined], `${entry.on.type}: judged, never handed on`);
	}
	const text = doc([sized(CRON, size), sized(CRON_FORGE, size)]);
	for (const { data } of loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => text, existsSync: () => true })) assert.doesNotMatch(JSON.stringify(data), /memory|cpus/);
	// Handed the raw block, the builders still copy only what they name.
	assert.doesNotMatch(JSON.stringify(localRunData(sized(CRON, size).run)), /memory|cpus/);
	assert.doesNotMatch(JSON.stringify(cronForgeRunData(sized(CRON_FORGE, size).run)), /memory|cpus/);
	assert.deepEqual([JOB_DATA_FIELD_VERSIONS.memory, JOB_DATA_FIELD_VERSIONS.cpus, JOB_DATA_FIELD_VERSIONS.size], [undefined, undefined, undefined]);
});

// ── The live lookup ───────────────────────────────────────────────────────────────────────────────────────────────────

const labelJob = (more = {}) => ({ kind: "github", repo: "acme/web", target: { number: 1 }, flow: "build", trigger: { deliveryId: "d-1", sender: { id: 1 }, matched: { index: 0, type: "label", label: "pi:build" } }, ...more });
/** A triggers file on disk whose every write moves its mtime, so the reader's cache never hides an edit. */
function file() {
	const path = join(tempDir("pd-trigger-size-"), "triggers.json");
	let at = 1_700_000_000;
	return { path, write: (text) => { writeFileSync(path, text); utimesSync(path, ++at, at); }, remove: () => rmSync(path) };
}

test("the size comes from the trigger that queued the job, for each way a job is one", () => {
	const f = file();
	const event = load(LOCAL_EVENT);
	f.write(doc([sized(LABEL, { memory: "6144m" }), sized(CRON, { cpus: 1 }), sized(CRON_FORGE, { memory: "2g", cpus: "0.50" }), sized(LOCAL_EVENT, { memory: "1g" })]));
	const find = makeFindTriggerSize({ triggersPath: f.path });
	assert.deepEqual(find(labelJob()), { memory: "6g" });
	assert.deepEqual(find({ kind: "local", folder: "/srv/bench", flow: "bench", task: "run the bench", trigger: { id: "bench" } }), { cpus: 1 }, "a cron's tick, and one a person fired");
	assert.deepEqual(find({ kind: "github", repo: "acme/web", cron: true, flow: "deploy", task: "deploy main", trigger: { id: "nightly" } }), { memory: "2g", cpus: 0.5 });
	assert.deepEqual(find(buildLocalEventJob(event, "b".repeat(32))), { memory: "1g" });
	assert.deepEqual(find(labelJob({ recoveryOf: "j-0" })), { memory: "6g" }, "a recovery is the run it recovers");
	// A trigger that is off or spent still queued the jobs it queued.
	f.write(doc([{ ...sized(LABEL, { memory: "7g" }), off: true }]));
	assert.deepEqual(find(labelJob()), { memory: "7g" });
});

test("a copy of a run and a job no trigger queued ask nothing, and say nothing", () => {
	const f = file();
	f.write(doc([sized(LABEL, { memory: "6g" })]));
	const find = makeFindTriggerSize({ triggersPath: f.path });
	assert.deepEqual(LOCK_EXEMPT_FIELDS, ["parentJobId", "chainDepth", "fork", "watch"]);
	for (const key of LOCK_EXEMPT_FIELDS) assert.deepEqual(find(labelJob({ [key]: 1 })), {}, key);
	for (const job of [undefined, null, {}, { kind: "local", folder: "/srv/x", flow: "y", task: "z" }, { kind: "github", repo: "acme/web", flow: "build", trigger: { deliveryId: "x" } }]) assert.deepEqual(find(job), {});
	f.write(doc([LABEL]));
	assert.deepEqual(find(labelJob()), {}, "a trigger that sets none is asked, and answers");
});

test("an edit is the size at the next read; a broken file keeps the last good size; one never read well, a missing file and a changed trigger each say why", () => {
	const f = file();
	const logs = [];
	const log = (event, fields) => logs.push({ event, fields });
	assert.deepEqual(TRIGGER_SIZE_SKIPPED_REASONS, ["triggers-unreadable", "triggers-missing", "trigger-changed", "approval-unread"]);
	const fresh = () => makeFindTriggerSize({ triggersPath: f.path, log });
	assert.deepEqual(fresh()(labelJob()), { skipped: "triggers-missing" });
	assert.deepEqual(makeFindTriggerSize({})(labelJob()), { skipped: "triggers-missing" }, "no path at all");
	f.write("{ not json");
	assert.deepEqual(fresh()(labelJob()), { skipped: "triggers-unreadable" });
	assert.deepEqual(logs.splice(0), [{ event: "trigger_size_last_good", fields: { why: "invalid", kept: false } }]);
	const find = fresh();
	f.write(doc([sized(LABEL, { memory: "6g" })]));
	assert.deepEqual(find(labelJob()), { memory: "6g" });
	f.write(doc([sized(LABEL, { memory: "8g" })]));
	assert.deepEqual(find(labelJob()), { memory: "8g" });
	f.write(doc([sized(LABEL, { memory: "8gb" })]));
	for (let i = 0; i < 3; i++) assert.deepEqual(find(labelJob()), { memory: "8g" }, "the last version that validated");
	assert.deepEqual(logs, [{ event: "trigger_size_last_good", fields: { why: "invalid", kept: true } }], "said once");
	f.write(doc([{ on: LABEL.on, run: { ...LABEL.run, flow: "other", memory: "9g" } }]));
	assert.deepEqual(find(labelJob()), { skipped: "trigger-changed" }, "another trigger's size is never borrowed");
	f.write(doc([]));
	assert.deepEqual(find(labelJob()), { skipped: "trigger-changed" });
	f.remove();
	assert.deepEqual(find(labelJob()), { skipped: "triggers-missing" });
});

test("a decision on a parked approval takes the size of the run that asked, not of the comment that brought it", async () => {
	const f = file();
	const COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "review", memory: "2g" } };
	f.write(doc([sized(LABEL, { memory: "10g" }), COMMENT]));
	const reply = labelJob({ flow: "review", approvalRequestId: "r-1", trigger: { deliveryId: "d-2", sender: { id: 1 }, matched: { index: 1, type: "comment", phrase: "@pi" } } });
	const asks = [];
	const find = (answer) => makeFindTriggerSize({ triggersPath: f.path, readApproval: async (id) => { asks.push(id); return typeof answer === "function" ? answer() : answer; } });
	assert.deepEqual(find(null)({ ...reply, approvalRequestId: undefined }), { memory: "2g" }, "the same comment as a request of its own, with nothing read");
	assert.deepEqual(asks, []);
	assert.deepEqual(await find({ ok: true, request: { resumeJob: labelJob() } })(reply), { memory: "10g" });
	assert.deepEqual(asks, ["r-1"]);
	assert.deepEqual(await find({ ok: true, request: { resumeJob: labelJob({ parentJobId: "j-0" }) } })(reply), {}, "a chained job that asked keeps its project's size");
	for (const unread of [null, { ok: false }, { ok: true, request: null }, { error: "store-unavailable" }, () => { throw new Error("down"); }]) assert.deepEqual(await find(unread)(reply), { skipped: "approval-unread" });
});

// ── The pickup ────────────────────────────────────────────────────────────────────────────────────────────────────────

const NOW = Date.UTC(2026, 11, 24, 12, 0);
const SETTINGS = () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 100, weeklyCap: null, monthlyCap: null, concurrency: 4, softHoldPct: null });
const SHOP = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web", "/srv/bench"] }] }), "projects.json");
const limitsOf = (row) => parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", ...row }] }), "sl.json");

async function budgetOf({ memory = "33027m", cpus = "64", places = 4, clock } = {}) {
	const jobDefault = { memMiB: DEFAULT_JOB_SIZE.memMiB, cpuCenti: DEFAULT_JOB_SIZE.cpuCenti };
	const budget = makeHostBudget({ settings: hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: memory, PI_HOST_CPU_BUDGET: cpus }, jobDefault), jobDefault, scopedLimits: () => [], countLimit: () => places, containerGone: async () => null, now: () => clock.t, log: () => {} });
	await budget.ready;
	return budget;
}

function pickup({ limits, findTriggerSize, hostBudget = null, clock = { t: NOW }, hold = false }) {
	const seen = { started: [], records: [], logs: [], incr: 0 };
	const releases = [];
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { incr: async () => (seen.incr++, 1), decr: async () => 0, expire: async () => {} },
		getSettings: SETTINGS,
		scopedLimits: () => limits,
		projects: () => SHOP,
		inFlight: makeInFlight(),
		hostBudget,
		hostName: "mini1",
		now: () => clock.t,
		recordRun: (r) => seen.records.push(r),
		timeoutMs: 100000,
		waitState: { release: async () => {}, satisfiedBy: async () => null },
		...(findTriggerSize ? { findTriggerSize } : {}),
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async (ctx) => {
				seen.started.push(ctx.size);
				if (hold) await new Promise((resolve) => releases.push(resolve));
				return { code: 0, aborted: false, turns: 3 };
			},
			cleanup: async () => {},
			comment: async () => {},
			log: (event, fields) => seen.logs.push({ event, fields }),
		},
	});
	const run = (job) => processor(job, "tok", new AbortController().signal);
	// `ended` says the run being waited for is over without a container, so a wrong answer fails the test and never hangs it.
	const untilStarted = async (n, ended = () => false) => {
		while (seen.started.length < n && !ended()) await new Promise((r) => setImmediate(r));
	};
	return { run, seen, untilStarted, releaseAll: () => { for (const go of releases.splice(0)) go(); } };
}

function queued(id, data = labelJob()) {
	const moves = [];
	return { id, attemptsMade: 0, name: data.kind, queueName: "pi-jobs", data, moves, moveToDelayed: async (ts) => moves.push(ts), updateData: async (d) => { data = d; }, getState: async () => "delayed" };
}

const forIssue = (number, index, label, flow) => labelJob({ target: { number }, flow, trigger: { deliveryId: `d-${number}`, sender: { id: 1 }, matched: { index, type: "label", label } } });
const TWO = (small) => [{ on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build" } }, { on: { type: "label", any: ["pi:review"] }, run: { kind: "github", flow: "review", ...small } }];

test("on a budget of 33027 MiB with four places, two 10 GiB builds and two 6 GiB reviews run together, and without the trigger's size one of the four waits", { skip }, async () => {
	for (const { small, together } of [{ small: { memory: "6g" }, together: 4 }, { small: {}, together: 3 }]) {
		const f = file();
		f.write(doc(TWO(small)));
		const clock = { t: NOW };
		const hostBudget = await budgetOf({ clock });
		const h = pickup({ limits: limitsOf({ memory: "10g", cpus: 2 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path }), hostBudget, clock, hold: true });
		const jobs = [forIssue(1, 0, "pi:build", "build"), forIssue(2, 0, "pi:build", "build"), forIssue(3, 1, "pi:review", "review"), forIssue(4, 1, "pi:review", "review")].map((data, i) => queued(`j-${i + 1}`, data));
		const runs = [];
		for (const [i, job] of jobs.entries()) {
			let ended = false;
			runs.push(h.run(job).then(() => "ran", (error) => error.name).finally(() => { ended = true; }));
			await h.untilStarted(i + 1, () => ended);
		}
		const used = hostBudget.snapshot().usedMemMiB;
		h.releaseAll();
		assert.deepEqual(await Promise.all(runs), together === 4 ? ["ran", "ran", "ran", "ran"] : ["ran", "ran", "ran", "DelayedError"], "10 + 10 + 10 GiB leaves no room for a fourth at the project's size");
		assert.equal(h.seen.started.length, together);
		assert.equal(used, together === 4 ? 32768 : 30720);
		assert.deepEqual(h.seen.started.map((s) => s.source), together === 4 ? ["project", "project", "trigger", "trigger"] : ["project", "project", "project"]);
		assert.equal(jobs[3].moves.length, together === 4 ? 0 : 1);
	}
});

test("the pickup waits for the size of the run an approval goes on with, and runs at it", { skip }, async () => {
	const f = file();
	f.write(doc([sized(LABEL, { memory: "10g" })]));
	const h = pickup({ limits: limitsOf({ memory: "4g", cpus: 2 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path, readApproval: async () => ({ ok: true, request: { resumeJob: labelJob() } }) }), hostBudget: await budgetOf({ memory: "8g", clock: { t: NOW } }) });
	assert.deepEqual((await h.run(queued("j-1", labelJob({ approvalRequestId: "r-1" })))).reason, "job-size-exceeds-host", "10 GiB, on a budget of 8");
	assert.deepEqual(h.seen.records[0].size, { memMiB: 10240, cpuCenti: 200, source: "trigger" });
});

test("a job picks up the size the file holds when it is picked up, and its record says the trigger set it", { skip }, async () => {
	const f = file();
	f.write(doc([sized(LABEL, { memory: "6g" })]));
	const h = pickup({ limits: limitsOf({ memory: "10g", cpus: 4 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path }) });
	const waiting = queued("j-wait");
	f.write(doc([sized(LABEL, { memory: "8g" })]));
	await h.run(waiting);
	assert.deepEqual(h.seen.started, [{ memMiB: 8192, cpuCenti: 400, source: "trigger" }], "edited while it waited, and the CPUs are the project's");
	assert.deepEqual(h.seen.records[0].size, { memMiB: 8192, cpuCenti: 400, source: "trigger" });
	// Its retry is a new pickup of the same job.
	f.write(doc([sized(LABEL, { memory: "8g", cpus: 1 })]));
	await h.run(Object.assign(queued("j-wait"), { attemptsMade: 1 }));
	assert.deepEqual(h.seen.started[1], { memMiB: 8192, cpuCenti: 100, source: "trigger" });
	assert.deepEqual(h.seen.logs.filter((l) => l.event.startsWith("trigger_size")), []);
});

test("a changed trigger, a broken file and a missing one each run the job at its project's size, and the log says which once per job", { skip }, async () => {
	const project = { memMiB: 10240, cpuCenti: 400, source: "project" };
	for (const [reason, write] of [["trigger-changed", (f) => f.write(doc([]))], ["triggers-unreadable", (f) => f.write("{")], ["triggers-missing", () => {}]]) {
		const f = file();
		write(f);
		const h = pickup({ limits: limitsOf({ memory: "10g", cpus: 4 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path }) });
		for (const id of ["j-1", "j-1", "j-2"]) await h.run(queued(id));
		assert.deepEqual(h.seen.started, [project, project, project], reason);
		assert.deepEqual(h.seen.logs.filter((l) => l.event === "trigger_size_skipped").map((l) => l.fields), (reason === "triggers-missing" ? ["j-1"] : ["j-1", "j-2"]).map((jobId) => ({ jobId, reason })), reason);
	}
});

test("a size in a job's own data changes nothing, with a trigger's size and without one", { skip }, async () => {
	const f = file();
	const chosen = { memory: "64g", cpus: 32, size: { memMiB: 65536, cpuCenti: 3200, source: "trigger" }, jobSize: { memory: "64g" }, run: { memory: "64g", cpus: 32 } };
	const h = pickup({ limits: limitsOf({ memory: "10g", cpus: 4 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path }) });
	f.write(doc([sized(LABEL, { memory: "6g" })]));
	await h.run(queued("j-1", labelJob(chosen)));
	f.write(doc([LABEL]));
	await h.run(queued("j-2", labelJob(chosen)));
	await h.run(queued("j-3", labelJob({ ...chosen, parentJobId: "j-1", chainDepth: 1 })));
	assert.deepEqual(h.seen.started, [{ memMiB: 6144, cpuCenti: 400, source: "trigger" }, { memMiB: 10240, cpuCenti: 400, source: "project" }, { memMiB: 10240, cpuCenti: 400, source: "project" }]);
});

test("a trigger's size above its project's hostShare is refused before anything is reserved or spent", { skip }, async () => {
	const f = file();
	f.write(doc([sized(LABEL, { memory: "20g" })]));
	const clock = { t: NOW };
	const hostBudget = await budgetOf({ clock });
	const h = pickup({ limits: limitsOf({ memory: "4g", hostShare: 50 }), findTriggerSize: makeFindTriggerSize({ triggersPath: f.path }), hostBudget, clock });
	const result = await h.run(queued("j-1"));
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "job-size-exceeds-share", false]);
	assert.deepEqual([h.seen.started.length, h.seen.incr, hostBudget.snapshot().usedMemMiB], [0, 0, 0], "no container, no budget counter, no room held");
	assert.deepEqual(h.seen.records[0].size, { memMiB: 20480, cpuCenti: 200, source: "trigger" });
	// The same trigger inside the share runs.
	f.write(doc([sized(LABEL, { memory: "16g" })]));
	assert.equal((await h.run(queued("j-2"))).outcome, "completed");
});

// ── A prepared sandbox ────────────────────────────────────────────────────────────────────────────────────────────────

test("a prepared sandbox has the selected trigger's size, on, off or spent, and its project's without one", () => {
	const config = { workerName: "mini1", triggersFile: "/t.json", defaultBackend: "local", backends: ["local"], jobImage: "pi-job:1", egress: false, egressProxy: "pi-egress-proxy", sandboxRetentionHours: 48, sandboxPinDays: 7 };
	const limits = limitsOf({ memory: "10g", cpus: 4 });
	const size = (entry) => planSandboxPreparation({ request: { host: "mini1", repo: "acme/web", triggerIndex: 0 }, config, triggersText: doc([entry]), projects: SHOP, limits }).plan.size;
	assert.deepEqual(size(LABEL), { memMiB: 10240, cpuCenti: 400, source: "project" });
	assert.deepEqual(size(sized(LABEL, { memory: "6g" })), { memMiB: 6144, cpuCenti: 400, source: "trigger" });
	assert.deepEqual(size({ ...sized(LABEL, { memory: "6g" }), off: true }), { memMiB: 6144, cpuCenti: 400, source: "trigger" });
	const once = { on: { type: "issue", action: ["closed"], number: 7, once: true, disarmed: { at: "2026-12-10T10:00:00.000Z", jobId: "job-1" } }, run: { kind: "github", flow: "x", cpus: 1 } };
	assert.deepEqual(size(once), { memMiB: 10240, cpuCenti: 100, source: "trigger" });
});

test("trigger-size.mjs is a leaf beside job-size.mjs, so the console's pages can import it", () => {
	const src = readFileSync(new URL("../src/trigger-size.mjs", import.meta.url), "utf8");
	assert.deepEqual([...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["./job-size.mjs"]);
});
