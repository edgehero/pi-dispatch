import { createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition } from "@earendil-works/pi-coding-agent";
import { registerExact } from "./exact-arguments.mjs";
/**
 * Issue #1842: what an agent that is not pi works with, which is what pi works with: pi's own `read`, `bash`, `edit` and `write`, the ones a job of pi starts with too. They are handed to it as tools of
 * pi-dispatch's own server (`dispatch-tools.mjs`), and they run here, as the job's user. The agent's own tools of that kind are taken from it (`antigravity.mjs`): those would run as the agent's user, beside its sign-in.
 *
 * `cwd` is where they start, `exclude` the names of `run.excludeTools`: one that is left out is not offered at all.
 */
export function agentTools({ cwd, exclude = [] }) {
	return [createReadToolDefinition, createBashToolDefinition, createEditToolDefinition, createWriteToolDefinition].map((make) => make(cwd)).filter(({ name }) => !exclude.includes(name)).map((tool) => ({
		name: tool.name,
		factory: (api) => registerExact(api, tool),
	}));
}
