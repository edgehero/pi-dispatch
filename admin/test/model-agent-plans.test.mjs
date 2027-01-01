// Issue #1778: which agent runs a provider's models, chosen by a person as one previewed write.
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { TRIAL_AGENTS } from "@edgehero/pi-dispatch/agent-trial-record";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { createModelAgentActions } from "../src/model-agent-plans.mjs";
import { modelAgentsDigest } from "../src/model-agent-reach.mjs";
import { createModelPoolActions } from "../src/model-pool-plans.mjs";
import { modelsForAgent, readModelsView } from "../src/models-view.mjs";
import { modelPoolDigest } from "../src/trigger-edit-core.mjs";
import { agentTrial } from "./helpers/agent-trial.mjs";
import { jobsOn } from "./helpers/pools-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-30T08:00:00Z"), NEON = "google-ai-ultra/gemini-4-neon", GPT = "openai/b";
const operator = { surface: "console", role: "operator" };
const entry = (label, run) => ({ name: `Fix ${label}`, on: { type: "label", any: [label] }, run: { kind: "github", flow: "fix", ...run } });
const doc = () => ({
  version: 28,
  modelPools: { default: { strong: { candidates: [NEON, GPT], weights: { [NEON]: 3 } } } },
  triggers: [
    entry("neon", { provider: "google-ai-ultra", model: "gemini-4-neon", maxTurns: "none", secrets: { TOKEN: "op://vault/hidden" } }),
    entry("pool", { modelSelection: { strategy: "random", pool: "strong" }, maxCostUsd: "2.00" }),
    entry("steered", { provider: "google-ai-ultra", model: "gemini-4-neon", steer: true, excludeExtensions: ["lint.ts"] }),
    entry("other", { provider: "openai", model: "b" }),
  ],
});
/** What each machine says of Antigravity for jobs (issue #1843): mini1, and nobody signed in to it there unless a test says so. */
const hostsOf = (state) => async () => ({ hosts: jobsOn(state) });
function fixture({ document = doc(), jobs = [], incomplete = false, trials = [agentTrial({ at: NOW })], under = {}, planned = new Set(["openai", "google-ai-ultra"]), standing = "signed-out" } = {}) {
  const dir = tempDir("model-agents-"), paths = { triggersPath: join(dir, "triggers.json"), projectsFile: null, settingsFile: join(dir, "settings.json"), globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify(document, null, 2)}\n`);
  const read = () => JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8")), env = { PI_PROVIDER: "openai", PI_MODEL: "b" };
  const readLine = async (judge) => {
    const rows = [];
    for (const job of jobs) { const said = await judge(job.data, { hosts: [], whole: true }, job); if (said?.unknown) incomplete = true; if (said?.refused) rows.push({ jobId: job.id, reason: said.refused }); }
    return { rows, incomplete };
  };
  const service = createModelAgentActions({ paths, env, now: () => NOW, readLine, trials: async () => { if (trials === null) throw new Error("no answer"); return trials; }, settingUnder: (key) => under[key], planProviders: async () => planned, readHosts: hostsOf(standing) });
  return { paths, env, service, read, text: () => nodeFs.readFileSync(paths.triggersPath, "utf8"), write: (next) => nodeFs.writeFileSync(paths.triggersPath, JSON.stringify(next)) };
}
const choose = (f, over = {}) => ({ op: "choose", provider: "google-ai-ultra", agent: "antigravity", rest: "pi", expected: modelAgentsDigest(f.read().modelAgents), ...over });
async function confirm(f, body) { const out = await f.service.preview(body, operator); assert.ok(out.plan, JSON.stringify(out)); assert.deepEqual(await f.service.apply(out, operator), { ok: true }); assert.doesNotThrow(() => parseTriggersDocument(f.text())); return out; }
const refused = async (f, body, words, status = 409) => { const out = await f.service.preview(body, operator); assert.match(out.refusal ?? "", words, JSON.stringify(out)); assert.equal(out.status, status); };

test("a choice is one write: the agent, and pi on each automation that needs what it can't do; Undo puts both back", async () => {
  const f = fixture(), before = f.text(), out = await f.service.preview(choose(f), operator), said = out.summary.join(" ");
  assert.equal(f.text(), before, "a preview writes nothing");
  assert.match(said, /^Antigravity runs the models of Google AI Ultra\. No machine can run a job with Antigravity now: nobody signed in to it on mini1\. Until that changes, nothing starts with it\./);
  // The pool's automation has a limit in dollars, which no other agent keeps to: it stays with pi, and so does the one that uses pi's own things, and the one that would have nothing left.
  assert.match(said, /Fix neon, Fix pool and Fix steered stay with pi, whatever is chosen here\./);
  assert.match(said, /The file gets version 29/);
  assert.doesNotMatch(out.beforeText + out.afterText, /hidden|secrets/, "the diff holds the choice and no secret");
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const after = f.read();
  assert.deepEqual([after.version, after.modelAgents, after.triggers.map((one) => one.run.agent ?? null)], [29, { "google-ai-ultra": "antigravity" }, ["pi", "pi", "pi", null]]);
  assert.doesNotMatch(said, /starts? nothing/, "kept with pi, nobody stops");
  const undone = await confirm(f, out.inverseBody);
  assert.match(undone.summary[0], /Puts back what ran the models of Google AI Ultra before/);
  assert.deepEqual({ ...f.read(), version: 28 }, doc());
});

test("left out in place of kept: nothing but the choice is written, and each automation's loss is named", async () => {
  const f = fixture(), out = await confirm(f, choose(f, { rest: "leave" })), said = out.summary.join(" ");
  assert.match(said, /Fix neon and Fix steered start nothing: they have no other model to go on with\. Fix pool goes on without these models, on the others it has\./);
  assert.match(said, /Fix pool and Fix steered would need what Antigravity can't do\./);
  assert.deepEqual(f.read().triggers, doc().triggers);
  const back = await confirm(f, choose(f, { agent: "pi", rest: undefined }));
  assert.match(back.summary.join(" "), /pi runs the models of Google AI Ultra again\. .*have these models again/); assert.equal(f.read().modelAgents, undefined);
});

test("what it asks first: a person, a trial at this version, an answer for the rest, the file as the page saw it", async () => {
  const f = fixture();
  await refused(f, choose(f, { rest: undefined }), /2 automations need what Antigravity can't do\. Choose whether they stay with pi/);
  await refused(f, choose(f, { expected: "old" }), /changed since the page drew it/);
  await refused(f, choose(f, { provider: "openai" }), /Only pi can run/, 400); await refused(f, choose(f, { agent: "nobody" }), /Choose pi, or an agent/, 400);
  await refused(f, choose(f, { index: 1 }), /does not take: index/, 400); await refused(f, { op: "restore", before: { agents: null, rows: {} }, after: {} }, /nothing to put back/, 400);
  assert.equal((await f.service.preview(choose(f), { surface: "chat", role: "operator" })).status, 403); assert.equal((await f.service.preview(choose(f), { surface: "console", role: "viewer" })).status, 403);
  const never = fixture({ trials: [] }); await refused(never, choose(never), /was not tried yet/);
  const older = fixture({ trials: [{ ...agentTrial({ at: NOW }), version: "1.0.0" }] }); assert.notEqual(TRIAL_AGENTS.antigravity.version, "1.0.0"); await refused(older, choose(older), /was not tried yet/);
  const unread = fixture({ trials: null }); await refused(unread, choose(unread), /could not be read/, 503);
  assert.match((await f.service.preview(choose(f, { agent: "pi", rest: undefined }), operator)).unchanged, /pi runs these models already/);
});

test("a limit the deployment sets is a need of every automation, and one that has its own agent already is asked nothing", async () => {
  const f = fixture({ under: { maxCostUsd: "5.00" } }), out = await confirm(f, choose(f));
  assert.deepEqual(f.read().triggers.map((one) => one.run.agent ?? null), ["pi", "pi", "pi", null]); assert.equal(out.plan.stops, 0);
});

test("the jobs in line that would stop are named, those that were tried may, and a line nobody read says so", async () => {
  const neon = { provider: "google-ai-ultra", model: "gemini-4-neon" }, f = fixture({ jobs: [{ id: "gh-1", data: neon }, { id: "gh-2", data: neon, attemptsMade: 1 }, { id: "gh-3", data: { ...neon, agent: "pi" } }, { id: "gh-4", data: { modelSelection: { strategy: "random", pool: "strong" } } }, { id: "gh-5", data: { ...neon, fallbackModels: [GPT] } }, { id: "gh-7", data: { ...neon, fallbackModels: ["openrouter/x"] } }] });
  const out = await f.service.preview(choose(f), operator);
  assert.match(out.summary.join(" "), /2 jobs in line stop, and nothing is spent on them: gh-1 \(nobody signed in to the agent of its model\) and gh-7 \(/, "a key does not take over what a plan paid"); assert.doesNotMatch(out.summary.join(" "), /gh-2/);
  assert.match(out.summary.join(" "), /Not every job in line could be read, so more of them may stop/, "which model one that was tried worked on, nobody here knows");
  const role = fixture({ jobs: [{ id: "gh-6", data: { model: "role:strong" } }] }); assert.match((await role.service.preview(choose(role), operator)).summary.join(" "), /Not every job in line could be read/);
});

test("a Confirm and an Undo stop where anything moved since", async () => {
  const f = fixture(), out = await f.service.preview(choose(f), operator);
  f.write({ ...f.read(), triggers: f.read().triggers.slice(1) });
  assert.match((await f.service.apply(out, operator)).invalid, /changed/);
  const g = fixture(), done = await confirm(g, choose(g)), moved = g.read();
  moved.triggers[1].run.agent = undefined; g.write(moved);
  await refused(g, done.inverseBody, /changed after the edit being undone/);
});

test("a pool keeps and takes a split between agents, and its change says so", async () => {
  const split = { candidates: [NEON, GPT], agents: { [NEON]: { antigravity: 35, pi: 10 } }, weights: { [GPT]: 15 } };
  const f = fixture(), pools = createModelPoolActions({ paths: f.paths, env: f.env, now: () => NOW, checkModelsKnown: () => ({ ok: true }), planProviders: async () => new Set(["google-ai-ultra"]) });
  const before = f.read().modelPools.default.strong;
  const out = await pools.preview({ op: "change", scope: "default", name: "strong", ...split, expected: modelPoolDigest(before) }, operator);
  assert.ok(out.plan, JSON.stringify(out)); assert.match(out.summary.join(" "), /version 29/);
  assert.deepEqual(await pools.apply(out, operator), { ok: true }); assert.deepEqual(f.read().modelPools.default.strong, split);
  assert.notEqual(modelPoolDigest(split), modelPoolDigest({ ...split, agents: { [NEON]: { antigravity: 10, pi: 35 } } }));
  const undo = await pools.preview(out.inverseBody, operator); assert.deepEqual(await pools.apply(undo, operator), { ok: true }); assert.deepEqual(f.read().modelPools.default.strong, before);
  const bad = await pools.preview({ op: "change", scope: "default", name: "strong", candidates: [GPT], agents: { [GPT]: { antigravity: 1 } }, expected: modelPoolDigest(before) }, operator); assert.match(bad.refusal, /names an agent that can't run this model/);
});

const view = (f, trials) => readModelsView({ paths: f.paths, env: f.env, now: NOW, snapshot: { hostBudgets: jobsOn("signed-out") }, history: false, reads: { cooldowns: async () => [], status: () => ({ known: true, priced: true, api: "openai", reason: null }), ...(trials === undefined ? {} : { trials: async () => trials }) } });
test("the Models view has a word of an agent only once one was tried or chosen, and leaves its line out of who draws now", async () => {
  const f = fixture(); assert.equal((await view(f, [])).agentChoices, undefined);
  const tried = (await view(f, [agentTrial({ at: NOW })])).agentChoices[0];
  assert.deepEqual([tried.provider, tried.agent, tried.chosen, tried.reach.map((one) => [one.index, one.standing, one.lacks.length > 0])], ["google-ai-ultra", "antigravity", "pi", [[0, "all", false], [1, "all", true], [2, "all", true]]]);
  assert.deepEqual(tried.if, [{ index: 0, standing: "none" }, { index: 1, standing: "some" }, { index: 2, standing: "none" }]);
  const document = f.read(); document.version = 29; document.modelPools.default.strong = { candidates: [NEON, GPT], agents: { [NEON]: { antigravity: 35, pi: 10 } }, weights: { [GPT]: 10 } }; f.write(document);
  const seen = await view(f, null), pool = seen.sharedPools[0], neon = pool.candidates[0];
  assert.deepEqual([neon.share, neon.agents], [82, [{ agent: "antigravity", weight: 35, open: false }, { agent: "pi", weight: 10, open: true }]]);
  assert.equal(neon.shareNow, neon.stoppedBy === null ? 50 : 0); assert.equal(seen.agentChoices[0].trialsUnread, true);
  document.modelAgents = { "google-ai-ultra": "antigravity" }; document.modelPools.default.strong = { candidates: [NEON, GPT] }; f.write(document);
  const shut = await view(f, null); assert.deepEqual([shut.sharedPools[0].candidates[0].shareNow, shut.sharedPools[0].candidates[0].stoppedBy, shut.sharedPools[0].candidates[1].shareNow], [0, "No machine can run a job with Antigravity now", 100]);
  assert.deepEqual(modelsForAgent(shut).agentChoices, [{ provider: "google-ai-ultra", agent: "antigravity", chosen: "antigravity", tried: false, nowhere: true }]);
});

const at = (index, label, run) => ({ kind: "github", repo: "acme/web", flow: "fix", ...run, target: { type: "issue", number: 7 }, trigger: { matched: { index, type: "label", label } } }), RUN = { provider: "google-ai-ultra", model: "gemini-4-neon" };
const poolsAt = (f, readLine, standing = "signed-out") => createModelPoolActions({ readHosts: hostsOf(standing), paths: f.paths, env: f.env, now: () => NOW, checkModelsKnown: () => ({ ok: true }), planProviders: async () => new Set(["google-ai-ultra"]), redis: () => ({ get: async () => null }), ...(readLine ? { readLine } : {}) });

test("a job of an automation that is kept with pi, and one that began in any way, is never said to stop", async () => {
  const f = fixture({ jobs: [{ id: "kept", data: at(2, "steered", RUN) }, { id: "approval", data: { ...at(0, "neon", RUN), approvalRequestId: "a" } }, { id: "question", data: { ...at(0, "neon", RUN), questionContinuation: {} } }, { id: "recovery", data: { ...at(0, "neon", RUN), recoveryOf: "x" } }, { id: "parked", data: { ...at(0, "neon", RUN), parkedReply: true } }, { id: "stalled", data: at(0, "neon", RUN), stalledCounter: 1 }] });
  assert.doesNotMatch((await f.service.preview(choose(f), operator)).summary.join(" "), /in line/);
  const left = (await f.service.preview(choose(f, { rest: "leave" }), operator)).summary.join(" ");
  assert.match(left, /1 job in line stops, .*: kept \(/);
});

test("a list that begins on a plan is said to start nothing where only a key is left, and to go on where another plan is", async () => {
  for (const [other, words] of [[GPT, /Fix pool and Fix list go on without these models/], ["openrouter/x", /Fix neon, Fix steered and Fix list start nothing/]]) {
    const document = doc(); document.triggers.push(entry("list", { ...RUN, maxTurns: "none", fallbackModels: [other], models: [NEON, other] }));
    const f = fixture({ document }), out = await f.service.preview(choose(f, { rest: "leave" }), operator);
    assert.match(out.summary.join(" "), words, other);
  }
  // The same model of ChatGPT's on a key, and where nobody could read what pays for it.
  for (const [planned, words] of [[new Set(["google-ai-ultra"]), /Fix neon, Fix steered and Fix list start nothing: they have no other model a plan pays for\./], [null, /Fix list goes on only where a plan pays for its next models, and which plans do could not be read\. Where a key does, it starts nothing\./]]) {
    const document = doc(); document.triggers.push(entry("list", { ...RUN, maxTurns: "none", fallbackModels: [GPT], models: [NEON, GPT] }));
    const f = fixture({ document, planned, jobs: [{ id: "gh-1", data: { ...RUN, fallbackModels: [GPT] } }] }), said = (await f.service.preview(choose(f, { rest: "leave" }), operator)).summary.join(" ");
    assert.match(said, words); assert.match(said, planned === null ? /Not every job in line/ : /1 job in line stops.*gh-1/);
  }
});

test("going back to pi names the pool that gives a model to the other agent alone, and a pool with a share of each goes on with pi's part", async () => {
  const document = doc(); Object.assign(document, { version: 29, modelAgents: { "google-ai-ultra": "antigravity" } }); document.modelPools.default.strong = { candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } };
  const f = fixture({ document }), back = await f.service.preview(choose(f, { agent: "pi", rest: undefined }), operator);
  assert.match(back.summary.join(" "), /Fix pool still starts nothing: the pool gives these models to Antigravity alone\. Take that split out of the pool\./);
  // Keeping it with pi helps nothing there, so that is neither asked nor written.
  const only = fixture({ document: { ...document, modelAgents: undefined, triggers: [document.triggers[1]] } }), choice = await only.service.preview(choose(only), operator);
  assert.match(choice.summary.join(" "), /Fix pool still starts nothing: the pool gives these models to Antigravity alone/); assert.doesNotMatch(choice.summary.join(" "), /stays? with pi/); assert.doesNotMatch(choice.afterText, /"agent"/);
  document.modelPools.default.strong = { candidates: [NEON, GPT], agents: { [NEON]: { antigravity: 3, pi: 1 } } }; delete document.modelAgents;
  const g = fixture({ document }), out = await g.service.preview(choose(g, { rest: "leave" }), operator);
  assert.match(out.summary.join(" "), /Fix pool goes on with pi's part of these models, and any others in the pool\./);
});

test("a pool's change says whose part nobody draws, who starts nothing by it, which jobs stop, and which split it gives up", async () => {
  const f = fixture(), expected = modelPoolDigest(f.read().modelPools.default.strong), job = { modelSelection: { strategy: "random", pool: "strong" }, maxCostUsd: "2.00" };
  const readLine = async (judge) => { const rows = []; for (const [id, more, of] of [["gh-1", {}, {}], ["gh-2", { agent: "pi" }, {}], ["gh-3", { parkedReply: true }, {}]]) { const said = await judge({ ...at(1, "pool", job), ...more }, { hosts: [], whole: true }, { id, name: "fix", data: {}, timestamp: NOW, queueName: "q", ...of }); if (said?.refused) rows.push({ jobId: id, reason: said.refused }); } return { rows, incomplete: false }; };
  const alone = await poolsAt(f, readLine).preview({ op: "change", scope: "default", name: "strong", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } }, expected }, operator), said = alone.summary.join(" ");
  assert.match(said, /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. Its part of google-ai-ultra\/gemini-4-neon is not drawn\./);
  assert.match(said, /Fix pool starts nothing: no model of the pool is left to draw\./);
  assert.match(said, /gh-1 as agent-signed-out/); assert.doesNotMatch(said, /gh-3/);
  const document = f.read(); document.version = 29; document.modelPools.default.strong = { candidates: [NEON, GPT], agents: { [NEON]: { antigravity: 3, pi: 1 } } }; f.write(document);
  const plain = await poolsAt(f).preview({ op: "change", scope: "default", name: "strong", candidates: [NEON, GPT], weights: { [NEON]: 4 }, expected: modelPoolDigest(document.modelPools.default.strong) }, operator);
  assert.match(plain.summary.join(" "), /google-ai-ultra\/gemini-4-neon is not shared between agents any more: what is chosen on Models runs it\./);
  assert.doesNotMatch(plain.summary.join(" "), /No machine can run/);
  const fresh = await poolsAt(f).preview({ op: "new", scope: "default", name: "both", candidates: [NEON, GPT], agents: { [NEON]: { antigravity: 1, pi: 1 } } }, operator);
  assert.match(fresh.summary.join(" "), /Its part of google-ai-ultra\/gemini-4-neon is not drawn/);
  // Where a machine can run it: its automation has a limit in dollars, which Antigravity can't stop at, so its part is left out for that one alone.
  const ready = (await poolsAt(f, readLine, "ready").preview({ op: "change", scope: "default", name: "strong", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } }, expected: modelPoolDigest(document.modelPools.default.strong) }, operator)).summary.join(" ");
  assert.match(ready, /Antigravity can't stop at your limit in dollars and count what its helpers spend, which Fix pool needs\. Its part of google-ai-ultra\/gemini-4-neon is not drawn there\. Fix pool starts nothing/);
  assert.match(ready, /gh-1 as agent-guarantee-missing \(it needs what the agent of its model can't do\)/);
  const free = f.read(); free.triggers[1].run.maxCostUsd = "none"; f.write(free);
  const open = (await poolsAt(f, readLine, "ready").preview({ op: "change", scope: "default", name: "strong", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } }, expected: modelPoolDigest(document.modelPools.default.strong) }, operator)).summary.join(" ");
  assert.doesNotMatch(open, /not drawn|starts nothing/);
});

test("where a machine can run it the choice says so, and only what it can't do keeps an automation from it (issue #1843)", async () => {
  const jobs = [{ id: "gh-1", data: { ...RUN, maxTurns: 40 } }, { id: "gh-2", data: { ...RUN, steer: true } }];
  const f = fixture({ standing: "ready", jobs }), said = (await f.service.preview(choose(f, { rest: "leave" }), operator)).summary.join(" ");
  assert.match(said, /^Antigravity runs the models of Google AI Ultra\. mini1 runs jobs with it\. A job waits while a limit of its plan is full\. Fix steered starts nothing: it has no other model to go on with\. Fix pool goes on without these models/);
  assert.match(said, /1 job in line stops, and nothing is spent on it: gh-2 \(it needs what the agent of its model can't do\)/);
  const kept = await confirm(f, choose(f));
  assert.deepEqual(f.read().triggers.map((one) => one.run.agent ?? null), [null, "pi", "pi", null], "the one that asks nothing it can't do goes to it");
  assert.doesNotMatch(kept.summary.join(" "), /starts? nothing/);
  const trial = fixture({ standing: "trial-needed" });
  assert.match((await trial.service.preview(choose(trial), operator)).summary.join(" "), /mini1 tries it out before the first job\. It costs nothing, and the job waits for it\./);
  const unread = fixture({ standing: null });
  assert.match((await unread.service.preview(choose(unread), operator)).summary.join(" "), /Whether mini1 can run it is not known\. Its worker is older, or has just started\./);
  for (const [standing, reason] of [["trial-failed", /it did not pass its trial on mini1/], ["address-blocked", /a blocklist closes an address it needs on mini1/], ["no-venue", /mini1 runs no job in Docker or Podman, which it needs/]]) { const at_ = fixture({ standing }); assert.match((await at_.service.preview(choose(at_), operator)).summary.join(" "), reason); }
});


test("a project with its own version of a pool is counted by itself: pi is kept where that helps any version, and the one it does not help is named", async () => {
  const dir = tempDir("model-agents-scope-"), triggersPath = join(dir, "triggers.json"), projectsFile = join(dir, "projects.json");
  nodeFs.writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "ops", members: ["github:acme/ops"] }, { id: "web", members: ["github:acme/web"] }] }));
  nodeFs.writeFileSync(triggersPath, JSON.stringify({ version: 29, modelPools: { default: { p: { candidates: [NEON] } }, ops: { p: { candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } } } }, triggers: [entry("all", { modelSelection: { strategy: "random", pool: "p" }, maxTurns: "none" })] }));
  const service = createModelAgentActions({ paths: { triggersPath, projectsFile, settingsFile: null, globalPiDir: null }, env: { PI_PROVIDER: "openai", PI_MODEL: "b" }, now: () => NOW, readLine: async () => ({ rows: [], incomplete: false }), readHosts: hostsOf("signed-out"), trials: async () => [agentTrial({ at: NOW })], settingUnder: () => undefined, planProviders: async () => null });
  const out = await service.preview({ op: "choose", provider: "google-ai-ultra", agent: "antigravity", rest: "pi", expected: modelAgentsDigest(undefined) }, operator), said = (out.summary ?? [JSON.stringify(out)]).join(" ");
  assert.match(said, /Fix all stays with pi, whatever is chosen here\./);
  assert.match(said, /Fix all starts nothing for ops: the version of the pool there gives these models to Antigravity alone\. Take that split out of it\./);
  assert.doesNotMatch(said, /still/);
});

test("a list whose next model nobody knows the payer of can stay with pi too", async () => {
  const document = { ...doc(), triggers: [entry("list", { ...RUN, maxTurns: "none", fallbackModels: [GPT], models: [NEON, GPT] })] }, f = fixture({ document, planned: null });
  await refused(f, choose(f, { rest: undefined }), /Choose whether it stays with pi\./);
  const out = await f.service.preview(choose(f), operator);
  assert.match(out.summary.join(" "), /Fix list stays with pi/); assert.match(out.afterText, /"agent": "pi"/);
});
