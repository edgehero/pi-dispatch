/**
 * Issue #1842: the agent's own user beside a job, started from outside (`DES-AGENT-APART`). An agent that is not pi has a sign-in that a repository's code must not read, so it is another user than the job. No process of a job
 * can become one: every right to do that is dropped at its start. The runtime can start one in a container that runs, which is what this does, with its own `exec`. The container's limits hold for it too.
 *
 * WHAT IT IS HANDED. One line on its stdin: where the runner listens, the key that proves the two to each other, and the sign-in. So the sign-in is in no argument, no variable and no file, and the job's side never has it.
 *
 * The runner asks for it with a line of its own before it has done anything for the repository: a trial's is `{ "agent": { port, key } }`, a job's is signed and names no key, since both ends work it out from that run's
 * (`holderOfJob`, issue #1843). A venue without an `exec` for another user has none, and runs no such agent.
 *
 * WHAT IT HANDS BACK, for a job: a sign-in the agent renewed, and the talk a later run goes on in. They come on that `exec`'s own stdout, which no process of the job can open, and never through the job's side.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createInterface } from "node:readline";
import { authenticExitLines } from "./run-history.mjs";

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

/** What proves a job's two ends to each other, worked out from the key of that run, which only its runner and this worker hold (`holderKeyOf` in `image/runner/src/agent-apart.mjs`; a test holds the two equal). */
const holderKey = (runKey) => createHmac("sha256", runKey).update("agent-holder").digest("base64url");

/** What a job's signed line asks for, `{ port, key }`, or null for every other line, one for another agent too: anything a job prints may look like it, and nothing but its runner can sign it. */
export function holderOfJob(text, runKey, agent) {
	const body = text.includes('{"event":"agent"') ? authenticExitLines(text, runKey, { event: "agent" }).split("\n")[0] : "";
	if (!body) return null;
	let said;
	try { said = JSON.parse(body); } catch { return null; }
	return said.agent === agent && Number.isSafeInteger(said.port) && said.port > 0 && said.port < 65536 ? { port: said.port, key: holderKey(runKey) } : null;
}

/** How long what a holder said last is waited for once its container is gone. */
export const AGENT_TOLD_MS = 30_000;

/** Every value in a sign-in that could be one of its tokens, for whatever clears a run's text of them. */
export function signInSecrets(signIn) {
	if (typeof signIn !== "string" || signIn === "") return [];
	const found = new Set([signIn]);
	const look = (value) => {
		if (typeof value === "string") { if (value.length >= 16) found.add(value); }
		else if (value !== null && typeof value === "object") Object.values(value).forEach(look);
	};
	try { look(JSON.parse(signIn)); } catch { /* the whole text is one then */ }
	return [...found];
}

/** An agent's memory of its talk is files, and is handed over whole or not at all. The holder keeps the same bound (`TALK_MAX_BYTES`), and what it writes is a third longer. */
const TOLD_MAX = 96 * 1024 * 1024;

/** One line of what a holder tells, `{ signIn }` or `{ talk }`, or null. It comes from the agent's own user, so nothing in it is taken as more than text. */
function toldOf(line) {
	let said;
	try { said = JSON.parse(line); } catch { return null; }
	if (typeof said?.signIn === "string" && said.signIn !== "") return { signIn: said.signIn };
	const { conversation, files } = said?.talk ?? {};
	return typeof conversation === "string" && conversation !== "" && Array.isArray(files) && files.every((file) => typeof file?.at === "string" && typeof file.data === "string")
		? { talk: { conversation, files: files.map(({ at, data }) => ({ at, data })) } } : null;
}

/**
 * Starts the holder of `agent` in the container `name`. `asked` is `holderAsked`'s or `holderOfJob`'s, `talk` an earlier run's to go on in. With `onTold` it hands back what it has to keep. `ended` settles with its exit code once
 * everything it told was heard, null for one that never started. `stop` ends it: it ends its agent once its stdin is closed.
 */
export function startHolder({ bin, name, agent, asked, signIn, talk = null, onTold = null, spawnFn = nodeSpawn, env }) {
	const args = ["exec", "-i", "-u", `${AGENT_UID}:${AGENT_UID}`, name, "/opt/pi-dispatch/runner-node", "--disable-sigusr1", AGENT_HOLDER, agent, ...(onTold === null ? [] : ["--tell"])];
	const proc = spawnFn(bin, args, { stdio: ["pipe", onTold === null ? "ignore" : "pipe", "ignore"], ...(env === undefined ? {} : { env }) });
	const ended = new Promise((resolve) => { proc.once("error", () => resolve(null)); proc.once("close", (code) => resolve(code)); });
	if (onTold !== null) {
		let held = 0;
		// One that never ends its line is not kept in memory for as long as the job runs.
		proc.stdout.on("data", (part) => { const at = part.lastIndexOf(10); held = at < 0 ? held + part.length : part.length - at; if (held > TOLD_MAX) proc.stdout.destroy(); });
		createInterface({ input: proc.stdout }).on("line", (line) => { const told = toldOf(line); if (told !== null) onTold(told); });
	}
	proc.stdin.on("error", () => {});
	proc.stdin.write(`${JSON.stringify({ ...asked, signIn, ...(talk === null ? {} : { talk }) })}\n`);
	return { ended, stop: () => proc.stdin.end() };
}
