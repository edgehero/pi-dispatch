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

export function makeCreditSpend({ credits, hold: attempt, job, login, log = () => {} }) {
	let standing = null;
	let holds = 0;
	let paid = 0;
	let said = null;
	const id = login.connectionId;
	/** What the record says: the login, its cycle by its first and its last instant, what was set aside in all, and what it cost. */
	const note = (cycle, settled, basis) => { said = { login: id, start: cycle.start, end: cycle.end, reservedMicros: job.maxCostMicros, settledMicros: settled, basis }; };
	return {
		get standing() { return standing !== null; },
		get paidMicros() { return paid; },
		record: () => said,
		/** `{ ok: true, key }` or the refusal, with nothing set aside. */
		async take(micros = null) {
			const hold = holds === 0 ? attempt : `${attempt}:${holds}`;
			const got = await credits.take({ job, provider: login.provider, routes: subscriptionRoutes(job), id, hold, ...(micros === null ? {} : { micros }) });
			if (!got.ok) return got;
			holds += 1;
			standing = { hold, micros: got.micros, cycle: got.cycle };
			note(got.cycle, paid + got.micros, "floor");
			return { ok: true, key: got.key };
		},
		/** What the run cost so far, less what earlier waits settled. A cost nobody can trust, or a settlement that failed, keeps all of what is set aside. */
		async settle({ tokens, usage, trusted }) {
			if (standing === null) return;
			const { hold, micros, cycle } = standing;
			const { settledMicros, basis } = dollarSettlement({ tokens, usage: usage ?? null, reservedMicros: paid + micros, trusted });
			const part = Math.max(0, settledMicros - paid);
			let done = false;
			try { done = (await credits.settle(id, hold, part, cycle)).ok === true; } catch (error) { log("plan_credit_settle_error", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
			standing = null;
			paid += done ? part : micros;
			note(cycle, paid, done ? basis : "floor");
			log("plan_credit_settled", { connection: id, settledMicros: paid, basis: said.basis });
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
