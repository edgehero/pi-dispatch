/**
 * A health target's own probe (issue #1316, `REQ-HEALTH-TARGETS`): an operator's script on the worker's host that prints one
 * number. Declared as `PI_HEALTH_PROBES=name:/absolute/path,...`, in `PI_WAIT_PROFILES`' grammar, and run as a wait profile's
 * check is (`wait-check.mjs`): the real path of an executable file, an argv array and no shell, stdin closed. Three things
 * differ, each because what it prints becomes a number on a page and a line in a forge issue:
 *
 *   - its environment is SCRUBBED to what a script needs to run at all (`PROBE_ENV`): the worker's credentials are not in it.
 *     A probe that needs a secret reads it from its own file, where a person put it;
 *   - it answers in 30 seconds and 64 KiB or it is stopped, and with it every process it started: it leads a process group of
 *     its own, which is ended whole, also when the script itself ended well and left something running;
 *   - its output is `{"value": n}`, one finite number and nothing else. Any other key, a second `value`, text around it or an
 *     exit code other than 0 is `probe-invalid`. What it printed is never kept, logged or shown.
 *
 * Its arguments are the project's id and the target's id, both of a closed character set that starts with no dash.
 */
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";

export const HEALTH_PROBE_MS = 30_000;
export const HEALTH_PROBE_BYTES = 65_536;
/** What a probe sees of the worker's environment. */
export const PROBE_ENV = Object.freeze(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "SystemRoot", "TEMP", "TMP"]);

/** `wait-check.mjs`'s probe of a path: the real file, executable, or null. */
export function realProbePath(path) {
	try {
		const real = realpathSync(path);
		const st = statSync(real);
		return st.isFile() && (st.mode & 0o111) !== 0 ? real : null;
	} catch {
		return null;
	}
}

/** The number a probe's output holds, or null for anything that is not `{"value": n}` and nothing else. */
export function probeValue(text) {
	// The grammar itself rather than JSON.parse alone, which keeps the last of two `value` keys and says nothing of it.
	if (!/^\s*\{\s*"value"\s*:\s*-?[0-9][0-9.eE+-]*\s*\}\s*$/.test(text)) return null;
	try {
		const { value } = JSON.parse(text);
		return typeof value === "number" && Number.isFinite(value) ? value : null;
	} catch {
		return null;
	}
}

/**
 * `makeProbeRunner({ probes })` -> `async (name, { project, target, signal }) => { value } | { unknown } | { aborted: true }`,
 * `unknown` one of `probe-unknown` (not declared on this host, or no executable file there), `probe-timeout` and
 * `probe-invalid`. Never throws. `aborted` is the worker stopping, which says nothing about the target. Its `has(name)` says
 * whether this host could run that probe now: declared here, and an executable file where it says.
 */
export function makeProbeRunner({ probes = {}, timeoutMs = HEALTH_PROBE_MS, maxBytes = HEALTH_PROBE_BYTES, spawnFn = spawn, realPath = realProbePath, hostEnv = process.env, killGroup = (pid) => process.kill(-pid, "SIGKILL") }) {
	const env = Object.fromEntries(PROBE_ENV.filter((key) => typeof hostEnv[key] === "string").map((key) => [key, hostEnv[key]]));
	// Asked each time, as a wait profile's path is: a script put in place later is found, and one taken away is missed.
	const pathOf = (name) => (Object.hasOwn(probes, name) ? realPath(probes[name]) : null);
	function runProbe(name, { project, target, signal } = {}) {
		const path = pathOf(name);
		if (path === null) return Promise.resolve({ unknown: "probe-unknown" });
		if (signal?.aborted) return Promise.resolve({ aborted: true });
		return new Promise((resolve) => {
			let child;
			try {
				// Detached, so the script leads a process group: ending the group ends what it started too.
				child = spawnFn(path, [project, target], { stdio: ["ignore", "pipe", "ignore"], env, shell: false, detached: true });
			} catch {
				resolve({ unknown: "probe-invalid" });
				return;
			}
			const chunks = [];
			let bytes = 0;
			let done = false;
			const finish = (result) => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				signal?.removeEventListener?.("abort", onAbort);
				// Whatever ended it, nothing the script started is left running. A group already gone is what this wants.
				try { if (Number.isSafeInteger(child.pid)) killGroup(child.pid); } catch {}
				child.stdout?.destroy?.();
				resolve(result);
			};
			const onAbort = () => finish({ aborted: true });
			const timer = setTimeout(() => finish({ unknown: "probe-timeout" }), timeoutMs);
			signal?.addEventListener?.("abort", onAbort, { once: true });
			child.on("error", () => finish({ unknown: "probe-invalid" }));
			child.stdout?.on("data", (chunk) => {
				bytes += chunk.length;
				if (bytes > maxBytes) finish({ unknown: "probe-invalid" });
				else chunks.push(chunk);
			});
			// `exit` and then what is already in the pipe: `close` would wait for a process the script left behind that holds
			// the pipe open, and call a good answer a timeout. Ending the group first lets the pipe end.
			child.on("exit", (code) => {
				if (done) return;
				if (code !== 0) return finish({ unknown: "probe-invalid" });
				try { if (Number.isSafeInteger(child.pid)) killGroup(child.pid); } catch {}
				const answer = () => {
					const value = probeValue(Buffer.concat(chunks).toString("utf8"));
					finish(value === null ? { unknown: "probe-invalid" } : { value });
				};
				if (child.stdout === null || child.stdout === undefined || child.stdout.readableEnded) answer();
				else child.stdout.once("end", answer);
			});
		});
	}
	return Object.assign(runProbe, { has: (name) => pathOf(name) !== null });
}
