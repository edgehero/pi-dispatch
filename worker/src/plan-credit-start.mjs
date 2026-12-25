/**
 * What one attempt of a job takes of the credit that comes with its login's plan (issue #1606, `REQ-PLAN-CREDIT`), for the processor: in
 * place of the dollar windows, never beside them. The job's own limit is set aside right before its container starts, and the key is read
 * then; what the run cost is settled once, from the exit line the dollar windows would settle from, by their rule (`dollarSettlement`).
 *
 * `credits` is the host's (plan-credit-runtime.mjs), `hold` the attempt's id, `login` `{ provider, connectionId }` as the subscription's
 * prepare said it. A run that waited in its sandbox settles at each wait and takes what is left of its limit again, as its windows would.
 */
import { dollarSettlement } from "./dollar-budget.mjs";
import { subscriptionRoutes } from "./model-ref.mjs";
import { creditRefusalOf, refusedTokens } from "./plan-credit.mjs";

export function makeCreditSpend({ credits, hold: attempt, job, login, log = () => {} }) {
	let standing = null;
	let holds = 0;
	let paid = 0;
	let said = null;
	let held = null;
	const id = login.connectionId;
	const asked = { job, provider: login.provider, routes: subscriptionRoutes(job), id };
	/** What the record says: the login, its cycle by its first and its last instant, what was set aside in all, and what it cost. */
	const note = (cycle, settled, basis) => { said = { login: id, start: cycle.start, end: cycle.end, reservedMicros: job.maxCostMicros, settledMicros: settled, basis }; };
	return {
		login: id,
		get standing() { return standing !== null; },
		get paidMicros() { return paid; },
		record: () => said,
		/** `{ ok: true, key }` or the refusal, with nothing set aside. */
		async take(micros = null) {
			const hold = holds === 0 ? attempt : `${attempt}:${holds}`;
			let got;
			try { got = await credits.take({ ...asked, hold, ...(micros === null ? {} : { micros }) }); } catch (error) {
				// Whether the count took it is not known, so nothing goes on: what it may have set aside stays, and counts as spent.
				log("plan_credit_take_error", { connection: id, code: typeof error?.code === "string" ? error.code : "error" });
				return { ok: false, why: "count-unknown", until: null };
			}
			if (!got.ok) return got;
			held = got.key;
			holds += 1;
			standing = { hold, micros: got.micros, cycle: got.cycle };
			note(got.cycle, paid + got.micros, "floor");
			return { ok: true, key: got.key };
		},
		/** Asked again right before the container: `{ ok: true }`, or why it may not start on the credit any more. A question nobody answers is a no. */
		async stands() {
			try { return await credits.stands({ ...asked, hold: standing.hold, micros: standing.micros, held }); } catch { return { ok: false, why: "count-unknown", until: null }; }
		},
		/** What the run cost so far, less what earlier waits settled. A cost nobody can trust, or a settlement that failed, keeps all of what is set aside. `said` is what a verified exit says of a refusal. */
		async settle({ tokens, usage, trusted, said: refusal = null }) {
			if (standing === null) return;
			const { hold, micros, cycle } = standing;
			const { settledMicros, basis } = dollarSettlement({ tokens: refusedTokens(tokens, refusal), usage: usage ?? null, reservedMicros: paid + micros, trusted });
			const part = Math.max(0, settledMicros - paid);
			let done = false;
			try { done = (await credits.settle(id, hold, part, cycle)).ok === true; } catch (error) { log("plan_credit_settle_error", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
			standing = null;
			paid += done ? part : micros;
			note(cycle, paid, done ? basis : "floor");
			log("plan_credit_settled", { connection: id, settledMicros: paid, basis: said.basis });
		},
		/**
		 * What a verified exit says of the credit itself, once its cost is counted (`creditRefusalOf`): `{ why, until }` where that closed it, how it
		 * stands now, else null. `accepted` says that the provider took the run. A close that fails leaves the credit open, and the next
		 * run is refused as this one was, at no cost.
		 */
		async refused({ accepted = false, ...said }) {
			const why = creditRefusalOf(said);
			if (why === null && !accepted) return null;
			let got;
			try { got = await (why === null ? credits.accepted(id) : credits.close(id, why, { key: held })); } catch (error) { log("plan_credit_close_error", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); return null; }
			if (why === null || got.ok !== true) return null;
			log("plan_credit_closed", { connection: id, why: got.why, until: got.until });
			return { why: got.why, until: got.until };
		},
		/** Give it back: no container ran. One that cannot be given back stays, and is counted as spent. */
		async release() {
			if (standing === null) return;
			const { hold, micros, cycle } = standing;
			standing = null;
			let back = false;
			try { back = (await credits.release(id, hold)).ok === true; } catch (error) { log("plan_credit_release_error", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
			if (!back) paid += micros;
			note(cycle, paid, back ? (paid === 0 ? "refunded" : said.basis === "floor" ? "metered" : said.basis) : "floor");
		},
	};
}
