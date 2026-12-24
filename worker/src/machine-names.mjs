/**
 * Every place in Valkey that carries a machine's name, and what becomes of each when the machine takes another name or leaves
 * the fleet (issue #1361, DES-MACHINE-LEAVES-NOTHING-UNREAD). One table, held to the code by `machine-names.test.mjs`: a key
 * built from a machine's name that is not in it fails that test, so a new one cannot be forgotten here.
 *
 *   moved    it says something about the machine that its new name must know too
 *   removed  its owner writes it again under the new name, or nobody does once the machine is gone
 *   expires  a claim, an answer or a session of minutes, which its own expiry ends
 *   holds    work bound to the machine: while there is any, neither a rename nor a retirement starts
 *   kept     what happened, under the name the machine had then: run records are never rewritten
 *   shared   a receiver's: it keeps its own name, and writes it again at its next beat
 */
import { approvalDueKey } from "./approval-state.mjs";
import { diskHeldKey, diskKey } from "./disk-guard.mjs";
import { backupsKey } from "./backup-record.mjs";
import { JOB_FIELD, QUEUE_KEY, STALLED_FAILED_REASON, dueOfScore, isSchedulerJobId, jobKeyOf, jobLockKeyOf, queueKeyOf, scheduledForMillis } from "./bullmq-internals.mjs";
import { DOCTOR_HOSTS, doctorKey } from "./doctor-results.mjs";
import { HOOK_HOSTS, hookRunsKey } from "./hook-runs.mjs";
import { hostLoadsKey } from "./host-loads.mjs";
import { HOST_RETRY_HOSTS_KEY, faultKey, hostRetryKey } from "./host-lost.mjs";
import { HOST_SET, hostKey, readLiveHosts } from "./host-registry.mjs";
import { onlyThere, placeJob } from "./job-placement.mjs";
import { moveClaims } from "./machine-claims.mjs";
import { MACHINE_LIMITS } from "./machine-contract.mjs";
import { QUEUE, hostQueueName } from "./queue.mjs";
import { RECOVER_PENDING_KEY, pointedJobDirs } from "./recovery-queue.mjs";
import { SANDBOX_INVENTORY_HOSTS, sandboxInventoryKey } from "./sandbox-inventory.mjs";
import { hostSkillsKey } from "./skill-asks.mjs";
import { subscriptionStatusKey } from "./subscription-status.mjs";
import { UPDATES_HOSTS, updatesAppliedKey, updatesLookKey, updatesPiUpdateKey } from "./updates.mjs";
import { WORKER_NAME_RE, hostRequestsQueueName, sandboxPrepareQueueName } from "./worker-name.mjs";

/** Where each job of a machine that leaves goes: chosen once, so a move that was cut short never puts one job on two queues. */
export const hostMovingKey = (host) => `host:moving:${host}`;

const place = (family, fate, rest = {}) => Object.freeze({ family, fate, ...rest });
/** By key family (the text before the name). `of` builds the key, `set` is the index that lists the machine's name too. */
export const NAME_KEYS = Object.freeze([
	place("host:h", "removed", { of: hostKey, set: HOST_SET }),
	place("host:disk", "removed", { of: diskKey }),
	place("host:disk-held", "moved", { of: diskHeldKey }),
	place("host:fault", "removed", { of: faultKey }),
	place("host:backups", "removed", { of: backupsKey }),
	place("host:moving", "removed", { of: hostMovingKey }),
	place("host:retry", "holds", { of: hostRetryKey, set: HOST_RETRY_HOSTS_KEY }),
	place("doctor:h", "removed", { of: doctorKey, set: DOCTOR_HOSTS }),
	place("doctor:loads", "removed", { of: hostLoadsKey }),
	place("updates:h", "removed", { of: updatesLookKey, set: UPDATES_HOSTS }),
	place("updates:applied", "removed", { of: updatesAppliedKey }),
	place("updates:pi-update", "removed", { of: updatesPiUpdateKey }),
	place("skills:host", "removed", { of: hostSkillsKey }),
	place("dispatch:subscription-status", "removed", { of: subscriptionStatusKey }),
	place("sandbox:inventory:h", "removed", { of: sandboxInventoryKey, set: SANDBOX_INVENTORY_HOSTS }),
	place("hook:h", "removed", { of: hookRunsKey, set: HOOK_HOSTS }),
	place("host:retried", "expires"), place("host:ran", "expires"), place("host:retry-slot", "expires"),
	place("host:login", "expires"), place("host:req:pending", "expires"), place("host:req:result", "expires"),
	place("sandbox:prepare:pending", "expires"), place("sandbox:shell", "expires"), place("sandbox:notice", "expires"),
	place("trigger-fire", "expires"),
	place("host:retired", "kept"),
	place("receiver:h", "shared"), place("poller:h", "shared"),
]);
/** The machine's own queues, by the text before the name. */
export const NAME_QUEUES = Object.freeze([
	Object.freeze({ family: QUEUE, of: hostQueueName }),
	Object.freeze({ family: "pi-sandbox-prepare", of: sandboxPrepareQueueName }),
	Object.freeze({ family: "pi-host-requests", of: hostRequestsQueueName }),
]);
/** Values that hold a machine's name inside them, in no key of its own: what a rename or a retirement does about each. */
export const NAME_VALUES = Object.freeze({
	"approval:due by the digest of a name": "holds", "questions whose answer goes on in a kept conversation": "holds", "tasks:folder": "holds",
	"claims on its own queue (machine-claims.mjs)": "moved", "run:recover:pending": "holds", "run:checkpoint": "holds", "resident:status": "kept", "resident:segments": "kept", "run records and the run mirror": "kept", "scope, endpoint, lock and resident leases": "expires",
});
/** The files that hold it. `holds`: the machine's owner changes them first. */
export const NAME_FILES = Object.freeze({
	".env PI_WORKER_NAME": "moved", "triggers.json residents.*.worker": "holds", "triggers.json run.worker": "kept", "auth-connections.json ownerHost": "holds", "sandbox manifests": "holds", "run history and audit": "kept",
});

const HELD_STATES = Object.freeze(["waiting", "paused", "prioritized", "delayed"]);
/**
 * The jobs in line on `queue`, and those a machine runs from it: `{ waiting, active }`. A schedule's next run is no job in line:
 * whoever has the schedule makes it again. One whose time has come is, for a worker with no free slot leaves it where it is; on a
 * machine that is `gone` nobody was there to take it, and it goes with its schedule.
 */
export async function jobsOn(queue, { now = Date.now(), gone = false } = {}) {
	const [line, later, active] = await Promise.all([queue.getJobs(HELD_STATES.filter((s) => s !== "delayed"), 0, -1), queue.getJobs(["delayed"], 0, -1), queue.getJobs(["active"], 0, -1)]);
	const waiting = [...line, ...later.filter((j) => j && !(isSchedulerJobId(j.id) && (gone || scheduledForMillis(j.id) > now)))].filter(Boolean);
	// One that went from one list to the other between the reads is one job.
	return { waiting: [...new Map(waiting.map((j) => [j.id, j])).values()], active: active.filter(Boolean) };
}

const lockedOn = async (queue, job) => Number(await (await queue.client).exists(jobLockKeyOf(queue, job.id))) === 1;

const HELD_BACK_MS = 3_600_000;
/**
 * Give the jobs in line on `from` to the queue `placeOf(job)` answers, each under its own id and its own date; one it answers null for
 * stays. Added first and removed after, so a crash between leaves it on both; done again, the add of an id that is there changes
 * nothing. `from` has no reader by then: its machine has another name or no worker. An attempt a job has used stays used, and its
 * duplicate window stays behind, or the other queue's window for the same work would drop it. One whose id another job has there
 * already stops the move and stays, a schedule's run aside: the same id is the same run. `dataOf(job, over)` is its data there.
 *
 * A RUN THAT WAS CUT SHORT IS ENDED, NEVER RUN AGAIN: one a stall check marked so, and one that is active with nobody's lock on it. It
 * goes along with that mark, so the next pickup fails it as every stalled job is, with its comment and its record, and starts
 * nothing. It is held back until the mark is on it. `{ moved, stayed }`, each a list of ids.
 */
export async function moveJobs(from, placeOf, { dataOf = (job) => job.data } = {}) {
	const { waiting, active } = await jobsOn(from);
	const redis = await from.client;
	const moved = [], stayed = [];
	const lost = [];
	for (const job of active) (await lockedOn(from, job) ? stayed : lost).push(job);
	for (const job of [...waiting, ...lost]) {
		const over = lost.includes(job) ? STALLED_FAILED_REASON : job.deferredFailure;
		const to = await placeOf(job, over !== undefined);
		if (to === null) { stayed.push(job); continue; }
		const score = await redis.zscore(queueKeyOf(from, QUEUE_KEY.delayed), job.id);
		const due = score === null || score === undefined ? null : dueOfScore(Number(score));
		const { repeat: _repeat, repeatJobKey: _key, parent: _parent, deduplication: _window, debounce: _older, ...opts } = job.opts ?? {};
		const made = Number(job.attemptsMade ?? 0);
		await to.add(job.name, dataOf(job, over !== undefined), { ...opts, jobId: job.id, timestamp: job.timestamp, ...(over === undefined ? { delay: due === null ? 0 : Math.max(0, due - job.timestamp), attempts: Math.max(1, (opts.attempts ?? 1) - made) } : { delay: Math.max(0, Date.now() - job.timestamp) + HELD_BACK_MS }) });
		const there = await to.getJob(job.id);
		if (!there || (there.timestamp !== job.timestamp && !isSchedulerJobId(job.id))) throw Object.assign(new Error("another job has this job's id"), { code: "JOB_ID_TAKEN" });
		if (over !== undefined && await there.isDelayed()) {
			await redis.hset(jobKeyOf(to, job.id), JOB_FIELD.deferredFailure, over, JOB_FIELD.stalls, "1", JOB_FIELD.attempts, String(made));
			await there.promote();
		}
		// BullMQ removes no run of a schedule that stands, and nobody reads this one's any more.
		if (job.repeatJobKey) await from.removeJobScheduler(job.repeatJobKey);
		await job.remove();
		moved.push(job.id);
	}
	return { moved, stayed: stayed.map((job) => job.id) };
}

/** The live machines but `host`, by the registry. Throws where it was not read whole: what only `host` can run is then not known. */
async function othersThan(redis, host) {
	const fleet = await readLiveHosts(redis, { prune: false });
	const short = fleet?.incomplete && (!Array.isArray(fleet.unreadHosts) || fleet.unreadHosts.length === 0 || fleet.unreadHosts.some((name) => name !== host));
	if (fleet?.unreachable || short || !Array.isArray(fleet?.hosts)) throw new Error("the machines were not read");
	return fleet.hosts.filter((h) => h.name !== host);
}

/**
 * The jobs in line for a machine that leaves, given to the machines that stay (`onlyThere` and `placeJob`, job-placement.mjs): the
 * shared queue, or another machine's own where only some can run it. One only this machine may run stays, and so does one whose
 * lock still runs. Then every claim on its queue names the queue its job is on now. `{ moved, stayed }`, as `moveJobs`.
 */
export async function giveJobsAway(redis, host, { open }) {
	const others = await othersThan(redis, host);
	const place = placeJob({ readHosts: () => others });
	const from = open(hostQueueName(host));
	const queues = new Map();
	const at = (name) => { if (!queues.has(name)) queues.set(name, open(name)); return queues.get(name); };
	try {
		// Its schedules end first, each with its next run: a run of one that stands could not be cancelled.
		for (const { key } of await from.getJobSchedulers(0, -1, true)) await from.removeJobScheduler(key);
		const got = await moveJobs(from, async (job, over) => {
			if (!over && onlyThere(job, others)) return null;
			// First write wins: the same job goes to the same queue however often this runs, whatever the fleet is by then.
			await redis.hsetnx(hostMovingKey(host), job.id, over ? QUEUE : await place(job.id, job.data));
			return at(await redis.hget(hostMovingKey(host), job.id));
			// One that only ends here is not taken up again from a checkpoint on the machine that leaves.
		}, { dataOf: (job, over) => { if (!over) return job.data; const { recover: _recover, ...data } = job.data ?? {}; return data; } });
		const went = Object.entries(await redis.hgetall(hostMovingKey(host)));
		await moveClaims(redis, hostQueueName(host), (ids) => went.find(([id]) => ids.some((one) => typeof one === "string" && one !== "" && id.endsWith(one)))?.[1] ?? QUEUE);
		return got;
	} finally {
		await Promise.all([from, ...queues.values()].map((q) => q.close().catch(() => {})));
	}
}

/**
 * The queues of a machine that is gone or has another name now: removed with everything they held. `open(name)` answers a queue
 * handle of the caller's, which it closes. A job in line on `pi-jobs@<name>` stops it, since a queue nobody reads is the one
 * thing this must never remove work with.
 */
export async function removeQueues(host, { open }) {
	for (const { family, of } of NAME_QUEUES) {
		const queue = open(of(host));
		try {
			if (family === QUEUE) {
				const { waiting, active } = await jobsOn(queue);
				if (waiting.length > 0 || active.length > 0) return { ok: false, jobs: waiting.length + active.length };
			}
			await queue.pause();
			await queue.obliterate({ force: true });
		} finally {
			await queue.close().catch(() => {});
		}
	}
	return { ok: true };
}

/** The runs a machine had begun when it went: active, and `all` where nobody has renewed one's lock for a lock's length. */
export async function cutShort(redis, host, { open }) {
	const queue = open(hostQueueName(host));
	try {
		const { active } = await jobsOn(queue);
		const locks = await Promise.all(active.map((j) => redis.exists(jobLockKeyOf(queue, j.id))));
		return { all: locks.every((v) => Number(v) === 0), ids: active.map((j) => j.id) };
	} finally {
		await queue.close().catch(() => {});
	}
}

/**
 * The name's own keys: moved to `to` where the table says so and a name is given, else removed. Each step may run again.
 * RENAMENX, so a machine that already wrote its own under the new name keeps it.
 */
export async function clearNameKeys(redis, host, { to = null } = {}) {
	if (!WORKER_NAME_RE.test(host ?? "") || (to !== null && !WORKER_NAME_RE.test(to))) throw new TypeError("a machine's name is needed");
	let removed = 0;
	for (const { of, set, fate } of NAME_KEYS) {
		if (typeof of !== "function") continue;
		const key = of(host);
		if (fate === "moved" && to !== null && Number(await redis.exists(key)) === 1) await redis.renamenx(key, of(to));
		// A hold is only ever empty here (`boundTo` refused otherwise), and an empty hash is no key at all.
		if (fate !== "holds") removed += Number(await redis.del(key));
		if (set !== undefined && (fate !== "holds" || Number(await redis.exists(key)) === 0)) await redis.srem(set, host);
	}
	return { removed };
}

/** Whether anything in Valkey already goes by `name`: a machine that beats, work on its queue, or a hold. */
export async function nameTaken(redis, name, { open }) {
	if (Number(await redis.exists(hostKey(name), hostRetryKey(name), diskHeldKey(name))) > 0) return true;
	const queue = open(hostQueueName(name));
	try {
		const { waiting, active } = await jobsOn(queue);
		return waiting.length + active.length > 0;
	} finally {
		await queue.close().catch(() => {});
	}
}

const shown = (names) => names.filter((n) => typeof n === "string" && /^[A-Za-z0-9._:@/-]{1,128}$/.test(n)).slice(0, MACHINE_LIMITS.boundNames);
const row = (what, names) => ({ what, count: names.length, names: shown(names) });

/** Whether anything in Valkey goes by `name` at all: a key of its own, or a queue. A retired machine's own record is not one. */
export async function nameKnown(redis, name, { open }) {
	const keys = NAME_KEYS.filter(({ of, fate }) => typeof of === "function" && fate !== "kept").map(({ of }) => of(name));
	for (const { of } of NAME_QUEUES) {
		const queue = open(of(name));
		try { keys.push(queueKeyOf(queue, QUEUE_KEY.meta)); } finally { await queue.close().catch(() => {}); }
	}
	return Number(await redis.exists(...keys)) > 0;
}

/** The automations of a parsed triggers file that are switched on and name `host` as the machine they run on, each by its own id. */
export const automationsOn = (triggers, host) => triggers.flatMap((t, i) => (t?.run?.worker === host && t.off !== true ? [typeof t.on?.id === "string" ? t.on.id : `automation-${i + 1}`] : []));

/** The failed jobs on a machine's own queue: they go with it, their run records stay. */
export async function failedOn(host, { open }) {
	const queue = open(hostQueueName(host));
	try { return Number((await queue.getJobCounts("failed")).failed ?? 0); } finally { await queue.close().catch(() => {}); }
}

/**
 * What Valkey holds that is bound to `host`: rows of `MACHINE_BOUND`'s words, those with nothing left out. `questions()` the open
 * questions and `tasks()` the folder tasks, as their stores read them. Throws where a read fails or answers null.
 */
export async function boundInValkey(redis, host, { open, gone = false, questions = async () => [], tasks = async () => [] }) {
	const queue = open(hostQueueName(host));
	const prepare = open(sandboxPrepareQueueName(host));
	try {
		const { waiting, active } = await jobsOn(queue, { gone });
		const preparing = await jobsOn(prepare);
		const pending = (await redis.zrange(RECOVER_PENDING_KEY, 0, -1)).map((m) => { try { return JSON.parse(m); } catch { return null; } }).filter((m) => m?.host === host).map((m) => m.id);
		const others = waiting.length > 0 ? await othersThan(redis, host) : [];
		const [here, any] = [waiting.filter((j) => j.deferredFailure === undefined && onlyThere(j, others)), waiting.filter((j) => j.deferredFailure !== undefined || !onlyThere(j, others))];
		const [asked, folder] = await Promise.all([questions(), tasks()]);
		if (!asked || !folder || folder.some((r) => r.task === null)) throw new Error("what waits for a person was not read");
		const pointed = [...(await pointedJobDirs({ redis, hostName: host }))];
		return [
			row("running", active.map((j) => j.id)),
			row("queued", any.map((j) => j.id)),
			row("pinned", here.map((j) => j.id)),
			row("retrying", Object.keys(await redis.hgetall(hostRetryKey(host)))),
			row("preparing", [...preparing.waiting, ...preparing.active].map((j) => j.id)),
			row("recovery", [...new Set([...pending, ...pointed])]),
			row("approval", await redis.zrange(approvalDueKey(host), 0, -1)),
			row("question", asked.filter((q) => q.host === host).map((q) => q.id)),
			row("folder-task", folder.filter(({ task }) => !task.closed && (task.host === host || task.change?.host === host)).map(({ item }) => item)),
		].filter((r) => r.count > 0);
	} finally {
		await Promise.all([queue.close().catch(() => {}), prepare.close().catch(() => {})]);
	}
}

/** What this machine itself holds, from its own files: `residents`, `automations`, `sandboxes` and `connections` the names each read gave. */
export const boundHere = ({ running = [], residents = [], automations = [], sandboxes = [], connections = [] }) => [row("running", running), row("resident", residents), row("automation", automations), row("sandbox", sandboxes), row("subscription", connections)].filter((r) => r.count > 0);

/** Two lists of bound rows as one, in `order`, a kind in both said once with the larger count. */
export function mergeBound(order, ...lists) {
	const by = new Map();
	for (const r of lists.flat()) if ((by.get(r.what)?.count ?? 0) < r.count) by.set(r.what, r);
	return order.filter((what) => by.has(what)).map((what) => by.get(what));
}
