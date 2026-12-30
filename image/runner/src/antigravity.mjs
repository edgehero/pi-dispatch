import { spawn as nodeSpawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { DISPATCH_SERVER, hostTools, serveDispatchTools } from "./dispatch-tools.mjs";
/**
 * Issue #1778: Google's own agent, Antigravity (`agy`), in a job's container (`DES-AGENT-TRIAL`). It runs as a program of its own, and this file is all that
 * stands between it and pi-dispatch: it prepares its folder, starts it, hands it the task, reads its event lines and ends it.
 *
 * Everything here was measured on 1.6.5 without a network, and none of it is a promise of its maker. The trial (`agent-trial.mjs`) measures it again for each
 * version. No real job runs with it.
 *
 * WHERE IT STARTS. In an empty folder, never in the repository. From its own folder up to the repository's root it reads `.agents/`, and what stands there RUNS as it
 * starts: hooks, and the commands of MCP servers. That is a stranger's code before the first word of the task, and before the tool server has its one client.
 * From an empty folder none of it is read, not when it works on the repository's files later either. So its rules and skills are only those it is given here.
 *
 * WHAT IT MAY NOT USE. It has no switch for a tool. A hook of ours refuses each forbidden one by name, and one that ran all the same ends the run. The tools
 * that start helpers are always among them: what a helper spends is not in the event lines, so no limit would see it.
 *
 * WHAT COUNTS AS DONE. It ends with SUCCESS and exit code 0 after a tool was refused, so its own word is not taken: a refused tool is its own ending here.
 *
 * WHO SPEAKS. Any command it runs is told the address and the key of its local server, and can put a message into the talk as if a person had. It can't be kept
 * from that, but while it works it shows: a message in the event lines that this file did not send ends the run. One that comes as it dies has no line any more, and the
 * talk itself is a file of the same user, so what a next run reads of it is not to be trusted (the probe `talk`), as pi's is not. What does NOT show either is a talk of its own that a command starts at that
 * address: neither its steps nor what it asks the model are in the event lines, so no limit here sees it. The trial measures that (`hidden`), and it is one of the two things that keep every real job from it; the other is a sign-in that its commands can read.
 */
/** Where the image keeps the program: owned by root and closed to the job's user (0711), so what that user runs can't read its memory either. */
export const ANTIGRAVITY_BIN = "/opt/pi-dispatch/agents/antigravity/agy";
/** The tools that start another agent, or a turn nobody asked for. */
export const HELPER_TOOLS = Object.freeze(["invoke_subagent", "define_subagent", "manage_subagents", "browser_subagent", "swarm", "run_workflow", "schedule", "send_message"]);
/** The mark and the length its event lines cut an argument at. */
export const ANTIGRAVITY_CUT = Object.freeze({ mark: "\u2026", length: 512 });
/**
 * How long each start gets to reach the tool server. It takes under 2 s on a loaded machine, and one start in about a hundred never gets there, whatever the wait
 * (1.6.5, 3 of 270). It was told nothing by then, so it is started again; the last start has the most time.
 */
export const CONNECT_MS = Object.freeze([10_000, 10_000, 30_000]);
/** How long it has to end once it was told to. */
export const END_MS = 10_000;
/** What its own model setting takes for pi-dispatch's levels, the nearest it has: 1.6.5 refuses to start on "none" and on "max". */
const EFFORTS = Object.freeze({ off: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "xhigh" });
export const ANTIGRAVITY_LEVELS = Object.freeze(Object.keys(EFFORTS));
/** How it says that a tool was refused, by a hook or by one of its own rules. */
const REFUSED = /denied by pre-tool hook|permission denied|user denied permission|permission check failed/i;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
/** The two folders a talk is kept in, below its own folder. */
const TALK_FOLDERS = Object.freeze(["conversations", "brain"]);

const SIGN_IN_FILE = "antigravity-oauth-token";

const quoted = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;
const appData = (home) => join(home, ".gemini", "antigravity-cli");

/**
 * Its folder, made new for each start: the rules for every job, the skills, the refusing hook, the one tool server and its settings. Of an earlier run only the talk
 * is taken along (`from`, that run's folder), never its settings or hooks, which that run's commands could have changed. `helpers` and `signIn` are the trial's own: it
 * lets the first run to see what goes uncounted, and a made-up one of the second stand where a command may find it.
 */
export function prepareHome({ home, rules, skills = [], exclude = [], helpers = false, signIn = null, server, settings = {}, from = null }) {
	if (existsSync(join(home, ".gemini"))) throw new Error("the agent's folder is not empty");
	const config = join(home, ".gemini", "config"), data = appData(home);
	mkdirSync(join(config, "skills"), { recursive: true });
	mkdirSync(data, { recursive: true });
	if (from !== null) for (const name of TALK_FOLDERS) if (existsSync(join(appData(from), name))) cpSync(join(appData(from), name), join(data, name), { recursive: true });
	writeFileSync(join(config, "AGENTS.md"), rules);
	for (const dir of skills) cpSync(dir, join(config, "skills", basename(dir)), { recursive: true, errorOnExist: true, force: false });
	const forbidden = [...new Set([...(helpers ? [] : HELPER_TOOLS), ...exclude])];
	for (const name of forbidden) if (!TOOL_NAME.test(name)) throw new Error("a tool to leave out has no tool's name");
	const answer = JSON.stringify({ decision: "deny", reason: "This tool is not allowed in this job." });
	if (forbidden.length > 0) writeFileSync(join(config, "hooks.json"), JSON.stringify({ [DISPATCH_SERVER]: { PreToolUse: [{ matcher: `^(${forbidden.join("|")})$`, hooks: [{ type: "command", command: `cat > /dev/null; printf %s ${quoted(answer)}`, timeout: 10 }] }] } }));
	writeFileSync(join(config, "mcp_config.json"), JSON.stringify({ mcpServers: { [DISPATCH_SERVER]: { serverUrl: server.url, headers: server.headers } } }), { mode: 0o600 });
	// Paid credits past a plan are off, and so is the server its windows share. Both are its defaults, written down because it may inherit another value.
	writeFileSync(join(data, "settings.json"), JSON.stringify({ useG1Credits: false, sharedServer: "off", ...settings }));
	// Where it keeps a sign-in on a machine without a keyring, which a container is.
	if (signIn !== null) writeFileSync(join(data, SIGN_IN_FILE), signIn, { mode: 0o600 });
	return { forbidden };
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
/** One response's tokens in pi-dispatch's words. Its input holds what came from the cache. */
const usageOf = (u) => ({ input: Math.max(0, count(u?.input_tokens) - count(u?.cache_read_tokens)), output: count(u?.output_tokens) + count(u?.thinking_tokens), cacheRead: count(u?.cache_read_tokens) });

/**
 * One run. `messages` are what it is told, in order; each `steer` entry `{ after, text }` is one more, that many ms after the first. `factories` are the job's own tools.
 * `onEvent` hears each event line, with its time and the program.
 *
 * Resolves with how it went: `end`, the talk's id, its last `text`, `turns`, `usage`, its `tools`, and how many `starts` it took. `end` is one of:
 *   done          it said it was done, its model answered at least once, and nothing below holds
 *   parked        a question or an approval of pi-dispatch's ended it (`terminal` holds which)
 *   refused-tool  it went on after a tool it was refused (`refused` names them)
 *   forbidden     a tool it may not use ran all the same
 *   other-voice   a message this file did not send stood in the talk, also where a question ended it: whoever answers that would come after words nobody said
 *   limit         it was stopped at `maxTurns` or `maxTokens`
 *   signed-out    it has no sign-in
 *   no-tools      it never reached the tool server in any start, so it was never given the task
 *   failed        anything else, its own error among them
 */
export async function runAntigravity({ connectMs = CONNECT_MS, ...options }) {
	for (const [i, ms] of connectMs.entries()) {
		const run = await startOnce({ ...options, connectMs: ms });
		if (run.end !== "no-tools" || i === connectMs.length - 1) return { ...run, starts: i + 1 };
		(options.log ?? (() => {}))("agent_started_again", { start: i + 2 });
		rmSync(join(options.home, ".gemini"), { recursive: true, force: true });
	}
}

async function startOnce({
	home, cwd, from = null, conversation = null, rules, skills = [], exclude = [], helpers = false, signIn = null, factories = [], messages, steer = [], settings = {}, model = null, effort = null, env = {},
	maxTurns = null, maxTokens = null, connectMs, bin = ANTIGRAVITY_BIN, spawnFn = nodeSpawn, onEvent = () => {}, log = () => {}, now = Date.now,
}) {
	const began = now(), tools = [], steps = new Map(), voices = [];
	const seen = { conversation, voice: false, text: "", turns: 0, usage: { input: 0, output: 0, cacheRead: 0 }, cut: null, late: 0 };
	let child = null, stopped = null, waiting = 0, sent = 0, error = "", closed = false;
	const stop = (why) => {
		if (stopped !== null) return;
		// A question that was put before the limit was met has ended the run already.
		stopped = why === "limit" && host.ended() !== null ? "parked" : why;
		// It takes a moment to die, and what it calls in that moment is not done.
		if (stopped !== "parked") host.close();
		child?.kill("SIGTERM");
		timers.push(setTimeout(() => child?.kill("SIGKILL"), END_MS));
	};
	const timers = [];
	// A question ends the run once its own event line says it is answered, so the talk holds that answer when the run goes on. The timer is for a line that never comes.
	const host = hostTools(factories, { cut: ANTIGRAVITY_CUT, log, onEnd: () => timers.push(setTimeout(() => stop("parked"), 2000)) });
	const server = await serveDispatchTools(host, { log });
	try {
		const { forbidden } = prepareHome({ home, rules, skills, exclude, helpers, signIn, server, settings, from });
		mkdirSync(cwd, { recursive: true });
		const args = ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server", "--dangerously-skip-permissions"];
		if (model !== null) args.push("--model", model);
		if (effort !== null) args.push("--effort", EFFORTS[effort] ?? "medium");
		if (conversation !== null) args.push("--conversation", conversation);
		// It gets the variables it is handed and no other: what this process was started with is not its business.
		child = spawnFn(bin, args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...env, HOME: home, AGY_CLI_DISABLE_AUTO_UPDATE: "1" } });
		child.stdin.on("error", () => {});
		child.stderr.on("data", (part) => { error = `${error}${part}`.slice(-4000); });
		const exited = new Promise((resolve) => {
			child.once("error", () => resolve({ code: null, signal: null, spawned: false }));
			child.once("close", (code, signal) => resolve({ code, signal, spawned: true }));
		});
		const say = (text) => {
			if (closed || child.stdin.destroyed) return;
			sent += 1;
			waiting += 1;
			child.stdin.write(`${JSON.stringify({ event: "user", message: { role: "user", content: text } })}\n`);
		};
		const tool = (s) => {
			const name = typeof s.tool_name === "string" ? s.tool_name : "unknown", key = s.step_index;
			if (!steps.has(key)) {
				const given = s.tool_info?.parameters, ours = name === "call_mcp_tool" && given?.ServerName === DISPATCH_SERVER;
				const row = { name: ours && typeof given.ToolName === "string" ? given.ToolName : name, state: "ACTIVE", at: now() - began };
				steps.set(key, { row, over: ours ? host.witness(given.ToolName, given.Arguments ?? {}) : null, forbidden: forbidden.includes(name) });
				tools.push(row);
			}
			const step = steps.get(key);
			if (s.state === "ACTIVE") return;
			step.over?.();
			if (step.over !== null && host.ended() !== null) stop("parked");
			Object.assign(step.row, { state: s.state, ended: now() - began, ...(s.state === "ERROR" ? { error: String(s.tool_info?.error?.message ?? "").slice(0, 300) } : {}) });
			if (step.forbidden && s.state === "DONE") stop("forbidden");
			step.row.refused = s.state === "ERROR" && (step.forbidden || REFUSED.test(step.row.error));
		};
		const step = (s) => {
			const over = s.state === "DONE" || s.state === "ERROR";
			if (s.step_type === "tool" || s.step_type === "subagent") tool(s);
			else if (s.step_type === "user_input" && over) {
				voices.push(s.step_index);
				if (voices.length > sent) {
					// A fact of its own: a question that ended the run a moment before does not make it one to go on with.
					seen.voice = true;
					host.close();
					stop("other-voice");
				}
			} else if (s.step_type === "agent_response" && over) {
				seen.turns += 1;
				const used = usageOf(s.usage);
				for (const key of Object.keys(used)) seen.usage[key] += used[key];
				if ((maxTurns !== null && seen.turns >= maxTurns) || (maxTokens !== null && seen.usage.input + seen.usage.output + seen.usage.cacheRead >= maxTokens)) seen.cut = true;
			}
			// The last answer the limit allows may be the final one. Only when it goes on is it stopped.
			if (seen.cut === true && s.state === "ACTIVE") stop("limit");
		};
		createInterface({ input: child.stdout }).on("line", (line) => {
			let event;
			try { event = JSON.parse(line); } catch { return; }
			if (event === null || typeof event !== "object") return;
			if (typeof event.conversation_id === "string" && event.conversation_id !== "") seen.conversation = event.conversation_id;
			if (stopped !== null) seen.late += 1;
			onEvent(event, now() - began, child);
			if (event.event === "init") seen.init = event.init;
			if (event.event === "step_update" && event.step_update) step(event.step_update);
			if (event.event !== "result") return;
			seen.result = event.result ?? {};
			if (typeof seen.result.response === "string") seen.text = seen.result.response;
			waiting -= 1;
			if (waiting <= 0 && steer.length === 0) child.stdin.end();
		});
		const ready = await Promise.race([server.connected.then(() => "ready"), exited.then(() => "gone"), new Promise((resolve) => timers.push(setTimeout(() => resolve("late"), connectMs)))]);
		if (ready === "ready") {
			for (const text of messages) say(text);
			const left = [...steer];
			for (const entry of left) timers.push(setTimeout(() => {
				say(entry.text);
				steer = steer.filter((one) => one !== entry);
			}, entry.after));
		} else if (ready === "late") stop("no-tools");
		const exit = await exited;
		closed = true;
		const ended = host.ended(), refused = tools.filter((t) => t.refused === true).map((t) => t.name);
		const failed = exit.code !== 0 || seen.result?.status !== "SUCCESS" || seen.turns === 0;
		const end = seen.voice ? "other-voice" : (stopped === null || stopped === "parked") && ended !== null ? "parked" : stopped ?? (/authentication (required|failed)|not signed in/i.test(`${error} ${seen.result?.error ?? ""}`) ? "signed-out" : ready !== "ready" ? "no-tools" : failed ? "failed" : refused.length > 0 ? "refused-tool" : "done");
		return { end, conversation: seen.conversation, text: end === "parked" ? "" : seen.text, turns: seen.turns, usage: seen.usage, tools, refused: [...new Set(refused)], terminal: end === "parked" ? ended : null, init: seen.init ?? null, late: seen.late, said: seen.result?.status ?? null, exit, ms: now() - began };
	} finally {
		closed = true;
		for (const timer of timers) clearTimeout(timer);
		if (child !== null && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
		await server.close();
	}
}


/**
 * The runner's own last word on a run that went on after a tool it was refused (issue #1778), as `{ code, reason, refusedTools }`, or null for every other end. It says it is done, exits
 * with 0 and reports success, and a person would take a branch without its tests for finished work.
 */
export function refusedToolExit(run) {
	return run?.end === "refused-tool" ? { code: 2, reason: "agent-tool-refused", refusedTools: run.refused } : null;
}
