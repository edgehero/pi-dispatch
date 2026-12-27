/**
 * A model canary run by a host's worker when a person asks (issue #1293 PR 6c, `INT-HOST-REQUESTS` `canary`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`): `pi-dispatch canary` with the person's options, as the worker's bounded child.
 *
 * THE PLAN judges, before anything is paid, what the canary itself would refuse first and can be known for free here:
 * the deployment it runs in (the local Docker venue alone, a non-root account, no budget split over projects and no
 * declared endpoints: `canary-venue`), the candidate (a pinned first-party chat model: `canary-model`),
 * the retained runs this host kept that it would replay (`canary-no-sources`), whether another canary holds the
 * deployment lease now (`canary-busy`), and for each of those runs what `canary-admission.mjs` judges (issue #1650): a
 * pause window that is on (`canary-window`), a replay this machine has no room for (`canary-room`), no run left whose sandbox
 * is kept (`canary-sandbox`, issue #1662) and none left whose repository is still known (`canary-scope`); a run without either
 * makes room for the next. What is left (the job image's capabilities, the provider key, a full
 * limit, a queue that is paused or running jobs) the canary judges itself, and its ending says which.
 *
 * THE CHILD is the worker's own CLI (`process.execPath cli.mjs canary ... --json`), started by the spawner every child of
 * the worker uses (`doctor-spawner.mjs`), bounded at 30 minutes a replay and ten more, one at a time. A worker that stops
 * or restarts, and the bound itself, end it with a SIGTERM and a grace (`CHILD_STOP_GRACE_MS`, `graceAtBound`), in which
 * the canary stops its replay's container, removes it, its proxy and network, and releases the lease
 * (`CANARY_STOP_SIGNALS` in `canary-runtime.mjs`). Its ending is kept for the next plan, in closed words alone.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { admittedSources, canaryModelOk, canaryOptions, selectCanarySources } from "./canary.mjs";
import { canaryVenueOk } from "./canary-instructions.mjs";
import { CanaryRefusal, sandboxOf } from "./canary-admission.mjs";
import { canaryArgs, canaryBoundMs, canaryEnding } from "./host-operations.mjs";
import { optionalUsdMicros } from "./money.mjs";
import { recordReadable } from "./run-history.mjs";

/** How many days back the plan reads run records: the canary's own seven-day window, and one more for a record written late. */
const RECORDS_DAYS = 8;
/** A record is small; one larger is no record this reads, as the runtime does not. */
const RECORD_MAX_BYTES = 256 * 1024;
/** How long the lease read may take. */
const BUSY_TIMEOUT_MS = 2_000;
/** How long judging every source may take, inside the 10 s a person waits for a plan. */
const ADMISSION_TIMEOUT_MS = 5_000;
/** What a preview says of a replay that may not start; a reason not here is a deployment that did not answer. */
const REFUSAL_OF = Object.freeze({ window: "canary-window", room: "canary-room", scope: "canary-scope", sandbox: "canary-sandbox", envelope: "canary-venue" });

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
 * `busy()` reads the deployment lease (`readBusy`), `deploymentCapUsd()` the per-job cap the settings give now, and
 * `admissionFor()` gives one plan its `admissionOf(record, { alone: false })` (`makeCanaryAdmission`'s, throwing a `CanaryRefusal`): one a plan,
 * since it may ask of a hundred runs whether a queue still holds their job, and finding the queues reads every key of the store. `sandbox(record, at)`
 * throws one too, for a run whose sandbox this host no longer keeps.
 */
export function makeCanaryRuns({ spawner, cliPath, config, env = process.env, busy = async () => false, deploymentCapUsd = () => null, admissionFor, sandbox = (record, at) => sandboxOf(record, config, at), records = null, now = Date.now, log = () => {}, uid = process.getuid?.() } = {}) {
	// No default: one that lets everything pass would promise a canary the command then refuses.
	if (typeof admissionFor !== "function") throw new TypeError("a canary's plan needs admissionFor");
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
			const records = read(), at = Number(now());
			if (selectCanarySources(records, options, { now: at }).length === 0) return { refusal: "canary-no-sources" };
			if (await within(busy(), BUSY_TIMEOUT_MS)) return { refusal: "canary-busy" };
			let found;
			try {
				const admissionOf = admissionFor();
				found = (await within(admittedSources(records, options, { now: at, judge: async (source) => { sandbox(source, at); await admissionOf(source, { alone: false }); } }), ADMISSION_TIMEOUT_MS)).length;
			} catch (error) {
				if (error instanceof CanaryRefusal && Object.hasOwn(REFUSAL_OF, error.reason)) return { refusal: REFUSAL_OF[error.reason] };
				throw error;
			}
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
