import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAuthConnections } from "../src/auth-policy.mjs";
import { loginStands, makeNextLogins, mayTakeNext, modelsAsked } from "../src/login-next.mjs";
import { recordedLogins } from "../src/run-history.mjs";
import { normalizeSubscriptionQuotaError } from "../src/subscription-quota.mjs";
import { publishSubscriptionStatus, readSubscriptionStatus, subscriptionStatusKey } from "../src/subscription-status.mjs";
import { at, boom, done, entry, host, inProject, signedOut, waits } from "./helpers/login-host.mjs";
import { CHATGPT, CLAUDE, DEFAULTS, HOUR, NOW, ROWS, refOf } from "./helpers/login-world.mjs";

// Issue #1605, REQ-WORK-LOGINS: a job whose own login is at its limit goes on with the next one of a person's list. The worker's own
// processor, stores and rules; the provider, its usage answers and the container are fakes.

const C = { id: "chatgpt-c", ...CHATGPT };
const LIST = { logins: ["chatgpt-a", "chatgpt-b", "chatgpt-c"], acceptsNextLoginTerms: true };
const CLAUDES = { logins: ["claude-a", "claude-b"], acceptsNextLoginTerms: true };
/** A host whose file has the lists `next`, null for none. */
async function listed(next = { openai: LIST, anthropic: CLAUDES }, options = {}) {
	const w = await host({ rows: [...ROWS, C], ...options });
	Object.assign(w.policy, { version: 2 }, next === null ? {} : { next });
	/** The provider said this login's limit is reached, until `hours` from now. */
	w.full = async (id, hours = 5) => w.quota.record(await w.identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + hours * HOUR }, { observedAt: w.clock.at }));
	return w;
}
const held = async (out, w) => { waits(out); assert.equal(await w.pinned(), null, "nothing was decided"); };

test("a list is a person's word on the plans' terms: refused whole without it, and off when there is none", () => {
	const file = (next, version = 2) => JSON.stringify({ version, connections: [...ROWS, C], bindings: DEFAULTS, ...(next === undefined ? {} : { next }) });
	assert.equal(Object.hasOwn(parseAuthConnections(file()), "next"), false);
	assert.deepEqual(parseAuthConnections(file({ openai: LIST })).next, { openai: LIST });
	for (const terms of [undefined, false, "true", 1]) assert.throws(() => parseAuthConnections(file({ openai: { logins: LIST.logins, acceptsNextLoginTerms: terms } })), { code: "auth-policy-next-terms" }, String(terms));
	for (const [what, next] of [
		["one login", { openai: { ...LIST, logins: ["chatgpt-a"] } }], ["one twice", { openai: { ...LIST, logins: ["chatgpt-a", "chatgpt-a"] } }],
		["one the file does not hold", { openai: { ...LIST, logins: ["chatgpt-a", "gone"] } }], ["another provider's", { openai: { ...LIST, logins: ["chatgpt-a", "claude-a"] } }],
		["a provider with no logins", { mistral: LIST }], ["a field nobody knows", { openai: { ...LIST, always: true } }], ["not a list", { openai: LIST.logins }], ["null", null],
	]) assert.throws(() => parseAuthConnections(file(next)), { code: "auth-policy-invalid" }, what);
	assert.throws(() => parseAuthConnections(file({ openai: LIST }, 1)), { code: "auth-policy-invalid" }, "a worker before it refuses the file, and so does version 1 here");
});

test("a full login's job goes on with the first of the list that has room, and says so", async () => {
	for (const [full, want] of [[[], "chatgpt-a"], [["chatgpt-a"], "chatgpt-b"], [["chatgpt-a", "chatgpt-b"], "chatgpt-c"]]) {
		const w = await listed();
		for (const id of full) await w.full(id);
		const out = await w.pickup("openai");
		assert.deepEqual(out.logins, [[want]], JSON.stringify([out.end, out.logs]));
		const why = full.length === 0 ? "default" : "next";
		assert.deepEqual(recordedLogins(out.records.at(-1).result.logins).map(({ how: _how, ...row }) => row), [{ provider: "openai", id: want, why }]);
		assert.deepEqual([(await w.pinned()).logins.openai, (await w.pinned()).why.openai], [want, why]);
	}
	// A login somebody chose is on the list like any other, and what a child inherits stays the choice.
	const w = await listed(undefined, { projects: [inProject({ openai: "chatgpt-b" })] });
	await w.full("chatgpt-b");
	assert.deepEqual((await w.pickup("openai")).logins, [["chatgpt-a"]]);
	assert.deepEqual((await w.pinned()).chosen, { openai: "chatgpt-b" });
});

test("nothing moves without a list, or for a login that is not on it", async () => {
	for (const next of [null, { anthropic: CLAUDES }, { openai: { ...LIST, logins: ["chatgpt-b", "chatgpt-c"] } }]) {
		const w = await listed(next);
		await w.full("chatgpt-a");
		await held(await w.pickup("openai"), w);
	}
});

test("only a plan's own limit is full: not what is kept back, not a sign-in, not a reading nobody could make", async () => {
	const reserve = await listed(undefined, { reserve: 80 });
	reserve.used["claude-a"] = 85;
	await reserve.runtime.usage("claude-a");
	const kept = await reserve.pickup("anthropic");
	await held(kept, reserve);
	const out = await listed();
	await out.auth.logout("chatgpt-a");
	signedOut(await out.pickup("openai"), "chatgpt-a");
	assert.equal(await out.pinned(), null, "signed out is not full: it opens no next login");
	const unread = await listed();
	unread.auth.usage = async () => ({ kind: "unavailable", reason: "auth-usage-unsupported" });
	const blind = await unread.pickup("anthropic");
	assert.deepEqual(blind.logins, [], JSON.stringify(blind.end));
	assert.equal(await unread.pinned(), null);
});

test("each login of the list is judged for itself, its reserve too, and one nobody can judge is passed over", async () => {
	const room = async (prepare, want, options) => {
		const w = await listed({ anthropic: { ...CLAUDES, logins: ["claude-a", "claude-b", "claude-c"] } }, { rows: [...ROWS, { id: "claude-c", ...CLAUDE, root: "/opt/claude-c", digest: "c".repeat(64) }], ...options });
		w.used["claude-a"] = 100;
		await w.runtime.usage("claude-a");
		await prepare(w);
		const out = await w.pickup("anthropic");
		assert.deepEqual(out.logins, want === null ? [] : [[want]], JSON.stringify([out.end, out.logs]));
	};
	await room(async () => {}, "claude-b");
	await room(async (w) => { w.used["claude-b"] = 100; }, "claude-c", {});
	await room(async (w) => { w.used["claude-b"] = 85; }, "claude-c", { reserve: 80 });
	await room(async (w) => w.auth.logout("claude-b"), "claude-c");
	await room(async (w) => { w.used["claude-b"] = 85; w.used["claude-c"] = 85; }, null, { reserve: 80 });
	// One that would only be tried again after a limit with no end has no room: that is a job of its own.
	const w = await listed({ openai: LIST });
	await w.full("chatgpt-a");
	await w.blocked("chatgpt-b");
	assert.deepEqual((await w.pickup("openai")).logins, [["chatgpt-c"]]);
	assert.equal(await w.trialOf("chatgpt-b"), null, "and its retest is nobody's yet");
});

test("where none has room the job waits for the first that comes free, and names it", async () => {
	const w = await listed();
	await w.full("chatgpt-a", 5);
	await w.full("chatgpt-b", 2);
	await w.full("chatgpt-c", 9);
	const out = await w.pickup("openai");
	await held(out, w);
	assert.deepEqual([out.moved.at(-1), out.deferred.connection, Number(out.deferred.resetAt)], [NOW + 2 * HOUR, "chatgpt-b", NOW + 2 * HOUR]);
	w.clock.at += 2 * HOUR + 1;
	assert.deepEqual((await w.pickup("openai")).logins, [["chatgpt-b"]]);
});

test("a run that began never moves: a later attempt, a recovery, an answer, a pull request's conversation", async () => {
	const w = await listed();
	const out = await w.pickup("openai", { container: async (_args, start) => { if (start > 1) return done(); await w.full("chatgpt-a"); return boom(); } });
	assert.deepEqual(out.logins, [["chatgpt-a"]], "attempt 2 waits for its own login");
	assert.equal(out.end.name, "DelayedError");
	// Nor back: what the list decided is held to as any other login.
	const back = await listed();
	await back.full("chatgpt-a");
	const twice = await back.pickup("openai", { container: async (_args, start) => { if (start > 1) return done(); back.clock.at += 6 * HOUR; back.policy.next = undefined; return boom(); } });
	assert.deepEqual(twice.logins, [["chatgpt-b"], ["chatgpt-b"]]);
	for (const [what, data, options] of [
		["a recovery of a run of an earlier release", { recoveryOf: "before" }, {}],
		["a pull request that may go on with a conversation", { resume: true, target: { type: "pull_request", number: 4 } }, {}],
	]) {
		const one = await listed(undefined, options);
		await one.full("chatgpt-a");
		const got = await one.pickup("openai", { data });
		assert.deepEqual([got.logins, await one.pinned()], [[], null], `${what}: ${JSON.stringify(got.end)}`);
	}
	const later = await listed();
	await later.full("chatgpt-a");
	const fresh = { pinned: false };
	assert.deepEqual([[{ data: {} }, fresh], [{ data: {} }, { pinned: true }], [{ data: {}, stalledCounter: 1 }, fresh], [{ data: { resume: true, target: { type: "issue" } } }, fresh]].map(([job, source]) => mayTakeNext(job, source)), [true, false, false, true]);
	const second = await later.pickup("openai", { attemptsMade: 1 });
	assert.deepEqual([second.logins, second.end.name], [[], "DelayedError"], "an attempt before it may have run");
});

test("a limit first read at the start is met by the list at once, not after its end", async () => {
	// It had room when the job was picked up, and the reading its start asks for says it has none.
	const between = (w) => ({ deps: { imagePreflight: async () => { w.clock.at += HOUR; w.used["claude-a"] = 100; return { ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap"] }; } } });
	const w = await listed();
	const first = await w.pickup("anthropic", between(w));
	await held(first, w);
	assert.equal(first.moved.at(-1), w.clock.at + 1_000);
	assert.deepEqual((await w.pickup("anthropic")).logins, [["claude-b"]]);
	// Without a list it waits for the end of the limit, as it did.
	const none = await listed(null);
	assert.equal((await none.pickup("anthropic", between(none))).moved.at(-1), NOW + 5 * HOUR);
});

test("a role moves by the models it may take, and an auxiliary model's plan counts too", () => {
	const modelRoles = { default: { worker: { candidates: ["openai/a", "anthropic/b"] }, fast: "openai/c" }, shop: { worker: { model: "openai/d", fallbackModels: ["openai/e"] } } };
	const asked = (job, project = null) => { const { mains, aux } = modelsAsked(job, { modelRoles, project }); return [Object.fromEntries(mains), Object.fromEntries(aux)]; };
	assert.deepEqual(asked({ provider: "openai", model: "role:worker" }), [{ openai: ["openai/a"], anthropic: ["anthropic/b"] }, {}]);
	assert.deepEqual(asked({ provider: "openai", model: "role:worker", auxiliaryModels: ["anthropic/x"] }, "shop"), [{ openai: ["openai/d", "openai/e"] }, { anthropic: ["anthropic/x"] }]);
	assert.deepEqual(asked({ provider: "openai", model: "role:gone" }), [{}, {}]);
	assert.deepEqual(asked({ provider: "openai", model: "a", fallbackModels: ["openai/b"] }), [{ openai: ["openai/a", "openai/b"] }, {}]);
});

test("one model of a job with room keeps it on its login, and every auxiliary one must have room on the next", async () => {
	const full = (until) => ({ ok: false, wait: "subscription-quota", status: { state: "exhausted", until } });
	const room = { ok: true, managed: [{ needsUsage: false }] };
	const stands = (answers, mains, aux = []) => loginStands({ auxiliaryModels: aux }, "openai", "x", { mains: new Map([["openai", mains]]), aux: new Map([["openai", aux]]), check: async (job) => { assert.deepEqual([job.logins, job.models], [{ openai: "x" }, [`openai/${job.model}`]]); return answers[job.model]; } });
	const [a, b] = ["openai/a", "openai/b"];
	assert.equal((await stands({ a: full(5), b: room }, [a, b])).state, "room");
	assert.deepEqual(await stands({ a: full(5), b: full(3) }, [a, b]), { state: "full", waits: true, until: 3 }, "one of them is enough");
	assert.deepEqual(await stands({ a: room, b: full(7) }, [a], [b]), { state: "full", waits: true, until: 7 });
	assert.deepEqual(await stands({ a: full(5), b: full(7) }, [a], [b]), { state: "full", waits: true, until: 7 }, "it has both");
	assert.deepEqual(await stands({ a: full(5), b: full(null) }, [a], [b]), { state: "full", waits: true, until: null });
	assert.equal((await stands({ a: room, b: { ok: false, reason: "auth-reauth-required" } }, [a], [b])).state, "unknown");
	assert.equal((await stands({ a: { ok: true, managed: [] } }, [a])).state, "unknown", "an API key is no login");
	assert.equal((await stands({ a: { ok: true, managed: [{ needsUsage: true }] } }, [a])).state, "unread");
});

test("a pool takes the next login for its whole draw, and one that drew before draws again there", async () => {
	const pool = [refOf("openai"), "openai/gpt-5.6-luna"];
	const data = { provider: undefined, model: undefined, models: pool, modelSelection: { strategy: "random", candidates: pool }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	const deps = { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null };
	const w = await listed();
	await w.full("chatgpt-a");
	const out = await w.pickup("openai", { data, deps });
	assert.deepEqual(out.logins, [["chatgpt-b"]], JSON.stringify([out.end, out.logs]));
	// A draw nothing ran on is given up with its login: the job draws again on the next one, and is not refused for a login that changed under it.
	const drawn = await listed();
	const imagePreflight = async () => { throw Object.assign(new Error("not now"), {}); };
	await drawn.pickup("openai", { data, deps: { ...deps, imagePreflight }, attempts: 1 }).catch(() => {});
	await drawn.full("chatgpt-a");
	const again = await drawn.pickup("openai", { data, deps });
	assert.deepEqual(again.logins, [["chatgpt-b"]], JSON.stringify([again.end, again.logs]));
});

const REMOTE = [ROWS[2], { ...ROWS[3], ownerHost: "h2" }];
/** Two machines on one Valkey, each with the same file: `h` keeps chatgpt-a, `h2` keeps chatgpt-b. */
async function twoMachines({ publish = true, row = {} } = {}) {
	const next = { openai: { ...LIST, logins: ["chatgpt-a", "chatgpt-b"] } };
	const one = await listed(next, { rows: REMOTE, bindings: { openai: "chatgpt-a" } });
	const two = await listed(next, { rows: REMOTE, bindings: { openai: "chatgpt-a" }, host: "h2", redis: one.redis });
	const fleet = [at("h", { logins: [{ provider: "openai", id: "chatgpt-a" }] }), { ...at("h2", { logins: [{ provider: "openai", id: "chatgpt-b" }] }), ...row }];
	one.fleet = two.fleet = fleet;
	if (publish) await publishSubscriptionStatus(one.redis, "h2", two.runtime);
	await publishSubscriptionStatus(one.redis, "h", one.runtime);
	return { one, two };
}
const shared = { queueName: "pi-jobs", options: { multiHost: true } };

test("the next login may be another machine's: written down and handed over, and it comes back where that one cannot start it", async () => {
	const { one, two } = await twoMachines();
	await one.full("chatgpt-a");
	const out = await one.pickup("openai", shared);
	waits(out);
	assert.deepEqual([out.deferred.why, out.deferred.owner, out.deferred.connection], ["subscription-owner", "h2", "chatgpt-b"]);
	assert.deepEqual([(await one.pinned()).logins.openai, (await one.pinned()).why.openai], ["chatgpt-b", "next"]);
	assert.equal((await one.pickup("openai", shared)).deferred.owner, "h2", "again here: still the other machine's");
	const there = await two.pickup("openai", shared);
	assert.deepEqual(there.logins, [["chatgpt-b"]], JSON.stringify([there.end, there.logs]));
	const { how, ...ran } = recordedLogins(there.records.at(-1).result.logins)[0];
	assert.deepEqual([ran, how.by, how.passed.map(({ id, why }) => [id, why])], [{ provider: "openai", id: "chatgpt-b", why: "next" }, "order", [["chatgpt-a", "full"]]], "and why it is there, which the first machine found (#1778)");
	// Full or signed out there by the time it arrives: back on its own login, whose machine alone moves it on again. No swing.
	for (const [what, change] of [["full", (two) => two.full("chatgpt-b", 9)], ["signed out", (two) => two.auth.logout("chatgpt-b")]]) {
		const late = await twoMachines();
		await late.one.full("chatgpt-a");
		await late.one.pickup("openai", shared);
		await change(late.two);
		await publishSubscriptionStatus(late.one.redis, "h2", late.two.runtime);
		const seen = [];
		for (const machine of [late.two, late.one, late.two, late.one]) {
			const look = await machine.pickup("openai", shared);
			waits(look);
			seen.push([look.deferred.why, look.deferred.connection, (await late.one.pinned()).logins.openai]);
		}
		assert.deepEqual(seen, [["subscription-owner", "chatgpt-a", "chatgpt-a"], ["subscription-quota", "chatgpt-a", "chatgpt-a"], ["subscription-owner", "chatgpt-a", "chatgpt-a"], ["subscription-quota", "chatgpt-a", "chatgpt-a"]], what);
		late.one.clock.at += 6 * HOUR;
		assert.deepEqual((await late.one.pickup("openai", shared)).logins, [["chatgpt-a"]], what);
	}
	// Room on its own login again before the other machine took it: its own machine takes it back.
	const back = await twoMachines();
	await back.one.full("chatgpt-a");
	await back.one.pickup("openai", shared);
	back.one.clock.at += 6 * HOUR;
	assert.deepEqual((await back.one.pickup("openai", shared)).logins, [["chatgpt-a"]]);
});

test("a next login no machine has any more is no end: the job goes back to its own", async () => {
	const { one } = await twoMachines();
	await one.full("chatgpt-a");
	await one.pickup("openai", shared);
	// Met by a machine that keeps neither, while the one it was sent to no longer shows it.
	const third = await listed({ openai: { ...LIST, logins: ["chatgpt-a", "chatgpt-b"] } }, { rows: REMOTE, bindings: { openai: "chatgpt-a" }, host: "h3", redis: one.redis });
	third.fleet = [at("h", { logins: [{ provider: "openai", id: "chatgpt-a" }] }), at("h2", { logins: [{ provider: "openai", id: "chatgpt-z" }] })];
	let data = {};
	for (let i = 0; i < 12 && (await one.pinned()).logins.openai === "chatgpt-b"; i++) {
		const out = await third.pickup("openai", { ...shared, data });
		waits(out);
		data = { loginMissingSinceMs: out.job.data.loginMissingSinceMs, loginMissingLastMs: out.job.data.loginMissingLastMs };
		third.clock.at += 60_000;
	}
	assert.deepEqual([(await one.pinned()).logins.openai, (await one.pinned()).why.openai], ["chatgpt-a", "default"]);
	const next = await third.pickup("openai", { ...shared, data });
	waits(next);
	assert.deepEqual([next.deferred.why, next.deferred.owner], ["subscription-owner", "h"]);
});

test("a moved job with no container yet is decided again at each look: its own login, else the first that stands, else it waits for its own", async () => {
	const hold = { deps: { imagePreflight: async () => { throw new Error("not now"); } }, attempts: 1 };
	const moved = async () => { const w = await listed(); await w.full("chatgpt-a", 5); await w.pickup("openai", hold); assert.equal((await w.pinned()).logins.openai, "chatgpt-b"); return w; };
	for (const [what, change, want, why] of [
		["its own has room, the next is full", async (w) => { w.clock.at += 6 * HOUR; await w.full("chatgpt-b", 150); }, "chatgpt-a", "default"],
		["its own has room, the next is signed out", async (w) => { w.clock.at += 6 * HOUR; await w.auth.logout("chatgpt-b"); }, "chatgpt-a", "default"],
		["its own has room, and so has the next", async (w) => { w.clock.at += 6 * HOUR; }, "chatgpt-a", "default"],
		["its own is still full, the next too", async (w) => w.full("chatgpt-b"), "chatgpt-c", "next"],
		["its own is signed out by now, the next full", async (w) => { await w.auth.logout("chatgpt-a"); await w.full("chatgpt-b"); }, "chatgpt-c", "next"],
	]) {
		const w = await moved();
		await change(w);
		const out = await w.pickup("openai");
		assert.deepEqual(out.logins, [[want]], `${what}: ${JSON.stringify([out.end, out.logs])}`);
		assert.deepEqual(recordedLogins(out.records.at(-1).result.logins).map(({ how: _how, ...row }) => row), [{ provider: "openai", id: want, why }], what);
	}
	const none = await moved();
	await none.full("chatgpt-b", 2);
	await none.full("chatgpt-c", 9);
	const out = await none.pickup("openai");
	waits(out);
	assert.deepEqual([out.deferred.connection, Number(out.deferred.resetAt), out.moved.at(-1), (await none.pinned()).logins.openai], ["chatgpt-a", NOW + 5 * HOUR, NOW + 2 * HOUR, "chatgpt-a"], "it names its own, and is looked at when the first comes free");
	none.clock.at += 2 * HOUR + 1;
	assert.deepEqual((await none.pickup("openai")).logins, [["chatgpt-b"]]);
	// Put back, and then started on its own: the record says who chose that one, and not that it was the next.
	const own = await moved();
	await own.full("chatgpt-b", 9);
	await own.full("chatgpt-c", 9);
	waits(await own.pickup("openai"));
	own.clock.at += 5 * HOUR + 1;
	assert.deepEqual(recordedLogins((await own.pickup("openai")).records.at(-1).result.logins), [{ provider: "openai", id: "chatgpt-a", why: "default" }]);
	// A pool drew on the login it leaves: that draw goes with it, and the job is not refused for a login that changed under it.
	const pool = [refOf("openai"), "openai/gpt-5.6-luna"];
	const data = { provider: undefined, model: undefined, models: pool, modelSelection: { strategy: "random", candidates: pool }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	const deps = { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null };
	for (const attemptsMade of [0, 1]) {
		const drew = await listed();
		await drew.full("chatgpt-a");
		await drew.pickup("openai", { data, ...hold, deps: { ...deps, ...hold.deps } });
		drew.clock.at += 6 * HOUR;
		await drew.auth.logout("chatgpt-b");
		const free = await drew.pickup("openai", { data, deps, attemptsMade });
		assert.deepEqual(free.logins, [["chatgpt-a"]], `attempt ${attemptsMade + 1}: ${JSON.stringify([free.end, free.logs])}`);
	}
});

test("the list is asked again until a container starts: off, without its terms or without the login, the job is back on its own", async () => {
	const hold = { deps: { imagePreflight: async () => { throw new Error("not now"); } }, attempts: 1 };
	for (const [what, change, want] of [
		["nothing changed", () => {}, "chatgpt-b"],
		["the list was taken away", (w) => { delete w.policy.next; }, null],
		["its terms were withdrawn", (w) => { w.policy.next = { openai: { ...LIST, acceptsNextLoginTerms: false } }; }, null],
		["the login it was moved to left the list", (w) => { w.policy.next = { openai: { ...LIST, logins: ["chatgpt-a", "chatgpt-c"] } }; }, "chatgpt-c"],
		["its own login left the list", (w) => { w.policy.next = { openai: { ...LIST, logins: ["chatgpt-b", "chatgpt-c"] } }; }, null],
		["a person chose a login for it since", (w) => { w.projects = [inProject({ openai: "chatgpt-c" })]; }, "chatgpt-c"],
		["the default is another one now", (w) => { w.policy.bindings = { ...DEFAULTS, openai: "chatgpt-c" }; }, "chatgpt-c"],
	]) {
		const w = await listed();
		await w.full("chatgpt-a");
		await w.pickup("openai", hold);
		assert.deepEqual([(await w.pinned()).logins.openai, (await w.pinned()).moved], ["chatgpt-b", { openai: { from: "chatgpt-a", why: "default" } }], what);
		change(w);
		const out = await w.pickup("openai");
		assert.deepEqual(out.logins, want === null ? [] : [[want]], `${what}: ${JSON.stringify([out.end, out.logs])}`);
		if (what === "its terms were withdrawn") assert.deepEqual([out.end.outcome, out.end.reason, out.job.attemptsMade], ["policy", "auth-policy-next-terms", 0], "the whole file is refused, by its own reason and at no attempt");
		if (want !== null) assert.equal((await w.pinned()).moved, null, "and once it had a container it is held to its login");
	}
	// On the other machine the list of the one that moved it counts, as that one says it now.
	for (const [what, change, want] of [
		["still there", async () => {}, "chatgpt-b"],
		["taken away there", async ({ one }) => { delete one.policy.next; await publishSubscriptionStatus(one.redis, "h", one.runtime); }, null],
		["that machine has no logins any more", async ({ one }) => { one.redis.store.delete(subscriptionStatusKey("h")); }, null],
		["what that machine says cannot be read", async ({ one }) => { one.redis.store.set(subscriptionStatusKey("h"), "{"); }, "wait"],
		["that machine is away, or has another name", async ({ one, two }) => { one.redis.store.delete(subscriptionStatusKey("h")); two.fleet = two.fleet.filter((row) => row.name !== "h"); }, null],
	]) {
		const both = await twoMachines();
		await both.one.full("chatgpt-a");
		await both.one.pickup("openai", shared);
		await change(both);
		const out = await both.two.pickup("openai", shared);
		if (want === "chatgpt-b") assert.deepEqual(out.logins, [["chatgpt-b"]], JSON.stringify([out.end, out.logs]));
		else { waits(out); assert.deepEqual([out.deferred.why, out.deferred.owner ?? null], [want === null ? "subscription-owner" : "login-choice", null], what); }
	}
});

test("a run that turns out to resume goes back to its own login, whoever resumes it and whatever the list says", async () => {
	const deps = (session) => ({ isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session }) });
	const data = { resume: true };
	for (const [what, session, own] of [
		["a conversation that was parked on its own login", { resume: true, parkedSource: { runId: "gh-0", at: NOW } }, "chatgpt-a"],
		["one that ended, of a run nobody names", { resume: true, parkedSource: null }, "chatgpt-a"],
		["one that was parked on another login than the default", { resume: true, parkedSource: { runId: "gh-c", at: NOW } }, "chatgpt-c"],
	]) {
		const w = await listed();
		await w.pin("gh-0", { openai: "chatgpt-a", anthropic: null });
		await w.pin("gh-c", { openai: "chatgpt-c", anthropic: null });
		await w.full(own);
		if (own !== "chatgpt-a") await w.full("chatgpt-a");
		const first = await w.pickup("openai", { data, deps: deps(session) });
		waits({ ...first, minted: 0 });
		assert.deepEqual([(await w.pinned()).logins.openai, (await w.pinned()).moved], [own, null], what);
		const again = await w.pickup("openai", { data, deps: deps(session) });
		waits(again);
		assert.equal(again.deferred.connection, own, `${what}: it waits for that one`);
		w.clock.at += 6 * HOUR;
		assert.deepEqual((await w.pickup("openai", { data, deps: deps(session) })).logins, [[own]], what);
	}
	// Nothing to resume: new work, on the login the list gave it.
	const w = await listed();
	await w.full("chatgpt-a");
	assert.deepEqual((await w.pickup("openai", { data, deps: deps({ resume: false }) })).logins, [["chatgpt-b"]]);
	// What goes on with a run is never moved, also where nothing says any more which run that was.
	for (const more of [{ recoveryOf: "gh-9" }, { approvalRequestId: "ap" }, { parkedReply: true }, { questionContinuation: { id: "q", generation: 1 } }, { questionAnswer: {} }]) assert.equal(mayTakeNext({ data: { target: { type: "issue" }, ...more } }, { pinned: false }), false, JSON.stringify(more));
});

test("the next login spends no paid extra usage: a used-up plan is full there, and one with room behind it is taken", async () => {
	const paying = { extraUsageCreditMicros: 5_000_000 };
	const rows = [ROWS[0], { ...ROWS[1], ...paying }, { id: "claude-c", ...CLAUDE, root: "/opt/claude-c", digest: "c".repeat(64) }, ROWS[2], ROWS[3]];
	const world = async (used, logins = ["claude-a", "claude-b", "claude-c"], more = {}) => {
		const w = await listed({ anthropic: { ...CLAUDES, logins } }, { rows, ...more });
		const usage = w.auth.usage;
		w.auth.usage = async (id, options) => { const read = await usage(id, options); return { ...read, payload: { ...read.payload, extra_usage: id === "claude-b" ? { is_enabled: true, monthly_limit: 5_000, used_credits: 0, utilization: 0 } : { is_enabled: false } } }; };
		Object.assign(w.used, used);
		for (const id of ["claude-a", "claude-b", "claude-c"]) await w.runtime.usage(id);
		return w;
	};
	const data = { maxCostUsd: 1 };
	const skipped = await world({ "claude-a": 100, "claude-b": 100 });
	assert.deepEqual((await skipped.pickup("anthropic", { data })).logins, [["claude-c"]]);
	const none = await world({ "claude-a": 100, "claude-b": 100 }, ["claude-a", "claude-b"]);
	await held(await none.pickup("anthropic", { data }), none);
	// With room on its plan it is a next login like any other.
	const room = await world({ "claude-a": 100 });
	const ran = await room.pickup("anthropic", { data, container: async (_args, start) => { if (start > 1) return done(); room.used["claude-b"] = 100; await room.runtime.usage("claude-b"); return boom(); } });
	assert.deepEqual([ran.logins, ran.end?.name, ran.deferred.why], [[["claude-b"]], "DelayedError", "subscription-quota"], "and used up by its second attempt it waits there, and pays nothing");
	// Its owner's own work goes past the limit as its row says, as before.
	const own = await world({ "claude-a": 100, "claude-b": 100 }, ["claude-a", "claude-b"], { bindings: { ...DEFAULTS, anthropic: "claude-b" } });
	assert.deepEqual((await own.pickup("anthropic", { data })).logins, [["claude-b"]]);
});

test("a login signed in anew since its limit was read is not full", async () => {
	// The refusal kept is of the sign-in before: `bindingValid` false, so nobody knows whether this one has room.
	const full = { ok: false, wait: "subscription-quota", status: { state: "exhausted", until: 5 } };
	const one = (answer) => loginStands({}, "openai", "x", { mains: new Map([["openai", ["openai/a"]]]), aux: new Map([["openai", []]]), check: async () => answer });
	assert.equal((await one(full)).state, "full");
	assert.equal((await one({ ...full, status: { ...full.status, bindingValid: false } })).state, "unknown");
});

test("another machine's login is taken only where that machine says it can, and never from a queue it does not read", async () => {
	for (const [what, options, more] of [
		["it publishes nothing", { publish: false }], ["it is gone", { row: { staleMs: 60_000 } }],
		["it lacks what the job asks", {}, { data: { requires: ["gpu"] } }],
		["the job stands in this machine's own queue", {}, { queueName: "pi-jobs@h" }],
	]) {
		const { one } = await twoMachines(options);
		await one.full("chatgpt-a");
		const out = await one.pickup("openai", { ...shared, ...more });
		waits(out);
		assert.equal(await one.pinned(), null, what);
	}
	const full = await twoMachines({ publish: false });
	await full.two.full("chatgpt-b", 3);
	await publishSubscriptionStatus(full.one.redis, "h2", full.two.runtime);
	await full.one.full("chatgpt-a");
	const out = await full.one.pickup("openai", shared);
	assert.deepEqual([out.deferred.connection, out.moved.at(-1)], ["chatgpt-b", NOW + 3 * HOUR], "it waits for the first, there too");
	assert.deepEqual((await readSubscriptionStatus(full.one.redis, ["h2"])).hosts.h2.next, { openai: ["chatgpt-a", "chatgpt-b"] });
	// The machine that does not keep the job's own login decides nothing.
	const { one, two } = await twoMachines();
	await one.full("chatgpt-a");
	await publishSubscriptionStatus(one.redis, "h", one.runtime);
	assert.equal((await two.pickup("openai", shared)).end.name, "DelayedError");
	assert.equal(await two.pinned(), null);
	// A job of two providers stays: what it has for the other one is this machine's.
	const both = await one.pickup("openai", { ...shared, data: { models: [refOf("openai"), refOf("anthropic")], fallbackModels: [refOf("anthropic")], maxCostMicros: 1_000 }, deps: { checkFailoverCandidate: async () => null } });
	waits(both);
	assert.equal(await one.pinned(), null);
	// And the other machine's reserve is judged, as it judges it.
	for (const [used, want] of [[85, "claude-a"], [40, "claude-b"]]) {
		const rows = [ROWS[0], { ...ROWS[1], ownerHost: "h2" }];
		const here = await listed({ anthropic: CLAUDES }, { rows, bindings: { anthropic: "claude-a" }, reserve: 80 });
		const there = await listed({ anthropic: CLAUDES }, { rows, bindings: { anthropic: "claude-a" }, host: "h2", redis: here.redis, reserve: 80 });
		here.fleet = [at("h"), at("h2", { logins: [{ provider: "anthropic", id: "claude-b" }] })];
		Object.assign(there.used, { "claude-b": used });
		Object.assign(here.used, { "claude-a": 100 });
		await there.runtime.usage("claude-b");
		await publishSubscriptionStatus(here.redis, "h2", there.runtime);
		waits(await here.pickup("anthropic", shared));
		assert.equal((await here.pinned())?.logins.anthropic ?? "claude-a", want, `${used}%`);
	}
});

test("a list a tool, a repository or the queue could write is none: only this host's file is asked", async () => {
	const w = await listed(null);
	await w.full("chatgpt-a");
	await held(await w.pickup("openai", { data: { next: { openai: LIST }, logins: { openai: "chatgpt-b" }, nextLogins: LIST } }), w);
	assert.deepEqual(entry().run, { kind: "github", flow: "fix" });
});

test("a job that would go on paid extra usage and asks two providers is moved to a login of its own machine alone, whichever of its models is full (issue #1751)", async () => {
	const full = { ok: false, wait: "subscription-quota", status: { state: "exhausted", until: NOW + HOUR } }, room = { ok: true, managed: [{ provider: "anthropic" }] };
	const FABLE = "anthropic/claude-fable-5-2", job = { id: "gh-1", data: {}, attemptsMade: 0 };
	const base = { provider: "anthropic", model: "claude-fable-5-2" };
	const source = { logins: { anthropic: "claude-a", openai: "chatgpt-a" }, why: {} };
	const moves = async (mains, here) => {
		const wrote = [];
		const next = makeNextLogins({ lists: async () => ({ anthropic: CLAUDES }), keeps: async (_provider, id) => id !== "claude-b" || here, ownerOf: async () => "mini2", readUsage: async () => true, write: async (_job, to) => { wrote.push(to.logins.anthropic); },
			check: async (one) => (one.model === "claude-fable-5-2" && one.logins.anthropic === "claude-a" ? full : room), elsewhere: async () => async () => room });
		await next.beforePaid(job, source, { base, asked: { mains: new Map(mains), aux: new Map() } });
		return wrote;
	};
	const claude = ["anthropic", [FABLE, "anthropic/claude-opus-5-6"]], openai = ["openai", ["openai/gpt-6.1-sol"]];
	assert.deepEqual(await moves([claude], false), ["claude-b"], "of one provider it may go to another machine");
	assert.deepEqual(await moves([claude, openai], true), ["claude-b"], "and of two to a login that is here");
	assert.deepEqual(await moves([claude, openai], false), [], "what it has for the other provider is this machine's");
});
