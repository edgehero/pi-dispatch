import { AGENT_NAMES, DEFAULT_AGENT } from "./agents.mjs";
import { QUEUE_KEY, leftBehind, queueKeyOf } from "./bullmq-internals.mjs";
import { DEFER_FIELDS, deferKey, dueOfScore, parseDefer, recordMatchesDue } from "./defer-reasons.mjs";
import { FAULT_WINDOW_MS, faultHost, laterRun, needsAll, openFaults } from "./fault-judge.mjs";
import { faultOf, findingOf } from "./fault-reasons.mjs";
import { hash16 } from "./fleet-lease.mjs";
import { folderTaskOfJob } from "./folder-tasks.mjs";
import { isForgeKind } from "./forges.mjs";
import { heldLogin } from "./job-logins.mjs";
import { providerKeyCandidates } from "./env-allowlist.mjs";
import { runIdOf } from "./recovery-queue.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { workItemOf } from "./work-record.mjs";

/**
 * What a worker does about one fault behind several stopped runs (issue #1580, DES-ONE-FAULT-ONE-REQUEST). `fault-judge.mjs` says when they
 * are one and `fault-store.mjs` keeps it; here a run's end is told to it, a job that would hit the fault waits, and its waiting jobs go on.
 *
 * ONE WAY TO WAIT. Every held job is a delayed job of the queue with the reason `fault`. One that was stopped ends as any job does and is
 * put back in line by the queue's own retry, so that its next attempt is a new one for every counter; at its pickup it waits as the others do.
 *
 * ONE TRY. When it is due, the doctor looks first. Where it finds nothing that fits the cause, the first job picked up takes the try, under
 * its own limits, and all others go on waiting. Where Valkey does not answer nothing is held and no try is taken.
 */

export const FAULT_SWEEP_MS = 60_000;
/** A try nobody has renewed for this long is over: its worker died. A run renews it every five minutes, so two in a row may fail. */
export const FAULT_TRY_LEASE_MS = 16 * 60_000;
/** How soon a job that another machine may take is offered again: that machine has nothing to do until then, so as soon as after a full host. */
export const FAULT_OFFER_MS = 10_000;
/** A closed fault's jobs are looked for this long: one may land in line just after the release looked. */
export const FAULT_RELEASE_MS = 60 * 60_000;
/** The most kept of what a machine or a provider said. */
export const FAULT_SAID_MAX = 500;
const CHECKING_MS = 5 * 60_000;
const LOOK_MAX = 5_000;

/** The task a job works on, or null for one that neither counts nor waits here: what the worker asks for itself has its own rules. */
export function faultTaskOf(job) {
	const d = job?.data;
	if (!d || d.purpose !== undefined || d.council || d.roadmap || d.localEvent || d.replica !== undefined || d.replicas !== undefined) return null;
	const cron = cronJobId(d);
	if (cron !== null) return `cron:${cron}`;
	if (isForgeKind(d.kind)) return workItemOf(d.kind, d.repo, d.target) ?? null;
	if (d.kind !== "local") return null;
	return folderTaskOfJob(d)?.item ?? `folder:${d.folder}|${d.flow ?? d.command ?? ""}`;
}
const automationOf = (d) => d.queuedBy?.digest ?? cronJobId(d) ?? null;
/**
 * What a job was asked, in one value: by which automation, with which skill or command, and in which words (a folder job's task, a comment,
 * a review, a round of follow-up, a choice for one task). Two jobs on one task with one value are the same work, so that of a stopped run and a
 * later one only the later goes. In doubt they differ, and both run: work that nobody does is worse than work done twice.
 */
export const workOf = (d) => hash16(JSON.stringify([automationOf(d), d.flow ?? d.command ?? null, d.task ?? null, d.trigger?.comment?.body ?? null, d.trigger?.review?.body ?? null, d.trigger?.review?.state ?? null, d.followUp ?? null, d.newTask ?? null]));
/** How long each wait of one attempt has lasted (index.mjs). A run that goes again waits anew, or it would end at once of what is over. */
const WAITED = ["subscriptionUsageHeldMs", "subscriptionUsageLastMs", "podmanRestartHoldSinceMs", "podmanRestartHoldLastMs", "netnsKeeperHoldSinceMs", "netnsKeeperHoldLastMs", "netnsKeeperHoldStartedMs", "netnsKeeperLoopSeen",
	"loginSignInHeldMs", "loginSignInLastMs", "loginMissingSinceMs", "loginMissingLastMs"];

/**
 * What a job uses, as far as it is known: each value alone could be what is broken. The part before a bar is the machine, for what is one
 * machine's own: the same image may be sound on another. `effective` is the job once its model is chosen.
 *
 * WHO PAYS (`payer`) is said here alone: the login the job is on at this machine (issue #1605), or the credit that login's plan includes where
 * that pays, or a secret the job itself names, by its reference, or else the machine's own key for the provider. Two logins of one provider are
 * two payers: one that is broken keeps no job of the other.
 */
export function factsOf(job, { host, image, venue, bundle = null, effective = null }) {
	const d = effective ?? job.data;
	// Another agent calls its maker itself, on a sign-in of its own: what is wrong with it keeps no job of pi's, and the other way round (issue #1843).
	const own = AGENT_NAMES.includes(d.agent) && d.agent !== DEFAULT_AGENT ? d.agent : null, provider = effective && own === null && typeof d.provider === "string" ? d.provider : undefined;
	const key = provider === undefined ? undefined : providerKeyCandidates(provider).map((name) => d.secrets?.[name] ?? d.secretFiles?.[name]).find((ref) => ref !== undefined);
	// A login pays before any key (subscription-runtime.mjs `check`), so it is asked first.
	const login = provider === undefined ? null : heldLogin(d, provider);
	const payer = login !== null ? `${host}|${provider}|${login}` : key === undefined ? `${host}|${provider}` : `secret|${hash16(JSON.stringify(key))}`;
	const automation = automationOf(d) ?? undefined, forge = isForgeKind(d.kind) ? d.kind : undefined;
	const here = (value) => (value === undefined || value === null ? undefined : `${host}|${value}`);
	return {
		machine: host, venue: here(d.backend ?? venue), image: here(d.image ?? image),
		automation, automationHere: here(automation), forge, forgeHere: here(forge),
		secrets: d.secrets || d.secretFiles ? here(d.secretsProfile ?? "default") : undefined, bundle: here(bundle),
		provider, providerHere: here(provider), payer: own !== null && effective ? here(own) : provider === undefined ? undefined : payer,
	};
}
/** Whether a stopped run can go again by itself: one whose start used up a one-time word of a person, or that went on from another run, cannot. */
export const goesAgain = (d) => d.recoveryOf === undefined && d.questionContinuation === undefined && d.approvalRequestId === undefined;

export function makeFaultHold({
	store, settings, host, redis,
	// What a job that names none runs on: `{ image, venue }`; and `(args) => record`, the run record of an end (run-history.mjs `buildRecord`).
	defaults = {}, recordOf,
	// `(job) => name | null`: the secret profile its project gives it, beside what the job names itself.
	bundleOf = () => null,
	// `(result, error) => string | null`: the words it ended with, clean of secrets, for the request.
	saidOf = () => null,
	// `() => Queue[]`: the queues this worker takes jobs of; the shared one first. `queueOf(name)`: any queue.
	queues, queueOf,
	// `async () => Queue[]`: every machine's queues, for whether anything waits at all.
	allQueues = async () => queues(),
	// Whether another machine takes jobs of the shared queue too.
	otherMachines = async () => false,
	// `async () => checks | null`: the doctor, run here now, and what it found.
	doctor = async () => null,
	// `async (is, job) => boolean`: whether another job than this one, waiting or running, `is(data)`: a person started the same work again before
	// the fault was seen.
	startedAgain = async () => false,
	// `async (job, run) => {}`: such a run does not go again. All that its end left out is done now.
	stays = async () => {},
	// `async (job) => {}`: what an end closed that the next attempt needs open.
	beforeRetry = async () => {},
	// A stopped run's item is told that it waits, `async (job, run) => comment id | null`, in the comment it has (`run.comment`) where it was told
	// before, and later that it goes on, `(job, run, fault) => false` where that could not be written just now. `job` is as it ended.
	tellHeld = async () => null, tellAgain = async () => {},
	// `(job, reason) => {}`: the operator's own command (`PI_ON_FAILURE`), for the fault.
	page = () => {},
	// `({ id, cause }) => {}`: a fault opened, whatever stopped it: its request waits for a person (issue #1326).
	onOpened = () => {},
	log = () => {}, now = () => Date.now(),
}) {
	const trying = new Map();
	// Null where nobody can say: then a job waits for this machine's own try, and no other machine's fault is closed.
	let elsewhere = null;
	/** The job of a run, or null. One that was moved left only its id on the queue it came from (issue #1715): then it is looked for on this worker's own. */
	const jobAt = async (one) => {
		const job = await queueOf(one.queue).getJob(one.job);
		if (!leftBehind(job)) return job;
		for (const queue of queues()) { const moved = await queue.getJob(one.job); if (moved && !leftBehind(moved)) return moved; }
		return null;
	};
	const lease = (id, run) => store.take(id, { run, untilMs: FAULT_TRY_LEASE_MS });
	const due = (fault) => now() >= fault.nextTryAt && fault.checkedAt >= fault.nextTryAt;
	/** A run that cannot go again, such as an answer's, is the try only where nothing else waits: stopped once more, a person would have to answer anew. */
	const givesWay = async (fault, job) => !goesAgain(job.data) && (await waiting(fault.id).then((jobs) => jobs.some((other) => goesAgain(other.data)), () => true));

	/**
	 * At pickup: null where the job goes on, else `{ fault, until }`. `facts` is what is known of the job so far. One it stopped used all that
	 * its runs share, so the same facts hold it again and it is never paid for twice before a try. `look` asks alone and takes no try: a pool
	 * looks at models it may not draw.
	 */
	async function holds(job, facts, { look = false } = {}) {
		if (!(settings().runs > 0)) return null;
		const state = await store.read();
		if (state === null) return null;
		const run = runIdOf(job);
		for (const fault of openFaults(state).sort((a, b) => a.openedAt - b.openedAt)) {
			if (!needsAll(fault, facts)) continue;
			if (fault.trying?.run === run || due(fault)) {
				if (look && (fault.trying === null || fault.trying.run === run || now() >= fault.trying.until)) continue;
				if (!look && (fault.trying?.run === run || !(await givesWay(fault, job))) && await lease(fault.id, run)) {
					trying.set(run, (trying.get(run) ?? new Set()).add(fault.id));
					continue;
				}
			}
			if (!look) await waited(job);
			const offered = faultHost(fault) !== null && elsewhere === true && job.queueName === queues()[0]?.name;
			return { fault, until: offered ? now() + FAULT_OFFER_MS : Math.max(now() + FAULT_SWEEP_MS, fault.nextTryAt + FAULT_SWEEP_MS) };
		}
		return null;
	}

	/** A try that did not start: it waits for something else, and the next one is at its usual time. */
	async function waited(job) {
		const run = runIdOf(job);
		const ids = trying.get(run);
		if (ids === undefined) return;
		trying.delete(run);
		for (const id of ids) await store.endTry(id, { run, said: "waited" });
	}
	const renew = (job) => {
		const run = runIdOf(job);
		return Promise.all([...(trying.get(run) ?? [])].map((id) => lease(id, run)));
	};

	/** Whether the job runs as a fault's one try: its first attempt that ends is the answer, and no second one is paid for. */
	const isTry = (job) => trying.has(runIdOf(job));

	/**
	 * A job's last attempt, or a try's only one, ended: null where it ends as any does, or `{ id, opened }` where it is a fault's and goes back in line, so that nothing
	 * of what an end does may be done. `facts` is what it used at its pickup. One that `waits` for its machine already (host-outage.mjs) counts,
	 * and is left to that rule.
	 */
	async function ended({ job, result = null, error = null, startedAt, endedAt, facts, waits = false, providerSaid = null }) {
		const task = faultTaskOf(job);
		if (!(settings().runs > 0) || task === null) return null;
		const record = recordOf({ job, result: result ?? undefined, error: error ?? undefined, startedAt, endedAt });
		const cause = error?.faultCause ?? null;
		const said = saidOf(error, providerSaid);
		const run = runIdOf(job);
		trying.delete(run);
		const fault = faultOf({ reason: record.reason, cause, providerFailure: record.providerFailure });
		const at = Date.parse(record.endedAt), turns = record.turns ?? 0;
		const goes = !waits && goesAgain(job.data);
		const did = await store.ended({
			at, startedAt: Date.parse(record.startedAt ?? record.endedAt), run, job: String(job.id), queue: job.queueName, task, fault, reason: record.reason ?? null,
			good: fault === null && record.outcome !== "failed" ? turns > 0 || (record.outcome === "completed" && record.exitCode === 0) : fault === null && turns > 0,
			facts, began: record.reason !== "container-never-started" && ((record.turns ?? null) !== null || (record.exitCode ?? null) !== null), cost: Math.round((record.tokens?.cost ?? 0) * 1e6), said, goes, born: job.timestamp,
			work: workOf(job.data), attempts: (Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0) + 1,
		});
		if (did === null) return null;
		if (did.opened) log("fault_opened", { fault: did.opened.id, cause: did.opened.cause, shared: Object.keys(did.opened.shared), runs: did.opened.runs.length });
		// Said once for a fault, by the run that showed it; one that ends as any other is said by its own end.
		if (did.opened && (goes || waits)) page(job, record.reason ?? "infra");
		if (did.opened) onOpened({ id: did.opened.id, cause: did.opened.cause });
		if (did.closed) { log("fault_closed", { fault: did.closed.id, by: "run" }); soon(); }
		const mine = did.opened ?? did.joined;
		if (mine) soon();
		return mine && goes ? { id: mine.id, opened: did.opened !== null } : null;
	}

	/** The fault's waiting jobs in the queues this worker serves, the oldest first. */
	async function waiting(id, among = queues()) {
		const found = [];
		for (const queue of among) {
			const raw = await redis.zrange(queueKeyOf(queue, QUEUE_KEY.delayed), 0, LOOK_MAX, "WITHSCORES");
			for (let i = 0; i + 1 < raw.length; i += 2) {
				const record = parseDefer(await redis.hmget(deferKey(raw[i]), ...DEFER_FIELDS));
				if (record?.why !== "fault" || record.fault !== id || !recordMatchesDue(record, dueOfScore(raw[i + 1]))) continue;
				const job = await queue.getJob(raw[i]);
				if (job) found.push(job);
			}
		}
		return found.sort((a, b) => a.timestamp - b.timestamp);
	}
	/**
	 * A schedule keeps one run in line, the oldest. Its next is made as one is picked up, and a job held here was: a night would else end in a
	 * paid run for each hour of it. Those taken out never started, and the schedule itself goes on. A run that a person started from it is no such
	 * run, and one of the schedule as it was before an edit is not the same. Nor is a test of main (issue #1581): the look at main waits for the one it
	 * asked for last, and an earlier one ends by itself before it costs anything.
	 */
	async function oncePerSchedule(id) {
		const seen = new Set();
		const jobs = (await waiting(id)).filter((job) => cronJobId(job.data) !== null && job.data.enqueueNonce === undefined && job.data.mainCheck === undefined);
		const stopped = (job) => job.data.faultAgain !== undefined;
		for (const job of [...jobs.filter(stopped), ...jobs.filter((one) => !stopped(one))]) {
			const cron = cronJobId(job.data), key = JSON.stringify([cron, job.data.folder ?? job.data.repo, workOf(job.data)]);
			if (stopped(job) || !seen.has(key)) {
				seen.add(key);
				continue;
			}
			if (await job.remove().then(() => true, () => false)) {
				await redis.del(deferKey(String(job.id)));
				log("schedule_run_dropped", { jobId: job.id, schedule: cron, fault: id });
			}
		}
	}
	// Another worker, or a person, may have been first: then it is in line already.
	const promote = (job) => job.promote().then(() => true, () => false);

	/** Each stopped run goes back in line, once: the job must still be as it ended. One whose work has a later run stays as it is, and ends as any does. */
	async function backInLine(fault, ends) {
		for (const one of fault.runs.filter((run) => run.backAt === null && run.goes).sort((a, b) => a.born - b.born)) {
			const same = (run) => run.run === one.run && run.at === one.at;
			// `unless` names a field that another worker's pass may have set first: then nothing is written, and it answers false.
			const mark = (fields, unless = null) => store.patch(fault.id, (kept) => (unless !== null && kept.runs.some((run) => same(run) && run[unless]) ? null : { runs: kept.runs.map((run) => (same(run) ? { ...run, ...fields } : run)) }));
			const job = await jobAt(one);
			const state = job ? await job.getState() : null;
			// Its worker records the end before the queue has it.
			if (state === "active" && job.attemptsMade < one.attempts && now() - one.at < CHECKING_MS) continue;
			const over = job && { id: job.id, data: job.data, queueName: one.queue, finishedOn: job.finishedOn ?? one.at };
			const ended = ["failed", "completed"].includes(state) && job.timestamp === one.born && job.attemptsMade === one.attempts;
			// Another worker's pass, or one that died here, had it in line before it could say so.
			const inLine = job !== undefined && job !== null && !ended && job.timestamp === one.born && job.data.faultAgain?.id === fault.id && job.data.faultAgain.at === one.at;
			// Where that could not be asked the next look asks again. A queue too long to read, or minutes without an answer, is a doubt: then it goes.
			const started = inLine || !ended ? false : await startedAgain((data) => faultTaskOf({ id: null, data }) === one.task && workOf(data) === one.work, job).catch((error) => {
				log("fault_work_unread", { jobId: one.job, fault: fault.id, error: typeof error?.code === "string" ? error.code : "error" });
				return error?.code === "queue-long" || now() - one.at >= CHECKING_MS ? false : null;
			});
			if (started === null) continue;
			const later = !inLine && ended && (started || ends.some((end) => laterRun(one, end)));
			if (!inLine && (later || !ended)) {
				// The one whose own end was seen as the fault's has said nothing yet, to nobody. Said first and marked then, by one worker at a time:
				// where that one dies in between it is said once more, and never not at all.
				if (later && one.quiet) {
					const mine = await store.patch(fault.id, (kept) => (kept.runs.some((run) => same(run) && (run.backAt !== null || now() - (run.endingAt ?? 0) < CHECKING_MS)) ? null : { runs: kept.runs.map((run) => (same(run) ? { ...run, endingAt: now() } : run)) }));
					if (!mine) continue;
					if (!(await stays(job, one).then(() => true, () => false))) continue;
				}
				await mark({ backAt: now(), gone: true }, "backAt");
				continue;
			}
			if (ended) {
				for (const key of WAITED) delete job.data[key];
				await job.updateData({ ...job.data, faultAgain: { id: fault.id, began: one.began === true, at: one.at } });
				await beforeRetry(job);
				// Refused where another pass was first: the next look finds it in line.
				if (!(await job.retry(state).then(() => true, () => false))) { again = true; continue; }
			}
			if (await mark({ backAt: now() }, "backAt")) log("job_waits_for_fault", { jobId: one.job, fault: fault.id });
			// Said once, by whoever marked it first, and again where it was told that the fault is over and it came back.
			if (one.says !== "held" && (await store.patch(fault.id, (kept) => (kept.runs.some((run) => same(run) && run.says === "held") ? null : { runs: kept.runs.map((run) => (same(run) ? { ...run, says: "held" } : run)) })))) {
				const comment = await tellHeld(over, one);
				if (comment && comment !== one.comment) await mark({ comment });
			}
		}
	}

	/** The fault is over: its jobs go on, the oldest first. */
	async function release(fault, ends) {
		await backInLine(fault, ends);
		await oncePerSchedule(fault.id);
		let promoted = 0;
		for (const job of await waiting(fault.id)) if (await promote(job)) promoted += 1;
		if (promoted > 0) log("fault_released", { fault: fault.id, promoted });
		for (const one of fault.runs.filter((run) => run.comment && run.says === "held" && !run.gone)) {
			const says = (from, to) => store.patch(fault.id, (kept) => (kept.runs.some((run) => run.run === one.run && run.says === from) ? { runs: kept.runs.map((run) => (run.run === one.run ? { ...run, says: to } : run)) } : null));
			const job = (await says("held", "over")) ? await jobAt(one) : null;
			// Not written for a moment's trouble: the next look tells it.
			if (job && (await tellAgain(job, one, fault)) === false) await says("over", "held");
		}
	}

	/** The doctor's checks, or null where it could not look in time: then nothing says that a try is of no use. */
	function lookNow() {
		let timer;
		const late = new Promise((resolve) => { timer = setTimeout(resolve, CHECKING_MS, null); });
		return Promise.race([Promise.resolve().then(doctor).catch(() => null), late]).finally(() => clearTimeout(timer));
	}

	/** Nothing waits for it: its jobs were cancelled, or their automation was changed, and no job may ever match it again. After a day of that it is over. */
	async function idle(fault) {
		const some = (await waiting(fault.id, await allQueues())).length > 0;
		if (some !== ((fault.idleSince ?? null) === null)) await store.patch(fault.id, () => ({ idleSince: some ? null : now() }));
		else if (!some && now() - fault.idleSince > FAULT_WINDOW_MS) {
			await store.letGo(fault.id, null, "idle");
			return (again = true);
		}
		return false;
	}

	/** The next try is due: the doctor looks, on the machine the fault is of, and then the oldest job may take it. */
	async function round(fault) {
		const at = now();
		if (at < fault.nextTryAt || (fault.trying !== null && at < fault.trying.until)) return;
		if (faultHost(fault) !== null && faultHost(fault) !== host) {
			// Its machine has not looked for a day: nothing waits for it there, and it asks again by itself when it is back.
			if (at - fault.nextTryAt > FAULT_WINDOW_MS) await store.letGo(fault.id, null, "gone");
			return;
		}
		if (await idle(fault)) return;
		if (!due(fault)) {
			const claimed = await store.patch(fault.id, (one) => (one.checking && at < one.checking.until ? null : { checking: { host, until: at + CHECKING_MS } }));
			if (!claimed) return;
			const finding = findingOf(await lookNow(), fault.cause);
			await store.patch(fault.id, () => ({ checking: null, checkedAt: now(), doctor: { at: now(), host, finding } }));
			// A finding may be an old one that has nothing to do with it: from the second day on it no longer keeps a job from trying.
			if (finding !== null && at - fault.openedAt < FAULT_WINDOW_MS) {
				await store.endTry(fault.id, { said: "doctor" });
				return;
			}
		}
		// The oldest that has not tried yet, so that one with a trouble of its own does not keep the others; then the one whose try is longest ago.
		const triedAt = (job) => fault.tries.findLastIndex((one) => one.run === runIdOf(job));
		const [next] = (await waiting(fault.id)).sort((a, b) => goesAgain(b.data) - goesAgain(a.data) || triedAt(a) - triedAt(b));
		if (next) await promote(next);
	}

	let running = null, again = false, timer = null, closed = false;
	async function pass() {
		const state = await store.read();
		if (state === null) return;
		if (openFaults(state).length > 0) elsewhere = await otherMachines().catch((err) => {
			log("fault_machines_unread", { error: typeof err?.code === "string" ? err.code : "error" });
			return null;
		});
		for (const fault of state.faults) {
			try {
				if (fault.closedAt !== null) {
					if (now() - fault.closedAt < FAULT_RELEASE_MS) await release(fault, state.ends);
				} else if (!(settings().runs > 0)) {
					// Switched off on this machine: its own faults are over, and one that others may meet too is theirs, or over once nothing waits.
					if (faultHost(fault) === host || elsewhere === false) await store.letGo(fault.id, null, "off").then(() => { again = true; });
					else await idle(fault);
				} else {
					await backInLine(fault, state.ends);
					await oncePerSchedule(fault.id);
					await round(fault);
				}
			} catch (error) {
				log("fault_sweep_failed", { fault: fault.id, code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
	}
	/** One pass at a time; a word that comes during one is followed by another. */
	function sweep() {
		again = true;
		return (running ??= (async () => {
			while (again && !closed) {
				again = false;
				await pass();
			}
		})().finally(() => { running = null; }));
	}
	/** This machine's runtime answers again, as `host-outage.mjs` proved: what waits for that is tried now, whatever the hour. */
	async function wellAgain() {
		for (const fault of openFaults((await store.read()) ?? { faults: [] })) {
			if (fault.cause === "runtime" && faultHost(fault) === host && fault.trying === null) await store.patch(fault.id, () => ({ nextTryAt: now(), checkedAt: now() }));
		}
		soon();
	}
	/** Whether job `id`, which the queue says ended, goes back in line in a moment. A store that does not answer cannot say no. */
	async function owes(id) {
		if (!(settings().runs > 0)) return false;
		const state = await store.read();
		return state === null || state.faults.some((fault) => fault.runs.some((run) => run.job === id && run.goes && run.backAt === null && now() - run.at < CHECKING_MS));
	}
	const soon = () => void setTimeout(() => void sweep(), 1_000).unref?.();
	return {
		/** What the job uses, or null for one that neither counts nor waits here. */
		facts: (job, effective = null) => (settings().runs > 0 && faultTaskOf(job) !== null ? factsOf(job, { host, ...defaults, bundle: bundleOf(job), effective }) : null),
		holds, isTry, ended, waited, renew, sweep, soon, waiting, wellAgain, owes,
		start() {
			timer = setInterval(() => void sweep(), FAULT_SWEEP_MS);
			timer.unref?.();
			soon();
		},
		async close() {
			closed = true;
			clearInterval(timer);
			await running?.catch(() => {});
		},
	};
}
