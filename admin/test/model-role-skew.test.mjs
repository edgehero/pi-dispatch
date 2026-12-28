import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { CAPABILITY_GATES } from "@edgehero/pi-dispatch/image-preflight";
import { createModelRoleActions } from "../src/model-role-plans.mjs";
import { readModelRoleSkew } from "../src/read-model.mjs";
import { modelRefusalWhy } from "../src/words.mjs";

/**
 * Issue #1145: the model role edit preview asks the worker's own model role step (`pickupModelRoles`) about every job in
 * line, under the role map as it stands and as proposed, and names each job the first passes and the second refuses, by
 * the worker's reason. The bound and the incomplete rules are the trigger skew read's: at most 200 jobs inside one end, and
 * a read that fails, is cut or runs out of time says so and names no job it did not judge.
 */

const NOW = Date.parse("2026-11-30T12:00:00Z");
const operator = { surface: "console", role: "operator" };
const anyKnown = () => ({ ok: true });
const ROLES = { default: { editor: "openai/old", planner: "openai/plan" } };
const trigger = (run = {}) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", model: "role:editor", ...run } });
const job = (data = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 5 }, flow: "fix", body: "PRIVATE ISSUE BODY", ...data });
const REASONS = "model-role-unknown, model-role-provider-conflict, model-roles-invalid, model-not-allowed, model-unknown, model-failover-no-candidate, job-image-model-failover-unsupported, job-image-subscription-auth-unsupported, job-image-subscription-roles-unsupported or provider-unconfigured";
const SET_REASONS = "model-role-provider-conflict, model-roles-invalid, model-not-allowed, model-failover-no-candidate, job-image-model-policy-unsupported, job-image-model-failover-unsupported, job-image-model-roles-unsupported, job-image-load-exclusions-unsupported, job-image-subscription-auth-unsupported, job-image-subscription-roles-unsupported or provider-unconfigured";
// Issue #1155: every token the capability gates ask for, and a host whose image declares them all and that holds a key for
// both providers these tests name, as a worker of this release publishes them (`readLiveHosts` parses them to lists).
const EVERY_TOKEN = [...new Set(CAPABILITY_GATES.flatMap((gate) => [gate.token, ...(gate.also ?? [])])), "credentialRefresh"];
const host = (name, fields = {}) => ({ name, routes: "true", image: "pi-job:1", imageCaps: EVERY_TOKEN, credProviders: ["anthropic", "openai"], ...fields });

function fixture({ doc = { modelRoles: ROLES, triggers: [trigger()] }, env = {}, projects = null, jobs = {}, waiting = null, checkModelsKnown = anyKnown, hosts = [host("h1")] } = {}) {
  const dir = tempDir("model-role-skew-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: projects ? join(dir, "projects.json") : null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify(doc, null, 2)}\n`);
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  if (projects) nodeFs.writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects }));
  const lookups = [];
  const line = waiting ?? { rows: Object.keys(jobs).map((jobId) => ({ queue: "pi-jobs", jobId })) };
  const lookupJob = async (_queue, id) => { lookups.push(id); return Object.hasOwn(jobs, id) ? { data: jobs[id] } : null; };
  const readHosts = hosts === null ? null : async () => (Array.isArray(hosts) ? { hosts } : hosts);
  const service = createModelRoleActions({ paths, env, now: () => NOW, checkModelsKnown, readRoleSkew: async (judge) => readModelRoleSkew({ waiting: line, judge, lookupJob, readHosts }) });
  return { service, lookups, paths };
}
async function previewOf(f, body) {
  const out = await f.service.preview(body, operator);
  assert.ok(out.plan, JSON.stringify(out));
  return out;
}
const said = (out) => out.summary.filter((line) => /jobs? in line/.test(line));

test("a removed role names the job in line that names it, by the worker's reason, and no job the map refuses already or never reads", async () => {
  const f = fixture({ jobs: {
    "gh-1": job({ model: "role:planner" }),
    "gh-2": job({ model: "role:editor" }),
    "gh-3": job({ model: "role:gone" }),
    "gh-4": job({ provider: "openai", model: "plain" }),
    // A watch job and an answer draft read no role map, so a role they name is refused whatever the map says.
    "gh-5": job({ model: "role:planner", watch: { rule: "w", project: null } }),
    "gh-6": job({ model: "role:planner", answerDraft: { project: null } }),
    // A random pool's job is never refused at this step: the role aliases only join it.
    "gh-7": job({ models: ["openai/old", "openai/plan"], modelSelection: { strategy: "random", candidates: ["openai/old", "openai/plan"] } }),
    // A CLI job carries no trigger at all and is judged like any other.
    "cli-8": { kind: "github", repo: "acme/web", target: { type: "issue", number: 9 }, flow: "fix", model: "role:planner" },
  } });
  const out = await previewOf(f, { scope: "default", role: "planner", remove: true });
  assert.deepEqual(said(out), ["With this change, a host reading this file refuses 2 jobs in line, before they spend: cli-8 as model-role-unknown (a role undeclared in its scope), gh-1 as model-role-unknown (a role undeclared in its scope)."]);
  assert.doesNotMatch(JSON.stringify(out), /PRIVATE ISSUE BODY/);
  assert.equal(f.lookups.length, 8, "every job in line is asked about, of any trigger or none");
});

test("a role moved to another provider names the job whose run.provider it now conflicts with; fallbacks on both sides name model-roles-invalid", async () => {
  const conflict = fixture({ jobs: { "gh-1": job({ provider: "openai", model: "role:editor" }), "gh-2": job({ model: "role:editor" }) } });
  assert.deepEqual(said(await previewOf(conflict, { scope: "default", role: "editor", model: "anthropic/new" })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-role-provider-conflict (a provider that conflicts with its role model)."]);
  const both = fixture({ jobs: { "gh-1": job({ model: "role:editor", fallbackModels: ["openai/backup"] }), "gh-2": job({ model: "role:editor" }) } });
  // gh-2 takes the role's new fallbacks, so the worker walks them, which reads what the preview does not (issue #1150).
  assert.deepEqual(said(await previewOf(both, { scope: "default", role: "editor", model: "openai/old", fallbackModels: ["openai/backup"] })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-roles-invalid (fallbacks on both its role and its trigger, or more than 16 models).", `The jobs in line could not all be read, so any of them may also be refused as ${SET_REASONS}.`]);
});

test("a deployment default that is a role and a project-scoped role are judged as the worker judges them", async () => {
  // No trigger inherits the default, so only the job in line meets it.
  const deflt = fixture({ doc: { modelRoles: ROLES, triggers: [trigger({ model: "role:editor" })] }, env: { PI_PROVIDER: "openai", PI_MODEL: "role:planner" }, jobs: { "gh-1": job({}), "gh-2": job({ model: "role:editor" }) } });
  assert.deepEqual(said(await previewOf(deflt, { scope: "default", role: "planner", remove: true })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-role-unknown (a role undeclared in its scope)."]);
  // The project override goes, so a job of project web falls back to the default role, whose provider is not its own.
  const scoped = fixture({ doc: { modelRoles: { default: { editor: "openai/old" }, web: { editor: "anthropic/old" } }, triggers: [trigger()] }, projects: [{ id: "web", members: ["github:acme/web"] }], jobs: { "gh-1": job({ provider: "anthropic", model: "role:editor" }), "gh-2": job({ repo: "acme/api", provider: "openai", model: "role:editor" }) } });
  assert.deepEqual(said(await previewOf(scoped, { scope: "web", role: "editor", remove: true })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-role-provider-conflict (a provider that conflicts with its role model)."]);
});

test("a line not read whole says so and names only the jobs it judged; no reader is no line read", async () => {
  const removal = { scope: "default", role: "planner", remove: true };
  const incomplete = `The jobs in line could not all be read, so any of them may also be refused as ${REASONS}.`;
  assert.deepEqual(said(await previewOf(fixture({ waiting: { unreachable: true } }), removal)), [incomplete], "a failed read is not an empty line");
  const setting = await previewOf(fixture({ waiting: { unreachable: true } }), { scope: "default", role: "editor", model: "anthropic/new" });
  assert.deepEqual(said(setting), [`The jobs in line could not all be read, so any of them may also be refused as ${SET_REASONS}.`], "a set declares its role, so it leaves no job's role undeclared, nor an empty map that leaves a malformed list");
  const absent = createModelRoleActions({ paths: fixture().paths, checkModelsKnown: anyKnown });
  assert.deepEqual(said(await previewOf({ service: absent }, removal)), [incomplete], "a console with no reader says nothing was read");
  // A job whose lookup finds no data, and a queue read that was cut: the judged job is named, beside the sentence.
  const gone = fixture({ jobs: { "gh-1": job({ model: "role:planner" }) }, waiting: { rows: [{ queue: "pi-jobs", jobId: "gh-1" }, { queue: "pi-jobs", jobId: "gh-9" }] } });
  assert.deepEqual(said(await previewOf(gone, removal)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-role-unknown (a role undeclared in its scope).", incomplete]);
  // A question grouping job's runtime writes its data anew before the step, so it is not judged, and the line is not whole.
  const grouping = fixture({ jobs: { "gh-1": job({ model: "role:planner" }), "qg-2": { kind: "question-grouping", questionGrouping: { runId: "r1" } } } });
  assert.deepEqual(said(await previewOf(grouping, removal)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-role-unknown (a role undeclared in its scope).", incomplete]);
  const cut = fixture({ jobs: { "gh-1": job({ model: "role:planner" }) }, waiting: { rows: [{ queue: "pi-jobs", jobId: "gh-1" }], truncated: true } });
  assert.equal(said(await previewOf(cut, removal)).at(-1), incomplete);
  // More than 200 in line: 200 are asked about, and the read says it is a floor.
  const many = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`gh-${String(i).padStart(3, "0")}`, job({ model: "role:editor" })]));
  const long = fixture({ jobs: many });
  assert.deepEqual(said(await previewOf(long, removal)), [incomplete]);
  assert.equal(long.lookups.length, 200);
  // A lookup that never answers ends at the read's one end, and the preview still answers.
  const hung = createModelRoleActions({ paths: fixture().paths, checkModelsKnown: anyKnown, readRoleSkew: (judge) => readModelRoleSkew({ waiting: { rows: [{ queue: "pi-jobs", jobId: "gh-1" }] }, judge, lookupJob: () => new Promise(() => {}), timeoutMs: 5 }) });
  assert.deepEqual(said(await previewOf({ service: hung }, removal)), [incomplete]);
});

test("the read answers by reason, its why and id only, and the confirm does not read the line again", async () => {
  const judged = await readModelRoleSkew({ waiting: { rows: [{ queue: "pi-jobs", jobId: "b" }, { queue: "pi-jobs", jobId: "a" }, { queue: "pi-jobs", jobId: "c" }] }, lookupJob: async (_q, id) => ({ data: { id, body: "PRIVATE" } }), judge: async (data) => (data.id === "c" ? {} : { refused: "model-role-unknown" }) });
  assert.deepEqual(judged, { rows: [{ jobId: "a", queue: "pi-jobs", reason: "model-role-unknown" }, { jobId: "b", queue: "pi-jobs", reason: "model-role-unknown" }], incomplete: false });
  // A model gate's why goes with its reason (issue #1150), as a token and nothing else.
  const why = await readModelRoleSkew({ waiting: { rows: [{ queue: "pi-jobs", jobId: "a" }, { queue: "pi-jobs", jobId: "b" }] }, lookupJob: async (_q, id) => ({ data: { id } }), judge: async (data) => (data.id === "a" ? { refused: "model-not-allowed", why: "fallback-unlisted" } : { refused: "model-not-allowed", why: { text: "PRIVATE" } }) });
  assert.deepEqual(why, { rows: [{ jobId: "a", queue: "pi-jobs", reason: "model-not-allowed", why: "fallback-unlisted" }, { jobId: "b", queue: "pi-jobs", reason: "model-not-allowed" }], incomplete: false });
  const thrown = await readModelRoleSkew({ waiting: { rows: [{ queue: "pi-jobs", jobId: "a" }] }, lookupJob: async () => ({ data: {} }), judge: () => { throw new Error("no"); } });
  assert.deepEqual(thrown, { rows: [], incomplete: true });
  const f = fixture({ jobs: { "gh-1": job({ model: "role:planner" }) } });
  const out = await previewOf(f, { scope: "default", role: "planner", remove: true });
  assert.equal(f.lookups.length, 1);
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.equal(f.lookups.length, 1, "the confirm's rebuild judges the files, never the line");
});

test("the worker's model selection and this preview call the same export, and the job the preview leaves unjudged is the one the worker writes anew first", () => {
  const src = (path) => nodeFs.readFileSync(new URL(path, import.meta.url), "utf8");
  const index = src("../../worker/src/index.mjs");
  const plans = src("../src/model-role-plans.mjs");
  assert.match(index, /^import \{[^}\n]*\bpickupModelRoles\b[^}\n]*\} from "\.\/model-roles\.mjs";$/m);
  assert.equal(index.split("await pickupModelRoles(asked, {").length, 2, "the worker's one call");
  assert.equal(index.split("const asked = pooled.data;").length, 2, "on the job's data, with a shared pool's models in its name's place (issue #1683)");
  assert.doesNotMatch(index, /\b(resolveModelRoles|roleMapFor)\b/, "and no role resolution of its own beside it");
  assert.match(plans, /^import \{[^}\n]*\bpickupModelRoles\b[^}\n]*\} from "@edgehero\/pi-dispatch\/model-roles";$/m);
  assert.equal(plans.split("await pickupModelRoles(data, {").length, 2, "the preview's one call");
  // The runtimes that write a job's data anew before the step: a grouping job's comes from the runtime alone, while a watch
  // job and an answer draft keep the field that makes the step read no map.
  for (const branch of ['job.data?.kind === "answer-draft" || job.data?.answerDraft', 'job.data?.kind === "zero-touch-grouping" || job.data?.questionGrouping', 'job.data?.kind === "watch" || job.data?.watch']) assert.equal(index.split(`if (${branch}) {`).length, 2, branch);
  assert.ok(plans.includes('if (data?.kind === "zero-touch-grouping" || data?.questionGrouping || data?.fixDraft) return { unknown: true };'));
  // The checks the worker makes before the role step on the job's own fields (an unbounded auxiliary grant, a pool beside
  // fixed fields): one export, asked first by both, so the preview never names a job those refuse anyway.
  assert.match(index, /^import \{[^}\n]*\bpickupModelPrecheck\b[^}\n]*\} from "\.\/model-roles\.mjs";$/m);
  assert.equal(index.split("pickupModelPrecheck(job.data)").length, 2);
  assert.ok(index.indexOf("pickupModelPrecheck(job.data)") < index.indexOf("deps.checkModelSelectionPolicy(job.data"), "first, in the worker's order");
  assert.doesNotMatch(index, /\bauxiliaryModelsProblem\(/, "and no copy of its own beside it");
  assert.equal(plans.split("pickupModelPrecheck(data)").length, 2);
  assert.ok(plans.indexOf("pickupModelPrecheck(data)") < plans.indexOf("await under(data, current)"), "asked before the role step's first answer");
  // Issue #1150: the free model gates the processor asks after the step are one export too, called on the job the step
  // resolved, with no gate of the processor's own beside it; and which jobs a later step picks a model for is one
  // predicate, so the preview leaves to that step exactly the jobs the worker hands it.
  const processor = src("../../worker/src/processor.mjs");
  assert.match(processor, /^import \{[^}\n]*\bpickupModelGates\b[^}\n]*\} from "\.\/model-catalog\.mjs";$/m);
  assert.equal(processor.split("await pickupModelGates(job, {").length, 2, "the processor's one call");
  assert.doesNotMatch(processor, /\b(modelListProblem|modelOnList)\(/, "and no list check of its own beside it");
  assert.match(plans, /^import \{[^}\n]*\bpickupModelGates\b[^}\n]*\} from "@edgehero\/pi-dispatch\/model-catalog";$/m);
  assert.equal(plans.split("await pickupModelGates(step.job, {").length, 2, "the preview's one call, on the step's job");
  assert.match(index, /^import \{[^}\n]*\bmodelPickedLater\b[^}\n]*\} from "\.\/model-roles\.mjs";$/m);
  assert.equal(index.split("if (modelPickedLater(effective)) {").length, 2);
  assert.match(plans, /^import \{[^}\n]*\bmodelPickedLater\b[^}\n]*\} from "@edgehero\/pi-dispatch\/model-roles";$/m);
  assert.equal(plans.split("modelPickedLater(step.job)").length, 2);
});

test("a job the worker refuses on its own model fields before the role step is not named: it is refused either way", async () => {
  const f = fixture({ jobs: {
    // An auxiliary grant with no job cap: auth-route-unbounded before any role is read, before and after the edit.
    "gh-aux": job({ model: "role:planner", auxiliaryModels: ["openai/old"] }),
    // A random pool beside a fixed model: model-selection-policy-changed, before and after.
    "gh-mixed": job({ model: "role:planner", modelSelection: { strategy: "random", candidates: ["openai/old"] } }),
    "gh-plain": job({ model: "role:planner" }),
  } });
  assert.deepEqual(said(await previewOf(f, { scope: "default", role: "planner", remove: true })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-plain as model-role-unknown (a role undeclared in its scope)."]);
});

test("the preview's own guards: a reader that throws, and one that never answers, say the line was not read", async () => {
  const incomplete = `The jobs in line could not all be read, so any of them may also be refused as ${REASONS}.`;
  const removal = { scope: "default", role: "planner", remove: true };
  const throwing = createModelRoleActions({ paths: fixture().paths, checkModelsKnown: anyKnown, readRoleSkew: async () => { throw new Error("the waiting read failed"); } });
  assert.deepEqual(said(await previewOf({ service: throwing }, removal)), [incomplete]);
  const hung = createModelRoleActions({ paths: fixture().paths, checkModelsKnown: anyKnown, readRoleSkew: () => new Promise(() => {}), jobsReadMs: 5 });
  assert.deepEqual(said(await previewOf({ service: hung }, removal)), [incomplete]);
});

/**
 * Issue #1150: after the role step the worker's processor asks its free model gates (`pickupModelGates`, the worker
 * package's `./model-catalog`) on the job the step resolved, and a role edit moves the role-expanded allowed-model list
 * they read. The preview asks them too, under each map, and names the job the first passes and the second refuses.
 */
const ISSUE_ENV = { PI_PROVIDER: "openai", PI_MODEL: "dflt", PI_ALLOWED_MODELS: "openai/listed" };
// The deployment default the job runs on is not on PI_ALLOWED_MODELS; the planner role maps to it, so only the role puts it there.
const ISSUE_DOC = { modelRoles: { default: { editor: "openai/old", planner: "openai/dflt" } }, triggers: [trigger()] };
const NOT_ALLOWED = (ids) => `With this change, a host reading this file refuses ${ids.length} ${ids.length === 1 ? "job" : "jobs"} in line, before ${ids.length === 1 ? "it spends" : "they spend"}: ${ids.map((id) => `${id} as model-not-allowed (a model its allowed-model list does not name)`).join(", ")}.`;

test("a role edit that takes the deployment default off a job's allowed-model list names the job model-not-allowed, removed or remapped (issue #1150)", async () => {
  const jobs = {
    "gh-1": job({}),
    "gh-2": job({ model: "role:editor" }),
    "gh-3": job({ provider: "openai", model: "listed" }),
    // Its own list names the default, so no role is what keeps it there.
    "gh-4": job({ provider: "openai", model: "dflt", models: ["openai/dflt"] }),
    "cli-5": { kind: "github", repo: "acme/api", target: { type: "issue", number: 9 }, flow: "fix" },
  };
  assert.deepEqual(said(await previewOf(fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, jobs }), { scope: "default", role: "planner", remove: true })), [NOT_ALLOWED(["cli-5", "gh-1"])]);
  assert.deepEqual(said(await previewOf(fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, jobs }), { scope: "default", role: "planner", model: "openai/other" })), [NOT_ALLOWED(["cli-5", "gh-1"])]);
  // Another role that still maps to the default keeps it on the list: nothing to name.
  const kept = { modelRoles: { default: { ...ISSUE_DOC.modelRoles.default, checker: "openai/dflt" } }, triggers: [trigger()] };
  assert.deepEqual(said(await previewOf(fixture({ doc: kept, env: ISSUE_ENV, jobs }), { scope: "default", role: "planner", remove: true })), []);
  // A job whose main model is off its list under the map as it stands is refused already: not this edit's.
  const before = fixture({ doc: { modelRoles: { default: { editor: "openai/old" } }, triggers: [trigger()] }, env: ISSUE_ENV, jobs: { "gh-1": job({}) } });
  assert.deepEqual(said(await previewOf(before, { scope: "default", role: "editor", model: "openai/new" })), []);
});

test("the later gates' other refusals are named by the worker's why: a listed model's fallbacks off the list, and a list left malformed (issue #1150)", async () => {
  // openai/big declares openai/big-backup as a server-side fallback, as anthropic/claude-fable-5 declares its two.
  const catalog = (refs) => {
    const listed = refs.filter((ref) => ref.main !== true).map((ref) => `${ref.provider}/${ref.id}`);
    return listed.includes("openai/big") && !listed.includes("openai/big-backup") ? { fallbackUnlisted: { provider: "openai", id: "big" }, why: "fallback-unlisted" } : { ok: true };
  };
  const doc = { modelRoles: { default: { editor: "openai/old", backup: "openai/big-backup" } }, triggers: [trigger()] };
  const fallbacks = fixture({ doc, checkModelsKnown: catalog, jobs: { "cli-big": job({ provider: "openai", model: "big", models: ["openai/big"] }), "gh-2": job({ model: "role:editor" }) } });
  assert.deepEqual(said(await previewOf(fallbacks, { scope: "default", role: "backup", remove: true })), ["With this change, a host reading this file refuses 1 job in line, before it spends: cli-big as model-not-allowed (a listed model whose server-side fallbacks its list does not name)."]);
  // A list that repeats an entry reads as one while a role joins it; with no role left the job's own list is checked as it is.
  const empty = fixture({ doc: { modelRoles: { default: { planner: "openai/plan" } }, triggers: [trigger({ provider: "openai", model: "lit" })] }, jobs: { "cli-dup": job({ provider: "openai", model: "old", models: ["openai/old", "openai/old"] }), "gh-2": job({ provider: "openai", model: "old", models: ["openai/old"] }) } });
  assert.deepEqual(said(await previewOf(empty, { scope: "default", role: "planner", remove: true })), ["With this change, a host reading this file refuses 1 job in line, before it spends: cli-dup as model-unknown (a malformed allowed-model list)."]);
});

test("a job whose model a later step picks is judged only where the edit moves nothing that step reads, and a catalog that cannot answer is no answer (issue #1150)", async () => {
  const removal = { scope: "default", role: "planner", remove: true };
  const incomplete = `The jobs in line could not all be read, so any of them may also be refused as ${REASONS}.`;
  // A random pool's list is its own, which the step does not widen, and each candidate runs on a list of itself: the map
  // reaches neither. A fallback job whose primary, fallbacks and list the edit leaves as they are walks the same models.
  const same = fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, jobs: {
    "gh-1": job({}),
    "gh-pool": job({ models: ["openai/listed", "openai/old"], modelSelection: { strategy: "random", candidates: ["openai/listed", "openai/old"] } }),
    "gh-same": job({ provider: "openai", model: "listed", models: ["openai/listed", "openai/dflt"], fallbackModels: ["openai/dflt"] }),
  } });
  assert.deepEqual(said(await previewOf(same, removal)), [NOT_ALLOWED(["gh-1"])]);
  // The default drops off this fallback job's list, so the worker walks on to openai/old and runs it there, or refuses it
  // model-failover-no-candidate where that one is cooling down, out of its window or unpriced: the preview cannot know which,
  // so it names it neither way and says the line was not judged whole. The same for a recovery, which runs on its
  // checkpoint's model, which only the worker reads.
  for (const [id, data] of [["gh-fail", job({ fallbackModels: ["openai/old"] })], ["gh-recover", job({ recover: true, recoveryOf: "run-1" })]]) {
    const f = fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, jobs: { "gh-1": job({}), [id]: data } });
    assert.deepEqual(said(await previewOf(f, removal)), [NOT_ALLOWED(["gh-1"]), incomplete], id);
  }
  // A job the edit takes off a fallback list goes to the gates directly, which judge it, as the worker does.
  const walk = { modelRoles: { default: { editor: "openai/old", planner: { model: "openai/dflt", fallbackModels: ["openai/old"] } } }, triggers: [trigger()] };
  const off = fixture({ doc: walk, env: ISSUE_ENV, jobs: { "gh-walk": job({ model: "role:planner" }), "gh-1": job({}) } });
  assert.deepEqual(said(await previewOf(off, { scope: "default", role: "planner", model: "openai/listed" })), [NOT_ALLOWED(["gh-1"])]);
  // A role step the edit refuses comes before any later step, so such a job is still named by it.
  const named = fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, jobs: { "gh-fail": job({ model: "role:planner", fallbackModels: ["openai/old"] }) } });
  assert.deepEqual(said(await previewOf(named, removal)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-fail as model-role-unknown (a role undeclared in its scope)."]);
  // The worker retries a job whose overlay it cannot read just now (`unavailable`), so neither map's answer is known.
  const flaky = (refs) => (refs.some((ref) => ref.id === "flaky") ? { unavailable: "EIO" } : { ok: true });
  const unread = fixture({ doc: ISSUE_DOC, env: ISSUE_ENV, checkModelsKnown: flaky, jobs: { "gh-1": job({}), "cli-flaky": job({ provider: "openai", model: "flaky", models: ["openai/flaky"] }) } });
  assert.deepEqual(said(await previewOf(unread, removal)), [NOT_ALLOWED(["gh-1"]), incomplete]);
});

test("the words after a named job: the role step's by its reason, a model gate's by its why, the worker's own token where none are kept (issue #1150)", () => {
  assert.equal(modelRefusalWhy("model-role-unknown"), "a role undeclared in its scope");
  assert.equal(modelRefusalWhy("model-not-allowed", null), "a model its allowed-model list does not name");
  assert.equal(modelRefusalWhy("model-not-allowed", "fallback-unlisted"), "a listed model whose server-side fallbacks its list does not name");
  assert.equal(modelRefusalWhy("model-unknown", "list-malformed"), "a malformed allowed-model list");
  assert.equal(modelRefusalWhy("model-unknown", "not-in-catalog"), "a model the catalog and overlay do not know");
  assert.equal(modelRefusalWhy("model-unknown", "overlay-unreadable"), "overlay-unreadable");
  assert.equal(modelRefusalWhy("model-unknown", null), null);
});

/**
 * Issue #1155: two pickup checks after the role step read a host's own facts, which the registry rows now publish
 * (`imageCaps`, `credProviders`): the job image's capability gates and the provider credential gate. The preview asks each
 * live host that may take a job what the edit adds, and names a job a host would refuse by the worker's reason and that
 * host; a host whose row says nothing of a fact, or a registry not read, leaves the line incomplete.
 */
const IMAGE_DOC = { triggers: [trigger({ provider: "openai", model: "lit" })] };
const withoutTokens = (...tokens) => EVERY_TOKEN.filter((token) => !tokens.includes(token));

test("a scope's first role names the job a host's image refuses for it, and only on that host (issue #1155)", async () => {
  const jobs = { "gh-1": job({ provider: "openai", model: "plain" }), "gh-2": job({ provider: "openai", model: "plain", excludeTools: ["bash"] }) };
  const first = { scope: "default", role: "editor", model: "openai/new" };
  const old = fixture({ doc: IMAGE_DOC, jobs, hosts: [host("h1", { imageCaps: withoutTokens("modelRoles", "loadExclusions") }), host("h2")] });
  assert.deepEqual(said(await previewOf(old, first)), ["With this change, a host reading this file refuses 2 jobs in line, before they spend: gh-1 as job-image-model-roles-unsupported (on h1), gh-2 as job-image-model-roles-unsupported (on h1)."]);
  // An image with the role machinery but not the load exclusions refuses only the job that removes tools.
  const half = fixture({ doc: IMAGE_DOC, jobs, hosts: [host("h1", { imageCaps: withoutTokens("loadExclusions") })] });
  assert.deepEqual(said(await previewOf(half, first)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-2 as job-image-load-exclusions-unsupported (on h1)."]);
  // Every host's image declares both: nothing is named, and the line is whole.
  assert.deepEqual(said(await previewOf(fixture({ doc: IMAGE_DOC, jobs, hosts: [host("h1"), host("h2")] }), first)), []);
  // A job waiting in a host's own queue is that host's alone to take.
  const routed = fixture({ doc: IMAGE_DOC, jobs, waiting: { rows: [{ queue: "pi-jobs@h2", jobId: "gh-1" }] }, hosts: [host("h1", { imageCaps: withoutTokens("modelRoles") }), host("h2")] });
  assert.deepEqual(said(await previewOf(routed, first)), []);
});

test("a role moved to a provider no host holds a credential for names the job, unless its run secrets declare the key (issue #1155)", async () => {
  const jobs = { "gh-1": job({ model: "role:editor" }), "gh-2": job({ model: "role:editor", secrets: { ANTHROPIC_API_KEY: "vault:anthropic" } }), "gh-3": job({ model: "role:planner" }) };
  const moved = { scope: "default", role: "editor", model: "anthropic/new" };
  const keyless = fixture({ jobs, hosts: [host("h1", { credProviders: ["openai"] }), host("h2", { credProviders: ["openai"] })] });
  assert.deepEqual(said(await previewOf(keyless, moved)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as provider-unconfigured (on h1 and h2)."]);
  // Two jobs, four hosts: each job's hosts stay inside its own parentheses, three named and the rest counted.
  const four = ["h1", "h2", "h3", "h4"].map((name) => host(name, { credProviders: ["openai"] }));
  const twice = fixture({ jobs: { "gh-1": job({ model: "role:editor" }), "gh-4": job({ model: "role:editor" }) }, hosts: four });
  assert.deepEqual(said(await previewOf(twice, moved)), ["With this change, a host reading this file refuses 2 jobs in line, before they spend: gh-1 as provider-unconfigured (on h1, h2, h3 and 1 more host), gh-4 as provider-unconfigured (on h1, h2, h3 and 1 more host)."]);
  // One host holds a key: the job is named for the other only.
  const one = fixture({ jobs, hosts: [host("h1", { credProviders: ["openai"] }), host("h2")] });
  assert.deepEqual(said(await previewOf(one, moved)), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as provider-unconfigured (on h1)."]);
  // A host that already had no key for the job's provider refused it before the edit: not this edit's.
  const before = fixture({ jobs: { "gh-1": job({ model: "role:editor" }) }, hosts: [host("h1", { credProviders: [] })] });
  assert.deepEqual(said(await previewOf(before, moved)), []);
});

test("a host row that says nothing of a fact, a registry not read, and a job on an image of its own leave the line incomplete (issue #1155)", async () => {
  const jobs = { "gh-1": job({ model: "role:editor" }) };
  const moved = { scope: "default", role: "editor", model: "anthropic/new" };
  const incomplete = `The jobs in line could not all be read, so any of them may also be refused as ${SET_REASONS}.`;
  // A worker from before the fields publishes neither: its row is unknown, never "none".
  assert.deepEqual(said(await previewOf(fixture({ jobs, hosts: [host("old", { imageCaps: null, credProviders: null })] }), moved)), [incomplete]);
  assert.deepEqual(said(await previewOf(fixture({ jobs, hosts: [host("h1", { credProviders: null })] }), moved)), [incomplete]);
  // A registry that cannot be read, one read in part, none to read, and no live host at all.
  for (const hosts of [{ unreachable: "registry unreadable" }, { hosts: [host("h1")], incomplete: "1 of 2 host rows not read" }, null, []]) {
    assert.deepEqual(said(await previewOf(fixture({ jobs, hosts }), moved)), [incomplete], JSON.stringify(hosts));
  }
  // A job that names its own image, or another venue than the host's default, is run on an image no row describes.
  const first = { scope: "default", role: "editor", model: "openai/new" };
  for (const own of [{ image: "custom:1" }, { backend: "podman" }]) {
    const f = fixture({ doc: IMAGE_DOC, jobs: { "gh-1": job({ provider: "openai", model: "plain", ...own }) }, hosts: [host("h1", { backends: "blessed=local" })] });
    assert.deepEqual(said(await previewOf(f, first)), [incomplete], JSON.stringify(own));
  }
  // A job the edit adds nothing to is judged whatever the registry says.
  const still = fixture({ jobs: { "gh-1": job({ model: "role:planner" }) }, hosts: null });
  assert.deepEqual(said(await previewOf(still, { scope: "default", role: "editor", model: "openai/other" })), []);
});

test("whether a host binds a provider to a subscription is not published, so a gate that reads it is judged under every answer (issue #1155)", async () => {
  const jobs = { "gh-1": job({ model: "role:editor" }) };
  const incomplete = `The jobs in line could not all be read, so any of them may also be refused as ${SET_REASONS}.`;
  // h1's image cannot verify a subscription. Moved to anthropic, the job may now be routed to a provider h1 binds to one,
  // which h1 would refuse; or not: the line cannot say.
  const old = [host("h1", { imageCaps: withoutTokens("subscriptionAuth", "subscriptionRoles") })];
  assert.deepEqual(said(await previewOf(fixture({ jobs, hosts: old }), { scope: "default", role: "editor", model: "anthropic/new" })), [incomplete]);
  // No subscription can bind openrouter, and the job's openai routes are the same on both sides: the image gate answers
  // alike under every binding, and the credential gate is the one that refuses.
  const keyed = [host("h1", { imageCaps: withoutTokens("subscriptionAuth", "subscriptionRoles"), credProviders: ["openai"] })];
  assert.deepEqual(said(await previewOf(fixture({ jobs, hosts: keyed }), { scope: "default", role: "editor", model: "openrouter/new" })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as provider-unconfigured (on h1)."]);
});

test("the worker's image preflight, its credential gate and this preview ask the same exports (issue #1155)", () => {
  const src = (path) => nodeFs.readFileSync(new URL(path, import.meta.url), "utf8");
  const preflight = src("../../worker/src/image-preflight.mjs");
  const processor = src("../../worker/src/processor.mjs");
  const allowlist = src("../../worker/src/env-allowlist.mjs");
  const plans = src("../src/model-role-plans.mjs");
  // The preflight walks the capability table in one place, the export the preview asks.
  assert.equal(preflight.split("const lacking = lackingCapability(job, capabilities, { copies, brokered, subscriptionAuthRequired, subscriptionProviders, mcpSignIn });").length, 2);
  assert.equal(preflight.split("CAPABILITY_GATES.filter((gate) => gate.needed(job, facts))").length, 2);
  assert.doesNotMatch(preflight, /for \(const gate of CAPABILITY_GATES\)/, "and no walk of its own beside it");
  assert.match(plans, /^import \{ imageCapabilityNeeds, lackingCapability \} from "@edgehero\/pi-dispatch\/image-preflight";$/m);
  assert.equal(plans.split("lackingCapability(after, host.imageCaps, a)").length, 2);
  // The processor's credential gate asks one list of the routes beside the main one, at the pickup and after the resolver.
  assert.match(processor, /^import \{ credentialRoutes \} from "\.\/provider-key\.mjs";$/m);
  assert.equal(processor.split("credentialRoutes(job).roles").length, 2);
  assert.equal(processor.split("credentialRoutes(job).auxiliary").length, 2);
  assert.doesNotMatch(processor, /\b(watchDecisionModel|questionGroupModel|answerDecisionModel)\.provider !== job\.provider/, "and no list of its own");
  // A declared key is one rule, handed pi's own candidates in the worker and the generated table in the console.
  assert.ok(allowlist.includes("return declaredKeyName(job, { forwardEnv, candidatesOf: providerKeyCandidates });"));
  assert.match(plans, /^import \{ hostCredentialProviders \} from "@edgehero\/pi-dispatch\/provider-key";$/m);
  assert.ok(plans.includes("const CREDENTIAL_OPTIONS = Object.freeze({ forwardEnv: [], candidatesOf: providerKeyNames });"));
});
