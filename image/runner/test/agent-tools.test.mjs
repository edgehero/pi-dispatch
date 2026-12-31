import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentTools } from "../src/agent-tools.mjs";
import { hostTools, serveDispatchTools } from "../src/dispatch-tools.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** The tools as an agent that is not pi has them: over the server, each call seen in its event lines first. */
async function served(t, options) {
	const host = hostTools(agentTools(options)), server = await serveDispatchTools(host);
	t.after(() => server.close());
	let id = 0, session = null;
	const rpc = async (method, params) => {
		const res = await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", ...server.headers, ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
		session ??= res.headers.get("mcp-session-id");
		return (await res.json()).result;
	};
	await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
	return { list: async () => (await rpc("tools/list", {})).tools, async call(name, args) { const over = host.witness(name, args), got = await rpc("tools/call", { name, arguments: args }); over(); return { error: got.isError === true, text: got.content.map((one) => one.text ?? `[${one.type} ${one.mimeType}]`).join("") }; } };
}

test("another agent reads, writes, changes and runs with pi's own tools, in the job's folder (issue #1842)", async (t) => {
	const cwd = tempDir("tools-"), tools = await served(t, { cwd });
	assert.deepEqual((await tools.list()).map(({ name }) => name).sort(), ["bash", "edit", "read", "write"]);
	assert.equal((await tools.call("write", { path: "deep/one.txt", content: "first\nsecond\n" })).error, false);
	assert.equal((await tools.call("edit", { path: "deep/one.txt", edits: [{ oldText: "first", newText: "third" }] })).error, false);
	assert.equal(readFileSync(join(cwd, "deep", "one.txt"), "utf8"), "third\nsecond\n");
	assert.match((await tools.call("read", { path: "deep/one.txt", offset: 2 })).text, /^second/);
	assert.match((await tools.call("bash", { command: "pwd; echo ok" })).text, new RegExp(`${cwd.split("/").at(-1)}\nok`));
	const failed = await tools.call("bash", { command: "echo why; exit 4" });
	assert.deepEqual([failed.error, /why/.test(failed.text), /4/.test(failed.text)], [true, true, true], "a command that fails says so, with what it printed");
	assert.equal((await tools.call("read", { path: "gone.txt" })).error, true);
	writeFileSync(join(cwd, "a.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
	assert.match((await tools.call("read", { path: "a.png" })).text, /\[image image\/png\]/, "a picture is handed on as one");
});

test("a tool the automation forbids is not there, and an argument of the wrong type changes nothing", async (t) => {
	const cwd = tempDir("tools-"), tools = await served(t, { cwd, exclude: ["bash", "edit"] });
	assert.deepEqual((await tools.list()).map(({ name }) => name).sort(), ["read", "write"]);
	assert.equal((await tools.call("write", { path: "x", content: 7 })).error, true);
	assert.equal(existsSync(join(cwd, "x")), false);
	// pi's own `edit` takes one change without a list too, and it reads that before its types are judged.
	const all = await served(t, { cwd });
	await all.call("write", { path: "y", content: "a" });
	assert.equal((await all.call("edit", { path: "y", oldText: "a", newText: "b" })).error, false);
	assert.equal(readFileSync(join(cwd, "y"), "utf8"), "b");
});
