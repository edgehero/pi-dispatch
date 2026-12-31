/**
 * Issue #1842: the agent's own user beside a job, started from outside (`DES-AGENT-APART`). An agent that is not pi has a sign-in that a repository's code must not read, so it is another user than the job. No process of a job
 * can become one: every right to do that is dropped at its start. The runtime can start one in a container that runs, which is what this does, with its own `exec`. The container's limits hold for it too.
 *
 * WHAT IT IS HANDED. One line on its stdin: where the runner listens, the key that proves the two to each other, and the sign-in. So the sign-in is in no argument, no variable and no file, and the job's side never has it.
 *
 * The runner asks for it with a line of its own, `{ "agent": { port, key } }`, before it has done anything for the repository. A venue without an `exec` for another user has none, and runs no such agent.
 */
import { spawn as nodeSpawn } from "node:child_process";

/** The agent's user and group (`AGENT_UID` in `image/runner/src/agent-apart.mjs`; a test holds the two equal). */
export const AGENT_UID = 64321;
export const AGENT_HOLDER = "/app/image/runner/agent-holder.mjs";
/** What the job image has to declare: its runner starts such an agent as a user of its own. */
export const AGENT_APART_CAPABILITY = "agentApart";

/** What a runner's line asks for, `{ port, key }`, or null for every other line. */
export function holderAsked(said) {
	const at = said?.agent;
	return Number.isSafeInteger(at?.port) && at.port > 0 && at.port < 65536 && typeof at.key === "string" && /^[A-Za-z0-9_-]{43}$/.test(at.key) ? { port: at.port, key: at.key } : null;
}

/**
 * Starts the holder of `agent` in the container `name`. `asked` is `holderAsked`'s. `ended` settles with its exit code, null for one that never started. `stop` ends it: it ends its agent once its stdin is closed.
 */
export function startHolder({ bin, name, agent, asked, signIn, spawnFn = nodeSpawn, env }) {
	const args = ["exec", "-i", "-u", `${AGENT_UID}:${AGENT_UID}`, name, "/opt/pi-dispatch/runner-node", "--disable-sigusr1", AGENT_HOLDER, agent];
	const proc = spawnFn(bin, args, { stdio: ["pipe", "ignore", "ignore"], ...(env === undefined ? {} : { env }) });
	const ended = new Promise((resolve) => { proc.once("error", () => resolve(null)); proc.once("close", (code) => resolve(code)); });
	proc.stdin.on("error", () => {});
	proc.stdin.write(`${JSON.stringify({ ...asked, signIn })}\n`);
	return { ended, stop: () => proc.stdin.end() };
}
