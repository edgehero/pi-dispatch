import { openApart, holderKeyOf } from "./agent-apart.mjs";
import { agentTools } from "./agent-tools.mjs";
import { ANTIGRAVITY_LEVELS, refusedToolExit, runAntigravity } from "./antigravity.mjs";
import { approvalTerminal } from "./request-approval.mjs";
import { parkedTerminal } from "./await-input.mjs";
import { AWAITING_APPROVAL, AWAITING_INPUT, EXIT_COMPLETED, EXIT_INFRA, EXIT_POLICY } from "./outcome.mjs";
/**
 * Issue #1843: one job of an agent that is not pi (`DES-AGENT-JOB`). The job is pi's in all that stands around it: the same container, prompt, rules, skills, tools, limits and signed exit line. This file is what lies between: it
 * hands the task over, writes what the agent does into the session file that pi would have written, and says how it ended.
 *
 * WHY IT WRITES pi's SESSION FILE. The worker, the task's page and the comment on an issue read a run from there. So they show such a run without knowing of another agent. The agent does not go on from that file: its own talk is
 * kept by the worker, out of the job's reach (`agent-apart.mjs`).
 *
 * WHAT IS LEFT TO THE ADAPTER'S WORD, and looked at again here: a run that says it is done and used not one tool of pi-dispatch did no work anybody can see, so it is not taken for done. Its provider may have left the tools out.
 */

/** The agents this image can run a job with, each by its adapter. */
export const JOB_ADAPTERS = Object.freeze({ antigravity: Object.freeze({ run: runAntigravity, levels: ANTIGRAVITY_LEVELS }) });

/** What of the container's environment the agent gets: how to reach the network, and nothing of the job's: no token of its forge, no key, no secret. */
const PASSED = Object.freeze(["PATH", "LANG", "LC_ALL", "TZ", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR"]);
export const agentEnv = (env) => ({ NO_BROWSER: "1", NO_COLOR: "1", ...Object.fromEntries(PASSED.filter((name) => typeof env[name] === "string" && env[name] !== "").map((name) => [name, env[name]])) });

/** The rules of a job as one text: what stands in pi's system prompt for each job, and the files of the repository that pi reads as rules. */
export function rulesOf(loader) {
	const own = loader.getSystemPrompt?.() ?? null, files = loader.getAgentsFiles?.().agentsFiles ?? [];
	return [...(own === null || own === "" ? [] : [own]), ...(loader.getAppendSystemPrompt?.() ?? []), ...files.map(({ path, content }) => `# From ${path}\n\n${content}`)].join("\n\n");
}

/**
 * What it is told first. The rules stand in the task as well: which of its files an account may load is its provider's to say, and a run that was not given the rules looks like any other. A talk that goes on had them.
 */
export const firstMessage = ({ prompt, rules, goesOn }) => (goesOn || rules === "" ? prompt : `These rules hold for all you do here. They come before the task.\n\n<rules>\n${rules}\n</rules>\n\nThe task:\n\n${prompt}`);

/** What a person decided on an approval, as pi reads it in the result of its own call. This agent's talk holds that call with no decision in it, so it is told. */
export const decisionWords = (decision) => (decision ? `A person decided on what you asked approval for. This is the decision, as your tool \`request_approval\` would answer it now:\n\n${JSON.stringify(decision)}` : null);

const NOTHING = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
/** Tokens as pi writes them. A plan pays, in a share of its limits and not in dollars, so no price stands beside them. */
const usageOf = ({ input = 0, output = 0, cacheRead = 0 } = {}) => ({ input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead, cost: { ...NOTHING } });

/** The run as pi's session file has it: each answer, each call and each result, in the order they came. */
export function mirrorOf({ sessionManager, provider, model, agent, now = Date.now }) {
	// An answer is written with the first call it makes, or by itself where it makes none.
	let answer = null;
	const write = (content, usage, stopReason) => sessionManager.appendMessage({ role: "assistant", content, api: agent, provider, model, usage: usageOf(usage), stopReason, timestamp: now() });
	const words = (text) => (text === "" ? [] : [{ type: "text", text }]);
	const flush = (stopReason) => { if (answer !== null && (answer.text !== "" || stopReason === "stop")) write(words(answer.text), answer.usage, stopReason); answer = null; };
	return {
		told: (text) => sessionManager.appendMessage({ role: "user", content: [{ type: "text", text }], timestamp: now() }),
		onAnswer(next) { flush("toolUse"); answer = next; },
		onCall({ toolCallId, toolName, arguments: args }) { write([...words(answer?.text ?? ""), { type: "toolCall", id: toolCallId, name: toolName, arguments: args }], answer?.usage, "toolUse"); answer = null; },
		onResult: (_call, message) => sessionManager.appendMessage(message),
		/** The last answer of a run that ended by itself is its result; what was said before a stop is no such thing. */
		over: (done) => flush(done ? "stop" : "aborted"),
	};
}

/**
 * How such a run ended, as `{ code, reason }`: 0 for one that is over or asks a person something, 2 for one that would end the same way again, 1 for one worth another try. `limits` are the job's own.
 */
export function agentOutcome(run, { limits, parts, activityStop = null }) {
	const policy = (reason, more = {}) => ({ code: EXIT_POLICY, reason, ...more });
	if (activityStop !== null && run.end === "stopped") return policy(activityStop);
	switch (run.end) {
		case "parked":
			if (approvalTerminal(run.terminal, parts.requestApproval?.state) !== null) return { code: EXIT_COMPLETED, reason: AWAITING_APPROVAL };
			return parts.awaitInput?.state.called === true && parkedTerminal(run.terminal) ? { code: EXIT_COMPLETED, reason: AWAITING_INPUT } : { code: EXIT_COMPLETED, reason: "stop" };
		case "done": return run.served > 0 ? { code: EXIT_COMPLETED, reason: "stop" } : policy("agent-did-nothing");
		case "limit": return limits.maxTurns !== null && run.turns >= limits.maxTurns ? policy("turn_budget", { turns: run.turns }) : policy("token_budget");
		case "refused-tool": return refusedToolExit(run);
		case "forbidden":
		case "other-voice": return policy("agent-stopped");
		case "tools-lost": return policy("agent-tools-lost");
		// The machine was asked for its sign-in just before this start. So it is asked again, and refuses the next try by that name where it is over: Google may only have been away.
		case "signed-out": return { code: EXIT_INFRA, reason: "agent-signed-out" };
		case "no-model": return policy("agent-model-unknown");
		case "no-account":
		case "no-tools": return { code: EXIT_INFRA, reason: "agent-not-started" };
		// Said as pi's own provider errors are, so the worker reads the limit and a person the words.
		case "plan-full": return { code: EXIT_INFRA, reason: "error", message: run.why ?? "a limit of its plan is full", providerFailure: { kind: "quota-exhausted" } };
		default: return { code: EXIT_INFRA, ...(run.why ? { reason: "error", message: run.why } : { reason: "agent-failed" }) };
	}
}

/**
 * Opens the agent's own user for this job, by a line only this run could sign. Before anything of the repository is loaded, so nothing of it is there to ask first. Throws with `code` where nobody came.
 */
export const openJobAgent = ({ agent, runKey, ask, waitMs }) => openApart({ key: holderKeyOf(runKey), ask: ({ port }) => ask({ agent, port }), ...(waitMs === undefined ? {} : { waitMs }) });

/**
 * The run. `apart` is `openJobAgent`'s, `parts` the job's own tools by name, each `{ factories, state }` or null, `limits` `{ maxTurns, maxTokens }`, null for none. `usage` is told what it used so far. Resolves with the
 * adapter's `run` and its `outcome`.
 */
export async function runAgentJob({ agent, apart, work, prompt, rules, skills, parts, exclude, sessionManager, provider, model, level = null, limits, env, activity = null, signal, activityStop = () => null, usage = () => {}, log, adapter = JOB_ADAPTERS[agent] }) {
	const goesOn = apart.conversation !== null, mirror = mirrorOf({ sessionManager, provider, model, agent }), step = () => activity?.observe({ type: "agent_line" });
	const factories = [...agentTools({ cwd: work, exclude }), ...Object.values(parts).flatMap((part) => part?.factories ?? [])];
	const told = { input: 0, output: 0, cacheRead: 0, turns: 0, tools: 0 };
	// The prompt as pi's file has it. That the rules stood before it is how this agent is told them, and nothing a person wrote.
	mirror.told(prompt);
	const run = await adapter.run({
		apart, work, rules, skills, factories, byHolder: true, conversation: apart.conversation, messages: [firstMessage({ prompt, rules, goesOn })], model, effort: level, env: agentEnv(env), signal, log, ...limits,
		onEvent: step,
		watch: {
			onAnswer(answer) { mirror.onAnswer(answer); told.turns += 1; for (const key of ["input", "output", "cacheRead"]) told[key] += answer.usage[key]; usage({ ...told }); },
			onCall(call) { told.tools += 1; mirror.onCall(call); },
			onUpdate: () => activity?.observe({ type: "tool_execution_update" }),
			onResult(call, message) { step(); mirror.onResult(call, message); },
		},
	});
	mirror.over(run.end === "done");
	log("agent_run", { agent, end: run.end, turns: run.turns, served: run.served, atLeast: run.atLeast, starts: run.starts, ...(run.refused.length > 0 ? { refused: run.refused } : {}) });
	return { run, outcome: agentOutcome(run, { limits, parts, activityStop: activityStop() }) };
}
