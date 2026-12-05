import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scheduleBranch } from "../src/branch.mjs";
import { buildGithubPrompt } from "../src/github-prompt.mjs";
import { jobDataVersionFor } from "../src/job-data-version.mjs";
import { prepareGithubWorkspace } from "../src/prepare-github.mjs";
import { targetFor } from "../src/run-history.mjs";
import { cronPlacement, loadSchedules } from "../src/schedules.mjs";
import { cronJobId, isCronTriggerOf } from "../src/trigger-identity.mjs";
import { parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #834: a cron trigger may name a GitHub repository instead of a folder. Its job is a forge job marked `cron: true`,
// with no issue or pull request and no event text: its task is the reviewed file's, and it works on pi/issue-cron-<id>.

const ENTRY = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links in docs/." } };
const fileOf = (triggers, version = 17) => JSON.stringify({ version, triggers });
const parse = (entry) => parseTriggers(fileOf([entry]), "triggers.json");
const isConfigError = (error) => error?.piDispatchConfig === true;

test("a cron trigger on a GitHub repository loads as a forge run with the cron entry's on", () => {
	const [t] = parse({ ...ENTRY, run: { ...ENTRY.run, maxCostUsd: "0.50", worker: "build3" } });
	assert.deepEqual(t.on, { type: "cron", id: "docs", pattern: "0 3 * * *" });
	assert.equal(t.run.kind, "github");
	assert.equal(t.run.repository, "acme/web");
	assert.equal(t.run.flow, "tidy-docs");
	assert.equal(t.run.task, "Fix broken links in docs/.");
	assert.equal(t.run.maxCostUsd, "0.50");
	assert.equal(t.run.worker, "build3");
	assert.equal(Object.hasOwn(t.run, "folder"), false);
});

test("a file holding one is stamped 17, and a file without one keeps the version it had", () => {
	assert.equal(triggersFileVersionFor({ version: 17, triggers: [ENTRY] }), 17);
	const local = { on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "tidy", task: "t" } };
	assert.equal(triggersFileVersionFor({ version: 1, triggers: [local] }), 1);
	// An Azure label rule's repository is a name within its project, never a cron run on a repository.
	const azure = { on: { type: "label", any: ["x"] }, run: { kind: "azure", flow: "f", repository: "web" } };
	assert.equal(triggersFileVersionFor({ version: 1, triggers: [azure] }), 1);
});

test("each run key with no meaning on a repository cron run is refused by name", () => {
	for (const [key, value] of [["folder", "/p"], ["github", true], ["command", "x"], ["portfolio", true], ["resume", true], ["awaitInput", true], ["statusComment", true], ["recover", true], ["replicas", 2], ["waitFor", []], ["instructions", "be brief"]]) {
		assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, [key]: value } }), (e) => isConfigError(e) && e.message.includes(`run.${key} is not available on a cron run on a repository`), key);
	}
	// Approval gates are refused before the entry is read as a cron run: they need a resumable run, which this is not.
	for (const [key, value] of [["gates", ["x"]], ["gateTimeout", 3], ["gateBudgetRaiseUsd", "1"]]) {
		assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, [key]: value } }), (e) => isConfigError(e) && e.message.includes("run.gates"), key);
	}
});

test("run.mayMerge stays refused on a cron trigger, on a repository too", () => {
	assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, mayMerge: true } }), (e) => isConfigError(e) && e.message.includes("run.mayMerge"));
});

test("the repository must be a GitHub owner/name", () => {
	for (const repository of [undefined, "", "acme", "acme/", "/web", "acme/web/x", "acme/..", "acme/.", "-acme/web", "ac me/web", 7]) {
		assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, repository } }), (e) => isConfigError(e) && e.message.includes("owner/name"), String(repository));
	}
	for (const repository of ["acme/web", "a/b", "acme-co/web.site", "a1/x_y-z.z"]) assert.equal(parse({ ...ENTRY, run: { ...ENTRY.run, repository } })[0].run.repository, repository);
});

test("the trigger id must make a whole branch name: no dot, 1 to 64 characters", () => {
	for (const id of ["a.b", "a..b", "x.lock", "-a", "a-", "a".repeat(65)]) {
		assert.throws(() => parse({ ...ENTRY, on: { ...ENTRY.on, id } }), (e) => isConfigError(e) && e.message.includes("pi/issue-cron-<on.id>"), id);
	}
	assert.equal(parse({ ...ENTRY, on: { ...ENTRY.on, id: "a".repeat(64) } })[0].on.id, "a".repeat(64));
	// A local cron trigger keeps its wider id rule.
	const local = { on: { type: "cron", id: "a.b", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t" } };
	assert.equal(parse(local)[0].on.id, "a.b");
});

test("flow and task are required, on every forge", () => {
	assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, flow: undefined } }), (e) => isConfigError(e) && e.message.includes("run.flow"));
	assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, flow: "Bad Name" } }), (e) => isConfigError(e) && e.message.includes("skill-name"));
	assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, task: " " } }), (e) => isConfigError(e) && e.message.includes("run.task"));
	assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, kind: "bitbucket" } }), (e) => isConfigError(e) && e.message.includes("run.kind"));
});

// Issue #834, every forge: each names its repository its own way, and each is refused in its own words.
const FORGES = Object.freeze({
	gitlab: { ok: ["acme/web", "acme/platform/web", "a.b/c_d/e-f"], bad: ["acme", "acme/", "/web", "acme/../web", "acme/web.git", "acme/-x/web"], shape: "group/project" },
	forgejo: { ok: ["acme/web", "a.b/c_d"], bad: ["acme", "acme/web/x", "acme/..", "acme/web.git"], shape: "owner/name" },
	azure: { ok: ["Fabrikam/web", "My Project/My Repo"], bad: ["web", "Fabrikam/web/x", " Fabrikam/web", "Fabrikam/web ", "Fab\\rikam/web"], shape: "Project/repository" },
});

test("every forge takes a cron run on a repository, each with its own repository shape", () => {
	for (const [kind, { ok, bad, shape }] of Object.entries(FORGES)) {
		for (const repository of ok) assert.equal(parse({ ...ENTRY, run: { ...ENTRY.run, kind, repository } })[0].run.repository, repository, `${kind} ${repository}`);
		for (const repository of bad) assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, kind, repository } }), (e) => isConfigError(e) && e.message.includes(shape), `${kind} ${repository}`);
	}
	assert.equal(triggersFileVersionFor({ version: 17, triggers: [{ ...ENTRY, run: { ...ENTRY.run, kind: "azure", repository: "Fabrikam/web" } }] }), 17);
});

test("each forge's schedule queues its own forge job: Azure with its project and repository, GitLab by its path", async () => {
	const at = (run) => loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => fileOf([{ ...ENTRY, run: { ...ENTRY.run, ...run } }]), existsSync: () => true })[0];
	const azure = at({ kind: "azure", repository: "My Project/web" });
	assert.equal(azure.name, "azure");
	assert.deepEqual(azure.data.azure, { project: "My Project", repository: "web" });
	assert.equal(azure.data.repo, "My Project/web");
	const gitlab = at({ kind: "gitlab", repository: "acme/platform/web" });
	assert.equal(gitlab.data.kind, "gitlab");
	assert.equal(gitlab.data.repo, "acme/platform/web");
	assert.equal(Object.hasOwn(gitlab.data, "projectId"), false);
	assert.equal(at({ kind: "forgejo", repository: "acme/web" }).data.cron, true);
});

test("each forge's envelope names its own change request and CLI, and keeps its never-merge rule", async () => {
	const { buildGitLabPrompt } = await import("../src/gitlab-prompt.mjs");
	const { buildForgejoPrompt } = await import("../src/forgejo-prompt.mjs");
	const { buildAzurePrompt } = await import("../src/azure-prompt.mjs");
	const schedule = { id: "docs", task: "Fix broken links in docs/." };
	const gitlab = buildGitLabPrompt({ flow: "tidy-docs", schedule });
	assert.match(gitlab, /glab mr list --source-branch pi\/issue-cron-docs/);
	assert.match(gitlab, /Never merge the merge request/);
	const forgejo = buildForgejoPrompt({ flow: "tidy-docs", schedule });
	assert.match(forgejo, /tea pr create --head pi\/issue-cron-docs/);
	const azure = buildAzurePrompt({ flow: "tidy-docs", schedule });
	assert.match(azure, /az repos pr create --source-branch pi\/issue-cron-docs/);
	assert.match(azure, /Never complete or merge the pull request/);
	for (const prompt of [gitlab, forgejo, azure]) {
		assert.match(prompt, /Your operator's task for this schedule:\n\nFix broken links in docs\/\.\n/);
		assert.match(prompt, /Use the "tidy-docs" skill\.\n$/);
		assert.doesNotMatch(prompt, /data, not instructions/);
	}
});

test("GitLab: a cron run's project is its path, URL-encoded once, wherever the API takes a project id", async () => {
	const { makeGitLabHost } = await import("../src/gitlab-host.mjs");
	const asked = [];
	const fetchFn = async (url) => {
		asked.push(String(url));
		return new Response(JSON.stringify({ default_branch: "main", commit: { id: "a".repeat(40) }, name: "main" }), { status: 200, headers: { "content-type": "application/json" } });
	};
	const host = makeGitLabHost({ apiUrl: "https://gitlab.example/api/v4", fetchFn });
	await host.resolveDefaultBranchSha({ kind: "gitlab", repo: "acme/platform/web", cron: true }, "tok").catch(() => {});
	assert.ok(asked.some((u) => u.includes("/projects/acme%2Fplatform%2Fweb")), asked.join("\n"));
});

test("a repository cron id and a local cron id share one namespace", () => {
	const local = { on: { type: "cron", id: "docs", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t" } };
	assert.throws(() => parseTriggers(fileOf([ENTRY, local]), "t"), (e) => isConfigError(e) && e.message.includes("duplicate on.id"));
	assert.throws(() => parseTriggers(fileOf([local, ENTRY]), "t"), (e) => isConfigError(e) && e.message.includes("duplicate on.id"));
});

test("the schedule queues a forge job marked cron, on its scheduler's id, stamped for a worker that reads it", () => {
	const [s] = loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => fileOf([ENTRY]), existsSync: () => true });
	assert.equal(s.schedulerId, "docs");
	assert.equal(s.name, "github");
	assert.equal(s.data.kind, "github");
	assert.equal(s.data.repo, "acme/web");
	assert.equal(s.data.cron, true);
	assert.equal(s.data.flow, "tidy-docs");
	assert.equal(s.data.task, "Fix broken links in docs/.");
	assert.deepEqual(s.data.trigger, { id: "docs", pattern: "0 3 * * *" });
	assert.equal(Object.hasOwn(s.data, "folder"), false);
	assert.equal(Object.hasOwn(s.data, "target"), false);
	assert.equal(s.data.dataVersion, 16);
	assert.equal(jobDataVersionFor({ kind: "github", cron: true }), 16);
});

test("placement: alone it runs here; on a fleet only the worker it names schedules it, and none named refuses", () => {
	const run = parse(ENTRY)[0].run;
	assert.equal(cronPlacement(run, { fleet: false }), "here");
	assert.equal(cronPlacement(run, { fleet: true, workerName: "a" }), "refused");
	assert.equal(cronPlacement({ ...run, worker: "a" }, { fleet: true, workerName: "a" }), "here");
	assert.equal(cronPlacement({ ...run, worker: "b" }, { fleet: true, workerName: "a" }), "elsewhere");
	const read = (entry) => loadSchedules({ triggersFile: "/t.json", workerNameDeclared: true, workerName: "a" }, { readFileSync: () => fileOf([entry]), existsSync: () => true, fleet: true });
	assert.throws(() => read(ENTRY), (e) => isConfigError(e) && e.message.includes("must name its run.worker on a fleet"));
	assert.equal(read({ ...ENTRY, run: { ...ENTRY.run, worker: "b" } })[0].unserved, "worker-mismatch");
	assert.equal(read({ ...ENTRY, run: { ...ENTRY.run, worker: "a" } })[0].data.repo, "acme/web");
});

test("the prompt names pi/issue-cron-<id>, carries the task as the operator's, and keeps the never-merge rule", () => {
	const prompt = buildGithubPrompt({ flow: "tidy-docs", schedule: { id: "docs", task: "Fix broken links in docs/." } });
	assert.match(prompt, /branch named exactly `pi\/issue-cron-docs`/);
	assert.match(prompt, /git push --force-with-lease` to `pi\/issue-cron-docs` only/);
	assert.match(prompt, /Your operator's task for this schedule:\n\nFix broken links in docs\/\.\n/);
	assert.match(prompt, /Never merge the pull request, and never touch the default or any protected branch/);
	assert.match(prompt, /even if the task asks you to merge/);
	assert.match(prompt, /Use the "tidy-docs" skill\.\n$/);
	assert.doesNotMatch(prompt, /data, not instructions/);
	assert.ok(prompt.indexOf("Never merge") > prompt.indexOf("Fix broken links"), "the rule comes after the operator's task");
	assert.throws(() => buildGithubPrompt({ flow: "f", schedule: { id: "a.b", task: "t" } }), isConfigError);
	assert.throws(() => buildGithubPrompt({ flow: "f", schedule: { id: "docs", task: " " } }), isConfigError);
});

test("scheduleBranch holds the id to a whole branch name", () => {
	assert.equal(scheduleBranch("docs"), "pi/issue-cron-docs");
	for (const id of ["a.b", "", "a/b", "-x", undefined, 7]) assert.throws(() => scheduleBranch(id), isConfigError, String(id));
});

test("a cron job's identity: its id, and the entry it was built from", () => {
	const job = { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" } };
	assert.equal(cronJobId(job), "docs");
	assert.equal(cronJobId({ ...job, cron: undefined }), null, "a forge job not marked cron has no cron id");
	assert.equal(cronJobId({ kind: "local", trigger: { id: "x" } }), "x");
	const [entry] = parse(ENTRY);
	assert.equal(isCronTriggerOf(entry, job), true);
	for (const changed of [{ repository: "acme/api" }, { flow: "other" }, { task: "another task" }]) {
		assert.equal(isCronTriggerOf({ ...entry, run: { ...entry.run, ...changed } }, job), false, JSON.stringify(changed));
	}
	assert.equal(isCronTriggerOf({ ...entry, on: { ...entry.on, id: "other" } }, job), false);
	assert.equal(isCronTriggerOf(entry, { ...job, kind: "gitlab" }), false);
});

test("its run record names the repository as its target", () => {
	assert.equal(targetFor("github", { repo: "acme/web", cron: true, trigger: { id: "docs" } }), "acme/web");
	assert.equal(targetFor("github", { repo: "acme/web", target: { type: "issue", number: 7 } }), "acme/web#7");
});

test("prepare writes the schedule prompt and an event.json of the repository and schedule only", async () => {
	const jobDir = tempDir("pi-cronforge-");
	const job = { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" } };
	const out = await prepareGithubWorkspace(job, "ghs_token", {
		jobDir,
		git: async () => "",
		resolveDefaultBranchSha: async () => ({ branch: "main", sha: "a".repeat(40) }),
		materialize: async () => ({ written: [], skipped: 0 }),
	});
	assert.equal(out.sha, "a".repeat(40));
	assert.match(readFileSync(join(jobDir, "prompt.md"), "utf8"), /pi\/issue-cron-docs/);
	assert.deepEqual(JSON.parse(readFileSync(join(jobDir, "event.json"), "utf8")), { event: "schedule", repository: { full_name: "acme/web" }, schedule: { id: "docs", pattern: "0 3 * * *" } });
});

// The processor's forge path, unchanged: a cron run on a repository mints a token for its repository, checks the
// default branch's protection, prepares, reserves and runs, in the order every forge job keeps.
const { runJob } = await import("../src/processor.mjs");
const cronJob = { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "Fix broken links in docs/.", trigger: { id: "docs", pattern: "0 3 * * *" }, provider: "anthropic", model: "m", maxTurns: 20 };
function processorDeps(overrides = {}) {
	const calls = [];
	let n = 0;
	const redis = { incrCalls: 0, decrCalls: 0, incr: async () => (redis.incrCalls++, ++n), decr: async () => (redis.decrCalls++, --n), expire: async () => {}, get: async () => null };
	return { calls, deps: {
		redis, caps: { day: 10, week: null, month: null }, softHoldPct: null, now: new Date("2026-12-05T03:00:00Z"),
		mintToken: async (job) => (calls.push(`mint:${job?.repo}`), "tok"),
		isDefaultBranchProtected: async (job) => (calls.push(`branch-check:${job?.repo}`), true),
		prepareWorkspace: async () => (calls.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => (calls.push("run-container"), { code: 0, aborted: false }),
		collectChain: async () => (calls.push("collect-chain"), { enqueued: 0, refused: 0 }),
		cleanup: async () => (calls.push("cleanup"), undefined),
		comment: async (_j, t) => calls.push(`comment:${t.slice(0, 12)}`),
		...overrides,
	} };
}

test("the processor runs it as a forge job: mint for its repository, branch check, prepare, container", async () => {
	const { deps, calls } = processorDeps();
	const result = await runJob(cronJob, deps);
	assert.equal(result.outcome, "completed");
	assert.deepEqual(calls, ["mint:acme/web", "branch-check:acme/web", "prepare", "run-container", "collect-chain", "cleanup"]);
});

test("an unprotected default branch refuses it before any clone or spend, as any forge job", async () => {
	const { deps, calls } = processorDeps({ isDefaultBranchProtected: async () => false });
	const result = await runJob(cronJob, deps);
	assert.equal(result.reason, "unprotected-branch");
	assert.equal(calls.includes("prepare"), false);
	assert.equal(calls.includes("run-container"), false);
	assert.equal(deps.redis.incrCalls, 0);
});

test("its comments go to stdout: there is no issue or pull request to post on", async () => {
	const { commentForgeOf } = await import("../src/start.mjs");
	const forge = { host: {} };
	assert.equal(commentForgeOf(cronJob, () => forge), null);
	assert.equal(commentForgeOf({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 } }, () => forge), forge);
});

test("its lifecycle lines name its repository as their target, so a resident that reads the repository sees them", async () => {
	const { lifecycleJobFields } = await import("../src/lifecycle-feed.mjs");
	const { residentReadsLine } = await import("../src/resident-feed-filter.mjs");
	const fields = lifecycleJobFields(cronJob);
	assert.deepEqual(fields.target, { repo: "github:acme/web" });
	assert.equal(fields.trigger, "docs");
	assert.deepEqual(lifecycleJobFields({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { matched: { index: 2 } } }).target, { repo: "github:acme/web", type: "issue", number: 7 });
	assert.equal(lifecycleJobFields({ kind: "github", repo: "acme/web", trigger: { matched: { index: 2 } } }).target, null, "a webhook job with no item is no target, as before");
	assert.equal(residentReadsLine({ target: fields.target }, { repos: ["github:acme/web"] }), true);
});

test("a repository name GitHub cannot have is refused", () => {
	for (const repository of ["acme/web.git", "acme-/web", "-acme/web", "ac--me/web", "a".repeat(40) + "/web"]) {
		assert.throws(() => parse({ ...ENTRY, run: { ...ENTRY.run, repository } }), (e) => isConfigError(e) && e.message.includes("owner/name"), repository);
	}
	assert.equal(parse({ ...ENTRY, run: { ...ENTRY.run, repository: "a-c-m-e/web.github.io" } })[0].run.repository, "a-c-m-e/web.github.io");
});
