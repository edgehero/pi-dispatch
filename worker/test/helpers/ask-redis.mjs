/**
 * The ask times' half of a redis fake (issue #1309, ask-time.mjs): its four scripts and its one `GET`, over a map of their
 * own (`redis.askTimes`, `<jobId>` to the stored string), so a processor test can read what a join left. The scripts
 * themselves run against a real Valkey in `ask-time.test.mjs`. Every other script and key goes to the fake it is added to.
 */
import { ASKED_ENDED, ASKED_PREFIX, JOIN_ASK_SCRIPT, LEAVE_ASK_SCRIPT, NOTE_ASK_SCRIPT, START_ASK_SCRIPT } from "../../src/ask-time.mjs";

export function withAskTimes(redis = {}) {
	if (redis.askTimes) return redis;
	const times = new Map();
	const id = (key) => key.slice(ASKED_PREFIX.length);
	redis.askTimes = times;
	const eval_ = typeof redis.eval === "function" ? redis.eval.bind(redis) : null;
	const get = typeof redis.get === "function" ? redis.get.bind(redis) : null;
	redis.get = async (key, ...rest) => (typeof key === "string" && key.startsWith(ASKED_PREFIX) ? (times.get(id(key)) ?? null) : get ? get(key, ...rest) : null);
	redis.eval = async (script, count, ...args) => {
		if (script === JOIN_ASK_SCRIPT) {
			const [own, ...holders] = args.slice(0, count).map(id);
			if (holders.some((holder) => times.get(holder) === ASKED_ENDED)) return 0;
			const at = Math.max(Number(args[count]), Number(times.get(own)) || 0);
			for (const holder of holders) times.set(holder, String(Math.max(at, Number(times.get(holder)) || 0)));
			times.set(own, ASKED_ENDED);
			return 1;
		}
		if (script === LEAVE_ASK_SCRIPT) {
			if ((times.get(id(args[0])) ?? "") !== args[1]) return 0;
			times.set(id(args[0]), ASKED_ENDED);
			return 1;
		}
		if (script === START_ASK_SCRIPT) return times.get(id(args[0])) === ASKED_ENDED ? Number(times.delete(id(args[0]))) : 0;
		if (script === NOTE_ASK_SCRIPT) {
			if (times.get(id(args[0])) === ASKED_ENDED) return 0;
			times.set(id(args[0]), String(Math.max(Number(args[1]), Number(times.get(id(args[0]))) || 0)));
			return 1;
		}
		return eval_ ? eval_(script, count, ...args) : null;
	};
	return redis;
}
