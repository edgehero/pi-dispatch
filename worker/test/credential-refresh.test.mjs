import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	CREDENTIAL_STOP_BEFORE_MS,
	CREDENTIALS_DIR_SUFFIX,
	CREDENTIALS_FILE,
	FORGE_RENEW_BEFORE_MS,
	makeCredentialRefresher,
	makeCredentialsDir,
	removeCredentialsDir,
	renewedForStart,
	SUBSCRIPTION_RENEW_BEFORE_MS,
	writeCredentialDrop,
} from "../src/credential-refresh.mjs";
import { CONTAINER_CREDENTIALS_DIR } from "../src/container-spec.mjs";
import { forgeSpec } from "../src/forges.mjs";
import { BESIDE_JOB_DIR } from "../src/recovery-queue.mjs";
import { CREDENTIAL_DIR, FORGE_TOKEN_VARS, parseCredentialDrop } from "../../image/runner/src/credential-refresh.mjs";
import { installSubscriptionCredentials } from "../../image/runner/src/subscription-credentials.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A refresher on a fake clock that records what it writes. */
function harness({ forge = { expiresAt: HOUR }, subscriptions = [], mint, extend, ...rest } = {}) {
	const h = { t: 0, writes: [], stops: [], logs: [], mints: 0, extends: 0 };
	h.r = makeCredentialRefresher({
		dir: "/unused",
		forge: forge ? { ...forge, mint: mint ?? (async () => (h.mints++, { token: `ghs_renewed_${h.mints}`, expiresAt: h.t + HOUR })) } : null,
		subscriptions,
		extend: extend ?? (async (snap, { deadlineAt }) => (h.extends++, { ...snap, generation: snap.generation + 1, deadlineAt, expiresAt: deadlineAt + 6 * HOUR, env: { ANTHROPIC_OAUTH_TOKEN: `sk-ant-oat-renewed-${h.extends}` } })),
		now: () => h.t,
		...rest,
		onExpired: (kind) => h.stops.push(kind),
		log: (event, fields) => h.logs.push({ event, ...fields }),
		write: (payload) => {
			if (h.failWrites) throw new Error("disk full");
			h.writes.push(payload);
		},
	});
	h.at = async (t) => {
		h.t = t;
		await h.r.check();
	};
	return h;
}

const SNAP = { provider: "anthropic", connectionId: "claude-main", adapter: "pi-anthropic-oauth@0.3.6", generation: 3, expiresAt: 4 * HOUR, deadlineAt: 30 * MIN, env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-first" } };

test("the two folders' paths agree: the worker mounts where the runner reads, and a crashed job's folder is swept", () => {
	assert.equal(CONTAINER_CREDENTIALS_DIR, CREDENTIAL_DIR);
	assert.deepEqual([...FORGE_TOKEN_VARS].sort(), [...forgeSpec("github").tokenVars].sort(), "the runner writes the GitHub token under the names the worker hands it in");
	assert.ok(BESIDE_JOB_DIR.includes(CREDENTIALS_DIR_SUFFIX));
});

test("a GitHub App token is renewed 15 minutes before it expires, and again for each new hour", async () => {
	const h = harness();
	await h.at(HOUR - FORGE_RENEW_BEFORE_MS - 1);
	assert.equal(h.writes.length, 0);
	await h.at(HOUR - FORGE_RENEW_BEFORE_MS);
	assert.equal(h.writes.length, 1);
	assert.deepEqual(h.writes[0], { v: 1, seq: 1, forge: { token: "ghs_renewed_1" }, subscriptions: [] });
	await h.at(HOUR + 20 * MIN);
	assert.equal(h.writes.length, 1, "the new token lives to 1h45, so nothing is due before 1h30");
	await h.at(HOUR + 30 * MIN);
	assert.equal(h.writes.length, 2);
	assert.equal(h.writes[1].seq, 2);
	assert.deepEqual(h.stops, []);
	assert.ok(!JSON.stringify(h.logs).includes("ghs_"), "no value in any line");
});

test("a subscription snapshot is extended 10 minutes before its deadline, for the same connection, and dropped with its token", async () => {
	const h = harness({ forge: null, subscriptions: [SNAP] });
	await h.at(30 * MIN - SUBSCRIPTION_RENEW_BEFORE_MS);
	assert.equal(h.writes.length, 1);
	const [row] = h.writes[0].subscriptions;
	assert.deepEqual(row, { provider: "anthropic", connectionId: "claude-main", generation: 4, expiresAt: 50 * MIN + 6 * HOUR, deadlineAt: 50 * MIN, token: "sk-ant-oat-renewed-1" });
	// What the worker writes is exactly what the runner accepts.
	assert.deepEqual(parseCredentialDrop(JSON.stringify(h.writes[0])).subscriptions, [row]);
});

test("a renewal that fails is tried again, and the job is stopped only when the credential the runner holds is about to run out", async () => {
	let ok = false;
	const h = harness({ mint: async () => (ok ? { token: "ghs_late", expiresAt: 2 * HOUR } : Promise.reject(new Error("GitHub is down"))) });
	await h.at(HOUR - FORGE_RENEW_BEFORE_MS);
	await h.at(HOUR - 5 * MIN);
	assert.deepEqual(h.stops, []);
	assert.equal(h.logs.filter((l) => l.event === "credential_renew_failed").length, 2);
	await h.at(HOUR - CREDENTIAL_STOP_BEFORE_MS);
	assert.deepEqual(h.stops, ["forge-token"]);
	await h.at(HOUR);
	assert.deepEqual(h.stops, ["forge-token"], "once");
	// The same failure, then a recovery in time: no stop.
	const later = harness({ mint: async () => (ok ? { token: "ghs_late", expiresAt: 2 * HOUR } : Promise.reject(new Error("down"))) });
	await later.at(HOUR - 10 * MIN);
	ok = true;
	await later.at(HOUR - 4 * MIN);
	assert.deepEqual(later.stops, []);
	assert.equal(later.writes.length, 1);
});

test("a renewal whose drop could not be written is written again, and the stop judges what the runner holds", async () => {
	const h = harness({ forge: null, subscriptions: [SNAP] });
	h.failWrites = true;
	await h.at(25 * MIN);
	assert.equal(h.writes.length, 0);
	await h.at(27 * MIN);
	assert.deepEqual(h.stops, [], "the runner's deadline is still 30 minutes");
	await h.at(28 * MIN);
	assert.deepEqual(h.stops, ["subscription"], "renewed here, never delivered: the runner's credential runs out");
	const ok = harness({ forge: null, subscriptions: [SNAP] });
	ok.failWrites = true;
	await ok.at(21 * MIN);
	ok.failWrites = false;
	await ok.at(22 * MIN);
	assert.equal(ok.writes.length, 1, "the next look writes it");
	await ok.at(29 * MIN);
	assert.deepEqual(ok.stops, []);
});

test("an extension for another connection, or one that does not move the deadline, is not taken", async () => {
	for (const bad of [{ connectionId: "other" }, { deadlineAt: 30 * MIN }, { env: {} }]) {
		const h = harness({ forge: null, subscriptions: [SNAP], extend: async (snap, { deadlineAt }) => ({ ...snap, generation: 4, deadlineAt, env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-x" }, ...bad }) });
		await h.at(25 * MIN);
		assert.equal(h.writes.length, 0, JSON.stringify(bad));
	}
});

test("an oversized opaque replacement cannot advance delivery, and the old lease still stops the job", async () => {
	const snapshot = { ...SNAP, provider: "openai", env: { OPENAI_API_KEY: "original.opaque.access" } };
	const oversized = "a".repeat(4097);
	const h = harness({ forge: null, subscriptions: [snapshot], extend: async (snap, { deadlineAt }) => ({ ...snap, generation: 4, deadlineAt, env: { OPENAI_API_KEY: oversized } }) });
	await h.at(25 * MIN);
	assert.equal(h.writes.length, 0);
	assert.deepEqual(h.r.state.delivered.subscriptions, [snapshot.deadlineAt]);
	assert.equal(h.r.state.subscriptions[0].env.OPENAI_API_KEY, snapshot.env.OPENAI_API_KEY);
	assert.equal(h.r.state.failures, 1);
	await h.at(28 * MIN);
	assert.deepEqual(h.stops, ["subscription"]);
	assert.ok(!JSON.stringify(h.logs).includes(oversized));
});

test("replacement token shapes and integer bounds cannot publish a drop the runner refuses", async () => {
	for (const token of ["short", "a".repeat(4097), "contains space", "has\nnewline", "nonascii-é"]) {
		const h = harness({ mint: async () => ({ token, expiresAt: 2 * HOUR }) });
		await h.at(50 * MIN);
		assert.equal(h.writes.length, 0);
		assert.equal(h.r.state.delivered.forge, HOUR);
	}
	for (const bad of [
		{ generation: -1 }, { generation: 2 }, { generation: 3.5 }, { generation: Number.MAX_SAFE_INTEGER + 1 },
		{ expiresAt: NaN }, { expiresAt: Number.MAX_SAFE_INTEGER + 1 }, { expiresAt: 40 * MIN },
		{ env: { ANTHROPIC_OAUTH_TOKEN: "not-a-subscription" } }, { env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat has-space" } },
		{ env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat".padEnd(4097, "x") } },
	]) {
		const h = harness({ forge: null, subscriptions: [SNAP], extend: async (snap, { deadlineAt }) => ({ ...snap, generation: 4, deadlineAt, ...bad }) });
		await h.at(25 * MIN);
		assert.equal(h.writes.length, 0, JSON.stringify(bad));
		assert.deepEqual(h.r.state.delivered.subscriptions, [SNAP.deadlineAt]);
	}
	const openai = { ...SNAP, provider: "openai", env: { OPENAI_API_KEY: "original.opaque.access" } };
	const h = harness({ forge: null, subscriptions: [openai], extend: async (snap, { deadlineAt }) => ({ ...snap, deadlineAt, env: { OPENAI_API_KEY: "sk-paid-api-key" } }) });
	await h.at(25 * MIN);
	assert.equal(h.writes.length, 0);
});

test("accepted boundary tokens parse in the runner and apply to its real subscription guard", async () => {
	for (const token of ["a".repeat(8), "a".repeat(4096), Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join("")]) {
		const h = harness({ mint: async () => ({ token, expiresAt: 2 * HOUR }) });
		await h.at(50 * MIN);
		assert.equal(h.writes.length, 1);
		assert.equal(parseCredentialDrop(JSON.stringify(h.writes[0])).forge.token, token);
	}
	for (const [provider, variable, tokens] of [
		["openai", "OPENAI_API_KEY", ["a".repeat(8), "a".repeat(4096), "opaque._~+/-=token"]],
		["anthropic", "ANTHROPIC_OAUTH_TOKEN", ["sk-ant-oat", "sk-ant-oat".padEnd(4096, "x")]],
	]) {
		for (const token of tokens) {
			const snapshot = { ...SNAP, provider, connectionId: "a".repeat(64), env: { [variable]: provider === "openai" ? "original.opaque.access" : SNAP.env.ANTHROPIC_OAUTH_TOKEN } };
			const h = harness({ forge: null, subscriptions: [snapshot], extend: async (snap, { deadlineAt }) => ({ ...snap, generation: Number.MAX_SAFE_INTEGER, deadlineAt, env: { [variable]: token } }) });
			await h.at(25 * MIN);
			assert.equal(h.writes.length, 1);
			const drop = parseCredentialDrop(JSON.stringify(h.writes[0]));
			assert.ok(drop);
			class Runtime { getAuth() {} prepareRequest() {} }
			const guard = installSubscriptionCredentials({ ModelRuntime: Runtime, entries: [{ ...snapshot }], env: snapshot.env, now: () => h.t });
			try { assert.equal(guard.refresh(drop.subscriptions[0]), true); }
			finally { guard.uninstall(); }
		}
	}
});

test("an invalid unchanged subscription prevents the whole drop from claiming delivery", async () => {
	for (const bad of [{ connectionId: "invalid/id" }, { generation: undefined }, { env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat".padEnd(4097, "x") } }]) {
		const h = harness({ subscriptions: [{ ...SNAP, deadlineAt: 90 * MIN, ...bad }] });
		await h.at(50 * MIN);
		assert.equal(h.writes.length, 0);
		assert.equal(h.r.state.delivered.forge, HOUR);
		await h.at(HOUR - CREDENTIAL_STOP_BEFORE_MS);
		assert.deepEqual(h.stops, ["forge-token"]);
	}
});

test("the drop folder is made fresh and owner-only beside the job directory, written atomically, and removed", () => {
	const root = tempDir("cred-folder-");
	const jobDir = join(root, "job-abc");
	fs.mkdirSync(jobDir);
	fs.mkdirSync(`${jobDir}${CREDENTIALS_DIR_SUFFIX}`);
	fs.writeFileSync(join(`${jobDir}${CREDENTIALS_DIR_SUFFIX}`, "stale.json"), "old");
	const dir = makeCredentialsDir(jobDir);
	assert.equal(dir, `${jobDir}${CREDENTIALS_DIR_SUFFIX}`);
	assert.deepEqual(fs.readdirSync(dir), [], "a crashed attempt's leftover is gone");
	assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
	writeCredentialDrop(dir, { v: 1, seq: 1, forge: { token: "ghs_abcdefgh" }, subscriptions: [] });
	assert.deepEqual(fs.readdirSync(dir), [CREDENTIALS_FILE], "no temp file left");
	assert.equal(fs.statSync(join(dir, CREDENTIALS_FILE)).mode & 0o777, 0o444);
	writeCredentialDrop(dir, { v: 1, seq: 2, forge: { token: "ghs_abcdefgh2" }, subscriptions: [] });
	assert.equal(JSON.parse(fs.readFileSync(join(dir, CREDENTIALS_FILE), "utf8")).seq, 2, "a later drop replaces it");
	removeCredentialsDir(dir);
	assert.equal(fs.existsSync(dir), false);
	assert.equal(makeCredentialsDir(""), null);
});

test("issue #1567: a frozen job's credentials are not renewed and stop nothing; before its thaw it has a new token, and one that cannot be had or handed over keeps it frozen", async () => {
	const h = harness({ subscriptions: [{ ...SNAP, deadlineAt: 40 * MIN }] });
	h.r.suspend();
	await h.at(5 * HOUR);
	assert.deepEqual([h.writes.length, h.mints, h.extends, h.stops], [0, 0, 0, []]);
	assert.equal(await h.r.resume(), true);
	assert.deepEqual([h.mints, h.extends], [1, 1]);
	assert.deepEqual([h.writes.at(-1).forge.token, h.writes.at(-1).subscriptions.length], ["ghs_renewed_1", 1]);
	await h.at(5 * HOUR + 25 * MIN);
	assert.equal(h.extends, 2, "and the checks go on");
	const young = harness({ subscriptions: [SNAP] });
	young.r.suspend();
	young.t = 5 * MIN;
	assert.equal(await young.r.resume(), true);
	assert.deepEqual([young.mints, young.extends], [1, 0], "always a new token, a lease only near its end");
	const down = harness({ mint: async () => Promise.reject(new Error("down")) });
	down.r.suspend();
	down.t = 50 * MIN;
	assert.equal(await down.r.resume(), false);
	await down.at(5 * HOUR);
	assert.deepEqual(down.stops, [], "still suspended: it is not thawed");
	const unwritten = harness();
	unwritten.r.suspend();
	unwritten.failWrites = true;
	assert.equal(await unwritten.r.resume(), false);
});

test("issue #1567: a run that slept starts its next container with a new forge token and no lease near its end, and with none where one is not to be had", async () => {
	const t = 5 * HOUR;
	const forge = { expiresAt: HOUR, mint: async () => ({ token: "ghs_after_sleep", expiresAt: t + HOUR }) };
	const extend = async (lease, { deadlineAt }) => ({ ...lease, generation: 4, deadlineAt, expiresAt: deadlineAt + HOUR, env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-after-sleep" } });
	const now = () => t;
	const got = await renewedForStart({ forge, subscriptions: [SNAP], extend }, { now });
	assert.deepEqual([got.token, got.refresh.forge.expiresAt, got.refresh.subscriptions[0].env.ANTHROPIC_OAUTH_TOKEN, got.refresh.subscriptions[0].deadlineAt], ["ghs_after_sleep", t + HOUR, "sk-ant-oat-after-sleep", t + 30 * MIN]);
	const young = { ...SNAP, deadlineAt: t + 25 * MIN, expiresAt: t + HOUR };
	const kept = await renewedForStart({ forge: null, subscriptions: [young], extend: async () => assert.fail("it is young") }, { now });
	assert.deepEqual([kept.token, kept.refresh.subscriptions], [undefined, [young]]);
	for (const bad of [
		{ forge: { ...forge, mint: async () => { throw new Error("down"); } }, subscriptions: [], extend },
		{ forge: { ...forge, mint: async () => ({ token: "ghs_after_sleep", expiresAt: t }) }, subscriptions: [], extend },
		{ forge: null, subscriptions: [SNAP], extend: async () => null },
		{ forge: null, subscriptions: [SNAP], extend: async (lease, at) => ({ ...(await extend(lease, at)), connectionId: "another" }) },
	]) await assert.rejects(renewedForStart(bad, { now }));
	await assert.rejects(renewedForStart({ forge: { ...forge, mint: () => new Promise((resolve) => setTimeout(resolve, 200)) }, subscriptions: [], extend }, { now, renewalTimeout: () => AbortSignal.timeout(5) }), /too long/);
});

// ── Issue #1264: the access tokens of MCP servers the host is signed in to ───────────────────────────────────────────────

const GRANT = { server: "notion", binding: "b1", generation: 4, expiresAt: 60 * MIN, renewAt: 50 * MIN, token: "notion-token-4" };
const later = (n, more = {}) => ({ ...GRANT, generation: n, expiresAt: (60 + (n - 4) * 60) * MIN, renewAt: (50 + (n - 4) * 60) * MIN, token: `notion-token-${n}`, ...more });

test("an MCP server's token is renewed when it is due, a sibling's renewal is delivered without one, and a job without a server writes the drop it always did (#1264)", async () => {
	const asked = [];
	let held = GRANT;
	const h = harness({ forge: null, mcp: [GRANT], mcpCurrent: async (grant, { renew }) => { asked.push([h.t, grant.generation, renew]); if (renew) held = later(5); return held; } });
	await h.at(49 * MIN);
	assert.deepEqual(h.writes, [], "what the host holds is what the job has");
	await h.at(50 * MIN);
	assert.deepEqual(h.writes, [{ v: 1, seq: 1, forge: null, subscriptions: [], mcp: [{ server: "notion", expiresAt: 120 * MIN, token: "notion-token-5" }] }]);
	assert.deepEqual(parseCredentialDrop(JSON.stringify(h.writes[0])).mcp, [{ server: "notion", token: "notion-token-5" }], "the runner reads it");
	held = later(6);
	await h.at(60 * MIN);
	assert.equal(h.writes[1].mcp[0].token, "notion-token-6", "another job's renewal");
	assert.deepEqual(asked, [[49 * MIN, 4, false], [50 * MIN, 4, true], [60 * MIN, 5, false]]);
	assert.deepEqual(h.stops, []);
	assert.ok(!JSON.stringify(h.logs).includes("notion-token"), "no value is logged");
	const plain = harness();
	await plain.at(46 * MIN);
	assert.deepEqual(Object.keys(plain.writes[0]), ["v", "seq", "forge", "subscriptions"]);
});

test("signed out during a run: the job keeps the token it has and is stopped two minutes before that ends, not sooner (#1264)", async () => {
	const h = harness({ forge: null, mcp: [GRANT], mcpCurrent: async () => null });
	await h.at(30 * MIN);
	assert.equal(h.r.state.failures, 0, "nothing was due, so nothing failed");
	await h.at(52 * MIN);
	assert.equal(h.r.state.failures, 1);
	h.t = 58 * MIN - 1;
	h.r.checkExpiry();
	assert.deepEqual(h.stops, []);
	h.t = 58 * MIN;
	h.r.checkExpiry();
	assert.deepEqual(h.stops, ["mcp-sign-in"]);
	assert.deepEqual(h.writes, []);
});

test("a token without an end stops no job, and a new sign-in to the same server still reaches it (#1264)", async () => {
	const endless = { ...GRANT, expiresAt: null, renewAt: null };
	let held = endless;
	const h = harness({ forge: null, mcp: [endless], mcpCurrent: async (_grant, { renew }) => { assert.equal(renew, false); return held; } });
	await h.at(400 * HOUR);
	assert.deepEqual([h.writes, h.stops], [[], []]);
	held = { ...endless, generation: 5, token: "notion-token-5" };
	await h.at(401 * HOUR);
	assert.deepEqual(h.writes[0].mcp, [{ server: "notion", expiresAt: null, token: "notion-token-5" }]);
});

test("a server's token over a wait: frozen, nothing is asked and nothing stops the job; before the thaw it is the one the host holds, renewed where it is due (#1264, #1567)", async () => {
	const asked = [];
	const waits = (held, more = {}) => harness({ forge: null, mcp: [GRANT], timers: { setInterval: () => ({}), clearInterval: () => {} }, mcpCurrent: async (grant, { renew }) => (asked.push([grant.generation, renew]), held(renew)), ...more });
	const past = waits((renew) => (renew ? { ...later(5), expiresAt: 25 * HOUR, renewAt: 24.8 * HOUR } : null));
	past.r.suspend();
	await past.at(24 * HOUR);
	past.r.checkExpiry();
	assert.deepEqual([asked, past.writes, past.stops], [[], [], []], "it ran out 23 hours ago, and nothing in the job runs");
	assert.equal(await past.r.resume(), true);
	assert.deepEqual([asked, past.writes.at(-1).mcp[0].token], [[[4, true]], "notion-token-5"]);
	await past.at(24 * HOUR + 1 * MIN);
	assert.deepEqual([asked.at(-1), past.stops], [[5, false], []], "and the checks go on");
	// Signed in again while it waited, with a token that was not due: the watch's word was for nobody then.
	let tell;
	let now = GRANT;
	const again = waits(() => now, { mcpWatch: (_grant, changed) => void (tell = changed) });
	again.r.start();
	await new Promise((resolve) => setImmediate(resolve));
	again.r.suspend();
	now = later(5);
	tell();
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(again.writes, []);
	assert.equal(await again.r.resume(), true);
	assert.equal(again.writes.at(-1).mcp[0].token, "notion-token-5");
	// Signed out: what still serves is what the job has, as for one that runs; what ran out keeps it frozen.
	const out = waits(() => null);
	out.r.suspend();
	out.t = 30 * MIN;
	assert.equal(await out.r.resume(), true);
	out.r.suspend();
	out.t = 59 * MIN;
	assert.equal(await out.r.resume(), false);
	assert.deepEqual([out.writes, out.stops], [[], []]);
	const endless = harness({ forge: null, mcp: [{ ...GRANT, expiresAt: null, renewAt: null }], mcpCurrent: async () => null });
	endless.r.suspend();
	endless.t = 40 * HOUR;
	assert.equal(await endless.r.resume(), true);
});

test("what is not this server's newer, usable grant is never handed over (#1264)", async () => {
	for (const wrong of [later(5, { server: "linear" }), later(5, { binding: "b2" }), later(5, { token: "with a space" }), later(5, { token: "t".repeat(4097) }), later(5, { expiresAt: 51 * MIN }), later(3)]) {
		const h = harness({ forge: null, mcp: [GRANT], mcpCurrent: async () => wrong });
		await h.at(50 * MIN);
		assert.deepEqual(h.writes, [], JSON.stringify(wrong).slice(0, 120));
	}
});

test("a sign-in's change is delivered at the watch's word, one that arrives during a renewal is read after it, and the watch ends with the job (#1264)", async () => {
	let changed;
	let held = GRANT;
	let ended = 0;
	let hold = null;
	const h = harness({ forge: null, mcp: [GRANT], timers: { setInterval: () => ({}), clearInterval: () => {} }, mcpWatch: (grant, tell) => { assert.equal(grant.server, "notion"); changed = tell; return () => { ended += 1; }; }, mcpCurrent: async () => { const now = held; if (hold) await hold; return now; } });
	const settle = () => new Promise((resolve) => setImmediate(resolve));
	h.r.start();
	await settle();
	held = later(5);
	changed();
	await settle();
	assert.equal(h.writes.at(-1).mcp[0].token, "notion-token-5");
	let release;
	hold = new Promise((resolve) => { release = resolve; });
	held = later(6);
	changed();
	await settle();
	held = later(7);
	changed();
	release();
	hold = null;
	for (let i = 0; i < 4; i++) await settle();
	assert.equal(h.writes.at(-1).mcp[0].token, "notion-token-7");
	h.r.stop();
	assert.equal(ended, 1);
	held = later(8);
	changed();
	await settle();
	assert.equal(h.writes.at(-1).mcp[0].token, "notion-token-7", "nothing after the job ended");
});
