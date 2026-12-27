import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";
import { FIX_DRAFT_WAIT_MS, fixDraftJobId, makeFixDrafts, triggerDigestOf } from "../src/fix-draft.mjs";
import { makeFixDraftRuntime } from "../src/fix-draft-runtime.mjs";
import { makeProcessor } from "../src/index.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { makeQuestionGroupStore } from "../src/question-groups.mjs";
import { enqueueFixDraftJob, makeQueue } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { readFixDraft } from "../../image/runner/src/fix-draft.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1314 (DES-FIX-DRAFT) over a real Valkey, a real BullMQ queue, the real question store and the worker's own processor, with a
// stand-in for the container: one press buys one draft, from the kept questions and nothing a fix is judged by. No model is called.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the fix draft tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const START = Date.UTC(2026, 11, 13, 12);
const SECRET = "worker-secret-0123456789";
const SCOPE = "a".repeat(64);
const SAID = { sentence: "Export dates as ISO 8601.", why: "Every run asked which date format to use.", runs: ["r2"] };
const FILE = {
	version: 24,
	triggers: [{ on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "tidy", task: "x" } }, { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", instructions: "Use pnpm." } }],
	modelRoles: { default: { strong: "anthropic/claude-x" } },
	zeroTouch: { capture: true, model: "openai/gpt-x", maxCostUsd: "0.05" },
};
const hands = (draft) => async (prepared) => {
	const text = JSON.stringify({ version: 1, ...draft });
	writeFileSync(join(prepared.outboxDir, "fix-draft.json"), text);
	prepared.answerDraftDigest = createHash("sha256").update(text).digest("hex");
};

async function world(t) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-fd-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-fd-${randomUUID()}`;
	const root = tempDir("fix-draft-");
	const w = { at: START, queue, redis, events: [], records: [], logs: [], file: structuredClone(FILE), projects: [{ id: "web", members: ["github:acme/web"] }], exit: {}, kept: () => null };
	t.after(async () => {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const now = () => w.at;
	const groups = makeQuestionGroupStore({ redis, now, prefix: `${prefix}:q:` });
	let groupId = null;
	for (const [i, text] of ["Which date format do you want?", `ISO dates or local ones? ${SECRET}`, "Which format for the export's dates?"].entries()) {
		const runId = `run-${i + 1}`;
		await groups.capture({ runId, scopeId: SCOPE, project: "web", repo: "acme/web", at: START - 1000 * i, text, redact: (s) => s });
		const { meta, revision } = await groups.privateInput(runId);
		groupId = (await groups.assign({ runId, digest: meta.digest, revision, groupId })).groupId;
	}
	w.groupId = groupId;
	Object.assign(w, { prefix, groups });
	w.drafts = makeFixDrafts({ redis, now, key: `${prefix}:d` });
	w.ask = (over = {}, opts) => w.drafts.add({ groupId, scopeId: SCOPE, project: "web", member: "github:acme/web", index: 1, triggerDigest: triggerDigestOf(w.file.triggers[1]), runs: ["run-1", "run-2", "run-3"], model: "role:strong", capMicros: 200_000, by: "ops", ...over }, opts);
	w.runtime = (host = "mini1") => makeFixDraftRuntime({
		drafts: w.drafts, groups, host, log: (event, fields) => w.logs.push({ event, ...fields }), projects: () => w.projects,
		readTriggers: () => ({ text: JSON.stringify(w.file), path: "/t.json" }), keptDir: (id) => w.kept(id), redact: publishRedactor([SECRET]),
	});
	const ledger = new Proxy({}, { get: (_, name) => async (first, ...args) => {
		if (name === "eval") {
			const count = Number(args[0]);
			return redis.eval(first, count, ...args.slice(1, 1 + count).map((k) => `${prefix}:l:${k}`), ...args.slice(1 + count));
		}
		if (name === "incrby" && Number(args[0]) > 0) { w.events.push(`reserve ${args[0]}`); w.ledgerKey = `${prefix}:l:${first}`; }
		return typeof redis[name] === "function" ? redis[name](typeof first === "string" ? `${prefix}:l:${first}` : first, ...args) : undefined;
	} });
	w.processor = (host) => {
		const fixDrafts = w.runtime(host);
		return makeProcessor({ redis: ledger, now, projects: () => w.projects, getSettings: () => ({ provider: "openai", model: "other", maxTurns: 30, concurrency: 1, dailyCap: 10, dailyCostUsd: "1", maxCostUsd: "5" }), readModelRoles: () => w.file.modelRoles ?? {}, cancelJob() {}, stopContainer() {}, cancelPollMs: 60000, recordRun: (args) => w.records.push(buildRecord({ ...args, host: "mini1" })), deps: {
			fixDrafts,
			imagePreflight: async () => ({ ok: true, piVersion: "1.9.0", capabilities: ["fixDraft", "exitAuth", "costCap", "modelPolicy"] }),
			checkProviderCredential: async (job) => { w.events.push(`credential ${job.provider}`); return { ok: true }; }, checkModelsKnown: () => ({ ok: true }),
			mintToken: async () => assert.fail("a draft has no forge token"), isDefaultBranchProtected: async () => assert.fail("nor a branch to protect"),
			prepareWorkspace: makePrepareWorkspace({ jobsDir: join(root, "jobs"), forgeFor: () => ({ host: {} }), fixDrafts }),
			async runContainer({ job, prepared, token }) {
				w.events.push("container");
				const path = join(prepared.jobDir, "fix-draft.json");
				w.ran = { job, prepared, token, files: readdirSync(prepared.workspace), tree: readdirSync(prepared.jobDir).sort(), raw: readFileSync(path, "utf8"), input: readFixDraft({ path }) };
				if (w.agent) await w.agent(prepared);
				if (w.unsigned) delete prepared.answerDraftDigest;
				return { code: 0, aborted: false, turns: 1, tokens: { input: 10, output: 3, total: 13, cost: 0.012, metered: true, calls: 1, costCapMicros: job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])) }, usage: { models: [], truncated: 0 }, exitLineCode: 0, exitAuth: "verified", ...w.exit };
			},
			collectChain: async () => assert.fail("a draft queues nothing"), collectPlan: async () => assert.fail("nor changes anything"), comment: async () => assert.fail("nor says a word anywhere"), cleanup: async () => {},
		} });
	};
	w.agent = hands(SAID);
	w.press = async (over, opts) => {
		const got = await w.ask(over, opts);
		if (got.outcome === "added") await enqueueFixDraftJob(queue, { id: got.draft.id });
		return got;
	};
	w.run = async (id, host) => w.processor(host)(await queue.getJob(fixDraftJobId(id)), "token", new AbortController().signal);
	w.bought = () => w.events.filter((e) => e === "container").length;
	return w;
}

test("a press becomes one job with no forge token, no files and no store of its own: the kept questions in, one sentence out, its whole cap held first", { skip }, async (t) => {
	const w = await world(t);
	const kept = tempDir("fix-draft-kept-");
	mkdirSync(join(kept, "pi/skills/frontend-fix"), { recursive: true });
	writeFileSync(join(kept, "pi/skills/frontend-fix/SKILL.md"), `# Fix the front end ${SECRET}`);
	w.kept = (id) => (id === "run-2" ? kept : null);
	const { draft } = await w.press();
	const queued = await w.queue.getJob(fixDraftJobId(draft.id));
	assert.deepEqual([queued.data, queued.opts.attempts], [{ kind: "fix-draft", fixDraft: { id: draft.id }, dataVersion: 28 }, 1], "a reference, one attempt, and an older worker leaves it");
	const result = await w.run(draft.id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events]));
	const { job, prepared, token, files, tree, raw, input } = w.ran;
	assert.deepEqual([job.provider, job.model, job.models, job.modelRoles, job.maxCostMicros, job.maxTurns, job.packages, token], ["anthropic", "claude-x", ["anthropic/claude-x"], undefined, 200_000, 1, false, null], "the strong role's one model");
	assert.deepEqual([files, tree, prepared.workspaceReadOnly], [[], ["event.json", "fix-draft.json", "outbox", "prompt.md", "workspace"], true]);
	assert.deepEqual([input.name, input.instructions, input.flow, input.room, input.excerpts.map((e) => e.key)], [null, "Use pnpm.", "frontend-fix", 1990, ["r1", "r2", "r3"]]);
	assert.match(input.skill, /^# Fix the front end /);
	assert.ok(!raw.includes(SECRET), "no secret of this worker's, from a question or the skill");
	assert.ok(!/count|rate|touch|fix(?:es|Id)|run-\d|redis|valkey|ghs_/i.test(raw.replaceAll("frontend-fix", "")), "nothing it could aim at, and no credential");
	assert.deepEqual(w.events, ["credential anthropic", "reserve 200000", "container"]);
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 12_000, "given back down to what was used");
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.sentence, now.because, now.addresses, now.skill, now.costMicros], ["drafted", SAID.sentence, SAID.why, ["run-2"], true, 12_000]);
	const record = w.records.at(-1);
	assert.deepEqual([record.purpose, record.kind, record.target, record.outcome, record.project], ["fix-draft", "local", null, "completed", "web"]);
	for (const text of [JSON.stringify(w.records), JSON.stringify(w.logs)]) assert.ok(!/date|ISO|pnpm/i.test(text.replace(/"(?:startedAt|endedAt|[a-zA-Z]*Date[a-zA-Z]*)"/g, "")), text);
});

test("one group on one trigger is one draft however often it is pressed, another is bought only by who saw it end, and a second pickup buys nothing", { skip }, async (t) => {
	const w = await world(t);
	const [one, two] = await Promise.all([w.press(), w.press({ by: "someone" })]);
	const first = [one, two].find((g) => g.outcome === "added").draft.id;
	assert.deepEqual([one.outcome, two.outcome].sort(), ["added", "same"]);
	await w.run(first);
	assert.deepEqual([(await w.run(first)).reason, w.bought()], ["fix-draft-not-needed", 1]);
	assert.equal((await w.drafts.read(first)).state, "drafted", "the second pickup says nothing of the first");
	assert.deepEqual(await w.press(), { outcome: "same", id: first });
	assert.equal((await w.press({}, { again: first })).outcome, "added");
	assert.equal((await w.press({}, { again: first })).outcome, "same", "once for each draft seen");
});

test("what is refused before it starts costs nothing and says why", { skip }, async (t) => {
	const end = async (change, { ask = {}, why }) => {
		const w = await world(t);
		const { draft } = await w.press(ask);
		await change(w);
		const result = await w.run(draft.id);
		assert.equal(result.outcome, "policy", why);
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, w.bought(), w.events.filter((e) => e.startsWith("reserve"))], ["failed", why, 0, 0, []], why);
	};
	await end((w) => { w.file.triggers[1].run.instructions = "Use npm."; }, { why: "changed" });
	await end((w) => { w.file.triggers.pop(); }, { why: "changed" });
	await end((w) => { w.file.zeroTouch.fixDraft = { model: "openai/gpt-y" }; }, { why: "changed" });
	await end((w) => { w.file.zeroTouch.fixDraft = { maxCostUsd: "0" }; }, { why: "off" });
	await end((w) => { w.projects[0].optOut = ["fix-drafts"]; }, { why: "off" });
	await end((w) => { w.at += 0; }, { ask: { runs: ["run-9"] }, why: "gone" });
	await end((w) => { w.at += 0; }, { ask: { groupId: "b".repeat(32) }, why: "gone" });
	await end((w) => { w.file.modelRoles = {}; w.file.zeroTouch.fixDraft = { model: "role:strong" }; }, { why: "model" });
});

test("a draft's job holds the lower of the cap its person confirmed and today's, whichever moved", { skip }, async (t) => {
	for (const [today, confirmed, held] of [["0.10", 200_000, 100_000], ["0.50", 200_000, 200_000]]) {
		const w = await world(t);
		w.file.zeroTouch.fixDraft = { maxCostUsd: today };
		const { draft } = await w.press({ capMicros: confirmed });
		await w.run(draft.id);
		assert.equal(w.ran.job.maxCostMicros, held, `${today} today`);
	}
});

test("instructions with no room for a sentence buy none", { skip }, async (t) => {
	const w = await world(t);
	w.file.triggers[1].run.instructions = "x".repeat(1970);
	const { draft } = await w.press();
	await w.run(draft.id);
	assert.deepEqual([(await w.drafts.read(draft.id)).why, w.bought()], ["changed", 0]);
});

test("a draft that is unsigned, empty, too long, on a run it was not given or holds this worker's secret is none, with what it cost", { skip }, async (t) => {
	const none = async (change) => {
		const w = await world(t);
		change(w);
		const { draft } = await w.press();
		await w.run(draft.id);
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, now.sentence], ["failed", "no-draft", 12_000, undefined], change.toString());
	};
	await none((w) => { w.unsigned = true; });
	await none((w) => { w.agent = null; });
	await none((w) => { w.agent = hands({ ...SAID, sentence: "" }); });
	await none((w) => { w.agent = hands({ ...SAID, sentence: "x".repeat(1991) }); });
	await none((w) => { w.agent = hands({ ...SAID, runs: ["r4"] }); });
	const w = await world(t);
	w.agent = hands({ ...SAID, sentence: `Use ${SECRET} for dates.` });
	const { draft } = await w.press();
	await w.run(draft.id);
	assert.ok(!JSON.stringify(await w.drafts.read(draft.id)).includes(SECRET));
});

test("a run that ends at its cap or was stopped says so, one nobody took in time is not bought later, and a stop before it began spends nothing", { skip }, async (t) => {
	const w = await world(t);
	w.exit = { code: 2, exitLineCode: 2, exitReason: "cost-cap" };
	const { draft } = await w.press();
	await w.run(draft.id);
	assert.deepEqual([(await w.drafts.read(draft.id)).state, (await w.drafts.read(draft.id)).why], ["failed", "cap"]);
	const late = (await w.press({}, { again: draft.id })).draft.id;
	w.at += FIX_DRAFT_WAIT_MS + 1;
	assert.equal((await w.run(late)).reason, "fix-draft-not-needed");
	assert.equal((await w.drafts.read(late)).state, "expired");
	const stopped = (await w.press({}, { again: late })).draft.id;
	assert.equal(await w.drafts.stop(stopped), "stopped");
	assert.equal((await w.run(stopped)).reason, "fix-draft-not-needed");
	assert.equal(w.bought(), 1);
});

test("the page's two reads write nothing: every draft as it stands now, the newest first, and which of a group's questions are still kept", { skip }, async (t) => {
	const w = await world(t);
	const first = (await w.ask()).draft;
	w.at += 1000;
	const second = (await w.ask({ groupId: "c".repeat(32) })).draft;
	assert.deepEqual((await w.drafts.all()).map((d) => [d.id, d.state]), [[second.id, "pending"], [first.id, "pending"]]);
	const before = await w.redis.hgetall(w.drafts.key);
	w.at += FIX_DRAFT_WAIT_MS + 1000;
	assert.deepEqual((await w.drafts.all()).map((d) => d.state), ["expired", "expired"], "the clock's end is said");
	assert.deepEqual(await w.redis.hgetall(w.drafts.key), before, "and not written by a read");

	const kept = (over = {}) => w.groups.keptRuns({ groupId: w.groupId, scopeId: SCOPE, runIds: ["run-3", "run-2", "run-1"], most: 8, ...over });
	assert.deepEqual(await kept(), ["run-3", "run-2", "run-1"], "in the order it was asked");
	assert.deepEqual(await kept({ most: 2 }), ["run-3", "run-2"]);
	assert.deepEqual([await kept({ groupId: "c".repeat(32) }), await kept({ scopeId: "b".repeat(64) }), await kept({ runIds: ["run-9"] })], [[], [], []]);
	const texts = await w.redis.keys(`${w.prefix}:q:private:*`);
	const gone = (await Promise.all(texts.map(async (key) => [key, JSON.parse(await w.redis.get(key)).runId]))).find(([, runId]) => runId === "run-2");
	assert.equal(await w.redis.del(gone[0]), 1);
	assert.deepEqual(await kept(), ["run-3", "run-1"], "one whose text is gone is not offered to be read");
	assert.deepEqual((await w.groups.groupExcerpts({ groupId: w.groupId, scopeId: SCOPE, runIds: ["run-3", "run-2", "run-1"] })).map((row) => row.runId), await kept(), "and the job reads the same runs");
});
