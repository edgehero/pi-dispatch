/**
 * When pi looks at the goals by itself (issue #1674, `REQ-GOALS`): once a day where a goal is another than it saw, and after a new task that has no goal. Never where there is no goal, where what it saw is still so,
 * where the switch is off or while one is in hand, and at most `GOALS_LOOKS_DAY` a day for the whole deployment.
 *
 * EACH LOOK COSTS MONEY, so every rule here is one that says no. Every worker ticks, one of them acts by a claim, and the day's count is taken before the look is asked for. One that failed is not
 * asked again before the next day (UTC): what stopped it, a budget, a model or an old image, stands until somebody does something about it.
 */
import { randomUUID } from "node:crypto";
import { DRAFT_OPEN, GOALS_LOOKS_DAY, askOn, goalsAsk, readableTasks, wentWrong } from "./goals-draft.mjs";
import { goalsRefs } from "./goals-draft-runtime.mjs";

export const GOALS_CLOCK_MS = 60_000;
const CLAIM_MS = 5 * 60_000;
/** The least time between two looks, so tasks that come in together are looked at together. */
export const GOALS_LOOK_GAP_MS = 60 * 60_000;
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

/**
 * Whether a look is due at `at`: `{ due: true }`, or `{ due: false, why }`. `ask` `goalsAsk`'s, `last` what the newest look saw or null, `drafts` the looks there are, the newest first, `titled` the tasks without a goal whose title is
 * there to be read (`readableTasks`).
 */
export function goalsLookDue({ ask, last, drafts, titled, at }) {
	const no = (why) => ({ due: false, why });
	if (drafts.some((d) => DRAFT_OPEN.includes(d.state))) return no("in-hand");
	if (ask.count === 0) return no("no-goal");
	const fresh = ask.free.filter((ref) => titled.has(ref) && !(last?.free ?? []).includes(ref));
	if (last !== null && last.goals === ask.goals && fresh.length === 0) return no("nothing-new");
	const newest = drafts[0];
	if (newest !== undefined && wentWrong(newest) && dayOf(Date.parse(newest.at)) === dayOf(at)) return no("failed-today");
	if (last !== null && at - last.at < GOALS_LOOK_GAP_MS) return no("just-looked");
	if (last !== null && fresh.length === 0 && dayOf(last.at) === dayOf(at)) return no("today");
	return { due: true };
}

/** `terms()` the model a look is made with, `{ provider, model }`, and `enqueue(id)` its one job. The others are the runtime's. */
export function makeGoalsLookClock({ drafts, pi, read, titlesOf, terms, enqueue, capMicros, now = Date.now, log = () => {}, token = randomUUID, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	async function look() {
		if (capMicros <= 0 || !(await pi.switches()).look) return null;
		const goals = await read();
		const [ask, last, all] = [goalsAsk(goals), await pi.last(), await drafts.all()];
		const at = now();
		const titled = readableTasks(await titlesOf(goalsRefs(goals)));
		if (!goalsLookDue({ ask, last, drafts: all, titled, at }).due) return null;
		const fields = { auto: true, by: "pi", on: askOn(ask), ...terms(), capMicros };
		// The same goals and the same tasks were asked about in the last week: one that ended without an answer may be asked again, and so may one that had no room for all of the tasks. Else it has its answer.
		const same = await drafts.sameAs(fields);
		const was = same === null ? null : await drafts.read(same);
		const left = ask.free.some((ref) => titled.has(ref) && !(last?.free ?? []).includes(ref));
		if (was !== null && !wentWrong(was) && !(left && last !== null)) { await pi.saw({ goals: ask.goals, free: ask.free.filter((ref) => titled.has(ref)) }); return null; }
		if (!(await pi.takeLook())) return null;
		const got = await drafts.add(fields, { again: same });
		if (got.outcome !== "added") { log("goals_look_not_asked", { why: got.outcome }); return null; }
		try { await enqueue(got.draft.id); }
		catch (error) {
			await drafts.end(got.draft.id, { state: "failed", why: "stopped", costMicros: 0 });
			throw error;
		}
		log("goals_look_asked", { draft: got.draft.id, most: GOALS_LOOKS_DAY });
		return got.draft.id;
	}
	let timer = null;
	let running = null;
	const note = (error) => { log("goals_look_failed", { code: typeof error?.code === "string" ? error.code : "error" }); return null; };
	const tick = () => (running ??= (async () => ((await pi.claim(token(), CLAIM_MS)) ? look() : null))().catch(note).finally(() => { running = null; }));
	return {
		look, tick,
		start() {
			timer ??= setIntervalFn(() => void tick(), GOALS_CLOCK_MS);
			timer.unref?.();
			return this;
		},
		async close() {
			if (timer !== null) clearIntervalFn(timer);
			timer = null;
			await running;
		},
	};
}
