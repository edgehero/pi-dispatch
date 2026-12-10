/**
 * What a host's worker does for each host request (issue #1293, `INT-HOST-REQUESTS`): `doctor`, `worker-restart`,
 * `receiver-restart` and `egress-start`, each a `plan` (a pure observation, with a 64-hex digest of what it saw and would
 * do) and an `apply` bound to that digest (refused `plan-stale` when the host's fresh plan differs). Every dependency is
 * injected, so the consumer's tests run on fakes; `start.mjs` wires the real ones.
 *
 *   doctor            the worker's own `doctor --publish` child (`doctor-spawner.mjs`), bounded at 120 s as the scheduled
 *                     run is; one at a time, so a run already going answers `unchanged`/`running`. The apply answers once
 *                     the child has started; the console reads the published result as it already does.
 *   worker-restart    `drained` (a deadline of 1 to 240 minutes) or `now`. Refused `not-managed` unless a service manager
 *                     runs this worker (`PI_SERVICE_MANAGED=1`, set by the shipped units), since nothing would start it
 *                     again. The apply answers `applied` with `restart-scheduled` FIRST, so the answer is in the job's
 *                     return value, and the restart (`worker-restart.mjs`) runs after it. A second while one is under way
 *                     answers `unchanged`/`restarting`.
 *   receiver-restart  the setup child's receiver path (`service.mjs` `planServiceSetup`/`runService`), in this process: the
 *                     receiver's user service restarted through its manager, refused where none is installed here.
 *   egress-start      `setup-egress.mjs`'s start-only path, its locality checks included.
 *   env-set           a `remote` key of this host's `.env` set (`host-env-ops.mjs`, `INT-ENV-REGISTRY`), then the restart
 *   env-unset         the person chose for the services that read it: `drained` (this worker once its jobs finish, at
 *                     most 30 minutes), `now`, or `later` (the registry row's `restartNeeded` says it until then). The
 *                     receiver is restarted at once either way, through the receiver path above.
 *   overlay-set       one `KNOWN_KEYS` setting of this host's settings.json, which the worker reads at each job's start:
 *   overlay-unset     no restart.
 *
 * The two that change the host's services take the deployment's setup lock (`setup-lock.mjs`), so they and the console's
 * own setup child never act at once.
 */
import { createHash, randomBytes } from "node:crypto";
import { HOST_ENV_OPERATIONS, HOST_LIMITS, HOST_OPERATIONS, HOST_OVERLAY_OPERATIONS } from "./setup-contract.mjs";
import { envDigestInputs, envFacts, planEnvChange, planOverlayChange, writeEnvChange, writeOverlayChange } from "./host-env-ops.mjs";
import { EXIT_WORKER_RESTART } from "./exit-code.mjs";
import { publishedJobId } from "./live-jobs.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
/** The service manager this platform's shipped unit names. */
export const managerOf = (platform) => (platform === "linux" ? "systemd" : platform === "darwin" ? "launchd" : platform === "win32" ? "nssm" : null);

export function makeHostOperations({
	host,
	// `() => spawner | null`, the worker's doctor spawner: `{ isRunning(), runOnce() }`. Read late, since it is built after the consumer.
	doctor = () => null,
	doctorBoundMs = 120_000,
	doctorEveryHours = null,
	// `async () => ({ at, byWorker }) | null`: this host's newest published doctor result, for the plan's words alone.
	readLastDoctor = async () => null,
	// `{ underWay(), schedule({ mode, deadlineMs }) }` (`worker-restart.mjs`).
	restart = null,
	// `() => [{ id, at }]`: the jobs this worker runs now (`makeRunningJobs`).
	runningJobs = () => [],
	managed = false,
	platform = process.platform,
	// `{ plan(), apply(planned) }` for the receiver's user service; null where this host cannot (`receiverOps` below).
	receiver = null,
	// `{ plan(), apply(plan) }` for the egress proxy's start-only path (`egressOps` below).
	egress = null,
	// `() => { release() } | { refusal }`: the deployment's setup lock, for the two that change a service.
	lock = () => ({ release() {} }),
	// This process's boot identity, made once per worker process (one `makeHostOperations` per boot), bound into the
	// restart plan's digest: a preview taken before a restart, or another person's apply still queued behind one, is
	// refused `plan-stale` by the fresh worker rather than restarting it again (security review of #1293).
	bootId = randomBytes(16).toString("hex"),
	// Issue #1293 (PR 4): this host's `.env` and settings overlay, `{ dir, fs, uid, platform, processEnv, bootCheck }` and
	// `() => path`; null where this worker changes neither (the env operations then answer `unsupported`).
	envFile = null,
	settingsPath = null,
	now = Date.now,
} = {}) {
	const manager = managed ? managerOf(platform) : null;

	async function doctorPlan() {
		const spawner = doctor();
		if (!spawner) return refused("unavailable");
		let last = null;
		try { last = await readLastDoctor(); } catch { last = null; }
		const plan = { boundSec: Math.round(doctorBoundMs / 1000), running: spawner.isRunning() === true, lastAt: Number.isSafeInteger(last?.at) ? last.at : null, lastByWorker: typeof last?.byWorker === "boolean" ? last.byWorker : null, everyHours: Number.isSafeInteger(doctorEveryHours) && doctorEveryHours >= 0 ? doctorEveryHours : null };
		// What it would do, never when it last ran: a scheduled run finishing between the preview and the confirm changes
		// nothing the person agreed to.
		return { spawner, plan, digest: hash({ op: "doctor", host, args: ["doctor", "--publish"], boundMs: doctorBoundMs }) };
	}

	function restartPlan(input) {
		const at = Number(now());
		// EVERY running job counts (security review of #1293: one whose id is off the list's charset was neither listed,
		// counted nor bound, so a preview could say nothing is interrupted while it was). Its id is published as the
		// registry row publishes one (`publishedJobId`: itself where safe to show, else its digest), and the digest binds
		// the ids themselves; an entry with no id at all is still counted, by its pickup.
		const all = (runningJobs() ?? []).filter((j) => j !== null && typeof j === "object");
		const rows = all.map((j, i) => ({ id: publishedJobId(j.id) ?? `unnamed-${i + 1}`, raw: typeof j.id === "string" ? j.id : null, ageSec: Number.isSafeInteger(j.at) ? Math.max(0, Math.floor((at - j.at) / 1000)) : 0 })).sort((a, b) => b.ageSec - a.ageSec || a.id.localeCompare(b.id));
		const jobs = rows.slice(0, HOST_LIMITS.jobsListed).map(({ id, ageSec }) => ({ id, ageSec }));
		const plan = { mode: input.mode, deadlineMin: input.mode === "drained" ? input.deadlineMin : null, managed: managed === true, manager, jobs, jobsMore: rows.length - jobs.length, underWay: restart?.underWay?.() === true, exitCode: EXIT_WORKER_RESTART };
		// A restart now interrupts what runs, so its digest binds which jobs those are; a drained one waits for whatever runs.
		// Both bind this process's boot identity, so only the process the person previewed is restarted.
		const digest = hash({ op: "worker-restart", host, bootId, mode: plan.mode, deadlineMin: plan.deadlineMin, managed: plan.managed, manager, exitCode: EXIT_WORKER_RESTART, ...(plan.mode === "now" ? { jobs: rows.map((j) => j.raw ?? j.id).sort(), count: rows.length } : {}) });
		return { plan, digest };
	}

	async function receiverPlan() {
		if (!receiver) return refused("unsupported");
		const planned = await receiver.plan();
		if (!planned || typeof planned !== "object") return refused("unavailable");
		if (planned.refusal === "missing-service" || planned.refusal === "missing-receiver") return refused(planned.refusal, { plan: { installed: false, running: false, manager: managerOf(platform) } });
		if (planned.refusal) return refused(planned.refusal);
		return { planned, plan: { installed: true, running: planned.active === true, manager: managerOf(platform) }, digest: hash({ op: "receiver-restart", host, unit: planned }) };
	}

	async function egressPlan() {
		if (!egress) return refused("unsupported");
		const got = await egress.plan();
		if (!got || typeof got !== "object") return refused("unavailable");
		if (got.refusal) return refused(got.refusal);
		return { got, plan: { running: got.egress?.running === true, engine: got.egress?.bin === "podman" ? "podman" : "docker", effects: [...(got.effects ?? [])] }, digest: hash({ op: "egress-start", host, inputs: got.inputs ?? null }) };
	}

	/**
	 * A `.env` change's plan: the file's change (`planEnvChange`), then the restart it needs. A worker restart drained or
	 * now is refused `not-managed` where no service manager would start it again, a receiver restart where none is
	 * installed here; `later` restarts nothing, and a key read live needs none.
	 */
	async function envPlan(op, input) {
		if (!envFile) return refused("unsupported");
		const planned = planEnvChange({ op, key: input.key, value: input.value, ...envFile, origin: "queue" });
		if (planned.refusal) return refused(planned.refusal);
		const services = planned.entry.restart === "live" ? [] : planned.entry.restart.filter((s) => s === "worker" || s === "receiver");
		const mode = services.length === 0 ? "live" : input.restart;
		const worker = services.includes("worker") && (mode === "drained" || mode === "now") ? restartPlan({ mode, deadlineMin: HOST_LIMITS.envDrainedMinutes }) : null;
		const plan = { ...envFacts(planned), restart: { services, mode, deadlineMin: mode === "drained" && worker ? HOST_LIMITS.envDrainedMinutes : null, managed: managed === true, manager }, jobs: worker && mode === "now" ? worker.plan.jobs : [], jobsMore: worker && mode === "now" ? worker.plan.jobsMore : 0 };
		if (worker && !managed) return refused("not-managed", { plan });
		let receiverPlanned = null;
		if (services.includes("receiver") && (mode === "drained" || mode === "now")) {
			if (!receiver) return refused("unsupported", { plan });
			receiverPlanned = await receiver.plan();
			if (!receiverPlanned || typeof receiverPlanned !== "object") return refused("unavailable", { plan });
			if (receiverPlanned.refusal) return refused(receiverPlanned.refusal, { plan });
		}
		if (planned.unchanged) return { state: "unchanged", reason: "ready", plan };
		return { planned, receiverPlanned, worker, plan, digest: hash({ op, host, ...envDigestInputs(planned), restart: { mode, services, worker: worker?.digest ?? null, receiver: receiverPlanned } }) };
	}

	async function overlayPlan(op, input) {
		if (typeof settingsPath !== "function") return refused("unsupported");
		const planned = planOverlayChange({ op, key: input.key, value: input.value, path: settingsPath(), fs: envFile?.fs });
		if (planned.refusal) return refused(planned.refusal);
		const plan = { key: planned.key, before: { set: planned.before !== null, value: planned.before }, after: { set: planned.after !== null, value: planned.after } };
		if (planned.unchanged) return { state: "unchanged", reason: "ready", plan };
		return { planned, plan, digest: hash({ op, host, key: planned.key, path: planned.path, text: planned.read.text === null ? null : hash(planned.read.text), after: planned.after }) };
	}

	const planOf = { doctor: async () => doctorPlan(), "worker-restart": async (input) => restartPlan(input), "receiver-restart": receiverPlan, "egress-start": egressPlan, "env-set": (input) => envPlan("env-set", input), "env-unset": (input) => envPlan("env-unset", input), "overlay-set": (input) => overlayPlan("overlay-set", input), "overlay-unset": (input) => overlayPlan("overlay-unset", input) };

	return {
		async plan(op, input) {
			if (!HOST_OPERATIONS.includes(op)) return refused("unsupported");
			const got = await planOf[op](input);
			if (got.state === "refused" || got.state === "unchanged") return got;
			if (op === "worker-restart" && !got.plan.managed) return refused("not-managed", { plan: got.plan });
			if (op === "worker-restart" && got.plan.underWay) return { state: "unchanged", reason: "restarting", plan: got.plan };
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(op, input, expected) {
			if (!HOST_OPERATIONS.includes(op)) return refused("unsupported");
			const changes = op === "receiver-restart" || op === "egress-start" || HOST_ENV_OPERATIONS.includes(op) || HOST_OVERLAY_OPERATIONS.includes(op);
			const held = changes ? lock() : null;
			if (held?.refusal) return refused(held.refusal);
			try {
				const got = await planOf[op](input);
				if (got.state === "refused") return got;
				if (got.state === "unchanged" && (HOST_ENV_OPERATIONS.includes(op) || HOST_OVERLAY_OPERATIONS.includes(op))) return { state: "unchanged", reason: "ready" };
				if (op === "worker-restart") {
					if (!got.plan.managed) return refused("not-managed", { plan: got.plan });
					if (got.plan.underWay) return { state: "unchanged", reason: "restarting" };
				}
				if (got.digest !== expected) return refused("plan-stale");
				if (op === "doctor") {
					if (got.spawner.isRunning()) return { state: "unchanged", reason: "running" };
					void Promise.resolve(got.spawner.runOnce()).catch(() => {});
					return got.spawner.isRunning() ? { state: "applied", reason: "ready", effects: ["start-doctor"] } : refused("process-failed");
				}
				if (op === "worker-restart") {
					// Scheduled, never run here: the answer goes back first, and the restart takes its own time after it.
					const scheduled = restart?.schedule?.({ mode: input.mode, deadlineMs: input.mode === "drained" ? input.deadlineMin * 60_000 : 0 }) === true;
					return scheduled ? { state: "applied", reason: "ready", effects: ["restart-scheduled"] } : { state: "unchanged", reason: "restarting" };
				}
				if (HOST_OVERLAY_OPERATIONS.includes(op)) {
					const done = writeOverlayChange(got.planned, { fs: envFile?.fs });
					return { state: done.state, reason: done.reason, effects: done.state === "applied" ? ["write-settings"] : [] };
				}
				if (HOST_ENV_OPERATIONS.includes(op)) {
					const done = writeEnvChange(got.planned, envFile);
					if (done.state !== "applied") return { state: done.state, reason: done.reason, effects: [] };
					const effects = ["write-env"];
					// The receiver first, at once: it drains nothing. Then this worker's own restart, scheduled after the answer.
					if (got.receiverPlanned) {
						const back = await receiver.apply(got.receiverPlanned);
						if (back.state !== "applied") return { state: "partial", reason: back.reason === "ready" ? "process-failed" : back.reason, effects };
						effects.push("restart-receiver");
					}
					if (got.worker) {
						const mode = got.plan.restart.mode;
						// A restart already under way reads the new file when it starts, so the change takes effect anyway.
						if (restart?.schedule?.({ mode, deadlineMs: mode === "drained" ? HOST_LIMITS.envDrainedMinutes * 60_000 : 0 }) === true) effects.push("restart-scheduled");
					}
					return { state: "applied", reason: "ready", effects };
				}
				if (op === "receiver-restart") {
					const done = await receiver.apply(got.planned);
					return { state: done.state, reason: done.reason, effects: done.state === "refused" ? [] : ["restart-receiver"] };
				}
				const done = await egress.apply(got.got);
				return { state: done.state, reason: done.reason, effects: done.effects ?? [] };
			} finally {
				held?.release?.();
			}
		},
	};
}

/**
 * The receiver's user service, by the setup child's own path (`setup-host.mjs`): `planServiceSetup(["restart", "--receiver"])`
 * to plan, `runService` with that plan as `setupExpected` to apply, and a `start` plan's `active` read back after it.
 */
export function receiverOps({ serviceDeps, planService, runService }) {
	const argv = ["restart", "--receiver"];
	return {
		plan: () => planService(argv, serviceDeps),
		async apply(planned) {
			const code = await runService(argv, { ...serviceDeps, setupExpected: planned, out: () => {}, err: () => {} });
			const back = await planService(["start", "--receiver"], serviceDeps);
			if (!back?.refusal && back?.active === true) return { state: code === 0 ? "applied" : "partial", reason: code === 0 ? "ready" : "process-failed" };
			return { state: "unknown", reason: code === 0 ? "readback-unavailable" : "process-failed" };
		},
	};
}

/** The egress proxy's start-only path (`setup-egress.mjs`), with the context the setup child gives it. */
export function egressOps({ ctx, planEgress, applyEgress }) {
	return {
		plan: () => planEgress(ctx),
		apply: (plan) => applyEgress(plan, ctx),
	};
}
