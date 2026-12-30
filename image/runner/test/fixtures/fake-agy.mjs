#!/usr/bin/env node
// A stand-in for Antigravity's own program (issue #1778): the event lines, the tool server's client and the endings `antigravity.mjs` was measured against. FAKE is a JSON file with
// `{ connect, steps, status, exit, stderr }`; a step is an event of its own, `{ call }` (one of pi-dispatch's tools), `{ response }`, or `{ sleep }`.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.HOME, play = JSON.parse(readFileSync(process.env.FAKE, "utf8"));
const out = (event) => process.stdout.write(`${JSON.stringify({ conversation_id: "talk-1", ...event })}\n`);
const starts = join(process.env.FAKE, "..", "starts");
appendFileSync(starts, `${JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env).sort(), cwd: process.cwd() })}\n`);
const start = readFileSync(starts, "utf8").trim().split("\n").length;
const config = JSON.parse(readFileSync(join(home, ".gemini", "config", "mcp_config.json"), "utf8")).mcpServers["pi-dispatch"];
let session = null, id = 0, index = 0;
const rpc = async (method, params) => {
	const res = await fetch(config.serverUrl, { method: "POST", headers: { ...config.headers, "content-type": "application/json", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
	session ??= res.headers.get("mcp-session-id");
	return res.json();
};
const step = (s) => out({ event: "step_update", step_update: { step_index: index, ...s } });
if (play.stderr) process.stderr.write(play.stderr);
if (play.exitAtOnce !== undefined) process.exit(play.exitAtOnce);
out({ event: "init", init: { tools: ["run_command"], cwd: process.cwd() } });
if (start > (play.connectAfter ?? 0)) {
	await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fake", version: "1" } });
	await rpc("tools/list", {});
}
if (play.ignoreStop) process.on("SIGTERM", () => {});
const lines = createInterface({ input: process.stdin });
let turn = Promise.resolve();
const steps = [...(play.steps ?? [])];
lines.on("line", (line) => {
	const message = JSON.parse(line);
	appendFileSync(join(process.env.FAKE, "..", "heard"), `${message.message.content}\n`);
	turn = turn.then(async () => {
		step({ step_type: "user_input", state: "DONE" });
		let text = "";
		for (let s = steps.shift(); s !== undefined; s = steps.shift()) {
			index += 1;
			if (s.sleep) await new Promise((resolve) => setTimeout(resolve, s.sleep));
			else if (s.endTurn) break;
			else if (s.response !== undefined) { text = s.response; step({ step_type: "agent_response", state: "DONE", usage: { input_tokens: 100, output_tokens: 10, thinking_tokens: 5, cache_read_tokens: 40 } }); }
			else if (s.call) {
				const info = { parameters: { ServerName: "pi-dispatch", ToolName: s.call.name, Arguments: s.call.args } };
				step({ step_type: "tool", state: "ACTIVE", tool_name: "call_mcp_tool", tool_info: info });
				const answer = await rpc("tools/call", { name: s.call.name, arguments: s.call.args });
				writeFileSync(join(process.env.FAKE, "..", "answer"), JSON.stringify(answer));
				step({ step_type: "tool", state: "DONE", tool_name: "call_mcp_tool", tool_info: info });
			} else step(s);
		}
		out({ event: "result", result: { status: play.status ?? "SUCCESS", response: text, ...(play.error && { error: play.error }) } });
	});
});
lines.on("close", () => void turn.then(() => { if (!existsSync(join(home, "stay"))) process.exit(play.exit ?? 0); }));
