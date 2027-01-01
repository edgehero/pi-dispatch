import assert from "node:assert/strict";
import { normalizeClaudeQuota } from "@edgehero/pi-dispatch/subscription-quota";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { OPUS, POOL_A, POOL_B, comparisonWorld } from "./helpers/comparison-fixture.mjs";
import { collectModelPolicies, modelsViewOf, readModelsView, modelsForAgent, readModelsHistory, canaryComparisonLines, MODELS_LIMITS } from "../src/models-view.mjs";
import { canRun, modelsCooldowns, modelsPools } from "../src/console/panels/models.mjs";
import { modelsEditPools } from "../src/console/panels/models-edit.mjs";
import { dayKey } from "@edgehero/pi-dispatch/budget";
import { modelDollarKeyPrefix } from "@edgehero/pi-dispatch/scoped-limits";

const NOW = Date.UTC(2026, 9, 31, 12);
const deployment = { provider: "p", model: "main", maxCostUsd: "2" };
const status = ref => ({ known: ref !== "p/missing", priced: !["p/unpriced", "p/missing", "radius/model"].includes(ref), reason: ref === "p/unpriced" ? "model-unpriced" : null, api: ref.startsWith("radius/") ? "pi-messages" : "openai-completions" });
const entry = (run = {}) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", model: "role:editor", ...run } });
const snapshot = { waiting: { rows: [] }, doctor: { hosts: [] }, settings: { overlay: {} } };
function view(options = {}) { return modelsViewOf({ now: NOW, deployment, status, snapshot, ...options }); }
const original = (jobId = "original", overrides = {}) => ({ jobId, modelRole: "editor", flow: "fix", provider: "p", model: "main", outcome: "completed", endedAt: new Date(NOW - 60000).toISOString(), turns: 2, tokens: { total: 100, cost: .2, metered: true }, ...overrides });
const candidate = (jobId = "canary", sourceJobId = "original", overrides = {}) => ({ jobId, flow: "fix", provider: "p", model: "candidate", outcome: "completed", endedAt: new Date(NOW - 30000).toISOString(), turns: 4, tokens: { total: 200, cost: .1, metered: true }, canary: { sourceJobId, role: "editor", candidate: "p/candidate" }, ...overrides });

test("role associations expand every reachable scope, preserve fallback order and separate trigger-owned lists", () => {
  const modelRoles = { default: { editor: "p/main" }, web: { editor: { model: "p/web", fallbackModels: ["p/unpriced", "p/backup"] } } };
  const projects = [{ id: "web", members: ["github:acme/web"] }, { id: "other", members: ["gitlab:acme/other"] }];
  const got = view({ entries: [entry(), entry({ kind: "gitlab", fallbackModels: ["p/own"] })], modelRoles, projects });
  assert.deepEqual(got.roles.map(row => [row.scope, row.triggers.map(trigger => [trigger.index, trigger.project])]), [["default", [[0, null], [1, null], [1, "other"]]], ["web", [[0, "web"]]]]);
  assert.deepEqual(got.roles[1].fallbackModels.map(row => [row.ref, row.skipped]), [["p/unpriced", true], ["p/backup", false]]);
  assert.equal(got.roles[0].fallbackGroups.find(group => group.fallbackModels[0] === "p/own").triggers[0].index, 1);
  assert.deepEqual(got.scopes, ["default", "web", "other"]);
});

test("literal triggers share expanded-role overflow validation and role clashes are actionable scoped banners", () => {
  const roles = Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`r${n}`, `p/m${n}`]));
  const facts = collectModelPolicies({ entries: [entry({ model: "literal" })], modelRoles: { default: roles }, deployment });
  assert.equal(facts.runs.length, 0);
  assert.equal(facts.checks[0].sourceIndex, 0);
  assert.equal(facts.checks[0].reason, "model-roles-invalid");
  const missing = view({ entries: [entry()] });
  assert.equal(missing.banners[0].reason, "model-role-unknown");
  assert.equal(modelsForAgent(missing).banners[0].reason, "model-role-unknown");
  const conflict = view({ entries: [entry({ provider: "other" })], modelRoles: { default: { editor: "p/main" } } });
  assert.equal(conflict.banners[0].reason, "model-role-provider-conflict");
  assert.equal(modelsForAgent(conflict).banners[0].reason, "model-role-provider-conflict");
  const fallbacks = view({ entries: [entry({ fallbackModels: ["p/own"] })], modelRoles: { default: { editor: { model: "p/main", fallbackModels: ["p/backup"] } } } });
  assert.equal(fallbacks.banners[0].reason, "model-roles-invalid");
  assert.equal(modelsForAgent(fallbacks).banners[0].reason, "model-roles-invalid");
});

test("refused triggers retain their physical literal, allowed and fallback models without treating role aliases as physical", () => {
  const missing = view({ entries: [entry({ model: "role:missing", models: ["p/backup"], fallbackModels: ["p/backup"] })] });
  assert.deepEqual(missing.models.map(row => [row.ref, row.state]), [["p/backup", "policy-refused"]]);
  assert.equal(missing.banners[0].reason, "model-role-unknown");
  assert.equal(modelsForAgent(missing).models[0].state, "policy-refused");
  const roles = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [`r${index}`, `p/m${index}`]));
  const overflow = view({ entries: [entry({ model: "literal" })], modelRoles: { default: roles } });
  assert.equal(overflow.models.find(row => row.ref === "p/literal").state, "policy-refused");
  assert.equal(overflow.models.length, 17);
  assert.equal(overflow.models.some(row => row.ref.includes("role:")), false);
  const inherited = view({ entries: [entry({ model: "main" })], envList: ["p/main", "p/backup"] });
  assert.deepEqual(new Set(inherited.models.map(row => row.ref)), new Set(["p/main", "p/backup"]));
  const radius = view({ entries: [entry({ model: "role:missing", models: ["radius/model"], fallbackModels: ["radius/model"] })] });
  assert.deepEqual(radius.banners.map(row => row.kind), ["radius-cost-cap", "role-conflict"]);
});

test("a cooldown on a login counts where that login pays for work that chose none, and is listed by its id everywhere (#1605)", () => {
  const roles = { default: { editor: { model: "p/main", fallbackModels: ["p/backup"] } } };
  const cools = (...logins) => logins.map((login) => ({ ref: "p/main", kind: "rate-limited", until: NOW + 1, ...(login && { login }) }));
  const auth = (...ids) => ({ state: "ready", connections: ids.map((id) => ({ id, provider: "p", active: true })).concat({ id: "spare", provider: "p", active: false }) });
  const next = (subscriptionAuth, ...logins) => { const got = view({ modelRoles: roles, cooldowns: cools(...logins), subscriptionAuth }); return [got.roles[0].next.model ?? got.roles[0].next.kind, got.cooldowns.map((row) => row.login ?? null)]; };
  assert.deepEqual(next(auth("main"), "main"), ["p/backup", ["main"]]);
  assert.deepEqual(next(auth("main"), "spare", null), ["p/main", ["spare", null]], "neither another login's nor an API key's");
  assert.deepEqual(next(auth(), null), ["p/backup", [null]]);
  assert.deepEqual(next(auth(), "spare"), ["p/main", ["spare"]]);
  assert.deepEqual(next({ state: "unavailable", connections: [] }, "spare"), ["p/backup", ["spare"]], "a status nobody read leaves each standing");
  const agent = modelsForAgent(view({ modelRoles: roles, cooldowns: cools("spare", "not an id"), subscriptionAuth: auth("main") }));
  assert.deepEqual(agent.cooldowns.map((row) => row.login ?? null), ["spare", null]);
  assert.match(String(modelsCooldowns({ data: { models: view({ modelRoles: roles, cooldowns: cools("spare"), subscriptionAuth: auth("main") }) } })), /spare/);
});

test("cooldowns expire under the caller clock, only failover skips them, and unknown routing stays unknown", () => {
  const roles = { default: { editor: { model: "p/main", fallbackModels: ["p/unpriced", "p/backup"] }, solo: "p/main" } };
  const cooling = [{ ref: "p/main", kind: "rate-limited", until: NOW + 1 }, { ref: "p/backup", kind: "overloaded", until: NOW }];
  const got = view({ modelRoles: roles, cooldowns: cooling });
  assert.equal(got.cooldowns.length, 1);
  assert.deepEqual(got.roles[0].next, { kind: "candidate", model: "p/backup", reason: "pickup-checks-remain" });
  assert.deepEqual(got.roles[1].next, { kind: "direct", model: "p/main", reason: null });
  assert.equal(view({ modelRoles: roles, cooldowns: null }).roles[0].next.kind, "unknown");
  assert.equal(view({ modelRoles: roles, cooldowns: [...cooling, { ref: "p/backup", kind: "overloaded", until: NOW + 1 }] }).roles[0].next.kind, "waiting");
});

test("Radius warnings use doctor's exact diagnosis for capped roles for the same locally unboundable API regardless of listed zero rates", () => {
  for (const maxCostUsd of ["0.01", "2"]) {
    const got = view({ deployment: { ...deployment, maxCostUsd }, modelRoles: { default: { editor: "radius/model" } } });
    assert.equal(got.banners[0].kind, "radius-cost-cap");
    assert.match(got.banners[0].label, /no verified local cost bound.*unboundable/);
    assert.match(got.banners[0].fix, /raising the cap.*cannot bound Radius/);
  }
  assert.equal(view({ deployment: { ...deployment, maxCostUsd: null }, modelRoles: { default: { editor: "radius/model" } } }).banners.length, 0);
});

test("model windows match refs case-insensitively while unknown counters never become zero", () => {
  const got = view({ entries: [entry({ model: "main" })], windows: [{ ledger: "model", name: "P/MAIN", window: "day", capMicros: 10, counterMicros: 10 }, { ledger: "model", name: "p/main", window: "week", capMicros: 20, counterMicros: null }] });
  assert.equal(got.models[0].state, "unknown", "an unread window prevents a claim that every admission observation is available");
  assert.deepEqual(got.models[0].windows.map(row => [row.spentMicros, row.unavailable]), [[10, false], [null, true]]);
  assert.equal(view({ entries: [entry({ model: "main" })], windows: [{ ledger: "model", name: "p/main", window: "day", capMicros: 10, counterMicros: 10 }] }).models[0].state, "window-full");
});

test("retained canary comparisons deduplicate mirrored IDs, name unknown metrics and bind exact numbers", () => {
  const records = [candidate("canary-zero", "original", { tokens: { cost: 0, total: 0, metered: true }, turns: 0 }), candidate("canary-missing", "gone", { outcome: "error", tokens: null, turns: null }), original(), original("original", { tokens: { cost: 999, total: 999, metered: true } })];
  const got = view({ records, modelRoles: { default: { editor: "p/main" } } });
  const c = got.canaries[0];
  assert.equal(c.count, 2);
  assert.deepEqual(c.candidateStats, { runs: 2, completed: 1, costPerRun: 0, averageTurns: 0, averageTokens: 0, knownCosts: 1, knownTurns: 1, knownTokens: 1 });
  assert.equal(c.sourceStats.runs, 1);
  assert.equal(c.sourceStats.costPerRun, .2);
  assert.equal(c.partial, true);
  assert.equal(c.rows.find(row => row.sourceJobId === "gone").source, null);
  assert.match(canaryComparisonLines(c).join(" "), /Candidate: 1\/2 completed.*\$0.000000 \(1 metered\)/);
  const changed = view({ records: [candidate("canary-zero", "original", { tokens: { cost: .01, total: 0, metered: true }, turns: 0 }), ...records.slice(1)] }).canaries[0];
  assert.notEqual(changed.digest, c.digest);
  assert.equal(changed.id, c.id);
});

test("a replay a full limit refused was never tried: it is no run the candidate did not complete (#1650)", () => {
  const refused = ["scope-cap", "project-cap", "dollar-cap", "over-budget", "soft-hold", "daily-token-cap"].map((reason, i) => candidate(`refused-${i}`, "original", { outcome: "policy", reason, tokens: null, turns: null }));
  const c = view({ records: [candidate(), ...refused, original()] }).canaries[0];
  assert.deepEqual([c.count, c.candidateStats.runs, c.candidateStats.completed, c.partial], [1, 1, 1, false]);
  assert.equal(view({ records: [...refused, original()] }).canaries.length, 0);
  // One its own cap ended did run, and stays.
  assert.equal(view({ records: [candidate(), candidate("capped", "original", { outcome: "policy", reason: "cost-cap" }), original()] }).canaries[0].candidateStats.runs, 2);
});

test("canary exact-cost means exclude every incomplete meter and keep known-zero distinct from legacy-zero", () => {
  const floors = ["costUnreported", "unresolved", "unpriced", "unmeteredChildren", "longContext", "costUnjudged", "costUnanswered"];
  const records = floors.map((flag, index) => candidate(`floor-${index}`, "original", { tokens: { total: 200, cost: .9, metered: true, [flag]: 1 } }));
  records.push(candidate("fallback-meter", "original", { tokens: { total: 200, cost: .9, metered: false } }));
  records.push(candidate("legacy-zero", "original", { tokens: { total: 200, cost: 0 } }));
  records.push(candidate("legacy-positive", "original", { tokens: { total: 200, cost: .9 } }));
  records.push(candidate("missing-guard-evidence", "original", { tokens: { total: 200, cost: .9, metered: true, costCapMicros: 1000000 } }));
  records.push(candidate("missing-cost", "original", { tokens: { total: 200, metered: true } }));
  records.push(candidate("known-zero", "original", { tokens: { total: 0, cost: 0, metered: true } }));
  const sample = view({ records: [...records, original()] }).canaries[0];
  assert.equal(sample.count, floors.length + 6);
  assert.equal(sample.candidateStats.knownCosts, 1);
  assert.equal(sample.candidateStats.costPerRun, 0);
  for (const row of sample.rows) assert.equal(row.candidate.cost, row.jobId === "known-zero" ? 0 : null, row.jobId);
  assert.equal(sample.partial, true);
  assert.match(canaryComparisonLines(sample).join(" "), /\$0.000000 \(1 metered\)/);
  const withoutExact = view({ records: [...records.filter(record => record.jobId !== "known-zero"), original()] }).canaries[0];
  assert.equal(withoutExact.candidateStats.knownCosts, 0);
  assert.equal(withoutExact.candidateStats.costPerRun, null);
  assert.match(canaryComparisonLines(withoutExact).join(" "), /cost per metered run unknown \(0 metered\)/);
  const sourceFloor = view({ records: [candidate(), original("original", { tokens: { total: 100, cost: .2, metered: true, costUnreported: 1 } })] }).canaries[0];
  assert.equal(sourceFloor.sourceStats.knownCosts, 0);
  assert.equal(sourceFloor.rows[0].source.cost, null);
  assert.equal(sourceFloor.partial, true);
});

test("canary grouping distinguishes flow and source metadata mismatches stay unavailable", () => {
  const got = view({ records: [candidate(), candidate("other-flow", "wrong", { flow: "review" }), original(), original("wrong")] });
  assert.equal(got.canaries.length, 2);
  assert.equal(got.canaries.find(c => c.flow === "review").sourceStats.runs, 0);
  const expired = view({ records: [candidate("old", "original", { endedAt: new Date(NOW - 31 * 86400000).toISOString() }), original()] });
  assert.equal(expired.canaries.length, 0);
});

test("dedicated history pages beyond overview rows and hydrates only named missing sources using authoritative reader", async () => {
  const calls = [];
  const ordinary = Array.from({ length: 100 }, (_, n) => original(`ordinary-${n}`));
  const got = await readModelsHistory({ now: NOW, seed: ordinary.slice(0, 20), fleet: {
    runsPage: async params => { calls.push(params); return params.before === null ? { runs: ordinary, next: NOW - 60000, mirror: "ok" } : { runs: [candidate("old-canary", "missing-source", { endedAt: new Date(NOW - 90000).toISOString() })], next: null, mirror: "ok" }; },
    runById: async id => { calls.push(id); return { record: original(id, { endedAt: new Date(NOW - 120000).toISOString() }), source: "local" }; },
  } });
  assert.equal(got.records.length, 101);
  assert.deepEqual(calls.at(-1), "missing-source");
  const combined = view({ records: got.records, sourceRecords: got.sourceRecords });
  assert.equal(combined.canaries[0].sourceStats.runs, 1);
  assert.equal(got.sourcesUnknown, false);
});

test("history bounds page count and hydration and catches a non-progressing cursor", async () => {
  let pages = 0, sources = 0;
  const fleet = { runsPage: async ({ before }) => { pages++; return { runs: Array.from({ length: 100 }, (_, n) => candidate(`c-${pages}-${n}`, `o-${pages}-${n}`)), next: (before ?? NOW) - 1, mirror: "ok" }; }, runById: async id => { sources++; return { record: original(id) }; } };
  const got = await readModelsHistory({ now: NOW, fleet });
  assert.equal(pages, 10); assert.equal(got.records.length, 1000); assert.equal(sources, MODELS_LIMITS.canarySources); assert.equal(got.truncated, true); assert.equal(got.sourcesUnknown, true);
  let repeats = 0;
  const stuck = await readModelsHistory({ now: NOW, fleet: { runsPage: async () => { repeats++; return { runs: [], next: NOW - 1, mirror: "ok" }; } } });
  assert.equal(repeats, 2); assert.equal(stuck.partial, true);
});

function files(doc, limits = null) {
  const dir = tempDir("models-view-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), scopedLimitsPath: join(dir, "limits.json") };
  fs.writeFileSync(paths.triggersPath, JSON.stringify(doc)); fs.writeFileSync(paths.settingsFile, "{}");
  if (limits) fs.writeFileSync(paths.scopedLimitsPath, JSON.stringify(limits));
  return paths;
}

test("reader touches only configured failover cooldown keys; a simple role performs no cooldown read", async () => {
  const doc = { triggers: [entry()], modelRoles: { default: { editor: { model: "p/main", fallbackModels: ["p/backup"] }, solo: "p/solo" } } };
  const paths = files(doc), asked = [];
  const got = await readModelsView({ paths, now: () => NOW, snapshot, reads: { status, records: () => [], cooldowns: async refs => { asked.push(...refs); return []; } } });
  assert.deepEqual(asked, ["p/main", "p/backup"]);
  assert.equal(got.roles.length, 2);
  assert.doesNotMatch(JSON.stringify(got), /triggers\.json|settings\.json/);
  const direct = files({ triggers: [entry()], modelRoles: { default: { editor: "p/main" } } });
  await readModelsView({ paths: direct, now: NOW, snapshot, reads: { status, records: () => [], cooldowns: () => assert.fail("non-failover job must not read a cooldown") } });
});

test("reader marks an incomplete MGET and a malformed overlay unknown, with no builtin routing fallback", async () => {
  const paths = files({ triggers: [entry({ model: "main" })] }, { version: 2, limits: [{ scope: "model:p/main", dayUsd: "1" }] });
  const got = await readModelsView({ paths, env: { PI_PROVIDER: "p", PI_MODEL: "main" }, now: NOW, snapshot, reads: { status, records: () => [], counters: async keys => { assert.deepEqual(keys, [dayKey(new Date(NOW), modelDollarKeyPrefix("p/main"))]); return []; } } });
  assert.equal(got.models[0].windows[0].spentMicros, null);
  assert.equal(got.models[0].windows[0].unavailable, true);
  assert.equal(got.models[0].state, "unknown");
  const unknown = await readModelsView({ paths, env: { PI_PROVIDER: "p", PI_MODEL: "main" }, now: NOW, snapshot, reads: { records: () => [], counters: async () => [null], overlay: async () => { throw new Error("secret catalog payload"); } } });
  assert.equal(unknown.models[0].known, null);
  assert.equal(unknown.models[0].priced, null);
  assert.equal(unknown.models[0].state, "unknown");
  assert.equal(modelsForAgent(unknown).models[0].reason, "catalog-unavailable");
  assert.doesNotMatch(JSON.stringify(unknown), /secret catalog payload/);
});

test("real model dollar rows retain their scope and spent counter through reader and agent projection", async () => {
  const paths = files({ triggers: [entry({ model: "main" })] }, { version: 2, limits: [{ scope: "model:p/main", dayUsd: "1" }] });
  const got = await readModelsView({ paths, env: { PI_PROVIDER: "p", PI_MODEL: "main" }, now: NOW, snapshot, reads: {
    status, records: () => [], counters: async keys => { assert.deepEqual(keys, [dayKey(new Date(NOW), modelDollarKeyPrefix("p/main"))]); return ["123456"]; },
  } });
  const expected = { scope: "model:p/main", window: "day", capMicros: 1000000, spentMicros: 123456, unavailable: false };
  assert.deepEqual(got.models[0].windows, [expected]);
  assert.deepEqual(modelsForAgent(got).models[0].windows, [expected]);
  assert.equal(got.models[0].state, "available");
});

test("invalid snapshot settings and unknown policy never claim ready routing or availability", async () => {
  const paths = files({ triggers: [entry()], modelRoles: { default: { editor: "p/main" } } });
  const got = await readModelsView({ paths, now: NOW, snapshot: { ...snapshot, settings: { invalid: "PRIVATE_SETTINGS_DIAGNOSTIC" } }, reads: { status, records: () => [] } });
  assert.equal(got.state, "unreadable");
  assert.ok(got.banners.some(banner => banner.kind === "configuration-unavailable"));
  assert.deepEqual(got.roles[0].next, { kind: "unknown", model: null, reason: "model-policy-unavailable" });
  assert.equal(got.models[0].state, "unknown");
  assert.doesNotMatch(JSON.stringify(got), /PRIVATE_SETTINGS_DIAGNOSTIC/);
  assert.deepEqual(modelsForAgent(got).roles[0].next, got.roles[0].next);
  const unknownOverlay = view({ modelRoles: { default: { editor: "p/main" } }, overlayUnknown: true });
  assert.equal(unknownOverlay.roles[0].next.kind, "unknown", "even a job without failover needs readable model policy");
  const unknownCooldown = view({ modelRoles: { default: { editor: "p/main" } }, cooldowns: null });
  assert.equal(unknownCooldown.models[0].state, "unknown");
  assert.deepEqual(unknownCooldown.roles[0].next, { kind: "direct", model: "p/main", reason: null }, "a job without fallbacks never consults cooldowns");
});

test("model projection preserves structured parity and omits doctor prose, commands, paths and injected extras", () => {
  const got = view({ records: [candidate(), original()], modelRoles: { default: { editor: "p/main" } }, snapshot: { ...snapshot, doctor: { hosts: [{ name: "host", checks: [{ id: "models.1", level: "ok", label: "private model instruction", proposal: { kind: "newer-sibling", scope: "default", role: "editor", model: "p/main", candidate: "p/candidate" } }] }] } } });
  got.path = "/private/path"; got.command = "do private work"; got.canaries[0].rows[0].candidate.prompt = "private prompt";
  const projected = modelsForAgent(got), text = JSON.stringify(projected);
  assert.equal(projected.roles[0].model, got.roles[0].model);
  assert.deepEqual(projected.canaries[0].candidateStats, got.canaries[0].candidateStats);
  assert.equal(projected.proposals[0].candidate, "p/candidate");
  assert.doesNotMatch(text, /private model instruction|private\/path|do private|private prompt|whatIf|suggestedCapUsd/);
});

test("machine model reasons retain the shared failover verdicts and reject arbitrary or misplaced diagnostic text", () => {
  const overlay = { providers: { custom: { api: "openai-completions", baseUrl: "https://models.example/v1", compat: { maxTokensField: "max_tokens" }, models: [
    { id: "missing-fallback", cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, compat: { allowedFallbackModels: ["secondary"] } },
    { id: "unpriced", api: "pi-messages", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
  ] } } };
  const got = modelsViewOf({ now: NOW, overlay, deployment, snapshot, entries: [], modelRoles: { default: { unknown: "custom/unknown", missing: "custom/missing-fallback", unpriced: "custom/unpriced" } } });
  assert.deepEqual(modelsForAgent(got).models.map(row => row.reason), ["model-unknown", "model-not-allowed", "model-unpriced"]);
  const privateText = "PRIVATE_MODEL_DIAGNOSTIC";
  got.models.push({ ref: "p/main", provider: "p", state: "unknown", reason: privateText, label: privateText, windows: [] });
  got.banners = [
    { kind: "role-conflict", reason: privateText, label: privateText, fix: privateText, projectUnknown: privateText },
    { kind: "role-conflict", reason: "cost-cap" },
    { kind: "constructor", reason: "model-role-unknown" },
    { kind: "radius-cost-cap", reason: "cost-cap" },
    { kind: "configuration-unavailable", reason: "model-roles-invalid" },
    { kind: "catalog-unavailable", reason: "model-unknown" },
    { kind: "cooldowns-unavailable", reason: "model-cooldown" },
  ];
  const projected = modelsForAgent(got);
  assert.equal(projected.models.at(-1).reason, null);
  assert.deepEqual(projected.banners.map(row => [row.kind, row.reason]), [["role-conflict", null], ["role-conflict", null], ["unknown", null], ["radius-cost-cap", "cost-cap"], ["configuration-unavailable", "model-roles-invalid"], ["catalog-unavailable", "model-unknown"], ["cooldowns-unavailable", "model-cooldown"]]);
  assert.equal(projected.banners[0].projectUnknown, false);
  assert.ok(!JSON.stringify(projected).includes(privateText));
});

test("a console cannot infer a remote local folder's project from an unresolved path spelling", () => {
  const projects = [{ id: "web", members: ["/srv/web"] }, { id: "api", members: ["/srv/api"] }, { id: "forge", members: ["github:acme/forge"] }];
  const got = view({ entries: [entry({ kind: "local", folder: "/console-alias", model: "role:editor" })], modelRoles: { default: { editor: "p/main" }, web: { editor: "p/web" }, api: { editor: "p/api" } }, projects, resolveFolder: () => { throw new Error("remote folder"); } });
  assert.deepEqual(got.roles.flatMap(role => role.triggers.map(trigger => [trigger.project, trigger.projectUnknown])), [[null, true], ["api", true], ["web", true]]);
  const projected = modelsForAgent(got);
  assert.deepEqual(projected.roles.flatMap(role => role.triggers.map(trigger => [trigger.project, trigger.projectUnknown])), [[null, true], ["api", true], ["web", true]]);
  assert.ok(projected.roles.flatMap(role => role.fallbackGroups.flatMap(group => group.triggers)).every(trigger => trigger.projectUnknown === true));
  assert.match(got.coverage.notes.join(" "), /local folder could not be resolved.*possible project scopes/);
  const resolved = view({ entries: [entry({ kind: "local", folder: "/console-alias", model: "role:editor" })], modelRoles: { default: { editor: "p/main" }, web: { editor: "p/web" } }, projects, resolveFolder: () => "/srv/web" });
  assert.deepEqual(resolved.roles.flatMap(role => role.triggers.map(trigger => trigger.project)), ["web"]);
  assert.equal(modelsForAgent(resolved).roles[1].triggers[0].projectUnknown, false);
  const conflict = view({ entries: [entry({ kind: "local", folder: "/console-alias", provider: "p", model: "role:editor" })], modelRoles: { default: { editor: "p/main" }, web: { editor: "other/web" } }, projects, resolveFolder: () => { throw new Error("remote folder"); } });
  assert.deepEqual(modelsForAgent(conflict).banners.map(banner => [banner.reason, banner.project, banner.projectUnknown]), [["model-role-provider-conflict", "web", true]]);
  const trigger = got.roles[0].triggers[0];
  trigger.projectUnknown = "PRIVATE_TRUTHY_DIAGNOSTIC";
  assert.equal(modelsForAgent(got).roles[0].triggers[0].projectUnknown, false);
  assert.ok(!JSON.stringify(modelsForAgent(got)).includes("PRIVATE_TRUTHY_DIAGNOSTIC"));
});

test("random pools show observed blockers without a default primary or predicted next selection", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");
  const pool = { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] };
  const view = modelsViewOf({ now, entries: [{ run: { kind: "github", flow: "fix", modelSelection: pool } }], deployment: { provider: "fake", model: "default" }, status: () => ({ known: true, priced: true }), cooldowns: [{ ref: pool.candidates[0], kind: "quota-exhausted", until: now + 1000 }], records: [{ jobId: "random-922", endedAt: new Date(now).toISOString(), provider: "openai", model: "gpt-5", modelWhy: "random" }] });
  const strip = (pools) => pools.map(({ candidates, capMicros, planCapUsd, weights, pageDigest, limited, ...rest }) => ({ ...rest, candidates: candidates.map(({ check, planOrKey, shareNow, stoppedBy, stoppedCode, stoppedUntil, drawsToday, ...candidate }) => candidate) }));
  assert.deepEqual(strip(view.randomPools), [{ index: 0, number: 1, flow: "fix", candidates: [{ ref: pool.candidates[0], state: "cooling-down" }, { ref: pool.candidates[1], state: "available" }] }]);
  assert.deepEqual(view.randomPools[0].candidates.map(c => c.check.state), ["not-checked", "not-checked"], "neither provider has a free read, and no paid check ran");
  assert.deepEqual(view.models.map(row => row.ref), pool.candidates, "a pool's jobs have no one model, so neither the deployment's nor a nameless one is in use");
  assert.ok(!Object.hasOwn(view.randomPools[0], "next"));
  assert.equal(view.recentRandom[0].model, "gpt-5");
  const agent = modelsForAgent(view);
  assert.equal(agent.randomPools[0].candidates.length, 2);
  assert.equal(agent.recentRandom[0].modelWhy, "random");
});

test("a run that a recovery went on with is one draw of today, not two (issue #1361)", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");
  const pool = { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] };
  const run = { jobId: "gh-1", triggerIndex: 0, endedAt: new Date(now - 60_000).toISOString(), provider: "openai", model: "gpt-5", modelWhy: "random", reason: "recovery-enqueued" };
  const draws = (records) => modelsViewOf({ now, entries: [{ run: { kind: "github", flow: "fix", modelSelection: pool, models: pool.candidates } }], deployment, status: () => ({ known: true, priced: true }), records }).randomPools[0].candidates[1].drawsToday;
  assert.deepEqual([draws([run]), draws([run, { ...run, jobId: "gh-1.r1", recoveryOf: "gh-1", reason: null }])], [1, 1]);
});

test("a weighted random pool's candidates carry their share of the whole pool, and the panel says equal probability only without weights (issue #996)", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");
  const candidates = ["anthropic/claude-haiku-4-5", "openai/gpt-5", "openai/gpt-5-mini"];
  const weighted = { strategy: "random", candidates, weights: { [candidates[0]]: 6, [candidates[2]]: 3 } };
  const plain = { strategy: "random", candidates: candidates.slice(0, 2) };
  const view = modelsViewOf({ now, entries: [{ run: { kind: "github", flow: "fix", modelSelection: weighted } }, { run: { kind: "github", flow: "fix", modelSelection: plain } }], deployment: { provider: "fake", model: "default" }, status: () => ({ known: true, priced: true }), cooldowns: [] });
  const strip = (pools) => pools.map(({ candidates, capMicros, planCapUsd, weights, pageDigest, limited, ...rest }) => ({ ...rest, candidates: candidates.map(({ check, planOrKey, shareNow, stoppedBy, stoppedCode, stoppedUntil, drawsToday, ...candidate }) => candidate) }));
  assert.deepEqual(strip(view.randomPools), [
    { index: 0, number: 1, flow: "fix", weighted: true, candidates: [{ ref: candidates[0], state: "available", share: 60 }, { ref: candidates[1], state: "available", share: 10 }, { ref: candidates[2], state: "available", share: 30 }] },
    { index: 1, number: 2, flow: "fix", candidates: [{ ref: candidates[0], state: "available" }, { ref: candidates[1], state: "available" }] },
  ]);
  const agent = modelsForAgent(view);
  assert.deepEqual(agent.randomPools.map(pool => [pool.weighted, pool.candidates.map(candidate => candidate.share)]), [[true, [60, 10, 30]], [false, [null, null]]]);
  // The projection never passes a share it did not compute: off a weighted pool, out of range, or not a whole number.
  assert.deepEqual(modelsForAgent({ randomPools: [{ index: 0, candidates: [{ ref: candidates[0], share: 60 }] }, { index: 1, weighted: true, candidates: [{ ref: candidates[0], share: 101 }, { ref: candidates[1], share: 1.5 }, { ref: candidates[2], share: "PRIVATE" }] }] }).randomPools.map(pool => pool.candidates.map(candidate => candidate.share)), [[null], [null, null, null]]);
  const words = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const text = words(modelsPools({ data: { models: { ...view, state: "ready" } } }));
  assert.match(text, /A run draws its model once, when it starts, by these shares among the models that can run then\./);
  assert.match(text, /Row 1 No model is left out now[^]*claude-haiku-4-5 Anthropic API 60% you gave it 60% [^]*gpt-5 OpenAI API 10% you gave it 10% [^]*gpt-5-mini OpenAI API 30% you gave it 30% [^]*Row 2/);
  assert.match(text, /Row 2 No model is left out now[^]*claude-haiku-4-5 Anthropic API 50% you gave it 50% [^]*gpt-5 OpenAI API 50% you gave it 50% /, "without weights each has the same share");
});

test("model policy facts preserve an auxiliary grant without turning it into root candidates", () => {
  const auxiliaryModels = ["openrouter/google/gemini-4-neon"];
  const modelSelection = { strategy: "random", candidates: ["anthropic/claude-opus-5-5"] };
  const facts = collectModelPolicies({ entries: [entry({ model: undefined, modelSelection, auxiliaryModels, models: [...modelSelection.candidates, ...auxiliaryModels], maxCostUsd: "1" })], deployment });
  assert.deepEqual(facts.runs[0].auxiliaryModels, auxiliaryModels);
  assert.deepEqual(facts.runs[0].modelSelection.candidates, modelSelection.candidates);
});

// Issue #1108: each pool candidate's check line, from the hosts' free key reads in their doctor records.
test("a pool candidate's check line joins its key's free read from the doctor records, and a candidate that cannot run is a banner (issue #1108)", () => {
  const now = Date.parse("2026-12-04T15:39:00Z");
  const candidates = ["anthropic/claude-opus-5-5", "openrouter/deepseek/deepseek-chat"];
  const spent = { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_000_000, remainingMicros: 0, resetsAt: Date.UTC(2027, 0, 1) };
  const room = { ...spent, spendMicros: 12_400_000, remainingMicros: 37_600_000 };
  const host = (name, keyRead, over = {}) => ({ name, at: now - 12 * 60_000, ageMs: 12 * 60_000, every: 24, checks: [{ id: "models.key-read", level: keyRead.remainingMicros > 0 ? "ok" : "fail", keyRead }], ...over });
  const entries = [{ run: { kind: "github", flow: "deliver", models: candidates, modelSelection: { strategy: "random", candidates }, maxCostUsd: "2" } }, { run: { kind: "github", flow: "triage", models: candidates, modelSelection: { strategy: "random", candidates }, secrets: { OPENROUTER_API_KEY: "op://ci/openrouter" } } }];
  const draw = (hosts, over = {}) => modelsViewOf({ now, entries, deployment: { provider: "anthropic", model: "claude-opus-5-5" }, status: () => ({ known: true, priced: true }), cooldowns: [], snapshot: { doctor: { hosts } }, ...over });
  const view = draw([host("mini1", spent), host("mini2", room)]);
  const [deliver, triage] = view.randomPools;
  assert.equal(deliver.candidates[0].check.text, "Not checked: anthropic has no free read");
  assert.equal(deliver.candidates[1].check.state, "budget-spent", "hosts that read it differently: the worst current line");
  assert.equal(deliver.candidates[1].check.host, "mini1");
  assert.equal(deliver.candidates[1].check.text, "Cannot run: the workspace budget is spent, $50.00 of $50.00, resets 1 Jan, 00:00 UTC");
  assert.equal(triage.candidates[1].check.state, "run-secrets", "a run.secrets key is not the worker's: no host read speaks for it");
  assert.equal(triage.candidates[1].check.text, "Not checked: OPENROUTER_API_KEY comes from run.secrets");
  const banner = view.banners.find(b => b.kind === "pool-cannot-run");
  assert.deepEqual({ ref: banner.ref, reason: banner.reason, triggers: banner.triggers }, { ref: candidates[1], reason: "budget-spent", triggers: [{ index: 0 }] });
  assert.equal(view.banners[0], banner, "it leads the page");
  // A PI_FORWARD_ENV name is the operator's host value: that pool's key is the worker's again, and the read speaks.
  assert.equal(draw([host("mini1", spent)], { forwardEnv: ["OPENROUTER_API_KEY"] }).randomPools[1].candidates[1].check.state, "budget-spent");
  // Little room is against the trigger's own cap; a stale record speaks only where no current one does.
  assert.equal(draw([host("mini1", { ...room, remainingMicros: 1_200_000 })]).randomPools[0].candidates[1].check.state, "little-room");
  const stale = host("mini1", spent, { ageMs: 3 * 24 * 3_600_000, at: now - 3 * 24 * 3_600_000 });
  assert.equal(draw([stale]).randomPools[0].candidates[1].check.state, "old-result");
  assert.equal(draw([stale, host("mini2", room)]).randomPools[0].candidates[1].check.state, "can-run");
  assert.ok(!draw([stale]).banners.some(b => b.kind === "pool-cannot-run"), "an old result is no banner");
  // An agent reads each line's state and host, and the banner's candidate, and nothing of the words.
  const agent = modelsForAgent(view);
  assert.deepEqual(agent.randomPools[0].candidates[1].check, { state: "budget-spent", host: "mini1" });
  assert.deepEqual(agent.banners.find(b => b.kind === "pool-cannot-run"), { kind: "pool-cannot-run", reason: "budget-spent", index: 0, project: null, projectUnknown: false, ref: candidates[1] });
  assert.equal(modelsForAgent({ randomPools: [{ index: 0, candidates: [{ ref: candidates[1], check: { state: "<b>", host: "a b" } }] }] }).randomPools[0].candidates[0].check.state, "not-checked");
  // The panel and the banner draw the same words.
  const words = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const panel = words(modelsPools({ data: { models: { ...view, state: "ready" } } }));
  assert.ok(panel.includes("deepseek/deepseek-chat OpenRouter left out you gave it 50% Cannot run: the workspace budget is spent, $50.00 of $50.00, resets 1 Jan, 00:00 UTC Free key read by doctor on mini1, 4 Dec, 15:27 UTC."), panel);
  assert.ok(panel.includes("Not checked: anthropic has no free read A paid check makes one call."), "and nothing is said twice");
  // An agent's copy holds no words of a stop, so the page says what its state and share do, and never that nothing is left out.
  const agentPanel = words(modelsPools({ role: "agent", data: { models: agent } }));
  assert.match(agentPanel, /1 of 2 is left out now[^]*deepseek\/deepseek-chat not known left out you gave it 50% Its key&#39;s budget is spent/);
});

// Issue #1108: a paid check's result, from its run record, for the row as it is now; and Check row N for an operator.
test("a paid check's newest result for the row as it is now speaks for its candidate, and Check row N is an operator's (issue #1108)", async () => {
  const { poolRowDigest } = await import("@edgehero/pi-dispatch/model-pool-checks");
  const now = Date.parse("2026-12-04T15:39:00Z");
  const candidates = ["anthropic/claude-opus-5-5", "google/gemini-2.5-flash"];
  const entry = { run: { kind: "github", flow: "deliver", models: candidates, modelSelection: { strategy: "random", candidates } } };
  const digest = poolRowDigest(entry);
  const rec = (id, candidate, outcome, minutesAgo, over = {}) => ({ jobId: id, outcome, endedAt: new Date(now - minutesAgo * 60_000).toISOString(), host: "mini1", purpose: "model-pool-check", modelPoolCheck: { index: 0, candidate, rowDigest: digest }, tokens: { cost: 0.0004 }, ...over });
  const records = [
    rec("model-pool-check-a-0", candidates[0], "failed", 90, { reason: "provider-auth-refused" }),
    rec("model-pool-check-b-0", candidates[0], "completed", 30),
    rec("model-pool-check-b-1", candidates[1], "failed", 30, { reason: "provider-auth-refused" }),
    rec("model-pool-check-c-0", candidates[1], "completed", 5, { modelPoolCheck: { index: 0, candidate: candidates[1], rowDigest: "f".repeat(64) } }),
  ];
  const view = modelsViewOf({ now, entries: [entry], deployment: { provider: "anthropic", model: "claude-opus-5-5" }, status: () => ({ known: true, priced: true }), cooldowns: [], records });
  const [opus, gemini] = view.randomPools[0].candidates;
  assert.equal(opus.check.state, "answered", "the newer of two results");
  assert.equal(opus.check.how, "Paid check on mini1, 4 Dec, 15:09 UTC, $0.0004.");
  assert.equal(gemini.check.state, "call-failed", "a result of a row that changed since says nothing of this one");
  assert.equal(gemini.check.text, "Cannot run: the check call ended provider-auth-refused");
  assert.ok(view.banners.some(b => b.kind === "pool-cannot-run" && b.ref === candidates[1]));
  const old = modelsViewOf({ now: now + 3 * 86_400_000, entries: [entry], deployment: { provider: "anthropic", model: "claude-opus-5-5" }, status: () => ({ known: true, priced: true }), cooldowns: [], records });
  assert.equal(old.randomPools[0].candidates[0].check.state, "old-result", "past two days");
  const html = (role, readOnly = false) => String(modelsEditPools({ role, readOnly, data: { models: { ...view, state: "ready" }, snapshot: { readAt: now } }, query: {} }));
  assert.match(html("operator"), /data-action="model-pool-check"[^]*name="index" value="0"[^]*name="capUsd"[^]*Preview the check/);
  assert.doesNotMatch(html("viewer"), /data-action="model-pool-check"/, "a viewer reads the lines and starts nothing");
  assert.doesNotMatch(html("operator", true), /data-action="model-pool-check"/, "nor a read-only console");
});

test("a comparison is read only for a caller that asks for it, joins each run to its automation, and an unread half takes nothing from the other (issue #1313)", async () => {
  const at = Date.parse("2026-12-24T10:00:00.000Z");
  const world = comparisonWorld(at);
  const triggers = JSON.stringify({ version: 17, triggers: [{ on: { type: "label", any: ["a"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "label", any: ["b"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "label", any: ["c"] }, run: { kind: "github", flow: "triage", modelSelection: { strategy: "random", candidates: world.pools[0].selection.candidates, weights: { [POOL_B]: 5 } } } }], modelRoles: { default: { editor: { model: OPUS } } } });
  const dir = tempDir("pd-models-comparison-");
  const triggersPath = join(dir, "triggers.json");
  fs.writeFileSync(triggersPath, triggers);
  let asked = 0;
  const read = (delivery, over = {}) => readModelsView({ paths: { triggersPath }, env: {}, deploymentDir: null, now: at, snapshot: { hostBudgets: [], queue: { fleetDegraded: false }, settings: { overlay: {} } }, reads: { records: async () => [], cooldowns: async () => ({}), counters: async () => [], delivery: async () => { asked++; if (delivery instanceof Error) throw delivery; return delivery; } }, ...over });
  assert.ok(!("comparison" in await read({})), "no caller pays for what it does not draw");
  assert.equal(asked, 0);
  const whole = (fromMs) => () => ({ fromMs, partial: false, others: false });
  const view = await read({ records: world.records, unread: false, report: world.report, wholeWith: whole(0) }, { comparisonDays: 30 });
  assert.deepEqual([view.comparison.state, view.comparison.historyShort, view.comparison.groups.map((g) => g.group)], ["ready", false, ["pool:2", "role:editor:fix:default"]]);
  assert.equal(view.comparison.groups[0].rows.find((r) => r.ref === POOL_A).runs, 34, "joined by the triggers file's own rows");
  assert.deepEqual(view.randomPools[0].weights, { [POOL_B]: 5 });
  assert.match(view.randomPools[0].pageDigest, /^[a-f0-9]{64}$/);
  assert.equal(modelsForAgent(view).comparison.groups[0].rows.length, 2);
  assert.ok(!JSON.stringify(modelsForAgent(view)).includes("pageDigest"), "an agent gets no identity to write with");
  const short = await read({ records: world.records, unread: false, report: world.report, wholeWith: whole(at - 3 * 86_400_000) }, { comparisonDays: 30 });
  assert.equal(short.comparison.historyShort, true);
  const failed = await read(Error("PRIVATE"), { comparisonDays: 90 });
  assert.deepEqual([failed.comparison.unreadRuns, failed.comparison.days, failed.roles.length], [true, 90, 1], "the rest of the page stands");
  assert.equal((await read({ records: world.records, unread: false, report: null, wholeWith: whole(0) }, { comparisonDays: 30 })).comparison.groups[0].rows[0].pulls, null);
});

test("a pool's candidate is out by the worker's own reserve rule, only where every machine's plan is, and says when the first is free (issue #1361)", () => {
  const H = 3_600_000;
  const plan = (host, usedPercent, { reservePercent = 80, resetAt = NOW + H, state = "available", exhausted = null } = {}) => ({
    id: `claude-${host}`, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: host, active: true, state: "connected", compatibility: "verified", reservePercent,
    quota: { observedAt: NOW - 60_000, fresh: true, extraUsage: { enabled: false }, state, ...(exhausted === null ? {} : { exhaustedUntil: exhausted }), windows: [{ id: "5h", window: "five-hour", scope: "account", usedPercent, resetAt, state }] },
  });
  const claude = (connections, run = {}) => {
    const pool = { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] };
    return view({ entries: [{ run: { kind: "github", flow: "fix", modelSelection: pool, ...run } }], status: () => ({ known: true, priced: true }), snapshot: { ...snapshot, subscriptionAuth: { state: "ready", partial: false, connections } } }).randomPools[0].candidates[0];
  };
  // Held at the reserve, not at what is left of it: 80 means 80% used.
  assert.equal(claude([plan("a", 79)]).stoppedCode ?? null, null);
  const held = claude([plan("a", 80)]);
  assert.deepEqual([held.stoppedCode, held.stoppedUntil, held.shareNow], ["plan-reserve", NOW + H, 0]);
  assert.equal(claude([plan("a", 80, { resetAt: NOW - 1 })]).stoppedCode ?? null, null, "a window that has reset holds nothing");
  assert.equal(claude([plan("a", 95)], { quotaReserve: true }).stoppedCode ?? null, null, "a trigger that may use the reserve is not held by it");
  // Another machine's plan that has room can take the job.
  assert.equal(claude([plan("a", 95), plan("b", 10)]).stoppedCode ?? null, null);
  assert.equal(claude([plan("a", 95, { resetAt: NOW + 3 * H }), plan("b", 90, { resetAt: NOW + 2 * H })]).stoppedUntil, NOW + 2 * H, "free when the first machine's is");
  const unknown = claude([plan("a", 95), plan("b", 90, { resetAt: null })]);
  assert.deepEqual([unknown.stoppedCode, "stoppedUntil" in unknown], ["plan-reserve", false], "one that says no time leaves the time not known");
});

test("#1605 two automations with one pool, each on its own login: each is judged by its own, never by the provider's default", () => {
  const H = 3_600_000, pool = { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] };
  const login = (id, { full = null, active = false, ownerHost = "a", credit = null } = {}) => ({ id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost, active, state: "connected", compatibility: "verified", credit,
    quota: { observedAt: NOW - 60_000, fresh: true, extraUsage: { enabled: false }, state: full === null ? "available" : "exhausted", until: full, windows: [] } });
  const hosts = (more = {}) => ({ a: { bound: { anthropic: { id: "work", ownerHost: "a" } }, logins: { work: { provider: "anthropic", ownerHost: "a" }, own: { provider: "anthropic", ownerHost: "a" }, spare: { provider: "anthropic", ownerHost: "a" } }, ...more } });
  const claudeOf = ({ connections, runs = [{}], machines = hosts(), projects = [], cooldowns = [], partial = false, known = true, records = [], on = { type: "cron", pattern: "0 6 * * *" }, triggers = snapshot.triggers }) => view({ projects, cooldowns, records, entries: runs.map((run) => ({ on, run: { kind: "github", ...(on.type === "cron" && { repository: "acme/web" }), flow: "fix", modelSelection: pool, ...run } })), status: () => ({ known, priced: true }),
    snapshot: { ...snapshot, triggers, subscriptionAuth: { state: partial ? "partial" : "ready", partial, missing: partial, connections, hosts: machines } } }).randomPools.map((one) => one.candidates[0]);
  const says = (c) => [c.state, c.stoppedCode ?? null, c.stoppedUntil ?? null, c.planOrKey, (c.logins ?? []).map((l) => l.id)];
  const both = [login("work", { full: NOW + H, active: true }), login("own"), login("spare")];
  const own = { logins: { anthropic: "own" } };
  assert.deepEqual(claudeOf({ connections: both, runs: [{}, own] }).map(says), [["available", "plan-window-full", NOW + H, "Claude", ["work"]], ["available", null, null, "Claude", ["own"]]]);
  // And the other way round: a default with room says nothing of the login that is full.
  assert.deepEqual(claudeOf({ connections: [login("work", { active: true }), login("own", { full: NOW + 2 * H })], runs: [{}, own] }).map((c) => c.stoppedUntil ?? null), [null, NOW + 2 * H]);
  // A project's choice stands for its automations.
  assert.deepEqual(says(claudeOf({ connections: both, projects: [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "own" } }] })[0]), ["available", null, null, "Claude", ["own"]]);
  // Not where that project is held to a group that is not there for another provider (#1844): none of its jobs start. While the groups were not read nobody knows that, so its login stays.
  const held = [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "own" }, onlyLogins: { openai: "some" } }], whole = { on: { type: "label", any: ["pi"] }, connections: both, projects: held };
  assert.deepEqual([{}, { loginGroupsUnread: true }].map((groups) => says(claudeOf({ ...whole, triggers: { ...snapshot.triggers, ...groups } })[0]).at(-1)), [["work"], ["work", "own"]]);
  // And a run is a check of the login that paid for it alone (#1746): one on a key, or on another login, is none.
  const ran = (id) => ({ jobId: `r-${id}`, outcome: "completed", endedAt: new Date(NOW - 60_000).toISOString(), provider: "anthropic", model: "claude-haiku-4-5", host: "a", ...(id === null ? {} : { logins: [{ provider: "anthropic", id, why: "default" }] }) });
  const checks = (records, connections = both) => claudeOf({ connections, runs: [{}, own], records }).map((c) => c.check?.state === "worked");
  assert.deepEqual([checks([ran("work")]), checks([ran("own")]), checks([ran(null)]), checks([ran(null)], [])], [[true, false], [false, true], [false, false], [true, false]], "with no login at all the key pays, but for a login that was chosen and is gone");
  // A cooldown is its payer's: the default's own keeps no other login's model out, and the other way round.
  const cool = (id) => [{ ref: pool.candidates[0], kind: "rate-limited", until: NOW + H, ...(id === null ? {} : { login: id }) }];
  const free = [login("work", { active: true }), login("own")];
  assert.deepEqual(claudeOf({ connections: free, runs: [{}, own], cooldowns: cool("work") }).map((c) => [c.state, c.stoppedCode ?? null]), [["cooling-down", "cooling-down"], ["available", null]]);
  assert.deepEqual(claudeOf({ connections: free, runs: [{}, own], cooldowns: cool("own") }).map((c) => [c.state, c.stoppedCode ?? null]), [["available", null], ["cooling-down", "cooling-down"]]);
  assert.deepEqual(claudeOf({ connections: free, runs: [{}, own], cooldowns: cool(null) }).map((c) => c.stoppedCode ?? null), [null, null], "the key's is at no login's limit");
  assert.deepEqual(claudeOf({ connections: free, runs: [{}, own], cooldowns: cool("work"), known: false }).map((c) => c.stoppedCode), ["cooling-down", "unknown-model"], "what else stops it still does");
  // A list of next logins keeps the model in while one of them has room, and is free when the first is.
  assert.deepEqual(says(claudeOf({ connections: both, machines: hosts({ next: { anthropic: ["work", "spare"] } }) })[0]), ["available", null, null, "Claude", ["work", "spare"]]);
  assert.equal(claudeOf({ connections: [login("work", { full: NOW + 3 * H, active: true }), login("spare", { full: NOW + H })], machines: hosts({ next: { anthropic: ["work", "spare"] } }) })[0].stoppedUntil, NOW + H);
  // Not while its own login can take another model of the pool (#1751): Fable alone is full there, so the job stays, and Fable is out until that ends.
  const fable = normalizeClaudeQuota({ limits: [{ kind: "weekly_scoped", group: "weekly", scope: { model: { id: null, display_name: "Fable" }, surface: null }, percent: 100, resets_at: new Date(NOW + 2 * H).toISOString() }] }, { observedAt: NOW - 60_000 }).windows.find((w) => w.scope === "scoped");
  const partly = login("work", { full: NOW + 2 * H, active: true }); partly.quota.windows.push({ ...fable, resetAt: NOW + 2 * H, state: "exhausted" });
  const mix = (candidates) => claudeOf({ connections: [partly, login("spare")], machines: hosts({ next: { anthropic: ["work", "spare"] } }), runs: [{ modelSelection: { strategy: "random", candidates } }] })[0];
  assert.deepEqual([mix(["anthropic/claude-fable-5", "anthropic/claude-haiku-4-5"]), mix(["anthropic/claude-haiku-4-5", "anthropic/claude-fable-5"])].map((c) => [c.ref, c.stoppedCode ?? null, c.stoppedUntil ?? null]), [["anthropic/claude-fable-5", "plan-window-full", NOW + 2 * H], ["anthropic/claude-haiku-4-5", null, null]]);
  assert.equal(mix(["anthropic/claude-fable-5", "openai/gpt-5"]).stoppedCode ?? null, null, "with no other model on it, the next login takes the job");
  // The worker moves such a job on where the other model is held by something else, and before its own login's paid extra usage.
  const pair = ["anthropic/claude-fable-5", "anthropic/claude-haiku-4-5"], lined = (own, more = {}) => claudeOf({ connections: [own, login("spare")], machines: hosts({ next: { anthropic: ["work", "spare"] } }), runs: [{ maxCostUsd: 1, modelSelection: { strategy: "random", candidates: pair } }], ...more })[0];
  assert.equal(lined(partly, { cooldowns: [{ ref: pair[1], kind: "rate-limited", until: NOW + H, login: "work" }] }).stoppedCode ?? null, null, "a cooldown");
  const billed = login("work", { full: NOW + 2 * H, active: true }); billed.extraUsageCreditMicros = 5_000_000; billed.quota.extraUsage = { enabled: true };
  assert.deepEqual([lined(billed).stoppedCode ?? null, lined(billed).onExtraUsage ?? null], [null, null], "paid extra usage of its own login is no room there");
  // And the time a stop ends is this model's own, not that of a longer limit for others.
  const longer = login("work", { full: NOW + 9 * H, active: true }); longer.quota.windows = [{ ...fable, resetAt: NOW + 9 * H, state: "exhausted" }, { id: "five-hour", window: "five-hour", scope: "account", usedPercent: 100, resetAt: NOW + 2 * H, state: "exhausted" }];
  const ends = claudeOf({ connections: [longer], runs: [{ modelSelection: { strategy: "random", candidates: ["anthropic/claude-haiku-4-5"] } }] })[0];
  assert.equal(ends.stoppedUntil, NOW + 2 * H);
  const mixed = claudeOf({ connections: both, cooldowns: cool("spare"), machines: hosts({ next: { anthropic: ["work", "spare"] } }) })[0];
  assert.deepEqual([mixed.stoppedCode, mixed.stoppedUntil, mixed.shareNow], ["plan-window-full", NOW + H, 0], "one full and one cooling down is none left");
  // A chosen login no machine has: refused, never the default; and where not every machine was read, nobody says so.
  const gone = { logins: { anthropic: "old" } };
  assert.deepEqual(says(claudeOf({ connections: free, runs: [gone] })[0]), ["available", "login-missing", null, "Claude", []]);
  // Held to a group that is not there (issue #1778): its jobs are refused, and no key pays for them.
  const shut = claudeOf({ connections: free, runs: [{ onlyLogins: { anthropic: "nobody" } }] })[0];
  assert.deepEqual([...says(shut), shut.stoppedBy], ["available", "login-group-unknown", null, "Claude", [], "Its jobs are refused: there is no such group of Claude logins"]);
  // While the groups could not be read nobody knows whether that is so (issue #1868): it is no stop, and no plan or key is said to pay. A choice that asks for no group is not in doubt.
  const unread = claudeOf({ connections: free, runs: [{ onlyLogins: { anthropic: "nobody" } }, {}], triggers: { ...snapshot.triggers, loginGroupsUnread: true } });
  assert.deepEqual(unread.map((c) => [c.stoppedCode ?? null, c.payerUnread ?? false]), [[null, true], [null, false]]);
  assert.equal("payerUnread" in shut, false);
  // A machine with no login at all has a key that pays, and no group changes that.
  const [keyed] = claudeOf({ connections: [], runs: [{}], triggers: { ...snapshot.triggers, loginGroupsUnread: true } });
  assert.equal("payerUnread" in keyed || "loginUnread" in keyed, false);
  // A model that no key can pay for is a plan's all the same: what nobody knows is whether a login may run it. And an agent is told one thing of each.
  const google = view({ entries: [{ on: { type: "cron", pattern: "0 6 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", modelSelection: { strategy: "random", candidates: ["google-ai-ultra/gemini-4-neon", "anthropic/claude-haiku-4-5"] }, onlyLogins: { "google-ai-ultra": "team", anthropic: "team" } } }], snapshot: { ...snapshot, triggers: { ...snapshot.triggers, loginGroupsUnread: true }, subscriptionAuth: { state: "ready", partial: false, hosts: {}, connections: free } } });
  assert.deepEqual(google.randomPools[0].candidates.map((c) => [c.payerUnread ?? false, c.loginUnread ?? false]), [[false, true], [true, false]]);
  assert.deepEqual(modelsForAgent(google).randomPools[0].candidates.map((c) => [c.onPlan ?? null, c.payerUnread ?? false, c.loginUnread ?? false]), [[true, false, true], [null, true, false]]);
  const unsure = claudeOf({ connections: free, runs: [gone], partial: true })[0];
  assert.deepEqual([unsure.stoppedCode ?? null, unsure.loginsUnsure], [null, true]);
});

test("#1606 a full plan's model stays in the draw while its login's credit could pay, and says why where it could not", () => {
  const H = 3_600_000, pool = { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] };
  const credit = (more = {}) => ({ usedBy: "marked", renews: "monthly", amount: 100_000_000, key: "ok", spent: 34_100_000, reserved: 5_000_000, left: 60_900_000, before: 0, sure: null, start: NOW - 9 * 86_400_000, end: NOW + 21 * 86_400_000, closed: null, opens: null, counted: null, ...more });
  const draw = (set, run = {}, { priced = true, extra = null } = {}) => view({ entries: [{ on: { type: "cron", pattern: "0 6 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", modelSelection: pool, maxCostUsd: 5, planCredit: true, ...run } }], status: () => ({ known: true, priced }),
    snapshot: { ...snapshot, subscriptionAuth: { state: "ready", partial: false, hosts: { a: { bound: { anthropic: { id: "work", ownerHost: "a" } }, logins: { work: { provider: "anthropic", ownerHost: "a" } } } },
      connections: [{ id: "work", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "a", active: true, state: "connected", compatibility: "verified", credit: set, ...(extra === null ? {} : { extraUsageCreditMicros: extra.upTo }), quota: { observedAt: NOW - 60_000, fresh: true, extraUsage: { enabled: extra !== null }, state: "exhausted", until: NOW + H, windows: [] } }] } } }).randomPools[0].candidates[0];
  const claude = { modelSelection: { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "anthropic/claude-sonnet-4-5"] } };
  const paid = draw(credit());
  assert.deepEqual([paid.stoppedCode, paid.onCredit, paid.planUntil], [null, { id: "work", host: "a", next: false }, NOW + H]);
  assert.ok(paid.shareNow > 0);
  const why = (...args) => { const c = draw(...args); return [c.stoppedCode, c.creditWhy ?? null, c.onCredit ?? null]; };
  assert.deepEqual(why(null), ["plan-window-full", null, null], "no credit is no reason to give");
  assert.deepEqual(why(credit(), { planCredit: undefined }), ["plan-window-full", "not-marked", null]);
  assert.deepEqual(why(credit(), { maxCostUsd: undefined }), ["plan-window-full", "no-limit", null]);
  assert.deepEqual(why(credit({ spent: 94_999_000, left: 1_000 })), ["plan-window-full", "too-little-left", null]);
  assert.deepEqual(why(credit({ key: "missing" })), ["plan-window-full", "key-missing", null]);
  assert.deepEqual(why(credit({ closed: "refused-for-now", opens: NOW + 1000 })), ["plan-window-full", "refused-for-now", null]);
  assert.deepEqual(why(credit(), { auxiliaryModels: ["openai/gpt-5"] }), ["plan-window-full", "other-provider", null]);
  assert.deepEqual(why(credit(), {}, { priced: false }), ["plan-window-full", "no-price", null]);
  // Not known is neither yes nor a reason.
  assert.deepEqual([...why(undefined), draw(undefined).creditUnsaid, "creditUnsaid" in draw(null)], ["plan-window-full", null, null, "silent", false]);
  // Paid extra usage is last (issue #1751): the credit goes first, and what it can't carry goes past the plan, on the bill.
  const extra = { extra: { upTo: 5_000_000 } };
  assert.deepEqual([draw(credit(), {}, extra).onCredit?.id, draw(credit(), {}, extra).onExtraUsage ?? null], ["work", null]);
  const used = credit({ spent: 100_000_000, reserved: 0, left: 0 }), past = draw(used, claude, extra);
  const last = draw(used, {}, extra);
  assert.deepEqual([last.stoppedCode, last.onExtraUsage ?? null, last.planUntil], ["plan-window-full", null, NOW + H], "never on the bill while another model of the pool can go");
  assert.deepEqual([past.stoppedCode, past.onCredit ?? null, past.onExtraUsage.id, past.upToMicros, past.planUntil, past.shareNow > 0], [null, null, "work", 5_000_000, NOW + H, true]);
  assert.match(String(canRun(past, { now: NOW })), /On paid extra usage, up to \$5\.00 a job/);
  const agent = modelsForAgent({ randomPools: [{ index: 0, candidates: [past] }] }).randomPools[0].candidates[0];
  assert.deepEqual([agent.onExtraUsage, agent.upToMicros], [{ id: "work" }, 5_000_000]);
  // On at the provider with nobody here having allowed it, a job is refused, whatever the credit has.
  assert.deepEqual(why(credit(), {}, { extra: { upTo: null } }), ["plan-extra-usage", null, null]);
});
