#!/usr/bin/env node
// A stand-in for Antigravity's own program (issue #1778): the event lines, the tool server's client and the endings `antigravity.mjs` was measured against. It calls each tool by the name the real one gives it. FAKE is a JSON file with
// `{ connect, steps, status, exit, stderr, usage }`; a step is an event of its own, `{ call }` (one of pi-dispatch's tools), `{ response }`, `{ leave }` (it says goodbye to the tool server, and comes back where that is "back") or `{ sleep }`.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const connect = async () => { await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fake", version: "1" } }); await rpc("tools/list", {}); };
const leave = async () => { await fetch(config.serverUrl, { method: "DELETE", headers: { ...config.headers, "mcp-session-id": session } }); session = null; };
const step = (s) => out({ event: "step_update", step_update: { step_index: index, ...s } });
// `say` is a file it was given whose text it hands on, and `keep` what it writes down of its talk.
if (play.say) writeFileSync(join(process.env.FAKE, "..", "said"), existsSync(play.say) ? readFileSync(play.say, "utf8") : "");
if (play.keep) { mkdirSync(join(home, ".gemini", "antigravity-cli", "conversations"), { recursive: true }); writeFileSync(join(home, ".gemini", "antigravity-cli", "conversations", "talk-1.db"), play.keep); }
// `renew` is the sign-in it writes anew: `[place below its run's folder, text]`.
if (play.renew) writeFileSync(join(home, "..", play.renew[0]), play.renew[1]);
if (play.stderr) process.stderr.write(play.stderr);
// `levels` is what its model has, as the real one says it.
const asked = process.argv.indexOf("--effort") < 0 ? null : process.argv[process.argv.indexOf("--effort") + 1];
const refused = play.noModel || play.noService ? `model no-such is not recognized as a known model or custom model in settings${play.noModel ? "\nAvailable models:\n  Another one" : ""}` : asked === null || (play.levels ?? [asked]).includes(asked) ? null : play.levels.length === 0 ? `--effort is not supported for model "m"` : `m has no "${asked}" effort (available: ${play.levels.join(", ")})`;
if (refused !== null) { process.stderr.write(`error: invalid model selection (--model "m" --effort "${asked ?? ""}"): ${refused}\n`); process.exit(1); }
if (play.exitAtOnce !== undefined) process.exit(play.exitAtOnce);
out({ event: "init", init: { tools: ["run_command"], cwd: process.cwd() } });
if (start > (play.connectAfter ?? 0)) await connect();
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
			else if (s.leave) { await leave(); if (s.leave === "back") await connect(); }
			else if (s.response !== undefined) { text = s.response; step({ step_type: "agent_response", state: "DONE", ...(s.text !== undefined && { text_delta: s.text }), usage: { input_tokens: 100, output_tokens: 10, thinking_tokens: 5, cache_read_tokens: 40 } }); }
			else if (s.call) {
				const name = `mcp_pi-dispatch_${s.call.name}`, info = { parameters: s.call.args };
				step({ step_type: "tool", state: "ACTIVE", tool_name: name, tool_info: info });
				const answer = await rpc("tools/call", { name: s.call.name, arguments: s.call.args });
				writeFileSync(join(process.env.FAKE, "..", "answer"), JSON.stringify(answer));
				step({ step_type: "tool", state: "DONE", tool_name: name, tool_info: info });
			} else step(s);
		}
		out({ event: "result", result: { status: play.status ?? "SUCCESS", response: text, ...(play.error && { error: play.error }), ...(play.usage && { usage: play.usage }) } });
	});
});
lines.on("close", () => void turn.then(() => { if (!existsSync(join(home, "stay"))) process.exit(play.exit ?? 0); }));
