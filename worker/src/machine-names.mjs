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
import { QUEUE_KEY, STALLED_FAILED_REASON, isSchedulerJobId, jobLockKeyOf, leftBehind, queueJobWentTo, queueKeyOf, scheduledForMillis } from "./bullmq-internals.mjs";
import { DOCTOR_HOSTS, doctorKey } from "./doctor-results.mjs";
import { HOOK_HOSTS, HOOK_KINDS, hookRunsKey } from "./hook-runs.mjs";
import { hostLoadsKey } from "./host-loads.mjs";
import { HOST_RETRY_HOSTS_KEY, faultKey, hostRetryKey } from "./host-lost.mjs";
import { HOST_SET, hostKey, readLiveHosts } from "./host-registry.mjs";
import { SEEN_SET, seenKey } from "./host-seen.mjs";
import { onlyThere, placeAway, placeJob } from "./job-placement.mjs";
import { AGENT_USE_KEY, agentJobsUseField } from "./agent-use.mjs";
import { givenGoneKey, givenLookKey, givenStoreKey, moveGiven } from "./given.mjs";
import { moveLooks } from "./knowledge-looks.mjs";
import { markAuditCopyGone } from "./resident-audit-copy.mjs";
import { moveClaims } from "./machine-claims.mjs";
import { MACHINE_LIMITS } from "./machine-contract.mjs";
import { carryIds, endSchedules, moveOne, removeIdle } from "./machine-queue.mjs";
import { QUEUE, hostQueueName } from "./queue.mjs";
import { RECOVER_PENDING_KEY, pointedJobDirs } from "./recovery-queue.mjs";
import { SANDBOX_INVENTORY_HOSTS, sandboxInventoryKey } from "./sandbox-inventory.mjs";
import { hostSkillsKey } from "./skill-asks.mjs";
import { subscriptionStatusKey } from "./subscription-status.mjs";
import { UPDATES_HOSTS, updatesAppliedKey, updatesLookKey, updatesPiUpdateKey } from "./updates.mjs";
import { WORKER_NAME_RE, hostRequestsQueueName, sandboxPrepareQueueName } from "./worker-name.mjs";

/** Where each job of a machine that leaves goes, so the claims on it can follow (`moveClaims`), also after a move that was cut short. */
export const hostMovingKey = (host) => `host:moving:${host}`;

/**
 * A machine that is being renamed or retired says so here before it looks whether a fleet upgrade is on, and an upgrade that begins is
 * in Valkey before it looks here: whichever comes second sees the other, and does not begin. It ends by itself after a day.
 */
export const hostChangingKey = (host) => `host:changing:${host}`;
export const CHANGING_MS = 24 * 3_600_000;
/** The console's own record of a fleet upgrade (admin/src/fleet-upgrade.mjs), open while it runs or stands still. */
export const FLEET_UPGRADE_KEY = "fleet:upgrade";
/** Whether an upgrade of the fleet is on. One that does not read is taken for one: it is a newer console's. */
export async function fleetUpgrading(redis) {
	const raw = await redis.get(FLEET_UPGRADE_KEY);
	if (raw === null || raw === undefined) return false;
	try { return !["done", "ended"].includes(JSON.parse(raw)?.state); } catch { return true; }
}
/** Mark `host` as changing: false, and no mark, while a fleet upgrade is on. */
export async function markChanging(redis, host, op) {
	await redis.set(hostChangingKey(host), op, "PX", CHANGING_MS);
	if (!(await fleetUpgrading(redis))) return true;
	await redis.del(hostChangingKey(host));
	return false;
}

const place = (family, fate, rest = {}) => Object.freeze({ family, fate, ...rest });
/** By key family (the text before the name). `of` builds the key, `set` is the index that lists the machine's name too. */
export const NAME_KEYS = Object.freeze([
	place("host:h", "removed", { of: hostKey, set: HOST_SET }),
	place("host:seen", "removed", { of: seenKey, set: SEEN_SET }),
	place("host:disk", "removed", { of: diskKey }),
	place("host:disk-held", "moved", { of: diskHeldKey }),
	place("host:fault", "removed", { of: faultKey }),
	place("host:backups", "removed", { of: backupsKey }),
	place("host:moving", "removed", { of: hostMovingKey }),
	place("host:changing", "removed", { of: hostChangingKey }),
	place("host:retry", "holds", { of: hostRetryKey, set: HOST_RETRY_HOSTS_KEY }),
	// Issue #1895: the files on their way to it (`given:look:<name>`), and those it is to delete (`given:gone:<name>`).
	// And the id of its store (`given:store:<name>`).
	place("given:store", "moved", { of: givenStoreKey }), place("given:look", "moved", { of: givenLookKey }), place("given:gone", "moved", { of: givenGoneKey }),
	place("doctor:h", "removed", { of: doctorKey, set: DOCTOR_HOSTS }),
	place("doctor:loads", "removed", { of: hostLoadsKey }),
	place("updates:h", "removed", { of: updatesLookKey, set: UPDATES_HOSTS }),
	place("updates:applied", "removed", { of: updatesAppliedKey }),
	place("updates:pi-update", "removed", { of: updatesPiUpdateKey }),
	place("skills:host", "removed", { of: hostSkillsKey }),
	place("dispatch:subscription-status", "removed", { of: subscriptionStatusKey }),
	place("sandbox:inventory:h", "removed", { of: sandboxInventoryKey, set: SANDBOX_INVENTORY_HOSTS }),
	place("hook:h", "removed", { of: hookRunsKey, set: HOOK_HOSTS }),
	place("hook:n:h", "removed", { of: HOOK_KINDS.needs.key, set: HOOK_KINDS.needs.index }),
	place("host:retried", "expires"), place("host:ran", "expires"), place("host:retry-slot", "expires"),
	// Issue #1567: `run:<queue>:<job>` and `<question>`, whose value names the machine. A sandbox waits only while its worker lives.
	place("run:question:pause", "expires"),
	place("host:login", "expires"), place("host:login-now", "expires"), place("host:req:pending", "expires"), place("host:req:result", "expires"),
	place("sandbox:prepare:pending", "expires"), place("sandbox:shell", "expires"), place("sandbox:notice", "expires"),
	place("trigger-fire", "expires"),
	place("host:name", "expires"), place("host:retired", "kept"), place("host:renamed", "kept"),
	// Issue #1382: what its always-on automations did, for the days a copy lives. `clearNameKeys` says in `resident:audit-hosts` that it is gone.
	place("resident:audit", "kept"),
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
	// Issue #1605: which machine kept the logins a run was started on. A login holds a rename and a retirement back, and so does a run that needs
	// one, so only a note of a login that was taken out by hand has an old name: `nameNowOf` (machine-journal.mjs) says what it is called now.
	"dispatch:job-logins, the machine that kept the logins then": "kept",
	// Issue #1746: a field for each machine with a login. A login holds a rename and a retirement back, and the last one that is taken out
	// takes the field with it, so an old name is here only of a machine that never came back, until the field is 90 days old.
	"dispatch:plan-use, a field for each machine": "kept",
	// Issue #1778: an agent on a machine is no login and holds nothing back, so its word goes with the name, and the machine says it again under the new one.
	"dispatch:agent-use, a field for each machine": "removed",
	// Issue #1606: whose count of a login's credit it is, as in the journal below. The key has the login's id and no machine's name.
	// Issue #1734: a field by the name. The next look finds no such machine and takes it away.
	"host:away, which machine a message was sent of": "expires",
	"dispatch:plan-credit, the machine that counts": "kept",
	"approval:due by the digest of a name": "holds", "questions whose answer goes on in a kept conversation": "holds", "tasks:folder": "holds",
	"claims on its own queue (machine-claims.mjs)": "moved", "run:recover:pending": "holds", "run:checkpoint": "holds", "resident:status": "kept",
	// Issue #1317: a rename moves the rows (`moveLooks`). A retired machine's stay: a file it found changed is not told again because the
	// machine went, and they end once another machine's look is 3 days newer, or a week after no answer names the file.
	"knowledge:looks": "moved",
	// Issue #1895: a rename moves them (`moveGiven`). A retired machine's stay: its disk may still have the file, and the task's page says that it does not answer.
	"given:of and given:f, the machine that keeps a file": "moved",
	"knowledge:claim and knowledge:reads of its own folders, by the digest of a name": "expires", "project-views-reading, which machine reads": "expires", "project-views-lock, which machine or console writes": "expires",
	// It keeps the name a person chose, as the runs it shows do.
	"project-views, a view narrowed to a machine": "kept",
	"resident:segments": "kept", "resident:audit-hosts": "kept", "run records and the run mirror": "kept", "egress:refused days, which machine's proxy refused a host": "kept", "scope, endpoint, lock and resident leases": "expires",
});
/** The files that hold it. `holds`: the machine's owner changes them first. */
export const NAME_FILES = Object.freeze({
	".env PI_WORKER_NAME": "moved", "triggers.json residents.*.worker": "holds", "triggers.json run.worker": "kept", "auth-connections.json ownerHost": "holds",
	// Another machine's file keeps the old name: a job that waits for that login follows the rename, and `login-next.mjs` passes over it.
	"auth-connections.json ownerHost, of a login another machine keeps": "kept", "mcp.json mcpServers.*.signIn.host": "holds", "sandbox manifests": "holds", "run history and audit": "kept",
	// The first is another machine's to a restore that asks (its seal key and image list stay out), the second is made at the first look under a new name.
	"backup manifests": "kept", "console-seal-pins.json": "kept",
	// Issue #1606: whose count of a login's credit it is. A login holds a rename back, and a machine that takes one over by another name starts with no count, so a person sets it.
	"plan-credit/*.json host": "kept",
	// What each try took from the dollar caps: under its old name it is another machine's to the sum, which then refuses and names it.
	"dollars/*.json host": "kept",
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

/**
 * Give the jobs in line on `from` to the queue `placeOf(job)` answers, each under its own id and date and with its attempts; one it
 * answers null for stays, and so does one that is in line there too (`taken`; a schedule's run aside: the same id is the same run).
 * `from` has no reader by then: its machine has another name or no worker. `dataOf(job, over)` is its data there. Each move is one
 * step in Valkey (machine-queue.mjs), so a job is never on two queues and never runs twice, however often this is done again.
 *
 * A RUN THAT WAS CUT SHORT IS ENDED, NEVER RUN AGAIN: one that is active with nobody's lock on it goes along with the mark a stall
 * check gives, so the next pickup fails it as every stalled job is, with its comment and its record, and starts nothing.
 * `{ moved, stayed, taken }`, each a list of ids; `stayed` has those of `taken` too. One that
 * waited paused for an answer when it was cut short still ends on its question there: the word of it goes in that one step too.
 *
 * `stays` where `from` goes on being read (issue #1715): a job somebody runs is then never touched, and one that goes leaves its id.
 */
export async function moveJobs(redis, from, placeOf, { dataOf = (job) => job.data, stays = false } = {}) {
	const { waiting, active: begun } = await jobsOn(from);
	const active = stays ? [] : begun;
	const moved = [], stayed = [], taken = [];
	for (const job of [...waiting, ...active]) {
		const over = active.includes(job) || job.deferredFailure !== undefined;
		const to = await placeOf(job, over);
		if (to === null) { stayed.push(job.id); continue; }
		const data = dataOf(job, over);
		const got = await moveOne(redis, from, to, job.id, { data: data === job.data ? null : data, over: STALLED_FAILED_REASON, sameRun: isSchedulerJobId(job.id), known: stays });
		if (got === "taken") taken.push(job.id);
		if (got === "taken" || got === "locked") stayed.push(job.id);
		if (got === "moved") moved.push(job.id);
	}
	return { moved, stayed, taken };
}

/** A job's data once it only ends where it goes: it is not taken up again from a checkpoint on the machine it was on. */
const endsThere = (job, over) => { if (!over || job.data?.recover === undefined) return job.data; const { recover: _recover, ...data } = job.data; return data; };

/** The live machines by the registry. Throws where it was not read whole, `host`'s own row aside: what only `host` can run is then not known. */
async function fleetOf(redis, host) {
	const fleet = await readLiveHosts(redis, { prune: false });
	const short = fleet?.incomplete && (!Array.isArray(fleet.unreadHosts) || fleet.unreadHosts.length === 0 || fleet.unreadHosts.some((name) => name !== host));
	if (fleet?.unreachable || short || !Array.isArray(fleet?.hosts)) throw new Error("the machines were not read");
	return fleet.hosts;
}
const othersThan = async (redis, host) => (await fleetOf(redis, host)).filter((h) => h.name !== host);

/**
 * The jobs in line for a machine that leaves, given to the machines that stay (`onlyThere` and `placeJob`, job-placement.mjs): the
 * shared queue, or another machine's own where only some can run it. One only this machine may run stays, and so does one whose
 * lock still runs. Then every claim on its queue names the queue its job is on now, and the deliveries that ended there are known
 * where they would go now (`carryIds`). `{ moved, stayed, taken }`, as `moveJobs`.
 */
export async function giveJobsAway(redis, host, { open }) {
	const others = await othersThan(redis, host);
	const place = placeJob({ readHosts: () => others });
	const from = open(hostQueueName(host));
	const queues = new Map();
	const at = (name) => { if (!queues.has(name)) queues.set(name, open(name)); return queues.get(name); };
	try {
		// Its schedules end first, each with its next run: a run of one that stands could not be cancelled.
		await endSchedules(from);
		const got = await moveJobs(redis, from, async (job, over) => {
			if (!over && onlyThere(job, others)) return null;
			const to = over ? QUEUE : await place(job.id, job.data);
			// Before the job goes: its claims are pointed there afterwards, by this run or the next.
			await redis.hset(hostMovingKey(host), job.id, to);
			return at(to);
		}, { dataOf: endsThere });
		// A move before this one may have been cut short, and its job gone on since: that one left its id, which knows better than the word.
		const went = await whereNow(from, Object.entries(await redis.hgetall(hostMovingKey(host))));
		await moveClaims(redis, host, (ids) => went.find(([id]) => ids.some((one) => typeof one === "string" && one !== "" && id.endsWith(one)))?.[1] ?? QUEUE);
		await carryIds(redis, from, async ({ id, data }) => at(await place(id, data)));
		return got;
	} finally {
		await Promise.all([from, ...queues.values()].map((q) => q.close().catch(() => {})));
	}
}

/**
 * Where one job in line for `host` goes when it is given away, a queue's name, or null where it stays (`placeAway`, job-placement.mjs). One that
 * is over only ends where it goes, so any machine will do.
 */
export const goesTo = ({ hosts, host, job }) => (job.deferredFailure !== undefined ? QUEUE : placeAway({ hosts, host, job }));

/**
 * Issue #1715: the jobs in line for a machine that STAYS, given to the others when a person says so: `{ goes: [{ id, to }], stays }`,
 * `to` a queue's name (`goesTo`) and `stays` the ids no other machine can be given. No job is moved by asking.
 */
export async function awayFrom(redis, host, { open }) {
	const hosts = await fleetOf(redis, host);
	const from = open(hostQueueName(host));
	try {
		const goes = [], stays = [];
		for (const job of (await jobsOn(from)).waiting) {
			const to = goesTo({ hosts, host, job });
			if (to === null) stays.push(job.id);
			else goes.push({ id: job.id, to });
		}
		return { goes, stays };
	} finally {
		await from.close().catch(() => {});
	}
}
/** Who names `host`'s queue for a job of `went` (id to queue) names the one it went to; every other claim keeps its own. */
const claimsFollow = (redis, host, went) => moveClaims(redis, host, (named) => went.find(([id]) => named.some((one) => typeof one === "string" && one !== "" && id.endsWith(one)))?.[1] ?? hostQueueName(host));
/** Where each job of `words` (id to queue) is by the id it left on `from`: it may have gone on since the word was written. */
const whereNow = (from, words) => Promise.all(words.map(async ([id, to]) => [id, (await queueJobWentTo(from, id)) ?? to]));
/**
 * Give `ids` of them away. Unlike `giveJobsAway` this leaves the machine as it is: what it runs, its schedules, and the claims on the jobs
 * that stay. One that began meanwhile stays. Each that goes leaves its id (`moveOne`), and its claims follow it. `{ moved, stayed, taken }`.
 */
export async function giveWaitingAway(redis, host, ids, { open }) {
	await finishMoves(redis, host, { open });
	const goes = new Map((await awayFrom(redis, host, { open })).goes.filter(({ id }) => ids.includes(id)).map(({ id, to }) => [id, to]));
	const from = open(hostQueueName(host));
	const queues = new Map();
	const at = (name) => { if (!queues.has(name)) queues.set(name, open(name)); return queues.get(name); };
	try {
		const got = await moveJobs(redis, from, async (job) => {
			const to = goes.get(job.id);
			if (to === undefined) return null;
			// Before the job goes: cut short after it, `finishMoves` still knows where its claims have to point.
			await redis.hset(hostMovingKey(host), job.id, to);
			return at(to);
		}, { dataOf: endsThere, stays: true });
		await claimsFollow(redis, host, await whereNow(from, got.moved.map((id) => [id, goes.get(id)])));
		// The word of where each went is for its claims alone. One that comes back to this machine later must not find an old one.
		if (goes.size > 0) await redis.hdel(hostMovingKey(host), ...goes.keys());
		return { ...got, stayed: got.stayed.filter((id) => goes.has(id)) };
	} finally {
		await Promise.all([from, ...queues.values()].map((q) => q.close().catch(() => {})));
	}
}
/**
 * What a move out of `giveWaitingAway` left undone when it was cut short: a job went, and its claims still name the machine it left, where it
 * reads as over, so its work could be started again. Asked before the next move, by a preview of one, before the machine takes another name, and by that machine's own worker each
 * minute. Only a job that left its id there is judged, so a retirement under way keeps its own words. How many there were.
 */
export async function finishMoves(redis, host, { open }) {
	const words = Object.entries(await redis.hgetall(hostMovingKey(host)));
	if (words.length === 0) return 0;
	const from = open(hostQueueName(host));
	try {
		const went = [];
		for (const [id, to] of words) if (leftBehind(await from.getJob(id))) went.push([id, to]);
		if (went.length === 0) return 0;
		await claimsFollow(redis, host, await whereNow(from, went));
		await redis.hdel(hostMovingKey(host), ...went.map(([id]) => id));
		return went.length;
	} finally {
		await from.close().catch(() => {});
	}
}

/** Nobody sends a machine another job once its row is gone, but for who read the row before: longer than a receiver keeps one (route.mjs). */
export const AGAIN_MS = 6_000;
/**
 * A name that is no more: first its row, so nobody places a job there any more; then `settle()`, which moves what is on its queue and
 * answers whether nothing had to stay; then the queues, `pi-jobs@<name>` only in a moment nothing is on it. A sender who read the
 * row before may still have put a job there: so `again()` waits that out, and it is all looked at once more. `true` when it is empty.
 */
export async function emptyName(redis, host, { open, settle, again = () => new Promise((resolve) => setTimeout(resolve, AGAIN_MS)) }) {
	await redis.del(hostKey(host));
	await redis.srem(HOST_SET, host);
	for (let look = 0, busy = 0; look < 2;) {
		if (look > 0) await again();
		if (!(await settle())) return false;
		if ((await removeQueues(redis, host, { open })).ok) look += 1;
		// One came between the two: moved in the next round.
		else if ((busy += 1) > 5) return false;
	}
	return true;
}

/** The queues of a name that is no more: `ok` where nothing was on `pi-jobs@<name>`, else it stays and `jobs` says how many are. */
export async function removeQueues(redis, host, { open }) {
	for (const { family, of } of NAME_QUEUES) {
		const queue = open(of(host));
		try {
			if (family === QUEUE) {
				await endSchedules(queue);
				const jobs = await removeIdle(redis, queue);
				if (jobs > 0) return { ok: false, jobs };
			} else {
				// A question to that very machine, of minutes: nobody answers it any more.
				await queue.pause();
				await queue.obliterate({ force: true });
			}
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
	await markAuditCopyGone(redis, host);
	if (to !== null) await moveLooks(redis, host, to);
	if (to !== null) await moveGiven(redis, host, to);
	await redis.hdel(AGENT_USE_KEY, host, agentJobsUseField(host));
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

/**
 * Whether anything already goes by `name`: a machine that beats, one that is taking the name, work on its queue, a hold, or a worker
 * that reads one of its queues. The last is Valkey's own word on who is connected: no key says it, so none that is removed hides it.
 */
export async function nameTaken(redis, name, { open }) {
	if (Number(await redis.exists(hostKey(name), nameClaimKey(name), hostRetryKey(name), diskHeldKey(name))) > 0) return true;
	for (const { family, of } of NAME_QUEUES) {
		const queue = open(of(name));
		try {
			if ((await queue.getWorkers()).length > 0) return true;
			if (family !== QUEUE) continue;
			const { waiting, active } = await jobsOn(queue);
			if (waiting.length + active.length > 0) return true;
		} finally {
			await queue.close().catch(() => {});
		}
	}
	return false;
}

/** Who takes the name: a rename holds it from its apply until it is done, by a word only its journal has. */
export const nameClaimKey = (name) => `host:name:${name}`;
export const NAME_CLAIM_MS = 24 * 3_600_000;
const CLAIM_NAME = `-- machine-name-claim
local cur = redis.call('GET', KEYS[1])
if cur and cur ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1`;
/** Take the name, or hold it on: false where another rename has it. `force` takes it from that one, by the word of a person at this machine. */
export const claimName = async (redis, name, token, { force = false } = {}) => (force && (await redis.set(nameClaimKey(name), token, "PX", NAME_CLAIM_MS)) === "OK") || Number(await redis.eval(CLAIM_NAME, 1, nameClaimKey(name), token, String(NAME_CLAIM_MS))) === 1;
export const freeName = (redis, name, token) => redis.eval("-- machine-name-free\nif redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end\nreturn 0", 1, nameClaimKey(name), token);

/**
 * At a start under a new name, before this worker is seen anywhere: whether another live one has it. A worker connected to its queue,
 * or a row that beats on, is another's: this machine has one worker, and this is it. The one before it may still be going, so each is
 * given the time of a beat and more. False, or `{ at }`: the addresses that worker is connected from, where one is.
 */
export async function nameInUse(redis, name, { open, waitMs = 20_000, everyMs = 1_000, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const queue = open(hostQueueName(name));
	const beat = () => redis.hget(hostKey(name), "beatAt");
	try {
		const first = await beat();
		for (let waited = 0; ; waited += everyMs) {
			const [last, there] = [await beat(), await queue.getWorkers()];
			const other = { at: [...new Set(there.map((w) => String(w?.addr ?? "").replace(/:\d+$/, "")).filter((a) => /^[0-9a-fA-F.:[\]]{3,45}$/.test(a)))].slice(0, 3) };
			if (last !== null && last !== first) return other;
			if (there.length === 0 && last === null) return false;
			if (waited >= waitMs) return there.length > 0 && other;
			await wait(everyMs);
		}
	} finally { await queue.close().catch(() => {}); }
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
			row("question", asked.filter((q) => q.host === host || q.queue === hostQueueName(host)).map((q) => q.id)),
			row("folder-task", folder.filter(({ task }) => !task.closed && (task.host === host || task.change?.host === host)).map(({ item }) => item)),
		].filter((r) => r.count > 0);
	} finally {
		await Promise.all([queue.close().catch(() => {}), prepare.close().catch(() => {})]);
	}
}

/** What this machine itself holds, from its own files: `residents`, `automations`, `sandboxes`, `connections` and `signIns` (MCP servers) the names each read gave. */
export const boundHere = ({ running = [], residents = [], automations = [], sandboxes = [], connections = [], signIns = [] }) => [row("running", running), row("resident", residents), row("automation", automations), row("sandbox", sandboxes), row("subscription", connections), row("mcp-sign-in", signIns)].filter((r) => r.count > 0);

/** Two lists of bound rows as one, in `order`, a kind in both said once with the larger count. */
export function mergeBound(order, ...lists) {
	const by = new Map();
	for (const r of lists.flat()) if ((by.get(r.what)?.count ?? 0) < r.count) by.set(r.what, r);
	return order.filter((what) => by.has(what)).map((what) => by.get(what));
}
