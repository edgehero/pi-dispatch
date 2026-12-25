/**
 * The included credit of this host's logins as the worker asks it (issue #1606, `REQ-PLAN-CREDIT`): the settings of the login's row,
 * the automation's mark, the count and the key, put before the one answer (`creditVerdict`); and what an attempt takes of it.
 *
 * `look` spends nothing and says whether a job may go on with the credit. `take` is what counts: it sets the job's own limit aside, in
 * Valkey and on disk, and hands out the key for that attempt alone, right before its container starts. Whatever it cannot do, it takes
 * back and says why, and the job waits. Nothing falls back from here to a paid key.
 *
 * The key is read from the `.env` of the login's host at that moment and at no other: not from this process's environment, which has
 * the value of when the worker started. It is in no status, log line, record or error; a look answers `ok`, `missing` or `shared`.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { decodeEnvFile } from "./env-file.mjs";
import { creditMicros, creditVerdict, isCreditKeyName, ownCapMicros } from "./plan-credit.mjs";
import { deploymentServiceEnv, serviceEnvLoader } from "./service-env.mjs";
import { privateEnv } from "./setup-host.mjs";

/** What tells two keys of one login apart, for a key the provider refused; it is written beside the count and says nothing of the key. */
export const keyMark = (id, value) => createHash("sha256").update(`plan-credit\0${id}\0${value}`).digest("hex").slice(0, 16);

const ASSIGNED = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/;
/**
 * The credit slots of this deployment's `.env`: `read(slot)` answers `{ state: "ok", value }`, or `missing`, or `shared` where another
 * variable of the file holds the same value, since then two would spend one credit. A file that others can read, or a line the service's
 * own loader reads in another way, gives no key. `holds(slot, value)` says whether another variable has `value` already.
 */
export function makeCreditKeys({ dir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	function values() {
		const read = privateEnv(dir, { fs, uid });
		if (read.refusal) return null;
		const names = [...new Set(decodeEnvFile(read.bytes, { loader: serviceEnvLoader(platform) }).text.split("\n").map((line) => ASSIGNED.exec(line)?.[1]).filter(Boolean))];
		const got = deploymentServiceEnv({ env: {}, dir, keys: names, fs, uid, platform });
		return got.untrusted || got.unreadable ? null : got.env;
	}
	const others = (env, slot, value) => Object.entries(env).some(([name, other]) => name !== slot && other === value);
	return {
		read(slot) {
			let env = null;
			if (isCreditKeyName(slot)) try { env = values(); } catch { env = null; }
			const value = env?.[slot];
			if (typeof value !== "string" || value.trim() === "") return { state: "missing" };
			return others(env, slot, value) ? { state: "shared" } : { state: "ok", value };
		},
		holds(slot, value) {
			try { const env = values(); return env === null || others(env, slot, value); } catch { return true; }
		},
	};
}

/**
 * This host's credits. `creditOf(id)` the setting of a login this host keeps, or null; `counter` plan-credit-counter.mjs'; `keys` the slots
 * above; `marked(job)` whether the job's automation says so now (triggers-file.mjs `makeFindPlanCredit`).
 */
export function makePlanCredits({ creditOf: settingOf, counter, keys, marked = async () => false, log = () => {} }) {
	// A connections file that cannot be read has its own refusal, on the login itself: here it is no credit.
	// What a worker before this one had set aside when it went is spent, once for a login, before this one sets anything aside of it.
	const over = new Map();
	const takenOver = (id) => {
		if (!over.has(id)) over.set(id, counter.takeOver(id).then(
			(left) => { if (left.holds > 0) log("plan_credit_taken_over", { connection: id, runs: left.holds, spentMicros: left.micros }); },
			(error) => { over.delete(id); throw error; },
		));
		return over.get(id);
	};
	const creditOf = async (id) => { try { return await settingOf(id) ?? null; } catch { return null; } };
	/** The count and the key of a login as they stand. A count nobody can read is null, and closes the credit. */
	async function standing(id) {
		const credit = await creditOf(id);
		if (credit === null) return { credit, view: null, key: "missing", value: null };
		let view = null;
		try { view = await counter.read(id, credit); } catch (error) { log("plan_credit_count_unread", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
		const { state, value = null } = keys.read(credit.key);
		// Another key than the one the provider refused is asked again: its slot was filled anew.
		if (view !== null && view.closed === "key-refused" && state === "ok" && view.mark !== keyMark(id, value)) view = { ...view, closed: null };
		return { credit, view, key: state, value };
	}
	/** The one answer over what stands. The mark is read only where it decides: for a credit that is for marked work. */
	async function judged({ job, provider, routes, micros = null }, { credit, view, key }) {
		const mark = credit !== null && credit.usedBy !== "every" ? await marked(job) === true : false;
		return creditVerdict({ job, provider, routes, credit, marked: mark, view, key, micros });
	}
	return {
		/** Whether `job` may go on with login `id`'s credit: `creditVerdict`'s answer, whether one is set up, what the job would set aside and what is left. */
		async look(asked) {
			const stands = await standing(asked.id);
			return { ...await judged(asked, stands), set: stands.credit !== null, spend: ownCapMicros(asked.job), left: stands.view?.left ?? null };
		},
		/**
		 * Set the job's limit aside (or `micros`, what a run that waited has left of it) for the attempt `hold` and hand out the key: `{ ok: true, key, micros, cycle: { start, end } }`, or
		 * `{ ok: false, why, until }` with nothing set aside. All a look said is asked again, since a person may have changed it.
		 */
		async take({ hold, ...asked }) {
			const stands = await standing(asked.id);
			const seen = await judged(asked, stands);
			if (!seen.ok) return seen;
			await takenOver(asked.id);
			const micros = asked.micros ?? ownCapMicros(asked.job);
			const got = await counter.reserve(asked.id, stands.credit, { hold, micros, mark: keyMark(asked.id, stands.value) });
			return got.ok ? { ok: true, key: stands.value, micros, cycle: { start: got.start, end: got.end } } : got;
		},
		/** Whether what an attempt took still stands right before its container, `micros` of it set aside and `key` in hand: a person may have changed any of it since. */
		async stands({ micros, held, ...asked }) {
			const now = await standing(asked.id);
			const seen = await judged({ ...asked, micros }, { ...now, view: now.view === null ? null : { ...now.view, left: now.view.left + micros } });
			return seen.ok && now.value !== held ? { ok: false, why: "key-missing", until: null } : seen;
		},
		settle: (id, hold, micros, cycle) => counter.settle(id, hold, micros, cycle),
		release: (id, hold) => counter.release(id, hold),
		/** The provider refused `key`, or said that the credit is used up. */
		async close(id, why, { key = null } = {}) {
			const credit = await creditOf(id);
			return credit === null ? { ok: false } : counter.close(id, credit, why, { mark: why === "key-refused" && key !== null ? keyMark(id, key) : null });
		},
		/** What everybody who may see the logins may see of one, for this host's published status; null where it has none. */
		async view(id) {
			const { credit, view, key } = await standing(id);
			if (credit === null) return null;
			const said = { usedBy: credit.usedBy, renews: credit.renews, amount: creditMicros(credit), key };
			return view === null ? { ...said, spent: null, reserved: null, left: null, start: null, end: null, closed: "count-unknown", counted: null }
				: { ...said, spent: view.spent, reserved: view.reserved, left: view.left, start: view.start, end: view.end, closed: view.closed, counted: view.counted };
		},
	};
}

/** The same look over what a machine published of its logins (`view` above): it takes nothing. `viewOf(id)` one of them, or null. */
export function publishedCredits({ viewOf, marked = async () => false }) {
	return {
		async look({ job, provider, routes, id }) {
			const said = viewOf(id);
			const credit = said === null ? null : { usedBy: said.usedBy };
			const view = said === null || said.left === null ? null : { amount: said.amount, left: said.left, closed: said.closed, end: said.end };
			const mark = credit !== null && credit.usedBy !== "every" ? await marked(job) === true : false;
			const got = creditVerdict({ job, provider, routes, credit, marked: mark, view, key: said?.key ?? "missing" });
			return { ...got, set: credit !== null, spend: ownCapMicros(job), left: view?.left ?? null };
		},
	};
}
