/** Trying a sentence on a trigger's retained runs (issue #1314): the region it replaces, its sources, its boundary and its report. */
import assert from "node:assert/strict";
import { execFileSync, execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { buildAzurePrompt } from "../src/azure-prompt.mjs";
import { INSTRUCTION_RUNS_MAX, REPLAY_ASKED, candidateInstructions, decodeCandidate, encodeCandidate, executeInstructionCanary, instructionCanaryOptions, instructionCanaryText, instructionsDigest, selectInstructionSources, withInstructions } from "../src/canary-instructions.mjs";
import { runCanary } from "../src/canary-cli.mjs";
import { createCanaryRuntime } from "../src/canary-runtime.mjs";
import { buildForgejoPrompt } from "../src/forgejo-prompt.mjs";
import { buildGithubPrompt } from "../src/github-prompt.mjs";
import { buildGitLabPrompt } from "../src/gitlab-prompt.mjs";
import { builtinChatModels, builtinClassifierRefs } from "../src/model-catalog.mjs";
import { askDigestOf } from "../src/question-contract.mjs";
import { buildRecord, recordedCanary } from "../src/run-history.mjs";
import { FLOOR_COUNTERS, SETTLE_SCRIPT } from "../src/dollar-budget.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-10-28T12:00:00Z");
const now = () => NOW;
const SENTENCE = "Run the export tests with npm run test:export.";
const GROUP = "a".repeat(32);

test("the sentence travels in letters no shell reads, and only as one clean line", () => {
	for (const sentence of [SENTENCE, "`rm -rf ~`; $(id) 'x' \"y\" é 日本"]) {
		assert.match(encodeCandidate(sentence), /^[A-Za-z0-9_-]+$/);
		assert.equal(decodeCandidate(encodeCandidate(sentence)), sentence);
	}
	for (const bad of [undefined, "", "a b", "not/base64url+", "_", `${encodeCandidate("ab")}=`, ...["", "  ", " x", "two\nlines", "a\u202eb", "a\u0000b", "x".repeat(2001)].map(encodeCandidate), Buffer.from([0xff, 0xfe]).toString("base64url")]) assert.equal(decodeCandidate(bad), null, JSON.stringify(bad)?.slice(0, 40));
});

test("its options are closed: a trigger's number, a group, a sentence, up to five runs, and a cap", () => {
	const given = { trigger: "3", group: GROUP, candidate: encodeCandidate(SENTENCE), capUsd: "1" };
	assert.deepEqual(instructionCanaryOptions(given), { instructions: true, index: 2, group: GROUP, sentence: SENTENCE, count: 5, capMicros: 1_000_000 });
	assert.equal(instructionCanaryOptions({ ...given, group: undefined }).group, null);
	for (const over of [{ trigger: undefined }, { trigger: "0" }, { trigger: "-1" }, { trigger: "1.5" }, { group: "x" }, { candidate: "" }, { count: "0" }, { count: "6" }, { count: "1.5" }, { capUsd: undefined }, { capUsd: "0" }]) assert.throws(() => instructionCanaryOptions({ ...given, ...over }), undefined, JSON.stringify(over));
});

test("the instructions as they would stand are Add to instructions' own, and what takes none is refused", () => {
	const entry = (over = {}) => ({ on: { type: "label" }, run: { kind: "github", flow: "edit", ...over } });
	assert.equal(candidateInstructions(entry(), SENTENCE).text, SENTENCE);
	const both = candidateInstructions(entry({ instructions: "First." }), SENTENCE);
	assert.deepEqual(both, { text: `First.\n${SENTENCE}`, digest: instructionsDigest(`First.\n${SENTENCE}`) });
	for (const none of [null, { on: { type: "cron" }, run: {} }, { on: { type: "watch" }, run: {} }, entry({ command: "go" }), entry({ instructions: "x".repeat(1990) })]) assert.equal(typeof candidateInstructions(none, SENTENCE).refusal, "string");
});

test("on every forge and in every envelope the sentence takes the instructions' place and no other byte moves", () => {
	const targets = [{ type: "issue", number: 4, title: "t", body: "b" }, { type: "pull_request", number: 5, title: "t", body: "b", head: "pi/issue-4", headRef: "pi/issue-4", base: "main" }];
	let seen = 0;
	for (const build of [buildGithubPrompt, buildGitLabPrompt, buildForgejoPrompt, buildAzurePrompt]) {
		for (const target of targets) for (const resumed of [false, true]) for (const mayMerge of [false, true]) {
			if (resumed && target.type === "issue") continue;
			const made = (instructions, body = "b") => build({ flow: "edit", target: { ...target, body }, resumed, mayMerge, ...(instructions === undefined ? {} : { instructions }) });
			const next = "One.\nTwo.";
			for (const before of [undefined, "Before.", "Before.\n\nWith a gap."]) {
				assert.equal(withInstructions(made(before), next), made(next), `${build.name} ${target.type} resumed=${resumed} mayMerge=${mayMerge} before=${before}`);
				seen += 1;
			}
			// What an issue says is never taken for the marks, and an operator's text that repeats them leaves the place uncertain.
			const forged = made(undefined, made("Forged."));
			assert.equal(withInstructions(forged, next), made(next, made("Forged.")));
			assert.equal(withInstructions(made(made(undefined).slice(0, made(undefined).indexOf("Use the \"edit\""))), next), null);
		}
	}
	assert.equal(seen, 4 * 3 * 2 * 3);
	assert.equal(withInstructions("/a-command", "x"), null);
	assert.equal(withInstructions("Original task", "x"), null);
});

const run = (id, over = {}) => ({ jobId: id, kind: "github", flow: "edit", triggerIndex: 2, provider: "anthropic", model: "m", outcome: "completed", endedAt: new Date(NOW - 1000 * Number(id.replace(/\D/g, "") || 1)).toISOString(), ...over });

test("the sources are the trigger's own retained runs: completed ones, and ones that parked on this group", () => {
	const pick = (records, over = {}) => selectInstructionSources(records, { index: 2, kind: "github", groupRuns: new Set(["p1", "p2", "p3", "p4"]), count: 5, ...over }, { now: NOW, retained: (r) => r.kept !== false }).map((r) => r.jobId);
	const asked = { reason: "awaiting-input" };
	assert.deepEqual(pick([run("r1"), run("r2", { triggerIndex: 1 }), run("r3", { kind: "gitlab" }), run("r4", { outcome: "failed" }), run("r5", { kept: false }), run("r6", { canary: {} }), run("r7", { purpose: "answer-draft" }), run("r8", { v: 99 }), run("r9", { endedAt: new Date(NOW - 8 * 86400_000).toISOString() }), run("x1", asked), run("p1", asked), run("y1", { reason: "awaiting-approval" })]), ["p1", "r1"]);
	assert.deepEqual(pick([run("p1", asked), run("p2", asked), run("p3", asked), run("p4", asked), run("r5"), run("r6"), run("r7")]), ["p1", "p2", "p3", "r5", "r6"]);
	assert.deepEqual(pick([run("p1", asked), run("p2", asked), run("p3", asked), run("p4", asked), run("r5")]), ["p1", "p2", "p3", "p4", "r5"]);
	assert.deepEqual(pick([run("r1"), run("r2", { provider: "openai" }), run("r3")]), ["r1", "r3"], "one provider an experiment");
	assert.deepEqual(pick([]), []);
});

test("the whole cap is split before the first replay, with what each comparison may cost held in it", async () => {
	const options = instructionCanaryOptions({ trigger: "3", group: GROUP, candidate: encodeCandidate(SENTENCE), capUsd: "1", count: 2 });
	const caps = [];
	const trial = { digest: "d".repeat(64), originals: [run("r1", { tokens: { cost: 0.2 } }), run("p2", { reason: "awaiting-input" })], comparison: "group", checkMicros: 10_000 };
	const asked = ["none", "same"];
	const go = (over = {}, deploymentCapUsd = null) => executeInstructionCanary({ ...options, ...over }, { trial, inspectSource: async (r) => r, execute: async ({ maxCostMicros }) => { caps.push(maxCostMicros); return { outcome: "completed", asked: asked[(caps.length - 1) % 2], tokens: { cost: 0.1 } }; }, deploymentCapUsd, id: () => `canary-${caps.length}` });
	const report = await go();
	assert.deepEqual([caps, report.allocatedMicros], [[490_000, 490_000], 1_000_000]);
	const said = instructionCanaryText(report);
	assert.match(said, /^Tried on trigger 3, cap \$1\.000000: Run the export tests/);
	assert.match(said, /r1 \| completed \/ \$0\.200000 \| canary-0 \| completed, asked nothing \/ \$0\.100000/);
	assert.match(said, /p2 \| asked \/ unknown \| canary-1 \| completed, asked the same question/);
	await assert.rejects(go({ capMicros: 20_000 }), /too small/);
	caps.length = 0;
	assert.equal((await go({}, "0.1")).allocatedMicros, 220_000);
	assert.deepEqual(caps, [100_000, 100_000], "never more than the deployment lets one job cost");
	let paid = 0;
	await assert.rejects(executeInstructionCanary(options, { trial, inspectSource: async (r) => { if (r.jobId === "p2") throw new Error("expired"); return r; }, execute: async () => { paid += 1; }, id: () => "x" }), /expired/);
	assert.equal(paid, 0, "every source is looked at before the first is paid for");
	for (const comparison of ["no-group", "own-keys", "provider", "credential", "off", "gone", "image"]) assert.match(instructionCanaryText({ ...report, comparison }), /so a question is only counted\./, comparison);
	assert.ok(!said.includes("only counted"));
});

test("its lineage is the source, the digest, the trigger, the group and one closed word; never the sentence", () => {
	const value = { sourceJobId: "one", instructions: "d".repeat(64), triggerIndex: 2, group: GROUP, asked: "same", sentence: SENTENCE };
	const { sentence: _never, ...kept } = value;
	assert.deepEqual(recordedCanary(value), kept);
	assert.deepEqual(REPLAY_ASKED.map((asked) => recordedCanary({ ...value, asked }).asked), [...REPLAY_ASKED]);
	assert.equal(Object.hasOwn(recordedCanary({ ...value, asked: SENTENCE }), "asked"), false);
	for (const over of [{ instructions: SENTENCE }, { triggerIndex: -1 }, { triggerIndex: "2" }, { group: "x" }, { sourceJobId: "../x" }]) assert.equal(recordedCanary({ ...value, ...over }), null, JSON.stringify(over));
	assert.deepEqual(buildRecord({ job: { id: "canary-one", data: { kind: "local", canary: value } }, result: { outcome: "completed" } }).canary, kept);
});

const CLASSIFIER = builtinClassifierRefs().map((r) => (typeof r === "string" ? r : `${r.provider}/${r.id ?? r.model}`)).find((r) => r.startsWith("openai/"));
const chat = (provider, host) => builtinChatModels(provider).find((m) => new URL(m.baseUrl).hostname === host).id;

/** One deployment with a trigger, its retained runs and a kept group, and a stand-in Docker: `ends(jobId, args)` says how each container ended. */
async function trialWorld({ ends, group = GROUP, zeroTouch = { capture: true, model: CLASSIFIER, maxCostUsd: "1", names: {} }, run: over = {}, env = {}, capabilities = [], runs = [{ id: "one" }, { id: "two", reason: "awaiting-input" }], groupOf = {}, prompt = null, jobOf = (_id, job) => job, files = {}, brought = {}, inRepo = true, dockerInfo = null, residents = null, wentFrom = null }) {
	const root = tempDir("canary-instructions-"), logs = join(root, "logs"), jobs = join(root, "jobs");
	mkdirSync(logs);
	// Operator files by their setting, and a kept run's copy of the skills its automation brought, by the run's id.
	const paths = Object.fromEntries(Object.entries(files).map(([key, body]) => { const path = join(root, `${key}.json`); writeFileSync(path, JSON.stringify(body)); return [key, path]; }));
	const git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
	const model = chat("anthropic", "api.anthropic.com");
	const prompts = {};
	for (const [i, { id, reason, record = {} }] of runs.entries()) {
		const workspace = join(root, `workspace-${id}`), retained = join(root, "sandboxes", id);
		mkdirSync(join(workspace, ".pi", "skills", "edit"), { recursive: true }); mkdirSync(retained, { recursive: true });
		git(["init", "--template=", workspace]);
		writeFileSync(join(workspace, ".pi", "skills", "edit", inRepo ? "SKILL.md" : "README.md"), "---\nname: edit\ndescription: Fixture\n---\nEdit.\n");
		git(["-C", workspace, "add", "."]); git(["-C", workspace, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "base"]);
		prompts[id] = prompt ?? buildGithubPrompt({ flow: "edit", target: { type: "issue", number: i + 1, title: `Task ${id}`, body: "Private words" }, ...(i === 0 ? {} : { instructions: "Before." }) });
		writeFileSync(join(retained, "manifest.json"), JSON.stringify({ jobId: id, backend: "local", baseSha: git(["-C", workspace, "rev-parse", "HEAD"]), workspace, createdAt: new Date(NOW - 5000).toISOString(), retainUntil: new Date(NOW + 86400_000).toISOString() }));
		writeFileSync(join(retained, "prompt.md"), prompts[id]); writeFileSync(join(retained, "event.json"), "{}");
		brought[id]?.(join(retained, "trigger-skills"));
		writeFileSync(join(logs, `${id}.json`), JSON.stringify({ jobId: id, kind: "github", flow: "edit", triggerIndex: 0, provider: "anthropic", model, outcome: "completed", ...(reason ? { reason } : {}), endedAt: new Date(NOW - 1000 * (i + 1)).toISOString(), tokens: { cost: 0.5 }, ...record }));
	}
	const triggers = { version: 24, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "edit", resume: true, awaitInput: true, instructions: "Now.", ...over } }], ...(zeroTouch === null ? {} : { zeroTouch }), ...(residents === null ? {} : { residents }) };
	writeFileSync(join(root, "triggers.json"), JSON.stringify(triggers));
	const counters = new Map(), docker = [], containers = [];
	const redis = { on() {}, async ping() {}, disconnect() {}, async scan() { return ["0", wentFrom === null ? [] : ["bull:pi-jobs@m2:meta"]]; }, async exists() { return 0; }, async smembers() { return []; }, async set(k, v) { if (counters.has(k)) return null; counters.set(k, v); return "OK"; }, async eval(script, _n, key, token) { if (script === SETTLE_SCRIPT) { return counters.has(key) ? [0, await this.incrby(key, token)] : [1, 0]; } if (counters.get(key) !== token) return 0; if (script.includes("DEL")) counters.delete(key); return 1; }, async get(k) { return counters.get(k) ?? null; }, async incr(k) { return this.incrby(k, 1); }, async incrby(k, n) { const value = Number(counters.get(k) ?? 0) + Number(n); counters.set(k, value); return value; }, async decr(k) { return this.incrby(k, -1); }, async decrby(k, n) { return this.incrby(k, -n); }, async expire() {} };
	const store = { async publicSnapshot() { return { state: "ok", groups: [{ id: GROUP, scopeId: "s".repeat(64), triggerIndex: 0, runIds: ["two"], ...groupOf }] }; }, async groupExcerpts() { return groupOf.gone ? [] : [{ runId: "two", excerpt: "Which command runs the export tests?" }]; } };
	const realExec = promisify(execFile);
	const options = instructionCanaryOptions({ trigger: "1", ...(group === null ? {} : { group }), candidate: encodeCandidate(SENTENCE), capUsd: "4", count: 5 });
	const asked = [];
	const make = () => createCanaryRuntime({
		env: { PI_LOGS_DIR: logs, PI_JOBS_DIR: jobs, PI_SANDBOX_DIR: join(root, "sandboxes"), PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_SETTINGS_FILE: join(root, "settings.json"), PI_DAILY_COST_USD: "50", PI_MAX_COST_USD: "5", GITHUB_TOKEN: "never-pass", PI_AUTH_FROM_PI: "0", ANTHROPIC_API_KEY: "key-a", OPENAI_API_KEY: "key-o", ...paths, ...env },
		options, now, redisFactory: () => redis, queueFactory: (_connection, { name }) => ({ async getJob(id) { if (name === wentFrom) return { data: {}, finishedOn: 5 }; const data = jobOf(id, { kind: "github", flow: "edit", repo: "acme/web", trigger: { matched: { index: 0, type: "label", label: "pi" } } }); return data === null ? undefined : { data }; }, async getJobCounts() { return { active: 0 }; }, async isPaused() { return false; }, async close() {} }), groupStoreFactory: () => store,
		imagePreflightFactory: () => async (job) => { asked.push(job); return { ok: true, capabilities: ["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid", "awaitInput", "questions", "questionGrouping", ...capabilities] }; },
		execCommand: async (file, args, opts) => { if (file !== "docker") return realExec(file, args, opts); docker.push(args); return { stdout: args[0] === "info" && dockerInfo ? JSON.stringify(dockerInfo) : "", stderr: "" }; },
		containerFactory: (made) => async (args) => {
			const box = { made, job: args.job, prepared: args.prepared, args, prompt: readFileSync(join(args.prepared.jobDir, "prompt.md"), "utf8") };
			containers.push(box);
			const ended = { code: 0, aborted: false, exitLineCode: 0, exitAuth: "verified", tokens: { total: 10, cost: 0.1, metered: true, calls: 1, costCapMicros: args.job.maxCostMicros, ...Object.fromEntries(FLOOR_COUNTERS.map((key) => [key, 0])) }, usage: { models: [] }, mainCredentialSource: { source: "host-env" } };
			if (args.job.questionGrouping) { box.input = JSON.parse(readFileSync(join(args.prepared.jobDir, "question-grouping.json"), "utf8")); const out = ends(args.job.questionGrouping.runId, "group", box); if (out !== null) writeFileSync(join(args.prepared.outboxDir, "question-group.json"), JSON.stringify(out)); return ended; }
			const question = ends(args.job.canary.sourceJobId, "replay", box);
			if (question instanceof Error) throw question;
			if (question === null) return ended;
			mkdirSync(join(args.prepared.jobDir, "session"), { recursive: true });
			const bytes = JSON.stringify({ version: 1, ask: { key: "tests", question }, withdraw: [] });
			writeFileSync(join(args.prepared.jobDir, "session", "question.json"), bytes);
			return { ...ended, exitReason: "awaiting-input", askDigest: askDigestOf(Buffer.from(bytes)) };
		},
	});
	const go = async () => {
		let n = 0;
		const runtime = await make();
		try { return await executeInstructionCanary(options, { ...runtime, id: () => `canary-${++n}` }); } finally { await runtime.close(); }
	};
	const records = () => readdirSync(logs).filter((f) => f.startsWith("canary-")).map((f) => JSON.parse(readFileSync(join(logs, f), "utf8")));
	return { root, paths, jobs, logs, triggers, prompts, docker, containers, counters, asked, records, go, make, model };
}
const slot = (name) => ({ version: 1, slot: name, confidence: 0.97 });

test("a trial replays the trigger's runs with the sentence in place, ends one that asks, and compares its question once through the group's own model", async () => {
	const w = await trialWorld({ ends: (id, what) => (what === "group" ? slot("g0") : id === "two" ? "Which command runs the export tests?" : null) });
	const before = readFileSync(join(w.root, "triggers.json"), "utf8");
	const report = await w.go();
	const text = `Now.\n${SENTENCE}`;
	assert.deepEqual(report.rows.map((r) => [r.sourceJobId, r.original.asked, r.candidate.outcome, r.candidate.asked]), [["one", false, "completed", "none"], ["two", true, "completed", "same"]]);
	assert.deepEqual([report.instructions, report.comparison], [instructionsDigest(text), "group"]);
	const [one, two, check] = w.containers;
	assert.equal(w.containers.length, 3, "one comparison, for the one that asked");
	for (const [i, box] of [one, two].entries()) {
		const id = ["one", "two"][i];
		assert.equal(box.prompt, buildGithubPrompt({ flow: "edit", target: { type: "issue", number: i + 1, title: `Task ${id}`, body: "Private words" }, instructions: text }));
		assert.deepEqual([box.made.hostEnv, box.made.egressProxy === w.containers[0].made.egressProxy, box.args.token, box.prepared.outboxDir, box.job.awaitInput, box.args.pausing ?? null], [{ ANTHROPIC_API_KEY: "key-a" }, true, null, undefined, true, null]);
		assert.deepEqual(box.args.secrets, {});
	}
	// The comparison: the question and one kept one, on the grouping's own provider through a proxy of its own.
	assert.deepEqual(check.input, { version: 1, model: { provider: "openai", id: CLASSIFIER.slice(7) }, source: "Which command runs the export tests?", candidates: [{ slot: "g0", excerpt: "Which command runs the export tests?" }], confidence: 0.9 });
	assert.deepEqual([check.made.hostEnv, check.args.token, check.job.maxCostMicros], [{ OPENAI_API_KEY: "key-o" }, null, 1_000_000]);
	assert.notEqual(check.made.egressProxy, one.made.egressProxy);
	assert.equal(w.docker.filter((args) => args[0] === "run").length, 2, "one proxy for each provider's one host");
	// Each record says its source, the digest and one word. The sentence and the question are in none.
	const kept = w.records();
	assert.deepEqual(kept.filter((r) => r.canary).map((r) => r.canary).sort((a, b) => a.sourceJobId.localeCompare(b.sourceJobId)), [{ sourceJobId: "one", instructions: report.instructions, triggerIndex: 0, group: GROUP, asked: "none" }, { sourceJobId: "two", instructions: report.instructions, triggerIndex: 0, group: GROUP, asked: "same" }]);
	assert.deepEqual(kept.filter((r) => !r.canary).map((r) => r.purpose), ["zero-touch-grouping"]);
	assert.ok(!JSON.stringify(kept).includes("export tests"));
	assert.equal(readFileSync(join(w.root, "triggers.json"), "utf8"), before, "no instruction is changed");
	assert.deepEqual([readdirSync(w.jobs), [...w.counters.keys()].filter((k) => k.includes("canary"))], [[], []], "nothing is left, the lease neither");
	assert.ok([...w.counters.keys()].some((k) => k.startsWith("budget:usd:")), "every container's dollars were reserved");
	assert.equal(w.asked[0].awaitInput, true, "the image is asked whether it can ask");
});

test("what a comparison says: another question, one that fits nowhere, one that hands over nothing; a failed one leaves unknown and is not bought again", async () => {
	for (const [out, asked] of [[slot("new"), "other"], [slot("unassigned"), "unknown"], [null, "unknown"], [{ ...slot("g0"), confidence: 0.5 }, "unknown"], [slot("g1"), "unknown"]]) {
		const w = await trialWorld({ runs: [{ id: "two", reason: "awaiting-input" }], ends: (_id, what) => (what === "group" ? out : "Another thing?") });
		assert.equal((await w.go()).rows[0].candidate.asked, asked, JSON.stringify(out));
		assert.equal(w.containers.length, 2);
		assert.equal(w.records().find((r) => r.canary).canary.asked, asked);
	}
});

test("a run is replayed only where its own retained job says this trigger started it, and nothing is reserved for one that was another's", async () => {
	const matched = (over, job = {}) => (_id, own) => ({ ...own, ...job, trigger: { matched: { ...own.trigger.matched, ...over } } });
	const others = {
		"another place in the file": matched({ index: 1 }), "another flow": matched({}, { flow: "review" }), "another label": matched({ label: "other" }), "another kind of event": matched({ type: "comment", label: undefined, phrase: "@pi" }),
		"another forge": matched({}, { kind: "gitlab" }), "no trigger named": (_id, own) => ({ ...own, trigger: undefined }), "a job that is gone": () => null,
	};
	for (const [what, jobOf] of Object.entries(others)) {
		const w = await trialWorld({ ends: () => null, jobOf });
		await assert.rejects(w.go(), /were not started by the trigger as it is now/, what);
		assert.deepEqual([w.containers.length, w.docker.length, [...w.counters.keys()].filter((k) => k.startsWith("budget:"))], [0, 0, []], what);
	}
	// One of another trigger makes room for the next of this one, and never counts for it.
	const w = await trialWorld({ ends: () => null, jobOf: (id, own) => (id === "one" ? { ...own, flow: "review" } : own), runs: [{ id: "one" }, { id: "two", reason: "awaiting-input" }, { id: "three" }] });
	assert.deepEqual((await w.go()).rows.map((r) => r.sourceJobId), ["two", "three"]);
	// A queue that does not answer is not a run that is gone.
	await assert.rejects((await trialWorld({ ends: () => null, jobOf: () => { throw new Error("down"); } })).go(), /cannot check which trigger started the kept runs/);
});

test("a kept run whose job went to another machine is judged by that job, not by the id it left (#1715)", async () => {
	const w = await trialWorld({ ends: () => null, wentFrom: "pi-jobs" });
	assert.deepEqual((await w.go()).rows.map((row) => row.sourceJobId), ["one", "two"]);
});

test("where a question cannot be compared it is still counted, and the report says why", async () => {
	const settings = { capture: true, model: CLASSIFIER, maxCostUsd: "1", names: {} };
	for (const [why, over] of [["no-group", { group: null }], ["off", { zeroTouch: { ...settings, capture: false } }], ["own-keys", { zeroTouch: { ...settings, secrets: { OPENAI_API_KEY: "op://a/b" } } }], ["provider", { zeroTouch: { ...settings, model: "openrouter/x" } }], ["provider", { zeroTouch: { ...settings, maxCostUsd: "0.000001" } }], ["credential", { env: { OPENAI_API_KEY: "" } }], ["gone", { groupOf: { gone: true } }]]) {
		const w = await trialWorld({ ...over, ends: (_id, what) => { assert.equal(what, "replay", why); return "Which one?"; } });
		const report = await w.go();
		assert.deepEqual([report.comparison, new Set(report.rows.map((r) => r.candidate.asked)), w.docker.filter((a) => a[0] === "run").length], [why, new Set(["unknown"]), 1], why);
	}
});

test("a trial refuses what the model canary refuses, before anything is paid", async () => {
	const none = () => assert.fail("nothing runs");
	const refuses = async (over, re) => {
		const w = await trialWorld({ ends: none, ...over });
		await assert.rejects(w.go(), re);
		assert.deepEqual([w.containers.length, [...w.counters.keys()]], [0, []], String(re));
		if (existsSync(w.jobs)) assert.deepEqual(readdirSync(w.jobs), []);
	};
	await refuses({ run: { command: "go", flow: undefined, awaitInput: undefined, resume: undefined, instructions: undefined } }, /runs a command/);
	await refuses({ runs: [] }, /no retained run/);
	await refuses({ prompt: "Something else entirely" }, /cannot find where instructions stand/);
	await refuses({ runs: [{ id: "one", record: { secretsProfile: "dev" } }] }, /requiring secrets/);
	await refuses({ runs: [{ id: "one", record: { session: { resumed: true } } }] }, /previous session/);
	await refuses({ groupOf: { triggerIndex: 1 } }, /belongs to another trigger/);
	await refuses({ env: { PI_BACKENDS: "podman" } }, /local Docker venue/);
	await refuses({ env: { ANTHROPIC_API_KEY: "" } }, /no configured credential/);
	await refuses({ runs: [{ id: "one", record: { provider: "openrouter" } }] }, /anthropic|provider|openai/i);
	await refuses({ run: { instructions: "x".repeat(1990) } }, /exceed 2,000 characters/);
});

test("a provider a subscription is bound to is never reached with a key: its runs are refused, and its comparison is not made", async () => {
	const policy = join(tempDir("canary-bound-"), "connections.json");
	writeFileSync(policy, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "owner" }], bindings: { openai: "chatgpt" } }));
	const env = { PI_AUTH_CONNECTIONS_FILE: policy };
	const refused = await trialWorld({ env, runs: [{ id: "one", record: { provider: "openai", model: chat("openai", "api.openai.com") } }], ends: () => assert.fail("nothing runs") });
	await assert.rejects(refused.go(), /bound subscription connection/);
	const counted = await trialWorld({ env, runs: [{ id: "one" }], ends: (_id, what) => { assert.equal(what, "replay"); return "Which one?"; } });
	const report = await counted.go();
	assert.deepEqual([report.comparison, report.rows[0].candidate.asked], ["credential", "unknown"]);
});

test("a retained prompt that is not all text is refused, never tried with other bytes changed", async () => {
	const kept = buildGithubPrompt({ flow: "edit", target: { type: "issue", number: 1, title: "t", body: "Private words" } });
	const w = await trialWorld({ runs: [{ id: "one" }], prompt: Buffer.concat([Buffer.from(kept), Buffer.from([0xff, 0x0a])]), ends: () => assert.fail("nothing runs") });
	await assert.rejects(w.go(), /cannot find where instructions stand/);
});

test("a question is on the record before it is compared, so a comparison that is stopped leaves it said", async () => {
	let w = null, during = null;
	w = await trialWorld({ runs: [{ id: "two", reason: "awaiting-input" }], ends: (_id, what) => {
		if (what === "replay") return "Which one?";
		during = w.records().filter((r) => r.canary).map((r) => r.canary.asked);
		return slot("g0");
	} });
	assert.equal((await w.go()).rows[0].candidate.asked, "same");
	assert.deepEqual([during, w.records().filter((r) => r.canary).map((r) => r.canary.asked)], [["unknown"], ["same"]]);
});

test("a replay that fails leaves its record and ends the experiment, with nothing left behind", async () => {
	const w = await trialWorld({ ends: () => new Error("output collection failed") });
	await assert.rejects(w.go(), /canary replay failed/);
	assert.deepEqual([w.containers.length, w.records().length, readdirSync(w.jobs)], [1, 1, []]);
	assert.equal(Object.hasOwn(w.records()[0].canary, "asked"), false, "nothing is said of a question it may not have reached");
});

test("the command line says the sentence before it runs, takes no model or flow with it, and its report is JSON where asked", async () => {
	const said = [], errors = [];
	const trial = { digest: "d".repeat(64), originals: [run("r1")], comparison: "no-group", checkMicros: 0 };
	let made = 0;
	const go = (args) => runCanary(args, { write: (s) => said.push(s), errWrite: (s) => errors.push(s), now, runtimeFactory: async ({ options }) => { made += 1; assert.equal(options.sentence, SENTENCE); return { trial, inspectSource: async (r) => r, execute: async () => ({ outcome: "completed", asked: "none" }), close: async () => {} }; } });
	const args = ["--instructions", "--trigger", "3", "--candidate", encodeCandidate(SENTENCE), "--cap-usd", "1"];
	assert.equal(await go(args), 0);
	assert.equal(said[0], `Trying on trigger 3: ${SENTENCE}\n`);
	assert.match(said[1], /No instruction was changed/);
	said.length = 0;
	assert.equal(await go([...args, "--json"]), 0);
	assert.equal(JSON.parse(said.join("")).rows[0].candidate.asked, "none");
	made = 0;
	for (const extra of [["--model", "anthropic/x"], ["--flow", "edit"], ["--role", "editor"]]) assert.equal(await go([...args, ...extra]), 1);
	assert.equal(await go(["--role", "editor", "--model", "anthropic/x", "--flow", "edit", "--cap-usd", "1", "--trigger", "3"]), 1);
	assert.equal(made, 0);
	assert.equal(errors.length, 4);
	assert.ok(INSTRUCTION_RUNS_MAX === 5);
});

// ---- issue #1650: a trial beside limits, and with the skills its automation brought -----------------------------------------

const SHOP = { version: 1, projects: [{ id: "shop", name: "Shop", members: ["github:acme/web"] }] };
const limitsOf = (...limits) => ({ version: 3, limits });
const counted = (w, part) => [...w.counters.entries()].filter(([k]) => k.startsWith("budget:") && k.includes(part)).map(([, v]) => v);

test("a starter's day limit is counted, on the run's own project, by the replays and their comparison, and a full one ends the trial with what was done", async () => {
	const files = (dayUsd) => ({ PI_PROJECTS_FILE: SHOP, PI_SCOPED_LIMITS_FILE: limitsOf({ scope: "project:shop", dayUsd, memory: "2g" }) });
	const ends = (id, what) => (what === "group" ? slot("g0") : id === "two" ? "Which command runs the export tests?" : null);
	const roomy = await trialWorld({ files: files("4"), ends });
	assert.deepEqual((await roomy.go()).rows.map((r) => r.candidate.asked), ["none", "same"]);
	assert.deepEqual(roomy.containers.map((c) => c.args.size), Array(3).fill({ memMiB: 2048, cpuCenti: 200, source: "project" }));
	assert.deepEqual(roomy.records().map((r) => [r.project, r.size?.memMiB]), Array(3).fill(["shop", 2048]));
	const { scopeDollarKeyPrefix } = await import("../src/scoped-limits.mjs");
	assert.deepEqual(counted(roomy, scopeDollarKeyPrefix("project:shop").slice("budget:".length)).map(Number), [300_000], "each settled to what it cost");
	// The cap of $4 is split in two, less $1 for each comparison: $1 a replay. The first costs $0.10, so the second needs $1.10 in all.
	const enough = await trialWorld({ files: files("1.1"), ends: () => null });
	assert.equal((await enough.go()).rows.length, 2);
	const short = await trialWorld({ files: files("1.099999"), ends: () => null });
	const report = await short.go();
	assert.deepEqual([report.rows.map((r) => r.sourceJobId), report.notTried, short.containers.length], [["one"], ["two"], 1]);
	assert.match(report.stopped, /the project's day limit of \$1\.099999 has no room for a replay of up to \$1\.00/);
	assert.match(instructionCanaryText(report), /Ended early: .*day limit.*\nNot tried: two\. What is above stands\./);
	assert.deepEqual([readdirSync(short.jobs), [...short.counters.keys()].filter((k) => k.includes("canary"))], [[], []]);
	// Nothing fits at all: refused, and no container.
	const none = await trialWorld({ files: files("0.999999"), ends: () => assert.fail("nothing runs") });
	await assert.rejects(none.go(), /has no room for a replay.*; no run was tried/);
	assert.deepEqual([none.containers.length, counted(none, "usd").map(Number).filter((n) => n !== 0)], [0, []]);
});

test("each run counts in its repository's and its models' limits, to the last one that fits", async () => {
	const model = chat("anthropic", "api.anthropic.com");
	// A model window keeps the whole reservation of a run whose usage has no row of that model, as these do.
	for (const [rows, tried] of [[[{ scope: "acme/web", day: 2 }], 2], [[{ scope: "acme/web", day: 1 }], 1], [[{ scope: "gitlab:acme/web", day: 1 }], 2], [[{ scope: `model:anthropic/${model}`, dayUsd: "2" }], 2], [[{ scope: `model:anthropic/${model}`, dayUsd: "1.999999" }], 1], [[{ scope: "model:openai/other", dayUsd: "1" }], 2]]) {
		const w = await trialWorld({ files: { PI_SCOPED_LIMITS_FILE: limitsOf(...rows) }, ends: () => null });
		const report = await w.go();
		assert.deepEqual([report.rows.length, w.containers.length, report.stopped === undefined], [tried, tried, tried === 2], JSON.stringify(rows));
	}
});

test("a limit or a pause window that comes between two replays stops the second; between a replay and its comparison it leaves the question uncompared", async () => {
	const fill = (w) => writeFileSync(w.paths.PI_SCOPED_LIMITS_FILE, JSON.stringify(limitsOf({ scope: "project:shop", day: 1 })));
	const pause = (w) => writeFileSync(w.paths.PI_PAUSE_WINDOWS_FILE, JSON.stringify({ windows: [{ scope: "*", from: "00:00", to: "23:59", tz: "UTC" }] }));
	const files = { PI_PROJECTS_FILE: SHOP, PI_SCOPED_LIMITS_FILE: limitsOf({ scope: "project:shop", day: 9 }), PI_PAUSE_WINDOWS_FILE: { windows: [] } };
	for (const [change, words] of [[fill, /the project's day limit of 1 run is full/], [pause, /while a pause window is on, until/]]) {
		let w = null;
		w = await trialWorld({ files, ends: (id, what) => { if (what === "group") assert.fail("no comparison"); change(w); return "Which one?"; } });
		const report = await w.go();
		assert.match(report.stopped, words);
		assert.deepEqual([report.rows.map((r) => r.candidate.asked), report.notTried, w.containers.length], [["unknown"], ["two"], 1]);
	}
});

test("every run is judged before the first replay is paid: one of a repository under a pause window refuses them all", async () => {
	const w = await trialWorld({ files: { PI_PAUSE_WINDOWS_FILE: { windows: [{ scope: "github:acme/other", from: "00:00", to: "23:59", tz: "UTC" }] } }, jobOf: (id, job) => (id === "two" ? { ...job, repo: "acme/other" } : job), ends: () => assert.fail("nothing runs") });
	await assert.rejects(w.go(), /while a pause window is on, until/);
	assert.deepEqual([w.containers.length, readdirSync(w.jobs)], [0, []]);
});

test("a machine without room for a replay refuses before anything is paid", async () => {
	const w = await trialWorld({ env: { PI_HOST_MEMORY_BUDGET: "4g" }, files: { PI_PROJECTS_FILE: SHOP, PI_SCOPED_LIMITS_FILE: limitsOf({ scope: "project:shop", memory: "5g" }) }, ends: () => assert.fail("nothing runs") });
	await assert.rejects(w.go(), /canary has no room on this machine: a replay takes 5 ?g/i);
	assert.deepEqual([w.containers.length, [...w.counters.keys()], readdirSync(w.jobs)], [0, [], []]);
});

test("a replay has the skills its automation brought, as its run had them; a flow that is in neither place is refused", async () => {
	const skill = (text) => (dir) => { mkdirSync(join(dir, "edit"), { recursive: true }); writeFileSync(join(dir, "edit", "SKILL.md"), text, { mode: 0o444 }); };
	const w = await trialWorld({ inRepo: false, brought: { one: skill("As one had it"), two: skill("As two had it") }, ends: (_id, _what, box) => { assert.match(readFileSync(join(box.prepared.jobDir, "trigger-skills", "edit", "SKILL.md"), "utf8"), /^As (one|two) had it$/); return null; } });
	assert.equal((await w.go()).rows.length, 2);
	const linked = (dir) => { mkdirSync(join(w.root, "elsewhere", "edit"), { recursive: true }); writeFileSync(join(w.root, "elsewhere", "edit", "SKILL.md"), "private"); mkdirSync(dir); symlinkSync(join(w.root, "elsewhere", "edit"), join(dir, "edit")); };
	const whole = (dir) => symlinkSync(join(w.root, "elsewhere"), dir);
	for (const [brought, words] of [[undefined, /among the skills its automation brought/], [linked, /cannot copy the skills/], [whole, /cannot copy the skills/], [(dir) => { mkdirSync(join(dir, "other"), { recursive: true }); writeFileSync(join(dir, "other", "SKILL.md"), "x"); }, /among the skills its automation brought/]]) {
		const bad = await trialWorld({ inRepo: false, runs: [{ id: "one" }], brought: { one: brought }, ends: () => assert.fail("nothing runs") });
		await assert.rejects(bad.go(), words);
		assert.equal(bad.containers.length, 0);
	}
});

test("what the runtime hands the admission and the container: a repository's dollars, a model's limit on the comparison, Docker's facts and always-on automations", async () => {
	// $1 a replay, as above, and the first costs $0.10.
	for (const [dayUsd, tried] of [["1.1", 2], ["1.099999", 1]]) {
		const w = await trialWorld({ files: { PI_SCOPED_LIMITS_FILE: limitsOf({ scope: "acme/web", dayUsd }) }, ends: () => null });
		assert.deepEqual([(await w.go()).rows.length, w.containers.length], [tried, tried], dayUsd);
	}
	// The comparison holds $1 of its own model, which no replay uses: with less it does not run, and the replay stands.
	for (const [dayUsd, asked, containers] of [["1", "same", 2], ["0.999999", "unknown", 1]]) {
		const w = await trialWorld({ runs: [{ id: "two", reason: "awaiting-input" }], files: { PI_SCOPED_LIMITS_FILE: limitsOf({ scope: `model:${CLASSIFIER}`, dayUsd }) }, ends: (_id, what) => (what === "group" ? slot("g0") : "Which command runs the export tests?") });
		assert.deepEqual([(await w.go()).rows.map((r) => r.candidate.asked), w.containers.length], [[asked], containers], dayUsd);
	}
	// 4 GiB for a replay, 1 kept for the machine and 1 for the automation that is always on here; the one on another machine takes nothing.
	const resident = (worker, command) => ({ purpose: "p", image: `x@sha256:${"a".repeat(64)}`, command, folder: `/srv/${worker}`, worker, venue: "local", memory: "1g", cpus: "0.5" });
	const machine = (memMiB) => trialWorld({ runs: [{ id: "one" }], env: { PI_WORKER_NAME: "here", PI_HOST_RESERVE_MEMORY: "1g" }, residents: { chat: resident("here", "/chat"), other: resident("there", "/other") }, dockerInfo: { ServerVersion: "28.0.4", OperatingSystem: "Linux", MemTotal: memMiB * 1024 ** 2, NCPU: 8 }, ends: () => null });
	const enough = await machine(6144);
	assert.equal((await enough.go()).rows.length, 1);
	assert.equal(enough.containers[0].args.cpuBudgetCenti, 650, "8 CPUs, less 1 for the machine and half of one for the automation");
	const short = await machine(6143);
	await assert.rejects(short.go(), /no room on this machine: a replay takes .*always-on automations leave/);
	assert.equal(short.containers.length, 0);
});

test("the deployment's own limits are read again before each replay, and a settings file that stopped reading ends the trial", async () => {
	for (const [text, words] of [[JSON.stringify({ version: 1, dailyCap: 1 }), /the deployment's day limit of 1 run is full/], [JSON.stringify({ version: 1, dailyCostUsd: "0.5" }), /the deployment's day limit of \$0\.50 has no room for a replay of up to \$1\.00/], ["{", /cannot read this deployment's settings/]]) {
		let w = null;
		w = await trialWorld({ ends: () => { writeFileSync(join(w.root, "settings.json"), text); return null; } });
		const report = await w.go();
		assert.match(report.stopped, words);
		assert.deepEqual([report.rows.length, report.notTried, w.containers.length], [1, ["two"], 1]);
	}
	// A cap per job that was lowered meanwhile holds for the next replay, and one that was raised gives it no more than its share.
	for (const [maxCostUsd, second] of [["0.25", 250_000], ["5", 1_000_000]]) {
		let w = null;
		w = await trialWorld({ ends: () => { writeFileSync(join(w.root, "settings.json"), JSON.stringify({ version: 1, maxCostUsd, maxTurns: 7 })); return null; } });
		const report = await w.go();
		assert.deepEqual(w.containers.map((c) => c.job.maxCostMicros), [1_000_000, second]);
		assert.equal(w.containers[1].job.maxTurns, 7);
		// The report says the caps the replays had, and beside each what its comparison may cost ($1).
		assert.deepEqual([report.rows.map((r) => r.capMicros), report.allocatedMicros], [[1_000_000, second], 3_000_000 + second]);
	}
});
