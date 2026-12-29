/**
 * Which queue a job goes on that this deployment starts by itself (issue #1321, `REQ-MACHINE-LABELS`): one rule, the receiver's own
 * (`routeForgeJob`, capabilities.mjs), for a new task, a follow-up, a start of the roadmap's drive and a merge grant's or an
 * automation's review.
 *
 * THE QUEUE IS CHOSEN ONCE, AND KEPT WITH THE CLAIM. A job's id is what keeps it from being paid for twice, and BullMQ holds ids
 * per queue: the same id added to two queues is two jobs. So a start that may be tried again writes the queue on its claim before
 * the first add, and a later try adds where the claim says, whatever the fleet is by then. A claim that names no queue is on the
 * shared one: every claim of an earlier release is, and so is every one of a job that asks nothing of a machine, whose claim and
 * job are byte for byte what they were.
 *
 * A MACHINE THAT IS GONE IS SAID, NOT WORKED ROUND (`away`). Its queue may hold the job, so the job is never added elsewhere: it
 * runs once that machine does, and until then the page that shows the start says what it waits for.
 */
import { forgeDeliveryJobId } from "./job-id.mjs";
import { capableHosts, jobNeeds, liveHostsSayVenues, loginWishes, routeForgeJob, signInOwner } from "./capabilities.mjs";
import { isSchedulerJobId } from "./bullmq-internals.mjs";
import { forgeSpec } from "./forges.mjs";
import { QUEUE, hostQueueName } from "./queue.mjs";

/**
 * `(jobId, fields) => queue name`: a host's own where only some hosts have the secret or wait profile, the venue and the labels the
 * job needs, else the shared one. A registry that cannot be read is the shared queue, as in `receiver/src/route.mjs`.
 */
export const placeJob = ({ readHosts, now = Date.now }) => async (jobId, fields) => {
	const needs = jobNeeds(fields);
	if (needs.length === 0) return QUEUE;
	const hosts = await Promise.resolve().then(readHosts).catch(() => []);
	const name = routeForgeJob({ hosts, needs, jobId, mcp: fields.mcp, wishes: loginWishes(fields), now });
	return name === null ? QUEUE : hostQueueName(name);
};

/**
 * Whether a job in line on one machine's own queue may run on that machine alone (issue #1361), so it is never given to another.
 * `others` are the live hosts without that machine. Everything but a forge's job with nothing of the machine in it: a job in one of
 * its folders, one its automation names it for (`worker`, a local event), a run of its own schedule, one that goes on from a checkpoint,
 * a parked conversation or a fork kept there, and a job that needs a secret or wait profile, a venue or a label no other live
 * machine has.
 */
export function onlyThere(job, others) {
	const data = job?.data ?? {};
	if (!forgeSpec(data.kind) || isSchedulerJobId(job.id) || data.worker !== undefined || data.localEvent !== undefined) return true;
	if (data.recovery > 0 || data.parkedReply === true || data.fork !== undefined) return true;
	const needs = jobNeeds(data);
	return needs.length > 0 && capableHosts({ hosts: others, needs }).capable.length === 0;
}

/**
 * Where a job in line for `host` goes while that machine goes on working (issue #1715): a queue's name, or null where it stays. `hosts` are all
 * live ones, `host` too where it is. It reads the shared queue as well, so a job it can no longer run is never put there, where it could take the
 * job back and refuse it: it goes on the queue of one that can. One whose MCP sign-in is kept on `host` stays, since every other would refuse it.
 */
export function placeAway({ hosts, host, job }) {
	const others = hosts.filter((h) => h.name !== host);
	if (onlyThere(job, others) || signInOwner(hosts, job.data?.mcp) === host) return null;
	const needs = jobNeeds(job.data);
	if (needs.length === 0) return QUEUE;
	const name = routeForgeJob({ hosts, needs, jobId: job.id, mcp: job.data?.mcp, wishes: loginWishes(job.data), but: host });
	if (name !== null) return hostQueueName(name);
	const { live, judged, capable } = capableHosts({ hosts, needs });
	return judged === 0 || capable.length === live ? QUEUE : null;
}

/** The same for a new task's job, by its kind and fields: the queue the receiver would choose for its label's. */
export const taskQueueOf = (deps) => {
	const place = placeJob(deps);
	return (kind, fields) => place(forgeDeliveryJobId(kind, fields.trigger.deliveryId), fields);
};

/**
 * For the starts a worker looks at again: `readFleet` is `readLiveHosts`' answer.
 *
 * `place(jobId, fields)` what goes on the claim: `{ queue }`, or `{}` for the shared one. The shared one too while any live worker is
 * of a release before this one: it reads no queue off a claim, so it would look for the job on the shared queue, not find it, and
 * add it there.
 *
 * `away(queue)` whether that queue's machine is gone: the registry was read whole and lists no such host, which a restart does not
 * make true (its row outlives 90 seconds of silence). Not known is false, and the shared queue's is always false.
 */
export function makeOwnPlacement({ readFleet, now = Date.now }) {
	return {
		async place(jobId, fields) {
			if (jobNeeds(fields).length === 0) return {};
			const hosts = await Promise.resolve().then(readFleet).then((fleet) => fleet?.hosts ?? [], () => []);
			if (!liveHostsSayVenues(hosts)) return {};
			const queue = await placeJob({ readHosts: () => hosts, now })(jobId, fields);
			return queue === QUEUE ? {} : { queue };
		},
		async away(queue) {
			if (typeof queue !== "string" || queue === QUEUE) return false;
			const fleet = await Promise.resolve().then(readFleet).catch(() => null);
			return Array.isArray(fleet?.hosts) && !fleet.unreachable && !fleet.incomplete && !fleet.hosts.some((h) => hostQueueName(h.name) === queue);
		},
	};
}

/**
 * Whether a start may go on `queue` now, absent for the shared one: the shared queue's pause, the kill switch, holds every start of
 * this deployment's own, and a machine's own holds what is placed on it.
 */
export const makeOwnQueuePaused = ({ shared, queueNamed }) => async (queue) => (await shared.isPaused()) === true || (queue !== undefined && (await queueNamed(queue).isPaused()) === true);
