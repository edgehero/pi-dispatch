// Issue #1264: an MCP server at https://notes.example/mcp for a real job that runs with no network (`--import`, in
// mcp-sign-in-job.test.mjs). It answers in this process and writes the Authorization header of each request to
// PI_DISPATCH_TEST_NOTES_LOG. Every other request goes where it went.
import { appendFileSync } from "node:fs";

const real = globalThis.fetch;
const log = process.env.PI_DISPATCH_TEST_NOTES_LOG;
delete process.env.PI_DISPATCH_TEST_NOTES_LOG;
globalThis.fetch = async (input, init = {}) => {
	const url = String(input?.url ?? input);
	if (!url.startsWith("https://notes.example/")) return real(input, init);
	appendFileSync(log, `${new Headers(init.headers).get("authorization")}\n`);
	if ((init.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
	const message = JSON.parse(String(init.body));
	if (message.id === undefined) return new Response(null, { status: 202 });
	const result = {
		initialize: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } },
		"tools/list": { tools: [{ name: "read", description: "Read a note", inputSchema: { type: "object", properties: {} } }] },
	}[message.method] ?? {};
	return new Response(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }), { status: 200, headers: { "content-type": "application/json" } });
};
