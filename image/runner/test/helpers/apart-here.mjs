import { holdAgent, openApart } from "../../src/agent-apart.mjs";
/**
 * Both halves of the agent's own user in this one process (issue #1842): the same line and the same folder, and no second user. That there really is one is what the image's own check and the trial show, for only
 * a container has it. `done` ends it and settles with what the holder said.
 */
export async function apartHere({ bin, base, signIn, spawnFn, talk, tell, everyMs }) {
	let held;
	const apart = await openApart({ ask: (given) => { held = holdAgent({ given: { ...given, signIn, ...(talk && { talk }) }, bin, base, open: () => null, ...(spawnFn && { spawnFn }), ...(tell && { tell }), ...(everyMs && { everyMs }) }); } });
	return { apart, done: () => { apart.close(); return held; } };
}
