// Issue #1264: the baked runner's half of an MCP server its host is signed in to, with no network (image/verify-image.sh, and
// mcp-sign-in.test.mjs). Prints MCP-SIGN-IN-VERIFIED, or throws.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCredentialRefresher, readCredentialDrop } from "../../src/credential-refresh.mjs";
import { createJobMcp, mcpTokenHeader, mcpTokenVar, readJobMcp, takeMcpTokens } from "../../src/mcp.mjs";

const dir = mkdtempSync(join(tmpdir(), "pi-dispatch-mcp-sign-in-"));
try {
	const server = (url, headers) => ({ type: "http", url, description: "a server", headers });
	writeFileSync(join(dir, "mcp.json"), JSON.stringify({
		version: 1, codemodeModels: false,
		servers: { "my-notes": server("https://notes.example/mcp", { "X-Team": "a", Authorization: mcpTokenHeader("my-notes") }), plain: server("https://plain.example/mcp", { Authorization: "Bearer ${PLAIN}" }) },
		refs: { "my-notes": [mcpTokenVar("my-notes")], plain: ["PLAIN"] },
	}));
	const env = { PI_MCP_SERVERS: "my-notes,plain", [mcpTokenVar("my-notes")]: "first-token-value", PLAIN: "fixed-value" };
	const doc = readJobMcp({ path: join(dir, "mcp.json"), env });
	const tokens = takeMcpTokens(doc, env);
	assert.deepEqual(env, { PI_MCP_SERVERS: "my-notes,plain", PLAIN: "fixed-value" }, "the token is in no tool's environment");

	const sent = [];
	globalThis.fetch = async (input, init) => {
		sent.push([String(input), new Headers(init.headers).get("authorization"), new Headers(init.headers).get("x-team"), init.redirect]);
		return new Response(JSON.stringify({ jsonrpc: "2.0", id: sent.length, result: {} }), { status: 200, headers: { "content-type": "application/json" } });
	};
	let transport;
	createJobMcp(doc, { env, tokens, pi: { createMcpExtension: (options) => { transport = options.createTransport; return () => {}; }, createCodemodeExtension: () => () => {}, createToolSearchExtension: () => () => {} } });
	const notes = transport({ name: "my-notes" });
	const plain = transport({ name: "plain" });
	await Promise.all([notes.start(), plain.start()]);
	const ask = (one, id) => one.send({ jsonrpc: "2.0", id, method: "tools/list" });
	await ask(notes, 1);
	await ask(plain, 2);

	const events = [];
	const refresher = createCredentialRefresher({ read: () => readCredentialDrop(dir), env, mcpTokens: tokens, log: (event, fields) => events.push([event, fields]) });
	writeFileSync(join(dir, "current.json"), JSON.stringify({ v: 1, seq: 1, forge: null, subscriptions: [], mcp: [{ server: "my-notes", expiresAt: 1, token: "second-token-value" }, { server: "plain", expiresAt: 1, token: "not-for-this-one" }] }));
	assert.equal(refresher.apply(), true);
	await ask(notes, 3);
	await ask(plain, 4);
	assert.deepEqual(sent, [
		["https://notes.example/mcp", "Bearer first-token-value", "a", "manual"],
		["https://plain.example/mcp", "Bearer fixed-value", null, "manual"],
		["https://notes.example/mcp", "Bearer second-token-value", "a", "manual"],
		["https://plain.example/mcp", "Bearer fixed-value", null, "manual"],
	]);
	assert.deepEqual(events, [["credential_refreshed", { seq: 1, forge: false, subscriptions: 0, mcp: 1 }]], "counted, and no value said");
	assert.ok(!JSON.stringify(env).includes("token-value"));
	console.log("MCP-SIGN-IN-VERIFIED");
} finally {
	rmSync(dir, { recursive: true, force: true });
}
