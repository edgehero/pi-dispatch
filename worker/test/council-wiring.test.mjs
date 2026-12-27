// Issue #1240: a council through the worker itself: its reference on the queue, pickup, the processor, its record in the run
// history. The council runtime is the real one over an in-memory Valkey; the container is a stand-in that writes the votes.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { councilJobId } from "../src/council-record.mjs";
import { COUNCIL_REASONS } from "../src/council-runtime.mjs";
import { projectOf } from "../src/projects.mjs";
import { makeInFlight } from "../src/scoped-limits.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { enqueueCouncilJob } from "../src/queue.mjs";
import { REASONS } from "../src/reason-catalog.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { lackingCapability } from "../src/image-preflight.mjs";
import { agreed, councilWorld, hex, NOW, outputOf, question, settingsOf } from "./helpers/council-world.mjs";
import { withDeferRecords } from "./helpers/defer-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { forwardedInto } from "../src/model-relay-job.mjs";

let index = null;
let importError;
try { index = await import("../src/index.mjs"); } catch (error) { importError = error; }
if (!index && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`council wiring tests are REQUIRED here but bullmq could not import.\n${importError}`);
const skip = index ? false : "bullmq not installed";
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const CAPS = ["council", "councilLooks", "costCap", "modelPolicy", "exitAuth"];
const SETTINGS = { provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null };

/** The worker's own pickup and processor around a council world, with every paid or public seam recorded. */
async function worker({ settings = SETTINGS, caps = CAPS, incr = async () => 1, output = outputOf(agreed()), container = null, readModelRoles = () => ({}), world: made = {} } = {}) {
	const world = await councilWorld(made);
	const calls = [];
	const records = [];
	const redis = withDeferRecords({ incr: async (key) => (calls.push(`count ${key}`), incr(key)), decr: async () => 0, expire: async () => {}, incrby: async (key, by) => (calls.push(`dollars ${key}`), by), decrby: async () => 0, get: async () => null, set: async () => "OK", eval: async () => [0, 0] });
	const processor = index.makeProcessor({
		readModelRoles,
		cancelJob: () => {}, stopContainer: () => {}, redis, inFlight: makeInFlight(), getSettings: () => settings, pauseUntil: () => null, pauseWindowsNewer: () => false, triggersNewer: () => false,
		projects: () => world.projects, now: () => NOW, recordRun: (args) => records.push(args), timeoutMs: 100_000,
		deps: {
			councilRuntime: world.runtime,
			imagePreflight: async (job) => { const lacking = lackingCapability(job, caps); return lacking ? { [lacking.result]: "img", declared: caps } : { ok: true, piVersion: "1.10.0", capabilities: caps }; },
			mintToken: async () => (calls.push("mint"), "tok"), isDefaultBranchProtected: async () => true,
			prepareWorkspace: async (job) => { calls.push("prepare"); const jobDir = tempDir("pd-council-wiring-"); mkdirSync(join(jobDir, "outbox"), { recursive: true }); return world.runtime.prepare(job, { jobDir }); },
			runContainer: async ({ job, prepared }) => {
				calls.push("container");
				world.seen = { job, prepared };
				if (container) return container({ job, prepared });
				const bytes = JSON.stringify(output);
				writeFileSync(join(prepared.outboxDir, "council.json"), bytes);
				Object.defineProperty(prepared, "councilDigest", { value: hex(bytes) });
				Object.defineProperty(prepared, "councilReason", { value: null });
				return { code: 0, aborted: false, turns: 1, tokens: { input: 10, output: 2, cost: 0.05 }, exitAuth: "verified" };
			},
			folderProject: () => (calls.push("folder"), null),
			collectChain: async () => (calls.push("chain"), { enqueued: 0, refused: 0 }), collectPlan: async () => (calls.push("plan"), null),
			cleanup: async () => {}, comment: async () => calls.push("comment"), checkProviderCredential: () => ({ ok: true }), log: () => {},
		},
	});
	const id = (await world.ask()).council;
	const [jobId, queued] = [...world.jobs].at(-1) ?? [councilJobId(id), { data: { kind: "council", council: { id } } }];
	const run = async () => {
		const moves = [];
		const job = { id: jobId, name: "council", attemptsMade: 0, opts: { attempts: 1 }, timestamp: NOW, data: structuredClone(queued.data), moveToDelayed: async (at) => moves.push(at), updateData: async (data) => calls.push(["update", data]) };
		const out = await processor(job, "token", new AbortController().signal).catch((error) => ({ thrown: error }));
		return { out, job, moves };
	};
	return { world, calls, records, id, jobId, run };
}

test("a council is a reference queued once, under its own id, with one attempt, at the version that first queued one", async () => {
	const added = [];
	const queue = { add: async (...args) => added.push(args) };
	const id = "a".repeat(64);
	assert.equal(await enqueueCouncilJob(queue, { id }, councilJobId(id)), councilJobId(id));
	assert.deepEqual(added[0].slice(0, 2), ["council", { kind: "council", council: { id }, dataVersion: 22 }]);
	assert.deepEqual([added[0][2].jobId, added[0][2].attempts], [councilJobId(id), 1]);
	for (const bad of [[{ id: "x" }, councilJobId(id)], [{ id }, "council-x"], [{}, councilJobId(id)]]) await assert.rejects(enqueueCouncilJob(queue, ...bad));
	assert.equal(added.length, 1);
});

test("a council through the worker: one container, read only of everything, its votes counted and its project charged", { skip }, async () => {
	const w = await worker();
	const { out } = await w.run();
	assert.equal(out.outcome, "completed");
	const record = await w.world.store.read(w.id);
	assert.deepEqual([record.state, record.outcomes, record.would, record.costMicros], ["finished", ["would-settle"], "per-key", 50_000]);
	assert.equal(w.calls.filter((c) => c === "container").length, 1);
	for (const never of ["mint", "comment", "chain", "plan", "folder"]) assert.ok(!w.calls.includes(never), `${never} is not a council's`);
	assert.deepEqual([w.world.seen.job.maxCostMicros, w.world.seen.job.packages, w.world.seen.job.github], [300_000, false, false]);
	assert.equal(w.world.seen.prepared.workspaceReadOnly, true);
	assert.equal(w.records.length, 1);
	assert.equal(w.records[0].project, "api", "the asking run's project, whose caps and share hold it");
	assert.equal((await w.run()).out.reason, "council-not-needed", "a Retry of the job buys nothing");
	assert.equal(w.calls.filter((c) => c === "container").length, 1);
});

test("a deployment with a role map holds its councils all the same, on the members' own models", { skip }, async () => {
	const w = await worker({ caps: [...CAPS, "modelRoles"], readModelRoles: () => ({ default: { small: "openai/gpt-5.4-mini" } }) });
	assert.equal((await w.run()).out.outcome, "completed");
	assert.deepEqual([w.world.seen.job.modelRoles, w.world.seen.job.models], [undefined, ["anthropic/claude-opus-5-5", "openrouter/openai/gpt-5.2", "openrouter/typesafe/jev-1.13"]]);
	assert.deepEqual((await w.world.store.read(w.id)).outcomes, ["would-settle"]);
});

test("a refusal after the hold gives it back and ends the council: a worker's own cap, an older image, a container that never started", { skip }, async () => {
	const cases = [
		[{ settings: { ...SETTINGS, dailyCap: 0 } }, ["cap-reached"], "over-budget"],
		[{ caps: CAPS.filter((c) => c !== "council") }, ["failed"], "job-image-council-unsupported"],
	];
	for (const [made, outcomes, reason] of cases) {
		const w = await worker(made);
		const { out } = await w.run();
		assert.deepEqual([out.outcome, out.reason], ["policy", reason], reason);
		const record = await w.world.store.read(w.id);
		assert.deepEqual([record.state, record.outcomes, record.why], ["finished", outcomes, reason]);
		assert.ok(!w.calls.includes("container"));
		assert.deepEqual(await w.world.store.day("api", "2026-12-13"), { held: 0, spent: 0, councils: 0 });
	}
	const { InfraRetry } = await import("../src/processor.mjs");
	const w = await worker({ container: () => { throw new InfraRetry("no daemon", { reason: "container-never-started", budgetReserved: false }); } });
	assert.ok((await w.run()).out.thrown);
	const record = await w.world.store.read(w.id);
	assert.deepEqual([record.state, record.outcomes, record.costMicros], ["finished", ["failed"], null]);
	assert.deepEqual(await w.world.store.day("api", "2026-12-13"), { held: 0, spent: 0, councils: 0 }, "nothing ran, so nothing was spent");
});

test("both ways through pickup, with a host budget and without one, end a council that did not complete", () => {
	assert.equal([...source("index.mjs").matchAll(/if \(isCouncil\(job\.data\) && result\?\.outcome !== "completed"\) await deps\.councilRuntime\?\.refused\(job\.data, result\);/g)].length, 2);
});

test("a container that may have run and left no word keeps its hold spent", { skip }, async () => {
	const w = await worker({ container: () => { throw new Error("the daemon went away"); } });
	assert.ok((await w.run()).out.thrown);
	assert.deepEqual((await w.world.store.read(w.id)).outcomes.at(-1), "failed");
	assert.deepEqual(await w.world.store.day("api", "2026-12-13"), { held: 0, spent: 300_000, councils: 1 });
});

test("pickup: what a person did meanwhile ends it with no slot and no spend, and a newer release's file holds it", { skip }, async () => {
	const w = await worker();
	w.world.requests.question.set(hex("q"), question({ state: "answered", answer: { decisionId: "gh-9", actor: { kind: "operator", id: hex("ops") }, text: "/choose per-key", choice: "per-key", at: NOW } }));
	const { out } = await w.run();
	assert.deepEqual([out.outcome, out.reason, out.budgetReserved], ["policy", "council-taken-over", false]);
	assert.deepEqual(w.calls, []);
	assert.equal(w.records.length, 1, "and it has its record");
	const newer = await worker();
	newer.world.standing = Object.assign(new Error("newer"), { newer: true });
	const held = await newer.run();
	assert.equal(held.out.thrown?.name, "DelayedError");
	assert.equal(held.moves.length, 1);
	assert.equal((await newer.world.store.read(newer.id)).state, "queued");
	assert.equal(held.job.data.kind, "council", "still a reference in the queue");
});

test("a run record names its council by id alone, under its own purpose and its item, pickup's refusals included", () => {
	const id = "a".repeat(64);
	const at = { startedAt: "2030-01-15T10:00:00.000Z", endedAt: "2030-01-15T10:00:02.000Z" };
	const council = Object.defineProperty({ id }, "item", { value: "acme/api#131" });
	const ran = buildRecord({ job: { id: councilJobId(id), data: { kind: "local", purpose: "council", provider: "anthropic", model: "m", council } }, result: { outcome: "completed" }, ...at });
	assert.deepEqual([ran.purpose, ran.council, ran.target], ["council", { id }, "acme/api#131"]);
	const refused = buildRecord({ job: { id: councilJobId(id), data: { kind: "council", council: { id } } }, result: { outcome: "policy", reason: "council-day-cap" }, ...at });
	assert.deepEqual([refused.kind, refused.purpose, refused.council, refused.reason, refused.target], [null, "council", { id }, "council-day-cap", null]);
	assert.deepEqual(buildRecord({ job: { id: "x", data: { kind: "council", council: { id, input: "private" } } }, result: { outcome: "policy" }, ...at }).council, { id }, "and nothing else a queue could hold");
	assert.equal(buildRecord({ job: { id: "x", data: { kind: "council", council: { id: "../../x" } } }, result: { outcome: "policy" }, ...at }).council, undefined);
	for (const reason of COUNCIL_REASONS) assert.ok(REASONS[reason], `${reason} has its words`);
});

test("the image must say it can hold a council, and a council is nobody's workload", () => {
	const job = { kind: "local", purpose: "council", council: { id: "a".repeat(64) }, provider: "anthropic", model: "m", models: ["anthropic/m"], maxCostUsd: "0.30", maxCostMicros: 300_000, packages: false };
	assert.equal(lackingCapability(job, CAPS.filter((c) => c !== "council"))?.reason, "job-image-council-unsupported");
	assert.equal(lackingCapability(job, CAPS.filter((c) => c !== "councilLooks"))?.reason, "job-image-council-unsupported", "an image of 5.8.1 would refuse the input as a whole (issue #1241)");
	assert.equal(lackingCapability(job, CAPS), null);
	// A set of questions (issue #1566) needs a runner that votes on each of them; one that does not still serves every other council.
	const set = { ...job, council: { ...job.council, set: true } };
	const lacking = lackingCapability(set, CAPS);
	assert.deepEqual([lacking?.reason, lackingCapability(set, [...CAPS, "councilSets"]), lackingCapability({ ...job, council: { ...job.council, set: false } }, CAPS)], ["job-image-council-unsupported", null, null]);
	assert.equal(projectOf(job, [{ id: "api", members: ["github:acme/api"] }]), null, "its project is the one pickup reads off the council");
});

test("a council's folder is its runtime's, whatever prepares the others, and a worker that cannot hold one refuses and leaves nothing", async () => {
	const world = await councilWorld();
	await world.ask();
	const { data } = await world.runtime.resolve([...world.jobs.values()][0].data, [...world.jobs.keys()][0]);
	const never = async () => assert.fail("no other preparer takes it");
	const jobsDir = tempDir("pd-council-jobs-");
	const prepared = await makePrepareWorkspace({ jobsDir, preparers: { local: never }, councilRuntime: world.runtime })(data, null);
	assert.ok(existsSync(join(prepared.jobDir, "council.json")));
	assert.deepEqual(readdirSync(prepared.workspace), []);
	const without = tempDir("pd-council-jobs-");
	assert.equal((await makePrepareWorkspace({ jobsDir: without, preparers: { local: never } })(data, null)).reason, "council-unavailable");
	assert.deepEqual(readdirSync(without), []);
});

test("the container gets no global extension, nothing forwarded and a read-only workspace", () => {
	const container = source("run-container.mjs");
	for (const field of ["allowGlobalExtensions", "workspaceReadOnly"]) assert.ok(container.split("\n").find((l) => l.trimStart().startsWith(`${field}:`) && l.includes("job.council")), field);
	assert.match(container, /const forwardedNames = forwardedInto\(job, forwardEnv\);/, "the names a container gets are that rule's");
	for (const job of [{ council: {} }, { answerDraft: {} }, { watch: {} }, { questionGrouping: {} }, { modelPoolCheck: {} }, { dispatcherDecision: {} }, { taskDraft: {} }, { fixDraft: {} }, { purpose: "merge-review" }]) assert.deepEqual(forwardedInto(job, ["TOOL_KEY"]), [], JSON.stringify(job));
	assert.deepEqual(forwardedInto({ kind: "local" }, ["TOOL_KEY"]), ["TOOL_KEY"], "an ordinary job gets them");
	assert.match(source("start.mjs"), /job\.modelPoolCheck \|\| job\.council \? \[\] : config\.forwardEnv/, "and its credentials are judged without it");
	assert.match(source("start.mjs"), /const councilTicker = setInterval\(\(\) => \{ void councilRuntime\.tick\(\); \}, 60_000\);\n\tcouncilTicker\.unref\?\.\(\);/, "the sweep runs every minute and holds no process open");
	assert.match(source("start.mjs"), /job\?\.data\?\.council === undefined && \(record\.outcome === "failed"/, "a council that failed is no failed run of its project: its roadmap is not made due by one");
});
