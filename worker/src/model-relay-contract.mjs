/**
 * What the model relay, the worker and the job image agree on (issue #1311, `INT-MODEL-RELAY`, `DES-MODEL-RELAY`).
 *
 * The relay is a process on a worker's machine that holds a job's model key so that the job does not. The job is given a
 * token of its own (`pdr_`), and its calls to the provider go to the relay, which puts the key on and passes them on.
 *
 * Data and pure functions only, with no import but `node:crypto`: the relay parses HTTP an agent wrote, so what it loads
 * stays small, and the console reads the words from here too.
 */

import { createHash, randomBytes } from "node:crypto";

export const MODEL_RELAY_VERSION = 1;
/** `off`: jobs hold the key, as before. `count`: the relay counts beside the meter. `enforce`: it also refuses past the cap. */
export const MODEL_RELAY_MODES = Object.freeze(["off", "count", "enforce"]);
/** What a machine is set to (`PI_MODEL_RELAY`): a mode, or `auto`, which counts first and enforces once the counts proved right. */
export const MODEL_RELAY_SETTINGS = Object.freeze(["auto", ...MODEL_RELAY_MODES]);
export const DEFAULT_MODEL_RELAY_PORT = 7791;

/** `PI_MODEL_RELAY` as set. Anything else throws, so a typo never leaves a job holding a key its owner believes it does not. */
export function modelRelaySetting(value) {
	if (value === undefined || value === null || value === "") return "auto";
	if (!MODEL_RELAY_SETTINGS.includes(value)) throw new Error(`PI_MODEL_RELAY must be one of ${MODEL_RELAY_SETTINGS.join(", ")}`);
	return value;
}
/** `PI_MODEL_RELAY_PORT` as set. A port under 1024 needs rights the relay should not have. */
export function modelRelayPort(value) {
	if (value === undefined || value === null || value === "") return DEFAULT_MODEL_RELAY_PORT;
	if (!/^\d{4,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535) throw new Error("PI_MODEL_RELAY_PORT must be a port from 1024 to 65535");
	return Number(value);
}
/** The folder in the deployment folder, and the two in it: what the worker writes and the relay reads, and the other way round. */
/** How soon a job that waits for the relay is asked again: a service manager starts a stopped relay within seconds. */
export const MODEL_RELAY_RECHECK_MS = 30_000;
export const MODEL_RELAY_DIR = "model-relay";
export const RELAY_GRANTS_DIR = "grants";
export const RELAY_COUNTS_DIR = "counts";

/** A job's token: `pdr_` and 256 random bits. The relay knows it by its sha256 alone, which is the grant's file name. */
export const RELAY_TOKEN_RE = /^pdr_[A-Za-z0-9_-]{43}$/;
export const RELAY_GRANT_NAME_RE = /^[0-9a-f]{64}$/;
export const RELAY_ID_RE = /^[0-9a-f]{32}$/;
export const newRelayToken = () => `pdr_${randomBytes(32).toString("base64url")}`;
export const newRelayId = () => randomBytes(16).toString("hex");
export const relayTokenDigest = (token) => createHash("sha256").update(token).digest("hex");

const route = (path, usage) => Object.freeze({ path, usage });
/**
 * The providers the relay serves: each has one origin, one variable and one header that carries the key. `routes` is every path
 * pi's own code calls there (model-relay-contract.test.mjs holds it to the pinned catalog), each with how its answer says what
 * it used. A path that is not here is refused, so the key cannot be used on the provider's account pages, files or batches.
 */
export const RELAY_PROVIDERS = Object.freeze({
	anthropic: Object.freeze({
		origin: "https://api.anthropic.com", variable: "ANTHROPIC_API_KEY", header: "x-api-key",
		routes: Object.freeze([route("/v1/messages", "anthropic"), route("/v1/messages/count_tokens", "free")]),
	}),
	openai: Object.freeze({
		origin: "https://api.openai.com", variable: "OPENAI_API_KEY", header: "authorization",
		routes: Object.freeze([route("/v1/responses", "responses"), route("/v1/chat/completions", "completions"), route("/v1/decisions", "decisions")]),
	}),
	openrouter: Object.freeze({
		origin: "https://openrouter.ai", variable: "OPENROUTER_API_KEY", header: "authorization",
		routes: Object.freeze([route("/api/v1/chat/completions", "completions"), route("/api/v1/messages", "anthropic"), route("/api/v1/images", "images"), route("/api/v1/systemone", "decisions")]),
	}),
});
export const RELAY_PROVIDER_NAMES = Object.freeze(Object.keys(RELAY_PROVIDERS));

/** The header value that carries `key` to a provider. */
export const relayKeyHeader = (provider, key) => (RELAY_PROVIDERS[provider].header === "authorization" ? `Bearer ${key}` : key);

/**
 * What pi's own calls carry (image/runner/src/model-relay.mjs): the run's meter counts those, so a call without it is one the meter did not
 * see and why. Anything in the job can put it on, which only makes the two counts disagree, and that is what somebody should look at.
 */
export const RELAY_CALL_HEADER = "x-pi-dispatch-model-call";

/** Why the relay refused a call, each with its status. Counted per job, and never with what the call held. */
export const RELAY_REFUSALS = Object.freeze({
	"token-unknown": 401,
	"token-expired": 401,
	"provider-not-granted": 403,
	"model-not-granted": 403,
	"route-not-served": 403,
	"request-unreadable": 400,
	"request-too-large": 413,
	"over-cap": 403,
	"relay-busy": 429,
	"provider-unreachable": 502,
});
/** What a refusal says in the answer's body. Our own words, so nothing of the request or the key can come back in one. */
export const RELAY_REFUSAL_TEXT = Object.freeze({
	"token-unknown": "The model relay does not know this token. A job's token ends with the job, and while its sandbox waits.",
	"token-expired": "This job's token has expired.",
	"provider-not-granted": "This job may not use this provider through the model relay.",
	"model-not-granted": "This job may not use this model.",
	"route-not-served": "The model relay passes on model calls only.",
	"request-unreadable": "The model relay could not read this request.",
	"request-too-large": "This request is too large for the model relay.",
	"over-cap": "This call could take the job past its cost cap, or asks for something whose cost the relay cannot tell.",
	"relay-busy": "The model relay has too many requests at once. Try again.",
	"provider-unreachable": "The model relay could not reach the provider.",
});

/** One request's body, and all of one job's and of everybody's that are held at once. The largest a provider here takes is under 64 MiB. */
export const RELAY_BODY_MAX_BYTES = 64 * 1024 * 1024;
export const RELAY_JOB_HELD_MAX_BYTES = 128 * 1024 * 1024;
export const RELAY_HELD_MAX_BYTES = 512 * 1024 * 1024;
/** Requests at once: one job's, and everybody's. */
export const RELAY_JOB_REQUESTS_MAX = 64;
export const RELAY_REQUESTS_MAX = 512;

const MODEL_ID_RE = /^[\x21-\x7e]{1,200}$/;
const KEY_RE = /^[\x21-\x7e]{8,4096}$/;
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const only = (value, keys) => Object.keys(value).every((key) => keys.includes(key));

/**
 * A grant file's contents, or null where it is not one: the relay serves nothing it could not read whole. `models` null is every
 * model of that provider; `costs` holds the prices of models whose price the operator's models.json sets.
 */
export function parseRelayGrant(text) {
	let grant;
	try {
		grant = JSON.parse(text);
	} catch {
		return null;
	}
	if (!plain(grant) || !only(grant, ["version", "id", "job", "attempt", "expiresAt", "capMicros", "providers", "owner"]) || grant.version !== MODEL_RELAY_VERSION) return null;
	if (typeof grant.id !== "string" || !RELAY_ID_RE.test(grant.id) || typeof grant.job !== "string" || grant.job === "" || grant.job.length > 256 || !count(grant.attempt)) return null;
	if (!count(grant.expiresAt) || !(grant.capMicros === null || count(grant.capMicros)) || !plain(grant.providers) || Object.keys(grant.providers).length === 0) return null;
	// The worker process that wrote it, for a worker's start to tell what a dead one left. The relay decides nothing by it.
	if (!(plain(grant.owner) && Number.isSafeInteger(grant.owner.pid) && grant.owner.pid > 0 && (grant.owner.start === null || (typeof grant.owner.start === "string" && grant.owner.start.length <= 80)))) return null;
	for (const [name, entry] of Object.entries(grant.providers)) {
		if (!Object.hasOwn(RELAY_PROVIDERS, name) || !plain(entry) || !only(entry, ["key", "models", "costs"]) || typeof entry.key !== "string" || !KEY_RE.test(entry.key) || RELAY_TOKEN_RE.test(entry.key)) return null;
		if (!(entry.models === null || (Array.isArray(entry.models) && entry.models.every((id) => typeof id === "string" && MODEL_ID_RE.test(id))))) return null;
		if (entry.costs !== undefined && !(plain(entry.costs) && Object.values(entry.costs).every((cost) => plain(cost) && ["input", "output", "cacheRead", "cacheWrite"].every((rate) => Number.isFinite(cost[rate]) && cost[rate] >= 0)))) return null;
	}
	return grant;
}

/** One job's counts before its first call. `failed`: calls the provider refused or never answered, which bill nothing. `unread`: calls whose answer did not say what they used. `unpriced`: calls on a model with no known price. `cut`: calls that ended before their answer did, whose use is what was said by then. `outside`: calls that pi did not make (`RELAY_CALL_HEADER`), with what they cost. `chargedMicros`: what counts against the cap, a call under way at the most it can cost (enforce mode). `replies`: the tokens each of its newest answers read and wrote, by the hash of its id (`RELAY_REPLIES_KEPT`). */
export function emptyRelayCounts(id) {
	return { version: MODEL_RELAY_VERSION, id, calls: 0, failed: 0, open: 0, unread: 0, unpriced: 0, cut: 0, outside: 0, outsideMicros: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costMicros: 0, chargedMicros: 0, replies: {}, refused: {} };
}
const COUNT_KEYS = Object.freeze(["calls", "failed", "open", "unread", "unpriced", "cut", "outside", "outsideMicros", "input", "output", "cacheRead", "cacheWrite", "costMicros", "chargedMicros"]);
/**
 * How many of its newest answers a job can go on from at the size the relay saw; one before those counts as the most its model reads. A session
 * may wait while its helpers make hundreds of calls, so it is far more than one session needs.
 */
export const RELAY_REPLIES_KEPT = 4096;
const REPLY_KEY_RE = /^[0-9a-f]{24}$/;

/** A counts file's contents rebuilt from its known keys, or null. The worker reads what another process wrote, so nothing else passes. */
export function parseRelayCounts(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!plain(value) || value.version !== MODEL_RELAY_VERSION || typeof value.id !== "string" || !RELAY_ID_RE.test(value.id) || !COUNT_KEYS.every((key) => count(value[key])) || !plain(value.refused) || !plain(value.replies)) return null;
	const replies = Object.entries(value.replies);
	if (replies.length > RELAY_REPLIES_KEPT || !replies.every(([key, size]) => REPLY_KEY_RE.test(key) && count(size))) return null;
	const out = emptyRelayCounts(value.id);
	for (const key of COUNT_KEYS) out[key] = value[key];
	out.replies = Object.fromEntries(replies);
	for (const word of Object.keys(RELAY_REFUSALS)) if (count(value.refused[word]) && value.refused[word] > 0) out.refused[word] = value.refused[word];
	return out;
}
