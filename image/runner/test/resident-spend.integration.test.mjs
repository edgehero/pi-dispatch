import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { makeLogSink } from "../../../worker/src/run-history.mjs";
import { callCostBound } from "../src/usage-meter.mjs";
import { DREX_MAX } from "./helpers/catalog-models.mjs";
import { chatServer, JOB_MODEL, JOB_PROVIDER, runRealJob } from "./helpers/real-job.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1136, spend in segments, end to end: a model-side resident on the real run-job.mjs with the real pi
 * (helpers/real-job.mjs), its provider a LOOPBACK stub the resident's models.json points at, with a fake key, so nothing
 * leaves the machine. A pure test says what the guard and the exit writer decide (resident-spend.test.mjs); only this
 * says that a resident's real classify call on drex max as pi 1.7.0 prices it is bounded on its input, refused before it
 * is sent once the cap has no room, ends the segment on the resident's reason, and that the line the worker verifies
 * carries the two bounds a segment settles by.
 *
 * Gated like resident.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`resident spend is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const KEY = "0123456789abcdef".repeat(4);
const DREX = "openrouter/nace-ai/drex-max-v2";
const FAKE_KEY = "sk-or-test-not-a-real-key";
/** The classify the resident makes: one yes-or-no question on a little state. */
const ASK = { state: { text: "ship it" }, questions: { ok: { type: "bool", instructions: "Is it positive?", criteria: { true: "positive", false: "negative" } } } };
/** The chat call it makes, on a priced chat model of its own models.json (CHAT, served by the same stub). */
const CHAT_CONTEXT = { messages: [{ role: "user", content: "hi", timestamp: 0 }] };
const CHAT = { id: JOB_MODEL, name: JOB_MODEL, api: "openai-completions", reasoning: false, input: ["text"], cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 1000, compat: { maxTokensField: "max_tokens" } };
/** The resident's models.json: openrouter's builtin models on the stub, and CHAT, with no key in it. */
const overlayOf = (base) => ({ providers: { openrouter: { baseUrl: base }, [JOB_PROVIDER]: { baseUrl: base, api: "openai-completions", apiKey: "$PI_TEST_CHAT_KEY", models: [CHAT] } } });

/**
 * A stub of the System One wire (pi-ai typesafe-system-one, which OpenRouter serves) and of chat completions, on
 * loopback. `mode` answers each classify: `401` (a refused key), `priced` (an answer whose usage is `inputTokens`) or
 * `hold` (no answer until close). Every chat request is refused, 401. `bodies` is every classify request body, parsed;
 * `chatBodies` every chat request body, and `chats` their count.
 */
async function systemOneStub({ mode = "priced", inputTokens = 5000 } = {}) {
	const bodies = [];
	const chatBodies = [];
	const held = [];
	const waiting = [];
	let chats = 0;
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => (body += chunk));
		req.on("end", () => {
			if (req.url.endsWith("/systemone")) {
				bodies.push(JSON.parse(body));
				for (const wake of waiting.splice(0)) wake();
				if (mode === "hold") return held.push(res);
				if (mode === "401") return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "invalid api key", code: 401 } }));
				const answers = Object.fromEntries(Object.keys(JSON.parse(body).questions).map((id) => [id, { type: "noul", noul: 0.9 }]));
				return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ answers, usage: { input_tokens: inputTokens, output_tokens: 0 } }));
			}
			chats += 1;
			chatBodies.push(JSON.parse(body));
			res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "invalid api key", type: "invalid_request_error", code: "invalid_api_key" } }));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		base: `http://127.0.0.1:${server.address().port}/api/v1`,
		bodies: () => bodies.slice(),
		chatBodies: () => chatBodies.slice(),
		chats: () => chats,
		firstCall: () => new Promise((resolve) => (bodies.length > 0 ? resolve() : waiting.push(resolve))),
		close: () => {
			for (const res of held) res.destroy();
			return new Promise((resolve) => {
				server.close(resolve);
				server.closeAllConnections();
			});
		},
	};
}

/**
 * A resident's tree: the image's extension under the agent dir and its models where the worker mounts a resident's own
 * copy, `/opt/pi-global/models.json` (`overlay`), or baked into the agent dir (`baked`). The extension's commands:
 *   - `classify <id>` classifies ASK on that openrouter classifier, records the result, and returns;
 *   - `refused` makes a chat call on the listed chat model (CHAT) and a classify on drex max, and returns;
 *   - `classify-loop` classifies ASK on drex max for as long as it runs, recording each result, with no pause between
 *     calls: a braked call answers on a resolved promise, so this loop never yields to the event loop once braked;
 *   - `classify-hold` classifies once and then runs until stopped;
 *   - `look` records the session's model, asks for a turn, waits, then calls an openrouter chat model the entry does not
 *     list, and runs until stopped;
 *   - `turns` asks for a turn and runs until stopped;
 *   - `classify-many <n>` classifies ASK on drex max n times, waiting a turn of the event loop between calls, then once
 *     on a classifier the entry does not list, records every answer's stopReason, and runs until stopped;
 *   - `classify-pool <id> <id> ...` classifies ASK on each openrouter classifier named, in order, recording the
 *     stopReasons so far before each call, and returns.
 * Each holds a timer from the first moment, as a resident's heartbeat does.
 */
function spendTree({ overlay = null, baked = null } = {}) {
	const root = tempDir("pi-dispatch-resident-spend-");
	for (const dir of ["home/.pi/agent/extensions", "workspace", "opt/pi-dispatch", "opt/pi-global", "tmp", "marks"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "opt", "pi-dispatch", "HARD_RULES.md"), "## HARD_RULES.md\n");
	if (overlay) writeFileSync(join(root, "opt", "pi-global", "models.json"), `${JSON.stringify(overlay)}\n`);
	if (baked) writeFileSync(join(root, "home", ".pi", "agent", "models.json"), `${JSON.stringify(baked)}\n`);
	const marks = join(root, "marks");
	writeFileSync(
		join(root, "home", ".pi", "agent", "extensions", "spend.js"),
		[
			`import { writeFileSync } from "node:fs";`,
			`const mark = (name, value) => writeFileSync(${JSON.stringify(marks)} + "/" + name, JSON.stringify(value));`,
			`const ASK = ${JSON.stringify(ASK)};`,
			`const CHAT_CONTEXT = ${JSON.stringify(CHAT_CONTEXT)};`,
			`const forever = () => new Promise(() => {});`,
			`setInterval(() => {}, 1000);`,
			`export default function (pi) {`,
			`	const drex = (ctx, id = "nace-ai/drex-max-v2") => ctx.modelRegistry.getModelOfType("classifier", "openrouter", id);`,
			`	pi.registerCommand("classify", { description: "one classify", handler: async (args, ctx) => {`,
			`		const result = await ctx.modelRegistry.classify(drex(ctx, args), ASK);`,
			`		mark("classify", { stopReason: result.stopReason, model: ctx.model?.provider ?? null });`,
			`	} });`,
			`	pi.registerCommand("refused", { description: "a chat call and a classify", handler: async (args, ctx) => {`,
			`		const chat = await ctx.modelRegistry.complete(ctx.modelRegistry.find(${JSON.stringify(JOB_PROVIDER)}, ${JSON.stringify(JOB_MODEL)}), CHAT_CONTEXT, { maxTokens: 100 });`,
			`		const classified = await ctx.modelRegistry.classify(drex(ctx), ASK);`,
			`		mark("refused", { chat: chat.stopReason, classify: classified.stopReason });`,
			`	} });`,
			`	pi.registerCommand("classify-loop", { description: "classifies until stopped", handler: async (args, ctx) => {`,
			`		const seen = [];`,
			`		for (;;) {`,
			`			const result = await ctx.modelRegistry.classify(drex(ctx), ASK);`,
			`			seen.push(result.stopReason);`,
			`			mark("classify-loop", seen);`,
			`		}`,
			`	} });`,
			`	pi.registerCommand("classify-hold", { description: "one classify, then runs", handler: async (args, ctx) => {`,
			`		mark("classify-hold", true);`,
			`		await ctx.modelRegistry.classify(drex(ctx), ASK);`,
			`		await forever();`,
			`	} });`,
			`	pi.registerCommand("look", { description: "looks, asks, calls", handler: async (args, ctx) => {`,
			`		mark("look", { model: ctx.model?.provider ?? null });`,
			`		pi.sendUserMessage("hello");`,
			`		await new Promise((resolve) => setTimeout(resolve, 1500));`,
			`		mark("asked", true);`,
			`		await ctx.modelRegistry.complete(ctx.modelRegistry.find("openrouter", "openai/gpt-4o-mini"), { messages: [{ role: "user", content: "hi", timestamp: 0 }] });`,
			`		await forever();`,
			`	} });`,
			`	pi.registerCommand("turns", { description: "asks for a turn, then runs", handler: async () => {`,
			`		pi.sendUserMessage("go");`,
			`		await forever();`,
			`	} });`,
			`	pi.registerCommand("classify-many", { description: "many classifies, then runs", handler: async (args, ctx) => {`,
			`		const seen = [];`,
			`		for (let i = 0; i < Number(args); i++) {`,
			`			seen.push((await ctx.modelRegistry.classify(drex(ctx), ASK)).stopReason);`,
			`			await new Promise((resolve) => setImmediate(resolve));`,
			`		}`,
			`		seen.push((await ctx.modelRegistry.classify(drex(ctx, "typesafe/jev-1.13"), ASK)).stopReason);`,
			`		mark("classify-many", seen);`,
			`		await forever();`,
			`	} });`,
			`	pi.registerCommand("classify-pool", { description: "one classify per named member", handler: async (args, ctx) => {`,
			`		const seen = [];`,
			`		for (const id of args.split(" ")) {`,
			`			mark("classify-pool", seen);`,
			`			seen.push((await ctx.modelRegistry.classify(drex(ctx, id), ASK)).stopReason);`,
			`		}`,
			`		mark("classify-pool", seen);`,
			`	} });`,
			`}`,
		].join("\n"),
	);
	return root;
}

/** A model-side resident's environment: a fake key, its list, no session model unless given, and its cap. */
const residentEnv = (overrides = {}) => ({
	PI_PROVIDER: undefined,
	PI_MODEL: undefined,
	PI_RESIDENT: "1",
	PI_RESIDENT_NAME: "triage",
	PI_RESIDENT_SEGMENT_END_MS: String(Date.now() + 3_600_000),
	PI_ALLOWED_MODELS: DREX,
	OPENROUTER_API_KEY: FAKE_KEY,
	PI_MAX_COST_MICROS: "1000000",
	PI_JOB_ID: "pi-resident-triage",
	...overrides,
});

/** The worker's own sink, under `key`: whether the line verifies, and the tokens it keeps (TOKEN_KEYS). */
async function read(stdout, key = KEY) {
	const sink = makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } })("spend", { exitKey: key });
	sink.write(Buffer.from(stdout));
	return sink.close();
}

/** The bound the cost guard held for the classify the stub received: the larger of the context's and the body's. */
const boundOf = (body) => callCostBound("classify", DREX_MAX, ASK, {}, {}, body);

/** Resolve once `path` exists, polling; reject after `ms`. */
async function until(path, ms = 30_000) {
	const started = Date.now();
	while (!existsSync(path)) {
		if (Date.now() - started > ms) throw new Error(`${path} never appeared`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

test("a fake key the provider refuses with 401: metered 0, the line verifies and carries both bounds; a refused chat call owes its bound, a refused classify is charged it", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub({ mode: "401" });
	try {
		const root = spendTree({ overlay: overlayOf(stub.base) });
		const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "refused", PI_ALLOWED_MODELS: `${DREX},${JOB_PROVIDER}/${JOB_MODEL}`, PI_TEST_CHAT_KEY: "sk-test-not-a-real-key" }), { key: KEY });
		assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "command-completed");
		assert.deepEqual(JSON.parse(readFileSync(join(root, "marks", "refused"), "utf8")), { chat: "error", classify: "error" }, "the provider refused both");
		assert.deepEqual([stub.chatBodies().length, stub.bodies().length], [1, 1], "both reached the provider the resident's own models.json names");
		const sink = await read(stdout);
		assert.equal(sink.exitAuth, "verified");
		const t = sink.tokens;
		assert.equal(t.cost, 0, "metered 0");
		// The classify: pi's classifier answers a refusal with no usage at all, so the meter counts it `unpriced` and the
		// guard charges it its whole bound, on its input alone at drex max's pinned $0.06 per million.
		const classifyBound = boundOf(stub.bodies()[0]);
		assert.equal(classifyBound, Math.ceil((Buffer.byteLength(JSON.stringify(stub.bodies()[0])) + 8192) * DREX_MAX.cost.input));
		// The chat call: refused before any content, charged its metered 0 and counted `costUnanswered`, so it owes its
		// whole bound (the request as finally built, its 100 output tokens at the output rate included).
		const chatBound = callCostBound("stream", { ...CHAT, provider: JOB_PROVIDER, baseUrl: stub.base }, CHAT_CONTEXT, { maxTokens: 100 }, {}, stub.chatBodies()[0]);
		assert.ok(chatBound > 200, `the premise: a bound worth owing (${chatBound})`);
		assert.deepEqual({ unpriced: t.unpriced, costUnanswered: t.costUnanswered, costChargedMicros: t.costChargedMicros, unansweredBoundMicros: t.unansweredBoundMicros, inflightBoundMicros: t.inflightBoundMicros }, { unpriced: 1, costUnanswered: 1, costChargedMicros: classifyBound, unansweredBoundMicros: chatBound, inflightBoundMicros: 0 }, "the worker kept both keys");
	} finally {
		await stub.close();
	}
});

test("a decision pool of six (issue #1163): with a fake key the provider refuses, each member's classify reaches the loopback stub, is charged its bound on its input alone, and the line verifies at a metered 0; a seventh classifier the entry does not list is refused before it is sent", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub({ mode: "401" });
	try {
		const pool = ["nace-ai/drex-max-v2", "typesafe/jev-1.14", "perplexity/pplx-decider-v1.2", "upstage/solar-decide", "google/gemini-decision-1", "baseten/bison-1"];
		const { getAllBuiltinModels } = await import("@earendil-works/pi-ai/providers/all");
		const rows = pool.map((id) => getAllBuiltinModels("openrouter").find((m) => m.type === "classifier" && m.id === id));
		assert.ok(rows.every((row) => row?.api === "typesafe-system-one" && row.cost.output === 0), "the premise: six classifiers of the pinned catalog, priced on input only");
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		const listed = pool.map((id) => `openrouter/${id}`).join(",");
		const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_ALLOWED_MODELS: listed, PI_COMMAND: `classify-pool ${[...pool, "typesafe/jev-1.13"].join(" ")}` }), { key: KEY });
		assert.deepEqual([code, exit.reason], [2, "resident-model-unlisted"], `${JSON.stringify(exit)}\n${stderr}`);
		assert.deepEqual(JSON.parse(readFileSync(join(root, "marks", "classify-pool"), "utf8")), Array(6).fill("error"), "each member answered with the provider's refusal");
		assert.deepEqual(stub.bodies().map((body) => body.model), pool, "the six members reached the provider, in order, and the seventh never did");
		const sink = await read(stdout);
		assert.equal(sink.exitAuth, "verified");
		// Each refused classify carries no usage, so each is charged its whole bound: its request's bytes and the 8192-token
		// overhead at its dearest input-side rate, with no output term at all.
		const bounds = stub.bodies().map((body, i) => callCostBound("classify", { ...rows[i], provider: "openrouter" }, ASK, {}, {}, body));
		bounds.forEach((bound, i) => assert.equal(bound, Math.ceil((Buffer.byteLength(JSON.stringify(stub.bodies()[i])) + 8192) * Math.max(rows[i].cost.input, rows[i].cost.cacheRead)), pool[i]));
		assert.deepEqual([sink.tokens.cost, sink.tokens.unpriced, sink.tokens.costChargedMicros, sink.tokens.modelRefused], [0, 6, bounds.reduce((a, b) => a + b, 0), 1]);
	} finally {
		await stub.close();
	}
});

test("a priced answer, then no room under a small cap: the next call is refused before it is sent and the segment ends resident-hold-spent, exit 2", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub({ mode: "priced", inputTokens: 5000 });
	try {
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		// The cap has room for one call's bound (about 500 micro-dollars), not for that bound again after the first call
		// settled at its price, 5000 tokens at $0.06 per million, 300 micro-dollars.
		const probe = boundOf({ model: "nace-ai/drex-max-v2", ...ASK });
		const cap = probe + 100;
		const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "classify-loop", PI_MAX_COST_MICROS: String(cap) }), { key: KEY });
		assert.equal(code, 2, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "resident-hold-spent");
		assert.equal(exit.why, "over-cap", "the guard's own rule rides beside the resident's reason");
		assert.equal(stub.bodies().length, 1, "the second call never reached the provider");
		const sink = await read(stdout);
		assert.equal(sink.exitAuth, "verified");
		assert.equal(sink.exitLineCode, 2);
		assert.deepEqual([sink.tokens.costChargedMicros, sink.tokens.costRefused, sink.tokens.costCapMicros], [300, 1, cap]);
		assert.deepEqual([sink.tokens.unansweredBoundMicros, sink.tokens.inflightBoundMicros], [0, 0]);
		assert.deepEqual(JSON.parse(readFileSync(join(root, "marks", "classify-loop"), "utf8")), ["stop"], "one answer, and the segment ended at the refusal itself, before the loop could spin on the brake's answers");
	} finally {
		await stub.close();
	}
});

test("a SIGTERM while a call is out: the signed line carries that call's bound in flight", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub({ mode: "hold" });
	try {
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "classify-hold" }), { key: KEY, whenStarted: (child) => stub.firstCall().then(() => child.kill("SIGTERM")) });
		assert.equal(code, 143, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "terminated");
		const sink = await read(stdout);
		assert.equal(sink.exitAuth, "verified");
		assert.deepEqual([sink.tokens.unresolved, sink.tokens.inflightBoundMicros, sink.tokens.unansweredBoundMicros, sink.tokens.costChargedMicros], [1, boundOf(stub.bodies()[0]), 0, 0]);
	} finally {
		await stub.close();
	}
});

test("a call on a model the entry does not list is refused before it is sent and ends the segment resident-model-unlisted, exit 2, classify included", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub();
	try {
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "classify typesafe/jev-1.13" }), { key: KEY });
		assert.equal(code, 2, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "resident-model-unlisted");
		assert.equal(stub.bodies().length, 0, "never sent");
		const sink = await read(stdout);
		assert.deepEqual([sink.exitAuth, sink.tokens.modelRefused], ["verified", 1]);
	} finally {
		await stub.close();
	}
});

test("the keyless rest of a spent day (PI_RESIDENT_KEYLESS): no provider and a cap of 0, every call is refused before it is sent and the segment goes on; SIGTERM's line counts the refusals (#1136)", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub();
	try {
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		const keyless = residentEnv({ OPENROUTER_API_KEY: undefined, PI_MAX_COST_MICROS: "0", PI_RESIDENT_KEYLESS: "1" });
		const many = 40;
		const marked = join(root, "marks", "classify-many");
		const { code, exit, stdout, lines, stderr } = await runRealJob(root, { ...keyless, PI_COMMAND: `classify-many ${many}` }, { key: KEY, whenStarted: (child) => until(marked).then(() => child.kill("SIGTERM")) });
		assert.deepEqual([code, exit.reason], [143, "terminated"], `the worker's stop ended it, nothing before: ${JSON.stringify(exit)}\n${stderr}`);
		const seen = JSON.parse(readFileSync(marked, "utf8"));
		assert.equal(seen.length, many + 1, "every call answered, the unlisted one too, and the command went on past each");
		assert.ok(seen.every((stopReason) => stopReason === "aborted"), "each answered with the refusal, an error to the caller");
		assert.equal(stub.bodies().length, 0, "nothing reached the provider");
		assert.ok(lines.some((line) => line.event === "command_dispatch" && line.command === "classify-many"), "the command dispatched keyless");
		assert.equal(lines.filter((line) => line.event === "resident_keyless_refused").length, 1, "said once in its first minute");
		const sink = await read(stdout);
		assert.deepEqual([sink.exitAuth, sink.tokens.keylessRefused, sink.tokens.costCapMicros, sink.tokens.cost], ["verified", many + 1, 0, 0], "the line the worker verifies keeps the count");
		// A keyless container handed a cap above 0 is a worker defect, refused before anything loads.
		const capped = await runRealJob(root, { ...keyless, PI_MAX_COST_MICROS: "5", PI_COMMAND: "classify nace-ai/drex-max-v2" }, { key: KEY });
		assert.deepEqual([capped.code, capped.exit.reason], [2, "config"], capped.stderr);
		assert.equal(stub.bodies().length, 0);
	} finally {
		await stub.close();
	}
});

test("a classifier-only entry has no session model: a turn is refused before anything is sent, and its classifier still answers", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub();
	try {
		const root = spendTree({ overlay: { providers: { openrouter: { baseUrl: stub.base } } } });
		// `look` asks for a turn, then calls an unlisted chat model: the turn sends nothing, the call ends the segment.
		const { code, exit, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "look" }), { key: KEY });
		assert.deepEqual(JSON.parse(readFileSync(join(root, "marks", "look"), "utf8")), { model: "unknown" }, "pi's placeholder: no model chosen though openrouter holds a key");
		assert.equal(existsSync(join(root, "marks", "asked")), true);
		assert.equal(stub.chats(), 0, "neither the turn nor the unlisted call reached a chat endpoint");
		assert.deepEqual([code, exit.reason, exit.turns], [2, "resident-model-unlisted", 0], `${JSON.stringify(exit)}\n${stderr}`);
		const answered = await runRealJob(root, residentEnv({ PI_COMMAND: "classify nace-ai/drex-max-v2" }), { key: KEY });
		assert.deepEqual([answered.code, answered.exit.reason, JSON.parse(readFileSync(join(root, "marks", "classify"), "utf8"))], [0, "command-completed", { stopReason: "stop", model: "unknown" }], answered.stderr);
	} finally {
		await stub.close();
	}
});

test("a key baked into the image's models.json picks no session model and calls no model the entry does not list", { skip, timeout: 60_000 }, async () => {
	const stub = await systemOneStub();
	try {
		// No overlay copy: the agent dir's own models.json, with an apiKey, is what the runtime reads.
		const root = spendTree({ baked: { providers: { openrouter: { baseUrl: stub.base, apiKey: "sk-or-baked-not-a-real-key" } } } });
		const { code, exit, stderr } = await runRealJob(root, residentEnv({ OPENROUTER_API_KEY: undefined, PI_COMMAND: "look" }), { key: KEY });
		assert.deepEqual(JSON.parse(readFileSync(join(root, "marks", "look"), "utf8")), { model: "unknown" }, "the baked key selected nothing");
		assert.deepEqual([code, exit.reason, stub.chats()], [2, "resident-model-unlisted", 0], `${JSON.stringify(exit)}\n${stderr}`);
	} finally {
		await stub.close();
	}
});

test("the segment's turn budget spent ends it resident-turns-spent, exit 1: a restart, never an exit-2 stop", { skip, timeout: 60_000 }, async () => {
	// Every answer calls a tool, so the second turn starts at once, past PI_MAX_TURNS=1.
	const server = await chatServer({ replies: [{ toolCall: { name: "read", arguments: { path: "/nonexistent" } } }] });
	try {
		const model = { id: JOB_MODEL, name: JOB_MODEL, api: "openai-completions", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 1000, compat: { maxTokensField: "max_tokens" } };
		const root = spendTree({ overlay: { providers: { [JOB_PROVIDER]: { baseUrl: server.base, apiKey: "real-job-fake-key", api: "openai-completions", models: [model] } } } });
		const { code, exit, stdout, lines, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "turns", PI_PROVIDER: JOB_PROVIDER, PI_MODEL: JOB_MODEL, PI_ALLOWED_MODELS: `${JOB_PROVIDER}/${JOB_MODEL}`, PI_MAX_TURNS: "1" }), { key: KEY });
		assert.equal(code, 1, `${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "resident-turns-spent");
		assert.equal(exit.turns, 2);
		assert.ok(lines.some((line) => line.event === "turn_budget_exceeded"));
		assert.equal((await read(stdout)).exitAuth, "verified");
	} finally {
		await server.close();
	}
});
