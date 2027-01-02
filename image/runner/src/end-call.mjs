/**
 * Ending the tool call a job hangs on, and not the job (issue #1850, `DES-JOB-ACTIVITY-WATCH`, "The call before the run").
 *
 * Until this, the idle limit had one answer: the whole run. One job lost 46 minutes and 91 steps to one `cat` on a pipe that
 * nobody wrote to, and the person who started it again got the same pipe. The agent could have gone another way, had it been told.
 *
 * pi 1.12.0 hands every tool one AbortSignal, the run's own, and has no way to end one call. So each tool is given to pi with an
 * `execute` of ours around its own, which passes on a signal that is ours OR the run's. pi's bash then kills its own process
 * tree, as it does when a run is aborted. The wrap stands on the agent's `state.tools` property and not on a list: pi
 * writes that list anew when tools change (agent-session.js), and reads it for each request (agent.js). Both are pinned by
 * image/runner/test/pinned-api.test.mjs.
 *
 * A TOOL THAT IGNORES ITS SIGNAL (an extension's, a server that never answers) is let go after `LET_GO_MS`: the call fails with the
 * same words and the run goes on. What the tool still does then, nobody waits for.
 *
 * AND THEN THE RUNNER COULD NOT LEAVE. pi's `read` opens a named pipe in one of node's own threads, and node waits for its threads as it
 * exits: measured, `process.exit(0)` stays for ever, so a job that was done would have been stopped as `idle` by the worker. And
 * pi's `read` answers at once that it was aborted, so nothing here can see the thread it left. So where a call was ended, the runner's
 * last act is to put a shell in its own place that exits with the same code (`leave`): the kernel ends the other threads with that.
 * The exit line is written by then, and the supervisor sees the code it always saw. Two things come after `exit` in node and would be lost:
 * the words of an error nobody caught, which `crashed` writes before it, and an `exit` listener added later than ours, of which we have none.
 *
 * REJECTED: killing the programs /proc shows. A tool that runs inside this process has none, and a pid can be another program's by
 * the time the signal arrives. Ending the turn with `session.abort()` and prompting again: the run's end is what every limit,
 * the recovery and the exit line read, and the other calls of that turn would be lost with it.
 */

import { writeSync } from "node:fs";

/** How long a tool has to end by its signal before the call goes on without it. */
export const LET_GO_MS = 10_000;

const spell = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : ms < 120_000 ? "1 minute" : `${Math.round(ms / 60_000)} minutes`);

/** What a program waited for, where that tells the agent how to go around it (hung.mjs HUNG_WAITS). */
const WAITED = Object.freeze({ fifo: "a named pipe with nothing at its other end", terminal: "someone to type", lock: "a file lock", network: "the network", program: "data from another program", pipe: "another program's output", timer: "a timer" });

/** What the agent reads as the call's result, after what the tool had printed. `hung` is the reading of hung.mjs, or null. */
export function endedText({ idleMs, hung = null }) {
	const programs = (hung?.programs ?? []).filter(([, waits]) => Object.hasOwn(WAITED, waits)).map(([name, waits]) => `${name === "other" ? "another program" : name} waited for ${WAITED[waits]}`);
	return [
		`This call gave no output and used almost no CPU or network for ${spell(idleMs)}, so pi-dispatch stopped it.`,
		...(programs.length > 0 ? [`At that moment ${programs.join(", and ")}.`] : []),
		"It may have done part of its work: check before you repeat it, and try another way. If a call hangs like this again, the whole run ends.",
	].join(" ");
}

/**
 * `createCallEnder()` -> `{ attach(agent), end(text), running(), ended(), crashed(error), leave(code) }`. `end` ends every call that runs now and answers how many those were:
 * 0 where none has begun (a hook before the tool can hang too), which the caller reads as "nothing to end".
 */
export function createCallEnder({ timers = { setTimeout, clearTimeout }, letGoMs = LET_GO_MS } = {}) {
	const running = new Set();
	let ended = 0;
	const wrapped = new WeakMap();

	const wrap = (tool) => {
		if (tool === null || typeof tool !== "object" || typeof tool.execute !== "function") return tool;
		if (wrapped.has(tool)) return wrapped.get(tool);
		const own = {
			value: (id, args, signal, ...rest) => runCall(tool, id, args, signal, rest),
			writable: true, enumerable: true, configurable: true,
		};
		const ours = Object.create(Object.getPrototypeOf(tool), { ...Object.getOwnPropertyDescriptors(tool), execute: own });
		wrapped.set(tool, ours);
		wrapped.set(ours, ours);
		return ours;
	};

	async function runCall(tool, id, args, signal, rest) {
		const stop = new AbortController();
		let text = null, letGo = null, release;
		const given = new Promise((resolve) => { release = resolve; });
		const call = {
			end(why) {
				if (text !== null) return;
				text = why;
				letGo = timers.setTimeout(() => release(), letGoMs);
				stop.abort();
			},
		};
		running.add(call);
		try {
			const work = Promise.resolve(tool.execute(id, args, signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, ...rest));
			// A tool that is let go may still fail later, with nobody there to hear it.
			work.catch(() => {});
			const result = await Promise.race([work, given]);
			if (text === null) return result;
			const content = Array.isArray(result?.content) ? result.content : [];
			return { ...result, content: [...content, { type: "text", text }], details: result?.details, isError: true };
		} catch (error) {
			if (text === null) throw error;
			const said = error instanceof Error ? error.message : String(error);
			throw new Error(said === "" ? text : `${said}\n\n${text}`);
		} finally {
			if (letGo !== null) timers.clearTimeout(letGo);
			running.delete(call);
		}
	}

	return {
		/** Once per agent, before its first prompt: the tools it has and every one it is given later. */
		attach(agent) {
			const { get, set } = Object.getOwnPropertyDescriptor(agent.state, "tools");
			Object.defineProperty(agent.state, "tools", {
				get: () => get.call(agent.state),
				set: (tools) => set.call(agent.state, tools.map(wrap)),
				enumerable: true, configurable: true,
			});
			agent.state.tools = agent.state.tools;
		},
		end(text) {
			const calls = [...running];
			for (const call of calls) call.end(text);
			ended += calls.length;
			return calls.length;
		},
		running: () => running.size,
		/** How many calls were ended. With one, something may hold this process as it leaves. */
		ended: () => ended,
		/** For the process's `uncaughtExceptionMonitor` event: after an ended call, the words node would print after `exit`, which `leave` does not let it reach. A late throw of the ended tool is the likely one. */
		crashed(error, { write = (text) => writeSync(2, text) } = {}) {
			if (ended === 0) return;
			try {
				write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
			} catch {
				// Nobody reads it: the exit code still says that it failed.
			}
		},
		/** For the process's `exit` event: after an ended call, leave in a way that no thread can hold up. */
		leave(code, { execve = process.execve } = {}) {
			if (ended > 0 && typeof execve === "function") execve.call(process, "/bin/sh", ["sh", "-c", `exit ${Number.isSafeInteger(code) ? code & 255 : 1}`], {});
		},
	};
}
