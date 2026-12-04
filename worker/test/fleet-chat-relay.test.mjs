import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { CHAT_IN_KEY, CHAT_OUT_PREFIX, CHAT_OUT_TTL_MS, CHAT_TURN_PREFIX, CHAT_TURN_STALE_MS, FLEET_CHAT_TOKEN_NAME, fleetChatConsoleOf, makeFleetChatRelay } from "../src/fleet-chat-relay.mjs";
import { parseTokensFile } from "../src/console-tokens.mjs";
import * as fs from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The fleet chat's relay (issue #1191, INT-FLEET-CHAT-RELAY): its token made at attach and withdrawn first, a console
// that is not on this host refused, the console's turns read in order and one at a time, the runner's records written
// to each turn's stream, its tool calls asked of the console and answered as frames. Fakes for the console and the
// container; Valkey's own stream commands on real Valkey at the end.

const T0 = Date.parse("2026-12-04T12:00:00.000Z");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeChat() {
	const sent = [];
	let listener = null;
	return { sent, send: (p) => (sent.push(p), true), listen: (fn) => (listener = fn), close: () => sent.push({ closed: true }), record: (type, payload) => listener({ seq: 0, type, payload }) };
}

/** A Valkey fake: streams as arrays, a reader whose xread hands out what was added after its id, then waits briefly. */
function fakeRedis() {
	const streams = new Map();
	const strings = new Map();
	const ttls = new Map();
	let seq = 0;
	const redis = {
		streams,
		strings,
		ttls,
		async xadd(key, ...args) {
			const star = args.indexOf("*");
			const flat = args.slice(star + 1);
			const id = `${T0}-${++seq}`;
			if (!streams.has(key)) streams.set(key, []);
			streams.get(key).push([id, flat]);
			return id;
		},
		async pexpire(key, ms) {
			ttls.set(key, ms);
			return 1;
		},
		async get(key) {
			return strings.get(key) ?? null;
		},
		async time() {
			return [String(Math.floor(T0 / 1000)), String((T0 % 1000) * 1000)];
		},
	};
	const reader = () => {
		let stopped = false;
		return {
			async xread(_b, _ms, _s, key, after) {
				await new Promise((resolve) => setTimeout(resolve, 2));
				if (stopped) return null;
				const all = streams.get(key) ?? [];
				const [ms, n] = after.split("-").map(Number);
				const newer = all.filter(([id]) => {
					const [ims, inn] = id.split("-").map(Number);
					return ims > ms || (ims === ms && inn > n);
				});
				return newer.length ? [[key, newer]] : null;
			},
			disconnect: () => (stopped = true),
			on() {},
		};
	};
	return { redis, reader };
}

function rig({ env = { PI_CONSOLE_LISTEN: "127.0.0.1:4790" }, answer = (path, body) => ({ status: 200, json: path === "/api/chat/setup" ? { instructions: "be brief", skills: [], docs: [], tools: [{ name: "dispatch_runs", description: "runs", input: { type: "object" } }] } : { ok: true, value: { runs: 2, asked: body } } }) } = {}) {
	const { redis, reader } = fakeRedis();
	const logs = [];
	const calls = [];
	const tokensPath = join(tempDir("fleet-chat-relay-"), "console-tokens.json");
	const relay = makeFleetChatRelay({ redis, readerFor: reader, env, tokensPath, client: ({ address, token }) => ({ address, token, getJson: async (path) => (calls.push(["GET", path, token]), answer(path)), postJson: async (path, body) => (calls.push(["POST", path, body, token]), answer(path, body)) }), log: (e, f) => logs.push([e, f]), now: () => T0, setTimer: () => ({ unref() {} }), clearTimer: () => {} });
	return { relay, redis, logs, calls, tokensPath };
}

const startTurn = async (redis, turn, { at = T0, conv = "c0000001", text = "which runs park?" } = {}) => {
	redis.strings.set(`${CHAT_TURN_PREFIX}${turn}`, JSON.stringify({ person: "ops", conv, at }));
	await redis.xadd(CHAT_IN_KEY, "MAXLEN", "~", "1000", "*", "t", "turn", "turn", turn, "conv", conv, "person", "ops", "text", text);
};
const outOf = (redis, turn) => (redis.streams.get(`${CHAT_OUT_PREFIX}${turn}`) ?? []).map(([, f]) => [f[1], JSON.parse(f[3])]);

test("the console must be on this host: loopback or a unix socket, else console-not-local (#1191)", () => {
	assert.ok(fleetChatConsoleOf({}).address, "the default is loopback");
	assert.ok(fleetChatConsoleOf({ PI_CONSOLE_LISTEN: "unix:/run/pi-dispatch/console.sock" }).address);
	assert.equal(fleetChatConsoleOf({ PI_CONSOLE_LISTEN: "10.0.0.5:4790" }).refusal, "console-not-local");
	assert.equal(fleetChatConsoleOf({ PI_CONSOLE_LISTEN: "not an address" }).refusal, "console-not-local");
});

test("attach makes the token in this process alone, ready sends the console's setup, a turn goes in, its records go out, a tool call is asked of the console; withdraw takes the token first (#1191)", async () => {
	const r = rig();
	const chat = fakeChat();
	r.relay.attach({ name: "fleet-chat", chat, segment: 4 });
	const kept = parseTokensFile(fs.readFileSync(r.tokensPath, "utf8"), r.tokensPath).carry.kept;
	assert.deepEqual(kept.map((t) => [t.name, t.role]), [[FLEET_CHAT_TOKEN_NAME, "fleet-chat"]]);
	chat.record("ready", {});
	await flush();
	assert.deepEqual(chat.sent[0], { t: "setup", instructions: "be brief", skills: [], docs: [], tools: [{ name: "dispatch_runs", description: "runs", input: { type: "object" } }] });
	assert.match(r.calls[0][2], /^pdc_/, "the console is asked with the fleet chat's own token");
	await startTurn(r.redis, "t0000001");
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(chat.sent.at(-1), { t: "turn", turn: "t0000001", conv: "c0000001", text: "which runs park?" });
	// A second turn waits until the first is done.
	await startTurn(r.redis, "t0000002", { text: "and now?" });
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(chat.sent.filter((s) => s.t === "turn").length, 1, "one at a time");
	chat.record("chunk", { turn: "t0000001", part: { type: "text-delta", id: "1", delta: "Two" } });
	chat.record("call", { turn: "t0000001", call: "call_1", tool: "dispatch_runs", input: { state: "parked" } });
	await flush();
	await flush();
	assert.deepEqual(r.calls.at(-1).slice(0, 3), ["POST", "/api/chat/tool", { turn: "t0000001", call: "call_1", tool: "dispatch_runs", input: { state: "parked" } }]);
	assert.deepEqual(chat.sent.at(-1), { t: "result", call: "call_1", ok: true, value: { runs: 2, asked: { turn: "t0000001", call: "call_1", tool: "dispatch_runs", input: { state: "parked" } } } });
	chat.record("done", { turn: "t0000001", conv: "c0000001", message: { id: "m1", role: "assistant", parts: [] }, usage: { inputTokens: 1 }, saved: true });
	await flush();
	assert.deepEqual(outOf(r.redis, "t0000001").map(([k]) => k), ["chunk", "done"]);
	assert.equal(r.redis.ttls.get(`${CHAT_OUT_PREFIX}t0000001`), CHAT_OUT_TTL_MS);
	assert.deepEqual(chat.sent.at(-1), { t: "turn", turn: "t0000002", conv: "c0000001", text: "and now?" }, "the next turn goes in once the first is done");
	await r.relay.withdraw("fleet-chat");
	assert.deepEqual(parseTokensFile(fs.readFileSync(r.tokensPath, "utf8"), r.tokensPath).carry?.kept ?? [], [], "the token is gone");
	assert.deepEqual(outOf(r.redis, "t0000002"), [["fail", { reason: "stopped" }]], "the turn in flight ends for its person");
	assert.ok(chat.sent.at(-1).closed);
	assert.equal(r.relay.attached("fleet-chat"), null);
});

test("a turn the console did not start, a stale one, a stop, a refused tool call, and a console not on this host each end as words (#1191)", async () => {
	const r = rig({ answer: (path) => (path === "/api/chat/setup" ? { status: 200, json: { instructions: "", skills: [], docs: [], tools: [] } } : { status: 403, json: { error: "an agent previews no resume" } }) });
	const chat = fakeChat();
	r.relay.attach({ name: "fleet-chat", chat });
	// Not started by the console: no chat:turn key.
	await r.redis.xadd(CHAT_IN_KEY, "*", "t", "turn", "turn", "t0000009", "conv", "c0000001", "person", "x", "text", "inject");
	await startTurn(r.redis, "t0000003", { at: T0 - CHAT_TURN_STALE_MS - 1 });
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(chat.sent.filter((s) => s.t === "turn").length, 0);
	assert.ok(r.logs.some(([e, f]) => e === "fleet_chat_turn_unknown" && f.turn === "t0000009"));
	assert.deepEqual(outOf(r.redis, "t0000003"), [["fail", { reason: "stale" }]]);
	await startTurn(r.redis, "t0000004");
	await new Promise((resolve) => setTimeout(resolve, 20));
	await r.redis.xadd(CHAT_IN_KEY, "*", "t", "stop", "turn", "t0000004");
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(chat.sent.at(-1), { t: "stop", turn: "t0000004" });
	chat.record("call", { turn: "t0000004", call: "call_2", tool: "dispatch_resident_resume", input: { name: "labeler" } });
	await flush();
	await flush();
	assert.deepEqual(chat.sent.at(-1), { t: "result", call: "call_2", ok: false, error: "an agent previews no resume" }, "the console's own words, as the model's tool error");
	await r.relay.withdraw("fleet-chat");
	// A console that is not on this host: no token made, every turn answered at once.
	const far = rig({ env: { PI_CONSOLE_LISTEN: "10.0.0.5:4790" } });
	const c2 = fakeChat();
	far.relay.attach({ name: "fleet-chat", chat: c2 });
	assert.equal(fs.existsSync(far.tokensPath), false, "no token is made for a console off this host");
	await startTurn(far.redis, "t0000005");
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(outOf(far.redis, "t0000005"), [["fail", { reason: "console-not-local" }]]);
	await far.relay.withdraw("fleet-chat");
	// A withdraw with nothing attached still takes a token a crashed worker left (the boot sweep's case).
	const crashed = rig();
	crashed.relay.attach({ name: "fleet-chat", chat: fakeChat() });
	const again = makeFleetChatRelay({ redis: crashed.redis, readerFor: () => ({ xread: async () => null, on() {} }), env: {}, tokensPath: crashed.tokensPath, log: () => {} });
	await again.withdraw("fleet-chat");
	assert.deepEqual(parseTokensFile(fs.readFileSync(crashed.tokensPath, "utf8"), crashed.tokensPath).carry?.kept ?? [], []);
	await crashed.relay.withdraw("fleet-chat");
});

const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set";

test("live Valkey: the stream commands the relay sends are ones Valkey takes, and its reader reads the console's entries back (#1191)", { skip }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const redis = makeRedisClient(liveUrl.toString());
	redis.on("error", () => {});
	const turn = `t${Date.now().toString(36)}live`;
	let r = null;
	try {
		r = makeFleetChatRelay({ redis, env: { PI_CONSOLE_LISTEN: "127.0.0.1:4790" }, tokensPath: join(tempDir("fleet-chat-live-"), "console-tokens.json"), client: () => ({ getJson: async () => ({ status: 200, json: { instructions: "", skills: [], docs: [], tools: [] } }), postJson: async () => ({ status: 200, json: { ok: true, value: 1 } }) }), log: () => {} });
		const chat = fakeChat();
		r.attach({ name: "fleet-chat", chat });
		await redis.set(`${CHAT_TURN_PREFIX}${turn}`, JSON.stringify({ person: "ops", conv: "c0000001", at: Date.now() }), "PX", 60_000);
		await redis.xadd(CHAT_IN_KEY, "MAXLEN", "~", "1000", "*", "t", "turn", "turn", turn, "conv", "c0000001", "person", "ops", "text", "hi");
		for (let i = 0; i < 100 && !chat.sent.some((s) => s.t === "turn"); i++) await new Promise((resolve) => setTimeout(resolve, 50));
		assert.deepEqual(chat.sent.find((s) => s.t === "turn"), { t: "turn", turn, conv: "c0000001", text: "hi" });
		chat.record("done", { turn, conv: "c0000001", message: null, usage: null, saved: false });
		await new Promise((resolve) => setTimeout(resolve, 50));
		const out = await redis.xrange(`${CHAT_OUT_PREFIX}${turn}`, "-", "+");
		assert.deepEqual(out.map(([, f]) => f[1]), ["done"]);
		assert.ok((await redis.pttl(`${CHAT_OUT_PREFIX}${turn}`)) > CHAT_OUT_TTL_MS - 5_000);
	} finally {
		await r?.withdraw("fleet-chat");
		await redis.del(`${CHAT_OUT_PREFIX}${turn}`, `${CHAT_TURN_PREFIX}${turn}`, CHAT_IN_KEY);
		await redis.quit();
	}
});
