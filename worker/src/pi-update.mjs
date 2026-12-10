/**
 * Updating a host's own pi when a person asks (issue #1293 PR 6c, `INT-HOST-REQUESTS` `pi-update`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`): `pi update --all` for the pi the worker's account runs as its own, as the worker's
 * bounded child, and what changed published for the Updates page.
 *
 * WHICH PI. The one on the worker account's PATH (`resolvePiBinary`, the pi a person on that account types), and never
 * pi-dispatch's own copy: that one is a dependency of a release and moves with a release, so where the PATH's pi is that
 * copy (its `node_modules/.bin`), or there is none, the plan refuses `no-own-pi`. Jobs never run this pi: each runs the
 * pi of its image, so an update changes no job; it changes the pi `/dispatch` and `pi-dispatch chat` start on this host,
 * and what the next Import pi packages copies.
 *
 * HOW IT RUNS. The child is that pi itself with `update --all --no-approve` (pi and every package it has; project files
 * of a folder ignored), no shell, in the account's home, with the small environment a service's npm gets
 * (`serviceNpmEnv`: the path, the home, the temp folder, the proxies, the registry and its CA) and the account's pi
 * folder where the worker names one. So no token of the deployment reaches it, and neither does a
 * `PI_SELF_UPDATE_COMMAND` from the worker's environment (a person's own `selfUpdateCommand` in their pi settings still
 * holds: it is their pi). Ten minutes at most, one at a time, and under the deployment's setup lock from the apply until
 * it ends (`host-operations.mjs`), so it never runs beside an upgrade or a setup step.
 *
 * WHAT CHANGED. When the child ends, its pi's version is read again (an async `pi --version`, never a sync spawn on the
 * loop that renews job locks), kept as the last ending for the next plan, and published as `updates:pi-update:<host>`
 * (`updates.mjs`). Where the host looks for updates, one look runs right after, so the page's row is fresh too.
 */
import { execFile as nodeExecFile } from "node:child_process";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { resolvePiBinary } from "./chat-fork.mjs";
import { serviceNpmEnv } from "./package-stage.mjs";
import { PI_UPDATE_ARGS } from "./host-operations.mjs";
import { HOST_LIMITS } from "./setup-contract.mjs";

const VERSION_RE = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,40})?$/;
/** How long `pi --version` may take, `piVersionOf`'s bound. */
export const PI_VERSION_TIMEOUT_MS = 15_000;

/** The child's environment: a service's npm's, and the account's pi folder where the worker names one. Nothing else. */
export function piUpdateEnv(env = process.env) {
	return { ...serviceNpmEnv(env), ...(typeof env.PI_CODING_AGENT_DIR === "string" && env.PI_CODING_AGENT_DIR !== "" ? { PI_CODING_AGENT_DIR: env.PI_CODING_AGENT_DIR } : {}) };
}

/**
 * The pi this account runs as its own, its path, or null: the PATH's pi, unless it is pi-dispatch's own copy (the same
 * file, through any link, as the one `resolvePiBinary` falls back to with no PATH at all).
 */
export function ownPi({ env = process.env, resolve = resolvePiBinary, fs = nodeFs } = {}) {
	const found = resolve({ env });
	if (typeof found?.path !== "string" || found.from !== "PATH") return null;
	const bundled = resolve({ env: { PATH: "" } });
	try {
		if (typeof bundled?.path === "string" && fs.realpathSync(found.path) === fs.realpathSync(bundled.path)) return null;
	} catch {
		return null;
	}
	return found.path;
}

/** `pi --version` for that pi, asynchronously and bounded: the version, or null where it did not answer one. */
export async function piVersion(path, { env, execFile = promisify(nodeExecFile), timeoutMs = PI_VERSION_TIMEOUT_MS } = {}) {
	try {
		const { stdout } = await execFile(path, ["--version"], { env, timeout: timeoutMs, maxBuffer: 64 * 1024, windowsHide: true });
		const first = String(stdout ?? "").trim().split("\n")[0]?.trim() ?? "";
		return VERSION_RE.test(first) ? first : null;
	} catch {
		return null;
	}
}

/** How an update ended, in the closed words (`PI_UPDATE_ENDINGS`). */
export function piUpdateEnding({ code, timedOut = false, closed = false, before = null, after = null }) {
	if (closed) return "stopped";
	if (timedOut) return "timed-out";
	if (code !== 0) return "failed";
	return before !== null && after !== null && before !== after ? "updated" : "unchanged";
}

/**
 * The `piUpdate` seam `makeHostOperations` takes. `spawner` is the worker's bounded child runner (`makeDoctorSpawner`),
 * `readLook()` this host's last look record or null, `tested` the pi version pi-dispatch is tested with, `publish(record)`
 * the Valkey write, `afterUpdate()` the look run once (or nothing).
 */
export function makePiUpdate({ host, env = process.env, spawner, readLook = async () => null, tested = null, publish = async () => {}, afterUpdate = () => {}, now = Date.now, log = () => {}, home = homedir(), boundMs = HOST_LIMITS.piUpdateBoundMs, resolve = resolvePiBinary, fs = nodeFs, version = piVersion } = {}) {
	const childEnv = piUpdateEnv(env);
	let last = null;
	return {
		boundMs,
		running: () => spawner?.isRunning?.() === true,
		last: () => last,
		async survey() {
			const path = ownPi({ env, resolve, fs });
			if (path === null) return { refusal: "no-own-pi" };
			const [installed, look] = await Promise.all([version(path, { env: childEnv }), Promise.resolve().then(readLook).catch(() => null)]);
			const pi = look?.pi ?? null;
			return { path, installed, tested: VERSION_RE.test(tested ?? "") ? tested : null, newest: pi?.newest ?? null, checks: pi?.newest ? pi.checks ?? null : null, lookAt: Number.isSafeInteger(look?.at) ? look.at : null };
		},
		/** Start the child for `path`; `release` gives the setup lock back when it ends, however it ends. True where it started. */
		start({ path, installed = null }, release = () => {}) {
			let released = false;
			const giveBack = () => {
				if (released) return;
				released = true;
				try { release(); } catch { /* a lock already gone is not ours */ }
			};
			if (!spawner || spawner.isRunning?.()) {
				giveBack();
				return false;
			}
			void Promise.resolve(spawner.runOnce({
				execPath: path,
				argv: [...PI_UPDATE_ARGS],
				env: childEnv,
				cwd: home,
				timeoutMs: boundMs,
				onEnd: (end) => {
					giveBack();
					if (end?.spawned === false) return;
					void (async () => {
						const after = end?.closed ? null : await version(path, { env: childEnv });
						const state = piUpdateEnding({ ...end, before: installed, after });
						last = { at: Number(now()), state, before: installed, after: after ?? (state === "unchanged" ? installed : null) };
						if (end?.closed) return;
						log("pi_update_ended", { state, before: last.before, after: last.after });
						await Promise.resolve(publish({ v: 1, host, at: last.at, state, before: last.before, after: last.after })).catch(() => log("pi_update_unpublished", {}));
						try { afterUpdate(); } catch { /* the look runs on its own schedule anyway */ }
					})();
				},
			})).catch(() => {});
			const started = spawner.isRunning?.() === true;
			if (!started) giveBack();
			return started;
		},
	};
}
