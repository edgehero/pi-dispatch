import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { GATEWAY_AUTH_MS, gatewayHash, gatewayRandom, makeGatewayStore } from "@edgehero/pi-dispatch/sandbox-gateway-protocol";
import { makeGatewayBroker } from "../../admin/src/console/gateway-broker.mjs";
import { makeSessionStore } from "../../admin/src/console/sessions.mjs";
import { makeRedisClient } from "../../worker/src/connection.mjs";
import { findToken } from "../../worker/src/console-tokens.mjs";
import { runGatewaySession } from "../src/session.mjs";

// The console's real broker and the gateway's real session, joined by nothing but a live store, so each answer below is
// the one its Lua gives. The session's timer is a stub, so every renewal is one this test asks for.
const url = process.env.VALKEY_TEST_URL;
const sha = value => createHash("sha256").update(value).digest("hex");
const WATCHER_TOKEN = `pdc_${"w".repeat(43)}`;
// Waits for a session to end by the wall clock, not by a count of event-loop turns: under a loaded runner a store round
// trip can outlast any fixed number of turns (200 did, in CI). It returns as soon as an ending is there.
async function untilEnded(ends, ms = 5000) {
	const deadline = performance.now() + ms;
	while (!ends.length && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
}

/** A driver launched and authorized through the real broker, connected through the real store, attached as a session. */
async function attachedDriver(t, { now, readTokens = file => ({ file }), readSessions = target => ({ sessions: [target] }) } = {}) {
	const redis = makeRedisClient(url, { disconnectTimeoutMs: 0 }); redis.on("error", () => {});
	const prefix = `gateway-revocation:${gatewayRandom().replaceAll("-", "_")}:`, real = makeGatewayStore({ redis, prefix });
	t.after(async () => { const keys = await redis.keys(`${prefix}*`); if (keys.length) await redis.del(...keys); redis.disconnect(); });
	const target = { host: "host-a", id: "run-a", nonce: "a".repeat(32), containerId: "b".repeat(64), venue: "local" };
	const consoleOrigin = "http://console.localhost", gatewayOrigin = "http://gateway.localhost", token = `pdc_${"x".repeat(43)}`;
	// A second operator, `lee`, can watch the driver: watching takes a sign-in of one's own.
	const file = { version: 1, generation: 0, tokens: [{ name: "ops", role: "operator", sha256: sha(token) }, { name: "lee", role: "operator", sha256: sha(WATCHER_TOKEN) }] };
	const sessions = makeSessionStore(), signedIn = sessions.create({ name: "ops", role: "operator", tokenHash: sha(token), generation: 0 });
	const session = sessions.peek(signedIn.id, file), actor = { name: "ops", role: "operator", session: "a".repeat(12) };
	const broker = makeGatewayBroker({ store: real, sessions, findToken, readTokens: () => readTokens(file), readRegistry: () => ({ config: { consoleOrigin, hosts: { [target.host]: { origin: gatewayOrigin } } }, digest: "r1" }), readSessions: async () => readSessions(target), audit: { append() {} }, schedule: false });
	t.after(() => broker.close());

	const launched = await broker.launch({ session, body: { host: target.host, id: target.id, width: 1440 }, origin: consoleOrigin, actor });
	const handoff = new URLSearchParams(new URL(launched.launchUrl).hash.slice(1)).get("handoff"), browserHash = gatewayHash(gatewayRandom()), receipt = gatewayRandom();
	assert.equal((await real.bindIntent({ intentId: launched.intentId, handoff, browserHash, receiptHash: gatewayHash(receipt), gatewayOrigin, host: target.host })).ok, true);
	assert.equal((await broker.authorize({ session, origin: consoleOrigin, actor, body: { intentId: launched.intentId, tabProof: launched.tabProof, receipt, token, width: 1440 } })).ok, true);
	const connectionId = gatewayRandom(), redeemed = await real.redeem({ intentId: launched.intentId, browserHash, connectionId });
	const started = await real.startDriver({ intentId: launched.intentId, connectionId, browserHash, cols: 80, rows: 24 });
	assert.equal(redeemed.ok && started.ok, true);

	const ends = [], store = { ...real }, ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, close() { this.readyState = 3; }, terminate() { this.readyState = 3; } });
	const driver = runGatewaySession({ ws, channel: { stream: new EventEmitter(), detach() {} }, store, intent: redeemed.intent, connectionId, browserHash, room: started.room, authRemainingMs: started.authRemainingMs, idleMinutes: 0, runtime: { inspect: async () => ({ ok: true }) }, audit: async () => {}, ...(now ? { now } : {}), setTimer: () => ({}), clearTimer: () => {}, onEnd: result => ends.push(result.reason) });
	const acknowledge = async () => {
		ws.emit("message", Buffer.from(JSON.stringify({ type: "sharing-seen", revision: started.room.rosterRevision })), false);
		await untilEnded(ends);
	};
	return { redis, prefix, real, store, broker, file, sessions, target, consoleOrigin, gatewayOrigin, launched, connectionId, browserHash, started, driver, ends, acknowledge, now };
}

/** `lee` watching that driver, launched and authorized through the real broker, admitted as the gateway admits a watch. */
async function attachedWatcher(w) {
	const signedIn = w.sessions.create({ name: "lee", role: "operator", tokenHash: sha(WATCHER_TOKEN), generation: 0 });
	const session = w.sessions.peek(signedIn.id, w.file), actor = { name: "lee", role: "operator", session: "b".repeat(12) };
	const driver = { intentId: w.launched.intentId, connectionId: w.connectionId, browserHash: w.browserHash };
	assert.equal((await w.real.setWatching({ ...driver, enabled: true })).ok, true, "the driver lets operators watch");
	const launched = await w.broker.launch({ session, body: { host: w.target.host, id: w.target.id, width: 1440, kind: "watch" }, origin: w.consoleOrigin, actor });
	assert.equal(launched.ok, true, "the watch launches");
	const handoff = new URLSearchParams(new URL(launched.launchUrl).hash.slice(1)).get("handoff"), browserHash = gatewayHash(gatewayRandom()), receipt = gatewayRandom();
	assert.equal((await w.real.bindIntent({ intentId: launched.intentId, handoff, browserHash, receiptHash: gatewayHash(receipt), gatewayOrigin: w.gatewayOrigin, host: w.target.host })).ok, true);
	assert.equal((await w.broker.authorize({ session, origin: w.consoleOrigin, actor, body: { intentId: launched.intentId, tabProof: launched.tabProof, receipt, token: WATCHER_TOKEN, width: 1440 } })).ok, true);
	const connectionId = gatewayRandom(), redeemed = await w.real.redeem({ intentId: launched.intentId, browserHash, connectionId });
	assert.equal(redeemed.ok, true);
	// The driver's page renders the roster that names the watcher, and only then does the watch start.
	assert.equal((await w.real.acknowledgeRoster({ ...driver, revision: (await w.real.readRoom(w.target)).rosterRevision })).ok, true);
	const ready = await w.real.readyWatch({ intentId: launched.intentId, connectionId, browserHash });
	assert.equal(ready.ok, true, "the watch is admitted");
	const ends = [], ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, close() { this.readyState = 3; }, terminate() { this.readyState = 3; } });
	const watching = runGatewaySession({ ws, channel: { stream: new EventEmitter(), detach() {} }, store: { ...w.real }, intent: redeemed.intent, connectionId, browserHash, room: ready.room, authRemainingMs: ready.authRemainingMs, idleMinutes: 0, runtime: { inspect: async () => ({ ok: true }) }, audit: async () => {}, ...(w.now ? { now: w.now } : {}), setTimer: () => ({}), clearTimer: () => {}, onEnd: result => ends.push(result.reason) });
	return { launched, connectionId, browserHash, watch: watching, ends };
}

test("a driver the console revokes ends as a session end through the real store, even when its roster acknowledgement gets there before its renewal (issues #1039, #1048)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	const w = await attachedDriver(t);
	await w.broker.tick(); await w.driver.tick();
	assert.deepEqual(w.ends, [], "renewed through the real broker and store, the driver stays");

	w.file.tokens.splice(0, 1); await w.broker.tick();
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "revoked", "the console revoked it");
	// The page acknowledges the roster it was just sent, and that control reaches the store before the next renewal.
	await w.acknowledge();
	assert.deepEqual(w.ends, ["session-ended"], "Operator session ended, not an authority nobody could confirm");
	assert.equal((await w.real.renewAttachment({ intentId: w.launched.intentId, connectionId: w.connectionId, browserHash: w.browserHash })).refused, "authorization-expired", "the word a renewal would have got too");
});

test("a driver whose lease ran out with nobody revoking it ends as unconfirmed, though the store refuses it with the revocation's word (issues #1039, #1048)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	let at = 0;
	const w = await attachedDriver(t, { now: () => at });
	// The console renewed nothing, so the owner key expired: what a lapse leaves, with the intent still connected.
	await w.redis.del(`${w.prefix}auth:${w.launched.intentId}`);
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "connected", "nobody revoked it");
	// The acknowledgement leaves inside the session's lease, and its refusal is read after the deadline, before the timer runs.
	w.store.acknowledgeRoster = async input => { const answer = await w.real.acknowledgeRoster(input); at = w.started.authRemainingMs; return answer; };
	at = 10; await w.acknowledge();
	assert.deepEqual(w.ends, ["authorization-unavailable"], "Authorization could not be checked, never Operator session ended");
	assert.equal((await w.real.renewAttachment({ intentId: w.launched.intentId, connectionId: w.connectionId, browserHash: w.browserHash })).refused, "authorization-expired", "the store's word is the same as for a revocation");
});

test("a tokens file the console cannot read ends the terminal as unconfirmed once its lease runs out, never as a session end (issue #1122)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	let at = 0, unreadable = false;
	const w = await attachedDriver(t, { now: () => at, readTokens: file => unreadable ? { refusal: "the console tokens file could not be read" } : { file } });
	await w.broker.tick(); await w.driver.tick();
	assert.deepEqual(w.ends, [], "renewed through the real broker and store, the driver stays");
	const auth = `${w.prefix}auth:${w.launched.intentId}`, leased = await w.redis.pexpiretime(auth);

	// Half written, say: the console revokes nothing and renews nothing, so the lease it last renewed keeps running down.
	unreadable = true; await w.broker.tick(); await w.broker.tick();
	at = 10; await w.driver.tick();
	assert.deepEqual(w.ends, [], "inside the lease the terminal stays");
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "connected", "nobody revoked it");
	assert.equal(await w.redis.pexpiretime(auth), leased, "and nobody renewed it");

	// Still unreadable when that lease ends (the owner key gone, as a lapse leaves it): the store refuses the next renewal
	// with the revocation's word, and the answer is read at the session's deadline, which is never later than that
	// renewal's start plus the lease, before its timer runs.
	await w.redis.del(auth); await w.broker.tick();
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "connected", "still nobody revoked it");
	w.store.renewAttachment = async input => { const answer = await w.real.renewAttachment(input); at = 20 + GATEWAY_AUTH_MS; return answer; };
	at = 20; await w.driver.tick();
	await untilEnded(w.ends);
	assert.deepEqual(w.ends, ["authorization-unavailable"], "Authorization could not be checked, never Operator session ended");
});

test("a shell registration read that keeps failing ends the terminal as unconfirmed once its lease runs out, never as a session end (issue #1128)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	// A read that times out, one that answers unreachable, and a list cut at its cap without the shell, in turn: none of
	// them says the shell went.
	const unanswered = [() => { throw new Error("Command timed out"); }, () => ({ sessions: [], unreachable: true }), () => ({ sessions: [], more: 1, unreadable: 0 })];
	let at = 0, failing = 0;
	const w = await attachedDriver(t, { now: () => at, readSessions: target => failing ? unanswered[failing++ % unanswered.length]() : { sessions: [target], more: 0, unreadable: 0 } });
	await w.broker.tick(); await w.driver.tick();
	assert.deepEqual(w.ends, [], "renewed through the real broker and store, the driver stays");
	const auth = `${w.prefix}auth:${w.launched.intentId}`, leased = await w.redis.pexpiretime(auth);

	failing = 1; for (let n = 0; n < unanswered.length; n++) await w.broker.tick();
	at = 10; await w.driver.tick();
	assert.deepEqual(w.ends, [], "inside the lease the terminal stays");
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "connected", "nobody revoked it");
	assert.equal(await w.redis.pexpiretime(auth), leased, "and nobody renewed it");

	// Still failing when that lease ends (the owner key gone, as a lapse leaves it): the next renewal is refused with the
	// revocation's word, read at the session's deadline.
	await w.redis.del(auth); await w.broker.tick();
	assert.equal((await w.real.readIntent(w.launched.intentId)).state, "connected", "still nobody revoked it");
	w.store.renewAttachment = async input => { const answer = await w.real.renewAttachment(input); at = 20 + GATEWAY_AUTH_MS; return answer; };
	at = 20; await w.driver.tick();
	await untilEnded(w.ends);
	assert.deepEqual(w.ends, ["authorization-unavailable"], "Authorization could not be checked, never Operator session ended");
});

// A shell whose registration is gone, or names another container, is not the operator's loss (issue #1129). The broker
// revokes its terminals with the shell's own reason, the store answers that word to the gateway, and the page reads
// "Shell no longer registered": the shell may still be running.
const goneOrReplaced = [["gone", () => ({ sessions: [], more: 0, unreadable: 0 })], ["replaced by another container", target => ({ sessions: [{ ...target, containerId: "c".repeat(64) }], more: 0, unreadable: 0 })]];
test("a driver whose shell is gone or replaced ends as no longer registered through the real store before its deadline, and as the lapse at or after it (issue #1129)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	for (const [what, lost] of goneOrReplaced) {
		for (const [readAt, ending] of [[10, "shell-unregistered"], [GATEWAY_AUTH_MS, "authorization-unavailable"]]) {
			let at = 0, shells = target => ({ sessions: [target], more: 0, unreadable: 0 });
			const w = await attachedDriver(t, { now: () => at, readSessions: target => shells(target) });
			await w.broker.tick(); await w.driver.tick();
			assert.deepEqual(w.ends, [], `${what}: renewed, the driver stays`);
			shells = lost; await w.broker.tick();
			const stored = await w.real.readIntent(w.launched.intentId);
			assert.deepEqual([stored.state, stored.reason], ["revoked", "shell-unregistered"], `${what}: the console revoked it for its shell`);
			w.store.renewAttachment = async input => { const answer = await w.real.renewAttachment(input); at = readAt; return answer; };
			at = 1; await w.driver.tick();
			await untilEnded(w.ends);
			assert.deepEqual(w.ends, [ending], `${what}, read at ${readAt}`);
		}
	}
});

test("a watcher of a gone shell reads that the shell is no longer registered, while a watcher removed or turned off reads the driver's word as before (issue #1129)", { skip: !url && "needs VALKEY_TEST_URL" }, async t => {
	for (const [what, change, watcherEnding] of [
		["the shell gone", async (w, shells) => { shells.now = goneOrReplaced[0][1]; await w.broker.tick(); }, "shell-unregistered"],
		["the driver's Remove", async w => { await w.real.removeWatcher({ intentId: w.launched.intentId, connectionId: w.connectionId, browserHash: w.browserHash, watcherKey: gatewayHash(w.watcher.launched.intentId) }); }, "watch-removed"],
		["watching turned off", async w => { await w.real.setWatching({ intentId: w.launched.intentId, connectionId: w.connectionId, browserHash: w.browserHash, enabled: false }); }, "watch-disabled"],
	]) {
		const shells = { now: target => ({ sessions: [target], more: 0, unreadable: 0 }) };
		const w = await attachedDriver(t, { readSessions: target => shells.now(target) });
		w.watcher = await attachedWatcher(w);
		await w.broker.tick(); await w.watcher.watch.tick();
		assert.deepEqual(w.watcher.ends, [], `${what}: renewed, the watch stays`);
		await change(w, shells);
		await w.watcher.watch.tick();
		await untilEnded(w.watcher.ends);
		assert.deepEqual(w.watcher.ends, [watcherEnding], what);
	}
});
