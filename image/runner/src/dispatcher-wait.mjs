/**
 * A workflow dispatcher's step tool (issue #789): `dispatcher_wait`, the one way a step says what its workflow does next.
 * Armed only where the host wrote `/job/workflow.json` (the waits its reviewed workflow allows) beside the read-only
 * investigation marker, so a job, a decision or a resident never sees it.
 *
 *   dispatcher_wait({ next: "wait", minutes?, events?, checkpoint? })   wait for a time within the reviewed range, or
 *                                                                        one of the reviewed events, whichever is first
 *   dispatcher_wait({ next: "finish", checkpoint? })                     the workflow is done
 *   dispatcher_wait({ next: "review" })                                  stop for a person
 *
 * Its arguments are held to the reviewed workflow here (and again by the host, which trusts nothing from the container):
 * a time out of range, an event the workflow does not name, a checkpoint past its bound or any other field is refused
 * with the reason, and the model may call again. The accepted call is written as `/outbox/wait.json`, the run ends
 * (`terminate`), and its sha256 rides the signed exit line as `waitDigest`, so the host reads that file and no other.
 * The checkpoint is `{ notes, facts }`: data for the next step, never instructions, and it names no source, endpoint,
 * model or authority.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";

export const DISPATCHER_WAIT_TOOL = "dispatcher_wait";
export const DISPATCHER_WAIT_FILE = "wait.json";
export const DISPATCHER_WORKFLOW_FILE = "workflow.json";

const EVENT_RE = /^[a-z][a-z0-9-]{0,47}$/;

/**
 * The reviewed waits the host wrote on /job (read-only), or null when this run is no workflow step. A file that is not
 * a small regular file of exactly this shape throws: a malformed one never quietly becomes a run without its bounds.
 */
export function readWorkflowFile(jobDir, { fs = { lstatSync, readFileSync } } = {}) {
	const path = join(jobDir, DISPATCHER_WORKFLOW_FILE);
	let stat;
	try { stat = fs.lstatSync(path); } catch (error) {
		if (error?.code === "ENOENT") return null;
		throw new Error("the workflow file cannot be read");
	}
	if (!stat.isFile() || stat.size > 4096) throw new Error("the workflow file is not a small regular file");
	const doc = JSON.parse(fs.readFileSync(path, "utf8"));
	const [min, max] = Array.isArray(doc?.minutes) ? doc.minutes : [];
	const ok = doc !== null && typeof doc === "object" && !Array.isArray(doc) && Object.keys(doc).sort().join() === "checkpointMaxBytes,events,minutes,version" && doc.version === 1
		&& doc.minutes.length === 2 && Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 5 && min <= max && max <= 1440
		&& Array.isArray(doc.events) && doc.events.length <= 16 && doc.events.every((e) => typeof e === "string" && EVENT_RE.test(e)) && new Set(doc.events).size === doc.events.length
		&& Number.isSafeInteger(doc.checkpointMaxBytes) && doc.checkpointMaxBytes >= 256 && doc.checkpointMaxBytes <= 16384;
	if (!ok) throw new Error("the workflow file is malformed");
	return { minutes: [min, max], events: [...doc.events], checkpointMaxBytes: doc.checkpointMaxBytes };
}

/** Why `args` is no call the reviewed workflow takes, or null. */
export function waitRefusal(args, workflow) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments are an object";
	if (Object.keys(args).some((k) => !["next", "minutes", "events", "checkpoint"].includes(k))) return "only next, minutes, events and checkpoint";
	if (!["wait", "finish", "review"].includes(args.next)) return "next is wait, finish or review";
	if (args.next !== "wait" && (args.minutes !== undefined || args.events !== undefined)) return "minutes and events belong to a wait";
	if (args.minutes !== undefined && (!Number.isSafeInteger(args.minutes) || args.minutes < workflow.minutes[0] || args.minutes > workflow.minutes[1])) return `minutes is ${workflow.minutes[0]} to ${workflow.minutes[1]}`;
	if (args.events !== undefined && (!Array.isArray(args.events) || args.events.some((e) => !workflow.events.includes(e)) || new Set(args.events).size !== args.events.length)) return workflow.events.length > 0 ? `events are among ${workflow.events.join(", ")}` : "this workflow waits for no event, only a time";
	if (args.checkpoint !== undefined) {
		const c = args.checkpoint;
		if (c === null || typeof c !== "object" || Array.isArray(c) || Object.keys(c).some((k) => !["notes", "facts"].includes(k))) return "checkpoint is { notes, facts }";
		if (c.notes !== undefined && typeof c.notes !== "string") return "checkpoint.notes is text";
		if (c.facts !== undefined && (!Array.isArray(c.facts) || c.facts.length > 16 || c.facts.some((f) => typeof f !== "string" || f.length > 400))) return "checkpoint.facts is at most 16 lines of 400 characters";
		if (Buffer.byteLength(JSON.stringify(c)) > workflow.checkpointMaxBytes) return `the checkpoint is at most ${workflow.checkpointMaxBytes} bytes as JSON`;
	}
	if (args.next === "review" && args.checkpoint !== undefined) return "a review keeps no checkpoint";
	return null;
}

/** `{ factories, names, state }`: the tool, its name for the read-only allow list, and `state.digest` once it wrote. */
export function createDispatcherWait({ workflow, outboxDir, writeFile = writeFileSync }) {
	const state = { called: false, digest: null };
	const parameters = {
		type: "object",
		properties: {
			next: { type: "string", enum: ["wait", "finish", "review"] },
			minutes: { type: "integer", minimum: workflow.minutes[0], maximum: workflow.minutes[1] },
			events: { type: "array", items: { type: "string", enum: workflow.events.length > 0 ? workflow.events : ["(none)"] } },
			checkpoint: { type: "object", properties: { notes: { type: "string" }, facts: { type: "array", items: { type: "string" }, maxItems: 16 } }, additionalProperties: false },
		},
		required: ["next"],
		additionalProperties: false,
	};
	const factories = [{
		name: "dispatcher-wait",
		factory: (api) => {
			registerExact(api, {
				name: DISPATCHER_WAIT_TOOL,
				label: "dispatcher wait",
				description: `Say what this workflow does next, as the only call in your last message: wait (for ${workflow.minutes[0]} to ${workflow.minutes[1]} minutes${workflow.events.length > 0 ? `, or until one of: ${workflow.events.join(", ")}` : ""}, whichever comes first), finish, or review (stop for a person). Keep what the next step should know in checkpoint: notes and at most 16 facts.`,
				promptSnippet: "end this workflow step: wait, finish or stop for review",
				parameters,
				async execute(_id, args = {}) {
					const why = waitRefusal(args ?? {}, workflow);
					if (why !== null) return { content: [{ type: "text", text: `Refused: ${why}. Call again within the workflow's reviewed waits.` }], details: {}, isError: true };
					const bytes = Buffer.from(JSON.stringify({ next: args.next, ...(args.minutes !== undefined ? { minutes: args.minutes } : {}), ...(args.events !== undefined ? { events: args.events } : {}), ...(args.checkpoint !== undefined ? { checkpoint: args.checkpoint } : {}) }));
					writeFile(join(outboxDir, DISPATCHER_WAIT_FILE), bytes, { mode: 0o600 });
					state.digest = createHash("sha256").update(bytes).digest("hex");
					state.called = true;
					return { content: [{ type: "text", text: args.next === "wait" ? "The step ends here; the workflow waits on the host." : args.next === "finish" ? "The step ends here; the workflow is done." : "The step ends here; the workflow waits for a person." }], details: {}, terminate: true };
				},
			});
		},
	}];
	return { factories, names: [DISPATCHER_WAIT_TOOL], state };
}
