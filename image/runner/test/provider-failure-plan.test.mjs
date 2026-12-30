// Issue #1397: the Google AI Ultra plan's quota evidence. pi 1.9.0's google-interactions api tells a per-minute limit, the
// plan's monthly allowance (one pool every plan model shares) and a model outside the plan apart from Google's answer,
// and keeps only Google's message on the terminal message. The observer accepts one exact lead sentence in the measured
// error beside the structured details. But for one (#1778), every Google body here is a stub in the three shapes pi parses (google-interactions-errors.js
// `parseErrorBody`); the quota ids and Retry-After values a live account sends are not measured (OQ-064).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPiAuthStorage } from "../src/model-runtime.mjs";
import { subscriptionOAuthStandIn } from "../src/subscription-credentials.mjs";
import { classifyProviderFailure, GOOGLE_PLAN_RESET_MIN_SECONDS, googleInteractionsEvidence, googleInteractionsFailureFromResponse, installProviderFailureObserver, MAX_RESET_MS, PLAN_ALLOWANCE_CODE, SUBSCRIPTION_QUOTA_CODES, subscriptionFailureFromResponse } from "../src/provider-failure.mjs";

let pi;
try { pi = await import("@earendil-works/pi-coding-agent"); } catch (error) {
	if (process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw error;
}
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const NOW = Date.UTC(2026, 11, 10, 12);
const now = () => NOW;
const SECOND = 1000;
const DAY = 86_400_000;
const PROVIDER = "google-ai-ultra";
const MODEL = "gemini-4-hydrogen";
const PLAN = { subscriptionCode: PLAN_ALLOWANCE_CODE, subscriptionProvider: PROVIDER };
// The pin's broader matcher accepts the quote too. Only the exact first sentence marks a plan refusal here.
const MONTHLY_MESSAGE = "You've reached your monthly Google AI Ultra allowance in third-party apps.";
const WORDS = `Example: ${MONTHLY_MESSAGE} (never read)`;
const quotaFailure = (...violations) => ({ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations });
const violation = (quotaId, quotaValue) => ({ quotaMetric: "generativelanguage.googleapis.com/per_user_requests", quotaId, ...(quotaValue === undefined ? {} : { quotaValue }) });
const RETRY_37S = { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "37s" };
const MONTHLY = violation("GenerateRequestsPerMonthPerUser", "1000");
const PER_MINUTE = violation("GenerateRequestsPerMinutePerUser", "60");
const status = (details = [], message = WORDS) => ({ code: 429, message, status: "RESOURCE_EXHAUSTED", details });

// The three shapes of a refused answer's body, as pi reads them: a JSON object, a JSON array of google.rpc.Status objects,
// and an SSE `event: error` frame.
const SHAPES = {
	object: (error) => ({ body: JSON.stringify({ error }), type: "application/json; charset=UTF-8" }),
	array: (error) => ({ body: JSON.stringify([{ error }]), type: "application/json; charset=UTF-8" }),
	sse: (error) => ({ body: `event: error\ndata: ${JSON.stringify({ error })}\n\n`, type: "text/event-stream" }),
};
const refusal = (shape, error, { code = 429, retryAfter } = {}) => () => {
	const { body, type } = SHAPES[shape](error);
	return new Response(body, { status: code, headers: { "content-type": type, ...(retryAfter === undefined ? {} : { "retry-after": retryAfter }) } });
};
// A 200 stream that fails on the event pi fails it on, `{"event_type":"error","error":{...}}`.
const streamFailing = (error) => () => new Response([
	`data: ${JSON.stringify({ event_type: "step.start", index: 0, step: { type: "model_output" } })}\n\n`,
	`data: ${JSON.stringify({ event_type: "error", error })}\n\n`,
].join(""), { status: 200, headers: { "content-type": "text/event-stream", "retry-after": "86400" } });

/**
 * The evidence table as built, one row per case: what Google answered, and the signed failure it must give. A
 * connection is paused only by a row with the plan's code and provider (subscription-runtime.mjs `observe`); every other
 * quota row cools the one model.
 */
const TABLE = [
	// The plan's allowance: a quota id that names a month (or, as pi reads them, 30 days, a week or a day) with a limit
	// above 0. A reset only from a Retry-After of at least 300 s, cut at 32 days; Google's short default is no reset.
	["the allowance, no Retry-After", status([quotaFailure(MONTHLY)]), {}, { kind: "quota-exhausted", ...PLAN }],
	["the allowance, Google's 30 s default", status([quotaFailure(MONTHLY)]), { retryAfter: "30" }, { kind: "quota-exhausted", ...PLAN }],
	["the allowance, 299 s", status([quotaFailure(MONTHLY)]), { retryAfter: "299" }, { kind: "quota-exhausted", ...PLAN }],
	["the allowance, 300 s", status([quotaFailure(MONTHLY)]), { retryAfter: "300" }, { kind: "quota-exhausted", ...PLAN, resetAt: NOW + 300 * SECOND }],
	["the allowance, 12 days", status([quotaFailure(MONTHLY)]), { retryAfter: String(12 * 86_400) }, { kind: "quota-exhausted", ...PLAN, resetAt: NOW + 12 * DAY }],
	["the allowance, 40 days cut at 32", status([quotaFailure(MONTHLY)]), { retryAfter: String(40 * 86_400) }, { kind: "quota-exhausted", ...PLAN, resetAt: NOW + 32 * DAY }],
	["a 30-day quota id", status([quotaFailure(violation("RequestsPer30DaysPerUser", 500))]), {}, { kind: "quota-exhausted", ...PLAN }],
	["a weekly quota id", status([quotaFailure(violation("RequestsPerWeekPerUser", "200"))]), {}, { kind: "quota-exhausted", ...PLAN }],
	["a daily quota id", status([quotaFailure(violation("RequestsPerDayPerUser", "50"))]), {}, { kind: "quota-exhausted", ...PLAN }],
	["the allowance after a per-minute violation, with a retry delay", status([quotaFailure(PER_MINUTE, MONTHLY), RETRY_37S]), {}, { kind: "quota-exhausted", ...PLAN }],
	// pi reads the first QuotaFailure alone, so a monthly one after it is never the allowance.
	["a zero limit, then a monthly QuotaFailure", status([quotaFailure(violation("GenerateRequestsPerUser", "0")), quotaFailure(MONTHLY)]), {}, { kind: "quota-exhausted" }],
	["a per-minute QuotaFailure, then a monthly one", status([quotaFailure(PER_MINUTE), quotaFailure(MONTHLY)]), { retryAfter: "20" }, { kind: "rate-limited", resetAt: NOW + 20 * SECOND }],
	// pi's 0: a limit `Number` reads as 0 is a model outside the plan, never the allowance.
	["a monthly id with a limit of \"0.0\"", status([quotaFailure(violation("GenerateRequestsPerMonthPerUser", "0.0"))]), {}, { kind: "quota-exhausted" }],
	// pi reads no details beside a message that is not a string: its per-minute limit, never the allowance.
	["a monthly QuotaFailure with no message", { code: 429, status: "RESOURCE_EXHAUSTED", details: [quotaFailure(MONTHLY)] }, { retryAfter: "3600" }, { kind: "rate-limited", resetAt: NOW + 3_600_000 }],
	["a monthly QuotaFailure beside a numeric message", { code: 429, message: 42, status: "RESOURCE_EXHAUSTED", details: [quotaFailure(MONTHLY), RETRY_37S] }, {}, { kind: "quota-exhausted" }],
	// A model outside the plan: a zero limit, a number or int64's string, whatever else came. That model alone.
	["a zero limit (a number)", status([quotaFailure(violation("GenerateRequestsPerMinutePerUser", 0))]), { retryAfter: "3600" }, { kind: "quota-exhausted" }],
	["a zero limit (a string)", status([quotaFailure(violation("GenerateRequestsPerUser", "0"))]), {}, { kind: "quota-exhausted" }],
	["a zero monthly limit", status([quotaFailure(violation("GenerateRequestsPerMonthPerUser", "0")), RETRY_37S]), { retryAfter: "600" }, { kind: "quota-exhausted" }],
	// No allowance and a Retry-After of at least 300 s: a limit on the model until then, cut at six hours, never a pause.
	["no QuotaFailure, an hour", status(), { retryAfter: "3600" }, { kind: "rate-limited", resetAt: NOW + 3_600_000 }],
	["no QuotaFailure, a day cut at six hours", status(), { retryAfter: "86400" }, { kind: "rate-limited", resetAt: NOW + MAX_RESET_MS }],
	["a per-minute violation, 300 s", status([quotaFailure(PER_MINUTE)]), { retryAfter: "300" }, { kind: "rate-limited", resetAt: NOW + 300 * SECOND }],
	// Per-minute: Google's retry delay, else the short Retry-After, else the text rule's used-up quota with no reset.
	["a per-minute violation with a retry delay", status([quotaFailure(PER_MINUTE), RETRY_37S]), { retryAfter: "20" }, { kind: "rate-limited", resetAt: NOW + 37 * SECOND }],
	["a retry delay alone", status([RETRY_37S]), {}, { kind: "rate-limited", resetAt: NOW + 37 * SECOND }],
	["a short Retry-After alone", status(), { retryAfter: "20" }, { kind: "rate-limited", resetAt: NOW + 20 * SECOND }],
	// A quotation in another message is not enough.
	["an embedded quotation without details", status(), {}, { kind: "quota-exhausted" }],
	// A refused credential is no evidence: it stays a credential refusal by pi's message (outcome.mjs).
	["a 401", { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" }, { code: 401 }, null],
	["a 403", { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED", details: [quotaFailure(MONTHLY)] }, { code: 403 }, null],
];

/** pi's own runtime over the runner's oauth stand-in, as a job's is built, and the plan's model. */
async function planRuntime() {
	const AuthStorage = await loadPiAuthStorage();
	const runtime = await pi.ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: AuthStorage.inMemory({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) }) });
	const model = runtime.getModel(PROVIDER, MODEL);
	assert.equal(model?.api, "google-interactions", "pin must retain the plan's model on google-interactions");
	return { runtime, model };
}

/** One call on the plan through pi's real api, answered by `answer` through the observer's fetch. */
async function planCall({ runtime, model }, answer) {
	let calls = 0;
	const observer = installProviderFailureObserver({ ModelRuntime: pi.ModelRuntime, now, fetch: async () => { calls += 1; return answer(); } });
	try {
		const terminal = await runtime.streamSimple(model, { messages: [{ role: "user", content: "test", timestamp: 0 }], tools: [] }, { maxRetries: 0 }).result();
		return { terminal, calls, failure: observer.failure(terminal), measured: observer.measured(terminal) };
	} finally { observer.uninstall(); }
}

test("issue #1397: every row of the plan's evidence table, in each of pi's three body shapes, through pi's real google-interactions", { skip }, async () => {
	const plan = await planRuntime();
	for (const [name, error, options, expected] of TABLE) for (const shape of Object.keys(SHAPES)) {
		const label = `${name} (${shape})`;
		const got = await planCall(plan, refusal(shape, error, options));
		assert.equal(got.terminal.stopReason, "error", label);
		assert.equal(got.calls, 1, `${label}: the observer's fetch answered the one attempt`);
		assert.deepEqual(got.failure, expected, label);
		assert.ok(!JSON.stringify(got.measured ?? {}).includes("never read"), `${label}: no provider text in the evidence`);
		if (options.code === 401 || options.code === 403) assert.equal(got.measured.status, options.code, `${label}: the status is kept, so no other rule reads it`);
	}
});

test("issue #1397: quoting the allowance sentence inside another message cannot pause the connection", { skip }, async () => {
	assert.deepEqual(googleInteractionsEvidence(status(), { now }), { googleQuota: "short" });
	assert.deepEqual(googleInteractionsEvidence({ code: 429, message: WORDS }, { status: 429, retryAfter: 20, now }), { googleQuota: "short", resetAt: NOW + 20 * SECOND });
	const plan = await planRuntime();
	for (const shape of Object.keys(SHAPES)) for (const [options, expected] of [[{}, { kind: "quota-exhausted" }], [{ retryAfter: "20" }, { kind: "rate-limited", resetAt: NOW + 20 * SECOND }]]) {
		const got = await planCall(plan, refusal(shape, status(), options));
		assert.match(got.terminal.errorMessage, /monthly Google AI Ultra allowance/, "pi itself reads the sentence as the allowance");
		assert.deepEqual(got.failure, expected, `${shape} ${JSON.stringify(options)}: the model's limit alone, no code, no provider`);
	}
});

test("a measured Ultra monthly refusal survives a short retry hint and a missing quota id", { skip }, async () => {
	const plan = await planRuntime();
	const error = status([RETRY_37S], `${MONTHLY_MESSAGE} Switch to a Gemini API key.`);
	for (const shape of Object.keys(SHAPES)) {
		const got = await planCall(plan, refusal(shape, error, { retryAfter: "30" }));
		assert.deepEqual(got.failure, { kind: "quota-exhausted", ...PLAN }, shape);
		assert.equal(JSON.stringify(got.measured).includes(MONTHLY_MESSAGE), false);
	}
	const streamed = await planCall(plan, streamFailing(error));
	assert.deepEqual(streamed.failure, { kind: "quota-exhausted", ...PLAN });
});

test("only the exact monthly lead sentence on a measured quota response can supply the missing evidence", () => {
	const read = (message, details = [], retryAfter = 30) => googleInteractionsEvidence(status(details, message), { now, retryAfter });
	assert.deepEqual(read(MONTHLY_MESSAGE), { googleQuota: "allowance" });
	assert.deepEqual(read(MONTHLY_MESSAGE, [], 300), { googleQuota: "allowance", resetAt: NOW + 300 * SECOND });
	assert.deepEqual(read(MONTHLY_MESSAGE, [quotaFailure(violation("PerMinute", 0))]), { googleQuota: "not-on-plan" });
	for (const other of [WORDS, MONTHLY_MESSAGE.slice(0, -1), MONTHLY_MESSAGE + "fake", "Monthly limit reached", { message: MONTHLY_MESSAGE }]) {
		assert.deepEqual(read(other), { googleQuota: "short", resetAt: NOW + 30 * SECOND });
	}
	assert.equal(googleInteractionsEvidence({ code: 403, message: MONTHLY_MESSAGE }, { now }), null);
	assert.deepEqual(googleInteractionsEvidence(Object.assign(Object.create({ message: MONTHLY_MESSAGE }), { code: 429 }), { now }), { googleQuota: "short" });
});

test("issue #1397: the plan's 200 stream is read for the error event pi fails the call on, with no reset", { skip }, async () => {
	const plan = await planRuntime();
	for (const [name, error, expected] of [
		["the allowance", { code: 429, status: "RESOURCE_EXHAUSTED", message: WORDS, details: [quotaFailure(MONTHLY)] }, { kind: "quota-exhausted", ...PLAN }],
		["a model outside the plan", { code: 429, status: "RESOURCE_EXHAUSTED", message: WORDS, details: [quotaFailure(violation("GenerateRequestsPerUser", "0"))] }, { kind: "quota-exhausted" }],
		["a per-minute limit with a retry delay", { status: "RESOURCE_EXHAUSTED", message: WORDS, details: [RETRY_37S] }, { kind: "rate-limited", resetAt: NOW + 37 * SECOND }],
	]) {
		const got = await planCall(plan, streamFailing(error));
		assert.equal(got.terminal.stopReason, "error", name);
		assert.deepEqual(got.failure, expected, `${name}: the 200's own Retry-After says nothing of its stream`);
	}
	// pi's loop stops at `interaction.completed`, and its `handle` throws on data that is `null`: an error event after
	// either, in the same chunk, is never read.
	const allowanceEvent = `data: ${JSON.stringify({ event_type: "error", error: { code: 429, status: "RESOURCE_EXHAUSTED", message: WORDS, details: [quotaFailure(MONTHLY)] } })}\n\n`;
	for (const [name, first, ended] of [
		["interaction.completed, failed", `data: ${JSON.stringify({ event_type: "interaction.completed", interaction: { id: "i", status: "failed" } })}\n\n`, /Interaction ended with status failed/],
		["data that is null", "data: null\n\n", /null/],
		// An event this reader drops unread (past SSE_FRAME_CAP, or named `thread.*`) may be where pi stops, so it ends the reading.
		["a step past the frame cap", `data: ${JSON.stringify({ event_type: "step.delta", index: 0, delta: { type: "text", text: "x".repeat(70_000) } })}\n\n`, null],
		["an event named thread.*", `event: thread.created\ndata: ${JSON.stringify({ event_type: "interaction.completed", interaction: { id: "i", status: "failed" } })}\n\n`, /Interaction ended with status failed/],
	]) {
		const answer = () => new Response(`data: ${JSON.stringify({ event_type: "step.start", index: 0, step: { type: "model_output" } })}\n\n${first}${allowanceEvent}`, { status: 200, headers: { "content-type": "text/event-stream" } });
		const got = await planCall(plan, answer);
		assert.equal(got.terminal.stopReason, "error", name);
		if (ended) assert.match(got.terminal.errorMessage, ended, `${name}: where pi stopped`);
		assert.equal(got.measured.googleQuota, undefined, `${name}: nothing read past it`);
		assert.equal(got.failure?.subscriptionCode, undefined, `${name}: no pause`);
	}
	// An event pi does not fail the call on (no `event_type` of `error`) is not read, whatever it holds.
	const ignored = () => new Response([
		`event: error\ndata: ${JSON.stringify({ error: status([quotaFailure(MONTHLY)]) })}\n\n`,
		`data: ${JSON.stringify({ event_type: "interaction.completed", interaction: { id: "i", status: "failed" } })}\n\n`,
	].join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
	const got = await planCall(plan, ignored);
	assert.equal(got.terminal.stopReason, "error");
	assert.equal(got.measured.googleQuota, undefined, "pi ignored that event, and so did the reader");
	assert.equal(got.failure?.subscriptionCode, undefined);
});

test("issue #1397: a plan 429 whose body cannot be read keeps no reset and pauses nothing", { skip }, async () => {
	const plan = await planRuntime();
	const big = status([quotaFailure(MONTHLY)], "m".repeat(70_000));
	for (const answer of [refusal("object", big, { retryAfter: "3600" }), () => new Response("upstream gateway said no", { status: 429, headers: { "retry-after": "3600" } })]) {
		const got = await planCall(plan, answer);
		assert.deepEqual(got.failure, { kind: "quota-exhausted" }, "the bare 429 with no reset: only the body says what it is");
	}
});

test("issue #1397: googleInteractionsEvidence bounds quota details and rejects unrelated wording", () => {
	const read = (error, extra = {}) => googleInteractionsEvidence(error, { now, ...extra });
	assert.equal(GOOGLE_PLAN_RESET_MIN_SECONDS, 300, "pi's MIN_RESET_SECONDS");
	assert.equal(read(null), null);
	assert.equal(read([status()]), null, "an array is a body, not an error");
	assert.equal(read({ code: 503, status: "UNAVAILABLE" }), null, "not a quota refusal");
	assert.deepEqual(read({ code: 503 }, { status: 429 }), { googleQuota: "short" }, "the answer's status says 429");
	assert.deepEqual(read(status([quotaFailure(MONTHLY)]), { retryAfter: 600 }), { googleQuota: "allowance", resetAt: NOW + 600 * SECOND });
	assert.deepEqual(read(status([quotaFailure(violation("GenerateRequestsPerMonthPerUser"))])), { googleQuota: "allowance" }, "no limit named: pi's allowance too");
	// A zero limit as pi reads one (`Number` of a string that is not blank), so every spelling pi takes as 0 cools the model
	// alone and never pauses the connection.
	for (const zero of [0, -0, "0", " 0 ", "00", "0.0", "0x0", "0e0", "+0", "-0"]) assert.deepEqual(read(status([quotaFailure(violation("GenerateRequestsPerMonthPerUser", zero))])), { googleQuota: "not-on-plan" }, JSON.stringify(zero));
	for (const notZero of ["", "  ", "zero", null, true, "1", "0x1", "Infinity"]) assert.deepEqual(read(status([quotaFailure(violation("GenerateRequestsPerMonthPerUser", notZero))])), { googleQuota: "allowance" }, JSON.stringify(notZero));
	// pi reads the first QuotaFailure alone (`details.find`): a later one is never read, whatever it says.
	assert.deepEqual(read(status([quotaFailure(violation("PerMinute", "0")), quotaFailure(MONTHLY)])), { googleQuota: "not-on-plan" });
	assert.deepEqual(read(status([quotaFailure(PER_MINUTE), quotaFailure(MONTHLY)])), { googleQuota: "short" });
	assert.deepEqual(read(status([{ "@type": ["type.googleapis.com/google.rpc.QuotaFailure"], violations: [PER_MINUTE] }, quotaFailure(MONTHLY)])), { googleQuota: "short" }, "pi's first is one this does not read: none, never the second");
	// pi throws on a null detail or violation, so it says nothing of the quota, and nothing is read here.
	assert.deepEqual(read(status([null, quotaFailure(MONTHLY)])), { googleQuota: "short" });
	assert.deepEqual(read(status([quotaFailure(MONTHLY), null])), { googleQuota: "short" });
	assert.deepEqual(read(status([quotaFailure(null, MONTHLY)])), { googleQuota: "short" });
	// pi's choice of violation: the first that names the allowance, else the first.
	assert.deepEqual(read(status([quotaFailure(violation("PerMinute", "0"), MONTHLY)])), { googleQuota: "allowance" });
	assert.deepEqual(read(status([quotaFailure(violation("PerMinute", "0"), PER_MINUTE)])), { googleQuota: "not-on-plan" });
	// At most 16 details and 16 violations of each QuotaFailure.
	const filler = Array.from({ length: 16 }, () => ({ "@type": "type.googleapis.com/google.rpc.Help" }));
	assert.deepEqual(read(status([...filler, quotaFailure(MONTHLY)])), { googleQuota: "short" }, "a QuotaFailure past the 16th detail is not read");
	assert.deepEqual(read(status([quotaFailure(...Array.from({ length: 16 }, () => PER_MINUTE), MONTHLY)])), { googleQuota: "short" }, "a 17th violation is not read");
	// Own fields only: a parsed body is the provider's.
	assert.equal(read(Object.create(status([quotaFailure(MONTHLY)]))), null);
	assert.deepEqual(read(status([Object.assign(Object.create({ "@type": "type.googleapis.com/google.rpc.QuotaFailure" }), { violations: [MONTHLY] })])), { googleQuota: "short" });
	// A generic upgrade hint alone still cannot pause the plan.
	assert.deepEqual(read(status([], "Rate limit exceeded for model gemini-4-hydrogen (limit: 0 requests per month). Please upgrade your tier.")), { googleQuota: "short" });
});

test("issue #1778: the refusal of a live account whose month was used up is the allowance, and its retry of 30 seconds is no reset", async () => {
	// As it came on 2026-12-30: no detail, no quota id and no status, a code pi-dispatch does not know, and a Retry-After two days short of the month's end.
	const answer = new Response(JSON.stringify({ error: { message: `${MONTHLY_MESSAGE} Switch to a Gemini API key (https://aistudio.google.com/apikey) or wait for it to reset.`, code: "too_many_requests" } }), { status: 429, headers: { "content-type": "application/json; charset=UTF-8", "retry-after": "30" } });
	assert.deepEqual(await googleInteractionsFailureFromResponse(answer, { now }), { googleQuota: "allowance" });
});

test("issue #1397: a plan 429 is read from a clone, within 64 KiB, in pi's three shapes, and a header date is no Retry-After", async () => {
	const body = JSON.stringify({ error: status([quotaFailure(MONTHLY)]) });
	const answer = new Response(body, { status: 429, headers: { "retry-after": "900" } });
	assert.deepEqual(await googleInteractionsFailureFromResponse(answer, { now }), { googleQuota: "allowance", resetAt: NOW + 900 * SECOND });
	assert.equal(await answer.text(), body, "a clone was read: the body is still there for pi");
	assert.deepEqual(await googleInteractionsFailureFromResponse(new Response(body, { status: 429, headers: { "retry-after": new Date(NOW + 3_600_000).toUTCString() } }), { now }), { googleQuota: "allowance" }, "pi reads only a number there");
	assert.deepEqual(await googleInteractionsFailureFromResponse(new Response(`: comment\r\nevent: error\r\ndata: ${body}\r\n\r\n`, { status: 429 }), { now }), { googleQuota: "allowance" }, "an SSE frame with CRLF lines");
	assert.equal(await googleInteractionsFailureFromResponse(new Response(body, { status: 503 }), { now }), null, "only a 429");
	assert.equal(await googleInteractionsFailureFromResponse(new Response(JSON.stringify({ error: status([], "m".repeat(65_536)) }), { status: 429 }), { now }), null, "past 64 KiB: not read");
	assert.equal(await googleInteractionsFailureFromResponse(new Response("event: error\n\n", { status: 429 }), { now }), null);
	// The details are read only beside a string message, as pi reads them.
	for (const message of [undefined, 42, null, ["x"], { text: WORDS }]) {
		const error = { code: 429, status: "RESOURCE_EXHAUSTED", ...(message === undefined ? {} : { message }), details: [quotaFailure(MONTHLY)] };
		assert.deepEqual(await googleInteractionsFailureFromResponse(new Response(JSON.stringify({ error }), { status: 429, headers: { "retry-after": "900" } }), { now }), { googleQuota: "short", resetAt: NOW + 900 * SECOND }, JSON.stringify(message));
	}
	assert.deepEqual(await googleInteractionsFailureFromResponse(new Response(JSON.stringify({ error: status([quotaFailure(MONTHLY)], "") }), { status: 429 }), { now }), { googleQuota: "allowance" }, "an empty string is a string");
});

test("issue #1397: the plan's code is pi-dispatch's own: one closed list, signed only for an allowance route, never read from a body", async () => {
	assert.equal(SUBSCRIPTION_QUOTA_CODES.at(-1), PLAN_ALLOWANCE_CODE);
	// No provider's error body gives it, ChatGPT's and Claude's included.
	assert.equal(await subscriptionFailureFromResponse(new Response(JSON.stringify({ error: { code: PLAN_ALLOWANCE_CODE, resets_at: NOW / 1000 + 3600 } }), { status: 429 }), { now }), null);
	assert.deepEqual(await subscriptionFailureFromResponse(new Response(JSON.stringify({ error: { code: "usage_limit_reached" } }), { status: 429 }), { now }), { subscriptionCode: "usage_limit_reached" });
	// Classification: the allowance with the plan's code and provider, or the model's used-up quota alone.
	const terminal = { role: "assistant", stopReason: "error", errorMessage: `429 ${WORDS}` };
	assert.deepEqual(classifyProviderFailure(terminal, { status: 429, googleQuota: "allowance", ...PLAN, resetAt: NOW + DAY }), { kind: "quota-exhausted", ...PLAN, resetAt: NOW + DAY });
	assert.deepEqual(classifyProviderFailure(terminal, { status: 429, googleQuota: "allowance" }), { kind: "quota-exhausted" });
	assert.deepEqual(classifyProviderFailure(terminal, { status: 429, googleQuota: "not-on-plan", resetAt: NOW + DAY }), { kind: "quota-exhausted" }, "no reset: the model is not on the plan");
	assert.deepEqual(classifyProviderFailure(terminal, { status: 429, googleQuota: "allowance", subscriptionCode: "usage_limit_reached", subscriptionProvider: PROVIDER }), { kind: "quota-exhausted" }, "another code is not the allowance's");
	// The same answer on another provider of the api (an overlay's) cools that model: it has no connection to pause.
	class Runtime {
		streamSimple(_model, _context, options) {
			const done = options.fetch("https://gemini.example/v1beta/interactions:createPerUserQuota").then(() => ({ ...terminal }));
			return { result: () => done };
		}
	}
	const observer = installProviderFailureObserver({ ModelRuntime: Runtime, now, fetch: async () => refusal("object", status([quotaFailure(MONTHLY)]), { retryAfter: "600" })() });
	try {
		const result = await new Runtime().streamSimple({ provider: "my-gemini", api: "google-interactions" }, {}, {}).result();
		assert.deepEqual(observer.failure(result), { kind: "quota-exhausted", resetAt: NOW + 600 * SECOND });
	} finally { observer.uninstall(); }
});
