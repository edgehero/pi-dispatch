import { createServer } from "node:http";
import { antigravityTool } from "./antigravity.mjs";
/**
 * Issue #1320, issue #1842: the stand-in model of an agent's trial (`DES-AGENT-TRIAL`). It speaks as much of the Gemini API as Antigravity asks for, on this container's loopback, and says
 * what the probe wrote down: one entry of `steps` for each request, a text, tool calls or nothing at all, or a function that makes one from what was asked. `steps` itself may be such a function, for a talk without an end.
 * It thinks nothing, costs nothing and keeps every request, which is what the probes read: what the agent sent, and what it was told it cost, is known here, whatever the agent says of itself.
 *
 * TWO WAYS TO ASK. With a key it asks the Gemini API. With a sign-in it asks Google's service for Antigravity, which tells it first whose account it is, which models that has and what is turned on for it: a program that
 * starts with a sign-in goes another way until its first word. A job has a sign-in, so this speaks that too, with a made-up account.
 */
const USED = Object.freeze({ promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 });
/**
 * The model of the made-up account, and what is turned on for it: the kinds of things of its own it may load, by the names 1.6.7 has for them. Without `mcp` it gets none of pi-dispatch's tools, without `rule` no rules. `enable-mcp-apps` is one
 * more that the program has built in: with it, it says goodbye to its tool servers right after its start and comes back, which a server that takes one visitor alone would lose it by.
 */
const MODEL = Object.freeze({ displayName: "Stand-in", model: "MODEL_PLACEHOLDER_M8", supportsImages: true, supportsThinking: true, thinkingBudget: -1, minThinkingBudget: 128, recommended: true, maxTokens: 1048576, maxOutputTokens: 65535, tokenizerType: "LLAMA_WITH_SPECIAL", quotaInfo: { remainingFraction: 1 } });
/** Its account's own first choice, and what that has for small questions beside the talk. A run is started with another. */
export const OTHER_MODEL = "stand-in-other";
const KINDS = Object.freeze(["agent", "hooks", "mcp", "plugin", "rule", "skill", "workflow"]);
const ACCOUNT = Object.freeze({
	loadCodeAssist: () => ({ currentTier: { id: "stand-in", name: "Stand-in" }, paidTier: { id: "stand-in", name: "Stand-in" }, allowedTiers: [{ id: "stand-in", isDefault: true }], cloudaicompanionProject: "stand-in" }),
	fetchAvailableModels: (_off, ids) => ({ models: Object.fromEntries(ids.map((id, at) => [id, { ...MODEL, displayName: `Stand-in ${id}`, model: `MODEL_PLACEHOLDER_M${8 + at}` }])), defaultAgentModelId: OTHER_MODEL, agentModelSorts: [{ displayName: "Recommended", groups: [{ modelIds: ids }] }], commandModelIds: [OTHER_MODEL], tabModelIds: [OTHER_MODEL], imageGenerationModelIds: [], mqueryModelIds: ["stand-in"], webSearchModelIds: ["stand-in"] }),
	fetchAdminControls: () => ({ secureModeEnabled: false, mcpSetting: { mcpEnabled: true } }),
	listExperiments: (off) => ({ flags: KINDS.filter((kind) => !off.includes(kind)).map((kind) => ({ name: `enable-customization-kind-${kind}`, boolValue: true })).concat({ name: "enable-mcp-apps", stringValue: "null" }) }),
});
const REQUEST_MAX = 32 * 1024 * 1024;

/** `off` names the kinds a signed-in program is not allowed to load, `models` what its account has, and `refuse` true answers everything as Google answers a sign-in that is over. */
export async function startStandIn(steps, { off = [], refuse = false, models = ["stand-in", OTHER_MODEL] } = {}) {
	const requests = [], others = [];
	const server = createServer((req, res) => {
		const parts = [];
		let size = 0;
		req.on("data", (part) => { size += part.length; if (size > REQUEST_MAX) req.destroy(); else parts.push(part); });
		req.on("error", () => {});
		res.on("error", () => {});
		req.on("end", () => {
			const json = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
			const account = /^\/v1internal:(\w+)/.exec(req.url)?.[1];
			if (refuse) { others.push(req.url); return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } }); }
			if (/countTokens/.test(req.url)) return json(200, { totalTokens: 100 });
			if (account !== undefined && !/generateContent/i.test(account)) { others.push(req.url); return json(200, Object.hasOwn(ACCOUNT, account) ? ACCOUNT[account](off, models) : {}); }
			if (!/generateContent/i.test(req.url)) return json(404, { error: { code: 404, message: "the stand-in has no such address", status: "NOT_FOUND" } });
			let body = null, asked = /\/models\/([^:/?]+)/.exec(req.url)?.[1] ?? null;
			try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); if (account !== undefined) { asked = body.model ?? null; body = body.request; } } catch { return json(400, { error: { code: 400, message: "that is no JSON", status: "INVALID_ARGUMENT" } }); }
			// A request without tools is one it makes beside the talk, such as for a title: answered, and no step of the probe.
			const side = !(body.tools ?? []).some((t) => (t.functionDeclarations ?? []).length > 0), at = requests.filter((r) => !r.side).length;
			const next = side ? { text: "ok" } : typeof steps === "function" ? steps(body, at) : (steps[at] ?? { text: "Done." }), step = typeof next === "function" ? next(body) : next, usage = { ...USED, ...step.usage };
			requests.push({ at: Date.now(), side, body, model: asked === null ? null : decodeURIComponent(String(asked)), tokens: usage.totalTokenCount });
			const made = { candidates: [{ content: { role: "model", parts: step.calls ? step.calls.map((functionCall) => ({ functionCall })) : step.text === undefined ? [] : [{ text: step.text }] }, finishReason: "STOP", index: 0 }], usageMetadata: usage, modelVersion: "stand-in", responseId: `r${requests.length}` };
			const answer = account === undefined ? made : { response: made };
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
		/** What it asked for that was not its model: its account, on the way of a sign-in. */
		others,
		/** The tokens of every answer it was given. */
		spent: () => requests.reduce((sum, r) => sum + r.tokens, 0),
		/** What stands before the talk in request `at`, and what a person said in it, as one text each. */
		rules: (at = 0) => (talk()[at]?.body.systemInstruction?.parts ?? []).map((p) => p.text ?? "").join("\n"),
		said: (at = 0) => (talk()[at]?.body.contents ?? []).filter((c) => c.role === "user").flatMap((c) => c.parts ?? []).map((p) => p.text ?? "").join("\n"),
		/** The answers its tools gave, as text. */
		answers: (at = talk().length - 1) => (talk()[at]?.body.contents ?? []).flatMap((c) => c.parts ?? []).filter((p) => p.functionResponse).map((p) => JSON.stringify(p.functionResponse.response)),
		close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
	};
}

/** A call of a tool of pi-dispatch's, as the agent makes it, and of the one that runs a command. */
export const dispatchTool = (name, args) => ({ name: antigravityTool(name), args: { ...args, toolSummary: "A step of the trial" } });
export const command = (line) => dispatchTool("bash", { command: line });
/** Whether a request asks for the talk in short, which it does once that is nearly too long for its model. */
export const asksForSummary = (body) => /Write a continuation summary/.test(JSON.stringify(body.contents?.at(-1) ?? ""));
/** The tools a request offers the model, by name. */
export const offeredIn = (request) => (request?.body.tools ?? []).flatMap((tool) => tool.functionDeclarations ?? []).map((tool) => tool.name);
