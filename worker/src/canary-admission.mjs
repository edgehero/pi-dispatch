/**
 * What a canary's replay may use, and whether it may start now (issue #1650): the limits, the project, the pause windows and the room on
 * the machine that the ORIGINAL run's job would meet at its own pickup (index.mjs), read again before every container of the experiment.
 *
 * THE SCOPE COMES FROM THE ORIGINAL JOB, never from the replay's folder: that is a temporary one, which no row and no window names, so a
 * replay judged by it would pass every limit. Where the queue no longer holds the job and there is a limit it might fall under, the replay
 * is refused rather than counted nowhere.
 *
 * IT REFUSES AND NEVER WAITS. While a canary runs, no other job of the fleet starts (`canary-lock.mjs`), so one that waited for a window
 * to end would hold everything. The one wait there is, is for this machine's row to be written once more: a job that ended just before the
 * canary took its lease is still counted in it for a beat.
 *
 * STILL REFUSED WHOLE: a budget split over projects (an envelope here, or a fleet that has one applied), since a split's shares are
 * settled by the worker's own reconcile and a second one here could disagree with it.
 */
import { ALLOC_PLAN_KEY } from "./allocation.mjs";
import { DAEMON_FACTS_ARGS, DAEMON_FACTS_MAX_BUFFER, DAEMON_FACTS_TIMEOUT_MS, parseDaemonFacts } from "./daemon-facts.mjs";
import { admit, budgetLessReservations, computeHostBudget, misfitOf, projectBudgetRow, publishedBudget, residentReservationsOf } from "./host-budget.mjs";
import { HOST_BEAT_MS, readLiveHosts } from "./host-registry.mjs";
import { formatCpus, formatMemory, resolveJobSize } from "./job-size.mjs";
import { formatMicros } from "./money.mjs";
import { loadPauseWindows, pauseHoldOf, pauseHoldOfEverything, pauseHolds } from "./pause-windows.mjs";
import { loadProjects, memberScopeOf, projectOf } from "./projects.mjs";
import { readManifest, sandboxExpiry } from "./sandbox-store.mjs";
import { checkProjectRows, dollarCapsFor, isModelScope, loadScopedLimits, modelDollarRows, projectDollarCapsFor, scopedLedgers } from "./scoped-limits.mjs";
import { draftRepository } from "./task-draft-ref.mjs";
import { makeFindTriggerSize } from "./triggers-file.mjs";

/** A replay that may not start: `reason` a closed word (`limits`, `envelope`, `scope`, `sandbox`, `window`, `room`), the message a fixed sentence. */
export class CanaryRefusal extends Error {
	constructor(reason, message) {
		super(message);
		this.reason = reason;
	}
}
const refuse = (reason, message) => { throw new CanaryRefusal(reason, message); };

/** What is kept of the sandbox of a run, or null once it is absent or expired: a replay starts from nothing else. */
export function keptSandbox({ jobId }, { sandboxDir, sandboxRetentionHours }, at) {
	const kept = readManifest({ sandboxDir, jobId });
	return kept?.jobId === jobId && !sandboxExpiry(kept, { at, retentionHours: sandboxRetentionHours }).expired ? kept : null;
}

/**
 * The same, or a `CanaryRefusal`. The preview and the canary itself ask it of each run before anything else of that run (issue #1662): it reads one
 * local file, and a run it refuses makes room for the next (`admittedSources`).
 */
export const sandboxOf = (record, config, at) => keptSandbox(record, config, at) ?? refuse("sandbox", "canary has no source sandbox left: those of the kept runs are absent or expired; keep them longer with PI_SANDBOX_RETENTION_HOURS and run the flow again");

/** The size a record says its trigger set: the one part of a size that is lost with the job. */
const ownSize = (size) => size?.source === "trigger" && [size.memMiB, size.cpuCenti].every((n) => Number.isSafeInteger(n) && n > 0);
const minuteOf = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const sizeText = ({ memMiB, cpuCenti }) => `${formatMemory(memMiB)} of memory and ${formatCpus(cpuCenti)} CPUs`;

/**
 * `jobOf(jobId)` answers the data of the job a kept run was, or null once no queue holds it. `readFacts()` answers what Docker says of this
 * machine, for one whose worker is not running and so publishes no budget; `resting()` how many jobs wait in a paused sandbox.
 */
export function makeCanaryAdmission({ config, env, redis, jobOf, residents = null, now = Date.now, resting = () => 0, readFacts = async () => null, readHosts = readLiveHosts, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), beatWaitMs = HOST_BEAT_MS + 3_000, lookMs = 3_000 }) {
	const triggerSizeOf = makeFindTriggerSize({ triggersPath: config.triggersFile ?? "triggers.json" });

	const read = () => {
		try {
			const limits = loadScopedLimits(config), projects = loadProjects(config), windows = loadPauseWindows(config);
			checkProjectRows(limits, projects, config.scopedLimitsFile, config.projectsFile ?? null);
			return { limits, projects, windows };
		} catch { return refuse("limits", "canary cannot read this deployment's limits, projects or pause windows; run doctor"); }
	};

	/** This machine's budget and what stands in it, `{ budget, ledger, live }`; `live` where its worker says so and can say it anew. */
	const machine = async ({ alone }) => {
		const got = await readHosts(redis, { now, prune: false });
		if (got.unreachable !== undefined || got.unreadHosts?.includes(config.workerName)) refuse("room", "canary cannot read what this machine has room for; check Valkey and run it again");
		const row = got.hosts.find((h) => h.name === config.workerName);
		if (row) {
			const entries = (row.jobs ?? []).map((job) => ({ id: job.id, project: job.p ?? null, memMiB: job.m ?? 0, cpuCenti: job.c ?? 0, paused: job.w === true, orphan: job.o === true }));
			// Beside running jobs, a preview counts what stays: the canary itself asks once nothing runs.
			if (!alone) return { budget: publishedBudget(row), ledger: entries.filter((e) => e.paused || e.orphan), live: false };
			// What the row counts and does not list is counted too, as nobody's.
			const rest = (field, whole) => Math.max(0, (Number(row[field]) || 0) - entries.reduce((n, e) => n + (whole === "cpuCenti" && e.paused ? 0 : e[whole]), 0));
			return { budget: publishedBudget(row), ledger: [...entries, { id: "", project: null, memMiB: rest("usedMemMiB", "memMiB"), cpuCenti: rest("usedCpuCenti", "cpuCenti") }], live: true };
		}
		const { memory, cpus } = config.hostBudget;
		if (memory.mode === "off" && cpus.mode === "off") return { budget: { memMiB: Infinity, cpuCenti: Infinity }, ledger: [], live: false };
		if (await resting() > 0) refuse("room", "canary cannot tell what the paused sandboxes hold while this machine's worker is not running; start it and run the canary again");
		// Unknown facts leave the budget unknown, which refuses nothing: the worker's own posture (`computeHostBudget`).
		const facts = (await readFacts()) ?? {};
		return { budget: budgetLessReservations(computeHostBudget(config.hostBudget, { memTotalMiB: facts.memTotalMiB, hostCpus: facts.hostCpus }, config.jobSize), residentReservationsOf({ entries: residents, workerName: config.workerName })), ledger: [], live: false };
	};

	/** The budget the replay starts in, or a refusal that says what does not fit. */
	const roomFor = async ({ size, project, limits, alone }) => {
		const share = projectBudgetRow(limits, project).hostShare;
		for (let waited = 0; ; waited += lookMs) {
			const { budget, ledger, live } = await machine({ alone });
			const misfit = misfitOf(size, budget, share);
			if (misfit !== null) {
				const most = misfit.fit === "memory" ? `${formatMemory(misfit.fitLimit)} of memory` : `${formatCpus(misfit.fitLimit)} CPUs`;
				refuse("room", `canary has no room on this machine: a replay takes ${sizeText(size)}, and ${misfit.fitBy === "share" ? "its project's share of the machine" : "what always-on automations leave of the job budget"} is ${most}`);
			}
			if (admit({ budget, ledger, holds: [], ask: { id: "canary", project, ...size }, shareOf: () => share }).ok) return budget;
			if (!live || waited >= beatWaitMs) refuse("room", `canary has no room on this machine now: a replay takes ${sizeText(size)}, and paused sandboxes or leftover containers hold the rest; answer their questions or try again later`);
			await sleep(lookMs);
		}
	};

	/**
	 * What one container of the experiment runs under, or a `CanaryRefusal`: `{ project, size, cpuBudgetCenti, ledgers(models) }`, `ledgers`
	 * what `runJob` reserves in. `grouping` for the comparison of a question, which counts where the worker's own grouping job counts: on the
	 * source's project and the deployment, and on no repository. `alone` false for a preview, asked while jobs may run.
	 */
	return async function admissionOf(record, { grouping = false, alone = true } = {}) {
		if (config.envelopeFile || Number(await redis.exists(ALLOC_PLAN_KEY)) > 0) refuse("envelope", "canary cannot run where a budget is split over projects; it would count beside that split");
		const { limits, projects, windows } = read();
		const data = await jobOf(record.jobId);
		const source = data === null ? null : draftRepository(data) ?? data;
		const scope = source === null ? null : memberScopeOf(source);
		const known = typeof scope === "string" && scope !== "";
		if (!known && (windows.length > 0 || limits.some((row) => !isModelScope(row.scope)))) refuse("scope", "canary cannot tell which repository or folder a kept run belongs to, so not which limits it falls under; let the automation run again first");
		// With the job gone and nothing that could be its own set, its record still says where it belonged, and what size its trigger gave it.
		const project = known ? projectOf(source, projects) : projects.some((p) => p.id === record.project) ? record.project : null;
		const at = now();
		const held = known ? pauseHoldOf(windows, source, at) : null;
		const everywhere = grouping ? pauseHoldOfEverything(windows, at) : held;
		if (pauseHolds(everywhere, at)) refuse("window", `canary refused while a pause window is on, until ${minuteOf(everywhere.until)}; a canary holds every start of the fleet, so it does not wait`);
		const trigger = grouping || data === null ? {} : await triggerSizeOf(data);
		const size = data === null && !grouping && ownSize(record.size) ? record.size : resolveJobSize({ project, limits, env, trigger });
		const budget = await roomFor({ size, project, limits, alone });
		const judged = grouping || !known ? { kind: "local" } : source;
		return {
			project, size,
			...(Number.isSafeInteger(budget.cpuCenti) ? { cpuBudgetCenti: budget.cpuCenti } : {}),
			ledgers: (models) => ({ scopedLedgers: scopedLedgers(judged, limits, project), scopedDollars: dollarCapsFor(judged, limits), projectDollars: projectDollarCapsFor(limits, project), modelDollars: modelDollarRows(limits, models) }),
		};
	};
}

/** What Docker says of this machine through the canary's own runner, or null. */
export async function canaryDaemonFacts(execCommand) {
	try {
		const { stdout } = await execCommand("docker", DAEMON_FACTS_ARGS, { timeout: DAEMON_FACTS_TIMEOUT_MS, maxBuffer: DAEMON_FACTS_MAX_BUFFER });
		return parseDaemonFacts(stdout)?.facts ?? null;
	} catch { return null; }
}

const WHOSE = Object.freeze({ deployment: "the deployment's", project: "the project's", scope: "the repository's or folder's" });
/**
 * Reads `runJob`'s own log lines for the limit that refused, as words: `{ log, words() }`. The lines name the ledger and its window, which
 * the result's `reason` does not.
 */
export function limitWords() {
	let words = null;
	const capped = ({ window, cap }) => `${window} limit of ${cap} ${cap === 1 ? "run" : "runs"}`;
	const said = {
		over_scope_budget: (f) => `${f.ledger === "project" ? WHOSE.project : WHOSE.scope} ${capped(f)} is full`,
		over_budget: (f) => `the deployment's ${capped(f)} is full`,
		soft_hold: (f) => `the deployment's ${capped(f)} is nearly full and new starts are paused`,
		over_token_budget: (f) => `the deployment's day limit of ${f.cap} tokens is full`,
		over_dollar_budget: (f) => `${f.ledger === "model" ? `the model ${f.model}'s` : WHOSE[f.ledger]} ${f.window} limit of $${formatMicros(f.capMicros)} has no room for a replay of up to $${formatMicros(f.amountMicros)}`,
	};
	return { log: (event, fields) => { if (Object.hasOwn(said, event)) words = said[event](fields ?? {}); }, words: () => words };
}
