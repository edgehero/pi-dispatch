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

/** The modes a dispatcher may declare. Only shadow is built: starting jobs and proposing rules come later. */
export const DISPATCHER_MODES = Object.freeze(["shadow"]);

const FIELDS = Object.freeze(["purpose", "mode", "inputs", "decide", "would", "limits"]);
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
	if (!DISPATCHER_MODES.includes(entry.mode)) throw configError(`${at}: mode must be "shadow"; starting jobs and proposing rules are not built yet: ${path}`);
	if (!Array.isArray(entry.inputs) || entry.inputs.length === 0 || entry.inputs.length > DISPATCHER_LIMITS.inputs) throw configError(`${at}: inputs must list 1 to ${DISPATCHER_LIMITS.inputs} watch rules: ${path}`);
	const seen = new Set();
	const inputs = entry.inputs.map((input, index) => {
		if (!plain(input) || Object.keys(input).join() !== "watchRule" || typeof input.watchRule !== "string") throw configError(`${at}: inputs[${index}] must be { "watchRule": "<a watch rule's on.id>" }; other inputs wait for OQ-055: ${path}`);
		if (!watchRules.has(input.watchRule)) throw configError(`${at}: inputs[${index}] names ${JSON.stringify(input.watchRule)}, which is no watch rule in this file: ${path}`);
		if (seen.has(input.watchRule)) throw configError(`${at}: inputs name ${JSON.stringify(input.watchRule)} twice: ${path}`);
		seen.add(input.watchRule);
		return Object.freeze({ watchRule: input.watchRule });
	});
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

/** The dispatchers whose inputs name a watch rule, in the block's order. */
export function dispatchersOfRule(dispatchers, ruleId) {
	return Object.values(dispatchers ?? {}).filter((dispatcher) => dispatcher.inputs.some((input) => input.watchRule === ruleId));
}
