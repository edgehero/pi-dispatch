/**
 * Whether the scripts that tell a person something run at all (issue #1717, `INT-NOTIFY-SWITCH`): switches for the whole deployment,
 * one for `PI_ON_FAILURE`, one for `PI_ON_NEEDS_PERSON`, and one for what that script is run for when nothing waits (`NOTIFY_EVENT_KINDS`). The scripts stay each machine's own, in its `.env`: a switch is a person's "not
 * now", set in the console and heard by every worker at the next event.
 *
 *   notify:off   HASH  a kind that is off (`failure`, `needs`, `machine`, `done`, `late`) to who turned it off, `{ by, at }`. No field: it is on
 *
 * ON UNLESS IT SAYS OFF. A field is there or it is not, so a value nobody can read is off all the same, as it is drawn. But a read that
 * gets no answer runs the script: a push somebody did not want costs a glance, and one that never came costs the wait.
 *
 * WHAT HAPPENS WHILE IT IS OFF IS NOT SAID LATER. The switch is read where the script would have run, after a request's own claim, so
 * turning it on again starts no burst of what was waiting.
 *
 * Nothing decides anything about a job from this key.
 */
export const NOTIFY_OFF_KEY = "notify:off";
/** The switches, as an action and the key name them. */
export const NOTIFY_KINDS = Object.freeze(["failure", "needs", "machine", "done", "late"]);
/** The events of `PI_ON_NEEDS_PERSON` that have a switch of their own: a machine
 * that work waits for (issue #1734), a task somebody asked to hear of (issue #1724) and one that takes longer than usual (issue #1699), which wait for nobody. Turning off what waits says nothing about either. */
export const NOTIFY_EVENT_KINDS = Object.freeze({ machine: "machine", done: "done", late: "late" });
/** What a worker that hears the switches says of itself in the registry; one that says nothing runs its scripts whatever they say. */
export const NOTIFY_SWITCH_VERSION = 1;
const READ_MS = 2_000;

const bounded = (promise, ms) => new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error("timeout")), ms);
	timer.unref?.();
	Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
});

/** Who turned one off and when, or null for on. A field that holds anything else is off too, and says neither. */
function offOf(raw) {
	if (raw === null || raw === undefined) return null;
	try {
		const { by, at } = JSON.parse(raw) ?? {};
		return { by: typeof by === "string" && by !== "" && by.length <= 128 ? by : null, at: Number.isSafeInteger(at) ? at : null };
	} catch {
		return { by: null, at: null };
	}
}

/** The switches over one Valkey client: `read()` answers `{ failure, needs, machine, done, late }`, each null for on or `{ by, at }`; a write rejects as Valkey's does. */
export function makeNotifySwitch({ redis }) {
	const known = (kind) => { if (!NOTIFY_KINDS.includes(kind)) throw new RangeError(`not a kind of message: ${JSON.stringify(kind)}`); return kind; };
	return {
		async read() {
			const got = await redis.hmget(NOTIFY_OFF_KEY, ...NOTIFY_KINDS);
			return Object.fromEntries(NOTIFY_KINDS.map((kind, i) => [kind, offOf(got?.[i])]));
		},
		turnOff: async (kind, { by, at }) => redis.hset(NOTIFY_OFF_KEY, known(kind), JSON.stringify({ by, at })),
		turnOn: async (kind) => redis.hdel(NOTIFY_OFF_KEY, known(kind)),
	};
}

/**
 * `fire`, held to the switch of `kind`, or to that of its own event: a function that is called as `fire` is, never throws and is never waited for. `log` gets
 * `notify_switched_off` for each one it held back.
 */
export function heldToSwitch({ redis, kind: script, fire, log = () => {}, readMs = READ_MS }) {
	const say = (what, fields) => { try { log(what, fields); } catch { /* a sink that throws changes nothing */ } };
	return (fields) => {
		const kind = script === "needs" && Object.hasOwn(NOTIFY_EVENT_KINDS, fields?.event ?? "") ? NOTIFY_EVENT_KINDS[fields.event] : script;
		void (async () => {
			let off = false;
			try { off = (await bounded(redis.hexists(NOTIFY_OFF_KEY, kind), readMs)) === 1; } catch (error) { say("notify_switch_unread", { kind, code: typeof error?.code === "string" ? error.code : "error" }); }
			if (off) say("notify_switched_off", { kind, jobId: typeof fields?.jobId === "string" ? fields.jobId : null });
			else fire(fields);
		})().catch(() => {});
	};
}
