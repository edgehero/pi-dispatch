import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createModelRoleActions } from "../src/model-role-plans.mjs";
import { readModelRoleSkew } from "../src/read-model.mjs";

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
const REASONS = "model-role-unknown, model-role-provider-conflict or model-roles-invalid";

function fixture({ doc = { modelRoles: ROLES, triggers: [trigger()] }, env = {}, projects = null, jobs = {}, waiting = null } = {}) {
  const dir = tempDir("model-role-skew-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: projects ? join(dir, "projects.json") : null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify(doc, null, 2)}\n`);
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  if (projects) nodeFs.writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects }));
  const lookups = [];
  const line = waiting ?? { rows: Object.keys(jobs).map((jobId) => ({ queue: "pi-jobs", jobId })) };
  const lookupJob = async (_queue, id) => { lookups.push(id); return Object.hasOwn(jobs, id) ? { data: jobs[id] } : null; };
  const service = createModelRoleActions({ paths, env, now: () => NOW, checkModelsKnown: anyKnown, readRoleSkew: async (judge) => readModelRoleSkew({ waiting: line, judge, lookupJob }) });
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
  assert.deepEqual(said(await previewOf(both, { scope: "default", role: "editor", model: "openai/old", fallbackModels: ["openai/backup"] })), ["With this change, a host reading this file refuses 1 job in line, before it spends: gh-1 as model-roles-invalid (fallbacks on both its role and its trigger, or more than 16 models)."]);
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
  assert.deepEqual(said(setting), ["The jobs in line could not all be read, so any of them may also be refused as model-role-provider-conflict or model-roles-invalid."], "a set declares its role, so it leaves no job's role undeclared");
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

test("the read answers by reason and id only, and the confirm does not read the line again", async () => {
  const judged = await readModelRoleSkew({ waiting: { rows: [{ queue: "pi-jobs", jobId: "b" }, { queue: "pi-jobs", jobId: "a" }, { queue: "pi-jobs", jobId: "c" }] }, lookupJob: async (_q, id) => ({ data: { id, body: "PRIVATE" } }), judge: async (data) => (data.id === "c" ? {} : { refused: "model-role-unknown" }) });
  assert.deepEqual(judged, { rows: [{ jobId: "a", queue: "pi-jobs", reason: "model-role-unknown" }, { jobId: "b", queue: "pi-jobs", reason: "model-role-unknown" }], incomplete: false });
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
  assert.equal(index.split("await pickupModelRoles(job.data, {").length, 2, "the worker's one call");
  assert.doesNotMatch(index, /\b(resolveModelRoles|roleMapFor)\b/, "and no role resolution of its own beside it");
  assert.match(plans, /^import \{[^}\n]*\bpickupModelRoles\b[^}\n]*\} from "@edgehero\/pi-dispatch\/model-roles";$/m);
  assert.equal(plans.split("await pickupModelRoles(data, {").length, 2, "the preview's one call");
  // The runtimes that write a job's data anew before the step: a grouping job's comes from the runtime alone, while a watch
  // job and an answer draft keep the field that makes the step read no map.
  for (const branch of ['job.data?.kind === "answer-draft" || job.data?.answerDraft', 'job.data?.kind === "zero-touch-grouping" || job.data?.questionGrouping', 'job.data?.kind === "watch" || job.data?.watch']) assert.equal(index.split(`if (${branch}) {`).length, 2, branch);
  assert.ok(plans.includes('if (data?.kind === "zero-touch-grouping" || data?.questionGrouping) return { unknown: true };'));
  // The checks the worker makes before the role step on the job's own fields (an unbounded auxiliary grant, a pool beside
  // fixed fields): one export, asked first by both, so the preview never names a job those refuse anyway.
  assert.match(index, /^import \{[^}\n]*\bpickupModelPrecheck\b[^}\n]*\} from "\.\/model-roles\.mjs";$/m);
  assert.equal(index.split("pickupModelPrecheck(job.data)").length, 2);
  assert.ok(index.indexOf("pickupModelPrecheck(job.data)") < index.indexOf("deps.checkModelSelectionPolicy(job.data"), "first, in the worker's order");
  assert.doesNotMatch(index, /\bauxiliaryModelsProblem\(/, "and no copy of its own beside it");
  assert.equal(plans.split("pickupModelPrecheck(data)").length, 2);
  assert.ok(plans.indexOf("pickupModelPrecheck(data)") < plans.indexOf("await under(data, current)"), "asked before the role step's first answer");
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
