/**
 * The four plain settings a worker says of itself (issue #1632, `INT-HOST-REGISTRY-CONTRACT` `plainSettings`), so a machine's page can
 * show them for every machine: how long an idle sandbox shell stays open, how many days run records are kept, whether its jobs go
 * through the egress proxy, and whether its overlay's extensions load in jobs. What it RUNS with, as its config read them when it
 * started, and not what its `.env` says now: `restartNeeded` names a key whose line changed since.
 *
 * A CLOSED LIST, held by a test: whole numbers and on or off alone. Never a path, an address, a name, a key or anything a person
 * wrote, and no other setting joins it without that test and the contract changing. The registry's content rule (host-registry.mjs)
 * is the reason: a row is read by every console of the fleet.
 */
export const PLAIN_SETTINGS = Object.freeze({
	PI_SANDBOX_IDLE_MINUTES: Object.freeze({ kind: "count", of: (config) => config?.sandboxIdleMinutes }),
	PI_LOG_RETENTION_DAYS: Object.freeze({ kind: "count", of: (config) => config?.logRetentionDays }),
	PI_EGRESS: Object.freeze({ kind: "switch", of: (config) => config?.egress }),
	PI_GLOBAL_ALLOW_EXTENSIONS: Object.freeze({ kind: "switch", of: (config) => config?.allowGlobalExtensions }),
});

const holds = (kind, value) => (kind === "switch" ? typeof value === "boolean" : Number.isSafeInteger(value) && value >= 0);

/** A worker's own four as its row carries them, JSON, or "" where one of them is not what its config says it is. */
export function plainSettingsField(config) {
	const rows = Object.entries(PLAIN_SETTINGS).map(([key, { kind, of }]) => [key, kind, of(config)]);
	return rows.every(([, kind, value]) => holds(kind, value)) ? JSON.stringify(Object.fromEntries(rows.map(([key, , value]) => [key, value]))) : "";
}

/**
 * A row's `plainSettings`, `{ KEY: number | boolean }` of the closed list, or null: a worker from before the field, and a value
 * that is no object of these. A key it does not know is left out, and a known one off its kind is left out too, so it reads as not
 * known by itself. Takes the text of a row or the object this function gave before.
 */
export function parsePlainSettings(raw) {
	let value = raw;
	if (typeof raw === "string") {
		if (raw === "" || raw.length > 512) return null;
		try {
			value = JSON.parse(raw);
		} catch {
			return null;
		}
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const kept = Object.entries(PLAIN_SETTINGS).filter(([key, { kind }]) => Object.hasOwn(value, key) && holds(kind, value[key])).map(([key]) => [key, value[key]]);
	return kept.length === 0 ? null : Object.fromEntries(kept);
}
