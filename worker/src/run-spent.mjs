import { FLOOR_COUNTERS, NOTIONAL_FLOOR_PARTS, billedFloorCount, meteredMicros, notionalMicros } from "./dollar-budget.mjs";
import { authenticExitLines, sanitizeJobId } from "./run-history.mjs";

/**
 * What a run at work has spent so far (issue #1603, `INT-RUN-SPENT-KEY`): the last amount its runner said under the
 * attempt's own key (image/runner/src/spent.mjs), in `run:spent:<sanitized run id>`, for the run's page.
 *
 *   { v: 1, at, billedMicros, planMicros, atLeast, planAtLeast, capMicros, credit? }
 *
 * `credit: true` stands on a run that the credit of its login's plan pays for (issue #1606): `billedMicros` then counts against
 * the run's cap all the same, and is money of that credit, on no bill and in no dollar limit.
 *
 * `billedMicros` counts against the run's cap, `planMicros` is the list price of what a subscription paid for, `atLeast`
 * says that the first is not the whole amount, as the settlement would (`FLOOR_COUNTERS`), and `planAtLeast` that the second is not. They are read off the line by the settlement's own rules (dollar-budget.mjs), so
 * the amount shown while a run works and the amount its record ends with are one measure.
 *
 * NOTHING IS DECIDED BY IT. A run settles from its exit line and is held by the guard in its container; this key is read by a
 * page alone, and only as long as the run is at work. A write that fails is an amount a page does not show.
 *
 * ONE RUN, SEVERAL CONTAINERS. A run that slept on a question, or that goes on after its machine was lost, starts a meter at
 * zero in a new container. What the key held then is what came before, and is added to every amount after it, with the cap the
 * run began with. A new attempt of a job that failed starts at nothing, as its record does: it clears the key as it opens, so a
 * recovery of it never takes the failed attempt's amount for its own.
 *
 * TWO GAPS, LEFT OPEN. Where Valkey was away for the last amounts before a sleep or a lost machine, the next container goes on from the amount
 * before it; and where it was away from a new attempt's start until that attempt's machine was lost, the recovery goes on from the failed
 * attempt's. The key cannot say either, and the record has the amount at the end.
 *
 * IT ONLY GROWS. A job's tool can read its container's stdout and write a signed line it took there again. Such a line is
 * genuine and old, so its amount is under one already heard, and is passed over.
 */

export const RUN_SPENT_KEY_PREFIX = "run:spent:";
/** One run's key, by the RUN's id, as its transcript and progress are. */
export const runSpentKeyFor = (runId) => `${RUN_SPENT_KEY_PREFIX}${sanitizeJobId(runId)}`;
/** Longer than a run may sleep on a question. */
export const RUN_SPENT_TTL_MS = 8 * 86_400_000;
const OP_TIMEOUT_MS = 1_000;

const isMicros = (v) => Number.isSafeInteger(v) && v >= 0;

/** What makes a settlement take the whole hold instead of the metered amount, but for a call that is still under way: "so far" says that one. */
const NOT_WHOLE = FLOOR_COUNTERS.filter((key) => key !== "unresolved");

/** The amounts a metered block says, by the settlement's rules, or null for one it would not take a number from. */
export function spentOf(tokens) {
	if (tokens === null || typeof tokens !== "object" || tokens.metered !== true) return null;
	const full = meteredMicros(tokens.cost);
	const plan = full === null ? null : notionalMicros(tokens, full);
	if (plan === null) return null;
	// A call on a plan with no known price leaves what counts against the cap whole, as the settlement has it.
	const planRead = Object.hasOwn(tokens, "costNotional");
	const atLeast = NOT_WHOLE.some((key) => tokens[key] !== undefined && billedFloorCount(tokens, key, planRead) !== 0);
	const planAtLeast = Object.values(NOTIONAL_FLOOR_PARTS).some((key) => tokens[key] !== undefined && tokens[key] !== 0);
	return { billedMicros: full - plan, planMicros: plan, atLeast, planAtLeast };
}

/** The amounts on the first spent line in `text` that this attempt's key signed, or null. A tool's own line has no signature to show. */
export function spentLine(text, key) {
	if (!text.includes('{"event":"spent"')) return null;
	try {
		return spentOf(JSON.parse(authenticExitLines(text, key, { event: "spent" }).split("\n")[0]).tokens);
	} catch {
		return null;
	}
}

/** A stored value as a reader takes it, or null for anything that is not one. Pure. */
export function parseRunSpent(raw) {
	let v;
	try {
		v = JSON.parse(raw);
	} catch {
		return null;
	}
	if (v === null || typeof v !== "object" || v.v !== 1 || !Number.isSafeInteger(v.at) || v.at < 1 || !isMicros(v.billedMicros) || !isMicros(v.planMicros) || typeof v.atLeast !== "boolean" || typeof v.planAtLeast !== "boolean" || !(v.capMicros === null || (isMicros(v.capMicros) && v.capMicros > 0))) return null;
	return { at: v.at, billedMicros: v.billedMicros, planMicros: v.planMicros, atLeast: v.atLeast, planAtLeast: v.planAtLeast, capMicros: v.capMicros, ...(v.credit === true ? { credit: true } : {}) };
}

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("run spent timeout")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * One container's teller: `said(amounts)` keeps the newest amount, one write at a time, so amounts that come faster than
 * Valkey answers leave the last one. `goesOn` is a run's next container (see the header), `credit`
 * says that the credit of a plan pays for it. `idle()` is for a test. Never throws.
 */
export function openRunSpent({ redis, runId, goesOn = false, capMicros = null, credit = false, now = () => Date.now(), log = () => {}, timeoutMs = OP_TIMEOUT_MS }) {
	const key = runSpentKeyFor(runId);
	let before = { billedMicros: 0, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: isMicros(capMicros) && capMicros > 0 ? capMicros : null };
	let waiting = null;
	let most = { total: 0, atLeast: false, planAtLeast: false };
	let failed = false;
	const once = (step) => step().catch(() => {
		if (!failed) log("run_spent_unavailable", { runId: sanitizeJobId(runId) });
		failed = true;
	});
	const put = (a) => bounded(redis.set(key, JSON.stringify({ v: 1, at: now(), billedMicros: before.billedMicros + a.billedMicros, planMicros: before.planMicros + a.planMicros, atLeast: before.atLeast || a.atLeast, planAtLeast: before.planAtLeast || a.planAtLeast, capMicros: before.capMicros, ...(credit === true ? { credit: true } : {}) }), "PX", RUN_SPENT_TTL_MS), timeoutMs);
	// What the key held is read, or cleared by a new attempt, BEFORE anything is written over it, and tried again with each
	// amount until Valkey answered: an amount without what came before it would be a false one, and none is not.
	let opened = false;
	const open = async () => {
		if (opened) return;
		if (!goesOn) {
			await bounded(redis.del(key), timeoutMs);
			opened = true;
			return;
		}
		const held = parseRunSpent(await bounded(redis.get(key), timeoutMs));
		// Nothing there to go on from: what came before is not known, so every amount after it is at least that much.
		before = held ?? { ...before, atLeast: true, planAtLeast: true };
		opened = true;
		if (held !== null) await put({ billedMicros: 0, planMicros: 0, atLeast: false, planAtLeast: false });
	};
	let writing = once(open);
	return {
		said(amounts) {
			const total = amounts.billedMicros + amounts.planMicros;
			if (total < most.total) return;
			most = { total, atLeast: most.atLeast || amounts.atLeast, planAtLeast: most.planAtLeast || amounts.planAtLeast };
			const queued = waiting !== null;
			waiting = { ...amounts, atLeast: most.atLeast, planAtLeast: most.planAtLeast };
			if (queued) return;
			writing = writing.then(() => {
				const next = waiting;
				waiting = null;
				return once(async () => {
					await open();
					await put(next);
				});
			});
		},
		idle: () => writing,
	};
}

/**
 * What a run at work has spent, for its page: the amounts, `{ absent: true }` when none was said since `sinceMs` (the start of
 * this attempt: an older value is another attempt's), or `{ unreadable: true }`. Never throws.
 */
export async function readRunSpent(redis, runId, { sinceMs = 0, timeoutMs = OP_TIMEOUT_MS } = {}) {
	try {
		const raw = await bounded(redis.get(runSpentKeyFor(runId)), timeoutMs);
		const spent = raw === null || raw === undefined ? null : parseRunSpent(raw);
		return spent === null || spent.at < sinceMs ? { absent: true } : spent;
	} catch {
		return { unreadable: true };
	}
}
