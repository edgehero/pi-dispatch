// Issue #1778, REQ-AGENT-ON-A-TASK: Let pi go on with a run of another agent, as its planner, its action and its run's page say it.
import assert from "node:assert/strict";
import nodeFs, { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ACTIONS } from "../src/console/actions.mjs";
import { enqueueRerun, planRerun } from "../src/job-actions.mjs";
import { deploymentModelsOf } from "../src/login-reach.mjs";
import { piDrawsFrom, workersOf } from "../src/run-agent.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { endedPanels, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { refused, refusedRecord } from "./helpers/run-live-goldens.mjs";
import { drawTask, OTHER_AGENT_TASK, gh } from "./helpers/task-page-goldens.mjs";
import { tasksSnapshot, waitRow } from "./helpers/task-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-30T08:00:00Z"), NEON = "google-ai-ultra/gemini-4-neon";
const at = (ms) => new Date(NOW - ms).toISOString();
const RECORD = { jobId: "local-r", kind: "local", outcome: "failed", reason: "agent-tool-refused", agent: "antigravity", refusedTools: ["run_command"], provider: "google-ai-ultra", model: "gemini-4-neon", startedAt: at(120_000), endedAt: at(60_000) };
async function plan(over = {}, { data = {}, agent = "pi", pools = null, env = null } = {}) {
  const logsDir = tempDir("let-pi-"); writeFileSync(join(logsDir, "local-r.json"), JSON.stringify({ ...RECORD, ...over }));
  const redisFn = () => ({ on() {}, get: async () => null, hget: async () => null, smembers: async () => [], scan: async () => ["0", []], disconnect() {}, quit() {} });
  const job = { kind: "local", folder: "/srv/site", flow: "tidy", task: "t", provider: "google-ai-ultra", model: "gemini-4-neon", ...data };
  const queueFn = (_c, { name }) => ({ name, getJob: async (id) => (id === "local-r" ? { id, data: job, getState: async () => "completed" } : null), getJobs: async () => [], close: async () => {} });
  return planRerun({ url: "redis://unused", logsDir, jobId: "local-r", redisFn, queueFn, parseConnectionFn: () => ({}), timeoutMs: 200, localRepoProblemFn: () => null, gitDirtyFn: async () => false, now: () => NOW, agent, pools, deployment: env === null ? null : deploymentModelsOf(env) });
}

test("the plan keeps the new run with pi, and says whose it was and what pi draws from", async () => {
  const got = await plan();
  assert.deepEqual([got.plan?.agent, got.plan?.job.agent, got.plan?.from, got.plan?.draws], ["pi", "pi", "Antigravity", "the month Google gives apps such as pi"], JSON.stringify(got));
  const again = await plan({}, { agent: null });
  assert.deepEqual([again.plan?.agent, again.plan?.job.agent, again.plan?.from], [undefined, undefined, undefined], "a plain re-run says nothing of an agent");
  assert.equal((await plan({ reason: "agent-not-allowed", outcome: "policy" })).plan?.agent, "pi", "one that was refused for its agent can go on with pi");
});

test("pi is not let go on with its own run, nor where its pool has no share for it", async () => {
  assert.match((await plan({ agent: undefined, refusedTools: undefined, reason: "exit-1" })).refusal ?? "", /^pi ran local-r itself, so there is nothing to hand over; run it again instead$/);
  const pool = (agents) => ({ data: { provider: undefined, model: undefined, modelSelection: { strategy: "random", candidates: [NEON], agents: { [NEON]: agents } }, models: [NEON] } });
  assert.match((await plan({}, pool({ antigravity: 2 }))).refusal ?? "", /has no share of a model with pi; give pi a share of it on Spend > Models first$/);
  assert.equal((await plan({}, pool({ antigravity: 2, pi: 1 }))).plan?.agent, "pi");
});

test("only a person may, and no other agent is named", async () => {
  const rerun = ACTIONS.find((one) => one.name === "rerun"), asked = [];
  const ctx = (session, surface) => ({ a: { rm: { planRerun: async (args) => { asked.push(args.agent); return { refusal: "stop" }; } }, paths: {}, env: {} }, session, surface, now: () => NOW });
  for (const [body, session, surface, words] of [[{ agent: "pi" }, { role: "agent" }, undefined, /^Only a person lets pi go on/], [{ agent: "pi" }, { role: "operator" }, "tool", /^Only a person lets pi go on/], [{ agent: "antigravity" }, { role: "operator" }, undefined, /^agent takes "pi" alone/]]) assert.match((await rerun.preview({ jobId: "local-r", ...body }, ctx(session, surface))).refusal, words);
  assert.deepEqual(asked, [], "nothing was read for them");
});

test("the run's page offers it once, says what pi gets, and a viewer reads who worked and has no button", async () => {
  const record = endedRecord({ outcome: "failed", reason: "agent-tool-refused", agent: "antigravity", refusedTools: ["run_command", "write_file"] });
  const fleet = { rerunCheck: async () => ({ ok: true }) }, mine = await endedPanels({ record, fleet }), card = cardText(mine["p-actions"] ?? "");
  assert.match(card, /Let pi go on pi gets the task and what stands in its files now\. It does not get the talk of Antigravity, so it reads the code again\. It draws from another limit than Antigravity\./);
  const all = Object.values(mine).map((one) => cardText(one)).join(" ");
  assert.match(all, /failed in 18m, with Antigravity/); assert.match(all, /What Antigravity did/); assert.match(all, /2 tools refused run_command, write_file/); assert.match(mine["p-wrnc-out"], /href="#p-wra-pi"/); assert.doesNotMatch(all, /What pi did/);
  assert.match(all, /Agent Antigravity/); assert.match(all, /Tools it was refused run_command, write_file/);
  const theirs = Object.values(await endedPanels({ record, fleet, role: "viewer" }));
  assert.match(theirs.map((one) => cardText(one)).join(" "), /Agent Antigravity/); assert.doesNotMatch(theirs.join(""), /data-action="rerun"|Let pi go on/);
  assert.doesNotMatch(Object.values(await endedPanels({ record: endedRecord(), fleet })).map((one) => cardText(one)).join(" "), /Let pi go on|Antigravity| Agent pi/, "pi's own run has no word more");
  const stopped = await endedPanels(refused({ record: refusedRecord({ reason: "agent-not-allowed", agent: "antigravity" }), fleet }));
  assert.match(cardText(stopped["p-actions"] ?? ""), /Let pi go on pi gets the task and what stands in its files now\. It draws from another limit than Antigravity\./, "it never started, so there was no talk and no first reading");
  assert.match(Object.values(stopped).join(""), /href="#p-wra-pi"/, "beside Run again, which would meet the same agent");
  const noShare = await endedPanels({ ...refused({ record: refusedRecord({ reason: "agent-not-allowed", agent: "antigravity" }) }), fleet: { rerunCheck: async () => ({ ok: true, pi: false }) } });
  assert.doesNotMatch(Object.values(noShare).join(""), /href="#p-wra-pi"/); assert.match(cardText(noShare["p-actions"]), /Give pi a share/);
});

test("a task says who worked on it: each by name, and pi where nothing says another did", () => {
  assert.deepEqual([workersOf(null), workersOf([]), workersOf([{}, {}]), workersOf([{ agent: "antigravity" }]), workersOf([{ agent: "antigravity" }, {}]), workersOf([{ agent: "antigravity", reason: "agent-not-allowed" }])], [["pi"], ["pi"], ["pi"], ["Antigravity"], ["Antigravity", "pi"], []]);
  assert.deepEqual([workersOf([{ agent: "antigravity", ran: true }, { reason: "over-budget", ran: false }]), workersOf([{ reason: "over-budget", ran: false }])], [["Antigravity"], ["pi"]], "a run that was refused before it began is no work of pi's beside another agent's, and pi alone reads as it did");
});

test("a folder run given to pi keeps its own model, so its work never moves from a plan to a key", async () => {
  const env = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5" }, own = { models: [NEON, "openai/gpt-6"], fallbackModels: ["openai/gpt-6"] };
  const got = await plan({ reason: "agent-not-allowed", outcome: "policy" }, { env, data: own });
  assert.deepEqual([got.plan.job.provider, got.plan.job.model, got.plan.job.models, got.plan.job.fallbackModels, got.plan.runFields.model], ["google-ai-ultra", "gemini-4-neon", own.models, own.fallbackModels, NEON]);
  const added = [], queue = { name: "pi-jobs", add: async (_name, data, opts) => (added.push(data), { id: opts.jobId }), getJob: async (id) => ({ id, data: added.at(-1) }), close: async () => {} };
  const res = await enqueueRerun(got.plan, { url: "redis://unused", queueFn: () => queue, parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: async () => false, now: () => NOW });
  assert.deepEqual([res.ok, added.length, added[0].provider, added[0].model, added[0].fallbackModels, added[0].agent], [true, 1, "google-ai-ultra", "gemini-4-neon", own.fallbackModels, "pi"], JSON.stringify(res));
  const again = await plan({}, { agent: null, env });
  assert.deepEqual([again.plan.job.provider, again.plan.job.model], [undefined, undefined], "a plain re-run of a folder runs on the deployment's, as before");
});

test("the limit is that of the models pi can get, and none is named where that is not known", async () => {
  const month = "the month Google gives apps such as pi", none = { provider: undefined, model: undefined };
  assert.equal((await plan({}, { data: none, env: { PI_PROVIDER: "google-ai-ultra", PI_MODEL: "gemini-4-neon" } })).plan.draws, month, "the deployment's own model counts");
  assert.equal((await plan({}, { data: none, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5" } })).plan.draws, "your anthropic plan or key", "and not what the old run drew from");
  assert.equal((await plan({}, { data: none, env: { PI_PROVIDER: "anthropic", PI_MODEL: "role:editor" } })).plan.draws, null);
  const pool = (agents) => ({ strategy: "random", candidates: ["anthropic/claude-sonnet-5", NEON], agents: { [NEON]: agents } });
  assert.deepEqual([piDrawsFrom({}, pool({ antigravity: 3 }), null), piDrawsFrom({}, pool({ antigravity: 3, pi: 1 }), null)], ["your anthropic plan or key", `your anthropic plan or key, or ${month}`]);
  const next = (...fallbackModels) => piDrawsFrom({ provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels }, null, null);
  assert.deepEqual([next("openai/gpt-6"), next("openrouter/x")], [`${month}, or your openai plan`, month], "a key never takes over from a plan");
  assert.equal(piDrawsFrom({ provider: "ollama", model: "qwen" }, null, null), "ollama", "a server of one's own has no plan and may have no key");
  assert.equal((await plan({}, { data: none })).plan.draws, null, "the service's own file was not read");
  const named = { ...none, modelSelection: { strategy: "random", pool: "strong" } }, claude = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5" };
  for (const pools of [() => ({ modelPools: {}, projects: [] }), () => { throw new Error("no file"); }]) assert.equal((await plan({}, { data: named, env: claude, pools })).plan.draws, null, "a shared pool that is gone or unread is not the deployment's own model");
});

test("a forge run given to pi is queued for pi, and its preview reads as sentences", async () => {
  const logsDir = tempDir("let-pi-"), triggersPath = join(logsDir, "t.json"), run = { kind: "github", flow: "fix", maxCostUsd: "2", provider: "google-ai-ultra", model: "gemini-4-neon" };
  writeFileSync(triggersPath, JSON.stringify({ version: 29, modelAgents: { "google-ai-ultra": "antigravity" }, triggers: [{ on: { type: "label", any: ["fix"] }, run }] }));
  writeFileSync(join(logsDir, "gh-1.json"), JSON.stringify({ ...RECORD, jobId: "gh-1", kind: "github", outcome: "policy", reason: "agent-not-allowed", refusedTools: undefined }));
  const data = { ...run, repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "fix" }, deliveryId: "x", sender: { login: "x", type: "User" } } };
  const got = await planRerun({ url: "redis://unused", logsDir, jobId: "gh-1", triggersPath, agent: "pi", timeoutMs: 200, now: () => NOW, parseConnectionFn: () => ({}),
    redisFn: () => ({ on() {}, get: async () => null, hget: async () => null, smembers: async () => [], scan: async () => ["0", []], disconnect() {}, quit() {} }),
    queueFn: (_c, { name }) => ({ name, getJob: async (id) => (id === "gh-1" ? { id, data, getState: async () => "completed" } : null), getJobs: async () => [], close: async () => {} }) });
  assert.deepEqual([got.plan?.kind, got.plan?.job.agent, got.plan?.job.model], ["forge", "pi", "gemini-4-neon"], JSON.stringify(got));
  const asked = [], rerun = ACTIONS.find((one) => one.name === "rerun");
  const seen = await rerun.preview({ jobId: "gh-1", agent: "pi" }, { a: { rm: { planRerun: async (args) => (asked.push(args.deployment), got) }, paths: { settingsFile: join(logsDir, "settings.json") }, env: {}, modelsEnv: () => ({ PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5" }) }, session: { role: "operator" }, fs: nodeFs, now: () => NOW });
  assert.ok(seen.summary.includes("pi gets the task with its comments, and its branch as it is now. Antigravity never started on it."), JSON.stringify(seen.summary));
  assert.deepEqual([asked[0]?.provider, asked[0]?.model], ["anthropic", "claude-sonnet-5"], "the service's own .env, not the console's");
});

test("Confirm plans it again for pi, and a cron run is queued for pi", async () => {
  const rerun = ACTIONS.find((one) => one.name === "rerun"), planned = [], queued = [];
  const made = await plan(), rm = { planRerun: async (args) => (planned.push(args.agent), args.agent === "pi" ? made : plan({}, { agent: null })), enqueueRerun: async (sent) => (queued.push(sent.job.agent), { ok: true, jobId: "local-n", queue: "pi-jobs" }) };
  const ctx = { a: { rm, paths: {}, env: {} }, session: { role: "operator" }, now: () => NOW }, entry = await rerun.preview({ jobId: "local-r", agent: "pi" }, ctx);
  assert.match(entry.summary.join("\n"), /It draws from the month Google gives apps such as pi\./);
  const done = await rerun.apply({ ...entry, target: "local-r" }, ctx);
  assert.deepEqual([planned, queued, done.ok], [["pi", "pi"], ["pi"], true], JSON.stringify(done));
  const added = [], queue = { name: "pi-jobs", add: async (_name, data, opts) => (added.push(data), { id: opts.jobId }), getJob: async (id) => ({ id, data: added.at(-1) }), close: async () => {} };
  const schedule = { schedulerId: "nightly", name: "local", data: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t", trigger: { id: "nightly", pattern: "0 2 * * *" } }, opts: {} };
  for (const agent of ["pi", undefined]) assert.equal((await enqueueRerun({ kind: "cron", jobId: "repeat:nightly:1", queue: "pi-jobs", schedule, job: schedule.data, ...(agent ? { agent } : {}) }, { url: "redis://unused", queueFn: () => queue, parseConnectionFn: () => ({}), now: () => NOW })).ok, true);
  assert.deepEqual(added.map((data) => data.agent), ["pi", undefined]);
});

test("a task's page offers it on its last run alone, and not while a job of it runs or waits", async () => {
  const text = async (over = {}) => cardText(await drawTask(gh("api", 77), { ...OTHER_AGENT_TASK, ...over }));
  assert.match(await text(), /Let pi go on Antigravity had it, and pi draws from another limit/);
  const item = gh("api", 77), waits = await tasksSnapshot({ parked: [], waiting: [waitRow({ jobId: "gh-7702", queue: "pi-jobs@mini1", item })] });
  assert.doesNotMatch(await text({ snapshot: waits }), /Let pi go on/, "its next job is there already");
  const [last] = OTHER_AGENT_TASK.records[item].runs, refusedOnly = { records: { [item]: { ...OTHER_AGENT_TASK.records[item], runs: [{ ...last, outcome: "policy", reason: "agent-not-allowed", ran: false }] } } };
  const page = await text(refusedOnly);
  assert.match(page, /Let pi go on refused for Antigravity, and pi draws from another limit/);
  assert.match(page, /Who nobody yet/); assert.doesNotMatch(page, /been on it|Antigravity had it/, "nobody began");
});
