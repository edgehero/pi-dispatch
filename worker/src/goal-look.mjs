/**
 * The worker's look at the goals (issue #1674, `REQ-GOALS`): what of each is another than at the last look, and since when.
 *
 * WHO. Every worker ticks each minute, one looks every `GOAL_LOOK_MS` by a claim, and it reads what the fleet keeps already (goal-read.mjs): it asks no forge and calls no
 * model. A person's change does the same look first (goal-turn.mjs `changeOf`), so nothing that happened before it is lost or said to be its doing.
 *
 * Where a list did not answer it says nothing, and the goals stay as they were until the next look.
 */
import { randomUUID } from "node:crypto";
import { DAY_MS } from "./goal-read.mjs";
import { turnOf, turnSays } from "./goal-turn.mjs";

export const GOAL_TICK_MS = 60_000;
/** How often a look reads again where somebody wrote in between. */
const TRIES = 3;
const dayOf = (at) => Math.floor(at / DAY_MS);

/** `store` `makeGoalStore`'s, `read` `makeGoalReader`'s. */
export function makeGoalLook({ store, read, log = () => {}, token = randomUUID, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	/** One look: how many lines it wrote, or null where every try met another write. */
	async function look() {
		for (let tries = 0; tries < TRIES; tries++) {
			const now = await read();
			if (now.goals.size === 0) return 0;
			const turn = turnOf(now);
			if (!turnSays(turn, now)) return 0;
			if (await store.write(turn.write)) {
				// Once a day, with the day's first write.
				if ([...turn.write.kept.keys()].some((id) => dayOf(now.kept.get(id)?.at ?? 0) !== now.today)) await store.tidySlack([...turn.write.kept.keys()], now.today);
				return turn.write.events.length;
			}
		}
		return null;
	}
	let timer = null;
	let running = null;
	const note = (error) => { log("goals_not_looked_at", { code: error?.code ?? "error" }); return 0; };
	const tick = () => (running ??= (async () => ((await store.claim(token())) ? look() : 0))().catch(note).finally(() => { running = null; }));
	return {
		look, tick,
		start() {
			timer ??= setIntervalFn(() => void tick(), GOAL_TICK_MS);
			timer.unref?.();
			void tick();
			return this;
		},
		async close() {
			if (timer !== null) clearIntervalFn(timer);
			timer = null;
			await running;
		},
	};
}
