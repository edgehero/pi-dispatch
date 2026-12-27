/** Measured, closed failover evidence (issue #716). No provider text or headers leave this module. */
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
export const FAILURE_KINDS = Object.freeze(["rate-limited", "quota-exhausted", "overloaded", "context-overflow"]);
export const MAX_RESET_MS = 6 * 60 * 60 * 1000;
// The pinned HTTP adapters whose per-call fetch this observer wraps. Bedrock takes none. pi's two Google adapters take
// one since pi 1.6.0 (up to 1.5.2 they threw on it) and always hand @google/genai a fetch; measured through this observer
// for issue #1069 (GOOGLE_APIS below), so they are in. pi 1.9.0's google-interactions calls `options.fetch ??
// globalThis.fetch` itself (issue #1397, GOOGLE_PLAN_API below).
const FETCH_APIS = new Set(["anthropic-messages", "openai-completions", "openai-responses", "azure-openai-responses", "google-generative-ai", "google-vertex", "google-interactions"]);
/**
 * The two Google apis (issue #1069). Measured offline through pi's real adapters and @google/genai with Google's
 * documented error answers: the per-call fetch sees each attempt's status, and pi's terminal message is the error body
 * itself (a 429 reads `{"error":{"code":429,...,"status":"RESOURCE_EXHAUSTED","details":[...]}}`, a stream's error
 * event `got status: RESOURCE_EXHAUSTED. {...}`). The text rule below reads RESOURCE_EXHAUSTED as a used-up quota with
 * no reset, so every Google 429, a per-minute limit with a retry delay of seconds included, cooled its model down for
 * the longest cooldown. Google says when to retry in the body, not a header: `google.rpc.RetryInfo.retryDelay`, a
 * protobuf Duration such as "37s", beside a `google.rpc.QuotaFailure` whose quota ids say whether the limit is per day.
 * So a Google 429 (and a stream's RESOURCE_EXHAUSTED event) is read for those two details alone (googleEvidence).
 */
const GOOGLE_APIS = new Set(["google-generative-ai", "google-vertex"]);
/**
 * The Google AI Ultra plan's api (pi 1.9.0, issue #1397). It is not one of GOOGLE_APIS: pi talks to the plan's endpoint
 * itself, with its own reading of Google's answers (`api/google-interactions-errors.js`), and a 429 there is one of three
 * things pi tells apart: a per-minute limit, which pi retries; the plan's monthly allowance, one pool every plan model
 * shares; or a model the plan does not include. pi keeps only Google's message and a hint on the terminal message
 * (`429 <message> <hint>`), which the bare `429` text rule read as a used-up quota with no reset, all three alike. So a
 * 429 on this api, and an error event in its 200 stream, are read for Google's details and one exact monthly refusal (googleInteractionsEvidence).
 */
const GOOGLE_PLAN_API = "google-interactions";
// pi 1.10.0's classifyRateLimit recognizes the monthly refusal even without a QuotaFailure. A short
// Retry-After can accompany it. Match only the measured error's first sentence, never the terminal
// message (which can include hints added by pi), the model output or a replayed log line.
const GOOGLE_PLAN_MONTHLY = "You've reached your monthly Google AI Ultra allowance in third-party apps.";
/**
 * The closed subscription quota codes, exported so the worker's copy (worker/src/model-failover-protocol.mjs) is pinned to
 * this list. The two `subscription_sharing_*_limit_exceeded` codes are a ChatGPT subscription's own usage limit and a
 * Business workspace's per-user limit (issue #960): pi-ai lists exactly that pair as non-retryable account limits
 * (`utils/retry.js`). The retryable `subscription_sharing_usage_unavailable` and `subscription_sharing_user_unavailable`
 * are a passing outage, not a quota, and stay out, so they can never pause a connection.
 */
export const SUBSCRIPTION_QUOTA_CODES = Object.freeze(["usage_limit_reached", "usage_not_included", "rate_limit_exceeded", "quota_exhausted", "subscription_sharing_usage_limit_exceeded", "subscription_sharing_workplace_individual_usage_limit_exceeded", "plan_allowance_exhausted"]);
const SUBSCRIPTION_CODES = new Set(SUBSCRIPTION_QUOTA_CODES);
/**
 * The plan allowance's code (issue #1397), the last of SUBSCRIPTION_QUOTA_CODES. Google names no code for the allowance;
 * this is pi-dispatch's own name for what googleInteractionsEvidence reads from Google's QuotaFailure, signed only for a
 * route with an allowance (subscription-routes.mjs `quota.allowance`). No provider's error body can give it: a body that
 * names it is not read as a code (subscriptionEvidence).
 */
export const PLAN_ALLOWANCE_CODE = "plan_allowance_exhausted";
/**
 * Which providers' answers are read for subscription evidence, and how, is their route's (subscription-routes.mjs, issue
 * #1397): the error body of every route provider with no shared allowance is read for a closed code; a 429 on a route
 * whose quota is its usage read (`quota.usage`, Claude's) is marked with the provider, so the worker reads that usage
 * again; a route whose codes may come inside a 200 event stream (`quota.events`, ChatGPT's) has that stream read on its
 * own api; and a route whose models share one allowance (`quota.allowance`, the Google AI Ultra plan's) is read from
 * Google's structured answer instead (googleInteractionsEvidence, planAllowance).
 */
const routeOf = (provider) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? subscriptionRoute(provider) : null);
const throttleMarked = (provider) => routeOf(provider)?.quota.usage === true;
const eventCodes = (model) => routeOf(model?.provider)?.quota.events === true && model.api === subscriptionRoute(model.provider).api;
/**
 * The plan's code and provider for an allowance googleInteractionsEvidence read (issue #1397), or nothing: only on a route
 * whose models share an allowance (`quota.allowance`), on its own api. An allowance read on any other provider of the api
 * (an overlay's) stays the model's used-up quota, with no connection to pause.
 */
const planAllowance = (model, found) => (found?.googleQuota === "allowance" && routeOf(model?.provider)?.quota.allowance && model.api === subscriptionRoute(model.provider).api ? { subscriptionCode: PLAN_ALLOWANCE_CODE, subscriptionProvider: model.provider } : {});
/** The most one server-sent event's data may hold before the stream reader below stops buffering it. */
export const SSE_FRAME_CAP = 65_536;
/**
 * The egress proxy's refusal of a CONNECT (undici's ProxyAgent, `lib/dispatcher/proxy-agent.js`). The status in it is the
 * proxy's, never the provider's: the request did not reach the provider. Since pi 1.5.2 (pi-ai `utils/error-body.js`
 * `withCauseDetail`) a connection failure's message carries its deepest cause, so this text now reaches the patterns
 * below, where a 502 or 429 in it read as the model being overloaded or out of quota, a cooldown and a failover that
 * pi 1.5.0's bare "Connection error." never caused. It is cut from the text first, on every api.
 */
const PROXY_TUNNEL_REFUSAL = /Proxy response \(\d{3}\) !== 200 when HTTP Tunneling/g;

/** Inspect only bounded structured error fields. Provider prose cannot create a persistent subscription pause. */
export async function subscriptionFailureFromResponse(response, { now = Date.now } = {}) {
	if (response.status !== 429) return null;
	const body = await readErrorBody(response);
	return body === null ? null : subscriptionEvidence(body?.error, now);
}

/**
 * A Google 429's two details (issue #1069, GOOGLE_APIS), read from a clone of its body within the same bounds as a
 * subscription's, or null: the body did not parse, or it was too large or too slow.
 */
export async function googleFailureFromResponse(response, { now = Date.now } = {}) {
	if (response.status !== 429) return null;
	const body = await readErrorBody(response);
	// Vertex answers some calls with an array of messages; its error is the first one's.
	const error = Array.isArray(body) ? body[0]?.error : body?.error;
	return body === null ? null : googleEvidence(error, now);
}

/** A failed answer's body, parsed from a clone: at most 64 KiB, within 2 s, or null. Never its text elsewhere. */
async function readErrorBody(response) {
	const text = await readBoundedText(response);
	if (text === null) return null;
	try { return JSON.parse(text); } catch { return null; }
}

/** A failed answer's body text, read from a clone: at most 64 KiB, within 2 s, or null. Never kept or passed on. */
async function readBoundedText(response) {
	if (typeof response.clone !== "function") return null;
	let reader;
	let timer;
	try {
		reader = response.clone().body?.getReader();
		if (!reader) return null;
		const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("bounded error read")), 2000); timer.unref?.(); });
		const chunks = [];
		let length = 0;
		while (true) {
			const chunk = await Promise.race([reader.read(), timeout]);
			if (chunk.done) break;
			length += chunk.value.byteLength;
			if (length > 65_536) return null;
			chunks.push(chunk.value);
		}
		return Buffer.concat(chunks).toString("utf8");
	} catch { return null; }
	finally { clearTimeout(timer); try { void reader?.cancel().catch(() => {}); } catch {} }
}

/** A protobuf Duration as Google writes it in JSON ("37s", "0.5s"): whole seconds and up to nine decimals. */
const GOOGLE_DURATION = /^(\d{1,9})(?:\.(\d{1,9}))?s$/;

/**
 * The closed evidence of one Google error object (issue #1069), or null when it is not a used-up quota (code 429 or
 * status RESOURCE_EXHAUSTED). `googleQuota` is "daily" when any QuotaFailure violation's quota id names a per-day quota
 * (Google's ids read `...PerDay...`), with no reset: classifyProviderFailure keeps none for it, a header's included,
 * since a retry delay of seconds on a daily quota would bring the model back long before the quota does. Otherwise it
 * is "short", with `resetAt` from the first RetryInfo
 * `retryDelay` that parses, is above 0 and is at most MAX_RESET_MS away. Only these two details are read: never the
 * message, never another field.
 */
export function googleEvidence(error, now) {
	if (error === null || typeof error !== "object" || Array.isArray(error)) return null;
	if (ownField(error, "code") !== 429 && ownField(error, "status") !== "RESOURCE_EXHAUSTED") return null;
	const typed = googleDetails(error);
	const violations = typed("google.rpc.QuotaFailure").flatMap((detail) => (Array.isArray(ownField(detail, "violations")) ? ownField(detail, "violations").slice(0, 16) : []));
	if (violations.some((violation) => typeof ownField(violation, "quotaId") === "string" && /PerDay/.test(ownField(violation, "quotaId")))) return { googleQuota: "daily" };
	const delay = retryDelayMs(typed("google.rpc.RetryInfo"));
	return delay === null ? { googleQuota: "short" } : { googleQuota: "short", resetAt: now() + delay };
}

/** At most 16 own `details` entries of a Google error object, and a picker of those whose `@type` ends with a suffix. */
function googleDetails(error) {
	const details = Array.isArray(ownField(error, "details")) ? ownField(error, "details").slice(0, 16) : [];
	return (suffix) => details.filter((detail) => typeof ownField(detail, "@type") === "string" && ownField(detail, "@type").endsWith(suffix));
}

/** The first RetryInfo `retryDelay` that parses, is above 0 and at most MAX_RESET_MS, in milliseconds, or null. */
function retryDelayMs(retryInfos) {
	for (const detail of retryInfos) {
		const delay = ownField(detail, "retryDelay");
		const match = typeof delay === "string" ? GOOGLE_DURATION.exec(delay) : null;
		if (match === null) continue;
		const ms = Number(match[1]) * 1000 + Math.ceil(Number(`0.${match[2] ?? "0"}`) * 1000);
		if (ms > 0 && ms <= MAX_RESET_MS) return ms;
	}
	return null;
}

/**
 * The quota ids pi reads as the plan's allowance (google-interactions-errors.js `isAllowance`): a monthly, 30-day, weekly
 * or daily quota. Matched as pi matches them, anywhere in the id.
 */
const GOOGLE_ALLOWANCE_QUOTA_ID = /Month|Per30Days|Week|PerDay/;
/**
 * The shortest `Retry-After`, in seconds, that is a reset rather than Google's short default (pi's `MIN_RESET_SECONDS`,
 * google-interactions-errors.js: Google sends one such as 30 s when it has no reset time).
 */
export const GOOGLE_PLAN_RESET_MIN_SECONDS = 300;
/** The furthest an allowance's reset may be, the worker's evidence bound (subscription-quota.mjs `resetFutureMs`). */
const ALLOWANCE_RESET_MAX_MS = 32 * 86_400_000;

/** A numeric `Retry-After`, in seconds, or null. A date in it is not read: pi reads only a number there. */
function retryAfterSeconds(headers) {
	const raw = typeof headers?.get === "function" ? headers.get("retry-after") : headers?.["retry-after"];
	return typeof raw === "string" && /^\d{1,10}(?:\.\d{1,9})?$/.test(raw.trim()) ? Number(raw.trim()) : null;
}

/**
 * A QuotaFailure violation's `quotaValue`, an int64 that JSON carries as a number or a string, read as pi reads it
 * (google-interactions-errors.js `parseErrorBody`): a number, or a string that is not blank through `Number`, so "0.0",
 * "0x0", "0e0" and "+0" are 0 as they are to pi; anything else, or a value that is not finite, is NaN.
 */
function quotaValueOf(violation) {
	const value = ownField(violation, "quotaValue");
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : NaN;
	return Number.isFinite(number) ? number : NaN;
}

/**
 * The QuotaFailure violations pi reads (google-interactions-errors.js `parseErrorBody`), at most 16 of them, or none: pi
 * reads the FIRST detail whose `@type` ends with `google.rpc.QuotaFailure` and no other, so a later one is never read here
 * either, and one pi picks that is not a plain object with that type as its own string, or that lies past the first 16
 * details, gives none. pi throws on a null detail or violation (`d["@type"]`, `v.quotaId`) and says nothing of the quota,
 * so a body holding one gives none too. Reading less than pi only ever pauses less.
 */
function piViolations(error) {
	const details = Array.isArray(ownField(error, "details")) ? ownField(error, "details") : [];
	const missing = (value) => value === null || value === undefined;
	if (details.some(missing)) return [];
	const first = details.findIndex((detail) => String(detail["@type"]).endsWith("google.rpc.QuotaFailure"));
	if (first === -1 || first >= 16 || googleDetails(error)("google.rpc.QuotaFailure")[0] !== details[first]) return [];
	const violations = ownField(details[first], "violations");
	return Array.isArray(violations) && !violations.some(missing) ? violations.slice(0, 16) : [];
}

/**
 * The closed evidence of one error object of the Google AI Ultra plan (issue #1397, GOOGLE_PLAN_API), or null when it is
 * not a quota refusal (no 429 status, no code 429, no status RESOURCE_EXHAUSTED). It reads what pi's own classifier
 * reads of a 429 (google-interactions-errors.js `classifyRateLimit`), with a narrower rule for the message: the
 * violations of the first QuotaFailure, as pi reads them (piViolations), the first RetryInfo of at most 16 `details`, and
 * a numeric `Retry-After` the caller read (`retryAfter`, seconds; none in a stream). The violation read is pi's: the first
 * of those whose quota id names the allowance, else the first. Never more than pi: where pi's message rules make a
 * monthly violation a model outside the plan (a "limit: 0" in its words, a tier-upgrade text with no retry), this reads
 * the violation alone, a residual named in INT-RUNNER-EXIT-CODE-PROTOCOL.
 * - Its `quotaValue` is 0: the model is not on the plan, `not-on-plan`, with no reset. Only that model is used up.
 * - Its quota id or the exact monthly sentence names the allowance: `allowance`, with a reset only from a
 *   `Retry-After` of at least GOOGLE_PLAN_RESET_MIN_SECONDS (cut at 32 days); a shorter one is Google's default, no reset.
 * - Otherwise a `Retry-After` of at least that long is a limit until then, `short` with that reset cut at six hours; a
 *   shorter wait is a per-minute limit, `short`, until the first RetryInfo `retryDelay` that parses (as googleEvidence
 *   reads one), else until the `Retry-After`, else with no reset.
 */
export function googleInteractionsEvidence(error, { status = null, retryAfter = null, now = Date.now } = {}) {
	if (error === null || typeof error !== "object" || Array.isArray(error)) return null;
	if (status !== 429 && ownField(error, "code") !== 429 && ownField(error, "status") !== "RESOURCE_EXHAUSTED") return null;
	const typed = googleDetails(error);
	const violations = piViolations(error);
	const allowance = (violation) => typeof ownField(violation, "quotaId") === "string" && GOOGLE_ALLOWANCE_QUOTA_ID.test(ownField(violation, "quotaId"));
	const violation = violations.find(allowance) ?? violations[0];
	if (violation !== undefined && quotaValueOf(violation) === 0) return { googleQuota: "not-on-plan" };
	const at = now();
	const wait = Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : null;
	const reset = wait !== null && wait >= GOOGLE_PLAN_RESET_MIN_SECONDS * 1000;
	const message = ownField(error, "message");
	const monthly = typeof message === "string" && (message === GOOGLE_PLAN_MONTHLY || message.startsWith(GOOGLE_PLAN_MONTHLY + " "));
	if (monthly || (violation !== undefined && allowance(violation))) return { googleQuota: "allowance", ...(reset ? { resetAt: Math.ceil(at + Math.min(wait, ALLOWANCE_RESET_MAX_MS)) } : {}) };
	if (reset) return { googleQuota: "short", resetAt: Math.ceil(at + Math.min(wait, MAX_RESET_MS)) };
	const delay = retryDelayMs(typed("google.rpc.RetryInfo"));
	if (delay !== null) return { googleQuota: "short", resetAt: at + delay };
	return { googleQuota: "short", ...(wait > 0 ? { resetAt: Math.ceil(at + wait) } : {}) };
}

/**
 * A Google AI Ultra 429's evidence (issue #1397), read from a clone of its body within readBoundedText's bounds, or null:
 * not a 429, or a body that is too large, too slow or none of pi's three shapes. pi's shapes
 * (google-interactions-errors.js `parseErrorBody`): a JSON object, a JSON array of `google.rpc.Status` objects whose first
 * is read (a 401 and a gateway's 403), and an SSE `event: error` frame whose first `data:` line holds one.
 */
export async function googleInteractionsFailureFromResponse(response, { now = Date.now } = {}) {
	if (response.status !== 429) return null;
	const text = await readBoundedText(response);
	if (text === null) return null;
	const trimmed = text.trim();
	const json = /^[[{]/.test(trimmed) ? trimmed : trimmed.split("\n").find((line) => line.startsWith("data:"))?.slice(5).trim();
	let parsed;
	try { parsed = JSON.parse(json ?? ""); } catch { return null; }
	const error = ownField(Array.isArray(parsed) ? parsed[0] : parsed, "error");
	if (error === null || typeof error !== "object" || Array.isArray(error)) return null;
	// pi reads the details only beside a string `message` (`parseErrorBody`); without one it reads none, and a 429 is then
	// its per-minute limit, so ignore the details when that field is missing or malformed.
	return googleInteractionsEvidence(typeof ownField(error, "message") === "string" ? error : {}, { status: 429, retryAfter: retryAfterSeconds(response.headers), now });
}

/** What an `errorOf` answers for an event after which the caller reads no further (sseErrorReader). */
const END_OF_READING = Symbol("end of reading");

/**
 * The error a Google AI Ultra stream event fails the call with, or null, or END_OF_READING (issue #1397), each as pi reads
 * the stream (google-interactions.js, its loop and StepConverter `handle`): pi fails a call on exactly the event whose
 * data's `event_type` is `error`, ignores every other, and reads nothing after `interaction.completed`, where its loop
 * stops, or after data that is `null`, on which `handle` throws. An error event after either is never read here.
 */
function planEventError(_event, data) {
	if (data === null || (typeof data === "object" && !Array.isArray(data) && data.event_type === "interaction.completed")) return END_OF_READING;
	return typeof data === "object" && !Array.isArray(data) && data.event_type === "error" ? ownField(data, "error") ?? {} : null;
}


/**
 * What a provider's refusal of an API key's call is for certain (issue #1606), the exit line's `providerRefusal`, one closed word beside
 * `providerFailure`, whose shape older workers hold closed. The worker's list is model-failover-protocol.mjs' `PROVIDER_REFUSALS`,
 * pinned equal by a test:
 *   - `balance-exhausted`: the prepaid balance behind the key is used up, in the provider's own documented code or words. No wait mends it;
 *   - `key-refused`: a 401, the key itself;
 *   - `access-refused`: a 403, which may be one model, a region or a gateway.
 * Any other refusal has none, and says nothing for certain: a 429 with no code may be a throttle.
 */
export const PROVIDER_REFUSALS = Object.freeze(["balance-exhausted", "key-refused", "access-refused"]);
/** OpenAI's documented code of a used-up prepaid balance: a 429, with or without `retry-after`, that waiting does not end. */
const OPENAI_BALANCE_CODE = "credit_balance_exhausted";
/** Anthropic names no code for it, only this sentence (its page on the API credits of a plan), on a 400 and an `invalid_request_error`. */
const ANTHROPIC_BALANCE_WORDING = /^Your credit balance is too low to access the Anthropic API\b/;

/** One structured error object's closed code and its reset, shared by the 429 body and the event stream. Never its message. */
function subscriptionEvidence(error, now) {
	const code = error?.code ?? error?.type;
	if (code === OPENAI_BALANCE_CODE) return { balance: true };
	if (!SUBSCRIPTION_CODES.has(code) || code === PLAN_ALLOWANCE_CODE) return null;
	const rawReset = error?.resets_at ?? error?.reset_at;
	const resetAt = typeof rawReset === "number" ? (rawReset < 10_000_000_000 ? rawReset * 1000 : rawReset) : typeof rawReset === "string" ? Date.parse(rawReset) : NaN;
	return { subscriptionCode: code, ...(Number.isSafeInteger(resetAt) && resetAt > now() && resetAt <= now() + 32 * 86_400_000 ? { resetAt } : {}) };
}

/**
 * The error object a server-sent event carries, or null when the event is no failure. The pinned stack fails a call on
 * exactly these, in this order: `event: error` (the openai SDK throws `data.error ?? data`, `core/streaming.js`); ANY
 * other event whose data holds a top-level `error` (the SDK throws `data.error` for every event not named `thread.*`,
 * and for one with no `event:` line); then, on what the SDK hands on, pi-ai's `type: "error"` and `response.failed`
 * (`openai-responses-shared.js` reads `response.error`). `thread.*` events are never thrown on, so they are never read.
 */
function eventError(event, data) {
	if (event === "error") return data !== null && typeof data === "object" ? data.error ?? data : {};
	if (data === null || typeof data !== "object") return null;
	if (data.error) return data.error;
	if (data.type === "error") return data;
	if (data.type === "response.failed") return data.response?.error ?? {};
	return null;
}

/**
 * A pass-through reader of an OpenAI Responses event stream (issue #960). A ChatGPT subscription past its usage limit
 * answers HTTP 200 with the refusal as an event: the SDK throws the event's own object, and pi's message keeps only its
 * prose, so the closed code never reaches the terminal message and the only place to read it is the stream itself.
 *
 * Every chunk is passed on unchanged, AFTER it was read, so `onError` has run before pi sees the event that failed the
 * call. Every event's data is held up to SSE_FRAME_CAP (one past it is dropped as it passes, unread) and parsed as the
 * SDK parses it, so on the events it reads the reading stops where the SDK stops: at the first failing event, at
 * `[DONE]`, at data that is not JSON and at a named event with no data (the SDK parses the empty data and throws).
 * `thread.*` events are dropped as they pass. Any throw in here ends the reading, never the bytes. A pass-through and
 * not `tee()`: a tee buffers everything for the branch nobody reads and keeps the socket open after pi aborts, where
 * this cancels the source when pi cancels, because `pipeThrough` does.
 *
 * `errorOf` says which event fails the call and with what error: the SDK's rule (eventError) by default, and pi's own for
 * the Google AI Ultra plan's stream (planEventError, issue #1397), which also ends the reading where pi's loop ends
 * (END_OF_READING). With `endAtUnread` (the plan's stream), an event this reader drops unread, one past SSE_FRAME_CAP or
 * named `thread.*`, ends the reading as well, since pi reads it and it may be the one pi stops at. So on the plan's stream
 * every stopping rule here only ever reads less than pi does, never more.
 */
function sseErrorReader(onError, errorOf = eventError, { endAtUnread = false } = {}) {
	const decoder = new TextDecoder();
	let line = "";
	let lineSkipped = false;
	let afterCR = false;
	let event = "";
	let data = "";
	let hasData = false;
	let frameSkipped = false;
	let done = false;
	const dispatch = () => {
		const frame = { event, data, hasData, frameSkipped };
		event = ""; data = ""; hasData = false; frameSkipped = false;
		if (frame.frameSkipped) { if (endAtUnread) done = true; return; }
		// The SDK delivers an event once it has a name or data; with a name and no data it parses "" and throws.
		if (!frame.hasData) { if (frame.event !== "") done = true; return; }
		// The SDK stops at its end marker without parsing it.
		if (frame.data === "[DONE]") { done = true; return; }
		// A parse that throws ends the reading (the transform's catch), where the SDK's own parse throws too.
		const error = errorOf(frame.event, JSON.parse(frame.data));
		if (error === null) return;
		done = true;
		if (error !== END_OF_READING) onError(error);
	};
	const endLine = () => {
		const text = line;
		const skipped = lineSkipped;
		line = ""; lineSkipped = false;
		if (skipped) return;
		if (text === "") return dispatch();
		if (text.startsWith(":")) return;
		const colon = text.indexOf(":");
		const field = colon === -1 ? text : text.slice(0, colon);
		const value = colon === -1 ? "" : text.slice(colon + (text[colon + 1] === " " ? 2 : 1));
		if (field === "event") {
			event = value;
			if (value.startsWith("thread.")) { frameSkipped = true; data = ""; }
		} else if (field === "data" && !frameSkipped) {
			data = hasData ? `${data}\n${value}` : value;
			hasData = true;
			if (data.length > SSE_FRAME_CAP) { frameSkipped = true; data = ""; }
		}
	};
	const feed = (text) => {
		let at = 0;
		if (afterCR && text.startsWith("\n")) at = 1;
		afterCR = false;
		// The next line feed and carriage return at or after `at`, found once per chunk and again only once passed, so a
		// chunk of many lines is not scanned to its end for each (-1: none left in this chunk).
		let lf = -2;
		let cr = -2;
		while (at < text.length && !done) {
			if (lf !== -1 && lf < at) lf = text.indexOf("\n", at);
			if (cr !== -1 && cr < at) cr = text.indexOf("\r", at);
			const end = lf === -1 ? cr : cr === -1 ? lf : Math.min(lf, cr);
			const stop = end === -1 ? text.length : end;
			if (!lineSkipped && stop > at) {
				// Every line of a dropped event but its closing blank one is dropped at once, never held or re-read; a line
				// past the cap is dropped, and when it is data its event goes with it. The check reads the line once.
				if (frameSkipped) { lineSkipped = true; line = ""; }
				else if (line.length + (stop - at) > SSE_FRAME_CAP + 16) {
					if (`${line.slice(0, 5)}${text.slice(at, at + 5)}`.startsWith("data")) { frameSkipped = true; data = ""; }
					lineSkipped = true; line = "";
				} else line += text.slice(at, stop);
			}
			if (end === -1) break;
			if (text[end] === "\r") {
				if (end + 1 === text.length) afterCR = true;
				else if (text[end + 1] === "\n") { endLine(); at = end + 2; continue; }
			}
			endLine();
			at = end + 1;
		}
	};
	return new TransformStream({
		transform(chunk, controller) {
			if (!done) try { feed(decoder.decode(chunk, { stream: true })); } catch { done = true; }
			controller.enqueue(chunk);
		},
		// The SDK delivers an event whose stream ended without the closing blank line, so this does too.
		flush() {
			if (!done) try { feed(decoder.decode()); if (!done) { endLine(); if (!done) dispatch(); } } catch { done = true; }
		},
	});
}

export function resetFromHeaders(headers, now, maxResetMs = MAX_RESET_MS) {
	const read = (name) => typeof headers?.get === "function" ? headers.get(name) : headers?.[name];
	const candidates = [];
	const retry = read("retry-after");
	if (typeof retry === "string" && retry.trim()) {
		const seconds = /^\d+(?:\.\d+)?$/.test(retry.trim()) ? Number(retry) : null;
		const value = seconds === null ? Date.parse(retry) : now + seconds * 1000;
		if (Number.isFinite(value) && value > now) candidates.push(value);
	}
	for (const name of ["anthropic-ratelimit-requests-reset", "anthropic-ratelimit-tokens-reset"]) {
		const raw = read(name);
		const value = typeof raw === "string" ? Date.parse(raw) : NaN;
		if (Number.isFinite(value) && value > now) candidates.push(value);
	}
	return candidates.length ? Math.min(Math.ceil(Math.max(...candidates)), now + maxResetMs) : null;
}

// Explicit parameter and credential wordings: a message holding one is never quota evidence, whatever else it says.
const PARAMETER_OR_AUTH_WORDING = /invalid_api_key|authentication_error|unauthorized|invalid[_ ]parameter|unsupported[_ ]parameter/;

/**
 * The wordings of a provider's spending-limit refusal under a 403, each the start of the provider's own error message
 * and close to what was measured (issue #1106). OpenRouter answers both before any work is done, so a refused call costs
 * nothing:
 * - its workspace budget, measured 2026-11-26 on both of its apis: through pi-ai's openai-completions as
 *   `403: {"message":"Workspace monthly budget of $50.00 exceeded. Contact your org admin. ...","code":403,...}`, and
 *   through anthropic-messages as `403 {"type":"error","error":{"type":"permission_error","message":"Workspace monthly
 *   budget of $50.00 exceeded. ..."},...}`; the interval word and the amount are values, the rest is the measured
 *   sentence;
 * - its per-key credit limit, "Key limit exceeded".
 * Any other spending-limit wording under a 403 stays a credential refusal, a named residual of
 * INT-RUNNER-EXIT-CODE-PROTOCOL.
 */
const SPEND_LIMIT_403_WORDING = [/^Workspace [a-z]+ budget of \$\d[\d,]*(?:\.\d+)? exceeded\./, /^Key limit exceeded\b/];

/**
 * How pi's message begins for a 403 that carried a JSON body, the two forms measured: pi-ai's unprefixed
 * `<status>: <body>` (utils/error-body.js `formatProviderError`, openai-completions) and the Anthropic SDK's
 * `<status> <body>` (anthropic-messages, which pi-ai passes on as it is). The credential rule's shape reads both.
 */
const STATUS_403_WITH_BODY = /^403:? (?=\{)/;

/** An own field of a plain object, else undefined: a parsed body is the provider's, so nothing inherited is read. */
const ownField = (value, key) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : undefined);

/**
 * True when a terminal error is a provider's refusal for a spending limit that is reached (issue #1106): a used-up
 * quota, not a refused credential, so the runner's outcome (outcome.mjs `providerAuthRefused`) and its failover evidence
 * (`classifyProviderFailure` below) both ask this one function and cannot disagree. Never throws.
 *
 * The status is the one the observer measured when there is one (`measured.status`): a 402 (Payment Required) is a
 * spending limit whatever its body says, and any other status but 403 is not one. A 403 is one only when pi's message
 * is the status and a JSON body (`STATUS_403_WITH_BODY`) whose top-level `message`, or whose `error.message`, begins
 * with a measured wording above. The wording decides, never an error type: Anthropic's own `permission_error` and
 * OpenRouter's budget refusal share the type, and only the second is a spending limit. The body is PARSED, never
 * byte-matched, so key order cannot matter and a wording quoted inside another field does not count. With no measured
 * status (an api the observer does not wrap), the `403` that begins pi's message is the status, as the credential rule
 * already reads it. An explicit credential or parameter wording anywhere in the message wins: such a message is never a
 * spending limit.
 */
export function providerSpendLimit(terminal, measured = null) {
	const text = typeof terminal?.errorMessage === "string" ? terminal.errorMessage : "";
	if (measured?.connection === true || PARAMETER_OR_AUTH_WORDING.test(text.toLowerCase())) return false;
	const status = Number.isInteger(measured?.status) ? measured.status : null;
	if (status === 402) return true;
	const head = STATUS_403_WITH_BODY.exec(text);
	if ((status !== null && status !== 403) || head === null) return false;
	let body;
	try {
		body = JSON.parse(text.slice(head[0].length));
	} catch {
		return false;
	}
	return [ownField(body, "message"), ownField(ownField(body, "error"), "message")].some((message) => typeof message === "string" && SPEND_LIMIT_403_WORDING.some((wording) => wording.test(message)));
}

/** The answers that refuse a call before any of it is worked on: a 401, a 402, a 403 and a 429. */
const REFUSING_STATUSES = Object.freeze([401, 402, 403, 429]);

/**
 * Whether the provider refused a whole call (issue #1606), so that nothing of it can be billed: `message` is how pi ended it, `answers` the status
 * of every request that was sent for it, null for one that was lost, and `measured` the last one's evidence. Each has to be a refusal, or a 400 with
 * Anthropic's sentence on a used-up balance. An event stream that ended in a refusal had begun, and a 5xx or a lost answer may hide work that was done.
 */
export function callRefused(message, measured, answers) {
	if (message?.stopReason !== "error" || answers.length === 0 || (Array.isArray(message.content) && message.content.length > 0)) return false;
	if (answers.every((status) => REFUSING_STATUSES.includes(status))) return true;
	return answers.length === 1 && answers[0] === 400 && providerRefusalOf(message, measured) === "balance-exhausted";
}

/** The status at the start of pi's message for an error with a JSON body, in the two forms STATUS_403_WITH_BODY names. */
const STATUS_WITH_BODY = /^\d{3}:? (?=\{)/;

/** The exit line's `providerRefusal` for the message a run ended on, or null. `refused` whether it ended as a refused credential. Never throws. */
export function providerRefusalOf(terminal, measured = null, { refused = false } = {}) {
	if (terminal?.stopReason !== "error" || measured?.connection === true) return null;
	const text = typeof terminal.errorMessage === "string" ? terminal.errorMessage : "";
	if (refused) {
		const status = Number.isInteger(measured?.status) ? measured.status : Number(/^(?:[A-Za-z ]+ API error \()?(40[13])\b/.exec(text)?.[1]);
		return status === 401 ? "key-refused" : status === 403 ? "access-refused" : null;
	}
	if (measured?.balance === true) return "balance-exhausted";
	const head = terminal.provider === "anthropic" ? STATUS_WITH_BODY.exec(text) : null;
	if (head === null) return null;
	try {
		const message = ownField(ownField(JSON.parse(text.slice(head[0].length)), "error"), "message");
		return typeof message === "string" && ANTHROPIC_BALANCE_WORDING.test(message) ? "balance-exhausted" : null;
	} catch { return null; }
}

export function classifyProviderFailure(terminal, measured = null) {
	if (terminal?.stopReason !== "error" || (terminal.role !== undefined && terminal.role !== "assistant")) return null;
	// A request on an api whose fetch the observer wraps that got no HTTP answer at all (the connection, the egress
	// proxy's tunnel or a timeout failed) is no evidence about the model, whatever pi's message says of the cause.
	if (measured?.connection === true) return null;
	const text = typeof terminal.errorMessage === "string" ? terminal.errorMessage.replace(PROXY_TUNNEL_REFUSAL, "") : "";
	// Bedrock cannot take our fetch seam. Its pinned adapter supplies HTTP status in this diagnostic;
	// use only that number, never the request id or other provider text it carries.
	const diagnostic = Array.isArray(terminal.diagnostics) ? terminal.diagnostics.findLast((d) => d?.type === "bedrock_response_failure" && Number.isInteger(d.details?.status) && d.details.status >= 100 && d.details.status <= 599) : null;
	const status = measured?.status ?? diagnostic?.details.status;
	// Explicit parameter/auth errors win over any incidental quota wording in a request's diagnostics.
	if (PARAMETER_OR_AUTH_WORDING.test(text.toLowerCase())) return null;
	// Issue #1106: a provider's spending limit is a used-up quota, under a 403 too, so it is read before the 401/403 rule.
	if (providerSpendLimit(terminal, measured)) return { kind: "quota-exhausted", ...(Number.isSafeInteger(measured?.resetAt) ? { resetAt: measured.resetAt } : {}) };
	if (status === 401 || status === 403) return null;
	// Issue #1069: a Google quota read from its own details, before the text rule (which reads RESOURCE_EXHAUSTED as a
	// used-up quota with no reset): a daily quota is used up, with no reset whatever delay or header came with it, and a
	// short one with a retry delay is a rate limit until then.
	if (measured?.googleQuota === "daily") return { kind: "quota-exhausted" };
	// Issue #1397: the Google AI Ultra plan's 429 (googleInteractionsEvidence). A model the plan does not include is used up
	// for that model alone, with no reset. The plan's allowance is used up for every plan model, which the plan's code and
	// provider say, so the worker pauses the whole connection; on any other provider of the api it stays the model's.
	if (measured?.googleQuota === "not-on-plan") return { kind: "quota-exhausted" };
	if (measured?.googleQuota === "allowance") return { kind: "quota-exhausted", ...(measured.subscriptionCode === PLAN_ALLOWANCE_CODE && measured.subscriptionProvider ? { subscriptionCode: PLAN_ALLOWANCE_CODE, subscriptionProvider: measured.subscriptionProvider } : {}), ...(Number.isSafeInteger(measured.resetAt) ? { resetAt: measured.resetAt } : {}) };
	if (measured?.googleQuota === "short" && Number.isSafeInteger(measured.resetAt)) return { kind: "rate-limited", resetAt: measured.resetAt };
	// Issue #1606: a balance that is used up has no reset, whatever `retry-after` came with it.
	if (measured?.balance === true) return { kind: "quota-exhausted" };
	if (measured?.subscriptionCode && SUBSCRIPTION_CODES.has(measured.subscriptionCode)) return { kind: "quota-exhausted", subscriptionCode: measured.subscriptionCode, subscriptionProvider: measured.subscriptionProvider, ...(Number.isSafeInteger(measured.resetAt) ? { resetAt: measured.resetAt } : {}) };
	let kind;
	if (/context_length_exceeded|maximum context length|prompt is too long|input is too long|context (?:window|length).{0,48}(?:exceed|overflow)|exceed(?:s|ed)?.{0,48}context (?:window|length)|input token count.{0,64}exceeds/i.test(text)) kind = "context-overflow";
	else if (/insufficient_quota|enforced_spend_limit_reached|quota.?exceeded|quota.?exhausted|ServiceQuotaExceededException|RESOURCE_EXHAUSTED|specified API usage limits|out of budget|billing|spend limit/i.test(text)) kind = "quota-exhausted";
	else if (status === 400 || /\b400\b/.test(text)) return null;
	// Bedrock's pinned adapter preserves these exception prefixes instead of necessarily including HTTP status.
	else if (status === 429 || /rate.?limit|too many requests|TooManyRequestsException|ThrottlingException|throttling error|\b429\b/i.test(text)) kind = measured?.resetAt ? "rate-limited" : "quota-exhausted";
	else if ((status >= 500 && status <= 599) || /overloaded|server_busy|server.?error|service.?(?:is.?)?(?:temporarily.?)?unavailable|model is at capacity|\b529\b|\b50[0234]\b/i.test(text)) kind = "overloaded";
	else return null;
	return { kind, ...(Number.isSafeInteger(measured?.resetAt) ? { resetAt: measured.resetAt } : {}), ...(measured?.status === 429 && throttleMarked(measured?.subscriptionProvider) ? { subscriptionProvider: measured.subscriptionProvider } : {}) };
}

/** Observe the same memoised result as pi without consuming its event iterator or changing stream identity. */
export function installProviderFailureObserver({ ModelRuntime, now = Date.now, fetch = globalThis.fetch, rootSessionId = null }) {
	const messages = new WeakMap();
	// A response this observer already reads, and the evidence objects its reader fills. A nested wrapper (a streamSimple
	// that reaches a wrapped stream with the outer wrapper's fetch) sees that response come back from the outer fetch; it
	// joins the reader instead of piping the bytes through a second one, so each byte is read once and both wrappers'
	// evidence holds the code.
	const reading = new WeakMap();
	/**
	 * The 200 event stream of an OpenAI Responses call, read on its way to pi for a closed subscription code (issue #960),
	 * named for `provider`, a route with `quota.events`.
	 * The reader fills THIS call's evidence object in place, never the `measured` variable: a request pi gave up on and
	 * retried can go on streaming, and its late events must not land on the retry's evidence.
	 */
	const readSubscriptionEvents = (response, evidence, provider) => readStreamErrors(response, evidence, (error) => {
		const subscription = subscriptionEvidence(error, now);
		if (!subscription || subscription.balance) return subscription;
		const fallback = subscription.resetAt ? null : resetFromHeaders(response.headers, now(), 32 * 86_400_000);
		return { ...subscription, subscriptionProvider: provider, ...(fallback === null ? {} : { resetAt: fallback }) };
	});
	/**
	 * The 200 event stream of a Google call, read on its way to pi for a RESOURCE_EXHAUSTED error event (issue #1069):
	 * Google sends a stream's failure as a `data:` frame holding `{"error":{...}}`, which the reader hands on as it hands
	 * on OpenAI's. Only googleEvidence's two details are taken from it.
	 */
	const readGoogleEvents = (response, evidence) => readStreamErrors(response, evidence, (error) => googleEvidence(error, now));
	/**
	 * The 200 event stream of a Google AI Ultra call (issue #1397), read on its way to pi for the event pi fails the call on,
	 * `{"event_type":"error","error":{...}}` (planEventError), up to where pi's loop stops and no further, and only
	 * googleInteractionsEvidence's details taken from it. A stream carries no `Retry-After` of its own, so an allowance read
	 * here has no reset.
	 */
	const readPlanEvents = (response, evidence, model) => readStreamErrors(response, evidence, (error) => {
		const found = googleInteractionsEvidence(error, { now });
		return found === null ? null : { ...found, ...planAllowance(model, found) };
	}, planEventError, { endAtUnread: true });
	/**
	 * A 2xx event stream passed through sseErrorReader, the first failing event's evidence (`found`, or null to ignore it)
	 * merged into THIS call's evidence object in place, and into every nested wrapper's that joins the same response.
	 */
	const readStreamErrors = (response, evidence, found, errorOf = eventError, options = {}) => {
		const joined = reading.get(response);
		if (joined) {
			joined.targets.add(evidence);
			if (joined.found) Object.assign(evidence, joined.found);
			return response;
		}
		if (response.status < 200 || response.status > 299 || !response.body || !/^text\/event-stream\b/i.test(response.headers?.get?.("content-type") ?? "")) return response;
		const state = { targets: new Set([evidence]), found: null };
		const reader = sseErrorReader((error) => {
			const value = found(error);
			if (!value) return;
			state.found = value;
			for (const target of state.targets) Object.assign(target, value);
		}, errorOf, options);
		const read = new Response(response.body.pipeThrough(reader), { status: response.status, statusText: response.statusText, headers: response.headers });
		// The SDK names the url in its debug log; a constructed Response has none of its own.
		try { Object.defineProperty(read, "url", { value: response.url }); } catch {}
		reading.set(read, state);
		return read;
	};
	let nonRootCalls = false;
	const rootStreams = new WeakSet();
	let rootCalls = 0;
	let refusedCalls = 0;
	const originals = new Map();
	const wrappers = new Map();
	for (const method of ["stream", "streamSimple", "streamDeferred"]) {
		const original = ModelRuntime?.prototype?.[method];
		if (typeof original !== "function") continue;
		const wrapper = function (model, context, options) {
			if (options?.sessionId !== rootSessionId || rootSessionId === null) nonRootCalls = true;
			let measured = null;
			const answers = [];
			let passed = options;
			if (FETCH_APIS.has(model?.api)) {
				const theirs = options?.fetch ?? fetch;
				passed = { ...options, fetch: async (...args) => {
					measured = null;
					let response;
					try {
						response = await theirs(...args);
					} catch (error) {
						measured = { connection: true };
						answers.push(null);
						throw error;
					}
					answers.push(response.status);
					// Issue #1311: the host's model relay answered itself. That says nothing of the provider or its model, as a lost connection does not.
					if (response.headers?.get?.("x-pi-dispatch-relay")) {
						measured = { connection: true };
						return response;
					}
					const resetAt = resetFromHeaders(response.headers, now());
					const plan = model.api === GOOGLE_PLAN_API;
					// A route whose models share an allowance, and the plan's api, are read for quota evidence below, never for a
					// code in the error body: such a route signs the plan's code alone (model-failover-protocol.mjs `providerFailureOf`).
					const subscription = routeOf(model.provider)?.quota.allowance === null && !plan ? await subscriptionFailureFromResponse(response, { now }) : null;
					const google = GOOGLE_APIS.has(model.api) ? await googleFailureFromResponse(response, { now }) : null;
					const planFound = plan ? await googleInteractionsFailureFromResponse(response, { now }) : null;
					const evidence = { status: response.status, ...(resetAt === null ? {} : { resetAt }), ...(throttleMarked(model.provider) && response.status === 429 ? { subscriptionProvider: model.provider } : {}), ...(subscription?.balance ? subscription : subscription ? { ...subscription, subscriptionProvider: model.provider } : {}), ...(subscription && !subscription.balance && !subscription.resetAt && resetFromHeaders(response.headers, now(), 32 * 86_400_000) ? { resetAt: resetFromHeaders(response.headers, now(), 32 * 86_400_000) } : {}) };
					if (GOOGLE_APIS.has(model.api)) {
						// A short Google quota keeps the header's reset unless its body gave its own. A 429 whose body could not be
						// read (too large, too slow, not Google's shape) keeps no reset at all: the body is where Google says whether
						// the quota is per day, and a header's seconds on a daily quota would bring the model back long before it.
						if (google !== null) Object.assign(evidence, google);
						else if (response.status === 429) delete evidence.resetAt;
						// A Google 401 or 403 is read from pi's message alone, as it was before these apis were wrapped: the status
						// would send it to the credential rule ahead of the text rule, and Google's billing refusal (a 403 whose
						// message asks to enable billing) read as a used-up quota there, so its model cooled and a fallback ran.
						if (response.status === 401 || response.status === 403) delete evidence.status;
					}
					if (plan) {
						// Issue #1397: a 429's reset is the one Google's answer gives (googleInteractionsEvidence), and a 429 whose body
						// could not be read keeps none, as on GOOGLE_APIS; a 200's header says nothing of an error in its stream. A 401
						// or 403 keeps its status, so it is no evidence (classifyProviderFailure) and stays a credential refusal by
						// pi's message (outcome.mjs `providerAuthRefused`).
						if (response.status === 429 || (response.status >= 200 && response.status <= 299)) delete evidence.resetAt;
						if (planFound !== null) Object.assign(evidence, planFound, planAllowance(model, planFound));
						measured = evidence;
						return readPlanEvents(response, evidence, model);
					}
					measured = evidence;
					if (GOOGLE_APIS.has(model.api)) return readGoogleEvents(response, evidence);
					return eventCodes(model) ? readSubscriptionEvents(response, evidence, model.provider) : response;
				} };
			}
			const stream = original.call(this, model, context, passed);
			if (model?.api !== "pi-virtual" && stream && typeof stream === "object" && options?.sessionId === rootSessionId && rootSessionId !== null && !rootStreams.has(stream)) {
				rootStreams.add(stream);
				rootCalls += 1;
				// The innermost wrapper takes a stream first, and is the one that saw its requests.
				if (typeof stream.result === "function") stream.result().then((message) => { if (callRefused(message, measured, answers)) refusedCalls += 1; }, () => {});
			}
			if (typeof stream?.result === "function") stream.result().then((message) => {
				if (message && typeof message === "object") {
					// Nested streamSimple -> stream wrappers must not replace the inner transport's evidence.
					if (measured !== null || !messages.has(message)) messages.set(message, measured);
				}
			}, () => {});
			return stream;
		};
		originals.set(method, original);
		wrappers.set(method, wrapper);
		ModelRuntime.prototype[method] = wrapper;
	}
	return {
		get rootCalls() { return rootCalls; },
		get nonRootCalls() { return nonRootCalls; },
		failure: (terminal) => classifyProviderFailure(terminal, messages.get(terminal)),
		// What this observer measured for one terminal message (its status, a reset, a closed code), or null: decideExit
		// hands it to the credential rule, so a spending limit is judged on the same evidence as `failure` (issue #1106).
		measured: (terminal) => messages.get(terminal) ?? null,
		/**
		 * The fields of the exit line that say what the provider refused, for the outcome a run ended with. Issue #1606 added `providerRefusal` and
		 * `refusedCalls`, how many calls of the run were refused whole (`callRefused`): 0 where any was not the session's own, a compaction's too.
		 */
		exitFields(outcome, terminal) {
			if (!terminal) return {};
			const failed = outcome.code === 1 && outcome.reason === "error";
			const refused = outcome.code === 2 && outcome.reason === "provider-auth-refused";
			const failure = failed ? classifyProviderFailure(terminal, messages.get(terminal)) : null;
			const refusal = failed || refused ? providerRefusalOf(terminal, messages.get(terminal) ?? null, { refused }) : null;
			return { ...(failure ? { providerFailure: failure } : {}), ...(refusal ? { providerRefusal: refusal } : {}), ...((failed || refused) && rootCalls > 0 ? { refusedCalls: nonRootCalls ? 0 : refusedCalls } : {}) };
		},
		uninstall() {
			for (const [method, original] of originals) if (ModelRuntime.prototype[method] === wrappers.get(method)) ModelRuntime.prototype[method] = original;
		},
	};
}

/** A run-wide latch: a later turn must never make an earlier tool side effect replayable. */
export function createToolStartLatch() {
	let toolsStarted = false;
	return {
		observe(event) { if (event.type === "tool_execution_start") toolsStarted = true; },
		get toolsStarted() { return toolsStarted; },
	};
}

/** Meter coverage must agree with the observed root calls, including calls that reported zero usage. */
export function providerReplaySafe({ toolsStarted, observer, tokens }) {
	return toolsStarted === false && observer.nonRootCalls === false && tokens?.metered === true && tokens.calls === observer.rootCalls && tokens.sessions <= 1 && !(tokens.childProcesses > 0) && !(tokens.unmeteredChildren > 0) && tokens.unresolved === 0;
}
