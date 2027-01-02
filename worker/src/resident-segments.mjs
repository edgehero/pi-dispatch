/**
 * A resident's spend in segments (issue #1136, `DES-RESIDENT-SUPERVISOR` "Segments" and "Settlement",
 * `DES-RUN-BUDGET-LEDGER`, `DES-DOLLAR-RESERVE-AND-SETTLE`). A segment is exactly one container lifetime and ends at
 * 00:00:00 UTC at the latest, so one segment is one hold, settled by that container's own signed exit line.
 *
 *   open(entry, t)        before the container starts: the reservation is the entry's day hold less what its segments
 *                         of the same UTC day settled or still hold. It is reserved over the job's own ledgers
 *                         (`dollarLedgers`: the deployment's windows, the scoped rows of the resident's folder and
 *                         project, and the model rows of its models) and recorded as hold `h<seq>` in the day's ledger
 *                         hash (`resident:budget:<name>:<YYYY-MM-DD>`) in ONE script (the ledger's `reserveHold`, issue
 *                         #1149), and becomes the container's `PI_MAX_COST_MICROS`. Nothing left of the day hold is a
 *                         keyless start (cap 0, no key).
 *   settle(name, hold, result)  at every segment close: with a verified exit line at `max(C, min(R, C + U + I))` under
 *                         a rule per `FLOOR_COUNTERS` member (`residentSettlement`), without one at the reservation as
 *                         `settled-crashed`. Into the window keys captured at the reserve, so a segment opened at
 *                         23:59:59 UTC counts to its own day.
 *   release(name, hold)   a start given up before its container ran: the hold is given back whole.
 *   walk(name)            the boot settlement of a new lease holder: every hold still `held` on every day listed in
 *                         `resident:budget-days:<name>` is floored (`settled-crashed`), since no segment of this
 *                         resident runs while its new holder has not started one.
 *   settleCrashed(name, day, belowSeq)  floors every earlier hold still `held` in one day: safe without a wait hold,
 *                         because the lease means two segments of one resident never run at once.
 *
 * Every method answers rather than throws: a Valkey fault is a refused start (`budget-unreadable`) at the reserve, and
 * a hold left `held` at the settle, which the next reserve of the same resident floors. A floored hold keeps the whole
 * reservation in every window, the money-safe side.
 *
 * EVERY VALKEY CALL IS BOUNDED (`boundMs`, 2 s, the bound of every lease and state call, `boundedClient`): the worker's
 * client queues a command against an unreachable server forever (`maxRetriesPerRequest: null`), and the supervisor's
 * step awaits these calls. A call past its bound answers ETIMEDOUT: an open refuses `budget-unreadable`, a settle leaves
 * the hold `held` (logged) for the walk or the next open to floor. A command given up on may still run once the server
 * answers: each ledger move is a compare-and-set, so a late one moves nothing twice, and a reservation is one script with
 * its record (issue #1149), as a release or a settlement is one script with its windows' give-back or settlement (issue
 * #1156), so a late one leaves the windows and the record moving together. An open whose reserve did not answer follows it
 * with the ledger's `releaseHold` on the same client, which runs after the script if the script ran at all, and gives the
 * windows back in its own step only if it finds the hold held. A release or a settle that does not answer leaves the hold
 * to the walk or the next open: one that never ran leaves the hold `held`, with its windows keeping it, and it is floored
 * there; one that runs after its bound leaves it `released` or `settled` with its windows moved in the same step.
 *
 * A SPENT DAY (`spent` in the day's hash): the settle of a segment that ended on a spent hold (a verified line, reason
 * `resident-hold-spent`) marks its day in the same step as the move, and `open` answers keyless while the mark is
 * there, so the rest of that UTC day starts with no key whichever worker or process reserves it, a restart's or a new
 * lease holder's included. The next day's hash has no mark.
 */

import { DOLLAR_CAP_REASON, DOLLAR_KEY_PREFIX, FLOOR_COUNTERS, dollarLedgers, dollarWindowFits, dollarWindowPlan, holdDeltas, logSettledKeys, meteredMicros } from "./dollar-budget.mjs";
import { RUN_BUDGET_TOO_MANY_WINDOWS, makeRunBudgetLedger } from "./run-budget-ledger.mjs";
import { RESIDENT_BUDGET_PREFIX, RESIDENT_STATE_BOUND_MS, addResidentBudgetDay, listResidentBudgetDays, removeResidentBudgetDay } from "./resident-state.mjs";
import { parseExitTokens, parseExitUsage } from "./run-history.mjs";

/** The refusal of a reservation a dollar window would not take, and of one Valkey did not answer (`RESIDENT_REFUSAL_REASONS`). */
export const RESIDENT_DOLLAR_CAP_REASON = DOLLAR_CAP_REASON;
export const RESIDENT_BUDGET_UNREADABLE = "budget-unreadable";
/**
 * Issue #1163: the refusal of a segment whose hold would cover more dollar windows than its record carries
 * (`RUN_BUDGET_MAX_KEYS`). A resident's own ledgers come to at most 27 of the 60 (a test holds it), so only a ledger
 * kind added later without raising that bound meets it; named, so it never reads as Valkey not answering.
 */
export const RESIDENT_WINDOWS_TOO_MANY = "dollar-windows-too-many";
/**
 * The verified exit line's reason for a segment the runner ended on a spent hold (`INT-RUNNER-EXIT-CODE-PROTOCOL`, code
 * 2): its settle marks the day spent, and the supervisor reads it as a planned end.
 */
export const RESIDENT_HOLD_SPENT_REASON = "resident-hold-spent";

/**
 * `redis` with every method's answer bounded at `boundMs`: a call that has not answered by then rejects with code
 * ETIMEDOUT, the way the lease's and the state's calls do (resident-lease.mjs, resident-state.mjs), and the timer is
 * cleared when it does answer. Everything else on the client is passed through.
 */
export function boundedClient(redis, boundMs = RESIDENT_STATE_BOUND_MS) {
	return new Proxy(redis, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (typeof value !== "function") return value;
			return (...args) => {
				let timer;
				return Promise.race([
					Promise.resolve()
						.then(() => value.apply(target, args))
						.finally(() => clearTimeout(timer)),
					new Promise((_resolve, reject) => {
						timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${boundMs} ms`), { code: "ETIMEDOUT" })), boundMs);
					}),
				]);
			};
		},
	});
}

/**
 * The resident rule of each `FLOOR_COUNTERS` member (`DES-RESIDENT-SUPERVISOR`, "Settlement"), read against its meaning
 * in image/runner/src/usage-meter.mjs. C is `costChargedMicros`, U `unansweredBoundMicros`, I `inflightBoundMicros`,
 * R the reservation. A counter above 0 is settled by its rule:
 *   - `inflight`: through I; R when I is absent.
 *   - `unanswered`: through U; R when U is absent.
 *   - `charged`: C stands, even above R, since the guard charged the call in full.
 *   - `charged-unless-children`: C, since the guard charged each such call at least its whole bound; R when the line
 *     names child processes (or cannot say how many), since a child whose cap was dropped charges nothing.
 *   - `reservation`: R.
 * `unpriced` is `charged-unless-children` rather than R: every failed classify on a decision model is one (pi's
 * classifier returns no usage on an error), and the guard already charged it its whole pre-call bound. A counter with
 * no row here settles at R until one is written.
 */
export const RESIDENT_FLOOR_RULES = Object.freeze({
	unresolved: "inflight",
	unpriced: "charged-unless-children",
	boundExceeded: "charged",
	longContext: "charged",
	costUnjudged: "reservation",
	costUnanswered: "unanswered",
	costUnreported: "charged-unless-children",
	unmeteredChildren: "reservation",
});

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** The highest seq a floor of a whole day passes as its bound: every hold of that day is below it. */
const EVERY_SEQ = Number.MAX_SAFE_INTEGER;

/** The UTC day of `t`, `YYYY-MM-DD`: the day a segment that opens at `t` reserves and settles in. */
export function residentDayOf(t) {
	return new Date(t).toISOString().slice(0, 10);
}

/**
 * How one segment's hold settles, from what its container reported. PURE. Returns `{ settledMicros, basis, state, why }`:
 * `basis` is `per-call` or `reservation` (`RESIDENT_HOLD_BASES`), `state` is `settled` or `settled-crashed`, and `why`
 * names what floored it at the reservation (a counter, `unverified`, `no-charge`, `cost-unread`), null on the per-call
 * branch.
 *
 * VERIFIED (the caller's `verified`: the line is signed with that container's own exit key and its `code` is the
 * container's exit code, which holds for a line written after the worker's own SIGTERM too), and the line says
 * `metered: true` with a `costCapMicros` present and not above R. Anything else has no verified line and settles at R
 * as `settled-crashed`.
 *
 * With a verified line: `max(C, min(R, C + U + I))`, never below `meteredMicros(cost)`, under `RESIDENT_FLOOR_RULES`. A
 * field that is absent means unknown, never 0: an absent counter, an absent C, or a cost that does not convert settles
 * at R (and never below C). U and I absent with their counters at 0 add nothing.
 */
export function residentSettlement({ tokens, reservedMicros, verified = false }) {
	if (!isCount(reservedMicros)) throw new TypeError("reservedMicros must be a non-negative safe integer of micro-dollars");
	const R = reservedMicros;
	if (verified !== true || !isObject(tokens) || tokens.metered !== true || !isCount(tokens.costCapMicros) || tokens.costCapMicros > R) return { settledMicros: R, basis: "reservation", state: "settled-crashed", why: "unverified" };
	const C = isCount(tokens.costChargedMicros) ? tokens.costChargedMicros : null;
	const metered = meteredMicros(tokens.cost);
	const floor = (why) => ({ settledMicros: Math.max(R, C ?? 0, metered ?? 0), basis: "reservation", state: "settled", why });
	if (C === null) return floor("no-charge");
	if (metered === null) return floor("cost-unread");
	const U = isCount(tokens.unansweredBoundMicros) ? tokens.unansweredBoundMicros : null;
	const I = isCount(tokens.inflightBoundMicros) ? tokens.inflightBoundMicros : null;
	for (const key of FLOOR_COUNTERS) {
		const n = tokens[key];
		if (!isCount(n)) return floor(key);
		if (n === 0) continue;
		const rule = Object.hasOwn(RESIDENT_FLOOR_RULES, key) ? RESIDENT_FLOOR_RULES[key] : "reservation";
		if (rule === "inflight" && I !== null) continue;
		if (rule === "unanswered" && U !== null) continue;
		if (rule === "charged") continue;
		if (rule === "charged-unless-children" && tokens.childProcesses === 0) continue;
		return floor(key);
	}
	return { settledMicros: Math.max(C, Math.min(R, C + (U ?? 0) + (I ?? 0)), metered), basis: "per-call", state: "settled", why: null };
}

/**
 * What ONE model window of a segment settles at (`DES-RESIDENT-SUPERVISOR`, "Windows"). PURE. `settledMicros` and
 * `basis` are `residentSettlement`'s for the segment. On the per-call branch a model window is charged that model's own
 * cost from the line's `usage.models` rows plus the segment's U and I (not split by model) and the part of C the rows
 * do not carry (`C - meteredMicros(cost)`: the long-context tier, the bound charged for an unpriced or unreported
 * call), never above the segment's settlement. When the rows cannot say (no ledger while calls were made, rows folded,
 * spend on no model, a row whose cost does not convert) and on the reservation branch, the segment's settlement.
 * `ref` is the lowercased `provider/model`.
 */
export function residentModelSettlement({ ref, settledMicros, basis, tokens, usage }) {
	if (basis !== "per-call" || !isObject(tokens)) return settledMicros;
	const C = tokens.costChargedMicros;
	const metered = meteredMicros(tokens.cost);
	if (!isCount(C) || metered === null) return settledMicros;
	const extra = (isCount(tokens.unansweredBoundMicros) ? tokens.unansweredBoundMicros : 0) + (isCount(tokens.inflightBoundMicros) ? tokens.inflightBoundMicros : 0) + Math.max(0, C - metered);
	if (usage === null || usage === undefined) return tokens.calls === 0 ? Math.min(settledMicros, extra) : settledMicros;
	if (!isObject(usage) || usage.truncated !== 0 || !Array.isArray(usage.models)) return settledMicros;
	if (usage.models.some((r) => r?.provider === "other" && r?.model === "other" && !(r.cost === 0))) return settledMicros;
	let own = 0;
	for (const r of usage.models) {
		if (typeof r?.provider !== "string" || typeof r?.model !== "string" || `${r.provider}/${r.model}`.toLowerCase() !== ref) continue;
		const micros = meteredMicros(r.cost);
		if (micros === null) return settledMicros;
		own += micros;
	}
	return Math.min(settledMicros, own + extra);
}

/**
 * A day's spend from its ledger read (`makeRunBudgetLedger`'s `read`), PURE: `{ settledMicros, heldMicros,
 * crashedMicros }`, the last being the part of `settledMicros` counted at a reservation after a crash (issue #1889), since a
 * person's last new limit where there is one (#1906): what a crash took before it was given back already. A held hold
 * counts its reservation; a settled one what it settled at (its reservation when that was not recorded); a
 * `settled-crashed` one its reservation; a released one nothing. A hold whose amount cannot be read makes the day
 * unknown (`{ unknown: true }`), which the next reservation reads as nothing left.
 */
export function residentDaySpendOf(read) {
	if (read?.absent === true) return { settledMicros: 0, heldMicros: 0, crashedMicros: 0 };
	if (!Array.isArray(read?.holds)) return { unknown: true };
	let settledMicros = 0;
	let heldMicros = 0;
	let crashedMicros = 0;
	for (const hold of read.holds) {
		if (hold.state === "released") continue;
		const reserved = hold.amountMicros;
		if (!isCount(reserved)) return { unknown: true };
		if (hold.state === "held") heldMicros += reserved;
		else if (hold.state === "settled") settledMicros += isCount(hold.settledMicros) ? hold.settledMicros : reserved;
		else {
			settledMicros += reserved;
			if (!(hold.seq <= read.moreSeq)) crashedMicros += reserved;
		}
	}
	return { settledMicros, heldMicros, crashedMicros, ...(isCount(read.moreMicros) && read.moreMicros > 0 && { moreMicros: read.moreMicros }) };
}

/** The most a day may settle and hold: its day hold, and what a person's new limit took out of the count (issue #1906). */
export const residentDayLimit = (spend, holdMicros) => holdMicros + (isCount(spend?.moreMicros) ? spend.moreMicros : 0);

/**
 * Whether a day's hold (`holdMicros`) is gone because a segment that ended without its signed last line was counted at
 * its whole reservation, and not because it was used up (issue #1889), from `readResidentDaySpend`'s answer. A day marked
 * `spent` was used up, whatever crashed before; a day with some of its hold left, or still held, is neither.
 */
export function residentDayCrashed(spend, holdMicros) {
	return Boolean(spend) && !spend.unreadable && !spend.unknown && spend.spent === false && isCount(holdMicros) && isCount(spend.settledMicros) && spend.heldMicros === 0 && spend.crashedMicros > 0 && spend.settledMicros >= residentDayLimit(spend, holdMicros);
}

/** Whether a day has a new limit of which nothing was used yet (issue #1906). One that still runs keyless never got to it. */
export const residentDayGiven = (spend) => isCount(spend?.moreMicros) && spend.moreMicros > 0 && spend.moreMicros === spend.settledMicros;

/** What a surface says of such a day. */
export const RESIDENT_DAY_CRASHED_TEXT = "counted as spent after a crash, AI off until 00:00 UTC";

/**
 * `name`'s spend on the UTC day of `now`, read from its day hash for doctor, the CLI and the console:
 * `{ day, settledMicros, heldMicros, crashedMicros, spent }`, `{ day, unknown: true, spent }` when a hold's amount cannot be read, or
 * `{ day, unreadable: code }` when Valkey did not answer within `boundMs`. Never throws.
 *
 * `spent` is the day's `spent` mark (A SPENT DAY above), true or false: whether the day is spent comes from the mark the
 * worker writes, never from the amounts. A segment that holds its key reserves the whole rest of the hold, so settled
 * plus held equals the hold while it runs and the day is not spent; and a segment that ended on a spent hold may settle
 * below its reservation, so the day is spent with money left over.
 */
export async function readResidentDaySpend(redis, name, { now = Date.now(), boundMs = 2_000 } = {}) {
	const day = residentDayOf(now);
	let timer;
	try {
		const read = await Promise.race([
			makeRunBudgetLedger({ redis, keyPrefix: RESIDENT_BUDGET_PREFIX }).read(`${name}:${day}`),
			new Promise((resolve) => {
				timer = setTimeout(() => resolve({ error: "ETIMEDOUT" }), boundMs);
			}),
		]);
		if (read?.error) return { day, unreadable: read.error };
		return { day, ...residentDaySpendOf(read), spent: read?.spent === true };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The segments of every resident this worker serves. Arguments:
 *
 *   redis          the worker's Valkey client
 *   dollarInputs   `(entry) => { caps, scope, project, other, models }`: the job's ledgers for this entry, read at each
 *                  reserve (the deployment's windows from the effective settings, `dollarCapsFor` of the resident's
 *                  folder, `projectDollarCapsFor` of its project, `modelDollarRows` of its models)
 *   ledger         `makeRunBudgetLedger` under `RESIDENT_BUDGET_PREFIX` (built over the bounded client when not given)
 *   boundMs        the bound on every Valkey call (`boundedClient`), 2 s
 *   now, log       seams; `log` takes event names and closed words, never a value
 */
export function makeResidentSegments({ redis: client, dollarInputs = () => ({}), now = Date.now, log = () => {}, boundMs = RESIDENT_STATE_BOUND_MS, ledger: given = null }) {
	const redis = boundedClient(client, boundMs);
	const ledger = given ?? makeRunBudgetLedger({ redis, keyPrefix: RESIDENT_BUDGET_PREFIX, now, log });
	const idOf = (name, day) => `${name}:${day}`;

	/** One day's spend, with `spent` true when the day is marked spent, or `{ error }`. */
	const daySpend = async (name, day) => {
		const read = await ledger.read(idOf(name, day));
		if (read?.error) return { error: read.error };
		return { ...residentDaySpendOf(read), spent: read?.spent === true };
	};

	/** Takes `day` off the listed days once its hash holds no `held` hold. Best effort: a day left listed is walked again. */
	const unlistIfDone = async (name, day) => {
		const read = await ledger.read(idOf(name, day));
		if (read?.error || (read.holds ?? []).some((h) => h.state === "held")) return;
		try {
			await removeResidentBudgetDay(redis, name, day);
		} catch {
			// listed a while longer: the next walk reads it again
		}
	};

	/**
	 * Floor every hold still `held` on every listed day (`settled-crashed`), below `belowSeq` on `day` and every one on the
	 * others; `keep` is a day never taken off the list here (the day a reservation is about to record a hold in). Called
	 * only while no segment of this resident runs. `{ settled: [{ day, seqs }] }` or `{ error }`.
	 */
	const floorListed = async (name, { day = null, belowSeq = EVERY_SEQ, keep = null } = {}) => {
		let days;
		try {
			days = await listResidentBudgetDays(redis, name);
		} catch (error) {
			return { error: typeof error?.code === "string" ? error.code : "valkey" };
		}
		const settled = [];
		for (const listed of days) {
			const out = await ledger.settleCrashed(idOf(name, listed), listed === day ? belowSeq : EVERY_SEQ);
			if (out?.error) return { error: out.error };
			if (out.settled.length > 0) {
				settled.push({ day: listed, seqs: out.settled });
				log("resident_hold_floored", { name, day: listed, seqs: out.settled });
			}
			if (listed !== keep) await unlistIfDone(name, listed);
		}
		return { settled };
	};

	return {
		/**
		 * Reserve the segment that opens at `t` for `entry` (a model-side entry, `dayHoldMicros` its day hold):
		 *   `{ hold, cap, todayMicros }`  the reservation is held: `cap` is the container's `PI_MAX_COST_MICROS`, `hold`
		 *                                 what `settle` and `release` take, `todayMicros` the day's settled and held
		 *                                 amounts with it;
		 *   `{ keyless: true, todayMicros }`  nothing is left of the day hold, or the day is marked spent: the container
		 *                                 starts with no key and cap 0;
		 *   `{ refused: reason }`          `dollar-cap` (a dollar window would not take it), `budget-unreadable`
		 *                                 (Valkey did not answer) or `dollar-windows-too-many` (more windows than a hold's
		 *                                 record carries): a refused start, never a restart.
		 * The day is listed before any hold can be held in it, so a crash at any step leaves no hold the boot walk cannot
		 * find; holds of earlier segments still `held` (a settlement that did not reach Valkey) are floored first.
		 */
		// `notional` (issue #1218): a session on a subscription with no paid extra usage, whose calls cost nothing on the books
		// (as a job's do, #1008): its day hold is reserved as the day's allowance in the resident's own ledger, in no dollar
		// window, so the deployment's, project's and model caps stay free for paid work.
		async open(entry, t, { notional = false } = {}) {
			const name = entry.name;
			const day = residentDayOf(t);
			const id = idOf(name, day);
			const unreadable = (op, code) => {
				log("resident_reserve_unreadable", { name, op, code: typeof code === "string" ? code : "valkey" });
				return { refused: RESIDENT_BUDGET_UNREADABLE };
			};
			const seq = await ledger.nextSeq(id);
			if (seq?.error) return unreadable("seq", seq.error);
			try {
				await addResidentBudgetDay(redis, name, day);
			} catch (error) {
				return unreadable("day", error?.code);
			}
			const floored = await floorListed(name, { day, belowSeq: seq, keep: day });
			if (floored.error) return unreadable("floor", floored.error);
			const spent = await daySpend(name, day);
			if (spent.error) return unreadable("read", spent.error);
			const hold = isCount(entry.dayHoldMicros) ? entry.dayHoldMicros : 0;
			const used = spent.unknown ? hold : spent.settledMicros + spent.heldMicros;
			// A day a segment spent stays keyless, whatever its settlement left of the hold.
			const remaining = spent.spent ? 0 : Math.max(0, residentDayLimit(spent, hold) - used);
			if (remaining === 0) {
				await unlistIfDone(name, day);
				return { keyless: true, todayMicros: used };
			}
			const inputs = notional === true ? {} : (dollarInputs(entry) ?? {});
			const ledgers = notional === true ? [] : dollarLedgers(inputs.caps ?? null, { scope: inputs.scope ?? null, project: inputs.project ?? null, other: inputs.other ?? null, models: inputs.models ?? [] });
			// Issue #1149: reserved and recorded in one script, so no crash leaves a reservation that no record names; a crash
			// between a reserve and a separate record did, and every settle path (the walk included) starts from a record.
			const reservation = await ledger.reserveHold(id, seq, { ledgers, amountMicros: remaining, now: new Date(t) });
			if (typeof reservation?.allowed !== "boolean") {
				// Issue #1163: more windows than a record takes, nothing reserved: its own word, since asking again meets it again.
				if (reservation?.error === RUN_BUDGET_TOO_MANY_WINDOWS && !reservation.hold) {
					log("resident_reserve_too_wide", { name, windows: reservation.windows });
					await unlistIfDone(name, day);
					return { refused: RESIDENT_WINDOWS_TOO_MANY };
				}
				// Refused before anything was reserved (a container number already recorded, a malformed hold): the same refused
				// start as a hold that could not be recorded, with nothing to give back.
				if (!reservation?.hold) return unreadable("record", reservation?.error);
				// Valkey failed or did not answer within the bound, so the script may have run whole: only the ledger's
				// compare-and-set release, sent after it on the same client, can say, and it gives the windows back in its own
				// step only if it finds the hold held (issue #1156).
				const released = await ledger.releaseHold(id, seq, reservation.hold);
				if (released?.moved === true) logSettledKeys(reservation.hold.keys, released.statuses, log);
				return unreadable("reserve", reservation.error);
			}
			if (!reservation.allowed) {
				log("resident_dollar_refused", { name, ledger: reservation.ledger === DOLLAR_KEY_PREFIX ? "deployment" : (inputs.models ?? []).some((m) => m.keyPrefix === reservation.ledger) ? "model" : reservation.ledger === inputs.project?.keyPrefix ? "project" : reservation.ledger === inputs.other?.keyPrefix ? "other" : "scope", window: reservation.window });
				await unlistIfDone(name, day);
				return { refused: RESIDENT_DOLLAR_CAP_REASON };
			}
			const jobCost = [DOLLAR_KEY_PREFIX, inputs.scope?.keyPrefix, inputs.project?.keyPrefix, inputs.other?.keyPrefix].filter((p) => typeof p === "string");
			const models = (inputs.models ?? []).map((m) => [m.keyPrefix, m.ref]);
			return { hold: { day, seq, reservedMicros: remaining, dollarHold: reservation.hold, jobCost, models }, cap: remaining, todayMicros: used + remaining };
		},

		/**
		 * Settle `name`'s `hold` (`open`'s, or a record's `{ day, seq, reservedMicros }` for a segment whose holder left it
		 * open) from the container's `result` (`{ line, verified }`, or null with none). Returns `{ settledMicros, basis,
		 * state }` for the record and the segment summary: what the ledger now says of that hold. A hold another caller
		 * already finished reads as it was finished; one Valkey did not take stays `held` (`settledMicros` and `basis`
		 * null), and the next reservation floors it. A verified line whose reason is `resident-hold-spent` marks the day
		 * spent in the same step as the move (A SPENT DAY above).
		 */
		async settle(name, hold, result) {
			const id = idOf(name, hold.day);
			const text = result?.line ? JSON.stringify(result.line) : null;
			const tokens = text === null ? null : parseExitTokens(text);
			const usage = text === null ? null : parseExitUsage(text);
			const verdict = residentSettlement({ tokens, reservedMicros: hold.reservedMicros, verified: result?.verified === true && isObject(hold.dollarHold) });
			let moved = false;
			if (verdict.state === "settled-crashed") {
				const out = await ledger.settleCrashed(id, hold.seq + 1);
				moved = !out?.error && out.settled.includes(hold.seq);
			} else {
				const spent = result?.verified === true && result.line?.reason === RESIDENT_HOLD_SPENT_REASON;
				// Issue #1156: the hold and the keys captured at the reserve move in one script, the job's windows to the
				// segment's settlement and each model's to its own, so no step between the two can leave a settled hold whose
				// windows keep the reservation. The reservation is `dollarHold.amountMicros`, the segment's `reservedMicros`.
				const jobCost = new Set(hold.jobCost ?? []);
				const refs = new Map(hold.models ?? []);
				const targetOf = (prefix) => (jobCost.has(prefix) ? verdict.settledMicros : refs.has(prefix) ? residentModelSettlement({ ref: refs.get(prefix), settledMicros: verdict.settledMicros, basis: verdict.basis, tokens, usage }) : null);
				const settled = await ledger.settleHold(id, hold.seq, hold.dollarHold, { deltas: holdDeltas(hold.dollarHold, targetOf), settledMicros: verdict.settledMicros, spent });
				moved = settled?.moved === true;
				if (moved) logSettledKeys(hold.dollarHold.keys, settled.statuses, log);
			}
			let out = { settledMicros: verdict.settledMicros, basis: verdict.basis, state: verdict.state };
			if (!moved) {
				// Not this call's to settle: what the ledger says of it now, or `held` when it could not be read.
				const read = await ledger.read(id);
				const found = read?.error ? null : (read.holds ?? []).find((h) => h.seq === hold.seq);
				if (!found || found.state === "held" || found.state === "released") out = { settledMicros: null, basis: null, state: found?.state ?? "held" };
				else if (found.state === "settled" && isCount(found.settledMicros)) out = { settledMicros: found.settledMicros, basis: found.settledMicros === hold.reservedMicros ? "reservation" : "per-call", state: "settled" };
				else out = { settledMicros: hold.reservedMicros, basis: "reservation", state: found.state };
			}
			log("resident_segment_settled", { name, day: hold.day, seq: hold.seq, reservedMicros: hold.reservedMicros, settledMicros: out.settledMicros, basis: out.basis, state: out.state, why: moved ? verdict.why : null });
			if (out.state !== "held") await unlistIfDone(name, hold.day);
			const today = await daySpend(name, hold.day);
			return { ...out, day: hold.day, todayMicros: today.error || today.unknown ? null : today.settledMicros + today.heldMicros };
		},

		/** Give back a hold whose container never ran: `released` in the ledger and its windows refunded whole, in one step. */
		async release(name, hold) {
			const released = await ledger.releaseHold(idOf(name, hold.day), hold.seq, hold.dollarHold);
			if (released?.moved === true) logSettledKeys(hold.dollarHold.keys, released.statuses, log);
			await unlistIfDone(name, hold.day);
		},

		/**
		 * Issue #1906: a new limit for the day at `t` after a crash took it, `amountMicros` of it, the entry's day hold, and
		 * `settledMicros` what the day had counted, both as the person read them: an ask made for one crash never pays for the
		 * next. What the day settled stops counting (`renewDay`), so the next reserve has exactly the day hold, and
		 * a second crash can take no more than that. `{ renewed: true }` or `{ refused }`, with nothing written:
		 *   `changed`            the entry's day hold, or what the day counted, is no longer what the person read
		 *   `not-crashed`        no crash took it: it was used up, a segment still holds some, or some is left
		 *   `dollar-cap`         a dollar window has no room for it now. Read, never reserved: a hold made to ask and given back
		 *                        would count in every window if this worker died between the two
		 *   `budget-unreadable`  Valkey did not answer
		 * `keyless`: the supervisor starts it with no key today, so a day hold raised since the crash is renewed too, and so is
		 * a day whose new limit was written by an ask whose answer came too late: it has that limit once.
		 */
		async renew(entry, t, { amountMicros, settledMicros, notional = false, keyless = false } = {}) {
			const name = entry.name;
			const day = residentDayOf(t);
			const unreadable = (op, code) => {
				log("resident_renew_unreadable", { name, op, code: typeof code === "string" ? code : "valkey" });
				return { refused: RESIDENT_BUDGET_UNREADABLE };
			};
			if (!isCount(entry.dayHoldMicros) || entry.dayHoldMicros === 0 || amountMicros !== entry.dayHoldMicros) return { refused: "changed" };
			const spend = await daySpend(name, day);
			if (spend.error) return unreadable("read", spend.error);
			if (!spend.unknown && spend.settledMicros !== settledMicros) return { refused: "changed" };
			const waits = keyless && spend.spent === false && spend.heldMicros === 0;
			const given = waits && residentDayGiven(spend);
			if (!given && !residentDayCrashed(spend, entry.dayHoldMicros) && !(waits && spend.crashedMicros > 0)) return { refused: "not-crashed" };
			if (notional !== true) {
				const inputs = dollarInputs(entry) ?? {};
				const { windows } = dollarWindowPlan({ ledgers: dollarLedgers(inputs.caps ?? null, { scope: inputs.scope ?? null, project: inputs.project ?? null, other: inputs.other ?? null, models: inputs.models ?? [] }), amountMicros, now: new Date(t) });
				let counters;
				try {
					counters = windows.length > 0 ? await redis.mget(...windows.map((w) => w.key)) : [];
				} catch (error) {
					return unreadable("windows", error?.code);
				}
				if (!windows.every((w, i) => dollarWindowFits(Number(counters[i] ?? 0) + amountMicros, w.cap))) return { refused: RESIDENT_DOLLAR_CAP_REASON };
			}
			const out = given ? { renewed: true } : await ledger.renewDay(idOf(name, day), spend.settledMicros);
			if (out?.error) return unreadable("renew", out.error);
			if (out?.renewed !== true) return { refused: "not-crashed" };
			log("resident_day_renewed", { name, day, amountMicros });
			return { renewed: true };
		},

		/** The boot settlement of a new lease holder: every hold still `held` on every listed day, floored. */
		walk(name) {
			return floorListed(name);
		},

		/** Floor every hold still `held` below `belowSeq` on `day`: `{ settled: [seq, ...] }` or `{ error }`. */
		async settleCrashed(name, day, belowSeq) {
			const out = await ledger.settleCrashed(idOf(name, day), belowSeq);
			if (!out?.error) await unlistIfDone(name, day);
			return out;
		},

		/** `{ day, settledMicros, heldMicros }` of the day at `t`, or `{ error }` / `{ unknown: true }`. For status and doctor. */
		async today(name, t) {
			const day = residentDayOf(t);
			const read = await daySpend(name, day);
			if (read.error) return { error: read.error };
			if (read.unknown) return { unknown: true };
			return { day, settledMicros: read.settledMicros, heldMicros: read.heldMicros };
		},
	};
}
