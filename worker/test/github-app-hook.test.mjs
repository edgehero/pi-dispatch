import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_HOOK_CONFIG_URL, makeGithubAppHook } from "../src/github-app-hook.mjs";

// Issue #1293 (PR 5): a host's GitHub App gets the receiver's new webhook secret, signed with the App's own JWT. One
// PATCH, a boolean back; never the value, the key or GitHub's body in an error.

test("the App's webhook secret: one PATCH of { secret } with the App's JWT, true only for GitHub's 200", async () => {
	const calls = [];
	let status = 200;
	const fetch = async (url, init) => { calls.push({ url, init }); return { status, text: async () => '{"secret":"********"}' }; };
	const hook = makeGithubAppHook({ appId: "12345", privateKey: "PEM", fetch, now: () => 1_800_000_000_000, mint: (id, pem, seconds) => `jwt.${id}.${pem}.${seconds}` });
	assert.equal(hook.held(), true);
	assert.equal(await hook.setHookSecret("whsec-app"), true);
	assert.equal(calls[0].url, APP_HOOK_CONFIG_URL);
	assert.equal(APP_HOOK_CONFIG_URL, "https://api.github.com/app/hook/config");
	assert.equal(calls[0].init.method, "PATCH");
	assert.equal(calls[0].init.headers.authorization, "Bearer jwt.12345.PEM.1800000000");
	assert.deepEqual(JSON.parse(calls[0].init.body), { secret: "whsec-app" });
	status = 422;
	assert.equal(await hook.setHookSecret("whsec-app"), false);
	const thrown = makeGithubAppHook({ appId: "12345", privateKey: "PEM", fetch: async () => { throw new Error("whsec-app leaked?"); }, mint: () => "jwt" });
	assert.equal(await thrown.setHookSecret("whsec-app"), false, "a network failure is false, never a throw carrying text");
	const unreadable = makeGithubAppHook({ appId: "12345", privateKeyPath: "/nonexistent/app.pem", fs: { readFileSync: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } }, fetch, mint: () => "jwt" });
	assert.equal(unreadable.held(), true, "held by its settings, as the worker read them");
	assert.equal(await unreadable.setHookSecret("whsec-app"), false, "a key that does not read sends nothing");
	assert.equal(calls.length, 2);
	for (const none of [{}, { appId: "abc", privateKey: "PEM" }, { appId: "12345" }]) assert.equal(makeGithubAppHook({ ...none, fetch }).held(), false, JSON.stringify(none));
});
