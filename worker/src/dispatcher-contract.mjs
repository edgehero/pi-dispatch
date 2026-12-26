/**
 * The dispatchers block of the triggers file (issue #1097, INT-DISPATCHERS-BLOCK): hand-written dispatcher declarations,
 * shadow mode only. A dispatcher names watch rules as its inputs; each event such a rule admits gets one decision in a
 * fresh container, through the watch decision path, held against the dispatcher's own day counts. In shadow mode its
 * journal says what it would have done, and it starts no job and proposes nothing.
 *
 * Nothing here reads a store or a clock: the shape, the bounds and the model admission, judged once at load.
 */
import { configError } from "./config.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { validateDecisionPolicy } from "./watch-decision.mjs";

/** A dispatcher's id: its key in the block, stable across edits of everything else. */
export const DISPATCHER_ID_RE = /^[a-z][a-z0-9-]{0,47}$/;

/** The bounds of the block. */
export const DISPATCHER_LIMITS = Object.freeze({ dispatchers: 16, inputs: 8, purposeBytes: 240, wouldBytes: 160, decisionsPerDay: 10_000, maxUsdPerDayMicros: 1_000_000_000 });

/**
 * The modes a dispatcher may declare: `shadow` (#1097: one decision per event, nothing started) and `workflow` (#789: a
 * logical workflow over hours or days whose every step is a fresh bounded job, waiting on the host for a time or an event
 * between steps). A workflow may also start what its own list names and propose a schedule (#1268, `workflow.starts` and
 * `workflow.proposes`); one in shadow mode does neither.
 */
export const DISPATCHER_MODES = Object.freeze(["shadow", "workflow"]);

/** Issue #789: the bounds of a workflow dispatcher's block (`INT-DISPATCHERS-BLOCK`, "Workflow"). */
export const WORKFLOW_LIMITS = Object.freeze({ taskBytes: 2000, stepMinutesMax: 30, stepTurnsMax: 40, wakeMinMinutes: 5, wakeMaxMinutes: 1440, checkpointBytesMax: 16384, maxActive: 16, maxSteps: 24, maxAgeHours: 168, maxWakesPerHour: 12, maxUsdPerWorkflowMicros: 100_000_000 });

/**
 * Issue #1268: the bounds of what a workflow may start and propose. `starts` entries a list, `startsPerDay` the most one entry may
 * start in a UTC day (its own `maxPerDay`, `startsPerDayDefault` where it says none), `sameFields` the fields a wake is matched by.
 */
export const START_LIMITS = Object.freeze({ starts: 8, startsPerDay: 24, startsPerDayDefault: 4, sameFields: 4 });

const FIELDS = Object.freeze(["purpose", "mode", "inputs", "decide", "would", "limits", "workflow"]);
const MODEL_REF_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./:@~-]+$/;
const TASK_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
/** A finding field a wake may be matched by: a name the finding's projection takes, and none that is its text or its count. */
const SAME_FIELD_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const NO_SAME_FIELD = new Set(["constructor", "prototype", "__proto__", "samples", "message", "text", "count", "firstSeen", "lastSeen", "window"]);
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
// One line of plain text, no control or bidirectional character, within `max` UTF-8 bytes.
const line = (value, max) => typeof value === "string" && value.trim().length > 0 && Buffer.byteLength(value) <= max && !/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/u.test(value);

/**
 * Whether a top-level key is a near miss of `dispatchers` (`dispatcher`, `Dispatchers`, `dispatchers_`): a block the
 * loader ignored would decide nothing while the file reads as declaring a dispatcher, so it is refused instead.
 */
export function isDispatchersNearMiss(key) {
	return typeof key === "string" && key !== "dispatchers" && key.toLowerCase().replace(/[_ .-]/g, "").startsWith("dispatcher");
}

/**
 * The block, judged and normalized, or undefined when the file has none. `watchRules` are the file's watch rules by id
 * (`on.id` of each `on.type: "watch"` trigger); `resolveModel` answers a decision model reference with the catalog's
 * classifier when the runner's bound prices its api, else null (the watch rule's admission, `normalizeWatchDecisionConfig`).
 * Each entry comes back as `{ id, purpose, mode, inputs: [{ watchRule }], decide, capMicros, would, limits:
 * { decisionsPerDay, maxUsdPerDay, maxUsdPerDayMicros } }`, frozen.
 */
export function validateDispatchers(raw, path, { watchRules = new Set(), triggers = [], resolveModel = () => null } = {}) {
	if (raw === undefined) return undefined;
	if (!plain(raw)) throw configError(`triggers file: dispatchers must be an object mapping dispatcher ids to their entries: ${path}`);
	const ids = Object.keys(raw);
	if (ids.length > DISPATCHER_LIMITS.dispatchers) throw configError(`triggers file: dispatchers declares ${ids.length} dispatchers, at most ${DISPATCHER_LIMITS.dispatchers}: ${path}`);
	const out = {};
	for (const id of ids) {
		if (!DISPATCHER_ID_RE.test(id)) throw configError(`triggers file: dispatcher id ${JSON.stringify(id)} must be 1 to 48 lowercase letters, digits and dashes, starting with a letter: ${path}`);
		Object.defineProperty(out, id, { value: normalizeDispatcher(id, raw[id], path, { watchRules, triggers, resolveModel }), enumerable: true });
	}
	return Object.freeze(out);
}

function normalizeDispatcher(id, entry, path, { watchRules, triggers, resolveModel }) {
	const at = `dispatcher ${JSON.stringify(id)}`;
	if (!plain(entry)) throw configError(`${at}: must be an object: ${path}`);
	for (const key of Object.keys(entry)) if (!FIELDS.includes(key)) throw configError(`${at}: ${JSON.stringify(key)} is not a dispatcher field (${FIELDS.join(", ")}): ${path}`);
	if (!line(entry.purpose, DISPATCHER_LIMITS.purposeBytes)) throw configError(`${at}: purpose must be one line of at most ${DISPATCHER_LIMITS.purposeBytes} bytes: ${path}`);
	if (!DISPATCHER_MODES.includes(entry.mode)) throw configError(`${at}: mode must be "shadow" or "workflow": ${path}`);
	if (!Array.isArray(entry.inputs) || entry.inputs.length === 0 || entry.inputs.length > DISPATCHER_LIMITS.inputs) throw configError(`${at}: inputs must list 1 to ${DISPATCHER_LIMITS.inputs} watch rules: ${path}`);
	const seen = new Set();
	const inputs = entry.inputs.map((input, index) => {
		if (!plain(input) || Object.keys(input).join() !== "watchRule" || typeof input.watchRule !== "string") throw configError(`${at}: inputs[${index}] must be { "watchRule": "<a watch rule's on.id>" }; other inputs wait for OQ-055: ${path}`);
		if (!watchRules.has(input.watchRule)) throw configError(`${at}: inputs[${index}] names ${JSON.stringify(input.watchRule)}, which is no watch rule in this file: ${path}`);
		if (seen.has(input.watchRule)) throw configError(`${at}: inputs name ${JSON.stringify(input.watchRule)} twice: ${path}`);
		seen.add(input.watchRule);
		return Object.freeze({ watchRule: input.watchRule });
	});
	if (entry.mode === "workflow") return normalizeWorkflowDispatcher(id, entry, inputs, at, path, triggers);
	if (entry.workflow !== undefined) throw configError(`${at}: workflow belongs to mode "workflow": ${path}`);
	if (!plain(entry.decide) || entry.decide.maxCostUsd === undefined || parseUsdMicros(entry.decide.maxCostUsd) === null) throw configError(`${at}: decide requires a model, a cost cap (maxCostUsd), questions with an "act" choice and its thresholds: ${path}`);
	const checked = validateDecisionPolicy({ ...entry.decide, maxCostUsd: String(entry.decide.maxCostUsd) }, { resolveModel, actions: null, otherwise: false });
	if (!checked.ok) throw configError(`${at}: decide-refused; require a known input-only classifier whose api the cost bound prices, a choice question "act" whose options each name a threshold above 0.5 and at most 1, and bounded questions: ${path}`);
	const options = Object.keys(checked.config.questions.act.criteria);
	let would = {};
	if (entry.would !== undefined) {
		if (!plain(entry.would)) throw configError(`${at}: would must be an object of words per act option: ${path}`);
		for (const [option, words] of Object.entries(entry.would)) {
			if (!options.includes(option)) throw configError(`${at}: would names ${JSON.stringify(option)}, which is no option of decide.questions.act: ${path}`);
			if (!line(words, DISPATCHER_LIMITS.wouldBytes)) throw configError(`${at}: would.${option} must be one line of at most ${DISPATCHER_LIMITS.wouldBytes} bytes: ${path}`);
		}
		would = { ...entry.would };
	}
	const limits = entry.limits;
	if (!plain(limits) || Object.keys(limits).some((key) => !["decisionsPerDay", "maxUsdPerDay"].includes(key))) throw configError(`${at}: limits must be { "decisionsPerDay": <n>, "maxUsdPerDay": "<usd>" }: ${path}`);
	if (!Number.isSafeInteger(limits.decisionsPerDay) || limits.decisionsPerDay < 1 || limits.decisionsPerDay > DISPATCHER_LIMITS.decisionsPerDay) throw configError(`${at}: limits.decisionsPerDay must be a whole number from 1 to ${DISPATCHER_LIMITS.decisionsPerDay}: ${path}`);
	const dayMicros = limits.maxUsdPerDay === undefined ? null : parseUsdMicros(limits.maxUsdPerDay);
	if (dayMicros === null || dayMicros > DISPATCHER_LIMITS.maxUsdPerDayMicros) throw configError(`${at}: limits.maxUsdPerDay must be a dollar amount of at most $${DISPATCHER_LIMITS.maxUsdPerDayMicros / 1e6}: ${path}`);
	if (dayMicros < checked.capMicros) throw configError(`${at}: limits.maxUsdPerDay ($${dayMicros / 1e6}) is below one decision's cap (decide.maxCostUsd, $${checked.capMicros / 1e6}), so no decision could ever be held: ${path}`);
	return Object.freeze({
		id,
		purpose: entry.purpose,
		mode: entry.mode,
		inputs: Object.freeze(inputs),
		decide: Object.freeze(checked.config),
		capMicros: checked.capMicros,
		would: Object.freeze(would),
		limits: Object.freeze({ decisionsPerDay: limits.decisionsPerDay, maxUsdPerDay: String(limits.maxUsdPerDay), maxUsdPerDayMicros: dayMicros }),
	});
}

/**
 * A workflow dispatcher (issue #789): its inputs start workflows, and its `workflow` block says what each step is (an
 * operator's task, a model and its caps, at most 30 minutes), what may wake a waiting workflow (a time within its range,
 * or an event of the inputs it names), how large a step's checkpoint may be, and the whole workflow's bounds. A model never
 * chooses any of it: a step can only pick a wait within these, finish, or stop for review, and since issue #1268 ask for one of
 * the starts its list names or propose a schedule a person may adopt.
 */
function normalizeWorkflowDispatcher(id, entry, inputs, at, path, triggers) {
	for (const key of ["decide", "would", "limits"]) if (entry[key] !== undefined) throw configError(`${at}: ${key} belongs to mode "shadow"; a workflow states its own in workflow: ${path}`);
	const w = entry.workflow;
	const L = WORKFLOW_LIMITS;
	if (!plain(w) || Object.keys(w).some((k) => !["step", "wake", "checkpoint", "limits", "starts", "proposes"].includes(k))) throw configError(`${at}: workflow must be { step, wake, checkpoint, limits, starts, proposes }: ${path}`);
	const step = w.step;
	if (!plain(step) || Object.keys(step).some((k) => !["task", "model", "maxCostUsd", "maxTurns", "maxMinutes"].includes(k))) throw configError(`${at}: workflow.step must be { task, model, maxCostUsd, maxTurns, maxMinutes }: ${path}`);
	if (typeof step.task !== "string" || step.task.trim() === "" || Buffer.byteLength(step.task) > L.taskBytes || TASK_CONTROL.test(step.task)) throw configError(`${at}: workflow.step.task must be text of at most ${L.taskBytes} bytes: ${path}`);
	if (typeof step.model !== "string" || !MODEL_REF_RE.test(step.model)) throw configError(`${at}: workflow.step.model must be provider/model: ${path}`);
	if (step.maxCostUsd === undefined) throw configError(`${at}: workflow.step.maxCostUsd is required: ${path}`);
	const capMicros = parseUsdMicros(step.maxCostUsd, `${at}: workflow.step.maxCostUsd`);
	const turns = step.maxTurns ?? 20;
	if (!Number.isSafeInteger(turns) || turns < 1 || turns > L.stepTurnsMax) throw configError(`${at}: workflow.step.maxTurns must be 1 to ${L.stepTurnsMax}: ${path}`);
	const minutes = step.maxMinutes ?? L.stepMinutesMax;
	if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > L.stepMinutesMax) throw configError(`${at}: workflow.step.maxMinutes must be 1 to ${L.stepMinutesMax}: a step is a job, and a job runs 30 minutes at most: ${path}`);
	const wake = w.wake;
	if (!plain(wake) || Object.keys(wake).some((k) => !["minMinutes", "maxMinutes", "events", "sameFields"].includes(k))) throw configError(`${at}: workflow.wake must be { minMinutes, maxMinutes, events, sameFields }: ${path}`);
	const minWake = wake.minMinutes ?? L.wakeMinMinutes;
	const maxWake = wake.maxMinutes ?? L.wakeMaxMinutes;
	if (!Number.isSafeInteger(minWake) || !Number.isSafeInteger(maxWake) || minWake < L.wakeMinMinutes || maxWake > L.wakeMaxMinutes || minWake > maxWake) throw configError(`${at}: workflow.wake waits ${L.wakeMinMinutes} to ${L.wakeMaxMinutes} minutes, minMinutes at most maxMinutes: ${path}`);
	const events = wake.events ?? [];
	if (!Array.isArray(events) || events.some((e) => typeof e !== "string" || !inputs.some((i) => i.watchRule === e)) || new Set(events).size !== events.length) throw configError(`${at}: workflow.wake.events names watch rules of this dispatcher's inputs, each once: ${path}`);
	const same = wake.sameFields;
	if (same !== undefined && (!Array.isArray(same) || same.length === 0 || same.length > START_LIMITS.sameFields || new Set(same).size !== same.length || same.some((f) => typeof f !== "string" || !SAME_FIELD_RE.test(f) || NO_SAME_FIELD.has(f)))) throw configError(`${at}: workflow.wake.sameFields names 1 to ${START_LIMITS.sameFields} fields of an event, each once, such as "service": ${path}`);
	if (same !== undefined && events.length === 0) throw configError(`${at}: workflow.wake.sameFields matches the events it wakes on, and workflow.wake.events names none: ${path}`);
	const checkpoint = w.checkpoint ?? {};
	if (!plain(checkpoint) || Object.keys(checkpoint).some((k) => k !== "maxBytes")) throw configError(`${at}: workflow.checkpoint must be { maxBytes }: ${path}`);
	const maxBytes = checkpoint.maxBytes ?? 4096;
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 256 || maxBytes > L.checkpointBytesMax) throw configError(`${at}: workflow.checkpoint.maxBytes must be 256 to ${L.checkpointBytesMax}: ${path}`);
	const limits = w.limits;
	if (!plain(limits) || Object.keys(limits).some((k) => !["maxActive", "maxSteps", "maxAgeHours", "maxWakesPerHour", "maxUsdPerWorkflow"].includes(k))) throw configError(`${at}: workflow.limits must be { maxActive, maxSteps, maxAgeHours, maxWakesPerHour, maxUsdPerWorkflow }: ${path}`);
	const bounded = (key, max, fallback) => {
		const v = limits[key] ?? fallback;
		if (!Number.isSafeInteger(v) || v < 1 || v > max) throw configError(`${at}: workflow.limits.${key} must be 1 to ${max}: ${path}`);
		return v;
	};
	if (limits.maxUsdPerWorkflow === undefined) throw configError(`${at}: workflow.limits.maxUsdPerWorkflow is required: ${path}`);
	const usdMicros = parseUsdMicros(limits.maxUsdPerWorkflow, `${at}: workflow.limits.maxUsdPerWorkflow`);
	if (usdMicros > L.maxUsdPerWorkflowMicros) throw configError(`${at}: workflow.limits.maxUsdPerWorkflow is at most $${L.maxUsdPerWorkflowMicros / 1e6}: ${path}`);
	if (usdMicros < capMicros) throw configError(`${at}: workflow.limits.maxUsdPerWorkflow is below one step's cap, so no step could be held: ${path}`);
	if (w.proposes !== undefined && typeof w.proposes !== "boolean") throw configError(`${at}: workflow.proposes must be true or false: ${path}`);
	const starts = w.starts === undefined ? null : normalizeStarts(w.starts, { at, path, inputs, triggers, usdMicros });
	return Object.freeze({
		id,
		purpose: entry.purpose,
		mode: "workflow",
		inputs: Object.freeze(inputs),
		workflow: Object.freeze({
			step: Object.freeze({ task: step.task, model: step.model, maxCostUsd: String(step.maxCostUsd), capMicros, maxTurns: turns, maxMinutes: minutes }),
			wake: Object.freeze({ minMinutes: minWake, maxMinutes: maxWake, events: Object.freeze([...events]), ...(same !== undefined ? { sameFields: Object.freeze([...same]) } : {}) }),
			...(starts !== null ? { starts } : {}),
			...(w.proposes === true ? { proposes: true } : {}),
			checkpoint: Object.freeze({ maxBytes }),
			limits: Object.freeze({ maxActive: bounded("maxActive", L.maxActive, 4), maxSteps: bounded("maxSteps", L.maxSteps, 12), maxAgeHours: bounded("maxAgeHours", L.maxAgeHours, 72), maxWakesPerHour: bounded("maxWakesPerHour", L.maxWakesPerHour, 6), maxUsdPerWorkflow: String(limits.maxUsdPerWorkflow), maxUsdPerWorkflowMicros: usdMicros }),
		}),
	});
}

/**
 * What a workflow may start (issue #1268, `CONST-TRIGGER-AUTHOR-GATE` "Dispatcher exception"): a list a person wrote, each entry
 * one of two kinds, by a name of this file and never by a row:
 *
 *   { "watchRule": "<id>", "maxPerDay"? }     that watch rule's own investigation, read-only, on the event the workflow has.
 *                                              Real at once, its cap inside the workflow's dollar limit.
 *   { "automation": "<name>", "maxPerDay"? }  the label automation of that name, on the issue the watch rule of that event keeps.
 *                                              It changes code, so it starts in shadow and a person switches it on.
 *
 * Judged here against the file it stands in, so a list that could never start, or that names two things at once, is refused at load:
 * an investigation of a rule the workflow reads itself (that rule ran it already), one above the workflow's own limit, an automation
 * without a dollar cap, with a command or with replicas, and one on a forge where none of the rules it reads keeps an issue.
 */
function normalizeStarts(raw, { at, path, inputs, triggers, usdMicros }) {
	const L = START_LIMITS;
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > L.starts) throw configError(`${at}: workflow.starts must list 1 to ${L.starts} entries, or be left out: ${path}`);
	const watches = triggers.filter((t) => t?.on?.type === "watch");
	const keeps = new Set(watches.filter((t) => inputs.some((i) => i.watchRule === t.on.id)).map((t) => t.run?.issue?.kind).filter(Boolean));
	const seen = new Set();
	const out = raw.map((entry, index) => {
		const where = `${at}: workflow.starts[${index}]`;
		const kinds = plain(entry) ? ["watchRule", "automation"].filter((k) => entry[k] !== undefined) : [];
		if (kinds.length !== 1 || typeof entry[kinds[0]] !== "string" || Object.keys(entry).some((k) => k !== kinds[0] && k !== "maxPerDay")) throw configError(`${where} must be { "watchRule": "<a watch rule's on.id>" } or { "automation": "<a label automation's name>" }, with maxPerDay beside it if you want: ${path}`);
		const name = entry[kinds[0]];
		const perDay = entry.maxPerDay ?? L.startsPerDayDefault;
		if (!Number.isSafeInteger(perDay) || perDay < 1 || perDay > L.startsPerDay) throw configError(`${where}.maxPerDay must be 1 to ${L.startsPerDay}: ${path}`);
		if (seen.has(name)) throw configError(`${at}: workflow.starts names ${JSON.stringify(name)} twice, and a step asks for one by its name: ${path}`);
		seen.add(name);
		if (kinds[0] === "watchRule") {
			const rule = watches.find((t) => t.on.id === name);
			if (rule === undefined) throw configError(`${where} names ${JSON.stringify(name)}, which is no watch rule in this file: ${path}`);
			if (rule.run?.mode !== "investigate") throw configError(`${where}: the watch rule ${JSON.stringify(name)} starts no investigation (its run.mode is "issue"): ${path}`);
			if (inputs.some((i) => i.watchRule === name)) throw configError(`${where}: ${JSON.stringify(name)} is one of its inputs, so its investigation has run on that event already: ${path}`);
			const capMicros = parseUsdMicros(rule.run.maxCostUsd, `${where}: run.maxCostUsd`);
			if (capMicros > usdMicros) throw configError(`${where}: one run of ${JSON.stringify(name)} may cost more than workflow.limits.maxUsdPerWorkflow, so it could never be held: ${path}`);
			return Object.freeze({ kind: "investigation", name, maxPerDay: perDay });
		}
		const named = triggers.filter((t) => t?.name === name);
		if (named.length !== 1) throw configError(`${where} names ${JSON.stringify(name)}, and ${named.length === 0 ? "no automation in this file has that name" : `${named.length} automations have that name`}: ${path}`);
		const { on, run } = named[0];
		if (on?.type !== "label") throw configError(`${where}: ${JSON.stringify(name)} is no label automation, the one kind that works on an issue it is given: ${path}`);
		if (run.command !== undefined || (run.replicas ?? 1) > 1) throw configError(`${where}: ${JSON.stringify(name)} runs ${run.command !== undefined ? "a command" : "replicas"}, which a learning automation never starts: ${path}`);
		if (run.maxCostUsd === undefined || isNoLimit(run.maxCostUsd)) throw configError(`${where}: ${JSON.stringify(name)} has no dollar cap for a run (run.maxCostUsd, an amount), and nobody is there to stop one: ${path}`);
		if (!keeps.has(run.kind)) throw configError(`${where}: ${JSON.stringify(name)} works on an issue on ${run.kind}, and no watch rule among its inputs keeps one there (run.issue): ${path}`);
		return Object.freeze({ kind: "automation", name, maxPerDay: perDay });
	});
	return Object.freeze(out);
}

/**
 * The file version a dispatchers block needs: 17 with a workflow dispatcher (issue #789), which a #1097 loader refuses, and 26 with
 * one that may start or propose work, or matches its wakes (issue #1268): an older loader refuses those fields as broken.
 */
export function dispatchersBlockVersion(block) {
	const workflows = plain(block) ? Object.values(block).filter((d) => plain(d) && d.mode === "workflow") : [];
	if (workflows.some((d) => d.workflow?.starts !== undefined || d.workflow?.proposes !== undefined || d.workflow?.wake?.sameFields !== undefined)) return 26;
	return workflows.length > 0 ? 17 : 1;
}

/** The dispatchers whose inputs name a watch rule, in the block's order. */
export function dispatchersOfRule(dispatchers, ruleId) {
	return Object.values(dispatchers ?? {}).filter((dispatcher) => dispatcher.inputs.some((input) => input.watchRule === ruleId));
}
