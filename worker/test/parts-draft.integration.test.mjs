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
import { PARTS_DRAFT_WAIT_MS, makePartsDrafts, partsDraftAsk, partsDraftJobId } from "../src/parts-draft.mjs";
import { readPartsRepository } from "../src/parts-draft-read.mjs";
import { draftsBySubject, makePartsDraftRuntime } from "../src/parts-draft-runtime.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { enqueuePartsDraftJob, makeQueue } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { readPartsDraft } from "../../image/runner/src/parts-draft.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1668 (INT-PARTS-DRAFTS) over a real git server on loopback, a real Valkey, a real BullMQ queue and the worker's own processor, with a
// stand-in for the container: one press buys one proposal, from the folders, labels and READMEs of the project's repositories. No model is called.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the parts draft tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const START = Date.UTC(2026, 11, 27, 12);
const SECRET = "worker-secret-0123456789", TOKEN = "read-token-0123456789";
const [WEB, API] = ["github:acme/web", "forgejo:acme/api"];
const root = tempDir("parts-git-");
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
const readApart = (given) => readPartsRepository({ ...given, tmp: tempDir("parts-tmp-") });

const PARTS = [{ name: "Checkout", test: "paying with a new card", label: "checkout", files: ["src/checkout/**", "nope/**"], repo: "repo-1" }, { name: "Invoices", test: null, label: null, files: ["invoices/**"], repo: "repo-2" }];
const hands = (parts) => async (prepared) => {
	const text = JSON.stringify({ version: 1, parts });
	writeFileSync(join(prepared.outboxDir, "parts-draft.json"), text);
	prepared.answerDraftDigest = createHash("sha256").update(text).digest("hex");
};

async function world(t, { cap = 50_000 } = {}) {
	const queue = makeQueue(parseConnection(url), { name: `pi-jobs-pd-${randomUUID()}` });
	const redis = await queue.client;
	const prefix = `test-pd-${randomUUID()}`;
	const jobs = tempDir("parts-draft-");
	const at = await forge();
	const w = { at: START, cap, queue, redis, events: [], records: [], logs: [], minted: [], asked: [], exit: {}, projects: [{ id: "shop", name: "Acme shop", members: [WEB, API] }], names: { "acme/web": "web", "acme/api": "api" } };
	t.after(async () => {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const now = () => w.at;
	w.drafts = makePartsDrafts({ redis, now, key: `${prefix}:d` });
	const parts = makePartsDraftRuntime({
		drafts: w.drafts, projects: () => w.projects, capMicros: w.cap, host: "mini1", log: (event, fields) => w.logs.push({ event, ...fields }),
		mint: async (repo, kind) => { w.minted.push(`${kind}:${repo}`); return TOKEN; }, remoteUrlFor: (repo) => at.url(w.names[repo] ?? "none"),
		read: readApart, requestFor: async (kind) => { if (w.noLabels) throw new Error("no"); return async (...args) => { w.asked.push(args[0]); const rows = [{ name: "checkout" }, { name: "bug" }, { name: SECRET }]; return kind === "github" ? { data: rows } : []; }; },
		redact: publishRedactor([SECRET]),
	});
	w.parts = parts;
	const never = new Proxy({}, { get: () => () => assert.fail("a draft of a task was asked") });
	const taskDrafts = draftsBySubject({ tasks: never, parts });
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
		imagePreflight: async () => ({ ok: true, piVersion: "1.12.0", capabilities: ["taskDraft", "partsDraft", "exitAuth", "costCap", "modelPolicy"] }),
		checkProviderCredential: async (job) => { w.events.push(`credential ${job.provider}`); return { ok: true }; }, checkModelsKnown: () => ({ ok: true }),
		mintToken: async () => assert.fail("a draft has no forge token"), isDefaultBranchProtected: async () => assert.fail("nor a branch to protect"),
		prepareWorkspace: makePrepareWorkspace({ jobsDir: join(jobs, "jobs"), forgeFor: () => ({ host: {} }), taskDrafts }),
		async runContainer({ job, prepared, token }) {
			w.events.push("container");
			const path = join(prepared.jobDir, "parts-draft.json");
			w.ran = { job, prepared, token, files: readdirSync(prepared.workspace), tree: readdirSync(prepared.jobDir).sort(), raw: readFileSync(path, "utf8"), input: readPartsDraft({ path }) };
			if (w.agent) await w.agent(prepared);
			if (w.unsigned) delete prepared.answerDraftDigest;
			return { code: 0, aborted: false, turns: 1, tokens: { input: 10, output: 3, total: 13, cost: 0.012, metered: true, calls: 1, costCapMicros: job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((name) => [name, 0])) }, usage: { models: [], truncated: 0 }, exitLineCode: 0, exitAuth: "verified", ...w.exit };
		},
		collectChain: async () => assert.fail("a draft queues nothing"), collectPlan: async () => assert.fail("nor changes anything"), comment: async () => assert.fail("nor says a word anywhere"), cleanup: async () => {},
	} });
	w.agent = hands(PARTS);
	w.press = async (opts) => {
		const got = await w.drafts.add({ ...partsDraftAsk(w.projects[0]), provider: "anthropic", model: "claude-x", capMicros: 50_000, by: "ops" }, opts);
		if (got.outcome === "added") await enqueuePartsDraftJob(queue, { id: got.draft.id });
		return got;
	};
	w.run = async (id) => w.process(await queue.getJob(partsDraftJobId(id)), "token", new AbortController().signal);
	w.bought = () => w.events.filter((e) => e === "container").length;
	return w;
}

test("a press becomes one job with no forge token and no files: the folders, labels and READMEs in, the parts that are there out, its whole cap held first", { skip }, async (t) => {
	const w = await world(t);
	const { draft } = await w.press();
	const queued = await w.queue.getJob(partsDraftJobId(draft.id));
	assert.deepEqual([queued.data, queued.opts.attempts], [{ kind: "task-draft", taskDraft: { id: draft.id, parts: true }, dataVersion: 29 }, 1]);
	const result = await w.run(draft.id);
	assert.equal(result.outcome, "completed", JSON.stringify([result, w.events, w.logs]));
	const { job, prepared, token, files, tree, raw, input } = w.ran;
	assert.deepEqual([job.provider, job.models, job.maxCostMicros, job.maxTurns, job.packages, token], ["anthropic", ["anthropic/claude-x"], 50_000, 1, false, null]);
	assert.deepEqual([files, tree, prepared.workspaceReadOnly], [[], ["event.json", "outbox", "parts-draft.json", "prompt.md", "workspace"], true]);
	assert.deepEqual([input.project, input.room, input.taken], ["Acme shop", 10, []]);
	assert.deepEqual(input.repositories.map((r) => [r.key, r.name, r.folders, r.labels]), [["repo-1", "acme/web", ["src/ (3 files)", "src/checkout/ (1 file)", "src/login/ (1 file)"], ["checkout", "bug"]], ["repo-2", "acme/api", ["invoices/ (1 file)"], []]]);
	assert.match(input.repositories[0].readme, /^# A shop /);
	for (const secret of [SECRET, TOKEN, "PAY-SOURCE", root]) assert.ok(!raw.includes(secret), secret);
	assert.deepEqual(w.minted.sort(), ["forgejo:acme/api", "github:acme/web"], "a read token for each, on this host alone");
	assert.deepEqual(w.events, ["credential anthropic", "reserve 50000", "container"]);
	assert.equal(Number(await w.redis.get(w.ledgerKey)), 12_000, "given back down to what was used");
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.proposed, now.read, now.costMicros], ["drafted", [{ name: "Checkout", test: "paying with a new card", label: "checkout", files: ["src/checkout/**"], repo: WEB }, { name: "Invoices", files: ["invoices/**"], repo: API }], [WEB, API], 12_000]);
	const record = w.records.at(-1);
	assert.deepEqual([record.purpose, record.kind, record.target, record.outcome, record.project], ["task-draft", "local", null, "completed", "shop"]);
	assert.ok(!/Checkout|invoices|A shop/.test(JSON.stringify([w.records, w.logs])), "no word of it in a record or a log");
});

test("one project as it is is one proposal however often it is pressed, and a second pickup buys nothing", { skip }, async (t) => {
	const w = await world(t);
	const [one, two] = await Promise.all([w.press(), w.press()]);
	assert.deepEqual([one.outcome, two.outcome].sort(), ["added", "same"]);
	const first = [one, two].find((g) => g.outcome === "added").draft.id;
	await w.run(first);
	assert.deepEqual([(await w.run(first)).reason, w.bought(), (await w.drafts.read(first)).state], ["task-draft-not-needed", 1, "drafted"]);
	assert.equal(w.events.filter((e) => e.startsWith("credential")).length, 1, "and asks nobody anything for it");
	assert.deepEqual(await w.press(), { outcome: "same", id: first });
	assert.equal((await w.press({ again: first })).outcome, "added");
});

test("a repository nobody could read is left out and said, labels nobody could read are none, and with none read nothing is bought", { skip }, async (t) => {
	const w = await world(t);
	w.names["acme/api"] = "gone";
	w.noLabels = true;
	w.agent = hands([PARTS[0], { ...PARTS[1], repo: null }]);
	const { draft } = await w.press();
	await w.run(draft.id);
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.read, now.proposed], ["drafted", [WEB], [{ name: "Checkout", test: "paying with a new card", files: ["src/checkout/**"], repo: WEB }]]);
	assert.ok(w.logs.some((l) => l.event === "parts_draft_repository_unread" && l.why === "failed") || w.logs.some((l) => l.event === "parts_draft_repository_unread" && l.why === "not-found"), JSON.stringify(w.logs));
	const none = await world(t);
	none.names = { "acme/api": "bare" };
	none.noLabels = true;
	const second = (await none.press()).draft;
	assert.equal((await none.run(second.id)).reason, "task-draft-repository-unread");
	const end = await none.drafts.read(second.id);
	assert.deepEqual([end.state, end.why, end.costMicros, none.bought()], ["failed", "repository", 0, 0], "an empty one says nothing either");
});

test("the lower of the cap it was asked with and this worker's is its cap, and what went past its cap is not used", { skip }, async (t) => {
	const lower = await world(t, { cap: 20_000 });
	await lower.run((await lower.press()).draft.id);
	assert.equal(lower.ran.job.maxCostMicros, 20_000);
	const w = await world(t);
	const { draft } = await w.press();
	const job = (await w.parts.resolve({ kind: "task-draft", taskDraft: { id: draft.id, parts: true } })).data;
	const jobDir = tempDir("parts-past-");
	const prepared = await w.parts.prepare(job, { jobDir });
	assert.ok(await w.parts.begin(job));
	await hands(PARTS)(prepared);
	assert.deepEqual(await w.parts.collect({ job, prepared, completed: true, usage: null, pastBound: true }), { drafted: false });
	const now = await w.drafts.read(draft.id);
	assert.deepEqual([now.state, now.why, now.proposed], ["failed", "bound", undefined]);
});

test("a project that changed since the press, or drafts turned off, buys nothing", { skip }, async (t) => {
	for (const change of [(w) => { w.projects[0].members = [WEB]; }, (w) => { w.projects[0].progress = { parts: [{ id: "a", name: "A", label: "a" }], repair: [] }; }, (w) => { w.projects = []; }]) {
		const w = await world(t);
		const { draft } = await w.press();
		change(w);
		assert.equal((await w.run(draft.id)).outcome, "policy");
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, w.bought(), w.minted], ["failed", "changed", 0, 0, []], String(change));
	}
	const off = makePartsDraftRuntime({ drafts: { read: async () => ({ id: "a".repeat(16), state: "pending", project: "shop", same: "x" }), end: async () => true }, projects: () => [], capMicros: 0 });
	assert.equal((await off.resolve({ kind: "task-draft", taskDraft: { id: "a".repeat(16), parts: true } })).result.reason, "task-draft-not-needed");
});

test("one that is unsigned, empty or names nothing that is there is none, with what it cost; a cap, a stop and the clock are said", { skip }, async (t) => {
	for (const change of [(w) => { w.unsigned = true; }, (w) => { w.agent = null; }, (w) => { w.agent = hands([]); }, (w) => { w.agent = hands([{ ...PARTS[0], label: "x", files: ["nope/**"] }]); }, (w) => { w.agent = hands([{ ...PARTS[0], name: "" }]); }]) {
		const w = await world(t);
		change(w);
		const { draft } = await w.press();
		await w.run(draft.id);
		const now = await w.drafts.read(draft.id);
		assert.deepEqual([now.state, now.why, now.costMicros, now.proposed], ["failed", "no-draft", 12_000, undefined], String(change));
	}
	const w = await world(t);
	w.agent = hands([{ ...PARTS[0], test: `paying with ${SECRET}` }]);
	const said = (await w.press()).draft.id;
	await w.run(said);
	assert.ok(!JSON.stringify(await w.drafts.read(said)).includes(SECRET));
	w.exit = { code: 2, exitLineCode: 2, exitReason: "cost-cap" };
	const capped = (await w.press({ again: said })).draft.id;
	await w.run(capped);
	assert.deepEqual([(await w.drafts.read(capped)).state, (await w.drafts.read(capped)).why], ["failed", "cap"]);
	const late = (await w.press({ again: capped })).draft.id;
	w.at += PARTS_DRAFT_WAIT_MS + 1;
	assert.equal((await w.run(late)).reason, "task-draft-not-needed");
	assert.equal((await w.drafts.read(late)).state, "expired");
	const stopped = (await w.press({ again: late })).draft.id;
	assert.equal(await w.drafts.stop(stopped), "stopped");
	assert.equal((await w.run(stopped)).reason, "task-draft-not-needed");
	assert.equal(w.bought(), 2);
});

test("a README that is a link, or that is no text, is none, and one is cut between two characters", async () => {
	const { symlinkSync } = await import("node:fs");
	commit("link", { "a/secret.txt": "HIDDEN" });
	symlinkSync("a/secret.txt", join(root, "link", "README.md"));
	git(join(root, "link"), "add", "-A");
	git(join(root, "link"), "commit", "-qm", "y");
	commit("binary", { "README.md": Buffer.from([1, 0, 2]), "a/x": "x" });
	commit("long", { "README.md": `x${"é".repeat(8192)}`, "a/x": "x" });
	const at = await forge();
	const all = await Promise.all(["link", "binary", "long", "absent"].map((name) => readApart({ remoteUrl: at.url(name), token: TOKEN })));
	// Said first, with the reason: a read that did not finish has no README to look at (issue #1812).
	assert.deepEqual(all.map(({ state, why = null }) => [state, why]), [["read", null], ["read", null], ["read", null], ["unread", "not-found"]]);
	const [link, binary, long] = all;
	assert.deepEqual([link.readme, link.folders, binary.readme], [null, ["a/ (1 file)"], null]);
	assert.ok(long.readme.isWellFormed() && !long.readme.includes("\ufffd") && Buffer.byteLength(long.readme) === 8191);
});
