/**
 * A preload (`node --import`) that answers a draft of a task's calls in the place of Anthropic, OpenAI and Google, at their own
 * addresses, so a real runner judges them by the catalog's real prices (issue #1358). Nothing leaves the machine: `fetch` is pinned
 * to the stand-in, any other address is an error, and an outbound socket to anything but loopback is refused.
 *
 * Asked which files it wants, it names DRAFT_PROVIDER_LOOK's (a JSON list of lines, one answer a call, the last repeating); asked for
 * the task, it answers DRAFT_PROVIDER_ANSWERS' the same way. It reports a token for every three bytes it was sent and for every three
 * it wrote, which is more than any of the three counts, or DRAFT_PROVIDER_TOKENS. Each request is a line of DRAFT_PROVIDER_LOG.
 */
import { appendFileSync } from "node:fs";
import net from "node:net";

const LOOPBACK = /^(?:localhost|::1|127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
	const first = Array.isArray(args[0]) ? args[0][0] : args[0];
	const host = first !== null && typeof first === "object" ? (first.path ? "localhost" : first.host ?? "localhost") : typeof args[1] === "string" ? args[1] : "localhost";
	if (LOOPBACK.test(host)) return connect.apply(this, args);
	process.nextTick(() => this.destroy(new Error("offline: an outbound connection was refused")));
	return this;
};

const of = (name, n) => { const list = JSON.parse(process.env[name] ?? "[]"); return list[Math.min(n, list.length - 1)] ?? ""; };
const seen = { look: 0, answer: 0 };
const sse = (rows) => new Response(rows.map(([type, data]) => `${type ? `event: ${type}\n` : ""}data: ${JSON.stringify(type ? { type, ...data } : data)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

async function answer(input, init) {
	const request = new Request(input, init);
	const url = new URL(request.url);
	const raw = await request.text();
	const body = JSON.parse(raw);
	const api = url.origin === "https://api.anthropic.com" ? "anthropic" : url.origin === "https://api.openai.com" ? "openai" : url.origin === "https://generativelanguage.googleapis.com" ? "google" : null;
	if (api === null) throw new Error("offline: no such address");
	const system = api === "anthropic" ? (body.system ?? []).map((b) => b.text ?? b).join("") : api === "openai" ? JSON.stringify((body.input ?? []).filter((m) => ["system", "developer"].includes(m.role))) + (body.instructions ?? "") : JSON.stringify(body.systemInstruction ?? "");
	const look = raw.includes("First say what you need to see");
	const text = look ? of("DRAFT_PROVIDER_LOOK", seen.look++) : of("DRAFT_PROVIDER_ANSWERS", seen.answer++);
	const counted = process.env.DRAFT_PROVIDER_TOKENS ? JSON.parse(process.env.DRAFT_PROVIDER_TOKENS) : { input: Math.ceil(Buffer.byteLength(raw) / 3), output: Math.ceil(Buffer.byteLength(text) / 3) };
	appendFileSync(process.env.DRAFT_PROVIDER_LOG, `${JSON.stringify({ api, look, bytes: Buffer.byteLength(raw), tools: (body.tools ?? []).length, max: body.max_tokens ?? body.max_output_tokens ?? body.generationConfig?.maxOutputTokens ?? null, bearer: request.headers.get("authorization")?.replace(/^Bearer /, "") ?? null, agent: request.headers.get("user-agent"), system, raw })}\n`);
	if (process.env.DRAFT_PROVIDER_STATUS) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: `bad: ${raw.slice(0, 2000)}` } }), { status: Number(process.env.DRAFT_PROVIDER_STATUS), headers: { "content-type": "application/json" } });
	if (api === "anthropic") {
		return sse([
			["message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: counted.input, output_tokens: 1 } } }],
			["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
			["content_block_delta", { index: 0, delta: { type: "text_delta", text } }],
			["content_block_stop", { index: 0 }],
			["message_delta", { delta: { stop_reason: process.env.DRAFT_PROVIDER_CUT && !look ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: counted.output } }],
			["message_stop", {}],
		]);
	}
	if (api === "openai") {
		const item = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
		return sse([
			["response.created", { response: { id: "resp_1" } }],
			["response.output_item.added", { output_index: 0, item: { ...item, content: [] } }],
			["response.output_item.done", { output_index: 0, item }],
			["response.completed", { response: { id: "resp_1", status: "completed", output: [item], usage: { input_tokens: counted.input, output_tokens: counted.output, total_tokens: counted.input + counted.output } } }],
		]);
	}
	// A Google AI Ultra login asks the same address by another road (google-interactions), which answers in events of its own.
	if (url.pathname.endsWith("/interactions:createPerUserQuota")) {
		return sse([
			[null, { event_type: "step.start", index: 0, step: { type: "model_output" } }],
			[null, { event_type: "step.delta", index: 0, delta: { type: "text", text } }],
			[null, { event_type: "step.stop", index: 0 }],
			[null, { event_type: "interaction.completed", interaction: { id: "interaction-1", status: "completed", usage: { total_input_tokens: counted.input, total_output_tokens: counted.output, total_tokens: counted.input + counted.output } } }],
		]);
	}
	return sse([[null, { candidates: [{ index: 0, content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: counted.input, candidatesTokenCount: counted.output, totalTokenCount: counted.input + counted.output } }]]);
}
Object.defineProperty(globalThis, "fetch", { configurable: false, enumerable: true, get: () => answer, set: () => {} });
