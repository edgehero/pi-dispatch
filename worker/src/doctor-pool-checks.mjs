/**
 * Doctor's free key reads of random pool candidates (issue #1108, INT-OPENROUTER-KEY-READ): one read per key variable the
 * worker itself holds for a candidate whose provider has a free read, on every doctor run, and one check per read.
 *
 * Only the worker's own keys are read. A candidate whose trigger declares its provider's key in `run.secrets`
 * (`declaredKeyName`, the pickup's own rule) has its key resolved at a job's start, from a resolver doctor does not ask:
 * the Models page says "comes from run.secrets" for it, and a paid check resolves it as a job does.
 *
 * Each read's check carries the read itself as `keyRead` (doctor-results.mjs publishes it through `keyReadOf`'s
 * allowlist), so the Models page draws each candidate's line from what a host read, with `poolCheckLine`, the words this
 * file's labels use. Its level: failing where a candidate cannot run (the budget that blocks first is spent, or the
 * provider refused the key), a warning where a trigger's job cap is more than is left, or where the read gave no answer
 * this could use (a host that cannot reach the provider, a timeout, an answer of another shape), ok otherwise.
 */
import { apiKeyVariable, declaredKeyName } from "./provider-key.mjs";
import { KEY_READ_PROVIDERS, budgetWord, usd, utcWhen } from "./model-pool-checks.mjs";

const names = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/**
 * The checks, from doctor's model subjects (`modelSubjects`: each random candidate is one, with its trigger, its cap and
 * its trigger's secret names). `candidatesOf(provider)` is pi's key variable list (`providerKeyCandidates`), `forwardEnv`
 * the PI_FORWARD_ENV names, `keyOf(name)` the worker's own value for a variable (the service environment), and
 * `read(provider, key)` the read (`readOpenRouterKey` through doctor's seam), which answers null where no read was made.
 */
export async function poolKeyReadChecks(subjects, { candidatesOf = () => [], forwardEnv = [], keyOf = () => undefined, read } = {}) {
	const byKey = new Map();
	// Issue #1108: the candidates no free read can speak for, named once, with the paid check that can.
	const unread = [...new Set(subjects.filter((s) => s?.random === true && s.main && !KEY_READ_PROVIDERS.includes(s.main.provider)).map((s) => `${s.main.provider}/${s.main.id}`))];
	for (const subject of subjects) {
		if (subject?.random !== true || !KEY_READ_PROVIDERS.includes(subject.main?.provider)) continue;
		const provider = subject.main.provider;
		const job = { provider, secrets: Object.fromEntries((subject.secretNames ?? []).map((n) => [n, true])), secretFiles: Object.fromEntries((subject.secretFileNames ?? []).map((n) => [n, true])) };
		if (declaredKeyName(job, { forwardEnv, candidatesOf }) !== null) continue;
		const name = apiKeyVariable(candidatesOf(provider));
		if (typeof name !== "string") continue;
		const entry = byKey.get(name) ?? { provider, users: [] };
		entry.users.push({ trigger: subject.trigger, ref: `${provider}/${subject.main.id}`, cap: subject.cap });
		byKey.set(name, entry);
	}
	const checks = [];
	for (const [name, { provider, users }] of byKey) {
		const key = keyOf(name);
		// No key in the worker's own environment: the provider credential lines already say so, and nothing is read.
		if (typeof key !== "string" || key === "") continue;
		const result = await read(provider, key);
		if (!result) continue;
		checks.push(keyReadCheck(name, provider, result, users));
	}
	if (unread.length > 0) checks.push({ ok: true, label: `Random pool candidates with no free read: ${names(unread)}. Check them from Models, or here with pi-dispatch doctor --check-pools --cap-usd <amount>, one short paid call each` });
	return checks;
}

function keyReadCheck(name, provider, result, users) {
	const keyRead = { provider, key: name, ...result };
	const triggers = [...new Set(users.map((u) => u.trigger))];
	const refs = [...new Set(users.map((u) => u.ref))];
	const where = `${names(triggers)} pool${triggers.length === 1 ? "" : "s"}`;
	const base = { keyRead };
	if (result.state === "read-failed") {
		return { ...base, ok: false, warn: true, label: `Could not read the budget of ${name} from OpenRouter (${result.why}${result.status ? ` ${result.status}` : ""}), so whether ${names(refs)} in ${where} can run is not known`, fix: "check that this host reaches openrouter.ai over HTTPS; nothing was changed, and the next doctor run reads it again" };
	}
	if (result.state === "key-refused") {
		return { ...base, ok: false, label: `${where}: ${names(refs)} cannot run. OpenRouter refused ${name}`, fix: `set a working ${name} in the worker's environment, or take the candidate out of the pool in the triggers file` };
	}
	if (result.unlimited === true) return { ...base, ok: true, label: `OpenRouter key ${name}: no budget applies to it, so ${names(refs)} in ${where} can run` };
	const resets = result.resetsAt === null ? "" : `, resets ${utcWhen(result.resetsAt)}`;
	if (result.remainingMicros <= 0) {
		return { ...base, ok: false, label: `${where}: ${names(refs)} cannot run. OpenRouter says ${budgetWord(result.scope)} for ${name} is spent: ${usd(result.spendMicros)} of ${usd(result.limitMicros)}${resets}`, fix: "raise the budget at OpenRouter, or take the candidate out of the pool in the triggers file; until then a run that draws it ends after one call" };
	}
	const short = users.filter((u) => Number.isSafeInteger(u.cap) && u.cap > 0 && result.remainingMicros < u.cap);
	if (short.length > 0) {
		const capped = [...new Set(short.map((u) => `${u.trigger} (${usd(u.cap)})`))];
		return { ...base, ok: false, warn: true, label: `OpenRouter says ${budgetWord(result.scope)} for ${name} has ${usd(result.remainingMicros)} of ${usd(result.limitMicros)} left${resets}: less than one job cap of ${names(capped)}`, fix: "raise the budget at OpenRouter before a run of that trigger draws the candidate" };
	}
	return { ...base, ok: true, label: `OpenRouter key ${name}: ${budgetWord(result.scope)} has ${usd(result.remainingMicros)} of ${usd(result.limitMicros)} left${resets}` };
}
