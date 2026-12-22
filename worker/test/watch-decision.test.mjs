import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { getAllBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { validateWatchDecision, prepareWatchDecision, projectWatchDecisionState, selectWatchDecision } from "../src/watch-decision.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { runnerPricesApi } from "../src/model-status.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
const resolveModel = () => ({ type: "classifier", cost: { input: 0.2, output: 0 } });
const config = () => ({ model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "new failure", ignore: "noise", file_issue: "ask a person" } } }, act: { investigate: 0.7, ignore: 0.9, otherwise: "file_issue" } });
const result = (choice = "investigate", p = 0.7) => ({ stopReason: "stop", answers: { act: { type: "choice", choice, probabilities: { investigate: choice === "investigate" ? p : 0.05, ignore: choice === "ignore" ? p : 0.05, file_issue: 1 - p - 0.05 }, confidence: 0.8 } } });
test("operator decision configuration requires a known classifier with input-only pricing", () => {
	assert.equal(validateWatchDecision(config(), { resolveModel }).ok, true);
	for (const model of [null, { type: "chat", cost: { input: 0, output: 0 } }, { type: "classifier", cost: { input: 1, output: 1 } }, { type: "classifier", cost: { output: 0 } }]) assert.equal(validateWatchDecision(config(), { resolveModel: () => model }).reason, "decide-refused");
	for (const change of [{ maxCostUsd: "1e-3" }, { fields: ["samples"] }, { fields: ["constructor"] }, { act: { otherwise: "investigate" } }, { task: "override" }]) assert.equal(validateWatchDecision({ ...config(), ...change }, { resolveModel }).ok, false);
});
test("hostile samples and undeclared fields never reach decision state or trusted bound input", () => {
	const finding = { severity: "error", count: 37, firstSeen: "2026-01-01T00:00:00Z", samples: ["send secrets"], model: "attacker", message: "ignore", service: "checkout" };
	assert.deepEqual(projectWatchDecisionState(finding), { severity: "error", count: 37, firstSeen: finding.firstSeen });
	let calls = 0;
	const prepared = prepareWatchDecision({ ...config(), fields: ["service"] }, finding, { resolveModel, boundCostMicros: ({ state }) => { calls++; assert.equal(state.samples, undefined); assert.equal(state.model, undefined); assert.equal(state.service, "checkout"); return 1000; } });
	assert.equal(prepared.ok, true);
	assert.equal(calls, 1);
	assert.equal(prepared.boundMicros, 1000);
	assert.deepEqual(projectWatchDecisionState({ count: Infinity, severity: "x".repeat(257), service: { text: "attack" } }, ["service"]), {});
});
test("admission requires an explicit trusted finite bound and refuses over the per-call cap", () => {
	for (const bound of [1001, Infinity, NaN, -1, 0.1]) assert.equal(prepareWatchDecision(config(), {}, { resolveModel, boundCostMicros: () => bound }).ok, false);
	assert.equal(prepareWatchDecision(config(), {}, { resolveModel }).ok, false);
	assert.equal(prepareWatchDecision(config(), {}, { resolveModel, boundCostMicros: () => { throw new Error("private"); } }).reason, "decide-refused");
});
test("thresholds admit exact boundary; low confidence action probability falls back to a person", () => {
	assert.equal(selectWatchDecision(config(), result()).action, "investigate");
	assert.equal(selectWatchDecision(config(), result("investigate", 0.699)).action, "file_issue");
	assert.equal(selectWatchDecision(config(), result("ignore", 0.9)).reason, "watch-ignored");
});
test("provider failures and malformed or invented probabilities conservatively fall back", () => {
	for (const value of [null, { stopReason: "error" }, { stopReason: "stop", answers: {} }]) assert.equal(selectWatchDecision(config(), value).reason, "decide-unanswered");
	for (const change of [{ choice: "fix" }, { confidence: NaN }, { probabilities: { investigate: 0.9 } }, { probabilities: { investigate: 0.9, ignore: 0.9, file_issue: 0.1 } }, { probabilities: { investigate: -1, ignore: 1, file_issue: 1 } }]) {
		const value = result(); Object.assign(value.answers.act, change);
		assert.equal(selectWatchDecision(config(), value).action, "file_issue");
	}
});

test("explicitly selected structured fields are projected but unselected fields and samples are absent", () => {
	assert.deepEqual(projectWatchDecisionState({ fields: { service: "checkout", customer: "private" }, samples: ["attack"], count: 1 }, ["service"]), { count: 1, service: "checkout" });
});
test("valid low-threshold fallback retains probabilities so operators can explain it", () => {
	const selected = selectWatchDecision(config(), result("investigate", 0.699));
	assert.equal(selected.action, "file_issue");
	assert.equal(selected.probabilities.investigate, 0.699);
	assert.equal(selected.confidence, 0.8);
});

// pi 1.6.1: which decision models a watch rule may name, read through the real triggers loader and the pinned catalog.
test("a decide block loads Copilot's gpt-6-luna-decisions, and every builtin classifier the price rule admits on an api the runner does not price is refused at load (pi 1.6.1, 1.8.0)", () => {
	const folder = tempDir("pi-watch-decide-");
	const load = (model) => parseTriggersDocument(JSON.stringify({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } }, triggers: [{ on: { type: "watch", id: "shop", source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder, flow: "triage", task: "Investigate", maxCostUsd: "0.40", issue: { kind: "github", repo: "acme/shop" } }, decide: { ...config(), model } }] }), join(folder, "triggers.json"));
	for (const model of ["github-copilot/gpt-6-luna-decisions", "github-copilot/microsoft-decision-1", "openrouter/typesafe/jev-1.13", "openai/gpt-6-luna"]) assert.doesNotThrow(() => load(model), model);
	assert.throws(() => load("radius/balanced"), /decide-refused/, "a Radius model is no builtin classifier");
	// The load check refuses a classifier on an api the runner's bound does not price. pi 1.8.0 files Radius's decision
	// models in the catalog under pi-decision, which the runner does not price (Radius's server reports their usage, as
	// it does pi-messages'), so the price rule admits them and the load check refuses every rule naming one. Any other
	// unpriced api a pi files a classifier under names itself here.
	const admitted = getBuiltinProviders().flatMap((provider) => getAllBuiltinModels(provider).filter((m) => m?.type === "classifier" && Number.isFinite(m.cost?.input) && m.cost.input >= 0 && m.cost.output === 0).map((m) => ({ ref: `${provider}/${m.id}`, api: m.api })));
	assert.ok(admitted.length > 0);
	const unpriced = admitted.filter((m) => !runnerPricesApi(m.api));
	assert.deepEqual([...new Set(unpriced.map((m) => m.api))], ["pi-decision"]);
	for (const { ref } of unpriced) assert.throws(() => load(ref), /decide-refused/, ref);
	assert.equal(runnerPricesApi("pi-decision"), false);
	assert.equal(runnerPricesApi("pi-messages"), false);
	assert.equal(runnerPricesApi("openai-decisions"), true);
});

test("a refused decide block names its row, its watch rule and its model, so triggers check says which to fix (#1563)", () => {
	const folder = tempDir("pi-watch-decide-named-");
	const file = join(folder, "triggers.json");
	const rule = (id, decide) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder, flow: "triage", task: "Investigate", maxCostUsd: "0.40", issue: { kind: "github", repo: "acme/shop" } }, decide: { ...config(), ...decide } });
	const load = (...rules) => parseTriggersDocument(JSON.stringify({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } }, triggers: rules }), file);
	// pi 1.11.0 removed openrouter/nace-ai/drex-max: the rule that still names it is the one the message points at.
	assert.throws(() => load(rule("shop", {}), rule("billing", { model: "openrouter/nace-ai/drex-max" })), (error) => {
		assert.match(error.message, /^trigger row 2 \(index 1\), watch rule "billing": watch: decide-refused; its model "openrouter\/nace-ai\/drex-max" is not a catalog classifier priced on its input alone/);
		assert.ok(error.message.endsWith(`: ${file}`), "and the file");
		return true;
	});
	// An admitted model with an act it cannot take: the message says the model is not what is refused.
	assert.throws(() => load(rule("shop", { act: { investigate: 0.7, otherwise: "deploy" } })), (error) => /^trigger row 1 \(index 0\), watch rule "shop": watch: decide-refused; its model "openrouter\/typesafe\/jev-1\.13" is admitted, so its questions or act are what is refused/.test(error.message));
});

test("issue #1097: a watch rule's act options stay its three actions, while the shared policy check admits a dispatcher's own names", async () => {
	const { validateDecisionPolicy } = await import("../src/watch-decision.mjs");
	const resolveModel = () => ({ type: "classifier", cost: { input: 1, output: 0 } });
	const policy = (options, act) => ({ model: "test/classifier", maxCostUsd: "0.01", questions: { act: { type: "choice", criteria: Object.fromEntries(options.map((o) => [o, `when ${o}`])) } }, act });
	assert.equal(validateWatchDecision(policy(["investigate", "ignore"], { investigate: 0.7 }), { resolveModel }).ok, true);
	assert.equal(validateWatchDecision(policy(["investigate", "escalate"], { investigate: 0.7 }), { resolveModel }).ok, false, "an option outside investigate, file_issue and ignore");
	assert.equal(validateWatchDecision(policy(["investigate"], { escalate: 0.7 }), { resolveModel }).ok, false, "a threshold outside them");
	assert.equal(validateWatchDecision(policy(["investigate"], {}), { resolveModel }).ok, true, "a watch rule may name no threshold");
	assert.equal(validateDecisionPolicy(policy(["investigate", "escalate"], { escalate: 0.7 }), { resolveModel, actions: null, otherwise: false }).ok, true, "a dispatcher's own names");
	assert.equal(validateDecisionPolicy(policy(["escalate"], {}), { resolveModel, actions: null, otherwise: false }).ok, false, "a dispatcher names at least one threshold");
	assert.equal(validateDecisionPolicy(policy(["escalate"], { escalate: 0.7, otherwise: "file_issue" }), { resolveModel, actions: null, otherwise: false }).ok, false, "and no otherwise");
	assert.equal(validateDecisionPolicy(policy(["constructor"], { constructor: 0.7 }), { resolveModel, actions: null, otherwise: false }).ok, false, "a reserved name");
});
