/**
 * What a person may ask of an item's follow-ups (issue #1309 part 3, `REQ-FOLLOW-UPS`), for the console's action to call.
 * Each writes the item's record and no more: a worker that holds the forge's credentials does the rest on its next look,
 * with every check read again (follow-up-start.mjs), so asking can never start what a look would refuse. The caller
 * previews, confirms and audits, and only a person's action may call these: no tool and no job does.
 *
 *   end({ item, choice, pullRequest, head })
 *                       How the task ends (issue #1568, `TASK_ENDS`), at the head the person was shown. For a round it asks one more
 *                       paid follow-up past the rounds, or past a failure sent before: dropped when the head moves, when a look finds
 *                       it cannot go, or after an hour, and the question then stands again. For the others a look does what is
 *                       left to do on the forge (task-end.mjs), and nothing goes back any more from now on.
 *   stop({ item })      Stop following: nothing is sent for this item again until `resume`.
 *   resume({ item })    Takes a Stop following back. The rounds and the failures already sent stay counted. Its answer says what came
 *                       of the look it asks for, `look`: `ok`, `capped` where the bounds leave no room for one, or null where Valkey
 *                       did not say.
 *
 * And how the last follow-up sent stands on the queues (`lastFollowUpNow`), for the preview of a `resume`.
 *
 * Each answers `{ ok: true }` or `{ ok: false, why }`: `unreachable` where Valkey did not answer and nothing was written, and
 * `unsure` where it did not answer the write itself, which may stand, or where what was asked for stands and no look may come. A module of its own, light enough for the console's
 * bundle: the part that acts carries the forge reads and the queue.
 */
import { leftBehind } from "./bullmq-internals.mjs";
import { jobStateNow } from "./host-lost.mjs";
import { TASK_ENDED, TASK_ENDS, TASK_END_ROUNDS, followUpsOf, lastFollowUpEnded, mayEndTask, roundToCome, stateFollowedAgain } from "./follow-up.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { RECOVERY_CAP, recoveryJobId } from "./recovery-queue.mjs";
import { WORK_FORGE_ITEM_RE } from "./work-record.mjs";

export function makeFollowUpAsks({ store, now = Date.now }) {
	async function ask(item, change) {
		if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return { ok: false, why: "item-invalid" };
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
		async end({ item, choice, pullRequest, head }) {
			const judge = (current) => {
				const may = mayEndTask(current, choice);
				if (!may.ok) return may.why;
				return current.pr.number !== pullRequest || current.pr.head !== head ? "moved" : null;
			};
			if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item) || !TASK_ENDS.includes(choice)) return { ok: false, why: "item-invalid" };
			const seen = await store.read(item);
			if (seen.error !== undefined) return { ok: false, why: "unreachable" };
			const refused = seen.newer ? "newer" : seen.record === null ? "gone" : judge(seen.record);
			if (refused !== null) return { ok: false, why: refused };
			const kind = item.slice(0, item.indexOf(":"));
			const followed = await store.schedule(item, kind, now(), seen.record.project ?? null);
			if (!coming(followed)) return { ok: false, why: followed === "capped" ? "capped" : "unreachable" };
			const got = await ask(item, (f, current) => {
				const why = judge(current);
				if (why !== null) return { why };
				const at = now();
				const end = { choice, at, pr: pullRequest, head };
				return { next: TASK_END_ROUNDS.includes(choice) ? { ...f, end, again: { pr: pullRequest, head, at } } : { ...f, end, again: null, state: { ...f.state, word: "stopped", why: TASK_ENDED, at } } };
			});
			if (!got.ok) return got;
			// That look may have been taken in between, and it may have let the item go: so the look that comes is the one asked for here.
			// Where that one could not be had, whether the ask is ever sent is not known, and nobody is told that it is.
			return coming(await store.schedule(item, kind, now(), got.project)) ? { ok: true } : { ok: false, why: "unsure" };
		},
		stop: async ({ item }) => {
			const got = await ask(item, (f) => (f.off !== null ? { why: "already" } : { next: { ...f, off: { at: now() }, again: null, ...(roundToCome(f.end) && { end: null }), state: f.state === null ? null : { ...f.state, word: "stopped", why: "person" } } }));
			return got.ok ? { ok: true } : got;
		},
		resume: async ({ item }) => {
			const got = await ask(item, (f, current) => (f.off === null ? { why: "not-stopped" } : { next: { ...f, off: null, state: stateFollowedAgain(current) } }));
			if (!got.ok) return got;
			// The next look says what holds now. The stop is taken back all the same where none can come: one that waits in line goes
			// on without it, and so does what a later run of the item leaves.
			const look = await store.schedule(item, got.kind, now(), got.project);
			return { ok: true, look: coming(look) ? "ok" : look === "capped" ? "capped" : null };
		},
	};
}

/** How a job's state on its queue reads here: under way, or over. */
const JOB_NOW = Object.freeze({ active: "running", waiting: "waiting", prioritized: "waiting", delayed: "waiting", paused: "waiting", "waiting-children": "waiting" });
/**
 * How the last follow-up sent stands on the queues now, for `followAgainNow`: `{ state, other, capMicros }`. `state` is `running`, `waiting`,
 * `done` or `gone`, or null where it was not found and not every queue there is was asked (`whole`). `other` is whether the automation
 * that sent it is another one than the record names by now, and `capMicros` what it was queued to cost at most, null for no cap.
 *
 * A run whose worker died goes on as a job of another id (`recoveryJobId`), on the queue of the host that holds its checkpoint, so the
 * newest of them is the one that stands. One that ended, where a recovery could go on from it on a queue that was not asked, is not
 * known to be over.
 */
export async function lastFollowUpNow({ record, queues, whole = true }) {
	const { sent, made } = followUpsOf(record);
	if (lastFollowUpEnded(record)) return { state: "gone" };
	const { jobId } = sent.at(-1);
	for (let n = RECOVERY_CAP; n >= 0; n -= 1) {
		const id = n === 0 ? jobId : recoveryJobId(jobId, n);
		for (const queue of id === null ? [] : queues) {
			const job = await queue.getJob(id);
			if (!job || leftBehind(job)) continue;
			const { flow, trigger, maxCostUsd, recover } = job.data ?? {};
			const state = JOB_NOW[await jobStateNow(queue, job)] ?? "done";
			if (state === "done" && !whole && recover === true && n < RECOVERY_CAP) return { state: null };
			const other = made === null || flow !== made.flow || trigger?.matched?.index !== made.matched?.index;
			return { state, other, capMicros: maxCostUsd === undefined || isNoLimit(maxCostUsd) ? null : parseUsdMicros(maxCostUsd, "maxCostUsd") };
		}
	}
	return { state: whole ? "gone" : null };
}
