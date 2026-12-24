import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseCredentialDrop } from "../src/credential-refresh.mjs";
import { mcpTokenHeader, mcpTokenVar, readJobMcp } from "../src/mcp.mjs";
import { jobMcpDocument, parseOverlayMcp } from "../../../worker/src/mcp-config.mjs";
import { mcpTokenEnvName } from "../../../worker/src/reserved-env.mjs";

// Issue #1264: the container's half of an MCP server its host is signed in to (REQ-MCP-HOST-SIGN-IN, INT-CREDENTIAL-DROP).

const SMOKE = fileURLToPath(new URL("./fixtures/mcp-sign-in-smoke.mjs", import.meta.url));

test("a server's token leaves the environment, goes to that server alone, and the drop's replaces it at the next request: what the image proves offline", () => {
	assert.match(execFileSync(process.execPath, [SMOKE], { encoding: "utf8", env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? "/tmp", NODE_OPTIONS: process.env.NODE_OPTIONS ?? "" } }), /^MCP-SIGN-IN-VERIFIED$/m);
});

test("the document the worker writes for such a server is one the runner reads, and the token anywhere else is refused", () => {
	const overlay = parseOverlayMcp(JSON.stringify({ mcpServers: { "my-notes": { type: "http", url: "https://notes.example/mcp", description: "Notes", signIn: { host: "mini1", scopes: ["read"] } } } }));
	const doc = JSON.parse(JSON.stringify(jobMcpDocument(overlay, ["my-notes"])));
	assert.equal(mcpTokenVar("my-notes"), mcpTokenEnvName("my-notes"));
	assert.equal(doc.servers["my-notes"].headers.Authorization, mcpTokenHeader("my-notes"));
	assert.equal(JSON.stringify(doc).includes("signIn"), false, "how the host signs in is not the job's");
	const env = { PI_MCP_SERVERS: "my-notes", [mcpTokenVar("my-notes")]: "a-token-value" };
	const read = (change = () => {}, e = env) => { const copy = structuredClone(doc); change(copy.servers["my-notes"], copy); return readJobMcp({ env: e, read: () => JSON.stringify(copy) }); };
	assert.deepEqual(read(), doc);
	const refused = (change, e) => assert.throws(() => read(change, e), (error) => { assert.equal(error.message.includes("a-token-value"), false); return true; });
	refused((s) => { s.url = "http://notes.example/mcp"; });
	refused((s) => { s.headers = { "X-Key": s.headers.Authorization }; });
	refused((s) => { s.headers["X-Copy"] = `\${${mcpTokenVar("my-notes")}}`; s.headers.Authorization = "Bearer x"; });
	refused((s, d) => { d.refs["my-notes"].push("OTHER"); }, { ...env, OTHER: "x" });
	refused((s, d) => { d.refs["my-notes"] = [mcpTokenVar("other")]; s.headers.Authorization = mcpTokenHeader("other"); }, { ...env, [mcpTokenVar("other")]: "another-token" });
	assert.throws(() => read(() => {}, { PI_MCP_SERVERS: "my-notes" }), /does not hold/);
});

test("a drop's MCP rows are held to their shape, one bad row refuses it whole, and a drop from before them reads as none", () => {
	const drop = (mcp) => parseCredentialDrop(JSON.stringify({ v: 1, seq: 2, forge: null, subscriptions: [], ...(mcp === undefined ? {} : { mcp }) }));
	assert.deepEqual(drop([{ server: "a-b", expiresAt: null, token: "t".repeat(8) }]).mcp, [{ server: "a-b", token: "t".repeat(8) }]);
	assert.deepEqual(drop(), { seq: 2, forge: null, subscriptions: [] });
	for (const bad of [{}, "x", [null], [{ server: "A", token: "t".repeat(8) }], [{ server: "a", token: "short" }], [{ server: "a", token: "with a space" }], [{ server: "a", token: "t".repeat(4097) }], Array.from({ length: 9 }, (_, i) => ({ server: `s${i}`, token: "t".repeat(8) }))]) assert.equal(drop(bad), null, JSON.stringify(bad)?.slice(0, 60));
});
