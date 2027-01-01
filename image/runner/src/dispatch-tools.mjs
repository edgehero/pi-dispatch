import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from "@earendil-works/pi-mcp";
/**
 * Issue #1778: pi-dispatch's own tools as one MCP server, for an agent that is not pi (`DES-DISPATCH-TOOLS-MCP`). The steps of a task, a
 * question, a To do, an approval, a task that follows, a verdict, a note and a view: each is the tool pi gets, not a copy.
 *
 * ONE DEFINITION. A tool of the job is a factory that pi's loader hands an api to. `hostTools` hands it another api with the three things
 * those factories use, so the words, the schema, every bound and what is written are the same code. An api member it does not have is an
 * error when the server is made, never a tool that half works.
 *
 * WHAT PI DID AROUND A TOOL is done here: the raw types (`prepareArguments`), the schema's own bounds, the holder of the name at each
 * call, a throw as an error result, and one call at a time.
 *
 * THE END. In pi a question or an approval ends the loop (`terminate`). A server can't end its client, so `ended` holds the result that did, in the
 * shape of pi's own terminal message (`parkedTerminal`, `approvalTerminal` read it as it is), every later call is refused, and
 * `onEnd` lets the adapter stop its agent.
 *
 * WHO CALLED. The server listens on this container's loopback, behind a token of this run. The agent has that token in its configuration, so what
 * runs as the agent, a repository's own script too, can read it. pi's tools can't be reached so. Two things keep such a script out:
 *
 * - ONE CLIENT. The first `initialize` gets a session id nobody else is told, and there is no second beside it. The adapter starts its agent, waits until it is
 *   `connected`, and only then hands it the task, so nothing of the repository has run yet. The id is then in the agent's memory alone, which a program
 *   file its user can't read keeps closed (`DES-DISPATCH-TOOLS-MCP`). Only a client that ended its own session makes room for the next: Antigravity does that
 *   at its start, once it has read its account's settings, and kept out there it would work on without one tool of ours.
 * - ITS OWN OUTPUT. A call waits, with nothing done or written, until the agent's output names it (`witness`). One naming lets one call through.
 */
export const DISPATCH_SERVER = "pi-dispatch";
export const DISPATCH_PATH = "/mcp";
/** A call's most bytes: past the largest tool's own bounds, and no more than one read of memory. */
export const CALL_MAX_BYTES = 1024 * 1024;

/** How long a call waits for the agent's output to name it. */
export const WITNESS_MS = 10_000;
/** The deepest a message may nest: no tool of the job comes near it, and nothing here has to walk further. */
export const MESSAGE_DEPTH = 32;

const MEMBERS = Object.freeze(["registerTool", "on", "getAllTools"]);
const text = (words) => [{ type: "text", text: words }];

/** The schema words the job's own tools use. A test holds each tool's schema to them, so a bound this can't judge is never passed over. */
export const SCHEMA_WORDS = Object.freeze(["type", "description", "properties", "required", "additionalProperties", "enum", "minLength", "maxLength", "pattern", "minItems", "maxItems", "minimum", "maximum", "items", "anyOf"]);

/**
 * The first bound of `schema` that `value` breaks, as a sentence that names the place and never repeats the value, or null. pi judges these before a tool
 * runs. The types are `exactArguments`' own, judged first.
 */
export function boundsProblem(schema, value, at = "arguments") {
	if (schema === null || typeof schema !== "object") return null;
	if (Array.isArray(schema.anyOf)) return schema.anyOf.some((branch) => typeFits(branch, value) && boundsProblem(branch, value, at) === null) ? null : `${at} fits none of the forms it may have`;
	if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(", ")}`;
	if (typeof value === "string") {
		const length = [...value].length;
		if (schema.minLength !== undefined && length < schema.minLength) return `${at} must have at least ${schema.minLength} characters`;
		if (schema.maxLength !== undefined && length > schema.maxLength) return `${at} must have at most ${schema.maxLength} characters`;
		if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) return `${at} does not have the form it must have`;
	}
	if (typeof value === "number") {
		if (schema.minimum !== undefined && value < schema.minimum) return `${at} must be at least ${schema.minimum}`;
		if (schema.maximum !== undefined && value > schema.maximum) return `${at} must be at most ${schema.maximum}`;
	}
	if (Array.isArray(value)) {
		if (schema.minItems !== undefined && value.length < schema.minItems) return `${at} must have at least ${schema.minItems}`;
		if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at} must have at most ${schema.maxItems}`;
		for (const [i, item] of value.entries()) {
			const problem = boundsProblem(schema.items, item, `${at}[${i}]`);
			if (problem !== null) return problem;
		}
	} else if (value !== null && typeof value === "object") {
		for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) return `${at} needs ${key}`;
		for (const key of Object.keys(value)) {
			if (!Object.hasOwn(schema.properties ?? {}, key)) {
				if (schema.additionalProperties === false) return `${at} has a field that is not known here`;
				continue;
			}
			const problem = boundsProblem(schema.properties[key], value[key], `${at}.${key}`);
			if (problem !== null) return problem;
		}
	}
	return null;
}
const typeFits = (schema, value) => {
	const is = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
	return schema?.type === undefined || [].concat(schema.type).some((type) => type === is || (type === "integer" && Number.isSafeInteger(value)));
};

const tooDeep = (value, left = MESSAGE_DEPTH) => value !== null && typeof value === "object" && (left === 0 || Object.values(value).some((one) => tooDeep(one, left - 1)));

/**
 * Whether `given`, the arguments of a call, are what the agent's output says, `shown`. An output that cuts long texts (`cut`, the `length` it keeps in
 * characters and the `mark` it puts after them) names such a text by its beginning.
 */
export function sameArguments(shown, given, cut = null) {
	if (typeof shown === "string" && typeof given === "string") {
		if (shown === given) return true;
		if (cut === null || !shown.endsWith(cut.mark)) return false;
		const kept = shown.slice(0, -cut.mark.length);
		return [...kept].length === cut.length && given.startsWith(kept);
	}
	if (shown === null || given === null || typeof shown !== "object" || typeof given !== "object") return Object.is(shown, given);
	const keys = Object.keys(shown);
	return Array.isArray(shown) === Array.isArray(given) && keys.length === Object.keys(given).length && keys.every((key) => Object.hasOwn(given, key) && sameArguments(shown[key], given[key], cut));
}

/** The calls that wait for the agent's output to name them, and the namings no call has used yet. */
function makeWitness({ cut, witnessMs }) {
	const namings = new Set(), waiting = new Set();
	const fits = (naming, call) => naming.name === call.name && sameArguments(naming.args, call.args, cut);
	const first = (set, test) => { for (const one of set) if (test(one)) { set.delete(one); return one; } return undefined; };
	return {
		/** Returns what says the agent is done with this call, after which its naming lets nothing through. */
		name(name, args) {
			const naming = { name, args: args ?? {} };
			const call = first(waiting, (one) => fits(naming, one));
			if (call !== undefined) { call.settle(true); return () => {}; }
			namings.add(naming);
			return () => namings.delete(naming);
		},
		/** True once it is named; false when the wait is over or the caller left. */
		wait(name, args, signal) {
			return new Promise((resolve) => {
				const call = { name, args, settle: (named) => { waiting.delete(call); clearTimeout(late); signal?.removeEventListener("abort", left); resolve(named); } };
				const left = () => call.settle(false), late = setTimeout(left, witnessMs);
				if (signal?.aborted) return left();
				if (first(namings, (naming) => fits(naming, call)) !== undefined) return call.settle(true);
				waiting.add(call);
				signal?.addEventListener("abort", left, { once: true });
			});
		},
		close() { namings.clear(); for (const call of [...waiting]) call.settle(false); },
	};
}

/**
 * The tools of `factories`, as pi's loader would hold them. `onCall` gets each call as it begins, `onUpdate` is told while one has something to show, and `onResult` the same with its result, so an adapter can keep the transcript the worker
 * reads the steps from. `onEnd` is told once, with the result that ended the run. `cut` is how the agent's output cuts a long text, null for one that cuts none.
 */
export function hostTools(factories, { onCall = () => {}, onUpdate = () => {}, onResult = () => {}, onEnd = () => {}, log = () => {}, cut = null, witnessMs = WITNESS_MS } = {}) {
	const tools = new Map(), holds = [], witness = makeWitness({ cut, witnessMs });
	for (const { name: factoryName, factory } of factories) {
		const api = new Proxy(
			{
				registerTool(tool) {
					if (tools.has(tool.name)) throw new Error(`two of the job's own tools are called ${tool.name}`);
					tools.set(tool.name, { ...tool, sourceInfo: { path: `<inline:${factoryName}>` } });
				},
				on(event, handler) {
					if (event !== "tool_call") throw new Error(`${factoryName} listens for ${event}, which this server has none of`);
					holds.push(handler);
				},
				getAllTools: () => [...tools.values()],
			},
			{ get(target, key) { if (!MEMBERS.includes(key)) throw new Error(`${factoryName} asks for ${String(key)}, which this server has none of`); return target[key]; } },
		);
		factory(api);
	}
	const state = { ended: null, closed: false, calls: 0 };
	let turn = Promise.resolve();
	const no = (words) => ({ content: text(words), details: {}, isError: true });
	// What an adapter does with a result is its own: it must not take the answer from the agent.
	const told = (what, ...args) => { try { what(...args); } catch (error) { log("dispatch_tools_told", { code: typeof error?.code === "string" ? error.code : "error" }); } };

	async function run(name, args, signal) {
		// Asked again before anything is done, since a hold can take its time: a call that was taken back writes nothing.
		const over = () => (state.closed || state.ended !== null ? "This run has ended. Stop here: nothing more is done or written down." : signal?.aborted ? "This call was taken back." : null);
		if (over() !== null) return no(over());
		const tool = tools.get(name), toolCallId = `dispatch_${++state.calls}_${randomBytes(6).toString("hex")}`;
		let result;
		told(onCall, { toolCallId, toolName: name, arguments: args });
		try {
			const given = tool.prepareArguments ? tool.prepareArguments(args) : args;
			const problem = boundsProblem(tool.parameters, given);
			if (problem !== null) throw new Error(problem);
			for (const hold of holds) {
				const held = await hold({ type: "tool_call", toolCallId, toolName: name, input: given });
				if (held?.block) throw new Error(held.reason ?? "This call was refused.");
			}
			if (over() !== null) throw new Error(over());
			result = await tool.execute(toolCallId, given, signal, () => told(onUpdate));
		} catch (error) {
			result = no(error instanceof Error ? error.message : "The tool failed.");
		}
		const message = { role: "toolResult", toolCallId, toolName: name, content: result.content, details: result.details ?? {}, isError: result.isError === true, timestamp: Date.now() };
		const ends = result.terminate === true && !message.isError;
		if (ends) state.ended = message;
		told(onResult, { toolCallId, toolName: name, arguments: args }, message);
		if (ends) told(onEnd, message);
		return message;
	}

	return {
		names: () => [...tools.keys()],
		list: () => [...tools.values()].map(({ name, label, description, parameters }) => ({ name, title: label, description, inputSchema: parameters })),
		/** One call after another, in the order each was both named and here: two at once would see the state before the other. */
		async call(name, args, { signal } = {}) {
			if (!tools.has(name)) return no("There is no such tool.");
			const given = args === undefined ? {} : args;
			if (state.closed || !(await witness.wait(name, given, signal))) return no("This call was not let through: your output did not name it, or it was done already.");
			const mine = turn.then(() => run(name, given, signal));
			turn = mine.catch(() => {});
			return mine;
		},
		/** The agent's own output says that it makes this call. Returns what to call once that output says the call is over. */
		witness: (name, args) => witness.name(name, args),
		/** The result that ended the run, in the shape of pi's terminal message; null for a run no tool ended. */
		ended: () => state.ended,
		/** How many calls were let through. */
		calls: () => state.calls,
		close() { state.closed = true; witness.close(); },
	};
}

/** The versions that take one message at a time. The first ones let a client send several at once, which this server does not take. */
const VERSIONS = Object.freeze(SUPPORTED_PROTOCOL_VERSIONS.filter((version) => version >= "2025-06-18"));

/** The answer to one JSON-RPC message, or null for one that takes none. */
export async function answerRpc(host, message, { signal } = {}) {
	const { id, method, params } = message;
	if (id === undefined) return null;
	const ok = (result) => ({ jsonrpc: "2.0", id, result });
	const no = (code, words) => ({ jsonrpc: "2.0", id, error: { code, message: words } });
	switch (method) {
		case "initialize": {
			const asked = params?.protocolVersion;
			return ok({ protocolVersion: VERSIONS.includes(asked) ? asked : LATEST_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: DISPATCH_SERVER, version: "1" } });
		}
		case "ping":
			return ok({});
		case "tools/list":
			return ok({ tools: host.list() });
		case "tools/call": {
			if (typeof params?.name !== "string") return no(-32602, "a call names its tool");
			const { content, isError } = await host.call(params.name, params.arguments, { signal });
			return ok({ content, ...(isError && { isError: true }) });
		}
		default:
			return no(-32601, "this server has no such method");
	}
}

/**
 * The host over MCP's streamable HTTP, on this container's loopback at a port of its own. One session and no stream from the server: each POST gets its one
 * answer as JSON. `headers` is what the agent's configuration sends with it.
 */
export async function serveDispatchTools(host, { log = () => {} } = {}) {
	const token = randomBytes(32).toString("base64url");
	const want = Buffer.from(`Bearer ${token}`);
	const same = (given, known) => { const got = Buffer.from(typeof given === "string" ? given : ""); return got.length === known.length && timingSafeEqual(got, known); };
	// The one client, once it has come. Nobody takes its place while it is there: a second would be a stranger. `listed` is that it was told the tools.
	const session = { id: null, over: false, listed: false }, client = Promise.withResolvers();
	const mine = (req) => session.id !== null && !session.over && same(req.headers["mcp-session-id"], session.id);
	const running = new Map();
	const bad = (code, message) => ({ jsonrpc: "2.0", id: null, error: { code, message } });
	const idOf = (id) => (typeof id === "string" && id.length <= 256) || Number.isSafeInteger(id);

	/** `[status, body, headers]` for one whole request. */
	async function answer(body, req, res) {
		let message;
		try { message = JSON.parse(body); } catch { return [400, bad(-32700, "that is no JSON")]; }
		if (message === null || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" || (message.id !== undefined && !idOf(message.id)) || tooDeep(message)) return [400, bad(-32600, "one JSON-RPC message at a time")];
		// A client of a later protocol asks that way first, and goes back to `initialize` on this answer.
		const version = req.headers["mcp-protocol-version"];
		if (version !== undefined && !VERSIONS.includes(version)) return [400, { ...bad(-32600, `this server speaks ${VERSIONS.join(", ")}`), id: message.id ?? null }];
		if (message.method === "initialize") {
			if ((session.id !== null && !session.over) || message.id === undefined) return [403, { ...bad(-32600, "this server has its client"), id: message.id ?? null }];
			const id = randomBytes(32).toString("base64url");
			Object.assign(session, { id: Buffer.from(id), over: false, listed: false });
			return [200, await answerRpc(host, message), { "mcp-session-id": id }];
		}
		if (!mine(req)) return [404, { ...bad(-32600, "no such session"), id: message.id ?? null }];
		// Its tools are known to it from here on.
		if (message.method === "tools/list") {
			const own = session.id;
			res.once("finish", () => { if (session.id === own) session.listed = true; client.resolve(); });
		}
		if (message.method === "notifications/cancelled") { for (const one of running.get(message.params?.requestId) ?? []) one.abort(); return [202, null]; }
		if (message.id === undefined) return [202, null];
		// A call is taken back by that notification, and by a client that hangs up: on a loopback that is a client that is gone, and nobody is left to hear.
		const gone = new AbortController(), alike = running.get(message.id) ?? new Set();
		running.set(message.id, alike.add(gone));
		const left = () => { if (!res.writableEnded) gone.abort(); };
		res.on("close", left);
		try { return [200, await answerRpc(host, message, { signal: gone.signal })]; } finally { res.off("close", left); alike.delete(gone); if (alike.size === 0) running.delete(message.id); }
	}

	const server = createServer((req, res) => {
		// The body is made before the head is sent, so what can't be written is an answer of 500 and never an error nobody catches.
		const end = (status, body = null, more = {}) => {
			if (res.headersSent || res.destroyed) return;
			const out = body === null ? undefined : JSON.stringify(body);
			res.writeHead(status, { ...(out !== undefined && { "content-type": "application/json" }), ...more });
			res.end(out);
		};
		req.on("error", () => {});
		res.on("error", () => {});
		// A page in a browser of this container sends its origin; no agent does.
		if (!same(req.headers.authorization, want) || req.headers.origin !== undefined) return end(401, null, { connection: "close" });
		if (String(req.url).split("?", 1)[0] !== DISPATCH_PATH) return end(404, null, { connection: "close" });
		if (req.method === "DELETE") { const known = mine(req); if (known) session.over = true; return end(known ? 200 : 404, null, { connection: "close" }); }
		if (req.method !== "POST") return end(405, null, { allow: "POST, DELETE", connection: "close" });
		let chunks = [], size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			// Read to its end and thrown away, so the client hears why; one that goes on far past it is cut off.
			if (size > CALL_MAX_BYTES) chunks = null; else chunks.push(chunk);
			if (size > CALL_MAX_BYTES * 64) req.destroy();
		});
		req.on("end", () => {
			if (chunks === null) return end(413, null, { connection: "close" });
			answer(Buffer.concat(chunks).toString("utf8"), req, res).then(([status, body, more]) => end(status, body, more)).catch((error) => {
				log("dispatch_tools_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				end(500);
			});
		});
	});
	server.requestTimeout = 30_000;
	await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
	server.unref();
	return {
		url: `http://127.0.0.1:${server.address().port}${DISPATCH_PATH}`,
		headers: { Authorization: `Bearer ${token}` },
		/** Settles once the one client has been told the tools, and never fails. The adapter hands its agent nothing before that, for as long as it chooses to wait. */
		connected: client.promise,
		/** Whether a client is there now that was told the tools. One that left and did not come back works without them. */
		held: () => session.id !== null && !session.over && session.listed,
		close: () => new Promise((resolve) => { host.close(); server.close(() => resolve()); server.closeAllConnections(); }),
	};
}
