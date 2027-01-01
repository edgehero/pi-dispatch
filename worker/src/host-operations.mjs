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
 *   overlay-set       one `HOST_SET_KEYS` setting of this host's settings.json, which the worker reads at each job's start
 *   overlay-unset     (its labels and description, issue #1321, at each beat): no restart.
 *   leftover-remove   (issue #1293 PR 6) one leftover job container by its name, or all of them: what this host's
 *                     runtimes list in the job namespace (`pi-job-`, the boot reaper's own judgement of "ours", so never a
 *                     sandbox's `pi-sandbox-` or a resident's `pi-resident-`) that no running job of this worker holds.
 *                     The apply plans again (`plan-stale` on any difference), asks once more right before each removal
 *                     whether a job took the name since, and removes it through its venue's own gone-check with `force`
 *                     (`containerGone`, the host budget's sweep for a killed client's container), each with its outcome.
 *                     The budget's sweep then gives the room back, as it does for any container that goes.
 *   import-pi         (issue #1293 PR 6) `pi-dispatch import-pi --with-packages` into the overlay this host's `.env`
 *                     names, as the worker's own bounded child (`doctor-spawner.mjs`'s idiom, one at a time). Its plan
 *                     surveys the host's pi setup (counts and names alone, never a file's text) and its digest binds
 *                     that survey, so a setup that changed since the preview is `plan-stale`; the apply answers once the
 *                     child has started.
 *   auth-login        (issue #1293 PR 6b) a subscription connection this host owns: its sign-in as a bounded session of
 *   auth-logout       the worker's own `auth login --frames` child (start, a sealed answer, cancel), its sign-out, a usage
 *   auth-usage        read and one quota trial, each `host-auth.mjs`'s plan and apply. The credentials stay in this host's
 *   auth-trial        auth store; nothing of them is in a plan, a result or a log line.
 *   mcp-login         (issue #1264) this host's sign-in to an MCP server its mcp.json names it for, and its end: the same
 *   mcp-logout        session and sealing, `host-auth.mjs`'s too.
 *   agent-login       (issue #1870) this host's sign-in to an agent that is not pi, for its jobs, and its end: the same again.
 *   agent-logout
 *   pi-update         (issue #1293 PR 6c) `pi update --all` for the pi the worker's account runs as its own (on its PATH,
 *                     never pi-dispatch's copy), as the worker's bounded child: no shell, the small environment a
 *                     service's npm gets, the account's home as its folder, ten minutes at most, one at a time, under the
 *                     deployment's setup lock from the apply until the child ends, so it never races an upgrade or a
 *                     setup step. Its plan says which pi is installed, what the host's last look found newest and
 *                     pi-dispatch's checks on it, and how the last update ended; its digest binds the pi's path and
 *                     version, so a pi that changed since the preview is `plan-stale`. The worker reads the version again
 *                     when the child ends and publishes what changed (`updates:pi-update:<host>`).
 *   canary            (issue #1293 PR 6c) `pi-dispatch canary` with the person's role, model, flow, count and cap, as the
 *                     worker's bounded child (30 minutes a replay and ten more); one at a time. Its plan judges what it
 *                     can before anything is paid: the venue, the model, the retained runs this host would replay and
 *                     whether another canary holds the deployment lease. A worker that stops or restarts ends it with a
 *                     SIGTERM and a grace (`CHILD_STOP_GRACE_MS`), in which it stops its replay's container and gives the
 *                     lease back.
 *
 * A secret's `env-set` (issue #1293 PR 5, `INT-HOST-SEAL-KEY`) is Add (its slot empty) or Replace (its slot set). Its
 * plan reads the slot and never a value, and binds the file, the mode and the restart; its apply alone carries the value,
 * sealed to this host's key and bound to the request's id, this host, the key and `env-set`. The apply plans again, opens
 * the seal (`seal-invalid` and nothing written where it does not open), judges the value as any other, writes it, and
 * zeroes its buffer. With `appHook` (WEBHOOK_SECRET, where this host holds its GitHub App's credentials) it then sets the
 * App's webhook secret to the same value before the receiver restarts; where GitHub does not take it the answer is
 * `partial`/`app-hook-failed` and nothing restarts, so the receiver goes on verifying with the secret GitHub still signs
 * with. The value is never in a plan, a result, a log line or an error.
 *   upgrade           (PR 8) `host-upgrade.mjs`: an npm install of one release's packages in this deployment folder, then
 *                     the receiver's restart and this worker's own drained restart. It takes the setup lock itself and
 *                     holds it after its answer, until the install and the restarts it starts are done.
 *   backup            (issue #1322, PR 11) `host-backup.mjs`: the deployment's own `pi-dispatch backup` into a new dated
 *   restore           folder under `PI_BACKUP_DIR`, or `restore` of a backup this host lists, as a run its service manager
 *                     keeps apart from this worker (the command stops it). While one is starting or running, every other
 *                     operation but doctor is refused `backup-running`, a second backup or restore too.
 *
 *   cron-fire         (issue #1359 row 11) Start now on a schedule this host serves, asked from another machine's console:
 *   triggers-copy     the schedule's own job queued here as `run --trigger` queues it; another machine's triggers file written
 *   resident-log      over this one's, byte for byte, where this host's loader takes it; an always-on automation's log read
 *   triggers-restore  here; and this host's own file put back after a copy. Each `host-elsewhere.mjs`'s plan and apply; the
 *                     log is read whatever else runs, as doctor is.
 *
 *   egress-lists      (issue #1416) names added to or taken out of everyone's allowlist or blocklist in this deployment folder,
 *                     and the running egress proxies told to read them, once (`egress-everyone.mjs`).
 *
 *   rename            (issue #1361) what a machine is asked to do about itself, each its module's plan and apply: another name
 *   retire            (`machine-rename.mjs`), leaving the fleet (`machine-retire.mjs`), a release's job image pulled, the end of
 *   image-pull        the worker's log, doctor's live check of one venue and the metrics timer (`machine-ops.mjs`), and the
 *   proxy-reload      egress proxy's rules read again or replaced (`machine-proxy.mjs`). Their apply carries a person's confirm
 *   proxy-rules       (`machine-contract.mjs`), judged here: this machine's name, at most two minutes old, else
 *   service-log       `not-confirmed`. While a rename or a retirement is under way every other operation but doctor and the
 *   venue-check       two logs is refused `machine-changing`.
 *   metrics-timer
 *   settings-read, bundle-try, updates-look, global-files, global-write (`machine-manage.mjs`) and forge-connect
 *                     (`forge-connect.mjs`), issue #1362: what a person manages on one machine from any console. As above.
 *
 * The two that change the host's services take the deployment's setup lock (`setup-lock.mjs`), so they and the console's
 * own setup child never act at once.
 */
import { createHash, randomBytes } from "node:crypto";
import { DISK_OPERATIONS, ELSEWHERE_OPERATIONS, HOST_ENV_OPERATIONS, HOST_LIMITS, HOST_LOGIN_OPERATIONS, HOST_OPERATIONS, HOST_OVERLAY_OPERATIONS, HOST_SECRET_MODES, MACHINE_LIMITS, MACHINE_LOOKS, MACHINE_OPERATIONS, SIGN_IN_OPERATIONS, leftoverName } from "./setup-contract.mjs";
import { envDigestInputs, envFacts, planEnvChange, planOverlayChange, writeEnvChange, writeOverlayChange } from "./host-env-ops.mjs";
import { creditSlotOf } from "./env-registry.mjs";
import { EXIT_WORKER_RESTART } from "./exit-code.mjs";
import { publishedJobId } from "./live-jobs.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { makeCreditKeys } from "./plan-credit-keys.mjs";
import { effectiveSettings } from "./runtime-settings.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
/** The service manager this platform's shipped unit names. */
export const managerOf = (platform) => (platform === "linux" ? "systemd" : platform === "darwin" ? "launchd" : platform === "win32" ? "nssm" : null);

/** The jobs a worker runs now as a plan lists them, `{ rows, jobs, jobsMore }`: `rows` every one with its own id, for a digest. */
export function runningJobRows(list, at) {
	const all = (list ?? []).filter((j) => j !== null && typeof j === "object");
	const rows = all.map((j, i) => ({ id: publishedJobId(j.id) ?? `unnamed-${i + 1}`, raw: typeof j.id === "string" ? j.id : null, ageSec: Number.isSafeInteger(j.at) ? Math.max(0, Math.floor((at - j.at) / 1000)) : 0 })).sort((a, b) => b.ageSec - a.ageSec || a.id.localeCompare(b.id));
	const jobs = rows.slice(0, HOST_LIMITS.jobsListed).map(({ id, ageSec }) => ({ id, ageSec }));
	return { rows, jobs, jobsMore: rows.length - jobs.length };
}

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
	// PR 8: `(shared) => { plan(input), apply(input, expected, { lock }) }` (`host-upgrade.mjs` `makeHostUpgrade`), built
	// once here with the restart, the receiver's planner, the running jobs and the boot identity this module holds.
	upgrade = null,
	// This process's boot identity, made once per worker process (one `makeHostOperations` per boot), bound into the
	// restart plan's digest: a preview taken before a restart, or another person's apply still queued behind one, is
	// refused `plan-stale` by the fresh worker rather than restarting it again (security review of #1293).
	bootId = randomBytes(16).toString("hex"),
	// Issue #1293 (PR 4): this host's `.env` and settings overlay, `{ dir, fs, uid, platform, processEnv, bootCheck }` and
	// `() => path`; null where this worker changes neither (the env operations then answer `unsupported`). `settingsUnder`,
	// `() => config`, is what the settings file stands over, this process's own configuration (issue #1456).
	envFile = null,
	settingsPath = null,
	settingsUnder = null,
	// Issue #1606: `(slot, value) => boolean`, whether another variable of that `.env` has the value already (plan-credit-runtime.mjs).
	creditKeyHeld = (slot, value) => makeCreditKeys(envFile).holds(slot, value),
	// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): this host's seal key, `{ keyId, open(sealed, binding) }` (`host-seal.mjs`), null
	// where it has none (a secret's set then answers `no-seal-key`); and its GitHub App's webhook secret, `{ held(),
	// setHookSecret(value) }`, null where this host holds no App.
	seal = null,
	githubApp = null,
	// Issue #1293 (PR 6): this host's leftover job containers, `{ list(), held(), remove(name, venue) }`: `list()` answers
	// `{ rows: [{ name, venue }], unread: [venue] }` (a venue that could not be listed named, never read as empty),
	// `held()` the container names a running job of this worker holds now, and `remove` its venue's answer, true (gone),
	// false (still there) or null (not known). Null where this worker removes none (`unsupported`).
	leftovers = null,
	// Issue #1293 (PR 6): the import of this host's pi setup, `{ survey(), spawner, overlayDir, boundMs }`: `survey()`
	// answers the plan's facts or `{ refusal }`, `spawner` the bounded child (`{ isRunning(), runOnce() }`), `overlayDir`
	// the folder `PI_GLOBAL_PI_DIR` names (null: `no-overlay-dir`). Null where this worker imports nothing.
	importPi = null,
	// Issue #1293 (PR 6b): a subscription connection's sign-in, sign-out, usage read and trial on this host, `{ plan(op,
	// input), apply(op, input, expected, meta) }` (`host-auth.mjs` `makeAuthOperations`); null where this worker signs no
	// connection in (each then answers `unsupported`).
	auth = null,
	// Issue #1293 (PR 6c): this host's own pi, `{ survey(), start({ path, installed }, release), running(), last(), boundMs }`:
	// `survey()` answers `{ path, installed, tested, newest, checks, lookAt }` or `{ refusal }`, `start` the bounded child
	// for that pi (true where it started) handed the setup lock's release for its end (`pi-update.mjs`), `running()` whether one runs, `last()` how the
	// last one ended or null. Null where this worker updates no pi (`unsupported`).
	piUpdate = null,
	// Issue #1293 (PR 6c): the model canary, `{ survey(input), start(input), running(), last(), boundMs(count) }`: `survey`
	// answers `{ sources, shareMicros }` or `{ refusal }` (`canary-venue`, `canary-model`, `canary-no-sources`,
	// `canary-busy`, `canary-window`, `canary-room`, `canary-scope`, `canary-sandbox`), `start` the bounded child (true where it started). Null where this worker runs none (`unsupported`).
	canary = null,
	// Issue #1322 (PR 11): `(shared) => { plan(op, input), apply(op, input, expected, meta), running() }` (`host-backup.mjs`
	// `makeHostBackup`), built once here with the running jobs, the boot identity, the lock and the two "something else
	// runs" checks this module holds. Null where this worker runs none (`unsupported`).
	backup = null,
	// Issue #1359 (row 11): work on other machines, `{ "cron-fire", "triggers-copy", "resident-log", "triggers-restore" }`, each `{ plan(input),
	// apply(input, expected) }` (`host-elsewhere.mjs`). One absent answers `unsupported`.
	elsewhere = null,
	// Issue #1605: a person's changes to this host's logins, `{ plan, apply }` (host-logins.mjs), which takes the setup lock itself.
	hostLogins = null,
	// Issue #1361: `{ plan() }`, what this machine's runs counted in the dollar windows (`counted-dollars.mjs`).
	countedDollars = null,
	// Issue #1416: everyone's egress lists on this host, `{ plan(input), apply(input, expected) }` (`egress-everyone.mjs`), which
	// takes the setup lock itself. Null where this worker changes none (`unsupported`).
	everyoneLists = null,
	// Issue #1422: this machine's own disk, `{ "disk-clean", "image-adopt" }`, each `{ plan(input), apply(input, expected) }`
	// (`host-disk.mjs`). Null answers `unsupported`.
	disk = null,
	// Issue #1361: what this machine is asked to do about itself, by operation, each `{ plan(input), apply(input, expected, meta) }`;
	// one absent answers `unsupported`. `changing()` says whether a rename or a retirement is under way here.
	machine = null,
	changing = () => false,
	now = Date.now,
} = {}) {
	const manager = managed ? managerOf(platform) : null;
	// The import of PR 6a runs the worker's own code as a child: an upgrade that replaced it under the child would leave
	// half of each. So neither starts while the other runs (`importRunning` here, `upgrading` below for the import).
	// Issue #1293 (PR 6c): the same for a model canary (the worker's own code too, for hours, and an upgrade's restart
	// would end it) and a pi update (it holds the setup lock the upgrade takes, so the plan says so before the apply
	// would refuse `setup-busy`): an upgrade is refused `running` while either runs, and each `upgrading` while one installs.
	const importRunning = () => importPi?.spawner?.isRunning?.() === true || piUpdate?.running?.() === true || canary?.running?.() === true;
	const upgrader = typeof upgrade === "function" ? upgrade({ restart, receiver, runningJobs, managed: managed === true, manager, bootId, now, importRunning }) : null;
	// Security review of PR 8: an upgrade holds the setup lock, which the worker's restart does not take, and a restart
	// (exit 75) while npm installs would have the manager stop npm with the unit and leave the lock and a half-moved tree.
	// So a restart is refused `upgrading` from the apply's answer until the upgrade's own restart is scheduled.
	const upgrading = () => upgrader?.state?.().running != null;
	// Issue #1322 (PR 11): a backup or restore stops this worker and the rest of the deployment's writers, so nothing else is
	// started beside it (`backingUp`), and it starts nothing beside an upgrade, an import, a pi update or a canary.
	const backuper = typeof backup === "function" ? backup({ runningJobs, bootId, managed: managed === true, lock, importRunning, upgrading, now }) : null;
	const backingUp = () => backuper?.running?.() === true;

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
		// One that waits in a paused sandbox (issue #1567) is interrupted by a restart now, and is not waited for by a drained one.
		const { rows, jobs } = runningJobRows((runningJobs() ?? []).filter((j) => input.mode === "now" || j?.paused !== true), at);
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
		const secret = op === "env-set" && HOST_SECRET_MODES.includes(input.mode);
		// A secret's plan reads its slot alone: the value comes sealed with the apply, and is judged there.
		if (secret && !seal) return refused("no-seal-key");
		const planned = planEnvChange({ op, key: input.key, value: secret ? null : input.value, ...envFile, origin: "queue", secret });
		if (planned.refusal) return refused(planned.refusal);
		if (secret && input.mode === "add" && planned.slotSet) return refused("key-present");
		if (secret && input.mode === "replace" && !planned.slotSet) return refused("key-missing");
		const services = planned.entry.restart === "live" ? [] : planned.entry.restart.filter((s) => s === "worker" || s === "receiver");
		const mode = services.length === 0 ? "live" : input.restart;
		const worker = services.includes("worker") && (mode === "drained" || mode === "now") ? restartPlan({ mode, deadlineMin: HOST_LIMITS.envDrainedMinutes }) : null;
		// Whether this host would set its GitHub App's webhook secret too: WEBHOOK_SECRET, where it holds the App.
		const appHook = secret && input.key === "WEBHOOK_SECRET" && githubApp?.held?.() === true;
		const plan = { ...envFacts(planned), restart: { services, mode, deadlineMin: mode === "drained" && worker ? HOST_LIMITS.envDrainedMinutes : null, managed: managed === true, manager }, jobs: worker && mode === "now" ? worker.plan.jobs : [], jobsMore: worker && mode === "now" ? worker.plan.jobsMore : 0, ...(secret ? { secret: true, mode: input.mode, appHook } : {}) };
		if (worker && !managed) return refused("not-managed", { plan });
		let receiverPlanned = null;
		if (services.includes("receiver") && (mode === "drained" || mode === "now")) {
			if (!receiver) return refused("unsupported", { plan });
			receiverPlanned = await receiver.plan();
			if (!receiverPlanned || typeof receiverPlanned !== "object") return refused("unavailable", { plan });
			if (receiverPlanned.refusal) return refused(receiverPlanned.refusal, { plan });
		}
		if (planned.unchanged) return { state: "unchanged", reason: "ready", plan };
		return { planned, receiverPlanned, worker, plan, digest: hash({ op, host, ...envDigestInputs(planned), ...(secret ? { mode: input.mode, appHook, keyId: seal.keyId } : {}), restart: { mode, services, worker: worker?.digest ?? null, receiver: receiverPlanned } }) };
	}

	/**
	 * A secret's value, opened for this request and judged as any value: `{ planned }` with the value in `planned.after`
	 * (the caller zeroes `buffer` once written), or `{ refusal }`. The seal opens only for this request's id, this host, the
	 * key and `env-set`, with this host's key id; the plan taken under the lock must still read the same file.
	 */
	function openSecret(got, input, meta) {
		// Fresh or refused: the stamp the value is sealed under is the request's own (the consumer hands it on), and one older
		// than a request's two minutes, or ahead of this host's clock past its skew, is a replay of a copied request.
		const at = Number(now());
		if (!Number.isSafeInteger(meta?.requestedAt) || at - meta.requestedAt > HOST_LIMITS.requestTtlMs || meta.requestedAt - at > HOST_LIMITS.aheadMs) return { refusal: "expired" };
		const opened = seal.open(input.sealed, { id: meta?.id, host: meta?.host, key: input.key, op: "env-set", requestedAt: meta.requestedAt });
		if (!opened?.value) return { refusal: "seal-invalid" };
		let value;
		try {
			value = opened.value.toString("utf8");
		} catch {
			opened.value.fill(0);
			return { refusal: "seal-invalid" };
		}
		const planned = planEnvChange({ op: "env-set", key: input.key, value, ...envFile, origin: "queue", secret: true });
		if (planned.refusal) return { refusal: planned.refusal, buffer: opened.value };
		// Issue #1606: a key two logins have would be spent by both, each counting only its own.
		if (creditSlotOf(input.key) !== null && creditKeyHeld(input.key, value)) return { refusal: "key-shared", buffer: opened.value };
		// The file the value is written over is the one the plan (and its digest) read, or the apply is stale.
		if (planned.read.digest !== got.planned.read.digest || hash(planned.read.identity) !== hash(got.planned.read.identity)) return { refusal: "plan-stale", buffer: opened.value };
		return { planned, buffer: opened.value };
	}

	/**
	 * `{ applies: { before, after } }` where taking a number of turns out of the file lifts the limit (issue #1456): this
	 * process's own `none` applies again, the file's two sides do not say so, and only this host knows it. Only there: a console
	 * from before it reads a plan of exactly three fields and answers this one as a host that did not answer, which is right for
	 * a lifted limit it could not name, and would stop ordinary changes if any cap that rises sent it.
	 */
	function appliesLifted(planned) {
		if (planned.key !== "maxTurns" || planned.after !== null || typeof settingsUnder !== "function") return {};
		const applied = (overlay) => String(effectiveSettings(settingsUnder(), overlay).maxTurns);
		const applies = { before: applied(planned.read.overlay), after: applied(planned.candidate) };
		return isNoLimit(applies.after) && !isNoLimit(applies.before) ? { applies } : {};
	}

	async function overlayPlan(op, input) {
		if (typeof settingsPath !== "function") return refused("unsupported");
		const planned = planOverlayChange({ op, key: input.key, value: input.value, path: settingsPath(), fs: envFile?.fs });
		if (planned.refusal) return refused(planned.refusal);
		const plan = { key: planned.key, before: { set: planned.before !== null, value: planned.before }, after: { set: planned.after !== null, value: planned.after }, ...appliesLifted(planned) };
		if (planned.unchanged) return { state: "unchanged", reason: "ready", plan };
		return { planned, plan, digest: hash({ op, host, key: planned.key, path: planned.path, text: planned.read.text === null ? null : hash(planned.read.text), after: planned.after }) };
	}

	/**
	 * The leftovers this host's runtimes list now and no running job holds: one by name (`input.name`) or all of them, at
	 * most `HOST_LIMITS.leftoversMax`, sorted by name. A name not listed is `leftover-gone` (nothing to do), or not known
	 * where a venue could not be listed; one a running job holds is `leftover-held`. The digest binds exactly the
	 * containers the apply would remove, with their venues.
	 */
	async function leftoverPlan(input) {
		if (!leftovers) return refused("unsupported");
		let listed;
		try {
			listed = await leftovers.list();
		} catch {
			return refused("unavailable");
		}
		const unread = [...new Set((Array.isArray(listed?.unread) ? listed.unread : []).filter((v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v)))].sort().slice(0, HOST_LIMITS.venuesMax);
		const seen = new Map();
		for (const row of Array.isArray(listed?.rows) ? listed.rows : []) {
			// The job namespace, anchored (`leftoverName`): a name that only contains the prefix is never ours.
			if (leftoverName(row?.name) && typeof row?.venue === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(row.venue) && !seen.has(row.name)) seen.set(row.name, { name: row.name, venue: row.venue });
		}
		const holding = heldNow();
		if (holding === null) return refused("unavailable");
		const all = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
		const free = all.filter((r) => !holding.has(r.name));
		const held = all.length - free.length;
		if (input.name !== undefined) {
			const row = seen.get(input.name) ?? null;
			const plan = { scope: "one", leftovers: row && !holding.has(row.name) ? [row] : [], more: 0, held: row && holding.has(row.name) ? 1 : 0, unread };
			if (row && holding.has(row.name)) return refused("leftover-held", { plan });
			if (!row) return unread.length > 0 ? refused("unavailable", { plan }) : { state: "unchanged", reason: "leftover-gone", plan };
			return { plan, targets: [row], digest: hash({ op: "leftover-remove", host, targets: [[row.name, row.venue]] }) };
		}
		const targets = free.slice(0, HOST_LIMITS.leftoversMax);
		const plan = { scope: "all", leftovers: targets, more: free.length - targets.length, held, unread };
		if (targets.length === 0) return unread.length > 0 ? refused("unavailable", { plan }) : { state: "unchanged", reason: "leftover-gone", plan };
		return { plan, targets, digest: hash({ op: "leftover-remove", host, targets: targets.map((r) => [r.name, r.venue]) }) };
	}

	/** The names a running job holds now, a Set, or null where that could not be read (nothing is removed then). */
	function heldNow() {
		try {
			const names = leftovers.held();
			return names instanceof Set ? names : Array.isArray(names) ? new Set(names) : null;
		} catch {
			return null;
		}
	}

	/** What the import would stage: the host's pi setup surveyed, bound into the digest with the command and its bound. */
	async function importPlan() {
		if (!importPi) return refused("unsupported");
		if (typeof importPi.overlayDir !== "string" || importPi.overlayDir === "") return refused("no-overlay-dir");
		let facts;
		try {
			facts = await importPi.survey();
		} catch {
			return refused("unavailable");
		}
		if (!facts || typeof facts !== "object") return refused("unavailable");
		if (facts.refusal) return refused(facts.refusal);
		const boundMs = Number.isSafeInteger(importPi.boundMs) && importPi.boundMs > 0 ? importPi.boundMs : HOST_LIMITS.importBoundMs;
		const plan = { boundSec: Math.round(boundMs / 1000), running: importPi.spawner?.isRunning?.() === true, models: facts.models === true, skills: facts.skills, append: facts.append === true, mcp: facts.mcp === true, extensions: facts.extensions, extensionsMore: facts.extensionsMore, blocked: facts.blocked, disabled: facts.disabled, packages: facts.packages, packagesMore: facts.packagesMore };
		const { running: _running, ...seen } = plan;
		return { plan, digest: hash({ op: "import-pi", host, args: ["import-pi", "--with-packages", "--to", importPi.overlayDir], boundMs, seen }) };
	}

	// Issue #1293 (PR 6b): the four auth operations are `host-auth.mjs`'s, plan and apply, its own digest and refusals.
	const authPlan = (op) => async (input) => (auth ? auth.plan(op, input) : refused("unsupported"));
	/** What `pi update --all` would update here: the pi this account runs, against the look's newest, bound to its path and version. */
	async function piUpdatePlan() {
		if (!piUpdate) return refused("unsupported");
		let facts;
		try {
			facts = await piUpdate.survey();
		} catch {
			return refused("unavailable");
		}
		if (!facts || typeof facts !== "object") return refused("unavailable");
		if (facts.refusal) return refused(facts.refusal);
		if (typeof facts.path !== "string" || facts.path === "") return refused("no-own-pi");
		const boundMs = Number.isSafeInteger(piUpdate.boundMs) && piUpdate.boundMs > 0 ? piUpdate.boundMs : HOST_LIMITS.piUpdateBoundMs;
		let last = null;
		try { last = piUpdate.last?.() ?? null; } catch { last = null; }
		const plan = { boundSec: Math.round(boundMs / 1000), running: piUpdate.running?.() === true, installed: facts.installed ?? null, tested: facts.tested ?? null, newest: facts.newest ?? null, checks: facts.checks ?? null, lookAt: Number.isSafeInteger(facts.lookAt) ? facts.lookAt : null, last };
		return { path: facts.path, plan, digest: hash({ op: "pi-update", host, exec: facts.path, args: PI_UPDATE_ARGS, installed: plan.installed, boundMs }) };
	}

	/** What a canary would replay here, judged before anything is paid; bound to its options and its bound. */
	async function canaryPlan(input) {
		if (!canary) return refused("unsupported");
		let facts;
		try {
			facts = await canary.survey(input);
		} catch {
			return refused("unavailable");
		}
		if (!facts || typeof facts !== "object") return refused("unavailable");
		if (facts.refusal) return refused(facts.refusal);
		const boundMs = canaryBoundMs(input.count);
		let last = null;
		try { last = canary.last?.() ?? null; } catch { last = null; }
		const plan = { role: input.role, model: input.model, flow: input.flow, count: input.count, capMicros: facts.capMicros, sources: facts.sources, shareMicros: facts.shareMicros, boundMin: Math.round(boundMs / 60_000), running: canary.running?.() === true, last };
		return { plan, digest: hash({ op: "canary", host, args: canaryArgs(input), boundMs }) };
	}

	const planOf = { "auth-login": authPlan("auth-login"), "auth-logout": authPlan("auth-logout"), "auth-usage": authPlan("auth-usage"), "auth-trial": authPlan("auth-trial"), "mcp-login": authPlan("mcp-login"), "mcp-logout": authPlan("mcp-logout"), "agent-login": authPlan("agent-login"), "agent-logout": authPlan("agent-logout"), doctor: async () => doctorPlan(), "worker-restart": async (input) => restartPlan(input), "receiver-restart": receiverPlan, "egress-start": egressPlan, "env-set": (input) => envPlan("env-set", input), "env-unset": (input) => envPlan("env-unset", input), "overlay-set": (input) => overlayPlan("overlay-set", input), "overlay-unset": (input) => overlayPlan("overlay-unset", input), "leftover-remove": leftoverPlan, "import-pi": async () => importPlan(), "pi-update": async () => piUpdatePlan(), canary: canaryPlan };

	/**
	 * Remove exactly the planned leftovers, in turn. Right before each, whether a running job took the name since the plan
	 * (a pickup's gate holds the name from its admission, so a retry of that job id is never removed under it); then the
	 * venue's own removal by its exact name. Each answers its outcome: `removed` (the runtime lists it no more), `held`
	 * (a job took it: left alone), `running` (the venue would not remove it) or `unknown` (the runtime did not answer).
	 */
	async function removeLeftovers(got) {
		const rows = [];
		for (const row of got.targets) {
			const holding = heldNow();
			if (holding === null) { rows.push({ ...row, outcome: "unknown" }); continue; }
			if (holding.has(row.name)) { rows.push({ ...row, outcome: "held" }); continue; }
			let gone = null;
			try {
				gone = await leftovers.remove(row.name, row.venue);
			} catch {
				gone = null;
			}
			rows.push({ ...row, outcome: gone === true ? "removed" : gone === false ? "running" : "unknown" });
		}
		const removed = rows.filter((r) => r.outcome === "removed").length;
		const plan = { ...got.plan, leftovers: rows };
		if (removed === rows.length) return { state: "applied", reason: "ready", effects: ["remove-leftover"], plan };
		const reason = rows.some((r) => r.outcome === "held") ? "leftover-held" : rows.some((r) => r.outcome === "unknown") ? "unavailable" : "process-failed";
		return { state: removed > 0 ? "partial" : "refused", reason, effects: removed > 0 ? ["remove-leftover"] : [], plan };
	}

	/**
	 * The update, under the deployment's setup lock from here until its child ends (an upgrade or a setup step that holds
	 * it refuses this `setup-busy`, and this holds them off): the plan again, the digest, then the child, handed the
	 * lock's release. A child that did not start gives the lock back here.
	 */
	async function applyPiUpdate(expected) {
		const held = lock();
		if (held?.refusal) return refused(held.refusal);
		let handed = false;
		try {
			const got = await piUpdatePlan();
			if (got.state === "refused") return got;
			if (got.digest !== expected) return refused("plan-stale");
			if (piUpdate.running?.() === true) return { state: "unchanged", reason: "running" };
			let started = false;
			try { started = piUpdate.start({ path: got.path, installed: got.plan.installed }, () => held?.release?.()) === true; } catch { started = false; }
			handed = started;
			return started ? { state: "applied", reason: "ready", effects: ["start-pi-update"] } : refused("process-failed");
		} finally {
			if (!handed) held?.release?.();
		}
	}

	// Issue #1361: what goes on whatever else runs here, since it changes nothing.
	const LOOKS = ["doctor", "resident-log", "counted-dollars", ...MACHINE_LOOKS];
	/** A person's confirm as an apply carries it: for this machine, and no older than a request may be. */
	const confirmed = (confirm) => {
		const at = Number(now());
		return confirm?.name === host && Number.isSafeInteger(confirm.at) && at - confirm.at <= MACHINE_LIMITS.confirmMs && confirm.at - at <= HOST_LIMITS.aheadMs;
	};
	/** Why a machine operation does not go beside what already runs here, or null. An upgrade and an import replace or run the worker's own files. */
	const besideRefusal = (op) => (MACHINE_LOOKS.includes(op) ? null : upgrading() ? "upgrading" : ["rename", "retire"].includes(op) && importRunning() ? "running" : null);

	return {
		/** Whether an upgrade asked of this process is under way (its install, its checks, its restart's scheduling). */
		upgrading: () => upgrading(),
		/** Whether a backup or restore asked of this host is starting or running now. */
		backingUp: () => backingUp(),
		/** The backup module, for the worker's minute publish of its list and its last run (`start.mjs`). */
		backups: backuper,
		async plan(op, input = {}) {
			if (!HOST_OPERATIONS.includes(op)) return refused("unsupported");
			if ((op === "backup" || op === "restore") && changing()) return refused("machine-changing");
			if (op === "backup" || op === "restore") return backuper ? backuper.plan(op, input) : refused("unsupported");
			// A log is read whatever runs here, as doctor is: it changes nothing.
			if (op === "resident-log") return elsewhere?.[op] ? elsewhere[op].plan(input) : refused("unsupported");
			// Issue #1361: what this machine's runs counted in the dollar windows, a read whatever runs here.
			if (op === "counted-dollars") return countedDollars ? countedDollars.plan() : refused("unsupported");
			if (!LOOKS.includes(op) && backingUp()) return refused("backup-running");
			if (!LOOKS.includes(op) && changing()) return refused("machine-changing");
			if (MACHINE_OPERATIONS.includes(op)) {
				const beside = besideRefusal(op);
				return beside ? refused(beside) : machine?.[op] ? machine[op].plan(input) : refused("unsupported");
			}
			// Issue #1359 (row 11): a Start now and a copy of the triggers file, each its module's plan.
			if (ELSEWHERE_OPERATIONS.includes(op)) return elsewhere?.[op] ? elsewhere[op].plan(input) : refused("unsupported");
			if (HOST_LOGIN_OPERATIONS.includes(op)) return hostLogins ? hostLogins.plan(op, input) : refused("unsupported");
			if (op === "egress-lists") return everyoneLists ? everyoneLists.plan(input) : refused("unsupported");
			if (DISK_OPERATIONS.includes(op)) return disk?.[op] ? disk[op].plan(input) : refused("unsupported");
			if (SIGN_IN_OPERATIONS.includes(op)) return planOf[op](input);
			if (op === "upgrade") return upgrader ? upgrader.plan(input) : refused("unsupported");
			if ((op === "worker-restart" || op === "import-pi" || op === "pi-update" || op === "canary") && upgrading()) return refused("upgrading");
			const got = await planOf[op](input);
			if (got.state === "refused" || got.state === "unchanged") return got;
			if ((op === "import-pi" || op === "pi-update" || op === "canary") && got.plan.running) return { state: "unchanged", reason: "running", plan: got.plan };
			if (op === "worker-restart" && !got.plan.managed) return refused("not-managed", { plan: got.plan });
			if (op === "worker-restart" && got.plan.underWay) return { state: "unchanged", reason: "restarting", plan: got.plan };
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		/** `meta` is the request's own `{ id, host, requestedAt }`, which a sealed value is bound to. */
		async apply(op, input, expected, meta = {}) {
			if (!HOST_OPERATIONS.includes(op)) return refused("unsupported");
			if ((op === "backup" || op === "restore") && changing()) return refused("machine-changing");
			if (op === "backup" || op === "restore") return backuper ? backuper.apply(op, input, expected, meta) : refused("unsupported");
			if (op === "resident-log") return elsewhere?.[op] ? elsewhere[op].apply(input, expected) : refused("unsupported");
			if (op === "counted-dollars") return refused("unsupported");
			if (!LOOKS.includes(op) && backingUp()) return refused("backup-running");
			if (!LOOKS.includes(op) && changing()) return refused("machine-changing");
			if (MACHINE_OPERATIONS.includes(op)) {
				const { confirm, ...asked } = input ?? {};
				if (!confirmed(confirm)) return refused("not-confirmed");
				const beside = besideRefusal(op);
				return beside ? refused(beside) : machine?.[op] ? machine[op].apply(asked, expected, meta) : refused("unsupported");
			}
			if (ELSEWHERE_OPERATIONS.includes(op)) return elsewhere?.[op] ? elsewhere[op].apply(input, expected) : refused("unsupported");
			if (HOST_LOGIN_OPERATIONS.includes(op)) return hostLogins ? hostLogins.apply(op, input, expected) : refused("unsupported");
			if (op === "egress-lists") return everyoneLists ? everyoneLists.apply(input, expected) : refused("unsupported");
			if (DISK_OPERATIONS.includes(op)) return disk?.[op] ? disk[op].apply(input, expected) : refused("unsupported");
			if (SIGN_IN_OPERATIONS.includes(op)) return auth ? auth.apply(op, input, expected, meta) : refused("unsupported");
			if (op === "upgrade") return upgrader ? upgrader.apply(input, expected, { lock }) : refused("unsupported");
			if ((op === "worker-restart" || op === "import-pi" || op === "pi-update" || op === "canary") && upgrading()) return refused("upgrading");
			if (op === "pi-update") return applyPiUpdate(expected);
			const changes = op === "receiver-restart" || op === "egress-start" || HOST_ENV_OPERATIONS.includes(op) || HOST_OVERLAY_OPERATIONS.includes(op);
			const held = changes ? lock() : null;
			if (held?.refusal) return refused(held.refusal);
			try {
				const got = await planOf[op](input);
				if (got.state === "refused") return got;
				if (got.state === "unchanged" && (HOST_ENV_OPERATIONS.includes(op) || HOST_OVERLAY_OPERATIONS.includes(op))) return { state: "unchanged", reason: "ready" };
				if (got.state === "unchanged" && op === "leftover-remove") return { state: "unchanged", reason: got.reason, plan: got.plan };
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
				if (op === "leftover-remove") return await removeLeftovers(got);
				if (op === "import-pi") {
					const spawner = importPi.spawner;
					if (!spawner || spawner.isRunning()) return { state: "unchanged", reason: "running" };
					void Promise.resolve(spawner.runOnce()).catch(() => {});
					return spawner.isRunning() ? { state: "applied", reason: "ready", effects: ["start-import"] } : refused("process-failed");
				}
				if (op === "canary") {
					if (canary.running?.() === true) return { state: "unchanged", reason: "running" };
					let started = false;
					try { started = canary.start(input) === true; } catch { started = false; }
					return started ? { state: "applied", reason: "ready", effects: ["start-canary"] } : refused("process-failed");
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
					const secret = got.plan.secret === true;
					// A secret's apply carries its sealed value; a plain set never does, and `appHook` is asked only where planned.
					if (secret !== (input.sealed !== undefined) || (input.appHook === true && got.plan.appHook !== true)) return refused("invalid-request");
					let written = got.planned;
					let buffer = null;
					let done;
					try {
						if (secret) {
							const opened = openSecret(got, input, meta);
							buffer = opened.buffer ?? null;
							if (opened.refusal) return refused(opened.refusal);
							written = opened.planned;
							if (written.unchanged) return { state: "unchanged", reason: "ready" };
						}
						done = writeEnvChange(written, envFile);
						if (done.state !== "applied") return { state: done.state, reason: done.reason, effects: [] };
						if (secret && input.appHook === true) {
							// The App's webhook secret, after the file: GitHub signs with it from now on. Where it does not take it, nothing
							// restarts, so the receiver goes on verifying with the secret GitHub still signs with.
							let set = false;
							try { set = (await githubApp.setHookSecret(written.after)) === true; } catch { set = false; }
							if (!set) return { state: "partial", reason: "app-hook-failed", effects: ["write-env"] };
						}
					} finally {
						buffer?.fill(0);
						if (secret && written) written.after = null;
					}
					const effects = ["write-env", ...(secret && input.appHook === true ? ["set-app-hook"] : [])];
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
 * Issue #1293 (PR 6c): a stopping worker and an upgrade's install. The install's npm is no child the spawner ends (it is
 * PR 8's own runner's, in the worker's process group), and a signal mid-reify leaves a half-moved `node_modules`, so the
 * stop never signals it: it waits, polling, for the upgrade to be done, up to `ms` (`CHILD_STOP_GRACE_MS`), so an install
 * that ends within it ends whole, its setup lock released and its record final. Past it the worker goes on stopping, and
 * what is left is the service manager's (systemd has signalled the unit's every process already; launchd ends the group
 * once the worker exits), and the upgrade's own record says what to put back. Resolves `true` where the upgrade ended.
 */
export function untilUpgradeDone(operations, ms, { pollMs = 200, setTimer = setTimeout } = {}) {
	return new Promise((resolve) => {
		const until = Date.now() + Math.max(0, ms);
		const tick = () => {
			let busy = false;
			try { busy = operations?.upgrading?.() === true; } catch { busy = false; }
			if (!busy) return resolve(true);
			if (Date.now() >= until) return resolve(false);
			setTimer(tick, pollMs);
		};
		tick();
	});
}

/** Issue #1293 (PR 6c): what the update runs, after the pi's own path: pi and every package it has, project files ignored. */
export const PI_UPDATE_ARGS = Object.freeze(["update", "--all", "--no-approve"]);

/** Issue #1293 (PR 6c): `pi-dispatch canary`'s argument vector for a person's options, its report as JSON. */
export const canaryArgs = (input) => ["canary", "--role", input.role, "--model", input.model, "--flow", input.flow, "--count", String(input.count), "--cap-usd", input.capUsd, "--json"];

/** Issue #1293 (PR 6c): a canary's bound: each replay's own 30 minutes, and ten more for its sources and its cleanup. */
export const canaryBoundMs = (count) => Math.max(1, Math.min(HOST_LIMITS.canaryCountMax, count)) * HOST_LIMITS.canaryReplayMs + HOST_LIMITS.canaryMarginMs;

/**
 * Issue #1293 (PR 6c): how a canary child ended, from its exit and its fixed error line (`canary-cli.mjs` writes
 * `error: <message>`, each a fixed sentence): a closed state and reason, never the line itself.
 */
export function canaryEnding({ code, timedOut = false, closed = false, stderr = "" }) {
	if (closed) return { state: "stopped", reason: null };
	if (timedOut) return { state: "timed-out", reason: null };
	if (code === 0) return { state: "completed", reason: null };
	if (code === 2) return { state: "partial", reason: null };
	const line = String(stderr ?? "");
	// A replay that ran and failed is a failure, not a refusal: its run record says why.
	if (/canary replay failed/.test(line)) return { state: "failed", reason: null };
	const reasons = [["busy", /another canary owns the deployment admission lease/], ["jobs-active", /refused while jobs are active/], ["paused", /refused while dispatch is paused/], ["no-sources", /no completed jobs of this flow/], ["stopped", /experiment was stopped|lost its admission lease/], ["image", /job image must declare/], ["credential", /provider credential is missing|cannot be reconciled/], ["venue", /requires the local Docker venue|non-root local account|cannot run where a budget is split|cannot use declared custom endpoints|bound subscription connection/], ["source", /source (?:sandbox|has|contains|objects|uses|requiring)|selected source|base commit|canary flow must be in|base instructions|skills a kept run was given|kept run belongs to/], ["window", /while a pause window is on/], ["room", /no room on this machine|this machine has room for|paused sandboxes hold/], ["limit", /stopped at a limit/], ["limits", /cannot read this deployment's (?:limits|settings)/]];
	const found = reasons.find(([, re]) => re.test(line));
	return { state: code === 1 ? "refused" : "failed", reason: found ? found[0] : code === 1 ? "other" : null };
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
