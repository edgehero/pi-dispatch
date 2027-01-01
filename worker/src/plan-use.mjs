/**
 * How full each plan is, for showing it (issue #1746, `DES-PLAN-USE-SHOWN`).
 *
 * ONLY WHAT A PROVIDER SAID, AND WHEN. A number here is one the provider gave, with the time it was read. pi-dispatch works out
 * none: its own runs on a plan are counted in words elsewhere, never as a part of a plan. An answer in a shape this file does not
 * know is no number at all.
 *
 * IT IS APART FROM THE QUOTA EVIDENCE, ON PURPOSE. `subscription-quota.mjs` holds what admission judges. Nothing that lets a job
 * start or wait reads this file's key, so a number that is wrong, old or could not be read holds no job (Google AI Ultra's, whose
 * answer a live account confirmed for a used-up month alone, `OQ-064`). Putting Google's number in the quota store was the other way, and
 * there a full month of a misread answer would have stopped every job on the plan.
 *
 * ONE HASH, A FIELD FOR EACH MACHINE (`PLAN_USE_KEY`), written by that machine alone: for each login it keeps, the last number, when a read
 * last failed, and when the plan was last full. It outlives the published status (90 seconds) and the machine's row in the registry, so a
 * page can still say the last number of a machine that is off, with its time; a key for each machine could not be found again then. It names
 * a login by its id and holds no account, no token and no name a person gave.
 *
 * WHAT PI-DISPATCH DID ON A PLAN stands beside it as a count and a time, never as a part of the plan: the runs that ended in the last 7 days
 * and the last one that worked (`runsOn`). OpenAI gives an app no number, so for ChatGPT that is all there is. The machine that keeps a login
 * runs every job on it, so its own run files say all of it, and no page reads the fleet's whole history for one line.
 *
 * A PAGE THAT SHOWS A PLAN ASKS FOR A NEW NUMBER by saying that somebody looks (`PLAN_USE_LOOKED_KEY`). The machine that keeps the
 * login then reads it, at most once in five minutes for each login, whatever the number of pages and consoles: it is the only one
 * that reads it, and it keeps when it last tried in its own key. The read costs nothing, and it renews no sign-in: where the token has ended
 * the old number stays with its time, until a job or a person renews it.
 */
import { createHash } from "node:crypto";
import { LIMIT_NAME_CHARS, SUBSCRIPTION_QUOTA_LIMITS, limitName, quotaReset } from "./subscription-quota.mjs";
import { planLimitRow, plansOfRun } from "./plan-use-view.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";

export const PLAN_USE_KEY = "dispatch:plan-use";
export const PLAN_USE_LOOKED_KEY = "dispatch:plan-use-looked";
/** How long a number is new. After it the bar is grey, and a page that is opened asks for another. */
export const PLAN_USE_FRESH_MS = SUBSCRIPTION_QUOTA_LIMITS.freshMs;
/** How long after a page was opened a machine still reads for it. A page that stays open says it again when it is drawn again. */
export const PLAN_USE_LOOKED_MS = 60_000;
/** How long a machine's field counts after it was written last, which is also how long "last full" is known. A running machine writes each hour. */
export const PLAN_USE_KEEP_MS = 90 * 86_400_000;
export const PLAN_USE_BYTES = 256 * 1024;
const READ_MS = 15_000, DAY_MS = 86_400_000;
export const PLAN_USE_RUN_DAYS = 7;
const LIMITS = Object.freeze({ hosts: 64, logins: 128, windows: 16, models: 16 });
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
const WINDOWS = ["five-hour", "seven-day", "monthly", "other"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const instant = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999;
const orNull = (value) => (instant(value) ? value : null);
const share = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const tidy = (value) => Math.round(value * 100) / 100;

/**
 * Google's answer about a plan in other apps, `v1alpha:getUsagePerUserQuota`:
 * `{ remainingPercentage?, resetTime?, modelUsages?: [{ modelId, usedPercentage? }] }`, read from the public code of two tools that ask
 * for it and from Google's page. A live account whose month was used up answered so (2026-12-30, `OQ-064`), with its zero sent. Google can leave a zero out of its JSON, so with a reset that is still to come a
 * missing `remainingPercentage` is nothing left; without one it says nothing, as `{}` does. A share outside 0 to 100, or of another
 * type, is another shape than this one and gives no number at all. So is an answer without one that has a field nobody here knows, which may hold
 * the number, and one above 0 and up to 1, which may be a fraction of 1: nobody could ask which (`OQ-064`), and a plan at 99% that is "not known" does less
 * harm than an empty one that is full. `models` is each model's part of what was used, 100 together, and never how full a model is: on 2026-12-30 a full month and on 2027-01-01 one with 0% used, after one question, both had 100 for
 * their one model (issue #1874). The question itself showed in the answer some minutes later.
 */
const GOOGLE_FIELDS = ["remainingPercentage", "resetTime", "modelUsages"];
export function normalizeGoogleUse(raw, { observedAt }) {
	const none = { observedAt, windows: [], models: [] };
	if (!object(raw)) return none;
	const resetAt = quotaReset(raw.resetTime, observedAt);
	const ahead = resetAt !== null && resetAt > observedAt;
	const left = raw.remainingPercentage;
	if (left === undefined ? !ahead || !Object.keys(raw).every((key) => GOOGLE_FIELDS.includes(key)) : !share(left) || (left > 0 && left <= 1)) return none;
	const usedPercent = tidy(100 - (left ?? 0));
	const models = !Array.isArray(raw.modelUsages) ? [] : raw.modelUsages.filter((row) => object(row) && MODEL.test(row.modelId) && share(row.usedPercentage ?? 0))
		.map((row) => ({ id: row.modelId, usedPercent: tidy(row.usedPercentage ?? 0) }));
	return {
		observedAt,
		windows: [{ window: "monthly", scope: "account", name: null, usedPercent, resetAt: ahead ? resetAt : null, state: usedPercent >= 100 ? "exhausted" : "available" }],
		models: [...new Map(models.map((row) => [row.id, row])).values()].slice(0, LIMITS.models),
	};
}
/** The normalizer a route's `quota.shown` names (subscription-routes.mjs), held to the table by subscription-routes.test.mjs. */
export const PLAN_USE_NORMALIZERS = Object.freeze({ google: normalizeGoogleUse });

/** What a limit's row says of itself: at its end by its number or by the provider's own word, else open, or null where nobody knows. */
const limitState = (row) => (row.usedPercent === null || row.usedPercent === undefined ? (row.state === "exhausted" ? "exhausted" : "unknown") : row.usedPercent >= 100 ? "exhausted" : "available");
/**
 * The numbers of a quota status, as they are shown: each limit the plan has, one without a number too. The store keeps a limit that a newer answer
 * left out, so a row that is older than the answer says when it was read itself (`at`), and is never passed off as new.
 */
function readingOf(quota) {
	if (!object(quota) || !instant(quota.observedAt) || !Array.isArray(quota.windows)) return null;
	const windows = quota.windows.filter(planLimitRow);
	return windows.length === 0 ? null : { observedAt: quota.observedAt, windows: windows.map((row) => ({ window: row.window, scope: row.scope, name: row.name ?? null, usedPercent: row.usedPercent ?? null, resetAt: row.resetAt, state: limitState(row), ...(instant(row.observedAt) && row.observedAt < quota.observedAt ? { at: row.observedAt } : {}) })), models: [] };
}
const windowOf = (row) => {
	if (!object(row) || !WINDOWS.includes(row.window) || !["account", "scoped"].includes(row.scope) || row.usedPercent !== null && (typeof row.usedPercent !== "number" || !Number.isFinite(row.usedPercent) || row.usedPercent < 0 || row.usedPercent > 10_000)) return null;
	return { window: row.window, scope: row.scope, name: row.scope === "scoped" ? limitName(row.name) : null, usedPercent: row.usedPercent, resetAt: orNull(row.resetAt), state: limitState(row), ...(instant(row.at) ? { at: row.at } : {}) };
};
/** One login's row, rebuilt field by field from what was stored, or null: a stored value is input like any other. */
function entryOf(value) {
	if (!object(value) || typeof value.provider !== "string" || !/^[a-z0-9-]{1,64}$/.test(value.provider)) return null;
	const { reading, full } = value;
	return {
		provider: value.provider,
		of: typeof value.of === "string" && /^[a-f0-9]{16}$/.test(value.of) ? value.of : null,
		reading: !object(reading) || !instant(reading.observedAt) ? null : {
			observedAt: reading.observedAt,
			windows: (Array.isArray(reading.windows) ? reading.windows : []).slice(0, LIMITS.windows).map(windowOf).filter((row) => row !== null),
			models: (Array.isArray(reading.models) ? reading.models : []).slice(0, LIMITS.models).filter((row) => object(row) && MODEL.test(row.id) && share(row.usedPercent)).map((row) => ({ id: row.id, usedPercent: row.usedPercent })),
		},
		askedAt: orNull(value.askedAt),
		failedAt: orNull(value.failedAt),
		full: !object(full) || !instant(full.from) ? null : { from: full.from, until: orNull(full.until), to: orNull(full.to) },
		runs7d: instant(value.runs7d) ? value.runs7d : null, runsToday: instant(value.runsToday) ? value.runsToday : null, workedAt: orNull(value.workedAt),
	};
}
/** A machine's stored rows, `{ id: row }`, or null for a value that is damaged or, by `now`, past its time. */
export function parsePlanUse(raw, { now = null } = {}) {
	if (raw === null || raw === undefined) return {};
	try {
		if (typeof raw !== "string" || Buffer.byteLength(raw) > PLAN_USE_BYTES) return null;
		const value = JSON.parse(raw);
		if (value?.version !== 1 || !object(value.logins) || !instant(value.at) || now !== null && now - value.at > PLAN_USE_KEEP_MS) return null;
		return Object.fromEntries(Object.entries(value.logins).slice(0, LIMITS.logins).filter(([id]) => SAFE.test(id)).map(([id, row]) => [id, entryOf(row)]).filter(([, row]) => row !== null));
	} catch { return null; }
}
/** Every machine's rows, `{ host: { id: row } }`, one that is off with them. A field that is damaged or past its time is left out. */
export async function readPlanUse(redis, { now = Date.now } = {}) {
	const at = now(), fields = Object.entries((await redis.hgetall(PLAN_USE_KEY)) ?? {}).filter(([host]) => SAFE.test(host)).slice(0, LIMITS.hosts);
	return Object.fromEntries(fields.map(([host, raw]) => [host, parsePlanUse(raw, { now: at })]).filter(([, rows]) => rows !== null));
}
/** Somebody looks at a page with a plan on it. It says no more than that, and it goes away by itself. */
export const lookAtPlans = (redis, now) => redis.set(PLAN_USE_LOOKED_KEY, String(now), "PX", PLAN_USE_LOOKED_MS);

/** Since when a plan is full, until when, and when it was last. A plan that is full now has no `to`. */
function fullOf(old, quota, at) {
	if (!object(quota) || !["available", "exhausted", "unknown"].includes(quota.state)) return old;
	if (quota.state === "exhausted") {
		const until = orNull(quota.until);
		if (old !== null && old.to === null) return { ...old, until };
		return { from: orNull(quota.exhaustedSince) ?? orNull(quota.observedAt) ?? at, until, to: null };
	}
	return old === null || old.to !== null ? old : { ...old, to: old.until === null ? at : Math.min(old.until, at) };
}

/**
 * This machine's rows, kept up to date. `tick()` runs beside the published status: it takes over what the quota evidence says, and, while
 * somebody looks, reads each login whose number is older than five minutes. `read(id)` is a read that a person asked for.
 */
export function makePlanUse({ redis, host, runtime, runsSince = () => [], now = Date.now, log = () => {} }) {
	if (!SAFE.test(host)) throw new Error("invalid plan use host");
	let rows = null;
	let written = null;
	let busy = null;
	// The runs of the last days by their job, so a job that was tried again is one run.
	let ran = null;
	const note = (record) => {
		const at = Date.parse(record?.endedAt ?? ""), plans = plansOfRun(record);
		if (typeof record?.jobId !== "string" || !instant(at)) return;
		if (plans.length === 0) ran.delete(record.jobId);
		else ran.set(record.jobId, { at, plans, worked: record.outcome === "completed" });
	};
	const load = async () => {
		if (ran === null) { ran = new Map(); for (const record of runsSince(now() - PLAN_USE_RUN_DAYS * DAY_MS)) note(record); }
		rows ??= parsePlanUse(await redis.hget(PLAN_USE_KEY, host)) ?? {};
	};
	function runsOn(row, old) {
		const at = now(), out = { runs7d: 0, runsToday: 0, workedAt: old.workedAt ?? null }, today = Math.floor(at / DAY_MS);
		for (const [jobId, run] of ran) {
			if (at - run.at > PLAN_USE_RUN_DAYS * DAY_MS) { ran.delete(jobId); continue; }
			if (!run.plans.some((plan) => plan.id === row.id && plan.provider === row.provider)) continue;
			out.runs7d++; if (Math.floor(run.at / DAY_MS) === today) out.runsToday++;
			if (run.worked && run.at > (out.workedAt ?? -1)) out.workedAt = run.at;
		}
		return out;
	}
	const save = async () => {
		const text = JSON.stringify(rows), at = now(), value = JSON.stringify({ version: 1, at, logins: rows });
		// Written again each hour while nothing changes, so what a machine that runs wrote never ends.
		if (written !== null && written.text === text && at - written.at < 3_600_000) return;
		if (Buffer.byteLength(value) > PLAN_USE_BYTES) throw new Error("plan use exceeds its bounds");
		// A machine whose last login was taken out leaves nothing here.
		if (Object.keys(rows).length === 0) await redis.hdel(PLAN_USE_KEY, host);
		else await redis.hset(PLAN_USE_KEY, host, value);
		await redis.pexpire(PLAN_USE_KEY, PLAN_USE_KEEP_MS);
		written = { text, at };
	};
	const readable = (row) => { const { usage, shown } = subscriptionRoute(row.provider).quota; return usage || shown !== null; };
	async function take(id, { signal, renew = true } = {}) {
		const at = now();
		rows[id].askedAt = at;
		try {
			const out = await runtime.usage(id, { signal: signal ?? AbortSignal.timeout(READ_MS), renew });
			// Its token has ended and nobody asked for another: nothing was asked of the provider, so nothing failed.
			if (!renew && out?.reason === "auth-snapshot-too-short") return out;
			if (out?.kind !== "observation") throw Object.assign(new Error("no reading"), { out });
			rows[id].failedAt = null;
			const reading = out.shown ?? readingOf(out.quota);
			if (reading) rows[id].reading = reading;
			return out;
		} catch (error) {
			rows[id].failedAt = at;
			if (error?.out) return error.out;
			throw error;
		}
	}
	function carry(status) {
		const kept = {};
		for (const row of status.connections.filter((one) => one.ownerHost === host && one.state !== "other-host").slice(0, LIMITS.logins)) {
			// Another account behind the same login: what was known is of somebody else's plan.
			const of = typeof row.accountGroup === "string" ? createHash("sha256").update(row.accountGroup).digest("hex").slice(0, 16) : null;
			const old = rows[row.id]?.provider === row.provider && (of === null || rows[row.id].of === of) ? rows[row.id] : { reading: null, askedAt: null, failedAt: null, full: null };
			const seen = subscriptionRoute(row.provider).quota.usage ? readingOf(row.quota) : null;
			const newer = seen !== null && (old.reading === null || seen.observedAt >= old.reading.observedAt);
			kept[row.id] = { provider: row.provider, of: of ?? old.of ?? null, reading: newer ? seen : old.reading, askedAt: old.askedAt, failedAt: newer && old.failedAt !== null && seen.observedAt >= old.failedAt ? null : old.failedAt, full: fullOf(old.full, row.quota, now()), ...runsOn(row, old) };
		}
		rows = kept;
	}
	async function round() {
		await load();
		const status = await runtime.status();
		carry(status);
		// That the key is there says it: it ends by itself, by Valkey's clock. What it holds is the console's, which may be minutes off this one.
		const looked = await redis.get(PLAN_USE_LOOKED_KEY);
		const at = now();
		// A time that is still to come was written by a clock that has been put right since, and holds nothing back.
		const recent = (then) => then !== null && then <= at && at - then <= PLAN_USE_FRESH_MS;
		if (looked !== null && looked !== undefined) {
			const due = status.connections.filter((row) => rows[row.id] !== undefined && row.ownerHost === host && row.state === "connected" && readable(row)
				&& !recent(rows[row.id].reading?.observedAt ?? null) && !recent(rows[row.id].askedAt));
			if (due.length > 0) {
				// Before the reads, so a worker that stops half way does not ask twice.
				for (const row of due) rows[row.id].askedAt = at;
				await save();
				await Promise.all(due.map((row) => take(row.id, { renew: false }).catch(() => log("plan_use_unread", { connection: row.id }))));
			}
		}
		await save();
	}
	const alone = (work) => { const next = (busy ?? Promise.resolve()).catch(() => {}).then(work); busy = next; return next; };
	return {
		/** A run of this machine ended, by its record. Nothing before the first round, which reads the files. */
		ran: (record) => { if (ran !== null) note(record); },
		/** One round; a second one asked while it runs is the same round. */
		tick: () => { if (busy?.ticking) return busy; const next = alone(round).finally(() => { if (busy === next) busy = null; }); next.ticking = true; busy = next; return next; },
		/** A read a person asked for, answered as `runtime.usage` answers it. */
		read: (id, options) => alone(async () => { await load(); carry(await runtime.status()); if (rows[id] === undefined) return runtime.usage(id, options); try { return await take(id, options); } finally { await save().catch(() => log("plan_use_unsaved", {})); } }),
	};
}
export { LIMIT_NAME_CHARS, plansOfRun };
