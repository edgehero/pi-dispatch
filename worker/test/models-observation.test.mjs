import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionModelIn, failoverModelStatus, failoverPriceEligible, inputOnlyClassifier } from "../src/model-status.mjs";
import { failoverModelView as sharedView } from "../src/model-status.mjs";
import { failoverModelView as workerView, readModelCooldowns as workerCooldowns } from "../src/model-failover.mjs";
import { readModelCooldowns } from "../src/model-cooldowns.mjs";
import { resolveConfiguredModelRuns } from "../src/model-observation.mjs";
import { buildDoctorRecord, parseDoctorRecord, assignCheckIds, DOCTOR_LABEL_MAX } from "../src/doctor-results.mjs";
import { modelProposalOf } from "../src/model-proposal-protocol.mjs";
import { roleProposalChecks } from "../src/model-proposals.mjs";

const NOW = Date.UTC(2026, 9, 31);
const model = { api: "openai-completions", baseUrl: "https://api.openai.com/v1", maxTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };

test("console observations share the actual failover model composition and cooldown reader", () => {
	assert.equal(sharedView, workerView);
	assert.equal(readModelCooldowns, workerCooldowns);
	assert.equal(failoverPriceEligible(model), true, "a verified zero-rate table is priced");
	for (const bad of [{ ...model, api: "pi-messages" }, { ...model, maxTokens: 0 }, { ...model, cost: { ...model.cost, output: NaN } }, { ...model, cost: { ...model.cost, input: -1 } }, { ...model, cost: { input: 0, output: 0 } }]) assert.equal(failoverPriceEligible(bad), false);
	// Issue #1119: pi 1.7.0's optional imageOutput is a rate the runner's bound reads; a broken one it cannot bound.
	for (const imageOutput of [-1, NaN, "30", null]) assert.equal(failoverPriceEligible({ ...model, cost: { ...model.cost, imageOutput } }), false, String(imageOutput));
	assert.equal(failoverPriceEligible({ ...model, cost: { ...model.cost, imageOutput: 30 } }), true, "a usable image rate is priced");
	assert.equal(failoverModelStatus("unknown/not-a-model").known, false);
	const overlay = { providers: { custom: { api: "openai-completions", baseUrl: "http://192.0.2.1/v1", compat: { maxTokensField: "max_tokens" }, models: [{ id: "priced", cost: model.cost }, { id: "rate-not-enough", api: "pi-messages", cost: model.cost }] } } };
	assert.equal(failoverModelStatus("custom/priced", { models: overlay }).priced, true);
	assert.deepEqual(failoverModelStatus("custom/rate-not-enough", { models: overlay }), { known: true, priced: false, reason: "model-unpriced", api: "pi-messages" });
});

test("configured observations keep source row and authored provider while finding project overrides", () => {
	const out = resolveConfiguredModelRuns({ runs: [{ sourceIndex: 4, label: "trigger 5", kind: "github", provider: "p", authoredProvider: undefined, model: "role:editor" }], deployment: { provider: "p", model: "default" }, modelRoles: { default: { editor: "p/main" }, web: { editor: "other/override" } }, projects: [{ id: "web", members: ["github:acme/web"] }] });
	assert.equal(out.checks.length, 0);
	assert.deepEqual(out.runs.map(row => [row.sourceIndex, row.project, row.roleScope, row.provider]), [[4, null, "default", "p"], [4, "web", "web", "other"]]);
});

test("only closed typed proposals publish successful doctor labels and publication keeps redaction and limits", () => {
	const proposal = { kind: "newer-sibling", scope: "default", role: "editor", model: "p/old", candidate: "p/new" };
	const checks = [
		{ ok: true, label: "unrelated secret success text" },
		{ ok: true, proposal, label: `New model at /Users/secret/config with api_key=known-secret-value ${"x".repeat(DOCTOR_LABEL_MAX)}`, fix: "review /Users/secret/file" },
		{ ok: true, proposal: { kind: "anything", text: "unbounded" }, label: "invalid typed secret success" },
	];
	const record = buildDoctorRecord({ checks, ids: assignCheckIds(checks), at: NOW, version: "1.4.0", secrets: ["known-secret-value"] });
	assert.deepEqual(record.checks[0], { id: "env.1", level: "ok" });
	assert.deepEqual(record.checks[2], { id: "env.3", level: "ok" });
	assert.deepEqual(record.checks[1].proposal, proposal);
	assert.match(record.checks[1].label, /<path>/);
	assert.ok(record.checks[1].label.length <= DOCTOR_LABEL_MAX);
	assert.doesNotMatch(JSON.stringify(record), /known-secret-value|Users\/secret|unrelated secret|invalid typed secret/);
	const parsed = parseDoctorRecord(JSON.stringify(record));
	assert.deepEqual(parsed.checks[1], record.checks[1]);
	const hostile = parseDoctorRecord(JSON.stringify({ ...record, checks: [{ id: "models.1", level: "ok", label: "must not publish", proposal: { kind: "newer-sibling", scope: "default", role: "bad role", model: "p/old", candidate: "p/new" } }] }));
	assert.deepEqual(hostile.checks, [{ id: "models.1", level: "ok" }]);
});

test("proposal metadata is rebuilt rather than spread and provider declared siblings retain machine facts", () => {
	const proposal = modelProposalOf({ kind: "cheaper-route", model: "p/main", candidate: "other/alternative", command: "run private code", text: "private text" });
	assert.deepEqual(proposal, { kind: "cheaper-route", model: "p/main", candidate: "other/alternative" });
	assert.equal(modelProposalOf({ kind: "newer-sibling", scope: "default", role: "inherit", model: "p/m", candidate: "p/n" }), null);
	const checks = roleProposalChecks({ roles: { default: { editor: "anthropic/old" } }, now: NOW, catalogs: { anthropic: [{ id: "old", line: "declared", createdAt: "2026-01-01", deprecated: false, retiresAt: null }, { id: "new", line: "declared", createdAt: "2026-02-01", deprecated: false, retiresAt: null }] } });
	assert.deepEqual(checks[0].proposal, { kind: "newer-sibling", scope: "default", role: "editor", model: "anthropic/old", candidate: "anthropic/new" });
});

test("a decision model as a job resolves it (pi 1.11.0, #1563): the overlay's decision entry, else the catalog's, under classifierModelOverrides alone", () => {
	const drex = { provider: "openrouter", id: "nace-ai/drex-max-v2" };
	const catalog = decisionModelIn(null, drex);
	assert.deepEqual([catalog.type, catalog.api, catalog.cost.input, catalog.cost.output], ["classifier", "typesafe-system-one", 0.06, 0]);
	assert.equal(inputOnlyClassifier(catalog), true);
	// A chat entry of the same id is another model, and modelOverrides is a chat model's: neither touches the classifier.
	const chatSide = { providers: { openrouter: { models: [{ id: drex.id, api: "openai-completions", cost: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } }], modelOverrides: { [drex.id]: { cost: { output: 1 } } } } } };
	assert.deepEqual(decisionModelIn(chatSide, drex), catalog);
	// classifierModelOverrides is: field by field, and its context window; no other key, so never its type or api.
	const over = { providers: { openrouter: { classifierModelOverrides: { [drex.id]: { cost: { output: 1 }, contextWindow: 100, type: "chat", api: "pi-decision" } } } } };
	const overridden = decisionModelIn(over, drex);
	assert.deepEqual([overridden.type, overridden.api, overridden.cost.input, overridden.cost.output, overridden.contextWindow], ["classifier", "typesafe-system-one", 0.06, 1, 100]);
	assert.equal(inputOnlyClassifier(overridden), false);
	// The overlay's own decision entry replaces the catalog's (the last one of that id), its api from the one it replaces.
	const own = { providers: { openrouter: { models: [{ type: "classifier", id: drex.id, contextWindow: 10, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }, { type: "classifier", id: drex.id, contextWindow: 20 }] } } };
	const replaced = decisionModelIn(own, drex);
	assert.deepEqual([replaced.api, replaced.contextWindow, replaced.cost], ["typesafe-system-one", 20, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }], "an entry with no cost is priced at 0, as pi prices it");
	assert.equal(decisionModelIn({ providers: { lab: { models: [{ type: "classifier", id: "d", api: "typesafe-system-one", contextWindow: 10 }] } } }, { provider: "lab", id: "d" }).type, "classifier");
	assert.equal(decisionModelIn({ providers: { lab: { models: [{ id: "d", api: "typesafe-system-one" }] } } }, { provider: "lab", id: "d" }), null, "an untyped entry is no decision model");
});
