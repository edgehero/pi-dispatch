import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AGENTS, AGENT_NAMES, DEFAULT_AGENT, GUARANTEES, GUARANTEE_NAMES, JOB_AGENTS, JOB_NEEDS, RUN_AGENT_NAMES, RUN_NEEDS, agentFor, agentNeedsOf, agentShortfall } from "../src/agents.mjs";
import { TRIAL_AGENT_NAMES } from "../src/agent-trial-record.mjs";
import { ASSERTED, ENFORCED, isDeclaration } from "../src/backends.mjs";
import { runJob } from "../src/processor.mjs";
import { DRIVE_RUN_FIELDS } from "../src/roadmap-drive-start.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { parseTriggers, triggersFileVersionFor, TRIGGER_RUN_FIELD_VERSIONS, TRIGGER_RUN_VALUE_VERSIONS } from "../src/triggers.mjs";

// Issue #1320: what each agent can do, what a job needs of it, and the refusal between the two.

const SOURCE = readFileSync(new URL("../src/triggers.mjs", import.meta.url), "utf8");
const DOC = readFileSync(new URL("../../docs/agents.md", import.meta.url), "utf8");
const names = (needs) => needs.map((need) => need.guarantee);

// ── The table ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("pi is the default and does everything there is, two by itself; the other agent keeps no limit in dollars; nothing in the table can be written", () => {
	assert.deepEqual([AGENT_NAMES, DEFAULT_AGENT, RUN_AGENT_NAMES], [["pi", "antigravity"], "pi", ["pi"]]);
	assert.deepEqual([AGENT_NAMES.slice(1), JOB_AGENTS], [TRIAL_AGENT_NAMES, AGENT_NAMES], "one that was measured, and no other");
	assert.ok(!Object.values(AGENTS.antigravity.declares).includes(ENFORCED), "it was watched and not held");
	assert.deepEqual(AGENTS.pi.declares, Object.fromEntries(GUARANTEE_NAMES.map((name) => [name, ["skills", "thinkingLevel"].includes(name) ? ASSERTED : ENFORCED])));
	for (const [name, { can, want }] of Object.entries(GUARANTEES)) assert.ok(isDeclaration(want) && want !== "absent" && /^[a-z].{8,70}$/.test(can) && !/[a-z][A-Z]/.test(can), name);
	for (const it of [AGENTS, AGENTS.pi, AGENTS.pi.declares, AGENTS.antigravity.declares, GUARANTEES, GUARANTEES.steer, RUN_NEEDS, RUN_NEEDS.steer, RUN_NEEDS.steer.guarantees]) assert.ok(Object.isFrozen(it));
	assert.equal(agentFor(undefined), AGENTS.pi);
	for (const none of ["constructor", "toString", "claude", "", 7, null === undefined]) assert.equal(agentFor(none), undefined, String(none));
	assert.deepEqual(["costCapPerCall", "childMetering"].map((name) => GUARANTEES[name].want), [ENFORCED, ENFORCED], "money takes no word but ours");
});

test("every field of a run has said what it needs of the agent, or that it needs nothing: a new one fails here until it does", () => {
	// Every field the loader reads off a run in its own code, and every one another table names. The words left out are those
	// inside a test of main's own block (`run.main`); `tools` and `noTools` are only read to be refused.
	const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
	const read = new Set([...code.matchAll(/\b(?:run|raw)\??\.([a-zA-Z]+)\b/g)].map((m) => m[1]));
	for (const none of ["proof", "hold", "fix", "status", "includes", "tools", "noTools", "trim", "startsWith"]) read.delete(none);
	const named = [...read, ...DRIVE_RUN_FIELDS, ...Object.keys(TRIGGER_RUN_FIELD_VERSIONS), ...Object.keys(TRIGGER_RUN_VALUE_VERSIONS)];
	assert.ok(read.size > 50, `${read.size} fields read off the loader: it reads them in another way now`);
	assert.deepEqual([...new Set(named)].filter((field) => !Object.hasOwn(RUN_NEEDS, field)).sort(), []);
	for (const [field, need] of Object.entries(RUN_NEEDS)) if (need !== null) assert.ok(need.guarantees.length > 0 && need.guarantees.every((name) => Object.hasOwn(GUARANTEES, name)), field);
	// And each guarantee is asked for by something, but the one a page only shows.
	const asked = new Set([...[...Object.values(RUN_NEEDS), ...Object.values(JOB_NEEDS)].flatMap((need) => need?.guarantees ?? []), "personaInSystemPrompt", "subscriptionAuth"]);
	assert.deepEqual(GUARANTEE_NAMES.filter((name) => !asked.has(name)), ["loadedRecord"]);
});

test("what a job needs comes from its fields and from what its deployment adds, in the table's order, with the fields that ask", () => {
	assert.deepEqual(names(agentNeedsOf({ maxTurns: "none" })), ["personaInSystemPrompt"], "the least a job can need");
	assert.deepEqual(names(agentNeedsOf({})), ["tokenBudget", "personaInSystemPrompt"], "a turn limit is there unless a person lifted it");
	assert.deepEqual(agentNeedsOf({ flow: "fix", maxCostUsd: "2.00", steer: true, mcp: ["docs"], progress: true, awaitInput: true }).filter((n) => ["steer", "mcpTools", "mcpServers", "costCapPerCall"].includes(n.guarantee)), [
		{ guarantee: "costCapPerCall", from: ["maxCostUsd"] }, { guarantee: "steer", from: ["steer"] }, { guarantee: "mcpTools", from: ["progress", "awaitInput"] }, { guarantee: "mcpServers", from: ["mcp"] },
	]);
	const least = { maxTurns: "none" };
	for (const off of [{ steer: false }, { excludeTools: [] }, { mcp: [] }, { maxCostUsd: "none" }, { awaitInput: false }, { packages: false }, { locks: ["a"], requires: ["gpu"], mayMerge: true, backend: "podman" }]) {
		assert.deepEqual(names(agentNeedsOf({ ...least, ...off })), ["personaInSystemPrompt"], JSON.stringify(off));
	}
	assert.deepEqual(names(agentNeedsOf(least, { capped: true })), ["costCapPerCall", "childMetering", "personaInSystemPrompt"], "the deployment's own dollar limit");
	assert.deepEqual(names(agentNeedsOf(least, { subscription: true })), ["subscriptionAuth", "personaInSystemPrompt"]);
	assert.deepEqual(names(agentNeedsOf(least, { packages: true })), ["personaInSystemPrompt", "piExtensions"], "staged packages load by themselves");
	assert.deepEqual(names(agentNeedsOf({ ...least, packages: false }, { packages: true })), ["personaInSystemPrompt"], "and not into a job that refuses them");
	assert.deepEqual(names(agentNeedsOf(null)), ["tokenBudget", "personaInSystemPrompt"]);
});

test("a guarantee nobody tried is not one the agent has, and money takes no word of the agent's own", () => {
	const agents = { made: { declares: { personaInSystemPrompt: "asserted", tokenBudget: "asserted", costCapPerCall: "asserted", steer: "absent" } } };
	const short = agentShortfall("made", agentNeedsOf({ steer: true, recover: true, maxCostUsd: "2.00", models: ["a/b"] }), agents);
	assert.deepEqual(short.map(({ guarantee, have }) => [guarantee, have]), [["costCapPerCall", "asserted"], ["childMetering", null], ["modelList", null], ["steer", "absent"], ["recoverTranscript", null]]);
	assert.equal(short[3].can, "take a message while it works");
	assert.equal(agentShortfall("gone", [], agents), null, "no row is not a row with nothing missing");
	const all = Object.fromEntries([...Object.keys(RUN_NEEDS), ...Object.keys(JOB_NEEDS)].map((field) => [field, field === "maxTokens" ? 1 : ["x"]]));
	assert.deepEqual(agentShortfall(undefined, agentNeedsOf(all, { capped: true, subscription: true, packages: true })), [], "pi, asked for everything at once");
});

// ── The file ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const EACH = {
	label: { on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix" } },
	comment: { on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "fix" } },
	issue: { on: { type: "issue", action: ["closed"] }, run: { kind: "forgejo", flow: "fix" } },
	"pull request": { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "fix" } },
	"schedule in a folder": { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/a", flow: "tidy", task: "t" } },
	"schedule on a repository": { on: { type: "cron", id: "r", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy", task: "t" } },
	"a test of main": { on: { type: "after_merge", id: "m", paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", flow: "test", task: "t" } },
	watch: { on: { type: "watch", id: "w", source: "alerts", fingerprint: ["service"], window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", folder: "/srv/a", flow: "look", task: "t", maxCostUsd: "1.00" } },
	"local event": { on: { type: "label", any: ["go"], forge: "github", id: "ev" }, run: { kind: "local", worker: "mini1", folder: "/srv/a", command: "tidy" } },
};
const load = (entry) => {
	const doc = { triggers: [entry], ...(entry.on.type === "watch" ? { watchSources: { alerts: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } } : {}) };
	return parseTriggers(JSON.stringify({ version: triggersFileVersionFor(doc), ...doc }), "t.json").at(0);
};

for (const [kind, entry] of Object.entries(EACH)) {
	test(`run.agent on ${kind}: pi alone, the same trigger as without it, and no other name`, () => {
		const plain = load(entry);
		assert.equal(Object.hasOwn(plain.run, "agent"), false, "a trigger that names none is the trigger it was");
		const { agent, ...rest } = load({ ...entry, run: { ...entry.run, agent: "pi" } }).run;
		assert.deepEqual([agent, rest], ["pi", plain.run]);
		for (const bad of ["antigravity", "Pi", "", null, ["pi"], "constructor"]) assert.throws(() => load({ ...entry, run: { ...entry.run, agent: bad } }), /run\.agent must be "pi"/, JSON.stringify(bad));
		if (kind === "watch") return;
		for (const slip of ["agents", "Agent", "agent_name", "run-with"]) assert.throws(() => load({ ...entry, run: { ...entry.run, [slip]: "pi" } }), /did you mean run\.agent\?/, slip);
		assert.throws(() => load({ ...entry, on: { ...entry.on, agent: "pi" } }), /did you mean run\.agent\?|on\.agent is not a field/);
	});
}

test("naming pi moves no version of the file: an older loader drops the key and runs pi", () => {
	assert.equal(triggersFileVersionFor({ triggers: [{ ...EACH.label, run: { ...EACH.label.run, agent: "pi" } }] }), 1);
});

// ── The pickup ────────────────────────────────────────────────────────────────────────────────────────────────────────

const ISSUE = { kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 10, trigger: { deliveryId: "11111111-1111-4111-8111-111111111111", matched: { index: 0, type: "label", label: "pi:go" } } };
/** A pickup whose every step is written down in order, so "before the mint and every reserve" is the empty list. */
function pickup(overrides = {}) {
	const steps = [], comments = [], logs = [];
	const step = (name, value) => async () => (steps.push(name), value);
	return { steps, comments, logs, deps: {
		redis: { get: async () => null, incr: step("reserve", 1), incrby: step("reserve", 1), expire: async () => {}, decr: async () => 0, decrby: async () => 0 },
		caps: { day: 10, week: null, month: null }, now: new Date("2026-12-23T10:00:00Z"), hostName: "mini1",
		imagePreflight: step("image", { ok: true, piVersion: "1.12.0", capabilities: ["steer", "exitAuth"] }), mintToken: step("mint", "scoped"), isDefaultBranchProtected: step("branch", true),
		resolveSecrets: step("secrets", { ok: true, secrets: {} }), prepareWorkspace: step("clone", { workspace: "/w", jobDir: "/j", sha: "a".repeat(40) }),
		runContainer: step("container", { code: 0, aborted: false }), comment: async (_job, text) => { comments.push(text); }, cleanup: async () => {},
		log: (event, fields) => logs.push([event, fields]),
		...overrides,
	} };
}
const { steer: _steer, ...NO_STEER } = AGENTS.pi.declares;
const MADE = { ...AGENTS, made: { describe: "made up for this test", version: "1.0.0", declares: NO_STEER } };

test("an agent that can't be steered refuses a run.steer job before anything is spent, and names what is missing", async () => {
	const p = pickup({ agents: MADE });
	const result = await runJob({ ...ISSUE, agent: "made", steer: true }, p.deps);
	assert.deepEqual(result, { outcome: "policy", reason: "agent-guarantee-missing", exitCode: null, turns: null, tokens: null, provider: "anthropic", model: "m", budgetReserved: false, lacksGuarantees: ["steer"] });
	assert.deepEqual(p.steps, [], "nothing was inspected, minted, resolved, cloned or reserved");
	assert.deepEqual(p.comments, ['Refused: this job needs an agent that can take a message while it works. "made" can\'t, or was never tried for it. Nothing was spent, and no other agent took its place. Not run.']);
	assert.deepEqual(p.logs.filter(([event]) => event === "refused_agent_guarantee"), [["refused_agent_guarantee", { agent: "made", missing: ["steer"] }]]);
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: { ...ISSUE, steer: true } }, result, startedAt: 0, endedAt: 1 });
	assert.deepEqual([record.reason, record.agentLacks], ["agent-guarantee-missing", ["steer"]]);
	const ran = pickup({ agents: MADE });
	assert.equal((await runJob({ ...ISSUE, agent: "made" }, ran.deps)).outcome, "completed", "a job that needs no message is taken");
	assert.ok(ran.steps.includes("container"));
});

test("an agent the worker does not have is refused by name, and a name that is none is not repeated", async () => {
	for (const [agent, said] of [["gone", 'the agent "gone", which this worker'], ["</x>\nlook", "an agent this worker"], [["pi"], "an agent this worker"]]) {
		const p = pickup();
		const result = await runJob({ ...ISSUE, agent }, p.deps);
		assert.deepEqual([result.reason, Object.hasOwn(result, "lacksGuarantees"), p.steps], ["agent-guarantee-missing", false, []]);
		assert.equal(p.comments.length, 1);
		assert.ok(p.comments[0].includes(said) && !p.comments[0].includes("look"), p.comments[0]);
	}
});

test("what a deployment adds counts: its dollar limit, the job's subscription and the packages of this machine", async () => {
	const { costCapPerCall: _a, subscriptionAuth: _b, piExtensions: _c, ...some } = AGENTS.pi.declares;
	const agents = { ...AGENTS, made: { declares: some } };
	const missing = async (job, more = {}) => (await runJob({ ...ISSUE, agent: "made", ...job }, pickup({ agents, ...more }).deps)).lacksGuarantees;
	assert.equal(await missing({}), undefined);
	assert.deepEqual(await missing({ maxCostMicros: 2_000_000 }), ["costCapPerCall"]);
	assert.deepEqual(await missing({ logins: { anthropic: "a" } }), ["subscriptionAuth"]);
	assert.equal(await missing({ logins: { "openai-codex": "a" } }), undefined, "the host's login for a provider this job can't call");
	assert.deepEqual(await missing({ logins: { "openai-codex": "a" }, models: ["anthropic/m", "openai-codex/x"] }), ["subscriptionAuth"], "and one it may switch to");
	assert.deepEqual(await missing({}, { packagesStaged: () => true }), ["piExtensions"]);
	assert.equal(await missing({ packages: false }, { packagesStaged: () => true }), undefined);
});

test("what only a job has counts too: its token limit, its helpers, a test of main, a merge review and a fork", async () => {
	for (const [job, lacks] of [[{ maxTurns: "none", maxTokens: 50_000 }, ["tokenBudget"]], [{ modelRoles: { build: "a/b" } }, ["childMetering", "roleHelpers"]], [{ mainCheck: { id: "m" } }, ["mcpTools"]], [{ mergeReview: {} }, ["mcpTools"]], [{ fork: {} }, ["resumeTranscript"]], [{ statusComment: true }, ["liveTranscript"]], [{ models: ["a/b"] }, ["modelList"]], [{ maxCostMicros: 2_000_000 }, ["childMetering"]]]) {
		const agents = { made: { declares: Object.fromEntries(GUARANTEE_NAMES.filter((name) => !lacks.includes(name)).map((name) => [name, ENFORCED])) } };
		assert.deepEqual((await runJob({ ...ISSUE, agent: "made", ...job }, pickup({ agents }).deps)).lacksGuarantees, lacks, JSON.stringify(job));
	}
	const source = ["processor", "run-container", "merge-review"].map((name) => readFileSync(new URL(`../src/${name}.mjs`, import.meta.url), "utf8")).join("\n");
	for (const field of Object.keys(JOB_NEEDS)) assert.match(source, new RegExp(`\\b(?:job|data|value)\\??\\.${field}\\b`), `${field} is still a job's field`);
});

test("a job of pi is asked nothing new and its record holds no new key", async () => {
	for (const job of [ISSUE, { ...ISSUE, agent: "pi" }]) {
		const p = pickup({ packagesStaged: () => true });
		const result = await runJob({ ...job, maxCostMicros: 2_000_000 }, { ...p.deps });
		assert.notEqual(result.reason, "agent-guarantee-missing");
		assert.deepEqual([Object.hasOwn(buildRecord({ job: { id: "gh-1", name: "github", data: job }, result, startedAt: 0, endedAt: 1 }), "agentLacks"), p.comments.length], [false, 0]);
	}
	const record = (lacksGuarantees) => buildRecord({ job: { id: "gh-1", name: "github", data: ISSUE }, result: { outcome: "policy", reason: "agent-guarantee-missing", lacksGuarantees }, startedAt: 0, endedAt: 1 }).agentLacks;
	assert.deepEqual([record(["steer", "/etc/passwd", "costCapPerCall"]), record(["x"]), record("steer")], [["costCapPerCall", "steer"], undefined, undefined], "this table's own words alone");
});

// ── The page ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("docs/agents.md has the table as this release holds it: each guarantee, the fields that need it, and each agent's word", () => {
	const rows = DOC.slice(0, DOC.indexOf("## Try another agent")).split("\n").filter((line) => /^\| (?!It can|---)/.test(line)).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
	assert.deepEqual(rows.map((row) => row[0]), GUARANTEE_NAMES.map((name) => GUARANTEES[name].can));
	for (const [i, name] of GUARANTEE_NAMES.entries()) {
		assert.deepEqual(rows[i].slice(2), AGENT_NAMES.map((agent) => AGENTS[agent].declares[name] ?? "not tried"));
		assert.deepEqual([...rows[i][1].matchAll(/`run\.(\w+)`/g)].map((m) => m[1]).sort(), Object.entries(RUN_NEEDS).filter(([, need]) => need?.guarantees.includes(name)).map(([field]) => field).sort(), name);
	}
});
