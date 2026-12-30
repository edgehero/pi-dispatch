/**
 * This machine's look at how long its logins stay signed in (issue #1756, `REQ-WORK-LOGINS`):
 *
 * - once an hour it renews what no job does (`renewIdle`, auth-connections.mjs), so a ChatGPT login that nobody uses does not end, and one
 *   that ended is found out. Once more in the minute after an end that the provider named, which can be an hour after the sign-in;
 * - once a minute it looks whether a person has to hear of one (`PI_ON_NEEDS_PERSON`): in the morning where it ends soon, at once where it
 *   ended. One that was within its warning when it was made (`short`) is told of when it ended alone. ONE MESSAGE FOR EACH END: both are the one request of that sign-in, so who heard that it ends does not hear that it did. A login that
 *   lasts by its renewals has an end after each of them: a warning that came to nothing takes none of the next. The claim
 *   (needs-person.mjs) holds that over restarts. Without Valkey the script runs unclaimed, so what was told is kept here too.
 *
 * A person who signs a login out knows it, so nothing is said of that. Nothing here decides anything about a job, and a fault in it is one
 * line in the log.
 */
import { signInEndsSoon, signInWarnsAt } from "./sign-in-ends.mjs";

export const SIGN_IN_LOOK_MS = 60_000;
export const SIGN_IN_RENEW_MS = 3_600_000;
export const MORNING_HOUR = 8;
/** A morning that would leave less than this before the first day it can end is not waited for. That is only ever so by day. */
const LEAST_MS = 12 * 3_600_000;

/** When the message of an end goes out: the first morning, on this machine's clock, from when it is warned of. Null where no day is known. */
export function signInToldAt(provider, end) {
	const from = signInWarnsAt(provider, end);
	if (from === null) return null;
	const morning = new Date(from);
	morning.setHours(MORNING_HOUR, 0, 0, 0);
	if (morning.getTime() < from) { morning.setDate(morning.getDate() + 1); morning.setHours(MORNING_HOUR, 0, 0, 0); }
	return end.from - morning.getTime() < LEAST_MS ? from : morning.getTime();
}

/** `auth` is the host's service. `tell` says one request to a person once (needs-person.mjs), null where no script is set. */
export function makeSignInWatch({ auth, tell = null, now = Date.now, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const say = (event, fields) => { try { log(event, fields); } catch { /* a sink that throws changes nothing */ } };
	const failed = (what, error) => say("sign_in_watch_unavailable", { what, code: typeof error?.code === "string" ? error.code : "error" });
	const told = new Set(), asked = new Map();
	let renewAt = 0;
	/** Whether an end that a provider named has passed since the last look, and its token with it: asked once for each, and then every hour like the rest. */
	const anEndPassed = async () => {
		let any = false;
		for (const { id, state, ends, tokenWorks } of await auth.signIns()) if (state === "connected" && tokenWorks !== true && ends?.basis === "said" && ends.to <= now() && asked.get(id) !== ends.to) { asked.set(id, ends.to); any = true; }
		return any;
	};
	/** What a person has to hear of a login now, or null. */
	const cueOf = (row) => {
		if (row.outSince !== null && ["reauth-required", "refresh-uncertain"].includes(row.state)) return "ended";
		return row.state === "connected" && row.ends?.short !== true && signInEndsSoon(row.provider, row.ends, now()) && now() >= signInToldAt(row.provider, row.ends) ? "ends" : null;
	};
	async function round() {
		if (now() >= renewAt || await anEndPassed().catch((error) => { failed("ends", error); return false; })) {
			renewAt = now() + SIGN_IN_RENEW_MS;
			try { for (const { id, ok, reason } of await auth.renewIdle()) say(ok ? "sign_in_renewed" : "sign_in_renewal_failed", { connection: id, ...(ok ? {} : { reason }) }); } catch (error) { failed("renew", error); }
		}
		if (tell === null) return;
		try {
			const news = { ends: [], ended: [] };
			for (const row of await auth.signIns()) {
				const cue = cueOf(row);
				if (cue === null) continue;
				// By the sign-in, so that a day its provider names a little differently each time is still one end.
				const id = `${row.id}:${row.signIn ?? row.outSince ?? row.ends.to}${row.renewedAt == null ? "" : `:${row.renewedAt}`}`;
				if (told.has(id)) continue;
				told.add(id);
				news[cue].push({ event: "sign-in", cue, jobId: row.id, id });
			}
			// What a person hears at one look is one message: the page it opens has them all.
			for (const [first, ...beside] of Object.values(news)) if (first !== undefined) tell(first, beside);
		} catch (error) { failed("tell", error); }
	}
	let looking = null;
	/** One look; a second one while it runs is the same one. */
	const look = () => (looking ??= round().finally(() => { looking = null; }));
	let timer = null;
	return {
		look,
		start() { if (timer === null) { void look(); timer = setIntervalFn(() => void look(), SIGN_IN_LOOK_MS); timer?.unref?.(); } return this; },
		/** Waits for a renewal under way: a process that ends in the middle of one leaves its login in doubt. */
		async close() { if (timer !== null) clearIntervalFn(timer); timer = null; await looking; },
	};
}
