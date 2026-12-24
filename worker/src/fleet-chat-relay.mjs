import { isLoopbackAddress, makeConsoleClient, parseConsoleAddress, DEFAULT_CONSOLE_ADDRESS } from "./console-client.mjs";
import { mintWorkerToken, tokensFilePath, withdrawWorkerToken } from "./console-tokens.mjs";

/**
 * The fleet chat's relay (issue #1191, `INT-FLEET-CHAT-RELAY`, `DES-FLEET-CHAT`): the worker that runs the fleet chat
 * resident carries its messages between the console and the container, and makes every console call for it. Nothing in
 * the container reaches the console, and nothing in the container holds the console token.
 *
 *   THE TOKEN. At each start, once the container runs, the worker makes the fleet chat's console token
 *   (`mintWorkerToken`, role `fleet-chat`, name `fleet-chat`), held in this process alone, and withdraws it before each
 *   stop, beside a writer's forge token (the supervisor's `withdrawFirst`). It is made in the console's own tokens file,
 *   which is why the fleet chat runs on the console's host: the console's address must be loopback or a unix socket
 *   (`fleetChatConsoleOf`) and its tokens file must exist here (the mint never creates one), so the token is never sent
 *   off the host. A stop withdraws only the token its own start made, by its secret.
 *   FROM THE CONSOLE. `chat:in`, a Valkey stream the console writes: `{ t: "turn", turn, conv, person, text }` for a
 *   person's message (the console wrote `chat:turn:<turn>` first) and `{ t: "stop", turn }`. Read from the moment the
 *   relay attached; a turn older than `CHAT_TURN_STALE_MS` when read is answered `fail` `stale`, since its person has
 *   given up on it. One turn at a time, as the runner takes them; the rest wait in order, at most `CHAT_QUEUE_MAX`.
 *   TO THE CONSOLE. `chat:out:<turn>`, one stream per turn: `{ k: "chunk" | "done" | "fail", d: <JSON> }`, kept an hour
 *   after its last entry, which the console tails for the person's page.
 *   ITS TOOLS. A `call` record is a `POST /api/chat/tool` `{ turn, call, tool, input }` with the fleet chat's session;
 *   the console's answer, `{ ok, value | error }`, goes back as the `result` frame. The console judges every call by its
 *   marks; the relay judges none. Its offer, `GET /api/chat/setup`, goes in as the `setup` frame right before a turn
 *   when none was sent or the last is over `CHAT_SETUP_REFRESH_MS` old: a fleet chat nobody talks to never signs in.
 *   A turn that sends nothing for `CHAT_TURN_IDLE_MS` is ended.
 *
 * Every Valkey and console step is a seam (`redis`, `client`), and every failure is said and answered, never thrown out
 * of the supervisor's tick: a turn the console cannot be asked for ends `fail`, and the resident runs on.
 */

export const CHAT_IN_KEY = "chat:in";
export const CHAT_OUT_PREFIX = "chat:out:";
export const CHAT_TURN_PREFIX = "chat:turn:";
/** How long a turn's output stream is kept after its last entry: long enough to reload the page and read it again. */
export const CHAT_OUT_TTL_MS = 3_600_000;
/** The most entries one turn's output stream keeps: a long answer's parts with room. */
export const CHAT_OUT_MAX_ENTRIES = 20_000;
/** A turn read this long after the console wrote it is not run: its person has seen nothing for a minute. */
export const CHAT_TURN_STALE_MS = 60_000;
export const CHAT_QUEUE_MAX = 20;
export const CHAT_SETUP_REFRESH_MS = 600_000;
/**
 * A turn that has sent no record for this long is ended (`fail` `no-answer`, and its stop sent): a record lost on the
 * way would otherwise hold every later turn behind it until the segment's end.
 */
export const CHAT_TURN_IDLE_MS = 300_000;
/** How often a running turn's silence is looked at. */
export const CHAT_IDLE_CHECK_MS = 30_000;
/** How long one blocking read of `chat:in` waits before it reads again (and notices a detach). */
export const CHAT_READ_BLOCK_MS = 5_000;
export const FLEET_CHAT_TOKEN_NAME = "fleet-chat";
export const FLEET_CHAT_TOKEN_ROLE = "fleet-chat";
const ID_RE = /^[a-z0-9][a-z0-9-]{7,63}$/;
const TOOL_RE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * The console the fleet chat's worker talks to: `{ address }`, or `{ refusal }` where its address is not on this host
 * (`console-not-local`). Read from the deployment's own setting, `PI_CONSOLE_LISTEN`, as `pi-dispatch chat` reads it.
 */
export function fleetChatConsoleOf(env) {
	// The console service's own listen address (documented in .env.example), read as `pi-dispatch chat` reads it.
	const raw = typeof env.PI_CONSOLE_LISTEN === "string" && env.PI_CONSOLE_LISTEN.trim() !== "" ? env.PI_CONSOLE_LISTEN.trim() : DEFAULT_CONSOLE_ADDRESS;
	const parsed = parseConsoleAddress(raw);
	if (parsed.refusal) return { refusal: "console-not-local", why: parsed.refusal };
	if (!isLoopbackAddress(parsed)) return { refusal: "console-not-local", why: `PI_CONSOLE_LISTEN names ${parsed.shown}, not a loopback address or a unix socket` };
	return { address: parsed };
}

const jsonOrNull = (text) => {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

/**
 * The relay for one deployment's fleet chat. `attach({ name, chat, segment })` once its container runs (`chat` the
 * container handle's channel, `runResidentContainer`), `withdraw(name)` before every stop. Returns
 * `{ attach, withdraw, attached }`.
 */
export function makeFleetChatRelay({ redis, readerFor = () => redis.duplicate(), env = process.env, tokensPath = tokensFilePath(env, process.cwd()), client = (opts) => makeConsoleClient(opts), mint = mintWorkerToken, unmint = withdrawWorkerToken, log = () => {}, now = () => Date.now(), setTimer = setInterval, clearTimer = clearInterval }) {
	const live = new Map();

	const add = async (turn, k, d) => {
		const key = `${CHAT_OUT_PREFIX}${turn}`;
		try {
			await redis.xadd(key, "MAXLEN", "~", String(CHAT_OUT_MAX_ENTRIES), "*", "k", k, "d", JSON.stringify(d));
			await redis.pexpire(key, CHAT_OUT_TTL_MS);
		} catch (error) {
			log("fleet_chat_out_unwritten", { turn, code: typeof error?.code === "string" ? error.code : "error" });
		}
	};

	/** Stop one attached relay in place: its reader, its timer and its channel, nothing of the tokens file. */
	const detach = (held) => {
		const { state, chat } = held;
		state.stopped = true;
		state.console = null;
		state.token = null;
		clearTimer(state.timer);
		try {
			chat.close();
		} catch {
			// a closed pipe has stopped mattering
		}
		try {
			state.reader?.disconnect?.();
		} catch {
			// gone already
		}
	};

	const attach = ({ name, chat, segment = null }) => {
		// A relay left from an earlier container of this name (its stop missed): stopped first, never reused, so the new
		// container's records are the ones listened to.
		if (live.has(name)) {
			detach(live.get(name));
			live.delete(name);
		}
		const state = { name, segment, token: null, sha: null, console: null, busy: null, busyAt: 0, queue: [], stopped: false, reader: null, timer: null, lastId: null, refusal: null, setupAt: 0 };
		const where = fleetChatConsoleOf(env);
		if (where.refusal) {
			state.refusal = where.refusal;
			log("fleet_chat_console_refused", { name, why: where.why });
		} else {
			// Never creating the file: a host with no console's tokens file is no console's host.
			const made = mint({ path: tokensPath, name: FLEET_CHAT_TOKEN_NAME, role: FLEET_CHAT_TOKEN_ROLE, create: false });
			if (made.invalid) {
				state.refusal = "console-token";
				log("fleet_chat_token_refused", { name, why: made.invalid });
			} else {
				state.token = made.token;
				state.sha = made.entry?.sha256 ?? null;
				state.console = client({ address: where.address, token: made.token });
				log("fleet_chat_token_made", { name, segment });
			}
		}
		live.set(name, { state, chat });

		/**
		 * The console's offer, asked only when a turn needs it (none yet, or one over `CHAT_SETUP_REFRESH_MS` old): a fleet
		 * chat nobody talks to signs in to the console never, so a console that has not learnt its role writes no failed
		 * sign-in for it. True once a setup was sent.
		 */
		const sendSetup = async () => {
			if (state.console === null || state.stopped) return false;
			if (state.setupAt > 0 && now() - state.setupAt < CHAT_SETUP_REFRESH_MS) return true;
			try {
				const got = await state.console.getJson("/api/chat/setup");
				const setup = got?.status === 200 && got.json && typeof got.json === "object" ? got.json : null;
				if (setup === null) {
					log("fleet_chat_setup_refused", { name, status: got?.status ?? null });
					return state.setupAt > 0;
				}
				if (state.stopped) return false;
				chat.send({ t: "setup", instructions: setup.instructions ?? "", skills: setup.skills ?? [], docs: setup.docs ?? [], tools: setup.tools ?? [] });
				state.setupAt = now();
				return true;
			} catch (error) {
				log("fleet_chat_setup_unread", { name, message: String(error?.message ?? error).slice(0, 200) });
				return state.setupAt > 0;
			}
		};

		const next = async () => {
			if (state.stopped || state.busy !== null) return;
			const turn = state.queue.shift();
			if (!turn) return;
			state.busy = turn.turn;
			state.busyAt = now();
			if (!(await sendSetup())) {
				state.busy = null;
				await add(turn.turn, "fail", { reason: "console-unavailable" });
				return void next();
			}
			if (state.stopped || !chat.send({ t: "turn", turn: turn.turn, conv: turn.conv, text: turn.text })) {
				state.busy = null;
				await add(turn.turn, "fail", { reason: "channel-closed" });
			}
		};

		const onCall = async ({ turn, call, tool, input }) => {
			if (typeof call !== "string" || typeof tool !== "string" || !TOOL_RE.test(tool)) return;
			let answer;
			// Only for the turn being answered: the console takes the turn a call names as the conversation it acts in.
			if (turn !== state.busy) answer = { ok: false, error: "that tool call is not for the turn being answered, so the console was not asked" };
			else if (state.console === null) answer = { ok: false, error: `the fleet chat cannot reach the console (${state.refusal ?? "unavailable"})` };
			else {
				try {
					const got = await state.console.postJson("/api/chat/tool", { turn, call, tool, input: input ?? {} });
					const out = got?.json;
					answer = got?.status === 200 && out && typeof out === "object" && out.ok === true ? { ok: true, value: out.value ?? null } : { ok: false, error: typeof out?.error === "string" ? out.error : `the console answered ${got?.status ?? "nothing"}` };
				} catch (error) {
					answer = { ok: false, error: `the console did not answer (${String(error?.message ?? error).slice(0, 200)})` };
				}
			}
			if (!state.stopped) chat.send({ t: "result", call, ...answer });
		};

		chat.listen((record) => {
			const p = record.payload ?? {};
			if (typeof p.turn === "string" && p.turn === state.busy) state.busyAt = now();
			switch (record.type) {
				case "ready":
					return;
				case "chunk":
					if (typeof p.turn === "string" && ID_RE.test(p.turn)) void add(p.turn, "chunk", p.part ?? null);
					return;
				case "call":
					void onCall(p);
					return;
				case "done":
				case "fail":
					if (typeof p.turn === "string" && ID_RE.test(p.turn)) void add(p.turn, record.type, record.type === "done" ? { conv: p.conv, message: p.message ?? null, usage: p.usage ?? null, saved: p.saved === true } : { reason: p.reason ?? "error", ...(p.usage ? { usage: p.usage } : {}) });
					if (p.turn === state.busy) {
						state.busy = null;
						void next();
					}
					return;
				default:
					return;
			}
		});

		// The console's messages: read from the attach on, a turn the console started and no older than a minute.
		const read = async () => {
			state.reader = readerFor();
			state.reader?.on?.("error", () => {});
			// From the attach on, by Valkey's own clock: the stream's ids are the server's milliseconds, and a cursor from this
			// host's clock, ahead of the server's, would skip every turn (measured with the clock moved 399 days on). Where
			// TIME does not answer, this host's clock, the console's too (the fleet chat runs on the console's host). Never
			// `$`, which read again after an empty read loses every turn added between the two.
			try {
				const [sec, usec] = await redis.time();
				// A millisecond back, since a read returns ids strictly after its cursor: a turn added in the attach's own
				// millisecond is read, not skipped.
				state.lastId = `${Number(sec) * 1000 + Math.floor(Number(usec) / 1000) - 1}-0`;
			} catch {
				state.lastId = `${now()}-0`;
			}
			while (!state.stopped) {
				let reply;
				try {
					reply = await state.reader.xread("BLOCK", String(CHAT_READ_BLOCK_MS), "STREAMS", CHAT_IN_KEY, state.lastId);
				} catch (error) {
					if (state.stopped) break;
					log("fleet_chat_in_unread", { name, code: typeof error?.code === "string" ? error.code : "error" });
					await new Promise((resolve) => setTimeout(resolve, 1_000).unref?.());
					continue;
				}
				for (const [, entries] of reply ?? []) {
					for (const [id, flat] of entries) {
						state.lastId = id;
						const fields = {};
						for (let i = 0; i + 1 < flat.length; i += 2) fields[flat[i]] = flat[i + 1];
						await take(fields);
					}
				}
			}
		};
		const take = async (f) => {
			if (f.t === "stop" && typeof f.turn === "string") {
				// A waiting turn ends here, said, so its person's page is not left waiting; a running one ends as its runner says.
				const waiting = state.queue.some((q) => q.turn === f.turn);
				state.queue = state.queue.filter((q) => q.turn !== f.turn);
				if (waiting) await add(f.turn, "fail", { reason: "stopped" });
				if (state.busy === f.turn) chat.send({ t: "stop", turn: f.turn });
				return;
			}
			if (f.t !== "turn" || typeof f.turn !== "string" || !ID_RE.test(f.turn) || typeof f.conv !== "string" || !ID_RE.test(f.conv) || typeof f.text !== "string") return;
			const started = jsonOrNull((await redis.get(`${CHAT_TURN_PREFIX}${f.turn}`).catch(() => null)) ?? "null");
			if (started === null || typeof started !== "object") return void log("fleet_chat_turn_unknown", { turn: f.turn });
			if (Number.isSafeInteger(started.at) && now() - started.at > CHAT_TURN_STALE_MS) return void add(f.turn, "fail", { reason: "stale" });
			if (state.console === null) return void add(f.turn, "fail", { reason: state.refusal ?? "console-unavailable" });
			if (state.queue.length >= CHAT_QUEUE_MAX) return void add(f.turn, "fail", { reason: "busy" });
			// Taken: its first part says so and how many turns are before it, so the console knows a relay holds it.
			const ahead = state.queue.length + (state.busy === null ? 0 : 1);
			state.queue.push({ turn: f.turn, conv: f.conv, text: f.text });
			await add(f.turn, "chunk", { type: "data-queued", data: { ahead }, transient: true });
			void next();
		};
		void read();
		// A running turn that sends nothing for `CHAT_TURN_IDLE_MS` is ended, so a record lost on the way never holds the
		// turns behind it until midnight.
		state.timer = setTimer(() => {
			if (state.stopped || state.busy === null || now() - state.busyAt < CHAT_TURN_IDLE_MS) return;
			const turn = state.busy;
			log("fleet_chat_turn_silent", { name, turn });
			chat.send({ t: "stop", turn });
			state.busy = null;
			void add(turn, "fail", { reason: "no-answer" }).then(() => next());
		}, CHAT_IDLE_CHECK_MS);
		state.timer?.unref?.();
		return state;
	};

	/**
	 * Before every stop: the token first, so no console call is made for the fleet chat once its stop began; then the
	 * channel, the reader and the timer. The turn in flight ends `fail` `stopped` for its person. Never throws.
	 */
	const withdraw = async (name) => {
		const held = live.get(name);
		// The token this relay made, by its secret, so a newer start's token (the entry moved to another name) stays. With
		// nothing attached, any fleet chat token is a crashed worker's leftover, taken only while no fleet chat runs here.
		if (held || live.size === 0) {
			const out = unmint({ path: tokensPath, name: FLEET_CHAT_TOKEN_NAME, role: FLEET_CHAT_TOKEN_ROLE, ...(held?.state.sha ? { sha256: held.state.sha } : {}) });
			if (out?.invalid) log("fleet_chat_token_unwithdrawn", { name, why: out.invalid });
			else if (out?.removed) log("fleet_chat_token_withdrawn", { name });
		}
		if (!held) return;
		live.delete(name);
		const { state } = held;
		detach(held);
		const pending = [...(state.busy ? [state.busy] : []), ...state.queue.map((q) => q.turn)];
		for (const turn of pending) await add(turn, "fail", { reason: "stopped" });
	};

	return { attach, withdraw, attached: (name) => live.get(name)?.state ?? null };
}
