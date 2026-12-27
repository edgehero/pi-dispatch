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
 * Issue #1268: where the reviewed workflow lists starts, the same call may name some (`start`, their names alone), and where it lets
 * the workflow propose, one schedule for a person to read (`propose`). Neither does anything here: the host reads them off the file.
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
/** The bounds of a proposal and of the starts one call may name: the host's own (dispatcher-workflow-runtime.mjs), held equal by a test. */
export const PROPOSAL_LIMITS = Object.freeze({ title: 80, why: 400, schedule: 100, task: 2000, turnsMax: 100 });
export const STARTS_MAX = 8;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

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
	if (!stat.isFile() || stat.size > 8192) throw new Error("the workflow file is not a small regular file");
	const doc = JSON.parse(fs.readFileSync(path, "utf8"));
	const [min, max] = Array.isArray(doc?.minutes) ? doc.minutes : [];
	const ok = doc !== null && typeof doc === "object" && !Array.isArray(doc) && (doc.version === 1 ? Object.keys(doc).sort().join() === "checkpointMaxBytes,events,minutes,version"
		: doc.version === 2 && Object.keys(doc).sort().join() === "checkpointMaxBytes,events,minutes,propose,starts,version" && typeof doc.propose === "boolean"
			&& Array.isArray(doc.starts) && doc.starts.length <= STARTS_MAX && doc.starts.every((s) => plain(s) && Object.keys(s).sort().join() === "kind,name" && ["investigation", "automation"].includes(s.kind) && typeof s.name === "string" && s.name !== "" && s.name.length <= 128)
			&& new Set(doc.starts.map((s) => s.name)).size === doc.starts.length && (doc.starts.length > 0 || doc.propose))
		&& doc.minutes.length === 2 && Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 5 && min <= max && max <= 1440
		&& Array.isArray(doc.events) && doc.events.length <= 16 && doc.events.every((e) => typeof e === "string" && EVENT_RE.test(e)) && new Set(doc.events).size === doc.events.length
		&& Number.isSafeInteger(doc.checkpointMaxBytes) && doc.checkpointMaxBytes >= 256 && doc.checkpointMaxBytes <= 16384;
	if (!ok) throw new Error("the workflow file is malformed");
	return { minutes: [min, max], events: [...doc.events], checkpointMaxBytes: doc.checkpointMaxBytes, ...(doc.version === 2 ? { starts: doc.starts.map(({ name, kind }) => ({ name, kind })), propose: doc.propose } : {}) };
}

/** Why `args` is no call the reviewed workflow takes, or null. */
export function waitRefusal(args, workflow) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments are an object";
	const starts = (workflow.starts ?? []).map((s) => s.name);
	const takes = ["next", "minutes", "events", "checkpoint", ...(starts.length > 0 ? ["start"] : []), ...(workflow.propose === true ? ["propose"] : [])];
	if (Object.keys(args).some((k) => !takes.includes(k))) return `only ${takes.slice(0, -1).join(", ")} and ${takes.at(-1)}`;
	if (args.start !== undefined && (!Array.isArray(args.start) || args.start.some((n) => !starts.includes(n)) || new Set(args.start).size !== args.start.length)) return `start names some of ${starts.join(", ")}, each once`;
	if (args.propose !== undefined) {
		const why = proposalProblem(args.propose);
		if (why !== null) return why;
	}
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

/** What is wrong with a proposal, or null: the host's own rule (`proposalProblem`), held equal by a test. */
export function proposalProblem(value) {
	const L = PROPOSAL_LIMITS;
	if (!plain(value) || Object.keys(value).some((k) => !["title", "why", "schedule", "task", "maxTurns"].includes(k))) return "propose is { title, why, schedule, task, maxTurns }";
	for (const key of ["title", "why", "schedule", "task"]) if (typeof value[key] !== "string" || value[key].trim() === "" || value[key].length > L[key]) return `propose.${key} is text of 1 to ${L[key]} characters`;
	if (["title", "why", "schedule"].some((key) => /[\u0000-\u001f\u007f]/.test(value[key])) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value.task)) return "propose holds plain text, its title, why and schedule on one line each";
	if (!/^\S+(?: +\S+){4}$/.test(value.schedule)) return "propose.schedule is a cron pattern of five fields";
	if (value.maxTurns !== undefined && (!Number.isSafeInteger(value.maxTurns) || value.maxTurns < 1 || value.maxTurns > L.turnsMax)) return `propose.maxTurns is 1 to ${L.turnsMax}`;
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
			...((workflow.starts ?? []).length > 0 ? { start: { type: "array", items: { type: "string", enum: workflow.starts.map((s) => s.name) }, description: "Names from the workflow's own list to ask the host to start. What each works on is fixed by the event." } } : {}),
			...(workflow.propose === true ? { propose: { type: "object", properties: { title: { type: "string" }, why: { type: "string" }, schedule: { type: "string", description: "a cron pattern of five fields" }, task: { type: "string", description: "what each run does" }, maxTurns: { type: "integer", minimum: 1, maximum: PROPOSAL_LIMITS.turnsMax } }, required: ["title", "why", "schedule", "task"], additionalProperties: false } } : {}),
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
					const bytes = Buffer.from(JSON.stringify({ next: args.next, ...(args.minutes !== undefined ? { minutes: args.minutes } : {}), ...(args.events !== undefined ? { events: args.events } : {}), ...(args.checkpoint !== undefined ? { checkpoint: args.checkpoint } : {}), ...(args.start !== undefined ? { start: args.start } : {}), ...(args.propose !== undefined ? { propose: args.propose } : {}) }));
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
