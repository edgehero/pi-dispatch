import { randomBytes } from "node:crypto";
import { emptyFaults, endTry, faultOfJob, FAULT_WINDOW_MS, letGo, noteEnd, openFaults, takeTry } from "./fault-judge.mjs";

/**
 * The one shared value of `fault-judge.mjs` in Valkey (issue #1580, INT-FAULTS-KEY): a hash of `n`, its revision, and `body`, the value as
 * JSON. Every change reads it, takes one pure step and writes it only while the revision is still the one read, else it takes the step again.
 *
 * WHERE VALKEY DOES NOT ANSWER within `FAULT_STORE_TIMEOUT_MS`: `holds` answers null, so nothing is held and every run ends as it would
 * without this, and `take` answers false, so no try starts. Nothing here throws.
 */

export const FAULTS_KEY = "faults";
/** The value outlives its last change by this, so that a closed fault can still be read for a while. */
export const FAULTS_TTL_MS = 30 * FAULT_WINDOW_MS;
/** A closed fault is kept this long for its page. */
export const FAULT_KEEP_MS = 7 * FAULT_WINDOW_MS;
export const FAULT_STORE_TIMEOUT_MS = 2_000;
const TURNS = 20;

const SWAP = `if (redis.call('HGET', KEYS[1], 'n') or '') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'n', ARGV[2], 'body', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;

/** The value of a stored body, or null for one this build cannot read, a newer release's too. */
export function faultsOf(body) {
	if (body === null || body === undefined) return emptyFaults();
	try {
		const value = JSON.parse(body);
		return value?.v === 1 && Array.isArray(value.ends) && Array.isArray(value.faults) ? value : null;
	} catch {
		return null;
	}
}

/** `settings()` answers `{ runs, firstMs, everyMs }` as they are now; `runs` 0 is off, and then nothing is read or written. */
export function makeFaultStore({ redis, settings, now = () => Date.now(), log = () => {}, newId = () => randomBytes(8).toString("hex"), timeoutMs = FAULT_STORE_TIMEOUT_MS, key = FAULTS_KEY }) {
	const bounded = (run) => {
		let timer;
		return Promise.race([
			Promise.resolve().then(run),
			new Promise((_resolve, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs); }),
		]).finally(() => clearTimeout(timer));
	};
	const quiet = async (step, otherwise, run) => {
		try {
			return await bounded(run);
		} catch (error) {
			log("fault_store", { step, code: typeof error?.code === "string" ? error.code : "error" });
			return otherwise;
		}
	};
	// The last value read, by its revision: a pickup asks for the revision alone, and the value only where it changed.
	let seen = { n: null, state: emptyFaults() };
	const load = async () => {
		const n = await redis.hget(key, "n");
		if (n === null) return emptyFaults();
		if (n !== seen.n) {
			const [at, body] = await redis.hmget(key, "n", "body");
			const state = faultsOf(body);
			if (state === null) throw Object.assign(new Error("unreadable"), { code: "unreadable" });
			seen = { n: at, state };
		}
		return seen.state;
	};
	/** `step(state)` answers `[next, answer]`, or null to leave it as it is; it may be asked again and changes nothing of what it is given. */
	const change = (name, otherwise, step) => quiet(name, otherwise, async () => {
		for (let turn = 0; turn < TURNS; turn++) {
			const [n, body] = await redis.hmget(key, "n", "body");
			const state = faultsOf(body);
			if (state === null) throw Object.assign(new Error("unreadable"), { code: "unreadable" });
			const made = step(state);
			if (made === null) return otherwise;
			const [next, answer] = made;
			if (next === state) return answer;
			const kept = { ...next, faults: next.faults.filter((fault) => fault.closedAt === null || now() - fault.closedAt < FAULT_KEEP_MS) };
			const to = String(Number(n ?? 0) + 1);
			if (Number(await redis.eval(SWAP, 1, key, n ?? "", to, JSON.stringify(kept), FAULTS_TTL_MS)) === 1) {
				seen = { n: to, state: kept };
				return answer;
			}
			await new Promise((resolve) => setTimeout(resolve, Math.random() * 10 * (turn + 1)));
		}
		throw Object.assign(new Error("busy"), { code: "busy" });
	});
	const on = () => settings().runs > 0;
	const faultIn = (state, id) => state.faults.find((fault) => fault.id === id) ?? null;
	return {
		/** The value, for a page and for the sweep; null where it cannot be read. */
		read: () => quiet("read", null, load),
		/** The open fault that holds a job of these facts, or null. */
		holds: (facts) => (on() ? quiet("holds", null, async () => faultOfJob(await load(), facts)) : Promise.resolve(null)),
		/** One run's end: `{ opened, closed, joined }`, each the fault itself or null. Null where nothing was judged. */
		ended: (end) => (on() ? change("ended", null, (state) => {
			// The step takes a copy of the ends it marks: it may run again over the same value.
			const { state: next, did } = noteEnd({ ...state, ends: state.ends.map((one) => ({ ...one })) }, { ...end }, { ...settings(), newId });
			return [next, Object.fromEntries(Object.entries(did).map(([what, id]) => [what, id === null ? null : faultIn(next, id)]))];
		}) : Promise.resolve(null)),
		/** Whether `run` is the one try of the fault now. A Valkey that does not say so says no. */
		take: (id, { run, untilMs, pressed = false }) => (on() ? change("take", false, (state) => {
			const next = takeTry(state, id, { run, at: now(), untilMs, now: pressed });
			return next === null ? null : [next, true];
		}) : Promise.resolve(false)),
		/** A try that did not start (`waited`), or a round the doctor answered (`doctor`): the next is at its usual time. */
		endTry: (id, { run = null, said }) => change("end-try", false, (state) => {
			const next = endTry(state, id, { run, at: now(), said, everyMs: settings().everyMs });
			return next === null ? null : [next, true];
		}),
		/** Its jobs go on: a person's word, or `why` it ends by itself. */
		letGo: (id, by, why) => change("let-go", false, (state) => {
			const next = letGo(state, id, { at: now(), by, why });
			return next === null ? null : [next, true];
		}),
		/** What the sweep did for a fault, kept with it: `patch(fault)` answers the fields that changed, or null. */
		patch: (id, patch) => change("patch", false, (state) => {
			const fault = faultIn(state, id);
			const fields = fault === null ? null : patch(fault);
			return fields === null ? null : [{ ...state, faults: state.faults.map((one) => (one === fault ? { ...one, ...fields } : one)) }, true];
		}),
		/** With the setting off, or for a page: the faults open now. */
		open: async () => openFaults((await quiet("open", null, load)) ?? emptyFaults()),
	};
}
