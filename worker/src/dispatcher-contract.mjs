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
import { validateDecisionPolicy } from "./watch-decision.mjs";

/** A dispatcher's id: its key in the block, stable across edits of everything else. */
export const DISPATCHER_ID_RE = /^[a-z][a-z0-9-]{0,47}$/;

/** The bounds of the block. */
export const DISPATCHER_LIMITS = Object.freeze({ dispatchers: 16, inputs: 8, purposeBytes: 240, wouldBytes: 160, decisionsPerDay: 10_000, maxUsdPerDayMicros: 1_000_000_000 });

/**
 * The modes a dispatcher may declare: `shadow` (#1097: one decision per event, nothing started) and `workflow` (#789: a
 * logical workflow over hours or days whose every step is a fresh bounded job, waiting on the host for a time or an event
 * between steps). Starting listed jobs and proposing rules come later (OQ-057).
 */
export const DISPATCHER_MODES = Object.freeze(["shadow", "workflow"]);

/** Issue #789: the bounds of a workflow dispatcher's block (`INT-DISPATCHERS-BLOCK`, "Workflow"). */
export const WORKFLOW_LIMITS = Object.freeze({ taskBytes: 2000, stepMinutesMax: 30, stepTurnsMax: 40, wakeMinMinutes: 5, wakeMaxMinutes: 1440, checkpointBytesMax: 16384, maxActive: 16, maxSteps: 24, maxAgeHours: 168, maxWakesPerHour: 12, maxUsdPerWorkflowMicros: 100_000_000 });

const FIELDS = Object.freeze(["purpose", "mode", "inputs", "decide", "would", "limits", "workflow"]);
const MODEL_REF_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./:@~-]+$/;
const TASK_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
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
export function validateDispatchers(raw, path, { watchRules = new Set(), resolveModel = () => null } = {}) {
	if (raw === undefined) return undefined;
	if (!plain(raw)) throw configError(`triggers file: dispatchers must be an object mapping dispatcher ids to their entries: ${path}`);
	const ids = Object.keys(raw);
	if (ids.length > DISPATCHER_LIMITS.dispatchers) throw configError(`triggers file: dispatchers declares ${ids.length} dispatchers, at most ${DISPATCHER_LIMITS.dispatchers}: ${path}`);
	const out = {};
	for (const id of ids) {
		if (!DISPATCHER_ID_RE.test(id)) throw configError(`triggers file: dispatcher id ${JSON.stringify(id)} must be 1 to 48 lowercase letters, digits and dashes, starting with a letter: ${path}`);
		Object.defineProperty(out, id, { value: normalizeDispatcher(id, raw[id], path, { watchRules, resolveModel }), enumerable: true });
	}
	return Object.freeze(out);
}

function normalizeDispatcher(id, entry, path, { watchRules, resolveModel }) {
	const at = `dispatcher ${JSON.stringify(id)}`;
	if (!plain(entry)) throw configError(`${at}: must be an object: ${path}`);
	for (const key of Object.keys(entry)) if (!FIELDS.includes(key)) throw configError(`${at}: ${JSON.stringify(key)} is not a dispatcher field (${FIELDS.join(", ")}): ${path}`);
	if (!line(entry.purpose, DISPATCHER_LIMITS.purposeBytes)) throw configError(`${at}: purpose must be one line of at most ${DISPATCHER_LIMITS.purposeBytes} bytes: ${path}`);
	if (!DISPATCHER_MODES.includes(entry.mode)) throw configError(`${at}: mode must be "shadow" or "workflow"; starting jobs and proposing rules are not built yet: ${path}`);
	if (!Array.isArray(entry.inputs) || entry.inputs.length === 0 || entry.inputs.length > DISPATCHER_LIMITS.inputs) throw configError(`${at}: inputs must list 1 to ${DISPATCHER_LIMITS.inputs} watch rules: ${path}`);
	const seen = new Set();
	const inputs = entry.inputs.map((input, index) => {
		if (!plain(input) || Object.keys(input).join() !== "watchRule" || typeof input.watchRule !== "string") throw configError(`${at}: inputs[${index}] must be { "watchRule": "<a watch rule's on.id>" }; other inputs wait for OQ-055: ${path}`);
		if (!watchRules.has(input.watchRule)) throw configError(`${at}: inputs[${index}] names ${JSON.stringify(input.watchRule)}, which is no watch rule in this file: ${path}`);
		if (seen.has(input.watchRule)) throw configError(`${at}: inputs name ${JSON.stringify(input.watchRule)} twice: ${path}`);
		seen.add(input.watchRule);
		return Object.freeze({ watchRule: input.watchRule });
	});
	if (entry.mode === "workflow") return normalizeWorkflowDispatcher(id, entry, inputs, at, path);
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
 * chooses any of it: a step can only pick a wait within these, finish, or stop for review.
 */
function normalizeWorkflowDispatcher(id, entry, inputs, at, path) {
	for (const key of ["decide", "would", "limits"]) if (entry[key] !== undefined) throw configError(`${at}: ${key} belongs to mode "shadow"; a workflow states its own in workflow: ${path}`);
	const w = entry.workflow;
	const L = WORKFLOW_LIMITS;
	if (!plain(w) || Object.keys(w).some((k) => !["step", "wake", "checkpoint", "limits"].includes(k))) throw configError(`${at}: workflow must be { step, wake, checkpoint, limits }: ${path}`);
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
	if (!plain(wake) || Object.keys(wake).some((k) => !["minMinutes", "maxMinutes", "events"].includes(k))) throw configError(`${at}: workflow.wake must be { minMinutes, maxMinutes, events }: ${path}`);
	const minWake = wake.minMinutes ?? L.wakeMinMinutes;
	const maxWake = wake.maxMinutes ?? L.wakeMaxMinutes;
	if (!Number.isSafeInteger(minWake) || !Number.isSafeInteger(maxWake) || minWake < L.wakeMinMinutes || maxWake > L.wakeMaxMinutes || minWake > maxWake) throw configError(`${at}: workflow.wake waits ${L.wakeMinMinutes} to ${L.wakeMaxMinutes} minutes, minMinutes at most maxMinutes: ${path}`);
	const events = wake.events ?? [];
	if (!Array.isArray(events) || events.some((e) => typeof e !== "string" || !inputs.some((i) => i.watchRule === e)) || new Set(events).size !== events.length) throw configError(`${at}: workflow.wake.events names watch rules of this dispatcher's inputs, each once: ${path}`);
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
	return Object.freeze({
		id,
		purpose: entry.purpose,
		mode: "workflow",
		inputs: Object.freeze(inputs),
		workflow: Object.freeze({
			step: Object.freeze({ task: step.task, model: step.model, maxCostUsd: String(step.maxCostUsd), capMicros, maxTurns: turns, maxMinutes: minutes }),
			wake: Object.freeze({ minMinutes: minWake, maxMinutes: maxWake, events: Object.freeze([...events]) }),
			checkpoint: Object.freeze({ maxBytes }),
			limits: Object.freeze({ maxActive: bounded("maxActive", L.maxActive, 4), maxSteps: bounded("maxSteps", L.maxSteps, 12), maxAgeHours: bounded("maxAgeHours", L.maxAgeHours, 72), maxWakesPerHour: bounded("maxWakesPerHour", L.maxWakesPerHour, 6), maxUsdPerWorkflow: String(limits.maxUsdPerWorkflow), maxUsdPerWorkflowMicros: usdMicros }),
		}),
	});
}

/** The file version a dispatchers block needs: 17 with a workflow dispatcher (issue #789), which a #1097 loader refuses. */
export function dispatchersBlockVersion(block) {
	return plain(block) && Object.values(block).some((d) => plain(d) && d.mode === "workflow") ? 17 : 1;
}

/** The dispatchers whose inputs name a watch rule, in the block's order. */
export function dispatchersOfRule(dispatchers, ruleId) {
	return Object.values(dispatchers ?? {}).filter((dispatcher) => dispatcher.inputs.some((input) => input.watchRule === ruleId));
}
