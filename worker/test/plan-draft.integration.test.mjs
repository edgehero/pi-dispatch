import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";
import { makeProcessor } from "../src/index.mjs";
import { readPartsRepository } from "../src/parts-draft-read.mjs";
import { draftsBySubject } from "../src/parts-draft-runtime.mjs";
import { PLAN_DRAFT_WAIT_MS, makePlanDrafts, planDraftAsk, planDraftJobId } from "../src/plan-draft.mjs";
import { makePlanDraftRuntime } from "../src/plan-draft-runtime.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { enqueuePlanDraftJob, makeQueue } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { readPlanDraft } from "../../image/runner/src/plan-draft.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1707 (INT-PLAN-DRAFTS) over a real git server on loopback, a real Valkey, a real BullMQ queue and the worker's own processor, with a
// stand-in for the container: one press buys one draft of a goal's tasks, from the goal, the folders and the READMEs of the project's repositories. No model is called.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the plan draft tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const START = Date.UTC(2026, 11, 27, 12);
const SECRET = "worker-secret-0123456789", TOKEN = "read-token-0123456789";
const [WEB, API] = ["github:acme/web", "forgejo:acme/api"];
const root = tempDir("plan-git-");
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "sam", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "sam", GIT_COMMITTER_EMAIL: "t@t" } });
function commit(name, files) {
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	git(dir, "init", "-q", "-b", "main");
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", "x", "--allow-empty");
}
commit("web", { "README.md": `# A shop ${SECRET}\n`, "src/checkout/pay.js": "PAY-SOURCE", "src/login/form.js": "x", [`src/${SECRET}/x.js`]: "x" });
commit("api", { "invoices/new.js": "x" });
commit("bare", {});
let server = null;
after(() => server?.close());
const forge = async () => (server ??= await serveGit(root, { token: TOKEN }));
/** Each read in a folder of its own: one sweeps away what stands there for an hour, and with `Date` ahead of the disk's clock (shift-clock.mjs) that is the read beside it. */
const readApart = (given) => readPartsRepository({ ...given, tmp: tempDir("plan-tmp-") });

const GOAL = "Customers can pay with a saved card.";
const TASKS = [
	{ title: "Keep a card", repo: "repo-2", needs: [], days: 3, text: "Store what the bank gives back.", done: ["A card is kept"] },
	{ title: "Pay with it", repo: "repo-1", needs: [1], days: null, text: "Show the kept card at the checkout.", done: [] },
];
const DRAFTED = [
	{ title: "Keep a card", member: API, needs: [], text: "Store what the bank gives back.\n\nDone when\n- A card is kept", days: 3 },
	{ title: "Pay with it", member: WEB, needs: [1], text: "Show the kept card at the checkout." },
];
const hands = (tasks) => async (prepared) => {
	const text = JSON.stringify({ version: 1, tasks });
	writeFileSync(join(prepared.outboxDir, "plan-draft.json"), text);
	prepared.answerDraftDigest = createHash("sha256").update(text).digest("hex");
};

async function world(t, { cap = 50_000 } = {}) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-pl-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-pl-${randomUUID()}`;
	const jobs = tempDir("plan-draft-");
	const at = await forge();
	const w = { at: START, cap, queue, redis, events: [], records: [], logs: [], minted: [], exit: {}, projects: [{ id: "shop", name: "Acme shop", members: [WEB, API] }], names: { "acme/web": "web", "acme/api": "api" } };
	t.after(async () => {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const now = () => w.at;
	w.drafts = makePlanDrafts({ redis, now, key: `${prefix}:d` });
	const plans = makePlanDraftRuntime({
		drafts: w.drafts, projects: () => w.projects, capMicros: w.cap, host: "mini1", log: (event, fields) => w.logs.push({ event, ...fields }),
		mint: async (repo, kind) => { w.minted.push(`${kind}:${repo}`); return TOKEN; }, remoteUrlFor: (repo) => at.url(w.names[repo] ?? "none"),
		read: readApart, now,
		redact: publishRedactor([SECRET]),
	});
	w.plans = plans;
	const never = new Proxy({}, { get: () => () => assert.fail("another draft was asked") });
	const taskDrafts = draftsBySubject({ tasks: never, parts: never, goals: never, plans });
	const ledger = new Proxy({}, { get: (_, name) => async (first, ...args) => {
		if (name === "eval") {
			const count = Number(args[0]);
			return redis.eval(first, count, ...args.slice(1, 1 + count).map((k) => `${prefix}:l:${k}`), ...args.slice(1 + count));
		}
		if (name === "incrby" && Number(args[0]) > 0) { w.events.push(`reserve ${args[0]}`); w.ledgerKey = `${prefix}:l:${first}`; }
		return typeof redis[name] === "function" ? redis[name](typeof first === "string" ? `${prefix}:l:${first}` : first, ...args) : undefined;
	} });
	w.process = makeProcessor({ redis: ledger, now, projects: () => w.projects, getSettings: () => ({ provider: "openai", model: "other", maxTurns: 30, concurrency: 1, dailyCap: 10, dailyCostUsd: "1", maxCostUsd: "5" }), readModelRoles: () => ({}), cancelJob() {}, stopContainer() {}, cancelPollMs: 60000, recordRun: (job, result, extra) => w.records.push(buildRecord(job, result, extra)), log: (event, fields) => w.logs.push({ event, ...fields }), deps: {
		taskDrafts,
		imagePreflight: async () => ({ ok: true, piVersion: "1.12.0", capabilities: ["taskDraft", "planDraft", "exitAuth", "costCap", "modelPolicy"] }),
		checkProviderCredential: async (job) => { w.events.push(`credential ${job.provider}`); return { ok: true }; }, checkModelsKnown: () => ({ ok: true }),
		mintToken: async () => assert.fail("a draft has no forge token"), isDefaultBranchProtected: async () => assert.fail("nor a branch to protect"),
		prepareWorkspace: makePrepareWorkspace({ jobsDir: join(jobs, "jobs"), forgeFor: () => ({ host: {} }), taskDrafts }),
		async runContainer({ job, prepared, token }) {
			w.events.push("container");
			const path = join(prepared.jobDir, "plan-draft.json");
			w.ran = { job, prepared, token, files: readdirSync(prepared.workspace), tree: readdirSync(prepared.jobDir).sort(), raw: readFileSync(path, "utf8"), input: readPlanDraft({ path }) };
			if (w.agent) await w.agent(prepared);
			if (w.unsigned) delete prepared.answerDraftDigest;
			return { code: 0, aborted: false, turns: 1, tokens: { input: 10, output: 3, total: 13, cost: 0.012, metered: true, calls: 1, costCapMicros: job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])) }, usage: { models: [], truncated: 0 }, exitLineCode: 0, exitAuth: "verified", ...w.exit };
		},
		collectChain: async () => assert.fail("a draft queues nothing"), collectPlan: async () => assert.fail("nor changes anything"), comment: async () => assert.fail("nor says a word anywhere"), cleanup: async () => {},
	} });
	w.agent = hands(TASKS);
	w.press = async (opts) => {
		const got = await w.drafts.add({ ...planDraftAsk(w.projects[0], { goal: w.goal ?? GOAL, by: w.by ?? null }), provider: "anthropic", model: "claude-x", capMicros: 50_000, by: "ops" }, opts);
		if (got.outcome === "added") await enqueuePlanDraftJob(queue, { id: got.draft.id });
		return got;
	};
	w.run = async (id) => w.process(await queue.getJob(planDraftJobId(id)), "token", new AbortController().signal);
	w.bought = () => w.events.filter((e) => e === "container").length;
	return w;
}

test("a press becomes one job with no forge token and no files: the goal, the folders and the READMEs in, the tasks out, its whole cap held first", { skip }, async (t) => {
	const w = await world(t);
	w.by = "2027-02-01";
	const { draft } = await w.press();
	const queued = await w.queue.getJob(planDraftJobId(draft.id));
	assert.deepEqual([queued.data, queued.opts.attempts], [{ kind: "task-draft", taskDraft: { id: draft.id, plan: true }, dataVersion: 32 }, 1]);
	const result = await w.run(draft.id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events, w.logs]));
	const { job, prepared, token, files, tree, raw, input } = w.ran;
	assert.deepEqual([job.provider, job.models, job.maxCostMicros, job.maxTurns, job.packages, token], ["anthropic", ["anthropic/claude-x"], 50_000, 1, false, null]);
	assert.deepEqual([files, tree, prepared.workspaceReadOnly], [[], ["event.json", "outbox", "plan-draft.json", "prompt.md", "workspace"], true]);
	assert.deepEqual([input.project, input.goal, input.today, input.by], ["Acme shop", GOAL, "2026-12-27", "2027-02-01"]);
	assert.deepEqual(input.repositories.map((r) => [r.key, r.name, r.folders]), [["repo-1", "acme/web", ["src/ (3 files)", "src/checkout/ (1 file)", "src/login/ (1 file)"]], ["repo-2", "acme/api", ["invoices/ (1 file)"]]]);
	assert.match(input.repositories[0].readme, /^# A shop /);
	for (const secret of [SECRET, TOKEN, "PAY-SOURCE", root]) assert.ok(!raw.includes(secret), secret);
	assert.deepEqual(w.minted.sort(), ["forgejo:acme/api", "github:acme/web"], "a read token for each, on this host alone");
	assert.deepEqual(w.events, ["credential anthropic", "reserve 50000", "container"]);
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 12_000, "given back down to what was used");
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.tasks, now.read, now.costMicros, now.goal, now.day], ["drafted", DRAFTED, [WEB, API], 12_000, GOAL, "2027-02-01"]);
	const record = w.records.at(-1);
	assert.deepEqual([record.purpose, record.kind, record.target, record.outcome, record.project], ["task-draft", "local", null, "completed", "shop"]);
	assert.ok(!/saved card|Keep a card|invoices|A shop/.test(JSON.stringify([w.records, w.logs])), "no word of it in a record or a log");
});

test("one goal with one day is one draft however often it is pressed, other words are another, and a second pickup buys nothing", { skip }, async (t) => {
	const w = await world(t);
	const [one, two] = await Promise.all([w.press(), w.press()]);
	assert.deepEqual([one.outcome, two.outcome].sort(), ["added", "same"]);
	const first = [one, two].find((g) => g.outcome === "added").draft.id;
	await w.run(first);
	assert.deepEqual([(await w.run(first)).reason, w.bought(), (await w.drafts.read(first)).state], ["task-draft-not-needed", 1, "drafted"]);
	assert.equal(w.events.filter((e) => e.startsWith("credential")).length, 1, "and asks nobody anything for it");
	assert.deepEqual(await w.press(), { outcome: "same", id: first });
	assert.equal((await w.press({ again: first })).outcome, "added");
	w.by = "2027-02-01";
	assert.equal((await w.press()).outcome, "added");
	w.goal = "Customers can pay with a bank transfer.";
	assert.equal((await w.press()).outcome, "added");
});

test("two pickups past the same look at the draft buy it once", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	const jobs = await Promise.all([1, 2].map(() => w.plans.resolve({ kind: "task-draft", taskDraft: { id: draft.id, plan: true } })));
	assert.ok(jobs.every((j) => j.data), "both saw one that nobody had begun");
	assert.deepEqual((await Promise.all(jobs.map((j) => w.plans.begin(j.data)))).sort(), [false, true]);
	assert.equal((await w.drafts.read(draft.id)).state, "running");
});

test("a repository nobody could read is left out and said, and with none read nothing is bought", { skip }, async (t) => {
	const w = await world(t);
	w.names["acme/api"] = "gone";
	w.agent = hands([{ ...TASKS[0], repo: "repo-1" }, TASKS[1]]);
	const { draft } = await w.press();
	await w.run(draft.id);
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.read, now.tasks.map((x) => x.member)], ["drafted", [WEB], [WEB, WEB]]);
	assert.equal(w.logs.filter((l) => l.event === "plan_draft_repository_unread").length, 1, JSON.stringify(w.logs));
	const none = await world(t);
	none.names = {};
	const second = (await none.press()).draft;
	assert.equal((await none.run(second.id)).reason, "task-draft-repository-unread");
	const end = await none.drafts.read(second.id);
	assert.deepEqual([end.state, end.why, end.costMicros, none.bought()], ["failed", "repository", 0, 0]);
});

test("the lower of the cap it was asked with and this worker's is its cap, and what went past its cap is not used", { skip }, async (t) => {
	const lower = await world(t, { cap: 20_000 });
	await lower.run((await lower.press()).draft.id);
	assert.equal(lower.ran.job.maxCostMicros, 20_000);
	const w = await world(t);
	const { draft } = await w.press();
	const job = (await w.plans.resolve({ kind: "task-draft", taskDraft: { id: draft.id, plan: true } })).data;
	const prepared = await w.plans.prepare(job, { jobDir: tempDir("plan-past-") });
	assert.ok(await w.plans.begin(job));
	await hands(TASKS)(prepared);
	assert.deepEqual(await w.plans.collect({ job, prepared, completed: true, usage: null, pastBound: true }), { drafted: false });
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.why, now.tasks], ["failed", "bound", undefined]);
});

test("a project with other repositories than at the press, or drafts turned off, buys nothing", { skip }, async (t) => {
	for (const change of [(w) => { w.projects[0].members = [WEB]; }, (w) => { w.projects = []; }]) {
		const w = await world(t);
		const { draft } = await w.press();
		change(w);
		assert.equal((await w.run(draft.id)).outcome, "policy");
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, w.bought(), w.minted], ["failed", "changed", 0, 0, []], String(change));
	}
	const off = makePlanDraftRuntime({ drafts: { read: async () => ({ id: "a".repeat(16), state: "pending", project: "shop", same: "x" }), end: async () => true }, projects: () => [], capMicros: 0 });
	assert.equal((await off.resolve({ kind: "task-draft", taskDraft: { id: "a".repeat(16), plan: true } })).result.reason, "task-draft-not-needed");
});

test("one that is unsigned, empty or that a confirm would refuse is none, with what it cost; a cap, a stop and the clock are said", { skip }, async (t) => {
	for (const change of [(w) => { w.unsigned = true; }, (w) => { w.agent = null; }, (w) => { w.agent = hands([]); }, (w) => { w.agent = hands([{ ...TASKS[0], repo: "repo-9" }]); }, (w) => { w.agent = hands([{ ...TASKS[0], needs: [1] }]); }, (w) => { w.agent = hands([{ ...TASKS[0], title: "" }]); }]) {
		const w = await world(t);
		change(w);
		const { draft } = await w.press();
		await w.run(draft.id);
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, now.tasks], ["failed", "no-draft", 12_000, undefined], String(change));
	}
	const w = await world(t);
	w.agent = hands([{ ...TASKS[0], text: `Use ${SECRET}` }]);
	const said = (await w.press()).draft.id;
	await w.run(said);
	assert.ok(!JSON.stringify(await w.drafts.read(said)).includes(SECRET));
	w.exit = { code: 2, exitLineCode: 2, exitReason: "cost-cap" };
	const capped = (await w.press({ again: said })).draft.id;
	await w.run(capped);
	assert.deepEqual([(await w.drafts.read(capped)).state, (await w.drafts.read(capped)).why], ["failed", "cap"]);
	const late = (await w.press({ again: capped })).draft.id;
	w.at += PLAN_DRAFT_WAIT_MS + 1;
	assert.equal((await w.run(late)).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(late)).state, "expired");
	const stopped = (await w.press({ again: late })).draft.id;
	assert.equal(await w.drafts.stop(stopped), "stopped");
	assert.equal((await w.run(stopped)).reason, "task-draft-not-needed");
	assert.equal(w.bought(), 2);
});
