import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { defaultHostGit } from "../src/host-clone.mjs";
import { FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { makeProcessor } from "../src/index.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { enqueueTaskDraftJob, makeQueue } from "../src/queue.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";
import { parsePauseWindows, pauseHoldOf } from "../src/pause-windows.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";
import { TASK_DRAFTS_DAY, TASK_DRAFTS_IN_HAND, TASK_DRAFT_CAP_MICROS, TASK_DRAFT_RUN_MS, TASK_DRAFT_WAIT_MS, makeTaskDrafts, taskDraftJobId } from "../src/task-draft.mjs";
import { makeTaskDraftRuntime } from "../src/task-draft-runtime.mjs";
import { readTaskDraft } from "../../image/runner/src/task-draft.mjs";
import { makeDraftFolder } from "../src/folder-look.mjs";
import { FOLDER_TASK_AGREE_MS, makeFolderTaskTaker } from "../src/folder-task-taker.mjs";
import { neverOnCredit } from "../src/plan-credit.mjs";
import { folderSite, git as gitIn, put } from "./helpers/folder-site.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1358 part 2 (REQ-TASK-DRAFT, DES-TASK-DRAFT), over a real Valkey, a real BullMQ queue, the worker's own processor and a
// real git fetch, with a stand-in for the container: one press buys one draft, whatever is pressed twice, lost or dies, and all
// of its cap is held before it starts. No model is called.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the task draft tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const MEMBER = "github:acme/web";
const START = Date.UTC(2026, 11, 13, 12);
const WORDS = "The export button can be clicked twice. Show that it is busy.";
const SECRET = "worker-secret-0123456789";
const DRAFT = { title: "Show that an export is busy", body: "src/export.js starts a second export on a second click.", doneWhen: ["A second click does nothing"], automation: "automation-2" };
const FILE = { triggers: [{ on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "tidy", task: "x" } }, { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } }, { on: { type: "label", any: ["pi:ui"] }, run: { kind: "gitlab", flow: "ui" } }] };

/** A runner that hands in this draft, its digest signed. */
const hands = (draft) => async (prepared) => {
	const text = JSON.stringify({ version: 1, ...draft });
	writeFileSync(join(prepared.outboxDir, "task-draft.json"), text);
	prepared.answerDraftDigest = createHash("sha256").update(text).digest("hex");
};
async function world(t) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-td-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-td-${randomUUID()}`;
	const root = tempDir("task-draft-");
	const w = { at: START, queue, redis, root, events: [], records: [], logs: [], members: [MEMBER], text: JSON.stringify(FILE), capMicros: TASK_DRAFT_CAP_MICROS, agent: null, exit: {}, gate: null, roots: [], perHour: 4 };
	w.projects = () => [{ id: "web", members: w.members }, { id: "api", members: ["github:acme/api"] }];
	t.after(async () => {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const origin = join(root, "origin");
	mkdirSync(join(origin, "src"), { recursive: true });
	const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: origin, encoding: "utf8" }).trim();
	writeFileSync(join(origin, "src/export.js"), "export function exportRows() {}\n");
	git("init", "-q", "-b", "trunk");
	git("add", "-A");
	git("commit", "-q", "-m", "one");
	w.sha = git("rev-parse", "HEAD");
	w.origin = origin;
	const now = () => w.at;
	w.drafts = makeTaskDrafts({ redis, now, key: prefix });
	w.ask = (over = {}, opts) => w.drafts.add({ project: "web", member: MEMBER, by: "ops", provider: "openai", model: "gpt-x", capMicros: TASK_DRAFT_CAP_MICROS, words: WORDS, ...over }, opts);
	w.runtime = (host = "mini1") => makeTaskDraftRuntime({
		drafts: w.drafts, host, capMicros: w.capMicros, ...(w.picturesCapMicros && { picturesCapMicros: w.picturesCapMicros, pictures: w.pictures }), log: (event, fields) => w.logs.push({ event, ...fields }),
		projects: () => w.projects(), readTriggers: () => ({ text: w.text, path: "/t.json" }),
		mint: async (repo, kind) => { w.events.push(`mint ${kind} ${repo}`); if (w.mintFails) throw new Error("no"); return "read-token"; }, remoteUrlFor: () => w.origin, redact: publishRedactor([SECRET]),
		folderOf: (at) => makeDraftFolder({ projects: () => w.projects(), roots: w.roots, perHour: w.perHour })(at), scratchRoot: join(root, "changes"),
		// The hardened clone allows https alone; this test's origin is a folder.
		git: (cwd, args, opts) => defaultHostGit(cwd, args, { ...opts, env: { ...opts.env, GIT_ALLOW_PROTOCOL: "file" } }),
	});
	/** The worker's processor, with what each step did in `events`. Its ledgers are keys of this test. */
	const ledger = new Proxy({}, { get: (_, name) => async (first, ...args) => {
		if (name === "eval") {
			const count = Number(args[0]);
			return redis.eval(first, count, ...args.slice(1, 1 + count).map((k) => `${prefix}:l:${k}`), ...args.slice(1 + count));
		}
		if (name === "incrby" && Number(args[0]) > 0) { w.events.push(`reserve ${args[0]}`); w.ledgerKey = `${prefix}:l:${first}`; }
		return typeof redis[name] === "function" ? redis[name](typeof first === "string" ? `${prefix}:l:${first}` : first, ...args) : undefined;
	} });
	w.processor = (host = "mini1") => {
		const taskDrafts = w.runtime(host);
		return makeProcessor({ redis: ledger, now, projects: () => w.projects(), getSettings: () => ({ provider: "anthropic", model: "other", maxTurns: 30, concurrency: 1, dailyCap: 10, dailyCostUsd: "1", maxCostUsd: "5", ...w.settings }), ...w.more, cancelJob() {}, stopContainer() {}, cancelPollMs: 60000, recordRun: (args) => w.records.push(buildRecord(args)), deps: {
			taskDrafts,
			imagePreflight: async () => ({ ok: true, piVersion: "1.9.0", capabilities: ["taskDraft", "exitAuth", "costCap", "modelPolicy", ...(w.capabilities ?? [])] }),
			checkProviderCredential: async (job) => { w.events.push(`credential ${job.provider}`); return { ok: true }; }, checkModelsKnown: () => ({ ok: true }),
			mintToken: async () => assert.fail("a draft has no forge token"), isDefaultBranchProtected: async () => assert.fail("nor a branch to protect"),
			prepareWorkspace: makePrepareWorkspace({ jobsDir: join(root, "jobs"), forgeFor: () => ({ host: {} }), taskDrafts }),
			async runContainer({ job, prepared, token }) {
				w.events.push("container");
				w.ran = { job, prepared, token, files: readdirSync(prepared.workspace), prompt: readFileSync(join(prepared.jobDir, "prompt.md"), "utf8"), input: readTaskDraft({ path: join(prepared.jobDir, "task-draft.json") }), shown: readdirSync(prepared.jobDir).filter((name) => name.startsWith("task-picture-")).sort().map((name) => readFileSync(join(prepared.jobDir, name), "utf8")) };
				if (w.gate) await w.gate();
				if (w.agent) await w.agent(prepared);
				if (w.unsigned) delete prepared.answerDraftDigest;
				return { code: 0, aborted: false, turns: 2,
				// Every counter a runner writes: the cost is whole.
				tokens: { input: 10, output: 3, total: 13, cost: 0.012, metered: true, calls: 2, costCapMicros: job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])) }, usage: { models: [], truncated: 0 }, exitLineCode: 0, exitAuth: "verified", ...w.exit };
			},
			collectChain: async () => assert.fail("a draft queues nothing"), collectPlan: async () => assert.fail("nor changes anything"), comment: async () => assert.fail("nor says a word anywhere"), cleanup: async (prepared) => { w.cleaned = prepared.jobDir; },
		} });
	};
	w.agent = hands(DRAFT);
	/** A confirm: the words kept and their one job queued. */
	w.press = async (over, opts) => {
		const got = await w.ask(over, opts);
		if (got.outcome === "added") await enqueueTaskDraftJob(queue, { id: got.draft.id });
		return got;
	};
	w.run = async (id, host) => w.processor(host)(await queue.getJob(taskDraftJobId(id)), "token", new AbortController().signal);
	w.bought = () => w.events.filter((e) => e === "container").length;
	return w;
}

test("a press becomes one read-only job on the model the person was told of: its repository's newest commit, its whole cap held first, the draft kept and nothing said anywhere", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	const queued = await w.queue.getJob(taskDraftJobId(draft.id));
	assert.deepEqual([queued.data, queued.opts.attempts], [{ kind: "task-draft", taskDraft: { id: draft.id }, dataVersion: 24 }, 1], "a reference, one attempt, and an older worker leaves it");
	const result = await w.run(draft.id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events]));
	const { job, prepared, token, files, prompt, input } = w.ran;
	assert.deepEqual([job.provider, job.model, job.models, job.maxCostMicros, job.maxTurns, job.packages, token], ["openai", "gpt-x", ["openai/gpt-x"], 50_000, 1, false, null]);
	assert.deepEqual([files, prepared.workspaceReadOnly, prepared.sha, existsSync(join(prepared.workspace, ".git"))], [["src"], true, w.sha, false], "the newest commit's files, and no history or remote");
	assert.deepEqual([prompt, input], ["", { repo: "acme/web", words: WORDS, automations: [{ key: "automation-2", flow: "frontend-fix" }] }], "its own forge's automations alone, and no prompt: the rules are the runner's");
	assert.deepEqual(w.events, ["credential openai", "mint github acme/web", "reserve 50000", "container"], "the whole cap is held before the container starts");
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 12_000, "and given back down to what was used");
	const kept = await w.drafts.read(draft.id);
	const { automation: _key, ...words } = DRAFT;
	assert.deepEqual([kept.state, kept.title, kept.body, kept.doneWhen, kept.automation.index, kept.costMicros], ["drafted", words.title, words.body, words.doneWhen, 1, 12_000]);
	assert.equal(w.cleaned, prepared.jobDir);
	const record = w.records.at(-1);
	assert.deepEqual([record.purpose, record.kind, record.target, record.outcome, record.project], ["task-draft", "local", null, "completed", "web"], "on the project whose repository it read");
	for (const text of [JSON.stringify(w.records), JSON.stringify(w.logs)]) assert.ok(!/clicked twice|second export/.test(text), "no word of it in a record or a log line");
});

test("the same words are one draft: two presses at once, a second tab, a lost answer; another is bought only by who saw it end, once", { skip }, async (t) => {
	const w = await world(t);
	const two = await Promise.all([w.press(), w.press()]);
	assert.deepEqual(two.map((p) => p.outcome).sort(), ["added", "same"]);
	const { id } = two.find((p) => p.outcome === "added").draft;
	assert.equal(two.find((p) => p.outcome === "same").id, id);
	assert.deepEqual([(await w.press({ by: "other" })).id, (await w.press({}, { again: id })).id], [id, id], "whoever presses, and one still at it is not asked for again");
	await w.run(id);
	assert.equal((await w.press()).id, id, "its answer was lost: the draft there is");
	const again = await Promise.all([w.press({}, { again: id }), w.press({}, { again: id })]);
	assert.deepEqual(again.map((p) => p.outcome).sort(), ["added", "same"], "two tabs that both ask for another buy one");
	const next = again.find((p) => p.outcome === "added").draft.id;
	assert.equal((await w.press({}, { again: id })).id, next, "a tab that still shows the first gets the second");
	assert.equal(w.bought(), 1);
	assert.notEqual((await w.press({ words: "Other words" })).draft.id, next);
	assert.notEqual((await w.press({ member: "github:acme/api" })).draft.id, next);
});

test("a job picked up twice buys once: a worker that died, one that was only slow, and a job that is there again after its draft ended", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	let go;
	const reached = new Promise((resolve) => { w.gate = () => { resolve(); return new Promise((r) => { go = r; }); }; });
	const slow = w.run(draft.id, "mini1");
	await reached;
	w.gate = null;
	const second = await w.run(draft.id, "mini2");
	assert.deepEqual([second.reason, second.budgetReserved, w.bought()], ["task-draft-not-needed", false, 1], "mini1 is still at it, or died: neither is bought again");
	assert.equal(w.events.filter((e) => e.startsWith("mint")).length, 1, "nor is its repository read again");
	assert.equal((await w.drafts.read(draft.id)).state, "running");
	w.at += TASK_DRAFT_RUN_MS + 1;
	assert.equal((await w.drafts.read(draft.id)).state, "lost", "nobody said how it ended");
	go();
	assert.equal((await slow).outcome, "completed");
	assert.deepEqual([(await w.drafts.read(draft.id)).state, (await w.drafts.read(draft.id)).costMicros], ["drafted", 12_000], "it was only slow, and it was paid for");
	assert.equal((await w.run(draft.id, "mini2")).reason, "task-draft-not-needed");
	assert.equal(w.bought(), 1);
});

test("two workers that resolved the same draft: one begins it", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	const [a, b] = [w.runtime("mini1"), w.runtime("mini2")];
	const data = { kind: "task-draft", taskDraft: { id: draft.id } };
	const [one, two] = [(await a.resolve(data)).data, (await b.resolve(data)).data];
	assert.equal(neverOnCredit(one), true, "a plan's included credit pays for no draft");
	assert.deepEqual((await Promise.all([a.begin(one), b.begin(two)])).sort(), [false, true]);
	const stored = JSON.parse(JSON.stringify(one));
	assert.deepEqual([stored.taskDraft, JSON.stringify(stored).includes("clicked")], [{ id: draft.id }, false], "a deferral keeps the id, never the words");
});

test("what is refused before it starts costs nothing and says why: the project, the setting, a key in the words, the repository", { skip }, async (t) => {
	const w = await world(t);
	const ends = async (change, over = {}) => {
		const { draft } = await w.press({ words: `words ${randomUUID()}`, ...over });
		const undo = change();
		const result = await w.run(draft.id);
		undo?.();
		const kept = await w.drafts.read(draft.id);
		return [result.outcome, kept.state, kept.why, kept.costMicros];
	};
	const set = (key, value) => () => { const was = w[key]; w[key] = value; return () => { w[key] = was; }; };
	assert.deepEqual(await ends(set("members", [])), ["policy", "failed", "changed", 0]);
	assert.deepEqual(await ends(set("capMicros", 0)), ["policy", "failed", "changed", 0]);
	assert.deepEqual(await ends(() => {}, { words: `use ${SECRET} to sign in` }), ["policy", "failed", "secret", 0]);
	assert.deepEqual(await ends(set("mintFails", true)), ["policy", "failed", "repository", 0]);
	assert.deepEqual(await ends(set("origin", "/nowhere/at/all")), ["policy", "failed", "repository", 0]);
	assert.deepEqual([w.bought(), w.events.filter((e) => e.startsWith("reserve"))], [0, []]);
	// A limit with no room, in dollars and in jobs: what was held for the look is given back, and nothing was bought.
	assert.deepEqual(await ends(set("settings", { dailyCostUsd: "0.01" })), ["policy", "failed", "budget", 0]);
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 0);
	const one = set("settings", { weeklyCap: 1 });
	assert.deepEqual([(await ends(one))[1], await ends(one)], ["drafted", ["policy", "failed", "budget", 0]]);
	assert.equal(w.bought(), 1);
	// Without the triggers file a draft is a draft: it proposes no automation.
	const { draft } = await w.press();
	w.text = "{";
	w.agent = hands({ ...DRAFT, automation: null });
	await w.run(draft.id);
	const kept = await w.drafts.read(draft.id);
	assert.deepEqual([kept.state, kept.automation], ["drafted", undefined]);
});

test("a draft that fails leaves none, and says how it ended and what it cost where that is known", { skip }, async (t) => {
	const w = await world(t);
	const ends = async (change) => {
		const was = { agent: w.agent, exit: w.exit, unsigned: w.unsigned, gate: w.gate };
		const { draft } = await w.press({ words: `words ${randomUUID()}` });
		Object.assign(w, change);
		await w.run(draft.id).catch(() => {});
		Object.assign(w, was);
		const { state, why, title, costMicros } = await w.drafts.read(draft.id);
		return [state, why, title, costMicros];
	};
	assert.deepEqual(await ends({ agent: async () => {} }), ["failed", "no-draft", undefined, 12_000], "it only talked");
	assert.deepEqual(await ends({ unsigned: true }), ["failed", "no-draft", undefined, 12_000], "a file no signed line names");
	assert.deepEqual(await ends({ agent: hands({ ...DRAFT, automation: "automation-1" }) }), ["failed", "no-draft", undefined, 12_000], "an automation it was not offered");
	assert.deepEqual(await ends({ exit: { code: 2, exitLineCode: 2, exitReason: "cost-cap" } }), ["failed", "cap", undefined, 12_000]);
	// A call that was billed more than the most it was weighed at: the runner stops there, and what it said of the sum does not hold.
	const past = { tokens: { input: 10, output: 3, total: 13, cost: 0.07, metered: true, calls: 1, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])), boundExceeded: 1 } };
	assert.deepEqual(await ends({ exit: { code: 2, exitLineCode: 2, exitReason: "cost-cap", ...past } }), ["failed", "bound", undefined, 70_000]);
	assert.equal(w.records.at(-1).tokens.boundExceeded, 1, "and the run's record has it");
	assert.deepEqual(await ends({ exit: past }), ["failed", "bound", undefined, 70_000], "a draft that came with it is not kept either");
	const thrown = await ends({ exit: { code: 1, exitLineCode: 1 } });
	assert.deepEqual(thrown.slice(0, 3), ["failed", "stopped", undefined], "one attempt: it is not tried again");
	const held = async () => Number(await w.redis.get(w.ledgerKey));
	const before = await held();
	assert.deepEqual(await ends({ gate: async () => { throw new InfraRetry("the runtime could not start it", { reason: "container-never-started" }); } }), ["failed", "stopped", undefined, 0], "a container that never started cost nothing");
	assert.deepEqual(await ends({ exit: { code: 125, exitLineCode: null, tokens: null, usage: null, turns: null } }), ["failed", "stopped", undefined, 0], "nor did one the runtime refused, by its exit");
	assert.equal(await held(), before, "and its reserve was given back whole");
	assert.deepEqual(await ends({ gate: async () => { throw new Error("the worker broke"); } }), ["failed", "stopped", undefined, undefined], "one that did start may have, so nothing is said of it");
});

test("that the runner kept something from the model stays on the record, and nothing is said where it kept nothing", { skip }, async (t) => {
	const w = await world(t);
	w.agent = hands({ ...DRAFT, heldBack: true });
	const held = (await w.press({ words: "one" })).draft;
	await w.run(held.id);
	const kept = await w.drafts.read(held.id);
	assert.deepEqual([kept.state, kept.title, kept.heldBack], ["drafted", DRAFT.title, true]);
	w.agent = hands(DRAFT);
	const plain = (await w.press({ words: "two" })).draft;
	await w.run(plain.id);
	assert.equal(Object.hasOwn(await w.drafts.read(plain.id), "heldBack"), false);
});

test("a key of this worker's in a draft is not kept", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	w.agent = hands({ ...DRAFT, body: `The key is ${SECRET}.` });
	await w.run(draft.id);
	assert.equal((await w.drafts.read(draft.id)).body, "The key is [redacted].");
});

test("the deployment's cap where it is lower now, and the confirmed one where it is not", { skip }, async (t) => {
	const w = await world(t);
	for (const [set, cap] of [[20_000, 20_000], [900_000, TASK_DRAFT_CAP_MICROS]]) {
		const { draft } = await w.press({ words: `words ${set}` });
		w.capMicros = set;
		await w.run(draft.id);
		assert.equal(w.ran.job.maxCostMicros, cap);
	}
});

test("bounds: so many at once and so many a day, over every person and tab; a refused press is not counted", { skip }, async (t) => {
	const w = await world(t);
	for (let i = 0; i < TASK_DRAFTS_IN_HAND; i += 1) assert.equal((await w.ask({ words: `w${i}` })).outcome, "added");
	for (let i = 0; i < 3; i += 1) assert.equal((await w.ask({ words: "one more" })).outcome, "busy");
	let counted = TASK_DRAFTS_IN_HAND;
	while (counted < TASK_DRAFTS_DAY) {
		w.at += TASK_DRAFT_WAIT_MS + 1;
		const got = await w.ask({ words: `w${counted}` });
		assert.equal(got.outcome, "added", String(counted));
		counted += 1;
	}
	w.at += TASK_DRAFT_WAIT_MS + 1;
	assert.equal((await w.ask({ words: "past the day's" })).outcome, "day");
	w.at += 24 * 60 * 60_000;
	assert.equal((await w.ask({ words: "a day later" })).outcome, "added");
});

test("one nobody took in time is not bought later, nor one a person stopped; one that began is stopped as a run is", { skip }, async (t) => {
	const w = await world(t);
	const late = (await w.press()).draft.id;
	w.at += TASK_DRAFT_WAIT_MS + 1;
	assert.equal((await w.run(late)).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(late)).state, "expired");
	const stopped = (await w.press({ words: "stop me" })).draft.id;
	assert.equal(await w.drafts.stop(stopped), "stopped");
	assert.equal((await w.run(stopped)).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(stopped)).state, "stopped");
	const begun = (await w.press({ words: "begun" })).draft.id;
	await w.drafts.begin(begun, "mini1");
	assert.deepEqual([await w.drafts.stop(begun), (await w.drafts.read(begun)).state, await w.drafts.stop(stopped), await w.drafts.stop("x")], ["running", "running", null, null]);
	assert.equal(w.bought(), 0);
});

test("the one step that buys it holds where both workers are past every check, and a stop while the repository is fetched is in time", { skip }, async (t) => {
	const w = await world(t);
	const runtime = w.runtime;
	let wait = 2, reached = 0, open, before = async () => {};
	const both = new Promise((resolve) => { open = resolve; });
	// Both have resolved it and fetched the repository before either goes on.
	w.runtime = (host) => { const made = runtime(host); return { ...made, prepare: async (...args) => { const out = await made.prepare(...args); reached += 1; if (reached === wait) open(); await both; await before(); return out; } }; };
	const { draft } = await w.press();
	const ended = await Promise.all([w.run(draft.id, "mini1"), w.run(draft.id, "mini2")]);
	assert.deepEqual(ended.map((r) => r.reason ?? r.outcome).sort(), ["completed", "task-draft-not-needed"]);
	assert.deepEqual([w.bought(), w.events.filter((e) => e.startsWith("reserve"))], [1, ["reserve 50000"]], "one container and one reserve");
	assert.equal((await w.drafts.read(draft.id)).state, "drafted", "the one that came second changes nothing of it");
	wait = reached + 1;
	const next = (await w.press({ words: "second" })).draft;
	before = () => w.drafts.stop(next.id);
	assert.equal((await w.run(next.id)).reason, "task-draft-not-needed");
	assert.deepEqual([w.bought(), (await w.drafts.read(next.id)).state], [1, "stopped"]);
});

test("a worker that breaks before it began says that nothing was spent", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	w.more = { getSettings: () => { throw new Error("the settings file could not be read"); } };
	await w.run(draft.id).catch(() => {});
	const kept = await w.drafts.read(draft.id);
	assert.deepEqual([kept.state, kept.why, kept.startedAt, kept.costMicros, w.bought()], ["failed", "stopped", undefined, 0, 0]);
});

test("an applied split counts a draft on its project and on its repository's own share of it", { skip }, async (t) => {
	const { scopeRef } = await import("../src/priorities.mjs");
	const split = (allocations, share) => ({ allocation: { current: () => ({ envelope: { window: "day", totalMicros: 1_000_000, floors: { web: 0, _other: 0 } }, digest: "d" }), reconcile: async () => ({ state: { allocations, repos: share === undefined ? {} : { web: { [scopeRef(MEMBER)]: share } } } }) } });
	for (const [name, more, bought] of [
		["room in both", split({ web: 500_000, _other: 0 }, 500_000), 1],
		["none in the project's", split({ web: 10_000, _other: 900_000 }), 0],
		["none in the repository's share of it", split({ web: 500_000, _other: 0 }, 10_000), 0],
		["none in what is for no project, which is not its", split({ web: 500_000, _other: 0 }), 1],
	]) {
		const w = await world(t);
		w.more = more;
		const { draft } = await w.press();
		const result = await w.run(draft.id);
		assert.deepEqual([w.bought(), result.outcome], [bought, bought === 1 ? "completed" : "policy"], `${name}: ${result.reason}`);
		if (bought === 0) assert.deepEqual([(await w.drafts.read(draft.id)).why, (await w.drafts.read(draft.id)).costMicros], ["budget", 0], name);
	}
});

test("a pause window on everything or on its repository holds a draft, and one on another does not", { skip }, async (t) => {
	for (const [scope, holds] of [["*", true], ["acme/web", true], ["github:acme/web", true], ["gitlab:acme/web", false], ["acme/api", false]]) {
		const w = await world(t);
		const windows = parsePauseWindows(JSON.stringify({ windows: [{ scope, from: "00:00", to: "23:59", tz: "UTC" }] }), "/p.json");
		w.more = { pauseHold: (job, at) => pauseHoldOf(windows, job, at) };
		const { draft } = await w.press();
		const job = await w.queue.getJob(taskDraftJobId(draft.id));
		const moved = [];
		job.moveToDelayed = async (until) => { moved.push(until); };
		const got = await w.processor()(job, "token", new AbortController().signal).catch((error) => error.name);
		assert.deepEqual([moved.length > 0, w.bought(), (await w.drafts.read(draft.id)).state], holds ? [true, 0, "pending"] : [false, 1, "drafted"], `${scope}: ${JSON.stringify(got)}`);
		if (holds) assert.ok(!JSON.stringify(job.data).includes("clicked twice"), "what is put back names the draft, never the words");
	}
});

test("a draft counts on its project and on its repository: their money and their runs a day, but no slot of theirs holds it", { skip }, async (t) => {
	const limited = async (row) => {
		const w = await world(t);
		const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [row] }), "/l.json");
		w.more = { scopedLimits: () => limits };
		const ends = [];
		for (const words of ["one", "two"]) {
			const { draft } = await w.press({ words });
			await w.run(draft.id);
			const kept = await w.drafts.read(draft.id);
			ends.push(kept.state === "failed" ? `${kept.why} ${kept.costMicros}` : kept.state);
		}
		return [ends, w.records.at(-1).project];
	};
	for (const scope of ["project:web", "github:acme/web", "acme/web"]) {
		assert.deepEqual(await limited({ scope, dayUsd: "0.06" }), [["drafted", "budget 0"], "web"], `${scope}: the second one's cap has no room left`);
		assert.deepEqual(await limited({ scope, day: 1 }), [["drafted", "budget 0"], "web"], scope);
	}
	assert.deepEqual(await limited({ scope: "project:api", dayUsd: "0.01", day: 1 }), [["drafted", "drafted"], "web"], "another project's row is another's");
	// A project that runs one job at a time, with one at it: a person is waiting for this one.
	const w = await world(t);
	w.more = { scopedLimits: () => parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "project:web", concurrent: 1 }] }), "/l.json"), inFlight: { tryAcquire: () => false, release() {} } };
	const { draft } = await w.press();
	assert.equal((await w.run(draft.id)).outcome, "completed");
	// What is refused before the pickup is the project's too.
	const gone = await world(t);
	const { draft: other } = await gone.press();
	gone.capMicros = 0;
	await gone.run(other.id);
	assert.deepEqual([gone.records.at(-1).reason, gone.records.at(-1).project], ["task-draft-not-needed", "web"]);
});

// ---- on a folder -------------------------------------------------------------------------------------------------------------

const skill = (may) => `---\nname: x\ndescription: x\n${may ? "ai-trigger: allow\n" : ""}---\nDo it.\n`;
/** A project with a folder, a person's work in it that is not committed, and the host that has it. */
async function onFolder(t, files = {}) {
	const w = await world(t);
	const site = folderSite({ "README.md": "# The site\n", "index.html": "<h1>Home</h1>\n", ".gitignore": "dist/\n", ".pi/skills/tidy/SKILL.md": skill(true), ".pi/skills/pages/SKILL.md": skill(true), ".pi/skills/mine/SKILL.md": skill(false), ...files });
	Object.assign(w, { folder: site.folder, site, members: [site.folder], roots: [site.root] });
	w.queued = [];
	w.taker = (host, over = {}) => makeFolderTaskTaker({
		tasks: { rows: async () => [], now: async () => w.at }, host, projects: () => w.projects(), roots: w.roots, perHour: w.perHour, queueName: w.queue.name, changesDir: join(w.root, `changes-${host}`), now: () => w.at,
		drafts: w.drafts, enqueueDraft: async (queue, draft) => { w.queued.push(`${host} ${draft.id}`); return enqueueTaskDraftJob(w.queue, draft); }, ...over,
	});
	w.askFolder = async (over = {}) => (await w.ask({ member: site.folder, ...over })).draft;
	/** Asked for and in line, whoever put it there. */
	w.inLine = async (over) => { const draft = await w.askFolder(over); await enqueueTaskDraftJob(w.queue, { id: draft.id }); return draft; };
	return w;
}

test("on a folder: its host puts the draft in line, pi gets the last commit and the folder's own skills, and nothing that is not committed", { skip }, async (t) => {
	const w = await onFolder(t);
	put(w.folder, "index.html", "<h1>Not committed</h1>\n");
	put(w.folder, "notes.txt", "not committed either\n");
	put(w.folder, "dist/out.js", "built\n");
	put(w.folder, "staged.txt", "staged\n");
	gitIn(w.folder, "add", "staged.txt");
	const before = gitIn(w.folder, "status", "--porcelain", "-uall", "--ignored");
	const { id } = await w.askFolder();
	assert.equal(await w.queue.getJob(taskDraftJobId(id)), undefined, "the press alone queues nothing: no other machine has the folder");
	const taker = w.taker("mini1");
	await taker.tick();
	await taker.tick();
	assert.deepEqual([w.queued, (await w.drafts.read(id)).state, (await w.drafts.read(id)).host], [[`mini1 ${id}`], "pending", "mini1"]);
	w.agent = hands({ ...DRAFT, automation: "automation-1" });
	const result = await w.run(id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events, w.logs]));
	const { job, prepared, files, input, token } = w.ran;
	assert.deepEqual(files.sort(), [".gitignore", ".pi", "README.md", "index.html"], "the last commit: no new file, no staged one, nothing git ignores, and no .git");
	assert.equal(readFileSync(join(prepared.workspace, "index.html"), "utf8"), "<h1>Home</h1>\n");
	assert.deepEqual(input, { repo: "site", words: WORDS, automations: [{ key: "automation-1", flow: "pages" }, { key: "automation-2", flow: "tidy" }] }, "its name and not where it is, and the skills that may be started from here");
	assert.deepEqual([prepared.workspaceReadOnly, prepared.sha, token, job.maxCostMicros, job.maxTurns, job.packages], [true, w.site.sha, null, 50_000, 1, false]);
	assert.deepEqual(w.events, ["credential openai", "reserve 50000", "container"], "no token of a forge, and the whole cap held first");
	const kept = await w.drafts.read(id);
	assert.deepEqual([kept.state, kept.title, kept.skill, kept.automation, kept.costMicros], ["drafted", DRAFT.title, "pages", undefined, 12_000]);
	const record = w.records.at(-1);
	assert.deepEqual([record.purpose, record.kind, record.target, record.project], ["task-draft", "local", null, "web"], "on the folder's project");
	for (const text of [JSON.stringify(w.records), JSON.stringify(w.logs), JSON.stringify(job.taskDraft)]) assert.ok(!text.includes(w.folder) && !text.includes("clicked twice"), "and where it is, or a word of the person's, is in no record and no log line");
	assert.deepEqual([gitIn(w.folder, "status", "--porcelain", "-uall", "--ignored"), readdirSync(join(w.root, "changes"))], [before, []], "the folder is as it was, and nothing of the fetch is left");
});

test("one host puts a folder's draft in line: two at once, one that stopped in between, one without the folder, and one that may start nothing there", { skip }, async (t) => {
	const w = await onFolder(t);
	const one = await w.askFolder();
	await Promise.all([w.taker("mini1").tick(), w.taker("mini2").tick()]);
	assert.equal(w.queued.length, 1);
	// It claimed the draft and stopped before it queued the job: the same host queues it when it is back, and no other does.
	const two = await w.askFolder({ words: "two" });
	const broken = w.taker("mini1", { enqueueDraft: async () => { throw new Error("gone"); } });
	await broken.tick();
	assert.equal((await w.drafts.read(two.id)).host, "mini1");
	await w.taker("mini2").tick();
	// A taker that starts anew puts the one it claimed in line again, under the same id: whichever of the two won the first.
	assert.equal(new Set(w.queued).size, 1);
	await w.taker("mini1").tick();
	assert.ok(w.queued.includes(`mini1 ${two.id}`) && !w.queued.includes(`mini2 ${two.id}`));
	assert.deepEqual((await w.queue.getJobs(["waiting"])).map((job) => job.id).sort(), [one.id, two.id].map(taskDraftJobId).sort(), "one job each");
	// A host that does not have the folder never takes it; one that may start nothing there waits for another, then says why.
	const three = await w.askFolder({ words: "three" });
	await w.taker("mini3", { projects: () => [{ id: "web", members: ["/somewhere/else"] }] }).tick();
	await w.taker("mini4", { roots: [] }).tick();
	assert.equal((await w.drafts.read(three.id)).host, undefined);
	w.at += FOLDER_TASK_AGREE_MS;
	await w.taker("mini4", { roots: [] }).tick();
	assert.equal((await w.drafts.read(three.id)).host, "mini4");
	w.roots = [];
	assert.equal(w.bought(), 0);
	assert.equal((await w.run(three.id, "mini4")).reason, "task-draft-repository-unread");
	assert.deepEqual([(await w.drafts.read(three.id)).why, (await w.drafts.read(three.id)).costMicros, w.bought()], ["repository", 0, 0]);
});

test("a folder that is no place for a draft buys none: no commit, no git, a job that came to another machine, and one that left the project", { skip }, async (t) => {
	const w = await onFolder(t);
	const other = await w.inLine();
	const projects = w.projects;
	w.members = [w.folder];
	w.projects = () => [{ id: "web", members: ["/somewhere/else"] }];
	assert.equal((await w.run(other.id, "mini9")).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(other.id)).state, "pending", "a machine without the folder ends nothing: the one that has it may still take it");
	w.projects = projects;
	const bare = join(w.site.root, "bare");
	const empty = join(w.site.root, "empty");
	for (const dir of [bare, empty]) mkdirSync(dir);
	gitIn(empty, "init", "-q");
	w.members = [w.folder, bare, empty];
	for (const member of [bare, empty]) {
		const { id } = await w.inLine({ member, words: member });
		assert.equal((await w.run(id)).reason, "task-draft-repository-unread");
		assert.equal((await w.drafts.read(id)).why, "repository");
	}
	const left = await w.inLine({ words: "left" });
	await w.drafts.claim(left.id, "mini1");
	w.members = [];
	assert.equal((await w.run(left.id)).reason, "task-draft-not-needed");
	assert.deepEqual([(await w.drafts.read(left.id)).why, w.bought()], ["changed", 0]);
});

test("two folders whose paths differ in capitals are two places, and a repository still is one however it is spelled", { skip }, async (t) => {
	const w = await world(t);
	const at = (member) => w.ask({ member });
	assert.deepEqual([(await at("/srv/Site")).outcome, (await at("/srv/site")).outcome, (await at("/srv/site")).outcome], ["added", "added", "same"]);
	assert.deepEqual([(await at("github:acme/web")).outcome, (await at("github:Acme/Web")).outcome], ["added", "same"]);
	await assert.rejects(at("srv/site"), { code: "invalid" });
});

test("what a folder's host keeps its money and its windows by is the folder and its project", { skip }, async (t) => {
	const w = await onFolder(t);
	w.more = { scopedLimits: () => parseScopedLimits(JSON.stringify({ version: 1, limits: [{ scope: w.folder, day: 1 }] }), "/l.json") };
	const first = await w.inLine();
	const second = await w.inLine({ words: "two" });
	await w.run(first.id);
	await w.run(second.id);
	assert.deepEqual([(await w.drafts.read(first.id)).state, (await w.drafts.read(second.id)).state, (await w.drafts.read(second.id)).why], ["drafted", "failed", "budget"]);
});

/** Two pictures of a draft, and what a store with them answers. */
const PICTURES = ["ab", "cd"].map((x, i) => ({ id: `task-${x.repeat(16)}`, digest: x.repeat(32), type: i === 0 ? "image/jpeg" : "image/png", width: 40, height: 30, bytes: 6, ...(i === 0 && { says: "The spinner stays" }) }));
const bringing = (over = {}) => ({ bring: async (list) => ({ pictures: list.map((p, i) => ({ n: i + 1, type: p.type, says: p.says ?? null, gone: false, bytes: Buffer.from(`file ${i + 1}`), ...over[i + 1] })) }) });

test("issue #1697: a draft with pictures holds up to $0.15 and hands them to the runner as files beside its input; the draft says how many pi saw", { skip }, async (t) => {
	const w = await world(t);
	Object.assign(w, { picturesCapMicros: 150_000, pictures: bringing(), capabilities: ["taskDraftPictures"] });
	const { draft } = await w.ask({ pictures: PICTURES, capMicros: 150_000 });
	assert.equal(draft.v, 2, "an earlier release reads no such draft, so it drafts none without them");
	await enqueueTaskDraftJob(w.queue, { id: draft.id, pictures: true });
	assert.deepEqual((await w.queue.getJob(taskDraftJobId(draft.id))).data, { kind: "task-draft", taskDraft: { id: draft.id, pictures: true }, dataVersion: 37 });
	w.agent = hands({ ...DRAFT, pictures: { seen: 1, why: "cost" } });
	assert.equal((await w.run(draft.id)).outcome, "completed");
	assert.equal(w.ran.job.maxCostMicros, 150_000);
	assert.deepEqual(w.ran.input.pictures.map((p) => [p.type, p.says, Buffer.from(p.data, "base64").toString()]), [["image/jpeg", "The spinner stays", "file 1"], ["image/png", null, "file 2"]], "as the runner itself reads them");
	assert.deepEqual(w.ran.shown, ["file 1", "file 2"]);
	const kept = await w.drafts.read(draft.id);
	assert.deepEqual([kept.state, kept.saw, kept.sawWhy, kept.pictures], ["drafted", 1, "cost", PICTURES]);
	assert.equal(JSON.stringify([w.records, w.logs]).includes("spinner"), false);
	// The money for looking is for looking: a draft with none stops where any draft does, whatever its record asks for.
	const plain = await w.ask({ words: "Another", capMicros: 150_000 });
	await enqueueTaskDraftJob(w.queue, { id: plain.draft.id });
	w.agent = hands(DRAFT);
	await w.run(plain.draft.id);
	assert.equal(w.ran.job.maxCostMicros, TASK_DRAFT_CAP_MICROS);
});

test("issue #1697: a job image from before them drafts from the words alone and says so, and so does a draft whose pictures are gone", { skip }, async (t) => {
	for (const [what, over, want] of [
		["an older image", { capabilities: [] }, [0, "image", undefined]],
		["one is gone", { capabilities: ["taskDraftPictures"], pictures: bringing({ 1: { gone: true, bytes: null } }), said: { seen: 1 } }, [1, "gone", 1]],
		["both are gone", { capabilities: ["taskDraftPictures"], pictures: bringing({ 1: { gone: true, bytes: null }, 2: { gone: true, bytes: null } }) }, [0, "gone", undefined]],
		["they could not be read", { capabilities: ["taskDraftPictures"], pictures: { bring: async () => ({ error: "ECONNRESET" }) } }, [0, "unread", undefined]],
		["its model looks at none", { capabilities: ["taskDraftPictures"], said: { seen: 0, why: "model" } }, [0, "model", 2]],
		["a runner that says more than it was given", { capabilities: ["taskDraftPictures"], said: { seen: 9, why: "x" } }, [2, undefined, 2]],
	]) {
		const w = await world(t);
		Object.assign(w, { picturesCapMicros: 150_000, pictures: bringing(), ...over });
		const { draft } = await w.ask({ pictures: PICTURES, capMicros: 150_000 });
		await enqueueTaskDraftJob(w.queue, { id: draft.id, pictures: true });
		w.agent = hands({ ...DRAFT, ...(over.said && { pictures: over.said }) });
		assert.equal((await w.run(draft.id)).outcome, "completed", what);
		const kept = await w.drafts.read(draft.id);
		assert.deepEqual([kept.saw, kept.sawWhy, w.ran.input.pictures?.length], want, what);
	}
});

test("issue #1697: the same words with other pictures are another draft; a deployment's own amount holds for one with pictures too", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.ask({ pictures: PICTURES });
	assert.deepEqual([(await w.ask({ pictures: PICTURES })).outcome, (await w.ask({ pictures: PICTURES.slice(1) })).outcome, (await w.ask()).outcome], ["same", "added", "added"]);
	assert.equal((await w.drafts.read(draft.id)).pictures.length, 2);
	const { taskDraftCap, taskDraftPicturesCap } = await import("../src/task-draft.mjs");
	assert.deepEqual([{}, { PI_TASK_DRAFT_COST_USD: "0.02" }, { PI_TASK_DRAFT_COST_USD: "0" }].map((env) => [taskDraftCap(env), taskDraftPicturesCap(env)]), [[50_000, 150_000], [20_000, 20_000], [0, 0]]);
});
