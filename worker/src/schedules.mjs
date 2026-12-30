/**
 * Select the worker's cron schedules from the unified triggers file (DES-CRON-VIA-BULLMQ-SCHEDULER,
 * issue #20). The worker owns exactly the `on.type:"cron"` entries; the receiver owns the webhook types.
 * The shared validator (`triggers.mjs`) parses and validates the WHOLE file fail-loud -- the diagonal,
 * the `id` charset, cron field count -- so this module only selects the cron subset, checks that each
 * `run.folder` exists on disk (the one fs-dependent check the pure validator cannot make), and normalizes
 * to the shape the caller hands to BullMQ's `upsertJobScheduler` (`schedulerId`, `name`, `pattern`, and
 * the `data`/`opts` job template).
 *
 * Fail-loud, like config.mjs: a misconfigured triggers file makes the worker refuse to start with a clear
 * message rather than upserting a broken scheduler that silently never fires. Every load-time rejection is
 * a `configError` so the CLI/entry prints it cleanly and exits non-zero.
 */

import { existsSync as fsExistsSync, readFileSync as fsReadFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { configError } from "./config.mjs";
import { triggerCapAboveDeployment } from "./money.mjs";
import { asWritten, entriesAsWritten, isCronForgeEntry, isOff, parseTriggers, triggerAt } from "./triggers.mjs";
import { withJobDataVersion } from "./job-data-version.mjs";
import { LOCAL_JOB_KEPT_COMPLETED_S, LOCAL_JOB_KEPT_FAILED_S, finishedJobKept } from "./retention.mjs";
import { localRunData } from "./local-job.mjs";
import { askedLogins } from "./login-choice.mjs";
import { askedOnlyLogins } from "./login-limits.mjs";

/**
 * Parse, validate, and select the cron schedules from the triggers file named by `config.triggersFile`.
 * Returns `[]` when cron is disabled (`triggersFile` null/absent) -- a worker with no cron triggers is a
 * valid deployment. `readFileSync`/`existsSync` are injectable so tests exercise the full path with no
 * real filesystem.
 */
export function loadSchedules(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync, fleet = false, dataVersions = {} } = {}) {
	const path = config.triggersFile;
	if (path === null || path === undefined) return []; // cron disabled

	if (!existsSync(path)) {
		throw configError(`triggers file does not exist: ${path}`);
	}

	const triggers = parseTriggers(readFileSync(path, "utf8"), path);
	// Issue #501: a trigger's run.maxCostUsd above this deployment's PI_MAX_COST_USD refuses the file, at boot
	// (an operator is present) and on a live reload (the running schedules are kept). Every kind is checked,
	// not only cron: the worker runs the forge jobs too, and this is the one load it does of the file. Here and
	// not in parseTriggers, which is pure and shared with the receiver, which never sees the worker's env. The
	// job itself runs under the smaller of the two whatever this finds (effectiveJobOf), so this is the loud
	// half, never the only one. Env only: an overlay cap can change between jobs and is applied per job.
	// An automation that is off too (issue #1359): what would be refused when it is switched on is refused while it is off.
	const above = triggerCapAboveDeployment(entriesAsWritten(triggers), config.maxCostUsd);
	if (above !== -1) {
		throw configError(`${triggerAt(above)}: run.maxCostUsd is above this deployment's PI_MAX_COST_USD. A trigger can only narrow the per-job cost cap, so lower it or remove it (${path})`);
	}

	// One that is off is no schedule here (issue #1359), so the reconcile takes its scheduler away with the run it had next. Its
	// folder is not looked for either: a folder that is gone is a reason to switch its schedule off, never to refuse the boot.
	return triggers.filter((t) => t.on.type === "cron").map((t) => normalizeCronSchedule(t, path, existsSync, fleet, dataVersions, config.workerNameDeclared ? config.workerName : null));
}

/**
 * The schedule `id` as `loadSchedules` would give it were it on, or null where no schedule that is OFF has that id (issue
 * #1359). For a run a person dated before the schedule was switched off (issue #1126): it is in line, so at its date it
 * still finds the trigger it was fired from. Throws what the loader throws; the caller then goes on with the run as queued.
 */
export function offScheduleOf(config, id, { readFileSync = fsReadFileSync, existsSync = fsExistsSync, fleet = false, dataVersions = {} } = {}) {
	const path = config.triggersFile;
	if (path === null || path === undefined) return null;
	const entry = parseTriggers(readFileSync(path, "utf8"), path).find((t) => isOff(t) && t.written.on.type === "cron" && t.written.on.id === id);
	return entry === undefined ? null : normalizeCronSchedule(entry.written, path, existsSync, fleet, dataVersions, config.workerNameDeclared ? config.workerName : null);
}

/** The ids of the schedules this host's file has switched off (issue #1359), by the file alone. Throws what the loader throws. */
export function offScheduleIds(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync } = {}) {
	const path = config.triggersFile;
	if (path === null || path === undefined || !existsSync(path)) return [];
	return parseTriggers(readFileSync(path, "utf8"), path).filter(isOff).map(asWritten).filter((t) => t.on.type === "cron").map((t) => t.on.id);
}

/**
 * The projects whose roadmap schedule is switched off in this host's file (issue #1359): `{ here, all }`, `all` by the file
 * alone and `here` those this host would serve, so one host of a fleet answers for each. A project another schedule still
 * keeps is in neither. Throws what the loader throws.
 */
export function offRoadmapsOf(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync, fleet = false } = {}) {
	const path = config.triggersFile;
	if (path === null || path === undefined || !existsSync(path)) return { here: [], all: [] };
	const triggers = parseTriggers(readFileSync(path, "utf8"), path);
	const projectOf = (t) => (t.on.type === "cron" ? t.run.roadmap?.project : undefined);
	const kept = new Set(triggers.map(projectOf).filter(Boolean));
	const off = triggers.filter(isOff).map(asWritten).filter((t) => projectOf(t) !== undefined && !kept.has(projectOf(t)));
	const mine = off.filter((t) => cronPlacement(t.run, { existsSync, fleet, workerName: config.workerNameDeclared ? config.workerName : null }) !== "elsewhere");
	return { here: [...new Set(mine.map(projectOf))], all: [...new Set(off.map(projectOf))] };
}

/** `offRoadmapsOf` as the file says now; a file that does not load keeps the last good answer, as the schedules are kept. */
export function makeRestingRoadmaps(config, io = {}) {
	let last = { here: [], all: [] };
	return () => {
		try {
			last = offRoadmapsOf(config, { fleet: config.workerNameDeclared === true, ...io });
		} catch {}
		return last;
	};
}

/**
 * The cron set AS AUTHORED, before any placement decision (issue #57).
 *
 * This is the object two hosts have to agree about, and it is deliberately not `loadSchedules`'s output.
 * That function resolves PLACEMENT -- it replaces every trigger whose folder is on another machine with
 * a stub -- so its result differs per host BY CONSTRUCTION. Fingerprinting it would make every correctly
 * configured fleet refuse itself forever: mini1 owns `/a`, mini2 owns `/b`, their sets never match, and
 * neither ever reconciles again. What they share is the FILE, so the file is what gets hashed.
 *
 * Pure and fs-free apart from the read: no `existsSync`, because existence is exactly the question that
 * makes two honest hosts differ.
 *
 * A schedule that is switched off is not in it (issue #1359), so a host whose file has it off disagrees with one whose file
 * has it on, and neither installs nor removes a schedule until the two files say the same (`reconcileGated`).
 */
export function authoredCron(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync } = {}) {
	const path = config.triggersFile;
	if (path === null || path === undefined) return null; // cron disabled: no opinion at all (see cronFingerprint)
	if (!existsSync(path)) return null;
	try {
		return parseTriggers(readFileSync(path, "utf8"), path)
			.filter((t) => t.on.type === "cron")
			.map((t) => ({ schedulerId: t.on.id, pattern: t.on.pattern, run: t.run }));
	} catch {
		// A file this host cannot parse is not an opinion about what should be scheduled. It refuses boot
		// elsewhere and keeps last-good on reload; here it must not become a fingerprint that disagrees
		// with every peer.
		return null;
	}
}

/**
 * The host paths a job container can see (issue #504 part B), for `envelopeInsideJobPaths`: every local trigger's
 * `run.folder` and every trigger's `run.skillsDir` in the triggers file, the `PI_DISPATCH_RUN_ROOTS` roots and
 * `PI_GLOBAL_PI_DIR`. Read from the FILE, not from this host's served schedules: a folder another host serves today may
 * be this host's after an edit, and the check costs nothing to be wide. Throws when the triggers file does not parse.
 */
export function envelopeJobPaths(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync } = {}) {
	// Keep the internal key for existing containment readers; event commands expose their folder too (#911).
	const out = { cronFolders: [], runRoots: [...(config.dispatchRunRoots ?? [])], skillsDirs: [], globalPiDir: config.globalPiDir ?? null };
	const path = config.triggersFile;
	if (path === null || path === undefined || !existsSync(path)) return out;
	// Off ones too (issue #1359): their jobs still in line mount these folders, and switching one on needs no restart.
	for (const t of entriesAsWritten(parseTriggers(readFileSync(path, "utf8"), path))) {
		if (t?.run?.kind === "local" && typeof t.run.folder === "string") out.cronFolders.push(t.run.folder);
		if (typeof t?.run?.skillsDir === "string") out.skillsDirs.push(t.run.skillsDir);
	}
	return out;
}

/**
 * Split a schedule set into the triggers THIS host serves and the ones it does not (issue #57).
 *
 * `loadSchedules` already refused everything a pure validator could refuse and everything the filesystem
 * could answer for a trigger this host owns. What is left is the third question, and it is the one Gap 2
 * is about: a folder that is not here is not necessarily a mistake, it may simply be another machine's.
 *
 * Exported so the split is testable without an fs, and so a caller can report what it will not be running.
 */
export function servedSchedules(schedules) {
	const served = [];
	const unserved = [];
	for (const s of schedules) (s.unserved ? unserved : served).push(s);
	return { served, unserved };
}

/**
 * WHERE a cron trigger runs, from this host's point of view (issue #57): an explicit owner is judged first (#911),
 * then `"here"` when its folder exists on this
 * machine, `"elsewhere"` when it does not and this host is on a fleet (another machine's folder, not scheduled here),
 * and `"refused"` when it does not and this host is alone (a typo the worker refuses to boot on). The rule and its
 * reasons are `normalizeCronSchedule`'s, below, which is its first caller. Exported so `pi-dispatch doctor` asks the
 * same question the same way (issue #433) rather than keeping a copy that could drift.
 */
export function cronPlacement(run, { existsSync = fsExistsSync, fleet = false, workerName = null } = {}) {
	// The reviewed owner wins over filesystem coincidence: the same path can exist on two hosts.
	if (run.worker !== undefined && run.worker !== workerName) return "elsewhere";
	// Issue #834: a cron run on a repository has no folder to be placed by. Alone, this host runs it; on a fleet its owner
	// is `run.worker`, and without one every host would schedule it and each tick would run once per host.
	if (run.kind !== "local") return run.worker !== undefined || !fleet ? "here" : "refused";
	if (existsSync(run.folder)) return "here";
	if (run.worker !== undefined) return "refused";
	return fleet ? "elsewhere" : "refused";
}

function normalizeCronSchedule({ on, run }, path, existsSync, fleet, dataVersions = {}, workerName = null) {
	// The pure validator already guaranteed a non-empty, `:`-free, charset-valid, unique id and a
	// well-formed pattern; folder existence is the one fs-dependent check it deferred to here. An explicit
	// owner is judged before it, so an offline owner is not replaced by another host with the same path.
	//
	// ON A FLEET THAT IS THE WRONG QUESTION. `INT-TRIGGERS-FILE-CONTRACT` splits this as "type here,
	// reality where it can be known", and issue #57 adds a third level: PLACEMENT, where the fleet is
	// known. A folder that is absent on THIS machine may simply belong to another one, and refusing the
	// worker's boot for it takes every unrelated trigger -- every forge job, every other folder -- offline
	// with it. That is the sentence #57's own acceptance forbids.
	//
	// `fleet` is `PI_WORKER_NAME` being DECLARED, deliberately, and not a registry read. Two reasons, and
	// both are failures I would otherwise have shipped. A registry read here would make a fleet-wide
	// restart into a fleet-wide boot refusal, because every host would come up seeing no peers yet. And it
	// would have to happen after the Valkey client exists, which is BELOW the four destructive boot sweeps
	// -- so a single-host deployment with one typo'd folder would reap containers, prune history and delete
	// sandboxes on every restart before refusing. Declaring a name is the operator saying "this is a
	// fleet", it is known before anything runs, and it keeps a single-host deployment byte-identical.
	const placement = cronPlacement(run, { existsSync, fleet, workerName });
	if (placement !== "here") {
		if (placement === "refused") {
			if (run.kind !== "local") throw configError(`cron trigger "${on.id}": a cron run on a repository must name its run.worker on a fleet, or every host would run each tick (${path})`);
			throw configError(`cron trigger "${on.id}": run.folder does not exist: ${run.folder} (${path})`);
		}
		// Not mine. Its skillsDir is not my business either: `isAbsolute` is OS-dependent, and judging
		// another host's path on my platform is the exact mistake the shared validator refuses to make.
		return { schedulerId: on.id, unserved: run.worker !== undefined && run.worker !== workerName ? "worker-mismatch" : "folder-absent" };
	}

	// `run.skillsDir` gets the same treatment, and for the same reason (REQ-PER-TRIGGER-SKILLS): the pure
	// validator cannot check a host path, because the RECEIVER parses the same file and may run on another
	// machine entirely. Absoluteness is checked here rather than there for a second reason -- `isAbsolute`
	// is OS-dependent, so a shared check would let a Windows worker and a Linux receiver disagree about the
	// same reviewed file. A broken cron trigger refuses the worker's BOOT rather than failing at 03:00.
	if (run.skillsDir !== undefined) {
		if (!isAbsolute(run.skillsDir)) {
			throw configError(`cron trigger "${on.id}": run.skillsDir must be an absolute path: ${run.skillsDir} (${path})`);
		}
		if (!existsSync(run.skillsDir)) {
			throw configError(`cron trigger "${on.id}": run.skillsDir does not exist: ${run.skillsDir} (${path})`);
		}
	}

	// Absent provider/model/maxTurns stay absent (undefined) so the value resolves at job start against the
	// settings overlay/env, not a default frozen here (INT-CONFIG-OVERLAY-CONTRACT). data key order matches
	// queue.mjs -- the shape the processor's runJob consumes. The three per-trigger fields ride along the same
	// way and are kept adjacent: `github` (the scoped token flag), `packages` (load the operator-staged pi
	// packages) and `image` (which container image this schedule's jobs run in) -- INT-TRIGGERS-FILE-CONTRACT,
	// REQ-GLOBAL-PI-OVERLAY. `image` is a SELECTOR rather than an opt-in: absent does not mean "off", it means
	// the deployment default, resolved at job start (image-preflight.mjs). Undefined drops out at JSON
	// serialization, so an unflagged schedule stays byte-identical to today's. `trigger` is the one
	// cron-only field: it is carried into the local `/job/event.json` (INT-CONTAINER-JOB-INPUTS) so a
	// scheduled job can name its own trigger; the INT-TRIGGERS-FILE-CONTRACT byte-match acceptance is
	// amended for exactly this field.
	//
	// `command` (issue #189) is conditional like `skillsDir`, not present-and-undefined like flow/task,
	// and both spellings serve the same byte-identity: a flow trigger's stored repeatable must not grow a
	// key. A command trigger carries no flow/task at all (the validator enforces the XOR), so those two
	// keys hold undefined here and drop at JSON serialization -- the command schedule's data is exactly
	// kind/folder/command plus the shared fields.
	//
	// `portfolio` (issue #505) is conditional like `command`, so an unflagged schedule grows no key, and it rides at JOB
	// level, never inside `trigger`: `trigger` is copied verbatim into `/job/event.json`, and whether a job may send a
	// budget plan is the worker's decision to re-check against the live file, not a fact for the agent to read.
	//
	// `progress` (issue #644) only when armed, as on a forge job, so an unflagged schedule grows no key. A cron job never
	// carries `statusComment`: the loader refuses `true` there, with no issue or pull request to post on. Nor `recover`
	// (issue #645), for the same posture: the loader refuses `true` on cron, so there is no armed value to carry.
	// `steer` (issue #646) DOES ride a cron job, progress's rule: only when armed, at JOB level (never inside `trigger`,
	// which becomes /job/event.json), and never part of the repeat:<id>:<millis> id. An operator can steer a folder job.
	//
	// Stamped like every builder's (issue #761, `withJobDataVersion`): the template is what every tick of this schedule
	// stores, so a field that needs a version above 1 says so on every job, and nothing is added while none does.
	// `dataVersions` is the version rule, injectable for tests.
	// Issue #834: a cron run on a repository queues a forge job, marked `cron: true`, with the same `trigger` a local one
	// carries. Its jobs keep a local job's retention and its scheduler's id, like every cron run.
	const runData = isCronForgeEntry({ on, run }) ? cronForgeRunData(run) : localRunData(run);
	const data = withJobDataVersion({ ...runData, trigger: { id: on.id, pattern: on.pattern } }, dataVersions);
	// Retention only; the deterministic repeat:<id>:<millis> jobId supplies dedup, so no jobId here, and
	// scheduler jobs are not retried (DES-CRON-VIA-BULLMQ-SCHEDULER) so no attempts/backoff. A local job's retention, in
	// SECONDS (BullMQ's `age`), from the one place the console's re-run reads it too (retention.mjs).
	const opts = { removeOnComplete: finishedJobKept(LOCAL_JOB_KEPT_COMPLETED_S), removeOnFail: finishedJobKept(LOCAL_JOB_KEPT_FAILED_S) };

	return { schedulerId: on.id, name: runData.kind, pattern: on.pattern, data, opts };
}

/**
 * A cron run on a repository's job fields (issue #834): its forge, its repository as the job's `repo`, `cron: true`, the
 * file's flow and task, and the reviewed execution fields a forge job carries. Nothing here is event text: there is none.
 */
export function cronForgeRunData(run) {
	return {
		kind: run.kind, repo: run.repository, cron: true, flow: run.flow, task: run.task,
		// Azure DevOps names a repository by project and repository, which every Azure git API takes (azure-host.mjs
		// resolves the repository's id by name); the entry's `Project/repository` is split once, at its one slash.
		...(run.kind === "azure" && { azure: { project: run.repository.split("/")[0], repository: run.repository.split("/")[1] } }),
		provider: run.provider, model: run.model, maxTurns: run.maxTurns,
		packages: run.packages, image: run.image,
		...Object.fromEntries([
			"backend", "excludeTools", "excludeExtensions", "excludeExtensionTools", "mcp", "privateEndpoints", "locks", "thinkingLevel", "requires", "models", "fallbackModels", "auxiliaryModels", "modelSelection",
			"maxCostUsd", "maxSubscriptionUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes", "skillsDir", "secrets", "secretFiles", "secretsProfile", "secretBundle",
		].filter((key) => run[key] !== undefined).map((key) => [key, run[key]])),
		...(run.progress === true && { progress: true }),
		...(run.proposeViews === true && { proposeViews: true }),
		...(run.steer === true && { steer: true }),
		...(run.worker !== undefined && { worker: run.worker }),
		// Issue #1605: the logins it names, which place the job and never choose.
		...askedLogins(run),
		...askedOnlyLogins(run),
	};
}

/**
 * The folders the triggers file's automations mount, for the check that no resident's folder is or holds one (residents.mjs
 * `residentFolderRefusal`): every trigger's `run.folder` and `run.skillsDir`, as the file has them, on or off (issue #1359): the
 * jobs of one that is off are still in line and still mount its folder.
 */
export function triggerMounts(triggers) {
	const absolute = (f) => typeof f === "string" && f.startsWith("/");
	const written = entriesAsWritten(triggers ?? []);
	return { triggerFolders: written.map((t) => t?.run?.folder).filter(absolute), skillsDirs: written.map((t) => t?.run?.skillsDir).filter(absolute) };
}
