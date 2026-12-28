// Issue #1683: a person's change of the shared pools, and of which automations draw from them, as one previewed write.
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { createModelPoolActions } from "../src/model-pool-plans.mjs";
import { modelPoolDigest, triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const operator = { surface: "console", role: "operator" };
const STRONG = { candidates: ["anthropic/a", "openai/b"], weights: { "anthropic/a": 3 } };
const LIGHT = { candidates: ["openai/b", "openai/c"] };
const named = (pool) => ({ strategy: "random", pool });
const entry = (label, run) => ({ name: `Fix ${label}`, on: { type: "label", any: [label] }, run: { kind: "github", flow: "fix", ...run } });
const doc = () => ({
  version: 27,
  modelPools: { default: { strong: structuredClone(STRONG), light: structuredClone(LIGHT) }, ops: { light: { candidates: ["openai/c"] } } },
  triggers: [
    entry("api", { modelSelection: named("strong"), secrets: { TOKEN: "op://vault/hidden" } }),
    entry("web", { modelSelection: named("strong"), maxCostUsd: "2.00", review: { flow: "review", maxCostUsd: "0.30", pool: "light" } }),
    entry("own", { modelSelection: { strategy: "random", ...structuredClone(LIGHT) }, models: [...LIGHT.candidates] }),
    entry("one", { provider: "openai", model: "c" }),
  ],
});
const known = (refs) => { const strange = refs.find((ref) => ref.id === "nobody"); return strange ? { unknown: strange } : { ok: true }; };
const PROJECTS = [{ id: "ops", name: "Ops", members: ["github:acme/ops"] }, { id: "shop", name: "Shop", members: ["github:acme/shop"] }];
function fixture({ document = doc(), plans = new Set(["anthropic", "openai"]), jobs = [], states = {}, incomplete = false, env = { PI_PROVIDER: "openai", PI_MODEL: "c" } } = {}) {
  const dir = tempDir("model-pools-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify(document, null, 2)}\n`);
  nodeFs.writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: PROJECTS }));
  const read = () => JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8"));
  const readLine = async (judge) => {
    const rows = [];
    for (const job of jobs) { const said = await judge(job.data, { hosts: [], whole: true }, job); if (said?.unknown) incomplete = true; if (said?.refused) rows.push({ jobId: job.id, reason: said.refused, why: said.why }); }
    return { rows, incomplete };
  };
  const service = createModelPoolActions({ paths, env, now: () => NOW, checkModelsKnown: known, readLine, redis: () => ({ get: async (key) => states[key] ?? null }), planProviders: async () => plans });
  return { paths, service, read, env, text: () => nodeFs.readFileSync(paths.triggersPath, "utf8"), write: (next) => nodeFs.writeFileSync(paths.triggersPath, JSON.stringify(next)) };
}
const change = (over = {}) => ({ op: "change", scope: "default", name: "strong", candidates: STRONG.candidates, weights: { "anthropic/a": 6, "openai/b": 2 }, expected: modelPoolDigest(STRONG), ...over });
const at = (f, index) => ({ index, pageDigest: triggerEntryDigest(f.read().triggers[index]) });
async function preview(f, body) { const out = await f.service.preview(body, operator); assert.ok(out.plan, JSON.stringify(out)); return out; }
async function confirm(f, body) { const out = await preview(f, body); assert.deepEqual(await f.service.apply(out, operator), { ok: true }); assert.doesNotThrow(() => parseTriggersDocument(f.text())); return out; }
const refused = async (f, body, words, status = 409) => { const out = await f.service.preview(body, operator); assert.match(out.refusal ?? "", words, JSON.stringify(out)); assert.equal(out.status, status); return out; };

test("one change reaches every automation of the pool, names them, writes that pool alone, and Undo puts it back", async () => {
  const f = fixture(), before = f.text();
  const out = await preview(f, change());
  assert.equal(f.text(), before, "a preview writes nothing");
  assert.deepEqual(out.plan.affected, [0, 1]);
  assert.match(out.summary.join(" "), /Changes the pool strong\. 2 automations and reviews draw by it from their next run: .*api.* and .*web/);
  assert.doesNotMatch(out.beforeText + out.afterText, /hidden|secrets/, "the diff holds the pools and no secret");
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const after = f.read();
  assert.deepEqual(after.modelPools.default.strong, { candidates: STRONG.candidates, weights: { "anthropic/a": 6, "openai/b": 2 } });
  assert.deepEqual(after.triggers, doc().triggers);
  assert.deepEqual([after.modelPools.default.light, after.modelPools.ops], [doc().modelPools.default.light, doc().modelPools.ops]);
  await confirm(f, out.inverseBody);
  assert.deepEqual([f.read().modelPools, f.read().triggers], [doc().modelPools, doc().triggers]);
});

test("only a person at the console reaches it", async () => {
  const f = fixture();
  for (const ctx of [undefined, {}, { surface: "tool", role: "operator" }, { surface: "console", role: "viewer" }, { surface: "console", role: "agent" }]) {
    assert.equal((await f.service.preview(change(), ctx)).status, 403);
    assert.ok((await f.service.apply(await preview(f, change()), ctx)).invalid);
  }
  assert.deepEqual(f.read().modelPools, doc().modelPools);
});

test("what changed in between is refused, never written over", async () => {
  const f = fixture();
  const out = await preview(f, change());
  const moved = f.read(); moved.modelPools.default.light.candidates.push("anthropic/a"); f.write(moved);
  assert.match((await f.service.apply(out, operator)).invalid, /changed after the preview/);
  await refused(f, change({ expected: modelPoolDigest(LIGHT) }), /strong changed since the page drew it/);
  // An Undo of a pool that somebody changed since is refused as well.
  const g = fixture(), done = await confirm(g, change());
  await confirm(g, change({ weights: undefined, expected: modelPoolDigest(g.read().modelPools.default.strong) }));
  await refused(g, done.inverseBody, /changed after the edit being undone/);
});

test("a pool that starts to mix a plan with a key asks for each missing limit, and saves it in the same write", async () => {
  const mixed = { candidates: [...STRONG.candidates, "openrouter/d"], weights: undefined };
  const f = fixture(), before = f.text();
  const asked = await refused(f, change(mixed), /api.* needs a limit first/);
  assert.deepEqual(asked.needLimits.map(({ index, part }) => [index, part]), [[0, "work"]], "the other one has its own");
  assert.equal(f.text(), before);
  for (const bad of ["", "-1", "two", 3]) assert.equal((await f.service.preview(change({ ...mixed, limits: { "0:work": bad } }), operator)).status, 400, String(bad));
  await refused(f, change({ ...mixed, limits: { "0:work": "1.50", "1:work": "9.00" } }), /has one/);
  const out = await confirm(f, change({ ...mixed, limits: { "0:work": "1.50" } }));
  assert.deepEqual([f.read().modelPools.default.strong.candidates.length, f.read().triggers[0].run.maxCostUsd, f.read().triggers[1].run.maxCostUsd], [3, "1.50", "2.00"]);
  assert.match(out.summary.join(" "), /at most \$1\.50 a run/);
  await confirm(f, out.inverseBody);
  assert.equal(f.read().triggers[0].run.maxCostUsd, undefined, "Undo takes the limit off again");
  const g = fixture();
  await confirm(g, change({ ...mixed, limits: { "0:work": "none" } }));
  assert.equal(g.read().triggers[0].run.maxCostUsd, "none");
  // Which providers are on a plan is not known: a second provider beside one that can be is asked about.
  await refused(fixture({ plans: null }), change(), /needs a limit first/);
  await preview(fixture({ plans: new Set() }), change(mixed));
});

test("a version for one project changes that project alone, and taking it away gives the common one back", async () => {
  const f = fixture();
  const out = await preview(f, { op: "new", scope: "ops", name: "strong", candidates: ["openai/c"] });
  assert.match(out.summary[0], /strong of ops/);
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(f.read().modelPools.default.strong, STRONG);
  await refused(f, { op: "new", scope: "ops", name: "strong", candidates: ["openai/c"] }, /already/);
  await refused(f, { op: "new", scope: "nowhere", name: "strong", candidates: ["openai/c"] }, /no project nowhere/);
  await confirm(f, { op: "delete", scope: "ops", name: "strong", expected: modelPoolDigest({ candidates: ["openai/c"] }) });
  assert.equal(f.read().modelPools.ops.strong, undefined);
});

test("a pool in use can't be deleted: its automations move to another pool, or each gets its own copy", async () => {
  const gone = { op: "delete", scope: "default", name: "strong", expected: modelPoolDigest(STRONG) };
  const f = fixture();
  await refused(f, gone, /can't be deleted yet: .*api.* and .*web.* draw from it/);
  await confirm(f, { ...gone, to: "light" });
  assert.deepEqual([f.read().modelPools.default.strong, f.read().triggers[0].run.modelSelection, f.read().triggers[1].run.modelSelection], [undefined, named("light"), named("light")]);
  const g = fixture(), copied = await confirm(g, { ...gone, ownCopies: true });
  assert.deepEqual(g.read().triggers[0].run.modelSelection, { strategy: "random", ...STRONG });
  assert.deepEqual(g.read().triggers[0].run.models, STRONG.candidates);
  assert.match(copied.summary.join(" "), /have pools of their own from now on/);
  await confirm(g, copied.inverseBody);
  assert.deepEqual([g.read().modelPools, g.read().triggers], [doc().modelPools, doc().triggers]);
  // A review can have no pool of its own.
  await refused(fixture(), { op: "delete", scope: "default", name: "light", ownCopies: true, expected: modelPoolDigest(LIGHT) }, /can't have a copy of its own: a review/);
  await refused(fixture(), { ...gone, to: "light", ownCopies: true }, /not both/, 400);
  // Nothing draws from it: it just goes, and the last one takes the block with it.
  const h = fixture({ document: { version: 27, modelPools: { default: { strong: STRONG } }, triggers: [entry("one", { provider: "openai", model: "c" })] } });
  await confirm(h, gone);
  assert.equal(Object.hasOwn(h.read(), "modelPools"), false);
});

test("an automation picks a pool, shares its own, or gets its own copy, and its review picks one too", async () => {
  const f = fixture();
  await confirm(f, { op: "use", name: "light", part: "work", ...at(f, 3) });
  assert.deepEqual(f.read().triggers[3].run, { kind: "github", flow: "fix", modelSelection: named("light") });
  await confirm(f, { op: "share", scope: "default", name: "heavy", ...at(f, 2) });
  assert.deepEqual([f.read().modelPools.default.heavy, f.read().triggers[2].run], [LIGHT, { kind: "github", flow: "fix", modelSelection: named("heavy") }]);
  await confirm(f, { op: "own", ...at(f, 0), candidates: ["openai/b"] });
  assert.deepEqual([f.read().triggers[0].run.modelSelection, f.read().triggers[0].run.models], [{ strategy: "random", candidates: ["openai/b"] }, ["openai/b"]]);
  assert.deepEqual(f.read().modelPools.default.strong, STRONG, "the shared one stays as it is");
  await confirm(f, { op: "use", name: "strong", part: "review", ...at(f, 1) });
  assert.equal(f.read().triggers[1].run.review.pool, "strong");
  await confirm(f, { op: "use", name: null, part: "review", ...at(f, 1) });
  assert.equal(f.read().triggers[1].run.review.pool, undefined);
  await refused(f, { op: "use", name: "strong", part: "review", ...at(f, 0) }, /has no review/);
  await refused(f, { op: "use", name: "gone", part: "work", ...at(f, 0) }, /no pool gone/);
  await refused(f, { op: "use", name: "strong", part: "work", index: 0, pageDigest: "x" }, /changed since the page drew it/);
  await refused(f, { op: "own", ...at(f, 2), candidates: undefined, pageDigest: triggerEntryDigest(f.read().triggers[0]) }, /changed since/);
  // Light has a version of ops, and a label automation runs everywhere: one copy can't be both.
  await refused(f, { op: "own", ...at(f, 3) }, /more than one version/);
});

test("the jobs in line are asked as the worker asks them: how many use the new pool, and which stop", async () => {
  const run = (extra = {}) => ({ kind: "github", repo: "acme/web", flow: "fix", modelSelection: named("strong"), trigger: { source: "acme/web#1", matched: { index: 0, type: "label" } }, modelSelectionGeneration: "11111111-1111-4111-8111-111111111111", ...extra });
  const job = (id, data) => ({ id, queueName: "pi-jobs", timestamp: NOW, data });
  const { armModelSelection, commitModelSelection, identityForModelSelection, modelSelectionKey } = await import("@edgehero/pi-dispatch/model-selection-state");
  const jobs = [job("new", run()), job("other", run({ modelSelection: named("light") })), job("fixed", { kind: "github", repo: "acme/web", flow: "fix", provider: "openai", model: "c" })];
  const f = fixture({ jobs });
  const out = await preview(f, change());
  assert.match(out.summary.join(" "), /1 job in line uses the new pool\./);
  assert.doesNotMatch(out.summary.join(" "), /stops|could be read/);
  // A job with no limit stops where the pool starts to mix, also when its automation gets one now.
  const mixes = await preview(fixture({ jobs }), change({ candidates: [...STRONG.candidates, "openrouter/d"], weights: undefined, limits: { "0:work": "1" } }));
  assert.match(mixes.summary.join(" "), /1 job in line stops, and nothing is spent on it: new as auth-route-unbounded/);
  // Its own copy: the job in line still says the shared name, and the worker refuses it.
  const own = await preview(f, { op: "own", ...at(f, 0) });
  assert.match(own.summary.join(" "), /new as model-selection-policy-changed/);
  assert.match((await preview(fixture({ jobs, states: { [modelSelectionKey(identityForModelSelection(jobs[0]))]: "{ not a choice" } }), change())).summary.join(" "), /Not every job in line could be read/);
  // A retry: a run was on openai/b already. It keeps it while the pool does, and stops where the pool leaves it out.
  const states = {}, redis = { eval: async (_lua, _n, key, was, next) => { if ((states[key] ?? "") !== was) return 0; states[key] = next; return 1; } }, id = identityForModelSelection(jobs[0]);
  const drawn = await commitModelSelection(redis, id, { ref: "openai/b", candidates: STRONG.candidates, pool: "strong", weights: STRONG.weights, billing: "subscription", binding: "a".repeat(64), now: () => NOW });
  assert.equal(drawn.ok, true);
  const without = change({ candidates: ["anthropic/a", "openai/c"], weights: undefined });
  assert.match((await preview(fixture({ jobs, states }), without)).summary.join(" "), /1 job in line uses the new pool\./, "it drew and never started, so it draws again");
  assert.equal((await armModelSelection(redis, id, drawn.state, { attempt: 1 })).ok, true);
  assert.match((await preview(fixture({ jobs, states }), without)).summary.join(" "), /1 job in line stops, .*new as model-selection-policy-changed \(it ran on a model that leaves the pool\)/);
  assert.doesNotMatch((await preview(fixture({ jobs, states }), change())).summary.join(" "), /in line/);
});

test("what would not load or would start nothing is refused, by name", async () => {
  await refused(fixture(), change({ candidates: ["openai/nobody"], weights: undefined }), /unknown to the pinned catalog/);
  await refused(fixture(), change({ candidates: [], weights: undefined }), /This pool/, 400);
  await refused(fixture(), change({ surprise: 1 }), /does not take: surprise/, 400);
  await refused(fixture(), { op: "new", scope: "default", name: "Heavy", candidates: ["openai/c"] }, /lowercase/, 400);
  // The common one goes while only ops has its own: everywhere else would ask for nothing.
  const only = fixture({ document: { version: 27, modelPools: { default: { light: LIGHT }, ops: { light: { candidates: ["openai/c"] } } }, triggers: [entry("a", { modelSelection: named("light") })] } });
  await refused(only, { op: "delete", scope: "default", name: "light", expected: modelPoolDigest(LIGHT) }, /can't be deleted yet/);
  assert.deepEqual(await fixture().service.preview(change({ weights: STRONG.weights }), operator), { unchanged: "The pool is like this already." });
});
