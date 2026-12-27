/**
 * What a machine publishes of its model relay, in its registry row (issue #1311, `INT-HOST-REGISTRY-CONTRACT` `modelRelay`): the setting,
 * whether the relay answers, what it does, and for each provider with a key there whether that key goes to it. Closed words, provider
 * names and numbers; no import that reads a file, since the console parses it too.
 */
import { MODEL_RELAY_MODES, MODEL_RELAY_SETTINGS, RELAY_PROVIDER_NAMES } from "./model-relay-contract.mjs";
import { RELAY_AGREEING_RUNS, RELAY_STAYS } from "./model-relay-record.mjs";

/**
 * `off`: this machine says so. `no-policy`: its egress policy is off, or it runs no job on Docker or Podman, so no job would use one.
 * `not-set-up`: nobody installed it. `unasked`: not asked yet. `up`, `down`, `other`: what answered on its port.
 */
export const RELAY_HOST_STATES = Object.freeze(["off", "no-policy", "not-set-up", "unasked", "up", "down", "other"]);
const PROVIDER = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RELEASE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const PROVIDERS_MAX = 32;
const FIELD_MAX = 4_096;
const whole = (n) => Number.isSafeInteger(n) && n >= 0;

/** The row's text read back, REBUILT, or null for a worker that publishes none and for anything that is not one. */
export function parseRelayField(raw) {
	let value = raw;
	if (typeof raw === "string") {
		if (raw === "" || raw.length > FIELD_MAX) return null;
		try {
			value = JSON.parse(raw);
		} catch {
			return null;
		}
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	if (!MODEL_RELAY_SETTINGS.includes(value.setting) || !RELAY_HOST_STATES.includes(value.state) || !MODEL_RELAY_MODES.includes(value.mode) || !whole(value.runs)) return null;
	const providers = Object.entries(value.providers !== null && typeof value.providers === "object" ? value.providers : {})
		.filter(([name, how]) => PROVIDER.test(name) && (how === "relay" ? RELAY_PROVIDER_NAMES.includes(name) : Object.hasOwn(RELAY_STAYS, how)))
		.sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, PROVIDERS_MAX);
	return {
		setting: value.setting, state: value.state, mode: value.mode, runs: Math.min(value.runs, RELAY_AGREEING_RUNS),
		// Whether a job of this machine waits where the relay does not answer: it was reached once, or the setting asks for it.
		due: value.due === true, jobs: whole(value.jobs) ? value.jobs : 0,
		release: typeof value.release === "string" && RELEASE.test(value.release) ? value.release : null,
		// The day the relay's count and a job's own were last apart, or null.
		apart: typeof value.apart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.apart) ? value.apart : null,
		// The provider of a job that names none.
		main: typeof value.main === "string" && PROVIDER.test(value.main) ? value.main : null,
		providers: Object.fromEntries(providers),
	};
}
export const relayField = (value) => { const parsed = parseRelayField(value); return parsed === null ? "" : JSON.stringify(parsed); };
