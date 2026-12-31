import { TRIAL_AGENTS, askPause, tryAgent } from "./src/agent-trial.mjs";
/**
 * The trial of another agent, as the worker starts it in a derived job image (issue #1320, `DES-AGENT-TRIAL`): `node agent-trial.mjs <agent> <version>`, with the skills to
 * offer on stdin as JSON, `[{ name, files: { path: text } }]`. It writes lines of JSON on stdout: `{ "agent": { port, key } }` asks for the agent's own user
 * beside it (`agent-holder.mjs`), `{ "pause": true }` to be paused for a moment, and the last one,
 * `{ "trial": { ... } }`, is what it saw. With PI_TRIAL_DEBUG set, stderr says how each probe went.
 */
const [agent, version] = process.argv.slice(2);
if (!Object.hasOwn(TRIAL_AGENTS, agent ?? "") || typeof version !== "string") {
	console.error("usage: agent-trial.mjs <agent> <version>");
	process.exit(2);
}
let given = "";
for await (const part of process.stdin) given += part;
const line = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
// env-internal PI_TRIAL_DEBUG: set by hand in this container to see how each probe went; the worker never sets it.
const log = process.env.PI_TRIAL_DEBUG ? (name, what, ms) => console.error(name, ms ?? "", what instanceof Error ? what.stack : JSON.stringify(what)) : () => {};
const trial = await tryAgent({ agent, version, skills: given.trim() === "" ? [] : JSON.parse(given), pause: () => askPause(() => line({ pause: true })), apart: (agent) => line({ agent }), log });
line({ trial });
process.exit(0);
