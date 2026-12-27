/**
 * Which of the worker's settings changed since it started (issue #1293, `INT-HOST-REGISTRY-CONTRACT` `restartNeeded`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`): the deployment's `.env`, read as the service reads it (`deploymentServiceEnv`), once
 * at boot and again every minute, for the keys the worker reads when it starts. The registry row publishes the NAMES of
 * the keys whose line differs from the boot read, sorted, never a value and never a digest of one, so a page can say a
 * host still runs older settings and offer its restart.
 *
 * FILE TO FILE, never file to process: a secrets-manager start script (`PI_ENV_SETUP`) can set a key in the process that
 * the file does not, and comparing the process would call that key changed for as long as the worker runs. Only a value's
 * digest is kept here, in memory; the process already holds the value itself.
 *
 * Unknown is not none: a file that could not be read at boot or now publishes "" (unknown), never `[]`.
 */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { PLAIN_SETTINGS } from "./plain-settings.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";

export const RESTART_NEEDED_EVERY_MS = 60_000;

const digestOf = (v) => (typeof v === "string" ? createHash("sha256").update(v).digest("hex") : null);

/** One read of `keys` from the file alone: `{ key: digest | null }` with each line it could not vouch for as `"unread"`, or null. */
export function readFileKeys({ dir, keys, fs, platform = process.platform, uid = process.geteuid?.(), read = deploymentServiceEnv }) {
	let got;
	try {
		got = read({ env: {}, dir, keys, fs, platform, uid });
	} catch {
		return null;
	}
	if (!got || got.untrusted || got.unreadable) return null;
	const unread = new Set([...(got.unread ?? []).map((row) => row?.key), ...(got.hazardSkipped ?? [])]);
	return Object.fromEntries(keys.map((key) => [key, unread.has(key) ? "unread" : digestOf(got.env?.[key])]));
}

/** The keys whose reading differs, sorted, or null where either reading is unknown. */
export function changedKeys(boot, now) {
	if (boot === null || now === null) return null;
	return [...new Set([...Object.keys(boot), ...Object.keys(now)])].filter((key) => boot[key] !== now[key]).sort();
}

export function makeRestartNeededWatch({ read, intervalMs = RESTART_NEEDED_EVERY_MS, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
	const boot = read();
	let names = changedKeys(boot, boot);
	let timer = null;
	const tick = () => {
		names = changedKeys(boot, read());
	};
	return {
		/** The names that changed, `[]` for none, null for unknown. */
		names: () => (names === null ? null : [...names]),
		tick,
		start() {
			if (timer !== null) return;
			timer = setIntervalFn(tick, intervalMs);
			timer?.unref?.();
		},
		close() {
			if (timer !== null) clearIntervalFn(timer);
			timer = null;
		},
	};
}

/**
 * The worker's boot read (`start.mjs`): the keys the service reads that doctor judges (`SERVICE_ENV_KEYS`), the receiver's
 * own left out, `PI_HOST_REQUESTS`, and the plain settings a row says (plain-settings.mjs), whose changed line it must name. Doctor's lists are imported when the worker starts, never its checks. Null where
 * they cannot be had: the row then says unknown for as long as the worker runs.
 */
export async function bootRestartNeeded({ dir, fs = nodeFs, platform = process.platform, uid = process.geteuid?.(), intervalMs = RESTART_NEEDED_EVERY_MS } = {}) {
	try {
		const { SERVICE_ENV_KEYS, RECEIVER_SERVICE_KEYS } = await import("./doctor.mjs");
		const keys = [...new Set([...SERVICE_ENV_KEYS.filter((key) => !RECEIVER_SERVICE_KEYS.includes(key)), "PI_HOST_REQUESTS", ...Object.keys(PLAIN_SETTINGS)])];
		return makeRestartNeededWatch({ read: () => readFileKeys({ dir, keys, fs, platform, uid }), intervalMs });
	} catch {
		return null;
	}
}
