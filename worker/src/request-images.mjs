/**
 * The images a request shows (issue #1405, `REQ-AWAIT-INPUT`, `REQ-APPROVAL-GATES`, `INT-ARTIFACTS-STORE-CONTRACT`): which of
 * an attempt's kept files its request names, and what a person is then shown of each.
 *
 * TWO STEPS, EACH SIDE OF THE COLLECTION. `requestedFiles` runs once the container has exited and BEFORE its /artifacts is
 * kept (index.mjs), so the store's manifest marks a named file from its first write and no reader ever finds it unmarked.
 * `settleRequestImages` runs after it (processor.mjs), over what this attempt kept, and decides each image: shown, or held
 * back by one closed word (`REQUEST_IMAGE_HELD`). What is judged is the kept file's bytes, never its name or the agent's word.
 *
 * AN IMAGE IS AN OPERATOR'S, because the redactor reads text and not pixels: a screenshot can hold what the job's secrets
 * were scrubbed out of everywhere else, and nothing here or on any page says it was looked at.
 */
import { join } from "node:path";
import { ARTIFACT_IMAGE_TYPES } from "./artifacts-record.mjs";
import { readQuestionHandoff } from "./question-runtime.mjs";
import { requestDetailsOf } from "./request-contract.mjs";
import { readApprovalHandoff } from "./request-fields.mjs";

/** Where the runner left the request it parked with: the session folder of the job, by whichever name its venue gave it. */
export const requestHandoffDir = (prepared) => prepared?.session?.hostDir ?? prepared?.live?.hostDir ?? join(prepared?.jobDir ?? "", "session");

// Issue #1743: the files that go with a message of a To do's step, each a name, or what this made of one.
const stepsOf = (request) => (Array.isArray(request?.todo?.steps) ? request.todo.steps : []);
const messageFilesOf = (request) => stepsOf(request).flatMap((step) => (Array.isArray(step?.message?.files) ? step.message.files : []));
// Issue #1566: a set's images stand in the details of its questions.
const namesOf = (request) => [...requestDetailsOf(request).flatMap((detail) => (Array.isArray(detail?.images) ? detail.images : []).map((image) => image?.file)), ...messageFilesOf(request)].filter((name) => typeof name === "string");

/**
 * What the request of the attempt that ended with `result` names of its files: `{ names, every, why? }`. The question file
 * and the approval file are read only behind the digest of a verified completed line, as the processor reads them a moment
 * later.
 *
 * `every` where the attempt ended on a request and it cannot be read: which files it named is then not known, so none of the
 * attempt's is taken for a reviewer's. That costs the reviewer all of them, so `why` says what was wrong, for the log line
 * the caller owes it. A run that handed over no request names nothing, and one that asked nothing and only withdrew an
 * earlier question signs the question file's digest too: whatever became of that file, no request was lost. Never throws.
 */
export function requestedFiles({ result, prepared }) {
	const names = [];
	let why = null;
	const read = (digest, asked, handoff, requestOf) => {
		if (typeof digest !== "string") return;
		let refused;
		try {
			const got = handoff({ dir: requestHandoffDir(prepared), digest, forge: prepared?.requestForge ?? null });
			refused = got?.refused;
			if (!refused) names.push(...namesOf(requestOf(got)));
		} catch {
			refused = "error";
		}
		if (refused && asked) why ??= refused;
	};
	read(result?.askDigest, result?.exitReason === "awaiting-input", readQuestionHandoff, (got) => got.ask?.request);
	read(result?.approvalDigest, true, (args) => readApprovalHandoff({ ...args, approval: result?.approval ?? null }), (got) => got.request);
	return { names: [...new Set(names)], every: why !== null, ...(why !== null ? { why } : {}) };
}

/**
 * `request` (scrubbed, `scrubRequest`) with each detail's images settled against `kept`, what this attempt kept
 * (`prepared.keptFiles`, artifacts.mjs; with `why`, a Map of a name to its own word, for an always-on automation's), or null where this worker keeps no files. An image that is shown gains its `size`;
 * one that is not gains `held`, why, and is counted by that word in the request's `held.images`. Where any is shown the
 * request gains `imagesHost`, this worker's name, so a console on another host knows whom to ask for the file: the record
 * of a question that starts a new run names no host. A request that names no image comes back as it is.
 *
 * Issue #1743: a message's files are kept files of any type, each to be downloaded: `{ file, size }`, or `{ file, held }` where it was not kept.
 */
export function settleRequestImages(request, { kept = null, host = null } = {}) {
	if (namesOf(request).length === 0) return request;
	const heldImages = { ...(request.held?.images ?? {}) };
	let shown = 0;
	const settle = (image) => {
		const file = kept === null ? null : kept.files.find((f) => f.name === image.file && f.requested === true) ?? null;
		const held = kept === null ? "off" : file === null ? kept.why?.get(image.file) ?? "not-kept" : file.svg ? "svg" : ARTIFACT_IMAGE_TYPES.includes(file.type) ? null : "not-image";
		if (held !== null) {
			heldImages[held] = (heldImages[held] ?? 0) + 1;
			return { file: image.file, caption: image.caption, held };
		}
		shown += 1;
		return { file: image.file, caption: image.caption, size: file.size };
	};
	const settled = (holder) => (Array.isArray(holder.details) ? { ...holder, details: holder.details.map((detail) => (Array.isArray(detail.images) ? { ...detail, images: detail.images.map(settle) } : detail)) } : holder);
	const sent = (name) => {
		const file = kept === null ? null : kept.files.find((f) => f.name === name && f.requested === true) ?? null;
		if (file === null) return { file: name, held: kept === null ? "off" : "not-kept" };
		shown += 1;
		return { file: name, size: file.size };
	};
	const todo = messageFilesOf(request).length === 0 ? {} : { todo: { ...request.todo, steps: stepsOf(request).map((step) => (Array.isArray(step?.message?.files) ? { ...step, message: { ...step.message, files: step.message.files.map(sent) } } : step)) } };
	const out = { ...settled(request), ...todo, ...(Array.isArray(request.questions) ? { questions: request.questions.map(settled) } : {}) };
	if (shown > 0 && typeof host === "string" && host !== "") out.imagesHost = host;
	if (Object.keys(heldImages).length > 0) out.held = { secrets: 0, links: 0, ...(request.held ?? {}), images: heldImages };
	return out;
}
