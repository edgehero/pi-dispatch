import { basename } from "node:path";
import { AGENT_KEEPS, filesBelow } from "./agent-apart.mjs";
import { DISPATCH_SERVER, hostTools, serveDispatchTools } from "./dispatch-tools.mjs";
/**
 * Issue #1778: Google's own agent, Antigravity (`agy`), in a job's container (`DES-AGENT-TRIAL`). It runs as a program of its own, and this file is all that
 * stands between it and pi-dispatch: it says what stands in its folder, starts it, hands it the task, reads its event lines and ends it.
 *
 * Everything here was measured without a network, and none of it is a promise of its maker. The trial (`agent-trial.mjs`) measures it again for each
 * version. A job runs with it by `agent-job.mjs` (issue #1843).
 *
 * WHO IT IS (issue #1842). A user of its own (`agent-apart.mjs`), with a folder closed to the job's user. Its sign-in, its talk and its memory are there, so what a job runs reads none of them. It gets its address
 * and its key told by nobody either, and can't start the program: only the agent's group may.
 *
 * WHAT IT WORKS WITH (issue #1842). pi-dispatch's own tools and no other. Its own ones would run as the agent's user, beside its sign-in, so they are taken away three times over:
 *   - its agent (`AGENT_NAME`) is told of one tool of its own, `update_steps`, which writes down a list and nothing else. A call of any other is "unknown tool";
 *   - its settings deny every command, file and address by its own rules, which hold in each of its modes;
 *   - it is not started with the flag that approves everything, so what no rule names is refused as well.
 * One that ran all the same ends the run as `forbidden`. A hook is no lock and there is none: one that crashes, is late or says something else lets the tool through (measured, and its maker says so).
 * A helper starts nowhere then, whose use would stand in none of its event lines.
 *
 * WHERE IT STARTS. In an empty folder of its own, never in the repository. From its own folder up to the first one with a `.git` it reads `.agents/`, and what stands there RUNS as it
 * starts: hooks, and the commands of MCP servers. That is a stranger's code, as the agent's user, before the first word of the task. So the empty folder stands where nobody but root
 * and its own user may write in any folder above it (`AGENT_HOMES`, `openAbove`): below `/tmp` a job could leave both there for the next start (measured).
 * From such a folder none of it is read, not when it works on the repository's files later either. So its rules and skills are only those it is given here.
 *
 * WHAT COUNTS AS DONE. It ends with SUCCESS and exit code 0 after a tool was refused, so its own word is not taken: a refused tool is its own ending here.
 *
 * WHO SPEAKS. A message in the event lines that this file did not send ends the run. Its local server takes one from whoever has its key, and only the agent's user can read that.
 */
/** The agent it runs as, by the name of its file, and the tools of its own that one has: a list it writes down, and three it gets whatever we say, over background tasks and the resources of our one server. */
export const AGENT_NAME = "pi-dispatch-job";
export const OWN_TOOLS = Object.freeze(["update_steps", "manage_task", "list_resources", "read_resource"]);
/** Everything its own rules have a word for, denied, and our server allowed. */
export const PERMISSIONS = Object.freeze({ deny: Object.freeze(["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"]), allow: Object.freeze([`mcp(${DISPATCH_SERVER}/*)`]) });
/** How it calls a tool of ours, and the argument of its own that it adds to each. */
const OURS = `mcp_${DISPATCH_SERVER}_`, SUMMARY = "toolSummary";
export const antigravityTool = (name) => `${OURS}${name}`;
/** The mark and the length its event lines cut an argument at. */
export const ANTIGRAVITY_CUT = Object.freeze({ mark: "\u2026", length: 512 });
/**
 * How long each start gets to reach the tool server. It takes under 2 s on a loaded machine, and one start in about a hundred never gets there, whatever the wait
 * (1.6.5, 3 of 270). It was told nothing by then, so it is started again; the last start has the most time.
 */
export const CONNECT_MS = Object.freeze([10_000, 10_000, 30_000]);
/** The most answers in a row that did nothing before it is stopped: empty ones, and calls of a tool there is none of. It ends by itself after 5 that are broken, and never after ones that are empty: 13 a second, for as long as nobody stops it. */
const IDLE_MAX = 10;
/** How it says that there is no such tool. */
const UNKNOWN = /^unknown tool/i;
/** How long it has to end once it was told to. */
export const END_MS = 10_000;
/** What its own model setting takes for pi-dispatch's levels, the nearest it has: 1.6.5 refuses to start on "none" and on "max". */
const EFFORTS = Object.freeze({ off: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "xhigh" });
export const ANTIGRAVITY_LEVELS = Object.freeze(Object.keys(EFFORTS));
/** How it says that it has no sign-in, and that its account gave it no model. */
const SIGNED_OUT = /authentication (required|failed)|not signed in|\bUNAUTHENTICATED\b|invalid authentication credentials/i, NO_ACCOUNT = /plan model not specified|\/logout to sign in with another account|eligibility check failed/i;
/**
 * How it says that it can't start with the model or the level it was given: before it asks its model anything, and with the levels that model has where it has others (1.6.7, seen with a sign-in). It takes no other model by itself.
 * Where its service gave it no models at all, it says the same and lists none: that is no word on this one.
 */
const NO_MODEL = /invalid model selection[^]*(?:available models?:|\(available:|--effort is not supported)/i, NO_MODELS = /invalid model selection/i, NO_LEVELS = /--effort is not supported/i, OTHER_LEVELS = /\(available: ([a-z, ]+)\)/i;
const LEVEL_ORDER = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
/** The level of `has` that is nearest to `level`, pi's own way: the next one up, else the next one down. Null where the model has none. */
export function nearestLevel(level, has) {
	const at = LEVEL_ORDER.indexOf(level), there = LEVEL_ORDER.filter((one) => has.includes(one));
	return there.find((one) => LEVEL_ORDER.indexOf(one) >= at) ?? there.at(-1) ?? null;
}
/** How it says that a tool was refused by one of its own rules. */
/** Its provider's word for a limit that is full, which it passes on. */
const PLAN_FULL = /\bRESOURCE_EXHAUSTED\b|\bQUOTA_EXHAUSTED\b|exhausted your (quota|capacity)/i;
/** What its provider said, in the line it ends with. */
const SAID = /^AGY_ERROR: (\{.*\})$/m;
const REFUSED = /denied by pre-tool hook|permission denied|user denied permission|permission check failed/i;
const DATA = "home/.gemini/antigravity-cli", CONFIG = "home/.gemini/config";
/** The two folders a talk is kept in. */
const TALK_FOLDERS = Object.freeze([`${DATA}/conversations`, `${DATA}/brain`]);
/** Where it keeps a sign-in on a machine without a keyring, which a container is. */
export const SIGN_IN_AT = AGENT_KEEPS.antigravity.signInAt;

/** What its agent is told of where it is, before everything it says itself: its own words name an empty folder as the place to work. */
const agentText = (work) => `---
name: ${AGENT_NAME}
description: Does one job of pi-dispatch.
tools:
  - update_steps
mainAgent: true
---
# Where you work
Your work is in ${work}. The tools of ${DISPATCH_SERVER} start there, and a path without a folder before it is read from there. The working directory and the workspaces that are named further on are your program's own: nothing of the task is there, and nothing you make belongs there.

# What you work with
You have the tools of ${DISPATCH_SERVER} and no others for files and commands. Read a skill's \`SKILL.md\` with them too. Nobody watches while you work: what you want to say to a person is your last answer.
`;

/**
 * What stands in its folder before it starts, as the holder takes it: the rules for every job, its agent, the skills, the one tool server and its settings. Each start gets a new one. Of an earlier run only the talk is taken
 * along (`talk`, that run's own). `dir` is the run's folder and `names` the tools it is offered. Each is said to it at once and whole: it would have to read a file to know them otherwise, and it can't.
 */
export function homeFiles({ dir, work, rules, skills = [], names = [], server, settings = {}, talk = [] }) {
	const files = [{ at: `${CONFIG}/AGENTS.md`, text: rules }, { at: `${CONFIG}/agents/${AGENT_NAME}.md`, text: agentText(work) }];
	const given = skills.map((from) => [basename(from), from]);
	if (new Set(given.map(([name]) => name)).size !== given.length) throw new Error("two skills have one name");
	for (const [name, from] of given) files.push(...filesBelow(from, `skills/${name}`));
	// The skills stand outside the folder that is closed, for the job's own tools run their scripts.
	if (given.length > 0) files.push({ at: `${CONFIG}/skills.json`, text: JSON.stringify({ entries: [{ path: `${dir}/skills` }] }) });
	// No limit on a call: a test suite can take an hour, and the job has its own time limit.
	files.push({ at: `${CONFIG}/mcp_config.json`, text: JSON.stringify({ mcpServers: { [DISPATCH_SERVER]: { serverUrl: server.url, headers: server.headers, timeoutSeconds: -1, tools: Object.fromEntries(names.map((name) => [name, { eager: true, background: "off" }])) } } }) });
	// Paid credits past a plan are off, and so is the server its windows share.
	files.push({ at: AGENT_KEEPS.antigravity.settingsAt, text: JSON.stringify({ ...AGENT_KEEPS.antigravity.settings, permissions: PERMISSIONS, ...settings }) });
	return [...files, ...talk];
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
/** Tokens in pi-dispatch's words, as 1.6.7 tells them: what came from its cache is beside its input and not in it, and what it thought is in its output. The probe `cost` holds each version to that. */
const usageOf = (u) => ({ input: count(u?.input_tokens), output: count(u?.output_tokens), cacheRead: count(u?.cache_read_tokens) });

/**
 * One run. `apart` is its own user (`openApart`) and `work` the folder the job works in. `messages` are what it is told, in order; each `steer` entry `{ after, text }` is one more, that many ms after the first. `factories` are
 * the job's own tools, with those for files and commands among them (`agent-tools.mjs`). `talk` is an earlier run's, to go on in. With `byHolder` true its holder has that talk, and keeps this one, for the worker (`holdAgent`): then the `talk` it resolves with is
 * true or null. `watch` hears what it does as it goes: `onAnswer({ text, usage })`, `onCall`, `onResult` (`hostTools`). `signal` stops it from outside, as `stopped`. `signedIn` false starts it without the sign-in its holder has. `onEvent` hears each event line, with its time and the run.
 *
 * Resolves with how it went: `end`, the talk's id and the `talk` itself (null where it is too large to keep), its last `text`, `turns`, `usage`, its `tools`, how many of its calls reached pi-dispatch (`served`), and how many
 * `starts` it took. `atLeast` true is a run that may have used more than it told: one that did not end well by itself, for it asks its model again at once after each tool, a question's too, and tells nothing of a talk it could not shorten;
 * and one in which a try got no answer at all, which may have cost something, or an answer did not tell what it took. A try that got none while a talk was shortened, where the next one worked, is in no line and can't be seen. `end` is one of:
 *   done          it said it was done, its model answered at least once, and nothing below holds. An answer that its provider cut off without a word is told as a whole one
 *   parked        a question or an approval of pi-dispatch's ended it (`terminal` holds which), and its talk is there to go on in
 *   refused-tool  it went on after its own rules refused it a tool (`refused` names them). One it was never offered is no such: that call does nothing, as with pi
 *   forbidden     a tool of its own that it may not use ran all the same
 *   other-voice   a message this file did not send stood in the talk, also where a question ended it: whoever answers that would come after words nobody said
 *   limit         it was stopped at `maxTurns` or `maxTokens`, or a message was left that it had no turn for
 *   signed-out    it has no sign-in, or its provider says that this one counts no more
 *   no-account    its provider gave it no model to work with. A sign-in that is over looks like that at its start, and so does a service that does not answer
 *   no-model      its account has no such model. A level that the model lacks is no such end: it is started again with the nearest one
 *   no-tools      it never reached the tool server in any start, so it was never given the task
 *   tools-lost    its model was not offered pi-dispatch's tools, or they were gone at its end: it says it is done and did nothing
 *   stopped       `signal` ended it
 *   plan-full     its provider refused it for a limit of the plan that is full
 *   failed        anything else, its own error among them. With `why` there is what its provider said, where it said something
 */
export async function runAntigravity({ connectMs = CONNECT_MS, effort = null, ...options }) {
	let level = effort === null ? null : (EFFORTS[effort] ?? "medium"), changed = false;
	for (let i = 0; i < connectMs.length; i += 1) {
		const run = await startOnce({ ...options, level, connectMs: connectMs[i] });
		// Once: the levels it named are the ones it has.
		if (run.end === "no-model" && run.levels !== null && level !== null && !changed) {
			const next = nearestLevel(level, run.levels);
			(options.log ?? (() => {}))("agent_level_changed", { from: level, to: next });
			[level, changed] = [next, true];
			i -= 1;
			continue;
		}
		// Where its own user is gone there is nothing left to start it.
		if (run.end !== "no-tools" || run.exit.lost === true || i === connectMs.length - 1) return { ...run, starts: i + 1 };
		(options.log ?? (() => {}))("agent_started_again", { start: i + 2 });
	}
}

/** What its provider or the program itself said of an end that was none, in one line, or null. */
function saidBy(error, result) {
	let said = null;
	try { said = JSON.parse(SAID.exec(error)?.[1] ?? "null")?.short_error; } catch { /* Its other words then. */ }
	const text = typeof said === "string" && said !== "" ? said : result?.error;
	return typeof text === "string" && text.trim() !== "" ? text.trim().slice(0, 1000) : null;
}

async function startOnce({
	apart, work, cwd = null, talk = null, conversation = null, rules, skills = [], signedIn = true, factories = [], messages, steer = [], settings = {}, model = null, level = null, env = {},
	maxTurns = null, maxTokens = null, byHolder = false, watch = {}, signal = null, connectMs, onEvent = () => {}, onStart = () => {}, log = () => {}, now = Date.now,
}) {
	const began = now(), tools = [], steps = new Map(), voices = [];
	const parts = new Map(), seen = { conversation, voice: false, text: "", turns: 0, usage: { input: 0, output: 0, cacheRead: 0 }, late: 0, held: true, idle: 0, unknown: 0, told: false, untold: false };
	let child = null, stopped = null, waiting = 0, sent = 0, error = "", closed = false;
	// Read again at each line. The last answer a limit allows may be the final one, so what stops it is the first sign that it goes on.
	const spent = () => (maxTurns !== null && seen.turns >= maxTurns) || (maxTokens !== null && seen.usage.input + seen.usage.output + seen.usage.cacheRead >= maxTokens);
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
	const host = hostTools(factories, { cut: ANTIGRAVITY_CUT, log, ...(watch.onCall && { onCall: watch.onCall }), ...(watch.onResult && { onResult: watch.onResult }), ...(watch.onUpdate && { onUpdate: watch.onUpdate }), onEnd: () => timers.push(setTimeout(() => stop("parked"), 2000)) });
	const server = await serveDispatchTools(host, { log });
	try {
		const args = ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server", "--agent", AGENT_NAME];
		if (model !== null) args.push("--model", model);
		if (level !== null) args.push("--effort", level);
		if (conversation !== null) args.push("--conversation", conversation);
		child = apart.start((dir) => ({
			// What its sign-in is not read without stands there with the rest: it is empty, and holds nothing of it.
			files: [...homeFiles({ dir, work, rules, skills, names: host.names(), server, settings, talk: talk ?? [] }), ...(signedIn ? AGENT_KEEPS.antigravity.signInBeside.map((at) => ({ at, text: "" })) : [])], ...(byHolder && conversation !== null ? { goOn: true } : {}), args, env: { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
			...(cwd === null ? {} : { cwd }), ...(signedIn ? { signInAt: SIGN_IN_AT } : {}),
		}), { onLine: (line) => hear(line), onError: (part) => { error = `${error}${part}`.slice(-4000); } });
		onStart(child);
		// Only once there is something to end.
		const left = () => stop("stopped");
		if (signal?.aborted) left(); else signal?.addEventListener("abort", left, { once: true });
		let ended = null;
		const exited = child.exited.then((exit) => (ended = exit));
		const say = (text) => {
			if (closed || ended !== null) return;
			sent += 1;
			waiting += 1;
			child.say(JSON.stringify({ event: "user", message: { role: "user", content: text } }));
		};
		const tool = (s) => {
			const name = typeof s.tool_name === "string" ? s.tool_name : "unknown", key = s.step_index;
			if (!steps.has(key)) {
				const ours = name.startsWith(OURS), { [SUMMARY]: _said, ...given } = s.tool_info?.parameters ?? {};
				const row = { name: ours ? name.slice(OURS.length) : name, state: "ACTIVE", at: now() - began };
				steps.set(key, { row, over: ours ? host.witness(row.name, given) : null, forbidden: !ours && !OWN_TOOLS.includes(name) });
				tools.push(row);
			}
			const step = steps.get(key);
			if (s.state === "ACTIVE") return;
			step.over?.();
			if (step.over !== null && host.ended() !== null) stop("parked");
			Object.assign(step.row, { state: s.state, ended: now() - began, ...(s.state === "ERROR" ? { error: String(s.tool_info?.error?.message ?? "").slice(0, 300) } : {}) });
			if (step.forbidden && s.state === "DONE") stop("forbidden");
			step.row.refused = s.state === "ERROR" && step.over === null && REFUSED.test(step.row.error);
			// One of ours that its program does not know was never offered to its model: it would say it is done with nothing done.
			if (s.state === "ERROR" && step.over !== null && host.names().includes(step.row.name) && UNKNOWN.test(step.row.error)) stop("tools-lost");
		};
		const step = (s) => {
			const over = s.state === "DONE" || s.state === "ERROR", answered = s.step_type === "agent_response", past = spent();
			// It asks its model beside its answers as well, to shorten a long talk (`checkpoint`), and tells what that took in the same words.
			if (over && s.usage) for (const [key, used] of Object.entries(usageOf(s.usage))) seen.usage[key] += used;
			if (answered && over) seen.turns += 1;
			// Its words come in pieces, each line with the next one.
			if (answered && typeof s.text_delta === "string") parts.set(s.step_index, `${parts.get(s.step_index) ?? ""}${s.text_delta}`);
			if (answered && over) { watch.onAnswer?.({ text: (parts.get(s.step_index) ?? "").trim(), usage: usageOf(s.usage) }); parts.delete(s.step_index); }
			// Nothing but its end follows a final answer. A tool, an error, one answer more after an empty one, or one message more is going on.
			if (past || (!answered && spent())) stop("limit");
			if (answered && over) {
				seen.told = s.usage !== undefined;
				// Nothing else tells of it either.
				if (!seen.told) seen.untold = true;
			}
			if (s.step_type === "error_message" && over) {
				// Its own word for a try that gave nothing. The line before it tells what an empty or a broken answer took, and nothing tells of a try without that line.
				if (!seen.told) seen.untold = true;
				seen.told = false;
				seen.idle += 1;
			}
			if (s.step_type === "tool" || s.step_type === "subagent") {
				seen.told = false;
				if (s.state === "ERROR" && UNKNOWN.test(s.tool_info?.error?.message)) { if (seen.unknown !== seen.turns) seen.idle += 1; seen.unknown = seen.turns; }
				// One of ours that fails was done all the same: a test suite, or a file that is not there.
				else if (over && (s.state === "DONE" || String(s.tool_name).startsWith(OURS))) seen.idle = 0;
				tool(s);
			}
			if (seen.idle >= IDLE_MAX) stop("failed");
			if (s.step_type === "user_input" && over) {
				seen.told = false;
				voices.push(s.step_index);
				if (voices.length > sent) {
					// A fact of its own: a question that ended the run a moment before does not make it one to go on with.
					seen.voice = true;
					host.close();
					stop("other-voice");
				}
			}
		};
		const hear = (line) => {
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
			// Its own sum of everything so far, and the larger of the two counts: what no line told is in it. In a talk it goes on in, the runs before this one are in it too, and it says nothing of this one.
			if (conversation === null) for (const [key, all] of Object.entries(usageOf(seen.result.usage))) seen.usage[key] = Math.max(seen.usage[key], all);
			waiting -= 1;
			if (seen.result.status === "SUCCESS") seen.idle = 0;
			// Asked before it is told to end, for then it says goodbye to the server itself.
			seen.held = server.held();
			if (waiting <= 0 && steer.length === 0) child.end();
			else if (spent()) stop("limit");
		};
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
		const kept = ready !== "ready" || exit.lost ? null : byHolder ? await child.keep(TALK_FOLDERS, seen.conversation) : await child.kept(TALK_FOLDERS);
		if (ready === "ready" && kept === null && seen.conversation) log("agent_talk_not_kept", { reason: exit.lost ? "holder-gone" : "too-large" });
		const terminal = host.ended(), refused = tools.filter((t) => t.refused === true).map((t) => t.name);
		const why = `${error} ${seen.result?.error ?? ""}`, failed = exit.code !== 0 || seen.result?.status !== "SUCCESS" || seen.turns === 0;
		// Nobody is asked a question whose answer could not reach the run that put it.
		const asked = (stopped === null || stopped === "parked") && terminal !== null ? (kept === null ? "failed" : "parked") : stopped;
		const end = seen.voice ? "other-voice" : asked ?? (SIGNED_OUT.test(why) ? "signed-out" : NO_ACCOUNT.test(why) ? "no-account" : seen.turns === 0 && NO_MODELS.test(why) ? (NO_MODEL.test(why) ? "no-model" : "no-account") : ready !== "ready" ? "no-tools" : failed ? (PLAN_FULL.test(why) ? "plan-full" : "failed") : !seen.held ? "tools-lost" : refused.length > 0 ? "refused-tool" : "done");
		const levels = end !== "no-model" ? null : NO_LEVELS.test(why) ? [] : (OTHER_LEVELS.exec(why)?.[1].split(",").map((one) => one.trim()) ?? null);
		return { end, ...(["failed", "plan-full"].includes(end) ? { why: saidBy(error, seen.result) } : {}), levels, conversation: seen.conversation, talk: kept, text: end === "parked" ? "" : seen.text, turns: seen.turns, usage: seen.usage, atLeast: stopped !== null || failed || seen.untold, served: host.calls(), tools, refused: [...new Set(refused)], terminal: end === "parked" ? terminal : null, init: seen.init ?? null, late: seen.late, said: seen.result?.status ?? null, exit, ms: now() - began };
	} finally {
		closed = true;
		for (const timer of timers) clearTimeout(timer);
		child?.kill("SIGKILL");
		void child?.exited.then(() => child.drop());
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
