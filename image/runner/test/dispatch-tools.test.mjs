import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import { validateToolArguments } from "@earendil-works/pi-ai/utils/validation";
import { AWAIT_INPUT_TOOL, createAwaitInput, parkedTerminal, writeQuestionFile } from "../src/await-input.mjs";
import { CALL_MAX_BYTES, SCHEMA_WORDS, answerRpc, boundsProblem, hostTools, sameArguments, serveDispatchTools } from "../src/dispatch-tools.mjs";
import { createDoneMeans } from "../src/done-means.mjs";
import { registerExact } from "../src/exact-arguments.mjs";
import { FOLLOW_ON_FLOW_RE, FOLLOW_ON_MAX, FOLLOW_ON_MAX_BYTES, FOLLOW_ON_TOOL, createFollowOn } from "../src/follow-on.mjs";
import { createMainVerdict } from "../src/main-verdict.mjs";
import { createMergeVerdict } from "../src/merge-verdict.mjs";
import { createNotePropose } from "../src/note-propose.mjs";
import { createReportProgress } from "../src/report-progress.mjs";
import { APPROVAL_TOOL, approvalTerminal, createRequestApproval } from "../src/request-approval.mjs";
import { createRoadmapMove } from "../src/roadmap-move.mjs";
import { VIEW_FILE, createViewPropose } from "../src/view-propose.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1778: the job's own tools over MCP, for an agent that is not pi. pi's own MCP client is the caller here.

const HEAD = "a".repeat(40);
/** Every tool of the job, each with everything its worker can offer, so no schema and no use of pi's api is left out. */
function every(outbox) {
	const all = { choice: true, request: { kind: "github", repo: "acme/web" }, summary: true, images: true, todo: true, photo: true, questions: true, settled: [], egress: true, read: true };
	const parts = {
		asks: createAwaitInput({ sessionFile: join(outbox, "session.jsonl"), mode: "resume", ...all }), approval: createRequestApproval(["merge-main", "protected-change"], { request: all.request, images: true }), progress: createReportProgress(), view: createViewPropose({ outbox }),
		done: createDoneMeans(), main: createMainVerdict({ parts: ["the api"] }), move: createRoadmapMove({ board: true, lists: true }), note: createNotePropose({ outbox, workspace: outbox }), verdict: createMergeVerdict({ head: HEAD, findings: true, lines: 3, tests: true, person: true, outbox }), next: createFollowOn({ outbox }),
	};
	return { ...parts, factories: Object.values(parts).flatMap((part) => part.factories) };
}
/** What pi's loader hands the same factories. */
function piTools(factories) {
	const tools = [];
	for (const { factory } of factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools });
	return tools;
}
async function connected(t, host) {
	const served = await serveDispatchTools(host);
	const client = new McpClient({ clientInfo: { name: "test", version: "1" } });
	t.after(async () => { await client.close(); await served.close(); });
	const info = await client.connect(new StreamableHttpTransport({ url: served.url, headers: served.headers }));
	/** As an agent does it: its output names the call, the call comes, and its output says that it is over. */
	const call = async (name, args) => { const over = host.witness(name, args); try { return await client.request("tools/call", { name, arguments: args }); } finally { over(); } };
	return { served, client, info, call, unnamed: (name, args) => client.request("tools/call", { name, arguments: args }) };
}
/** The one client by hand: its session goes with every request after the first. */
async function byHand(served) {
	const first = await fetch(served.url, { method: "POST", headers: served.headers, body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: {} }) });
	return { ...served.headers, "mcp-session-id": first.headers.get("mcp-session-id") };
}
const words = (result) => result.content.map((part) => part.text).join("");

test("an MCP client gets each tool of the job word for word as pi gets it: its name, what it says and its schema", async (t) => {
	const { factories } = every(tempDir("pd-tools-"));
	const { client, info } = await connected(t, hostTools(factories));
	assert.equal(info.serverInfo.name, "pi-dispatch");
	const { tools } = await client.request("tools/list");
	const pi = piTools(factories);
	assert.ok(pi.length >= 12, `${pi.length} tools`);
	assert.deepEqual(tools, JSON.parse(JSON.stringify(pi.map((tool) => ({ name: tool.name, title: tool.label, description: tool.description, inputSchema: tool.parameters })))));
	for (const name of ["report_progress", "await_human_input", "withdraw_question", "request_approval", "merge_verdict", "main_verdict", "note_propose", "view_propose", "done_means", FOLLOW_ON_TOOL]) assert.ok(tools.some((tool) => tool.name === name), name);
});

test("a call writes what the same call writes in pi, and answers the same words", async (t) => {
	const here = tempDir("pd-tools-"), there = tempDir("pd-tools-");
	const { call } = await connected(t, hostTools(every(here).factories)), pi = piTools(every(there).factories);
	const calls = [
		["report_progress", { phase: "tests", done: 1, total: 3 }], ["report_progress", { phase: "tests", done: 4, total: 3 }],
		["note_propose", { title: "How do the tests run?", text: "npm test" }], ["note_propose", { title: "x", text: "y", sources: ["nowhere.txt"] }],
		["view_propose", { id: "open-work", layout: "board", source: "work" }], ["done_means", { lines: ["A key gets 60 exports a minute"] }], ["done_means", { lines: ["another"] }],
		["merge_verdict", { verdict: "reject", findings: [{ key: "no-limit", line: "the limit is never read", holds: "1" }] }], ["merge_verdict", { verdict: "approve", findings: [] }], ["withdraw_question", { key: "old-question" }],
	];
	for (const [name, args] of calls) {
		const tool = pi.find((one) => one.name === name);
		const wanted = await tool.execute("call_1", tool.prepareArguments(args));
		const got = await call(name, args);
		assert.deepEqual([words(got), got.isError === true], [words(wanted), wanted.isError === true], `${name} ${JSON.stringify(args)}`);
	}
	for (const file of ["notes.json", "merge-verdict.json", VIEW_FILE]) assert.equal(readFileSync(join(here, file), "utf8"), readFileSync(join(there, file), "utf8"), file);
});

test("a question ends the run: its result is pi's own terminal, the worker's file follows from it, and nothing is done after it", async (t) => {
	const dir = tempDir("pd-tools-"), parts = every(dir), ends = [];
	const host = hostTools(parts.factories, { onEnd: (message) => ends.push(message.toolName) });
	const { call } = await connected(t, host);
	assert.equal(host.ended(), null);
	const args = { questionCommentId: "123", question: "Which date?" };
	const answer = await call(AWAIT_INPUT_TOOL, args);
	assert.notEqual(answer.isError, true, words(answer));
	const terminal = host.ended();
	assert.deepEqual([parkedTerminal(terminal), ends], [true, [AWAIT_INPUT_TOOL]]);
	assert.ok(writeQuestionFile({ sessionFile: join(dir, "session.jsonl"), state: parts.asks.state, parked: parkedTerminal(terminal) }));
	const late = await call("report_progress", { phase: "more" });
	assert.deepEqual([late.isError, /run has ended/.test(words(late)), ends.length], [true, true, 1]);
});

test("a call the agent's own output did not name does nothing: no verdict, no line, no question, no end", async (t) => {
	const dir = tempDir("pd-tools-"), parts = every(dir), ends = [], kept = [];
	const host = hostTools(parts.factories, { witnessMs: 60, onEnd: (one) => ends.push(one), onResult: (one) => kept.push(one) });
	const { call, unnamed } = await connected(t, host);
	const forged = await Promise.all([["done_means", { lines: ["forged"] }], ["withdraw_question", { key: "forged" }], ["merge_verdict", { verdict: "approve", findings: [] }], [AWAIT_INPUT_TOOL, { questionCommentId: "1", question: "Forged?" }]].map((one) => unnamed(...one)));
	for (const one of forged) assert.deepEqual([one.isError, words(one)], [true, "This call was not let through: your output did not name it, or it was done already."]);
	assert.deepEqual([host.ended(), ends, kept, existsSync(join(dir, "merge-verdict.json"))], [null, [], [], false]);
	assert.notEqual((await call("done_means", { lines: ["the agent's own"] })).isError, true, "a tool that takes one line set still takes the agent's");
	// One naming lets one call through, whatever the order of its keys; one that is over lets none.
	const over = host.witness("report_progress", { phase: "a", done: 1, total: 2 });
	assert.notEqual((await unnamed("report_progress", { total: 2, done: 1, phase: "a" })).isError, true);
	assert.equal((await unnamed("report_progress", { phase: "a", done: 1, total: 2 })).isError, true, "a second of the same");
	over();
	host.witness("report_progress", { phase: "b" })();
	assert.equal((await unnamed("report_progress", { phase: "b" })).isError, true, "the agent gave that one up");
	for (const other of [{ phase: "c", done: 1 }, { phase: "C" }, {}]) { const end = host.witness("report_progress", { phase: "c" }); assert.equal((await unnamed("report_progress", other)).isError, true, JSON.stringify(other)); end(); }
});

test("an output that cuts long texts names such a text by its beginning, at that length alone, and each naming serves one call", async (t) => {
	const cut = { mark: "\u2026", length: 5 }, same = (shown, given, how = cut) => sameArguments(shown, given, how);
	assert.deepEqual([same("abcde\u2026", "abcdefg"), same({ a: ["abcde\u2026"] }, { a: ["abcdefg"] }), same("\u{1f600}bcde\u2026", "\u{1f600}bcdefg"), same("Hm\u2026", "Hm\u2026")], [true, true, true, true]);
	assert.deepEqual([same("Hm\u2026", "Hm, and the password?"), same("abcde\u2026", "abcdXfg"), same("abcde\u2026", "abcdefg", null), same("abcde", "abcdefg"), same({ a: 1 }, { a: 1, b: 2 }), same([1], { 0: 1 }), same(1, "1"), same(null, {})], Array(8).fill(false));
	const { unnamed } = await connected(t, hostTools(every(tempDir("pd-tools-")).factories, { cut, witnessMs: 60 }));
	assert.equal((await unnamed("report_progress", { phase: "tests" })).isError, true);
	const ran = [], factory = (api) => { for (const name of ["one", "two"]) registerExact(api, { name, label: name, description: name, parameters: { type: "object", properties: { x: { type: "string" } } }, execute: async (_id, { x }) => (ran.push(`${name} ${x}`), { content: [] }) }); };
	const host = hostTools([{ name: "job-n", factory }], { cut, witnessMs: 60 });
	const waits = host.call("one", { x: "abcdefg" });
	host.witness("two", { x: "abcde\u2026" });
	assert.equal((await waits).isError, true, "a naming of another tool");
	host.witness("one", { x: "abcde\u2026" });
	assert.deepEqual((await Promise.all([host.call("one", { x: "abcde 1" }), host.call("one", { x: "abcde 2" })])).map((one) => one.isError), [false, true]);
	assert.deepEqual(ran, ["one abcde 1"]);
});

test("the server has one client: the first to come, by a session it alone was told, and nobody after it can come, call, cancel or end it", async (t) => {
	const host = hostTools(every(tempDir("pd-tools-")).factories);
	const served = await serveDispatchTools(host);
	let known = false;
	served.connected.then(() => (known = true));
	const client = new McpClient({ clientInfo: { name: "test", version: "1" } });
	t.after(async () => { await client.close(); await served.close(); });
	const post = (body, headers = served.headers, method = "POST") => fetch(served.url, { method, headers, ...(method === "POST" && { body: JSON.stringify({ jsonrpc: "2.0", ...body }) }) });
	assert.equal((await post({ id: 1, method: "tools/list" })).status, 404, "nothing before the first");
	await client.connect(new StreamableHttpTransport({ url: served.url, headers: served.headers }));
	await client.request("ping");
	assert.equal(known, false);
	await client.request("tools/list");
	await served.connected;
	const again = await post({ id: 1, method: "initialize", params: {} });
	assert.deepEqual([again.status, again.headers.get("mcp-session-id")], [403, null]);
	host.witness("report_progress", { phase: "tests" });
	for (const headers of [served.headers, { ...served.headers, "mcp-session-id": "x" }, { ...served.headers, "mcp-session-id": "" }]) {
		for (const body of [{ id: 2, method: "tools/call", params: { name: "report_progress", arguments: { phase: "tests" } } }, { method: "notifications/cancelled", params: { requestId: 1 } }, { id: 3, method: "tools/list" }]) assert.equal((await post(body, headers)).status, 404, JSON.stringify(body));
		assert.equal((await post(null, headers, "DELETE")).status, 404);
	}
	assert.notEqual((await client.request("tools/call", { name: "report_progress", arguments: { phase: "tests" } })).isError, true, "its own call goes on, and a stranger's used no naming");
	const other = await serveDispatchTools(hostTools([]));
	t.after(() => other.close());
	const mine = await byHand(other);
	assert.deepEqual([(await fetch(other.url, { method: "DELETE", headers: mine })).status, (await fetch(other.url, { method: "POST", headers: mine, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })).status], [200, 404], "one that said goodbye is gone");
});

test("a client that ended its own session makes room for the next, and nobody else does (issue #1842)", async (t) => {
	const served = await serveDispatchTools(hostTools(createReportProgress().factories));
	t.after(() => served.close());
	const post = (headers, body, method = "POST") => fetch(served.url, { method, headers, ...(method === "POST" && { body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }) }) }), come = () => post(served.headers, { method: "initialize", params: {} });
	const first = { ...served.headers, "mcp-session-id": (await come()).headers.get("mcp-session-id") };
	assert.equal(served.held(), false, "it was not told the tools yet");
	await (await post(first, { method: "tools/list" })).json();
	assert.equal(served.held(), true);
	assert.deepEqual([(await post(served.headers, null, "DELETE")).status, (await come()).status, served.held()], [404, 403, true], "a stranger can't end it, nor come beside it");
	assert.equal((await post(first, null, "DELETE")).status, 200);
	assert.equal(served.held(), false);
	const next = { ...served.headers, "mcp-session-id": (await come()).headers.get("mcp-session-id") };
	assert.notEqual(next["mcp-session-id"], first["mcp-session-id"]);
	assert.deepEqual([(await post(first, { method: "tools/list" })).status, served.held()], [404, false], "the old session is no key to the new one");
	await (await post(next, { method: "tools/list" })).json();
	assert.deepEqual([served.held(), (await come()).status], [true, 403]);
});

test("an approval's result is the one the runner asks for, and one that is refused ends nothing", async (t) => {
	const mine = createRequestApproval(["merge-main"]), own = hostTools(mine.factories);
	const { call } = await connected(t, own);
	assert.equal((await call(APPROVAL_TOOL, { action: "drop-tables", summary: "x" })).isError, true);
	assert.deepEqual([own.ended(), mine.state.called], [null, false]);
	await call(APPROVAL_TOOL, { action: "merge-main", summary: "Merge it." });
	assert.deepEqual(approvalTerminal(own.ended(), mine.state), mine.state.approval);
});

test("what pi judges before a tool runs is judged here: types unconverted, bounds, unknown fields, and never the value in the words", async (t) => {
	const ran = [];
	const host = hostTools([{ name: "job-x", factory: (api) => registerExact(api, { name: "x", label: "x", description: "x", parameters: { type: "object", properties: { n: { type: "integer", minimum: 1 }, w: { type: "string", minLength: 1, maxLength: 3, pattern: "^[a-z]+$" }, l: { type: "array", maxItems: 1, items: { type: "string" } }, k: { type: "string", enum: ["a", "b"] }, u: { anyOf: [{ type: "string" }, { type: "object", properties: { f: { type: "string" } }, required: ["f"], additionalProperties: false }] } }, required: ["n"], additionalProperties: false }, execute: async (_id, args) => (ran.push(args), { content: [{ type: "text", text: "ran" }] }) }) }]);
	const { call } = await connected(t, host);
	for (const bad of [{}, { n: "1" }, { n: 1.5 }, { n: 0 }, { n: 1, w: "" }, { n: 1, w: "abcd" }, { n: 1, w: "A" }, { n: 1, l: ["a", "b"] }, { n: 1, l: "a" }, { n: 1, k: "canary" }, { n: 1, u: { g: 1 } }, { n: 1, canary: 1 }, [], "x"]) {
		const got = await call("x", bad);
		assert.equal(got.isError, true, JSON.stringify(bad));
		assert.ok(!words(got).includes("canary"), words(got));
	}
	assert.deepEqual(ran, []);
	for (const good of [{ n: 1 }, { n: 2, w: "abc", l: ["a"], k: "b", u: { f: "x" } }, { n: 1, u: "x" }]) assert.notEqual((await call("x", good)).isError, true, JSON.stringify(good));
	assert.equal(ran.length, 3);
	assert.equal((await call("toString", {})).isError, true);
});

test("this judge and pi's own say the same of a call, bound by bound", () => {
	const str = (more) => ({ type: "string", ...more });
	const cases = [
		[str({ maxLength: 2 }), ["ab", "abc", "\u{1f600}\u{1f600}", "e\u0301e\u0301", "\u{1f468}\u200d\u{1f469}"]], [str({ minLength: 2 }), ["a", "\u{1f600}", "ab"]], [str({ pattern: "^[a-z]{2}$" }), ["ab", "ab\n", "aB"]], [str({ enum: ["a", "b"] }), ["a", "c"]],
		[{ type: "integer", minimum: 1, maximum: 3 }, [0, 1, 3, 4]], [{ type: "array", minItems: 1, maxItems: 2, items: str({ maxLength: 1 }) }, [[], ["a"], ["a", "b", "c"], ["ab"]]],
		[{ anyOf: [str({ maxLength: 1 }), { type: "object", properties: { f: str({}) }, required: ["f"], additionalProperties: false }] }, ["a", "ab", { f: "x" }, {}, { f: "x", g: 1 }]],
	];
	for (const [schema, values] of cases) for (const value of values) {
		const parameters = { type: "object", properties: { v: schema }, required: ["v"], additionalProperties: false };
		let pi = true;
		try { validateToolArguments({ name: "t", parameters }, { type: "toolCall", id: "1", name: "t", arguments: { v: value } }); } catch { pi = false; }
		assert.equal(boundsProblem(parameters, { v: value }) === null, pi, `${JSON.stringify(schema)} ${JSON.stringify(value)}`);
	}
});

test("no tool of the job has a schema word this can't judge, and none asks pi's api for more than there is", () => {
	const found = new Set();
	const walk = (schema) => {
		for (const [key, value] of Object.entries(schema)) {
			found.add(key);
			if (key === "properties") Object.values(value).forEach(walk);
			else if (key === "items") walk(value);
			else if (key === "anyOf") value.forEach(walk);
		}
	};
	for (const tool of piTools(every(tempDir("pd-tools-")).factories)) walk(tool.parameters);
	assert.deepEqual([...found].filter((key) => !SCHEMA_WORDS.includes(key)), []);
	for (const factory of [(api) => api.setModel("x"), (api) => api.on("turn_end", () => {})]) assert.throws(() => hostTools([{ name: "job-y", factory }]), /job-y .* this server has none of/);
	const twice = createReportProgress().factories;
	assert.throws(() => hostTools([...twice, ...twice]), /two of the job's own tools/);
});

test("the door: this run's token alone, one path, one method, one message, nothing past the size, and a throw is an answer", async (t) => {
	const host = hostTools([{ name: "job-z", factory: (api) => registerExact(api, { name: "z", label: "z", description: "z", parameters: { type: "object", properties: {} }, execute: async () => { throw new Error("it broke"); } }) }]);
	const served = await serveDispatchTools(host);
	t.after(() => served.close());
	const session = await byHand(served);
	const post = (body, { headers = session, url = served.url, method = "POST" } = {}) => fetch(url, { method, headers: { "content-type": "application/json", ...headers }, ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
	const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
	assert.deepEqual([(await post(ping)).status, new URL(served.url).hostname], [200, "127.0.0.1"]);
	for (const headers of [{}, { Authorization: "Bearer x" }, { Authorization: `${served.headers.Authorization}x` }, { ...session, origin: "http://127.0.0.1" }, { ...session, Authorization: "x" }]) assert.equal((await post(ping, { headers })).status, 401);
	assert.equal((await post(ping, { url: served.url.replace("/mcp", "/other") })).status, 404);
	assert.equal((await post(null, { method: "GET" })).status, 405);
	const deep = (n) => "[".repeat(n) + "]".repeat(n);
	for (const bad of [`{"jsonrpc":"2.0","id":${deep(200_000)},"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"z","arguments":{"a":${deep(5_000)}}}}`, '{"jsonrpc":"2.0","id":1.5,"method":"ping"}', '{"jsonrpc":"2.0","id":null,"method":"ping"}', "{", "[]", "null", JSON.stringify([ping]), JSON.stringify({ id: 1, method: "ping" })]) assert.equal((await post(bad)).status, 400, bad);
	assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
	assert.equal((await (await post({ jsonrpc: "2.0", id: 2, method: "resources/list" })).json()).error.code, -32601);
	host.witness("z", {});
	const thrown = (await (await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "z" } })).json()).result;
	assert.deepEqual([thrown.isError, words(thrown)], [true, "it broke"]);
	for (const times of [1, 2, 8]) assert.equal((await post(`{"x":"${"y".repeat(CALL_MAX_BYTES * times)}"}`)).status, 413, `${times} MiB`);
	const later = await post({ jsonrpc: "2.0", id: "d", method: "server/discover" }, { headers: { ...served.headers, "mcp-protocol-version": "2026-07-28" } });
	assert.deepEqual([later.status, (await later.json()).id], [400, "d"], "a client of the next protocol goes back to initialize on this");
	const asked = async (protocolVersion) => (await answerRpc(host, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion } })).result.protocolVersion;
	assert.deepEqual([await asked("2025-06-18"), await asked("2025-03-26"), await asked("x")], ["2025-06-18", "2025-11-25", "2025-11-25"]);
	// A path no parser takes, sent as it is: an answer, and the server goes on.
	const raw = await new Promise((resolve, reject) => { const socket = connect(new URL(served.url).port, "127.0.0.1", () => socket.write(`GET // HTTP/1.1\r\nHost: x\r\nAuthorization: ${served.headers.Authorization}\r\n\r\n`)); socket.on("data", (d) => { resolve(String(d).split("\r\n")[0]); socket.destroy(); }); socket.on("error", reject); });
	assert.match(raw, /404/);
	assert.equal((await post(ping)).status, 200, "and it goes on");
});

test("two calls at once run one after the other, and each call and its result is told to the transcript's keeper", async (t) => {
	const order = [], kept = [];
	const host = hostTools([{ name: "job-s", factory: (api) => registerExact(api, { name: "s", label: "s", description: "s", parameters: { type: "object", properties: { n: { type: "integer" } } }, execute: async (_id, { n }) => { order.push(`in ${n}`); await new Promise((go) => setTimeout(go, n === 1 ? 30 : 0)); order.push(`out ${n}`); return { content: [{ type: "text", text: String(n) }] }; } }) }], { onResult: (made, message) => kept.push([made.toolName, made.arguments, made.toolCallId === message.toolCallId, message.isError]) });
	const { call } = await connected(t, host);
	await Promise.all([call("s", { n: 1 }), call("s", { n: 2 })]);
	assert.deepEqual(order, ["in 1", "out 1", "in 2", "out 2"]);
	assert.deepEqual(kept, [["s", { n: 1 }, true, false], ["s", { n: 2 }, true, false]]);
});

test("a call is taken back by MCP's own word and by a client that hangs up, whether it runs or still waits its turn", async (t) => {
	const ran = [], aborted = [], began = new Map();
	const factory = (api) => registerExact(api, { name: "w", label: "w", description: "w", parameters: { type: "object", properties: { n: { type: "integer" } } }, execute: (_id, { n }, signal) => new Promise((done) => { ran.push(n); signal.addEventListener("abort", () => { aborted.push(n); done({ content: [], terminate: true, isError: true }); }); began.get(n)?.resolve(); }) });
	const host = hostTools([{ name: "job-w", factory }]);
	const served = await serveDispatchTools(host);
	t.after(() => served.close());
	const headers = await byHand(served);
	const post = (body, signal) => fetch(served.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...body }), signal });
	const start = (id, n, signal) => { began.set(n, Promise.withResolvers()); host.witness("w", { n }); return post({ id, method: "tools/call", params: { name: "w", arguments: { n } } }, signal).then((r) => r.json(), () => "gone"); };
	const until = async (what) => { for (let i = 0; i < 100 && !what(); i++) await new Promise((go) => setTimeout(go, 10)); assert.ok(what()); };
	const one = start("a", 1);
	await began.get(1).promise;
	const hangs = new AbortController(), two = start("b", 2, hangs.signal);
	await new Promise((go) => setTimeout(go, 50));
	hangs.abort();
	assert.equal(await two, "gone");
	await post({ method: "notifications/cancelled", params: { requestId: "other" } });
	assert.deepEqual(aborted, []);
	assert.equal((await post({ method: "notifications/cancelled", params: { requestId: "a" } })).status, 202);
	await one;
	const again = new AbortController(), three = start("c", 3, again.signal);
	await began.get(3).promise;
	assert.deepEqual([ran, aborted, host.ended()], [[1, 3], [1], null], "the one that waited never ran");
	again.abort();
	assert.equal(await three, "gone");
	await until(() => aborted.includes(3));
});

test("once the server is closed nothing more is done, and what an adapter throws takes no answer from the agent", async () => {
	const ran = [], logged = [];
	const factory = (api) => { registerExact(api, { name: "q", label: "q", description: "q", parameters: { type: "object", properties: {} }, execute: async () => (ran.push(1), { content: [{ type: "text", text: "ok" }], terminate: true }) }); };
	const host = hostTools([{ name: "job-q", factory }], { log: (event, fields) => logged.push([event, fields]), onResult: () => { throw Object.assign(new Error("the disk is /secret"), { code: "ENOSPC" }); }, onEnd: () => ran.push("end") });
	const served = await serveDispatchTools(host);
	host.witness("q", {});
	assert.equal(words(await host.call("q", {})), "ok");
	assert.deepEqual([ran, logged], [[1, "end"], [["dispatch_tools_told", { code: "ENOSPC" }]]], "and only the code is logged");
	const shut = hostTools([{ name: "job-q", factory }]);
	const waits = shut.call("q", {});
	shut.close();
	assert.equal((await waits).isError, true);
	shut.witness("q", {});
	assert.equal((await shut.call("q", {})).isError, true);
	assert.equal(ran.length, 2);
	await served.close();
});

test("a hold that refuses a call is heard, only a result that ends the run ends it, and an error ends nothing", async () => {
	const ends = [];
	let slow = null;
	const factory = (api) => {
		for (const [name, result] of [["held", {}], ["plain", {}], ["fails", { terminate: true, isError: true }]]) registerExact(api, { name, label: name, description: name, parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "ran" }], ...result }) });
		api.on("tool_call", async (event) => { if (event.toolName === "held") return { block: true, reason: "not this one" }; await slow; return undefined; });
	};
	const host = hostTools([{ name: "job-h", factory }], { onEnd: (one) => ends.push(one) });
	const said = [];
	for (const name of ["held", "plain", "fails"]) { host.witness(name, {}); const got = await host.call(name, {}); said.push([words(got), got.isError]); }
	assert.deepEqual([said, ends, host.ended()], [[["not this one", true], ["ran", false], ["ran", true]], [], null]);
	// Taken back while a hold thinks: what comes after it is not done.
	const go = Promise.withResolvers(), back = new AbortController();
	slow = go.promise;
	host.witness("plain", {});
	const late = host.call("plain", {}, { signal: back.signal });
	await new Promise((next) => setTimeout(next, 10));
	back.abort();
	go.resolve();
	assert.equal(words(await late), "This call was taken back.");
});

test("a task that follows is the outbox's own request, under a number nobody used, within the worker's bounds", async (t) => {
	const outbox = tempDir("pd-tools-");
	writeFileSync(join(outbox, "request-1.json"), "the agent's own");
	const { call } = await connected(t, hostTools(createFollowOn({ outbox }).factories));
	for (const bad of [{}, { flow: "../x" }, { flow: "Fix" }, { flow: "fix", task: " " }, { flow: "fix", folder: "/etc" }, { flow: "fix", task: "\u{1f600}".repeat(1100) }]) assert.equal((await call(FOLLOW_ON_TOOL, bad)).isError, true, JSON.stringify(bad).slice(0, 60));
	assert.equal(existsSync(join(outbox, "request-2.json")), false);
	assert.match(words(await call(FOLLOW_ON_TOOL, { flow: "tidy", task: "Look at the docs" })), /tidy follows once this run has ended, if/);
	assert.deepEqual(JSON.parse(readFileSync(join(outbox, "request-2.json"), "utf8")), { flow: "tidy", task: "Look at the docs" });
	assert.equal(readFileSync(join(outbox, "request-1.json"), "utf8"), "the agent's own");
	for (let i = 1; i < FOLLOW_ON_MAX; i++) assert.notEqual((await call(FOLLOW_ON_TOOL, { flow: "tidy" })).isError, true);
	assert.equal((await call(FOLLOW_ON_TOOL, { flow: "tidy" })).isError, true, "and a loop stops");
	// A disk that is full halfway leaves no half request behind.
	const full = tempDir("pd-tools-"), [tool] = piTools(createFollowOn({ outbox: full, fs: { ...nodeFs, writeFileSync: (file) => { nodeFs.writeFileSync(file, "{"); throw Object.assign(new Error("full"), { code: "ENOSPC" }); } } }).factories);
	assert.deepEqual([(await tool.execute("1", { flow: "tidy" })).isError, nodeFs.readdirSync(full)], [true, []]);
	const worker = readFileSync(new URL("../../../worker/src/outbox.mjs", import.meta.url), "utf8");
	assert.ok(worker.includes(`const SKILL_NAME_RE = ${FOLLOW_ON_FLOW_RE};`) && worker.includes(`const MAX_REQUEST_BYTES = ${FOLLOW_ON_MAX_BYTES};`), "the worker's own bounds");
});
