import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { poolProvidersOf } from "../src/doctor-bundles.mjs";
import { jobNeeds } from "../src/capabilities.mjs";
import { placeJob } from "../src/job-placement.mjs";
import { makeFolderLoginHere } from "../src/login-runs.mjs";
import { mixedBillingPoolChecks, modelSubjects } from "../src/doctor.mjs";
import { cooldownModelRefs, resolveConfiguredModelRuns } from "../src/model-observation.mjs";
import { poolCandidatesOf } from "../src/model-pool-checks.mjs";
import { possibleJobsOf } from "../src/never-takes-effect.mjs";
import { pickupCooldownRefs } from "../src/pickup-read.mjs";
import { estimateReserve } from "../src/reserve-estimate.mjs";
import { subscriptionCatalogChecks } from "../src/subscription-catalog-doctor.mjs";
import { checkTriggersText } from "../src/triggers-check.mjs";

// Issue #1683: everything beside the pickup that says what an automation's jobs would run on, asked of one that names a shared pool.
const named = (pool) => ({ strategy: "random", pool });
const POOLS = { default: { strong: { candidates: ["openai/a", "openrouter/x"] }, reviewers: { candidates: ["anthropic/r"] } }, ops: { strong: { candidates: ["anthropic/ops"] } } };
const PROJECTS = [{ id: "ops", members: ["github:acme/ops"] }];
const DEPLOYMENT = { provider: "openai", model: "default" };
const plans = (...on) => (provider) => (on.includes(provider) ? { managed: true, ok: true, extraUsageCreditMicros: null } : undefined);

/**
 * Every source that reads `modelSelection`, and why a bare name cannot surprise it: `resolved` asks model-pools.mjs or is handed what
 * it answered, `carries` copies the field or asks only whether it is there, `strict` judges with `modelSelectionProblem`, which refuses
 * a bare name. A new reader has to say which it is.
 */
const READERS = {
	"worker/src": {
		resolved: ["agent-needs", "doctor", "env-allowlist", "index", "login-next", "login-over", "login-place", "login-runs", "model-agents", "model-observation", "model-pool-checks", "model-pool-notes", "model-pools", "model-selection", "never-takes-effect", "pickup-read", "reserve-estimate", "subscription-catalog-doctor", "subscription-runtime"],
		carries: ["agents", "capabilities", "cron", "effective-job", "image-preflight", "job-data-version", "job-id", "local-event", "local-job", "merge-review", "model-roles", "model-selection-generation", "model-selection-policy", "model-selection-state", "new-task", "outbox", "pickup-file-gates", "processor", "question-runtime", "queue", "recovery-queue", "review-stage", "roadmap-drive-start", "run-history", "schedules", "start", "triggers", "triggers-file", "workspace-checkpoint"],
		strict: ["fork-policy", "model-ref"],
	},
	"receiver/src": { carries: ["filter", "filter-azure", "filter-forgejo", "filter-gitlab", "trigger-groups"] },
};

test("every file that reads a pool is known to have the models in the name's place, or to carry the name alone", () => {
	for (const [folder, by] of Object.entries(READERS)) {
		const at = fileURLToPath(new URL(`../../${folder}/`, import.meta.url));
		const reading = readdirSync(at).filter((file) => file.endsWith(".mjs") && /\bmodelSelection\b/.test(readFileSync(at + file, "utf8"))).map((file) => file.slice(0, -4)).sort();
		assert.deepEqual(reading, Object.values(by).flat().sort(), `${folder}: a new reader of modelSelection meets a shared pool's name; resolve it (model-pools.mjs) and name the file here`);
	}
});

test("doctor judges the models of every version a job can meet, the review's pool under the review's cap, and a pool that is not there", () => {
	const run = { label: "Fix", kind: "github", modelSelection: named("strong"), maxCostUsd: "3", review: { flow: "review", pool: "reviewers", maxCostUsd: "0.5" }, secretNames: ["KEY"] };
	const out = resolveConfiguredModelRuns({ runs: [run], deployment: DEPLOYMENT, modelPools: POOLS, projects: PROJECTS });
	assert.deepEqual(out.checks, [], "naming a pool allows its models, so no list has to hold them");
	assert.deepEqual(out.runs.map((row) => [row.label, row.modelSelection.candidates, row.maxCostUsd, row.secretNames]), [
		["Fix", ["openai/a", "openrouter/x"], "3", ["KEY"]],
		["Fix (project ops)", ["anthropic/ops"], "3", ["KEY"]],
		["Fix, its review", ["anthropic/r"], "0.5", []],
	]);
	assert.deepEqual(resolveConfiguredModelRuns({ runs: [{ ...run, review: undefined, repo: "acme/ops" }], deployment: DEPLOYMENT, modelPools: POOLS, projects: PROJECTS }).runs.map((row) => row.modelPool.scope), ["ops"], "a named repository has one project");
	assert.deepEqual(cooldownModelRefs([run], DEPLOYMENT, { modelPools: POOLS, projects: PROJECTS }), ["openai/a", "openrouter/x", "anthropic/ops", "anthropic/r"]);
	const gone = resolveConfiguredModelRuns({ runs: [{ label: "Docs", kind: "github", modelSelection: named("nobody") }], deployment: DEPLOYMENT, modelPools: POOLS, projects: PROJECTS });
	assert.deepEqual([gone.runs.length, gone.checks.length, gone.checks[0].ok, gone.checks[0].warn, gone.checks[0].reason], [0, 1, false, false, "model-pool-unknown"]);
	const partly = resolveConfiguredModelRuns({ runs: [{ label: "Docs", kind: "github", modelSelection: named("ops-only") }], deployment: DEPLOYMENT, modelPools: { ops: { "ops-only": { candidates: ["openai/a"] } } }, projects: PROJECTS });
	assert.deepEqual([partly.runs.length, partly.checks[0].warn], [1, true]);
	assert.match(partly.checks[0].label, /named ops-only outside project ops/);
});

test("doctor names an automation whose shared pool mixes a plan and a key with no dollar limit", () => {
	const lines = (maxCostUsd) => mixedBillingPoolChecks(modelSubjects({ runs: [{ label: "Fix", kind: "github", repo: "acme/web", modelSelection: named("strong"), maxCostUsd }], deployment: DEPLOYMENT, modelPools: POOLS, projects: PROJECTS }), { verdictOf: plans("openai") });
	const [refused] = lines(undefined);
	assert.equal(refused.ok, false);
	assert.match(refused.label, /^Fix: its random pool mixes billing classes on this host/);
	assert.equal(lines("2").every((line) => line.ok), true);
	assert.equal(lines("none").every((line) => line.ok), true);
});

test("triggers check names the automations whose pool is not there or needs a dollar limit, and still takes the file", () => {
	const row = (run, more = {}) => ({ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", ...run }, ...more });
	const judge = (triggers, modelPools = POOLS) => checkTriggersText(JSON.stringify({ version: 27, modelPools, triggers }), "/d/triggers.json", { env: { GITHUB_INGEST: "webhook", WEBHOOK_SECRET: "set" }, now: () => 0 });
	const out = judge([row({ modelSelection: named("nobody") }), row({ modelSelection: named("strong") }), row({ modelSelection: named("strong"), maxCostUsd: "2" }), row({ modelSelection: named("strong"), maxCostUsd: "none" }), row({ review: { flow: "review", pool: "strong" } }), row({ modelSelection: named("nobody") }, { off: true })]);
	assert.equal(out.ok, true);
	const said = out.notes.filter((note) => /shared pool/.test(note));
	assert.equal(said.length, 3, said.join("\n"));
	assert.match(said[0], /no shared pool is named nobody .* refused as model-pool-unknown/);
	assert.match(said[1], /the shared pool strong .* no dollar limit.*auth-route-unbounded/);
	assert.match(said[2], /, its review: the shared pool strong /);
	assert.deepEqual(judge([row({ modelSelection: { strategy: "random", candidates: ["openai/a", "openrouter/x"] }, models: ["openai/a", "openrouter/x"] })]).notes.filter((note) => /pool/.test(note)), [], "a pool of its own is said by doctor, as before");
	const two = { default: { strong: { candidates: ["openai/a", "anthropic/b"] }, keys: { candidates: ["openrouter/a", "deepseek/b"] }, one: { candidates: ["openai/a", "openai/b"] } } };
	assert.deepEqual(["strong", "keys", "one"].map((name) => judge([row({ modelSelection: named(name) })], two).notes.filter((note) => /no dollar limit/.test(note)).length), [1, 0, 0], "two providers either of which may be on a plan");
	assert.match(judge([row({ modelSelection: named("only") })], { ops: { only: { candidates: ["openai/a"] } } }).notes.join("\n"), /only project ops has a shared pool named only/);
});

test("the other readers take the pool's models: catalogue, bundles, paid check, cooldowns, estimate, never takes effect", () => {
	const run = { kind: "github", modelSelection: named("strong"), review: { flow: "review", pool: "reviewers" }, maxCostUsd: "2" };
	const catalogue = subscriptionCatalogChecks({ connections: [{ id: "c", provider: "openai", adapter: "openai-chatgpt", active: true }], runs: [{ label: "Fix", ...run }], modelPools: { default: { strong: { candidates: ["openai/gpt-5.1"] } } } });
	assert.match(catalogue[0].label, /openai\/gpt-5\.1 .*model pool strong/);
	assert.deepEqual(poolProvidersOf(run, POOLS), ["openai", "openrouter", "anthropic"]);
	assert.deepEqual(poolCandidatesOf(run, POOLS), { work: ["openai/a", "openrouter/x", "anthropic/ops"], review: ["anthropic/r"] });
	assert.deepEqual(poolCandidatesOf({ modelSelection: { strategy: "random", candidates: ["openai/a"] } }, POOLS), { work: ["openai/a"], review: [] });
	assert.deepEqual(pickupCooldownRefs(run, { modelPools: POOLS, projects: ["ops"] }), ["anthropic/ops"]);
	const estimate = estimateReserve(run, { modelPools: POOLS, notional: new Set(["openai"]) });
	assert.deepEqual([estimate.pool.mixed, estimate.pool.candidates], [true, 2]);
	assert.deepEqual(estimateReserve(run, { modelPools: {} }), { unknown: true });
	const entry = { on: { type: "label", any: ["fix"] }, run };
	assert.deepEqual(possibleJobsOf(entry, { settings: DEPLOYMENT, modelPools: POOLS, projects: PROJECTS }).map((job) => `${job.provider}/${job.model}`), ["openai/a", "openrouter/x", "anthropic/ops"]);
	assert.equal(possibleJobsOf(entry, { settings: DEPLOYMENT, modelPools: {} }), null);
});

test("a job of a shared pool is placed by no login, since its models are the pool's to say later, and by those of a model it names itself", () => {
	const loginsAsked = { openai: "work", anthropic: "home" };
	const logins = (modelSelection) => jobNeeds({ kind: "github", repo: "acme/web", flow: "fix", modelSelection, loginsAsked }).filter((need) => need.startsWith("a:")).sort();
	assert.deepEqual(logins(named("strong")), []);
	assert.deepEqual(jobNeeds({ kind: "github", repo: "acme/web", flow: "fix", modelSelection: named("strong"), auxiliaryModels: ["anthropic/b"], loginsAsked }).filter((need) => need.startsWith("a:")), ["a:anthropic:home"]);
	assert.deepEqual(logins({ strategy: "random", candidates: ["openai/a"] }), ["a:openai:work"]);
});

test("a folder's task asks where the logins of the pool's models are", async () => {
	const asked = [];
	const here = (modelPools) => makeFolderLoginHere({ loginSource: async () => ({ logins: { anthropic: "home" } }), loginPlace: async (job) => (asked.push(job), { wait: true }), getSettings: () => DEPLOYMENT, readModelPools: () => modelPools })({ kind: "local", folder: "/srv/a", modelSelection: named("reviewers") }, "j1", { queuedAt: 0 });
	assert.equal(await here(POOLS), false);
	assert.deepEqual(asked, [{ provider: "anthropic" }]);
	assert.equal(await here({}), true, "a name nobody has is the pickup's to refuse, not a machine's to wait for");
	assert.equal(asked.length, 1);
});

test("where a shared pool's job goes to one machine for another reason, it goes to the one that keeps its login, since nothing moves it from there", async () => {
	const row = (name, caps) => ({ name, caps, routes: true, staleMs: 0 });
	const hosts = [row("c", "b:docker"), row("a", "b:docker,s:x"), row("b", "a:openai:work,b:docker,s:x")];
	const fields = { kind: "github", repo: "acme/web", flow: "fix", secretsProfile: "x", modelSelection: named("strong"), loginsAsked: { openai: "work" } };
	const queues = async (rows, job) => [...new Set(await Promise.all(Array.from({ length: 40 }, (_, i) => placeJob({ readHosts: () => rows })(`gh-${i}`, job))))].sort();
	assert.deepEqual(await queues(hosts, fields), ["pi-jobs@b"]);
	// A preference and no need: with the login nowhere, or on two machines, each capable machine takes its part; with no other reason, the shared queue does.
	assert.deepEqual(await queues([hosts[0], hosts[1], row("b", "b:docker,s:x")], fields), ["pi-jobs@a", "pi-jobs@b"]);
	assert.deepEqual(await queues([hosts[0], row("a", "a:anthropic:home,b:docker,s:x"), hosts[2]], { ...fields, loginsAsked: { openai: "work", anthropic: "home" } }), ["pi-jobs@a", "pi-jobs@b"]);
	assert.deepEqual(await queues(hosts, { ...fields, secretsProfile: undefined }), ["pi-jobs"]);
	assert.deepEqual(await queues(hosts, { ...fields, modelSelection: { strategy: "random", candidates: ["anthropic/a"] } }), ["pi-jobs@a", "pi-jobs@b"], "a pool of its own asks by its models, as before");
});
