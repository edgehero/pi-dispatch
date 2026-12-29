import * as nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
/**
 * Issue #1778: the tool another agent asks for a task that follows on its own with. pi writes `/outbox/request-<n>.json` itself, as
 * guardrails/OUTBOX_PROTOCOL.md tells it; this writes the same file, so the worker's rules are the same too: how many, how deep, and only a
 * flow whose committed skill says `ai-trigger: allow`. It is offered beside the outbox alone, which a job on a folder has.
 *
 * It promises nothing: the worker reads the file after the run, and a request it refuses starts nothing.
 */
export const FOLLOW_ON_TOOL = "follow_on_task";
export const FOLLOW_ON_FACTORY = "job-follow-on";
/** The worker's own bounds (worker/src/outbox.mjs), held equal by a test. */
export const FOLLOW_ON_MAX_BYTES = 4096;
export const FOLLOW_ON_FLOW_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
/** What one run may write. The worker reads fewer by its own cap; this only keeps a loop from filling the folder. */
export const FOLLOW_ON_MAX = 20;

const DESCRIPTION = [
	"Ask for a task that follows on this one, in this same folder. `flow` names the skill it runs and `task` says what to do.",
	"It starts after this run has ended, and only where the skill allows a job to start it and the limits on follow-up tasks leave room.",
	"You get no answer on that here, so say in your last message what you asked for.",
].join(" ");
const PARAMETERS = {
	type: "object",
	properties: {
		flow: { type: "string", pattern: FOLLOW_ON_FLOW_RE.source, description: "the skill the next task runs" },
		task: { type: "string", minLength: 1, maxLength: 4000, description: "what to do, in plain words" },
	},
	required: ["flow"],
	additionalProperties: false,
};

const said = (text, isError = false) => ({ content: [{ type: "text", text }], details: {}, ...(isError && { isError: true }) });

/** The factory, as every other tool of the job has one. */
export function createFollowOn({ outbox = LAYOUT.outbox, fs = nodeFs } = {}) {
	let asked = 0;
	// `wx` never follows or replaces what stands there. A file a full disk cut short is taken away again: the worker would refuse it.
	const write = (path, text) => {
		const file = fs.openSync(path, "wx", 0o644);
		try { fs.writeFileSync(file, text); fs.closeSync(file); } catch (error) { try { fs.closeSync(file); } catch {} fs.rmSync(path, { force: true }); throw error; }
	};
	return {
		factories: [{
			name: FOLLOW_ON_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: FOLLOW_ON_TOOL,
					label: "ask for a task that follows",
					description: DESCRIPTION,
					promptSnippet: "ask for a task that follows on this one",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						if (args === null || typeof args !== "object" || Object.keys(args).some((key) => key !== "flow" && key !== "task") || typeof args.flow !== "string" || !FOLLOW_ON_FLOW_RE.test(args.flow)) return said("not asked: flow must be the name of a skill", true);
						if (args.task !== undefined && (typeof args.task !== "string" || args.task.trim() === "" || !args.task.isWellFormed())) return said("not asked: task must be plain text", true);
						const text = `${JSON.stringify({ flow: args.flow, ...(args.task !== undefined && { task: args.task }) })}\n`;
						if (Buffer.byteLength(text) > FOLLOW_ON_MAX_BYTES) return said("not asked: the task is too long", true);
						if (asked >= FOLLOW_ON_MAX) return said(`not asked: this run already asked for ${FOLLOW_ON_MAX}`, true);
						// The first free number, created whole or not at all: a file already there is the agent's own and stays.
						for (let n = 1; n <= FOLLOW_ON_MAX * 2; n++) {
							try {
								write(join(outbox, `request-${n}.json`), text);
								asked++;
								return said(`asked: ${args.flow} follows once this run has ended, if its skill allows it and the deployment still takes one: most take 2 a run`);
							} catch (error) {
								if (error?.code !== "EEXIST") break;
							}
						}
						return said("not asked: the request could not be written", true);
					},
				});
			},
		}],
	};
}
