import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeProcessor } from "../src/index.mjs";
import { makeReadModelPools } from "../src/model-pools-file.mjs";
import { makeMergeReview, mergeReviewJobId } from "../src/merge-review.mjs";
import { modelSelectionGenerationOf } from "../src/model-selection-generation.mjs";
import { identityForModelSelection, storedSelectionIdentityOf } from "../src/model-selection-state.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { enqueueMergeReviewJob } from "../src/queue.mjs";
import { gateSubjectOf } from "../src/merge-gate.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A review of an automation that draws its model from a pool, queued as the gate queues it and taken by the real pickup.
const NOW = 1_800_000_000_000;
const HEAD = "a".repeat(40);
const POOL = ["openai/a", "anthropic/b"];
const POOLS = { default: { strong: { candidates: POOL }, reviewers: { candidates: ["google/g", "openai/r"], weights: { "openai/r": 3 } } }, web: { reviewers: { candidates: ["openai/web-only"] } } };
const RUN = { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links in docs/.", models: POOL, modelSelection: { strategy: "random", candidates: POOL }, maxCostUsd: "1", mergeGrant: { paths: ["docs/**"], maxFiles: 5, maxLines: 100, review: { flow: "review", maxCostUsd: "0.30" } } };
const entry = (run = {}) => ({ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { ...RUN, ...run } });

async function review({ doc = { version: 17, triggers: [entry()] }, randomInt = (max) => max - 1, projects = [], redis = modelSelectionRedis(), deps = {} } = {}) {
	const triggersPath = join(tempDir("pi-review-pool-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify(doc));
	const job = { id: "repeat:docs:1", data: { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: RUN.task, trigger: { id: "docs", pattern: "0 3 * * *" } } };
	const record = { jobId: "repeat:docs:1", outcome: "completed", endedAt: new Date(NOW).toISOString(), loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };
	const reference = { subject: { ...gateSubjectOf(job, record), head: HEAD }, head: HEAD, base: "b".repeat(40), pullRequest: 5 };
	let queued = null;
	await enqueueMergeReviewJob({ add: async (name, data, opts) => (queued = { name, data, id: opts.jobId }) }, reference, { jobId: mergeReviewJobId(reference.subject.runId, HEAD) });
	const ran = [], records = [];
	const mergeReview = makeMergeReview({ triggersPath, now: () => NOW, enqueueStep: async () => {}, mint: async () => "tok", store: { setReview: async () => true, reviewOf: async () => null, placedOf: async () => null, markReviewMissed: async () => 0 } });
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: "openai", model: "default", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		readModelPools: makeReadModelPools({ triggersPath }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (r) => records.push(r),
		deps: { mergeReview, imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap"] }), now: new Date(NOW), checkFailoverCandidate: async () => null, randomInt, mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), runContainer: async (args) => (ran.push(args.job), { code: 0, aborted: false }), cleanup: async () => {}, log: () => {}, comment: async () => {}, ...deps },
		projects: () => projects,
	});
	const taken = { queueName: "github", name: queued.name, id: queued.id, timestamp: NOW, attemptsMade: 0, data: queued.data, moveToDelayed: async () => {}, updateData: async (data) => { taken.data = data; } };
	const result = await processor(taken, "lock", new AbortController().signal);
	return { result, ran, records, taken, redis };
}

test("a review of an automation with a pool draws its model, as the work does", async () => {
	const { result, ran } = await review();
	assert.equal(result.reason ?? null, null);
	assert.equal(ran.length, 1);
	assert.equal(`${ran[0].provider}/${ran[0].model}`, POOL[0]);
	assert.deepEqual(ran[0].models, [POOL[0]]);
});

test("a review of its own pool draws from that one, and its automation's model fields are no part of it", async () => {
	const own = entry({ modelSelection: { strategy: "random", pool: "strong" }, models: undefined, mergeGrant: { ...RUN.mergeGrant, review: { ...RUN.mergeGrant.review, pool: "reviewers" } } });
	const { result, ran, records } = await review({ doc: { version: 27, modelPools: POOLS, triggers: [own] }, randomInt: () => 0 });
	assert.equal(result.reason ?? null, null);
	assert.equal(`${ran[0].provider}/${ran[0].model}`, "google/g");
	assert.deepEqual(records.at(-1).result.modelSelectionInfo, { strategy: "random", candidates: POOLS.default.reviewers.candidates, pool: "reviewers", weights: POOLS.default.reviewers.weights });
	// A fixed model on the automation gives way to the review's pool as well.
	const fixed = entry({ modelSelection: undefined, models: undefined, provider: "anthropic", model: "fixed", mergeGrant: own.run.mergeGrant });
	assert.equal((await review({ doc: { version: 27, modelPools: POOLS, triggers: [fixed] } })).ran[0].model, "r");
});

test("a project's version of the review's pool is the reviewed repository's", async () => {
	const own = entry({ mergeGrant: { ...RUN.mergeGrant, review: { ...RUN.mergeGrant.review, pool: "reviewers" } } });
	const doc = { version: 27, modelPools: POOLS, triggers: [own] };
	assert.equal((await review({ doc, projects: [{ id: "web", members: ["github:acme/web"] }] })).ran[0].model, "web-only");
	assert.equal((await review({ doc, projects: [{ id: "web", members: ["github:acme/other"] }] })).ran[0].model, "r");
});

test("a review of a pool nobody has is refused by that name, with nothing started", async () => {
	const own = entry({ mergeGrant: { ...RUN.mergeGrant, review: { ...RUN.mergeGrant.review, pool: "gone" } } });
	const { result, ran } = await review({ doc: { version: 27, triggers: [own] } });
	assert.deepEqual([result.outcome, result.reason, ran.length], ["policy", "model-pool-unknown", 0]);
});

test("a review picked up again keeps the model it drew, whatever a new draw would have been (#1687)", async () => {
	// The queue holds the reference alone, as every release put it there, so what it drew hangs on the job's id and queue time.
	const redis = modelSelectionRedis();
	const stopped = await review({ redis, randomInt: () => 0, deps: { prepareWorkspace: async () => { throw new InfraRetry("not yet", { reason: "container-never-started", budgetReserved: false }); } } }).catch((error) => error);
	assert.equal(stopped.name, "InfraRetry");
	const again = await review({ redis, randomInt: (max) => max - 1 });
	assert.deepEqual(again.ran.map((job) => job.model), ["b"]);
	assert.equal((await review({ randomInt: (max) => max - 1 })).ran[0].model, "a", "the other draw would have been the other model");
});

test("the choice of a review that leaves the line is known by the id its pickup gives it", () => {
	const review = { id: "merge-review-1", timestamp: 5, queueName: "pi-jobs", data: { kind: "merge-review", mergeReview: { subject: { runId: "gh-1" } } } };
	const atPickup = identityForModelSelection({ ...review, data: { ...review.data, modelSelectionGeneration: modelSelectionGenerationOf(review.id) } });
	assert.equal(storedSelectionIdentityOf(review), atPickup);
	assert.equal(storedSelectionIdentityOf({ ...review, queueName: undefined }, { queueName: "pi-jobs" }), atPickup);
	assert.equal(storedSelectionIdentityOf({ ...review, data: { kind: "github", modelSelection: undefined } }), null);
	for (const file of ["cancel-state", "recovery-queue"]) assert.match(readFileSync(new URL(`../src/${file}.mjs`, import.meta.url), "utf8"), /const stored = storedSelectionIdentityOf\(job, .*\n\s*if \(stored !== null\) await dropModelSelection\(redis, stored/, file);
});
