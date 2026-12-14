/**
 * What a person may ask of an item's follow-ups (issue #1309 part 3, `REQ-FOLLOW-UPS`), for the console's action to call.
 * Each writes the item's record and no more: a worker that holds the forge's credentials does the rest on its next look,
 * with every check read again (follow-up-start.mjs), so asking can never start what a look would refuse. The caller
 * previews, confirms and audits, and only a person's action may call these: no tool and no job does.
 *
 *   again({ item, pullRequest, head })   Try once more: one more paid follow-up past the tries, or past a failure sent
 *                                        before, at the head the person was shown. Dropped when the head moves, when a
 *                                        look finds it cannot go, or after an hour.
 *   stop({ item })                       Stop following: nothing is sent for this item again until `resume`.
 *   resume({ item })                     Takes a Stop following back. The tries and the failures already sent stay counted.
 *
 * And what both this and the worker ask of the queues: whether a job of the item waits or runs (`makeItemBusy`), and how its task stands
 * there now (`taskJobsNow`).
 *
 * Each answers `{ ok: true }` or `{ ok: false, why }`: `unreachable` where Valkey did not answer and nothing was written, and
 * `unsure` where it did not answer the write itself, which may stand, or where what was asked for stands and no look may come. A module of its own, light enough for the console's
 * bundle: the part that acts carries the forge reads and the queue.
 */
import { followUpsOf, mayTryAgain, stateFollowedAgain } from "./follow-up.mjs";
import { WORK_ITEM_RE, workItemOf } from "./work-record.mjs";

export function makeFollowUpAsks({ store, now = Date.now }) {
	async function ask(item, change) {
		if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { ok: false, why: "item-invalid" };
		let why = "gone";
		let project = null;
		const answer = await store.update(item, (current) => {
			project = current.project ?? null;
			const got = change(followUpsOf(current), current);
			why = got.why ?? null;
			return got.next === undefined ? current : { ...current, followUps: got.next };
		});
		if (answer !== "ok") return { ok: false, why: typeof answer !== "string" ? "unsure" : answer === "unchanged" ? why ?? "unchanged" : answer };
		return { ok: true, kind: item.slice(0, item.indexOf(":")), project };
	}
	const coming = (answer) => answer === "ok" || answer === "kept";
	return {
		/**
		 * THE LOOK FIRST, THE ASK AFTER IT, so that an answer of no never leaves one behind. An ask is a paid job to come: written
		 * before the look was sure, one that no look came for (an item past the bounds) was answered no and stayed, and the look of
		 * a later run sent it. A look that comes to an item with no ask on it costs a read and starts nothing.
		 */
		async again({ item, pullRequest, head }) {
			const judge = (current) => {
				const may = mayTryAgain(current);
				if (!may.ok) return may.why;
				return current.pr.number !== pullRequest || current.pr.head !== head ? "moved" : null;
			};
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { ok: false, why: "item-invalid" };
			const seen = await store.read(item);
			if (seen.error !== undefined) return { ok: false, why: "unreachable" };
			const refused = seen.newer ? "newer" : seen.record === null ? "gone" : judge(seen.record);
			if (refused !== null) return { ok: false, why: refused };
			const kind = item.slice(0, item.indexOf(":"));
			const followed = await store.schedule(item, kind, now(), seen.record.project ?? null);
			if (!coming(followed)) return { ok: false, why: followed === "capped" ? "capped" : "unreachable" };
			const got = await ask(item, (f, current) => {
				const why = judge(current);
				return why !== null ? { why } : { next: { ...f, again: { pr: pullRequest, head, at: now() } } };
			});
			if (!got.ok) return got;
			// That look may have been taken in between, and it may have let the item go: so the look that comes is the one asked for here.
			// Where that one could not be had, whether the ask is ever sent is not known, and nobody is told that it is.
			return coming(await store.schedule(item, kind, now(), got.project)) ? { ok: true } : { ok: false, why: "unsure" };
		},
		stop: async ({ item }) => {
			const got = await ask(item, (f) => (f.off !== null ? { why: "already" } : { next: { ...f, off: { at: now() }, again: null, state: f.state === null ? null : { ...f.state, word: "stopped", why: "person" } } }));
			return got.ok ? { ok: true } : got;
		},
		resume: async ({ item }) => {
			const got = await ask(item, (f, current) => (f.off === null ? { why: "not-stopped" } : { next: { ...f, off: null, state: stateFollowedAgain(current) } }));
			if (!got.ok) return got;
			// The next look says what holds now; one that could not be brought forward comes at its own time.
			await store.schedule(item, got.kind, now(), got.project);
			return { ok: true };
		},
	};
}

/** The most jobs read of one queue and state; a fuller one is a queue not read whole. */
export const FOLLOW_UP_JOBS_READ = 1_000;
const JOB_STATES = Object.freeze(["active", "waiting", "prioritized", "paused", "delayed", "waiting-children"]);
/**
 * Whether a job of any of `items` (`workItemOf`'s spelling) waits or runs on any queue of the deployment, so one item never
 * has a follow-up beside another paid run. `queues()` the shared queue and every host's, or a throw when they could not be
 * listed. A queue not read whole throws: the job may be on the part not read. An approval's own deadline job, which waits
 * for days after the decision was made, is not a run of the item, and neither is the one of the id `except`, the job asking.
 */
export function makeItemBusy({ queues }) {
	return async (items, { except = null } = {}) => {
		for (const queue of await queues()) {
			for (const state of JOB_STATES) {
				const jobs = await queue.getJobs([state], 0, FOLLOW_UP_JOBS_READ - 1);
				for (const job of jobs) {
					const data = job?.data;
					if (except !== null && String(job?.id) === except) continue;
					if (typeof data?.trigger?.deliveryId === "string" && data.trigger.deliveryId.startsWith("expiry-")) continue;
					if (items.has(workItemOf(data?.kind, data?.repo, data?.target))) return true;
				}
				if (jobs.length >= FOLLOW_UP_JOBS_READ) throw Object.assign(new Error("a queue holds more jobs than were read"), { code: "queue-long" });
			}
		}
		return false;
	};
}

/** How a job's state on its queue reads for `followAgainVerdict`: on its way, or over. */
const JOB_NOW = Object.freeze({ active: "running", waiting: "waiting", prioritized: "waiting", delayed: "waiting", paused: "waiting", "waiting-children": "waiting" });
/**
 * How `item`'s task stands on the queues now, `{ last, others }` as `followAgainVerdict` takes them: the last follow-up sent, and whether
 * another job of the issue or its pull request waits or runs. `gone` and false only over every queue there is (`whole`), else null.
 */
export async function taskJobsNow({ item, record, queues, whole = true }) {
	const entry = followUpsOf(record).sent.at(-1) ?? null;
	const busy = makeItemBusy({ queues: async () => queues });
	const [, kind, repo] = /^([a-z]+):(.+)[#!]\d+$/.exec(item) ?? [];
	const items = new Set([item, workItemOf(kind, repo, { type: "pull_request", number: record?.pr?.number })].filter((ref) => ref !== null));
	let last = entry === null || whole ? "gone" : null;
	for (const queue of entry === null ? [] : queues) {
		const job = await queue.getJob(entry.jobId);
		if (job) { last = JOB_NOW[await job.getState()] ?? "done"; break; }
	}
	const others = await busy(items, { except: entry?.jobId ?? null });
	return { last, others: others || (whole ? false : null) };
}
