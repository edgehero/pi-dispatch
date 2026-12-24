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
import { boundInValkey, clearNameKeys, cutShort, jobsOn, moveJobs, removeQueues } from "./machine-names.mjs";
import { QUEUE, hostQueueName } from "./queue.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
/** What a retirement does not wait out or move, so a person settles it first. */
const HOLDS_RETIRE = Object.freeze(MACHINE_BOUND.filter((what) => what !== "running" && what !== "queued"));

const HAND_ON_AGAIN_MS = 120_000;
const OFF_AGAIN_MS = 15_000;

/** `proxies()` the runtimes whose proxy is here, `timer()` whether the metrics timer is, `service()` null or why the worker's service cannot be removed here. */
export function makeRetire({ host, named, managed, manager, dir, fs, valkeyHere, bound, proxies, timer, service, receiverHere, consoleHere, detached, begin, lock = () => ({ release() {} }), now = Date.now, log = () => {} }) {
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
		let rows;
		try { rows = await bound(); } catch { return refused("bound-unread"); }
		const plan = { jobs, deadlineMin, bound: rows, proxies: await proxies(), timer: timer(), receiver: await receiverHere(), console: await consoleHere(), manager };
		if (rows.some((r) => HOLDS_RETIRE.includes(r.what)) || (jobs === "none" && rows.some((r) => r.what === "queued"))) return refused("machine-bound", { plan });
		// Which jobs run is not bound, they are waited for; which are in line is, by their number.
		return { plan, digest: hash({ op: "retire", host, jobs, deadlineMin, queued: rows.find((r) => r.what === "queued")?.count ?? 0, proxies: plan.proxies, timer: plan.timer }) };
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
				try { writeJournal(dir, { v: 1, op: "retire", host, jobs: input.jobs, until: at + input.deadlineMin * 60_000, at, by: meta.by, lock: locked?.text }, { fs }); } catch { return refused("unavailable"); }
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

/** A retirement that is not to be: the queue as a person had it, and the journal gone. */
async function callOff({ dir, fs, journal, queue, why, log }) {
	if (journal.paused === false) await queue.resume();
	removeJournal(dir, { fs });
	log("machine_retire_off", { host: journal.host, why });
}

/**
 * The worker's half: no new job, the own queue paused, the running ones waited for, then the detached run. `stopTaking()` ends
 * this worker's pickups, `finished()` resolves when its jobs are done (false where this worker is ending itself), `stray()` answers whether one of them now waits for this
 * very machine (host-lost.mjs), `launch()` starts the run (true where its manager took it), `giveUp()` lets this worker take
 * jobs again. A retirement that is off and whose journal or queue could not be put back is tried until it can.
 * Called at the apply and at a start that finds the journal. Never throws.
 */
export async function drainForRetire({ dir, fs, openOwn, stopTaking, finished, stray = async () => false, launch, giveUp, maxTries = Number.POSITIVE_INFINITY, now = Date.now, wait = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }), log = () => {} }) {
	let { journal } = readJournal(dir, { fs });
	if (journal?.op !== "retire") return "none";
	stopTaking();
	const off = async (why) => {
		giveUp();
		for (let tries = 1; ; tries += 1) {
			const queue = openOwn();
			try { await callOff({ dir, fs, journal, queue, why, log }); return "off"; } catch { if (tries === 1) log("machine_retire_waits", { host: journal.host, why }); } finally { await queue.close().catch(() => {}); }
			if (tries >= maxTries) return "waits";
			await wait(OFF_AGAIN_MS);
		}
	};
	if (!journal.drained) {
		try {
			const queue = openOwn();
			try {
				if (journal.paused === undefined) writeJournal(dir, (journal = { ...journal, paused: await queue.isPaused() }), { fs });
				await queue.pause();
			} finally { await queue.close().catch(() => {}); }
		} catch { /* nothing is taken here either way, and the finish pauses it before it removes it */ }
		const left = Math.max(0, journal.until - Number(now()));
		const ended = await Promise.race([Promise.resolve().then(finished).then((all) => (all === false ? "stopping" : "done"), () => "stopping"), wait(left).then(() => "deadline")]);
		if (ended === "deadline") return off("deadline");
		// This worker is ending for another reason, its jobs with it: the next one judges the journal (`retireAtStart`).
		if (ended === "stopping") return "waits";
		let strays = true;
		try { strays = await stray(); } catch { strays = true; }
		if (strays) return off("job-waits-here");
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
		if (readJournal(dir, { fs }).journal?.op !== "retire") return "handed-on";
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
 */
export async function finishRetire({ dir, fs, redis, open, workerRuns = async () => false, removeWorker, removeProxies, removeTimer, now = Date.now, log = () => {} }) {
	const { journal } = readJournal(dir, { fs });
	if (journal?.op !== "retire") return { ok: false, none: true, steps: [] };
	const { host } = journal;
	// Asked by a person while the worker still waits for its jobs: it would end them.
	if (!journal.drained && (await workerRuns())) return { ok: false, waits: true, steps: [] };
	const steps = [{ step: "pause", state: "done" }, { step: "wait", state: "done" }];
	const step = async (name, act) => {
		let state;
		try { state = await act(); } catch (error) { log("machine_retire_step_failed", { step: name, code: typeof error?.code === "string" ? error.code : "error" }); state = "failed"; }
		steps.push({ step: name, state });
		return state !== "failed";
	};
	const said = (done) => writeRetired(redis, { v: 1, host, at: Number(now()), by: journal.by, from: "machine", done, steps }).catch(() => {});
	const all = await step("worker", removeWorker)
		&& await step("jobs", () => settleJobs({ host, jobs: journal.jobs, open }))
		&& await step("proxy", removeProxies)
		&& await step("timer", removeTimer)
		&& await step("queue", async () => ((await removeQueues(host, { open })).ok ? "done" : "failed"))
		&& await step("keys", async () => { await clearNameKeys(redis, host); return "done"; });
	await said(all);
	if (!all) return { ok: false, steps };
	removeJournal(dir, { fs });
	log("machine_retired", { host });
	return { ok: true, steps };
}

/** The jobs in line on a machine's queue go to the shared one, or there are none: `"done"`, `"nothing"`, `"failed"`. */
async function settleJobs({ host, jobs, open, dropped = 0 }) {
	const own = open(hostQueueName(host));
	const shared = open(QUEUE);
	try {
		const { waiting, active } = await jobsOn(own);
		if (waiting.length === 0) return active.length <= dropped ? "nothing" : "failed";
		if (jobs !== "move") return "failed";
		await moveJobs(own, shared);
		return active.length <= dropped ? "done" : "failed";
	} finally {
		await Promise.all([own.close().catch(() => {}), shared.close().catch(() => {})]);
	}
}

/**
 * A machine that went away, retired from a console with nothing of that machine: planned by `goneFacts`, done by `retireGone`.
 * Only while its row is gone: a machine that beats retires itself, and one whose row was not read is not known to be gone.
 * A run it had begun is given up and named in the plan (`cut`): its queue has no other reader to end it, and a paid run is never
 * started again by itself. Its kept workspaces and its services are on its own disk; where it comes back, it is a machine of that
 * name again.
 */
export async function goneFacts(redis, host, { open, questions, tasks }) {
	if (Number(await redis.exists(hostKey(host))) !== 0) return { live: true, bound: [], cut: [] };
	const runs = await cutShort(redis, host, { open });
	const bound = await boundInValkey(redis, host, { open, questions, tasks });
	return { live: false, bound: runs.all ? bound.filter((r) => r.what !== "running") : bound, cut: runs.all ? runs.ids : [] };
}
/** Whether a gone machine may be retired as asked, or the reason it may not. */
export function goneRefusal(facts, jobs) {
	if (facts.live) return "machine-changing";
	return facts.bound.some((r) => r.what !== "queued" && r.what !== "recovery") || (jobs !== "move" && facts.bound.some((r) => r.what === "queued")) ? "machine-bound" : null;
}
export async function retireGone({ redis, host, jobs, by, open, questions, tasks, now = Date.now }) {
	const facts = await goneFacts(redis, host, { open, questions, tasks });
	const why = goneRefusal(facts, jobs);
	if (why !== null) return refused(why, { facts });
	const steps = [{ step: "jobs", state: await settleJobs({ host, jobs, open, dropped: facts.cut.length }) }];
	const queue = steps[0].state !== "failed" && (await removeQueues(host, { open, dropped: facts.cut.length })).ok;
	steps.push({ step: "queue", state: queue ? "done" : "failed" });
	if (queue) { await clearNameKeys(redis, host); steps.push({ step: "keys", state: "done" }); }
	await writeRetired(redis, { v: 1, host, at: Number(now()), by, from: "console", done: queue, steps });
	return queue ? { state: "applied", reason: "ready", steps, facts } : { state: "partial", reason: "machine-bound", steps, facts };
}
