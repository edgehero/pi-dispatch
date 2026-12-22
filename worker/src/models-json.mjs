/**
 * The overlay `models.json`, read the way pi reads it (issue #502, PR #536's review): pi's
 * `ModelConfig.load` (`pi-coding-agent/dist/core/model-config.js`) strips a leading BOM, strips `//` comments and
 * trailing commas outside strings, parses, and then checks the whole document against its TypeBox schema. ANY
 * schema error drops the WHOLE file: pi then knows none of its providers or models.
 *
 * The worker must agree with that verdict in both directions, because it decides with it before any spend:
 *   - a file pi accepts (comments, a BOM, a trailing comma) must not be refused here, or a working overlay model
 *     reads as unknown;
 *   - a file pi drops (a `contextWindow: "big"` on some other provider) must not be accepted here, or the job is
 *     admitted, reserves, starts a container, and the runner exits 2 on a model pi never loaded.
 *
 * MIRRORED, not imported: the worker depends on pi-ai only and does not import pi-coding-agent, and the module is
 * not an exported path of that package. The mirror is held to pi by a DIFFERENTIAL test
 * (`worker/test/models-json.test.mjs`) that runs pi's own `ModelConfig.load` at the pin over a corpus of valid and
 * mutated files and requires the same verdict on every one, so a pi bump that moves the schema fails there.
 *
 * Pure: text in, `{ value }` or `{ error }` out. The fs read stays in `readOverlayModels` (model-endpoints.mjs).
 */

/** pi's `stripBom` (`utils/text.js`): one leading U+FEFF. */
export function stripBom(text) {
	return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/**
 * pi's `stripJsonComments` (`utils/json.js`): `//` line comments and trailing commas, strings untouched. pi writes it
 * as two global regex replaces (a string or a `//` comment, then a string or a comma before `}` or `]`), which
 * are QUADRATIC on an unterminated string (PR #546's review: `'"' + '\\"'.repeat(n)` at 160 KB took 13 s on the
 * worker's event loop, once per job). This is the same function as one linear scan per pass, held to pi's own output
 * by a differential test over the corpus and adversarial cases (`models-json.test.mjs`).
 *
 * How it stays linear and exact. At a `"` the regex tries a string: escapes `\` plus any one code unit but a line
 * terminator (`.` without the `s` flag), other code units but `"` and `\`, up to the first unescaped `"`. When that
 * fails (end of text, or a `\` before a line terminator or at the end), the regex moves ONE code unit on. Every `"`
 * up to the failure point is then an escaped one in the failed attempt's reading, so a string tried there reads the
 * same code units from the next boundary on and fails at the same point. Those starts are skipped, not retried.
 */
const isLineTerminator = (c) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";

/** Where the string opened at `start` closes (the index of its closing `"`), else `{ failAt }`. */
function stringEnd(input, start) {
	let j = start + 1;
	while (j < input.length) {
		const c = input[j];
		if (c === '"') return { end: j };
		if (c === "\\") {
			if (j + 1 >= input.length || isLineTerminator(input[j + 1])) return { failAt: j };
			j += 2;
		} else j += 1;
	}
	return { failAt: input.length };
}

/** One pass: strings kept, and at any other code unit `other(i)` returns `[text to emit, next index]` or null. */
function scanPass(input, other) {
	let out = "";
	let i = 0;
	let failedUntil = -1; // a `"` at or before this index cannot open a string (see above)
	while (i < input.length) {
		if (input[i] === '"' && i > failedUntil) {
			const r = stringEnd(input, i);
			if (r.end !== undefined) {
				out += input.slice(i, r.end + 1);
				i = r.end + 1;
				continue;
			}
			failedUntil = r.failAt;
		}
		const step = input[i] === '"' ? null : other(i);
		if (step === null) {
			out += input[i];
			i += 1;
		} else {
			out += step[0];
			i = step[1];
		}
	}
	return out;
}

const isJsSpace = (c) => /\s/.test(c);

export function stripJsonComments(input) {
	const noComments = scanPass(input, (i) => {
		if (input[i] !== "/" || input[i + 1] !== "/") return null;
		let j = i + 2;
		while (j < input.length && input[j] !== "\n") j += 1;
		return ["", j];
	});
	return scanPass(noComments, (i) => {
		if (noComments[i] !== ",") return null;
		let j = i + 1;
		while (j < noComments.length && isJsSpace(noComments[j])) j += 1;
		if (noComments[j] !== "}" && noComments[j] !== "]") return null;
		return [noComments.slice(i + 1, j + 1), j + 1];
	});
}

// A minimal interpreter for the TypeBox kinds pi's schema uses. TypeBox's defaults, as compiled at the pin: an
// Object admits extra keys and refuses arrays and null; a Number is a finite number; a Record checks every own value
// whose key has no line terminator.
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const T = {
	str: ({ minLength = 0 } = {}) => (v) => typeof v === "string" && v.length >= minLength,
	num: ({ exclusiveMinimum } = {}) => (v) => typeof v === "number" && Number.isFinite(v) && (exclusiveMinimum === undefined || v > exclusiveMinimum),
	int: ({ minimum, maximum } = {}) => (v) => Number.isInteger(v) && (minimum === undefined || v >= minimum) && (maximum === undefined || v <= maximum),
	bool: () => (v) => typeof v === "boolean",
	lit: (x) => (v) => v === x,
	nul: () => (v) => v === null,
	unknown: () => () => true,
	union: (...xs) => (v) => xs.some((x) => x(v)),
	arr: (x, { maxItems } = {}) => (v) => Array.isArray(v) && (maxItems === undefined || v.length <= maxItems) && v.every((e) => x(e)),
	// JSON Schema's `contains` (pi 1.11.0's image `output`): at least one item matches.
	contains: (x) => (v) => Array.isArray(v) && v.some((e) => x(e)),
	all: (...xs) => (v) => xs.every((x) => x(v)),
	// TypeBox compiles `Record(String, X)` to `patternProperties: { "^.*$": X }`, and `.` matches no line terminator, so a
	// key holding `\n`, `\r`, U+2028 or U+2029 matches no pattern and its value is never checked (PR #536's review,
	// measured against pi at the pin). Mirrored: such a key's value passes, as it does for pi.
	rec: (x) => (v) => isObj(v) && Object.entries(v).every(([k, e]) => !/^.*$/.test(k) || x(e)),
	// `props` maps a key to [check, optional]. A required key must be present.
	obj: (props) => (v) => isObj(v) && Object.entries(props).every(([k, [check, optional]]) => (Object.hasOwn(v, k) ? check(v[k]) : optional === true)),
};
const opt = (check) => [check, true];
const req = (check) => [check, false];

// The schema, transcribed at the pin (1.11.0; worker/test/models-json.test.mjs holds each file's content hash). Since
// 1.2.0 model-config.js builds it from two pi-ai modules, `providers/model-schema.js` (cost, prompt cache, input
// limits, thinking map, modalities) and `providers/compat-schema.js` (compat), so all three are pinned.
//
// The change that matters in 1.2.0: `compat` was a UNION of three object schemas that each admit extra keys, so a value
// one api's schema refused passed through another (`supportsStore: "x"` loaded). It is now ONE object, the superset of
// five apis' properties, so every known compat key is type-checked wherever `compat` appears.
const PercentileCutoffs = T.obj({ p50: opt(T.num()), p75: opt(T.num()), p90: opt(T.num()), p99: opt(T.num()) });
const numOrStr = T.union(T.num(), T.str());
const OpenRouterRouting = T.obj({
	allow_fallbacks: opt(T.bool()),
	require_parameters: opt(T.bool()),
	data_collection: opt(T.union(T.lit("deny"), T.lit("allow"))),
	zdr: opt(T.bool()),
	enforce_distillable_text: opt(T.bool()),
	order: opt(T.arr(T.str())),
	only: opt(T.arr(T.str())),
	ignore: opt(T.arr(T.str())),
	quantizations: opt(T.arr(T.str())),
	sort: opt(T.union(T.str(), T.obj({ by: opt(T.str()), partition: opt(T.union(T.str(), T.nul())) }))),
	max_price: opt(T.obj({ prompt: opt(numOrStr), completion: opt(numOrStr), image: opt(numOrStr), audio: opt(numOrStr), request: opt(numOrStr) })),
	preferred_min_throughput: opt(T.union(T.num(), PercentileCutoffs)),
	preferred_max_latency: opt(T.union(T.num(), PercentileCutoffs)),
});
const VercelGatewayRouting = T.obj({ only: opt(T.arr(T.str())), order: opt(T.arr(T.str())) });
// model-schema.js: `Partial(Record(Enum(levels), String | Null))`, which checks the seven level keys and admits others.
const ThinkingValue = T.union(T.str(), T.nul());
const ThinkingLevelMap = T.obj({ off: opt(ThinkingValue), minimal: opt(ThinkingValue), low: opt(ThinkingValue), medium: opt(ThinkingValue), high: opt(ThinkingValue), xhigh: opt(ThinkingValue), max: opt(ThinkingValue) });
// pi 1.0.2 (issue #587): a model's sampling parameters, and the same per thinking level, merged per call over them.
const SamplingParams = T.rec(T.unknown());
const SamplingParamsByThinkingLevel = T.obj({ off: opt(SamplingParams), minimal: opt(SamplingParams), low: opt(SamplingParams), medium: opt(SamplingParams), high: opt(SamplingParams), xhigh: opt(SamplingParams), max: opt(SamplingParams) });
const KwargValue = T.union(T.str(), T.num(), T.bool(), T.nul(), T.obj({ $var: req(T.union(T.lit("thinking.enabled"), T.lit("thinking.effort"), T.lit("thinking.budget"))), omitWhenOff: opt(T.bool()) }));
const affinity = T.union(T.lit("openai"), T.lit("openai-nosession"), T.lit("openrouter"));
// pi 1.5.2: the prompt_cache_key switch, the same three values in the completions, responses and generic schemas.
const cacheKeyMode = T.union(T.lit("auto"), T.lit("enabled"), T.lit("disabled"));
const costRates = { input: req(T.num()), output: req(T.num()), cacheRead: req(T.num()), cacheWrite: req(T.num()) };
const ModelCostTier = T.obj({ inputTokensAbove: req(T.num()), ...costRates });
// pi 1.7.0 (issue #1119): an image model's output rate, on the table and not on a tier, any number like the rest.
const ModelCost = T.obj({ ...costRates, imageOutput: opt(T.num()), tiers: opt(T.arr(ModelCostTier)) });
// `Partial(Record(Enum(["short", "long"]), Number > 0))`, like the thinking map.
const ModelPromptCache = T.obj({ short: opt(T.num({ exclusiveMinimum: 0 })), long: opt(T.num({ exclusiveMinimum: 0 })) });
const posInt = T.int({ minimum: 1 });
const ImageResize = T.obj({ maxWidth: opt(posInt), maxHeight: opt(posInt), maxBytes: opt(posInt), jpegQuality: opt(T.int({ minimum: 1, maximum: 100 })) });
const ModelInputLimits = T.obj({ maxRequestBytes: opt(posInt), images: opt(T.obj({ resize: opt(ImageResize), maxPerMessage: opt(posInt), maxPerRequest: opt(posInt) })) });
// compat-schema.js's ProviderCompatSchema: the merged properties of the OpenAI completions, OpenAI responses, Anthropic
// messages, Bedrock (supportsReasoningReplay since 1.7.0), Mistral, Google (1.6.1; thinkingConfig and requiresToolCallId
// since 1.11.0) and System One schemas. A key two
// of them share takes pi's generic override, which for every shared key here is the same type as each api's own (a
// boolean, the three-way affinity format, or 1.5.2's three-way promptCacheKeyMode), so the superset is exact.
const bool = opt(T.bool());
const ProviderCompat = T.obj({
	// OpenAI completions
	supportsStore: bool,
	supportsDeveloperRole: bool,
	supportsReasoningEffort: bool,
	supportsUsageInStreaming: bool,
	supportsFinishReason: bool,
	maxTokensField: opt(T.union(T.lit("max_completion_tokens"), T.lit("max_tokens"))),
	requiresToolResultName: bool,
	requiresAssistantAfterToolResult: bool,
	requiresNonNullAssistantContent: bool,
	requiresToolsWithToolHistory: bool,
	requiresThinkingAsText: bool,
	requiresReasoningContentOnAssistantMessages: bool,
	thinkingFormat: opt(T.union(...["openai", "openrouter", "deepseek", "together", "baseten", "zai", "qwen", "chat-template", "qwen-chat-template", "string-thinking", "ant-ling"].map((x) => T.lit(x)))),
	chatTemplateKwargs: opt(T.rec(KwargValue)),
	chatTemplateArgs: opt(T.rec(KwargValue)),
	openRouterRouting: opt(OpenRouterRouting),
	vercelGatewayRouting: opt(VercelGatewayRouting),
	zaiToolStream: bool,
	thinkingTokenBudgetField: opt(T.union(T.lit("thinking_token_budget"), T.lit("thinking_budget"), T.lit("thinking_budget_tokens"))),
	supportsThinkingTokenBudget: bool,
	supportsOpenAIGrammarTools: bool,
	supportsMidConvoSystemMessages: bool,
	supportsMidConvoToolAdditions: bool,
	supportsStrictMode: bool,
	cacheControlFormat: opt(T.lit("anthropic")),
	sendSessionAffinityHeaders: bool,
	sessionAffinityFormat: opt(affinity),
	promptCacheKeyMode: opt(cacheKeyMode),
	supportsLongCacheRetention: bool,
	vllmPriority: opt(T.num()),
	// OpenAI responses
	supportsAdditionalTools: bool,
	supportsToolSearch: bool,
	supportsExplicitPromptCacheMode: bool,
	supportsMaxOutputTokens: bool,
	// Anthropic messages
	supportsEagerToolInputStreaming: bool,
	supportsCacheControlOnTools: bool,
	supportsTemperature: bool,
	forceAdaptiveThinking: bool,
	allowEmptySignature: bool,
	supportsStrictTools: bool,
	supportsMidConvoEffort: bool,
	supportsMidConvoToolChanges: bool,
	supportsMessageThreads: bool,
	// Bedrock (pi 1.7.0): whether earlier reasoning is sent back.
	supportsReasoningReplay: bool,
	// Google (pi 1.11.0): how the model takes its thinking setting, and whether calls carry their tool call id.
	thinkingConfig: opt(T.union(T.lit("level"), T.lit("budget"))),
	requiresToolCallId: bool,
	// System One classifier image transport, checked before pi reads the overlay.
	imageInput: opt(T.union(T.lit("assets"), T.lit("images"), T.lit("state-image-urls"))),
	sendImageOptInHeader: bool,
	allowedFallbackModels: opt(T.arr(T.obj({ provider: req(T.str({ minLength: 1 })), model: req(T.str({ minLength: 1 })), cost: req(ModelCost) }), { maxItems: 3 })),
});
const nonEmpty = T.str({ minLength: 1 });
const inputKinds = T.arr(T.union(T.lit("text"), T.lit("image")));
const headers = T.rec(T.str());
// 1.2.0: a token count must be above zero, where any number passed before.
const tokenCount = T.num({ exclusiveMinimum: 0 });
// pi 1.11.0: a classifier's compat is compat-schema.js's SystemOneCompatSchema, its two image keys alone.
const SystemOneCompat = T.obj({ imageInput: opt(T.union(T.lit("assets"), T.lit("images"), T.lit("state-image-urls"))), sendImageOptInHeader: bool });
// pi 1.11.0: an image model's output modalities, "text" or "image", with "image" among them.
const ImageOutput = T.all(T.arr(T.union(T.lit("text"), T.lit("image"))), T.contains(T.lit("image")));
// The fields every models entry has, whatever its type (model-config.js ModelIdentityFields and ModelDefinitionFields).
const definitionFields = {
	id: req(nonEmpty),
	name: opt(nonEmpty),
	api: opt(nonEmpty),
	baseUrl: opt(nonEmpty),
	input: opt(inputKinds),
	inputLimits: opt(ModelInputLimits),
	cost: opt(ModelCost),
	headers: opt(headers),
};
// pi 1.11.0: a models entry is one of three schemas, picked by `type` (absent: chat). Each admits extra keys, so a key of
// another type's schema is not checked on an entry of this one (an image entry's `compat` is never read).
const ChatModelDefinition = T.obj({
	type: opt(T.lit("chat")),
	...definitionFields,
	reasoning: opt(T.bool()),
	thinkingLevelMap: opt(ThinkingLevelMap),
	promptCache: opt(ModelPromptCache),
	contextWindow: opt(tokenCount),
	maxTokens: opt(tokenCount),
	samplingParams: opt(SamplingParams),
	samplingParamsByThinkingLevel: opt(SamplingParamsByThinkingLevel),
	compat: opt(ProviderCompat),
});
const ImageModelDefinition = T.obj({ type: req(T.lit("image")), ...definitionFields, output: opt(ImageOutput) });
// A decision model's context window is required: it is what its input is bounded by.
const ClassifierModelDefinition = T.obj({ type: req(T.lit("classifier")), ...definitionFields, contextWindow: req(tokenCount), compat: opt(SystemOneCompat) });
const ModelDefinition = T.union(ChatModelDefinition, ImageModelDefinition, ClassifierModelDefinition);
const PartialModelCost = T.obj({ input: opt(T.num()), output: opt(T.num()), cacheRead: opt(T.num()), cacheWrite: opt(T.num()), imageOutput: opt(T.num()), tiers: opt(T.arr(ModelCostTier)) });
// The override fields every model type has (model-config.js ModelOverrideFields).
const overrideFields = { name: opt(nonEmpty), input: opt(inputKinds), inputLimits: opt(ModelInputLimits), cost: opt(PartialModelCost), headers: opt(headers) };
const ModelOverride = T.obj({
	...overrideFields,
	reasoning: opt(T.bool()),
	thinkingLevelMap: opt(ThinkingLevelMap),
	promptCache: opt(ModelPromptCache),
	contextWindow: opt(tokenCount),
	maxTokens: opt(tokenCount),
	samplingParams: opt(SamplingParams),
	samplingParamsByThinkingLevel: opt(SamplingParamsByThinkingLevel),
	compat: opt(ProviderCompat),
});
// pi 1.11.0: the overrides of image and decision models, each in its own map (`modelOverrides` is chat models' alone).
const ImageModelOverride = T.obj({ ...overrideFields, output: opt(ImageOutput) });
const ClassifierModelOverride = T.obj({ ...overrideFields, contextWindow: opt(tokenCount), compat: opt(SystemOneCompat) });
const ProviderConfig = T.obj({
	name: opt(nonEmpty),
	baseUrl: opt(nonEmpty),
	apiKey: opt(nonEmpty),
	api: opt(nonEmpty),
	oauth: opt(T.lit("radius")),
	headers: opt(headers),
	compat: opt(ProviderCompat),
	authHeader: opt(T.bool()),
	models: opt(T.arr(ModelDefinition)),
	modelOverrides: opt(T.rec(ModelOverride)),
	imageModelOverrides: opt(T.rec(ImageModelOverride)),
	classifierModelOverrides: opt(T.rec(ClassifierModelOverride)),
});
// 1.2.0: a `$schema` key (the published https://pi.dev/schemas/models.schema.json) is declared, as a string.
const ModelsConfig = T.obj({ $schema: opt(T.str()), providers: req(T.rec(ProviderConfig)) });

/**
 * A models entry's type as pi 1.11.0 reads it (model-config.js): `type` absent is a chat model. A file pi loads holds only
 * "chat", "image" or "classifier"; any other value is returned as it is, and matches none of them.
 */
export function overlayModelType(definition) {
	return (definition !== null && typeof definition === "object" ? definition.type : undefined) ?? "chat";
}

/** The override map pi 1.11.0 applies to a model of `type` (provider-composer.js applyModelOverrides), or null. */
export function overrideMapOf(type) {
	return type === "chat" ? "modelOverrides" : type === "image" ? "imageModelOverrides" : type === "classifier" ? "classifierModelOverrides" : null;
}

/**
 * Parse overlay `models.json` TEXT as pi does. `{ value }` when pi would load it, else `{ error }` with a fixed
 * phrase (never the file's text: models.json may hold keys, and a JSON.parse message quotes around the fault).
 */
export function parseModelsJson(text) {
	let parsed;
	try {
		parsed = JSON.parse(stripJsonComments(stripBom(String(text))));
	} catch {
		return { error: "is not valid JSON" };
	}
	if (!ModelsConfig(parsed)) return { error: "does not match pi's models.json schema, so pi would load none of it" };
	return { value: parsed };
}
