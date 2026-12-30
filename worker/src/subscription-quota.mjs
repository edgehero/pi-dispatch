import { SUBSCRIPTION_QUOTA_BYTES } from "./subscription-limits.mjs";
import { PLAN_ALLOWANCE_CODE, SUBSCRIPTION_QUOTA_CODES } from "./model-failover-protocol.mjs";
import { MODEL_COOLDOWN_MAX_MS } from "./model-cooldowns.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
import { withoutUnseen } from "./unseen.mjs";
/** Subscription evidence is account policy, separate from model cooldowns and dollar reservations. */
import { createHash, randomUUID } from "node:crypto";

// One list with the signed wire's validator, so a code the protocol carries is always a code this store records.
export { SUBSCRIPTION_QUOTA_CODES };
export const SUBSCRIPTION_QUOTA_REASONS = Object.freeze(["subscription-unknown", "subscription-available", "subscription-trial", "subscription-quota", "subscription-extra-usage", "subscription-stale-evidence", "subscription-stale-state", "subscription-stale-binding", "subscription-observation-required"]);
export const SUBSCRIPTION_QUOTA_LIMITS = Object.freeze({ payloadBytes: SUBSCRIPTION_QUOTA_BYTES, windows: 64, limits: 32, freshMs: 300_000, casAttempts: 8, resetFutureMs: 32 * 86_400_000 });
/**
 * How long after an exhaustion that named no reset the connection is tried again with one job (issue #960). Before it,
 * such a block lasted until a person's `auth trial` or a usage read. Equal to the model cooldown's ceiling on purpose:
 * the same refusal cools the model down for exactly that long (model-failover.mjs), so the retest falls due when the
 * model's cooldown ends (the worker records the refusal a moment before it writes the cooldown, index.mjs, so the retest
 * is due at most that moment earlier).
 */
export const SUBSCRIPTION_RETEST_MS = MODEL_COOLDOWN_MAX_MS;
/**
 * A window's kind. `monthly` (issue #1397) is the one allowance every model of a route shares (subscription-routes.mjs
 * `quota.allowance`), written only by a refusal on such a route (normalizeSubscriptionQuotaError), so only a release that
 * knows the Google AI Ultra plan ever reads it in a stored state, an older one never binding the plan's connection. Since
 * issue #1646 also a ChatGPT limit of 28 to 31 days, in a reading no route asks for yet.
 */
const WINDOWS = ["five-hour", "seven-day", "monthly", "other"];
const SOURCES = ["claude-community", "openai", "provider-error"];
const hash = value => createHash("sha256").update(value).digest("hex");
const token = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const instant = value => Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999;
const percent = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10_000 ? value : null;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const emptyExtra = () => ({ enabled: null, usedPercent: null, usedCredits: null, monthlyLimit: null, currency: null, decimalPlaces: null });
function quotaError(code) { return Object.assign(new Error(code), { code }); }
function boundedObject(raw) {
	try {
		const text = typeof raw === "string" ? raw : JSON.stringify(raw);
		if (typeof text !== "string" || Buffer.byteLength(text) > SUBSCRIPTION_QUOTA_LIMITS.payloadBytes) return null;
		const parsed = JSON.parse(text);
		return object(parsed) ? parsed : null;
	} catch { return null; }
}
function atOf(options) {
	if (!instant(options?.observedAt)) throw quotaError("subscription-invalid-observation");
	return options.observedAt;
}
export function quotaReset(value, at, seconds = false) {
	const timestamp = typeof value === "string" ? /^(?:\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d(?:\.(\d{1,9}))?)?(?:Z|[+-]\d\d:\d\d)$/.exec(value) : null;
	const parsed = timestamp ? Date.parse(value) : seconds && Number.isSafeInteger(value) ? value * 1000 : null;
	// Claude supplies microseconds. Date.parse truncates them; round UP so admission never precedes the reset.
	const rounded = timestamp && /[1-9]/.test(timestamp[1]?.slice(3) ?? "") ? parsed + 1 : parsed;
	return instant(rounded) && rounded <= at + SUBSCRIPTION_QUOTA_LIMITS.resetFutureMs ? rounded : null;
}
/** The most characters of the name a provider gives a limit. */
export const LIMIT_NAME_CHARS = 40;
/**
 * What a provider calls a limit that is for some models only (issue #1746), or null: for showing it, never to tell limits apart (its `id` does)
 * and never authority. Words alone, so an address or a token that stands where a name should be is no name.
 */
export function limitName(value) {
	if (typeof value !== "string" || value.length > 1000) return null;
	const said = withoutUnseen(value).replace(/\s+/g, " ").trim();
	return /^[\p{L}\p{N}][\p{L}\p{N} ._+&()/-]*$/u.test(said) ? [...said].slice(0, LIMIT_NAME_CHARS).join("").trim() : null;
}
function row(id, window, scope, usedPercent, resetAt, exhausted = false, name = null) {
	return { id, window, scope, ...(name === null ? {} : { name }), usedPercent, resetAt, state: exhausted || usedPercent !== null && usedPercent >= 100 ? "exhausted" : usedPercent === null ? "unknown" : "available" };
}
function strongerRow(old, next) {
	if (old.usedPercent === null || next.usedPercent !== null && next.usedPercent > old.usedPercent) return next;
	if (next.usedPercent !== old.usedPercent) return old;
	return { ...old, resetAt: old.resetAt === null || next.resetAt === null ? null : Math.max(old.resetAt, next.resetAt) };
}
function extraOf(raw) {
	const extra = object(raw) ? raw : {};
	const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
	return { enabled: typeof extra.is_enabled === "boolean" ? extra.is_enabled : null, usedPercent: percent(extra.utilization), usedCredits: number(extra.used_credits), monthlyLimit: number(extra.monthly_limit), currency: typeof extra.currency === "string" && /^[A-Z]{3}$/.test(extra.currency) ? extra.currency : null, decimalPlaces: Number.isInteger(extra.decimal_places) && extra.decimal_places >= 0 && extra.decimal_places <= 4 ? extra.decimal_places : null };
}
/** Whether a usage reading arrived whole: a limit of the account in it, and none unknown. A provider's refusal names one limit and never says the rest. One the plan does not have is no row (issue #1646), one that could not be read is an unknown row. */
function completeOf(source, windows) {
	return source !== "provider-error" && windows.some(value => value.scope === "account") && windows.every(value => value.state !== "unknown");
}
/**
 * The rows without the account limits a reading says are not there (issue #1646): some plans have no 5-hour limit. Only `absent` names one,
 * a field the provider sent as null, and only beside an account limit that was measured. A field that is missing or damaged stays an
 * unknown row, so such a reading is not whole and clears nothing.
 */
function withoutAbsent(rows, absent) {
	return rows.some(value => value.scope === "account" && value.usedPercent !== null) ? rows.filter(value => !(absent.has(value.id) && value.usedPercent === null)) : rows;
}
function observation(source, at, windows, extraUsage = emptyExtra()) {
	return { version: 1, source, observedAt: at, complete: completeOf(source, windows), windows, extraUsage };
}

/**
 * A scoped limit's own name as Anthropic gives it: of its model, else of its surface. A model whose name is no name (`limitName`) has none,
 * and its surface is not put in its place, since it would then say less than the limit is for.
 */
const scopeName = scope => !object(scope) ? null : object(scope.model) ? limitName(scope.model.display_name) ?? limitName(scope.model.id) : limitName(scope.surface);
/** The name of a limit that stands as a field of its own, `seven_day_opus`: the rest of the field's name, as words. */
const fieldName = key => { const said = limitName(key.replace(/^seven_day_/, "").replaceAll("_", " ")); return said === null ? null : said[0].toUpperCase() + said.slice(1); };

/** Fixed fields only. A label from the community endpoint is shown as a limit's name, and is never public identity or authority. */
export function normalizeClaudeQuota(raw, options) {
	const at = atOf(options), parsed = boundedObject(raw);
	const base = new Map(["five-hour", "seven-day"].map(window => [window, row(window, window, "account", null, null)]));
	const scoped = [];
	// Null is said of a limit the plan does not have, and may be said of one with nothing running in it: neither holds a job. One that `limits` names too is there,
	// and where a part of the reading is damaged none is said to be absent, so it is not whole.
	const absent = new Set([["five_hour", "five-hour"], ["seven_day", "seven-day"]].filter(([key]) => parsed?.[key] === null).map(([, window]) => window));
	if (!parsed || parsed.limits !== undefined && parsed.limits !== null && (!Array.isArray(parsed.limits) || parsed.limits.length > SUBSCRIPTION_QUOTA_LIMITS.limits)) return observation("claude-community", at, [...base.values()]);
	for (const [key, window] of [["five_hour", "five-hour"], ["seven_day", "seven-day"]]) {
		const value = parsed[key];
		if (object(value)) base.set(window, row(window, window, "account", percent(value.utilization), quotaReset(value.resets_at, at)));
	}
	for (const value of parsed.limits ?? []) {
		if (!object(value)) { absent.clear(); continue; }
		const window = value.kind === "session" ? "five-hour" : value.group === "weekly" || typeof value.kind === "string" && value.kind.startsWith("weekly") ? "seven-day" : "other";
		// Unknown model/surface names do not imply a physical model mapping. Their identity is opaque;
		// without a reviewed mapping, an exhausted scoped limit conservatively blocks this application bucket.
		const scope = object(value.scope) && (object(value.scope.model) || value.scope.surface !== undefined) || value.kind === "weekly_scoped" ? "scoped" : "account";
		const id = scope === "account" && window !== "other" ? window : `${window}:${hash(JSON.stringify([value.kind ?? null, value.group ?? null, value.scope ?? null]))}`;
		const next = row(id, window, scope, percent(value.percent ?? value.utilization), quotaReset(value.resets_at, at), false, scope === "scoped" ? scopeName(value.scope) : null);
		if (scope === "account" && window !== "other") {
			absent.delete(window);
			const old = base.get(window);
			base.set(window, strongerRow(old, next));
		} else if (!scoped.some(entry => entry.id === id)) scoped.push(next);
	}
	for (const [key, value] of Object.entries(parsed)) {
		if (!(key === "iguana_necktie" || /^seven_day_[a-z0-9_]{1,64}$/.test(key)) || value === null) continue;
		if (!object(value)) { absent.clear(); continue; }
		const id = `seven-day:${hash(key)}`;
		if (scoped.length >= SUBSCRIPTION_QUOTA_LIMITS.windows - 2) return observation("claude-community", at, [...base.values()]);
		scoped.push(row(id, "seven-day", "scoped", percent(value.utilization), quotaReset(value.resets_at, at), false, fieldName(key)));
	}
	return observation("claude-community", at, withoutAbsent([...base.values(), ...scoped], absent), extraOf(parsed.extra_usage));
}

/** OpenAI App Server's typed rate-limit fields, without interpreting diagnostic prose. */
export function normalizeOpenAIQuota(raw, options) {
	const at = atOf(options), parsed = boundedObject(raw);
	const limits = object(parsed?.rateLimits) ? parsed.rateLimits : parsed;
	const rows = new Map(["five-hour", "seven-day"].map(window => [window, row(window, window, "account", null, null)]));
	for (const [key, value] of Object.entries(limits ?? {})) {
		if (!["primary", "secondary"].includes(key) || !object(value)) continue;
		const window = value.windowDurationMins === 300 ? "five-hour" : value.windowDurationMins === 10_080 ? "seven-day" : value.windowDurationMins >= 28 * 1440 && value.windowDurationMins <= 31 * 1440 ? "monthly" : "other";
		const id = window === "other" ? `other:${key}` : window;
		const next = row(id, window, "account", percent(value.usedPercent), quotaReset(value.resetsAt, at, true));
		rows.set(id, rows.has(id) ? strongerRow(rows.get(id), next) : next);
	}
	// Each limit says its own length, so where both places are said, one measured or null, a length nobody named is no limit of the plan.
	const said = ["primary", "secondary"].every(key => limits?.[key] === null || object(limits?.[key]) && percent(limits[key].usedPercent) !== null && Number.isSafeInteger(limits[key].windowDurationMins) && limits[key].windowDurationMins > 0);
	return observation("openai", at, withoutAbsent([...rows.values()], new Set(said ? ["five-hour", "seven-day"] : [])));
}

/**
 * The usage normalizer a route's `quota.normalizer` names (subscription-routes.mjs, issue #1397), held to the table by
 * worker/test/subscription-routes.test.mjs.
 */
export const SUBSCRIPTION_QUOTA_NORMALIZERS = Object.freeze({ claude: normalizeClaudeQuota, openai: normalizeOpenAIQuota });

/**
 * The providers a quota refusal may name, each with its route: each route's provider and its catalog, if it has one
 * (`openai-codex`, the pi provider of the ChatGPT catalog), as the list written here before the table held them.
 */
const QUOTA_ERROR_ROUTES = new Map(SUBSCRIPTION_ROUTE_PROVIDERS.flatMap((provider) => {
	const route = subscriptionRoute(provider);
	return [[provider, route], ...(route.catalog === null ? [] : [[route.catalog, route]])];
}));

/**
 * Only a verified transport's closed code/status may establish quota exhaustion. A route whose models share one allowance
 * (`quota.allowance`, issue #1397) takes the plan's code alone and records a window of that period; any other route takes
 * every other code and records the window the refusal names (five-hour or seven-day), else an `other` one. The row's id
 * is `provider-error` for both of those, so a refusal with no reset is retested after SUBSCRIPTION_RETEST_MS and cleared
 * by a trial the provider answers (`retestAtOf`, `clearTrialEvidence`), the monthly allowance's included.
 */
export function normalizeSubscriptionQuotaError(value, options) {
	const at = atOf(options);
	const route = object(value) ? QUOTA_ERROR_ROUTES.get(value.provider) : undefined;
	if (route === undefined || !SUBSCRIPTION_QUOTA_CODES.includes(value.code) || (value.code === PLAN_ALLOWANCE_CODE) !== (route.quota.allowance !== null) || value.status === 401 || value.status === 403 || value.status !== undefined && value.status !== 429) return null;
	const window = route.quota.allowance ?? (["five-hour", "seven-day"].includes(value.window) ? value.window : "other");
	const resetAt = instant(value.resetAt) && value.resetAt <= at + SUBSCRIPTION_QUOTA_LIMITS.resetFutureMs ? value.resetAt : null;
	const result = observation("provider-error", at, [row(["five-hour", "seven-day"].includes(window) ? window : "provider-error", window, "account", null, resetAt, true)]);
	return { ...result, complete: false, code: value.code };
}

function identityOf(value) {
	if (!object(value) || !token(value.connectionId) || !token(value.owner) || !token(value.bucket) || typeof value.accountDigest !== "string" || !/^(?:[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(value.accountDigest) || !Number.isSafeInteger(value.generation) || value.generation < 1) throw quotaError("subscription-invalid-binding");
	return { connectionId: value.connectionId, owner: value.owner, accountDigest: value.accountDigest, bucket: value.bucket, generation: value.generation };
}
export function subscriptionQuotaKey(value) {
	const identity = identityOf(value);
	return `dispatch:subscription-quota:${hash(JSON.stringify([identity.connectionId, identity.accountDigest, identity.bucket]))}`;
}
function cleanObservation(value) {
	const parsed = boundedObject(value);
	if (!parsed || parsed.version !== 1 || !SOURCES.includes(parsed.source) || !instant(parsed.observedAt) || !Array.isArray(parsed.windows) || parsed.windows.length > SUBSCRIPTION_QUOTA_LIMITS.windows || typeof parsed.complete !== "boolean") throw quotaError("subscription-invalid-observation");
	const ids = new Set();
	const windows = parsed.windows.map(value => {
		if (!object(value) || !token(value.id) || ids.has(value.id) || !WINDOWS.includes(value.window) || !["account", "scoped"].includes(value.scope) || value.usedPercent !== null && percent(value.usedPercent) === null || value.resetAt !== null && (!instant(value.resetAt) || value.resetAt > parsed.observedAt + SUBSCRIPTION_QUOTA_LIMITS.resetFutureMs) || !["unknown", "available", "exhausted"].includes(value.state)) throw quotaError("subscription-invalid-observation");
		ids.add(value.id);
		if (value.state === "available" && (value.usedPercent === null || value.usedPercent >= 100) || value.state === "unknown" && value.usedPercent !== null || value.state === "exhausted" && value.usedPercent !== null && value.usedPercent < 100) throw quotaError("subscription-invalid-observation");
		return row(value.id, value.window, value.scope, value.usedPercent, value.resetAt, value.state === "exhausted", value.scope === "scoped" ? limitName(value.name) : null);
	});
	const extra = parsed.extraUsage;
	if (!object(extra)) throw quotaError("subscription-invalid-observation");
	const normalized = observation(parsed.source, parsed.observedAt, windows, extraOf({ is_enabled: extra.enabled, utilization: extra.usedPercent, used_credits: extra.usedCredits, monthly_limit: extra.monthlyLimit, currency: extra.currency, decimal_places: extra.decimalPlaces }));
	if (parsed.complete !== normalized.complete) throw quotaError("subscription-invalid-observation");
	return { ...normalized, ...(parsed.source === "provider-error" && SUBSCRIPTION_QUOTA_CODES.includes(parsed.code) ? { code: parsed.code } : {}) };
}
/**
 * A stored trial: a person's grant `{ id, usedBy }` (usedBy null until a pickup claims it), or, since issue #960, an
 * automatic retest `{ id, usedBy, auto: true, claimedAt }`. A claim by this build stamps `claimedAt` on a person's trial
 * too; a used trial without it was claimed by an older build and reads as a person's, whose claim time is not known.
 */
function trialOf(value) {
	if (value === null) return null;
	if (!object(value) || !/^[a-f0-9-]{36}$/.test(value.id) || value.usedBy !== null && !/^[a-f0-9]{64}$/.test(value.usedBy)) throw new Error();
	if (value.auto !== undefined && value.auto !== true || value.claimedAt !== undefined && (!instant(value.claimedAt) || value.usedBy === null) || value.auto === true && value.claimedAt === undefined) throw new Error();
	return { id: value.id, usedBy: value.usedBy, ...(value.auto === true ? { auto: true } : {}), ...(value.claimedAt !== undefined ? { claimedAt: value.claimedAt } : {}) };
}
/**
 * When an exhaustion with no reset admits its one retest (issue #960), or null when it never does on its own. Only rows
 * a provider's refusal wrote (`provider-error`, the id normalizeSubscriptionQuotaError gives a row with no window) and
 * none with a reset: a usage read's exhausted row, Claude's included, keeps blocking until its reset or a newer read. Not
 * while a person's trial waits unused (that trial admits the next pickup itself), nor while a probe is required. Six
 * hours after the newest such refusal or the last trial's claim, whichever is later, so a retest that failed for another
 * cause is tried again six hours on, and one that met the limit again re-latches through `record`.
 */
function retestAtOf(state, blocked) {
	if (state.probeRequired || blocked.length === 0 || !blocked.every(row => row.id === "provider-error" && row.resetAt === null)) return null;
	if (state.trial !== null && state.trial.usedBy === null) return null;
	return Math.max(...blocked.map(row => row.observedAt), state.trial?.claimedAt ?? 0) + SUBSCRIPTION_RETEST_MS;
}
function trialClaimant(attemptId) {
	if (typeof attemptId !== "string" || attemptId.length === 0 || attemptId.length > 256) throw quotaError("subscription-invalid-trial");
	return hash(attemptId);
}
/** Why a settlement of the trial `usedBy` names may not touch it, or null: the guards the clear and the release share. */
function heldTrialRefusal(state, status, usedBy) {
	const trial = state.trial;
	if (trial === null || trial.usedBy !== usedBy || trial.claimedAt === undefined || state.probeRequired) return { ok: false, reason: "subscription-stale-state", status };
	if (state.windows.some(row => row.id === "provider-error" && row.resetAt === null && row.observedAt > trial.claimedAt)) return { ok: false, reason: "subscription-stale-evidence", status };
	return null;
}
function emptyState(identity) { return { version: 0, identity, source: null, observedAt: null, windows: [], extraUsage: emptyExtra(), trial: null, probeRequired: false, invalidatedAt: null }; }
/**
 * Issue #1340: when an exhaustion with no reset began (`since`), on its row only. A stored value that is not an instant,
 * or is after the row's own observation, is dropped rather than refused, and the row's observation stands for it: a
 * state an older build wrote has none, and one it rewrites loses it.
 */
function sinceKept(row, stored) {
	return row.state === "exhausted" && row.resetAt === null && instant(stored?.since) && stored.since <= stored.observedAt ? { since: stored.since } : {};
}
/**
 * The row `record` stores for new evidence (issue #1340): an exhausted row with no reset keeps the `since` of the row it
 * replaces while that row was still exhausted at the new observation (a retest that met the limit again re-latches the
 * same exhaustion), else starts it at the new observation; any other row carries none.
 */
function withSince(next, old, observedAt) {
	if (next.state !== "exhausted" || next.resetAt !== null) return next;
	const ongoing = old?.state === "exhausted" && (old.resetAt === null || old.resetAt > observedAt);
	return { ...next, since: ongoing ? old.since ?? old.observedAt : observedAt };
}
function parseState(raw, identity) {
	if (raw === null || raw === undefined) return emptyState(identity);
	const value = boundedObject(raw);
	if (!value || !Number.isSafeInteger(value.version) || value.version < 1 || !instant(value.observedAt) || !Array.isArray(value.windows) || value.windows.length > SUBSCRIPTION_QUOTA_LIMITS.windows || !SOURCES.includes(value.source)) throw quotaError("subscription-store-invalid");
	try {
		const bound = identityOf(value.identity);
		if (subscriptionQuotaKey(bound) !== subscriptionQuotaKey(identity)) throw new Error();
		const clean = cleanObservation({ version: 1, source: value.source, observedAt: value.observedAt, complete: completeOf(value.source, value.windows), windows: value.windows, extraUsage: value.extraUsage });
		// Stored rows retain their individual observation times when a later partial read omits them.
		const windows = clean.windows.map((row, index) => {
			if (!instant(value.windows[index].observedAt) || value.windows[index].observedAt > value.observedAt) throw new Error();
			return { ...row, observedAt: value.windows[index].observedAt, ...sinceKept(row, value.windows[index]) };
		});
		const trial = trialOf(value.trial);
		if (value.probeRequired !== undefined && typeof value.probeRequired !== "boolean" || value.probeRequired === true && !instant(value.invalidatedAt)) throw new Error();
		return { version: value.version, identity: bound, source: value.source, observedAt: value.observedAt, windows, extraUsage: clean.extraUsage, trial, probeRequired: value.probeRequired === true, invalidatedAt: value.probeRequired === true ? value.invalidatedAt : null };
	} catch { throw quotaError("subscription-store-invalid"); }
}
/** Issue #1340: since when the connection has been exhausted with no reset (its earliest such row's `since`, else that row's observation), or null. */
function exhaustedSinceOf(blocked) {
	const open = blocked.filter(value => value.resetAt === null);
	return open.length ? Math.min(...open.map(value => value.since ?? value.observedAt)) : null;
}
function bindingValid(state, identity) { return identity.generation > state.identity.generation || identity.generation === state.identity.generation && identity.owner === state.identity.owner; }
function statusOf(state, identity, at) {
	const windows = state.windows.map(value => ({ ...value, fresh: !state.probeRequired && at - value.observedAt <= SUBSCRIPTION_QUOTA_LIMITS.freshMs && value.observedAt <= at, state: value.state === "exhausted" && (value.resetAt === null || value.resetAt > at) ? "exhausted" : !state.probeRequired && value.state === "available" && value.observedAt <= at && at - value.observedAt <= SUBSCRIPTION_QUOTA_LIMITS.freshMs && (value.resetAt === null || value.resetAt > at) ? "available" : "unknown" }));
	const blocked = windows.filter(value => value.state === "exhausted");
	return { connectionId: identity.connectionId, accountDigest: identity.accountDigest, bucket: identity.bucket, generation: state.identity.generation, version: state.version, observedAt: state.observedAt, source: state.source, fresh: !state.probeRequired && state.observedAt !== null && at - state.observedAt <= SUBSCRIPTION_QUOTA_LIMITS.freshMs, bindingValid: bindingValid(state, identity), state: blocked.length ? "exhausted" : windows.length && windows.every(value => value.state === "available") ? "available" : "unknown", until: blocked.length && blocked.every(value => value.resetAt !== null) ? Math.max(...blocked.map(value => value.resetAt)) : null, blockedUnknownReset: blocked.some(value => value.resetAt === null), exhaustedSince: exhaustedSinceOf(blocked), trialAvailable: state.trial !== null && state.trial.usedBy === null, trialClaimedAt: state.trial?.claimedAt ?? null, retestAt: retestAtOf(state, blocked), probeRequired: state.probeRequired, invalidatedAt: state.invalidatedAt, windows, extraUsage: state.probeRequired ? emptyExtra() : state.extraUsage };
}
/**
 * The limits of a plan that are for a family of models, each with the name its provider gives it and the models it covers (issue #1751).
 * A row of one of them counts for a model it covers and for no other; the 5 hours, the week and every limit that is NOT here count for all.
 *
 * Anthropic, "Claude Fable models on your plan": up to half of the week, and after that the other models go on.
 * https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan
 *
 * `scope` is the limit as the usage reading names it, whole. A row keeps a hash of it (`normalizeClaudeQuota`), in the order its fields came,
 * so a state that is stored already needs no rewrite, and a name, a surface or a field nobody has reviewed makes another limit, which stops the login.
 */
const FAMILY_LIMITS = Object.freeze([
	{ name: "Fable", provider: "anthropic", window: "seven-day", kind: ["weekly_scoped", "weekly"], model: { id: null, display_name: "Fable" }, covers: (id) => id.startsWith("claude-fable-") },
].map(({ kind, model, ...limit }) => Object.freeze({ ...limit, ids: new Set(orders(model).flatMap((m) => orders({ model: m, surface: null })).map((scope) => `${limit.window}:${hash(JSON.stringify([...kind, scope]))}`)) })));
/** An object of two fields, in either order. */
function orders(value) { const [a, b] = Object.entries(value); return [Object.fromEntries([a, b]), Object.fromEntries([b, a])]; }
const familyOf = (row, bucket) => (row?.scope === "scoped" ? FAMILY_LIMITS.find((limit) => limit.window === row.window && bucket === `${limit.provider}:subscription` && limit.ids.has(row.id)) : undefined) ?? null;
/** The family a limit of `provider` is for, by its provider's name for it ("Fable"), or null: then it counts for every model. */
export const limitFamily = (row, provider) => familyOf(row, `${provider}:subscription`)?.name ?? null;
/** The names of those families for `provider`, for a reader of a view that keeps the name and not the id. */
export const limitFamilies = (provider) => FAMILY_LIMITS.filter((limit) => limit.provider === provider).map((limit) => limit.name);
/** A connection's status as it counts for one model: what admission judges, and (issue #1592) the reading after a refusal. */
export function statusForModel(status, modelRef) {
	const at = typeof modelRef === "string" ? modelRef.indexOf("/") : -1;
	if (at < 1) return status;
	const windows = status.windows.filter((row) => { const family = familyOf(row, status.bucket); return family === null || modelRef.slice(0, at) !== family.provider || family.covers(modelRef.slice(at + 1)); });
	if (windows.length === status.windows.length) return status;
	const blocked = windows.filter(row => row.state === "exhausted");
	return { ...status, windows, state: blocked.length ? "exhausted" : windows.length && windows.every(row => row.state === "available") ? "available" : "unknown", until: blocked.length && blocked.every(row => row.resetAt !== null) ? Math.max(...blocked.map(row => row.resetAt)) : null, blockedUnknownReset: blocked.some(row => row.resetAt === null) };
}
/**
 * What admission answers one job of a connection whose stored state is `state` (`fullStatus` its reading at `at`,
 * `statusOf`): the decision of the store's `admit`, which publishes the `next` it may carry (a claimed trial) and nothing
 * else. Pure, so a reader of the published status asks the same rule (`publishedAdmission`, issue #1325).
 */
export function quotaAdmission(state, fullStatus, at, { modelRef = null, attemptId, consumeTrial = true, allowExtraUsage = false, extraUsagePastLimit = true, maxCreditMicros = null, requireExtraUsageKnownDisabled = false } = {}) {
	const status = statusForModel(fullStatus, modelRef);
	if (state.probeRequired) {
		if (status.state === "exhausted") return { ok: false, reason: "subscription-quota", until: status.until, status };
		return { ok: consumeTrial === false, reason: "subscription-observation-required", requiresUsage: true, status };
	}
	if (requireExtraUsageKnownDisabled && status.extraUsage.enabled !== false && !allowExtraUsage) return { ok: false, reason: "subscription-extra-usage", until: null, status };
	// Monitoring preferences do not authorize spending against any observed exhausted bucket.
	const blocked = status.windows.filter(row => row.state === "exhausted");
	if (blocked.length === 0) return { ok: true, reason: status.state === "unknown" ? "subscription-unknown" : "subscription-available", ...(allowExtraUsage ? { creditCapMicros: maxCreditMicros } : {}), status };
	// Issue #1605: a next login (login-next.mjs) goes no further than its plan, whatever its owner lets its own work spend.
	if (allowExtraUsage && extraUsagePastLimit && status.extraUsage.enabled === true) return { ok: true, reason: "subscription-available", creditCapMicros: maxCreditMicros, status };
	const claimant = () => trialClaimant(attemptId);
	if (blocked.every(row => row.resetAt === null) && state.trial !== null) {
		// A preview claims nothing. A trial another attempt already holds refuses it below, like any block,
		// rather than asking a preview, which names no attempt, for one.
		if (consumeTrial === false) {
			if (state.trial.usedBy === null) return { ok: true, reason: "subscription-trial", status };
		} else {
			const usedBy = claimant();
			if (state.trial.usedBy === usedBy) return { ok: true, reason: "subscription-trial", status };
			// The claim time lets a clean run of this trial clear the block (clearTrialEvidence).
			if (state.trial.usedBy === null) return { ok: true, reason: "subscription-trial", next: { ...state, trial: { ...state.trial, usedBy, claimedAt: at } } };
		}
	}
	// Issue #960: an exhaustion that named no reset is tried again by ONE attempt once SUBSCRIPTION_RETEST_MS has
	// passed. The claim is this compare-and-set, so of two hosts reading the same state one writes and the other
	// reads the claim on its retry and is refused; until the trial records again or clears, it holds.
	// The connection's retest, the one `auth status` and the console show (provider refusals are connection-wide).
	if (fullStatus.retestAt !== null && at >= fullStatus.retestAt) {
		if (consumeTrial === false) return { ok: true, reason: "subscription-trial", status };
		return { ok: true, reason: "subscription-trial", next: { ...state, trial: { id: randomUUID(), usedBy: claimant(), auto: true, claimedAt: at } } };
	}
	return { ok: false, reason: "subscription-quota", until: blocked.every(row => row.resetAt !== null) ? Math.max(...blocked.map(row => row.resetAt)) : null, status };
}
/**
 * `quotaAdmission` over a quota as a host published it (subscription-status.mjs), which names no account and no trial's
 * holder: a preview, so it claims nothing. A window says when it resets, so an exhausted one whose reset has passed since
 * the publication counts no longer, by `statusOf`'s own reading. A status that says it is used up and names no window is
 * taken at its word.
 */
export function publishedAdmission(quota, { provider, at, ...options }) {
	const value = object(quota) ? quota : {};
	const observedAt = instant(value.observedAt) ? value.observedAt : null;
	const windows = (Array.isArray(value.windows) ? value.windows : []).map((entry) => ({ ...entry, resetAt: instant(entry?.resetAt) ? entry.resetAt : null, observedAt: instant(entry?.observedAt) ? entry.observedAt : observedAt ?? 0 }));
	if (value.state === "exhausted" && !windows.some((entry) => entry.state === "exhausted")) windows.push({ id: "published", window: "other", scope: "account", usedPercent: null, resetAt: instant(value.until) ? value.until : null, state: "exhausted", observedAt: observedAt ?? 0 });
	const trial = value.trialAvailable === true ? { usedBy: null } : instant(value.trialClaimedAt) ? { usedBy: "another attempt", claimedAt: value.trialClaimedAt } : null;
	const identity = { connectionId: null, accountDigest: null, bucket: `${provider}:subscription`, generation: 0, owner: null };
	const state = { version: 0, identity, source: value.source ?? null, observedAt, windows, extraUsage: { ...emptyExtra(), ...(object(value.extraUsage) ? value.extraUsage : {}) }, trial, probeRequired: value.probeRequired === true, invalidatedAt: null };
	return quotaAdmission(state, statusOf(state, identity, at), at, { ...options, consumeTrial: false });
}
const CAS = `local old = redis.call('GET', KEYS[1]); if (old or '') ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2]); return 1`;

/** Bounded GET/CAS only. Exhaustion without a reset has no TTL and cannot disappear through expiry. */
export function makeSubscriptionQuotaStore({ redis, now = Date.now } = {}) {
	if (typeof redis?.get !== "function" || typeof redis?.eval !== "function") throw quotaError("subscription-store-unavailable");
	const readRaw = async identity => {
		const raw = await redis.get(subscriptionQuotaKey(identity));
		if (raw !== null && raw !== undefined && (typeof raw !== "string" || Buffer.byteLength(raw) > SUBSCRIPTION_QUOTA_LIMITS.payloadBytes)) throw quotaError("subscription-store-invalid");
		return { raw: raw ?? "", state: parseState(raw, identity) };
	};
	async function mutate(value, fn, { bind = false } = {}) {
		const identity = identityOf(value);
		for (let attempt = 0; attempt < SUBSCRIPTION_QUOTA_LIMITS.casAttempts; attempt++) {
			const { raw, state } = await readRaw(identity), at = now();
			if (!instant(at)) throw quotaError("subscription-invalid-clock");
			const status = statusOf(state, identity, at);
			if (!status.bindingValid) return { ok: false, reason: "subscription-stale-binding", status };
			let result = fn(state, status, at);
			// A selected prepare publishes the newer owner/generation even when quota refuses it. Merely
			// considering a fallback must remain read-only and cannot claim a binding or a person's trial.
			if (bind && state.version > 0 && identity.generation > state.identity.generation && !result.next) result = { ...result, next: state };
			if (!result.next) return result;
			const next = { ...result.next, version: state.version + 1, identity };
			const serialized = JSON.stringify(next);
			if (Buffer.byteLength(serialized) > SUBSCRIPTION_QUOTA_LIMITS.payloadBytes) throw quotaError("subscription-store-capacity");
			if (await redis.eval(CAS, 1, subscriptionQuotaKey(identity), raw, serialized) === 1) {
				const { next: _next, ...returned } = result;
				return { ...returned, status: statusOf(next, identity, at) };
			}
		}
		throw quotaError("subscription-store-conflict");
	}
	return {
		async read(value) { const identity = identityOf(value); return statusOf((await readRaw(identity)).state, identity, now()); },
		async invalidate(value, { observedAt } = {}) {
			if (!instant(observedAt)) throw quotaError("subscription-invalid-observation");
			return mutate(value, (state, status, at) => {
				if (observedAt > at || state.observedAt !== null && observedAt < state.observedAt || state.invalidatedAt !== null && observedAt < state.invalidatedAt) return { ok: false, reason: "subscription-stale-evidence", status };
				return { ok: true, next: { ...state, source: state.source ?? "provider-error", observedAt: state.observedAt ?? observedAt, probeRequired: true, invalidatedAt: observedAt } };
			});
		},
		async record(value, evidence, { expectedVersion } = {}) {
			const incoming = cleanObservation(evidence);
			return mutate(value, (state, status, at) => {
				if (expectedVersion !== undefined && expectedVersion !== state.version) return { ok: false, reason: "subscription-stale-state", status };
				const clearsProbe = state.probeRequired && incoming.source !== "provider-error" && expectedVersion === state.version && incoming.observedAt >= state.invalidatedAt;
				if (state.probeRequired && incoming.source !== "provider-error" && !clearsProbe) return { ok: false, reason: "subscription-stale-state", status };
				if (incoming.observedAt > at || state.observedAt !== null && incoming.observedAt < state.observedAt) return { ok: false, reason: "subscription-stale-evidence", status };
				const tied = incoming.observedAt === state.observedAt;
				if (tied && !clearsProbe && !incoming.windows.some(row => {
					const old = state.windows.find(value => value.id === row.id);
					return row.state === "exhausted" && (old?.state !== "exhausted" || old.resetAt !== null && (row.resetAt === null || row.resetAt > old.resetAt));
				})) return { ok: false, reason: "subscription-stale-evidence", status };
				const rows = new Map(state.windows.map(row => [row.id, row]));
				if (incoming.complete && (!tied || clearsProbe)) {
					// A refusal, or a limit this whole reading does not name (issue #1646), is gone, but never one that was met and whose reset is still
					// ahead. Where a met limit's reset is not known, only a reading with room in that limit opens it: its reset may have been known before.
					for (const [id, old] of rows) if (["provider-error", "five-hour", "seven-day", "monthly"].includes(id) && !incoming.windows.some(value => value.id === id) && !(old.state === "exhausted" && (old.resetAt === null ? id !== "provider-error" : old.resetAt > at))) rows.delete(id);
				}
				for (const row of incoming.windows) {
					const old = rows.get(row.id);
					if (tied && !clearsProbe && row.state !== "exhausted") continue;
					if (tied && !clearsProbe && old?.state === "exhausted") {
						rows.set(row.id, withSince({ ...row, resetAt: old.resetAt === null || row.resetAt === null ? null : Math.max(old.resetAt, row.resetAt), observedAt: incoming.observedAt }, old, incoming.observedAt));
						continue;
					}
					if (row.state === "unknown" && old?.state === "exhausted") continue;
					rows.set(row.id, withSince({ ...row, observedAt: incoming.observedAt }, old, incoming.observedAt));
				}
				if (rows.size > SUBSCRIPTION_QUOTA_LIMITS.windows) throw quotaError("subscription-store-capacity");
				return { ok: true, next: { ...state, source: incoming.source, observedAt: incoming.observedAt, windows: [...rows.values()], extraUsage: incoming.source === "provider-error" ? state.extraUsage : incoming.extraUsage, trial: null, ...(clearsProbe ? { probeRequired: false, invalidatedAt: null } : {}) } };
			});
		},
		async admit(value, { modelRef = null, windows = ["five-hour", "seven-day"], attemptId, consumeTrial = true, allowExtraUsage = false, extraUsagePastLimit = true, maxCreditMicros = null, requireExtraUsageKnownDisabled = false } = {}) {
			if (!Array.isArray(windows) || windows.some(value => !["five-hour", "seven-day"].includes(value)) || new Set(windows).size !== windows.length || allowExtraUsage && (!Number.isSafeInteger(maxCreditMicros) || maxCreditMicros <= 0)) throw quotaError("subscription-invalid-policy");
			const result = await mutate(value, (state, fullStatus, at) => {
				return quotaAdmission(state, fullStatus, at, { modelRef, attemptId, consumeTrial, allowExtraUsage, extraUsagePastLimit, maxCreditMicros, requireExtraUsageKnownDisabled });
			}, { bind: consumeTrial !== false });
			// A selected admission may publish a newer binding through CAS, which returns the full connection view.
			return result.status ? { ...result, status: statusForModel(result.status, modelRef) } : result;
		},
		/**
		 * A trial whose run reached the provider and was answered clears the refusals it was trying (issue #960): without
		 * this, a connection whose limit reset would run one job per SUBSCRIPTION_RETEST_MS. Only the attempt holding the
		 * trial (`attemptId`, hashed as admit hashed it), only `provider-error` rows with no reset (a usage read's rows,
		 * Claude's, stay), and only when none is newer than the trial's claim: a refusal recorded after the claim drops
		 * the trial (`record`), so its rows are never cleared by an older answer. A used trial with no claim time (claimed
		 * by an older build) clears nothing, since nothing says its rows predate the run; the next retest or a person's
		 * trial settles it. Probe-required state is left alone, and `observedAt` must lie between the claim and now.
		 */
		async clearTrialEvidence(value, { attemptId, observedAt } = {}) {
			if (!instant(observedAt)) throw quotaError("subscription-invalid-observation");
			const usedBy = trialClaimant(attemptId);
			return mutate(value, (state, status, at) => {
				const refused = heldTrialRefusal(state, status, usedBy);
				if (refused) return refused;
				if (observedAt > at || observedAt < state.trial.claimedAt) return { ok: false, reason: "subscription-stale-state", status };
				const rows = state.windows.filter(row => row.id === "provider-error" && row.resetAt === null);
				return { ok: true, next: { ...state, windows: state.windows.filter(row => !rows.includes(row)), trial: null } };
			});
		},
		/**
		 * A trial whose run never reached the provider gives the trial back (issue #960): the run proved nothing about the
		 * limit, so it must not hold the connection shut for another SUBSCRIPTION_RETEST_MS. Under the same guards as the
		 * clear. An automatic trial is dropped, so the retest is due again at once (`retestAtOf` then reads only the
		 * refusals); a person's trial is unused again, so the next pickup takes it, as the person authorized.
		 */
		async releaseTrial(value, { attemptId } = {}) {
			const usedBy = trialClaimant(attemptId);
			return mutate(value, (state, status) => {
				const refused = heldTrialRefusal(state, status, usedBy);
				if (refused) return refused;
				return { ok: true, next: { ...state, trial: state.trial.auto === true ? null : { id: state.trial.id, usedBy: null } } };
			});
		},
		async grantOneTrial(value, { expectedVersion, actorKind } = {}) {
			if (actorKind !== "person" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw quotaError("subscription-trial-person-required");
			return mutate(value, (state, status) => {
				if (state.version !== expectedVersion) return { ok: false, reason: "subscription-stale-state", status };
				if (!status.blockedUnknownReset || status.windows.some(row => row.state === "exhausted" && row.resetAt !== null) || status.trialAvailable) return { ok: false, reason: "subscription-stale-state", status };
				return { ok: true, next: { ...state, trial: { id: randomUUID(), usedBy: null } } };
			});
		},
	};
}
