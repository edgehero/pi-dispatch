import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { validateApprovalConfig } from "../src/approval-policy.mjs";
import { validateAnswerRules } from "../src/answerer.mjs";
import { loadConfig } from "../src/config.mjs";
import { capWidens } from "../src/cap-widens.mjs";
import { effectiveJobOf } from "../src/effective-job.mjs";
import { buildContainerEnv } from "../src/env-allowlist.mjs";
import { ENV_REGISTRY, envChangeWidens, envValueProblem } from "../src/env-registry.mjs";
import { folderTaskFields } from "../src/folder-tasks.mjs";
import { followUpPolicyOf, validateFollowUp } from "../src/follow-up.mjs";
import { followUpJobFields } from "../src/follow-up-start.mjs";
import { planOverlayChange, writeOverlayChange } from "../src/host-env-ops.mjs";
import { jobDataNewer } from "../src/job-data-version.mjs";
import { localRunData } from "../src/local-job.mjs";
import { validateMergeGrant } from "../src/merge-grant.mjs";
import { effectiveCostCapMicros, triggerCapAboveDeployment } from "../src/money.mjs";
import { automationWith, taskOptionsOf } from "../src/new-task.mjs";
import { DEFAULT_MAX_TURNS, NO_LIMIT, NO_TURN_LIMIT_IN_CONTAINER, isNoLimit, isTurnLimit, keepsDollarCap, noLimitRefusal, turnLimitOf, turnsAsNumber, turnsForContainer } from "../src/no-limit.mjs";
import { enqueueForgeJob, enqueueLocalJob, enqueueLocalJobReporting, enqueueTriggerRunReporting } from "../src/queue.mjs";
import { DRIVE_STARTED_BY } from "../src/roadmap-drive.mjs";
import { estimateReserve } from "../src/reserve-estimate.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { readOverlayDocument, resolveSettings, validateOverlay, writeOverlay } from "../src/runtime-settings.mjs";
import { loadSchedules } from "../src/schedules.mjs";
import { BUILTIN_STARTERS_DIR, validateStarter } from "../src/starter-format.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";
import { makeCheckWaitSkew } from "../src/triggers-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1456: "none" lifts a trigger's turns or its own dollar cap, and the deployment's turns. Everything else that could
// be read as no limit keeps failing closed, and a job nobody presses for keeps its numbers.

const PATH = "/t.json";
const file = (triggers, version = TRIGGERS_FILE_VERSION, more = {}) => JSON.stringify({ version, ...more, triggers });
const load = (entry, version, more) => parseTriggers(file([entry], version, more), PATH)[0];
const label = (run = {}) => ({ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", ...run } });
const KINDS = Object.freeze({
	label: (run) => label(run),
	comment: (run) => ({ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix", ...run } }),
	pull_request: (run) => ({ on: { type: "pull_request", action: ["open"] }, run: { kind: "gitlab", flow: "fix", ...run } }),
	issue: (run) => ({ on: { type: "issue", action: ["closed"] }, run: { kind: "forgejo", flow: "fix", ...run } }),
	cron: (run) => ({ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "Tidy.", ...run } }),
	"cron on a repository": (run) => ({ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy", task: "Tidy.", ...run } }),
	"local command": (run) => ({ on: { type: "pull_request", action: ["opened"], forge: "github", id: "deploy" }, run: { kind: "local", folder: "/srv/site", command: "deploy", worker: "mini1", ...run } }),
});
/** What is no limit to nobody (1.5 is an amount, and no number of turns): every other spelling, the values a template or a typo leaves, and 0. */
const REFUSED = Object.freeze([0, "0", "", " ", "None", "NONE", "none ", "unlimited", "no limit", -1, "-1", 1.5, true, [], {}, Number.MAX_SAFE_INTEGER + 1]);

test("the word has one spelling, and the helpers read it and nothing else", () => {
	assert.equal(NO_LIMIT, "none");
	assert.equal(isNoLimit("none"), true);
	for (const value of [...REFUSED, null, undefined]) {
		assert.equal(isNoLimit(value), false, JSON.stringify(value));
		assert.equal(isTurnLimit(value), false, JSON.stringify(value));
		assert.equal(noLimitRefusal(value, "run.x", "why"), null);
	}
	assert.deepEqual([isTurnLimit("none"), isTurnLimit(1), isTurnLimit(900)], [true, true, true]);
	assert.equal(noLimitRefusal("none", "run.x", "it keeps one"), 'run.x must be a number, and "none" (no limit) is not accepted here: it keeps one');
	assert.deepEqual([turnsForContainer(12), turnsForContainer("none"), turnsForContainer(undefined)], [12, NO_TURN_LIMIT_IN_CONTAINER, undefined]);
	assert.deepEqual([turnsAsNumber("none", 50), turnsAsNumber(7, 50), turnsAsNumber("none", "none"), turnsAsNumber(undefined, null)], [50, 7, 30, 30]);
	assert.equal(DEFAULT_MAX_TURNS, 30);
	assert.deepEqual([{ mergeReview: {} }, { followUp: {} }, { watch: {} }, { parentJobId: "p" }, { agentStart: true }, { kind: "github" }, undefined].map(keepsDollarCap), [true, true, true, false, false, false, false], "a child and an agent's own start run under the cap they have");
});

test("no module of the worker, the receiver or the console spells the word beside a turn or a cap by itself", () => {
	const spelled = [];
	for (const dir of ["../src/", "../../receiver/src/", "../../admin/src/"]) {
		for (const name of readdirSync(new URL(dir, import.meta.url), { recursive: true })) {
			if (!/\.(?:mjs|ts)$/.test(name) || name.includes("generated") || name === "no-limit.mjs") continue;
			readFileSync(new URL(dir + name, import.meta.url), "utf8").split("\n").forEach((line, i) => {
				if (/(?:maxTurns|maxCostUsd|PI_MAX_TURNS)[^;,]{0,40}(?:===|!==)\s*["']none["']|["']none["']\s*(?:===|!==)[^;,]{0,40}(?:maxTurns|maxCostUsd)/.test(line.replace(/\/\/.*$/, ""))) spelled.push(`${dir}${name}:${i + 1}`);
			});
		}
	}
	assert.deepEqual(spelled, [], "ask isNoLimit (worker/src/no-limit.mjs)");
});

test("every trigger kind, schedules included, takes both words, and the job each builder makes carries them", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		const run = load(entry({ maxTurns: "none", maxCostUsd: "none" })).run;
		assert.deepEqual([run.maxTurns, run.maxCostUsd], ["none", "none"], name);
		// Each alone, and beside a number in the other.
		assert.deepEqual([load(entry({ maxTurns: "none", maxCostUsd: "5.00" })).run.maxCostUsd, load(entry({ maxTurns: 40, maxCostUsd: "none" })).run.maxTurns], ["5.00", 40], name);
	}
	assert.deepEqual((({ maxTurns, maxCostUsd }) => [maxTurns, maxCostUsd])(localRunData(load(KINDS.cron({ maxTurns: "none", maxCostUsd: "none" })).run)), ["none", "none"]);
});

test("every other value of either field fails the file closed, on every kind, naming the field and never the value", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const value of REFUSED) {
			assert.throws(() => load(entry({ maxTurns: value })), (e) => e.piDispatchConfig === true && /run\.maxTurns must be a positive integer, or "none" for no turn limit/.test(e.message), `${name} maxTurns ${JSON.stringify(value)}`);
			if (value !== 1.5) assert.throws(() => load(entry({ maxCostUsd: value })), (e) => e.piDispatchConfig === true && /run\.maxCostUsd must be a dollar amount above 0/.test(e.message), `${name} maxCostUsd ${JSON.stringify(value)}`);
		}
	}
});

test("the words need triggers file version 21: a hand-written file without it is refused by name, and a build that reads 20 calls the stamped one newer, never broken", () => {
	for (const field of ["maxTurns", "maxCostUsd"]) {
		const entry = label({ [field]: "none" });
		assert.equal(triggersFileVersionFor({ triggers: [entry] }), 21, field);
		assert.throws(() => load(entry, 20), new RegExp(`trigger row 1 \\(index 0\\): run\\.${field} holds a value that needs triggers file version 21, and the file declares 20`));
		assert.throws(() => parseTriggers(file([entry], 21), PATH, { supported: 20 }), (e) => e.newer === true && /written by a newer pi-dispatch \(version 21; this build understands 20\)/.test(e.message));
	}
	assert.equal(triggersFileVersionFor({ triggers: [label({ maxTurns: 900, maxCostUsd: "5.00" })] }), 1, "a file of numbers moves nowhere");
});

test("the field that keeps its number says so by name: auxiliary models, a watch rule's cap, an answer rule, a budget raise", () => {
	const aux = { provider: "openai", model: "gpt-x", models: ["openai/gpt-x", "openai/gpt-y"], auxiliaryModels: ["openai/gpt-y"] };
	assert.equal(load(label({ ...aux, maxCostUsd: "1" })).run.maxCostUsd, "1");
	assert.throws(() => load(label({ ...aux, maxCostUsd: "none" })), /run\.auxiliaryModels requires an explicit positive run\.maxCostUsd, and "none" is no cap/);
	const watch = (run) => ({ on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder: "/srv/site", flow: "look", task: "t", maxCostUsd: "0.50", ...run } });
	const sources = { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } };
	assert.equal(load(watch({ maxTurns: 12 }), undefined, sources).run.maxTurns, 12, "the rule itself loads");
	assert.equal(load(watch({ maxTurns: "none" }), undefined, sources).run.maxTurns, "none", "its turns may be lifted as any automation's");
	assert.throws(() => load(watch({ maxCostUsd: "none" }), undefined, sources), /watch: run\.maxCostUsd must be a number, and "none" \(no limit\) is not accepted here/);
	const rule = { id: "docs", projects: ["web"], categories: ["how-to"], confidence: 0.8, mode: "draft", flow: "answer", model: "anthropic/claude-haiku-4-5", decisionModel: "anthropic/claude-haiku-4-5", maxCostUsd: "0.25" };
	assert.equal(validateAnswerRules([rule])[0].maxCostUsd, "0.25");
	assert.throws(() => validateAnswerRules([{ ...rule, maxCostUsd: "none" }]), /answerRules maxCostUsd must be a number, and "none" \(no limit\) is not accepted here/);
	const gate = { kind: "github", flow: "fix", resume: true, gates: ["budget-raise"], gateBudgetRaiseUsd: "5", followUp: { mode: "off" } };
	assert.ok(validateApprovalConfig({ ...gate, maxCostUsd: "2" }));
	assert.throws(() => validateApprovalConfig({ ...gate, maxCostUsd: "none" }), /the budget-raise gate needs a run\.maxCostUsd to raise, and "none" is no cap/);
});

test("a starter never brings a lifted limit along, and its own turns are a whole number", () => {
	const doc = JSON.parse(readFileSync(join(BUILTIN_STARTERS_DIR, "docs", "starter.json"), "utf8"));
	const withRun = (run) => ({ ...doc, parts: doc.parts.map((p, i) => (i === 0 ? { ...p, trigger: { ...p.trigger, run: { ...p.trigger.run, ...run } } } : p)) });
	const parse = (value) => validateStarter(value);
	assert.doesNotThrow(() => parse(withRun({ maxTurns: 12 })));
	for (const field of ["maxTurns", "maxCostUsd"]) assert.throws(() => parse(withRun({ [field]: "none" })), new RegExp(`run\\.${field} must be a number, and "none" \\(no limit\\) is not accepted here: only a person lifts a limit`), field);
	for (const bad of [0, "12", 1.5]) assert.throws(() => parse(withRun({ maxTurns: bad })), /run\.maxTurns is a whole number of 1 or more/);
});

test("a review and a follow-up keep a dollar cap of their own beside a lifted one, and the loader asks for it", () => {
	const grant = (review) => ({ paths: ["docs/**"], maxFiles: 10, maxLines: 300, ...(review && { review }) });
	const cron = (over) => ({ kind: "github", repository: "acme/web", flow: "tidy", task: "t", maxCostUsd: "none", ...over });
	assert.doesNotThrow(() => validateMergeGrant(cron({ mergeGrant: grant() }), "cron"), "a grant with no review asks nothing");
	assert.equal(validateMergeGrant(cron({ mergeGrant: grant({ flow: "review", maxCostUsd: "0.30" }) }), "cron").review.maxCostUsd, "0.30", "no cap above it to compare with");
	assert.throws(() => validateMergeGrant(cron({ mergeGrant: grant({ flow: "review" }) }), "cron"), /run\.mergeGrant\.review\.maxCostUsd is required beside run\.maxCostUsd "none"/);
	assert.throws(() => validateMergeGrant(cron({ maxCostUsd: "1", mergeGrant: grant({ flow: "review", maxCostUsd: "none" }) }), "cron"), /run\.mergeGrant\.review\.maxCostUsd must be a number, and "none"/);
	const run = (over) => ({ kind: "github", flow: "fix", resume: true, maxCostUsd: "none", ...over });
	assert.throws(() => validateFollowUp(run(), "label"), /run\.followUp\.maxCostUsd is required beside run\.maxCostUsd "none".*run\.followUp\.mode to "off"/);
	assert.throws(() => validateFollowUp(run({ followUp: { maxTries: 1 } }), "label"), /run\.followUp\.maxCostUsd is required/);
	assert.throws(() => validateFollowUp(run({ maxCostUsd: "2", followUp: { maxCostUsd: "none" } }), "label"), /run\.followUp\.maxCostUsd must be a number, and "none"/);
	assert.equal(validateFollowUp(run({ followUp: { maxCostUsd: "1.00" } }), "label").maxCostUsd, "1.00");
	for (const mode of ["off", "shadow"]) assert.equal(validateFollowUp(run({ followUp: { mode } }), "label").mode, mode, "nothing is sent, so nothing is asked");
	assert.throws(() => validateFollowUp(run({ followUp: { mode: "shadow", maxItemUsd: "5" } }), "label"), /run\.followUp\.maxItemUsd needs/, "the word is no cap to add to a task's spend");
	// A trigger that can have no follow-ups is asked nothing: no saved session, a command, replicas, another type.
	for (const [over, type] of [[{ resume: undefined }, "label"], [{ flow: undefined, command: "go" }, "label"], [{ replicas: 2 }, "label"], [{}, "issue"], [{}, "comment"]]) assert.equal(validateFollowUp(run(over), type), undefined, JSON.stringify([over, type]));
	// Through the loader, so both services refuse the file.
	assert.throws(() => load(label({ resume: true, maxCostUsd: "none" })), /run\.followUp\.maxCostUsd is required/);
});

test("a follow-up's policy and job take no lifted limit from their trigger", () => {
	const entry = label({ resume: true, maxTurns: "none", maxCostUsd: "none", followUp: { maxCostUsd: "1.50" } });
	const policy = followUpPolicyOf(load(entry));
	assert.deepEqual([policy.cap, policy.capMicros], ["1.50", 1_500_000]);
	// One whose own number is gone from the file it was read from names no cap: the word is never read as one.
	assert.deepEqual((({ cap, capMicros }) => [cap, capMicros])(followUpPolicyOf({ ...entry, run: { ...entry.run, followUp: { mode: "on", on: ["checks"], maxTries: 2 } } })), [undefined, null]);
	const fields = followUpJobFields({ found: { entry: load(entry) }, made: { repo: "acme/web", matched: { index: 0 } }, number: 5, item: { title: "t", body: "b" }, policy, followUp: {}, deliveryId: "d" });
	assert.equal(Object.hasOwn(fields, "maxTurns"), false);
	assert.equal(fields.maxCostUsd, "1.50");
	assert.equal(effectiveJobOf({ kind: "github", ...fields }, { provider: "p", model: "m", maxTurns: "none", maxCostUsd: null }).maxTurns, 30);
});

test("the effective job: the trigger's word, the deployment's, and what no person asked for, which keeps a number", () => {
	const settings = (maxTurns, maxCostUsd = null) => ({ provider: "p", model: "m", maxTurns, maxCostUsd });
	const turns = (data, deployment) => effectiveJobOf({ kind: "github", ...data }, settings(deployment)).maxTurns;
	assert.deepEqual([turns({ maxTurns: "none" }, 30), turns({}, "none"), turns({ maxTurns: 12 }, "none"), turns({}, 40)], ["none", "none", 12, 40]);
	// Under the deployment's "none", under its 50, with the trigger's word over 50, and with the trigger's 12 over "none".
	const four = (job) => [turns(job, "none"), turns(job, 50), turns({ ...job, maxTurns: "none" }, 50), turns({ ...job, maxTurns: 12 }, "none")];
	for (const job of [{ mergeReview: {} }, { followUp: {} }, { parentJobId: "gh-1", chainDepth: 1 }, { agentStart: true }]) assert.deepEqual(four(job), [30, 50, 50, 12], JSON.stringify(job));
	// Every other start takes either: a watch rule's, a schedule's, a task's a person made, and a drive's, in a project a person set to drive.
	for (const job of [{ watch: { ruleId: "errors" } }, { cron: true }, { startedBy: "new-task" }, { startedBy: DRIVE_STARTED_BY }, { agentStart: false }]) assert.deepEqual(four(job), ["none", 50, "none", 12], JSON.stringify(job));
	assert.equal(turnLimitOf({}, undefined), undefined, "what neither says is nobody's to fill in here");
	// The trigger's word lifts its own cap alone: the deployment's is what the job reserves and runs under.
	const cap = (value, deployment) => effectiveJobOf({ maxCostUsd: value }, settings(30, deployment)).maxCostMicros;
	assert.deepEqual([cap("none", "5.00"), cap("none", null), cap("2.00", "5.00"), cap(undefined, "5.00")], [5_000_000, null, 2_000_000, 5_000_000]);
	const logs = [];
	effectiveJobOf({ maxCostUsd: "none" }, settings(30), null, (event) => logs.push(event));
	assert.deepEqual(logs, [], "the word is no malformed value");
	effectiveJobOf({ maxCostUsd: "0" }, settings(30), null, (event) => logs.push(event));
	assert.deepEqual(logs, ["job_cost_cap_malformed"]);
	assert.equal(effectiveJobOf({ maxCostUsd: "0" }, settings(30)).maxCostMicros, 0, "a queued 0 stays the cap that refuses every paid call");
	assert.throws(() => effectiveCostCapMicros(undefined, "none"), /maxCostUsd must be a dollar amount/, "a deployment's cap never takes the word");
});

test("a job says that an agent started it by itself, at no version, through both local producers; a person's says nothing", async () => {
	const added = [];
	const queue = { name: "pi-jobs", async add(_name, data, opts) { added.push(data); return { id: opts.jobId }; }, async getJob() { return null; } };
	await enqueueLocalJobReporting(queue, { folder: "/srv/site", task: "Tidy.", flow: "tidy", agentStart: true });
	await enqueueLocalJobReporting(queue, { folder: "/srv/site", task: "Tidy.", flow: "tidy" });
	const schedule = { schedulerId: "nightly", name: "local", data: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" }, opts: {} };
	await enqueueTriggerRunReporting(queue, schedule, { agentStart: true });
	await enqueueTriggerRunReporting(queue, schedule);
	assert.deepEqual(added.map((d) => [d.agentStart, d.dataVersion]), [[true, undefined], [undefined, undefined], [true, undefined], [undefined, undefined]]);
});

test("a job queued before a person lifted its trigger's cap is not refused as skewed; one queued before an amount is", async () => {
	const arrived = { trigger: { matched: { index: 0, type: "label" } }, kind: "github", flow: "fix" };
	const check = (run) => makeCheckWaitSkew({ triggersPath: PATH, fs: { readFileSync: () => file([label(run)]) } })(arrived);
	assert.deepEqual(await check({ maxCostUsd: "none" }), { ok: true }, "it runs under the deployment's cap or none, as it would have");
	assert.deepEqual(await check({ maxCostUsd: "2.00" }), { skewed: true, field: "maxCostUsd" });
	assert.deepEqual(await check({ maxCostUsd: "none", models: ["anthropic/a"] }), { skewed: true, field: "models" }, "any other field it narrows by still counts");
});

test("a change widens by what applies on each side: lifting always, a raise of a known number, and a number taken out over more", () => {
	const lifted = "with no turn limit a job goes on until it is done or something else stops it";
	for (const before of [undefined, 30, "30"]) assert.equal(capWidens("maxTurns", before, "none"), lifted, String(before));
	assert.equal(capWidens("maxTurns", "none", "none"), null);
	assert.equal(capWidens("maxTurns", "none", 900), null, "a number after none narrows");
	assert.equal(capWidens("maxTurns", 30, 60), "a higher cap lets jobs spend more");
	assert.deepEqual([capWidens("maxTurns", 60, 30), capWidens("maxTurns", undefined, 60), capWidens("model", "a", "b")], [null, null, null]);
	assert.equal(capWidens("maxCostUsd", "2.00", null), "that cap is gone, so jobs can spend more");
	assert.match(capWidens("dailyCap", 5, undefined), /is not known here/, "said, never taken for no change");
	assert.equal(capWidens("maxTurns", "none", undefined), null, "nothing is above none");
});

test("a trigger's lifted cap is above no deployment cap, so the worker boots on it and its schedule keeps the word", () => {
	const triggers = parseTriggers(file([label({ maxCostUsd: "none" }), KINDS.cron({ maxTurns: "none", maxCostUsd: "none" })]), PATH);
	assert.equal(triggerCapAboveDeployment(triggers, "1.00"), -1);
	const [schedule] = loadSchedules({ triggersFile: PATH, maxCostUsd: "1.00" }, { existsSync: () => true, readFileSync: () => file([label({ maxCostUsd: "none" }), KINDS.cron({ maxTurns: "none", maxCostUsd: "none" })]) });
	assert.deepEqual([schedule.data.maxTurns, schedule.data.maxCostUsd, schedule.data.dataVersion], ["none", "none", 26]);
	assert.deepEqual(jobDataNewer(schedule.data, { supported: 25 }), { version: 26 }, "a worker that reads 25 waits for an upgrade");
});

test("a queued job carries the word and version 26, whichever builder made it, and one of numbers keeps its stamp", async () => {
	const queue = () => { const added = []; return { added, name: "pi-jobs", async add(_name, data, opts) { added.push(data); return { id: opts.jobId }; } }; };
	const forge = { repo: "acme/web", target: { type: "issue", number: 5, title: "t", body: "b" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "d1", sender: { id: 1 } } };
	const q = queue();
	await enqueueForgeJob(q, "github", { ...forge, maxTurns: "none" });
	await enqueueForgeJob(q, "github", { ...forge, trigger: { ...forge.trigger, deliveryId: "d2" }, maxTurns: 40, maxCostUsd: "2.00" });
	await enqueueLocalJob(q, { folder: "/srv/site", task: "Tidy.", flow: "tidy", maxTurns: "none", now: new Date(0) });
	assert.deepEqual(q.added.map((d) => [d.maxTurns, d.dataVersion]), [["none", 26], [40, undefined], ["none", 26]]);
});

test("the container is told a number, never the word, and the run record keeps the word", () => {
	const env = (maxTurns) => buildContainerEnv({ provider: "anthropic", model: "m", maxTurns, jobId: "j", githubToken: null, forgeKind: null, hostEnv: { ANTHROPIC_API_KEY: "k" } }).PI_MAX_TURNS;
	assert.deepEqual([env("none"), env(30), env(0)], ["9007199254740991", "30", "0"]);
	const record = (maxTurns) => buildRecord({ job: { id: "j", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "completed", exitCode: 0 }, startedAt: "2026-12-15T00:00:00.000Z", endedAt: "2026-12-15T00:01:00.000Z", maxTurns }).maxTurns;
	assert.deepEqual([record("none"), record(30), record(0), record("None"), record(null)], ["none", 30, undefined, undefined, undefined]);
	// Its automation's own dollar cap lifted is kept as the word too, for its page; any other record has no such key at all.
	const capOf = (maxCostUsd) => buildRecord({ job: { id: "j", data: { kind: "github", repo: "acme/web", ...(maxCostUsd === undefined ? {} : { maxCostUsd }) } }, result: { outcome: "completed", exitCode: 0 }, startedAt: "2026-12-15T00:00:00.000Z", endedAt: "2026-12-15T00:01:00.000Z" });
	assert.equal(capOf("none").maxCostUsd, "none");
	for (const kept of ["5.00", undefined, null, "None"]) assert.equal(Object.hasOwn(capOf(kept), "maxCostUsd"), false, String(kept));
});

test("PI_MAX_TURNS takes none, and 0, an empty value and a typo stay what they were", () => {
	const turns = (value) => loadConfig({ ANTHROPIC_API_KEY: "k", ...(value === undefined ? {} : { PI_MAX_TURNS: value }) }, { fileExists: () => true }).maxTurns;
	assert.deepEqual([turns("none"), turns(" none "), turns("45"), turns(""), turns(undefined)], ["none", "none", 45, 30, 30], "an empty line is the default, a limit");
	for (const bad of ["0", "-1", "None", "unlimited", "1.5", "30x"]) assert.throws(() => turns(bad), (e) => e.piDispatchConfig === true && /invalid PI_MAX_TURNS: .*want a positive integer, or none for no turn limit/.test(e.message), bad);
	// The deployment's dollars take no word: leaving PI_MAX_COST_USD unset is how it sets none.
	assert.throws(() => loadConfig({ ANTHROPIC_API_KEY: "k", PI_MAX_COST_USD: "none" }, { fileExists: () => true }), /PI_MAX_COST_USD must be a dollar amount/);
});

test("setting none widens wherever a key's change is judged, and taking it away does not", () => {
	const widens = (before, after) => envChangeWidens("PI_MAX_TURNS", before, after);
	assert.deepEqual([widens("30", "none"), widens(null, "none"), widens("900", "none"), widens("none", "none")], [true, true, true, false]);
	assert.deepEqual([widens("none", "900"), widens("none", null), widens("30", "31"), widens("30", "29"), widens(null, "31")], [false, false, true, false, true]);
	assert.equal(widens("30", "lots"), true, "a value that is no number counts as none, the safe side");
	assert.equal(envChangeWidens("PI_MAX_COST_USD", "5", "lots"), true, "and so it does for every raised bound");
	assert.equal(envValueProblem("PI_MAX_TURNS", "none"), null);
	assert.notEqual(envValueProblem("PI_MAX_TURNS", "0"), null);
	assert.equal(ENV_REGISTRY.PI_MAX_TURNS.input, "text", "a number field in a browser would take no word and show none of it");
});

test("the settings file: maxTurns takes none at version 2, an older build calls that file newer, and every other spelling is invalid", () => {
	const path = join(tempDir("no-limit-"), "settings.json");
	assert.deepEqual(writeOverlay(path, { maxTurns: "none", dailyCap: 5 }), { ok: true });
	assert.equal(readFileSync(path, "utf8"), '{\n  "version": 2,\n  "maxTurns": "none",\n  "dailyCap": 5\n}\n');
	const read = readOverlayDocument(path);
	assert.equal(resolveSettings({ maxTurns: 30 }, read).maxTurns, "none", "over the environment's");
	assert.equal(resolveSettings({ maxTurns: "none" }, { overlay: { maxTurns: 12 } }).maxTurns, 12, "and a number over an environment that lifted it");
	assert.equal(readOverlayDocument(path, { supported: 1 }).newer, true);
	writeFileSync(path, '{ "maxTurns": "none" }');
	assert.deepEqual(readOverlayDocument(path), { invalid: "maxTurns holds a value that needs settings version 2, and the file declares 1" });
	for (const value of REFUSED) assert.deepEqual(validateOverlay({ version: 2, maxTurns: value }), { invalid: 'maxTurns must be an integer >= 1, or "none" for no turn limit' }, JSON.stringify(value));
	assert.match(validateOverlay({ version: 2, maxCostUsd: "none" }).invalid, /maxCostUsd must be a dollar amount/);
	assert.match(validateOverlay({ version: 2, dailyCap: "none" }).invalid, /dailyCap must be an integer >= 1/);
	// Putting a number back drops the stamp.
	assert.deepEqual(writeOverlay(path, { maxTurns: 40 }, { carry: read.carry }), { ok: true });
	assert.equal(JSON.parse(readFileSync(path, "utf8")).version, undefined);
});

test("a host's settings change asked from the console takes the word for maxTurns alone, and writes the version it needs", () => {
	const path = join(tempDir("no-limit-"), "settings.json");
	writeFileSync(path, '{\n  "maxTurns": 40\n}\n');
	const plan = planOverlayChange({ op: "overlay-set", key: "maxTurns", value: "none", path });
	assert.deepEqual([plan.refusal, plan.before, plan.after, plan.unchanged], [undefined, "40", "none", false]);
	assert.deepEqual(writeOverlayChange(plan), { state: "applied", reason: "ready" });
	assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { version: 2, maxTurns: "none" });
	// Another key on that file is judged with the version it holds, and the word stays.
	assert.deepEqual(writeOverlayChange(planOverlayChange({ op: "overlay-set", key: "dailyCap", value: "9", path })), { state: "applied", reason: "ready" });
	assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { version: 2, maxTurns: "none", dailyCap: 9 });
	for (const [key, value] of [["maxTurns", "0"], ["maxTurns", "None"], ["dailyCap", "none"], ["maxCostUsd", "none"], ["maxTokens", "none"]]) assert.equal(planOverlayChange({ op: "overlay-set", key, value, path }).refusal, "invalid-value", `${key} ${value}`);
});

test("one task's own turns: a person may ask for none, what the automation already says is no change, and the copy that is loaded says its version", () => {
	const of = (raw, run) => taskOptionsOf(raw, { run });
	assert.deepEqual(of({ maxTurns: "none" }, { maxTurns: 30 }), { options: { maxTurns: "none" } });
	assert.deepEqual(of({ maxTurns: "none" }, {}), { options: { maxTurns: "none" } });
	assert.deepEqual(of({ maxTurns: "none" }, { maxTurns: "none" }), { options: {} });
	assert.deepEqual(of({ maxTurns: "12" }, { maxTurns: "none" }), { options: { maxTurns: 12 } });
	assert.deepEqual(of({ maxTurns: "" }, { maxTurns: "none" }), { options: {} });
	for (const bad of ["0", 0, "None", "lots"]) assert.match(of({ maxTurns: bad }, { maxTurns: "none" }).refusal, /^Turns at most must be a whole number from 1 to \d+, or none for no turn limit$/, JSON.stringify(bad));
	const text = JSON.stringify({ triggers: [label({ maxTurns: 30 })] });
	assert.equal(automationWith(text, PATH, 0, { maxTurns: "none" }).entry.run.maxTurns, "none");
	assert.equal(JSON.parse(text).version, undefined, "the file itself is written nowhere");
	// A file that says less than its own content needs stays refused: only the option's need is the copy's to declare.
	assert.match(automationWith(JSON.stringify({ triggers: [label({ thinkingLevel: "high" })] }), PATH, 0, { maxTurns: 5 }).refusal, /needs triggers file version 20/);
	const folder = folderTaskFields({ project: "ops", folder: "/srv/site", title: "Tidy", flow: "tidy", maxTurns: "none", by: "ops" });
	assert.deepEqual(folder.fields.options, { maxTurns: "none" });
});

test("the reserve a page names: the deployment's cap under a lifted one, and none where it sets none", () => {
	const of = (env) => estimateReserve({ kind: "github", provider: "openai", model: "gpt-x", maxCostUsd: "none" }, { env });
	assert.deepEqual([of({ PI_MAX_COST_USD: "5.00" }).dollarsMicros, of({ PI_MAX_COST_USD: "5.00" }).capMicros], [5_000_000, 5_000_000]);
	assert.deepEqual([of({}).dollarsMicros, of({}).capMicros, of({}).invalid], [null, null, undefined]);
});
