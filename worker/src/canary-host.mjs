/**
 * A model canary run by a host's worker when a person asks (issue #1293 PR 6c, `INT-HOST-REQUESTS` `canary`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`): `pi-dispatch canary` with the person's options, as the worker's bounded child.
 *
 * THE PLAN judges, before anything is paid, what the canary itself would refuse first and can be known for free here:
 * the deployment it runs in (the local Docker venue alone, a non-root account, no envelope, scoped limits, pause windows,
 * host budget or declared endpoints: `canary-venue`), the candidate (a pinned first-party chat model: `canary-model`),
 * the retained runs this host kept that it would replay (`canary-no-sources`), and whether another canary holds the
 * deployment lease now (`canary-busy`). What is left (the job image's capabilities, the provider key, a queue that is
 * paused or running jobs) the canary judges itself, before its first reservation, and its ending says which.
 *
 * THE CHILD is the worker's own CLI (`process.execPath cli.mjs canary ... --json`), started by the spawner every child of
 * the worker uses (`doctor-spawner.mjs`), bounded at 30 minutes a replay and ten more, one at a time. A worker that stops
 * or restarts, and the bound itself, end it with a SIGTERM and a grace (`CHILD_STOP_GRACE_MS`, `graceAtBound`), in which
 * the canary stops its replay's container, removes it, its proxy and network, and releases the lease
 * (`CANARY_STOP_SIGNALS` in `canary-runtime.mjs`). Its ending is kept for the next plan, in closed words alone.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { canaryModelOk, canaryOptions, selectCanarySources } from "./canary.mjs";
import { canaryArgs, canaryBoundMs, canaryEnding } from "./host-operations.mjs";
import { optionalUsdMicros } from "./money.mjs";
import { recordReadable } from "./run-history.mjs";

/** How many days back the plan reads run records: the canary's own seven-day window, and one more for a record written late. */
const RECORDS_DAYS = 8;
/** A record is small; one larger is no record this reads, as the runtime does not. */
const RECORD_MAX_BYTES = 256 * 1024;
/** How long the lease read may take. */
const BUSY_TIMEOUT_MS = 2_000;

/** Whether this deployment is one a canary can run in, the runtime's own refusals that need no daemon, no file of a source and no network. */
export function canaryVenueOk({ config, env = {}, uid = process.getuid?.() }) {
	if (!Array.isArray(config?.backends) || config.backends.length !== 1 || config.defaultBackend !== "local") return false;
	if (!uid) return false;
	if (config.envelopeFile || config.scopedLimitsFile || (config.pauseWindowsFile !== null && config.pauseWindowsFile !== undefined)) return false;
	if (env.PI_HOST_MEMORY_BUDGET || env.PI_HOST_CPU_BUDGET || env.PI_HOST_RESERVE_MEMORY || env.PI_HOST_RESERVE_CPUS || env.PI_MODEL_ENDPOINTS_FILE) return false;
	return true;
}

/** The run records written in the last eight days, readable by this release: what a canary picks its sources from. */
export function recentRecords(logsDir, { now = Date.now(), fs = nodeFs } = {}) {
	const since = now - RECORDS_DAYS * 86_400_000;
	const out = [];
	let names = [];
	try {
		names = fs.readdirSync(logsDir).filter((n) => /^[A-Za-z0-9._-]+\.json$/.test(n));
	} catch {
		return out;
	}
	for (const name of names) {
		try {
			const path = join(logsDir, name);
			const st = fs.lstatSync(path);
			if (!st.isFile() || st.size > RECORD_MAX_BYTES || st.mtimeMs < since) continue;
			const record = JSON.parse(fs.readFileSync(path, "utf8"));
			if (recordReadable(record)) out.push(record);
		} catch {
			// a record that does not read is not a source
		}
	}
	return out;
}

function within(promise, ms) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("did not answer")), ms);
		timer.unref?.();
		Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
	});
}

/**
 * The `canary` seam `makeHostOperations` takes. `spawner` runs the child, `config` and `env` are the worker's,
 * `busy()` reads the deployment lease (`readBusy`), `deploymentCapUsd()` the per-job cap the settings give now.
 */
export function makeCanaryRuns({ spawner, cliPath, config, env = process.env, busy = async () => false, deploymentCapUsd = () => null, records = null, now = Date.now, log = () => {}, uid = process.getuid?.() } = {}) {
	let last = null;
	const read = records ?? (() => recentRecords(config.logsDir, { now: Number(now()) }));
	return {
		running: () => spawner?.isRunning?.() === true,
		last: () => last,
		async survey(input) {
			let options;
			try {
				options = canaryOptions({ role: input.role, model: input.model, flow: input.flow, count: input.count, capUsd: input.capUsd });
			} catch {
				return { refusal: "invalid-request" };
			}
			if (!canaryVenueOk({ config, env, uid })) return { refusal: "canary-venue" };
			if (!canaryModelOk(options.model)) return { refusal: "canary-model" };
			const found = selectCanarySources(read(), options, { now: Number(now()) }).length;
			if (found === 0) return { refusal: "canary-no-sources" };
			if (await within(busy(), BUSY_TIMEOUT_MS)) return { refusal: "canary-busy" };
			let jobCap = null;
			try { jobCap = optionalUsdMicros(deploymentCapUsd(), "maxCostUsd"); } catch { jobCap = null; }
			const share = Math.floor(options.capMicros / found);
			return { capMicros: options.capMicros, sources: found, shareMicros: jobCap === null ? share : Math.min(share, jobCap) };
		},
		/** Start the child for these options; true where it started. Its ending is kept for the next plan. */
		start(input) {
			if (!spawner || spawner.isRunning?.()) return false;
			void Promise.resolve(spawner.runOnce({
				argv: [cliPath, ...canaryArgs(input)],
				timeoutMs: canaryBoundMs(input.count),
				onEnd: (end) => {
					if (end?.spawned === false) return;
					const ending = canaryEnding(end ?? {});
					last = { at: Number(now()), ...ending, role: input.role, model: input.model, flow: input.flow };
					if (!end?.closed) log("canary_ended", { state: ending.state, reason: ending.reason, code: end?.code ?? null });
				},
			})).catch(() => {});
			return spawner.isRunning?.() === true;
		},
	};
}
