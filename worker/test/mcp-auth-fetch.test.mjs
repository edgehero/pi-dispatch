import assert from "node:assert/strict";
import { test } from "node:test";
import { fetch as undiciFetch } from "undici";
import { MCP_AUTH_MAX_BYTES, authUrlProblem, makeMcpAuthFetch, neverSent, publicAddress, publicLookup } from "../src/mcp-auth-fetch.mjs";

const code = (want) => (error) => { assert.equal(error.code, want); return true; };

test("publicAddress: only addresses on the public internet", () => {
	for (const address of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.255.255", "2606:4700::1111"]) assert.equal(publicAddress(address), true, address);
	for (const address of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fe80::1", "fc00::1", "fd00:ec2::254", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "ff02::1", "not an address", ""]) assert.equal(publicAddress(address), false, address);
});

test("authUrlProblem: https, no user, no private address in any spelling", () => {
	assert.equal(authUrlProblem("https://login.example/token"), null);
	assert.equal(authUrlProblem("https://login.example:8443/token"), null);
	for (const url of ["http://login.example/", "https://u:p@login.example/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://[::ffff:7f00:1]/", "https://localhost/", "https://a.localhost/", "https://localhost./", "file:///etc/passwd", "", null]) assert.equal(authUrlProblem(url), "mcp-auth-address-refused", String(url));
});

test("publicLookup: one private answer among several refuses the name, and the judged addresses are the ones used", async () => {
	const ask = (addresses, options = {}) => new Promise((resolve) => publicLookup((_host, opts, cb) => { assert.equal(opts.all, true); cb(null, addresses); })("x.example", options, (error, ...rest) => resolve(error ? error.code : rest)));
	const good = { address: "8.8.8.8", family: 4 };
	assert.deepEqual(await ask([good]), ["8.8.8.8", 4]);
	assert.deepEqual(await ask([good], { all: true }), [[good]]);
	for (const list of [[good, { address: "10.0.0.1", family: 4 }], [{ address: "::1", family: 6 }], []]) assert.equal(await ask(list), "mcp-auth-address-refused");
	assert.equal(await new Promise((resolve) => publicLookup((_h, _o, cb) => cb(Object.assign(new Error("x"), { code: "ENOTFOUND" })))("x", {}, (error) => resolve(error.code))), "ENOTFOUND");
});

test("a request follows no redirect, is cut at its size, and sends nothing to an address it may not", async () => {
	const seen = [];
	const make = (answer, more = {}) => makeMcpAuthFetch({ env: {}, request: async (url, init) => { seen.push([url.href, init]); return answer(); }, ...more });
	const ok = await make(() => new Response('{"a":1}', { status: 200, headers: { "content-type": "application/json" } }))("https://a.example/x", { method: "POST", body: new URLSearchParams({ q: "1" }), headers: { "X-A": "1" } });
	assert.deepEqual(await ok.json(), { a: 1 });
	assert.equal(seen[0][1].redirect, "manual");
	assert.equal(seen[0][1].body, "q=1");
	await assert.rejects(make(() => new Response(null, { status: 307, headers: { location: "https://b.example/" } }))("https://a.example/x"), code("mcp-auth-redirect-refused"));
	await assert.rejects(make(() => new Response("x".repeat(MCP_AUTH_MAX_BYTES + 1)))("https://a.example/x"), code("mcp-auth-answer-too-long"));
	const before = seen.length;
	await assert.rejects(make(() => new Response("{}"))("https://169.254.169.254/latest"), code("mcp-auth-address-refused"));
	await assert.rejects(make(() => new Response("{}"))("http://a.example/"), code("mcp-auth-address-refused"));
	assert.equal(seen.length, before);
	assert.equal((await make(() => new Response(null, { status: 204 }))("https://a.example/x")).status, 204);
});

test("the real connector refuses a name that resolves to this machine", async () => {
	// The product's own connector, asked for a name the suite's offline guard lets through (issue #1102): that guard judges names, before
	// any lookup, and this is about the address a name turns out to have.
	const fetch = makeMcpAuthFetch({ env: {}, lookup: (_host, _options, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]), request: (_url, init) => undiciFetch("https://localhost/token", init) });
	await assert.rejects(fetch("https://rebound.example/token"), (error) => { assert.equal(neverSent(error), true); assert.match(JSON.stringify([error.code, error.cause?.code]), /mcp-auth-address-refused/); return true; });
});

test("a proxy is used where the worker has one, unless NO_PROXY names the host", async () => {
	const used = [];
	const fetch = makeMcpAuthFetch({ env: { HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "direct.example,.inside.example" }, request: async (url, init) => { used.push([url.hostname, init.dispatcher.constructor.name]); return new Response("{}"); } });
	for (const host of ["a.example", "direct.example", "b.inside.example", "notdirect.example"]) await fetch(`https://${host}/`);
	assert.deepEqual(used, [["a.example", "ProxyAgent"], ["direct.example", "Agent"], ["b.inside.example", "Agent"], ["notdirect.example", "ProxyAgent"]]);
	const quiet = new Error("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) });
	assert.equal(neverSent(quiet), false, "a reset may have come after the vendor acted");
	for (const code of ["CERT_NOT_YET_VALID", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "HOSTNAME_MISMATCH", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT"]) assert.equal(neverSent(Object.assign(new TypeError("fetch failed"), { cause: { code } })), true, `${code}: nothing is asked over a connection whose certificate is refused`);
	assert.equal(neverSent({ cause: { code: "EPROTO" } }), false, "which can come after it");
});
