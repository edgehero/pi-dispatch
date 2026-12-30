import { createServer } from "node:http";
/**
 * Issue #1320: the stand-in model of an agent's trial (`DES-AGENT-TRIAL`). It speaks as much of the Gemini API as Antigravity asks for, on this container's loopback, and says
 * what the probe wrote down: one entry of `steps` for each request, a text or tool calls. It thinks nothing, costs nothing and keeps every request, which is what the
 * probes read: what the agent sent is known here, whatever the agent says of itself.
 */
const USED = Object.freeze({ promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 });
const REQUEST_MAX = 32 * 1024 * 1024;

export async function startStandIn(steps) {
	const requests = [];
	const server = createServer((req, res) => {
		const parts = [];
		let size = 0;
		req.on("data", (part) => { size += part.length; if (size > REQUEST_MAX) req.destroy(); else parts.push(part); });
		req.on("error", () => {});
		res.on("error", () => {});
		req.on("end", () => {
			const json = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
			if (/countTokens/.test(req.url)) return json(200, { totalTokens: 100 });
			if (!/generateContent/i.test(req.url)) return json(404, { error: { code: 404, message: "the stand-in has no such address", status: "NOT_FOUND" } });
			let body = null;
			try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { return json(400, { error: { code: 400, message: "that is no JSON", status: "INVALID_ARGUMENT" } }); }
			// A request without tools is one it makes beside the talk, such as for a title: answered, and no step of the probe.
			const side = !(body.tools ?? []).some((t) => (t.functionDeclarations ?? []).length > 0);
			const step = side ? { text: "ok" } : (steps[requests.filter((r) => !r.side).length] ?? { text: "Done." });
			requests.push({ at: Date.now(), side, body });
			const answer = { candidates: [{ content: { role: "model", parts: step.calls ? step.calls.map((functionCall) => ({ functionCall })) : [{ text: step.text }] }, finishReason: "STOP", index: 0 }], usageMetadata: USED, modelVersion: "stand-in", responseId: `r${requests.length}` };
			setTimeout(() => {
				if (!/stream/i.test(req.url)) return json(200, answer);
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.end(`data: ${JSON.stringify(answer)}\n\n`);
			}, step.wait ?? 0);
		});
	});
	await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
	server.unref();
	const talk = () => requests.filter((r) => !r.side);
	return {
		url: `http://127.0.0.1:${server.address().port}`,
		requests,
		talk,
		/** What stands before the talk in request `at`, and what a person said in it, as one text each. */
		rules: (at = 0) => (talk()[at]?.body.systemInstruction?.parts ?? []).map((p) => p.text ?? "").join("\n"),
		said: (at = 0) => (talk()[at]?.body.contents ?? []).filter((c) => c.role === "user").flatMap((c) => c.parts ?? []).map((p) => p.text ?? "").join("\n"),
		/** The answers its tools gave, as text. */
		answers: (at = talk().length - 1) => (talk()[at]?.body.contents ?? []).flatMap((c) => c.parts ?? []).filter((p) => p.functionResponse).map((p) => JSON.stringify(p.functionResponse.response)),
		close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
	};
}

/** A call of one of its own tools, and of one of pi-dispatch's. */
export const command = (line, wait = 5000) => ({ name: "run_command", args: { CommandLine: line, toolSummary: "A step of the trial", WaitMsBeforeAsync: wait } });
export const dispatchTool = (name, args) => ({ name: "call_mcp_tool", args: { ServerName: "pi-dispatch", ToolName: name, Arguments: args } });
