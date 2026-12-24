import { createHmac, timingSafeEqual } from "node:crypto";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeAllSync } from "./exit-line.mjs";
import { configError } from "./outcome.mjs";
import { subscriptionAuthStore, withoutSubscriptionEnv } from "./subscription-credentials.mjs";

/**
 * The fleet chat (issue #1191, `REQ-FLEET-CHAT`, `INT-FLEET-CHAT-CHANNEL`): a resident that answers a person's messages
 * in the console. Its runner hosts one built-in command, `/fleet-chat`, which runs an AI SDK `HarnessAgent` with the pi
 * harness (`@ai-sdk/harness-pi`) in this same process, so every model call goes through the runner's own meter, cost
 * guard and model policy (`ModelRuntime.prototype`, usage-meter.mjs): measured before this was built, a harness turn on
 * a loopback provider was counted and priced, and a cap or an unlisted model stopped it before the provider saw it.
 *
 * WHAT THIS PROCESS NEVER HOLDS. No console token, no forge token, no way to the console: its worker holds the
 * fleet chat's console token and makes every console call for it (worker/src/fleet-chat-relay.mjs). This side only
 * asks, by a signed record, and is answered by a signed frame. A model that reads hostile text can therefore ask for
 * any tool the worker offered, and nothing more; what each tool may do is the console's marks, judged there.
 *
 * THE CHANNEL, both ways signed with the segment's exit key (exit-line.mjs), which no tool can read:
 *   - IN, frames on fd 3 after the key frame (steer-frames.mjs carries frame 1 and owns the descriptor): a 4-byte
 *     big-endian length, then UTF-8 JSON `{"seq":N,"body":"<JSON text>","mac":"<64 hex>"}`, where
 *     `mac = hex(HMAC-SHA256(key, "pi-dispatch-fleet-chat-in\0" + seq + "\0" + body))`. The MAC covers the body's exact
 *     text, so neither side ever re-serializes what it checks. `seq` only grows. The body is one object, `t` one of:
 *       `setup`  `{ instructions, skills: [{ name, description, content }], docs: [{ path, text }], tools: [{ name,
 *                description, input }] }`, what the console offers this chat (`input` a JSON Schema), sent first and
 *                again whenever it changes;
 *       `turn`   `{ turn, conv, text }`, a person's message, one at a time;
 *       `result` `{ call, ok, value | error }`, the answer to one tool call;
 *       `stop`   `{ turn }`, the person pressed Stop.
 *   - OUT, records on stderr, one per line: `\x1epifc <seq> <type> <mac> <base64 JSON>\n`, where
 *     `mac = hex(HMAC-SHA256(key, "pi-dispatch-fleet-chat-out\0" + seq + "\0" + type + "\0" + base64))`, `type` one of
 *     `ready` (`{}`, once the command listens), `chunk` (`{ turn, part }`, one AI SDK UI message stream part), `call`
 *     (`{ turn, call, tool, input }`), `done` (`{ turn, conv, message, usage, saved }`) and `fail` (`{ turn, reason, usage? }`).
 *     `usage` is the turn's tokens and, where the meter runs, its money (`turnSpend`); an ended turn's money was spent too.
 *     stderr carries nothing else the worker parses (transcript-mirror.mjs says why not stdout), and the record's marker
 *     never starts a line pi, node or a shell writes.
 *
 * ONE TURN AT A TIME. A turn that comes while one runs is answered `fail` `busy`; the worker queues per conversation.
 * Each conversation is one harness session, resumed from `/state/fleet-chat/<conv>.json` (the state `detach()` gave
 * after its last turn), so a conversation survives the segment's end at midnight and a restart. A state that grew past
 * `CHAT_STATE_MAX_BYTES` is not kept (`saved: false`), and the next turn starts that conversation afresh, said.
 */

/** The variable that turns the command on, and its one value. Written by the worker for a console-side entry only. */
export const FLEET_CHAT_ENV = "PI_FLEET_CHAT";
/** The command the worker dispatches (the entry's `command` must name it; INT-RESIDENTS-BLOCK). */
export const FLEET_CHAT_COMMAND = "fleet-chat";
/** Where its conversations are kept: under the resident's own `/state`, the one folder that survives a restart. */
export const FLEET_CHAT_STATE_DIR = "/state/fleet-chat";
export const CHAT_RECORD_MARKER = "\x1epifc ";
export const CHAT_IN_DOMAIN = "pi-dispatch-fleet-chat-in";
export const CHAT_OUT_DOMAIN = "pi-dispatch-fleet-chat-out";
export const CHAT_PREFIX_BYTES = 4;
/** The largest inbound frame: a `setup` with its docs is the big one. */
export const CHAT_FRAME_MAX_BYTES = 2 * 1024 * 1024;
/** Every inbound byte of one segment, frames and prefixes, the key frame included. Past it the channel breaks. */
export const CHAT_STDIN_BUDGET_BYTES = 512 * 1024 * 1024;
/** One outbound record's JSON, before base64. A part past it is cut (`fitPart`). */
export const CHAT_RECORD_MAX_BYTES = 256 * 1024;
/** A `done`'s message past this keeps its text and drops its tool outputs. */
export const CHAT_MESSAGE_MAX_BYTES = 192 * 1024;
export const CHAT_IN_TYPES = Object.freeze(["setup", "turn", "result", "stop"]);
export const CHAT_OUT_TYPES = Object.freeze(["ready", "chunk", "call", "done", "fail"]);
/** How long a tool call waits for its result. The worker bounds its own console call well under this. */
export const CHAT_TOOL_TIMEOUT_MS = 90_000;
export const CHAT_TEXT_MAX = 16 * 1024;
export const CHAT_STATE_MAX_BYTES = 16 * 1024 * 1024;
/** How often the frame descriptor is read: a person's message, not a stream of them. */
export const CHAT_POLL_MS = 50;
/** pi's own tools the chat may use: reads of its docs and skills, never a write, an edit or a shell. */
export const CHAT_PI_TOOLS = Object.freeze(["read", "grep", "glob", "ls"]);
/** Where the setup's docs are put in the sandbox: a root pi's read tools may read, outside every session's own folder. */
export const CHAT_DOCS_DIR = "/docs";
/** How often the command beats: well inside the shortest heartbeat window a resident may set. */
export const CHAT_BEAT_MS = 15_000;
/** Every name pi's harness gives a tool of its own: a console tool never takes one, used or not. */
export const PI_BUILTIN_TOOL_NAMES = Object.freeze(["read", "write", "edit", "bash", "grep", "glob", "find", "ls"]);
/** Closed reasons a `fail` carries. */
export const CHAT_FAIL_REASONS = Object.freeze(["busy", "no-setup", "bad-turn", "stopped", "model", "error", "model-not-offered"]);

/** The code OpenAI answers a ChatGPT sign-in's call with for a model its account's Codex catalog does not offer. */
export const MODEL_NOT_OFFERED_CODE = "model_not_in_accessible_catalog";

/**
 * Issue #1252: whether a failed turn's error is OpenAI refusing a model the ChatGPT sign-in does not offer, by its code,
 * wherever the error carries it (its message, its code, its cause, the response body). A newer reason than an older
 * console knows, which then shows its general sentence; the worker passes any reason through unread.
 */
export function modelNotOffered(error) {
	const parts = [error?.message, error?.code, error?.cause?.message, error?.cause?.code, error?.responseBody, error?.data?.error?.code, error?.error?.code];
	return parts.some((part) => typeof part === "string" && part.slice(0, 65_536).includes(MODEL_NOT_OFFERED_CODE));
}
export const CONV_ID_RE = /^[a-z0-9][a-z0-9-]{7,63}$/;
const CALL_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
const DOC_PATH_RE = /^[a-z0-9][a-z0-9._/-]{0,127}$/;
const MAC_RE = /^[0-9a-f]{64}$/;
const BREAKS = Object.freeze(["length", "json", "shape"]);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

export function chatFrameMac(key, seq, body) {
	return createHmac("sha256", key).update(`${CHAT_IN_DOMAIN}\0${seq}\0${body}`, "utf8").digest("hex");
}

export function chatRecordMac(key, seq, type, payload64) {
	return createHmac("sha256", key).update(`${CHAT_OUT_DOMAIN}\0${seq}\0${type}\0${payload64}`, "utf8").digest("hex");
}

/** One frame as the worker writes it (worker/src/fleet-chat-relay.mjs restates this, byte for byte; a test holds both). */
export function encodeChatFrame(key, seq, payload) {
	const body = JSON.stringify(payload);
	const json = Buffer.from(JSON.stringify({ seq, body, mac: chatFrameMac(key, seq, body) }), "utf8");
	const prefix = Buffer.alloc(CHAT_PREFIX_BYTES);
	prefix.writeUInt32BE(json.length, 0);
	return Buffer.concat([prefix, json]);
}

/** One outbound record line. */
export function chatRecordLine(key, seq, type, payload) {
	if (!CHAT_OUT_TYPES.includes(type)) throw new TypeError(`not a fleet chat record type: ${type}`);
	const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
	return `${CHAT_RECORD_MARKER}${seq} ${type} ${chatRecordMac(key, seq, type, b64)} ${b64}\n`;
}

/**
 * The inbound decoder: `push(chunk)` with bytes as they arrive, cut anywhere; `onFrame({ seq, ...body })` for each frame
 * that is well formed, verifies under `key`, has a `seq` above the last and a body of a known type. Never throws.
 *   - A BREAK (`onBreak(reason)`, once, one of `length`, `json`, `shape`) ends reading: a zero length, one past the frame
 *     cap or what is left of the budget, bytes that are not UTF-8 JSON, or an envelope that is not `{seq, body, mac}`.
 *   - A frame that does not verify, repeats a `seq`, or whose verified body is not a known message is DROPPED
 *     (`onDrop(why)`, `mac`, `replay` or `body`) and reading goes on.
 */
export function createChatFrameDecoder({ key, consumed = 0, budget = CHAT_STDIN_BUDGET_BYTES, frameMax = CHAT_FRAME_MAX_BYTES, onFrame = () => {}, onBreak = () => {}, onDrop = () => {} } = {}) {
	let buffer = Buffer.alloc(0);
	let used = consumed;
	let lastSeq = 0;
	let broken = false;
	const keyBytes = Buffer.from(key, "hex").length === 32 ? key : null;
	const fail = (reason) => {
		broken = true;
		buffer = Buffer.alloc(0);
		onBreak(BREAKS.includes(reason) ? reason : "shape");
	};
	const one = (bytes) => {
		let envelope;
		try {
			envelope = JSON.parse(fatalUtf8.decode(bytes));
		} catch {
			return fail("json");
		}
		if (!isObject(envelope) || Object.keys(envelope).length !== 3 || !Number.isSafeInteger(envelope.seq) || envelope.seq < 1 || typeof envelope.body !== "string" || typeof envelope.mac !== "string" || !MAC_RE.test(envelope.mac)) return fail("shape");
		const expected = Buffer.from(chatFrameMac(keyBytes ?? "", envelope.seq, envelope.body), "hex");
		if (keyBytes === null || !timingSafeEqual(expected, Buffer.from(envelope.mac, "hex"))) return onDrop("mac");
		if (envelope.seq <= lastSeq) return onDrop("replay");
		let body;
		try {
			body = JSON.parse(envelope.body);
		} catch {
			return onDrop("body");
		}
		if (!isObject(body) || !CHAT_IN_TYPES.includes(body.t)) return onDrop("body");
		lastSeq = envelope.seq;
		onFrame({ ...body, seq: envelope.seq });
	};
	return {
		push(chunk) {
			if (broken || chunk.length === 0) return;
			buffer = buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([buffer, chunk]);
			while (!broken && buffer.length >= CHAT_PREFIX_BYTES) {
				const length = buffer.readUInt32BE(0);
				if (length === 0 || length > frameMax || used + CHAT_PREFIX_BYTES + length > budget) return fail("length");
				if (buffer.length < CHAT_PREFIX_BYTES + length) return;
				const bytes = buffer.subarray(CHAT_PREFIX_BYTES, CHAT_PREFIX_BYTES + length);
				buffer = buffer.subarray(CHAT_PREFIX_BYTES + length);
				used += CHAT_PREFIX_BYTES + length;
				one(bytes);
			}
		},
		/** EOF: a frame cut short is a `length` break; a clean end is none. */
		end() {
			if (!broken && buffer.length > 0) fail("length");
			broken = true;
		},
		broken: () => broken,
	};
}

/** The recorder: `send(type, payload)` writes one record synchronously, so no other write of this process lands inside it. */
export function createChatRecorder({ key, write }) {
	let seq = 0;
	return {
		send(type, payload) {
			const line = chatRecordLine(key, seq + 1, type, payload);
			write(line);
			seq += 1;
		},
		seq: () => seq,
	};
}

const sizeOf = (value) => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/**
 * One UI message stream part as a record can carry it: unchanged under the cap; past it, a tool's input or output is
 * replaced by `{ cut: true, bytes }` (the person still sees which tool ran and that its answer was too large), and any
 * other part is null (dropped, and the caller logs it).
 */
export function fitPart(part, max = CHAT_RECORD_MAX_BYTES - 1024) {
	const bytes = sizeOf(part);
	if (bytes <= max) return part;
	if (part?.type === "tool-output-available") return { ...part, output: { cut: true, bytes } };
	if (part?.type === "tool-input-available") return { ...part, input: { cut: true, bytes } };
	return null;
}

/** The finished message as a `done` carries it: whole under the cap, else its text and reasoning with tool parts emptied. */
export function fitMessage(message, max = CHAT_MESSAGE_MAX_BYTES) {
	if (message === null || message === undefined) return null;
	if (sizeOf(message) <= max) return message;
	const parts = (Array.isArray(message.parts) ? message.parts : []).map((p) => (typeof p?.type === "string" && p.type.startsWith("tool-") ? { type: p.type, toolCallId: p.toolCallId, state: p.state, cut: true } : p));
	const slim = { ...message, parts };
	return sizeOf(slim) <= max ? slim : { id: message.id, role: message.role, parts: [{ type: "text", text: "This answer was too large to keep; it was shown while it streamed." }] };
}

/** A setup frame, checked: what the chat may be told, read and call. A TypeError names what is wrong (a worker defect). */
export function parseSetup(frame) {
	const { instructions, skills = [], docs = [], tools = [] } = frame;
	if (typeof instructions !== "string" || instructions.length > 64 * 1024) throw new TypeError("setup: instructions must be a string of at most 64 KiB");
	if (!Array.isArray(skills) || skills.length > 32 || !skills.every((s) => isObject(s) && TOOL_NAME_RE.test(String(s.name).replace(/-/g, "_")) && typeof s.description === "string" && typeof s.content === "string")) throw new TypeError("setup: skills must be at most 32 { name, description, content }");
	if (!Array.isArray(docs) || docs.length > 512 || !docs.every((d) => isObject(d) && typeof d.path === "string" && DOC_PATH_RE.test(d.path) && !d.path.split("/").includes("..") && typeof d.text === "string")) throw new TypeError("setup: docs must be at most 512 { path, text } with a relative path");
	if (!Array.isArray(tools) || tools.length > 96 || !tools.every((t) => isObject(t) && TOOL_NAME_RE.test(t.name) && !PI_BUILTIN_TOOL_NAMES.includes(t.name) && typeof t.description === "string" && isObject(t.input))) throw new TypeError("setup: tools must be at most 96 { name, description, input } with names of their own");
	if (new Set(tools.map((t) => t.name)).size !== tools.length) throw new TypeError("setup: a tool name is given twice");
	return Object.freeze({ instructions, skills, docs, tools });
}

/** A turn frame, checked: `{ turn, conv, text }` or null. */
export function parseTurn(frame) {
	const { turn, conv, text } = frame;
	if (typeof turn !== "string" || !CONV_ID_RE.test(turn) || typeof conv !== "string" || !CONV_ID_RE.test(conv) || typeof text !== "string" || text.trim() === "" || text.length > CHAT_TEXT_MAX) return null;
	return { turn, conv, text };
}

/**
 * The conversations' store: one file per conversation, `/state/fleet-chat/<conv>.json`, the harness's resume state,
 * written by tmp file and rename at 0600 in a 0700 folder. `load` answers null for none and for one it cannot read
 * (said by `log`): a conversation that cannot be resumed starts afresh rather than failing every later turn.
 */
export function createChatStore({ dir, fs = nodeFs, log = () => {}, max = CHAT_STATE_MAX_BYTES }) {
	const pathOf = (conv) => {
		if (!CONV_ID_RE.test(conv)) throw new TypeError("not a conversation id");
		return join(dir, `${conv}.json`);
	};
	return {
		load(conv) {
			const path = pathOf(conv);
			try {
				const st = fs.lstatSync(path);
				if (!st.isFile() || st.size > max) {
					log("fleet_chat_state_unread", { conv, why: st.isFile() ? "too-large" : "not-a-file" });
					return null;
				}
				return JSON.parse(fs.readFileSync(path, "utf8"));
			} catch (error) {
				if (error?.code !== "ENOENT") log("fleet_chat_state_unread", { conv, why: typeof error?.code === "string" ? error.code : "json" });
				return null;
			}
		},
		save(conv, state) {
			const path = pathOf(conv);
			const text = JSON.stringify(state);
			if (Buffer.byteLength(text, "utf8") > max) {
				log("fleet_chat_state_too_large", { conv, bytes: Buffer.byteLength(text, "utf8") });
				try {
					fs.rmSync(path, { force: true });
				} catch {
					// an old state left behind would resume an older conversation; said on the next load if it cannot go
				}
				return false;
			}
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			const tmp = `${path}.${process.pid}.tmp`;
			fs.writeFileSync(tmp, text, { mode: 0o600 });
			fs.renameSync(tmp, path);
			return true;
		},
	};
}

const usageOf = (u) => {
	if (!isObject(u)) return null;
	const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
	return { inputTokens: n(u.inputTokens), outputTokens: n(u.outputTokens), totalTokens: n(u.totalTokens) };
};

/**
 * Issue #1364: what one turn spent, from the process meter's totals before and after it (`usage-meter.mjs` `snapshot()`): one turn
 * runs at a time, so what the totals grew by is that turn's. `{ costMicros, planMicros, floor }`: whole micro-dollars rounded up, the
 * part of them a subscription's plan covers (its list price, an estimate), and whether a call had no price or did not report one, so
 * that the amount is the least it was. Null where there is no meter, or where its totals do not say.
 */
export function turnSpend(before, after) {
	if (!isObject(before) || !isObject(after)) return null;
	const grew = (key) => (Number.isFinite(after[key] ?? 0) && Number.isFinite(before[key] ?? 0) ? (after[key] ?? 0) - (before[key] ?? 0) : NaN);
	// A sum of dollars carries a float's dust: a billionth of a dollar is not a micro-dollar to round up to.
	const micros = (key) => Math.ceil(grew(key) * 1e6 - 1e-3);
	const costMicros = micros("cost");
	const planMicros = micros("costNotional");
	if (!Number.isSafeInteger(costMicros) || costMicros < 0 || !Number.isSafeInteger(planMicros) || planMicros < 0) return null;
	return { costMicros: costMicros + 0, planMicros: Math.min(planMicros, costMicros) + 0, floor: ["unpriced", "costUnreported", "unresolved"].some((key) => !(grew(key) <= 0)) };
}

/**
 * The chat itself, every collaborator a seam: `makeAgent({ setup, tools })` builds the HarnessAgent (production:
 * `createHarnessAgentFactory`), `makeSandbox(setup)` the sandbox its pi reads in, `tool(spec, execute)` wraps one
 * console tool as an AI SDK tool, `store` the conversations, `send(type, payload)` the recorder.
 * `handle(frame)` takes each decoded frame; `end()` is the channel's EOF. `idle()` resolves once no turn runs.
 */
export function createFleetChat({ makeAgent, makeSandbox, tool, store, send, meter = null, log = () => {}, toolTimeoutMs = CHAT_TOOL_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
	let setup = null;
	let agent = null;
	let sandbox = null;
	let running = null;
	let done = Promise.resolve();
	const pending = new Map();
	/** The meter's totals now, or null: a chat that cannot say what it spent still answers. */
	const totals = () => {
		try {
			return meter?.() ?? null;
		} catch {
			return null;
		}
	};

	const settleCalls = (turn, why) => {
		for (const [call, p] of pending) {
			if (turn !== null && p.turn !== turn) continue;
			clearTimer(p.timer);
			pending.delete(call);
			p.reject(new Error(why));
		}
	};

	/**
	 * One console tool, as the model calls it: a signed `call`, then the worker's `result`, a timeout, or the turn's
	 * abort (Stop), which the harness waits on: a call left open would hold the turn, and every later message, busy.
	 * An input past what one record carries is refused here, never sent cut.
	 */
	const callConsole = (spec) => (input, options = {}) =>
		new Promise((resolve, reject) => {
			const turn = running?.turn ?? null;
			const call = typeof options.toolCallId === "string" && CALL_ID_RE.test(options.toolCallId) ? options.toolCallId : `c${Date.now().toString(36)}${pending.size}`;
			if (turn === null) return reject(new Error("no turn is running"));
			if (options.abortSignal?.aborted) return reject(new Error("the turn was stopped"));
			const payload = { turn, call, tool: spec.name, input: input ?? {} };
			if (sizeOf(payload) > CHAT_RECORD_MAX_BYTES - 1024) return reject(new Error(`${spec.name}'s input is too large to ask the console (${sizeOf(payload)} bytes)`));
			const timer = setTimer(() => {
				pending.delete(call);
				reject(new Error(`${spec.name} got no answer in ${Math.round(toolTimeoutMs / 1000)} s`));
			}, toolTimeoutMs);
			timer?.unref?.();
			pending.set(call, { turn, resolve, reject, timer });
			options.abortSignal?.addEventListener?.("abort", () => {
				const p = pending.get(call);
				if (!p) return;
				clearTimer(p.timer);
				pending.delete(call);
				reject(new Error("the turn was stopped"));
			}, { once: true });
			send("call", payload);
		});

	/**
	 * The agent for the setup as it is now. Built from a copy taken before the first wait: a setup that arrives while it is
	 * being built would otherwise mix the new instructions with the old tools and docs, and the mix would be kept for
	 * every later turn. Such an agent serves this turn and is not kept; the next turn builds from the new setup.
	 */
	const ensureAgent = async () => {
		if (agent !== null) return { agent, sandbox };
		const from = setup;
		const tools = Object.fromEntries(from.tools.map((spec) => [spec.name, tool(spec, callConsole(spec))]));
		const box = sandbox ?? (await makeSandbox(from));
		const built = await makeAgent({ setup: from, tools });
		if (setup === from) {
			agent = built;
			sandbox = box;
		}
		return { agent: built, sandbox: box };
	};

	const runTurn = async ({ turn, conv, text }) => {
		const abort = new AbortController();
		running = { turn, abort };
		let session = null;
		let detached = false;
		const from = totals();
		try {
			const { agent: a, sandbox: box } = await ensureAgent();
			const resumeFrom = store.load(conv);
			try {
				session = await a.createSession({ sessionId: conv, ...(resumeFrom !== null ? { resumeFrom } : {}), sandboxSession: box, abortSignal: abort.signal });
			} catch (error) {
				// A state this release's harness no longer takes: the conversation starts afresh, said once.
				if (resumeFrom === null) throw error;
				log("fleet_chat_resume_refused", { conv, message: String(error?.message ?? error).slice(0, 200) });
				session = await a.createSession({ sessionId: conv, sandboxSession: box, abortSignal: abort.signal });
			}
			let final = null;
			const result = await a.stream({ session, prompt: text, abortSignal: abort.signal });
			for await (const part of result.toUIMessageStream({ sendReasoning: true, onFinish: ({ responseMessage }) => (final = responseMessage) })) {
				const fitted = fitPart(part);
				if (fitted === null) log("fleet_chat_part_dropped", { turn, type: String(part?.type ?? "unknown").slice(0, 40) });
				else send("chunk", { turn, part: fitted });
			}
			let usage = null;
			try {
				usage = usageOf(await (result.totalUsage ?? result.usage));
			} catch {
				usage = null;
			}
			let saved = false;
			try {
				const state = await session.detach();
				detached = true;
				saved = store.save(conv, state);
			} catch (error) {
				log("fleet_chat_state_unsaved", { conv, code: typeof error?.code === "string" ? error.code : "error" });
			}
			const spent = turnSpend(from, totals());
			send("done", { turn, conv, message: fitMessage(final), usage: spent === null ? usage : { ...usage, ...spent }, saved });
		} catch (error) {
			const reason = abort.signal.aborted ? "stopped" : modelNotOffered(error) ? "model-not-offered" : /model|provider|api key|cost|cap|allowed/i.test(String(error?.message ?? "")) ? "model" : "error";
			log("fleet_chat_turn_failed", { turn, reason, message: String(error?.message ?? error).slice(0, 300) });
			const spent = turnSpend(from, totals());
			send("fail", { turn, reason, ...(spent === null ? {} : { usage: spent }) });
			// A session a failed turn leaves would hold its live pi session and its temp folder (in a resident's RAM /tmp) for
			// the rest of the segment. Destroyed, the conversation resumes next time from the state its last good turn kept.
			if (session !== null && !detached) {
				try {
					await session.destroy();
				} catch {
					// a session that cannot be destroyed has stopped mattering to this turn
				}
			}
		} finally {
			settleCalls(turn, "the turn ended");
			running = null;
		}
	};

	return {
		handle(frame) {
			switch (frame.t) {
				case "setup": {
					try {
						setup = parseSetup(frame);
					} catch (error) {
						log("fleet_chat_setup_refused", { message: String(error.message).slice(0, 200) });
						return;
					}
					// The next turn builds the agent and its sandbox from this setup; a turn running now finishes on the old one.
					agent = null;
					sandbox = null;
					log("fleet_chat_setup", { tools: setup.tools.length, skills: setup.skills.length, docs: setup.docs.length });
					return;
				}
				case "turn": {
					const turn = parseTurn(frame);
					const id = typeof frame.turn === "string" && CONV_ID_RE.test(frame.turn) ? frame.turn : null;
					if (turn === null) return void send("fail", { turn: id, reason: "bad-turn" });
					if (setup === null) return void send("fail", { turn: turn.turn, reason: "no-setup" });
					if (running !== null) return void send("fail", { turn: turn.turn, reason: "busy" });
					done = runTurn(turn);
					return;
				}
				case "result": {
					const p = typeof frame.call === "string" ? pending.get(frame.call) : undefined;
					if (!p) return;
					clearTimer(p.timer);
					pending.delete(frame.call);
					if (frame.ok === true) p.resolve(frame.value ?? null);
					else p.reject(new Error(typeof frame.error === "string" ? frame.error.slice(0, 2000) : "the console refused the call"));
					return;
				}
				case "stop": {
					if (running !== null && frame.turn === running.turn) {
						running.abort.abort();
						settleCalls(running.turn, "the turn was stopped");
					}
					return;
				}
				default:
					return;
			}
		},
		end() {
			running?.abort.abort();
			settleCalls(null, "the channel closed");
		},
		idle: () => done,
		running: () => running?.turn ?? null,
	};
}

/**
 * Whether this resident is the fleet chat (`PI_FLEET_CHAT=1`), checked against what it needs: a resident, and the stdin
 * frame channel with its key. Anything else is the worker's defect, a config error before pi loads.
 */
export function readFleetChatMode(env, { resident, frames, key }) {
	// env-internal PI_FLEET_CHAT: written by the worker into a console-side resident's closed env map, never a deployment setting.
	const flag = env.PI_FLEET_CHAT;
	if (flag === undefined || flag === "") return false;
	if (flag !== "1") throw configError(`invalid ${FLEET_CHAT_ENV}: ${JSON.stringify(flag)} (want 1 or unset)`);
	if (!resident) throw configError(`${FLEET_CHAT_ENV} is a resident's, and this runner hosts a job`);
	if (frames === null || typeof frames !== "object" || typeof key !== "string") throw configError(`${FLEET_CHAT_ENV} needs the stdin frame channel and its key, and neither arrived`, "fleet-chat-channel-missing");
	return true;
}

/**
 * The production pieces: the HarnessAgent factory over the pi harness and the just-bash sandbox, seeded with the
 * setup's docs (under /docs) and nothing else. Imported lazily, so a job's runner never loads the AI SDK.
 */
export async function createHarnessAgentFactory({ model, modelsPath = null, fs = nodeFs, subscription = null, env = process.env }) {
	const [{ HarnessAgent }, { createPi }, ai] = await Promise.all([import("@ai-sdk/harness/agent"), import("@ai-sdk/harness-pi"), import("ai")]);
	// The harness builds its own pi runtime from an agent dir, and pi writes its models cache (`models-store.json`) beside
	// `models.json`: in a resident that folder is read-only (the image's, or the worker's copy mounted as a file), where
	// the runner's own runtime discards that cache (model-runtime.mjs). So the harness gets a folder of its own in /tmp,
	// with a copy of the runner's `models.json` and nothing else: no auth.json (a resident's keys come by environment)
	// and no settings.
	const agentDir = fs.mkdtempSync(join(tmpdir(), "fleet-chat-pi-"));
	if (modelsPath !== null && fs.existsSync(modelsPath)) fs.copyFileSync(modelsPath, join(agentDir, "models.json"));
	// Issue #1245: in a resident that holds a ChatGPT or Claude subscription, the harness must not build a provider of
	// its own from the subscription's token, which it does from any `OPENAI_API_KEY` it sees: the registration guard
	// refused it and every turn failed, whatever model the chat used. Its auth environment is then this process's less
	// the subscribed providers' variables. In that mode the harness reads nothing else and loads no models.json, so the
	// copy's providers go in as registrations (a resident's are custom ones with their whole model lists; a models.json
	// override layer has no registration form and stays out), the subscribed ones never. pi still asks that a provider
	// has a key before a prompt, which a store answers for the subscribed ones with a stand-in. The token reaches each
	// call as it reaches the runner's own (subscription-credentials.mjs), and the guard copies a Claude adapter's
	// approved transport into each runtime the harness makes while this factory lives.
	const subscribed = subscription?.providers ?? [];
	const auth = subscribed.length > 0 ? withoutSubscriptionEnv(env, subscribed) : null;
	const credentials = subscribed.length > 0 ? subscriptionAuthStore(subscribed) : null;
	const providers = subscribed.length > 0 ? registrationsOf(join(agentDir, "models.json"), subscribed, fs) : null;
	let unmirror = null;
	try {
		if (subscribed.length > 0) unmirror = subscription.mirrorCreated();
	} catch (error) {
		fs.rmSync(agentDir, { recursive: true, force: true });
		throw error;
	}
	return {
		agentDir,
		/** The folder goes when the command ends: a resident's /tmp is in its RAM, and each segment makes one. */
		dispose: () => {
			unmirror?.();
			fs.rmSync(agentDir, { recursive: true, force: true });
		},
		makeAgent: async ({ setup, tools }) =>
			new HarnessAgent({
				// The docs live in the sandbox's /docs, outside each session's own folder: readable, never writable.
				harness: createPi({ agentDir, fileToolPathPolicy: { readableRoots: [CHAT_DOCS_DIR] }, ...(auth !== null && { auth, credentials }), ...(providers !== null && { providers }) }),
				id: "fleet-chat",
				model,
				instructions: setup.instructions,
				skills: setup.skills.map(({ name, description, content }) => ({ name, description, content })),
				tools,
				activeTools: [...Object.keys(tools), ...CHAT_PI_TOOLS],
			}),
		tool: (spec, execute) => ai.tool({ description: spec.description, inputSchema: ai.jsonSchema(spec.input), execute }),
	};
}

/** A models.json copy's providers as registrations, without the subscribed ones and without the override layer. */
function registrationsOf(path, subscribed, fs) {
	let providers = {};
	try {
		providers = fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, "utf8"))?.providers ?? {}) : {};
	} catch {
		providers = {};
	}
	const out = {};
	for (const [id, entry] of Object.entries(providers)) {
		if (subscribed.includes(id) || entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
		const { modelOverrides: _overrides, ...rest } = entry;
		out[id] = rest;
	}
	return out;
}

export async function createDocsSandbox(setup) {
	const { createJustBashNetworkSandboxSession } = await import("@ai-sdk/sandbox-just-bash");
	const net = await createJustBashNetworkSandboxSession({ cwd: "/work" });
	const sb = net.restricted();
	for (const doc of setup.docs) await sb.writeTextFile({ path: `${CHAT_DOCS_DIR}/${doc.path}`, content: doc.text });
	return net;
}

/**
 * The `/fleet-chat` command as a pi extension factory: on dispatch it opens the frame channel, says `ready`, and reads
 * frames every `CHAT_POLL_MS` until the channel ends or breaks, then waits for the turn in flight. It returns only then,
 * which the runner reads as the command completing: a fleet chat whose worker went away has nothing to answer.
 * `subscription` is `{ providers, mirrorCreated }` in a resident that holds a subscription (ChatGPT, Claude, and since
 * #1397 a Google AI Ultra plan, whose `oauth` stand-in `subscriptionAuthStore` gives the harness's runtime), with the
 * subscribed provider ids and the registration guard's `mirrorCreated`, else null (#1245).
 */
export function createFleetChatCommand({ frames, key, write = (line) => writeAllSync(2, line), stateDir, model, modelsPath = null, log = () => {}, factories = null, makeSandbox = createDocsSandbox, fs = nodeFs, pollMs = CHAT_POLL_MS, beatPath = null, beatMs = CHAT_BEAT_MS, subscription = null, meter = null }) {
	const factory = (pi) => {
		pi.registerCommand(FLEET_CHAT_COMMAND, {
			description: "The fleet chat: answers a person's messages in the console (pi-dispatch).",
			handler: async () => {
				const recorder = createChatRecorder({ key, write });
				const built = factories ?? (await createHarnessAgentFactory({ model, modelsPath, fs, subscription }));
				// The resident's heartbeat (INT-RESIDENT-RUNTIME-CONTRACT): this command is the resident's own code, so it beats,
				// or its worker would restart it every `missedAfterSeconds` for a chat that is only waiting for a message.
				const beat = () => {
					if (beatPath === null) return;
					try {
						fs.writeFileSync(beatPath, `${FLEET_CHAT_COMMAND} ${new Date().toISOString()}\n`);
					} catch (error) {
						log("fleet_chat_beat_failed", { code: typeof error?.code === "string" ? error.code : "error" });
					}
				};
				beat();
				const beating = setInterval(beat, beatMs);
				beating.unref?.();
				const chat = createFleetChat({ makeAgent: built.makeAgent, makeSandbox, tool: built.tool, store: createChatStore({ dir: stateDir, fs, log }), send: recorder.send, meter, log });
				const reader = frames.open();
				let ended = false;
				const decoder = createChatFrameDecoder({
					key,
					consumed: Number.isSafeInteger(frames.consumed) ? frames.consumed : 0,
					onFrame: (frame) => {
						try {
							chat.handle(frame);
						} catch (error) {
							// A record that could not be written (stderr gone) is the container going away, not a broken frame.
							log("fleet_chat_frame_failed", { t: frame.t, code: typeof error?.code === "string" ? error.code : "error" });
						}
					},
					onBreak: (reason) => {
						log("fleet_chat_channel_broken", { reason });
						ended = true;
					},
					onDrop: (why) => log("fleet_chat_frame_dropped", { why }),
				});
				recorder.send("ready", {});
				log("fleet_chat_ready", { model });
				const buf = Buffer.alloc(64 * 1024);
				await new Promise((resolve) => {
					const tick = () => {
						try {
							for (;;) {
								const n = reader.read(buf);
								if (n === null) break;
								if (n === 0) {
									decoder.end();
									ended = true;
									break;
								}
								decoder.push(buf.subarray(0, n));
								if (ended) break;
							}
						} catch (error) {
							log("fleet_chat_channel_unread", { code: typeof error?.code === "string" ? error.code : "error" });
							ended = true;
						}
						if (ended) return resolve();
						setTimeout(tick, pollMs);
					};
					tick();
				});
				clearInterval(beating);
				chat.end();
				await chat.idle();
				try {
					built.dispose?.();
				} catch (error) {
					log("fleet_chat_dispose_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				}
				try {
					reader.close?.();
				} catch {
					// a closed descriptor has stopped mattering
				}
				log("fleet_chat_ended", {});
			},
		});
	};
	return { factories: [{ name: "fleet-chat", factory }] };
}
