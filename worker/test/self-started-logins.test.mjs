import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { followUpJobFields } from "../src/follow-up-start.mjs";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION } from "../src/job-data-version.mjs";
import { makeLoginDeps } from "../src/login-runs.mjs";
import { makeLoginUses } from "../src/login-uses.mjs";
import { makeMainFixes } from "../src/main-check-fix.mjs";
import { MAIN_LOOK_MS, makeMainChecks } from "../src/main-check-start.mjs";
import { newTaskJobFields } from "../src/new-task-taker.mjs";
import { taskAutomationsOf } from "../src/new-task.mjs";
import { enqueueForgeJob, enqueueMainCheckJob } from "../src/queue.mjs";
import { continuationFields } from "../src/question-runtime.mjs";
import { recordedLogins } from "../src/run-history.mjs";
import { driveRunFields } from "../src/roadmap-drive-start.mjs";
import { makeFindLogins, makeFindPlanCredit } from "../src/triggers-file.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { entry, host, inProject, refusedBy, signedOut, waits } from "./helpers/login-host.mjs";
import { NOW } from "./helpers/login-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1605 with #1629's work that nobody asks for one by one: a test of main, the task that fixes main and its next rounds, the answer to
// the question about main, a follow-up without its conversation. Each job is made by the code that starts it and picked up by the worker's
// own processor. Merge reviews, councils and drafts of an answer: login-choice-pickup.test.mjs ("no automation's own work") and
// plan-credit-start.integration.test.mjs (`OWN_WORK`). A change in several repositories starts no job: it only holds merges.
const [A, B] = ["chatgpt-a", "chatgpt-b"];
const HEAD = "b".repeat(40);
const main = (run = {}, id = "works") => ({ on: { type: "after_merge", id, paths: ["src/**"] }, run: { kind: "github", repository: "org/repo", flow: "smoke", task: "Test it.", main: { fix: "pi:fix" }, ...run } });
const fixer = (run = {}) => entry({ flow: "mend", ...run }, { type: "label", any: ["pi:fix"] });
const load = (rows) => parseTriggers(JSON.stringify({ version: 25, triggers: rows }), "t");
/** A host whose triggers file is of this release: a test of main needs version 25. */
const here = ({ triggers, ...more }) => host({ file: JSON.stringify({ version: 25, triggers }), ...more });
const on = (id) => ({ logins: { openai: id } });

/** The jobs that the look at main puts in line for one merge, the first and the one after it ended with no word. */
async function testsOf(rows) {
	const [kept, held, jobs, ended] = [new Map(), new Map(), [], new Set()];
	const w = { at: NOW, tip: "a".repeat(40) };
	const read = { defaultBranchOf: async () => "main", branchTipOf: async () => w.tip, readChangeSet: async () => ({ changes: [{ path: "src/a.js" }] }), pullRequestPathsOf: async () => ({ paths: ["src/a.js"], whole: true }), findWorkPullRequest: async () => null };
	const checks = makeMainChecks({
		entriesNow: () => load(rows), now: () => w.at, askPerson: async () => true, write: async () => null, fixes: {},
		store: {
			read: async (id) => structuredClone(kept.get(id) ?? null), held: async (id) => held.get(id) ?? [], hold: async () => {}, letGo: async () => {}, locked: async (_id, use) => use(),
			update: async (id, change) => { const next = change(structuredClone(kept.get(id) ?? null)); if (next !== null) kept.set(id, structuredClone(next)); return next; },
		},
		forges: { github: { reads: async () => ({ request: null, token: "t" }), read } },
		forge: { mergedSince: async () => [], openInto: async () => [], setMainStatus: async () => {}, commentOnTask: async () => {}, setTaskOpen: async () => {} },
		queue: { add: async (data, jobId) => void jobs.push({ data, jobId }), stateOf: async (jobId) => (ended.has(jobId) ? "ended" : jobs.some((j) => j.jobId === jobId) ? "live" : "missing"), wake: async () => {} },
	});
	const look = async (n = 1) => { for (let i = 0; i < n; i++) { w.at += MAIN_LOOK_MS; await checks.tick(); } };
	await look();
	w.tip = HEAD;
	await look(3);
	assert.equal(jobs.length, 1, "one test of the merge");
	await checks.begin(jobs[0].data, jobs[0].jobId);
	ended.add(jobs[0].jobId);
	await look(40);
	assert.ok(jobs.length > 1, "tested again, since it said nothing");
	return jobs.map((job) => job.data);
}
const mainChecks = { begin: async () => HEAD, said: async () => {} };
const pickTest = (w, data, more = {}) => w.pickup("openai", { data, deps: { mainChecks }, ...more });
const why = (out) => recordedLogins(out.records.at(-1).result.logins);

test("a test of main takes its automation's login, else its project's, else the default, and the next test of it the same", async () => {
	for (const [what, run, project, want, by] of [["its own", on(B), on(A).logins, B, "automation"], ["its project's", {}, on(B).logins, B, "project"], ["the default", {}, undefined, A, "default"]]) {
		const rows = [main(run), fixer(on(A))];
		for (const data of await testsOf(rows)) {
			assert.deepEqual(data.loginsAsked, run.logins, what);
			const out = await pickTest(await here({ triggers: rows, projects: [inProject(project)] }), data);
			assert.deepEqual(out.logins, [[want]], `${what}: ${JSON.stringify([out.end, out.logs])}`);
			assert.deepEqual(why(out), [{ provider: "openai", id: want, why: by }], what);
		}
	}
});

test("a test of main waits for its own login by name, takes a change of the choice, and is never moved to the default", async () => {
	const rows = [main(on(B)), fixer()];
	const [data] = await testsOf(rows);
	const own = [main({ logins: { anthropic: "claude-b" } })];
	const full = await here({ triggers: own });
	full.used["claude-b"] = 100;
	const out = await full.pickup("anthropic", { data: (await testsOf(own))[0], deps: { mainChecks } });
	waits(out);
	assert.deepEqual([out.deferred.why, out.deferred.connection], ["subscription-quota", "claude-b"], JSON.stringify(out.deferred));
	signedOut(await pickTest(await here({ triggers: rows, signIn: [A] }), data), B);
	assert.deepEqual((await pickTest(await here({ triggers: [fixer(), main(on(A))] }), data)).logins, [[A]], "found by its name wherever it stands, on the choice of now");
	refusedBy(await pickTest(await here({ triggers: [main(on(A), "other")] }), data), "login-automation-changed");
	const w = await here({ triggers: [main({ ...on(B), planCredit: true, maxCostUsd: 2 })] });
	const marked = makeFindPlanCredit({ triggersPath: w.triggersPath });
	assert.equal(marked(data), true, "the mark of its own automation, with no digest to find it by");
	w.write([main(on(B)), fixer({ planCredit: true, maxCostUsd: 2 })], 25);
	assert.equal(marked(data), null, "never another's");
});

const ITEM = { title: "main does not work", body: "Fix it." };
const STATE = { id: "works", kind: "github", repo: "org/repo", branch: "main", since: NOW, merges: [], tested: { sha: HEAD, runId: "main-works-1", failed: ["Export answers 500"] }, fix: { number: 77, round: 1 } };
/** The jobs of the task that fixes main: its first run by New task's own words, and its next round, as the queue stores them. */
async function fixesOf(rows) {
	const entries = load(rows), stored = [], asks = [];
	const queue = { name: "pi-jobs", opts: {}, getJob: async () => null, getDeduplicationJobId: async () => null, add: async (_name, data, opts) => (stored.push(data), { id: opts.jobId, data }) };
	const fixes = makeMainFixes({ tasks: { add: async (ask) => (asks.push(ask), { outcome: "added", ask: { id: "abc" } }) }, entriesNow: () => entries, projects: () => [{ id: "shop", members: ["github:org/repo"] }], readItem: async () => ITEM, queueFor: async () => queue, enqueue: enqueueWith });
	async function enqueueWith(kind, fields, to, { first }) { return enqueueForgeJob(to, kind, fields, { first }); }
	await fixes.open(STATE, entries.find((e) => e.on.type === "after_merge"));
	const own = taskAutomationsOf(entries, "github:org/repo").find((a) => a.index === asks[0].automation.index).entry;
	await enqueueForgeJob(queue, "github", newTaskJobFields({ ask: { id: "abc", ...asks[0], ...ITEM }, entry: own, base: own, scope: { kind: "github", repo: "org/repo" }, number: 77 }), { first: true });
	await fixes.again(STATE, entries.find((e) => e.on.type === "after_merge"), { round: 2, words: "STILL" });
	assert.equal(stored.length, 2);
	return stored;
}

test("the task that fixes main and each next round run on the fixing automation's login, never the test's", async () => {
	for (const [run, project, want, by] of [[on(B), undefined, B, "automation"], [{}, on(B).logins, B, "project"], [{}, undefined, A, "default"]]) {
		const rows = [entry({ flow: "triage" }, { type: "label", any: ["triage"] }), main(on(want === A ? B : A)), fixer(run)];
		for (const data of await fixesOf(rows)) {
			assert.deepEqual(data.loginsAsked, run.logins);
			// The row above it was deleted while it was in line.
			const w = await here({ triggers: rows.slice(1), projects: [inProject(project)] });
			const out = await w.pickup("openai", { data, deps: { checkTaskStart: async () => true } });
			assert.deepEqual([out.logins, why(out)], [[[want]], [{ provider: "openai", id: want, why: by }]], JSON.stringify([out.end, out.logs]));
		}
	}
});

test("the answer to the question about main starts a new round on the fixing automation's login, whatever main was tested on", async () => {
	const rows = [main(on(A)), fixer(on(B))];
	const [, again] = await fixesOf(rows);
	for (const [what, askedRunId, pinned] of [["the test's run", "main-works-1", true], ["a run whose note is gone", "main-works-1", false], ["no run at all: the checks said it", "main-works", false]]) {
		const record = { id: "0123456789abcdef", generation: 1, kind: "github", askedRunId, mode: "fresh", asker: { flow: "mend", askedRunId, main: "works", mainSince: NOW }, continueJob: again };
		const w = await here({ triggers: rows, questions: { read: async () => ({ ok: true, record }) } });
		if (pinned) await w.pin(askedRunId, on(A).logins, { chosen: on(A).logins, payers: { openai: "credit" } });
		const data = continuationFields(record, { entry: load(rows)[1], index: 1 });
		const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => [], now: () => w.clock.at, log: () => {}, questions: { read: async () => ({ ok: true, record }) } });
		const got = await deps.loginSource({ id: "next", timestamp: NOW, data }, {});
		assert.deepEqual([got.refused, got.logins.openai, got.why.openai, got.from, got.payers], [undefined, B, "automation", null, {}], what);
		// The same question of the run itself is still that run's.
		const own = { ...record, asker: { flow: "mend", askedRunId } };
		const held = await makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => [], now: () => w.clock.at, log: () => {}, questions: { read: async () => ({ ok: true, record: own }) } }).loginSource({ id: "next", timestamp: NOW, data }, {});
		assert.deepEqual(pinned ? [held.logins.openai, held.from] : [held.refused], pinned ? [A, askedRunId] : ["login-pin-missing"], what);
	}
});

test("a follow-up without its conversation (#1569) is new work: its automation's login of now, not the first run's", async () => {
	const row = fixer({ ...on(B), awaitInput: true });
	const data = followUpJobFields({
		found: { entry: load([row])[0], index: 0 }, made: { repo: "org/repo", matched: { index: 0, type: "label", label: "pi:fix" } }, number: 7, item: ITEM, policy: {}, deliveryId: "f-1",
		followUp: { cause: "checks", try: 1, of: 3, pullRequest: 40, head: HEAD, checks: [], fresh: true },
	});
	assert.deepEqual([data.loginsAsked, typeof data.loginsRow], [on(B).logins, "string"]);
	const w = await here({ triggers: [row], projects: [inProject(on(A).logins)] });
	await w.pin("gh-first", on(A).logins, { chosen: on(A).logins });
	const out = await w.pickup("openai", { data: { ...data, followUp: undefined } });
	assert.deepEqual([out.logins, why(out)], [[[B]], [{ provider: "openai", id: B, why: "automation" }]], JSON.stringify([out.end, out.logs]));
});

test("a job that names a login is still kept from a worker below 28, though the newest version moved on", async () => {
	assert.ok(JOB_DATA_VERSION > 28);
	assert.equal(JOB_DATA_FIELD_VERSIONS.loginsAsked, 28);
	const rows = [main(on(B)), fixer(on(B))], added = [];
	assert.deepEqual((await fixesOf(rows)).map((data) => data.dataVersion), [28, 28]);
	const [test] = await testsOf(rows);
	await enqueueMainCheckJob({ add: async (_name, data) => void added.push(data) }, test, "main-works-1");
	assert.deepEqual([added[0].dataVersion, added[0].loginsAsked], [JOB_DATA_FIELD_VERSIONS.mainCheck, on(B).logins]);
});

test("a question about main holds no login: the run it names only tested main", async () => {
	const w = await host();
	await w.pin("main-works-1", on(B).logins);
	const uses = async (asker) => {
		const record = { askedRunId: "main-works-1", asker: { flow: "mend", askedRunId: "main-works-1", ...asker } };
		const usesOf = makeLoginUses({ redis: w.redis, queues: async () => [], machines: async () => [], questions: () => ({ openIds: async () => ({ ok: true, ids: ["q"], total: 1 }), readMany: async () => ({ ok: true, records: new Map([["q", record]]) }) }), approvals: () => ({ open: async () => ({ ok: true, requestIds: [], more: 0 }) }), folderTasks: () => ({ rows: async () => [] }) });
		return usesOf({ provider: "openai", id: B }, { bindings: {} });
	};
	assert.deepEqual(await uses({ main: "works", mainSince: NOW }), { uses: [], unread: [] });
	assert.deepEqual(await uses({}), { uses: [{ kind: "run", name: "main-works-1" }], unread: [] });
});

// Issue #1268: what a learning automation starts by itself. dispatcher-start.mjs builds the forge job from `driveRunFields`; a read-only look
// is a watch job, which finds its rule by name at pickup as every other watch job does.
test("what a learning automation starts takes the listed automation's own login, and its plan's credit only where that row is marked", async () => {
	const upgrade = (run) => entry({ flow: "up", ...run }, { type: "label", any: ["pi-upgrade"] });
	const started = { startedBy: "dispatcher", dispatcherStart: { dispatcher: "release-watch", workflow: "a".repeat(32), step: 1, id: "b".repeat(32) } };
	// A watch rule names no login and takes no credit: a look runs on its project's login or the default, whoever started it.
	const look = { on: { type: "watch", id: "deep-look", source: "prod", match: { labels: { kind: ["deep-look"] } }, fingerprint: ["service"], minCount: 1, window: "1m", cooldown: "30m", maxPerDay: 50 }, run: { kind: "local", mode: "investigate", folder: "/srv/shop", flow: "review", task: "Look.", provider: "openai", model: "gpt-6.1-sol", maxCostUsd: "0.30" } };
	for (const run of [on(B), {}, { planCredit: true, maxCostUsd: "1.00" }]) {
		const row = upgrade(run);
		const built = driveRunFields(load([row])[0].run, load([row])[0].on, "org/repo");
		assert.deepEqual(built.loginsAsked, run.logins, "it says what the automation names");
		const data = { kind: "github", repo: "org/repo", target: { type: "issue", number: 5, title: "t", body: "b" }, ...built, ...started, trigger: { event: "issues", action: "dispatcher", deliveryId: "d1", sender: {}, matched: { index: 0, type: "label" } } };
		const path = join(tempDir("starts-logins-"), "triggers.json");
		const watching = { version: 25, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } } };
		writeFileSync(path, JSON.stringify({ ...watching, triggers: [row, fixer(on(A)), look] }));
		assert.deepEqual(makeFindLogins({ triggersPath: path })(data), { logins: run.logins });
		assert.equal(makeFindPlanCredit({ triggersPath: path })(data), run.planCredit === true ? true : null);
		const watch = { kind: "watch", watch: { findingId: "c".repeat(64), ruleId: "deep-look", phase: "start", start: { dispatcher: "release-watch", workflow: "a".repeat(32), id: "b".repeat(32) } } };
		const ordinary = { kind: "watch", watch: { findingId: "c".repeat(64), ruleId: "deep-look", phase: "action" } };
		for (const job of [watch, ordinary]) {
			assert.deepEqual(makeFindLogins({ triggersPath: path })(job), {}, job.watch.phase);
			assert.equal(makeFindPlanCredit({ triggersPath: path })(job), null, job.watch.phase);
		}
	}
});
