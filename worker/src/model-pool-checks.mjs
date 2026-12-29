/**
 * Whether a random pool's candidate can answer, known before a run draws it (issue #1108, INT-OPENROUTER-KEY-READ).
 *
 * Today the first sign that a candidate cannot run is a real job drawing it and ending after one call (#1106: an OpenRouter
 * workspace budget was spent). Two checks say it earlier, one line per candidate on the Models page and in doctor:
 *
 * - a FREE read, where the provider answers one without a model call: OpenRouter's `GET /api/v1/key` names the budget
 *   that blocks the key first (`effective_budget`: the key's own limit, a workspace budget or a guardrail's), with its
 *   limit, spend, what is left and when it resets. Doctor makes it on every run with the worker's own key;
 * - a PAID check a person starts: one minimal call per candidate, the way a job reaches the model (model-pool-check-runtime.mjs).
 *
 * A check informs and changes nothing: it never takes a candidate out of a pool, which only the triggers file does, and
 * it writes no cooldown. This module is pure but for `readOpenRouterKey`'s one request, so the console can import it (the
 * admin build inlines it) and say what doctor says, from one function (`poolCheckLine`).
 */
import { createHash } from "node:crypto";
import { formatMicros } from "./money.mjs";
import { modelSelectionProblem, namedPoolOf, splitModelEntry } from "./model-ref.mjs";
import { poolsNamedBy } from "./model-pools.mjs";

/**
 * A trigger row as the paid check binds to it (INT-MODEL-POOL-CHECK-JOB): SHA-256 of the row's own JSON as the triggers
 * file holds it. The console puts it on the queued reference and on each result it reads back, and the worker compares it
 * at pickup: a row that changed in any way since the preview (its pool, its keys, its cap, its image) refuses the check
 * as stale, and an old result is not said of the row as it is now.
 */
export function poolRowDigest(row) {
	return createHash("sha256").update(JSON.stringify(row ?? null)).digest("hex");
}

/**
 * The models a check may ask of an automation: its work's and its review's (`{ work, review }`), an own pool's as written and a shared
 * one's (issue #1683) in every version the file holds, since only a job says which project it is in.
 */
export function poolCandidatesOf(run, modelPools = {}) {
	const shared = (name) => Object.values(modelPools).flatMap((row) => (Object.hasOwn(row, name) ? row[name].candidates : []));
	const own = namedPoolOf(run?.modelSelection) === null && modelSelectionProblem(run?.modelSelection) === null ? run.modelSelection.candidates : [];
	const of = (part) => [...new Set(poolsNamedBy(run).filter((row) => row.part === part).flatMap(({ name }) => shared(name)))];
	return { work: own.length > 0 ? [...own] : of("work"), review: of("review") };
}

/** The reference's one shape (`enqueueModelPoolCheckJob`): its four keys and nothing else. */
export function modelPoolCheckRefOf(ref) {
	if (ref === null || typeof ref !== "object" || Array.isArray(ref) || Object.keys(ref).sort().join() !== "candidate,capMicros,index,rowDigest") return null;
	if (!Number.isSafeInteger(ref.index) || ref.index < 0 || ref.index > 9999 || typeof ref.candidate !== "string" || splitModelEntry(ref.candidate) === null || !/^[a-f0-9]{64}$/.test(ref.rowDigest ?? "") || !Number.isSafeInteger(ref.capMicros) || ref.capMicros <= 0 || ref.capMicros > 100_000_000) return null;
	return { index: ref.index, candidate: ref.candidate, rowDigest: ref.rowDigest, capMicros: ref.capMicros };
}

/** Whether queue data is a check, queued or resolved. */
export function isModelPoolCheck(data) {
	return data?.kind === "model-pool-check" || (data?.kind === "local" && data?.purpose === "model-pool-check") || Boolean(data?.modelPoolCheck);
}

/** The one address the free read asks. Fixed, so no setting can point a worker's key at another host. */
export const OPENROUTER_KEY_URL = "https://openrouter.ai/api/v1/key";

/** The providers with a free read. Every other candidate needs the paid check. */
export const KEY_READ_PROVIDERS = Object.freeze(["openrouter"]);

/** How long the read may take, and the most of its answer read: OpenRouter's answer is under 2 KB. */
export const KEY_READ_LIMITS = Object.freeze({ timeoutMs: 5000, bytes: 64 * 1024 });

/** What a read answered: a budget (or none), a key the provider refused, or no answer it could use. */
export const KEY_READ_STATES = Object.freeze(["read", "key-refused", "read-failed"]);

/** Why a read gave no answer it could use, in a closed set: no provider text reaches a record. */
export const KEY_READ_FAILURES = Object.freeze(["timeout", "network", "status", "too-large", "shape"]);

/**
 * OpenRouter's budget layers (`KeyBudget.scope`), in its enforcement order: guardrail budgets (`workspace_default_member`,
 * `workspace_default_key`, `member`, `api_key`), then a workspace's, then the key's own limit. Any other value reads as
 * `other`, never as one of these.
 */
export const OPENROUTER_BUDGET_SCOPES = Object.freeze(["workspace_default_member", "workspace_default_key", "member", "api_key", "workspace", "key_limit", "other"]);

/** An environment variable's name, as a key's is published: never a value. */
const KEY_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** The latest instant a record may carry, the run records' own ceiling. */
const AT_MAX = 253402300799999;

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const safe = (v) => Number.isSafeInteger(v);
/** Dollars as integer micro-dollars, or null: finite, and within a billion either way. */
const usdMicros = (v) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e9 ? Math.round(v * 1e6) : null);
const instant = (v) => {
	if (typeof v !== "string" || v.length > 40) return null;
	const at = Date.parse(v);
	return Number.isSafeInteger(at) && at >= 0 && at <= AT_MAX ? at : null;
};

/**
 * OpenRouter's answer's `data`, as a read: `{ state: "read", unlimited: true }` where `effective_budget` is null (nothing
 * is budgeted for the key), else the budget that blocks first, in micro-dollars, with when it resets (null for a lifetime
 * budget). `{ state: "read-failed", why: "shape" }` for anything else. Nothing of the answer but these numbers, the
 * scope and the instant is kept: the label, ids and the rest stay out of every record.
 */
export function parseOpenRouterKey(doc) {
	const data = object(doc) ? doc.data : null;
	if (!object(data) || !Object.hasOwn(data, "effective_budget")) return { state: "read-failed", why: "shape" };
	const budget = data.effective_budget;
	if (budget === null) return { state: "read", unlimited: true };
	if (!object(budget)) return { state: "read-failed", why: "shape" };
	const limitMicros = usdMicros(budget.limit_usd);
	const spendMicros = usdMicros(budget.spend_usd);
	const remainingMicros = usdMicros(budget.remaining_usd);
	if (limitMicros === null || limitMicros < 0 || spendMicros === null || spendMicros < 0 || remainingMicros === null) return { state: "read-failed", why: "shape" };
	const resetsAt = budget.resets_at === null || budget.resets_at === undefined ? null : instant(budget.resets_at);
	if (budget.resets_at !== null && budget.resets_at !== undefined && resetsAt === null) return { state: "read-failed", why: "shape" };
	const scope = OPENROUTER_BUDGET_SCOPES.includes(budget.scope) && budget.scope !== "other" ? budget.scope : "other";
	return { state: "read", scope, limitMicros, spendMicros, remainingMicros, resetsAt };
}

/**
 * The free read, one request: `GET https://openrouter.ai/api/v1/key` with the key as a bearer token, straight from this
 * host (the owner's decision, 2026-12-04: on every doctor run, with no proxy), no redirect followed, at most
 * `KEY_READ_LIMITS.timeoutMs` and `KEY_READ_LIMITS.bytes`. NEVER throws, and never puts the key, a header or the
 * provider's text in what it answers: `parseOpenRouterKey`'s read, `{ state: "key-refused" }` for a 401 or a 403, or
 * `{ state: "read-failed", why }` with `why` from `KEY_READ_FAILURES` (and `status`, the code, for an answer that was
 * neither). `fetch` is injected by tests; the default is Node's own.
 */
export async function readOpenRouterKey({ key, fetch: request = globalThis.fetch, timeoutMs = KEY_READ_LIMITS.timeoutMs, maxBytes = KEY_READ_LIMITS.bytes } = {}) {
	if (typeof key !== "string" || key === "" || /[\s\u0000-\u001f\u007f]/.test(key)) return { state: "read-failed", why: "network" };
	let response;
	try {
		response = await request(OPENROUTER_KEY_URL, { method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { authorization: `Bearer ${key}`, accept: "application/json" } });
	} catch (error) {
		return { state: "read-failed", why: error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network" };
	}
	const status = Number.isSafeInteger(response?.status) ? response.status : 0;
	if (status === 401 || status === 403) {
		await discard(response);
		return { state: "key-refused" };
	}
	if (status < 200 || status > 299) {
		await discard(response);
		return { state: "read-failed", why: "status", ...(status >= 100 && status <= 599 ? { status } : {}) };
	}
	try {
		const parts = [];
		let length = 0;
		for await (const part of response.body ?? []) {
			length += part.length;
			if (length > maxBytes) {
				await discard(response);
				return { state: "read-failed", why: "too-large" };
			}
			parts.push(part);
		}
		return parseOpenRouterKey(JSON.parse(Buffer.concat(parts.map((p) => Buffer.from(p))).toString("utf8")));
	} catch (error) {
		return { state: "read-failed", why: error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "shape" };
	}
}

async function discard(response) {
	try {
		await response?.body?.cancel?.();
	} catch {}
}

/**
 * A published key read back through an allowlist, or null (doctor-results.mjs, `keyRead` on a check): another host wrote
 * it, so every field is checked against the shape doctor writes and nothing else is kept. `provider` and `key` (the
 * variable's NAME) say which key was read.
 */
export function keyReadOf(value) {
	if (!object(value) || !KEY_READ_PROVIDERS.includes(value.provider) || typeof value.key !== "string" || !KEY_NAME_RE.test(value.key) || !KEY_READ_STATES.includes(value.state)) return null;
	const out = { provider: value.provider, key: value.key, state: value.state };
	if (value.state === "read-failed") {
		if (!KEY_READ_FAILURES.includes(value.why)) return null;
		out.why = value.why;
		if (value.status !== undefined) {
			if (!safe(value.status) || value.status < 100 || value.status > 599) return null;
			out.status = value.status;
		}
		return out;
	}
	if (value.state === "key-refused") return out;
	if (value.unlimited === true) return { ...out, unlimited: true };
	if (!OPENROUTER_BUDGET_SCOPES.includes(value.scope)) return null;
	const amount = (v, min) => safe(v) && v >= min && Math.abs(v) <= 1e15;
	if (!amount(value.limitMicros, 0) || !amount(value.spendMicros, 0) || !amount(value.remainingMicros, -1e15)) return null;
	if (value.resetsAt !== null && !(safe(value.resetsAt) && value.resetsAt >= 0 && value.resetsAt <= AT_MAX)) return null;
	return { ...out, scope: value.scope, limitMicros: value.limitMicros, spendMicros: value.spendMicros, remainingMicros: value.remainingMicros, resetsAt: value.resetsAt };
}

/** A read's own words for its budget, by its scope. */
export function budgetWord(scope) {
	if (scope === "workspace") return "the workspace budget";
	if (scope === "key_limit") return "the key's own limit";
	return "a guardrail budget";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An instant as "1 Dec, 00:00 UTC": absolute, so a line that names it never changes while nothing changed. */
export function utcWhen(at) {
	if (!safe(at) || at < 0) return "an unknown time";
	const d = new Date(at);
	return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}
/** Micro-dollars as "$1.20"; a negative amount (a budget spent past its limit) as "$0.00". */
export const usd = (micros) => `$${formatMicros(Math.max(0, safe(micros) ? micros : 0))}`;

/**
 * Where a candidate's key comes from on a job (`declaredKeyName`'s rule, handed in by the caller): `run.secrets` (a job
 * resolves it at its start, so doctor never reads it), else the worker's own environment. `{ kind, name }`, or
 * `{ kind: "none" }` for a provider with no key variable.
 */
export const KEY_SOURCES = Object.freeze(["worker", "run-secrets", "none"]);

/**
 * The eleven states a candidate's check line takes (the WorkModels card), each with its tone:
 * `can-run` and `answered` ok; `little-room`, `run-secrets` and `old-result` attention; `budget-spent`, `key-refused` and
 * `call-failed` failed; `not-checked` idle.
 */
export const POOL_CHECK_STATES = Object.freeze({
	"can-run": "ok",
	"little-room": "attention",
	"budget-spent": "failed",
	"key-refused": "failed",
	answered: "ok",
	"call-failed": "failed",
	"not-checked": "idle",
	"run-secrets": "attention",
	"old-result": "attention",
	worked: "ok",
	"run-failed": "attention",
});

/** The states that say a candidate cannot run now: the Models page's banner, doctor's failing line. */
export const CANNOT_RUN_STATES = Object.freeze(["budget-spent", "key-refused", "call-failed"]);

/**
 * A paid check's result, from its run record (`modelPoolCheck` marker): answered where the call answered, else the
 * reason the record names. A refusal before any call (the check went stale, the image cannot run one) says nothing of the
 * candidate, so it is no result here.
 */
export function paidResultOf(record) {
	if (!object(record) || !object(record.modelPoolCheck)) return null;
	const at = Date.parse(record.endedAt ?? record.startedAt ?? "");
	if (!Number.isSafeInteger(at)) return null;
	const costMicros = typeof record.tokens?.cost === "number" && Number.isFinite(record.tokens.cost) && record.tokens.cost >= 0 ? Math.round(record.tokens.cost * 1e6) : null;
	const host = typeof record.host === "string" ? record.host : typeof record.worker === "string" ? record.worker : null;
	if (record.outcome === "completed") return { answered: true, at, host, costMicros };
	if (record.outcome === "policy") return null;
	const reason = typeof record.providerFailure?.kind === "string" && record.reason === "provider-error" ? record.providerFailure.kind : typeof record.reason === "string" ? record.reason : record.outcome;
	return { answered: false, reason: /^[a-z][a-z0-9-]{0,63}$/.test(reason ?? "") ? reason : "failed", at, host, costMicros };
}

/**
 * The newest runs of each model that say whether it can run (issue #1746), `{ ref: { workedAt, host, failedAt, kind } }`, of `records` in any order:
 * the last one that completed, and the last that its provider failed since. A run costs nothing extra to read, and says more than any check. One
 * that made a paid check is a check, and one that ended for another reason says nothing of its model.
 * Beside the model's own row it has one for each that paid, `lastRunOn`'s: a run on a key says nothing of a plan, nor a run on one login of another.
 */
export function lastRunsOf(records, { now = Infinity } = {}) {
	const out = new Map();
	for (const record of records ?? []) {
		if (!object(record) || record.purpose === "model-pool-check" || record.modelPoolCheck || typeof record.provider !== "string" || typeof record.model !== "string") continue;
		const at = Date.parse(record.endedAt ?? "");
		const worked = record.outcome === "completed", failed = record.reason === "provider-error";
		if (!Number.isSafeInteger(at) || at > now || !worked && !failed) continue;
		const ref = `${record.provider}/${record.model}`, one = {
			workedAt: worked ? at : null, host: worked && typeof record.host === "string" ? record.host : null,
			failedAt: failed ? at : null, kind: failed && /^[a-z][a-z0-9-]{0,63}$/.test(record.providerFailure?.kind ?? "") ? record.providerFailure.kind : null,
		};
		// A failed run may have made no call that counts, so its login is the one it was started on.
		const plans = (Array.isArray(record.logins) ? record.logins : []).filter((at) => at?.provider === record.provider && typeof at.id === "string").map((at) => at.id);
		for (const key of [ref, ...(plans.length === 0 ? [""] : plans).map((payer) => payerKey(ref, payer))]) out.set(key, newestRun(out.get(key), one));
	}
	return out;
}
const payerKey = (ref, payer) => `${ref}\n${payer}`;
const newestRun = (a, b) => (a === undefined ? b : {
	...((b.workedAt ?? -1) > (a.workedAt ?? -1) ? { workedAt: b.workedAt, host: b.host } : { workedAt: a.workedAt, host: a.host }),
	...((b.failedAt ?? -1) > (a.failedAt ?? -1) ? { failedAt: b.failedAt, kind: b.kind } : { failedAt: a.failedAt, kind: a.kind }),
});
/**
 * Of `lastRunsOf`'s answer the newest runs of `ref` that `logins` paid for, the ids of the plans a job would run on: none is its key, and null is
 * not known, where any run of the model counts. Null where there is none.
 */
export function lastRunOn(runs, ref, logins) {
	if (logins === null) return runs.get(ref) ?? null;
	return (logins.length === 0 ? [""] : logins).map((payer) => runs.get(payerKey(ref, payer))).filter((row) => row !== undefined).reduce((all, row) => newestRun(all, row), undefined) ?? null;
}

/**
 * One candidate's check line, the words doctor and the console both say (issue #1108). Inputs:
 * - `provider`: the candidate's provider;
 * - `keySource`: `{ kind, name }` (`KEY_SOURCES`);
 * - `keyRead`: the freshest free read of that key on a host, `keyReadOf`'s shape plus `{ host, at, stale }`, or null;
 * - `capMicros`: the job cap a run of that trigger holds, or null;
 * - `paid`: the newest paid check's result (`paidResultOf`, plus `stale`), or null;
 * - `ran`: its newest runs (`lastRunsOf`), or null. A run that worked is the check: it is the line unless something newer says that the model cannot
 *   run, and a model that ran is never called not checked. The line then has `at`, so a page can write the time its own way.
 * The newer of the two results speaks; a stale one says when it was read. Answers `{ state, tone, text, how }`.
 */
export function poolCheckLine({ provider, keySource = { kind: "worker" }, keyRead = null, capMicros = null, paid = null, ran = null } = {}) {
	const free = KEY_READ_PROVIDERS.includes(provider);
	const freeLine = keyRead && keyRead.state !== "read-failed" && keySource.kind === "worker" ? freeReadLine(keyRead, capMicros) : null;
	const paidLine = paid ? paidCheckLine(paid) : null;
	const newest = [freeLine && { line: freeLine, at: keyRead.at, stale: keyRead.stale }, paidLine && { line: paidLine, at: paid.at, stale: paid.stale }]
		.filter(Boolean)
		.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
	const ranAt = Math.max(ran?.workedAt ?? -1, ran?.failedAt ?? -1);
	if (ranAt >= 0 && !(newest && newest.stale !== true && CANNOT_RUN_STATES.includes(newest.line.state) && (newest.at ?? 0) > ranAt)) {
		if ((ran.failedAt ?? -1) > (ran.workedAt ?? -1)) return { ...line("run-failed", `Its provider failed its last run, ${utcWhen(ran.failedAt)}`, `${ran.workedAt === null || ran.workedAt === undefined ? "No run of it worked in the last 30 days" : `It last worked ${utcWhen(ran.workedAt)}`}.`), at: ran.failedAt };
		return { ...line("worked", `Worked ${utcWhen(ran.workedAt)}`, `Its newest completed run${ran.host ? `, on ${ran.host}` : ""}.`), at: ran.workedAt };
	}
	if (newest) {
		if (newest.stale === true) return line("old-result", `Read on ${utcWhen(newest.at)}, so it may no longer hold`, `${newest.line.text}. ${newest.line.how}`);
		return newest.line;
	}
	if (keySource.kind === "run-secrets") return line("run-secrets", `Not checked: ${keySource.name} comes from run.secrets`, "Doctor reads only the worker's own keys. A paid check resolves it as a job does.");
	if (free && keySource.kind === "worker" && keyRead?.state === "read-failed") return line("not-checked", "Not checked: the free key read failed", `Doctor on ${keyRead.host ?? "a host"} could not read the key at ${utcWhen(keyRead.at)} (${keyRead.why}${keyRead.status ? ` ${keyRead.status}` : ""}).`);
	if (free) return line("not-checked", "Not checked: no free key read yet", "Doctor reads the worker's own key on each run.");
	return line("not-checked", `Not checked: ${provider} has no free read`, `${provider} has no free read. A paid check makes one call.`);
}

function line(state, text, how) {
	return { state, tone: POOL_CHECK_STATES[state], text, how };
}

function freeReadLine(read, capMicros) {
	const how = `Free key read by doctor on ${read.host ?? "a host"}, ${utcWhen(read.at)}.`;
	if (read.state === "key-refused") return line("key-refused", "Cannot run: OpenRouter refused the key", how);
	if (read.unlimited === true) return line("can-run", "Can run: no budget applies to the key", how);
	const resets = read.resetsAt === null ? "" : `, resets ${utcWhen(read.resetsAt)}`;
	const amounts = `${usd(read.remainingMicros)} of ${usd(read.limitMicros)} left`;
	if (read.remainingMicros <= 0) return line("budget-spent", `Cannot run: ${budgetWord(read.scope)} is spent, ${usd(read.spendMicros)} of ${usd(read.limitMicros)}${resets}`, how);
	if (safe(capMicros) && capMicros > 0 && read.remainingMicros < capMicros) return line("little-room", `${amounts}: less than one job cap (${usd(capMicros)})${resets}`, how);
	return line("can-run", `Can run: ${budgetWord(read.scope)} has ${amounts}${resets}`, how);
}

function paidCheckLine(paid) {
	const how = `Paid check on ${paid.host ?? "a host"}, ${utcWhen(paid.at)}${paid.costMicros === null || paid.costMicros === undefined ? "" : `, ${usd(paid.costMicros)}`}.`;
	if (paid.answered) return line("answered", "Answered one call", how);
	return line("call-failed", `Cannot run: the check call ended ${paid.reason}`, how);
}

/** The most one paid check's call may hold: one short call, far below a dollar for any builtin model. */
export const POOL_CHECK_CAP_MAX_MICROS = 1_000_000;
/** A cap left blank is the largest call's bound rounded up to this step: a cent. */
export const POOL_CHECK_CAP_STEP_MICROS = 10_000;

/**
 * Which of a pool's candidates one paid check calls, for the console's preview and doctor's `--check-pools` alike:
 * `settled(ref)` says why a candidate needs no call (a free read already speaks for it) or null; `boundOf(ref)` is the
 * most its one call can be bounded at (`checkCallBoundMicros`), or null where that cannot be said. `capMicros` null is a
 * cap left blank: the least that admits every candidate, to the cent. Answers `{ capMicros, calls: [{ ref, bound }],
 * left: [sentence] }`, or `{ refusal }` where even that cap would pass `POOL_CHECK_CAP_MAX_MICROS`.
 */
export function planPoolCheck(candidates, { capMicros = null, settled = () => null, boundOf = () => null } = {}) {
	const left = [];
	const bounded = [];
	for (const ref of candidates.slice(0, 16)) {
		const why = settled(ref);
		if (why) { left.push(`${ref} is left out: ${why}`); continue; }
		const bound = boundOf(ref);
		if (!safe(bound) || bound < 0) { left.push(`${ref} is left out: its price or output limit is not known here, so no capped call can be bounded`); continue; }
		bounded.push({ ref, bound });
	}
	const largest = bounded.reduce((most, c) => Math.max(most, c.bound), 0);
	const cap = capMicros ?? Math.max(POOL_CHECK_CAP_STEP_MICROS, Math.ceil(largest / POOL_CHECK_CAP_STEP_MICROS) * POOL_CHECK_CAP_STEP_MICROS);
	if (cap > POOL_CHECK_CAP_MAX_MICROS) return { refusal: `a call to one of these candidates needs more than ${usd(POOL_CHECK_CAP_MAX_MICROS)}, the most a check holds` };
	const calls = bounded.filter((c) => c.bound <= cap);
	for (const c of bounded) if (c.bound > cap) left.push(`${c.ref} is left out: its one call needs up to ${usd(c.bound)}, above this ${usd(cap)} cap`);
	return { capMicros: cap, calls, left };
}
