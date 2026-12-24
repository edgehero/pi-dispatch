/**
 * A machine leaves the fleet for good (issue #1361, INT-HOST-REQUESTS `retire`, DES-MACHINE-LEAVES-NOTHING-UNREAD).
 *
 * TWO PROCESSES, since the one that is asked is what goes. The worker writes the journal, answers, takes no new job, and waits
 * for the ones it runs, until the person's own deadline. Then a run its service manager keeps apart from it (`launchDetached`,
 * as a backup's) does the rest with `pi-dispatch machine finish`: the jobs in line moved where the person said so, the worker's
 * service stopped and removed, the proxies, the metrics timer, the queue and its paused flag, the name's keys. Each step may run
 * twice, and the journal goes last. So a crash at any point leaves one of two states: the worker still runs and goes on by
 * itself at its next start, or it is gone and `pi-dispatch machine finish` in the deployment folder ends it. Where the machine
 * itself is gone, a console retires its name (`retireGone`).
 *
 * PAST THE DEADLINE NOTHING IS ENDED: the retirement is off, and this worker takes work again beside the jobs it still runs,
 * its queue as a person had it. No restart: a restart would end them.
 *
 * NEVER VALKEY'S. `pi-dispatch service uninstall` takes the podman venue's units with the worker, Valkey's among them, so it is
 * asked here with `keepValkey`; the proxy's container is removed by its one exact name; and none of this starts at all on the
 * machine that holds Valkey. LEFT: the receiver and the console with their services, the deployment folder, images and logs.
 */
import { createHash, randomBytes } from "node:crypto";
import { childEnvOf, detachedManagerOf, launchDetached } from "./host-backup.mjs";
import { hostKey } from "./host-registry.mjs";
import { MACHINE_BOUND } from "./machine-contract.mjs";
import { readJournal, removeJournal, writeJournal, writeRetired } from "./machine-journal.mjs";
import { boundHere, boundInValkey, clearNameKeys, cutShort, emptyName, failedOn, fleetUpgrading, giveJobsAway, hostChangingKey, jobsOn, markChanging, mergeBound } from "./machine-names.mjs";
import { hostQueueName } from "./queue.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
/** What a retirement does not wait out or move, so a person settles it first. */
const HOLDS_RETIRE = Object.freeze(MACHINE_BOUND.filter((what) => what !== "running" && what !== "queued"));
/** Whether what is bound keeps a machine from leaving, `jobs` what the person said of those in line. */
const holdsRetire = (rows, jobs) => rows.some((r) => HOLDS_RETIRE.includes(r.what)) || (jobs === "none" && rows.some((r) => r.what === "queued"));

const HAND_ON_AGAIN_MS = 120_000;
const OFF_AGAIN_MS = 15_000;

/** `proxies()` the runtimes whose proxy is here, `timer()` whether the metrics timer is, `service()` null or why the worker's service cannot be removed here. */
export function makeRetire({ host, named, managed, manager, dir, fs, valkeyHere, bound, failed, proxies, timer, service, receiverHere, consoleHere, detached, begin, mark = async () => true, unmark = async () => {}, upgrading = async () => false, lock = () => ({ release() {} }), now = Date.now, log = () => {} }) {
	async function look({ jobs, deadlineMin }) {
		if (!named) return refused("not-named");
		if (!managed) return refused("not-managed");
		const under = readJournal(dir, { fs });
		if (under.unread || under.journal !== null) return refused("machine-changing");
		const here = await valkeyHere();
		if (here !== false) return refused(here === true ? "holds-valkey" : "valkey-unknown");
		if (!detached()) return refused("no-detached-run");
		const cannot = await service();
		if (cannot) return refused(cannot);
		if (await upgrading().catch(() => true)) return refused("fleet-upgrading");
		let rows, gone;
		try { [rows, gone] = await Promise.all([bound(), failed()]); } catch { return refused("bound-unread"); }
		const plan = { jobs, deadlineMin, bound: rows, failed: gone, proxies: await proxies(), timer: timer(), receiver: await receiverHere(), console: await consoleHere(), manager };
		if (holdsRetire(rows, jobs)) return refused("machine-bound", { plan });
		// Which jobs run is not bound, they are waited for; which are in line is, by their number.
		return { plan, digest: hash({ op: "retire", host, jobs, deadlineMin, queued: rows.find((r) => r.what === "queued")?.count ?? 0, failed: gone, proxies: plan.proxies, timer: plan.timer }) };
	}
	return {
		async plan(input) {
			const got = await look(input);
			return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected, meta = {}) {
			const locked = lock();
			if (locked?.refusal) return refused(locked.refusal);
			try {
				const got = await look(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				const at = Number(now());
				let marked;
				try { marked = await mark(); } catch { return refused("bound-unread"); }
				if (!marked) return refused("fleet-upgrading");
				try { writeJournal(dir, { v: 1, op: "retire", host, jobs: input.jobs, until: at + input.deadlineMin * 60_000, at, by: meta.by, lock: locked?.text }, { fs }); } catch { await unmark().catch(() => {}); return refused("unavailable"); }
				log("machine_retire", { host, by: meta.by, jobs: input.jobs });
				begin();
				return { state: "applied", reason: "ready", effects: ["start-retire", "stop-worker"], plan: got.plan };
			} finally {
				locked?.release?.();
			}
		},
	};
}

/**
 * What the worker does at its start with a retirement's journal, before it takes a job: `"none"`, `"go-on"` (it takes none, and
 * `drainForRetire` does the rest) or `"off"`. Off where the worker before it ended with a job still running: that job is the
 * queue's to end, which needs a worker that reads it, so the machine goes on and a person asks again.
 */
export async function retireAtStart({ dir, fs, host, openOwn, log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "retire" || journal.host !== host) return "none";
	if (journal.drained) return "go-on";
	const queue = openOwn();
	try {
		if ((await jobsOn(queue)).active.length === 0) return "go-on";
		await callOff({ dir, fs, journal, queue, why: "job-interrupted", log });
		return "off";
	} catch {
		return "go-on";
	} finally {
		await queue.close().catch(() => {});
	}
}

/** A retirement that is not to be: the queue as a person had it, why it is off kept for its page, and the journal gone. */
async function callOff({ dir, fs, journal, queue, why, now = Date.now, log }) {
	if (journal.paused === false) await queue.resume();
	await (await queue.client).del(hostChangingKey(journal.host));
	await writeRetired(await queue.client, { v: 1, host: journal.host, at: Number(now()), by: journal.by, from: "machine", done: false, steps: [], off: why });
	removeJournal(dir, { fs });
	log("machine_retire_off", { host: journal.host, why });
}

/**
 * The worker's half: no new job, the own queue paused, the running ones waited for, then the detached run. `stopTaking()` ends
 * this worker's pickups, `finished()` resolves when its jobs are done (false where this worker is ending itself), `bound()` answers
 * what is bound here now, `launch()` starts the run (true where its manager took it), `giveUp()` lets this worker take
 * jobs again. A retirement that is off and whose journal or queue could not be put back is tried until it can.
 * Called at the apply and at a start that finds the journal. Never throws.
 *
 * LOOKED AT AGAIN BEFORE IT IS HANDED ON, with the queue paused and nothing taken: a job, a lost job or an automation that came
 * meanwhile holds it as it would have held the plan, and calls it off with that reason.
 */
export async function drainForRetire({ dir, fs, openOwn, stopTaking, finished, bound, launch, giveUp, maxTries = Number.POSITIVE_INFINITY, now = Date.now, wait = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }), log = () => {} }) {
	let { journal } = readJournal(dir, { fs });
	if (journal?.op !== "retire") return "none";
	stopTaking();
	const off = async (why) => {
		giveUp();
		for (let tries = 1; ; tries += 1) {
			const queue = openOwn();
			try { await callOff({ dir, fs, journal, queue, why, now, log }); return "off"; } catch { if (tries === 1) log("machine_retire_waits", { host: journal.host, why }); } finally { await queue.close().catch(() => {}); }
			if (tries >= maxTries) return "waits";
			await wait(OFF_AGAIN_MS);
		}
	};
	// How a person had the queue is written down before each pause, whichever is the first to work: `callOff` puts that back.
	const pauseOwn = async () => {
		const queue = openOwn();
		try {
			if (journal.paused === undefined) {
				const known = { ...journal, paused: await queue.isPaused() };
				writeJournal(dir, known, { fs });
				journal = known;
			}
			await queue.pause();
		} finally { await queue.close().catch(() => {}); }
	};
	if (!journal.drained) {
		try {
			await pauseOwn();
		} catch { /* nothing is taken here either way, and the finish pauses it before it removes it */ }
		const left = Math.max(0, journal.until - Number(now()));
		const ended = await Promise.race([Promise.resolve().then(finished).then((all) => (all === false ? "stopping" : "done"), () => "stopping"), wait(left).then(() => "deadline")]);
		if (ended === "deadline") return off("deadline");
		// This worker is ending for another reason, its jobs with it: the next one judges the journal (`retireAtStart`).
		if (ended === "stopping") return "waits";
		let rows;
		try {
			await pauseOwn();
			rows = await bound();
		} catch { return off("bound-unread"); }
		if (holdsRetire(rows, journal.jobs)) { log("machine_retire_held", { host: journal.host, by: rows.map((r) => r.what) }); return off("machine-bound"); }
		try { writeJournal(dir, (journal = { ...journal, drained: true }), { fs }); } catch { return off("journal"); }
	}
	// The run stops this very worker. One that is still here after a while was not stopped, so the run died: it is started
	// again, and the setup lock keeps two of them apart. The journal says when there is nothing left to do.
	for (let tries = 1; ; tries += 1) {
		let started = false;
		try { started = (await launch()) === true; } catch { started = false; }
		log("machine_retire_handed_on", { host: journal.host, started, tries });
		if (tries >= maxTries) return started ? "handed-on" : "waits";
		await wait(HAND_ON_AGAIN_MS);
		// Over, and this worker with it; or called off by that run, and this worker takes work again.
		if (readJournal(dir, { fs }).journal?.op !== "retire") { giveUp(); return "handed-on"; }
	}
}

/** The run that finishes a retirement, kept by this machine's service manager; `launch` is `launchDetached`'s seam. */
export function launchFinish({ dir, execPath, cliPath, env, platform = process.platform, uid = process.geteuid?.(), managed = true, launch = launchDetached }) {
	// env-internal PATH: the operator's own command search path, to find systemd-run.
	const kept = detachedManagerOf({ platform, managed, path: env?.PATH });
	if (kept === null) return Promise.resolve(false);
	const tag = randomBytes(6).toString("hex");
	return launch({ manager: kept, unit: kept === "systemd" ? `pi-dispatch-machine-${tag}` : `com.pi-dispatch.machine.${tag}`, argv: [execPath, cliPath, "machine", "finish"], cwd: dir, env: childEnvOf(env), uid });
}

/**
 * The rest of a retirement, on the machine and with no worker needed: `{ ok, steps }`. `removeWorker()`, `removeProxies()` and
 * `removeTimer()` answer `"done"`, `"nothing"` or `"failed"`. The worker's service goes before anything in Valkey does, or it
 * would write there again; nothing after a failed step that a later one stands on.
 *
 * A JOB THAT CAME INTO LINE after the worker's last look. While its worker is there the retirement is called off (`off`), and that
 * worker takes work again. Once it is gone the jobs that may move are moved, whatever the person said of there being none, and one
 * that only this machine may run is named (`stuck`): it is cancelled, and the same command ends it.
 */
export async function finishRetire({ dir, fs, redis, open, workerRuns = async () => false, removeWorker, removeProxies, removeTimer, again, now = Date.now, log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "retire") return { ok: false, none: true, steps: [] };
	const { host } = journal;
	// Asked by a person while the worker still waits for its jobs: it would end them.
	const runs = await workerRuns();
	if (!journal.drained && runs) return { ok: false, waits: true, steps: [] };
	if (runs) {
		const rows = (await boundInValkey(redis, host, { open })).filter((r) => ["queued", "pinned"].includes(r.what));
		if (holdsRetire(rows, journal.jobs)) {
			const queue = open(hostQueueName(host));
			try { await callOff({ dir, fs, journal, queue, why: "machine-bound", now, log }); } finally { await queue.close().catch(() => {}); }
			return { ok: false, off: rows, steps: [] };
		}
	}
	let stuck = [];
	const steps = [{ step: "pause", state: "done" }, { step: "wait", state: "done" }];
	const step = async (name, act) => {
		let state;
		try { state = await act(); } catch (error) { log("machine_retire_step_failed", { step: name, code: typeof error?.code === "string" ? error.code : "error" }); state = "failed"; }
		steps.push({ step: name, state });
		return state !== "failed";
	};
	const said = (done) => writeRetired(redis, { v: 1, host, at: Number(now()), by: journal.by, from: "machine", done, steps }).catch(() => {});
	const all = await step("worker", removeWorker)
		&& await step("jobs", async () => { const got = await settleJobs(redis, host, { open }); stuck = got.stuck; return got.state; })
		&& await step("proxy", removeProxies)
		&& await step("timer", removeTimer)
		&& await step("queue", () => settleQueue(redis, host, { open, again, stuck: (ids) => { stuck = ids; } }))
		&& await step("keys", async () => { await clearNameKeys(redis, host); return "done"; });
	await said(all);
	if (!all) return { ok: false, steps, ...(stuck.length > 0 ? { stuck } : {}) };
	removeJournal(dir, { fs });
	log("machine_retired", { host });
	return { ok: true, steps };
}

/** The jobs in line on a machine's queue go to the machines that stay: `{ state, stuck }`, `stuck` the ones that could not. */
async function settleJobs(redis, host, { open }) {
	const { moved, stayed } = await giveJobsAway(redis, host, { open });
	return { state: stayed.length > 0 ? "failed" : moved.length > 0 ? "done" : "nothing", stuck: stayed };
}

/** The queues go once nothing comes on them any more (`emptyName`). */
const settleQueue = async (redis, host, { open, again, stuck = () => {}, still = async () => true }) => ((await emptyName(redis, host, { open, settle: async () => { if (!(await still())) return false; const { stayed } = await giveJobsAway(redis, host, { open }); stuck(stayed); return stayed.length === 0; }, ...(again ? { again } : {}) })) ? "done" : "failed");

/**
 * A machine that went away, retired from a console with nothing of that machine: planned by `goneFacts`, done by `retireGone`.
 * Only while its row is gone: a machine that beats retires itself, and one whose row was not read is not known to be gone.
 * A run it had begun is named in the plan (`cut`) and ended by the next machine that takes a job, as any run whose worker died: a paid
 * run is never started again by itself. What only that machine may run holds it, as it holds a machine that is there. Its kept
 * workspaces and its services are on its own disk; where it comes back, it is a machine of that name again.
 */
export async function goneFacts(redis, host, { open, questions, tasks, automations = async () => [] }) {
	if (Number(await redis.exists(hostKey(host))) !== 0) return { live: true, bound: [], cut: [], failed: 0 };
	const runs = await cutShort(redis, host, { open });
	const bound = mergeBound(MACHINE_BOUND, await boundInValkey(redis, host, { open, gone: true, questions, tasks }), boundHere({ automations: await automations(host) }));
	return { live: false, upgrading: await fleetUpgrading(redis), bound: runs.all ? bound.filter((r) => r.what !== "running") : bound, cut: runs.all ? runs.ids : [], failed: await failedOn(host, { open }) };
}
/** Whether a gone machine may be retired as asked, or the reason it may not. */
export function goneRefusal(facts, jobs) {
	if (facts.live) return "machine-changing";
	if (facts.upgrading) return "fleet-upgrading";
	return facts.bound.some((r) => r.what !== "queued" && r.what !== "recovery") || (jobs !== "move" && facts.bound.some((r) => r.what === "queued")) ? "machine-bound" : null;
}
export async function retireGone({ redis, host, jobs, by, open, questions, tasks, automations, again, now = Date.now }) {
	// Marked before anything is looked at, as a machine that retires itself is: no fleet upgrade begins in between.
	if (!(await markChanging(redis, host, "retire"))) return refused("fleet-upgrading");
	try {
		const facts = await goneFacts(redis, host, { open, questions, tasks, automations });
		const why = goneRefusal(facts, jobs);
		if (why !== null) return refused(why, { facts });
		// One that comes back meanwhile writes its row again, and keeps its queue and its keys.
		const still = async () => Number(await redis.exists(hostKey(host))) === 0;
		let { state, stuck } = await settleJobs(redis, host, { open });
		const steps = [{ step: "jobs", state }];
		const queue = steps[0].state !== "failed" && (await still()) && (await settleQueue(redis, host, { open, again, still, stuck: (ids) => { stuck = ids; } })) === "done" && (await still());
		steps.push({ step: "queue", state: queue ? "done" : "failed" });
		if (queue) { await clearNameKeys(redis, host); steps.push({ step: "keys", state: "done" }); }
		await writeRetired(redis, { v: 1, host, at: Number(now()), by, from: "console", done: queue, steps });
		return queue ? { state: "applied", reason: "ready", steps, facts } : { state: "partial", reason: (await still()) ? "machine-bound" : "machine-changing", steps, facts, ...(stuck.length > 0 ? { stuck } : {}) };
	} finally {
		await redis.del(hostChangingKey(host)).catch(() => {}); // it ends by itself within a day
	}
}
