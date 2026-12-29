import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { readRepositoryCommands } from "../src/command-source.mjs";
import { parseConnection } from "../src/connection.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";
import { FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { makeProcessor } from "../src/index.mjs";
import { draftsBySubject } from "../src/parts-draft-runtime.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { makeQuestionStore, questionTodoOf } from "../src/question-record.mjs";
import { enqueueStepsDraftJob, makeQueue } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { STEPS_DRAFT_WAIT_MS, makeStepsDrafts, stepsDraftJobId, stepsWanted } from "../src/steps-draft.mjs";
import { readNamedFiles } from "../src/steps-draft-read.mjs";
import { makeStepsDraftRuntime } from "../src/steps-draft-runtime.mjs";
import { readStepsDraft } from "../../image/runner/src/steps-draft.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1743 (INT-STEPS-DRAFTS) over a real git server on loopback, a real Valkey, a real BullMQ queue and the worker's own processor, with a
// stand-in for the container: one press buys one set of new steps, from the file a step names or the text of its issue. No model is called.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the steps draft tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const START = Date.UTC(2026, 11, 29, 12);
const SECRET = "worker-secret-0123456789", TOKEN = "read-token-0123456789";
const WEB = "github:acme/web";
const COMMAND = "for name in EMAIL PASSWORD; do\n  op read -n \"op://Shop/$name\" | gh secret set \"SHOP_$name\"\ndone";
const root = tempDir("steps-git-");
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "sam", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "sam", GIT_COMMITTER_EMAIL: "t@t" } });
const dir = join(root, "web");
for (const [path, text] of Object.entries({ "docs/live-test.md": `# Live test ${SECRET}\n\n\`\`\`sh\n${COMMAND}\n\`\`\`\n`, "docs/other.md": "OTHER-FILE", "README.md": "# Web\n" })) {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
}
git(dir, "init", "-q", "-b", "main");
git(dir, "add", "-A");
git(dir, "commit", "-qm", "x");
const HEAD = git(dir, "rev-parse", "HEAD").trim();
let server = null;
after(() => server?.close());
const forge = async () => (server ??= await serveGit(root, { token: TOKEN }));

const FILE_STEP = "Run the command from docs/live-test.md";
const ISSUE_STEP = "Do what the issue says";
const GOOD = { do: "Copy the 2 values to GitHub", where: { kind: "computer", name: "Terminal" }, command: COMMAND };
const hands = (rows) => async (prepared) => {
	const text = JSON.stringify({ version: 1, steps: rows });
	writeFileSync(join(prepared.outboxDir, "steps-draft.json"), text);
	prepared.answerDraftDigest = createHash("sha256").update(text).digest("hex");
};

async function world(t, { cap = 200_000, steps = [FILE_STEP, "Say when it is done"], ask = {} } = {}) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-sd-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-sd-${randomUUID()}`;
	const jobs = tempDir("steps-draft-");
	const at = await forge();
	const w = { at: START, queue, redis, events: [], records: [], logs: [], items: [], minted: [], exit: {}, names: { "acme/web": "web" }, projects: [{ id: "shop", name: "Acme shop", members: [WEB] }], issue: { title: "Live test", body: `Run this:\n\n    ${COMMAND.split("\n").join("\n    ")}` } };
	t.after(async () => {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const now = () => w.at;
	w.drafts = makeStepsDrafts({ redis, now, key: `${prefix}:d` });
	w.questions = makeQuestionStore({ redis, now, prefix: `${prefix}:q:` });
	w.ask = (over = {}) => w.questions.publish({
		kind: "github", repo: "acme/web", target: { type: "issue", number: 16 }, flow: "triage", key: "secrets", cue: "action", options: "todo", mode: "fresh", runId: "run-1", at: START, text: "The live test needs 2 secrets.", commentId: 11, triggerIndex: 0,
		continueJob: { kind: "github", repo: "acme/web", target: { type: "issue", number: 16 }, flow: "triage", trigger: { label: "ops" } }, request: { todo: { steps } }, ...ask, ...over,
	});
	const published = await w.ask();
	w.question = published.record;
	const mint = async (repo, kind) => { w.minted.push(`${kind}:${repo}`); return TOKEN; };
	const remote = (repo) => at.url(w.names[repo] ?? "none");
	w.steps = makeStepsDraftRuntime({
		drafts: w.drafts, questions: w.questions, projects: () => w.projects, capMicros: cap, host: "mini1", log: (event, fields) => w.logs.push({ event, ...fields }), mint, remoteUrlFor: remote,
		read: (given) => readNamedFiles({ ...given, tmp: tempDir("steps-tmp-") }),
		requestFor: async () => async (_route, params) => { w.items.push(params.issue_number); if (w.issue === null) throw new Error("no"); return { data: w.issue }; },
		sourcesOf: async ({ kind, repo, ...given }) => readRepositoryCommands({ ...given, remoteUrl: remote(repo, kind), token: TOKEN, tmp: tempDir("steps-tmp-") }),
		redact: publishRedactor([SECRET]),
	});
	const never = new Proxy({}, { get: () => () => assert.fail("another draft was asked") });
	const taskDrafts = draftsBySubject({ tasks: never, parts: never, goals: never, plans: never, steps: w.steps });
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
		imagePreflight: async () => ({ ok: true, piVersion: "1.12.0", capabilities: ["taskDraft", "stepsDraft", "exitAuth", "costCap", "modelPolicy"] }),
		checkProviderCredential: async (job) => { w.events.push(`credential ${job.provider}`); return { ok: true }; }, checkModelsKnown: () => ({ ok: true }),
		mintToken: async () => assert.fail("a draft has no forge token"), isDefaultBranchProtected: async () => assert.fail("nor a branch to protect"),
		prepareWorkspace: makePrepareWorkspace({ jobsDir: join(jobs, "jobs"), forgeFor: () => ({ host: {} }), taskDrafts }),
		async runContainer({ job, prepared, token }) {
			w.events.push("container");
			const path = join(prepared.jobDir, "steps-draft.json");
			w.ran = { job, prepared, token, files: readdirSync(prepared.workspace), tree: readdirSync(prepared.jobDir).sort(), raw: readFileSync(path, "utf8"), input: readStepsDraft({ path }) };
			if (w.agent) await w.agent(prepared);
			if (w.unsigned) delete prepared.answerDraftDigest;
			return { code: 0, aborted: false, turns: 1, tokens: { input: 10, output: 3, total: 13, cost: 0.012, metered: true, calls: 1, costCapMicros: job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])) }, usage: { models: [], truncated: 0 }, exitLineCode: 0, exitAuth: "verified", ...w.exit };
		},
		collectChain: async () => assert.fail("a draft queues nothing"), collectPlan: async () => assert.fail("nor changes anything"), comment: async () => assert.fail("nor says a word anywhere"), cleanup: async () => {},
	} });
	w.agent = hands([{ for: 1, step: GOOD }]);
	w.press = async (opts) => {
		const { record } = await w.questions.read(w.question.id);
		const got = await w.drafts.add({ question: record.id, generation: record.generation, member: WEB, provider: "anthropic", model: "claude-x", capMicros: 200_000, by: "ops" }, opts);
		if (got.outcome === "added") await enqueueStepsDraftJob(queue, { id: got.draft.id });
		return got;
	};
	w.run = async (id) => w.process(await queue.getJob(stepsDraftJobId(id)), "token", new AbortController().signal);
	w.bought = () => w.events.filter((e) => e === "container").length;
	w.now = async () => (await w.questions.read(w.question.id)).record;
	return w;
}

test("a press becomes one job with no forge token and no files of its own: the file a step names in, the command out, in the same request", { skip }, async (t) => {
	const w = await world(t);
	const { id } = w.question;
	await w.questions.tick({ id, generation: 1, steps: [2], by: "ada" });
	const { draft } = await w.press();
	const queued = await w.queue.getJob(stepsDraftJobId(draft.id));
	assert.deepEqual([queued.data, queued.opts.attempts], [{ kind: "task-draft", taskDraft: { id: draft.id, steps: true }, dataVersion: 33 }, 1]);
	const result = await w.run(draft.id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events, w.logs]));
	const { job, prepared, token, files, tree, raw, input } = w.ran;
	assert.deepEqual([job.provider, job.models, job.maxCostMicros, job.maxTurns, job.packages, token], ["anthropic", ["anthropic/claude-x"], 200_000, 1, false, null]);
	assert.deepEqual([files, tree, prepared.workspaceReadOnly], [[], ["event.json", "outbox", "prompt.md", "steps-draft.json", "workspace"], true]);
	assert.deepEqual([input.steps, input.wanted, input.files.map((f) => f.path), input.item, input.request.text], [[FILE_STEP, "Say when it is done"], [1], ["docs/live-test.md"], null, "The live test needs 2 secrets."]);
	assert.ok(input.files[0].text.includes(COMMAND));
	for (const secret of [SECRET, TOKEN, "OTHER-FILE", root]) assert.ok(!raw.includes(secret), secret);
	assert.deepEqual([w.minted, w.items], [[WEB], []], "a read token for git alone, and the issue is not read where the file is there");
	assert.deepEqual(w.events, ["credential anthropic", "reserve 200000", "container"]);
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 12_000, "given back down to what was used");
	const record = await w.now();
	assert.deepEqual([record.state, record.generation, record.restepped, record.same, record.text], ["open", 2, { at: START, generation: 2 }, { from: 1, to: 2 }, "The live test needs 2 secrets."]);
	assert.deepEqual(record.todo.steps, [{ ...GOOD, source: { path: "docs/live-test.md", from: 4, to: 6, commit: HEAD } }, "Say when it is done"], "looked for by the worker, never told by pi");
	assert.deepEqual(record.ticks.map((x) => [x.step, x.by]), [[2, "ada"]], "a tick stays with its step");
	assert.deepEqual(stepsWanted(questionTodoOf(record)), []);
	assert.equal((await w.questions.tick({ id, generation: 1, steps: [1], by: "ada" })).refused, "question-stale", "a page drawn before ticks nothing it did not show");
	assert.equal((await w.questions.hold({ id, generation: 1, kind: "ordered", until: START + 3 * 86_400_000, by: "ada" })).ok, true, "and what it says of the whole request still counts");
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.costMicros, now.host], ["drafted", 12_000, "mini1"]);
	const run = w.records.at(-1);
	assert.deepEqual([run.purpose, run.kind, run.target, run.outcome, run.project], ["task-draft", "local", null, "completed", "shop"]);
	assert.ok(!/op read|live-test|2 secrets/.test(JSON.stringify([w.records, w.logs])), "no word of it in a record or a log");
});

test("one request is asked for once however often it is pressed, and a second pickup buys nothing", { skip }, async (t) => {
	const w = await world(t);
	const [one, two] = await Promise.all([w.press(), w.press()]);
	assert.deepEqual([one.outcome, two.outcome].sort(), ["added", "same"]);
	const first = [one, two].find((g) => g.outcome === "added").draft.id;
	const jobs = await Promise.all([1, 2].map(() => w.steps.resolve({ kind: "task-draft", taskDraft: { id: first, steps: true } })));
	assert.deepEqual((await Promise.all(jobs.map((j) => w.steps.begin(j.data)))).sort(), [false, true], "two past the same look buy it once");
	assert.deepEqual([(await w.run(first)).reason, w.bought(), (await w.drafts.read(first)).state], ["task-draft-not-needed", 0, "running"]);
});

test("a draft paid for another repository's request than the one that asks buys nothing", { skip }, async (t) => {
	const w = await world(t);
	const { record } = await w.questions.read(w.question.id);
	const got = await w.drafts.add({ question: record.id, generation: record.generation, member: "github:acme/other", provider: "anthropic", model: "claude-x", capMicros: 200_000, by: "ops" });
	assert.equal(got.outcome, "added");
	await enqueueStepsDraftJob(w.queue, { id: got.draft.id });
	assert.deepEqual([(await w.run(got.draft.id)).reason, w.bought()], ["task-draft-not-needed", 0]);
});

test("a step that sends its reader to the issue is written from the issue's text, and one that names a file nobody has too", { skip }, async (t) => {
	for (const step of [ISSUE_STEP, "Run the command from docs/gone.md"]) {
		const w = await world(t, { steps: [step] });
		const { draft } = await w.press();
		await w.run(draft.id);
		assert.deepEqual([w.items, w.ran.input.files, w.ran.input.item.title], [[16], [], "Live test"], step);
		assert.ok(w.ran.input.item.text.includes("op read"));
		assert.equal((await w.now()).todo.steps[0].source.path, "docs/live-test.md", "the command stands in a file of the newest commit, which the page says");
	}
	// The issue's text goes to the model without a secret of this worker's.
	const leaky = await world(t, { steps: [ISSUE_STEP] });
	leaky.issue = { title: `Live test ${SECRET}`, body: `Run this with ${SECRET}` };
	await leaky.run((await leaky.press()).draft.id);
	assert.ok(leaky.ran.input.item.text.includes("Run this with") && !leaky.ran.raw.includes(SECRET), leaky.ran.raw);
	const w = await world(t);
	w.agent = hands([{ for: 1, step: { ...GOOD, command: "echo made-up" } }]);
	const { draft } = await w.press();
	await w.run(draft.id);
	assert.equal((await w.now()).todo.steps[0].source, "pi", "and one that stands nowhere is pi's own");
});

test("with neither the file nor the issue read nothing is bought, and it is said", { skip }, async (t) => {
	const w = await world(t);
	w.names = {};
	w.issue = null;
	const { draft } = await w.press();
	assert.equal((await w.run(draft.id)).reason, "task-draft-repository-unread");
	const end = await w.drafts.read(draft.id);
	assert.deepEqual([end.state, end.why, end.costMicros, w.bought()], ["failed", "repository", 0, 0]);
	assert.deepEqual(w.logs.map((l) => l.event).filter((e) => e.endsWith("unread")), ["steps_draft_repository_unread", "steps_draft_item_unread"]);
	assert.equal((await w.now()).generation, 1);
});

test("a request that was answered or asked again since, or drafts turned off, buys nothing; one answered while it ran is not written to", { skip }, async (t) => {
	const report = async (w) => assert.equal((await w.questions.answer({ id: w.question.id, generation: 1, decisionId: "job-1", actor: { kind: "operator", id: "ada" }, by: "ada", report: { outcome: "done" }, text: "", continuation: "cont-1" })).ok, true);
	const w = await world(t);
	const { draft } = await w.press();
	await report(w);
	assert.equal((await w.run(draft.id)).outcome, "policy");
	assert.deepEqual([(await w.drafts.read(draft.id)).why, w.bought(), w.minted], ["changed", 0, []]);
	// Asked again meanwhile, in other words and with the same step: what the person pressed for is not what stands there now.
	const again = await world(t);
	const pressed = (await again.press()).draft;
	const { record: next } = await again.ask({ text: "The live test needs 3 secrets now.", runId: "run-2" });
	assert.deepEqual([next.id === again.question.id, next.generation], [true, 2]);
	assert.equal((await again.run(pressed.id)).reason, "task-draft-not-needed");
	assert.deepEqual([(await again.drafts.read(pressed.id)).why, again.bought()], ["changed", 0]);
	const late = await world(t);
	late.agent = async (prepared) => { await hands([{ for: 1, step: GOOD }])(prepared); await report(late); };
	const second = (await late.press()).draft;
	await late.run(second.id);
	const end = await late.drafts.read(second.id);
	assert.deepEqual([end.state, end.why, end.costMicros], ["failed", "changed", 12_000]);
	assert.deepEqual((await late.now()).todo.steps[0], FILE_STEP);
	const off = await world(t, { cap: 0 });
	const third = (await off.press()).draft;
	assert.equal((await off.run(third.id)).reason, "task-draft-not-needed");
	assert.deepEqual([(await off.drafts.read(third.id)).state, (await off.drafts.read(third.id)).why], ["failed", "changed"]);
});

test("steps that are unsigned, for another step, with a secret or a character nobody sees are none, with what they cost; a cap and the clock are said", { skip }, async (t) => {
	for (const change of [(w) => { w.unsigned = true; }, (w) => { w.agent = null; }, (w) => { w.agent = hands([]); }, (w) => { w.agent = hands([{ for: 2, step: GOOD }]); }, (w) => { w.agent = hands([{ for: 1, step: { ...GOOD, command: `echo ${SECRET}` } }]); }, (w) => { w.agent = hands([{ for: 1, step: { ...GOOD, command: "echo a\u202Eb" } }]); }]) {
		const w = await world(t);
		change(w);
		const { draft } = await w.press();
		await w.run(draft.id);
		const now = await w.drafts.read(draft.id);
		const record = await w.now();
		assert.deepEqual([now.state, now.why, now.costMicros, record.generation, record.todo.steps[0]], ["failed", "no-draft", 12_000, 1, FILE_STEP], String(change));
	}
	const w = await world(t);
	w.exit = { code: 2, exitLineCode: 2, exitReason: "cost-cap" };
	const capped = (await w.press()).draft.id;
	await w.run(capped);
	assert.deepEqual([(await w.drafts.read(capped)).state, (await w.drafts.read(capped)).why], ["failed", "cap"]);
	const late = (await w.press({ again: capped })).draft.id;
	w.at += STEPS_DRAFT_WAIT_MS + 1;
	assert.equal((await w.run(late)).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(late)).state, "expired");
	const stopped = (await w.press({ again: late })).draft.id;
	assert.equal(await w.drafts.stop(stopped), "stopped");
	assert.equal((await w.run(stopped)).reason, "task-draft-not-needed");
	assert.equal(w.bought(), 1);
});
