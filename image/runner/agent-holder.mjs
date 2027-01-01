import { createInterface } from "node:readline";
import { AGENT_BINS, AGENT_UID, holdAgent, writeAll } from "./src/agent-apart.mjs";
/**
 * The agent's own user, as the worker starts it beside a job (issue #1842, `DES-AGENT-APART`): `docker exec -i -u 64321:64321 <container> … agent-holder.mjs <agent>`, with one line of JSON on
 * stdin, `{ port, key, signIn }`. It ends when the runner is done with it, and when the worker that started it is gone: its stdin closes then.
 *
 * With `--tell` (issue #1843) it says on its stdout, a line of JSON each, what the worker has to keep: `{ signIn }` for one the agent renewed, and `{ talk }`. Its stdout is that `exec`'s own pipe, which the job's user can't open.
 */
const [agent, told] = process.argv.slice(2);
const stop = (words) => { console.error(words); process.exit(2); };
if (!Object.hasOwn(AGENT_BINS, agent ?? "") || (told !== undefined && told !== "--tell")) stop("usage: agent-holder.mjs <agent> [--tell]");
/** Whole before the next step: this process ends right after its last word. */
const tell = told === undefined ? null : (what) => writeAll(1, `${JSON.stringify(what)}\n`);
// As the job's own user it would keep nothing from the job's commands, and it says so before it takes a sign-in.
if (process.getuid() !== AGENT_UID) stop("the agent's holder has to run as the agent's own user");
const input = createInterface({ input: process.stdin }), left = new AbortController();
input.once("line", (line) => {
	let given;
	try { given = JSON.parse(line); } catch { stop("that is no JSON"); }
	input.once("close", () => left.abort());
	holdAgent({ given, bin: AGENT_BINS[agent], signal: left.signal, tell }).then(({ proved }) => process.exit(proved ? 0 : 3), () => process.exit(1));
});
