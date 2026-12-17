/**
 * REQ-WORKING-MARKER, DES-WORKING-MARKER (issue #1508): the issue's working marker, `WORKING_LABEL` (`pi-working`, an Azure
 * tag), on while a job of the issue runs. The processor asks for it on as the job's container starts and off when its
 * run ends (processor.mjs); this is the adapter that writes it, built once by the worker's wiring (start.mjs).
 *
 * The parked marker's adapter and its rule: it NEVER throws, since the marker decides nothing, and a forge that refuses
 * the label must not flip an outcome or retry a job. Issues only, as the parked marker: tools that watch pull requests
 * (a dispatcher that reads "a label added since the review") would read a label added there as a person's request. An
 * answer draft and a task draft are no run of the issue, and a draft answer whose source changed writes nothing to the
 * forge (`draftReplyMayPost`, the parked marker's guard).
 *
 * Off only when no OTHER job of the issue runs (`itemRunning`: the active jobs of every queue, by their data, the asking
 * job left out), so two jobs of one issue do not take it off each other and the job that ends last takes it off. The
 * processor asks this of every job of an issue that ends, also one that never reached its container, so a job that saw
 * another running and kept the marker, after which that other was refused before its container, still has the marker
 * taken off by the one that ends last.
 *
 * When the running jobs cannot be read (an error, or no answer within `readBoundMs`) the marker comes off. Rejected:
 * keeping it. A marker left on an issue nothing works on says something false for as long as no later job of the issue
 * ends, which on a finished issue is never; one taken off too early is missing only for the rest of another job's run,
 * which the console still shows.
 *
 * The log names keys, a forge kind and an HTTP status or an error code, never a forge's or Valkey's words.
 */
import { WORKING_LABEL } from "./parked.mjs";
import { isTaskDraft } from "./task-draft-ref.mjs";
import { workItemOf } from "./work-record.mjs";

/** How long the read of the running jobs may take before it counts as failed. BullMQ queues a command forever. */
export const WORKING_READ_BOUND_MS = 5_000;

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

/**
 * `workingLabel(job, on, { queueJobId, ran })`, for the processor's deps. `ran`: whether this job put the marker on (an off
 * for a job that did not reads the issue first, and writes only where the marker is).
 *   forgeFor(job)            -> `{ host, auth? }` or null: the job's forge, as the worker's other forge adapters take it
 *   ensureAuth(kind)         -> the forge's auth (`mintToken(job)`), when `forgeFor` carries none
 *   draftReplyMayPost(job)   -> whether a console draft's source still holds (true for every other job)
 *   itemRunning(items, { except }) -> whether a job of one of `items` (`workItemOf`'s spelling) is active; may throw
 *   log(event, fields)
 */
export function makeWorkingLabel({ forgeFor, ensureAuth, draftReplyMayPost = async () => true, itemRunning, log = () => {}, readBoundMs = WORKING_READ_BOUND_MS }) {
	return async (job, on, { queueJobId = null, ran = true } = {}) => {
		try {
			if (job?.answerDraft || job?.purpose === "answer-draft" || isTaskDraft(job)) return;
			if (job?.target?.type !== "issue") return;
			const forge = forgeFor(job);
			if (!forge?.host?.setParkedLabel) return;
			const except = typeof queueJobId === "string" && queueJobId !== "" ? queueJobId : null;
			const jobId = except ?? (typeof job?.id === "string" ? job.id : null);
			if (!on) {
				const item = workItemOf(job.kind, job.repo, job.target);
				let others = false;
				try {
					others = item !== null && typeof itemRunning === "function" && (await within(() => itemRunning(new Set([item]), { except }), readBoundMs)) === true;
				} catch (err) {
					log("working_label_read_failed", { jobId, code: typeof err?.code === "string" ? err.code : "error" });
				}
				if (others) {
					log("working_label_kept", { jobId });
					return;
				}
			}
			if (!(await draftReplyMayPost(job))) return;
			try {
				const auth = forge.auth ?? (await ensureAuth(job.kind));
				if (!auth) return;
				const token = await auth.mintToken(job);
				// A job that never put the marker on writes only where the issue carries it: one read instead of a write, so
				// the refusals and answers of an issue nothing works on leave no label event, revision or update behind (an
				// Azure work item's tags are written whole, a GitLab update touches the issue). A read that fails writes.
				if (!on && !ran && typeof forge.host.readItem === "function") {
					const labels = await forge.host.readItem(job, job.target, token).then((item) => item?.labels, () => null);
					if (Array.isArray(labels) && !labels.some((label) => (typeof label === "string" ? label : label?.name) === WORKING_LABEL)) return;
				}
				await forge.host.setParkedLabel(job, job.target, on, token, WORKING_LABEL);
			} catch (err) {
				log("working_label_failed", { jobId, on, forge: typeof job?.kind === "string" ? job.kind : null, status: forgeStatusOf(err) });
			}
		} catch {
			// Never throws: a seam that broke here (a draft check, a forge lookup) costs the marker and nothing else.
		}
	};
}
