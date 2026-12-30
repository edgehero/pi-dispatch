/** Issue #1756: the hourly look at how long a machine's logins stay signed in, and the one message for each end. */
import test from "node:test";
import assert from "node:assert/strict";
import { makeNeedsPerson } from "../src/needs-person.mjs";
import { needsPersonOf } from "../src/needs-person-events.mjs";
import { signInEndOf } from "../src/sign-in-ends.mjs";
import { SIGN_IN_LOOK_MS, SIGN_IN_RENEW_MS, makeSignInWatch, signInToldAt } from "../src/sign-in-watch.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const at = (day, hour, minute = 0) => new Date(2027, 0, day, hour, minute).getTime();

test("the message goes in the first morning of the warning, and by day at once where that morning would be late", () => {
	const claude = (signedIn) => signInToldAt("anthropic", signInEndOf("anthropic", { at: signedIn }));
	assert.equal(claude(at(1, 15)), at(26, 8), "warned from the 25th at 15:00");
	assert.equal(claude(at(1, 3)), at(25, 8));
	assert.equal(claude(at(1, 8)), at(25, 8));
	const google = (signedIn) => signInToldAt("google-ai-ultra", signInEndOf("google-ai-ultra", { at: signedIn }));
	assert.equal(google(at(1, 23)), at(8, 8), "9 hours later, 15 before its end");
	assert.equal(google(at(1, 8, 30)), at(7, 8, 30), "the next morning is half an hour before its end");
	for (let hour = 0; hour < 24; hour += 1) assert.ok(signInEndOf("google-ai-ultra", { at: at(1, hour) }).from - google(at(1, hour)) >= 12 * HOUR, `${hour}`);
	assert.equal(signInToldAt("anthropic", signInEndOf("anthropic", {})), null, "no day, no message");
});

/** A Valkey that keeps `SET NX`, so the claim is the real one. */
function world() {
	const claims = new Set(), fired = [], logged = [], clock = { at: at(1, 9) };
	const row = { id: "claude-max", provider: "anthropic", state: "connected", signIn: "id-1", outSince: null, ends: signInEndOf("anthropic", { at: clock.at }) };
	const auth = { renewed: [], more: [], async renewIdle() { return this.renewed; }, async signIns() { return [row, ...this.more]; } };
	const redis = { async set(key) { if (claims.has(key)) return null; claims.add(key); return "OK"; } };
	const needs = makeNeedsPerson({ redis, fire: (said) => fired.push(said), host: "mini1", now: () => clock.at });
	const make = () => makeSignInWatch({ auth, tell: needs.tell, now: () => clock.at, log: (event, fields) => logged.push({ event, ...fields }) });
	const settle = () => new Promise((resolve) => setImmediate(resolve));
	return { row, auth, fired, logged, clock, claims, make, async hours(n, watch = make()) { for (let i = 0; i < n; i += 1) { await watch.look(); await settle(); clock.at += HOUR; } } };
}

test("one message for each end, across looks, restarts and a day that moved a little; and one again after the next sign-in", async () => {
	const w = world();
	await w.hours(23 * 24);
	assert.equal(w.fired.length, 0, "not before");
	await w.hours(24 * 5);
	w.row.ends = { ...w.row.ends, basis: "said", to: w.row.ends.to + 7_000 };
	await w.hours(5);
	assert.deepEqual(w.fired, [{ jobId: "claude-max", event: "sign-in", cue: "ends", priority: null, project: null, goals: null, address: "/settings/connections/subscriptions/sign-in?host=mini1&connection=claude-max" }]);
	assert.equal([...w.claims].join().includes("id-1"), false, "the sign-in's id is in no key");
	w.row.signIn = "id-2";
	w.row.ends = signInEndOf("anthropic", { at: w.clock.at });
	await w.hours(30 * 24);
	assert.equal(w.fired.length, 2);
});

test("a sign-in shorter than its warning is told of when it ended alone, and its machine asks in the minute after, once, and then by the hour", async () => {
	const w = world(), end = at(1, 10, 15);
	Object.assign(w.row, { provider: "google-ai-ultra", ends: signInEndOf("google-ai-ultra", { at: at(1, 9), endsAt: end }) });
	assert.deepEqual(w.row.ends, { basis: "said", from: end, to: end, short: true });
	const asked = [], minute = 60_000;
	w.auth.renewIdle = async () => { asked.push(new Date(w.clock.at).toTimeString().slice(0, 5)); if (asked.length === 4) Object.assign(w.row, { state: "reauth-required", outSince: w.clock.at, ends: null }); return []; };
	const watch = w.make();
	for (let i = 0; i < 180; i += 1) { await watch.look(); w.clock.at += minute; }
	assert.deepEqual(asked, ["09:00", "10:00", "10:15", "11:15"], "at its end, and an hour after an answer that settled nothing");
	assert.deepEqual(w.fired.map(({ cue }) => cue), ["ended"]);
	assert.deepEqual([at(2, 9), at(2, 20), at(2, 21)].map((endsAt) => signInEndOf("google-ai-ultra", { at: at(1, 9), endsAt }).short), [true, true, undefined], "a day and a little is short too, a day and a half is not");
	assert.equal(signInEndOf("openai", { at: at(1, 9), renewedAt: at(1, 9), endsAt: at(1, 10) }).short, undefined, "one that renews itself is never");
});

test("a named end that passes while its token still works is asked once that is over", async () => {
	const w = world(), end = at(1, 10, 15), asked = [];
	Object.assign(w.row, { provider: "google-ai-ultra", ends: signInEndOf("google-ai-ultra", { at: at(1, 9), endsAt: end }), tokenWorks: true });
	w.auth.renewIdle = async () => { asked.push(new Date(w.clock.at).toTimeString().slice(0, 5)); return []; };
	const watch = w.make();
	for (let i = 0; i < 119; i += 1) { w.row.tokenWorks = w.clock.at < at(1, 10, 40); await watch.look(); w.clock.at += 60_000; }
	assert.deepEqual(asked, ["09:00", "10:00", "10:40"]);
});

test("that a person heard of an end is kept for longer than it takes them to come back to it", async () => {
	const kept = [], needs = makeNeedsPerson({ redis: { set: async (_key, _value, _px, ms) => { kept.push(ms); return "OK"; } }, fire: () => {} });
	needs.tell({ event: "sign-in", cue: "ended", jobId: "claude-max", id: "a" });
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(kept.length === 1 && kept[0] >= 365 * 24 * HOUR, String(kept));
});

test("a login that lasts by its renewals has an end after each: a warning that came to nothing takes none of the next one's message", async () => {
	const w = world();
	const since = (at) => Object.assign(w.row, { provider: "openai", renewedAt: at, ends: signInEndOf("openai", { renewedAt: at }) });
	since(w.clock.at);
	await w.hours(28 * 24);
	assert.equal(w.fired.length, 1, "a machine without a network for four weeks");
	since(w.clock.at);
	await w.hours(10 * 24);
	Object.assign(w.row, { state: "reauth-required", outSince: w.clock.at, ends: null });
	await w.hours(3);
	assert.deepEqual(w.fired.map((f) => f.cue), ["ends", "ended"], "the same sign-in, and the end that did come is told");
});

test("two that end on one morning are one message, and each is told of", async () => {
	const w = world();
	w.auth.more.push({ ...w.row, id: "claude-two", signIn: "id-9" }, { ...w.row, id: "claude-late", signIn: "id-8", ends: signInEndOf("anthropic", { at: w.clock.at + 2 * DAY }) });
	await w.hours(24 * 25);
	assert.deepEqual(w.fired.map((f) => f.jobId), ["claude-max"], "one push for the two");
	await w.hours(24 * 5);
	assert.deepEqual(w.fired.map((f) => f.jobId), ["claude-max", "claude-late"]);
	assert.equal(w.claims.size, 3);
	// The other one alone, after the first was signed in to: it was told of.
	w.auth.more.shift(); Object.assign(w.row, { id: "claude-two", signIn: "id-9" });
	await w.hours(3);
	assert.equal(w.fired.length, 2);
});

test("nothing is said of a login a person signed out, of a renewal under way, or of a day that is not known", async () => {
	for (const change of [{ state: "disconnected", ends: null, outSince: at(1, 9) }, { state: "refresh-uncertain", ends: null }, { ends: signInEndOf("anthropic", {}) }]) {
		const w = world();
		Object.assign(w.row, change);
		await w.hours(24 * 31);
		assert.deepEqual([w.fired, w.logged], [[], []], JSON.stringify(change));
	}
});

test("with no script the logins are renewed all the same; a fault in one half leaves the other, and is one line", async () => {
	const w = world();
	w.auth.renewed = [{ id: "gpt", ok: true }, { id: "gpt-2", ok: false, reason: "auth-network-unavailable" }];
	const quiet = makeSignInWatch({ auth: w.auth, now: () => w.clock.at, log: (event, fields) => w.logged.push({ event, ...fields }) });
	await quiet.look();
	assert.deepEqual(w.logged, [{ event: "sign_in_renewed", connection: "gpt" }, { event: "sign_in_renewal_failed", connection: "gpt-2", reason: "auth-network-unavailable" }]);
	w.auth.renewIdle = async () => { throw new Error("a secret in its words"); };
	w.clock.at += 26 * DAY;
	w.logged.length = 0;
	await w.hours(1);
	assert.deepEqual(w.logged, [{ event: "sign_in_watch_unavailable", what: "renew", code: "error" }]);
	assert.equal(w.fired.length, 1);
});

test("it looks at once and then every minute, never twice at a time, and its end waits for a renewal under way", async () => {
	let done, tick, asked = 0, cleared = false;
	const auth = { async renewIdle() { asked += 1; await new Promise((resolve) => { done = resolve; }); return []; }, async signIns() { return []; } };
	const watch = makeSignInWatch({ auth, setIntervalFn: (fn, ms) => { tick = fn; assert.equal(ms, SIGN_IN_LOOK_MS); return {}; }, clearIntervalFn: () => { cleared = true; } }).start();
	tick();
	assert.equal(asked, 1);
	let closed = false;
	const closing = watch.close().then(() => { closed = true; });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual([closed, cleared], [false, true]);
	done();
	await closing;
});

test("one that ended is said at once, and not to who heard that it would", async () => {
	const w = world();
	Object.assign(w.row, { state: "reauth-required", ends: null, outSince: at(1, 22) });
	await w.hours(48);
	assert.deepEqual(w.fired.map((said) => said.cue), ["ended"]);
	const warned = world();
	await warned.hours(26 * 24);
	Object.assign(warned.row, { state: "reauth-required", ends: null, outSince: warned.clock.at });
	await warned.hours(48);
	assert.deepEqual(warned.fired.map((said) => said.cue), ["ends"]);
});

test("without Valkey one end is still one message from this machine", async () => {
	const w = world(), fired = [];
	const needs = makeNeedsPerson({ redis: { async set() { throw new Error("down"); } }, fire: (said) => fired.push(said), now: () => w.clock.at });
	Object.assign(w.row, { state: "reauth-required", ends: null, outSince: at(1, 9) });
	await w.hours(30, makeSignInWatch({ auth: w.auth, tell: needs.tell, now: () => w.clock.at }));
	assert.equal(fired.length, 1);
});

test("a look each minute renews once an hour", async () => {
	const w = world();
	let asked = 0;
	w.auth.renewIdle = async () => { asked += 1; return []; };
	const watch = w.make();
	for (let minute = 0; minute < 120; minute += 1) { await watch.look(); w.clock.at += SIGN_IN_LOOK_MS; }
	assert.equal(asked, 2 * HOUR / SIGN_IN_RENEW_MS);
});

test("the event is one of the closed ones, and carries no word of anybody's", () => {
	assert.deepEqual(needsPersonOf({ event: "sign-in", cue: "ends" }), { event: "sign-in", cue: "ends", priority: null });
	assert.equal(needsPersonOf({ event: "sign-in", cue: "Claude of a person" }), null);
});
