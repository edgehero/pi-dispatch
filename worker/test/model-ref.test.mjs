import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { readFileSync } from "node:fs";
import { configError } from "../src/config.mjs";
import { MAX_ALLOWED_MODELS, MODEL_REF_PATTERN, PROVIDER_REF_PATTERN, auxiliaryModelsProblem, copyModelSelection, modelIdProblem, modelListProblem, modelSelectionProblem, modelSelectionShares, modelShareText, modelOnList, providerIdProblem, splitModelEntry, validateModelRef } from "../src/model-ref.mjs";
import { parseExitUsage } from "../src/run-history.mjs";
import { parseTriggers, parseTriggersDocument, triggersFileVersionFor, validateModelRef as reexported } from "../src/triggers.mjs";
import { jobDataVersionFor } from "../src/job-data-version.mjs";

const isRecordableModelId = (id) => typeof id === "string" && MODEL_REF_PATTERN.test(id);

/**
 * The record's model-id allowlist (issues #501, #502). The ledger used to refuse 55 builtin catalog ids, and
 * one refused row nulls the whole `usage` block, so a job on one of those models recorded no ledger. These
 * pin both halves: everything the pinned catalog can name passes, and the shapes the first-character rule
 * exists for still fail.
 */

test("every builtin provider and model id at the pin is recordable (the catalog is the oracle, not a sample)", () => {
	const refused = [];
	let ids = 0;
	for (const provider of getBuiltinProviders()) {
		if (!isRecordableModelId(provider.toLowerCase())) refused.push(provider);
		for (const model of getAllBuiltinModels(provider)) {
			ids += 1;
			if (!isRecordableModelId(model.id.toLowerCase())) refused.push(`${provider}/${model.id}`);
		}
	}
	assert.ok(ids > 1000, `the catalog walk found ${ids} ids: the enumeration is reading nothing`);
	assert.deepEqual(refused, [], "a builtin id the ledger refuses nulls the whole usage block of every job on it");
});

test("the shapes the widening was for: @cf, ~alias, @ inside, underscore tags", () => {
	for (const id of ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "workers-ai/@cf/openai/gpt-oss-20b", "~anthropic/claude-sonnet-latest", "qwen2.5:0.5b-instruct-q4_k_m", "a".repeat(64), "~".concat("a".repeat(63))]) {
		assert.ok(isRecordableModelId(id), id);
	}
});

test("still refused: path shapes at character one, a doubled prefix, foreign characters, over 64", () => {
	for (const id of ["", ".hidden", "../etc", "/abs", ":x", "~~x", "@@x", "~@x", "~.x", "@/x", "bad provider!", "a\\b", "a\"b", "a\nb", "A", "a".repeat(65), `~${"a".repeat(64)}`, 7, null]) {
		assert.equal(isRecordableModelId(id), false, JSON.stringify(id));
	}
	assert.equal(MODEL_REF_PATTERN.flags, "", "applied to lowercased ids: no i flag, so uppercase is refused, never folded here");
});

// Issue #502 part 1: run.provider, run.model and run.maxTurns on every trigger kind, validated at load.

const PATH = "/triggers.json";
const parse = (triggers) => parseTriggers(JSON.stringify({ triggers }), PATH);
const isConfigError = (e) => e.piDispatchConfig === true;
/** What `fn` throws, so a test can read its fields. */
const capture = (fn) => { try { fn(); } catch (error) { return error; } assert.fail("it threw nothing"); };

// One entry per normalizer, and the three non-github forges for the kinds they have. Every one loads clean
// as written, so a refusal below is the field under test and nothing else.
const KINDS = {
	cron: { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/proj", flow: "tidy", task: "t" } },
	label: { on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix" } },
	comment: { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
	issue: { on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "fix" } },
	pull_request: { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review" } },
	"gitlab label": { on: { type: "label", any: ["pi:go"] }, run: { kind: "gitlab", flow: "fix" } },
	"forgejo pull_request": { on: { type: "pull_request", action: ["opened"] }, run: { kind: "forgejo", flow: "review" } },
	"azure comment": { on: { type: "comment", phrase: "@pi" }, run: { kind: "azure", flow: "fix", repository: "repo" } },
};
const withRun = (entry, extra) => ({ on: entry.on, run: { ...entry.run, ...extra } });
const refused = (entry, pattern) => assert.throws(() => parse([entry]), (e) => isConfigError(e) && pattern.test(e.message));

test("the trigger loader and the run-history ledger use the SAME model-id rule, not two copies (#502)", () => {
	// One constant, imported by both: run-history.mjs reads MODEL_REF_PATTERN from this module, and the
	// trigger validator lives in it. Asserted from the source so a second literal cannot creep back in.
	const historySrc = readFileSync(new URL("../src/run-history.mjs", import.meta.url), "utf8");
	assert.match(historySrc, /import \{ MODEL_REF_PATTERN as USAGE_ID_PATTERN \} from "\.\/model-ref\.mjs";/);
	assert.equal(/\[a-z0-9\]\[a-z0-9\._:/.test(historySrc), false, "run-history.mjs must not carry its own id regex");
	assert.equal(reexported, validateModelRef, "the console reaches the loader's validator, not a copy");

	// And behaviourally: over every ASCII id shape both tests use, a trigger accepts a model exactly when
	// the ledger keeps a usage row for it. Non-ASCII is left out on purpose: the trigger refuses it before
	// lowercasing (the Kelvin sign lowercases to `k`), which makes the trigger STRICTER, never looser.
	const ledgerKeeps = (id) => parseExitUsage(JSON.stringify({ event: "exit", usage: { v: 1, models: [{ provider: "openai", model: id }] } })) !== null;
	const triggerTakes = (id) => {
		try {
			validateModelRef({ model: id }, "at", PATH);
			return true;
		} catch {
			return false;
		}
	};
	const ids = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "workers-ai/@cf/openai/gpt-oss-20b", "~anthropic/claude-sonnet-latest", "qwen2.5:0.5b-instruct-q4_K_M", "Qwen/Qwen3-Coder:free", "GPT-5.4", "a".repeat(64), "a".repeat(65), "~".concat("a".repeat(63)), "", ".hidden", "../etc", "/abs", ":x", "~~x", "@@x", "~@x", "~.x", "@/x", "bad provider!", "a\\b", "a\"b", "gpt*", "-gpt"];
	for (const id of ids) assert.equal(triggerTakes(id), ledgerKeeps(id), JSON.stringify(id));
});

test("every builtin provider id at the pin passes the trigger's provider rule (#502)", () => {
	const refused = getBuiltinProviders().filter((p) => !PROVIDER_REF_PATTERN.test(p.toLowerCase()));
	assert.ok(getBuiltinProviders().length > 10);
	assert.deepEqual(refused, [], "a provider a trigger cannot name is a provider no trigger can choose");
});

// Issue #673: the one rule every source of a job's model is held to. validateModelRef's refusals are built from it,
// so the trigger words stay what they were (the tests above and below pin those), and PI_MODEL, the overlay and
// `pi-dispatch run` say the same shape.
test("modelIdProblem and providerIdProblem: null for every catalog id in its original case, the shape sentence otherwise (#673)", () => {
	const MODEL = "must be a model id of 1 to 64 characters: letters, digits and . _ - : / @, starting with a letter or digit (or ~ or @ then one)";
	const PROVIDER = "must be a provider id of 1 to 64 characters: letters, digits, dot, dash and underscore, starting with a letter or digit";
	const models = getBuiltinProviders().flatMap((p) => getAllBuiltinModels(p).map((m) => m.id));
	assert.ok(models.length > 1000, "the walk reads the catalog");
	assert.ok(models.some((id) => id !== id.toLowerCase()), "an uppercase id is walked");
	for (const id of models) assert.equal(modelIdProblem(id), null, id);
	for (const id of getBuiltinProviders()) assert.equal(providerIdProblem(id), null, id);
	for (const bad of ["", "Claude Sonnet", "a+b", "x".repeat(65), "a~b", ".x", "\u212Aimi", null, 7]) assert.equal(modelIdProblem(bad), MODEL, JSON.stringify(bad));
	for (const bad of ["", "Open AI", "a+b", "x".repeat(65), "a/b", "@a", "\u212A", null]) assert.equal(providerIdProblem(bad), PROVIDER, JSON.stringify(bad));
	assert.equal(modelIdProblem("x".repeat(64)), null, "64 characters is inside the cap");
	assert.throws(() => validateModelRef({ model: "a b" }, "triggers[0]", "/t.json"), (e) => e.message === `triggers[0]: run.model ${MODEL}: /t.json`, "the trigger sentence is built from the same words");
	assert.throws(() => validateModelRef({ provider: "a b" }, "triggers[0]", "/t.json"), (e) => e.message === `triggers[0]: run.provider ${PROVIDER}: /t.json`);
});

test("validateModelRef's refusal has configError's shape, built without importing config.mjs", () => {
	assert.throws(() => validateModelRef({ model: "gpt 5" }, "at", PATH), (e) => e instanceof Error && e.piDispatchConfig === true && Object.keys(e).join() === Object.keys(configError("x")).join());
});

test("provider, model and maxTurns are accepted on every kind and carried in the normalized run", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		const [t] = parse([withRun(entry, { provider: "openai", model: "gpt-5.4", maxTurns: 7 })]);
		assert.equal(t.run.provider, "openai", name);
		assert.equal(t.run.model, "gpt-5.4", name);
		assert.equal(t.run.maxTurns, 7, name);
	}
});

test("null is absent on every kind: it loads, and means the deployment default as it did before #502", () => {
	// A hand-written cron entry's `"model": null` loaded before #502 and resolved to the default, because the
	// worker fills job fields with `??`. Refusing it now would break a file that worked, so null is absent.
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const key of ["provider", "model", "maxTurns"]) {
			const [t] = parse([withRun(entry, { [key]: null })]);
			if (name === "cron") {
				// Cron keeps its long-standing present-but-undefined shape, which JSON drops.
				assert.equal(t.run[key], undefined, `${name}: ${key}`);
			} else {
				assert.equal(key in t.run, false, `${name}: a null ${key} must emit no key`);
			}
		}
		const [all] = parse([withRun(entry, { provider: null, model: null, maxTurns: null })]);
		assert.equal(JSON.stringify(all.run).includes("null"), false, `${name}: no null reaches the job`);
	}
	assert.deepEqual(validateModelRef({ provider: null, model: null, maxTurns: null }, "at", PATH), {});
});

test("absent stays absent on the forge kinds: no key, not a present-and-undefined one", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		if (name === "cron") continue; // cron's own shape carries the three present-and-undefined, unchanged
		const [t] = parse([entry]);
		for (const key of ["provider", "model", "maxTurns"]) assert.equal(key in t.run, false, `${name}: ${key}`);
	}
	// One field set adds exactly that field.
	const [t] = parse([withRun(KINDS.label, { model: "claude-sonnet-4-5" })]);
	assert.equal("provider" in t.run, false);
	assert.equal(t.run.model, "claude-sonnet-4-5");
});

test("the original case of a model id is kept; only the CHECK lowercases", () => {
	const [t] = parse([withRun(KINDS.label, { provider: "OpenRouter", model: "Qwen/Qwen3-Coder:free" })]);
	assert.equal(t.run.provider, "OpenRouter");
	assert.equal(t.run.model, "Qwen/Qwen3-Coder:free");
});

test("model ids the ledger accepts load: @cf ids and gateway paths, openrouter ~ routes, Ollama name:tag with underscore", () => {
	for (const model of ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast", "~anthropic/claude-sonnet-latest", "qwen2.5_coder:0.5b", "a".repeat(64)]) {
		const [t] = parse([withRun(KINDS.label, { model })]);
		assert.equal(t.run.model, model);
	}
	assert.equal(parse([withRun(KINDS.label, { provider: "a".repeat(64) })])[0].run.provider.length, 64);
});

test("a malformed provider refuses on every kind, cron included (it loaded before #502)", () => {
	const bad = [7, "", " openai", "open ai", "openai/x", "x:y", "@cf", "~x", "-x", "a".repeat(65), "open\nai", "\u212Aimi", ["openai"], { id: "openai" }];
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const provider of bad) refused(withRun(entry, { provider }), /run\.provider must be a provider id/);
		assert.ok(name);
	}
});

test("a malformed model refuses on every kind: wrong type, empty, whitespace, 65 characters, a homoglyph", () => {
	// "\u212A" is the Kelvin sign, which lowercases to an ASCII `k`: a lowercase-then-match check alone
	// would pass it through to the job verbatim.
	const bad = [7, "", "gpt 5", "gpt-5\t", "a".repeat(65), "-gpt", "~~gpt", "@@cf", "~@cf", "@~x", "@", "~", "gpt*", "\u212Aimi-k2", "gpt\u0000", false, ["gpt-5"]];
	for (const entry of Object.values(KINDS)) {
		for (const model of bad) refused(withRun(entry, { model }), /run\.model must be a model id/);
	}
});

test("maxTurns must be a positive safe integer on every kind", () => {
	for (const entry of Object.values(KINDS)) {
		for (const maxTurns of [0, -1, 1.5, "5", Number.MAX_SAFE_INTEGER + 1, true]) {
			refused(withRun(entry, { maxTurns }), /run\.maxTurns must be a positive integer/);
		}
	}
});

test("errors name the trigger index and the key, never the value", () => {
	const secretish = "sk-ant-not-a-model id";
	assert.throws(
		() => parse([KINDS.cron, withRun(KINDS.label, { model: secretish })]),
		(e) => /trigger row 2 \(index 1\): run\.model/.test(e.message) && !e.message.includes(secretish) && e.message.includes(PATH),
	);
	assert.throws(() => parse([withRun(KINDS.cron, { provider: 7 })]), (e) => /cron trigger "nightly": run\.provider/.test(e.message));
});

test("near misses of the model keys refuse under run, on every kind", () => {
	const misses = ["providerId", "provider_id", "Provider", "PROVIDER", "modelId", "model_id", "Model", "model-id", "allowedModels", "allowed_models", "Models", "max_turns", "maxturns", "MaxTurns", "max-cost-usd", "maxCostUSD", "m\u043Edel", "maxTurn", "max_turn", "providers", "providerIds", "model_name", "modelName", "modelNames", "allowedModel", "maxCost"];
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const key of misses) {
			refused(withRun(entry, { [key]: "x" }), new RegExp(`run\\.${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is not a field -- did you mean run\\.`));
		}
		assert.ok(name);
	}
	// And the suggestion names the right field.
	refused(withRun(KINDS.label, { providerId: "x" }), /did you mean run\.provider\?/);
	refused(withRun(KINDS.label, { modelId: "x" }), /did you mean run\.model\?/);
	refused(withRun(KINDS.label, { allowedModels: ["x"] }), /did you mean run\.models\?/);
	refused(withRun(KINDS.label, { max_turns: 3 }), /did you mean run\.maxTurns\?/);
	refused(withRun(KINDS.label, { max_cost_usd: 3 }), /did you mean run\.maxCostUsd\?/);
	refused(withRun(KINDS.label, { maxTurn: 3 }), /did you mean run\.maxTurns\?/);
	refused(withRun(KINDS.label, { providers: "x" }), /did you mean run\.provider\?/);
	refused(withRun(KINDS.label, { modelName: "x" }), /did you mean run\.model\?/);
	refused(withRun(KINDS.label, { modelNames: ["x"] }), /did you mean run\.models\?/);
});

test("a homoglyph key is pointed at the field its surviving letters actually spell", () => {
	// Cyrillic o and Cyrillic a: the suggestion names the target that matched, not a prefix guess.
	refused(withRun(KINDS.label, { "m\u043Edels": ["x"] }), /did you mean run\.models\?/);
	refused(withRun(KINDS.label, { "m\u043Edel": "x" }), /did you mean run\.model\?/);
	refused(withRun(KINDS.label, { "pr\u043Evider": "x" }), /did you mean run\.provider\?/);
	refused(withRun(KINDS.label, { "m\u0430xTurns": 3 }), /did you mean run\.maxTurns\?/);
	refused(withRun(KINDS.label, { "m\u0430xCostUsd": 3 }), /did you mean run\.maxCostUsd\?/);
});

test("the model keys refuse under on in EVERY spelling, the correct one included", () => {
	for (const entry of Object.values(KINDS)) {
		for (const key of ["provider", "model", "models", "maxTurns", "maxCostUsd", "modelId"]) {
			refused({ on: { ...entry.on, [key]: "x" }, run: entry.run }, new RegExp(`on\\.${key} is not a field`));
		}
	}
});

test("run.models and run.maxCostUsd are fields now, carried into the normalized run (#502, #501)", () => {
	const [t] = parse([withRun(KINDS.label, { models: ["openai/gpt-5.4"], maxCostUsd: 2 })]);
	assert.deepEqual(t.run.models, ["openai/gpt-5.4"], "#502 part 3: the list rides the normalized run");
	assert.equal(t.run.maxCostUsd, 2, "#501: validated and carried as written");
	// An unrelated unknown key, ASCII or not, still loads.
	parse([withRun(KINDS.label, { modelNotes: "x", fl\u00F6w: "x", temperature: 1 })]);
});

// Issue #502 part 3: run.models, the allowed-model list, on every trigger kind.

test("run.models loads on every kind, verbatim and in order, and an absent or null list leaves no key", () => {
	const list = ["openai/gpt-5.4", "openrouter/~anthropic/claude-sonnet-latest", "cloudflare-workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast", "openai/qwen2.5:0.5b"];
	for (const [name, entry] of Object.entries(KINDS)) {
		const [t] = parse([withRun(entry, { models: list })]);
		assert.deepEqual(t.run.models, list, name);
		const [bare] = parse([entry]);
		assert.equal(bare.run.models, undefined, `${name}: absent stays absent`);
		assert.equal(Object.hasOwn(bare.run, "models") && bare.run.models !== undefined, false, name);
		const [nulled] = parse([withRun(entry, { models: null })]);
		assert.equal(nulled.run.models, undefined, `${name}: null is absent, the rule provider and model follow`);
	}
	// 16 entries is the cap, and it loads.
	const sixteen = Array.from({ length: 16 }, (_, i) => `openai/m${i}`);
	assert.equal(parse([withRun(KINDS.label, { models: sixteen })])[0].run.models.length, 16);
});

test("run.models refuses an empty list, a 17th entry, a non-array and every malformed entry, on every kind", () => {
	const bad = [
		[[], /run\.models must not be empty/],
		[Array.from({ length: 17 }, (_, i) => `openai/m${i}`), /at most 16 entries/],
		["openai/gpt-5.4", /must be an array/],
		[{ 0: "openai/x" }, /must be an array/],
		[["openai"], /entry 1 must be provider\/model/],
		[["/gpt"], /entry 1 must be provider\/model/],
		[["openai/"], /entry 1 must be provider\/model/],
		[["openai/gpt", "open ai/gpt"], /entry 2 must be provider\/model/],
		[["openai/gpt x"], /entry 1/],
		[["op:enai/gpt"], /entry 1/],
		[[`openai/${"a".repeat(65)}`], /entry 1/],
		[[`${"a".repeat(65)}/x`], /entry 1/],
		[["openai/\u212Aimi"], /entry 1/],
		[[7], /entry 1/],
		[[null], /entry 1/],
		[["openai/.hidden"], /entry 1/],
		[["openai/gpt-x", "OpenAI/GPT-X"], /entry 2 repeats an earlier entry/],
	];
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const [models, pattern] of bad) refused(withRun(entry, { models }), pattern);
		// Never echoes the value: the console renders this message to a model.
		assert.throws(() => parse([withRun(entry, { models: ["secretish provider/x"] })]), (e) => !/secretish/.test(e.message), name);
	}
});

test("run.models must list the trigger's own provider/model when the trigger names both: exact, both halves", () => {
	const ok = withRun(KINDS.label, { provider: "openai", model: "gpt-5.4", models: ["anthropic/claude-x", "openai/gpt-5.4"] });
	assert.deepEqual(parse([ok])[0].run.models, ["anthropic/claude-x", "openai/gpt-5.4"]);
	for (const entry of Object.values(KINDS)) {
		refused(withRun(entry, { provider: "openai", model: "gpt-5.4", models: ["anthropic/claude-x"] }), /run\.models does not list this trigger's own run\.provider\/run\.model/);
		// The PROVIDER half counts: the same id under another provider is another model (a mutation comparing ids only).
		refused(withRun(entry, { provider: "openai", model: "gpt-5.4", models: ["azure-openai-responses/gpt-5.4"] }), /does not list/);
		// Case counts: pi resolves ids case-sensitively, so the runner would refuse this pair.
		refused(withRun(entry, { provider: "openai", model: "gpt-5.4", models: ["openai/GPT-5.4"] }), /does not list/);
	}
	// Only one half in the file: the other comes from the deployment default at job start, which the worker
	// checks pre-spend (model-not-allowed), so the file alone cannot answer it and it loads.
	assert.deepEqual(parse([withRun(KINDS.label, { model: "gpt-5.4", models: ["anthropic/claude-x"] })])[0].run.models, ["anthropic/claude-x"]);
	assert.deepEqual(parse([withRun(KINDS.label, { provider: "openai", models: ["anthropic/claude-x"] })])[0].run.models, ["anthropic/claude-x"]);
});

test("splitModelEntry splits at the FIRST slash and modelOnList compares both halves exactly", () => {
	assert.deepEqual(splitModelEntry("openrouter/~anthropic/claude"), { provider: "openrouter", model: "~anthropic/claude" });
	assert.deepEqual(splitModelEntry("cloudflare-workers-ai/@cf/meta/x"), { provider: "cloudflare-workers-ai", model: "@cf/meta/x" });
	for (const bad of ["", "x", "/x", "x/", "a b/c", "a/b c", "a:b/c", 7, null]) assert.equal(splitModelEntry(bad), null, JSON.stringify(bad));
	assert.equal(modelOnList(null, "openai", "x"), true, "no list is unrestricted");
	assert.equal(modelOnList(["openai/x"], "openai", "x"), true);
	assert.equal(modelOnList(["openai/x"], "azure-openai-responses", "x"), false);
	assert.equal(modelOnList(["openai/X"], "openai", "x"), false);
	assert.equal(modelListProblem(["a/b"]), null);
	assert.equal(modelListProblem(Array.from({ length: MAX_ALLOWED_MODELS }, (_, i) => `a/m${i}`)), null);
});

test("validateModelRef returns only the present fields and leaves the input alone", () => {
	assert.deepEqual(validateModelRef({}, "at", PATH), {});
	assert.deepEqual(validateModelRef(undefined, "at", PATH), {});
	const run = { provider: "anthropic", flow: "x" };
	assert.deepEqual(validateModelRef(run, "at", PATH), { provider: "anthropic" });
	assert.deepEqual(run, { provider: "anthropic", flow: "x" });
});

// ---- run.maxCostUsd (issue #501) ----

test("run.maxCostUsd is accepted on every kind, carried AS WRITTEN, and absent (or null) emits no key", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const value of ["2.50", 2.5, "0.000001", 1000000]) {
			const [t] = parse([withRun(entry, { maxCostUsd: value })]);
			assert.equal(t.run.maxCostUsd, value, `${name} ${JSON.stringify(value)}`);
		}
		const [plain] = parse([entry]);
		assert.equal("maxCostUsd" in plain.run, false, `${name}: absent emits no key`);
		const [nulled] = parse([withRun(entry, { maxCostUsd: null })]);
		assert.equal("maxCostUsd" in nulled.run, false, `${name}: null is absent, the model keys' rule`);
	}
});

test("a malformed run.maxCostUsd refuses the file on every kind, naming the trigger and the key, never the value", () => {
	for (const [name, entry] of Object.entries(KINDS)) {
		for (const bad of [0, "0", -2, "2.1234567", 1e-7, "abc", "2 ", true, [], {}, "1000001", "1e2"]) {
			assert.throws(
				() => parse([withRun(entry, { maxCostUsd: bad })]),
				(e) => isConfigError(e) && /run\.maxCostUsd must be a dollar amount/.test(e.message) && e.message.includes(PATH),
				`${name} ${JSON.stringify(bad)}`,
			);
		}
	}
	// The value is never echoed (checked on values long enough to be told apart from the message's own digits).
	for (const bad of ["2.1234567", "sk-ant-wrong-field", "-12.5"]) {
		assert.throws(() => parse([withRun(KINDS.label, { maxCostUsd: bad })]), (e) => !e.message.includes(bad), bad);
	}
	assert.throws(() => parse([withRun(KINDS.cron, { maxCostUsd: "x" })]), (e) => /^cron trigger "nightly": run\.maxCostUsd/.test(e.message));
	assert.throws(() => parse([KINDS.cron, withRun(KINDS.label, { maxCostUsd: "x" })]), (e) => /trigger row 2 \(index 1\): run\.maxCostUsd/.test(e.message));
});

// #716: all trigger kinds share the same reviewed fallback policy.
test("fallbackModels keeps order on every trigger kind and checks the trigger's allowlist", () => {
	const list = ["anthropic/Claude-X", "openai/gpt-x"];
	for (const entry of Object.values(KINDS)) {
		const [t] = parse([withRun(entry, { models: list, fallbackModels: list })]);
		assert.deepEqual(t.run.fallbackModels, list);
		assert.notEqual(t.run.fallbackModels, list);
		for (const absent of [{}, { fallbackModels: null }]) assert.equal(parse([withRun(entry, absent)])[0].run.fallbackModels, undefined);
		for (const bad of [[], "openai/x", ["x"], ["openai/x", "openai/X"], Array.from({ length: 17 }, (_, i) => `openai/m${i}`)]) {
			refused(withRun(entry, { fallbackModels: bad }), /run\.fallbackModels/);
		}
		for (const allowed of [["openai/other"], ["anthropic/claude-x"], ["other/Claude-X"]]) {
			refused(withRun(entry, { models: allowed, fallbackModels: [list[0]] }), /does not list a run\.fallbackModels entry/);
		}
		// Only the worker knows the deployment allowlist, so the pure loader defers that check.
		assert.deepEqual(parse([withRun(entry, { fallbackModels: list })])[0].run.fallbackModels, list);
		for (const key of ["fallback_models", "FallbackModels", "fallbackModel", "fallbackModelIds", "fallback_model_names", "fallbackM\u043Edels"]) refused(withRun(entry, { [key]: list }), /did you mean run\.fallbackModels/);
		refused({ ...entry, on: { ...entry.on, fallbackModels: list } }, /did you mean run\.fallbackModels/);
	}
});

const RANDOM = { strategy: "random", candidates: ["openai/gpt-5.4", "openrouter/anthropic/claude-sonnet-4"] };

test("random policy preserves exact physical references on every AI trigger and needs version 6", () => {
	for (const [name, template] of Object.entries(KINDS)) {
		const run = { ...template.run, modelSelection: RANDOM, models: RANDOM.candidates };
		const [parsed] = parseTriggers(JSON.stringify({ version: 6, triggers: [{ ...template, run }] }), PATH);
		assert.deepEqual(parsed.run.modelSelection, RANDOM, name);
		assert.notEqual(parsed.run.modelSelection.candidates, RANDOM.candidates);
		assert.throws(() => parseTriggers(JSON.stringify({ version: 5, triggers: [{ ...template, run }] }), PATH), /version/);
	}
	assert.equal(modelSelectionProblem({ strategy: "random", candidates: Array.from({ length: 16 }, (_, i) => `openai/model-${i}`) }), null);
});

test("random policy rejects malformed shapes, a weights list, case duplicates and roles", () => {
	for (const value of [null, false, [], {}, { strategy: "ordered", candidates: RANDOM.candidates }, { ...RANDOM, weights: [1, 2] }, { ...RANDOM, candidates: [] }, { ...RANDOM, candidates: Array.from({ length: 17 }, (_, i) => `openai/m${i}`) }, { ...RANDOM, candidates: ["openai/X", "openai/x"] }, { ...RANDOM, candidates: ["openai/role:reviewer"] }, { ...RANDOM, candidates: ["role:reviewer"] }, { ...RANDOM, candidates: ["openai/x", { pool: "nested" }] }]) {
		assert.notEqual(modelSelectionProblem(value), null, JSON.stringify(value));
		assert.throws(() => validateModelRef({ modelSelection: value }, "test", PATH), /run.modelSelection/);
	}
});

// Issue #996: the accept/refuse table of `run.modelSelection.weights`, a map from an exact candidate to a whole number from 1 to 100.
test("random weights: an exact candidate to a whole number from 1 to 100 loads and is kept; every other shape is refused by its own sentence, never echoing a key", () => {
	const [a, b] = RANDOM.candidates;
	const sixteen = Array.from({ length: 16 }, (_, i) => `openai/model-${i}`);
	for (const value of [{ ...RANDOM, weights: { [a]: 3 } }, { ...RANDOM, weights: { [b]: 100, [a]: 1 } }, { strategy: "random", candidates: sixteen, weights: Object.fromEntries(sixteen.map((ref) => [ref, 100])) }]) {
		assert.equal(modelSelectionProblem(value), null, JSON.stringify(value));
		const kept = validateModelRef({ modelSelection: value }, "test", PATH).modelSelection;
		assert.deepEqual(kept, value, "the loader keeps the weights as written");
		assert.notEqual(kept.weights, value.weights, "a fresh copy");
		assert.deepEqual(copyModelSelection(value), value);
	}
	const table = [
		[[1, 2], /^weights must be an object from a candidate to a whole number from 1 to 100 \(leave it out for equal shares\)$/],
		[null, /^weights must be an object/],
		["openai/gpt-5.4", /^weights must be an object/],
		[3, /^weights must be an object/],
		[{}, /^weights must not be empty \(leave it out for equal shares\)$/],
		[{ "openai/other": 2 }, /^weights entry 1 names no candidate: each key must be one of candidates, spelled exactly the same$/],
		[{ [a]: 2, "OpenAI/GPT-5.4": 2 }, /^weights entry 2 differs from a candidate only in case: each key must be one of candidates, spelled exactly the same$/],
		[{ [a]: 2, "openai/gpt-5.4 ": 2 }, /^weights entry 2 names no candidate/],
	];
	for (const bad of [0, 101, 1.5, "2", -1, null, true, [2], { n: 2 }]) table.push([{ [b]: 1, [a]: bad }, /^weights entry 2 must be a whole number from 1 to 100$/]);
	for (const [weights, sentence] of table) {
		const problem = modelSelectionProblem({ ...RANDOM, weights });
		assert.match(problem ?? "", sentence, JSON.stringify(weights));
		assert.ok(!problem.includes("other") && !problem.includes("OpenAI"), "a key is named by its position, never echoed");
		assert.throws(() => validateModelRef({ modelSelection: { ...RANDOM, weights } }, "test", PATH), (e) => e.message === `test: run.modelSelection ${problem}: ${PATH}`);
	}
	// A misspelled field inside the pool is an unknown one, and the sentence names all three it may hold.
	assert.equal(modelSelectionProblem({ ...RANDOM, weight: { [a]: 2 } }), "has an unknown field (only strategy, candidates, weights and agents are supported)");
});

test("random weights need triggers file 12 and job data 13; a pool without them keeps both stamps, and the shares are of the whole pool", () => {
	const weighted = { ...RANDOM, weights: { [RANDOM.candidates[0]]: 3 } };
	const run = { ...KINDS.label.run, modelSelection: weighted, models: RANDOM.candidates };
	const text = (version, modelSelection = weighted) => JSON.stringify({ version, triggers: [{ ...KINDS.label, run: { ...run, modelSelection } }] });
	assert.throws(() => parseTriggers(text(11), PATH), (e) => e.newer === undefined && e.message === `trigger row 1 (index 0): run.modelSelection holds a value that needs triggers file version 12, and the file declares 11: ${PATH}`);
	const [loaded] = parseTriggers(text(12), PATH);
	assert.deepEqual(loaded.run.modelSelection, weighted);
	assert.equal(triggersFileVersionFor(JSON.parse(text(12))), 12);
	assert.equal(jobDataVersionFor(loaded.run), 13, "the job a weighted trigger queues needs a worker that draws with the weights");
	// No version, or the pool's own field version, is refused naming the 12 the weights need, never the 6 the key alone
	// needs: a person who wrote what the sentence named would otherwise meet a second refusal.
	for (const version of [undefined, 1, 6]) {
		const doc = JSON.parse(text(version ?? 12));
		if (version === undefined) delete doc.version;
		else doc.version = version;
		const says = version === 6 ? "holds a value that needs" : "needs";
		assert.throws(() => parseTriggers(JSON.stringify(doc), PATH), (e) => e.message === `trigger row 1 (index 0): run.modelSelection ${says} triggers file version 12, and the file declares ${version ?? 1}: ${PATH}`, String(version));
	}
	// The rule is the field check's own, for a top-level block too: a field need of 3 under a value that needs 8 names 8.
	const bundled = JSON.stringify({ secretBundles: { lab: { profile: "devices", ref: "lab", project: "lab", files: ["DEVICE_KEY"] } }, triggers: [] });
	assert.throws(() => parseTriggersDocument(bundled, PATH, { blockTable: { secretBundles: 3 } }), (e) => e.message === `triggers file: top-level "secretBundles" needs triggers file version 8, and the file declares 1: ${PATH}`);
	assert.throws(() => parseTriggers(JSON.stringify({ version: 1, triggers: [{ ...KINDS.label, run: { ...KINDS.label.run, models: RANDOM.candidates, modelSelection: RANDOM } }] }), PATH), (e) => e.message.includes("run.modelSelection needs triggers file version 6, and the file declares 1"), "a pool without weights still names its own 6");
	// A build that reads 11 defers the file as newer, never refuses it as broken.
	assert.equal(capture(() => parseTriggersDocument(text(12), PATH, { supported: 11 })).newer, true);
	const [plain] = parseTriggers(text(6, RANDOM), PATH);
	assert.equal(triggersFileVersionFor(JSON.parse(text(6, RANDOM))), 6);
	assert.equal(jobDataVersionFor(plain.run), 7);
	assert.equal(Object.hasOwn(plain.run.modelSelection, "weights"), false);
	assert.deepEqual(modelSelectionShares(weighted), [{ ref: RANDOM.candidates[0], share: 75 }, { ref: RANDOM.candidates[1], share: 25 }]);
	assert.deepEqual(modelSelectionShares(RANDOM).map((row) => row.share), [50, 50]);
	assert.deepEqual(modelSelectionShares({ strategy: "random", candidates: ["a/x", "a/y", "a/z"], weights: { "a/x": 100, "a/y": 100 } }).map((row) => modelShareText(row.share)), ["50%", "50%", "under 1%"]);
});

test("random weights written beside the pool are refused as a near miss, under run in any spelling and under on", () => {
	const weights = { [RANDOM.candidates[0]]: 3 };
	// Every spelling the sweep holds, each of its own (so a target taken out of the table is noticed), with separators and case.
	const spellings = ["weights", "weight", "modelWeights", "modelWeight", "candidateWeights", "candidateWeight", "modelSelectionWeights", "modelSelectionWeight", "poolWeights", "poolWeight"];
	for (const key of [...spellings, "Weights", "model_weights", "pool-weight", "w\u0435ights"]) {
		refused(withRun(KINDS.label, { modelSelection: RANDOM, models: RANDOM.candidates, [key]: weights }), new RegExp(`run\\.${key.replace(/[-\\]/g, "\\$&")} is not a field -- did you mean run\\.modelSelection\\.weights\\? Weights the loader drops leave every candidate an equal share while the file reads as weighted`));
	}
	for (const key of spellings) refused({ ...KINDS.label, on: { ...KINDS.label.on, [key]: weights } }, new RegExp(`on\\.${key} is not a field -- did you mean run\\.modelSelection\\.weights`));
});

test("random conflicts include explicit null fixed/fallback fields and command-only jobs", () => {
	for (const key of ["provider", "model", "fallbackModels"]) {
		for (const value of [null, key === "fallbackModels" ? RANDOM.candidates : "x"]) {
			assert.throws(() => validateModelRef({ modelSelection: RANDOM, [key]: value }, "test", PATH), new RegExp(`run.${key}`));
		}
	}
	assert.throws(() => validateModelRef({ modelSelection: RANDOM, command: "echo ok" }, "test", PATH), /command-only/);
	assert.throws(() => validateModelRef({ modelSelection: RANDOM, models: [RANDOM.candidates[0]] }, "test", PATH), /does not list/);
	assert.deepEqual(validateModelRef({ modelSelection: RANDOM }, "test", PATH), { modelSelection: RANDOM });
});

test("random near misses and producer generation are refused in authored trigger configuration", () => {
	for (const key of ["ModelSelection", "model_selection", "modelSelections", "modelSelectionGeneration"]) {
		assert.throws(() => parseTriggers(JSON.stringify({ triggers: [{ ...KINDS.cron, run: { ...KINDS.cron.run, [key]: RANDOM } }] }), PATH), /run.modelSelection/);
	}
	assert.throws(() => parseTriggers(JSON.stringify({ triggers: [{ ...KINDS.cron, on: { ...KINDS.cron.on, modelSelection: RANDOM } }] }), PATH), /run.modelSelection/);
});

test("auxiliaryModels requires exact physical grants, an explicit ceiling and a positive dollar cap on every trigger kind", () => {
	const auxiliaryModels = ["anthropic/claude-opus-5-5", "openrouter/google/gemini-4-neon"];
	const fields = { auxiliaryModels, models: [...auxiliaryModels, "openai-codex/gpt-6.2-astra"], maxCostUsd: "1" };
	const load = (entry) => parseTriggers(JSON.stringify({ version: 9, triggers: [entry] }), PATH)[0];
	for (const [name, template] of Object.entries(KINDS)) {
		const parsed = load(withRun(template, fields));
		assert.deepEqual(parsed.run.auxiliaryModels, auxiliaryModels, name);
		assert.notEqual(parsed.run.auxiliaryModels, auxiliaryModels);
		assert.equal(load(template).run.auxiliaryModels, undefined);
		for (const bad of [null, [], ["openrouter/*"], ["openai/role:review"], ["openai/ROLE:review"], [auxiliaryModels[0], auxiliaryModels[0]], Array.from({ length: 17 }, (_, i) => `openai/m${i}`)]) {
			assert.throws(() => load(withRun(template, { ...fields, auxiliaryModels: bad })), /run\.auxiliaryModels/, `${name}: ${JSON.stringify(bad)}`);
		}
		for (const models of [undefined, null, ["anthropic/CLAUDE-opus-5-5"], [auxiliaryModels[0]]]) assert.throws(() => load(withRun(template, { ...fields, models })), /run\.auxiliaryModels/);
		for (const maxCostUsd of [undefined, null, 0, -1, "0", "bad"]) assert.throws(() => load(withRun(template, { ...fields, maxCostUsd })), /run\.(?:auxiliaryModels|maxCostUsd)/);
		for (const key of ["AuxiliaryModels", "auxiliary_models", "auxiliaryModel", "auxiliaryModelIds", "auxiliaryM\u043Edels"]) {
			assert.throws(() => load(withRun(template, { [key]: auxiliaryModels })), /did you mean run\.auxiliaryModels/);
		}
		assert.throws(() => load({ ...template, on: { ...template.on, auxiliaryModels } }), /did you mean run\.auxiliaryModels/);
	}
	assert.equal(auxiliaryModelsProblem(auxiliaryModels, fields.models), null);
	assert.notEqual(auxiliaryModelsProblem(auxiliaryModels, null), null, "raw queue data cannot inherit an unrestricted ceiling");
	const candidates = ["openai-codex/gpt-6.2-astra"];
	const random = validateModelRef({ ...fields, modelSelection: { strategy: "random", candidates } }, "test", PATH);
	assert.deepEqual(random.modelSelection.candidates, candidates, "auxiliary models do not enter the root draw");
	assert.deepEqual(random.auxiliaryModels, auxiliaryModels);
});
