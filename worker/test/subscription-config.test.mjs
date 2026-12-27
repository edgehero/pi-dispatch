import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync, symlinkSync, chmodSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { configuredSubscriptions, readAuthPolicy } from "../src/subscription-config.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

function fixture() {
	const root = tempDir("subscription-config-");
	const path = join(root, "connections.json");
	writeFileSync(path, JSON.stringify({ version: 1, connections: [{ id: "openai", provider: "openai", adapter: "openai-chatgpt", ownerHost: "host1" }], bindings: { openai: "openai" } }), { mode: 0o600 });
	return { root, path, config: { authConnectionsFile: path, settingsFile: join(root, "settings.json"), workerName: "host1", globalPiDir: join(root, "overlay"), jobsDir: join(root, "jobs"), sandboxDir: join(root, "sandboxes") } };
}
test("subscription policy reads fail closed without exposing a private path", () => {
	const { root, path } = fixture();
	assert.equal(readAuthPolicy(path).bindings.openai, "openai");
	for (const target of [join(root, "private-user-secret-policy"), join(root, "linked")]) {
		if (target.endsWith("linked")) symlinkSync(path, target);
		assert.throws(() => readAuthPolicy(target), error => error.code === "auth-policy-invalid" && !error.message.includes(root));
	}
	chmodSync(path, 0o666);
	assert.throws(() => readAuthPolicy(path), { code: "auth-policy-invalid" });
});
test("a host credential store cannot be inside a job, sandbox or overlay, including symlink parents", () => {
	const { root, config } = fixture();
	for (const key of ["globalPiDir", "jobsDir", "sandboxDir"]) {
		mkdirSync(config[key]);
		assert.throws(() => configuredSubscriptions({ config: { ...config, authStoreDir: join(config[key], "auth") } }), { code: "auth-store-location" });
	}
	const linked = join(root, "private-looking-parent");
	symlinkSync(config.globalPiDir, linked, "dir");
	assert.throws(() => configuredSubscriptions({ config: { ...config, authStoreDir: join(linked, "auth") } }), { code: "auth-store-location" });
});
test("all boot roots exclude the same physical directory under macOS volume aliases", { skip: process.platform !== "darwin" ? "the alternate /System/Volumes/Data firmlink is a macOS filesystem contract" : false }, () => {
	const { root, config } = fixture();
	for (const key of ["globalPiDir", "jobsDir", "sandboxDir"]) {
		mkdirSync(config[key]);
		const canonicalRoot = realpathSync(config[key]);
		const alias = `/System/Volumes/Data${canonicalRoot}`;
		assert.notEqual(realpathSync(alias), canonicalRoot, "realpath spellings remain distinct in this counterexample");
		const actual = statSync(canonicalRoot, { bigint: true }), alternate = statSync(alias, { bigint: true });
		assert.deepEqual([actual.dev, actual.ino], [alternate.dev, alternate.ino], "the two spellings identify one physical directory");
		assert.throws(() => configuredSubscriptions({ config: { ...config, authStoreDir: join(alias, "future-auth") } }), error => error.code === "auth-store-location" && !error.message.includes(root));
		assert.throws(() => configuredSubscriptions({ config: { ...config, [key]: alias, authStoreDir: join(canonicalRoot, "future-auth") } }), { code: "auth-store-location" });
	}
});
test("a private store outside all boot roots remains usable", () => {
	const { root, config } = fixture();
	for (const key of ["globalPiDir", "jobsDir", "sandboxDir"]) mkdirSync(config[key]);
	const storeDir = join(root, "private-auth");
	const subscriptions = configuredSubscriptions({ config: { ...config, authStoreDir: storeDir } });
	assert.equal(subscriptions.storeDir, storeDir);
	assert.equal(typeof subscriptions.auth.check, "function");
	assert.equal(subscriptions.runtime, null);
});
test("unconfigured deployments construct no auth or quota service", () => {
	assert.equal(configuredSubscriptions({ config: {} }), null);
});

test("known co-loaded Claude replacements are a conflict, while unrelated extensions remain allowed", async () => {
	const { stagedAuthConflict } = await import("../src/subscription-config.mjs");
	const primary = { name: "pi-anthropic-oauth", version: "0.3.6" };
	const secondary = { name: "@gotgenes/pi-anthropic-auth", version: "3.4.3" };
	assert.equal(stagedAuthConflict({ packages: [primary, secondary] }, "pi-anthropic-oauth@0.3.6"), true);
	assert.equal(stagedAuthConflict({ packages: [primary, { name: "other-tools", version: "1.0.0" }] }, "pi-anthropic-oauth@0.3.6"), false);
});

test("a worker does not start on a connections file of a version it does not know", () => {
	const { path, config } = fixture();
	writeFileSync(path, JSON.stringify({ version: 3, connections: [], bindings: {} }), { mode: 0o600 });
	assert.throws(() => configuredSubscriptions({ config }), { code: "auth-policy-invalid" });
});

test("each login's own row says which staged package it runs on, never the first row of the same adapter (issue #1605)", async () => {
	const { path, config } = fixture();
	const stagedRoot = join(config.globalPiDir, "packages", "claude-adapter");
	mkdirSync(stagedRoot, { recursive: true });
	const manifest = (...packages) => writeFileSync(join(config.globalPiDir, "packages", "packages.json"), JSON.stringify({ stagedAt: "2026-12-24T00:00:00.000Z", packages }));
	const own = { name: "pi-anthropic-oauth", version: "0.3.6", dir: "claude-adapter" };
	manifest(own);
	const row = (id, root, digest) => ({ id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "host1", root, digest: digest.repeat(64) });
	writeFileSync(path, JSON.stringify({ version: 1, connections: [row("elsewhere", join(config.globalPiDir, "packages", "not-staged"), "c"), row("one", stagedRoot, "a"), row("two", stagedRoot, "b")], bindings: { anthropic: "elsewhere" } }), { mode: 0o600 });
	const now = () => 1_800_000_000_000;
	const adapters = { "pi-anthropic-oauth@0.3.6": { async login() { return { access: "sk-ant-oat01-x", refresh: "r", expires: now() + 8 * 3_600_000 }; }, async usage() { return { five_hour: { utilization: 1, resets_at: null }, seven_day: { utilization: 1, resets_at: null }, extra_usage: { is_enabled: false } }; } } };
	const { auth, runtime } = configuredSubscriptions({ config, redis: modelSelectionRedis(), now, adapters });
	for (const id of ["elsewhere", "one", "two"]) await auth.login(id);
	const job = (login) => ({ provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"], ...(login ? { logins: { anthropic: login } } : {}) });
	const prepared = async (login) => { const answer = await runtime.prepare(job(login), { deadlineAt: now() + 3_600_000, attemptId: "j" }); return answer.ok ? answer.snapshots.map((snapshot) => [snapshot.connectionId, snapshot.root.split("/").at(-1), snapshot.digest[0]]) : answer.reason; };
	assert.deepEqual([await prepared("one"), await prepared("two")], [[["one", "claude-adapter", "a"]], [["two", "claude-adapter", "b"]]]);
	assert.deepEqual([await prepared("elsewhere"), await prepared()], ["auth-adapter-unavailable", "auth-adapter-unavailable"], "and one whose package is not staged is refused for itself");
	manifest(own, { name: "@gotgenes/pi-anthropic-auth", version: "3.4.3", dir: "other-adapter" });
	assert.equal(await prepared("one"), "auth-adapter-conflicting", "two Claude adapters on one host stay refused");
});
