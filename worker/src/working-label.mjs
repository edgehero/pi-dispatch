/**
 * REQ-WORKING-MARKER, DES-WORKING-MARKER (issue #1508): the issue's working marker, `WORKING_LABEL` (`pi-working`, an Azure
 * tag), on while a job of the issue runs. The processor asks for it on as the job's container starts and off when its
 * run ends (processor.mjs); this is the adapter that writes it, built once by the worker's wiring (start.mjs).
 *
 * The parked marker's adapter and its rule: it NEVER throws, since the marker decides nothing, and a forge that refuses
 * the label must not flip an outcome or retry a job. Issues only, as the parked marker: tools that watch pull requests
 * (a dispatcher that reads "a label added since the review") would read a label added there as a person's request. An
 * answer draft and a task draft are no run of the issue, and a draft answer whose source changed puts nothing on the
 * forge (`draftReplyMayPost`, the parked marker's guard, asked of an add only: a removal takes off what was put on).
 *
 * Off only when no OTHER job of the issue is active (`itemRunning`: the active jobs of every queue, by their data, the
 * asking job left out), so two jobs of one issue do not take it off each other. An active job is not always one that will
 * end in a run that asks for the marker off: the pickup holds a job active while it judges it, and many of its refusals
 * end the job there, without a run. So a marker kept for another job is looked at again (`scheduleRecheck`): every
 * `recheckMs`, while another job of the issue is still found, at most `recheckMax` times, and once none is, the issue is
 * read and the marker taken off where it is. Two runs of an issue that end within each other's last moments, each
 * finding the other, are settled the same way. One chain per item: a second keep restarts the count of the one running.
 * A chain gives up after `recheckMax` looks: a job found by any look since the last keep is a run by then, and its own end
 * asks; when no look since the keep found one and the last could not read the queues either, nothing is known to run,
 * and the marker comes off where the issue carries it.
 *
 * Every step on one item runs in turn on this worker (`inTurn`): a removal decided on a read that a new job's add then
 * makes stale is written before that add, so the add lands last. Two workers on different hosts are not ordered, and a
 * step that holds the turn past `WORKING_STEP_BOUND_MS` (a stalled forge) lets the next go ahead without it.
 *
 * When the running jobs cannot be read (an error, or no answer within `readBoundMs`), a job that put the marker on takes it
 * off. Rejected: keeping it, since a marker on an issue nothing works on says something false until a later job of the
 * issue ends, which on a finished issue is never, where one taken off too early is missing only for the rest of another
 * job's run, which the console still shows. A job that never put it on writes nothing then (`ran: false`): it asks only to
 * clear a marker kept for another job, and that keep's own looks clear it.
 *
 * The log names keys, a forge kind and an HTTP status or an error code, never a forge's or Valkey's words.
 */
import { WORKING_LABEL } from "./parked.mjs";
import { isTaskDraft } from "./task-draft-ref.mjs";
import { workItemOf } from "./work-record.mjs";

/** How long the read of the running jobs may take before it counts as failed. BullMQ queues a command forever. */
export const WORKING_READ_BOUND_MS = 5_000;
/** How long after a keep the issue is looked at again, and how many looks a kept marker gets. */
export const WORKING_RECHECK_MS = 60_000;
export const WORKING_RECHECK_MAX = 10;
/**
 * How long one step may hold the issue's turn (`inTurn`). The forge calls take no abort signal, so a forge that stalls is
 * not cut off; past this bound the next step of the issue goes ahead without it (`working_label_step_slow`), and the two
 * may then land in either order, which a stalled forge leaves open anyway.
 */
export const WORKING_STEP_BOUND_MS = 30_000;

/**
 * The forges whose labels match without regard to case: GitHub keeps one label per repository whatever its case (a second
 * that differs only in case is refused, and adding `pi-working` attaches a `PI-Working` the repository has), and Azure
 * DevOps matches tags so (azure-host.mjs). GitLab and Forgejo hosts add and remove the marker by its exact name, so their
 * read does too. Whether an issue carries the marker is read by its forge's own rule, so a removal is never skipped for a
 * marker the forge would take off, nor sent for one it would not.
 */
export const MARKER_CASE_INSENSITIVE_FORGES = Object.freeze(["github", "azure"]);

/** Whether a label list (names, or `{ name }`) carries the working marker, by the forge's own rule of case. */
export function carriesWorkingLabel(kind, labels) {
	if (!Array.isArray(labels)) return false;
	const folded = MARKER_CASE_INSENSITIVE_FORGES.includes(kind);
	return labels.some((label) => {
		const name = String(typeof label === "string" ? label : label?.name ?? "");
		return folded ? name.toLowerCase() === WORKING_LABEL : name === WORKING_LABEL;
	});
}

/**
 * The forge's HTTP status of a failed label write, or null: octokit's `status`, else the `returned <code>` the
 * fetch-based hosts put in their message (as processor.mjs's `headReadStatus` reads it). The status alone, never the message.
 */
export function forgeStatusOf(err) {
	if (Number.isInteger(err?.status)) return err.status;
	const m = /\breturned (\d{3})\b/.exec(String(err?.message ?? ""));
	return m ? Number(m[1]) : null;
}

function within(read, ms) {
	let timer;
	return Promise.race([
		Promise.resolve().then(read),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error("the running jobs did not answer"), { code: "timeout" })), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** A timer that never holds the process open: a look not taken before the worker exits is the residual docs name. */
function unrefTimer(fn, ms) {
	const timer = setTimeout(fn, ms);
	timer.unref?.();
	return timer;
}

/**
 * `workingLabel(job, on, { queueJobId, ran })`, for the processor's deps. `ran`: whether this job put the marker on (an off
 * for a job that did not reads the issue first, and writes only where the marker is).
 *   forgeFor(job)            -> `{ host, auth? }` or null: the job's forge, as the worker's other forge adapters take it
 *   ensureAuth(kind)         -> the forge's auth (`mintToken(job)`), when `forgeFor` carries none
 *   draftReplyMayPost(job)   -> whether a console draft's source still holds (true for every other job)
 *   itemRunning(items, { except }) -> whether a job of one of `items` (`workItemOf`'s spelling) is active; may throw
 *   log(event, fields)
 *   setTimer(fn, ms)         -> the looks' timer (an unref'd `setTimeout` by default; a test hands its own)
 *   stepBoundMs              -> how long one step may hold the issue's turn (`WORKING_STEP_BOUND_MS`)
 */
export function makeWorkingLabel({ forgeFor, ensureAuth, draftReplyMayPost = async () => true, itemRunning, log = () => {}, readBoundMs = WORKING_READ_BOUND_MS, recheckMs = WORKING_RECHECK_MS, recheckMax = WORKING_RECHECK_MAX, setTimer = unrefTimer, stepBoundMs = WORKING_STEP_BOUND_MS }) {
	// item -> { looks }: the chain of looks a kept marker has, one per item.
	const chains = new Map();
	// item -> the promise of the last step taken on it. Every step on an item (an add, a run end's read and write, a look's
	// read and write) runs after the one before it settled, so on this worker a removal decided on a read that a new job's
	// add then made stale never lands after that add: the add waits for it, and lands last. Across hosts nothing orders
	// them (DES-WORKING-MARKER's residuals).
	const steps = new Map();
	// A step holds the turn until it settles or `stepBoundMs` passes after it STARTED, whichever is first
	// (`working_label_step_slow`). The bound is armed when the step starts, not when it joins the line: armed at the join, a
	// step queued behind a stalled one would give up its turn as soon as it started, and a later add could pass a removal
	// it decided before that add (the reorder the turn exists to prevent).
	const inTurn = (item, step, jobId = null) => {
		if (item === null) return step();
		let release;
		const turn = new Promise((resolve) => {
			release = resolve;
		});
		const run = () => {
			const timer = setTimeout(() => {
				log("working_label_step_slow", { jobId, boundMs: stepBoundMs });
				release();
			}, stepBoundMs);
			timer.unref?.();
			const done = Promise.resolve().then(step);
			done
				.finally(() => {
					clearTimeout(timer);
					release();
				})
				.catch(() => {});
			return done;
		};
		const next = (steps.get(item) ?? Promise.resolve()).then(run, run);
		steps.set(item, turn);
		turn.then(() => {
			if (steps.get(item) === turn) steps.delete(item);
		});
		return next;
	};

	// true: another job of the item is active; false: none; null: the read failed or did not answer.
	const othersRunning = async (item, except, jobId) => {
		if (item === null || typeof itemRunning !== "function") return false;
		try {
			return (await within(() => itemRunning(new Set([item]), { except }), readBoundMs)) === true;
		} catch (err) {
			log("working_label_read_failed", { jobId, code: typeof err?.code === "string" ? err.code : "error" });
			return null;
		}
	};

	// The write itself: true when the forge took it. A job that never put the marker on writes only where the issue
	// carries it: one read instead of a write, so the refusals and answers of an issue nothing works on leave no label
	// event, revision or update behind (an Azure work item's tags are written whole, a GitLab update touches the issue). A
	// read that fails writes.
	const write = async (job, forge, on, ran, jobId) => {
		try {
			const auth = forge.auth ?? (await ensureAuth(job.kind));
			if (!auth) return false;
			const token = await auth.mintToken(job);
			if (!on && !ran && typeof forge.host.readItem === "function") {
				const labels = await forge.host.readItem(job, job.target, token).then((item) => item?.labels, () => null);
				if (Array.isArray(labels) && !carriesWorkingLabel(job.kind, labels)) return false;
			}
			await forge.host.setParkedLabel(job, job.target, on, token, WORKING_LABEL);
			return true;
		} catch (err) {
			log("working_label_failed", { jobId, on, forge: typeof job?.kind === "string" ? job.kind : null, status: forgeStatusOf(err) });
			return false;
		}
	};

	// One look at a kept marker. Another job still found, or a read that failed: look again, at most `recheckMax` times.
	// The last look ends the chain. It takes the marker off (reading the issue first, as a job that never put it on does)
	// only when no look since the last keep found a job and the reads failed: nothing is then known to run. A job found by
	// any look since the keep is a run by then, and the marker is left to that run's own end (`still-running`), also when
	// the last read failed after it (`read-failed`, `removed: false`).
	const look = async (job, forge, item, jobId) => {
		const chain = chains.get(item);
		if (!chain) return;
		chain.looks++;
		const others = await othersRunning(item, null, jobId);
		if (others === false) {
			chains.delete(item);
			await write(job, forge, false, false, jobId);
			return;
		}
		if (others === true) chain.found = true;
		if (chain.looks < recheckMax) {
			setTimer(() => void inTurn(item, () => look(job, forge, item, jobId), jobId).catch(() => {}), recheckMs);
			return;
		}
		chains.delete(item);
		const removed = others === null && !chain.found;
		log("working_label_recheck_ended", { jobId, looks: chain.looks, reason: others === null ? "read-failed" : "still-running", removed });
		if (removed) await write(job, forge, false, false, jobId);
	};

	const scheduleRecheck = (job, forge, item, jobId) => {
		const chain = chains.get(item);
		if (chain) {
			chain.looks = 0;
			chain.found = false;
			return;
		}
		chains.set(item, { looks: 0, found: false });
		setTimer(() => void inTurn(item, () => look(job, forge, item, jobId), jobId).catch(() => {}), recheckMs);
	};

	// Answers whether the marker was put on (true only for an add the forge took), for the run's end to say `ran`.
	return async (job, on, { queueJobId = null, ran = true } = {}) => {
		try {
			if (job?.answerDraft || job?.purpose === "answer-draft" || isTaskDraft(job)) return false;
			if (job?.target?.type !== "issue") return false;
			const forge = forgeFor(job);
			if (!forge?.host?.setParkedLabel) return false;
			const except = typeof queueJobId === "string" && queueJobId !== "" ? queueJobId : null;
			const jobId = except ?? (typeof job?.id === "string" ? job.id : null);
			const item = workItemOf(job.kind, job.repo, job.target);
			if (on) {
				if (!(await draftReplyMayPost(job))) return false;
				return await inTurn(item, () => write(job, forge, true, true, jobId), jobId);
			}
			return await inTurn(item, async () => {
				const others = await othersRunning(item, except, jobId);
				if (others === true) {
					log("working_label_kept", { jobId });
					if (item !== null) scheduleRecheck(job, forge, item, jobId);
					return false;
				}
				if (others === null && !ran) return false;
				await write(job, forge, false, ran, jobId);
				return false;
			}, jobId);
		} catch {
			// Never throws: a seam that broke here (a draft check, a forge lookup) costs the marker and nothing else.
			return false;
		}
	};
}
