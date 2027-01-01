/**
 * The real parts of what a machine is asked to do about itself (issue #1361), put together once for the worker (`start.mjs`)
 * and once for `pi-dispatch machine finish`. No rule lives here: each is its operation's own module's.
 */
import { spawn as nodeSpawn } from "node:child_process";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { makeAgentTry } from "./agent-trial.mjs";
import { makeAgentTries } from "./agent-wiring.mjs";
import { defaultValkeyContext, makeRedisClient, parseConnection, valkeyAuthState } from "./connection.mjs";
import { dropImageClaims, makeDockerExec, recordPull } from "./disk-docker.mjs";
import { deploymentOf, keptRuns } from "./disk-keeping.mjs";
import { openQuestions } from "./question-record.mjs";
import { publishRedactor, secretValuesIn } from "./doctor-results.mjs";
import { makeDoctorSpawner } from "./doctor-spawner.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { detachedManagerOf } from "./host-backup.mjs";
import { managerOf } from "./host-operations.mjs";
import { makeReleaseLookup, releaseBefore } from "./host-upgrade.mjs";
import { publishedJobId } from "./live-jobs.mjs";
import { MACHINE_BOUND } from "./machine-contract.mjs";
import { makeBundleTry, makeGlobalFiles, makeSettingsRead, makeUpdatesLook } from "./machine-manage.mjs";
import { makeEndpointSet } from "./machine-endpoints.mjs";
import { makeForgeConnect } from "./forge-connect.mjs";
import { makeValkeyOwn } from "./valkey-own.mjs";
import { proxiesHere, removeProxies, removeTimer, removeWorker, valkeyIsHere } from "./machine-here.mjs";
import { freeJournalLock, nameInUseAgain, readJournal, writeJournal } from "./machine-journal.mjs";
import { automationsOn, claimName, freeName, boundHere, boundInValkey, failedOn, fleetUpgrading, finishMoves, hostChangingKey, markChanging, mergeBound, nameTaken } from "./machine-names.mjs";
import { makeIssueWriters } from "./issue-writers.mjs";
import { makeImagePull, makeMetricsTimer, makeServiceLog, makeVenueCheck, metricsTimerNow } from "./machine-ops.mjs";
import { makeProxyOperations } from "./machine-proxy.mjs";
import { finishRename, finishRenameOnce, letGo, makeRename, ownName, renameAtStart } from "./machine-rename.mjs";
import { RENAME_HOLD, RETIRE_HOLD } from "./consumer-supervision.mjs";
import { drainForRetire, finishRetire, launchFinish, makeRetire, retireAtStart } from "./machine-retire.mjs";
import { hostQueueName, makeQueue } from "./queue.mjs";
import { SETUP_LOCK_FILE, acquireSetupLockNamingStale } from "./setup-lock.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { DEFAULT_VALKEY_URL, deploymentValkeyContext } from "./valkey-endpoint.mjs";

const COMMAND_MS = 15_000;
const RENDER_MS = 60_000;
const NO_IMAGE_RE = /no such image|image not known/i;
const runner = (spawnFn, env) => (bin, args) => runWithInput((b, a, opts) => spawnFn(b, a, { ...opts, env }), bin, args, "", { timeoutMs: COMMAND_MS });
const once = (events, rest) => makeDoctorSpawner({ intervalMs: 0, events: { overlapped: `${events}_overlapped`, spawnFailed: `${events}_failed`, finished: `${events}_finished` }, ...rest });

/** What the images are held by on Docker goes with the name (`exchange`, disk-docker.mjs). Podman holds none so. */
const dropClaims = ({ run, bins, dir, fs }) => async (name) => !bins.includes("docker") || dropImageClaims({ run: (args) => run("docker", args), by: deploymentOf(dir, name, { fs }).by });

/** The runtimes a deployment's venues use here, by their CLI. */
const runtimesOf = (config) => [...(config.backends.includes("local") ? ["docker"] : []), ...(config.backends.includes("podman") ? ["podman"] : [])];

/** How often a worker looks for a move of its own jobs that was cut short. */
const MOVES_LOOK_MS = 60_000;
/** A look that has not ended by then got no answer, and holds the next one back no longer. */
const MOVES_HUNG_MS = 5 * 60_000;
/**
 * The worker's half: `{ operations, changing(), start(), close() }`. `parts` is what `start.mjs` already holds.
 */
export function wireMachine({ tries: given = null, config, env, umask, redis, connection, deployDir, cliPath, own, home = homedir(), platform = process.platform, uid = process.geteuid?.(), managed, restart, supervisor, runningJobs, receiver, consoleInstalled, workerInstalled, lock, envFile, disk, residents, connections, mcpSignIns, questions, folderTasks, proxyJobs, seal = null, overlay = () => ({ overlay: {} }), lookRuns = () => null, forgeRequest = async () => { throw new Error("no credential for this forge"); }, resolveBundle = async () => ({ unreachable: true }), now = Date.now, log = () => {}, fs = nodeFs, spawnFn = nodeSpawn, launch = undefined, movesLookMs = MOVES_LOOK_MS, movesHungMs = MOVES_HUNG_MS }) {
	const host = config.workerName;
	const run = runner(spawnFn, env);
	const bins = runtimesOf(config);
	const open = (name) => makeQueue(connection(), { name, metaWrite: false });
	const openOwn = () => open(hostQueueName(host));
	const execs = Object.fromEntries(bins.map((bin) => [bin, makeDockerExec({ bin, env })]));
	const pulls = once("image_pull", { cliPath, cwd: deployDir, env, log, spawnFn });
	const checks = once("venue_check", { cliPath, cwd: deployDir, env, log, spawnFn });
	// Issue #1843: a job that waits for a trial starts one too, so the worker hands its own.
	const tries = given ?? makeAgentTries({ cliPath, cwd: deployDir, env, log, spawnFn });
	const secrets = () => secretValuesIn(env);
	const redact = publishRedactor(secrets());
	const valkeyHere = () => valkeyIsHere({ url: config.valkeyUrl ?? env.VALKEY_URL ?? "", home, fs, run, bins });
	const receiverState = async () => {
		if (!receiver) return "not-ours";
		const planned = await receiver.plan();
		return ["missing-service", "missing-receiver"].includes(planned?.refusal) ? "none" : !planned || planned.refusal ? "not-ours" : "restart";
	};
	/** The switched-on automations of this machine's triggers file that name it (`run.worker`). Throws where the file does not read; none is none, and a worker without PI_TRIGGERS_FILE has none. */
	const automations = () => {
		if (!config.triggersFile) return [];
		let text;
		try { text = fs.readFileSync(config.triggersFile, "utf8"); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
		return automationsOn(parseTriggersDocument(text, config.triggersFile).triggers, host);
	};
	/**
	 * The MCP servers whose sign-in this machine holds (`signIn.host` in the overlay's mcp.json, #1264), signed in or not. The name is
	 * part of what binds the grant, so under another one it is no grant, and jobs would wait for a machine that is not there. One that no
	 * entry asks for any more is used by nothing. Throws where mcp.json does not read.
	 */
	const signIns = () => mcpSignIns().filter((row) => row.ownerHost === host && row.state !== "left-over").map((row) => row.server);
	/** What is bound here: this machine's own files and Valkey's, each of which must have been read. */
	const bound = async ({ leaving = false } = {}) => {
		const mine = residents();
		const kept = config.sandboxDir ? keptRuns(config.sandboxDir, { set: config.sandboxDirSet, fs }) : [];
		if (mine === null || kept === null) throw new Error("what is bound here was not read");
		const running = (runningJobs() ?? []).map((j, i) => publishedJobId(j?.id) ?? `unnamed-${i + 1}`);
		return mergeBound(MACHINE_BOUND, await boundInValkey(redis, host, { open, questions: () => openQuestions(questions), tasks: () => folderTasks.rows() }), boundHere({ running, residents: mine, automations: leaving ? automations() : [], sandboxes: kept.map((r) => r.name), connections: await connections(), signIns: signIns() }));
	};
	const under = () => readJournal(deployDir, { fs });
	const shared = { host, named: config.workerNameDeclared === true, managed, dir: deployDir, fs, valkeyHere, bound, lock, now, log, upgrading: () => fleetUpgrading(redis) };
	const finish = () => launchFinish({ dir: deployDir, execPath: process.execPath, cliPath, env, platform, uid, managed, ...(launch ? { launch } : {}) });
	let draining = null;
	const drain = () => {
		draining ??= drainForRetire({
			dir: deployDir, fs, openOwn, launch: finish, now, log,
			stopTaking: () => supervisor()?.hold?.(RETIRE_HOLD),
			finished: () => supervisor()?.idle?.(RETIRE_HOLD),
			bound: () => bound({ leaving: true }),
			// Nothing is stopped and nothing restarts: this worker takes work again, beside what it still runs.
			giveUp: () => supervisor()?.release?.(RETIRE_HOLD),
		}).catch((error) => log("machine_retire_failed", { code: typeof error?.code === "string" ? error.code : "error" })).finally(() => { draining = null; });
	};
	const world = { dir: deployDir, home, fs, run, bins, platform, uid };
	const globals = makeGlobalFiles({ host, dir: config.globalPiDir ?? null, fs, uid, redact, lock });
	// The two rules' files are made by the command a person would run, so both ways write the same rules.
	const render = async () => (await runWithInput((b, a, o) => spawnFn(b, a, { ...o, env, cwd: deployDir }), process.execPath, [cliPath, "egress", "render"], "", { timeoutMs: RENDER_MS })).code === 0;
	const reload = async () => {
		const got = await operations["proxy-reload"].plan();
		if (got.state !== "planned") return ["egress-off", "gateway-egress", "proxy-not-running"].includes(got.reason) ? "none" : "failed";
		return (await operations["proxy-reload"].apply({}, got.digest)).state === "applied" ? "done" : "failed";
	};
	const operations = {
		rename: makeRename({
			...shared, manager: managerOf(platform), env: envFile, restart, receiver: receiverState, consoleHere: consoleInstalled,
			taken: (name) => nameTaken(redis, name, { open }), hold: () => supervisor()?.hold?.(RENAME_HOLD), release: () => supervisor()?.release?.(RENAME_HOLD),
			mark: () => markChanging(redis, host, "rename"), unmark: () => redis.del(hostChangingKey(host)),
			claim: (name, token) => claimName(redis, name, token), free: (name, token) => freeName(redis, name, token),
			automations: () => automations().length,
		}),
		retire: makeRetire({
			...shared, mark: () => markChanging(redis, host, "retire"), unmark: () => redis.del(hostChangingKey(host)), bound: () => bound({ leaving: true }), failed: () => failedOn(host, { open }), manager: managerOf(platform), proxies: () => proxiesHere(world), timer: () => ["linux", "darwin"].includes(platform) && metricsTimerNow({ platform, home, fs }).on === true,
			receiverHere: async () => (await receiverState()) !== "none", consoleHere: consoleInstalled, service: workerInstalled, begin: () => { setTimeout(drain, 250); },
			// env-internal PATH: the operator's own command search path, to find systemd-run.
			detached: () => detachedManagerOf({ platform, managed, path: env?.PATH }) !== null,
		}),
		"image-pull": makeImagePull({
			host, dir: deployDir, own, venues: bins, env: envFile, lock, now, log, spawner: pulls,
			back: () => releaseBefore({ deployDir, fs }),
			published: makeReleaseLookup({ deployDir, umask, env }),
			held: () => disk?.guard?.pullHeld?.() === true,
			digests: async (bin, ref) => {
				const got = await execs[bin](["image", "inspect", "--format", "{{json .RepoDigests}}", ref]);
				if (got.code !== 0) return NO_IMAGE_RE.test(got.stderr) ? false : null;
				try { return (JSON.parse(got.stdout) ?? []).filter((d) => typeof d === "string"); } catch { return null; }
			},
			present: async (bin, ref) => {
				const got = await execs[bin](["image", "inspect", "--format", "{{.Id}}", ref]);
				return got.code === 0 ? true : NO_IMAGE_RE.test(got.stderr) ? false : null;
			},
			recorded: (ref) => recordPull({ spawn: (b, a, opts) => spawnFn(b, a, { ...opts, env }), dir: deployDir, ref }),
		}),
		...makeProxyOperations({ host, dir: deployDir, home, armed: config.egress, proxy: config.egressProxy, bins, jobs: proxyJobs, lock, fs, log, now, run: (fn, bin, args, input, opts) => runWithInput((b, a, o) => fn(b, a, { ...o, env }), bin, args, input, opts), spawnFn }),
		"service-log": makeServiceLog({ host, dir: deployDir, platform, fs, spawnFn, secrets, redactor: publishRedactor }),
		"venue-check": makeVenueCheck({ host, venues: config.backends, cliPath, spawner: checks, now, log }),
		"agent-try": makeAgentTry({ host, runtimes: bins, cliPath, spawner: tries, now, log }),
		"settings-read": makeSettingsRead({ host, dir: deployDir, running: env, overlay, redact, fs, uid, platform }),
		"bundle-try": makeBundleTry({ host, bundles: () => (config.triggersFile ? parseTriggersDocument(fs.readFileSync(config.triggersFile, "utf8"), config.triggersFile).secretBundles ?? {} : {}), resolve: resolveBundle }),
		"updates-look": makeUpdatesLook({ host, runs: lookRuns }),
		"issue-writers": makeIssueWriters({ host, requestFor: forgeRequest }),
		"global-files": globals["global-files"],
		"global-write": globals["global-write"],
		"mcp-servers": globals["mcp-servers"],
		"forge-connect": makeForgeConnect({ host, envFile, seal, receiver, restart, managed, lock, now }),
		"valkey-own": makeValkeyOwn({ host, envFile, seal, valkeyHere: shared.valkeyHere, receiver, restart, managed, lock, now, signsIn: async (url, password) => (await valkeyAuthState(url, { context: { ...defaultValkeyContext(), password: { environment: password } } })).state === "ok" }),
		"endpoint-set": makeEndpointSet({ host, dir: deployDir, config, fs, lock, render, reload, log }),
		"metrics-timer": makeMetricsTimer({ host, dir: deployDir, home, platform, uid, fs, cliPath, managed, lock, log, ready: () => fs.existsSync(new URL("./metrics-cli.mjs", import.meta.url)) }),
	};
	let finishing = null, moves = null;
	/** Issue #1715: a move of its jobs in line that was cut short is finished here. A look that fails is the next one's: it says nothing to a person. */
	// One look at a time: over a slow Valkey a second one would do the same work beside it, and say it twice.
	// One that never gets an answer must not end them all: the job it is about reads as over here, so its work could be started again.
	let looking = null;
	const lookAtMoves = () => {
		if (looking !== null && performance.now() - looking.at < movesHungMs) return;
		const mine = looking = { at: performance.now() };
		finishMoves(redis, host, { open }).then((n) => { if (n > 0) log("jobs_move_finished", { jobs: n }); }).catch(() => {}).finally(() => { if (looking === mine) looking = null; });
	};
	return {
		operations,
		changing: () => { const got = under(); return got.unread === true || got.journal !== null; },
		/** At a start, once the worker is made: what a journal says is left to do. */
		start() {
			const { journal, unread } = under();
			// A mark of a change this folder knows nothing of any more: a start with no journal is the end of it.
			if (journal === null && !unread && config.workerNameDeclared) redis.del(hostChangingKey(host)).catch(() => {});
			// Another machine may have had this name and got another. A rename's own finish says it for its own.
			if (journal?.op !== "rename") nameInUseAgain(redis, host).catch(() => {});
			if (config.workerNameDeclared && moves === null) { lookAtMoves(); moves = setInterval(lookAtMoves, movesLookMs); moves.unref?.(); }
			if (journal?.op === "retire" && journal.host === host) drain();
			if (journal?.op === "rename" && journal.to === host) {
				finishing = finishRename({ dir: deployDir, redis, open, fs, log, dropClaims: dropClaims({ run, bins, dir: deployDir, fs }), afterwards: async () => {
					if (!receiver || (await receiverState()) !== "restart") return;
					const planned = await receiver.plan();
					if (!planned.refusal) await receiver.apply(planned);
				} });
			}
		},
		/** Its two children end with the worker, and a rename's last step stops where it is: the next start goes on. */
		close: () => { clearInterval(moves); return Promise.all([pulls.close(), checks.close(), tries.close(), finishing?.close()]); },
	};
}

/** Before a worker is built: whether it may take jobs, `"hold"` where this machine is being retired. */
export async function machineBeforeWorker({ config, deployDir, connection, fs = nodeFs, log = () => {} }) {
	if (!config.workerNameDeclared) return "go";
	const openOwn = () => makeQueue(connection(), { name: hostQueueName(config.workerName), metaWrite: false });
	return (await retireAtStart({ dir: deployDir, fs, host: config.workerName, openOwn, log })) === "go-on" ? "hold" : "go";
}

/**
 * `pi-dispatch worker`'s first step: a rename that was cut short (`renameAtStart`), and whether the new name is this machine's own
 * (`ownName`), judged before anything of the worker is built. Valkey is waited for: without it this worker could do nothing either.
 * So is a name that is not free yet, by a rename that only goes forward: said once, and then every ten minutes.
 */
export async function renameBeforeStart({ env, dir = process.cwd(), fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, log = () => {}, connect = null, look = {}, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (freeJournalLock(dir, { fs, uid })) log("machine_lock_freed", {});
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "rename") return "none";
	let lastSaid = null;
	const rarely = (event, fields) => {
		const what = JSON.stringify([event, fields]);
		if (what === lastSaid?.what && now() - lastSaid.at < 600_000) return;
		lastSaid = { what, at: now() };
		log(event, fields);
	};
	const files = { dir, env: { dir, fs, uid, platform, processEnv: env, bootCheck: () => {} }, fs, lock: () => acquireSetupLockNamingStale(dir, { by: "worker" }), log: rarely };
	const said = renameAtStart({ ...files, workerName: env.PI_WORKER_NAME ?? "" });
	// What this process was started with does not change in it: the next one may have the name.
	if (said === "wait") { await wait(60_000); return "restart"; }
	if (said !== "go-on" && said !== "dropped") return said;
	// Under a third name, which a person wrote: the file has the machine's own again, so the next start reads its queue.
	const dropped = env.PI_WORKER_NAME === journal.from ? "dropped" : "restart";
	const url = env.VALKEY_URL ?? DEFAULT_VALKEY_URL;
	for (let first = true; ; first = false) {
		const context = deploymentValkeyContext({ env, cwd: dir, platform });
		const redis = connect ? connect() : makeRedisClient(url, { failFast: true, lazyConnect: true, context });
		redis.on?.("error", () => {}); // said below, once, by its code
		const open = (name) => { const q = makeQueue(parseConnection(url, { failFast: true, context }), { name, metaWrite: false }); q.on("error", () => {}); return q; };
		try {
			if (!connect) await redis.connect();
			if (said === "dropped") await letGo(redis, journal);
			if (said === "dropped") return dropped;
			const own = await ownName({ ...files, redis, open, ...look });
			if (own !== "wait") return own;
		} catch (error) {
			if (said === "dropped") return dropped; // the name is free by itself within a day, and this worker goes on
			if (first) log("machine_rename_waits", { why: "valkey", code: typeof error?.code === "string" ? error.code : "error" });
		} finally { if (!connect) redis.disconnect?.(); }
		await wait(3_000);
	}
}

/**
 * `pi-dispatch machine finish`: the rest of a retirement or a rename, in the deployment folder. `env` is the deployment's own, resolved by
 * the caller. Answers the exit code: 0 done, 1 not all of it (the same command goes on), 2 nothing to finish here.
 */
export async function runMachineFinish({ env, shellEnv = env, dir = process.cwd(), home = homedir(), platform = process.platform, uid = process.geteuid?.(), fs = nodeFs, spawnFn = nodeSpawn, backends = ["local", "podman"], service = () => import("./service.mjs"), moduleDir, out = () => {}, now = Date.now, log = () => {}, look = {} }) {
	const { journal, unread } = readJournal(dir, { fs });
	if (unread) { out("The record of what was under way does not read (.pi-dispatch-machine.json). Look at it before anything else.\n"); return 2; }
	if (journal === null) { out("Nothing to finish: no rename and no retirement is under way in this folder.\n"); return 2; }
	freeJournalLock(dir, { fs, uid });
	const locked = acquireSetupLockNamingStale(dir, { by: "worker" });
	if (locked.refusal === "setup-lock-stale") { out(`The process that held this deployment's lock is gone. Remove ${join(dir, SETUP_LOCK_FILE)}, then run pi-dispatch machine finish again.\n`); return 1; }
	if (locked.refusal) { out(`Another change of this deployment holds its lock (${locked.refusal}). Try again when it is done.\n`); return 1; }
	if (journal.op === "rename" && env.PI_WORKER_NAME !== journal.to) { locked.release(); out(`${journal.from} is taking the name ${journal.to}. Its worker does that when it starts again: pi-dispatch service restart\n`); return 1; }
	const run = runner(spawnFn, shellEnv);
	const bins = [];
	for (const bin of backends.includes("podman") ? ["docker", "podman"] : ["docker"]) if ((await run(bin, ["ps", "-q"])).code === 0) bins.push(bin);
	const world = { dir, home, fs, run, bins, platform, uid };
	const { runService, serviceUnitState } = await service();
	const serviceDeps = { env: shellEnv, cwd: dir, platform, euid: uid, home, ...(moduleDir ? { moduleDir } : {}) };
	const state = () => serviceUnitState({ which: "worker", platform, home, euid: uid, env: shellEnv });
	const context = deploymentValkeyContext({ env: shellEnv, cwd: dir, platform });
	const redis = makeRedisClient(env.VALKEY_URL, { failFast: true, lazyConnect: true, context });
	const open = (name) => makeQueue(parseConnection(env.VALKEY_URL, { failFast: true, context }), { name, metaWrite: false });
	redis.on?.("error", () => {}); // said once below, by its code
	try {
		// Nothing goes, the worker's service least of all, while Valkey does not take this run's word.
		await redis.connect();
		await redis.ping();
		// Not into a journal the worker still writes: it waits for its jobs, and this run then does nothing.
		const fresh = readJournal(dir, { fs }).journal;
		const runs = (await state()).running === true;
		if (journal.op === "rename" && runs) {
			// The worker writes that journal and moves the jobs. What a person adds is the name, where another rename holds it.
			if (fresh?.on && fresh.token) await claimName(redis, fresh.to, fresh.token, { force: true });
			out(`${journal.from} is taking the name ${journal.to}, and its worker, which runs, does the rest by itself${fresh?.on && fresh.token ? `. The name is held for this machine now, also where another machine was taking it` : ""}. What it waits for is in its log (machine_rename_waits) and in pi-dispatch doctor.\n`);
			return fresh === null ? 0 : 1;
		}
		if (fresh && (fresh.op === "rename" || fresh.drained || !runs)) writeJournal(dir, { ...fresh, lock: locked.text }, { fs });
		if (journal.op === "rename") {
			const own = await ownName({ dir, redis, open, fs, log, take: true, env: { dir, fs, uid, platform, processEnv: shellEnv, bootCheck: () => {} }, ...look });
			if (own === "wait") { out(`Another worker goes by the name ${journal.to}, so nothing was moved. Where that is this machine's own from before it went down, its connection ends by itself, within some twenty minutes at most. Where another machine has the name, give that one another name in its console once no job is in line for it, or stop its worker there: pi-dispatch service stop. Then run pi-dispatch machine finish again.\n`); return 1; }
			if (own === "restart") { out(readJournal(dir, { fs }).journal === null ? `Another machine has the name ${journal.to}, so this one is ${journal.from} again. Start its worker: pi-dispatch service restart\n` : "The .env could not be written. Run pi-dispatch machine finish again to go on.\n"); return 1; }
			const ended = await finishRenameOnce({ dir, redis, open, fs, log, dropClaims: dropClaims(world) });
			out(ended ? `${journal.from} is ${journal.to} now, and nothing goes by the old name.\n` : "A job still runs under the old name, or Docker did not answer. Run pi-dispatch machine finish again in a minute.\n");
			return ended ? 0 : 1;
		}
		// The last word before anything goes: this is never the machine that holds Valkey.
		const here = await valkeyIsHere({ url: env.VALKEY_URL, home, fs, run, bins });
		if (here !== false) { out(here ? "This machine holds Valkey, so it is not retired.\n" : "Whether this machine holds Valkey was not told, so nothing was removed.\n"); return 1; }
		const got = await finishRetire({
			dir, fs, redis, open, now, log,
			workerRuns: async () => (await state()).running === true,
			removeWorker: async () => { const got = await removeWorker({ state, runService, serviceDeps, world }); return got === "failed" || (await dropClaims(world)(journal.host)) ? got : "failed"; },
			removeProxies: () => removeProxies(world),
			removeTimer: () => removeTimer(world),
		});
		if (got.waits) { out(`${journal.host} still waits for the jobs it runs, and its worker goes on by itself. To end it without waiting, stop that worker (pi-dispatch service stop), then run pi-dispatch machine finish again.\n`); return 1; }
		if (got.off) { out(`The retirement of ${journal.host} is called off, and its worker takes work again: ${got.off.map((r) => `${r.count} ${r.what === "pinned" ? "in line that only it may run" : "in line"} (${r.names.join(", ")})`).join("; ")}. Cancel them, or change the automation that starts them, and retire it again.\n`); return 1; }
		for (const { step, state: how } of got.steps) out(`${how === "failed" ? "not done" : how === "nothing" ? "nothing to do" : "done"}: ${step}\n`);
		if (got.stuck) out(`Not moved: ${got.stuck.slice(0, 5).join(", ")}${got.stuck.length > 5 ? ` and ${got.stuck.length - 5} more` : ""}. Only ${journal.host} may run ${got.stuck.length === 1 ? "it" : "them"}, or its last worker still holds ${got.stuck.length === 1 ? "it" : "them"}, which ends within a minute, or the same job is in line on another queue too. Cancel each that stays: pi-dispatch cancel <jobId>\n`);
		out(got.ok ? `${journal.host} is retired. Its folder, its images and its logs are left where they are.\n` : "Not all of it is done. Run pi-dispatch machine finish again to go on.\n");
		return got.ok ? 0 : 1;
	} catch (error) {
		out(`It stopped: ${/^(NOAUTH|WRONGPASS|NOPERM)/.exec(String(error?.message))?.[1] ?? (typeof error?.code === "string" ? error.code : "Valkey did not answer")}. Run pi-dispatch machine finish again to go on.\n`);
		return 1;
	} finally {
		redis.disconnect?.();
		locked.release();
	}
}
