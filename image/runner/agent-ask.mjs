import { AGENT_BINS, AGENT_UID, writeAll } from "./src/agent-apart.mjs";
import { askSignIn, askUse } from "./src/agent-ask.mjs";
/**
 * What the worker starts in a container of its own (issue #1843, `DES-AGENT-JOB`), as the agent's own user: `agent-ask.mjs <agent> use`, with `{ "signIn": "…" }` on stdin, answers one line `{ signedIn, usage, signIn }`.
 * `agent-ask.mjs <agent> sign-in` shows a person on stderr where to sign in, reads their code from stdin, and answers `{ signIn }`. Whoever starts it keeps what it answers off every log.
 */
const [agent, verb, ...more] = process.argv.slice(2);
const stop = (words) => { console.error(words); process.exit(2); };
if (!Object.hasOwn(AGENT_BINS, agent ?? "") || !["use", "sign-in"].includes(verb) || more.length > 0) stop("usage: agent-ask.mjs <agent> <use|sign-in>");
if (process.getuid() !== AGENT_UID) stop("the agent is asked as its own user alone");
const answer = (what) => { writeAll(1, `${JSON.stringify(what)}\n`); process.exit(0); };
if (verb === "sign-in") {
	const left = new AbortController();
	for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, () => left.abort());
	answer({ signIn: await askSignIn({ agent, input: process.stdin, say: (text) => process.stderr.write(text), signal: left.signal }) });
} else {
	let given = "";
	for await (const part of process.stdin) given += part;
	try { given = JSON.parse(given); } catch { stop("that is no JSON"); }
	if (typeof given?.signIn !== "string") stop("there is no sign-in to ask with");
	answer(await askUse({ agent, signIn: given.signIn }));
}
