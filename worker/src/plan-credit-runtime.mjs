/**
 * The included credit of this host's logins as the worker asks it (issue #1606, `REQ-PLAN-CREDIT`): the settings of the login's row,
 * the automation's mark, the count and the key, put before the one answer (`creditVerdict`); and what an attempt takes of it.
 *
 * `look` spends nothing and says whether a job may go on with the credit. `take` is what counts: it sets the job's own limit aside, in
 * Valkey and on disk, and hands out the key for that attempt alone, right before its container starts. Whatever it cannot do, it takes
 * back and says why, and the job waits. Nothing falls back from here to a paid key.
 *
 * The key is read from the `.env` of the login's host at that moment and at no other: not from this process's environment, which has
 * the value of when the worker started (plan-credit-keys.mjs, which nothing a console loads reaches). It is in no status, log line, record or error; a look answers `ok`, `missing` or `shared`.
 */
import { createHash } from "node:crypto";
import { creditMicros, creditOpenTo, creditVerdict, ownCapMicros } from "./plan-credit.mjs";

/** What tells two keys of one login apart, for a key the provider refused; it is written beside the count and says nothing of the key. */
export const keyMark = (id, value) => createHash("sha256").update(`plan-credit\0${id}\0${value}`).digest("hex").slice(0, 16);

/**
 * This host's credits. `creditOf(id)` the setting of a login this host keeps, or null; `counter` plan-credit-counter.mjs'; `keys` the slots
 * above; `priced(ref)` whether a model of the job has a price on this machine (`overlayPriced`); `marked(job)` whether the job's automation says so now (triggers-file.mjs `makeFindPlanCredit`).
 */
export function makePlanCredits({ creditOf: settingOf, counter, keys, marked = async () => false, priced, log = () => {} }) {
	// A connections file that cannot be read has its own refusal, on the login itself: here it is no credit.
	// What a worker before this one had set aside when it went is spent, once for a login, at the first job of this one that asks after its
	// credit: also where nothing can be set aside any more, or it would read as set aside for good.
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
	async function standing(id, hold = null) {
		const credit = await creditOf(id);
		if (credit === null) return { credit, view: null, key: "missing", value: null };
		let view = null;
		try { view = await counter.read(id, credit, { hold }); } catch (error) { log("plan_credit_count_unread", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
		const { state, value = null } = keys.read(credit.key);
		// Another key than the one the provider refused is asked again: its slot was filled anew.
		if (view !== null && view.closed === "key-refused" && state === "ok" && view.mark !== keyMark(id, value)) view = { ...view, closed: null, opens: null };
		return { credit, view, key: state, value };
	}
	/** The one answer over what stands. The mark is read only where it decides: for a credit that is for marked work. */
	async function judged({ job, provider, routes, micros = null }, { credit, view, key }) {
		const mark = credit !== null && !creditOpenTo(credit) ? await marked(job) === true : false;
		// A price list nobody can read prices nothing. Asked only where there is a credit to spend.
		let known = true;
		if (credit !== null) try { known = routes.every((ref) => priced(ref) === true); } catch { known = false; }
		return creditVerdict({ job, provider, routes, credit, marked: mark, priced: known, view, key, micros });
	}
	return {
		/** Whether `job` may go on with login `id`'s credit: `creditVerdict`'s answer, whether one is set up, what the job would set aside and what is left. */
		async look(asked) {
			if (await creditOf(asked.id) !== null) await takenOver(asked.id).catch((error) => log("plan_credit_count_unread", { connection: asked.id, code: typeof error?.code === "string" ? error.code : "error" }));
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
		/** Whether what an attempt took still stands right before its container, `micros` of it set aside for `hold` and `key` in hand: a person may have changed any of it since. */
		async stands({ micros, held, hold, ...asked }) {
			const now = await standing(asked.id, hold);
			const seen = await judged({ ...asked, micros }, { ...now, view: now.view === null ? null : { ...now.view, left: now.view.left + micros } });
			return seen.ok && now.value !== held ? { ok: false, why: "key-missing", until: null } : seen;
		},
		settle: (id, hold, micros, cycle) => counter.settle(id, hold, micros, cycle),
		release: (id, hold) => counter.release(id, hold),
		/** The provider refused `key`, or said that the credit is used up, or refused for now. */
		async close(id, why, { key = null } = {}) {
			const credit = await creditOf(id);
			return credit === null ? { ok: false } : counter.close(id, credit, why, { mark: why === "key-refused" && key !== null ? keyMark(id, key) : null });
		},
		/** The provider took a run on it. */
		async accepted(id) {
			const credit = await creditOf(id);
			return credit === null ? { ok: false } : counter.accepted(id, credit);
		},
		/** What everybody who may see the logins may see of one, for this host's published status; null where it has none, undefined where its setting could not be read. */
		async view(id) {
			try { await settingOf(id); } catch { return undefined; }
			const { credit, view, key } = await standing(id);
			if (credit === null) return null;
			const said = { usedBy: credit.usedBy, renews: credit.renews, amount: creditMicros(credit), key };
			return view === null ? { ...said, spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null, counted: null }
				: { ...said, spent: view.spent, reserved: view.reserved, left: view.left, before: view.before, sure: view.sure, start: view.start, end: view.end, closed: view.closed, opens: view.opens, counted: view.counted };
		},
	};
}

/** The same look over what a machine published of its logins (`view` above): it takes nothing. `viewOf(id)` one of them, or null. */
export function publishedCredits({ viewOf, marked = async () => false }) {
	return {
		async look({ job, provider, routes, id }) {
			const said = viewOf(id);
			const credit = said === null ? null : { usedBy: said.usedBy };
			const view = said === null || said.left === null ? null : { amount: said.amount, left: said.left, before: said.before, sure: said.sure, closed: said.closed, opens: said.opens, end: said.end };
			const mark = credit !== null && !creditOpenTo(credit) ? await marked(job) === true : false;
			const got = creditVerdict({ job, provider, routes, credit, marked: mark, view, key: said?.key ?? "missing" });
			return { ...got, set: credit !== null, spend: ownCapMicros(job), left: view?.left ?? null };
		},
	};
}
