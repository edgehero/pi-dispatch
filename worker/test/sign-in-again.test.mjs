/** Issue #1756: signing in again before a sign-in ends. The one in use stays until the new one is in hand, and each login says until when. */
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createAuthStore, authError } from "../src/auth-store.mjs";
import { createAuthService } from "../src/auth-connections.mjs";
import { makeAuthFetch } from "../src/community-auth-helper.mjs";
import { createOpenAIAuthAdapter } from "../src/oauth-openai.mjs";
import { accountMark, makeSignInFacts, subjectOf } from "../src/sign-in-facts.mjs";
import { makeSignInWatch } from "../src/sign-in-watch.mjs";
import { SIGN_IN_IDLE_MS, signInEndOf, signInEndSaid, signInEndsSoon, signInWarnsAt } from "../src/sign-in-ends.mjs";

const DAY = 24 * 3_600_000, HOUR = 3_600_000, T0 = 1_800_000_000_000;
const CLAUDE = "@gotgenes/pi-anthropic-auth@3.4.3";
const row = (id, provider, extra = {}) => ({ id, provider, adapter: provider === "openai" ? "openai-chatgpt" : provider === "anthropic" ? CLAUDE : "google-ai-ultra", ownerHost: "host-a", ...(provider === "anthropic" ? { root: "/opt/adapter", digest: "a".repeat(64) } : {}), ...(provider === "google-ai-ultra" ? { client: "pi", acceptsGoogleUnpaidServicesTerms: true } : {}), ...extra });
const policyOf = (...rows) => ({ version: rows.some((r) => r.provider === "google-ai-ultra") ? 2 : 1, connections: rows, bindings: Object.fromEntries(rows.map((r) => [r.provider, r.id])) });
const TOKEN = { openai: (n) => `access-${n}`, anthropic: (n) => `sk-ant-oat01-${n}`, "google-ai-ultra": (n) => `ya29.google-access-${n}` };
const KEY = { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "A".repeat(43), d: "A".repeat(43) };

/**
 * The store's lock, with its file's time on this process's clock from the moment it is there. The lock tells an abandoned one by that time
 * against `Date`, and where the suite runs on a later clock the disk's own time would make each live lock an abandoned one.
 */
const onClock = { ...nodeFs, mkdir: (path, done) => { try { nodeFs.mkdirSync(path); const at = new Date(); nodeFs.utimesSync(path, at, at); } catch (error) { return done(error); } done(null); } };
const lock = (path, options) => lockfile.lock(path, { ...options, fs: onClock });

/** A service over one provider, whose adapter answers what `next` holds: `{ n, said, during, refresh }`. */
function world(provider = "anthropic", { rows = null } = {}) {
	const clock = { at: T0 }, next = { n: 1, said: {}, during: async () => {}, refresh: null, lives: HOUR };
	const credentialOf = (n) => ({ access: TOKEN[provider](n), refresh: `refresh-${n}`, expires: clock.at + next.lives, ...(provider === "google-ai-ultra" ? { dpopKey: KEY, clientId: "1-a.apps.googleusercontent.com", grantStartedAt: clock.at } : {}) });
	const calls = { login: 0, refresh: 0 };
	const adapter = {
		async validate() {},
		async login(asked) { calls.login += 1; const n = next.n; await next.during(asked); return credentialOf(n); },
		async refresh(asked) { calls.refresh += 1; if (next.refresh) return next.refresh(asked); return { ...credentialOf(`renewed-${calls.refresh}`), ...(provider === "google-ai-ultra" ? { grantStartedAt: asked.credential.grantStartedAt } : {}) }; },
		said: () => next.said,
	};
	const config = { now: policyOf(...(rows ?? [row("login", provider)])) };
	const store = createAuthStore({ dir: join(tempDir("sign-in-again-"), "private"), lock });
	const make = () => createAuthService({ readPolicy: () => config.now, host: "host-a", now: () => clock.at, store, adapters: { "openai-chatgpt": adapter, [CLAUDE]: adapter, "google-ai-ultra": adapter } });
	return { service: make(), make, store, clock, next, calls, config, ends: async () => (await make().status())[0].loginEnds };
}
const works = async (w, provider = "anthropic") => (await w.service.prepareSnapshot(provider, { deadlineAt: w.clock.at + 10 * 60_000 })).ok;

test("the sign-in in use stays, and jobs start on it, until the new one is in hand", async () => {
	const w = world();
	await w.service.login("login");
	const before = w.store.read("login");
	w.next.n = 2;
	w.next.during = async () => {
		assert.deepEqual(w.store.read("login"), before, "nothing is written before the new sign-in is there");
		const started = Date.now();
		assert.equal(await works(w), true, "a job starts on it while the person signs in");
		assert.ok(Date.now() - started < 2_000, "and waits for no lock");
	};
	await w.service.login("login");
	const after = w.store.read("login");
	assert.equal(after.credential.access, "sk-ant-oat01-2");
	assert.equal(after.generation, before.generation + 1);
	assert.equal(after.accountGroup, before.accountGroup, "the limits read for it stay its own");
	assert.notEqual(after.signIn.id, before.signIn.id);
});

test("a cancel, a wrong code, a time that ran out, a bad answer and another account each leave the old sign-in working", async () => {
	const cases = {
		cancel: (w, cancel) => { w.next.during = async () => { cancel.abort(authError("auth-login-cancelled")); }; },
		"wrong code": (w) => { w.next.during = async () => { throw authError("auth-callback-invalid"); }; },
		"out of time": (w) => { w.next.during = async () => { throw authError("auth-login-timeout"); }; },
		"an answer that is no sign-in": (w) => { w.next.n = "\n"; },
		"one that has ended already": (w) => { w.next.lives = -1; },
		"another account": (w) => { w.next.said = { accountId: "account-b" }; },
	};
	for (const [name, fault] of Object.entries(cases)) {
		const w = world(), cancel = new AbortController();
		w.next.said = { accountId: "account-a" };
		await w.service.login("login");
		const before = w.store.read("login");
		w.next.n = 2;
		fault(w, cancel);
		await assert.rejects(w.service.login("login", { signal: cancel.signal }), (error) => name !== "another account" || error.code === "auth-account-changed", name);
		assert.deepEqual(w.store.read("login"), before, `${name}: the store is untouched`);
		assert.equal(await works(w), true, `${name}: a job still starts on it`);
	}
});

test("a worker that ends during the sign-in leaves the old one working, and a renewal in between is not lost", async () => {
	const w = world();
	await w.service.login("login");
	const before = w.store.read("login");
	w.next.during = () => new Promise(() => {});
	void w.service.login("login");
	await new Promise((resolve) => setTimeout(resolve, 50));
	const again = w.make();
	assert.deepEqual(w.store.read("login"), before);
	assert.equal((await again.prepareSnapshot("anthropic", { deadlineAt: w.clock.at + 10 * 60_000 })).ok, true);
	// Another one, during which a job renews the old sign-in: the swap counts on from there.
	w.next.n = 3;
	w.next.during = async () => { w.clock.at += HOUR; assert.equal(await works(w), true); };
	await again.login("login");
	assert.equal(w.store.read("login").generation, before.generation + 2);
	assert.equal(w.store.read("login").credential.access, "sk-ant-oat01-3");
});

test("a login that was taken out, or is another provider's by the time the person is done, gets nothing", async () => {
	for (const rows of [[], [row("login", "openai")], [row("login", "anthropic", { ownerHost: "host-b" })]]) {
		const w = world();
		await w.service.login("login");
		const before = w.store.read("login");
		w.next.during = async () => { w.config.now = policyOf(...rows); };
		await assert.rejects(w.service.login("login"), { code: "auth-binding-changed" });
		assert.deepEqual(w.store.read("login"), before);
	}
});

test("the account: kept as a mark, learned at a renewal, and free again once a person signed out", async () => {
	const w = world();
	await w.service.login("login");
	assert.equal(w.store.read("login").signInKnown.account, undefined, "its provider did not say");
	w.next.said = { accountId: "account-a" };
	w.clock.at += HOUR;
	assert.equal(await works(w), true);
	const kept = w.store.read("login");
	assert.equal(kept.signInKnown.account, accountMark("anthropic", kept.registration.hostId, "account-a"));
	assert.notEqual(accountMark("anthropic", "another-host", "account-a"), kept.signInKnown.account, "another store's mark says nothing here");
	assert.equal(JSON.stringify(kept).includes("account-a"), false, "the account's own id is nowhere");
	assert.equal(JSON.stringify(await w.service.status()).includes(kept.signInKnown.account), false, "and its mark is published to nobody");
	w.next.said = { accountId: "account-b" };
	await assert.rejects(w.service.login("login"), { code: "auth-account-changed" });
	await w.service.logout("login");
	await w.service.login("login");
	assert.notEqual(w.store.read("login").accountGroup, kept.accountGroup, "a limit of the first account is not held against the second");
	// One the provider ended is still the same person's login.
	w.next.refresh = async () => { throw authError("auth-reauth-required"); };
	w.clock.at += HOUR;
	assert.equal(await works(w), false);
	w.next.said = { accountId: "account-c" };
	await assert.rejects(w.service.login("login"), { code: "auth-account-changed" });
});

test("until when: what Anthropic said, what is expected, ChatGPT's 30 days again, Google's week, and not known", async () => {
	const claude = world();
	await claude.service.login("login");
	assert.deepEqual(await claude.ends(), { basis: "expected", from: T0 + 27 * DAY, to: T0 + 30 * DAY });
	claude.clock.at += 5 * DAY;
	await works(claude);
	assert.deepEqual(await claude.ends(), { basis: "expected", from: T0 + 27 * DAY, to: T0 + 30 * DAY }, "using it does not make it longer");
	claude.next.said = { endsAt: T0 + 29 * DAY };
	await claude.service.login("login");
	assert.deepEqual(await claude.ends(), { basis: "said", from: T0 + 26 * DAY, to: T0 + 29 * DAY });

	const chatgpt = world("openai");
	await chatgpt.service.login("login");
	chatgpt.clock.at += 5 * DAY;
	await works(chatgpt, "openai");
	assert.deepEqual(await chatgpt.ends(), { basis: "renews", from: T0 + 35 * DAY, to: T0 + 35 * DAY });

	const google = world("google-ai-ultra");
	await google.service.login("login");
	google.clock.at += 2 * DAY;
	await works(google, "google-ai-ultra");
	assert.deepEqual(await google.ends(), { basis: "expected", from: T0 + 7 * DAY, to: T0 + 7 * DAY });

	await google.store.transaction("login", async (saved, write) => write({ ...saved, signInKnown: undefined }));
	assert.deepEqual((await google.ends()).to, T0 + 7 * DAY, "from the day Google's grant began, which an earlier release kept too");

	// Signed in by a release before this one: its sign-in has an id and no day.
	const old = world();
	await old.service.login("login");
	await old.store.transaction("login", async (saved, write) => write({ ...saved, signInKnown: undefined }));
	assert.deepEqual(await old.ends(), { basis: "unknown", from: null, to: null });
	await old.service.logout("login");
	assert.equal(await old.ends(), null, "one that is out has no day");
});

test("a login another machine keeps publishes no day here", async () => {
	const w = world("anthropic", { rows: [row("login", "anthropic", { ownerHost: "host-b" })] });
	assert.equal(Object.hasOwn((await w.service.status())[0], "loginEnds"), false);
});

test("the table: when a person is told, and a published day read back", () => {
	const said = signInEndOf("anthropic", { at: T0 });
	assert.equal(signInWarnsAt("anthropic", said), T0 + 24 * DAY, "3 days before the first day it can end");
	assert.equal(signInEndsSoon("anthropic", said, T0 + 24 * DAY - 1), false);
	assert.equal(signInEndsSoon("anthropic", said, T0 + 24 * DAY), true);
	assert.equal(signInWarnsAt("google-ai-ultra", signInEndOf("google-ai-ultra", { at: T0 })), T0 + 6 * DAY, "1 day for Google's week");
	assert.equal(signInEndsSoon("anthropic", signInEndOf("anthropic", {}), T0), false, "no day, no warning");
	assert.deepEqual(signInEndOf("openrouter", { at: T0 }), { basis: "unknown", from: null, to: null });
	assert.deepEqual(signInEndSaid({ ...said, extra: 1 }), said);
	for (const bad of [null, [], "x", {}, { basis: "soon", from: 1, to: 2 }, { basis: "said", from: 2, to: 1 }, { basis: "said", from: "1", to: 2 }, { basis: "expected", from: null, to: null }]) assert.equal(signInEndSaid(bad), null, JSON.stringify(bad));
});

test("a ChatGPT login no job used for 40 days still works, renewed once a week by its machine", async () => {
	const w = world("openai");
	await w.service.login("login");
	for (let hour = 1; hour <= 40 * 24; hour += 1) { w.clock.at += HOUR; await w.service.renewIdle(); }
	assert.equal(w.calls.refresh, 5);
	const last = w.store.read("login").lastRefreshAt;
	assert.ok(w.clock.at - last <= SIGN_IN_IDLE_MS + HOUR);
	assert.equal(await works(w, "openai"), true);
});

test("the machine renews only what needs it: not Claude, not another machine's, not one that is out or in doubt, and not before it may", async () => {
	const claude = world();
	await claude.service.login("login");
	claude.clock.at += 20 * DAY;
	assert.deepEqual(await claude.service.renewIdle(), []);
	assert.equal(claude.calls.refresh, 0);
	for (const change of [(s) => ({ ...s, state: "refresh-uncertain" }), (s) => ({ ...s, state: "disconnected", credential: null }), (s) => ({ ...s, credential: { ...s.credential, earliestRefreshAt: T0 + 90 * DAY } })]) {
		const w = world("openai");
		await w.service.login("login");
		await w.store.transaction("login", async (saved, write) => write(change(saved)));
		w.clock.at += 8 * DAY;
		assert.deepEqual(await w.service.renewIdle(), []);
	}
	const away = world("openai");
	await away.service.login("login");
	away.config.now = policyOf(row("login", "openai", { ownerHost: "host-b" }));
	away.clock.at += 8 * DAY;
	assert.deepEqual(await away.service.renewIdle(), []);
	assert.equal(away.calls.refresh, 0);
});

test("a machine that wakes without a network keeps its sign-in, and tries again at the next look", async () => {
	const down = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "ENOTFOUND" }) });
	const adapter = createOpenAIAuthAdapter({ now: () => T0, fetch: async () => { throw down; } });
	const w = world("openai");
	await w.service.login("login");
	await w.store.transaction("login", async (saved, write) => write({ ...saved, credential: { ...saved.credential, clientId: "client" } }));
	const before = w.store.read("login");
	w.clock.at += 8 * DAY;
	w.next.refresh = (asked) => adapter.refresh(asked);
	assert.deepEqual(await w.service.renewIdle(), [{ id: "login", ok: false, reason: "auth-network-unavailable" }]);
	assert.deepEqual(w.store.read("login"), before);
	// The machine renews a Claude login too, once it can have ended, over the transport both of its sign-in codes use.
	const claude = world(), claudeDown = makeAuthFetch({ fetch: async () => { throw down; } });
	await claude.service.login("login");
	const was = claude.store.read("login");
	claude.clock.at += 28 * DAY;
	claude.next.refresh = () => claudeDown("https://platform.claude.com/v1/oauth/token", {});
	assert.deepEqual(await claude.service.renewIdle(), [{ id: "login", ok: false, reason: "auth-network-unavailable" }]);
	assert.deepEqual(claude.store.read("login"), was);
	// A request that may have arrived is another thing: the grant may have rotated, so nobody uses it.
	const lost = createOpenAIAuthAdapter({ now: () => T0, fetch: async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); } });
	w.next.refresh = (asked) => lost.refresh(asked);
	await w.service.renewIdle();
	assert.equal(w.store.read("login").state, "refresh-uncertain");
});

test("what an answer says beside its tokens: taken once, by its token, bounded, and only of its shape", async () => {
	const facts = makeSignInFacts({ now: () => T0 });
	const answer = (body) => makeAuthFetch({ facts, fetch: async () => new Response(JSON.stringify({ access_token: "sk-ant-oat01-a", refresh_token: "r", expires_in: 3600, ...body })) })("https://platform.claude.com/v1/oauth/token", {});
	await answer({ refresh_token_expires_in: 29 * 24 * 3600, account: { uuid: "account-a", email_address: "someone@example.com" } });
	assert.deepEqual(facts.take("sk-ant-oat01-b"), {});
	assert.deepEqual(facts.take("sk-ant-oat01-a"), { endsAt: T0 + 29 * DAY, accountId: "account-a" });
	assert.deepEqual(facts.take("sk-ant-oat01-a"), {}, "once");
	for (const body of [{}, { refresh_token_expires_in: "2505600", account: null }, { refresh_token_expires_in: -1, account: { uuid: 7 } }, { refresh_token_expires_in: 1e12, account: "x" }]) { await answer(body); assert.deepEqual(facts.take("sk-ant-oat01-a"), {}, JSON.stringify(body)); }
	for (let n = 0; n < 40; n += 1) facts.note(`token-${n}`, { accountId: "a" });
	assert.deepEqual(facts.take("token-0"), {}, "an old one that nobody took is dropped");
	const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
	assert.equal(subjectOf(token({ sub: "123" })), "123");
	for (const bad of [undefined, "", "a.b", token({}), token({ sub: 1 }), token({ sub: "x".repeat(513) })]) assert.equal(subjectOf(bad), null);
});

test("a login that ended is found out by its machine, with since when, and no renewal is asked of one that still stands", async () => {
	for (const [provider, days] of [["anthropic", 27], ["google-ai-ultra", 7]]) {
		const w = world(provider);
		await w.service.login("login");
		assert.deepEqual(await w.service.renewIdle(), [], `${provider}: not while its first token works`);
		// Google names the end at a renewal: its login is asked once, and no more where that named none.
		w.clock.at += HOUR;
		assert.deepEqual(await w.service.renewIdle(), provider === "google-ai-ultra" ? [{ id: "login", ok: true }] : [], `${provider}: to learn its end`);
		w.clock.at += days * DAY - 2 * HOUR;
		assert.deepEqual(await w.service.renewIdle(), [], `${provider}: not before it can have ended`);
		w.clock.at += HOUR;
		assert.deepEqual(await w.service.renewIdle(), [{ id: "login", ok: true }], `${provider}: it still stands`);
		assert.deepEqual(await w.service.renewIdle(), [], `${provider}: and is not asked again while its token works`);
		w.clock.at += HOUR;
		w.next.refresh = async () => { throw authError("auth-reauth-required"); };
		assert.deepEqual(await w.service.renewIdle(), [{ id: "login", ok: false, reason: "auth-reauth-required" }]);
		const [said] = await w.service.status();
		assert.deepEqual([said.state, said.loginEnds, said.outSince], ["reauth-required", null, w.clock.at]);
		const [own] = await w.service.signIns();
		assert.equal(own.signIn, w.store.read("login").signIn.id, "the same end, for its one message");
		assert.deepEqual(await w.service.renewIdle(), [], "and nothing is asked of one that is out");
		w.next.refresh = null;
		await w.service.login("login");
		assert.equal(Object.hasOwn((await w.service.status())[0], "outSince"), false);
	}
});

test("a Google login of 5.9.0, which kept nothing beside its sign-in, is asked for its end once too, also where that release renewed it", async () => {
	for (const renewed of [false, true]) {
		const w = world("google-ai-ultra");
		await w.service.login("login");
		await w.store.transaction("login", async (saved, write) => write({ ...saved, signInKnown: undefined, credential: { ...saved.credential, grantStartedAt: w.clock.at }, lastRefreshAt: renewed ? w.clock.at + HOUR / 2 : saved.lastRefreshAt }));
		w.clock.at += HOUR;
		assert.deepEqual(await w.service.renewIdle(), [{ id: "login", ok: true }], `renewed ${renewed}`);
		w.clock.at += 2 * HOUR;
		assert.deepEqual(await w.service.renewIdle(), [], "it named none, so it is not asked every hour");
	}
});

test("since when it is out: a sign-out, a renewal nobody knows the end of, and never one that was not signed in", async () => {
	const w = world();
	await w.service.logout("login");
	assert.equal(Object.hasOwn((await w.service.status())[0], "outSince"), false, "it never was in");
	await w.service.login("login");
	w.next.refresh = async () => { throw authError("auth-network-unavailable", { transient: true, uncertain: true }); };
	w.clock.at += HOUR;
	assert.equal(await works(w), false);
	assert.deepEqual((({ state, outSince }) => [state, outSince])((await w.service.status())[0]), ["refresh-uncertain", w.clock.at]);
	await w.service.login("login");
	const out = (w.clock.at += HOUR);
	await w.service.logout("login");
	w.clock.at += HOUR;
	await w.service.logout("login");
	assert.equal((await w.service.status())[0].outSince, out, "a second sign-out does not move it");
});

/** What the release before this one does with a row, at a renewal and at a sign-in of its own: it writes `signIn` anew and copies every other field. */
const before1756 = (id = null) => async (saved, write) => { const generation = saved.generation + 1; await write({ ...saved, state: "connected", generation, credential: { ...saved.credential, access: `sk-ant-oat01-old-${generation}` }, signIn: { id: id ?? saved.signIn.id, generation } }); };

test("back a release and forward again: a renewal there keeps the day and the account, and a sign-in there brings neither of the old one", async () => {
	const w = world();
	w.next.said = { accountId: "account-a", endsAt: T0 + 29 * DAY };
	await w.service.login("login");
	const ends = await w.ends();
	await w.store.transaction("login", before1756());
	assert.deepEqual(await w.ends(), ends);
	w.next.said = { accountId: "account-b" };
	await assert.rejects(w.service.login("login"), { code: "auth-account-changed" });
	// There somebody signs in as B: here B is right, and its day is not A's.
	await w.store.transaction("login", before1756("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"));
	assert.deepEqual(await w.ends(), { basis: "unknown", from: null, to: null });
	await w.service.login("login");
	assert.equal(w.store.read("login").signInKnown.account, accountMark("anthropic", w.store.read("login").registration.hostId, "account-b"));
});

test("two sign-ins at once, and a sign-out in between: what was done first stands, and the late one says that it was changed", async () => {
	const w = world("openai"), service = (subject, during = async () => {}) => createAuthService({ readPolicy: () => w.config.now, host: "host-a", now: () => w.clock.at, store: w.store, adapters: { "openai-chatgpt": { async validate() {}, async login({ previous }) { await during(); return { credential: { access: `access-${subject}`, refresh: "r", expires: w.clock.at + HOUR }, registration: { hostId: previous.registration.hostId, subject } }; } } } });
	await assert.rejects(service("b", async () => { await service("a").login("login"); }).login("login"), { code: "auth-account-changed" });
	assert.equal(w.store.read("login").registration.subject, "a");
	assert.equal(w.store.read("login").credential.access, "access-a");
	const claude = world();
	await claude.service.login("login");
	claude.next.during = async () => { await claude.make().logout("login"); };
	await assert.rejects(claude.service.login("login"), { code: "auth-binding-changed" });
	assert.equal(claude.store.read("login").state, "disconnected", "a person signed it out");
	claude.next.during = async () => {};
	await claude.service.login("login");
	assert.equal(claude.store.read("login").state, "connected", "and the next one is new");
});

test("a cancel while the code is exchanged writes nothing", async () => {
	const w = world(), cancel = new AbortController();
	await w.service.login("login");
	const before = w.store.read("login");
	// A flow that does not hear the signal, and answers all the same.
	w.next.during = async () => { setTimeout(() => cancel.abort(authError("auth-login-cancelled")), 5); await new Promise((resolve) => setTimeout(resolve, 30)); };
	await assert.rejects(w.service.login("login", { signal: cancel.signal }), { code: "auth-login-cancelled" });
	assert.deepEqual(w.store.read("login"), before);
});

test("a process that ended in the middle of a renewal: the login is out, since its machine saw it, and once", async () => {
	const w = world("openai");
	await w.service.login("login");
	await w.store.transaction("login", async (saved, write) => write({ ...saved, state: "refresh-uncertain" }));
	const [seen] = await w.service.signIns();
	assert.deepEqual([seen.state, seen.outSince], ["refresh-uncertain", null]);
	const at = (w.clock.at += HOUR);
	assert.deepEqual(await w.service.renewIdle(), [], "nothing is asked of the provider");
	w.clock.at += HOUR;
	await w.service.renewIdle();
	assert.equal((await w.service.signIns())[0].outSince, at);
	assert.equal(w.calls.refresh, 0);
	// One under way holds the lock: it is waited for, and is no login that is out.
	const busy = world("openai");
	await busy.service.login("login");
	busy.clock.at += 8 * DAY;
	let go; busy.next.refresh = () => new Promise((resolve) => { go = () => resolve({ access: "access-next", refresh: "r", expires: busy.clock.at + HOUR }); });
	const first = busy.service.renewIdle();
	while (go === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
	const second = busy.make().renewIdle();
	setTimeout(go, 20);
	assert.deepEqual([await first, await second], [[{ id: "login", ok: true }], []]);
	assert.deepEqual([busy.store.read("login").state, busy.store.read("login").outSince, busy.calls.refresh], ["connected", undefined, 1], "and two machines' processes renew once");
});

test("a renewal the machine makes by itself asks again under the lock: the login as it is, its row and the client it was signed in with", async () => {
	for (const change of [(w) => { w.config.now = policyOf(row("login", "openai", { extraUsageCreditMicros: 1 })); }, (w) => { w.store.read = ((read) => (id) => read(id))(w.store.read); w.config.now = policyOf(); }]) {
		const w = world("openai");
		await w.service.login("login");
		w.clock.at += 8 * DAY;
		const transaction = w.store.transaction;
		w.store.transaction = async (...args) => { change(w); return transaction(...args); };
		assert.deepEqual(await w.make().renewIdle(), []);
		assert.equal(w.calls.refresh, 0);
	}
	const google = world("google-ai-ultra");
	await google.service.login("login");
	google.clock.at += 8 * DAY;
	const other = createAuthService({ readPolicy: () => google.config.now, host: "host-a", now: () => google.clock.at, store: google.store, adapters: { "google-ai-ultra": { async validate() {}, issuedFor: () => false, refresh: async () => assert.fail("asked with another client") } } });
	assert.deepEqual(await other.renewIdle(), []);
});

test("a Google client that was changed while the browser was open gets no sign-in of the old one, and a folder that cannot be written is said first", async () => {
	const w = world("google-ai-ultra");
	let fits = true;
	const adapter = { async validate() {}, issuedFor: () => fits, async login() { w.calls.login += 1; fits = false; return { access: "ya29.google-access-1", refresh: "r", expires: w.clock.at + HOUR, dpopKey: KEY, clientId: "1-a.apps.googleusercontent.com", grantStartedAt: w.clock.at }; } };
	const service = (store = w.store) => createAuthService({ readPolicy: () => w.config.now, host: "host-a", now: () => w.clock.at, store, adapters: { "google-ai-ultra": adapter } });
	await assert.rejects(service().login("login"), { code: "auth-binding-changed" });
	assert.equal(w.store.read("login"), null);
	await assert.rejects(service({ ...w.store, transaction: async () => { throw authError("auth-store-unavailable"); } }).login("login"), { code: "auth-store-unavailable" });
	assert.equal(w.calls.login, 1, "no person signed in for nothing");
});

test("a day the provider names at a renewal is the day, and a clock that once ran ahead does not stop the weekly one", async () => {
	const claude = world();
	await claude.service.login("login");
	claude.next.said = { endsAt: T0 + 25 * DAY };
	claude.clock.at += HOUR;
	await works(claude);
	assert.deepEqual(await claude.ends(), { basis: "said", from: T0 + 22 * DAY, to: T0 + 25 * DAY });
	const w = world("openai");
	w.clock.at += 400 * DAY;
	await w.service.login("login");
	w.clock.at = T0;
	assert.deepEqual(await w.ends(), { basis: "unknown", from: null, to: null }, "no day follows from an instant that is still to come");
	assert.deepEqual(await w.service.renewIdle(), [], "it may be this clock that is wrong");
	w.clock.at += HOUR;
	assert.deepEqual(await w.service.renewIdle(), [{ id: "login", ok: true }]);
	assert.equal(w.store.read("login").lastRefreshAt, T0 + HOUR);
	// The provider's own instant holds, whatever this machine's clock did.
	await w.store.transaction("login", async (saved, write) => write({ ...saved, lastRefreshAt: T0 + 400 * DAY, credential: { ...saved.credential, earliestRefreshAt: T0 + 5 * DAY } }));
	for (let i = 0; i < 3; i += 1) { w.clock.at += HOUR; assert.deepEqual(await w.service.renewIdle(), []); }
	w.clock.at = T0 + 5 * DAY + HOUR;
	assert.equal((await w.service.renewIdle()).length, 1);
	// A clock that is a little fast is not one that is wrong.
	for (const [hours, due] of [[23, 0], [25, 1]]) {
		const near = world("openai");
		await near.service.login("login");
		near.clock.at -= hours * HOUR;
		await near.service.renewIdle();
		assert.equal((await near.service.renewIdle()).length, due, `${hours} hours`);
	}
	// A Claude sign-in on a clock that ran ahead: its day is not known, and no renewal is asked for.
	const ahead = world();
	ahead.next.said = { endsAt: T0 + 429 * DAY };
	ahead.clock.at += 400 * DAY; await ahead.service.login("login"); ahead.clock.at = T0;
	assert.equal((await ahead.ends()).basis, "unknown", "nor is the one its provider named, counted from the same clock");
	for (let i = 0; i < 3; i += 1) assert.deepEqual(await ahead.service.renewIdle(), []);
});

test("a machine that starts with its clock behind loses no login: nothing is renewed at the first look, and a certificate that is not valid yet sent nothing", async () => {
	const early = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("certificate is not yet valid"), { code: "CERT_NOT_YET_VALID" }) });
	for (const provider of ["openai", "anthropic", "google-ai-ultra"]) {
		const w = world(provider);
		await w.service.login("login");
		await w.store.transaction("login", async (saved, write) => write({ ...saved, credential: { ...saved.credential, clientId: provider === "openai" ? "client" : saved.credential.clientId } }));
		const before = w.store.read("login");
		w.next.refresh = provider === "openai" ? (asked) => createOpenAIAuthAdapter({ now: () => w.clock.at, fetch: async () => { throw early; } }).refresh(asked) : () => makeAuthFetch({ fetch: async () => { throw early; } })("https://platform.claude.com/v1/oauth/token", {});
		w.clock.at = T0 - 30 * DAY;
		for (let i = 0; i < 3; i += 1) { await w.service.renewIdle(); w.clock.at += HOUR; }
		assert.deepEqual(w.store.read("login"), before, provider);
		assert.equal(w.calls.refresh, provider === "openai" ? 2 : 0);
		// The clock is put right between two looks: nothing of the wrong one is held against it.
		w.clock.at = T0 + HOUR;
		assert.deepEqual(await w.service.renewIdle(), provider === "google-ai-ultra" ? [{ id: "login", ok: false, reason: "auth-network-unavailable" }] : [], "Google's is asked for its end, as at any first hour");
		assert.equal(w.store.read("login").state, "connected");
		// And the next time it is wrong it is asked twice again.
		const asked = w.calls.refresh; w.clock.at = T0 - 30 * DAY; await w.service.renewIdle(); assert.equal(w.calls.refresh, asked);
	}
});

test("two looks at once renew a login once, also where both saw that it was due", async () => {
	const w = world("openai");
	await w.service.login("login");
	w.clock.at += 8 * DAY;
	// Both read the login before either has the lock.
	const { transaction } = w.store, held = [];
	w.store.transaction = async (...args) => { await new Promise((go) => { held.push(go); if (held.length === 2) for (const one of held) one(); }); return transaction(...args); };
	const [first, second] = [w.make().renewIdle(), w.make().renewIdle()];
	assert.deepEqual((await Promise.all([first, second])).flat(), [{ id: "login", ok: true }]);
	assert.equal(w.calls.refresh, 1);
});

test("what is kept of a sign-in counts for the generation it was written at: another release's under the same id takes none of it", async () => {
	const w = world();
	w.next.said = { endsAt: T0 + 25 * DAY };
	await w.service.login("login");
	assert.equal((await w.ends()).basis, "said");
	await w.store.transaction("login", async (saved, write) => write({ ...saved, generation: saved.generation + 1 }));
	assert.equal((await w.ends()).basis, "unknown");
});

test("the message and the logins together: each end of a login that lasts by its renewals is told, and one of a Claude login however often it is renewed", async () => {
	const told = async (provider, hours, each) => {
		const w = world(provider), said = [], claims = new Set();
		await w.service.login("login");
		const watch = makeSignInWatch({ auth: w.service, tell: (one) => { if (!claims.has(one.id)) { claims.add(one.id); said.push(one.cue); } }, now: () => w.clock.at });
		for (let hour = 0; hour < hours; hour += 1) { w.clock.at += HOUR; await each(w, hour); await watch.look(); }
		return said;
	};
	const down = async () => { throw Object.assign(authError("auth-network-unavailable", { transient: true }), { beforeRefresh: true }); }, over = async () => { throw authError("auth-reauth-required"); };
	// Four weeks without a network, a renewal, and then OpenAI ends it.
	assert.deepEqual(await told("openai", 45 * 24, (w, hour) => { w.next.refresh = hour < 28 * 24 ? down : hour < 34 * 24 ? null : over; }), ["ends", "ended"]);
	// A job renews a Claude login each hour, up to its last day.
	assert.deepEqual(await told("anthropic", 30 * 24, (w) => works(w)), ["ends"]);
});

test("once a sign-in is stored nothing that is read after it can call it failed", async () => {
	const w = world(); let stored = false;
	const service = createAuthService({ readPolicy: () => { if (stored) throw authError("auth-policy-invalid"); return w.config.now; }, host: "host-a", now: () => w.clock.at, store: { ...w.store, transaction: (id, run, options) => w.store.transaction(id, (saved, write) => run(saved, async (next) => { await write(next); stored = next.state === "connected"; }), options) }, adapters: { [CLAUDE]: { async validate() {}, async login() { return { access: "sk-ant-oat01-a", refresh: "r", expires: w.clock.at + HOUR }; } } } });
	assert.equal((await service.login("login")).state, "connected");
});
