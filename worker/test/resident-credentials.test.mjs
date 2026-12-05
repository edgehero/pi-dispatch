import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { CREDENTIAL_CHECK_MS, CREDENTIAL_STOP_BEFORE_MS, FORGE_RENEW_BEFORE_MS, credentialDropTokenAllowed } from "../src/credential-refresh.mjs";
import { GITHUB_TOKEN_REVOKE_URL, RESIDENT_REVOKE_BOUND_MS, heldByWorker, makeResidentCredentials, ownForgeVariables, renewableResolverEnv, revokeInstallationToken, stageResidentSecretFiles } from "../src/resident-credentials.mjs";
import { INSTALLATION_TOKEN_RE, RENEWABLE_MAX_AHEAD_MS, RENEWABLE_REFUSALS, judgeRenewableAnswer, parseRenewableProfiles } from "../src/secret-profiles.mjs";
import { validateResidents } from "../src/residents.mjs";

// A writer resident's credentials (issue #1136, INT-CREDENTIAL-DROP, CONST-TOKEN-SCOPED-PER-JOB): the renewable profile's
// answer and its 65-minute rule, the resolver run without pi-dispatch's own forge credentials, the drop's shape and
// seq, renewal on the refresher's cadence, the withdrawal (forge null at seq + 1, then the revocation with the token
// itself, through an injected transport: no test reaches GitHub) and the file secrets. Every clock is injected.

const T0 = Date.parse("2026-11-30T12:00:00.000Z");
const IMAGE = `ghcr.io/acme/labeler@sha256:${"b".repeat(64)}`;
const iso = (ms) => new Date(ms).toISOString();
const answer = (token, at) => `${JSON.stringify({ token, expiresAt: iso(at) })}\n`;
const writer = (over = {}) => validateResidents({ labeler: { purpose: "label issues", image: IMAGE, command: "/label --watch", folder: "/srv/labeler", worker: "mini2", venue: "local", forge: { profile: "acme-labeler-app", host: "github.com" }, ...over } }, "triggers.json").labeler;

/**
 * A fake resolver spawn: `reply(reference, env)` answers `{ code, stdout }` for each call, recorded in `calls` with its
 * argv and environment. The child is what `runResolver` reads: stdout and stderr streams, then `close` with the code.
 */
function resolverSpawn(reply, calls = []) {
	return (path, args, opts) => {
		calls.push({ path, args, env: opts.env, shell: opts.shell });
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		const { code = 0, stdout = "" } = reply(args[0], opts.env) ?? {};
		setImmediate(() => {
			if (stdout) child.stdout.emit("data", Buffer.from(stdout));
			child.emit("close", code);
		});
		return child;
	};
}

/** Waits for `cond()` within `ms`, turning the event loop between looks. */
async function until(cond, ms = 2_000) {
	const end = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > end) throw new Error("timed out waiting");
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

/** A credentials seam over fakes: one resolver, one revocation transport, one audit, the clock in `h.t`. */
function seam({ reply, revoke, residentsDir = tempDir("resident-creds-"), profiles = { "acme-labeler-app": "/opt/resolvers/acme" }, hostEnv = {}, isOwnToken, resolveSecrets = null, revokeBoundMs } = {}) {
	const h = { t: T0, spawned: [], revoked: [], audit: [], logs: [], ticks: [], residentsDir };
	h.c = makeResidentCredentials({
		residentsDir,
		profiles,
		resolveSecrets,
		hostEnv,
		...(isOwnToken ? { isOwnToken } : {}),
		spawnFn: resolverSpawn(reply, h.spawned),
		realExecutablePath: (p) => p,
		revoke: revoke ?? (async (token) => (h.revoked.push(token), { ok: true, status: 204 })),
		audit: { append: (row) => h.audit.push(row) },
		host: "mini2",
		now: () => h.t,
		timers: { setInterval: (fn) => (h.ticks.push(fn), h.ticks.length), clearInterval: () => {} },
		...(revokeBoundMs ? { revokeBoundMs } : {}),
		log: (event, fields) => h.logs.push([event, fields]),
	});
	h.drop = () => JSON.parse(fs.readFileSync(join(residentsDir, "labeler", "credentials", "current.json"), "utf8"));
	return h;
}

test("judgeRenewableAnswer takes an installation token at most 65 minutes ahead, and refuses the rest by a closed word (#1136)", () => {
	const token = "ghs_abcdefghijklmnopqrstuvwxyz0123456789";
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + 60 * 60_000), { now: T0 }), { token, expiresAt: T0 + 60 * 60_000 });
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + RENEWABLE_MAX_AHEAD_MS), { now: T0 }).token, token, "65 minutes exactly is still an hour's token and five minutes of clocks");
	assert.equal(RENEWABLE_MAX_AHEAD_MS, 65 * 60_000);
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + RENEWABLE_MAX_AHEAD_MS + 1_000), { now: T0 }), { refused: "too-far" }, "past 65 minutes is not an installation token's hour");
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + 24 * 3_600_000), { now: T0 }), { refused: "too-far" });
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0), { now: T0 }), { refused: "expired" }, "one that runs out now");
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 - 1_000), { now: T0 }), { refused: "expired" });
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + 60_000), { now: T0, minLeftMs: CREDENTIAL_STOP_BEFORE_MS }), { refused: "expired" }, "inside the stop margin it would be stopped on at once");
	assert.deepEqual(judgeRenewableAnswer(answer(token, T0 + 5 * 60_000), { now: T0, minLeftMs: CREDENTIAL_STOP_BEFORE_MS }).token, token);
	// The drop's own grammar holds every token taken here.
	assert.ok(INSTALLATION_TOKEN_RE.test(token) && credentialDropTokenAllowed(token));
	assert.deepEqual([...RENEWABLE_REFUSALS], ["malformed", "not-installation", "expired", "too-far", "own-token"]);
});

test("judgeRenewableAnswer: every malformed answer is refused as malformed, never read in part (#1136)", () => {
	const good = { token: "ghs_abcdefghijklmnopqrstuvwxyz0123456789", expiresAt: iso(T0 + 30 * 60_000) };
	const malformed = [
		"",
		"ghs_abcdefghijklmnopqrstuvwxyz0123456789",
		"not json",
		"[]",
		"null",
		JSON.stringify([good]),
		JSON.stringify({ token: good.token }),
		JSON.stringify({ expiresAt: good.expiresAt }),
		JSON.stringify({ ...good, scope: "all" }),
		JSON.stringify({ ...good, token: 7 }),
		JSON.stringify({ ...good, token: "ghs_short" }).replace("ghs_short", "ghs"),
		JSON.stringify({ ...good, token: `ghs_${"a".repeat(5000)}` }),
		JSON.stringify({ ...good, token: "ghs_with space inside" }),
		JSON.stringify({ ...good, expiresAt: T0 + 30 * 60_000 }),
		JSON.stringify({ ...good, expiresAt: "2026-11-30T12:30:00+00:00" }),
		JSON.stringify({ ...good, expiresAt: "2026-11-30 12:30:00Z" }),
		JSON.stringify({ ...good, expiresAt: "2026-13-45T12:30:00Z" }),
		`${JSON.stringify(good)}\n${JSON.stringify(good)}`,
	];
	for (const text of malformed) assert.deepEqual(judgeRenewableAnswer(text, { now: T0 }), { refused: "malformed" }, text.slice(0, 80));
	for (const token of ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "github_pat_11ABCDEFG0123456789", "gho_abcdefghijklmnopqrstuvwxyz0123", "ghu_abcdefghijklmnopqrstuvwxyz0123", "abcdefghijklmnop"]) {
		assert.deepEqual(judgeRenewableAnswer(JSON.stringify({ ...good, token }), { now: T0 }), { refused: "not-installation" }, token);
	}
	assert.deepEqual(judgeRenewableAnswer(JSON.stringify(good), { now: T0, isOwnToken: (t) => t === good.token }), { refused: "own-token" });
	assert.deepEqual(judgeRenewableAnswer(JSON.stringify(good), { now: T0, isOwnToken: () => { throw new Error("auth not resolved"); } }), { refused: "own-token" }, "a question that could not be answered never takes the token");
	assert.equal(judgeRenewableAnswer(`${JSON.stringify(good)}\n`, { now: T0 }).token, good.token, "the one trailing newline a CLI prints");
});

test("PI_RENEWABLE_PROFILES: name:/absolute/path pairs, each refused loud when malformed (#1136)", () => {
	assert.deepEqual(parseRenewableProfiles(undefined), {});
	assert.deepEqual(parseRenewableProfiles("  "), {});
	assert.deepEqual({ ...parseRenewableProfiles("acme-labeler-app:/opt/r/acme, other.app:/opt/r/other,") }, { "acme-labeler-app": "/opt/r/acme", "other.app": "/opt/r/other" });
	const proto = parseRenewableProfiles("__proto__:/opt/r/p");
	assert.equal(Object.hasOwn(proto, "__proto__") && proto.__proto__, "/opt/r/p", "an own property, never the prototype");
	for (const bad of ["noPath", ":/opt/x", "a b:/opt/x", "a:relative/x", "a:/x,a:/y", `${"a".repeat(65)}:/opt/x`]) {
		assert.throws(() => parseRenewableProfiles(bad), (e) => e.piDispatchConfig === true && /PI_RENEWABLE_PROFILES/.test(e.message), bad);
	}
});

test("a renewable resolver runs without pi-dispatch's own forge credentials, and a token equal to one of them is pi-dispatch's own (#1136)", () => {
	const hostEnv = { PATH: "/usr/bin", OP_SERVICE_ACCOUNT_TOKEN: "ops_test", GITHUB_APP_ID: "1", GITHUB_APP_INSTALLATION_ID: "2", GITHUB_APP_PRIVATE_KEY: "pem", github_app_private_key_path: "/k.pem", GH_TOKEN: "ghs_own_minted_token_123", GITHUB_TOKEN: "x", GITLAB_TOKEN: "y", FORGEJO_TOKEN: "z", FORGEJO_PERMISSION_TOKEN: "w", GITHUB_PAT: "p", GITHUB_PAT_VAR: "MY_PAT", MY_PAT: "ghp_test_pat_value", VALKEY_PASSWORD: "v" };
	const env = renewableResolverEnv(hostEnv);
	assert.deepEqual(Object.keys(env).sort(), ["GITHUB_PAT_VAR", "OP_SERVICE_ACCOUNT_TOKEN", "PATH"], "the vault's own credential stays; the App key, every forge token and the named PAT go, in any case");
	assert.ok(ownForgeVariables(hostEnv).has("MY_PAT"));
	assert.equal(heldByWorker("ghs_own_minted_token_123", hostEnv), true);
	assert.equal(heldByWorker("ghp_test_pat_value", hostEnv), true);
	assert.equal(heldByWorker("ops_test", hostEnv), false, "a value of another variable is not a forge credential");
});

test("the revocation is GitHub's DELETE /installation/token, asked with the token itself, through the injected transport (#1136)", async () => {
	const asked = [];
	const fetchFn = (status) => async (url, init) => (asked.push({ url, init }), { status, body: { cancel: async () => {} } });
	assert.deepEqual(await revokeInstallationToken("ghs_revoke_me_0123456789", { fetchFn: fetchFn(204) }), { ok: true, status: 204 });
	assert.equal(asked[0].url, GITHUB_TOKEN_REVOKE_URL);
	assert.equal(GITHUB_TOKEN_REVOKE_URL, "https://api.github.com/installation/token");
	assert.equal(asked[0].init.method, "DELETE");
	assert.equal(asked[0].init.headers.authorization, "Bearer ghs_revoke_me_0123456789", "the token revokes itself: no App key is used");
	assert.ok(asked[0].init.signal instanceof AbortSignal, "bounded");
	assert.deepEqual(await revokeInstallationToken("ghs_revoke_me_0123456789", { fetchFn: fetchFn(401) }), { ok: true, status: 401 }, "a token GitHub no longer takes is what a revocation is for");
	assert.deepEqual(await revokeInstallationToken("ghs_revoke_me_0123456789", { fetchFn: fetchFn(500) }), { ok: false, status: 500 });
	assert.deepEqual(await revokeInstallationToken("ghs_revoke_me_0123456789", { fetchFn: async () => { throw new TypeError("fetch failed"); } }), { ok: false, status: null, why: "unreachable" });
});

test("prepare: the token from the renewable resolver (the resident's name its one argument), a fresh 0700 drop folder, the profile's name (#1136)", async () => {
	const token = "ghs_first_token_0123456789";
	const h = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), hostEnv: { PATH: "/usr/bin", GITHUB_APP_PRIVATE_KEY: "pem", GH_TOKEN: "ghs_pi_dispatch_own" } });
	// A drop a crashed container left is gone before this one's folder is made.
	fs.mkdirSync(join(h.residentsDir, "labeler", "credentials"), { recursive: true });
	fs.writeFileSync(join(h.residentsDir, "labeler", "credentials", "stale"), "x");
	assert.deepEqual(await h.c.prepare(writer()), { token, names: ["acme-labeler-app"] });
	assert.equal(h.spawned.length, 1);
	assert.deepEqual(h.spawned[0].args, ["labeler"]);
	assert.equal(h.spawned[0].path, "/opt/resolvers/acme");
	assert.equal(h.spawned[0].shell, false);
	assert.deepEqual(Object.keys(h.spawned[0].env), ["PATH"], "the resolver never sees pi-dispatch's own App key or token");
	const dir = join(h.residentsDir, "labeler", "credentials");
	assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
	assert.deepEqual(fs.readdirSync(dir), [], "no drop until a renewal or a withdrawal: the first token is in the container's env");
	assert.equal(h.c.held("labeler"), true);
});

test("prepare refuses by closed words: an undeclared profile, a resolver that cannot answer, exit 2, and every answer the rule refuses (#1136)", async () => {
	const token = "ghs_first_token_0123456789";
	const cases = [
		[{ profiles: {} }, () => ({ stdout: answer(token, T0 + 60 * 60_000) }), "forge-profile-unknown"],
		[{}, () => ({ code: 1 }), "forge-resolver-unreachable"],
		[{}, () => ({ code: 7 }), "forge-resolver-unreachable"],
		[{}, () => ({ code: 2 }), "forge-token-refused"],
		[{}, () => ({ stdout: "" }), "forge-token-refused"],
		[{}, () => ({ stdout: answer(token, T0 + 66 * 60_000) }), "forge-token-refused"],
		[{}, () => ({ stdout: answer(token, T0 + 60_000) }), "forge-token-refused"],
		[{}, () => ({ stdout: answer("ghp_classic_pat_0123456789", T0 + 60 * 60_000) }), "forge-token-refused"],
		[{}, () => ({ stdout: "{\"token\":\"ghs_x" }), "forge-token-refused"],
		[{ hostEnv: { GH_TOKEN: token } }, () => ({ stdout: answer(token, T0 + 60 * 60_000) }), "forge-token-refused"],
		[{ isOwnToken: (t) => t === token }, () => ({ stdout: answer(token, T0 + 60 * 60_000) }), "forge-token-refused"],
	];
	for (const [over, reply, reason] of cases) {
		const h = seam({ reply, ...over });
		assert.deepEqual(await h.c.prepare(writer()), { refused: reason }, `${reason} ${JSON.stringify(over)}`);
		assert.equal(h.c.held("labeler"), false);
		assert.deepEqual(h.revoked, [], "no token was taken, so none is revoked");
		assert.ok(h.logs.some(([event, f]) => event === "resident_forge_refused" && f.reason === reason && !JSON.stringify(f).includes(token)), "said by its closed word, never the token");
	}
	const tooFar = seam({ reply: () => ({ stdout: answer(token, T0 + 70 * 60_000) }) });
	await tooFar.c.prepare(writer());
	assert.deepEqual(tooFar.logs.find(([event]) => event === "resident_forge_refused")[1].why, "too-far");
});

test("renewal on the refresher's cadence: nothing before 15 minutes from expiry, then the drop's v1 shape at seq 1, by rename, audited (#1136)", async () => {
	const tokens = ["ghs_first_token_0123456789", "ghs_second_token_0123456789"];
	let asked = 0;
	const h = seam({ reply: () => ({ stdout: answer(tokens[asked++] ?? "ghs_more_token_0123456789", h.t + 60 * 60_000) }) });
	await h.c.prepare(writer());
	assert.equal(h.c.arm("labeler", { segment: 4, generation: 9, onExpired: () => h.logs.push(["expired"]) }), true);
	assert.equal(h.ticks.length, 1, "one check timer, the refresher's own");
	h.t = T0 + 60 * 60_000 - FORGE_RENEW_BEFORE_MS - CREDENTIAL_CHECK_MS;
	await h.ticks[0]();
	assert.equal(h.spawned.length, 1, "a check before the renewal is due asks nothing");
	h.t = T0 + 60 * 60_000 - FORGE_RENEW_BEFORE_MS;
	h.ticks[0]();
	const file = join(h.residentsDir, "labeler", "credentials", "current.json");
	await until(() => fs.existsSync(file));
	assert.deepEqual(h.drop(), { v: 1, seq: 1, forge: { token: tokens[1] }, subscriptions: [] });
	assert.equal(fs.statSync(file).mode & 0o777, 0o444, "the job's drop: a 0444 file renamed over current.json");
	assert.deepEqual(fs.readdirSync(join(h.residentsDir, "labeler", "credentials")), ["current.json"], "no temp file is left");
	assert.deepEqual(h.audit, [{ event: "renewal", name: "labeler", by: "mini2", segment: 4, generation: 9 }]);
	assert.ok(h.logs.some(([event, f]) => event === "credential_renewed" && f.resident === "labeler" && f.seq === 1));
});

test("withdrawal: forge null at seq + 1 BEFORE the revocation, then every live token revoked with itself, audited (#1136)", async () => {
	const tokens = ["ghs_first_token_0123456789", "ghs_second_token_0123456789"];
	let asked = 0;
	const order = [];
	const residentsDir = tempDir("resident-creds-");
	const dropNow = () => JSON.parse(fs.readFileSync(join(residentsDir, "labeler", "credentials", "current.json"), "utf8"));
	const h = seam({ residentsDir, reply: () => ({ stdout: answer(tokens[asked++], h.t + 60 * 60_000) }), revoke: async (token) => (order.push(["revoke", token, dropNow().forge]), { ok: true, status: 204 }) });
	await h.c.prepare(writer());
	h.c.arm("labeler", { segment: 2, generation: 3 });
	h.t = T0 + 46 * 60_000;
	h.ticks[0]();
	await until(() => fs.existsSync(join(residentsDir, "labeler", "credentials", "current.json")));
	assert.equal(h.drop().seq, 1);
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: true, revoked: true });
	assert.deepEqual(h.drop(), { v: 1, seq: 2, forge: null, subscriptions: [] }, "the next seq, so the runner applies it and removes GH_TOKEN and GITHUB_TOKEN");
	assert.deepEqual(order, [["revoke", tokens[0], null], ["revoke", tokens[1], null]], "the drop said null before either token was revoked; both tokens are still live, so both go");
	assert.deepEqual(h.audit.at(-1), { event: "withdrawal", name: "labeler", by: "mini2", reason: "revoked", segment: 2, generation: 3 });
	assert.equal(h.c.held("labeler"), false);
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: false, revoked: null }, "a second withdrawal does nothing");
	// A check after the withdrawal, when the renewed token would be due again, publishes nothing: the refresher was
	// stopped first, so the drop stays withdrawn.
	h.t = T0 + 46 * 60_000 + 60 * 60_000 - FORGE_RENEW_BEFORE_MS;
	h.ticks[0]();
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(h.drop(), { v: 1, seq: 2, forge: null, subscriptions: [] });
	assert.equal(h.spawned.length, 2, "and the resolver is not asked again");
	h.c.remove("labeler");
	assert.equal(fs.existsSync(join(residentsDir, "labeler", "credentials")), false, "the folder goes once the container is gone");
});

test("withdrawal before any renewal is seq 1; a revocation that fails or hangs is audited revoke-failed and the stop is never held up past the bound (#1136)", async () => {
	const token = "ghs_first_token_0123456789";
	const failing = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), revoke: async () => ({ ok: false, status: 500 }) });
	await failing.c.prepare(writer());
	failing.c.arm("labeler");
	assert.deepEqual(await failing.c.withdraw("labeler", { segment: 1, generation: 1 }), { withdrawn: true, revoked: false });
	assert.deepEqual(failing.drop(), { v: 1, seq: 1, forge: null, subscriptions: [] });
	assert.equal(failing.audit.at(-1).reason, "revoke-failed");
	assert.ok(failing.logs.some(([event, f]) => event === "resident_token_revoke_failed" && f.status === 500));
	const hung = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), revoke: () => new Promise(() => {}), revokeBoundMs: 30 });
	await hung.c.prepare(writer());
	const started = Date.now();
	assert.deepEqual(await hung.c.withdraw("labeler"), { withdrawn: true, revoked: false });
	assert.ok(Date.now() - started < 1_000, "bounded by the withdrawal's wait");
	assert.ok(hung.logs.some(([event]) => event === "resident_token_revoke_pending"));
	assert.equal(RESIDENT_REVOKE_BOUND_MS, 2_000);
});

test("a revocation GitHub answers 401 is audited rejected, never revoked: only a 204 revoked anything (#1136)", async () => {
	const token = "ghs_first_token_0123456789";
	const rejected = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), revoke: async () => ({ ok: true, status: 401 }) });
	await rejected.c.prepare(writer());
	rejected.c.arm("labeler");
	assert.deepEqual(await rejected.c.withdraw("labeler", { segment: 1, generation: 1 }), { withdrawn: true, revoked: false });
	assert.equal(rejected.audit.at(-1).reason, "rejected");
	assert.ok(!rejected.logs.some(([event]) => event === "resident_token_revoke_failed"), "not a failure either: the token is dead");
	// One 204 beside one 401 is still not every token revoked.
	const tokens = ["ghs_first_token_0123456789", "ghs_second_token_0123456789"];
	let asked = 0;
	const residentsDir = tempDir("resident-creds-");
	const mixed = seam({ residentsDir, reply: () => ({ stdout: answer(tokens[asked++], mixed.t + 60 * 60_000) }), revoke: async (t) => ({ ok: true, status: t === tokens[0] ? 204 : 401 }) });
	await mixed.c.prepare(writer());
	mixed.c.arm("labeler");
	mixed.t = T0 + 46 * 60_000;
	mixed.ticks[0]();
	await until(() => fs.existsSync(join(residentsDir, "labeler", "credentials", "current.json")));
	await mixed.c.withdraw("labeler");
	assert.equal(mixed.audit.at(-1).reason, "rejected");
	// A drop on disk with no session (a crashed worker's): its token answered 401, rejected too.
	const crashedDir = tempDir("resident-creds-");
	fs.mkdirSync(join(crashedDir, "labeler", "credentials"), { recursive: true });
	fs.writeFileSync(join(crashedDir, "labeler", "credentials", "current.json"), `${JSON.stringify({ v: 1, seq: 3, forge: { token: "ghs_renewed_before_crash_01" }, subscriptions: [] })}\n`);
	const disk = seam({ residentsDir: crashedDir, revoke: async () => ({ ok: true, status: 401 }) });
	assert.deepEqual(await disk.c.withdraw("labeler"), { withdrawn: true, revoked: false });
	assert.equal(disk.audit.at(-1).reason, "rejected");
});

test("a token that cannot be renewed before it runs out calls onExpired, the supervisor's stop (#1136)", async () => {
	let asked = 0;
	const expired = [];
	const h = seam({ reply: () => (asked++ === 0 ? { stdout: answer("ghs_first_token_0123456789", T0 + 60 * 60_000) } : { code: 1 }) });
	await h.c.prepare(writer());
	h.c.arm("labeler", { onExpired: (why) => expired.push(why) });
	h.t = T0 + 50 * 60_000;
	await h.ticks[0]();
	assert.deepEqual(expired, [], "a failed renewal with time left is tried again a minute later");
	h.t = T0 + 60 * 60_000 - CREDENTIAL_STOP_BEFORE_MS;
	await h.ticks[0]();
	assert.deepEqual(expired, ["credential-expired"]);
});

test("a withdrawal with no session in this process withdraws the drop on disk: its token revoked, or token-unknown with none (#1136)", async () => {
	const residentsDir = tempDir("resident-creds-");
	const dir = join(residentsDir, "labeler", "credentials");
	const h = seam({ residentsDir, reply: () => assert.fail("no resolver") });
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: false, revoked: null }, "no folder: nothing was handed on this host");
	assert.deepEqual(h.audit, []);
	fs.mkdirSync(dir, { recursive: true });
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: true, revoked: null }, "a folder with no drop: the starting token was never written down");
	assert.deepEqual(h.drop(), { v: 1, seq: 1, forge: null, subscriptions: [] });
	assert.equal(h.audit.at(-1).reason, "token-unknown");
	fs.rmSync(dir, { recursive: true });
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(join(dir, "current.json"), `${JSON.stringify({ v: 1, seq: 3, forge: { token: "ghs_renewed_before_crash_01" }, subscriptions: [] })}\n`);
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: true, revoked: true });
	assert.deepEqual(h.drop(), { v: 1, seq: 4, forge: null, subscriptions: [] });
	assert.deepEqual(h.revoked, ["ghs_renewed_before_crash_01"]);
	assert.deepEqual(await h.c.withdraw("labeler"), { withdrawn: false, revoked: null }, "a drop already withdrawn holds nothing");
});

test("file secrets: resolved by the job's resolver, held to its rule, staged 0700 and 0600, refused by the job's words; a refusal withdraws the token (#1136)", async () => {
	const token = "ghs_first_token_0123456789";
	const asked = [];
	const resolveSecrets = (answerOf) => async (job, opts) => (asked.push({ job, opts }), answerOf(job));
	const entry = writer({ secretFiles: { DEPLOY_KEY: "op://ci/deploy/key" } });
	const h = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), resolveSecrets: resolveSecrets(() => ({ ok: true, secrets: {}, secretFiles: { DEPLOY_KEY: "-----BEGIN KEY-----\nabc\n" } })) });
	assert.deepEqual(await h.c.prepare(entry), { token, names: ["acme-labeler-app"] });
	assert.deepEqual(asked[0].job, { secretFiles: { DEPLOY_KEY: "op://ci/deploy/key" } }, "the job's rule: the default profile, the entry's references");
	const dir = join(h.residentsDir, "labeler", "secret-files");
	assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
	assert.equal(fs.statSync(join(dir, "DEPLOY_KEY")).mode & 0o777, 0o600);
	assert.equal(fs.readFileSync(join(dir, "DEPLOY_KEY"), "utf8"), "-----BEGIN KEY-----\nabc\n", "the exact bytes, newlines kept");
	h.c.remove("labeler");
	assert.equal(fs.existsSync(dir), false);
	for (const [reply, reason] of [[{ profileUnknown: "default" }, "secret-profile-unknown"], [{ ambiguous: "default" }, "secret-profile-ambiguous"], [{ reserved: "DEPLOY_KEY" }, "secret-name-reserved"], [{ unresolved: "DEPLOY_KEY" }, "secret-unresolved"], [{ unreachable: "DEPLOY_KEY" }, "secret-resolver-unreachable"], [{ ok: true, secretFiles: { DEPLOY_KEY: "" } }, "secret-unresolved"]]) {
		const r = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), resolveSecrets: resolveSecrets(() => reply) });
		assert.deepEqual(await r.c.prepare(entry), { refused: reason }, reason);
		assert.deepEqual(r.revoked, [token], "the token taken for a start that does not happen is revoked");
		assert.equal(r.audit.at(-1).event, "withdrawal");
		assert.equal(fs.existsSync(join(r.residentsDir, "labeler", "credentials")), false);
	}
	assert.throws(() => stageResidentSecretFiles(join(tempDir("resident-files-"), "s"), { "bad name": "v" }), /outside the rule/);
	assert.throws(() => stageResidentSecretFiles(join(tempDir("resident-files-"), "s"), { A: "nul\u0000" }), /outside the rule/);
});

test("secretValues: the token and the file secrets this process handed the container, a withdrawn token still among them, and none once removed (#1162)", async () => {
	const token = "ghs_first_token_0123456789";
	const entry = writer({ secretFiles: { DEPLOY_KEY: "op://ci/deploy/key" } });
	const h = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }), resolveSecrets: async () => ({ ok: true, secrets: {}, secretFiles: { DEPLOY_KEY: "-----BEGIN KEY-----\nabc\n" } }) });
	assert.deepEqual(h.c.secretValues("labeler"), [], "nothing before a start");
	await h.c.prepare(entry);
	assert.deepEqual(h.c.secretValues("labeler"), [token, "-----BEGIN KEY-----\nabc\n"]);
	await h.c.withdraw("labeler");
	assert.deepEqual(h.c.secretValues("labeler"), [token, "-----BEGIN KEY-----\nabc\n"], "its code may have written the token down before the withdrawal");
	h.c.remove("labeler");
	assert.deepEqual(h.c.secretValues("labeler"), []);
	const plain = seam({ reply: () => ({ stdout: answer(token, T0 + 60 * 60_000) }) });
	await plain.c.prepare(writer());
	assert.deepEqual(plain.c.secretValues("labeler"), [token], "no file secrets, the token alone");
});

test("a later start's prepare withdraws a session an earlier one left, before it takes a new token (#1136)", async () => {
	const tokens = ["ghs_first_token_0123456789", "ghs_second_token_0123456789"];
	let asked = 0;
	const h = seam({ reply: () => ({ stdout: answer(tokens[asked++], T0 + 60 * 60_000) }) });
	await h.c.prepare(writer());
	assert.deepEqual(await h.c.prepare(writer()), { token: tokens[1], names: ["acme-labeler-app"] });
	assert.deepEqual(h.revoked, [tokens[0]]);
	assert.equal(h.c.held("labeler"), true);
});

test("a model session (#1218): a fresh drop folder for its leased snapshots, its tokens among the values cleaned from its pages, renewals through extend, and nothing revoked at its withdrawal", async () => {
	const residentsDir = tempDir("resident-cred-model-");
	const revoked = [];
	const credentials = makeResidentCredentials({ residentsDir, host: "mini2", revoke: async (token) => (revoked.push(token), { ok: true }), timers: { setInterval: () => null, clearInterval: () => {} } });
	const entry = { name: "triage", side: "model", models: ["anthropic/claude-sonnet-5-5"] };
	assert.deepEqual(credentials.prepareModel({ ...entry, side: "writer" }, { snapshots: [{}] }), { refused: "credentials-not-built" });
	assert.deepEqual(credentials.prepareModel(entry, { snapshots: [] }), { refused: "credentials-not-built" });
	const snapshot = { provider: "anthropic", connectionId: "claude-main", generation: 1, expiresAt: Date.now() + 3_600_000, deadlineAt: Date.now() + 1_800_000, env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-lease-1" } };
	const made = credentials.prepareModel(entry, { snapshots: [snapshot] });
	assert.equal(made.dir, join(residentsDir, "triage", "credentials"));
	assert.equal(fs.statSync(made.dir).mode & 0o777, 0o700);
	assert.deepEqual(credentials.secretValues("triage"), ["sk-ant-oat-lease-1"]);
	let extended = 0;
	assert.equal(credentials.armModel("triage", { extend: async () => (extended++, null) }), true);
	assert.equal(credentials.armModel("triage", { extend: async () => null }), false, "armed once");
	assert.deepEqual(await credentials.withdraw("triage"), { withdrawn: true, revoked: null });
	assert.deepEqual(revoked, [], "a subscription lease is never sent to the forge's revoke");
	credentials.remove("triage");
	assert.equal(fs.existsSync(made.dir), false);
});
